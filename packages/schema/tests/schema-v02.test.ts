import { describe, expect, it } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  clampPointForTierLedge,
  clampPointToSurfaceShape,
  normalizedToSurfaceUv,
  sampleHeartOutline,
  sampleShapeOutline,
  surfaceUvToNormalized,
  validateSpec,
  type CameraPresetId,
  type InscriptionFontStyle,
  type InscriptionSpec,
  type StudioLightPresetId,
  type StylePlugin,
  type SurfaceDescriptor,
  type TierShape,
  type TinySceneSpec,
} from '@tinyverse/schema';

function makeValidCakeSpec(): TinySceneSpec {
  const inscription: InscriptionSpec = {
    text: 'Happy Birthday!',
    placement: 'top',
    color: '#5C3A2E',
    fontStyle: 'handwritten',
    offsetX: 0.05,
    offsetY: -0.04,
    scale: 1.1,
    rotationDeg: -8,
  };

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'cake_korean_001',
    kit: 'cake',
    style: 'studio',
    container: {
      shape: 'parametric_tiers',
      boardColor: '#F6F1EA',
      tiers: [
        {
          radius: 0.3,
          height: 0.16,
          shape: 'round',
          color: '#FFF5F7',
          gradient: true,
          secondaryColor: '#F8C8D4',
          roughness: 0.72,
          sheen: 0.25,
        },
        {
          radius: 0.2,
          height: 0.14,
          shape: 'heart',
          color: '#FFFBF7',
          gradient: false,
          secondaryColor: '#F5E6D3',
          roughness: 0.65,
          sheen: 0.3,
        },
      ],
    },
    surfaces: {
      tier_0: { color: '#FFFBF7' },
      tier_1: { color: '#FFF5F7' },
      inscription: {
        inscription,
      },
    },
    attachments: [
      {
        id: 'candle_num',
        kind: 'procedural_3d',
        anchor: { mode: 'surface', surfaceId: 'tier_0', uv: [0.5, 0.5] },
        source: {
          partId: 'candle_number',
          color: '#D4AF37',
          text: '25',
        },
        transform: { scale: 1.0, yawDeg: 0 },
      },
    ],
    palette: {
      primary: '#FFF5F7',
      secondary: '#F8C8D4',
      accent: '#D4AF37',
      awning: ['#FFFFFF', '#F8C8D4'],
      ink: '#1F1A17',
    },
    environment: {
      mood: 'day',
      studioLightPreset: 'patisserie_warm',
    },
  };
}

function isPointInsidePolygon(
  x: number,
  z: number,
  polygon: Array<{ x: number; z: number }>,
): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const zi = polygon[i].z;
    const xj = polygon[j].x;
    const zj = polygon[j].z;
    const intersects = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

describe('@tinyverse/schema v0.2 additive extensions & surface math', () => {
  it('accepts valid parametric_tiers spec with tier PBR fields, boardColor, inscription, and attachment color/text with 0 warnings', () => {
    const result = validateSpec(makeValidCakeSpec());
    expect(result.warnings).toEqual([]);
    expect(result.spec.schemaVersion).toBe('0.2');
    expect(result.spec.container).toEqual({
      shape: 'parametric_tiers',
      boardColor: '#F6F1EA',
      tiers: [
        {
          radius: 0.3,
          height: 0.16,
          shape: 'round',
          color: '#FFF5F7',
          gradient: true,
          secondaryColor: '#F8C8D4',
          roughness: 0.72,
          sheen: 0.25,
        },
        {
          radius: 0.2,
          height: 0.14,
          shape: 'heart',
          color: '#FFFBF7',
          gradient: false,
          secondaryColor: '#F5E6D3',
          roughness: 0.65,
          sheen: 0.3,
        },
      ],
    });
    expect(result.spec.surfaces.inscription.inscription).toEqual({
      text: 'Happy Birthday!',
      placement: 'top',
      color: '#5C3A2E',
      fontStyle: 'handwritten',
      offsetX: 0.05,
      offsetY: -0.04,
      scale: 1.1,
      rotationDeg: -8,
    });
    expect(result.spec.attachments[0].source).toEqual({
      partId: 'candle_number',
      color: '#D4AF37',
      text: '25',
    });
    // Idempotent re-validation
    expect(validateSpec(result.spec).warnings).toEqual([]);
  });

  it('exposes CameraPresetId, StudioLightPresetId, InscriptionFontStyle, SurfaceDescriptor, and StylePlugin v0.2 hooks', () => {
    const presets: CameraPresetId[] = ['hero_45', 'front', 'top', 'back', 'iso'];
    const lights: StudioLightPresetId[] = ['patisserie_warm', 'minimal_bright', 'editorial_moody'];
    const fonts: InscriptionFontStyle[] = ['handwritten', 'serif', 'cute'];
    const descriptor: SurfaceDescriptor = {
      surfaceId: 'tier_1',
      shape: 'heart',
      centerY: 0.16,
      radiusX: 0.3,
      radiusZ: 0.3,
      innerExcludeRadius: 0.2,
      innerExcludeShape: 'heart',
    };
    const stylePlugin: StylePlugin = {
      id: 'studio',
      preferredProjection: 'perspective',
      cameraFovDeg: 40,
      configureRenderer: () => undefined,
    };

    expect(presets).toHaveLength(5);
    expect(lights).toHaveLength(3);
    expect(fonts).toHaveLength(3);
    expect(descriptor.innerExcludeRadius).toBe(0.2);
    expect(stylePlugin.preferredProjection).toBe('perspective');
    expect(stylePlugin.cameraFovDeg).toBe(40);
  });

  it('sanitizes malformed inscription, tier PBR fields, boardColor, and attachment color/text with warnings', () => {
    const fiftyCharText = 'A'.repeat(50);
    const raw = {
      schemaVersion: '0.2',
      id: 'cake_bad_001',
      kit: 'cake',
      style: 'studio',
      container: {
        shape: 'parametric_tiers',
        boardColor: 'not-a-hex',
        tiers: [
          {
            radius: 0.28,
            height: 0.16,
            shape: 'round',
            color: '#FFFFFF',
            gradient: 'yes',
            secondaryColor: 'bad-hex',
            roughness: 2.5,
            sheen: -0.4,
          },
        ],
      },
      surfaces: {
        inscription: {
          inscription: {
            text: fiftyCharText,
            placement: 'bottom',
            color: '#ZZZZZZ',
            fontStyle: 'comic_sans',
            offsetX: Number.NaN,
            offsetY: Number.POSITIVE_INFINITY,
            scale: Number.NaN,
            rotationDeg: Number.NaN,
          },
        },
        broken_ins: {
          inscription: 'not-an-object',
        },
      },
      attachments: [
        {
          id: 'bad_source',
          kind: 'procedural_3d',
          anchor: { mode: 'surface', surfaceId: 'tier_0', uv: [0.5, 0.5] },
          source: {
            partId: 'candle_number',
            color: 'gold',
            text: 123,
          },
        },
      ],
      palette: {
        primary: '#FFFFFF',
        secondary: '#F5E6D3',
        accent: '#D4AF37',
        awning: ['#FFFFFF', '#D4AF37'],
        ink: '#1F1A17',
      },
      environment: { mood: 'day' },
    };

    const result = validateSpec(raw);
    expect(result.warnings.length).toBeGreaterThanOrEqual(12);

    const ins = result.spec.surfaces.inscription.inscription;
    expect(ins).toBeDefined();
    expect(Array.from(ins!.text)).toHaveLength(24);
    expect(ins!.placement).toBe('top');
    expect(ins!.fontStyle).toBe('handwritten');
    expect(ins!.color).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(Number.isFinite(ins!.offsetX)).toBe(true);
    expect(Number.isFinite(ins!.offsetY)).toBe(true);
    expect(Number.isFinite(ins!.scale)).toBe(true);
    expect(Number.isFinite(ins!.rotationDeg)).toBe(true);
    expect(ins!.offsetX).toBe(0);
    expect(ins!.offsetY).toBe(0);
    expect(ins!.scale).toBe(1);
    expect(ins!.rotationDeg).toBe(0);

    expect(result.spec.surfaces.broken_ins.inscription).toBeDefined();
    expect(result.spec.surfaces.broken_ins.inscription!.text).toBe('');

    expect(result.spec.container.shape).toBe('parametric_tiers');
    if (result.spec.container.shape === 'parametric_tiers') {
      expect(result.spec.container.boardColor).toBeUndefined();
      expect(result.spec.container.tiers[0].gradient).toBeUndefined();
      expect(result.spec.container.tiers[0].secondaryColor).toBeUndefined();
      expect(result.spec.container.tiers[0].roughness).toBe(1);
      expect(result.spec.container.tiers[0].sheen).toBe(0);
    }

    expect(result.spec.attachments[0].source.color).toBeUndefined();
    expect(result.spec.attachments[0].source.text).toBeUndefined();

    // Sanitized output re-validates cleanly with 0 warnings
    expect(validateSpec(result.spec).warnings).toEqual([]);
  });

  it('samples heart, round, and square outlines with expected geometry invariants', () => {
    const heart = sampleHeartOutline(96);
    expect(heart).toHaveLength(96);
    const minX = Math.min(...heart.map((p) => p.x));
    const maxX = Math.max(...heart.map((p) => p.x));
    const minZ = Math.min(...heart.map((p) => p.z));
    const maxZ = Math.max(...heart.map((p) => p.z));
    expect(minX).toBeCloseTo(-1, 2);
    expect(maxX).toBeCloseTo(1, 2);
    // Centered vertically around z = 0, lobes at -z, tip at +z
    expect(minZ + maxZ).toBeCloseTo(0, 2);
    expect(isPointInsidePolygon(0, 0, heart)).toBe(true);

    const round = sampleShapeOutline('round', 64);
    expect(round).toHaveLength(64);
    for (const pt of round) {
      expect(Math.hypot(pt.x, pt.z)).toBeCloseTo(1, 6);
    }

    const square = sampleShapeOutline('square', 64);
    expect(square).toHaveLength(64);
    for (const pt of square) {
      expect(Math.max(Math.abs(pt.x), Math.abs(pt.z))).toBeCloseTo(1, 6);
    }

    expect(sampleShapeOutline('heart', 64)).toEqual(sampleHeartOutline(64));
  });

  it('clamps outside points cleanly onto round, square, and heart outlines', () => {
    const maxNorm = 0.85;

    // Non-finite input returns origin safely
    expect(clampPointToSurfaceShape('round', Number.NaN, 1)).toEqual({ x: 0, z: 0 });
    expect(clampPointToSurfaceShape('heart', 0, Number.POSITIVE_INFINITY)).toEqual({ x: 0, z: 0 });

    // Round: inside stays put, outside clamps to exact radius
    expect(clampPointToSurfaceShape('round', 0.2, -0.3, maxNorm)).toEqual({ x: 0.2, z: -0.3 });
    const roundOut = clampPointToSurfaceShape('round', 1.5, 2.0, maxNorm);
    expect(Math.hypot(roundOut.x, roundOut.z)).toBeCloseTo(maxNorm, 6);

    // Square: inside stays put, outside clamps onto square boundary
    expect(clampPointToSurfaceShape('square', -0.4, 0.5, maxNorm)).toEqual({ x: -0.4, z: 0.5 });
    const squareOut = clampPointToSurfaceShape('square', 1.4, -0.2, maxNorm);
    expect(Math.max(Math.abs(squareOut.x), Math.abs(squareOut.z))).toBeCloseTo(maxNorm, 6);
    expect(Math.abs(squareOut.x)).toBeLessThanOrEqual(maxNorm + 1e-6);
    expect(Math.abs(squareOut.z)).toBeLessThanOrEqual(maxNorm + 1e-6);

    // Heart: origin stays inside, far outside points clamp onto scaled heart contour
    expect(clampPointToSurfaceShape('heart', 0, 0, maxNorm)).toEqual({ x: 0, z: 0 });
    const scaledHeart = sampleHeartOutline(96).map((pt) => ({
      x: pt.x * maxNorm,
      z: pt.z * maxNorm,
    }));
    const heartOutDirs: Array<[number, number]> = [
      [2.0, 0],
      [-2.0, 0],
      [0, 2.0],
      [0, -2.0],
      [1.2, -1.2],
      [-1.2, 1.2],
    ];
    for (const [x, z] of heartOutDirs) {
      const clamped = clampPointToSurfaceShape('heart', x, z, maxNorm);
      expect(Number.isFinite(clamped.x)).toBe(true);
      expect(Number.isFinite(clamped.z)).toBe(true);
      // Slightly expanded polygon contains clamped point, slightly shrunk polygon excludes it
      const expanded = scaledHeart.map((p) => ({ x: p.x * 1.02, z: p.z * 1.02 }));
      const shrunk = scaledHeart.map((p) => ({ x: p.x * 0.98, z: p.z * 0.98 }));
      expect(isPointInsidePolygon(clamped.x, clamped.z, expanded)).toBe(true);
      expect(isPointInsidePolygon(clamped.x, clamped.z, shrunk)).toBe(false);
    }
  });

  it('pushes points inside innerRadius outward onto the exposed tier ledge while respecting outerRadius', () => {
    const outer = 0.3;
    const inner = 0.18;
    const pad = 0.02;

    const shapes: TierShape[] = ['round', 'square', 'heart'];
    for (const shape of shapes) {
      // Origin is strictly inside inner exclusion -> must be pushed onto exposed ledge
      const fromCenter = clampPointForTierLedge(shape, outer, inner, 0, 0, pad);
      expect(Number.isFinite(fromCenter.x)).toBe(true);
      expect(Number.isFinite(fromCenter.z)).toBe(true);
      expect(Math.hypot(fromCenter.x, fromCenter.z)).toBeGreaterThan(0);

      // Far outside point stays clamped inside outerRadius
      const fromOutside = clampPointForTierLedge(shape, outer, inner, 1.2, 0.4, pad);
      if (shape === 'round') {
        expect(fromCenter.z).toBeCloseTo(inner + pad, 6);
        expect(Math.hypot(fromOutside.x, fromOutside.z)).toBeCloseTo(outer, 6);
      } else if (shape === 'square') {
        expect(Math.max(Math.abs(fromCenter.x), Math.abs(fromCenter.z))).toBeCloseTo(inner + pad, 6);
        expect(Math.max(Math.abs(fromOutside.x), Math.abs(fromOutside.z))).toBeCloseTo(outer, 6);
      } else {
        const innerPoly = sampleHeartOutline(96).map((p) => ({
          x: p.x * (inner + pad),
          z: p.z * (inner + pad),
        }));
        const outerPoly = sampleHeartOutline(96).map((p) => ({
          x: p.x * outer,
          z: p.z * outer,
        }));
        const innerShrunk = innerPoly.map((p) => ({ x: p.x * 0.98, z: p.z * 0.98 }));
        const outerExpanded = outerPoly.map((p) => ({ x: p.x * 1.02, z: p.z * 1.02 }));
        expect(isPointInsidePolygon(fromCenter.x, fromCenter.z, innerShrunk)).toBe(false);
        expect(isPointInsidePolygon(fromCenter.x, fromCenter.z, outerExpanded)).toBe(true);
        expect(isPointInsidePolygon(fromOutside.x, fromOutside.z, outerExpanded)).toBe(true);
      }
    }

    // Point already on the exposed ledge stays untouched
    expect(clampPointForTierLedge('round', outer, inner, 0.25, 0, pad)).toEqual({
      x: 0.25,
      z: 0,
    });

    // No upper tier (innerRadius <= 0) skips inner exclusion
    expect(clampPointForTierLedge('round', outer, 0, 0.05, 0, pad)).toEqual({
      x: 0.05,
      z: 0,
    });

    // Oversized pad never pushes point past outerRadius
    const clampedDegenerate = clampPointForTierLedge('round', 0.3, 0.25, 0.01, 0, 0.2);
    expect(Math.hypot(clampedDegenerate.x, clampedDegenerate.z)).toBeCloseTo(0.3, 6);
  });

  it('round-trips surfaceUvToNormalized and normalizedToSurfaceUv within 1e-6', () => {
    expect(normalizedToSurfaceUv(0, 0)).toEqual([0.5, 0.5]);
    expect(surfaceUvToNormalized([0.5, 0.5])).toEqual({ x: 0, z: 0 });
    expect(normalizedToSurfaceUv(-1, 1)).toEqual([0, 1]);
    expect(surfaceUvToNormalized([0, 1])).toEqual({ x: -1, z: 1 });

    const samples: Array<[number, number]> = [
      [0, 0],
      [-0.85, 0.42],
      [0.33, -0.77],
      [1, -1],
      [-0.123456, 0.654321],
    ];
    for (const [x, z] of samples) {
      const uv = normalizedToSurfaceUv(x, z);
      const back = surfaceUvToNormalized(uv);
      expect(Math.abs(back.x - x)).toBeLessThan(1e-6);
      expect(Math.abs(back.z - z)).toBeLessThan(1e-6);
    }

    expect(surfaceUvToNormalized([Number.NaN, Number.POSITIVE_INFINITY])).toEqual({ x: 0, z: 0 });
    expect(normalizedToSurfaceUv(Number.NaN, Number.NEGATIVE_INFINITY)).toEqual([0.5, 0.5]);
  });
});
