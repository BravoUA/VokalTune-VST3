#pragma once

#include <cstdint>

namespace vokaltune::defaults {

constexpr bool kBypass = false;
constexpr int kInputType = 1;           // 0 = LowMale, 1 = AltoTenor, 2 = Soprano
constexpr int kRootNote = 9;            // 0 = C ... 9 = A ... 11 = B
constexpr int kScaleIndex = 2;          // 0 = Chromatic, 1 = Major, 2 = Natural Minor
constexpr uint16_t kNoteMask = 0x0AB5;  // A natural minor default mask
constexpr float kRetuneSpeedMs = 18.0f;
constexpr float kHumanizePercent = 25.0f;
constexpr float kFlexTunePercent = 30.0f;
constexpr bool kFormantPreserve = true;
constexpr float kFormantShiftSemitones = 0.0f;
constexpr float kInputGateDb = -38.0f;
constexpr float kDryWetMix = 100.0f;
constexpr float kOutputGainDb = 0.0f;
constexpr float kVibratoControlPercent = 0.0f;
constexpr float kVibratoRateHz = 5.5f;
constexpr float kVibratoOnsetMs = 180.0f;
constexpr float kTransposeSemitones = 0.0f;
constexpr float kReferencePitchHz = 440.0f;

} // namespace vokaltune::defaults
