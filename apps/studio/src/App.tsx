import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { TinyVerseCanvas } from '@tinyverse/elements/react';
import type { TinyVerseEngine } from '@tinyverse/engine';
import { createEditorAddon } from '@tinyverse/engine/addons/editor';
import { createStreetAddon } from '@tinyverse/engine/addons/street';
import { createStudioStyle } from '@tinyverse/engine/styles/studio';
import { createToonStyle } from '@tinyverse/engine/styles/toon';
import {
  createHistoryStack,
  type BackendKind,
  type CameraPresetId,
  type HistoryStack,
  type MoodId,
  type StudioLightPresetId,
  type TinySceneSpec,
  type WeatherId,
} from '@tinyverse/schema';
import { ExportModal } from './components/ExportModal';
import { InspectorPanel, type InspectorTab } from './components/InspectorPanel';
import {
  CAMERA_PRESET_OPTIONS,
  STUDIO_KIT_LIST,
  addAttachmentToSpec,
  applyCakePatch,
  applyDragToAttachment,
  applyL1Patch,
  applyStylePatch,
  buildStreetGridSpecs,
  commitStudioPatch,
  dispatchEngineReady,
  getPresetByKey,
  getStudioPresets,
  isStreetOverviewMode,
  pushHistoryIfChanged,
  removeAttachmentFromSpec,
  returnToStreetOverview,
  updateAttachmentInSpec,
  type AttachmentEditPatch,
  type CakePatch,
  type StudioKitId,
  type StudioL1Patch,
  type StudioMutableState,
  type StudioRenderStyleId,
  type StudioViewMode,
} from './studioModel';

const INITIAL_PRESETS = getStudioPresets('drink');
const DEFAULT_PRESET = INITIAL_PRESETS[0];
const HISTORY_LIMIT = 40;

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

export function App(): ReactElement {
  const streetSpecs = useMemo(() => buildStreetGridSpecs(), []);
  const kitList = useMemo(() => [...STUDIO_KIT_LIST], []);
  const styleList = useMemo(() => [createToonStyle(), createStudioStyle()], []);
  const streetAddon = useMemo(() => createStreetAddon(), []);

  const editorCallbacksRef = useRef<{
    onSelect: (id: string | null) => void;
    onDrag: (id: string, surfaceId: string, uv: [number, number]) => void;
    onCommitDrag: (id: string, surfaceId: string, uv: [number, number]) => void;
  }>({
    onSelect: () => {},
    onDrag: () => {},
    onCommitDrag: () => {},
  });

  const editorAddon = useMemo(
    () =>
      createEditorAddon({
        initialDragEnabled: true,
        onSelectAttachment: (id) => editorCallbacksRef.current.onSelect(id),
        onDragAttachment: (id, surfaceId, uv) =>
          editorCallbacksRef.current.onDrag(id, surfaceId, uv),
        onCommitAttachmentDrag: (id, surfaceId, uv) =>
          editorCallbacksRef.current.onCommitDrag(id, surfaceId, uv),
      }),
    [],
  );

  const addonList = useMemo(() => [streetAddon, editorAddon], [streetAddon, editorAddon]);

  const [engine, setEngine] = useState<TinyVerseEngine | null>(null);
  const [backend, setBackend] = useState<BackendKind | null>(null);
  const [viewMode, setViewMode] = useState<StudioViewMode>('drink');
  const [selectedPresetKey, setSelectedPresetKey] = useState<string>(DEFAULT_PRESET.key);
  const [activeSpec, setActiveSpec] = useState<TinySceneSpec>(DEFAULT_PRESET.spec);
  const [inStreetCloseup, setInStreetCloseup] = useState(false);
  const [selectedAttachmentId, setSelectedAttachmentId] = useState<string | null>(null);

  const [mood, setMood] = useState<MoodId>(DEFAULT_PRESET.spec.environment.mood);
  const [weather, setWeather] = useState<WeatherId>(
    DEFAULT_PRESET.spec.environment.weather ?? 'clear',
  );
  const [windSpeedKmh, setWindSpeedKmh] = useState<number>(
    DEFAULT_PRESET.spec.environment.windSpeedKmh ?? 0,
  );

  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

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
  const weatherRef = useRef(weather);
  const windSpeedKmhRef = useRef(windSpeedKmh);
  const selectedAttachmentIdRef = useRef<string | null>(selectedAttachmentId);
  const historyRef = useRef<HistoryStack<TinySceneSpec>>(
    createHistoryStack(DEFAULT_PRESET.spec, HISTORY_LIMIT),
  );

  engineRef.current = engine;

  const commitViewMode = useCallback((nextMode: StudioViewMode) => {
    viewModeRef.current = nextMode;
    setViewMode(nextMode);
  }, []);

  const commitInStreetCloseup = useCallback((next: boolean) => {
    inStreetCloseupRef.current = next;
    setInStreetCloseup(next);
  }, []);

  const commitActiveSpec = useCallback((nextSpec: TinySceneSpec) => {
    activeSpecRef.current = nextSpec;
    setActiveSpec(nextSpec);
  }, []);

  const commitMood = useCallback((nextMood: MoodId) => {
    moodRef.current = nextMood;
    setMood(nextMood);
  }, []);

  const commitWeather = useCallback((nextWeather: WeatherId) => {
    weatherRef.current = nextWeather;
    setWeather(nextWeather);
  }, []);

  const commitWindSpeed = useCallback((nextWind: number) => {
    windSpeedKmhRef.current = nextWind;
    setWindSpeedKmh(nextWind);
  }, []);

  const commitSelectedAttachmentId = useCallback((nextId: string | null) => {
    selectedAttachmentIdRef.current = nextId;
    setSelectedAttachmentId(nextId);
  }, []);

  const syncHistoryFlags = useCallback(() => {
    setCanUndo(historyRef.current.canUndo);
    setCanRedo(historyRef.current.canRedo);
  }, []);

  const resetHistory = useCallback(
    (initialSpec: TinySceneSpec) => {
      historyRef.current = createHistoryStack(initialSpec, HISTORY_LIMIT);
      syncHistoryFlags();
    },
    [syncHistoryFlags],
  );

  const pushHistory = useCallback(
    (nextSpec: TinySceneSpec) => {
      if (pushHistoryIfChanged(historyRef.current, nextSpec)) {
        syncHistoryFlags();
      }
    },
    [syncHistoryFlags],
  );

  const getLiveStudioState = useCallback(
    (): StudioMutableState => ({
      viewMode: viewModeRef.current,
      inStreetCloseup: inStreetCloseupRef.current,
      activeSpec: activeSpecRef.current,
      mood: moodRef.current,
      weather: weatherRef.current,
      windSpeedKmh: windSpeedKmhRef.current,
    }),
    [],
  );

  const syncEditorDragState = useCallback(() => {
    const overview = isStreetOverviewMode(viewModeRef.current, inStreetCloseupRef.current);
    editorAddon.setDragEnabled(!overview);
    if (overview) {
      editorAddon.selectAttachment(null);
    }
  }, [editorAddon]);

  const applyEngineUpdate = useCallback((nextSpec: TinySceneSpec, label: string) => {
    const inst = engineRef.current;
    if (!inst) return;
    void inst.updateSpec(nextSpec).catch((err) => {
      setErrorMessage(err instanceof Error ? err.message : label);
    });
  }, []);

  // Keep live drag/select addon callbacks synchronized without recreating editorAddon.
  editorCallbacksRef.current = {
    onSelect: (id) => {
      if (isStreetOverviewMode(viewModeRef.current, inStreetCloseupRef.current)) return;
      commitSelectedAttachmentId(id);
    },
    onDrag: (id, surfaceId, uv) => {
      if (isStreetOverviewMode(viewModeRef.current, inStreetCloseupRef.current)) return;
      const result = applyDragToAttachment(activeSpecRef.current, id, surfaceId, uv);
      commitActiveSpec(result.spec);
      setWarnings(result.warnings);
      applyEngineUpdate(result.spec, 'Failed to drag attachment.');
    },
    onCommitDrag: (id, surfaceId, uv) => {
      if (isStreetOverviewMode(viewModeRef.current, inStreetCloseupRef.current)) return;
      const result = applyDragToAttachment(activeSpecRef.current, id, surfaceId, uv);
      commitActiveSpec(result.spec);
      setWarnings(result.warnings);
      pushHistory(result.spec);
      applyEngineUpdate(result.spec, 'Failed to commit attachment position.');
    },
  };

  const visiblePresets = useMemo(
    () => (viewMode === 'street' ? [] : getStudioPresets(viewMode)),
    [viewMode],
  );

  const inStreetOverview = isStreetOverviewMode(viewMode, inStreetCloseup);

  const handleEngineReady = useCallback(
    (instance: TinyVerseEngine, resolved: BackendKind) => {
      engineRef.current = instance;
      setEngine(instance);
      setBackend(resolved);
      setErrorMessage(null);
      syncEditorDragState();
      void dispatchEngineReady({
        instance,
        streetAddon,
        streetSpecs,
        getState: getLiveStudioState,
      }).catch((err) => {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to load initial scene.');
      });
    },
    [getLiveStudioState, streetAddon, streetSpecs, syncEditorDragState],
  );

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
        if (!isStreetOverviewMode(viewModeRef.current, inStreetCloseupRef.current)) return;
        const matched = streetSpecs.find((s) => s.id === specId);
        if (!matched) return;
        // Preserve the live street mood while syncing the clicked plot's weather and wind.
        const synced = applyL1Patch(matched, { mood: moodRef.current }).spec;
        commitViewMode('street');
        commitActiveSpec(synced);
        commitWeather(synced.environment.weather ?? 'clear');
        commitWindSpeed(synced.environment.windSpeedKmh ?? 0);
        commitInStreetCloseup(true);
        commitSelectedAttachmentId(null);
        resetHistory(synced);
        syncEditorDragState();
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
  }, [
    commitActiveSpec,
    commitInStreetCloseup,
    commitSelectedAttachmentId,
    commitViewMode,
    commitWeather,
    commitWindSpeed,
    engine,
    resetHistory,
    streetAddon,
    streetSpecs,
    syncEditorDragState,
  ]);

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

  const applyRestoredHistorySpec = useCallback(
    (nextSpec: TinySceneSpec) => {
      commitActiveSpec(nextSpec);
      commitMood(nextSpec.environment.mood);
      commitWeather(nextSpec.environment.weather ?? 'clear');
      commitWindSpeed(nextSpec.environment.windSpeedKmh ?? 0);
      setWarnings([]);
      const curSelected = selectedAttachmentIdRef.current;
      if (curSelected && !nextSpec.attachments.some((a) => a.id === curSelected)) {
        commitSelectedAttachmentId(null);
        editorAddon.selectAttachment(null);
      } else {
        editorAddon.updateSelectedRing();
      }
      applyEngineUpdate(nextSpec, 'Failed to restore history snapshot.');
    },
    [
      applyEngineUpdate,
      commitActiveSpec,
      commitMood,
      commitSelectedAttachmentId,
      commitWeather,
      commitWindSpeed,
      editorAddon,
    ],
  );

  const handleUndo = useCallback(() => {
    if (isStreetOverviewMode(viewModeRef.current, inStreetCloseupRef.current)) return;
    if (!historyRef.current.canUndo) return;
    const prev = historyRef.current.undo();
    syncHistoryFlags();
    applyRestoredHistorySpec(prev);
  }, [applyRestoredHistorySpec, syncHistoryFlags]);

  const handleRedo = useCallback(() => {
    if (isStreetOverviewMode(viewModeRef.current, inStreetCloseupRef.current)) return;
    if (!historyRef.current.canRedo) return;
    const next = historyRef.current.redo();
    syncHistoryFlags();
    applyRestoredHistorySpec(next);
  }, [applyRestoredHistorySpec, syncHistoryFlags]);

  // Global Undo/Redo keyboard shortcuts (Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z, Ctrl+Y).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (exportOpen) return;
      if (event.altKey || !(event.metaKey || event.ctrlKey)) return;
      if (isEditableKeyboardTarget(event.target) || isEditableKeyboardTarget(document.activeElement)) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'z' && event.shiftKey) {
        event.preventDefault();
        handleRedo();
      } else if (key === 'z') {
        event.preventDefault();
        handleUndo();
      } else if (key === 'y' && event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exportOpen, handleRedo, handleUndo]);

  const loadSinglePreset = useCallback(
    async (presetKey: string) => {
      const entry = getPresetByKey(presetKey);
      if (!entry) return;
      commitViewMode(entry.kitId);
      setSelectedPresetKey(entry.key);
      commitActiveSpec(entry.spec);
      commitMood(entry.spec.environment.mood);
      commitWeather(entry.spec.environment.weather ?? 'clear');
      commitWindSpeed(entry.spec.environment.windSpeedKmh ?? 0);
      commitSelectedAttachmentId(null);
      resetHistory(entry.spec);
      setWarnings([]);
      setErrorMessage(null);
      setHoverInfo(null);
      commitInStreetCloseup(false);
      editorAddon.selectAttachment(null);
      syncEditorDragState();

      const inst = engineRef.current;
      if (!inst) return;
      try {
        await inst.loadSpec(entry.spec);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to load preset.');
      }
    },
    [
      commitActiveSpec,
      commitInStreetCloseup,
      commitMood,
      commitSelectedAttachmentId,
      commitViewMode,
      commitWeather,
      commitWindSpeed,
      editorAddon,
      resetHistory,
      syncEditorDragState,
    ],
  );

  const handleModeSwitch = useCallback(
    (nextMode: StudioViewMode) => {
      commitViewMode(nextMode);
      setHoverInfo(null);
      setErrorMessage(null);
      setWarnings([]);
      commitInStreetCloseup(false);
      commitSelectedAttachmentId(null);
      editorAddon.selectAttachment(null);
      syncEditorDragState();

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
    [
      commitInStreetCloseup,
      commitSelectedAttachmentId,
      commitViewMode,
      editorAddon,
      loadSinglePreset,
      streetAddon,
      streetSpecs,
      syncEditorDragState,
    ],
  );

  const handleBackToStreet = useCallback(() => {
    void returnToStreetOverview({
      streetAddon,
      getState: getLiveStudioState,
      onReturned: () => {
        commitViewMode('street');
        setHoverInfo(null);
        commitInStreetCloseup(false);
        commitSelectedAttachmentId(null);
        syncEditorDragState();
      },
    }).catch((err) => {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to return to street view.');
    });
  }, [
    commitInStreetCloseup,
    commitSelectedAttachmentId,
    commitViewMode,
    getLiveStudioState,
    streetAddon,
    syncEditorDragState,
  ]);

  const applyEnvOrSpecPatch = useCallback(
    (patch: StudioL1Patch) => {
      const state = getLiveStudioState();
      const outcome = commitStudioPatch(state, patch);
      if (patch.mood !== undefined) commitMood(state.mood);
      if (patch.weather !== undefined) commitWeather(state.weather);
      if (patch.windSpeedKmh !== undefined) commitWindSpeed(state.windSpeedKmh);
      if (outcome.updatedSpec) {
        commitActiveSpec(outcome.spec);
        pushHistory(outcome.spec);
      }
      return outcome;
    },
    [commitActiveSpec, commitMood, commitWeather, commitWindSpeed, getLiveStudioState, pushHistory],
  );

  const handleMoodChange = useCallback(
    (nextMood: MoodId) => {
      applyEnvOrSpecPatch({ mood: nextMood });
    },
    [applyEnvOrSpecPatch],
  );

  const handleWeatherChange = useCallback(
    (nextWeather: WeatherId) => {
      applyEnvOrSpecPatch({ weather: nextWeather });
    },
    [applyEnvOrSpecPatch],
  );

  const handleWindChange = useCallback(
    (nextWind: number) => {
      applyEnvOrSpecPatch({ windSpeedKmh: nextWind });
    },
    [applyEnvOrSpecPatch],
  );

  const handleStyleChange = useCallback(
    (nextStyle: StudioRenderStyleId) => {
      if (isStreetOverviewMode(viewModeRef.current, inStreetCloseupRef.current)) return;
      const result = applyStylePatch(activeSpecRef.current, nextStyle);
      commitActiveSpec(result.spec);
      setWarnings(result.warnings);
      pushHistory(result.spec);
      applyEngineUpdate(result.spec, 'Failed to switch render style.');
    },
    [applyEngineUpdate, commitActiveSpec, pushHistory],
  );

  const handleStudioLightPresetChange = useCallback(
    (preset: StudioLightPresetId) => {
      if (isStreetOverviewMode(viewModeRef.current, inStreetCloseupRef.current)) return;
      const result = applyEnvOrSpecPatch({ studioLightPreset: preset });
      setWarnings(result.warnings);
      applyEngineUpdate(result.spec, 'Failed to apply studio lighting preset.');
    },
    [applyEngineUpdate, applyEnvOrSpecPatch],
  );

  const handlePatchSpec = useCallback(
    (patch: StudioL1Patch) => {
      if (isStreetOverviewMode(viewModeRef.current, inStreetCloseupRef.current)) return;
      const result = applyEnvOrSpecPatch(patch);
      setWarnings(result.warnings);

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
    [applyEnvOrSpecPatch],
  );

  const handlePatchCake = useCallback(
    (patch: CakePatch) => {
      if (isStreetOverviewMode(viewModeRef.current, inStreetCloseupRef.current)) return;
      const result = applyCakePatch(activeSpecRef.current, patch);
      commitActiveSpec(result.spec);
      setWarnings(result.warnings);
      pushHistory(result.spec);
      applyEngineUpdate(result.spec, 'Failed to update cake parameters.');
    },
    [applyEngineUpdate, commitActiveSpec, pushHistory],
  );

  const handleSelectAttachmentFromUI = useCallback(
    (id: string | null) => {
      commitSelectedAttachmentId(id);
      editorAddon.selectAttachment(id);
    },
    [commitSelectedAttachmentId, editorAddon],
  );

  const handleAddAttachment = useCallback(
    (partId: string) => {
      if (isStreetOverviewMode(viewModeRef.current, inStreetCloseupRef.current)) return;
      const result = addAttachmentToSpec(activeSpecRef.current, partId);
      commitActiveSpec(result.spec);
      setWarnings(result.warnings);
      pushHistory(result.spec);
      commitSelectedAttachmentId(result.addedId);
      editorAddon.selectAttachment(result.addedId);
      applyEngineUpdate(result.spec, 'Failed to add attachment.');
    },
    [applyEngineUpdate, commitActiveSpec, commitSelectedAttachmentId, editorAddon, pushHistory],
  );

  const handleUpdateAttachment = useCallback(
    (id: string, patch: AttachmentEditPatch) => {
      if (isStreetOverviewMode(viewModeRef.current, inStreetCloseupRef.current)) return;
      const result = updateAttachmentInSpec(activeSpecRef.current, id, patch);
      commitActiveSpec(result.spec);
      setWarnings(result.warnings);
      pushHistory(result.spec);
      applyEngineUpdate(result.spec, 'Failed to update attachment.');
    },
    [applyEngineUpdate, commitActiveSpec, pushHistory],
  );

  const handleRemoveAttachment = useCallback(
    (id: string) => {
      if (isStreetOverviewMode(viewModeRef.current, inStreetCloseupRef.current)) return;
      const result = removeAttachmentFromSpec(activeSpecRef.current, id);
      commitActiveSpec(result.spec);
      setWarnings(result.warnings);
      pushHistory(result.spec);
      if (selectedAttachmentIdRef.current === id) {
        commitSelectedAttachmentId(null);
        editorAddon.selectAttachment(null);
      }
      applyEngineUpdate(result.spec, 'Failed to remove attachment.');
    },
    [applyEngineUpdate, commitActiveSpec, commitSelectedAttachmentId, editorAddon, pushHistory],
  );

  const handleCameraPreset = useCallback(
    (preset: CameraPresetId) => {
      editorAddon.setCameraPreset(preset, false);
    },
    [editorAddon],
  );

  const handleApplyJsonSpec = useCallback(
    (nextSpec: TinySceneSpec, nextWarnings: string[]) => {
      const wasStreetOverview = isStreetOverviewMode(
        viewModeRef.current,
        inStreetCloseupRef.current,
      );
      setWarnings(nextWarnings);
      setErrorMessage(null);
      commitActiveSpec(nextSpec);
      commitMood(nextSpec.environment.mood);
      commitWeather(nextSpec.environment.weather ?? 'clear');
      commitWindSpeed(nextSpec.environment.windSpeedKmh ?? 0);
      if (wasStreetOverview) {
        resetHistory(nextSpec);
      } else {
        pushHistory(nextSpec);
      }

      if (
        selectedAttachmentIdRef.current &&
        !nextSpec.attachments.some((a) => a.id === selectedAttachmentIdRef.current)
      ) {
        commitSelectedAttachmentId(null);
        editorAddon.selectAttachment(null);
      }

      if (wasStreetOverview) {
        const nextMode: StudioKitId =
          nextSpec.kit === 'box' ? 'box' : nextSpec.kit === 'cake' ? 'cake' : 'drink';
        commitViewMode(nextMode);
        commitInStreetCloseup(false);
        syncEditorDragState();
      }

      const inst = engineRef.current;
      if (!inst) return;

      if (wasStreetOverview) {
        void inst.loadSpec(nextSpec).catch((err) => {
          setErrorMessage(err instanceof Error ? err.message : 'Failed to load JSON spec.');
        });
        return;
      }

      void inst.updateSpec(nextSpec).catch((err) => {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to apply JSON spec.');
      });
    },
    [
      commitActiveSpec,
      commitInStreetCloseup,
      commitMood,
      commitSelectedAttachmentId,
      commitViewMode,
      commitWeather,
      commitWindSpeed,
      editorAddon,
      pushHistory,
      resetHistory,
      syncEditorDragState,
    ],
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
            className={viewMode === 'cake' ? 'active' : ''}
            onClick={() => handleModeSwitch('cake')}
          >
            Cake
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

        <div className="undo-group" role="group" aria-label="History Controls">
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Undo"
            title="Undo (Cmd/Ctrl+Z)"
            disabled={!canUndo || inStreetOverview}
            onClick={handleUndo}
          >
            Undo
          </button>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Redo"
            title="Redo (Cmd/Ctrl+Shift+Z)"
            disabled={!canRedo || inStreetOverview}
            onClick={handleRedo}
          >
            Redo
          </button>
        </div>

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
            styles={styleList}
            addons={addonList}
            mood={mood}
            weather={weather}
            windSpeedKmh={windSpeedKmh}
            onReady={handleEngineReady}
            onError={handleEngineError}
          />

          <div className="viewport-top-overlay">
            {inStreetCloseup ? (
              <button type="button" className="btn" onClick={handleBackToStreet}>
                ← Back to Street
              </button>
            ) : inStreetOverview ? (
              <span className="floating-pill">
                3×3 Street Grid · Drink + Box · Click any plot to fly in
              </span>
            ) : (
              <span className="floating-pill muted">
                {activeSpec.kit} kit · {activeSpec.style} · {activeSpec.container.shape}
              </span>
            )}

            <div className="camera-pills" role="group" aria-label="Camera Presets">
              {CAMERA_PRESET_OPTIONS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="camera-pill-btn"
                  disabled={!engine}
                  onClick={() => handleCameraPreset(preset.id)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="viewport-bottom-hint">
            <span className="floating-pill muted">
              {inStreetOverview
                ? 'Drag to orbit · Scroll / pinch to zoom · Click plot to inspect'
                : 'Drag to orbit · Click topper to select & drag · Cmd/Ctrl+Z to undo'}
            </span>
          </div>

          {hoverInfo && inStreetOverview ? (
            <div className="hover-tooltip" style={{ left: hoverInfo.x, top: hoverInfo.y }}>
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
          selectedAttachmentId={selectedAttachmentId}
          onMoodChange={handleMoodChange}
          onWeatherChange={handleWeatherChange}
          onWindChange={handleWindChange}
          onStyleChange={handleStyleChange}
          onStudioLightPresetChange={handleStudioLightPresetChange}
          onPatchSpec={handlePatchSpec}
          onPatchCake={handlePatchCake}
          onSelectAttachment={handleSelectAttachmentFromUI}
          onAddAttachment={handleAddAttachment}
          onUpdateAttachment={handleUpdateAttachment}
          onRemoveAttachment={handleRemoveAttachment}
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
