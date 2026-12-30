#include "PluginProcessor.h"
#include "PluginEditor.h"

namespace {

struct FactoryPresetDef {
    const char* name;
    float retuneMs;
    float transitionMs;
    float flexPct;
    float humanizePct;
    float vibratoPct;
    float mixPct;
    bool setChromatic;
};

constexpr FactoryPresetDef kFactoryPresets[] = {
    {"Modern Pop (Balanced)", 18.0f, 40.0f, 30.0f, 25.0f, 0.0f, 100.0f, false},
    {"Smooth Modern (0.1/136)", 0.1f, 136.2f, 0.0f, 0.0f, 0.0f, 100.0f, false},
    {"Classic Hard (0.1 ms)", 0.1f, 0.1f, 0.0f, 0.0f, -85.0f, 100.0f, false},
    {"Transparent (Natural)", 55.0f, 95.0f, 65.0f, 60.0f, 0.0f, 92.0f, false},
    {"R&B / Soul (+Vibrato)", 14.0f, 65.0f, 45.0f, 35.0f, 45.0f, 100.0f, false},
    {"Acapella (Chromatic)", 16.0f, 45.0f, 35.0f, 20.0f, -25.0f, 100.0f, true}
};

void setParamDenorm(juce::AudioProcessorValueTreeState& apvts, const char* id, float value) {
    if (auto* p = apvts.getParameter(id)) {
        p->setValueNotifyingHost(p->convertTo0to1(value));
    }
}

const char* const kListenedParamIds[] = {
    vokaltune::params::kBypass,
    vokaltune::params::kInputType,
    vokaltune::params::kRootNote,
    vokaltune::params::kScaleIndex,
    vokaltune::params::kCorrectionEnabled,
    vokaltune::params::kCorrectionPercent,
    vokaltune::params::kRetuneSpeed,
    vokaltune::params::kNoteTransition,
    vokaltune::params::kToleranceCents,
    vokaltune::params::kToleranceTime,
    vokaltune::params::kLinkSpeedTransition,
    vokaltune::params::kFlexTune,
    vokaltune::params::kHumanize,
    vokaltune::params::kVibratoEnabled,
    vokaltune::params::kVibratoControl,
    vokaltune::params::kVibratoRate,
    vokaltune::params::kVibratoOnset,
    vokaltune::params::kFormantPreserve,
    vokaltune::params::kFormantShift,
    vokaltune::params::kTranspose,
    vokaltune::params::kReferenceHz,
    vokaltune::params::kInputGate,
    vokaltune::params::kDryWetMix,
    vokaltune::params::kOutputGain,
    vokaltune::params::kSibilantGuard,
    vokaltune::params::kMidiTarget,
    vokaltune::params::kHarmonyEnabled,
    vokaltune::params::kHarmonyMix,
    vokaltune::params::kHarmonyDegree1,
    vokaltune::params::kHarmonyDegree2,
    vokaltune::params::kQualityMode
};

} // namespace

VokalTuneAudioProcessor::VokalTuneAudioProcessor()
    : AudioProcessor(BusesProperties()
                         .withInput("Input", juce::AudioChannelSet::stereo(), true)
                         .withOutput("Output", juce::AudioChannelSet::stereo(), true)),
      apvts(*this, nullptr, "VOKALTUNE_STATE", vokaltune::params::createLayout()) {
    for (const char* id : kListenedParamIds) {
        apvts.addParameterListener(id, this);
    }
    for (int pc = 0; pc < 12; ++pc) {
        apvts.addParameterListener(vokaltune::params::noteParamId(pc), this);
    }
}

VokalTuneAudioProcessor::~VokalTuneAudioProcessor() {
    for (const char* id : kListenedParamIds) {
        apvts.removeParameterListener(id, this);
    }
    for (int pc = 0; pc < 12; ++pc) {
        apvts.removeParameterListener(vokaltune::params::noteParamId(pc), this);
    }
}

void VokalTuneAudioProcessor::parameterChanged(const juce::String&, float) {
    const bool fromEditorOrUser = !isPlaybackOnly() || activeEditorCount_.load(std::memory_order_relaxed) > 0;
    syncParametersToAra(fromEditorOrUser);
}

void VokalTuneAudioProcessor::prepareToPlay(double sampleRate, int samplesPerBlock) {
    realtimeEngine_.prepare(sampleRate, juce::jmax(1, getTotalNumOutputChannels()));
    setLatencySamples(realtimeEngine_.latencySamples());
    syncParametersToAra(false);

#if JucePlugin_Enable_ARA
    prepareToPlayForARA(sampleRate, samplesPerBlock, getMainBusNumOutputChannels(), getProcessingPrecision());
#else
    juce::ignoreUnused(samplesPerBlock);
#endif
}

void VokalTuneAudioProcessor::releaseResources() {
    realtimeEngine_.reset();
#if JucePlugin_Enable_ARA
    releaseResourcesForARA();
#endif
}

bool VokalTuneAudioProcessor::isBusesLayoutSupported(const BusesLayout& layouts) const {
    const auto& out = layouts.getMainOutputChannelSet();
    if (out != juce::AudioChannelSet::mono() && out != juce::AudioChannelSet::stereo()) {
        return false;
    }
    if (layouts.getMainInputChannelSet() != out) {
        return false;
    }
    return true;
}

double VokalTuneAudioProcessor::getTailLengthSeconds() const {
#if JucePlugin_Enable_ARA
    double tail = 0.0;
    if (getTailLengthSecondsForARA(tail)) return tail;
#endif
    return 0.04;
}

void VokalTuneAudioProcessor::processBlock(juce::AudioBuffer<float>& buffer,
                                           juce::MidiBuffer& midiMessages) noexcept {
    juce::ScopedNoDenormals noDenormals;

    for (const auto metadata : midiMessages) {
        const auto msg = metadata.getMessage();
        if (msg.isNoteOn()) {
            realtimeEngine_.setMidiTargetNote(msg.getNoteNumber());
        } else if (msg.isNoteOff() || msg.isAllNotesOff() || msg.isAllSoundOff()) {
            realtimeEngine_.setMidiTargetNote(-1);
        }
    }

    const int totalIn = getTotalNumInputChannels();
    const int totalOut = getTotalNumOutputChannels();
    for (int ch = totalIn; ch < totalOut; ++ch) {
        buffer.clear(ch, 0, buffer.getNumSamples());
    }

    const auto snapshot = vokaltune::params::readSnapshot(apvts);

#if JucePlugin_Enable_ARA
    if (auto* dc = getVokalTuneDocumentController()) {
        // Never overwrite editor-owned ARA2 parameters from a PlaybackRenderer processBlock!
        if (!dc->hasAnyParams.load(std::memory_order_acquire)) {
            dc->updateSharedParams(snapshot, false);
        }
    }
    const auto rtMode = isNonRealtime() ? juce::AudioProcessor::Realtime::no
                                        : juce::AudioProcessor::Realtime::yes;
    if (processBlockForARA(buffer, rtMode, getPlayHead())) {
        return;
    }
#endif

    realtimeEngine_.processBlock(
        buffer.getArrayOfWritePointers(),
        juce::jmin(buffer.getNumChannels(), juce::jmax(1, totalOut)),
        buffer.getNumSamples(),
        snapshot,
        &getActiveTelemetry());
}

bool VokalTuneAudioProcessor::hasAraBinding() const noexcept {
#if JucePlugin_Enable_ARA
    return isPlaybackRenderer() || isEditorRenderer() || isEditorView();
#else
    return false;
#endif
}

bool VokalTuneAudioProcessor::isPlaybackOnly() const noexcept {
#if JucePlugin_Enable_ARA
    return isPlaybackRenderer() && !isEditorView() && !isEditorRenderer();
#else
    return false;
#endif
}

void VokalTuneAudioProcessor::notifyEditorOpened() noexcept {
    activeEditorCount_.fetch_add(1, std::memory_order_relaxed);
    syncParametersToAra(true);
}

void VokalTuneAudioProcessor::notifyEditorClosed() noexcept {
    activeEditorCount_.fetch_sub(1, std::memory_order_relaxed);
}

#if JucePlugin_Enable_ARA
vokaltune::VokalTuneDocumentController* VokalTuneAudioProcessor::getVokalTuneDocumentController() const noexcept {
    ARA::PlugIn::DocumentController* raw = nullptr;
    if (auto* pr = getPlaybackRenderer()) raw = pr->getDocumentController();
    else if (auto* ev = getEditorView()) raw = ev->getDocumentController();
    else if (auto* er = getEditorRenderer()) raw = er->getDocumentController();
    if (raw == nullptr) return nullptr;
    return juce::ARADocumentControllerSpecialisation::getSpecialisedDocumentController<vokaltune::VokalTuneDocumentController>(raw);
}
#endif

vokaltune::AtomicTelemetry& VokalTuneAudioProcessor::getActiveTelemetry() noexcept {
#if JucePlugin_Enable_ARA
    if (auto* dc = getVokalTuneDocumentController()) {
        if (isPlaybackRenderer() || isEditorView()) {
            return dc->sharedTelemetry;
        }
    }
#endif
    return localTelemetry_;
}

void VokalTuneAudioProcessor::syncParametersToAra(bool fromEditorOrUser) noexcept {
#if JucePlugin_Enable_ARA
    if (auto* dc = getVokalTuneDocumentController()) {
        const bool authoritative = fromEditorOrUser && (!isPlaybackOnly() || activeEditorCount_.load(std::memory_order_relaxed) > 0);
        dc->updateSharedParams(vokaltune::params::readSnapshot(apvts), authoritative);
    }
#else
    juce::ignoreUnused(fromEditorOrUser);
#endif
}

int VokalTuneAudioProcessor::getNumPrograms() {
    return static_cast<int>(std::size(kFactoryPresets));
}

void VokalTuneAudioProcessor::setCurrentProgram(int index) {
    applyFactoryPreset(index);
}

const juce::String VokalTuneAudioProcessor::getProgramName(int index) {
    const int safe = juce::jlimit(0, getNumPrograms() - 1, index);
    return kFactoryPresets[safe].name;
}

void VokalTuneAudioProcessor::applyFactoryPreset(int index) {
    const int safe = juce::jlimit(0, getNumPrograms() - 1, index);
    currentProgram_ = safe;
    const auto& p = kFactoryPresets[safe];
    setParamDenorm(apvts, vokaltune::params::kCorrectionEnabled, 1.0f);
    setParamDenorm(apvts, vokaltune::params::kCorrectionPercent, 100.0f);
    setParamDenorm(apvts, vokaltune::params::kLinkSpeedTransition, 0.0f);
    setParamDenorm(apvts, vokaltune::params::kRetuneSpeed, p.retuneMs);
    setParamDenorm(apvts, vokaltune::params::kNoteTransition, p.transitionMs);
    setParamDenorm(apvts, vokaltune::params::kToleranceCents, 0.0f);
    setParamDenorm(apvts, vokaltune::params::kToleranceTime, 0.0f);
    setParamDenorm(apvts, vokaltune::params::kFlexTune, p.flexPct);
    setParamDenorm(apvts, vokaltune::params::kHumanize, p.humanizePct);
    setParamDenorm(apvts, vokaltune::params::kVibratoEnabled, 1.0f);
    setParamDenorm(apvts, vokaltune::params::kVibratoControl, p.vibratoPct);
    setParamDenorm(apvts, vokaltune::params::kDryWetMix, p.mixPct);
    setParamDenorm(apvts, vokaltune::params::kFormantPreserve, 1.0f);
    if (p.setChromatic) {
        setParamDenorm(apvts, vokaltune::params::kScaleIndex, 0.0f);
        vokaltune::params::applyScaleMaskToApvts(apvts, 0x0FFFu);
    }
    syncParametersToAra(!isPlaybackOnly() || activeEditorCount_.load(std::memory_order_relaxed) > 0);
}

void VokalTuneAudioProcessor::getStateInformation(juce::MemoryBlock& destData) {
    const auto state = apvts.copyState();
    if (auto xml = state.createXml()) {
        copyXmlToBinary(*xml, destData);
    }
}

void VokalTuneAudioProcessor::setStateInformation(const void* data, int sizeInBytes) {
    if (auto xml = getXmlFromBinary(data, sizeInBytes)) {
        if (xml->hasTagName(apvts.state.getType())) {
            apvts.replaceState(juce::ValueTree::fromXml(*xml));
            syncParametersToAra(!isPlaybackOnly() || activeEditorCount_.load(std::memory_order_relaxed) > 0);
        }
    }
}

juce::AudioProcessorEditor* VokalTuneAudioProcessor::createEditor() {
    return new VokalTuneAudioProcessorEditor(*this);
}

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() {
    return new VokalTuneAudioProcessor();
}

#if JucePlugin_Enable_ARA
const ARA::ARAFactory* JUCE_CALLTYPE createARAFactory() {
    return juce::ARADocumentControllerSpecialisation::createARAFactory<vokaltune::VokalTuneDocumentController>();
}
#endif
