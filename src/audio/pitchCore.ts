import type { EditableVocalNote, GraphContourFrame, QualityMode, VocalInputType } from '../types/studio';

export const TWO_PI = Math.PI * 2;

export function getVocalRangeBounds(inputType?: VocalInputType): [number, number] {
  if (inputType === 'low_male') return [68, 440];
  if (inputType === 'soprano') return [155, 1100];
  return [92, 740];
}

export function maskArrayToBitmask(mask: boolean[]): number {
  let bits = 0;
  for (let i = 0; i < 12; i++) {
    if (mask[i]) bits |= 1 << i;
  }
  return bits === 0 ? 0x0fff : bits;
}

export function snapMidiToBitmask(midiFloat: number, bitmask: number): number {
  const mask = bitmask & 0x0fff;
  if (mask === 0 || mask === 0x0fff) {
    return Math.round(midiFloat);
  }
  const center = Math.round(midiFloat);
  let bestNote = center;
  let bestDist = Infinity;
  for (let offset = -12; offset <= 12; offset++) {
    const candidate = center + offset;
    const pc = ((candidate % 12) + 12) % 12;
    if ((mask & (1 << pc)) !== 0) {
      const dist = Math.abs(candidate - midiFloat);
      if (dist < bestDist) {
        bestDist = dist;
        bestNote = candidate;
      }
    }
  }
  return bestNote;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function medianOf(arr: Float64Array, count: number): number {
  if (count <= 0) return 0;
  if (count === 1) return arr[0];
  const tmp: number[] = [];
  for (let i = 0; i < count; i++) tmp.push(arr[i]);
  tmp.sort((a, b) => a - b);
  return tmp[count >> 1];
}

/**
 * Iterative in-place Radix-2 Cooley-Tukey FFT using Float64Arrays
 * to avoid catastrophic cancellation in the YIN difference function.
 */
export class Radix2FFT {
  public readonly size: number;
  private readonly bitRev: Int32Array;
  private readonly cosTable: Float64Array;
  private readonly sinTable: Float64Array;

  constructor(size: number) {
    let n = 1;
    let bits = 0;
    while (n < size) {
      n <<= 1;
      bits++;
    }
    this.size = n;
    this.bitRev = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      let rev = 0;
      let x = i;
      for (let b = 0; b < bits; b++) {
        rev = (rev << 1) | (x & 1);
        x >>= 1;
      }
      this.bitRev[i] = rev;
    }

    const half = n >> 1;
    this.cosTable = new Float64Array(half);
    this.sinTable = new Float64Array(half);
    for (let i = 0; i < half; i++) {
      const angle = (-TWO_PI * i) / n;
      this.cosTable[i] = Math.cos(angle);
      this.sinTable[i] = Math.sin(angle);
    }
  }

  public transform(re: Float64Array, im: Float64Array, inverse = false): void {
    const n = this.size;
    const bitRev = this.bitRev;
    for (let i = 0; i < n; i++) {
      const j = bitRev[i];
      if (j > i) {
        const tr = re[i];
        re[i] = re[j];
        re[j] = tr;
        const ti = im[i];
        im[i] = im[j];
        im[j] = ti;
      }
    }

    const cosT = this.cosTable;
    const sinT = this.sinTable;
    const sign = inverse ? -1 : 1;

    for (let len = 2; len <= n; len <<= 1) {
      const halfLen = len >> 1;
      const step = n / len;
      for (let i = 0; i < n; i += len) {
        let tw = 0;
        for (let j = 0; j < halfLen; j++) {
          const wr = cosT[tw];
          const wi = sinT[tw] * sign;
          const idx1 = i + j;
          const idx2 = idx1 + halfLen;
          const r2 = re[idx2];
          const i2 = im[idx2];
          const tr = wr * r2 - wi * i2;
          const ti = wr * i2 + wi * r2;
          re[idx2] = re[idx1] - tr;
          im[idx2] = im[idx1] - ti;
          re[idx1] += tr;
          im[idx1] += ti;
          tw += step;
        }
      }
    }

    if (inverse) {
      const invN = 1 / n;
      for (let i = 0; i < n; i++) {
        re[i] *= invN;
        im[i] *= invN;
      }
    }
  }
}

/**
 * Cascaded 2nd-order Butterworth high-pass + low-pass filter (Direct Form II Transposed)
 * used strictly on the pitch-analysis branch to strip DC, rumble, plosives, and sibilants.
 */
export class BiquadBandPass {
  private readonly sampleRate: number;
  private lastMinHz = -1;
  private lastMaxHz = -1;

  // High-pass coeffs & state
  private hb0 = 1;
  private hb1 = 0;
  private hb2 = 0;
  private ha1 = 0;
  private ha2 = 0;
  private hz1 = 0;
  private hz2 = 0;

  // Low-pass coeffs & state
  private lb0 = 1;
  private lb1 = 0;
  private lb2 = 0;
  private la1 = 0;
  private la2 = 0;
  private lz1 = 0;
  private lz2 = 0;

  constructor(sampleRate: number) {
    this.sampleRate = Math.max(8000, sampleRate);
    this.configure(92, 740);
  }

  public configure(minHz: number, maxHz: number): void {
    const hpHz = clamp(minHz * 0.72, 32, this.sampleRate * 0.15);
    const lpHz = clamp(Math.min(maxHz * 2.4, 2500), hpHz * 2.5, this.sampleRate * 0.42);
    if (Math.abs(hpHz - this.lastMinHz) < 0.25 && Math.abs(lpHz - this.lastMaxHz) < 0.25) {
      return;
    }
    this.lastMinHz = hpHz;
    this.lastMaxHz = lpHz;

    const invSqrt2 = Math.SQRT1_2;

    // 2nd-order Butterworth HPF
    {
      const w0 = (TWO_PI * hpHz) / this.sampleRate;
      const cosW0 = Math.cos(w0);
      const alpha = Math.sin(w0) * invSqrt2;
      const invA0 = 1 / (1 + alpha);
      this.hb0 = ((1 + cosW0) * 0.5) * invA0;
      this.hb1 = -(1 + cosW0) * invA0;
      this.hb2 = ((1 + cosW0) * 0.5) * invA0;
      this.ha1 = (-2 * cosW0) * invA0;
      this.ha2 = (1 - alpha) * invA0;
    }

    // 2nd-order Butterworth LPF
    {
      const w0 = (TWO_PI * lpHz) / this.sampleRate;
      const cosW0 = Math.cos(w0);
      const alpha = Math.sin(w0) * invSqrt2;
      const invA0 = 1 / (1 + alpha);
      this.lb0 = ((1 - cosW0) * 0.5) * invA0;
      this.lb1 = (1 - cosW0) * invA0;
      this.lb2 = ((1 - cosW0) * 0.5) * invA0;
      this.la1 = (-2 * cosW0) * invA0;
      this.la2 = (1 - alpha) * invA0;
    }
  }

  public reset(): void {
    this.hz1 = 0;
    this.hz2 = 0;
    this.lz1 = 0;
    this.lz2 = 0;
  }

  public processSample(x: number): number {
    const hp = this.hb0 * x + this.hz1;
    this.hz1 = this.hb1 * x - this.ha1 * hp + this.hz2;
    this.hz2 = this.hb2 * x - this.ha2 * hp;

    const lp = this.lb0 * hp + this.lz1;
    this.lz1 = this.lb1 * hp - this.la1 * lp + this.lz2;
    this.lz2 = this.lb2 * hp - this.la2 * lp;
    return lp;
  }
}

export interface PitchEstimateResult {
  voiced: boolean;
  freqHz: number;
  periodSamples: number;
  confidence: number;
  rmsDb: number;
}

export interface PitchCandidate {
  tauInt: number;
  tauRefined: number;
  midi: number;
  cmndf: number;
  nsdf: number;
  score: number;
}

export interface FrameCandidatesResult {
  rms: number;
  rmsDb: number;
  unvoicedAllowed: boolean;
  candidates: PitchCandidate[];
}

/**
 * FFT-accelerated Streaming pYIN + McLeod NSDF pitch detector.
 * - O(N log N) exact linear YIN difference function (no circular aliasing)
 * - Unbiased parabolic interpolation on raw diff[tau] (YIN Step 5)
 * - Band-pass energy ratio unvoiced/sibilant rejection (replaces brittle ZCR)
 * - Multi-candidate scoring with sub-harmonic penalty, causal Viterbi/HMM continuity,
 *   octave-jump confirmation, and 5-frame MIDI-space median smoothing.
 */
export class StreamingPYinDetector {
  public readonly sampleRate: number;
  public readonly winSize: number;
  private readonly halfWin: number;
  private readonly fft: Radix2FFT;
  private readonly aRe: Float64Array;
  private readonly aIm: Float64Array;
  private readonly bRe: Float64Array;
  private readonly bIm: Float64Array;
  private readonly bpScratch: Float64Array;
  private readonly prefSq: Float64Array;
  private readonly diff: Float64Array;
  private readonly cmndf: Float64Array;
  private readonly nsdf: Float64Array;
  private readonly oneshotFilter: BiquadBandPass;

  // Streaming Viterbi / HMM & median state
  private lastVoicedMidi = 0;
  private lastRms = 0;
  private unvoicedFrames = 999;
  private octaveJumpStreak = 0;
  private pendingOctaveMidi = 0;
  private readonly medianBuf = new Float64Array(5);
  private medianCount = 0;
  private medianIdx = 0;

  constructor(sampleRate: number, winSize?: number) {
    this.sampleRate = Math.max(8000, sampleRate);
    const desired = winSize ?? (this.sampleRate >= 88200 ? 4096 : 2048);
    let n = 512;
    while (n < desired) n <<= 1;
    this.winSize = n;
    this.halfWin = n >> 1;
    this.fft = new Radix2FFT(n);
    this.aRe = new Float64Array(n);
    this.aIm = new Float64Array(n);
    this.bRe = new Float64Array(n);
    this.bIm = new Float64Array(n);
    this.bpScratch = new Float64Array(n);
    this.prefSq = new Float64Array(n + 1);
    this.diff = new Float64Array(this.halfWin + 1);
    this.cmndf = new Float64Array(this.halfWin + 1);
    this.nsdf = new Float64Array(this.halfWin + 1);
    this.oneshotFilter = new BiquadBandPass(this.sampleRate);
  }

  public reset(): void {
    this.lastVoicedMidi = 0;
    this.lastRms = 0;
    this.unvoicedFrames = 999;
    this.octaveJumpStreak = 0;
    this.pendingOctaveMidi = 0;
    this.medianCount = 0;
    this.medianIdx = 0;
    this.oneshotFilter.reset();
  }

  /**
   * Estimate pitch from a raw window (and optional continuously band-pass-filtered window
   * when running in streaming mode to avoid per-frame filter transients).
   */
  public estimate(
    rawSamples: Float32Array,
    minHz: number,
    maxHz: number,
    streaming = true,
    preFilteredSamples?: Float32Array
  ): PitchEstimateResult {
    const n = this.winSize;
    const w = this.halfWin;
    if (rawSamples.length < n) {
      if (streaming) this.recordUnvoiced();
      return { voiced: false, freqHz: 0, periodSamples: 0, confidence: 0, rmsDb: -96 };
    }

    let rawSum = 0;
    let rawSumSq = 0;
    for (let i = 0; i < n; i++) {
      const s = rawSamples[i];
      rawSum += s;
      rawSumSq += s * s;
    }
    const rawMean = rawSum / n;
    const rawEnergy = Math.max(0, rawSumSq - rawSum * rawMean);
    const rawRms = Math.sqrt(rawEnergy / n);
    const rmsDb = rawRms > 1e-6 ? 20 * Math.log10(rawRms) : -96;

    if (rawRms < 0.001) {
      if (streaming) this.recordUnvoiced();
      return { voiced: false, freqHz: 0, periodSamples: 0, confidence: 0, rmsDb };
    }

    const bp = this.bpScratch;
    let bpEnergy = 0;
    let firstHalfEnergy = 0;
    if (preFilteredSamples && preFilteredSamples.length >= n) {
      for (let i = 0; i < n; i++) {
        const v = preFilteredSamples[i];
        bp[i] = v;
        bpEnergy += v * v;
        if (i < w) firstHalfEnergy += v * v;
      }
    } else {
      this.oneshotFilter.configure(minHz, maxHz);
      this.oneshotFilter.reset();
      const warmLen = Math.min(256, n - 1);
      for (let i = warmLen; i >= 1; i--) {
        this.oneshotFilter.processSample(rawSamples[i] - rawMean);
      }
      for (let i = 0; i < n; i++) {
        const v = this.oneshotFilter.processSample(rawSamples[i] - rawMean);
        bp[i] = v;
        bpEnergy += v * v;
        if (i < w) firstHalfEnergy += v * v;
      }
      // When the frame is already predominantly in-band, use DC-removed raw samples
      // directly to avoid any finite-window filter edge transient at arbitrary phase.
      if (bpEnergy >= rawEnergy * 0.65) {
        for (let i = 0; i < n; i++) {
          bp[i] = rawSamples[i] - rawMean;
        }
      }
    }
    const secondHalfEnergy = bpEnergy - firstHalfEnergy;

    // Reject unvoiced fricatives/sibilants/rumble and half-silent onset/release edges
    if (
      bpEnergy < rawEnergy * 0.12 ||
      firstHalfEnergy < bpEnergy * 0.08 ||
      secondHalfEnergy < bpEnergy * 0.08
    ) {
      if (streaming) this.recordUnvoiced();
      return { voiced: false, freqHz: 0, periodSamples: 0, confidence: 0, rmsDb };
    }

    const tauMin = Math.max(4, Math.floor(this.sampleRate / Math.max(40, maxHz)));
    const tauMax = Math.min(w - 2, Math.ceil(this.sampleRate / Math.max(30, minHz)));
    if (tauMin >= tauMax) {
      if (streaming) this.recordUnvoiced();
      return { voiced: false, freqHz: 0, periodSamples: 0, confidence: 0, rmsDb };
    }

    // Exact linear cross-correlation via FFT: r[tau] = sum_{j=0}^{W-1} bp[j] * bp[j + tau]
    const aRe = this.aRe;
    const aIm = this.aIm;
    const bRe = this.bRe;
    const bIm = this.bIm;
    const prefSq = this.prefSq;
    prefSq[0] = 0;
    for (let i = 0; i < w; i++) {
      const v = bp[i];
      aRe[i] = v;
      aIm[i] = 0;
      bRe[i] = v;
      bIm[i] = 0;
      prefSq[i + 1] = prefSq[i] + v * v;
    }
    for (let i = w; i < n; i++) {
      const v = bp[i];
      aRe[i] = 0;
      aIm[i] = 0;
      bRe[i] = v;
      bIm[i] = 0;
      prefSq[i + 1] = prefSq[i] + v * v;
    }

    this.fft.transform(aRe, aIm, false);
    this.fft.transform(bRe, bIm, false);
    for (let k = 0; k < n; k++) {
      const ar = aRe[k];
      const ai = aIm[k];
      const br = bRe[k];
      const bi = bIm[k];
      aRe[k] = ar * br + ai * bi;
      aIm[k] = ar * bi - ai * br;
    }
    this.fft.transform(aRe, aIm, true);

    const diff = this.diff;
    const cmndf = this.cmndf;
    const nsdf = this.nsdf;
    const e0 = prefSq[w];
    diff[0] = 0;
    cmndf[0] = 1;
    nsdf[0] = 1;
    let runningSum = 0;
    for (let tau = 1; tau <= tauMax + 1; tau++) {
      const eTau = prefSq[tau + w] - prefSq[tau];
      const energyPair = e0 + eTau;
      const d = Math.max(0, energyPair - 2 * aRe[tau]);
      diff[tau] = d;
      runningSum += d;
      cmndf[tau] = runningSum > 1e-18 ? (d * tau) / runningSum : 1;
      nsdf[tau] = energyPair > 1e-18 ? 1 - d / energyPair : 0;
    }

    // Collect local minima of CMNDF (up to 12 candidates)
    const candidates: PitchCandidate[] = [];
    for (let tau = tauMin; tau <= tauMax; tau++) {
      const c = cmndf[tau];
      if (c >= 0.45 || nsdf[tau] <= 0.42) continue;
      if (c <= cmndf[tau - 1] && c <= cmndf[tau + 1]) {
        // YIN Step 5: refine local minimum and apply parabolic interpolation on raw diff[]
        let tBest = tau;
        if (tau > 1 && diff[tau - 1] < diff[tBest]) tBest = tau - 1;
        if (tau < tauMax && diff[tau + 1] < diff[tBest]) tBest = tau + 1;

        let tauRef = tBest;
        if (tBest > 1 && tBest <= tauMax) {
          const s0 = diff[tBest - 1];
          const s1 = diff[tBest];
          const s2 = diff[tBest + 1];
          const denom = 2 * (s0 - 2 * s1 + s2);
          if (Math.abs(denom) > 1e-18) {
            tauRef = tBest + clamp((s0 - s2) / denom, -0.5, 0.5);
          }
        }

        const freq = this.sampleRate / tauRef;
        if (freq < minHz * 0.96 || freq > maxHz * 1.04) continue;
        const midi = 69 + 12 * Math.log2(freq / 440);
        const emit = (1 - c) * 2.2 + nsdf[tau] * 0.6 - 0.08 * Math.log2(tauRef / tauMin);

        if (candidates.length < 12) {
          candidates.push({ tauInt: tau, tauRefined: tauRef, midi, cmndf: c, nsdf: nsdf[tau], score: emit });
        } else {
          let worstIdx = 0;
          for (let j = 1; j < candidates.length; j++) {
            if (candidates[j].score < candidates[worstIdx].score) worstIdx = j;
          }
          if (emit > candidates[worstIdx].score) {
            candidates[worstIdx] = {
              tauInt: tau,
              tauRefined: tauRef,
              midi,
              cmndf: c,
              nsdf: nsdf[tau],
              score: emit,
            };
          }
        }
      }
    }

    if (candidates.length === 0) {
      if (streaming) this.recordUnvoiced();
      return { voiced: false, freqHz: 0, periodSamples: 0, confidence: 0, rmsDb };
    }

    // Penalize integer sub-harmonics (2*T, 3*T) when a clean fundamental exists at T
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      for (const div of [2, 3]) {
        const subCenter = Math.round(cand.tauRefined / div);
        if (subCenter >= tauMin && subCenter <= tauMax) {
          let minSub = cmndf[subCenter];
          if (subCenter - 1 >= tauMin) minSub = Math.min(minSub, cmndf[subCenter - 1]);
          if (subCenter + 1 <= tauMax) minSub = Math.min(minSub, cmndf[subCenter + 1]);
          if (minSub < 0.14 && minSub <= cand.cmndf + 0.035) {
            cand.score -= 0.48;
            break;
          }
        }
      }
    }

    // Causal Viterbi / HMM transition prior & octave-jump guard
    const hasPrev = streaming && this.lastVoicedMidi > 0 && this.unvoicedFrames <= 6;
    const steadyAmp =
      hasPrev && rawRms > this.lastRms * 0.55 && rawRms < this.lastRms * 1.8;

    let best = candidates[0];
    let bestScore = -Infinity;
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      let s = cand.score;
      if (hasPrev) {
        const delta = Math.abs(cand.midi - this.lastVoicedMidi);
        s -= 0.055 * Math.min(delta, 24);
        const isOctaveFlip = Math.abs(delta - 12) < 1.2 || Math.abs(delta - 24) < 1.5;
        if (isOctaveFlip && steadyAmp) {
          const samePending =
            this.octaveJumpStreak >= 2 && Math.abs(cand.midi - this.pendingOctaveMidi) < 1.2;
          if (!samePending) {
            s -= 0.85;
          }
        }
      }
      if (s > bestScore) {
        bestScore = s;
        best = cand;
      }
    }

    // Track whether raw emission wants an octave jump across consecutive frames
    if (streaming && hasPrev) {
      let topEmit = candidates[0];
      for (let i = 1; i < candidates.length; i++) {
        if (candidates[i].score > topEmit.score) topEmit = candidates[i];
      }
      const emitDelta = Math.abs(topEmit.midi - this.lastVoicedMidi);
      if (Math.abs(emitDelta - 12) < 1.2 || Math.abs(emitDelta - 24) < 1.5) {
        if (Math.abs(topEmit.midi - this.pendingOctaveMidi) < 1.2) {
          this.octaveJumpStreak++;
        } else {
          this.pendingOctaveMidi = topEmit.midi;
          this.octaveJumpStreak = 1;
        }
      } else {
        this.octaveJumpStreak = 0;
      }
    }

    const confidence = clamp(1 - best.cmndf * 0.85, 0, 1);
    const minConf = hasPrev ? 0.56 : 0.62;
    if (confidence < minConf) {
      if (streaming) this.recordUnvoiced();
      return { voiced: false, freqHz: 0, periodSamples: 0, confidence, rmsDb };
    }

    let outMidi = best.midi;
    if (streaming) {
      // Flush median buffer on confirmed leaps > 5 semitones so fast melodic jumps stay crisp
      if (this.lastVoicedMidi > 0 && Math.abs(outMidi - this.lastVoicedMidi) > 5) {
        this.medianCount = 0;
        this.medianIdx = 0;
      }
      this.medianBuf[this.medianIdx] = outMidi;
      this.medianIdx = (this.medianIdx + 1) % 5;
      if (this.medianCount < 5) this.medianCount++;
      outMidi = medianOf(this.medianBuf, this.medianCount);

      this.lastVoicedMidi = outMidi;
      this.lastRms = rawRms;
      this.unvoicedFrames = 0;
    }

    const freqHz = 440 * Math.pow(2, (outMidi - 69) / 12);
    const periodSamples = this.sampleRate / freqHz;
    return { voiced: true, freqHz, periodSamples, confidence, rmsDb };
  }

  /**
   * Stateless candidate extraction used by the two-pass Global Viterbi tracker
   * in offline / Graph Mode analysis.
   */
  public extractCandidates(
    rawSamples: Float32Array,
    minHz: number,
    maxHz: number,
    preFilteredSamples?: Float32Array
  ): FrameCandidatesResult {
    const n = this.winSize;
    const w = this.halfWin;
    if (rawSamples.length < n) {
      return { rms: 0, rmsDb: -96, unvoicedAllowed: true, candidates: [] };
    }

    let rawSum = 0;
    let rawSumSq = 0;
    for (let i = 0; i < n; i++) {
      const s = rawSamples[i];
      rawSum += s;
      rawSumSq += s * s;
    }
    const rawMean = rawSum / n;
    const rawEnergy = Math.max(0, rawSumSq - rawSum * rawMean);
    const rawRms = Math.sqrt(rawEnergy / n);
    const rmsDb = rawRms > 1e-6 ? 20 * Math.log10(rawRms) : -96;
    if (rawRms < 0.001) {
      return { rms: rawRms, rmsDb, unvoicedAllowed: true, candidates: [] };
    }

    const bp = this.bpScratch;
    let bpEnergy = 0;
    let firstHalfEnergy = 0;
    if (preFilteredSamples && preFilteredSamples.length >= n) {
      for (let i = 0; i < n; i++) {
        const v = preFilteredSamples[i];
        bp[i] = v;
        bpEnergy += v * v;
        if (i < w) firstHalfEnergy += v * v;
      }
    } else {
      this.oneshotFilter.configure(minHz, maxHz);
      this.oneshotFilter.reset();
      const warmLen = Math.min(256, n - 1);
      for (let i = warmLen; i >= 1; i--) {
        this.oneshotFilter.processSample(rawSamples[i] - rawMean);
      }
      for (let i = 0; i < n; i++) {
        const v = this.oneshotFilter.processSample(rawSamples[i] - rawMean);
        bp[i] = v;
        bpEnergy += v * v;
        if (i < w) firstHalfEnergy += v * v;
      }
      if (bpEnergy >= rawEnergy * 0.65) {
        for (let i = 0; i < n; i++) bp[i] = rawSamples[i] - rawMean;
      }
    }
    const secondHalfEnergy = bpEnergy - firstHalfEnergy;
    if (
      bpEnergy < rawEnergy * 0.12 ||
      firstHalfEnergy < bpEnergy * 0.08 ||
      secondHalfEnergy < bpEnergy * 0.08
    ) {
      return { rms: rawRms, rmsDb, unvoicedAllowed: true, candidates: [] };
    }

    const tauMin = Math.max(4, Math.floor(this.sampleRate / Math.max(40, maxHz)));
    const tauMax = Math.min(w - 2, Math.ceil(this.sampleRate / Math.max(30, minHz)));
    if (tauMin >= tauMax) {
      return { rms: rawRms, rmsDb, unvoicedAllowed: true, candidates: [] };
    }

    const aRe = this.aRe;
    const aIm = this.aIm;
    const bRe = this.bRe;
    const bIm = this.bIm;
    const prefSq = this.prefSq;
    prefSq[0] = 0;
    for (let i = 0; i < w; i++) {
      const v = bp[i];
      aRe[i] = v; aIm[i] = 0; bRe[i] = v; bIm[i] = 0;
      prefSq[i + 1] = prefSq[i] + v * v;
    }
    for (let i = w; i < n; i++) {
      const v = bp[i];
      aRe[i] = 0; aIm[i] = 0; bRe[i] = v; bIm[i] = 0;
      prefSq[i + 1] = prefSq[i] + v * v;
    }

    this.fft.transform(aRe, aIm, false);
    this.fft.transform(bRe, bIm, false);
    for (let k = 0; k < n; k++) {
      const ar = aRe[k]; const ai = aIm[k];
      const br = bRe[k]; const bi = bIm[k];
      aRe[k] = ar * br + ai * bi;
      aIm[k] = ar * bi - ai * br;
    }
    this.fft.transform(aRe, aIm, true);

    const diff = this.diff;
    const cmndf = this.cmndf;
    const nsdf = this.nsdf;
    const e0 = prefSq[w];
    diff[0] = 0; cmndf[0] = 1; nsdf[0] = 1;
    let runningSum = 0;
    for (let tau = 1; tau <= tauMax + 1; tau++) {
      const eTau = prefSq[tau + w] - prefSq[tau];
      const energyPair = e0 + eTau;
      const d = Math.max(0, energyPair - 2 * aRe[tau]);
      diff[tau] = d;
      runningSum += d;
      cmndf[tau] = runningSum > 1e-18 ? (d * tau) / runningSum : 1;
      nsdf[tau] = energyPair > 1e-18 ? 1 - d / energyPair : 0;
    }

    const candidates: PitchCandidate[] = [];
    for (let tau = tauMin; tau <= tauMax; tau++) {
      const c = cmndf[tau];
      if (c >= 0.45 || nsdf[tau] <= 0.42) continue;
      if (c <= cmndf[tau - 1] && c <= cmndf[tau + 1]) {
        let tBest = tau;
        if (tau > 1 && diff[tau - 1] < diff[tBest]) tBest = tau - 1;
        if (tau < tauMax && diff[tau + 1] < diff[tBest]) tBest = tau + 1;
        let tauRef = tBest;
        if (tBest > 1 && tBest <= tauMax) {
          const s0 = diff[tBest - 1];
          const s1 = diff[tBest];
          const s2 = diff[tBest + 1];
          const denom = 2 * (s0 - 2 * s1 + s2);
          if (Math.abs(denom) > 1e-18) {
            tauRef = tBest + clamp((s0 - s2) / denom, -0.5, 0.5);
          }
        }
        const freq = this.sampleRate / tauRef;
        if (freq < minHz * 0.96 || freq > maxHz * 1.04) continue;
        const midi = 69 + 12 * Math.log2(freq / 440);
        const emit = (1 - c) * 2.2 + nsdf[tau] * 0.6 - 0.08 * Math.log2(tauRef / tauMin);
        if (candidates.length < 10) {
          candidates.push({ tauInt: tau, tauRefined: tauRef, midi, cmndf: c, nsdf: nsdf[tau], score: emit });
        } else {
          let worstIdx = 0;
          for (let j = 1; j < candidates.length; j++) {
            if (candidates[j].score < candidates[worstIdx].score) worstIdx = j;
          }
          if (emit > candidates[worstIdx].score) {
            candidates[worstIdx] = { tauInt: tau, tauRefined: tauRef, midi, cmndf: c, nsdf: nsdf[tau], score: emit };
          }
        }
      }
    }

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      for (const div of [2, 3]) {
        const subCenter = Math.round(cand.tauRefined / div);
        if (subCenter >= tauMin && subCenter <= tauMax) {
          let minSub = cmndf[subCenter];
          if (subCenter - 1 >= tauMin) minSub = Math.min(minSub, cmndf[subCenter - 1]);
          if (subCenter + 1 <= tauMax) minSub = Math.min(minSub, cmndf[subCenter + 1]);
          if (minSub < 0.14 && minSub <= cand.cmndf + 0.035) {
            cand.score -= 0.48;
            break;
          }
        }
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    return { rms: rawRms, rmsDb, unvoicedAllowed: true, candidates };
  }

  private recordUnvoiced(): void {
    this.unvoicedFrames++;
    if (this.unvoicedFrames > 6) {
      this.medianCount = 0;
      this.medianIdx = 0;
      this.octaveJumpStreak = 0;
    }
  }
}

export interface TrackerSettings {
  referencePitchHz: number;
  noteBitmask: number;
  retuneSpeedMs: number;
  noteTransitionMs?: number;
  toleranceCents?: number;
  toleranceTimeMs?: number;
  correctionEnabled?: boolean;
  correctionPercent?: number;
  humanizePercent: number;
  flexTunePercent: number;
  vibratoEnabled?: boolean;
  vibratoControlPercent: number;
  vibratoRateHz: number;
  vibratoOnsetMs: number;
  transposeSemitones: number;
}

export interface TrackerStepResult {
  voiced: boolean;
  detectedFreqHz: number;
  detectedMidiFloat: number;
  targetMidiNote: number;
  centError: number;
  correctedMidi: number;
  appliedSemitones: number;
  pitchRatio: number;
  periodSamples: number;
}

/**
 * Stateful pitch-correction controller shared by offline rendering and the AudioWorklet.
 * Smooths shiftSemis directly (never absolute MIDI) so melodic leaps (e.g. C4 -> E4)
 * with slow Retune Speed never drag an in-tune target note back toward the previous note.
 * Supports independent note-attack SPEED, inter-note glissando NOTE TRANSITION,
 * TOLERANCE (CENTS / TIME), CORRECTION ON/% and VIBRATO ON/0-200%.
 */
export class PitchCorrectionTracker {
  private readonly sampleRate: number;
  private lockedMidi: number | null = null;
  private candidateMidi: number | null = null;
  private candidateStreak = 0;
  private candidateHoldSec = 0;
  private transitionTimerSec = 0;
  private noteHoldSec = 0;
  private slowMidi = 0;
  private currentShiftSemis = 0;
  private vibratoPhase = 0;
  private hangoverFrames = 0;
  private lastFreqHz = 0;
  private lastPeriodSamples = 0;
  private lastMidiFloat = 0;

  constructor(sampleRate: number) {
    this.sampleRate = Math.max(8000, sampleRate);
    this.lastPeriodSamples = this.sampleRate / 220;
  }

  public reset(): void {
    this.lockedMidi = null;
    this.candidateMidi = null;
    this.candidateStreak = 0;
    this.candidateHoldSec = 0;
    this.transitionTimerSec = 0;
    this.noteHoldSec = 0;
    this.slowMidi = 0;
    this.currentShiftSemis = 0;
    this.vibratoPhase = 0;
    this.hangoverFrames = 0;
    this.lastFreqHz = 0;
    this.lastMidiFloat = 0;
  }

  public step(
    aboveGate: boolean,
    est: PitchEstimateResult,
    dtSec: number,
    settings: TrackerSettings
  ): TrackerStepResult {
    const refHz = clamp(settings.referencePitchHz || 440, 415, 465);
    const hasVoice = aboveGate && est.voiced && est.freqHz > 20;

    if (!hasVoice) {
      if (aboveGate && this.lockedMidi !== null && this.hangoverFrames < 2) {
        // 2-frame voiced hangover prevents brief breathy dips from dropping pitch lock
        this.hangoverFrames++;
        const totalShift = clamp(this.currentShiftSemis + settings.transposeSemitones, -12, 12);
        return {
          voiced: true,
          detectedFreqHz: this.lastFreqHz,
          detectedMidiFloat: this.lastMidiFloat,
          targetMidiNote: this.lockedMidi,
          centError: (this.lastMidiFloat - this.lockedMidi) * 100,
          correctedMidi: this.lastMidiFloat + totalShift,
          appliedSemitones: totalShift,
          pitchRatio: Math.pow(2, totalShift / 12),
          periodSamples: this.lastPeriodSamples,
        };
      }

      this.lockedMidi = null;
      this.candidateMidi = null;
      this.candidateStreak = 0;
      this.candidateHoldSec = 0;
      this.transitionTimerSec = 0;
      this.noteHoldSec = 0;
      this.slowMidi = 0;
      this.hangoverFrames = 0;
      const releaseAlpha = 1 - Math.exp(-dtSec / 0.018);
      this.currentShiftSemis *= 1 - releaseAlpha;
      return {
        voiced: false,
        detectedFreqHz: 0,
        detectedMidiFloat: 0,
        targetMidiNote: 0,
        centError: 0,
        correctedMidi: 0,
        appliedSemitones: this.currentShiftSemis,
        pitchRatio: Math.pow(2, clamp(this.currentShiftSemis, -12, 12) / 12),
        periodSamples: 0,
      };
    }

    this.hangoverFrames = 0;
    const detectedMidi = 69 + 12 * Math.log2(est.freqHz / refHz);
    this.lastFreqHz = est.freqHz;
    this.lastPeriodSamples = est.periodSamples;
    this.lastMidiFloat = detectedMidi;

    const qMidi = snapMidiToBitmask(detectedMidi, settings.noteBitmask);
    const tolCents = Math.max(0, settings.toleranceCents ?? 0);
    const tolTimeSec = Math.max(0, (settings.toleranceTimeMs ?? 0) * 0.001);
    const speedMs = clamp(settings.retuneSpeedMs, 0, 800);
    const transMs = clamp(settings.noteTransitionMs ?? settings.retuneSpeedMs, 0, 800);

    if (this.lockedMidi === null) {
      this.lockedMidi = qMidi;
      this.candidateMidi = null;
      this.candidateStreak = 0;
      this.candidateHoldSec = 0;
      this.transitionTimerSec = 0;
      this.noteHoldSec = 0;
      this.slowMidi = detectedMidi;
      this.currentShiftSemis *= 0.25;
    } else if (qMidi !== this.lockedMidi) {
      const distCents = Math.abs(detectedMidi - this.lockedMidi) * 100;
      if (qMidi === this.candidateMidi) {
        this.candidateStreak++;
        this.candidateHoldSec += dtSec;
      } else {
        this.candidateMidi = qMidi;
        this.candidateStreak = 1;
        this.candidateHoldSec = dtSec;
      }
      const centsPass = tolCents <= 0 || distCents >= tolCents || distCents > 150;
      const timePass = tolTimeSec <= 0 || this.candidateHoldSec >= tolTimeSec;
      if (centsPass && timePass) {
        this.lockedMidi = qMidi;
        this.candidateMidi = null;
        this.candidateStreak = 0;
        this.candidateHoldSec = 0;
        this.noteHoldSec = 0;
        this.slowMidi = detectedMidi;
        this.transitionTimerSec = Math.max(0, transMs * 0.001);
      } else {
        this.noteHoldSec += dtSec;
      }
    } else {
      this.candidateMidi = null;
      this.candidateStreak = 0;
      this.candidateHoldSec = 0;
      this.noteHoldSec += dtSec;
    }

    const slowAlpha = 1 - Math.exp(-dtSec / 0.14);
    this.slowMidi += (detectedMidi - this.slowMidi) * slowAlpha;

    const targetMidi = this.lockedMidi;
    const diffSemis = targetMidi - detectedMidi;
    const centError = -diffSemis * 100;

    const corrEnabled = settings.correctionEnabled !== false;
    const corrScale = corrEnabled ? clamp((settings.correctionPercent ?? 100) * 0.01, 0, 1) : 0;

    // Continuous Flex-Tune (smoothstep curve — no discontinuous cliff at 25 cents)
    const flex = clamp(settings.flexTunePercent * 0.01, 0, 1);
    let correctionStrength = corrScale;
    if (flex > 0.005) {
      const normDev = clamp(Math.abs(diffSemis) / 0.5, 0, 1);
      const ss = normDev * normDev * (3 - 2 * normDev);
      correctionStrength *= 1 - flex * 0.65 * ss;
    }

    // Continuous Humanize (eases correction smoothly on sustained notes after 150 ms)
    const humanize = clamp(settings.humanizePercent * 0.01, 0, 1);
    if (humanize > 0.005 && this.noteHoldSec > 0.15) {
      const hold = clamp((this.noteHoldSec - 0.15) / 0.45, 0, 1);
      correctionStrength *= 1 - humanize * 0.55 * hold;
    }

    let targetShiftSemis = diffSemis * correctionStrength;
    const vibEnabled = settings.vibratoEnabled !== false;
    const vibPct = vibEnabled ? (settings.vibratoControlPercent || 0) : 0;
    let vibOffset = 0;

    if (corrEnabled && vibPct < -0.5) {
      // Suppress natural vibrato by pulling toward note center & tightening retune speed
      const suppress = clamp(-vibPct * 0.01, 0, 1);
      const fullDiff = diffSemis * corrScale;
      targetShiftSemis += (fullDiff - targetShiftSemis) * suppress * 0.85;
    } else if (corrEnabled && vibPct > 0.5) {
      const addAmt = clamp(vibPct * 0.01, 0, 1);
      const onsetMs = Math.max(0, settings.vibratoOnsetMs ?? 180);
      const onsetGain =
        onsetMs <= 1
          ? clamp(this.noteHoldSec / 0.04, 0, 1)
          : clamp((this.noteHoldSec * 1000 - onsetMs) / 220, 0, 1);
      const rateHz = clamp(settings.vibratoRateHz || 5.5, 3.0, 9.0);
      this.vibratoPhase += TWO_PI * rateHz * dtSec;
      if (this.vibratoPhase >= TWO_PI) this.vibratoPhase -= TWO_PI;
      vibOffset = Math.sin(this.vibratoPhase) * (addAmt * 0.45) * onsetGain;
    }

    const inTrans = this.transitionTimerSec > 0;
    const activeMs = inTrans ? transMs : speedMs;
    if (inTrans) {
      this.transitionTimerSec = Math.max(0, this.transitionTimerSec - dtSec);
    }

    if (!corrEnabled) {
      const releaseAlpha = 1 - Math.exp(-dtSec / 0.012);
      this.currentShiftSemis *= 1 - releaseAlpha;
    } else if (activeMs <= 0.5 && vibPct >= 0) {
      this.currentShiftSemis = targetShiftSemis;
    } else {
      let tauSec = Math.max(0.001, activeMs * 0.001);
      if (vibPct < -0.5 && !inTrans) {
        const suppress = clamp(-vibPct * 0.01, 0, 1);
        tauSec = Math.max(0.001, tauSec * (1 - suppress * 0.88));
      }
      const alpha = 1 - Math.exp(-dtSec / tauSec);
      this.currentShiftSemis += (targetShiftSemis - this.currentShiftSemis) * alpha;
    }

    const totalShift = clamp(
      this.currentShiftSemis + vibOffset + (settings.transposeSemitones || 0),
      -12,
      12
    );
    return {
      voiced: true,
      detectedFreqHz: est.freqHz,
      detectedMidiFloat: detectedMidi,
      targetMidiNote: targetMidi,
      centError,
      correctedMidi: detectedMidi + totalShift,
      appliedSemitones: totalShift,
      pitchRatio: Math.pow(2, totalShift / 12),
      periodSamples: est.periodSamples,
    };
  }
}

/**
 * Pitch-synchronous dual-tap PSOLA/WSOLA-hybrid stereo pitch shifter.
 * - Single active tap at gain 1.0 between splices (zero comb filtering when in tune or unvoiced)
 * - Shared L/R splice timing for coherent stereo imaging
 * - Period-quantized k * T0 jumps refined by backward-looking WSOLA normalized cross-correlation
 * - Hann half-cosine coherent crossfade + 4-point Cubic Hermite interpolation
 * - Constant latency-matched dry delay for clean dry/wet mixing
 */
export class PitchSyncShifter {
  public readonly sampleRate: number;
  public readonly bufSize: number;
  public latencySamples: number;
  private readonly mask: number;
  private readonly minDelay = 8;
  private readonly maxDelay: number;
  private qualityMode: QualityMode = 'low_latency';
  private readonly ringL: Float32Array;
  private readonly ringR: Float32Array;
  private readonly ringM: Float32Array;

  private writePos = 0;
  private activeDelay: number;
  private idleDelay: number;
  private xfading = false;
  private xfadePos = 0;
  private xfadeLen = 128;
  private silenceCount = 0;

  public outL = 0;
  public outR = 0;

  constructor(sampleRate: number, qualityMode: QualityMode = 'low_latency') {
    this.sampleRate = Math.max(8000, sampleRate);
    this.qualityMode = qualityMode;
    this.bufSize = this.sampleRate >= 88200 ? 16384 : 8192;
    this.mask = this.bufSize - 1;
    this.latencySamples = Math.round(this.sampleRate * (qualityMode === 'high_quality' ? 0.028 : 0.012));
    this.maxDelay = Math.min(this.bufSize - 64, Math.round(this.sampleRate * (qualityMode === 'high_quality' ? 0.075 : 0.06)));
    this.ringL = new Float32Array(this.bufSize);
    this.ringR = new Float32Array(this.bufSize);
    this.ringM = new Float32Array(this.bufSize);
    this.activeDelay = this.latencySamples;
    this.idleDelay = this.latencySamples;
  }

  public setQualityMode(mode: QualityMode): void {
    if (this.qualityMode === mode) return;
    this.qualityMode = mode;
    this.latencySamples = Math.round(this.sampleRate * (mode === 'high_quality' ? 0.028 : 0.012));
  }

  public getQualityMode(): QualityMode {
    return this.qualityMode;
  }

  public reset(): void {
    this.ringL.fill(0);
    this.ringR.fill(0);
    this.ringM.fill(0);
    this.writePos = 0;
    this.activeDelay = this.latencySamples;
    this.idleDelay = this.latencySamples;
    this.xfading = false;
    this.xfadePos = 0;
    this.silenceCount = 0;
    this.outL = 0;
    this.outR = 0;
  }

  private readHermite(ring: Float32Array, delay: number): number {
    const readPos = this.writePos - delay;
    const i1 = Math.floor(readPos);
    const frac = readPos - i1;
    const m = this.mask;
    const y0 = ring[(i1 - 1) & m];
    const y1 = ring[i1 & m];
    const y2 = ring[(i1 + 1) & m];
    const y3 = ring[(i1 + 2) & m];
    const c0 = y1;
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    return ((c3 * frac + c2) * frac + c1) * frac + c0;
  }

  private refineDelayWsola(refDelay: number, candDelay: number, period: number, voiced: boolean): number {
    if (!voiced || period < 20) return candDelay;
    const isHQ = this.qualityMode === 'high_quality';
    const searchR = isHQ
      ? Math.min(48, Math.floor(period * 0.4))
      : Math.min(12, Math.floor(period * 0.15));
    if (searchR < 1) return candDelay;

    const ringM = this.ringM;
    const m = this.mask;
    const wp = this.writePos;
    const probeCount = isHQ ? 24 : 16;
    const probeStep = Math.max(1, Math.floor(period / (isHQ ? 24 : 32)));
    const refBase = wp - Math.round(refDelay);
    const candBase = wp - Math.round(candDelay);
    const lowBound = this.minDelay + 4;
    const highBound = this.maxDelay - 4;

    let bestOffset = 0;
    let bestScore = -2;
    for (let d = -searchR; d <= searchR; d++) {
      const testDelay = candDelay + d;
      if (testDelay < lowBound || testDelay > highBound) continue;
      let num = 0;
      let ea = 0;
      let eb = 0;
      for (let k = 0; k < probeCount; k++) {
        const lag = k * probeStep;
        const a = ringM[(refBase - lag) & m];
        const b = ringM[(candBase - d - lag) & m];
        num += a * b;
        ea += a * a;
        eb += b * b;
      }
      const corr = num / (Math.sqrt(ea * eb) + 1e-12);
      // GCI-guided peak polarity bias in HQ mode aligns glottal closure epochs
      let score = corr;
      if (isHQ) {
        const refPeak = Math.abs(ringM[refBase & m]);
        const candPeak = Math.abs(ringM[(candBase - d) & m]);
        const samePolarity = ringM[refBase & m] * ringM[(candBase - d) & m] >= 0 ? 1 : -1;
        score += 0.04 * samePolarity * Math.min(1, refPeak * candPeak * 4);
      }
      if (score > bestScore) {
        bestScore = score;
        bestOffset = d;
      }
    }
    return candDelay + bestOffset;
  }

  private startSplice(shiftUp: boolean, periodSamples: number, voiced: boolean): void {
    const minP = this.sampleRate / 1200;
    const maxP = this.sampleRate / 55;
    const t0 = voiced && periodSamples >= minP && periodSamples <= maxP
      ? periodSamples
      : this.sampleRate * 0.008;

    const maxXfade = Math.round(this.sampleRate * 0.012);
    const xfLen = Math.round(clamp(0.8 * t0, 48, maxXfade));
    const minSpan = Math.max(1.4 * xfLen, this.sampleRate * 0.008);
    let k = Math.max(1, Math.ceil(minSpan / t0));
    let jump = k * t0;

    const avail = shiftUp
      ? this.maxDelay - 24 - this.activeDelay
      : this.activeDelay - (this.minDelay + 24);
    if (jump > avail && avail > 32) {
      k = Math.max(1, Math.floor(avail / t0));
      jump = Math.min(avail, k * t0);
    }

    const rawCand = clamp(
      shiftUp ? this.activeDelay + jump : this.activeDelay - jump,
      this.minDelay + 8,
      this.maxDelay - 8
    );
    this.idleDelay = this.refineDelayWsola(this.activeDelay, rawCand, t0, voiced);
    this.xfadeLen = xfLen;
    this.xfadePos = 0;
    this.xfading = true;
  }

  public processSample(
    inL: number,
    inR: number,
    pitchRatio: number,
    wetMix: number,
    periodSamples: number,
    voiced: boolean
  ): void {
    const wp = this.writePos;
    const mono = 0.5 * (inL + inR);
    this.ringL[wp] = inL;
    this.ringR[wp] = inR;
    this.ringM[wp] = mono;

    // Quietly recenter activeDelay during true silence so latency stays aligned with nominalDelay
    if (Math.abs(mono) < 1e-4) {
      this.silenceCount++;
      if (this.silenceCount === 64 && !this.xfading) {
        this.activeDelay = this.latencySamples;
      }
    } else {
      this.silenceCount = 0;
    }

    const ratio = clamp(pitchRatio, 0.5, 2.0);
    const delayDelta = Math.abs(ratio - 1.0) < 0.0004 ? 0 : 1.0 - ratio;

    if (!this.xfading && delayDelta !== 0) {
      const t0Est = voiced && periodSamples > 20 ? periodSamples : this.sampleRate * 0.008;
      const estXfade = Math.round(clamp(0.8 * t0Est, 48, this.sampleRate * 0.012));
      if (delayDelta < 0) {
        const trigger = this.minDelay + (ratio - 1.0) * estXfade + 16;
        if (this.activeDelay <= trigger) {
          this.startSplice(true, periodSamples, voiced);
        }
      } else {
        const trigger = this.maxDelay - (1.0 - ratio) * estXfade - 16;
        if (this.activeDelay >= trigger) {
          this.startSplice(false, periodSamples, voiced);
        }
      }
    }

    let wetL: number;
    let wetR: number;
    if (this.xfading) {
      const t = this.xfadePos / this.xfadeLen;
      const wIdle = 0.5 - 0.5 * Math.cos(Math.PI * t);
      const wActive = 1.0 - wIdle;
      const aDel = clamp(this.activeDelay, 4, this.bufSize - 4);
      const iDel = clamp(this.idleDelay, 4, this.bufSize - 4);
      wetL = this.readHermite(this.ringL, aDel) * wActive + this.readHermite(this.ringL, iDel) * wIdle;
      wetR = this.readHermite(this.ringR, aDel) * wActive + this.readHermite(this.ringR, iDel) * wIdle;

      this.xfadePos++;
      if (this.xfadePos >= this.xfadeLen) {
        this.activeDelay = this.idleDelay;
        this.xfading = false;
      }
    } else {
      const aDel = clamp(this.activeDelay, 4, this.bufSize - 4);
      wetL = this.readHermite(this.ringL, aDel);
      wetR = this.readHermite(this.ringR, aDel);
    }

    this.activeDelay += delayDelta;
    if (this.xfading) {
      this.idleDelay += delayDelta;
    }

    if (wetMix >= 0.999) {
      this.outL = wetL;
      this.outR = wetR;
    } else if (wetMix <= 0.001) {
      const dryIdx = (wp - this.latencySamples) & this.mask;
      this.outL = this.ringL[dryIdx];
      this.outR = this.ringR[dryIdx];
    } else {
      const dryIdx = (wp - this.latencySamples) & this.mask;
      const dryL = this.ringL[dryIdx];
      const dryR = this.ringR[dryIdx];
      this.outL = dryL * (1 - wetMix) + wetL * wetMix;
      this.outR = dryR * (1 - wetMix) + wetR * wetMix;
    }

    this.writePos = (wp + 1) & this.mask;
  }
}

// Cached single-shot detectors keyed by sampleRate:winSize
const cachedDetectors = new Map<string, StreamingPYinDetector>();

export function detectPitchYIN(
  buffer: Float32Array,
  sampleRate: number,
  minFreq = 92,
  maxFreq = 740
): { freq: number; confidence: number; rmsDb: number } {
  let winSize = 512;
  while ((winSize << 1) <= buffer.length && winSize < 4096) {
    winSize <<= 1;
  }
  const key = `${Math.round(sampleRate)}:${winSize}`;
  let det = cachedDetectors.get(key);
  if (!det) {
    det = new StreamingPYinDetector(sampleRate, winSize);
    cachedDetectors.set(key, det);
  }
  const est = det.estimate(buffer, minFreq, maxFreq, false);
  return {
    freq: est.voiced ? est.freqHz : 0,
    confidence: est.confidence,
    rmsDb: est.rmsDb,
  };
}

/**
 * Unconditionally stable Real-Time Cepstral Spectral Envelope Formant Filter.
 * Separates vocal-tract spectral envelope (F1..F5) from harmonic fine structure via
 * cepstral liftering, warps/restores the envelope cleanly using a 65-tap minimum-phase FIR,
 * and evaluates to exact mathematical unity [1, 0, 0, ...] when unshifted.
 */
export class CepstralFormantFilter {
  public readonly sampleRate: number;
  public readonly fftSize: number;
  public readonly firLen = 65;
  private readonly fft: Radix2FFT;
  private readonly win: Float64Array;
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  private readonly envLog: Float64Array;
  private readonly gainLog: Float64Array;
  private readonly hCurr: Float64Array;
  private readonly hPrev: Float64Array;
  private readonly hTarget: Float64Array;
  private readonly histL: Float32Array;
  private readonly histR: Float32Array;
  private histPos = 0;
  private morphPos = 128;
  private readonly morphLen = 128;
  private isIdentity = true;

  public outL = 0;
  public outR = 0;

  constructor(sampleRate: number, fftSize = 1024) {
    this.sampleRate = Math.max(8000, sampleRate);
    let n = 512;
    while (n < fftSize) n <<= 1;
    this.fftSize = n;
    this.fft = new Radix2FFT(n);
    this.win = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.win[i] = 0.5 - 0.5 * Math.cos((TWO_PI * i) / (n - 1));
    }
    this.re = new Float64Array(n);
    this.im = new Float64Array(n);
    this.envLog = new Float64Array(n);
    this.gainLog = new Float64Array(n);
    this.hCurr = new Float64Array(this.firLen);
    this.hPrev = new Float64Array(this.firLen);
    this.hTarget = new Float64Array(this.firLen);
    this.hCurr[0] = 1;
    this.hPrev[0] = 1;
    this.hTarget[0] = 1;
    this.histL = new Float32Array(this.firLen);
    this.histR = new Float32Array(this.firLen);
  }

  public reset(): void {
    this.histL.fill(0);
    this.histR.fill(0);
    this.histPos = 0;
    this.hCurr.fill(0);
    this.hPrev.fill(0);
    this.hTarget.fill(0);
    this.hCurr[0] = 1;
    this.hPrev[0] = 1;
    this.hTarget[0] = 1;
    this.morphPos = this.morphLen;
    this.isIdentity = true;
    this.outL = 0;
    this.outR = 0;
  }

  private setIdentity(): void {
    this.hPrev.set(this.hCurr);
    this.hTarget.fill(0);
    this.hTarget[0] = 1;
    this.morphPos = 0;
    this.isIdentity = true;
  }

  /**
   * Updates minimum-phase FIR filter coefficients to preserve/shift vocal formants.
   * frame: latest analysis window (raw mono vocal BEFORE shifting)
   */
  public updateEnvelope(
    frame: Float32Array,
    f0Hz: number,
    pitchRatio: number,
    formantPreserve: boolean,
    formantShiftSemis: number,
    voiced: boolean
  ): void {
    const shiftSemis = Math.abs(Math.log2(Math.max(0.25, pitchRatio))) * 12;
    const effectivePreserve = formantPreserve && voiced && shiftSemis >= 0.12;
    const effectiveShift = Math.abs(formantShiftSemis) >= 0.08;

    if (!effectivePreserve && !effectiveShift) {
      if (!this.isIdentity) this.setIdentity();
      return;
    }

    const n = this.fftSize;
    const re = this.re;
    const im = this.im;
    const frameLen = frame.length;
    const start = Math.max(0, frameLen - n);
    let energy = 0;
    for (let i = 0; i < n; i++) {
      const s = start + i < frameLen ? frame[start + i] : 0;
      const w = s * this.win[i];
      re[i] = w;
      im[i] = 0;
      energy += w * w;
    }
    if (energy < 1e-6) {
      if (!this.isIdentity) this.setIdentity();
      return;
    }

    // 1. Log magnitude spectrum
    this.fft.transform(re, im, false);
    const eps = 1e-7 * (energy / n + 1);
    for (let k = 0; k < n; k++) {
      const magSq = re[k] * re[k] + im[k] * im[k];
      re[k] = 0.5 * Math.log(magSq + eps);
      im[k] = 0;
    }

    // 2. Real cepstrum
    this.fft.transform(re, im, true);

    // 3. Smooth quefrency lifter covering vocal formants F1..F5 while removing pitch harmonics
    const safeF0 = voiced && f0Hz > 60 ? clamp(f0Hz, 65, 900) : 160;
    const quefCutoff = Math.round(clamp(this.sampleRate / (safeF0 * 1.15), 14, n * 0.2));
    const taper = Math.max(4, Math.round(quefCutoff * 0.25));
    for (let q = 0; q < n; q++) {
      const dist = q <= n / 2 ? q : n - q;
      if (dist > quefCutoff) {
        re[q] = 0;
      } else if (dist > quefCutoff - taper) {
        const t = (dist - (quefCutoff - taper)) / taper;
        re[q] *= 0.5 + 0.5 * Math.cos(Math.PI * t);
      }
      im[q] = 0;
    }

    // 4. Smooth log spectral envelope E[k]
    this.fft.transform(re, im, false);
    const envLog = this.envLog;
    for (let k = 0; k < n; k++) envLog[k] = re[k];

    // 5. Log-gain ratio G(f) = E(f / fShift) - E(f / curRatio)
    const curRatio = effectivePreserve ? clamp(pitchRatio, 0.5, 2.0) : 1.0;
    const fShift = Math.pow(2, clamp(formantShiftSemis, -12, 12) / 12);
    const halfN = n >> 1;
    const binHz = this.sampleRate / n;
    const gainLog = this.gainLog;
    const maxGainNp = 1.95; // ~17 dB clamp

    const sampleEnv = (binFloat: number): number => {
      const b = clamp(binFloat, 0, halfN - 1);
      const i0 = Math.floor(b);
      const frac = b - i0;
      return envLog[i0] * (1 - frac) + envLog[Math.min(halfN, i0 + 1)] * frac;
    };

    for (let k = 0; k <= halfN; k++) {
      const freq = k * binHz;
      let g = sampleEnv(k / fShift) - sampleEnv(k / curRatio);
      // Roll off outside core vocal formant band (90 Hz .. 7200 Hz)
      if (freq < 140) g *= clamp((freq - 60) / 80, 0, 1);
      if (freq > 5200) g *= clamp((8200 - freq) / 3000, 0, 1);
      g = clamp(g, -maxGainNp, maxGainNp);
      gainLog[k] = g;
      if (k > 0 && k < halfN) gainLog[n - k] = g;
    }

    // 6. Minimum-phase impulse response from log-gain spectrum
    for (let k = 0; k < n; k++) {
      re[k] = gainLog[k];
      im[k] = 0;
    }
    this.fft.transform(re, im, true); // real cepstrum of filter
    for (let q = 1; q < halfN; q++) {
      re[q] *= 2;
      im[q] = 0;
    }
    im[0] = 0;
    im[halfN] = 0;
    for (let q = halfN + 1; q < n; q++) {
      re[q] = 0;
      im[q] = 0;
    }
    this.fft.transform(re, im, false);
    for (let k = 0; k < n; k++) {
      const mag = Math.exp(clamp(re[k], -maxGainNp, maxGainNp));
      const ph = im[k];
      re[k] = mag * Math.cos(ph);
      im[k] = mag * Math.sin(ph);
    }
    this.fft.transform(re, im, true);

    this.hPrev.set(this.hCurr);
    const L = this.firLen;
    for (let i = 0; i < L; i++) {
      let tap = re[i];
      if (i >= L - 16) {
        const t = (i - (L - 16)) / 15;
        tap *= 0.5 + 0.5 * Math.cos(Math.PI * t);
      }
      this.hTarget[i] = tap;
    }
    this.morphPos = 0;
    this.isIdentity = false;
  }

  public processSample(inL: number, inR: number): void {
    const p = this.histPos;
    const L = this.firLen;
    this.histL[p] = inL;
    this.histR[p] = inR;

    if (this.isIdentity && this.morphPos >= this.morphLen) {
      this.outL = inL;
      this.outR = inR;
      this.histPos = p + 1 >= L ? 0 : p + 1;
      return;
    }

    if (this.morphPos < this.morphLen) {
      const alpha = this.morphPos / this.morphLen;
      const invA = 1 - alpha;
      for (let i = 0; i < L; i++) {
        this.hCurr[i] = this.hPrev[i] * invA + this.hTarget[i] * alpha;
      }
      this.morphPos++;
    } else if (this.morphPos === this.morphLen) {
      this.hCurr.set(this.hTarget);
      this.morphPos++;
    }

    let accL = 0;
    let accR = 0;
    let idx = p;
    const hc = this.hCurr;
    const hl = this.histL;
    const hr = this.histR;
    for (let i = 0; i < L; i++) {
      const c = hc[i];
      accL += hl[idx] * c;
      accR += hr[idx] * c;
      idx--;
      if (idx < 0) idx = L - 1;
    }

    this.outL = accL;
    this.outR = accR;
    this.histPos = p + 1 >= L ? 0 : p + 1;
  }
}

/**
 * Real-time Sibilant, Breath & Unvoiced Consonant Separator.
 * Tracks high-frequency energy ratio (>2.8 kHz) via a single 2nd-order Butterworth HPF
 * and smoothly routes unvoiced bursts ('s', 'sh', 'f', 't', 'k', breath) to the
 * latency-matched unshifted dry signal so consonants stay crystal clear.
 */
export class SibilanceDetector {
  private readonly sampleRate: number;
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private z1 = 0;
  private z2 = 0;
  private hfEnv = 0;
  private totEnv = 0;
  private bypassGain = 0;
  private readonly envAlpha: number;
  private readonly attackAlpha: number;
  private readonly releaseAlpha: number;

  constructor(sampleRate: number) {
    this.sampleRate = Math.max(8000, sampleRate);
    const fc = clamp(2800, 1200, this.sampleRate * 0.35);
    const w0 = (TWO_PI * fc) / this.sampleRate;
    const cosW0 = Math.cos(w0);
    const alpha = Math.sin(w0) * Math.SQRT1_2;
    const invA0 = 1 / (1 + alpha);
    this.b0 = ((1 + cosW0) * 0.5) * invA0;
    this.b1 = -(1 + cosW0) * invA0;
    this.b2 = ((1 + cosW0) * 0.5) * invA0;
    this.a1 = (-2 * cosW0) * invA0;
    this.a2 = (1 - alpha) * invA0;

    this.envAlpha = 1 - Math.exp(-1 / (this.sampleRate * 0.004));
    this.attackAlpha = 1 - Math.exp(-1 / (this.sampleRate * 0.0025));
    this.releaseAlpha = 1 - Math.exp(-1 / (this.sampleRate * 0.015));
  }

  public reset(): void {
    this.z1 = 0;
    this.z2 = 0;
    this.hfEnv = 0;
    this.totEnv = 0;
    this.bypassGain = 0;
  }

  public processSample(mono: number, voiced: boolean, guardStrength: number): number {
    const hp = this.b0 * mono + this.z1;
    this.z1 = this.b1 * mono - this.a1 * hp + this.z2;
    this.z2 = this.b2 * mono - this.a2 * hp;

    this.hfEnv += (hp * hp - this.hfEnv) * this.envAlpha;
    this.totEnv += (mono * mono - this.totEnv) * this.envAlpha;

    const hfRatio = this.totEnv > 1e-8 ? this.hfEnv / this.totEnv : 0;
    const sibilantHit = clamp((hfRatio - 0.28) / 0.22, 0, 1);
    const unvoicedHit = !voiced && this.totEnv > 1e-6 ? 0.85 : 0;
    const rawTarget = Math.max(sibilantHit, unvoicedHit) * clamp(guardStrength, 0, 1);

    const coeff = rawTarget > this.bypassGain ? this.attackAlpha : this.releaseAlpha;
    this.bypassGain += (rawTarget - this.bypassGain) * coeff;
    return this.bypassGain;
  }

  public getCurrentBypass(): number {
    return this.bypassGain;
  }
}

/**
 * Two-Pass Global Viterbi (Forward-Backward DP) solver over per-frame pYIN candidates.
 * Finds the globally optimal F0 contour across an entire vocal clip, eliminating
 * octave errors, sub-harmonic slips, and hesitant transitions on melismas.
 */
export function solveGlobalViterbi(
  frames: FrameCandidatesResult[],
  gateDb: number,
  referenceHz = 440
): GraphContourFrame[] & { hopSec?: number } {
  const T = frames.length;
  if (T === 0) return [];

  const maxStates = 11; // state 0 = UNVOICED, states 1..10 = candidates[0..9]
  const dp = new Float64Array(T * maxStates);
  const back = new Int8Array(T * maxStates);
  dp.fill(-1e12);
  back.fill(0);

  const stateFreqMidi = (t: number, s: number): number => {
    const rawMidi = frames[t].candidates[s - 1].midi;
    if (referenceHz === 440) return rawMidi;
    return rawMidi + 12 * Math.log2(440 / referenceHz);
  };

  // Initialization
  {
    const f0 = frames[0];
    const aboveGate = f0.rmsDb >= gateDb;
    dp[0] = aboveGate ? 0.65 : 2.5;
    if (aboveGate) {
      const kCount = Math.min(10, f0.candidates.length);
      for (let k = 0; k < kCount; k++) {
        dp[1 + k] = f0.candidates[k].score;
      }
    }
  }

  const pStayUnvoiced = -0.05;
  const pSwitchUV = -0.85;
  const pSwitchVU = -0.75;

  for (let t = 1; t < T; t++) {
    const cur = frames[t];
    const prev = frames[t - 1];
    const aboveGate = cur.rmsDb >= gateDb;
    const prevK = Math.min(10, prev.candidates.length);
    const curK = aboveGate ? Math.min(10, cur.candidates.length) : 0;
    const baseCur = t * maxStates;
    const basePrev = (t - 1) * maxStates;

    // Best transition into UNVOICED (state 0)
    let bestU = dp[basePrev] + pStayUnvoiced;
    let bestUBack = 0;
    for (let pk = 0; pk < prevK; pk++) {
      const score = dp[basePrev + 1 + pk] + pSwitchVU;
      if (score > bestU) {
        bestU = score;
        bestUBack = 1 + pk;
      }
    }
    const unvoicedEmit = aboveGate ? 0.68 : 2.6;
    dp[baseCur] = bestU + unvoicedEmit;
    back[baseCur] = bestUBack;

    // Best transition into each voiced candidate
    for (let ck = 0; ck < curK; ck++) {
      const cMidi = cur.candidates[ck].midi;
      let bestV = dp[basePrev] + pSwitchUV;
      let bestVBack = 0;
      for (let pk = 0; pk < prevK; pk++) {
        const pMidi = prev.candidates[pk].midi;
        const delta = Math.abs(cMidi - pMidi);
        let trans = -0.095 * Math.min(delta, 24);
        if (Math.abs(delta - 12) < 1.1 || Math.abs(delta - 24) < 1.4) {
          trans -= 0.72;
        }
        const score = dp[basePrev + 1 + pk] + trans;
        if (score > bestV) {
          bestV = score;
          bestVBack = 1 + pk;
        }
      }
      dp[baseCur + 1 + ck] = bestV + cur.candidates[ck].score;
      back[baseCur + 1 + ck] = bestVBack;
    }
  }

  // Backtrack globally optimal path
  const path = new Int8Array(T);
  let bestLast = 0;
  let bestLastScore = dp[(T - 1) * maxStates];
  for (let s = 1; s < maxStates; s++) {
    const val = dp[(T - 1) * maxStates + s];
    if (val > bestLastScore) {
      bestLastScore = val;
      bestLast = s;
    }
  }
  path[T - 1] = bestLast;
  for (let t = T - 2; t >= 0; t--) {
    path[t] = back[(t + 1) * maxStates + path[t + 1]];
  }

  // Convert to contour with light 3-frame median smoothing on voiced runs
  const out: GraphContourFrame[] = new Array(T);
  for (let t = 0; t < T; t++) {
    const s = path[t];
    const f = frames[t];
    if (s > 0 && s - 1 < f.candidates.length) {
      const cand = f.candidates[s - 1];
      out[t] = {
        timeSec: t, // caller multiplies by hopSec
        rawMidi: stateFreqMidi(t, s),
        voiced: true,
        confidence: clamp(1 - cand.cmndf * 0.85, 0, 1),
        rmsDb: f.rmsDb,
      };
    } else {
      out[t] = {
        timeSec: t,
        rawMidi: null,
        voiced: false,
        confidence: 0,
        rmsDb: f.rmsDb,
      };
    }
  }

  // 3-frame median filter on continuous voiced stretches
  const smoothed = out.map((pt) => pt.rawMidi);
  for (let t = 1; t < T - 1; t++) {
    const a = out[t - 1].rawMidi;
    const b = out[t].rawMidi;
    const c = out[t + 1].rawMidi;
    if (a !== null && b !== null && c !== null) {
      if (Math.abs(a - c) < 1.8 && Math.abs(b - a) > 1.2 && Math.abs(b - c) > 1.2) {
        smoothed[t] = (a + c) * 0.5;
      } else {
        const arr = [a, b, c].sort((x, y) => x - y);
        smoothed[t] = arr[1];
      }
    }
  }
  for (let t = 0; t < T; t++) out[t].rawMidi = smoothed[t];
  return out;
}

/**
 * Segments a globally decoded Viterbi F0 contour into editable vocal note blobs.
 * Detects pitch transitions (>0.65 st), unvoiced gaps, and amplitude onset re-articulations.
 */
export function segmentNotesFromViterbi(
  contour: GraphContourFrame[],
  hopSec: number,
  minDurationSec = 0.055
): EditableVocalNote[] {
  const notes: EditableVocalNote[] = [];
  const n = contour.length;
  if (n === 0) return notes;

  let inSeg = false;
  let segStart = 0;
  let segMidiSum = 0;
  let segCount = 0;
  let segPeakRms = 0;
  let segMinMidi = 999;
  let segMaxMidi = -999;
  let unvoicedGap = 0;
  let leapStreak = 0;
  let prevRms = 0;

  const commit = (endIdx: number) => {
    if (!inSeg || segCount === 0) {
      inSeg = false;
      return;
    }
    const startSec = segStart * hopSec;
    const endSec = Math.max(startSec + hopSec, (endIdx + 1) * hopSec);
    if (endSec - startSec >= minDurationSec) {
      const avg = segMidiSum / segCount;
      const vibCents = Math.min(200, Math.max(0, (segMaxMidi - segMinMidi) * 50));
      notes.push({
        id: `gn-${notes.length + 1}-${Math.round(startSec * 1000)}`,
        startSec,
        endSec,
        averageMidi: avg,
        nearestMidi: Math.round(avg),
        peakRms: segPeakRms,
        vibratoDepthCents: vibCents,
        pitchOffsetSemis: 0,
        targetMidiOverride: null,
        vibratoScale: 100,
        gainDb: 0,
        transitionMs: 28,
        formantOffsetSemis: 0,
      });
    }
    inSeg = false;
    segCount = 0;
    segMidiSum = 0;
    segPeakRms = 0;
    segMinMidi = 999;
    segMaxMidi = -999;
    leapStreak = 0;
  };

  for (let i = 0; i < n; i++) {
    const f = contour[i];
    const rmsLin = Math.pow(10, f.rmsDb / 20);
    const onsetDip = inSeg && segCount >= 4 && prevRms < segPeakRms * 0.35 && rmsLin > prevRms * 2.1 && f.voiced;

    if (!f.voiced || f.rawMidi === null) {
      if (inSeg) {
        unvoicedGap++;
        if (unvoicedGap > 2) commit(i - unvoicedGap);
      }
      prevRms = rmsLin;
      continue;
    }

    unvoicedGap = 0;
    if (!inSeg) {
      inSeg = true;
      segStart = i;
      segMidiSum = f.rawMidi;
      segCount = 1;
      segPeakRms = rmsLin;
      segMinMidi = f.rawMidi;
      segMaxMidi = f.rawMidi;
      leapStreak = 0;
    } else {
      const avg = segMidiSum / segCount;
      const diff = Math.abs(f.rawMidi - avg);
      if (onsetDip || diff > 1.15) {
        commit(i - 1);
        inSeg = true;
        segStart = i;
        segMidiSum = f.rawMidi;
        segCount = 1;
        segPeakRms = rmsLin;
        segMinMidi = f.rawMidi;
        segMaxMidi = f.rawMidi;
      } else if (diff > 0.65) {
        leapStreak++;
        if (leapStreak >= 2) {
          commit(i - leapStreak);
          inSeg = true;
          segStart = Math.max(0, i - leapStreak + 1);
          segMidiSum = f.rawMidi;
          segCount = 1;
          segPeakRms = rmsLin;
          segMinMidi = f.rawMidi;
          segMaxMidi = f.rawMidi;
        }
      } else {
        leapStreak = 0;
        segMidiSum += f.rawMidi;
        segCount++;
        segPeakRms = Math.max(segPeakRms, rmsLin);
        segMinMidi = Math.min(segMinMidi, f.rawMidi);
        segMaxMidi = Math.max(segMaxMidi, f.rawMidi);
      }
    }
    prevRms = rmsLin;
  }

  commit(n - 1);
  return notes;
}

/**
 * Computes a diatonically snapped harmony note given a lead MIDI note, active 12-bit scale mask,
 * and scale-degree offset (e.g., +2 = upper 3rd, -2 = lower 3rd, +4 = upper 5th, +7 = octave up).
 */
export function computeDiatonicHarmonyMidi(
  leadMidi: number,
  bitmask: number,
  degreeOffset: number
): number {
  const mask = bitmask & 0x0fff;
  if (degreeOffset === 0) return leadMidi;
  if (Math.abs(degreeOffset) === 7 && (mask === 0 || mask === 0x0fff)) {
    return leadMidi + (degreeOffset > 0 ? 12 : -12);
  }
  const effectiveMask = mask === 0 || mask === 0x0fff ? 0x0ab5 : mask; // fallback major intervals if chromatic
  if (mask === 0x0fff) {
    // Chromatic scale: map degrees cleanly to standard musical intervals
    if (degreeOffset === 2) return leadMidi + 4;
    if (degreeOffset === -2) return leadMidi - 3;
    if (degreeOffset === 4) return leadMidi + 7;
    if (degreeOffset === -4) return leadMidi - 5;
    if (degreeOffset === 7) return leadMidi + 12;
    if (degreeOffset === -7) return leadMidi - 12;
  }
  // If octave jump requested, preserve exact octave
  if (degreeOffset === 7) return leadMidi + 12;
  if (degreeOffset === -7) return leadMidi - 12;

  const dir = degreeOffset > 0 ? 1 : -1;
  let stepsRemaining = Math.abs(degreeOffset);
  let cur = Math.round(leadMidi);
  let guard = 0;
  while (stepsRemaining > 0 && guard < 36) {
    cur += dir;
    guard++;
    const pc = ((cur % 12) + 12) % 12;
    if ((effectiveMask & (1 << pc)) !== 0) {
      stepsRemaining--;
    }
  }
  return cur;
}
