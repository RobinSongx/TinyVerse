import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CURRENT_SCHEMA_VERSION, createHistoryStack, validateSpec } from '@tinyverse/schema';
import { boxKit } from '@tinyverse/kit-box';
import { cakeKit, CAKE_TOPPER_IDS } from '@tinyverse/kit-cake';
import { drinkKit } from '@tinyverse/kit-drink';
import { describe, expect, it, vi } from 'vitest';
import {
  CAKE_PIPING_OPTIONS,
  CAKE_TIER_PRESETS,
  CAMERA_PRESET_OPTIONS,
  STUDIO_KITS,
  STUDIO_LIGHT_PRESET_OPTIONS,
  STUDIO_STYLES,
  addAttachmentToSpec,
  applyCakePatch,
  applyDragToAttachment,
  applyL1Patch,
  applyStylePatch,
  buildEmbedSnippet,
  buildStreetGridSpecs,
  commitStudioPatch,
  dispatchEngineReady,
  formatSpecJson,
  getKitPartCatalog,
  getPresetByKey,
  getStudioPresets,
  isStreetOverviewMode,
  matchCakeTierPresetId,
  parseAndValidateSpecJson,
  pushHistoryIfChanged,
  removeAttachmentFromSpec,
  resolveInscriptionDraft,
  resolveKitSymbol,
  returnToStreetOverview,
  updateAttachmentInSpec,
  type StudioMutableState,
} from '../src/studioModel';

const STUDIO_SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

describe('TinyVerse Studio model helpers', () => {
  it('loads all 3 kits (drinkKit, boxKit, cakeKit — >= 13 total spanning frustum, rounded_box, parametric_tiers)', () => {
    expect(STUDIO_KITS.drink.id).toBe(drinkKit.id);
    expect(STUDIO_KITS.box.id).toBe(boxKit.id);
    expect(STUDIO_KITS.cake.id).toBe(cakeKit.id);

    const allPresets = getStudioPresets();
    expect(allPresets.length).toBeGreaterThanOrEqual(13);

    const shapes = new Set(allPresets.map((entry) => entry.spec.container.shape));
    expect(shapes.has('frustum')).toBe(true);
    expect(shapes.has('rounded_box')).toBe(true);
    expect(shapes.has('parametric_tiers')).toBe(true);

    const drinkOnly = getStudioPresets('drink');
    const boxOnly = getStudioPresets('box');
    const cakeOnly = getStudioPresets('cake');
    expect(drinkOnly.length).toBe(drinkKit.presets.length);
    expect(boxOnly.length).toBe(boxKit.presets.length);
    expect(cakeOnly.length).toBe(cakeKit.presets.length);
    expect(drinkOnly.every((entry) => entry.kitId === 'drink')).toBe(true);
    expect(boxOnly.every((entry) => entry.kitId === 'box')).toBe(true);
    expect(cakeOnly.every((entry) => entry.kitId === 'cake')).toBe(true);
    expect(cakeOnly[0].label).toBe('Korean Minimal');
    expect(cakeOnly[1].label).toBe('Vintage Lambeth Heart');

    const keys = new Set(allPresets.map((entry) => entry.key));
    expect(keys.size).toBe(allPresets.length);

    for (const entry of allPresets) {
      expect(getPresetByKey(entry.key)?.spec.id).toBe(entry.spec.id);
      const { warnings } = validateSpec(entry.spec);
      expect(warnings).toEqual([]);
    }

    expect(resolveKitSymbol('drink')).toBe('drinkKit');
    expect(resolveKitSymbol('box')).toBe('boxKit');
    expect(resolveKitSymbol('cake')).toBe('cakeKit');
    expect(resolveKitSymbol('custom')).toBe('customKit');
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

  it('does not import @tinyverse/ai, three/tsl, or pricing/shop/SaaS code in Studio source files', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx|js|jsx|css)$/.test(entry.name)) files.push(full);
      }
    };
    walk(STUDIO_SRC_DIR);
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toMatch(/from\s+['"]@tinyverse\/ai(?:\/|['"])/);
      expect(content).not.toMatch(/import\s*\(\s*['"]@tinyverse\/ai(?:\/|['"])/);
      expect(content).not.toMatch(/from\s+['"]three\/tsl(?:\/|['"])/);
      expect(content).not.toMatch(/\bShopConfig\b|\bpricing\b|\bcheckout\b|\bpayment\b|\bcreem\b|\bstripe\b|\bsupabase\b|\bMode B\b|\bphotoRender\b/i);
    }
  });

  it('exposes dual-modality style toggles, light presets, and camera preset options', () => {
    expect(STUDIO_STYLES.map((s) => s.id)).toEqual(['toon', 'studio']);
    expect(STUDIO_LIGHT_PRESET_OPTIONS.map((p) => p.id)).toEqual([
      'patisserie_warm',
      'minimal_bright',
      'editorial_moody',
    ]);
    expect(CAMERA_PRESET_OPTIONS.map((p) => p.id)).toEqual([
      'hero_45',
      'front',
      'top',
      'back',
    ]);
  });

  it('switches Toon <-> Studio PBR across all 3 kits without losing container or attachments', () => {
    for (const kitId of ['drink', 'box', 'cake'] as const) {
      const base = getStudioPresets(kitId)[0].spec;
      const toStudio = applyStylePatch(base, 'studio', 'editorial_moody');
      expect(toStudio.warnings).toEqual([]);
      expect(toStudio.spec.style).toBe('studio');
      expect(toStudio.spec.environment.studioLightPreset).toBe('editorial_moody');
      expect(toStudio.spec.container).toEqual(base.container);
      expect(toStudio.spec.attachments).toEqual(base.attachments);

      const backToToon = applyStylePatch(toStudio.spec, 'toon');
      expect(backToToon.warnings).toEqual([]);
      expect(backToToon.spec.style).toBe('toon');
      expect(backToToon.spec.container).toEqual(base.container);
      expect(backToToon.spec.attachments).toEqual(base.attachments);
    }
  });

  it('tracks HistoryStack Undo/Redo with one snapshot per committed drag and restores prior UV/color', () => {
    const cakePreset = getStudioPresets('cake')[0].spec;
    const target = cakePreset.attachments[0];
    expect(target.anchor.mode).toBe('surface');
    const originalUv =
      target.anchor.mode === 'surface' ? [...target.anchor.uv] : ([0.5, 0.5] as [number, number]);
    const originalColor = target.source.color;

    const history = createHistoryStack(cakePreset, 40);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);

    // Simulate 3 pointermove drag ticks — none push to history
    const move1 = applyDragToAttachment(cakePreset, target.id, 'tier_0', [0.42, 0.35]).spec;
    const move2 = applyDragToAttachment(move1, target.id, 'tier_0', [0.48, 0.4]).spec;
    const finalDrag = applyDragToAttachment(move2, target.id, 'tier_0', [0.55, 0.46]);
    expect(finalDrag.warnings).toEqual([]);
    expect(history.canUndo).toBe(false);

    // Commit once on pointerup
    const committed = pushHistoryIfChanged(history, finalDrag.spec);
    expect(committed).toBe(true);
    expect(pushHistoryIfChanged(history, finalDrag.spec)).toBe(false);
    expect(history.canUndo).toBe(true);

    // Color edit pushes a second snapshot
    const recolored = updateAttachmentInSpec(finalDrag.spec, target.id, { color: '#C97B63' });
    expect(recolored.warnings).toEqual([]);
    expect(pushHistoryIfChanged(history, recolored.spec)).toBe(true);

    // Undo color edit -> back to final drag UV + original color
    const afterUndoColor = history.undo();
    const afterUndoColorAtt = afterUndoColor.attachments.find((a) => a.id === target.id);
    expect(afterUndoColorAtt?.source.color).toBe(originalColor);
    expect(afterUndoColorAtt?.anchor).toEqual({
      mode: 'surface',
      surfaceId: 'tier_0',
      uv: [0.55, 0.46],
    });

    // Undo single committed drag -> directly back to original UV (skips intermediate ticks)
    const afterUndoDrag = history.undo();
    const afterUndoDragAtt = afterUndoDrag.attachments.find((a) => a.id === target.id);
    expect(afterUndoDragAtt?.anchor).toEqual({
      mode: 'surface',
      surfaceId: 'tier_0',
      uv: originalUv,
    });
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(true);

    // Redo restores drag UV and color
    expect(history.redo().attachments.find((a) => a.id === target.id)?.anchor).toEqual({
      mode: 'surface',
      surfaceId: 'tier_0',
      uv: [0.55, 0.46],
    });
    expect(history.redo().attachments.find((a) => a.id === target.id)?.source.color).toBe(
      '#C97B63',
    );
  });

  it('validates cake controls and attachment add/edit/delete patches with zero warnings', () => {
    expect(CAKE_TIER_PRESETS.map((p) => p.label)).toEqual([
      '4"',
      '6"',
      '8"',
      '6" Tall',
      '4"+6" 2-Tier',
    ]);
    expect(CAKE_PIPING_OPTIONS.map((p) => p.id)).toEqual([
      'korean_minimal',
      'vintage_lambeth',
      'drip_ribbon',
    ]);

    const cakeBase = getStudioPresets('cake')[0].spec;
    expect(matchCakeTierPresetId(cakeBase.container)).toBe('6in');

    // Switch to 2-tier, heart, frosting gradient/roughness/sheen, piping, and inscription
    const styledCake = applyCakePatch(cakeBase, {
      tierPreset: '2tier_4_6',
      shape: 'heart',
      primaryColor: '#FFF0F3',
      secondaryColor: '#F3C8D2',
      gradient: true,
      roughness: 0.55,
      sheen: 0.48,
      pipingType: 'vintage_lambeth',
      pipingColor: '#E8B4BC',
      inscription: {
        text: 'Happy 30th!',
        placement: 'side',
        fontStyle: 'serif',
        color: '#4A2C2A',
      },
    });
    expect(styledCake.warnings).toEqual([]);
    expect(styledCake.spec.container.shape).toBe('parametric_tiers');
    if (styledCake.spec.container.shape === 'parametric_tiers') {
      expect(styledCake.spec.container.tiers).toHaveLength(2);
      expect(matchCakeTierPresetId(styledCake.spec.container)).toBe('2tier_4_6');
      expect(styledCake.spec.container.tiers[0].shape).toBe('heart');
      expect(styledCake.spec.container.tiers[0].gradient).toBe(true);
      expect(styledCake.spec.container.tiers[0].roughness).toBe(0.55);
      expect(styledCake.spec.container.tiers[0].sheen).toBe(0.48);
    }
    expect(styledCake.spec.topper?.type).toBe('vintage_lambeth');
    expect(styledCake.spec.topper?.color).toBe('#E8B4BC');
    expect(styledCake.spec.surfaces.inscription?.inscription).toEqual({
      text: 'Happy 30th!',
      placement: 'side',
      fontStyle: 'serif',
      color: '#4A2C2A',
    });

    // Catalog includes all 13 cakeKit parts and drinkKit parts
    const cakeCatalog = getKitPartCatalog('cake');
    expect(cakeCatalog.map((item) => item.id)).toEqual([...CAKE_TOPPER_IDS]);
    const drinkCatalog = getKitPartCatalog('drink');
    expect(drinkCatalog.map((item) => item.id)).toEqual(Object.keys(drinkKit.parts ?? {}));

    // Add candle_number attachment, edit scale/yaw/color/text, clear text cleanly, then remove
    const added = addAttachmentToSpec(styledCake.spec, 'candle_number');
    expect(added.warnings).toEqual([]);
    expect(added.addedId).toBeTruthy();

    const edited = updateAttachmentInSpec(added.spec, added.addedId!, {
      scale: 1.35,
      yawDeg: 45,
      color: '#D4AF37',
      text: '7',
    });
    expect(edited.warnings).toEqual([]);
    const editedAtt = edited.spec.attachments.find((a) => a.id === added.addedId);
    expect(editedAtt?.transform).toEqual({ scale: 1.35, yawDeg: 45 });
    expect(editedAtt?.source.color).toBe('#D4AF37');
    expect(editedAtt?.source.text).toBe('7');

    // Empty text is omitted instead of warning
    const clearedText = updateAttachmentInSpec(edited.spec, added.addedId!, { text: '   ' });
    expect(clearedText.warnings).toEqual([]);
    expect(
      clearedText.spec.attachments.find((a) => a.id === added.addedId)?.source.text,
    ).toBeUndefined();

    // Switching from 2-tier strawberry drip down to 1-tier remaps tier_1 attachments to tier_0
    const dripBase = getStudioPresets('cake')[2].spec;
    expect(
      dripBase.attachments.some((a) => a.anchor.mode === 'surface' && a.anchor.surfaceId === 'tier_1'),
    ).toBe(true);
    const collapsed = applyCakePatch(dripBase, { tierPreset: '6in' });
    expect(collapsed.warnings).toEqual([]);
    expect(
      collapsed.spec.attachments.every(
        (a) => a.anchor.mode !== 'surface' || a.anchor.surfaceId === 'tier_0',
      ),
    ).toBe(true);

    // Delete added attachment
    const removed = removeAttachmentFromSpec(clearedText.spec, added.addedId!);
    expect(removed.warnings).toEqual([]);
    expect(removed.spec.attachments.some((a) => a.id === added.addedId)).toBe(false);

    // Add a procedural part on drinkKit using an existing slot
    const drinkBase = getStudioPresets('drink')[0].spec;
    const drinkAdded = addAttachmentToSpec(drinkBase, 'potted_plant');
    expect(drinkAdded.warnings).toEqual([]);
    expect(drinkAdded.addedId).toBeTruthy();
  });

  it('preserves trailing spaces mid-typing in cake inscription draft and resyncs on Undo/preset switch', () => {
    const cakeBase = getStudioPresets('cake')[0].spec;
    let draft = '';
    let spec = cakeBase;

    const typeStep = (nextInput: string) => {
      draft = nextInput;
      const patched = applyCakePatch(spec, {
        inscription: {
          text: nextInput,
          placement: 'top',
          fontStyle: 'handwritten',
          color: '#3A2B28',
        },
      });
      expect(patched.warnings).toEqual([]);
      spec = patched.spec;
      const specText = spec.surfaces.inscription?.inscription?.text ?? '';
      draft = resolveInscriptionDraft(draft, specText, false);
      return { draft, specText };
    };

    expect(typeStep('Happy')).toEqual({ draft: 'Happy', specText: 'Happy' });
    // Trailing space must stay in the draft even though validateSpec trims stored text to "Happy"
    expect(typeStep('Happy ')).toEqual({ draft: 'Happy ', specText: 'Happy' });
    expect(typeStep('Happy B')).toEqual({ draft: 'Happy B', specText: 'Happy B' });
    expect(typeStep('Happy Birthday')).toEqual({
      draft: 'Happy Birthday',
      specText: 'Happy Birthday',
    });

    // Undo restores earlier trimmed specText -> draft resyncs cleanly
    expect(resolveInscriptionDraft('Happy Birthday', 'Happy', false)).toBe('Happy');

    // Switching presets forces draft reset even if trimmed text matched
    expect(resolveInscriptionDraft('Happy ', 'Happy', true)).toBe('Happy');
    expect(resolveInscriptionDraft('Happy ', '', true)).toBe('');

    // Sanitizer truncation/collapse differs from draft.trim() -> draft reflects sanitized text
    expect(
      resolveInscriptionDraft(
        'One Two Three Four Five Six Seven',
        'One Two Three Four Five',
        false,
      ),
    ).toBe('One Two Three Four Five');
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
