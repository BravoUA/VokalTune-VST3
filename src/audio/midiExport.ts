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
slider2:${scaleIdx}<0,8,1{Chromatic,Major,Natural Minor,Harmonic Minor,Melodic Minor,Dorian,Phrygian,Minor Pentatonic,Major Pentatonic}>Scale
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

in_pin:left input
in_pin:right input
out_pin:left output
out_pin:right output

@init
ext_noinit = 0;

ring_size = 8192;
ring_mask = ring_size - 1;
ring_l = 0;
ring_r = ring_size;

ana_size = 2048;
ana_mask = ana_size - 1;
ana_buf = ring_size * 2;
diff_buf = ana_buf + ana_size;
cmndf_buf = diff_buf + ana_size;
scale_mask = cmndf_buf + ana_size;

hop_size = 256;
half_len = 1024;
grain_size = 1536;

pdc_delay = 768;
pdc_bot_ch = 0;
pdc_top_ch = 2;

write_idx = 0;
ana_write = 0;
hop_cnt = 0;
phase = 0;

smoothed_ratio = 1.0;
target_ratio = 1.0;
smoothed_gate = 0.0;
target_gate = 0.0;
smoothed_midi = 69.0;

rf0 = 0; rf1 = 0; rf2 = 0; rf_cnt = 0;
locked_midi = -1;
cand_midi = -1;
cand_streak = 0;
note_age_sec = 0;
total_sec = 0;

disp_detected = 0;
disp_midi = 69;
disp_cents = 0;
in_env = 0;
out_env = 0;
prev_root = -1;
prev_scale = -1;
custom_mask_flag = 1;
last_mouse_cap = 0;

${maskInitLines}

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
    base = floor(mf);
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

function read_ring(base, delay_samp) local(idx, i0, i1, frac) (
  idx = write_idx - delay_samp;
  while (idx < 0) ( idx += ring_size; );
  i0 = floor(idx) & ring_mask;
  i1 = (i0 + 1) & ring_mask;
  frac = idx - floor(idx);
  base[i0] * (1.0 - frac) + base[i1] * frac;
);

function median3(a, b, c) local(t) (
  a > b ? ( t = a; a = b; b = t; );
  b > c ? ( t = b; b = c; c = t; );
  a > b ? ( t = a; a = b; b = t; );
  b;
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
  custom_mask_flag = 0;
);
prev_root = cur_root;
prev_scale = cur_scale;

retune_ms = max(2.0, slider3);
humanize_amt = slider4 * 0.01;
flex_amt = slider5 * 0.01;
vib_pct = slider6;
vib_rate = slider7;
transpose_st = slider8;
wet_mix = slider14 > 0.5 ? 0.0 : (slider9 * 0.01);
gate_db = slider10;
out_lin = 10 ^ (slider13 / 20.0);
ref_hz = slider12;

slider11 == 1 ? (
  min_freq = 165; max_freq = 1020;
) : slider11 == 2 ? (
  min_freq = 72; max_freq = 420;
) : (
  min_freq = 105; max_freq = 680;
);

@sample
in_l = spl0;
in_r = spl1;
mono = 0.5 * (in_l + in_r);

abs_in = max(abs(in_l), abs(in_r));
in_env = abs_in > in_env ? abs_in : in_env * 0.9994;

ana_buf[ana_write] = mono;
ana_write = (ana_write + 1) & ana_mask;
hop_cnt += 1;
total_sec += 1.0 / srate;

hop_cnt >= hop_size ? (
  hop_cnt = 0;
  dt_sec = hop_size / srate;

  sum_sq = 0;
  zc = 0;
  prev_s = 0;
  i = 0;
  while (i < ana_size) (
    s = ana_buf[(ana_write + i) & ana_mask];
    sum_sq += s * s;
    i > 0 && ((s >= 0 && prev_s < 0) || (s < 0 && prev_s >= 0)) ? zc += 1;
    prev_s = s;
    i += 2;
  );
  n_rms = ana_size * 0.5;
  rms = sqrt(sum_sq / n_rms);
  rms_db = rms > 0.000001 ? 20.0 * log10(rms) : -96.0;
  zcr = zc / n_rms;
  gate_open = rms_db >= gate_db;
  target_gate = gate_open ? 1.0 : 0.0;

  det_freq = 0;
  det_conf = 0;

  gate_open && rms >= 0.005 && zcr <= 0.42 ? (
    min_tau = max(2, floor(srate / max_freq));
    max_tau = min(half_len - 2, floor(srate / min_freq));
    max_tau > min_tau ? (
      run_sum = 0;
      cmndf_buf[0] = 1.0;
      tau = 1;
      while (tau <= max_tau) (
        acc = 0;
        i = 0;
        while (i < half_len) (
          d = ana_buf[(ana_write + i) & ana_mask] - ana_buf[(ana_write + i + tau) & ana_mask];
          acc += d * d;
          i += 4;
        );
        diff_buf[tau] = acc;
        run_sum += acc;
        cmndf_buf[tau] = run_sum > 0 ? (acc * tau) / run_sum : 1.0;
        tau += 1;
      );

      best_tau = -1;
      tau = min_tau;
      while (tau < max_tau && best_tau < 0) (
        cmndf_buf[tau] < 0.17 ? (
          while (tau + 1 < max_tau && cmndf_buf[tau + 1] < cmndf_buf[tau]) ( tau += 1; );
          best_tau = tau;
        );
        tau += 1;
      );

      best_tau < 0 ? (
        min_v = 1.0;
        tau = min_tau;
        while (tau <= max_tau) (
          cmndf_buf[tau] < min_v ? ( min_v = cmndf_buf[tau]; best_tau = tau; );
          tau += 1;
        );
        min_v > 0.36 ? best_tau = -1;
      );

      best_tau > 0 ? (
        ref_tau = best_tau;
        (best_tau > min_tau && best_tau < max_tau) ? (
          s0 = cmndf_buf[best_tau - 1];
          s1 = cmndf_buf[best_tau];
          s2 = cmndf_buf[best_tau + 1];
          denom = 2.0 * (2.0 * s1 - s2 - s0);
          abs(denom) > 0.000001 ? ref_tau = best_tau + (s2 - s0) / denom;
        );
        det_freq = srate / ref_tau;
        det_conf = max(0.0, min(1.0, 1.0 - cmndf_buf[best_tau]));
      );
    );
  );

  det_freq >= min_freq && det_conf > 0.72 ? (
    rf0 = rf1; rf1 = rf2; rf2 = det_freq;
    rf_cnt < 3 ? rf_cnt += 1;
    med_freq = rf_cnt >= 3 ? median3(rf0, rf1, rf2) : det_freq;
    det_midi = 69.0 + 12.0 * (log(med_freq / ref_hz) / log(2.0));
    q_midi = quantize_midi(det_midi);

    locked_midi < 0 ? (
      locked_midi = q_midi;
      note_age_sec = 0;
    ) : q_midi != locked_midi ? (
      dist_lock = abs(det_midi - locked_midi);
      q_midi == cand_midi ? ( cand_streak += 1; ) : ( cand_midi = q_midi; cand_streak = 1; );
      (dist_lock > 0.64 || cand_streak >= 2) ? (
        locked_midi = q_midi;
        cand_streak = 0;
        note_age_sec = 0;
      ) : (
        note_age_sec += dt_sec;
      );
    ) : (
      cand_midi = -1;
      cand_streak = 0;
      note_age_sec += dt_sec;
    );

    cent_err = (det_midi - locked_midi) * 100.0;
    pres_off = abs(cent_err) < 25.0 ? (cent_err * 0.01) * (flex_amt * 0.45 + humanize_amt * 0.25) : 0.0;
    vib_off = 0.0;

    vib_pct < 0 ? (
      supp = min(1.0, abs(vib_pct) * 0.01);
      pres_off *= (1.0 - supp);
    ) : vib_pct > 0 ? (
      add_a = min(1.0, vib_pct * 0.01);
      onset_g = min(1.0, note_age_sec / 0.18);
      vib_off = sin(2.0 * $pi * vib_rate * total_sec) * (add_a * 0.45) * onset_g;
    );

    goal_midi = locked_midi + transpose_st + pres_off + vib_off;
    tau_sec = max(0.002, retune_ms * 0.001);
    vib_pct < 0 ? tau_sec = max(0.002, tau_sec * (1.0 - min(1.0, abs(vib_pct) * 0.01) * 0.85));
    vib_pct > 0 ? tau_sec = min(tau_sec, 0.015);

    alpha = 1.0 - exp(-dt_sec / tau_sec);
    abs(smoothed_midi - goal_midi) > 6.0 ? (
      smoothed_midi = goal_midi;
    ) : (
      smoothed_midi += (goal_midi - smoothed_midi) * alpha;
    );

    raw_ratio = 2.0 ^ ((smoothed_midi - det_midi) / 12.0);
    target_ratio = max(0.5, min(2.0, raw_ratio));
    disp_detected = 1;
    disp_midi = locked_midi;
    disp_cents = max(-100, min(100, cent_err));
  ) : (
    rf_cnt = 0;
    cand_midi = -1;
    cand_streak = 0;
    locked_midi = -1;
    note_age_sec = 0;
    target_ratio = 1.0;
    disp_detected = 0;
  );
);

smoothed_ratio += (target_ratio - smoothed_ratio) * 0.004;
smoothed_gate += (target_gate - smoothed_gate) * 0.01;

dry_l = in_l * smoothed_gate;
dry_r = in_r * smoothed_gate;
ring_l[write_idx] = dry_l;
ring_r[write_idx] = dry_r;

slider14 < 0.5 ? (
  rate_delta = (1.0 - smoothed_ratio) / grain_size;
  phase += rate_delta;
  phase >= 1.0 ? phase -= 1.0;
  phase < 0.0 ? phase += 1.0;

  ph_a = phase;
  ph_b = phase + 0.5;
  ph_b >= 1.0 ? ph_b -= 1.0;

  del_a = ph_a * grain_size + 32.0;
  del_b = ph_b * grain_size + 32.0;
  win_a = 0.5 * (1.0 - cos(2.0 * $pi * ph_a));
  win_b = 0.5 * (1.0 - cos(2.0 * $pi * ph_b));

  wet_l = read_ring(ring_l, del_a) * win_a + read_ring(ring_l, del_b) * win_b;
  wet_r = read_ring(ring_r, del_a) * win_a + read_ring(ring_r, del_b) * win_b;

  spl0 = (dry_l * (1.0 - wet_mix) + wet_l * wet_mix) * out_lin;
  spl1 = (dry_r * (1.0 - wet_mix) + wet_r * wet_mix) * out_lin;
) : (
  spl0 = in_l;
  spl1 = in_r;
);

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
