import { useEffect, useMemo, useState, type ReactElement } from 'react';
import type { TinyVerseEngine } from '@tinyverse/engine';
import {
  VIDEO_ASPECT_ORDER,
  VIDEO_DURATION_OPTIONS,
  VIDEO_PRESETS,
  exportShowcaseVideo,
  renderSnapshot,
  type VideoAspectId,
  type VideoDurationSec,
} from '@tinyverse/engine/export';
import type { MoodId, WeatherId } from '@tinyverse/schema';
import { buildEmbedSnippet, type EmbedMode } from '../studioModel';

export interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  engine: TinyVerseEngine | null;
  activeKit: string;
  specId: string;
  mood: MoodId;
  weather: WeatherId;
  defaultEmbedMode: EmbedMode;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ExportModal({
  open,
  onClose,
  engine,
  activeKit,
  specId,
  mood,
  weather,
  defaultEmbedMode,
}: ExportModalProps): ReactElement | null {
  const [transparent, setTransparent] = useState(true);
  const [aspect, setAspect] = useState<VideoAspectId>('3:4');
  const [durationSec, setDurationSec] = useState<VideoDurationSec>(10);
  const [embedMode, setEmbedMode] = useState<EmbedMode>(defaultEmbedMode);
  const [embedSrc, setEmbedSrc] = useState('');
  const [snapshotBusy, setSnapshotBusy] = useState(false);
  const [videoBusy, setVideoBusy] = useState(false);
  const [videoProgress, setVideoProgress] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setEmbedMode(defaultEmbedMode);
      setErrorMessage(null);
      setCopied(false);
    }
  }, [open, defaultEmbedMode]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !videoBusy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, videoBusy]);

  const snippet = useMemo(
    () =>
      buildEmbedSnippet({
        kit: activeKit,
        mode: embedMode,
        mood,
        weather,
        src: embedSrc,
      }),
    [activeKit, embedMode, mood, weather, embedSrc],
  );
  const setupHint = useMemo(() => {
    const kitSymbol =
      activeKit === 'box' ? 'boxKit' : activeKit === 'drink' ? 'drinkKit' : 'customKit';
    const addonLine =
      embedMode === 'street'
        ? '  engine?.useAddon(createStreetAddon());\n'
        : embedMode === 'editor'
          ? '  engine?.useAddon(createEditorAddon());\n'
          : '';
    return `el.addEventListener('tinyverse-ready', () => {\n  const engine = el.getEngine();\n  engine?.getRegistries().registerKit(${kitSymbol});\n${addonLine}});`;
  }, [activeKit, embedMode]);

  if (!open) return null;

  const handleDownloadSnapshot = async () => {
    if (!engine || snapshotBusy || videoBusy) return;
    setErrorMessage(null);
    setSnapshotBusy(true);
    try {
      const blob = await renderSnapshot(engine, {
        mood,
        weather,
        transparent,
        width: 1024,
        height: 1024,
      });
      const suffix = transparent ? 'transparent' : 'solid';
      downloadBlob(blob, `tinyverse-${specId}-${mood}-${suffix}.png`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to export PNG snapshot.');
    } finally {
      setSnapshotBusy(false);
    }
  };

  const handleExportVideo = async () => {
    if (!engine || videoBusy || snapshotBusy) return;
    setErrorMessage(null);
    setVideoBusy(true);
    setVideoProgress(0);
    try {
      const blob = await exportShowcaseVideo(engine, {
        aspect,
        durationSec,
        onProgress: (ratio) => setVideoProgress(ratio),
      });
      const ratioTag = aspect.replace(':', 'x');
      downloadBlob(blob, `tinyverse-${specId}-${ratioTag}-${durationSec}s.mp4`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'MP4 showcase export failed in this browser.',
      );
    } finally {
      setVideoBusy(false);
    }
  };

  const handleCopySnippet = async () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(snippet);
      } else {
        const helper = document.createElement('textarea');
        helper.value = snippet;
        helper.style.position = 'fixed';
        helper.style.opacity = '0';
        document.body.appendChild(helper);
        helper.select();
        document.execCommand('copy');
        document.body.removeChild(helper);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setErrorMessage('Clipboard access denied — select and copy the snippet manually.');
    }
  };

  const presetInfo = VIDEO_PRESETS[aspect];

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Export TinyVerse Scene"
      onClick={(e) => {
        if (e.target === e.currentTarget && !videoBusy) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h2 className="modal-title">Export &amp; Embed</h2>
          <button
            type="button"
            className="btn btn-sm"
            disabled={videoBusy}
            onClick={onClose}
            aria-label="Close export modal"
          >
            Close
          </button>
        </div>

        <section className="export-section">
          <div className="export-section-head">
            <h3>PNG Snapshot</h3>
            <span>1024×1024 deterministic render</span>
          </div>
          <div className="export-row">
            <div className="segmented" role="group" aria-label="Snapshot Background">
              <button
                type="button"
                className={transparent ? 'active' : ''}
                onClick={() => setTransparent(true)}
              >
                Transparent
              </button>
              <button
                type="button"
                className={!transparent ? 'active' : ''}
                onClick={() => setTransparent(false)}
              >
                Solid
              </button>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!engine || snapshotBusy || videoBusy}
              onClick={() => void handleDownloadSnapshot()}
            >
              {snapshotBusy ? 'Rendering…' : 'Download PNG'}
            </button>
          </div>
        </section>

        <section className="export-section">
          <div className="export-section-head">
            <h3>1080p MP4 Showcase</h3>
            <span>
              {presetInfo.label} · lazy <code>mediabunny</code> muxer
            </span>
          </div>
          <div className="export-row">
            <div className="segmented" role="group" aria-label="Video Aspect Ratio">
              {VIDEO_ASPECT_ORDER.map((id) => (
                <button
                  key={id}
                  type="button"
                  className={aspect === id ? 'active' : ''}
                  disabled={videoBusy}
                  onClick={() => setAspect(id)}
                >
                  {VIDEO_PRESETS[id].shortLabel}
                </button>
              ))}
            </div>
            <div className="segmented" role="group" aria-label="Video Duration">
              {VIDEO_DURATION_OPTIONS.map((opt) => (
                <button
                  key={opt.sec}
                  type="button"
                  className={durationSec === opt.sec ? 'active' : ''}
                  disabled={videoBusy}
                  onClick={() => setDurationSec(opt.sec)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          {videoBusy ? (
            <div className="progress-track" aria-label="MP4 Export Progress">
              <div
                className="progress-fill"
                style={{ width: `${Math.round(videoProgress * 100)}%` }}
              />
            </div>
          ) : null}
          <div className="export-row">
            <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{presetInfo.platforms}</span>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!engine || videoBusy || snapshotBusy}
              onClick={() => void handleExportVideo()}
            >
              {videoBusy ? `Exporting ${Math.round(videoProgress * 100)}%` : 'Export MP4'}
            </button>
          </div>
        </section>

        <section className="export-section">
          <div className="export-section-head">
            <h3>&lt;tiny-verse&gt; Embed Snippet</h3>
            <span>Zero-React Web Component</span>
          </div>
          <div className="field-row-2">
            <div className="text-field">
              <label htmlFor="embed-src">Optional spec JSON URL</label>
              <input
                id="embed-src"
                type="url"
                placeholder="https://example.com/my-scene.json"
                value={embedSrc}
                onChange={(e) => setEmbedSrc(e.target.value)}
              />
            </div>
            <div className="text-field">
              <label htmlFor="embed-mode">Mode</label>
              <select
                id="embed-mode"
                value={embedMode}
                onChange={(e) => setEmbedMode(e.target.value as EmbedMode)}
              >
                <option value="viewer">viewer</option>
                <option value="street">street</option>
                <option value="editor">editor</option>
              </select>
            </div>
          </div>
          <pre className="code-block">{snippet}</pre>
          <pre className="code-block">{setupHint}</pre>
          <div className="export-row">
            <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
              In v0.1, kit and mode declare metadata/events — register kits &amp; addons on
              tinyverse-ready. Attributes are HTML-escaped.
            </span>
            <button type="button" className="btn btn-sm" onClick={() => void handleCopySnippet()}>
              {copied ? 'Copied!' : 'Copy Snippet'}
            </button>
          </div>
        </section>

        {errorMessage ? (
          <div className="notice-box error" role="alert">
            {errorMessage}
          </div>
        ) : null}
      </div>
    </div>
  );
}
