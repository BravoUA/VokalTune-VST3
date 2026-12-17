@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul

echo ==================================================
echo   VokalTune VST3 / ARA2 - Windows Build Script
echo ==================================================
echo.

where git >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Git is not installed or not in PATH.
    echo Install Git from https://git-scm.com/download/win
    pause
    exit /b 1
)

where cmake >nul 2>&1
if errorlevel 1 (
    echo [ERROR] CMake is not installed or not in PATH.
    echo Install CMake ^(3.22+^) from https://cmake.org/download/
    pause
    exit /b 1
)

cd /d "%~dp0"

echo [1/3] Configuring CMake ^(downloads JUCE 8.0.6 and ARA_SDK 2.2.0 on first run^)...
cmake -B build -A x64 -DVOKALTUNE_BUILD_TESTS=ON
if errorlevel 1 (
    echo.
    echo [ERROR] CMake configuration failed.
    echo Make sure Visual Studio 2022 ^(or Build Tools^) with "Desktop development with C++" is installed.
    pause
    exit /b 1
)

echo.
echo [2/3] Building Release VST3 / ARA2 plugin ^(this may take 3-8 minutes the first time^)...
cmake --build build --config Release --target VokalTune_VST3 vokaltune_dsp_test --parallel
if errorlevel 1 (
    echo.
    echo [ERROR] Build failed.
    pause
    exit /b 1
)

if exist "build\Release\vokaltune_dsp_test.exe" (
    echo.
    echo Running DSP self-test...
    "build\Release\vokaltune_dsp_test.exe"
)

set "SRC_VST3=build\VokalTune_artefacts\Release\VST3\VokalTune.vst3"
set "DST_DIR=%LOCALAPPDATA%\Programs\Common\VST3"
set "DST_VST3=%DST_DIR%\VokalTune.vst3"

if not exist "%SRC_VST3%" (
    echo [ERROR] Could not find built plugin at %SRC_VST3%
    pause
    exit /b 1
)

echo.
echo [3/3] Installing to %DST_DIR% ^(no admin required^)...
if not exist "%DST_DIR%" mkdir "%DST_DIR%"
if exist "%DST_VST3%" rmdir /s /q "%DST_VST3%"
xcopy "%SRC_VST3%" "%DST_VST3%" /E /I /Y >nul

echo.
echo ==================================================
echo   DONE! Installed: %DST_VST3%
echo   Open REAPER -^> Options -^> Preferences -^> Plug-ins -^> VST -^> Re-scan.
echo   Add "VST3: VokalTune" on a vocal item or track ^(ARA2 activates automatically^).
echo   ^(Optional system-wide path: C:\Program Files\Common Files\VST3\^)
echo ==================================================
pause
