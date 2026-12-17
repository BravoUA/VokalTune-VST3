#pragma once

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <vector>

namespace vokaltune {

constexpr double kPi = 3.14159265358979323846;

enum class VocalRange : int {
    LowMale = 0,   // 72 - 420 Hz
    AltoTenor = 1, // 105 - 680 Hz
    Soprano = 2    // 165 - 1020 Hz
};

inline void getRangeBoundsHz(VocalRange range, float& minHz, float& maxHz) noexcept {
    switch (range) {
        case VocalRange::LowMale:   minHz = 72.0f;  maxHz = 420.0f;  break;
        case VocalRange::Soprano:   minHz = 165.0f; maxHz = 1020.0f; break;
        case VocalRange::AltoTenor:
        default:                    minHz = 105.0f; maxHz = 680.0f;  break;
    }
}

inline float freqToMidi(float freqHz, float referenceHz = 440.0f) noexcept {
    if (freqHz <= 1.0f || referenceHz <= 1.0f) return 0.0f;
    return 69.0f + 12.0f * std::log2(freqHz / referenceHz);
}

inline float midiToFreq(float midi, float referenceHz = 440.0f) noexcept {
    return referenceHz * std::pow(2.0f, (midi - 69.0f) / 12.0f);
}

inline float dbToGain(float db) noexcept {
    if (db <= -100.0f) return 0.0f;
    return std::pow(10.0f, db * 0.05f);
}

inline float gainToDb(float gain) noexcept {
    if (gain <= 1.0e-5f) return -100.0f;
    return 20.0f * std::log10(gain);
}

inline int wrapPitchClass(int midiNote) noexcept {
    int pc = midiNote % 12;
    return pc < 0 ? pc + 12 : pc;
}

inline uint16_t buildScaleMask(int rootNote, int scaleIndex) noexcept {
    static constexpr uint16_t kPatterns[9] = {
        0b111111111111, // 0: chromatic
        0b101010110101, // 1: major (0,2,4,5,7,9,11)
        0b010110101101, // 2: natural_minor (0,2,3,5,7,8,10)
        0b100110101101, // 3: harmonic_minor (0,2,3,5,7,8,11)
        0b101010101101, // 4: melodic_minor (0,2,3,5,7,9,11)
        0b011010101101, // 5: dorian (0,2,3,5,7,9,10)
        0b010110101011, // 6: phrygian (0,1,3,5,7,8,10)
        0b010010101001, // 7: minor_pentatonic (0,3,5,7,10)
        0b001010010101  // 8: major_pentatonic (0,2,4,7,9)
    };
    const int idx = std::clamp(scaleIndex, 0, 8);
    const int root = wrapPitchClass(rootNote);
    uint16_t pattern = kPatterns[idx];
    uint16_t rotated = 0;
    for (int i = 0; i < 12; ++i) {
        if ((pattern & (1u << i)) != 0u) {
            rotated |= static_cast<uint16_t>(1u << ((i + root) % 12));
        }
    }
    return rotated == 0 ? 0b111111111111u : rotated;
}

inline int snapMidiToMask(float midiFloat, uint16_t noteMask) noexcept {
    if ((noteMask & 0x0FFFu) == 0u) {
        return static_cast<int>(std::lround(midiFloat));
    }
    const int center = static_cast<int>(std::lround(midiFloat));
    int bestNote = center;
    float bestDist = 1.0e9f;
    for (int offset = -12; offset <= 12; ++offset) {
        const int candidate = center + offset;
        const int pc = wrapPitchClass(candidate);
        if ((noteMask & static_cast<uint16_t>(1u << pc)) != 0u) {
            const float dist = std::fabs(static_cast<float>(candidate) - midiFloat);
            if (dist < bestDist) {
                bestDist = dist;
                bestNote = candidate;
            }
        }
    }
    return bestNote;
}

struct TunerParamsSnapshot {
    bool bypass = false;
    int inputType = 1; // VocalRange::AltoTenor
    int rootNote = 9;
    int scaleIndex = 2; // natural_minor
    uint16_t noteMask = 0x0FFFu;
    float retuneSpeedMs = 18.0f;
    float humanizePercent = 25.0f;
    float flexTunePercent = 30.0f;
    bool formantPreserve = true;
    float formantShiftSemitones = 0.0f;
    float inputGateDb = -38.0f;
    float dryWetMix = 100.0f;
    float outputGainDb = 0.0f;
    float vibratoControlPercent = 0.0f;
    float vibratoRateHz = 5.5f;
    float vibratoOnsetMs = 180.0f;
    float transposeSemitones = 0.0f;
    float referencePitchHz = 440.0f;
};

struct AtomicTunerParams {
    std::atomic<bool> bypass{false};
    std::atomic<int> inputType{1};
    std::atomic<int> rootNote{9};
    std::atomic<int> scaleIndex{2};
    std::atomic<uint16_t> noteMask{0x0FFFu};
    std::atomic<float> retuneSpeedMs{18.0f};
    std::atomic<float> humanizePercent{25.0f};
    std::atomic<float> flexTunePercent{30.0f};
    std::atomic<bool> formantPreserve{true};
    std::atomic<float> formantShiftSemitones{0.0f};
    std::atomic<float> inputGateDb{-38.0f};
    std::atomic<float> dryWetMix{100.0f};
    std::atomic<float> outputGainDb{0.0f};
    std::atomic<float> vibratoControlPercent{0.0f};
    std::atomic<float> vibratoRateHz{5.5f};
    std::atomic<float> vibratoOnsetMs{180.0f};
    std::atomic<float> transposeSemitones{0.0f};
    std::atomic<float> referencePitchHz{440.0f};

    void store(const TunerParamsSnapshot& s) noexcept {
        bypass.store(s.bypass, std::memory_order_relaxed);
        inputType.store(s.inputType, std::memory_order_relaxed);
        rootNote.store(s.rootNote, std::memory_order_relaxed);
        scaleIndex.store(s.scaleIndex, std::memory_order_relaxed);
        noteMask.store(s.noteMask, std::memory_order_relaxed);
        retuneSpeedMs.store(s.retuneSpeedMs, std::memory_order_relaxed);
        humanizePercent.store(s.humanizePercent, std::memory_order_relaxed);
        flexTunePercent.store(s.flexTunePercent, std::memory_order_relaxed);
        formantPreserve.store(s.formantPreserve, std::memory_order_relaxed);
        formantShiftSemitones.store(s.formantShiftSemitones, std::memory_order_relaxed);
        inputGateDb.store(s.inputGateDb, std::memory_order_relaxed);
        dryWetMix.store(s.dryWetMix, std::memory_order_relaxed);
        outputGainDb.store(s.outputGainDb, std::memory_order_relaxed);
        vibratoControlPercent.store(s.vibratoControlPercent, std::memory_order_relaxed);
        vibratoRateHz.store(s.vibratoRateHz, std::memory_order_relaxed);
        vibratoOnsetMs.store(s.vibratoOnsetMs, std::memory_order_relaxed);
        transposeSemitones.store(s.transposeSemitones, std::memory_order_relaxed);
        referencePitchHz.store(s.referencePitchHz, std::memory_order_relaxed);
    }

    TunerParamsSnapshot load() const noexcept {
        TunerParamsSnapshot s;
        s.bypass = bypass.load(std::memory_order_relaxed);
        s.inputType = inputType.load(std::memory_order_relaxed);
        s.rootNote = rootNote.load(std::memory_order_relaxed);
        s.scaleIndex = scaleIndex.load(std::memory_order_relaxed);
        s.noteMask = noteMask.load(std::memory_order_relaxed);
        s.retuneSpeedMs = retuneSpeedMs.load(std::memory_order_relaxed);
        s.humanizePercent = humanizePercent.load(std::memory_order_relaxed);
        s.flexTunePercent = flexTunePercent.load(std::memory_order_relaxed);
        s.formantPreserve = formantPreserve.load(std::memory_order_relaxed);
        s.formantShiftSemitones = formantShiftSemitones.load(std::memory_order_relaxed);
        s.inputGateDb = inputGateDb.load(std::memory_order_relaxed);
        s.dryWetMix = dryWetMix.load(std::memory_order_relaxed);
        s.outputGainDb = outputGainDb.load(std::memory_order_relaxed);
        s.vibratoControlPercent = vibratoControlPercent.load(std::memory_order_relaxed);
        s.vibratoRateHz = vibratoRateHz.load(std::memory_order_relaxed);
        s.vibratoOnsetMs = vibratoOnsetMs.load(std::memory_order_relaxed);
        s.transposeSemitones = transposeSemitones.load(std::memory_order_relaxed);
        s.referencePitchHz = referencePitchHz.load(std::memory_order_relaxed);
        return s;
    }
};

struct AtomicTelemetry {
    std::atomic<bool> signalDetected{false};
    std::atomic<float> inputLevelDb{-60.0f};
    std::atomic<float> outputLevelDb{-60.0f};
    std::atomic<float> detectedFreqHz{0.0f};
    std::atomic<float> detectedMidi{0.0f};
    std::atomic<int> targetMidiNote{0};
    std::atomic<float> centError{0.0f};
    std::atomic<float> confidence{0.0f};
    std::atomic<float> appliedSemitones{0.0f};
};

struct PitchEstimate {
    bool voiced = false;
    float freqHz = 0.0f;
    float confidence = 0.0f; // 0..1
};

struct PitchFrame {
    int64_t sampleIndex = 0;
    float midi = 0.0f;
    float confidence = 0.0f;
    float rms = 0.0f;
    bool voiced = false;
};

struct DetectedNoteSegment {
    int64_t startSample = 0;
    int64_t lengthSamples = 0;
    float averageMidi = 60.0f;
    int nearestMidi = 60;
    float peakRms = 0.0f;
};

struct DetectedKey {
    bool valid = false;
    int rootNote = 9;
    int scaleIndex = 2; // 1 = major, 2 = natural_minor
    float confidence = 0.0f; // 0..1
};

// Krumhansl-Schmuckler pitch-class profile key estimator
inline DetectedKey detectKeyFromMidiSamples(const std::vector<float>& midiSamples) noexcept {
    DetectedKey result;
    if (midiSamples.size() < 4) return result;

    static constexpr double kMajorProfile[12] = {
        6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88
    };
    static constexpr double kMinorProfile[12] = {
        6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17
    };

    std::array<double, 12> hist{};
    for (float m : midiSamples) {
        if (m < 24.0f || m > 108.0f) continue;
        hist[static_cast<size_t>(wrapPitchClass(static_cast<int>(std::lround(m))))] += 1.0;
    }

    double sumH = 0.0;
    for (double v : hist) sumH += v;
    if (sumH < 4.0) return result;
    const double meanH = sumH / 12.0;

    auto correlate = [&](int root, const double* profile) -> double {
        double meanP = 0.0;
        for (int i = 0; i < 12; ++i) meanP += profile[i];
        meanP /= 12.0;

        double num = 0.0, denH = 0.0, denP = 0.0;
        for (int i = 0; i < 12; ++i) {
            const double dh = hist[static_cast<size_t>((i + root) % 12)] - meanH;
            const double dp = profile[i] - meanP;
            num += dh * dp;
            denH += dh * dh;
            denP += dp * dp;
        }
        const double den = std::sqrt(denH * denP);
        return den > 1.0e-9 ? num / den : -1.0;
    };

    double bestCorr = -2.0;
    for (int root = 0; root < 12; ++root) {
        const double cmaj = correlate(root, kMajorProfile);
        if (cmaj > bestCorr) {
            bestCorr = cmaj;
            result.rootNote = root;
            result.scaleIndex = 1;
        }
        const double cmin = correlate(root, kMinorProfile);
        if (cmin > bestCorr) {
            bestCorr = cmin;
            result.rootNote = root;
            result.scaleIndex = 2;
        }
    }
    result.valid = true;
    result.confidence = static_cast<float>(std::clamp((bestCorr + 1.0) * 0.5, 0.0, 1.0));
    return result;
}

// Allocation-free-in-process YIN pitch detector
class YinPitchDetector {
public:
    static constexpr int kDefaultWindow = 1024;

    void prepare(double sampleRate, int windowSize = kDefaultWindow) {
        sr_ = std::max(8000.0, sampleRate);
        winSize_ = std::max(512, windowSize);
        halfWin_ = winSize_ / 2;
        diff_.assign(static_cast<size_t>(halfWin_ + 2), 0.0f);
        cmndf_.assign(static_cast<size_t>(halfWin_ + 2), 1.0f);
    }

    int windowSize() const noexcept { return winSize_; }

    PitchEstimate estimate(const float* samples, int count, float minHz, float maxHz, float threshold = 0.16f) noexcept {
        PitchEstimate out;
        if (samples == nullptr || count < winSize_ || halfWin_ < 16) return out;

        const int tauMin = std::max(2, static_cast<int>(std::floor(sr_ / std::max(40.0f, maxHz))));
        const int tauMax = std::min(halfWin_ - 1, static_cast<int>(std::ceil(sr_ / std::max(30.0f, minHz))));
        if (tauMin >= tauMax) return out;

        // Remove DC offset for accurate vocal periodicity
        float mean = 0.0f;
        for (int i = 0; i < winSize_; ++i) mean += samples[i];
        mean /= static_cast<float>(winSize_);

        diff_[0] = 0.0f;
        for (int tau = 1; tau <= tauMax; ++tau) {
            float sum = 0.0f;
            for (int j = 0; j < halfWin_; ++j) {
                const float d = (samples[j] - mean) - (samples[j + tau] - mean);
                sum += d * d;
            }
            diff_[static_cast<size_t>(tau)] = sum;
        }

        cmndf_[0] = 1.0f;
        float runningSum = 0.0f;
        for (int tau = 1; tau <= tauMax; ++tau) {
            runningSum += diff_[static_cast<size_t>(tau)];
            cmndf_[static_cast<size_t>(tau)] =
                runningSum > 1.0e-12f ? (diff_[static_cast<size_t>(tau)] * static_cast<float>(tau) / runningSum) : 1.0f;
        }

        int bestTau = -1;
        for (int tau = tauMin; tau < tauMax; ++tau) {
            if (cmndf_[static_cast<size_t>(tau)] < threshold) {
                while (tau + 1 < tauMax && cmndf_[static_cast<size_t>(tau + 1)] < cmndf_[static_cast<size_t>(tau)]) {
                    ++tau;
                }
                bestTau = tau;
                break;
            }
        }

        if (bestTau < 0) {
            // Fallback to global minimum if reasonably confident
            float minVal = 1.0f;
            int minIdx = -1;
            for (int tau = tauMin; tau < tauMax; ++tau) {
                if (cmndf_[static_cast<size_t>(tau)] < minVal) {
                    minVal = cmndf_[static_cast<size_t>(tau)];
                    minIdx = tau;
                }
            }
            if (minIdx >= 0 && minVal < 0.28f) {
                bestTau = minIdx;
            } else {
                return out;
            }
        }

        // Parabolic interpolation around bestTau
        float refinedTau = static_cast<float>(bestTau);
        if (bestTau > 1 && bestTau < tauMax) {
            const float s0 = cmndf_[static_cast<size_t>(bestTau - 1)];
            const float s1 = cmndf_[static_cast<size_t>(bestTau)];
            const float s2 = cmndf_[static_cast<size_t>(bestTau + 1)];
            const float denom = 2.0f * (2.0f * s1 - s2 - s0);
            if (std::fabs(denom) > 1.0e-9f) {
                const float delta = std::clamp((s2 - s0) / denom, -0.5f, 0.5f);
                refinedTau += delta;
            }
        }

        const float freq = static_cast<float>(sr_ / std::max(1.0f, refinedTau));
        if (freq < minHz * 0.9f || freq > maxHz * 1.1f) return out;

        out.voiced = true;
        out.freqHz = freq;
        out.confidence = std::clamp(1.0f - cmndf_[static_cast<size_t>(bestTau)], 0.0f, 1.0f);
        return out;
    }

private:
    double sr_ = 48000.0;
    int winSize_ = kDefaultWindow;
    int halfWin_ = kDefaultWindow / 2;
    std::vector<float> diff_;
    std::vector<float> cmndf_;
};

// Lightweight first-order high-shelf tilt filter for subtle formant-body compensation
class FormantTiltFilter {
public:
    void prepare(double sampleRate) noexcept {
        sr_ = std::max(8000.0, sampleRate);
        reset();
        update(0.0f);
    }

    void reset() noexcept {
        z1_ = 0.0f;
        z2_ = 0.0f;
    }

    void update(float formantShiftSemitones) noexcept {
        const float clamped = std::clamp(formantShiftSemitones, -12.0f, 12.0f);
        if (std::fabs(clamped - lastShift_) < 0.05f) return;
        lastShift_ = clamped;

        const double gainDb = static_cast<double>(clamped) * 0.55;
        const double A = std::pow(10.0, gainDb / 40.0);
        const double w0 = 2.0 * kPi * std::min(0.4 * sr_, 1650.0) / sr_;
        const double cosW0 = std::cos(w0);
        const double sinW0 = std::sin(w0);
        const double alpha = sinW0 * 0.5 * std::sqrt((A + 1.0 / A) * (1.0 / 0.707 - 1.0) + 2.0);
        const double twoSqrtAAlpha = 2.0 * std::sqrt(A) * alpha;

        const double b0 = A * ((A + 1.0) + (A - 1.0) * cosW0 + twoSqrtAAlpha);
        const double b1 = -2.0 * A * ((A - 1.0) + (A + 1.0) * cosW0);
        const double b2 = A * ((A + 1.0) + (A - 1.0) * cosW0 - twoSqrtAAlpha);
        const double a0 = (A + 1.0) - (A - 1.0) * cosW0 + twoSqrtAAlpha;
        const double a1 = 2.0 * ((A - 1.0) - (A + 1.0) * cosW0);
        const double a2 = (A + 1.0) - (A - 1.0) * cosW0 - twoSqrtAAlpha;

        const double invA0 = 1.0 / a0;
        b0_ = static_cast<float>(b0 * invA0);
        b1_ = static_cast<float>(b1 * invA0);
        b2_ = static_cast<float>(b2 * invA0);
        a1_ = static_cast<float>(a1 * invA0);
        a2_ = static_cast<float>(a2 * invA0);
    }

    float process(float x) noexcept {
        const float y = b0_ * x + z1_;
        z1_ = b1_ * x - a1_ * y + z2_;
        z2_ = b2_ * x - a2_ * y;
        return y;
    }

private:
    double sr_ = 48000.0;
    float lastShift_ = 999.0f;
    float b0_ = 1.0f, b1_ = 0.0f, b2_ = 0.0f, a1_ = 0.0f, a2_ = 0.0f;
    float z1_ = 0.0f, z2_ = 0.0f;
};

// Dual-tap Hann-windowed fractional delay-line pitch shifter (cubic Hermite)
class GranularPitchShifterChannel {
public:
    void prepare(double sampleRate, float grainMs = 34.0f) {
        sr_ = std::max(8000.0, sampleRate);
        grainSamples_ = std::max(256.0f, static_cast<float>(sr_ * grainMs * 0.001));
        int size = 1;
        const int needed = static_cast<int>(grainSamples_ * 4.0f) + 64;
        while (size < needed) size <<= 1;
        mask_ = size - 1;
        buffer_.assign(static_cast<size_t>(size), 0.0f);
        tilt_.prepare(sr_);
        reset();
    }

    void reset() noexcept {
        std::fill(buffer_.begin(), buffer_.end(), 0.0f);
        writePos_ = 0;
        phase_ = 0.0f;
        tilt_.reset();
    }

    int latencySamples() const noexcept {
        return static_cast<int>(grainSamples_ * 0.5f);
    }

    float processSample(float input, float pitchRatio, float formantTiltSemitones) noexcept {
        if (buffer_.empty()) return input;
        buffer_[static_cast<size_t>(writePos_)] = input;

        const float clampedRatio = std::clamp(pitchRatio, 0.5f, 2.0f);
        const float rate = (1.0f - clampedRatio) / grainSamples_;
        phase_ += rate;
        if (phase_ >= 1.0f) phase_ -= 1.0f;
        if (phase_ < 0.0f) phase_ += 1.0f;

        float phase2 = phase_ + 0.5f;
        if (phase2 >= 1.0f) phase2 -= 1.0f;

        const float delay1 = phase_ * grainSamples_ + 4.0f;
        const float delay2 = phase2 * grainSamples_ + 4.0f;

        const float w1 = 0.5f - 0.5f * std::cos(static_cast<float>(2.0 * kPi) * phase_);
        const float w2 = 0.5f - 0.5f * std::cos(static_cast<float>(2.0 * kPi) * phase2);

        float wet = readHermite(delay1) * w1 + readHermite(delay2) * w2;
        if (std::fabs(formantTiltSemitones) > 0.1f) {
            tilt_.update(formantTiltSemitones);
            wet = tilt_.process(wet);
        }

        writePos_ = (writePos_ + 1) & mask_;
        return wet;
    }

private:
    float readHermite(float delaySamples) const noexcept {
        const float readPos = static_cast<float>(writePos_) - delaySamples;
        const int i1 = static_cast<int>(std::floor(readPos));
        const float frac = readPos - static_cast<float>(i1);

        const float y0 = buffer_[static_cast<size_t>((i1 - 1) & mask_)];
        const float y1 = buffer_[static_cast<size_t>(i1 & mask_)];
        const float y2 = buffer_[static_cast<size_t>((i1 + 1) & mask_)];
        const float y3 = buffer_[static_cast<size_t>((i1 + 2) & mask_)];

        const float c0 = y1;
        const float c1 = 0.5f * (y2 - y0);
        const float c2 = y0 - 2.5f * y1 + 2.0f * y2 - 0.5f * y3;
        const float c3 = 0.5f * (y3 - y0) + 1.5f * (y1 - y2);
        return ((c3 * frac + c2) * frac + c1) * frac + c0;
    }

    double sr_ = 48000.0;
    float grainSamples_ = 1600.0f;
    int mask_ = 0;
    int writePos_ = 0;
    float phase_ = 0.0f;
    std::vector<float> buffer_;
    FormantTiltFilter tilt_;
};

// Full stereo real-time vocal pitch correction engine
class VocalTunerEngine {
public:
    void prepare(double sampleRate, int maxChannels) {
        sr_ = std::max(8000.0, sampleRate);
        const int winSize = sr_ >= 88200.0 ? 2048 : 1024;
        hopSize_ = winSize / 4;
        detector_.prepare(sr_, winSize);
        analysisRing_.assign(static_cast<size_t>(winSize * 2), 0.0f);
        analysisScratch_.assign(static_cast<size_t>(winSize), 0.0f);

        const int chCount = std::max(1, maxChannels);
        shifters_.resize(static_cast<size_t>(chCount));
        for (auto& s : shifters_) s.prepare(sr_, 34.0f);

        reset();
    }

    void reset() noexcept {
        std::fill(analysisRing_.begin(), analysisRing_.end(), 0.0f);
        ringWrite_ = 0;
        samplesSinceAnalysis_ = 0;
        smoothedRatio_ = 1.0f;
        targetRatio_ = 1.0f;
        slowMidi_ = 0.0f;
        lastTargetMidi_ = 0;
        noteHoldSec_ = 0.0f;
        vibratoPhase_ = 0.0;
        lastShiftSemitones_ = 0.0f;
        for (auto& s : shifters_) s.reset();
    }

    int latencySamples() const noexcept {
        return shifters_.empty() ? 0 : shifters_[0].latencySamples();
    }

    void processBlock(float* const* channels, int numChannels, int numSamples,
                      const TunerParamsSnapshot& params, AtomicTelemetry* telemetry = nullptr,
                      float externalExtraSemitones = 0.0f) noexcept {
        if (numChannels <= 0 || numSamples <= 0 || channels == nullptr) return;
        const int activeCh = std::min(numChannels, static_cast<int>(shifters_.size()));
        const int winSize = detector_.windowSize();
        const int ringSize = static_cast<int>(analysisRing_.size());
        const float gateLin = dbToGain(params.inputGateDb);
        const float wetMix = std::clamp(params.dryWetMix * 0.01f, 0.0f, 1.0f);
        const float outGain = dbToGain(params.outputGainDb);
        const float retuneSec = std::clamp(params.retuneSpeedMs * 0.001f, 0.0005f, 0.4f);
        const float smoothCoeff = 1.0f - std::exp(-1.0f / static_cast<float>(sr_ * retuneSec));

        float inPeak = 0.0f;
        float outPeak = 0.0f;

        for (int i = 0; i < numSamples; ++i) {
            float mono = 0.0f;
            for (int ch = 0; ch < activeCh; ++ch) {
                const float s = channels[ch][i];
                mono += s;
                inPeak = std::max(inPeak, std::fabs(s));
            }
            mono /= static_cast<float>(activeCh);

            analysisRing_[static_cast<size_t>(ringWrite_)] = mono;
            ringWrite_ = (ringWrite_ + 1) % ringSize;
            ++samplesSinceAnalysis_;

            if (samplesSinceAnalysis_ >= hopSize_) {
                samplesSinceAnalysis_ = 0;
                float sumSq = 0.0f;
                int idx = (ringWrite_ - winSize + ringSize) % ringSize;
                for (int k = 0; k < winSize; ++k) {
                    const float v = analysisRing_[static_cast<size_t>(idx)];
                    analysisScratch_[static_cast<size_t>(k)] = v;
                    sumSq += v * v;
                    idx = (idx + 1) % ringSize;
                }
                const float rms = std::sqrt(sumSq / static_cast<float>(winSize));
                const float hopSec = static_cast<float>(hopSize_ / sr_);
                updatePitchTarget(rms >= gateLin, params, hopSec, externalExtraSemitones, telemetry);
            }

            if (params.bypass) {
                for (int ch = 0; ch < activeCh; ++ch) {
                    const float y = channels[ch][i] * outGain;
                    channels[ch][i] = y;
                    outPeak = std::max(outPeak, std::fabs(y));
                }
                continue;
            }

            // Synthetic vibrato modulation on held notes
            float synthVibSemitones = 0.0f;
            if (params.vibratoControlPercent > 0.5f && noteHoldSec_ * 1000.0f > params.vibratoOnsetMs) {
                const float onsetRamp = std::clamp((noteHoldSec_ * 1000.0f - params.vibratoOnsetMs) / 220.0f, 0.0f, 1.0f);
                const float depthSemis = (params.vibratoControlPercent * 0.01f) * 0.45f * onsetRamp;
                vibratoPhase_ += 2.0 * kPi * std::clamp(params.vibratoRateHz, 3.0f, 9.0f) / sr_;
                if (vibratoPhase_ >= 2.0 * kPi) vibratoPhase_ -= 2.0 * kPi;
                synthVibSemitones = static_cast<float>(std::sin(vibratoPhase_)) * depthSemis;
            }

            smoothedRatio_ += smoothCoeff * (targetRatio_ - smoothedRatio_);
            const float finalRatio = smoothedRatio_ * std::pow(2.0f, synthVibSemitones / 12.0f);

            const float formantComp = params.formantPreserve
                ? (-lastShiftSemitones_ * 0.45f + params.formantShiftSemitones)
                : params.formantShiftSemitones;

            for (int ch = 0; ch < activeCh; ++ch) {
                const float dry = channels[ch][i];
                const float wet = shifters_[static_cast<size_t>(ch)].processSample(dry, finalRatio, formantComp);
                const float y = (dry * (1.0f - wetMix) + wet * wetMix) * outGain;
                channels[ch][i] = y;
                outPeak = std::max(outPeak, std::fabs(y));
            }
        }

        if (telemetry != nullptr) {
            telemetry->inputLevelDb.store(std::max(-60.0f, gainToDb(inPeak)), std::memory_order_relaxed);
            telemetry->outputLevelDb.store(std::max(-60.0f, gainToDb(outPeak)), std::memory_order_relaxed);
        }
    }

private:
    void updatePitchTarget(bool aboveGate, const TunerParamsSnapshot& params, float hopSec,
                           float extraSemitones, AtomicTelemetry* telemetry) noexcept {
        float minHz = 105.0f, maxHz = 680.0f;
        getRangeBoundsHz(static_cast<VocalRange>(params.inputType), minHz, maxHz);

        if (!aboveGate) {
            noteHoldSec_ = 0.0f;
            if (telemetry != nullptr) {
                telemetry->signalDetected.store(false, std::memory_order_relaxed);
                telemetry->confidence.store(0.0f, std::memory_order_relaxed);
            }
            return;
        }

        const PitchEstimate est = detector_.estimate(
            analysisScratch_.data(), static_cast<int>(analysisScratch_.size()), minHz, maxHz);

        if (!est.voiced) {
            if (telemetry != nullptr) {
                telemetry->signalDetected.store(false, std::memory_order_relaxed);
                telemetry->confidence.store(0.0f, std::memory_order_relaxed);
            }
            return;
        }

        const float rawMidi = freqToMidi(est.freqHz, params.referencePitchHz);
        if (slowMidi_ <= 1.0f) {
            slowMidi_ = rawMidi;
        } else {
            slowMidi_ += 0.14f * (rawMidi - slowMidi_);
        }

        const int targetNote = snapMidiToMask(rawMidi, params.noteMask);
        if (targetNote == lastTargetMidi_) {
            noteHoldSec_ += hopSec;
        } else {
            lastTargetMidi_ = targetNote;
            noteHoldSec_ = 0.0f;
        }

        const float diffSemis = static_cast<float>(targetNote) - rawMidi;
        const float centErr = (rawMidi - static_cast<float>(targetNote)) * 100.0f;

        // Flex-Tune: gentle pull on expressive bends far from scale center
        const float flex = std::clamp(params.flexTunePercent * 0.01f, 0.0f, 1.0f);
        float correctionStrength = 1.0f;
        if (flex > 0.01f) {
            const float normDev = std::clamp(std::fabs(diffSemis) / 0.5f, 0.0f, 1.0f);
            correctionStrength *= (1.0f - flex * 0.65f * normDev);
        }

        // Humanize: soften retuning on long held notes to keep natural life
        const float humanize = std::clamp(params.humanizePercent * 0.01f, 0.0f, 1.0f);
        if (humanize > 0.01f && noteHoldSec_ > 0.18f) {
            const float holdFactor = std::clamp((noteHoldSec_ - 0.18f) / 0.45f, 0.0f, 1.0f);
            correctionStrength *= (1.0f - humanize * 0.55f * holdFactor);
        }

        // Vibrato suppression (< 0): flatten fast pitch oscillation around slowMidi_
        float shiftSemis = diffSemis * correctionStrength;
        if (params.vibratoControlPercent < -0.5f) {
            const float suppress = std::clamp(-params.vibratoControlPercent * 0.01f, 0.0f, 1.0f);
            const float fastOsc = rawMidi - slowMidi_;
            shiftSemis -= fastOsc * suppress * 0.85f;
        }

        shiftSemis = std::clamp(shiftSemis + params.transposeSemitones + extraSemitones, -12.0f, 12.0f);
        lastShiftSemitones_ = shiftSemis;
        targetRatio_ = std::pow(2.0f, shiftSemis / 12.0f);

        if (telemetry != nullptr) {
            telemetry->signalDetected.store(true, std::memory_order_relaxed);
            telemetry->detectedFreqHz.store(est.freqHz, std::memory_order_relaxed);
            telemetry->detectedMidi.store(rawMidi, std::memory_order_relaxed);
            telemetry->targetMidiNote.store(targetNote, std::memory_order_relaxed);
            telemetry->centError.store(centErr, std::memory_order_relaxed);
            telemetry->confidence.store(est.confidence, std::memory_order_relaxed);
            telemetry->appliedSemitones.store(shiftSemis, std::memory_order_relaxed);
        }
    }

    double sr_ = 48000.0;
    int hopSize_ = 256;
    YinPitchDetector detector_;
    std::vector<float> analysisRing_;
    std::vector<float> analysisScratch_;
    int ringWrite_ = 0;
    int samplesSinceAnalysis_ = 0;
    std::vector<GranularPitchShifterChannel> shifters_;

    float smoothedRatio_ = 1.0f;
    float targetRatio_ = 1.0f;
    float slowMidi_ = 0.0f;
    int lastTargetMidi_ = 0;
    float noteHoldSec_ = 0.0f;
    double vibratoPhase_ = 0.0;
    float lastShiftSemitones_ = 0.0f;
};

struct OfflineAnalysisResult {
    double sampleRate = 48000.0;
    int64_t totalSamples = 0;
    int hopSamples = 256;
    std::vector<PitchFrame> frames;
    std::vector<DetectedNoteSegment> notes;
    DetectedKey detectedKey;
};

// Offline pitch contour + note segmentation used by ARA2 background analysis
inline OfflineAnalysisResult analyzeMonoBufferOffline(
    const float* mono, int64_t numSamples, double sampleRate,
    VocalRange range = VocalRange::AltoTenor,
    float gateDb = -46.0f, float referenceHz = 440.0f) {
    OfflineAnalysisResult out;
    out.sampleRate = std::max(8000.0, sampleRate);
    out.totalSamples = std::max<int64_t>(0, numSamples);

    const int winSize = out.sampleRate >= 88200.0 ? 2048 : 1024;
    const int hop = winSize / 4;
    out.hopSamples = hop;
    if (mono == nullptr || numSamples < winSize) return out;

    YinPitchDetector det;
    det.prepare(out.sampleRate, winSize);
    float minHz = 105.0f, maxHz = 680.0f;
    getRangeBoundsHz(range, minHz, maxHz);
    const float gateLin = dbToGain(gateDb);

    std::vector<float> allVoicedMidi;
    const size_t approxFrames = static_cast<size_t>((numSamples - winSize) / hop + 1);
    out.frames.reserve(approxFrames);
    allVoicedMidi.reserve(approxFrames);

    for (int64_t pos = 0; pos + winSize <= numSamples; pos += hop) {
        float sumSq = 0.0f;
        for (int k = 0; k < winSize; ++k) {
            const float s = mono[pos + k];
            sumSq += s * s;
        }
        const float rms = std::sqrt(sumSq / static_cast<float>(winSize));
        PitchFrame f;
        f.sampleIndex = pos + winSize / 2;
        f.rms = rms;
        if (rms >= gateLin) {
            const PitchEstimate est = det.estimate(mono + pos, winSize, minHz, maxHz);
            if (est.voiced) {
                f.voiced = true;
                f.midi = freqToMidi(est.freqHz, referenceHz);
                f.confidence = est.confidence;
                allVoicedMidi.push_back(f.midi);
            }
        }
        out.frames.push_back(f);
    }

    // Group contiguous voiced frames within 0.65 semitones into note segments
    const int minNoteFrames = std::max(3, static_cast<int>(std::round(0.055 * out.sampleRate / hop)));
    bool inNote = false;
    int64_t segStart = 0;
    int segFrames = 0;
    double segMidiSum = 0.0;
    float segPeak = 0.0f;
    int unvoicedGap = 0;

    auto flushSegment = [&](int64_t endSample) {
        if (!inNote) return;
        if (segFrames >= minNoteFrames && endSample > segStart) {
            DetectedNoteSegment seg;
            seg.startSample = segStart;
            seg.lengthSamples = endSample - segStart;
            seg.averageMidi = static_cast<float>(segMidiSum / static_cast<double>(segFrames));
            seg.nearestMidi = static_cast<int>(std::lround(seg.averageMidi));
            seg.peakRms = segPeak;
            out.notes.push_back(seg);
        }
        inNote = false;
        segFrames = 0;
        segMidiSum = 0.0;
        segPeak = 0.0f;
        unvoicedGap = 0;
    };

    for (const auto& f : out.frames) {
        if (!f.voiced) {
            if (inNote) {
                ++unvoicedGap;
                if (unvoicedGap > 2) {
                    flushSegment(f.sampleIndex);
                }
            }
            continue;
        }
        unvoicedGap = 0;
        if (!inNote) {
            inNote = true;
            segStart = f.sampleIndex;
            segFrames = 1;
            segMidiSum = f.midi;
            segPeak = f.rms;
        } else {
            const float avg = static_cast<float>(segMidiSum / static_cast<double>(segFrames));
            if (std::fabs(f.midi - avg) > 0.65f) {
                flushSegment(f.sampleIndex);
                inNote = true;
                segStart = f.sampleIndex;
                segFrames = 1;
                segMidiSum = f.midi;
                segPeak = f.rms;
            } else {
                segMidiSum += f.midi;
                ++segFrames;
                segPeak = std::max(segPeak, f.rms);
            }
        }
    }
    if (!out.frames.empty()) {
        flushSegment(out.frames.back().sampleIndex + hop);
    }

    out.detectedKey = detectKeyFromMidiSamples(allVoicedMidi);
    return out;
}

} // namespace vokaltune
