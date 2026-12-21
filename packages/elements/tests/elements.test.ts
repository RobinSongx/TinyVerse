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
    return true;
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
});
