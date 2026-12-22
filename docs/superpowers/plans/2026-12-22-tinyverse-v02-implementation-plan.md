# TinyVerse v0.2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver TinyVerse v0.2 — a true dual-modality WebGPU/WebGL2 engine combining cel-shaded orthographic dioramas with perspective PBR studio customization (`styles/studio`, `parametric_tiers`, live `inscription`, `addons/editor`, `@tinyverse/kit-cake`, and upgraded dual-mode `apps/studio`).

**Architecture:** Incremental extension of the v0.1 microkernel (`TinyVerseEngine`) via three clean seams: (1) a dual-projection `CameraRig` (`orthographic` ↔ `perspective`), (2) an ordered `addonHooks[]` array with snapshot gizmo hooks and `SurfaceDescriptor` lookup, and (3) encapsulated TSL studio PBR materials strictly inside `packages/engine/src/materials/studio.ts`. Pure 3D only — zero pricing, shop config, orders, payments, or Mode B UI in TinyVerse.

**Tech Stack:** npm workspaces, TypeScript 5.7, Vite 6, Three.js 0.187 (`three/webgpu` + `three/tsl` + `RoomEnvironment`), React 19 (Studio/elements only), Vitest 2.

**Spec:** [2026-12-22-tinyverse-v02-design.md](../../plans/2026-12-22-tinyverse-v02-design.md)
**Reference Source (read-only):** `SweetDraft/` (never modify `SweetDraft/`; harvest pure 3D math, TSL buttercream, studio turntable, piping, inscription, topper, and surface-picker algorithms).

## Global Constraints

- **Pure 3D & MIT Open-Core boundary:** Zero Supabase, credits, payments, CRM, `ShopConfig`, pricing engines, order sheets, or Mode B UI anywhere in `TinyVerse`.
- **Zero framework leakage:** `@tinyverse/schema` has zero DOM/React/Three imports or globals; `@tinyverse/engine` and `kits/*` have zero React imports.
- **100% TSL encapsulated:** Zero `ShaderMaterial`, `RawShaderMaterial`, `onBeforeCompile`, `compute(`, `renderAsync(`, or `computeAsync(` anywhere; `three/tsl` may ONLY be imported inside `packages/engine/src/materials/`.
- **Deterministic simulation:** `step(dtSeconds)` must never read `Date.now()` or `performance.now()`; `MAX_DT_SECONDS = 0.05`.
- **Backwards compatibility:** All 114 v0.1 tests remain green; `schemaVersion` remains `'0.2'` with purely additive optional fields; `drinkKit` and `boxKit` continue to pass `PLINTH_SIZE = 1.0` and `<= 15` draw calls.
- **Packaging:** `apps/studio` keeps `three` isolated in `vendor-three` and `mediabunny` as a lazy async chunk; zero `@tinyverse/ai` imports in `apps/studio`.
- **Verification baseline:** Every task ends green on `npm run typecheck && npm test` and commits cleanly.

## Review Focus

- **Live `toon ↔ studio` projection switching corrupting `OrbitControls` / `EngineViewState`:** Switching between orthographic `toon` and perspective `studio` (or running `renderSnapshot` / `exportShowcaseVideo` while in either mode) must keep camera framing, aspect ratio, zoom/distance, and `restoreViewState()` exact with zero NaN or stuck camera state (tested in Tasks 2 & 5).
- **Multi-tier lower-ledge attachment dragging clipping into the upper tier:** Dragging an attachment placed on `tier_1` (e.g., 4+6in cake) must clamp both to the outer perimeter of `tier_1` AND outside the inner footprint of `tier_0` (tested in Tasks 1 & 6).
- **Selection ring gizmo leaking into PNG snapshots / MP4 exports:** `addons/editor`'s selection ring must be hidden via `onBeforeSnapshot` and unconditionally restored in `onAfterSnapshot` even if `renderSnapshot()` throws (tested in Task 6).
- **Multi-addon coexistence & disposal:** Attaching both `createStreetAddon()` and `createEditorAddon()` must not overwrite each other's cleanup/snapshot hooks, and disposing one must leave the other intact (tested in Task 2).
- **Studio `RoomEnvironment` PMREM / shadow cleanup on switch or headless Vitest:** `createStudioStyle()` must safely handle headless/mock renderers without crashing, and `dispose()` must release PMREM render target, lights, pedestal geometries/materials, and restore renderer/scene background state (tested in Task 5).

---

### Task 1: `@tinyverse/schema` v0.2 Additive Extensions, Surface Math & `cake-kit` Workspace Alias

**Files:**
- Modify: `packages/schema/src/types.ts`
- Modify: `packages/schema/src/coords.ts`
- Modify: `packages/schema/src/validate.ts`
- Modify: `packages/schema/src/index.ts`
- Modify: `tsconfig.base.json`
- Modify: `vitest.config.ts`
- Modify: `apps/studio/vite.config.ts`
- Modify: `apps/studio/package.json`
- Create: `kits/cake-kit/package.json`
- Create: `kits/cake-kit/src/index.ts` (minimal `export {};` stub)
- Test: `packages/schema/tests/schema-v02.test.ts`

**Interfaces:**
- Consumes: Existing `@tinyverse/schema` v0.2 (`TinySceneSpec`, `SurfaceSpec`, `TierSpec`, `ParametricTiersContainerSpec`, `AttachmentSource`, `StylePlugin`).
- Produces:
  - Types: `CameraPresetId`, `StudioLightPresetId`, `InscriptionFontStyle`, `InscriptionSpec`, `SurfaceDescriptor`
  - Additive optional fields: `TierSpec.{gradient,secondaryColor,roughness,sheen}`, `ParametricTiersContainerSpec.boardColor`, `SurfaceSpec.inscription`, `AttachmentSource.{color,text}`, `StylePlugin.{preferredProjection,cameraFovDeg,configureRenderer}`
  - Pure math helpers in `coords.ts`: `sampleHeartOutline(segments)`, `sampleShapeOutline(shape, segments)`, `clampPointToSurfaceShape(shape, x, z, maxNorm?)`, `clampPointForTierLedge(shape, outerRadius, innerRadius, x, z, pad?)`, `surfaceUvToNormalized(uv)`, `normalizedToSurfaceUv(x, z)`
  - Workspace alias `@tinyverse/kit-cake` registered across `tsconfig.base.json`, `vitest.config.ts`, `apps/studio/vite.config.ts`, and `apps/studio/package.json`.

- [ ] **Step 1: Write failing tests in `packages/schema/tests/schema-v02.test.ts`**
  Cover: (a) valid `parametric_tiers` spec with `gradient`, `secondaryColor`, `roughness`, `sheen`, `boardColor`, `surfaces.inscription.inscription`, and `AttachmentSource.{color,text}` passes `validateSpec()` with 0 warnings; (b) malformed `inscription` (50-char text, unknown `fontStyle`, `NaN` scale/offset/rotation, bad hex) sanitizes cleanly with warnings; (c) `clampPointToSurfaceShape` clamps outside points cleanly onto `round`, `square`, and `heart` outlines; (d) `clampPointForTierLedge` pushes points inside `innerRadius` outward onto the exposed ledge while keeping them inside `outerRadius`; (e) `surfaceUvToNormalized` / `normalizedToSurfaceUv` round-trip within `1e-6`.
- [ ] **Step 2: Run test to verify RED**
  Run: `npm test -- packages/schema/tests/schema-v02.test.ts`
- [ ] **Step 3: Implement additive schema types, validator sanitization, pure surface math, and `kits/cake-kit` workspace stub + aliases**
  Port `sampleHeartOutline` and ledge-clamping math from `SweetDraft/src/core/serialize.ts` (zero DOM/Three deps). Run `npm install` only if needed to link the new workspace package (`kits/cake-kit`).
- [ ] **Step 4: Verify GREEN & commit**
  Run: `npm test -- packages/schema/tests/schema-v02.test.ts packages/schema/tests/schema.test.ts tests/architecture-boundary.test.ts && npm run typecheck`
  Commit: `feat(schema): add v0.2 inscription, tier PBR, camera preset types and surface math`

---

### Task 2: Engine Core — Dual-Projection `CameraRig`, Multi-Addon Hooks, `updateSpec(spec, specId?)` & Non-Square `cellAspect`

**Files:**
- Create: `packages/engine/src/cameraRig.ts`
- Modify: `packages/engine/src/cutout/cutoutMesh.ts`
- Modify: `packages/engine/src/reconciler.ts`
- Modify: `packages/engine/src/TinyVerseEngine.ts`
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/tests/camera-rig-and-hooks.test.ts`

**Interfaces:**
- Consumes: Task 1 (`CameraPresetId`, `SurfaceDescriptor`, `StylePlugin.preferredProjection`, `StylePlugin.cameraFovDeg`).
- Produces:
  - `createCameraRig(initial?: { projection?: 'orthographic' | 'perspective'; fovDeg?: number }): CameraRig` (`getActiveCamera`, `getProjection`, `setProjection`, `getFovDeg`, `updateViewport`, `getCameraDistance`, `setCameraDistance`, `computePresetPose(preset, bounds)` for `hero_45 | front | top | back | iso`)
  - Multi-addon `EngineAddonHost.registerAddonHooks(hooks): () => void` supporting `onClear`, `onTriggerAttachment`, `onBeforeSnapshot`, `onAfterSnapshot` across multiple concurrent addons without overwriting each other!
  - `EngineAddonHost.getSurfaceDescriptors(specId?: string): SurfaceDescriptor[]`
  - `EngineAddonHost.setCameraPreset(preset: CameraPresetId, immediate?: boolean): void`
  - `TinyVerseEngine.updateSpec(nextSpec: TinySceneSpec, specId?: string): Promise<ReconcileDirtyLevel>`
  - `TinyVerseEngine.setCameraPreset(preset: CameraPresetId, immediate?: boolean): void`
  - `TinyVerseEngine.getProjection(): 'orthographic' | 'perspective'`
  - `EngineViewState` additive optional fields: `projection?: 'orthographic' | 'perspective'`, `cameraDistance?: number`, `cameraFovDeg?: number`
  - `cutoutMesh.ts`: true `cellAspect` derived from actual atlas image width/height when available (falling back to `1:1` when missing).

- [ ] **Step 1: Write failing tests in `packages/engine/tests/camera-rig-and-hooks.test.ts`**
  Cover: (a) `CameraRig` switches cleanly between `orthographic` and `perspective` (FOV 40°), preserves world direction & framing on swap, and computes finite poses for all 5 presets (`hero_45`, `front`, `top`, `back`, `iso`); (b) registering 2 addons' hooks via `registerAddonHooks` fires both on `clearMounted` and `onBeforeSnapshot`/`onAfterSnapshot`, and unsubscribing addon 1 leaves addon 2 active; (c) `updateSpec(spec, specId)` targets a matching mounted scene without clobbering sibling plots; (d) `onBeforeSnapshot` / `onAfterSnapshot` wrap `renderOnce` safely even when `captureViewState` / `restoreViewState` round-trip `projection` and `cameraDistance`; (e) `cutoutMesh` uses actual `192×128` `3×2` image dimensions to compute square cell aspect `1.0` instead of `2/3`.
- [ ] **Step 2: Run test to verify RED**
  Run: `npm test -- packages/engine/tests/camera-rig-and-hooks.test.ts`
- [ ] **Step 3: Implement `cameraRig.ts`, multi-addon hooks, `SurfaceDescriptor` plumbing, `updateSpec(spec, specId?)`, and `cellAspect` fix**
  Keep `reconciler.ts` treating `parametric_tiers` color/gradient/roughness/sheen-only edits (same tier count, radii, heights, shapes) and `surfaces.*.inscription` edits as `L1_UNIFORM` when supported cleanly by live handles (fallback `L3_STRUCTURAL` only when structure changes).
- [ ] **Step 4: Verify GREEN & commit**
  Run: `npm test -- packages/engine/tests/camera-rig-and-hooks.test.ts packages/engine/tests/engine-and-reconciler.test.ts packages/engine/tests/cutout-and-styles.test.ts packages/engine/tests/export.test.ts tests/architecture-boundary.test.ts && npm run typecheck`
  Commit: `feat(engine): add dual-projection CameraRig, multi-addon hooks, and cellAspect fix`

---

### Task 3: Encapsulated Studio TSL Materials (`packages/engine/src/materials/studio.ts`)

**Files:**
- Create: `packages/engine/src/materials/studio.ts`
- Modify: `packages/engine/src/materials/index.ts`
- Modify: `packages/engine/src/index.ts` (re-export plain-JS studio material helpers with ZERO `three/tsl` types)
- Test: `packages/engine/tests/studio-materials.test.ts`

**Interfaces:**
- Consumes: `three/tsl` + `three/webgpu` strictly inside `packages/engine/src/materials/studio.ts`.
- Produces (exported from `materials/index.ts` and re-exported as non-TSL helpers from `@tinyverse/engine`):
  - `StudioButtercreamHandle`: `{ material: THREE.Material; update(params: ButtercreamParams): void; dispose(): void }`
  - `createButtercreamMaterial(initial?: ButtercreamParams): StudioButtercreamHandle` (smoothstep vertical gradient, spatula micro-striations, roughness/sheen uniforms)
  - `createPipingMaterial(hex: string, roughness?: number): THREE.Material`
  - `createDripGanacheMaterial(hex?: string): THREE.Material`
  - `createSatinRibbonMaterial(hex: string): THREE.Material`
  - `createGoldMaterial(roughness?: number, hex?: string): THREE.Material`
  - `createPearlMaterial(hex?: string): THREE.Material`
  - `createPorcelainMaterial(hex?: string): THREE.Material`
  - `createOakMaterial(hex?: string): THREE.Material`
  - `createShadowCatcherMaterial(hex?: string, opacity?: number): THREE.Material`

- [ ] **Step 1: Write failing tests in `packages/engine/tests/studio-materials.test.ts`**
  Cover: (a) `createButtercreamMaterial` returns plain `THREE.Material` (`MeshPhysicalNodeMaterial`), updates `primaryColor`/`secondaryColor`/`gradientEnabled`/`minY`/`maxY`/`roughness`/`sheen` safely in-place (clamping `maxY >= minY + 1e-4`), and disposes cleanly; (b) all studio material factories return valid `THREE.Material` instances with expected PBR properties (`metalness`, `roughness`, `clearcoat`, `sheen`) and safe hex fallback; (c) AST boundary guard confirms zero `three/tsl` imports or types leaked outside `packages/engine/src/materials/`.
- [ ] **Step 2: Run test to verify RED**
  Run: `npm test -- packages/engine/tests/studio-materials.test.ts`
- [ ] **Step 3: Implement `packages/engine/src/materials/studio.ts` and wire re-exports**
  Port `createButtercreamMaterial` and studio material presets from `SweetDraft/src/engine/materials/buttercream.ts` and `studioEnv.ts` using a `WeakMap` or closure to hide TSL `UniformNode`s completely from exported TypeScript signatures.
- [ ] **Step 4: Verify GREEN & commit**
  Run: `npm test -- packages/engine/tests/studio-materials.test.ts tests/architecture-boundary.test.ts && npm run typecheck`
  Commit: `feat(engine): add encapsulated TSL studio PBR material facade`

---

### Task 4: Parametric Tiers Geometry (`geometry/tiers.ts`) & Live Inscription Surface (`geometry/inscription.ts`)

**Files:**
- Create: `packages/engine/src/geometry/tiers.ts`
- Create: `packages/engine/src/geometry/inscription.ts`
- Modify: `packages/engine/src/geometry/containers.ts`
- Modify: `packages/engine/src/TinyVerseEngine.ts` (wire `SurfaceDescriptor[]`, `buttercreamHandles` L1 uniform updates, and `inscriptionHandle` L1 live redraw)
- Modify: `packages/engine/src/index.ts`
- Test: `packages/engine/tests/tiers-and-inscription.test.ts`

**Interfaces:**
- Consumes: Task 1 (`ParametricTiersContainerSpec`, `TierSpec`, `InscriptionSpec`, `SurfaceDescriptor`, `sampleHeartOutline`), Task 3 (`createButtercreamMaterial`, `createManagedMaterial`).
- Produces:
  - `TIER_CM_TO_WORLD = 0.1`
  - `computeTierLayout(tiers: TierSpec[]): TierLayout`
  - `sampleTierPerimeter(shape: TierShape, radius: number, count: number): PerimeterSample[]`
  - `createHeartShape(radius: number): THREE.Shape`
  - `buildParametricTiers(spec: TinySceneSpec, ctx: GeometryBuildContext): { group: THREE.Group; metrics: ContainerMetrics; layout: TierLayout; surfaces: SurfaceDescriptor[]; buttercreamHandles: StudioButtercreamHandle[] }`
  - `createInscriptionHandle(): InscriptionHandle` (`group`, `update(spec, layout, shape)`, `dispose()`)
  - `wrapInscriptionLines(text: string): string[]`

- [ ] **Step 1: Write failing tests in `packages/engine/tests/tiers-and-inscription.test.ts`**
  Cover: (a) `computeTierLayout` stacks 1-tier and 2-tier (`4+6in`) specs cleanly bottom-to-top from `y = 0` with exact `tierIndexFromTop` (`0` = top tier); (b) `sampleTierPerimeter` produces strictly outward unit XZ normals for `round`, `square`, and `heart`; (c) `buildParametricTiers` builds valid non-NaN geometry + cake board seated around `y ∈ [-0.015, 0.005]` for all 3 shapes (`round`, `square`, `heart`) and emits accurate `SurfaceDescriptor[]` including `innerExcludeRadius` on lower tiers; (d) `wrapInscriptionLines` splits long strings sensibly; (e) `createInscriptionHandle` works cleanly in headless Node (no `document`) without throwing, and updates top/side placement cleanly with a mocked 2D canvas; (f) `TinyVerseEngine.updateSpec` updates `parametric_tiers` frosting gradient/colors and `surfaces.inscription.inscription` via `L1_UNIFORM` without triggering `L3_STRUCTURAL` rebuilds.
- [ ] **Step 2: Run test to verify RED**
  Run: `npm test -- packages/engine/tests/tiers-and-inscription.test.ts`
- [ ] **Step 3: Implement `tiers.ts`, `inscription.ts`, wire `containers.ts` (`case 'parametric_tiers'`) and `TinyVerseEngine.ts` L1 channels**
  Port `computeTierLayout`, `sampleTierPerimeter`, `createHeartShape`, `buildCakeBodyGroup` (`round` Lathe, `square` beveled rounded prism, `heart` beveled Extrude), and `inscription.ts` from `SweetDraft/src/engine/geometry/`. Export clean public helpers from `packages/engine/src/index.ts`.
- [ ] **Step 4: Verify GREEN & commit**
  Run: `npm test -- packages/engine/tests/tiers-and-inscription.test.ts packages/engine/tests/core-geometry-and-assets.test.ts packages/engine/tests/engine-and-reconciler.test.ts tests/architecture-boundary.test.ts && npm run typecheck`
  Commit: `feat(engine): add parametric_tiers geometry and live inscription surface`

---

### Task 5: Full `@tinyverse/engine/styles/studio` Plugin & Seamless `toon ↔ studio` Runtime Switching

**Files:**
- Modify: `packages/engine/src/styles/studio/index.ts`
- Modify: `packages/engine/src/TinyVerseEngine.ts` (apply `preferredProjection`/`cameraFovDeg`/`configureRenderer`, pass scene/renderer/turntable radius on mount, restore scene background & shadow state cleanly on style switch)
- Test: `packages/engine/tests/studio-style.test.ts`

**Interfaces:**
- Consumes: Task 2 (`CameraRig`), Task 3 (`createPorcelainMaterial`, `createGoldMaterial`, `createOakMaterial`, `createShadowCatcherMaterial`), `RoomEnvironment` from `three/examples/jsm/environments/RoomEnvironment.js`.
- Produces:
  - `STUDIO_LIGHT_PRESETS`: `'patisserie_warm' | 'minimal_bright' | 'editorial_moody'`
  - `createStudioStyle(): StylePlugin<StudioStyleContext, StudioStyleState>` with `id: 'studio'`, `preferredProjection: 'perspective'`, `cameraFovDeg: 40`, `configureRenderer`, `setup`, `applyEnvironment`, `updateTurntableRadius`, `update`, `dispose`.

- [ ] **Step 1: Write failing tests in `packages/engine/tests/studio-style.test.ts`**
  Cover: (a) `createStudioStyle()` declares `preferredProjection: 'perspective'` and `cameraFovDeg: 40`; (b) `setup()` mounts 3-point + front-bounce lights, porcelain/gold/oak turntable pedestal seated at top `y = -0.008`, and shadow catcher inside `scene`, surviving headless environments with no WebGPU/PMREM; (c) `applyEnvironment()` switches cleanly across `patisserie_warm`, `minimal_bright`, and `editorial_moody`; (d) `updateTurntableRadius()` scales plate/rim smoothly clamped to `[1.32, 1.65]` (never overlapping small cups or clipping large 8in cakes); (e) `dispose()` removes lights/turntable, disposes all owned geometries/materials/PMREM target, and restores prior `scene.background` / `scene.environment`; (f) switching a live `TinyVerseEngine` from `toon` (`orthographic`) → `studio` (`perspective`) → `toon` (`orthographic`) preserves valid camera pose, projection, and `restoreViewState()` round-trip!
- [ ] **Step 2: Run test to verify RED**
  Run: `npm test -- packages/engine/tests/studio-style.test.ts`
- [ ] **Step 3: Implement full `styles/studio/index.ts` and hook `preferredProjection` + `updateTurntableRadius` inside `TinyVerseEngine.ts`**
  Port lighting rig, turntable pedestal proportions, and safe `PMREMGenerator` + `RoomEnvironment` setup/teardown from `SweetDraft/src/engine/materials/studioEnv.ts` (use `try/catch` around `PMREMGenerator` in case a mock/headless renderer lacks render-target APIs).
- [ ] **Step 4: Verify GREEN & commit**
  Run: `npm test -- packages/engine/tests/studio-style.test.ts packages/engine/tests/engine-and-reconciler.test.ts packages/engine/tests/cutout-and-styles.test.ts tests/architecture-boundary.test.ts && npm run typecheck`
  Commit: `feat(engine): implement full studio PBR style plugin with seamless projection swap`

---

### Task 6: Full `@tinyverse/engine/addons/editor` Plugin — Surface Raycast Drag, Ledge Clamping, Selection Gizmo & Camera Presets

**Files:**
- Create: `packages/engine/src/addons/editor/surfacePicker.ts`
- Modify: `packages/engine/src/addons/editor/index.ts`
- Test: `packages/engine/tests/editor-addon.test.ts`

**Interfaces:**
- Consumes: Task 1 (`CameraPresetId`, `SurfaceDescriptor`, `clampPointToSurfaceShape`, `clampPointForTierLedge`, `normalizedToSurfaceUv`), Task 2 (`EngineAddonHost`, multi-addon `registerAddonHooks` incl. `onBeforeSnapshot`/`onAfterSnapshot`, `setCameraPreset`).
- Produces:
  - `worldPointToSurfaceUv(worldX, worldZ, surface: SurfaceDescriptor): [number, number]`
  - `createEditorAddon(options?: EditorAddonOptions): AddonPlugin<EngineAddonHost, EditorAddonState>` (`selectAttachment`, `getSelectedAttachmentId`, `setDragEnabled`, `setCameraPreset`, `updateSelectedRing`, `dispose`)
  - Clean `EditorAddonOptions` callbacks: `onSelectAttachment(id: string | null)`, `onDragAttachment(id, surfaceId, uv)`, `onCommitAttachmentDrag(id, surfaceId, uv)`.

- [ ] **Step 1: Write failing tests in `packages/engine/tests/editor-addon.test.ts`**
  Cover: (a) `worldPointToSurfaceUv` clamps cleanly for `round`, `square`, `heart`, and exposed lower-tier ledges (`innerExcludeRadius` keeps lower-tier attachments outside the upper tier footprint!); (b) pointer interactions respect `4px` drag start / `6px` tap thresholds, lock controls only while dragging a hit attachment, ignore multi-touch pinch (`>= 2` pointers), and clear selection on background tap; (c) `onDragAttachment` fires during drag without committing, and `onCommitAttachmentDrag` fires exactly ONCE on pointerup; (d) selection ring gizmo follows the selected attachment and is hidden during `onBeforeSnapshot` and restored in `onAfterSnapshot` (including when a snapshot throws!); (e) `editor` addon coexists cleanly with `street` addon on the same engine instance (disposing one leaves the other working); (f) `setCameraPreset` triggers smooth camera preset transitions for `hero_45`, `front`, `top`, `back`, `iso`.
- [ ] **Step 2: Run test to verify RED**
  Run: `npm test -- packages/engine/tests/editor-addon.test.ts`
- [ ] **Step 3: Implement `surfacePicker.ts` and full `addons/editor/index.ts`**
  Port gesture arbitration and pointer-capture logic from `SweetDraft/src/engine/interaction/surfacePicker.ts` generalized over `SurfaceDescriptor` (zero cake-specific imports!). Wire attachment picking via `userData.attachmentId` / `attachment.id` (ensure `TinyVerseEngine` stamps `userData.attachmentId = attachment.id` on mounted attachment nodes).
- [ ] **Step 4: Verify GREEN & commit**
  Run: `npm test -- packages/engine/tests/editor-addon.test.ts packages/engine/tests/engine-and-reconciler.test.ts packages/engine/tests/export.test.ts tests/architecture-boundary.test.ts && npm run typecheck`
  Commit: `feat(engine): implement surface editor addon with drag clamping and gizmo hooks`

---

### Task 7: Official Pure-3D `@tinyverse/kit-cake` (`kits/cake-kit`)

**Files:**
- Create: `kits/cake-kit/src/piping.ts`
- Create: `kits/cake-kit/src/toppers.ts`
- Create: `kits/cake-kit/src/presets.ts`
- Create: `kits/cake-kit/src/prompts.ts`
- Modify: `kits/cake-kit/src/index.ts`
- Modify: `kits/tests/kits-compliance.test.ts` (add `cakeKit` compliance suite tailored to `parametric_tiers` + keep strict `PLINTH_SIZE = 1.0` & `<= 15` draw-call guards on `drinkKit` / `boxKit`)
- Test: `kits/tests/kits-compliance.test.ts`

**Interfaces:**
- Consumes: `@tinyverse/schema` (`TinySceneSpec`, `KitPromptPack`, `validateSpec`), public `@tinyverse/engine` exports (studio material helpers, `computeTierLayout`, `sampleTierPerimeter`, `createHeartShape`, `EngineCategoryKit`, `EngineBuildContext`). ZERO `three/tsl`, ZERO React, ZERO pricing/shop/SaaS code.
- Produces:
  - `cakeKit: EngineCategoryKit` (`id: 'cake'`, `defaultStyle: 'studio'`)
  - 3 piping style factories (`korean_minimal`, `vintage_lambeth` InstancedMesh shells, `drip_ribbon` glossy ganache drips + bow) registered in `cakeKit.toppers`
  - 13 procedural cake toppers in `cakeKit.parts`: `sign_hbd_gold`, `sign_cloud`, `sign_acrylic_heart`, `candle_spiral`, `candle_minimal`, `candle_number`, `bow_satin`, `fruit_strawberry`, `fruit_blueberry`, `macaron`, `flower_daisy`, `pearl_chain`, `mini_crown`
  - 4 signature presets (`cake-korean-minimal`, `cake-vintage-lambeth`, `cake-strawberry-drip`, `cake-simple-birthday`)
  - `CAKE_PROMPTS: KitPromptPack`.

- [ ] **Step 1: Add failing `cakeKit` compliance tests to `kits/tests/kits-compliance.test.ts`**
  Cover: (a) all 4 presets pass `validateSpec()` with `warnings.length === 0`; (b) every preset builds valid non-NaN geometry seated cleanly on its cake board with positive height; (c) all 3 piping styles and all 13 procedural parts build valid non-empty `Object3D` trees; (d) `CAKE_PROMPTS` is populated with all required prompt fields; (e) zero `three/tsl`, React, `engine/src/materials` internals, or pricing/shop/SaaS references inside `kits/cake-kit`.
- [ ] **Step 2: Run test to verify RED**
  Run: `npm test -- kits/tests/kits-compliance.test.ts`
- [ ] **Step 3: Implement `piping.ts`, `toppers.ts`, `presets.ts`, `prompts.ts`, and `index.ts`**
  Port piping and curated procedural toppers cleanly from `SweetDraft/src/engine/geometry/{piping,toppers}.ts` using ONLY public `@tinyverse/engine` material helpers (`createPipingMaterial`, `createDripGanacheMaterial`, `createSatinRibbonMaterial`, `createGoldMaterial`, `createPearlMaterial`, `createManagedMaterial`) and `three/webgpu` geometry/mesh primitives. Respect `attachment.source.color` overrides and `attachment.source.text` on `candle_number`.
- [ ] **Step 4: Verify GREEN & commit**
  Run: `npm test -- kits/tests/kits-compliance.test.ts tests/architecture-boundary.test.ts && npm run typecheck`
  Commit: `feat(cake-kit): add official pure-3D cake kit with piping, toppers, and presets`

---

### Task 8: `apps/studio` Dual-Modality Playground Upgrade, `README.md` & Full Verification

**Files:**
- Modify: `apps/studio/src/studioModel.ts`
- Modify: `apps/studio/src/App.tsx`
- Modify: `apps/studio/src/components/InspectorPanel.tsx`
- Modify: `apps/studio/src/styles.css`
- Modify: `apps/studio/tests/studio-smoke.test.ts`
- Modify: `README.md`

**Interfaces:**
- Consumes: `@tinyverse/schema` (`createHistoryStack`, `validateSpec`, `CameraPresetId`), `@tinyverse/engine`, `@tinyverse/engine/styles/toon`, `@tinyverse/engine/styles/studio`, `@tinyverse/engine/addons/street`, `@tinyverse/engine/addons/editor`, `@tinyverse/engine/export`, `@tinyverse/elements/react`, `@tinyverse/kit-drink`, `@tinyverse/kit-box`, `@tinyverse/kit-cake`.
- Produces: Dual-modality `TinyVerse Studio` Playground demonstrating live `Toon ↔ Studio PBR` switching across `Drink`, `Box`, and `Cake` (plus `Street Grid` for `Drink + Box`), camera preset pills (`Hero 45°`, `Front`, `Top`, `Back`), `Undo / Redo` (`HistoryStack` 40 steps + `Cmd/Ctrl+Z`), interactive drag-to-reposition attachments via `createEditorAddon()`, attachment add/delete/scale/rotate/color inspector, cake tier/shape/gradient/piping/inscription controls, and updated `README.md`.

- [ ] **Step 1: Add failing smoke tests to `apps/studio/tests/studio-smoke.test.ts`**
  Cover: (a) Studio loads all 3 kits (`drinkKit`, `boxKit`, `cakeKit` — `>= 13` total presets); (b) live `Toon ↔ Studio` style patch updates `spec.style` cleanly through `validateSpec()` without losing container/attachments; (c) `HistoryStack` Undo/Redo helper pushes one snapshot per committed drag/edit and restores prior attachment UV/colors cleanly; (d) cake controls (shape, gradient, piping, inscription text/placement/font) and attachment add/delete/scale/rotate/color patches produce zero-warning valid specs; (e) Studio source contains zero `@tinyverse/ai` or pricing/shop imports.
- [ ] **Step 2: Run test to verify RED**
  Run: `npm test -- apps/studio/tests/studio-smoke.test.ts`
- [ ] **Step 3: Upgrade `studioModel.ts`, `App.tsx`, `InspectorPanel.tsx`, `styles.css`, and `README.md`**
  - Keep all live refs (`viewModeRef`, `activeSpecRef`, `historyRef`, etc.) updated synchronously so rapid edits and pre-boot switches never lose updates.
  - Wire `createEditorAddon()` cleanly in non-street modes; attach selection ring + drag callbacks so dragging commits 1 snapshot to `HistoryStack` on pointerup.
  - Show `Cake` tab, `Toon | Studio PBR` segmented toggle (with Studio light preset selector when active), Camera preset pills (`Hero 45° / Front / Top / Back`), `Undo / Redo` buttons + keyboard shortcuts, Cake panel (Shape, Tier preset, Frosting gradient, Piping, Top/Side Inscription), and Attachment panel (Add part, Selected transform/scale/rotate/color/delete).
  - Keep `Street Grid` scoped to composable `1×1` plinth kits (`drink` + `box`) cleanly.
  - Update `README.md` with v0.2 dual-modality overview, `cake-kit`, `styles/studio`, and `addons/editor` usage examples.
- [ ] **Step 4: Run FULL workspace verification & chunk inspection**
  Run: `npm run typecheck && npm test && npm run build`
  Verify `apps/studio/dist/index.html` references `vendor-three` and `vendor-react` and does NOT preload the lazy `mediabunny` async chunk.
- [ ] **Step 5: Commit**
  Commit: `feat(studio): upgrade playground to dual-modality Toon/Studio editor with cake-kit`
