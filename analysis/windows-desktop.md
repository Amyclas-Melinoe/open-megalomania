# Windows desktop app - the `.17` installer, packaging and verification

> **Open Megalomania fork document (2026-12-31).** Part of a modified fork of Open Historia. The entire modified work is licensed under AGPL-3.0-or-later; see [LICENSE](../LICENSE).

This is the write-up, evidence index and hand-off for the **Windows desktop app** of Open Megalomania, shipped in **`v2.5.6-open-megalomania.17`** (31 December 2026). It is a follow-up to `v2.5.6-open-megalomania.16`: `.17` adds the fork's own Windows installer and the minor update notice `2026-12-windows-desktop`, and changes no game rules, saves, server modules or Stage 4 code. The [`.16` release notes](release-v2.5.6-open-megalomania.16.md) and [Stage 4 write-up](stage4-update.md) remain valid for the game itself.

## What shipped

| | |
| --- | --- |
| Release | [`v2.5.6-open-megalomania.17`](https://github.com/Amyclas-Melinoe/open-megalomania/releases/tag/v2.5.6-open-megalomania.17) |
| Installer asset | `Open-Megalomania-Setup.exe` - **196,240,188 bytes** (about 187 MB) |
| SHA-256 | `46c8f96c16498a73cdcc3534cbe256c6622eae593625dc4a475a5c53a637eba2` (also in the `SHA256SUMS.txt` asset) |
| Signature | **Unsigned** (`Get-AuthenticodeSignature` reports `NotSigned`); Windows SmartScreen may show "Windows protected your PC" - **More info**, then **Run anyway** |
| Platform | Windows 10 / 11 x64; Electron 44.1.1; NSIS assisted installer |
| App identity | `appId` `io.github.amyclas-melinoe.open-megalomania`; ProductName / executable / shortcuts / uninstall entry **Open Megalomania**; CompanyName `Open Megalomania contributors`; FileVersion `2.5.6` |
| Save library | `%APPDATA%\Open Megalomania` (its own Chromium profile and `server\data`), separate from upstream Open Historia stable and beta |
| Updates | None. Both updaters are off for the fork, no update feed is packed (`app-update.yml` absent) and no `latest.yml` is produced; a newer installer is how a player moves to a newer version |
| Counting | None. No install-count request and `OH_VISIT_COUNT=0` (no visit-consent prompt, no Google Analytics or Umami tag); `/api/app-kind` answers `{"app":"uncounted"}` |
| Game | Same as `.16`, including the AI Command desk, computer nations' own orders and engine-first skips; new minor notice `2026-12-windows-desktop` |
| Codes | 16,465 English catalog strings (`.16`'s 16,460 plus the 5 notice strings); prompt catalog unchanged at 37 passages |

The published installer is the final build from this tree. Its packed `electron/channel.json` is `{"channel":"fork"}`, its `dist/index.html` points at `assets/index-D8QUqKvf.js` (4,441,747 bytes), and its `resources` directory contains only `app.asar`, `app.asar.unpacked` and `elevate.exe` - no `app-update.yml`. Executable version info: ProductName and FileDescription `Open Megalomania`, CompanyName `Open Megalomania contributors`, FileVersion `2.5.6`, LegalCopyright `Copyright 2026 Nicholas Krol and Open Megalomania contributors (AGPL-3.0-or-later)`.

## Install and first run

1. Download `Open-Megalomania-Setup.exe` from the `.17` release and run it. It is an assisted (not one-click) per-user installer: the folder can be changed, and it creates **Open Megalomania** shortcuts on the Desktop and in the Start Menu plus an **Uninstall Open Megalomania** entry. No administrator prompt is needed for the default per-user install.
2. Because the installer is unsigned, Windows may show "Windows protected your PC". Choose **More info**, then **Run anyway**.
3. On first launch the app finds the six large world-map files missing and opens a setup window titled **Setting up Open Megalomania**. It downloads the pinned files from the upstream Open Historia `map-data` release (`owner` `Open-Historia`, `repo` `open-historia`, `release` `map-data`; see `scripts/map-assets.json`), verifies their SHA-256, and starts the game when they are all in place. The six files total **152,496,724 bytes (145.4 MiB)**:

   | Installed path | Bytes |
   | --- | ---: |
   | `public/assets/regions.pmtiles` | 21,106,005 |
   | `public/assets/countries.pmtiles` | 12,580,027 |
   | `public/assets/cities.pmtiles` | 1,547,924 |
   | `public/assets/cities-seed.json` | 7,857,627 |
   | `public/assets/regions-seed.geojson` | 54,676,937 |
   | `server/data/stock/regions.geojson` | 54,728,204 |

   If the download cannot finish, the setup window offers **Try again** or **Continue without the map**. The default Modern Day map ships inside the app, so the game still opens; the scenario maps need these files.
4. Everything the app writes lives under `%APPDATA%\Open Megalomania`: the Chromium profile, the downloaded map assets, and `server\data` (games, scenarios, settings, logs). Uninstalling is configured with `deleteAppDataOnUninstall: false`, so the program and shortcuts go but the player's library stays. Remove `%APPDATA%\Open Megalomania` by hand to remove the library completely.

The fork does not share its application id, install folder, profile or save library with upstream Open Historia or its beta, so installing one leaves the other alone. It also sends no upstream install count and loads no visit counting.

## How the fork build works

### Channel and identity

- `scripts/stamp-channel.mjs fork` writes `electron/channel.json` with `{"channel":"fork"}`. `electron/channel.cjs` exports `FORK_APP_NAME = "Open Megalomania"` and `readChannel()`; `electron/bootstrap.cjs` calls `app.setName(FORK_APP_NAME)` before Electron resolves `userData`, which is what gives the fork its own `%APPDATA%\Open Megalomania` profile and single-instance lock.
- `electron/main.cjs` derives `CHANNEL`, `IS_BETA`, `IS_FORK`, `APP_NAME`, and uses `IS_FORK` to:
  - point the page's update-banner URL at the fork repository's `desktop-stable/latest.json` (which is not published; a check finds nothing and never contacts upstream),
  - return `null` from both `setupInstallerUpdater()` and `setupPayloadUpdater()` (no installer update, no chunk update),
  - hide the stable build's Native/Beta offer on the setup screen (`betaOffer: !IS_BETA && !IS_FORK`),
  - skip the upstream install-count request (`if (!IS_FORK) void fetchAppFileOnce(...)`),
  - set `OH_VISIT_COUNT=0`, so the page neither asks to count the visit nor loads the counters and `/api/app-kind` reports `{"app":"uncounted"}`,
  - pass the app name to `electron/setup.html` (`?app=Open Megalomania`), whose titles now read **Setting up Open Megalomania** / **Updating Open Megalomania** (upstream builds keep the default).
- `electron/setup.html` keeps the upstream defaults when no `?app=` is given; the fork passes its name only for the fork build.

`server/appKind.js` is unchanged and only knows the `stable`/`beta` desktop channels; with `OH_VISIT_COUNT=0` the fork takes the existing `uncounted` branch, so the server needs no fork-specific change. The game page keeps its own **Open Historia** HTML `<title>` (see [Known limits](#known-limits-and-follow-ups)); the installer, executable, window process, shortcuts and data folder are all **Open Megalomania**.

### Packaging config and files

- **`electron-builder.fork.yml`** (new) is a complete electron-builder config, because passing `--config` makes electron-builder ignore `package.json`'s `build` block. It carries:
  - `appId: io.github.amyclas-melinoe.open-megalomania` and `productName: Open Megalomania` (no punctuation, so electron-builder's productName allow-list keeps the install folder as `Open Megalomania` instead of falling back to the upstream package name);
  - the AGPL-3.0-or-later copyright line and `publish: null` (explicitly disabling publishing so no `app-update.yml` is packed and no `latest.yml` is written; an omitted block would be inferred from the git remote);
  - the same `files` and `asarUnpack` lists as `package.json`'s `build`, including `fmg/dist/**` and `server/seed`;
  - a Windows x64 NSIS target with `public/icon-512.png`, `artifactName: Open-Megalomania-Setup.${ext}`, `oneClick: false`, `perMachine: false`, `allowToChangeInstallationDirectory: true`, Desktop and Start Menu shortcuts, `shortcutName`/`uninstallDisplayName: Open Megalomania`, `differentialPackage: false`, and `deleteAppDataOnUninstall: false`.
- **`package.json`**: adds `dist:win:fork`, plus the `description` and `author` (`Open Megalomania contributors`) that electron-builder uses for the executable's description and CompanyName. The script is:

  ```bash
  node scripts/stamp-channel.mjs fork && node scripts/fetch-fmg.mjs --required && npm run build && node scripts/package-desktop.mjs --win --config electron-builder.fork.yml --publish never && node scripts/stamp-channel.mjs stable
  ```

- **`scripts/stamp-channel.mjs`** now recognizes `fork` (as well as `beta` and `stable`) and records it in `electron/channel.json`. The stamp is gitignored and cleared back to stable after packaging, so a developer's ordinary `npm run electron` / `dist:win` stays stable.
- **`server/forkPackaging.test.js`** (new, 4 tests) pins the identity (separate appId/productName, fork app name/imports, setup window name query), the no-upstream-update/no-upstream-count rules (own manifest URL, both updaters off, beta offer off, install count skipped, `OH_VISIT_COUNT=0`, `publish: null`), the NSIS configuration and identical file lists, and the `dist:win:fork` script sequence.
- Existing tests updated for the new channel/packaging facts: `server/betaPackaging.test.js` (channel import now includes `FORK_APP_NAME`), `server/launchUpdate.test.js` (`betaOffer: !IS_BETA && !IS_FORK`), `server/fmgVendor.test.js` (the fork's `--required` fetch flag is allowed in `dist:*` scripts), and the notice-order assertions listed below. No game-rule code or server module changed.

### Notice and catalog

- `src/Game/GameUI/updates/notes.js` gains a **minor** notice at the top of `NEW_UPDATES`:

  ```js
  id: "2026-12-windows-desktop", kind: "minor", date: "2026-12-31", channel: "beta"
  ```

  It has one plain card (no theme, no sections): title **Open Megalomania on Windows** and four player lines - the installer opens the game without a browser or a self-started server; the app runs in its own window with its own library and leaves Open Historia alone; it is the same game as this release including AI Command and does not update itself; Windows may show "Windows protected your PC", so choose **More info**, then **Run anyway**. It closes with **Continue**.
- `public/lang/catalog-en.json` is **16,465** strings - `.16`'s 16,460 plus five additive notice strings, still in default JS `.sort()` order and unique. It was not regenerated from scratch.
- Notice-order tests were updated for the new newest notice: `src/Game/GameUI/constructionUi.test.js`, `countryEconomyLedger.test.js`, `industryUi.test.js`, `mapOrdersUi.test.js` and `src/Game/Selection/siteActions.test.js`.

## Build it

Requirements: Node 22 LTS or newer, the repository's `node_modules` (`npm ci --no-audit --no-fund`), and network access for the Electron runtime, the FMG generator if it is not already cached, and (unless already fetched) `npm run build`'s map assets. `release/`, `dist/`, `node_modules/` and `electron/channel.json` are gitignored and must not be committed.

```bash
npm ci --no-audit --no-fund
npm run dist:win:fork
```

`dist:win:fork` stamps the fork channel, requires the FMG generator (`fetch-fmg --required`), builds `dist`, packs the Windows NSIS installer with `electron-builder.fork.yml` and `--publish never`, and clears the stamp. The result is `release/Open-Megalomania-Setup.exe`. It intentionally publishes nothing; upload the installer to the GitHub release by hand.

The published `.17` artifact was packed from the final tree after `dist` had been built (`assets/index-D8QUqKvf.js`) with the same tail steps:

```bash
node scripts/stamp-channel.mjs fork
node scripts/package-desktop.mjs --win --config electron-builder.fork.yml --publish never
node scripts/stamp-channel.mjs stable
```

## Verification and evidence

- **Full test suite (final `.17` tree, after the visit-count opt-out):** `npm test` -> **9,783 tests, 9,780 pass, 0 fail, 1 skipped, 2 todo**, about 56 s. Packaging-related suites (`forkPackaging`, `desktopPackaging`, `betaPackaging`, `fmgVendor`, `launchUpdate`, `appKind`) pass **49/49**. The notice and catalog suites pass (186/186 in the focused run); the independent Stage 4 acceptance matrix stays green in the full suite.
- **Notice evidence - real browser, isolated server, temporary data:** `analysis/windows-desktop-shot.mjs` starts an isolated server on port 3042 and enters the full built app at `?updateNotice=2026-12-windows-desktop` on the final build `assets/index-D8QUqKvf.js`. [`analysis/windows-desktop-ui/`](windows-desktop-ui/) holds `report.json` and two screenshots: **PASS, 11/11 assertions, 2 screenshots, 0 console errors**:
  - desktop 1440x1000: the notice title **Open Megalomania on Windows**, the installer/own-window/own-library message, the SmartScreen **More info -> Run anyway** step, and "does not update itself" are present; no horizontal overflow; no console errors;
  - phone 390 px: the same notice fits the viewport, title and SmartScreen line included; no console errors;
  - closing with **Continue** dismisses it, it stays gone, and still no console errors. Live port 3022 is only probed for liveness (read-only) and is never written.

  ![The Windows desktop notice](windows-desktop-ui/notice-windows-desktop.png)

- **Installer smoke test (final installer, hash above):**
  - silent install `/S /D=<temp folder>` -> exit 0; installed `Open Megalomania.exe` (245,380,096 bytes), `Uninstall Open Megalomania.exe` and resources; Desktop shortcut **Open Megalomania**, Start Menu shortcut **Open Megalomania**; HKCU uninstall entry **Open Megalomania**, DisplayVersion `2.5.6`, Publisher `Open Megalomania contributors`, UninstallString `"<install>\Uninstall Open Megalomania.exe" /currentuser`;
  - launched the installed executable: `/api/app-kind` -> `{"app":"uncounted"}`, `/api/games` -> 0 games on the fresh fork profile, page title **Open Historia**, and CDP found **no** consent gate script and **no** "Count your visit" text; the profile was created as `%APPDATA%\Open Megalomania` (the only matching folder), with `public` and `server` at its root and no `open-historia` folder used;
  - silent uninstall `Uninstall Open Megalomania.exe /S /currentuser` -> exit 0; installed executable, install folder, both shortcuts and the uninstall registry entry were all removed. The test profile was then removed by hand (the installer is configured to keep saves on uninstall). No leftover `Open Megalomania` process or port remained.
  - The smoke launched the installed app with the real per-user profile: Electron resolves `userData` from the Windows known folder, so overriding `APPDATA` in the test shell did not redirect it. The fork profile created for the tests (`%APPDATA%\Open Megalomania`, first seen 2026-12-31 04:28 local) contained 0 games and was removed after verification. The live playtest library (`analysis/emutopia-data`) was never involved.
- **Clean first-launch test (final `release/win-unpacked`, 2026-12-31 04:46 local):** with the fork profile removed first, the app opened the setup window titled **Setting up Open Megalomania**, downloaded all six map files into `%APPDATA%\Open Megalomania` (7.1 s on this network), served `/api/app-kind` -> `{"app":"uncounted"}`, and opened the game; the downloaded sizes matched the manifest byte-for-byte. The test profile was removed again afterwards. (An earlier packaged build at 04:28 had also downloaded the six files and opened the game.)
- **Artifact checks:** `Get-FileHash` SHA-256 matches `SHA256SUMS.txt`; `Get-AuthenticodeSignature` -> `NotSigned`; `release/win-unpacked/resources` has no `app-update.yml`; `release/` has no `latest.yml`; `electron/channel.json` inside `app.asar` is `{"channel":"fork"}` and the packed `electron/main.cjs` contains the fork update-manifest and visit-count lines. Installer version info: Product `Open Megalomania`, description `Open Megalomania - a modern-economy grand-strategy campaign game`, Company `Open Megalomania contributors`, FileVersion `2.5.6`, AGPL copyright line.
- **Live playtest server, port 3022:** `.17` changes no server module and no game rule, so no restart was needed; the running server (`node server/server.js`, started 03:35 local) already serves the rebuilt page. `GET http://127.0.0.1:3022/` points at `assets/index-D8QUqKvf.js` (the `.17` build) and `/api/games` still lists **15 games**, including the fresh `.16` games `emutopia-kiwiland-ai-command` and `tiny-planet-ai-command` and the earlier `.14`/`.15` games. No writes were made to `analysis/emutopia-data` during `.17` work. The hand-off state (2026-12-31 04:50 local): active save `emutopia-playtest-capitals`, library manifest last modified 03:49 local, before the `.17` build.
- **What the tests do not cover:** Windows 11, a clean machine/VM, an actual SmartScreen dialog, or code signing. The map download was exercised from this machine's network only; the setup window's retry/skip failure paths were not forced in this pass.

## Known limits and follow-ups

- **Unsigned installer.** There is no code-signing certificate; SmartScreen may warn until the fork has a certificate or enough reputation. The installer's and executable's "signing with signtool.exe" build log lines are electron-builder no-ops, not a signature.
- **No self-update.** The fork publishes a new installer per release; it has no update feed, no `app-update.yml`, no chunk updater and no installer updater. The setup screen does not offer upstream's Native or Beta downloads. Installing a newer Open Megalomania installer updates the fork; the player's library under `%APPDATA%\Open Megalomania` stays.
- **Windows x64 only.** There is no macOS, Linux or ARM installer, and still no hosted fork website. The upstream Play links install upstream Open Historia, not this fork.
- **First launch needs the map download** (about 145 MB) from the upstream Open Historia `map-data` release. Without it the setup window's **Continue without the map** path opens the game with only what is bundled (the default Modern Day map); the Emutopia and Tiny Planet scenarios need the downloaded world data. The download and its checksums are inherited upstream behavior; the fork's only change here is the window title naming Open Megalomania.
- **Window/page title.** The HTML `<title>` (and so the native window title) is still **Open Historia**, inherited from the game page. The application's product name, installer, executable, shortcuts, uninstall entry and data folder are **Open Megalomania**. Changing the page title would have touched the shared web build and notice copy; it was left for a deliberate follow-up.
- **The fork counts nothing.** There is no install-count request and no visit-count consent or analytics tag in the fork (`/api/app-kind` -> `uncounted`). The optional AI provider path (if the player connects one) and the first-launch map download are the app's only outbound network features; no AI provider is bundled.
- **No game changes in `.17`.** It does not alter Stage 4 behavior, saves, scenario verification, or the `.16` notice/command evidence. The new notice is the only player-facing in-game change. Language packs remain un-regenerated from `.16`, with English complete at 16,465 strings.
- **Uninstall keeps the library** by design. A player who wants a clean removal deletes `%APPDATA%\Open Megalomania` after uninstalling.

## Files in this change

New:

- `electron-builder.fork.yml` - fork packaging configuration.
- `server/forkPackaging.test.js` - four packaging consistency tests.
- `analysis/windows-desktop-shot.mjs` - notice evidence script.
- `analysis/windows-desktop-ui/` - `report.json`, `notice-windows-desktop.png`, `notice-windows-desktop-phone.png`.
- `analysis/windows-desktop.md` (this document) and `analysis/release-v2.5.6-open-megalomania.17.md`.

Modified:

- `electron/channel.cjs`, `electron/bootstrap.cjs`, `electron/main.cjs`, `electron/setup.html` - fork identity, updaters off, no install/visit counting, setup window app name.
- `scripts/stamp-channel.mjs` - accepts `fork`.
- `package.json` - `dist:win:fork`, `description`, `author`.
- `src/Game/GameUI/updates/notes.js` - minor notice `2026-12-windows-desktop`.
- `public/lang/catalog-en.json` - five additive notice strings (16,465 total).
- Notice-order tests: `src/Game/GameUI/constructionUi.test.js`, `countryEconomyLedger.test.js`, `industryUi.test.js`, `mapOrdersUi.test.js`, `src/Game/Selection/siteActions.test.js`.
- Packaging tests: `server/betaPackaging.test.js`, `server/fmgVendor.test.js`, `server/launchUpdate.test.js`.
- `README.md`, `analysis/README.md`, `analysis/stage4-update.md`.

Not committed (generated): the installer, `release/SHA256SUMS.txt` and `release/` contents, `dist/`, `node_modules/`, the FMG/speech build outputs, the channel stamp, and local test logs. The release assets themselves live on the `.17` GitHub release.

## Hand-off

- Release: `v2.5.6-open-megalomania.17`, published as latest with `Open-Megalomania-Setup.exe` and `SHA256SUMS.txt` attached. Installer SHA-256 `46c8f96c16498a73cdcc3534cbe256c6622eae593625dc4a475a5c53a637eba2`.
- The `.16` release, tag and evidence are untouched. `.17` is the current latest release; the live playtest server on port 3022 already serves `index-D8QUqKvf.js` without a restart, and its library (15 games) is intact.
- Next `.17` follow-ups, if wanted: sign the installer, settle the game page title for the fork, add a macOS/Linux packaging pass, and consider a hosted fork site. None blocks this Windows installer.
