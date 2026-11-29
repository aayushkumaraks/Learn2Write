import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Crosshair,
  Eraser,
  Play,
  Save,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { ClassroomScriptDef } from '../types/classroom';
import type { DrawPoint, DrawnStroke, KanaCharacter, StrokeNumberPos } from '../types/kana';
import { renderAllStrokes, renderStroke } from '../utils/pencilEngine';
import { defaultNumberPosForStroke, drawnStrokeToSvgPath } from '../utils/strokeToSvg';
import { StrokeGuideOverlay } from './StrokeGuideOverlay';

export interface EditableStrokeCharacter {
  scriptId: string;
  char: string;
  romaji: string;
  strokes: string[];
  numberPositions: StrokeNumberPos[];
}

interface AdminStrokeEditorProps {
  languageName: string;
  scripts: ClassroomScriptDef[];
  initialCharacter?: EditableStrokeCharacter | null;
  onSave: (payload: {
    scriptId: string;
    char: string;
    romaji: string;
    strokes: string[];
    numberPositions: StrokeNumberPos[];
  }) => Promise<void>;
  onCancel: () => void;
}

interface AuthoredStroke {
  svgPath: string;
  numberPos: StrokeNumberPos;
  previewDrawn?: DrawnStroke;
}

export function AdminStrokeEditor({
  languageName,
  scripts,
  initialCharacter,
  onSave,
  onCancel,
}: AdminStrokeEditorProps) {
  const [charGlyph, setCharGlyph] = useState(initialCharacter?.char ?? '');
  const [romaji, setRomaji] = useState(initialCharacter?.romaji ?? '');
  const [scriptId, setScriptId] = useState(
    initialCharacter?.scriptId ?? scripts[0]?.id ?? 'default'
  );
  const [showBackdrop, setShowBackdrop] = useState(true);
  const [adjustingNumberIdx, setAdjustingNumberIdx] = useState<number | null>(null);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [previewNonce, setPreviewNonce] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [authoredStrokes, setAuthoredStrokes] = useState<AuthoredStroke[]>(() => {
    if (!initialCharacter) return [];
    return initialCharacter.strokes.map((svgPath, idx) => ({
      svgPath,
      numberPos: initialCharacter.numberPositions[idx] ?? {
        x: 12,
        y: 16 + idx * 10,
        num: idx + 1,
      },
    }));
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeStrokeRef = useRef<DrawnStroke | null>(null);
  const isDrawingRef = useRef(false);

  const redrawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const w = rect.width || canvas.width;
    const h = rect.height || canvas.height;
    const drawn = authoredStrokes
      .map((s) => s.previewDrawn)
      .filter((s): s is DrawnStroke => Boolean(s));
    renderAllStrokes(ctx, drawn, w, h);
    if (activeStrokeRef.current) {
      renderStroke(ctx, activeStrokeRef.current, w, h);
    }
  }, [authoredStrokes]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const size = Math.max(240, rect.width || 300);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.setTransform(canvas.width / size, 0, 0, canvas.height / size, 0, 0);
    }
    redrawCanvas();
  }, [redrawCanvas]);

  const toNormalizedPoint = (clientX: number, clientY: number): DrawPoint | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
      t: performance.now(),
      pressure: 0.5,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isPreviewPlaying) return;
    const pt = toNormalizedPoint(e.clientX, e.clientY);
    if (!pt) return;

    if (adjustingNumberIdx !== null) {
      const x = Number(Math.max(5, Math.min(104, pt.x * 109)).toFixed(1));
      const y = Number(Math.max(8, Math.min(104, pt.y * 109)).toFixed(1));
      setAuthoredStrokes((prev) =>
        prev.map((item, idx) =>
          idx === adjustingNumberIdx
            ? { ...item, numberPos: { ...item.numberPos, x, y } }
            : item
        )
      );
      setAdjustingNumberIdx(null);
      return;
    }

    e.currentTarget.setPointerCapture?.(e.pointerId);
    isDrawingRef.current = true;
    activeStrokeRef.current = {
      points: [pt],
      pencil: 'marker',
      size: 'medium',
      color: '#1b2430',
    };
    redrawCanvas();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    const pt = toNormalizedPoint(e.clientX, e.clientY);
    if (!pt) return;
    const pts = activeStrokeRef.current.points;
    const last = pts[pts.length - 1];
    if (Math.hypot(pt.x - last.x, pt.y - last.y) < 0.004) return;
    pts.push(pt);
    redrawCanvas();
  };

  const finishStroke = () => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    isDrawingRef.current = false;

    const svgPath = drawnStrokeToSvgPath(finished);
    if (!svgPath) return;

    setAuthoredStrokes((prev) => {
      const nextNum = prev.length + 1;
      const numberPos = defaultNumberPosForStroke(finished, nextNum);
      return [...prev, { svgPath, numberPos, previewDrawn: finished }];
    });
  };

  const renumber = (list: AuthoredStroke[]): AuthoredStroke[] =>
    list.map((item, idx) => ({
      ...item,
      numberPos: { ...item.numberPos, num: idx + 1 },
    }));

  const moveStroke = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= authoredStrokes.length) return;
    setAuthoredStrokes((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(target, 0, moved);
      return renumber(copy);
    });
  };

  const deleteStroke = (idx: number) => {
    setAuthoredStrokes((prev) => renumber(prev.filter((_, i) => i !== idx)));
    if (adjustingNumberIdx === idx) setAdjustingNumberIdx(null);
  };

  const handleUndo = () => {
    setAuthoredStrokes((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setAuthoredStrokes([]);
    setAdjustingNumberIdx(null);
  };

  const previewCharacter: KanaCharacter = useMemo(
    () => ({
      char: charGlyph || '?',
      romaji: romaji || '',
      row: 'r0',
      col: 0,
      script: scriptId,
      unicode: '',
      strokes: authoredStrokes.map((s) => s.svgPath),
      numberPositions: authoredStrokes.map((s) => s.numberPos),
    }),
    [charGlyph, romaji, scriptId, authoredStrokes]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedChar = charGlyph.trim();
    if (!trimmedChar) {
      setError('Please enter the character glyph (e.g. अ, ក, α).');
      return;
    }
    if (authoredStrokes.length === 0) {
      setError('Please draw at least one stroke on the canvas.');
      return;
    }

    setError(null);
    setSaving(true);
    try {
      await onSave({
        scriptId,
        char: trimmedChar,
        romaji: romaji.trim(),
        strokes: authoredStrokes.map((s) => s.svgPath),
        numberPositions: authoredStrokes.map((s) => s.numberPos),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save character');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="admin-editor-modal" role="dialog" aria-label="Stroke Editor">
      <div className="admin-editor-card">
        <div className="admin-editor-header">
          <div>
            <h3>{initialCharacter ? 'Edit Character Strokes' : 'Add Character & Strokes'}</h3>
            <p className="admin-muted">Language: {languageName}</p>
          </div>
          <button
            type="button"
            className="icon-close-btn"
            onClick={onCancel}
            aria-label="Close stroke editor"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="admin-editor-body">
          <div className="admin-editor-fields">
            <label className="admin-field">
              <span>Character Glyph *</span>
              <input
                type="text"
                value={charGlyph}
                onChange={(e) => setCharGlyph(e.target.value)}
                placeholder="e.g. α, ക, ก"
                maxLength={8}
                required
              />
            </label>
            <label className="admin-field">
              <span>Reading / Label</span>
              <input
                type="text"
                value={romaji}
                onChange={(e) => setRomaji(e.target.value)}
                placeholder="e.g. alpha, ka"
                maxLength={32}
              />
            </label>
            <label className="admin-field">
              <span>Script / Category</span>
              <select value={scriptId} onChange={(e) => setScriptId(e.target.value)}>
                {scripts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="admin-editor-workspace">
            <div className="admin-canvas-col">
              <div className="admin-canvas-toolbar">
                <button
                  type="button"
                  className="admin-btn-secondary"
                  onClick={handleUndo}
                  disabled={authoredStrokes.length === 0}
                >
                  <Undo2 size={14} /> Undo
                </button>
                <button
                  type="button"
                  className="admin-btn-secondary"
                  onClick={handleClear}
                  disabled={authoredStrokes.length === 0}
                >
                  <Eraser size={14} /> Clear
                </button>
                <button
                  type="button"
                  className="admin-btn-secondary"
                  onClick={() => {
                    setPreviewNonce((n) => n + 1);
                    setIsPreviewPlaying(true);
                  }}
                  disabled={authoredStrokes.length === 0}
                >
                  <Play size={14} /> Preview
                </button>
                <label className="admin-checkbox-inline">
                  <input
                    type="checkbox"
                    checked={showBackdrop}
                    onChange={(e) => setShowBackdrop(e.target.checked)}
                  />
                  Backdrop
                </label>
              </div>

              {adjustingNumberIdx !== null && (
                <p className="admin-hint-banner">
                  Click anywhere on the canvas to place number #{adjustingNumberIdx + 1}.
                </p>
              )}

              <div className="admin-canvas-stage">
                {showBackdrop && charGlyph && (
                  <div className="admin-canvas-backdrop" aria-hidden="true">
                    {charGlyph}
                  </div>
                )}

                <StrokeGuideOverlay
                  character={previewCharacter}
                  showTrace={true}
                  showNumbers={true}
                  isPlaying={isPreviewPlaying}
                  playNonce={previewNonce}
                  speed="normal"
                  focusedStroke={null}
                  onAnimationComplete={() => setIsPreviewPlaying(false)}
                  onActiveStrokeChange={() => {}}
                />

                <canvas
                  ref={canvasRef}
                  className="admin-draw-canvas"
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={finishStroke}
                  onPointerCancel={finishStroke}
                />
              </div>
              <p className="admin-muted">
                Draw each stroke in order. Strokes are automatically converted to 109×109 SVG paths.
              </p>
            </div>

            <div className="admin-strokes-col">
              <h4>Recorded Strokes ({authoredStrokes.length})</h4>
              {authoredStrokes.length === 0 ? (
                <p className="admin-muted">No strokes drawn yet.</p>
              ) : (
                <ul className="admin-stroke-list">
                  {authoredStrokes.map((st, idx) => (
                    <li key={idx} className="admin-stroke-item">
                      <span className="admin-stroke-badge">#{idx + 1}</span>
                      <span className="admin-stroke-coords">
                        ({st.numberPos.x}, {st.numberPos.y})
                      </span>
                      <div className="admin-stroke-actions">
                        <button
                          type="button"
                          title="Reposition stroke number"
                          className={adjustingNumberIdx === idx ? 'active' : ''}
                          onClick={() =>
                            setAdjustingNumberIdx((cur) => (cur === idx ? null : idx))
                          }
                        >
                          <Crosshair size={13} />
                        </button>
                        <button
                          type="button"
                          title="Move earlier"
                          disabled={idx === 0}
                          onClick={() => moveStroke(idx, -1)}
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          type="button"
                          title="Move later"
                          disabled={idx === authoredStrokes.length - 1}
                          onClick={() => moveStroke(idx, 1)}
                        >
                          <ArrowDown size={13} />
                        </button>
                        <button
                          type="button"
                          title="Delete stroke"
                          onClick={() => deleteStroke(idx)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {error && (
            <p className="login-error" role="alert">
              {error}
            </p>
          )}

          <div className="admin-editor-footer">
            <button type="button" className="admin-btn-secondary" onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" className="admin-btn-primary" disabled={saving}>
              <Save size={15} /> {saving ? 'Saving...' : 'Save Character'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
