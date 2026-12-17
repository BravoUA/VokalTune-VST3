import { useId, useRef, useState } from 'react';
import { StudioTooltip } from './StudioTooltip';

interface RotaryKnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  size?: 'sm' | 'md' | 'lg';
  bipolar?: boolean;
  disabled?: boolean;
  formatValue: (val: number) => string;
  tooltipTitle?: string;
  tooltipDescription?: string;
  tooltipTip?: string;
  onChange: (next: number) => void;
  /** Optional tiny power toggle positioned at the left of the label (e.g. Formant Preserve) */
  toggleActive?: boolean;
  onToggle?: () => void;
}

const START_ANGLE = -135;
const END_ANGLE = 135;
const SWEEP = END_ANGLE - START_ANGLE;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  if (Math.abs(endAngle - startAngle) < 0.2) return '';
  const a0 = Math.min(startAngle, endAngle);
  const a1 = Math.max(startAngle, endAngle);
  const start = polarToCartesian(cx, cy, r, a1);
  const end = polarToCartesian(cx, cy, r, a0);
  const largeArc = a1 - a0 <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

const SIZE_MAP = {
  sm: { box: 48, arcR: 20, capR: 15.5, stroke: 2.4, labelCls: 'text-[11px]', valCls: 'text-[10px]' },
  md: { box: 96, arcR: 41, capR: 32, stroke: 3.2, labelCls: 'text-xs', valCls: 'text-[11px]' },
  lg: { box: 112, arcR: 48, capR: 38, stroke: 3.6, labelCls: 'text-xs font-semibold', valCls: 'text-xs' },
} as const;

export function RotaryKnob({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue,
  size = 'md',
  bipolar = false,
  disabled = false,
  formatValue,
  tooltipTitle,
  tooltipDescription,
  tooltipTip,
  onChange,
  toggleActive,
  onToggle,
}: RotaryKnobProps) {
  const uid = useId();
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ y: number; value: number } | null>(null);

  const dims = SIZE_MAP[size];
  const center = dims.box / 2;
  const clamped = Math.max(min, Math.min(max, value));
  const norm = max > min ? (clamped - min) / (max - min) : 0;
  const angle = START_ANGLE + norm * SWEEP;

  const snap = (raw: number) => {
    const c = Math.max(min, Math.min(max, raw));
    const snapped = Math.round((c - min) / step) * step + min;
    const decimals = step < 1 ? Math.max(1, String(step).split('.')[1]?.length ?? 1) : 0;
    return Number(Math.max(min, Math.min(max, snapped)).toFixed(decimals));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    dragStartRef.current = { y: e.clientY, value: clamped };
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !dragStartRef.current || disabled) return;
    const dy = dragStartRef.current.y - e.clientY;
    const sensitivity = e.shiftKey ? 520 : size === 'sm' ? 140 : 175;
    const delta = (dy / sensitivity) * (max - min);
    const next = snap(dragStartRef.current.value + delta);
    if (next !== value) onChange(next);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    setDragging(false);
    dragStartRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    const dir = e.deltaY < 0 ? 1 : -1;
    const mult = e.shiftKey ? 1 : (max - min) / step > 80 ? 2 : 1;
    const next = snap(clamped + dir * step * mult);
    if (next !== value) onChange(next);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    let delta = 0;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') delta = step;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') delta = -step;
    else if (e.key === 'PageUp') delta = step * 10;
    else if (e.key === 'PageDown') delta = -step * 10;
    else if (e.key === 'Home') {
      e.preventDefault();
      onChange(min);
      return;
    } else if (e.key === 'End') {
      e.preventDefault();
      onChange(max);
      return;
    } else return;
    e.preventDefault();
    onChange(snap(clamped + delta));
  };

  const handleDoubleClick = () => {
    if (disabled || defaultValue === undefined) return;
    onChange(snap(defaultValue));
  };

  const trackPath = describeArc(center, center, dims.arcR, START_ANGLE, END_ANGLE);
  const zeroNorm = bipolar && min < 0 && max > 0 ? (0 - min) / (max - min) : 0;
  const zeroAngle = START_ANGLE + zeroNorm * SWEEP;
  const activePath = bipolar
    ? describeArc(center, center, dims.arcR, zeroAngle, angle)
    : describeArc(center, center, dims.arcR, START_ANGLE, angle);

  const isNegative = bipolar && clamped < 0;
  const isMuted = disabled || (toggleActive !== undefined && !toggleActive);

  // Tick dot endpoints on the outer ring for md/lg knobs
  const tickCount = size === 'sm' ? 0 : 11;
  const ticks = Array.from({ length: tickCount }, (_, i) => {
    const a = START_ANGLE + (i / (tickCount - 1)) * SWEEP;
    const p1 = polarToCartesian(center, center, dims.arcR + 3, a);
    const p2 = polarToCartesian(center, center, dims.arcR + (i === 0 || i === 5 || i === 10 ? 6 : 4.6), a);
    return { p1, p2, major: i === 0 || i === 5 || i === 10 };
  });

  const knobBody = (
    <div
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={clamped}
      aria-valuetext={formatValue(clamped)}
      aria-disabled={disabled}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onWheel={handleWheel}
      onKeyDown={handleKeyDown}
      onDoubleClick={handleDoubleClick}
      className={`relative select-none touch-none rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4E6E64] dark:focus-visible:ring-[#84A89B] ${
        disabled ? 'opacity-45 cursor-not-allowed' : dragging ? 'cursor-grabbing' : 'cursor-ns-resize'
      }`}
      style={{ width: dims.box + (size === 'sm' ? 0 : 12), height: dims.box + (size === 'sm' ? 0 : 12) }}
    >
      <svg
        width="100%"
        height="100%"
        viewBox={`${size === 'sm' ? 0 : -6} ${size === 'sm' ? 0 : -6} ${dims.box + (size === 'sm' ? 0 : 12)} ${dims.box + (size === 'sm' ? 0 : 12)}`}
        className="overflow-visible block"
      >
        <defs>
          <radialGradient id={`cap-${uid}`} cx="36%" cy="28%" r="72%">
            <stop offset="0%" stopColor="#424846" />
            <stop offset="58%" stopColor="#2A2F2D" />
            <stop offset="100%" stopColor="#1D2120" />
          </radialGradient>
          <filter id={`shadow-${uid}`} x="-25%" y="-25%" width="150%" height="160%">
            <feDropShadow dx="0" dy={size === 'sm' ? '2' : '5'} stdDeviation={size === 'sm' ? '1.8' : '4'} floodColor="#0F1211" floodOpacity="0.34" />
          </filter>
        </defs>

        {/* Subtle perimeter ticks */}
        {ticks.map((t, idx) => (
          <line
            key={idx}
            x1={t.p1.x}
            y1={t.p1.y}
            x2={t.p2.x}
            y2={t.p2.y}
            strokeWidth={t.major ? 1.2 : 0.9}
            className="stroke-[#8E897E] dark:stroke-[#4F5753]"
            strokeLinecap="round"
          />
        ))}

        {/* Background arc track */}
        <path
          d={trackPath}
          fill="none"
          strokeWidth={dims.stroke}
          strokeLinecap="round"
          className="stroke-[#B6B1A6] dark:stroke-[#363D3A]"
        />

        {/* Active value arc */}
        {activePath && !isMuted && (
          <path
            d={activePath}
            fill="none"
            strokeWidth={dims.stroke}
            strokeLinecap="round"
            className={
              isNegative
                ? 'stroke-[#8F6D46] dark:stroke-[#C5A37A]'
                : 'stroke-[#4E6E64] dark:stroke-[#84A89B]'
            }
          />
        )}

        {/* Knob matte anodized cap */}
        <g filter={`url(#shadow-${uid})`}>
          <circle
            cx={center}
            cy={center}
            r={dims.capR}
            fill={`url(#cap-${uid})`}
            stroke="#171A19"
            strokeWidth="1"
          />
          <circle
            cx={center}
            cy={center}
            r={dims.capR - 1.5}
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="0.9"
          />
        </g>

        {/* Rotating pointer line */}
        <g transform={`rotate(${angle} ${center} ${center})`}>
          <line
            x1={center}
            y1={center - dims.capR + (size === 'sm' ? 2.5 : 4)}
            x2={center}
            y2={center - dims.capR + (size === 'sm' ? 7 : 12.5)}
            strokeWidth={size === 'sm' ? 2 : 2.6}
            strokeLinecap="round"
            stroke={isMuted ? '#7A817D' : '#ECEAE4'}
          />
        </g>
      </svg>
    </div>
  );

  return (
    <div className="flex flex-col items-center gap-1 min-w-0">
      <div className="flex items-center gap-1">
        {onToggle && (
          <button
            type="button"
            onClick={onToggle}
            aria-pressed={toggleActive}
            title={toggleActive ? 'Вимкнути' : 'Увімкнути'}
            className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
              toggleActive
                ? 'bg-[#4E6E64] dark:bg-[#84A89B] border-[#3F5B52] dark:border-[#96B7AB]'
                : 'bg-transparent border-[#8B867B] dark:border-[#5D6662]'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                toggleActive ? 'bg-[#F4F2EC] dark:bg-[#161918]' : 'bg-transparent'
              }`}
            />
          </button>
        )}
        <span className={`${dims.labelCls} text-[#3B403D] dark:text-[#C8CECB] font-medium whitespace-nowrap leading-none`}>
          {label}
        </span>
      </div>

      {tooltipDescription ? (
        <StudioTooltip
          title={tooltipTitle ?? label}
          description={tooltipDescription}
          tip={tooltipTip ?? 'Тягніть вгору/вниз · Shift — точно · Подвійний клік — скинути.'}
          placement="top"
        >
          {knobBody}
        </StudioTooltip>
      ) : (
        knobBody
      )}

      <span
        className={`${dims.valCls} font-mono tabular-nums font-semibold leading-none whitespace-nowrap ${
          isMuted
            ? 'text-[#767B78] dark:text-[#6E7672]'
            : isNegative
              ? 'text-[#8F6D46] dark:text-[#C5A37A]'
              : 'text-[#3B584F] dark:text-[#9EBFAF]'
        }`}
      >
        {formatValue(clamped)}
      </span>
    </div>
  );
}
