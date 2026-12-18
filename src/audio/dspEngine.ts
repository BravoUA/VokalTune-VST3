import type {
  AbCompareMode,
  CapturedMidiNote,
  EditableVocalNote,
  GraphAnalysisData,
  InputSourceMode,
  LiveTelemetry,
  MasteringChainSettings,
  PitchPoint,
  RecordedVocalTake,
  RecordingSignalMode,
  TunerSettings,
} from '../types/studio';
import {
  detectKeyFromMidiSamples,
  freqToMidiFloat,
  midiToFreq,
  midiToNoteName,
} from './musicTheory';
import {
  BiquadBandPass,
  CepstralFormantFilter,
  computeDiatonicHarmonyMidi,
  detectPitchYIN,
  getVocalRangeBounds,
  maskArrayToBitmask,
  PitchCorrectionTracker,
  PitchSyncShifter,
  segmentNotesFromViterbi,
  SibilanceDetector,
  solveGlobalViterbi,
  StreamingPYinDetector,
  type FrameCandidatesResult,
} from './pitchCore';
import {
  encodeAudioBufferToWavBlob,
  encodeWavBlob,
  mergeFloat32Chunks,
} from './wavEncoder';
import { WORKLET_CODE } from './workletSource';

export { detectPitchYIN };

interface WorkletTelemetrySnapshot {
  signalDetected: boolean;
  inputLevelDb: number;
  detectedFreqHz: number;
  detectedMidiFloat: number;
  targetMidiNote: number;
  centError: number;
  correctedMidi: number;
  confidence: number;
  pitchRatio: number;
}

function makeSaturationCurve(drivePercent: number): Float32Array<ArrayBuffer> {
  const samples = 2048;
  const buf = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buf);
  const k = 1 + (drivePercent / 100) * 14;
  const norm = Math.tanh(k);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = Math.tanh(x * k) / norm;
  }
  return curve;
}

export class VokalTuneDspEngine {
  private ctx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private inputAnalyser: AnalyserNode | null = null;
  private outputAnalyser: AnalyserNode | null = null;
  private outputBuffer: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(2048 * 4));

  // Formant filter bank (3-formant vocal tract shaping)
  private formant1: BiquadFilterNode | null = null;
  private formant2: BiquadFilterNode | null = null;
  private formant3: BiquadFilterNode | null = null;

  // Mastering chain
  private deEsser: BiquadFilterNode | null = null;
  private eqLowCut: BiquadFilterNode | null = null;
  private eqPresence: BiquadFilterNode | null = null;
  private eqAir: BiquadFilterNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private saturation: WaveShaperNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private outputGain: GainNode | null = null;
  private rawMonitorGain: GainNode | null = null;
  private processedMonitorGain: GainNode | null = null;
  private masterMonitorGain: GainNode | null = null;
  private abCompareMode: AbCompareMode = 'after';

  // Sources
  private activeSourceMode: InputSourceMode = 'demo';
  private isRunning = false;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private selectedInputDeviceId: string | null = null;
  private selectedOutputDeviceId: string | null = null;
  private fileSource: AudioBufferSourceNode | null = null;
  private loadedFileBuffer: AudioBuffer | null = null;
  private loadedFileName: string | null = null;
  private fileStartOffsetSec = 0;
  private fileStartAudioTime = 0;
  private demoTimerId: number | null = null;
  private demoOsc: OscillatorNode | null = null;
  private demoVibrato: OscillatorNode | null = null;
  private demoGain: GainNode | null = null;
  private demoStep = 0;

  // Vocal recording state
  private dryRecorderNode: AudioWorkletNode | null = null;
  private wetRecorderNode: AudioWorkletNode | null = null;
  private wetStreamDest: MediaStreamAudioDestinationNode | null = null;
  private isRecordingTake = false;
  private recordingSignalMode: RecordingSignalMode = 'dry';
  private recordedChunks: Float32Array[] = [];
  private mediaRecorder: MediaRecorder | null = null;
  private compressedChunks: Blob[] = [];
  private compressedMimeType = 'audio/webm';
  private compressedExt = 'webm';
  private recordingStartMs = 0;
  private recorderStopResolver: (() => void) | null = null;

  // Telemetry & note-capture state streamed from the AudioWorklet thread
  private lastPitchRatio = 1.0;
  private startTimeMs = 0;
  private workletTelemetry: WorkletTelemetrySnapshot = {
    signalDetected: false,
    inputLevelDb: -60,
    detectedFreqHz: 0,
    detectedMidiFloat: 0,
    targetMidiNote: 0,
    centError: 0,
    correctedMidi: 0,
    confidence: 0,
    pitchRatio: 1.0,
  };
  private activeNoteTrack: {
    midiNote: number;
    startSec: number;
    lastSeenSec: number;
    centSum: number;
    count: number;
    peakVel: number;
  } | null = null;

  private tunerSettings: TunerSettings;
  private masteringSettings: MasteringChainSettings;

  public pitchHistory: PitchPoint[] = [];
  public capturedNotes: CapturedMidiNote[] = [];

  constructor(tuner: TunerSettings, mastering: MasteringChainSettings) {
    this.tunerSettings = tuner;
    this.masteringSettings = mastering;
  }

  private async ensureContext(): Promise<AudioContext> {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      try {
        await this.ctx.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }

      this.inputAnalyser = this.ctx.createAnalyser();
      this.inputAnalyser.fftSize = 2048;
      this.inputAnalyser.smoothingTimeConstant = 0.78;
      this.inputAnalyser.minDecibels = -90;
      this.inputAnalyser.maxDecibels = -10;

      this.workletNode = new AudioWorkletNode(this.ctx, 'vokaltune-pitch-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: 'max',
      });
      this.workletNode.port.onmessage = (e: MessageEvent) => {
        if (!e.data || e.data.type !== 'telemetry' || !e.data.data || !this.isRunning) return;
        this.handleWorkletTelemetry(e.data.data as WorkletTelemetrySnapshot);
      };

      // Formant bank
      this.formant1 = this.ctx.createBiquadFilter();
      this.formant1.type = 'peaking';
      this.formant1.frequency.value = 520;
      this.formant1.Q.value = 2.4;

      this.formant2 = this.ctx.createBiquadFilter();
      this.formant2.type = 'peaking';
      this.formant2.frequency.value = 1480;
      this.formant2.Q.value = 2.8;

      this.formant3 = this.ctx.createBiquadFilter();
      this.formant3.type = 'peaking';
      this.formant3.frequency.value = 2550;
      this.formant3.Q.value = 3.0;

      // Mastering modules
      this.deEsser = this.ctx.createBiquadFilter();
      this.deEsser.type = 'peaking';

      this.eqLowCut = this.ctx.createBiquadFilter();
      this.eqLowCut.type = 'highpass';

      this.eqPresence = this.ctx.createBiquadFilter();
      this.eqPresence.type = 'peaking';
      this.eqPresence.frequency.value = 3200;
      this.eqPresence.Q.value = 1.1;

      this.eqAir = this.ctx.createBiquadFilter();
      this.eqAir.type = 'highshelf';
      this.eqAir.frequency.value = 10500;

      this.compressor = this.ctx.createDynamicsCompressor();
      this.saturation = this.ctx.createWaveShaper();
      this.saturation.oversample = '2x';
      this.limiter = this.ctx.createDynamicsCompressor();
      this.outputGain = this.ctx.createGain();
      this.rawMonitorGain = this.ctx.createGain();
      this.processedMonitorGain = this.ctx.createGain();
      this.masterMonitorGain = this.ctx.createGain();
      this.rawMonitorGain.gain.value = this.abCompareMode === 'before' ? 1 : 0;
      this.processedMonitorGain.gain.value = this.abCompareMode === 'after' ? 1 : 0;
      this.masterMonitorGain.gain.value = 1;

      this.outputAnalyser = this.ctx.createAnalyser();
      this.outputAnalyser.fftSize = 2048;
      this.outputAnalyser.smoothingTimeConstant = 0.78;
      this.outputAnalyser.minDecibels = -90;
      this.outputAnalyser.maxDecibels = -10;

      this.dryRecorderNode = new AudioWorkletNode(this.ctx, 'vokaltune-recorder-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 0,
      });
      this.wetRecorderNode = new AudioWorkletNode(this.ctx, 'vokaltune-recorder-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 0,
      });
      this.wetStreamDest = this.ctx.createMediaStreamDestination();

      const handleRecorderMsg = (mode: RecordingSignalMode) => (e: MessageEvent) => {
        if (!e.data) return;
        if (e.data.type === 'chunk' && this.isRecordingTake && this.recordingSignalMode === mode) {
          this.recordedChunks.push(e.data.samples as Float32Array);
        } else if (e.data.type === 'done' && this.recordingSignalMode === mode) {
          this.recorderStopResolver?.();
          this.recorderStopResolver = null;
        }
      };

      this.dryRecorderNode.port.onmessage = handleRecorderMsg('dry');
      this.wetRecorderNode.port.onmessage = handleRecorderMsg('wet');

      // Parallel A/B Signal Routing:
      // Branch A ("Before"): Raw unprocessed microphone/file signal direct from inputAnalyser
      // Branch B ("After"): Worklet Pitch Tuner -> Formants -> Mastering Chain -> outputGain
      this.inputAnalyser.connect(this.dryRecorderNode);
      this.inputAnalyser.connect(this.rawMonitorGain);
      this.rawMonitorGain.connect(this.masterMonitorGain);

      this.inputAnalyser
        .connect(this.workletNode)
        .connect(this.formant1)
        .connect(this.formant2)
        .connect(this.formant3)
        .connect(this.deEsser)
        .connect(this.eqLowCut)
        .connect(this.eqPresence)
        .connect(this.eqAir)
        .connect(this.compressor)
        .connect(this.saturation)
        .connect(this.limiter)
        .connect(this.outputGain)
        .connect(this.processedMonitorGain)
        .connect(this.masterMonitorGain);

      this.masterMonitorGain.connect(this.outputAnalyser);
      this.outputAnalyser.connect(this.ctx.destination);

      this.masterMonitorGain.connect(this.wetRecorderNode);
      this.masterMonitorGain.connect(this.wetStreamDest);

      this.applySettings(this.tunerSettings, this.masteringSettings);
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    return this.ctx;
  }

  public setAbCompareMode(mode: AbCompareMode) {
    this.abCompareMode = mode;
    if (!this.ctx || !this.rawMonitorGain || !this.processedMonitorGain) return;
    const now = this.ctx.currentTime;
    // Smooth 4ms click-free crossfade between completely unprocessed input and full DSP chain
    this.rawMonitorGain.gain.setTargetAtTime(mode === 'before' ? 1.0 : 0.0, now, 0.004);
    this.processedMonitorGain.gain.setTargetAtTime(mode === 'after' ? 1.0 : 0.0, now, 0.004);
  }

  public applySettings(tuner: TunerSettings, mastering: MasteringChainSettings) {
    this.tunerSettings = tuner;
    this.masteringSettings = mastering;
    if (!this.ctx) return;

    const now = this.ctx.currentTime;

    this.syncWorkletSettings();

    // Formant shift & preservation (0 dB when unshifted)
    this.updateFormantFilters(this.lastPitchRatio);

    if (this.deEsser) {
      this.deEsser.frequency.setTargetAtTime(mastering.deEsserFreqHz, now, 0.02);
      this.deEsser.Q.setTargetAtTime(3.5, now, 0.02);
      const cutDb = mastering.deEsserEnabled
        ? Math.max(-10, Math.min(0, (mastering.deEsserThresholdDb + 10) * 0.35))
        : 0;
      this.deEsser.gain.setTargetAtTime(cutDb, now, 0.02);
    }

    if (this.eqLowCut) {
      this.eqLowCut.frequency.setTargetAtTime(
        mastering.eqEnabled ? mastering.eqLowCutHz : 20,
        now,
        0.02
      );
    }

    if (this.eqPresence) {
      this.eqPresence.gain.setTargetAtTime(
        mastering.eqEnabled ? mastering.eqPresenceDb : 0,
        now,
        0.02
      );
    }

    if (this.eqAir) {
      this.eqAir.gain.setTargetAtTime(mastering.eqEnabled ? mastering.eqAirDb : 0, now, 0.02);
    }

    if (this.compressor) {
      this.compressor.threshold.setTargetAtTime(
        mastering.compressorEnabled ? mastering.compThresholdDb : 0,
        now,
        0.02
      );
      this.compressor.ratio.setTargetAtTime(
        mastering.compressorEnabled ? mastering.compRatio : 1,
        now,
        0.02
      );
      this.compressor.attack.setTargetAtTime(mastering.compAttackMs / 1000, now, 0.02);
      this.compressor.release.setTargetAtTime(mastering.compReleaseMs / 1000, now, 0.02);
      this.compressor.knee.setTargetAtTime(6, now, 0.02);
    }

    if (this.saturation) {
      this.saturation.curve = mastering.saturationEnabled
        ? makeSaturationCurve(mastering.saturationDrive)
        : makeSaturationCurve(0);
    }

    if (this.limiter) {
      this.limiter.threshold.setTargetAtTime(
        mastering.limiterEnabled ? mastering.limiterCeilingDb : 0,
        now,
        0.01
      );
      this.limiter.ratio.setTargetAtTime(mastering.limiterEnabled ? 20 : 1, now, 0.01);
      this.limiter.attack.setTargetAtTime(0.001, now, 0.01);
      this.limiter.release.setTargetAtTime(0.05, now, 0.01);
      this.limiter.knee.setTargetAtTime(0, now, 0.01);
    }

    if (this.outputGain) {
      const linear = Math.pow(10, tuner.outputGainDb / 20);
      this.outputGain.gain.setTargetAtTime(linear, now, 0.02);
    }
  }

  private syncWorkletSettings() {
    if (!this.workletNode) return;
    const t = this.tunerSettings;
    this.workletNode.port.postMessage({
      type: 'settings',
      settings: {
        bypass: t.bypass,
        correctionEnabled: t.correctionEnabled !== false,
        correctionPercent: t.correctionPercent ?? 100,
        inputType: t.inputType ?? 'alto_tenor',
        noteBitmask: maskArrayToBitmask(t.customNoteMask),
        retuneSpeedMs: t.retuneSpeedMs,
        noteTransitionMs: t.noteTransitionMs ?? t.retuneSpeedMs,
        toleranceCents: t.toleranceCents ?? 0,
        toleranceTimeMs: t.toleranceTimeMs ?? 0,
        humanizePercent: t.humanizePercent,
        flexTunePercent: t.flexTunePercent,
        formantPreserve: t.formantPreserve,
        formantShiftSemitones: t.formantShiftSemitones ?? 0,
        inputGateDb: t.inputGateDb,
        dryWetMix: t.dryWetMix,
        vibratoEnabled: t.vibratoEnabled !== false,
        vibratoControlPercent: t.vibratoControlPercent ?? 0,
        vibratoRateHz: t.vibratoRateHz ?? 5.5,
        vibratoOnsetMs: t.vibratoOnsetMs ?? 180,
        transposeSemitones: t.transposeSemitones ?? 0,
        referencePitchHz: t.referencePitchHz ?? 440,
        qualityMode: t.qualityMode ?? 'low_latency',
        sibilantGuard: t.sibilantGuard ?? 85,
        midiTargetEnabled: !!t.midiTargetEnabled,
        harmonyEnabled: !!t.harmonyEnabled,
        harmonyMix: t.harmonyMix ?? 35,
        harmonyVoices: t.harmonyVoices ?? [],
      },
    });
  }

  public setMidiTargetNote(midiNote: number | null): void {
    this.workletNode?.port.postMessage({
      type: 'midiNote',
      note: midiNote,
    });
  }

  private resetWorkletState() {
    this.lastPitchRatio = 1.0;
    this.workletTelemetry = {
      signalDetected: false,
      inputLevelDb: -60,
      detectedFreqHz: 0,
      detectedMidiFloat: 0,
      targetMidiNote: 0,
      centError: 0,
      correctedMidi: 0,
      confidence: 0,
      pitchRatio: 1.0,
    };
    this.workletNode?.port.postMessage({ type: 'reset' });
  }

  private handleWorkletTelemetry(snap: WorkletTelemetrySnapshot) {
    this.workletTelemetry = snap;
    this.lastPitchRatio = Math.max(0.5, Math.min(2.0, snap.pitchRatio || 1.0));
    this.updateFormantFilters(this.lastPitchRatio);

    const elapsedSec = Math.max(0, (performance.now() - this.startTimeMs) / 1000);
    if (snap.signalDetected && snap.targetMidiNote > 0) {
      const vel = Math.max(40, Math.min(127, Math.round(((snap.inputLevelDb + 48) / 48) * 110 + 17)));
      if (!this.activeNoteTrack || this.activeNoteTrack.midiNote !== snap.targetMidiNote) {
        this.finalizeActiveNote(elapsedSec);
        this.activeNoteTrack = {
          midiNote: snap.targetMidiNote,
          startSec: elapsedSec,
          lastSeenSec: elapsedSec,
          centSum: snap.centError,
          count: 1,
          peakVel: vel,
        };
      } else {
        this.activeNoteTrack.lastSeenSec = elapsedSec;
        this.activeNoteTrack.centSum += snap.centError;
        this.activeNoteTrack.count += 1;
        this.activeNoteTrack.peakVel = Math.max(this.activeNoteTrack.peakVel, vel);
      }
    } else {
      this.finalizeActiveNote(elapsedSec);
    }

    const displayCorrected =
      snap.signalDetected
        ? this.tunerSettings.bypass || this.abCompareMode === 'before'
          ? snap.detectedMidiFloat
          : snap.correctedMidi
        : null;

    this.pitchHistory.push({
      timeSec: elapsedSec,
      rawMidi: snap.signalDetected ? snap.detectedMidiFloat : null,
      correctedMidi: displayCorrected,
      confidence: snap.confidence,
    });
    if (this.pitchHistory.length > 260) {
      this.pitchHistory.shift();
    }
  }

  private computeFormantParams(
    pitchRatio: number,
    tuner: TunerSettings
  ): { totalRatio: number; g1: number; g2: number; g3: number } {
    const clampedRatio = Math.max(0.5, Math.min(2.0, pitchRatio || 1.0));
    const manualSt = tuner.formantShiftSemitones;
    const manualRatio = Math.pow(2, manualSt / 12);
    const compRatio = tuner.formantPreserve ? 1 / clampedRatio : 1;
    const totalRatio = Math.max(0.5, Math.min(2.0, manualRatio * compRatio));
    if (tuner.bypass) {
      return { totalRatio: 1, g1: 0, g2: 0, g3: 0 };
    }
    const pitchShiftSt = Math.abs(Math.log2(clampedRatio) * 12);
    const effectiveAmt =
      Math.abs(manualSt) + (tuner.formantPreserve ? pitchShiftSt * 0.55 : 0);
    if (effectiveAmt < 0.05) {
      return { totalRatio, g1: 0, g2: 0, g3: 0 };
    }
    const scale = Math.min(1, effectiveAmt / 6);
    const extra = Math.abs(manualSt) * 0.22;
    return {
      totalRatio,
      g1: 2.0 * scale + extra,
      g2: 2.4 * scale + extra * 1.15,
      g3: 1.3 * scale,
    };
  }

  private updateFormantFilters(_pitchRatio: number) {
    // True spectral envelope formant preservation is now handled inside the
    // AudioWorklet (CepstralFormantFilter). Keep legacy Biquad nodes at exact unity.
    if (!this.ctx || !this.formant1 || !this.formant2 || !this.formant3) return;
    const now = this.ctx.currentTime;
    this.formant1.gain.setTargetAtTime(0, now, 0.02);
    this.formant2.gain.setTargetAtTime(0, now, 0.02);
    this.formant3.gain.setTargetAtTime(0, now, 0.02);
  }

  public async start(mode: InputSourceMode): Promise<void> {
    this.stopSourcesOnly();
    const ctx = await this.ensureContext();
    this.activeSourceMode = mode;
    this.isRunning = true;
    this.startTimeMs = performance.now();
    this.resetWorkletState();
    this.syncWorkletSettings();

    if (mode === 'mic') {
      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        ...(this.selectedInputDeviceId
          ? { deviceId: { exact: this.selectedInputDeviceId } }
          : {}),
      };
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
      });
      this.micStream = stream;
      this.micSource = ctx.createMediaStreamSource(stream);
      this.micSource.connect(this.inputAnalyser!);
    } else if (mode === 'demo') {
      this.startDemoVocalSynth(ctx);
    } else if (mode === 'file') {
      if (!this.loadedFileBuffer) {
        throw new Error('Спочатку завантажте аудіофайл (.wav / .mp3)');
      }
      this.startFileSourceFrom(ctx, this.fileStartOffsetSec);
    }

    if (this.selectedOutputDeviceId) {
      await this.applyOutputSink(ctx, this.selectedOutputDeviceId);
    }
  }

  private async applyOutputSink(ctx: AudioContext, deviceId: string | null): Promise<boolean> {
    const sinkCtx = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (typeof sinkCtx.setSinkId !== 'function') return false;
    try {
      await sinkCtx.setSinkId(deviceId ?? '');
      return true;
    } catch {
      return false;
    }
  }

  public async setInputDevice(deviceId: string | null): Promise<void> {
    this.selectedInputDeviceId = deviceId || null;
    if (this.isRunning && this.activeSourceMode === 'mic') {
      await this.start('mic');
    }
  }

  public async setOutputDevice(deviceId: string | null): Promise<boolean> {
    this.selectedOutputDeviceId = deviceId || null;
    if (!this.ctx) {
      return typeof (AudioContext.prototype as AudioContext & { setSinkId?: unknown }).setSinkId === 'function';
    }
    return this.applyOutputSink(this.ctx, this.selectedOutputDeviceId);
  }

  public getSelectedDevices(): { inputDeviceId: string; outputDeviceId: string } {
    return {
      inputDeviceId: this.selectedInputDeviceId ?? '',
      outputDeviceId: this.selectedOutputDeviceId ?? '',
    };
  }

  public detectLoadedFileKey(): {
    rootNote: number;
    scaleId: 'major' | 'natural_minor';
    confidence: number;
  } | null {
    const buf = this.loadedFileBuffer;
    if (!buf || buf.length < 2048) return null;
    const sr = buf.sampleRate;
    const ch0 = buf.getChannelData(0);
    const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
    const winSize = sr >= 88200 ? 4096 : 2048;
    if (buf.length < winSize) return null;
    const win = new Float32Array(winSize);
    const maxSamples = 120;
    const step = Math.max(winSize >> 1, Math.floor((buf.length - winSize) / maxSamples));
    const [minFreq, maxFreq] = getVocalRangeBounds(this.tunerSettings.inputType);
    const refHz = this.tunerSettings.referencePitchHz ?? 440;
    const detector = new StreamingPYinDetector(sr, winSize);
    const midiSamples: number[] = [];
    const weights: number[] = [];

    for (let pos = 0; pos + winSize <= buf.length; pos += step) {
      if (ch1) {
        for (let i = 0; i < winSize; i++) win[i] = 0.5 * (ch0[pos + i] + ch1[pos + i]);
      } else {
        win.set(ch0.subarray(pos, pos + winSize));
      }
      const est = detector.estimate(win, minFreq, maxFreq, false);
      if (est.voiced && est.rmsDb >= -46 && est.confidence > 0.65) {
        midiSamples.push(freqToMidiFloat(est.freqHz, refHz));
        weights.push(est.confidence * est.confidence);
      }
    }
    return detectKeyFromMidiSamples(midiSamples, weights);
  }

  private startFileSourceFrom(ctx: AudioContext, offsetSec: number) {
    if (this.fileSource) {
      try {
        this.fileSource.stop();
        this.fileSource.disconnect();
      } catch {
        // ignore
      }
      this.fileSource = null;
    }
    if (!this.loadedFileBuffer || !this.inputAnalyser) return;
    const duration = this.loadedFileBuffer.duration;
    const clamped = Math.max(0, Math.min(offsetSec, Math.max(0, duration - 0.1)));
    this.fileStartOffsetSec = clamped;

    const src = ctx.createBufferSource();
    src.buffer = this.loadedFileBuffer;
    src.loop = true;
    src.loopStart = clamped;
    src.loopEnd = duration;
    src.connect(this.inputAnalyser);
    this.fileStartAudioTime = ctx.currentTime;
    src.start(0, clamped);
    this.fileSource = src;
  }

  public setFileStartOffset(offsetSec: number): number {
    if (!this.loadedFileBuffer) {
      this.fileStartOffsetSec = 0;
      return 0;
    }
    const duration = this.loadedFileBuffer.duration;
    const clamped = Math.max(0, Math.min(offsetSec, Math.max(0, duration - 0.1)));
    this.fileStartOffsetSec = clamped;

    if (this.isRunning && this.activeSourceMode === 'file' && this.ctx) {
      this.resetWorkletState();
      this.startFileSourceFrom(this.ctx, clamped);
    }
    return clamped;
  }

  public getFilePlaybackState(): {
    startOffsetSec: number;
    playheadSec: number;
    durationSec: number;
  } {
    if (!this.loadedFileBuffer) {
      return { startOffsetSec: 0, playheadSec: 0, durationSec: 0 };
    }
    const durationSec = this.loadedFileBuffer.duration;
    if (this.isRunning && this.activeSourceMode === 'file' && this.ctx && this.fileSource) {
      const loopLen = Math.max(0.05, durationSec - this.fileStartOffsetSec);
      const elapsed = Math.max(0, this.ctx.currentTime - this.fileStartAudioTime);
      const playheadSec = Math.min(
        durationSec,
        this.fileStartOffsetSec + (elapsed % loopLen)
      );
      return {
        startOffsetSec: this.fileStartOffsetSec,
        playheadSec,
        durationSec,
      };
    }
    return {
      startOffsetSec: this.fileStartOffsetSec,
      playheadSec: this.fileStartOffsetSec,
      durationSec,
    };
  }

  public getLoadedFileWaveformPeaks(targetBuckets?: number): number[] {
    if (!this.loadedFileBuffer) return [];
    const buf = this.loadedFileBuffer;
    const total = buf.length;
    if (total === 0) return [];

    const buckets =
      targetBuckets ?? Math.max(240, Math.min(2400, Math.round(buf.duration * 12)));
    const step = Math.max(1, Math.floor(total / buckets));
    const ch0 = buf.getChannelData(0);
    const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
    const peaks = new Array<number>(buckets).fill(0);

    let globalMax = 0.001;
    for (let b = 0; b < buckets; b++) {
      const start = Math.floor((b * total) / buckets);
      const end = Math.min(total, start + step);
      const stride = Math.max(1, Math.floor((end - start) / 64));
      let peak = 0;
      for (let i = start; i < end; i += stride) {
        const s = ch1 ? 0.5 * (Math.abs(ch0[i]) + Math.abs(ch1[i])) : Math.abs(ch0[i]);
        if (s > peak) peak = s;
      }
      peaks[b] = peak;
      if (peak > globalMax) globalMax = peak;
    }

    const inv = 1 / globalMax;
    for (let b = 0; b < buckets; b++) {
      peaks[b] = Math.min(1, peaks[b] * inv);
    }
    return peaks;
  }

  public async loadAudioFile(file: File): Promise<string> {
    const ctx = await this.ensureContext();
    const arrayBuffer = await file.arrayBuffer();
    this.loadedFileBuffer = await ctx.decodeAudioData(arrayBuffer);
    this.loadedFileName = file.name;
    this.fileStartOffsetSec = 0;
    this.fileStartAudioTime = 0;
    return file.name;
  }

  public async loadAudioBuffer(buffer: AudioBuffer, name?: string): Promise<void> {
    this.loadedFileBuffer = buffer;
    if (name) this.loadedFileName = name;
    this.fileStartOffsetSec = 0;
    this.fileStartAudioTime = 0;
    await this.start('file');
  }

  public getLoadedFileMeta(): {
    name: string;
    durationSec: number;
    sampleRate: number;
    channels: number;
  } | null {
    if (!this.loadedFileBuffer) return null;
    return {
      name: this.loadedFileName ?? 'vocal_file.wav',
      durationSec: this.loadedFileBuffer.duration,
      sampleRate: this.loadedFileBuffer.sampleRate,
      channels: this.loadedFileBuffer.numberOfChannels,
    };
  }

  private startDemoVocalSynth(ctx: AudioContext) {
    // Rich vocal-like sawtooth + formant filter phrase with natural human pitch drift (±38 cents)
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    const subOsc = ctx.createOscillator();
    subOsc.type = 'triangle';

    const formantFilterA = ctx.createBiquadFilter();
    formantFilterA.type = 'bandpass';
    formantFilterA.frequency.value = 680;
    formantFilterA.Q.value = 3.2;

    const formantFilterB = ctx.createBiquadFilter();
    formantFilterB.type = 'lowpass';
    formantFilterB.frequency.value = 2800;

    const gain = ctx.createGain();
    gain.gain.value = 0.0;

    const vibrato = ctx.createOscillator();
    vibrato.frequency.value = 5.4;
    const vibratoDepth = ctx.createGain();
    vibratoDepth.gain.value = 3.2; // subtle natural vocal vibrato

    vibrato.connect(vibratoDepth);
    vibratoDepth.connect(osc.frequency);
    vibratoDepth.connect(subOsc.frequency);

    osc.connect(formantFilterA);
    subOsc.connect(formantFilterA);
    formantFilterA.connect(formantFilterB);
    formantFilterB.connect(gain);
    gain.connect(this.inputAnalyser!);

    osc.start();
    subOsc.start();
    vibrato.start();

    this.demoOsc = osc;
    this.demoVibrato = vibrato;
    this.demoGain = gain;

    // Expressive vocal melody in A minor with intentional human pitch drift in cents
    const phrase: Array<{ midi: number; driftCents: number; vowelHz: number }> = [
      { midi: 57, driftCents: -28, vowelHz: 620 }, // A3
      { midi: 60, driftCents: +34, vowelHz: 780 }, // C4
      { midi: 62, driftCents: -22, vowelHz: 540 }, // D4
      { midi: 64, driftCents: +38, vowelHz: 860 }, // E4
      { midi: 67, driftCents: -31, vowelHz: 700 }, // G4
      { midi: 64, driftCents: +24, vowelHz: 640 }, // E4
      { midi: 62, driftCents: -35, vowelHz: 520 }, // D4
      { midi: 60, driftCents: +19, vowelHz: 750 }, // C4
    ];

    const triggerStep = () => {
      if (!this.ctx || !this.demoOsc || !this.demoGain || !this.isRunning) return;
      const item = phrase[this.demoStep % phrase.length];
      this.demoStep++;

      const driftedMidi = item.midi + item.driftCents / 100;
      const freq = midiToFreq(driftedMidi);
      const t = this.ctx.currentTime;

      this.demoOsc.frequency.setTargetAtTime(freq, t, 0.045);
      subOsc.frequency.setTargetAtTime(freq, t, 0.045);
      formantFilterA.frequency.setTargetAtTime(item.vowelHz, t, 0.08);

      // Syllable breath envelope
      this.demoGain.gain.cancelScheduledValues(t);
      this.demoGain.gain.setValueAtTime(0.02, t);
      this.demoGain.gain.linearRampToValueAtTime(0.28, t + 0.07);
      this.demoGain.gain.setValueAtTime(0.24, t + 0.56);
      this.demoGain.gain.linearRampToValueAtTime(0.01, t + 0.68);
    };

    triggerStep();
    this.demoTimerId = window.setInterval(triggerStep, 700);
  }

  private stopSourcesOnly() {
    if (this.demoTimerId !== null) {
      window.clearInterval(this.demoTimerId);
      this.demoTimerId = null;
    }
    if (this.demoOsc) {
      try {
        this.demoOsc.stop();
        this.demoOsc.disconnect();
      } catch {
        // ignore
      }
      this.demoOsc = null;
    }
    if (this.demoVibrato) {
      try {
        this.demoVibrato.stop();
        this.demoVibrato.disconnect();
      } catch {
        // ignore
      }
      this.demoVibrato = null;
    }
    if (this.demoGain) {
      this.demoGain.disconnect();
      this.demoGain = null;
    }
    if (this.fileSource) {
      try {
        this.fileSource.stop();
        this.fileSource.disconnect();
      } catch {
        // ignore
      }
      this.fileSource = null;
    }
    if (this.micSource) {
      this.micSource.disconnect();
      this.micSource = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
  }

  public stop() {
    this.isRunning = false;
    this.finalizeActiveNote((performance.now() - this.startTimeMs) / 1000);
    this.resetWorkletState();
    this.stopSourcesOnly();
  }

  public clearSession() {
    this.pitchHistory = [];
    this.capturedNotes = [];
    this.activeNoteTrack = null;
    this.startTimeMs = performance.now();
  }

  private finalizeActiveNote(nowSec: number) {
    if (!this.activeNoteTrack) return;
    const durationSec = Math.max(0, this.activeNoteTrack.lastSeenSec - this.activeNoteTrack.startSec);
    if (durationSec >= 0.07) {
      this.capturedNotes.push({
        id: `note-${this.capturedNotes.length + 1}-${Math.round(this.activeNoteTrack.startSec * 1000)}`,
        midiNote: this.activeNoteTrack.midiNote,
        noteName: midiToNoteName(this.activeNoteTrack.midiNote),
        startSec: this.activeNoteTrack.startSec,
        durationSec,
        velocity: this.activeNoteTrack.peakVel,
        avgCentCorrection:
          this.activeNoteTrack.count > 0
            ? this.activeNoteTrack.centSum / this.activeNoteTrack.count
            : 0,
      });
      if (this.capturedNotes.length > 250) {
        this.capturedNotes.shift();
      }
    }
    void nowSec;
    this.activeNoteTrack = null;
  }

  public tickTelemetry(): LiveTelemetry {
    const sampleRate = this.ctx?.sampleRate ?? 48000;
    const bufferLatencyMs = (this.tunerSettings.bufferSize / sampleRate) * 1000;
    const baseOutputLatency = this.ctx ? (this.ctx.baseLatency || 0.005) * 1000 : 2.1;
    const totalLatencyMs = Number((bufferLatencyMs + baseOutputLatency).toFixed(2));

    // Estimate realistic CPU usage proportional to active mastering modules and buffer size
    const activeModules = [
      this.masteringSettings.deEsserEnabled,
      this.masteringSettings.eqEnabled,
      this.masteringSettings.compressorEnabled,
      this.masteringSettings.saturationEnabled,
      this.masteringSettings.limiterEnabled,
    ].filter(Boolean).length;
    const bufferFactor = this.tunerSettings.bufferSize === 64 ? 1.55 : this.tunerSettings.bufferSize === 128 ? 1.15 : 0.85;
    const cpuLoadPercent = this.isRunning
      ? Number(((1.2 + activeModules * 0.24) * bufferFactor).toFixed(1))
      : 0.3;

    if (!this.isRunning || !this.ctx || !this.inputAnalyser || !this.outputAnalyser) {
      return {
        signalDetected: false,
        inputLevelDb: -60,
        outputLevelDb: -60,
        gainReductionDb: 0,
        detectedFreqHz: 0,
        detectedMidiFloat: 0,
        targetMidiNote: 0,
        centError: 0,
        noteName: '—',
        targetNoteName: '—',
        confidence: 0,
        latencyMs: totalLatencyMs,
        cpuLoadPercent,
        lufsIntegrated: -60,
      };
    }

    const snap = this.workletTelemetry;
    this.outputAnalyser.getFloatTimeDomainData(this.outputBuffer);
    let outSumSq = 0;
    for (let i = 0; i < this.outputBuffer.length; i++) {
      outSumSq += this.outputBuffer[i] * this.outputBuffer[i];
    }
    const outRms = Math.sqrt(outSumSq / this.outputBuffer.length);
    const outDb = outRms > 1e-6 ? Math.max(-60, 20 * Math.log10(outRms)) : -60;

    const gainReductionDb =
      this.abCompareMode === 'after' &&
      this.compressor &&
      this.masteringSettings.compressorEnabled
        ? Number(Math.abs(this.compressor.reduction).toFixed(1))
        : 0;

    const signalDetected = snap.signalDetected;
    return {
      signalDetected,
      inputLevelDb: Math.max(-60, Number(snap.inputLevelDb.toFixed(1))),
      outputLevelDb: Number(outDb.toFixed(1)),
      gainReductionDb,
      detectedFreqHz: signalDetected ? Number(snap.detectedFreqHz.toFixed(1)) : 0,
      detectedMidiFloat: signalDetected ? snap.detectedMidiFloat : 0,
      targetMidiNote: signalDetected ? snap.targetMidiNote : 0,
      centError: signalDetected ? Number(snap.centError.toFixed(1)) : 0,
      noteName: signalDetected ? midiToNoteName(snap.detectedMidiFloat) : '—',
      targetNoteName: signalDetected ? midiToNoteName(snap.targetMidiNote) : '—',
      confidence: Number((snap.confidence * 100).toFixed(0)),
      latencyMs: totalLatencyMs,
      cpuLoadPercent,
      lufsIntegrated: Number(Math.max(-60, outDb - 1.8).toFixed(1)),
    };
  }

  public getSourceMode(): InputSourceMode {
    return this.activeSourceMode;
  }

  public getIsRunning(): boolean {
    return this.isRunning;
  }

  public getFrequencySpectrum(
    inputBins: Uint8Array<ArrayBuffer>,
    outputBins: Uint8Array<ArrayBuffer>
  ): { sampleRate: number; binCount: number; minDb: number; maxDb: number } {
    if (!this.ctx || !this.inputAnalyser || !this.outputAnalyser || !this.isRunning) {
      inputBins.fill(0);
      outputBins.fill(0);
      return {
        sampleRate: 48000,
        binCount: inputBins.length,
        minDb: -90,
        maxDb: -10,
      };
    }

    this.inputAnalyser.getByteFrequencyData(inputBins);
    this.outputAnalyser.getByteFrequencyData(outputBins);

    return {
      sampleRate: this.ctx.sampleRate,
      binCount: this.outputAnalyser.frequencyBinCount,
      minDb: this.outputAnalyser.minDecibels,
      maxDb: this.outputAnalyser.maxDecibels,
    };
  }

  public getFormantCentersHz(): [number, number, number] {
    return [
      this.formant1?.frequency.value ?? 520,
      this.formant2?.frequency.value ?? 1480,
      this.formant3?.frequency.value ?? 2550,
    ];
  }

  public getIsRecording(): boolean {
    return this.isRecordingTake;
  }

  public async startMicRecording(mode: RecordingSignalMode): Promise<void> {
    if (this.isRecordingTake) return;

    // Ensure microphone is active as source
    if (!this.isRunning || this.activeSourceMode !== 'mic' || !this.micStream) {
      await this.start('mic');
    }

    this.recordingSignalMode = mode;
    this.recordedChunks = [];
    this.compressedChunks = [];
    this.isRecordingTake = true;
    this.recordingStartMs = performance.now();

    const targetNode = mode === 'dry' ? this.dryRecorderNode : this.wetRecorderNode;
    targetNode?.port.postMessage({ type: 'start' });

    const streamForMediaRecorder =
      mode === 'dry' ? this.micStream : this.wetStreamDest?.stream ?? null;

    if (streamForMediaRecorder && typeof MediaRecorder !== 'undefined') {
      const candidates: Array<{ mime: string; ext: string }> = [
        { mime: 'audio/mp4', ext: 'm4a' },
        { mime: 'audio/webm;codecs=opus', ext: 'webm' },
        { mime: 'audio/ogg;codecs=opus', ext: 'ogg' },
        { mime: 'audio/webm', ext: 'webm' },
      ];
      const chosen = candidates.find((c) => MediaRecorder.isTypeSupported(c.mime));
      try {
        const mr = chosen
          ? new MediaRecorder(streamForMediaRecorder, { mimeType: chosen.mime })
          : new MediaRecorder(streamForMediaRecorder);
        this.compressedMimeType = chosen?.mime ?? (mr.mimeType || 'audio/webm');
        this.compressedExt = chosen?.ext ?? 'webm';
        mr.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            this.compressedChunks.push(ev.data);
          }
        };
        mr.start(250);
        this.mediaRecorder = mr;
      } catch {
        this.mediaRecorder = null;
      }
    }
  }

  public async stopMicRecording(takeIndex: number): Promise<RecordedVocalTake | null> {
    if (!this.isRecordingTake || !this.ctx) return null;

    const mode = this.recordingSignalMode;
    const targetNode = mode === 'dry' ? this.dryRecorderNode : this.wetRecorderNode;

    const workletDone = new Promise<void>((resolve) => {
      this.recorderStopResolver = resolve;
      window.setTimeout(resolve, 350);
    });
    targetNode?.port.postMessage({ type: 'stop' });

    const mediaDone = new Promise<void>((resolve) => {
      if (!this.mediaRecorder || this.mediaRecorder.state === 'inactive') {
        resolve();
        return;
      }
      this.mediaRecorder.onstop = () => resolve();
      try {
        this.mediaRecorder.stop();
      } catch {
        resolve();
      }
    });

    await Promise.all([workletDone, mediaDone]);
    this.isRecordingTake = false;
    this.mediaRecorder = null;

    const merged = mergeFloat32Chunks(this.recordedChunks);
    this.recordedChunks = [];

    if (merged.length < 512) {
      return null;
    }

    const sampleRate = this.ctx.sampleRate;
    const wavBlob = encodeWavBlob(merged, sampleRate);
    const compressedBlob =
      this.compressedChunks.length > 0
        ? new Blob(this.compressedChunks, { type: this.compressedMimeType })
        : null;
    this.compressedChunks = [];

    const audioBuffer = this.ctx.createBuffer(1, merged.length, sampleRate);
    audioBuffer.copyToChannel(new Float32Array(merged), 0);

    const durationSec = Math.max(
      merged.length / sampleRate,
      (performance.now() - this.recordingStartMs) / 1000
    );

    return {
      id: `take-${Date.now()}`,
      name: `Вокальний дубль #${takeIndex}`,
      createdAt: new Date().toLocaleTimeString('uk-UA', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      durationSec,
      sampleRate,
      signalMode: mode,
      wavBlob,
      compressedBlob,
      compressedExt: this.compressedExt,
      audioBuffer,
    };
  }

  /**
   * Runs Two-Pass Global Viterbi (Forward-Backward DP) pitch extraction and
   * note segmentation for the interactive Graph Mode editor.
   */
  public analyzeLoadedFileForGraphMode(
    overrideBuffer?: AudioBuffer,
    startOffsetSec = 0
  ): GraphAnalysisData | null {
    const sourceBuffer = overrideBuffer ?? this.loadedFileBuffer;
    if (!sourceBuffer) return null;

    const sampleRate = sourceBuffer.sampleRate;
    const startSample =
      startOffsetSec > 0.02
        ? Math.floor(Math.min(startOffsetSec, Math.max(0, sourceBuffer.duration - 0.1)) * sampleRate)
        : 0;
    const maxSamples = Math.min(sourceBuffer.length - startSample, Math.floor(sampleRate * 180)); // up to 3 min for instant UI
    if (maxSamples < 2048) return null;

    const ch0 = sourceBuffer.getChannelData(0).subarray(startSample, startSample + maxSamples);
    const ch1 =
      sourceBuffer.numberOfChannels > 1
        ? sourceBuffer.getChannelData(1).subarray(startSample, startSample + maxSamples)
        : null;
    const mono = new Float32Array(maxSamples);
    if (ch1) {
      for (let i = 0; i < maxSamples; i++) mono[i] = 0.5 * (ch0[i] + ch1[i]);
    } else {
      mono.set(ch0);
    }

    const [minFreq, maxFreq] = getVocalRangeBounds(this.tunerSettings.inputType);
    const refHz = this.tunerSettings.referencePitchHz ?? 440;
    const winSize = sampleRate >= 88200 ? 4096 : 2048;
    const hopSize = sampleRate >= 88200 ? 1024 : 512;
    const hopSec = hopSize / sampleRate;

    const bp = new Float32Array(maxSamples);
    const bandPass = new BiquadBandPass(sampleRate);
    bandPass.configure(minFreq, maxFreq);
    const warm = Math.min(512, maxSamples - 1);
    for (let i = warm; i >= 1; i--) bandPass.processSample(mono[i]);
    for (let i = 0; i < maxSamples; i++) bp[i] = bandPass.processSample(mono[i]);

    const detector = new StreamingPYinDetector(sampleRate, winSize);
    const rawWin = new Float32Array(winSize);
    const bpWin = new Float32Array(winSize);
    const frameCands: FrameCandidatesResult[] = [];

    for (let pos = 0; pos < maxSamples; pos += hopSize) {
      const len = Math.min(winSize, maxSamples - pos);
      rawWin.fill(0);
      bpWin.fill(0);
      rawWin.set(mono.subarray(pos, pos + len), 0);
      bpWin.set(bp.subarray(pos, pos + len), 0);
      frameCands.push(detector.extractCandidates(rawWin, minFreq, maxFreq, bpWin));
    }

    const decoded = solveGlobalViterbi(frameCands, this.tunerSettings.inputGateDb, refHz);
    for (let i = 0; i < decoded.length; i++) {
      decoded[i].timeSec = i * hopSec;
    }
    const notes = segmentNotesFromViterbi(decoded, hopSec);

    return {
      durationSec: maxSamples / sampleRate,
      sampleRate,
      hopSec,
      frames: decoded,
      notes,
    };
  }

  public async renderLoadedFileOffline(
    onProgress?: (percent: number) => void,
    overrideBuffer?: AudioBuffer,
    startOffsetSec = 0,
    graphEdits?: EditableVocalNote[]
  ): Promise<{
    wavBlob: Blob;
    renderedBuffer: AudioBuffer;
    extractedNotes: CapturedMidiNote[];
    durationSec: number;
    sampleRate: number;
    channels: number;
  }> {
    const sourceBuffer = overrideBuffer ?? this.loadedFileBuffer;
    if (!sourceBuffer) {
      throw new Error('Спочатку завантажте або перетягніть аудіофайл для обробки.');
    }

    const numChannels = Math.min(2, Math.max(1, sourceBuffer.numberOfChannels));
    const sampleRate = sourceBuffer.sampleRate;
    const clampedStart = Math.max(
      0,
      Math.min(startOffsetSec, Math.max(0, sourceBuffer.duration - 0.1))
    );
    const startSample = clampedStart > 0.02 ? Math.floor(clampedStart * sampleRate) : 0;
    const totalSamples = Math.max(1, sourceBuffer.length - startSample);
    const ch0In = sourceBuffer.getChannelData(0).subarray(startSample);
    const ch1In =
      numChannels > 1 ? sourceBuffer.getChannelData(1).subarray(startSample) : null;

    const monoIn = new Float32Array(totalSamples);
    if (ch1In) {
      for (let i = 0; i < totalSamples; i++) {
        monoIn[i] = 0.5 * (ch0In[i] + ch1In[i]);
      }
    } else {
      monoIn.set(ch0In);
    }

    const tuner = this.tunerSettings;
    const mastering = this.masteringSettings;
    const [minFreq, maxFreq] = getVocalRangeBounds(tuner.inputType);
    const isHQ = tuner.qualityMode === 'high_quality' || (graphEdits && graphEdits.length > 0);
    const winSize = sampleRate >= 88200 ? 4096 : 2048;
    const hopSize = sampleRate >= 88200 ? 512 : 256;
    const dtSec = hopSize / sampleRate;
    const refHz = tuner.referencePitchHz ?? 440;
    const bitmask = maskArrayToBitmask(tuner.customNoteMask);

    // Continuous band-pass pre-filter (zero per-hop transients)
    const bpMono = new Float32Array(totalSamples);
    const bandPass = new BiquadBandPass(sampleRate);
    bandPass.configure(minFreq, maxFreq);
    const warmLen = Math.min(512, totalSamples - 1);
    for (let i = warmLen; i >= 1; i--) bandPass.processSample(monoIn[i]);
    for (let i = 0; i < totalSamples; i++) bpMono[i] = bandPass.processSample(monoIn[i]);

    const detector = new StreamingPYinDetector(sampleRate, winSize);
    const tracker = new PitchCorrectionTracker(sampleRate);
    const shifter = new PitchSyncShifter(sampleRate, isHQ ? 'high_quality' : 'low_latency');
    const formantFilter = new CepstralFormantFilter(sampleRate, sampleRate >= 88200 ? 2048 : 1024);
    const sibilance = new SibilanceDetector(sampleRate);
    const latency = shifter.latencySamples;
    const guardAmt = tuner.bypass ? 0 : Math.max(0, Math.min(1, (tuner.sibilantGuard ?? 85) * 0.01));

    // Optional 4-voice diatonic Harmony Engine offline
    const harmonyVoices = (tuner.harmonyVoices ?? []).slice(0, 4);
    const useHarmony =
      !!tuner.harmonyEnabled &&
      !tuner.bypass &&
      (tuner.harmonyMix ?? 0) > 0.5 &&
      harmonyVoices.some((v) => v.enabled);
    const harmMix = Math.max(0, Math.min(1, (tuner.harmonyMix ?? 35) * 0.01));
    const harmShifters = useHarmony
      ? harmonyVoices.map(() => new PitchSyncShifter(sampleRate, isHQ ? 'high_quality' : 'low_latency'))
      : [];
    const harmRingsL = useHarmony ? harmonyVoices.map(() => new Float32Array(4096)) : [];
    const harmRingsR = useHarmony ? harmonyVoices.map(() => new Float32Array(4096)) : [];
    let harmWp = 0;
    const harmSmoothedRatios = harmonyVoices.map(() => 1.0);

    const trackerSettings = {
      referencePitchHz: refHz,
      noteBitmask: bitmask,
      retuneSpeedMs: tuner.retuneSpeedMs,
      noteTransitionMs: tuner.noteTransitionMs ?? tuner.retuneSpeedMs,
      toleranceCents: tuner.toleranceCents ?? 0,
      toleranceTimeMs: tuner.toleranceTimeMs ?? 0,
      correctionEnabled: tuner.correctionEnabled !== false,
      correctionPercent: tuner.correctionPercent ?? 100,
      humanizePercent: tuner.humanizePercent,
      flexTunePercent: tuner.flexTunePercent,
      vibratoEnabled: tuner.vibratoEnabled !== false,
      vibratoControlPercent: tuner.vibratoControlPercent ?? 0,
      vibratoRateHz: tuner.vibratoRateHz ?? 5.5,
      vibratoOnsetMs: tuner.vibratoOnsetMs ?? 180,
      transposeSemitones: tuner.transposeSemitones ?? 0,
    };

    const rawWin = new Float32Array(winSize);
    const bpWin = new Float32Array(winSize);

    // Pass 1 (Two-Pass Global Viterbi) when HQ mode or Graph Mode edits are active
    let viterbiContour: ReturnType<typeof solveGlobalViterbi> | null = null;
    if (isHQ) {
      const frameCands: FrameCandidatesResult[] = [];
      let hIdx = 0;
      for (let pos = 0; pos < totalSamples; pos += hopSize) {
        const copyLen = Math.min(winSize, totalSamples - pos);
        rawWin.fill(0); bpWin.fill(0);
        rawWin.set(monoIn.subarray(pos, pos + copyLen), 0);
        bpWin.set(bpMono.subarray(pos, pos + copyLen), 0);
        frameCands.push(detector.extractCandidates(rawWin, minFreq, maxFreq, bpWin));
        hIdx++;
        if (hIdx % 320 === 0) {
          onProgress?.(Math.min(34, Math.round((pos / totalSamples) * 34)));
          await new Promise((r) => window.setTimeout(r, 0));
        }
      }
      viterbiContour = solveGlobalViterbi(frameCands, tuner.inputGateDb, refHz);
    }

    const sortedEdits = graphEdits ? [...graphEdits].sort((a, b) => a.startSec - b.startSec) : [];
    let editCursor = 0;
    const findEditAt = (timeSec: number): EditableVocalNote | null => {
      if (sortedEdits.length === 0) return null;
      while (editCursor > 0 && sortedEdits[editCursor].startSec > timeSec) editCursor--;
      while (editCursor < sortedEdits.length - 1 && sortedEdits[editCursor].endSec < timeSec) {
        editCursor++;
      }
      const cand = sortedEdits[editCursor];
      if (cand && timeSec >= cand.startSec && timeSec <= cand.endSec) return cand;
      return null;
    };

    const shifted0 = new Float32Array(totalSamples);
    const shifted1 = numChannels > 1 ? new Float32Array(totalSamples) : null;

    let smoothedRatio = 1.0;
    let smoothedGate = 1.0;
    let smoothedNoteGain = 1.0;
    const ratioCoeff = 1 - Math.exp(-1 / (sampleRate * 0.0015));
    const gateAttack = 1 - Math.exp(-1 / (sampleRate * 0.004));
    const gateRelease = 1 - Math.exp(-1 / (sampleRate * 0.025));

    let activeNote: {
      midiNote: number;
      startSec: number;
      lastSeenSec: number;
      centSum: number;
      count: number;
      peakVel: number;
    } | null = null;
    const extractedNotes: CapturedMidiNote[] = [];

    const flushOfflineNote = () => {
      if (!activeNote) return;
      const durationSec = Math.max(0, activeNote.lastSeenSec - activeNote.startSec);
      if (durationSec >= 0.07) {
        extractedNotes.push({
          id: `offline-note-${extractedNotes.length + 1}-${Math.round(activeNote.startSec * 1000)}`,
          midiNote: activeNote.midiNote,
          noteName: midiToNoteName(activeNote.midiNote),
          startSec: activeNote.startSec,
          durationSec,
          velocity: activeNote.peakVel,
          avgCentCorrection: activeNote.count > 0 ? activeNote.centSum / activeNote.count : 0,
        });
      }
      activeNote = null;
    };

    const wetMix = tuner.bypass ? 0 : tuner.dryWetMix / 100;
    let hopIndex = 0;

    for (let pos = 0; pos < totalSamples; pos += hopSize) {
      const copyLen = Math.min(winSize, totalSamples - pos);
      rawWin.fill(0); bpWin.fill(0);
      rawWin.set(monoIn.subarray(pos, pos + copyLen), 0);
      bpWin.set(bpMono.subarray(pos, pos + copyLen), 0);

      const elapsedSec = pos / sampleRate;
      let est;
      if (viterbiContour && hopIndex < viterbiContour.length) {
        const vf = viterbiContour[hopIndex];
        const freqHz = vf.voiced && vf.rawMidi !== null ? refHz * Math.pow(2, (vf.rawMidi - 69) / 12) : 0;
        est = {
          voiced: vf.voiced && freqHz > 20,
          freqHz,
          periodSamples: freqHz > 20 ? sampleRate / freqHz : 0,
          confidence: vf.confidence,
          rmsDb: vf.rmsDb,
        };
      } else {
        est = detector.estimate(rawWin, minFreq, maxFreq, true, bpWin);
      }

      const gateOpen = est.rmsDb >= tuner.inputGateDb;
      const step = tracker.step(gateOpen, est, dtSec, trackerSettings);

      // Apply Graph Mode per-note manual edits smoothly & sample-accurately
      const activeEdit = findEditAt(elapsedSec);
      let targetRatio = step.pitchRatio;
      let extraFormantSemis = tuner.formantShiftSemitones ?? 0;
      let targetNoteGain = 1.0;

      if (activeEdit && step.voiced && !tuner.bypass) {
        const baseTargetMidi =
          activeEdit.targetMidiOverride !== null
            ? activeEdit.targetMidiOverride
            : activeEdit.averageMidi + activeEdit.pitchOffsetSemis;
        const vibScale = Math.max(0, Math.min(2, activeEdit.vibratoScale * 0.01));
        const devFromAvg = step.detectedMidiFloat - activeEdit.averageMidi;
        const sculptedMidi = activeEdit.averageMidi + devFromAvg * vibScale;
        const manualShift =
          activeEdit.targetMidiOverride !== null || Math.abs(activeEdit.pitchOffsetSemis) > 0.01
            ? baseTargetMidi - sculptedMidi + (tuner.transposeSemitones ?? 0)
            : step.appliedSemitones + (activeEdit.vibratoScale !== 100 ? sculptedMidi - step.detectedMidiFloat : 0);
        const clampedManual = Math.max(-12, Math.min(12, manualShift));
        targetRatio = Math.pow(2, clampedManual / 12);
        extraFormantSemis += activeEdit.formantOffsetSemis;
        targetNoteGain = Math.pow(10, Math.max(-18, Math.min(12, activeEdit.gainDb)) / 20);
      }

      if (step.voiced) {
        const vel = Math.max(40, Math.min(127, Math.round(((est.rmsDb + 48) / 48) * 110 + 17)));
        if (!activeNote || activeNote.midiNote !== step.targetMidiNote) {
          flushOfflineNote();
          activeNote = {
            midiNote: step.targetMidiNote,
            startSec: elapsedSec,
            lastSeenSec: elapsedSec,
            centSum: step.centError,
            count: 1,
            peakVel: vel,
          };
        } else {
          activeNote.lastSeenSec = elapsedSec;
          activeNote.centSum += step.centError;
          activeNote.count += 1;
          activeNote.peakVel = Math.max(activeNote.peakVel, vel);
        }
      } else {
        flushOfflineNote();
      }

      if (!tuner.bypass) {
        formantFilter.updateEnvelope(
          rawWin,
          step.detectedFreqHz,
          targetRatio,
          tuner.formantPreserve,
          extraFormantSemis,
          step.voiced
        );
      }

      const hTargetRatios = useHarmony
        ? harmonyVoices.map((cfg) => {
            if (!cfg.enabled || !step.voiced) return 1.0;
            const leadRef = step.targetMidiNote + (tuner.transposeSemitones ?? 0);
            const hMidi =
              computeDiatonicHarmonyMidi(leadRef, bitmask, cfg.degree) + cfg.detuneCents * 0.01;
            return Math.pow(2, Math.max(-12, Math.min(12, hMidi - step.detectedMidiFloat)) / 12);
          })
        : [];

      const localRatioCoeff =
        activeEdit && activeEdit.transitionMs > 4
          ? 1 - Math.exp(-1 / (sampleRate * Math.max(0.004, activeEdit.transitionMs * 0.0005)))
          : ratioCoeff;

      const targetGate = gateOpen ? 1.0 : 0.0;
      const hopEnd = Math.min(totalSamples, pos + hopSize);
      for (let i = pos; i < hopEnd; i++) {
        const gCoeff = targetGate > smoothedGate ? gateAttack : gateRelease;
        smoothedGate += (targetGate - smoothedGate) * gCoeff;
        smoothedRatio += (targetRatio - smoothedRatio) * localRatioCoeff;
        smoothedNoteGain += (targetNoteGain - smoothedNoteGain) * ratioCoeff;

        const in0 = ch0In[i] * smoothedGate;
        const in1 = ch1In ? ch1In[i] * smoothedGate : in0;
        const monoSample = 0.5 * (ch0In[i] + (ch1In ? ch1In[i] : ch0In[i]));
        shifter.processSample(in0, in1, smoothedRatio, wetMix, step.periodSamples, step.voiced);

        let leadL = shifter.outL;
        let leadR = shifter.outR;
        if (!tuner.bypass) {
          formantFilter.processSample(leadL, leadR);
          leadL = formantFilter.outL;
          leadR = formantFilter.outR;
        }

        const sibBypass = sibilance.processSample(monoSample, step.voiced, guardAmt);
        if (sibBypass > 0.002 && !tuner.bypass) {
          // Latency-matched unshifted dry sample for crystal-clear sibilants/breaths
          const dryIdx = Math.max(0, i - latency);
          const dry0 = ch0In[dryIdx];
          const dry1 = ch1In ? ch1In[dryIdx] : dry0;
          leadL = leadL * (1 - sibBypass) + dry0 * sibBypass;
          leadR = leadR * (1 - sibBypass) + dry1 * sibBypass;
        }

        leadL *= smoothedNoteGain;
        leadR *= smoothedNoteGain;

        if (useHarmony) {
          let hSumL = 0;
          let hSumR = 0;
          let activeV = 0;
          const vMask = 1 - sibBypass * 0.8;
          for (let v = 0; v < harmonyVoices.length; v++) {
            const cfg = harmonyVoices[v];
            if (!cfg.enabled) continue;
            activeV++;
            harmSmoothedRatios[v] += (hTargetRatios[v] - harmSmoothedRatios[v]) * ratioCoeff;
            const hs = harmShifters[v];
            hs.processSample(in0, in1, harmSmoothedRatios[v], 1.0, step.periodSamples, step.voiced);
            const rL = harmRingsL[v];
            const rR = harmRingsR[v];
            rL[harmWp] = hs.outL;
            rR[harmWp] = hs.outR;
            const dSamp = Math.round(Math.max(0, Math.min(4094, cfg.delayMs * 0.001 * sampleRate)));
            const dIdx = (harmWp - dSamp) & 4095;
            const vMono = 0.5 * (rL[dIdx] + rR[dIdx]);
            const vg = Math.pow(10, Math.max(-24, Math.min(6, cfg.gainDb)) / 20) * vMask;
            const panAngle = (Math.max(-1, Math.min(1, cfg.pan)) + 1) * 0.25 * Math.PI;
            hSumL += vMono * vg * Math.cos(panAngle) * 1.414;
            hSumR += vMono * vg * Math.sin(panAngle) * 1.414;
          }
          harmWp = (harmWp + 1) & 4095;
          if (activeV > 0) {
            const norm = 1 / Math.sqrt(activeV);
            leadL += hSumL * norm * harmMix;
            leadR += hSumR * norm * harmMix;
          }
        }

        const outIdx = i - latency;
        if (outIdx >= 0) {
          shifted0[outIdx] = leadL;
          if (shifted1) shifted1[outIdx] = leadR;
        }
      }

      hopIndex++;
      if (hopIndex % 220 === 0) {
        const base = isHQ ? 35 : 0;
        const span = isHQ ? 47 : 82;
        onProgress?.(Math.min(82, Math.round(base + (pos / totalSamples) * span)));
        await new Promise((r) => window.setTimeout(r, 0));
      }
    }

    // Flush the remaining latency tail so exported file stays sample-aligned with input
    for (let i = 0; i < latency; i++) {
      shifter.processSample(0, 0, smoothedRatio, wetMix, 0, false);
      const outIdx = totalSamples - latency + i;
      if (outIdx >= 0 && outIdx < totalSamples) {
        shifted0[outIdx] = shifter.outL;
        if (shifted1) shifted1[outIdx] = shifter.outR;
      }
    }

    flushOfflineNote();
    onProgress?.(86);

    // OfflineAudioContext stage: 5-module Mastering Chain (formants already applied via CepstralFormantFilter)
    const offlineCtx = new OfflineAudioContext(numChannels, totalSamples, sampleRate);
    const shiftedBuffer = offlineCtx.createBuffer(numChannels, totalSamples, sampleRate);
    shiftedBuffer.copyToChannel(shifted0, 0);
    if (shifted1 && numChannels > 1) shiftedBuffer.copyToChannel(shifted1, 1);

    const src = offlineCtx.createBufferSource();
    src.buffer = shiftedBuffer;

    const formant1 = offlineCtx.createBiquadFilter();
    formant1.type = 'peaking';
    formant1.gain.value = 0;
    const formant2 = offlineCtx.createBiquadFilter();
    formant2.type = 'peaking';
    formant2.gain.value = 0;
    const formant3 = offlineCtx.createBiquadFilter();
    formant3.type = 'peaking';
    formant3.gain.value = 0;

    const deEsser = offlineCtx.createBiquadFilter();
    deEsser.type = 'peaking';
    deEsser.frequency.value = mastering.deEsserFreqHz;
    deEsser.Q.value = 3.5;
    deEsser.gain.value = mastering.deEsserEnabled
      ? Math.max(-10, Math.min(0, (mastering.deEsserThresholdDb + 10) * 0.35))
      : 0;

    const eqLowCut = offlineCtx.createBiquadFilter();
    eqLowCut.type = 'highpass';
    eqLowCut.frequency.value = mastering.eqEnabled ? mastering.eqLowCutHz : 20;

    const eqPresence = offlineCtx.createBiquadFilter();
    eqPresence.type = 'peaking';
    eqPresence.frequency.value = 3200;
    eqPresence.Q.value = 1.1;
    eqPresence.gain.value = mastering.eqEnabled ? mastering.eqPresenceDb : 0;

    const eqAir = offlineCtx.createBiquadFilter();
    eqAir.type = 'highshelf';
    eqAir.frequency.value = 10500;
    eqAir.gain.value = mastering.eqEnabled ? mastering.eqAirDb : 0;

    const compressor = offlineCtx.createDynamicsCompressor();
    compressor.threshold.value = mastering.compressorEnabled ? mastering.compThresholdDb : 0;
    compressor.ratio.value = mastering.compressorEnabled ? mastering.compRatio : 1;
    compressor.attack.value = mastering.compAttackMs / 1000;
    compressor.release.value = mastering.compReleaseMs / 1000;
    compressor.knee.value = 6;

    const saturation = offlineCtx.createWaveShaper();
    saturation.oversample = '2x';
    saturation.curve = mastering.saturationEnabled
      ? makeSaturationCurve(mastering.saturationDrive)
      : makeSaturationCurve(0);

    const limiter = offlineCtx.createDynamicsCompressor();
    limiter.threshold.value = mastering.limiterEnabled ? mastering.limiterCeilingDb : 0;
    limiter.ratio.value = mastering.limiterEnabled ? 20 : 1;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.05;
    limiter.knee.value = 0;

    const outputGain = offlineCtx.createGain();
    outputGain.gain.value = Math.pow(10, tuner.outputGainDb / 20);

    src
      .connect(formant1)
      .connect(formant2)
      .connect(formant3)
      .connect(deEsser)
      .connect(eqLowCut)
      .connect(eqPresence)
      .connect(eqAir)
      .connect(compressor)
      .connect(saturation)
      .connect(limiter)
      .connect(outputGain)
      .connect(offlineCtx.destination);

    src.start(0);
    const renderedBuffer = await offlineCtx.startRendering();
    onProgress?.(96);

    const wavBlob = encodeAudioBufferToWavBlob(renderedBuffer);
    onProgress?.(100);

    return {
      wavBlob,
      renderedBuffer,
      extractedNotes,
      durationSec: renderedBuffer.duration,
      sampleRate: renderedBuffer.sampleRate,
      channels: renderedBuffer.numberOfChannels,
    };
  }
}
