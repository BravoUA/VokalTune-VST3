#include "PluginEditor.h"
#include "DefaultPreset.h"
#include "PluginParameters.h"

#include <cmath>
#include <vector>

namespace {

#if JucePlugin_Enable_ARA
std::pair<vokaltune::VokalTuneAudioSource*, vokaltune::VokalTuneAudioModification*>
findPrimaryAraTargets(VokalTuneAudioProcessor& proc) {
    if (auto* pr = proc.getPlaybackRenderer()) {
        for (const auto* region : pr->getPlaybackRegions()) {
            if (auto* mod = region->getAudioModification<vokaltune::VokalTuneAudioModification>()) {
                if (auto* src = mod->getAudioSource<vokaltune::VokalTuneAudioSource>()) {
                    return {src, mod};
                }
            }
        }
    }
    auto* dc = proc.getVokalTuneDocumentController();
    if (dc == nullptr) return {nullptr, nullptr};
    auto* doc = dc->getDocument();
    if (doc == nullptr) return {nullptr, nullptr};
    const auto& sources = doc->getAudioSources<vokaltune::VokalTuneAudioSource>();
    if (sources.empty()) return {nullptr, nullptr};
    auto* src = sources.front();
    const auto& mods = src->getAudioModifications<vokaltune::VokalTuneAudioModification>();
    auto* mod = mods.empty() ? nullptr : mods.front();
    return {src, mod};
}
#endif

} // namespace

//==============================================================================
// LabeledKnob
//==============================================================================
VokalTuneAudioProcessorEditor::LabeledKnob::LabeledKnob(
    const juce::String& titleText, const juce::String& suffixText,
    bool large, vokaltune::VokalTuneLookAndFeel& lf,
    std::function<juce::String(double)> customFormatter)
    : title(titleText), suffix(suffixText), isLarge(large),
      lookAndFeelRef(lf), formatter(std::move(customFormatter)) {
    slider.setSliderStyle(juce::Slider::RotaryVerticalDrag);
    slider.setTextBoxStyle(juce::Slider::NoTextBox, false, 0, 0);
    slider.setRotaryParameters(juce::MathConstants<float>::pi * 1.25f,
                               juce::MathConstants<float>::pi * 2.75f, true);
    slider.onValueChange = [this] { repaint(); };
    addAndMakeVisible(slider);
}

void VokalTuneAudioProcessorEditor::LabeledKnob::resized() {
    auto r = getLocalBounds();
    r.removeFromTop(16);
    r.removeFromBottom(16);
    const int side = juce::jmin(r.getWidth(), r.getHeight());
    slider.setBounds(r.withSizeKeepingCentre(side, side));
}

void VokalTuneAudioProcessorEditor::LabeledKnob::paint(juce::Graphics& g) {
    const auto& pal = lookAndFeelRef.palette();
    auto r = getLocalBounds();

    g.setColour(pal.textMuted);
    g.setFont(juce::Font(juce::FontOptions(isLarge ? 11.0f : 9.8f, juce::Font::bold)));
    g.drawText(title, r.removeFromTop(16), juce::Justification::centred, true);

    const double v = slider.getValue();
    juce::String valStr;
    if (formatter) {
        valStr = formatter(v);
    } else {
        const bool showSign = slider.getMinimum() < -0.01 && v > 0.01;
        const int decimals = (slider.getInterval() > 0.0 && slider.getInterval() < 0.99) ? 1 : 0;
        valStr = (showSign ? "+" : "") + juce::String(v, decimals) + suffix;
    }

    g.setColour(pal.text);
    g.setFont(juce::Font(juce::FontOptions(juce::Font::getDefaultMonospacedFontName(),
                                           isLarge ? 11.0f : 9.8f, juce::Font::bold)));
    g.drawText(valStr, r.removeFromBottom(16), juce::Justification::centred, true);
}

//==============================================================================
// CircularPitchDial
//==============================================================================
void VokalTuneAudioProcessorEditor::CircularPitchDial::update(
    bool voiced, int targetMidi, float centErr, float inDb, float outDb,
    bool bypassed, bool correctionOff) {
    voiced_ = voiced;
    targetMidi_ = targetMidi;
    centErr_ = centErr;
    inDb_ = inDb;
    outDb_ = outDb;
    bypassed_ = bypassed;
    correctionOff_ = correctionOff;
    repaint();
}

void VokalTuneAudioProcessorEditor::CircularPitchDial::paint(juce::Graphics& g) {
    const auto& pal = lf_.palette();
    auto bounds = getLocalBounds().toFloat().reduced(2.0f);

    const float meterBarW = 13.0f;
    const float meterColW = 28.0f;
    auto drawMeter = [&](juce::Rectangle<float> area, float db, const char* label, juce::Colour fill) {
        g.setColour(pal.textMuted);
        g.setFont(juce::Font(juce::FontOptions(juce::Font::getDefaultMonospacedFontName(), 9.0f, juce::Font::bold)));
        g.drawText(label, area.removeFromTop(14.0f), juce::Justification::centred, false);

        auto track = area.withSizeKeepingCentre(meterBarW, area.getHeight()).reduced(2.0f, 4.0f);
        g.setColour(juce::Colour(0xFF141716));
        g.fillRoundedRectangle(track, 3.0f);
        g.setColour(juce::Colour(0xFF303634));
        g.drawRoundedRectangle(track, 3.0f, 1.0f);

        const float norm = juce::jlimit(0.0f, 1.0f, (db + 60.0f) / 60.0f);
        const float h = track.getHeight() * norm;
        if (h > 1.0f) {
            auto bar = track.withTop(track.getBottom() - h);
            g.setColour(fill);
            g.fillRoundedRectangle(bar.reduced(1.0f, 0.5f), 2.0f);
        }
    };

    auto leftArea = bounds.removeFromLeft(meterColW).withSizeKeepingCentre(meterColW, bounds.getHeight() * 0.78f);
    auto rightArea = bounds.removeFromRight(meterColW).withSizeKeepingCentre(meterColW, bounds.getHeight() * 0.78f);
    drawMeter(leftArea, inDb_, "IN", pal.secondary);
    drawMeter(rightArea, outDb_, "OUT", (bypassed_ || correctionOff_) ? pal.secondary : pal.accent);

    const float diam = juce::jmin(bounds.getWidth(), bounds.getHeight()) - 6.0f;
    auto dial = bounds.withSizeKeepingCentre(diam, diam);
    const float cx = dial.getCentreX();
    const float cy = dial.getCentreY();
    const float r = diam * 0.5f;

    g.setColour(juce::Colour(0xFF141716));
    g.fillEllipse(dial);
    g.setColour(juce::Colour(0xFF323936));
    g.drawEllipse(dial, 2.0f);

    constexpr int kSegs = 48;
    const float startA = juce::MathConstants<float>::pi * 1.22f;
    const float endA = juce::MathConstants<float>::pi * 2.78f;
    const float activeNorm = juce::jlimit(-1.0f, 1.0f, centErr_ / 100.0f);
    const int centerIdx = kSegs / 2;
    const int activeIdx = centerIdx + static_cast<int>(std::lround(activeNorm * centerIdx));

    for (int i = 0; i <= kSegs; ++i) {
        const float t = static_cast<float>(i) / static_cast<float>(kSegs);
        const float a = startA + t * (endA - startA);
        const float sinA = std::sin(a);
        const float cosA = -std::cos(a);
        const bool isCenter = (i == centerIdx);
        const bool lit = voiced_ && ((i >= juce::jmin(centerIdx, activeIdx)) && (i <= juce::jmax(centerIdx, activeIdx)));

        juce::Colour c(0xFF2B312F);
        if (isCenter) c = voiced_ ? juce::Colour(0xFFE4E7E5) : juce::Colour(0xFF56605C);
        else if (lit) c = (bypassed_ || correctionOff_) ? juce::Colour(0xFFC5A37A)
                                                        : (std::abs(i - centerIdx) <= 3 ? juce::Colour(0xFF9EBFAF) : juce::Colour(0xFF84A89B));

        const float rIn = r * (isCenter ? 0.68f : 0.74f);
        const float rOut = r * 0.89f;
        g.setColour(c);
        g.drawLine(cx + sinA * rIn, cy + cosA * rIn, cx + sinA * rOut, cy + cosA * rOut, isCenter ? 2.2f : 1.7f);
    }

    const juce::String noteStr = voiced_ ? vokaltune::params::midiToNoteLabel(targetMidi_) : "--";
    g.setColour(voiced_ ? ((bypassed_ || correctionOff_) ? juce::Colour(0xFFC5A37A) : juce::Colour(0xFF9EBFAF))
                        : juce::Colour(0xFF5A635F));
    g.setFont(juce::Font(juce::FontOptions(r * 0.45f, juce::Font::bold)));
    g.drawText(noteStr, dial.withHeight(r * 0.88f).withCentre({cx, cy - r * 0.04f}), juce::Justification::centred);

    const juce::String centStr = bypassed_
        ? "BYPASS"
        : (correctionOff_ ? "CORR OFF"
                          : (voiced_ ? ((centErr_ > 0.05f ? "+" : "") + juce::String(centErr_, 1) + " c") : "READY"));
    g.setColour(juce::Colour(0xFF98A19C));
    g.setFont(juce::Font(juce::FontOptions(juce::Font::getDefaultMonospacedFontName(), 10.5f, juce::Font::bold)));
    g.drawText(centStr, juce::Rectangle<float>(cx - 48.0f, cy + r * 0.34f, 96.0f, 18.0f), juce::Justification::centred);
}

//==============================================================================
// PianoScaleBar
//==============================================================================
VokalTuneAudioProcessorEditor::PianoScaleBar::PianoScaleBar(
    juce::AudioProcessorValueTreeState& apvtsIn, vokaltune::VokalTuneLookAndFeel& lf)
    : apvts_(apvtsIn), lf_(lf) {}

void VokalTuneAudioProcessorEditor::PianoScaleBar::setLiveState(int activeMidi, int rootNote, int rangeIdx) {
    if (activeMidi_ != activeMidi || rootNote_ != rootNote || rangeIdx_ != rangeIdx) {
        activeMidi_ = activeMidi;
        rootNote_ = rootNote;
        rangeIdx_ = rangeIdx;
        repaint();
    }
}

bool VokalTuneAudioProcessorEditor::PianoScaleBar::isBlackKey(int pc) noexcept {
    return pc == 1 || pc == 3 || pc == 6 || pc == 8 || pc == 10;
}

juce::Rectangle<float> VokalTuneAudioProcessorEditor::PianoScaleBar::getKeyRect(int midiNote) const {
    constexpr int kWhiteCount = 28;
    const float w = static_cast<float>(getWidth()) / static_cast<float>(kWhiteCount);
    const float h = static_cast<float>(getHeight());
    const float stripH = 12.0f;
    const int rel = midiNote - kStartMidi;
    const int oct = rel / 12;
    const int pc = rel % 12;

    static constexpr float kWhiteIdx[12] = {0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6};
    if (!isBlackKey(pc)) {
        return {(oct * 7 + kWhiteIdx[pc]) * w, stripH, w, h - stripH};
    }
    const float bw = w * 0.62f;
    const float bx = (oct * 7 + kWhiteIdx[pc] + 1.0f) * w - bw * 0.5f;
    return {bx, stripH, bw, (h - stripH) * 0.62f};
}

void VokalTuneAudioProcessorEditor::PianoScaleBar::paint(juce::Graphics& g) {
    const auto& pal = lf_.palette();
    g.fillAll(juce::Colour(0xFF141716));

    const auto snap = vokaltune::params::readSnapshot(apvts_);
    const int rangeMin = (rangeIdx_ == 0) ? 38 : (rangeIdx_ == 2 ? 53 : 45);
    const int rangeMax = (rangeIdx_ == 0) ? 67 : (rangeIdx_ == 2 ? 83 : 76);

    for (int m = kStartMidi; m < kStartMidi + kNumKeys; ++m) {
        const int pc = vokaltune::wrapPitchClass(m);
        if (isBlackKey(pc)) continue;
        const bool enabled = (snap.noteMask & static_cast<uint16_t>(1u << pc)) != 0u;
        const bool active = (m == activeMidi_);
        const bool inRange = (m >= rangeMin && m <= rangeMax);
        auto r = getKeyRect(m);

        g.setColour(enabled ? (pc == rootNote_ ? pal.secondary : pal.accent) : juce::Colour(0xFF232826));
        g.fillRect(r.getX() + 1.0f, 2.0f, r.getWidth() - 2.0f, 7.0f);

        juce::Colour fill = active ? pal.accent
                                   : (enabled ? juce::Colour(0xFFEAE7E0) : juce::Colour(0xFFC5C1B8));
        if (!inRange && !active) fill = fill.darker(0.18f);
        g.setColour(fill);
        g.fillRect(r.reduced(0.5f, 0.0f));
        g.setColour(juce::Colour(0xFF4A504D));
        g.drawRect(r, 0.7f);

        if (pc == 0) {
            g.setColour(active ? pal.accentTextOn : juce::Colour(0xFF4E5451));
            g.setFont(juce::Font(juce::FontOptions(9.5f, juce::Font::bold)));
            g.drawText("C" + juce::String((m / 12) - 1), r.removeFromBottom(14.0f), juce::Justification::centred);
        }
    }

    for (int m = kStartMidi; m < kStartMidi + kNumKeys; ++m) {
        const int pc = vokaltune::wrapPitchClass(m);
        if (!isBlackKey(pc)) continue;
        const bool enabled = (snap.noteMask & static_cast<uint16_t>(1u << pc)) != 0u;
        const bool active = (m == activeMidi_);
        auto r = getKeyRect(m);

        g.setColour(enabled ? (pc == rootNote_ ? pal.secondary : pal.accent) : juce::Colour(0xFF1F2422));
        g.fillRect(r.getX() + 1.0f, 2.0f, r.getWidth() - 2.0f, 7.0f);

        g.setColour(active ? pal.accent : (enabled ? juce::Colour(0xFF232826) : juce::Colour(0xFF3A403D)));
        g.fillRoundedRectangle(r, 2.0f);
        g.setColour(juce::Colour(0xFF0F1211));
        g.drawRoundedRectangle(r, 2.0f, 0.8f);
    }
}

void VokalTuneAudioProcessorEditor::PianoScaleBar::mouseDown(const juce::MouseEvent& e) {
    const auto pt = e.position;
    int hitMidi = -1;
    for (int m = kStartMidi; m < kStartMidi + kNumKeys; ++m) {
        if (isBlackKey(vokaltune::wrapPitchClass(m)) && getKeyRect(m).contains(pt)) {
            hitMidi = m;
            break;
        }
    }
    if (hitMidi < 0) {
        for (int m = kStartMidi; m < kStartMidi + kNumKeys; ++m) {
            if (!isBlackKey(vokaltune::wrapPitchClass(m)) && getKeyRect(m).contains(pt)) {
                hitMidi = m;
                break;
            }
        }
    }
    if (hitMidi >= 0) {
        const int pc = vokaltune::wrapPitchClass(hitMidi);
        if (auto* p = apvts_.getParameter(vokaltune::params::noteParamId(pc))) {
            p->setValueNotifyingHost(p->getValue() >= 0.5f ? 0.0f : 1.0f);
            repaint();
        }
    }
}

//==============================================================================
// AraPitchGraphView
//==============================================================================
VokalTuneAudioProcessorEditor::AraPitchGraphView::AraPitchGraphView(
    VokalTuneAudioProcessor& proc, vokaltune::VokalTuneLookAndFeel& lf)
    : proc_(proc), lf_(lf) {}

void VokalTuneAudioProcessorEditor::AraPitchGraphView::refreshFromAra() {
#if JucePlugin_Enable_ARA
    auto [src, mod] = findPrimaryAraTargets(proc_);
    juce::ignoreUnused(mod);
    isAraAttached_ = proc_.hasAraBinding();
    if (src != nullptr) {
        isAnalyzing_ = src->isAnalyzing();
        const uint32_t rev = src->getRevision();
        if (rev != lastAnalysisRev_ || !cachedAnalysis_) {
            cachedAnalysis_ = src->getAnalysisResult();
            lastAnalysisRev_ = rev;
            if (cachedAnalysis_ && cachedAnalysis_->totalSamples > 0) {
                totalSamples_ = cachedAnalysis_->totalSamples;
                if (!cachedAnalysis_->notes.empty()) {
                    float lo = 127.0f, hi = 0.0f;
                    for (const auto& n : cachedAnalysis_->notes) {
                        lo = std::min(lo, n.averageMidi);
                        hi = std::max(hi, n.averageMidi);
                    }
                    minMidi_ = std::floor(lo) - 5.0f;
                    maxMidi_ = std::ceil(hi) + 5.0f;
                    if (maxMidi_ - minMidi_ < 16.0f) {
                        const float mid = 0.5f * (minMidi_ + maxMidi_);
                        minMidi_ = mid - 8.0f;
                        maxMidi_ = mid + 8.0f;
                    }
                }
            }
            repaint();
        }
    } else {
        isAnalyzing_ = false;
        if (cachedAnalysis_) {
            cachedAnalysis_.reset();
            repaint();
        }
    }
#endif
}

float VokalTuneAudioProcessorEditor::AraPitchGraphView::midiToY(float midi) const {
    const float h = static_cast<float>(getHeight());
    const float norm = (midi - minMidi_) / std::max(1.0f, maxMidi_ - minMidi_);
    return h * (1.0f - norm);
}

float VokalTuneAudioProcessorEditor::AraPitchGraphView::yToMidi(float y) const {
    const float h = static_cast<float>(getHeight());
    const float norm = 1.0f - (y / std::max(1.0f, h));
    return minMidi_ + norm * (maxMidi_ - minMidi_);
}

float VokalTuneAudioProcessorEditor::AraPitchGraphView::sampleToX(int64_t sample) const {
    const float leftPad = 42.0f;
    const float w = std::max(1.0f, static_cast<float>(getWidth()) - leftPad - 8.0f);
    return leftPad + (static_cast<float>(sample) / static_cast<float>(std::max<int64_t>(1, totalSamples_))) * w;
}

int VokalTuneAudioProcessorEditor::AraPitchGraphView::findNoteAt(juce::Point<float> pt) const {
    if (!cachedAnalysis_) return -1;
#if JucePlugin_Enable_ARA
    auto [src, mod] = findPrimaryAraTargets(proc_);
    juce::ignoreUnused(src);
    const float rowH = std::max(10.0f, static_cast<float>(getHeight()) / std::max(1.0f, maxMidi_ - minMidi_));
    for (size_t i = 0; i < cachedAnalysis_->notes.size(); ++i) {
        const auto& n = cachedAnalysis_->notes[i];
        const float offset = mod != nullptr ? mod->getNoteOffset(static_cast<int>(i)) : 0.0f;
        const float x0 = sampleToX(n.startSample);
        const float x1 = sampleToX(n.startSample + n.lengthSamples);
        const float cy = midiToY(n.averageMidi + offset);
        juce::Rectangle<float> r(x0, cy - rowH * 0.55f, std::max(8.0f, x1 - x0), rowH * 1.1f);
        if (r.contains(pt)) return static_cast<int>(i);
    }
#endif
    return -1;
}

void VokalTuneAudioProcessorEditor::AraPitchGraphView::paint(juce::Graphics& g) {
    const auto& pal = lf_.palette();
    auto area = getLocalBounds().toFloat();
    g.setColour(juce::Colour(0xFF141716));
    g.fillRoundedRectangle(area, 6.0f);
    g.setColour(juce::Colour(0xFF303634));
    g.drawRoundedRectangle(area.reduced(0.5f), 6.0f, 1.0f);

    const float leftPad = 42.0f;
    const auto snap = vokaltune::params::readSnapshot(proc_.apvts);

    for (int m = static_cast<int>(std::floor(minMidi_)); m <= static_cast<int>(std::ceil(maxMidi_)); ++m) {
        const float yTop = midiToY(static_cast<float>(m) + 0.5f);
        const float yBot = midiToY(static_cast<float>(m) - 0.5f);
        const int pc = vokaltune::wrapPitchClass(m);
        const bool inScale = (snap.noteMask & static_cast<uint16_t>(1u << pc)) != 0u;
        if (inScale) {
            g.setColour(juce::Colour(0x0F84A89B));
            g.fillRect(leftPad, yTop, area.getWidth() - leftPad - 1.0f, yBot - yTop);
        }
        g.setColour(pc == 0 ? juce::Colour(0xFF333B38) : juce::Colour(0xFF1E2321));
        g.drawHorizontalLine(static_cast<int>(yBot), leftPad, area.getWidth() - 1.0f);

        if (yBot - yTop >= 9.0f) {
            g.setColour(inScale ? juce::Colour(0xFF98A19C) : juce::Colour(0xFF525A56));
            g.setFont(juce::Font(juce::FontOptions(juce::Font::getDefaultMonospacedFontName(), 9.0f, juce::Font::plain)));
            g.drawText(vokaltune::params::midiToNoteLabel(m), 2, static_cast<int>(yTop), 36, static_cast<int>(yBot - yTop),
                       juce::Justification::centredRight);
        }
    }

    if (!isAraAttached_) {
        g.setColour(juce::Colour(0xFFAEB6B2));
        g.setFont(juce::Font(juce::FontOptions(13.0f, juce::Font::bold)));
        g.drawText("ARA2 Graph Mode - insert on an audio item in REAPER (FX -> VST3: VokalTune)",
                   area.reduced(24.0f), juce::Justification::centred);
        return;
    }

    if (isAnalyzing_) {
        g.setColour(pal.accent);
        g.setFont(juce::Font(juce::FontOptions(13.0f, juce::Font::bold)));
        g.drawText("Analyzing vocal clip via ARA2...", area.reduced(24.0f), juce::Justification::centred);
        return;
    }

    if (!cachedAnalysis_ || cachedAnalysis_->notes.empty()) {
        g.setColour(juce::Colour(0xFF98A19C));
        g.setFont(juce::Font(juce::FontOptions(12.5f, juce::Font::plain)));
        g.drawText("No pitched vocal notes detected yet in the attached ARA2 clip.",
                   area.reduced(24.0f), juce::Justification::centred);
        return;
    }

    juce::Path rawPath;
    bool started = false;
    const size_t stride = std::max<size_t>(1, cachedAnalysis_->frames.size() / 900);
    for (size_t i = 0; i < cachedAnalysis_->frames.size(); i += stride) {
        const auto& f = cachedAnalysis_->frames[i];
        if (!f.voiced) {
            started = false;
            continue;
        }
        const float px = sampleToX(f.sampleIndex);
        const float py = midiToY(f.midi);
        if (!started) {
            rawPath.startNewSubPath(px, py);
            started = true;
        } else {
            rawPath.lineTo(px, py);
        }
    }
    g.setColour(juce::Colour(0x88C5A37A));
    g.strokePath(rawPath, juce::PathStrokeType(1.3f));

#if JucePlugin_Enable_ARA
    auto [src, mod] = findPrimaryAraTargets(proc_);
    juce::ignoreUnused(src);
    const float rowH = std::max(10.0f, area.getHeight() / std::max(1.0f, maxMidi_ - minMidi_));

    for (size_t i = 0; i < cachedAnalysis_->notes.size(); ++i) {
        const auto& n = cachedAnalysis_->notes[i];
        const float offset = mod != nullptr ? mod->getNoteOffset(static_cast<int>(i)) : 0.0f;
        const float x0 = sampleToX(n.startSample);
        const float x1 = sampleToX(n.startSample + n.lengthSamples);
        const float cy = midiToY(n.averageMidi + offset);
        const bool edited = std::fabs(offset) >= 0.05f;

        if (n.sibilantHeadSamples > 0) {
            const float sx0 = sampleToX(std::max<int64_t>(0, n.startSample - n.sibilantHeadSamples));
            if (x0 - sx0 > 3.0f) {
                juce::Rectangle<float> sibBox(sx0, cy - rowH * 0.36f, x0 - sx0, rowH * 0.72f);
                g.setColour(juce::Colour(0x3898A19C));
                g.fillRoundedRectangle(sibBox, 3.0f);
                g.saveState();
                g.reduceClipRegion(sibBox.toNearestInt());
                g.setColour(juce::Colour(0x66AEB6B2));
                for (float hx = sibBox.getX() - sibBox.getHeight(); hx < sibBox.getRight() + 4.0f; hx += 5.0f) {
                    g.drawLine(hx, sibBox.getBottom(), hx + sibBox.getHeight(), sibBox.getY(), 0.9f);
                }
                g.restoreState();
            }
        }

        juce::Rectangle<float> blob(x0, cy - rowH * 0.42f, std::max(6.0f, x1 - x0), rowH * 0.84f);
        g.setColour(edited ? juce::Colour(0xCC9EBFAF) : juce::Colour(0xAA6A8D81));
        g.fillRoundedRectangle(blob, 4.0f);
        g.setColour(edited ? juce::Colour(0xFFE4E7E5) : juce::Colour(0xFF9EBFAF));
        g.drawRoundedRectangle(blob, 4.0f, edited ? 1.4f : 0.9f);

        if (blob.getWidth() > 26.0f) {
            g.setColour(juce::Colour(0xFF141716));
            g.setFont(juce::Font(juce::FontOptions(juce::Font::getDefaultMonospacedFontName(), 9.0f, juce::Font::bold)));
            const juce::String lbl = vokaltune::params::midiToNoteLabel(static_cast<int>(std::lround(n.averageMidi + offset)));
            g.drawText(lbl, blob.reduced(3.0f, 0.0f), juce::Justification::centredLeft, true);
        }
    }
#endif
}

void VokalTuneAudioProcessorEditor::AraPitchGraphView::mouseDown(const juce::MouseEvent& e) {
    draggedNote_ = findNoteAt(e.position);
    dragStartY_ = e.position.y;
#if JucePlugin_Enable_ARA
    if (draggedNote_ >= 0) {
        auto [src, mod] = findPrimaryAraTargets(proc_);
        juce::ignoreUnused(src);
        dragStartOffset_ = mod != nullptr ? mod->getNoteOffset(draggedNote_) : 0.0f;
    }
#endif
}

void VokalTuneAudioProcessorEditor::AraPitchGraphView::mouseDrag(const juce::MouseEvent& e) {
#if JucePlugin_Enable_ARA
    if (draggedNote_ < 0) return;
    auto [src, mod] = findPrimaryAraTargets(proc_);
    juce::ignoreUnused(src);
    if (mod == nullptr) return;
    const float deltaMidi = yToMidi(e.position.y) - yToMidi(dragStartY_);
    float next = dragStartOffset_ + deltaMidi;
    if (!e.mods.isShiftDown()) next = std::round(next);
    mod->setNoteOffset(draggedNote_, next, true);
    repaint();
#else
    juce::ignoreUnused(e);
#endif
}

void VokalTuneAudioProcessorEditor::AraPitchGraphView::mouseUp(const juce::MouseEvent&) {
    draggedNote_ = -1;
}

void VokalTuneAudioProcessorEditor::AraPitchGraphView::mouseDoubleClick(const juce::MouseEvent& e) {
#if JucePlugin_Enable_ARA
    const int idx = findNoteAt(e.position);
    if (idx < 0) return;
    auto [src, mod] = findPrimaryAraTargets(proc_);
    juce::ignoreUnused(src);
    if (mod != nullptr) {
        mod->setNoteOffset(idx, 0.0f, true);
        repaint();
    }
#else
    juce::ignoreUnused(e);
#endif
}

void VokalTuneAudioProcessorEditor::AraPitchGraphView::resetAllEdits() {
#if JucePlugin_Enable_ARA
    auto [src, mod] = findPrimaryAraTargets(proc_);
    juce::ignoreUnused(src);
    if (mod != nullptr) {
        mod->replaceAllOffsets({}, true);
        repaint();
    }
#endif
}

//==============================================================================
// VokalTuneAudioProcessorEditor
//==============================================================================
VokalTuneAudioProcessorEditor::VokalTuneAudioProcessorEditor(VokalTuneAudioProcessor& p)
    : AudioProcessorEditor(&p),
#if JucePlugin_Enable_ARA
      AudioProcessorEditorARAExtension(&p),
#endif
      processor_(p) {
    setLookAndFeel(&lookAndFeel_);

    // Row 1: Top bar
    brandLabel_.setText("BRAVOUA  |  VOKALTUNE", juce::dontSendNotification);
    brandLabel_.setFont(juce::Font(juce::FontOptions(13.0f, juce::Font::bold)));
    brandLabel_.setJustificationType(juce::Justification::centredLeft);
    addAndMakeVisible(brandLabel_);

    modeBadge_.setText(processor_.hasAraBinding() ? "ARA2 ACTIVE" : "VST3 REAL-TIME", juce::dontSendNotification);
    modeBadge_.setFont(juce::Font(juce::FontOptions(juce::Font::getDefaultMonospacedFontName(), 10.0f, juce::Font::bold)));
    modeBadge_.setJustificationType(juce::Justification::centred);
    addAndMakeVisible(modeBadge_);

    qualityButton_.setClickingTogglesState(true);
    addAndMakeVisible(qualityButton_);
    qualityAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(
        processor_.apvts, vokaltune::params::kQualityMode, qualityButton_);

    midiTargetButton_.setClickingTogglesState(true);
    addAndMakeVisible(midiTargetButton_);
    midiTargetAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(
        processor_.apvts, vokaltune::params::kMidiTarget, midiTargetButton_);

    themeButton_.onClick = [this] {
        lookAndFeel_.setDarkMode(!lookAndFeel_.isDark());
        themeButton_.setButtonText(lookAndFeel_.isDark() ? "Light" : "Dark");
        updateThemeColours();
        repaint();
    };
    addAndMakeVisible(themeButton_);

    bypassButton_.setClickingTogglesState(true);
    addAndMakeVisible(bypassButton_);
    bypassAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(
        processor_.apvts, vokaltune::params::kBypass, bypassButton_);

    // Row 2: Key/Scale, Preset OLED, Mini knobs
    gateKnob_ = std::make_unique<LabeledKnob>("Gate", " dB", false, lookAndFeel_);
    gateKnob_->slider.setDoubleClickReturnValue(true, vokaltune::defaults::kInputGateDb);
    addAndMakeVisible(*gateKnob_);
    gateAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kInputGate, gateKnob_->slider);

    keyBox_.addItemList(vokaltune::params::noteNames(), 1);
    scaleBox_.addItemList(vokaltune::params::scaleNames(), 1);
    rangeBox_.addItemList(vokaltune::params::rangeNames(), 1);
    addAndMakeVisible(keyBox_);
    addAndMakeVisible(scaleBox_);
    addAndMakeVisible(rangeBox_);

    keyAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(
        processor_.apvts, vokaltune::params::kRootNote, keyBox_);
    scaleAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(
        processor_.apvts, vokaltune::params::kScaleIndex, scaleBox_);
    rangeAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(
        processor_.apvts, vokaltune::params::kInputType, rangeBox_);

    auto updateMaskFromCombos = [this] {
        if (updatingScaleInternally_) return;
        const int root = juce::jmax(0, keyBox_.getSelectedItemIndex());
        const int scale = juce::jmax(0, scaleBox_.getSelectedItemIndex());
        vokaltune::params::applyScaleMaskToApvts(processor_.apvts, vokaltune::buildScaleMask(root, scale));
        setDefaultStatus("Scale: " + vokaltune::params::noteNames()[root] + " " +
                         vokaltune::params::scaleNames()[scale] +
                         "  |  " + juce::String::fromUTF8("Натисни клавішу піаніно щоб змінити ноти ладу"));
        if (piano_) piano_->repaint();
    };
    keyBox_.onChange = updateMaskFromCombos;
    scaleBox_.onChange = updateMaskFromCombos;

    autoKeyButton_.onClick = [this] { runAutoKey(); };
    addAndMakeVisible(autoKeyButton_);

    for (int i = 0; i < processor_.getNumPrograms(); ++i) {
        presetBox_.addItem(processor_.getProgramName(i), i + 1);
    }
    presetBox_.setSelectedId(processor_.getCurrentProgram() + 1, juce::dontSendNotification);
    presetBox_.onChange = [this] {
        const int idx = presetBox_.getSelectedItemIndex();
        if (idx >= 0) processor_.applyFactoryPreset(idx);
    };
    addAndMakeVisible(presetBox_);

    autoModeButton_.setClickingTogglesState(true);
    graphModeButton_.setClickingTogglesState(true);
    autoModeButton_.setRadioGroupId(101);
    graphModeButton_.setRadioGroupId(101);
    autoModeButton_.setToggleState(true, juce::dontSendNotification);
    autoModeButton_.onClick = [this] { applyViewMode(false); };
    graphModeButton_.onClick = [this] { applyViewMode(true); };
    addAndMakeVisible(autoModeButton_);
    addAndMakeVisible(graphModeButton_);

    formantShiftKnob_ = std::make_unique<LabeledKnob>("Formant", " st", false, lookAndFeel_);
    formantShiftKnob_->slider.setDoubleClickReturnValue(true, vokaltune::defaults::kFormantShiftSemitones);
    transposeKnob_ = std::make_unique<LabeledKnob>("Transp.", " st", false, lookAndFeel_);
    transposeKnob_->slider.setDoubleClickReturnValue(true, vokaltune::defaults::kTransposeSemitones);
    refHzKnob_ = std::make_unique<LabeledKnob>("Ref Hz", " Hz", false, lookAndFeel_);
    refHzKnob_->slider.setDoubleClickReturnValue(true, vokaltune::defaults::kReferencePitchHz);
    mixKnob_ = std::make_unique<LabeledKnob>("Mix", "%", false, lookAndFeel_);
    mixKnob_->slider.setDoubleClickReturnValue(true, vokaltune::defaults::kDryWetMix);
    outputGainKnob_ = std::make_unique<LabeledKnob>("Out", " dB", false, lookAndFeel_);
    outputGainKnob_->slider.setDoubleClickReturnValue(true, vokaltune::defaults::kOutputGainDb);

    addAndMakeVisible(*formantShiftKnob_);
    addAndMakeVisible(*transposeKnob_);
    addAndMakeVisible(*refHzKnob_);
    addAndMakeVisible(*mixKnob_);
    addAndMakeVisible(*outputGainKnob_);

    formantShiftAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kFormantShift, formantShiftKnob_->slider);
    transposeAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kTranspose, transposeKnob_->slider);
    refHzAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kReferenceHz, refHzKnob_->slider);
    mixAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kDryWetMix, mixKnob_->slider);
    outputGainAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kOutputGain, outputGainKnob_->slider);

    // Row 3 Left Panel: SPEED, TOLERANCE (CENTS/TIME), NOTE TRANSITION, LINK, VIBRATO
    auto fmtOff = [](const char* unit) {
        return [unit](double v) {
            return v < 0.5 ? juce::String("Off")
                           : juce::String(static_cast<int>(std::lround(v))) + unit;
        };
    };

    toleranceLabel_.setText("TOLERANCE", juce::dontSendNotification);
    toleranceLabel_.setFont(juce::Font(juce::FontOptions(9.5f, juce::Font::bold)));
    toleranceLabel_.setJustificationType(juce::Justification::centred);
    addAndMakeVisible(toleranceLabel_);

    retuneKnob_ = std::make_unique<LabeledKnob>("SPEED", " ms", true, lookAndFeel_);
    retuneKnob_->slider.setDoubleClickReturnValue(true, vokaltune::defaults::kRetuneSpeedMs);
    tolCentsKnob_ = std::make_unique<LabeledKnob>("CENTS", " c", false, lookAndFeel_, fmtOff(" c"));
    tolCentsKnob_->slider.setDoubleClickReturnValue(true, vokaltune::defaults::kToleranceCents);
    tolTimeKnob_ = std::make_unique<LabeledKnob>("TIME", " ms", false, lookAndFeel_, fmtOff(" ms"));
    tolTimeKnob_->slider.setDoubleClickReturnValue(true, vokaltune::defaults::kToleranceTimeMs);
    noteTransitionKnob_ = std::make_unique<LabeledKnob>("TRANSITION", " ms", true, lookAndFeel_);
    noteTransitionKnob_->slider.setDoubleClickReturnValue(true, vokaltune::defaults::kNoteTransitionMs);

    addAndMakeVisible(*retuneKnob_);
    addAndMakeVisible(*tolCentsKnob_);
    addAndMakeVisible(*tolTimeKnob_);
    addAndMakeVisible(*noteTransitionKnob_);

    linkButton_.setClickingTogglesState(true);
    addAndMakeVisible(linkButton_);

    retuneAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kRetuneSpeed, retuneKnob_->slider);
    tolCentsAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kToleranceCents, tolCentsKnob_->slider);
    tolTimeAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kToleranceTime, tolTimeKnob_->slider);
    noteTransitionAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kNoteTransition, noteTransitionKnob_->slider);
    linkAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(
        processor_.apvts, vokaltune::params::kLinkSpeedTransition, linkButton_);

    retuneKnob_->slider.onValueChange = [this] {
        retuneKnob_->repaint();
        if (!syncingLink_ && linkButton_.getToggleState()) {
            syncingLink_ = true;
            if (auto* p = processor_.apvts.getParameter(vokaltune::params::kNoteTransition)) {
                p->setValueNotifyingHost(p->convertTo0to1(static_cast<float>(retuneKnob_->slider.getValue())));
            }
            syncingLink_ = false;
        }
    };
    noteTransitionKnob_->slider.onValueChange = [this] {
        noteTransitionKnob_->repaint();
        if (!syncingLink_ && linkButton_.getToggleState()) {
            syncingLink_ = true;
            if (auto* p = processor_.apvts.getParameter(vokaltune::params::kRetuneSpeed)) {
                p->setValueNotifyingHost(p->convertTo0to1(static_cast<float>(noteTransitionKnob_->slider.getValue())));
            }
            syncingLink_ = false;
        }
    };
    linkButton_.onClick = [this] {
        if (!syncingLink_ && linkButton_.getToggleState()) {
            syncingLink_ = true;
            if (auto* p = processor_.apvts.getParameter(vokaltune::params::kNoteTransition)) {
                p->setValueNotifyingHost(p->convertTo0to1(static_cast<float>(retuneKnob_->slider.getValue())));
            }
            syncingLink_ = false;
        }
    };

    vibratoLabel_.setText("VIBRATO", juce::dontSendNotification);
    vibratoLabel_.setFont(juce::Font(juce::FontOptions(10.0f, juce::Font::bold)));
    vibratoLabel_.setJustificationType(juce::Justification::centredLeft);
    addAndMakeVisible(vibratoLabel_);

    vibratoOnButton_.setClickingTogglesState(true);
    addAndMakeVisible(vibratoOnButton_);
    vibratoOnAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(
        processor_.apvts, vokaltune::params::kVibratoEnabled, vibratoOnButton_);

    vibratoSlider_.setSliderStyle(juce::Slider::LinearHorizontal);
    vibratoSlider_.setTextBoxStyle(juce::Slider::NoTextBox, false, 0, 0);
    vibratoSlider_.setDoubleClickReturnValue(true, vokaltune::defaults::kVibratoControlPercent);
    addAndMakeVisible(vibratoSlider_);
    vibratoAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kVibratoControl, vibratoSlider_);

    vibratoReadout_.setFont(juce::Font(juce::FontOptions(juce::Font::getDefaultMonospacedFontName(), 11.0f, juce::Font::bold)));
    vibratoReadout_.setJustificationType(juce::Justification::centred);
    addAndMakeVisible(vibratoReadout_);

    // Row 3 Center Dial
    pitchDial_ = std::make_unique<CircularPitchDial>(lookAndFeel_);
    addAndMakeVisible(*pitchDial_);

    // Row 3 Right Panel: CORRECTION ON/OFF + 1-100%, FORMANT mode
    correctionLabel_.setText("CORRECTION", juce::dontSendNotification);
    correctionLabel_.setFont(juce::Font(juce::FontOptions(10.5f, juce::Font::bold)));
    correctionLabel_.setJustificationType(juce::Justification::centred);
    addAndMakeVisible(correctionLabel_);

    correctionOnButton_.setClickingTogglesState(true);
    addAndMakeVisible(correctionOnButton_);
    correctionOnAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(
        processor_.apvts, vokaltune::params::kCorrectionEnabled, correctionOnButton_);

    correctionReadout_.setFont(juce::Font(juce::FontOptions(juce::Font::getDefaultMonospacedFontName(), 11.0f, juce::Font::bold)));
    correctionReadout_.setJustificationType(juce::Justification::centred);
    addAndMakeVisible(correctionReadout_);

    correctionKnob_ = std::make_unique<LabeledKnob>("AMOUNT", "%", true, lookAndFeel_);
    correctionKnob_->slider.setDoubleClickReturnValue(true, vokaltune::defaults::kCorrectionPercent);
    addAndMakeVisible(*correctionKnob_);
    correctionAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kCorrectionPercent, correctionKnob_->slider);

    formantModeLabel_.setText("FORMANT", juce::dontSendNotification);
    formantModeLabel_.setFont(juce::Font(juce::FontOptions(9.5f, juce::Font::bold)));
    formantModeLabel_.setJustificationType(juce::Justification::centred);
    addAndMakeVisible(formantModeLabel_);

    formantModeButton_.setClickingTogglesState(true);
    addAndMakeVisible(formantModeButton_);
    formantModeAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(
        processor_.apvts, vokaltune::params::kFormantPreserve, formantModeButton_);

    // Row 3 alternate: ARA Graph
    araGraph_ = std::make_unique<AraPitchGraphView>(processor_, lookAndFeel_);
    addChildComponent(*araGraph_);
    resetAraEditsButton_.onClick = [this] { araGraph_->resetAllEdits(); };
    addChildComponent(resetAraEditsButton_);

    // Row 4: Expression & Harmony strip
    flexKnob_ = std::make_unique<LabeledKnob>("Flex-Tune", "%", false, lookAndFeel_);
    flexKnob_->slider.setDoubleClickReturnValue(true, vokaltune::defaults::kFlexTunePercent);
    humanizeKnob_ = std::make_unique<LabeledKnob>("Humanize", "%", false, lookAndFeel_);
    humanizeKnob_->slider.setDoubleClickReturnValue(true, vokaltune::defaults::kHumanizePercent);
    sibilantGuardKnob_ = std::make_unique<LabeledKnob>("Sib Guard", "%", false, lookAndFeel_);
    sibilantGuardKnob_->slider.setDoubleClickReturnValue(true, vokaltune::defaults::kSibilantGuardPercent);
    vibratoRateKnob_ = std::make_unique<LabeledKnob>("Vib Rate", " Hz", false, lookAndFeel_);
    vibratoRateKnob_->slider.setDoubleClickReturnValue(true, vokaltune::defaults::kVibratoRateHz);
    vibratoOnsetKnob_ = std::make_unique<LabeledKnob>("Vib Onset", " ms", false, lookAndFeel_);
    vibratoOnsetKnob_->slider.setDoubleClickReturnValue(true, vokaltune::defaults::kVibratoOnsetMs);
    harmonyMixKnob_ = std::make_unique<LabeledKnob>("H-Mix", "%", false, lookAndFeel_);
    harmonyMixKnob_->slider.setDoubleClickReturnValue(true, vokaltune::defaults::kHarmonyMixPercent);

    addAndMakeVisible(*flexKnob_);
    addAndMakeVisible(*humanizeKnob_);
    addAndMakeVisible(*sibilantGuardKnob_);
    addAndMakeVisible(*vibratoRateKnob_);
    addAndMakeVisible(*vibratoOnsetKnob_);
    addAndMakeVisible(harmonyButton_);
    addAndMakeVisible(*harmonyMixKnob_);
    addAndMakeVisible(harmonyV1Box_);
    addAndMakeVisible(harmonyV2Box_);

    harmonyButton_.setClickingTogglesState(true);
    harmonyV1Box_.addItemList(vokaltune::params::harmonyIntervalNames(), 1);
    harmonyV2Box_.addItemList(vokaltune::params::harmonyIntervalNames(), 1);

    flexAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kFlexTune, flexKnob_->slider);
    humanizeAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kHumanize, humanizeKnob_->slider);
    sibilantGuardAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kSibilantGuard, sibilantGuardKnob_->slider);
    vibratoRateAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kVibratoRate, vibratoRateKnob_->slider);
    vibratoOnsetAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kVibratoOnset, vibratoOnsetKnob_->slider);
    harmonyAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(
        processor_.apvts, vokaltune::params::kHarmonyEnabled, harmonyButton_);
    harmonyMixAtt_ = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(
        processor_.apvts, vokaltune::params::kHarmonyMix, harmonyMixKnob_->slider);
    harmonyV1Att_ = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(
        processor_.apvts, vokaltune::params::kHarmonyDegree1, harmonyV1Box_);
    harmonyV2Att_ = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(
        processor_.apvts, vokaltune::params::kHarmonyDegree2, harmonyV2Box_);

    // Row 5: Piano
    defaultStatusText_ = juce::String::fromUTF8("Наведи курсор на будь-який регулятор для підказки  |  Подвійний клік скидає ручку  |  Клік по клавішах змінює лад");
    statusLine_.setText(defaultStatusText_, juce::dontSendNotification);
    statusLine_.setFont(juce::Font(juce::FontOptions(10.8f, juce::Font::plain)));
    addAndMakeVisible(statusLine_);

    piano_ = std::make_unique<PianoScaleBar>(processor_.apvts, lookAndFeel_);
    addAndMakeVisible(*piano_);

    setupTooltips();
    updateThemeColours();
    updateToggleLabels();
    processor_.notifyEditorOpened();
    setSize(1060, 648);
    setResizable(true, true);
    setResizeLimits(920, 560, 1520, 880);
    startTimerHz(30);
}

VokalTuneAudioProcessorEditor::~VokalTuneAudioProcessorEditor() {
    stopTimer();
    processor_.notifyEditorClosed();
    setLookAndFeel(nullptr);
}

void VokalTuneAudioProcessorEditor::updateThemeColours() {
    const bool dark = lookAndFeel_.isDark();
    const auto& pal = lookAndFeel_.palette();
    const juce::Colour controlBg = dark ? juce::Colour(0xFF232826) : juce::Colour(0xFFF5F3EE);
    const juce::Colour readoutBg = dark ? juce::Colour(0xFF141716) : juce::Colour(0xFFF5F3EE);

    brandLabel_.setColour(juce::Label::textColourId, pal.text);
    modeBadge_.setColour(juce::Label::textColourId, processor_.hasAraBinding() ? pal.accent : pal.textMuted);
    statusLine_.setColour(juce::Label::textColourId, pal.textMuted);
    toleranceLabel_.setColour(juce::Label::textColourId, pal.textMuted);
    vibratoLabel_.setColour(juce::Label::textColourId, pal.textMuted);
    correctionLabel_.setColour(juce::Label::textColourId, pal.textMuted);
    formantModeLabel_.setColour(juce::Label::textColourId, pal.textMuted);

    auto styleReadout = [&](juce::Label& lbl) {
        lbl.setColour(juce::Label::backgroundColourId, readoutBg);
        lbl.setColour(juce::Label::outlineColourId, pal.border);
        lbl.setColour(juce::Label::textColourId, pal.text);
    };
    styleReadout(vibratoReadout_);
    styleReadout(correctionReadout_);

    vibratoSlider_.setColour(juce::Slider::backgroundColourId, pal.knobTrack);
    vibratoSlider_.setColour(juce::Slider::trackColourId, pal.accent);
    vibratoSlider_.setColour(juce::Slider::thumbColourId, dark ? juce::Colour(0xFFE4E7E5) : pal.accent);

    auto styleButton = [&](juce::TextButton& btn) {
        btn.setColour(juce::TextButton::buttonColourId, controlBg);
        btn.setColour(juce::TextButton::buttonOnColourId, pal.accent);
        btn.setColour(juce::TextButton::textColourOffId, pal.text);
        btn.setColour(juce::TextButton::textColourOnId, pal.accentTextOn);
    };
    for (juce::TextButton* btn : {
             &qualityButton_, &midiTargetButton_, &themeButton_, &bypassButton_,
             &autoKeyButton_, &autoModeButton_, &graphModeButton_, &linkButton_,
             &vibratoOnButton_, &correctionOnButton_, &formantModeButton_,
             &resetAraEditsButton_, &harmonyButton_
         }) {
        styleButton(*btn);
    }

    auto styleCombo = [&](juce::ComboBox& box) {
        box.setColour(juce::ComboBox::backgroundColourId, dark ? pal.recessedBg : controlBg);
        box.setColour(juce::ComboBox::textColourId, pal.text);
        box.setColour(juce::ComboBox::outlineColourId, pal.border);
        box.setColour(juce::ComboBox::focusedOutlineColourId, pal.accent);
        box.setColour(juce::ComboBox::arrowColourId, pal.textMuted);
        box.lookAndFeelChanged();
    };
    for (juce::ComboBox* box : {&keyBox_, &scaleBox_, &rangeBox_, &harmonyV1Box_, &harmonyV2Box_, &presetBox_}) {
        styleCombo(*box);
    }
    presetBox_.setColour(juce::ComboBox::backgroundColourId, dark ? juce::Colour(0xFF141716) : juce::Colour(0xFFF5F3EE));
    presetBox_.setColour(juce::ComboBox::textColourId, dark ? juce::Colour(0xFF9EBFAF) : pal.accent);
    presetBox_.setColour(juce::ComboBox::outlineColourId, pal.borderStrong);
    presetBox_.lookAndFeelChanged();

    sendLookAndFeelChange();
    repaint();
}

void VokalTuneAudioProcessorEditor::updateToggleLabels() {
    qualityButton_.setButtonText(qualityButton_.getToggleState() ? "HQ Mode" : "Low-Lat");
    bypassButton_.setButtonText(bypassButton_.getToggleState() ? "Bypassed" : "Active");
    vibratoOnButton_.setButtonText(vibratoOnButton_.getToggleState() ? "ON" : "OFF");
    correctionOnButton_.setButtonText(correctionOnButton_.getToggleState() ? "ON" : "OFF");
    formantModeButton_.setButtonText(formantModeButton_.getToggleState() ? "Corrected" : "Non-Corr");
    harmonyButton_.setButtonText(harmonyButton_.getToggleState() ? "Harmony ON" : "Harmony Off");

    const bool vibEnabled = vibratoOnButton_.getToggleState();
    const int vibPct = vibEnabled ? static_cast<int>(std::lround(vibratoSlider_.getValue() + 100.0)) : 100;
    vibratoReadout_.setText(juce::String(vibPct) + "%", juce::dontSendNotification);
    vibratoSlider_.setEnabled(vibEnabled);
    vibratoSlider_.setAlpha(vibEnabled ? 1.0f : 0.45f);

    const int corrPct = static_cast<int>(std::lround(correctionKnob_->slider.getValue()));
    correctionReadout_.setText(juce::String(corrPct) + "%", juce::dontSendNotification);
    correctionKnob_->setAlpha(correctionOnButton_.getToggleState() ? 1.0f : 0.5f);
}

void VokalTuneAudioProcessorEditor::applyViewMode(bool graphMode) {
    graphMode_ = graphMode;
    autoModeButton_.setToggleState(!graphMode, juce::dontSendNotification);
    graphModeButton_.setToggleState(graphMode, juce::dontSendNotification);

    const bool showAuto = !graphMode;
    toleranceLabel_.setVisible(showAuto);
    retuneKnob_->setVisible(showAuto);
    tolCentsKnob_->setVisible(showAuto);
    tolTimeKnob_->setVisible(showAuto);
    noteTransitionKnob_->setVisible(showAuto);
    linkButton_.setVisible(showAuto);
    vibratoLabel_.setVisible(showAuto);
    vibratoOnButton_.setVisible(showAuto);
    vibratoSlider_.setVisible(showAuto);
    vibratoReadout_.setVisible(showAuto);
    pitchDial_->setVisible(showAuto);
    correctionLabel_.setVisible(showAuto);
    correctionOnButton_.setVisible(showAuto);
    correctionReadout_.setVisible(showAuto);
    correctionKnob_->setVisible(showAuto);
    formantModeLabel_.setVisible(showAuto);
    formantModeButton_.setVisible(showAuto);

    araGraph_->setVisible(graphMode);
    resetAraEditsButton_.setVisible(graphMode && processor_.hasAraBinding());
    if (graphMode) araGraph_->refreshFromAra();
    resized();
    repaint();
}

void VokalTuneAudioProcessorEditor::runAutoKey() {
#if JucePlugin_Enable_ARA
    auto [src, mod] = findPrimaryAraTargets(processor_);
    juce::ignoreUnused(mod);
    if (src != nullptr) {
        if (src->isAnalyzing()) {
            setDefaultStatus(juce::String::fromUTF8("Йде аналіз кліпу через ARA2... натисни Auto Key ще раз за секунду."));
            return;
        }
        if (auto analysis = src->getAnalysisResult()) {
            if (analysis->detectedKey.valid) {
                const int root = juce::jlimit(0, 11, analysis->detectedKey.rootNote);
                const int scale = juce::jlimit(1, 2, analysis->detectedKey.scaleIndex);
                const int confPct = static_cast<int>(std::lround(juce::jlimit(0.0f, 1.0f, analysis->detectedKey.confidence) * 100.0f));
                updatingScaleInternally_ = true;
                if (auto* p = processor_.apvts.getParameter(vokaltune::params::kRootNote)) {
                    p->setValueNotifyingHost(p->convertTo0to1(static_cast<float>(root)));
                }
                if (auto* p = processor_.apvts.getParameter(vokaltune::params::kScaleIndex)) {
                    p->setValueNotifyingHost(p->convertTo0to1(static_cast<float>(scale)));
                }
                keyBox_.setSelectedItemIndex(root, juce::dontSendNotification);
                scaleBox_.setSelectedItemIndex(scale, juce::dontSendNotification);
                vokaltune::params::applyScaleMaskToApvts(
                    processor_.apvts,
                    vokaltune::buildScaleMask(root, scale));
                updatingScaleInternally_ = false;
                processor_.syncParametersToAra(true);
                setDefaultStatus(juce::String::fromUTF8("Auto Key визначив: ") +
                                 vokaltune::params::noteNames()[root] + " " +
                                 vokaltune::params::scaleNames()[scale] +
                                 " (" + juce::String(confPct) + "%)");
                piano_->repaint();
                return;
            }
        }
        if (auto* dc = processor_.getVokalTuneDocumentController()) {
            dc->startAnalysisIfNeeded(src, true);
            setDefaultStatus(juce::String::fromUTF8("Повторний аналіз кліпу через ARA2... натисни Auto Key ще раз за секунду."));
            return;
        }
    }
#endif
    setDefaultStatus(juce::String::fromUTF8("Auto Key працює з ARA2-кліпом - обери Key/Scale вручну або відкрий як ARA2 на аудіокліпі."));
}

void VokalTuneAudioProcessorEditor::setDefaultStatus(const juce::String& text) {
    defaultStatusText_ = text;
    if (activeHoverHint_.isEmpty()) {
        statusLine_.setText(defaultStatusText_, juce::dontSendNotification);
        statusLine_.setColour(juce::Label::textColourId, lookAndFeel_.palette().textMuted);
    }
}

void VokalTuneAudioProcessorEditor::setupTooltips() {
    auto tip = [](juce::SettableTooltipClient& c, const char* utf8) {
        c.setTooltip(juce::String::fromUTF8(utf8));
    };
    auto knobTip = [&](const std::unique_ptr<LabeledKnob>& k, const char* utf8) {
        if (!k) return;
        const auto s = juce::String::fromUTF8(utf8);
        k->setTooltip(s);
        k->slider.setTooltip(s);
    };

    // Top bar
    tip(qualityButton_, "HQ Mode / Low-Lat: HQ подвоює частоту аналізу для точнішої корекції; Low-Lat економить CPU для живого співу.");
    tip(midiTargetButton_, "MIDI Target: дозволяє задавати цільову ноту напряму з MIDI-треку або клавіатури.");
    tip(themeButton_, "Тема: перемикання між темним (Dark) і світлим (Light) оформленням плагіна.");
    tip(bypassButton_, "Active / Bypassed: вмикає або повністю обходить обробку плагіна.");

    // Key/scale/preset strip
    knobTip(gateKnob_, "Gate: поріг гучності (-60..-10 dB). Тихіші шуми й дихання нижче цього рівня не тюнуються.");
    tip(keyBox_, "Key: тоніка (коренева нота) тональності композиції.");
    tip(scaleBox_, "Scale: лад (Major, Minor, Harmonic Minor, Dorian, Chromatic тощо).");
    tip(rangeBox_, "Vocal Range: діапазон голосу (Alto/Tenor покриває більшість чоловічих і жіночих партій до C6).");
    tip(autoKeyButton_, "Auto Key: автоматично визначає тональність вокального кліпу (працює в режимі ARA2).");
    tip(presetBox_, "Preset: готові стартові налаштування для попу, плавного сучасного автотюну або жорсткого ефекту.");
    tip(autoModeButton_, "Auto Mode: автоматична корекція висоти тону в реальному часі.");
    tip(graphModeButton_, "Graph (ARA): ручне редагування окремих нот вокалу на графіку (потрібен ARA2 у REAPER).");

    knobTip(formantShiftKnob_, "Formant Shift: зсув тембру голосу в півтонах (вгору - світліший/вищий, вниз - глибший).");
    knobTip(transposeKnob_, "Transpose: зсув готового вокалу вгору або вниз на цілі півтони.");
    knobTip(refHzKnob_, "Ref Hz: опорний стрій ноти Ля (стандартно 440.0 Гц).");
    knobTip(mixKnob_, "Mix: баланс між необробленим (0%) і відкорегованим (100%) вокалом.");
    knobTip(outputGainKnob_, "Out: вихідна гучність плагіна (-12..+12 dB).");

    // Left panel: Speed, Tolerance, Transition, Link, Vibrato
    knobTip(retuneKnob_, "SPEED: швидкість підтягування атаки ноти до тону (0.1 мс = роботизований ефект, 15-40 мс = природно).");
    knobTip(tolCentsKnob_, "TOLERANCE CENTS: відхилення в центах перед переходом на нову ноту (Off = перехід одразу).");
    knobTip(tolTimeKnob_, "TOLERANCE TIME: скільки часу (мс) нота має триматися, перш ніж плагін перемкнеться на неї (Off = одразу).");
    knobTip(noteTransitionKnob_, "TRANSITION: плавність переходу (глісандо) між сусідніми нотами.");
    tip(linkButton_, "LINK: зв'язує регулятори SPEED і TRANSITION для одночасної зміни обох значень.");

    tip(vibratoOnButton_, "VIBRATO ON/OFF: вмикає або вимикає керування вібрато.");
    tip(vibratoSlider_, "VIBRATO (%): 100% = природне вібрато, менше = вирівнює в пряму лінію, більше = підсилює коливання.");
    tip(vibratoReadout_, "VIBRATO (%): поточний рівень збереження або підсилення вібрато.");

    // Center dial & Right panel
    if (pitchDial_) tip(*pitchDial_, "Шкала висоти тону: показує поточну цільову ноту, відхилення в центах і рівні IN/OUT.");
    tip(correctionOnButton_, "CORRECTION ON/OFF: вмикає або вимикає корекцію висоти (детекція ноти залишається активною).");
    tip(correctionReadout_, "CORRECTION (%): поточна сила підтягування вокалу до цільової ноти.");
    knobTip(correctionKnob_, "AMOUNT (1-100%): сила підтягування до цільової ноти (100% = максимальне вирівнювання).");
    tip(formantModeButton_, "FORMANT: Corrected зберігає природний тембр голосу без ефекту 'бурундука'; Non-Corr змінює тембр разом із нотою.");

    // ARA graph
    if (araGraph_) tip(*araGraph_, "ARA Pitch Graph: тягни блоки нот вгору/вниз для ручної корекції; подвійний клік скидає ноту.");
    tip(resetAraEditsButton_, "Reset Note Edits: скидає всі ручні зсуви нот на графіку ARA.");

    // Bottom expression & harmony strip
    knobTip(flexKnob_, "Flex-Tune: послаблює корекцію, коли співаєш далеко від ноти, зберігаючи живу інтонацію.");
    knobTip(humanizeKnob_, "Humanize: пом'якшує тюнінг на довгих протяжних нотах, щоб вокал не звучав штучно.");
    knobTip(sibilantGuardKnob_, "Sib Guard: захист приголосних (с, ш, ц, ф) і дихання від спотворень автотюном.");
    knobTip(vibratoRateKnob_, "Vib Rate: частота синтезованого вібрато (3.5-8.0 Гц), коли VIBRATO > 100%.");
    knobTip(vibratoOnsetKnob_, "Vib Onset: затримка (мс) перед появою вібрато на початку ноти.");
    tip(harmonyButton_, "Harmony ON/Off: вмикає генерацію двох додаткових бек-вокальних голосів у тональності.");
    knobTip(harmonyMixKnob_, "H-Mix: гучність підмішування гармонійних голосів.");
    tip(harmonyV1Box_, "Harmony Voice 1: інтервал першого додаткового голосу (наприклад, +3rd).");
    tip(harmonyV2Box_, "Harmony Voice 2: інтервал другого додаткового голосу (наприклад, -3rd).");

    if (piano_) tip(*piano_, "Клавіатура ладу: клікай по клавішах щоб вмикати/вимикати дозволені ноти для автотюну.");
}

void VokalTuneAudioProcessorEditor::updateHoverHint() {
    juce::String newHint;
    const auto mousePos = getMouseXYRelative();
    if (getLocalBounds().contains(mousePos)) {
        if (auto* comp = getComponentAt(mousePos)) {
            while (comp != nullptr && comp != this) {
                if (auto* tc = dynamic_cast<juce::TooltipClient*>(comp)) {
                    const auto t = tc->getTooltip();
                    if (t.isNotEmpty()) {
                        newHint = t;
                        break;
                    }
                }
                comp = comp->getParentComponent();
            }
        }
    }
    if (newHint != activeHoverHint_) {
        activeHoverHint_ = newHint;
        if (activeHoverHint_.isNotEmpty()) {
            statusLine_.setText(activeHoverHint_, juce::dontSendNotification);
            statusLine_.setColour(juce::Label::textColourId, lookAndFeel_.palette().text);
        } else {
            statusLine_.setText(defaultStatusText_, juce::dontSendNotification);
            statusLine_.setColour(juce::Label::textColourId, lookAndFeel_.palette().textMuted);
        }
    }
}

void VokalTuneAudioProcessorEditor::timerCallback() {
    updateToggleLabels();
    updateHoverHint();

    const auto& tel = processor_.getActiveTelemetry();
    const auto snap = vokaltune::params::readSnapshot(processor_.apvts);

    const bool voiced = tel.signalDetected.load(std::memory_order_relaxed);
    const int targetMidi = tel.targetMidiNote.load(std::memory_order_relaxed);
    const float centErr = tel.centError.load(std::memory_order_relaxed);
    const float inDb = tel.inputLevelDb.load(std::memory_order_relaxed);
    const float outDb = tel.outputLevelDb.load(std::memory_order_relaxed);

    pitchDial_->update(voiced, targetMidi, centErr, inDb, outDb, snap.bypass, !snap.correctionEnabled);
    piano_->setLiveState(voiced ? targetMidi : 0, snap.rootNote, snap.inputType);

    if (graphMode_) {
        araGraph_->refreshFromAra();
    }
}

void VokalTuneAudioProcessorEditor::paint(juce::Graphics& g) {
    const auto& pal = lookAndFeel_.palette();
    auto bounds = getLocalBounds().toFloat();

    juce::ColourGradient bg(pal.faceplateTop, 0.0f, 0.0f, pal.faceplateBottom, 0.0f, bounds.getHeight(), false);
    g.setGradientFill(bg);
    g.fillAll();

    // Top header strip
    g.setColour(pal.barBg);
    g.fillRect(0, 0, getWidth(), 44);
    g.setColour(pal.border);
    g.drawHorizontalLine(44, 0.0f, static_cast<float>(getWidth()));

    // Row 2 control strip divider
    g.drawHorizontalLine(128, 14.0f, static_cast<float>(getWidth() - 14));

    if (!graphMode_) {
        g.setColour(pal.border.withAlpha(0.55f));
        if (!leftPanelBounds_.isEmpty()) {
            const float xDivL = static_cast<float>(leftPanelBounds_.getRight() + 6);
            g.drawVerticalLine(static_cast<int>(xDivL),
                               static_cast<float>(leftPanelBounds_.getY() + 8),
                               static_cast<float>(leftPanelBounds_.getBottom() - 8));

            const int vibDivY = leftPanelBounds_.getBottom() - 48;
            g.drawHorizontalLine(vibDivY, static_cast<float>(leftPanelBounds_.getX() + 8),
                                 static_cast<float>(leftPanelBounds_.getRight() - 8));
        }
        if (!rightPanelBounds_.isEmpty()) {
            const float xDivR = static_cast<float>(rightPanelBounds_.getX() - 6);
            g.drawVerticalLine(static_cast<int>(xDivR),
                               static_cast<float>(rightPanelBounds_.getY() + 8),
                               static_cast<float>(rightPanelBounds_.getBottom() - 8));
        }
    }

    // Subtle hairline above Row 4 Expression / Harmony controls (unified background)
    if (!row4Bounds_.isEmpty()) {
        g.setColour(pal.border.withAlpha(0.6f));
        g.drawHorizontalLine(row4Bounds_.getY(), 14.0f, static_cast<float>(getWidth() - 14));
    }

    // Bottom piano strip divider
    const int pianoTop = getHeight() - 114;
    g.setColour(pal.barBg);
    g.fillRect(0, pianoTop, getWidth(), 26);
    g.setColour(pal.border);
    g.drawHorizontalLine(pianoTop, 0.0f, static_cast<float>(getWidth()));
}

void VokalTuneAudioProcessorEditor::resized() {
    auto r = getLocalBounds();

    // Row 1: Top bar (44 px)
    auto top = r.removeFromTop(44).reduced(14, 8);
    brandLabel_.setBounds(top.removeFromLeft(290));
    bypassButton_.setBounds(top.removeFromRight(84));
    top.removeFromRight(6);
    themeButton_.setBounds(top.removeFromRight(58));
    top.removeFromRight(8);
    midiTargetButton_.setBounds(top.removeFromRight(92));
    top.removeFromRight(6);
    qualityButton_.setBounds(top.removeFromRight(76));
    top.removeFromRight(10);
    modeBadge_.setBounds(top.removeFromRight(120));

    // Row 2: Key/Scale + OLED preset + 5 mini knobs (84 px)
    auto row2 = r.removeFromTop(84).reduced(14, 6);
    gateKnob_->setBounds(row2.removeFromLeft(66));
    row2.removeFromLeft(8);

    auto keyCol = row2.removeFromLeft(214).reduced(0, 4);
    auto keyTop = keyCol.removeFromTop(26);
    keyBox_.setBounds(keyTop.removeFromLeft(62));
    keyTop.removeFromLeft(6);
    scaleBox_.setBounds(keyTop);
    keyCol.removeFromTop(8);
    auto keyBot = keyCol.removeFromTop(26);
    rangeBox_.setBounds(keyBot.removeFromLeft(130));
    keyBot.removeFromLeft(6);
    autoKeyButton_.setBounds(keyBot);

    row2.removeFromLeft(12);

    const int miniW = 62;
    auto rightMini = row2.removeFromRight(miniW * 5 + 16);
    formantShiftKnob_->setBounds(rightMini.removeFromLeft(miniW));
    rightMini.removeFromLeft(4);
    transposeKnob_->setBounds(rightMini.removeFromLeft(miniW));
    rightMini.removeFromLeft(4);
    refHzKnob_->setBounds(rightMini.removeFromLeft(miniW));
    rightMini.removeFromLeft(4);
    mixKnob_->setBounds(rightMini.removeFromLeft(miniW));
    rightMini.removeFromLeft(4);
    outputGainKnob_->setBounds(rightMini.removeFromLeft(miniW));

    row2.removeFromRight(12);

    auto centerOled = row2.reduced(0, 4);
    presetBox_.setBounds(centerOled.removeFromTop(28));
    centerOled.removeFromTop(8);
    auto modeRow = centerOled.removeFromTop(26);
    const int halfMode = (modeRow.getWidth() - 6) / 2;
    autoModeButton_.setBounds(modeRow.removeFromLeft(halfMode));
    modeRow.removeFromLeft(6);
    graphModeButton_.setBounds(modeRow);

    // Row 5: Bottom Piano (114 px)
    auto pianoArea = r.removeFromBottom(114);
    auto statusBar = pianoArea.removeFromTop(26).reduced(14, 3);
    if (resetAraEditsButton_.isVisible()) {
        resetAraEditsButton_.setBounds(statusBar.removeFromRight(130));
        statusBar.removeFromRight(8);
    }
    statusLine_.setBounds(statusBar);
    piano_->setBounds(pianoArea);

    // Row 4: Expression & Harmony strip (80 px)
    row4Bounds_ = r.removeFromBottom(80);
    auto r4 = row4Bounds_.reduced(16, 6);
    const int r4KnobW = 78;
    flexKnob_->setBounds(r4.removeFromLeft(r4KnobW));
    r4.removeFromLeft(6);
    humanizeKnob_->setBounds(r4.removeFromLeft(r4KnobW));
    r4.removeFromLeft(6);
    sibilantGuardKnob_->setBounds(r4.removeFromLeft(r4KnobW));
    r4.removeFromLeft(6);
    vibratoRateKnob_->setBounds(r4.removeFromLeft(r4KnobW));
    r4.removeFromLeft(6);
    vibratoOnsetKnob_->setBounds(r4.removeFromLeft(r4KnobW));

    r4.removeFromLeft(18);
    auto harmRight = r4;
    auto harmCtrl = harmRight.removeFromRight(110).reduced(0, 6);
    harmonyV1Box_.setBounds(harmCtrl.removeFromTop(24));
    harmCtrl.removeFromTop(6);
    harmonyV2Box_.setBounds(harmCtrl.removeFromTop(24));
    harmRight.removeFromRight(10);
    harmonyMixKnob_->setBounds(harmRight.removeFromRight(76));
    harmRight.removeFromRight(10);
    harmonyButton_.setBounds(harmRight.removeFromRight(112).withSizeKeepingCentre(112, 30));

    // Row 3: Main stage
    auto stage = r.reduced(14, 12);
    if (graphMode_) {
        leftPanelBounds_ = {};
        rightPanelBounds_ = {};
        araGraph_->setBounds(stage);
    } else {
        const int dialSize = juce::jlimit(196, 260, stage.getHeight());
        const int dialW = dialSize + 44;
        const int rightW = juce::jlimit(164, 210, stage.getWidth() / 5);
        const int gap = 12;

        rightPanelBounds_ = stage.removeFromRight(rightW);
        stage.removeFromRight(gap);
        auto dialArea = stage.removeFromRight(dialW);
        stage.removeFromRight(gap);
        leftPanelBounds_ = stage;

        pitchDial_->setBounds(dialArea.withSizeKeepingCentre(dialW, dialSize));

        // Inside left panel
        auto lp = leftPanelBounds_.reduced(12, 10);
        auto vibRow = lp.removeFromBottom(36);
        vibratoLabel_.setBounds(vibRow.removeFromLeft(60));
        vibratoOnButton_.setBounds(vibRow.removeFromLeft(44).withSizeKeepingCentre(44, 24));
        vibRow.removeFromLeft(8);
        vibratoReadout_.setBounds(vibRow.removeFromRight(52).withSizeKeepingCentre(52, 24));
        vibRow.removeFromRight(8);
        vibratoSlider_.setBounds(vibRow);

        lp.removeFromBottom(14);
        const int bigW = juce::jlimit(106, 136, lp.getWidth() / 3);
        const int bigH = juce::jmin(156, lp.getHeight());
        retuneKnob_->setBounds(lp.removeFromLeft(bigW).withSizeKeepingCentre(bigW, bigH));
        noteTransitionKnob_->setBounds(lp.removeFromRight(bigW).withSizeKeepingCentre(bigW, bigH));

        auto midTol = lp.reduced(4, 2);
        toleranceLabel_.setBounds(midTol.removeFromTop(18));
        linkButton_.setBounds(midTol.removeFromBottom(26).withSizeKeepingCentre(72, 24));
        midTol.removeFromBottom(4);
        const int halfTol = midTol.getWidth() / 2;
        const int smallH = juce::jmin(94, midTol.getHeight());
        tolCentsKnob_->setBounds(midTol.removeFromLeft(halfTol).withSizeKeepingCentre(halfTol, smallH));
        tolTimeKnob_->setBounds(midTol.withSizeKeepingCentre(midTol.getWidth(), smallH));

        // Inside right panel
        auto rp = rightPanelBounds_.reduced(12, 10);
        correctionLabel_.setBounds(rp.removeFromTop(18));
        auto corrHeader = rp.removeFromTop(28);
        const int halfCorr = (corrHeader.getWidth() - 6) / 2;
        correctionOnButton_.setBounds(corrHeader.removeFromLeft(halfCorr).reduced(0, 2));
        corrHeader.removeFromLeft(6);
        correctionReadout_.setBounds(corrHeader.reduced(0, 2));

        formantModeButton_.setBounds(rp.removeFromBottom(28).reduced(2, 0));
        rp.removeFromBottom(2);
        formantModeLabel_.setBounds(rp.removeFromBottom(16));
        rp.removeFromBottom(6);
        const int corrSide = juce::jmin(rp.getWidth(), rp.getHeight(), 142);
        correctionKnob_->setBounds(rp.withSizeKeepingCentre(corrSide, corrSide));
    }
}
