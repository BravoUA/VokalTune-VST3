import { Snowflake } from 'lucide-react';
import type { AbCompareMode, LiveTelemetry } from '../types/studio';
import { StudioTooltip } from './StudioTooltip';

interface CircularPitchMeterProps {
  telemetry: LiveTelemetry;
  bypass: boolean;
  abMode: AbCompareMode;
  hold: boolean;
  heldNoteName: string;
  heldTargetName: string;
  heldCents: number;
  onToggleHold: () => void;
}

const TOTAL_SEGMENTS = 48; // 24 left (-100..0), 24 right (0..+100)
const START_DEG = -132;
const END_DEG = 132;
const SPAN_DEG = END_DEG - START_DEG;

function polar(cx: number, cy: number, r: number, deg: number) {
  const rad = ((deg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function splitNote(full: string): { letter: string; octave: string } {
  if (!full || full === '—') return { letter: '—', octave: '' };
  const match = full.match(/^([A-G]#?)(-?\d+)$/);
  if (!match) return { letter: full, octave: '' };
  return { letter: match[1], octave: match[2] };
}

export function CircularPitchMeter({
  telemetry,
  bypass,
  abMode,
  hold,
  heldNoteName,
  heldTargetName,
  heldCents,
  onToggleHold,
}: CircularPitchMeterProps) {
  const isBypassed = bypass || abMode === 'before';
  const active = hold ? heldNoteName !== '—' : telemetry.signalDetected;
  const displayNote = hold
    ? isBypassed
      ? heldNoteName
      : heldTargetName
    : isBypassed
      ? telemetry.noteName
      : telemetry.targetNoteName;
  const rawNote = hold ? heldNoteName : telemetry.noteName;
  const cents = hold ? heldCents : telemetry.signalDetected ? telemetry.centError : 0;
  const clampedCents = Math.max(-100, Math.min(100, cents));
  const { letter, octave } = splitNote(active ? displayNote : '—');

  // How many segments from center (0) should be lit
  const half = TOTAL_SEGMENTS / 2;
  const litCount = active ? Math.round((Math.abs(clampedCents) / 100) * half) : 0;
  const isInTune = active && Math.abs(clampedCents) <= 12;

  const cx = 112;
  const cy = 112;
  const outerR = 90;
  const innerR = 71;
  const stepDeg = SPAN_DEG / TOTAL_SEGMENTS;

  const segments = Array.from({ length: TOTAL_SEGMENTS }, (_, i) => {
    const segCenterDeg = START_DEG + (i + 0.5) * stepDeg;
    const distFromCenter = i < half ? half - i : i - half + 1;
    const isRight = i >= half;
    const isLit =
      active &&
      ((clampedCents > 2 && isRight && distFromCenter <= litCount) ||
        (clampedCents < -2 && !isRight && distFromCenter <= litCount));
    const p1 = polar(cx, cy, innerR, segCenterDeg);
    const p2 = polar(cx, cy, outerR, segCenterDeg);
    return { i, p1, p2, isLit };
  });

  const labels: Array<{ val: number; text: string }> = [
    { val: -100, text: '-100' },
    { val: -75, text: '-75' },
    { val: -50, text: '-50' },
    { val: -25, text: '-25' },
    { val: 0, text: '0' },
    { val: 25, text: '+25' },
    { val: 50, text: '+50' },
    { val: 75, text: '+75' },
    { val: 100, text: '+100' },
  ];

  const inNorm = Math.max(0, Math.min(1, (telemetry.inputLevelDb + 60) / 60));
  const outNorm = Math.max(0, Math.min(1, (telemetry.outputLevelDb + 60) / 60));

  const accentStroke = isBypassed
    ? '#C5A37A'
    : Math.abs(clampedCents) > 38
      ? '#C5A37A'
      : '#84A89B';

  return (
    <div className="flex items-center justify-center gap-3.5 shrink-0">
      {/* Slim Vertical IN Level Meter */}
      <div className="hidden sm:flex flex-col items-center gap-1.5 h-[196px]">
        <span className="text-[10px] font-mono font-semibold text-[#565C59] dark:text-[#8E9691] tracking-wide">
          IN
        </span>
        <div className="relative flex-1 w-2.5 rounded-sm bg-[#1A1E1D] border border-[#2F3533] overflow-hidden p-[1px]">
          <div
            className="w-full h-full rounded-[1px] bg-[#C5A37A] origin-bottom transition-transform duration-75"
            style={{ transform: `scaleY(${inNorm})` }}
          />
        </div>
        <span className="text-[9px] font-mono tabular-nums text-[#636966] dark:text-[#7E8782] w-8 text-center">
          {telemetry.inputLevelDb <= -59 ? '-∞' : `${Math.round(telemetry.inputLevelDb)}`}
        </span>
      </div>

      {/* Main Circular Pitch Correction Dial */}
      <div className="relative w-[228px] h-[228px] sm:w-[244px] sm:h-[244px] flex items-center justify-center select-none">
        <svg viewBox="0 0 224 224" className="w-full h-full overflow-visible block">
          {/* Recessed dark matte bezel */}
          <circle
            cx={cx}
            cy={cy}
            r={99}
            fill="#1B1F1E"
            stroke="#303634"
            strokeWidth="1.5"
          />
          <circle
            cx={cx}
            cy={cy}
            r={66}
            fill="#151817"
            stroke="#272C2A"
            strokeWidth="1"
          />

          {/* Outer scale labels */}
          {labels.map((lbl) => {
            const deg = (lbl.val / 100) * (SPAN_DEG / 2);
            const pt = polar(cx, cy, lbl.val === 0 ? 110 : 112, deg);
            return (
              <text
                key={lbl.val}
                x={pt.x}
                y={pt.y}
                textAnchor="middle"
                dominantBaseline="middle"
                className="fill-[#545A57] dark:fill-[#8F9893] font-mono tabular-nums"
                fontSize="9.2"
                fontWeight={lbl.val === 0 ? '600' : '500'}
              >
                {lbl.text}
              </text>
            );
          })}

          {/* Segmented cent arc */}
          {segments.map((seg) => (
            <line
              key={seg.i}
              x1={seg.p1.x}
              y1={seg.p1.y}
              x2={seg.p2.x}
              y2={seg.p2.y}
              stroke={seg.isLit ? accentStroke : '#303634'}
              strokeWidth="3.1"
              strokeLinecap="butt"
            />
          ))}

          {/* Crisp 0¢ center reference tick */}
          <line
            x1={cx}
            y1={cy - innerR + 1}
            x2={cx}
            y2={cy - outerR - 2}
            stroke={isInTune && !isBypassed ? '#9EBFAF' : '#D5D8D6'}
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </svg>

        {/* Center Note Readout & Hold Button */}
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
          <div className="mt-2 flex items-baseline justify-center font-mono tabular-nums leading-none">
            <span
              className={`text-5xl font-semibold tracking-tight transition-colors ${
                !active
                  ? 'text-[#5C6460]'
                  : isBypassed
                    ? 'text-[#C5A37A]'
                    : 'text-[#9EBFAF]'
              }`}
            >
              {letter}
            </span>
            {octave && (
              <span className="text-lg font-medium text-[#8B9490] ml-0.5">
                {octave}
              </span>
            )}
          </div>

          <div className="mt-1.5 text-[11px] font-mono tabular-nums text-[#9BA49F] h-4">
            {active
              ? `${cents > 0 ? '+' : ''}${cents.toFixed(0)}¢${
                  rawNote !== displayNote && rawNote !== '—' ? ` · ${rawNote}` : ''
                }`
              : 'Очікування'}
          </div>

          <StudioTooltip
            title="Hold (Зафіксувати ноту)"
            description="Заморожує поточну розпізнану ноту та відхилення в центах на циферблаті, щоб зручно роздивитися результат."
            placement="bottom"
            className="pointer-events-auto mt-2"
          >
            <button
              type="button"
              onClick={onToggleHold}
              aria-pressed={hold}
              className={`flex flex-col items-center gap-0.5 px-2.5 py-1 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                hold
                  ? 'text-[#9EBFAF] bg-[#84A89B]/15'
                  : 'text-[#7F8883] hover:text-[#C8CECB]'
              }`}
            >
              <span>Hold</span>
              <Snowflake className="w-3.5 h-3.5" />
            </button>
          </StudioTooltip>
        </div>
      </div>

      {/* Slim Vertical OUT Level Meter */}
      <div className="hidden sm:flex flex-col items-center gap-1.5 h-[196px]">
        <span className="text-[10px] font-mono font-semibold text-[#565C59] dark:text-[#8E9691] tracking-wide">
          OUT
        </span>
        <div className="relative flex-1 w-2.5 rounded-sm bg-[#1A1E1D] border border-[#2F3533] overflow-hidden p-[1px]">
          <div
            className={`w-full h-full rounded-[1px] origin-bottom transition-transform duration-75 ${
              isBypassed ? 'bg-[#C5A37A]' : 'bg-[#84A89B]'
            }`}
            style={{ transform: `scaleY(${outNorm})` }}
          />
        </div>
        <span className="text-[9px] font-mono tabular-nums text-[#636966] dark:text-[#7E8782] w-8 text-center">
          {telemetry.outputLevelDb <= -59 ? '-∞' : `${Math.round(telemetry.outputLevelDb)}`}
        </span>
      </div>
    </div>
  );
}
