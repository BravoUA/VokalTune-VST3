#pragma once

#include <JuceHeader.h>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdlib>
#include <functional>
#include <map>
#include <memory>
#include <vector>

#include "VocalDsp.h"

#if JucePlugin_Enable_ARA

namespace vokaltune {

struct ProcessingLockInterface {
    virtual ~ProcessingLockInterface() = default;
    virtual juce::ScopedTryReadLock getProcessingLock() = 0;
};

class SharedAraTimeSliceThread final : public juce::TimeSliceThread {
public:
    SharedAraTimeSliceThread()
        : juce::TimeSliceThread("VokalTune ARA Sample Reader") {
        startThread(juce::Thread::Priority::high);
    }
};

class PossiblyBufferedReader {
public:
    PossiblyBufferedReader() = default;

    explicit PossiblyBufferedReader(std::unique_ptr<juce::BufferingAudioReader> readerIn)
        : setTimeoutFn([ptr = readerIn.get()](int ms) { ptr->setReadTimeout(ms); }),
          reader(std::move(readerIn)) {}

    explicit PossiblyBufferedReader(std::unique_ptr<juce::AudioFormatReader> readerIn)
        : reader(std::move(readerIn)) {}

    void setReadTimeout(int ms) const {
        if (setTimeoutFn) setTimeoutFn(ms);
    }

    juce::AudioFormatReader* get() const noexcept { return reader.get(); }

private:
    std::function<void(int)> setTimeoutFn;
    std::unique_ptr<juce::AudioFormatReader> reader;
};

// Shared between VokalTuneAudioSource and background worker jobs so workers never dereference a destroyed ARAAudioSource
struct SourceAnalysisStore {
    std::atomic<bool> alive{true};
    std::atomic<bool> analyzed{false};
    std::atomic<bool> analyzing{false};
    std::atomic<uint32_t> revision{0};
    mutable juce::SpinLock lock;
    std::shared_ptr<const OfflineAnalysisResult> result;

    void setResult(std::shared_ptr<const OfflineAnalysisResult> next) {
        {
            const juce::SpinLock::ScopedLockType guard(lock);
            result = std::move(next);
        }
        analyzed.store(true, std::memory_order_release);
        analyzing.store(false, std::memory_order_release);
        revision.fetch_add(1, std::memory_order_acq_rel);
    }

    std::shared_ptr<const OfflineAnalysisResult> getResult() const {
        const juce::SpinLock::ScopedLockType guard(lock);
        return result;
    }

    std::shared_ptr<const OfflineAnalysisResult> tryGetResult() const noexcept {
        const juce::SpinLock::ScopedTryLockType guard(lock);
        if (!guard.isLocked()) return {};
        return result;
    }
};

// Stores background pitch analysis & note segmentation for an ARA audio clip
class VokalTuneAudioSource final : public juce::ARAAudioSource {
public:
    using juce::ARAAudioSource::ARAAudioSource;

    std::shared_ptr<SourceAnalysisStore> store = std::make_shared<SourceAnalysisStore>();

    bool isAnalyzed() const noexcept { return store->analyzed.load(std::memory_order_acquire); }
    bool isAnalyzing() const noexcept { return store->analyzing.load(std::memory_order_acquire); }
    uint32_t getRevision() const noexcept { return store->revision.load(std::memory_order_acquire); }
    std::shared_ptr<const OfflineAnalysisResult> getAnalysisResult() const { return store->getResult(); }
    std::shared_ptr<const OfflineAnalysisResult> tryGetAnalysisResult() const noexcept { return store->tryGetResult(); }
};

// Stores non-destructive per-note pitch edits for an ARA audio modification (persisted in DAW project)
class VokalTuneAudioModification final : public juce::ARAAudioModification {
public:
    VokalTuneAudioModification(juce::ARAAudioSource* audioSource,
                               ARA::ARAAudioModificationHostRef hostRef,
                               const juce::ARAAudioModification* optionalModificationToClone)
        : juce::ARAAudioModification(audioSource, hostRef, optionalModificationToClone) {
        if (optionalModificationToClone != nullptr) {
            const auto* other = static_cast<const VokalTuneAudioModification*>(optionalModificationToClone);
            noteOffsets_ = other->getAllOffsets();
            revision.store(other->revision.load(std::memory_order_relaxed), std::memory_order_relaxed);
        }
    }

    std::atomic<uint32_t> revision{0};

    void setNoteOffset(int noteIndex, float semitones, bool notifyHost) {
        const float clamped = juce::jlimit(-12.0f, 12.0f, semitones);
        {
            const juce::SpinLock::ScopedLockType lock(editLock_);
            if (std::fabs(clamped) < 0.01f) {
                noteOffsets_.erase(noteIndex);
            } else {
                noteOffsets_[noteIndex] = clamped;
            }
        }
        revision.fetch_add(1, std::memory_order_acq_rel);
        notifyContentChanged(juce::ARAContentUpdateScopes::samplesAreAffected(), notifyHost);
        for (auto* region : getPlaybackRegions()) {
            region->notifyContentChanged(juce::ARAContentUpdateScopes::samplesAreAffected(), notifyHost);
        }
    }

    void replaceAllOffsets(std::map<int, float> nextOffsets, bool notifyHost) {
        {
            const juce::SpinLock::ScopedLockType lock(editLock_);
            noteOffsets_ = std::move(nextOffsets);
        }
        revision.fetch_add(1, std::memory_order_acq_rel);
        notifyContentChanged(juce::ARAContentUpdateScopes::samplesAreAffected(), notifyHost);
        for (auto* region : getPlaybackRegions()) {
            region->notifyContentChanged(juce::ARAContentUpdateScopes::samplesAreAffected(), notifyHost);
        }
    }

    float getNoteOffset(int noteIndex) const {
        const juce::SpinLock::ScopedLockType lock(editLock_);
        const auto it = noteOffsets_.find(noteIndex);
        return it != noteOffsets_.end() ? it->second : 0.0f;
    }

    float tryGetNoteOffset(int noteIndex) const noexcept {
        const juce::SpinLock::ScopedTryLockType lock(editLock_);
        if (!lock.isLocked()) return 0.0f;
        const auto it = noteOffsets_.find(noteIndex);
        return it != noteOffsets_.end() ? it->second : 0.0f;
    }

    std::map<int, float> getAllOffsets() const {
        const juce::SpinLock::ScopedLockType lock(editLock_);
        return noteOffsets_;
    }

    bool hasEdits() const {
        const juce::SpinLock::ScopedLockType lock(editLock_);
        return !noteOffsets_.empty();
    }

private:
    mutable juce::SpinLock editLock_;
    std::map<int, float> noteOffsets_;
};

// Exposes detected vocal notes to ARA2 hosts (e.g. REAPER note queries)
class VokalTuneNoteContentReader final : public ARA::PlugIn::ContentReader {
public:
    VokalTuneNoteContentReader(const std::shared_ptr<const OfflineAnalysisResult>& analysis,
                               const ARA::ARAContentTimeRange* range,
                               float referenceHz) {
        if (!analysis || analysis->sampleRate <= 0.0) return;
        const double invSr = 1.0 / analysis->sampleRate;
        for (const auto& seg : analysis->notes) {
            const double startSec = static_cast<double>(seg.startSample) * invSr;
            const double durSec = static_cast<double>(seg.lengthSamples) * invSr;
            if (range != nullptr) {
                const double rangeEnd = range->start + range->duration;
                if (startSec + durSec < range->start || startSec >= rangeEnd) continue;
            }
            ARA::ARAContentNote note{};
            note.frequency = midiToFreq(seg.averageMidi, referenceHz);
            note.pitchNumber = static_cast<ARA::ARAPitchNumber>(juce::jlimit(0, 127, seg.nearestMidi));
            note.volume = juce::jlimit(0.05f, 1.0f, seg.peakRms * 2.0f);
            note.startPosition = startSec;
            note.attackDuration = 0.0;
            note.noteDuration = durSec;
            note.signalDuration = durSec;
            notes_.push_back(note);
        }
    }

    ARA::ARAInt32 getEventCount() noexcept override {
        return static_cast<ARA::ARAInt32>(notes_.size());
    }

    const void* getDataForEvent(ARA::ARAInt32 eventIndex) noexcept override {
        if (eventIndex < 0 || static_cast<size_t>(eventIndex) >= notes_.size()) return nullptr;
        return &notes_[static_cast<size_t>(eventIndex)];
    }

private:
    std::vector<ARA::ARAContentNote> notes_;
};

// Sample-accurate ARA2 playback renderer applying global Auto-Tune + manual per-note offsets
class VokalTunePlaybackRenderer final : public juce::ARAPlaybackRenderer {
public:
    VokalTunePlaybackRenderer(ARA::PlugIn::DocumentController* dc,
                              ProcessingLockInterface& lockIn,
                              AtomicTunerParams& sharedParamsIn,
                              AtomicTelemetry& sharedTelemetryIn,
                              std::function<void(VokalTunePlaybackRenderer*)> onDestroyIn)
        : juce::ARAPlaybackRenderer(dc),
          lockInterface_(lockIn),
          sharedParams_(sharedParamsIn),
          sharedTelemetry_(sharedTelemetryIn),
          onDestroy_(std::move(onDestroyIn)) {}

    ~VokalTunePlaybackRenderer() override {
        if (onDestroy_) onDestroy_(this);
    }

    void prepareToPlay(double sampleRateIn,
                       int maximumSamplesPerBlockIn,
                       int numChannelsIn,
                       juce::AudioProcessor::ProcessingPrecision,
                       AlwaysNonRealtime alwaysNonRealtime) override {
        sampleRate_ = std::max(8000.0, sampleRateIn);
        maxBlockSize_ = std::max(64, maximumSamplesPerBlockIn);
        numChannels_ = std::max(1, numChannelsIn);
        useBufferedReader_ = (alwaysNonRealtime == AlwaysNonRealtime::no);

        tempBuffer_.setSize(numChannels_, maxBlockSize_, false, true, true);
        engine_.prepare(sampleRate_, numChannels_);
        lastSongSample_ = -1;
        rebuildReaders();
    }

    void releaseResources() override {
        audioSourceReaders_.clear();
        tempBuffer_.setSize(0, 0);
        lastSongSample_ = -1;
    }

    bool processBlock(juce::AudioBuffer<float>& buffer,
                      juce::AudioProcessor::Realtime realtime,
                      const juce::AudioPlayHead::PositionInfo& positionInfo) noexcept override {
        const auto readLock = lockInterface_.getProcessingLock();
        if (!readLock.isLocked()) {
            buffer.clear();
            return true;
        }

        const int numSamples = buffer.getNumSamples();
        const auto timeOpt = positionInfo.getTimeInSamples();
        if (!timeOpt.hasValue() || !positionInfo.getIsPlaying() || numSamples <= 0) {
            buffer.clear();
            sharedTelemetry_.signalDetected.store(false, std::memory_order_relaxed);
            sharedTelemetry_.confidence.store(0.0f, std::memory_order_relaxed);
            const float prevIn = sharedTelemetry_.inputLevelDb.load(std::memory_order_relaxed);
            const float prevOut = sharedTelemetry_.outputLevelDb.load(std::memory_order_relaxed);
            sharedTelemetry_.inputLevelDb.store(std::max(-60.0f, prevIn - 4.0f), std::memory_order_relaxed);
            sharedTelemetry_.outputLevelDb.store(std::max(-60.0f, prevOut - 4.0f), std::memory_order_relaxed);
            return true;
        }

        const juce::int64 timeInSamples = *timeOpt;
        if (lastSongSample_ >= 0 && std::abs(timeInSamples - lastSongSample_) > static_cast<juce::int64>(maxBlockSize_) * 2) {
            engine_.reset();
        }
        lastSongSample_ = timeInSamples + static_cast<juce::int64>(numSamples);

        const auto blockRange = juce::Range<juce::int64>::withStartAndLength(timeInSamples, static_cast<juce::int64>(numSamples));
        const TunerParamsSnapshot params = sharedParams_.load();
        bool didRenderAny = false;
        bool success = true;

        for (const auto* playbackRegion : getPlaybackRegions()) {
            const auto playbackSampleRange = playbackRegion->getSampleRange(
                sampleRate_, juce::ARAPlaybackRegion::IncludeHeadAndTail::no);
            auto renderRange = blockRange.getIntersectionWith(playbackSampleRange);
            if (renderRange.isEmpty()) continue;

            const juce::Range<juce::int64> modSampleRange{
                playbackRegion->getStartInAudioModificationSamples(),
                playbackRegion->getEndInAudioModificationSamples()
            };
            const juce::int64 modOffset = modSampleRange.getStart() - playbackSampleRange.getStart();
            renderRange = renderRange.getIntersectionWith(modSampleRange.movedToStartAt(playbackSampleRange.getStart()));
            if (renderRange.isEmpty()) continue;

            const auto* mod = playbackRegion->getAudioModification<VokalTuneAudioModification>();
            auto* source = mod->getAudioSource<VokalTuneAudioSource>();
            if (source == nullptr || std::fabs(source->getSampleRate() - sampleRate_) > 1.0) {
                success = false;
                continue;
            }

            const auto it = audioSourceReaders_.find(source);
            if (it == audioSourceReaders_.end() || it->second.get() == nullptr) {
                success = false;
                continue;
            }

            it->second.setReadTimeout(realtime == juce::AudioProcessor::Realtime::no ? 150 : 0);

            const int numToRead = static_cast<int>(std::min<juce::int64>(renderRange.getLength(), static_cast<juce::int64>(maxBlockSize_)));
            const int startInBuffer = static_cast<int>(renderRange.getStart() - blockRange.getStart());
            const juce::int64 startInSource = renderRange.getStart() + modOffset;

            tempBuffer_.clear(0, numToRead);
            if (!it->second.get()->read(&tempBuffer_, 0, numToRead, startInSource, true, true)) {
                success = false;
                continue;
            }

            const int procCh = std::min(buffer.getNumChannels(), tempBuffer_.getNumChannels());
            auto analysis = source->tryGetAnalysisResult();
            constexpr int kSubBlock = 32;
            float* subPtrs[8]{};
            const int safeCh = std::min(procCh, 8);
            float blockInDb = -60.0f;
            float blockOutDb = -60.0f;
            for (int off = 0; off < numToRead; off += kSubBlock) {
                const int subLen = std::min(kSubBlock, numToRead - off);
                float extraSemitones = 0.0f;
                if (analysis) {
                    const int64_t midSample = static_cast<int64_t>(startInSource) + off + subLen / 2;
                    for (size_t i = 0; i < analysis->notes.size(); ++i) {
                        const auto& seg = analysis->notes[i];
                        if (midSample >= seg.startSample && midSample < seg.startSample + seg.lengthSamples) {
                            extraSemitones = mod->tryGetNoteOffset(static_cast<int>(i));
                            break;
                        }
                        if (seg.startSample > midSample) break;
                    }
                }
                for (int ch = 0; ch < safeCh; ++ch) {
                    subPtrs[ch] = tempBuffer_.getWritePointer(ch, off);
                }
                engine_.processBlock(subPtrs, safeCh, subLen, params, &sharedTelemetry_, extraSemitones);
                blockInDb = std::max(blockInDb, sharedTelemetry_.inputLevelDb.load(std::memory_order_relaxed));
                blockOutDb = std::max(blockOutDb, sharedTelemetry_.outputLevelDb.load(std::memory_order_relaxed));
            }
            sharedTelemetry_.inputLevelDb.store(blockInDb, std::memory_order_relaxed);
            sharedTelemetry_.outputLevelDb.store(blockOutDb, std::memory_order_relaxed);

            if (!didRenderAny) {
                buffer.clear();
                for (int ch = 0; ch < procCh; ++ch) {
                    buffer.copyFrom(ch, startInBuffer, tempBuffer_, ch, 0, numToRead);
                }
                didRenderAny = true;
            } else {
                for (int ch = 0; ch < procCh; ++ch) {
                    buffer.addFrom(ch, startInBuffer, tempBuffer_, ch, 0, numToRead);
                }
            }
        }

        if (!didRenderAny) {
            buffer.clear();
            sharedTelemetry_.signalDetected.store(false, std::memory_order_relaxed);
            sharedTelemetry_.confidence.store(0.0f, std::memory_order_relaxed);
            const float prevIn = sharedTelemetry_.inputLevelDb.load(std::memory_order_relaxed);
            const float prevOut = sharedTelemetry_.outputLevelDb.load(std::memory_order_relaxed);
            sharedTelemetry_.inputLevelDb.store(std::max(-60.0f, prevIn - 4.0f), std::memory_order_relaxed);
            sharedTelemetry_.outputLevelDb.store(std::max(-60.0f, prevOut - 4.0f), std::memory_order_relaxed);
        }
        return success;
    }

    using ARARenderer::processBlock;

    void ensureReaderForSource(juce::ARAAudioSource* source) {
        if (source == nullptr || !source->isSampleAccessEnabled()) return;
        if (audioSourceReaders_.find(source) != audioSourceReaders_.end()) return;
        auto reader = std::make_unique<juce::ARAAudioSourceReader>(source);
        if (!useBufferedReader_) {
            audioSourceReaders_.emplace(source, PossiblyBufferedReader{std::move(reader)});
        } else {
            const int readAhead = juce::jmax(4 * maxBlockSize_, juce::roundToInt(1.5 * sampleRate_));
            audioSourceReaders_.emplace(
                source,
                PossiblyBufferedReader{std::make_unique<juce::BufferingAudioReader>(
                    reader.release(), *sharedTimeSliceThread_, readAhead)});
        }
    }

    void removeReaderForSource(juce::ARAAudioSource* source) {
        audioSourceReaders_.erase(source);
    }

private:
    void rebuildReaders() {
        audioSourceReaders_.clear();
        for (const auto* region : getPlaybackRegions()) {
            auto* source = region->getAudioModification()->getAudioSource();
            ensureReaderForSource(source);
        }
    }

    ProcessingLockInterface& lockInterface_;
    AtomicTunerParams& sharedParams_;
    AtomicTelemetry& sharedTelemetry_;
    std::function<void(VokalTunePlaybackRenderer*)> onDestroy_;
    double sampleRate_ = 48000.0;
    int maxBlockSize_ = 512;
    int numChannels_ = 2;
    bool useBufferedReader_ = true;
    juce::int64 lastSongSample_ = -1;
    juce::AudioBuffer<float> tempBuffer_;
    VocalTunerEngine engine_;
    juce::SharedResourcePointer<SharedAraTimeSliceThread> sharedTimeSliceThread_;
    std::map<juce::ARAAudioSource*, PossiblyBufferedReader> audioSourceReaders_;
};

// Coordinates ARA2 document lifecycle, background pitch analysis, and archive persistence
class VokalTuneDocumentController final : public juce::ARADocumentControllerSpecialisation,
                                          public ProcessingLockInterface {
public:
    using juce::ARADocumentControllerSpecialisation::ARADocumentControllerSpecialisation;

    ~VokalTuneDocumentController() override {
        analysisPool_.removeAllJobs(true, 4000);
    }

    AtomicTunerParams sharedParams;
    AtomicTelemetry sharedTelemetry;
    std::atomic<bool> hasEditorParams{false};
    std::atomic<bool> hasAnyParams{false};

    void updateSharedParams(const TunerParamsSnapshot& next, bool fromEditorOrUser) noexcept {
        if (fromEditorOrUser) {
            sharedParams.store(next);
            hasEditorParams.store(true, std::memory_order_release);
            hasAnyParams.store(true, std::memory_order_release);
        } else if (!hasEditorParams.load(std::memory_order_acquire)) {
            sharedParams.store(next);
            hasAnyParams.store(true, std::memory_order_release);
        }
    }

    juce::ScopedTryReadLock getProcessingLock() override {
        return juce::ScopedTryReadLock(processBlockLock_);
    }

    void startAnalysisIfNeeded(VokalTuneAudioSource* source, bool forceReanalyze = false) {
        if (source == nullptr || !source->isSampleAccessEnabled()) return;
        auto store = source->store;
        if (!forceReanalyze && store->analyzed.load(std::memory_order_acquire)) return;
        bool expected = false;
        if (!store->analyzing.compare_exchange_strong(expected, true)) return;
        if (forceReanalyze) {
            store->analyzed.store(false, std::memory_order_release);
        }

        const double sr = source->getSampleRate();
        const juce::int64 total = source->getSampleCount();
        const int chCount = static_cast<int>(source->getChannelCount());
        if (sr <= 0.0 || total <= 0 || chCount <= 0) {
            store->analyzing.store(false, std::memory_order_release);
            return;
        }

        const juce::int64 maxAnalyze = static_cast<juce::int64>(sr * 720.0); // 12 min cap
        const juce::int64 samplesToRead = std::min(total, maxAnalyze);

        auto reader = std::make_shared<juce::ARAAudioSourceReader>(source);
        if (!reader->isValid()) {
            store->analyzing.store(false, std::memory_order_release);
            return;
        }
        const auto params = sharedParams.load();
        const float analysisGateDb = std::min(params.inputGateDb, -48.0f);

        source->notifyAnalysisProgressStarted();
        analysisPool_.addJob([source, store, reader, samplesToRead, sr, chCount, params, analysisGateDb]() {
            if (!store->alive.load(std::memory_order_acquire) || !reader->isValid()) return;

            std::vector<float> mono(static_cast<size_t>(samplesToRead), 0.0f);
            constexpr int kChunk = 16384;
            juce::AudioBuffer<float> chunk(std::min(2, chCount), kChunk);

            juce::int64 pos = 0;
            while (pos < samplesToRead) {
                if (!store->alive.load(std::memory_order_acquire) || !reader->isValid()) return;
                const int n = static_cast<int>(std::min<juce::int64>(kChunk, samplesToRead - pos));
                if (!reader->read(&chunk, 0, n, pos, true, chCount > 1)) break;

                const float* l = chunk.getReadPointer(0);
                const float* r = (chunk.getNumChannels() > 1) ? chunk.getReadPointer(1) : nullptr;
                for (int i = 0; i < n; ++i) {
                    mono[static_cast<size_t>(pos + i)] = r != nullptr ? 0.5f * (l[i] + r[i]) : l[i];
                }
                pos += n;
            }

            if (!store->alive.load(std::memory_order_acquire)) return;
            auto result = std::make_shared<OfflineAnalysisResult>(analyzeMonoBufferOffline(
                mono.data(), static_cast<int64_t>(pos), sr,
                static_cast<VocalRange>(params.inputType),
                analysisGateDb,
                params.referencePitchHz));

            if (!store->alive.load(std::memory_order_acquire)) return;
            store->setResult(result);

            juce::MessageManager::callAsync([source, store]() {
                if (!store->alive.load(std::memory_order_acquire)) return;
                source->notifyAnalysisProgressCompleted();
            });
        });
    }

protected:
    void willBeginEditing(juce::ARADocument*) override {
        processBlockLock_.enterWrite();
    }

    void didEndEditing(juce::ARADocument*) override {
        processBlockLock_.exitWrite();
    }

    juce::ARAAudioSource* doCreateAudioSource(juce::ARADocument* document,
                                              ARA::ARAAudioSourceHostRef hostRef) override {
        return new VokalTuneAudioSource(document, hostRef);
    }

    juce::ARAAudioModification* doCreateAudioModification(
        juce::ARAAudioSource* audioSource,
        ARA::ARAAudioModificationHostRef hostRef,
        const juce::ARAAudioModification* optionalModificationToClone) override {
        return new VokalTuneAudioModification(audioSource, hostRef, optionalModificationToClone);
    }

    juce::ARAPlaybackRenderer* doCreatePlaybackRenderer() override {
        auto* renderer = new VokalTunePlaybackRenderer(
            getDocumentController(), *this, sharedParams, sharedTelemetry,
            [this](VokalTunePlaybackRenderer* dying) {
                renderers_.erase(std::remove(renderers_.begin(), renderers_.end(), dying), renderers_.end());
            });
        renderers_.push_back(renderer);
        return renderer;
    }

    void didEnableAudioSourceSamplesAccess(juce::ARAAudioSource* audioSource, bool isEnabled) override {
        auto* src = static_cast<VokalTuneAudioSource*>(audioSource);
        if (isEnabled) {
            for (auto* r : renderers_) r->ensureReaderForSource(audioSource);
            startAnalysisIfNeeded(src);
        } else {
            for (auto* r : renderers_) r->removeReaderForSource(audioSource);
        }
    }

    void willDestroyAudioSource(juce::ARAAudioSource* audioSource) override {
        auto* src = static_cast<VokalTuneAudioSource*>(audioSource);
        src->store->alive.store(false, std::memory_order_release);
        for (auto* r : renderers_) r->removeReaderForSource(audioSource);
    }

    bool doIsAudioSourceContentAvailable(const ARA::PlugIn::AudioSource* audioSource,
                                         ARA::ARAContentType type) override {
        if (type != ARA::kARAContentTypeNotes) return false;
        const auto* src = static_cast<const VokalTuneAudioSource*>(audioSource);
        return src->isAnalyzed();
    }

    ARA::ARAContentGrade doGetAudioSourceContentGrade(const ARA::PlugIn::AudioSource* audioSource,
                                                      ARA::ARAContentType type) override {
        if (type == ARA::kARAContentTypeNotes) {
            const auto* src = static_cast<const VokalTuneAudioSource*>(audioSource);
            if (src->isAnalyzed()) return ARA::kARAContentGradeDetected;
        }
        return ARA::kARAContentGradeInitial;
    }

    ARA::PlugIn::ContentReader* doCreateAudioSourceContentReader(
        ARA::PlugIn::AudioSource* audioSource,
        ARA::ARAContentType type,
        const ARA::ARAContentTimeRange* range) override {
        if (type != ARA::kARAContentTypeNotes) return nullptr;
        auto* src = static_cast<VokalTuneAudioSource*>(audioSource);
        return new VokalTuneNoteContentReader(
            src->getAnalysisResult(), range, sharedParams.referencePitchHz.load(std::memory_order_relaxed));
    }

    bool doIsAudioSourceContentAnalysisIncomplete(const ARA::PlugIn::AudioSource* audioSource,
                                                  ARA::ARAContentType type) override {
        if (type != ARA::kARAContentTypeNotes) return false;
        const auto* src = static_cast<const VokalTuneAudioSource*>(audioSource);
        return !src->isAnalyzed();
    }

    void doRequestAudioSourceContentAnalysis(ARA::PlugIn::AudioSource* audioSource,
                                             std::vector<ARA::ARAContentType> const& contentTypes) override {
        for (auto type : contentTypes) {
            if (type == ARA::kARAContentTypeNotes) {
                startAnalysisIfNeeded(static_cast<VokalTuneAudioSource*>(audioSource));
                break;
            }
        }
    }

    bool doRestoreObjectsFromStream(juce::ARAInputStream& input,
                                    const juce::ARARestoreObjectsFilter* filter) override {
        auto* arch = getDocumentController()->getHostArchivingController();
        const int32_t version = input.readInt();
        if (version != 1) {
            arch->notifyDocumentUnarchivingProgress(1.0f);
            return false;
        }
        const juce::int64 numMods = input.readInt64();
        if (numMods < 0 || numMods > 100000) {
            arch->notifyDocumentUnarchivingProgress(1.0f);
            return false;
        }
        for (juce::int64 i = 0; i < numMods; ++i) {
            arch->notifyDocumentUnarchivingProgress(numMods > 0 ? static_cast<float>(i) / static_cast<float>(numMods) : 1.0f);
            const juce::String persistentId = input.readString();
            const int32_t numEdits = input.readInt();
            if (numEdits < 0 || numEdits > 1000000) {
                arch->notifyDocumentUnarchivingProgress(1.0f);
                return false;
            }
            std::map<int, float> offsets;
            for (int32_t e = 0; e < numEdits; ++e) {
                const int32_t idx = input.readInt();
                const float semi = input.readFloat();
                if (std::fabs(semi) >= 0.01f) offsets[idx] = juce::jlimit(-12.0f, 12.0f, semi);
            }
            if (auto* mod = filter->getAudioModificationToRestoreStateWithID<VokalTuneAudioModification>(persistentId.toRawUTF8())) {
                mod->replaceAllOffsets(std::move(offsets), false);
            }
        }
        arch->notifyDocumentUnarchivingProgress(1.0f);
        return !input.failed();
    }

    bool doStoreObjectsToStream(juce::ARAOutputStream& output,
                                const juce::ARAStoreObjectsFilter* filter) override {
        auto* arch = getDocumentController()->getHostArchivingController();
        const juce::ScopeGuard done{[arch] { arch->notifyDocumentArchivingProgress(1.0f); }};

        const auto& mods = filter->getAudioModificationsToStore<VokalTuneAudioModification>();
        if (!output.writeInt(1)) return false;
        if (!output.writeInt64(static_cast<int64_t>(mods.size()))) return false;

        for (size_t i = 0; i < mods.size(); ++i) {
            arch->notifyDocumentArchivingProgress(static_cast<float>(i) / static_cast<float>(std::max<size_t>(1, mods.size())));
            if (!output.writeString(mods[i]->getPersistentID())) return false;
            const auto offsets = mods[i]->getAllOffsets();
            if (!output.writeInt(static_cast<int32_t>(offsets.size()))) return false;
            for (const auto& kv : offsets) {
                if (!output.writeInt(static_cast<int32_t>(kv.first))) return false;
                if (!output.writeFloat(kv.second)) return false;
            }
        }
        return true;
    }

private:
    juce::ReadWriteLock processBlockLock_;
    juce::ThreadPool analysisPool_{1};
    std::vector<VokalTunePlaybackRenderer*> renderers_;
};

} // namespace vokaltune

#endif // JucePlugin_Enable_ARA
