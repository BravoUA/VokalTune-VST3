import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import type {
  CloudReleaseNote,
  CloudStatusResponse,
  MasteringChainSettings,
  ScaleId,
  TunerSettings,
  VocalInputType,
  VocalPreset,
} from './src/types/studio.ts';
import {
  generateReaperFxChain,
  generateReaperJsfxPlugin,
  generateReaperLuaScript,
} from './src/audio/midiExport.ts';
import { buildBravoUaJsfxSuiteFiles } from './src/audio/bravouaJsfxSuite.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const RELEASES: Record<'stable' | 'low-latency-beta', CloudReleaseNote[]> = {
  stable: [
    {
      version: '2.4.2',
      date: '2026-11-10',
      channel: 'stable',
      sizeMb: 18.4,
      sha256: '9f8e4c1d7b3a2e60f4c19a8b5d2e7c31',
      highlights: [
        'Оптимізація SIMD AVX2 для зниження навантаження CPU до 1.8% у REAPER (64 семпли)',
        'Покращене збереження форманти при зсуві понад ±5 півтонів',
        'Автоматичний експорт кривої Pitch Bend (14-bit) у форматі MIDI SMF',
      ],
    },
    {
      version: '2.4.0',
      date: '2026-10-18',
      channel: 'stable',
      sizeMb: 17.9,
      sha256: '4a72b9c80f12e3d5a6c7b8e9f0123456',
      highlights: [
        'Підтримка формату VST3 3.7.9 з точним автоматичним компенсатором затримки (PDC)',
        'Інтеграція пресетів маршрутизації для FabFilter Pro-Q3 / Pro-L2 та Cockos ReaComp',
      ],
    },
  ],
  'low-latency-beta': [
    {
      version: '2.5.0-beta.3',
      date: '2026-11-13',
      channel: 'low-latency-beta',
      sizeMb: 19.1,
      sha256: 'c3d4e5f6a7b890123456789abcdef012',
      highlights: [
        'Експериментальний Zero-Lookahead режим затримки 1.3 мс на 48 кГц / 64 семпли',
        'Двопотокове визначення нот YIN-Fast для миттєвого MIDI-трекінгу вокалу',
        'Пряма синхронізація пресетів із хмарним профілем REAPER',
      ],
    },
    {
      version: '2.4.2',
      date: '2026-11-10',
      channel: 'stable',
      sizeMb: 18.4,
      sha256: '9f8e4c1d7b3a2e60f4c19a8b5d2e7c31',
      highlights: [
        'Стабільний реліз із оптимізацією CPU та експортом MIDI',
      ],
    },
  ],
};

let cloudState: {
  installedVersion: string;
  channel: 'stable' | 'low-latency-beta';
  lastCheckedAt: string;
  autoUpdateEnabled: boolean;
} = {
  installedVersion: '2.4.0',
  channel: 'stable',
  lastCheckedAt: new Date().toISOString(),
  autoUpdateEnabled: true,
};

const defaultTuner = {
  bypass: false,
  inputType: 'alto_tenor' as const,
  rootNote: 9, // A
  scaleId: 'natural_minor' as const,
  customNoteMask: [true, false, true, false, true, true, false, true, true, false, true, false],
  retuneSpeedMs: 18,
  humanizePercent: 25,
  flexTunePercent: 30,
  formantPreserve: true,
  formantShiftSemitones: 0,
  inputGateDb: -48,
  bufferSize: 64 as const,
  dryWetMix: 100,
  outputGainDb: 0,
  vibratoControlPercent: 0,
  vibratoRateHz: 5.5,
  vibratoOnsetMs: 180,
  transposeSemitones: 0,
  referencePitchHz: 440,
};

const defaultMastering = {
  deEsserEnabled: true,
  deEsserFreqHz: 6500,
  deEsserThresholdDb: -24,
  eqEnabled: true,
  eqLowCutHz: 85,
  eqPresenceDb: 2.2,
  eqAirDb: 3.0,
  compressorEnabled: true,
  compThresholdDb: -18,
  compRatio: 4,
  compAttackMs: 8,
  compReleaseMs: 85,
  saturationEnabled: false,
  saturationDrive: 18,
  limiterEnabled: true,
  limiterCeilingDb: -1.0,
};

const presetsStore: VocalPreset[] = [
  {
    id: 'preset-modern-pop',
    name: 'Сучасний Поп-Вокал (Прозорий)',
    author: 'Студія Київ Master',
    category: 'Поп / R&B',
    updatedAt: '2026-11-08',
    tuner: { ...defaultTuner, retuneSpeedMs: 28, humanizePercent: 35, flexTunePercent: 40 },
    mastering: { ...defaultMastering },
  },
  {
    id: 'preset-hard-trap',
    name: 'Жорсткий Автотюн (0 мс)',
    author: 'BravoUA',
    category: 'Треп / Хіп-Хоп',
    updatedAt: '2026-11-02',
    tuner: {
      ...defaultTuner,
      rootNote: 0,
      scaleId: 'natural_minor',
      customNoteMask: [true, false, true, true, false, true, false, true, true, false, true, false],
      retuneSpeedMs: 0,
      humanizePercent: 0,
      flexTunePercent: 0,
      formantPreserve: true,
      formantShiftSemitones: -1.5,
    },
    mastering: {
      ...defaultMastering,
      compThresholdDb: -22,
      compRatio: 6,
      saturationEnabled: true,
      saturationDrive: 28,
    },
  },
  {
    id: 'preset-acoustic-ballad',
    name: 'Природна Балада (+Форманта)',
    author: 'BravoUA',
    category: 'Акустика / Інді',
    updatedAt: '2026-10-25',
    tuner: {
      ...defaultTuner,
      rootNote: 5,
      scaleId: 'major',
      customNoteMask: [true, false, true, false, true, true, false, true, false, true, false, true],
      retuneSpeedMs: 65,
      humanizePercent: 55,
      flexTunePercent: 60,
      formantPreserve: true,
      formantShiftSemitones: 0,
    },
    mastering: {
      ...defaultMastering,
      eqPresenceDb: 1.5,
      eqAirDb: 2.0,
      compRatio: 3,
    },
  },
];

function buildCloudResponse(): CloudStatusResponse {
  const list = RELEASES[cloudState.channel];
  const latest = list[0];
  return {
    installedVersion: cloudState.installedVersion,
    channel: cloudState.channel,
    lastCheckedAt: cloudState.lastCheckedAt,
    autoUpdateEnabled: cloudState.autoUpdateEnabled,
    updateAvailable: cloudState.installedVersion !== latest.version,
    latestRelease: latest,
    history: list,
  };
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);
  return {
    dosTime: ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f),
    dosDate: (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f),
  };
}

interface ZipEntry {
  name: string;
  data: Buffer;
  executable?: boolean;
}

function buildZipArchive(entries: ZipEntry[]): Buffer {
  const { dosTime, dosDate } = toDosDateTime(new Date());
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const uncompressed = entry.data;
    const compressed = deflateRawSync(uncompressed, { level: 6 });
    const checksum = crc32(uncompressed);
    const flags = 0x0800; // UTF-8 filename encoding

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(8, 8); // DEFLATE
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    const unixMode = entry.executable ? 0o100755 : 0o100644;
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // Unix, ZIP 2.0
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(8, 10); // DEFLATE
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((unixMode << 16) >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

const SCALE_INDEX_MAP: Record<ScaleId, number> = {
  chromatic: 0,
  major: 1,
  natural_minor: 2,
  harmonic_minor: 3,
  melodic_minor: 4,
  dorian: 5,
  phrygian: 6,
  minor_pentatonic: 7,
  major_pentatonic: 8,
};

const SCALE_PATTERNS: readonly number[] = [
  0b111111111111, // chromatic
  0b101010110101, // major
  0b010110101101, // natural_minor
  0b100110101101, // harmonic_minor
  0b101010101101, // melodic_minor
  0b011010101101, // dorian
  0b010110101011, // phrygian
  0b010010101001, // minor_pentatonic
  0b001010010101, // major_pentatonic
];

const INPUT_TYPE_MAP: Record<VocalInputType, number> = {
  low_male: 0,
  alto_tenor: 1,
  soprano: 2,
};

function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  return Math.round(clampFinite(value, min, max, fallback));
}

function formatCppFloat(value: number, decimals = 3): string {
  const rounded = Number(value.toFixed(decimals));
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  const text = String(safe);
  return text.includes('.') ? `${text}f` : `${text}.0f`;
}

function computeScaleMask(rootNote: number, scaleIndex: number): number {
  const pattern = SCALE_PATTERNS[scaleIndex] ?? 0x0fff;
  const root = ((rootNote % 12) + 12) % 12;
  let rotated = 0;
  for (let i = 0; i < 12; i++) {
    if ((pattern & (1 << i)) !== 0) {
      rotated |= 1 << ((i + root) % 12);
    }
  }
  return rotated === 0 ? 0x0fff : rotated;
}

function generateDefaultPresetHeader(raw?: Partial<TunerSettings>): string {
  const bypass = raw?.bypass === true;
  const inputType =
    typeof raw?.inputType === 'string' && raw.inputType in INPUT_TYPE_MAP
      ? INPUT_TYPE_MAP[raw.inputType as VocalInputType]
      : 1;
  const rootNote = clampInt(raw?.rootNote, 0, 11, 9);
  const scaleIndex =
    typeof raw?.scaleId === 'string' && raw.scaleId in SCALE_INDEX_MAP
      ? SCALE_INDEX_MAP[raw.scaleId as ScaleId]
      : 2;

  let noteMask = computeScaleMask(rootNote, scaleIndex);
  if (Array.isArray(raw?.customNoteMask) && raw.customNoteMask.length === 12) {
    let custom = 0;
    for (let i = 0; i < 12; i++) {
      if (raw.customNoteMask[i] === true) {
        custom |= 1 << i;
      }
    }
    if (custom !== 0) {
      noteMask = custom;
    }
  }

  const retuneSpeedMs = clampFinite(raw?.retuneSpeedMs, 0.1, 800, 18);
  const correctionEnabled = raw?.correctionEnabled !== false;
  const correctionPercent = clampFinite(raw?.correctionPercent, 1, 100, 100);
  const noteTransitionMs = clampFinite(raw?.noteTransitionMs, 0.1, 800, 40);
  const toleranceCents = clampFinite(raw?.toleranceCents, 0, 100, 0);
  const toleranceTimeMs = clampFinite(raw?.toleranceTimeMs, 0, 500, 0);
  const linkSpeedTransition = raw?.linkSpeedTransition === true;
  const vibratoEnabled = raw?.vibratoEnabled !== false;
  const humanizePercent = clampFinite(raw?.humanizePercent, 0, 100, 25);
  const flexTunePercent = clampFinite(raw?.flexTunePercent, 0, 100, 30);
  const formantPreserve = raw?.formantPreserve !== false;
  const formantShiftSemitones = clampFinite(raw?.formantShiftSemitones, -12, 12, 0);
  const inputGateDb = clampFinite(raw?.inputGateDb, -60, -10, -38);
  const dryWetMix = clampFinite(raw?.dryWetMix, 0, 100, 100);
  const outputGainDb = clampFinite(raw?.outputGainDb, -12, 12, 0);
  const vibratoControlPercent = clampFinite(raw?.vibratoControlPercent, -100, 100, 0);
  const vibratoRateHz = clampFinite(raw?.vibratoRateHz, 3.5, 8.0, 5.5);
  const vibratoOnsetMs = clampFinite(raw?.vibratoOnsetMs, 0, 600, 180);
  const transposeSemitones = clampFinite(raw?.transposeSemitones, -12, 12, 0);
  const referencePitchHz = clampFinite(raw?.referencePitchHz, 415, 465, 440);
  const sibilantGuardPercent = clampFinite(raw?.sibilantGuard, 0, 100, 85);
  const midiTargetEnabled = raw?.midiTargetEnabled === true;
  const harmonyEnabled = raw?.harmonyEnabled === true;
  const harmonyMixPercent = clampFinite(raw?.harmonyMix, 0, 100, 35);
  const harmonyDegree1 = clampInt(raw?.harmonyVoices?.[0]?.degree, -7, 7, 2);
  const harmonyDegree2 = clampInt(raw?.harmonyVoices?.[1]?.degree, -7, 7, -2);
  const qualityModeHq = raw?.qualityMode === 'high_quality';
  const maskHex = `0x${noteMask.toString(16).toUpperCase().padStart(4, '0')}`;

  return `#pragma once

#include <cstdint>

namespace vokaltune::defaults {

constexpr bool kBypass = ${bypass ? 'true' : 'false'};
constexpr int kInputType = ${inputType};           // 0 = LowMale, 1 = AltoTenor, 2 = Soprano
constexpr int kRootNote = ${rootNote};            // 0 = C ... 9 = A ... 11 = B
constexpr int kScaleIndex = ${scaleIndex};          // 0 = Chromatic ... 8 = Major Pentatonic
constexpr uint16_t kNoteMask = ${maskHex};
constexpr float kRetuneSpeedMs = ${formatCppFloat(retuneSpeedMs)};
constexpr bool kCorrectionEnabled = ${correctionEnabled ? 'true' : 'false'};
constexpr float kCorrectionPercent = ${formatCppFloat(correctionPercent)};
constexpr float kNoteTransitionMs = ${formatCppFloat(noteTransitionMs)};
constexpr float kToleranceCents = ${formatCppFloat(toleranceCents)};
constexpr float kToleranceTimeMs = ${formatCppFloat(toleranceTimeMs)};
constexpr bool kLinkSpeedTransition = ${linkSpeedTransition ? 'true' : 'false'};
constexpr bool kVibratoEnabled = ${vibratoEnabled ? 'true' : 'false'};
constexpr float kHumanizePercent = ${formatCppFloat(humanizePercent)};
constexpr float kFlexTunePercent = ${formatCppFloat(flexTunePercent)};
constexpr bool kFormantPreserve = ${formantPreserve ? 'true' : 'false'};
constexpr float kFormantShiftSemitones = ${formatCppFloat(formantShiftSemitones)};
constexpr float kInputGateDb = ${formatCppFloat(inputGateDb)};
constexpr float kDryWetMix = ${formatCppFloat(dryWetMix)};
constexpr float kOutputGainDb = ${formatCppFloat(outputGainDb)};
constexpr float kVibratoControlPercent = ${formatCppFloat(vibratoControlPercent)};
constexpr float kVibratoRateHz = ${formatCppFloat(vibratoRateHz)};
constexpr float kVibratoOnsetMs = ${formatCppFloat(vibratoOnsetMs)};
constexpr float kTransposeSemitones = ${formatCppFloat(transposeSemitones)};
constexpr float kReferencePitchHz = ${formatCppFloat(referencePitchHz)};
constexpr float kSibilantGuardPercent = ${formatCppFloat(sibilantGuardPercent)};
constexpr bool kMidiTargetEnabled = ${midiTargetEnabled ? 'true' : 'false'};
constexpr bool kHarmonyEnabled = ${harmonyEnabled ? 'true' : 'false'};
constexpr float kHarmonyMixPercent = ${formatCppFloat(harmonyMixPercent)};
constexpr int kHarmonyDegree1 = ${harmonyDegree1};
constexpr int kHarmonyDegree2 = ${harmonyDegree2};
constexpr bool kQualityModeHq = ${qualityModeHq ? 'true' : 'false'};

} // namespace vokaltune::defaults
`;
}

const SKIPPED_NATIVE_ENTRIES = new Set([
  'build',
  'cmake-build-debug',
  'cmake-build-release',
  '.DS_Store',
]);

function collectNativeProjectEntries(
  rootDir: string,
  zipPrefix: string,
  defaultPresetHeader: string
): ZipEntry[] {
  const entries: ZipEntry[] = [];
  const walk = (absDir: string, relDir: string) => {
    const items = fs.readdirSync(absDir, { withFileTypes: true });
    items.sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      if (SKIPPED_NATIVE_ENTRIES.has(item.name) || item.isSymbolicLink()) {
        continue;
      }
      const absPath = path.join(absDir, item.name);
      const relPosix = relDir ? `${relDir}/${item.name}` : item.name;
      if (item.isDirectory()) {
        walk(absPath, relPosix);
      } else if (item.isFile()) {
        const data =
          relPosix === 'Source/DefaultPreset.h'
            ? Buffer.from(defaultPresetHeader, 'utf8')
            : fs.readFileSync(absPath);
        entries.push({
          name: `${zipPrefix}/${relPosix}`,
          data,
          executable: item.name.endsWith('.sh'),
        });
      }
    }
  };
  walk(rootDir, '');
  return entries;
}

async function startServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/cloud/status', (_req, res) => {
    cloudState.lastCheckedAt = new Date().toISOString();
    res.json(buildCloudResponse());
  });

  app.post('/api/cloud/settings', (req, res) => {
    const { channel, autoUpdateEnabled } = req.body ?? {};
    if (channel === 'stable' || channel === 'low-latency-beta') {
      cloudState.channel = channel;
    }
    if (typeof autoUpdateEnabled === 'boolean') {
      cloudState.autoUpdateEnabled = autoUpdateEnabled;
    }
    cloudState.lastCheckedAt = new Date().toISOString();
    res.json(buildCloudResponse());
  });

  app.post('/api/cloud/install', (_req, res) => {
    const latest = RELEASES[cloudState.channel][0];
    cloudState.installedVersion = latest.version;
    cloudState.lastCheckedAt = new Date().toISOString();
    res.json(buildCloudResponse());
  });

  app.get('/api/presets', (_req, res) => {
    res.json(presetsStore);
  });

  app.post('/api/presets', (req, res) => {
    const body = req.body as Partial<VocalPreset> | undefined;
    if (!body?.name || !body.tuner || !body.mastering) {
      res.status(400).json({ error: 'Некоректні дані пресету' });
      return;
    }
    const created: VocalPreset = {
      id: `preset-${Date.now()}`,
      name: String(body.name).slice(0, 80),
      author: String(body.author || 'Користувач REAPER').slice(0, 50),
      category: String(body.category || 'Користувацький').slice(0, 40),
      updatedAt: new Date().toISOString().slice(0, 10),
      tuner: body.tuner,
      mastering: body.mastering,
    };
    presetsStore.unshift(created);
    res.status(201).json(created);
  });

  app.delete('/api/presets/:id', (req, res) => {
    const idx = presetsStore.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Пресет не знайдено' });
      return;
    }
    presetsStore.splice(idx, 1);
    res.status(204).end();
  });

  app.post('/api/export/vst3-ara-zip', (req, res) => {
    const nativeDir = path.join(__dirname, 'native', 'VokalTuneVST3');
    if (!fs.existsSync(nativeDir)) {
      res.status(500).json({ error: 'Каталог проєкту VST3/ARA2 не знайдено на сервері.' });
      return;
    }
    try {
      const body = req.body as { tuner?: Partial<TunerSettings> } | undefined;
      const header = generateDefaultPresetHeader(body?.tuner);
      const entries = collectNativeProjectEntries(nativeDir, 'VokalTuneVST3', header);
      const zipBuffer = buildZipArchive(entries);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="BravoUA_VokalTune_VST3_ARA2_Project.zip"'
      );
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Length', String(zipBuffer.length));
      res.status(200).send(zipBuffer);
    } catch (err) {
      console.error('Failed to build VST3/ARA2 ZIP archive:', err);
      res.status(500).json({ error: 'Не вдалося сформувати ZIP-архів проєкту VST3/ARA2.' });
    }
  });

  app.post('/api/export/bravoua-suite-zip', (req, res) => {
    try {
      const body = req.body as
        | { tuner?: Partial<TunerSettings>; mastering?: Partial<MasteringChainSettings> }
        | undefined;
      const mergedTuner: TunerSettings = {
        ...defaultTuner,
        ...(body?.tuner ?? {}),
      } as TunerSettings;
      const mergedMastering: MasteringChainSettings = {
        ...defaultMastering,
        ...(body?.mastering ?? {}),
      };
      const suiteFiles = buildBravoUaJsfxSuiteFiles(
        mergedTuner,
        mergedMastering,
        generateReaperJsfxPlugin,
        generateReaperFxChain,
        generateReaperLuaScript
      );
      const entries: ZipEntry[] = suiteFiles.map((f) => ({
        name: f.path,
        data: Buffer.from(f.content, 'utf8'),
      }));
      const zipBuffer = buildZipArchive(entries);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="BravoUA_REAPER_Suite.zip"'
      );
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Length', String(zipBuffer.length));
      res.status(200).send(zipBuffer);
    } catch (err) {
      console.error('Failed to build BravoUA suite ZIP:', err);
      res.status(500).json({ error: 'Не вдалося сформувати архів BravoUA.' });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VokalTune VST3 Studio running at http://localhost:${PORT} (0.0.0.0:${PORT})`);
    console.log('Відкрийте http://localhost:' + PORT + ' у браузері (Ctrl+C для зупинки сервера)');
  });
}

startServer();
