# TinyVerse（微境）— 开源 AI-Native WebGPU 2.5D/3D 场景与商品定制引擎架构设计

- **日期**：2026-12-21
- **仓库目录**：`/Users/robin/code/TinyVerse`
- **开源协议**：MIT（Open-Core 边界：全仓纯开源，商业认证/点数/支付/商家后台留在下游私有业务仓）
- **参考基线**：
  - `/Users/robin/code/micro-diorama`（DrinkDiora，已验证 WebGPU/TSL、2.5D 立牌、街区、MP4 导出、93 个通过测试）
  - `/Users/robin/code/SweetDraft`（甜稿，B2B2C 参数化蛋糕定制器 + 棚拍 PBR + AI 定妆 + 报价工单设计）

---

## 1. 产品定位与核心设计原则

**一句话定位**：**TinyVerse** 是一个基于 **WebGPU（自动降级 WebGL2）+ 100% TSL** 的开源 **2.5D/3D 受控场景与商品定制引擎**，通过「参数化固定 3D 骨架 + 双模式 AI 视觉管线 + 可插拔画风/交互/行业 Kit」，同时支撑**创意微缩互动展示（如 DrinkDiora）**与**商业商品定制编辑（如 SweetDraft / 包装 / 礼盒 / 盲盒）**。

### 1.1 四条顶层架构原则
1. **「4 平台包 + N 个独立 Kit」的逻辑微内核**：物理包精简（通过 `package.json#exports` 子路径实现 Tree-shaking），逻辑分层严格（靠 Vitest 静态边界测试锁死单向依赖）。
2. **固定 3D 骨架 × 双模式 AI 闭环**：
   - **Mode A（Asset-in-3D）**：AI 生成无缝 UV 贴图与 3×2 贴纸图集 → 经接缝羽化与 Marching Squares 轮廓挤出，贴入实时 3D 场景 60fps 交互；
   - **Mode B（3D-to-Photo）**：引擎静默离屏输出干净多视角 3D 骨架图 + 结构化 Spec → 双通道 AI 图生图输出影棚写实定妆照。
3. **三级增量更新（Dirty Channels）**：告别“改一个颜色/摆件就全量重建场景”，原生具备 60fps 商业编辑器响应速度。
4. **TSL 内部收口 & 实战红线代码化**：严禁向 `kits/*` 或业务层暴露 `three/tsl` 原生节点类型，隔离 Three.js WebGPU 快速迭代风险；完整继承 `micro-diorama` 全部硬件兼容与性能红线。

### 1.2 刻意守住的架构边界（Non-Goals）
- ❌ 不做重型工业 CAD（NURBS / 布尔运算 / 工程制图）或大型开放世界游戏引擎（千万面地形 / 复杂刚体物理）。
- ❌ 不在开源仓库内混入 Supabase Auth、积分账本、支付 Webhook、商家 CRM/订单后台等商业 SaaS 代码。

---

## 2. Monorepo 目录拓扑与依赖 DAG

采用 **`pnpm workspaces` + TypeScript Project References + Vite + Vitest**：

```text
TinyVerse/
├── package.json                       # pnpm workspace root, shared scripts & dev tooling
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── packages/
│   ├── schema/                        # @tinyverse/schema (0 DOM / 0 Three deps)
│   │   └── src/
│   │       ├── types.ts               # v0.2 TinySceneSpec, Container, Surface, Attachment, Kit contracts
│   │       ├── validate.ts            # Tolerant validation & sanitization (never crash on malformed LLM JSON)
│   │       ├── migrate.ts             # Lossless v0.1 DioramaSpec -> v0.2 TinySceneSpec migration
│   │       ├── history.ts             # Immutable snapshot stack (Undo/Redo up to N steps)
│   │       └── coords.ts              # Shared isometric / surface UV / Plinth 1x1 math helpers
│   ├── engine/                        # @tinyverse/engine (0 React deps, three/webgpu + 100% TSL)
│   │   └── src/
│   │       ├── index.ts               # Core runtime: createTinyVerseEngine, Dirty-Channel reconciler, registries
│   │       ├── assets/                # AssetResolver: URI protocols, LRU GPU texture cache, WebKit RGBA normalizer
│   │       ├── geometry/              # Shared builders: frustum, true-bevel rounded_box, GLB slot loader, staticBatcher, smoothNormals
│   │       ├── materials/             # Internal TSL-only material facade (never leaked to external API)
│   │       ├── cutout/                # Subpath @tinyverse/engine/cutout: chroma-key, Marching Squares, extruded 2.5D standees
│   │       ├── export/                # Subpath @tinyverse/engine/export: deterministic PNG snapshots, dynamic mediabunny 1080p MP4
│   │       ├── styles/
│   │       │   ├── toon/              # Subpath @tinyverse/engine/styles/toon: cel-shading, inverted-hull outline, windows, sky/weather/particles
│   │       │   └── studio/            # Subpath @tinyverse/engine/styles/studio (v0.1 interface, v0.2 full PBR studio lighting)
│   │       └── addons/
│   │           ├── street/            # Subpath @tinyverse/engine/addons/street: 1x1 plinth grid, zero-rebuild fly-in/out, NPC animator
│   │           └── editor/            # Subpath @tinyverse/engine/addons/editor (v0.1 interface, v0.2 surface raycast drag/scale/rotate)
│   ├── ai/                            # @tinyverse/ai (Node / Edge compatible, provider-agnostic)
│   │   └── src/
│   │       ├── providers/             # DashScope (qwen/wan), Gemini, OpenAI, offline Mock adapter
│   │       ├── modeA.ts               # Asset-in-3D: VLM previewSpec -> parallel wrap/sticker gen -> seam feather + chroma-key
│   │       ├── modeB.ts               # 3D-to-Photo: clean 3D render frame + spec -> photorealistic preview
│   │       ├── storage/               # R2 / S3 SigV4 & local disk storage adapters
│   │       └── guard/                 # Pluggable sliding-window rate limiter & image sanitizer
│   └── elements/                      # @tinyverse/elements (thin host shells)
│       └── src/
│           ├── web-component.ts       # <tiny-verse src="..." mode="closeup|street" mood="day">
│           └── react.tsx              # Subpath @tinyverse/elements/react: <TinyVerseCanvas /> & hooks
├── kits/
│   ├── drink-kit/                     # @tinyverse/kit-drink (v0.1: frustum + drink layouts/toppers + DrinkDiora presets & prompts)
│   ├── box-kit/                       # @tinyverse/kit-box   (v0.1: true-bevel rounded_box + cake box / blind box / gift box presets)
│   └── cake-kit/                      # @tinyverse/kit-cake  (v0.2: parametric multi-tier cakes + studio PBR + editor + pricing hook)
├── apps/
│   └── studio/                        # TinyVerse Studio (MIT Playground: Kit switcher, JSON/UI inspector, mood/weather, PNG/MP4/Embed export)
└── docs/
    └── plans/
```

### 2.1 单向依赖 DAG（CI 强制校验）

```mermaid
flowchart BT
    schema["@tinyverse/schema (0 deps)"]
    engine["@tinyverse/engine (three/webgpu, d3-contour, simplify-js, dynamic mediabunny)"]
    ai["@tinyverse/ai (provider adapters, storage)"]
    elements["@tinyverse/elements (WC + React wrapper)"]
    kits["kits/* (@tinyverse/kit-drink, kit-box, kit-cake)"]
    studio["apps/studio (Playground)"]

    engine --> schema
    ai --> schema
    elements --> schema
    elements --> engine
    kits --> schema
    kits --> engine
    kits -.-> ai
    studio --> schema
    studio --> engine
    studio --> elements
    studio --> kits
```

---

## 3. 核心契约与插件协议设计

### 3.1 统一声明式 Schema v0.2（`@tinyverse/schema`）

`TinySceneSpec` 以 `schemaVersion: '0.2'` 为准，提供 `migrateV01ToV02(oldSpec)` 无损兼容 DrinkDiora 的 `v0.1 DioramaSpec`：

```ts
export interface TinySceneSpec {
  schemaVersion: '0.2';
  id: string;
  kit: string;                        // e.g. 'drink' | 'box' | 'cake'
  style: 'toon' | 'studio' | string;  // Pluggable StylePlugin id
  container: ContainerSpec;           // 'frustum' | 'rounded_box' | 'parametric_tiers' | 'custom_glb'
  surfaces: Record<string, SurfaceSpec>; // Named UV zones: 'wrap', 'lid_top', 'signboard', 'cake_side', ...
  attachments: AttachmentSpec[];      // Unified slot-based OR free surface-anchored 3D/2.5D items
  layout?: string;                    // Optional layout plugin id (e.g. 'annex_slide', 'curved_stair_cream')
  topper?: TopperSpec;                // Optional container cap/topper plugin config
  plinth?: PlinthSpec;                // Optional 1x1 plinth contract for composable street grids
  palette: PaletteSpec;
  environment: EnvironmentSpec;       // mood, weather, windSpeedKmh, studioLightPreset
  metadata?: Record<string, unknown>; // Extensible kit-specific payload (e.g. rearEasterEgg, signboard, pricing tags)
}

export interface SurfaceSpec {
  maps?: {
    albedo?: string | null;           // URI resolved via AssetResolver
    normal?: string | null;           // Reserved for PBR / client-side derived normal maps
    roughness?: string | null;
    metalness?: string | null;
    mask?: string | null;             // Special finish mask (foil / spot UV / embossing)
  };
  color?: string;
  textCanvas?: SignboardSpec;         // Live-redrawn 2D canvas surface (signboard / cake inscription)
  tiling?: [number, number];
}

export interface AttachmentSpec {
  id: string;
  kind: 'cutout_25d' | 'procedural_3d' | 'glb_mesh';
  anchor:
    | { mode: 'slot'; slotId: string }
    | { mode: 'surface'; surfaceId: string; uv: [number, number]; offsetY?: number };
  source: {
    assetUri?: string;                // Sticker sheet URI or GLB URI
    grid?: [number, number];
    cell?: [number, number];
    chromaKey?: string;
    partId?: string;                  // Procedural part id from Kit registry
  };
  transform?: { scale?: number; yawDeg?: number; pitchDeg?: number };
  behavior?: {
    style?: 'extruded' | 'billboard';
    action?: 'none' | 'bounce' | 'slide' | 'wave';
  };
}
```

### 3.2 三大插件协议 + `CategoryKit` 规范

1. **`StylePlugin`（渲染美学插件）**：
   - 负责创建该画风的材质外观（通过受控材质抽象，**不暴露原生 TSL 节点**）、光照/天空/背景、描边开关、以及天气/粒子效果。
   - v0.1 实现 `createToonStyle()`（完整迁移 `micro-diorama` 的 Toon + 平滑法线描边 + 假室内窗 + 太阳/云/雨雪/积雪）；v0.2 实现 `createStudioStyle()`（棚拍三点光 + 奶油/玻璃/纸质 PBR）。
2. **`AddonPlugin`（交互与编排扩展）**：
   - `createStreetAddon()`（v0.1）：`1×1` Plinth 菱形街区网格、零重建 60fps `flyToSpecFromGrid` / `flyBackToStreet`、悬停只抬升 `contentGroup`（底座紧贴路面）、`MascotAnimator` 互动。
   - `createEditorAddon()`（v0.2）：表面射线拖拽/缩放/旋转 `attachments`、多视角镜头切换（45°/正视/俯视）、绑定 `HistoryStack` Undo/Redo。
3. **`CategoryKit`（行业模板包，支持程序化 + GLB 槽位双轨）**：
   - 一个标准 Kit 导出：`id`、`containers`（自定义容器工厂）、`toppers`、`layouts`、`parts`（程序化件或带命名空节点 `slot_*` / `uv_*` 的 GLB 模板）、`presets`（开屏即玩的内置预设）、以及可选的 `prompts`（供 `@tinyverse/ai` 消费）。
   - **v0.1 标杆 Kits**：
     - `@tinyverse/kit-drink`：完整承接 DrinkDiora 现有 `frustum` + 3 套布局 + 5 类 Topper + 预设；
     - `@tinyverse/kit-box`：实现**真正的圆角倒角方盒 `rounded_box`**（带顶部盒盖/折耳/透明开窗选项、独立 4 面或整张展开 UV、适配甜品盒/蛋糕盒/盲盒/礼盒预设），证明引擎跨容器族 100% 复用。

---

## 4. 引擎运行时、资源管理与双模式 AI 数据流

### 4.1 引擎运行时与三级增量更新（Dirty Channels）

`createTinyVerseEngine(hostElement, options)` 内部维护 `SceneReconciler`，当调用 `updateSpec(nextSpec)` 时自动计算差异并路由到最轻路径：

| 级别 | 触发变更 | 执行动作 | 目标耗时 |
| :--- | :--- | :--- | :--- |
| **L1 Uniform / Canvas 热更** | `palette`、`environment`（mood/weather/wind）、`surfaces.*.textCanvas` | 直接修改共享 Uniform 或重绘 CanvasTexture（`needsUpdate = true`） | `< 0.5ms` |
| **L2 动态挂件增量 Diff** | `attachments` 增删改、拖拽位置/缩放/旋转、更换贴图 URI | 按 `attachment.id` 增删或更新 Transform，静态合批底座零重算 | `< 2ms` |
| **L3 结构重建 + 合批** | 切换 `kit`、`container` 尺寸/形状、`layout`、`topper`、`plinth` | 重建几何子树并执行 `bakeStaticSubtree`（200+ Mesh → ≤15 draw calls） | `~10–15ms` |

### 4.2 `AssetResolver` 与显存生命周期
- 统一解析 `https://`、`data:`、`blob:`、`kit://` URI；
- 内置 **引用计数 + LRU 显存缓存池**，场景卸载或超出上限时自动释放 `THREE.Texture`（`dispose()`），杜绝 WebGPU 移动端显存泄漏；
- **强制过 Apple WebKit 兼容通道**：所有加载的 `HTMLImageElement` 必须经 2D RGBA `<canvas>` 光栅化（`normalizeTextureImage`）后再上传 GPU，彻底免疫 iOS Safari 索引色 PNG（`colorType=3` 无 `tRNS`）黑图 Bug。

### 4.3 双模式 AI 数据流（`@tinyverse/ai`）

```mermaid
flowchart LR
    subgraph ModeA["Mode A: Asset-in-3D (贴图与 2.5D 立牌进实时 3D)"]
        A_IN["照片 / Prompt + Kit PromptPack"] --> VLM["VLM 结构化分析"]
        VLM -->|秒级返回| PREVIEW["previewSpec (立即可交互骨架)"]
        VLM --> PAR["并行生图 (1x 重试 + 单项优雅降级)"]
        PAR --> WRAP["UV 贴图 -> 接缝羽化"]
        PAR --> SHEET["3x2 贴纸图集 -> 动态抠图去溢色 + 描边"]
        WRAP & SHEET --> UPLOAD["R2 / S3 / Local 存储 -> 完整 TinySceneSpec"]
    end

    subgraph ModeB["Mode B: 3D-to-Photo (3D 骨架出写实定妆照)"]
        B_IN["engine.renderSnapshot(45° 干净骨架帧) + Spec"] --> IMG2IMG["双通道图生图 (DashScope -> Gemini -> Mock)"]
        IMG2IMG --> PHOTO["影棚实景定妆照 + 左右对比滑块"]
    end
```

### 4.4 确定性媒体导出与嵌入式宿主（`@tinyverse/export` & `@tinyverse/elements`）
- **确定性时钟**：`engine.step(dtSeconds)` 严禁读取 `Date.now()` / `performance.now()`，保证离屏录制与单元测试 100% 可复现。
- **无抖动多视角快照**：`renderSnapshot({ width, height, cameraPreset, mood, transparent })` 经 `withSnapshotState` 捕获并无损恢复场景状态，同时服务于 WidgetKit 昼夜三图包、SweetDraft 工单俯视图与 Mode B AI 定妆输入。
- **按需动态加载视频导出**：`mediabunny` 严格 `await import('mediabunny')`，未触发视频导出时 0 字节开销；支持 `3:4 / 9:16 / 1:1 / 16:9` × `5s/10s/15s` 帧精确 1080p H.264 MP4。
- **零依赖 Web Component**：`<tiny-verse src="..." kit="drink" mode="closeup|street" mood="day"></tiny-verse>`，方便 Notion / 博客 / Shopify / 独立站一行嵌入。

---

## 5. 容错降级与 8 条不可妥协的工程红线

### 5.1 运行时容错策略
1. **图形后端降级**：`WebGPURenderer` 初始化或设备不支持时自动无缝回退 `WebGL2`（同一套 100% TSL 材质，无双份 Shader 维护成本）。
2. **畸形 Schema 容错**：`validateSpec()` 对缺失/越界/未知字段自动回退默认值并收集 `warnings[]`，LLM 输出任何脏 JSON 均不会导致白屏。
3. **AI 管线降级**：单资产失败独立重试 1 次后优雅回退纯色材质或默认贴纸；未配置 API Key 时自动切换本地离线 `MockProvider`，确保克隆仓库 `pnpm dev` 零配置即玩。
4. **异步防竞态**：所有异步加载与材质替换均受单调递增 `LoadGeneration` 令牌保护，快速切换作品或 `dispose()` 后过期回调静默丢弃。

### 5.2 自动化测试防线矩阵（Vitest，随 Task 1 起建立）
1. **架构边界测试（`architecture-boundary.test.ts`）**：
   - `@tinyverse/schema` 禁止导入 `three` / DOM / `react`；
   - `@tinyverse/engine` 禁止导入 `react` / `kits/*` / 业务代码；
   - `kits/*` 与外部包禁止直接导入 `three/tsl`；
   - 全引擎禁止出现 `ShaderMaterial`、`RawShaderMaterial`、`onBeforeCompile`、`compute(`、`renderAsync(`、`computeAsync(`；
   - 仿真步进路径禁止出现 `Date.now()` / `performance.now()`。
2. **几何边界与合批性能测试（`geometry-and-batching.test.ts`）**：
   - `frustum` 与真倒角 `rounded_box` 拓扑/UV 合法性、顶点法线有效、`1×1` Plinth 包围盒绝不越界；
   - `bakeStaticSubtree` 合批后 draw calls 严格 `<= 15` 且动态节点保持独立可交互。
3. **硬件兼容与确定性测试（`engine-invariants.test.ts`）**：
   - `normalizeTextureImage` 覆盖 Apple WebKit 索引 PNG 修复；
   - `computeOrthoFrustum` 连续 `smoothstep` 无竖屏跳变；
   - `computeEffectivePixelRatio` 显存像素封顶 `<= 2.8M px`；
   - 移动端 street 模式 `touchAction = 'pan-y'` 与双指捏合共存；
   - `step(dt)` 确定性、`LoadGeneration` 防竞态、3 级 Dirty Channel 路由单测（L1 不触发 L3 重建）。
4. **Schema & 迁移 & Cutout & AI Mock 测试**：
   - `v0.1 -> v0.2` 迁移测试、畸形 JSON 容错测试、Undo/Redo `HistoryStack` 测试、Marching Squares 轮廓提取测试、Mode A / Mode B Mock 管线端到端测试。

---

## 6. 分期演进路线（v0.1 → v0.2）

| 阶段 | 范围与核心交付 | 里程碑验收标准 |
| :--- | :--- | :--- |
| **v0.1（本次实施）** | Monorepo 脚手架 + `@tinyverse/schema` v0.2 + `@tinyverse/engine`（Core + Dirty Channels + AssetResolver + Cutout + Export + `style-toon` + `addon-street` + `rounded_box` 真倒角 + GLB 槽位加载器）+ `@tinyverse/ai`（Mode A & Mode B 骨架 + Mock/DashScope/Gemini）+ `@tinyverse/elements`（`<tiny-verse>` & React 壳）+ `@tinyverse/kit-drink` + `@tinyverse/kit-box` + `apps/studio` Playground | `pnpm typecheck && pnpm test && pnpm build` 全绿（90+ 测试含全部架构/性能/兼容红线）；Studio 可无缝切换 Drink（`frustum`）与 Box（`rounded_box`）演示、切昼夜天气、进出 `N×M` 街区、导出 PNG 与 1080p MP4 |
| **v0.2（双模态验证）** | 完整实现 `styles/studio`（棚拍 PBR）、`addons/editor`（表面拖拽/缩放/旋转 + Undo/Redo）、`@tinyverse/kit-cake`（多层/心形蛋糕 + 裱花 + 插牌）、Mode B AI 实景定妆联调 | SweetDraft 业务壳直接消费 `@tinyverse/*` 跑通，反证核心引擎零泄漏同时支撑「微缩互动」与「商业定制」双模态 |
