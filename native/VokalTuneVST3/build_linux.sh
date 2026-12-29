#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "[1/3] Configuring CMake (Linux Release)..."
cmake -B build -DCMAKE_BUILD_TYPE=Release -DVOKALTUNE_BUILD_TESTS=ON

echo "[2/3] Building VST3 + DSP test..."
cmake --build build --target VokalTune_VST3 vokaltune_dsp_test --parallel

./build/vokaltune_dsp_test || true

echo "[3/3] Installing to ~/.vst3/BravoUA..."
mkdir -p "$HOME/.vst3/BravoUA"
rm -rf "$HOME/.vst3/BravoUA/VokalTune.vst3"
cp -R build/VokalTune_artefacts/Release/VST3/VokalTune.vst3 "$HOME/.vst3/BravoUA/"

echo "Done! Re-scan VST3 plugins in REAPER and open Developers -> BravoUA."
