import { createTinyVerseEngine, type TinyVerseEngine } from '@tinyverse/engine';
import { validateSpec, type MoodId, type TinySceneSpec, type WeatherId } from '@tinyverse/schema';

export const TINY_VERSE_OBSERVED_ATTRIBUTES = ['src', 'kit', 'mode', 'mood', 'weather'] as const;

export type ObservedTinyVerseAttribute = (typeof TINY_VERSE_OBSERVED_ATTRIBUTES)[number];

export type TinyVerseMode = 'viewer' | 'editor' | 'street';

const VALID_MOODS = new Set<MoodId>(['day', 'sunset', 'night']);
const VALID_WEATHERS = new Set<WeatherId>(['clear', 'cloudy', 'rain', 'snow']);

const BaseElement: typeof HTMLElement =
  typeof globalThis !== 'undefined' && typeof globalThis.HTMLElement === 'function'
    ? globalThis.HTMLElement
    : (class {
        // SSR-safe base stub when HTMLElement is unavailable (Node/Vitest).
      } as unknown as typeof HTMLElement);

function isMoodId(value: string | null): value is MoodId {
  return value !== null && VALID_MOODS.has(value as MoodId);
}

function isWeatherId(value: string | null): value is WeatherId {
  return value !== null && VALID_WEATHERS.has(value as WeatherId);
}

/**
 * Pure Web Component (`<tiny-verse>`) with zero React dependency.
 * Safe to import in SSR/Node environments where `HTMLElement` and `customElements` are absent.
 */
export class TinyVerseElement extends BaseElement {
  static readonly observedAttributes: readonly ObservedTinyVerseAttribute[] =
    TINY_VERSE_OBSERVED_ATTRIBUTES;

  private engine: TinyVerseEngine | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private hostContainer: HTMLElement | null = null;
  private fetchController: AbortController | null = null;
  private pendingSpec: TinySceneSpec | null = null;
  private connected = false;
  private initialized = false;
  private initSeq = 0;
  private fetchSeq = 0;
  private specLoadSeq = 0;

  get src(): string | null {
    return this.readAttr('src');
  }

  get kit(): string | null {
    return this.readAttr('kit');
  }

  get mode(): TinyVerseMode {
    const raw = this.readAttr('mode');
    if (raw === 'editor' || raw === 'street' || raw === 'viewer') return raw;
    return 'viewer';
  }

  get mood(): MoodId | null {
    const raw = this.readAttr('mood');
    return isMoodId(raw) ? raw : null;
  }

  get weather(): WeatherId | null {
    const raw = this.readAttr('weather');
    return isWeatherId(raw) ? raw : null;
  }

  getEngine(): TinyVerseEngine | null {
    return this.engine;
  }

  async loadSpec(spec: TinySceneSpec): Promise<void> {
    const validated = validateSpec(spec);
    if (validated.warnings.length > 0) {
      this.emitEvent('tinyverse-warning', { warnings: validated.warnings });
    }
    this.pendingSpec = validated.spec;
    if (this.engine && this.initialized) {
      this.specLoadSeq += 1;
      await this.engine.loadSpec(validated.spec);
    }
  }

  connectedCallback(): void {
    if (this.connected || this.engine) return;
    this.connected = true;
    this.initialized = false;
    const seq = ++this.initSeq;

    const host = this.ensureHostContainer();
    const instance = createTinyVerseEngine(host);
    this.engine = instance;

    if (typeof ResizeObserver === 'function') {
      this.resizeObserver = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (!rect || !this.engine) return;
        this.engine.resize(rect.width, rect.height);
      });
      this.resizeObserver.observe(host);
    }

    void this.bootstrapEngine(instance, seq);
  }

  disconnectedCallback(): void {
    this.connected = false;
    this.initialized = false;
    this.initSeq += 1;
    this.fetchSeq += 1;

    this.fetchController?.abort();
    this.fetchController = null;

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    const active = this.engine;
    this.engine = null;
    if (active) {
      active.dispose();
    }
  }

  attributeChangedCallback(
    name: string,
    oldValue: string | null,
    newValue: string | null,
  ): void {
    if (oldValue === newValue) return;

    if (name === 'mood') {
      if (this.engine && isMoodId(newValue)) {
        this.engine.setMood(newValue);
      }
      return;
    }

    if (name === 'weather') {
      if (this.engine && isWeatherId(newValue)) {
        this.engine.setWeather(newValue);
      }
      return;
    }

    if (name === 'src') {
      if (this.connected && this.engine && this.initialized) {
        void this.loadFromSrc(newValue);
      }
      return;
    }

    if (name === 'kit' || name === 'mode') {
      this.emitEvent('tinyverse-config-change', {
        kit: this.kit,
        mode: this.mode,
        attribute: name,
      });
    }
  }

  private async bootstrapEngine(instance: TinyVerseEngine, seq: number): Promise<void> {
    try {
      const backend = await instance.init();
      if (!this.connected || seq !== this.initSeq || this.engine !== instance) {
        return;
      }
      this.initialized = true;

      const initialMood = this.mood;
      if (initialMood) {
        instance.setMood(initialMood, true);
      }
      const initialWeather = this.weather;
      if (initialWeather) {
        instance.setWeather(initialWeather, true);
      }

      instance.start();
      const specLoadSeqBeforeReady = this.specLoadSeq;
      const fetchSeqBeforeReady = this.fetchSeq;
      const srcBeforeReady = this.src;
      this.emitEvent('tinyverse-ready', { backend });

      if (!this.connected || seq !== this.initSeq || this.engine !== instance) {
        return;
      }
      if (
        this.specLoadSeq !== specLoadSeqBeforeReady ||
        this.fetchSeq !== fetchSeqBeforeReady ||
        this.src !== srcBeforeReady
      ) {
        return;
      }

      const initialSrc = this.src;
      if (initialSrc) {
        await this.loadFromSrc(initialSrc);
      } else if (this.pendingSpec && this.connected && seq === this.initSeq) {
        await instance.loadSpec(this.pendingSpec);
      }
    } catch (error) {
      if (seq === this.initSeq && this.engine === instance) {
        this.initialized = false;
        this.engine = null;
        instance.dispose();
      }
      this.emitEvent('tinyverse-error', { error });
    }
  }

  private async loadFromSrc(url: string | null): Promise<void> {
    this.fetchController?.abort();
    this.fetchController = null;
    if (!url || !this.connected || !this.engine || !this.initialized) return;
    if (typeof fetch !== 'function') return;

    const seq = ++this.fetchSeq;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    this.fetchController = controller;

    try {
      const response = await fetch(url, controller ? { signal: controller.signal } : undefined);
      if (!response.ok) {
        throw new Error(`Failed to fetch TinyVerse spec from "${url}" (HTTP ${response.status})`);
      }
      const raw: unknown = await response.json();
      if (!this.connected || seq !== this.fetchSeq || !this.engine) return;

      const validated = validateSpec(raw);
      if (validated.warnings.length > 0) {
        this.emitEvent('tinyverse-warning', { warnings: validated.warnings });
      }
      this.pendingSpec = validated.spec;
      await this.engine.loadSpec(validated.spec);
    } catch (error) {
      if (controller?.signal.aborted) return;
      this.emitEvent('tinyverse-error', { error, src: url });
    } finally {
      if (this.fetchController === controller) {
        this.fetchController = null;
      }
    }
  }

  private ensureHostContainer(): HTMLElement {
    if (this.hostContainer) return this.hostContainer;
    if (typeof this.attachShadow === 'function' && typeof document !== 'undefined') {
      const shadow = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = ':host { display: block; width: 100%; height: 100%; }';
      shadow.appendChild(style);
      const container = document.createElement('div');
      container.style.width = '100%';
      container.style.height = '100%';
      container.style.display = 'block';
      container.style.position = 'relative';
      shadow.appendChild(container);
      this.hostContainer = container;
      return container;
    }
    this.hostContainer = this;
    return this;
  }

  private readAttr(name: ObservedTinyVerseAttribute): string | null {
    return typeof this.getAttribute === 'function' ? this.getAttribute(name) : null;
  }

  private emitEvent(type: string, detail: unknown): void {
    if (typeof CustomEvent === 'function' && typeof this.dispatchEvent === 'function') {
      this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
    }
  }
}

/**
 * Safely registers the `<tiny-verse>` custom element in browser environments.
 * Idempotent and a no-op when `customElements` is unavailable (SSR/Node).
 */
export function registerTinyVerseElement(tagName = 'tiny-verse'): typeof TinyVerseElement {
  if (
    typeof customElements !== 'undefined' &&
    typeof customElements.get === 'function' &&
    typeof customElements.define === 'function' &&
    !customElements.get(tagName)
  ) {
    customElements.define(tagName, TinyVerseElement);
  }
  return TinyVerseElement;
}
