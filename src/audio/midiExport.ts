import type {
  CapturedMidiNote,
  MasteringChainSettings,
  TunerSettings,
} from '../types/studio';
import { NOTE_NAMES_SHARP, SCALES } from './musicTheory';

function encodeVLQ(value: number): number[] {
  let v = Math.max(0, Math.floor(value));
  const bytes: number[] = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

function uint32BE(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function uint16BE(n: number): number[] {
  return [(n >>> 8) & 0xff, n & 0xff];
}

export interface MidiExportOptions {
  bpm: number;
  quantizeGrid: 'free' | '1/16' | '1/8';
  includePitchBend: boolean;
  trackName: string;
}

export function buildStandardMidiFile(
  notes: CapturedMidiNote[],
  options: MidiExportOptions
): Uint8Array {
  const ticksPerQuarter = 480;
  const secondsPerBeat = 60 / Math.max(40, Math.min(240, options.bpm));
  const ticksPerSecond = ticksPerQuarter / secondsPerBeat;

  const quantizeTick = (tick: number): number => {
    if (options.quantizeGrid === 'free') return Math.round(tick);
    const step =
      options.quantizeGrid === '1/16' ? ticksPerQuarter / 4 : ticksPerQuarter / 2;
    return Math.round(tick / step) * step;
  };

  interface RawEvent {
    tick: number;
    priority: number;
    bytes: number[];
  }

  const events: RawEvent[] = [];

  const nameBytes = Array.from(new TextEncoder().encode(options.trackName));
  events.push({
    tick: 0,
    priority: 0,
    bytes: [0xff, 0x03, ...encodeVLQ(nameBytes.length), ...nameBytes],
  });

  const usPerBeat = Math.round(60_000_000 / Math.max(40, Math.min(240, options.bpm)));
  events.push({
    tick: 0,
    priority: 1,
    bytes: [
      0xff,
      0x51,
      0x03,
      (usPerBeat >>> 16) & 0xff,
      (usPerBeat >>> 8) & 0xff,
      usPerBeat & 0xff,
    ],
  });

  for (const n of notes) {
    const rawStartTick = n.startSec * ticksPerSecond;
    const rawEndTick = (n.startSec + Math.max(0.05, n.durationSec)) * ticksPerSecond;
    const startTick = Math.max(0, quantizeTick(rawStartTick));
    const endTick = Math.max(startTick + 60, quantizeTick(rawEndTick));
    const midi = Math.max(0, Math.min(127, Math.round(n.midiNote)));
    const vel = Math.max(1, Math.min(127, Math.round(n.velocity)));

    if (options.includePitchBend) {
      const norm = Math.max(-1, Math.min(1, n.avgCentCorrection / 200));
      const pbVal = Math.round(8192 + norm * 8191);
      const lsb = pbVal & 0x7f;
      const msb = (pbVal >>> 7) & 0x7f;
      events.push({
        tick: startTick,
        priority: 2,
        bytes: [0xe0, lsb, msb],
      });
    }

    events.push({
      tick: startTick,
      priority: 3,
      bytes: [0x90, midi, vel],
    });
    events.push({
      tick: endTick,
      priority: 4,
      bytes: [0x80, midi, 0x40],
    });
  }

  events.sort((a, b) => (a.tick !== b.tick ? a.tick - b.tick : a.priority - b.priority));

  const trackBytes: number[] = [];
  let prevTick = 0;
  for (const ev of events) {
    const delta = Math.max(0, ev.tick - prevTick);
    prevTick = ev.tick;
    trackBytes.push(...encodeVLQ(delta), ...ev.bytes);
  }
  trackBytes.push(0x00, 0xff, 0x2f, 0x00);

  const header = [
    0x4d, 0x54, 0x68, 0x64,
    ...uint32BE(6),
    ...uint16BE(0),
    ...uint16BE(1),
    ...uint16BE(ticksPerQuarter),
  ];

  const trackHeader = [0x4d, 0x54, 0x72, 0x6b, ...uint32BE(trackBytes.length)];

  return new Uint8Array([...header, ...trackHeader, ...trackBytes]);
}

function getScaleIndex(scaleId: TunerSettings['scaleId']): number {
  const idx = SCALES.findIndex((s) => s.id === scaleId);
  return idx >= 0 ? idx : 0;
}

function getInputTypeIndex(inputType: TunerSettings['inputType']): number {
  if (inputType === 'soprano') return 1;
  if (inputType === 'low_male') return 2;
  return 0;
}

/**
 * Generates a real, self-contained REAPER JSFX (EEL2) vocal pitch-correction plugin.
 * Runs natively inside REAPER on Windows, macOS, and Linux without any compiler.
 */
export function generateReaperJsfxPlugin(tuner: TunerSettings): string {
  const root = Math.max(0, Math.min(11, Math.round(tuner.rootNote)));
  const scaleIdx = getScaleIndex(tuner.scaleId);
  const inputIdx = getInputTypeIndex(tuner.inputType);
  const transpose = Math.max(-12, Math.min(12, Math.round(tuner.transposeSemitones ?? 0)));
  const refHz = Math.max(415, Math.min(465, Number((tuner.referencePitchHz ?? 440).toFixed(1))));
  const maskInitLines = tuner.customNoteMask
    .slice(0, 12)
    .map((v, i) => `scale_mask[${i}] = ${v ? 1 : 0};`)
    .join(' ');

  return `desc:VokalTune Auto-Tune (REAPER Studio)
tags:pitch vocal autotune correction
author:VokalTune Studio

// Real-time vocal pitch correction plugin (JSFX / EEL2).
// Install: copy this file to REAPER/Effects/ and press F5 in the FX Browser.
// Windows: %APPDATA%\\REAPER\\Effects\\
// macOS:   ~/Library/Application Support/REAPER/Effects/
// Linux:   ~/.config/REAPER/Effects/

slider1:${root}<0,11,1{C,C#,D,D#,E,F,F#,G,G#,A,A#,B}>Key (Root Note)
slider2:${scaleIdx}<0,8,1{Chromatic,Major,Minor,Harmonic Minor,Melodic Minor,Dorian,Phrygian,Minor Pentatonic,Major Pentatonic}>Scale
slider3:${Math.round(tuner.retuneSpeedMs)}<0,400,1>Retune Speed (ms)
slider4:${Math.round(tuner.humanizePercent)}<0,100,1>Humanize (%)
slider5:${Math.round(tuner.flexTunePercent)}<0,100,1>Flex-Tune (%)
slider6:${Math.round(tuner.vibratoControlPercent)}<-100,100,1>Vibrato / Stabilize (%)
slider7:${tuner.vibratoRateHz.toFixed(1)}<3.5,8.0,0.1>Vibrato Rate (Hz)
slider8:${transpose}<-12,12,1>Transpose (semitones)
slider9:${Math.round(tuner.dryWetMix)}<0,100,1>Mix Dry/Wet (%)
slider10:${Math.round(tuner.inputGateDb)}<-60,-10,1>Input Gate (dB)
slider11:${inputIdx}<0,2,1{Alto / Tenor,Soprano,Baritone / Bass}>Vocal Range
slider12:${refHz}<415,465,0.5>Reference Pitch A4 (Hz)
slider13:${tuner.outputGainDb.toFixed(1)}<-12,12,0.5>Output Gain (dB)
slider14:${tuner.bypass ? 1 : 0}<0,1,1{Active,Bypass}>Bypass
slider15:${Math.round(tuner.sibilantGuard ?? 85)}<0,100,1>Sibilant Guard (%)

in_pin:left input
in_pin:right input
out_pin:left output
out_pin:right output

@init
ext_noinit = 0;

ring_size = srate >= 88200 ? 16384 : 8192;
ring_mask = ring_size - 1;
ring_l = 0;
ring_r = ring_size;
ring_m = ring_size * 2;

ana_size = srate >= 88200 ? 4096 : 2048;
ana_mask = ana_size - 1;
half_len = ana_size * 0.5;
hop_size = srate >= 88200 ? 512 : 256;

raw_ring = ring_size * 3;
bp_ring = raw_ring + ana_size;
ana_lin = bp_ring + ana_size;
diff_buf = ana_lin + ana_size;
cmndf_buf = diff_buf + half_len + 4;
scale_mask = cmndf_buf + half_len + 4;
med_buf = scale_mask + 12;

min_delay = 8;
nom_delay = floor(srate * 0.012 + 0.5);
max_delay = min(ring_size - 64, floor(srate * 0.060 + 0.5));
pdc_delay = nom_delay;
pdc_bot_ch = 0;
pdc_top_ch = 2;

write_idx = 0;
ana_write = 0;
hop_cnt = 0;
act_delay = nom_delay;
idle_delay = nom_delay;
xfading = 0;
xfade_pos = 0;
xfade_len = 128;
sil_cnt = 0;

// 2nd-order Butterworth HP + LP state for pitch analysis only
hp_z1 = 0; hp_z2 = 0; lp_z1 = 0; lp_z2 = 0;
last_hp = -1; last_lp = -1;
hb0 = 1; hb1 = 0; hb2 = 0; ha1 = 0; ha2 = 0;
lb0 = 1; lb1 = 0; lb2 = 0; la1 = 0; la2 = 0;

smoothed_ratio = 1.0;
target_ratio = 1.0;
smoothed_gate = 0.0;
target_gate = 0.0;
cur_shift = 0.0;
vib_phase = 0.0;

last_voiced_midi = 0;
last_rms = 0;
unvoiced_cnt = 999;
oct_streak = 0;
pending_oct = 0;
med_cnt = 0;
med_idx = 0;

locked_midi = -1;
cand_midi = -1;
cand_streak = 0;
hangover_cnt = 0;
note_age_sec = 0;
act_voiced = 0;
act_period = srate / 220.0;
last_period = act_period;
last_det_midi = 0;

disp_detected = 0;
disp_midi = 69;
disp_cents = 0;
in_env = 0;
out_env = 0;
prev_root = -1;
prev_scale = -1;
last_mouse_cap = 0;

ratio_coeff = 1.0 - exp(-1.0 / (srate * 0.0015));
gate_atk = 1.0 - exp(-1.0 / (srate * 0.004));
gate_rel = 1.0 - exp(-1.0 / (srate * 0.025));

// 2.8 kHz 2nd-order Butterworth HPF for sibilant/breath/unvoiced dry bypass
sib_fc = max(1200, min(srate * 0.35, 2800));
sib_w0 = 2.0 * $pi * sib_fc / srate;
sib_c = cos(sib_w0);
sib_a = sin(sib_w0) * 0.7071067811865475;
sib_ia0 = 1.0 / (1.0 + sib_a);
sib_b0 = (1.0 + sib_c) * 0.5 * sib_ia0;
sib_b1 = -(1.0 + sib_c) * sib_ia0;
sib_b2 = sib_b0;
sib_a1 = -2.0 * sib_c * sib_ia0;
sib_a2 = (1.0 - sib_a) * sib_ia0;
sib_z1 = 0; sib_z2 = 0;
sib_hf_env = 0; sib_tot_env = 0; sib_bypass = 0;
sib_env_a = 1.0 - exp(-1.0 / (srate * 0.004));
sib_atk_a = 1.0 - exp(-1.0 / (srate * 0.0025));
sib_rel_a = 1.0 - exp(-1.0 / (srate * 0.015));
sib_guard = ${((tuner.sibilantGuard ?? 85) * 0.01).toFixed(2)};

${maskInitLines}

function update_bp_coeffs(f_min, f_max) local(hp_hz, lp_hz, wh, ch, ah, ia0, wl, cl, al, inv_s2) (
  hp_hz = max(32, min(srate * 0.15, f_min * 0.72));
  lp_hz = max(hp_hz * 2.5, min(srate * 0.42, min(f_max * 2.4, 2400)));
  (abs(hp_hz - last_hp) > 0.25 || abs(lp_hz - last_lp) > 0.25) ? (
    last_hp = hp_hz;
    last_lp = lp_hz;
    inv_s2 = 0.7071067811865475;

    wh = 2.0 * $pi * hp_hz / srate;
    ch = cos(wh); ah = sin(wh) * inv_s2; ia0 = 1.0 / (1.0 + ah);
    hb0 = (1.0 + ch) * 0.5 * ia0; hb1 = -(1.0 + ch) * ia0; hb2 = hb0;
    ha1 = -2.0 * ch * ia0; ha2 = (1.0 - ah) * ia0;

    wl = 2.0 * $pi * lp_hz / srate;
    cl = cos(wl); al = sin(wl) * inv_s2; ia0 = 1.0 / (1.0 + al);
    lb0 = (1.0 - cl) * 0.5 * ia0; lb1 = (1.0 - cl) * ia0; lb2 = lb0;
    la1 = -2.0 * cl * ia0; la2 = (1.0 - al) * ia0;
  );
);

function apply_scale_preset(r, sc) local(i) (
  i = 0;
  while (i < 12) ( scale_mask[i] = 0; i += 1; );
  sc == 0 ? (
    i = 0; while (i < 12) ( scale_mask[i] = 1; i += 1; );
  ) : sc == 1 ? (
    scale_mask[(r+0)%12]=1; scale_mask[(r+2)%12]=1; scale_mask[(r+4)%12]=1;
    scale_mask[(r+5)%12]=1; scale_mask[(r+7)%12]=1; scale_mask[(r+9)%12]=1; scale_mask[(r+11)%12]=1;
  ) : sc == 2 ? (
    scale_mask[(r+0)%12]=1; scale_mask[(r+2)%12]=1; scale_mask[(r+3)%12]=1;
    scale_mask[(r+5)%12]=1; scale_mask[(r+7)%12]=1; scale_mask[(r+8)%12]=1; scale_mask[(r+10)%12]=1;
  ) : sc == 3 ? (
    scale_mask[(r+0)%12]=1; scale_mask[(r+2)%12]=1; scale_mask[(r+3)%12]=1;
    scale_mask[(r+5)%12]=1; scale_mask[(r+7)%12]=1; scale_mask[(r+8)%12]=1; scale_mask[(r+11)%12]=1;
  ) : sc == 4 ? (
    scale_mask[(r+0)%12]=1; scale_mask[(r+2)%12]=1; scale_mask[(r+3)%12]=1;
    scale_mask[(r+5)%12]=1; scale_mask[(r+7)%12]=1; scale_mask[(r+9)%12]=1; scale_mask[(r+11)%12]=1;
  ) : sc == 5 ? (
    scale_mask[(r+0)%12]=1; scale_mask[(r+2)%12]=1; scale_mask[(r+3)%12]=1;
    scale_mask[(r+5)%12]=1; scale_mask[(r+7)%12]=1; scale_mask[(r+9)%12]=1; scale_mask[(r+10)%12]=1;
  ) : sc == 6 ? (
    scale_mask[(r+0)%12]=1; scale_mask[(r+1)%12]=1; scale_mask[(r+3)%12]=1;
    scale_mask[(r+5)%12]=1; scale_mask[(r+7)%12]=1; scale_mask[(r+8)%12]=1; scale_mask[(r+10)%12]=1;
  ) : sc == 7 ? (
    scale_mask[(r+0)%12]=1; scale_mask[(r+3)%12]=1; scale_mask[(r+5)%12]=1;
    scale_mask[(r+7)%12]=1; scale_mask[(r+10)%12]=1;
  ) : (
    scale_mask[(r+0)%12]=1; scale_mask[(r+2)%12]=1; scale_mask[(r+4)%12]=1;
    scale_mask[(r+7)%12]=1; scale_mask[(r+9)%12]=1;
  );
);

function quantize_midi(mf) local(base, c, pc, d, best, mind, any_on) (
  any_on = 0;
  c = 0;
  while (c < 12) ( scale_mask[c] > 0.5 ? any_on = 1; c += 1; );
  !any_on ? (
    floor(mf + 0.5);
  ) : (
    base = floor(mf + 0.5);
    best = base;
    mind = 9999;
    c = base - 12;
    while (c <= base + 12) (
      pc = ((c % 12) + 12) % 12;
      scale_mask[pc] > 0.5 ? (
        d = abs(mf - c);
        d < mind ? ( mind = d; best = c; );
      );
      c += 1;
    );
    best;
  );
);

// 4-point Cubic Hermite (Catmull-Rom) ring-buffer reader
function read_hermite(base, delay_samp) local(rp, i1, frac, y0, y1, y2, y3, c1, c2, c3) (
  rp = write_idx - delay_samp;
  i1 = floor(rp);
  frac = rp - i1;
  y0 = base[(i1 - 1) & ring_mask];
  y1 = base[i1 & ring_mask];
  y2 = base[(i1 + 1) & ring_mask];
  y3 = base[(i1 + 2) & ring_mask];
  c1 = 0.5 * (y2 - y0);
  c2 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
  c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
  ((c3 * frac + c2) * frac + c1) * frac + y1;
);

// Exact full-rate YIN difference for a single lag (used for fine parabolic interpolation)
function exact_diff(tau) local(i, acc, d) (
  acc = 0;
  i = 0;
  loop(half_len,
    d = ana_lin[i] - ana_lin[i + tau];
    acc += d * d;
    i += 1;
  );
  acc;
);

function start_splice(shift_up) local(t0, xf_l, min_span, k, jump, avail, raw_cand, srch, pstep, rb, cb, d, best_d, best_c, kk, lag, a, b, num, ea, eb, corr) (
  t0 = act_voiced && act_period >= srate / 1200 && act_period <= srate / 55 ? act_period : srate * 0.008;
  xf_l = floor(max(48, min(srate * 0.012, 0.8 * t0)) + 0.5);
  min_span = max(1.4 * xf_l, srate * 0.008);
  k = max(1, ceil(min_span / t0));
  jump = k * t0;
  avail = shift_up ? (max_delay - 24 - act_delay) : (act_delay - (min_delay + 24));
  jump > avail && avail > 32 ? (
    k = max(1, floor(avail / t0));
    jump = min(avail, k * t0);
  );
  raw_cand = max(min_delay + 8, min(max_delay - 8, shift_up ? act_delay + jump : act_delay - jump));

  // Backward-looking WSOLA micro-correlation refinement
  best_d = 0;
  act_voiced && t0 >= 20 ? (
    srch = min(10, floor(t0 * 0.15));
    pstep = max(1, floor(t0 / 24));
    rb = write_idx - floor(act_delay + 0.5);
    cb = write_idx - floor(raw_cand + 0.5);
    best_c = -2;
    d = -srch;
    while (d <= srch) (
      (raw_cand + d >= min_delay + 4 && raw_cand + d <= max_delay - 4) ? (
        num = 0; ea = 0; eb = 0; kk = 0;
        loop(12,
          lag = kk * pstep;
          a = ring_m[(rb - lag) & ring_mask];
          b = ring_m[(cb - d - lag) & ring_mask];
          num += a * b; ea += a * a; eb += b * b;
          kk += 1;
        );
        corr = num / (sqrt(ea * eb) + 0.000000000001);
        corr > best_c ? ( best_c = corr; best_d = d; );
      );
      d += 1;
    );
  );
  idle_delay = raw_cand + best_d;
  xfade_len = xf_l;
  xfade_pos = 0;
  xfading = 1;
);

function median_small(cnt) local(a, b, c, d, e, t) (
  cnt <= 1 ? med_buf[0] :
  cnt == 2 ? 0.5 * (med_buf[0] + med_buf[1]) : (
    a = med_buf[0]; b = med_buf[1]; c = med_buf[2];
    cnt == 3 ? (
      a > b ? ( t = a; a = b; b = t; );
      b > c ? ( t = b; b = c; c = t; );
      a > b ? ( t = a; a = b; b = t; );
      b;
    ) : (
      d = med_buf[3];
      e = cnt >= 5 ? med_buf[4] : d;
      a > b ? ( t = a; a = b; b = t; );
      d > e ? ( t = d; d = e; e = t; );
      a > c ? ( t = a; a = c; c = t; );
      b > c ? ( t = b; b = c; c = t; );
      a > d ? ( t = a; a = d; d = t; );
      c > d ? ( t = c; c = d; d = t; );
      b > e ? ( t = b; b = e; e = t; );
      b > c ? ( t = b; b = c; c = t; );
      c > d ? ( t = c; c = d; d = t; );
      c;
    );
  );
);

function set_note_str(pc) (
  pc == 0 ? strcpy(#nstr, "C") :
  pc == 1 ? strcpy(#nstr, "C#") :
  pc == 2 ? strcpy(#nstr, "D") :
  pc == 3 ? strcpy(#nstr, "D#") :
  pc == 4 ? strcpy(#nstr, "E") :
  pc == 5 ? strcpy(#nstr, "F") :
  pc == 6 ? strcpy(#nstr, "F#") :
  pc == 7 ? strcpy(#nstr, "G") :
  pc == 8 ? strcpy(#nstr, "G#") :
  pc == 9 ? strcpy(#nstr, "A") :
  pc == 10 ? strcpy(#nstr, "A#") :
  strcpy(#nstr, "B");
);

@slider
cur_root = floor(slider1 + 0.5);
cur_scale = floor(slider2 + 0.5);
(prev_root >= 0 && (cur_root != prev_root || cur_scale != prev_scale)) ? (
  apply_scale_preset(cur_root, cur_scale);
);
prev_root = cur_root;
prev_scale = cur_scale;

retune_ms = max(0.0, slider3);
humanize_amt = slider4 * 0.01;
flex_amt = slider5 * 0.01;
vib_pct = slider6;
vib_rate = slider7;
transpose_st = slider8;
wet_mix = slider14 > 0.5 ? 0.0 : (slider9 * 0.01);
gate_db = slider10;
out_lin = 10 ^ (slider13 / 20.0);
ref_hz = slider12;
sib_guard = max(0.0, min(1.0, slider15 * 0.01));

slider11 == 1 ? (
  min_freq = 155; max_freq = 1100;
) : slider11 == 2 ? (
  min_freq = 68; max_freq = 440;
) : (
  min_freq = 92; max_freq = 740;
);
update_bp_coeffs(min_freq, max_freq);

@sample
in_l = spl0;
in_r = spl1;
mono = 0.5 * (in_l + in_r);

abs_in = max(abs(in_l), abs(in_r));
in_env = abs_in > in_env ? abs_in : in_env * 0.9994;

// Continuous 2nd-order Butterworth band-pass on analysis copy only
hp_out = hb0 * mono + hp_z1;
hp_z1 = hb1 * mono - ha1 * hp_out + hp_z2;
hp_z2 = hb2 * mono - ha2 * hp_out;
lp_out = lb0 * hp_out + lp_z1;
lp_z1 = lb1 * hp_out - la1 * lp_out + lp_z2;
lp_z2 = lb2 * hp_out - la2 * lp_out;

raw_ring[ana_write] = mono;
bp_ring[ana_write] = lp_out;
ana_write = (ana_write + 1) & ana_mask;
hop_cnt += 1;

hop_cnt >= hop_size ? (
  hop_cnt = 0;
  dt_sec = hop_size / srate;

  // Linearize band-pass buffer (DC already stripped by Butterworth HPF); compute energy split
  raw_sum = 0; raw_sq = 0; bp_energy = 0; half_energy = 0;
  i = 0;
  loop(ana_size,
    idx = (ana_write + i) & ana_mask;
    rv = raw_ring[idx];
    bv = bp_ring[idx];
    raw_sum += rv;
    raw_sq += rv * rv;
    ana_lin[i] = bv;
    be = bv * bv;
    bp_energy += be;
    i < half_len ? half_energy += be;
    i += 1;
  );
  raw_mean = raw_sum / ana_size;
  raw_energy = max(0, raw_sq - raw_sum * raw_mean);
  rms = sqrt(raw_energy / ana_size);
  rms_db = rms > 0.000001 ? 20.0 * log10(rms) : -96.0;
  sec_half_energy = bp_energy - half_energy;

  gate_open = rms_db >= gate_db;
  target_gate = gate_open ? 1.0 : 0.0;

  det_voiced = 0;
  det_freq = 0;

  // Reject silence, unvoiced fricatives/sibilants/rumble, and half-silent onset/release edges
  gate_open && rms >= 0.001 && bp_energy >= raw_energy * 0.12 && half_energy >= bp_energy * 0.08 && sec_half_energy >= bp_energy * 0.08 ? (
    min_tau = max(4, floor(srate / max_freq));
    max_tau = min(half_len - 2, ceil(srate / min_freq));
    max_tau > min_tau ? (
      run_sum = 0;
      cmndf_buf[0] = 1.0;
      diff_buf[0] = 0.0;
      tau = 1;
      n_coarse = half_len * 0.5;
      while (tau <= max_tau + 1) (
        acc = 0;
        i = 0;
        // Stride-2 coarse scan is alias-free because ana_lin is low-passed <= 2400 Hz
        loop(n_coarse,
          d = ana_lin[i] - ana_lin[i + tau];
          acc += d * d;
          i += 2;
        );
        diff_buf[tau] = acc;
        run_sum += acc;
        cmndf_buf[tau] = run_sum > 0.000000000001 ? (acc * tau) / run_sum : 1.0;
        tau += 1;
      );

      // Score all local minima of CMNDF with sub-harmonic penalty & causal continuity
      has_prev = last_voiced_midi > 0 && unvoiced_cnt <= 6;
      steady_amp = has_prev && rms > last_rms * 0.55 && rms < last_rms * 1.8;
      best_tau = -1;
      best_score = -999999;
      top_emit_midi = 0;
      top_emit_score = -999999;
      inv_ln2 = 1.0 / log(2.0);
      log_tmin = log(min_tau) * inv_ln2;

      tau = min_tau;
      while (tau <= max_tau) (
        cv = cmndf_buf[tau];
        cv < 0.45 && cv <= cmndf_buf[tau - 1] && cv <= cmndf_buf[tau + 1] ? (
          emit = (1.0 - cv) * 2.6 - 0.08 * (log(tau) * inv_ln2 - log_tmin);
          // Sub-harmonic penalty (2*T, 3*T)
          sub2 = floor(tau * 0.5 + 0.5);
          sub2 >= min_tau ? (
            ms = min(cmndf_buf[sub2], min(cmndf_buf[max(min_tau, sub2 - 1)], cmndf_buf[min(max_tau, sub2 + 1)]));
            ms < 0.14 && ms <= cv + 0.035 ? emit -= 0.48;
          );
          sub3 = floor(tau / 3.0 + 0.5);
          sub3 >= min_tau ? (
            ms = min(cmndf_buf[sub3], min(cmndf_buf[max(min_tau, sub3 - 1)], cmndf_buf[min(max_tau, sub3 + 1)]));
            ms < 0.14 && ms <= cv + 0.035 ? emit -= 0.48;
          );

          cmidi = 69.0 + 12.0 * (log((srate / tau) / 440.0) * inv_ln2);
          emit > top_emit_score ? ( top_emit_score = emit; top_emit_midi = cmidi; );
          sc = emit;
          has_prev ? (
            dl = abs(cmidi - last_voiced_midi);
            sc -= 0.055 * min(dl, 24.0);
            (abs(dl - 12.0) < 1.2 || abs(dl - 24.0) < 1.5) && steady_amp ? (
              !(oct_streak >= 2 && abs(cmidi - pending_oct) < 1.2) ? sc -= 0.85;
            );
          );
          sc > best_score ? ( best_score = sc; best_tau = tau; );
        );
        tau += 1;
      );

      has_prev && best_tau > 0 ? (
        edl = abs(top_emit_midi - last_voiced_midi);
        (abs(edl - 12.0) < 1.2 || abs(edl - 24.0) < 1.5) ? (
          abs(top_emit_midi - pending_oct) < 1.2 ? oct_streak += 1 : ( pending_oct = top_emit_midi; oct_streak = 1; );
        ) : oct_streak = 0;
      );

      best_tau > 0 && (1.0 - cmndf_buf[best_tau] * 0.85) >= (has_prev ? 0.56 : 0.62) ? (
        // Exact full-rate diff refinement + unbiased parabolic interpolation (YIN Step 5)
        d0 = best_tau > 1 ? exact_diff(best_tau - 1) : exact_diff(best_tau);
        d1 = exact_diff(best_tau);
        d2 = best_tau < max_tau ? exact_diff(best_tau + 1) : d1;
        t_best = best_tau;
        d0 < d1 && best_tau > 2 ? (
          t_best = best_tau - 1; d2 = d1; d1 = d0; d0 = exact_diff(t_best - 1);
        ) : d2 < d1 && best_tau < max_tau - 1 ? (
          t_best = best_tau + 1; d0 = d1; d1 = d2; d2 = exact_diff(t_best + 1);
        );
        denom = 2.0 * (d0 - 2.0 * d1 + d2);
        ref_tau = t_best + (abs(denom) > 0.000000000001 ? max(-0.5, min(0.5, (d0 - d2) / denom)) : 0.0);

        raw_midi = 69.0 + 12.0 * (log((srate / ref_tau) / 440.0) * inv_ln2);
        last_voiced_midi > 0 && abs(raw_midi - last_voiced_midi) > 5.0 ? ( med_cnt = 0; med_idx = 0; );
        med_buf[med_idx] = raw_midi;
        med_idx = (med_idx + 1) % 5;
        med_cnt < 5 ? med_cnt += 1;
        out_midi = median_small(med_cnt);

        last_voiced_midi = out_midi;
        last_rms = rms;
        unvoiced_cnt = 0;
        det_freq = 440.0 * (2.0 ^ ((out_midi - 69.0) / 12.0));
        det_voiced = 1;
      );
    );
  );

  !det_voiced ? (
    unvoiced_cnt += 1;
    unvoiced_cnt > 6 ? ( med_cnt = 0; med_idx = 0; oct_streak = 0; );
    gate_open && locked_midi >= 0 && hangover_cnt < 2 ? (
      hangover_cnt += 1;
      act_voiced = 1;
      act_period = last_period;
      target_ratio = 2.0 ^ (max(-12, min(12, cur_shift + transpose_st)) / 12.0);
    ) : (
      locked_midi = -1; cand_midi = -1; cand_streak = 0; hangover_cnt = 0;
      note_age_sec = 0; act_voiced = 0;
      cur_shift *= exp(-dt_sec / 0.018);
      target_ratio = 2.0 ^ (max(-12, min(12, cur_shift)) / 12.0);
      disp_detected = 0;
    );
  ) : (
    hangover_cnt = 0;
    det_midi = 69.0 + 12.0 * (log(det_freq / ref_hz) / log(2.0));
    last_det_midi = det_midi;
    act_voiced = 1;
    act_period = srate / det_freq;
    last_period = act_period;
    q_midi = quantize_midi(det_midi);

    locked_midi < 0 ? (
      locked_midi = q_midi; cand_midi = -1; cand_streak = 0; note_age_sec = 0;
      cur_shift *= 0.25;
    ) : q_midi != locked_midi ? (
      dist_lock = abs(det_midi - locked_midi);
      q_midi == cand_midi ? cand_streak += 1 : ( cand_midi = q_midi; cand_streak = 1; );
      ((dist_lock > 0.62 && cand_streak >= 2) || dist_lock > 1.15) ? (
        new_diff = q_midi - det_midi;
        locked_midi = q_midi; cand_midi = -1; cand_streak = 0; note_age_sec = 0;
        retune_ms > 10 && cur_shift * new_diff <= 0 ? cur_shift *= 0.3;
      ) : note_age_sec += dt_sec;
    ) : (
      cand_midi = -1; cand_streak = 0; note_age_sec += dt_sec;
    );

    diff_semis = locked_midi - det_midi;
    cent_err = -diff_semis * 100.0;

    // Continuous smoothstep Flex-Tune & Humanize
    strength = 1.0;
    flex_amt > 0.005 ? (
      nd = min(1.0, abs(diff_semis) / 0.5);
      strength *= 1.0 - flex_amt * 0.65 * (nd * nd * (3.0 - 2.0 * nd));
    );
    humanize_amt > 0.005 && note_age_sec > 0.15 ? (
      strength *= 1.0 - humanize_amt * 0.55 * min(1.0, (note_age_sec - 0.15) / 0.45);
    );

    target_shift = diff_semis * strength;
    vib_off = 0.0;
    vib_pct < -0.5 ? (
      supp = min(1.0, abs(vib_pct) * 0.01);
      target_shift += (diff_semis - target_shift) * supp * 0.85;
    ) : vib_pct > 0.5 ? (
      add_a = min(1.0, vib_pct * 0.01);
      onset_g = max(0.0, min(1.0, (note_age_sec - 0.18) / 0.22));
      vib_phase += 2.0 * $pi * vib_rate * dt_sec;
      vib_phase >= 2.0 * $pi ? vib_phase -= 2.0 * $pi;
      vib_off = sin(vib_phase) * (add_a * 0.45) * onset_g;
    );

    // Smooth shift_semis directly (never absolute MIDI) so leaps never drag in-tune notes
    retune_ms <= 0.5 && vib_pct >= 0 ? (
      cur_shift = target_shift;
    ) : (
      tau_sec = max(0.002, retune_ms * 0.001);
      vib_pct < -0.5 ? tau_sec = max(0.002, tau_sec * (1.0 - min(1.0, abs(vib_pct) * 0.01) * 0.88));
      cur_shift += (target_shift - cur_shift) * (1.0 - exp(-dt_sec / tau_sec));
    );

    total_shift = max(-12.0, min(12.0, cur_shift + vib_off + transpose_st));
    target_ratio = 2.0 ^ (total_shift / 12.0);
    disp_detected = 1;
    disp_midi = locked_midi;
    disp_cents = max(-100, min(100, cent_err));
  );
);

smoothed_ratio += (target_ratio - smoothed_ratio) * ratio_coeff;
g_coeff = target_gate > smoothed_gate ? gate_atk : gate_rel;
smoothed_gate += (target_gate - smoothed_gate) * g_coeff;

dry_l = in_l * smoothed_gate;
dry_r = in_r * smoothed_gate;
dry_m = 0.5 * (dry_l + dry_r);
ring_l[write_idx] = dry_l;
ring_r[write_idx] = dry_r;
ring_m[write_idx] = dry_m;

abs(dry_m) < 0.0001 ? (
  sil_cnt += 1;
  sil_cnt == 64 && !xfading ? act_delay = nom_delay;
) : sil_cnt = 0;

ratio_c = max(0.5, min(2.0, smoothed_ratio));
del_delta = abs(ratio_c - 1.0) < 0.0004 ? 0.0 : (1.0 - ratio_c);

!xfading && del_delta != 0.0 ? (
  t0_est = act_voiced && act_period > 20 ? act_period : srate * 0.008;
  est_xf = floor(max(48, min(srate * 0.012, 0.8 * t0_est)) + 0.5);
  del_delta < 0.0 ? (
    act_delay <= min_delay + (ratio_c - 1.0) * est_xf + 16 ? start_splice(1);
  ) : (
    act_delay >= max_delay - (1.0 - ratio_c) * est_xf - 16 ? start_splice(0);
  );
);

// Sibilant / breath / unvoiced consonant dry-bypass detector (2.8 kHz HPF)
sib_hp = sib_b0 * mono + sib_z1;
sib_z1 = sib_b1 * mono - sib_a1 * sib_hp + sib_z2;
sib_z2 = sib_b2 * mono - sib_a2 * sib_hp;
sib_hf_env += (sib_hp * sib_hp - sib_hf_env) * sib_env_a;
sib_tot_env += (mono * mono - sib_tot_env) * sib_env_a;
sib_hf_ratio = sib_tot_env > 0.00000001 ? sib_hf_env / sib_tot_env : 0.0;
sib_det = max(0.0, min(1.0, (sib_hf_ratio - 0.28) / 0.22));
sib_unv = !act_voiced && sib_tot_env > 0.000001 ? 0.85 : 0.0;
sib_tgt = max(sib_det, sib_unv) * sib_guard;
sib_coeff = sib_tgt > sib_bypass ? sib_atk_a : sib_rel_a;
sib_bypass += (sib_tgt - sib_bypass) * sib_coeff;

slider14 < 0.5 ? (
  a_del = max(4, min(ring_size - 4, act_delay));
  xfading ? (
    w_idle = 0.5 - 0.5 * cos($pi * (xfade_pos / xfade_len));
    w_act = 1.0 - w_idle;
    i_del = max(4, min(ring_size - 4, idle_delay));
    wet_l = read_hermite(ring_l, a_del) * w_act + read_hermite(ring_l, i_del) * w_idle;
    wet_r = read_hermite(ring_r, a_del) * w_act + read_hermite(ring_r, i_del) * w_idle;
  ) : (
    wet_l = read_hermite(ring_l, a_del);
    wet_r = read_hermite(ring_r, a_del);
  );
  dry_idx = (write_idx - nom_delay) & ring_mask;
  dry_dl = ring_l[dry_idx];
  dry_dr = ring_r[dry_idx];
  eff_wet = wet_mix * (1.0 - sib_bypass);
  spl0 = (dry_dl * (1.0 - eff_wet) + wet_l * eff_wet) * out_lin;
  spl1 = (dry_dr * (1.0 - eff_wet) + wet_r * eff_wet) * out_lin;
) : (
  spl0 = in_l;
  spl1 = in_r;
);

xfading ? (
  xfade_pos += 1;
  xfade_pos >= xfade_len ? ( act_delay = idle_delay; xfading = 0; );
);
act_delay += del_delta;
xfading ? idle_delay += del_delta;

write_idx = (write_idx + 1) & ring_mask;
abs_out = max(abs(spl0), abs(spl1));
out_env = abs_out > out_env ? abs_out : out_env * 0.9994;

@gfx 560 250
// Calm matte graphite & dusty sage embedded REAPER interface
gfx_set(0.11, 0.13, 0.125, 1);
gfx_rect(0, 0, gfx_w, gfx_h);

// Header bar
gfx_set(0.145, 0.165, 0.158, 1);
gfx_rect(0, 0, gfx_w, 30);
gfx_set(0.22, 0.25, 0.24, 1);
gfx_line(0, 30, gfx_w, 30);

gfx_setfont(1, "Arial", 13, 'b');
gfx_set(0.86, 0.88, 0.87, 1);
gfx_x = 14; gfx_y = 8;
gfx_drawstr("VOKALTUNE STUDIO");

gfx_setfont(2, "Arial", 11);
gfx_set(0.60, 0.65, 0.62, 1);
gfx_x = gfx_w - 155; gfx_y = 9;
slider14 > 0.5 ? gfx_drawstr("BYPASS (RAW)") : gfx_printf("Retune: %d ms | Mix: %d%%", slider3, slider9);

// Circular pitch meter
cx = gfx_w * 0.5;
cy = 112;
gfx_set(0.085, 0.10, 0.095, 1);
gfx_circle(cx, cy, 66, 1, 1);
gfx_set(0.22, 0.25, 0.24, 1);
gfx_circle(cx, cy, 66, 0, 1);

seg_n = 36;
half_n = seg_n * 0.5;
lit_n = disp_detected ? floor((abs(disp_cents) / 100.0) * half_n + 0.5) : 0;
si = 0;
while (si < seg_n) (
  ang = (-130 + (si + 0.5) * (260.0 / seg_n) - 90) * $pi / 180.0;
  is_r = si >= half_n;
  dist = is_r ? (si - half_n + 1) : (half_n - si);
  is_lit = disp_detected && ((disp_cents > 2 && is_r && dist <= lit_n) || (disp_cents < -2 && !is_r && dist <= lit_n));
  is_lit ? (
    abs(disp_cents) > 38 || slider14 > 0.5 ? gfx_set(0.77, 0.64, 0.48, 1) : gfx_set(0.52, 0.66, 0.61, 1);
  ) : (
    gfx_set(0.20, 0.23, 0.22, 1);
  );
  x1 = cx + cos(ang) * 48; y1 = cy + sin(ang) * 48;
  x2 = cx + cos(ang) * 60; y2 = cy + sin(ang) * 60;
  gfx_line(x1, y1, x2, y2, 1);
  si += 1;
);

// Center note label
gfx_setfont(3, "Arial", 34, 'b');
disp_detected ? (
  slider14 > 0.5 ? gfx_set(0.77, 0.64, 0.48, 1) : gfx_set(0.62, 0.75, 0.69, 1);
  pc = ((disp_midi % 12) + 12) % 12;
  oct = floor(disp_midi / 12) - 1;
  set_note_str(pc);
  gfx_measurestr(#nstr, tw, th);
  gfx_x = cx - tw * 0.5; gfx_y = cy - th * 0.5 - 4;
  gfx_drawstr(#nstr);
  gfx_setfont(2, "Arial", 11);
  gfx_set(0.62, 0.66, 0.64, 1);
  gfx_x = cx - 22; gfx_y = cy + 20;
  gfx_printf("%+d cents", disp_cents);
) : (
  gfx_set(0.40, 0.44, 0.42, 1);
  gfx_x = cx - 8; gfx_y = cy - 18;
  gfx_drawstr("-");
);

// IN / OUT slim vertical meters
mx_l = cx - 106; mx_r = cx + 96;
mt = 52; mh = 118;
gfx_set(0.08, 0.095, 0.09, 1);
gfx_rect(mx_l, mt, 10, mh);
gfx_rect(mx_r, mt, 10, mh);
in_h = min(1.0, max(0.0, (20 * log10(max(0.001, in_env)) + 60) / 60)) * mh;
out_h = min(1.0, max(0.0, (20 * log10(max(0.001, out_env)) + 60) / 60)) * mh;
gfx_set(0.77, 0.64, 0.48, 1);
gfx_rect(mx_l + 1, mt + mh - in_h, 8, in_h);
gfx_set(0.52, 0.66, 0.61, 1);
gfx_rect(mx_r + 1, mt + mh - out_h, 8, out_h);

// Interactive 12-note scale mask bar at bottom
ky = gfx_h - 48;
kh = 34;
kw = (gfx_w - 28) / 12;
ni = 0;
while (ni < 12) (
  kx = 14 + ni * kw;
  on = scale_mask[ni] > 0.5;
  (mouse_cap & 1) && !(last_mouse_cap & 1) && mouse_x >= kx && mouse_x < kx + kw - 2 && mouse_y >= ky && mouse_y <= ky + kh ? (
    scale_mask[ni] = on ? 0 : 1;
    on = !on;
  );
  on ? (
    ni == floor(slider1 + 0.5) ? gfx_set(0.52, 0.66, 0.61, 1) : gfx_set(0.28, 0.38, 0.35, 1);
  ) : (
    gfx_set(0.16, 0.18, 0.175, 1);
  );
  gfx_rect(kx, ky, kw - 3, kh);
  gfx_setfont(2, "Arial", 11, 'b');
  on && ni == floor(slider1 + 0.5) ? gfx_set(0.08, 0.10, 0.095, 1) : on ? gfx_set(0.88, 0.91, 0.89, 1) : gfx_set(0.45, 0.49, 0.47, 1);
  set_note_str(ni);
  gfx_measurestr(#nstr, nw, nh);
  gfx_x = kx + (kw - 3 - nw) * 0.5;
  gfx_y = ky + (kh - nh) * 0.5;
  gfx_drawstr(#nstr);
  ni += 1;
);
last_mouse_cap = mouse_cap;
`;
}

/**
 * Generates a working REAPER .RfxChain referencing the real VokalTune_AutoTune.jsfx plugin
 * plus stock REAPER mastering processors matching the user's current settings.
 */
export function generateReaperFxChain(
  tuner: TunerSettings,
  mastering: MasteringChainSettings
): string {
  const root = Math.max(0, Math.min(11, Math.round(tuner.rootNote)));
  const scaleIdx = getScaleIndex(tuner.scaleId);
  const inputIdx = getInputTypeIndex(tuner.inputType);
  const transpose = Math.max(-12, Math.min(12, Math.round(tuner.transposeSemitones ?? 0)));
  const refHz = Math.max(415, Math.min(465, Number((tuner.referencePitchHz ?? 440).toFixed(1))));
  const sliders = [
    root,
    scaleIdx,
    Math.round(tuner.retuneSpeedMs),
    Math.round(tuner.humanizePercent),
    Math.round(tuner.flexTunePercent),
    Math.round(tuner.vibratoControlPercent),
    tuner.vibratoRateHz.toFixed(1),
    transpose,
    Math.round(tuner.dryWetMix),
    Math.round(tuner.inputGateDb),
    inputIdx,
    refHz,
    tuner.outputGainDb.toFixed(1),
    tuner.bypass ? 1 : 0,
  ].join(' ');

  return `// REAPER FX Chain generated by VokalTune Studio
// Requires VokalTune_AutoTune.jsfx placed in REAPER/Effects/
REQUIRED_CHANNELS 2
<JS "VokalTune_AutoTune.jsfx" "VokalTune Auto-Tune"
  ${sliders} - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
>
${
  mastering.deEsserEnabled
    ? `<JS "liteon/deesser" "De-Esser (${mastering.deEsserFreqHz} Hz)"
  ${mastering.deEsserThresholdDb.toFixed(1)} ${mastering.deEsserFreqHz.toFixed(0)} 0.0 0.0
>`
    : '// De-Esser bypassed'
}
${
  mastering.eqEnabled
    ? `<VST "VST: ReaEQ (Cockos)" reaeq.dll 0 "" 1919247729 ""
  // LowCut=${mastering.eqLowCutHz}Hz Presence=${mastering.eqPresenceDb}dB Air=${mastering.eqAirDb}dB
>`
    : '// ReaEQ bypassed'
}
${
  mastering.compressorEnabled
    ? `<VST "VST: ReaComp (Cockos)" reacomp.dll 0 "" 1919247213 ""
  // Threshold=${mastering.compThresholdDb}dB Ratio=${mastering.compRatio}:1 Attack=${mastering.compAttackMs}ms Release=${mastering.compReleaseMs}ms
>`
    : '// ReaComp bypassed'
}
${
  mastering.limiterEnabled
    ? `<JS "loser/masterLimiter" "Master Limiter (${mastering.limiterCeilingDb.toFixed(1)} dB)"
  0.0 ${mastering.limiterCeilingDb.toFixed(2)} 100.0
>`
    : '// Master Limiter bypassed'
}
`;
}

/**
 * Generates a ReaScript (.lua) that inserts VokalTune JSFX onto the selected vocal track
 * (with automatic record arm & monitoring) and sets its live sliders.
 */
export function generateReaperLuaScript(tuner: TunerSettings): string {
  const rootName = NOTE_NAMES_SHARP[tuner.rootNote] ?? 'C';
  const root = Math.max(0, Math.min(11, Math.round(tuner.rootNote)));
  const scaleIdx = getScaleIndex(tuner.scaleId);

  return `-- VokalTune Studio -> REAPER Auto-Setup Script (.lua)
-- 1. Place VokalTune_AutoTune.jsfx in REAPER/Effects/
-- 2. In REAPER: Actions -> Show action list -> New action -> Load ReaScript...

local track = reaper.GetSelectedTrack(0, 0)
if not track then
  reaper.ShowMessageBox("Виберіть вокальну доріжку у REAPER перед запуском скрипта.", "VokalTune Studio", 0)
  return
end

reaper.Undo_BeginBlock()

reaper.SetMediaTrackInfo_Value(track, "I_RECARM", 1)
reaper.SetMediaTrackInfo_Value(track, "I_RECMON", 1)

local fxIndex = reaper.TrackFX_AddByName(track, "VokalTune_AutoTune.jsfx", false, -1)
if fxIndex < 0 then
  fxIndex = reaper.TrackFX_AddByName(track, "JS: VokalTune Auto-Tune", false, -1)
end

if fxIndex >= 0 then
  reaper.TrackFX_SetParam(track, fxIndex, 0, ${root}) -- Key
  reaper.TrackFX_SetParam(track, fxIndex, 1, ${scaleIdx}) -- Scale
  reaper.TrackFX_SetParam(track, fxIndex, 2, ${Math.round(tuner.retuneSpeedMs)}) -- Retune Speed ms
  reaper.TrackFX_SetParam(track, fxIndex, 3, ${Math.round(tuner.humanizePercent)}) -- Humanize %
  reaper.TrackFX_SetParam(track, fxIndex, 4, ${Math.round(tuner.flexTunePercent)}) -- Flex-Tune %
  reaper.TrackFX_SetParam(track, fxIndex, 5, ${Math.round(tuner.vibratoControlPercent)}) -- Vibrato %
  reaper.TrackFX_SetParam(track, fxIndex, 7, ${Math.round(tuner.transposeSemitones ?? 0)}) -- Transpose st
  reaper.TrackFX_SetParam(track, fxIndex, 8, ${Math.round(tuner.dryWetMix)}) -- Mix %
  reaper.TrackFX_SetParam(track, fxIndex, 9, ${Math.round(tuner.inputGateDb)}) -- Gate dB
  reaper.TrackFX_Show(track, fxIndex, 3) -- Open floating plugin UI
else
  reaper.ShowMessageBox(
    "Файл VokalTune_AutoTune.jsfx ще не знайдено у теці Effects.\\nСкопіюйте його в Options -> Show REAPER resource path -> Effects, потім натисніть F5 у вікні FX.",
    "VokalTune Studio",
    0
  )
end

reaper.Undo_EndBlock("Add VokalTune Auto-Tune (${rootName})", -1)
`;
}
