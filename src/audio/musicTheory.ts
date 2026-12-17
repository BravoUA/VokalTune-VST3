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
  { id: 'chromatic', label: 'Хроматичний (усі 12 нот)', intervals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  { id: 'major', label: 'Мажор (Ionian)', intervals: [0, 2, 4, 5, 7, 9, 11] },
  { id: 'natural_minor', label: 'Натуральний мінор (Aeolian)', intervals: [0, 2, 3, 5, 7, 8, 10] },
  { id: 'harmonic_minor', label: 'Гармонійний мінор', intervals: [0, 2, 3, 5, 7, 8, 11] },
  { id: 'melodic_minor', label: 'Мелодійний мінор', intervals: [0, 2, 3, 5, 7, 9, 11] },
  { id: 'dorian', label: 'Доричний (Dorian)', intervals: [0, 2, 3, 5, 7, 9, 10] },
  { id: 'phrygian', label: 'Фригійський (Phrygian)', intervals: [0, 1, 3, 5, 7, 8, 10] },
  { id: 'minor_pentatonic', label: 'Пентатоніка мінорна', intervals: [0, 3, 5, 7, 10] },
  { id: 'major_pentatonic', label: 'Пентатоніка мажорна', intervals: [0, 2, 4, 7, 9] },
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

// Krumhansl-Schmuckler pitch-class key profiles for automatic vocal key detection
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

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
  midiValues: number[]
): { rootNote: number; scaleId: 'major' | 'natural_minor'; confidence: number } | null {
  if (midiValues.length < 4) return null;
  const hist = new Array<number>(12).fill(0);
  for (const m of midiValues) {
    if (!Number.isFinite(m) || m <= 0) continue;
    const pc = ((Math.round(m) % 12) + 12) % 12;
    hist[pc] += 1;
  }
  const total = hist.reduce((s, v) => s + v, 0);
  if (total < 4) return null;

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
  const confidence = Math.round(Math.max(40, Math.min(99, bestScore * 75 + margin * 40)));
  return { rootNote: bestRoot, scaleId: bestScale, confidence };
}
