#pragma once

#include <JuceHeader.h>
#include "AraModel.h"
#include "PluginParameters.h"
#include "VocalDsp.h"

class VokalTuneAudioProcessor final : public juce::AudioProcessor
#if JucePlugin_Enable_ARA
    , public juce::AudioProcessorARAExtension
#endif
    , private juce::AudioProcessorValueTreeState::Listener
{
public:
    VokalTuneAudioProcessor();
    ~VokalTuneAudioProcessor() override;

    void prepareToPlay(double sampleRate, int samplesPerBlock) override;
    void releaseResources() override;

    bool isBusesLayoutSupported(const BusesLayout& layouts) const override;
    void processBlock(juce::AudioBuffer<float>&, juce::MidiBuffer&) noexcept override;

    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override { return true; }

    const juce::String getName() const override { return JucePlugin_Name; }
    bool acceptsMidi() const override { return true; }
    bool producesMidi() const override { return false; }
    bool isMidiEffect() const override { return false; }
    double getTailLengthSeconds() const override;

    int getNumPrograms() override;
    int getCurrentProgram() override { return currentProgram_; }
    void setCurrentProgram(int index) override;
    const juce::String getProgramName(int index) override;
    void changeProgramName(int, const juce::String&) override {}

    void getStateInformation(juce::MemoryBlock& destData) override;
    void setStateInformation(const void* data, int sizeInBytes) override;

    juce::AudioProcessorValueTreeState apvts;

    vokaltune::AtomicTelemetry& getActiveTelemetry() noexcept;
    bool hasAraBinding() const noexcept;
    bool isPlaybackOnly() const noexcept;
    void notifyEditorOpened() noexcept;
    void notifyEditorClosed() noexcept;

#if JucePlugin_Enable_ARA
    vokaltune::VokalTuneDocumentController* getVokalTuneDocumentController() const noexcept;
#endif

    void syncParametersToAra(bool fromEditorOrUser = false) noexcept;
    void applyFactoryPreset(int index);

private:
    void parameterChanged(const juce::String& parameterID, float newValue) override;

    vokaltune::VocalTunerEngine realtimeEngine_;
    vokaltune::AtomicTelemetry localTelemetry_;
    std::atomic<int> activeEditorCount_{0};
    int currentProgram_ = 0;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(VokalTuneAudioProcessor)
};
