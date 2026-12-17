import { Circle, Download, Play, Square, Trash2, Zap } from 'lucide-react';
import type { RecordedVocalTake, RecordingSignalMode } from '../types/studio';
import { StudioTooltip } from './StudioTooltip';

interface VocalRecorderPanelProps {
  isRecording: boolean;
  recordingElapsedSec: number;
  recordingMode: RecordingSignalMode;
  bypass: boolean;
  takes: RecordedVocalTake[];
  activeTakeId: string | null;
  onChangeRecordingMode: (mode: RecordingSignalMode) => void;
  onToggleRecording: () => void;
  onToggleBypass: () => void;
  onPunchHoldStart: () => void;
  onPunchHoldEnd: () => void;
  onTestTakeInTuner: (take: RecordedVocalTake) => void;
  onDownloadWav: (take: RecordedVocalTake) => void;
  onDownloadCompressed: (take: RecordedVocalTake) => void;
  onDeleteTake: (id: string) => void;
}

function formatDuration(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

export function VocalRecorderPanel({
  isRecording,
  recordingElapsedSec,
  recordingMode,
  bypass,
  takes,
  activeTakeId,
  onChangeRecordingMode,
  onToggleRecording,
  onToggleBypass,
  onPunchHoldStart,
  onPunchHoldEnd,
  onTestTakeInTuner,
  onDownloadWav,
  onDownloadCompressed,
  onDeleteTake,
}: VocalRecorderPanelProps) {
  return (
    <section className="bg-[#F2F0EB] dark:bg-[#1D2120] border border-[#C2BDB2] dark:border-[#333A37] rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-[#C6C1B6] dark:border-[#2E3432] bg-[#E6E2DA] dark:bg-[#1A1E1D] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#242826] dark:text-[#E4E7E5]">
            Запис вокалу з мікрофона та миттєвий перемикач автотюну
          </h2>
          <p className="text-xs text-[#565C59] dark:text-[#98A19C] mt-0.5">
            Тягніть ноту й миттєво вмикайте/вимикайте автотюн кнопкою або клавішею{' '}
            <span className="font-mono font-semibold text-[#2B302D] dark:text-[#DCE0DE]">Пробіл</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Instant Punch-In Auto-Tune Controls */}
          <StudioTooltip
            title="Миттєвий перемикач автотюну"
            description="Вмикає або вимикає автотюн прямо під час співу чи запису без пауз та клацань."
            tip="Швидка клавіша: Пробіл."
          >
            <button
              type="button"
              onClick={onToggleBypass}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                !bypass
                  ? 'bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] border-[#425E55] dark:border-[#93B4A8]'
                  : 'bg-[#EFE8DD] dark:bg-[#C5A37A]/15 text-[#6F5231] dark:text-[#DFC4A3] border-[#C5AB89] dark:border-[#C5A37A]/40'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              {!bypass ? 'Автотюн: УВІМК' : 'Сирий голос (Bypass)'}
            </button>
          </StudioTooltip>

          <StudioTooltip
            title="Педаль автотюну (Hold)"
            description="Поки ви тримаєте цю кнопку затиснутою — автотюн працює; коли відпускаєте — звук миттєво повертається до природного голосу."
            tip="Зручно, щоб акцентувати лише окремі слова або фінальну ноту."
          >
            <button
              type="button"
              onPointerDown={onPunchHoldStart}
              onPointerUp={onPunchHoldEnd}
              onPointerLeave={onPunchHoldEnd}
              onPointerCancel={onPunchHoldEnd}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md border select-none transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                !bypass
                  ? 'bg-[#E3EBE8] dark:bg-[#84A89B]/20 text-[#2D473F] dark:text-[#CFE0DA] border-[#9EB7AE] dark:border-[#84A89B]/55'
                  : 'bg-[#F2F0EB] dark:bg-[#232826] text-[#2B302D] dark:text-[#DCE0DE] border-[#BEB9AE] dark:border-[#383F3C] hover:border-[#4E6E64] dark:hover:border-[#84A89B]'
              }`}
            >
              Тримай для автотюну
            </button>
          </StudioTooltip>

          <div className="flex items-center p-0.5 bg-[#F2F0EB] dark:bg-[#161918] border border-[#C2BDB2] dark:border-[#303634] rounded-md">
            <StudioTooltip
              title="Сирий запис (Dry)"
              description="Записує чистий звук із мікрофона без автотюну, щоб потім крутити будь-які налаштування й тестувати пресети на цьому дублі."
            >
              <button
                type="button"
                disabled={isRecording}
                onClick={() => onChangeRecordingMode('dry')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                  recordingMode === 'dry'
                    ? 'bg-[#EFE8DD] dark:bg-[#C5A37A]/20 text-[#6F5231] dark:text-[#DFC4A3]'
                    : 'text-[#5C625F] dark:text-[#8E9691] hover:text-[#242826] dark:hover:text-[#E4E7E5]'
                }`}
              >
                Сирий (Dry)
              </button>
            </StudioTooltip>
            <StudioTooltip
              title="Запис з автотюном (Wet)"
              description="Записує голос уже після автотюну та мастеринг-ланцюга (включно з моментами вмикання/вимикання через Пробіл)."
            >
              <button
                type="button"
                disabled={isRecording}
                onClick={() => onChangeRecordingMode('wet')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                  recordingMode === 'wet'
                    ? 'bg-[#E3EBE8] dark:bg-[#84A89B]/20 text-[#2D473F] dark:text-[#CFE0DA]'
                    : 'text-[#5C625F] dark:text-[#8E9691] hover:text-[#242826] dark:hover:text-[#E4E7E5]'
                }`}
              >
                З автотюном (Wet)
              </button>
            </StudioTooltip>
          </div>

          <StudioTooltip
            title="Запис вокалу у WAV / стиснутий формат"
            description="Починає або зупиняє запис із мікрофона. Готовий дубль можна запустити по колу в автотюні або скачати."
          >
            <button
              type="button"
              onClick={onToggleRecording}
              className={`flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                isRecording
                  ? 'bg-[#9E5650] dark:bg-[#C37C75] text-[#F6F4F0] dark:text-[#161918] hover:bg-[#8B4A45] dark:hover:bg-[#CE8D86]'
                  : 'bg-[#F1E3E1] dark:bg-[#C37C75]/15 text-[#7C3F39] dark:text-[#E4B4AF] border border-[#CFA9A4] dark:border-[#C37C75]/40 hover:bg-[#E9D5D2] dark:hover:bg-[#C37C75]/25'
              }`}
            >
              {isRecording ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Зупинити ({formatDuration(recordingElapsedSec)})
                </>
              ) : (
                <>
                  <Circle className="w-3.5 h-3.5 fill-current" />
                  Запис з мікрофона
                </>
              )}
            </button>
          </StudioTooltip>
        </div>
      </div>

      {takes.length === 0 ? (
        <div className="px-4 py-3 text-xs text-[#565C59] dark:text-[#98A19C]">
          Порада: для запису переходу «чиста нота → автотюн» оберіть{' '}
          <span className="text-[#3B584F] dark:text-[#9EBFAF] font-medium">«З автотюном (Wet)»</span>, натисніть «Запис з мікрофона», тягніть ноту й натискайте/тримайте{' '}
          <span className="text-[#3B584F] dark:text-[#9EBFAF] font-medium">«Тримай для автотюну»</span> (або{' '}
          <span className="font-mono">Пробіл</span>).
        </div>
      ) : (
        <div className="studio-scroll divide-y divide-[#C6C1B6] dark:divide-[#2E3432] max-h-48 overflow-y-auto">
          {takes.map((take) => {
            const isTesting = activeTakeId === take.id;
            return (
              <div
                key={take.id}
                className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 hover:bg-[#EAE7E1]/60 dark:hover:bg-[#232826]/60 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#242826] dark:text-[#E4E7E5]">
                    {take.name}
                  </div>
                  <div className="text-[11px] font-mono text-[#5C625F] dark:text-[#8E9691] tabular-nums mt-0.5">
                    {take.signalMode === 'dry' ? 'Dry (Сирий)' : 'Wet (Автотюн)'} ·{' '}
                    {take.durationSec.toFixed(1)} с · {(take.sampleRate / 1000).toFixed(1)} kHz ·{' '}
                    {(take.wavBlob.size / 1024).toFixed(0)} KB · {take.createdAt}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onTestTakeInTuner(take)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap cursor-pointer ${
                      isTesting
                        ? 'bg-[#E3EBE8] dark:bg-[#84A89B]/20 border-[#4E6E64] dark:border-[#84A89B] text-[#2D473F] dark:text-[#CFE0DA]'
                        : 'bg-[#E8E4DC] dark:bg-[#232826] border-[#BEB9AE] dark:border-[#383F3C] text-[#2B302D] dark:text-[#DCE0DE] hover:border-[#4E6E64] dark:hover:border-[#84A89B]'
                    }`}
                  >
                    <Play className="w-3 h-3 fill-current" />
                    {isTesting ? 'Тестується зараз' : 'Тестувати в автотюні'}
                  </button>

                  <button
                    type="button"
                    onClick={() => onDownloadWav(take)}
                    className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-mono font-medium rounded bg-[#E3EBE8] dark:bg-[#84A89B]/15 hover:bg-[#D7E3DE] dark:hover:bg-[#84A89B]/25 text-[#2D473F] dark:text-[#CFE0DA] cursor-pointer whitespace-nowrap transition-colors"
                  >
                    <Download className="w-3 h-3" />
                    .WAV
                  </button>

                  {take.compressedBlob && (
                    <button
                      type="button"
                      onClick={() => onDownloadCompressed(take)}
                      className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-mono font-medium rounded bg-[#E8E4DC] dark:bg-[#2A302E] hover:bg-[#DDD8CE] dark:hover:bg-[#343B38] text-[#353A37] dark:text-[#CFD4D1] cursor-pointer whitespace-nowrap transition-colors"
                    >
                      <Download className="w-3 h-3" />
                      .{take.compressedExt}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onDeleteTake(take.id)}
                    title="Видалити дубль"
                    className="p-1.5 text-[#757B78] dark:text-[#7E8682] hover:text-[#9E5650] dark:hover:text-[#C37C75] cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
