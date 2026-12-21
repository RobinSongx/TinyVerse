import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateSpec, type TinySceneSpec } from '@tinyverse/schema';
import {
  createAiProviderRouter,
  createDashScopeProvider,
  createGeminiProvider,
  createMockProvider,
  createOpenAiProvider,
  createSlidingWindowRateLimiter,
  createStorageAdapter,
  featherCylindricalSeam,
  processStickerSheet,
  runModeAPipeline,
  runModeBPreview,
  signAwsV4Put,
  type AiProvider,
} from '../src/index';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'tinyverse-ai-'));
  tempDirs.push(dir);
  return dir;
}

async function makeSamplePhoto(r = 96, g = 148, b = 88, width = 96, height = 96): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r, g, b } },
  })
    .jpeg({ quality: 90 })
    .toBuffer();
}

function makeSolidRgba(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
  a = 255,
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    buf[i * 4] = r;
    buf[i * 4 + 1] = g;
    buf[i * 4 + 2] = b;
    buf[i * 4 + 3] = a;
  }
  return buf;
}

function setPx(
  buf: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a = 255,
): void {
  const idx = (y * width + x) * 4;
  buf[idx] = r;
  buf[idx + 1] = g;
  buf[idx + 2] = b;
  buf[idx + 3] = a;
}

describe('@tinyverse/ai pipeline', () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('selects mock provider cleanly when zero API keys are configured and honors explicit AI_PROVIDER', () => {
    const emptyRouter = createAiProviderRouter({});
    expect(emptyRouter.name).toBe('mock');

    const autoDash = createAiProviderRouter({
      AI_PROVIDER: 'auto',
      DASHSCOPE_API_KEY: 'sk-dash',
      GEMINI_API_KEY: 'gem-key',
      OPENAI_API_KEY: 'sk-oai',
    });
    expect(autoDash.name).toBe('dashscope');

    const autoGemini = createAiProviderRouter({
      AI_PROVIDER: 'auto',
      GEMINI_API_KEY: 'gem-key',
      OPENAI_API_KEY: 'sk-oai',
    });
    expect(autoGemini.name).toBe('gemini');

    const autoOpenAi = createAiProviderRouter({
      AI_PROVIDER: 'auto',
      OPENAI_API_KEY: 'sk-oai',
    });
    expect(autoOpenAi.name).toBe('openai');

    const explicitGemini = createAiProviderRouter({
      AI_PROVIDER: 'gemini',
      DASHSCOPE_API_KEY: 'sk-dash',
      GEMINI_API_KEY: 'gem-key',
    });
    expect(explicitGemini.name).toBe('gemini');

    const explicitMock = createAiProviderRouter({
      AI_PROVIDER: 'mock',
      DASHSCOPE_API_KEY: 'sk-dash',
    });
    expect(explicitMock.name).toBe('mock');

    expect(() => createAiProviderRouter({ AI_PROVIDER: 'openai' })).toThrow(/OPENAI_API_KEY/);
  });

  it('runs Mode A with immediate previewSpec callback, 1x retry, and graceful solid-color degradation when wrap fails twice', async () => {
    const outDir = makeTempDir();
    const photo = await makeSamplePhoto(165, 210, 131);
    const mock = createMockProvider();
    let wrapCalls = 0;
    let stickerCalls = 0;
    let previewAtCallback: TinySceneSpec | null = null;
    let wrapStartedBeforePreview = false;

    const flakyWrapProvider: AiProvider = {
      name: 'mock-flaky-wrap',
      analyzePhoto: (buf, hints) => mock.analyzePhoto(buf, hints),
      generateSurfaceWrap: async () => {
        if (!previewAtCallback) {
          wrapStartedBeforePreview = true;
        }
        wrapCalls += 1;
        throw new Error('wrap upstream 500');
      },
      generateStickerSheet: async (plan, buf) => {
        stickerCalls += 1;
        return mock.generateStickerSheet(plan, buf);
      },
      generateTopperTexture: mock.generateTopperTexture,
    };

    const result = await runModeAPipeline({
      photoBuffer: photo,
      mimeType: 'image/jpeg',
      hints: { title: 'MatchaLab', kit: 'drink', topperType: 'flat_lid' },
      provider: flakyWrapProvider,
      outputDir: outDir,
      publicBaseUrl: '/assets',
      onPreviewSpec: (spec) => {
        previewAtCallback = spec;
      },
    });

    expect(previewAtCallback).not.toBeNull();
    expect(wrapStartedBeforePreview).toBe(false);
    expect(validateSpec(previewAtCallback).warnings).toEqual([]);
    expect(validateSpec(result.previewSpec).warnings).toEqual([]);
    expect(result.previewSpec.surfaces.body?.maps?.albedo ?? null).toBeNull();

    // 1 initial attempt + 1 retry
    expect(wrapCalls).toBe(2);
    expect(stickerCalls).toBe(1);

    // Graceful degradation: solid-color body surface kept, null albedo, warning emitted
    expect(result.assets.wrapUrl).toBeNull();
    expect(result.assets.stickerSheetUrl).toMatch(/^\/assets\/.+\/stickers\.png$/);
    expect(result.finalSpec.surfaces.body?.color).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(result.finalSpec.surfaces.body?.maps?.albedo ?? null).toBeNull();
    expect(result.warnings.some((w) => /wrap/i.test(w))).toBe(true);
    expect(validateSpec(result.finalSpec).warnings).toEqual([]);
    expect(existsSync(join(outDir, result.id, 'stickers.png'))).toBe(true);
    expect(existsSync(join(outDir, result.id, 'wrap.png'))).toBe(false);
    const stickerMeta = await sharp(join(outDir, result.id, 'stickers.png')).metadata();
    expect(stickerMeta.width).toBe(1024);
    expect(stickerMeta.height).toBe(1024);
    expect(stickerMeta.hasAlpha).toBe(true);
  });

  it('degrades Mode A stickers gracefully to default stickers when sticker generation fails twice', async () => {
    const photo = await makeSamplePhoto(180, 120, 90);
    const mock = createMockProvider();
    let stickerCalls = 0;

    const flakyStickerProvider: AiProvider = {
      name: 'mock-flaky-stickers',
      analyzePhoto: (buf, hints) => mock.analyzePhoto(buf, hints),
      generateSurfaceWrap: (plan, buf) => mock.generateSurfaceWrap(plan, buf),
      generateStickerSheet: async () => {
        stickerCalls += 1;
        throw new Error('stickers 503');
      },
    };

    const result = await runModeAPipeline({
      photoBuffer: photo,
      provider: flakyStickerProvider,
      defaultStickers: '/defaults/stickers.png',
    });

    expect(stickerCalls).toBe(2);
    expect(result.assets.wrapUrl).toMatch(/^data:image\/png;base64,/);
    expect(result.assets.stickerSheetUrl).toBeNull();
    expect(result.warnings.some((w) => /sticker/i.test(w))).toBe(true);
    expect(
      result.finalSpec.attachments.every((a) => a.source.assetUri === '/defaults/stickers.png'),
    ).toBe(true);
    expect(validateSpec(result.finalSpec).warnings).toEqual([]);
  });

  it('routes Mode B preview primary -> fallback -> mock on failure and returns a valid PNG buffer', async () => {
    const skeletonFrame = await makeSamplePhoto(220, 210, 195, 64, 64);
    const spec = (await runModeAPipeline({ photoBuffer: skeletonFrame })).finalSpec;
    const callOrder: string[] = [];

    const primaryFailing: AiProvider = {
      name: 'dashscope-stub',
      analyzePhoto: async () => {
        throw new Error('unused');
      },
      generateSurfaceWrap: async () => {
        throw new Error('unused');
      },
      generateStickerSheet: async () => {
        throw new Error('unused');
      },
      renderPhotoPreview: async () => {
        callOrder.push('primary');
        throw new Error('primary timeout');
      },
    };

    const fallbackFailing: AiProvider = {
      name: 'gemini-stub',
      analyzePhoto: async () => {
        throw new Error('unused');
      },
      generateSurfaceWrap: async () => {
        throw new Error('unused');
      },
      generateStickerSheet: async () => {
        throw new Error('unused');
      },
      renderPhotoPreview: async () => {
        callOrder.push('fallback');
        throw new Error('fallback 429');
      },
    };

    const resultToMock = await runModeBPreview({
      imageBuffer: skeletonFrame,
      spec,
      providers: [primaryFailing, fallbackFailing],
    });

    expect(callOrder).toEqual(['primary', 'fallback']);
    expect(resultToMock.providerUsed).toBe('mock');
    expect(resultToMock.mimeType).toBe('image/png');
    expect(resultToMock.imageBuffer.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    const meta = await sharp(resultToMock.imageBuffer).metadata();
    expect(meta.format).toBe('png');
    expect(meta.width).toBe(64);
    expect(meta.height).toBe(64);

    // Also verify stopping at fallback when fallback succeeds
    const fallbackPng = await sharp({
      create: { width: 16, height: 16, channels: 4, background: { r: 255, g: 180, b: 120, alpha: 1 } },
    })
      .png()
      .toBuffer();

    const fallbackOk: AiProvider = {
      ...fallbackFailing,
      name: 'gemini-ok',
      renderPhotoPreview: async () => ({ imageBuffer: fallbackPng, mimeType: 'image/png' }),
    };

    const resultToFallback = await runModeBPreview({
      imageBuffer: skeletonFrame,
      spec,
      providers: [primaryFailing, fallbackOk],
    });
    expect(resultToFallback.providerUsed).toBe('gemini-ok');
    expect(resultToFallback.imageBuffer.equals(fallbackPng)).toBe(true);
  });

  it('feathers cylindrical wrap seams and removes sticker chroma background and interior holes', () => {
    const wrapW = 16;
    const wrapH = 4;
    const wrap = new Uint8ClampedArray(wrapW * wrapH * 4);
    for (let y = 0; y < wrapH; y += 1) {
      for (let x = 0; x < wrapW; x += 1) {
        const p = (y * wrapW + x) * 4;
        wrap[p] = x < 8 ? 100 : 200;
        wrap[p + 1] = 140;
        wrap[p + 2] = 120;
        wrap[p + 3] = 255;
      }
    }
    const feathered = featherCylindricalSeam(wrap, wrapW, wrapH, 4);
    expect(feathered[0]).toBe(feathered[(wrapW - 1) * 4]);
    expect(feathered[0]).toBe(150);
    // Interior pixels outside the feather band remain untouched
    expect(feathered[7 * 4]).toBe(100);
    expect(feathered[8 * 4]).toBe(200);

    // Sticker sheet: solid chroma green with a closed ink ring trapping an interior chroma hole
    const w = 32;
    const h = 32;
    const sheet = makeSolidRgba(w, h, 0, 255, 0, 255);
    for (let y = 6; y <= 25; y += 1) {
      for (let x = 6; x <= 25; x += 1) {
        setPx(sheet, w, x, y, 0x1f, 0x1a, 0x17, 255);
      }
    }
    // Trap slightly compressed chroma-green inside the ring
    for (let y = 11; y <= 20; y += 1) {
      for (let x = 11; x <= 20; x += 1) {
        setPx(sheet, w, x, y, 40, 220, 48, 255);
      }
    }

    const processed = processStickerSheet(sheet, w, h, {
      cols: 1,
      rows: 1,
      keyHex: '#00FF00',
      strokePx: 0,
      removeInteriorHoles: true,
    });
    expect(processed.rgba[3]).toBe(0); // outer chroma background removed
    expect(processed.rgba[(15 * w + 15) * 4 + 3]).toBe(0); // interior hole cleared
    expect(processed.rgba[(8 * w + 8) * 4 + 3]).toBe(255); // ring outline preserved
    expect(processed.cells).toHaveLength(1);
  });

  it('enforces sliding-window rate limits (allow 2, reject 3rd, recover after window advances)', () => {
    const limiter = createSlidingWindowRateLimiter({ maxRequests: 2, windowMs: 1000 });

    const r1 = limiter.check('client-a', 1000);
    const r2 = limiter.check('client-a', 1200);
    const r3 = limiter.check('client-a', 1500);
    const rOther = limiter.check('client-b', 1500);
    const r4 = limiter.check('client-a', 2001);

    expect(r1).toMatchObject({ allowed: true, remaining: 1, retryAfterSec: 0 });
    expect(r2).toMatchObject({ allowed: true, remaining: 0, retryAfterSec: 0 });
    expect(r3.allowed).toBe(false);
    expect(r3.remaining).toBe(0);
    expect(r3.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(rOther.allowed).toBe(true);
    expect(r4.allowed).toBe(true);
  });

  it('supports DashScope, Gemini, OpenAI provider HTTP contracts and S3 SigV4 / local storage adapters', async () => {
    const tinyPng = await sharp({
      create: { width: 8, height: 8, channels: 4, background: { r: 120, g: 180, b: 90, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const photo = await makeSamplePhoto();

    // DashScope
    const dashFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const s = String(url);
      if (s === 'https://oss.example/img.png') {
        return new Response(new Uint8Array(tinyPng), { status: 200 });
      }
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer ds-key');
      if (s.includes('/compatible-mode/v1/chat/completions')) {
        return new Response(
          JSON.stringify({ choices: [{ message: { content: JSON.stringify({ title: 'DASH' }) } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          output: { choices: [{ message: { content: [{ image: 'https://oss.example/img.png' }] } }] },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    const dash = createDashScopeProvider({
      apiKey: 'ds-key',
      fetchImpl: dashFetch as unknown as typeof fetch,
    });
    const dashPlan = await dash.analyzePhoto(photo);
    expect(dashPlan.title).toBe('DASH');
    expect((await dash.generateSurfaceWrap(dashPlan, photo)).equals(tinyPng)).toBe(true);

    // Gemini
    const gemFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('gm-key');
      if (String(url).includes('flash-image')) {
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ inlineData: { mimeType: 'image/png', data: tinyPng.toString('base64') } }] } },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify({ title: 'GEM' }) }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    const gem = createGeminiProvider({
      apiKey: 'gm-key',
      fetchImpl: gemFetch as unknown as typeof fetch,
    });
    const gemPlan = await gem.analyzePhoto(photo);
    expect(gemPlan.title).toBe('GEM');
    expect((await gem.generateSurfaceWrap(gemPlan, photo)).equals(tinyPng)).toBe(true);

    // OpenAI
    const oaiFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer oa-key');
      if (String(url).includes('/images/')) {
        return new Response(
          JSON.stringify({ data: [{ b64_json: tinyPng.toString('base64') }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify({ title: 'OAI' }) } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    const oai = createOpenAiProvider({
      apiKey: 'oa-key',
      fetchImpl: oaiFetch as unknown as typeof fetch,
    });
    const oaiPlan = await oai.analyzePhoto(photo);
    expect(oaiPlan.title).toBe('OAI');
    expect((await oai.generateSurfaceWrap(oaiPlan, photo)).equals(tinyPng)).toBe(true);

    // Storage: local + S3 SigV4
    const localDir = makeTempDir();
    const localStorage = createStorageAdapter({
      driver: 'local',
      localDir,
      publicBaseUrl: '/files',
    });
    expect(localStorage.mode).toBe('local');
    const url = await localStorage.putObject('job1', 'wrap.png', tinyPng, 'image/png');
    expect(url).toBe('/files/job1/wrap.png');
    expect(existsSync(join(localDir, 'job1', 'wrap.png'))).toBe(true);
    await expect(localStorage.putObject('../escape', 'wrap.png', tinyPng, 'image/png')).rejects.toThrow(
      /Invalid storage path segment/,
    );

    const signed = signAwsV4Put({
      url: 'https://s3.example/bucket/scenes/job1/wrap.png',
      body: tinyPng,
      contentType: 'image/png',
      accessKeyId: 'AKIAEXAMPLE',
      secretAccessKey: 'SECRETEXAMPLE',
      region: 'auto',
      now: new Date('2026-12-21T00:00:00.000Z'),
    });
    expect(signed.Authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\/20261221\/auto\/s3\/aws4_request/,
    );
  });
});
