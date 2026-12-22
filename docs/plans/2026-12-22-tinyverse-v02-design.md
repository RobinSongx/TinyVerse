# TinyVerse（微境）v0.2 — 双模态渲染、表面编辑器与参数化蛋糕 Kit 架构设计

- **日期**：2026-12-22
- **基线版本**：v0.1（`main` / `6c89abe`，114/114 测试全绿）
- **开源协议**：MIT（纯 3D 渲染与定制引擎边界：零门店、零报价、零订单、零支付、零 SaaS 代码）
- **参考验证源**：`SweetDraft`（已独立部署验证的 WebGPU/TSL 定制蛋糕引擎，仅提炼纯 3D 几何/材质/交互算法，**不修改** `SweetDraft` 仓库）

---

## 1. v0.2 目标与边界

**核心目标**：在不破坏 v0.1 全部 114 个测试与既有 `kit-drink` / `kit-box` 契约的前提下，补齐 v0.1 预留的两个核心扩展位（`styles/studio`、`addons/editor`）和 `parametric_tiers` 容器几何，新增纯 3D 官方标杆 **`@tinyverse/kit-cake`**，并在 **`apps/studio`** 跑通真正的**「一核双模态（Toon 正交等轴测微缩 ↔ Studio 透视棚拍定制）」**实时热切。

### 1.1 明确纳入（In Scope）
1. **`@tinyverse/schema` 增量扩展**（保持 `schemaVersion: '0.2'` 向后兼容）：`InscriptionSpec`、`CameraPresetId`、`StudioLightPresetId`、多层 `TierSpec` 渐变/奶油质感字段、`boardColor`、`AttachmentSource.{color,text}`、`StylePlugin` 相机投影与渲染器配置钩子，以及纯数学心形/圆/方轮廓与双层外圈钳制工具。
2. **`@tinyverse/engine` 内核升级**：
   - 双相机 `CameraRig`（`orthographic` ↔ `perspective`，对 `export` 与 `addons` 透明）；
   - `registerAddonHooks` 升级为有序数组 + 幂等卸载函数（修复 v0.1 挂起项）；
   - `updateSpec(nextSpec, specId?)` 多地块安全更新；
   - `cutoutMesh.ts` 修复非正方形贴纸图集的 `cellAspect` 计算；
   - `materials/studio.ts`（100% TSL 收口在 `materials/` 内）提供奶油垂直渐变/刮刀微纹理、`piping`、`drip`、`satin`、`gold`、`pearl`、`porcelain`、`oak`、`shadowCatcher` 等受控材质；
   - `geometry/tiers.ts` + `geometry/inscription.ts` 实现圆/方/心形多层胚体、蛋糕底托、表面描述元数据与顶/侧面实时 `CanvasTexture` 祝福语。
3. **`@tinyverse/engine/styles/studio` 完整实现**：三点柔光 + 正面补光、`RoomEnvironment` PMREM 环境贴图、动态缩放瓷盘/金边/橡木转台、柔和阴影捕获盘、3 套灯光预设、`preferredProjection: 'perspective'`（`FOV 40°`），支持与 `toon` 运行时热切并零泄漏释放资源。
4. **`@tinyverse/engine/addons/editor` 完整实现**：通用表面射线拾取与水平拖拽（`4px` 拖拽 / `6px` 轻点阈值、不抢占 `OrbitControls` 与双指捏合）、形状与双层外圈防穿模钳制、截图自动隐藏选中环 Gizmo、`hero_45 / front / top / back / iso` 缓动多视角切换、Undo/Redo 友好回调。
5. **`@tinyverse/kit-cake` 官方纯 3D Kit**：3 种裱花工艺（韩式极简 / 复古兰贝斯贝壳边 / 巧克力淋面蝴蝶结）、12+ 程序化装饰件（金牌/云朵/亚克力爱心牌、螺旋/极简/数字蜡烛、缎带蝴蝶结、草莓、蓝莓簇、马卡龙、小雏菊、珍珠链、迷你皇冠）、4 套招牌预设、`CAKE_PROMPTS`。
6. **`apps/studio` 双模态升级**：新增 `Cake` Kit、实时 `Toon ↔ Studio PBR` 画风切换、多视角切镜、`Undo / Redo`（接 `HistoryStack` + `Cmd/Ctrl+Z`）、画布直拖摆件编辑、摆件/多层/写字检查器。

### 1.2 明确排除（Non-Goals / YAGNI）
- ❌ 不修改 `SweetDraft` 独立仓库。
- ❌ 不在 `TinyVerse` 中新增 `@tinyverse/pricing`、门店 `ShopConfig`、工单长图、订单或支付代码。
- ❌ 不在 `apps/studio` 中接入真实后端 `/api/ai-preview` 或 Mode B UI。

---

## 2. 方案选型（已锁定方案 A）

**方案 A — 增量扩展现有微内核**：保持单一 `TinyVerseEngine` 运行时，通过以下 3 个极小接缝承载双模态：
1. `CameraRig`（`packages/engine/src/cameraRig.ts`）：统一持有 `OrthographicCamera` 与 `PerspectiveCamera`，按当前 `StylePlugin.preferredProjection` 无缝切换并同步 `OrbitControls` 与 `EngineViewState`。
2. `addonHooks[]` 有序钩子数组：允许 `street` 与 `editor` 或第三方 addon 并存挂载，互不覆盖。
3. `materials/studio.ts` 严格收口在 `packages/engine/src/materials/` 内：保证 `three/tsl` 边界守卫零放宽。

---

## 3. 核心契约与数据流

### 3.1 `@tinyverse/schema` 增量类型（100% 向后兼容）
- `CameraPresetId = 'hero_45' | 'front' | 'top' | 'back' | 'iso'`
- `StudioLightPresetId = 'patisserie_warm' | 'minimal_bright' | 'editorial_moody'`
- `InscriptionFontStyle = 'handwritten' | 'serif' | 'cute'`
- `InscriptionSpec`:
  `{ text: string; placement: 'top' | 'side'; color: string; fontStyle: InscriptionFontStyle; offsetX?: number; offsetY?: number; scale?: number; rotationDeg?: number }`
- `SurfaceSpec` 新增可选 `inscription?: InscriptionSpec`（保留 `textCanvas?: SignboardSpec` 不变）。
- `TierSpec` 新增可选 `gradient?: boolean; secondaryColor?: string; roughness?: number; sheen?: number;`。
- `ParametricTiersContainerSpec` 新增可选 `boardColor?: string;`。
- `AttachmentSource` 新增可选 `color?: string; text?: string;`。
- `StylePlugin` 新增可选 `preferredProjection?: 'orthographic' | 'perspective'; cameraFovDeg?: number; configureRenderer?: (renderer: unknown) => void;`。
- **表面锚点标准约定**：`surfaceId = 'tier_0'`（顶层）/`'tier_1'`（底层），`uv = [0.5 + x * 0.5, 0.5 + z * 0.5]`（对应归一化表面坐标 `x, z ∈ [-1, 1]`）。

### 3.2 `SurfaceDescriptor` 与 `addons/editor` 解耦契约
引擎从 `buildContainer()` / `parametric_tiers` 采集 `SurfaceDescriptor` 列表并挂在 `MountedSceneRecord` 上，通过 `EngineAddonHost.getSurfaceDescriptors(specId?)` 暴露给 `addons/editor`：

```ts
export interface SurfaceDescriptor {
  surfaceId: string;                     // e.g. 'tier_0', 'tier_1', 'top'
  shape: 'round' | 'square' | 'heart';
  centerY: number;                       // surface top world Y
  radiusX: number;                       // half-width or radius in world units
  radiusZ: number;                       // half-depth or radius in world units
  innerExcludeRadius?: number;           // exposed lower-tier ledge exclusion radius
  innerExcludeShape?: 'round' | 'square' | 'heart';
}
```

### 3.3 L1/L2/L3 Dirty-Channel 扩展
- **L1（0ms，零重建）**：新增 `surfaces.*.inscription`（实时重绘顶/侧面 `CanvasTexture`）、`palette` 更新、以及 `parametric_tiers` 的 `color` / `secondaryColor` / `gradient` / `roughness` / `sheen` 奶油 Uniform 热更（当层数/尺寸/形状未变时，可走 L1 奶油 Uniform 更新；尺寸/层数/形状变化走 L3）。
- **L2（<2ms，按 `id` 增量）**：拖拽摆件、增删改摆件 `anchor.uv` / `transform` / `source.color` / `source.text`。
- **L3（~10ms，重建）**：切换 `kit`、`style`（同步切投影/灯光/转台）、容器形状/尺寸/层数、或 `topper`/`layout`。

### 3.4 风险与边界防护
- **TSL 严密封装**：所有新增 `MeshPhysicalNodeMaterial`、`ShadowMaterial`、TSL 渐变/刮刀纹节点全部留在 `packages/engine/src/materials/studio.ts`，零 `three/tsl` 外泄。
- **双相机与快照一致性**：`captureViewState()` / `restoreViewState()` 同步记录与恢复 `projection`、`cameraDistance`、`cameraFovDeg`；`addons/editor` 选中环 Gizmo 通过 `setGizmoVisible(false)` / `addonHooks.onBeforeSnapshot` / `onAfterSnapshot` 在截图与 MP4 导出期间自动隐藏并在 `finally` 恢复。
- **WebGPU 兼容性**：`RoomEnvironment` PMREM 生成包裹在安全检查中（无 WebGPU/GL 环境或无头单测时安全降级跳过），严禁引入 `ShaderMaterial` / `onBeforeCompile` / `Date.now()`。
- **合规模板区分**：`kits/tests/kits-compliance.test.ts` 对 `1×1` 街区类预设（`drink` / `box`）继续强制 `PLINTH_SIZE = 1.0` 与 `<= 15` draw calls；对 `parametric_tiers` 棚拍定制类预设（`cake`）校验 `validateSpec()` 0 警告、有限正包围盒、底托贴合 `y ∈ [-0.015, 0.005]`、摆件不越界/不悬空、无 `three/tsl` 与无业务/SaaS 依赖。

---

## 4. 里程碑验收标准（v0.2 Done）
1. `npm run typecheck`：0 错误。
2. `npm test`：全部 v0.1（114+）及新增 v0.2 单元测试/架构边界/合规测试全绿。
3. `npm run build`：`apps/studio` 生产构建通过，`vendor-three` 独立拆包，`mediabunny` 保持懒加载异步 chunk。
4. 全仓保持零 SaaS / 零报价 / 零门店业务代码 / 零 `three/tsl` 越界。
