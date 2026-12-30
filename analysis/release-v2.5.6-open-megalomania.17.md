**Public beta build of Open Megalomania**, based on Open Historia 2.5.6 (31 December 2026).

This release puts **Open Megalomania on Windows** as its own desktop application. Download **`Open-Megalomania-Setup.exe`** from the assets below and play the same `.16` build in its own window, with its own installer, shortcuts and save library - no browser tab and no server to start yourself.

The game is the **Stage 4** build from `.16`: self-acting computer nations, the **AI Command** desk in the Actions panel, and engine-first time skips, on top of captures and control (Stage 3) and the land operations and supply of Stage 1+2. `.17` adds the Windows packaging and one new minor update notice, **Open Megalomania on Windows**; it changes no game rules or saves.

![The new Windows desktop notice - Open Megalomania on Windows](https://github.com/Amyclas-Melinoe/open-megalomania/blob/v2.5.6-open-megalomania.17/analysis/windows-desktop-ui/notice-windows-desktop.png)

## Download the Windows app

- **Installer:** [`Open-Megalomania-Setup.exe`](https://github.com/Amyclas-Melinoe/open-megalomania/releases/download/v2.5.6-open-megalomania.17/Open-Megalomania-Setup.exe) - **Windows 10/11 x64**, 196,240,188 bytes (about 187 MB). Electron 44.1.1; assisted NSIS installer for the current user, with a selectable install folder, Desktop and Start Menu shortcuts, and an **Uninstall Open Megalomania** entry.
- **SHA-256:** `46c8f96c16498a73cdcc3534cbe256c6622eae593625dc4a475a5c53a637eba2`. The same checksum is in the [`SHA256SUMS.txt`](https://github.com/Amyclas-Melinoe/open-megalomania/releases/download/v2.5.6-open-megalomania.17/SHA256SUMS.txt) asset.
- **Unsigned:** the installer has no code-signing certificate, so Windows may show "Windows protected your PC". Choose **More info**, then **Run anyway**.
- **First launch:** the app downloads the pinned world-map data (six files, about 145 MB) from the upstream Open Historia `map-data` release, verifies it, and opens the game. The setup window is titled **Setting up Open Megalomania**; if the download cannot finish it offers **Try again** or **Continue without the map**. Later launches use the files already on disk.

## What is new

### Open Megalomania on Windows

- **Its own application.** The fork installs under its own application id (`io.github.amyclas-melinoe.open-megalomania`) and product name **Open Megalomania**, with its own executable, shortcuts, uninstall entry and its own profile and save library at **`%APPDATA%\Open Megalomania`**. It is a separate application from the Open Historia desktop app and its beta: installing one leaves the other alone, and the two never share saves.
- **Installs, plays, uninstalls cleanly.** The per-user installer lets you pick the folder; uninstalling removes the program and shortcuts and keeps your games and settings (delete `%APPDATA%\Open Megalomania` by hand for a clean removal).
- **No self-update and no counting.** Both updaters are disabled for the fork and the build carries no update feed (`app-update.yml` is absent, `latest.yml` is not produced); the setup screen does not offer upstream's Native or Beta builds. A newer installer is how you move to a newer version. The fork sends no install count and no visit count (`/api/app-kind` answers `{"app":"uncounted"}` - no consent prompt and no analytics tag).
- **Same game as `.16`.** Everything from the `.16` release is here - self-acting computer nations and AI Command (Stage 4), captures and control (Stage 3), land operations, supply, readiness and manpower (Stages 1+2), the modern economy, twelve warship classes, echelons and Tiny Planet. See the [`.16` release notes](https://github.com/Amyclas-Melinoe/open-megalomania/releases/tag/v2.5.6-open-megalomania.16) and the [Stage 4 write-up](https://github.com/Amyclas-Melinoe/open-megalomania/blob/v2.5.6-open-megalomania.17/analysis/stage4-update.md).
- **An update notice for the new platform.** The vault door shows a new **minor** notice, `2026-12-windows-desktop` - one plain card titled **Open Megalomania on Windows** with four lines: where the installer is and how it runs; its own window and library apart from Open Historia; the same game including AI Command and no self-update; and the unsigned SmartScreen step (**More info**, then **Run anyway**).

### Packaging for maintainers

- **New `electron-builder.fork.yml`:** the fork's complete Windows NSIS config (`productName: Open Megalomania`, own `appId`, AGPL-3.0-or-later copyright, x64 NSIS, shortcuts and uninstall naming, `deleteAppDataOnUninstall: false`, `publish: null`). The `fork` channel is stamped by `scripts/stamp-channel.mjs fork`; `electron/channel.cjs`, `electron/bootstrap.cjs`, `electron/main.cjs` and `electron/setup.html` give the build its own app name, profile, setup window title and update/counting opt-outs.
- **New `npm run dist:win:fork`:** stamps the fork channel, requires the FMG generator, builds `dist`, packs the installer with the fork config and clears the stamp. The installer is published by hand; `server/forkPackaging.test.js` keeps the identity, no-upstream-update, NSIS and script rules honest.
- **Additive English catalog:** five new notice strings, taking `public/lang/catalog-en.json` from 16,460 to **16,465**; prompt catalog unchanged at 37 passages. No language packs were regenerated.
- **Hand-off and evidence:** [Windows desktop app - the `.17` installer, packaging and verification](https://github.com/Amyclas-Melinoe/open-megalomania/blob/v2.5.6-open-megalomania.17/analysis/windows-desktop.md) and [`analysis/windows-desktop-ui/`](https://github.com/Amyclas-Melinoe/open-megalomania/tree/v2.5.6-open-megalomania.17/analysis/windows-desktop-ui/).

## Verification and evidence

- **Test suite:** `npm test` -> **9,783 tests, 9,780 pass, 0 fail, 1 skipped, 2 todo**, about 56 s. Packaging-related suites (fork, desktop, beta, FMG vendor, launch update, app kind) pass **49/49**. The notice and catalog suites pass, and the Stage 4 acceptance matrix stays green.
- **Final build:** `dist/assets/index-D8QUqKvf.js` (4,441,747 bytes), served by the live playtest page. `.17` changes no server modules or game rules, so the playtest server on port 3022 already serves this entry without a restart; its library of **15 games** (including the fresh `.16` games **Emutopia vs Kiwiland - AI Command** and **Tiny Planet - AI Command**) was not written to by `.17`.
- **Notice evidence in a real browser** (`analysis/windows-desktop-shot.mjs`, isolated server and temporary data; live data read-only): **PASS, 11/11 assertions, 2 screenshots, 0 console errors** in [`analysis/windows-desktop-ui/`](https://github.com/Amyclas-Melinoe/open-megalomania/tree/v2.5.6-open-megalomania.17/analysis/windows-desktop-ui/) - desktop 1440x1000 and phone 390 px; title, installer/own-window/own-library message, SmartScreen step and no-self-update line; no horizontal overflow; closes with **Continue** and stays gone.
- **Installer smoke test on the published artifact:** silent install to a temporary folder -> exit 0; installed `Open Megalomania.exe`, `Uninstall Open Megalomania.exe`, Desktop and Start Menu **Open Megalomania** shortcuts, and HKCU uninstall entry (`DisplayName` Open Megalomania, `DisplayVersion` 2.5.6, `Publisher` Open Megalomania contributors). Launching the installed app gave `/api/app-kind` -> `{"app":"uncounted"}`, 0 games on a fresh profile, page title **Open Historia**, no consent gate and no "Count your visit" text, with the profile created at `%APPDATA%\Open Megalomania`. Silent uninstall -> exit 0, removing the installed program, folder, both shortcuts and the registry entry; the test profile was removed by hand afterwards.
- **Clean first launch on the final unpacked build:** with the fork profile removed, the setup window showed **Setting up Open Megalomania**, all six map files downloaded into `%APPDATA%\Open Megalomania` in 7.1 s on this network (sizes matching the manifest byte-for-byte), `/api/app-kind` answered `{"app":"uncounted"}`, and the game opened. The test profile was removed afterwards.
- **Artifact checks:** SHA-256 matches the release asset and `SHA256SUMS.txt`; `Get-AuthenticodeSignature` -> `NotSigned`; no `app-update.yml` in `resources` and no `latest.yml` beside the installer; the packed `electron/channel.json` is `{"channel":"fork"}`; executable version info is Product/FileDescription **Open Megalomania**, Company **Open Megalomania contributors**, FileVersion **2.5.6**, AGPL copyright line. The `.16` release, tag and evidence are untouched; its game-code evidence remains valid for `.17`.

## Run it from source

```bash
git clone --branch v2.5.6-open-megalomania.17 https://github.com/Amyclas-Melinoe/open-megalomania.git
cd open-megalomania
npm ci --no-audit --no-fund
node scripts/fetch-map-assets.mjs
npm run build
node server/server.js
```

Open `http://localhost:3000`. To build the Windows installer from source instead, run `npm ci --no-audit --no-fund` and then `npm run dist:win:fork`; the installer is written to `release/Open-Megalomania-Setup.exe`. The Windows app plays the same as the source build: **AI Command** in **Actions**, computer nations acting on each skip, captures and control on the map, the Ledger, and the Tiny Planet proving ground. Existing saves keep working; `.17` adds no new live games and retrofits nothing.

## Known limits

- **Unsigned installer.** There is no code-signing certificate yet; Windows may warn with SmartScreen until the fork has one or builds reputation. Build-log "signing with signtool.exe" lines are no-ops, not a signature.
- **No automatic updates.** The fork has no update feed and installs nothing over itself; download and run a newer installer to update. The library under `%APPDATA%\Open Megalomania` is kept across installs and uninstalls.
- **Windows x64 only.** There is no macOS, Linux or ARM desktop build, and no hosted fork website is published yet; the upstream Play links install upstream Open Historia, not this fork.
- **First launch downloads the map data** (about 145 MB) from the upstream Open Historia `map-data` release; afterwards the app uses the local copy. Without it, **Continue without the map** opens the game with only the built-in Modern Day map; the Emutopia and Tiny Planet scenarios need the downloaded world data.
- **Window title.** The game page's HTML title, and so the native window title, is still **Open Historia**. The installer, executable, shortcuts, uninstall entry and save folder are **Open Megalomania**. Changing the page title is left for a deliberate follow-up.
- **No game changes in `.17`.** Stage 4 behavior, saves, scenarios, language packs and the `.16` evidence are unchanged; the new notice is the only in-game player-facing change. The earlier Stage 4 limits and language-pack notes in the `.16` release notes still apply.
- **Testing scope.** Verified on this Windows 10 x64 machine, not on Windows 11 or a clean VM; the SmartScreen dialog itself was not exercised, and the setup window's retry/skip failure paths were not forced. The map download was exercised from this machine's network only.
