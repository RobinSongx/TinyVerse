import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import type {
  AttachmentSpec,
  InscriptionSpec,
  MoodId,
  PaletteSpec,
  SignboardSpec,
  StudioLightPresetId,
  TierShape,
  TinySceneSpec,
  WeatherId,
} from '@tinyverse/schema';
import {
  CAKE_PIPING_OPTIONS,
  CAKE_SHAPE_OPTIONS,
  CAKE_TIER_PRESETS,
  INSCRIPTION_FONT_OPTIONS,
  INSCRIPTION_PLACEMENT_OPTIONS,
  STUDIO_LIGHT_PRESET_OPTIONS,
  STUDIO_MOODS,
  STUDIO_STYLES,
  STUDIO_WEATHERS,
  formatSpecJson,
  getKitPartCatalog,
  matchCakeTierPresetId,
  parseAndValidateSpecJson,
  resolveInscriptionDraft,
  type AttachmentEditPatch,
  type CakePatch,
  type CakePipingId,
  type StudioL1Patch,
  type StudioRenderStyleId,
} from '../studioModel';

export type InspectorTab = 'visual' | 'json';

export interface InspectorPanelProps {
  tab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  spec: TinySceneSpec;
  mood: MoodId;
  weather: WeatherId;
  windSpeedKmh: number;
  inStreetOverview: boolean;
  warnings: string[];
  selectedAttachmentId: string | null;
  onMoodChange: (mood: MoodId) => void;
  onWeatherChange: (weather: WeatherId) => void;
  onWindChange: (kmh: number) => void;
  onStyleChange: (style: StudioRenderStyleId) => void;
  onStudioLightPresetChange: (preset: StudioLightPresetId) => void;
  onPatchSpec: (patch: StudioL1Patch) => void;
  onPatchCake: (patch: CakePatch) => void;
  onSelectAttachment: (id: string | null) => void;
  onAddAttachment: (partId: string) => void;
  onUpdateAttachment: (id: string, patch: AttachmentEditPatch) => void;
  onRemoveAttachment: (id: string) => void;
  onApplyJsonSpec: (spec: TinySceneSpec, warnings: string[]) => void;
}

function toPickerHex(value: string): string {
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return '#ffffff';
}

function getAttachmentLabel(att: AttachmentSpec): string {
  if (att.source.partId) {
    const readable = att.source.partId
      .split(/[-_]+/)
      .filter(Boolean)
      .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
      .join(' ');
    return att.source.text ? `${readable} "${att.source.text}"` : readable;
  }
  return att.id;
}

interface ColorSwatchProps {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (hex: string) => void;
}

function ColorSwatch({ label, value, disabled, onChange }: ColorSwatchProps): ReactElement {
  return (
    <label className="color-field">
      <input
        type="color"
        aria-label={label}
        value={toPickerHex(value)}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className="color-field-meta">
        <span className="color-field-name">{label}</span>
        <span className="color-field-hex">{value.toUpperCase()}</span>
      </span>
    </label>
  );
}

export function InspectorPanel({
  tab,
  onTabChange,
  spec,
  mood,
  weather,
  windSpeedKmh,
  inStreetOverview,
  warnings,
  selectedAttachmentId,
  onMoodChange,
  onWeatherChange,
  onWindChange,
  onStyleChange,
  onStudioLightPresetChange,
  onPatchSpec,
  onPatchCake,
  onSelectAttachment,
  onAddAttachment,
  onUpdateAttachment,
  onRemoveAttachment,
  onApplyJsonSpec,
}: InspectorPanelProps): ReactElement {
  const [draftJson, setDraftJson] = useState(() => formatSpecJson(spec));
  const partCatalog = useMemo(() => getKitPartCatalog(spec.kit), [spec.kit]);
  const [addPartId, setAddPartId] = useState<string>(() => partCatalog[0]?.id ?? '');

  useEffect(() => {
    setDraftJson(formatSpecJson(spec));
  }, [spec]);

  useEffect(() => {
    if (partCatalog.length === 0) {
      setAddPartId('');
    } else if (!partCatalog.some((p) => p.id === addPartId)) {
      setAddPartId(partCatalog[0].id);
    }
  }, [partCatalog, addPartId]);

  const jsonCheck = useMemo(() => parseAndValidateSpecJson(draftJson, spec), [draftJson, spec]);
  const signboard: SignboardSpec = spec.surfaces.signboard?.textCanvas ?? {
    title: 'MINI SHOP',
    subtitle: '',
    date: '2026-12-21',
    note: '',
    rating: 5,
  };

  const isCake = spec.container.shape === 'parametric_tiers';
  const activeTierPreset = isCake ? matchCakeTierPresetId(spec.container) : null;
  const primaryTier =
    spec.container.shape === 'parametric_tiers' ? spec.container.tiers[0] : undefined;
  const cakeShape: TierShape = primaryTier?.shape ?? 'round';
  const frostingPrimary = primaryTier?.color ?? spec.palette.primary;
  const frostingSecondary = primaryTier?.secondaryColor ?? spec.palette.secondary;
  const frostingGradient = Boolean(primaryTier?.gradient);
  const frostingRoughness = primaryTier?.roughness ?? 0.76;
  const frostingSheen = primaryTier?.sheen ?? 0.35;
  const activePiping = (spec.topper?.type ?? 'korean_minimal') as CakePipingId;
  const pipingColor = spec.topper?.color ?? spec.palette.accent;
  const inscription: InscriptionSpec = spec.surfaces.inscription?.inscription ?? {
    text: '',
    placement: 'top',
    color: '#3A2B28',
    fontStyle: 'handwritten',
  };
  const inscriptionSpecText = inscription.text;
  const [inscriptionDraft, setInscriptionDraft] = useState(inscriptionSpecText);
  const prevSpecIdRef = useRef(spec.id);

  useEffect(() => {
    const specChanged = prevSpecIdRef.current !== spec.id;
    prevSpecIdRef.current = spec.id;
    setInscriptionDraft((current) =>
      resolveInscriptionDraft(current, inscriptionSpecText, specChanged),
    );
  }, [spec.id, inscriptionSpecText]);

  const activeStudioPreset =
    (spec.environment.studioLightPreset as StudioLightPresetId | undefined) ?? 'patisserie_warm';
  const selectedAttachment = selectedAttachmentId
    ? spec.attachments.find((a) => a.id === selectedAttachmentId) ?? null
    : null;

  const updatePalette = (partial: Partial<PaletteSpec>) => {
    onPatchSpec({ palette: partial });
  };

  const updateSignboard = (partial: Partial<SignboardSpec>) => {
    onPatchSpec({ signboard: partial });
  };

  return (
    <aside className="inspector" aria-label="Scene Inspector">
      <div className="inspector-header">
        <span className="control-label">Inspector</span>
        <div className="segmented" role="tablist" aria-label="Inspector Tabs">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'visual'}
            className={tab === 'visual' ? 'active' : ''}
            onClick={() => onTabChange('visual')}
          >
            Visual
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'json'}
            className={tab === 'json' ? 'active' : ''}
            onClick={() => onTabChange('json')}
          >
            JSON Spec
          </button>
        </div>
      </div>

      <div className="inspector-body">
        {tab === 'visual' ? (
          <>
            <section className="control-group">
              <div className="control-label-row">
                <span className="control-label">Render Style</span>
                <span className="control-value">{spec.style === 'studio' ? 'PBR' : 'Toon'}</span>
              </div>
              <div className="pill-grid cols-2" role="group" aria-label="Render Style Toggle">
                {STUDIO_STYLES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={inStreetOverview}
                    className={`pill-btn ${spec.style === item.id ? 'active' : ''}`}
                    onClick={() => onStyleChange(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              {spec.style === 'studio' ? (
                <div className="text-field">
                  <label htmlFor="studio-light-preset">Studio Lighting</label>
                  <select
                    id="studio-light-preset"
                    disabled={inStreetOverview}
                    value={activeStudioPreset}
                    onChange={(e) =>
                      onStudioLightPresetChange(e.target.value as StudioLightPresetId)
                    }
                  >
                    {STUDIO_LIGHT_PRESET_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </section>

            <section className="control-group">
              <div className="control-label-row">
                <span className="control-label">Mood</span>
              </div>
              <div className="pill-grid">
                {STUDIO_MOODS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`pill-btn ${mood === item.id ? 'active' : ''}`}
                    onClick={() => onMoodChange(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </section>

            <section className="control-group">
              <div className="control-label-row">
                <span className="control-label">Weather</span>
              </div>
              <div className="pill-grid cols-4">
                {STUDIO_WEATHERS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`pill-btn ${weather === item.id ? 'active' : ''}`}
                    onClick={() => onWeatherChange(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </section>

            <section className="control-group">
              <div className="control-label-row">
                <label className="control-label" htmlFor="wind-slider">
                  Wind
                </label>
                <span className="control-value">{windSpeedKmh} km/h</span>
              </div>
              <input
                id="wind-slider"
                type="range"
                className="range-input"
                min={0}
                max={60}
                step={1}
                value={windSpeedKmh}
                onChange={(e) => onWindChange(Number(e.target.value))}
              />
            </section>

            {inStreetOverview ? (
              <div className="notice-box">
                Atmosphere controls apply to the whole street island. Click any plot in the 3D
                viewport to fly in and edit its style, palette, attachments, or signboard live.
              </div>
            ) : null}

            {isCake ? (
              <>
                <section className="control-group">
                  <div className="control-label-row">
                    <span className="control-label">Tier Layout</span>
                    <span className="control-value">
                      {spec.container.shape === 'parametric_tiers'
                        ? `${spec.container.tiers.length}T`
                        : ''}
                    </span>
                  </div>
                  <div className="pill-grid cols-3">
                    {CAKE_TIER_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        disabled={inStreetOverview}
                        className={`pill-btn ${activeTierPreset === preset.id ? 'active' : ''}`}
                        onClick={() => onPatchCake({ tierPreset: preset.id })}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </section>

                <section className="control-group">
                  <div className="control-label-row">
                    <span className="control-label">Cake Shape</span>
                  </div>
                  <div className="pill-grid">
                    {CAKE_SHAPE_OPTIONS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        disabled={inStreetOverview}
                        className={`pill-btn ${cakeShape === item.id ? 'active' : ''}`}
                        onClick={() => onPatchCake({ shape: item.id })}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </section>

                <section className="control-group">
                  <div className="control-label-row">
                    <span className="control-label">Frosting</span>
                    <label className="inline-toggle">
                      <input
                        type="checkbox"
                        disabled={inStreetOverview}
                        checked={frostingGradient}
                        onChange={(e) => onPatchCake({ gradient: e.target.checked })}
                      />
                      <span>Gradient</span>
                    </label>
                  </div>
                  <div className="palette-grid">
                    <ColorSwatch
                      label="Primary"
                      value={frostingPrimary}
                      disabled={inStreetOverview}
                      onChange={(hex) => onPatchCake({ primaryColor: hex })}
                    />
                    <ColorSwatch
                      label="Secondary"
                      value={frostingSecondary}
                      disabled={inStreetOverview}
                      onChange={(hex) => onPatchCake({ secondaryColor: hex })}
                    />
                  </div>
                  <div className="slider-field">
                    <div className="control-label-row">
                      <label htmlFor="frosting-roughness">Roughness</label>
                      <span className="control-value">{frostingRoughness.toFixed(2)}</span>
                    </div>
                    <input
                      id="frosting-roughness"
                      type="range"
                      className="range-input"
                      min={0}
                      max={1}
                      step={0.02}
                      disabled={inStreetOverview}
                      value={frostingRoughness}
                      onChange={(e) => onPatchCake({ roughness: Number(e.target.value) })}
                    />
                  </div>
                  <div className="slider-field">
                    <div className="control-label-row">
                      <label htmlFor="frosting-sheen">Sheen</label>
                      <span className="control-value">{frostingSheen.toFixed(2)}</span>
                    </div>
                    <input
                      id="frosting-sheen"
                      type="range"
                      className="range-input"
                      min={0}
                      max={1}
                      step={0.02}
                      disabled={inStreetOverview}
                      value={frostingSheen}
                      onChange={(e) => onPatchCake({ sheen: Number(e.target.value) })}
                    />
                  </div>
                </section>

                <section className="control-group">
                  <div className="control-label-row">
                    <span className="control-label">Piping</span>
                  </div>
                  <div className="pill-grid">
                    {CAKE_PIPING_OPTIONS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        disabled={inStreetOverview}
                        className={`pill-btn ${activePiping === item.id ? 'active' : ''}`}
                        onClick={() => onPatchCake({ pipingType: item.id })}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  <ColorSwatch
                    label="Piping Accent"
                    value={pipingColor}
                    disabled={inStreetOverview}
                    onChange={(hex) => onPatchCake({ pipingColor: hex })}
                  />
                </section>

                <section className="control-group">
                  <div className="control-label-row">
                    <span className="control-label">Inscription</span>
                  </div>
                  <div className="text-field">
                    <label htmlFor="inscription-text">Text</label>
                    <input
                      id="inscription-text"
                      type="text"
                      maxLength={24}
                      placeholder="Happy Birthday"
                      disabled={inStreetOverview}
                      value={inscriptionDraft}
                      onChange={(e) => {
                        const nextValue = e.target.value;
                        setInscriptionDraft(nextValue);
                        onPatchCake({
                          inscription: { ...inscription, text: nextValue },
                        });
                      }}
                      onBlur={() => setInscriptionDraft(inscriptionSpecText)}
                    />
                  </div>
                  <div className="pill-grid cols-2">
                    {INSCRIPTION_PLACEMENT_OPTIONS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        disabled={inStreetOverview}
                        className={`pill-btn ${inscription.placement === item.id ? 'active' : ''}`}
                        onClick={() =>
                          onPatchCake({
                            inscription: { ...inscription, placement: item.id },
                          })
                        }
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  <div className="pill-grid">
                    {INSCRIPTION_FONT_OPTIONS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        disabled={inStreetOverview}
                        className={`pill-btn ${inscription.fontStyle === item.id ? 'active' : ''}`}
                        onClick={() =>
                          onPatchCake({
                            inscription: { ...inscription, fontStyle: item.id },
                          })
                        }
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  <ColorSwatch
                    label="Ink Color"
                    value={inscription.color}
                    disabled={inStreetOverview}
                    onChange={(hex) =>
                      onPatchCake({
                        inscription: { ...inscription, color: hex },
                      })
                    }
                  />
                </section>
              </>
            ) : (
              <>
                <section className="control-group">
                  <div className="control-label-row">
                    <span className="control-label">Palette</span>
                    <span className="control-value">{spec.container.shape}</span>
                  </div>
                  <div className="palette-grid">
                    <ColorSwatch
                      label="Primary"
                      value={spec.palette.primary}
                      disabled={inStreetOverview}
                      onChange={(hex) => updatePalette({ primary: hex })}
                    />
                    <ColorSwatch
                      label="Secondary"
                      value={spec.palette.secondary}
                      disabled={inStreetOverview}
                      onChange={(hex) => updatePalette({ secondary: hex })}
                    />
                    <ColorSwatch
                      label="Accent"
                      value={spec.palette.accent}
                      disabled={inStreetOverview}
                      onChange={(hex) => updatePalette({ accent: hex })}
                    />
                    <ColorSwatch
                      label="Ink"
                      value={spec.palette.ink}
                      disabled={inStreetOverview}
                      onChange={(hex) => updatePalette({ ink: hex })}
                    />
                    <ColorSwatch
                      label="Awning A"
                      value={spec.palette.awning[0]}
                      disabled={inStreetOverview}
                      onChange={(hex) => updatePalette({ awning: [hex, spec.palette.awning[1]] })}
                    />
                    <ColorSwatch
                      label="Awning B"
                      value={spec.palette.awning[1]}
                      disabled={inStreetOverview}
                      onChange={(hex) => updatePalette({ awning: [spec.palette.awning[0], hex] })}
                    />
                  </div>
                </section>

                <section className="control-group">
                  <div className="control-label-row">
                    <span className="control-label">Signboard</span>
                  </div>
                  <div className="text-field">
                    <label htmlFor="signboard-title">Title</label>
                    <input
                      id="signboard-title"
                      type="text"
                      maxLength={32}
                      disabled={inStreetOverview}
                      value={signboard.title}
                      onChange={(e) => updateSignboard({ title: e.target.value })}
                    />
                  </div>
                  <div className="text-field">
                    <label htmlFor="signboard-subtitle">Subtitle</label>
                    <input
                      id="signboard-subtitle"
                      type="text"
                      maxLength={40}
                      disabled={inStreetOverview}
                      value={signboard.subtitle}
                      onChange={(e) => updateSignboard({ subtitle: e.target.value })}
                    />
                  </div>
                  <div className="field-row-2">
                    <div className="text-field">
                      <label htmlFor="signboard-badge">Badge</label>
                      <input
                        id="signboard-badge"
                        type="text"
                        maxLength={12}
                        disabled={inStreetOverview}
                        value={signboard.badge ?? ''}
                        onChange={(e) => updateSignboard({ badge: e.target.value })}
                      />
                    </div>
                    <div className="text-field">
                      <label htmlFor="signboard-rating">Rating</label>
                      <select
                        id="signboard-rating"
                        disabled={inStreetOverview}
                        value={signboard.rating}
                        onChange={(e) =>
                          updateSignboard({ rating: Number(e.target.value) as 1 | 2 | 3 | 4 | 5 })
                        }
                      >
                        {[5, 4, 3, 2, 1].map((n) => (
                          <option key={n} value={n}>
                            {'★'.repeat(n)} ({n})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="text-field">
                    <label htmlFor="signboard-note">Note</label>
                    <textarea
                      id="signboard-note"
                      maxLength={120}
                      disabled={inStreetOverview}
                      value={signboard.note}
                      onChange={(e) => updateSignboard({ note: e.target.value })}
                    />
                  </div>
                </section>
              </>
            )}

            <section className="control-group">
              <div className="control-label-row">
                <span className="control-label">Attachments</span>
                <span className="control-value">{spec.attachments.length}</span>
              </div>

              {partCatalog.length > 0 ? (
                <div className="add-part-row">
                  <select
                    aria-label="Add Part Selector"
                    disabled={inStreetOverview}
                    value={addPartId}
                    onChange={(e) => setAddPartId(e.target.value)}
                  >
                    {partCatalog.map((part) => (
                      <option key={part.id} value={part.id}>
                        {part.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={inStreetOverview || !addPartId}
                    onClick={() => addPartId && onAddAttachment(addPartId)}
                  >
                    + Add
                  </button>
                </div>
              ) : (
                <div className="notice-box">
                  The <code>{spec.kit}</code> kit has no procedural part catalog.
                </div>
              )}

              {spec.attachments.length > 0 ? (
                <div className="attachment-list" role="listbox" aria-label="Scene Attachments">
                  {spec.attachments.map((att) => {
                    const isSelected = att.id === selectedAttachmentId;
                    return (
                      <button
                        key={att.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={inStreetOverview}
                        className={`attachment-item ${isSelected ? 'active' : ''}`}
                        onClick={() => onSelectAttachment(isSelected ? null : att.id)}
                      >
                        <span className="attachment-item-name">{getAttachmentLabel(att)}</span>
                        <span className="attachment-item-meta">
                          {att.anchor.mode === 'surface' ? att.anchor.surfaceId : att.anchor.slotId}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="notice-box">No attachments mounted on this scene yet.</div>
              )}

              {selectedAttachment && !inStreetOverview ? (
                <div className="attachment-editor">
                  <div className="control-label-row">
                    <span className="control-label">Selected</span>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => onRemoveAttachment(selectedAttachment.id)}
                    >
                      Delete
                    </button>
                  </div>
                  <div className="slider-field">
                    <div className="control-label-row">
                      <label htmlFor="att-scale">Scale</label>
                      <span className="control-value">
                        {(selectedAttachment.transform?.scale ?? 1).toFixed(2)}×
                      </span>
                    </div>
                    <input
                      id="att-scale"
                      type="range"
                      className="range-input"
                      min={0.2}
                      max={2.5}
                      step={0.05}
                      value={selectedAttachment.transform?.scale ?? 1}
                      onChange={(e) =>
                        onUpdateAttachment(selectedAttachment.id, { scale: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div className="slider-field">
                    <div className="control-label-row">
                      <label htmlFor="att-yaw">Rotate (Yaw)</label>
                      <span className="control-value">
                        {Math.round(selectedAttachment.transform?.yawDeg ?? 0)}°
                      </span>
                    </div>
                    <input
                      id="att-yaw"
                      type="range"
                      className="range-input"
                      min={-180}
                      max={180}
                      step={1}
                      value={selectedAttachment.transform?.yawDeg ?? 0}
                      onChange={(e) =>
                        onUpdateAttachment(selectedAttachment.id, {
                          yawDeg: Number(e.target.value),
                        })
                      }
                    />
                  </div>
                  <ColorSwatch
                    label="Part Color"
                    value={selectedAttachment.source.color ?? '#DFBC70'}
                    onChange={(hex) =>
                      onUpdateAttachment(selectedAttachment.id, { color: hex })
                    }
                  />
                  {selectedAttachment.source.partId === 'candle_number' ? (
                    <div className="text-field">
                      <label htmlFor="att-text">Candle Number</label>
                      <input
                        id="att-text"
                        type="text"
                        maxLength={4}
                        placeholder="1"
                        value={selectedAttachment.source.text ?? ''}
                        onChange={(e) =>
                          onUpdateAttachment(selectedAttachment.id, { text: e.target.value })
                        }
                      />
                    </div>
                  ) : null}
                  {selectedAttachment.anchor.mode === 'surface' ? (
                    <p className="field-hint">
                      Drag directly on the surface in the 3D viewport to reposition.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </section>

            {warnings.length > 0 ? (
              <div className="notice-box warning" role="status">
                <strong>Validation warnings</strong>
                <ul>
                  {warnings.slice(0, 6).map((w, i) => (
                    <li key={`${w}-${i}`}>{w}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <div className="notice-box">
              Edit the live <code>TinySceneSpec</code> JSON below. Validation runs via{' '}
              <code>validateSpec()</code> as you type without crashing the viewport.
            </div>
            <textarea
              className="json-editor"
              aria-label="TinySceneSpec JSON Editor"
              spellCheck={false}
              value={draftJson}
              onChange={(e) => setDraftJson(e.target.value)}
            />
            {!jsonCheck.ok && jsonCheck.error ? (
              <div className="notice-box error" role="alert">
                <strong>Malformed JSON:</strong> {jsonCheck.error}
              </div>
            ) : null}
            {jsonCheck.ok && jsonCheck.warnings.length > 0 ? (
              <div className="notice-box warning" role="status">
                <strong>Sanitization warnings ({jsonCheck.warnings.length}):</strong>
                <ul>
                  {jsonCheck.warnings.slice(0, 6).map((w, i) => (
                    <li key={`${w}-${i}`}>{w}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div className="json-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={!jsonCheck.ok || !jsonCheck.spec}
                onClick={() => {
                  if (jsonCheck.ok && jsonCheck.spec) {
                    onApplyJsonSpec(jsonCheck.spec, jsonCheck.warnings);
                  }
                }}
              >
                Apply JSON
              </button>
              <button
                type="button"
                className="btn"
                disabled={!jsonCheck.ok || !jsonCheck.spec}
                onClick={() => {
                  if (jsonCheck.ok && jsonCheck.spec) {
                    setDraftJson(formatSpecJson(jsonCheck.spec));
                  }
                }}
              >
                Format
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => setDraftJson(formatSpecJson(spec))}
              >
                Reset
              </button>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
