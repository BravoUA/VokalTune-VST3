export type NavigationView = 'tuner' | 'mastering' | 'reaper' | 'cloud';

export type ScaleId =
  | 'chromatic'
  | 'major'
  | 'natural_minor'
  | 'harmonic_minor'
  | 'melodic_minor'
  | 'dorian'
  | 'phrygian'
  | 'minor_pentatonic'
  | 'major_pentatonic';

export type BufferSize = 64 | 128 | 256 | 512;

export type InputSourceMode = 'demo' | 'mic' | 'file';

export type VocalInputType = 'alto_tenor' | 'soprano' | 'low_male';

export type AbCompareMode = 'after' | 'before';

export type QualityMode = 'low_latency' | 'high_quality';

export type HarmonyIntervalDegree = -7 | -4 | -2 | 2 | 4 | 7;

export interface HarmonyVoiceSettings {
  id: string;
  enabled: boolean;
  degree: HarmonyIntervalDegree; // diatonic scale degrees: -7=oct down, -4=-5th, -2=-3rd, +2=+3rd, +4=+5th, +7=oct up
  gainDb: number; // -24..+6
  pan: number; // -1..+1
  delayMs: number; // 0..35 ms
  detuneCents: number; // -15..+15
  formantShiftSemitones: number; // -6..+6
}

export interface EditableVocalNote {
  id: string;
  startSec: number;
  endSec: number;
  averageMidi: number;
  nearestMidi: number;
  peakRms: number;
  vibratoDepthCents: number;
  // User edits (non-destructive)
  pitchOffsetSemis: number; // -12..+12 (manual pitch shift relative to snapped or original)
  targetMidiOverride: number | null; // explicit MIDI target when dragged in Graph Mode
  vibratoScale: number; // 0..200% (100 = natural)
  gainDb: number; // -18..+12 dB
  transitionMs: number; // 5..250 ms
  formantOffsetSemis: number; // -6..+6
}

export interface GraphContourFrame {
  timeSec: number;
  rawMidi: number | null;
  voiced: boolean;
  confidence: number;
  rmsDb: number;
}

export interface GraphAnalysisData {
  durationSec: number;
  sampleRate: number;
  hopSec: number;
  frames: GraphContourFrame[];
  notes: EditableVocalNote[];
}

export interface TunerSettings {
  bypass: boolean;
  inputType: VocalInputType;
  rootNote: number; // 0 = C, 1 = C#, ... 11 = B
  scaleId: ScaleId;
  customNoteMask: boolean[]; // 12 booleans (C..B)
  retuneSpeedMs: number; // 0..400 ms
  humanizePercent: number; // 0..100 %
  flexTunePercent: number; // 0..100 %
  formantPreserve: boolean;
  formantShiftSemitones: number; // -12..+12
  inputGateDb: number; // -60..-10 dBFS
  bufferSize: BufferSize;
  dryWetMix: number; // 0..100 %
  outputGainDb: number; // -12..+12 dB
  vibratoControlPercent: number; // -100 (suppress) .. 0 .. +100 (add)
  vibratoRateHz: number; // 3.5..8.0 Hz
  vibratoOnsetMs: number; // 0..600 ms
  transposeSemitones?: number; // -12..+12
  referencePitchHz?: number; // 415..465 Hz (default 440)
  // Elite studio extensions
  qualityMode?: QualityMode; // 'low_latency' | 'high_quality'
  sibilantGuard?: number; // 0..100 % unvoiced/breath bypass protection
  midiTargetEnabled?: boolean; // lock target pitch to incoming MIDI keyboard note
  harmonyEnabled?: boolean;
  harmonyMix?: number; // 0..100 %
  harmonyVoices?: HarmonyVoiceSettings[];
  // Real-time attack / transition / tolerance / correction controls
  correctionEnabled?: boolean; // ON/OFF button next to CORRECTION knob
  correctionPercent?: number; // 1..100 % pull strength toward target note
  noteTransitionMs?: number; // 0.1..800 ms smooth glissando time between adjacent notes
  toleranceCents?: number; // 0 (Off) .. 100 cents threshold before switching notes
  toleranceTimeMs?: number; // 0 (Off) .. 500 ms hold threshold before switching notes
  linkSpeedTransition?: boolean; // link SPEED & NOTE TRANSITION knobs
  vibratoEnabled?: boolean; // ON/OFF toggle for vibrato processing (OFF = untouched 100%)
}

export interface MasteringChainSettings {
  deEsserEnabled: boolean;
  deEsserFreqHz: number;
  deEsserThresholdDb: number;
  eqEnabled: boolean;
  eqLowCutHz: number;
  eqPresenceDb: number;
  eqAirDb: number;
  compressorEnabled: boolean;
  compThresholdDb: number;
  compRatio: number;
  compAttackMs: number;
  compReleaseMs: number;
  saturationEnabled: boolean;
  saturationDrive: number; // 0..100 %
  limiterEnabled: boolean;
  limiterCeilingDb: number; // -3.0..0.0 dBTP
}

export interface LiveTelemetry {
  signalDetected: boolean;
  inputLevelDb: number;
  outputLevelDb: number;
  gainReductionDb: number;
  detectedFreqHz: number;
  detectedMidiFloat: number;
  targetMidiNote: number;
  centError: number;
  noteName: string;
  targetNoteName: string;
  confidence: number;
  latencyMs: number;
  cpuLoadPercent: number;
  lufsIntegrated: number;
}

export interface PitchPoint {
  timeSec: number;
  rawMidi: number | null;
  correctedMidi: number | null;
  confidence: number;
}

export interface CapturedMidiNote {
  id: string;
  midiNote: number;
  noteName: string;
  startSec: number;
  durationSec: number;
  velocity: number;
  avgCentCorrection: number;
}

export interface CloudReleaseNote {
  version: string;
  date: string;
  channel: 'stable' | 'low-latency-beta';
  sizeMb: number;
  sha256: string;
  highlights: string[];
}

export interface CloudStatusResponse {
  installedVersion: string;
  channel: 'stable' | 'low-latency-beta';
  lastCheckedAt: string;
  autoUpdateEnabled: boolean;
  updateAvailable: boolean;
  latestRelease: CloudReleaseNote;
  history: CloudReleaseNote[];
}

export interface VocalPreset {
  id: string;
  name: string;
  author: string;
  category: string;
  updatedAt: string;
  tuner: TunerSettings;
  mastering: MasteringChainSettings;
}

export type RecordingSignalMode = 'dry' | 'wet';

export interface RecordedVocalTake {
  id: string;
  name: string;
  createdAt: string;
  durationSec: number;
  sampleRate: number;
  signalMode: RecordingSignalMode;
  wavBlob: Blob;
  compressedBlob: Blob | null;
  compressedExt: string;
  audioBuffer: AudioBuffer;
}

