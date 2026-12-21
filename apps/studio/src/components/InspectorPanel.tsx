import { useEffect, useMemo, useState, type ReactElement } from 'react';
import type { MoodId, PaletteSpec, SignboardSpec, TinySceneSpec, WeatherId } from '@tinyverse/schema';
import {
  STUDIO_MOODS,
  STUDIO_WEATHERS,
  formatSpecJson,
  parseAndValidateSpecJson,
  type StudioL1Patch,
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
  onMoodChange: (mood: MoodId) => void;
  onWeatherChange: (weather: WeatherId) => void;
  onWindChange: (kmh: number) => void;
  onPatchSpec: (patch: StudioL1Patch) => void;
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
  onMoodChange,
  onWeatherChange,
  onWindChange,
  onPatchSpec,
  onApplyJsonSpec,
}: InspectorPanelProps): ReactElement {
  const [draftJson, setDraftJson] = useState(() => formatSpecJson(spec));

  useEffect(() => {
    setDraftJson(formatSpecJson(spec));
  }, [spec]);

  const jsonCheck = useMemo(() => parseAndValidateSpecJson(draftJson, spec), [draftJson, spec]);
  const signboard: SignboardSpec = spec.surfaces.signboard?.textCanvas ?? {
    title: 'MINI SHOP',
    subtitle: '',
    date: '2026-12-21',
    note: '',
    rating: 5,
  };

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
                viewport to fly in and edit its palette or signboard live.
              </div>
            ) : null}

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
