import type { ScaleId } from '../types/studio';

export const NOTE_NAMES_SHARP = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const;

export interface ScaleDefinition {
  id: ScaleId;
  label: string;
  intervals: number[];
}

export const SCALES: ScaleDefinition[] = [
  { id: 'chromatic', label: 'Хроматичний', intervals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  { id: 'major', label: 'Мажор', intervals: [0, 2, 4, 5, 7, 9, 11] },
  { id: 'natural_minor', label: 'Мінор', intervals: [0, 2, 3, 5, 7, 8, 10] },
  { id: 'harmonic_minor', label: 'Гармонійний мінор', intervals: [0, 2, 3, 5, 7, 8, 11] },
  { id: 'melodic_minor', label: 'Мелодійний мінор', intervals: [0, 2, 3, 5, 7, 9, 11] },
  { id: 'dorian', label: 'Доричний', intervals: [0, 2, 3, 5, 7, 9, 10] },
  { id: 'phrygian', label: 'Фригійський', intervals: [0, 1, 3, 5, 7, 8, 10] },
  { id: 'minor_pentatonic', label: 'Мінорна пентатоніка', intervals: [0, 3, 5, 7, 10] },
  { id: 'major_pentatonic', label: 'Мажорна пентатоніка', intervals: [0, 2, 4, 7, 9] },
];

// Put plain Major and Minor first in dropdowns while keeping SCALES index order for presets/VST3/JSFX
export const SCALE_DISPLAY_ORDER: ScaleDefinition[] = [
  SCALES[1], // Мажор
  SCALES[2], // Мінор
  SCALES[0], // Хроматичний
  SCALES[3], // Гармонійний мінор
  SCALES[4], // Мелодійний мінор
  SCALES[7], // Мінорна пентатоніка
  SCALES[8], // Мажорна пентатоніка
  SCALES[5], // Доричний
  SCALES[6], // Фригійський
];

export function buildNoteMask(rootNote: number, scaleId: ScaleId): boolean[] {
  const scale = SCALES.find((s) => s.id === scaleId) ?? SCALES[0];
  const mask = new Array<boolean>(12).fill(false);
  for (const interval of scale.intervals) {
    mask[(rootNote + interval) % 12] = true;
  }
  return mask;
}

export function freqToMidiFloat(freqHz: number, referencePitchHz = 440): number {
  if (freqHz <= 0) return 0;
  return 69 + 12 * Math.log2(freqHz / referencePitchHz);
}

export function midiToFreq(midi: number, referencePitchHz = 440): number {
  return referencePitchHz * Math.pow(2, (midi - 69) / 12);
}

export function midiToNoteName(midi: number): string {
  const rounded = Math.round(midi);
  const pitchClass = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  return `${NOTE_NAMES_SHARP[pitchClass]}${octave}`;
}

export function quantizeMidiToMask(midiFloat: number, mask: boolean[]): {
  targetMidi: number;
  centError: number;
} {
  const enabledClasses: number[] = [];
  for (let i = 0; i < 12; i++) {
    if (mask[i]) enabledClasses.push(i);
  }
  if (enabledClasses.length === 0) {
    const nearest = Math.round(midiFloat);
    return {
      targetMidi: nearest,
      centError: (midiFloat - nearest) * 100,
    };
  }

  const baseNote = Math.floor(midiFloat);
  let bestNote = baseNote;
  let minDistance = Infinity;

  for (let candidate = baseNote - 12; candidate <= baseNote + 12; candidate++) {
    const pc = ((candidate % 12) + 12) % 12;
    if (!mask[pc]) continue;
    const dist = Math.abs(midiFloat - candidate);
    if (dist < minDistance) {
      minDistance = dist;
      bestNote = candidate;
    }
  }

  return {
    targetMidi: bestNote,
    centError: (midiFloat - bestNote) * 100,
  };
}

// Blended Krumhansl-Schmuckler & Temperley (2007) pitch-class profiles for modern pop/vocal melodies
const MAJOR_PROFILE = [5.68, 2.11, 3.59, 2.08, 4.44, 3.80, 2.24, 5.01, 2.19, 3.52, 2.10, 2.94];
const MINOR_PROFILE = [5.83, 2.41, 3.51, 4.98, 2.31, 3.49, 2.25, 4.74, 3.84, 2.48, 3.31, 2.86];

function pearsonCorrelation(a: number[], b: number[]): number {
  const n = a.length;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i++) {
    sumA += a[i];
    sumB += b[i];
  }
  const meanA = sumA / n;
  const meanB = sumB / n;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  if (denA <= 1e-9 || denB <= 1e-9) return -1;
  return num / Math.sqrt(denA * denB);
}

export function detectKeyFromMidiSamples(
  midiValues: number[],
  weights?: number[]
): { rootNote: number; scaleId: 'major' | 'natural_minor'; confidence: number } | null {
  if (midiValues.length < 4) return null;
  const hist = new Array<number>(12).fill(0);
  let validCount = 0;
  for (let i = 0; i < midiValues.length; i++) {
    const m = midiValues[i];
    if (!Number.isFinite(m) || m < 24 || m > 108) continue;
    const nearest = Math.round(m);
    const dev = m - nearest;
    // Down-weight transient out-of-tune glides far from semitone centers
    const tuningWeight = Math.exp(-(dev * dev) / 0.12);
    const userWeight = weights && Number.isFinite(weights[i]) ? Math.max(0.1, weights[i]) : 1;
    const pc = ((nearest % 12) + 12) % 12;
    hist[pc] += tuningWeight * userWeight;
    validCount++;
  }
  if (validCount < 4) return null;
  const total = hist.reduce((s, v) => s + v, 0);
  if (total <= 1e-6) return null;

  let bestScore = -Infinity;
  let secondScore = -Infinity;
  let bestRoot = 0;
  let bestScale: 'major' | 'natural_minor' = 'natural_minor';

  for (let root = 0; root < 12; root++) {
    const rotated = hist.map((_, i) => hist[(i + root) % 12]);
    const maj = pearsonCorrelation(rotated, MAJOR_PROFILE);
    const min = pearsonCorrelation(rotated, MINOR_PROFILE);

    for (const [score, scaleId] of [
      [maj, 'major'],
      [min, 'natural_minor'],
    ] as Array<[number, 'major' | 'natural_minor']>) {
      if (score > bestScore) {
        secondScore = bestScore;
        bestScore = score;
        bestRoot = root;
        bestScale = scaleId;
      } else if (score > secondScore) {
        secondScore = score;
      }
    }
  }

  const margin = Math.max(0, bestScore - secondScore);
  const confidence = Math.round(Math.max(40, Math.min(99, bestScore * 72 + margin * 48)));
  return { rootNote: bestRoot, scaleId: bestScale, confidence };
}
