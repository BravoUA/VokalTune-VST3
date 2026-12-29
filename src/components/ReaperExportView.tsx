import { useState } from 'react';
import { Cable, Cpu, Download, FileCode2, FileMusic, Loader2, Plus } from 'lucide-react';
import type {
  CapturedMidiNote,
  MasteringChainSettings,
  TunerSettings,
} from '../types/studio';
import { NOTE_NAMES_SHARP } from '../audio/musicTheory';

interface ReaperExportViewProps {
  tuner: TunerSettings;
  mastering: MasteringChainSettings;
  capturedNotes: CapturedMidiNote[];
  isExportingVst3?: boolean;
  isExportingSuite?: boolean;
  onExportMidi: (opts: {
    bpm: number;
    quantizeGrid: 'free' | '1/16' | '1/8';
    includePitchBend: boolean;
    trackName: string;
  }) => void;
  onExportVst3Ara: () => void;
  onExportSuite: () => void;
  onExportJsfx: () => void;
  onExportRfxChain: () => void;
  onExportLuaScript: () => void;
  onOpenConnectModal: () => void;
  onGenerateDemoNotes: () => void;
}

export function ReaperExportView({
  tuner,
  capturedNotes,
  isExportingVst3 = false,
  isExportingSuite = false,
  onExportMidi,
  onExportVst3Ara,
  onExportSuite,
  onExportJsfx,
  onExportRfxChain,
  onExportLuaScript,
  onOpenConnectModal,
  onGenerateDemoNotes,
}: ReaperExportViewProps) {
  const [bpm, setBpm] = useState(120);
  const [quantizeGrid, setQuantizeGrid] = useState<'free' | '1/16' | '1/8'>('1/16');
  const [includePitchBend, setIncludePitchBend] = useState(true);
  const [trackName, setTrackName] = useState('VokalTune_Lead_Vocal');

  const rootName = NOTE_NAMES_SHARP[tuner.rootNote] ?? 'C';
  const totalDuration =
    capturedNotes.length > 0
      ? Math.max(...capturedNotes.map((n) => n.startSec + n.durationSec))
      : 1;
  const minMidi =
    capturedNotes.length > 0
      ? Math.min(...capturedNotes.map((n) => n.midiNote)) - 2
      : 54;
  const maxMidi =
    capturedNotes.length > 0
      ? Math.max(...capturedNotes.map((n) => n.midiNote)) + 2
      : 72;
  const midiSpan = Math.max(8, maxMidi - minMidi);

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-[#C6C1B6] dark:border-[#2E3432] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#242826] dark:text-[#E4E7E5]">
            Плагін для REAPER та експорт MIDI
          </h1>
          <p className="mt-1 text-sm text-[#565C59] dark:text-[#98A19C]">
            Завантажте VST3/ARA2-проєкт (C++), готовий JSFX-плагін без компіляції, підключіть студію наживо або експортуйте мелодію у MIDI.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenConnectModal}
          className="flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md border border-[#B8B3A7] dark:border-[#3A413E] bg-[#F2F0EB] dark:bg-[#232826] text-[#242826] dark:text-[#E4E7E5] hover:border-[#4E6E64] dark:hover:border-[#84A89B] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Cable className="w-4 h-4 text-[#4E6E64] dark:text-[#84A89B]" />
          Налаштувати живе підключення
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Native REAPER Plugin Pack */}
        <div className="lg:col-span-5 bg-[#F2F0EB] dark:bg-[#1D2120] border border-[#C2BDB2] dark:border-[#333A37] rounded-xl p-5 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-[#242826] dark:text-[#E4E7E5]">
              BravoUA для REAPER
            </h2>
            <p className="text-xs text-[#565C59] dark:text-[#98A19C] mt-1 leading-relaxed">
              Усі плагіни мають єдиного виробника <span className="font-semibold text-[#242826] dark:text-[#E4E7E5]">BravoUA</span> і складаються в одну папку <span className="font-mono">BravoUA/</span>, щоб у REAPER вони відкривалися разом в одному вікні FX (поточний пресет: {rootName}, {tuner.retuneSpeedMs} мс).
            </p>
          </div>

          <div className="space-y-3">
            <div className="p-4 bg-[#E3EBE8] dark:bg-[#84A89B]/12 border border-[#A5BEB5] dark:border-[#84A89B]/35 rounded-lg flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-[#233731] dark:text-[#D9EAE3]">
                  Весь комплект BravoUA (.zip)
                </div>
                <div className="text-xs text-[#3D524B] dark:text-[#A9BEB6] mt-0.5 leading-relaxed">
                  6 плагінів в одній папці: VokalTune, De-Esser, Vocal EQ, Comp, WarmSat, Limiter + .RfxChain + .lua
                </div>
              </div>
              <button
                type="button"
                disabled={isExportingSuite}
                onClick={onExportSuite}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] hover:bg-[#3F5B52] dark:hover:bg-[#96B7AB] disabled:opacity-60 disabled:cursor-wait cursor-pointer shrink-0 whitespace-nowrap"
              >
                {isExportingSuite ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {isExportingSuite ? 'Пакую...' : 'Скачати все'}
              </button>
            </div>

            <div className="p-3.5 bg-[#EAE7E0] dark:bg-[#171A19] border border-[#C6C1B6] dark:border-[#2E3432] rounded-lg flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-[#242826] dark:text-[#E4E7E5]">
                  Тільки VokalTune Auto-Tune (.jsfx)
                </div>
                <div className="text-xs text-[#565C59] dark:text-[#98A19C] mt-0.5">
                  Автотюн, вібрато, форманта, вбудований індикатор нот
                </div>
              </div>
              <button
                type="button"
                onClick={onExportJsfx}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-[#F2F0EB] dark:bg-[#232826] border border-[#B8B3A7] dark:border-[#3A413E] hover:border-[#4E6E64] text-[#3B584F] dark:text-[#9EBFAF] cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                .jsfx
              </button>
            </div>

            <div className="p-4 bg-[#EAE5DA] dark:bg-[#C5A37A]/10 border border-[#C6B8A2] dark:border-[#C5A37A]/35 rounded-lg flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-[#3C2F1E] dark:text-[#E8D5BD] flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-[#7E603D] dark:text-[#C5A37A] shrink-0" />
                  VST3 / ARA2 проєкт (C++ · .zip)
                </div>
                <div className="text-xs text-[#5E4D37] dark:text-[#C6B59E] mt-0.5 leading-relaxed">
                  BravoUA (BrUA) · JUCE 8 + ARA2, Auto та Graph Mode. Збірка через GitHub Actions або Windows.
                </div>
              </div>
              <button
                type="button"
                disabled={isExportingVst3}
                onClick={onExportVst3Ara}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-[#7E603D] dark:bg-[#C5A37A] text-[#F7F4EE] dark:text-[#1A1713] hover:bg-[#6B5032] dark:hover:bg-[#D2B48E] disabled:opacity-60 disabled:cursor-wait cursor-pointer shrink-0 whitespace-nowrap"
              >
                {isExportingVst3 ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {isExportingVst3 ? 'Пакую...' : '.zip'}
              </button>
            </div>

            <div className="p-3.5 bg-[#EAE7E0] dark:bg-[#171A19] border border-[#C6C1B6] dark:border-[#2E3432] rounded-lg flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-[#242826] dark:text-[#E4E7E5]">
                  Ланцюг ефектів (.RfxChain)
                </div>
                <div className="text-xs text-[#565C59] dark:text-[#98A19C] mt-0.5">
                  Усі 6 плагінів BravoUA в одному ланцюзі
                </div>
              </div>
              <button
                type="button"
                onClick={onExportRfxChain}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-[#F2F0EB] dark:bg-[#232826] border border-[#B8B3A7] dark:border-[#3A413E] hover:border-[#4E6E64] text-[#3B584F] dark:text-[#9EBFAF] cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                .RfxChain
              </button>
            </div>

            <div className="p-3.5 bg-[#EAE7E0] dark:bg-[#171A19] border border-[#C6C1B6] dark:border-[#2E3432] rounded-lg flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-[#242826] dark:text-[#E4E7E5]">
                  Скрипт авто-додавання (.lua)
                </div>
                <div className="text-xs text-[#565C59] dark:text-[#98A19C] mt-0.5">
                  Вмикає моніторинг, додає VokalTune із папки BravoUA
                </div>
              </div>
              <button
                type="button"
                onClick={onExportLuaScript}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-[#F2F0EB] dark:bg-[#232826] border border-[#B8B3A7] dark:border-[#3A413E] hover:border-[#4E6E64] text-[#3B584F] dark:text-[#9EBFAF] cursor-pointer shrink-0 whitespace-nowrap"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                .lua
              </button>
            </div>
          </div>

          <div className="border-t border-[#C6C1B6] dark:border-[#2E3432] pt-4 space-y-2.5 text-xs text-[#4D5350] dark:text-[#AEB6B2]">
            <div className="font-semibold text-[#242826] dark:text-[#E4E7E5]">
              Як зібрати всі плагіни в одному вікні у REAPER:
            </div>
            <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
              <li>
                Відкрийте <span className="font-medium text-[#242826] dark:text-[#E4E7E5]">Options → Show REAPER resource path</span> і перейдіть у теку <span className="font-mono">Effects</span>.
              </li>
              <li>
                Скопіюйте туди папку <span className="font-mono text-[#242826] dark:text-[#E4E7E5]">BravoUA/</span> з архіву:
                <div className="mt-1 font-mono text-[11px] text-[#2B302D] dark:text-[#C8CECB] bg-[#E6E2DA] dark:bg-[#151817] px-2.5 py-1.5 rounded border border-[#C6C1B6] dark:border-[#2E3432]">
                  Win: %APPDATA%\REAPER\Effects\BravoUA\
                  <br />
                  macOS: ~/Library/Application Support/REAPER/Effects/BravoUA/
                </div>
              </li>
              <li>
                Натисніть <span className="font-mono font-medium text-[#242826] dark:text-[#E4E7E5]">F5</span> у вікні FX і відкрийте <span className="font-mono text-[#3B584F] dark:text-[#9EBFAF] font-medium">Developers → BravoUA</span> — усі ваші JSFX і VST3 будуть разом.
              </li>
            </ol>
          </div>
        </div>

        {/* Right: MIDI Export */}
        <div className="lg:col-span-7 bg-[#F2F0EB] dark:bg-[#1D2120] border border-[#C2BDB2] dark:border-[#333A37] rounded-xl p-5 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#242826] dark:text-[#E4E7E5]">
                Експорт вокальної мелодії у MIDI (.mid)
              </h2>
              <p className="text-xs text-[#565C59] dark:text-[#98A19C] mt-0.5 tabular-nums">
                Захоплено нот: {capturedNotes.length} · Тональність: {rootName}
              </p>
            </div>

            {capturedNotes.length === 0 && (
              <button
                type="button"
                onClick={onGenerateDemoNotes}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#EAE7E0] dark:bg-[#232826] border border-[#C2BDB2] dark:border-[#353C39] text-[#3B584F] dark:text-[#9EBFAF] hover:border-[#4E6E64] cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Заповнити тестовою фразою
              </button>
            )}
          </div>

          <div className="h-52 bg-[#EAE7E0] dark:bg-[#151817] border border-[#C6C1B6] dark:border-[#2E3432] rounded-lg relative overflow-hidden">
            {capturedNotes.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-6">
                <p className="text-sm text-[#4D5350] dark:text-[#AEB6B2]">
                  Поки що не зафіксовано жодної ноти.
                </p>
                <p className="text-xs text-[#686E6B] dark:text-[#838C87] mt-1">
                  Увімкніть «Тюнер і Пітч» із мікрофоном, файлом або демо-вокалом.
                </p>
              </div>
            ) : (
              <div className="w-full h-full p-2 relative">
                {capturedNotes.map((n) => {
                  const leftPct = (n.startSec / totalDuration) * 100;
                  const widthPct = Math.max(1.4, (n.durationSec / totalDuration) * 100);
                  const topPct = ((maxMidi - n.midiNote) / midiSpan) * 86 + 4;
                  return (
                    <div
                      key={n.id}
                      title={`${n.noteName} · ${n.durationSec.toFixed(2)}s · ${n.avgCentCorrection.toFixed(0)}¢`}
                      className="absolute h-3.5 rounded-sm bg-[#4E6E64] dark:bg-[#84A89B] border border-[#3B584F] dark:border-[#A2C1B5] flex items-center px-1 overflow-hidden"
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        top: `${topPct}%`,
                      }}
                    >
                      <span className="text-[9px] font-mono font-bold text-[#F4F2EC] dark:text-[#151817] truncate">
                        {n.noteName}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="midi-bpm" className="block text-xs text-[#565C59] dark:text-[#98A19C] mb-1">
                Темп проєкту (BPM)
              </label>
              <input
                id="midi-bpm"
                type="number"
                min={40}
                max={240}
                value={bpm}
                onChange={(e) => setBpm(Number(e.target.value) || 120)}
                className="w-full bg-[#EAE7E0] dark:bg-[#151817] border border-[#C2BDB2] dark:border-[#353C39] rounded-md px-3 py-1.5 text-sm font-mono tabular-nums text-[#242826] dark:text-[#E4E7E5] focus:outline-none focus:border-[#4E6E64] dark:focus:border-[#84A89B]"
              />
            </div>

            <div>
              <label htmlFor="midi-quant" className="block text-xs text-[#565C59] dark:text-[#98A19C] mb-1">
                Квантизація ритму
              </label>
              <select
                id="midi-quant"
                value={quantizeGrid}
                onChange={(e) =>
                  setQuantizeGrid(e.target.value as 'free' | '1/16' | '1/8')
                }
                className="w-full bg-[#EAE7E0] dark:bg-[#151817] border border-[#C2BDB2] dark:border-[#353C39] rounded-md px-3 py-1.5 text-sm text-[#242826] dark:text-[#E4E7E5] focus:outline-none focus:border-[#4E6E64] dark:focus:border-[#84A89B]"
              >
                <option value="free">Вільна (Без квантизації)</option>
                <option value="1/16">1/16 ноти</option>
                <option value="1/8">1/8 ноти</option>
              </select>
            </div>

            <div>
              <label htmlFor="midi-track" className="block text-xs text-[#565C59] dark:text-[#98A19C] mb-1">
                Назва MIDI-доріжки
              </label>
              <input
                id="midi-track"
                type="text"
                value={trackName}
                onChange={(e) => setTrackName(e.target.value)}
                className="w-full bg-[#EAE7E0] dark:bg-[#151817] border border-[#C2BDB2] dark:border-[#353C39] rounded-md px-3 py-1.5 text-sm text-[#242826] dark:text-[#E4E7E5] focus:outline-none focus:border-[#4E6E64] dark:focus:border-[#84A89B]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-[#C6C1B6] dark:border-[#2E3432]">
            <label className="flex items-center gap-2 text-xs text-[#454B48] dark:text-[#C5CCC8] cursor-pointer">
              <input
                type="checkbox"
                checked={includePitchBend}
                onChange={(e) => setIncludePitchBend(e.target.checked)}
                className="accent-[#4E6E64] dark:accent-[#84A89B] w-4 h-4"
              />
              Включити мікротональний Pitch Bend (14-bit)
            </label>

            <button
              type="button"
              disabled={capturedNotes.length === 0}
              onClick={() =>
                onExportMidi({ bpm, quantizeGrid, includePitchBend, trackName })
              }
              className="flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] hover:bg-[#3F5B52] dark:hover:bg-[#96B7AB] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
            >
              <FileMusic className="w-4 h-4" />
              Завантажити MIDI (.mid)
            </button>
          </div>

          {capturedNotes.length > 0 && (
            <div className="max-h-44 overflow-y-auto border border-[#C6C1B6] dark:border-[#2E3432] rounded-md">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#E6E2DA] dark:bg-[#151817] text-[#565C59] dark:text-[#98A19C] sticky top-0">
                  <tr>
                    <th className="px-3 py-2 font-medium">Нота</th>
                    <th className="px-3 py-2 font-medium text-right">Початок</th>
                    <th className="px-3 py-2 font-medium text-right">Тривалість</th>
                    <th className="px-3 py-2 font-medium text-right">Velocity</th>
                    <th className="px-3 py-2 font-medium text-right">Корекція</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D2CEC4] dark:divide-[#2B312F] font-mono tabular-nums">
                  {capturedNotes.slice(-12).reverse().map((n) => (
                    <tr key={n.id} className="hover:bg-[#EAE7E0] dark:hover:bg-[#232826]">
                      <td className="px-3 py-1.5 text-[#3B584F] dark:text-[#9EBFAF] font-semibold">
                        {n.noteName} ({n.midiNote})
                      </td>
                      <td className="px-3 py-1.5 text-right">{n.startSec.toFixed(2)}s</td>
                      <td className="px-3 py-1.5 text-right">{n.durationSec.toFixed(2)}s</td>
                      <td className="px-3 py-1.5 text-right">{n.velocity}</td>
                      <td className="px-3 py-1.5 text-right text-[#8F6D46] dark:text-[#C5A37A]">
                        {n.avgCentCorrection > 0 ? '+' : ''}
                        {n.avgCentCorrection.toFixed(1)}¢
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
