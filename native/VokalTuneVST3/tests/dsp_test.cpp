#include <cassert>
#include <cmath>
#include <iostream>
#include <vector>

#include "../Source/DefaultPreset.h"
#include "../Source/VocalDsp.h"

int main() {
    using namespace vokaltune;
    constexpr double sr = 48000.0;

    // 1. Scale mask & snapping (A natural minor: A, B, C, D, E, F, G)
    const uint16_t aMinor = buildScaleMask(9, 2);
    assert(snapMidiToMask(69.0f, aMinor) == 69); // A4
    assert(snapMidiToMask(69.35f, aMinor) == 69); // A4 + 35c -> A4
    assert(snapMidiToMask(61.0f, aMinor) == 60 || snapMidiToMask(61.0f, aMinor) == 62); // C# not in A minor

    // 2. YIN pitch detection on a slightly sharp A4 (448 Hz, ~+31c)
    YinPitchDetector det;
    det.prepare(sr, 1024);
    std::vector<float> tone(1024);
    for (int i = 0; i < 1024; ++i) {
        const double t = static_cast<double>(i) / sr;
        tone[static_cast<size_t>(i)] = static_cast<float>(
            0.6 * std::sin(2.0 * kPi * 448.0 * t) +
            0.25 * std::sin(2.0 * kPi * 896.0 * t));
    }
    const PitchEstimate est = det.estimate(tone.data(), 1024, 105.0f, 680.0f);
    assert(est.voiced);
    assert(std::fabs(est.freqHz - 448.0f) < 2.0f);
    assert(est.confidence > 0.85f);

    // 3. Stereo real-time VocalTunerEngine stability & pitch correction telemetry
    VocalTunerEngine engine;
    engine.prepare(sr, 2);
    TunerParamsSnapshot params;
    params.rootNote = defaults::kRootNote;
    params.scaleIndex = defaults::kScaleIndex;
    params.noteMask = aMinor;
    params.retuneSpeedMs = 0.0f;
    params.humanizePercent = 0.0f;
    params.flexTunePercent = 0.0f;
    params.inputGateDb = -48.0f;
    params.dryWetMix = 100.0f;

    AtomicTelemetry telemetry;
    constexpr int blockSize = 256;
    std::vector<float> left(blockSize), right(blockSize);
    double phase = 0.0;
    const double phaseInc = 2.0 * kPi * 448.0 / sr;
    for (int b = 0; b < 40; ++b) {
        for (int i = 0; i < blockSize; ++i) {
            const float s = static_cast<float>(0.5 * std::sin(phase));
            left[static_cast<size_t>(i)] = s;
            right[static_cast<size_t>(i)] = s;
            phase += phaseInc;
        }
        float* ptrs[2] = {left.data(), right.data()};
        engine.processBlock(ptrs, 2, blockSize, params, &telemetry);
        for (float s : left) assert(std::isfinite(s));
        for (float s : right) assert(std::isfinite(s));
    }
    assert(telemetry.signalDetected.load());
    assert(telemetry.targetMidiNote.load() == 69);
    assert(telemetry.appliedSemitones.load() < -0.15f); // Pulling sharp 448 Hz down toward 440 Hz
    assert(telemetry.outputLevelDb.load() > -30.0f);

    // 4. Offline ARA analysis on 3-note melody (A4 -> C5 -> E5)
    const int noteLen = static_cast<int>(sr * 0.35);
    const int gapLen = static_cast<int>(sr * 0.08);
    std::vector<float> melody(static_cast<size_t>(3 * (noteLen + gapLen)), 0.0f);
    const double freqs[3] = {440.0, 523.251, 659.255};
    const int expectedMidi[3] = {69, 72, 76};
    for (int n = 0; n < 3; ++n) {
        const int base = n * (noteLen + gapLen);
        for (int i = 0; i < noteLen; ++i) {
            const double t = static_cast<double>(i) / sr;
            melody[static_cast<size_t>(base + i)] = static_cast<float>(0.5 * std::sin(2.0 * kPi * freqs[n] * t));
        }
    }
    const auto analysis = analyzeMonoBufferOffline(
        melody.data(), static_cast<int64_t>(melody.size()), sr, VocalRange::AltoTenor, -48.0f, 440.0f);
    assert(analysis.notes.size() == 3);
    for (int n = 0; n < 3; ++n) {
        assert(analysis.notes[static_cast<size_t>(n)].nearestMidi == expectedMidi[n]);
    }
    assert(analysis.detectedKey.valid);

    // 5. Vibrato suppression & addition stability
    params.vibratoControlPercent = -80.0f;
    float* ptrs[2] = {left.data(), right.data()};
    engine.processBlock(ptrs, 2, blockSize, params, &telemetry);
    params.vibratoControlPercent = 65.0f;
    params.vibratoOnsetMs = 0.0f;
    engine.processBlock(ptrs, 2, blockSize, params, &telemetry);
    for (float s : left) assert(std::isfinite(s));

    std::cout << "All VokalTune DSP tests passed (est=" << est.freqHz
              << " Hz, shift=" << telemetry.appliedSemitones.load()
              << " st, notes=" << analysis.notes.size() << ").\n";
    return 0;
}
