import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { VokalTuneDspEngine } from '../audio/dspEngine';
import { freqToMidiFloat, midiToNoteName } from '../audio/musicTheory';
import type { LiveTelemetry } from '../types/studio';
import { StudioTooltip, TooltipLabel } from './StudioTooltip';

interface SpectrumAnalyzerProps {
  isDark: boolean;
  engine: VokalTuneDspEngine;
  isRunning: boolean;
  telemetry: LiveTelemetry;
}

type SpectrumViewMode = 'both' | 'output' | 'input';

const MIN_FREQ = 40;
const MAX_FREQ = 16000;
const GRID_FREQS = [60, 125, 250, 500, 1000, 2000, 4000, 8000, 12000];
const GRID_DBS = [-20, -40, -60, -80];

function formatFreqLabel(hz: number): string {
  if (hz >= 1000) {
    const k = hz / 1000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return `${hz}`;
}

function freqToX(freq: number, left: number, width: number): number {
  const clamped = Math.max(MIN_FREQ, Math.min(MAX_FREQ, freq));
  const norm = Math.log10(clamped / MIN_FREQ) / Math.log10(MAX_FREQ / MIN_FREQ);
  return left + norm * width;
}

function xToFreq(x: number, left: number, width: number): number {
  const norm = Math.max(0, Math.min(1, (x - left) / width));
  return MIN_FREQ * Math.pow(MAX_FREQ / MIN_FREQ, norm);
}

export function SpectrumAnalyzer({
  isDark,
  engine,
  isRunning,
  telemetry,
}: SpectrumAnalyzerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const inputBinsRef = useRef<Uint8Array<ArrayBuffer>>(
    new Uint8Array(new ArrayBuffer(1024))
  );
  const outputBinsRef = useRef<Uint8Array<ArrayBuffer>>(
    new Uint8Array(new ArrayBuffer(1024))
  );
  const peakHoldRef = useRef<Float32Array<ArrayBuffer>>(
    new Float32Array(new ArrayBuffer(1024 * 4))
  );

  const [viewMode, setViewMode] = useState<SpectrumViewMode>('both');
  const [peakHoldEnabled, setPeakHoldEnabled] = useState(true);
  const [hoverInfo, setHoverInfo] = useState<{
    freqHz: number;
    noteName: string;
    db: number;
    x: number;
    y: number;
  } | null>(null);

  const telemetryRef = useRef(telemetry);
  telemetryRef.current = telemetry;

  const resetPeaks = () => {
    peakHoldRef.current.fill(0);
  };

  useEffect(() => {
    let rafId = 0;

    const draw = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const dpr = window.devicePixelRatio || 1;
          const rect = canvas.getBoundingClientRect();
          if (
            rect.width > 0 &&
            rect.height > 0 &&
            (canvas.width !== Math.floor(rect.width * dpr) ||
              canvas.height !== Math.floor(rect.height * dpr))
          ) {
            canvas.width = Math.floor(rect.width * dpr);
            canvas.height = Math.floor(rect.height * dpr);
          }

          const w = rect.width;
          const h = rect.height;
          if (w > 0 && h > 0) {
            ctx.save();
            ctx.scale(dpr, dpr);

            const padLeft = 42;
            const padRight = 14;
            const padTop = 10;
            const padBottom = 22;
            const plotW = Math.max(80, w - padLeft - padRight);
            const plotH = Math.max(60, h - padTop - padBottom);

            ctx.fillStyle = isDark ? '#181C1B' : '#EAE7E0';
            ctx.fillRect(0, 0, w, h);

            const { sampleRate, binCount, minDb, maxDb } = engine.getFrequencySpectrum(
              inputBinsRef.current,
              outputBinsRef.current
            );

            ctx.font = '500 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            for (const db of GRID_DBS) {
              const norm = (db - minDb) / (maxDb - minDb);
              const y = padTop + (1 - norm) * plotH;
              ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.09)' : 'rgba(15, 23, 42, 0.08)';
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(padLeft, y);
              ctx.lineTo(padLeft + plotW, y);
              ctx.stroke();

              ctx.fillStyle = '#64748b';
              ctx.fillText(`${db}`, padLeft - 6, y);
            }

            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            for (const hz of GRID_FREQS) {
              const x = freqToX(hz, padLeft, plotW);
              ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.09)' : 'rgba(15, 23, 42, 0.08)';
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(x, padTop);
              ctx.lineTo(x, padTop + plotH);
              ctx.stroke();

              ctx.fillStyle = '#64748b';
              ctx.fillText(formatFreqLabel(hz), x, padTop + plotH + 5);
            }

            const formants = engine.getFormantCentersHz();
            formants.forEach((fHz, idx) => {
              if (fHz < MIN_FREQ || fHz > MAX_FREQ) return;
              const fx = freqToX(fHz, padLeft, plotW);
              ctx.save();
              ctx.setLineDash([3, 3]);
              ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.25)' : 'rgba(100, 116, 139, 0.35)';
              ctx.beginPath();
              ctx.moveTo(fx, padTop);
              ctx.lineTo(fx, padTop + plotH);
              ctx.stroke();
              ctx.restore();

              ctx.fillStyle = isDark ? '#94a3b8' : '#475569';
              ctx.font = '500 9px "JetBrains Mono", monospace';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'top';
              ctx.fillText(`F${idx + 1}`, fx, padTop + 2);
            });

            const t = telemetryRef.current;
            if (t.signalDetected && t.detectedFreqHz >= MIN_FREQ && t.detectedFreqHz <= MAX_FREQ) {
              const f0x = freqToX(t.detectedFreqHz, padLeft, plotW);
              ctx.strokeStyle = isDark ? 'rgba(197, 163, 122, 0.6)' : 'rgba(143, 109, 70, 0.65)';
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(f0x, padTop);
              ctx.lineTo(f0x, padTop + plotH);
              ctx.stroke();

              ctx.fillStyle = isDark ? '#C5A37A' : '#8F6D46';
              ctx.font = '600 10px "JetBrains Mono", monospace';
              ctx.textAlign = 'left';
              ctx.textBaseline = 'top';
              ctx.fillText(
                `F0 ${t.detectedFreqHz.toFixed(0)} Hz`,
                Math.min(padLeft + plotW - 76, f0x + 4),
                padTop + 14
              );
            }

            const nyquist = sampleRate / 2;
            const pixelSteps = Math.max(40, Math.floor(plotW));

            const sampleBinMagnitude = (bins: Uint8Array<ArrayBuffer>, freqHz: number): number => {
              const exactBin = (freqHz / nyquist) * (binCount - 1);
              const i0 = Math.max(0, Math.min(binCount - 1, Math.floor(exactBin)));
              const i1 = Math.max(0, Math.min(binCount - 1, i0 + 1));
              const frac = exactBin - i0;
              return (bins[i0] * (1 - frac) + bins[i1] * frac) / 255;
            };

            if (viewMode === 'both' || viewMode === 'input') {
              ctx.beginPath();
              for (let px = 0; px <= pixelSteps; px++) {
                const x = padLeft + (px / pixelSteps) * plotW;
                const freq = xToFreq(x, padLeft, plotW);
                const val = sampleBinMagnitude(inputBinsRef.current, freq);
                const y = padTop + (1 - val) * plotH;
                if (px === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.strokeStyle =
                viewMode === 'input'
                  ? isDark
                    ? 'rgba(197, 163, 122, 0.92)'
                    : 'rgba(143, 109, 70, 0.92)'
                  : isDark
                    ? 'rgba(197, 163, 122, 0.52)'
                    : 'rgba(143, 109, 70, 0.58)';
              ctx.lineWidth = viewMode === 'input' ? 2 : 1.3;
              ctx.stroke();

              if (viewMode === 'input') {
                ctx.lineTo(padLeft + plotW, padTop + plotH);
                ctx.lineTo(padLeft, padTop + plotH);
                ctx.closePath();
                const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
                grad.addColorStop(0, 'rgba(197, 163, 122, 0.24)');
                grad.addColorStop(1, 'rgba(197, 163, 122, 0.01)');
                ctx.fillStyle = grad;
                ctx.fill();
              }
            }

            if (viewMode === 'both' || viewMode === 'output') {
              ctx.beginPath();
              for (let px = 0; px <= pixelSteps; px++) {
                const x = padLeft + (px / pixelSteps) * plotW;
                const freq = xToFreq(x, padLeft, plotW);
                const val = sampleBinMagnitude(outputBinsRef.current, freq);
                const y = padTop + (1 - val) * plotH;
                if (px === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.strokeStyle = isDark ? '#84A89B' : '#3F5D54';
              ctx.lineWidth = 1.8;
              ctx.stroke();

              ctx.lineTo(padLeft + plotW, padTop + plotH);
              ctx.lineTo(padLeft, padTop + plotH);
              ctx.closePath();
              const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
              grad.addColorStop(0, isDark ? 'rgba(132, 168, 155, 0.26)' : 'rgba(78, 110, 100, 0.20)');
              grad.addColorStop(1, 'rgba(132, 168, 155, 0.02)');
              ctx.fillStyle = grad;
              ctx.fill();
            }

            if (peakHoldEnabled) {
              const targetBins =
                viewMode === 'input' ? inputBinsRef.current : outputBinsRef.current;
              const peaks = peakHoldRef.current;
              for (let i = 0; i < binCount; i++) {
                const v = targetBins[i] / 255;
                if (v > peaks[i]) {
                  peaks[i] = v;
                } else {
                  peaks[i] = Math.max(0, peaks[i] - 0.0022);
                }
              }

              ctx.beginPath();
              for (let px = 0; px <= pixelSteps; px++) {
                const x = padLeft + (px / pixelSteps) * plotW;
                const freq = xToFreq(x, padLeft, plotW);
                const exactBin = (freq / nyquist) * (binCount - 1);
                const idx = Math.max(0, Math.min(binCount - 1, Math.round(exactBin)));
                const val = peaks[idx];
                const y = padTop + (1 - val) * plotH;
                if (px === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.strokeStyle = isDark ? 'rgba(226, 232, 240, 0.35)' : 'rgba(15, 23, 42, 0.30)';
              ctx.lineWidth = 1;
              ctx.stroke();
            }

            ctx.strokeStyle = isDark ? 'rgba(30, 41, 59, 0.9)' : 'rgba(203, 213, 225, 0.9)';
            ctx.lineWidth = 1;
            ctx.strokeRect(padLeft, padTop, plotW, plotH);

            ctx.restore();
          }
        }
      }

      if (isRunning) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    draw();
    if (isRunning) {
      rafId = window.requestAnimationFrame(draw);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [engine, isDark, isRunning, peakHoldEnabled, viewMode]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const padLeft = 42;
    const padRight = 14;
    const padTop = 10;
    const padBottom = 22;
    const plotW = Math.max(80, rect.width - padLeft - padRight);
    const plotH = Math.max(60, rect.height - padTop - padBottom);

    if (x < padLeft || x > padLeft + plotW || y < padTop || y > padTop + plotH) {
      setHoverInfo(null);
      return;
    }

    const freqHz = xToFreq(x, padLeft, plotW);
    const midiFloat = freqToMidiFloat(freqHz);
    const noteName = midiToNoteName(midiFloat);
    const normY = 1 - (y - padTop) / plotH;
    const db = -90 + normY * 80;

    setHoverInfo({ freqHz, noteName, db, x, y });
  };

  return (
    <section className="bg-[#F2F0EB] dark:bg-[#1D2120] border border-[#C2BDB2] dark:border-[#333A37] rounded-xl overflow-hidden">
      <div className="px-4 py-2.5 border-b border-[#C6C1B6] dark:border-[#2E3432] bg-[#E6E2DA] dark:bg-[#1A1E1D] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-sm font-semibold text-[#242826] dark:text-[#E4E7E5]">
            <TooltipLabel
              label="Частотний аналізатор спектра (FFT 2048)"
              description="Показує розподіл енергії голосу за частотами в реальному часі: низи (100–250 Hz), основні тони (F0) та форманти/яскравість (F1–F3). Наведіть на графік, щоб побачити точну частоту й ноту."
              placement="top"
            />
          </h2>
          <span className="text-xs font-mono text-[#5C625F] dark:text-[#8E9691] tabular-nums">
            40 Hz – 16 kHz
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-0.5 bg-[#F2F0EB] dark:bg-[#161918] border border-[#C2BDB2] dark:border-[#303634] rounded-md">
            {(
              [
                ['both', 'Вхід + Вихід', 'Показує накладання сирого вхідного сигналу (охровий) та обробленого (шавлієвий).'],
                ['output', 'Тільки Вихід', 'Показує лише фінальний спектр після автотюну та мастерингу.'],
                ['input', 'Тільки Вхід', 'Показує чистий сигнал із мікрофона/файлу до обробки.'],
              ] as Array<[SpectrumViewMode, string, string]>
            ).map(([mode, label, desc]) => (
              <StudioTooltip key={mode} title={label} description={desc}>
                <button
                  type="button"
                  onClick={() => setViewMode(mode)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    viewMode === mode
                      ? 'bg-[#E3EBE8] dark:bg-[#84A89B]/20 text-[#2D473F] dark:text-[#CFE0DA]'
                      : 'text-[#5C625F] dark:text-[#8E9691] hover:text-[#242826] dark:hover:text-[#E4E7E5]'
                  }`}
                >
                  {label}
                </button>
              </StudioTooltip>
            ))}
          </div>

          <StudioTooltip
            title="Peak Hold (Фіксація піків)"
            description="Малює верхню «пам'ятну» лінію максимальних сплесків частот, щоб легко помітити різкі резонанси або сибілянти (с/ш)."
          >
            <button
              type="button"
              onClick={() => setPeakHoldEnabled((prev) => !prev)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                peakHoldEnabled
                  ? 'bg-[#E3EBE8] dark:bg-[#84A89B]/15 border-[#B2C6BF] dark:border-[#84A89B]/40 text-[#2D473F] dark:text-[#CFE0DA]'
                  : 'bg-[#F2F0EB] dark:bg-[#232826] border-[#BEB9AE] dark:border-[#383F3C] text-[#5C625F] dark:text-[#8E9691]'
              }`}
            >
              Peak Hold
            </button>
          </StudioTooltip>

          <StudioTooltip
            title="Скинути лінію піків"
            description="Очищає накопичену лінію максимальних значень (Peak Hold)."
          >
            <button
              type="button"
              onClick={resetPeaks}
              className="p-1 text-[#5C625F] dark:text-[#8E9691] hover:text-[#242826] dark:hover:text-[#E4E7E5] bg-[#F2F0EB] dark:bg-[#232826] border border-[#BEB9AE] dark:border-[#383F3C] rounded transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </StudioTooltip>
        </div>
      </div>

      <div className="relative h-48">
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverInfo(null)}
          className="w-full h-full block cursor-crosshair"
        />

        <div className="pointer-events-none absolute top-2 right-4 flex items-center gap-3 text-[11px] font-mono bg-[#F2F0EB]/90 dark:bg-[#161918]/85 px-2.5 py-1 rounded border border-[#C2BDB2] dark:border-[#303634]">
          {(viewMode === 'both' || viewMode === 'input') && (
            <span className="text-[#8F6D46] dark:text-[#C5A37A]">― Вхід (Pre-DSP)</span>
          )}
          {(viewMode === 'both' || viewMode === 'output') && (
            <span className="text-[#3B584F] dark:text-[#9EBFAF]">― Вихід (Post-DSP)</span>
          )}
        </div>

        {hoverInfo && (
          <div className="pointer-events-none absolute bottom-7 right-4 text-[11px] font-mono tabular-nums bg-[#F2F0EB]/95 dark:bg-[#161918]/90 text-[#242826] dark:text-[#E4E7E5] px-2.5 py-1 rounded border border-[#C2BDB2] dark:border-[#303634]">
            {hoverInfo.freqHz >= 1000
              ? `${(hoverInfo.freqHz / 1000).toFixed(2)} kHz`
              : `${hoverInfo.freqHz.toFixed(0)} Hz`}{' '}
            · {hoverInfo.noteName} · {hoverInfo.db.toFixed(1)} dB
          </div>
        )}
      </div>
    </section>
  );
}
