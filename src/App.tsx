import { useCallback, useEffect, useRef, useState } from 'react';
import { Moon, Sun, Zap } from 'lucide-react';
import { VokalTuneDspEngine } from './audio/dspEngine';
import {
  buildStandardMidiFile,
  generateReaperFxChain,
  generateReaperJsfxPlugin,
  generateReaperLuaScript,
} from './audio/midiExport';
import {
  NOTE_NAMES_SHARP,
  SCALES,
  buildNoteMask,
  detectKeyFromMidiSamples,
  midiToNoteName,
} from './audio/musicTheory';
import { AbCompareSwitch } from './components/AbCompareSwitch';
import { AutoTunePlugin } from './components/AutoTunePlugin';
import { CloudUpdatesView } from './components/CloudUpdatesView';
import {
  FileProcessorPanel,
  type LoadedFileMeta,
  type RenderedFileArtifact,
} from './components/FileProcessorPanel';
import { MasteringRack } from './components/MasteringRack';
import { ReaperExportView } from './components/ReaperExportView';
import { ReaperPluginModal } from './components/ReaperPluginModal';
import { SpectrumAnalyzer } from './components/SpectrumAnalyzer';
import { StudioTooltip } from './components/StudioTooltip';
import { TopBar } from './components/TopBar';
import { VocalRecorderPanel } from './components/VocalRecorderPanel';
import type {
  AbCompareMode,
  CapturedMidiNote,
  InputSourceMode,
  LiveTelemetry,
  MasteringChainSettings,
  NavigationView,
  PitchPoint,
  RecordedVocalTake,
  RecordingSignalMode,
  TunerSettings,
  VocalPreset,
  EditableVocalNote,
  GraphAnalysisData,
} from './types/studio';

const INITIAL_TUNER: TunerSettings = {
  bypass: false,
  inputType: 'alto_tenor',
  rootNote: 9, // A
  scaleId: 'natural_minor',
  customNoteMask: buildNoteMask(9, 'natural_minor'),
  retuneSpeedMs: 18,
  humanizePercent: 25,
  flexTunePercent: 30,
  formantPreserve: true,
  formantShiftSemitones: 0,
  inputGateDb: -38,
  bufferSize: 64,
  dryWetMix: 100,
  outputGainDb: 0,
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
  harmonyVoices: [
    { id: 'v1', enabled: true, degree: -2, gainDb: -4, pan: -0.55, delayMs: 11, detuneCents: -4, formantShiftSemitones: 0 },
    { id: 'v2', enabled: true, degree: 2, gainDb: -4, pan: 0.55, delayMs: 14, detuneCents: 4, formantShiftSemitones: 0 },
    { id: 'v3', enabled: false, degree: 4, gainDb: -6, pan: 0.78, delayMs: 18, detuneCents: 6, formantShiftSemitones: 0 },
    { id: 'v4', enabled: false, degree: -7, gainDb: -7, pan: 0, delayMs: 9, detuneCents: 0, formantShiftSemitones: -2 },
  ],
  correctionEnabled: true,
  correctionPercent: 100,
  noteTransitionMs: 40,
  toleranceCents: 0,
  toleranceTimeMs: 0,
  linkSpeedTransition: false,
  vibratoEnabled: true,
};

const INITIAL_MASTERING: MasteringChainSettings = {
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

const INITIAL_TELEMETRY: LiveTelemetry = {
  signalDetected: false,
  inputLevelDb: -60,
  outputLevelDb: -60,
  gainReductionDb: 0,
  detectedFreqHz: 0,
  detectedMidiFloat: 0,
  targetMidiNote: 0,
  centError: 0,
  noteName: '—',
  targetNoteName: '—',
  confidence: 0,
  latencyMs: 3.43,
  cpuLoadPercent: 0.3,
  lufsIntegrated: -60,
};

function triggerBlobDownload(data: BlobPart, mimeType: string, filename: string) {
  const blob = new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function App() {
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('vokaltune-theme');
      return saved ? saved === 'dark' : true;
    } catch {
      return true;
    }
  });

  const [activeView, setActiveView] = useState<NavigationView>('tuner');
  const [tuner, setTuner] = useState<TunerSettings>(INITIAL_TUNER);
  const [graphAnalysis, setGraphAnalysis] = useState<GraphAnalysisData | null>(null);
  const [graphNotes, setGraphNotes] = useState<EditableVocalNote[]>([]);
  const [graphUndoStack, setGraphUndoStack] = useState<EditableVocalNote[][]>([]);
  const [graphRedoStack, setGraphRedoStack] = useState<EditableVocalNote[][]>([]);
  const [activeMidiTargetNote, setActiveMidiTargetNote] = useState<number | null>(null);

  // Graceful Web MIDI API listener for live MIDI Target Pitch control
  useEffect(() => {
    const nav = navigator as Navigator & {
      requestMIDIAccess?: () => Promise<{ inputs: { values: () => Iterable<{ onmidimessage: ((e: { data: Uint8Array | null }) => void) | null }> } }>;
    };
    if (!nav.requestMIDIAccess) return;
    let cancelled = false;
    nav
      .requestMIDIAccess()
      .then((access) => {
        if (cancelled) return;
        const onMsg = (e: { data: Uint8Array | null }) => {
          if (!e.data || e.data.length < 3) return;
          const [status, note, vel] = e.data;
          const cmd = status & 0xf0;
          if (cmd === 0x90 && vel > 0) {
            setActiveMidiTargetNote(note);
            engineRef.current?.setMidiTargetNote(note);
          } else if (cmd === 0x80 || (cmd === 0x90 && vel === 0)) {
            setActiveMidiTargetNote((cur) => {
              if (cur === note) {
                engineRef.current?.setMidiTargetNote(null);
                return null;
              }
              return cur;
            });
          }
        };
        for (const input of access.inputs.values()) {
          input.onmidimessage = onMsg;
        }
      })
      .catch(() => {
        // MIDI access not available or denied — ignore silently
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleAnalyzeGraphMode = () => {
    if (!engineRef.current) return;
    const result = engineRef.current.analyzeLoadedFileForGraphMode(
      undefined,
      renderFromStart ? fileStartOffsetSec : 0
    );
    if (!result) {
      showNotice('error', 'Спочатку завантажте аудіофайл для аналізу Graph Mode.');
      return;
    }
    setGraphAnalysis(result);
    setGraphNotes(result.notes);
    setGraphUndoStack([]);
    setGraphRedoStack([]);
    showNotice('info', `Глобальний аналіз Вітербі завершено: знайдено ${result.notes.length} нот.`);
  };

  const handleChangeGraphNotes = (next: EditableVocalNote[], pushUndo = true) => {
    if (pushUndo) {
      setGraphUndoStack((prev) => [...prev.slice(-24), graphNotes]);
      setGraphRedoStack([]);
    }
    setGraphNotes(next);
  };

  const handleGraphUndo = () => {
    if (graphUndoStack.length === 0) return;
    const prev = graphUndoStack[graphUndoStack.length - 1];
    setGraphRedoStack((r) => [...r, graphNotes]);
    setGraphUndoStack((u) => u.slice(0, -1));
    setGraphNotes(prev);
  };

  const handleGraphRedo = () => {
    if (graphRedoStack.length === 0) return;
    const next = graphRedoStack[graphRedoStack.length - 1];
    setGraphUndoStack((u) => [...u, graphNotes]);
    setGraphRedoStack((r) => r.slice(0, -1));
    setGraphNotes(next);
  };
  const [mastering, setMastering] = useState<MasteringChainSettings>(INITIAL_MASTERING);
  const [sourceMode, setSourceMode] = useState<InputSourceMode>('demo');
  const [loadedFileName, setLoadedFileName] = useState<string | null>(null);
  const [loadedFileMeta, setLoadedFileMeta] = useState<LoadedFileMeta | null>(null);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);
  const [fileStartOffsetSec, setFileStartOffsetSec] = useState(0);
  const [filePlayheadSec, setFilePlayheadSec] = useState(0);
  const [renderFromStart, setRenderFromStart] = useState(false);
  const [isRenderingFile, setIsRenderingFile] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderedResult, setRenderedResult] = useState<RenderedFileArtifact | null>(null);
  const renderedBlobRef = useRef<Blob | null>(null);
  const renderedUrlRef = useRef<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [abMode, setAbMode] = useState<AbCompareMode>('after');
  const [telemetry, setTelemetry] = useState<LiveTelemetry>(INITIAL_TELEMETRY);
  const [pitchHistory, setPitchHistory] = useState<PitchPoint[]>([]);
  const [capturedNotes, setCapturedNotes] = useState<CapturedMidiNote[]>([]);
  const [notice, setNotice] = useState<{ type: 'info' | 'error'; text: string } | null>(
    null
  );
  const [isRecording, setIsRecording] = useState(false);
  const [recordingMode, setRecordingMode] = useState<RecordingSignalMode>('wet');
  const [recordingElapsedSec, setRecordingElapsedSec] = useState(0);
  const [recordedTakes, setRecordedTakes] = useState<RecordedVocalTake[]>([]);
  const [activeTakeId, setActiveTakeId] = useState<string | null>(null);
  const [reaperModalOpen, setReaperModalOpen] = useState(false);
  const [isExportingVst3, setIsExportingVst3] = useState(false);
  const [isExportingSuite, setIsExportingSuite] = useState(false);
  const [selectedInputDeviceId, setSelectedInputDeviceId] = useState('');
  const [selectedOutputDeviceId, setSelectedOutputDeviceId] = useState('');
  const takeCounterRef = useRef(1);
  const punchHoldingRef = useRef(false);

  const engineRef = useRef<VokalTuneDspEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new VokalTuneDspEngine(INITIAL_TUNER, INITIAL_MASTERING);
  }

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      window.localStorage.setItem('vokaltune-theme', isDark ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [isDark]);

  useEffect(() => {
    engineRef.current?.applySettings(tuner, mastering);
  }, [tuner, mastering]);

  useEffect(() => {
    let rafId = 0;
    let lastUiUpdate = 0;

    const loop = (now: number) => {
      if (engineRef.current) {
        const nextTelemetry = engineRef.current.tickTelemetry();
        if (now - lastUiUpdate >= 32) {
          lastUiUpdate = now;
          setTelemetry(nextTelemetry);
          setPitchHistory([...engineRef.current.pitchHistory]);
          setCapturedNotes([...engineRef.current.capturedNotes]);
          setFilePlayheadSec(engineRef.current.getFilePlaybackState().playheadSec);
        }
      }
      if (isRunning) {
        rafId = window.requestAnimationFrame(loop);
      }
    };

    if (isRunning) {
      rafId = window.requestAnimationFrame(loop);
    } else if (engineRef.current) {
      setTelemetry(engineRef.current.tickTelemetry());
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isRunning]);

  useEffect(() => {
    return () => {
      engineRef.current?.stop();
      if (renderedUrlRef.current) {
        URL.revokeObjectURL(renderedUrlRef.current);
        renderedUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isRecording) {
      setRecordingElapsedSec(0);
      return;
    }
    const start = performance.now();
    const id = window.setInterval(() => {
      setRecordingElapsedSec((performance.now() - start) / 1000);
    }, 100);
    return () => window.clearInterval(id);
  }, [isRecording]);

  const setBypassImmediate = useCallback((bypass: boolean) => {
    setTuner((prev) => {
      const next = { ...prev, bypass };
      engineRef.current?.applySettings(next, mastering);
      return next;
    });
  }, [mastering]);

  const toggleBypassImmediate = useCallback(() => {
    setTuner((prev) => {
      const next = { ...prev, bypass: !prev.bypass };
      engineRef.current?.applySettings(next, mastering);
      return next;
    });
  }, [mastering]);

  const toggleAbModeImmediate = useCallback(() => {
    setAbMode((prev) => {
      const next: AbCompareMode = prev === 'after' ? 'before' : 'after';
      engineRef.current?.setAbCompareMode(next);
      return next;
    });
  }, []);

  // Global Spacebar (Auto-Tune Punch-In) & KeyB (Full-Chain A/B Before/After) hotkeys
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        toggleBypassImmediate();
      } else if (e.code === 'KeyB') {
        e.preventDefault();
        toggleAbModeImmediate();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleAbModeImmediate, toggleBypassImmediate]);

  const showNotice = useCallback((type: 'info' | 'error', text: string) => {
    setNotice({ type, text });
  }, []);

  const handlePunchHoldStart = () => {
    punchHoldingRef.current = true;
    setBypassImmediate(false);
  };

  const handlePunchHoldEnd = () => {
    if (!punchHoldingRef.current) return;
    punchHoldingRef.current = false;
    setBypassImmediate(true);
  };

  const handleToggleRecording = async () => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    if (!engineRef.current) return;
    if (isRecording) {
      const take = await engineRef.current.stopMicRecording(takeCounterRef.current);
      setIsRecording(false);
      if (take) {
        takeCounterRef.current += 1;
        setRecordedTakes((prev) => [take, ...prev].slice(0, 6));
        showNotice(
          'info',
          `Записано «${take.name}» (${take.durationSec.toFixed(1)} с). Натисніть «Тестувати в автотюні» або завантажте .WAV.`
        );
      } else {
        showNotice('error', 'Запис занадто короткий. Спробуйте записати довшу вокальну фразу.');
      }
      return;
    }

    try {
      setNotice(null);
      setActiveTakeId(null);
      setSourceMode('mic');
      await engineRef.current.startMicRecording(recordingMode);
      setIsRunning(true);
      setIsRecording(true);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Не вдалося отримати доступ до мікрофона для запису.';
      showNotice('error', msg);
      setIsRecording(false);
    }
  };

  const clearRenderedResult = useCallback(() => {
    if (renderedUrlRef.current) {
      URL.revokeObjectURL(renderedUrlRef.current);
      renderedUrlRef.current = null;
    }
    renderedBlobRef.current = null;
    setRenderedResult(null);
  }, []);

  const handleTestTakeInTuner = async (take: RecordedVocalTake) => {
    if (!engineRef.current) return;
    if (isRecording) {
      await engineRef.current.stopMicRecording(takeCounterRef.current);
      setIsRecording(false);
    }
    try {
      const fileLabel = `${take.name}.wav`;
      await engineRef.current.loadAudioBuffer(take.audioBuffer, fileLabel);
      setSourceMode('file');
      setLoadedFileName(fileLabel);
      setLoadedFileMeta(engineRef.current.getLoadedFileMeta());
      setWaveformPeaks(engineRef.current.getLoadedFileWaveformPeaks());
      setFileStartOffsetSec(0);
      setFilePlayheadSec(0);
      setRenderFromStart(false);
      clearRenderedResult();
      setActiveTakeId(take.id);
      setIsRunning(true);
      showNotice(
        'info',
        `Дубль «${take.name}» запущено по колу через автотюн — змінюйте швидкість корекції, тональність і форманту в реальному часі або натисніть «Обробити і зберегти .WAV».`
      );
    } catch {
      showNotice('error', 'Не вдалося відтворити записаний дубль.');
    }
  };

  const handleDownloadTakeWav = (take: RecordedVocalTake) => {
    const safeName = take.name.toLowerCase().replace(/[^a-z0-9а-яіїєґ]+/gi, '_');
    triggerBlobDownload(take.wavBlob, 'audio/wav', `${safeName}_${take.signalMode}.wav`);
  };

  const handleDownloadTakeCompressed = (take: RecordedVocalTake) => {
    if (!take.compressedBlob) return;
    const safeName = take.name.toLowerCase().replace(/[^a-z0-9а-яіїєґ]+/gi, '_');
    triggerBlobDownload(
      take.compressedBlob,
      take.compressedBlob.type || 'audio/webm',
      `${safeName}_${take.signalMode}.${take.compressedExt}`
    );
  };

  const handleDeleteTake = (id: string) => {
    setRecordedTakes((prev) => prev.filter((t) => t.id !== id));
    if (activeTakeId === id) {
      setActiveTakeId(null);
    }
  };

  const handleStartStop = async () => {
    if (!engineRef.current) return;
    if (isRunning) {
      if (isRecording) {
        const take = await engineRef.current.stopMicRecording(takeCounterRef.current);
        setIsRecording(false);
        if (take) {
          takeCounterRef.current += 1;
          setRecordedTakes((prev) => [take, ...prev].slice(0, 6));
        }
      }
      engineRef.current.stop();
      setIsRunning(false);
      setCapturedNotes([...engineRef.current.capturedNotes]);
      return;
    }

    try {
      setNotice(null);
      await engineRef.current.start(sourceMode);
      setIsRunning(true);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Не вдалося запустити аудіодвигун. Перевірте доступ до мікрофона.';
      showNotice('error', msg);
      setIsRunning(false);
    }
  };

  const handleChangeSourceMode = async (mode: InputSourceMode) => {
    setSourceMode(mode);
    if (isRunning && engineRef.current) {
      try {
        await engineRef.current.start(mode);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Помилка перемикання джерела сигналу.';
        showNotice('error', msg);
        setIsRunning(false);
      }
    }
  };

  const handleUploadFile = async (file: File) => {
    if (!engineRef.current) return;
    try {
      const name = await engineRef.current.loadAudioFile(file);
      setLoadedFileName(name);
      setLoadedFileMeta(engineRef.current.getLoadedFileMeta());
      setWaveformPeaks(engineRef.current.getLoadedFileWaveformPeaks());
      setFileStartOffsetSec(0);
      setFilePlayheadSec(0);
      setRenderFromStart(false);
      clearRenderedResult();
      setSourceMode('file');
      if (isRunning) {
        await engineRef.current.start('file');
      }
      showNotice(
        'info',
        `Завантажено аудіофайл «${name}». Прокрутіть хвилю для вибору точки старту та натисніть «Слухати» або «Обробити і зберегти .WAV».`
      );
    } catch {
      showNotice('error', 'Не вдалося декодувати аудіофайл. Спробуйте WAV, MP3, M4A або OGG.');
    }
  };

  const handleSeekFileStartOffset = (offsetSec: number) => {
    if (!engineRef.current) return;
    const clamped = engineRef.current.setFileStartOffset(offsetSec);
    setFileStartOffsetSec(clamped);
    setFilePlayheadSec(clamped);
  };

  const handleToggleFilePreview = async () => {
    if (!engineRef.current) return;
    if (isRunning && sourceMode === 'file') {
      engineRef.current.stop();
      setIsRunning(false);
      setCapturedNotes([...engineRef.current.capturedNotes]);
      setFilePlayheadSec(engineRef.current.getFilePlaybackState().playheadSec);
      return;
    }
    try {
      setNotice(null);
      setSourceMode('file');
      await engineRef.current.start('file');
      setIsRunning(true);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Не вдалося відтворити завантажений файл.';
      showNotice('error', msg);
      setIsRunning(false);
    }
  };

  const handleRenderAndSaveFile = async () => {
    if (!engineRef.current || isRenderingFile) return;
    setIsRenderingFile(true);
    setRenderProgress(0);
    setNotice(null);

    try {
      const offsetForRender = renderFromStart ? fileStartOffsetSec : 0;
      const result = await engineRef.current.renderLoadedFileOffline(
        (pct) => {
          setRenderProgress(pct);
        },
        undefined,
        offsetForRender,
        graphNotes.length > 0 ? graphNotes : undefined
      );

      const baseName = (loadedFileMeta?.name ?? loadedFileName ?? 'vocal').replace(
        /\.[^/.]+$/,
        ''
      );
      const outFilename = `${baseName}_vokaltune.wav`;

      if (renderedUrlRef.current) {
        URL.revokeObjectURL(renderedUrlRef.current);
      }
      const nextUrl = URL.createObjectURL(result.wavBlob);
      renderedUrlRef.current = nextUrl;
      renderedBlobRef.current = result.wavBlob;

      if (result.extractedNotes.length > 0) {
        engineRef.current.capturedNotes = result.extractedNotes;
        setCapturedNotes(result.extractedNotes);
      }

      const now = new Date();
      const timeLabel = now.toLocaleTimeString('uk-UA', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      setRenderedResult({
        filename: outFilename,
        url: nextUrl,
        sizeBytes: result.wavBlob.size,
        durationSec: result.durationSec,
        sampleRate: result.sampleRate,
        channels: result.channels,
        extractedNotesCount: result.extractedNotes.length,
        createdAt: timeLabel,
      });

      triggerBlobDownload(result.wavBlob, 'audio/wav', outFilename);
      showNotice(
        'info',
        `Файл «${outFilename}» успішно оброблено (${result.extractedNotes.length} MIDI-нот) і збережено.`
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Не вдалося обробити аудіофайл.';
      showNotice('error', msg);
    } finally {
      setIsRenderingFile(false);
    }
  };

  const handleDownloadRenderedFile = () => {
    if (!renderedBlobRef.current || !renderedResult) return;
    triggerBlobDownload(
      renderedBlobRef.current,
      'audio/wav',
      renderedResult.filename
    );
  };

  const handleClearSession = () => {
    engineRef.current?.clearSession();
    setPitchHistory([]);
    setCapturedNotes([]);
    showNotice('info', 'Графік пітчу та буфер MIDI-нот очищено.');
  };

  const handleGenerateDemoNotes = () => {
    const demoMidi = [57, 60, 62, 64, 67, 64, 62, 60];
    const generated: CapturedMidiNote[] = demoMidi.map((midi, i) => ({
      id: `demo-note-${i + 1}`,
      midiNote: midi,
      noteName: midiToNoteName(midi),
      startSec: i * 0.65,
      durationSec: 0.58,
      velocity: 96 + (i % 3) * 8,
      avgCentCorrection: (i % 2 === 0 ? -1 : 1) * (14 + i * 2),
    }));
    if (engineRef.current) {
      engineRef.current.capturedNotes = generated;
    }
    setCapturedNotes(generated);
    showNotice('info', 'Сформовано тестову вокальну партію (8 нот у A minor) для експорту.');
  };

  const handleExportMidi = (opts?: {
    bpm: number;
    quantizeGrid: 'free' | '1/16' | '1/8';
    includePitchBend: boolean;
    trackName: string;
  }) => {
    const notesToExport = capturedNotes;
    if (notesToExport.length === 0) {
      setActiveView('reaper');
      showNotice(
        'info',
        'Спочатку запишіть кілька нот через мікрофон/демо або натисніть «Заповнити тестовою фразою».'
      );
      return;
    }

    const bytes = buildStandardMidiFile(notesToExport, {
      bpm: opts?.bpm ?? 120,
      quantizeGrid: opts?.quantizeGrid ?? '1/16',
      includePitchBend: opts?.includePitchBend ?? true,
      trackName: opts?.trackName ?? 'VokalTune_Lead_Vocal',
    });
    const bufferCopy = new Uint8Array(bytes).buffer;
    triggerBlobDownload(bufferCopy, 'audio/midi', 'vokaltune_vocal_export.mid');
    showNotice('info', `Експортовано ${notesToExport.length} нот у файл vokaltune_vocal_export.mid.`);
  };

  const handleExportJsfx = () => {
    const content = generateReaperJsfxPlugin(tuner);
    triggerBlobDownload(content, 'text/plain;charset=utf-8', 'VokalTune_AutoTune.jsfx');
    showNotice(
      'info',
      'Завантажено VokalTune_AutoTune.jsfx (BravoUA). Покладіть його в Effects/BravoUA/ у REAPER та натисніть F5.'
    );
  };

  const handleExportBravoUaSuiteZip = async () => {
    if (isExportingSuite) return;
    setIsExportingSuite(true);
    try {
      const response = await fetch('/api/export/bravoua-suite-zip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tuner, mastering }),
      });
      if (!response.ok) {
        let message = 'Не вдалося сформувати архів BravoUA.';
        try {
          const payload = (await response.json()) as { error?: string };
          if (payload?.error) message = payload.error;
        } catch {
          // ignore non-JSON error payload
        }
        throw new Error(message);
      }
      const blob = await response.blob();
      triggerBlobDownload(blob, 'application/zip', 'BravoUA_REAPER_Suite.zip');
      showNotice(
        'info',
        'Завантажено комплект BravoUA_REAPER_Suite.zip (6 плагінів у папці BravoUA/ + .RfxChain + .lua). Скопіюйте папку в Effects у REAPER та натисніть F5.'
      );
    } catch (err) {
      showNotice(
        'error',
        err instanceof Error ? err.message : 'Помилка формування архіву BravoUA.'
      );
    } finally {
      setIsExportingSuite(false);
    }
  };

  const handleExportVst3AraZip = async () => {
    if (isExportingVst3) return;
    setIsExportingVst3(true);
    try {
      const response = await fetch('/api/export/vst3-ara-zip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tuner }),
      });
      if (!response.ok) {
        let message = 'Не вдалося завантажити проєкт VST3/ARA2.';
        try {
          const payload = (await response.json()) as { error?: string };
          if (payload?.error) message = payload.error;
        } catch {
          // ignore non-JSON error payload
        }
        throw new Error(message);
      }
      const blob = await response.blob();
      triggerBlobDownload(blob, 'application/zip', 'BravoUA_VokalTune_VST3_ARA2_Project.zip');
      showNotice(
        'info',
        'Завантажено архів BravoUA_VokalTune_VST3_ARA2_Project.zip (виробник: BravoUA). Відкрийте README всередині для збірки.'
      );
    } catch (err) {
      showNotice(
        'error',
        err instanceof Error ? err.message : 'Помилка формування архіву VST3/ARA2.'
      );
    } finally {
      setIsExportingVst3(false);
    }
  };

  const handleExportRfxChain = () => {
    const content = generateReaperFxChain(tuner, mastering);
    triggerBlobDownload(content, 'text/plain;charset=utf-8', 'BravoUA_Vocal_Chain.RfxChain');
    showNotice('info', 'Завантажено повний ланцюг BravoUA (BravoUA_Vocal_Chain.RfxChain).');
  };

  const handleExportLuaScript = () => {
    const content = generateReaperLuaScript(tuner);
    triggerBlobDownload(content, 'text/plain;charset=utf-8', 'BravoUA_Setup.lua');
    showNotice('info', 'Завантажено ReaScript (BravoUA_Setup.lua) для автоматичного налаштування доріжки.');
  };

  const handleSelectInputDevice = async (deviceId: string) => {
    setSelectedInputDeviceId(deviceId);
    if (!engineRef.current) return;
    try {
      await engineRef.current.setInputDevice(deviceId || null);
      showNotice(
        'info',
        deviceId
          ? 'Вхідний аудіопристрій оновлено.'
          : 'Вхідний пристрій: системний за замовчуванням.'
      );
    } catch (err) {
      showNotice(
        'error',
        err instanceof Error ? err.message : 'Не вдалося перемкнути вхідний аудіопристрій.'
      );
    }
  };

  const handleSelectOutputDevice = async (deviceId: string) => {
    setSelectedOutputDeviceId(deviceId);
    if (!engineRef.current) return;
    const ok = await engineRef.current.setOutputDevice(deviceId || null);
    if (ok) {
      showNotice(
        'info',
        deviceId
          ? 'Вихідний аудіопристрій оновлено.'
          : 'Вихідний пристрій: системний за замовчуванням.'
      );
    } else {
      showNotice(
        'error',
        'Браузер не підтримує вибір пристрою виводу. Для маршрутизації у віртуальний кабель скористайтеся Chrome або Edge.'
      );
    }
  };

  const handleAutoDetectKey = () => {
    let detected =
      sourceMode === 'file' && loadedFileMeta
        ? engineRef.current?.detectLoadedFileKey() ?? null
        : null;

    if (!detected) {
      const samples: number[] = [];
      for (const p of pitchHistory) {
        if (p.rawMidi !== null && Number.isFinite(p.rawMidi) && p.confidence >= 45) {
          samples.push(p.rawMidi);
        }
      }
      for (const n of capturedNotes) {
        if (Number.isFinite(n.midiNote)) {
          samples.push(n.midiNote);
        }
      }
      if (samples.length < 4 && loadedFileMeta) {
        detected = engineRef.current?.detectLoadedFileKey() ?? null;
      } else if (samples.length >= 4) {
        detected = detectKeyFromMidiSamples(samples);
      }
    }

    if (!detected) {
      showNotice(
        'info',
        'Недостатньо нот для визначення тональності. Проспівайте фразу 2–3 секунди, запустіть демо або завантажте аудіофайл.'
      );
      return;
    }

    const rootName = NOTE_NAMES_SHARP[detected.rootNote] ?? 'A';
    const scaleLabel = SCALES.find((s) => s.id === detected.scaleId)?.label ?? detected.scaleId;
    const matched = detected;
    setTuner((prev) => ({
      ...prev,
      rootNote: matched.rootNote,
      scaleId: matched.scaleId,
      customNoteMask: buildNoteMask(matched.rootNote, matched.scaleId),
    }));
    const pct = Math.round(matched.confidence <= 1 ? matched.confidence * 100 : matched.confidence);
    showNotice('info', `Auto Key: визначено ${rootName} — ${scaleLabel} (точність ~${pct}%).`);
  };

  const handleApplyPreset = (preset: VocalPreset) => {
    setTuner({
      transposeSemitones: 0,
      referencePitchHz: 440,
      ...preset.tuner,
    });
    setMastering(preset.mastering);
    setActiveView('tuner');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#EAE7E1] dark:bg-[#161918] text-[#242826] dark:text-[#E4E7E5] transition-colors duration-150">
      <TopBar
        activeView={activeView}
        onSelectView={setActiveView}
        onQuickExportMidi={() => handleExportMidi()}
        capturedNotesCount={capturedNotes.length}
      />

      {/* Mobile View Switcher */}
      <div className="md:hidden border-b border-[#C6C1B6] dark:border-[#2C3230] bg-[#F2F0EB] dark:bg-[#1D2120] px-4 py-2 flex items-center gap-2 overflow-x-auto">
        {(
          [
            ['tuner', 'Автотюн'],
            ['mastering', 'Майстеринг'],
            ['reaper', 'REAPER / Плагін'],
            ['cloud', 'Хмара'],
          ] as Array<[NavigationView, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveView(id)}
            className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              activeView === id
                ? 'bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] font-semibold'
                : 'text-[#565C59] dark:text-[#98A19C] hover:text-[#242826] dark:hover:text-[#E4E7E5]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-4 flex flex-col gap-4">
        {/* Workspace Utility Bar: minimal on Tuner view (plugin faceplate carries A/B & Bypass) */}
        <div
          className={`flex flex-wrap items-center justify-between gap-3 ${
            activeView === 'tuner'
              ? 'px-1 py-0.5'
              : 'px-4 py-2 bg-[#F2F0EB] dark:bg-[#1D2120] border border-[#C2BDB2] dark:border-[#333A37] rounded-lg'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2.5">
            {activeView !== 'tuner' && (
              <>
                <AbCompareSwitch
                  mode={abMode}
                  onToggle={toggleAbModeImmediate}
                  placement="bottom"
                />

                <StudioTooltip
                  title="Глобальний перемикач автотюну"
                  description="Миттєво вмикає або вимикає пітч-корекцію. Можна натискати під час співу або запису, щоб створити ефект переходу від живого голосу до автотюну."
                  tip="Гаряча клавіша: Пробіл (Space)."
                  placement="bottom"
                >
                  <button
                    type="button"
                    onClick={toggleBypassImmediate}
                    className={`flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      !tuner.bypass
                        ? 'bg-[#4E6E64] dark:bg-[#84A89B] text-[#F4F2EC] dark:text-[#151817] border-[#425E55] dark:border-[#93B4A8]'
                        : 'bg-[#EFE8DD] dark:bg-[#C5A37A]/15 text-[#6F5231] dark:text-[#DFC4A3] border-[#C5AB89] dark:border-[#C5A37A]/40'
                    }`}
                  >
                    <Zap className="w-3.5 h-3.5" />
                    {!tuner.bypass
                      ? 'Автотюн УВІМК (Пробіл)'
                      : 'Сирий пітч (Пробіл)'}
                  </button>
                </StudioTooltip>
              </>
            )}

            <span className="text-xs text-[#5C625F] dark:text-[#8E9691] hidden sm:inline">
              <span className="font-mono font-semibold text-[#2E3431] dark:text-[#CFD4D1]">Пробіл</span> — автотюн ·{' '}
              <span className="font-mono font-semibold text-[#2E3431] dark:text-[#CFD4D1]">B</span> — A/B «До/Після»
            </span>
          </div>

          <StudioTooltip
            title="Перемкнути тему"
            description="Змінює оформлення студії між світлою (денною) та темною (нічною) темами."
            placement="bottom"
          >
            <button
              type="button"
              onClick={() => setIsDark((prev) => !prev)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#F2F0EB] dark:bg-[#1D2120] border border-[#C2BDB2] dark:border-[#333A37] text-[#2B302D] dark:text-[#DCE0DE] hover:border-[#4E6E64] dark:hover:border-[#84A89B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isDark ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-[#C5A37A]" />
                  Світла тема
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-[#4E6E64]" />
                  Темна тема
                </>
              )}
            </button>
          </StudioTooltip>
        </div>

        {notice && (
          <div
            className={`px-4 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-4 ${
              notice.type === 'error'
                ? 'bg-[#F1E3E1] dark:bg-[#C37C75]/15 border-[#D2B0AC] dark:border-[#C37C75]/40 text-[#723A35] dark:text-[#E4B4AF]'
                : 'bg-[#E3EBE8] dark:bg-[#84A89B]/15 border-[#B9CCC5] dark:border-[#84A89B]/35 text-[#2D473F] dark:text-[#CFE0DA]'
            }`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-xs opacity-75 hover:opacity-100 cursor-pointer shrink-0 font-medium"
            >
              Закрити
            </button>
          </div>
        )}

        {activeView === 'tuner' && (
          <div className="flex-1 flex flex-col gap-5 min-w-0">
            <AutoTunePlugin
              isDark={isDark}
              isRunning={isRunning}
              sourceMode={sourceMode}
              loadedFileName={loadedFileName}
              tuner={tuner}
              abMode={abMode}
              telemetry={telemetry}
              pitchHistory={pitchHistory}
              capturedNotes={capturedNotes}
              onChangeTuner={setTuner}
              onStartStop={handleStartStop}
              onChangeSourceMode={handleChangeSourceMode}
              onUploadFile={handleUploadFile}
              onToggleBypass={toggleBypassImmediate}
              onPunchHoldStart={handlePunchHoldStart}
              onPunchHoldEnd={handlePunchHoldEnd}
              onToggleAbMode={toggleAbModeImmediate}
              onClearSession={handleClearSession}
              onAutoDetectKey={handleAutoDetectKey}
              onOpenReaperModal={() => setReaperModalOpen(true)}
              graphAnalysis={graphAnalysis}
              graphNotes={graphNotes}
              onAnalyzeGraphMode={handleAnalyzeGraphMode}
              onChangeGraphNotes={handleChangeGraphNotes}
              onGraphUndo={handleGraphUndo}
              onGraphRedo={handleGraphRedo}
              canGraphUndo={graphUndoStack.length > 0}
              canGraphRedo={graphRedoStack.length > 0}
              onRenderWithGraphEdits={handleRenderAndSaveFile}
              isRenderingFile={isRenderingFile}
              activeMidiTargetNote={activeMidiTargetNote}
            />
            <FileProcessorPanel
              fileMeta={loadedFileMeta}
              waveformPeaks={waveformPeaks}
              startOffsetSec={fileStartOffsetSec}
              playheadSec={filePlayheadSec}
              renderFromStart={renderFromStart}
              isPreviewPlaying={isRunning && sourceMode === 'file'}
              isRendering={isRenderingFile}
              renderProgress={renderProgress}
              tunerBypass={tuner.bypass}
              renderedResult={renderedResult}
              onUploadFile={handleUploadFile}
              onSeekStartOffset={handleSeekFileStartOffset}
              onToggleRenderFromStart={setRenderFromStart}
              onTogglePreview={handleToggleFilePreview}
              onRenderAndSave={handleRenderAndSaveFile}
              onDownloadRendered={handleDownloadRenderedFile}
            />
            <VocalRecorderPanel
              isRecording={isRecording}
              recordingElapsedSec={recordingElapsedSec}
              recordingMode={recordingMode}
              bypass={tuner.bypass}
              takes={recordedTakes}
              activeTakeId={activeTakeId}
              onChangeRecordingMode={setRecordingMode}
              onToggleRecording={handleToggleRecording}
              onToggleBypass={toggleBypassImmediate}
              onPunchHoldStart={handlePunchHoldStart}
              onPunchHoldEnd={handlePunchHoldEnd}
              onTestTakeInTuner={handleTestTakeInTuner}
              onDownloadWav={handleDownloadTakeWav}
              onDownloadCompressed={handleDownloadTakeCompressed}
              onDeleteTake={handleDeleteTake}
            />
            {engineRef.current && (
              <SpectrumAnalyzer
                isDark={isDark}
                engine={engineRef.current}
                isRunning={isRunning}
                telemetry={telemetry}
              />
            )}
          </div>
        )}

        {activeView === 'mastering' && (
          <MasteringRack
            mastering={mastering}
            abMode={abMode}
            telemetry={telemetry}
            onChange={setMastering}
            onToggleAbMode={toggleAbModeImmediate}
            onExportReaperChain={handleExportRfxChain}
          />
        )}

        {activeView === 'reaper' && (
          <ReaperExportView
            tuner={tuner}
            mastering={mastering}
            capturedNotes={capturedNotes}
            isExportingVst3={isExportingVst3}
            isExportingSuite={isExportingSuite}
            onExportMidi={handleExportMidi}
            onExportVst3Ara={() => void handleExportVst3AraZip()}
            onExportSuite={() => void handleExportBravoUaSuiteZip()}
            onExportJsfx={handleExportJsfx}
            onExportRfxChain={handleExportRfxChain}
            onExportLuaScript={handleExportLuaScript}
            onOpenConnectModal={() => setReaperModalOpen(true)}
            onGenerateDemoNotes={handleGenerateDemoNotes}
          />
        )}

        {activeView === 'cloud' && (
          <CloudUpdatesView
            tuner={tuner}
            mastering={mastering}
            onApplyPreset={handleApplyPreset}
          />
        )}
      </main>

      <ReaperPluginModal
        open={reaperModalOpen}
        tuner={tuner}
        selectedInputDeviceId={selectedInputDeviceId}
        selectedOutputDeviceId={selectedOutputDeviceId}
        isExportingVst3={isExportingVst3}
        isExportingSuite={isExportingSuite}
        onClose={() => setReaperModalOpen(false)}
        onDownloadVst3Ara={() => void handleExportVst3AraZip()}
        onDownloadSuite={() => void handleExportBravoUaSuiteZip()}
        onDownloadJsfx={handleExportJsfx}
        onDownloadRfxChain={handleExportRfxChain}
        onDownloadLua={handleExportLuaScript}
        onSelectInputDevice={handleSelectInputDevice}
        onSelectOutputDevice={handleSelectOutputDevice}
        onGoToReaperTab={() => {
          setReaperModalOpen(false);
          setActiveView('reaper');
        }}
      />
    </div>
  );
}
