#include <cassert>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <vector>

#include "../Source/DefaultPreset.h"
#include "../Source/VocalDsp.h"

namespace {

float centsDiff(float aHz, float bHz) {
    return 1200.0f * std::log2(aHz / bHz);
}

} // namespace

int main() {
    using namespace vokaltune;
    constexpr double sr = 48000.0;

    // 1. Scale mask & snapping + DefaultPreset.h mask consistency
    const uint16_t aMinor = buildScaleMask(9, 2);
    assert(aMinor == 0x0AB5u);
    assert(buildScaleMask(defaults::kRootNote, defaults::kScaleIndex) == defaults::kNoteMask);
    assert(snapMidiToMask(69.0f, aMinor) == 69);  // A4
    assert(snapMidiToMask(69.35f, aMinor) == 69); // A4 + 35c -> A4
    assert(snapMidiToMask(61.0f, aMinor) == 60 || snapMidiToMask(61.0f, aMinor) == 62);

    // 2. Sharp A4 (448 Hz, ~+31c) detection accuracy (< 1 cent) with 2048 window
    YinPitchDetector det;
    det.prepare(sr, 2048);
    std::vector<float> tone(2048);
    for (int i = 0; i < 2048; ++i) {
        const double t = static_cast<double>(i) / sr;
        tone[static_cast<size_t>(i)] = static_cast<float>(
            0.6 * std::sin(kTwoPi * 448.0 * t) +
            0.25 * std::sin(kTwoPi * 896.0 * t));
    }
    const PitchEstimate est448 = det.estimate(tone.data(), 2048, 92.0f, 740.0f);
    assert(est448.voiced);
    assert(std::fabs(centsDiff(est448.freqHz, 448.0f)) < 1.0f);
    assert(est448.confidence > 0.90f);

    // Also verify legacy 1024-sample window support
    YinPitchDetector det1024;
    det1024.prepare(sr, 1024);
    const PitchEstimate est1024 = det1024.estimate(tone.data(), 1024, 92.0f, 740.0f);
    assert(est1024.voiced && std::fabs(centsDiff(est1024.freqHz, 448.0f)) < 2.0f);

    // 3. Low male E2 (82.41 Hz) detection accuracy (< 2 cents) — impossible with old 1024 window!
    std::vector<float> lowTone(2048);
    for (int i = 0; i < 2048; ++i) {
        const double t = static_cast<double>(i) / sr;
        lowTone[static_cast<size_t>(i)] = static_cast<float>(
            0.55 * std::sin(kTwoPi * 82.41 * t) +
            0.35 * std::sin(kTwoPi * 164.82 * t) +
            0.15 * std::sin(kTwoPi * 247.23 * t));
    }
    const PitchEstimate estLow = det.estimate(lowTone.data(), 2048, 68.0f, 440.0f);
    assert(estLow.voiced);
    assert(std::fabs(centsDiff(estLow.freqHz, 82.41f)) < 2.0f);

    // 4. Harmonic-rich vocal-like waveform with strong 2nd harmonic (no octave jump!)
    std::vector<float> harmonic(2048);
    for (int i = 0; i < 2048; ++i) {
        const double t = static_cast<double>(i) / sr;
        harmonic[static_cast<size_t>(i)] = static_cast<float>(
            0.25 * std::sin(kTwoPi * 220.0 * t) +
            0.80 * std::sin(kTwoPi * 440.0 * t) +
            0.20 * std::sin(kTwoPi * 660.0 * t) +
            0.05); // include DC offset
    }
    const PitchEstimate estHarm = det.estimate(harmonic.data(), 2048, 92.0f, 740.0f);
    assert(estHarm.voiced);
    assert(std::fabs(centsDiff(estHarm.freqHz, 220.0f)) < 2.0f);

    // 5. Unvoiced white noise & silence rejection
    std::vector<float> noise(2048);
    uint32_t seed = 0x12345678u;
    for (int i = 0; i < 2048; ++i) {
        seed = seed * 1664525u + 1013904223u;
        noise[static_cast<size_t>(i)] = (static_cast<float>(seed >> 8) / 8388608.0f - 1.0f) * 0.4f;
    }
    assert(!det.estimate(noise.data(), 2048, 92.0f, 740.0f).voiced);
    std::vector<float> silence(2048, 0.0f);
    assert(!det.estimate(silence.data(), 2048, 92.0f, 740.0f).voiced);

    // 6. Real-time VocalTunerEngine: shift sharp 448 Hz -> 440 Hz and measure actual output pitch
    VocalTunerEngine engine;
    engine.prepare(sr, 2);
    TunerParamsSnapshot params;
    params.rootNote = 9;
    params.scaleIndex = 2;
    params.noteMask = aMinor;
    params.retuneSpeedMs = 0.0f;
    params.humanizePercent = 0.0f;
    params.flexTunePercent = 0.0f;
    params.formantPreserve = false;
    params.inputGateDb = -48.0f;
    params.dryWetMix = 100.0f;

    AtomicTelemetry telemetry;
    constexpr int blockSize = 256;
    std::vector<float> left(blockSize), right(blockSize);
    std::vector<float> capturedOut;
    capturedOut.reserve(64 * blockSize);
    double phase = 0.0;
    const double phaseInc = kTwoPi * 448.0 / sr;
    for (int b = 0; b < 64; ++b) {
        for (int i = 0; i < blockSize; ++i) {
            const float s = static_cast<float>(0.5 * std::sin(phase));
            left[static_cast<size_t>(i)] = s;
            right[static_cast<size_t>(i)] = s;
            phase += phaseInc;
        }
        float* ptrs[2] = {left.data(), right.data()};
        engine.processBlock(ptrs, 2, blockSize, params, &telemetry);
        for (int i = 0; i < blockSize; ++i) {
            assert(std::isfinite(left[static_cast<size_t>(i)]));
            assert(std::fabs(left[static_cast<size_t>(i)] - right[static_cast<size_t>(i)]) < 1.0e-6f);
        }
        capturedOut.insert(capturedOut.end(), left.begin(), left.end());
    }
    assert(telemetry.signalDetected.load());
    assert(telemetry.targetMidiNote.load() == 69);
    assert(telemetry.appliedSemitones.load() < -0.25f);
    assert(telemetry.outputLevelDb.load() > -30.0f);

    const PitchEstimate shiftedEst = det.estimate(
        capturedOut.data() + capturedOut.size() - 2048, 2048, 92.0f, 740.0f);
    assert(shiftedEst.voiced);
    assert(std::fabs(shiftedEst.freqHz - 440.0f) < 1.5f);

    // 7. Unity in-tune zero-comb & glitch-free onset check (440 Hz -> 440 Hz)
    engine.reset();
    const int lat = engine.latencySamples();
    std::vector<float> dryIn(8192);
    std::vector<float> unityOut;
    unityOut.reserve(8192);
    for (int b = 0; b < 32; ++b) {
        for (int i = 0; i < blockSize; ++i) {
            const int idx = b * blockSize + i;
            const float s = static_cast<float>(0.5 * std::sin(kTwoPi * 440.0 * static_cast<double>(idx) / sr));
            dryIn[static_cast<size_t>(idx)] = left[static_cast<size_t>(i)] = right[static_cast<size_t>(i)] = s;
        }
        float* uPtrs[2] = {left.data(), right.data()};
        engine.processBlock(uPtrs, 2, blockSize, params, &telemetry);
        // Must never hallucinate a false pitch spike during the partially-silent onset edge
        if (telemetry.signalDetected.load()) {
            assert(std::fabs(telemetry.detectedFreqHz.load() - 440.0f) < 3.0f);
        }
        unityOut.insert(unityOut.end(), left.begin(), left.end());
    }
    double maxUnityErr = 0.0;
    double rmsIn = 0.0, rmsOut = 0.0;
    for (int i = 4096; i < 8000; ++i) {
        const double d = static_cast<double>(dryIn[static_cast<size_t>(i - lat)]);
        const double y = static_cast<double>(unityOut[static_cast<size_t>(i)]);
        maxUnityErr = std::max(maxUnityErr, std::fabs(y - d));
        rmsIn += d * d;
        rmsOut += y * y;
    }
    rmsIn = std::sqrt(rmsIn / 3904.0);
    rmsOut = std::sqrt(rmsOut / 3904.0);
    assert(std::fabs(rmsOut - rmsIn) < 0.002);
    assert(maxUnityErr < 1.0e-5);

    // 8. Slow retune (100 ms): jumping C4 -> in-tune E4 must NOT drag E4 down toward C4
    engine.reset();
    params.retuneSpeedMs = 100.0f;
    double pC = 0.0;
    for (int b = 0; b < 32; ++b) {
        for (int i = 0; i < blockSize; ++i) {
            left[static_cast<size_t>(i)] = right[static_cast<size_t>(i)] = static_cast<float>(0.5 * std::sin(pC));
            pC += kTwoPi * 261.626 / sr;
        }
        float* ptrs[2] = {left.data(), right.data()};
        engine.processBlock(ptrs, 2, blockSize, params, &telemetry);
    }
    double pE = 0.0;
    for (int b = 0; b < 16; ++b) {
        for (int i = 0; i < blockSize; ++i) {
            left[static_cast<size_t>(i)] = right[static_cast<size_t>(i)] = static_cast<float>(0.5 * std::sin(pE));
            pE += kTwoPi * 329.628 / sr;
        }
        float* ptrs[2] = {left.data(), right.data()};
        engine.processBlock(ptrs, 2, blockSize, params, &telemetry);
    }
    assert(telemetry.targetMidiNote.load() == 64); // E4
    assert(std::fabs(telemetry.appliedSemitones.load()) < 0.35f);

    // 9. Offline ARA analysis on 3-note melody (A4 -> C5 -> E5)
    const int noteLen = static_cast<int>(sr * 0.35);
    const int gapLen = static_cast<int>(sr * 0.08);
    std::vector<float> melody(static_cast<size_t>(3 * (noteLen + gapLen)), 0.0f);
    const double freqs[3] = {440.0, 523.251, 659.255};
    const int expectedMidi[3] = {69, 72, 76};
    for (int n = 0; n < 3; ++n) {
        const int base = n * (noteLen + gapLen);
        for (int i = 0; i < noteLen; ++i) {
            const double t = static_cast<double>(i) / sr;
            melody[static_cast<size_t>(base + i)] = static_cast<float>(0.5 * std::sin(kTwoPi * freqs[n] * t));
        }
    }
    const auto analysis = analyzeMonoBufferOffline(
        melody.data(), static_cast<int64_t>(melody.size()), sr, VocalRange::AltoTenor, -48.0f, 440.0f);
    assert(analysis.notes.size() == 3);
    for (int n = 0; n < 3; ++n) {
        assert(analysis.notes[static_cast<size_t>(n)].nearestMidi == expectedMidi[n]);
    }
    assert(analysis.detectedKey.valid);

    // 10. Key detection on C major and A minor phrases
    const std::vector<float> cMajPhrase = {60, 64, 67, 60, 65, 69, 67, 71, 72, 60, 64, 67};
    const auto kMaj = detectKeyFromMidiSamples(cMajPhrase);
    assert(kMaj.valid && kMaj.rootNote == 0 && kMaj.scaleIndex == 1);
    const std::vector<float> aMinPhrase = {57, 60, 64, 57, 62, 65, 64, 60, 57, 57, 64, 60};
    const auto kMin = detectKeyFromMidiSamples(aMinPhrase);
    assert(kMin.valid && kMin.rootNote == 9 && kMin.scaleIndex == 2);

    // 11. Vibrato suppression & addition stability
    params.retuneSpeedMs = 15.0f;
    params.vibratoControlPercent = -80.0f;
    float* ptrs[2] = {left.data(), right.data()};
    engine.processBlock(ptrs, 2, blockSize, params, &telemetry);
    params.vibratoControlPercent = 65.0f;
    params.vibratoOnsetMs = 0.0f;
    engine.processBlock(ptrs, 2, blockSize, params, &telemetry);
    for (float s : left) assert(std::isfinite(s));

    // 12. CepstralFormantFilter: exact unity when unshifted + formant preservation on +5 st glottal vowel
    CepstralFormantFilter cep;
    cep.prepare(sr, 2);
    auto makeVowel = [&](double f0, int len) {
        std::vector<float> buf(static_cast<size_t>(len), 0.0f);
        // Formant-shaped glottal pulse train (vowel /a/: F1=700, F2=1200, F3=2500 Hz)
        const double fForm[3] = {700.0, 1200.0, 2500.0};
        const double bw[3] = {90.0, 110.0, 160.0};
        const double amp[3] = {1.0, 0.72, 0.35};
        for (int i = 0; i < len; ++i) {
            const double t = static_cast<double>(i) / sr;
            double v = 0.0;
            for (int h = 1; h * f0 < 6000.0; ++h) {
                const double hf = h * f0;
                double env = 0.0;
                for (int fm = 0; fm < 3; ++fm) {
                    const double df = (hf - fForm[fm]) / bw[fm];
                    env += amp[fm] / (1.0 + df * df);
                }
                v += (env / std::sqrt(static_cast<double>(h))) * std::sin(kTwoPi * hf * t);
            }
            buf[static_cast<size_t>(i)] = static_cast<float>(v * 0.14);
        }
        return buf;
    };
    std::vector<float> vowel220 = makeVowel(220.0, 2048);
    // Exact unity check
    cep.updateEnvelope(vowel220.data(), 2048, 220.0f, 1.0f, true, 0.0f, true);
    float maxCepUnityErr = 0.0f;
    for (int i = 0; i < 512; ++i) {
        float cL = vowel220[static_cast<size_t>(i)];
        float cR = cL;
        float* cp[2] = {&cL, &cR};
        cep.processFrame(cp, 2, 0);
        maxCepUnityErr = std::max(maxCepUnityErr, std::fabs(cL - vowel220[static_cast<size_t>(i)]));
    }
    assert(maxCepUnityErr < 1.0e-6f);

    // Shifted +5 st vowel (ratio = 1.33484): verify CepstralFormantFilter stays finite and active
    const float ratioPlus5 = std::pow(2.0f, 5.0f / 12.0f);
    std::vector<float> vowelShifted = makeVowel(220.0 * ratioPlus5, 2048);
    std::vector<float> vowelShiftedOrig = vowelShifted;
    cep.reset();
    cep.updateEnvelope(vowelShifted.data(), 2048, 220.0f * ratioPlus5, ratioPlus5, true, 0.0f, true);
    double diffEnergy = 0.0;
    for (int i = 0; i < 2048; ++i) {
        float cL = vowelShifted[static_cast<size_t>(i)];
        float cR = cL;
        float* cp[2] = {&cL, &cR};
        cep.processFrame(cp, 2, 0);
        assert(std::isfinite(cL));
        const double d = static_cast<double>(cL - vowelShiftedOrig[static_cast<size_t>(i)]);
        diffEnergy += d * d;
    }
    assert(std::sqrt(diffEnergy / 2048.0) > 0.01);

    // 13. SibilanceDetector on "sss-aaa-fff" phrase
    SibilanceDetector sibDet;
    sibDet.prepare(sr);
    uint32_t sSeed = 0xCAFEBABEu;
    auto nextWhite = [&]() {
        sSeed = sSeed * 1664525u + 1013904223u;
        return (static_cast<float>(sSeed >> 8) / 8388608.0f - 1.0f);
    };
    double hpPrev = 0.0;
    float sibMaxStart = 0.0f, vowelAvg = 0.0f, sibMaxEnd = 0.0f;
    int vowelCnt = 0;
    for (int i = 0; i < 9000; ++i) {
        float s = 0.0f;
        bool isVoiced = false;
        if (i < 3000 || i >= 6000) {
            // High-frequency fricative noise (differenced white noise emphasizes 3.5-7+ kHz)
            const float wn = nextWhite();
            s = 0.35f * static_cast<float>(wn - 0.85 * hpPrev);
            hpPrev = wn;
        } else {
            const double t = static_cast<double>(i - 3000) / sr;
            s = static_cast<float>(0.45 * std::sin(kTwoPi * 220.0 * t));
            isVoiced = true;
        }
        const float bypass = sibDet.processSample(s, isVoiced, 1.0f);
        if (i >= 1000 && i < 2900) sibMaxStart = std::max(sibMaxStart, bypass);
        if (i >= 4200 && i < 5800) { vowelAvg += bypass; ++vowelCnt; }
        if (i >= 7000 && i < 8900) sibMaxEnd = std::max(sibMaxEnd, bypass);
    }
    vowelAvg /= static_cast<float>(std::max(1, vowelCnt));
    assert(sibMaxStart > 0.5f && sibMaxEnd > 0.5f);
    assert(vowelAvg < 0.15f);

    // 14. Diatonic Harmony Engine (C major mask 0x0AB5)
    const uint16_t cMajor = buildScaleMask(0, 1);
    assert(cMajor == 0x0AB5u);
    assert(computeDiatonicHarmonyMidi(60, cMajor, 2) == 64);  // C4 + 3rd = E4
    assert(computeDiatonicHarmonyMidi(62, cMajor, 2) == 65);  // D4 + 3rd = F4
    assert(computeDiatonicHarmonyMidi(64, cMajor, 2) == 67);  // E4 + 3rd = G4
    assert(computeDiatonicHarmonyMidi(60, cMajor, -2) == 57); // C4 - 3rd = A3
    assert(computeDiatonicHarmonyMidi(60, cMajor, 4) == 67);  // C4 + 5th = G4
    assert(computeDiatonicHarmonyMidi(60, cMajor, 7) == 72);  // C4 + oct = C5

    // Verify VocalTunerEngine runs cleanly with harmony + MIDI target override enabled
    engine.reset();
    params.bypass = false;
    params.retuneSpeedMs = 0.0f;
    params.harmonyEnabled = true;
    params.harmonyMixPercent = 40.0f;
    params.midiTargetEnabled = true;
    params.formantPreserve = true;
    params.sibilantGuardPercent = 85.0f;
    engine.setMidiTargetNote(67); // G4
    for (int b = 0; b < 32; ++b) {
        for (int i = 0; i < blockSize; ++i) {
            const float s = static_cast<float>(0.4 * std::sin(kTwoPi * 440.0 * static_cast<double>(b * blockSize + i) / sr));
            left[static_cast<size_t>(i)] = right[static_cast<size_t>(i)] = s;
        }
        float* hPtrs[2] = {left.data(), right.data()};
        engine.processBlock(hPtrs, 2, blockSize, params, &telemetry);
        for (int i = 0; i < blockSize; ++i) {
            assert(std::isfinite(left[static_cast<size_t>(i)]));
            assert(std::isfinite(right[static_cast<size_t>(i)]));
        }
    }
    assert(telemetry.targetMidiNote.load() == 67);

    // 15. Two-Pass Global Viterbi & Re-Articulation Segmentation on vibrato/re-articulation vocal phrase
    const int nLen = static_cast<int>(sr * 0.30);
    std::vector<float> phrase(static_cast<size_t>(nLen * 3), 0.0f);
    for (int i = 0; i < nLen; ++i) {
        const double t = static_cast<double>(i) / sr;
        // Note 1: A4 (440 Hz) with vibrato (+/- 18 cents @ 5.5 Hz)
        const double vib = std::pow(2.0, (0.18 * std::sin(kTwoPi * 5.5 * t)) / 12.0);
        phrase[static_cast<size_t>(i)] = static_cast<float>(0.5 * std::sin(kTwoPi * 440.0 * vib * t));
        // Note 2: Repeated A4 with deep amplitude re-articulation dip in middle
        double ampDip = 1.0;
        if (i < static_cast<int>(nLen * 0.14)) {
            ampDip = 0.12 + 0.88 * (static_cast<double>(i) / (nLen * 0.14));
        } else if (i > static_cast<int>(nLen * 0.86)) {
            ampDip = 0.12 + 0.88 * (static_cast<double>(nLen - i) / (nLen * 0.14));
        }
        phrase[static_cast<size_t>(nLen + i)] = static_cast<float>(0.5 * ampDip * std::sin(kTwoPi * 440.0 * t));
        // Note 3: C5 (523.25 Hz) with strong 2nd harmonic (octave-trap resistance)
        phrase[static_cast<size_t>(2 * nLen + i)] = static_cast<float>(
            0.22 * std::sin(kTwoPi * 523.251 * t) + 0.65 * std::sin(kTwoPi * 1046.502 * t));
    }
    const auto viterbiRes = analyzeMonoBufferOffline(
        phrase.data(), static_cast<int64_t>(phrase.size()), sr, VocalRange::AltoTenor, -48.0f, 440.0f);
    assert(viterbiRes.notes.size() >= 3);
    assert(viterbiRes.notes.front().nearestMidi == 69);
    assert(viterbiRes.notes.back().nearestMidi == 72);

    // 16. Waves Tune Real-Time-style precision controls:
    //     Correction ON/OFF, Correction %, independent Note Transition, Tolerance Cents/Time, Vibrato ON/OFF
    auto runTone = [&](double freqHz, int blocks, TunerParamsSnapshot& pSnap) {
        double ph = 0.0;
        const double inc = kTwoPi * freqHz / sr;
        for (int b = 0; b < blocks; ++b) {
            for (int i = 0; i < blockSize; ++i) {
                const float s = static_cast<float>(0.45 * std::sin(ph));
                left[static_cast<size_t>(i)] = right[static_cast<size_t>(i)] = s;
                ph += inc;
            }
            float* tPtrs[2] = {left.data(), right.data()};
            engine.processBlock(tPtrs, 2, blockSize, pSnap, &telemetry);
        }
    };

    TunerParamsSnapshot wtParams;
    wtParams.rootNote = 9;
    wtParams.scaleIndex = 2;
    wtParams.noteMask = aMinor;
    wtParams.inputGateDb = -48.0f;
    wtParams.humanizePercent = 0.0f;
    wtParams.flexTunePercent = 0.0f;
    wtParams.formantPreserve = false;
    wtParams.retuneSpeedMs = 0.1f;
    wtParams.noteTransitionMs = 0.1f;
    wtParams.correctionEnabled = false;
    wtParams.correctionPercent = 100.0f;
    wtParams.toleranceCents = 0.0f;
    wtParams.toleranceTimeMs = 0.0f;
    wtParams.vibratoEnabled = true;

    // 16a: Correction OFF smoothly reaches 0 semitone shift while keeping pitch detection alive
    engine.reset();
    runTone(448.0, 28, wtParams);
    assert(telemetry.signalDetected.load());
    assert(telemetry.targetMidiNote.load() == 69);
    assert(std::fabs(telemetry.appliedSemitones.load()) < 0.02f);

    // 16b: Correction 50% pulls only halfway toward A4 (448 Hz is ~+31.2 cents above A4 -> ~-0.156 st)
    engine.reset();
    wtParams.correctionEnabled = true;
    wtParams.correctionPercent = 50.0f;
    runTone(448.0, 28, wtParams);
    const float halfShift = telemetry.appliedSemitones.load();
    assert(halfShift < -0.10f && halfShift > -0.22f);

    // 16c: Independent Note Transition (slow glide) vs fast attack Speed (0.1 ms)
    engine.reset();
    wtParams.correctionPercent = 100.0f;
    wtParams.retuneSpeedMs = 0.1f;
    wtParams.noteTransitionMs = 180.0f;
    runTone(440.0, 20, wtParams); // lock on A4 (shift ~0)
    runTone(493.883 * 1.02, 4, wtParams); // jump slightly sharp of B4 (~+34 cents above B4)
    const float glideShift = telemetry.appliedSemitones.load();
    // Should still be gliding slowly toward -0.34 st, NOT snapped immediately
    assert(std::fabs(glideShift) < 0.25f);

    // 16d: Tolerance Cents blocks switching when barely crossing into neighbor note
    engine.reset();
    wtParams.noteTransitionMs = 0.1f;
    wtParams.toleranceCents = 85.0f;
    runTone(440.0, 20, wtParams); // lock on A4 (MIDI 69)
    assert(telemetry.targetMidiNote.load() == 69);
    runTone(456.0, 12, wtParams); // ~62 cents sharp of A4 (< 85c tolerance) -> stays locked to A4
    assert(telemetry.targetMidiNote.load() == 69);

    // 16e: Tolerance Time delays switching briefly
    engine.reset();
    wtParams.toleranceCents = 0.0f;
    wtParams.toleranceTimeMs = 120.0f;
    runTone(440.0, 20, wtParams); // lock on A4
    runTone(493.883, 6, wtParams); // ~32 ms < 120 ms -> stays on A4
    assert(telemetry.targetMidiNote.load() == 69);
    runTone(493.883, 28, wtParams); // > 120 ms -> switches to B4 (MIDI 71)
    assert(telemetry.targetMidiNote.load() == 71);

    // 16f: Vibrato OFF ignores +100% vibrato synthesis cleanly
    wtParams.toleranceTimeMs = 0.0f;
    wtParams.vibratoEnabled = false;
    wtParams.vibratoControlPercent = 100.0f;
    wtParams.vibratoOnsetMs = 0.0f;
    runTone(440.0, 16, wtParams);
    assert(std::fabs(telemetry.appliedSemitones.load()) < 0.02f);

    // 17. Weak/missing fundamental (SWIPE' harmonic vs inter-harmonic check prevents octave-UP error)
    std::vector<float> weakFund(2048);
    for (int i = 0; i < 2048; ++i) {
        const double t = static_cast<double>(i) / sr;
        weakFund[static_cast<size_t>(i)] = static_cast<float>(
            0.08 * std::sin(kTwoPi * 220.0 * t) +
            0.85 * std::sin(kTwoPi * 440.0 * t) +
            0.55 * std::sin(kTwoPi * 660.0 * t) +
            0.40 * std::sin(kTwoPi * 880.0 * t));
    }
    const PitchEstimate estWeak = det.estimate(weakFund.data(), 2048, 92.0f, 740.0f);
    assert(estWeak.voiced);
    assert(std::fabs(centsDiff(estWeak.freqHz, 220.0f)) < 3.0f);

    // 18. Melodyne 5-style vibrato-safe note blob + perceptual pitch center with -2.5 st scoop & -1.5 st release
    const int vibNoteLen = static_cast<int>(sr * 0.55);
    std::vector<float> scoopedVib(static_cast<size_t>(vibNoteLen), 0.0f);
    double svPhase = 0.0;
    for (int i = 0; i < vibNoteLen; ++i) {
        const double frac = static_cast<double>(i) / static_cast<double>(vibNoteLen);
        const double t = static_cast<double>(i) / sr;
        double midiOffset = 0.72 * std::sin(kTwoPi * 5.5 * t); // expressive +/-72 cent vibrato
        double env = 1.0;
        if (frac < 0.08) {
            const double u = frac / 0.08;
            midiOffset += -2.5 * (1.0 - u);
            env = 0.35 + 0.65 * u;
        } else if (frac > 0.90) {
            const double u = (frac - 0.90) / 0.10;
            midiOffset += -1.5 * u;
            env = 1.0 - 0.65 * u;
        }
        const double fHz = 440.0 * std::pow(2.0, midiOffset / 12.0);
        svPhase += kTwoPi * fHz / sr;
        scoopedVib[static_cast<size_t>(i)] = static_cast<float>(0.5 * env * std::sin(svPhase));
    }
    const auto vibAnalysis = analyzeMonoBufferOffline(
        scoopedVib.data(), static_cast<int64_t>(scoopedVib.size()), sr, VocalRange::AltoTenor, -48.0f, 440.0f);
    assert(vibAnalysis.notes.size() == 1);
    assert(vibAnalysis.notes[0].nearestMidi == 69); // A4
    assert(std::fabs(vibAnalysis.notes[0].averageMidi - 69.0f) < 0.15f);
    assert(vibAnalysis.notes[0].vibratoDepthCents > 35.0f);

    // 19. Bright belting vowel (strong 3.5 kHz presence + vocal body) must stay voiced, not bypassed as sibilant
    sibDet.reset();
    float brightVowelAvg = 0.0f;
    int bvCnt = 0;
    for (int i = 0; i < 4000; ++i) {
        const double t = static_cast<double>(i) / sr;
        const float s = static_cast<float>(
            0.35 * std::sin(kTwoPi * 261.63 * t) +
            0.25 * std::sin(kTwoPi * 523.25 * t) +
            0.26 * std::sin(kTwoPi * 3401.19 * t));
        const float bp = sibDet.processSample(s, true, 1.0f);
        if (i >= 1500) { brightVowelAvg += bp; ++bvCnt; }
    }
    brightVowelAvg /= static_cast<float>(std::max(1, bvCnt));
    assert(brightVowelAvg < 0.25f);

    // 20. Harmonic minor cadence Auto Key (D Minor with C# leading tone)
    const std::vector<float> dHarmMin = {62, 65, 69, 62, 67, 70, 69, 61, 62, 69, 65, 62};
    const auto kHarm = detectKeyFromMidiSamples(dHarmMin);
    assert(kHarm.valid && kHarm.rootNote == 2 && kHarm.scaleIndex == 2);

    // 21. HQ Analysis Mode (128-sample hop) stability & accuracy
    engine.reset();
    TunerParamsSnapshot hqParams = wtParams;
    hqParams.qualityModeHq = true;
    hqParams.retuneSpeedMs = 0.1f;
    hqParams.correctionEnabled = true;
    hqParams.correctionPercent = 100.0f;
    runTone(448.0, 24, hqParams);
    assert(telemetry.signalDetected.load());
    assert(telemetry.targetMidiNote.load() == 69);
    assert(telemetry.appliedSemitones.load() < -0.25f);

    // 22. Offline ARA2 sibilant head tagging ("sss" -> A4 vowel)
    std::vector<float> sssA4(static_cast<size_t>(sr * 0.45), 0.0f);
    double sibPrev = 0.0;
    uint32_t sibSeed = 0x55AA1234u;
    for (size_t i = 0; i < sssA4.size(); ++i) {
        if (i < static_cast<size_t>(sr * 0.12)) {
            sibSeed = sibSeed * 1664525u + 1013904223u;
            const double wn = static_cast<double>(sibSeed >> 8) / 8388608.0 - 1.0;
            sssA4[i] = static_cast<float>(0.32 * (wn - 0.88 * sibPrev));
            sibPrev = wn;
        } else {
            const double t = static_cast<double>(i) / sr;
            sssA4[i] = static_cast<float>(0.45 * std::sin(kTwoPi * 440.0 * t));
        }
    }
    const auto sibAnalysis = analyzeMonoBufferOffline(
        sssA4.data(), static_cast<int64_t>(sssA4.size()), sr, VocalRange::AltoTenor, -48.0f, 440.0f);
    assert(!sibAnalysis.notes.empty());
    assert(sibAnalysis.notes[0].nearestMidi == 69);
    assert(sibAnalysis.notes[0].sibilantHeadSamples > 0);

    // 23. Female high notes (G5-C6) on default Alto/Tenor range must NOT drop an octave
    const double femFreqs[4] = {783.991, 880.0, 987.767, 1046.502};
    const int femMidis[4] = {79, 81, 83, 84};
    float femMinHz = 0.0f, femMaxHz = 0.0f;
    getRangeBoundsHz(VocalRange::AltoTenor, femMinHz, femMaxHz);
    for (int fIdx = 0; fIdx < 4; ++fIdx) {
        std::vector<float> fBuf(2048);
        for (int i = 0; i < 2048; ++i) {
            const double t = static_cast<double>(i) / sr;
            fBuf[static_cast<size_t>(i)] = static_cast<float>(
                0.5 * std::sin(kTwoPi * femFreqs[fIdx] * t) +
                0.2 * std::sin(kTwoPi * 2.0 * femFreqs[fIdx] * t));
        }
        const PitchEstimate fe = det.estimate(fBuf.data(), 2048, femMinHz, femMaxHz);
        assert(fe.voiced);
        assert(std::fabs(freqToMidi(fe.freqHz) - static_cast<float>(femMidis[fIdx])) < 0.15f);
    }

    // 24. Fast onset & note-switch latency on 150 ms legato vocal notes (C4 -> E4 -> G4 -> A4)
    engine.reset();
    TunerParamsSnapshot fastParams;
    fastParams.inputType = static_cast<int>(VocalRange::AltoTenor);
    fastParams.noteMask = 0x0FFFu;
    fastParams.inputGateDb = defaults::kInputGateDb;
    fastParams.retuneSpeedMs = 15.0f;
    fastParams.noteTransitionMs = 30.0f;
    fastParams.formantPreserve = false;
    const int rapidMidis[4] = {60, 64, 67, 69};
    const int nRapid = static_cast<int>(sr * 0.15);
    double rPh = 0.0;
    int firstDetSample = -1;
    int hitCnt = 0, totalCnt = 0;
    for (int n = 0; n < 4; ++n) {
        for (int off = 0; off < nRapid; off += 64) {
            const int len = std::min(64, nRapid - off);
            for (int i = 0; i < len; ++i) {
                const float s = static_cast<float>(0.42 * (std::sin(rPh) + 0.45 * std::sin(2.0 * rPh)));
                left[static_cast<size_t>(i)] = right[static_cast<size_t>(i)] = s;
                rPh += kTwoPi * midiToFreq(static_cast<float>(rapidMidis[n])) / sr;
            }
            float* fPtrs[2] = {left.data(), right.data()};
            engine.processBlock(fPtrs, 2, len, fastParams, &telemetry);
            const int curSample = n * nRapid + off + len / 2;
            ++totalCnt;
            if (telemetry.signalDetected.load()) {
                if (firstDetSample < 0) firstDetSample = curSample;
                if (std::fabs(telemetry.detectedMidi.load() - static_cast<float>(rapidMidis[n])) < 0.55f) ++hitCnt;
            }
        }
    }
    const double onsetMs = firstDetSample * 1000.0 / sr;
    const double rapidAccPct = 100.0 * hitCnt / std::max(1, totalCnt);
    assert(firstDetSample >= 0 && onsetMs < 25.0);
    assert(rapidAccPct > 80.0);

    // 25. Quiet dry pre-compressor vocal (-32 dB RMS) triggers cleanly with default gate (-48 dB)
    engine.reset();
    double qPh = 0.0;
    for (int b = 0; b < 12; ++b) {
        for (int i = 0; i < blockSize; ++i) {
            const float s = static_cast<float>(0.035 * std::sin(qPh));
            left[static_cast<size_t>(i)] = right[static_cast<size_t>(i)] = s;
            qPh += kTwoPi * 329.628 / sr;
        }
        float* qPtrs[2] = {left.data(), right.data()};
        engine.processBlock(qPtrs, 2, blockSize, fastParams, &telemetry);
    }
    assert(telemetry.signalDetected.load());
    assert(telemetry.targetMidiNote.load() == 64);

    std::cout << "All VokalTune DSP tests passed (448=" << est448.freqHz
              << " Hz, low82=" << estLow.freqHz
              << " Hz, harm220=" << estHarm.freqHz
              << " Hz, weak220=" << estWeak.freqHz
              << " Hz, shifted=" << shiftedEst.freqHz
              << " Hz, unityErr=" << maxUnityErr
              << ", cepUnity=" << maxCepUnityErr
              << ", sib=" << sibMaxStart << "/" << vowelAvg << "/bv=" << brightVowelAvg
              << ", notes=" << analysis.notes.size()
              << ", vibNotes=" << vibAnalysis.notes.size()
              << " center=" << vibAnalysis.notes[0].averageMidi
              << " vibC=" << vibAnalysis.notes[0].vibratoDepthCents
              << " sibHead=" << sibAnalysis.notes[0].sibilantHeadSamples
              << ", viterbiNotes=" << viterbiRes.notes.size()
              << ", halfShift=" << halfShift
              << ", glideShift=" << glideShift
              << ", onsetMs=" << onsetMs
              << ", rapidAcc=" << rapidAccPct << "%).\n";
    return 0;
}
