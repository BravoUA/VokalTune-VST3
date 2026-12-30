#pragma once

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <vector>

namespace vokaltune {

constexpr double kPi = 3.14159265358979323846;
constexpr double kTwoPi = 6.28318530717958647692;

enum class VocalRange : int {
    LowMale = 0,   // 65 - 520 Hz
    AltoTenor = 1, // 85 - 1050 Hz
    Soprano = 2    // 140 - 1250 Hz
};

inline void getRangeBoundsHz(VocalRange range, float& minHz, float& maxHz) noexcept {
    switch (range) {
        case VocalRange::LowMale:   minHz = 65.0f;  maxHz = 520.0f;  break;
        case VocalRange::Soprano:   minHz = 140.0f; maxHz = 1250.0f; break;
        case VocalRange::AltoTenor:
        default:                    minHz = 85.0f;  maxHz = 1050.0f; break;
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
        0b010110101101, // 2: minor (0,2,3,5,7,8,10)
        0b100110101101, // 3: harmonic_minor (0,2,3,5,7,8,11)
        0b101010101101, // 4: melodic_minor (0,2,3,5,7,9,11)
        0b011010101101, // 5: dorian (0,2,3,5,7,9,10)
        0b010110101011, // 6: phrygian (0,1,3,5,7,8,10)
        0b010010101001, // 7: minor_pentatonic (0,3,5,7,10)
        0b001010010101  // 8: major_pentatonic (0,2,4,7,9)
    };
    const int idx = std::clamp(scaleIndex, 0, 8);
    const int root = wrapPitchClass(rootNote);
    const uint16_t pattern = kPatterns[idx];
    uint16_t rotated = 0;
    for (int i = 0; i < 12; ++i) {
        if ((pattern & (1u << i)) != 0u) {
            rotated |= static_cast<uint16_t>(1u << ((i + root) % 12));
        }
    }
    return rotated == 0 ? 0b111111111111u : rotated;
}

inline int snapMidiToMask(float midiFloat, uint16_t noteMask) noexcept {
    if ((noteMask & 0x0FFFu) == 0u || (noteMask & 0x0FFFu) == 0x0FFFu) {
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
    int scaleIndex = 2; // minor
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
    // Elite DSP controls
    float sibilantGuardPercent = 85.0f;
    bool midiTargetEnabled = false;
    bool harmonyEnabled = false;
    float harmonyMixPercent = 35.0f;
    int harmonyDegree1 = 2;  // +3rd diatonic
    int harmonyDegree2 = -2; // -3rd diatonic
    // Waves Tune Real-Time-style precision controls
    bool correctionEnabled = true;
    float correctionPercent = 100.0f;
    float noteTransitionMs = 40.0f;
    float toleranceCents = 0.0f; // 0 = Off
    float toleranceTimeMs = 0.0f; // 0 = Off
    bool linkSpeedTransition = false;
    bool vibratoEnabled = true;
    bool qualityModeHq = false;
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
    std::atomic<float> sibilantGuardPercent{85.0f};
    std::atomic<bool> midiTargetEnabled{false};
    std::atomic<bool> harmonyEnabled{false};
    std::atomic<float> harmonyMixPercent{35.0f};
    std::atomic<int> harmonyDegree1{2};
    std::atomic<int> harmonyDegree2{-2};
    std::atomic<bool> correctionEnabled{true};
    std::atomic<float> correctionPercent{100.0f};
    std::atomic<float> noteTransitionMs{40.0f};
    std::atomic<float> toleranceCents{0.0f};
    std::atomic<float> toleranceTimeMs{0.0f};
    std::atomic<bool> linkSpeedTransition{false};
    std::atomic<bool> vibratoEnabled{true};
    std::atomic<bool> qualityModeHq{false};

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
        sibilantGuardPercent.store(s.sibilantGuardPercent, std::memory_order_relaxed);
        midiTargetEnabled.store(s.midiTargetEnabled, std::memory_order_relaxed);
        harmonyEnabled.store(s.harmonyEnabled, std::memory_order_relaxed);
        harmonyMixPercent.store(s.harmonyMixPercent, std::memory_order_relaxed);
        harmonyDegree1.store(s.harmonyDegree1, std::memory_order_relaxed);
        harmonyDegree2.store(s.harmonyDegree2, std::memory_order_relaxed);
        correctionEnabled.store(s.correctionEnabled, std::memory_order_relaxed);
        correctionPercent.store(s.correctionPercent, std::memory_order_relaxed);
        noteTransitionMs.store(s.noteTransitionMs, std::memory_order_relaxed);
        toleranceCents.store(s.toleranceCents, std::memory_order_relaxed);
        toleranceTimeMs.store(s.toleranceTimeMs, std::memory_order_relaxed);
        linkSpeedTransition.store(s.linkSpeedTransition, std::memory_order_relaxed);
        vibratoEnabled.store(s.vibratoEnabled, std::memory_order_relaxed);
        qualityModeHq.store(s.qualityModeHq, std::memory_order_relaxed);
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
        s.sibilantGuardPercent = sibilantGuardPercent.load(std::memory_order_relaxed);
        s.midiTargetEnabled = midiTargetEnabled.load(std::memory_order_relaxed);
        s.harmonyEnabled = harmonyEnabled.load(std::memory_order_relaxed);
        s.harmonyMixPercent = harmonyMixPercent.load(std::memory_order_relaxed);
        s.harmonyDegree1 = harmonyDegree1.load(std::memory_order_relaxed);
        s.harmonyDegree2 = harmonyDegree2.load(std::memory_order_relaxed);
        s.correctionEnabled = correctionEnabled.load(std::memory_order_relaxed);
        s.correctionPercent = correctionPercent.load(std::memory_order_relaxed);
        s.noteTransitionMs = noteTransitionMs.load(std::memory_order_relaxed);
        s.toleranceCents = toleranceCents.load(std::memory_order_relaxed);
        s.toleranceTimeMs = toleranceTimeMs.load(std::memory_order_relaxed);
        s.linkSpeedTransition = linkSpeedTransition.load(std::memory_order_relaxed);
        s.vibratoEnabled = vibratoEnabled.load(std::memory_order_relaxed);
        s.qualityModeHq = qualityModeHq.load(std::memory_order_relaxed);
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
    bool isSibilant = false;
};

struct DetectedNoteSegment {
    int64_t startSample = 0;
    int64_t lengthSamples = 0;
    float averageMidi = 60.0f; // Perceptual weighted pitch center (Melodyne 5-style)
    int nearestMidi = 60;
    float peakRms = 0.0f;
    float vibratoDepthCents = 0.0f;
    int64_t sibilantHeadSamples = 0;
    int64_t sibilantTailSamples = 0;
};

struct DetectedKey {
    bool valid = false;
    int rootNote = 9;
    int scaleIndex = 2; // 1 = major, 2 = minor
    float confidence = 0.0f; // 0..1
};

// Blended Krumhansl-Schmuckler & Temperley (2007) vocal pitch-class profile key estimator
inline DetectedKey detectKeyFromMidiSamples(
    const std::vector<float>& midiSamples,
    const std::vector<float>* weights = nullptr) noexcept {
    DetectedKey result;
    if (midiSamples.size() < 3) return result;

    static constexpr double kMajorProfile[12] = {
        5.68, 2.11, 3.59, 2.08, 4.44, 3.80, 2.24, 5.01, 2.19, 3.52, 2.10, 2.94
    };
    static constexpr double kMinorProfile[12] = {
        5.83, 2.41, 3.51, 4.98, 2.31, 3.49, 2.25, 4.74, 3.84, 2.48, 3.31, 2.86
    };
    // Harmonic minor profile catches pop/classical V7->i cadences with raised 7th leading tone
    static constexpr double kHarmMinorProfile[12] = {
        5.85, 2.20, 3.48, 4.92, 2.15, 3.50, 2.18, 4.90, 3.92, 2.15, 2.35, 3.82
    };

    std::array<double, 12> hist{};
    size_t validCount = 0;
    for (size_t i = 0; i < midiSamples.size(); ++i) {
        const float m = midiSamples[i];
        if (!std::isfinite(m) || m < 24.0f || m > 108.0f) continue;
        const int nearest = static_cast<int>(std::lround(m));
        const double dev = static_cast<double>(m) - static_cast<double>(nearest);
        const double tuningWeight = std::exp(-(dev * dev) / 0.12);
        double userWeight = 1.0;
        if (weights != nullptr && i < weights->size() && std::isfinite((*weights)[i])) {
            userWeight = std::max(0.1, static_cast<double>((*weights)[i]));
        }
        hist[static_cast<size_t>(wrapPitchClass(nearest))] += tuningWeight * userWeight;
        ++validCount;
    }

    double sumH = 0.0;
    for (double v : hist) sumH += v;
    if (validCount < 3 || sumH <= 1.0e-6) return result;
    const double meanH = sumH / 12.0;

    auto correlate = [&](int root, const double* profile) noexcept -> double {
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
    double secondCorr = -2.0;
    for (int root = 0; root < 12; ++root) {
        const double majScore = correlate(root, kMajorProfile);
        const double natMinScore = correlate(root, kMinorProfile);
        const double harmMinScore = correlate(root, kHarmMinorProfile) - 0.015;
        const double minScore = std::max(natMinScore, harmMinScore);
        const double scores[2] = {majScore, minScore};
        for (int sIdx = 0; sIdx < 2; ++sIdx) {
            if (scores[sIdx] > bestCorr) {
                secondCorr = bestCorr;
                bestCorr = scores[sIdx];
                result.rootNote = root;
                result.scaleIndex = sIdx + 1;
            } else if (scores[sIdx] > secondCorr) {
                secondCorr = scores[sIdx];
            }
        }
    }
    const double margin = std::max(0.0, bestCorr - secondCorr);
    result.valid = true;
    result.confidence = static_cast<float>(std::clamp(bestCorr * 0.72 + margin * 0.48, 0.0, 1.0));
    return result;
}

// Melodyne 5-inspired perceptual pitch center: energy + confidence + slope-stability weighted median + Huber refinement
inline float computePerceptualPitchCenter(const std::vector<float>& midis,
                                          const std::vector<float>& rmsVals,
                                          const std::vector<float>& confVals) noexcept {
    const size_t n = midis.size();
    if (n == 0) return 60.0f;
    if (n == 1) return midis[0];
    if (n == 2) return 0.5f * (midis[0] + midis[1]);

    std::vector<double> w(n, 0.0);
    double sumW = 0.0;
    for (size_t i = 0; i < n; ++i) {
        const double r = std::max(1.0e-5, static_cast<double>(rmsVals[i]));
        const double energyW = std::pow(r, 1.5);
        const double c = std::clamp(static_cast<double>(confVals[i]), 0.1, 1.0);
        const double confW = c * c;

        // Stability weight: down-weight fast scoop-in / portamento / fall-off frames
        double slope = 0.0;
        if (i == 0) slope = std::fabs(static_cast<double>(midis[1] - midis[0]));
        else if (i + 1 == n) slope = std::fabs(static_cast<double>(midis[n - 1] - midis[n - 2]));
        else slope = 0.5 * std::fabs(static_cast<double>(midis[i + 1] - midis[i - 1]));
        const double stabRatio = slope / 0.14;
        const double stabW = std::exp(-stabRatio * stabRatio);

        // Gentle Tukey-style edge taper on longer notes to ignore onset scoops & release falls
        double edgeW = 1.0;
        if (n >= 10) {
            const double pos = static_cast<double>(i) / static_cast<double>(n - 1);
            if (pos < 0.15) {
                const double t = pos / 0.15;
                edgeW = 0.25 + 0.75 * (0.5 - 0.5 * std::cos(kPi * t));
            } else if (pos > 0.85) {
                const double t = (1.0 - pos) / 0.15;
                edgeW = 0.25 + 0.75 * (0.5 - 0.5 * std::cos(kPi * t));
            }
        }
        w[i] = energyW * confW * stabW * edgeW;
        sumW += w[i];
    }

    if (sumW <= 1.0e-12) {
        double avg = 0.0;
        for (float m : midis) avg += m;
        return static_cast<float>(avg / static_cast<double>(n));
    }

    // Weighted median initialization (immune to extreme scoop/glitch outliers)
    std::vector<size_t> order(n);
    for (size_t i = 0; i < n; ++i) order[i] = i;
    std::sort(order.begin(), order.end(), [&](size_t a, size_t b) { return midis[a] < midis[b]; });
    double cumW = 0.0;
    double center = static_cast<double>(midis[order[n / 2]]);
    for (size_t idx : order) {
        cumW += w[idx];
        if (cumW >= 0.5 * sumW) {
            center = static_cast<double>(midis[idx]);
            break;
        }
    }

    // 2-pass Huber/Tukey biweight refinement around the weighted median (keeps vibrato centered cleanly)
    constexpr double kHuberDelta = 0.65;
    for (int iter = 0; iter < 2; ++iter) {
        double num = 0.0;
        double den = 0.0;
        for (size_t i = 0; i < n; ++i) {
            const double diff = std::fabs(static_cast<double>(midis[i]) - center);
            const double robust = diff <= kHuberDelta ? 1.0 : (kHuberDelta / diff);
            const double wi = w[i] * robust;
            num += wi * static_cast<double>(midis[i]);
            den += wi;
        }
        if (den > 1.0e-12) center = num / den;
    }
    return static_cast<float>(center);
}

// Allocation-free-in-transform iterative Radix-2 Cooley-Tukey FFT (double precision)
class Radix2FFT {
public:
    void prepare(int requestedSize) {
        int n = 1;
        int bits = 0;
        while (n < requestedSize) {
            n <<= 1;
            ++bits;
        }
        size_ = n;
        bitRev_.resize(static_cast<size_t>(n));
        for (int i = 0; i < n; ++i) {
            int rev = 0;
            int x = i;
            for (int b = 0; b < bits; ++b) {
                rev = (rev << 1) | (x & 1);
                x >>= 1;
            }
            bitRev_[static_cast<size_t>(i)] = rev;
        }
        const int half = n >> 1;
        cosTable_.resize(static_cast<size_t>(half));
        sinTable_.resize(static_cast<size_t>(half));
        for (int i = 0; i < half; ++i) {
            const double angle = (-kTwoPi * static_cast<double>(i)) / static_cast<double>(n);
            cosTable_[static_cast<size_t>(i)] = std::cos(angle);
            sinTable_[static_cast<size_t>(i)] = std::sin(angle);
        }
    }

    int size() const noexcept { return size_; }

    void transform(double* re, double* im, bool inverse = false) const noexcept {
        const int n = size_;
        for (int i = 0; i < n; ++i) {
            const int j = bitRev_[static_cast<size_t>(i)];
            if (j > i) {
                std::swap(re[i], re[j]);
                std::swap(im[i], im[j]);
            }
        }
        const double sign = inverse ? -1.0 : 1.0;
        for (int len = 2; len <= n; len <<= 1) {
            const int halfLen = len >> 1;
            const int step = n / len;
            for (int i = 0; i < n; i += len) {
                int tw = 0;
                for (int j = 0; j < halfLen; ++j) {
                    const double wr = cosTable_[static_cast<size_t>(tw)];
                    const double wi = sinTable_[static_cast<size_t>(tw)] * sign;
                    const int idx1 = i + j;
                    const int idx2 = idx1 + halfLen;
                    const double r2 = re[idx2];
                    const double i2 = im[idx2];
                    const double tr = wr * r2 - wi * i2;
                    const double ti = wr * i2 + wi * r2;
                    re[idx2] = re[idx1] - tr;
                    im[idx2] = im[idx1] - ti;
                    re[idx1] += tr;
                    im[idx1] += ti;
                    tw += step;
                }
            }
        }
        if (inverse) {
            const double invN = 1.0 / static_cast<double>(n);
            for (int i = 0; i < n; ++i) {
                re[i] *= invN;
                im[i] *= invN;
            }
        }
    }

private:
    int size_ = 0;
    std::vector<int> bitRev_;
    std::vector<double> cosTable_;
    std::vector<double> sinTable_;
};

// Cascaded 2nd-order Butterworth HP + LP pre-filter for the pitch analysis path only
class BiquadBandPass {
public:
    void prepare(double sampleRate) noexcept {
        sr_ = std::max(8000.0, sampleRate);
        lastHp_ = -1.0;
        lastLp_ = -1.0;
        configure(92.0f, 740.0f);
        reset();
    }

    void configure(float minHz, float maxHz) noexcept {
        const double hpHz = std::clamp(static_cast<double>(minHz) * 0.72, 32.0, sr_ * 0.15);
        const double lpHz = std::clamp(std::min(static_cast<double>(maxHz) * 2.4, 2500.0), hpHz * 2.5, sr_ * 0.42);
        if (std::fabs(hpHz - lastHp_) < 0.25 && std::fabs(lpHz - lastLp_) < 0.25) return;
        lastHp_ = hpHz;
        lastLp_ = lpHz;
        constexpr double kInvSqrt2 = 0.70710678118654752440;

        {
            const double w0 = kTwoPi * hpHz / sr_;
            const double c = std::cos(w0);
            const double a = std::sin(w0) * kInvSqrt2;
            const double invA0 = 1.0 / (1.0 + a);
            hb0_ = (1.0 + c) * 0.5 * invA0;
            hb1_ = -(1.0 + c) * invA0;
            hb2_ = (1.0 + c) * 0.5 * invA0;
            ha1_ = -2.0 * c * invA0;
            ha2_ = (1.0 - a) * invA0;
        }
        {
            const double w0 = kTwoPi * lpHz / sr_;
            const double c = std::cos(w0);
            const double a = std::sin(w0) * kInvSqrt2;
            const double invA0 = 1.0 / (1.0 + a);
            lb0_ = (1.0 - c) * 0.5 * invA0;
            lb1_ = (1.0 - c) * invA0;
            lb2_ = (1.0 - c) * 0.5 * invA0;
            la1_ = -2.0 * c * invA0;
            la2_ = (1.0 - a) * invA0;
        }
    }

    void reset() noexcept {
        hz1_ = hz2_ = lz1_ = lz2_ = 0.0;
    }

    float processSample(double x) noexcept {
        const double hp = hb0_ * x + hz1_;
        hz1_ = hb1_ * x - ha1_ * hp + hz2_;
        hz2_ = hb2_ * x - ha2_ * hp;
        const double lp = lb0_ * hp + lz1_;
        lz1_ = lb1_ * hp - la1_ * lp + lz2_;
        lz2_ = lb2_ * hp - la2_ * lp;
        return static_cast<float>(lp);
    }

private:
    double sr_ = 48000.0;
    double lastHp_ = -1.0;
    double lastLp_ = -1.0;
    double hb0_ = 1.0, hb1_ = 0.0, hb2_ = 0.0, ha1_ = 0.0, ha2_ = 0.0;
    double lb0_ = 1.0, lb1_ = 0.0, lb2_ = 0.0, la1_ = 0.0, la2_ = 0.0;
    double hz1_ = 0.0, hz2_ = 0.0, lz1_ = 0.0, lz2_ = 0.0;
};

// Allocation-free-in-process FFT-accelerated Streaming pYIN + McLeod NSDF pitch detector
class YinPitchDetector {
public:
    static constexpr int kDefaultWindow = 2048;

    void prepare(double sampleRate, int windowSize = kDefaultWindow) {
        sr_ = std::max(8000.0, sampleRate);
        int n = 512;
        while (n < windowSize) n <<= 1;
        winSize_ = n;
        halfWin_ = n >> 1;
        fft_.prepare(n);
        aRe_.assign(static_cast<size_t>(n), 0.0);
        aIm_.assign(static_cast<size_t>(n), 0.0);
        bRe_.assign(static_cast<size_t>(n), 0.0);
        bIm_.assign(static_cast<size_t>(n), 0.0);
        bpScratch_.assign(static_cast<size_t>(n), 0.0);
        prefSq_.assign(static_cast<size_t>(n + 1), 0.0);
        diff_.assign(static_cast<size_t>(halfWin_ + 2), 0.0);
        cmndf_.assign(static_cast<size_t>(halfWin_ + 2), 1.0);
        nsdf_.assign(static_cast<size_t>(halfWin_ + 2), 0.0);
        oneshotFilter_.prepare(sr_);
        reset();
    }

    void reset() noexcept {
        lastVoicedMidi_ = 0.0;
        lastRms_ = 0.0;
        unvoicedFrames_ = 999;
        octaveJumpStreak_ = 0;
        pendingOctaveMidi_ = 0.0;
        medianCount_ = 0;
        medianIdx_ = 0;
        oneshotFilter_.reset();
    }

    int windowSize() const noexcept { return winSize_; }

    // Stateless single-frame estimate (uses C1-continuous odd-mirror warmup band-pass filter)
    PitchEstimate estimate(const float* samples, int count, float minHz, float maxHz,
                           float threshold = 0.45f) noexcept {
        const float effThresh = std::clamp(threshold < 0.25f ? 0.45f : threshold, 0.25f, 0.55f);
        return estimateInternal(samples, nullptr, count, minHz, maxHz, effThresh, false);
    }

    // Streaming estimate with continuous pre-filtered buffer, causal Viterbi continuity & 5-frame MIDI median
    PitchEstimate estimateStreaming(const float* rawSamples, const float* bpSamples,
                                    int count, float minHz, float maxHz) noexcept {
        return estimateInternal(rawSamples, bpSamples, count, minHz, maxHz, 0.45f, true);
    }

    struct Candidate {
        double tauRef = 0.0;
        double midi = 0.0;
        double cmndf = 1.0;
        double score = -1.0e9;
    };

    struct FrameCandidates {
        float rms = 0.0f;
        std::vector<Candidate> candidates;
    };

    // Stateless multi-candidate extraction for offline Two-Pass Global Viterbi DP
    FrameCandidates extractCandidates(const float* rawSamples, const float* bpSamples,
                                      int count, float minHz, float maxHz,
                                      float candThreshold = 0.45f) noexcept {
        FrameCandidates res;
        if (rawSamples == nullptr || count < winSize_ || halfWin_ < 16) return res;
        std::array<Candidate, 12> cands{};
        int cCount = 0;
        double rawRms = 0.0;
        if (computeCandidates(rawSamples, bpSamples, minHz, maxHz, candThreshold, cands, cCount, rawRms)) {
            res.rms = static_cast<float>(rawRms);
            res.candidates.assign(cands.begin(), cands.begin() + cCount);
            std::sort(res.candidates.begin(), res.candidates.end(),
                      [](const Candidate& a, const Candidate& b) { return a.score > b.score; });
            if (res.candidates.size() > 10) res.candidates.resize(10);
        } else {
            res.rms = static_cast<float>(rawRms);
        }
        return res;
    }

private:

    static double medianSmall(const std::array<double, 5>& buf, int count) noexcept {
        const int n = std::clamp(count, 0, 5);
        if (n <= 0) return 0.0;
        if (n == 1) return buf[0];
        double tmp[5] = {buf[0], buf[1], buf[2], buf[3], buf[4]};
        for (int i = 1; i < n; ++i) {
            const double v = tmp[i];
            int j = i - 1;
            while (j >= 0 && tmp[j] > v) {
                tmp[j + 1] = tmp[j];
                --j;
            }
            tmp[j + 1] = v;
        }
        return tmp[n >> 1];
    }

    void recordUnvoiced() noexcept {
        ++unvoicedFrames_;
        if (unvoicedFrames_ > 6) {
            medianCount_ = 0;
            medianIdx_ = 0;
            octaveJumpStreak_ = 0;
        }
    }

    bool computeCandidates(const float* rawSamples, const float* bpSamples,
                           float minHz, float maxHz, float candThreshold,
                           std::array<Candidate, 12>& cands, int& cCount, double& rawRmsOut) noexcept {
        cCount = 0;
        const int n = winSize_;
        const int w = halfWin_;
        double rawSum = 0.0;
        double rawSumSq = 0.0;
        for (int i = 0; i < n; ++i) {
            const double s = static_cast<double>(rawSamples[i]);
            rawSum += s;
            rawSumSq += s * s;
        }
        const double rawMean = rawSum / static_cast<double>(n);
        const double rawEnergy = std::max(0.0, rawSumSq - rawSum * rawMean);
        const double rawRms = std::sqrt(rawEnergy / static_cast<double>(n));
        rawRmsOut = rawRms;
        if (rawRms < 0.001) return false;

        double bpEnergy = 0.0;
        double firstHalfEnergy = 0.0;
        if (bpSamples != nullptr) {
            for (int i = 0; i < n; ++i) {
                const double v = static_cast<double>(bpSamples[i]);
                bpScratch_[static_cast<size_t>(i)] = v;
                bpEnergy += v * v;
                if (i < w) firstHalfEnergy += v * v;
            }
        } else {
            oneshotFilter_.configure(minHz, maxHz);
            oneshotFilter_.reset();
            const int warmLen = std::min(256, n - 1);
            for (int i = warmLen; i >= 1; --i) {
                (void)oneshotFilter_.processSample(static_cast<double>(rawSamples[i]) - rawMean);
            }
            for (int i = 0; i < n; ++i) {
                const double v = static_cast<double>(
                    oneshotFilter_.processSample(static_cast<double>(rawSamples[i]) - rawMean));
                bpScratch_[static_cast<size_t>(i)] = v;
                bpEnergy += v * v;
                if (i < w) firstHalfEnergy += v * v;
            }
            // When the frame is already predominantly in-band, use DC-removed raw samples
            // directly to avoid any finite-window filter edge transient at arbitrary phase.
            if (bpEnergy >= rawEnergy * 0.65) {
                for (int i = 0; i < n; ++i) {
                    bpScratch_[static_cast<size_t>(i)] = static_cast<double>(rawSamples[i]) - rawMean;
                }
            }
        }
        const double secondHalfEnergy = bpEnergy - firstHalfEnergy;

        // Reject unvoiced fricatives/sibilants/rumble, fade-out edges, and hard-silence onset edges
        double firstQuarterEnergy = 0.0;
        const int qLen = w >> 1;
        for (int i = 0; i < qLen; ++i) {
            const double v = bpScratch_[static_cast<size_t>(i)];
            firstQuarterEnergy += v * v;
        }
        if (bpEnergy < rawEnergy * 0.10 || firstHalfEnergy < bpEnergy * 0.04 ||
            secondHalfEnergy < bpEnergy * 0.06 || firstQuarterEnergy < bpEnergy * 0.015) {
            return false;
        }

        const int tauMin = std::max(4, static_cast<int>(std::floor(sr_ / std::max(40.0f, maxHz))));
        const int tauMax = std::min(w - 2, static_cast<int>(std::ceil(sr_ / std::max(30.0f, minHz))));
        if (tauMin >= tauMax) return false;

        // Exact linear cross-correlation via Radix-2 FFT (zero circular wrap-around for tau in [0..W])
        prefSq_[0] = 0.0;
        for (int i = 0; i < w; ++i) {
            const double v = bpScratch_[static_cast<size_t>(i)];
            const size_t si = static_cast<size_t>(i);
            aRe_[si] = v; aIm_[si] = 0.0;
            bRe_[si] = v; bIm_[si] = 0.0;
            prefSq_[si + 1] = prefSq_[si] + v * v;
        }
        for (int i = w; i < n; ++i) {
            const double v = bpScratch_[static_cast<size_t>(i)];
            const size_t si = static_cast<size_t>(i);
            aRe_[si] = 0.0; aIm_[si] = 0.0;
            bRe_[si] = v;   bIm_[si] = 0.0;
            prefSq_[si + 1] = prefSq_[si] + v * v;
        }

        fft_.transform(aRe_.data(), aIm_.data(), false);
        fft_.transform(bRe_.data(), bIm_.data(), false);
        for (int k = 0; k < n; ++k) {
            const size_t sk = static_cast<size_t>(k);
            const double ar = aRe_[sk], ai = aIm_[sk];
            const double br = bRe_[sk], bi = bIm_[sk];
            aRe_[sk] = ar * br + ai * bi;
            aIm_[sk] = ar * bi - ai * br;
        }
        fft_.transform(aRe_.data(), aIm_.data(), true);

        const double e0 = prefSq_[static_cast<size_t>(w)];
        diff_[0] = 0.0;
        cmndf_[0] = 1.0;
        nsdf_[0] = 1.0;
        double runningSum = 0.0;
        for (int tau = 1; tau <= tauMax + 1; ++tau) {
            const size_t st = static_cast<size_t>(tau);
            const double eTau = prefSq_[st + static_cast<size_t>(w)] - prefSq_[st];
            const double ePair = e0 + eTau;
            const double d = std::max(0.0, ePair - 2.0 * aRe_[st]);
            diff_[st] = d;
            runningSum += d;
            cmndf_[st] = runningSum > 1.0e-18 ? (d * static_cast<double>(tau)) / runningSum : 1.0;
            nsdf_[st] = ePair > 1.0e-18 ? 1.0 - d / ePair : 0.0;
        }

        const double logTauMin = std::log2(static_cast<double>(tauMin));
        const double thresh = static_cast<double>(candThreshold);
        const int specHalf = n >> 1;
        const double binHz = sr_ / static_cast<double>(n);

        // Reuse the already-computed FFT spectrum (bRe_/bIm_) for SWIPE'-inspired harmonic vs inter-harmonic check
        auto localBinMag = [&](double binFloat) noexcept -> double {
            const int bc = static_cast<int>(std::lround(binFloat));
            if (bc <= 0 || bc >= specHalf) return 0.0;
            const int lo = std::max(1, bc - 1);
            const int hi = std::min(specHalf - 1, bc + 1);
            double peak = 0.0;
            for (int k = lo; k <= hi; ++k) {
                const size_t sk = static_cast<size_t>(k);
                const double m = std::sqrt(bRe_[sk] * bRe_[sk] + bIm_[sk] * bIm_[sk]);
                if (m > peak) peak = m;
            }
            return peak;
        };

        for (int tau = tauMin; tau <= tauMax; ++tau) {
            const size_t st = static_cast<size_t>(tau);
            const double c = cmndf_[st];
            if (c >= thresh || nsdf_[st] <= 0.36) continue;
            if (c <= cmndf_[st - 1] && c <= cmndf_[st + 1]) {
                // YIN Step 5: refine on raw diff[] and apply parabolic interpolation
                int tBest = tau;
                if (tau > 1 && diff_[static_cast<size_t>(tau - 1)] < diff_[static_cast<size_t>(tBest)]) tBest = tau - 1;
                if (tau < tauMax && diff_[static_cast<size_t>(tau + 1)] < diff_[static_cast<size_t>(tBest)]) tBest = tau + 1;

                double tauRef = static_cast<double>(tBest);
                if (tBest > 1 && tBest <= tauMax) {
                    const double s0 = diff_[static_cast<size_t>(tBest - 1)];
                    const double s1 = diff_[static_cast<size_t>(tBest)];
                    const double s2 = diff_[static_cast<size_t>(tBest + 1)];
                    const double denom = 2.0 * (s0 - 2.0 * s1 + s2);
                    if (std::fabs(denom) > 1.0e-18) {
                        tauRef += std::clamp((s0 - s2) / denom, -0.5, 0.5);
                    }
                }

                const double freq = sr_ / tauRef;
                if (freq < static_cast<double>(minHz) * 0.96 || freq > static_cast<double>(maxHz) * 1.04) continue;
                const double midi = 69.0 + 12.0 * std::log2(freq / 440.0);

                // pYIN Beta-distribution-inspired likelihood strongly prefers sharp valleys near 0.01..0.15
                const double betaBias = std::exp(-c * 2.8) * (1.0 - std::clamp(c / thresh, 0.0, 1.0) * 0.35);
                double emit = (1.0 - c) * 1.65 + betaBias * 0.95 + nsdf_[st] * 0.55 - 0.08 * (std::log2(tauRef) - logTauMin);

                // SWIPE'-inspired spectral harmonic vs inter-harmonic verification (zero extra FFT cost!)
                const double fBin = freq / binHz;
                if (fBin >= 4.0) {
                    double harmSum = 0.0;
                    double interSum = 0.0;
                    double oddSum = 0.0;
                    double evenSum = 0.0;
                    for (int h = 1; h <= 5; ++h) {
                        if (h * fBin >= specHalf - 2) break;
                        const double hm = localBinMag(h * fBin) / std::sqrt(static_cast<double>(h));
                        harmSum += hm;
                        if ((h & 1) == 1) oddSum += hm;
                        else evenSum += hm;
                        if (h <= 4 && (h + 0.5) * fBin < specHalf - 2) {
                            interSum += localBinMag((h + 0.5) * fBin) / std::sqrt(static_cast<double>(h) + 0.5);
                        }
                    }
                    if (harmSum > 1.0e-6) {
                        // High inter-harmonic energy means candidate is likely an octave-UP error (2*F0)
                        const double interRatio = std::clamp(interSum / harmSum, 0.0, 1.5);
                        if (interRatio > 0.14) {
                            emit -= (interRatio - 0.14) * 1.35;
                        }
                        // Strong even harmonics with absent odd harmonics means candidate is likely octave-DOWN (F0/2)
                        const double oddFrac = oddSum / harmSum;
                        if (evenSum > harmSum * 0.45 && oddFrac < 0.12) {
                            emit -= (0.12 - oddFrac) * 4.5;
                        }
                    }
                }

                if (cCount < 12) {
                    cands[static_cast<size_t>(cCount++)] = {tauRef, midi, c, emit};
                } else {
                    int worst = 0;
                    for (int j = 1; j < 12; ++j) {
                        if (cands[static_cast<size_t>(j)].score < cands[static_cast<size_t>(worst)].score) worst = j;
                    }
                    if (emit > cands[static_cast<size_t>(worst)].score) {
                        cands[static_cast<size_t>(worst)] = {tauRef, midi, c, emit};
                    }
                }
            }
        }

        if (cCount == 0) return false;

        // Strong sub-harmonic penalty when a clean shorter period (2x/3x higher freq) exists in CMNDF
        for (int i = 0; i < cCount; ++i) {
            auto& cand = cands[static_cast<size_t>(i)];
            for (int div = 2; div <= 3; ++div) {
                const int sub = static_cast<int>(std::lround(cand.tauRef / static_cast<double>(div)));
                if (sub >= tauMin && sub <= tauMax) {
                    double minSub = cmndf_[static_cast<size_t>(sub)];
                    if (sub - 1 >= tauMin) minSub = std::min(minSub, cmndf_[static_cast<size_t>(sub - 1)]);
                    if (sub + 1 <= tauMax) minSub = std::min(minSub, cmndf_[static_cast<size_t>(sub + 1)]);
                    if (minSub < 0.22 && minSub <= cand.cmndf + 0.06) {
                        cand.score -= 1.25;
                        break;
                    }
                }
            }
        }
        return true;
    }

    PitchEstimate estimateInternal(const float* rawSamples, const float* bpSamples,
                                   int count, float minHz, float maxHz,
                                   float candThreshold, bool streaming) noexcept {
        PitchEstimate out;
        if (rawSamples == nullptr || count < winSize_ || halfWin_ < 16) {
            if (streaming) recordUnvoiced();
            return out;
        }
        std::array<Candidate, 12> cands{};
        int cCount = 0;
        double rawRms = 0.0;
        if (!computeCandidates(rawSamples, bpSamples, minHz, maxHz, candThreshold, cands, cCount, rawRms)) {
            if (streaming) recordUnvoiced();
            return out;
        }

        const bool hasPrev = streaming && lastVoicedMidi_ > 0.0 && unvoicedFrames_ <= 6;
        const bool steadyAmp = hasPrev && rawRms > lastRms_ * 0.55 && rawRms < lastRms_ * 1.8;

        int bestIdx = 0;
        double bestScore = -1.0e12;
        int topEmitIdx = 0;
        for (int i = 0; i < cCount; ++i) {
            const auto& cand = cands[static_cast<size_t>(i)];
            if (cand.score > cands[static_cast<size_t>(topEmitIdx)].score) topEmitIdx = i;
            double s = cand.score;
            if (hasPrev) {
                const double delta = std::fabs(cand.midi - lastVoicedMidi_);
                s -= 0.055 * std::min(delta, 24.0);
                if ((std::fabs(delta - 12.0) < 1.8 || std::fabs(delta - 24.0) < 2.0) && steadyAmp) {
                    const bool samePending =
                        octaveJumpStreak_ >= 2 && std::fabs(cand.midi - pendingOctaveMidi_) < 1.8;
                    if (!samePending) s -= 0.95;
                }
            }
            if (s > bestScore) {
                bestScore = s;
                bestIdx = i;
            }
        }

        if (hasPrev) {
            const double emitDelta = std::fabs(cands[static_cast<size_t>(topEmitIdx)].midi - lastVoicedMidi_);
            if (std::fabs(emitDelta - 12.0) < 1.8 || std::fabs(emitDelta - 24.0) < 2.0) {
                if (std::fabs(cands[static_cast<size_t>(topEmitIdx)].midi - pendingOctaveMidi_) < 1.8) {
                    ++octaveJumpStreak_;
                } else {
                    pendingOctaveMidi_ = cands[static_cast<size_t>(topEmitIdx)].midi;
                    octaveJumpStreak_ = 1;
                }
            } else {
                octaveJumpStreak_ = 0;
            }
        }

        const auto& chosen = cands[static_cast<size_t>(bestIdx)];
        const double conf = std::clamp(1.0 - chosen.cmndf * 0.85, 0.0, 1.0);
        if (conf < (hasPrev ? 0.50 : 0.58)) {
            if (streaming) recordUnvoiced();
            out.confidence = static_cast<float>(conf);
            return out;
        }

        double outMidi = chosen.midi;
        if (streaming) {
            // Reset short 3-frame median on any real melodic step (>= 1.2 st) to eliminate lag
            if (lastVoicedMidi_ > 0.0 && std::fabs(outMidi - lastVoicedMidi_) > 1.2) {
                medianCount_ = 0;
                medianIdx_ = 0;
            }
            medianBuf_[static_cast<size_t>(medianIdx_)] = outMidi;
            medianIdx_ = (medianIdx_ + 1) % 3;
            if (medianCount_ < 3) ++medianCount_;
            outMidi = medianSmall(medianBuf_, medianCount_);
            lastVoicedMidi_ = outMidi;
            lastRms_ = rawRms;
            unvoicedFrames_ = 0;
        }

        out.voiced = true;
        out.freqHz = static_cast<float>(440.0 * std::pow(2.0, (outMidi - 69.0) / 12.0));
        out.confidence = static_cast<float>(conf);
        return out;
    }

    double sr_ = 48000.0;
    int winSize_ = kDefaultWindow;
    int halfWin_ = kDefaultWindow / 2;
    Radix2FFT fft_;
    std::vector<double> aRe_, aIm_, bRe_, bIm_;
    std::vector<double> bpScratch_, prefSq_;
    std::vector<double> diff_, cmndf_, nsdf_;
    BiquadBandPass oneshotFilter_;

    double lastVoicedMidi_ = 0.0;
    double lastRms_ = 0.0;
    int unvoicedFrames_ = 999;
    int octaveJumpStreak_ = 0;
    double pendingOctaveMidi_ = 0.0;
    std::array<double, 5> medianBuf_{};
    int medianCount_ = 0;
    int medianIdx_ = 0;
};

// High-shelf tilt filter for subtle formant-body compensation (exact unity at 0 st)
class FormantTiltFilter {
public:
    void prepare(double sampleRate) noexcept {
        sr_ = std::max(8000.0, sampleRate);
        lastShift_ = 999.0f;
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

        if (std::fabs(clamped) < 0.05f) {
            b0_ = 1.0f; b1_ = 0.0f; b2_ = 0.0f; a1_ = 0.0f; a2_ = 0.0f;
            return;
        }

        const double gainDb = static_cast<double>(clamped) * 0.55;
        const double A = std::pow(10.0, gainDb / 40.0);
        const double w0 = kTwoPi * std::min(0.4 * sr_, 1650.0) / sr_;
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

// Pitch-synchronous dual-tap PSOLA/WSOLA-hybrid multi-channel pitch shifter
class PitchSyncShifter {
public:
    void prepare(double sampleRate, int maxChannels) {
        sr_ = std::max(8000.0, sampleRate);
        bufSize_ = sr_ >= 88200.0 ? 16384 : 8192;
        mask_ = bufSize_ - 1;
        nominalDelay_ = static_cast<int>(std::lround(sr_ * 0.012));
        maxDelay_ = std::min(static_cast<double>(bufSize_ - 64), std::round(sr_ * 0.06));
        const int chCount = std::max(1, maxChannels);
        rings_.assign(static_cast<size_t>(chCount), std::vector<float>(static_cast<size_t>(bufSize_), 0.0f));
        monoRing_.assign(static_cast<size_t>(bufSize_), 0.0f);
        tilts_.resize(static_cast<size_t>(chCount));
        for (auto& t : tilts_) t.prepare(sr_);
        reset();
    }

    void reset() noexcept {
        for (auto& r : rings_) std::fill(r.begin(), r.end(), 0.0f);
        std::fill(monoRing_.begin(), monoRing_.end(), 0.0f);
        for (auto& t : tilts_) t.reset();
        writePos_ = 0;
        activeDelay_ = static_cast<double>(nominalDelay_);
        idleDelay_ = static_cast<double>(nominalDelay_);
        xfading_ = false;
        xfadePos_ = 0;
        xfadeLen_ = 128;
        silenceCount_ = 0;
    }

    int latencySamples() const noexcept { return nominalDelay_; }
    int numChannels() const noexcept { return static_cast<int>(rings_.size()); }

    void processFrame(float* const* channels, int numChannels, int sampleIndex,
                      float pitchRatio, float wetMix, float outGain,
                      float formantTiltSemitones, float periodSamples, bool voiced,
                      bool bypass, float& outPeak) noexcept {
        const int activeCh = std::min(numChannels, static_cast<int>(rings_.size()));
        const int wp = writePos_;

        float mono = 0.0f;
        for (int ch = 0; ch < activeCh; ++ch) {
            const float s = channels[ch][sampleIndex];
            rings_[static_cast<size_t>(ch)][static_cast<size_t>(wp)] = s;
            mono += s;
        }
        mono /= static_cast<float>(activeCh);
        monoRing_[static_cast<size_t>(wp)] = mono;

        if (std::fabs(mono) < 1.0e-4f) {
            ++silenceCount_;
            if (silenceCount_ == 64 && !xfading_) {
                activeDelay_ = static_cast<double>(nominalDelay_);
            }
        } else {
            silenceCount_ = 0;
        }

        const double ratio = std::clamp(static_cast<double>(pitchRatio), 0.5, 2.0);
        const double delayDelta = std::fabs(ratio - 1.0) < 0.0004 ? 0.0 : (1.0 - ratio);

        if (!xfading_ && delayDelta != 0.0) {
            const double t0Est = voiced && periodSamples > 20.0f ? static_cast<double>(periodSamples) : sr_ * 0.008;
            const double estXfade = std::round(std::clamp(0.8 * t0Est, 48.0, sr_ * 0.012));
            if (delayDelta < 0.0) {
                if (activeDelay_ <= kMinDelay + (ratio - 1.0) * estXfade + 16.0) {
                    startSplice(true, static_cast<double>(periodSamples), voiced);
                }
            } else {
                if (activeDelay_ >= maxDelay_ - (1.0 - ratio) * estXfade - 16.0) {
                    startSplice(false, static_cast<double>(periodSamples), voiced);
                }
            }
        }

        double wIdle = 0.0;
        double wActive = 1.0;
        const bool isXfading = xfading_;
        if (isXfading) {
            wIdle = 0.5 - 0.5 * std::cos(kPi * static_cast<double>(xfadePos_) / static_cast<double>(xfadeLen_));
            wActive = 1.0 - wIdle;
        }
        const double aDel = std::clamp(activeDelay_, 4.0, static_cast<double>(bufSize_ - 4));
        const double iDel = std::clamp(idleDelay_, 4.0, static_cast<double>(bufSize_ - 4));
        const int dryIdx = (wp - nominalDelay_) & mask_;

        if (!bypass) {
            for (int ch = 0; ch < activeCh; ++ch) {
                const auto& ring = rings_[static_cast<size_t>(ch)];
                float wet = isXfading
                    ? static_cast<float>(readHermite(ring, aDel) * wActive + readHermite(ring, iDel) * wIdle)
                    : readHermite(ring, aDel);
                auto& tilt = tilts_[static_cast<size_t>(ch)];
                tilt.update(formantTiltSemitones);
                if (std::fabs(formantTiltSemitones) > 0.05f) {
                    wet = tilt.process(wet);
                }
                const float dry = ring[static_cast<size_t>(dryIdx)];
                const float y = (dry * (1.0f - wetMix) + wet * wetMix) * outGain;
                channels[ch][sampleIndex] = y;
                outPeak = std::max(outPeak, std::fabs(y));
            }
        } else {
            for (int ch = 0; ch < activeCh; ++ch) {
                const float y = channels[ch][sampleIndex] * outGain;
                channels[ch][sampleIndex] = y;
                outPeak = std::max(outPeak, std::fabs(y));
            }
        }

        if (isXfading) {
            ++xfadePos_;
            if (xfadePos_ >= xfadeLen_) {
                activeDelay_ = idleDelay_;
                xfading_ = false;
            }
        }
        activeDelay_ += delayDelta;
        if (xfading_) idleDelay_ += delayDelta;
        writePos_ = (wp + 1) & mask_;
    }

private:
    static constexpr double kMinDelay = 8.0;

    float readHermite(const std::vector<float>& ring, double delaySamples) const noexcept {
        const double readPos = static_cast<double>(writePos_) - delaySamples;
        const int i1 = static_cast<int>(std::floor(readPos));
        const float frac = static_cast<float>(readPos - static_cast<double>(i1));
        const float y0 = ring[static_cast<size_t>((i1 - 1) & mask_)];
        const float y1 = ring[static_cast<size_t>(i1 & mask_)];
        const float y2 = ring[static_cast<size_t>((i1 + 1) & mask_)];
        const float y3 = ring[static_cast<size_t>((i1 + 2) & mask_)];
        const float c0 = y1;
        const float c1 = 0.5f * (y2 - y0);
        const float c2 = y0 - 2.5f * y1 + 2.0f * y2 - 0.5f * y3;
        const float c3 = 0.5f * (y3 - y0) + 1.5f * (y1 - y2);
        return ((c3 * frac + c2) * frac + c1) * frac + c0;
    }

    double refineDelayWsola(double refDelay, double candDelay, double period, bool voiced) const noexcept {
        if (!voiced || period < 20.0) return candDelay;
        const int searchR = std::min(12, static_cast<int>(std::floor(period * 0.15)));
        if (searchR < 1) return candDelay;

        const int probeStep = std::max(1, static_cast<int>(std::floor(period / 32.0)));
        const int refBase = writePos_ - static_cast<int>(std::lround(refDelay));
        const int candBase = writePos_ - static_cast<int>(std::lround(candDelay));
        const double low = kMinDelay + 4.0;
        const double high = maxDelay_ - 4.0;

        int bestOffset = 0;
        double bestCorr = -2.0;
        for (int d = -searchR; d <= searchR; ++d) {
            const double td = candDelay + static_cast<double>(d);
            if (td < low || td > high) continue;
            double num = 0.0, ea = 0.0, eb = 0.0;
            for (int k = 0; k < 16; ++k) {
                const int lag = k * probeStep;
                const double a = static_cast<double>(monoRing_[static_cast<size_t>((refBase - lag) & mask_)]);
                const double b = static_cast<double>(monoRing_[static_cast<size_t>((candBase - d - lag) & mask_)]);
                num += a * b;
                ea += a * a;
                eb += b * b;
            }
            const double corr = num / (std::sqrt(ea * eb) + 1.0e-12);
            if (corr > bestCorr) {
                bestCorr = corr;
                bestOffset = d;
            }
        }
        return candDelay + static_cast<double>(bestOffset);
    }

    void startSplice(bool shiftUp, double periodSamples, bool voiced) noexcept {
        const double minP = sr_ / 1200.0;
        const double maxP = sr_ / 55.0;
        const double t0 = voiced && periodSamples >= minP && periodSamples <= maxP ? periodSamples : sr_ * 0.008;
        const int xfLen = static_cast<int>(std::lround(std::clamp(0.8 * t0, 48.0, sr_ * 0.012)));
        const double minSpan = std::max(1.4 * static_cast<double>(xfLen), sr_ * 0.008);
        int k = std::max(1, static_cast<int>(std::ceil(minSpan / t0)));
        double jump = static_cast<double>(k) * t0;

        const double avail = shiftUp ? (maxDelay_ - 24.0 - activeDelay_) : (activeDelay_ - (kMinDelay + 24.0));
        if (jump > avail && avail > 32.0) {
            k = std::max(1, static_cast<int>(std::floor(avail / t0)));
            jump = std::min(avail, static_cast<double>(k) * t0);
        }
        const double rawCand = std::clamp(
            shiftUp ? (activeDelay_ + jump) : (activeDelay_ - jump),
            kMinDelay + 8.0, maxDelay_ - 8.0);
        idleDelay_ = refineDelayWsola(activeDelay_, rawCand, t0, voiced);
        xfadeLen_ = xfLen;
        xfadePos_ = 0;
        xfading_ = true;
    }

    double sr_ = 48000.0;
    int bufSize_ = 8192;
    int mask_ = 8191;
    int nominalDelay_ = 576;
    double maxDelay_ = 2880.0;
    std::vector<std::vector<float>> rings_;
    std::vector<float> monoRing_;
    std::vector<FormantTiltFilter> tilts_;
    int writePos_ = 0;
    double activeDelay_ = 576.0;
    double idleDelay_ = 576.0;
    bool xfading_ = false;
    int xfadePos_ = 0;
    int xfadeLen_ = 128;
    int silenceCount_ = 0;
};

// Diatonic harmony note calculator (e.g. +2 = upper 3rd, -2 = lower 3rd, +4 = 5th, +7 = octave)
inline int computeDiatonicHarmonyMidi(int leadMidi, uint16_t noteMask, int degreeOffset) noexcept {
    const uint16_t mask = noteMask & 0x0FFFu;
    if (degreeOffset == 0) return leadMidi;
    if (degreeOffset == 7) return leadMidi + 12;
    if (degreeOffset == -7) return leadMidi - 12;
    if (mask == 0 || mask == 0x0FFFu) {
        if (degreeOffset == 2) return leadMidi + 4;
        if (degreeOffset == -2) return leadMidi - 3;
        if (degreeOffset == 4) return leadMidi + 7;
        if (degreeOffset == -4) return leadMidi - 5;
        return leadMidi + degreeOffset;
    }
    const int dir = degreeOffset > 0 ? 1 : -1;
    int steps = std::abs(degreeOffset);
    int cur = leadMidi;
    int guard = 0;
    while (steps > 0 && guard < 36) {
        cur += dir;
        ++guard;
        const int pc = wrapPitchClass(cur);
        if ((mask & static_cast<uint16_t>(1u << pc)) != 0u) --steps;
    }
    return cur;
}

// Melodyne 5-inspired sibilant, breath & unvoiced consonant separator (HF ratio + ZCR + low-mid voicing body)
class SibilanceDetector {
public:
    void prepare(double sampleRate) noexcept {
        sr_ = std::max(8000.0, sampleRate);
        // High-pass ~2800 Hz for sibilance/fricative energy
        {
            const double fc = std::clamp(2800.0, 1200.0, sr_ * 0.35);
            const double w0 = kTwoPi * fc / sr_;
            const double cosW0 = std::cos(w0);
            const double alpha = std::sin(w0) * 0.7071067811865475;
            const double invA0 = 1.0 / (1.0 + alpha);
            b0_ = ((1.0 + cosW0) * 0.5) * invA0;
            b1_ = -(1.0 + cosW0) * invA0;
            b2_ = ((1.0 + cosW0) * 0.5) * invA0;
            a1_ = (-2.0 * cosW0) * invA0;
            a2_ = (1.0 - alpha) * invA0;
        }
        // Low-pass ~1100 Hz for harmonic vocal body (prevents bright sung vowels from triggering false bypass)
        {
            const double fc = std::clamp(1100.0, 400.0, sr_ * 0.25);
            const double w0 = kTwoPi * fc / sr_;
            const double cosW0 = std::cos(w0);
            const double alpha = std::sin(w0) * 0.7071067811865475;
            const double invA0 = 1.0 / (1.0 + alpha);
            lb0_ = ((1.0 - cosW0) * 0.5) * invA0;
            lb1_ = (1.0 - cosW0) * invA0;
            lb2_ = ((1.0 - cosW0) * 0.5) * invA0;
            la1_ = (-2.0 * cosW0) * invA0;
            la2_ = (1.0 - alpha) * invA0;
        }
        envAlpha_ = 1.0 - std::exp(-1.0 / (sr_ * 0.004));
        attackAlpha_ = 1.0 - std::exp(-1.0 / (sr_ * 0.0022));
        releaseAlpha_ = 1.0 - std::exp(-1.0 / (sr_ * 0.016));
        reset();
    }

    void reset() noexcept {
        z1_ = 0.0; z2_ = 0.0;
        lz1_ = 0.0; lz2_ = 0.0;
        prevX_ = 0.0;
        hfEnv_ = 0.0; lowEnv_ = 0.0; totEnv_ = 0.0; zcrEnv_ = 0.0;
        bypassGain_ = 0.0;
    }

    float processSample(float mono, bool voiced, float guardStrength) noexcept {
        const double x = static_cast<double>(mono);
        const double hp = b0_ * x + z1_;
        z1_ = b1_ * x - a1_ * hp + z2_;
        z2_ = b2_ * x - a2_ * hp;

        const double lp = lb0_ * x + lz1_;
        lz1_ = lb1_ * x - la1_ * lp + lz2_;
        lz2_ = lb2_ * x - la2_ * lp;

        const double zc = ((x >= 0.0) != (prevX_ >= 0.0) && std::fabs(x - prevX_) > 1.0e-4) ? 1.0 : 0.0;
        prevX_ = x;

        hfEnv_ += (hp * hp - hfEnv_) * envAlpha_;
        lowEnv_ += (lp * lp - lowEnv_) * envAlpha_;
        totEnv_ += (x * x - totEnv_) * envAlpha_;
        zcrEnv_ += (zc - zcrEnv_) * envAlpha_;

        const double safeTot = totEnv_ + 1.0e-9;
        const double hfRatio = hfEnv_ / safeTot;
        const double lowRatio = lowEnv_ / safeTot;
        const double hfScore = std::clamp((hfRatio - 0.28) / 0.22, 0.0, 1.0);
        // Protect bright belting vowels that carry strong harmonic low-mid body & low zero-crossing rate
        const double zcrConfirm = std::clamp((zcrEnv_ - 0.09) / 0.12, 0.0, 1.0);
        const double weakBody = std::clamp((0.36 - lowRatio) / 0.24, 0.0, 1.0);
        const double sibConfirm = voiced ? std::max(zcrConfirm, weakBody) : 1.0;
        const double sib = hfScore * (0.25 + 0.75 * sibConfirm);

        const double unv = (!voiced && totEnv_ > 1.0e-6) ? 0.85 : 0.0;
        const double target = std::max(sib, unv) * std::clamp(static_cast<double>(guardStrength), 0.0, 1.0);
        const double c = target > bypassGain_ ? attackAlpha_ : releaseAlpha_;
        bypassGain_ += (target - bypassGain_) * c;
        return static_cast<float>(bypassGain_);
    }

private:
    double sr_ = 48000.0;
    double b0_ = 1.0, b1_ = 0.0, b2_ = 0.0, a1_ = 0.0, a2_ = 0.0;
    double lb0_ = 1.0, lb1_ = 0.0, lb2_ = 0.0, la1_ = 0.0, la2_ = 0.0;
    double z1_ = 0.0, z2_ = 0.0, lz1_ = 0.0, lz2_ = 0.0;
    double prevX_ = 0.0;
    double hfEnv_ = 0.0, lowEnv_ = 0.0, totEnv_ = 0.0, zcrEnv_ = 0.0, bypassGain_ = 0.0;
    double envAlpha_ = 0.01, attackAlpha_ = 0.01, releaseAlpha_ = 0.002;
};

// Unconditionally stable Real-Time Cepstral Spectral Envelope Formant Filter (65-tap min-phase FIR)
class CepstralFormantFilter {
public:
    static constexpr int kFirLen = 65;
    static constexpr int kMorphLen = 128;

    void prepare(double sampleRate, int maxChannels) {
        sr_ = std::max(8000.0, sampleRate);
        fftSize_ = sr_ >= 88200.0 ? 2048 : 1024;
        fft_.prepare(fftSize_);
        win_.assign(static_cast<size_t>(fftSize_), 0.0);
        for (int i = 0; i < fftSize_; ++i) {
            win_[static_cast<size_t>(i)] = 0.5 - 0.5 * std::cos(kTwoPi * i / (fftSize_ - 1));
        }
        re_.assign(static_cast<size_t>(fftSize_), 0.0);
        im_.assign(static_cast<size_t>(fftSize_), 0.0);
        envLog_.assign(static_cast<size_t>(fftSize_), 0.0);
        gainLog_.assign(static_cast<size_t>(fftSize_), 0.0);
        hist_.assign(static_cast<size_t>(std::max(1, maxChannels)), std::vector<float>(kFirLen, 0.0f));
        reset();
    }

    void reset() noexcept {
        for (auto& ch : hist_) std::fill(ch.begin(), ch.end(), 0.0f);
        histPos_ = 0;
        hCurr_.fill(0.0f); hPrev_.fill(0.0f); hTarget_.fill(0.0f);
        hCurr_[0] = 1.0f; hPrev_[0] = 1.0f; hTarget_[0] = 1.0f;
        morphPos_ = kMorphLen;
        isIdentity_ = true;
    }

    void updateEnvelope(const float* frame, int frameLen, float f0Hz,
                        float pitchRatio, bool formantPreserve,
                        float formantShiftSemis, bool voiced) noexcept {
        const float shiftSemis = std::fabs(std::log2(std::max(0.25f, pitchRatio))) * 12.0f;
        const bool effPreserve = formantPreserve && voiced && shiftSemis >= 0.12f;
        const bool effShift = std::fabs(formantShiftSemis) >= 0.08f;
        if (!effPreserve && !effShift) {
            if (!isIdentity_) {
                hPrev_ = hCurr_;
                hTarget_.fill(0.0f);
                hTarget_[0] = 1.0f;
                morphPos_ = 0;
                isIdentity_ = true;
            }
            return;
        }

        const int n = fftSize_;
        const int start = std::max(0, frameLen - n);
        double energy = 0.0;
        for (int i = 0; i < n; ++i) {
            const double s = (start + i < frameLen) ? static_cast<double>(frame[start + i]) : 0.0;
            const double w = s * win_[static_cast<size_t>(i)];
            re_[static_cast<size_t>(i)] = w;
            im_[static_cast<size_t>(i)] = 0.0;
            energy += w * w;
        }
        if (energy < 1e-6) {
            if (!isIdentity_) {
                hPrev_ = hCurr_;
                hTarget_.fill(0.0f);
                hTarget_[0] = 1.0f;
                morphPos_ = 0;
                isIdentity_ = true;
            }
            return;
        }

        fft_.transform(re_.data(), im_.data(), false);
        const double eps = 1e-7 * (energy / n + 1.0);
        for (int k = 0; k < n; ++k) {
            const double r = re_[static_cast<size_t>(k)];
            const double imv = im_[static_cast<size_t>(k)];
            re_[static_cast<size_t>(k)] = 0.5 * std::log(r * r + imv * imv + eps);
            im_[static_cast<size_t>(k)] = 0.0;
        }
        fft_.transform(re_.data(), im_.data(), true);

        const double safeF0 = (voiced && f0Hz > 60.0f) ? std::clamp(static_cast<double>(f0Hz), 65.0, 900.0) : 160.0;
        const int quefCut = static_cast<int>(std::lround(std::clamp(sr_ / (safeF0 * 1.15), 14.0, n * 0.2)));
        const int taper = std::max(4, static_cast<int>(std::lround(quefCut * 0.25)));
        for (int q = 0; q < n; ++q) {
            const int dist = (q <= n / 2) ? q : (n - q);
            if (dist > quefCut) re_[static_cast<size_t>(q)] = 0.0;
            else if (dist > quefCut - taper) {
                const double t = static_cast<double>(dist - (quefCut - taper)) / static_cast<double>(taper);
                re_[static_cast<size_t>(q)] *= 0.5 + 0.5 * std::cos(3.14159265358979323846 * t);
            }
            im_[static_cast<size_t>(q)] = 0.0;
        }
        fft_.transform(re_.data(), im_.data(), false);
        for (int k = 0; k < n; ++k) envLog_[static_cast<size_t>(k)] = re_[static_cast<size_t>(k)];

        const double curRatio = effPreserve ? std::clamp(static_cast<double>(pitchRatio), 0.5, 2.0) : 1.0;
        const double fShift = std::pow(2.0, std::clamp(static_cast<double>(formantShiftSemis), -12.0, 12.0) / 12.0);
        const int halfN = n / 2;
        const double binHz = sr_ / static_cast<double>(n);
        constexpr double kMaxNp = 1.95;

        auto sampleEnv = [&](double binFloat) noexcept -> double {
            const double b = std::clamp(binFloat, 0.0, static_cast<double>(halfN - 1));
            const int i0 = static_cast<int>(std::floor(b));
            const double frac = b - i0;
            return envLog_[static_cast<size_t>(i0)] * (1.0 - frac) + envLog_[static_cast<size_t>(i0 + 1)] * frac;
        };

        for (int k = 0; k <= halfN; ++k) {
            const double freq = k * binHz;
            double g = sampleEnv(k / fShift) - sampleEnv(k / curRatio);
            if (freq < 140.0) g *= std::clamp((freq - 60.0) / 80.0, 0.0, 1.0);
            if (freq > 5200.0) g *= std::clamp((8200.0 - freq) / 3000.0, 0.0, 1.0);
            g = std::clamp(g, -kMaxNp, kMaxNp);
            gainLog_[static_cast<size_t>(k)] = g;
            if (k > 0 && k < halfN) gainLog_[static_cast<size_t>(n - k)] = g;
        }

        for (int k = 0; k < n; ++k) {
            re_[static_cast<size_t>(k)] = gainLog_[static_cast<size_t>(k)];
            im_[static_cast<size_t>(k)] = 0.0;
        }
        fft_.transform(re_.data(), im_.data(), true);
        for (int q = 1; q < halfN; ++q) { re_[static_cast<size_t>(q)] *= 2.0; im_[static_cast<size_t>(q)] = 0.0; }
        im_[0] = 0.0; im_[static_cast<size_t>(halfN)] = 0.0;
        for (int q = halfN + 1; q < n; ++q) { re_[static_cast<size_t>(q)] = 0.0; im_[static_cast<size_t>(q)] = 0.0; }
        fft_.transform(re_.data(), im_.data(), false);
        for (int k = 0; k < n; ++k) {
            const double mag = std::exp(std::clamp(re_[static_cast<size_t>(k)], -kMaxNp, kMaxNp));
            const double ph = im_[static_cast<size_t>(k)];
            re_[static_cast<size_t>(k)] = mag * std::cos(ph);
            im_[static_cast<size_t>(k)] = mag * std::sin(ph);
        }
        fft_.transform(re_.data(), im_.data(), true);

        hPrev_ = hCurr_;
        for (int i = 0; i < kFirLen; ++i) {
            double tap = re_[static_cast<size_t>(i)];
            if (i >= kFirLen - 16) {
                const double t = static_cast<double>(i - (kFirLen - 16)) / 15.0;
                tap *= 0.5 + 0.5 * std::cos(3.14159265358979323846 * t);
            }
            hTarget_[static_cast<size_t>(i)] = static_cast<float>(tap);
        }
        morphPos_ = 0;
        isIdentity_ = false;
    }

    void processFrame(float* const* channels, int numCh, int sampleIdx) noexcept {
        const int activeCh = std::min(numCh, static_cast<int>(hist_.size()));
        const int p = histPos_;
        for (int ch = 0; ch < activeCh; ++ch) {
            hist_[static_cast<size_t>(ch)][static_cast<size_t>(p)] = channels[ch][sampleIdx];
        }
        if (isIdentity_ && morphPos_ >= kMorphLen) {
            histPos_ = (p + 1 >= kFirLen) ? 0 : (p + 1);
            return;
        }
        if (morphPos_ < kMorphLen) {
            const float a = static_cast<float>(morphPos_) / static_cast<float>(kMorphLen);
            const float ia = 1.0f - a;
            for (int i = 0; i < kFirLen; ++i) {
                hCurr_[static_cast<size_t>(i)] =
                    hPrev_[static_cast<size_t>(i)] * ia + hTarget_[static_cast<size_t>(i)] * a;
            }
            ++morphPos_;
        } else if (morphPos_ == kMorphLen) {
            hCurr_ = hTarget_;
            ++morphPos_;
        }
        for (int ch = 0; ch < activeCh; ++ch) {
            const auto& ring = hist_[static_cast<size_t>(ch)];
            float acc = 0.0f;
            int idx = p;
            for (int i = 0; i < kFirLen; ++i) {
                acc += ring[static_cast<size_t>(idx)] * hCurr_[static_cast<size_t>(i)];
                if (--idx < 0) idx = kFirLen - 1;
            }
            channels[ch][sampleIdx] = acc;
        }
        histPos_ = (p + 1 >= kFirLen) ? 0 : (p + 1);
    }

private:
    double sr_ = 48000.0;
    int fftSize_ = 1024;
    Radix2FFT fft_;
    std::vector<double> win_, re_, im_, envLog_, gainLog_;
    std::array<float, kFirLen> hCurr_{}, hPrev_{}, hTarget_{};
    std::vector<std::vector<float>> hist_;
    int histPos_ = 0;
    int morphPos_ = kMorphLen;
    bool isIdentity_ = true;
};

// Full stereo/multi-channel real-time vocal pitch correction engine
class VocalTunerEngine {
public:
    void prepare(double sampleRate, int maxChannels) {
        sr_ = std::max(8000.0, sampleRate);
        const int winSize = sr_ >= 88200.0 ? 4096 : 2048;
        const int fastWinSize = sr_ >= 88200.0 ? 2048 : 1024;
        winMask_ = winSize - 1;
        hopSize_ = sr_ >= 88200.0 ? 512 : 256;
        bandPass_.prepare(sr_);
        detector_.prepare(sr_, winSize);
        fastDetector_.prepare(sr_, fastWinSize);
        sibilance_.prepare(sr_);
        formantFilter_.prepare(sr_, std::max(1, maxChannels));
        rawRing_.assign(static_cast<size_t>(winSize), 0.0f);
        bpRing_.assign(static_cast<size_t>(winSize), 0.0f);
        rawScratch_.assign(static_cast<size_t>(winSize), 0.0f);
        bpScratch_.assign(static_cast<size_t>(winSize), 0.0f);
        dryDelayBuf_.assign(static_cast<size_t>(std::max(1, maxChannels)), std::vector<float>(4096, 0.0f));
        shifter_.prepare(sr_, std::max(1, maxChannels));
        harmonyShifter1_.prepare(sr_, std::max(1, maxChannels));
        harmonyShifter2_.prepare(sr_, std::max(1, maxChannels));
        harmScratch1_.assign(static_cast<size_t>(std::max(1, maxChannels)), std::vector<float>(1, 0.0f));
        harmScratch2_.assign(static_cast<size_t>(std::max(1, maxChannels)), std::vector<float>(1, 0.0f));
        reset();
    }

    void setMidiTargetNote(int midiNote) noexcept {
        midiTargetNote_.store(midiNote, std::memory_order_relaxed);
    }

    void reset() noexcept {
        std::fill(rawRing_.begin(), rawRing_.end(), 0.0f);
        std::fill(bpRing_.begin(), bpRing_.end(), 0.0f);
        for (auto& ch : dryDelayBuf_) std::fill(ch.begin(), ch.end(), 0.0f);
        dryWrite_ = 0;
        bandPass_.reset();
        detector_.reset();
        fastDetector_.reset();
        sibilance_.reset();
        formantFilter_.reset();
        shifter_.reset();
        harmonyShifter1_.reset();
        harmonyShifter2_.reset();
        ringWrite_ = 0;
        samplesSinceAnalysis_ = 0;
        samplesSinceFormant_ = 0;
        smoothedRatio_ = 1.0f;
        targetRatio_ = 1.0f;
        harmonyRatio1_ = 1.0f;
        harmonyRatio2_ = 1.0f;
        smoothedHarmRatio1_ = 1.0f;
        smoothedHarmRatio2_ = 1.0f;
        currentShiftSemis_ = 0.0f;
        slowMidi_ = 0.0f;
        lockedTargetMidi_ = -1;
        candidateMidi_ = -1;
        candidateStreak_ = 0;
        candidateHoldSec_ = 0.0f;
        transitionTimerSec_ = 0.0f;
        hangoverSec_ = 0.0f;
        noteHoldSec_ = 0.0f;
        vibratoPhase_ = 0.0;
        lastShiftSemitones_ = 0.0f;
        lastVoicedFreq_ = 0.0f;
        lastVoicedMidi_ = 0.0f;
        activeVoiced_ = false;
        activePeriod_ = static_cast<float>(sr_ / 220.0);
    }

    int latencySamples() const noexcept {
        return shifter_.latencySamples();
    }

    void processBlock(float* const* channels, int numChannels, int numSamples,
                      const TunerParamsSnapshot& params, AtomicTelemetry* telemetry = nullptr,
                      float externalExtraSemitones = 0.0f) noexcept {
        if (numChannels <= 0 || numSamples <= 0 || channels == nullptr) return;
        const int activeCh = std::min(numChannels, shifter_.numChannels());
        const int winSize = detector_.windowSize();
        const int lat = shifter_.latencySamples();
        const float gateLin = dbToGain(params.inputGateDb);
        const float wetMix = std::clamp(params.dryWetMix * 0.01f, 0.0f, 1.0f);
        const float outGain = dbToGain(params.outputGainDb);
        const float guardAmt = params.bypass ? 0.0f : std::clamp(params.sibilantGuardPercent * 0.01f, 0.0f, 1.0f);
        const float harmMix = (!params.bypass && params.harmonyEnabled)
            ? std::clamp(params.harmonyMixPercent * 0.01f, 0.0f, 1.0f)
            : 0.0f;
        const float ratioCoeff = 1.0f - std::exp(-1.0f / static_cast<float>(sr_ * 0.0015));

        float minHz = 92.0f, maxHz = 740.0f;
        getRangeBoundsHz(static_cast<VocalRange>(params.inputType), minHz, maxHz);
        bandPass_.configure(minHz, maxHz);

        float inPeak = 0.0f;
        float outPeak = 0.0f;

        const int activeHop = params.qualityModeHq
            ? std::max(64, hopSize_ >> 2)
            : std::max(64, hopSize_ >> 1);
        const int rmsWin = std::min(winSize, std::max(256, winSize >> 2));
        for (int i = 0; i < numSamples; ++i) {
            float mono = 0.0f;
            for (int ch = 0; ch < activeCh; ++ch) {
                const float s = channels[ch][i];
                mono += s;
                dryDelayBuf_[static_cast<size_t>(ch)][static_cast<size_t>(dryWrite_)] = s;
                if (harmMix > 0.001f) {
                    harmScratch1_[static_cast<size_t>(ch)][0] = s;
                    harmScratch2_[static_cast<size_t>(ch)][0] = s;
                }
                inPeak = std::max(inPeak, std::fabs(s));
            }
            mono /= static_cast<float>(activeCh);

            rawRing_[static_cast<size_t>(ringWrite_)] = mono;
            bpRing_[static_cast<size_t>(ringWrite_)] = bandPass_.processSample(static_cast<double>(mono));
            ringWrite_ = (ringWrite_ + 1) & winMask_;
            ++samplesSinceAnalysis_;
            ++samplesSinceFormant_;

            if (samplesSinceAnalysis_ >= activeHop) {
                samplesSinceAnalysis_ = 0;
                double recentSumSq = 0.0;
                const int rmsStart = winSize - rmsWin;
                for (int k = 0; k < winSize; ++k) {
                    const size_t idx = static_cast<size_t>((ringWrite_ + k) & winMask_);
                    const float rv = rawRing_[idx];
                    rawScratch_[static_cast<size_t>(k)] = rv;
                    bpScratch_[static_cast<size_t>(k)] = bpRing_[idx];
                    if (k >= rmsStart) {
                        recentSumSq += static_cast<double>(rv) * static_cast<double>(rv);
                    }
                }
                const float rms = static_cast<float>(std::sqrt(recentSumSq / static_cast<double>(rmsWin)));
                const float hopSec = static_cast<float>(activeHop / sr_);
                updatePitchTarget(rms >= gateLin, minHz, maxHz, params, hopSec, externalExtraSemitones, telemetry);
                if (!params.bypass && samplesSinceFormant_ >= hopSize_) {
                    samplesSinceFormant_ = 0;
                    formantFilter_.updateEnvelope(
                        rawScratch_.data(), winSize, lastVoicedFreq_,
                        targetRatio_, params.formantPreserve, params.formantShiftSemitones, activeVoiced_);
                }
            }

            float synthVibSemitones = 0.0f;
            const float effectiveVibCtrl = (params.correctionEnabled && params.vibratoEnabled)
                ? params.vibratoControlPercent
                : 0.0f;
            if (activeVoiced_ && effectiveVibCtrl > 0.5f) {
                const float onsetMs = std::max(0.0f, params.vibratoOnsetMs);
                const float onsetRamp = onsetMs <= 1.0f
                    ? std::clamp(noteHoldSec_ / 0.04f, 0.0f, 1.0f)
                    : std::clamp((noteHoldSec_ * 1000.0f - onsetMs) / 220.0f, 0.0f, 1.0f);
                const float depthSemis = (std::min(100.0f, effectiveVibCtrl) * 0.01f) * 0.45f * onsetRamp;
                vibratoPhase_ += kTwoPi * std::clamp(static_cast<double>(params.vibratoRateHz), 3.0, 9.0) / sr_;
                if (vibratoPhase_ >= kTwoPi) vibratoPhase_ -= kTwoPi;
                synthVibSemitones = static_cast<float>(std::sin(vibratoPhase_)) * depthSemis;
            }

            smoothedRatio_ += ratioCoeff * (targetRatio_ - smoothedRatio_);
            const float finalRatio = std::clamp(
                smoothedRatio_ * std::pow(2.0f, synthVibSemitones / 12.0f), 0.5f, 2.0f);

            // Pitch shift lead (exact unity when finalRatio == 1.0; true formant filtering handled by CepstralFormantFilter)
            shifter_.processFrame(
                channels, activeCh, i, finalRatio, wetMix, 1.0f,
                0.0f, activePeriod_, activeVoiced_, params.bypass, outPeak);

            if (!params.bypass) {
                formantFilter_.processFrame(channels, activeCh, i);
            }

            // Phase-aligned sibilant / breath / unvoiced dry bypass
            const float sibBypass = sibilance_.processSample(mono, activeVoiced_, guardAmt);
            const int dryIdx = (dryWrite_ - lat) & 4095;
            if (sibBypass > 0.002f && !params.bypass) {
                for (int ch = 0; ch < activeCh; ++ch) {
                    const float dryS = dryDelayBuf_[static_cast<size_t>(ch)][static_cast<size_t>(dryIdx)];
                    channels[ch][i] = channels[ch][i] * (1.0f - sibBypass) + dryS * sibBypass;
                }
            }

            // Optional 2-voice diatonic Harmony Engine
            if (harmMix > 0.001f && activeVoiced_) {
                const int harmCh = std::min(activeCh, 2);
                smoothedHarmRatio1_ += ratioCoeff * (harmonyRatio1_ - smoothedHarmRatio1_);
                smoothedHarmRatio2_ += ratioCoeff * (harmonyRatio2_ - smoothedHarmRatio2_);
                float* ptrs1[2] = {harmScratch1_[0].data(), harmCh > 1 ? harmScratch1_[1].data() : harmScratch1_[0].data()};
                float* ptrs2[2] = {harmScratch2_[0].data(), harmCh > 1 ? harmScratch2_[1].data() : harmScratch2_[0].data()};
                float dummyPeak = 0.0f;
                harmonyShifter1_.processFrame(ptrs1, harmCh, 0, smoothedHarmRatio1_, 1.0f, 0.55f, 0.0f, activePeriod_, true, false, dummyPeak);
                harmonyShifter2_.processFrame(ptrs2, harmCh, 0, smoothedHarmRatio2_, 1.0f, 0.55f, 0.0f, activePeriod_, true, false, dummyPeak);
                const float vMask = (1.0f - sibBypass * 0.8f) * harmMix * 0.707f;
                for (int ch = 0; ch < harmCh; ++ch) {
                    const float h1 = harmScratch1_[static_cast<size_t>(ch)][0];
                    const float h2 = harmScratch2_[static_cast<size_t>(ch)][0];
                    channels[ch][i] += (ch == 0 ? h1 * 0.9f + h2 * 0.35f : h2 * 0.9f + h1 * 0.35f) * vMask;
                }
            }

            // Final output gain + peak meter
            for (int ch = 0; ch < activeCh; ++ch) {
                channels[ch][i] *= outGain;
                outPeak = std::max(outPeak, std::fabs(channels[ch][i]));
            }
            dryWrite_ = (dryWrite_ + 1) & 4095;
        }

        if (telemetry != nullptr) {
            telemetry->inputLevelDb.store(std::max(-60.0f, gainToDb(inPeak)), std::memory_order_relaxed);
            telemetry->outputLevelDb.store(std::max(-60.0f, gainToDb(outPeak)), std::memory_order_relaxed);
        }
    }

private:
    void updatePitchTarget(bool aboveGate, float minHz, float maxHz,
                           const TunerParamsSnapshot& params, float hopSec,
                           float extraSemitones, AtomicTelemetry* telemetry) noexcept {
        PitchEstimate est;
        if (aboveGate) {
            const int winSize = detector_.windowSize();
            const int fastWin = fastDetector_.windowSize();
            const bool useFastFirst = (params.inputType != static_cast<int>(VocalRange::LowMale)) && (winSize > fastWin);
            if (useFastFirst) {
                const int off = winSize - fastWin;
                const float fastMinHz = std::max(minHz, static_cast<float>(sr_ / static_cast<double>(std::max(16, (fastWin >> 1) - 2))));
                est = fastDetector_.estimateStreaming(
                    rawScratch_.data() + off, bpScratch_.data() + off, fastWin, fastMinHz, maxHz);
                // Fall back to full window with FULL maxHz (so sub-harmonics are rejected) only for true low notes below fastMinHz
                if (!est.voiced && params.inputType == static_cast<int>(VocalRange::AltoTenor)) {
                    const PitchEstimate lowEst = detector_.estimateStreaming(
                        rawScratch_.data(), bpScratch_.data(), winSize, minHz, maxHz);
                    if (lowEst.voiced && lowEst.freqHz <= fastMinHz * 1.15f) {
                        est = lowEst;
                    }
                }
            } else {
                est = detector_.estimateStreaming(
                    rawScratch_.data(), bpScratch_.data(), winSize, minHz, maxHz);
            }
        }

        if (!aboveGate || !est.voiced) {
            if (aboveGate && lockedTargetMidi_ >= 0 && hangoverSec_ < 0.032f) {
                hangoverSec_ += hopSec;
                activeVoiced_ = true;
                const float totalShift = std::clamp(
                    currentShiftSemis_ + params.transposeSemitones + extraSemitones, -12.0f, 12.0f);
                lastShiftSemitones_ = totalShift;
                targetRatio_ = std::pow(2.0f, totalShift / 12.0f);
                return;
            }

            lockedTargetMidi_ = -1;
            candidateMidi_ = -1;
            candidateStreak_ = 0;
            candidateHoldSec_ = 0.0f;
            transitionTimerSec_ = 0.0f;
            hangoverSec_ = 0.0f;
            noteHoldSec_ = 0.0f;
            slowMidi_ = 0.0f;
            activeVoiced_ = false;
            currentShiftSemis_ *= std::exp(-hopSec / 0.018f);
            lastShiftSemitones_ = currentShiftSemis_;
            targetRatio_ = std::pow(2.0f, std::clamp(currentShiftSemis_, -12.0f, 12.0f) / 12.0f);
            if (telemetry != nullptr) {
                telemetry->signalDetected.store(false, std::memory_order_relaxed);
                telemetry->confidence.store(0.0f, std::memory_order_relaxed);
            }
            return;
        }

        hangoverSec_ = 0.0f;
        const float rawMidi = freqToMidi(est.freqHz, params.referencePitchHz);
        const float prevRawMidi = lastVoicedMidi_;
        const bool rapidGlide = (prevRawMidi > 0.0f) && (lockedTargetMidi_ >= 0) &&
                                (std::fabs(rawMidi - prevRawMidi) > 0.10f);
        lastVoicedFreq_ = est.freqHz;
        lastVoicedMidi_ = rawMidi;
        activeVoiced_ = true;
        activePeriod_ = static_cast<float>(sr_ / std::max(30.0f, est.freqHz));

        const int midiOverride = midiTargetNote_.load(std::memory_order_relaxed);
        const int qMidi = (params.midiTargetEnabled && midiOverride > 0)
            ? std::clamp(midiOverride, static_cast<int>(std::lround(rawMidi)) - 12, static_cast<int>(std::lround(rawMidi)) + 12)
            : snapMidiToMask(rawMidi, params.noteMask);
        if (lockedTargetMidi_ < 0) {
            lockedTargetMidi_ = qMidi;
            candidateMidi_ = -1;
            candidateStreak_ = 0;
            candidateHoldSec_ = 0.0f;
            transitionTimerSec_ = 0.0f;
            noteHoldSec_ = 0.0f;
            slowMidi_ = rawMidi;
            currentShiftSemis_ *= 0.25f;
        } else if (params.midiTargetEnabled && midiOverride > 0) {
            if (qMidi != lockedTargetMidi_) {
                lockedTargetMidi_ = qMidi;
                candidateMidi_ = -1;
                candidateStreak_ = 0;
                candidateHoldSec_ = 0.0f;
                noteHoldSec_ = 0.0f;
                transitionTimerSec_ = std::max(0.0f, params.noteTransitionMs * 0.001f);
            } else {
                noteHoldSec_ += hopSec;
            }
        } else if (qMidi != lockedTargetMidi_) {
            const float distCents = std::fabs(rawMidi - static_cast<float>(lockedTargetMidi_)) * 100.0f;
            if (qMidi == candidateMidi_) {
                ++candidateStreak_;
                candidateHoldSec_ += hopSec;
            } else {
                candidateMidi_ = qMidi;
                candidateStreak_ = 1;
                candidateHoldSec_ = hopSec;
            }
            const float tolCents = std::max(0.0f, params.toleranceCents);
            const float tolTimeSec = std::max(0.0f, params.toleranceTimeMs * 0.001f);
            const bool centsPass = (tolCents <= 0.0f) || (distCents >= tolCents) || (distCents > 150.0f);
            const bool timePass = (tolTimeSec <= 0.0f) || (candidateHoldSec_ >= tolTimeSec);
            if (centsPass && timePass) {
                lockedTargetMidi_ = qMidi;
                candidateMidi_ = -1;
                candidateStreak_ = 0;
                candidateHoldSec_ = 0.0f;
                noteHoldSec_ = 0.0f;
                slowMidi_ = rawMidi;
                transitionTimerSec_ = std::max(0.0f, params.noteTransitionMs * 0.001f);
            } else {
                noteHoldSec_ += hopSec;
            }
        } else {
            candidateMidi_ = -1;
            candidateStreak_ = 0;
            candidateHoldSec_ = 0.0f;
            noteHoldSec_ += hopSec;
        }

        const float slowAlpha = 1.0f - std::exp(-hopSec / 0.14f);
        slowMidi_ += slowAlpha * (rawMidi - slowMidi_);

        const int targetNote = lockedTargetMidi_;
        const float diffSemis = static_cast<float>(targetNote) - rawMidi;
        const float centErr = -diffSemis * 100.0f;

        if (!params.correctionEnabled) {
            const float releaseAlpha = 1.0f - std::exp(-hopSec / 0.012f);
            currentShiftSemis_ += releaseAlpha * (0.0f - currentShiftSemis_);
            if (std::fabs(currentShiftSemis_) < 1.0e-4f) currentShiftSemis_ = 0.0f;
            transitionTimerSec_ = 0.0f;
        } else {
            // Correction amount (1..100%)
            const float correctionStrength = std::clamp(params.correctionPercent * 0.01f, 0.01f, 1.0f);
            float strength = correctionStrength;

            // Continuous Flex-Tune (smoothstep)
            const float flex = std::clamp(params.flexTunePercent * 0.01f, 0.0f, 1.0f);
            if (flex > 0.005f) {
                const float nd = std::clamp(std::fabs(diffSemis) / 0.5f, 0.0f, 1.0f);
                strength *= 1.0f - flex * 0.65f * (nd * nd * (3.0f - 2.0f * nd));
            }

            // Continuous Humanize (softens retune on sustained notes after 150 ms)
            const float humanize = std::clamp(params.humanizePercent * 0.01f, 0.0f, 1.0f);
            if (humanize > 0.005f && noteHoldSec_ > 0.15f) {
                const float hold = std::clamp((noteHoldSec_ - 0.15f) / 0.45f, 0.0f, 1.0f);
                strength *= 1.0f - humanize * 0.55f * hold;
            }

            float targetShift = diffSemis * strength;
            const float effVib = params.vibratoEnabled ? params.vibratoControlPercent : 0.0f;
            if (effVib < -0.5f) {
                const float suppress = std::clamp(-effVib * 0.01f, 0.0f, 1.0f);
                targetShift += (diffSemis - targetShift) * suppress * 0.85f;
            }

            // Independent Note Transition glide right after note switches or during rapid inter-note movement
            const bool crossingOut = (params.toleranceCents <= 0.0f) &&
                                     (std::fabs(diffSemis) > 0.55f);
            const bool inTransition = (transitionTimerSec_ > 0.0f) || crossingOut || rapidGlide;
            float activeMs = inTransition ? std::max(0.1f, params.noteTransitionMs)
                                          : std::max(0.0f, params.retuneSpeedMs);
            if (transitionTimerSec_ > 0.0f) {
                transitionTimerSec_ = std::max(0.0f, transitionTimerSec_ - hopSec);
            }

            if (activeMs <= 0.15f && effVib >= 0.0f && !inTransition) {
                currentShiftSemis_ = targetShift;
            } else {
                float tauSec = std::max(0.0001f, activeMs * 0.001f);
                if (effVib < -0.5f) {
                    const float suppress = std::clamp(-effVib * 0.01f, 0.0f, 1.0f);
                    tauSec = std::max(0.0001f, tauSec * (1.0f - suppress * 0.88f));
                }
                const float alpha = 1.0f - std::exp(-hopSec / tauSec);
                currentShiftSemis_ += alpha * (targetShift - currentShiftSemis_);
            }
        }

        const float shiftSemis = std::clamp(
            currentShiftSemis_ + params.transposeSemitones + extraSemitones, -12.0f, 12.0f);
        lastShiftSemitones_ = shiftSemis;
        targetRatio_ = std::pow(2.0f, shiftSemis / 12.0f);

        if (params.harmonyEnabled) {
            const int leadRef = targetNote + static_cast<int>(std::lround(params.transposeSemitones + extraSemitones));
            const int h1 = computeDiatonicHarmonyMidi(leadRef, params.noteMask, params.harmonyDegree1);
            const int h2 = computeDiatonicHarmonyMidi(leadRef, params.noteMask, params.harmonyDegree2);
            harmonyRatio1_ = std::pow(2.0f, std::clamp(static_cast<float>(h1) - rawMidi, -12.0f, 12.0f) / 12.0f);
            harmonyRatio2_ = std::pow(2.0f, std::clamp(static_cast<float>(h2) - rawMidi, -12.0f, 12.0f) / 12.0f);
        }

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
    int winMask_ = 2047;
    int hopSize_ = 256;
    BiquadBandPass bandPass_;
    YinPitchDetector detector_;
    YinPitchDetector fastDetector_;
    SibilanceDetector sibilance_;
    CepstralFormantFilter formantFilter_;
    std::vector<float> rawRing_, bpRing_;
    std::vector<float> rawScratch_, bpScratch_;
    std::vector<std::vector<float>> dryDelayBuf_;
    int dryWrite_ = 0;
    int ringWrite_ = 0;
    int samplesSinceAnalysis_ = 0;
    int samplesSinceFormant_ = 0;
    PitchSyncShifter shifter_;
    PitchSyncShifter harmonyShifter1_;
    PitchSyncShifter harmonyShifter2_;
    std::vector<std::vector<float>> harmScratch1_, harmScratch2_;
    std::atomic<int> midiTargetNote_{-1};

    float smoothedRatio_ = 1.0f;
    float targetRatio_ = 1.0f;
    float harmonyRatio1_ = 1.0f;
    float harmonyRatio2_ = 1.0f;
    float smoothedHarmRatio1_ = 1.0f;
    float smoothedHarmRatio2_ = 1.0f;
    float currentShiftSemis_ = 0.0f;
    float slowMidi_ = 0.0f;
    int lockedTargetMidi_ = -1;
    int candidateMidi_ = -1;
    int candidateStreak_ = 0;
    float candidateHoldSec_ = 0.0f;
    float transitionTimerSec_ = 0.0f;
    float hangoverSec_ = 0.0f;
    float noteHoldSec_ = 0.0f;
    double vibratoPhase_ = 0.0;
    float lastShiftSemitones_ = 0.0f;
    float lastVoicedFreq_ = 0.0f;
    float lastVoicedMidi_ = 0.0f;
    bool activeVoiced_ = false;
    float activePeriod_ = 218.0f;
};

struct OfflineAnalysisResult {
    double sampleRate = 48000.0;
    int64_t totalSamples = 0;
    int hopSamples = 256;
    std::vector<PitchFrame> frames;
    std::vector<DetectedNoteSegment> notes;
    DetectedKey detectedKey;
};

// Offline Two-Pass Global Viterbi (Forward-Backward DP) pitch contour + re-articulation note segmentation
inline OfflineAnalysisResult analyzeMonoBufferOffline(
    const float* mono, int64_t numSamples, double sampleRate,
    VocalRange range = VocalRange::AltoTenor,
    float gateDb = -46.0f, float referenceHz = 440.0f) {
    OfflineAnalysisResult out;
    out.sampleRate = std::max(8000.0, sampleRate);
    out.totalSamples = std::max<int64_t>(0, numSamples);

    const int winSize = out.sampleRate >= 88200.0 ? 4096 : 2048;
    const int hop = out.sampleRate >= 88200.0 ? 512 : 256;
    out.hopSamples = hop;
    if (mono == nullptr || numSamples < winSize) return out;

    float minHz = 92.0f, maxHz = 740.0f;
    getRangeBoundsHz(range, minHz, maxHz);
    const float gateLin = dbToGain(gateDb);

    // Continuous band-pass pre-filter (with odd-mirror warmup)
    std::vector<float> bpMono(static_cast<size_t>(numSamples));
    BiquadBandPass bp;
    bp.prepare(out.sampleRate);
    bp.configure(minHz, maxHz);
    const int64_t warmLen = std::min<int64_t>(512, numSamples - 1);
    for (int64_t i = warmLen; i >= 1; --i) {
        (void)bp.processSample(static_cast<double>(mono[i]));
    }
    for (int64_t i = 0; i < numSamples; ++i) {
        bpMono[static_cast<size_t>(i)] = bp.processSample(static_cast<double>(mono[i]));
    }

    YinPitchDetector det;
    det.prepare(out.sampleRate, winSize);

    // Pass 1: Extract top-10 candidate observations per frame (stateless)
    std::vector<YinPitchDetector::FrameCandidates> rawFrames;
    std::vector<int64_t> sampleIndices;
    const size_t approxFrames = static_cast<size_t>((numSamples - winSize) / hop + 1);
    rawFrames.reserve(approxFrames);
    sampleIndices.reserve(approxFrames);
    out.frames.reserve(approxFrames);

    for (int64_t pos = 0; pos + winSize <= numSamples; pos += hop) {
        double sumSq = 0.0;
        for (int k = 0; k < winSize; ++k) {
            const double s = static_cast<double>(mono[pos + k]);
            sumSq += s * s;
        }
        const float rms = static_cast<float>(std::sqrt(sumSq / static_cast<double>(winSize)));
        sampleIndices.push_back(pos + winSize / 2);
        if (rms >= gateLin) {
            auto fc = det.extractCandidates(mono + pos, bpMono.data() + pos, winSize, minHz, maxHz, 0.45f);
            fc.rms = rms;
            rawFrames.push_back(std::move(fc));
        } else {
            YinPitchDetector::FrameCandidates emptyFc;
            emptyFc.rms = rms;
            rawFrames.push_back(std::move(emptyFc));
        }
    }

    // Pass 2: Global Forward-Backward Viterbi DP (state 0 = UNVOICED, states 1..K = pitch candidates)
    const size_t numFrames = rawFrames.size();
    const float refOffset = 12.0f * std::log2(440.0f / std::max(1.0f, referenceHz));
    std::vector<std::vector<double>> dpScores(numFrames);
    std::vector<std::vector<int>> backPtr(numFrames);

    for (size_t t = 0; t < numFrames; ++t) {
        const auto& fc = rawFrames[t];
        const size_t numStates = 1 + fc.candidates.size();
        dpScores[t].assign(numStates, -1.0e18);
        backPtr[t].assign(numStates, 0);

        double maxConf = 0.0;
        for (const auto& c : fc.candidates) {
            maxConf = std::max(maxConf, std::clamp(1.0 - c.cmndf * 0.85, 0.0, 1.0));
        }
        const double unvEmit = fc.candidates.empty() ? 2.0 : (1.0 - maxConf) * 1.45;

        if (t == 0) {
            dpScores[0][0] = unvEmit;
            for (size_t k = 0; k < fc.candidates.size(); ++k) {
                const auto& c = fc.candidates[k];
                const double conf = std::clamp(1.0 - c.cmndf * 0.85, 0.0, 1.0);
                dpScores[0][k + 1] = conf >= 0.56 ? (c.score * 1.05 + (1.0 - c.cmndf) * 0.40) : -1.0e6;
            }
            continue;
        }

        const auto& prevFc = rawFrames[t - 1];
        const size_t prevStates = 1 + prevFc.candidates.size();
        const bool steadyAmp = fc.rms > prevFc.rms * 0.45f && fc.rms < prevFc.rms * 2.2f;

        // Transition into UNVOICED state (0)
        for (size_t p = 0; p < prevStates; ++p) {
            const double trans = (p == 0) ? 0.0 : -0.45;
            const double s = dpScores[t - 1][p] + trans + unvEmit;
            if (s > dpScores[t][0]) {
                dpScores[t][0] = s;
                backPtr[t][0] = static_cast<int>(p);
            }
        }

        // Transition into each voiced candidate state (k + 1)
        for (size_t k = 0; k < fc.candidates.size(); ++k) {
            const auto& c = fc.candidates[k];
            const double conf = std::clamp(1.0 - c.cmndf * 0.85, 0.0, 1.0);
            const double emit = conf >= 0.52 ? (c.score * 1.05 + (1.0 - c.cmndf) * 0.40) : -1.0e6;
            for (size_t p = 0; p < prevStates; ++p) {
                double trans = -0.35; // UNVOICED -> VOICED
                if (p > 0) {
                    const double delta = std::fabs(c.midi - prevFc.candidates[p - 1].midi);
                    trans = -0.055 * std::min(delta, 24.0);
                    if ((std::fabs(delta - 12.0) < 1.2 || std::fabs(delta - 24.0) < 1.5) && steadyAmp) {
                        trans -= 1.05;
                    }
                }
                const double s = dpScores[t - 1][p] + trans + emit;
                if (s > dpScores[t][k + 1]) {
                    dpScores[t][k + 1] = s;
                    backPtr[t][k + 1] = static_cast<int>(p);
                }
            }
        }
    }

    // Backtrack globally optimal pitch state sequence
    std::vector<int> bestPath(numFrames, 0);
    if (numFrames > 0) {
        size_t bestLast = 0;
        double bestVal = dpScores[numFrames - 1][0];
        for (size_t s = 1; s < dpScores[numFrames - 1].size(); ++s) {
            if (dpScores[numFrames - 1][s] > bestVal) {
                bestVal = dpScores[numFrames - 1][s];
                bestLast = s;
            }
        }
        bestPath[numFrames - 1] = static_cast<int>(bestLast);
        for (size_t t = numFrames - 1; t >= 1; --t) {
            bestPath[t - 1] = backPtr[t][static_cast<size_t>(bestPath[t])];
        }
    }

    std::vector<float> allVoicedMidi;
    std::vector<float> allWeights;
    allVoicedMidi.reserve(numFrames);
    allWeights.reserve(numFrames);

    for (size_t t = 0; t < numFrames; ++t) {
        PitchFrame f;
        f.sampleIndex = sampleIndices[t];
        f.rms = rawFrames[t].rms;
        const int st = bestPath[t];
        if (st > 0) {
            const auto& c = rawFrames[t].candidates[static_cast<size_t>(st - 1)];
            const float conf = static_cast<float>(std::clamp(1.0 - c.cmndf * 0.85, 0.0, 1.0));
            if (conf >= 0.56f) {
                f.voiced = true;
                f.midi = static_cast<float>(c.midi) + refOffset;
                f.confidence = conf;
            }
        }
        // Tag unvoiced sibilant/breath frames (ZCR + high-frequency tilt vs low-mid energy)
        if (!f.voiced && f.rms >= gateLin * 0.65f) {
            const int64_t frameStart = std::max<int64_t>(0, f.sampleIndex - winSize / 2);
            const int64_t frameEnd = std::min<int64_t>(numSamples, frameStart + winSize);
            int zc = 0;
            double bpSq = 0.0;
            double rawSq = 0.0;
            for (int64_t s = frameStart + 1; s < frameEnd; ++s) {
                const float x = mono[static_cast<size_t>(s)];
                const float xp = mono[static_cast<size_t>(s - 1)];
                const float bx = bpMono[static_cast<size_t>(s)];
                if ((x >= 0.0f) != (xp >= 0.0f) && std::fabs(x - xp) > 1.0e-4f) ++zc;
                rawSq += static_cast<double>(x) * static_cast<double>(x);
                bpSq += static_cast<double>(bx) * static_cast<double>(bx);
            }
            const double len = static_cast<double>(std::max<int64_t>(1, frameEnd - frameStart));
            const double zcr = static_cast<double>(zc) / len;
            const double hfLeak = rawSq > 1.0e-8 ? (1.0 - std::clamp(bpSq / rawSq, 0.0, 1.0)) : 0.0;
            if (zcr > 0.11 || hfLeak > 0.55) {
                f.isSibilant = true;
            }
        }
        out.frames.push_back(f);
    }

    // 3-frame median smoothing on contiguous voiced contours before segmentation
    if (out.frames.size() >= 3) {
        std::vector<float> smoothed(out.frames.size());
        for (size_t i = 0; i < out.frames.size(); ++i) smoothed[i] = out.frames[i].midi;
        for (size_t i = 1; i + 1 < out.frames.size(); ++i) {
            if (out.frames[i - 1].voiced && out.frames[i].voiced && out.frames[i + 1].voiced) {
                float a = out.frames[i - 1].midi;
                float b = out.frames[i].midi;
                float c = out.frames[i + 1].midi;
                if (a > b) std::swap(a, b);
                if (b > c) std::swap(b, c);
                if (a > b) std::swap(a, b);
                smoothed[i] = b;
            }
        }
        for (size_t i = 0; i < out.frames.size(); ++i) {
            if (out.frames[i].voiced) {
                out.frames[i].midi = smoothed[i];
                allVoicedMidi.push_back(smoothed[i]);
                allWeights.push_back(out.frames[i].confidence * out.frames[i].confidence);
            }
        }
    }

    // Group contiguous voiced frames into Melodyne 5-style notes:
    // - Vibrato-aware pitch break detection (protects expressive +/-85 cent vibrato from being fragmented)
    // - Perceptual weighted pitch center (energy + confidence + slope-stability + Huber refinement)
    // - Leading/trailing sibilant/breath duration attached to each note blob
    struct SegBuild {
        int64_t startSample = 0;
        int64_t endSample = 0;
        int64_t sibilantHeadSamples = 0;
        int64_t sibilantTailSamples = 0;
        float peakRms = 0.0f;
        float centerMidi = 60.0f;
        bool splitByRearticulation = false;
        std::vector<float> midis;
        std::vector<float> rmsVals;
        std::vector<float> confVals;
    };

    const int minNoteFrames = std::max(3, static_cast<int>(std::round(0.055 * out.sampleRate / hop)));
    bool inNote = false;
    int64_t segStart = 0;
    std::vector<float> segMidis;
    std::vector<float> segRms;
    std::vector<float> segConfs;
    std::vector<SegBuild> rawSegs;
    float segBaseline = 0.0f;
    float segPeak = 0.0f;
    float segMinAfterPeak = 1.0e9f;
    bool segSawDip = false;
    bool nextSplitByReartic = false;
    int unvoicedGap = 0;
    int pitchBreakStreak = 0;
    int64_t pendingSibHead = 0;
    int64_t segSibHead = 0;
    int64_t segSibTail = 0;

    auto resetSegmentAccum = [&]() {
        inNote = false;
        segMidis.clear();
        segRms.clear();
        segConfs.clear();
        segBaseline = 0.0f;
        segPeak = 0.0f;
        segMinAfterPeak = 1.0e9f;
        segSawDip = false;
        unvoicedGap = 0;
        pitchBreakStreak = 0;
        segSibHead = 0;
        segSibTail = 0;
    };

    auto flushSegment = [&](int64_t endSample) {
        if (!inNote) return;
        if (static_cast<int>(segMidis.size()) >= minNoteFrames && endSample > segStart) {
            SegBuild sb;
            sb.startSample = segStart;
            sb.endSample = endSample;
            sb.sibilantHeadSamples = segSibHead;
            sb.sibilantTailSamples = segSibTail;
            sb.peakRms = segPeak;
            sb.centerMidi = computePerceptualPitchCenter(segMidis, segRms, segConfs);
            sb.splitByRearticulation = nextSplitByReartic;
            sb.midis = segMidis;
            sb.rmsVals = segRms;
            sb.confVals = segConfs;
            rawSegs.push_back(std::move(sb));
        }
        nextSplitByReartic = false;
        resetSegmentAccum();
    };

    for (size_t t = 0; t < out.frames.size(); ++t) {
        const auto& f = out.frames[t];
        if (!f.voiced) {
            if (inNote) {
                if (f.isSibilant) segSibTail += hop;
                ++unvoicedGap;
                if (unvoicedGap > 2) flushSegment(f.sampleIndex);
            } else if (f.isSibilant) {
                pendingSibHead += hop;
            } else {
                pendingSibHead = 0;
            }
            continue;
        }
        unvoicedGap = 0;
        if (!inNote) {
            inNote = true;
            segStart = f.sampleIndex;
            segSibHead = std::min<int64_t>(pendingSibHead, static_cast<int64_t>(out.sampleRate * 0.25));
            pendingSibHead = 0;
            segSibTail = 0;
            nextSplitByReartic = false;
            segMidis.push_back(f.midi);
            segRms.push_back(f.rms);
            segConfs.push_back(f.confidence);
            segBaseline = f.midi;
            segPeak = f.rms;
            segMinAfterPeak = f.rms;
            segSawDip = false;
            pitchBreakStreak = 0;
        } else {
            const double absDev = std::fabs(static_cast<double>(f.midi - segBaseline));
            const bool sharpJump = absDev > 1.15;
            const bool sustainedShift = absDev > 0.72;
            if (sustainedShift) ++pitchBreakStreak;
            else pitchBreakStreak = 0;

            if (segSibTail > 0 && !sharpJump) segSibTail = 0;
            const bool pitchBreak = sharpJump || pitchBreakStreak >= 4;

            if (f.rms < segMinAfterPeak) segMinAfterPeak = f.rms;
            if (static_cast<int>(segMidis.size()) >= minNoteFrames && segPeak > 1e-4f && segMinAfterPeak < segPeak * 0.42f) {
                segSawDip = true;
            }
            const bool reArticulated = segSawDip && f.rms > segPeak * 0.70f && static_cast<int>(segMidis.size()) >= minNoteFrames;
            if (pitchBreak || reArticulated) {
                flushSegment(f.sampleIndex);
                inNote = true;
                segStart = f.sampleIndex;
                nextSplitByReartic = reArticulated;
                segMidis.push_back(f.midi);
                segRms.push_back(f.rms);
                segConfs.push_back(f.confidence);
                segBaseline = f.midi;
                segPeak = f.rms;
                segMinAfterPeak = f.rms;
                segSawDip = false;
                pitchBreakStreak = 0;
            } else {
                segMidis.push_back(f.midi);
                segRms.push_back(f.rms);
                segConfs.push_back(f.confidence);
                const float trackAlpha = segMidis.size() < 6 ? 0.35f : 0.08f;
                segBaseline += trackAlpha * (f.midi - segBaseline);
                if (f.rms > segPeak) {
                    segPeak = f.rms;
                    segMinAfterPeak = f.rms;
                    segSawDip = false;
                }
            }
        }
    }
    if (!out.frames.empty()) {
        flushSegment(out.frames.back().sampleIndex + hop);
    }

    // Pass B (Melodyne 5 Vibrato Merge): re-combine contiguous vibrato half-cycles that belong to one sung note
    std::vector<SegBuild> mergedSegs;
    for (auto& sb : rawSegs) {
        if (!mergedSegs.empty()) {
            auto& prev = mergedSegs.back();
            const int64_t gap = sb.startSample - prev.endSample;
            const float centerDiff = std::fabs(sb.centerMidi - prev.centerMidi);
            const double prevDur = static_cast<double>(prev.endSample - prev.startSample) / out.sampleRate;
            const double curDur = static_cast<double>(sb.endSample - sb.startSample) / out.sampleRate;
            const bool shortVibCycle = (prevDur <= 0.16 || curDur <= 0.16);
            if (!sb.splitByRearticulation && gap <= static_cast<int64_t>(hop) * 2 &&
                shortVibCycle && centerDiff < 0.86f) {
                prev.endSample = sb.endSample;
                prev.sibilantTailSamples = sb.sibilantTailSamples;
                prev.peakRms = std::max(prev.peakRms, sb.peakRms);
                prev.midis.insert(prev.midis.end(), sb.midis.begin(), sb.midis.end());
                prev.rmsVals.insert(prev.rmsVals.end(), sb.rmsVals.begin(), sb.rmsVals.end());
                prev.confVals.insert(prev.confVals.end(), sb.confVals.begin(), sb.confVals.end());
                prev.centerMidi = computePerceptualPitchCenter(prev.midis, prev.rmsVals, prev.confVals);
                continue;
            }
        }
        mergedSegs.push_back(std::move(sb));
    }

    out.notes.reserve(mergedSegs.size());
    for (const auto& sb : mergedSegs) {
        const float centerMidi = sb.centerMidi;
        double vibSq = 0.0;
        size_t vibCnt = 0;
        const size_t n = sb.midis.size();
        const size_t i0 = n >= 10 ? n / 6 : 0;
        const size_t i1 = n >= 10 ? (n * 5) / 6 : n;
        for (size_t i = i0; i < i1; ++i) {
            const double dc = static_cast<double>(sb.midis[i] - centerMidi) * 100.0;
            vibSq += dc * dc;
            ++vibCnt;
        }
        const float vibDepth = vibCnt > 0
            ? static_cast<float>(std::sqrt(vibSq / static_cast<double>(vibCnt)) * 1.41421356)
            : 0.0f;

        DetectedNoteSegment seg;
        seg.startSample = sb.startSample;
        seg.lengthSamples = sb.endSample - sb.startSample;
        seg.averageMidi = centerMidi;
        seg.nearestMidi = static_cast<int>(std::lround(centerMidi));
        seg.peakRms = sb.peakRms;
        seg.vibratoDepthCents = std::min(150.0f, vibDepth);
        seg.sibilantHeadSamples = sb.sibilantHeadSamples;
        seg.sibilantTailSamples = sb.sibilantTailSamples;
        out.notes.push_back(seg);
    }

    // Melodyne 5-style Auto Key: prefer duration/energy-weighted perceptual note centers when >= 3 notes detected
    if (out.notes.size() >= 3) {
        std::vector<float> noteMidis;
        std::vector<float> noteWeights;
        noteMidis.reserve(out.notes.size());
        noteWeights.reserve(out.notes.size());
        for (size_t i = 0; i < out.notes.size(); ++i) {
            const auto& seg = out.notes[i];
            const float durSec = static_cast<float>(seg.lengthSamples) / static_cast<float>(out.sampleRate);
            float w = std::sqrt(std::max(0.05f, durSec)) * std::max(0.05f, std::sqrt(seg.peakRms));
            if (i + 1 == out.notes.size() && durSec >= 0.18f) w *= 1.35f; // gentle phrase-final tonic anchor
            noteMidis.push_back(seg.averageMidi);
            noteWeights.push_back(w);
        }
        out.detectedKey = detectKeyFromMidiSamples(noteMidis, &noteWeights);
    } else {
        out.detectedKey = detectKeyFromMidiSamples(allVoicedMidi, &allWeights);
    }
    return out;
}

} // namespace vokaltune
