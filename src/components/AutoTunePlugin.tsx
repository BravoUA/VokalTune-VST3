import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Link2,
  Mic,
  Play,
  Power,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Waves,
} from 'lucide-react';
import type {
  AbCompareMode,
  BufferSize,
  CapturedMidiNote,
  EditableVocalNote,
  GraphAnalysisData,
  HarmonyIntervalDegree,
  HarmonyVoiceSettings,
  InputSourceMode,
  LiveTelemetry,
  PitchPoint,
  QualityMode,
  ScaleId,
  TunerSettings,
  VocalInputType,
} from '../types/studio';
import { NOTE_NAMES_SHARP, SCALE_DISPLAY_ORDER, SCALES, buildNoteMask, midiToNoteName } from '../audio/musicTheory';
import { AbCompareSwitch } from './AbCompareSwitch';
import { CircularPitchMeter } from './CircularPitchMeter';
import { GraphModeEditor } from './GraphModeEditor';
import { PianoScaleKeyboard } from './PianoScaleKeyboard';
import { PitchCanvas } from './PitchCanvas';
import { RotaryKnob } from './RotaryKnob';
import { StudioTooltip } from './StudioTooltip';

const HARMONY_INTERVAL_OPTIONS: Array<{ deg: HarmonyIntervalDegree; label: string }> = [
  { deg: -7, label: 'Окт ↓' },
  { deg: -4, label: '-5 (Кв)' },
  { deg: -2, label: '-3 (Терц)' },
  { deg: 2, label: '+3 (Терц)' },
  { deg: 4, label: '+5 (Кв)' },
  { deg: 7, label: 'Окт ↑' },
];

export interface QuickTunerPreset {
  id: string;
  label: string;
  hint: string;
  patch: Partial<TunerSettings>;
}

export const QUICK_TUNER_PRESETS: QuickTunerPreset[] = [
  {
    id: 'modern-pop',
    label: 'Сучасний Поп',
    hint: 'Збалансована атака (18 мс) та плавний перехід між нотами (40 мс).',
    patch: {
      correctionEnabled: true,
      correctionPercent: 100,
      retuneSpeedMs: 18,
      noteTransitionMs: 40,
      toleranceCents: 0,
      toleranceTimeMs: 0,
      humanizePercent: 25,
      flexTunePercent: 30,
      vibratoEnabled: true,
      vibratoControlPercent: 0,
      formantPreserve: true,
      formantShiftSemitones: 0,
      transposeSemitones: 0,
      dryWetMix: 100,
    },
  },
  {
    id: 'antares-hard',
    label: 'Класичний Hard (0.1 мс)',
    hint: 'Миттєва фіксація ноти (0.1 мс) зі згладженими переходами — поп і треп.',
    patch: {
      correctionEnabled: true,
      correctionPercent: 100,
      retuneSpeedMs: 0.1,
      noteTransitionMs: 15,
      toleranceCents: 0,
      toleranceTimeMs: 0,
      humanizePercent: 0,
      flexTunePercent: 0,
      vibratoEnabled: true,
      vibratoControlPercent: -85,
      formantPreserve: true,
      dryWetMix: 100,
    },
  },
  {
    id: 'smooth-modern',
    label: 'Швидка атака + Глісандо',
    hint: 'Speed 0.1 мс і Note Transition 136.2 мс для виразного сучасного автотюну.',
    patch: {
      correctionEnabled: true,
      correctionPercent: 100,
      retuneSpeedMs: 0.1,
      noteTransitionMs: 136.2,
      toleranceCents: 0,
      toleranceTimeMs: 0,
      humanizePercent: 0,
      flexTunePercent: 0,
      vibratoEnabled: true,
      vibratoControlPercent: 0,
      formantPreserve: true,
      dryWetMix: 100,
    },
  },
  {
    id: 'natural-transparent',
    label: 'Прозорий (М’який)',
    hint: 'Делікатна корекція (55 мс), зберігає живий тембр і вібрато.',
    patch: {
      correctionEnabled: true,
      correctionPercent: 85,
      retuneSpeedMs: 55,
      noteTransitionMs: 110,
      toleranceCents: 15,
      toleranceTimeMs: 25,
      humanizePercent: 60,
      flexTunePercent: 65,
      vibratoEnabled: true,
      vibratoControlPercent: 0,
      formantPreserve: true,
      dryWetMix: 92,
    },
  },
  {
    id: 'rnb-vibrato',
    label: 'R&B / Соул (+Вібрато)',
    hint: 'Свобода для мелізмів і плавне контрольоване вібрато на довгих нотах.',
    patch: {
      correctionEnabled: true,
      correctionPercent: 95,
      retuneSpeedMs: 14,
      noteTransitionMs: 75,
      toleranceCents: 0,
      toleranceTimeMs: 0,
      humanizePercent: 35,
      flexTunePercent: 45,
      vibratoEnabled: true,
      vibratoControlPercent: 45,
      vibratoRateHz: 5.4,
      vibratoOnsetMs: 160,
      formantPreserve: true,
      dryWetMix: 100,
    },
  },
  {
    id: 'acapella-chromatic',
    label: 'Акапела (Хроматичний)',
    hint: 'Усі 12 півтонів активні — підходить для співу без мінусовки.',
    patch: {
      scaleId: 'chromatic',
      customNoteMask: buildNoteMask(0, 'chromatic'),
      correctionEnabled: true,
      correctionPercent: 100,
      retuneSpeedMs: 16,
      noteTransitionMs: 36,
      toleranceCents: 0,
      toleranceTimeMs: 0,
      humanizePercent: 20,
      flexTunePercent: 35,
      vibratoEnabled: true,
      vibratoControlPercent: -25,
      formantPreserve: true,
      dryWetMix: 100,
    },
  },
];

const BUFFER_OPTIONS: BufferSize[] = [64, 128, 256, 512];

const RANGE_OPTIONS: Array<{ id: VocalInputType; label: string; hz: string }> = [
  { id: 'low_male', label: 'Баритон / Бас', hz: '72–420 Hz' },
  { id: 'alto_tenor', label: 'Альт / Тенор', hz: '105–680 Hz' },
  { id: 'soprano', label: 'Сопрано', hz: '165–1020 Hz' },
];

interface AutoTunePluginProps {
  isDark: boolean;
  isRunning: boolean;
  sourceMode: InputSourceMode;
  loadedFileName: string | null;
  tuner: TunerSettings;
  abMode: AbCompareMode;
  telemetry: LiveTelemetry;
  pitchHistory: PitchPoint[];
  capturedNotes: CapturedMidiNote[];
  onChangeTuner: (next: TunerSettings) => void;
  onStartStop: () => void;
  onChangeSourceMode: (mode: InputSourceMode) => void;
  onUploadFile: (file: File) => void;
  onToggleBypass: () => void;
  onPunchHoldStart: () => void;
  onPunchHoldEnd: () => void;
  onToggleAbMode: () => void;
  onClearSession: () => void;
  onAutoDetectKey: () => void;
  onOpenReaperModal: () => void;
  // Elite Graph Mode & MIDI props
  graphAnalysis?: GraphAnalysisData | null;
  graphNotes?: EditableVocalNote[];
  onAnalyzeGraphMode?: () => void;
  onChangeGraphNotes?: (next: EditableVocalNote[], pushUndo?: boolean) => void;
  onGraphUndo?: () => void;
  onGraphRedo?: () => void;
  canGraphUndo?: boolean;
  canGraphRedo?: boolean;
  onRenderWithGraphEdits?: () => void;
  isRenderingFile?: boolean;
  activeMidiTargetNote?: number | null;
}

export function AutoTunePlugin({
  isDark,
  isRunning,
  sourceMode,
  loadedFileName,
  tuner,
  abMode,
  telemetry,
  pitchHistory,
  capturedNotes,
  onChangeTuner,
  onStartStop,
  onChangeSourceMode,
  onUploadFile,
  onToggleBypass,
  onPunchHoldStart,
  onPunchHoldEnd,
  onToggleAbMode,
  onClearSession,
  onAutoDetectKey,
  onOpenReaperModal,
  graphAnalysis = null,
  graphNotes = [],
  onAnalyzeGraphMode,
  onChangeGraphNotes,
  onGraphUndo,
  onGraphRedo,
  canGraphUndo = false,
  canGraphRedo = false,
  onRenderWithGraphEdits,
  isRenderingFile = false,
  activeMidiTargetNote = null,
}: AutoTunePluginProps) {
  const [pluginMode, setPluginMode] = useState<'auto' | 'graph'>('auto');
  const [graphSubTab, setGraphSubTab] = useState<'live' | 'editor'>('editor');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('modern-pop');
  const [hold, setHold] = useState(false);
  const [heldSnapshot, setHeldSnapshot] = useState({
    noteName: '—',
    targetName: '—',
    cents: 0,
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const update = (patch: Partial<TunerSettings>) => {
    onChangeTuner({ ...tuner, ...patch });
  };

  // Keep latest detected pitch ready when user toggles Hold
  useEffect(() => {
    if (!hold && telemetry.signalDetected) {
      setHeldSnapshot({
        noteName: telemetry.noteName,
        targetName: telemetry.targetNoteName,
        cents: telemetry.centError,
      });
    }
  }, [hold, telemetry.signalDetected, telemetry.noteName, telemetry.targetNoteName, telemetry.centError]);

  const activePreset = useMemo(
    () => QUICK_TUNER_PRESETS.find((p) => p.id === selectedPresetId) ?? QUICK_TUNER_PRESETS[0],
    [selectedPresetId]
  );

  const isPresetModified = useMemo(() => {
    const p = activePreset.patch;
    return (
      (p.retuneSpeedMs !== undefined && p.retuneSpeedMs !== tuner.retuneSpeedMs) ||
      (p.noteTransitionMs !== undefined &&
        p.noteTransitionMs !== (tuner.noteTransitionMs ?? tuner.retuneSpeedMs)) ||
      (p.toleranceCents !== undefined && p.toleranceCents !== (tuner.toleranceCents ?? 0)) ||
      (p.toleranceTimeMs !== undefined && p.toleranceTimeMs !== (tuner.toleranceTimeMs ?? 0)) ||
      (p.correctionEnabled !== undefined &&
        p.correctionEnabled !== (tuner.correctionEnabled !== false)) ||
      (p.correctionPercent !== undefined && p.correctionPercent !== (tuner.correctionPercent ?? 100)) ||
      (p.vibratoEnabled !== undefined && p.vibratoEnabled !== (tuner.vibratoEnabled !== false)) ||
      (p.humanizePercent !== undefined && p.humanizePercent !== tuner.humanizePercent) ||
      (p.flexTunePercent !== undefined && p.flexTunePercent !== tuner.flexTunePercent) ||
      (p.vibratoControlPercent !== undefined &&
        p.vibratoControlPercent !== tuner.vibratoControlPercent) ||
      (p.dryWetMix !== undefined && p.dryWetMix !== tuner.dryWetMix)
    );
  }, [activePreset, tuner]);

  const applyPresetByIndex = (idx: number) => {
    const wrapped = (idx + QUICK_TUNER_PRESETS.length) % QUICK_TUNER_PRESETS.length;
    const next = QUICK_TUNER_PRESETS[wrapped];
    setSelectedPresetId(next.id);
    update(next.patch);
  };

  const handleRootOrScaleChange = (rootNote: number, scaleId: ScaleId) => {
    update({
      rootNote,
      scaleId,
      customNoteMask: buildNoteMask(rootNote, scaleId),
    });
  };

  const handleTogglePitchClass = (pc: number) => {
    const nextMask = [...tuner.customNoteMask];
    nextMask[pc] = !nextMask[pc];
    update({ customNoteMask: nextMask });
  };

  const transposeVal = tuner.transposeSemitones ?? 0;
  const refPitchVal = tuner.referencePitchHz ?? 440;
  const enabledNotesCount = tuner.customNoteMask.filter(Boolean).length;
  const currentPresetIdx = QUICK_TUNER_PRESETS.findIndex((p) => p.id === selectedPresetId);

  const correctionEnabled = tuner.correctionEnabled !== false;
  const correctionPct = tuner.correctionPercent ?? 100;
  const noteTransitionMs = tuner.noteTransitionMs ?? tuner.retuneSpeedMs;
  const toleranceCents = tuner.toleranceCents ?? 0;
  const toleranceTimeMs = tuner.toleranceTimeMs ?? 0;
  const isLinked = !!tuner.linkSpeedTransition;
  const vibratoEnabled = tuner.vibratoEnabled !== false;
  const vibratoDisplayPct = Math.round(100 + (tuner.vibratoControlPercent ?? 0));

  const handleSpeedChange = (val: number) => {
    const clamped = Math.max(0.1, Math.min(800, Number(val.toFixed(1))));
    if (isLinked) {
      update({ retuneSpeedMs: clamped, noteTransitionMs: clamped });
    } else {
      update({ retuneSpeedMs: clamped });
    }
  };

  const handleTransitionChange = (val: number) => {
    const clamped = Math.max(0.1, Math.min(800, Number(val.toFixed(1))));
    if (isLinked) {
      update({ noteTransitionMs: clamped, retuneSpeedMs: clamped });
    } else {
      update({ noteTransitionMs: clamped });
    }
  };

  const handleToggleLink = () => {
    const nextLinked = !isLinked;
    if (nextLinked) {
      update({ linkSpeedTransition: true, noteTransitionMs: tuner.retuneSpeedMs });
    } else {
      update({ linkSpeedTransition: false });
    }
  };

  return (
    <section
      aria-label="VokalTune Автотюн"
      className="w-full rounded-xl overflow-hidden border border-[#BEB9AE] dark:border-[#333A37] bg-[#DCD8CF] dark:bg-[#1E2321] shadow-[0_8px_28px_rgba(20,24,22,0.08)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.42)]"
    >
      {/* Row 1: Slim Plugin Title & Transport Bar */}
      <div className="px-4 py-2 bg-[#EAE7E0] dark:bg-[#1A1E1D] border-b border-[#C6C1B6] dark:border-[#2E3432] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-0.5 rounded-md bg-[#DDD9D0] dark:bg-[#131615] border border-[#C2BDB2] dark:border-[#2C3230]">
            {(
              [
                ['demo', 'Демо', Waves],
                ['mic', 'Мікрофон', Mic],
              ] as Array<[InputSourceMode, string, typeof Waves]>
            ).map(([mode, label, Icon]) => {
              const active = sourceMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onChangeSourceMode(mode)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#F4F2EC] dark:bg-[#2A302E] text-[#242826] dark:text-[#E4E7E5] shadow-xs'
                      : 'text-[#5A605D] dark:text-[#8E9691] hover:text-[#242826] dark:hover:text-[#E4E7E5]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer max-w-[140px] ${
                sourceMode === 'file'
                  ? 'bg-[#F4F2EC] dark:bg-[#2A302E] text-[#242826] dark:text-[#E4E7E5] shadow-xs'
                  : 'text-[#5A605D] dark:text-[#8E9691] hover:text-[#242826] dark:hover:text-[#E4E7E5]'
              }`}
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {loadedFileName ? loadedFileName : 'Файл'}
              </span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onUploadFile(file);
                e.target.value = '';
              }}
            />
          </div>

          <StudioTooltip
            title="Запустити або зупинити аудіодвигун"
            description="Вмикає обробку обраного джерела сигналу в реальному часі."
            placement="bottom"
          >
            <button
              type="button"
              onClick={onStartStop}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isRunning
                  ? 'bg-[#F1E3E1] dark:bg-[#C37C75]/18 text-[#7E3F3A] dark:text-[#DF9E98] border border-[#CFA9A4] dark:border-[#C37C75]/40 hover:bg-[#EAD7D4]'
                  : 'bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] hover:bg-[#3F5B52] dark:hover:bg-[#96B7AB]'
              }`}
            >
              {isRunning ? (
                <>
                  <Square className="w-3 h-3 fill-current" />
                  Зупинити
                </>
              ) : (
                <>
                  <Play className="w-3 h-3 fill-current" />
                  Запустити
                </>
              )}
            </button>
          </StudioTooltip>
        </div>

        <div className="hidden xl:flex items-center gap-2 text-xs font-semibold tracking-[0.18em] text-[#3E4441] dark:text-[#B9C1BC] select-none">
          <span className="text-[#4E6E64] dark:text-[#84A89B]">BRAVOUA</span>
          <span aria-hidden="true" className="text-[#9AA09C] dark:text-[#4F5854]">·</span>
          <span>VOKALTUNE</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <AbCompareSwitch
            mode={abMode}
            onToggle={onToggleAbMode}
            compact
            placement="bottom"
          />

          <StudioTooltip
            title="Підключити або скачати як плагін для REAPER"
            description="Завантажте готовий нативний JSFX-плагін (.jsfx) для REAPER із поточними налаштуваннями або підключіть студію наживо."
            placement="bottom"
          >
            <button
              type="button"
              onClick={onOpenReaperModal}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#B8B3A7] dark:border-[#3B423F] bg-[#F2F0EB] dark:bg-[#232826] text-[#2B302D] dark:text-[#DCE0DE] hover:border-[#4E6E64] dark:hover:border-[#84A89B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#4E6E64] dark:text-[#84A89B]" />
              Плагін REAPER
            </button>
          </StudioTooltip>

          <StudioTooltip
            title={tuner.bypass ? 'Увімкнути автотюн (Пробіл)' : 'Вимкнути автотюн / Bypass (Пробіл)'}
            description="Миттєво перемикає пітч-корекцію без клацань під час співу чи прослуховування."
            placement="bottom"
          >
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleBypass();
              }}
              aria-pressed={!tuner.bypass}
              aria-label={tuner.bypass ? 'Автотюн вимкнено' : 'Автотюн увімкнено'}
              className={`p-1.5 rounded-md border transition-colors cursor-pointer shrink-0 ${
                !tuner.bypass
                  ? 'bg-[#E3EBE8] dark:bg-[#84A89B]/18 border-[#8FAEA3] dark:border-[#84A89B]/45 text-[#3B584F] dark:text-[#9EBFAF]'
                  : 'bg-[#EFE8DD] dark:bg-[#C5A37A]/15 border-[#CBB497] dark:border-[#C5A37A]/40 text-[#8F6D46] dark:text-[#C5A37A]'
              }`}
            >
              <Power className="w-4 h-4" />
            </button>
          </StudioTooltip>
        </div>
      </div>

      {/* Row 2: Hardware Top Strip (Key/Scale | OLED Preset + Mode | Mini Knobs) */}
      <div className="px-4 py-3 bg-[#E3DFD7] dark:bg-[#232826] border-b border-[#BEB9AE] dark:border-[#323936] grid grid-cols-1 lg:grid-cols-12 items-center gap-4">
        {/* Left: Gate + Key + Scale + Auto-Key */}
        <div className="lg:col-span-4 flex flex-wrap items-center justify-center lg:justify-start gap-3">
          <RotaryKnob
            label="Поріг"
            value={tuner.inputGateDb}
            min={-60}
            max={-10}
            step={1}
            defaultValue={-38}
            size="sm"
            formatValue={(v) => `${v} dB`}
            tooltipTitle="Поріг шуму (Gate)"
            tooltipDescription="Відсікає тихий шум кімнати та подих між фразами, щоб тюнер не реагував на тишу."
            onChange={(v) => update({ inputGateDb: v })}
          />

          <div className="h-12 w-px bg-[#C5C0B5] dark:bg-[#353C39] hidden sm:block" />

          <div className="flex items-end gap-2">
            <div>
              <label
                htmlFor="vt-key-select"
                className="block text-[11px] font-medium text-[#545A57] dark:text-[#98A19C] mb-1"
              >
                Тоніка
              </label>
              <select
                id="vt-key-select"
                value={tuner.rootNote}
                onChange={(e) => handleRootOrScaleChange(Number(e.target.value), tuner.scaleId)}
                className="h-8 px-2 text-xs font-mono font-semibold rounded-md bg-[#F2F0EB] dark:bg-[#191D1C] border border-[#BEB9AE] dark:border-[#383F3C] text-[#242826] dark:text-[#E4E7E5] focus:outline-none focus:border-[#4E6E64] dark:focus:border-[#84A89B] cursor-pointer"
              >
                {NOTE_NAMES_SHARP.map((name, idx) => (
                  <option key={name} value={idx}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="vt-scale-select"
                className="block text-[11px] font-medium text-[#545A57] dark:text-[#98A19C] mb-1"
              >
                Лад (Scale)
              </label>
              <select
                id="vt-scale-select"
                value={tuner.scaleId}
                onChange={(e) =>
                  handleRootOrScaleChange(tuner.rootNote, e.target.value as ScaleId)
                }
                className="h-8 px-2 text-xs font-medium rounded-md bg-[#F2F0EB] dark:bg-[#191D1C] border border-[#BEB9AE] dark:border-[#383F3C] text-[#242826] dark:text-[#E4E7E5] focus:outline-none focus:border-[#4E6E64] dark:focus:border-[#84A89B] cursor-pointer max-w-[172px]"
              >
                {SCALE_DISPLAY_ORDER.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            <StudioTooltip
              title="Авто-визначення тональності (Auto-Key)"
              description="Аналізує завантажений аудіофайл або останні заспівані ноти та автоматично підбирає найближчу тональність і лад."
              placement="bottom"
            >
              <button
                type="button"
                onClick={onAutoDetectKey}
                className="h-8 px-2.5 text-xs font-semibold rounded-md bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] hover:bg-[#3F5B52] dark:hover:bg-[#96B7AB] transition-colors flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Auto Key
              </button>
            </StudioTooltip>
          </div>
        </div>

        {/* Center: OLED Preset Display + Auto / Graph Mode Switch */}
        <div className="lg:col-span-4 flex flex-col items-center gap-2 max-w-[340px] w-full mx-auto">
          <div className="w-full h-9 px-2 rounded-md bg-[#1A1E1D] border border-[#313835] flex items-center justify-between gap-1.5 shadow-inner">
            <button
              type="button"
              onClick={() => applyPresetByIndex(currentPresetIdx - 1)}
              aria-label="Попередній пресет"
              className="p-1 text-[#8E9691] hover:text-[#E4E7E5] cursor-pointer shrink-0"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <select
              aria-label="Вибір пресету автотюну"
              value={selectedPresetId}
              onChange={(e) => {
                const idx = QUICK_TUNER_PRESETS.findIndex((p) => p.id === e.target.value);
                if (idx >= 0) applyPresetByIndex(idx);
              }}
              className="flex-1 min-w-0 bg-transparent text-center text-xs font-medium text-[#9EBFAF] focus:outline-none cursor-pointer truncate"
            >
              {QUICK_TUNER_PRESETS.map((p) => (
                <option
                  key={p.id}
                  value={p.id}
                  className="bg-[#1A1E1D] text-[#E4E7E5]"
                >
                  {p.id === selectedPresetId && isPresetModified ? `*${p.label}` : p.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => applyPresetByIndex(currentPresetIdx + 1)}
              aria-label="Наступний пресет"
              className="p-1 text-[#8E9691] hover:text-[#E4E7E5] cursor-pointer shrink-0"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="w-full grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setPluginMode('auto')}
              aria-pressed={pluginMode === 'auto'}
              className={`h-7 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                pluginMode === 'auto'
                  ? 'bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] border-[#3F5B52] dark:border-[#96B7AB]'
                  : 'bg-[#D2CEC4] dark:bg-[#191D1C] text-[#434946] dark:text-[#98A19C] border-[#B8B3A7] dark:border-[#323936] hover:text-[#242826] dark:hover:text-[#E4E7E5]'
              }`}
            >
              Авто-режим
            </button>
            <button
              type="button"
              onClick={() => setPluginMode('graph')}
              aria-pressed={pluginMode === 'graph'}
              className={`h-7 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                pluginMode === 'graph'
                  ? 'bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] border-[#3F5B52] dark:border-[#96B7AB]'
                  : 'bg-[#D2CEC4] dark:bg-[#191D1C] text-[#434946] dark:text-[#98A19C] border-[#B8B3A7] dark:border-[#323936] hover:text-[#242826] dark:hover:text-[#E4E7E5]'
              }`}
            >
              Графік пітчу
            </button>
          </div>
        </div>

        {/* Right: 4 Mini Knobs (Formant, Transpose, Detune Hz, Mix) */}
        <div className="lg:col-span-4 flex items-center justify-center lg:justify-end gap-4 sm:gap-5">
          <RotaryKnob
            label="Форманта"
            value={tuner.formantShiftSemitones}
            min={-12}
            max={12}
            step={0.5}
            defaultValue={0}
            size="sm"
            bipolar
            toggleActive={tuner.formantPreserve}
            onToggle={() => update({ formantPreserve: !tuner.formantPreserve })}
            formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`}
            tooltipTitle="Форманта (Тембр голосу)"
            tooltipDescription="Змінює характер гортані без зміни висоти ноти. Крапка зліва від назви вмикає автозбереження природного тембру."
            onChange={(v) => update({ formantShiftSemitones: v })}
          />

          <RotaryKnob
            label="Транспон."
            value={transposeVal}
            min={-12}
            max={12}
            step={1}
            defaultValue={0}
            size="sm"
            bipolar
            formatValue={(v) => `${v > 0 ? '+' : ''}${v}`}
            tooltipTitle="Транспонування (Transpose)"
            tooltipDescription="Зсуває виправлену висоту голосу на задану кількість півтонів вгору або вниз."
            onChange={(v) => update({ transposeSemitones: v })}
          />

          <RotaryKnob
            label="Еталон"
            value={refPitchVal}
            min={415}
            max={465}
            step={0.5}
            defaultValue={440}
            size="sm"
            bipolar={false}
            formatValue={(v) => `${v.toFixed(1)} Hz`}
            tooltipTitle="Опорна частота (A4)"
            tooltipDescription="Стандартний стрій — 440.0 Hz. Змініть, якщо ваш інструмент або мінусовка налаштовані, наприклад, у 432 Hz."
            onChange={(v) => update({ referencePitchHz: v })}
          />

          <RotaryKnob
            label="Мікс"
            value={tuner.dryWetMix}
            min={0}
            max={100}
            step={1}
            defaultValue={100}
            size="sm"
            formatValue={(v) => `${v}%`}
            tooltipTitle="Баланс Dry / Wet"
            tooltipDescription="Співвідношення між оригінальним голосом (0%) та обробленим сигналом автотюну (100%)."
            onChange={(v) => update({ dryWetMix: v })}
          />
        </div>
      </div>

      {/* Row 3: Central Stage — Auto Mode (Symmetrical Knobs + Dial) OR Graph Mode */}
      {pluginMode === 'auto' ? (
        <div className="relative bg-gradient-to-b from-[#DCD8CF] to-[#D1CDC2] dark:from-[#262C2A] dark:to-[#1E2321] px-4 sm:px-7 pt-6 pb-4">
          {tuner.bypass && (
            <div className="mb-3 text-center text-xs font-medium text-[#8F6D46] dark:text-[#C5A37A]">
              Автотюн у режимі Bypass — натисніть Пробіл або кнопку живлення, щоб активувати корекцію
            </div>
          )}
          {!tuner.bypass && !correctionEnabled && (
            <div className="mb-3 text-center text-xs font-medium text-[#8F6D46] dark:text-[#C5A37A]">
              Корекція висоти вимкнена (CORRECTION OFF) — індикація працює без зміщення тону
            </div>
          )}

          {/* Main 3-Zone Stage: Speed/Tolerance/Transition + Vibrato | Pitch Meter | Correction + Formant */}
          <div className="max-w-[1180px] mx-auto grid grid-cols-1 lg:grid-cols-12 items-stretch gap-5">
            {/* LEFT ZONE: SPEED · TOLERANCE · NOTE TRANSITION · LINK + VIBRATO BAR */}
            <div className="lg:col-span-5 py-2 lg:pr-5 lg:border-r lg:border-[#BEB9AE]/55 dark:lg:border-[#343B38]/65 flex flex-col justify-between gap-4">
              <div className="flex items-start justify-around gap-2 sm:gap-3">
                {/* SPEED (Attack) */}
                <div className="flex flex-col items-center gap-1.5">
                  <div className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#1A1E1D] border border-[#313835] font-mono tabular-nums text-xs font-semibold text-[#9EBFAF]">
                    <span>{tuner.retuneSpeedMs.toFixed(1)}</span>
                    <span className="text-[10px] text-[#7E8782]">ms</span>
                  </div>
                  <RotaryKnob
                    label="SPEED"
                    value={Math.max(0.1, tuner.retuneSpeedMs)}
                    min={0.1}
                    max={800}
                    step={0.1}
                    defaultValue={18}
                    size="md"
                    formatValue={(v) => `${v.toFixed(1)} мс`}
                    tooltipTitle="SPEED (Швидкість атаки)"
                    tooltipDescription="Швидкість підтягування початкової атаки ноти до правильного тону. 0.1 мс — майже миттєва реакція."
                    onChange={handleSpeedChange}
                  />
                </div>

                {/* Center: TOLERANCE (CENTS & TIME) + LINK */}
                <div className="flex flex-col items-center gap-2 pt-0.5">
                  <span className="text-[10px] font-semibold tracking-[0.14em] text-[#565C59] dark:text-[#98A19C]">
                    TOLERANCE
                  </span>
                  <div className="flex items-start gap-2">
                    <div className="flex flex-col items-center gap-1">
                      <div className="px-1.5 py-0.5 rounded bg-[#1A1E1D] border border-[#313835] font-mono tabular-nums text-[10px] text-[#C8CECB] min-w-[38px] text-center">
                        {toleranceCents <= 0 ? 'Off' : `${toleranceCents}¢`}
                      </div>
                      <RotaryKnob
                        label="CENTS"
                        value={toleranceCents}
                        min={0}
                        max={100}
                        step={1}
                        defaultValue={0}
                        size="sm"
                        formatValue={(v) => (v <= 0 ? 'Off' : `${v}¢`)}
                        tooltipTitle="TOLERANCE CENTS (Поріг у центах)"
                        tooltipDescription="Відхилення в центах перед перемиканням на нову ноту. Off — перемикається одразу без затримок."
                        onChange={(v) => update({ toleranceCents: v })}
                      />
                    </div>

                    <div className="flex flex-col items-center gap-1">
                      <div className="px-1.5 py-0.5 rounded bg-[#1A1E1D] border border-[#313835] font-mono tabular-nums text-[10px] text-[#C8CECB] min-w-[42px] text-center">
                        {toleranceTimeMs <= 0 ? 'Off' : `${toleranceTimeMs}ms`}
                      </div>
                      <RotaryKnob
                        label="TIME"
                        value={toleranceTimeMs}
                        min={0}
                        max={500}
                        step={5}
                        defaultValue={0}
                        size="sm"
                        formatValue={(v) => (v <= 0 ? 'Off' : `${v} мс`)}
                        tooltipTitle="TOLERANCE TIME (Поріг у часі)"
                        tooltipDescription="Час утримання нової ноти перед переходом на неї. Off — перемикання без очікування."
                        onChange={(v) => update({ toleranceTimeMs: v })}
                      />
                    </div>
                  </div>

                  <div className="w-full flex items-center gap-1.5 pt-1">
                    <div className="flex-1 h-px bg-[#B8B3A7] dark:bg-[#3A413E]" />
                    <StudioTooltip
                      title="LINK (Зв'язати Speed і Note Transition)"
                      description="Синхронізує швидкість атаки та час переходу між нотами, щоб змінювати обидва параметри одночасно."
                      placement="top"
                    >
                      <button
                        type="button"
                        onClick={handleToggleLink}
                        aria-pressed={isLinked}
                        className={`flex items-center gap-1 px-2.5 py-1 rounded border text-[10px] font-semibold tracking-wider transition-colors cursor-pointer ${
                          isLinked
                            ? 'bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] border-[#3F5B52] dark:border-[#96B7AB]'
                            : 'bg-[#D6D2C9] dark:bg-[#232826] text-[#4E5451] dark:text-[#98A19C] border-[#B8B3A7] dark:border-[#3A413E] hover:text-[#242826] dark:hover:text-[#E4E7E5]'
                        }`}
                      >
                        <Link2 className="w-3 h-3" />
                        LINK
                      </button>
                    </StudioTooltip>
                    <div className="flex-1 h-px bg-[#B8B3A7] dark:bg-[#3A413E]" />
                  </div>
                </div>

                {/* NOTE TRANSITION (Glide) */}
                <div className="flex flex-col items-center gap-1.5">
                  <div className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#1A1E1D] border border-[#313835] font-mono tabular-nums text-xs font-semibold text-[#9EBFAF]">
                    <span>{noteTransitionMs.toFixed(1)}</span>
                    <span className="text-[10px] text-[#7E8782]">ms</span>
                  </div>
                  <RotaryKnob
                    label="NOTE TRANSITION"
                    value={Math.max(0.1, noteTransitionMs)}
                    min={0.1}
                    max={800}
                    step={0.1}
                    defaultValue={40}
                    size="md"
                    formatValue={(v) => `${v.toFixed(1)} мс`}
                    tooltipTitle="NOTE TRANSITION (Перехід між нотами)"
                    tooltipDescription="Час плавного глісандо при переході з однієї ноти на іншу. Дозволяє поєднати миттєву атаку Speed 0.1 ms і плавні переходи."
                    onChange={handleTransitionChange}
                  />
                </div>
              </div>

              {/* Bottom Bar: VIBRATO ON + 0–200% Slider */}
              <div className="pt-3 border-t border-[#C6C1B6] dark:border-[#2E3432] flex items-center gap-3">
                <span className="text-[11px] font-semibold tracking-wider text-[#3B403D] dark:text-[#C8CECB] shrink-0">
                  VIBRATO
                </span>
                <button
                  type="button"
                  onClick={() => update({ vibratoEnabled: !vibratoEnabled })}
                  aria-pressed={vibratoEnabled}
                  className={`px-2.5 py-1 rounded border text-[10px] font-semibold tracking-wider transition-colors cursor-pointer shrink-0 ${
                    vibratoEnabled
                      ? 'bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] border-[#3F5B52] dark:border-[#96B7AB]'
                      : 'bg-[#D6D2C9] dark:bg-[#232826] text-[#565C59] dark:text-[#8E9691] border-[#B8B3A7] dark:border-[#3A413E]'
                  }`}
                >
                  {vibratoEnabled ? 'ON' : 'OFF'}
                </button>
                <div className="flex-1 flex flex-col gap-0.5 min-w-[100px]">
                  <input
                    type="range"
                    aria-label="VIBRATO 0-200%"
                    min={0}
                    max={200}
                    step={1}
                    value={vibratoDisplayPct}
                    disabled={!vibratoEnabled}
                    onChange={(e) => update({ vibratoControlPercent: Number(e.target.value) - 100 })}
                    onDoubleClick={() => update({ vibratoControlPercent: 0 })}
                    className={`w-full studio-slider ${!vibratoEnabled ? 'opacity-45' : ''}`}
                  />
                  <div className="flex justify-between text-[9px] font-mono text-[#686E6B] dark:text-[#7E8782] select-none">
                    <span>0%</span>
                    <span>100%</span>
                    <span>200%</span>
                  </div>
                </div>
                <div className="px-2 py-0.5 rounded bg-[#1A1E1D] border border-[#313835] font-mono tabular-nums text-xs font-semibold text-[#C8CECB] min-w-[52px] text-center shrink-0">
                  {vibratoEnabled ? `${vibratoDisplayPct}%` : '100%'}
                </div>
              </div>
            </div>

            {/* CENTER: Circular Pitch Meter + IN/OUT */}
            <div className="lg:col-span-4 flex flex-col items-center justify-center gap-3">
              <CircularPitchMeter
                telemetry={telemetry}
                bypass={tuner.bypass || !correctionEnabled}
                abMode={abMode}
                hold={hold}
                heldNoteName={heldSnapshot.noteName}
                heldTargetName={heldSnapshot.targetName}
                heldCents={heldSnapshot.cents}
                onToggleHold={() => setHold((prev) => !prev)}
              />
              {/* Compact Flex-Tune & Humanize pair below the meter */}
              <div className="flex items-center justify-center gap-6">
                <RotaryKnob
                  label="Flex-Tune"
                  value={tuner.flexTunePercent}
                  min={0}
                  max={100}
                  step={1}
                  defaultValue={30}
                  size="sm"
                  formatValue={(v) => `${v}%`}
                  tooltipTitle="Flex-Tune (Гнучкість)"
                  tooltipDescription="Послаблює притягування поблизу ідеальної ноти, пропускаючи природні під'їзди та мелізми."
                  onChange={(v) => update({ flexTunePercent: v })}
                />
                <RotaryKnob
                  label="Humanize"
                  value={tuner.humanizePercent}
                  min={0}
                  max={100}
                  step={1}
                  defaultValue={25}
                  size="sm"
                  formatValue={(v) => `${v}%`}
                  tooltipTitle="Humanize (Олюднення)"
                  tooltipDescription="Сповільнює корекцію на довгих тягнутих нотах, зберігаючи живу інтонацію."
                  onChange={(v) => update({ humanizePercent: v })}
                />
              </div>
            </div>

            {/* RIGHT ZONE: CORRECTION ON + 1–100% + FORMANT (Corrected / Non-Corrected) */}
            <div className="lg:col-span-3 py-2 lg:pl-5 lg:border-l lg:border-[#BEB9AE]/55 dark:lg:border-[#343B38]/65 flex flex-col items-center justify-between gap-4">
              <div className="w-full flex flex-col items-center gap-2">
                <span className="text-[11px] font-semibold tracking-[0.14em] text-[#3B403D] dark:text-[#C8CECB]">
                  CORRECTION
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => update({ correctionEnabled: !correctionEnabled })}
                    aria-pressed={correctionEnabled}
                    className={`px-3 py-1 rounded border text-[11px] font-semibold tracking-wider transition-colors cursor-pointer ${
                      correctionEnabled
                        ? 'bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] border-[#3F5B52] dark:border-[#96B7AB]'
                        : 'bg-[#D6D2C9] dark:bg-[#232826] text-[#565C59] dark:text-[#8E9691] border-[#B8B3A7] dark:border-[#3A413E]'
                    }`}
                  >
                    {correctionEnabled ? 'ON' : 'OFF'}
                  </button>
                  <div className="px-2.5 py-1 rounded bg-[#1A1E1D] border border-[#313835] font-mono tabular-nums text-xs font-semibold text-[#9EBFAF] min-w-[54px] text-center">
                    {correctionPct}%
                  </div>
                </div>
                <RotaryKnob
                  label="Сила корекції"
                  value={correctionPct}
                  min={1}
                  max={100}
                  step={1}
                  defaultValue={100}
                  size="lg"
                  disabled={!correctionEnabled}
                  formatValue={(v) => `${v}%`}
                  tooltipTitle="CORRECTION (1–100%)"
                  tooltipDescription="Визначає, наскільки сильно вокал підтягується до цільової ноти. 100% — максимальне вирівнювання без відхилень."
                  onChange={(v) => update({ correctionPercent: v })}
                />
              </div>

              <div className="w-full pt-3 border-t border-[#C6C1B6] dark:border-[#2E3432] flex flex-col items-center gap-1.5">
                <span className="text-[10px] font-semibold tracking-[0.14em] text-[#565C59] dark:text-[#98A19C]">
                  FORMANT
                </span>
                <StudioTooltip
                  title="FORMANT (Corrected / Non-Corrected)"
                  description="Corrected зберігає природний тембр голосу навіть при значному зміщенні нот вгору чи вниз, запобігаючи ефекту «бурундука» або грубого баса."
                  placement="top"
                >
                  <button
                    type="button"
                    onClick={() => update({ formantPreserve: !tuner.formantPreserve })}
                    aria-pressed={tuner.formantPreserve}
                    className={`w-full max-w-[176px] px-3 py-1.5 rounded-md border text-xs font-semibold transition-colors cursor-pointer ${
                      tuner.formantPreserve
                        ? 'bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] border-[#3F5B52] dark:border-[#96B7AB]'
                        : 'bg-[#D6D2C9] dark:bg-[#232826] text-[#4E5451] dark:text-[#98A19C] border-[#B8B3A7] dark:border-[#3A413E] hover:text-[#242826] dark:hover:text-[#E4E7E5]'
                    }`}
                  >
                    {tuner.formantPreserve ? 'Corrected' : 'Non-Corrected'}
                  </button>
                </StudioTooltip>
              </div>
            </div>
          </div>

          {/* Quiet centered live telemetry line + Advanced drawer tab */}
          <div className="mt-6 flex flex-col items-center gap-2">
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-[#5A605D] dark:text-[#8E9691]">
              <span>
                F0 {telemetry.detectedFreqHz > 0 ? `${telemetry.detectedFreqHz.toFixed(1)} Hz` : '0.0 Hz'}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {telemetry.noteName} → {telemetry.targetNoteName}
              </span>
              <span aria-hidden="true">·</span>
              <span>Буфер {tuner.bufferSize} ({telemetry.latencyMs.toFixed(1)} мс)</span>
              <span aria-hidden="true">·</span>
              <span>Ноти {capturedNotes.length}</span>
            </div>

            <button
              type="button"
              onClick={() => setAdvancedOpen((prev) => !prev)}
              aria-expanded={advancedOpen}
              className="mt-1 px-4 py-1 text-[11px] font-medium rounded-t-md bg-[#E6E2DA] dark:bg-[#1B201E] border border-b-0 border-[#B8B3A7] dark:border-[#343B38] text-[#454B48] dark:text-[#A8B0AC] hover:text-[#242826] dark:hover:text-[#E4E7E5] flex items-center gap-1 cursor-pointer -mb-4"
            >
              Додатково
              {advancedOpen ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col">
          <div className="px-4 py-1.5 bg-[#262B29] border-t border-[#323936] flex items-center justify-between text-[11px]">
            <div className="flex items-center p-0.5 rounded bg-[#141716] border border-[#2E3432]">
              <button
                type="button"
                onClick={() => setGraphSubTab('editor')}
                className={`px-2.5 py-0.5 rounded cursor-pointer transition-colors ${
                  graphSubTab === 'editor'
                    ? 'bg-[#84A89B] text-[#151817] font-semibold'
                    : 'text-[#959E99] hover:text-[#E4E7E5]'
                }`}
              >
                Редактор нот (Вітербі)
              </button>
              <button
                type="button"
                onClick={() => setGraphSubTab('live')}
                className={`px-2.5 py-0.5 rounded cursor-pointer transition-colors ${
                  graphSubTab === 'live'
                    ? 'bg-[#84A89B] text-[#151817] font-semibold'
                    : 'text-[#959E99] hover:text-[#E4E7E5]'
                }`}
              >
                Живий графік
              </button>
            </div>
            <span className="text-[#8E9691] hidden sm:inline">
              Перетягуйте ноти вгору/вниз · Shift = вільні центи · Ctrl+Z = скасувати
            </span>
          </div>

          {graphSubTab === 'editor' && onAnalyzeGraphMode && onChangeGraphNotes ? (
            <GraphModeEditor
              analysis={graphAnalysis}
              notes={graphNotes}
              customNoteMask={tuner.customNoteMask}
              hasLoadedFile={!!loadedFileName}
              onAnalyze={onAnalyzeGraphMode}
              onChangeNotes={onChangeGraphNotes}
              onUndo={onGraphUndo ?? (() => {})}
              onRedo={onGraphRedo ?? (() => {})}
              canUndo={canGraphUndo}
              canRedo={canGraphRedo}
              onRenderWithEdits={onRenderWithGraphEdits ?? (() => {})}
              isRendering={isRenderingFile}
            />
          ) : (
            <PitchCanvas
              embedded
              isDark={isDark}
              isRunning={isRunning}
              sourceMode={sourceMode}
              loadedFileName={loadedFileName}
              tuner={tuner}
              abMode={abMode}
              telemetry={telemetry}
              pitchHistory={pitchHistory}
              capturedNotes={capturedNotes}
              onStartStop={onStartStop}
              onChangeSourceMode={onChangeSourceMode}
              onUploadFile={onUploadFile}
              onToggleBypass={onToggleBypass}
              onToggleAbMode={onToggleAbMode}
              onClearSession={onClearSession}
            />
          )}
        </div>
      )}

      {/* Expandable Advanced Tray */}
      {pluginMode === 'auto' && advancedOpen && (
        <div className="px-4 sm:px-6 py-3.5 bg-[#E6E2DA] dark:bg-[#1B201E] border-t border-[#BEB9AE] dark:border-[#323936] flex flex-wrap items-center justify-between gap-4 text-xs">
          {/* Quick Vibrato & Retune */}
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-[#565C59] dark:text-[#98A19C] whitespace-nowrap">
                Частота вібрато
              </span>
              <input
                type="range"
                min={3.5}
                max={8.0}
                step={0.1}
                value={tuner.vibratoRateHz}
                onChange={(e) => update({ vibratoRateHz: Number(e.target.value) })}
                className="w-24 studio-slider"
              />
              <span className="font-mono tabular-nums text-[11px] text-[#2B302D] dark:text-[#DCE0DE] w-11">
                {tuner.vibratoRateHz.toFixed(1)} Hz
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] text-[#565C59] dark:text-[#98A19C] whitespace-nowrap">
                Вступ (Onset)
              </span>
              <input
                type="range"
                min={0}
                max={600}
                step={10}
                value={tuner.vibratoOnsetMs}
                onChange={(e) => update({ vibratoOnsetMs: Number(e.target.value) })}
                className="w-24 studio-slider"
              />
              <span className="font-mono tabular-nums text-[11px] text-[#2B302D] dark:text-[#DCE0DE] w-12">
                {tuner.vibratoOnsetMs} мс
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] text-[#565C59] dark:text-[#98A19C] whitespace-nowrap">
                Вихід
              </span>
              <input
                type="range"
                min={-12}
                max={12}
                step={0.5}
                value={tuner.outputGainDb}
                onChange={(e) => update({ outputGainDb: Number(e.target.value) })}
                className="w-24 studio-slider"
              />
              <span className="font-mono tabular-nums text-[11px] text-[#2B302D] dark:text-[#DCE0DE] w-12">
                {tuner.outputGainDb > 0 ? '+' : ''}
                {tuner.outputGainDb.toFixed(1)} dB
              </span>
            </div>
          </div>

          {/* Buffer Size + Punch-in Pedal + Clear */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-[#565C59] dark:text-[#98A19C]">Буфер:</span>
              <div className="flex items-center p-0.5 rounded bg-[#D7D3C9] dark:bg-[#141716] border border-[#BEB9AE] dark:border-[#2E3432]">
                {BUFFER_OPTIONS.map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => update({ bufferSize: sz })}
                    className={`px-2 py-0.5 text-[11px] font-mono tabular-nums rounded cursor-pointer transition-colors ${
                      tuner.bufferSize === sz
                        ? 'bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] font-semibold'
                        : 'text-[#545A57] dark:text-[#98A19C] hover:text-[#242826] dark:hover:text-[#E4E7E5]'
                    }`}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onPointerDown={onPunchHoldStart}
              onPointerUp={onPunchHoldEnd}
              onPointerLeave={onPunchHoldEnd}
              onPointerCancel={onPunchHoldEnd}
              className="px-2.5 py-1 text-[11px] font-medium rounded border border-[#B8B3A7] dark:border-[#3A413E] bg-[#F2F0EB] dark:bg-[#232826] text-[#2B302D] dark:text-[#DCE0DE] hover:border-[#4E6E64] select-none cursor-pointer whitespace-nowrap"
            >
              Тримай для автотюну
            </button>

            <button
              type="button"
              onClick={onClearSession}
              title="Очистити графік і MIDI-ноти"
              className="p-1.5 rounded border border-[#B8B3A7] dark:border-[#3A413E] bg-[#F2F0EB] dark:bg-[#232826] text-[#5A605D] dark:text-[#98A19C] hover:text-[#242826] dark:hover:text-[#E4E7E5] cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Elite Engine Row: Quality Mode, Sibilant Guard, MIDI Target Pitch */}
          <div className="w-full pt-3 mt-1 border-t border-[#C9C4BA] dark:border-[#2C3330] flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-[#565C59] dark:text-[#98A19C]">Якість:</span>
                <div className="flex items-center p-0.5 rounded bg-[#D7D3C9] dark:bg-[#141716] border border-[#BEB9AE] dark:border-[#2E3432]">
                  {([
                    { id: 'low_latency', label: 'Low-Latency (12 мс)' },
                    { id: 'high_quality', label: 'HQ Lookahead (28 мс)' },
                  ] as Array<{ id: QualityMode; label: string }>).map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => update({ qualityMode: q.id })}
                      className={`px-2 py-0.5 text-[11px] rounded cursor-pointer transition-colors ${
                        (tuner.qualityMode ?? 'low_latency') === q.id
                          ? 'bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] font-semibold'
                          : 'text-[#545A57] dark:text-[#98A19C] hover:text-[#242826] dark:hover:text-[#E4E7E5]'
                      }`}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#565C59] dark:text-[#98A19C] whitespace-nowrap">
                  Захист шиплячих
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={tuner.sibilantGuard ?? 85}
                  onChange={(e) => update({ sibilantGuard: Number(e.target.value) })}
                  className="w-20 studio-slider"
                />
                <span className="font-mono tabular-nums text-[11px] text-[#2B302D] dark:text-[#DCE0DE] w-9">
                  {tuner.sibilantGuard ?? 85}%
                </span>
              </div>

              <label className="flex items-center gap-1.5 text-[11px] text-[#2B302D] dark:text-[#DCE0DE] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={!!tuner.midiTargetEnabled}
                  onChange={(e) => update({ midiTargetEnabled: e.target.checked })}
                  className="accent-[#4E6E64]"
                />
                MIDI Target Pitch
                {activeMidiTargetNote ? (
                  <span className="font-mono text-[#4E6E64] dark:text-[#84A89B] font-semibold">
                    ({midiToNoteName(activeMidiTargetNote)})
                  </span>
                ) : null}
              </label>
            </div>
          </div>

          {/* 4-Voice Diatonic Harmony Engine */}
          <div className="w-full pt-3 border-t border-[#C9C4BA] dark:border-[#2C3330] flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-[11px] font-semibold text-[#2B302D] dark:text-[#DCE0DE] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={!!tuner.harmonyEnabled}
                  onChange={(e) => update({ harmonyEnabled: e.target.checked })}
                  className="accent-[#4E6E64]"
                />
                Гармонайзер (діатонічні бек-вокали, до 4 голосів)
              </label>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#565C59] dark:text-[#98A19C]">Мікс гармоній</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={tuner.harmonyMix ?? 35}
                  onChange={(e) => update({ harmonyMix: Number(e.target.value) })}
                  className="w-24 studio-slider"
                />
                <span className="font-mono tabular-nums text-[11px] text-[#2B302D] dark:text-[#DCE0DE] w-9">
                  {tuner.harmonyMix ?? 35}%
                </span>
              </div>
            </div>

            {tuner.harmonyEnabled && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {(tuner.harmonyVoices ?? []).map((voice: HarmonyVoiceSettings, idx: number) => {
                  const updateVoice = (patch: Partial<HarmonyVoiceSettings>) => {
                    const list = [...(tuner.harmonyVoices ?? [])];
                    list[idx] = { ...list[idx], ...patch };
                    update({ harmonyVoices: list });
                  };
                  return (
                    <div
                      key={voice.id}
                      className={`p-2 rounded border text-[11px] flex flex-col gap-1.5 ${
                        voice.enabled
                          ? 'bg-[#F2F0EB] dark:bg-[#242A28] border-[#4E6E64] dark:border-[#6A8C80]'
                          : 'bg-[#DDD9D0]/60 dark:bg-[#161918] border-[#BEB9AE] dark:border-[#2C3230] opacity-70'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <label className="flex items-center gap-1.5 cursor-pointer font-medium">
                          <input
                            type="checkbox"
                            checked={voice.enabled}
                            onChange={(e) => updateVoice({ enabled: e.target.checked })}
                            className="accent-[#4E6E64]"
                          />
                          Голос {idx + 1}
                        </label>
                        <select
                          value={voice.degree}
                          onChange={(e) =>
                            updateVoice({ degree: Number(e.target.value) as HarmonyIntervalDegree })
                          }
                          className="bg-transparent border border-[#B8B3A7] dark:border-[#3A413E] rounded px-1 py-0.5 text-[10px] font-mono"
                        >
                          {HARMONY_INTERVAL_OPTIONS.map((opt) => (
                            <option key={opt.deg} value={opt.deg} className="bg-[#1F2422] text-[#E4E7E5]">
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-[#565C59] dark:text-[#98A19C]">
                        <span>{voice.gainDb > 0 ? `+${voice.gainDb}` : voice.gainDb}dB</span>
                        <input
                          type="range"
                          min={-18}
                          max={3}
                          step={1}
                          value={voice.gainDb}
                          onChange={(e) => updateVoice({ gainDb: Number(e.target.value) })}
                          className="w-20 studio-slider"
                        />
                        <span>{voice.pan < 0 ? `L${Math.abs(Math.round(voice.pan * 100))}` : voice.pan > 0 ? `R${Math.round(voice.pan * 100)}` : 'C'}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Row 4: Dark Strip Above Keyboard (Scale info + Vocal Range Selector) */}
      <div className="px-4 py-2 bg-[#1E2221] border-t border-[#2E3432] flex flex-wrap items-center justify-between gap-3 text-[11px] text-[#A2ABA6]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono tabular-nums text-[#C9D1CD]">
            Ноти в ладі: {enabledNotesCount}/12
          </span>
          <span aria-hidden="true" className="text-[#565E5A]">·</span>
          <span className="hidden sm:inline">
            Клікніть по клавіші, щоб дозволити або вимкнути ноту в усіх октавах
          </span>
          {enabledNotesCount < 12 && (
            <button
              type="button"
              onClick={() => handleRootOrScaleChange(tuner.rootNote, 'chromatic')}
              className="text-[#9EBFAF] hover:underline cursor-pointer whitespace-nowrap"
            >
              Увімкнути всі
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[#88918C] hidden md:inline">Діапазон:</span>
          <div className="flex items-center p-0.5 rounded bg-[#141716] border border-[#2C3230]">
            {RANGE_OPTIONS.map((opt) => {
              const active = tuner.inputType === opt.id;
              return (
                <StudioTooltip
                  key={opt.id}
                  title={opt.label}
                  description={`Обмежує детектор частот діапазоном ${opt.hz}, щоб уникнути стрибків на октаву.`}
                  placement="top"
                >
                  <button
                    type="button"
                    onClick={() => update({ inputType: opt.id })}
                    className={`px-2.5 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[#84A89B] text-[#151817] font-semibold'
                        : 'text-[#959E99] hover:text-[#E4E7E5]'
                    }`}
                  >
                    {opt.label}
                  </button>
                </StudioTooltip>
              );
            })}
          </div>
        </div>
      </div>

      {/* Row 5: Interactive 4-Octave Piano Keyboard */}
      <PianoScaleKeyboard
        rootNote={tuner.rootNote}
        customNoteMask={tuner.customNoteMask}
        inputType={tuner.inputType}
        activeTargetMidi={telemetry.targetMidiNote}
        signalDetected={telemetry.signalDetected}
        onTogglePitchClass={handleTogglePitchClass}
      />
    </section>
  );
}
