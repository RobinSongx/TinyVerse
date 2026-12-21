import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { TinyVerseCanvas } from '@tinyverse/elements/react';
import type { TinyVerseEngine } from '@tinyverse/engine';
import { createStreetAddon } from '@tinyverse/engine/addons/street';
import type { BackendKind, MoodId, TinySceneSpec, WeatherId } from '@tinyverse/schema';
import { ExportModal } from './components/ExportModal';
import { InspectorPanel, type InspectorTab } from './components/InspectorPanel';
import {
  STUDIO_KIT_LIST,
  applyL1Patch,
  buildStreetGridSpecs,
  getPresetByKey,
  getStudioPresets,
  type StudioKitId,
  type StudioL1Patch,
  type StudioViewMode,
} from './studioModel';

const INITIAL_PRESETS = getStudioPresets('drink');
const DEFAULT_PRESET = INITIAL_PRESETS[0];

export function App(): ReactElement {
  const streetAddon = useMemo(() => createStreetAddon(), []);
  const streetSpecs = useMemo(() => buildStreetGridSpecs(), []);
  const kitList = useMemo(() => [...STUDIO_KIT_LIST], []);
  const addonList = useMemo(() => [streetAddon], [streetAddon]);

  const [engine, setEngine] = useState<TinyVerseEngine | null>(null);
  const [backend, setBackend] = useState<BackendKind | null>(null);
  const [viewMode, setViewMode] = useState<StudioViewMode>('drink');
  const [selectedPresetKey, setSelectedPresetKey] = useState<string>(DEFAULT_PRESET.key);
  const [activeSpec, setActiveSpec] = useState<TinySceneSpec>(DEFAULT_PRESET.spec);
  const [inStreetCloseup, setInStreetCloseup] = useState(false);

  const [mood, setMood] = useState<MoodId>(DEFAULT_PRESET.spec.environment.mood);
  const [weather, setWeather] = useState<WeatherId>(
    DEFAULT_PRESET.spec.environment.weather ?? 'clear',
  );
  const [windSpeedKmh, setWindSpeedKmh] = useState<number>(
    DEFAULT_PRESET.spec.environment.windSpeedKmh ?? 0,
  );

  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('visual');
  const [exportOpen, setExportOpen] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{ title: string; x: number; y: number } | null>(null);
  const [telemetry, setTelemetry] = useState<{ fps: number; drawCalls: number }>({
    fps: 0,
    drawCalls: 0,
  });

  const viewModeRef = useRef(viewMode);
  const inStreetCloseupRef = useRef(inStreetCloseup);
  const engineRef = useRef<TinyVerseEngine | null>(null);
  const activeSpecRef = useRef(activeSpec);
  const moodRef = useRef(mood);

  viewModeRef.current = viewMode;
  inStreetCloseupRef.current = inStreetCloseup;
  engineRef.current = engine;
  activeSpecRef.current = activeSpec;
  moodRef.current = mood;

  const visiblePresets = useMemo(
    () => (viewMode === 'street' ? [] : getStudioPresets(viewMode)),
    [viewMode],
  );

  const inStreetOverview = viewMode === 'street' && !inStreetCloseup;

  const handleEngineReady = useCallback((instance: TinyVerseEngine, resolved: BackendKind) => {
    engineRef.current = instance;
    setEngine(instance);
    setBackend(resolved);
    setErrorMessage(null);
    void instance.loadSpec(activeSpecRef.current).catch((err) => {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to load initial scene.');
    });
  }, []);

  const handleEngineError = useCallback((err: unknown) => {
    setErrorMessage(err instanceof Error ? err.message : String(err));
  }, []);

  useEffect(() => {
    if (!engine) return;
    const unsubs = [
      engine.on('hoverScene', (info) => {
        if (!info) {
          setHoverInfo(null);
          return;
        }
        setHoverInfo({ title: info.title, x: info.x, y: info.y });
      }),
      engine.on('hoverMove', ({ x, y }) => {
        setHoverInfo((prev) => (prev ? { ...prev, x, y } : null));
      }),
      engine.on('clickScene', (specId) => {
        if (viewModeRef.current !== 'street' || inStreetCloseupRef.current) return;
        const matched = streetSpecs.find((s) => s.id === specId);
        if (!matched) return;
        // Preserve the live street mood while syncing the clicked plot's weather and wind.
        const synced = applyL1Patch(matched, { mood: moodRef.current }).spec;
        setActiveSpec(synced);
        setWeather(synced.environment.weather ?? 'clear');
        setWindSpeedKmh(synced.environment.windSpeedKmh ?? 0);
        setInStreetCloseup(true);
        setHoverInfo(null);
        void streetAddon.flyToSpecFromGrid(matched).catch((err) => {
          setErrorMessage(err instanceof Error ? err.message : 'Failed to fly into plot.');
        });
      }),
      engine.on('selectSurface', ({ surfaceId }) => {
        if (surfaceId === 'signboard') {
          setInspectorTab('visual');
        }
      }),
      engine.on('warning', (msg) => {
        setWarnings((prev) => (prev.includes(msg) ? prev : [...prev.slice(-7), msg]));
      }),
      engine.on('contextLost', (reason) => {
        setErrorMessage(`Graphics context lost: ${reason}`);
      }),
    ];
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [engine, streetAddon, streetSpecs]);

  // Lightweight FPS + draw-call sampling loop (updates UI at ~2 Hz).
  useEffect(() => {
    if (!engine) return;
    let raf = 0;
    let frames = 0;
    let lastSample = performance.now();

    const tick = (now: number) => {
      frames += 1;
      const elapsed = now - lastSample;
      if (elapsed >= 500) {
        const fps = Math.round((frames * 1000) / elapsed);
        const drawCalls = engine.getStats().drawCalls;
        setTelemetry({ fps, drawCalls });
        frames = 0;
        lastSample = now;
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [engine]);

  const loadSinglePreset = useCallback(
    async (presetKey: string) => {
      const entry = getPresetByKey(presetKey);
      if (!entry) return;
      setSelectedPresetKey(entry.key);
      setActiveSpec(entry.spec);
      setMood(entry.spec.environment.mood);
      setWeather(entry.spec.environment.weather ?? 'clear');
      setWindSpeedKmh(entry.spec.environment.windSpeedKmh ?? 0);
      setWarnings([]);
      setErrorMessage(null);
      setHoverInfo(null);
      setInStreetCloseup(false);

      const inst = engineRef.current;
      if (!inst) return;
      try {
        await inst.loadSpec(entry.spec);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to load preset.');
      }
    },
    [],
  );

  const handleModeSwitch = useCallback(
    (nextMode: StudioViewMode) => {
      setViewMode(nextMode);
      setHoverInfo(null);
      setErrorMessage(null);
      setWarnings([]);
      setInStreetCloseup(false);

      if (nextMode === 'street') {
        const inst = engineRef.current;
        if (!inst) return;
        void streetAddon.setGridSpecs(streetSpecs, { autoOrbit: true }).catch((err) => {
          setErrorMessage(err instanceof Error ? err.message : 'Failed to build street grid.');
        });
        return;
      }

      const presets = getStudioPresets(nextMode as StudioKitId);
      const first = presets[0];
      if (first) {
        void loadSinglePreset(first.key);
      }
    },
    [loadSinglePreset, streetAddon, streetSpecs],
  );

  const handleBackToStreet = useCallback(() => {
    setHoverInfo(null);
    setInStreetCloseup(false);
    void streetAddon.flyBackToStreet({ autoOrbit: true }).catch((err) => {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to return to street view.');
    });
  }, [streetAddon]);

  const handleMoodChange = useCallback(
    (nextMood: MoodId) => {
      setMood(nextMood);
      if (!inStreetOverview) {
        setActiveSpec((prev) => applyL1Patch(prev, { mood: nextMood }).spec);
      }
    },
    [inStreetOverview],
  );

  const handleWeatherChange = useCallback(
    (nextWeather: WeatherId) => {
      setWeather(nextWeather);
      if (!inStreetOverview) {
        setActiveSpec((prev) => applyL1Patch(prev, { weather: nextWeather }).spec);
      }
    },
    [inStreetOverview],
  );

  const handleWindChange = useCallback(
    (nextWind: number) => {
      setWindSpeedKmh(nextWind);
      if (!inStreetOverview) {
        setActiveSpec((prev) => applyL1Patch(prev, { windSpeedKmh: nextWind }).spec);
      }
    },
    [inStreetOverview],
  );

  const handlePatchSpec = useCallback(
    (patch: StudioL1Patch) => {
      if (inStreetOverview) return;
      const result = applyL1Patch(activeSpecRef.current, patch);
      setWarnings(result.warnings);
      setActiveSpec(result.spec);

      const inst = engineRef.current;
      if (!inst) return;

      if (patch.signboard && !patch.palette && result.spec.surfaces.signboard?.textCanvas) {
        inst.updateSurfaceText(
          'signboard',
          result.spec.surfaces.signboard.textCanvas,
          result.spec.id,
        );
        return;
      }

      void inst.updateSpec(result.spec).catch((err) => {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to apply live spec patch.');
      });
    },
    [inStreetOverview],
  );

  const handleApplyJsonSpec = useCallback(
    (nextSpec: TinySceneSpec, nextWarnings: string[]) => {
      setWarnings(nextWarnings);
      setErrorMessage(null);
      setActiveSpec(nextSpec);
      setMood(nextSpec.environment.mood);
      setWeather(nextSpec.environment.weather ?? 'clear');
      setWindSpeedKmh(nextSpec.environment.windSpeedKmh ?? 0);

      const inst = engineRef.current;
      if (!inst) return;

      if (inStreetOverview) {
        setViewMode(nextSpec.kit === 'box' ? 'box' : 'drink');
        setInStreetCloseup(false);
        void inst.loadSpec(nextSpec).catch((err) => {
          setErrorMessage(err instanceof Error ? err.message : 'Failed to load JSON spec.');
        });
        return;
      }

      void inst.updateSpec(nextSpec).catch((err) => {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to apply JSON spec.');
      });
    },
    [inStreetOverview],
  );

  const backendBadgeClass =
    backend === 'webgpu'
      ? 'stat-chip backend-webgpu'
      : backend === 'webgl2'
        ? 'stat-chip backend-webgl2'
        : 'stat-chip';

  return (
    <div className="studio-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-dot" aria-hidden="true" />
          <span className="brand-name">TinyVerse Studio</span>
          <span className="brand-tag">MIT</span>
        </div>

        <div className="segmented" role="group" aria-label="Kit Switcher">
          <button
            type="button"
            className={viewMode === 'drink' ? 'active' : ''}
            onClick={() => handleModeSwitch('drink')}
          >
            Drink
          </button>
          <button
            type="button"
            className={viewMode === 'box' ? 'active' : ''}
            onClick={() => handleModeSwitch('box')}
          >
            Box
          </button>
          <button
            type="button"
            className={viewMode === 'street' ? 'active' : ''}
            onClick={() => handleModeSwitch('street')}
          >
            Street Grid
          </button>
        </div>

        <select
          className="preset-select"
          aria-label="Preset Selector"
          disabled={viewMode === 'street'}
          value={viewMode === 'street' ? '__street__' : selectedPresetKey}
          onChange={(e) => void loadSinglePreset(e.target.value)}
        >
          {viewMode === 'street' ? (
            <option value="__street__">All {streetSpecs.length} Plots (Drink + Box)</option>
          ) : (
            visiblePresets.map((entry) => (
              <option key={entry.key} value={entry.key}>
                {entry.label}
              </option>
            ))
          )}
        </select>

        <div className="topbar-spacer" />

        <div className="telemetry-strip" aria-label="Renderer Stats">
          <span className={backendBadgeClass}>
            {backend === 'webgpu' ? 'WebGPU' : backend === 'webgl2' ? 'WebGL2' : 'Booting…'}
          </span>
          <span className="stat-chip">
            <strong>{telemetry.fps}</strong> FPS
          </span>
          <span className="stat-chip">
            <strong>{telemetry.drawCalls}</strong> Draws
          </span>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          disabled={!engine}
          onClick={() => setExportOpen(true)}
        >
          Export
        </button>
      </header>

      <main className="workspace">
        <section className="viewport-pane" aria-label="3D Viewport">
          <TinyVerseCanvas
            className="viewport-canvas"
            aria-label="TinyVerse interactive 3D diorama viewport"
            kits={kitList}
            addons={addonList}
            mood={mood}
            weather={weather}
            windSpeedKmh={windSpeedKmh}
            onReady={handleEngineReady}
            onError={handleEngineError}
          />

          <div className="viewport-top-overlay">
            {inStreetCloseup ? (
              <button
                type="button"
                className="btn"
                onClick={handleBackToStreet}
              >
                ← Back to Street
              </button>
            ) : inStreetOverview ? (
              <span className="floating-pill">
                3×3 Street Grid · Click any plot to fly in
              </span>
            ) : (
              <span className="floating-pill muted">
                {activeSpec.kit} kit · {activeSpec.container.shape}
              </span>
            )}
          </div>

          <div className="viewport-bottom-hint">
            <span className="floating-pill muted">
              Drag to orbit · Scroll / pinch to zoom · Click signboard or mascot
            </span>
          </div>

          {hoverInfo && inStreetOverview ? (
            <div
              className="hover-tooltip"
              style={{ left: hoverInfo.x, top: hoverInfo.y }}
            >
              {hoverInfo.title}
            </div>
          ) : null}

          {errorMessage ? (
            <div className="error-banner" role="alert">
              {errorMessage}
            </div>
          ) : null}
        </section>

        <InspectorPanel
          tab={inspectorTab}
          onTabChange={setInspectorTab}
          spec={activeSpec}
          mood={mood}
          weather={weather}
          windSpeedKmh={windSpeedKmh}
          inStreetOverview={inStreetOverview}
          warnings={warnings}
          onMoodChange={handleMoodChange}
          onWeatherChange={handleWeatherChange}
          onWindChange={handleWindChange}
          onPatchSpec={handlePatchSpec}
          onApplyJsonSpec={handleApplyJsonSpec}
        />
      </main>

      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        engine={engine}
        activeKit={activeSpec.kit}
        specId={activeSpec.id}
        mood={mood}
        weather={weather}
        defaultEmbedMode={inStreetOverview ? 'street' : 'viewer'}
      />
    </div>
  );
}
