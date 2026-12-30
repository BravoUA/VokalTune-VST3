cmake_minimum_required(VERSION 3.22)

project(VokalTune VERSION 2.5.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

option(VOKALTUNE_BUILD_STANDALONE "Build Standalone app alongside VST3" ON)
option(VOKALTUNE_BUILD_TESTS "Build standalone C++ DSP unit test" ON)
set(VOKALTUNE_JUCE_DIR "" CACHE PATH "Optional local path to JUCE 8.0.6 checkout")
set(VOKALTUNE_ARA_SDK_DIR "" CACHE PATH "Optional local path to Celemony ARA_SDK (releases/2.2.0) checkout")

include(FetchContent)

if(VOKALTUNE_JUCE_DIR AND EXISTS "${VOKALTUNE_JUCE_DIR}/CMakeLists.txt")
    message(STATUS "Using local JUCE at ${VOKALTUNE_JUCE_DIR}")
    add_subdirectory("${VOKALTUNE_JUCE_DIR}" "${CMAKE_BINARY_DIR}/juce_build")
else()
    message(STATUS "Fetching JUCE 8.0.6...")
    FetchContent_Declare(
        juce
        GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
        GIT_TAG        8.0.6
        GIT_SHALLOW    TRUE
    )
    FetchContent_MakeAvailable(juce)
endif()

if(VOKALTUNE_ARA_SDK_DIR AND EXISTS "${VOKALTUNE_ARA_SDK_DIR}/ARA_API")
    set(_vokaltune_ara_dir "${VOKALTUNE_ARA_SDK_DIR}")
    message(STATUS "Using local ARA_SDK at ${_vokaltune_ara_dir}")
else()
    message(STATUS "Fetching Celemony ARA_SDK releases/2.2.0 (with ARA_API & ARA_Library)...")
    FetchContent_Declare(
        ara_sdk
        GIT_REPOSITORY         https://github.com/Celemony/ARA_SDK.git
        GIT_TAG                releases/2.2.0
        GIT_SUBMODULES         ARA_API ARA_Library
        GIT_SUBMODULES_RECURSE TRUE
    )
    FetchContent_MakeAvailable(ara_sdk)
    set(_vokaltune_ara_dir "${ara_sdk_SOURCE_DIR}")
endif()

# Must be called after JUCE is loaded and before juce_add_plugin()
juce_set_ara_sdk_path("${_vokaltune_ara_dir}")

set(_vokaltune_formats VST3)
if(APPLE)
    list(APPEND _vokaltune_formats AU)
endif()
if(VOKALTUNE_BUILD_STANDALONE)
    list(APPEND _vokaltune_formats Standalone)
endif()

juce_add_plugin(VokalTune
    VERSION                    2.5.0
    COMPANY_NAME               "BravoUA"
    COMPANY_WEBSITE            "https://bravoua.com"
    BUNDLE_ID                  "com.bravoua.vokaltune"
    PLUGIN_MANUFACTURER_CODE   BrUA
    PLUGIN_CODE                Vkt1
    PRODUCT_NAME               "VokalTune"
    FORMATS                    ${_vokaltune_formats}
    IS_SYNTH                   FALSE
    IS_MIDI_EFFECT             FALSE
    NEEDS_MIDI_INPUT           TRUE
    NEEDS_MIDI_OUTPUT          FALSE
    IS_ARA_EFFECT              TRUE
    EDITOR_WANTS_KEYBOARD_FOCUS FALSE
    COPY_PLUGIN_AFTER_BUILD    FALSE
    VST3_CATEGORIES            Fx "Pitch Shift"
    AU_MAIN_TYPE               kAudioUnitType_Effect
    ARA_ANALYSIS_TYPES         kARAContentTypeNotes
    ARA_TRANSFORMATION_FLAGS   kARAPlaybackTransformationNoChanges
)

juce_generate_juce_header(VokalTune)

target_sources(VokalTune
    PRIVATE
        Source/VocalDsp.h
        Source/DefaultPreset.h
        Source/PluginParameters.h
        Source/AraModel.h
        Source/PluginLookAndFeel.h
        Source/PluginProcessor.h
        Source/PluginProcessor.cpp
        Source/PluginEditor.h
        Source/PluginEditor.cpp
)

target_compile_definitions(VokalTune
    PUBLIC
        JUCE_WEB_BROWSER=0
        JUCE_USE_CURL=0
        JUCE_VST3_CAN_REPLACE_VST2=0
)

target_compile_options(VokalTune
    PRIVATE
        $<$<CXX_COMPILER_ID:MSVC>:/utf-8>
)

target_link_libraries(VokalTune
    PRIVATE
        juce::juce_audio_basics
        juce::juce_audio_devices
        juce::juce_audio_formats
        juce::juce_audio_processors
        juce::juce_audio_utils
        juce::juce_core
        juce::juce_data_structures
        juce::juce_events
        juce::juce_graphics
        juce::juce_gui_basics
        juce::juce_gui_extra
    PUBLIC
        juce::juce_recommended_config_flags
        juce::juce_recommended_lto_flags
)

if(VOKALTUNE_BUILD_TESTS)
    add_executable(vokaltune_dsp_test tests/dsp_test.cpp)
    target_compile_features(vokaltune_dsp_test PRIVATE cxx_std_17)
endif()
