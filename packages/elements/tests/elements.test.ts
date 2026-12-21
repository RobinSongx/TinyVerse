import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CURRENT_SCHEMA_VERSION, PLINTH_SIZE, type TinySceneSpec } from '@tinyverse/schema';

const engineMocks = vi.hoisted(() => {
  const init = vi.fn(async () => 'webgpu' as const);
  const start = vi.fn();
  const stop = vi.fn();
  const loadSpec = vi.fn(async () => {});
  const updateSpec = vi.fn(async () => 'L1_UNIFORM' as const);
  const setMood = vi.fn();
  const setWeather = vi.fn();
  const setWindSpeed = vi.fn();
  const resize = vi.fn();
  const dispose = vi.fn();

  const createTinyVerseEngine = vi.fn(() => ({
    init,
    start,
    stop,
    loadSpec,
    updateSpec,
    setMood,
    setWeather,
    setWindSpeed,
    resize,
    dispose,
  }));

  return {
    init,
    start,
    stop,
    loadSpec,
    updateSpec,
    setMood,
    setWeather,
    setWindSpeed,
    resize,
    dispose,
    createTinyVerseEngine,
    reset() {
      init.mockReset().mockResolvedValue('webgpu');
      start.mockReset();
      stop.mockReset();
      loadSpec.mockReset().mockResolvedValue(undefined);
      updateSpec.mockReset().mockResolvedValue('L1_UNIFORM');
      setMood.mockReset();
      setWeather.mockReset();
      setWindSpeed.mockReset();
      resize.mockReset();
      dispose.mockReset();
      createTinyVerseEngine.mockClear();
    },
  };
});

vi.mock('@tinyverse/engine', () => ({
  createTinyVerseEngine: engineMocks.createTinyVerseEngine,
}));

const ELEMENTS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeSampleSpec(): TinySceneSpec {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'test-scene',
    kit: 'drink-kit',
    style: 'toon',
    container: {
      shape: 'frustum',
      topRadius: 0.24,
      bottomRadius: 0.17,
      height: 0.42,
      translucent: false,
    },
    surfaces: {},
    attachments: [],
    layout: 'solo',
    topper: { type: 'flat_lid', color: '#FAF5EC', accessories: [] },
    plinth: { style: 'grass_curb', size: PLINTH_SIZE },
    palette: {
      primary: '#EFE7DB',
      secondary: '#C6A27E',
      accent: '#4DA3D9',
      awning: ['#FFFFFF', '#4DA3D9'],
      ink: '#1F1A17',
    },
    environment: {
      mood: 'day',
      weather: 'clear',
      windSpeedKmh: 6,
      particles: [],
    },
  };
}

function listImportSpecifiers(filePath: string): string[] {
  const source = fs.readFileSync(filePath, 'utf8');
  const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const specifiers: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return specifiers;
}

class FakeHTMLElement {
  private attrs = new Map<string, string>();
  clientWidth = 640;
  clientHeight = 480;
  isConnected = true;
  children: unknown[] = [];
  events: Array<{ type: string; detail: unknown }> = [];

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    const prev = this.attrs.get(name) ?? null;
    this.attrs.set(name, value);
    const ctor = this.constructor as {
      observedAttributes?: readonly string[];
    };
    if (ctor.observedAttributes?.includes(name) && prev !== value) {
      const cb = (this as unknown as {
        attributeChangedCallback?: (n: string, o: string | null, v: string | null) => void;
      }).attributeChangedCallback;
      cb?.call(this, name, prev, value);
    }
  }

  removeAttribute(name: string): void {
    const prev = this.attrs.get(name) ?? null;
    this.attrs.delete(name);
    if (prev !== null) {
      const cb = (this as unknown as {
        attributeChangedCallback?: (n: string, o: string | null, v: string | null) => void;
      }).attributeChangedCallback;
      cb?.call(this, name, prev, null);
    }
  }

  appendChild(child: unknown): unknown {
    this.children.push(child);
    return child;
  }

  dispatchEvent(ev: Event): boolean {
    this.events.push({ type: ev.type, detail: (ev as CustomEvent).detail });
    for (const listener of this.listeners.get(ev.type) ?? []) {
      listener(ev);
    }
    return true;
  }

  private listeners = new Map<string, Array<(ev: Event) => void>>();

  addEventListener(type: string, listener: (ev: Event) => void): void {
    const existing = this.listeners.get(type) ?? [];
    existing.push(listener);
    this.listeners.set(type, existing);
  }
}

afterEach(() => {
  engineMocks.reset();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('@tinyverse/elements web component', () => {
  it('contains zero React imports in web-component.ts and index.ts', () => {
    for (const rel of ['src/web-component.ts', 'src/index.ts']) {
      const specs = listImportSpecifiers(path.join(ELEMENTS_ROOT, rel));
      expect(specs.filter((s) => s === 'react' || s.startsWith('react/') || s.startsWith('react-dom'))).toEqual([]);
    }
  });

  it('imports safely in Node/SSR when HTMLElement and customElements are absent', async () => {
    vi.stubGlobal('HTMLElement', undefined);
    vi.stubGlobal('customElements', undefined);

    const mod = await import('@tinyverse/elements');
    expect(mod.TinyVerseElement.observedAttributes).toEqual([
      'src',
      'kit',
      'mode',
      'mood',
      'weather',
    ]);
    expect(mod.registerTinyVerseElement()).toBe(mod.TinyVerseElement);
  });

  it('registers <tiny-verse>, handles observed attributes, loads src, and disposes on disconnect', async () => {
    const registry = new Map<string, CustomElementConstructor>();
    const fakeCustomElements = {
      get: (name: string) => registry.get(name),
      define: vi.fn((name: string, ctor: CustomElementConstructor) => {
        registry.set(name, ctor);
      }),
    };
    const spec = makeSampleSpec();
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => spec,
    }));
    const disconnectSpy = vi.fn();
    const observeSpy = vi.fn();
    class FakeResizeObserver {
      observe = observeSpy;
      disconnect = disconnectSpy;
    }

    vi.stubGlobal('HTMLElement', FakeHTMLElement);
    vi.stubGlobal('customElements', fakeCustomElements);
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);

    const { TinyVerseElement, registerTinyVerseElement } = await import('@tinyverse/elements');

    registerTinyVerseElement();
    registerTinyVerseElement();
    expect(fakeCustomElements.define).toHaveBeenCalledTimes(1);
    expect(fakeCustomElements.define).toHaveBeenCalledWith('tiny-verse', TinyVerseElement);

    const el = new TinyVerseElement() as InstanceType<typeof TinyVerseElement> & FakeHTMLElement;
    el.setAttribute('mood', 'sunset');
    el.setAttribute('weather', 'rain');
    el.setAttribute('kit', 'drink-kit');
    el.setAttribute('mode', 'viewer');

    el.connectedCallback();
    await Promise.resolve();
    await Promise.resolve();

    expect(engineMocks.createTinyVerseEngine).toHaveBeenCalledTimes(1);
    expect(engineMocks.init).toHaveBeenCalledTimes(1);
    expect(engineMocks.setMood).toHaveBeenCalledWith('sunset', true);
    expect(engineMocks.setWeather).toHaveBeenCalledWith('rain', true);
    expect(engineMocks.start).toHaveBeenCalledTimes(1);
    expect(observeSpy).toHaveBeenCalledTimes(1);
    expect(el.getEngine()).not.toBeNull();

    // Observed attribute updates after connect
    el.setAttribute('mood', 'night');
    el.setAttribute('mood', 'invalid-mood');
    el.setAttribute('weather', 'snow');
    el.setAttribute('weather', 'tornado');
    expect(engineMocks.setMood).toHaveBeenCalledWith('night');
    expect(engineMocks.setMood).toHaveBeenCalledTimes(2);
    expect(engineMocks.setWeather).toHaveBeenCalledWith('snow');
    expect(engineMocks.setWeather).toHaveBeenCalledTimes(2);

    // Loading a spec from src attribute
    el.setAttribute('src', '/scenes/demo.json');
    await vi.waitFor(() => {
      expect(engineMocks.loadSpec).toHaveBeenCalledTimes(1);
    });
    expect(fetchMock).toHaveBeenCalledWith('/scenes/demo.json', expect.any(Object));
    expect(engineMocks.loadSpec).toHaveBeenCalledWith(expect.objectContaining({ id: 'test-scene' }));

    // Disconnect disposes cleanly and is idempotent
    el.disconnectedCallback();
    el.disconnectedCallback();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    expect(engineMocks.dispose).toHaveBeenCalledTimes(1);
    expect(el.getEngine()).toBeNull();
  });

  it('disposes late-resolving engine if disconnected during async init()', async () => {
    let resolveInit!: (backend: 'webgpu') => void;
    engineMocks.init.mockImplementationOnce(
      () =>
        new Promise<'webgpu'>((resolve) => {
          resolveInit = resolve;
        }),
    );

    vi.stubGlobal('HTMLElement', FakeHTMLElement);
    vi.stubGlobal('customElements', {
      get: () => undefined,
      define: vi.fn(),
    });

    const { TinyVerseElement } = await import('@tinyverse/elements');
    const el = new TinyVerseElement();

    el.connectedCallback();
    el.disconnectedCallback();
    resolveInit('webgpu');
    await Promise.resolve();
    await Promise.resolve();

    expect(engineMocks.dispose).toHaveBeenCalledTimes(1);
    expect(engineMocks.start).not.toHaveBeenCalled();
    expect(el.getEngine()).toBeNull();
  });

  it('loads latest src without disposing engine when src changes during async init()', async () => {
    let resolveInit!: (backend: 'webgpu') => void;
    engineMocks.init.mockImplementationOnce(
      () =>
        new Promise<'webgpu'>((resolve) => {
          resolveInit = resolve;
        }),
    );

    const spec = makeSampleSpec();
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => spec,
    }));

    vi.stubGlobal('HTMLElement', FakeHTMLElement);
    vi.stubGlobal('customElements', {
      get: () => undefined,
      define: vi.fn(),
    });
    vi.stubGlobal('fetch', fetchMock);

    const { TinyVerseElement } = await import('@tinyverse/elements');
    const el = new TinyVerseElement() as InstanceType<typeof TinyVerseElement> & FakeHTMLElement;

    el.connectedCallback();
    el.setAttribute('src', '/scenes/a.json');
    el.setAttribute('src', '/scenes/b.json');
    resolveInit('webgpu');

    await vi.waitFor(() => {
      expect(engineMocks.loadSpec).toHaveBeenCalledTimes(1);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/scenes/b.json', expect.any(Object));
    expect(engineMocks.dispose).not.toHaveBeenCalled();
    expect(engineMocks.start).toHaveBeenCalledTimes(1);
  });

  it('injects :host block sizing style into the shadow root so <tiny-verse> never collapses inline', async () => {
    const appended: Array<{ tagName: string; textContent: string; style: Record<string, string> }> = [];
    const fakeShadowRoot = {
      appendChild: vi.fn((node: { tagName: string; textContent: string; style: Record<string, string> }) => {
        appended.push(node);
        return node;
      }),
    };
    const fakeDocument = {
      createElement: vi.fn((tag: string) => ({
        tagName: tag.toUpperCase(),
        textContent: '',
        style: {} as Record<string, string>,
      })),
    };

    class ShadowFakeElement extends FakeHTMLElement {
      shadowRoot: typeof fakeShadowRoot | null = null;
      attachShadow() {
        this.shadowRoot = fakeShadowRoot;
        return fakeShadowRoot;
      }
    }

    vi.stubGlobal('HTMLElement', ShadowFakeElement);
    vi.stubGlobal('document', fakeDocument);
    vi.stubGlobal('customElements', {
      get: () => undefined,
      define: vi.fn(),
    });

    const { TinyVerseElement } = await import('@tinyverse/elements');
    const el = new TinyVerseElement();
    el.connectedCallback();

    const styleEl = appended.find((node) => node.tagName === 'STYLE');
    expect(styleEl).toBeDefined();
    expect(styleEl?.textContent).toContain(':host');
    expect(styleEl?.textContent).toContain('display: block');
    expect(styleEl?.textContent).toContain('width: 100%');
    expect(styleEl?.textContent).toContain('height: 100%');
    el.disconnectedCallback();
  });

  it('does not double-load when a tinyverse-ready listener synchronously calls loadSpec() or changes src', async () => {
    const spec = makeSampleSpec();
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => spec,
    }));

    vi.stubGlobal('HTMLElement', FakeHTMLElement);
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('customElements', {
      get: () => undefined,
      define: vi.fn(),
    });

    const { TinyVerseElement } = await import('@tinyverse/elements');

    // Case 1: listener calls el.loadSpec(spec) synchronously on tinyverse-ready (no src)
    const el1 = new TinyVerseElement() as InstanceType<typeof TinyVerseElement> & FakeHTMLElement;
    el1.addEventListener('tinyverse-ready', () => {
      void el1.loadSpec(spec);
    });
    el1.connectedCallback();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(engineMocks.loadSpec).toHaveBeenCalledTimes(1);
    el1.disconnectedCallback();

    // Case 2: listener calls el.loadSpec(spec) synchronously on tinyverse-ready even when src is set
    engineMocks.loadSpec.mockClear();
    fetchMock.mockClear();
    const el2 = new TinyVerseElement() as InstanceType<typeof TinyVerseElement> & FakeHTMLElement;
    el2.setAttribute('src', '/scenes/default.json');
    el2.addEventListener('tinyverse-ready', () => {
      void el2.loadSpec(spec);
    });
    el2.connectedCallback();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(engineMocks.loadSpec).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    el2.disconnectedCallback();

    // Case 3: listener synchronously changes src on tinyverse-ready
    engineMocks.loadSpec.mockClear();
    fetchMock.mockClear();
    const el3 = new TinyVerseElement() as InstanceType<typeof TinyVerseElement> & FakeHTMLElement;
    el3.setAttribute('src', '/scenes/initial.json');
    el3.addEventListener('tinyverse-ready', () => {
      el3.setAttribute('src', '/scenes/override.json');
    });
    el3.connectedCallback();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/scenes/override.json', expect.any(Object));
    expect(engineMocks.loadSpec).toHaveBeenCalledTimes(1);
    el3.disconnectedCallback();
  });
});

describe('@tinyverse/elements/react wrapper', () => {
  it('exports TinyVerseCanvas and useTinyVerseEngine and renders safely during SSR', async () => {
    const reactMod = await import('@tinyverse/elements/react');
    expect(typeof reactMod.TinyVerseCanvas).toBe('function');
    expect(typeof reactMod.useTinyVerseEngine).toBe('function');

    const markup = renderToStaticMarkup(
      createElement(reactMod.TinyVerseCanvas, {
        className: 'viewer-shell',
        'aria-label': 'TinyVerse 3D scene',
      }),
    );
    expect(markup).toContain('viewer-shell');
    expect(markup).toContain('TinyVerse 3D scene');
  });

  it('preserves reactive mood, weather, and windSpeedKmh updates made while init() and loadSpec() are pending', async () => {
    let resolveInit!: (backend: 'webgpu') => void;
    let resolveLoadSpec!: () => void;
    engineMocks.init.mockImplementationOnce(
      () =>
        new Promise<'webgpu'>((resolve) => {
          resolveInit = resolve;
        }),
    );
    engineMocks.loadSpec.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveLoadSpec = resolve;
        }),
    );

    const refs: Array<{ current: unknown }> = [];
    const states: unknown[] = [];
    const effectDeps: Array<unknown[] | undefined> = [];
    const effectCleanups: Array<(() => void) | undefined> = [];
    let pendingEffects: Array<{ idx: number; fn: () => void | (() => void); deps?: unknown[] }> = [];
    let refCursor = 0;
    let stateCursor = 0;
    let effectCursor = 0;

    const fakeReact = {
      useRef<T>(initial: T) {
        const idx = refCursor++;
        if (!(idx in refs)) refs[idx] = { current: initial };
        return refs[idx] as { current: T };
      },
      useState<T>(initial: T) {
        const idx = stateCursor++;
        if (!(idx in states)) states[idx] = initial;
        const setState = (next: T) => {
          states[idx] = next;
        };
        return [states[idx] as T, setState] as const;
      },
      useEffect(fn: () => void | (() => void), deps?: unknown[]) {
        const idx = effectCursor++;
        const prevDeps = effectDeps[idx];
        const changed =
          !deps ||
          !prevDeps ||
          deps.length !== prevDeps.length ||
          deps.some((d, i) => !Object.is(d, prevDeps[i]));
        if (changed) {
          pendingEffects.push({ idx, fn, deps });
        }
      },
    };

    vi.resetModules();
    vi.doMock('react', () => fakeReact);
    try {
      const { useTinyVerseEngine } = await import('@tinyverse/elements/react');
      const spec = makeSampleSpec();
      const fakeHost = {} as HTMLDivElement;

      const renderAndFlush = (props: Parameters<typeof useTinyVerseEngine>[0]) => {
        refCursor = 0;
        stateCursor = 0;
        effectCursor = 0;
        pendingEffects = [];
        const result = useTinyVerseEngine(props);
        if (result.containerRef.current === null) {
          result.containerRef.current = fakeHost;
        }
        const toRun = pendingEffects;
        pendingEffects = [];
        for (const eff of toRun) {
          effectCleanups[eff.idx]?.();
          effectDeps[eff.idx] = eff.deps;
          const cleanup = eff.fn();
          effectCleanups[eff.idx] = typeof cleanup === 'function' ? cleanup : undefined;
        }
        return result;
      };

      // Initial mount with day / clear / 5 km/h
      renderAndFlush({ spec, mood: 'day', weather: 'clear', windSpeedKmh: 5 });
      // Second render flushes effects that read the newly set engine state
      renderAndFlush({ spec, mood: 'day', weather: 'clear', windSpeedKmh: 5 });

      // Update props while init() is still pending
      renderAndFlush({ spec, mood: 'night', weather: 'snow', windSpeedKmh: 28 });

      expect(engineMocks.setMood).toHaveBeenLastCalledWith('night');
      expect(engineMocks.setWeather).toHaveBeenLastCalledWith('snow');
      expect(engineMocks.setWindSpeed).toHaveBeenLastCalledWith(28);

      // Now resolve init() and loadSpec()
      resolveInit('webgpu');
      await Promise.resolve();
      await Promise.resolve();
      resolveLoadSpec();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      expect(engineMocks.setMood).toHaveBeenLastCalledWith('night', true);
      expect(engineMocks.setWeather).toHaveBeenLastCalledWith('snow', true);
      expect(engineMocks.setWindSpeed).toHaveBeenLastCalledWith(28, true);

      // Cleanup on unmount
      for (const cleanup of effectCleanups) cleanup?.();
      expect(engineMocks.dispose).toHaveBeenCalledTimes(1);
    } finally {
      vi.doUnmock('react');
    }
  });
});
