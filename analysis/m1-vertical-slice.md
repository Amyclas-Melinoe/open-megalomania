<!-- Open Megalomania — modified fork of Open Historia, 2026-12-29. Licensed AGPL-3.0-or-later; see LICENSE. -->

# M1 / Vertical Slice — MapFacts, Engine Economy Ledger, Engine-Only Skip

> **Open Megalomania fork document (modified 2026-12-29).** Part of a modified fork of Open Historia. The entire modified work is licensed under AGPL-3.0-or-later; see [LICENSE](../LICENSE).

**Date:** 2026-12-29 (Asia/Singapore)
**Branch:** `feat/m1-mapfacts-ledger` (based on `main` at `1bf8d7a4`, after the M0 secure-connections work)
**Scope:** The first vertical slice of the Open Megalomania engine: a map-derived fact layer, a deterministic and map-agnostic economy engine that owns a ledger, an engine-only time skip that needs no AI model, and a read-only Ledger workspace for the player.

## Verdict

**Green.** All three layers of the slice are in place and meet at the same pure engine:

1. **MapFacts v1** reads real map region data into a stable, fingerprintable fact layer with exact shared-border topology (including seam recovery) and projection-aware distances and areas. It also passes a completely non-Earth synthetic fixture (12 regions, arbitrary ids, freeform projection).
2. **Economy engine v1** is a pure, deterministic, JSON-safe definition/state/tick/forecast/commit pipeline. It supports `narrative`, `shadow`, `constrained` and `abundant` modes; the only plan is `engine-only`. Only `setPolicy` (`taxRate`, `spendingPerCapita`) is accepted as a command.
3. **Turn + UI integration**: a time skip forecasts the ledger before any model request and commits it once after the world impacts; with no configured model and an active ledger, the skip runs fully engine-only (zero AI calls, no fallback events). The player-facing Ledger drawer reads the same projection the model's Ledger Brief is built from, and the update notice has shipped.

The full test suite is green: **8,951 tests, 8,947 pass, 0 fail, 2 skipped, 2 todo**. The client build passes. An isolated real-UI smoke test ran a one-month skip in a save with no AI connection: it landed in **2016-03-01 / round 3**, advanced the ledger to **tick 2 / treasury 4,600 Credits**, wrote **4 native engine events**, produced **no fallback events**, and made **zero `/api/ai/relay` requests**.

## What the slice does

### 1. MapFacts (`src/engine/map/`)

- **`mapFacts.js`** — `buildMapFacts({ regions, world, ownerOf?, projection?, ports? })` produces `{ version: 1, fingerprint: "mf1-…", projection, measure, builtInMap, regions, regionIds, stats }`.
  - Per region: `id`, `name`, `typeId`, `baseOwner`, `owner`, `isWater`, `coastal`, `areaKm2`, `bounds`, `centroid`, `neighbours` (land, exact shared borders), `seaNeighbours` (water adjacency), `coastLengthKm`, `hasPort`.
  - `withMapOwners(facts, world)` changes ownership without changing the fingerprint. `regionDistanceKm`, `neighbouringPolities`, and `mapFactsForWorld` are exported for the turn and generation layers.
  - Uses the existing `buildPoliticalBoundaryTopology` for shared-border topology and seam recovery, and the projection helpers already in the client (`mapMeasureOf`, `mapKm`, `latToY`, `yToLat`, `displayToGeo`), so distances and areas are projection-aware rather than planar guesses.
  - Real Modern Day seed (`server/seed/default/regions.geojson`, 3,662 regions): builds in ~236 ms; **3,662 land regions, 3,316 coastal land, 8,256 land adjacency pairs, 2,998 recovered seams**; fingerprint `mf1-08hmcyc0eurjvy` for the default seed world. `neighbouringPolities` for Belgium is `[France, Germany, Luxembourg, Netherlands]`; Singapore has none.
- **`syntheticMap.js`** — a non-Earth fixture: 12 regions with arbitrary ids (`reg-ali-*`, `reg-bor-*`, `reg-isl-1`, `reg-sea-1`, `reg-cor-1`), three polities (Aland, Borland, Cisland), one sea, a freeform projection, and a corner-only pair that must not count as adjacent. It exercises the contract without any Earth names, coordinates or assumptions. It also includes `buildSyntheticEconomyDefinition(mapFacts, overrides)`.

### 2. Economy engine (`src/engine/economy/`)

| File | Role |
|---|---|
| `schema.js` | Versions, narrative/engine phrase, limits, rounding, mode profiles (`shadow` advisory / `constrained` / `abundant` sandbox modifiers). |
| `formula.js` | Safe formula language: `+ - * /`, unary, parentheses, `min`, `max`, `clamp`, `round`, `floor`, `ceil`, `abs`; refs such as `stocks.grain`, `flows.unmet.fuel`, variables. 240 chars / 128 tokens / 24 depth. |
| `definitions.js` | Strict normalization of resources, sectors, polities, regions, demand, labor, fiscal, trade, profiles and variables; dependency ordering; formula smoke-evaluation; `mapFingerprint` and region-id checks; idempotent. Definitions store plain formula strings, never functions, so they are JSON-safe. |
| `state.js` | `createEconomyState`, `normalizeEconomyState`, `addRuntimeVariable`, `cloneEconomyState`. State keeps polity stocks, treasury, debt, policies, variables, flows, bottlenecks, `carryDays`, tick count, last committed key, and bounded history. |
| `commands.js` | Only `setPolicy` (`polity`, `taxRate?`, `spendingPerCapita?`); invalid/unknown commands are rejected with reasons. |
| `tick.js` | Pure deterministic whole-month `tickEconomy({ definition, state, mapFacts, mode, date, commands, round })`. |
| `forecast.js` | 30-day clock with carried days (`monthTicksFor`), `forecastEconomy`, `commitEconomyForecast` (absolute-state commit keyed by the forecast; idempotent re-commit; stale base rejected; rollback replay identical), `advanceEconomy`. |
| `summary.js` | `projectLedger` read-only view model, bounded `buildLedgerBrief` (starts with `[Ledger Brief — engine-owned; mode: …; plan: engine-only]`), `summarizeLedgerForecast`, `formatLedgerNumber`. |
| `context.js` | Formula compilation/cache and built-in context. |
| `integrate.js` | World wiring: `normalizeWorldRules`, soft `normalizeWorldLedgerFields`, `ensureWorldLedger`, `forecastWorldLedger`, `commitWorldLedger`, `advanceWorldLedger`, `ledgerBriefForWorld`, `ledgerProjectionForWorld`, `addWorldLedgerVariable`. |
| `m1Fixture.js` | Test fixture assembler. |

**Tick order:** commands → production (region endowments by current MapFacts owner → sector capacity; labor by priority; inputs by priority; output multiplier) → household demand (shortage immunity / sandbox top-ups in abundant) → minimal land-neighbour trade over exact MapFacts borders (buyer imports from adjacent polity surplus, bounded by `maxExportShare`, price, treasury) → fiscal (tax, interest, planned spending; constrained/shadow borrow up to `maxDebtPerCapita` then report a financing gap; abundant uses treasury subsidy instead of borrowing) → clear non-storable flows → runtime variables (stocks then derived; failures recorded and keep previous value) → events, history and report.

**Modes:**
- `narrative` — no engine ledger; the AI/story describes the economy as before.
- `shadow` — same state evolution as `constrained`, bottlenecks flagged advisory, **zero engine events**.
- `constrained` — enforced shortages and financing gaps; native engine events.
- `abundant` — sandbox profile defaults: output ×1.25, input ×0.5, labour ×0.5, treasury subsidy instead of borrowing, shortage immunity with explicit top-ups; no engine events.

**Fixture expectations verified in tests:** constrained tick 1 gives Aland grain 130 / fuel 30 / treasury 2,812; Borland grain 0 / fuel 4 / treasury 2,538 (imports 6 grain for 12 Credits); Cisland grain 12 / fuel 0 / treasury 1,100 (short 5 fuel); 1 engine event. Shadow produces the same state with no events; abundant gives Aland 166 / 43 and treasury 2,800, Borland 0 / 9 and 2,550, Cisland 18 / 0 and 1,100. Three monthly ticks from 2016-01-01 land on 2016-01-31, 2016-03-01 and 2016-03-31. A financing-gap scenario with spending 100 per capita tests borrowing, actual spending and gap (and the abundant subsidy path).

**Engine boundary:** `src/engine/economy/engineArchitecture.test.js` guards that the pure engine has no React/DOM, storage, network or AI imports and does not hard-code fixture names. The world layer tolerates malformed ledger data: `normalizeWorldState` drops a malformed definition or state to null instead of breaking unrelated reads.

### 3. World, scenario and feature plumbing

- **`src/runtime/gameState.js`** — `normalizeWorldState` now carries `economyDefinition`, `worldRules` (`{ schemaVersion: 1, economy: { mode, plan } }`) and runtime `economy`. `normalizeEventEntry` preserves a bounded receipt only for engine/economy events (`source` `economy`/`engine`, `kind: "engine"`, or `economy: true`): `code` (slug ≤48), `polity` (≤120), `resource`/`sector` (slug ≤48), numeric `amount`, integer `round`. Ordinary events gain nothing.
- **Scenario template mirroring** — `TEMPLATE_WORLD_OVERRIDE_KEYS` in `server/libraryStore.js` and `src/runtime/web/storeConstants.js` now carries `economyDefinition` and `worldRules` into a fresh game, never runtime `economy`. `server/economyTemplate.test.js` creates a scenario that looks like a runtime snapshot and proves the new game inherits the definition and rules but not runtime ledger state.
- **Feature `economy`** in `server/gameFeatures.js` — label "Economy ledger", `toggleable: false`, choices `mode`: `off` (default) / `shadow` / `constrained` / `abundant`, `plan`: `engine-only`. `economyOf(features)` returns `{ mode: "narrative" | …, plan: "engine-only", enabled }`; re-exported with `getActiveEconomy` in `src/runtime/gameFeatures.js`. Existing games without the feature read as narrative.

### 4. Turn integration (`src/Game/AI/economyTurn.js`, `gameplay.js`, `time.jsx`, `main.jsx`)

- **MapFacts for a turn**: `buildTurnMapFacts` reads the rendered regions once per world (cached by world object) without React or DOM; failure returns null and the turn runs without the ledger rather than failing.
- **Forecast before the prompt**: `simulateTimelineJump` forecasts the ledger for origin → target (with the turn's round) before any `runJsonTask`/provider call, shares the same rendered-regions reader as fronts, and puts the bounded Ledger Brief on the jump context (`variables.economyBrief`) and into the live prompt. `buildJumpLiveState` pushes the brief after the lands/fronts block and the war-parts block, preserving existing prompt-order contracts.
- **Engine events on the timeline**: engine events map to canonical events (`source: "economy"`, `kind: "engine"`, tags `["Economy"]`, original `engine-econ-…` ids, receipt fields). They bypass the model pipeline, are merged after the review and before map consequences, appended once after tally with their own ids, and kept out of the journal so an Intervene recomputes for the actual closing date. On commit failure (e.g. a stale base) the events are withdrawn so nothing is half-applied.
- **One commit per turn**: `applySimulationResult` decides the ledger plan after `nextGame` is known, reuses the attached forecast when its span and mode match, otherwise re-forecasts for the actual span (auto early stop or Intervene), and commits the ledger **once**, after all world impacts and before the unseen marker, rollback snapshot and canonical write. Re-commit of the same forecast is a no-op; a stale base refuses without losing the AI turn.
- **Engine-only skip**: new `simulateEngineOnlyJump` (exported through `gameplayLazy.js`). It requires an active ledger and an economy definition, builds MapFacts, forecasts, previews events, and calls `applySimulationResult` with `engineOnly: true`, a folded no-board review, and **no** `runJsonTask`/`callAI`/provider path, **no** conflict-sheet requests and **no** post-turn institution ballots. With `engineOnly`, `requestConflictSheets` is skipped.
- **When is it engine-only?** In `time.jsx`, `useEngineOnly = noModelCanAnswer && engineOnlyAvailable`, where `engineOnlyAvailable = Boolean(getActiveEconomy()?.enabled && worldState?.economyDefinition)` and `noModelCanAnswer = !fallbackEntries.length || !availability.canAnswer || !isFallbackListConfigured()`. The last clause matters: the start-of-game default list has Gemini entries with no API key, and `availability` only tracks Spent/Unusable state, so without it a keyless game would be treated as answerable and fall through to canned fallback events. With a configured model, the normal AI skip still runs (now with ledger forecast/brief/commit). With the ledger off, the old gate and fallback behaviour are unchanged.
- **Advisor**: the chief-advisor prompt appends the same bounded ledger brief for an active economy, gated on the active feature and a definition.

### 5. Ledger workspace and notice

- **`src/Game/GameUI/ledger.jsx`** — `LedgerPanel` is a read-only right drawer, lazy-loaded on first open. It reads world and game through `useRuntimeState`, the active feature through `useActiveFeatures`/`economyOf`, and renders `projectLedger`. Views and states: loading, no economy, ledger off, not yet run (opening position), malformed definition, state-error warning, and active ledger.
  - Header: "Ledger", "Engine-computed · read only", mode pill, "Advisory only" in shadow, "Not yet run" before the first tick, unit, ticks, last tick, carry days.
  - Content: Treasury card (amount, debt, revenue, actual/planned spending, borrowing, financing gap, sandbox subsidy), Top bottlenecks counts, Stocks & demand rows (stock, demand, supplied, unmet, import/export/discard/top-up, "Short supply"/"Short supply (advisory)" pills, flat coverage bars), Production rows (utilisation, capacity used/capacity, output, inputs, labour, lost-capacity notes), Bottlenecks list from engine messages, Tracked values with "Since <date>" for runtime additions, and compact Other polities cards. Selecting another country only changes the local focus (and flags the player "You"); "Back to your country" resets it.
  - Neutral grey/UI tokens, flat bars, no gradients or purple, `data-no-translate` on engine/definition text, read-only imports only.
- **`src/Game/GameUI/main.jsx`** — open-book Ledger button directly above the flag badge (desktop) / Advisor button (phone), `aria-label="Ledger"`, `aria-pressed`, shown once the game is entered. The drawer is mutually exclusive with Advisor, Country and War Room; Back closes it on phone; `rightDrawerOpen` keeps the HUD beside it; drawer width is shared with the existing right drawers.
- **`src/Game/GameUI/updates/notes.js`** — new top notice `2026-12-ledger-overview` ("A ledger the engine keeps", minor, 2026-12-29, beta channel), five player-facing lines. Preview at `?updateNotice=2026-12-ledger-overview` or `?updateNotice=latest`.
- **`public/lang/catalog-en.json`** — +95 entries for ledger/notice/feature strings, kept sorted. Generic words that collided with the institution-localization coverage check were replaced with self-contained labels ("Short supply", "Short supply (advisory)", "utilised") rather than adding standalone tokens.

## Verification

| Check | Result |
|---|---|
| Full test suite (`npm test`, 2026-12-29) | **8,951 tests, 8,947 pass, 0 fail, 2 skipped, 2 todo**; log `m1-tests-final.log` in the workspace's `analysis/` (outside this repository's `analysis/`; not committed) |
| Client build (`npm run build`) | Passed, exit 0 (`m1-build4.log` in the workspace's `analysis/`; not committed) |
| ESLint on every changed/new file | **0 errors**; only pre-existing warnings in `gameplay.js` and one pre-existing hook-deps warning in `time.jsx` |
| `git diff --check` | Clean |
| Engine boundary | `src/engine/economy/engineArchitecture.test.js` passes: no React/DOM/storage/network/AI imports; no fixture names hard-coded |
| Real-map MapFacts | 3,662 regions, 8,256 land adjacency pairs, 2,998 recovered seams, ~236 ms; fingerprint `mf1-08hmcyc0eurjvy` |
| Real-UI engine-only skip (isolated save, no AI secrets) | Passed: no fallback, 4 engine events, zero model requests, game 2016-03-01 / round 3, ledger tick 2 / Singapore treasury 4,600 Credits |

### New and extended tests

- Engine: `src/engine/map/mapFacts.test.js`; `src/engine/economy/{definitions,tick,forecast,summary,integrate,engineArchitecture}.test.js`.
- World/template/features: `src/runtime/gameState.economy.test.js`, `server/economyTemplate.test.js`, updated `server/gameFeatures.test.js` and `server/gameFeaturesPersistence.test.js`.
- Turn integration: `src/Game/AI/economyTurn.test.js` (14 tests: MapFacts read-once, narrative gating, brief bound, event mapping/normalization, idempotent/stale/rollback commit, early-stop/Intervene re-forecast, engine-only payload, zero-AI and gate source checks, advisor brief) and `src/Game/AI/frontApply.test.js` call-site count 5 → 6.
- UI/notice: `src/Game/GameUI/ledgerOverview.test.js` (9 tests), `src/Game/GameUI/ledgerUiArchitecture.test.js` (7 tests); existing notice/no-gradient/i18n/war-room/diplomacy tests pass.

## Evidence

All evidence is from an **isolated copy** of the user's Modern Day session, with `ai-secrets.json` removed and a demo economy definition seeded (`modern-day-m1-demo`: Singapore, Malaysia, Indonesia, Thailand; grain/fuel; fuel works/farms; one constrained tick at 2016-01-31). The live save and `:3000` server were not touched. Screenshots and reports are in [`analysis/ledger-ui/`](ledger-ui/):

| File | Shows |
|---|---|
| [ledger-overview.png](ledger-ui/ledger-overview.png) | Desktop Ledger drawer, top: mode, ticks, treasury, bottlenecks, stocks/demand, production. |
| [ledger-overview-lower.png](ledger-ui/ledger-overview-lower.png) | Desktop Ledger lower half: bottleneck messages, other polities. |
| [ledger-overview-phone.png](ledger-ui/ledger-overview-phone.png) | Phone width (390×844) Ledger top. |
| [ledger-overview-phone-lower.png](ledger-ui/ledger-overview-phone-lower.png) | Phone width Ledger lower half. |
| [update-notice-ledger-overview.png](ledger-ui/update-notice-ledger-overview.png) | Desktop update notice "A ledger the engine keeps". |
| [update-notice-ledger-overview-phone.png](ledger-ui/update-notice-ledger-overview-phone.png) | Phone update notice. |
| [engine-only-skip-history.png](ledger-ui/engine-only-skip-history.png) | After the real no-model skip: Events history with four "Economy / Ledger shortage" cards and no fallback warning. |
| [engine-only-skip-ledger.png](ledger-ui/engine-only-skip-ledger.png) | Ledger after the skip: Ticks 2, last tick 2016-03-01, treasury 4,600 Credits, updated shortages. |
| [ledger-ui-report.json](ledger-ui/ledger-ui-report.json) | Drawer geometry/overflow (desktop 320×905, 1,188 px scroll height; phone 390×844, no horizontal overflow), copy and notice title checks. |
| [engine-only-skip-report.json](ledger-ui/engine-only-skip-report.json) | Skip verdict, saved state, event list, network capture (no `/api/ai/relay` POST), console errors (none) and UI text before/after. |

The UI evidence was captured with headless Chrome against the isolated server on `http://127.0.0.1:3018` (demo data `analysis/ledger-demo-data`) and the skip smoke against a second isolated copy on `http://127.0.0.1:3019` (`analysis/ledger-skip-data`), both outside the repository and both using temporary browser profiles.

**Observed, outside M1 scope:** in the isolated smoke the top-left HUD ribbon kept showing the campaign card's `2016-01-31` date immediately after the skip, while the map's date badge, the timeline and the saved game all showed `2016-03-01`. The same lag appeared on a normal fallback skip, so it is an existing HUD refresh issue, not part of the engine path.

## Known limits / what is deliberately not here

- **The live save is untouched and still narrative.** The built-in scenario ships `Economy ledger` off with no `economyDefinition`; turning the feature on alone shows "No economic ledger in this game". A scenario must carry a definition and world rules (as the template test proves it can); the demo definition exists only in the isolated copy. Attaching an economy to a real scenario/campaign is the next step.
- **AI skip with the ledger is covered by unit and source-level tests, not by a live model call** in this pass. The pipeline forecasts before the request, includes the brief, merges engine events after review, commits once and withdraws on failure; the real no-model skip exercised the shared apply/commit path end to end. A live provider run (and Intervene against a real model turn) is still worth doing once a provider is configured.
- **Narrative-off fallback remains the old path**: with the ledger off, missing keys behave exactly as before (start-of-game prompt then canned fallback).
- **Command surface is minimal** (`setPolicy` only). There is no player-facing policy editor yet; the demo writes policies in the definition.
- **Trade is minimal land-neighbour trade** over exact MapFacts borders with a max export share and fixed prices; no sea routes, tariffs or markets yet.
- **No economy authoring UI, no M2 map generation, no visual presentation-layer rebuild** in this slice.
- Only the Modern Day seed and the 12-region synthetic fixture were exercised; other maps/scenarios have no economy definition yet.

## Try it

- While the isolated demo server is running, open `http://127.0.0.1:3018` in a separate tab: the Ledger button is the open-book HUD icon beside the flag badge (desktop) / above the Advisor (phone); the update notice preview is `?updateNotice=2026-12-ledger-overview`. With no AI connection configured, a "1 month" skip runs engine-only and lands on 2016-03-01.
- Your live game remains on `http://127.0.0.1:3000` and was not modified by M1.

## File map

New: `src/engine/map/{mapFacts,syntheticMap}.js`, `src/engine/economy/*.js`, `src/Game/AI/economyTurn.js`, `src/Game/GameUI/ledger.jsx`, the new tests listed above, and this evidence folder.

Changed: `src/runtime/gameState.js`, `src/runtime/gameFeatures.js`, `server/gameFeatures.js`, `server/libraryStore.js`, `src/runtime/web/storeConstants.js`, `src/Game/AI/{gameplay,gameplayLazy}.js`, `src/Game/AI/main.jsx`, `src/Game/GameUI/{main,time}.jsx`, `src/Game/GameUI/updates/notes.js`, `public/lang/catalog-en.json`, and test updates (`frontApply.test.js`, `warRoomWiring.test.js`, `gameFeatures*.test.js`).
