import type { NavigationView } from '../types/studio';
import { StudioTooltip } from './StudioTooltip';

interface TopBarProps {
  activeView: NavigationView;
  onSelectView: (view: NavigationView) => void;
  onQuickExportMidi: () => void;
  capturedNotesCount: number;
}

const NAV_ITEMS: Array<{ id: NavigationView; label: string }> = [
  { id: 'tuner', label: 'Тюнер і Пітч' },
  { id: 'mastering', label: 'Майстеринг' },
  { id: 'reaper', label: 'REAPER / Плагін' },
  { id: 'cloud', label: 'Хмарні пресети' },
];

export function TopBar({
  activeView,
  onSelectView,
  onQuickExportMidi,
  capturedNotesCount,
}: TopBarProps) {
  return (
    <header className="h-14 border-b border-[#C6C1B6] dark:border-[#2C3230] bg-[#F2F0EB] dark:bg-[#191D1C] px-6 flex items-center justify-between gap-8">
      <a
        href="#tuner"
        onClick={(e) => {
          e.preventDefault();
          onSelectView('tuner');
        }}
        className="flex items-baseline gap-2 whitespace-nowrap shrink-0"
      >
        <span className="text-base font-bold tracking-tight text-[#242826] dark:text-[#E4E7E5]">
          BravoUA
        </span>
        <span className="text-xs font-semibold tracking-wider text-[#4E6E64] dark:text-[#84A89B]">
          VokalTune
        </span>
      </a>

      <nav className="hidden md:flex items-center gap-7" aria-label="Основна навігація">
        {NAV_ITEMS.map((item) => {
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView(item.id)}
              className={`relative py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'text-[#3B584F] dark:text-[#9EBFAF]'
                  : 'text-[#5C625F] dark:text-[#959E99] hover:text-[#242826] dark:hover:text-[#E4E7E5]'
              }`}
            >
              {item.label}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 -bottom-[9px] h-0.5 bg-[#4E6E64] dark:bg-[#84A89B]"
                />
              )}
            </button>
          );
        })}
      </nav>

      <div className="flex items-center shrink-0">
        <StudioTooltip
          title="Швидкий експорт у MIDI (.mid)"
          description="Зберігає розпізнані ноти вашого вокалу у стандартний MIDI-файл, який можна перетягнути на доріжку в REAPER."
          placement="bottom"
        >
          <button
            type="button"
            onClick={onQuickExportMidi}
            className="px-3.5 py-1.5 text-xs font-semibold text-[#F4F2EC] dark:text-[#151817] bg-[#4E6E64] hover:bg-[#3F5B52] dark:bg-[#84A89B] dark:hover:bg-[#96B7AB] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
          >
            {capturedNotesCount > 0
              ? `Експорт MIDI (${capturedNotesCount})`
              : 'Експорт MIDI'}
          </button>
        </StudioTooltip>
      </div>
    </header>
  );
}
