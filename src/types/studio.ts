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

