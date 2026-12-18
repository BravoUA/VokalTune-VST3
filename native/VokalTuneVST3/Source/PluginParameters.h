#pragma once

#include <JuceHeader.h>
#include "DefaultPreset.h"
#include "VocalDsp.h"

namespace vokaltune::params {

inline constexpr const char* kBypass = "bypass";
inline constexpr const char* kInputType = "inputType";
inline constexpr const char* kRootNote = "rootNote";
inline constexpr const char* kScaleIndex = "scaleIndex";
inline constexpr const char* kRetuneSpeed = "retuneSpeed";
inline constexpr const char* kHumanize = "humanize";
inline constexpr const char* kFlexTune = "flexTune";
inline constexpr const char* kFormantPreserve = "formantPreserve";
inline constexpr const char* kFormantShift = "formantShift";
inline constexpr const char* kInputGate = "inputGate";
inline constexpr const char* kDryWetMix = "dryWetMix";
inline constexpr const char* kOutputGain = "outputGain";
inline constexpr const char* kVibratoControl = "vibratoControl";
inline constexpr const char* kVibratoRate = "vibratoRate";
inline constexpr const char* kVibratoOnset = "vibratoOnset";
inline constexpr const char* kTranspose = "transpose";
inline constexpr const char* kReferenceHz = "referenceHz";
inline constexpr const char* kSibilantGuard = "sibilantGuard";
inline constexpr const char* kMidiTarget = "midiTarget";
inline constexpr const char* kHarmonyEnabled = "harmonyEnabled";
inline constexpr const char* kHarmonyMix = "harmonyMix";
inline constexpr const char* kHarmonyDegree1 = "harmonyDegree1";
inline constexpr const char* kHarmonyDegree2 = "harmonyDegree2";
inline constexpr const char* kCorrectionEnabled = "correctionEnabled";
inline constexpr const char* kCorrectionPercent = "correctionPercent";
inline constexpr const char* kNoteTransition = "noteTransition";
inline constexpr const char* kToleranceCents = "toleranceCents";
inline constexpr const char* kToleranceTime = "toleranceTime";
inline constexpr const char* kLinkSpeedTransition = "linkSpeedTransition";
inline constexpr const char* kVibratoEnabled = "vibratoEnabled";
inline constexpr const char* kQualityMode = "qualityMode";

inline const juce::StringArray& harmonyIntervalNames() {
    static const juce::StringArray names{
        "Oct Down", "-5th", "-3rd", "Unison", "+3rd", "+5th", "Oct Up"
    };
    return names;
}

inline int harmonyChoiceToDegree(int choiceIdx) noexcept {
    static constexpr int kMap[7] = {-7, -4, -2, 0, 2, 4, 7};
    return kMap[juce::jlimit(0, 6, choiceIdx)];
}

inline int degreeToHarmonyChoice(int degree) noexcept {
    switch (degree) {
        case -7: return 0;
        case -4: return 1;
        case -2: return 2;
        case 0:  return 3;
        case 2:  return 4;
        case 4:  return 5;
        case 7:  return 6;
        default: return 4;
    }
}

inline juce::String noteParamId(int pitchClass) {
    return "note_" + juce::String(pitchClass & 15);
}

inline const juce::StringArray& noteNames() {
    static const juce::StringArray names{
        "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"
    };
    return names;
}

inline const juce::StringArray& scaleNames() {
    static const juce::StringArray names{
        "Chromatic",
        "Major",
        "Minor",
        "Harmonic Minor",
        "Melodic Minor",
        "Dorian",
        "Phrygian",
        "Minor Pentatonic",
        "Major Pentatonic"
    };
    return names;
}

inline const juce::StringArray& rangeNames() {
    static const juce::StringArray names{
        "Baritone / Bass",
        "Alto / Tenor",
        "Soprano"
    };
    return names;
}

inline juce::String midiToNoteLabel(int midiNote) {
    if (midiNote <= 0 || midiNote > 127) return "--";
    const int pc = wrapPitchClass(midiNote);
    const int octave = (midiNote / 12) - 1;
    return noteNames()[pc] + juce::String(octave);
}

inline juce::AudioProcessorValueTreeState::ParameterLayout createLayout() {
    std::vector<std::unique_ptr<juce::RangedAudioParameter>> list;

    list.push_back(std::make_unique<juce::AudioParameterBool>(
        juce::ParameterID{kBypass, 1}, "Bypass", defaults::kBypass));

    list.push_back(std::make_unique<juce::AudioParameterChoice>(
        juce::ParameterID{kInputType, 1}, "Vocal Range", rangeNames(),
        juce::jlimit(0, 2, defaults::kInputType)));

    list.push_back(std::make_unique<juce::AudioParameterChoice>(
        juce::ParameterID{kRootNote, 1}, "Key", noteNames(),
        juce::jlimit(0, 11, defaults::kRootNote)));

    list.push_back(std::make_unique<juce::AudioParameterChoice>(
        juce::ParameterID{kScaleIndex, 1}, "Scale", scaleNames(),
        juce::jlimit(0, 8, defaults::kScaleIndex)));

    list.push_back(std::make_unique<juce::AudioParameterBool>(
        juce::ParameterID{kCorrectionEnabled, 1}, "Correction Switch", defaults::kCorrectionEnabled));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kCorrectionPercent, 1}, "Correction",
        juce::NormalisableRange<float>(1.0f, 100.0f, 1.0f),
        defaults::kCorrectionPercent,
        juce::AudioParameterFloatAttributes().withLabel("%")));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kRetuneSpeed, 1}, "Speed",
        juce::NormalisableRange<float>(0.1f, 800.0f, 0.1f, 0.38f),
        defaults::kRetuneSpeedMs,
        juce::AudioParameterFloatAttributes().withLabel("ms")));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kNoteTransition, 1}, "Note Transition",
        juce::NormalisableRange<float>(0.1f, 800.0f, 0.1f, 0.38f),
        defaults::kNoteTransitionMs,
        juce::AudioParameterFloatAttributes().withLabel("ms")));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kToleranceCents, 1}, "Tolerance Cents",
        juce::NormalisableRange<float>(0.0f, 100.0f, 1.0f),
        defaults::kToleranceCents,
        juce::AudioParameterFloatAttributes()
            .withLabel("c")
            .withStringFromValueFunction([](float v, int) {
                return v < 0.5f ? juce::String("Off") : juce::String(static_cast<int>(std::lround(v))) + " c";
            })));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kToleranceTime, 1}, "Tolerance Time",
        juce::NormalisableRange<float>(0.0f, 500.0f, 1.0f),
        defaults::kToleranceTimeMs,
        juce::AudioParameterFloatAttributes()
            .withLabel("ms")
            .withStringFromValueFunction([](float v, int) {
                return v < 0.5f ? juce::String("Off") : juce::String(static_cast<int>(std::lround(v))) + " ms";
            })));

    list.push_back(std::make_unique<juce::AudioParameterBool>(
        juce::ParameterID{kLinkSpeedTransition, 1}, "Link Speed & Transition",
        defaults::kLinkSpeedTransition));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kFlexTune, 1}, "Flex-Tune",
        juce::NormalisableRange<float>(0.0f, 100.0f, 1.0f),
        defaults::kFlexTunePercent,
        juce::AudioParameterFloatAttributes().withLabel("%")));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kHumanize, 1}, "Humanize",
        juce::NormalisableRange<float>(0.0f, 100.0f, 1.0f),
        defaults::kHumanizePercent,
        juce::AudioParameterFloatAttributes().withLabel("%")));

    list.push_back(std::make_unique<juce::AudioParameterBool>(
        juce::ParameterID{kVibratoEnabled, 1}, "Vibrato Switch",
        defaults::kVibratoEnabled));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kVibratoControl, 1}, "Vibrato",
        juce::NormalisableRange<float>(-100.0f, 100.0f, 1.0f),
        defaults::kVibratoControlPercent,
        juce::AudioParameterFloatAttributes()
            .withLabel("%")
            .withStringFromValueFunction([](float v, int) {
                return juce::String(static_cast<int>(std::lround(v + 100.0f))) + "%";
            })
            .withValueFromStringFunction([](const juce::String& text) {
                return juce::jlimit(-100.0f, 100.0f, text.getFloatValue() - 100.0f);
            })));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kVibratoRate, 1}, "Vibrato Rate",
        juce::NormalisableRange<float>(3.5f, 8.0f, 0.1f),
        defaults::kVibratoRateHz,
        juce::AudioParameterFloatAttributes().withLabel("Hz")));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kVibratoOnset, 1}, "Vibrato Onset",
        juce::NormalisableRange<float>(0.0f, 600.0f, 5.0f),
        defaults::kVibratoOnsetMs,
        juce::AudioParameterFloatAttributes().withLabel("ms")));

    list.push_back(std::make_unique<juce::AudioParameterBool>(
        juce::ParameterID{kFormantPreserve, 1}, "Formant Preserve",
        defaults::kFormantPreserve));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kFormantShift, 1}, "Formant Shift",
        juce::NormalisableRange<float>(-12.0f, 12.0f, 0.1f),
        defaults::kFormantShiftSemitones,
        juce::AudioParameterFloatAttributes().withLabel("st")));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kTranspose, 1}, "Transpose",
        juce::NormalisableRange<float>(-12.0f, 12.0f, 1.0f),
        defaults::kTransposeSemitones,
        juce::AudioParameterFloatAttributes().withLabel("st")));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kReferenceHz, 1}, "Reference Pitch",
        juce::NormalisableRange<float>(415.0f, 465.0f, 0.5f),
        defaults::kReferencePitchHz,
        juce::AudioParameterFloatAttributes().withLabel("Hz")));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kInputGate, 1}, "Input Gate",
        juce::NormalisableRange<float>(-60.0f, -10.0f, 1.0f),
        defaults::kInputGateDb,
        juce::AudioParameterFloatAttributes().withLabel("dB")));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kDryWetMix, 1}, "Mix",
        juce::NormalisableRange<float>(0.0f, 100.0f, 1.0f),
        defaults::kDryWetMix,
        juce::AudioParameterFloatAttributes().withLabel("%")));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kOutputGain, 1}, "Output Gain",
        juce::NormalisableRange<float>(-12.0f, 12.0f, 0.1f),
        defaults::kOutputGainDb,
        juce::AudioParameterFloatAttributes().withLabel("dB")));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kSibilantGuard, 1}, "Sibilant Guard",
        juce::NormalisableRange<float>(0.0f, 100.0f, 1.0f),
        85.0f,
        juce::AudioParameterFloatAttributes().withLabel("%")));

    list.push_back(std::make_unique<juce::AudioParameterBool>(
        juce::ParameterID{kMidiTarget, 1}, "MIDI Target Pitch", false));

    list.push_back(std::make_unique<juce::AudioParameterBool>(
        juce::ParameterID{kHarmonyEnabled, 1}, "Harmony Engine", false));

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kHarmonyMix, 1}, "Harmony Mix",
        juce::NormalisableRange<float>(0.0f, 100.0f, 1.0f),
        defaults::kHarmonyMixPercent,
        juce::AudioParameterFloatAttributes().withLabel("%")));

    list.push_back(std::make_unique<juce::AudioParameterChoice>(
        juce::ParameterID{kHarmonyDegree1, 1}, "Harmony Voice 1",
        harmonyIntervalNames(), degreeToHarmonyChoice(defaults::kHarmonyDegree1)));

    list.push_back(std::make_unique<juce::AudioParameterChoice>(
        juce::ParameterID{kHarmonyDegree2, 1}, "Harmony Voice 2",
        harmonyIntervalNames(), degreeToHarmonyChoice(defaults::kHarmonyDegree2)));

    list.push_back(std::make_unique<juce::AudioParameterBool>(
        juce::ParameterID{kQualityMode, 1}, "HQ Analysis Mode", defaults::kQualityModeHq));

    const uint16_t defaultMask = defaults::kNoteMask != 0
        ? defaults::kNoteMask
        : buildScaleMask(defaults::kRootNote, defaults::kScaleIndex);

    for (int pc = 0; pc < 12; ++pc) {
        const bool enabled = (defaultMask & static_cast<uint16_t>(1u << pc)) != 0u;
        list.push_back(std::make_unique<juce::AudioParameterBool>(
            juce::ParameterID{noteParamId(pc), 1},
            "Scale Note " + noteNames()[pc],
            enabled));
    }

    return {list.begin(), list.end()};
}

inline TunerParamsSnapshot readSnapshot(const juce::AudioProcessorValueTreeState& apvts) noexcept {
    auto load = [&](const char* id, float fallback) noexcept {
        if (auto* p = apvts.getRawParameterValue(id)) return p->load(std::memory_order_relaxed);
        return fallback;
    };

    TunerParamsSnapshot s;
    s.bypass = load(kBypass, 0.0f) >= 0.5f;
    s.inputType = static_cast<int>(std::lround(load(kInputType, 1.0f)));
    s.rootNote = static_cast<int>(std::lround(load(kRootNote, 9.0f)));
    s.scaleIndex = static_cast<int>(std::lround(load(kScaleIndex, 2.0f)));
    s.retuneSpeedMs = load(kRetuneSpeed, defaults::kRetuneSpeedMs);
    s.noteTransitionMs = load(kNoteTransition, defaults::kNoteTransitionMs);
    s.toleranceCents = load(kToleranceCents, defaults::kToleranceCents);
    s.toleranceTimeMs = load(kToleranceTime, defaults::kToleranceTimeMs);
    s.linkSpeedTransition = load(kLinkSpeedTransition, defaults::kLinkSpeedTransition ? 1.0f : 0.0f) >= 0.5f;
    s.correctionEnabled = load(kCorrectionEnabled, defaults::kCorrectionEnabled ? 1.0f : 0.0f) >= 0.5f;
    s.correctionPercent = load(kCorrectionPercent, defaults::kCorrectionPercent);
    s.flexTunePercent = load(kFlexTune, defaults::kFlexTunePercent);
    s.humanizePercent = load(kHumanize, defaults::kHumanizePercent);
    s.vibratoEnabled = load(kVibratoEnabled, defaults::kVibratoEnabled ? 1.0f : 0.0f) >= 0.5f;
    s.vibratoControlPercent = load(kVibratoControl, defaults::kVibratoControlPercent);
    s.vibratoRateHz = load(kVibratoRate, defaults::kVibratoRateHz);
    s.vibratoOnsetMs = load(kVibratoOnset, defaults::kVibratoOnsetMs);
    s.formantPreserve = load(kFormantPreserve, defaults::kFormantPreserve ? 1.0f : 0.0f) >= 0.5f;
    s.formantShiftSemitones = load(kFormantShift, defaults::kFormantShiftSemitones);
    s.transposeSemitones = load(kTranspose, defaults::kTransposeSemitones);
    s.referencePitchHz = load(kReferenceHz, defaults::kReferencePitchHz);
    s.inputGateDb = load(kInputGate, defaults::kInputGateDb);
    s.dryWetMix = load(kDryWetMix, defaults::kDryWetMix);
    s.outputGainDb = load(kOutputGain, defaults::kOutputGainDb);
    s.sibilantGuardPercent = load(kSibilantGuard, defaults::kSibilantGuardPercent);
    s.midiTargetEnabled = load(kMidiTarget, defaults::kMidiTargetEnabled ? 1.0f : 0.0f) >= 0.5f;
    s.harmonyEnabled = load(kHarmonyEnabled, defaults::kHarmonyEnabled ? 1.0f : 0.0f) >= 0.5f;
    s.harmonyMixPercent = load(kHarmonyMix, defaults::kHarmonyMixPercent);
    s.harmonyDegree1 = harmonyChoiceToDegree(static_cast<int>(std::lround(load(kHarmonyDegree1, 4.0f))));
    s.harmonyDegree2 = harmonyChoiceToDegree(static_cast<int>(std::lround(load(kHarmonyDegree2, 2.0f))));
    s.qualityModeHq = load(kQualityMode, defaults::kQualityModeHq ? 1.0f : 0.0f) >= 0.5f;

    uint16_t mask = 0;
    static constexpr const char* kNoteIds[12] = {
        "note_0", "note_1", "note_2", "note_3", "note_4", "note_5",
        "note_6", "note_7", "note_8", "note_9", "note_10", "note_11"
    };
    for (int pc = 0; pc < 12; ++pc) {
        if (load(kNoteIds[pc], 1.0f) >= 0.5f) {
            mask |= static_cast<uint16_t>(1u << pc);
        }
    }
    s.noteMask = mask;
    return s;
}

inline void applyScaleMaskToApvts(juce::AudioProcessorValueTreeState& apvts, uint16_t mask) {
    for (int pc = 0; pc < 12; ++pc) {
        if (auto* p = apvts.getParameter(noteParamId(pc))) {
            const float val = ((mask & static_cast<uint16_t>(1u << pc)) != 0u) ? 1.0f : 0.0f;
            p->setValueNotifyingHost(val);
        }
    }
}

} // namespace vokaltune::params
