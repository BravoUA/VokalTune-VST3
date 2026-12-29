import { useCallback, useEffect, useState } from 'react';
import {
  Cable,
  Check,
  Copy,
  Cpu,
  Download,
  FileCode2,
  Loader2,
  Plug,
  RefreshCw,
  X,
} from 'lucide-react';
import type { TunerSettings } from '../types/studio';
import { NOTE_NAMES_SHARP, SCALES } from '../audio/musicTheory';

interface ReaperPluginModalProps {
  open: boolean;
  tuner: TunerSettings;
  selectedInputDeviceId: string;
  selectedOutputDeviceId: string;
  isExportingVst3?: boolean;
  isExportingSuite?: boolean;
  onClose: () => void;
  onDownloadVst3Ara: () => void;
  onDownloadSuite: () => void;
  onDownloadJsfx: () => void;
  onDownloadRfxChain: () => void;
  onDownloadLua: () => void;
  onSelectInputDevice: (deviceId: string) => void;
  onSelectOutputDevice: (deviceId: string) => void;
  onGoToReaperTab: () => void;
}

export function ReaperPluginModal({
  open,
  tuner,
  selectedInputDeviceId,
  selectedOutputDeviceId,
  isExportingVst3 = false,
  isExportingSuite = false,
  onClose,
  onDownloadVst3Ara,
  onDownloadSuite,
  onDownloadJsfx,
  onDownloadRfxChain,
  onDownloadLua,
  onSelectInputDevice,
  onSelectOutputDevice,
  onGoToReaperTab,
}: ReaperPluginModalProps) {
  const [tab, setTab] = useState<'vst3' | 'plugin' | 'live'>('vst3');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [deviceError, setDeviceError] = useState<string | null>(null);

  const loadDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      setDeviceError('Ваш браузер не підтримує вибір аудіопристроїв.');
      return;
    }
    try {
      setDeviceError(null);
      const list = await navigator.mediaDevices.enumerateDevices();
      setInputs(list.filter((d) => d.kind === 'audioinput'));
      setOutputs(list.filter((d) => d.kind === 'audiooutput'));
    } catch {
      setDeviceError('Не вдалося прочитати список аудіопристроїв.');
    }
  }, []);

  useEffect(() => {
    if (open && tab === 'live') {
      void loadDevices();
    }
  }, [open, tab, loadDevices]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const rootName = NOTE_NAMES_SHARP[tuner.rootNote] ?? 'C';
  const scaleLabel = SCALES.find((s) => s.id === tuner.scaleId)?.label ?? tuner.scaleId;
  const supportsSinkId =
    typeof AudioContext !== 'undefined' &&
    typeof (AudioContext.prototype as AudioContext & { setSinkId?: unknown }).setSinkId ===
      'function';

  const copyPath = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="reaper-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#101312]/65"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl bg-[#F2F0EB] dark:bg-[#1D2120] border border-[#BEB9AE] dark:border-[#333A37] text-[#242826] dark:text-[#E4E7E5] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#C6C1B6] dark:border-[#2E3432] bg-[#E6E2DA] dark:bg-[#181C1B] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Plug className="w-5 h-5 text-[#4E6E64] dark:text-[#84A89B] shrink-0" />
            <div className="min-w-0">
              <h2 id="reaper-modal-title" className="text-base font-semibold truncate">
                BravoUA для REAPER
              </h2>
              <p className="text-xs text-[#565C59] dark:text-[#98A19C] truncate">
                Єдиний виробник (BrUA) · {rootName} · {scaleLabel} · {tuner.retuneSpeedMs} мс
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрити вікно"
            className="p-1.5 rounded-md text-[#5A605D] dark:text-[#98A19C] hover:text-[#242826] dark:hover:text-[#E4E7E5] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switch */}
        <div className="px-5 pt-4">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#E3DFD7] dark:bg-[#151817] border border-[#C6C1B6] dark:border-[#2D3331]">
            <button
              type="button"
              onClick={() => setTab('vst3')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                tab === 'vst3'
                  ? 'bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817]'
                  : 'text-[#545A57] dark:text-[#98A19C] hover:text-[#242826] dark:hover:text-[#E4E7E5]'
              }`}
            >
              <Cpu className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">VST3 / ARA2</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('plugin')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                tab === 'plugin'
                  ? 'bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817]'
                  : 'text-[#545A57] dark:text-[#98A19C] hover:text-[#242826] dark:hover:text-[#E4E7E5]'
              }`}
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">JSFX (Одразу)</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('live')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                tab === 'live'
                  ? 'bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817]'
                  : 'text-[#545A57] dark:text-[#98A19C] hover:text-[#242826] dark:hover:text-[#E4E7E5]'
              }`}
            >
              <Cable className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Наживо (Кабель)</span>
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-5 space-y-5">
          {tab === 'vst3' ? (
            <>
              <div className="p-4 rounded-lg bg-[#E3EBE8] dark:bg-[#84A89B]/12 border border-[#A5BEB5] dark:border-[#84A89B]/35 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-[#233731] dark:text-[#D9EAE3]">
                    BravoUA — VokalTune VST3 / ARA2 (.zip)
                  </div>
                  <p className="text-xs text-[#3D524B] dark:text-[#A9BEB6] mt-1 leading-relaxed">
                    Повний вихідний проєкт на JUCE 8 + ARA2 SDK із виробником <span className="font-semibold">BravoUA</span> (код <span className="font-mono">BrUA</span>). Усі ваші VST3/AU групуються в одній папці <span className="font-mono">BravoUA/</span>.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isExportingVst3}
                  onClick={onDownloadVst3Ara}
                  className="flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-md bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] hover:bg-[#3F5B52] dark:hover:bg-[#96B7AB] disabled:opacity-60 disabled:cursor-wait transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isExportingVst3 ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  {isExportingVst3 ? 'Пакування...' : 'Скачати .zip'}
                </button>
              </div>

              <div className="p-3 rounded-lg bg-[#EAE7E0] dark:bg-[#171A19] border border-[#C6C1B6] dark:border-[#2E3432] text-xs text-[#4D5350] dark:text-[#AEB6B2] leading-relaxed">
                Оскільки цей сервер працює на Linux, він не може напряму скомпілювати готовий файл <span className="font-mono">.vst3</span> для Windows. Усередині архіву — готовий до збірки проєкт (JUCE та ARA SDK завантажуються автоматично). Якщо плагіни потрібні прямо зараз без збірки, скористайтеся вкладкою{' '}
                <button
                  type="button"
                  onClick={() => setTab('plugin')}
                  className="font-semibold text-[#3B584F] dark:text-[#9EBFAF] hover:underline cursor-pointer"
                >
                  JSFX (Одразу)
                </button>
                .
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-lg bg-[#EAE7E0] dark:bg-[#232826] border border-[#C6C1B6] dark:border-[#333A37] space-y-1.5">
                  <div className="text-xs font-semibold text-[#242826] dark:text-[#E4E7E5]">
                    1. Без Visual Studio (GitHub)
                  </div>
                  <p className="text-[11px] text-[#565C59] dark:text-[#98A19C] leading-relaxed">
                    Розпакуйте архів і завантажте у свій репозиторій GitHub. У вкладці <span className="font-semibold text-[#242826] dark:text-[#E4E7E5]">Actions</span> запустіть готовий workflow — хмара сама збере файли для Windows, macOS і Linux.
                  </p>
                </div>

                <div className="p-3.5 rounded-lg bg-[#EAE7E0] dark:bg-[#232826] border border-[#C6C1B6] dark:border-[#333A37] space-y-1.5">
                  <div className="text-xs font-semibold text-[#242826] dark:text-[#E4E7E5]">
                    2. Локально на Windows (1 клік)
                  </div>
                  <p className="text-[11px] text-[#565C59] dark:text-[#98A19C] leading-relaxed">
                    За наявності Visual Studio Build Tools (C++), CMake та Git запустіть <span className="font-mono text-[#242826] dark:text-[#E4E7E5]">build_windows.bat</span>. Плагін збереться та скопіюється у теку <span className="font-mono">VST3\BravoUA\</span> автоматично.
                  </p>
                </div>
              </div>

              <div className="space-y-2 text-xs border-t border-[#C6C1B6] dark:border-[#2E3432] pt-4">
                <div className="font-semibold">Активація в одному вікні у REAPER:</div>
                <ol className="list-decimal list-inside space-y-1.5 text-[#4D5350] dark:text-[#AEB6B2] leading-relaxed">
                  <li>
                    Після збірки переконайтеся, що <span className="font-mono text-[#242826] dark:text-[#E4E7E5]">VokalTune.vst3</span> лежить у <span className="font-mono">%LOCALAPPDATA%\Programs\Common\VST3\BravoUA\</span>, і перезапустіть REAPER.
                  </li>
                  <li>
                    У вікні FX відкрийте <span className="font-mono font-semibold text-[#3B584F] dark:text-[#9EBFAF]">Developers → BravoUA</span> — там разом відображаються всі ваші VST3 та JSFX плагіни.
                  </li>
                  <li>
                    Для ручного редагування вокального кліпу перемкніть плагін у <span className="font-semibold text-[#242826] dark:text-[#E4E7E5]">Graph Mode</span>: тягніть ноти вгору/вниз (<span className="font-mono">Shift</span> — точне налаштування, подвійний клік — скидання).
                  </li>
                </ol>
              </div>
            </>
          ) : tab === 'plugin' ? (
            <>
              {/* Primary BravoUA JSFX Suite Download */}
              <div className="p-4 rounded-lg bg-[#E3EBE8] dark:bg-[#84A89B]/12 border border-[#A5BEB5] dark:border-[#84A89B]/35 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-[#233731] dark:text-[#D9EAE3]">
                    Комплект BravoUA (.zip — 6 плагінів)
                  </div>
                  <p className="text-xs text-[#3D524B] dark:text-[#A9BEB6] mt-1 leading-relaxed">
                    Усі ваші JSFX-плагіни в одній папці <span className="font-mono">BravoUA/</span>: VokalTune, De-Esser, Vocal EQ, Vocal Compressor, Warm Saturator і Master Limiter — у єдиному стилі та в одному вікні у REAPER.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isExportingSuite}
                  onClick={onDownloadSuite}
                  className="flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-md bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] hover:bg-[#3F5B52] dark:hover:bg-[#96B7AB] disabled:opacity-60 disabled:cursor-wait transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isExportingSuite ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  {isExportingSuite ? 'Пакування...' : 'Скачати комплект'}
                </button>
              </div>

              {/* Companion files */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-lg bg-[#EAE7E0] dark:bg-[#232826] border border-[#C6C1B6] dark:border-[#333A37] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">Тільки Auto-Tune</div>
                    <div className="text-[11px] text-[#5A605D] dark:text-[#98A19C] truncate">.jsfx</div>
                  </div>
                  <button
                    type="button"
                    onClick={onDownloadJsfx}
                    className="px-2.5 py-1.5 text-xs font-medium rounded border border-[#B8B3A7] dark:border-[#3E4542] bg-[#F2F0EB] dark:bg-[#1A1E1D] hover:border-[#4E6E64] shrink-0 cursor-pointer"
                  >
                    .jsfx
                  </button>
                </div>

                <div className="p-3 rounded-lg bg-[#EAE7E0] dark:bg-[#232826] border border-[#C6C1B6] dark:border-[#333A37] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">Ланцюг 6 FX</div>
                    <div className="text-[11px] text-[#5A605D] dark:text-[#98A19C] truncate">BravoUA</div>
                  </div>
                  <button
                    type="button"
                    onClick={onDownloadRfxChain}
                    className="px-2.5 py-1.5 text-xs font-medium rounded border border-[#B8B3A7] dark:border-[#3E4542] bg-[#F2F0EB] dark:bg-[#1A1E1D] hover:border-[#4E6E64] shrink-0 cursor-pointer"
                  >
                    .RfxChain
                  </button>
                </div>

                <div className="p-3 rounded-lg bg-[#EAE7E0] dark:bg-[#232826] border border-[#C6C1B6] dark:border-[#333A37] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">Авто-скрипт</div>
                    <div className="text-[11px] text-[#5A605D] dark:text-[#98A19C] truncate">ReaScript</div>
                  </div>
                  <button
                    type="button"
                    onClick={onDownloadLua}
                    className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded border border-[#B8B3A7] dark:border-[#3E4542] bg-[#F2F0EB] dark:bg-[#1A1E1D] hover:border-[#4E6E64] shrink-0 cursor-pointer"
                  >
                    <FileCode2 className="w-3.5 h-3.5" />
                    .lua
                  </button>
                </div>
              </div>

              {/* Install Steps */}
              <div className="space-y-2.5 text-xs border-t border-[#C6C1B6] dark:border-[#2E3432] pt-4">
                <div className="font-semibold">Як встановити за 3 кроки:</div>
                <ol className="list-decimal list-inside space-y-2 text-[#4D5350] dark:text-[#AEB6B2] leading-relaxed">
                  <li>
                    Розпакуйте архів і скопіюйте папку <span className="font-mono font-semibold text-[#242826] dark:text-[#E4E7E5]">BravoUA/</span> у теку <span className="font-mono">Effects</span> вашого REAPER:
                    <div className="mt-1.5 space-y-1.5">
                      {[
                        { key: 'win', label: 'Windows', path: '%APPDATA%\\REAPER\\Effects\\BravoUA\\' },
                        { key: 'mac', label: 'macOS', path: '~/Library/Application Support/REAPER/Effects/BravoUA/' },
                      ].map((item) => (
                        <div
                          key={item.key}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#E6E2DA] dark:bg-[#151817] border border-[#C6C1B6] dark:border-[#2E3432] font-mono text-[11px]"
                        >
                          <span className="truncate">
                            <span className="text-[#686E6B] dark:text-[#7E8782] mr-2">{item.label}:</span>
                            {item.path}
                          </span>
                          <button
                            type="button"
                            onClick={() => copyPath(item.key, item.path)}
                            className="p-1 text-[#545A57] dark:text-[#98A19C] hover:text-[#242826] dark:hover:text-[#E4E7E5] shrink-0 cursor-pointer"
                            title="Скопіювати шлях"
                          >
                            {copiedKey === item.key ? (
                              <Check className="w-3.5 h-3.5 text-[#4E6E64] dark:text-[#84A89B]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      ))}
                    </div>
                  </li>
                  <li>
                    У REAPER відкрийте вікно <span className="font-semibold text-[#242826] dark:text-[#E4E7E5]">FX</span> на вокальній доріжці та натисніть <span className="font-mono font-semibold text-[#242826] dark:text-[#E4E7E5]">F5</span> (оновити список).
                  </li>
                  <li>
                    Відкрийте <span className="font-mono font-semibold text-[#3B584F] dark:text-[#9EBFAF]">Developers → BravoUA</span> — усі 6 плагінів будуть разом в одному вікні.
                  </li>
                </ol>

                <p className="text-[11px] text-[#686E6B] dark:text-[#838C87] pt-1">
                  Потрібен саме VST3 із підтримкою ARA2? Перейдіть на вкладку{' '}
                  <button
                    type="button"
                    onClick={() => setTab('vst3')}
                    className="font-semibold text-[#3B584F] dark:text-[#9EBFAF] hover:underline cursor-pointer"
                  >
                    VST3 / ARA2
                  </button>
                  , щоб завантажити готовий C++ проєкт.
                </p>
              </div>
            </>
          ) : (
            <>
              <p className="text-xs text-[#4D5350] dark:text-[#AEB6B2] leading-relaxed">
                Щоб користуватися саме цим повним вебінтерфейсом у реальному часі разом із REAPER, спрямуйте аудіо через віртуальний аудіокабель (<span className="font-semibold">VB-Cable</span> на Windows або <span className="font-semibold">BlackHole 2ch</span> на macOS) і оберіть пристрої нижче.
              </p>

              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="reaper-audio-in"
                    className="block text-xs font-medium text-[#454B48] dark:text-[#C5CCC8] mb-1"
                  >
                    Вхідний аудіопристрій (мікрофон або віртуальний кабель)
                  </label>
                  <select
                    id="reaper-audio-in"
                    value={selectedInputDeviceId}
                    onChange={(e) => onSelectInputDevice(e.target.value)}
                    className="w-full h-9 px-3 text-xs rounded-md bg-[#EAE7E0] dark:bg-[#151817] border border-[#BEB9AE] dark:border-[#353C39] text-[#242826] dark:text-[#E4E7E5] focus:outline-none focus:border-[#4E6E64] dark:focus:border-[#84A89B]"
                  >
                    <option value="">За замовчуванням системи</option>
                    {inputs.map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `Аудіовхід #${i + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="reaper-audio-out"
                    className="block text-xs font-medium text-[#454B48] dark:text-[#C5CCC8] mb-1"
                  >
                    Вихідний аудіопристрій (навушники або CABLE Input → REAPER)
                  </label>
                  <select
                    id="reaper-audio-out"
                    disabled={!supportsSinkId}
                    value={selectedOutputDeviceId}
                    onChange={(e) => onSelectOutputDevice(e.target.value)}
                    className="w-full h-9 px-3 text-xs rounded-md bg-[#EAE7E0] dark:bg-[#151817] border border-[#BEB9AE] dark:border-[#353C39] text-[#242826] dark:text-[#E4E7E5] focus:outline-none focus:border-[#4E6E64] dark:focus:border-[#84A89B] disabled:opacity-55"
                  >
                    <option value="">За замовчуванням системи</option>
                    {outputs.map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `Аудіовихід #${i + 1}`}
                      </option>
                    ))}
                  </select>
                  {!supportsSinkId && (
                    <p className="text-[11px] text-[#686E6B] dark:text-[#838C87] mt-1">
                      Вибір окремого виходу підтримується в Chrome та Edge (у цьому браузері використовується системний вихід).
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void loadDevices()}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#B8B3A7] dark:border-[#3B423F] bg-[#EAE7E0] dark:bg-[#232826] hover:border-[#4E6E64] cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Оновити список пристроїв
                  </button>
                  {deviceError && (
                    <span className="text-[11px] text-[#9E5650] dark:text-[#C37C75]">
                      {deviceError}
                    </span>
                  )}
                </div>
              </div>

              <ol className="list-decimal list-inside space-y-1.5 text-xs text-[#4D5350] dark:text-[#AEB6B2] border-t border-[#C6C1B6] dark:border-[#2E3432] pt-3.5 leading-relaxed">
                <li>У полі <span className="font-semibold">Вхід</span> оберіть ваш мікрофон (режим «Мікрофон» у VokalTune).</li>
                <li>У полі <span className="font-semibold">Вихід</span> оберіть <span className="font-mono">CABLE Input</span> (Windows) або <span className="font-mono">BlackHole 2ch</span> (macOS).</li>
                <li>У REAPER виберіть <span className="font-mono">CABLE Output</span> / <span className="font-mono">BlackHole 2ch</span> як вхід вокальної доріжки та увімкніть запис.</li>
              </ol>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#C6C1B6] dark:border-[#2E3432] bg-[#E6E2DA] dark:bg-[#181C1B] flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              onClose();
              onGoToReaperTab();
            }}
            className="text-xs font-medium text-[#3B584F] dark:text-[#9EBFAF] hover:underline cursor-pointer"
          >
            Відкрити повну вкладку REAPER / MIDI →
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 text-xs font-medium rounded-md border border-[#B8B3A7] dark:border-[#3B423F] bg-[#F2F0EB] dark:bg-[#232826] hover:border-[#4E6E64] cursor-pointer"
          >
            Готово
          </button>
        </div>
      </div>
    </div>
  );
}
