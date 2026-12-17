import { ArrowLeftRight } from 'lucide-react';
import type { AbCompareMode } from '../types/studio';
import { StudioTooltip } from './StudioTooltip';

interface AbCompareSwitchProps {
  mode: AbCompareMode;
  onToggle: () => void;
  compact?: boolean;
  placement?: 'top' | 'bottom' | 'right';
}

export function AbCompareSwitch({
  mode,
  onToggle,
  compact = false,
  placement = 'bottom',
}: AbCompareSwitchProps) {
  const isBefore = mode === 'before';

  return (
    <StudioTooltip
      title="A/B порівняння «До / Після» (Клавіша B)"
      description="Миттєво та без клацань перемикає звук між повністю необробленим сигналом (A · До) та сигналом після всього ланцюга (B · Тюнер + Форманти + 5 модулів мастерингу)."
      tip="Натискайте кнопку або клавішу B, щоб чесно оцінити різницю на слух."
      placement={placement}
    >
      <button
        type="button"
        onClick={(e) => {
          e.currentTarget.blur();
          onToggle();
        }}
        aria-pressed={isBefore}
        className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer select-none ${
          isBefore
            ? 'bg-[#EFE8DD] dark:bg-[#C5A37A]/20 text-[#6F5231] dark:text-[#DFC4A3] border-[#C5AB89] dark:border-[#C5A37A]/45 hover:bg-[#E7DECF]'
            : 'bg-[#F2F0EB] dark:bg-[#232826] text-[#2B302D] dark:text-[#DCE0DE] border-[#B8B3A7] dark:border-[#3A413E] hover:border-[#4E6E64] dark:hover:border-[#84A89B]'
        }`}
      >
        <span
          className={`inline-flex items-center justify-center w-4 h-4 rounded text-[10px] font-mono font-bold ${
            isBefore
              ? 'bg-[#8F6D46] dark:bg-[#C5A37A] text-[#F4F2EC] dark:text-[#161918]'
              : 'bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817]'
          }`}
        >
          {isBefore ? 'A' : 'B'}
        </span>
        <ArrowLeftRight className="w-3 h-3 opacity-75 shrink-0" />
        <span>
          {compact
            ? isBefore
              ? 'До (Сирий)'
              : 'Після'
            : isBefore
              ? 'A/B: До (Сирий сигнал)'
              : 'A/B: Після (Увесь ланцюг)'}
        </span>
      </button>
    </StudioTooltip>
  );
}
