import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileAudio,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  Upload,
  ZoomIn,
} from 'lucide-react';
import { StudioTooltip } from './StudioTooltip';

export interface LoadedFileMeta {
  name: string;
  durationSec: number;
  sampleRate: number;
  channels: number;
}

export interface RenderedFileArtifact {
  filename: string;
  url: string;
  sizeBytes: number;
  durationSec: number;
  sampleRate: number;
  channels: number;
  extractedNotesCount: number;
  createdAt: string;
}

type TimelineZoom = 'fit' | 1 | 2 | 4 | 8;

interface FileProcessorPanelProps {
  fileMeta: LoadedFileMeta | null;
  waveformPeaks: number[];
  startOffsetSec: number;
  playheadSec: number;
  renderFromStart: boolean;
  isPreviewPlaying: boolean;
  isRendering: boolean;
  renderProgress: number;
  tunerBypass: boolean;
  renderedResult: RenderedFileArtifact | null;
  onUploadFile: (file: File) => void;
  onSeekStartOffset: (offsetSec: number) => void;
  onToggleRenderFromStart: (enabled: boolean) => void;
  onTogglePreview: () => void;
  onRenderAndSave: () => void;
  onDownloadRendered: () => void;
}

function formatTimeSec(sec: number, showTenths = true): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const wholeSecs = Math.floor(rem);
  const tenths = Math.floor((rem - wholeSecs) * 10);
  const mm = String(mins).padStart(2, '0');
  const ss = String(wholeSecs).padStart(2, '0');
  return showTenths ? `${mm}:${ss}.${tenths}` : `${mm}:${ss}`;
}

export function FileProcessorPanel({
  fileMeta,
  waveformPeaks,
  startOffsetSec,
  playheadSec,
  renderFromStart,
  isPreviewPlaying,
  isRendering,
  renderProgress,
  tunerBypass,
  renderedResult,
  onUploadFile,
  onSeekStartOffset,
  onToggleRenderFromStart,
  onTogglePreview,
  onRenderAndSave,
  onDownloadRendered,
}: FileProcessorPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const scrollWrapRef = useRef<HTMLDivElement | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [zoom, setZoom] = useState<TimelineZoom>('fit');
  const [viewportWidth, setViewportWidth] = useState(800);

  // Automatically default to scrollable 1x view for long tracks (> 30s)
  useEffect(() => {
    if (!fileMeta) return;
    setZoom(fileMeta.durationSec > 30 ? 1 : 'fit');
  }, [fileMeta?.name, fileMeta?.durationSec]);

  useEffect(() => {
    const el = scrollWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setViewportWidth(entry.contentRect.width);
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fileMeta]);

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (file) {
      onUploadFile(file);
    }
  };

  const durationSec = fileMeta?.durationSec ?? 0;

  // Inner timeline width in px
  const innerWidthPx = useMemo(() => {
    if (!fileMeta || durationSec <= 0) return viewportWidth;
    if (zoom === 'fit') return viewportWidth;
    const pxPerSec = 18 * zoom;
    return Math.max(viewportWidth, Math.round(durationSec * pxPerSec));
  }, [fileMeta, durationSec, zoom, viewportWidth]);

  // Build single SVG path for fast crisp rendering of up to 2400 waveform peaks
  const waveformPath = useMemo(() => {
    if (waveformPeaks.length === 0) return '';
    const height = 64;
    const mid = height / 2;
    let d = '';
    for (let i = 0; i < waveformPeaks.length; i++) {
      const amp = Math.max(0.04, waveformPeaks[i]);
      const halfH = Math.max(1.5, amp * (mid - 4));
      const y1 = (mid - halfH).toFixed(1);
      const y2 = (mid + halfH).toFixed(1);
      d += `M${i} ${y1}V${y2}`;
    }
    return d;
  }, [waveformPeaks]);

  // Adaptive ruler ticks so labels never collide
  const rulerTicks = useMemo(() => {
    if (durationSec <= 0) return [];
    const pxPerSec = innerWidthPx / durationSec;
    const candidates = [1, 2, 5, 10, 15, 30, 60, 120, 300];
    const step = candidates.find((c) => c * pxPerSec >= 68) ?? 300;
    const ticks: number[] = [];
    for (let t = 0; t <= durationSec; t += step) {
      ticks.push(t);
    }
    return ticks;
  }, [durationSec, innerWidthPx]);

  const seekFromClientX = (clientX: number) => {
    const el = timelineRef.current;
    if (!el || durationSec <= 0) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    onSeekStartOffset(ratio * durationSec);
  };

  const startPct = durationSec > 0 ? Math.min(100, (startOffsetSec / durationSec) * 100) : 0;
  const playheadPct = durationSec > 0 ? Math.min(100, (playheadSec / durationSec) * 100) : 0;

  return (
    <section
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={() => setIsDraggingFile(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        handleFiles(e.dataTransfer.files);
      }}
      className={`bg-[#F2F0EB] dark:bg-[#1D2120] border rounded-xl overflow-hidden transition-colors ${
        isDraggingFile
          ? 'border-[#4E6E64] dark:border-[#84A89B] ring-2 ring-[#4E6E64]/20 dark:ring-[#84A89B]/20'
          : 'border-[#C2BDB2] dark:border-[#333A37]'
      }`}
    >
      <div className="px-4 py-3 border-b border-[#C6C1B6] dark:border-[#2E3432] bg-[#E6E2DA] dark:bg-[#1A1E1D] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#242826] dark:text-[#E4E7E5]">
            Обробка аудіофайлу вокалу (Завантажити → Обробити → Зберегти .WAV)
          </h2>
          <p className="text-xs text-[#565C59] dark:text-[#98A19C] mt-0.5">
            Перетягніть сюди готовий запис голосу (.wav, .mp3, .m4a, .ogg), оберіть потрібне місце на шкалі та збережіть оброблений файл.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={(e) => {
              handleFiles(e.target.files);
              e.target.value = '';
            }}
          />

          <StudioTooltip
            title="Обрати аудіофайл з комп'ютера"
            description="Підтримує WAV, MP3, OGG, M4A, FLAC. Файл залишиться локально у вашому браузері."
          >
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#F2F0EB] dark:bg-[#232826] border border-[#BEB9AE] dark:border-[#383F3C] text-[#2B302D] dark:text-[#DCE0DE] hover:border-[#4E6E64] dark:hover:border-[#84A89B] cursor-pointer whitespace-nowrap transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              {fileMeta ? 'Замінити файл' : 'Обрати аудіофайл'}
            </button>
          </StudioTooltip>

          {fileMeta && (
            <>
              <StudioTooltip
                title="Попереднє прослуховування з обраного місця"
                description="Програє трек по колу починаючи з вибраної вами точки старту через автотюн і мастеринг у реальному часі."
                tip="Натисніть будь-де на хвилі нижче, щоб миттєво перестрибнути до іншого фрагмента."
              >
                <button
                  type="button"
                  onClick={onTogglePreview}
                  className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                    isPreviewPlaying
                      ? 'bg-[#F1E3E1] dark:bg-[#C37C75]/20 border-[#CFA9A4] dark:border-[#C37C75]/45 text-[#7C3F39] dark:text-[#E4B4AF]'
                      : 'bg-[#F2F0EB] dark:bg-[#232826] border-[#BEB9AE] dark:border-[#383F3C] text-[#2B302D] dark:text-[#DCE0DE] hover:border-[#4E6E64] dark:hover:border-[#84A89B]'
                  }`}
                >
                  {isPreviewPlaying ? (
                    <>
                      <Square className="w-3 h-3 fill-current" />
                      Стоп
                    </>
                  ) : (
                    <>
                      <Play className="w-3 h-3 fill-current" />
                      Слухати з {formatTimeSec(startOffsetSec, false)}
                    </>
                  )}
                </button>
              </StudioTooltip>

              <StudioTooltip
                title="Офлайн-рендер у студійний .WAV"
                description="Застосовує поточний автотюн, форманти, пригнічення/додавання вібрато та весь мастеринг-ланцюг до файлу швидше реального часу і зберігає готовий 16-bit .WAV."
                tip={
                  tunerBypass
                    ? 'Увага: зараз Автотюн у режимі Bypass — у файл запишеться лише мастеринг без пітч-корекції.'
                    : 'Буде застосовано Автотюн + Форманти + 5 модулів мастерингу.'
                }
              >
                <button
                  type="button"
                  disabled={isRendering}
                  onClick={onRenderAndSave}
                  className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-md bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] hover:bg-[#3F5B52] dark:hover:bg-[#96B7AB] disabled:opacity-60 cursor-pointer whitespace-nowrap tabular-nums transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {isRendering
                    ? `Обробка... ${renderProgress}%`
                    : 'Обробити і зберегти .WAV'}
                </button>
              </StudioTooltip>
            </>
          )}
        </div>
      </div>

      {!fileMeta ? (
        <div
          onClick={() => inputRef.current?.click()}
          className="px-4 py-4 flex flex-col sm:flex-row items-center justify-between gap-3 cursor-pointer hover:bg-[#EAE7E1]/70 dark:hover:bg-[#232826]/60 transition-colors"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-md bg-[#E3EBE8] dark:bg-[#84A89B]/15 border border-[#B9CCC5] dark:border-[#84A89B]/30 flex items-center justify-center text-[#3B584F] dark:text-[#9EBFAF] shrink-0">
              <FileAudio className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs font-semibold text-[#2B302D] dark:text-[#DCE0DE]">
                Перетягніть аудіофайл вокалу сюди або натисніть «Обрати аудіофайл»
              </div>
              <div className="text-[11px] text-[#5C625F] dark:text-[#8E9691] mt-0.5">
                Якщо трек довгий — після завантаження з’явиться область прокрутки хвилі для вибору точки старту
              </div>
            </div>
          </div>
          <span className="text-[11px] font-mono text-[#6B716E] dark:text-[#7E8682] whitespace-nowrap">
            WAV · MP3 · M4A · OGG · FLAC
          </span>
        </div>
      ) : (
        <div className="divide-y divide-[#C6C1B6] dark:divide-[#2E3432]">
          {/* File Metadata & Bypass Status */}
          <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <FileAudio className="w-4 h-4 text-[#4E6E64] dark:text-[#84A89B] shrink-0" />
              <span className="font-semibold text-[#242826] dark:text-[#E4E7E5] truncate">
                {fileMeta.name}
              </span>
              <span className="font-mono text-[11px] text-[#5C625F] dark:text-[#8E9691] tabular-nums whitespace-nowrap">
                {formatTimeSec(fileMeta.durationSec, false)} · {(fileMeta.sampleRate / 1000).toFixed(1)} kHz ·{' '}
                {fileMeta.channels > 1 ? 'Стерео' : 'Моно'}
              </span>
            </div>

            <span
              className={`text-[11px] font-medium ${
                tunerBypass
                  ? 'text-[#8F6D46] dark:text-[#C5A37A]'
                  : 'text-[#3B584F] dark:text-[#9EBFAF]'
              }`}
            >
              {tunerBypass
                ? 'Автотюн вимкнено (Bypass) — рендер без пітч-корекції'
                : 'Готово до рендеру: Автотюн + Форманти + Мастеринг'}
            </span>
          </div>

          {/* Scrollable Waveform & Start Point Selector */}
          <div className="px-4 py-3 bg-[#EAE7E1]/60 dark:bg-[#171A19] flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <StudioTooltip
                  title="Точка старту та позиція прослуховування"
                  description="Клікніть або потягніть по хвилі нижче, щоб вибрати секунду, з якої почне грати трек."
                >
                  <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                    <span className="px-2 py-0.5 rounded bg-[#EFE8DD] dark:bg-[#C5A37A]/15 border border-[#C5AB89] dark:border-[#C5A37A]/35 text-[#6F5231] dark:text-[#DFC4A3] font-semibold">
                      Старт: {formatTimeSec(startOffsetSec)}
                    </span>
                    <span className="text-[#565C59] dark:text-[#98A19C]">
                      Позиція: <strong className="text-[#242826] dark:text-[#E4E7E5]">{formatTimeSec(playheadSec)}</strong> / {formatTimeSec(durationSec, false)}
                    </span>
                  </div>
                </StudioTooltip>

                {startOffsetSec > 0.05 && (
                  <button
                    type="button"
                    onClick={() => onSeekStartOffset(0)}
                    className="flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border border-[#BEB9AE] dark:border-[#383F3C] bg-[#F2F0EB] dark:bg-[#232826] text-[#2B302D] dark:text-[#DCE0DE] hover:border-[#4E6E64] dark:hover:border-[#84A89B] cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    З 0:00
                  </button>
                )}

                {startOffsetSec > 0.2 && (
                  <StudioTooltip
                    title="Зберігати з точки старту"
                    description="Якщо увімкнено — кнопка «Обробити і зберегти .WAV» виріже і обробить трек починаючи саме з вибраної точки старту замість всього файлу."
                  >
                    <label className="flex items-center gap-1.5 text-[11px] text-[#353A37] dark:text-[#CFD4D1] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={renderFromStart}
                        onChange={(e) => onToggleRenderFromStart(e.target.checked)}
                        className="accent-[#4E6E64] dark:accent-[#84A89B] rounded cursor-pointer"
                      />
                      Рендерити .WAV лише з {formatTimeSec(startOffsetSec, false)}
                    </label>
                  </StudioTooltip>
                )}
              </div>

              <StudioTooltip
                title="Масштаб області прокрутки"
                description="Розтягує звукову хвилю по горизонталі, щоб у довгих треках можна було точно прокрутити і знайти потрібний куплет чи фразу."
              >
                <div className="flex items-center gap-1">
                  <ZoomIn className="w-3.5 h-3.5 text-[#6B716E] dark:text-[#848C88] mr-1" />
                  {(
                    [
                      ['fit', 'Весь'],
                      [1, '1x'],
                      [2, '2x'],
                      [4, '4x'],
                      [8, '8x'],
                    ] as Array<[TimelineZoom, string]>
                  ).map(([z, label]) => (
                    <button
                      key={String(z)}
                      type="button"
                      onClick={() => setZoom(z)}
                      className={`px-2 py-0.5 text-[11px] font-mono rounded border cursor-pointer transition-colors ${
                        zoom === z
                          ? 'bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] border-[#425E55] dark:border-[#93B4A8] font-semibold'
                          : 'bg-[#F2F0EB] dark:bg-[#232826] border-[#BEB9AE] dark:border-[#383F3C] text-[#565C59] dark:text-[#98A19C] hover:border-[#4E6E64] dark:hover:border-[#84A89B]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </StudioTooltip>
            </div>

            {/* Horizontally Scrollable Waveform Container */}
            <div
              ref={scrollWrapRef}
              className="studio-scroll w-full overflow-x-auto border border-[#C2BDB2] dark:border-[#303634] rounded-md bg-[#F6F4F0] dark:bg-[#141716] select-none"
            >
              <div
                ref={timelineRef}
                style={{ width: `${innerWidthPx}px` }}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setIsScrubbing(true);
                  seekFromClientX(e.clientX);
                }}
                onPointerMove={(e) => {
                  if (!isScrubbing) return;
                  seekFromClientX(e.clientX);
                }}
                onPointerUp={(e) => {
                  if (isScrubbing) {
                    setIsScrubbing(false);
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                  }
                }}
                className="relative cursor-crosshair"
              >
                {/* Time Ruler */}
                <div className="relative h-5 border-b border-[#C6C1B6] dark:border-[#2C3230] bg-[#E8E4DC] dark:bg-[#1B1F1E] text-[10px] font-mono text-[#5C625F] dark:text-[#8E9691] tabular-nums overflow-hidden">
                  {rulerTicks.map((t) => {
                    const leftPct = durationSec > 0 ? (t / durationSec) * 100 : 0;
                    return (
                      <div
                        key={t}
                        style={{ left: `${leftPct}%` }}
                        className="absolute top-0 bottom-0 border-l border-[#C2BDB2] dark:border-[#333A37] pl-1 flex items-center pointer-events-none"
                      >
                        {formatTimeSec(t, false)}
                      </div>
                    );
                  })}
                </div>

                {/* Waveform SVG */}
                <div className="relative h-16">
                  {waveformPeaks.length > 0 && (
                    <svg
                      viewBox={`0 0 ${waveformPeaks.length} 64`}
                      preserveAspectRatio="none"
                      className="w-full h-full block"
                    >
                      <line
                        x1="0"
                        y1="32"
                        x2={waveformPeaks.length}
                        y2="32"
                        className="stroke-[#D4CFC5] dark:stroke-[#2A302E]"
                        strokeWidth="0.6"
                      />
                      <path
                        d={waveformPath}
                        className="stroke-[#4E6E64]/80 dark:stroke-[#84A89B]/80"
                        strokeWidth="1"
                        vectorEffect="non-scaling-stroke"
                        fill="none"
                      />
                    </svg>
                  )}

                  {/* Dimmed region before chosen start offset */}
                  {startPct > 0 && (
                    <div
                      style={{ width: `${startPct}%` }}
                      className="absolute inset-y-0 left-0 bg-[#242826]/12 dark:bg-[#0D100F]/60 pointer-events-none"
                    />
                  )}

                  {/* Start Point Marker */}
                  <div
                    style={{ left: `${startPct}%` }}
                    className="absolute inset-y-0 w-0.5 bg-[#8F6D46] dark:bg-[#C5A37A] pointer-events-none"
                  >
                    <div className="absolute top-0 -translate-x-1/2 px-1 py-0.2 bg-[#8F6D46] dark:bg-[#C5A37A] text-[#F4F2EC] dark:text-[#151817] text-[9px] font-mono font-bold rounded-b leading-tight whitespace-nowrap">
                      ▶
                    </div>
                  </div>

                  {/* Live Playhead */}
                  {isPreviewPlaying && (
                    <div
                      style={{ left: `${playheadPct}%` }}
                      className="absolute inset-y-0 w-0.5 bg-[#3B584F] dark:bg-[#B2CEC3] pointer-events-none"
                    />
                  )}
                </div>
              </div>
            </div>

            {/* Full-track quick-jump scrubber slider */}
            <div className="flex items-center gap-3">
              <span className="text-[11px] text-[#5C625F] dark:text-[#8E9691] whitespace-nowrap">
                Швидкий вибір старту:
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(0.1, durationSec - 0.1)}
                step={0.1}
                value={startOffsetSec}
                onChange={(e) => onSeekStartOffset(Number(e.target.value))}
                className="w-full accent-[#8F6D46] dark:accent-[#C5A37A] cursor-pointer h-1.5"
              />
            </div>
          </div>

          {isRendering && (
            <div className="px-4 py-2 bg-[#E8E4DC] dark:bg-[#161918]">
              <div className="h-1.5 w-full bg-[#D1CCC1] dark:bg-[#2C3230] rounded overflow-hidden">
                <div
                  className="h-full bg-[#4E6E64] dark:bg-[#84A89B] transition-all duration-150"
                  style={{ width: `${renderProgress}%` }}
                />
              </div>
            </div>
          )}

          {renderedResult && (
            <div className="px-4 py-3 bg-[#E3EBE8]/70 dark:bg-[#84A89B]/10 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#2D473F] dark:text-[#CFE0DA] truncate">
                  Готово: {renderedResult.filename}
                </div>
                <div className="text-[11px] font-mono text-[#565C59] dark:text-[#98A19C] tabular-nums mt-0.5">
                  {renderedResult.durationSec.toFixed(1)} с · {(renderedResult.sampleRate / 1000).toFixed(1)} kHz ·{' '}
                  {(renderedResult.sizeBytes / 1024).toFixed(0)} KB · {renderedResult.extractedNotesCount} MIDI-нот ·{' '}
                  {renderedResult.createdAt}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <audio
                  controls
                  src={renderedResult.url}
                  className="h-8 max-w-[260px]"
                />
                <button
                  type="button"
                  onClick={onDownloadRendered}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] hover:bg-[#3F5B52] dark:hover:bg-[#96B7AB] cursor-pointer whitespace-nowrap transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  Скачати .WAV
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
