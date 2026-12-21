import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type RefObject,
} from 'react';
import {
  createTinyVerseEngine,
  type TinyVerseEngine,
  type TinyVerseEngineOptions,
} from '@tinyverse/engine';
import type { BackendKind, MoodId, TinySceneSpec, WeatherId } from '@tinyverse/schema';

export interface UseTinyVerseEngineOptions extends Omit<TinyVerseEngineOptions, 'canvas'> {
  spec?: TinySceneSpec;
  mood?: MoodId;
  weather?: WeatherId;
  windSpeedKmh?: number;
  autoStart?: boolean;
  onReady?: (engine: TinyVerseEngine, backend: BackendKind) => void;
  onError?: (error: unknown) => void;
}

export interface UseTinyVerseEngineResult {
  containerRef: RefObject<HTMLDivElement | null>;
  engine: TinyVerseEngine | null;
  backend: BackendKind | null;
  error: unknown;
}

/**
 * Thin React 19 hook managing a `TinyVerseEngine` instance lifecycle inside a container div.
 */
export function useTinyVerseEngine(
  options: UseTinyVerseEngineOptions = {},
): UseTinyVerseEngineResult {
  const {
    spec,
    mood,
    weather,
    windSpeedKmh,
    autoStart = true,
    onReady,
    onError,
    forceWebGL,
    pixelRatioCap,
    registries,
    kits,
    styles,
    addons,
    assetResolver,
    autoRegisterDefaultStyles,
    rendererFactory,
  } = options;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [engine, setEngine] = useState<TinyVerseEngine | null>(null);
  const [backend, setBackend] = useState<BackendKind | null>(null);
  const [error, setError] = useState<unknown>(null);

  const onReadyRef = useRef(onReady);
  const onErrorRef = useRef(onError);
  const moodRef = useRef(mood);
  const weatherRef = useRef(weather);
  const windSpeedRef = useRef(windSpeedKmh);
  const initialOptionsRef = useRef({
    spec,
    autoStart,
    forceWebGL,
    pixelRatioCap,
    registries,
    kits,
    styles,
    addons,
    assetResolver,
    autoRegisterDefaultStyles,
    rendererFactory,
  });
  const loadedSpecRef = useRef<TinySceneSpec | null>(null);

  onReadyRef.current = onReady;
  onErrorRef.current = onError;
  moodRef.current = mood;
  weatherRef.current = weather;
  windSpeedRef.current = windSpeedKmh;

  useEffect(() => {
    const host = containerRef.current;
    if (!host) return;

    const initOpts = initialOptionsRef.current;
    const instance = createTinyVerseEngine(host, {
      forceWebGL: initOpts.forceWebGL,
      pixelRatioCap: initOpts.pixelRatioCap,
      registries: initOpts.registries,
      kits: initOpts.kits,
      styles: initOpts.styles,
      addons: initOpts.addons,
      assetResolver: initOpts.assetResolver,
      autoRegisterDefaultStyles: initOpts.autoRegisterDefaultStyles,
      rendererFactory: initOpts.rendererFactory,
    });

    let cancelled = false;
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (rect) instance.resize(rect.width, rect.height);
      });
      observer.observe(host);
    }

    setEngine(instance);
    setError(null);

    void (async () => {
      try {
        const resolvedBackend = await instance.init();
        if (cancelled) {
          instance.dispose();
          return;
        }
        if (initOpts.spec) {
          loadedSpecRef.current = initOpts.spec;
          await instance.loadSpec(initOpts.spec);
          if (cancelled) {
            instance.dispose();
            return;
          }
        }
        if (moodRef.current !== undefined) instance.setMood(moodRef.current, true);
        if (weatherRef.current !== undefined) instance.setWeather(weatherRef.current, true);
        if (windSpeedRef.current !== undefined) {
          instance.setWindSpeed(windSpeedRef.current, true);
        }
        if (initOpts.autoStart) instance.start();
        setBackend(resolvedBackend);
        onReadyRef.current?.(instance, resolvedBackend);
      } catch (err) {
        if (!cancelled) {
          setError(err);
          onErrorRef.current?.(err);
        }
      }
    })();

    return () => {
      cancelled = true;
      observer?.disconnect();
      loadedSpecRef.current = null;
      instance.dispose();
      setEngine(null);
      setBackend(null);
    };
  }, []);

  useEffect(() => {
    if (!engine || !backend || !spec || loadedSpecRef.current === spec) return;
    loadedSpecRef.current = spec;
    void engine.updateSpec(spec).catch((err) => {
      setError(err);
      onErrorRef.current?.(err);
    });
  }, [engine, backend, spec]);

  useEffect(() => {
    if (engine && mood) {
      engine.setMood(mood);
    }
  }, [engine, mood]);

  useEffect(() => {
    if (engine && weather) {
      engine.setWeather(weather);
    }
  }, [engine, weather]);

  useEffect(() => {
    if (engine && windSpeedKmh !== undefined) {
      engine.setWindSpeed(windSpeedKmh);
    }
  }, [engine, windSpeedKmh]);

  return { containerRef, engine, backend, error };
}

export interface TinyVerseCanvasProps extends UseTinyVerseEngineOptions {
  id?: string;
  className?: string;
  style?: CSSProperties;
  'aria-label'?: string;
  'data-testid'?: string;
}

/**
 * Thin React 19 canvas wrapper around `useTinyVerseEngine()`.
 */
export function TinyVerseCanvas({
  id,
  className,
  style,
  'aria-label': ariaLabel,
  'data-testid': dataTestId,
  ...engineOptions
}: TinyVerseCanvasProps): ReactElement {
  const { containerRef } = useTinyVerseEngine(engineOptions);
  return (
    <div
      ref={containerRef}
      id={id}
      className={className}
      style={{ width: '100%', height: '100%', position: 'relative', ...style }}
      aria-label={ariaLabel}
      data-testid={dataTestId}
    />
  );
}
