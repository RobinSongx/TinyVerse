# TinyVerse

**Open-source AI-native WebGPU 2.5D/3D miniature scene and product customization engine.**

TinyVerse pairs deterministic parametric 3D skeletons with `three/webgpu` (automatic WebGL2 fallback), dual-modality rendering (**Toon Diorama** + **Studio PBR** with orthographic/perspective camera switching), 100% encapsulated TSL materials, pluggable industry Kits, a 3-level dirty-channel reconciler, and provider-agnostic AI pipelines (Mode A: Asset-in-3D, Mode B: 3D-to-Photo).

## Architecture

```mermaid
flowchart BT
  schema["@tinyverse/schema<br/>(0 DOM / 0 Three deps)"]
  engine["@tinyverse/engine<br/>(three/webgpu + internal TSL + lazy mediabunny)"]
  ai["@tinyverse/ai<br/>(Node/Edge Mode A & B pipelines)"]
  elements["@tinyverse/elements<br/>(&lt;tiny-verse&gt; + React 19 wrapper)"]
  drink["@tinyverse/kit-drink<br/>(frustum cups, 6 presets)"]
  box["@tinyverse/kit-box<br/>(rounded_box, 3 presets)"]
  cake["@tinyverse/kit-cake<br/>(parametric_tiers, 4 presets, 13 toppers)"]
  studio["@tinyverse/studio<br/>(Vite dual-modality playground)"]

  engine --> schema
  ai --> schema
  elements --> schema
  elements --> engine
  drink --> schema
  drink --> engine
  box --> schema
  box --> engine
  cake --> schema
  cake --> engine
  studio --> schema
  studio --> engine
  studio --> elements
  studio --> drink
  studio --> box
  studio --> cake
```

| Package | Purpose |
| --- | --- |
| `packages/schema` | Pure TypeScript `TinySceneSpec` v0.2 types, tolerant `validateSpec()`, v0.1 → v0.2 migration, `createHistoryStack()` undo/redo history, surface/shape math, and isometric helpers. |
| `packages/engine` | `createTinyVerseEngine()`, LRU `AssetResolver`, `frustum` / `rounded_box` / `parametric_tiers` / GLB slot builders, top/side canvas inscriptions, static batcher, L1/L2/L3 reconciler, dual-projection camera rig, internal-only TSL material facade, `@tinyverse/engine/cutout`, `@tinyverse/engine/export`, `@tinyverse/engine/styles/toon`, `@tinyverse/engine/styles/studio`, `@tinyverse/engine/addons/street`, and `@tinyverse/engine/addons/editor`. |
| `packages/ai` | Provider-agnostic Mode A (photo/text → spec + seamless wrap + 3×2 sticker sheet with chroma-key & seam feathering) and Mode B (3D render frame → studio photo) with DashScope, Gemini, OpenAI, and offline Mock adapters plus pluggable storage & rate limiting. |
| `packages/elements` | Zero-React `<tiny-verse>` Web Component (`@tinyverse/elements`) and React 19 `<TinyVerseCanvas />` / `useTinyVerseEngine()` (`@tinyverse/elements/react`). |
| `kits/drink-kit` | Official drink diorama kit (`frustum` cups, 3 layouts, 5 toppers, 6 presets, prompt pack). |
| `kits/box-kit` | Official packaging kit (true-bevel `rounded_box`, Cake / Blind / Gift Box presets, prompt pack). |
| `kits/cake-kit` | Official pure-3D studio cake kit (`parametric_tiers` round/square/heart, 3 buttercream piping styles, 13 procedural toppers, 4 presets, prompt pack). |
| `apps/studio` | **TinyVerse Studio** playground: `Drink` / `Box` / `Cake` / `Street Grid` switcher, live `Toon ↔ Studio PBR` toggle + studio lighting presets, camera preset pills (`Hero 45°`, `Front`, `Top`, `Back`), `Undo / Redo` (`HistoryStack` + `Cmd/Ctrl+Z`), drag-to-reposition attachments, cake frosting/piping/inscription inspector, JSON Spec editor, PNG snapshot, lazy 1080p MP4 export, and `<tiny-verse>` embed snippet generator. |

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

## Dual-Modality Rendering (`Toon` & `Studio PBR`)

TinyVerse v0.2 ships two first-class style plugins sharing the same `TinySceneSpec` scene graph:

- **`@tinyverse/engine/styles/toon`** (`createToonStyle()`): Orthographic isometric miniature diorama with stepped ink outlines, mood/weather sky & particles, and wind motion.
- **`@tinyverse/engine/styles/studio`** (`createStudioStyle()`): Neutral PBR product studio with perspective framing (FOV 40°), 3-point + front-bounce lighting, porcelain/gold/oak turntable pedestal, shadow catcher, `RoomEnvironment` PMREM, and 3 lighting presets (`patisserie_warm`, `minimal_bright`, `editorial_moody`).

Switch live on any mounted scene by updating `spec.style`:

```ts
import { createTinyVerseEngine } from '@tinyverse/engine';
import { createStudioStyle, STUDIO_LIGHT_PRESETS } from '@tinyverse/engine/styles/studio';
import { createToonStyle } from '@tinyverse/engine/styles/toon';
import { createEditorAddon } from '@tinyverse/engine/addons/editor';
import { cakeKit } from '@tinyverse/kit-cake';
import { createHistoryStack } from '@tinyverse/schema';

const history = createHistoryStack(cakeKit.presets[0], 40);

const editor = createEditorAddon({
  initialDragEnabled: true,
  onSelectAttachment: (id) => console.log('selected:', id),
  onCommitAttachmentDrag: (id, surfaceId, uv) => {
    const next = structuredClone(history.current);
    const att = next.attachments.find((item) => item.id === id);
    if (att) {
      att.anchor = { mode: 'surface', surfaceId, uv };
      history.push(next);
      void engine.updateSpec(next);
    }
  },
});

const engine = createTinyVerseEngine(document.getElementById('viewport')!, {
  styles: [createToonStyle(), createStudioStyle()],
  addons: [editor],
});

engine.getRegistries().registerKit(cakeKit);
await engine.init();
await engine.loadSpec(history.current);
engine.start();

// Smooth camera preset transition
engine.setCameraPreset('hero_45', false);

// Switch studio lighting preset while in studio PBR mode
const lightPresetIds = Object.keys(STUDIO_LIGHT_PRESETS); // patisserie_warm, minimal_bright, editorial_moody
await engine.updateSpec({
  ...history.current,
  style: 'studio',
  environment: { ...history.current.environment, studioLightPreset: lightPresetIds[2] },
});

// Toggle rendering modality without rebuilding kit registries
await engine.updateSpec({
  ...history.current,
  style: 'toon',
});
```

## Embedding

### Plain HTML (`<tiny-verse>`)

```html
<script type="module">
  import { registerTinyVerseElement } from '@tinyverse/elements';
  import { cakeKit } from '@tinyverse/kit-cake';
  import { createEditorAddon } from '@tinyverse/engine/addons/editor';
  registerTinyVerseElement();

  const el = document.querySelector('tiny-verse');
  el.addEventListener('tinyverse-ready', () => {
    const engine = el.getEngine();
    engine?.getRegistries().registerKit(cakeKit);
    engine?.useAddon(createEditorAddon());
  });
</script>

<tiny-verse
  kit="cake"
  mode="editor"
  mood="day"
  weather="clear"
  src="https://example.com/scene.json"
></tiny-verse>
```

> **Note (v0.2):** The `kit` and `mode` attributes declare metadata and emit `tinyverse-config-change` events; `<tiny-verse>` does not automatically wire kits or addons. Register kits and addons on `el.getEngine()` inside a `tinyverse-ready` listener as shown above (for example, `engine.getRegistries().registerKit(cakeKit)`, `engine.useAddon(createEditorAddon())`, or `engine.useAddon(createStreetAddon())`).

### React 19 (`<TinyVerseCanvas />`)

```tsx
import { TinyVerseCanvas } from '@tinyverse/elements/react';
import { createEditorAddon } from '@tinyverse/engine/addons/editor';
import { createStudioStyle } from '@tinyverse/engine/styles/studio';
import { createToonStyle } from '@tinyverse/engine/styles/toon';
import { boxKit } from '@tinyverse/kit-box';
import { cakeKit } from '@tinyverse/kit-cake';
import { drinkKit } from '@tinyverse/kit-drink';

const styles = [createToonStyle(), createStudioStyle()];
const addons = [createEditorAddon()];

export function SceneViewer() {
  return (
    <div style={{ width: '100%', height: 480 }}>
      <TinyVerseCanvas
        kits={[drinkKit, boxKit, cakeKit]}
        styles={styles}
        addons={addons}
        spec={cakeKit.presets[0]}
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

Register your kit on `<TinyVerseCanvas kits={[myKit]} />` or `engine.getRegistries().registerKit(myKit)`. See `kits/box-kit` for a beveled box kit reference and `kits/cake-kit` for a pure-3D studio cake kit with `parametric_tiers`, piping toppers, and procedural parts.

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
