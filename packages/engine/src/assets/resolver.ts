import * as THREE from 'three/webgpu';

export interface ImageLike {
  width?: number;
  height?: number;
  naturalWidth?: number;
  naturalHeight?: number;
  tagName?: string;
  decode?: () => Promise<void>;
}

export interface CanvasContext2DLike {
  clearRect(x: number, y: number, width: number, height: number): void;
  drawImage(image: unknown, dx: number, dy: number, dWidth: number, dHeight: number): void;
}

export interface CanvasLike {
  width: number;
  height: number;
  getContext(type: '2d'): CanvasContext2DLike | null;
}

export type CanvasFactory = (width: number, height: number) => CanvasLike;

export type AssetProtocolResult = THREE.Texture | ImageLike | string | null;

export type AssetProtocolHandler = (
  uri: string,
) => Promise<AssetProtocolResult> | AssetProtocolResult;

export interface AssetResolverOptions {
  /** Maximum number of cached GPU textures before evicting LRU unreferenced entries. Default 24. */
  maxCacheEntries?: number;
  /** Custom URI protocol handlers keyed by scheme (e.g. `kit` for `kit://...`). */
  protocols?: Record<string, AssetProtocolHandler>;
  /** Injectable 2D canvas factory (used by headless Node/Vitest tests). */
  createCanvas?: CanvasFactory;
  /** Optional raw image loader override for testing or custom transports. */
  loadImage?: (uri: string) => Promise<ImageLike | null>;
  /** Optional warning callback for failed or degraded loads. */
  onWarning?: (message: string) => void;
}

export interface AssetResolverStats {
  cachedEntries: number;
  activeRefs: number;
  inFlight: number;
  hits: number;
  misses: number;
  evictions: number;
  disposed: number;
}

export interface AssetResolver {
  loadTexture(uri: string): Promise<THREE.Texture | null>;
  releaseTexture(uri: string): void;
  registerProtocol(scheme: string, handler: AssetProtocolHandler): void;
  disposeAll(): void;
  getStats(): AssetResolverStats;
}

const MAX_REDIRECT_DEPTH = 4;

function isCanvasLike(value: unknown): value is CanvasLike {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<ImageLike & CanvasLike>;
  return candidate.tagName === 'CANVAS' || typeof candidate.getContext === 'function';
}

function getDefaultCanvasFactory(): CanvasFactory | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  return (width: number, height: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas as unknown as CanvasLike;
  };
}

function getImageDimensions(img: ImageLike): { width: number; height: number } {
  const width =
    typeof img.naturalWidth === 'number' && img.naturalWidth > 0
      ? img.naturalWidth
      : typeof img.width === 'number' && img.width > 0
        ? img.width
        : 0;
  const height =
    typeof img.naturalHeight === 'number' && img.naturalHeight > 0
      ? img.naturalHeight
      : typeof img.height === 'number' && img.height > 0
        ? img.height
        : 0;
  return { width, height };
}

/**
 * Always rasterizes non-canvas source images onto a 2D RGBA canvas before GPU upload.
 * Works around Apple WebKit / iOS Safari WebGPU bugs where opaque indexed-palette PNGs
 * (`colorType=3` without `tRNS`) copy raw palette indices instead of decoded RGB.
 */
export function normalizeTextureImage(
  img: ImageLike,
  createCanvas?: CanvasFactory,
): CanvasLike {
  if (!img) {
    return img as unknown as CanvasLike;
  }
  if (isCanvasLike(img)) {
    return img;
  }
  const { width, height } = getImageDimensions(img);
  if (width <= 0 || height <= 0) {
    return img as unknown as CanvasLike;
  }
  const factory = createCanvas ?? getDefaultCanvasFactory();
  if (!factory) {
    return img as unknown as CanvasLike;
  }
  const canvas = factory(width, height);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return img as unknown as CanvasLike;
  }
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return canvas;
}

function normalizeScheme(scheme: string): string {
  return scheme.trim().toLowerCase().replace(/:\/\/$/, '').replace(/:$/, '');
}

function extractScheme(uri: string): string | null {
  const match = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(uri);
  return match ? match[1].toLowerCase() : null;
}

function defaultLoadImage(
  uri: string,
  onWarning?: (message: string) => void,
): Promise<ImageLike | null> {
  if (typeof document === 'undefined') {
    onWarning?.(`Cannot load "${uri}" without a DOM or custom loadImage adapter`);
    return Promise.resolve(null);
  }
  const loader = new THREE.TextureLoader();
  return new Promise<ImageLike | null>((resolve) => {
    loader.load(
      uri,
      async (tex) => {
        const rawImg = tex.image as ImageLike | undefined;
        if (rawImg && typeof rawImg.decode === 'function') {
          await rawImg.decode().catch(() => {});
        }
        tex.dispose();
        resolve(rawImg ?? null);
      },
      undefined,
      () => {
        onWarning?.(`Failed to load texture from "${uri}"`);
        resolve(null);
      },
    );
  });
}

function buildTextureFromImage(
  img: ImageLike,
  uri: string,
  createCanvas?: CanvasFactory,
): THREE.Texture {
  const normalized = normalizeTextureImage(img, createCanvas);
  const tex = new THREE.Texture(normalized as unknown as HTMLCanvasElement);
  tex.name = uri;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.flipY = true;
  tex.needsUpdate = true;
  return tex;
}

interface CacheEntry {
  texture: THREE.Texture;
  refCount: number;
}

interface InFlightEntry {
  promise: Promise<THREE.Texture | null>;
  waiters: number;
  generation: number;
}

export function createAssetResolver(options: AssetResolverOptions = {}): AssetResolver {
  const maxCacheEntries = Math.max(0, Math.floor(options.maxCacheEntries ?? 24));
  const createCanvas = options.createCanvas;
  const loadImage = options.loadImage ?? ((uri) => defaultLoadImage(uri, options.onWarning));
  const onWarning = options.onWarning;

  const protocols = new Map<string, AssetProtocolHandler>();
  if (options.protocols) {
    for (const [scheme, handler] of Object.entries(options.protocols)) {
      protocols.set(normalizeScheme(scheme), handler);
    }
  }

  const cache = new Map<string, CacheEntry>();
  const inFlight = new Map<string, InFlightEntry>();
  let generation = 0;

  let hits = 0;
  let misses = 0;
  let evictions = 0;
  let disposed = 0;

  const touchMru = (uri: string, entry: CacheEntry) => {
    cache.delete(uri);
    cache.set(uri, entry);
  };

  const evictIfNeeded = () => {
    if (cache.size <= maxCacheEntries) return;
    for (const [key, entry] of [...cache.entries()]) {
      if (cache.size <= maxCacheEntries) break;
      if (entry.refCount > 0) continue;
      cache.delete(key);
      entry.texture.dispose();
      evictions += 1;
      disposed += 1;
    }
  };

  const resolveUriToTexture = async (
    uri: string,
    depth: number,
  ): Promise<THREE.Texture | null> => {
    if (depth > MAX_REDIRECT_DEPTH) {
      onWarning?.(`Exceeded protocol redirect depth while loading "${uri}"`);
      return null;
    }

    const scheme = extractScheme(uri);
    const handler = scheme ? protocols.get(scheme) : undefined;

    if (handler) {
      let result: AssetProtocolResult;
      try {
        result = await handler(uri);
      } catch (error) {
        onWarning?.(
          `Protocol "${scheme}:" failed for "${uri}": ${error instanceof Error ? error.message : String(error)}`,
        );
        return null;
      }

      if (!result) return null;

      if (result instanceof THREE.Texture) {
        const rawImg = result.image as ImageLike | undefined;
        if (rawImg && !isCanvasLike(rawImg)) {
          const { width, height } = getImageDimensions(rawImg);
          if (width > 0 && height > 0) {
            const normalized = normalizeTextureImage(rawImg, createCanvas);
            if (normalized !== (rawImg as unknown)) {
              result.image = normalized as unknown as HTMLCanvasElement;
              result.needsUpdate = true;
            }
          }
        }
        return result;
      }

      if (typeof result === 'string') {
        return resolveUriToTexture(result, depth + 1);
      }

      return buildTextureFromImage(result, uri, createCanvas);
    }

    const rawImg = await loadImage(uri);
    if (!rawImg) return null;
    return buildTextureFromImage(rawImg, uri, createCanvas);
  };

  const loadTexture = (uri: string): Promise<THREE.Texture | null> => {
    if (!uri || typeof uri !== 'string') {
      return Promise.resolve(null);
    }

    const cached = cache.get(uri);
    if (cached) {
      cached.refCount += 1;
      touchMru(uri, cached);
      hits += 1;
      return Promise.resolve(cached.texture);
    }

    const active = inFlight.get(uri);
    if (active) {
      active.waiters += 1;
      hits += 1;
      return active.promise;
    }

    misses += 1;
    const loadGen = generation;
    const flight: InFlightEntry = {
      promise: Promise.resolve(null),
      waiters: 1,
      generation: loadGen,
    };

    flight.promise = resolveUriToTexture(uri, 0).then(
      (tex) => {
        if (inFlight.get(uri) === flight) {
          inFlight.delete(uri);
        }

        if (!tex) {
          return null;
        }

        // Discard stale async loads resolved after disposeAll() to prevent GPU leaks.
        if (flight.generation !== generation) {
          tex.dispose();
          disposed += 1;
          return null;
        }

        const existing = cache.get(uri);
        if (existing) {
          tex.dispose();
          disposed += 1;
          existing.refCount += flight.waiters;
          touchMru(uri, existing);
          return existing.texture;
        }

        const entry: CacheEntry = {
          texture: tex,
          refCount: Math.max(0, flight.waiters),
        };
        cache.set(uri, entry);
        evictIfNeeded();
        return tex;
      },
      (error) => {
        if (inFlight.get(uri) === flight) {
          inFlight.delete(uri);
        }
        onWarning?.(
          `Unexpected error loading "${uri}": ${error instanceof Error ? error.message : String(error)}`,
        );
        return null;
      },
    );

    inFlight.set(uri, flight);
    return flight.promise;
  };

  const releaseTexture = (uri: string): void => {
    const entry = cache.get(uri);
    if (entry) {
      if (entry.refCount > 0) {
        entry.refCount -= 1;
      }
      if (entry.refCount === 0) {
        evictIfNeeded();
      }
      return;
    }

    const active = inFlight.get(uri);
    if (active && active.waiters > 0) {
      active.waiters -= 1;
    }
  };

  const registerProtocol = (scheme: string, handler: AssetProtocolHandler): void => {
    const normalized = normalizeScheme(scheme);
    if (!normalized) return;
    protocols.set(normalized, handler);
  };

  const disposeAll = (): void => {
    generation += 1;
    inFlight.clear();
    for (const entry of cache.values()) {
      entry.texture.dispose();
      disposed += 1;
    }
    cache.clear();
  };

  const getStats = (): AssetResolverStats => {
    let activeRefs = 0;
    for (const entry of cache.values()) {
      activeRefs += entry.refCount;
    }
    for (const flight of inFlight.values()) {
      activeRefs += flight.waiters;
    }
    return {
      cachedEntries: cache.size,
      activeRefs,
      inFlight: inFlight.size,
      hits,
      misses,
      evictions,
      disposed,
    };
  };

  return {
    loadTexture,
    releaseTexture,
    registerProtocol,
    disposeAll,
    getStats,
  };
}
