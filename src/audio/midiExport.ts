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
  const speedMs = Math.max(0.1, Math.min(800, Number(Math.max(0.1, tuner.retuneSpeedMs).toFixed(1))));
  const transMs = Math.max(0.1, Math.min(800, Number(Math.max(0.1, tuner.noteTransitionMs ?? speedMs).toFixed(1))));
  const tolCents = Math.max(0, Math.min(100, Math.round(tuner.toleranceCents ?? 0)));
  const tolTime = Math.max(0, Math.min(500, Math.round(tuner.toleranceTimeMs ?? 0)));
  const corrOn = tuner.correctionEnabled !== false ? 1 : 0;
  const corrPct = Math.max(1, Math.min(100, Math.round(tuner.correctionPercent ?? 100)));
  const linkOn = tuner.linkSpeedTransition ? 1 : 0;
  const vibOn = tuner.vibratoEnabled !== false ? 1 : 0;
  const vibDispPct = Math.max(0, Math.min(200, Math.round(100 + (tuner.vibratoControlPercent ?? 0))));
  const formantOn = tuner.formantPreserve ? 1 : 0;
  const sibPct = Math.max(0, Math.min(100, Math.round(tuner.sibilantGuard ?? 85)));
  const maskInitLines = tuner.customNoteMask
    .slice(0, 12)
    .map((v, i) => `scale_mask[${i}] = ${v ? 1 : 0};`)
    .join(' ');

  return `desc:BravoUA - VokalTune Auto-Tune
tags:pitch vocal autotune correction bravoua
author:BravoUA

// Real-time vocal pitch correction plugin (JSFX / EEL2) by BravoUA.
// Install: copy the "BravoUA" folder to REAPER/Effects/ and press F5 in FX Browser.
// Windows: %APPDATA%\\REAPER\\Effects\\BravoUA\\
// macOS:   ~/Library/Application Support/REAPER/Effects/BravoUA/
// Linux:   ~/.config/REAPER/Effects/BravoUA/

slider1:${root}<0,11,1{C,C#,D,D#,E,F,F#,G,G#,A,A#,B}>Key (Root Note)
slider2:${scaleIdx}<0,8,1{Chromatic,Major,Minor,Harmonic Minor,Melodic Minor,Dorian,Phrygian,Minor Pentatonic,Major Pentatonic}>Scale
slider3:${speedMs}<0.1,800,0.1>Speed / Attack (ms)
slider4:${Math.round(tuner.humanizePercent)}<0,100,1>Humanize (%)
slider5:${Math.round(tuner.flexTunePercent)}<0,100,1>Flex-Tune (%)
slider6:${vibDispPct}<0,200,1>Vibrato (%) [100=Natural]
slider7:${tuner.vibratoRateHz.toFixed(1)}<3.5,8.0,0.1>Vibrato Rate (Hz)
slider8:${transpose}<-12,12,1>Transpose (semitones)
slider9:${Math.round(tuner.dryWetMix)}<0,100,1>Mix Dry/Wet (%)
slider10:${Math.round(tuner.inputGateDb)}<-60,-10,1>Input Gate (dB)
slider11:${inputIdx}<0,2,1{Alto / Tenor,Soprano,Baritone / Bass}>Vocal Range
slider12:${refHz}<415,465,0.5>Reference Pitch A4 (Hz)
slider13:${tuner.outputGainDb.toFixed(1)}<-12,12,0.5>Output Gain (dB)
slider14:${tuner.bypass ? 1 : 0}<0,1,1{Active,Bypass}>Bypass
slider15:${sibPct}<0,100,1>Sibilant Guard (%)
slider16:${corrOn}<0,1,1{OFF,ON}>Correction Switch
slider17:${corrPct}<1,100,1>Correction (%)
slider18:${transMs}<0.1,800,0.1>Note Transition (ms)
slider19:${tolCents}<0,100,1>Tolerance Cents (0=Off)
slider20:${tolTime}<0,500,1>Tolerance Time ms (0=Off)
slider21:${linkOn}<0,1,1{Off,Linked}>Link Speed & Transition
slider22:${vibOn}<0,1,1{OFF,ON}>Vibrato Switch
slider23:${formantOn}<0,1,1{Non-Corrected,Corrected}>Formant Mode

in_pin:left input
in_pin:right input
out_pin:left output
out_pin:right output

@init
ext_noinit = 1;
ext_nodenorm = 1;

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

// Real-time formant spectral tilt compensation filter (exact unity when unshifted)
fmt_z1_l = 0; fmt_z2_l = 0; fmt_z1_r = 0; fmt_z2_r = 0;
fmt_b0 = 1; fmt_b1 = 0; fmt_b2 = 0; fmt_a1 = 0; fmt_a2 = 0;
fmt_last_gain = 999;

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
cand_hold_sec = 0;
trans_timer_sec = 0;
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
prev_speed = -1;
prev_trans = -1;
last_mouse_cap = 0;
drag_id = 0;
drag_start_y = 0;
drag_start_val = 0;
last_click_time = 0;
last_click_id = -1;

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
sib_guard = ${(sibPct * 0.01).toFixed(2)};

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

function update_formant_tilt(shift_st, enabled) local(gain_db, A, w0, cw, alpha, sa, ia0) (
  gain_db = enabled ? max(-8.0, min(8.0, -shift_st * 1.15)) : 0.0;
  abs(gain_db - fmt_last_gain) > 0.15 ? (
    fmt_last_gain = gain_db;
    abs(gain_db) < 0.08 ? (
      fmt_b0 = 1; fmt_b1 = 0; fmt_b2 = 0; fmt_a1 = 0; fmt_a2 = 0;
    ) : (
      A = pow(10.0, gain_db / 40.0);
      w0 = 2.0 * $pi * 1650.0 / srate;
      cw = cos(w0);
      alpha = sin(w0) * 0.5 * sqrt((A + 1.0 / A) * 0.5 + 2.0);
      sa = 2.0 * sqrt(A) * alpha;
      ia0 = 1.0 / ((A + 1.0) - (A - 1.0) * cw + sa);
      fmt_b0 = (A * ((A + 1.0) + (A - 1.0) * cw + sa)) * ia0;
      fmt_b1 = (-2.0 * A * ((A - 1.0) + (A + 1.0) * cw)) * ia0;
      fmt_b2 = (A * ((A + 1.0) + (A - 1.0) * cw - sa)) * ia0;
      fmt_a1 = (2.0 * ((A - 1.0) - (A + 1.0) * cw)) * ia0;
      fmt_a2 = ((A + 1.0) - (A - 1.0) * cw - sa) * ia0;
    );
  );
);

function apply_scale_preset(r, sc) local(i) (
  i = 0;
  loop(12, scale_mask[i] = 0; i += 1; );
  sc == 0 ? (
    i = 0; loop(12, scale_mask[i] = 1; i += 1; );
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

function sync_params() (
  cur_root = floor(slider1 + 0.5);
  cur_scale = floor(slider2 + 0.5);
  (prev_root >= 0 && (cur_root != prev_root || cur_scale != prev_scale)) ? (
    apply_scale_preset(cur_root, cur_scale);
  );
  prev_root = cur_root;
  prev_scale = cur_scale;

  slider21 > 0.5 && prev_speed >= 0 ? (
    abs(slider3 - prev_speed) > 0.001 && abs(slider18 - prev_trans) <= 0.001 ? (
      slider18 = slider3;
    ) : abs(slider18 - prev_trans) > 0.001 && abs(slider3 - prev_speed) <= 0.001 ? (
      slider3 = slider18;
    );
  );
  prev_speed = slider3;
  prev_trans = slider18;

  speed_ms = max(0.1, min(800.0, slider3));
  trans_ms = max(0.1, min(800.0, slider18));
  humanize_amt = slider4 * 0.01;
  flex_amt = slider5 * 0.01;
  vib_disp_pct = max(0.0, min(200.0, slider6));
  vib_on = slider22 > 0.5 ? 1 : 0;
  vib_pct = vib_on ? (vib_disp_pct - 100.0) : 0.0;
  vib_rate = slider7;
  transpose_st = slider8;
  wet_mix = slider14 > 0.5 ? 0.0 : (slider9 * 0.01);
  gate_db = slider10;
  out_lin = pow(10.0, slider13 / 20.0);
  ref_hz = max(400.0, min(480.0, slider12));
  sib_guard = max(0.0, min(1.0, slider15 * 0.01));
  corr_on = (slider16 > 0.5 ? 1 : 0);
  corr_amt = max(0.01, min(1.0, slider17 * 0.01));
  tol_cents = max(0.0, min(100.0, slider19));
  tol_time_sec = max(0.0, min(0.5, slider20 * 0.001));
  link_on = (slider21 > 0.5 ? 1 : 0);
  formant_on = (slider23 > 0.5 ? 1 : 0);

  slider11 == 1 ? (
    min_freq = 155; max_freq = 1100;
  ) : slider11 == 2 ? (
    min_freq = 68; max_freq = 440;
  ) : (
    min_freq = 92; max_freq = 740;
  );
  min_freq = max(40.0, min_freq);
  max_freq = max(min_freq + 50.0, max_freq);
  update_bp_coeffs(min_freq, max_freq);
);

function quantize_midi(mf) local(base, c, pc, d, best, mind, any_on) (
  any_on = 0;
  c = 0;
  loop(12, scale_mask[c] > 0.5 ? ( any_on = 1; ); c += 1; );
  !any_on ? (
    floor(mf + 0.5);
  ) : (
    base = floor(mf + 0.5);
    best = base;
    mind = 9999;
    c = base - 12;
    loop(25,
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

  best_d = 0;
  act_voiced && t0 >= 20 ? (
    srch = min(10, floor(t0 * 0.15));
    pstep = max(1, floor(t0 / 24));
    rb = write_idx - floor(act_delay + 0.5);
    cb = write_idx - floor(raw_cand + 0.5);
    best_c = -2;
    d = -srch;
    loop(srch * 2 + 1,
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

function set_scale_str(sc) (
  sc == 0 ? strcpy(#sstr, "Chromatic") :
  sc == 1 ? strcpy(#sstr, "Major") :
  sc == 2 ? strcpy(#sstr, "Minor") :
  sc == 3 ? strcpy(#sstr, "Harm Min") :
  sc == 4 ? strcpy(#sstr, "Mel Min") :
  sc == 5 ? strcpy(#sstr, "Dorian") :
  sc == 6 ? strcpy(#sstr, "Phrygian") :
  sc == 7 ? strcpy(#sstr, "Min Pent") :
  strcpy(#sstr, "Maj Pent");
);

function set_range_str(rg) (
  rg == 1 ? strcpy(#rstr, "Soprano") :
  rg == 2 ? strcpy(#rstr, "Bass/Bar") :
  strcpy(#rstr, "Alto/Ten");
);

function draw_knob(id, cx, cy, rad, val, vmin, vmax, def_v, step_v, lbl, valstr, active_col) local(norm, ang, px, py, clicked, hovering, tw, th, a0, a1, s_i, aa, x1, y1, x2, y2, now_t, ret, sens, wstep) (
  ret = val;
  norm = 0.0;
  vmax > vmin ? ( norm = max(0.0, min(1.0, (val - vmin) / (vmax - vmin))); );
  // Track dots
  s_i = 0;
  loop(25,
    aa = (-135.0 + (s_i / 24.0) * 270.0 - 90.0) * $pi / 180.0;
    (s_i / 24.0 <= norm && active_col) ? gfx_set(0.52, 0.66, 0.61, 1) : gfx_set(0.24, 0.27, 0.26, 1);
    x1 = cx + cos(aa) * (rad + 3);
    y1 = cy + sin(aa) * (rad + 3);
    x2 = cx + cos(aa) * (rad + 6);
    y2 = cy + sin(aa) * (rad + 6);
    gfx_line(x1, y1, x2, y2, 1);
    s_i += 1;
  );
  // Knob cap
  gfx_set(0.15, 0.17, 0.165, 1);
  gfx_circle(cx, cy, rad, 1, 1);
  drag_id == id ? gfx_set(0.52, 0.66, 0.61, 1) : gfx_set(0.30, 0.34, 0.32, 1);
  gfx_circle(cx, cy, rad, 0, 1);
  // Pointer line
  ang = (-135.0 + norm * 270.0 - 90.0) * $pi / 180.0;
  px = cx + cos(ang) * (rad - 4);
  py = cy + sin(ang) * (rad - 4);
  active_col ? gfx_set(0.92, 0.93, 0.91, 1) : gfx_set(0.45, 0.49, 0.47, 1);
  gfx_line(cx + cos(ang) * (rad * 0.32), cy + sin(ang) * (rad * 0.32), px, py, 1);

  // Label above
  strlen(lbl) > 0 ? (
    gfx_setfont(2, "Arial", 10, 'b');
    gfx_set(0.68, 0.72, 0.70, 1);
    gfx_measurestr(lbl, tw, th);
    gfx_x = cx - tw * 0.5; gfx_y = cy - rad - 20;
    gfx_drawstr(lbl);
  );

  // Value readout below
  gfx_setfont(2, "Arial", 11);
  active_col ? gfx_set(0.62, 0.75, 0.69, 1) : gfx_set(0.50, 0.54, 0.52, 1);
  gfx_measurestr(valstr, tw, th);
  gfx_x = cx - tw * 0.5; gfx_y = cy + rad + 8;
  gfx_drawstr(valstr);

  // Mouse interaction (drag vertical over dial/readout, wheel adjusts, double-click resets)
  hovering = (mouse_x >= cx - rad - 10) && (mouse_x <= cx + rad + 10) && (mouse_y >= cy - rad - 8) && (mouse_y <= cy + rad + 24);
  clicked = (mouse_cap & 1) && !(last_mouse_cap & 1);

  (clicked && hovering) ? (
    now_t = time_precise();
    (last_click_id == id && (now_t - last_click_time) < 0.32) ? (
      last_click_id = -1;
      drag_id = 0;
      ret = def_v;
    ) : (
      last_click_id = id;
      last_click_time = now_t;
      drag_id = id;
      drag_start_y = mouse_y;
      drag_start_val = val;
    );
  );

  (drag_id == id && (mouse_cap & 1) && !clicked) ? (
    sens = 145.0;
    (mouse_cap & 8) ? ( sens = 480.0; );
    a0 = (drag_start_y - mouse_y) / sens;
    a1 = max(vmin, min(vmax, drag_start_val + a0 * (vmax - vmin)));
    step_v > 0 ? ( a1 = floor(a1 / step_v + 0.5) * step_v; );
    ret = max(vmin, min(vmax, a1));
  );

  (hovering && mouse_wheel != 0 && drag_id == 0) ? (
    wstep = (vmax - vmin) * 0.025;
    (step_v > 0 && wstep < step_v) ? ( wstep = step_v; );
    (mouse_cap & 8) ? ( wstep = (step_v > 0 ? step_v : wstep * 0.25); );
    a1 = val + (mouse_wheel > 0 ? wstep : -wstep);
    a1 = max(vmin, min(vmax, a1));
    step_v > 0 ? ( a1 = floor(a1 / step_v + 0.5) * step_v; );
    ret = max(vmin, min(vmax, a1));
    mouse_wheel = 0;
  );

  ret;
);

function draw_toggle_btn(bx, by, bw, bh, lbl, active) local(hit, tw, th) (
  active ? gfx_set(0.35, 0.50, 0.45, 1) : gfx_set(0.18, 0.21, 0.20, 1);
  gfx_rect(bx, by, bw, bh);
  active ? gfx_set(0.55, 0.70, 0.64, 1) : gfx_set(0.32, 0.36, 0.34, 1);
  gfx_line(bx, by, bx + bw, by); gfx_line(bx, by + bh, bx + bw, by + bh);
  gfx_line(bx, by, bx, by + bh); gfx_line(bx + bw, by, bx + bw, by + bh);
  gfx_setfont(2, "Arial", 10, 'b');
  active ? gfx_set(0.95, 0.96, 0.94, 1) : gfx_set(0.68, 0.72, 0.70, 1);
  gfx_measurestr(lbl, tw, th);
  gfx_x = bx + (bw - tw) * 0.5; gfx_y = by + (bh - th) * 0.5;
  gfx_drawstr(lbl);
  hit = (mouse_cap & 1) && !(last_mouse_cap & 1) && mouse_x >= bx && mouse_x <= bx + bw && mouse_y >= by && mouse_y <= by + bh;
  hit;
);

// Initialize derived DSP parameters immediately so @sample never sees zeros
sync_params();

@slider
sync_params();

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

  gate_open && rms >= 0.001 && bp_energy >= raw_energy * 0.12 && half_energy >= bp_energy * 0.08 && sec_half_energy >= bp_energy * 0.08 ? (
    min_tau = max(4, floor(srate / max_freq));
    max_tau = min(half_len - 2, ceil(srate / min_freq));
    max_tau > min_tau ? (
      run_sum = 0;
      cmndf_buf[0] = 1.0;
      diff_buf[0] = 0.0;
      tau = 1;
      n_coarse = half_len * 0.5;
      loop(max_tau + 1,
        acc = 0;
        i = 0;
        loop(n_coarse,
          d = ana_lin[i] - ana_lin[i + tau];
          acc += d * d;
          i += 2;
        );
        diff_buf[tau] = acc;
        run_sum += acc;
        cmndf_buf[tau] = (run_sum > 0.000000000001 ? (acc * tau) / run_sum : 1.0);
        tau += 1;
      );

      has_prev = last_voiced_midi > 0 && unvoiced_cnt <= 6;
      steady_amp = has_prev && rms > last_rms * 0.55 && rms < last_rms * 1.8;
      best_tau = -1;
      best_score = -999999;
      top_emit_midi = 0;
      top_emit_score = -999999;
      inv_ln2 = 1.0 / log(2.0);
      log_tmin = log(min_tau) * inv_ln2;

      tau = min_tau;
      loop(max_tau - min_tau + 1,
        cv = cmndf_buf[tau];
        cv < 0.45 && cv <= cmndf_buf[tau - 1] && cv <= cmndf_buf[tau + 1] ? (
          emit = (1.0 - cv) * 2.6 - 0.08 * (log(tau) * inv_ln2 - log_tmin);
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
        det_freq = 440.0 * pow(2.0, (out_midi - 69.0) / 12.0);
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
      total_shift = max(-12, min(12, cur_shift + transpose_st));
      target_ratio = pow(2.0, total_shift / 12.0);
      update_formant_tilt(total_shift, formant_on && corr_on);
    ) : (
      locked_midi = -1; cand_midi = -1; cand_streak = 0; cand_hold_sec = 0; trans_timer_sec = 0;
      hangover_cnt = 0; note_age_sec = 0; act_voiced = 0;
      cur_shift *= exp(-dt_sec / 0.018);
      target_ratio = pow(2.0, max(-12, min(12, cur_shift)) / 12.0);
      update_formant_tilt(0, 0);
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
      locked_midi = q_midi; cand_midi = -1; cand_streak = 0; cand_hold_sec = 0; trans_timer_sec = 0;
      note_age_sec = 0; cur_shift *= 0.25;
    ) : q_midi != locked_midi ? (
      dist_cents = abs(det_midi - locked_midi) * 100.0;
      q_midi == cand_midi ? ( cand_streak += 1; cand_hold_sec += dt_sec; ) : ( cand_midi = q_midi; cand_streak = 1; cand_hold_sec = dt_sec; );
      cents_ok = tol_cents <= 0.0 || dist_cents >= tol_cents || dist_cents > 150.0;
      time_ok = tol_time_sec <= 0.0 || cand_hold_sec >= tol_time_sec;
      cents_ok && time_ok ? (
        locked_midi = q_midi; cand_midi = -1; cand_streak = 0; cand_hold_sec = 0;
        note_age_sec = 0; trans_timer_sec = max(0.0, trans_ms * 0.001);
      ) : note_age_sec += dt_sec;
    ) : (
      cand_midi = -1; cand_streak = 0; cand_hold_sec = 0; note_age_sec += dt_sec;
    );

    diff_semis = locked_midi - det_midi;
    cent_err = -diff_semis * 100.0;

    corr_scale = corr_on ? corr_amt : 0.0;
    strength = corr_scale;
    flex_amt > 0.005 ? (
      nd = min(1.0, abs(diff_semis) / 0.5);
      strength *= 1.0 - flex_amt * 0.65 * (nd * nd * (3.0 - 2.0 * nd));
    );
    humanize_amt > 0.005 && note_age_sec > 0.15 ? (
      strength *= 1.0 - humanize_amt * 0.55 * min(1.0, (note_age_sec - 0.15) / 0.45);
    );

    target_shift = diff_semis * strength;
    vib_off = 0.0;
    corr_on && vib_pct < -0.5 ? (
      supp = min(1.0, abs(vib_pct) * 0.01);
      target_shift += (diff_semis * corr_scale - target_shift) * supp * 0.85;
    ) : corr_on && vib_pct > 0.5 ? (
      add_a = min(1.0, vib_pct * 0.01);
      onset_g = max(0.0, min(1.0, (note_age_sec - 0.18) / 0.22));
      vib_phase += 2.0 * $pi * vib_rate * dt_sec;
      vib_phase >= 2.0 * $pi ? vib_phase -= 2.0 * $pi;
      vib_off = sin(vib_phase) * (add_a * 0.45) * onset_g;
    );

    in_trans = trans_timer_sec > 0.0;
    active_ms = in_trans ? trans_ms : speed_ms;
    in_trans ? trans_timer_sec = max(0.0, trans_timer_sec - dt_sec);

    !corr_on ? (
      cur_shift *= exp(-dt_sec / 0.012);
    ) : active_ms <= 0.5 && vib_pct >= 0 ? (
      cur_shift = target_shift;
    ) : (
      tau_sec = max(0.001, active_ms * 0.001);
      vib_pct < -0.5 && !in_trans ? tau_sec = max(0.001, tau_sec * (1.0 - min(1.0, abs(vib_pct) * 0.01) * 0.88));
      cur_shift += (target_shift - cur_shift) * (1.0 - exp(-dt_sec / tau_sec));
    );

    total_shift = max(-12.0, min(12.0, cur_shift + vib_off + transpose_st));
    target_ratio = pow(2.0, total_shift / 12.0);
    update_formant_tilt(total_shift, formant_on);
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

  // Apply formant tilt compensation on wet shifted signal
  fmt_l = fmt_b0 * wet_l + fmt_z1_l;
  fmt_z1_l = fmt_b1 * wet_l - fmt_a1 * fmt_l + fmt_z2_l;
  fmt_z2_l = fmt_b2 * wet_l - fmt_a2 * fmt_l;
  fmt_r = fmt_b0 * wet_r + fmt_z1_r;
  fmt_z1_r = fmt_b1 * wet_r - fmt_a1 * fmt_r + fmt_z2_r;
  fmt_z2_r = fmt_b2 * wet_r - fmt_a2 * fmt_r;

  dry_idx = (write_idx - nom_delay) & ring_mask;
  dry_dl = ring_l[dry_idx];
  dry_dr = ring_r[dry_idx];
  eff_wet = wet_mix * (1.0 - sib_bypass);
  spl0 = (dry_dl * (1.0 - eff_wet) + fmt_l * eff_wet) * out_lin;
  spl1 = (dry_dr * (1.0 - eff_wet) + fmt_r * eff_wet) * out_lin;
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

@gfx 760 400
!(mouse_cap & 1) && drag_id > 0 ? (
  drag_id = 0;
  sliderchange(-1);
);

// Calm matte graphite & dusty sage embedded REAPER interface
gfx_set(0.11, 0.13, 0.125, 1);
gfx_rect(0, 0, gfx_w, gfx_h);

// Row 1: Header Bar (Interactive Key, Scale, Range, Bypass)
gfx_set(0.145, 0.165, 0.158, 1);
gfx_rect(0, 0, gfx_w, 40);
gfx_set(0.22, 0.25, 0.24, 1);
gfx_line(0, 40, gfx_w, 40);

gfx_setfont(1, "Arial", 12, 'b');
gfx_set(0.52, 0.66, 0.61, 1);
gfx_x = 14; gfx_y = 13;
gfx_drawstr("BRAVOUA");
gfx_set(0.88, 0.90, 0.89, 1);
gfx_x = 80; gfx_y = 13;
gfx_drawstr("| VOKALTUNE");

// Key selector button
set_note_str(floor(slider1 + 0.5));
sprintf(#btn_key, "KEY: %s", #nstr);
draw_toggle_btn(195, 8, 76, 24, #btn_key, 1) ? (
  slider1 = (floor(slider1 + 0.5) + 1) % 12;
  slider_automate(slider1);
  sliderchange(slider1);
  sliderchange(-1);
  sync_params();
);

// Scale selector button
set_scale_str(floor(slider2 + 0.5));
sprintf(#btn_sc, "%s", #sstr);
draw_toggle_btn(279, 8, 108, 24, #btn_sc, 1) ? (
  slider2 = (floor(slider2 + 0.5) + 1) % 9;
  slider_automate(slider2);
  sliderchange(slider2);
  sliderchange(-1);
  sync_params();
);

// Vocal Range selector button
set_range_str(floor(slider11 + 0.5));
draw_toggle_btn(395, 8, 86, 24, #rstr, 0) ? (
  slider11 = (floor(slider11 + 0.5) + 1) % 3;
  slider_automate(slider11);
  sliderchange(slider11);
  sliderchange(-1);
  sync_params();
);

// Bypass button
draw_toggle_btn(gfx_w - 102, 8, 88, 24, slider14 > 0.5 ? "BYPASS ON" : "ACTIVE", slider14 < 0.5) ? (
  slider14 = (slider14 > 0.5 ? 0 : 1);
  slider_automate(slider14);
  sliderchange(slider14);
  sliderchange(-1);
  sync_params();
);

// Unified background with subtle vertical hairlines separating Left / Meter / Right
gfx_set(0.20, 0.23, 0.22, 1);
gfx_line(332, 56, 332, 246);
gfx_line(564, 56, 564, 246);
gfx_line(12, 260, gfx_w - 12, 260);

// ---- LEFT PANEL ----
sprintf(#s_spd, "%.1f ms", slider3);
new_v = draw_knob(1, 64, 110, 28, slider3, 0.1, 800, 18, 0.1, "SPEED", #s_spd, 1);
abs(new_v - slider3) > 0.001 ? (
  slider3 = new_v;
  slider21 > 0.5 ? ( slider18 = new_v; slider_automate(slider18); sliderchange(slider18); );
  slider_automate(slider3);
  sliderchange(slider3);
  sync_params();
);

// Tolerance Cents
slider19 <= 0.5 ? strcpy(#s_tc, "Off") : sprintf(#s_tc, "%dc", floor(slider19 + 0.5));
new_v = draw_knob(2, 140, 100, 18, slider19, 0, 100, 0, 1, "TOL C", #s_tc, slider19 > 0.5);
abs(new_v - slider19) > 0.001 ? (
  slider19 = new_v;
  slider_automate(slider19);
  sliderchange(slider19);
  sync_params();
);

// Tolerance Time
slider20 <= 0.5 ? strcpy(#s_tt, "Off") : sprintf(#s_tt, "%dms", floor(slider20 + 0.5));
new_v = draw_knob(3, 196, 100, 18, slider20, 0, 500, 0, 5, "TOL T", #s_tt, slider20 > 0.5);
abs(new_v - slider20) > 0.001 ? (
  slider20 = new_v;
  slider_automate(slider20);
  sliderchange(slider20);
  sync_params();
);

// LINK button
draw_toggle_btn(138, 148, 60, 20, "LINK", slider21 > 0.5) ? (
  slider21 = (slider21 > 0.5 ? 0 : 1);
  slider21 > 0.5 ? ( slider18 = slider3; slider_automate(slider18); sliderchange(slider18); );
  slider_automate(slider21);
  sliderchange(slider21);
  sliderchange(-1);
  sync_params();
);

// NOTE TRANSITION knob
sprintf(#s_trn, "%.1f ms", slider18);
new_v = draw_knob(4, 272, 110, 28, slider18, 0.1, 800, 40, 0.1, "TRANSITION", #s_trn, 1);
abs(new_v - slider18) > 0.001 ? (
  slider18 = new_v;
  slider21 > 0.5 ? ( slider3 = new_v; slider_automate(slider3); sliderchange(slider3); );
  slider_automate(slider18);
  sliderchange(slider18);
  sync_params();
);

// VIBRATO bar (ON toggle + 0-200% slider)
gfx_set(0.22, 0.25, 0.24, 1);
gfx_line(22, 188, 316, 188);
draw_toggle_btn(24, 204, 62, 24, slider22 > 0.5 ? "VIB ON" : "VIB OFF", slider22 > 0.5) ? (
  slider22 = (slider22 > 0.5 ? 0 : 1);
  slider_automate(slider22);
  sliderchange(slider22);
  sliderchange(-1);
  sync_params();
);

// Horizontal Vibrato Slider (0..200%)
vsx = 98; vsy = 214; vsw = 158; vsh = 6;
gfx_set(0.08, 0.095, 0.09, 1);
gfx_rect(vsx, vsy, vsw, vsh);
vnorm = max(0.0, min(1.0, slider6 / 200.0));
gfx_set(slider22 > 0.5 ? 0.52 : 0.30, slider22 > 0.5 ? 0.66 : 0.34, slider22 > 0.5 ? 0.61 : 0.32, 1);
gfx_rect(vsx, vsy, vsw * vnorm, vsh);
// Center 100% tick
gfx_set(0.75, 0.78, 0.76, 1);
gfx_line(vsx + vsw * 0.5, vsy - 4, vsx + vsw * 0.5, vsy + vsh + 4);
// Thumb
thx = vsx + vsw * vnorm;
gfx_set(0.90, 0.92, 0.90, 1);
gfx_rect(thx - 4, vsy - 5, 8, vsh + 10);
// Mouse drag on vibrato slider (locked when VIB OFF; double-click resets to 100%)
(slider22 > 0.5 && (mouse_cap & 1) && !(last_mouse_cap & 1) && mouse_x >= vsx - 6 && mouse_x <= vsx + vsw + 6 && mouse_y >= vsy - 10 && mouse_y <= vsy + vsh + 10) ? (
  now_vt = time_precise();
  (last_click_id == 50 && (now_vt - last_click_time) < 0.32) ? (
    last_click_id = -1;
    drag_id = 0;
    slider6 = 100;
    slider_automate(slider6);
    sliderchange(slider6);
    sliderchange(-1);
    sync_params();
  ) : (
    last_click_id = 50;
    last_click_time = now_vt;
    drag_id = 50;
  );
);
(slider22 > 0.5 && drag_id == 50 && (mouse_cap & 1)) ? (
  slider6 = max(0, min(200, floor(((mouse_x - vsx) / vsw) * 200 + 0.5)));
  slider_automate(slider6);
  sliderchange(slider6);
  sync_params();
);
gfx_setfont(2, "Arial", 11, 'b');
gfx_set(0.76, 0.80, 0.78, 1);
gfx_x = 266; gfx_y = 209;
slider22 > 0.5 ? gfx_printf("%d%%", floor(slider6 + 0.5)) : gfx_drawstr("100%");

// ---- CENTER: CIRCULAR PITCH METER + IN/OUT ----
cx = 448;
cy = 150;
gfx_set(0.085, 0.10, 0.095, 1);
gfx_circle(cx, cy, 78, 1, 1);
gfx_set(0.22, 0.25, 0.24, 1);
gfx_circle(cx, cy, 78, 0, 1);

seg_n = 36;
half_n = seg_n * 0.5;
lit_n = (disp_detected ? floor((abs(disp_cents) / 100.0) * half_n + 0.5) : 0);
si = 0;
loop(seg_n,
  ang = (-130 + (si + 0.5) * (260.0 / seg_n) - 90) * $pi / 180.0;
  is_r = si >= half_n;
  dist = (is_r ? (si - half_n + 1) : (half_n - si));
  is_lit = disp_detected && ((disp_cents > 2 && is_r && dist <= lit_n) || (disp_cents < -2 && !is_r && dist <= lit_n));
  is_lit ? (
    (abs(disp_cents) > 38 || slider14 > 0.5 || slider16 < 0.5) ? gfx_set(0.77, 0.64, 0.48, 1) : gfx_set(0.52, 0.66, 0.61, 1);
  ) : (
    gfx_set(0.20, 0.23, 0.22, 1);
  );
  x1 = cx + cos(ang) * 58; y1 = cy + sin(ang) * 58;
  x2 = cx + cos(ang) * 72; y2 = cy + sin(ang) * 72;
  gfx_line(x1, y1, x2, y2, 1);
  si += 1;
);

gfx_setfont(3, "Arial", 36, 'b');
disp_detected ? (
  (slider14 > 0.5 || slider16 < 0.5) ? gfx_set(0.77, 0.64, 0.48, 1) : gfx_set(0.62, 0.75, 0.69, 1);
  pc = ((disp_midi % 12) + 12) % 12;
  set_note_str(pc);
  gfx_measurestr(#nstr, tw, th);
  gfx_x = cx - tw * 0.5; gfx_y = cy - th * 0.5 - 6;
  gfx_drawstr(#nstr);
  gfx_setfont(2, "Arial", 11);
  gfx_set(0.62, 0.66, 0.64, 1);
  sprintf(#cstr, "%+dc", disp_cents);
  gfx_measurestr(#cstr, tw, th);
  gfx_x = cx - tw * 0.5; gfx_y = cy + 24;
  gfx_drawstr(#cstr);
) : (
  gfx_set(0.40, 0.44, 0.42, 1);
  gfx_x = cx - 8; gfx_y = cy - 18;
  gfx_drawstr("-");
);

// IN / OUT vertical meters
mx_l = cx - 106; mx_r = cx + 96;
mt = 78; mh = 144;
gfx_set(0.08, 0.095, 0.09, 1);
gfx_rect(mx_l, mt, 10, mh);
gfx_rect(mx_r, mt, 10, mh);
in_h = min(1.0, max(0.0, (20 * log10(max(0.001, in_env)) + 60) / 60)) * mh;
out_h = min(1.0, max(0.0, (20 * log10(max(0.001, out_env)) + 60) / 60)) * mh;
gfx_set(0.77, 0.64, 0.48, 1);
gfx_rect(mx_l + 1, mt + mh - in_h, 8, in_h);
gfx_set(0.52, 0.66, 0.61, 1);
gfx_rect(mx_r + 1, mt + mh - out_h, 8, out_h);

// ---- RIGHT PANEL: CORRECTION ON + % + FORMANT ----
draw_toggle_btn(584, 64, 62, 22, slider16 > 0.5 ? "ON" : "OFF", slider16 > 0.5) ? (
  slider16 = (slider16 > 0.5 ? 0 : 1);
  slider_automate(slider16);
  sliderchange(slider16);
  sliderchange(-1);
  sync_params();
);

gfx_setfont(2, "Arial", 10, 'b');
gfx_set(0.76, 0.80, 0.78, 1);
gfx_x = 656; gfx_y = 69;
gfx_drawstr("CORRECTION");

sprintf(#s_cor, "%d%%", floor(slider17 + 0.5));
new_v = draw_knob(5, 659, 134, 30, slider17, 1, 100, 100, 1, "", #s_cor, slider16 > 0.5);
abs(new_v - slider17) > 0.001 ? (
  slider17 = new_v;
  slider_automate(slider17);
  sliderchange(slider17);
  sync_params();
);

draw_toggle_btn(584, 206, 150, 26, slider23 > 0.5 ? "FORMANT: Corrected" : "FORMANT: Non-Corr", slider23 > 0.5) ? (
  slider23 = (slider23 > 0.5 ? 0 : 1);
  slider_automate(slider23);
  sliderchange(slider23);
  sliderchange(-1);
  sync_params();
);

// ---- ROW 2: SECONDARY INTERACTIVE KNOB STRIP ----
ky2 = 304;
sprintf(#s_flx, "%d%%", floor(slider5 + 0.5));
new_v = draw_knob(6, 58, ky2, 18, slider5, 0, 100, 30, 1, "FLEX", #s_flx, 1);
abs(new_v - slider5) > 0.001 ? ( slider5 = new_v; slider_automate(slider5); sliderchange(slider5); sync_params(); );

sprintf(#s_hum, "%d%%", floor(slider4 + 0.5));
new_v = draw_knob(7, 148, ky2, 18, slider4, 0, 100, 25, 1, "HUMAN", #s_hum, 1);
abs(new_v - slider4) > 0.001 ? ( slider4 = new_v; slider_automate(slider4); sliderchange(slider4); sync_params(); );

sprintf(#s_sib, "%d%%", floor(slider15 + 0.5));
new_v = draw_knob(8, 238, ky2, 18, slider15, 0, 100, 85, 1, "SIB GUARD", #s_sib, 1);
abs(new_v - slider15) > 0.001 ? ( slider15 = new_v; slider_automate(slider15); sliderchange(slider15); sync_params(); );

sprintf(#s_gat, "%d dB", floor(slider10 + 0.5));
new_v = draw_knob(9, 328, ky2, 18, slider10, -60, -10, -38, 1, "GATE", #s_gat, 1);
abs(new_v - slider10) > 0.001 ? ( slider10 = new_v; slider_automate(slider10); sliderchange(slider10); sync_params(); );

sprintf(#s_mix, "%d%%", floor(slider9 + 0.5));
new_v = draw_knob(10, 418, ky2, 18, slider9, 0, 100, 100, 1, "MIX", #s_mix, 1);
abs(new_v - slider9) > 0.001 ? ( slider9 = new_v; slider_automate(slider9); sliderchange(slider9); sync_params(); );

sprintf(#s_trp, "%+d st", floor(slider8 + 0.5));
new_v = draw_knob(11, 508, ky2, 18, slider8, -12, 12, 0, 1, "TRANS", #s_trp, 1);
abs(new_v - slider8) > 0.001 ? ( slider8 = new_v; slider_automate(slider8); sliderchange(slider8); sync_params(); );

sprintf(#s_ref, "%.1f", slider12);
new_v = draw_knob(12, 598, ky2, 18, slider12, 415, 465, 440, 0.5, "REF Hz", #s_ref, 1);
abs(new_v - slider12) > 0.001 ? ( slider12 = new_v; slider_automate(slider12); sliderchange(slider12); sync_params(); );

sprintf(#s_out, "%+.1fdB", slider13);
new_v = draw_knob(13, 692, ky2, 18, slider13, -12, 12, 0, 0.5, "OUT", #s_out, 1);
abs(new_v - slider13) > 0.001 ? ( slider13 = new_v; slider_automate(slider13); sliderchange(slider13); sync_params(); );

// ---- BOTTOM: INTERACTIVE 12-NOTE SCALE MASK BAR ----
ky = gfx_h - 46;
kh = 34;
kw = (gfx_w - 28) / 12;
ni = 0;
loop(12,
  kx = 14 + ni * kw;
  on = scale_mask[ni] > 0.5;
  ((mouse_cap & 1) && !(last_mouse_cap & 1) && mouse_x >= kx && mouse_x < kx + kw - 2 && mouse_y >= ky && mouse_y <= ky + kh) ? (
    scale_mask[ni] = (on ? 0 : 1);
    on = !on;
  );
  on ? (
    ni == floor(slider1 + 0.5) ? gfx_set(0.52, 0.66, 0.61, 1) : gfx_set(0.28, 0.38, 0.35, 1);
  ) : (
    gfx_set(0.16, 0.18, 0.175, 1);
  );
  gfx_rect(kx, ky, kw - 3, kh);
  gfx_setfont(2, "Arial", 11, 'b');
  (on && ni == floor(slider1 + 0.5)) ? gfx_set(0.08, 0.10, 0.095, 1) : (on ? gfx_set(0.88, 0.91, 0.89, 1) : gfx_set(0.45, 0.49, 0.47, 1));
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
 * Generates a working REAPER .RfxChain referencing the complete BravoUA
 * JSFX suite placed in REAPER/Effects/BravoUA/.
 */
export function generateReaperFxChain(
  tuner: TunerSettings,
  mastering: MasteringChainSettings
): string {
  const pad64 = (vals: Array<string | number>): string => {
    const out = vals.map(String);
    while (out.length < 64) out.push('-');
    return out.slice(0, 64).join(' ');
  };

  const root = Math.max(0, Math.min(11, Math.round(tuner.rootNote)));
  const scaleIdx = getScaleIndex(tuner.scaleId);
  const inputIdx = getInputTypeIndex(tuner.inputType);
  const transpose = Math.max(-12, Math.min(12, Math.round(tuner.transposeSemitones ?? 0)));
  const refHz = Math.max(415, Math.min(465, Number((tuner.referencePitchHz ?? 440).toFixed(1))));
  const speedMs = Math.max(0.1, Math.min(800, Number(Math.max(0.1, tuner.retuneSpeedMs).toFixed(1))));
  const transMs = Math.max(0.1, Math.min(800, Number(Math.max(0.1, tuner.noteTransitionMs ?? speedMs).toFixed(1))));
  const vibDisp = Math.max(0, Math.min(200, Math.round(100 + (tuner.vibratoControlPercent ?? 0))));
  const tunerSliders = pad64([
    root,
    scaleIdx,
    speedMs,
    Math.round(tuner.humanizePercent),
    Math.round(tuner.flexTunePercent),
    vibDisp,
    tuner.vibratoRateHz.toFixed(1),
    transpose,
    Math.round(tuner.dryWetMix),
    Math.round(tuner.inputGateDb),
    inputIdx,
    refHz,
    tuner.outputGainDb.toFixed(1),
    tuner.bypass ? 1 : 0,
    Math.round(tuner.sibilantGuard ?? 85),
    tuner.correctionEnabled !== false ? 1 : 0,
    Math.max(1, Math.min(100, Math.round(tuner.correctionPercent ?? 100))),
    transMs,
    Math.max(0, Math.min(100, Math.round(tuner.toleranceCents ?? 0))),
    Math.max(0, Math.min(500, Math.round(tuner.toleranceTimeMs ?? 0))),
    tuner.linkSpeedTransition ? 1 : 0,
    tuner.vibratoEnabled !== false ? 1 : 0,
    tuner.formantPreserve ? 1 : 0,
  ]);

  const deEsserSliders = pad64([
    Math.round(mastering.deEsserFreqHz),
    mastering.deEsserThresholdDb.toFixed(1),
    6,
    mastering.deEsserEnabled ? 0 : 1,
  ]);
  const eqSliders = pad64([
    Math.round(mastering.eqLowCutHz),
    mastering.eqPresenceDb.toFixed(1),
    mastering.eqAirDb.toFixed(1),
    mastering.eqEnabled ? 0 : 1,
  ]);
  const compSliders = pad64([
    mastering.compThresholdDb.toFixed(1),
    mastering.compRatio.toFixed(1),
    Math.round(mastering.compAttackMs),
    Math.round(mastering.compReleaseMs),
    0,
    mastering.compressorEnabled ? 0 : 1,
  ]);
  const satSliders = pad64([
    Math.round(mastering.saturationDrive),
    100,
    0,
    mastering.saturationEnabled ? 0 : 1,
  ]);
  const limSliders = pad64([
    0,
    mastering.limiterCeilingDb.toFixed(1),
    80,
    mastering.limiterEnabled ? 0 : 1,
  ]);

  return `// REAPER FX Chain generated by BravoUA
// Requires folder "BravoUA/" inside REAPER/Effects/
REQUIRED_CHANNELS 2
<JS "BravoUA/VokalTune_AutoTune.jsfx" "BravoUA - VokalTune Auto-Tune"
  ${tunerSliders}
>
<JS "BravoUA/BravoUA_DeEsser.jsfx" "BravoUA - De-Esser"
  ${deEsserSliders}
>
<JS "BravoUA/BravoUA_VocalEQ.jsfx" "BravoUA - Vocal EQ"
  ${eqSliders}
>
<JS "BravoUA/BravoUA_VocalComp.jsfx" "BravoUA - Vocal Compressor"
  ${compSliders}
>
<JS "BravoUA/BravoUA_WarmSat.jsfx" "BravoUA - Warm Saturator"
  ${satSliders}
>
<JS "BravoUA/BravoUA_MasterLimiter.jsfx" "BravoUA - Master Limiter"
  ${limSliders}
>
`;
}

/**
 * Generates a ReaScript (.lua) that inserts BravoUA - VokalTune JSFX
 * onto the selected vocal track (with automatic record arm & monitoring).
 */
export function generateReaperLuaScript(tuner: TunerSettings): string {
  const rootName = NOTE_NAMES_SHARP[tuner.rootNote] ?? 'C';
  const root = Math.max(0, Math.min(11, Math.round(tuner.rootNote)));
  const scaleIdx = getScaleIndex(tuner.scaleId);
  const speedMs = Math.max(0.1, Math.min(800, Number(Math.max(0.1, tuner.retuneSpeedMs).toFixed(1))));
  const transMs = Math.max(0.1, Math.min(800, Number(Math.max(0.1, tuner.noteTransitionMs ?? speedMs).toFixed(1))));
  const vibDisp = Math.max(0, Math.min(200, Math.round(100 + (tuner.vibratoControlPercent ?? 0))));

  return `-- BravoUA -> REAPER Auto-Setup Script (.lua)
-- 1. Place the "BravoUA" folder in REAPER/Effects/
-- 2. In REAPER: Actions -> Show action list -> New action -> Load ReaScript...

local track = reaper.GetSelectedTrack(0, 0)
if not track then
  reaper.ShowMessageBox("Виберіть вокальну доріжку у REAPER перед запуском скрипта.", "BravoUA", 0)
  return
end

reaper.Undo_BeginBlock()

reaper.SetMediaTrackInfo_Value(track, "I_RECARM", 1)
reaper.SetMediaTrackInfo_Value(track, "I_RECMON", 1)

local fxIndex = reaper.TrackFX_AddByName(track, "BravoUA/VokalTune_AutoTune.jsfx", false, -1)
if fxIndex < 0 then
  fxIndex = reaper.TrackFX_AddByName(track, "JS: BravoUA - VokalTune Auto-Tune", false, -1)
end
if fxIndex < 0 then
  fxIndex = reaper.TrackFX_AddByName(track, "VokalTune_AutoTune.jsfx", false, -1)
end

if fxIndex >= 0 then
  reaper.TrackFX_SetParam(track, fxIndex, 0, ${root}) -- Key
  reaper.TrackFX_SetParam(track, fxIndex, 1, ${scaleIdx}) -- Scale
  reaper.TrackFX_SetParam(track, fxIndex, 2, ${speedMs}) -- Speed ms
  reaper.TrackFX_SetParam(track, fxIndex, 3, ${Math.round(tuner.humanizePercent)}) -- Humanize %
  reaper.TrackFX_SetParam(track, fxIndex, 4, ${Math.round(tuner.flexTunePercent)}) -- Flex-Tune %
  reaper.TrackFX_SetParam(track, fxIndex, 5, ${vibDisp}) -- Vibrato % (100=Natural)
  reaper.TrackFX_SetParam(track, fxIndex, 6, ${tuner.vibratoRateHz.toFixed(1)}) -- Vibrato Rate (Hz)
  reaper.TrackFX_SetParam(track, fxIndex, 7, ${Math.round(tuner.transposeSemitones ?? 0)}) -- Transpose st
  reaper.TrackFX_SetParam(track, fxIndex, 8, ${Math.round(tuner.dryWetMix)}) -- Mix %
  reaper.TrackFX_SetParam(track, fxIndex, 9, ${Math.round(tuner.inputGateDb)}) -- Gate dB
  reaper.TrackFX_SetParam(track, fxIndex, 10, ${getInputTypeIndex(tuner.inputType)}) -- Vocal Range
  reaper.TrackFX_SetParam(track, fxIndex, 11, ${Math.max(415, Math.min(465, Number((tuner.referencePitchHz ?? 440).toFixed(1))))}) -- Reference A4 (Hz)
  reaper.TrackFX_SetParam(track, fxIndex, 12, ${tuner.outputGainDb.toFixed(1)}) -- Output Gain (dB)
  reaper.TrackFX_SetParam(track, fxIndex, 13, ${tuner.bypass ? 1 : 0}) -- Bypass
  reaper.TrackFX_SetParam(track, fxIndex, 14, ${Math.round(tuner.sibilantGuard ?? 85)}) -- Sibilant Guard %
  reaper.TrackFX_SetParam(track, fxIndex, 15, ${tuner.correctionEnabled !== false ? 1 : 0}) -- Correction ON
  reaper.TrackFX_SetParam(track, fxIndex, 16, ${Math.max(1, Math.min(100, Math.round(tuner.correctionPercent ?? 100)))}) -- Correction %
  reaper.TrackFX_SetParam(track, fxIndex, 17, ${transMs}) -- Note Transition ms
  reaper.TrackFX_SetParam(track, fxIndex, 18, ${Math.max(0, Math.min(100, Math.round(tuner.toleranceCents ?? 0)))}) -- Tolerance Cents
  reaper.TrackFX_SetParam(track, fxIndex, 19, ${Math.max(0, Math.min(500, Math.round(tuner.toleranceTimeMs ?? 0)))}) -- Tolerance Time ms
  reaper.TrackFX_SetParam(track, fxIndex, 20, ${tuner.linkSpeedTransition ? 1 : 0}) -- Link
  reaper.TrackFX_SetParam(track, fxIndex, 21, ${tuner.vibratoEnabled !== false ? 1 : 0}) -- Vibrato ON
  reaper.TrackFX_SetParam(track, fxIndex, 22, ${tuner.formantPreserve ? 1 : 0}) -- Formant Mode
  reaper.TrackFX_Show(track, fxIndex, 3) -- Open floating plugin UI
else
  reaper.ShowMessageBox(
    "Папку BravoUA ще не знайдено у теці Effects.\\nСкопіюйте її в Options -> Show REAPER resource path -> Effects/BravoUA, потім натисніть F5 у вікні FX.",
    "BravoUA",
    0
  )
end

reaper.Undo_EndBlock("Add BravoUA - VokalTune (${rootName})", -1)
`;
}
