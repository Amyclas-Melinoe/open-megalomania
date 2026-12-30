<!-- Open Megalomania — modified fork of Open Historia, 2026-12-30. Licensed AGPL-3.0-or-later; see LICENSE. -->

# Playable Modern Economy — Follow-up Contract (2026-12-30)

> **Open Megalomania fork document (modified 2026-12-30).** Part of a modified fork of Open Historia. The entire modified work is licensed under AGPL-3.0-or-later; see [LICENSE](../LICENSE).

Builds on [construction-lines.md](construction-lines.md) and [modern-industry.md](modern-industry.md). Goal: make the modern economy **playable** — the player can run production lines, set tax policy, expand/retool existing sites through construction lines, and start a compact Emutopia vs Kiwiland scenario that ships with everything needed.

## 1. Engine: expansion/retool construction projects + completion events

### 1.1 Project shapes

Existing construction projects are `kind: "build"`. Add two kinds that modify an **existing** token:

```js
state.modern.constructions[id] = {
  id, kind: "build" | "expand" | "retool", polity,
  tokenType,             // build: type to create; expand: target's current type; retool: new type
  tokenId,               // build: new token id; expand/retool: the TARGET token's id
  region, capacity,      // build: capacity to create; expand: capacity ADDED; retool: target capacity (default existing)
  reserve, label,        // expand: target's reserve/label; retool: derived reserve for a source / label (command label or target's)
  icAllocated, progressICDays, efficiency, status, last
}
```

- `createModernState`/`normalizeModernState`: add `kind` (default `"build"` for old saves; reject unknown kinds), keep all existing fields; expand/retool projects must name a target `tokenId` that exists in `state.tokens` (or are dropped on normalize if malformed); build projects keep their own new `tokenId`. Project ids stay unique; target-token overlap is rejected at command time.
- Existing build projects, tests and saves with no `kind` behave exactly as before (normalized `kind: "build"`).

### 1.2 Commands

Added to `LEDGER_COMMAND_TYPES` (pendingOrders already carries any command):

| Command | Fields | Rules |
|---|---|---|
| `orderExpansion` | `{ polity, tokenId, capacity, ic, id? }` | Target token must exist and currently belong to the polity (its current `owner`), not be under legacy `tokenState.construction`, and not already be targeted by any existing/batch construction project (`tokenId === target`). `capacity` finite > 0 = capacity added. Target's token type must have a construction recipe. `ic` finite ≥ 0. Project id: `id` optional, else deterministic `expand-<tokenId>-<n>` (sanitized to `ID_PATTERN`, ≤48, unique against constructions + batch). Project: `kind:"expand"`, `tokenId` target, `tokenType` target's type, `region` target's region, `capacity` added, `label` target's label, `reserve` target's reserve if any, `icAllocated: ic`. Receipt `{ type:"orderExpansion", polity, id, tokenId, capacity, ic }`. |
| `orderRetool` | `{ polity, tokenId, tokenType, capacity?, ic, label?, id? }` | Target token exists/owned as above, not under legacy construction, not already targeted. New `tokenType` must exist, have a construction recipe, and differ from the target's current type. `capacity` optional; default target's current capacity; finite > 0. `ic` finite ≥ 0. Cost recipe = new type's construction recipe × capacity. Project: `kind:"retool"`, `tokenId` target, `tokenType` new type, `region` target's region, `capacity` target capacity, `label` command label or target's label, `reserve` = capacity × new type `reservePerCapacity` when the new type is a source with that field (otherwise omitted), `icAllocated: ic`. Project id: `id` optional, else deterministic `retool-<tokenId>-<n>`. Receipt `{ type:"orderRetool", polity, id, tokenId, tokenType, capacity, ic }`. |

- Rejections follow the existing receipt shape (`{ index, type, reason }`) and produce `command_rejected` bottlenecks/events. Reject unknown polity/token/type, wrong owner, bad/zero capacity, bad ic, same type retool, token under legacy construction, duplicate target project (including two orders for the same target in one batch), invalid/duplicate ids.
- `setConstructionAllocation` and `cancelConstruction` work unchanged on any kind. Cancelling an expand/retool leaves the target token untouched (no refund).
- `applyLedgerCommands` creates the project with the right `kind`; pendingOrders are merged/applied/cleared exactly as before.

### 1.3 Tick changes

- **Pool allocation, efficiency, materials, payroll, progress** are identical for all kinds: cost target IC-days = tokenType's `icDaysPerCapacity × capacity`; construction input rates per IC-day = `perCapacity / icDaysPerCapacity`; efficiency ramp; material-limited work + `construction_shortage`; same `last` shape. It shares the factory pool with production lines and the other projects exactly as already implemented.
- **Completion** (after work reaches target, at the construction step):
  - `build`: unchanged — create a new token (`tokenId`), source→follows land, others→explicit owner.
  - `expand`: locate `state.tokens[targetTokenId]`; if missing or currently owned by another polity, drop the project (and add a `construction_lost` bottleneck `{ code:"construction_lost", construction: projectId, message }`, event title "Ledger construction lost") with no effect; otherwise `target.capacity += project.capacity` (rounding via clamp), keep type/label/region/reserve/owner; record completion. Project removed.
  - `retool`: locate target; if missing/owned by another polity, drop + `construction_lost`; otherwise set `target.type = project.tokenType`, `target.capacity = project.capacity`, `target.label = project.label`, set `target.reserve = project.reserve` when the new type is a source with a finite reserve (otherwise delete `target.reserve`), reset `target.variables` to the new type's seeded stock/derived values and `target.flows = emptyTokenFlows(newType)`, keep `owner`, `explicitOwner`, `region`, `links`; keep `construction: null`. Project removed. Next tick the site runs as the new type.
  - Expand/retool do not create or delete entries in `state.tokens`; existing token ids stay stable.
- **Completion events**: the modern tick emits native engine events in addition to bottleneck events. On each completion (all kinds) append:
  ```js
  { id: `engine-econ-${tickDate.replace(/-/g, "")}-${String(index).padStart(2, "0")}`,
    date: tickDate, round, source: "economy", kind: "engine", category: "economy",
    title: "Construction complete",
    description: `${polity}: ${label} complete${region ? ` in ${region}` : ""}.`,
    polity, code: "construction_complete", construction: projectId }
  ```
  Order: completion events after bottleneck-derived events? Simpler: build all events with bottleneck events first (existing order), then completion events in completion order, capped by `LIMITS.eventsPerTick` and skipped entirely in advisory/shadow mode. `eventTitle` gains `construction_complete` → "Construction complete", `construction_lost` → "Ledger construction lost". Existing event shape/normalization must accept the extra `construction` field (state normalizeBottlenecks/events — events are produced in tick, economyTurn maps them; extra fields are fine; ensure any event-bound tests pass).
- `report.modern` includes project `kind` and completion events are in `events`/`report.events` as usual; forecast/commit/replay/normalize round-trip.

### 1.4 Tests (engine agent)

New `src/engine/economy/modernExpansion.test.js` (or extend modernConstruction tests without breaking existing names): command validation/receipts for orderExpansion/orderRetool (unknown token/type, wrong owner, same type retool, overlapping target, token under legacy construction, bad capacity/ic); shared pool between production + build + expand/retool projects; expand completion adds capacity and leaves type/label/region; retool completion changes type/capacity/label/reserve/variables/flows, rejects/handles missing/foreign target with construction_lost; cancel no effect; pendingOrders apply once/clear; completion events shape/cap/shadow mode; forecast/commit/replay round-trip; reload normalization of all kinds; existing construction tests stay green.

## 2. Projection additions

`row.modern.constructions` gains `kind` (build/expand/retool) and `targetTokenId` (same as `tokenId` for expand/retool; empty string for build). `targetICDays` = `tokenType` recipe `icDaysPerCapacity × capacity` (for expand: added capacity; for retool: new capacity). Everything else unchanged. `model.definition.modern.buildable` unchanged. `buildLedgerBrief` construction lines already show label/status/IC/progress; include the kind when not build if easy ("Expand …", "Retool …").

## 3. Player UI — Industry drawer (production lines + tax policy)

New lazy right-hand drawer **Industry** alongside Construction and Ledger, with its own HUD button (`aria-label="Industry"`, gear/factory SVG; placed above Construction: desktop bottom ≈20.4rem, mobile ≈14.1rem, same dock/glass style, exclusive toggles with the other drawers, back closes, resize handle, included in rightDrawerOpen/logging/latches).

- **Factory pool**: total IC/day, production lines, construction, spare, workers and last-tick used (same numbers as Construction; note both share the pool).
- **Production lines** (from `focusedRow.modern.lines`): each card shows product label, category/issue, status pill Active/Retooling/Paused, allocated IC/day, progress IC-days/% + flat bar, efficiency %, queued units, workers/payroll last tick, output/inputs last tick, retool target + ticks, line-scoped bottleneck notes. Controls:
  - IC/day input + **Update** → queues `setLine { polity, id, product: existing product, ic }`.
  - **Change product**: select from `projection.definition.modern.equipment` (all items, grouped or labelled by category) + button → queues `setLine { polity, id, product: newProduct, ic }` (engine retools; show "will retool" note and that efficiency resets/progress restarts).
  - **Cancel line** with confirmation → queues `cancelLine { polity, id }`. One queued change per line shown; pending list with Withdraw.
- **Start a production line**: product picker over `projection.definition.modern.equipment` (90 entries; group by category, show issue, IC-days per unit, input requirements per unit, manpower), IC/day input; live: IC-days per unit, inputs per unit, estimated ticks/months for the first unit at the efficiency ramp and current spare-adjusted effective IC, spare-capacity warning; submit queues `setLine { polity, product, ic }` (no id; engine generates one next tick). Empty/spare states explained.
- **Tax rate**: current rate (`focusedRow.policies.taxRate`), percentage input, **Apply tax rate** → queues `setPolicy { polity, taxRate: fraction }`; show current GDP monthly, current tax revenue and projected revenue at the entered rate (`GDP × rate`), note that higher tax funds payroll but changes private take (no double-count); validation 0–100%. Pending policy shown with Withdraw.
- **Queued industry orders**: list pending orders of types `setLine`, `cancelLine`, `setPolicy` scoped to the player, plain descriptions + Withdraw. Construction panel shows only construction-domain pending orders (`orderConstruction`, `setConstructionAllocation`, `cancelConstruction`, `orderExpansion`, `orderRetool`); Industry shows only line/policy orders. Both use `withdrawPendingOrderFromWorld`/`mutateWorldState` by original index (do not renumber other pending orders).
- All writes through `mutateWorldState` appending to `state.modern.pendingOrders` (same helper pattern as Construction; create initial economy state if absent). Read via `useRuntimeState` + `projectLedger`. Flat neutral surfaces, no gradients/purple, `data-no-translate` on dynamic labels, phone single-column, no horizontal overflow, 40px controls, labels, `data-oh-industry`, `data-industry-line`, `data-industry-pending`, `data-industry-submit`, etc. for tests/evidence.
- New minor notice **`2026-12-industry-orders`** ("Run your factories") covering: Industry button and production lines (order/update/change product/cancel), tax rate control, production and construction sharing factory IC/day, expand/retool existing sites from Construction (and completion notices), orders apply next tick. Catalog strings sorted, no collisions with institution screens. Tests: pure helpers (equipment grouping, first-unit ETA with ramp, product-change effects, tax projection, order descriptions/queued filtering/withdraw, line-list reads) + source guards + main wiring tests updated. Do NOT edit construction.jsx/constructionModel.js (owned by the construction-expand UI agent) — import `withdrawPendingOrderFromWorld` from `constructionModel.js` only; implement production/policy descriptions locally.

## 4. Player UI — Construction drawer expansion/retool

Extend the existing Construction drawer (`construction.jsx` + `constructionModel.js` + `constructionUi.test.js` only; no main/notes/catalog edits):

- Active project rows handle `kind`: label lines "Build <type>", "Expand <label> by <capacity> capacity", "Retool <label> to <type>"; progress/target already come from projection `targetICDays`; for expand/retool the type label shown is the project's `tokenTypeLabel`; actions Update/Pause/Resume/Cancel unchanged.
- New section **Expand or retool an existing site**: pick an owned existing site from `focusedRow.modern.tokens` whose type is buildable (label, type, capacity, region); action **Expand** or **Retool**; Expand: "Capacity to add" (min 0.1, default 1); Retool: new site type select over buildable types excluding the site's current type, target capacity (default current), optional label; IC/day input; live cost (target IC-days = recipe icDays × capacity, materials per capacity × capacity, derived reserve for retool to source), owner note (expand keeps the site's existing ownership semantics; retool source follows land, buildings stay), ETA using efficiency ramp and spare-aware effective IC; submit queues `orderExpansion { polity, tokenId, capacity, ic }` or `orderRetool { polity, tokenId, tokenType, capacity, ic, label? }`. Disable when no owned site is expandable/retoolable; explain why. Submit clears/keeps form sensibly; pending list includes expansion/retool orders with plain descriptions and Withdraw.
- Pending orders in the Construction drawer are filtered to construction-domain types only (see §3). Update `describePendingOrder`/filters accordingly; keep tests green for old pending indexes (indices are original state indexes, not filtered positions).
- New UI strings for this section: report the exact list to the root (catalog is owned by the Industry UI agent); root appends them. Tests: pure helpers (expansion/retool cost/ETA/description/filters), source guards, existing construction tests updated for filtering; run tests excluding catalog/i18n until root merges strings.

## 5. Emutopia vs Kiwiland — compact scenario bundle

Deliver a playable, self-contained fictional scenario, **not** a change to the default Modern Day scenario and not hardcoded into the engine/ledger.

- **Files:** `scenarios/emutopia-kiwiland/emutopia-kiwiland.bundle.json` (Open Historia scenario bundle, schema `open-historia-scenario-bundle/2`, importable via Scenarios → Import Scenario / `POST /api/scenarios/import`), plus `scenarios/emutopia-kiwiland/README.md` with import instructions and a short summary (rules, countries, sites, how to play), and `analysis/emutopia-scenario-build.mjs` (workspace/repo build + verification script, no dependence on the live save).
- **Fictional map:** custom geometry with ~12–16 regions and **no Earth names/ids**: Emutopia (larger continent/island group, ~6 regions), Kiwiland (smaller islands, ~5 regions), Kaguland (contested islands, ~2–4 regions); custom region ids (e.g., `EMU-1`, `KIW-1`, `KAG-1`), region names (e.g., "Coral Coast", "Southern Vales"), custom polities/owners and distinct flat colours, no Earth basemap labels/cities (`customRegions: true`, `customCities: true`/cities authored, ocean basemap). Include a few authored cities/capitals and landmarks/features (Port, capital, airbase, "Camp Cassowary" etc. in addition to economy sites) so the map feels alive; markers may overlap the economy site markers only if needed — economy site markers should be visible (place distinct coordinates per site via region centroids + offsets).
- **Scenario metadata:** name "Emutopia vs Kiwiland", subtitle/description from the tabletop ruleset (27,801,023 Emus / $2,099B GDP / $167B military; 5,358,100 Kiwis / $312B GDP / $31B military; 5-year arms race over Kaguland; Cassowary insurgency). Start date 2016-01-01; player country Emutopia. `scenario.json` features should enable the economy ledger in `constrained` + `engine-only` mode; `world.worldRules = { schemaVersion: 1, economy: { mode: "constrained", plan: "engine-only" } }`; scenario world carries `economyDefinition`; the scenario world should **not** carry runtime `world.economy` (fresh games start on their own clock).
- **Economy definition** built with `buildModernEconomyDefinition(mapFacts, options)` against the scenario's own MapFacts so `mapFingerprint` matches; modern preset equipment catalog (90 items) and construction recipes; resources metals/rare_materials/parts/fuel/electricity; token types office/welfare/factory/power/metal_mine/rare_mine/oilfield with construction blocks. Site distribution:
  - Emutopia: population 27,801,023, gdpPerPerson 75,500, treasury ~$60B, taxRate 0.28; office capacity ≥ 570 split across regions (housing > population so growth shows), welfare capacity 112 (covers 28M), power capacity ≥ 11, metal mines 5 capacity, rare mine 1, oil/gas 3, factories ~3 sites totalling 22 IC/day; starting stocks metals 400k t, rare 40k t, parts 60k t, fuel 100k t; equipment stockpile as in the demo (e.g., 3 light infantry battalions, 2 MBT battalions, 12,000 155 mm shells, 18 Cruise Gen 2). Enough regional distribution that each region has a couple of sites; countries' site markers show icons. Reserve per capacity as preset.
  - Kiwiland: population 5,358,100, gdpPerPerson 58,200, treasury ~$12B, taxRate 0.28; office capacity ≥ 112, welfare 22, power ≥ 3, metal mine 1, rare mine 1, oil/gas 1, factories ~2 sites totalling 6 IC/day; stocks metals 120k t, rare 12k t, parts 20k t, fuel 30k t; starting equipment 2 light infantry battalions, 4,000 shells.
  - Kaguland: a third polity (e.g., population 1,200,000, gdpPerPerson ~4,000, treasury ~$0.4B, taxRate 0.15): 1–2 office capacity, 2–4 welfare capacity, 1 power, 1 factory (1–2 IC/day), small stocks; so it exists and can be played/observed but is a minor economy. If awkward, its regions may be left outside the economy definition with just map markers; but prefer including it as a polity.
  - No production/construction lines pre-seeded in the scenario template (fresh games start with none; the player uses the Industry and Construction drawers). Starting `economyDefinition.tokens.instances` + markers carry all sites; marker `economySite` bindings include tokenId/type/capacity/reserve, `regionId`; `title`/`name` etc.
  - Add the authored map cities/landmarks into `world.markers`/`cities.geojson` as appropriate. `world.units` optional (a couple of starting named formations from the ruleset would be nice flavour; not required for the economy loop).
- **Verification:** import the bundle into an isolated data dir (e.g., `analysis/emutopia-data`, own port e.g. 3022; never the live save) and start a new game from it; confirm Scenario Library lists it with the economy feature on; `buildMapFacts` fingerprint matches `economyDefinition.mapFingerprint`; first engine-only skip creates the ledger state, runs power/offices/welfare, no shortages (or known expected ones); map renders custom regions with economy-site icons; the Construction and Industry drawers work on it (at least panel view/buildable options present). Record a report JSON at `scenarios/emutopia-kiwiland/verification.json` (or workspace) with map fingerprint, site/token counts, first-tick metrics, console errors, any limitations. Do not modify engine/UI code; if something in the engine blocks the scenario, report it to root rather than editing out of scope.

## 6. Integration checklist for root

- Merge agent work, add construction-expand UI strings to catalog, run full suite/lint/build, rebuild, re-seed demo + import Emutopia scenario, capture desktop+phone screenshots of Industry + Construction expand/retool + Emutopia map/Ledger, update evidence docs (`analysis/playable-modern-followups.md` status/results), copy evidence to repo, commit/tag/push.

## 7. Implementation status and evidence (2026-12-30)

**Implemented and verified** on branch `feat/playable-modern` (stacked on `feat/construction-lines`), shipped as tag **`v2.5.6-open-megalomania.5`**. The modern economy is playable from a fresh **Emutopia vs Kiwiland** game: the player can start and run production lines, set tax, expand and retool existing sites, advance real engine-only months, and see the jobs complete in the Events panel and the Ledger.

### 7.1 What landed

- **Engine expansion/retool + completion events** (`commands.js`, `modernState.js`, `modernTick.js`, `definitions.js`, `modernExpansion.test.js`): `kind: "build" | "expand" | "retool"`; `orderExpansion` / `orderRetool` with ownership, legacy-construction, target-overlap, recipe, capacity, IC, same-type-retool and id validation; deterministic `expand-<tokenId>-<n>` / `retool-<tokenId>-<n>` ids; expand adds capacity in place, retool swaps type/capacity/label/reserve/variables/flows; missing/foreign targets produce `construction_lost`; completion events `construction_complete` ("Construction complete") follow bottleneck events, respect the per-tick event cap and are skipped in advisory/shadow ticks.
- **Projection** (`summary.js`): construction rows carry `kind` and `targetTokenId`; brief labels prefix Expand/Retool. **Live factory capacity** now comes from the owned factory tokens, so the pool is correct before tick 1 and on the tick an expansion completes. Regression test in `modernSummary.test.js`.
- **Industry drawer** (`industry.jsx`, `industryModel.js`, `industryUi.test.js`, `main.jsx`, `notes.js`): HUD **Industry** button above Construction; factory pool; production-line cards (progress/efficiency/workers/payroll/output/inputs/last tick, IC Update, Change product/retool, Cancel line); searchable grouped 90-product start form with per-unit costs and first-unit ETA; tax rate 0–100% with current/projected revenue and Apply; queued industry-only orders with Withdraw by original index. Writes only via `mutateWorldState` appending to `state.modern.pendingOrders`.
- **Construction drawer expansion/retool** (`construction.jsx`, `constructionModel.js`, `constructionUi.test.js`): build/expand/retool labels, **Expand or retool an existing site** section with owned-site picker, expand capacity / retool type + target capacity + optional label, live IC-days/materials/reserve/owner rule/ETA/spare warning; construction-only queued list with Withdraw and a pointer to Industry for line/tax orders.
- **Emutopia vs Kiwiland scenario** (`scenarios/emutopia-kiwiland/`, `analysis/emutopia-scenario-build.mjs`): self-contained `open-historia-scenario-bundle/2` bundle (14 fictional regions, 52 economy sites + 14 landmarks = 66 markers, 14 cities, 8 starting formations, map fingerprint `mf1-048pce211ktmsc`), README, source files, screenshots and a 32-check verification report.
- **Notice and catalog**: new minor notice **`2026-12-industry-orders`** — "Run your factories" (desktop + phone screenshots); English catalog **15,673** entries, sorted, no duplicates.

### 7.2 Real-UI playthrough (Emutopia, fresh game 2016-01-01)

Script: [`playable-modern-ui-shot.mjs`](playable-modern-ui-shot.mjs) against the isolated scenario server on port 3022 (never the live save or port 3000); report: [`playable-modern-ui/playable-modern-ui-report.json`](playable-modern-ui/playable-modern-ui-report.json); 37 desktop/phone screenshots in [`playable-modern-ui/`](playable-modern-ui/).

| Step | What the player did | Result |
|---|---|---|
| Turn 0 | Opened **Industry**; saw total **22 IC/day** and spare **22 IC/day** with no lines yet | `industry-top.png`, `industry-form-filled.png` |
| Turn 0 | Started **Parts** at 4 IC/day (ETA "About 1 tick (1 month)", 200 workers) and **SAM Interceptor** at 8 IC/day; set tax **28% → 32%**; queued all three | `industry-queued.png`; orders listed with Withdraw |
| Turn 0 | Opened **Construction**; expanded **Cassowary Shipyard & Works** by +1 capacity at 8 IC/day (100 IC-days, 1,200 t metals, 40 t rare, 100 t parts; about 1 tick, 400 workers) | `construction-expand-filled.png`, `construction-queued.png` |
| Skip 1 | Clicked Timeline → **1 month** (2016-01-01 → **2016-01-31**) | Queue cleared; **"Construction complete — Emutopia: Cassowary Shipyard & Works complete in EMU-01."** in Events (`events-expansion-complete.png`); shipyard capacity **11**, factory pool **23 IC/day**; Parts output **120 t**, SAM output **30**; 200/400 workers, payroll 692,083.33 / 1,384,166.67; GDP **174,535,382,208.33**, tax at 32% **55,851,322,306.67** |
| Turn 1 | Queued **Retool Cassowary Shelf Gas** (oilfield, cap 1) → **Metal Mine**, target cap 1, **2 IC/day** (600 IC-days, 10,000 t metals, 200 t rare, 1,500 t parts; reserve after retooling 300,000) | `construction-retool-filled.png`, `construction-retool-queued.png` |
| Skip 2 | **1 month** → 2016-03-01 | Retool active at **30 / 600 IC-days (5%)**, 58% efficiency, 2 IC/day (`construction-retool-active.png`); picker now has **26 sites** and excludes the targeted oilfield (`construction-picker-at-tick2.png`); raised the job to **10 IC/day** through the project card (`construction-retool-updated.png`) |
| Skips 3–5 | Three more **1 month** skips → 2016-03-31, 2016-04-30, **2016-05-30** | Retool progress 204 → 402 → **complete** on tick 5; **"Construction complete — Emutopia: Cassowary Shelf Gas complete in EMU-01."** (`events-retool-complete.png`); site is **Metal Mine**, capacity 1, reserve **300,000**; factory pool **23 total / 12 production / 0 construction / 11 spare**, 1,100 factory workers, used last tick 22 IC/day |
| Final | Read the Ledger and both drawers | `ledger-production-lines-after-tick1.png`, `ledger-sites-after-retool.png`, `industry-final-lines.png`, `construction-after-retool.png`; lines at 90% efficiency, last-tick output Parts **197** and SAM Interceptor **50**; tax 32% on GDP **175,586,605,371.54** → revenue **56,187,713,718.89** |

- **5 engine-only skips**, **0 AI requests**, **0 console errors**. The first-run AI provider prompt was dismissed with "Not now" as a player would; no provider was configured.
- **Narrow / phone (390×844)**: no horizontal overflow (panel 390 px wide, scrollWidth 390) on the Industry start form, Construction expand form, Industry running lines and Construction retool form; see `industry-phone-form.png`, `construction-phone-expand.png`, `industry-phone-lines.png`, `construction-phone-final-lines.png`, `construction-phone-retool.png`, `industry-phone-queued.png`, `update-notice-industry-orders-phone.png`.
- **Update notice**: `?updateNotice=2026-12-industry-orders` shows "Run your factories" with all five lines on desktop and phone.
- **Map**: `emutopia-map.png` (world view with the fictional Emutopia landmass) and `emutopia-cassowary-map.png` (zoomed to Cassowary with site markers after the retool).

### 7.3 Fixes found while integrating and playing

1. **First-turn factory pool showed 0 IC/day.** Before the first tick the projection read the engine's empty last-tick row, so the Industry and Construction drawers warned there was no capacity and showed "0 IC/day" for a country with 22 IC/day of factories. `projectModernPolity` now takes the pool's total capacity from the live owned factory tokens (falling back to the last-tick row for partial fixtures/saves). The pool shows 22 IC/day on turn 0 and 23 immediately after the shipyard expansion completes; last-tick `allocatedIC`/`usedIC`/`workers` remain last-tick figures.
2. **Expand/retool picker offered a site already being expanded or retooled.** The drawer tracked targeted sites in a `Set`, but `eligibleExpansionSites` only handled an array, so the exclusion silently did nothing; a second job could be queued for the same target and then be rejected by the engine at the next tick. The helper now accepts a `Set` or an array, with a regression test; the real picker at tick 2 shows 26 sites and no longer offers the oilfield under retool.
3. **Copy polish**: "About 1 tick (1 month)" instead of "1 ticks (1 months)" in both drawers; the stale "Order queued" banner now clears when the queue drains on a skip. New catalog entries cover the pluralised ETA strings.

### 7.4 Verification

- **Full suite**: **9,159 tests, 9,155 pass, 0 fail** (2 skipped, 2 todo) — `npm test`.
- **Economy engine suite**: **127 tests, 127 pass** — `node --test src/engine/economy/*.test.js`; `modernExpansion.test.js` (11) and `modernSummary.test.js` (6) cover the new commands/events/live capacity.
- **New player-UI tests**: Industry **29**, Construction **34** — all pass; plus updated main-wiring, Ledger architecture, notice, no-gradient and catalog tests. ESLint 0 errors on all changed/new files.
- **Build**: `npm run build` succeeds; the committed evidence was captured from the resulting build.
- **Scenario**: 32 / 32 checks pass (`scenarios/emutopia-kiwiland/verification.json`), including isolated bundle import, 52 economy-site markers, first engine-only tick (unchanged first-tick metrics: Emutopia GDP **$174,541,673,875**, tax **$48,871,668,685**, payroll **$205,202,708.33**, treasury **$108,666,465,976.67**, population 27,801,023 → 27,842,724.53), Ledger rendering, and zero console errors.
- **Isolated-data hygiene**: the live save was never touched; only `analysis/emutopia-data` and port 3022 were used, and the server was stopped before committing.

### 7.5 Known limits / not done

- **Mines and oil/gas fields follow the land**; their owner is resolved on the first tick, so they do not appear in the expand/retool picker on turn 0. Buildings (offices, welfare, power, factories) are available immediately. A new game's first expansion is therefore typically a building, and resource sites become selectable from month two onward.
- **No demolition** and no direct sale of sites; expansions are permanent and cancelling construction refunds nothing (as before).
- A **retooled site produces from the following tick** (on its completion tick its output is 0); this is the existing "new site starts next tick" behavior.
- **One tick of ramp**: `factory.capacityIC` / `allocatedIC` / `usedIC` remain last-tick reporting fields while the pool **total** is live; the "used last tick" figure can therefore differ from the current spare calculation (e.g. tick 1 shows used last tick 20 IC/day and 23 total / 11 spare).
- **No AI narrative**: all evidence is engine-only with no provider configured; an AI provider is neither required nor used by the scenario.
- **Kaguland is a minor economy** (deliberate); the fictional landmasses sit on the stock unlabelled ocean-relief basemap, so Earth coastlines remain visible underneath.
- Not tackled in this slice: forecast/in-flight locking of queued orders, demolition, a construction-specific workforce, inflation/interest modelling, and a themed major notice for the whole modern-economy arc.

> **Follow-up (same day, `v2.5.6-open-megalomania.6`):** [war-economy-followups.md](war-economy-followups.md) replaces the fictional map with real **Australia / New Zealand / New Caledonia** geography, adds **Onshore / Offshore Oil Rigs** feeding the **Oil / Gas** stockpile, and adds **player demolition** plus **occupation / capture / capture-and-combat destruction** rules for buildings. Real-UI evidence is in [war-economy-ui/](war-economy-ui/).
