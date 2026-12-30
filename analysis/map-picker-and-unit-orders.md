<!-- Open Megalomania — modified fork of Open Historia, 2026-12-30. Licensed AGPL-3.0-or-later; see LICENSE. -->

# Map picker, movable military tokens and capital battalions

> **Open Megalomania fork document (modified 2026-12-30).** Part of a modified fork of Open Historia. The entire modified work is licensed under AGPL-3.0-or-later; see [LICENSE](../LICENSE).

This slice answers three playtest requests on the **Emutopia vs Kiwiland** scenario:

1. **The scenario's "Choose your country" picker listed 242 stock nations** instead of the nations actually on the map. It now offers only **Emutopia, Kaguland and Kiwiland**.
2. **Military tokens could not be moved on the map.** Own tokens are now selectable (counter, flag icon or name label) and their card offers **Move** (click a destination on the map) and **Hold position** (call the order off and stay put). The engine advances standing move orders on every time skip, AI-driven or engine-only.
3. **Both rival capitals now start with an infantry battalion.** New games begin with **10** formations: **Canberra Capital Guards** (Emutopia, at Canberra) and **Wellington City Rifles** (Kiwiland, at Wellington), in addition to the original eight.

The update ships in the existing unshipped minor notice **`2026-12-map-orders-and-countries`** ("Pick a side, move your forces", 2026-12-30, beta), extended to five lines with the capital battalions.

---

## What changed

### A. Scenario country picker

- `src/runtime/newGameWorld.js` — `buildScenarioCountryOptions` now derives playable owners from `world.regionOwnershipOverrides` when `world.ownerCodes` is missing or empty, instead of immediately falling back to all stock countries. A world with neither still gets the old all-countries fallback. Tests added in `src/runtime/newGameWorld.test.js`.
- `analysis/emutopia-scenario-build.mjs` — after `buildGameSeed(...)`, the seed world declares `ownerCodes` as the sorted unique owners from `regionOwnershipOverrides` (`["Emutopia","Kaguland","Kiwiland"]`), and the verification report records it under `verification.scenario.ownerCodes`. A new off-line check asserts the picker's three nations.
- Rebuilt `scenarios/emutopia-kiwiland/` bundle + `source/world.json`: both carry `ownerCodes`. On the playtest server the scenario is updated in place through `PUT /api/scenarios/emutopia-kiwiland/import`, so there is no duplicate scenario card.

### B. Selecting and moving military tokens

**Pure order model — `src/runtime/unitMapOrders.js`** (new):

- `unitMapMoveBlockReason(unit, player)` — `""` when movable; otherwise `"notMine" | "garrison" | "pending" | "committed" | "unknown"`.
- `applyUnitMoveOrder(world, { unitId, toLng, toLat, targetLabel, player, gameDate, round })` — validates ownership/unit state/destination (minimum 60 km, finite coordinates) and writes a standing move order into `world.pendingUnitOrders`:
  `{ id: "player-move-<unitId>", unitId, kind: "move", toLng, toLat, radiusKm: 0, untilRound: 0, targetLabel, issuedAt, issuedRound }`.
  The formation gets `status: "moving"`, `posture: ""`, `orderId: ""`; an earlier order for the same unit is replaced. Input is never mutated.
- `applyUnitHoldOrder(world, { unitId, player })` — removes the standing order, sets `posture: "holding"`, clears `orderId`, and turns `status: "moving"` back to `"idle"`; refuses when there is no order / not owned / unknown.
- All refusals are plain player-facing strings in `UNIT_MAP_ORDER_MESSAGES` (catalogued).

**No new movement engine.** The order is the same contract `gameState.js` already uses for AI unit ops (`normalizePendingUnitOrderEntry` / `advanceStandingOrders`). `advanceStandingOrders` runs on both AI-driven and engine-only skips, stepping the formation at its era pace, keeping the order until arrival, then pruning it and stamping idle. `posture: ""` avoids the card sticking on "In transit" after arrival.

**UI wiring:**

- `src/Game/Map/unitsController.js` — new `moveUnit(unitId, { lng, lat, targetLabel })` and `holdUnit(unitId)`; `commitUnitOrder` reads the canonical world (`readWorldState({ force: true })`), applies the pure helper, writes once through `writeWorldState`, refreshes `units`/`pendingOrders` and emits. Both are refused while a turn runs (`unitsLocked`/`TURN_RUNNING_NOTE`).
- `src/Game/Map/Nations.jsx` — unit hit-testing queries **`units-fill`, `units-icons` and `units-name`** and takes the first feature with a unit id, so the disc, flag and name label all select the formation. A `mode.kind === "unit-move"` branch runs before placement/feature/selection handling: it resolves the clicked region label, calls `moveUnit`, and on success clears the mode and focuses the unit; on refusal it keeps the mode armed with the error.
- `src/Game/Selection/Units.jsx` — the unit card computes `moveBlocked`/`canMove` and shows a `data-unit-map-actions` row inside the own-token block: **Move** (`data-unit-action="move"`, primary) when movable, and **Hold position** (`data-unit-action="hold"`) when a standing order exists. Garrison cards show a short note instead. Move closes the card and arms map mode; Hold awaits `holdUnit`. Phone unit cards sit at `zIndex: 9998` above the HUD dock (9997), desktop stays 21.
- `src/Game/GameUI/forces.jsx` — the map mode banner explains `unit-move` ("Click the map to set the destination" / "Tap the map to set the destination"); Cancel and back already clear the mode.
- Enemy and garrison tokens remain inspectable; foreign tokens never show Move/Hold. Pending and engaged formations refuse Move with their own message.

### C. Capital infantry battalions

`UNIT_DEFS` in `analysis/emutopia-scenario-build.mjs` gains two ordinary **infantry** formations (not `garrison`, so they are movable):

| Unit id | Name | Type | Owner | Musters at | Placed coord | Distance to capital |
|---|---|---|---|---|---|---|
| `emu-canberra-capital-guards` | Canberra Capital Guards | infantry | Emutopia | Canberra (`149.13, -35.28`) | `149.21, -35.16` | 15.2 km |
| `kiw-wellington-city-rifles` | Wellington City Rifles | infantry | Kiwiland | Wellington (`174.78, -41.29`) | `174.7, -41.21` | 11.1 km |

Each carries `composition: "1 light infantry battalion"` and a short note. Starting formations go from 8 to **10**; placed coordinates (58 sites + 14 landmarks + 17 cities + 10 units) go from 97 to **99**; minimum separation is 2.478 km. Kaguland's capital gained nothing (only Kiwiland and Emutopia were requested).

**Existing saves keep their original order of battle.** The two older playtest saves remain at 8 units, including the archived `emutopia-playtest` and `emutopia-vs-kiwiland-session`. A fresh game must be started to see the capital battalions.

---

## Verification

### Scenario build + isolated verification

- `node analysis/emutopia-scenario-build.mjs --build-only` → **bundle 498,588 bytes**, map fingerprint unchanged `mf1-1th1rpa0rw9la7` (15 regions, 13 land borders), 72 markers, 17 cities, **10 units**.
- Full verification on an isolated workspace copy (port 3030, data dir `analysis/emutopia-verify-data`, real `--ui` probe): **40/40 checks pass — 37 offline + 3 headless UI**, `verification.json` rewritten.
  - Marker/unit count check updated to 10 units; coordinate check 99 placed features; min separation 2.478 km.
  - New check: *"Emutopia and Kiwiland each start with an infantry battalion at their capital (Canberra, Wellington)"* — Canberra Capital Guards 15.2 km from Canberra, Wellington City Rifles 11.1 km from Wellington.
  - New check: *"new-game country picker offers only the scenario's three playable nations (Emutopia, Kiwiland, Kaguland)"*.
  - The scenario's own `ui/` screenshots were refreshed (map views now show the extra counters; ledger/construction views unchanged in substance).
- Bundle size in `scenarios/emutopia-kiwiland/README.md` updated to ~487 KB; unit/formation counts and the check list updated there and in `analysis/README.md`.

### Real-browser evidence

`analysis/map-picker-units-ui-shot.mjs` runs Chrome against an **isolated evidence server** on 3023 with a fresh data directory (copy of `server/data` minus secrets/logs/agent/games), imports the rebuilt bundle and creates `emutopia-map-evidence` (1 January 2016, 10 units, 0 orders). Output: [`analysis/map-picker-units-ui/`](map-picker-units-ui/) (`map-picker-units-ui-report.json` + 15 PNGs).

**Result: 38/38 assertions pass, 15 screenshots, 0 console errors, 0 AI provider requests.**

| Area | Observed |
|---|---|
| Picker | rows `["Emutopia","Kaguland","Kiwiland"]`, "3 playable nations", Scenario default row kept; search `kiw` → `["Kiwiland"]`; Cancel creates no game |
| Starting order | 10 formations, 0 orders; Canberra Capital Guards and Wellington City Rifles are infantry at their capitals |
| Selection | own token click opens card; name label hit (dy=6) also selects; enemy card inspection-only; garrison has no Move |
| Move / Cancel | Move closes card, banner reads "Click the map to set the destination" with Cancel; Cancel writes no order and leaves the unit unmoved |
| First order | Guards → Queensland: order `player-move-emu-1st-cassowary-guards`, `toLng 145.0052`, `toLat -21.9925`, `targetLabel "Queensland"`, status `moving`, card reads "En route to …" |
| Hold | Fleet ordered to `(156,-35)`, then Hold position: order cleared, position unchanged `(150.66,-33.62)`, status `idle`, posture `holding`, card "Holding position", Hold button gone |
| Time skip | Re-target Guards to `(75.0263,-15.0001)`; **1 week** → `2016-01-08`, Guards at `(94.5758,-15.6736)`, `moving`, order standing, **3,854.7 km** marched; held fleet still `(150.66,-33.62)` |
| Arrival | **1 month** → `2016-02-07`, Guards at `(75.0263,-15.0001)`, `idle`, order cleared, 2.8 km from target; fleet still held |
| Persistence | page reload: Guards at new position, selectable; fleet unchanged |
| Phone 390×844 | card fits (left 8 / right 382 / width 374, bottom 764), shows Move, z-index **9998** vs HUD dock 9997, no horizontal overflow |
| Notice | "Pick a side, move your forces": desktop and phone show title + **5 lines**, no overflow; capital-battalion line present |
| Capital cards | Canberra Capital Guards visible at Canberra with Move; Wellington City Rifles visible at Wellington as Kiwiland infantry (foreign token, inspection only in an Emutopia game) |

Screenshots in [`analysis/map-picker-units-ui/`](map-picker-units-ui/): `scenario-country-picker.png`, `scenario-country-picker-search.png`, `unit-card-move.png`, `unit-selected-by-name.png`, `unit-card-canberra-capital-guards.png`, `unit-card-wellington-city-rifles.png`, `unit-card-enemy.png`, `unit-move-mode.png`, `unit-move-ordered.png`, `unit-hold-position.png`, `unit-marching-after-week.png`, `unit-arrived-after-skip.png`, `unit-card-phone.png`, `update-notice-map-orders.png`, `update-notice-map-orders-phone.png`.

### Automated tests and build

- New `src/runtime/unitMapOrders.test.js` (5 tests): block reasons; move order shape/refusals; Hold; engine integration (`advanceStandingOrders`: 1 day partial move, later arrival within 60 km with order pruned and idle, Hold stays still).
- New `src/Game/GameUI/mapOrdersUi.test.js` (6 tests): picker ownerCodes/fallback; capital battalions in source + bundle + verification report; layer hit targets/move-mode branch; own card Move/Hold gating; `unitsController` persistence seam; notice/catalog.
- New `src/runtime/newGameWorld.test.js` case: owners without `ownerCodes` derive the scenario list.
- Existing notice-order tests updated for the new newest notice: `constructionUi.test.js`, `industryUi.test.js`, `siteActions.test.js`, `countryEconomyLedger.test.js`.
- Catalog `public/lang/catalog-en.json`: **15,750** entries (+19), sorted and unique (new notice line, Move/Hold labels, mode hints, refusal messages).
- Targeted run on the affected set: **35/35** (mapOrdersUi, unitMapOrders, newGameWorld, updateNotices, i18nCatalog, noGradients) and earlier **124/124** on the wider affected set (adds constructionUi, industryUi, siteActions, countryEconomyLedger). `npm run build` succeeds; dist entry `assets/index-BZm45FiH.js` served by 3022.
- **Full `npm test` was not run on this slice** — left to the user's own playtest/testing pass as requested.

### Follow-up after the first playtest: sub-day skips (6 hours)

The owner set a Move order on the Canberra Capital Guards (about 233 km to New South Wales), advanced **6 hours**, and the formation stayed at Canberra with its card still reading "En route".

**Cause.** Movement itself is already engine-side: `applySimulationResult` calls `advanceStandingOrders` on every skip, AI-driven or engine-only, without asking the model to move anything (the model only writes events; `requestedDays` is 0.25 for a 6-hour skip). But `advanceStandingOrders` worked out elapsed time from `daysBetweenDates(fromDate, toDate)`, and the game clock has no time of day — `jumpTargetDate` keeps 1 January for a 6-hour skip, so the date difference was **0 days** and the march budget was zero. A 12-hour skip had the opposite skew: the date moves to tomorrow, so it had been marching a full day instead of half a day.

**Fix.**

- `src/runtime/gameState.js` — `advanceStandingOrders` accepts an optional `elapsedDays`. When the caller knows the requested skip length, that fractional length is the elapsed time (`6 hours = 0.25`, `12 hours = 0.5`, `1 week = 7`, `1 month = 30`); otherwise the old date difference is used. For a formation already moved by an event, its remaining share is counted from the origin date with the same requested length, so sub-day skips cannot credit a moved unit a whole calendar day. The idle-pulse call (`fromDate === toDate`, no `elapsedDays`) still advances no distance.
- `src/Game/AI/gameplay.js` — the `advanceStandingOrders` call inside `applySimulationResult` now passes `elapsedDays: result.requestedDays`. Both AI skips and `simulateEngineOnlyJump` already set `requestedDays` to the fractional `safeDays` (0.25 for the Timeline's 6-hour preset), so both paths move the formation by a quarter day with **zero movement simulation from the model**.
- Tests: `unitMapOrders.test.js` adds "a sub-day skip marches a standing order by the elapsed fraction of a day, not zero" (6 h = ¼ of a full day's march and visibly moved, order still standing; 12 h = ½ day even though the date moved to tomorrow). `mapOrdersUi.test.js` adds a wiring check that `applySimulationResult` passes `elapsedDays: result.requestedDays` and that both skip builders carry the fractional `safeDays`.
- Focused movement suites after the fix: **98/98** (`unitMapOrders`, `mapOrdersUi`, `gameState.unitMotion`, `fleetOps`, `patrolStation`). Build entry is now `assets/index-DLAL7BQc.js`, served by 3022. No notice change: the existing `2026-12-map-orders-and-countries` notice already promises that a formation "marches there over the following time skips".

**What the owner should see next:** reload the playtest page (to pick up the new build), then skip 6 hours. The Guards' 233 km order is a short overland hop, so the 2016 infantry pace is 500 km/day: a quarter day moves them about **125 km**, leaving about **108 km** and still "En route"; the next 6 hours (another 125 km, within the 60 km arrival radius) finishes the march. The order on the live game remains pending and untouched by the fix.

---

## Playtest server state

- Server on **http://127.0.0.1:3022** (PID 61800, data `analysis/emutopia-data`), serving the new dist build.
- Scenario **Emutopia vs Kiwiland** updated in place (10 units, `ownerCodes` declared); only `emutopia-kiwiland` and `default` remain in the library.
- New active game **`emutopia-playtest-capitals`** — "Emutopia vs Kiwiland - Capitals Playtest", 1 January 2016, Emutopia, **10 starting formations**, 0 orders. This is the game to open.
- Older saves untouched: `emutopia-vs-kiwiland-session` (8 units) and the archived `emutopia-playtest` (8 units, its economy/legacy Country stats intact).
- The isolated 3023 evidence server and its data were stopped/deleted after the evidence run.

## Limits / notes

- **Move is a standing order, not a teleport.** The card shows "En route to …"; the formation advances on time skips (AI or engine-only) at its era pace, and arrives when within 60 km. A turn already running locks unit orders.
- **Who can move:** only the player's own formations that are not garrisons, not pending confirmation and not committed to a battle. Enemy tokens can be inspected but not moved. Playing as Kiwiland gives its own formations (including the Wellington City Rifles) the same Move button through the ownership rule.
- **Existing saves are not retrofitted** with the two capital battalions; start a new game from the updated scenario. The picker fallback covers legacy scenario worlds with region owners but no `ownerCodes`; a world with neither still shows all countries as before.
- The picker's background map is still the stock picker map; only the playable-nation list is narrowed to the scenario's three nations.
- The only movement changes are the player Move/Hold seam and the 60 km minimum destination. AI unit movement and combat resolution are unchanged.
