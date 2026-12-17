import type {
  AbCompareMode,
  CapturedMidiNote,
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
  quantizeMidiToMask,
} from './musicTheory';
import {
  encodeAudioBufferToWavBlob,
  encodeWavBlob,
  mergeFloat32Chunks,
} from './wavEncoder';

const WORKLET_CODE = `
class VokalTunePitchProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'pitchRatio', defaultValue: 1.0, minValue: 0.25, maxValue: 4.0, automationRate: 'k-rate' },
      { name: 'wetMix', defaultValue: 1.0, minValue: 0.0, maxValue: 1.0, automationRate: 'k-rate' },
      { name: 'gateGain', defaultValue: 1.0, minValue: 0.0, maxValue: 1.0, automationRate: 'k-rate' }
    ];
  }

  constructor() {
    super();
    this.bufSize = 8192;
    this.buffer = new Float32Array(this.bufSize);
    this.writeIdx = 0;
    this.phase = 0;
    this.grainSize = 1536;
    this.smoothedRatio = 1.0;
    this.smoothedGate = 1.0;
  }

  readSample(delaySamples) {
    let idx = this.writeIdx - delaySamples;
    while (idx < 0) idx += this.bufSize;
    while (idx >= this.bufSize) idx -= this.bufSize;
    const i0 = Math.floor(idx);
    const i1 = (i0 + 1) % this.bufSize;
    const frac = idx - i0;
    return this.buffer[i0] * (1 - frac) + this.buffer[i1] * frac;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input[0] || !output || !output[0]) return true;

    const inCh = input[0];
    const outCh0 = output[0];
    const outCh1 = output[1];
    const targetRatio = parameters.pitchRatio[0];
    const wetMix = parameters.wetMix[0];
    const targetGate = parameters.gateGain[0];

    for (let i = 0; i < inCh.length; i++) {
      this.smoothedRatio += (targetRatio - this.smoothedRatio) * 0.004;
      this.smoothedGate += (targetGate - this.smoothedGate) * 0.01;

      const dry = inCh[i] * this.smoothedGate;
      this.buffer[this.writeIdx] = dry;

      // Dual-tap Hann-windowed granular pitch shifter
      const rateDelta = (1.0 - this.smoothedRatio) / this.grainSize;
      this.phase += rateDelta;
      if (this.phase >= 1.0) this.phase -= 1.0;
      if (this.phase < 0.0) this.phase += 1.0;

      const phaseA = this.phase;
      const phaseB = (this.phase + 0.5) % 1.0;

      const delayA = phaseA * this.grainSize + 32;
      const delayB = phaseB * this.grainSize + 32;

      const winA = 0.5 * (1.0 - Math.cos(2.0 * Math.PI * phaseA));
      const winB = 0.5 * (1.0 - Math.cos(2.0 * Math.PI * phaseB));

      const wet = this.readSample(delayA) * winA + this.readSample(delayB) * winB;
      const mixed = dry * (1.0 - wetMix) + wet * wetMix;

      outCh0[i] = mixed;
      if (outCh1) outCh1[i] = mixed;

      this.writeIdx = (this.writeIdx + 1) % this.bufSize;
    }

    return true;
  }
}
registerProcessor('vokaltune-pitch-processor', VokalTunePitchProcessor);

class VokalTuneRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.active = false;
    this.chunkSize = 4096;
    this.buffer = new Float32Array(this.chunkSize);
    this.offset = 0;

    this.port.onmessage = (e) => {
      if (e.data && e.data.type === 'start') {
        this.offset = 0;
        this.active = true;
      } else if (e.data && e.data.type === 'stop') {
        if (this.active && this.offset > 0) {
          const tail = this.buffer.slice(0, this.offset);
          this.port.postMessage({ type: 'chunk', samples: tail }, [tail.buffer]);
        }
        this.offset = 0;
        this.active = false;
        this.port.postMessage({ type: 'done' });
      }
    };
  }

  process(inputs) {
    if (!this.active) return true;
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const ch = input[0];
    for (let i = 0; i < ch.length; i++) {
      this.buffer[this.offset++] = ch[i];
      if (this.offset >= this.chunkSize) {
        const out = this.buffer;
        this.port.postMessage({ type: 'chunk', samples: out }, [out.buffer]);
        this.buffer = new Float32Array(this.chunkSize);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('vokaltune-recorder-processor', VokalTuneRecorderProcessor);
`;

export function detectPitchYIN(
  buffer: Float32Array,
  sampleRate: number,
  minFreq = 105,
  maxFreq = 680
): { freq: number; confidence: number; rmsDb: number } {
  let sumSq = 0;
  let zeroCrossings = 0;
  for (let i = 0; i < buffer.length; i++) {
    sumSq += buffer[i] * buffer[i];
    if (i > 0 && ((buffer[i] >= 0 && buffer[i - 1] < 0) || (buffer[i] < 0 && buffer[i - 1] >= 0))) {
      zeroCrossings++;
    }
  }
  const rms = Math.sqrt(sumSq / buffer.length);
  const rmsDb = rms > 1e-6 ? 20 * Math.log10(rms) : -96;
  const zcr = zeroCrossings / buffer.length;

  // Reject silence and unvoiced breath/sibilant consonants (s, sh, f, t)
  if (rms < 0.005 || zcr > 0.24) {
    return { freq: 0, confidence: 0, rmsDb };
  }

  const halfLen = Math.floor(buffer.length / 2);
  const minTau = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxTau = Math.min(halfLen - 2, Math.floor(sampleRate / minFreq));
  if (maxTau <= minTau) {
    return { freq: 0, confidence: 0, rmsDb };
  }

  const diff = new Float32Array(maxTau + 1);
  for (let tau = 1; tau <= maxTau; tau++) {
    let acc = 0;
    for (let i = 0; i < halfLen; i++) {
      const d = buffer[i] - buffer[i + tau];
      acc += d * d;
    }
    diff[tau] = acc;
  }

  const cmndf = new Float32Array(maxTau + 1);
  cmndf[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    runningSum += diff[tau];
    cmndf[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
  }

  const threshold = 0.16;
  let bestTau = -1;
  for (let tau = minTau; tau < maxTau; tau++) {
    if (cmndf[tau] < threshold) {
      while (tau + 1 < maxTau && cmndf[tau + 1] < cmndf[tau]) {
        tau++;
      }
      bestTau = tau;
      break;
    }
  }

  if (bestTau === -1) {
    let minVal = 1.0;
    for (let tau = minTau; tau <= maxTau; tau++) {
      if (cmndf[tau] < minVal) {
        minVal = cmndf[tau];
        bestTau = tau;
      }
    }
    if (minVal > 0.38) {
      return { freq: 0, confidence: 1 - minVal, rmsDb };
    }
  }

  // Parabolic interpolation for sub-sample precision
  let refinedTau = bestTau;
  if (bestTau > minTau && bestTau < maxTau) {
    const s0 = cmndf[bestTau - 1];
    const s1 = cmndf[bestTau];
    const s2 = cmndf[bestTau + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-6) {
      refinedTau = bestTau + (s2 - s0) / denom;
    }
  }

  const freq = sampleRate / refinedTau;
  const confidence = Math.max(0, Math.min(1, 1 - cmndf[bestTau]));
  return { freq, confidence, rmsDb };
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
  private inputBuffer: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(2048 * 4));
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

  // Smoothing & tracking state
  private smoothedTargetMidi = 69;
  private lastPitchRatio = 1.0;
  private recentFreqs: number[] = [];
  private lockedTargetMidi: number | null = null;
  private candidateMidi: number | null = null;
  private candidateStreak = 0;
  private startTimeMs = 0;
  private lastFrameMs = 0;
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
      });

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

    if (this.workletNode) {
      const wetParam = this.workletNode.parameters.get('wetMix');
      if (wetParam) {
        wetParam.setTargetAtTime(tuner.bypass ? 0 : tuner.dryWetMix / 100, now, 0.003);
      }
    }

    // Formant shift & preservation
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

  private updateFormantFilters(pitchRatio: number) {
    if (!this.ctx || !this.formant1 || !this.formant2 || !this.formant3) return;
    const now = this.ctx.currentTime;
    const manualRatio = Math.pow(2, this.tunerSettings.formantShiftSemitones / 12);
    const compRatio = this.tunerSettings.formantPreserve ? 1 / Math.max(0.5, pitchRatio) : 1;
    const totalRatio = Math.max(0.5, Math.min(2.0, manualRatio * compRatio));

    this.formant1.frequency.setTargetAtTime(520 * totalRatio, now, 0.025);
    this.formant2.frequency.setTargetAtTime(1480 * totalRatio, now, 0.025);
    this.formant3.frequency.setTargetAtTime(2550 * totalRatio, now, 0.025);

    const active =
      !this.tunerSettings.bypass &&
      (Math.abs(this.tunerSettings.formantShiftSemitones) > 0.1 ||
        this.tunerSettings.formantPreserve);

    const fShiftAmt = Math.abs(this.tunerSettings.formantShiftSemitones);
    this.formant1.gain.setTargetAtTime(active ? 2.5 + fShiftAmt * 0.25 : 0, now, 0.025);
    this.formant2.gain.setTargetAtTime(active ? 3.0 + fShiftAmt * 0.3 : 0, now, 0.025);
    this.formant3.gain.setTargetAtTime(active ? 1.8 : 0, now, 0.025);
  }

  public async start(mode: InputSourceMode): Promise<void> {
    this.stopSourcesOnly();
    const ctx = await this.ensureContext();
    this.activeSourceMode = mode;
    this.isRunning = true;
    this.startTimeMs = performance.now();
    this.lastFrameMs = this.startTimeMs;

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
    const winSize = 2048;
    const win = new Float32Array(winSize);
    const maxSamples = 64;
    const step = Math.max(winSize, Math.floor((buf.length - winSize) / maxSamples));
    const inputType = this.tunerSettings.inputType ?? 'alto_tenor';
    const [minFreq, maxFreq] =
      inputType === 'soprano'
        ? [165, 1020]
        : inputType === 'low_male'
          ? [72, 420]
          : [105, 680];
    const refHz = this.tunerSettings.referencePitchHz ?? 440;
    const midiSamples: number[] = [];

    for (let pos = 0; pos + winSize <= buf.length; pos += step) {
      if (ch1) {
        for (let i = 0; i < winSize; i++) win[i] = 0.5 * (ch0[pos + i] + ch1[pos + i]);
      } else {
        win.set(ch0.subarray(pos, pos + winSize));
      }
      const { freq, confidence, rmsDb } = detectPitchYIN(win, sr, minFreq, maxFreq);
      if (rmsDb >= -42 && freq >= minFreq && confidence > 0.78) {
        midiSamples.push(freqToMidiFloat(freq, refHz));
      }
    }
    return detectKeyFromMidiSamples(midiSamples);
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

    const nowMs = performance.now();
    const dtSec = Math.max(0.005, (nowMs - this.lastFrameMs) / 1000);
    this.lastFrameMs = nowMs;
    const elapsedSec = (nowMs - this.startTimeMs) / 1000;

    this.inputAnalyser.getFloatTimeDomainData(this.inputBuffer);
    this.outputAnalyser.getFloatTimeDomainData(this.outputBuffer);

    const inputType = this.tunerSettings.inputType ?? 'alto_tenor';
    const [minFreq, maxFreq] =
      inputType === 'soprano'
        ? [165, 1020]
        : inputType === 'low_male'
          ? [72, 420]
          : [105, 680];

    const { freq, confidence, rmsDb } = detectPitchYIN(
      this.inputBuffer,
      sampleRate,
      minFreq,
      maxFreq
    );

    let outSumSq = 0;
    for (let i = 0; i < this.outputBuffer.length; i++) {
      outSumSq += this.outputBuffer[i] * this.outputBuffer[i];
    }
    const outRms = Math.sqrt(outSumSq / this.outputBuffer.length);
    const outDb = outRms > 1e-6 ? Math.max(-60, 20 * Math.log10(outRms)) : -60;

    const gateOpen = rmsDb >= this.tunerSettings.inputGateDb;
    const signalDetected = gateOpen && freq >= minFreq && confidence > 0.78;

    if (this.workletNode) {
      const gateParam = this.workletNode.parameters.get('gateGain');
      if (gateParam) {
        gateParam.setTargetAtTime(gateOpen ? 1.0 : 0.0, this.ctx.currentTime, 0.015);
      }
    }

    let detectedMidiFloat = 0;
    let targetMidiNote = 0;
    let centError = 0;
    let correctedMidi = 0;

    if (signalDetected) {
      // 3-frame median filter to eliminate single-frame octave glitches
      this.recentFreqs.push(freq);
      if (this.recentFreqs.length > 3) this.recentFreqs.shift();
      const sorted = [...this.recentFreqs].sort((a, b) => a - b);
      const medianFreq = sorted[Math.floor(sorted.length / 2)];

      const refHz = this.tunerSettings.referencePitchHz ?? 440;
      detectedMidiFloat = freqToMidiFloat(medianFreq, refHz);
      const q = quantizeMidiToMask(detectedMidiFloat, this.tunerSettings.customNoteMask);

      // Note-change hysteresis so border pitches do not rapidly warble between notes
      if (this.lockedTargetMidi === null) {
        this.lockedTargetMidi = q.targetMidi;
      } else if (q.targetMidi !== this.lockedTargetMidi) {
        const distFromLocked = Math.abs(detectedMidiFloat - this.lockedTargetMidi);
        if (q.targetMidi === this.candidateMidi) {
          this.candidateStreak += 1;
        } else {
          this.candidateMidi = q.targetMidi;
          this.candidateStreak = 1;
        }
        if (distFromLocked > 0.64 || this.candidateStreak >= 2) {
          this.lockedTargetMidi = q.targetMidi;
          this.candidateStreak = 0;
        }
      } else {
        this.candidateMidi = null;
        this.candidateStreak = 0;
      }

      targetMidiNote = this.lockedTargetMidi;
      centError = (detectedMidiFloat - targetMidiNote) * 100;

      // Apply Flex-Tune & Humanize: keep subtle natural vibrato/drift around note center
      const flexAmount = this.tunerSettings.flexTunePercent / 100;
      const humanizeAmount = this.tunerSettings.humanizePercent / 100;
      let preservedOffset =
        Math.abs(centError) < 25 ? (centError / 100) * (flexAmount * 0.45 + humanizeAmount * 0.25) : 0;

      const vibPct = this.tunerSettings.vibratoControlPercent ?? 0;
      let vibratoOffset = 0;

      if (vibPct < 0) {
        // Suppress existing vocal wobble/vibrato proportionally
        const suppress = Math.min(1, Math.abs(vibPct) / 100);
        preservedOffset *= 1 - suppress;
      } else if (vibPct > 0) {
        // Synthesize musical vocal vibrato after onset delay on sustained note
        const addAmount = Math.min(1, vibPct / 100);
        const noteAgeMs = this.activeNoteTrack
          ? Math.max(0, (elapsedSec - this.activeNoteTrack.startSec) * 1000)
          : 0;
        const onsetMs = Math.max(10, this.tunerSettings.vibratoOnsetMs ?? 180);
        const onsetGain = Math.min(1, noteAgeMs / onsetMs);
        const rateHz = this.tunerSettings.vibratoRateHz ?? 5.5;
        const depthSemitones = addAmount * 0.45; // up to ±45 cents
        vibratoOffset =
          Math.sin(2 * Math.PI * rateHz * elapsedSec) * depthSemitones * onsetGain;
      }

      const transposeSt = this.tunerSettings.transposeSemitones ?? 0;
      const goalMidi = targetMidiNote + transposeSt + preservedOffset + vibratoOffset;

      // Retune speed exponential smoothing (tightened when suppressing, responsive when adding vibrato)
      let tauSec = Math.max(0.002, this.tunerSettings.retuneSpeedMs / 1000);
      if (vibPct < 0) {
        const suppress = Math.min(1, Math.abs(vibPct) / 100);
        tauSec = Math.max(0.002, tauSec * (1 - suppress * 0.85));
      } else if (vibPct > 0) {
        tauSec = Math.min(tauSec, 0.015);
      }

      const alpha = 1 - Math.exp(-dtSec / tauSec);
      if (Math.abs(this.smoothedTargetMidi - goalMidi) > 6) {
        this.smoothedTargetMidi = goalMidi;
      } else {
        this.smoothedTargetMidi += (goalMidi - this.smoothedTargetMidi) * alpha;
      }

      correctedMidi =
        this.tunerSettings.bypass || this.abCompareMode === 'before'
          ? detectedMidiFloat
          : this.smoothedTargetMidi;
      // Keep pitchRatio locked to smoothedTargetMidi even during bypass so punch-in mid-note is instantaneous
      const ratio = Math.pow(2, (this.smoothedTargetMidi - detectedMidiFloat) / 12);

      this.lastPitchRatio = Math.max(0.5, Math.min(2.0, ratio));

      if (this.workletNode) {
        const ratioParam = this.workletNode.parameters.get('pitchRatio');
        if (ratioParam) {
          ratioParam.setTargetAtTime(this.lastPitchRatio, this.ctx.currentTime, 0.006);
        }
      }
      this.updateFormantFilters(this.lastPitchRatio);

      // Update MIDI note capture
      const vel = Math.max(40, Math.min(127, Math.round(((rmsDb + 48) / 48) * 110 + 17)));
      if (!this.activeNoteTrack || this.activeNoteTrack.midiNote !== targetMidiNote) {
        this.finalizeActiveNote(elapsedSec);
        this.activeNoteTrack = {
          midiNote: targetMidiNote,
          startSec: elapsedSec,
          lastSeenSec: elapsedSec,
          centSum: centError,
          count: 1,
          peakVel: vel,
        };
      } else {
        this.activeNoteTrack.lastSeenSec = elapsedSec;
        this.activeNoteTrack.centSum += centError;
        this.activeNoteTrack.count += 1;
        this.activeNoteTrack.peakVel = Math.max(this.activeNoteTrack.peakVel, vel);
      }
    } else {
      this.recentFreqs = [];
      this.candidateMidi = null;
      this.candidateStreak = 0;
      this.lockedTargetMidi = null;
      this.finalizeActiveNote(elapsedSec);
      // Pass unvoiced breaths and consonants cleanly at 1.0 ratio without pitch artifacts
      if (this.workletNode) {
        const ratioParam = this.workletNode.parameters.get('pitchRatio');
        if (ratioParam) {
          ratioParam.setTargetAtTime(1.0, this.ctx.currentTime, 0.012);
        }
      }
    }

    this.pitchHistory.push({
      timeSec: elapsedSec,
      rawMidi: signalDetected ? detectedMidiFloat : null,
      correctedMidi: signalDetected ? correctedMidi : null,
      confidence,
    });
    if (this.pitchHistory.length > 260) {
      this.pitchHistory.shift();
    }

    const gainReductionDb =
      this.abCompareMode === 'after' &&
      this.compressor &&
      this.masteringSettings.compressorEnabled
        ? Number(Math.abs(this.compressor.reduction).toFixed(1))
        : 0;

    return {
      signalDetected,
      inputLevelDb: Math.max(-60, Number(rmsDb.toFixed(1))),
      outputLevelDb: Number(outDb.toFixed(1)),
      gainReductionDb,
      detectedFreqHz: signalDetected ? Number(freq.toFixed(1)) : 0,
      detectedMidiFloat,
      targetMidiNote,
      centError: signalDetected ? Number(centError.toFixed(1)) : 0,
      noteName: signalDetected ? midiToNoteName(detectedMidiFloat) : '—',
      targetNoteName: signalDetected ? midiToNoteName(targetMidiNote) : '—',
      confidence: Number((confidence * 100).toFixed(0)),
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

  public async renderLoadedFileOffline(
    onProgress?: (percent: number) => void,
    overrideBuffer?: AudioBuffer,
    startOffsetSec = 0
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

    // Mono mix for YIN pitch detection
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
    const inputType = tuner.inputType ?? 'alto_tenor';
    const [minFreq, maxFreq] =
      inputType === 'soprano'
        ? [165, 1020]
        : inputType === 'low_male'
          ? [72, 420]
          : [105, 680];

    const hopSize = 256;
    const winSize = 2048;
    const analysisWin = new Float32Array(winSize);
    const dtSec = hopSize / sampleRate;

    // Granular pitch-shifter state matching WORKLET_CODE
    const bufSize = 8192;
    const grainSize = 1536;
    const ring0 = new Float32Array(bufSize);
    const ring1 = numChannels > 1 ? new Float32Array(bufSize) : null;
    const shifted0 = new Float32Array(totalSamples);
    const shifted1 = numChannels > 1 ? new Float32Array(totalSamples) : null;

    let writeIdx = 0;
    let phase = 0;
    let smoothedRatio = 1.0;
    let smoothedGate = 1.0;

    const readRing = (ring: Float32Array, delaySamples: number): number => {
      let idx = writeIdx - delaySamples;
      while (idx < 0) idx += bufSize;
      while (idx >= bufSize) idx -= bufSize;
      const i0 = Math.floor(idx);
      const i1 = (i0 + 1) % bufSize;
      const frac = idx - i0;
      return ring[i0] * (1 - frac) + ring[i1] * frac;
    };

    // Pitch-tracking state
    let recentFreqs: number[] = [];
    let lockedTargetMidi: number | null = null;
    let candidateMidi: number | null = null;
    let candidateStreak = 0;
    let smoothedTargetMidi = 69;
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
          avgCentCorrection:
            activeNote.count > 0 ? activeNote.centSum / activeNote.count : 0,
        });
      }
      activeNote = null;
    };

    // Scheduled formant ratios per hop for OfflineAudioContext
    const formantSchedule: Array<{ time: number; ratio: number }> = [];
    const wetMix = tuner.bypass ? 0 : tuner.dryWetMix / 100;
    let hopIndex = 0;

    for (let pos = 0; pos < totalSamples; pos += hopSize) {
      const copyLen = Math.min(winSize, totalSamples - pos);
      analysisWin.fill(0);
      analysisWin.set(monoIn.subarray(pos, pos + copyLen), 0);

      const { freq, confidence, rmsDb } = detectPitchYIN(
        analysisWin,
        sampleRate,
        minFreq,
        maxFreq
      );

      const elapsedSec = pos / sampleRate;
      const gateOpen = rmsDb >= tuner.inputGateDb;
      const signalDetected = gateOpen && freq >= minFreq && confidence > 0.78;

      let targetRatio = 1.0;

      if (signalDetected) {
        recentFreqs.push(freq);
        if (recentFreqs.length > 3) recentFreqs.shift();
        const sorted = [...recentFreqs].sort((a, b) => a - b);
        const medianFreq = sorted[Math.floor(sorted.length / 2)];

        const refHz = tuner.referencePitchHz ?? 440;
        const detectedMidiFloat = freqToMidiFloat(medianFreq, refHz);
        const q = quantizeMidiToMask(detectedMidiFloat, tuner.customNoteMask);

        if (lockedTargetMidi === null) {
          lockedTargetMidi = q.targetMidi;
        } else if (q.targetMidi !== lockedTargetMidi) {
          const distFromLocked = Math.abs(detectedMidiFloat - lockedTargetMidi);
          if (q.targetMidi === candidateMidi) {
            candidateStreak += 1;
          } else {
            candidateMidi = q.targetMidi;
            candidateStreak = 1;
          }
          if (distFromLocked > 0.64 || candidateStreak >= 2) {
            lockedTargetMidi = q.targetMidi;
            candidateStreak = 0;
          }
        } else {
          candidateMidi = null;
          candidateStreak = 0;
        }

        const targetMidiNote = lockedTargetMidi;
        const centError = (detectedMidiFloat - targetMidiNote) * 100;

        const vel = Math.max(40, Math.min(127, Math.round(((rmsDb + 48) / 48) * 110 + 17)));
        if (!activeNote || activeNote.midiNote !== targetMidiNote) {
          flushOfflineNote();
          activeNote = {
            midiNote: targetMidiNote,
            startSec: elapsedSec,
            lastSeenSec: elapsedSec,
            centSum: centError,
            count: 1,
            peakVel: vel,
          };
        } else {
          activeNote.lastSeenSec = elapsedSec;
          activeNote.centSum += centError;
          activeNote.count += 1;
          activeNote.peakVel = Math.max(activeNote.peakVel, vel);
        }

        const flexAmount = tuner.flexTunePercent / 100;
        const humanizeAmount = tuner.humanizePercent / 100;
        let preservedOffset =
          Math.abs(centError) < 25
            ? (centError / 100) * (flexAmount * 0.45 + humanizeAmount * 0.25)
            : 0;

        const vibPct = tuner.vibratoControlPercent ?? 0;
        let vibratoOffset = 0;
        if (vibPct < 0) {
          const suppress = Math.min(1, Math.abs(vibPct) / 100);
          preservedOffset *= 1 - suppress;
        } else if (vibPct > 0) {
          const addAmount = Math.min(1, vibPct / 100);
          const noteAgeMs = Math.max(0, (elapsedSec - activeNote.startSec) * 1000);
          const onsetMs = Math.max(10, tuner.vibratoOnsetMs ?? 180);
          const onsetGain = Math.min(1, noteAgeMs / onsetMs);
          const rateHz = tuner.vibratoRateHz ?? 5.5;
          vibratoOffset =
            Math.sin(2 * Math.PI * rateHz * elapsedSec) * (addAmount * 0.45) * onsetGain;
        }

        const transposeSt = tuner.transposeSemitones ?? 0;
        const goalMidi = targetMidiNote + transposeSt + preservedOffset + vibratoOffset;
        let tauSec = Math.max(0.002, tuner.retuneSpeedMs / 1000);
        if (vibPct < 0) {
          const suppress = Math.min(1, Math.abs(vibPct) / 100);
          tauSec = Math.max(0.002, tauSec * (1 - suppress * 0.85));
        } else if (vibPct > 0) {
          tauSec = Math.min(tauSec, 0.015);
        }

        const alpha = 1 - Math.exp(-dtSec / tauSec);
        if (Math.abs(smoothedTargetMidi - goalMidi) > 6) {
          smoothedTargetMidi = goalMidi;
        } else {
          smoothedTargetMidi += (goalMidi - smoothedTargetMidi) * alpha;
        }

        const rawRatio = Math.pow(2, (smoothedTargetMidi - detectedMidiFloat) / 12);
        targetRatio = Math.max(0.5, Math.min(2.0, rawRatio));
      } else {
        recentFreqs = [];
        candidateMidi = null;
        candidateStreak = 0;
        lockedTargetMidi = null;
        flushOfflineNote();
        targetRatio = 1.0;
      }

      const targetGate = gateOpen ? 1.0 : 0.0;
      if (hopIndex % 4 === 0 && tuner.formantPreserve && !tuner.bypass) {
        formantSchedule.push({ time: elapsedSec, ratio: targetRatio });
      }

      const hopEnd = Math.min(totalSamples, pos + hopSize);
      for (let i = pos; i < hopEnd; i++) {
        smoothedRatio += (targetRatio - smoothedRatio) * 0.004;
        smoothedGate += (targetGate - smoothedGate) * 0.01;

        const dry0 = ch0In[i] * smoothedGate;
        ring0[writeIdx] = dry0;

        let dry1 = 0;
        if (ring1 && ch1In) {
          dry1 = ch1In[i] * smoothedGate;
          ring1[writeIdx] = dry1;
        }

        if (wetMix > 0.0001) {
          const rateDelta = (1.0 - smoothedRatio) / grainSize;
          phase += rateDelta;
          if (phase >= 1.0) phase -= 1.0;
          if (phase < 0.0) phase += 1.0;

          const phaseA = phase;
          const phaseB = (phase + 0.5) % 1.0;
          const delayA = phaseA * grainSize + 32;
          const delayB = phaseB * grainSize + 32;
          const winA = 0.5 * (1.0 - Math.cos(2.0 * Math.PI * phaseA));
          const winB = 0.5 * (1.0 - Math.cos(2.0 * Math.PI * phaseB));

          const wet0 = readRing(ring0, delayA) * winA + readRing(ring0, delayB) * winB;
          shifted0[i] = dry0 * (1.0 - wetMix) + wet0 * wetMix;

          if (shifted1 && ring1) {
            const wet1 = readRing(ring1, delayA) * winA + readRing(ring1, delayB) * winB;
            shifted1[i] = dry1 * (1.0 - wetMix) + wet1 * wetMix;
          }
        } else {
          shifted0[i] = dry0;
          if (shifted1) shifted1[i] = dry1;
        }

        writeIdx = (writeIdx + 1) % bufSize;
      }

      hopIndex++;
      if (hopIndex % 240 === 0) {
        onProgress?.(Math.min(82, Math.round((pos / totalSamples) * 82)));
        await new Promise((r) => window.setTimeout(r, 0));
      }
    }

    flushOfflineNote();
    onProgress?.(86);

    // OfflineAudioContext stage: Formant filters + 5-module Mastering Chain
    const offlineCtx = new OfflineAudioContext(numChannels, totalSamples, sampleRate);
    const shiftedBuffer = offlineCtx.createBuffer(numChannels, totalSamples, sampleRate);
    shiftedBuffer.copyToChannel(shifted0, 0);
    if (shifted1 && numChannels > 1) {
      shiftedBuffer.copyToChannel(shifted1, 1);
    }

    const src = offlineCtx.createBufferSource();
    src.buffer = shiftedBuffer;

    const formant1 = offlineCtx.createBiquadFilter();
    formant1.type = 'peaking';
    formant1.Q.value = 2.4;

    const formant2 = offlineCtx.createBiquadFilter();
    formant2.type = 'peaking';
    formant2.Q.value = 2.8;

    const formant3 = offlineCtx.createBiquadFilter();
    formant3.type = 'peaking';
    formant3.Q.value = 3.0;

    const manualRatio = Math.pow(2, tuner.formantShiftSemitones / 12);
    const formantActive =
      !tuner.bypass &&
      (Math.abs(tuner.formantShiftSemitones) > 0.1 || tuner.formantPreserve);
    const fShiftAmt = Math.abs(tuner.formantShiftSemitones);

    formant1.frequency.setValueAtTime(520 * manualRatio, 0);
    formant2.frequency.setValueAtTime(1480 * manualRatio, 0);
    formant3.frequency.setValueAtTime(2550 * manualRatio, 0);
    formant1.gain.setValueAtTime(formantActive ? 2.5 + fShiftAmt * 0.25 : 0, 0);
    formant2.gain.setValueAtTime(formantActive ? 3.0 + fShiftAmt * 0.3 : 0, 0);
    formant3.gain.setValueAtTime(formantActive ? 1.8 : 0, 0);

    for (const item of formantSchedule) {
      const compRatio = tuner.formantPreserve ? 1 / Math.max(0.5, item.ratio) : 1;
      const totalRatio = Math.max(0.5, Math.min(2.0, manualRatio * compRatio));
      formant1.frequency.setTargetAtTime(520 * totalRatio, item.time, 0.025);
      formant2.frequency.setTargetAtTime(1480 * totalRatio, item.time, 0.025);
      formant3.frequency.setTargetAtTime(2550 * totalRatio, item.time, 0.025);
    }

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
