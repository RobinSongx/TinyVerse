import type * as THREE from 'three/webgpu';
import type {
  CategoryKit,
  ContainerFactory,
  LayoutFactory,
  PartFactory,
  PaletteSpec,
  SignboardSpec,
  SlotTransform,
  StylePlugin,
  TinySceneSpec,
  TopperFactory,
} from '@tinyverse/schema';
import type { AssetResolver } from './assets/resolver';
import type { ContainerMetrics, ResolvedSurfaceMaps } from './geometry/containers';
import type { SharedSceneUniformsHandle } from './materials/index';

export interface EngineBuildContext {
  uniforms: SharedSceneUniformsHandle;
  outlineMat: THREE.Material;
  assetResolver: AssetResolver;
  textures: ResolvedSurfaceMaps;
  metrics?: ContainerMetrics;
  palette?: PaletteSpec;
  registerTexture?: (tex: THREE.Texture) => void;
  registerSignboardTarget?: (target: THREE.Object3D, surfaceId?: string) => void;
  registerMoodTarget?: (target: THREE.Object3D) => void;
  registerSlidePath?: (
    curve: THREE.CatmullRomCurve3 | null,
    returnPath?: THREE.Vector3[] | null,
  ) => void;
  updateSignboardCanvas?: (target: THREE.Object3D, spec: SignboardSpec) => boolean;
  onWarning?: (message: string) => void;
}

export type EngineCategoryKit = CategoryKit<THREE.Object3D, EngineBuildContext>;
export type EngineContainerFactory = ContainerFactory<THREE.Object3D, EngineBuildContext>;
export type EngineTopperFactory = TopperFactory<THREE.Object3D, EngineBuildContext>;
export type EngineLayoutFactory = LayoutFactory<THREE.Object3D, EngineBuildContext>;
export type EnginePartFactory = PartFactory<THREE.Object3D, EngineBuildContext>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyStylePlugin = StylePlugin<any, any>;

export interface EngineRegistries {
  registerKit(kit: EngineCategoryKit): void;
  getKit(id: string): EngineCategoryKit | undefined;
  listKits(): EngineCategoryKit[];
  registerContainer(id: string, factory: EngineContainerFactory): void;
  getContainer(id: string, kitId?: string): EngineContainerFactory | undefined;
  registerTopper(id: string, factory: EngineTopperFactory): void;
  getTopper(id: string, kitId?: string): EngineTopperFactory | undefined;
  registerLayout(id: string, factory: EngineLayoutFactory): void;
  getLayout(id: string, kitId?: string): EngineLayoutFactory | undefined;
  registerPart(id: string, factory: EnginePartFactory): void;
  getPart(id: string, kitId?: string): EnginePartFactory | undefined;
  registerStyle(style: AnyStylePlugin): void;
  getStyle(id: string): AnyStylePlugin | undefined;
  resolveSlot(spec: TinySceneSpec, slotId: string): SlotTransform | null;
  clear(): void;
}

/**
 * Central plugin registry for kits, containers, toppers, layouts, parts, and styles.
 * Allows `@tinyverse/engine` to stay completely decoupled from any concrete `kits/*` package.
 */
export function createEngineRegistries(): EngineRegistries {
  const kits = new Map<string, EngineCategoryKit>();
  const containers = new Map<string, EngineContainerFactory>();
  const toppers = new Map<string, EngineTopperFactory>();
  const layouts = new Map<string, EngineLayoutFactory>();
  const parts = new Map<string, EnginePartFactory>();
  const styles = new Map<string, AnyStylePlugin>();

  return {
    registerKit(kit: EngineCategoryKit): void {
      kits.set(kit.id, kit);
    },
    getKit(id: string): EngineCategoryKit | undefined {
      return kits.get(id);
    },
    listKits(): EngineCategoryKit[] {
      return [...kits.values()];
    },
    registerContainer(id: string, factory: EngineContainerFactory): void {
      containers.set(id, factory);
    },
    getContainer(id: string, kitId?: string): EngineContainerFactory | undefined {
      const kitFactory = kitId ? kits.get(kitId)?.containers?.[id] : undefined;
      return kitFactory ?? containers.get(id);
    },
    registerTopper(id: string, factory: EngineTopperFactory): void {
      toppers.set(id, factory);
    },
    getTopper(id: string, kitId?: string): EngineTopperFactory | undefined {
      const kitFactory = kitId ? kits.get(kitId)?.toppers?.[id] : undefined;
      return kitFactory ?? toppers.get(id);
    },
    registerLayout(id: string, factory: EngineLayoutFactory): void {
      layouts.set(id, factory);
    },
    getLayout(id: string, kitId?: string): EngineLayoutFactory | undefined {
      const kitFactory = kitId ? kits.get(kitId)?.layouts?.[id] : undefined;
      return kitFactory ?? layouts.get(id);
    },
    registerPart(id: string, factory: EnginePartFactory): void {
      parts.set(id, factory);
    },
    getPart(id: string, kitId?: string): EnginePartFactory | undefined {
      const kitFactory = kitId ? kits.get(kitId)?.parts?.[id] : undefined;
      return kitFactory ?? parts.get(id);
    },
    registerStyle(style: AnyStylePlugin): void {
      styles.set(style.id, style);
    },
    getStyle(id: string): AnyStylePlugin | undefined {
      return styles.get(id);
    },
    resolveSlot(spec: TinySceneSpec, slotId: string): SlotTransform | null {
      const kit = kits.get(spec.kit);
      if (!kit?.slots) return null;

      if (spec.layout && kit.slots[spec.layout]?.[slotId]) {
        return kit.slots[spec.layout][slotId];
      }
      if (kit.slots.default?.[slotId]) {
        return kit.slots.default[slotId];
      }
      for (const group of Object.values(kit.slots)) {
        if (group[slotId]) return group[slotId];
      }
      return null;
    },
    clear(): void {
      kits.clear();
      containers.clear();
      toppers.clear();
      layouts.clear();
      parts.clear();
      styles.clear();
    },
  };
}
