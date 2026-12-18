import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Merge,
  Redo2,
  RotateCcw,
  Scissors,
  Sparkles,
  Undo2,
  Wand2,
} from 'lucide-react';
import type { EditableVocalNote, GraphAnalysisData } from '../types/studio';
import { midiToNoteName } from '../audio/musicTheory';
import { maskArrayToBitmask, snapMidiToBitmask } from '../audio/pitchCore';

interface GraphModeEditorProps {
  analysis: GraphAnalysisData | null;
  notes: EditableVocalNote[];
  customNoteMask: boolean[];
  hasLoadedFile: boolean;
  onAnalyze: () => void;
  onChangeNotes: (next: EditableVocalNote[], pushUndo?: boolean) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onRenderWithEdits: () => void;
  isRendering: boolean;
}

const NOTE_ROW_PX = 18;
const SEC_PX_DEFAULT = 160;

export function GraphModeEditor({
  analysis,
  notes,
  customNoteMask,
  hasLoadedFile,
  onAnalyze,
  onChangeNotes,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onRenderWithEdits,
  isRendering,
}: GraphModeEditorProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoomX, setZoomX] = useState<number>(SEC_PX_DEFAULT);
  const [snapToScale, setSnapToScale] = useState<boolean>(true);
  const dragRef = useRef<{
    noteId: string;
    startY: number;
    origMidi: number;
    moved: boolean;
  } | null>(null);

  const selectedNote = useMemo(
    () => notes.find((n) => n.id === selectedId) ?? null,
    [notes, selectedId]
  );

  const { minMidi, maxMidi } = useMemo(() => {
    if (notes.length === 0 && (!analysis || analysis.frames.length === 0)) {
      return { minMidi: 48, maxMidi: 72 };
    }
    let lo = 999;
    let hi = -999;
    for (const n of notes) {
      const m = n.targetMidiOverride ?? n.averageMidi + n.pitchOffsetSemis;
      lo = Math.min(lo, m, n.averageMidi);
      hi = Math.max(hi, m, n.averageMidi);
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { minMidi: 48, maxMidi: 72 };
    lo = Math.floor(lo) - 4;
    hi = Math.ceil(hi) + 4;
    if (hi - lo < 18) {
      const pad = Math.ceil((18 - (hi - lo)) / 2);
      lo -= pad;
      hi += pad;
    }
    return { minMidi: Math.max(28, lo), maxMidi: Math.min(96, hi) };
  }, [notes, analysis]);

  const totalRows = Math.max(12, maxMidi - minMidi + 1);
  const canvasHeight = totalRows * NOTE_ROW_PX;
  const durationSec = Math.max(1, analysis?.durationSec ?? 4);
  const canvasWidth = Math.max(640, Math.ceil(durationSec * zoomX));
  const bitmask = useMemo(() => maskArrayToBitmask(customNoteMask), [customNoteMask]);

  const midiToY = (midi: number) => (maxMidi - midi + 0.5) * NOTE_ROW_PX;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        if (e.shiftKey) {
          if (canRedo) {
            e.preventDefault();
            onRedo();
          }
        } else if (canUndo) {
          e.preventDefault();
          onUndo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canUndo, canRedo, onUndo, onRedo]);

  const handleBlobPointerDown = (e: React.PointerEvent, note: EditableVocalNote) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setSelectedId(note.id);
    dragRef.current = {
      noteId: note.id,
      startY: e.clientY,
      origMidi: note.targetMidiOverride ?? note.averageMidi + note.pitchOffsetSemis,
      moved: false,
    };
  };

  const handleBlobPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const dy = d.startY - e.clientY;
    if (!d.moved && Math.abs(dy) < 2) return;
    d.moved = true;
    const deltaSemis = dy / NOTE_ROW_PX;
    let nextMidi = d.origMidi + deltaSemis;
    if (!e.shiftKey) {
      nextMidi = snapToScale ? snapMidiToBitmask(nextMidi, bitmask) : Math.round(nextMidi);
    }
    const nextNotes = notes.map((n) => {
      if (n.id !== d.noteId) return n;
      const clamped = Math.max(n.averageMidi - 12, Math.min(n.averageMidi + 12, nextMidi));
      return {
        ...n,
        targetMidiOverride: clamped,
        pitchOffsetSemis: clamped - n.averageMidi,
      };
    });
    onChangeNotes(nextNotes, false);
  };

  const handleBlobPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore if capture already released
    }
    if (d.moved) {
      onChangeNotes([...notes], true);
    }
  };

  const updateSelected = (patch: Partial<EditableVocalNote>) => {
    if (!selectedNote) return;
    const next = notes.map((n) => (n.id === selectedNote.id ? { ...n, ...patch } : n));
    onChangeNotes(next, true);
  };

  const handleSnapAllToScale = () => {
    if (notes.length === 0) return;
    const next = notes.map((n) => {
      const snapped = snapMidiToBitmask(n.averageMidi, bitmask);
      return {
        ...n,
        targetMidiOverride: snapped,
        pitchOffsetSemis: snapped - n.averageMidi,
      };
    });
    onChangeNotes(next, true);
  };

  const handleResetAll = () => {
    if (notes.length === 0) return;
    const next = notes.map((n) => ({
      ...n,
      targetMidiOverride: null,
      pitchOffsetSemis: 0,
      vibratoScale: 100,
      gainDb: 0,
      transitionMs: 28,
      formantOffsetSemis: 0,
    }));
    onChangeNotes(next, true);
  };

  const handleSplitSelected = () => {
    if (!selectedNote) return;
    const dur = selectedNote.endSec - selectedNote.startSec;
    if (dur < 0.12) return;
    const mid = selectedNote.startSec + dur * 0.5;
    const left: EditableVocalNote = { ...selectedNote, endSec: mid };
    const right: EditableVocalNote = {
      ...selectedNote,
      id: `${selectedNote.id}-b-${Date.now().toString(36).slice(-4)}`,
      startSec: mid,
    };
    const next = notes.flatMap((n) => (n.id === selectedNote.id ? [left, right] : [n]));
    onChangeNotes(next, true);
    setSelectedId(right.id);
  };

  const handleMergeWithNext = () => {
    if (!selectedNote) return;
    const sorted = [...notes].sort((a, b) => a.startSec - b.startSec);
    const idx = sorted.findIndex((n) => n.id === selectedNote.id);
    if (idx < 0 || idx >= sorted.length - 1) return;
    const a = sorted[idx];
    const b = sorted[idx + 1];
    const merged: EditableVocalNote = {
      ...a,
      endSec: b.endSec,
      averageMidi: (a.averageMidi + b.averageMidi) * 0.5,
      nearestMidi: Math.round((a.averageMidi + b.averageMidi) * 0.5),
      peakRms: Math.max(a.peakRms, b.peakRms),
    };
    sorted.splice(idx, 2, merged);
    onChangeNotes(sorted, true);
    setSelectedId(merged.id);
  };

  const contourPath = useMemo(() => {
    if (!analysis || analysis.frames.length === 0) return '';
    let d = '';
    let penDown = false;
    for (const f of analysis.frames) {
      if (!f.voiced || f.rawMidi === null) {
        penDown = false;
        continue;
      }
      const x = f.timeSec * zoomX;
      const y = midiToY(f.rawMidi);
      d += penDown ? ` L ${x.toFixed(1)} ${y.toFixed(1)}` : ` M ${x.toFixed(1)} ${y.toFixed(1)}`;
      penDown = true;
    }
    return d;
  }, [analysis, zoomX, maxMidi]);

  const editedCount = useMemo(
    () =>
      notes.filter(
        (n) =>
          n.targetMidiOverride !== null ||
          Math.abs(n.pitchOffsetSemis) > 0.01 ||
          n.vibratoScale !== 100 ||
          Math.abs(n.gainDb) > 0.05 ||
          Math.abs(n.formantOffsetSemis) > 0.05
      ).length,
    [notes]
  );

  return (
    <div className="bg-[#1B1F1E] text-[#D7DBD8] border-t border-[#2E3432] flex flex-col">
      {/* Toolbar */}
      <div className="px-4 py-2.5 bg-[#222725] border-b border-[#2E3432] flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!hasLoadedFile}
            onClick={onAnalyze}
            className="px-2.5 py-1 rounded bg-[#4E6E64] hover:bg-[#5B7E73] disabled:opacity-40 text-[#F4F2EC] font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Wand2 className="w-3.5 h-3.5" />
            {analysis ? 'Переаналізувати (Вітербі)' : 'Аналізувати файл (Вітербі)'}
          </button>

          <button
            type="button"
            disabled={notes.length === 0}
            onClick={handleSnapAllToScale}
            className="px-2.5 py-1 rounded bg-[#2A302E] hover:bg-[#343B38] disabled:opacity-40 border border-[#3B423F] flex items-center gap-1 cursor-pointer"
          >
            <Sparkles className="w-3 h-3 text-[#C2A068]" />
            До ладу
          </button>

          <button
            type="button"
            disabled={!selectedNote}
            onClick={handleSplitSelected}
            title="Розділити вибрану ноту навпіл"
            className="px-2 py-1 rounded bg-[#2A302E] hover:bg-[#343B38] disabled:opacity-40 border border-[#3B423F] flex items-center gap-1 cursor-pointer"
          >
            <Scissors className="w-3 h-3" />
            Розріз
          </button>

          <button
            type="button"
            disabled={!selectedNote}
            onClick={handleMergeWithNext}
            title="Об'єднати з наступною нотою"
            className="px-2 py-1 rounded bg-[#2A302E] hover:bg-[#343B38] disabled:opacity-40 border border-[#3B423F] flex items-center gap-1 cursor-pointer"
          >
            <Merge className="w-3 h-3" />
            Злити
          </button>

          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            title="Скасувати (Ctrl+Z)"
            className="p-1.5 rounded bg-[#2A302E] hover:bg-[#343B38] disabled:opacity-35 border border-[#3B423F] cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            title="Повернути (Ctrl+Shift+Z)"
            className="p-1.5 rounded bg-[#2A302E] hover:bg-[#343B38] disabled:opacity-35 border border-[#3B423F] cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            disabled={editedCount === 0}
            onClick={handleResetAll}
            title="Скинути ручні правки"
            className="p-1.5 rounded bg-[#2A302E] hover:bg-[#343B38] disabled:opacity-35 border border-[#3B423F] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-[#A5AEA9] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={snapToScale}
              onChange={(e) => setSnapToScale(e.target.checked)}
              className="accent-[#84A89B]"
            />
            Прив'язка до ладу
          </label>

          <div className="flex items-center gap-1.5">
            <span className="text-[#8E9691]">Зум</span>
            <input
              type="range"
              min={60}
              max={360}
              step={10}
              value={zoomX}
              onChange={(e) => setZoomX(Number(e.target.value))}
              className="w-20 studio-slider"
            />
          </div>

          <button
            type="button"
            disabled={!hasLoadedFile || isRendering}
            onClick={onRenderWithEdits}
            className="px-2.5 py-1 rounded bg-[#B5925B] hover:bg-[#C2A068] disabled:opacity-40 text-[#151817] font-semibold cursor-pointer"
          >
            {isRendering ? 'Рендер…' : `Експорт з правками${editedCount > 0 ? ` (${editedCount})` : ''}`}
          </button>
        </div>
      </div>

      {/* Piano-roll Blob Editor Canvas */}
      {!analysis ? (
        <div className="py-16 px-6 text-center text-xs text-[#959E99] flex flex-col items-center gap-3">
          <p className="max-w-md">
            {hasLoadedFile
              ? 'Натисніть «Аналізувати файл (Вітербі)», щоб побудувати глобально оптимізований контур висоти й редагувати кожну ноту окремо.'
              : 'Завантажте вокальний файл у вкладці або перетягніть його нижче, щоб відкрити ручне редагування нот Graph Mode.'}
          </p>
          {hasLoadedFile && (
            <button
              type="button"
              onClick={onAnalyze}
              className="px-4 py-2 rounded-md bg-[#4E6E64] hover:bg-[#5B7E73] text-[#F4F2EC] font-medium cursor-pointer"
            >
              Запустити аналіз (Вітербі)
            </button>
          )}
        </div>
      ) : (
        <div className="flex relative max-h-[360px] overflow-auto">
          {/* Sticky left pitch ruler */}
          <div
            className="sticky left-0 z-20 shrink-0 w-12 bg-[#161918] border-r border-[#2E3432] select-none"
            style={{ height: canvasHeight }}
          >
            {Array.from({ length: totalRows }, (_, i) => {
              const midi = maxMidi - i;
              const pc = ((midi % 12) + 12) % 12;
              const inScale = (bitmask & (1 << pc)) !== 0;
              const isBlack = [1, 3, 6, 8, 10].includes(pc);
              return (
                <div
                  key={midi}
                  style={{ height: NOTE_ROW_PX }}
                  className={`flex items-center justify-end pr-1.5 text-[10px] font-mono border-b border-[#232826] ${
                    isBlack ? 'bg-[#121514]' : 'bg-[#1B1F1E]'
                  } ${inScale ? 'text-[#C6DDD4]' : 'text-[#5C6460]'}`}
                >
                  {midiToNoteName(midi)}
                </div>
              );
            })}
          </div>

          {/* Scrollable note grid */}
          <div
            className="relative shrink-0"
            style={{ width: canvasWidth, height: canvasHeight }}
            onClick={() => setSelectedId(null)}
          >
            {/* Background rows */}
            {Array.from({ length: totalRows }, (_, i) => {
              const midi = maxMidi - i;
              const pc = ((midi % 12) + 12) % 12;
              const inScale = (bitmask & (1 << pc)) !== 0;
              const isC = pc === 0;
              return (
                <div
                  key={midi}
                  style={{ top: i * NOTE_ROW_PX, height: NOTE_ROW_PX }}
                  className={`absolute left-0 right-0 border-b ${
                    isC ? 'border-[#38403D]' : 'border-[#232826]'
                  } ${inScale ? 'bg-[#1F2523]' : 'bg-[#161918]'}`}
                />
              );
            })}

            {/* Time grid lines every 0.5s */}
            {Array.from({ length: Math.ceil(durationSec * 2) }, (_, i) => {
              const sec = i * 0.5;
              const isWhole = i % 2 === 0;
              return (
                <div
                  key={i}
                  style={{ left: sec * zoomX }}
                  className={`absolute top-0 bottom-0 border-l ${
                    isWhole ? 'border-[#323A37]' : 'border-[#222725]'
                  }`}
                >
                  {isWhole && (
                    <span className="absolute top-0.5 left-1 text-[9px] font-mono text-[#6E7772] select-none">
                      {sec.toFixed(0)}s
                    </span>
                  )}
                </div>
              );
            })}

            {/* Original pitch contour overlay (SVG) */}
            <svg
              width={canvasWidth}
              height={canvasHeight}
              className="absolute inset-0 pointer-events-none"
            >
              <path
                d={contourPath}
                fill="none"
                stroke="#C2A068"
                strokeWidth="1.25"
                strokeOpacity="0.55"
              />
            </svg>

            {/* Draggable note blobs */}
            {notes.map((n) => {
              const curMidi = n.targetMidiOverride ?? n.averageMidi + n.pitchOffsetSemis;
              const left = n.startSec * zoomX;
              const width = Math.max(10, (n.endSec - n.startSec) * zoomX);
              const top = midiToY(curMidi) - NOTE_ROW_PX * 0.42;
              const isSelected = n.id === selectedId;
              const isEdited =
                n.targetMidiOverride !== null ||
                Math.abs(n.pitchOffsetSemis) > 0.01 ||
                n.vibratoScale !== 100 ||
                Math.abs(n.gainDb) > 0.05;
              return (
                <div
                  key={n.id}
                  onPointerDown={(e) => handleBlobPointerDown(e, n)}
                  onPointerMove={handleBlobPointerMove}
                  onPointerUp={handleBlobPointerUp}
                  style={{ left, top, width, height: NOTE_ROW_PX * 0.84 }}
                  className={`absolute rounded-full flex items-center px-1.5 text-[9px] font-mono select-none cursor-ns-resize transition-colors border ${
                    isSelected
                      ? 'bg-[#84A89B] border-[#DCE8E3] text-[#141716] font-semibold z-10'
                      : isEdited
                      ? 'bg-[#4E6E64] border-[#84A89B] text-[#F1F5F3]'
                      : 'bg-[#35443F] border-[#5B756C] text-[#CFE0D9] hover:bg-[#3F534C]'
                  }`}
                >
                  <span className="truncate">{midiToNoteName(Math.round(curMidi))}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Selected Note Inspector */}
      {selectedNote && (
        <div className="px-4 py-2.5 bg-[#222725] border-t border-[#2E3432] flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px]">
          <div className="font-mono text-[#84A89B] font-semibold">
            {midiToNoteName(
              Math.round(
                selectedNote.targetMidiOverride ??
                  selectedNote.averageMidi + selectedNote.pitchOffsetSemis
              )
            )}{' '}
            <span className="text-[#8E9691] font-normal">
              ({selectedNote.startSec.toFixed(2)}–{selectedNote.endSec.toFixed(2)} с)
            </span>
          </div>

          <label className="flex items-center gap-2">
            <span className="text-[#959E99]">Зсув</span>
            <input
              type="range"
              min={-12}
              max={12}
              step={0.1}
              value={selectedNote.pitchOffsetSemis}
              onChange={(e) => {
                const off = Number(e.target.value);
                updateSelected({
                  pitchOffsetSemis: off,
                  targetMidiOverride: selectedNote.averageMidi + off,
                });
              }}
              className="w-20 studio-slider"
            />
            <span className="font-mono w-10">
              {selectedNote.pitchOffsetSemis >= 0 ? '+' : ''}
              {selectedNote.pitchOffsetSemis.toFixed(1)}
            </span>
          </label>

          <label className="flex items-center gap-2">
            <span className="text-[#959E99]">Вібрато</span>
            <input
              type="range"
              min={0}
              max={200}
              step={5}
              value={selectedNote.vibratoScale}
              onChange={(e) => updateSelected({ vibratoScale: Number(e.target.value) })}
              className="w-20 studio-slider"
            />
            <span className="font-mono w-9">{selectedNote.vibratoScale}%</span>
          </label>

          <label className="flex items-center gap-2">
            <span className="text-[#959E99]">Гучність</span>
            <input
              type="range"
              min={-12}
              max={9}
              step={0.5}
              value={selectedNote.gainDb}
              onChange={(e) => updateSelected({ gainDb: Number(e.target.value) })}
              className="w-20 studio-slider"
            />
            <span className="font-mono w-10">
              {selectedNote.gainDb > 0 ? '+' : ''}
              {selectedNote.gainDb.toFixed(1)}dB
            </span>
          </label>

          <label className="flex items-center gap-2">
            <span className="text-[#959E99]">Перехід</span>
            <input
              type="range"
              min={5}
              max={200}
              step={5}
              value={selectedNote.transitionMs}
              onChange={(e) => updateSelected({ transitionMs: Number(e.target.value) })}
              className="w-16 studio-slider"
            />
            <span className="font-mono w-10">{selectedNote.transitionMs}мс</span>
          </label>

          <label className="flex items-center gap-2">
            <span className="text-[#959E99]">Форманта</span>
            <input
              type="range"
              min={-6}
              max={6}
              step={0.2}
              value={selectedNote.formantOffsetSemis}
              onChange={(e) => updateSelected({ formantOffsetSemis: Number(e.target.value) })}
              className="w-16 studio-slider"
            />
            <span className="font-mono w-9">
              {selectedNote.formantOffsetSemis > 0 ? '+' : ''}
              {selectedNote.formantOffsetSemis.toFixed(1)}
            </span>
          </label>
        </div>
      )}
    </div>
  );
}
