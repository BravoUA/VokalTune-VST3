import { Download } from 'lucide-react';
import type { AbCompareMode, LiveTelemetry, MasteringChainSettings } from '../types/studio';
import { AbCompareSwitch } from './AbCompareSwitch';
import { StudioTooltip, TooltipLabel } from './StudioTooltip';

interface MasteringRackProps {
  mastering: MasteringChainSettings;
  abMode: AbCompareMode;
  telemetry: LiveTelemetry;
  onChange: (next: MasteringChainSettings) => void;
  onToggleAbMode: () => void;
  onExportReaperChain: () => void;
}

export function MasteringRack({
  mastering,
  abMode,
  telemetry,
  onChange,
  onToggleAbMode,
  onExportReaperChain,
}: MasteringRackProps) {
  const update = (patch: Partial<MasteringChainSettings>) => {
    onChange({ ...mastering, ...patch });
  };

  const applyMasteringProfile = (profile: 'pop' | 'rap' | 'podcast' | 'flat') => {
    if (profile === 'pop') {
      onChange({
        deEsserEnabled: true,
        deEsserFreqHz: 6500,
        deEsserThresholdDb: -24,
        eqEnabled: true,
        eqLowCutHz: 85,
        eqPresenceDb: 2.4,
        eqAirDb: 3.2,
        compressorEnabled: true,
        compThresholdDb: -18,
        compRatio: 4,
        compAttackMs: 8,
        compReleaseMs: 85,
        saturationEnabled: true,
        saturationDrive: 16,
        limiterEnabled: true,
        limiterCeilingDb: -1.0,
      });
    } else if (profile === 'rap') {
      onChange({
        deEsserEnabled: true,
        deEsserFreqHz: 7200,
        deEsserThresholdDb: -26,
        eqEnabled: true,
        eqLowCutHz: 100,
        eqPresenceDb: 3.5,
        eqAirDb: 2.8,
        compressorEnabled: true,
        compThresholdDb: -22,
        compRatio: 6,
        compAttackMs: 4,
        compReleaseMs: 65,
        saturationEnabled: true,
        saturationDrive: 28,
        limiterEnabled: true,
        limiterCeilingDb: -0.5,
      });
    } else if (profile === 'podcast') {
      onChange({
        deEsserEnabled: true,
        deEsserFreqHz: 6000,
        deEsserThresholdDb: -22,
        eqEnabled: true,
        eqLowCutHz: 95,
        eqPresenceDb: 1.8,
        eqAirDb: 1.2,
        compressorEnabled: true,
        compThresholdDb: -16,
        compRatio: 3,
        compAttackMs: 12,
        compReleaseMs: 110,
        saturationEnabled: false,
        saturationDrive: 0,
        limiterEnabled: true,
        limiterCeilingDb: -1.5,
      });
    } else {
      onChange({
        deEsserEnabled: false,
        deEsserFreqHz: 6500,
        deEsserThresholdDb: -20,
        eqEnabled: false,
        eqLowCutHz: 40,
        eqPresenceDb: 0,
        eqAirDb: 0,
        compressorEnabled: false,
        compThresholdDb: -12,
        compRatio: 2,
        compAttackMs: 15,
        compReleaseMs: 100,
        saturationEnabled: false,
        saturationDrive: 0,
        limiterEnabled: false,
        limiterCeilingDb: -1.0,
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Інтеграція мастеринг-ланцюга та запису (REAPER VST3)
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Обробка в реальному часі після пітч-корекції: сумісна з FabFilter Pro-Q3/Pro-L2, Waves CLA-76, Soundtoys та Cockos ReaPlugs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <AbCompareSwitch
            mode={abMode}
            onToggle={onToggleAbMode}
            compact
            placement="bottom"
          />
          <StudioTooltip
            title="Поп-вокал"
            description="Яскравий повітряний еквалайзер, помірний De-Esser, компресія 4:1 і легка лампова теплота."
          >
            <button
              type="button"
              onClick={() => applyMasteringProfile('pop')}
              className="px-3 py-1.5 text-xs font-medium rounded-md bg-white dark:bg-[#111622] border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-cyan-500 cursor-pointer whitespace-nowrap"
            >
              Поп-вокал
            </button>
          </StudioTooltip>
          <StudioTooltip
            title="Хіп-хоп / Треп"
            description="Щільний компресор 6:1, підкреслена читабельність на 3.2 kHz та виразна стрічкова сатурація."
          >
            <button
              type="button"
              onClick={() => applyMasteringProfile('rap')}
              className="px-3 py-1.5 text-xs font-medium rounded-md bg-white dark:bg-[#111622] border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-cyan-500 cursor-pointer whitespace-nowrap"
            >
              Хіп-хоп / Треп
            </button>
          </StudioTooltip>
          <StudioTooltip
            title="Студійна мова"
            description="Природна чистота без зайвої сатурації для подкастів, дикторства й акустичного вокалу."
          >
            <button
              type="button"
              onClick={() => applyMasteringProfile('podcast')}
              className="px-3 py-1.5 text-xs font-medium rounded-md bg-white dark:bg-[#111622] border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-cyan-500 cursor-pointer whitespace-nowrap"
            >
              Студійна мова
            </button>
          </StudioTooltip>
          <StudioTooltip
            title="Експорт у REAPER (.RfxChain)"
            description="Завантажує готовий файл ланцюга ефектів для REAPER з поточними параметрами еквалайзера, компресора та лімітера."
          >
            <button
              type="button"
              onClick={onExportReaperChain}
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-cyan-600 dark:bg-cyan-500 text-white dark:text-slate-950 hover:bg-cyan-500 dark:hover:bg-cyan-400 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Зберегти .RfxChain
            </button>
          </StudioTooltip>
        </div>
      </div>

      {/* Live Bus Metering Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-4 bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            <TooltipLabel
              label="Зниження підсилення (GR)"
              description="Показує на скільки дБ компресор зараз стискає піки голосу, вирівнюючи гучність."
              placement="bottom"
            />
          </div>
          <div className="mt-1 text-2xl font-mono font-bold tabular-nums text-amber-600 dark:text-amber-400">
            -{telemetry.gainReductionDb.toFixed(1)}
            <span className="text-xs text-slate-500 dark:text-slate-400 ml-1">dB</span>
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            <TooltipLabel
              label="Вихідний рівень (RMS)"
              description="Середня гучність сигналу на виході всього ланцюга. Нормально для вокалу: -16 … -8 dBFS."
              placement="bottom"
            />
          </div>
          <div className="mt-1 text-2xl font-mono font-bold tabular-nums text-cyan-700 dark:text-cyan-400">
            {telemetry.outputLevelDb.toFixed(1)}
            <span className="text-xs text-slate-500 dark:text-slate-400 ml-1">dBFS</span>
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            <TooltipLabel
              label="Інтегрована гучність"
              description="Сприймана вухом гучність у LUFS (стандарт для Spotify / YouTube зазвичай -14 LUFS)."
              placement="bottom"
            />
          </div>
          <div className="mt-1 text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {telemetry.lufsIntegrated.toFixed(1)}
            <span className="text-xs text-slate-500 dark:text-slate-400 ml-1">LUFS</span>
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Загальна затримка ланцюга</div>
          <div className="mt-1 text-2xl font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
            {telemetry.latencyMs.toFixed(2)}
            <span className="text-xs text-slate-500 dark:text-slate-400 ml-1">мс</span>
          </div>
        </div>
      </div>

      {/* 5-Module Mastering Chain Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
        {/* Module 1: De-Esser */}
        <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                <TooltipLabel
                  label="1. De-Esser"
                  description="Автоматично пом'якшує різкі свистячі й шиплячі звуки («с», «ц», «ш», «щ»), щоб вони не різали вухо."
                  placement="top"
                />
              </span>
              <button
                type="button"
                onClick={() => update({ deEsserEnabled: !mastering.deEsserEnabled })}
                className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                  mastering.deEsserEnabled
                    ? 'bg-cyan-50 dark:bg-cyan-500/20 border-cyan-300 dark:border-cyan-500/40 text-cyan-800 dark:text-cyan-300'
                    : 'bg-slate-100 dark:bg-[#0B0E14] border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                }`}
              >
                {mastering.deEsserEnabled ? 'Увімк' : 'Вимк'}
              </button>
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              FabFilter Pro-DS / JS DeEsser
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <TooltipLabel
                  label="Частота сибілянтів"
                  description="Діапазон високих частот, де найсильніше чути свистячі звуки (зазвичай 5500–7500 Hz)."
                  className="text-slate-600 dark:text-slate-300"
                />
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {mastering.deEsserFreqHz} Hz
                </span>
              </div>
              <input
                type="range"
                min={4000}
                max={10000}
                step={100}
                value={mastering.deEsserFreqHz}
                onChange={(e) => update({ deEsserFreqHz: Number(e.target.value) })}
                className="w-full studio-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <TooltipLabel
                  label="Поріг приглушення"
                  description="Чим нижчий поріг (наприклад -28 dB), тим активніше De-Esser прибирає різке «с-с-с»."
                  className="text-slate-600 dark:text-slate-300"
                />
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {mastering.deEsserThresholdDb} dB
                </span>
              </div>
              <input
                type="range"
                min={-40}
                max={-6}
                step={1}
                value={mastering.deEsserThresholdDb}
                onChange={(e) =>
                  update({ deEsserThresholdDb: Number(e.target.value) })
                }
                className="w-full studio-slider"
              />
            </div>
          </div>
        </div>

        {/* Module 2: Parametric & Air EQ */}
        <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                <TooltipLabel
                  label="2. Вокальний EQ"
                  description="Еквалайзер: прибирає непотрібний гул знизу, додає чіткості словам у середині та «повітря» на верхах."
                  placement="top"
                />
              </span>
              <button
                type="button"
                onClick={() => update({ eqEnabled: !mastering.eqEnabled })}
                className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                  mastering.eqEnabled
                    ? 'bg-cyan-50 dark:bg-cyan-500/20 border-cyan-300 dark:border-cyan-500/40 text-cyan-800 dark:text-cyan-300'
                    : 'bg-slate-100 dark:bg-[#0B0E14] border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                }`}
              >
                {mastering.eqEnabled ? 'Увімк' : 'Вимк'}
              </button>
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              FabFilter Pro-Q3 / ReaEQ
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <TooltipLabel
                  label="Low-Cut фільтр"
                  description="Зрізає низький гул, стукіт по столу та вібрації нижче обраної частоти (рекомендовано 80–100 Hz для вокалу)."
                  className="text-slate-600 dark:text-slate-300"
                />
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {mastering.eqLowCutHz} Hz
                </span>
              </div>
              <input
                type="range"
                min={30}
                max={160}
                step={5}
                value={mastering.eqLowCutHz}
                onChange={(e) => update({ eqLowCutHz: Number(e.target.value) })}
                className="w-full studio-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <TooltipLabel
                  label="Присутність (3.2 kHz)"
                  description="Робить голос ближчим та розбірливішим поверх гучної музики (біту)."
                  className="text-slate-600 dark:text-slate-300"
                />
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {mastering.eqPresenceDb > 0 ? '+' : ''}
                  {mastering.eqPresenceDb.toFixed(1)} dB
                </span>
              </div>
              <input
                type="range"
                min={-6}
                max={6}
                step={0.2}
                value={mastering.eqPresenceDb}
                onChange={(e) => update({ eqPresenceDb: Number(e.target.value) })}
                className="w-full studio-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <TooltipLabel
                  label="Повітря (10.5 kHz)"
                  description="Додає легкого студійного «блиску» й дихання у високі частоти."
                  className="text-slate-600 dark:text-slate-300"
                />
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {mastering.eqAirDb > 0 ? '+' : ''}
                  {mastering.eqAirDb.toFixed(1)} dB
                </span>
              </div>
              <input
                type="range"
                min={-6}
                max={8}
                step={0.2}
                value={mastering.eqAirDb}
                onChange={(e) => update({ eqAirDb: Number(e.target.value) })}
                className="w-full studio-slider"
              />
            </div>
          </div>
        </div>

        {/* Module 3: Compressor */}
        <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                <TooltipLabel
                  label="3. Компресор"
                  description="Вирівнює гучність вокалу: тихі місця стають виразнішими, а занадто гучні крики м'яко стримуються."
                  placement="top"
                />
              </span>
              <button
                type="button"
                onClick={() => update({ compressorEnabled: !mastering.compressorEnabled })}
                className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                  mastering.compressorEnabled
                    ? 'bg-cyan-50 dark:bg-cyan-500/20 border-cyan-300 dark:border-cyan-500/40 text-cyan-800 dark:text-cyan-300'
                    : 'bg-slate-100 dark:bg-[#0B0E14] border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                }`}
              >
                {mastering.compressorEnabled ? 'Увімк' : 'Вимк'}
              </button>
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Waves CLA-76 / ReaComp
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <TooltipLabel
                  label="Поріг (Threshold)"
                  description="Рівень гучності, після якого компресор починає стискати сигнал."
                  className="text-slate-600 dark:text-slate-300"
                />
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {mastering.compThresholdDb} dB
                </span>
              </div>
              <input
                type="range"
                min={-36}
                max={0}
                step={1}
                value={mastering.compThresholdDb}
                onChange={(e) => update({ compThresholdDb: Number(e.target.value) })}
                className="w-full studio-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <TooltipLabel
                  label="Співвідношення"
                  title="Співвідношення (Ratio)"
                  description="Наскільки сильно стискаються піки понад поріг. 3:1–4:1 — м'яко для поп-вокалу; 6:1+ — щільно для репу."
                  className="text-slate-600 dark:text-slate-300"
                />
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {mastering.compRatio}:1
                </span>
              </div>
              <input
                type="range"
                min={1.5}
                max={12}
                step={0.5}
                value={mastering.compRatio}
                onChange={(e) => update({ compRatio: Number(e.target.value) })}
                className="w-full studio-slider"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="flex justify-between text-[11px] mb-1">
                  <TooltipLabel
                    label="Атака"
                    description="Як швидко спрацьовує компресор на початку слова."
                    className="text-slate-500 dark:text-slate-400"
                  />
                  <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {mastering.compAttackMs} мс
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={50}
                  value={mastering.compAttackMs}
                  onChange={(e) => update({ compAttackMs: Number(e.target.value) })}
                  className="w-full studio-slider"
                />
              </div>
              <div>
                <div className="flex justify-between text-[11px] mb-1">
                  <TooltipLabel
                    label="Реліз"
                    description="Як швидко компресор відпускає голос після гучного піку."
                    className="text-slate-500 dark:text-slate-400"
                  />
                  <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {mastering.compReleaseMs} мс
                  </span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={300}
                  step={5}
                  value={mastering.compReleaseMs}
                  onChange={(e) => update({ compReleaseMs: Number(e.target.value) })}
                  className="w-full studio-slider"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Module 4: Analog Saturation */}
        <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                <TooltipLabel
                  label="4. Сатурація"
                  description="Аналогове насичення гармоніками: робить голос густішим, «дорожчим» і щільнішим у міксі."
                  placement="top"
                />
              </span>
              <button
                type="button"
                onClick={() => update({ saturationEnabled: !mastering.saturationEnabled })}
                className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                  mastering.saturationEnabled
                    ? 'bg-cyan-50 dark:bg-cyan-500/20 border-cyan-300 dark:border-cyan-500/40 text-cyan-800 dark:text-cyan-300'
                    : 'bg-slate-100 dark:bg-[#0B0E14] border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                }`}
              >
                {mastering.saturationEnabled ? 'Увімк' : 'Вимк'}
              </button>
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Soundtoys Decapitator / Tape
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <TooltipLabel
                  label="Гармонійний драйв"
                  description="Інтенсивність аналогового підігріву. 15–25% додають теплоту; вище 50% створюють ефект перегрузу."
                  className="text-slate-600 dark:text-slate-300"
                />
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {mastering.saturationDrive}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={mastering.saturationDrive}
                onChange={(e) => update({ saturationDrive: Number(e.target.value) })}
                className="w-full studio-slider"
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Додає м’які парні гармоніки стрічкового магнітофона для щільнішої посадки вокалу в мікс.
            </p>
          </div>
        </div>

        {/* Module 5: Master Brickwall Limiter */}
        <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                <TooltipLabel
                  label="5. Лімітер"
                  description="Жорстка межа, яка не дає сигналу перевищити 0 dBFS і захищає навушники та запис від хрипу (кліпінгу)."
                  placement="top"
                />
              </span>
              <button
                type="button"
                onClick={() => update({ limiterEnabled: !mastering.limiterEnabled })}
                className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                  mastering.limiterEnabled
                    ? 'bg-cyan-50 dark:bg-cyan-500/20 border-cyan-300 dark:border-cyan-500/40 text-cyan-800 dark:text-cyan-300'
                    : 'bg-slate-100 dark:bg-[#0B0E14] border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                }`}
              >
                {mastering.limiterEnabled ? 'Увімк' : 'Вимк'}
              </button>
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              FabFilter Pro-L2 / JS Limiter
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <TooltipLabel
                  label="Стеля (True Peak)"
                  description="Максимально дозволений піковий рівень виходу. Для стримінгових платформ стандарт — -1.0 dBTP."
                  className="text-slate-600 dark:text-slate-300"
                />
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {mastering.limiterCeilingDb.toFixed(1)} dBTP
                </span>
              </div>
              <input
                type="range"
                min={-3}
                max={0}
                step={0.1}
                value={mastering.limiterCeilingDb}
                onChange={(e) =>
                  update({ limiterCeilingDb: Number(e.target.value) })
                }
                className="w-full studio-slider"
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Запобігає цифровому кліпінгу при експорті та моніторингу з нульовою затримкою у REAPER.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
