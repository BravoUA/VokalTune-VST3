import { NOTE_NAMES_SHARP } from '../audio/musicTheory';
import type { VocalInputType } from '../types/studio';

interface PianoScaleKeyboardProps {
  rootNote: number;
  customNoteMask: boolean[];
  inputType: VocalInputType;
  activeTargetMidi: number;
  signalDetected: boolean;
  onTogglePitchClass: (pc: number) => void;
}

const WHITE_OFFSETS = [0, 2, 4, 5, 7, 9, 11]; // C, D, E, F, G, A, B
// Black key fractional horizontal positions (in white-key widths) inside a 7-white-key octave
const BLACK_KEYS: Array<{ pc: number; pos: number }> = [
  { pc: 1, pos: 0.65 },  // C#
  { pc: 3, pos: 1.68 },  // D#
  { pc: 6, pos: 3.63 },  // F#
  { pc: 8, pos: 4.66 },  // G#
  { pc: 10, pos: 5.70 }, // A#
];

const OCTAVES = [2, 3, 4, 5]; // C2 .. B5 (4 full octaves = 28 white keys + top C6)

function getRangeMidiBounds(inputType: VocalInputType): [number, number] {
  if (inputType === 'low_male') return [38, 67]; // D2..G4 (~73..392 Hz)
  if (inputType === 'soprano') return [52, 83]; // E3..B5 (~165..988 Hz)
  return [45, 76]; // A2..E5 (~110..659 Hz)
}

export function PianoScaleKeyboard({
  rootNote,
  customNoteMask,
  inputType,
  activeTargetMidi,
  signalDetected,
  onTogglePitchClass,
}: PianoScaleKeyboardProps) {
  const [minRangeMidi, maxRangeMidi] = getRangeMidiBounds(inputType);
  const totalWhiteKeys = OCTAVES.length * 7;

  return (
    <div className="w-full overflow-x-auto studio-scroll bg-[#1A1E1D] select-none">
      <div className="relative min-w-[680px] w-full">
        {/* Top scale indicator strip (inspired by Auto-Tune Pro / Waves Tune) */}
        <div className="h-2.5 flex bg-[#161A19] border-b border-[#2B312F]">
          {OCTAVES.map((oct) =>
            WHITE_OFFSETS.map((pc) => {
              const midi = (oct + 1) * 12 + pc;
              const enabled = customNoteMask[pc];
              const isRoot = pc === rootNote;
              const inRange = midi >= minRangeMidi && midi <= maxRangeMidi;
              return (
                <button
                  key={`strip-${oct}-${pc}`}
                  type="button"
                  onClick={() => onTogglePitchClass(pc)}
                  title={`${NOTE_NAMES_SHARP[pc]}${oct} — ${enabled ? 'у ладі (клік щоб вимкнути)' : 'вимкнена (клік щоб додати)'}`}
                  className="flex-1 h-full px-[1px] py-[2px] cursor-pointer"
                >
                  <span
                    className={`block w-full h-full rounded-[1px] transition-colors ${
                      !enabled
                        ? 'bg-[#282D2B]'
                        : isRoot
                          ? inRange
                            ? 'bg-[#84A89B]'
                            : 'bg-[#84A89B]/45'
                          : inRange
                            ? 'bg-[#5E7E73]'
                            : 'bg-[#5E7E73]/30'
                    }`}
                  />
                </button>
              );
            })
          )}
        </div>

        {/* White + Black Keys */}
        <div className="relative h-[86px] sm:h-[94px] flex">
          {OCTAVES.map((oct) =>
            WHITE_OFFSETS.map((pc) => {
              const midi = (oct + 1) * 12 + pc;
              const enabled = customNoteMask[pc];
              const isRoot = pc === rootNote;
              const inRange = midi >= minRangeMidi && midi <= maxRangeMidi;
              const isLive = signalDetected && Math.round(activeTargetMidi) === midi;

              let bgClass = 'bg-[#F3F1EB] dark:bg-[#D9D7D0] hover:bg-[#E8E5DC] dark:hover:bg-[#E4E2DC]';
              if (!enabled) {
                bgClass = 'bg-[#C4C0B6] dark:bg-[#6E726F] hover:bg-[#B8B4A9]';
              } else if (!inRange) {
                bgClass = 'bg-[#DCD9D1] dark:bg-[#9C9F9B] hover:bg-[#D1CEC5]';
              }
              if (isRoot && enabled) {
                bgClass = inRange
                  ? 'bg-[#C7D8D1] dark:bg-[#9BB5AB] hover:bg-[#B9CEC5]'
                  : 'bg-[#CFD8D4] dark:bg-[#8A9D96]';
              }
              if (isLive) {
                bgClass = 'bg-[#4E6E64] dark:bg-[#84A89B]';
              }

              return (
                <button
                  key={`w-${oct}-${pc}`}
                  type="button"
                  onClick={() => onTogglePitchClass(pc)}
                  aria-label={`Нота ${NOTE_NAMES_SHARP[pc]}${oct}, ${enabled ? 'дозволена' : 'вимкнена'}`}
                  aria-pressed={enabled}
                  className={`relative flex-1 h-full border-r border-[#8E8A80] dark:border-[#242927] last:border-r-0 rounded-b-[2px] transition-colors cursor-pointer flex flex-col justify-end items-center pb-1.5 ${bgClass}`}
                >
                  {!enabled && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-5 w-1.5 h-1.5 rounded-full bg-[#6E6A61]/55 dark:bg-[#1E2221]/55"
                    />
                  )}
                  {(pc === 0 || isRoot) && (
                    <span
                      className={`text-[9px] font-mono tabular-nums font-semibold leading-none ${
                        isLive
                          ? 'text-[#F4F2EC] dark:text-[#151817]'
                          : isRoot && enabled
                            ? 'text-[#28423A] dark:text-[#182823]'
                            : 'text-[#626764] dark:text-[#353A38]'
                      }`}
                    >
                      {pc === 0 ? `C${oct}` : NOTE_NAMES_SHARP[pc]}
                    </span>
                  )}
                </button>
              );
            })
          )}

          {/* Black Keys Overlay */}
          {OCTAVES.map((oct, octIdx) =>
            BLACK_KEYS.map(({ pc, pos }) => {
              const midi = (oct + 1) * 12 + pc;
              const enabled = customNoteMask[pc];
              const isRoot = pc === rootNote;
              const inRange = midi >= minRangeMidi && midi <= maxRangeMidi;
              const isLive = signalDetected && Math.round(activeTargetMidi) === midi;
              const leftPct = ((octIdx * 7 + pos) / totalWhiteKeys) * 100;
              const widthPct = (0.64 / totalWhiteKeys) * 100;

              let bgClass = 'bg-[#262B29] hover:bg-[#343A38] border-[#141716]';
              if (!enabled) {
                bgClass = 'bg-[#464B49] dark:bg-[#323634] opacity-80 border-[#262A28]';
              } else if (isRoot) {
                bgClass = inRange
                  ? 'bg-[#3B584F] border-[#263B34] hover:bg-[#496A60]'
                  : 'bg-[#3B584F]/75 border-[#263B34]';
              }
              if (isLive) {
                bgClass = 'bg-[#4E6E64] dark:bg-[#84A89B] border-[#2A3F38]';
              }

              return (
                <button
                  key={`b-${oct}-${pc}`}
                  type="button"
                  onClick={() => onTogglePitchClass(pc)}
                  aria-label={`Нота ${NOTE_NAMES_SHARP[pc]}${oct}, ${enabled ? 'дозволена' : 'вимкнена'}`}
                  aria-pressed={enabled}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  className={`absolute top-0 h-[56%] z-10 rounded-b-[3px] border-x border-b shadow-[0_3px_5px_rgba(0,0,0,0.35)] transition-colors cursor-pointer flex flex-col justify-end items-center pb-1 ${bgClass}`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1 rounded-full ${
                      isLive
                        ? 'bg-[#F4F2EC] dark:bg-[#151817]'
                        : enabled
                          ? isRoot
                            ? 'bg-[#A6C7BA]'
                            : 'bg-[#7A9B8E]/75'
                          : 'bg-transparent'
                    }`}
                  />
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
