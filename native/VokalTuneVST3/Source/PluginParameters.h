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

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kRetuneSpeed, 1}, "Retune Speed",
        juce::NormalisableRange<float>(0.0f, 400.0f, 1.0f, 0.45f),
        defaults::kRetuneSpeedMs,
        juce::AudioParameterFloatAttributes().withLabel("ms")));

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

    list.push_back(std::make_unique<juce::AudioParameterFloat>(
        juce::ParameterID{kVibratoControl, 1}, "Natural Vibrato",
        juce::NormalisableRange<float>(-100.0f, 100.0f, 1.0f),
        defaults::kVibratoControlPercent,
        juce::AudioParameterFloatAttributes().withLabel("%")));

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
        35.0f,
        juce::AudioParameterFloatAttributes().withLabel("%")));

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
    s.retuneSpeedMs = load(kRetuneSpeed, 18.0f);
    s.flexTunePercent = load(kFlexTune, 30.0f);
    s.humanizePercent = load(kHumanize, 25.0f);
    s.vibratoControlPercent = load(kVibratoControl, 0.0f);
    s.vibratoRateHz = load(kVibratoRate, 5.5f);
    s.vibratoOnsetMs = load(kVibratoOnset, 180.0f);
    s.formantPreserve = load(kFormantPreserve, 1.0f) >= 0.5f;
    s.formantShiftSemitones = load(kFormantShift, 0.0f);
    s.transposeSemitones = load(kTranspose, 0.0f);
    s.referencePitchHz = load(kReferenceHz, 440.0f);
    s.inputGateDb = load(kInputGate, -38.0f);
    s.dryWetMix = load(kDryWetMix, 100.0f);
    s.outputGainDb = load(kOutputGain, 0.0f);
    s.sibilantGuardPercent = load(kSibilantGuard, 85.0f);
    s.midiTargetEnabled = load(kMidiTarget, 0.0f) >= 0.5f;
    s.harmonyEnabled = load(kHarmonyEnabled, 0.0f) >= 0.5f;
    s.harmonyMixPercent = load(kHarmonyMix, 35.0f);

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
