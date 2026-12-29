<!-- Open Megalomania — modified fork of Open Historia, 2026-12-29. Licensed AGPL-3.0-or-later; see LICENSE. -->

# M0 / Baseline Flight Check

> **Open Megalomania fork document (modified 2026-12-29).** Part of a modified fork of Open Historia. The entire modified work is licensed under AGPL-3.0-or-later; see [LICENSE](../LICENSE).

**Date:** 2026-12-29 (Asia/Singapore)
**Repo:** `open-historia/` at `85fb7d1fe2dbdb42a803511e9cd83143428ba17c` (v2.5.6), worktree clean
**Scope:** stock Open Historia local-server baseline only; no fork code changes

## Verdict

**Green — all stock M0 gates are verified.** Install, build, full tests, server boot, map assets, FMG vendoring, backend game creation, the browser UI, FMG generation in the UI, and a real six-hour time skip through the local `Erebus-RP-Engine-26B-A4B-Q8` endpoint all work. No real API key was used or stored.

The only deliberately untouched area is cloud-key handling: stock Open Historia stores AI keys in browser `localStorage`, so the secure server-side broker remains the first fork patch rather than part of the stock baseline.

## Environment

| Check | Result |
|---|---|
| OS | Windows |
| CPU / RAM | 16 logical processors / 30.9 GB |
| Disk free | ~730 GB on C: |
| Node / npm / git | v24.19.0 / 11.17.0 / 2.55.0 |
| Starting state | Clean clone; no `node_modules`, `dist`, map binaries, or `fmg/` copy |
| Final git status | Clean (no repo changes; only ignored `node_modules`, `dist`, `public/assets`, `fmg`, `server/data`) |

## Results

### Dependencies

1. `npm ci --omit=optional` installed 516 packages in 17s but **was not sufficient to build**: Rollup’s Windows native package was omitted.
2. An intermediate `npm install --no-save` of Rollup/esbuild native packages pulled a newer optional graph, including Electron; the build worked, but the install no longer matched the lockfile.
3. A clean full `npm ci` restored lockfile-exact versions: **727 packages in 9.9s**, exit 0. Final build and tests below use this state.

**Finding:** use full `npm ci` for a build-capable local checkout. The README’s `--omit=optional` advice is for running a server without the client build chain, not for this baseline.

**Install-script warning:** npm 11’s allow-scripts policy skipped four install scripts (`electron-winstaller`, `esbuild`, `onnxruntime-node`, `protobufjs`). The client built and all tests passed without approving them. Electron desktop packaging and on-device embedding inference were not exercised; treat those as unverified.

### Assets

- `node scripts/fetch-map-assets.mjs`: **6 downloaded, 0 failed** (regions/countries/cities PMTiles, cities seed, regions seed, default region names).
- `node scripts/fetch-fmg.mjs`: **FMG v1.109+oh1 prepared**, 147 files, 3.1 MB; outside-host scripts/assets removed by the preparation step.
- Largest served files verified over HTTP: `regions.pmtiles` 20.1 MiB, `countries.pmtiles` 12.0 MiB, `regions-seed.geojson` 52.1 MiB. The server serves the large map binaries from its asset directory because the build intentionally omits them from `dist`.

### Production build

- Command: `npm run build`
- Clean lockfile build: **exit 0 in 40.4s**
- Output: `dist/` populated; approximately 204 MB across roughly 895 files on the first successful build.
- Non-fatal warnings only: chunks over 500 kB, dynamic-import/static-import overlap warnings, and Babel deoptimising the >500 kB `gameplay.js`.

### Test baseline

Final clean-install run:

```text
tests 8750
suites 11
pass 8746
fail 0
cancelled 0
skipped 2
todo 2
duration_ms 53064.4
```

Command exited 0 in **53.4s**.

### Local server

- `node server/server.js` started at `http://localhost:3000`, bound to `127.0.0.1` only.
- Built-in Modern Day seeded into `server/data/scenarios/default`.
- HTTP checks: `/` 200; `/fmg/index.html` 200 with the prepared-copy marker; `/assets/regions.pmtiles`, `countries.pmtiles`, `cities.pmtiles`, `regions-seed.geojson`, and `colors.json` all 200; `/api/library` and `/api/runtime/json/*` 200.
- Created a backend smoke-test game **“M0 Smoke Test”** through `POST /api/games`: active id `m0-smoke-test`, 1 game in library, 202 owner codes, 3,662 region ownership rows. Its runtime `game`, `world`, `actions`, and `events` JSON endpoints all return 200.
- The clean server was stopped after these checks to end the test session (and its Discord presence connection). Restart it with `node server/server.js` when needed.
- Observed upstream side effect: the server log reported `[discord] Connected to Discord.` because the desktop Discord client was running. This is the stock presence behavior; no Discord settings were changed. Hiding/decoupling presence remains a later optional privacy task.

### Caveats

| Item | Status / reason |
|---|---|
| Secure provider-key handling | **By design, not attempted.** Stock Open Historia stores keys in localStorage; no key should be pasted there under our plan. The server-side secret broker is the first fork patch. |
| Screenshot evidence | Chrome’s CUA screenshot capture kept returning `WINDOW_CHANGED`; inspection was done through the browser accessibility tree and live state, not pixels. The UI was functionally verified, not visually archived. |

### Interactive browser and FMG verification

The Chrome window was opened for this check (the user’s existing Firefox window was untouched) and closed afterward.

- Navigated to `http://localhost:3000`. Declined analytics, chose English and the default theme in first-time setup.
- Library showed **M0 Smoke Test**, **Modern Day**, **United States**, **Jan 1, 2016**, round 1, 3,662 regions, 202 polities, 2,500 cities.
- Opened the active game. HUD exposed **M0 Smoke Test / United States / 2016-01-01**, Chat, Actions and Projects, Rostra, Political/Diplomatic map modes, country panel, Timeline (6 hours through 1 year, Auto-jump), Events, and the request counter (0 of 500 used).
- Opened the standalone map editor at `/?editor=1`: **3,662 regions, 202 countries**, 2 region types, and the FMG Generate tab present.
- Opened **Generate**, entered seed **424242**, left Medium detail / 12 countries / 8 cultures / provinces on, and clicked **Generate & import**.
- FMG output: **“Extracted 7071 cells, 13 states, 1032 burgs.”**, then **“✓ Imported 231 regions, 12 countries, 1032 cities.”** The editor switched to a custom basemap and saved it to “Your basemaps”.

Local test traces from this session: game `m0-smoke-test`; a generated standalone editor document/basemap in the local `server/data` store; and ignored build/asset directories. No source or tracked file changed.

### Local-model time skip (M0 gate)

**Endpoint:** `http://127.0.0.1:11447/v1` · **Model:** `Erebus-RP-Engine-26B-A4B-Q8` · **Context:** 100,096 tokens · **Key:** none required.

- `/v1/models` returned the Erebus alias and a 100,096-token context. A direct chat probe returned `READY` with reasoning in a separate `reasoning_content` field.
- In the game: **Settings → AI → Connections → OpenAI Compatible**, connection name `Erebus local`, endpoint `http://127.0.0.1:11447/v1`, no key, model `Erebus-RP-Engine-26B-A4B-Q8`. The resulting fallback entry was moved to the top of the list (the two no-key Gemini defaults remain below it).
- Opened `M0 Smoke Test` and ran the **6-hour** skip from 2016-01-01 through the stock UI.
- `/slots` showed a **34,113-token prompt** pre-filling at roughly 120–150 tokens/s on the single slot, then streaming. The UI timer reached about **5m35s** before completion.
- UI showed **“The model is writing its answer…”** then rendered the event card. **1 AI request** was used; no retries or extra requests were observed.
- Result: **“World Rings in New Year with Global Celebrations”**, kind `culture`, importance `minor`, source `ai`, id `event-ai-r0002-20160101-001`.
- Persisted state verified through the game API: `round=2`, `gameDate=2016-01-01`, library `eventCount=1`, one `simulationHistory` entry (round 2, `mode=jump`, `source=ai`, 1 event applied, zero map/unit/polity ops). The local model slot returned to idle.

Evidence: `analysis/m0-local-skip-summary.json`. The generated turn is a modest, generic New Year event, which is acceptable for the plumbing gate; it validates the full browser → local relay → Gemma 4 endpoint → structured validator → world commit path. It does not yet validate narrative quality or long-skip performance.

## Immediate follow-ups

1. First fork patch: server-side secret broker (OS-backed key store), no browser localStorage keys, URL normalization/full-URL handling, configurable auth/headers, Test connection/probe, streaming, and relay-by-connection-id.
2. After that patch, test DeepSeek and z.ai/GLM with keys pasted only in Settings; keys never go in chat, scenarios, logs, or exports.
3. Begin M1: MapFacts and the deterministic economy/resource ledger vertical slice, starting with the synthetic non-Earth Freeform fixture and engine-only plan.

## Local raw logs (not committed)

Full test/build logs stayed in the local working workspace and are intentionally not committed to the fork. The committed evidence is this report and `analysis/m0-local-skip-summary.json`; the raw log names below are for the local session record.

- `analysis/m0-npm-ci.log` (initial omit-optional install)
- `analysis/m0-native-deps.log` (intermediate native package install)
- `analysis/m0-npm-ci-full.log` (clean lockfile install)
- `analysis/m0-assets-fetch.log`
- `analysis/m0-build-clean.log` (final build)
- `analysis/m0-tests-clean.log` (final test run)
- `analysis/m0-server-clean.log` (current server)
- `analysis/m0-server-llama.log` (server while testing the live local model)
- `analysis/m0-local-skip-summary.json` (persisted round/event evidence)

## Reproduce the final baseline

```powershell
Set-Location 'C:\Python\Open Megalomania\open-historia'
npm ci --no-audit --no-fund
node scripts/fetch-map-assets.mjs
node scripts/fetch-fmg.mjs
npm run build
npm test
node server/server.js
```
