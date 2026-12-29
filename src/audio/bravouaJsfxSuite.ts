import type { MasteringChainSettings, TunerSettings } from '../types/studio';

export const BRAVOUA_VENDOR = 'BravoUA';
export const BRAVOUA_FOLDER = 'BravoUA';
export const BRAVOUA_JSFX_VOKALTUNE_FILE = 'VokalTune_AutoTune.jsfx';
export const BRAVOUA_JSFX_DEESSER_FILE = 'BravoUA_DeEsser.jsfx';
export const BRAVOUA_JSFX_EQ_FILE = 'BravoUA_VocalEQ.jsfx';
export const BRAVOUA_JSFX_COMP_FILE = 'BravoUA_VocalComp.jsfx';
export const BRAVOUA_JSFX_SAT_FILE = 'BravoUA_WarmSat.jsfx';
export const BRAVOUA_JSFX_LIMITER_FILE = 'BravoUA_MasterLimiter.jsfx';

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

/**
 * Shared compact EEL2 UI helpers so every BravoUA JSFX shares the exact
 * same calm matte graphite & dusty sage header, knobs, and toggle buttons.
 */
function sharedGfxHelpers(): string {
  return `function bu_draw_header(title, bypass_on) local(tw, th, bx, by, bw, bh, hit) (
  gfx_set(0.11, 0.13, 0.125, 1);
  gfx_rect(0, 0, gfx_w, gfx_h);
  gfx_set(0.145, 0.165, 0.158, 1);
  gfx_rect(0, 0, gfx_w, 40);
  gfx_set(0.22, 0.25, 0.24, 1);
  gfx_line(0, 40, gfx_w, 40);

  gfx_setfont(1, "Arial", 12, 'b');
  gfx_set(0.52, 0.66, 0.61, 1);
  gfx_x = 14; gfx_y = 13;
  gfx_drawstr("BRAVOUA");

  gfx_set(0.32, 0.36, 0.34, 1);
  gfx_x = 84; gfx_y = 13;
  gfx_drawstr("|");

  gfx_set(0.88, 0.90, 0.89, 1);
  gfx_x = 98; gfx_y = 13;
  gfx_drawstr(title);

  bx = gfx_w - 94; by = 8; bw = 80; bh = 24;
  !bypass_on ? gfx_set(0.35, 0.50, 0.45, 1) : gfx_set(0.26, 0.22, 0.18, 1);
  gfx_rect(bx, by, bw, bh);
  !bypass_on ? gfx_set(0.55, 0.70, 0.64, 1) : gfx_set(0.68, 0.56, 0.42, 1);
  gfx_line(bx, by, bx + bw, by); gfx_line(bx, by + bh, bx + bw, by + bh);
  gfx_line(bx, by, bx, by + bh); gfx_line(bx + bw, by, bx + bw, by + bh);
  gfx_setfont(2, "Arial", 10, 'b');
  gfx_set(0.95, 0.96, 0.94, 1);
  !bypass_on ? strcpy(#bu_bstr, "ACTIVE") : strcpy(#bu_bstr, "BYPASS");
  gfx_measurestr(#bu_bstr, tw, th);
  gfx_x = bx + (bw - tw) * 0.5; gfx_y = by + (bh - th) * 0.5;
  gfx_drawstr(#bu_bstr);

  hit = (mouse_cap & 1) && !(last_mouse_cap & 1) && mouse_x >= bx && mouse_x <= bx + bw && mouse_y >= by && mouse_y <= by + bh;
  hit;
);

function bu_draw_knob(id, cx, cy, rad, val, vmin, vmax, def_v, step_v, lbl, valstr, active_col) local(norm, ang, px, py, clicked, hovering, tw, th, a0, a1, si, aa, x1, y1, x2, y2, now_t, ret, sens, wstep) (
  ret = val;
  norm = 0.0;
  vmax > vmin ? ( norm = max(0.0, min(1.0, (val - vmin) / (vmax - vmin))); );
  si = 0;
  loop(25,
    aa = (-135.0 + (si / 24.0) * 270.0 - 90.0) * $pi / 180.0;
    (si / 24.0 <= norm && active_col) ? gfx_set(0.52, 0.66, 0.61, 1) : gfx_set(0.24, 0.27, 0.26, 1);
    x1 = cx + cos(aa) * (rad + 3);
    y1 = cy + sin(aa) * (rad + 3);
    x2 = cx + cos(aa) * (rad + 6);
    y2 = cy + sin(aa) * (rad + 6);
    gfx_line(x1, y1, x2, y2, 1);
    si += 1;
  );
  gfx_set(0.15, 0.17, 0.165, 1);
  gfx_circle(cx, cy, rad, 1, 1);
  drag_id == id ? gfx_set(0.52, 0.66, 0.61, 1) : gfx_set(0.30, 0.34, 0.32, 1);
  gfx_circle(cx, cy, rad, 0, 1);
  ang = (-135.0 + norm * 270.0 - 90.0) * $pi / 180.0;
  px = cx + cos(ang) * (rad - 4);
  py = cy + sin(ang) * (rad - 4);
  active_col ? gfx_set(0.92, 0.93, 0.91, 1) : gfx_set(0.45, 0.49, 0.47, 1);
  gfx_line(cx + cos(ang) * (rad * 0.32), cy + sin(ang) * (rad * 0.32), px, py, 1);

  strlen(lbl) > 0 ? (
    gfx_setfont(2, "Arial", 10, 'b');
    gfx_set(0.68, 0.72, 0.70, 1);
    gfx_measurestr(lbl, tw, th);
    gfx_x = cx - tw * 0.5; gfx_y = cy - rad - 20;
    gfx_drawstr(lbl);
  );

  gfx_setfont(2, "Arial", 11);
  active_col ? gfx_set(0.62, 0.75, 0.69, 1) : gfx_set(0.50, 0.54, 0.52, 1);
  gfx_measurestr(valstr, tw, th);
  gfx_x = cx - tw * 0.5; gfx_y = cy + rad + 8;
  gfx_drawstr(valstr);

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
);`;
}

export function generateBravoUaDeEsserJsfx(m: MasteringChainSettings): string {
  const freq = Math.round(clamp(m.deEsserFreqHz, 3500, 10000));
  const thresh = Number(clamp(m.deEsserThresholdDb, -48, -6).toFixed(1));
  const bypass = m.deEsserEnabled ? 0 : 1;

  return `desc:${BRAVOUA_VENDOR} - De-Esser
tags:vocal deesser dynamics sibilance bravoua
author:${BRAVOUA_VENDOR}

// BravoUA Suite - Split-Band Vocal De-Esser
// Place inside: REAPER/Effects/${BRAVOUA_FOLDER}/

slider1:${freq}<3500,10000,50>Frequency (Hz)
slider2:${thresh}<-48,-6,0.5>Threshold (dB)
slider3:6<1,14,0.5>Max Reduction (dB)
slider4:${bypass}<0,1,1{Active,Bypass}>Bypass

in_pin:left input
in_pin:right input
out_pin:left output
out_pin:right output

@init
ext_nodenorm = 1;
drag_id = 0; last_mouse_cap = 0; last_click_id = -1; last_click_time = 0;
env = 0; gr_db = 0; gr_disp = 0;
z1_l = 0; z2_l = 0; z1_r = 0; z2_r = 0;
b0 = 1; b1 = 0; b2 = 0; a1 = 0; a2 = 0;
last_fc = -1;

function update_hpf(fc) local(w0, cw, al, ia0) (
  abs(fc - last_fc) > 1 ? (
    last_fc = fc;
    w0 = 2.0 * $pi * max(1500, min(srate * 0.44, fc)) / srate;
    cw = cos(w0);
    al = sin(w0) * 0.7071067811865475;
    ia0 = 1.0 / (1.0 + al);
    b0 = (1.0 + cw) * 0.5 * ia0;
    b1 = -(1.0 + cw) * ia0;
    b2 = b0;
    a1 = -2.0 * cw * ia0;
    a2 = (1.0 - al) * ia0;
  );
);

function sync_de() (
  update_hpf(slider1);
  thresh_db = slider2;
  max_red = slider3;
  atk_c = 1.0 - exp(-1.0 / (srate * 0.002));
  rel_c = 1.0 - exp(-1.0 / (srate * 0.055));
);

${sharedGfxHelpers()}
sync_de();

@slider
sync_de();

@sample
in_l = spl0; in_r = spl1;
slider4 > 0.5 ? (
  spl0 = in_l; spl1 = in_r; gr_disp *= 0.995;
) : (
  hp_l = b0 * in_l + z1_l; z1_l = b1 * in_l - a1 * hp_l + z2_l; z2_l = b2 * in_l - a2 * hp_l;
  hp_r = b0 * in_r + z1_r; z1_r = b1 * in_r - a1 * hp_r + z2_r; z2_r = b2 * in_r - a2 * hp_r;
  det = max(abs(hp_l), abs(hp_r));
  c_env = (det > env ? atk_c : rel_c);
  env += (det - env) * c_env;
  env_db = 20.0 * log10(max(0.00001, env));
  over = max(0.0, env_db - thresh_db);
  gr_db = min(max_red, over * 0.85);
  gr_lin = pow(10.0, -gr_db / 20.0);
  gr_disp = max(gr_db, gr_disp * 0.9992);
  spl0 = (in_l - hp_l) + hp_l * gr_lin;
  spl1 = (in_r - hp_r) + hp_r * gr_lin;
);

@gfx 460 190
!(mouse_cap & 1) && drag_id > 0 ? ( drag_id = 0; sliderchange(-1); );
bu_draw_header("DE-ESSER", slider4 > 0.5) ? (
  slider4 = (slider4 > 0.5 ? 0 : 1); slider_automate(slider4); sliderchange(slider4); sliderchange(-1); sync_de();
);

sprintf(#s1, "%d Hz", floor(slider1 + 0.5));
nv = bu_draw_knob(1, 80, 112, 26, slider1, 3500, 10000, 6500, 50, "FREQ", #s1, slider4 < 0.5);
abs(nv - slider1) > 0.01 ? ( slider1 = nv; slider_automate(slider1); sliderchange(slider1); sync_de(); );

sprintf(#s2, "%.1f dB", slider2);
nv = bu_draw_knob(2, 185, 112, 26, slider2, -48, -6, -24, 0.5, "THRESH", #s2, slider4 < 0.5);
abs(nv - slider2) > 0.01 ? ( slider2 = nv; slider_automate(slider2); sliderchange(slider2); sync_de(); );

sprintf(#s3, "%.1f dB", slider3);
nv = bu_draw_knob(3, 290, 112, 26, slider3, 1, 14, 6, 0.5, "RANGE", #s3, slider4 < 0.5);
abs(nv - slider3) > 0.01 ? ( slider3 = nv; slider_automate(slider3); sliderchange(slider3); sync_de(); );

// GR Meter
gx = 365; gy = 72; gw = 64; gh = 86;
gfx_set(0.08, 0.095, 0.09, 1); gfx_rect(gx, gy, gw, gh);
gfx_set(0.22, 0.25, 0.24, 1); gfx_line(gx, gy, gx + gw, gy); gfx_line(gx, gy + gh, gx + gw, gy + gh);
gfx_line(gx, gy, gx, gy + gh); gfx_line(gx + gw, gy, gx + gw, gy + gh);
gr_h = min(1.0, gr_disp / 14.0) * (gh - 4);
gfx_set(0.77, 0.64, 0.48, 1);
gfx_rect(gx + 2, gy + 2, gw - 4, gr_h);
gfx_setfont(2, "Arial", 9, 'b'); gfx_set(0.68, 0.72, 0.70, 1);
gfx_x = gx + 14; gfx_y = gy - 16; gfx_drawstr("GR (dB)");
gfx_setfont(2, "Arial", 10); gfx_set(0.77, 0.64, 0.48, 1);
sprintf(#sgr, "-%.1f", gr_disp);
gfx_x = gx + 16; gfx_y = gy + gh + 6; gfx_drawstr(#sgr);

last_mouse_cap = mouse_cap;
`;
}

export function generateBravoUaVocalEqJsfx(m: MasteringChainSettings): string {
  const lowCut = Math.round(clamp(m.eqLowCutHz, 20, 300));
  const presence = Number(clamp(m.eqPresenceDb, -12, 12).toFixed(1));
  const air = Number(clamp(m.eqAirDb, -12, 12).toFixed(1));
  const bypass = m.eqEnabled ? 0 : 1;

  return `desc:${BRAVOUA_VENDOR} - Vocal EQ
tags:eq vocal mastering bravoua
author:${BRAVOUA_VENDOR}

// BravoUA Suite - 3-Band Vocal EQ (Low Cut, Presence, Air)
// Place inside: REAPER/Effects/${BRAVOUA_FOLDER}/

slider1:${lowCut}<20,300,1>Low Cut (Hz)
slider2:${presence}<-12,12,0.1>Presence 3.2 kHz (dB)
slider3:${air}<-12,12,0.1>Air 10 kHz (dB)
slider4:${bypass}<0,1,1{Active,Bypass}>Bypass

in_pin:left input
in_pin:right input
out_pin:left output
out_pin:right output

@init
ext_nodenorm = 1;
drag_id = 0; last_mouse_cap = 0; last_click_id = -1; last_click_time = 0;
hz1_l = 0; hz2_l = 0; hz1_r = 0; hz2_r = 0;
pz1_l = 0; pz2_l = 0; pz1_r = 0; pz2_r = 0;
sz1_l = 0; sz2_l = 0; sz1_r = 0; sz2_r = 0;

function sync_eq() local(w0, cw, al, ia0, A, sa) (
  // High-pass low cut
  w0 = 2.0 * $pi * max(20, min(300, slider1)) / srate;
  cw = cos(w0); al = sin(w0) * 0.7071067811865475; ia0 = 1.0 / (1.0 + al);
  hb0 = (1.0 + cw) * 0.5 * ia0; hb1 = -(1.0 + cw) * ia0; hb2 = hb0;
  ha1 = -2.0 * cw * ia0; ha2 = (1.0 - al) * ia0;

  // Presence peaking bell at 3.2 kHz (Q=1.2)
  A = pow(10.0, slider2 / 40.0);
  w0 = 2.0 * $pi * min(srate * 0.42, 3200.0) / srate;
  cw = cos(w0); al = sin(w0) / (2.0 * 1.2); ia0 = 1.0 / (1.0 + al / A);
  pb0 = (1.0 + al * A) * ia0; pb1 = -2.0 * cw * ia0; pb2 = (1.0 - al * A) * ia0;
  pa1 = -2.0 * cw * ia0; pa2 = (1.0 - al / A) * ia0;

  // Air high shelf at 10 kHz
  A = pow(10.0, slider3 / 40.0);
  w0 = 2.0 * $pi * min(srate * 0.44, 10000.0) / srate;
  cw = cos(w0); al = sin(w0) * 0.5 * sqrt((A + 1.0 / A) * 0.5 + 2.0);
  sa = 2.0 * sqrt(A) * al;
  ia0 = 1.0 / ((A + 1.0) - (A - 1.0) * cw + sa);
  sb0 = (A * ((A + 1.0) + (A - 1.0) * cw + sa)) * ia0;
  sb1 = (-2.0 * A * ((A - 1.0) + (A + 1.0) * cw)) * ia0;
  sb2 = (A * ((A + 1.0) + (A - 1.0) * cw - sa)) * ia0;
  sa1 = (2.0 * ((A - 1.0) - (A + 1.0) * cw)) * ia0;
  sa2 = ((A + 1.0) - (A - 1.0) * cw - sa) * ia0;
);

${sharedGfxHelpers()}
sync_eq();

@slider
sync_eq();

@sample
in_l = spl0; in_r = spl1;
slider4 > 0.5 ? (
  spl0 = in_l; spl1 = in_r;
) : (
  // HPF
  yl = hb0 * in_l + hz1_l; hz1_l = hb1 * in_l - ha1 * yl + hz2_l; hz2_l = hb2 * in_l - ha2 * yl;
  yr = hb0 * in_r + hz1_r; hz1_r = hb1 * in_r - ha1 * yr + hz2_r; hz2_r = hb2 * in_r - ha2 * yr;
  // Presence
  xl = yl; xr = yr;
  yl = pb0 * xl + pz1_l; pz1_l = pb1 * xl - pa1 * yl + pz2_l; pz2_l = pb2 * xl - pa2 * yl;
  yr = pb0 * xr + pz1_r; pz1_r = pb1 * xr - pa1 * yr + pz2_r; pz2_r = pb2 * xr - pa2 * yr;
  // Air
  xl = yl; xr = yr;
  yl = sb0 * xl + sz1_l; sz1_l = sb1 * xl - sa1 * yl + sz2_l; sz2_l = sb2 * xl - sa2 * yl;
  yr = sb0 * xr + sz1_r; sz1_r = sb1 * xr - sa1 * yr + sz2_r; sz2_r = sb2 * xr - sa2 * yr;
  spl0 = yl; spl1 = yr;
);

@gfx 460 190
!(mouse_cap & 1) && drag_id > 0 ? ( drag_id = 0; sliderchange(-1); );
bu_draw_header("VOCAL EQ", slider4 > 0.5) ? (
  slider4 = (slider4 > 0.5 ? 0 : 1); slider_automate(slider4); sliderchange(slider4); sliderchange(-1); sync_eq();
);

sprintf(#e1, "%d Hz", floor(slider1 + 0.5));
nv = bu_draw_knob(1, 95, 114, 28, slider1, 20, 300, 85, 1, "LOW CUT", #e1, slider4 < 0.5);
abs(nv - slider1) > 0.01 ? ( slider1 = nv; slider_automate(slider1); sliderchange(slider1); sync_eq(); );

sprintf(#e2, "%+.1f dB", slider2);
nv = bu_draw_knob(2, 230, 114, 28, slider2, -12, 12, 2.2, 0.1, "PRESENCE", #e2, slider4 < 0.5);
abs(nv - slider2) > 0.01 ? ( slider2 = nv; slider_automate(slider2); sliderchange(slider2); sync_eq(); );

sprintf(#e3, "%+.1f dB", slider3);
nv = bu_draw_knob(3, 365, 114, 28, slider3, -12, 12, 3.0, 0.1, "AIR", #e3, slider4 < 0.5);
abs(nv - slider3) > 0.01 ? ( slider3 = nv; slider_automate(slider3); sliderchange(slider3); sync_eq(); );

last_mouse_cap = mouse_cap;
`;
}

export function generateBravoUaVocalCompJsfx(m: MasteringChainSettings): string {
  const thresh = Number(clamp(m.compThresholdDb, -48, 0).toFixed(1));
  const ratio = Number(clamp(m.compRatio, 1, 16).toFixed(1));
  const atk = Math.round(clamp(m.compAttackMs, 1, 100));
  const rel = Math.round(clamp(m.compReleaseMs, 15, 500));
  const bypass = m.compressorEnabled ? 0 : 1;

  return `desc:${BRAVOUA_VENDOR} - Vocal Compressor
tags:compressor vocal dynamics bravoua
author:${BRAVOUA_VENDOR}

// BravoUA Suite - Smooth Optical/VCA Vocal Compressor
// Place inside: REAPER/Effects/${BRAVOUA_FOLDER}/

slider1:${thresh}<-48,0,0.5>Threshold (dB)
slider2:${ratio}<1,16,0.5>Ratio (:1)
slider3:${atk}<1,100,1>Attack (ms)
slider4:${rel}<15,500,5>Release (ms)
slider5:0<-6,18,0.5>Makeup (dB)
slider6:${bypass}<0,1,1{Active,Bypass}>Bypass

in_pin:left input
in_pin:right input
out_pin:left output
out_pin:right output

@init
ext_nodenorm = 1;
drag_id = 0; last_mouse_cap = 0; last_click_id = -1; last_click_time = 0;
env = 0; gr_disp = 0;

function sync_cmp() (
  thresh_db = slider1;
  ratio = max(1.0, slider2);
  atk_c = 1.0 - exp(-1.0 / (srate * max(0.001, slider3 * 0.001)));
  rel_c = 1.0 - exp(-1.0 / (srate * max(0.015, slider4 * 0.001)));
  makeup_lin = pow(10.0, slider5 / 20.0);
);

${sharedGfxHelpers()}
sync_cmp();

@slider
sync_cmp();

@sample
in_l = spl0; in_r = spl1;
slider6 > 0.5 ? (
  spl0 = in_l; spl1 = in_r; gr_disp *= 0.995;
) : (
  det = max(abs(in_l), abs(in_r));
  c_e = (det > env ? atk_c : rel_c);
  env += (det - env) * c_e;
  env_db = 20.0 * log10(max(0.00001, env));
  over = max(0.0, env_db - thresh_db);
  gr_db = over * (1.0 - 1.0 / ratio);
  g = pow(10.0, -gr_db / 20.0) * makeup_lin;
  gr_disp = max(gr_db, gr_disp * 0.9992);
  spl0 = in_l * g;
  spl1 = in_r * g;
);

@gfx 560 195
!(mouse_cap & 1) && drag_id > 0 ? ( drag_id = 0; sliderchange(-1); );
bu_draw_header("VOCAL COMP", slider6 > 0.5) ? (
  slider6 = (slider6 > 0.5 ? 0 : 1); slider_automate(slider6); sliderchange(slider6); sliderchange(-1); sync_cmp();
);

sprintf(#c1, "%.1f dB", slider1);
nv = bu_draw_knob(1, 66, 114, 24, slider1, -48, 0, -18, 0.5, "THRESH", #c1, slider6 < 0.5);
abs(nv - slider1) > 0.01 ? ( slider1 = nv; slider_automate(slider1); sliderchange(slider1); sync_cmp(); );

sprintf(#c2, "%.1f:1", slider2);
nv = bu_draw_knob(2, 152, 114, 24, slider2, 1, 16, 4, 0.5, "RATIO", #c2, slider6 < 0.5);
abs(nv - slider2) > 0.01 ? ( slider2 = nv; slider_automate(slider2); sliderchange(slider2); sync_cmp(); );

sprintf(#c3, "%d ms", floor(slider3 + 0.5));
nv = bu_draw_knob(3, 238, 114, 24, slider3, 1, 100, 8, 1, "ATTACK", #c3, slider6 < 0.5);
abs(nv - slider3) > 0.01 ? ( slider3 = nv; slider_automate(slider3); sliderchange(slider3); sync_cmp(); );

sprintf(#c4, "%d ms", floor(slider4 + 0.5));
nv = bu_draw_knob(4, 324, 114, 24, slider4, 15, 500, 85, 5, "RELEASE", #c4, slider6 < 0.5);
abs(nv - slider4) > 0.01 ? ( slider4 = nv; slider_automate(slider4); sliderchange(slider4); sync_cmp(); );

sprintf(#c5, "%+.1f dB", slider5);
nv = bu_draw_knob(5, 410, 114, 24, slider5, -6, 18, 0, 0.5, "MAKEUP", #c5, slider6 < 0.5);
abs(nv - slider5) > 0.01 ? ( slider5 = nv; slider_automate(slider5); sliderchange(slider5); sync_cmp(); );

// GR Meter
gx = 478; gy = 74; gw = 56; gh = 86;
gfx_set(0.08, 0.095, 0.09, 1); gfx_rect(gx, gy, gw, gh);
gfx_set(0.22, 0.25, 0.24, 1); gfx_line(gx, gy, gx + gw, gy); gfx_line(gx, gy + gh, gx + gw, gy + gh);
gfx_line(gx, gy, gx, gy + gh); gfx_line(gx + gw, gy, gx + gw, gy + gh);
gr_h = min(1.0, gr_disp / 18.0) * (gh - 4);
gfx_set(0.77, 0.64, 0.48, 1);
gfx_rect(gx + 2, gy + 2, gw - 4, gr_h);
gfx_setfont(2, "Arial", 9, 'b'); gfx_set(0.68, 0.72, 0.70, 1);
gfx_x = gx + 10; gfx_y = gy - 16; gfx_drawstr("GR (dB)");
gfx_setfont(2, "Arial", 10); gfx_set(0.77, 0.64, 0.48, 1);
sprintf(#cgr, "-%.1f", gr_disp);
gfx_x = gx + 12; gfx_y = gy + gh + 6; gfx_drawstr(#cgr);

last_mouse_cap = mouse_cap;
`;
}

export function generateBravoUaWarmSatJsfx(m: MasteringChainSettings): string {
  const drive = Math.round(clamp(m.saturationDrive, 0, 100));
  const bypass = m.saturationEnabled ? 0 : 1;

  return `desc:${BRAVOUA_VENDOR} - Warm Saturator
tags:saturation tape tube vocal bravoua
author:${BRAVOUA_VENDOR}

// BravoUA Suite - Analog Tape/Tube Harmonic Saturator
// Place inside: REAPER/Effects/${BRAVOUA_FOLDER}/

slider1:${drive}<0,100,1>Drive (%)
slider2:100<0,100,1>Mix (%)
slider3:0<-12,12,0.5>Output (dB)
slider4:${bypass}<0,1,1{Active,Bypass}>Bypass

in_pin:left input
in_pin:right input
out_pin:left output
out_pin:right output

@init
ext_nodenorm = 1;
drag_id = 0; last_mouse_cap = 0; last_click_id = -1; last_click_time = 0;

function sat_shape(x, k) local(y) (
  y = x * k;
  y = (y / (1.0 + abs(y))) + 0.08 * (y * y) / (1.0 + y * y);
  y / (1.0 + 0.35 * (k - 1.0));
);

function sync_sat() (
  drive_k = 1.0 + (slider1 * 0.01) * 5.0;
  wet = slider2 * 0.01;
  out_g = pow(10.0, slider3 / 20.0);
);

${sharedGfxHelpers()}
sync_sat();

@slider
sync_sat();

@sample
in_l = spl0; in_r = spl1;
slider4 > 0.5 ? (
  spl0 = in_l; spl1 = in_r;
) : (
  sl = sat_shape(in_l, drive_k);
  sr = sat_shape(in_r, drive_k);
  spl0 = (in_l * (1.0 - wet) + sl * wet) * out_g;
  spl1 = (in_r * (1.0 - wet) + sr * wet) * out_g;
);

@gfx 460 190
!(mouse_cap & 1) && drag_id > 0 ? ( drag_id = 0; sliderchange(-1); );
bu_draw_header("WARM SATURATOR", slider4 > 0.5) ? (
  slider4 = (slider4 > 0.5 ? 0 : 1); slider_automate(slider4); sliderchange(slider4); sliderchange(-1); sync_sat();
);

sprintf(#w1, "%d%%", floor(slider1 + 0.5));
nv = bu_draw_knob(1, 95, 114, 28, slider1, 0, 100, 18, 1, "DRIVE", #w1, slider4 < 0.5);
abs(nv - slider1) > 0.01 ? ( slider1 = nv; slider_automate(slider1); sliderchange(slider1); sync_sat(); );

sprintf(#w2, "%d%%", floor(slider2 + 0.5));
nv = bu_draw_knob(2, 230, 114, 28, slider2, 0, 100, 100, 1, "MIX", #w2, slider4 < 0.5);
abs(nv - slider2) > 0.01 ? ( slider2 = nv; slider_automate(slider2); sliderchange(slider2); sync_sat(); );

sprintf(#w3, "%+.1f dB", slider3);
nv = bu_draw_knob(3, 365, 114, 28, slider3, -12, 12, 0, 0.5, "OUTPUT", #w3, slider4 < 0.5);
abs(nv - slider3) > 0.01 ? ( slider3 = nv; slider_automate(slider3); sliderchange(slider3); sync_sat(); );

last_mouse_cap = mouse_cap;
`;
}

export function generateBravoUaMasterLimiterJsfx(m: MasteringChainSettings): string {
  const ceil = Number(clamp(m.limiterCeilingDb, -12, 0).toFixed(1));
  const bypass = m.limiterEnabled ? 0 : 1;

  return `desc:${BRAVOUA_VENDOR} - Master Limiter
tags:limiter mastering loudness bravoua
author:${BRAVOUA_VENDOR}

// BravoUA Suite - Peak Vocal/Master Limiter
// Place inside: REAPER/Effects/${BRAVOUA_FOLDER}/

slider1:0<-6,18,0.5>Input Gain (dB)
slider2:${ceil}<-12,0,0.1>Ceiling (dB)
slider3:80<15,400,5>Release (ms)
slider4:${bypass}<0,1,1{Active,Bypass}>Bypass

in_pin:left input
in_pin:right input
out_pin:left output
out_pin:right output

@init
ext_nodenorm = 1;
drag_id = 0; last_mouse_cap = 0; last_click_id = -1; last_click_time = 0;
gain_cur = 1.0; gr_disp = 0;

function sync_lim() (
  in_lin = pow(10.0, slider1 / 20.0);
  ceil_lin = pow(10.0, slider2 / 20.0);
  rel_c = 1.0 - exp(-1.0 / (srate * max(0.015, slider3 * 0.001)));
);

${sharedGfxHelpers()}
sync_lim();

@slider
sync_lim();

@sample
in_l = spl0; in_r = spl1;
slider4 > 0.5 ? (
  spl0 = in_l; spl1 = in_r; gr_disp *= 0.995;
) : (
  xl = in_l * in_lin; xr = in_r * in_lin;
  pk = max(abs(xl), abs(xr));
  tgt_g = (pk > ceil_lin ? (ceil_lin / max(0.00001, pk)) : 1.0);
  tgt_g < gain_cur ? ( gain_cur = tgt_g; ) : ( gain_cur += (tgt_g - gain_cur) * rel_c; );
  yl = xl * gain_cur; yr = xr * gain_cur;
  yl = max(-ceil_lin, min(ceil_lin, yl));
  yr = max(-ceil_lin, min(ceil_lin, yr));
  gr_db = -20.0 * log10(max(0.00001, gain_cur));
  gr_disp = max(gr_db, gr_disp * 0.9992);
  spl0 = yl; spl1 = yr;
);

@gfx 460 190
!(mouse_cap & 1) && drag_id > 0 ? ( drag_id = 0; sliderchange(-1); );
bu_draw_header("MASTER LIMITER", slider4 > 0.5) ? (
  slider4 = (slider4 > 0.5 ? 0 : 1); slider_automate(slider4); sliderchange(slider4); sliderchange(-1); sync_lim();
);

sprintf(#l1, "%+.1f dB", slider1);
nv = bu_draw_knob(1, 80, 112, 26, slider1, -6, 18, 0, 0.5, "GAIN", #l1, slider4 < 0.5);
abs(nv - slider1) > 0.01 ? ( slider1 = nv; slider_automate(slider1); sliderchange(slider1); sync_lim(); );

sprintf(#l2, "%.1f dB", slider2);
nv = bu_draw_knob(2, 185, 112, 26, slider2, -12, 0, -1.0, 0.1, "CEILING", #l2, slider4 < 0.5);
abs(nv - slider2) > 0.01 ? ( slider2 = nv; slider_automate(slider2); sliderchange(slider2); sync_lim(); );

sprintf(#l3, "%d ms", floor(slider3 + 0.5));
nv = bu_draw_knob(3, 290, 112, 26, slider3, 15, 400, 80, 5, "RELEASE", #l3, slider4 < 0.5);
abs(nv - slider3) > 0.01 ? ( slider3 = nv; slider_automate(slider3); sliderchange(slider3); sync_lim(); );

// GR Meter
gx = 365; gy = 72; gw = 64; gh = 86;
gfx_set(0.08, 0.095, 0.09, 1); gfx_rect(gx, gy, gw, gh);
gfx_set(0.22, 0.25, 0.24, 1); gfx_line(gx, gy, gx + gw, gy); gfx_line(gx, gy + gh, gx + gw, gy + gh);
gfx_line(gx, gy, gx, gy + gh); gfx_line(gx + gw, gy, gx + gw, gy + gh);
gr_h = min(1.0, gr_disp / 12.0) * (gh - 4);
gfx_set(0.52, 0.66, 0.61, 1);
gfx_rect(gx + 2, gy + 2, gw - 4, gr_h);
gfx_setfont(2, "Arial", 9, 'b'); gfx_set(0.68, 0.72, 0.70, 1);
gfx_x = gx + 14; gfx_y = gy - 16; gfx_drawstr("GR (dB)");
gfx_setfont(2, "Arial", 10); gfx_set(0.62, 0.75, 0.69, 1);
sprintf(#lgr, "-%.1f", gr_disp);
gfx_x = gx + 16; gfx_y = gy + gh + 6; gfx_drawstr(#lgr);

last_mouse_cap = mouse_cap;
`;
}

export interface BravoUaSuiteEntry {
  path: string;
  content: string;
}

export function generateBravoUaSuiteReadme(): string {
  return `BravoUA — Набір плагінів для REAPER
=============================================

Усі плагіни належать одному виробнику (${BRAVOUA_VENDOR}) і групуються разом
в одному вікні / папці FX Browser у REAPER.

Як встановити (1 хвилина):
1. У REAPER відкрийте: Options -> Show REAPER resource path in explorer/finder
2. Перейдіть у папку "Effects".
3. Скопіюйте туди всю папку "${BRAVOUA_FOLDER}/" із цього архіву:
   - Windows: %APPDATA%\\REAPER\\Effects\\${BRAVOUA_FOLDER}\\
   - macOS:   ~/Library/Application Support/REAPER/Effects/${BRAVOUA_FOLDER}/
   - Linux:   ~/.config/REAPER/Effects/${BRAVOUA_FOLDER}/
4. У REAPER відкрийте вікно FX і натисніть F5 (оновити список).
5. У лівій панелі відкрийте: Developers -> ${BRAVOUA_VENDOR} (або введіть "${BRAVOUA_VENDOR}" у пошук) —
   усі 6 ваших плагінів будуть разом в одному вікні!

Склад комплекту:
- ${BRAVOUA_JSFX_VOKALTUNE_FILE}     — VokalTune Auto-Tune (корекція висоти тону, вібрато, форманта)
- ${BRAVOUA_JSFX_DEESSER_FILE}       — Split-Band De-Esser
- ${BRAVOUA_JSFX_EQ_FILE}            — 3-Band Vocal EQ (Low Cut / Presence / Air)
- ${BRAVOUA_JSFX_COMP_FILE}          — Vocal Compressor (з GR-метром)
- ${BRAVOUA_JSFX_SAT_FILE}           — Warm Saturator (аналогове насичення)
- ${BRAVOUA_JSFX_LIMITER_FILE}       — Master Limiter (з GR-метром)

Бонус:
- BravoUA_Vocal_Chain.RfxChain — готовий повний ланцюг з усіма 6 плагінами BravoUA
- BravoUA_Setup.lua — ReaScript, який додає VokalTune на обраний трек і вмикає моніторинг

Для VST3 / ARA2 версії (компанія: ${BRAVOUA_VENDOR}, код виробника: BrUA) —
після компіляції покладіть VokalTune.vst3 у папку:
- Windows: %LOCALAPPDATA%\\Programs\\Common\\VST3\\${BRAVOUA_FOLDER}\\
- macOS:   ~/Library/Audio/Plug-Ins/VST3/${BRAVOUA_FOLDER}/
- Linux:   ~/.vst3/${BRAVOUA_FOLDER}/
`;
}

export function buildBravoUaJsfxSuiteFiles(
  tuner: TunerSettings,
  mastering: MasteringChainSettings,
  generateVokalTuneJsfx: (t: TunerSettings) => string,
  generateFxChain: (t: TunerSettings, m: MasteringChainSettings) => string,
  generateLua: (t: TunerSettings) => string
): BravoUaSuiteEntry[] {
  return [
    {
      path: `${BRAVOUA_FOLDER}/${BRAVOUA_JSFX_VOKALTUNE_FILE}`,
      content: generateVokalTuneJsfx(tuner),
    },
    {
      path: `${BRAVOUA_FOLDER}/${BRAVOUA_JSFX_DEESSER_FILE}`,
      content: generateBravoUaDeEsserJsfx(mastering),
    },
    {
      path: `${BRAVOUA_FOLDER}/${BRAVOUA_JSFX_EQ_FILE}`,
      content: generateBravoUaVocalEqJsfx(mastering),
    },
    {
      path: `${BRAVOUA_FOLDER}/${BRAVOUA_JSFX_COMP_FILE}`,
      content: generateBravoUaVocalCompJsfx(mastering),
    },
    {
      path: `${BRAVOUA_FOLDER}/${BRAVOUA_JSFX_SAT_FILE}`,
      content: generateBravoUaWarmSatJsfx(mastering),
    },
    {
      path: `${BRAVOUA_FOLDER}/${BRAVOUA_JSFX_LIMITER_FILE}`,
      content: generateBravoUaMasterLimiterJsfx(mastering),
    },
    {
      path: 'BravoUA_Vocal_Chain.RfxChain',
      content: generateFxChain(tuner, mastering),
    },
    {
      path: 'BravoUA_Setup.lua',
      content: generateLua(tuner),
    },
    {
      path: 'README_UA.txt',
      content: generateBravoUaSuiteReadme(),
    },
  ];
}
