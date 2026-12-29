# BravoUA — VokalTune VST3 / ARA2 (C++17 · JUCE 8 · ARA SDK 2.2)

Повноцінний вихідний проєкт нативного аудіоплагіна **VokalTune** від **BravoUA** (код виробника: `BrUA`) у форматах **VST3** (Windows / macOS / Linux) та **AU** (macOS) із підтримкою **ARA2 (Audio Random Access 2)** — працює як звичайний інсерт у реальному часі та як ARA2-редактор прямо на аудіокліпах у REAPER, Studio One, Cubase, Logic Pro. У списку розробників DAW усі плагіни компанії групуються разом у розділі **Developers → BravoUA**.

## Що всередині

- **DSP-ядро (`Source/VocalDsp.h`)**: визначення висоти тону YIN (з параболічною інтерполяцією), 9 ладів + 12-нотна маска, `Retune Speed`, `Flex-Tune`, `Humanize`, пригнічення та додавання вібрато (`-100..+100%`), збереження/зсув форманти, транспонування, еталонна частота (Hz), шумовий гейт, `Mix`, `Auto Key` (Krumhansl–Schmuckler) і стереофонічний гранулярний пітч-шифтер із кубічною інтерполяцією Ерміта.
- **ARA2 (`Source/AraModel.h`)**: фоновий аналіз вокального кліпу з сегментацією нот, передача нот хосту (`kARAContentTypeNotes`), неруйнівне ручне перетягування висоти кожної ноти (зберігається всередині проєкту DAW) і sample-accurate відтворення/рендер.
- **Інтерфейс (`Source/PluginEditor.*`, `Source/PluginLookAndFeel.h`)**: спокійна матова палітра (світла й темна теми), поворотні ручки, круглий індикатор пітчу `-100..+100¢` з `IN/OUT`-метрами, перемикач **Auto Mode / Graph (ARA)** та 4-октавна піаніно-клавіатура.
- **Ваші поточні налаштування**: записані у файл `Source/DefaultPreset.h` під час завантаження архіву з вебстудії.

---

## Спосіб 1: Зібрати у хмарі через GitHub (без встановлення Visual Studio)

Якщо не хочете ставити на ПК ~6 ГБ інструментів C++:

1. Розпакуйте цей архів в окрему папку.
2. Створіть безкоштовний репозиторій на [github.com](https://github.com) і завантажте туди весь вміст папки (разом із прихованою папкою `.github/workflows/build-vst3.yml`).
3. Відкрийте вкладку **Actions** у репозиторії — GitHub автоматично збере готові файли за ~5–10 хвилин:
   - `BravoUA-VokalTune-Windows-x64-VST3-ARA2`
   - `BravoUA-VokalTune-macOS-Universal-VST3-AU-ARA2`
   - `BravoUA-VokalTune-Linux-x64-VST3-ARA2`
4. Завантажте архів для Windows і скопіюйте папку `VokalTune.vst3` у спільну папку виробника:
   - `%LOCALAPPDATA%\Programs\Common\VST3\BravoUA\` (без прав адміністратора), або
   - `C:\Program Files\Common Files\VST3\BravoUA\`.

---

## Спосіб 2: Зібрати локально на Windows (1 клік)

Потрібно один раз встановити:
- [Git](https://git-scm.com/download/win)
- [CMake 3.22+](https://cmake.org/download/) (позначте *Add CMake to the system PATH*)
- [Visual Studio 2022 Community](https://visualstudio.microsoft.com/downloads/) (або *Build Tools for Visual Studio*) із компонентом **Desktop development with C++**

Далі просто двічі клікніть **`build_windows.bat`**.
Скрипт сам завантажить офіційні **JUCE 8.0.6** і **Celemony ARA_SDK 2.2.0**, скомпілює `VokalTune.vst3`, прожене DSP-тест і скопіює плагін у `%LOCALAPPDATA%\Programs\Common\VST3\BravoUA\`.

---

## Спосіб 3: macOS / Linux

- **macOS** (потрібні Xcode + CMake): `chmod +x build_macos.sh && ./build_macos.sh`
- **Linux** (GCC/CMake + бібліотеки JUCE, див. `.github/workflows/build-vst3.yml`): `chmod +x build_linux.sh && ./build_linux.sh`

---

## Як увімкнути ARA2 у REAPER

1. Відкрийте **Options → Preferences → Plug-ins → VST** і натисніть **Re-scan**.
2. Переконайтеся, що в **Preferences → Plug-ins → Compatibility** увімкнено **Enable ARA for plugins that support it**.
3. У вікні **FX** відкрийте **Developers → BravoUA** і додайте **VST3: VokalTune (BravoUA)** на вокальний аудіокліп (кнопка `FX` на самому айтемі) або на вокальну доріжку — у правому верхньому куті плагіна з’явиться напис **`ARA2 ACTIVE`**.
4. Перемкніть режим на **`Graph (ARA)`**, щоб бачити ноти кліпу й перетягувати їх вертикально по півтонах (тримайте `Shift` для плавного підлаштування, подвійний клік скидає ноту).

---

## Ліцензії сторонніх SDK

Під час збірки CMake завантажує **JUCE 8** (AGPLv3 / JUCE 8 EULA) та **Celemony ARA SDK 2.2.0** (Apache 2.0 / ARA SDK license). Якщо плануєте комерційне розповсюдження скомпільованого бінарного файлу, ознайомтеся з умовами JUCE 8 та ARA SDK.
