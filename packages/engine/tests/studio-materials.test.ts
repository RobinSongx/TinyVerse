import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three/webgpu';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

import * as enginePublic from '../src/index';
import * as materialsBarrel from '../src/materials/index';
import {
  createButtercreamMaterial,
  createDripGanacheMaterial,
  createGoldMaterial,
  createOakMaterial,
  createPearlMaterial,
  createPipingMaterial,
  createPorcelainMaterial,
  createSatinRibbonMaterial,
  createShadowCatcherMaterial,
  type ButtercreamParams,
  type StudioButtercreamHandle,
} from '../src/materials/studio';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_SRC_DIR = path.resolve(THIS_DIR, '../src');
const MATERIALS_DIR = path.join(ENGINE_SRC_DIR, 'materials');
const STUDIO_TS_PATH = path.join(MATERIALS_DIR, 'studio.ts');
const MATERIALS_INDEX_PATH = path.join(MATERIALS_DIR, 'index.ts');
const ENGINE_INDEX_PATH = path.join(ENGINE_SRC_DIR, 'index.ts');

interface NodeLike {
  isUniformNode?: boolean;
  value?: unknown;
  [key: string]: unknown;
}

function collectUniformNodes(root: unknown): NodeLike[] {
  const found: NodeLike[] = [];
  const seen = new Set<unknown>();

  const walk = (value: unknown, depth: number): void => {
    if (!value || typeof value !== 'object' || depth > 12 || seen.has(value)) {
      return;
    }
    seen.add(value);
    const rec = value as NodeLike;
    if (rec.isUniformNode === true) {
      found.push(rec);
      return;
    }
    for (const key of Object.keys(rec)) {
      if (key === 'parent') continue;
      walk(rec[key], depth + 1);
    }
  };

  walk(root, 0);
  return found;
}

function listTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listTsFiles(full));
    } else if (entry.isFile() && /\.[cm]?tsx?$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results.sort();
}

function hasExportModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  return Boolean(ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
}

function findLeakedTslTypeReferences(sourceFile: ts.SourceFile): string[] {
  const forbiddenTypeNames = new Set([
    'UniformNode',
    'ScalarUniform',
    'ColorUniform',
    'Vec3Uniform',
    'MeshPhysicalNodeMaterial',
    'MeshStandardNodeMaterial',
    'MeshBasicNodeMaterial',
    'Node',
  ]);
  const leaks: string[] = [];

  const scanTypeNode = (node: ts.Node | undefined, context: string): void => {
    if (!node) return;
    if (ts.isImportTypeNode(node)) {
      if (
        ts.isLiteralTypeNode(node.argument) &&
        ts.isStringLiteralLike(node.argument.literal) &&
        node.argument.literal.text.startsWith('three/tsl')
      ) {
        leaks.push(`${context}: import type from "${node.argument.literal.text}"`);
      }
    }
    if (ts.isTypeReferenceNode(node)) {
      const nameText = ts.isIdentifier(node.typeName)
        ? node.typeName.text
        : node.typeName.right.text;
      if (forbiddenTypeNames.has(nameText)) {
        leaks.push(`${context}: leaked type "${nameText}"`);
      }
    }
    ts.forEachChild(node, (child) => scanTypeNode(child, context));
  };

  for (const stmt of sourceFile.statements) {
    if (!hasExportModifier(stmt)) continue;

    if (ts.isFunctionDeclaration(stmt)) {
      const fnName = stmt.name?.text ?? '<anonymous>';
      for (const param of stmt.parameters) {
        scanTypeNode(param.type, `export function ${fnName}(${param.name.getText(sourceFile)})`);
      }
      scanTypeNode(stmt.type, `export function ${fnName} return`);
    } else if (ts.isInterfaceDeclaration(stmt)) {
      const name = stmt.name.text;
      for (const member of stmt.members) {
        if (ts.isPropertySignature(member) || ts.isMethodSignature(member)) {
          scanTypeNode(member.type, `export interface ${name}.${member.name.getText(sourceFile)}`);
          if (ts.isMethodSignature(member)) {
            for (const param of member.parameters) {
              scanTypeNode(
                param.type,
                `export interface ${name}.${member.name.getText(sourceFile)}(${param.name.getText(sourceFile)})`,
              );
            }
          }
        }
      }
    } else if (ts.isTypeAliasDeclaration(stmt)) {
      scanTypeNode(stmt.type, `export type ${stmt.name.text}`);
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        scanTypeNode(decl.type, `export const ${decl.name.getText(sourceFile)}`);
      }
    }
  }

  return leaks;
}

describe('studio TSL materials', () => {
  describe('createButtercreamMaterial', () => {
    it('returns an encapsulated handle wrapping a MeshPhysicalNodeMaterial with defaults', () => {
      const handle: StudioButtercreamHandle = createButtercreamMaterial();

      expect(Object.keys(handle).sort()).toEqual(['dispose', 'material', 'update']);
      expect('uniforms' in handle).toBe(false);
      expect(handle.material).toBeInstanceOf(THREE.Material);
      expect(handle.material).toBeInstanceOf(THREE.MeshPhysicalNodeMaterial);

      const mat = handle.material as THREE.MeshPhysicalNodeMaterial;
      expect(mat.metalness).toBe(0);
      expect(mat.roughness).toBeCloseTo(0.76, 6);
      expect(mat.sheen).toBeCloseTo(0.26, 6);
      expect(mat.sheenRoughness).toBeCloseTo(0.78, 6);
      expect(`#${mat.sheenColor.getHexString().toUpperCase()}`).toBe('#F5EDE4');
      expect(mat.colorNode).toBeTruthy();
      expect(mat.roughnessNode).toBeTruthy();
      expect(mat.userData.sharedMaterial).toBe(true);

      const colorUniforms = collectUniformNodes(mat.colorNode);
      const roughUniforms = collectUniformNodes(mat.roughnessNode);
      const colorHexes = colorUniforms
        .filter((u) => u.value instanceof THREE.Color)
        .map((u) => `#${(u.value as THREE.Color).getHexString().toUpperCase()}`);
      const colorScalars = colorUniforms
        .filter((u) => typeof u.value === 'number')
        .map((u) => u.value as number);
      const roughScalars = roughUniforms
        .filter((u) => typeof u.value === 'number')
        .map((u) => u.value as number);

      expect(colorHexes).toContain('#FFF8EE');
      expect(colorHexes).toContain('#F6C6D0');
      expect(colorScalars).toEqual(expect.arrayContaining([0, 0.85]));
      expect(roughScalars).toEqual(expect.arrayContaining([0.76]));

      handle.dispose();
    });

    it('updates colors, gradientEnabled, minY, maxY, roughness, and sheen in-place', () => {
      const handle = createButtercreamMaterial({
        primaryColor: '#FFF8EE',
        secondaryColor: '#F6C6D0',
        gradientEnabled: false,
        minY: 0,
        maxY: 0.85,
        roughness: 0.76,
        sheen: 0.26,
      });

      const mat = handle.material as THREE.MeshPhysicalNodeMaterial;
      const initialColorUniforms = collectUniformNodes(mat.colorNode);
      const initialRoughUniforms = collectUniformNodes(mat.roughnessNode);
      const initialColorNode = mat.colorNode;
      const initialRoughNode = mat.roughnessNode;

      const params: ButtercreamParams = {
        primaryColor: '#FFE8D6',
        secondaryColor: '#C8A2C8',
        gradientEnabled: true,
        minY: 0.12,
        maxY: 1.45,
        roughness: 0.58,
        sheen: 0.42,
      };
      handle.update(params);

      // In-place uniform mutation: node graph and uniform instances are reused.
      expect(mat.colorNode).toBe(initialColorNode);
      expect(mat.roughnessNode).toBe(initialRoughNode);
      expect(collectUniformNodes(mat.colorNode)).toEqual(initialColorUniforms);
      expect(collectUniformNodes(mat.roughnessNode)).toEqual(initialRoughUniforms);

      expect(mat.roughness).toBeCloseTo(0.58, 6);
      expect(mat.sheen).toBeCloseTo(0.42, 6);

      const colorHexes = initialColorUniforms
        .filter((u) => u.value instanceof THREE.Color)
        .map((u) => `#${(u.value as THREE.Color).getHexString().toUpperCase()}`);
      const colorScalars = initialColorUniforms
        .filter((u) => typeof u.value === 'number')
        .map((u) => u.value as number);
      const roughScalars = initialRoughUniforms
        .filter((u) => typeof u.value === 'number')
        .map((u) => u.value as number);

      expect(colorHexes).toContain('#FFE8D6');
      expect(colorHexes).toContain('#C8A2C8');
      expect(colorScalars).toEqual(expect.arrayContaining([1, 0.12, 1.45]));
      expect(roughScalars).toEqual(expect.arrayContaining([0.58]));

      // Toggle gradient back off and update only minY/maxY partially.
      handle.update({ gradientEnabled: false, minY: 0.25 });
      const updatedScalars = initialColorUniforms
        .filter((u) => typeof u.value === 'number')
        .map((u) => u.value as number);
      expect(updatedScalars).toEqual(expect.arrayContaining([0, 0.25, 1.45]));

      handle.dispose();
    });

    it('clamps maxY >= minY + 1e-4 during creation and updates', () => {
      const invertedInit = createButtercreamMaterial({ minY: 0.9, maxY: 0.2 });
      const initUniforms = collectUniformNodes(
        (invertedInit.material as THREE.MeshPhysicalNodeMaterial).colorNode,
      ).filter((u) => typeof u.value === 'number');
      expect(initUniforms.map((u) => u.value)).toEqual(
        expect.arrayContaining([0.9, expect.closeTo(0.9 + 1e-4, 8)]),
      );

      // Equal minY and maxY on update.
      invertedInit.update({ minY: 0.5, maxY: 0.5 });
      expect(initUniforms.map((u) => u.value)).toEqual(
        expect.arrayContaining([0.5, expect.closeTo(0.5 + 1e-4, 8)]),
      );

      // Only minY raised above existing maxY.
      invertedInit.update({ minY: 2.0 });
      expect(initUniforms.map((u) => u.value)).toEqual(
        expect.arrayContaining([2.0, expect.closeTo(2.0 + 1e-4, 8)]),
      );

      // Default maxY (0.85) below explicit initial minY (1.2).
      const highMinInit = createButtercreamMaterial({ minY: 1.2 });
      const highMinScalars = collectUniformNodes(
        (highMinInit.material as THREE.MeshPhysicalNodeMaterial).colorNode,
      )
        .filter((u) => typeof u.value === 'number')
        .map((u) => u.value as number);
      expect(highMinScalars).toEqual(
        expect.arrayContaining([1.2, expect.closeTo(1.2 + 1e-4, 8)]),
      );

      invertedInit.dispose();
      highMinInit.dispose();
    });

    it('falls back safely on invalid hex colors and non-finite/out-of-range numbers', () => {
      const handle = createButtercreamMaterial({
        primaryColor: 'not-a-hex',
        secondaryColor: '',
        roughness: Number.NaN,
        sheen: 2.5,
        minY: Number.POSITIVE_INFINITY,
        maxY: Number.NaN,
      });

      const mat = handle.material as THREE.MeshPhysicalNodeMaterial;
      expect(mat.roughness).toBeCloseTo(0.76, 6);
      expect(mat.sheen).toBeCloseTo(1, 6);

      const colorUniforms = collectUniformNodes(mat.colorNode);
      const colorHexes = colorUniforms
        .filter((u) => u.value instanceof THREE.Color)
        .map((u) => `#${(u.value as THREE.Color).getHexString().toUpperCase()}`);
      const colorScalars = colorUniforms
        .filter((u) => typeof u.value === 'number')
        .map((u) => u.value as number);

      expect(colorHexes).toContain('#FFF8EE');
      expect(colorHexes).toContain('#F6C6D0');
      expect(colorScalars).toEqual(expect.arrayContaining([0, 0.85]));

      handle.update({
        primaryColor: '#12345',
        secondaryColor: '#GGGGGG',
        roughness: -0.4,
        sheen: Number.NaN,
      });
      expect(mat.roughness).toBeCloseTo(0, 6);
      expect(mat.sheen).toBeCloseTo(1, 6);

      const updatedHexes = colorUniforms
        .filter((u) => u.value instanceof THREE.Color)
        .map((u) => `#${(u.value as THREE.Color).getHexString().toUpperCase()}`);
      expect(updatedHexes).toContain('#FFF8EE');
      expect(updatedHexes).toContain('#F6C6D0');

      handle.dispose();
    });

    it('disposes cleanly, is idempotent, and ignores updates after dispose', () => {
      const handle = createButtercreamMaterial({ roughness: 0.72, sheen: 0.3 });
      const mat = handle.material as THREE.MeshPhysicalNodeMaterial;
      const disposeSpy = vi.spyOn(mat, 'dispose');

      handle.dispose();
      handle.dispose();
      expect(disposeSpy).toHaveBeenCalledTimes(1);

      expect(() =>
        handle.update({
          primaryColor: '#000000',
          roughness: 0.1,
          sheen: 0.9,
          minY: 1,
          maxY: 2,
          gradientEnabled: true,
        }),
      ).not.toThrow();
      expect(mat.roughness).toBeCloseTo(0.72, 6);
      expect(mat.sheen).toBeCloseTo(0.3, 6);
    });
  });

  describe('studio material preset factories', () => {
    it('creates piping material with expected PBR props and safe hex fallback', () => {
      const mat = createPipingMaterial('#FADADD') as THREE.MeshPhysicalNodeMaterial;
      expect(mat).toBeInstanceOf(THREE.Material);
      expect(mat).toBeInstanceOf(THREE.MeshPhysicalNodeMaterial);
      expect(`#${mat.color.getHexString().toUpperCase()}`).toBe('#FADADD');
      expect(mat.metalness).toBe(0);
      expect(mat.roughness).toBeCloseTo(0.74, 6);
      expect(mat.sheen).toBeCloseTo(0.26, 6);
      expect(mat.sheenRoughness).toBeCloseTo(0.78, 6);
      expect(`#${mat.sheenColor.getHexString().toUpperCase()}`).toBe('#F5EDE4');

      const custom = createPipingMaterial('bad-hex', 0.52) as THREE.MeshPhysicalNodeMaterial;
      expect(`#${custom.color.getHexString().toUpperCase()}`).toBe('#FFF8EE');
      expect(custom.roughness).toBeCloseTo(0.52, 6);

      mat.dispose();
      custom.dispose();
    });

    it('creates drip ganache material with glossy clearcoat and safe hex fallback', () => {
      const defaultMat = createDripGanacheMaterial() as THREE.MeshPhysicalNodeMaterial;
      expect(defaultMat).toBeInstanceOf(THREE.Material);
      expect(defaultMat).toBeInstanceOf(THREE.MeshPhysicalNodeMaterial);
      expect(`#${defaultMat.color.getHexString().toUpperCase()}`).toBe('#4A2E23');
      expect(defaultMat.metalness).toBe(0);
      expect(defaultMat.roughness).toBeCloseTo(0.16, 6);
      expect(defaultMat.clearcoat).toBeCloseTo(0.85, 6);
      expect(defaultMat.clearcoatRoughness).toBeCloseTo(0.12, 6);

      const custom = createDripGanacheMaterial('#3B1F16') as THREE.MeshPhysicalNodeMaterial;
      expect(`#${custom.color.getHexString().toUpperCase()}`).toBe('#3B1F16');

      const invalid = createDripGanacheMaterial('') as THREE.MeshPhysicalNodeMaterial;
      expect(`#${invalid.color.getHexString().toUpperCase()}`).toBe('#4A2E23');

      defaultMat.dispose();
      custom.dispose();
      invalid.dispose();
    });

    it('creates satin ribbon material with strong sheen and safe hex fallback', () => {
      const mat = createSatinRibbonMaterial('#E8A2B2') as THREE.MeshPhysicalNodeMaterial;
      expect(mat).toBeInstanceOf(THREE.Material);
      expect(mat).toBeInstanceOf(THREE.MeshPhysicalNodeMaterial);
      expect(`#${mat.color.getHexString().toUpperCase()}`).toBe('#E8A2B2');
      expect(mat.metalness).toBeCloseTo(0.05, 6);
      expect(mat.roughness).toBeCloseTo(0.42, 6);
      expect(mat.sheen).toBeCloseTo(0.72, 6);
      expect(mat.sheenRoughness).toBeCloseTo(0.45, 6);
      expect(`#${mat.sheenColor.getHexString().toUpperCase()}`).toBe('#FAF4EE');

      const invalid = createSatinRibbonMaterial('#xyz') as THREE.MeshPhysicalNodeMaterial;
      expect(`#${invalid.color.getHexString().toUpperCase()}`).toBe('#F6C6D0');

      mat.dispose();
      invalid.dispose();
    });

    it('creates gold material with metallic clearcoat and safe hex fallback', () => {
      const defaultMat = createGoldMaterial() as THREE.MeshPhysicalNodeMaterial;
      expect(defaultMat).toBeInstanceOf(THREE.Material);
      expect(defaultMat).toBeInstanceOf(THREE.MeshPhysicalNodeMaterial);
      expect(`#${defaultMat.color.getHexString().toUpperCase()}`).toBe('#DFBC70');
      expect(defaultMat.metalness).toBeCloseTo(0.88, 6);
      expect(defaultMat.roughness).toBeCloseTo(0.24, 6);
      expect(defaultMat.clearcoat).toBeCloseTo(0.35, 6);
      expect(defaultMat.clearcoatRoughness).toBeCloseTo(0.18, 6);

      const custom = createGoldMaterial(0.32, '#C8A96E') as THREE.MeshPhysicalNodeMaterial;
      expect(`#${custom.color.getHexString().toUpperCase()}`).toBe('#C8A96E');
      expect(custom.roughness).toBeCloseTo(0.32, 6);

      const invalid = createGoldMaterial(Number.NaN, 'invalid') as THREE.MeshPhysicalNodeMaterial;
      expect(`#${invalid.color.getHexString().toUpperCase()}`).toBe('#DFBC70');
      expect(invalid.roughness).toBeCloseTo(0.24, 6);

      defaultMat.dispose();
      custom.dispose();
      invalid.dispose();
    });

    it('creates pearl material with iridescence clearcoat, sheen, and safe hex fallback', () => {
      const defaultMat = createPearlMaterial() as THREE.MeshPhysicalNodeMaterial;
      expect(defaultMat).toBeInstanceOf(THREE.Material);
      expect(defaultMat).toBeInstanceOf(THREE.MeshPhysicalNodeMaterial);
      expect(`#${defaultMat.color.getHexString().toUpperCase()}`).toBe('#FAF4EA');
      expect(defaultMat.metalness).toBeCloseTo(0.15, 6);
      expect(defaultMat.roughness).toBeCloseTo(0.22, 6);
      expect(defaultMat.clearcoat).toBeCloseTo(0.9, 6);
      expect(defaultMat.clearcoatRoughness).toBeCloseTo(0.1, 6);
      expect(defaultMat.sheen).toBeCloseTo(0.35, 6);
      expect(defaultMat.sheenRoughness).toBeCloseTo(0.35, 6);
      expect(`#${defaultMat.sheenColor.getHexString().toUpperCase()}`).toBe('#FFF0EA');

      const invalid = createPearlMaterial('#12') as THREE.MeshPhysicalNodeMaterial;
      expect(`#${invalid.color.getHexString().toUpperCase()}`).toBe('#FAF4EA');

      defaultMat.dispose();
      invalid.dispose();
    });

    it('creates porcelain material with soft ceramic clearcoat and safe hex fallback', () => {
      const defaultMat = createPorcelainMaterial() as THREE.MeshPhysicalNodeMaterial;
      expect(defaultMat).toBeInstanceOf(THREE.Material);
      expect(defaultMat).toBeInstanceOf(THREE.MeshPhysicalNodeMaterial);
      expect(`#${defaultMat.color.getHexString().toUpperCase()}`).toBe('#FAF5EE');
      expect(defaultMat.metalness).toBe(0);
      expect(defaultMat.roughness).toBeCloseTo(0.32, 6);
      expect(defaultMat.clearcoat).toBeCloseTo(0.25, 6);
      expect(defaultMat.clearcoatRoughness).toBeCloseTo(0.28, 6);

      const custom = createPorcelainMaterial('  #F0E8DD  ') as THREE.MeshPhysicalNodeMaterial;
      expect(`#${custom.color.getHexString().toUpperCase()}`).toBe('#F0E8DD');

      const invalid = createPorcelainMaterial('') as THREE.MeshPhysicalNodeMaterial;
      expect(`#${invalid.color.getHexString().toUpperCase()}`).toBe('#FAF5EE');

      defaultMat.dispose();
      custom.dispose();
      invalid.dispose();
    });

    it('creates oak material with matte wood PBR props and safe hex fallback', () => {
      const defaultMat = createOakMaterial() as THREE.MeshStandardNodeMaterial;
      expect(defaultMat).toBeInstanceOf(THREE.Material);
      expect(defaultMat).toBeInstanceOf(THREE.MeshStandardNodeMaterial);
      expect(`#${defaultMat.color.getHexString().toUpperCase()}`).toBe('#B9916B');
      expect(defaultMat.metalness).toBe(0);
      expect(defaultMat.roughness).toBeCloseTo(0.68, 6);

      const shortHex = createOakMaterial('#abc') as THREE.MeshStandardNodeMaterial;
      expect(`#${shortHex.color.getHexString().toUpperCase()}`).toBe('#AABBCC');

      const invalid = createOakMaterial('oak') as THREE.MeshStandardNodeMaterial;
      expect(`#${invalid.color.getHexString().toUpperCase()}`).toBe('#B9916B');

      defaultMat.dispose();
      shortHex.dispose();
      invalid.dispose();
    });

    it('creates shadow catcher material with depthWrite disabled and safe fallbacks', () => {
      const defaultMat = createShadowCatcherMaterial() as THREE.ShadowMaterial;
      expect(defaultMat).toBeInstanceOf(THREE.Material);
      expect(defaultMat).toBeInstanceOf(THREE.ShadowMaterial);
      expect(`#${defaultMat.color.getHexString().toUpperCase()}`).toBe('#5A4636');
      expect(defaultMat.opacity).toBeCloseTo(0.18, 6);
      expect(defaultMat.depthWrite).toBe(false);

      const custom = createShadowCatcherMaterial('#221100', 0.35) as THREE.ShadowMaterial;
      expect(`#${custom.color.getHexString().toUpperCase()}`).toBe('#221100');
      expect(custom.opacity).toBeCloseTo(0.35, 6);

      const clamped = createShadowCatcherMaterial('bad', 4.0) as THREE.ShadowMaterial;
      expect(`#${clamped.color.getHexString().toUpperCase()}`).toBe('#5A4636');
      expect(clamped.opacity).toBeCloseTo(1.0, 6);

      const nanOpacity = createShadowCatcherMaterial('#123456', Number.NaN) as THREE.ShadowMaterial;
      expect(nanOpacity.opacity).toBeCloseTo(0.18, 6);

      defaultMat.dispose();
      custom.dispose();
      clamped.dispose();
      nanOpacity.dispose();
    });

    it('re-exports all 9 studio material factories from materials/index.ts and engine root', () => {
      const expected = {
        createButtercreamMaterial,
        createPipingMaterial,
        createDripGanacheMaterial,
        createSatinRibbonMaterial,
        createGoldMaterial,
        createPearlMaterial,
        createPorcelainMaterial,
        createOakMaterial,
        createShadowCatcherMaterial,
      };

      for (const [name, fn] of Object.entries(expected)) {
        expect((materialsBarrel as Record<string, unknown>)[name]).toBe(fn);
        expect((enginePublic as Record<string, unknown>)[name]).toBe(fn);
      }
    });
  });

  describe('AST boundary guard', () => {
    it('exposes zero three/tsl or UniformNode types from studio.ts, materials/index.ts, and engine/src/index.ts', () => {
      const filesToInspect = [STUDIO_TS_PATH, MATERIALS_INDEX_PATH, ENGINE_INDEX_PATH];
      const leaks: string[] = [];

      for (const filePath of filesToInspect) {
        const text = fs.readFileSync(filePath, 'utf8');
        const sf = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
        const rel = path.relative(ENGINE_SRC_DIR, filePath);
        for (const leak of findLeakedTslTypeReferences(sf)) {
          leaks.push(`${rel}: ${leak}`);
        }
      }

      expect(leaks).toEqual([]);
    });

    it('has zero three/tsl imports or UniformNode references outside packages/engine/src/materials/', () => {
      const violations: string[] = [];

      for (const filePath of listTsFiles(ENGINE_SRC_DIR)) {
        if (filePath.startsWith(MATERIALS_DIR + path.sep)) continue;
        const text = fs.readFileSync(filePath, 'utf8');
        const sf = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
        const rel = path.relative(ENGINE_SRC_DIR, filePath);

        const visit = (node: ts.Node): void => {
          if (
            (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
            node.moduleSpecifier &&
            ts.isStringLiteralLike(node.moduleSpecifier) &&
            node.moduleSpecifier.text.startsWith('three/tsl')
          ) {
            violations.push(`${rel}: forbidden import "${node.moduleSpecifier.text}"`);
          }
          if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteralLike(node.argument.literal)) {
            if (node.argument.literal.text.startsWith('three/tsl')) {
              violations.push(`${rel}: forbidden type import "${node.argument.literal.text}"`);
            }
          }
          if (ts.isTypeReferenceNode(node)) {
            const nameText = ts.isIdentifier(node.typeName)
              ? node.typeName.text
              : node.typeName.right.text;
            if (nameText === 'UniformNode') {
              violations.push(`${rel}: forbidden UniformNode reference`);
            }
          }
          ts.forEachChild(node, visit);
        };

        visit(sf);
      }

      expect(violations).toEqual([]);
    });
  });
});
