#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "[1/3] Configuring CMake (macOS Universal arm64 + x86_64)..."
cmake -B build -G Xcode -DCMAKE_OSX_ARCHITECTURES="arm64;x86_64" -DVOKALTUNE_BUILD_TESTS=ON

echo "[2/3] Building VST3 + AU (Release)..."
cmake --build build --config Release --target VokalTune_VST3 VokalTune_AU vokaltune_dsp_test --parallel

./build/Release/vokaltune_dsp_test || true

echo "[3/3] Installing to user Audio Plug-Ins folders..."
mkdir -p "$HOME/Library/Audio/Plug-Ins/VST3/BravoUA" "$HOME/Library/Audio/Plug-Ins/Components"
rm -rf "$HOME/Library/Audio/Plug-Ins/VST3/BravoUA/VokalTune.vst3"
rm -rf "$HOME/Library/Audio/Plug-Ins/Components/VokalTune.component"
cp -R build/VokalTune_artefacts/Release/VST3/VokalTune.vst3 "$HOME/Library/Audio/Plug-Ins/VST3/BravoUA/"
cp -R build/VokalTune_artefacts/Release/AU/VokalTune.component "$HOME/Library/Audio/Plug-Ins/Components/"

echo "Done! Re-scan plugins in REAPER and open Developers -> BravoUA."
