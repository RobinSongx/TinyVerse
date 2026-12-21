import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CURRENT_SCHEMA_VERSION, validateSpec } from '@tinyverse/schema';
import { boxKit } from '@tinyverse/kit-box';
import { drinkKit } from '@tinyverse/kit-drink';
import { describe, expect, it, vi } from 'vitest';
import {
  STUDIO_KITS,
  applyL1Patch,
  buildEmbedSnippet,
  buildStreetGridSpecs,
  commitStudioPatch,
  dispatchEngineReady,
  formatSpecJson,
  getPresetByKey,
  getStudioPresets,
  isStreetOverviewMode,
  parseAndValidateSpecJson,
  returnToStreetOverview,
  type StudioMutableState,
} from '../src/studioModel';

const STUDIO_SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

describe('TinyVerse Studio model helpers', () => {
  it('loads both drinkKit and boxKit presets (>= 9 total spanning frustum and rounded_box)', () => {
    expect(STUDIO_KITS.drink.id).toBe(drinkKit.id);
    expect(STUDIO_KITS.box.id).toBe(boxKit.id);

    const allPresets = getStudioPresets();
    expect(allPresets.length).toBeGreaterThanOrEqual(9);

    const shapes = new Set(allPresets.map((entry) => entry.spec.container.shape));
    expect(shapes.has('frustum')).toBe(true);
    expect(shapes.has('rounded_box')).toBe(true);

    const drinkOnly = getStudioPresets('drink');
    const boxOnly = getStudioPresets('box');
    expect(drinkOnly.length).toBe(drinkKit.presets.length);
    expect(boxOnly.length).toBe(boxKit.presets.length);
    expect(drinkOnly.every((entry) => entry.kitId === 'drink')).toBe(true);
    expect(boxOnly.every((entry) => entry.kitId === 'box')).toBe(true);

    const keys = new Set(allPresets.map((entry) => entry.key));
    expect(keys.size).toBe(allPresets.length);

    for (const entry of allPresets) {
      expect(getPresetByKey(entry.key)?.spec.id).toBe(entry.spec.id);
      const { warnings } = validateSpec(entry.spec);
      expect(warnings).toEqual([]);
    }
  });

  it('builds street-grid spec lists combining both kits cleanly', () => {
    const gridSpecs = buildStreetGridSpecs();
    expect(gridSpecs.length).toBe(9);

    const kits = new Set(gridSpecs.map((spec) => spec.kit));
    const shapes = new Set(gridSpecs.map((spec) => spec.container.shape));
    const ids = new Set(gridSpecs.map((spec) => spec.id));
    expect(kits).toEqual(new Set(['drink', 'box']));
    expect(shapes.has('frustum')).toBe(true);
    expect(shapes.has('rounded_box')).toBe(true);
    expect(ids.size).toBe(gridSpecs.length);

    for (const spec of gridSpecs) {
      expect(spec.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
      expect(validateSpec(spec).warnings).toEqual([]);
    }

    const compactGrid = buildStreetGridSpecs({ maxCount: 4 });
    expect(compactGrid.length).toBe(4);
    expect(new Set(compactGrid.map((s) => s.kit))).toEqual(new Set(['drink', 'box']));
  });

  it('generates properly attribute-escaped <tiny-verse> embed snippets', () => {
    const basic = buildEmbedSnippet({
      kit: 'drink',
      mode: 'viewer',
      mood: 'sunset',
      weather: 'rain',
    });
    expect(basic).toBe(
      '<tiny-verse kit="drink" mode="viewer" mood="sunset" weather="rain"></tiny-verse>',
    );

    const withSrc = buildEmbedSnippet({
      kit: 'box',
      mode: 'street',
      mood: 'night',
      weather: 'snow',
      src: 'https://cdn.example.com/specs/cafe.json?a=1&b=2',
    });
    expect(withSrc).toBe(
      '<tiny-verse kit="box" mode="street" mood="night" weather="snow" src="https://cdn.example.com/specs/cafe.json?a=1&amp;b=2"></tiny-verse>',
    );

    const hostile = buildEmbedSnippet({
      kit: 'drink"><script>alert(1)</script>',
      mode: 'viewer',
      mood: 'day',
      weather: 'clear',
      src: `https://example.com/spec?name='o"x'`,
    });
    expect(hostile).not.toContain('<script>');
    expect(hostile).toContain('&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(hostile).toContain('&#39;o&quot;x&#39;');
    expect(hostile.startsWith('<tiny-verse ')).toBe(true);
    expect(hostile.endsWith('></tiny-verse>')).toBe(true);

    const blankSrc = buildEmbedSnippet({
      kit: 'drink',
      mode: 'viewer',
      mood: 'day',
      weather: 'clear',
      src: '   ',
    });
    expect(blankSrc).not.toContain('src=');
  });

  it('applies live L1 mood, weather, wind, palette, and signboard patches through validateSpec()', () => {
    const base = getStudioPresets('drink')[0].spec;
    const originalTitle = base.surfaces.signboard?.textCanvas?.title;
    const originalPrimary = base.palette.primary;

    const patched = applyL1Patch(base, {
      mood: 'night',
      weather: 'snow',
      windSpeedKmh: 28,
      palette: {
        primary: '#123456',
        accent: '#FF6B6B',
        awning: ['#123456', '#FFFFFF'],
      },
      signboard: {
        title: 'MIDNIGHT ROAST',
        subtitle: 'Winter Blend',
        badge: 'NEW',
        rating: 4,
      },
    });

    expect(patched.warnings).toEqual([]);
    expect(patched.spec.environment.mood).toBe('night');
    expect(patched.spec.environment.weather).toBe('snow');
    expect(patched.spec.environment.windSpeedKmh).toBe(28);
    expect(patched.spec.palette.primary).toBe('#123456');
    expect(patched.spec.palette.accent).toBe('#FF6B6B');
    expect(patched.spec.palette.awning).toEqual(['#123456', '#FFFFFF']);
    expect(patched.spec.surfaces.signboard?.textCanvas?.title).toBe('MIDNIGHT ROAST');
    expect(patched.spec.surfaces.signboard?.textCanvas?.subtitle).toBe('Winter Blend');
    expect(patched.spec.surfaces.signboard?.textCanvas?.badge).toBe('NEW');
    expect(patched.spec.surfaces.signboard?.textCanvas?.rating).toBe(4);

    // Original preset stays immutable
    expect(base.surfaces.signboard?.textCanvas?.title).toBe(originalTitle);
    expect(base.palette.primary).toBe(originalPrimary);

    // Invalid hex/wind values sanitize with warnings instead of throwing
    const sanitized = applyL1Patch(base, {
      windSpeedKmh: 999,
      palette: { primary: 'not-a-hex' },
    });
    expect(sanitized.warnings.length).toBeGreaterThanOrEqual(2);
    expect(sanitized.spec.environment.windSpeedKmh).toBe(150);
    expect(sanitized.spec.palette.primary).toMatch(/^#[0-9a-fA-F]{6}$/);
  });

  it('validates JSON inspector edits and surfaces warnings on malformed JSON without crashing', () => {
    const base = getStudioPresets('box')[0].spec;
    const validText = formatSpecJson({
      ...base,
      environment: { ...base.environment, mood: 'sunset', windSpeedKmh: 12 },
    });
    const okResult = parseAndValidateSpecJson(validText, base);
    expect(okResult.ok).toBe(true);
    expect(okResult.error).toBeNull();
    expect(okResult.warnings).toEqual([]);
    expect(okResult.spec?.environment.mood).toBe('sunset');
    expect(okResult.spec?.environment.windSpeedKmh).toBe(12);

    // Out-of-bounds spec values still parse cleanly and surface validateSpec warnings
    const warnText = formatSpecJson({
      ...base,
      environment: { ...base.environment, mood: 'volcano' as 'day', windSpeedKmh: 250 },
    });
    const warnResult = parseAndValidateSpecJson(warnText, base);
    expect(warnResult.ok).toBe(true);
    expect(warnResult.error).toBeNull();
    expect(warnResult.warnings.length).toBeGreaterThanOrEqual(2);
    expect(warnResult.spec?.environment.mood).toBe('day');
    expect(warnResult.spec?.environment.windSpeedKmh).toBe(150);

    // Malformed JSON fails gracefully without throwing
    const badResult = parseAndValidateSpecJson('{ broken json', base);
    expect(badResult.ok).toBe(false);
    expect(badResult.error).toBeTruthy();
    expect(badResult.warnings.length).toBeGreaterThan(0);
    expect(badResult.spec?.id).toBe(base.id);
  });

  it('does not import Node-only @tinyverse/ai in Studio browser source files', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) files.push(full);
      }
    };
    walk(STUDIO_SRC_DIR);
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toMatch(/from\s+['"]@tinyverse\/ai(?:\/|['"])/);
      expect(content).not.toMatch(/import\s*\(\s*['"]@tinyverse\/ai(?:\/|['"])/);
    }
  });

  it('preserves all fields across rapid sequential edits on live studio state', () => {
    const base = getStudioPresets('drink')[0].spec;
    const state: StudioMutableState = {
      viewMode: 'drink',
      inStreetCloseup: false,
      activeSpec: base,
      mood: base.environment.mood,
      weather: base.environment.weather ?? 'clear',
      windSpeedKmh: base.environment.windSpeedKmh ?? 0,
    };

    expect(isStreetOverviewMode(state.viewMode, state.inStreetCloseup)).toBe(false);

    // Simulate multiple synchronous edits fired before React commits a render
    commitStudioPatch(state, { mood: 'night' });
    commitStudioPatch(state, { weather: 'rain' });
    commitStudioPatch(state, { windSpeedKmh: 34 });
    commitStudioPatch(state, { palette: { primary: '#112233', accent: '#FFAA00' } });
    commitStudioPatch(state, { signboard: { title: 'LATE NIGHT' } });
    const finalOutcome = commitStudioPatch(state, { signboard: { subtitle: 'Open 24h' } });

    expect(finalOutcome.updatedSpec).toBe(true);
    expect(finalOutcome.warnings).toEqual([]);
    expect(state.mood).toBe('night');
    expect(state.weather).toBe('rain');
    expect(state.windSpeedKmh).toBe(34);
    expect(state.activeSpec.environment.mood).toBe('night');
    expect(state.activeSpec.environment.weather).toBe('rain');
    expect(state.activeSpec.environment.windSpeedKmh).toBe(34);
    expect(state.activeSpec.palette.primary).toBe('#112233');
    expect(state.activeSpec.palette.accent).toBe('#FFAA00');
    expect(state.activeSpec.surfaces.signboard?.textCanvas?.title).toBe('LATE NIGHT');
    expect(state.activeSpec.surfaces.signboard?.textCanvas?.subtitle).toBe('Open 24h');

    // Original preset remains untouched
    expect(base.environment.mood).not.toBe('night');
    expect(base.palette.primary).not.toBe('#112233');

    // While in street overview, env controls update live refs without mutating activeSpec
    const beforeStreetSpec = state.activeSpec;
    state.viewMode = 'street';
    state.inStreetCloseup = false;
    expect(isStreetOverviewMode(state.viewMode, state.inStreetCloseup)).toBe(true);

    const overviewEnv = commitStudioPatch(state, { mood: 'sunset', weather: 'snow', windSpeedKmh: 12 });
    expect(overviewEnv.updatedSpec).toBe(false);
    expect(state.mood).toBe('sunset');
    expect(state.weather).toBe('snow');
    expect(state.windSpeedKmh).toBe(12);
    expect(state.activeSpec).toBe(beforeStreetSpec);

    // Entering street closeup re-enables spec edits
    state.inStreetCloseup = true;
    expect(isStreetOverviewMode(state.viewMode, state.inStreetCloseup)).toBe(false);
    const closeupOutcome = commitStudioPatch(state, { mood: 'day' });
    expect(closeupOutcome.updatedSpec).toBe(true);
    expect(state.activeSpec.environment.mood).toBe('day');
  });

  it('dispatches Street Grid with active env state when switched before engine ready', async () => {
    const streetSpecs = buildStreetGridSpecs();
    const boxPreset = getStudioPresets('box')[0].spec;
    const state: StudioMutableState = {
      viewMode: 'street',
      inStreetCloseup: false,
      activeSpec: boxPreset,
      mood: 'sunset',
      weather: 'rain',
      windSpeedKmh: 22,
    };

    const callOrder: string[] = [];
    const instance = {
      loadSpec: vi.fn(async () => {
        callOrder.push('loadSpec');
      }),
      setMood: vi.fn((m: string, immediate?: boolean) => {
        callOrder.push(`setMood:${m}:${String(immediate)}`);
      }),
      setWeather: vi.fn((w: string, immediate?: boolean) => {
        callOrder.push(`setWeather:${w}:${String(immediate)}`);
      }),
      setWindSpeed: vi.fn((k: number, immediate?: boolean) => {
        callOrder.push(`setWindSpeed:${k}:${String(immediate)}`);
      }),
    };
    const streetAddon = {
      setGridSpecs: vi.fn(async () => {
        callOrder.push('setGridSpecs');
        // Simulate mood changing while grid assets are still mounting
        state.mood = 'night';
      }),
    };

    const branch = await dispatchEngineReady({
      instance,
      streetAddon,
      streetSpecs,
      getState: () => state,
    });

    expect(branch).toBe('street');
    expect(streetAddon.setGridSpecs).toHaveBeenCalledWith(streetSpecs, { autoOrbit: true });
    expect(instance.loadSpec).not.toHaveBeenCalled();
    expect(instance.setMood).toHaveBeenCalledWith('night', true);
    expect(instance.setWeather).toHaveBeenCalledWith('rain', true);
    expect(instance.setWindSpeed).toHaveBeenCalledWith(22, true);
    expect(callOrder).toEqual([
      'setGridSpecs',
      'setMood:night:true',
      'setWeather:rain:true',
      'setWindSpeed:22:true',
    ]);

    // Switching away from street while setGridSpecs is in flight skips applying street env state
    vi.clearAllMocks();
    streetAddon.setGridSpecs.mockImplementationOnce(async () => {
      state.viewMode = 'box';
    });
    await dispatchEngineReady({
      instance,
      streetAddon,
      streetSpecs,
      getState: () => state,
    });
    expect(instance.setMood).not.toHaveBeenCalled();
    expect(instance.setWeather).not.toHaveBeenCalled();
    expect(instance.setWindSpeed).not.toHaveBeenCalled();

    // When viewMode is a single kit at boot, dispatchEngineReady loads the latest activeSpec
    vi.clearAllMocks();
    commitStudioPatch(state, { mood: 'night', signboard: { title: 'PREBOOT BOX' } });
    const singleBranch = await dispatchEngineReady({
      instance,
      streetAddon,
      streetSpecs,
      getState: () => state,
    });
    expect(singleBranch).toBe('single');
    expect(streetAddon.setGridSpecs).not.toHaveBeenCalled();
    expect(instance.loadSpec).toHaveBeenCalledTimes(1);
    expect(instance.loadSpec).toHaveBeenCalledWith(
      expect.objectContaining({
        id: boxPreset.id,
        environment: expect.objectContaining({ mood: 'night' }),
        surfaces: expect.objectContaining({
          signboard: expect.objectContaining({
            textCanvas: expect.objectContaining({ title: 'PREBOOT BOX' }),
          }),
        }),
      }),
    );
  });

  it('keeps closeup UI state when flyBackToStreet() returns false during fly-in', async () => {
    const base = getStudioPresets('drink')[0].spec;
    const state: StudioMutableState = {
      viewMode: 'street',
      inStreetCloseup: true,
      activeSpec: base,
      mood: 'day',
      weather: 'clear',
      windSpeedKmh: 6,
    };
    const onReturned = vi.fn(() => {
      state.viewMode = 'street';
      state.inStreetCloseup = false;
    });

    // Simulate clicking "← Back to Street" during the 0.46s fly-in when parkedStreet is not ready yet
    const flyInAddon = {
      flyBackToStreet: vi.fn(async () => false),
    };
    const rejected = await returnToStreetOverview({
      streetAddon: flyInAddon,
      getState: () => state,
      onReturned,
    });
    expect(rejected).toBe(false);
    expect(flyInAddon.flyBackToStreet).toHaveBeenCalledWith({ autoOrbit: true });
    expect(onReturned).not.toHaveBeenCalled();
    expect(state.inStreetCloseup).toBe(true);

    // Once closeup is active, flyBackToStreet() returns true and transitions UI back to overview
    const activeCloseupAddon = {
      flyBackToStreet: vi.fn(async () => true),
    };
    const accepted = await returnToStreetOverview({
      streetAddon: activeCloseupAddon,
      getState: () => state,
      onReturned,
    });
    expect(accepted).toBe(true);
    expect(onReturned).toHaveBeenCalledTimes(1);
    expect(state.inStreetCloseup).toBe(false);

    // If user switched away from street mode while fly-out was in flight, do not clobber UI
    state.viewMode = 'box';
    state.inStreetCloseup = true;
    const staleReturned = await returnToStreetOverview({
      streetAddon: activeCloseupAddon,
      getState: () => state,
      onReturned,
    });
    expect(staleReturned).toBe(false);
    expect(onReturned).toHaveBeenCalledTimes(1);
  });
});
