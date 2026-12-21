# TinyVerse v0.1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build TinyVerse v0.1 — an MIT open-source, AI-native WebGPU/WebGL2 2.5D/3D scene & product configurator monorepo (`@tinyverse/schema`, `@tinyverse/engine`, `@tinyverse/ai`, `@tinyverse/elements`, `@tinyverse/kit-drink`, `@tinyverse/kit-box`, and `apps/studio`) with full architectural boundary guards, 3-level dirty-channel reconciliation, true beveled `rounded_box` geometry, dual-mode AI pipeline, and deterministic PNG/MP4 exports.

**Architecture:** Clean 4-platform-package + N-independent-Kit pnpm monorepo using `package.json#exports` subpaths for tree-shaking (`@tinyverse/engine/cutout`, `/export`, `/styles/toon`, `/addons/street`) while enforcing strict unidirectional dependencies via automated Vitest static boundary tests. All Three.js WebGPU/TSL internals stay encapsulated inside `@tinyverse/engine/src/materials/` so kits and downstream apps never couple to volatile TSL node APIs.

**Tech Stack:** pnpm Workspaces, TypeScript 5.7, Vite 6, Three.js 0.187 (`three/webgpu` + `three/tsl`), `d3-contour`, `simplify-js`, `mediabunny` (dynamic import only), React 19 (elements wrapper & Studio only), Sharp (server AI image processing), Vitest 2.

**Spec:** [2026-12-21-tinyverse-architecture-design.md](file:///Users/robin/code/TinyVerse/docs/plans/2026-12-21-tinyverse-architecture-design.md)
**Reference Codebase:** `/Users/robin/code/micro-diorama` (extract & generalize battle-tested WebGPU/TSL engine, cutouts, street grid, and AI pipeline modules without copying SaaS auth/billing/credits code)

## Global Constraints

- **License & Open-Core boundary:** Entire repository is MIT open-source; zero Supabase Auth, credit ledgers, payment webhooks, or merchant CRM code may exist in `/Users/robin/code/TinyVerse`.
- **Zero framework leakage:** `@tinyverse/schema` has zero DOM, React, or Three.js dependencies; `@tinyverse/engine` has zero React or `kits/*` imports.
- **100% TSL & encapsulated materials:** Zero `ShaderMaterial`, `RawShaderMaterial`, `onBeforeCompile`, `compute(`, `renderAsync(`, or `computeAsync(` anywhere in the repo; `three/tsl` may only be imported inside `packages/engine/src/materials/`.
- **Deterministic simulation:** `step(dtSeconds)` must never call `Date.now()` or `performance.now()`; `MAX_DT_SECONDS = 0.05`.
- **Hardware & mobile invariants:** All loaded texture images must pass through 2D RGBA canvas rasterization (`normalizeTextureImage`); backing buffer pixels capped at `maxBufferPixels = 2_800_000`; `computeOrthoFrustum` blends smoothly with `smoothstep` (no hard threshold); street mode preserves `canvas.style.touchAction = 'pan-y'` while supporting 2-finger pinch (`0.7x–2.6x`).
- **Performance & packaging:** Static geometry batching reduces 200+ procedural meshes per plot to `<= 15` draw calls; `mediabunny` is strictly dynamically imported (`await import('mediabunny')`); every plot fits inside `PLINTH_SIZE = 1.0`.
- **Verification baseline:** Every task ends green on `pnpm typecheck && pnpm test` and commits cleanly.

## Review Focus

- **Stale async load / rapid dispose race:** Rapidly calling `loadSpec()` or `dispose()` while textures are loading must cancel stale mounts via `LoadGeneration` and release GPU textures without leaking (tested in Task 3 & Task 5).
- **Apple WebKit / iOS Safari indexed-palette PNG black-texture bug:** Opaque `colorType=3` PNGs upload as solid black on WebKit WebGPU unless rasterized through a 2D RGBA canvas before GPU upload (tested in Task 3).
- **Malformed LLM JSON & partial AI failure:** Missing fields, negative dimensions, unknown enums, or 1-of-2 image generation failures must never throw or blank the scene; `validateSpec` sanitizes with warnings and Mode A degrades gracefully (tested in Task 2 & Task 7).
- **Exception mid-snapshot leaving viewport corrupted:** If offscreen capture throws inside `renderSnapshot()`, `withSnapshotState`'s `finally` block must unconditionally restore camera frustum, mood, visibility, and pixel ratio (tested in Task 6).
- **High-frequency L1/L2 editor edits triggering L3 geometry rebuilds:** Changing palette, mood, weather, signboard text, or attachment transform must route to `L1_UNIFORM` or `L2_ATTACHMENTS` and never invoke container rebuild or `bakeStaticSubtree` (tested in Task 5).

---

### Task 1: Monorepo Scaffolding, MIT Open-Core Config & Architecture Boundary Guards

**Files:**
- Create: `package.json`
- Create: `pnpm-workspace.yaml`
- Create: `tsconfig.base.json`
- Create: `tsconfig.json`
- Create: `vitest.config.ts`
- Create: `LICENSE`
- Create: `.gitignore`
- Create: `.env.example`
- Create: `packages/schema/package.json`
- Create: `packages/engine/package.json`
- Create: `packages/ai/package.json`
- Create: `packages/elements/package.json`
- Create: `kits/drink-kit/package.json`
- Create: `kits/box-kit/package.json`
- Create: `apps/studio/package.json`
- Test: `tests/architecture-boundary.test.ts`

**Interfaces:**
- Consumes: None (root workspace foundation).
- Produces: Workspace package names `@tinyverse/schema`, `@tinyverse/engine` (with subpath exports `.`, `./cutout`, `./export`, `./styles/toon`, `./styles/studio`, `./addons/street`, `./addons/editor`), `@tinyverse/ai`, `@tinyverse/elements` (`.`, `./react`), `@tinyverse/kit-drink`, `@tinyverse/kit-box`, and root scripts `pnpm typecheck`, `pnpm test`, `pnpm build`.

- [ ] **Step 1: Scaffold workspace config, MIT license, and package manifests**

Create `pnpm-workspace.yaml` covering `packages/*`, `kits/*`, and `apps/*`; create root `package.json` with scripts `dev`, `build`, `typecheck`, `test` and pinned devDependencies (`typescript@^5.7.2`, `vitest@^2.1.8`, `vite@^6.0.5`, `@types/node@^22.10.0`); create `tsconfig.base.json`, root `tsconfig.json`, `vitest.config.ts` (resolving workspace aliases cleanly in tests), `LICENSE` (MIT), `.gitignore`, `.env.example`, and minimal `package.json` + empty `src/index.ts` stubs for each workspace package.

- [ ] **Step 2: Write architecture boundary guard test (`tests/architecture-boundary.test.ts`)**

```ts
describe('TinyVerse architecture boundary guard', () => {
  it('forbids DOM, React, and Three.js imports inside packages/schema', () => { /* scans packages/schema/src */ });
  it('forbids React, kits/*, and apps/* imports inside packages/engine', () => { /* scans packages/engine/src */ });
  it('encapsulates three/tsl strictly inside packages/engine/src/materials', () => { /* forbids three/tsl outside materials/ */ });
  it('forbids legacy shaders, compute shaders, and deprecated async render APIs across packages/engine', () => {
    // forbids ShaderMaterial, RawShaderMaterial, onBeforeCompile, compute(, renderAsync(, computeAsync(
  });
  it('forbids wall-clock reads inside deterministic step(dtSeconds) methods', () => {
    // forbids Date.now( and performance.now( inside step(...)
  });
  it('forbids SaaS auth/billing/credit code anywhere in the open-source repo', () => {
    // forbids @supabase/supabase-js, credit_ledger, creem webhook imports
  });
});
```

- [ ] **Step 3: Install workspace dependencies and run boundary tests + typecheck**

Run: `pnpm install && pnpm test tests/architecture-boundary.test.ts && pnpm typecheck`
Expected: All 6 architecture boundary tests PASS and `tsc --noEmit` exits 0.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "chore: scaffold TinyVerse pnpm monorepo with architecture boundary guards"
```

---

### Task 2: `@tinyverse/schema` v0.2 — Declarative Contract, Tolerant Validator, v0.1 Migrator & HistoryStack

**Files:**
- Create: `packages/schema/src/types.ts`
- Create: `packages/schema/src/coords.ts`
- Create: `packages/schema/src/validate.ts`
- Create: `packages/schema/src/migrate.ts`
- Create: `packages/schema/src/history.ts`
- Create: `packages/schema/src/index.ts`
- Test: `packages/schema/tests/schema.test.ts`

**Interfaces:**
- Consumes: None (`0` external dependencies).
- Produces:
  - `CURRENT_SCHEMA_VERSION = '0.2'`, `PLINTH_SIZE = 1.0`, `PLINTH_HEIGHT = 0.072`
  - Types: `TinySceneSpec`, `ContainerSpec` (`frustum` | `rounded_box` | `parametric_tiers` | `custom_glb`), `SurfaceSpec`, `AttachmentSpec`, `EnvironmentSpec`, `SignboardSpec`, `PaletteSpec`, `TopperSpec`, `PlinthSpec`, `CategoryKit`, `StylePlugin`, `AddonPlugin`, `DirtyLevel`
  - `validateSpec(raw: unknown): { spec: TinySceneSpec; warnings: string[] }`
  - `migrateV01ToV02(v01: LegacyDioramaSpecV01): TinySceneSpec`
  - `createHistoryStack<T>(initial: T, maxEntries?: number): HistoryStack<T>` (`push`, `undo`, `redo`, `canUndo`, `canRedo`, `current`)
  - `isoToWorld(gx: number, gz: number, pitch?: number): { x: number; z: number }`, `worldToIso(x: number, z: number, pitch?: number): { gx: number; gz: number }`

- [ ] **Step 1: Write failing tests in `packages/schema/tests/schema.test.ts`**

Test assertions covering:
1. Valid v0.2 `frustum` and `rounded_box` specs pass `validateSpec()` with `warnings.length === 0`.
2. Malformed LLM JSON (`null`, `{}`, negative `height: -5`, `NaN` bevelRadius, unknown `mood: 'disco'`, `rating: 99`, non-hex color) returns a safe, renderable `TinySceneSpec` with non-empty `warnings` and never throws (**Review Focus: Malformed LLM JSON**).
3. `migrateV01ToV02()` losslessly maps a DrinkDiora v0.1 `DioramaSpec` (including `atlas.cupWrap`, `atlas.stickerSheet`, `mascots`, `props`, `signboard`, `rearEasterEgg`, `defaultMood`, `weather`) into a valid v0.2 `TinySceneSpec` that passes `validateSpec()`.
4. `createHistoryStack(initial, 40)` supports `push`/`undo`/`redo`, clears redo branch on new `push`, and drops oldest snapshots beyond `maxEntries = 40`.
5. `isoToWorld` / `worldToIso` round-trips within `1e-6`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test packages/schema/tests/schema.test.ts`
Expected: FAIL with missing exports from `@tinyverse/schema`.

- [ ] **Step 3: Implement `@tinyverse/schema` modules**

Implement `types.ts`, `coords.ts`, `validate.ts`, `migrate.ts`, `history.ts`, and re-export from `index.ts`. Reference `/Users/robin/code/micro-diorama/src/schema/{types,validate,iso}.ts` for exact clamping ranges and hex color sanitization rules while generalizing to v0.2 `ContainerSpec`, `SurfaceSpec` (with PBR `maps: { albedo, normal?, roughness?, metalness?, mask? }`), `AttachmentSpec` (`slot` + `surface` anchors), and plugin interfaces.

- [ ] **Step 4: Run tests and typecheck to verify pass**

Run: `pnpm test packages/schema/tests/schema.test.ts && pnpm test tests/architecture-boundary.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/schema
git commit -m "feat(schema): add v0.2 TinySceneSpec, tolerant validator, v0.1 migrator and history stack"
```

---

### Task 3: `@tinyverse/engine` Core Infrastructure — `AssetResolver`, TSL Material Facade, `rounded_box` & GLB Slots

**Files:**
- Create: `packages/engine/src/assets/resolver.ts`
- Create: `packages/engine/src/materials/index.ts`
- Create: `packages/engine/src/geometry/smoothNormals.ts`
- Create: `packages/engine/src/geometry/outline.ts`
- Create: `packages/engine/src/geometry/containers.ts`
- Create: `packages/engine/src/geometry/glbSlots.ts`
- Create: `packages/engine/src/geometry/staticBatcher.ts`
- Test: `packages/engine/tests/core-geometry-and-assets.test.ts`

**Interfaces:**
- Consumes: `@tinyverse/schema` (`TinySceneSpec`, `ContainerSpec`, `PLINTH_SIZE`).
- Produces:
  - `normalizeTextureImage(img: ImageLike, createCanvas?: CanvasFactory): CanvasLike`
  - `createAssetResolver(options?: { maxCacheEntries?: number; protocols?: Record<string, AssetProtocolHandler> }): AssetResolver` (`loadTexture`, `releaseTexture`, `registerProtocol`, `disposeAll`, `getStats`)
  - Internal material facade in `materials/index.ts`: `createManagedMaterial(options: ManagedMaterialOptions): THREE.Material`, `createSharedSceneUniforms()`, `createInvertedHullOutlineMaterial(inkHex: string, width: number)` (zero TSL node types in exported public types)
  - `buildContainer(spec: TinySceneSpec, textures: ResolvedSurfaceMaps, ctx: GeometryBuildContext): { group: THREE.Group; metrics: ContainerMetrics }` supporting both `frustum` and true beveled `rounded_box` (ExtrudeGeometry / chamfered rounded prism with clean non-stretched UVs, optional lid crease & front display window)
  - `extractGlbSlots(root: THREE.Object3D): { slots: Record<string, THREE.Matrix4>; uvTargets: Record<string, THREE.Mesh> }`
  - `bakeStaticSubtree(root: THREE.Group, dynamicNames: Set<string>): { drawCallCount: number; disposedCount: number }`

- [ ] **Step 1: Write failing tests in `packages/engine/tests/core-geometry-and-assets.test.ts`**

Test assertions covering:
1. `normalizeTextureImage()` always rasterizes source images onto a 2D RGBA canvas even when opaque (**Review Focus: Apple WebKit indexed-palette PNG black-texture bug**).
2. `createAssetResolver({ maxCacheEntries: 2 })` deduplicates concurrent loads of the same URI, resolves custom `kit://` protocol handlers, evicts LRU unreferenced textures calling `.dispose()`, and releases everything on `disposeAll()` (**Review Focus: Stale async load / GPU leak**).
3. `buildContainer()` builds `frustum` and true beveled `rounded_box` (`bevelRadius > 0`) with valid non-NaN positions/normals/UVs and bounding box matching `{ width, depth, height }` strictly inside `PLINTH_SIZE = 1.0`.
4. `extractGlbSlots()` discovers `slot_*` transforms and `uv_*` meshes from a mocked `THREE.Group` hierarchy.
5. `bakeStaticSubtree()` merges 220 procedural meshes down to `<= 15` draw calls while keeping named dynamic subtrees (`container`, `signboard_target`, `attachments`) unbaked.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test packages/engine/tests/core-geometry-and-assets.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement `AssetResolver`, internal TSL facade, `rounded_box` + `frustum`, GLB slots & static batcher**

Port & clean up `smoothNormals.ts`, `outline.ts`, `staticBatcher.ts`, and TSL toon uniforms/materials from `/Users/robin/code/micro-diorama/src/engine/geometry/` and `src/engine/materials/toon.ts`. Implement true beveled `rounded_box` geometry using a rounded-rect `THREE.Shape` + `ExtrudeGeometry` (bevelEnabled, rotated upright so Y is height, normalized wrap UVs around the 4 vertical faces and clean top UV). Implement `AssetResolver` and `extractGlbSlots`.

- [ ] **Step 4: Run tests and boundary checks to verify pass**

Run: `pnpm test packages/engine/tests/core-geometry-and-assets.test.ts && pnpm test tests/architecture-boundary.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/engine
git commit -m "feat(engine): add AssetResolver, TSL material facade, true rounded_box, GLB slots and batcher"
```

---

### Task 4: `@tinyverse/engine/cutout` & `@tinyverse/engine/styles/toon` — 2.5D Cutout Pipeline & Style Plugins

**Files:**
- Create: `packages/engine/src/cutout/atlas.ts`
- Create: `packages/engine/src/cutout/contour.ts`
- Create: `packages/engine/src/cutout/cutoutMesh.ts`
- Create: `packages/engine/src/cutout/index.ts`
- Create: `packages/engine/src/styles/toon/moods.ts`
- Create: `packages/engine/src/styles/toon/weather.ts`
- Create: `packages/engine/src/styles/toon/particles.ts`
- Create: `packages/engine/src/styles/toon/interiorWindow.ts`
- Create: `packages/engine/src/styles/toon/atmosphere.ts`
- Create: `packages/engine/src/styles/toon/index.ts`
- Create: `packages/engine/src/styles/studio/index.ts`
- Test: `packages/engine/tests/cutout-and-styles.test.ts`

**Interfaces:**
- Consumes: `@tinyverse/schema` (`StylePlugin`, `MoodId`, `WeatherId`, `AttachmentSpec`), `@tinyverse/engine` internal `AssetResolver` & `materials/index.ts`.
- Produces:
  - `@tinyverse/engine/cutout`: `extractCellRgba`, `traceAlphaContour`, `createExtrudedCutoutMesh`, `createBillboardCutoutRig`
  - `@tinyverse/engine/styles/toon`: `createToonStyle(): StylePlugin`, `MOOD_PRESETS`, `WEATHER_PRESETS`, `lerpMoodValues`, `lerpWeatherValues`, `kmhToBeaufort`, `combineAtmosphere`, `computeSunState`
  - `@tinyverse/engine/styles/studio`: `createStudioStyle(): StylePlugin` (clean v0.1 contract stub ready for v0.2 PBR expansion)

- [ ] **Step 1: Write failing tests in `packages/engine/tests/cutout-and-styles.test.ts`**

Test assertions covering:
1. `traceAlphaContour()` extracts a closed simplified polygon from a synthetic 64×64 RGBA circle sprite and gracefully falls back to a unit quad on an all-transparent cell without throwing.
2. `createExtrudedCutoutMesh()` and `createBillboardCutoutRig()` produce valid geometry/group hierarchies with non-zero bounding boxes.
3. `createToonStyle()` satisfies `StylePlugin`, interpolates `day -> sunset -> night` and `clear -> rain -> snow` smoothly, and maps wind km/h to Beaufort scale (`0..12`).
4. `createStudioStyle()` satisfies `StylePlugin` interface without exposing any `three/tsl` types.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test packages/engine/tests/cutout-and-styles.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement cutout subpath and toon/studio style plugins**

Port and generalize `cutouts/{atlas,contour,cutoutMesh}.ts` and `moods.ts`, `weather.ts`, `particles.ts`, `materials/{interiorWindow,backdrop,celestial,clouds}.ts` from `/Users/robin/code/micro-diorama/src/engine/`, routing all TSL node creation through `packages/engine/src/materials/` so the boundary test enforcing TSL encapsulation stays green.

- [ ] **Step 4: Run tests and boundary checks to verify pass**

Run: `pnpm test packages/engine/tests/cutout-and-styles.test.ts && pnpm test tests/architecture-boundary.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/engine
git commit -m "feat(engine): add 2.5D cutout subpath and toon/studio style plugins"
```

---

### Task 5: `@tinyverse/engine` Runtime, 3-Level Dirty-Channel Reconciler & `@tinyverse/engine/addons/street`

**Files:**
- Create: `packages/engine/src/reconciler.ts`
- Create: `packages/engine/src/registries.ts`
- Create: `packages/engine/src/TinyVerseEngine.ts`
- Create: `packages/engine/src/index.ts`
- Create: `packages/engine/src/addons/street/streetscape.ts`
- Create: `packages/engine/src/addons/street/interactions.ts`
- Create: `packages/engine/src/addons/street/index.ts`
- Create: `packages/engine/src/addons/editor/index.ts`
- Test: `packages/engine/tests/engine-and-reconciler.test.ts`

**Interfaces:**
- Consumes: `@tinyverse/schema`, Task 3 (`AssetResolver`, `buildContainer`, `bakeStaticSubtree`), Task 4 (`StylePlugin`, `cutout`).
- Produces:
  - `classifySpecDiff(prev: TinySceneSpec | null, next: TinySceneSpec): DirtyLevel` (`'none' | 'L1_UNIFORM' | 'L2_ATTACHMENTS' | 'L3_STRUCTURAL'`)
  - `LoadGeneration`, `clampDeltaTime`, `computeOrthoFrustum`, `computeEffectivePixelRatio`, `computeSpringPop`, `easeInOutCubic`
  - `createTinyVerseEngine(host: HTMLElement, options: TinyVerseEngineOptions): TinyVerseEngine` (`init`, `loadSpec`, `updateSpec`, `setMood`, `setWeather`, `setWindSpeed`, `updateSurfaceText`, `step`, `on`, `dispose`, `getStats`)
  - `@tinyverse/engine/addons/street`: `createStreetAddon(): StreetAddon` (`setGridSpecs`, `flyToSpecFromGrid`, `flyBackToStreet`, `STREET_PITCH`, `MascotAnimator`)
  - `@tinyverse/engine/addons/editor`: `createEditorAddon(): AddonPlugin` (v0.1 contract stub for v0.2 surface dragging)

- [ ] **Step 1: Write failing tests in `packages/engine/tests/engine-and-reconciler.test.ts`**

Test assertions covering:
1. `classifySpecDiff()` returns `'L1_UNIFORM'` when only `palette`, `environment`, or `surfaces.signboard.textCanvas` changes; `'L2_ATTACHMENTS'` when only `attachments` changes; `'L3_STRUCTURAL'` when `kit`, `container`, `layout`, `topper`, or `plinth` changes; and `'none'` when identical (**Review Focus: High-frequency L1/L2 editor edits never triggering L3 rebuild**).
2. `LoadGeneration` invalidates earlier async tokens on rapid `next()` and after `dispose()` (**Review Focus: Stale async load race**).
3. `computeOrthoFrustum()` is strictly continuous (no jump > 1%) across portrait aspect ratios `0.45..1.8` and `frustumHalf` `0.64..2.4`.
4. `computeEffectivePixelRatio(3840, 2160, 2, 2)` caps backing buffer pixels to `<= 2_800_000` while preserving `2.0` on a `390×844` mobile viewport.
5. `clampDeltaTime` enforces `0 <= dt <= 0.05`; `step(dt)` advances deterministic clock with zero wall-clock reads.
6. Street interaction controller restores `canvas.style.touchAction = 'pan-y'` in street mode and clamps 2-finger pinch zoom to `[0.7, 2.6]`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test packages/engine/tests/engine-and-reconciler.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement Reconciler, `TinyVerseEngine`, and Street/Editor Addons**

Implement `reconciler.ts`, `registries.ts` (kit/container/layout/topper/part registry), `TinyVerseEngine.ts` (WebGPU init with WebGL2 fallback, 3-level dirty-channel execution, event emitter, `AssetResolver` lifecycle), and port/generalize `streetscape.ts` + `interactions.ts` (including zero-rebuild parked street siblings, grounded hover lifting only `contentGroup`, and `MascotAnimator`) into `addons/street/`.

- [ ] **Step 4: Run tests and boundary checks to verify pass**

Run: `pnpm test packages/engine/tests/engine-and-reconciler.test.ts && pnpm test tests/architecture-boundary.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/engine
git commit -m "feat(engine): add TinyVerseEngine runtime, 3-level dirty reconciler and street addon"
```

---

### Task 6: `@tinyverse/engine/export` & `@tinyverse/elements` — Snapshots, Dynamic MP4 Export & `<tiny-verse>`

**Files:**
- Create: `packages/engine/src/export/snapshot.ts`
- Create: `packages/engine/src/export/video.ts`
- Create: `packages/engine/src/export/index.ts`
- Create: `packages/elements/src/web-component.ts`
- Create: `packages/elements/src/react.tsx`
- Create: `packages/elements/src/index.ts`
- Test: `packages/engine/tests/export.test.ts`
- Test: `packages/elements/tests/elements.test.ts`

**Interfaces:**
- Consumes: `@tinyverse/schema`, `@tinyverse/engine` (`TinyVerseEngine`).
- Produces:
  - `@tinyverse/engine/export`: `withSnapshotState(capture, restore, fn)`, `renderSnapshot(engine, options)`, `computeShowcaseFrameState(tSec, durationSec)`, `exportShowcaseVideo(engine, options)` (dynamically imports `mediabunny`)
  - `@tinyverse/elements`: `TinyVerseElement` (`<tiny-verse>` custom element), `registerTinyVerseElement()`
  - `@tinyverse/elements/react`: `<TinyVerseCanvas />`, `useTinyVerseEngine()`

- [ ] **Step 1: Write failing tests in `packages/engine/tests/export.test.ts` and `packages/elements/tests/elements.test.ts`**

Test assertions covering:
1. `withSnapshotState()` unconditionally executes `restore(captured)` even when `fn()` throws synchronously or rejects asynchronously (**Review Focus: Exception mid-snapshot leaving viewport corrupted**).
2. `computeShowcaseFrameState()` produces deterministic camera azimuth/mood/progress across `3:4`, `9:16`, `1:1`, `16:9` × `5s/10s/15s`.
3. Static source scan confirms `packages/engine/src/index.ts` does not statically import `mediabunny` and `video.ts` uses dynamic `import('mediabunny')`.
4. `TinyVerseElement` defines observed attributes (`src`, `kit`, `mode`, `mood`, `weather`) and safely disposes the engine on disconnect.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test packages/engine/tests/export.test.ts packages/elements/tests/elements.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement export subpath and Web Component / React wrapper**

Port `videoExport.ts` and `withSnapshotState` from `/Users/robin/code/micro-diorama/src/engine/` into `packages/engine/src/export/`, ensuring `mediabunny` is loaded exclusively via dynamic `import()`. Implement `<tiny-verse>` Custom Element and thin `<TinyVerseCanvas />` React wrapper in `packages/elements/`.

- [ ] **Step 4: Run tests and typecheck to verify pass**

Run: `pnpm test packages/engine/tests/export.test.ts packages/elements/tests/elements.test.ts && pnpm test tests/architecture-boundary.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/engine packages/elements
git commit -m "feat(export,elements): add deterministic snapshot/MP4 export and <tiny-verse> element"
```

---

### Task 7: `@tinyverse/ai` — Provider-Agnostic Dual-Mode AI Pipeline (Mode A + Mode B)

**Files:**
- Create: `packages/ai/src/types.ts`
- Create: `packages/ai/src/providers/mock.ts`
- Create: `packages/ai/src/providers/dashscope.ts`
- Create: `packages/ai/src/providers/gemini.ts`
- Create: `packages/ai/src/providers/openai.ts`
- Create: `packages/ai/src/providers/router.ts`
- Create: `packages/ai/src/postprocess/imageSanitizer.ts`
- Create: `packages/ai/src/postprocess/atlasProcessor.ts`
- Create: `packages/ai/src/storage/index.ts`
- Create: `packages/ai/src/guard/rateLimit.ts`
- Create: `packages/ai/src/modeA.ts`
- Create: `packages/ai/src/modeB.ts`
- Create: `packages/ai/src/index.ts`
- Test: `packages/ai/tests/ai-pipeline.test.ts`

**Interfaces:**
- Consumes: `@tinyverse/schema` (`TinySceneSpec`, `validateSpec`).
- Produces:
  - `createAiProviderRouter(env?: Record<string, string | undefined>): AiProvider` (auto-routes DashScope / Gemini / OpenAI → offline Mock when keys absent)
  - `runModeAPipeline(input: ModeAInput): Promise<ModeAResult>` (returns `{ previewSpec, finalSpec, assets, warnings }`)
  - `runModeBPreview(input: ModeBInput): Promise<ModeBResult>` (returns `{ imageBuffer, mimeType, providerUsed }`)
  - `featherCylindricalSeam(rgba, width, height)`, `processStickerSheet(rgba, width, height, options)`
  - `createStorageAdapter(config)`, `createSlidingWindowRateLimiter({ maxRequests, windowMs })`

- [ ] **Step 1: Write failing tests in `packages/ai/tests/ai-pipeline.test.ts`**

Test assertions covering:
1. `createAiProviderRouter({})` cleanly selects `mock` provider with zero API keys.
2. `runModeAPipeline()` emits a valid immediate `previewSpec`, runs parallel wrap + sticker generation, and when wrap generation fails twice (after 1× retry), gracefully degrades to solid-color surface with a warning while still returning a valid `finalSpec` (**Review Focus: Partial AI failure degradation**).
3. `runModeBPreview()` routes primary provider → fallback provider → mock on failure, returning a valid PNG buffer.
4. `featherCylindricalSeam()` blends left/right edge pixels seamlessly; `processStickerSheet()` removes solid chroma background and clears interior holes.
5. `createSlidingWindowRateLimiter({ maxRequests: 2, windowMs: 1000 })` allows 2 calls, rejects the 3rd, and allows again after window advances.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test packages/ai/tests/ai-pipeline.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement `@tinyverse/ai` providers, post-processing, storage, Mode A & Mode B**

Port and generalize `providers.mjs`, `pipeline.mjs`, `storage.mjs`, `rateLimit.mjs`, and `scripts/lib/atlasPipeline.mjs` from `/Users/robin/code/micro-diorama/` into typed TypeScript modules under `packages/ai/src/`, stripping all DrinkDiora-specific auth/credit dependencies and adding `modeB.ts` (3D-to-Photo img2img preview).

- [ ] **Step 4: Run tests and typecheck to verify pass**

Run: `pnpm test packages/ai/tests/ai-pipeline.test.ts && pnpm test tests/architecture-boundary.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/ai
git commit -m "feat(ai): add provider-agnostic Mode A and Mode B AI pipelines"
```

---

### Task 8: Official Reference Kits — `@tinyverse/kit-drink` & `@tinyverse/kit-box`

**Files:**
- Create: `kits/drink-kit/src/parts/index.ts`
- Create: `kits/drink-kit/src/layouts/index.ts`
- Create: `kits/drink-kit/src/toppers.ts`
- Create: `kits/drink-kit/src/presets.ts`
- Create: `kits/drink-kit/src/prompts.ts`
- Create: `kits/drink-kit/src/index.ts`
- Create: `kits/box-kit/src/toppers.ts`
- Create: `kits/box-kit/src/presets.ts`
- Create: `kits/box-kit/src/prompts.ts`
- Create: `kits/box-kit/src/index.ts`
- Test: `kits/tests/kits-compliance.test.ts`

**Interfaces:**
- Consumes: `@tinyverse/schema` (`CategoryKit`, `TinySceneSpec`, `validateSpec`, `PLINTH_SIZE`), `@tinyverse/engine` (public geometry & material facade only — zero `three/tsl` imports).
- Produces:
  - `drinkKit: CategoryKit` (`id: 'drink'`, 3 layouts `annex_slide` / `curved_stair_cream` / `curved_stair_flat`, 5 toppers, DrinkDiora presets migrated to v0.2, Drink prompt pack)
  - `boxKit: CategoryKit` (`id: 'box'`, `rounded_box` presets for `cake_box`, `blind_box`, `gift_box`, ribbon/flap/window toppers, Box prompt pack)

- [ ] **Step 1: Write failing compliance tests in `kits/tests/kits-compliance.test.ts`**

Test assertions covering:
1. Both `drinkKit` and `boxKit` pass `validateSpec()` with zero warnings for every bundled preset.
2. Every preset in `drinkKit` and `boxKit` builds a valid scene tree strictly contained inside `PLINTH_SIZE = 1.0` (`|x| <= 0.52`, `|z| <= 0.52`, `y >= -0.08`).
3. Static batching every preset from both kits yields `<= 15` draw calls.
4. Neither kit imports `three/tsl` or `@tinyverse/engine/src/materials` internals.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test kits/tests/kits-compliance.test.ts`
Expected: FAIL with missing kit exports.

- [ ] **Step 3: Implement `drinkKit` and `boxKit`**

Port DrinkDiora's layouts, toppers, parts, presets, and prompts into `kits/drink-kit/src/` conforming to `CategoryKit` (migrated to v0.2 `TinySceneSpec` + procedural offline SVG/data-URI placeholder textures so kits work zero-network out of the box). Author `kits/box-kit/src/` utilizing true beveled `rounded_box`, box-specific toppers (ribbon bow, tuck flap, display window), 3 polished presets (Cake Box, Blind Box, Gift Box), and a Box AI prompt pack.

- [ ] **Step 4: Run tests and boundary checks to verify pass**

Run: `pnpm test kits/tests/kits-compliance.test.ts && pnpm test tests/architecture-boundary.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add kits
git commit -m "feat(kits): add official drink-kit and rounded_box box-kit plugins"
```

---

### Task 9: `apps/studio` — TinyVerse Open-Source Playground, Docs & Full Verification

**Files:**
- Create: `apps/studio/index.html`
- Create: `apps/studio/vite.config.ts`
- Create: `apps/studio/src/main.tsx`
- Create: `apps/studio/src/App.tsx`
- Create: `apps/studio/src/components/InspectorPanel.tsx`
- Create: `apps/studio/src/components/ExportModal.tsx`
- Create: `apps/studio/src/styles.css`
- Create: `README.md`
- Test: `apps/studio/tests/studio-smoke.test.ts`

**Interfaces:**
- Consumes: `@tinyverse/schema`, `@tinyverse/engine`, `@tinyverse/engine/styles/toon`, `@tinyverse/engine/addons/street`, `@tinyverse/engine/export`, `@tinyverse/elements/react`, `@tinyverse/kit-drink`, `@tinyverse/kit-box`.
- Produces: Runnable `TinyVerse Studio` Playground (`pnpm --filter @tinyverse/studio dev` / `build`) and public `README.md` with architecture diagram, quickstart, and Kit authoring guide.

- [ ] **Step 1: Write failing smoke test in `apps/studio/tests/studio-smoke.test.ts`**

Test assertions verifying Studio's kit registry loads both `drinkKit` and `boxKit` presets, produces valid embed snippets (`<tiny-verse kit="..." mood="..." mode="...">`), and applies live L1 signboard/mood/palette patches cleanly through `validateSpec()`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test apps/studio/tests/studio-smoke.test.ts`
Expected: FAIL with missing Studio modules.

- [ ] **Step 3: Implement `apps/studio` Playground and root `README.md`**

Build clean, minimal Studio UI:
- Left/Top bar: Kit switcher (`Drink` / `Box` / `Street Grid`), Preset selector, Backend badge (`WebGPU` / `WebGL2`), FPS / Draw-call stats readout.
- Center: `<TinyVerseCanvas />` 3D interactive viewport (supports 360° closeup & `N×M` street fly-in/out).
- Right Inspector: Visual controls (Mood `day/sunset/night`, Weather `clear/cloudy/rain/snow`, Wind slider, Palette colors, live Signboard text) + JSON Spec tab (with live `validateSpec` warnings).
- Export Modal: One-click PNG Snapshot (transparent/solid), 1080p MP4 Showcase Video (`3:4` / `9:16` / `1:1` / `16:9`), and copyable `<tiny-verse>` HTML embed snippet.
- Configure `apps/studio/vite.config.ts` with `manualChunks` isolating `three` from Studio UI.
- Write concise MIT `README.md` explaining TinyVerse positioning, architecture, local run commands, and creating a custom Kit.

- [ ] **Step 4: Run full workspace verification**

Run: `pnpm typecheck && pnpm test && pnpm build`
Expected: Zero TypeScript errors, all Vitest suites passing (including architecture boundary, geometry bounds, batching, dirty-channel, cutout, export, AI Mock, and kit compliance tests), and clean production Vite bundle for `apps/studio` with `mediabunny` emitted as a lazy async chunk.

- [ ] **Step 5: Commit**

```bash
git add apps/studio README.md
git commit -m "feat(studio): add TinyVerse Studio playground and documentation"
```
