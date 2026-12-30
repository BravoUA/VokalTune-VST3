#pragma once

#include <JuceHeader.h>

namespace vokaltune {

struct StudioPalette {
    juce::Colour canvas;
    juce::Colour faceplateTop;
    juce::Colour faceplateBottom;
    juce::Colour barBg;
    juce::Colour recessedBg;
    juce::Colour border;
    juce::Colour borderStrong;
    juce::Colour text;
    juce::Colour textMuted;
    juce::Colour accent;
    juce::Colour accentHover;
    juce::Colour accentTextOn;
    juce::Colour accentSoft;
    juce::Colour secondary;
    juce::Colour secondarySoft;
    juce::Colour knobOuter;
    juce::Colour knobInner;
    juce::Colour knobTrack;
};

inline StudioPalette makeDarkPalette() noexcept {
    return {
        juce::Colour(0xFF161918), // canvas
        juce::Colour(0xFF262C2A), // faceplateTop
        juce::Colour(0xFF1E2321), // faceplateBottom
        juce::Colour(0xFF1A1E1D), // barBg
        juce::Colour(0xFF141716), // recessedBg
        juce::Colour(0xFF333A37), // border
        juce::Colour(0xFF424B47), // borderStrong
        juce::Colour(0xFFE4E7E5), // text
        juce::Colour(0xFF98A19C), // textMuted
        juce::Colour(0xFF84A89B), // accent (dusty sage)
        juce::Colour(0xFF96B7AB), // accentHover
        juce::Colour(0xFF151817), // accentTextOn
        juce::Colour(0x2484A89B), // accentSoft
        juce::Colour(0xFFC5A37A), // secondary (warm sand-ochre)
        juce::Colour(0x24C5A37A), // secondarySoft
        juce::Colour(0xFF2F3633), // knobOuter
        juce::Colour(0xFF202523), // knobInner
        juce::Colour(0xFF353D3A)  // knobTrack
    };
}

inline StudioPalette makeLightPalette() noexcept {
    return {
        juce::Colour(0xFFEAE7E1), // canvas
        juce::Colour(0xFFDCD8CF), // faceplateTop
        juce::Colour(0xFFD1CDC2), // faceplateBottom
        juce::Colour(0xFFE6E2DA), // barBg
        juce::Colour(0xFF1A1E1D), // recessedBg (OLED stays matte dark)
        juce::Colour(0xFFB5B0A3), // border
        juce::Colour(0xFF9C9688), // borderStrong
        juce::Colour(0xFF1E2220), // text (deep charcoal for crisp contrast)
        juce::Colour(0xFF474D4A), // textMuted (high contrast on warm stone)
        juce::Colour(0xFF3F6156), // accent (deep Nordic pine-teal)
        juce::Colour(0xFF324F46), // accentHover
        juce::Colour(0xFFF6F4EE), // accentTextOn
        juce::Colour(0xFFE3EBE8), // accentSoft
        juce::Colour(0xFF7E5D38), // secondary (rich muted ochre)
        juce::Colour(0xFFEFE8DD), // secondarySoft
        juce::Colour(0xFF3B413E), // knobOuter (anodized dark cap on stone plate)
        juce::Colour(0xFF2A2F2D), // knobInner
        juce::Colour(0xFFB5B0A4)  // knobTrack
    };
}

class VokalTuneLookAndFeel final : public juce::LookAndFeel_V4 {
public:
    explicit VokalTuneLookAndFeel(bool dark = true) {
        setDarkMode(dark);
    }

    void setDarkMode(bool dark) {
        isDark_ = dark;
        palette_ = dark ? makeDarkPalette() : makeLightPalette();
        setColourScheme(dark ? getDarkColourScheme() : getLightColourScheme());

        const juce::Colour controlBg = dark ? juce::Colour(0xFF232826) : juce::Colour(0xFFF5F3EE);
        const juce::Colour menuBg = dark ? juce::Colour(0xFF1D2120) : juce::Colour(0xFFF5F3EE);

        setColour(juce::ComboBox::backgroundColourId, dark ? palette_.recessedBg : controlBg);
        setColour(juce::ComboBox::textColourId, palette_.text);
        setColour(juce::ComboBox::outlineColourId, palette_.border);
        setColour(juce::ComboBox::focusedOutlineColourId, palette_.accent);
        setColour(juce::ComboBox::arrowColourId, palette_.textMuted);
        setColour(juce::ComboBox::buttonColourId, dark ? palette_.recessedBg : controlBg);

        setColour(juce::PopupMenu::backgroundColourId, menuBg);
        setColour(juce::PopupMenu::textColourId, palette_.text);
        setColour(juce::PopupMenu::headerTextColourId, palette_.textMuted);
        setColour(juce::PopupMenu::highlightedBackgroundColourId, palette_.accent);
        setColour(juce::PopupMenu::highlightedTextColourId, palette_.accentTextOn);

        setColour(juce::TextButton::buttonColourId, controlBg);
        setColour(juce::TextButton::buttonOnColourId, palette_.accent);
        setColour(juce::TextButton::textColourOffId, palette_.text);
        setColour(juce::TextButton::textColourOnId, palette_.accentTextOn);

        setColour(juce::Label::textColourId, palette_.text);
        setColour(juce::Label::textWhenEditingColourId, palette_.text);
        setColour(juce::Label::backgroundColourId, juce::Colours::transparentBlack);

        setColour(juce::TextEditor::textColourId, palette_.text);
        setColour(juce::TextEditor::backgroundColourId, controlBg);
        setColour(juce::TextEditor::outlineColourId, palette_.border);

        setColour(juce::Slider::textBoxTextColourId, palette_.text);
        setColour(juce::Slider::textBoxBackgroundColourId, controlBg);
        setColour(juce::Slider::textBoxOutlineColourId, palette_.border);

        setColour(juce::TooltipWindow::backgroundColourId, menuBg);
        setColour(juce::TooltipWindow::textColourId, palette_.text);
        setColour(juce::TooltipWindow::outlineColourId, palette_.borderStrong);
    }

    bool isDark() const noexcept { return isDark_; }
    const StudioPalette& palette() const noexcept { return palette_; }

    void drawRotarySlider(juce::Graphics& g, int x, int y, int width, int height,
                          float sliderPosProportional, float rotaryStartAngle,
                          float rotaryEndAngle, juce::Slider& slider) override {
        const auto bounds = juce::Rectangle<float>(static_cast<float>(x), static_cast<float>(y),
                                                   static_cast<float>(width), static_cast<float>(height)).reduced(4.0f);
        const float radius = juce::jmin(bounds.getWidth(), bounds.getHeight()) * 0.5f;
        const float cx = bounds.getCentreX();
        const float cy = bounds.getCentreY();
        const float arcRadius = radius - 3.0f;
        const float lineW = radius > 34.0f ? 3.5f : 2.6f;
        const float angle = rotaryStartAngle + sliderPosProportional * (rotaryEndAngle - rotaryStartAngle);

        // Background track arc
        juce::Path bgArc;
        bgArc.addCentredArc(cx, cy, arcRadius, arcRadius, 0.0f, rotaryStartAngle, rotaryEndAngle, true);
        g.setColour(palette_.knobTrack);
        g.strokePath(bgArc, juce::PathStrokeType(lineW, juce::PathStrokeType::curved, juce::PathStrokeType::rounded));

        // Active value arc (bipolar if minimum < 0 < maximum)
        const bool bipolar = slider.getMinimum() < -0.01 && slider.getMaximum() > 0.01;
        const float zeroProp = bipolar
            ? static_cast<float>((0.0 - slider.getMinimum()) / (slider.getMaximum() - slider.getMinimum()))
            : 0.0f;
        const float startA = rotaryStartAngle + zeroProp * (rotaryEndAngle - rotaryStartAngle);
        const float a0 = juce::jmin(startA, angle);
        const float a1 = juce::jmax(startA, angle);

        if (a1 - a0 > 0.01f) {
            juce::Path valArc;
            valArc.addCentredArc(cx, cy, arcRadius, arcRadius, 0.0f, a0, a1, true);
            const bool isNegative = bipolar && sliderPosProportional < zeroProp;
            g.setColour(isNegative ? palette_.secondary : palette_.accent);
            g.strokePath(valArc, juce::PathStrokeType(lineW, juce::PathStrokeType::curved, juce::PathStrokeType::rounded));
        }

        // Anodized knob body
        const float bodyR = radius - 9.0f;
        if (bodyR > 4.0f) {
            const juce::Rectangle<float> body(cx - bodyR, cy - bodyR, bodyR * 2.0f, bodyR * 2.0f);
            juce::ColourGradient grad(palette_.knobOuter, cx, body.getY(),
                                      palette_.knobInner, cx, body.getBottom(), false);
            g.setGradientFill(grad);
            g.fillEllipse(body);

            g.setColour(juce::Colour(0x55000000));
            g.drawEllipse(body, 1.2f);
            g.setColour(juce::Colour(0x1EFFFFFF));
            g.drawEllipse(body.reduced(1.4f), 0.8f);

            // Indicator line
            const float indLen = bodyR * 0.42f;
            const float sinA = std::sin(angle);
            const float cosA = -std::cos(angle);
            const float r0 = bodyR * 0.36f;
            const float r1 = bodyR - 3.0f;
            g.setColour(juce::Colour(0xFFE6E9E7));
            g.drawLine(cx + sinA * r0, cy + cosA * r0, cx + sinA * r1, cy + cosA * r1,
                       radius > 34.0f ? 2.4f : 1.9f);
            juce::ignoreUnused(indLen);
        }
    }

    void drawButtonBackground(juce::Graphics& g, juce::Button& button,
                              const juce::Colour& backgroundColour,
                              bool shouldDrawButtonAsHighlighted,
                              bool shouldDrawButtonAsDown) override {
        auto bounds = button.getLocalBounds().toFloat().reduced(0.5f);
        auto fill = backgroundColour;
        if (shouldDrawButtonAsDown) fill = fill.darker(0.12f);
        else if (shouldDrawButtonAsHighlighted) fill = isDark_ ? fill.brighter(0.08f) : fill.darker(0.06f);

        g.setColour(fill);
        g.fillRoundedRectangle(bounds, 5.0f);
        g.setColour(button.getToggleState() ? palette_.accent : palette_.border);
        g.drawRoundedRectangle(bounds, 5.0f, 1.0f);
    }

private:
    bool isDark_ = true;
    StudioPalette palette_ = makeDarkPalette();
};

} // namespace vokaltune
