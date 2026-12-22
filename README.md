# TinyVerse

**Open-source AI-native WebGPU 2.5D/3D miniature scene and product customization engine.**

TinyVerse pairs deterministic parametric 3D skeletons with `three/webgpu` (automatic WebGL2 fallback), 100% encapsulated TSL materials, pluggable industry Kits, a 3-level dirty-channel reconciler, and provider-agnostic AI pipelines (Mode A: Asset-in-3D, Mode B: 3D-to-Photo).

## Architecture

```mermaid
flowchart BT
  schema["@tinyverse/schema<br/>(0 DOM / 0 Three deps)"]
  engine["@tinyverse/engine<br/>(three/webgpu + internal TSL + lazy mediabunny)"]
  ai["@tinyverse/ai<br/>(Node/Edge Mode A & B pipelines)"]
  elements["@tinyverse/elements<br/>(&lt;tiny-verse&gt; + React 19 wrapper)"]
  drink["@tinyverse/kit-drink<br/>(frustum cups, 6 presets)"]
  box["@tinyverse/kit-box<br/>(rounded_box, 3 presets)"]
  studio["@tinyverse/studio<br/>(Vite playground)"]

  engine --> schema
  ai --> schema
  elements --> schema
  elements --> engine
  drink --> schema
  drink --> engine
  box --> schema
  box --> engine
  studio --> schema
  studio --> engine
  studio --> elements
  studio --> drink
  studio --> box
```

| Package | Purpose |
| --- | --- |
| `packages/schema` | Pure TypeScript `TinySceneSpec` v0.2 types, tolerant `validateSpec()`, v0.1 → v0.2 migration, undo/redo history, and isometric math helpers. |
| `packages/engine` | `createTinyVerseEngine()`, LRU `AssetResolver`, `frustum` / `rounded_box` / `parametric_tiers` / GLB slot builders, static batcher, L1/L2/L3 reconciler, internal-only TSL material facade, `@tinyverse/engine/cutout`, `@tinyverse/engine/export`, `@tinyverse/engine/styles/toon`, `@tinyverse/engine/styles/studio`, `@tinyverse/engine/addons/street`, and `@tinyverse/engine/addons/editor`. |
| `packages/ai` | Provider-agnostic Mode A (photo/text → spec + seamless wrap + 3×2 sticker sheet with chroma-key & seam feathering) and Mode B (3D render frame → studio photo) with DashScope, Gemini, OpenAI, and offline Mock adapters plus pluggable storage & rate limiting. |
| `packages/elements` | Zero-React `<tiny-verse>` Web Component (`@tinyverse/elements`) and React 19 `<TinyVerseCanvas />` / `useTinyVerseEngine()` (`@tinyverse/elements/react`). |
| `kits/drink-kit` | Official drink diorama kit (`frustum` cups, 3 layouts, 5 toppers, 6 presets, prompt pack). |
| `kits/box-kit` | Official packaging kit (true-bevel `rounded_box`, Cake / Blind / Gift Box presets, prompt pack). |
| `apps/studio` | **TinyVerse Studio** playground: Kit switcher, 3×3 street grid with zero-rebuild fly-in/out, live Visual & JSON Inspector, PNG snapshot, lazy 1080p MP4 export, and `<tiny-verse>` embed snippet generator. |

## Quickstart

Requires **Node.js >= 22**.

```bash
# Install workspace dependencies
npm install

# Run TinyVerse Studio playground
npm run dev

# Run full verification suite
npm run typecheck
npm test
npm run build
```

## Embedding

### Plain HTML (`<tiny-verse>`)

```html
<script type="module">
  import { registerTinyVerseElement } from '@tinyverse/elements';
  import { drinkKit } from '@tinyverse/kit-drink';
  import { createStreetAddon } from '@tinyverse/engine/addons/street';
  registerTinyVerseElement();

  const el = document.querySelector('tiny-verse');
  el.addEventListener('tinyverse-ready', () => {
    const engine = el.getEngine();
    engine?.getRegistries().registerKit(drinkKit);
    engine?.useAddon(createStreetAddon());
  });
</script>

<tiny-verse
  kit="drink"
  mode="viewer"
  mood="sunset"
  weather="clear"
  src="https://example.com/scene.json"
></tiny-verse>
```

> **Note (v0.1):** The `kit` and `mode` attributes declare metadata and emit `tinyverse-config-change` events; `<tiny-verse>` does not automatically wire kits or addons. Register kits and addons on `el.getEngine()` inside a `tinyverse-ready` listener as shown above (for example, `engine.getRegistries().registerKit(drinkKit)` or `engine.useAddon(createStreetAddon())`).

### React 19 (`<TinyVerseCanvas />`)

```tsx
import { TinyVerseCanvas } from '@tinyverse/elements/react';
import { drinkKit } from '@tinyverse/kit-drink';
import { boxKit } from '@tinyverse/kit-box';

export function SceneViewer() {
  return (
    <div style={{ width: '100%', height: 480 }}>
      <TinyVerseCanvas
        kits={[drinkKit, boxKit]}
        spec={drinkKit.presets[0]}
        mood="day"
        weather="clear"
      />
    </div>
  );
}
```

## Creating a Custom Kit

Kits implement `EngineCategoryKit` using `@tinyverse/schema` and `@tinyverse/engine` (never importing `three/tsl` directly):

```ts
import { CURRENT_SCHEMA_VERSION, PLINTH_SIZE, type TinySceneSpec } from '@tinyverse/schema';
import type { EngineCategoryKit } from '@tinyverse/engine';

const preset: TinySceneSpec = {
  schemaVersion: CURRENT_SCHEMA_VERSION,
  id: 'my-first-box',
  kit: 'my-kit',
  style: 'toon',
  container: {
    shape: 'rounded_box',
    width: 0.36,
    depth: 0.32,
    height: 0.32,
    bevelRadius: 0.024,
  },
  plinth: { style: 'stone_tile', size: PLINTH_SIZE },
  palette: {
    primary: '#FFF6EB',
    secondary: '#EED6C4',
    accent: '#E07A5F',
    awning: ['#E07A5F', '#FFFDF8'],
    ink: '#1F1A17',
  },
  surfaces: {
    signboard: {
      textCanvas: {
        title: 'HELLO',
        subtitle: 'Custom Kit',
        date: '2026-12-21',
        note: 'Built with TinyVerse.',
        rating: 5,
      },
    },
  },
  attachments: [],
  environment: { mood: 'day', weather: 'clear' },
};

export const myKit: EngineCategoryKit = {
  id: 'my-kit',
  name: 'My Custom Kit',
  defaultStyle: 'toon',
  presets: [preset],
};
```

Register your kit on `<TinyVerseCanvas kits={[myKit]} />` or `createTinyVerseEngine(host, { kits: [myKit] })`. See `kits/box-kit` for a complete reference including custom toppers, slots, and AI prompt packs.

## Open-Core Boundaries

Enforced automatically by `tests/architecture-boundary.test.ts`:

- `packages/schema` has zero DOM, React, or Three.js dependencies.
- `packages/engine` has zero React, `kits/*`, or `apps/*` dependencies.
- `three/tsl` is strictly encapsulated inside `packages/engine/src/materials/`.
- Zero legacy `ShaderMaterial` / `RawShaderMaterial` / `onBeforeCompile` / `renderAsync`.
- Zero wall-clock reads inside deterministic `step(dtSeconds)`.
- Zero SaaS auth, billing, or credit-ledger code inside this repository.

## License

[MIT](./LICENSE)
