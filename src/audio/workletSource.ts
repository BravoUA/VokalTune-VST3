/**
 * Self-contained pure-JavaScript AudioWorklet source loaded via Blob URL.
 * Runs the full elite DSP chain strictly on the audio rendering thread:
 * - FFT-accelerated Streaming pYIN + McLeod NSDF pitch detection
 * - Real-time Sibilant / Breath / Unvoiced Consonant dry bypass separator
 * - Pitch-Synchronous PSOLA/WSOLA-hybrid shifter (Low-Latency & HQ GCI-guided Lookahead)
 * - Unconditionally stable Cepstral Spectral Envelope Formant Filter (65-tap min-phase FIR)
 * - 4-voice Diatonic Harmony Engine with stereo panning, micro-delay & humanize detune
 * - Live MIDI Target Pitch override
 */
export const WORKLET_CODE = `
const TWO_PI = Math.PI * 2;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function getRangeBounds(inputType) {
  if (inputType === 'low_male') return [68, 440];
  if (inputType === 'soprano') return [155, 1100];
  return [92, 740];
}

function snapMidiToBitmask(midiFloat, bitmask) {
  const mask = bitmask & 0x0fff;
  if (mask === 0 || mask === 0x0fff) return Math.round(midiFloat);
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

function computeDiatonicHarmonyMidi(leadMidi, bitmask, degreeOffset) {
  const mask = bitmask & 0x0fff;
  if (degreeOffset === 0) return leadMidi;
  if (degreeOffset === 7) return leadMidi + 12;
  if (degreeOffset === -7) return leadMidi - 12;
  if (mask === 0 || mask === 0x0fff) {
    if (degreeOffset === 2) return leadMidi + 4;
    if (degreeOffset === -2) return leadMidi - 3;
    if (degreeOffset === 4) return leadMidi + 7;
    if (degreeOffset === -4) return leadMidi - 5;
    return leadMidi + degreeOffset;
  }
  const dir = degreeOffset > 0 ? 1 : -1;
  let steps = Math.abs(degreeOffset);
  let cur = Math.round(leadMidi);
  let guard = 0;
  while (steps > 0 && guard < 36) {
    cur += dir;
    guard++;
    const pc = ((cur % 12) + 12) % 12;
    if ((mask & (1 << pc)) !== 0) steps--;
  }
  return cur;
}

function medianOf(arr, count, scratch) {
  if (count <= 0) return 0;
  if (count === 1) return arr[0];
  for (let i = 0; i < count; i++) scratch[i] = arr[i];
  for (let i = 1; i < count; i++) {
    const v = scratch[i];
    let j = i - 1;
    while (j >= 0 && scratch[j] > v) {
      scratch[j + 1] = scratch[j];
      j--;
    }
    scratch[j + 1] = v;
  }
  return scratch[count >> 1];
}

class Radix2FFT {
  constructor(size) {
    let n = 1;
    let bits = 0;
    while (n < size) { n <<= 1; bits++; }
    this.size = n;
    this.bitRev = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      let rev = 0; let x = i;
      for (let b = 0; b < bits; b++) { rev = (rev << 1) | (x & 1); x >>= 1; }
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

  transform(re, im, inverse) {
    const n = this.size;
    const bitRev = this.bitRev;
    for (let i = 0; i < n; i++) {
      const j = bitRev[i];
      if (j > i) {
        const tr = re[i]; re[i] = re[j]; re[j] = tr;
        const ti = im[i]; im[i] = im[j]; im[j] = ti;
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
      for (let i = 0; i < n; i++) { re[i] *= invN; im[i] *= invN; }
    }
  }
}

class BiquadBandPass {
  constructor(sr) {
    this.sr = Math.max(8000, sr);
    this.lastHp = -1;
    this.lastLp = -1;
    this.hb0 = 1; this.hb1 = 0; this.hb2 = 0; this.ha1 = 0; this.ha2 = 0;
    this.lb0 = 1; this.lb1 = 0; this.lb2 = 0; this.la1 = 0; this.la2 = 0;
    this.hz1 = 0; this.hz2 = 0; this.lz1 = 0; this.lz2 = 0;
    this.configure(92, 740);
  }

  configure(minHz, maxHz) {
    const hpHz = clamp(minHz * 0.72, 32, this.sr * 0.15);
    const lpHz = clamp(Math.min(maxHz * 2.4, 2500), hpHz * 2.5, this.sr * 0.42);
    if (Math.abs(hpHz - this.lastHp) < 0.25 && Math.abs(lpHz - this.lastLp) < 0.25) return;
    this.lastHp = hpHz; this.lastLp = lpHz;
    const invSqrt2 = Math.SQRT1_2;

    const wh = (TWO_PI * hpHz) / this.sr;
    const ch = Math.cos(wh); const ah = Math.sin(wh) * invSqrt2; const ia0h = 1 / (1 + ah);
    this.hb0 = (1 + ch) * 0.5 * ia0h; this.hb1 = -(1 + ch) * ia0h; this.hb2 = (1 + ch) * 0.5 * ia0h;
    this.ha1 = -2 * ch * ia0h; this.ha2 = (1 - ah) * ia0h;

    const wl = (TWO_PI * lpHz) / this.sr;
    const cl = Math.cos(wl); const al = Math.sin(wl) * invSqrt2; const ia0l = 1 / (1 + al);
    this.lb0 = (1 - cl) * 0.5 * ia0l; this.lb1 = (1 - cl) * ia0l; this.lb2 = (1 - cl) * 0.5 * ia0l;
    this.la1 = -2 * cl * ia0l; this.la2 = (1 - al) * ia0l;
  }

  reset() { this.hz1 = 0; this.hz2 = 0; this.lz1 = 0; this.lz2 = 0; }

  processSample(x) {
    const hp = this.hb0 * x + this.hz1;
    this.hz1 = this.hb1 * x - this.ha1 * hp + this.hz2;
    this.hz2 = this.hb2 * x - this.ha2 * hp;
    const lp = this.lb0 * hp + this.lz1;
    this.lz1 = this.lb1 * hp - this.la1 * lp + this.lz2;
    this.lz2 = this.lb2 * hp - this.la2 * lp;
    return lp;
  }
}

class SibilanceDetector {
  constructor(sr) {
    this.sr = Math.max(8000, sr);
    const fc = clamp(2800, 1200, this.sr * 0.35);
    const w0 = (TWO_PI * fc) / this.sr;
    const cosW0 = Math.cos(w0);
    const alpha = Math.sin(w0) * Math.SQRT1_2;
    const invA0 = 1 / (1 + alpha);
    this.b0 = (1 + cosW0) * 0.5 * invA0;
    this.b1 = -(1 + cosW0) * invA0;
    this.b2 = (1 + cosW0) * 0.5 * invA0;
    this.a1 = -2 * cosW0 * invA0;
    this.a2 = (1 - alpha) * invA0;
    this.envAlpha = 1 - Math.exp(-1 / (this.sr * 0.004));
    this.attackAlpha = 1 - Math.exp(-1 / (this.sr * 0.0025));
    this.releaseAlpha = 1 - Math.exp(-1 / (this.sr * 0.015));
    this.reset();
  }

  reset() { this.z1 = 0; this.z2 = 0; this.hfEnv = 0; this.totEnv = 0; this.bypassGain = 0; }

  processSample(mono, voiced, guardStrength) {
    const hp = this.b0 * mono + this.z1;
    this.z1 = this.b1 * mono - this.a1 * hp + this.z2;
    this.z2 = this.b2 * mono - this.a2 * hp;
    this.hfEnv += (hp * hp - this.hfEnv) * this.envAlpha;
    this.totEnv += (mono * mono - this.totEnv) * this.envAlpha;
    const hfRatio = this.totEnv > 1e-8 ? this.hfEnv / this.totEnv : 0;
    const sib = clamp((hfRatio - 0.28) / 0.22, 0, 1);
    const unv = !voiced && this.totEnv > 1e-6 ? 0.85 : 0;
    const target = Math.max(sib, unv) * clamp(guardStrength, 0, 1);
    const c = target > this.bypassGain ? this.attackAlpha : this.releaseAlpha;
    this.bypassGain += (target - this.bypassGain) * c;
    return this.bypassGain;
  }
}

class CepstralFormantFilter {
  constructor(sr, fftSize) {
    this.sr = Math.max(8000, sr);
    let n = 512;
    while (n < fftSize) n <<= 1;
    this.fftSize = n;
    this.firLen = 65;
    this.fft = new Radix2FFT(n);
    this.win = new Float64Array(n);
    for (let i = 0; i < n; i++) this.win[i] = 0.5 - 0.5 * Math.cos((TWO_PI * i) / (n - 1));
    this.re = new Float64Array(n);
    this.im = new Float64Array(n);
    this.envLog = new Float64Array(n);
    this.gainLog = new Float64Array(n);
    this.hCurr = new Float64Array(this.firLen);
    this.hPrev = new Float64Array(this.firLen);
    this.hTarget = new Float64Array(this.firLen);
    this.histL = new Float32Array(this.firLen);
    this.histR = new Float32Array(this.firLen);
    this.morphLen = 128;
    this.reset();
  }

  reset() {
    this.histL.fill(0); this.histR.fill(0); this.histPos = 0;
    this.hCurr.fill(0); this.hPrev.fill(0); this.hTarget.fill(0);
    this.hCurr[0] = 1; this.hPrev[0] = 1; this.hTarget[0] = 1;
    this.morphPos = this.morphLen; this.isIdentity = true;
    this.outL = 0; this.outR = 0;
  }

  setIdentity() {
    this.hPrev.set(this.hCurr);
    this.hTarget.fill(0); this.hTarget[0] = 1;
    this.morphPos = 0; this.isIdentity = true;
  }

  updateEnvelope(frame, f0Hz, pitchRatio, formantPreserve, formantShiftSemis, voiced) {
    const shiftSemis = Math.abs(Math.log2(Math.max(0.25, pitchRatio))) * 12;
    const effPreserve = formantPreserve && voiced && shiftSemis >= 0.12;
    const effShift = Math.abs(formantShiftSemis) >= 0.08;
    if (!effPreserve && !effShift) {
      if (!this.isIdentity) this.setIdentity();
      return;
    }

    const n = this.fftSize;
    const re = this.re; const im = this.im;
    const fLen = frame.length;
    const start = Math.max(0, fLen - n);
    let energy = 0;
    for (let i = 0; i < n; i++) {
      const s = start + i < fLen ? frame[start + i] : 0;
      const w = s * this.win[i];
      re[i] = w; im[i] = 0; energy += w * w;
    }
    if (energy < 1e-6) {
      if (!this.isIdentity) this.setIdentity();
      return;
    }

    this.fft.transform(re, im, false);
    const eps = 1e-7 * (energy / n + 1);
    for (let k = 0; k < n; k++) {
      re[k] = 0.5 * Math.log(re[k] * re[k] + im[k] * im[k] + eps);
      im[k] = 0;
    }
    this.fft.transform(re, im, true);

    const safeF0 = voiced && f0Hz > 60 ? clamp(f0Hz, 65, 900) : 160;
    const quefCutoff = Math.round(clamp(this.sr / (safeF0 * 1.15), 14, n * 0.2));
    const taper = Math.max(4, Math.round(quefCutoff * 0.25));
    for (let q = 0; q < n; q++) {
      const dist = q <= n / 2 ? q : n - q;
      if (dist > quefCutoff) re[q] = 0;
      else if (dist > quefCutoff - taper) re[q] *= 0.5 + 0.5 * Math.cos(Math.PI * ((dist - (quefCutoff - taper)) / taper));
      im[q] = 0;
    }
    this.fft.transform(re, im, false);
    const envLog = this.envLog;
    for (let k = 0; k < n; k++) envLog[k] = re[k];

    const curRatio = effPreserve ? clamp(pitchRatio, 0.5, 2.0) : 1.0;
    const fShift = Math.pow(2, clamp(formantShiftSemis, -12, 12) / 12);
    const halfN = n >> 1;
    const binHz = this.sr / n;
    const gainLog = this.gainLog;
    const maxNp = 1.95;

    for (let k = 0; k <= halfN; k++) {
      const freq = k * binHz;
      const b1 = clamp(k / fShift, 0, halfN - 1);
      const i1 = Math.floor(b1); const fr1 = b1 - i1;
      const e1 = envLog[i1] * (1 - fr1) + envLog[i1 + 1] * fr1;

      const b2 = clamp(k / curRatio, 0, halfN - 1);
      const i2 = Math.floor(b2); const fr2 = b2 - i2;
      const e2 = envLog[i2] * (1 - fr2) + envLog[i2 + 1] * fr2;

      let g = e1 - e2;
      if (freq < 140) g *= clamp((freq - 60) / 80, 0, 1);
      if (freq > 5200) g *= clamp((8200 - freq) / 3000, 0, 1);
      g = clamp(g, -maxNp, maxNp);
      gainLog[k] = g;
      if (k > 0 && k < halfN) gainLog[n - k] = g;
    }

    for (let k = 0; k < n; k++) { re[k] = gainLog[k]; im[k] = 0; }
    this.fft.transform(re, im, true);
    for (let q = 1; q < halfN; q++) { re[q] *= 2; im[q] = 0; }
    im[0] = 0; im[halfN] = 0;
    for (let q = halfN + 1; q < n; q++) { re[q] = 0; im[q] = 0; }
    this.fft.transform(re, im, false);
    for (let k = 0; k < n; k++) {
      const mag = Math.exp(clamp(re[k], -maxNp, maxNp));
      const ph = im[k];
      re[k] = mag * Math.cos(ph); im[k] = mag * Math.sin(ph);
    }
    this.fft.transform(re, im, true);

    this.hPrev.set(this.hCurr);
    const L = this.firLen;
    for (let i = 0; i < L; i++) {
      let tap = re[i];
      if (i >= L - 16) tap *= 0.5 + 0.5 * Math.cos(Math.PI * ((i - (L - 16)) / 15));
      this.hTarget[i] = tap;
    }
    this.morphPos = 0; this.isIdentity = false;
  }

  processSample(inL, inR) {
    const p = this.histPos;
    const L = this.firLen;
    this.histL[p] = inL; this.histR[p] = inR;
    if (this.isIdentity && this.morphPos >= this.morphLen) {
      this.outL = inL; this.outR = inR;
      this.histPos = p + 1 >= L ? 0 : p + 1;
      return;
    }
    if (this.morphPos < this.morphLen) {
      const a = this.morphPos / this.morphLen; const ia = 1 - a;
      for (let i = 0; i < L; i++) this.hCurr[i] = this.hPrev[i] * ia + this.hTarget[i] * a;
      this.morphPos++;
    } else if (this.morphPos === this.morphLen) {
      this.hCurr.set(this.hTarget); this.morphPos++;
    }
    let accL = 0; let accR = 0; let idx = p;
    const hc = this.hCurr; const hl = this.histL; const hr = this.histR;
    for (let i = 0; i < L; i++) {
      const c = hc[i];
      accL += hl[idx] * c; accR += hr[idx] * c;
      idx--; if (idx < 0) idx = L - 1;
    }
    this.outL = accL; this.outR = accR;
    this.histPos = p + 1 >= L ? 0 : p + 1;
  }
}

class StreamingPYinDetector {
  constructor(sr, winSize) {
    this.sr = Math.max(8000, sr);
    this.winSize = winSize;
    this.halfWin = winSize >> 1;
    this.fft = new Radix2FFT(winSize);
    this.aRe = new Float64Array(winSize); this.aIm = new Float64Array(winSize);
    this.bRe = new Float64Array(winSize); this.bIm = new Float64Array(winSize);
    this.bp = new Float64Array(winSize);
    this.prefSq = new Float64Array(winSize + 1);
    this.diff = new Float64Array(this.halfWin + 1);
    this.cmndf = new Float64Array(this.halfWin + 1);
    this.nsdf = new Float64Array(this.halfWin + 1);
    this.cTauRef = new Float64Array(12); this.cMidi = new Float64Array(12);
    this.cCmndf = new Float64Array(12); this.cScore = new Float64Array(12);
    this.medianBuf = new Float64Array(5); this.medianScratch = new Float64Array(5);
    this.out = { voiced: false, freqHz: 0, periodSamples: 0, confidence: 0, rmsDb: -96 };
    this.reset();
  }

  reset() {
    this.lastVoicedMidi = 0; this.lastRms = 0; this.unvoicedFrames = 999;
    this.octaveJumpStreak = 0; this.pendingOctaveMidi = 0;
    this.medianCount = 0; this.medianIdx = 0;
  }

  recordUnvoiced(rmsDb) {
    this.unvoicedFrames++;
    if (this.unvoicedFrames > 6) {
      this.medianCount = 0; this.medianIdx = 0; this.octaveJumpStreak = 0;
    }
    this.out.voiced = false; this.out.freqHz = 0; this.out.periodSamples = 0;
    this.out.confidence = 0; this.out.rmsDb = rmsDb;
    return this.out;
  }

  estimate(rawWin, bpWin, minHz, maxHz) {
    const n = this.winSize; const w = this.halfWin;
    let rawSum = 0; let rawSumSq = 0; let bpEnergy = 0; let firstHalfEnergy = 0;
    const bp = this.bp;
    for (let i = 0; i < n; i++) {
      const r = rawWin[i]; const b = bpWin[i];
      rawSum += r; rawSumSq += r * r; bp[i] = b; bpEnergy += b * b;
      if (i < w) firstHalfEnergy += b * b;
    }
    const rawMean = rawSum / n;
    const rawEnergy = Math.max(0, rawSumSq - rawSum * rawMean);
    const rawRms = Math.sqrt(rawEnergy / n);
    const rmsDb = rawRms > 1e-6 ? 20 * Math.log10(rawRms) : -96;
    if (rawRms < 0.001) return this.recordUnvoiced(rmsDb);
    const secondHalfEnergy = bpEnergy - firstHalfEnergy;
    if (bpEnergy < rawEnergy * 0.12 || firstHalfEnergy < bpEnergy * 0.08 || secondHalfEnergy < bpEnergy * 0.08) {
      return this.recordUnvoiced(rmsDb);
    }

    const tauMin = Math.max(4, Math.floor(this.sr / Math.max(40, maxHz)));
    const tauMax = Math.min(w - 2, Math.ceil(this.sr / Math.max(30, minHz)));
    if (tauMin >= tauMax) return this.recordUnvoiced(rmsDb);

    const aRe = this.aRe; const aIm = this.aIm; const bRe = this.bRe; const bIm = this.bIm;
    const prefSq = this.prefSq; prefSq[0] = 0;
    for (let i = 0; i < w; i++) {
      const v = bp[i]; aRe[i] = v; aIm[i] = 0; bRe[i] = v; bIm[i] = 0;
      prefSq[i + 1] = prefSq[i] + v * v;
    }
    for (let i = w; i < n; i++) {
      const v = bp[i]; aRe[i] = 0; aIm[i] = 0; bRe[i] = v; bIm[i] = 0;
      prefSq[i + 1] = prefSq[i] + v * v;
    }
    this.fft.transform(aRe, aIm, false); this.fft.transform(bRe, bIm, false);
    for (let k = 0; k < n; k++) {
      const ar = aRe[k]; const ai = aIm[k]; const br = bRe[k]; const bi = bIm[k];
      aRe[k] = ar * br + ai * bi; aIm[k] = ar * bi - ai * br;
    }
    this.fft.transform(aRe, aIm, true);

    const diff = this.diff; const cmndf = this.cmndf; const nsdf = this.nsdf;
    const e0 = prefSq[w]; diff[0] = 0; cmndf[0] = 1; nsdf[0] = 1;
    let runningSum = 0;
    for (let tau = 1; tau <= tauMax + 1; tau++) {
      const ePair = e0 + (prefSq[tau + w] - prefSq[tau]);
      const d = Math.max(0, ePair - 2 * aRe[tau]);
      diff[tau] = d; runningSum += d;
      cmndf[tau] = runningSum > 1e-18 ? (d * tau) / runningSum : 1;
      nsdf[tau] = ePair > 1e-18 ? 1 - d / ePair : 0;
    }

    let cCount = 0;
    const cTauRef = this.cTauRef; const cMidi = this.cMidi;
    const cCmndf = this.cCmndf; const cScore = this.cScore;
    const invLog2 = 1 / Math.LN2;
    const logTauMin = Math.log(tauMin) * invLog2;

    for (let tau = tauMin; tau <= tauMax; tau++) {
      const c = cmndf[tau];
      if (c >= 0.45 || nsdf[tau] <= 0.42) continue;
      if (c <= cmndf[tau - 1] && c <= cmndf[tau + 1]) {
        let tBest = tau;
        if (tau > 1 && diff[tau - 1] < diff[tBest]) tBest = tau - 1;
        if (tau < tauMax && diff[tau + 1] < diff[tBest]) tBest = tau + 1;
        let tauRef = tBest;
        if (tBest > 1 && tBest <= tauMax) {
          const s0 = diff[tBest - 1]; const s1 = diff[tBest]; const s2 = diff[tBest + 1];
          const denom = 2 * (s0 - 2 * s1 + s2);
          if (Math.abs(denom) > 1e-18) tauRef = tBest + clamp((s0 - s2) / denom, -0.5, 0.5);
        }
        const freq = this.sr / tauRef;
        if (freq < minHz * 0.96 || freq > maxHz * 1.04) continue;
        const midi = 69 + 12 * Math.log(freq / 440) * invLog2;
        const emit = (1 - c) * 2.2 + nsdf[tau] * 0.6 - 0.08 * (Math.log(tauRef) * invLog2 - logTauMin);
        if (cCount < 12) {
          cTauRef[cCount] = tauRef; cMidi[cCount] = midi; cCmndf[cCount] = c; cScore[cCount] = emit; cCount++;
        } else {
          let wIdx = 0;
          for (let j = 1; j < 12; j++) if (cScore[j] < cScore[wIdx]) wIdx = j;
          if (emit > cScore[wIdx]) { cTauRef[wIdx] = tauRef; cMidi[wIdx] = midi; cCmndf[wIdx] = c; cScore[wIdx] = emit; }
        }
      }
    }
    if (cCount === 0) return this.recordUnvoiced(rmsDb);

    for (let i = 0; i < cCount; i++) {
      for (let div = 2; div <= 3; div++) {
        const sub = Math.round(cTauRef[i] / div);
        if (sub >= tauMin && sub <= tauMax) {
          let minSub = cmndf[sub];
          if (sub - 1 >= tauMin && cmndf[sub - 1] < minSub) minSub = cmndf[sub - 1];
          if (sub + 1 <= tauMax && cmndf[sub + 1] < minSub) minSub = cmndf[sub + 1];
          if (minSub < 0.14 && minSub <= cCmndf[i] + 0.035) { cScore[i] -= 0.48; break; }
        }
      }
    }

    const hasPrev = this.lastVoicedMidi > 0 && this.unvoicedFrames <= 6;
    const steadyAmp = hasPrev && rawRms > this.lastRms * 0.55 && rawRms < this.lastRms * 1.8;
    let bestIdx = 0; let bestScore = -Infinity; let topEmitIdx = 0;
    for (let i = 0; i < cCount; i++) {
      if (cScore[i] > cScore[topEmitIdx]) topEmitIdx = i;
      let s = cScore[i];
      if (hasPrev) {
        const delta = Math.abs(cMidi[i] - this.lastVoicedMidi);
        s -= 0.055 * Math.min(delta, 24);
        if ((Math.abs(delta - 12) < 1.2 || Math.abs(delta - 24) < 1.5) && steadyAmp) {
          const samePending = this.octaveJumpStreak >= 2 && Math.abs(cMidi[i] - this.pendingOctaveMidi) < 1.2;
          if (!samePending) s -= 0.85;
        }
      }
      if (s > bestScore) { bestScore = s; bestIdx = i; }
    }
    if (hasPrev) {
      const emitDelta = Math.abs(cMidi[topEmitIdx] - this.lastVoicedMidi);
      if (Math.abs(emitDelta - 12) < 1.2 || Math.abs(emitDelta - 24) < 1.5) {
        if (Math.abs(cMidi[topEmitIdx] - this.pendingOctaveMidi) < 1.2) this.octaveJumpStreak++;
        else { this.pendingOctaveMidi = cMidi[topEmitIdx]; this.octaveJumpStreak = 1; }
      } else this.octaveJumpStreak = 0;
    }

    const confidence = clamp(1 - cCmndf[bestIdx] * 0.85, 0, 1);
    if (confidence < (hasPrev ? 0.56 : 0.62)) return this.recordUnvoiced(rmsDb);

    let outMidi = cMidi[bestIdx];
    if (this.lastVoicedMidi > 0 && Math.abs(outMidi - this.lastVoicedMidi) > 5) {
      this.medianCount = 0; this.medianIdx = 0;
    }
    this.medianBuf[this.medianIdx] = outMidi;
    this.medianIdx = (this.medianIdx + 1) % 5;
    if (this.medianCount < 5) this.medianCount++;
    outMidi = medianOf(this.medianBuf, this.medianCount, this.medianScratch);

    this.lastVoicedMidi = outMidi; this.lastRms = rawRms; this.unvoicedFrames = 0;
    const freqHz = 440 * Math.pow(2, (outMidi - 69) / 12);
    this.out.voiced = true; this.out.freqHz = freqHz;
    this.out.periodSamples = this.sr / freqHz; this.out.confidence = confidence; this.out.rmsDb = rmsDb;
    return this.out;
  }
}

class PitchSyncShifter {
  constructor(sr, highQuality) {
    this.sr = Math.max(8000, sr);
    this.highQuality = !!highQuality;
    this.bufSize = this.sr >= 88200 ? 16384 : 8192;
    this.mask = this.bufSize - 1;
    this.minDelay = 8;
    this.latencySamples = Math.round(this.sr * (this.highQuality ? 0.028 : 0.012));
    this.maxDelay = Math.min(this.bufSize - 64, Math.round(this.sr * (this.highQuality ? 0.075 : 0.06)));
    this.ringL = new Float32Array(this.bufSize);
    this.ringR = new Float32Array(this.bufSize);
    this.ringM = new Float32Array(this.bufSize);
    this.reset();
  }

  setQuality(hq) {
    if (this.highQuality === !!hq) return;
    this.highQuality = !!hq;
    this.latencySamples = Math.round(this.sr * (this.highQuality ? 0.028 : 0.012));
  }

  reset() {
    this.ringL.fill(0); this.ringR.fill(0); this.ringM.fill(0);
    this.writePos = 0;
    this.activeDelay = this.latencySamples;
    this.idleDelay = this.latencySamples;
    this.xfading = false; this.xfadePos = 0; this.xfadeLen = 128;
    this.silenceCount = 0; this.outL = 0; this.outR = 0;
    this.dryL = 0; this.dryR = 0;
  }

  readHermite(ring, delay) {
    const readPos = this.writePos - delay;
    const i1 = Math.floor(readPos);
    const frac = readPos - i1;
    const m = this.mask;
    const y0 = ring[(i1 - 1) & m]; const y1 = ring[i1 & m];
    const y2 = ring[(i1 + 1) & m]; const y3 = ring[(i1 + 2) & m];
    const c0 = y1; const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    return ((c3 * frac + c2) * frac + c1) * frac + c0;
  }

  refineDelayWsola(refDelay, candDelay, period, voiced) {
    if (!voiced || period < 20) return candDelay;
    const isHQ = this.highQuality;
    const searchR = isHQ ? Math.min(48, Math.floor(period * 0.4)) : Math.min(12, Math.floor(period * 0.15));
    if (searchR < 1) return candDelay;
    const ringM = this.ringM; const m = this.mask; const wp = this.writePos;
    const probeCount = isHQ ? 24 : 16;
    const probeStep = Math.max(1, Math.floor(period / (isHQ ? 24 : 32)));
    const refBase = wp - Math.round(refDelay);
    const candBase = wp - Math.round(candDelay);
    const low = this.minDelay + 4; const high = this.maxDelay - 4;
    let bestOffset = 0; let bestScore = -2;
    for (let d = -searchR; d <= searchR; d++) {
      const td = candDelay + d;
      if (td < low || td > high) continue;
      let num = 0; let ea = 0; let eb = 0;
      for (let k = 0; k < probeCount; k++) {
        const lag = k * probeStep;
        const a = ringM[(refBase - lag) & m];
        const b = ringM[(candBase - d - lag) & m];
        num += a * b; ea += a * a; eb += b * b;
      }
      let score = num / (Math.sqrt(ea * eb) + 1e-12);
      if (isHQ) {
        const rp = ringM[refBase & m]; const cp = ringM[(candBase - d) & m];
        score += 0.04 * (rp * cp >= 0 ? 1 : -1) * Math.min(1, Math.abs(rp * cp) * 4);
      }
      if (score > bestScore) { bestScore = score; bestOffset = d; }
    }
    return candDelay + bestOffset;
  }

  startSplice(shiftUp, periodSamples, voiced) {
    const minP = this.sr / 1200; const maxP = this.sr / 55;
    const t0 = voiced && periodSamples >= minP && periodSamples <= maxP ? periodSamples : this.sr * 0.008;
    const xfLen = Math.round(clamp(0.8 * t0, 48, this.sr * 0.012));
    const minSpan = Math.max(1.4 * xfLen, this.sr * 0.008);
    let k = Math.max(1, Math.ceil(minSpan / t0));
    let jump = k * t0;
    const avail = shiftUp ? this.maxDelay - 24 - this.activeDelay : this.activeDelay - (this.minDelay + 24);
    if (jump > avail && avail > 32) {
      k = Math.max(1, Math.floor(avail / t0));
      jump = Math.min(avail, k * t0);
    }
    const rawCand = clamp(shiftUp ? this.activeDelay + jump : this.activeDelay - jump, this.minDelay + 8, this.maxDelay - 8);
    this.idleDelay = this.refineDelayWsola(this.activeDelay, rawCand, t0, voiced);
    this.xfadeLen = xfLen; this.xfadePos = 0; this.xfading = true;
  }

  processSample(inL, inR, pitchRatio, wetMix, periodSamples, voiced) {
    const wp = this.writePos;
    const mono = 0.5 * (inL + inR);
    this.ringL[wp] = inL; this.ringR[wp] = inR; this.ringM[wp] = mono;
    if (Math.abs(mono) < 1e-4) {
      this.silenceCount++;
      if (this.silenceCount === 64 && !this.xfading) this.activeDelay = this.latencySamples;
    } else this.silenceCount = 0;

    const ratio = clamp(pitchRatio, 0.5, 2.0);
    const delayDelta = Math.abs(ratio - 1.0) < 0.0004 ? 0 : 1.0 - ratio;
    if (!this.xfading && delayDelta !== 0) {
      const t0Est = voiced && periodSamples > 20 ? periodSamples : this.sr * 0.008;
      const estXfade = Math.round(clamp(0.8 * t0Est, 48, this.sr * 0.012));
      if (delayDelta < 0) {
        if (this.activeDelay <= this.minDelay + (ratio - 1.0) * estXfade + 16) this.startSplice(true, periodSamples, voiced);
      } else {
        if (this.activeDelay >= this.maxDelay - (1.0 - ratio) * estXfade - 16) this.startSplice(false, periodSamples, voiced);
      }
    }

    let wetL, wetR;
    if (this.xfading) {
      const wIdle = 0.5 - 0.5 * Math.cos(Math.PI * (this.xfadePos / this.xfadeLen));
      const wActive = 1.0 - wIdle;
      const aDel = clamp(this.activeDelay, 4, this.bufSize - 4);
      const iDel = clamp(this.idleDelay, 4, this.bufSize - 4);
      wetL = this.readHermite(this.ringL, aDel) * wActive + this.readHermite(this.ringL, iDel) * wIdle;
      wetR = this.readHermite(this.ringR, aDel) * wActive + this.readHermite(this.ringR, iDel) * wIdle;
      this.xfadePos++;
      if (this.xfadePos >= this.xfadeLen) { this.activeDelay = this.idleDelay; this.xfading = false; }
    } else {
      const aDel = clamp(this.activeDelay, 4, this.bufSize - 4);
      wetL = this.readHermite(this.ringL, aDel);
      wetR = this.readHermite(this.ringR, aDel);
    }

    this.activeDelay += delayDelta;
    if (this.xfading) this.idleDelay += delayDelta;

    const dryIdx = (wp - this.latencySamples) & this.mask;
    this.dryL = this.ringL[dryIdx];
    this.dryR = this.ringR[dryIdx];
    if (wetMix >= 0.999) { this.outL = wetL; this.outR = wetR; }
    else if (wetMix <= 0.001) { this.outL = this.dryL; this.outR = this.dryR; }
    else {
      this.outL = this.dryL * (1 - wetMix) + wetL * wetMix;
      this.outR = this.dryR * (1 - wetMix) + wetR * wetMix;
    }
    this.writePos = (wp + 1) & this.mask;
  }
}

class HarmonyDelayTap {
  constructor(sr) {
    this.sr = sr;
    this.size = 4096;
    this.mask = 4095;
    this.ringL = new Float32Array(this.size);
    this.ringR = new Float32Array(this.size);
    this.wp = 0;
  }
  reset() { this.ringL.fill(0); this.ringR.fill(0); this.wp = 0; }
  process(inL, inR, delayMs) {
    this.ringL[this.wp] = inL;
    this.ringR[this.wp] = inR;
    const d = Math.round(clamp(delayMs * 0.001 * this.sr, 0, this.size - 2));
    const idx = (this.wp - d) & this.mask;
    this.wp = (this.wp + 1) & this.mask;
    return [this.ringL[idx], this.ringR[idx]];
  }
}

class VokalTunePitchProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sr = sampleRate;
    this.winSize = this.sr >= 88200 ? 4096 : 2048;
    this.winMask = this.winSize - 1;
    this.hopSize = this.sr >= 88200 ? 512 : 256;
    this.rawRing = new Float32Array(this.winSize);
    this.bpRing = new Float32Array(this.winSize);
    this.rawWin = new Float32Array(this.winSize);
    this.bpWin = new Float32Array(this.winSize);

    this.bandPass = new BiquadBandPass(this.sr);
    this.detector = new StreamingPYinDetector(this.sr, this.winSize);
    this.sibilance = new SibilanceDetector(this.sr);
    this.shifter = new PitchSyncShifter(this.sr, false);
    this.formantFilter = new CepstralFormantFilter(this.sr, this.sr >= 88200 ? 2048 : 1024);

    // 4-voice diatonic Harmony Engine
    this.harmonyShifters = [
      new PitchSyncShifter(this.sr, false),
      new PitchSyncShifter(this.sr, false),
      new PitchSyncShifter(this.sr, false),
      new PitchSyncShifter(this.sr, false),
    ];
    this.harmonyDelays = [
      new HarmonyDelayTap(this.sr),
      new HarmonyDelayTap(this.sr),
      new HarmonyDelayTap(this.sr),
      new HarmonyDelayTap(this.sr),
    ];
    this.harmonyRatios = [1, 1, 1, 1];
    this.harmonySmoothedRatios = [1, 1, 1, 1];

    this.midiTargetNote = null;

    this.settings = {
      bypass: false,
      correctionEnabled: true,
      correctionPercent: 100,
      inputType: 'alto_tenor',
      noteBitmask: 0x0fff,
      retuneSpeedMs: 18,
      noteTransitionMs: 40,
      toleranceCents: 0,
      toleranceTimeMs: 0,
      humanizePercent: 25,
      flexTunePercent: 30,
      formantPreserve: true,
      formantShiftSemitones: 0,
      inputGateDb: -38,
      dryWetMix: 100,
      vibratoEnabled: true,
      vibratoControlPercent: 0,
      vibratoRateHz: 5.5,
      vibratoOnsetMs: 180,
      transposeSemitones: 0,
      referencePitchHz: 440,
      qualityMode: 'low_latency',
      sibilantGuard: 85,
      midiTargetEnabled: false,
      harmonyEnabled: false,
      harmonyMix: 35,
      harmonyVoices: [],
    };

    this.resetState();

    this.port.onmessage = (e) => {
      const data = e.data;
      if (!data) return;
      if (data.type === 'settings' && data.settings) {
        const s = data.settings;
        this.settings.bypass = !!s.bypass;
        this.settings.correctionEnabled = s.correctionEnabled !== false;
        this.settings.correctionPercent = Number.isFinite(s.correctionPercent) ? s.correctionPercent : 100;
        this.settings.inputType = s.inputType || 'alto_tenor';
        this.settings.noteBitmask = typeof s.noteBitmask === 'number' ? s.noteBitmask : 0x0fff;
        this.settings.retuneSpeedMs = Number.isFinite(s.retuneSpeedMs) ? s.retuneSpeedMs : 18;
        this.settings.noteTransitionMs = Number.isFinite(s.noteTransitionMs) ? s.noteTransitionMs : this.settings.retuneSpeedMs;
        this.settings.toleranceCents = Number.isFinite(s.toleranceCents) ? s.toleranceCents : 0;
        this.settings.toleranceTimeMs = Number.isFinite(s.toleranceTimeMs) ? s.toleranceTimeMs : 0;
        this.settings.humanizePercent = Number.isFinite(s.humanizePercent) ? s.humanizePercent : 25;
        this.settings.flexTunePercent = Number.isFinite(s.flexTunePercent) ? s.flexTunePercent : 30;
        this.settings.formantPreserve = s.formantPreserve !== false;
        this.settings.formantShiftSemitones = Number.isFinite(s.formantShiftSemitones) ? s.formantShiftSemitones : 0;
        this.settings.inputGateDb = Number.isFinite(s.inputGateDb) ? s.inputGateDb : -38;
        this.settings.dryWetMix = Number.isFinite(s.dryWetMix) ? s.dryWetMix : 100;
        this.settings.vibratoEnabled = s.vibratoEnabled !== false;
        this.settings.vibratoControlPercent = Number.isFinite(s.vibratoControlPercent) ? s.vibratoControlPercent : 0;
        this.settings.vibratoRateHz = Number.isFinite(s.vibratoRateHz) ? s.vibratoRateHz : 5.5;
        this.settings.vibratoOnsetMs = Number.isFinite(s.vibratoOnsetMs) ? s.vibratoOnsetMs : 180;
        this.settings.transposeSemitones = Number.isFinite(s.transposeSemitones) ? s.transposeSemitones : 0;
        this.settings.referencePitchHz = Number.isFinite(s.referencePitchHz) ? s.referencePitchHz : 440;
        this.settings.qualityMode = s.qualityMode === 'high_quality' ? 'high_quality' : 'low_latency';
        this.settings.sibilantGuard = Number.isFinite(s.sibilantGuard) ? s.sibilantGuard : 85;
        this.settings.midiTargetEnabled = !!s.midiTargetEnabled;
        this.settings.harmonyEnabled = !!s.harmonyEnabled;
        this.settings.harmonyMix = Number.isFinite(s.harmonyMix) ? s.harmonyMix : 35;
        this.settings.harmonyVoices = Array.isArray(s.harmonyVoices) ? s.harmonyVoices.slice(0, 4) : [];

        const hq = this.settings.qualityMode === 'high_quality';
        this.shifter.setQuality(hq);
        for (let v = 0; v < 4; v++) this.harmonyShifters[v].setQuality(hq);
        const bounds = getRangeBounds(this.settings.inputType);
        this.bandPass.configure(bounds[0], bounds[1]);
      } else if (data.type === 'midiNote') {
        this.midiTargetNote = typeof data.note === 'number' && data.note > 0 ? data.note : null;
      } else if (data.type === 'reset') {
        this.resetState();
      }
    };
  }

  resetState() {
    this.rawRing.fill(0); this.bpRing.fill(0);
    this.anaWrite = 0; this.hopCounter = 0; this.telemetryHop = 0;
    this.bandPass.reset(); this.detector.reset(); this.sibilance.reset();
    this.shifter.reset(); this.formantFilter.reset();
    for (let v = 0; v < 4; v++) {
      this.harmonyShifters[v].reset();
      this.harmonyDelays[v].reset();
      this.harmonyRatios[v] = 1;
      this.harmonySmoothedRatios[v] = 1;
    }
    this.lockedMidi = null; this.candidateMidi = null; this.candidateStreak = 0;
    this.candidateHoldSec = 0; this.transitionTimerSec = 0;
    this.noteHoldSec = 0; this.slowMidi = 0; this.currentShiftSemis = 0;
    this.vibratoPhase = 0; this.hangoverFrames = 0;
    this.lastFreqHz = 0; this.lastPeriodSamples = this.sr / 220; this.lastMidiFloat = 0;
    this.activeVoiced = false; this.activePeriod = this.sr / 220;
    this.targetRatio = 1.0; this.smoothedRatio = 1.0;
    this.targetGate = 0.0; this.smoothedGate = 0.0; this.smoothedWet = 1.0;
    this.lastTelemetry = {
      signalDetected: false, inputLevelDb: -60, detectedFreqHz: 0, detectedMidiFloat: 0,
      targetMidiNote: 0, centError: 0, correctedMidi: 0, confidence: 0, pitchRatio: 1.0,
    };
  }

  runAnalysisHop() {
    const n = this.winSize; const mask = this.winMask; const start = this.anaWrite;
    for (let i = 0; i < n; i++) {
      const idx = (start + i) & mask;
      this.rawWin[i] = this.rawRing[idx];
      this.bpWin[i] = this.bpRing[idx];
    }

    const s = this.settings;
    const bounds = getRangeBounds(s.inputType);
    const est = this.detector.estimate(this.rawWin, this.bpWin, bounds[0], bounds[1]);
    const aboveGate = est.rmsDb >= s.inputGateDb;
    this.targetGate = aboveGate ? 1.0 : 0.0;

    const dtSec = this.hopSize / this.sr;
    const refHz = clamp(s.referencePitchHz, 415, 465);
    const hasVoice = aboveGate && est.voiced && est.freqHz > 20;

    let voiced = false; let detFreq = 0; let detMidi = 0; let tgtMidi = 0; let centErr = 0; let totalShift = 0;

    if (!hasVoice) {
      if (aboveGate && this.lockedMidi !== null && this.hangoverFrames < 2) {
        this.hangoverFrames++;
        voiced = true; detFreq = this.lastFreqHz; detMidi = this.lastMidiFloat;
        tgtMidi = this.lockedMidi; centErr = (detMidi - tgtMidi) * 100;
        totalShift = clamp(this.currentShiftSemis + s.transposeSemitones, -12, 12);
        this.activeVoiced = true; this.activePeriod = this.lastPeriodSamples;
      } else {
        this.lockedMidi = null; this.candidateMidi = null; this.candidateStreak = 0;
        this.candidateHoldSec = 0; this.transitionTimerSec = 0;
        this.noteHoldSec = 0; this.slowMidi = 0; this.hangoverFrames = 0;
        this.currentShiftSemis *= Math.exp(-dtSec / 0.018);
        totalShift = clamp(this.currentShiftSemis, -12, 12);
        this.activeVoiced = false;
      }
    } else {
      this.hangoverFrames = 0;
      detMidi = 69 + 12 * Math.log2(est.freqHz / refHz);
      detFreq = est.freqHz;
      this.lastFreqHz = detFreq; this.lastPeriodSamples = est.periodSamples; this.lastMidiFloat = detMidi;
      this.activeVoiced = true; this.activePeriod = est.periodSamples;

      // Live MIDI Target Pitch overrides scale snapping when enabled & note held
      const qMidi = (s.midiTargetEnabled && this.midiTargetNote !== null)
        ? clamp(this.midiTargetNote, Math.round(detMidi) - 12, Math.round(detMidi) + 12)
        : snapMidiToBitmask(detMidi, s.noteBitmask);

      const tolCents = Math.max(0, s.toleranceCents);
      const tolTimeSec = Math.max(0, s.toleranceTimeMs * 0.001);
      const speedMs = clamp(s.retuneSpeedMs, 0, 800);
      const transMs = clamp(s.noteTransitionMs, 0, 800);

      if (this.lockedMidi === null) {
        this.lockedMidi = qMidi; this.candidateMidi = null; this.candidateStreak = 0;
        this.candidateHoldSec = 0; this.transitionTimerSec = 0;
        this.noteHoldSec = 0; this.slowMidi = detMidi; this.currentShiftSemis *= 0.25;
      } else if (s.midiTargetEnabled && this.midiTargetNote !== null) {
        if (qMidi !== this.lockedMidi) this.transitionTimerSec = Math.max(0, transMs * 0.001);
        this.lockedMidi = qMidi; this.noteHoldSec += dtSec;
      } else if (qMidi !== this.lockedMidi) {
        const distCents = Math.abs(detMidi - this.lockedMidi) * 100;
        if (qMidi === this.candidateMidi) { this.candidateStreak++; this.candidateHoldSec += dtSec; }
        else { this.candidateMidi = qMidi; this.candidateStreak = 1; this.candidateHoldSec = dtSec; }
        const centsPass = tolCents <= 0 || distCents >= tolCents || distCents > 150;
        const timePass = tolTimeSec <= 0 || this.candidateHoldSec >= tolTimeSec;
        if (centsPass && timePass) {
          this.lockedMidi = qMidi; this.candidateMidi = null; this.candidateStreak = 0;
          this.candidateHoldSec = 0; this.noteHoldSec = 0; this.slowMidi = detMidi;
          this.transitionTimerSec = Math.max(0, transMs * 0.001);
        } else this.noteHoldSec += dtSec;
      } else {
        this.candidateMidi = null; this.candidateStreak = 0; this.candidateHoldSec = 0; this.noteHoldSec += dtSec;
      }

      this.slowMidi += (detMidi - this.slowMidi) * (1 - Math.exp(-dtSec / 0.14));
      tgtMidi = this.lockedMidi;
      const diffSemis = tgtMidi - detMidi;
      centErr = -diffSemis * 100;

      const corrEnabled = s.correctionEnabled !== false;
      const corrScale = corrEnabled ? clamp(s.correctionPercent * 0.01, 0, 1) : 0;

      const flex = clamp(s.flexTunePercent * 0.01, 0, 1);
      let strength = corrScale;
      if (flex > 0.005) {
        const nd = clamp(Math.abs(diffSemis) / 0.5, 0, 1);
        strength *= 1 - flex * 0.65 * (nd * nd * (3 - 2 * nd));
      }
      const hum = clamp(s.humanizePercent * 0.01, 0, 1);
      if (hum > 0.005 && this.noteHoldSec > 0.15) {
        strength *= 1 - hum * 0.55 * clamp((this.noteHoldSec - 0.15) / 0.45, 0, 1);
      }

      let targetShift = diffSemis * strength;
      const vibPct = s.vibratoEnabled !== false ? s.vibratoControlPercent : 0;
      let vibOffset = 0;
      if (corrEnabled && vibPct < -0.5) {
        const fullDiff = diffSemis * corrScale;
        targetShift += (fullDiff - targetShift) * clamp(-vibPct * 0.01, 0, 1) * 0.85;
      } else if (corrEnabled && vibPct > 0.5) {
        const addAmt = clamp(vibPct * 0.01, 0, 1);
        const onsetMs = Math.max(0, s.vibratoOnsetMs);
        const onsetGain = onsetMs <= 1 ? clamp(this.noteHoldSec / 0.04, 0, 1) : clamp((this.noteHoldSec * 1000 - onsetMs) / 220, 0, 1);
        this.vibratoPhase += TWO_PI * clamp(s.vibratoRateHz, 3.0, 9.0) * dtSec;
        if (this.vibratoPhase >= TWO_PI) this.vibratoPhase -= TWO_PI;
        vibOffset = Math.sin(this.vibratoPhase) * (addAmt * 0.45) * onsetGain;
      }

      const inTrans = this.transitionTimerSec > 0;
      const activeMs = inTrans ? transMs : speedMs;
      if (inTrans) this.transitionTimerSec = Math.max(0, this.transitionTimerSec - dtSec);

      if (!corrEnabled) {
        this.currentShiftSemis *= Math.exp(-dtSec / 0.012);
      } else if (activeMs <= 0.5 && vibPct >= 0) {
        this.currentShiftSemis = targetShift;
      } else {
        let tauSec = Math.max(0.001, activeMs * 0.001);
        if (vibPct < -0.5 && !inTrans) tauSec = Math.max(0.001, tauSec * (1 - clamp(-vibPct * 0.01, 0, 1) * 0.88));
        this.currentShiftSemis += (targetShift - this.currentShiftSemis) * (1 - Math.exp(-dtSec / tauSec));
      }

      totalShift = clamp(this.currentShiftSemis + vibOffset + s.transposeSemitones, -12, 12);
      voiced = true;
    }

    this.targetRatio = Math.pow(2, totalShift / 12);

    // Compute diatonic harmony ratios from the locked corrected lead note
    if (s.harmonyEnabled && !s.bypass && voiced) {
      const leadRefMidi = tgtMidi + s.transposeSemitones;
      const voices = s.harmonyVoices;
      for (let v = 0; v < 4; v++) {
        const cfg = voices[v];
        if (!cfg || !cfg.enabled) { this.harmonyRatios[v] = 1.0; continue; }
        const hMidi = computeDiatonicHarmonyMidi(leadRefMidi, s.noteBitmask, cfg.degree || 0) + (cfg.detuneCents || 0) * 0.01;
        this.harmonyRatios[v] = Math.pow(2, clamp(hMidi - detMidi, -12, 12) / 12);
      }
    }

    // Update true cepstral spectral envelope formant FIR once per hop
    if (!s.bypass) {
      this.formantFilter.updateEnvelope(
        this.rawWin, detFreq, this.targetRatio,
        s.formantPreserve, s.formantShiftSemitones, voiced
      );
    }

    this.telemetryHop++;
    if (this.telemetryHop >= 4) {
      this.telemetryHop = 0;
      const t = this.lastTelemetry;
      t.signalDetected = voiced;
      t.inputLevelDb = Math.max(-60, est.rmsDb);
      t.detectedFreqHz = voiced ? detFreq : 0;
      t.detectedMidiFloat = voiced ? detMidi : 0;
      t.targetMidiNote = voiced ? tgtMidi : 0;
      t.centError = voiced ? centErr : 0;
      t.correctedMidi = voiced ? (s.bypass ? detMidi : detMidi + totalShift) : 0;
      t.confidence = est.confidence;
      t.pitchRatio = s.bypass ? 1.0 : this.targetRatio;
      this.port.postMessage({ type: 'telemetry', data: t });
    }
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input[0] || !output || !output[0]) return true;

    const inL = input[0]; const inR = input[1] || inL;
    const outL = output[0]; const outR = output[1];
    const len = inL.length;

    const s = this.settings;
    const targetWet = s.bypass ? 0.0 : clamp(s.dryWetMix * 0.01, 0, 1);
    const guardAmt = s.bypass ? 0.0 : clamp(s.sibilantGuard * 0.01, 0, 1);
    const useHarmony = s.harmonyEnabled && !s.bypass && s.harmonyMix > 0.5 && s.harmonyVoices.length > 0;
    const harmMix = clamp(s.harmonyMix * 0.01, 0, 1);

    const ratioCoeff = 1 - Math.exp(-1 / (this.sr * 0.0015));
    const gateAttack = 1 - Math.exp(-1 / (this.sr * 0.004));
    const gateRelease = 1 - Math.exp(-1 / (this.sr * 0.025));
    const wetCoeff = 1 - Math.exp(-1 / (this.sr * 0.003));

    for (let i = 0; i < len; i++) {
      const sL = inL[i]; const sR = inR[i];
      const mono = 0.5 * (sL + sR);

      this.rawRing[this.anaWrite] = mono;
      this.bpRing[this.anaWrite] = this.bandPass.processSample(mono);
      this.anaWrite = (this.anaWrite + 1) & this.winMask;
      this.hopCounter++;
      if (this.hopCounter >= this.hopSize) {
        this.hopCounter = 0;
        this.runAnalysisHop();
      }

      const gCoeff = this.targetGate > this.smoothedGate ? gateAttack : gateRelease;
      this.smoothedGate += (this.targetGate - this.smoothedGate) * gCoeff;
      this.smoothedRatio += (this.targetRatio - this.smoothedRatio) * ratioCoeff;
      this.smoothedWet += (targetWet - this.smoothedWet) * wetCoeff;

      const gatedL = sL * this.smoothedGate;
      const gatedR = sR * this.smoothedGate;
      this.shifter.processSample(gatedL, gatedR, this.smoothedRatio, this.smoothedWet, this.activePeriod, this.activeVoiced);

      // True cepstral formant preservation on the shifted signal
      let leadL = this.shifter.outL;
      let leadR = this.shifter.outR;
      if (!s.bypass) {
        this.formantFilter.processSample(leadL, leadR);
        leadL = this.formantFilter.outL;
        leadR = this.formantFilter.outR;
      }

      // Sibilant / breath / unvoiced dry bypass (phase-aligned!)
      const sibBypass = this.sibilance.processSample(mono, this.activeVoiced, guardAmt);
      if (sibBypass > 0.002 && !s.bypass) {
        const dryL = this.shifter.dryL;
        const dryR = this.shifter.dryR;
        leadL = leadL * (1 - sibBypass) + dryL * sibBypass;
        leadR = leadR * (1 - sibBypass) + dryR * sibBypass;
      }

      // 4-voice diatonic Harmony Engine
      if (useHarmony) {
        let hSumL = 0; let hSumR = 0;
        let activeVoices = 0;
        const voiceMask = 1 - sibBypass * 0.8;
        for (let v = 0; v < 4; v++) {
          const cfg = s.harmonyVoices[v];
          if (!cfg || !cfg.enabled) continue;
          activeVoices++;
          this.harmonySmoothedRatios[v] += (this.harmonyRatios[v] - this.harmonySmoothedRatios[v]) * ratioCoeff;
          const hs = this.harmonyShifters[v];
          hs.processSample(gatedL, gatedR, this.harmonySmoothedRatios[v], 1.0, this.activePeriod, this.activeVoiced);
          const del = this.harmonyDelays[v].process(hs.outL, hs.outR, cfg.delayMs || 12);
          const g = Math.pow(10, clamp(cfg.gainDb || -6, -24, 6) / 20) * voiceMask;
          const pan = clamp(cfg.pan || 0, -1, 1);
          const panAngle = (pan + 1) * 0.25 * Math.PI;
          const vMono = 0.5 * (del[0] + del[1]);
          hSumL += vMono * g * Math.cos(panAngle) * 1.414;
          hSumR += vMono * g * Math.sin(panAngle) * 1.414;
        }
        if (activeVoices > 0) {
          const norm = 1 / Math.sqrt(activeVoices);
          leadL += hSumL * norm * harmMix;
          leadR += hSumR * norm * harmMix;
        }
      }

      outL[i] = leadL;
      if (outR) outR[i] = leadR;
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
        this.offset = 0; this.active = true;
      } else if (e.data && e.data.type === 'stop') {
        if (this.active && this.offset > 0) {
          const tail = this.buffer.slice(0, this.offset);
          this.port.postMessage({ type: 'chunk', samples: tail }, [tail.buffer]);
        }
        this.offset = 0; this.active = false;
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
