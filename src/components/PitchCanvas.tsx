import { useEffect, useRef } from 'react';
import {
  Mic,
  Play,
  Square,
  Trash2,
  Upload,
  Waves,
} from 'lucide-react';
import type {
  AbCompareMode,
  CapturedMidiNote,
  InputSourceMode,
  LiveTelemetry,
  PitchPoint,
  TunerSettings,
} from '../types/studio';
import { NOTE_NAMES_SHARP, midiToNoteName } from '../audio/musicTheory';
import { AbCompareSwitch } from './AbCompareSwitch';
import { StudioTooltip, TooltipLabel } from './StudioTooltip';

interface PitchCanvasProps {
  embedded?: boolean;
  isDark: boolean;
  isRunning: boolean;
  sourceMode: InputSourceMode;
  loadedFileName: string | null;
  tuner: TunerSettings;
  abMode: AbCompareMode;
  telemetry: LiveTelemetry;
  pitchHistory: PitchPoint[];
  capturedNotes: CapturedMidiNote[];
  onStartStop: () => void;
  onChangeSourceMode: (mode: InputSourceMode) => void;
  onUploadFile: (file: File) => void;
  onToggleBypass: () => void;
  onToggleAbMode: () => void;
  onClearSession: () => void;
}

export function PitchCanvas({
  embedded = false,
  isDark,
  isRunning,
  sourceMode,
  loadedFileName,
  tuner,
  abMode,
  telemetry,
  pitchHistory,
  capturedNotes,
  onStartStop,
  onChangeSourceMode,
  onUploadFile,
  onToggleBypass,
  onToggleAbMode,
  onClearSession,
}: PitchCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (canvas.width !== Math.floor(rect.width * dpr) || canvas.height !== Math.floor(rect.height * dpr)) {
      canvas.width = Math.floor(rect.width * dpr);
      canvas.height = Math.floor(rect.height * dpr);
    }

    const w = rect.width;
    const h = rect.height;
    ctx.save();
    ctx.scale(dpr, dpr);

    // Clear canvas with theme-aware surface
    ctx.fillStyle = isDark ? '#181C1B' : '#EAE7E0';
    ctx.fillRect(0, 0, w, h);

    const leftAxisW = 54;
    const rightMeterW = 64;
    const plotW = Math.max(100, w - leftAxisW - rightMeterW);

    const minMidi = 48;
    const maxMidi = 84;
    const span = maxMidi - minMidi;
    const rowH = h / span;

    // Draw scale-aware piano roll lanes
    for (let m = minMidi; m < maxMidi; m++) {
      const pc = ((m % 12) + 12) % 12;
      const y = h - ((m - minMidi + 1) / span) * h;
      const inScale = tuner.customNoteMask[pc];
      const isRoot = pc === tuner.rootNote;

      if (isRoot) {
        ctx.fillStyle = isDark ? 'rgba(132, 168, 155, 0.14)' : 'rgba(78, 110, 100, 0.13)';
        ctx.fillRect(leftAxisW, y, plotW, rowH);
      } else if (inScale) {
        ctx.fillStyle = isDark ? 'rgba(200, 206, 203, 0.04)' : 'rgba(36, 40, 38, 0.035)';
        ctx.fillRect(leftAxisW, y, plotW, rowH);
      }

      ctx.strokeStyle = isRoot
        ? isDark
          ? 'rgba(132, 168, 155, 0.30)'
          : 'rgba(78, 110, 100, 0.30)'
        : isDark
          ? 'rgba(200, 206, 203, 0.07)'
          : 'rgba(36, 40, 38, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(leftAxisW, y + rowH);
      ctx.lineTo(leftAxisW + plotW, y + rowH);
      ctx.stroke();

      if (pc === 0 || isRoot || m % 3 === 0) {
        ctx.fillStyle = isRoot
          ? isDark
            ? '#9EBFAF'
            : '#3B584F'
          : pc === 0
            ? isDark
              ? '#C8CECB'
              : '#3A403D'
            : isDark
              ? '#6A736E'
              : '#7C817E';
        ctx.font = '500 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(midiToNoteName(m), leftAxisW - 8, y + rowH / 2);
      }
    }

    // Vertical time grid
    ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.06)' : 'rgba(15, 23, 42, 0.06)';
    ctx.lineWidth = 1;
    for (let x = leftAxisW; x < leftAxisW + plotW; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }

    // Plot pitch curves
    if (pitchHistory.length > 1) {
      const maxPoints = 260;
      const stepX = plotW / maxPoints;
      const offsetIdx = maxPoints - pitchHistory.length;

      const midiToY = (midi: number) => {
        const clamped = Math.max(minMidi, Math.min(maxMidi, midi));
        return h - ((clamped - minMidi + 0.5) / span) * h;
      };

      // Raw pitch trace (Muted warm ochre)
      ctx.strokeStyle = isDark ? 'rgba(197, 163, 122, 0.88)' : 'rgba(143, 109, 70, 0.90)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      let drawingRaw = false;
      for (let i = 0; i < pitchHistory.length; i++) {
        const pt = pitchHistory[i];
        const x = leftAxisW + (offsetIdx + i) * stepX;
        if (pt.rawMidi !== null && pt.rawMidi >= minMidi && pt.rawMidi <= maxMidi) {
          const y = midiToY(pt.rawMidi);
          if (!drawingRaw) {
            ctx.moveTo(x, y);
            drawingRaw = true;
          } else {
            ctx.lineTo(x, y);
          }
        } else {
          drawingRaw = false;
        }
      }
      ctx.stroke();

      // Corrected pitch trace (Muted sage, dimmed when Bypass or A/B Before)
      ctx.strokeStyle =
        tuner.bypass || abMode === 'before'
          ? isDark
            ? 'rgba(152, 161, 156, 0.45)'
            : 'rgba(102, 108, 105, 0.45)'
          : isDark
            ? '#84A89B'
            : '#3F5D54';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      let drawingCorr = false;
      for (let i = 0; i < pitchHistory.length; i++) {
        const pt = pitchHistory[i];
        const x = leftAxisW + (offsetIdx + i) * stepX;
        if (pt.correctedMidi !== null && pt.correctedMidi >= minMidi && pt.correctedMidi <= maxMidi) {
          const y = midiToY(pt.correctedMidi);
          if (!drawingCorr) {
            ctx.moveTo(x, y);
            drawingCorr = true;
          } else {
            ctx.lineTo(x, y);
          }
        } else {
          drawingCorr = false;
        }
      }
      ctx.stroke();
    } else {
      ctx.fillStyle = isDark ? '#7E8782' : '#666C69';
      ctx.font = '500 13px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        'Натисніть «Запустити», щоб побачити криву пітчу в реальному часі',
        leftAxisW + plotW / 2,
        h / 2
      );
    }

    // Right margin: Live Cent Deviation Meter (-50¢ .. 0¢ .. +50¢)
    const meterX = leftAxisW + plotW;
    ctx.fillStyle = isDark ? '#141716' : '#E0DCD3';
    ctx.fillRect(meterX, 0, rightMeterW, h);
    ctx.strokeStyle = isDark ? 'rgba(200, 206, 203, 0.12)' : 'rgba(36, 40, 38, 0.14)';
    ctx.beginPath();
    ctx.moveTo(meterX, 0);
    ctx.lineTo(meterX, h);
    ctx.stroke();

    const midY = h / 2;
    ctx.strokeStyle = isDark ? 'rgba(132, 168, 155, 0.45)' : 'rgba(78, 110, 100, 0.45)';
    ctx.beginPath();
    ctx.moveTo(meterX + 8, midY);
    ctx.lineTo(meterX + rightMeterW - 8, midY);
    ctx.stroke();

    ctx.fillStyle = isDark ? '#7E8782' : '#636966';
    ctx.font = '500 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('+50¢', meterX + rightMeterW / 2, 16);
    ctx.fillText('0¢', meterX + rightMeterW / 2, midY - 8);
    ctx.fillText('-50¢', meterX + rightMeterW / 2, h - 12);

    if (telemetry.signalDetected) {
      const clampedCents = Math.max(-50, Math.min(50, telemetry.centError));
      const indicatorY = midY - (clampedCents / 50) * (h * 0.42);
      ctx.fillStyle =
        Math.abs(clampedCents) <= 10
          ? isDark
            ? '#84A89B'
            : '#4E6E64'
          : isDark
            ? '#C5A37A'
            : '#8F6D46';
      ctx.fillRect(meterX + 14, indicatorY - 3, rightMeterW - 28, 6);
    }

    ctx.restore();
  }, [abMode, isDark, pitchHistory, telemetry, tuner.bypass, tuner.customNoteMask, tuner.rootNote]);

  const recentNotes = capturedNotes.slice(-8).reverse();
  const rootLabel = NOTE_NAMES_SHARP[tuner.rootNote] ?? 'C';

  return (
    <section
      className={
        embedded
          ? 'flex flex-col min-w-0 bg-[#EAE7E0] dark:bg-[#181C1B]'
          : 'flex-1 flex flex-col min-w-0 bg-[#F2F0EB] dark:bg-[#1D2120] border border-[#C2BDB2] dark:border-[#333A37] rounded-xl overflow-hidden'
      }
    >
      {/* Workspace Transport & Source Toolbar (hidden when embedded in AutoTunePlugin) */}
      {!embedded && (
      <div className="px-4 py-3 border-b border-[#C6C1B6] dark:border-[#2E3432] bg-[#E6E2DA] dark:bg-[#1A1E1D] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-0.5 bg-white dark:bg-[#0B0E14] border border-slate-200 dark:border-slate-800 rounded-md">
            <StudioTooltip
              title="Демо-вокал"
              description="Вбудований синтетичний вокальний сигнал із вібрато та плавними відхиленнями, щоб перевірити роботу автотюну без мікрофона."
            >
              <button
                type="button"
                onClick={() => onChangeSourceMode('demo')}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sourceMode === 'demo'
                    ? 'bg-cyan-50 dark:bg-slate-800 text-cyan-700 dark:text-cyan-300'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Waves className="w-3.5 h-3.5" />
                Демо-вокал
              </button>
            </StudioTooltip>
            <StudioTooltip
              title="Живий мікрофон"
              description="Подає ваш голос із мікрофона в реальному часі через DSP-рушій. Обов'язково використовуйте навушники, щоб уникнути ехо."
            >
              <button
                type="button"
                onClick={() => onChangeSourceMode('mic')}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sourceMode === 'mic'
                    ? 'bg-cyan-50 dark:bg-slate-800 text-cyan-700 dark:text-cyan-300'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Mic className="w-3.5 h-3.5" />
                Мікрофон
              </button>
            </StudioTooltip>
            <StudioTooltip
              title="Завантажити аудіофайл"
              description="Відкриває WAV або MP3 з вашого ПК та програє його по колу через автотюн для зручного налаштування параметрів."
            >
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sourceMode === 'file'
                    ? 'bg-cyan-50 dark:bg-slate-800 text-cyan-700 dark:text-cyan-300'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                {loadedFileName ? loadedFileName.slice(0, 18) : 'Аудіофайл'}
              </button>
            </StudioTooltip>
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onUploadFile(file);
              }}
            />
          </div>

          <StudioTooltip
            title="Запуск аудіодвигуна"
            description="Вмикає або зупиняє обробку звуку, детектор нот (YIN), візуалізацію пітчу та аналізатор спектра."
          >
            <button
              type="button"
              onClick={onStartStop}
              className={`flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isRunning
                  ? 'bg-rose-50 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-500/40 hover:bg-rose-100 dark:hover:bg-rose-500/30'
                  : 'bg-cyan-600 dark:bg-cyan-500 text-white dark:text-slate-950 hover:bg-cyan-500 dark:hover:bg-cyan-400'
              }`}
            >
              {isRunning ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Зупинити
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Запустити двигун
                </>
              )}
            </button>
          </StudioTooltip>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <AbCompareSwitch
            mode={abMode}
            onToggle={onToggleAbMode}
            compact
            placement="bottom"
          />
          <StudioTooltip
            title="Bypass (Обхід автотюну)"
            description="Вимикає лише пітч-корекцію (залишаючи мастеринг). Для чесного порівняння всього ланцюга «До / Після» використовуйте кнопку A/B."
            tip="Натисніть Пробіл для автотюну або B для A/B."
          >
            <button
              type="button"
              onClick={onToggleBypass}
              className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tuner.bypass
                  ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/40 text-amber-800 dark:text-amber-300'
                  : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-300 hover:border-cyan-500'
              }`}
            >
              {tuner.bypass ? 'Bypass: Увімк (Сирий сигнал)' : 'Автотюн: Активний'}
            </button>
          </StudioTooltip>
          <StudioTooltip
            title="Очистити сесію"
            description="Скидає графік кривої пітчу та список захоплених нот для експорту в MIDI."
          >
            <button
              type="button"
              onClick={onClearSession}
              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </StudioTooltip>
        </div>
      </div>
      )}

      {/* Live Instrument Readout Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 border-b border-[#C6C1B6] dark:border-[#2E3432] bg-[#E4E0D8] dark:bg-[#1A1E1D]">
        <div className="px-4 py-2 border-r border-[#C6C1B6] dark:border-[#2E3432]">
          <div className="text-[11px] text-[#565C59] dark:text-[#98A19C]">
            <TooltipLabel
              label="Вхідна / Цільова нота"
              description="Охрова нота — те, що ви співаєте зараз; шавлієва — найближча правильна нота в обраній тональності."
              placement="bottom"
            />
          </div>
          <div className="mt-0.5 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-lg font-bold text-[#8F6D46] dark:text-[#C5A37A]">{telemetry.noteName}</span>
            <span className="text-[#7E8380] text-xs">→</span>
            <span className="text-lg font-bold text-[#3B584F] dark:text-[#9EBFAF]">{telemetry.targetNoteName}</span>
          </div>
        </div>

        <div className="px-4 py-2 border-r border-[#C6C1B6] dark:border-[#2E3432]">
          <div className="text-[11px] text-[#565C59] dark:text-[#98A19C]">
            <TooltipLabel
              label="Частота (YIN)"
              description="Основна частота (F0) вашого голосу в Герцах, визначена алгоритмом YIN у реальному часі."
              placement="bottom"
            />
          </div>
          <div className="mt-0.5 font-mono tabular-nums text-lg font-semibold text-[#242826] dark:text-[#E4E7E5]">
            {telemetry.detectedFreqHz > 0 ? telemetry.detectedFreqHz.toFixed(1) : '0.0'}
            <span className="text-xs text-[#5C625F] dark:text-[#8E9691] ml-1">Hz</span>
          </div>
        </div>

        <div className="px-4 py-2 border-r border-[#C6C1B6] dark:border-[#2E3432]">
          <div className="text-[11px] text-[#565C59] dark:text-[#98A19C]">
            <TooltipLabel
              label="Корекція (Cents)"
              description="Відхилення вашого голосу від ідеальної ноти в центах (1 півтон = 100 центів). Чим ближче до 0¢, тим точніше ви тримаєте ноту."
              placement="bottom"
            />
          </div>
          <div className="mt-0.5 font-mono tabular-nums text-lg font-semibold text-[#242826] dark:text-[#E4E7E5]">
            {telemetry.signalDetected
              ? `${telemetry.centError > 0 ? '+' : ''}${telemetry.centError.toFixed(1)}`
              : '0.0'}
            <span className="text-xs text-[#5C625F] dark:text-[#8E9691] ml-1">¢</span>
          </div>
        </div>

        <div className="px-4 py-2 border-r border-[#C6C1B6] dark:border-[#2E3432]">
          <div className="text-[11px] text-[#565C59] dark:text-[#98A19C]">
            <TooltipLabel
              label="Затримка (Буфер)"
              description="Загальна затримка обробки сигналу в мілісекундах залежно від обраного розміру буфера DSP."
              placement="bottom"
            />
          </div>
          <div className="mt-0.5 font-mono tabular-nums text-lg font-semibold text-[#3B584F] dark:text-[#9EBFAF]">
            {telemetry.latencyMs.toFixed(2)}
            <span className="text-xs text-[#5C625F] dark:text-[#8E9691] ml-1">мс</span>
          </div>
        </div>

        <div className="px-4 py-2">
          <div className="text-[11px] text-[#565C59] dark:text-[#98A19C]">
            <TooltipLabel
              label="Навантаження CPU"
              description="Оцінка ресурсів процесора на роботу аудіо-ворклета, аналіз YIN, формантні фільтри та мастеринг."
              placement="bottom"
            />
          </div>
          <div className="mt-0.5 font-mono tabular-nums text-lg font-semibold text-[#242826] dark:text-[#E4E7E5]">
            {telemetry.cpuLoadPercent.toFixed(1)}
            <span className="text-xs text-[#5C625F] dark:text-[#8E9691] ml-1">%</span>
          </div>
        </div>
      </div>

      {/* Real-Time Pitch Graph Canvas */}
      <div className={`relative ${embedded ? 'h-[268px]' : 'flex-1 min-h-[300px]'}`}>
        <canvas ref={canvasRef} className="w-full h-full block" />
        <div className="pointer-events-none absolute top-3 left-16 flex flex-wrap items-center gap-4 text-[11px] font-mono bg-[#F2F0EB]/90 dark:bg-[#161918]/85 px-2.5 py-1 rounded border border-[#C2BDB2] dark:border-[#303634]">
          <span className="text-[#8F6D46] dark:text-[#C5A37A]">― Вхідний пітч</span>
          <span className={abMode === 'before' ? 'text-[#767B78]' : 'text-[#3B584F] dark:text-[#9EBFAF]'}>
            {abMode === 'before'
              ? '― A/B До (Сирий сигнал)'
              : `― Виправлений (${rootLabel})`}
          </span>
          <span className="text-[#5C625F] dark:text-[#8E9691]">
            {telemetry.signalDetected ? `Сигнал (${telemetry.confidence}%)` : 'Очікування сигналу'}
          </span>
        </div>
      </div>

      {/* Signal Levels & Captured MIDI Notes Strip */}
      <div className="px-4 py-2.5 border-t border-[#C6C1B6] dark:border-[#2E3432] bg-[#E4E0D8] dark:bg-[#1A1E1D] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-6 font-mono text-xs tabular-nums">
          <div className="flex items-center gap-2">
            <span className="text-[#565C59] dark:text-[#98A19C]">Вхід</span>
            <div className="w-24 h-2 bg-[#CFCAC0] dark:bg-[#2A302E] rounded-sm overflow-hidden">
              <div
                className="h-full bg-[#8F6D46] dark:bg-[#C5A37A] transition-transform duration-75 origin-left"
                style={{
                  transform: `scaleX(${Math.max(0, Math.min(1, (telemetry.inputLevelDb + 60) / 60))})`,
                }}
              />
            </div>
            <span className="text-[#3A403D] dark:text-[#C8CECB] w-14 text-right">{telemetry.inputLevelDb} dB</span>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[#565C59] dark:text-[#98A19C]">Вихід</span>
            <div className="w-24 h-2 bg-[#CFCAC0] dark:bg-[#2A302E] rounded-sm overflow-hidden">
              <div
                className="h-full bg-[#4E6E64] dark:bg-[#84A89B] transition-transform duration-75 origin-left"
                style={{
                  transform: `scaleX(${Math.max(0, Math.min(1, (telemetry.outputLevelDb + 60) / 60))})`,
                }}
              />
            </div>
            <span className="text-[#3A403D] dark:text-[#C8CECB] w-14 text-right">{telemetry.outputLevelDb} dB</span>
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto text-xs text-[#565C59] dark:text-[#98A19C]">
          <span className="whitespace-nowrap shrink-0">Останні ноти:</span>
          {recentNotes.length === 0 ? (
            <span className="text-[#787D7A]">Поки не зафіксовано</span>
          ) : (
            <div className="flex items-center gap-2 font-mono tabular-nums text-[#2B302D] dark:text-[#DCE0DE]">
              {recentNotes.map((n, idx) => (
                <span key={n.id} className="whitespace-nowrap">
                  {idx > 0 && <span className="text-[#8E9390] mr-2">·</span>}
                  <span className="text-[#3B584F] dark:text-[#9EBFAF]">{n.noteName}</span>{' '}
                  <span className="text-[#727774]">({n.durationSec.toFixed(2)}s)</span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
