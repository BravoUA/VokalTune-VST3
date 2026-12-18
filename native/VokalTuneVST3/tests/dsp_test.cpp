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

    std::cout << "All VokalTune DSP tests passed (448=" << est448.freqHz
              << " Hz, low82=" << estLow.freqHz
              << " Hz, harm220=" << estHarm.freqHz
              << " Hz, shifted=" << shiftedEst.freqHz
              << " Hz, unityErr=" << maxUnityErr
              << ", notes=" << analysis.notes.size() << ").\n";
    return 0;
}
