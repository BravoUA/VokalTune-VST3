import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle } from 'lucide-react';

interface StudioTooltipProps {
  title?: string;
  description: string;
  tip?: string;
  children: ReactNode;
  placement?: 'top' | 'bottom' | 'right';
  className?: string;
}

interface TooltipCoords {
  left: number;
  top: number;
  actualPlacement: 'top' | 'bottom' | 'right';
}

export function StudioTooltip({
  title,
  description,
  tip,
  children,
  placement = 'top',
  className = '',
}: StudioTooltipProps) {
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<TooltipCoords | null>(null);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 10;
    const estWidth = 280;
    const estHeight = 110;

    let actualPlacement = placement;

    if (actualPlacement === 'right' && rect.right + estWidth + margin > vw) {
      actualPlacement = 'top';
    }
    if (actualPlacement === 'top' && rect.top - estHeight - margin < 0) {
      actualPlacement = 'bottom';
    } else if (actualPlacement === 'bottom' && rect.bottom + estHeight + margin > vh) {
      actualPlacement = 'top';
    }

    let left = rect.left + rect.width / 2;
    let top = rect.top - 8;

    if (actualPlacement === 'bottom') {
      top = rect.bottom + 8;
    } else if (actualPlacement === 'right') {
      left = rect.right + 10;
      top = rect.top + rect.height / 2;
    }

    if (actualPlacement !== 'right') {
      const halfW = estWidth / 2;
      left = Math.max(halfW + margin, Math.min(vw - halfW - margin, left));
    }

    setCoords({ left, top, actualPlacement });
  }, [placement]);

  const handleOpen = () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      updatePosition();
      setOpen(true);
    }, 110);
  };

  const handleClose = () => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const onScrollOrResize = () => setOpen(false);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const transformClass =
    coords?.actualPlacement === 'top'
      ? '-translate-x-1/2 -translate-y-full'
      : coords?.actualPlacement === 'bottom'
        ? '-translate-x-1/2'
        : '-translate-y-1/2';

  return (
    <span
      ref={triggerRef}
      onMouseEnter={handleOpen}
      onMouseLeave={handleClose}
      onFocus={handleOpen}
      onBlur={handleClose}
      className={`inline-flex items-center ${className}`}
    >
      {children}
      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            style={{ left: coords.left, top: coords.top }}
            className={`fixed z-50 w-[280px] max-w-[calc(100vw-20px)] pointer-events-none px-3 py-2.5 rounded-lg bg-[#202423] dark:bg-[#141716] text-[#E4E7E5] border border-[#3B423F] dark:border-[#84A89B]/35 shadow-xl ${transformClass}`}
          >
            {title && (
              <div className="text-xs font-semibold text-[#9EBFAF] mb-1">
                {title}
              </div>
            )}
            <p className="text-[11px] leading-relaxed text-[#D0D5D2]">
              {description}
            </p>
            {tip && (
              <div className="mt-1.5 pt-1.5 border-t border-[#343B38] text-[10px] font-medium text-[#C5A37A] leading-snug">
                {tip}
              </div>
            )}
          </div>,
          document.body
        )}
    </span>
  );
}

interface TooltipLabelProps {
  label: string;
  title?: string;
  description: string;
  tip?: string;
  placement?: 'top' | 'bottom' | 'right';
  className?: string;
}

export function TooltipLabel({
  label,
  title,
  description,
  tip,
  placement = 'right',
  className = '',
}: TooltipLabelProps) {
  return (
    <StudioTooltip
      title={title ?? label}
      description={description}
      tip={tip}
      placement={placement}
    >
      <span
        tabIndex={0}
        className={`inline-flex items-center gap-1 border-b border-dotted border-slate-400/70 dark:border-slate-500/70 cursor-help focus:outline-none ${className}`}
      >
        <span>{label}</span>
        <HelpCircle className="w-3 h-3 text-slate-400 dark:text-slate-500 shrink-0" />
      </span>
    </StudioTooltip>
  );
}
