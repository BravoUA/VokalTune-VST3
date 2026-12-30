#pragma once

#include <JuceHeader.h>
#include <functional>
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
    struct LabeledKnob final : public juce::Component, public juce::SettableTooltipClient {
        LabeledKnob(const juce::String& titleText, const juce::String& suffixText,
                    bool large, vokaltune::VokalTuneLookAndFeel& lf,
                    std::function<juce::String(double)> customFormatter = {});
        void resized() override;
        void paint(juce::Graphics& g) override;

        juce::Slider slider;
        juce::String title;
        juce::String suffix;
        bool isLarge = false;
        vokaltune::VokalTuneLookAndFeel& lookAndFeelRef;
        std::function<juce::String(double)> formatter;
    };

    class CircularPitchDial final : public juce::Component, public juce::SettableTooltipClient {
    public:
        explicit CircularPitchDial(vokaltune::VokalTuneLookAndFeel& lf) : lf_(lf) {}
        void update(bool voiced, int targetMidi, float centErr, float inDb, float outDb,
                    bool bypassed, bool correctionOff);
        void paint(juce::Graphics& g) override;

    private:
        vokaltune::VokalTuneLookAndFeel& lf_;
        bool voiced_ = false;
        int targetMidi_ = 0;
        float centErr_ = 0.0f;
        float inDb_ = -60.0f;
        float outDb_ = -60.0f;
        bool bypassed_ = false;
        bool correctionOff_ = false;
    };

    class PianoScaleBar final : public juce::Component, public juce::SettableTooltipClient {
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

    class AraPitchGraphView final : public juce::Component, public juce::SettableTooltipClient {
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
    void updateToggleLabels();
    void setupTooltips();
    void setDefaultStatus(const juce::String& text);
    void updateHoverHint();

    VokalTuneAudioProcessor& processor_;
    vokaltune::VokalTuneLookAndFeel lookAndFeel_{true};
    juce::TooltipWindow tooltipWindow_{this, 350};
    juce::String defaultStatusText_;
    juce::String activeHoverHint_;
    bool graphMode_ = false;
    bool updatingScaleInternally_ = false;
    bool syncingLink_ = false;

    // Row 1: Top bar
    juce::Label brandLabel_;
    juce::Label modeBadge_;
    juce::TextButton qualityButton_{"Low-Lat"};
    juce::TextButton midiTargetButton_{"MIDI Target"};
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

    std::unique_ptr<LabeledKnob> formantShiftKnob_;
    std::unique_ptr<LabeledKnob> transposeKnob_;
    std::unique_ptr<LabeledKnob> refHzKnob_;
    std::unique_ptr<LabeledKnob> mixKnob_;
    std::unique_ptr<LabeledKnob> outputGainKnob_;

    // Row 3: Left panel (Speed, Tolerance, Transition, Link, Vibrato)
    juce::Label toleranceLabel_;
    std::unique_ptr<LabeledKnob> retuneKnob_;
    std::unique_ptr<LabeledKnob> tolCentsKnob_;
    std::unique_ptr<LabeledKnob> tolTimeKnob_;
    std::unique_ptr<LabeledKnob> noteTransitionKnob_;
    juce::TextButton linkButton_{"LINK"};

    juce::Label vibratoLabel_;
    juce::TextButton vibratoOnButton_{"ON"};
    juce::Slider vibratoSlider_;
    juce::Label vibratoReadout_;

    // Row 3: Center dial
    std::unique_ptr<CircularPitchDial> pitchDial_;

    // Row 3: Right panel (Correction ON/OFF + %, Formant mode)
    juce::Label correctionLabel_;
    juce::TextButton correctionOnButton_{"ON"};
    juce::Label correctionReadout_;
    std::unique_ptr<LabeledKnob> correctionKnob_;
    juce::Label formantModeLabel_;
    juce::TextButton formantModeButton_{"Corrected"};

    // Row 3 alternate: ARA Graph
    std::unique_ptr<AraPitchGraphView> araGraph_;
    juce::TextButton resetAraEditsButton_{"Reset Note Edits"};

    // Row 4: Expression & Harmony strip
    std::unique_ptr<LabeledKnob> flexKnob_;
    std::unique_ptr<LabeledKnob> humanizeKnob_;
    std::unique_ptr<LabeledKnob> sibilantGuardKnob_;
    std::unique_ptr<LabeledKnob> vibratoRateKnob_;
    std::unique_ptr<LabeledKnob> vibratoOnsetKnob_;
    juce::TextButton harmonyButton_{"Harmony Off"};
    std::unique_ptr<LabeledKnob> harmonyMixKnob_;
    juce::ComboBox harmonyV1Box_;
    juce::ComboBox harmonyV2Box_;

    // Row 5: Piano keyboard
    juce::Label statusLine_;
    std::unique_ptr<PianoScaleBar> piano_;

    // APVTS attachments (declared last so they are destroyed first)
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> qualityAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> midiTargetAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> bypassAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> keyAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> scaleAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> rangeAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> gateAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> formantShiftAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> transposeAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> refHzAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> mixAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> outputGainAtt_;

    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> retuneAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> tolCentsAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> tolTimeAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> noteTransitionAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> linkAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> vibratoOnAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> vibratoAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> correctionOnAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> correctionAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> formantModeAtt_;

    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> flexAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> humanizeAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> sibilantGuardAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> vibratoRateAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> vibratoOnsetAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> harmonyAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> harmonyMixAtt_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> harmonyV1Att_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> harmonyV2Att_;

    juce::Rectangle<int> leftPanelBounds_;
    juce::Rectangle<int> rightPanelBounds_;
    juce::Rectangle<int> row4Bounds_;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(VokalTuneAudioProcessorEditor)
};
