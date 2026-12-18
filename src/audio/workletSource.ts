/**
 * Self-contained pure-JavaScript AudioWorklet source loaded via Blob URL.
 * Runs the full FFT-pYIN pitch detector, pitch-correction tracker, and
 * pitch-synchronous stereo shifter strictly on the audio rendering thread
 * (every 256 samples) instead of main-thread requestAnimationFrame.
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
      for (let i = 0; i < n; i++) {
        re[i] *= invN;
        im[i] *= invN;
      }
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
    this.lastHp = hpHz;
    this.lastLp = lpHz;
    const invSqrt2 = Math.SQRT1_2;

    const wh = (TWO_PI * hpHz) / this.sr;
    const ch = Math.cos(wh);
    const ah = Math.sin(wh) * invSqrt2;
    const ia0h = 1 / (1 + ah);
    this.hb0 = (1 + ch) * 0.5 * ia0h;
    this.hb1 = -(1 + ch) * ia0h;
    this.hb2 = (1 + ch) * 0.5 * ia0h;
    this.ha1 = -2 * ch * ia0h;
    this.ha2 = (1 - ah) * ia0h;

    const wl = (TWO_PI * lpHz) / this.sr;
    const cl = Math.cos(wl);
    const al = Math.sin(wl) * invSqrt2;
    const ia0l = 1 / (1 + al);
    this.lb0 = (1 - cl) * 0.5 * ia0l;
    this.lb1 = (1 - cl) * ia0l;
    this.lb2 = (1 - cl) * 0.5 * ia0l;
    this.la1 = -2 * cl * ia0l;
    this.la2 = (1 - al) * ia0l;
  }

  reset() {
    this.hz1 = 0; this.hz2 = 0; this.lz1 = 0; this.lz2 = 0;
  }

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

class StreamingPYinDetector {
  constructor(sr, winSize) {
    this.sr = Math.max(8000, sr);
    this.winSize = winSize;
    this.halfWin = winSize >> 1;
    this.fft = new Radix2FFT(winSize);
    this.aRe = new Float64Array(winSize);
    this.aIm = new Float64Array(winSize);
    this.bRe = new Float64Array(winSize);
    this.bIm = new Float64Array(winSize);
    this.bp = new Float64Array(winSize);
    this.prefSq = new Float64Array(winSize + 1);
    this.diff = new Float64Array(this.halfWin + 1);
    this.cmndf = new Float64Array(this.halfWin + 1);
    this.nsdf = new Float64Array(this.halfWin + 1);

    // Pre-allocated candidate arrays (zero GC churn on audio thread)
    this.maxCand = 12;
    this.cTauRef = new Float64Array(12);
    this.cMidi = new Float64Array(12);
    this.cCmndf = new Float64Array(12);
    this.cScore = new Float64Array(12);

    this.medianBuf = new Float64Array(5);
    this.medianScratch = new Float64Array(5);
    this.out = { voiced: false, freqHz: 0, periodSamples: 0, confidence: 0, rmsDb: -96 };
    this.reset();
  }

  reset() {
    this.lastVoicedMidi = 0;
    this.lastRms = 0;
    this.unvoicedFrames = 999;
    this.octaveJumpStreak = 0;
    this.pendingOctaveMidi = 0;
    this.medianCount = 0;
    this.medianIdx = 0;
  }

  recordUnvoiced(rmsDb) {
    this.unvoicedFrames++;
    if (this.unvoicedFrames > 6) {
      this.medianCount = 0;
      this.medianIdx = 0;
      this.octaveJumpStreak = 0;
    }
    this.out.voiced = false;
    this.out.freqHz = 0;
    this.out.periodSamples = 0;
    this.out.confidence = 0;
    this.out.rmsDb = rmsDb;
    return this.out;
  }

  estimate(rawWin, bpWin, minHz, maxHz) {
    const n = this.winSize;
    const w = this.halfWin;

    let rawSum = 0;
    let rawSumSq = 0;
    let bpEnergy = 0;
    let firstHalfEnergy = 0;
    const bp = this.bp;
    for (let i = 0; i < n; i++) {
      const r = rawWin[i];
      const b = bpWin[i];
      rawSum += r;
      rawSumSq += r * r;
      bp[i] = b;
      bpEnergy += b * b;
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

    const aRe = this.aRe; const aIm = this.aIm;
    const bRe = this.bRe; const bIm = this.bIm;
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
      const ePair = e0 + eTau;
      const d = Math.max(0, ePair - 2 * aRe[tau]);
      diff[tau] = d;
      runningSum += d;
      cmndf[tau] = runningSum > 1e-18 ? (d * tau) / runningSum : 1;
      nsdf[tau] = ePair > 1e-18 ? 1 - d / ePair : 0;
    }

    let cCount = 0;
    const cTauRef = this.cTauRef;
    const cMidi = this.cMidi;
    const cCmndf = this.cCmndf;
    const cScore = this.cScore;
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
          const s0 = diff[tBest - 1];
          const s1 = diff[tBest];
          const s2 = diff[tBest + 1];
          const denom = 2 * (s0 - 2 * s1 + s2);
          if (Math.abs(denom) > 1e-18) {
            tauRef = tBest + clamp((s0 - s2) / denom, -0.5, 0.5);
          }
        }
        const freq = this.sr / tauRef;
        if (freq < minHz * 0.96 || freq > maxHz * 1.04) continue;
        const midi = 69 + 12 * Math.log(freq / 440) * invLog2;
        const emit = (1 - c) * 2.2 + nsdf[tau] * 0.6 - 0.08 * (Math.log(tauRef) * invLog2 - logTauMin);

        if (cCount < 12) {
          cTauRef[cCount] = tauRef; cMidi[cCount] = midi; cCmndf[cCount] = c; cScore[cCount] = emit;
          cCount++;
        } else {
          let wIdx = 0;
          for (let j = 1; j < 12; j++) {
            if (cScore[j] < cScore[wIdx]) wIdx = j;
          }
          if (emit > cScore[wIdx]) {
            cTauRef[wIdx] = tauRef; cMidi[wIdx] = midi; cCmndf[wIdx] = c; cScore[wIdx] = emit;
          }
        }
      }
    }

    if (cCount === 0) return this.recordUnvoiced(rmsDb);

    // Sub-harmonic penalty (2*T, 3*T)
    for (let i = 0; i < cCount; i++) {
      for (let div = 2; div <= 3; div++) {
        const sub = Math.round(cTauRef[i] / div);
        if (sub >= tauMin && sub <= tauMax) {
          let minSub = cmndf[sub];
          if (sub - 1 >= tauMin && cmndf[sub - 1] < minSub) minSub = cmndf[sub - 1];
          if (sub + 1 <= tauMax && cmndf[sub + 1] < minSub) minSub = cmndf[sub + 1];
          if (minSub < 0.14 && minSub <= cCmndf[i] + 0.035) {
            cScore[i] -= 0.48;
            break;
          }
        }
      }
    }

    const hasPrev = this.lastVoicedMidi > 0 && this.unvoicedFrames <= 6;
    const steadyAmp = hasPrev && rawRms > this.lastRms * 0.55 && rawRms < this.lastRms * 1.8;

    let bestIdx = 0;
    let bestScore = -Infinity;
    let topEmitIdx = 0;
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
      if (s > bestScore) {
        bestScore = s;
        bestIdx = i;
      }
    }

    if (hasPrev) {
      const emitDelta = Math.abs(cMidi[topEmitIdx] - this.lastVoicedMidi);
      if (Math.abs(emitDelta - 12) < 1.2 || Math.abs(emitDelta - 24) < 1.5) {
        if (Math.abs(cMidi[topEmitIdx] - this.pendingOctaveMidi) < 1.2) {
          this.octaveJumpStreak++;
        } else {
          this.pendingOctaveMidi = cMidi[topEmitIdx];
          this.octaveJumpStreak = 1;
        }
      } else {
        this.octaveJumpStreak = 0;
      }
    }

    const confidence = clamp(1 - cCmndf[bestIdx] * 0.85, 0, 1);
    if (confidence < (hasPrev ? 0.56 : 0.62)) {
      return this.recordUnvoiced(rmsDb);
    }

    let outMidi = cMidi[bestIdx];
    if (this.lastVoicedMidi > 0 && Math.abs(outMidi - this.lastVoicedMidi) > 5) {
      this.medianCount = 0;
      this.medianIdx = 0;
    }
    this.medianBuf[this.medianIdx] = outMidi;
    this.medianIdx = (this.medianIdx + 1) % 5;
    if (this.medianCount < 5) this.medianCount++;
    outMidi = medianOf(this.medianBuf, this.medianCount, this.medianScratch);

    this.lastVoicedMidi = outMidi;
    this.lastRms = rawRms;
    this.unvoicedFrames = 0;

    const freqHz = 440 * Math.pow(2, (outMidi - 69) / 12);
    this.out.voiced = true;
    this.out.freqHz = freqHz;
    this.out.periodSamples = this.sr / freqHz;
    this.out.confidence = confidence;
    this.out.rmsDb = rmsDb;
    return this.out;
  }
}

class PitchSyncShifter {
  constructor(sr) {
    this.sr = Math.max(8000, sr);
    this.bufSize = this.sr >= 88200 ? 16384 : 8192;
    this.mask = this.bufSize - 1;
    this.minDelay = 8;
    this.latencySamples = Math.round(this.sr * 0.012);
    this.maxDelay = Math.min(this.bufSize - 64, Math.round(this.sr * 0.06));
    this.ringL = new Float32Array(this.bufSize);
    this.ringR = new Float32Array(this.bufSize);
    this.ringM = new Float32Array(this.bufSize);
    this.reset();
  }

  reset() {
    this.ringL.fill(0);
    this.ringR.fill(0);
    this.ringM.fill(0);
    this.writePos = 0;
    this.activeDelay = this.latencySamples;
    this.idleDelay = this.latencySamples;
    this.xfading = false;
    this.xfadePos = 0;
    this.xfadeLen = 128;
    this.silenceCount = 0;
    this.outL = 0;
    this.outR = 0;
  }

  readHermite(ring, delay) {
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

  refineDelayWsola(refDelay, candDelay, period, voiced) {
    if (!voiced || period < 20) return candDelay;
    const searchR = Math.min(12, Math.floor(period * 0.15));
    if (searchR < 1) return candDelay;
    const ringM = this.ringM;
    const m = this.mask;
    const wp = this.writePos;
    const probeStep = Math.max(1, Math.floor(period / 32));
    const refBase = wp - Math.round(refDelay);
    const candBase = wp - Math.round(candDelay);
    const low = this.minDelay + 4;
    const high = this.maxDelay - 4;
    let bestOffset = 0;
    let bestCorr = -2;
    for (let d = -searchR; d <= searchR; d++) {
      const td = candDelay + d;
      if (td < low || td > high) continue;
      let num = 0; let ea = 0; let eb = 0;
      for (let k = 0; k < 16; k++) {
        const lag = k * probeStep;
        const a = ringM[(refBase - lag) & m];
        const b = ringM[(candBase - d - lag) & m];
        num += a * b; ea += a * a; eb += b * b;
      }
      const corr = num / (Math.sqrt(ea * eb) + 1e-12);
      if (corr > bestCorr) { bestCorr = corr; bestOffset = d; }
    }
    return candDelay + bestOffset;
  }

  startSplice(shiftUp, periodSamples, voiced) {
    const minP = this.sr / 1200;
    const maxP = this.sr / 55;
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
    this.xfadeLen = xfLen;
    this.xfadePos = 0;
    this.xfading = true;
  }

  processSample(inL, inR, pitchRatio, wetMix, periodSamples, voiced) {
    const wp = this.writePos;
    const mono = 0.5 * (inL + inR);
    this.ringL[wp] = inL;
    this.ringR[wp] = inR;
    this.ringM[wp] = mono;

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
      const t0Est = voiced && periodSamples > 20 ? periodSamples : this.sr * 0.008;
      const estXfade = Math.round(clamp(0.8 * t0Est, 48, this.sr * 0.012));
      if (delayDelta < 0) {
        if (this.activeDelay <= this.minDelay + (ratio - 1.0) * estXfade + 16) {
          this.startSplice(true, periodSamples, voiced);
        }
      } else {
        if (this.activeDelay >= this.maxDelay - (1.0 - ratio) * estXfade - 16) {
          this.startSplice(false, periodSamples, voiced);
        }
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
    if (this.xfading) this.idleDelay += delayDelta;

    if (wetMix >= 0.999) {
      this.outL = wetL; this.outR = wetR;
    } else if (wetMix <= 0.001) {
      const dryIdx = (wp - this.latencySamples) & this.mask;
      this.outL = this.ringL[dryIdx]; this.outR = this.ringR[dryIdx];
    } else {
      const dryIdx = (wp - this.latencySamples) & this.mask;
      this.outL = this.ringL[dryIdx] * (1 - wetMix) + wetL * wetMix;
      this.outR = this.ringR[dryIdx] * (1 - wetMix) + wetR * wetMix;
    }
    this.writePos = (wp + 1) & this.mask;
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
    this.shifter = new PitchSyncShifter(this.sr);

    this.settings = {
      bypass: false,
      inputType: 'alto_tenor',
      noteBitmask: 0x0fff,
      retuneSpeedMs: 18,
      humanizePercent: 25,
      flexTunePercent: 30,
      inputGateDb: -38,
      dryWetMix: 100,
      vibratoControlPercent: 0,
      vibratoRateHz: 5.5,
      vibratoOnsetMs: 180,
      transposeSemitones: 0,
      referencePitchHz: 440,
    };

    this.resetState();

    this.port.onmessage = (e) => {
      const data = e.data;
      if (!data) return;
      if (data.type === 'settings' && data.settings) {
        const s = data.settings;
        this.settings.bypass = !!s.bypass;
        this.settings.inputType = s.inputType || 'alto_tenor';
        this.settings.noteBitmask = typeof s.noteBitmask === 'number' ? s.noteBitmask : 0x0fff;
        this.settings.retuneSpeedMs = Number.isFinite(s.retuneSpeedMs) ? s.retuneSpeedMs : 18;
        this.settings.humanizePercent = Number.isFinite(s.humanizePercent) ? s.humanizePercent : 25;
        this.settings.flexTunePercent = Number.isFinite(s.flexTunePercent) ? s.flexTunePercent : 30;
        this.settings.inputGateDb = Number.isFinite(s.inputGateDb) ? s.inputGateDb : -38;
        this.settings.dryWetMix = Number.isFinite(s.dryWetMix) ? s.dryWetMix : 100;
        this.settings.vibratoControlPercent = Number.isFinite(s.vibratoControlPercent) ? s.vibratoControlPercent : 0;
        this.settings.vibratoRateHz = Number.isFinite(s.vibratoRateHz) ? s.vibratoRateHz : 5.5;
        this.settings.vibratoOnsetMs = Number.isFinite(s.vibratoOnsetMs) ? s.vibratoOnsetMs : 180;
        this.settings.transposeSemitones = Number.isFinite(s.transposeSemitones) ? s.transposeSemitones : 0;
        this.settings.referencePitchHz = Number.isFinite(s.referencePitchHz) ? s.referencePitchHz : 440;
        const bounds = getRangeBounds(this.settings.inputType);
        this.bandPass.configure(bounds[0], bounds[1]);
      } else if (data.type === 'reset') {
        this.resetState();
      }
    };
  }

  resetState() {
    this.rawRing.fill(0);
    this.bpRing.fill(0);
    this.anaWrite = 0;
    this.hopCounter = 0;
    this.telemetryHop = 0;
    this.bandPass.reset();
    this.detector.reset();
    this.shifter.reset();

    this.lockedMidi = null;
    this.candidateMidi = null;
    this.candidateStreak = 0;
    this.noteHoldSec = 0;
    this.slowMidi = 0;
    this.currentShiftSemis = 0;
    this.vibratoPhase = 0;
    this.hangoverFrames = 0;
    this.lastFreqHz = 0;
    this.lastPeriodSamples = this.sr / 220;
    this.lastMidiFloat = 0;
    this.activeVoiced = false;
    this.activePeriod = this.sr / 220;
    this.targetRatio = 1.0;
    this.smoothedRatio = 1.0;
    this.targetGate = 0.0;
    this.smoothedGate = 0.0;
    this.smoothedWet = 1.0;
    this.lastTelemetry = {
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
  }

  runAnalysisHop() {
    const n = this.winSize;
    const mask = this.winMask;
    const start = this.anaWrite;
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

    let voiced = false;
    let detFreq = 0;
    let detMidi = 0;
    let tgtMidi = 0;
    let centErr = 0;
    let totalShift = 0;

    if (!hasVoice) {
      if (aboveGate && this.lockedMidi !== null && this.hangoverFrames < 2) {
        this.hangoverFrames++;
        voiced = true;
        detFreq = this.lastFreqHz;
        detMidi = this.lastMidiFloat;
        tgtMidi = this.lockedMidi;
        centErr = (detMidi - tgtMidi) * 100;
        totalShift = clamp(this.currentShiftSemis + s.transposeSemitones, -12, 12);
        this.activeVoiced = true;
        this.activePeriod = this.lastPeriodSamples;
      } else {
        this.lockedMidi = null;
        this.candidateMidi = null;
        this.candidateStreak = 0;
        this.noteHoldSec = 0;
        this.slowMidi = 0;
        this.hangoverFrames = 0;
        this.currentShiftSemis *= Math.exp(-dtSec / 0.018);
        totalShift = clamp(this.currentShiftSemis, -12, 12);
        this.activeVoiced = false;
      }
    } else {
      this.hangoverFrames = 0;
      detMidi = 69 + 12 * Math.log2(est.freqHz / refHz);
      detFreq = est.freqHz;
      this.lastFreqHz = detFreq;
      this.lastPeriodSamples = est.periodSamples;
      this.lastMidiFloat = detMidi;
      this.activeVoiced = true;
      this.activePeriod = est.periodSamples;

      const qMidi = snapMidiToBitmask(detMidi, s.noteBitmask);
      if (this.lockedMidi === null) {
        this.lockedMidi = qMidi;
        this.candidateMidi = null;
        this.candidateStreak = 0;
        this.noteHoldSec = 0;
        this.slowMidi = detMidi;
        this.currentShiftSemis *= 0.25;
      } else if (qMidi !== this.lockedMidi) {
        const dist = Math.abs(detMidi - this.lockedMidi);
        if (qMidi === this.candidateMidi) {
          this.candidateStreak++;
        } else {
          this.candidateMidi = qMidi;
          this.candidateStreak = 1;
        }
        if ((dist > 0.62 && this.candidateStreak >= 2) || dist > 1.15) {
          const newDiff = qMidi - detMidi;
          this.lockedMidi = qMidi;
          this.candidateMidi = null;
          this.candidateStreak = 0;
          this.noteHoldSec = 0;
          this.slowMidi = detMidi;
          if (s.retuneSpeedMs > 10 && this.currentShiftSemis * newDiff <= 0) {
            this.currentShiftSemis *= 0.3;
          }
        } else {
          this.noteHoldSec += dtSec;
        }
      } else {
        this.candidateMidi = null;
        this.candidateStreak = 0;
        this.noteHoldSec += dtSec;
      }

      const slowAlpha = 1 - Math.exp(-dtSec / 0.14);
      this.slowMidi += (detMidi - this.slowMidi) * slowAlpha;

      tgtMidi = this.lockedMidi;
      const diffSemis = tgtMidi - detMidi;
      centErr = -diffSemis * 100;

      const flex = clamp(s.flexTunePercent * 0.01, 0, 1);
      let strength = 1;
      if (flex > 0.005) {
        const nd = clamp(Math.abs(diffSemis) / 0.5, 0, 1);
        strength *= 1 - flex * 0.65 * (nd * nd * (3 - 2 * nd));
      }
      const hum = clamp(s.humanizePercent * 0.01, 0, 1);
      if (hum > 0.005 && this.noteHoldSec > 0.15) {
        strength *= 1 - hum * 0.55 * clamp((this.noteHoldSec - 0.15) / 0.45, 0, 1);
      }

      let targetShift = diffSemis * strength;
      const vibPct = s.vibratoControlPercent;
      let vibOffset = 0;
      if (vibPct < -0.5) {
        const supp = clamp(-vibPct * 0.01, 0, 1);
        targetShift += (diffSemis - targetShift) * supp * 0.85;
      } else if (vibPct > 0.5) {
        const addAmt = clamp(vibPct * 0.01, 0, 1);
        const onsetMs = Math.max(0, s.vibratoOnsetMs);
        const onsetGain = onsetMs <= 1
          ? clamp(this.noteHoldSec / 0.04, 0, 1)
          : clamp((this.noteHoldSec * 1000 - onsetMs) / 220, 0, 1);
        const rateHz = clamp(s.vibratoRateHz, 3.0, 9.0);
        this.vibratoPhase += TWO_PI * rateHz * dtSec;
        if (this.vibratoPhase >= TWO_PI) this.vibratoPhase -= TWO_PI;
        vibOffset = Math.sin(this.vibratoPhase) * (addAmt * 0.45) * onsetGain;
      }

      if (s.retuneSpeedMs <= 0.5 && vibPct >= 0) {
        this.currentShiftSemis = targetShift;
      } else {
        let tauSec = Math.max(0.002, s.retuneSpeedMs * 0.001);
        if (vibPct < -0.5) {
          tauSec = Math.max(0.002, tauSec * (1 - clamp(-vibPct * 0.01, 0, 1) * 0.88));
        }
        const alpha = 1 - Math.exp(-dtSec / tauSec);
        this.currentShiftSemis += (targetShift - this.currentShiftSemis) * alpha;
      }

      totalShift = clamp(this.currentShiftSemis + vibOffset + s.transposeSemitones, -12, 12);
      voiced = true;
    }

    this.targetRatio = Math.pow(2, totalShift / 12);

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

    const inL = input[0];
    const inR = input[1] || inL;
    const outL = output[0];
    const outR = output[1];
    const len = inL.length;

    const targetWet = this.settings.bypass ? 0.0 : clamp(this.settings.dryWetMix * 0.01, 0, 1);
    // Light per-sample zipper smoothing (1.5 ms) — retune speed is already shaped inside runAnalysisHop
    const ratioCoeff = 1 - Math.exp(-1 / (this.sr * 0.0015));
    const gateAttack = 1 - Math.exp(-1 / (this.sr * 0.004));
    const gateRelease = 1 - Math.exp(-1 / (this.sr * 0.025));
    const wetCoeff = 1 - Math.exp(-1 / (this.sr * 0.003));

    for (let i = 0; i < len; i++) {
      const sL = inL[i];
      const sR = inR[i];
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
      this.shifter.processSample(
        gatedL,
        gatedR,
        this.smoothedRatio,
        this.smoothedWet,
        this.activePeriod,
        this.activeVoiced
      );
      outL[i] = this.shifter.outL;
      if (outR) outR[i] = this.shifter.outR;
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
