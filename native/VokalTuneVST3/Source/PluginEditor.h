#pragma once

#include <JuceHeader.h>
#include <memory>
#include "PluginLookAndFeel.h"
#include "PluginProcessor.h"

class VokalTuneAudioProcessorEditor final : public juce::AudioProcessorEditor
#if JucePlugin_Enable_ARA
    , public juce::AudioProcessorEditorARAExtension
#endif
    , private juce::Timer
{
public:
    explicit VokalTuneAudioProcessorEditor(VokalTuneAudioProcessor& processor);
    ~VokalTuneAudioProcessorEditor() override;

    void paint(juce::Graphics& g) override;
    void resized() override;

private:
    struct LabeledKnob final : public juce::Component {
        LabeledKnob(const juce::String& titleText, const juce::String& suffixText,
                    bool large, vokaltune::VokalTuneLookAndFeel& lf);
        void resized() override;
        void paint(juce::Graphics& g) override;

        juce::Slider slider;
        juce::String title;
        juce::String suffix;
        bool isLarge = false;
        vokaltune::VokalTuneLookAndFeel& lookAndFeelRef;
    };

    class CircularPitchDial final : public juce::Component {
    public:
        explicit CircularPitchDial(vokaltune::VokalTuneLookAndFeel& lf) : lf_(lf) {}
        void update(bool voiced, int targetMidi, float centErr, float inDb, float outDb, bool bypassed);
        void paint(juce::Graphics& g) override;

    private:
        vokaltune::VokalTuneLookAndFeel& lf_;
        bool voiced_ = false;
        int targetMidi_ = 0;
        float centErr_ = 0.0f;
        float inDb_ = -60.0f;
        float outDb_ = -60.0f;
        bool bypassed_ = false;
    };

    class PianoScaleBar final : public juce::Component {
    public:
        PianoScaleBar(juce::AudioProcessorValueTreeState& apvtsIn, vokaltune::VokalTuneLookAndFeel& lf);
        void setLiveState(int activeMidi, int rootNote, int rangeIdx);
        void paint(juce::Graphics& g) override;
        void mouseDown(const juce::MouseEvent& e) override;

    private:
        static constexpr int kStartMidi = 36; // C2
        static constexpr int kNumKeys = 48;   // 4 octaves (C2..B5)
        static bool isBlackKey(int pc) noexcept;
        juce::Rectangle<float> getKeyRect(int midiNote) const;

        juce::AudioProcessorValueTreeState& apvts_;
        vokaltune::VokalTuneLookAndFeel& lf_;
        int activeMidi_ = 0;
        int rootNote_ = 9;
        int rangeIdx_ = 1;
    };

    class AraPitchGraphView final : public juce::Component {
    public:
        AraPitchGraphView(VokalTuneAudioProcessor& proc, vokaltune::VokalTuneLookAndFeel& lf);
        void refreshFromAra();
        void paint(juce::Graphics& g) override;
        void mouseDown(const juce::MouseEvent& e) override;
        void mouseDrag(const juce::MouseEvent& e) override;
        void mouseUp(const juce::MouseEvent& e) override;
        void mouseDoubleClick(const juce::MouseEvent& e) override;
        void resetAllEdits();

    private:
        int findNoteAt(juce::Point<float> pt) const;
        float midiToY(float midi) const;
        float yToMidi(float y) const;
        float sampleToX(int64_t sample) const;

        VokalTuneAudioProcessor& proc_;
        vokaltune::VokalTuneLookAndFeel& lf_;
        std::shared_ptr<const vokaltune::OfflineAnalysisResult> cachedAnalysis_;
        uint32_t lastAnalysisRev_ = 0;
        int draggedNote_ = -1;
        float dragStartOffset_ = 0.0f;
        float dragStartY_ = 0.0f;
        bool isAraAttached_ = false;
        bool isAnalyzing_ = false;
        float minMidi_ = 48.0f;
        float maxMidi_ = 80.0f;
        int64_t totalSamples_ = 48000;
    };

    void timerCallback() override;
    void applyViewMode(bool graphMode);
    void runAutoKey();
    void updateThemeColours();

    VokalTuneAudioProcessor& processor_;
    vokaltune::VokalTuneLookAndFeel lookAndFeel_{true};
    bool graphMode_ = false;
    bool updatingScaleInternally_ = false;

    // Top bar
    juce::Label brandLabel_;
    juce::Label modeBadge_;
    juce::TextButton themeButton_{"Light"};
    juce::TextButton bypassButton_{"Active"};

    // Row 2: key/scale, preset OLED, mode tabs, mini knobs
    std::unique_ptr<LabeledKnob> gateKnob_;
    juce::ComboBox keyBox_;
    juce::ComboBox scaleBox_;
    juce::ComboBox rangeBox_;
    juce::TextButton autoKeyButton_{"Auto Key"};

    juce::ComboBox presetBox_;
    juce::TextButton autoModeButton_{"Auto Mode"};
    juce::TextButton graphModeButton_{"Graph (ARA)"};

    std::unique_ptr<LabeledKnob> formantKnob_;
    std::unique_ptr<LabeledKnob> transposeKnob_;
    std::unique_ptr<LabeledKnob> refHzKnob_;
    std::unique_ptr<LabeledKnob> mixKnob_;

    // Row 3: Auto mode main knobs + central dial, or ARA graph
    std::unique_ptr<LabeledKnob> retuneKnob_;
    std::unique_ptr<LabeledKnob> flexKnob_;
    std::unique_ptr<LabeledKnob> vibratoKnob_;
    std::unique_ptr<LabeledKnob> humanizeKnob_;
    std::unique_ptr<CircularPitchDial> pitchDial_;
    std::unique_ptr<AraPitchGraphView> araGraph_;
    juce::TextButton resetAraEditsButton_{"Reset Note Edits"};

    // Row 4: Piano keyboard
    juce::Label statusLine_;
    std::unique_ptr<PianoScaleBar> piano_;

    // APVTS attachments
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> bypassAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> keyAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> scaleAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> rangeAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> gateAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> formantAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> transposeAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> refHzAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> mixAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> retuneAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> flexAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> vibratoAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> humanizeAtt_;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(VokalTuneAudioProcessorEditor)
};
