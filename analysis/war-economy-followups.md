<!-- Open Megalomania — modified fork of Open Historia, 2026-12-30. Licensed AGPL-3.0-or-later; see LICENSE. -->

# War Economy, Oil Rigs and Real Geography — Follow-up Contract (2026-12-30)

> **Open Megalomania fork document (modified 2026-12-30).** Part of a modified fork of Open Historia. The entire modified work is licensed under AGPL-3.0-or-later; see [LICENSE](../LICENSE).

Builds on [playable-modern-followups.md](playable-modern-followups.md) (tag `v2.5.6-open-megalomania.5`). Branch **`feat/war-economy`**. Goals from the user:

1. Emutopia is **Australia** and Kiwiland is **New Zealand** — rebuild the scenario map on real Australia / New Zealand geography, with **Kaguland** on Pacific islands (New Caledonia).
2. **Onshore and offshore oil rigs**; oil/gas is held in **stockpiles** (not an abstract flow).
3. All four building war rules: **player demolition (no refund)**, **buildings stop operating while occupied**, **buildings are captured with the region**, and **buildings can be destroyed by capture or combat**.
4. Cancellation keeps **no refund** (confirmed by the user).

## 1. Map rebuild — Australia, New Zealand and Kaguland

Rebuild `scenarios/emutopia-kiwiland/` using real geometries from `server/data/scenarios/default/regions.geojson` (owner/gid0 AUS, NZL, NCL). 15 regions, all `typeId: "coastal"`:

| Country | Region | Built from stock regions | Notes / economy sites |
|---|---|---|---|
| Emutopia | `EMU-WA` Western Australia | `AUS.11_1` | office 70, welfare 14, power 2, one `metal_mine` capacity 2, one `onshore_rig` 1 |
| Emutopia | `EMU-NT` Northern Territory | `AUS.6_1` | office 55, welfare 12, power 2, rare_mine 1 (Cassowary insurgency / Ember Highlands) |
| Emutopia | `EMU-SA` South Australia | `AUS.8_1` | office 55, welfare 10, power 1, metal_mine 1, onshore_rig 1 |
| Emutopia | `EMU-QLD` Queensland | `AUS.7_1` | office 120, welfare 24, power 2, factory 10 (Cassowary Shipyard & Works), metal_mine 1, offshore_rig 1 (Cassowary Shelf Gas) |
| Emutopia | `EMU-NSW` New South Wales | `AUS.5_1` + `AUS.2_1` (ACT) + `AUS.4_1` (Jervis Bay) | office 130, welfare 26, power 2, factory 6 (Coral Vale Works); includes Canberra |
| Emutopia | `EMU-VIC` Victoria | `AUS.10_1` | office 100, welfare 18, power 1, factory 6 (Verdant Bay Munitions) |
| Emutopia | `EMU-TAS` Tasmania | `AUS.9_1` | office 40, welfare 8, power 1, metal_mine 1 |
| Kiwiland | `KIW-NA` Northland – Auckland | `NZL.11_1` + `NZL.1_1` | office 38, welfare 8, power 1, factory 4 (Kauri Sound Dockyard) |
| Kiwiland | `KIW-WB` Waikato – Bay of Plenty | `NZL.17_1` + `NZL.2_1` + `NZL.5_1` | office 24, welfare 5, power 1, metal_mine 1 (Fernmark Iron Mine) |
| Kiwiland | `KIW-LN` Taranaki – Wellington | `NZL.15_1` + `NZL.7_1` + `NZL.6_1` + `NZL.18_1` | office 22, welfare 4, onshore_rig 1 (Taranaki Oil) |
| Kiwiland | `KIW-CS` Canterbury – West Coast | `NZL.16_1` + `NZL.9_1` + `NZL.8_1` + `NZL.19_1` + `NZL.3_1` | office 18, welfare 3, power 1, factory 2 (Harbour Fern Works) |
| Kiwiland | `KIW-SL` Otago – Southland | `NZL.12_1` + `NZL.14_1` | office 10, welfare 2, rare_mine 1 (Mount Kettle Rare-materials Mine) |
| Kaguland | `KAG-N` Nord (Driftwood Landing) | `NCL.2_1` | office 1, welfare 1, factory 1 (Driftwood Landing Works) |
| Kaguland | `KAG-S` Sud (Reefwatch) | `NCL.3_1` | office 1, welfare 1, power 1 |
| Kaguland | `KAG-I` Kagu Isles | `NCL.1_1` | welfare 1, offshore_rig 0.5 (Reefwatch Offshore Rig) |

- Drop the tiny external AU territories (`AUS.1_1`, `AUS.3_1`), NZ outlying islands (`NZL.4_1`, `NZL.13_1`, `NZL.10_1`). Merge adjacent stock polygons with `polygon-clipping` (`union`) into clean polygons; keep holes/islands where the stock geometry has them. All regions coastal; every region has at least office + welfare (Kiwiland/Emutopia) or the listed sites.
- **Totals must stay**: Emutopia office 570, welfare 112, power 11, factory 22 IC/day, metal 5, rare 1, oil/gas 3; Kiwiland office 112, welfare 22, power 3, factory 6, metal 1, rare 1, oil/gas 1; Kaguland office 2, welfare 3, power 1, factory 1, oil/gas 0.5. Site count: 32 Emutopia + 18 Kiwiland + 8 Kaguland = **58 economy sites**, 5 of them rigs (WA onshore, SA onshore, QLD offshore; Taranaki onshore; KAG-I offshore 0.5).
- Starting stocks unchanged: Emutopia metals 400k / rare 40k / parts 60k / Oil-Gas 100k; Kiwiland 120k / 12k / 20k / 30k; Kaguland 5k / 500 / 1k / 3k. Starting equipment stocks unchanged. `gdpPerPerson` and tax rates unchanged.
- Real geography names: Australian states/territories and NZ groupings as above; cities at real locations (Perth, Darwin, Adelaide, Brisbane, Sydney, Canberra, Melbourne, Hobart; Auckland, Hamilton/Tauranga, Wellington, Christchurch, Dunedin) and fictional Kaguland towns (Driftwood Landing, Reefwatch, Port Kagu). Economy site labels stay evocative: e.g. Pilbara Iron Mine (WA, capacity 2), Coral Vale Iron Mine (QLD, capacity 1), Sunward Plains Mine + Sunward Plains Oil (SA), Ember Rare-earth Mine (NT, the only NT resource site), Tasmanian Highlands Mine (TAS), Cassowary Shipyard & Works + Cassowary Shelf Gas (QLD), Coral Vale Works (NSW), Verdant Bay Munitions (VIC), Kauri Sound Dockyard (KIW-NA), Fernmark Iron Mine (KIW-WB), Taranaki Oil (KIW-LN), Harbour Fern Works (KIW-CS), Mount Kettle Rare-materials Mine (KIW-SL), Driftwood Landing Works (KAG-N), Reefwatch Offshore Rig (KAG-I).
- Authored markers for all 58 sites with `economySite` bindings (tokenId/type/capacity/reserve) and `regionId`; landmarks/ports ~14 (port markers must be in port regions and detected by `hasPort`; Camp Cassowary in northern Emutopia; airfields; Kagu anchorage). 8 starting formations placed plausibly (1st Cassowary Guards near Darwin/Katherine, Sunward Armoured Group near Adelaide, etc.; Kiwiland units in Auckland/Wellington; Kaguland local force). Starting markers ~72 (58 sites + 14 landmarks).
- Rebuild script `analysis/emutopia-scenario-build.mjs` so `--build-only`, `--verify-only`, `--ui` all work. Verification must check: 15 regions, all coastal, within-country adjacency (AU borders, NZ groups, no cross-country land borders), fingerprint matches, 58 sites & 5 rigs, power balance with rig electricity, first-tick metrics, Ledger/UI on the real map. Update `scenarios/emutopia-kiwiland/README.md`, `source/*`, `verification.json`, `ui/*`.
- First tick expectations (engine-derived after the rig rate change; offshore rig labour 200 adds 50 Emutopia workers over the old oilfield): Emutopia GDP **$174,541,359,291.67**, tax **$48,871,580,601.67**, payroll **$205,375,729.17**, treasury **$108,666,204,872.50**, population 27,801,023 → 27,842,724.53, cost-centre workers 59,350, offices/welfare full, power 11,000 MWh produced / 9,470 consumed / 1,530 discarded, Oil/Gas stock 118,780; Kiwiland GDP $25,928,585,000, tax $7,260,003,800, payroll $32,010,000, treasury $19,227,993,800, Oil/Gas stock 34,940, power 3,000 / 1,920 / 1,080; Kaguland Oil/Gas 7,480, power 1,000 / 130 / 870 (0.5-capacity offshore rig draws 20 MWh); zero bottlenecks/events.

## 2. Oil rigs + Oil/Gas stockpile (engine + preset)

- **Resources**: `fuel` stays the resource id but its label becomes **"Oil / Gas"** (unit t, category energy, storable true). It is a stockpile shown in Stocks & demand (this is the oil/gas stockpile). Power plants keep consuming it (`fuel` 20/capacity). Starting stocks stay in `fuel`. Do not split into two resources in this slice.
- **Token types** (replace `oilfield` in the modern preset with two types; `oilfield` may remain only in old custom test fixtures):
  - `onshore_rig` — **Onshore Oil Rig**: role `source`, output `fuel`, outputPerCapacity 5,000, inputs `[{resource:"electricity", perCapacity:30}]`, laborPerCapacity 150, priority 82, markerKind `"oil field"`, buildCost 2e8, buildTicks 5, construction `{ icDaysPerCapacity: 400, inputs: [{metals:6000},{rare_materials:100},{parts:1200}], reservePerCapacity: 250000 }`. Buildable in any owned region.
  - `offshore_rig` — **Offshore Oil Rig**: role `source`, output `fuel`, outputPerCapacity 9,000, inputs `[{resource:"electricity", perCapacity:40}]`, laborPerCapacity 200, priority 83, markerKind `"oil field"`, **`coastalOnly: true`**, buildCost 4e8, buildTicks 8, construction `{ icDaysPerCapacity: 700, inputs: [{metals:12000},{rare_materials:220},{parts:2000}], reservePerCapacity: 500000 }`. Buildable only in a coastal region.
- **Schema**: token types may carry `coastalOnly: true` (boolean, default false), preserved by definition normalization and exposed in `projection.definition.modern.buildable` rows. `definition.modern.captureDestructionChance` (finite 0..1, default 0.25) is added to the preset + normalized, exposed in the projection's modern definition summary. Old definitions without either field normalize to false / 0.25.
- **Coastal rule**: engine command validation for `orderConstruction` of a `coastalOnly` type requires `mapFacts.regions[region]?.coastal === true` (reject with a receipt reason; `command_rejected`). UI filters the region picker to coastal regions (catalog `typeId === "coastal"` or type label containing "coast") for `coastalOnly` types and explains when no coastal owned region exists. Retooling to a coastalOnly type follows the same region rule (target's region must be coastal).
- **Engine command validation** for rigs already goes through the existing construction recipe checks; `orderExpansion`/`orderRetool` of rigs work like other sources (follow land; expand keeps reserve; retool to/from rig derives reserve).
- **Scenario** uses the two new types in §1; the old `oilfield` type is no longer in the modern preset. Update `modernPreset.test.js`, `constructionUi.test.js`, `modern-engine-contract.md`/`modern-industry.md` references as needed. Keep other fixtures' custom `oilfield` types untouched.

## 3. Building war rules (engine + runtime)

### 3.1 Control, sovereignty and MapFacts

- `buildMapFacts` adds a top-level `sovereigns` map (`regionId -> legal sovereign`), derived from `world.regionSovereigntyOverrides[id]` when non-empty, else the region's controller (`owner`). Fingerprint unchanged; region objects keep their shape.
- `withMapOwners(facts, world, ownerOf)` updates `regions[id].owner` (controller) as today and recomputes `sovereigns`: `world.regionSovereigntyOverrides[id]` if present/non-empty, else the new controller (a plain ownership change is a legal transfer; an occupation sets the sovereignty override). Bare `ownerOf` overrides (no world) mean sovereign = controller. Economies built at runtime (`economyTurn.buildMapFacts`) inherit `sovereigns` automatically.
- `modernTick` resolves each tick: `controller = mapFacts.regions[region]?.owner || ""`, `sovereign = mapFacts.sovereigns?.[region] || controller`.
- **Sources** (role `source`): ownership follows the controller exactly as today (`owner = controller`, not occupied).
- **Buildings** (every other role — office, welfare, factory, power, and any future building): explicit owner; kept/transferred/occupied by the rules below.

### 3.2 Resolution per building, per tick

For each building token (deterministic order by tokenId), with `owner` = current owner:

1. **Owner is still legal sovereign, region is controlled by someone else** (`owner === sovereign && controller && controller !== owner`): **occupied**. The building stays owned by `owner`, does not operate, and gets `occupiedBy = controller`. If the occupier changed since the last tick (new `occupiedBy`), the building is exposed to **capture destruction** once (roll below); if destroyed, remove the token. While occupied, subsequent ticks keep it idle and do not re-roll.
2. **Sovereignty has left the owner** (`sovereign && owner !== sovereign`): **captured with the region**. Roll capture destruction once; if destroyed → remove token; otherwise set `owner = sovereign` (explicit owner stays true). If `controller !== sovereign` the building is also occupied (set `occupiedBy = controller`, no second roll); else it is free to operate for its new owner and `occupiedBy` is cleared. (A legally transferred region whose controller is still the old owner accordingly passes title to the new sovereign and stays occupied by the old owner until they give up control.)
3. **Owner controls the region** (`controller === owner && owner === sovereign`): operates normally; clear `occupiedBy` (liberation/annexation).
4. Empty controller: treat as not operable (occupied/abandoned; keep owner; no roll unless controller changes).

- **Capture destruction roll**: deterministic, no ambient randomness: `roll = hash(tokenId | tickDate | controller)` in `[0,1)`; destroyed when `roll < definition.modern.captureDestructionChance` (default 0.25). Export the helper for tests. Roll only on a new occupation/controller change or a sovereignty capture; never each tick. Tests set the chance to 1 (always destroyed) or 0 (never) and also verify the hash is deterministic and independent of iteration order.
- **State**: add `occupiedBy` to token state (normalized/preserved, omitted when empty). After resolution occupied tokens have empty flows (`capacityUsed=0`, no inputs/outputs/labor). Capture/destruction records are gathered for events (§3.4).
- **Operation**: occupied buildings are excluded from all production/inputs/outputs/labor planning, office housing/GDP, power, welfare and the factory pool (`factory.capacityIC` live sum excludes them). In the implementation, ownership/occupation resolution runs before planning, so a building captured to a sovereign who already controls the region operates for its new owner in the same tick; only occupied buildings are idle. Sources follow the controller as above.
- **Construction under occupation**:
  - `orderExpansion`, `orderRetool`, `orderDemolition` validation rejects occupied targets (`tokenState.occupiedBy`) with a clear receipt reason (and `target` ownership rules unchanged). UI excludes occupied sites from selectable sites.
  - Existing expand/retool projects whose target is occupied request no factory IC and make no progress (they stay queued until liberation or until capture makes the target foreign — then the existing `construction_lost` path applies). Build projects whose region is controlled by someone other than the project polity make no progress; if the region's sovereignty has left the polity, the project is lost (`construction_lost`).
- **UI projection**: token rows carry `occupied: boolean`, `occupiedBy: string`, and `status: "occupied"` when occupied (other statuses as today). Projected constructions carry `occupied: boolean` (target occupied or region uncontrolled by the project polity). `modern.factory.capacityIC` (live tokens) excludes occupied factories; `spareIC` is capacity − production − construction.

### 3.3 Player demolition

- New ledger command **`orderDemolition`** `{ polity, tokenId }` (pending order; Construction domain). Validation: known polity; target token exists; `target.owner === polity`; not occupied; not under legacy construction; not already targeted by an existing/batch expand/retool project; no duplicate demolition for the same token in the batch. Receipt `{ type: "orderDemolition", polity, tokenId }`, optional deterministic `id` (`demolish-<tokenId>-<n>` for receipts only).
- Applied at the start of the next tick (with pending orders): remove the token from `state.tokens`; no refund of money/materials/capacity; cancel nothing else (target projects are rejected). Capacity/pool/office/welfare effects follow next tick. Any inherited construction on it is rejected by validation.
- Emit event `site_demolished`: title **"Site demolished"**, description `${polity}: ${label} demolished in ${region}.`
- Pending order descriptions: Construction drawer shows "Demolish <site> (removed next tick, no refund)" and Withdraw; `isConstructionOrderType` includes `orderDemolition`.

### 3.4 Events

- New economy events, emitted after existing bottleneck + completion events, in deterministic order (captured sites, destroyed sites, demolished sites in tokenId/command order), under `LIMITS.eventsPerTick`, entirely skipped in advisory/shadow modes:
  - `site_captured` — title "Site captured"; description `${newOwner}: ${label} captured in ${region} from ${oldOwner}.`
  - `site_destroyed` — title "Site destroyed"; description `${owner}: ${label} destroyed in ${region}.`
  - `site_demolished` — title "Site demolished"; description `${polity}: ${label} demolished in ${region}.`
- Add `eventTitle` entries and timeline mapping support (code/tags preserved as for construction events). `construction_lost` already exists.

### 3.5 Combat destruction hooks (runtime)

- New pure helper module `src/runtime/economySiteSync.js` (name may vary; export from it):
  - `removeEconomySiteForMarker(world, marker)`: if `world.economy` exists and `marker.economySite.tokenId` names an existing token, remove that token (and any modern construction projects targeting it? — keep behaviour consistent with lost targets; at minimum the token is gone).
  - `syncEconomySiteMarkers(world)`: when `world.economy` exists, for each marker with an `economySite` binding: if its token is missing → set `marker.status = "destroyed"`; else set `marker.ownerCode = token.owner` (capture/demolition/destruction reflected on the map and for airstrike targeting). Do not alter non-economy markers or non-bound markers. When no economy state exists, no-op.
- **Air strikes** (`withAirStrikes` in `src/Game/AI/frontApply.js`): after applying `strike.status === "destroyed"` to markers, destroy the bound economy site for each newly destroyed economy-site marker; then sync markers. (A `damaged` marker does not remove the token; a later destroying strike does.) Ensure the existing airstrike tests still pass and add one with an economy-bound marker.
- **Narrative marker destruction** (`applyEventImpactsToWorld` in `src/runtime/gameState.js`): when `markerOps` removes a marker or sets its status to `destroyed`, destroy the bound economy site; sync economy markers after markerOps. Events that merely rename/update other fields do not touch the economy token.
- **After economy ticks**: wherever the runtime commits an economy ledger update (economyTurn/gameplay paths), call `syncEconomySiteMarkers` on the committed world so captured/occupied/destroyed/demolished sites update marker ownerCode/status. The scenario verification and engine tests that use `advanceWorldLedger` directly do not require markers.
- Note: air strikes/capture effects may surface in the runtime on the turn they apply; the economy ledger's next tick reflects them (ownership/occupation and token state are already updated in world by sync/hooks).

## 4. Player UI (Construction, Ledger, Industry, notice)

- **Construction drawer** (`construction.jsx`, `constructionModel.js`):
  - Existing "Expand or retool an existing site" section becomes **"Manage an existing site"** (or keeps heading + adds a third action) with what-to-do options **Expand / Retool / Demolish**.
  - Demolish action: shows site info, warning "Demolition removes the site on the next tick. No refund.", no cost/ETA/capacity controls; submit label **Queue demolition**; queues `orderDemolition { polity, tokenId }`.
  - Site picker excludes occupied sites (and shows a note/count when owned sites are occupied: "N owned sites are under enemy occupation and cannot be worked."). Occupied sites are also not eligible for expand/retool/demolish.
  - Offshore rig build: when the selected site type has `coastalOnly`, filter the owned region picker to coastal regions (catalog `typeId === "coastal"` or label containing "coast"), explain the restriction ("Offshore oil rigs need a coastal region."), and disable submit if none; onshore rig and other types unchanged. Retooling to a `coastalOnly` type requires a coastal target region (existing site's region).
  - Project cards show an "Under occupation — work paused" note when the target/site is occupied. Demolition pending orders appear in the queued list with Withdraw (original index preserved). Construction-only filter includes `orderDemolition`.
  - Existing-sites list/type picker: now 8 buildable types (office, welfare, factory, power, metal_mine, rare_mine, onshore_rig, offshore_rig); labels/roles/costs as §2.
- **Ledger** (`ledger.jsx`): Sites cards show `Occupied` status with the occupier and "idle", and owner changes after capture; destroyed/demolished sites disappear; keep existing construction/site cards. Ensure `ledgerModern.test.js` / architecture tests updated.
- **Industry drawer**: no new controls needed; factory pool total already reflects live capacity, so occupied factories reduce available IC and lines scale. Optionally a short note when owned factory tokens are occupied (nice-to-have).
- **Notice + catalog**: new minor notice **`2026-12-war-economy`** (e.g. title "Rigs, raids and real geography") covering: Australia/NZ/Kaguland map; onshore/offshore oil rigs feeding the Oil/Gas stockpile; demolish sites (no refund); occupied buildings stop; captured with the region; destroyed by capture/combat. 3–6 lines, plain player words, no internal names. All new strings added to `public/lang/catalog-en.json` (sorted, no collisions with institution screens, no pruning). Update main wiring tests only if needed. Screenshots of `?updateNotice=2026-12-war-economy` desktop + phone.
- Update `analysis/README.md`, `analysis/modern-industry.md` / `playable-modern-followups.md` pointer, scenario README; new evidence in `analysis/war-economy-ui/` (do not overwrite `analysis/playable-modern-ui/`).

## 5. Tests / verification expectations

- **Engine**: new `modernWar.test.js` — occupation stops production/inputs/output/power/factory capacity (office GDP/housing drop); capture transfers ownership after sovereignty change (and per rule 2 with third-party controller stays occupied); liberation restores; capture destruction roll deterministic with chance 0/1 and new-occupier roll; demolition validation/apply/receipts/events/no refund; occupied target rejects expand/retool/demolition; construction pauses/lost; events caps/advisory/shadow; round-trip of `occupiedBy`; `withMapOwners`/sovereigns. Update existing modern tests to the new capture semantics (explicit-source tests unchanged; explicit buildings now captured on legal transfer, occupied when a sovereignty override is present).
- **Rigs**: preset tests for new types/costs/output/coastalOnly/captureDestructionChance/fuel label; command validation for coastalOnly in orderConstruction and retool; projection buildable rows; `coastalOnly` UI filter tests.
- **Runtime**: economySiteSync unit tests; withAirStrikes/applyEventImpacts marker destruction tests; existing suites pass.
- **UI**: construction/industry/ledger/update-notice/catalog/no-gradients/architecture tests; all green.
- **Full suite**, lint changed files, `npm run build`; scenario verification 32+ checks pass on final build; real-UI evidence (desktop + phone) in `analysis/war-economy-ui/` showing: Australia/NZ/Kaguland map; onshore/offshore rig build + Oil/Gas stockpile increase; production lines/tax; demolish an owned site (no refund, event); occupied building idle/captured/destroyed (isolated seeded control change); Events panel; phone layouts. Airstrike/marker combat destruction covered by runtime tests (and optionally seeded UI evidence).
- Commit, tag **`v2.5.6-open-megalomania.6`**, push branch + tag from `feat/war-economy`.

## 6. File ownership (avoid overlap)

- **engine-rigs**: `src/engine/economy/modernPreset.js`, `modernDefinition.js`, `definitions.js`, `modernPreset.test.js`, `modernDefinition.test.js` (+ docs snippets if needed). No summary/commands/tick/state.
- **engine-war**: `src/engine/map/mapFacts.js` (+ `mapFacts.test.js`), `src/engine/economy/{modernTick.js,commands.js,modernState.js,state.js,summary.js,modernWar.test.js}` and updates to modern tests (not modernPreset/definition tests). Implements §3 fully + coastalOnly enforcement in commands/tick/summary buildable + events/state/projection fields; reads `type.coastalOnly`, `definition.modern.captureDestructionChance`.
- **runtime-sync**: `src/runtime/economySiteSync.js` (+ test), `src/Game/AI/frontApply.js`, `src/runtime/gameState.js` markerOps block (and whichever economy commit call sites are needed), airstrike/economy integration tests. Do not edit economy engine or UI.
- **ui-war**: `src/Game/GameUI/{construction.jsx,constructionModel.js,industry.jsx,industryModel.js,ledger.jsx,updates/notes.js,*.test.js as needed}`, `public/lang/catalog-en.json`, main wiring tests if needed. Do not edit engine/runtime/scenario.
- **scenario-au-nz**: `analysis/emutopia-scenario-build.mjs`, `scenarios/emutopia-kiwiland/**`. Uses new rig types/coastalOnly; rebuilds map, economy data, markers, cities, units, README, verification, ui screenshots. Do not edit engine/UI/runtime.
- **root**: spec, integration fixes, new evidence script/run, docs, validation, commit/tag/push.

## 7. Implementation status and evidence (2026-12-30)

**Implemented and verified** on branch `feat/war-economy` (stacked on `feat/playable-modern`), shipped as tag **`v2.5.6-open-megalomania.6`**.

### 7.1 What landed

- **Real geography scenario** (`scenarios/emutopia-kiwiland/`, `analysis/emutopia-scenario-build.mjs`): 15 regions built from stock `AUS`, `NZL` and `NCL` polygons via `polygon-clipping` — **Emutopia = Australia** (WA, NT, SA, QLD, NSW+ACT+Jervis Bay, VIC, TAS), **Kiwiland = New Zealand** (5 groupings), **Kaguland = New Caledonia** (Nord, Sud, Kagu Isles). All coastal, 13 within-country land-adjacency pairs, no cross-country land borders, fingerprint **`mf1-1th1rpa0rw9la7`**, bundle **497,593 bytes**. **58 economy sites** (32/18/8), **5 rigs** (3 onshore: WA, SA, Taranaki; 2 offshore: QLD Cassowary Shelf Gas cap 1 and KAG-I Reefwatch Offshore Rig cap 0.5), **72 markers** (58 sites + 14 landmarks, 7 ports), **17 cities** at real locations (Hamilton and Tauranga both included), **8 units**. Every region has offices and welfare; all capacities match §1.
- **Oil rigs + Oil / Gas stockpile**: preset `oilfield` replaced by **`onshore_rig`** ("Onshore Oil Rig", 400 IC-days, 5,000 Oil/Gas per capacity, reserve 250k/cap) and **`offshore_rig`** ("Offshore Oil Rig", 700 IC-days, 9,000 Oil/Gas per capacity, reserve 500k/cap, `coastalOnly: true`, 200 workers/cap, 40 MWh/cap). Resource `fuel` is labelled **"Oil / Gas"** and remains a storable stockpile (100k / 30k / 3k starting stock) consumed by power plants. `definition.modern.captureDestructionChance` (default 0.25) added.
- **Engine war rules** (`mapFacts.js`, `modernTick.js`, `commands.js`, `state.js`, `modernState.js`, `summary.js`): `sovereigns` in MapFacts; sources follow the controller; buildings stop operating while occupied (`occupiedBy`), are captured with the region when sovereignty leaves the owner, are exposed to a deterministic capture-destruction roll on a new occupier or capture, and are liberated when control returns. `orderDemolition` removes owned, unoccupied, untargeted sites next tick with no refund. Occupied targets reject expand/retool/demolish; occupied/foreign construction pauses or is lost. Events `site_captured`, `site_destroyed`, `site_demolished` join the economy timeline (capped, skipped in advisory/shadow). Durable token deletion: a persisted `tokens` record is authoritative, so demolished/destroyed definition-instance sites stay gone across normalize/forecast/commit/reload.
- **Runtime combat hooks** (`src/runtime/economySiteSync.js`, `frontApply.js`, `gameState.js`, `economyTurn.js`, `gameplay.js`): an air strike that destroys a structure marker removes the bound economy site (a `damaged` marker keeps it until a destroying strike); narrative `markerOps` removing a marker or setting status `destroyed` does the same; ledger commits sync marker owner/status and reconcile tokens destroyed earlier in the same turn.
- **Player UI** (`construction.jsx`, `constructionModel.js`, `ledger.jsx`, `industry.jsx`, `industryModel.js`): **Manage an existing site** now offers **Expand / Retool / Demolish**; demolition shows the no-refund warning and queues `orderDemolition`; occupied sites are excluded with a count note; project cards show "Under occupation — work paused"; offshore rig builds filter regions to coastal ones with a hint and blocked message; Ledger sites show **Occupied** + "Occupied by X — idle" and owner changes; Industry's factory pool reflects occupied factories and shows an occupation note. New minor notice **`2026-12-war-economy`** — **"Rigs, raids and real geography"**; catalog **15,707** entries (+34, sorted, no prunes/collisions).
- **Integration fixes**: `spareIC` / `constructionAllocatedIC` now exclude occupied paused projects (the engine requests no IC for them); token deletion made durable in state normalisation; capture-to-sovereign-who-controls operates in the same tick (resolution runs before planning); first-tick constants updated for the offshore rig's extra 50 workers and 0.5-capacity electricity draw (§1).

### 7.2 Real-UI playthrough (Emutopia, fresh game 2016-01-01)

Script: [`war-economy-ui-shot.mjs`](war-economy-ui-shot.mjs); report: [`war-economy-ui/war-economy-ui-report.json`](war-economy-ui/war-economy-ui-report.json); 26 desktop/phone screenshots in [`war-economy-ui/`](war-economy-ui/). Isolated server on port 3022 only; no AI provider; 7 engine-only 1-month skips; **0 AI requests, 0 console errors**.

| Tick / date | Action | Result |
|---|---|---|
| Turn 0 | Construction → **Offshore Oil Rig** in Victoria, "Bass Strait Offshore Rig", cap 1, 10 IC/day; **Onshore Oil Rig** in WA, "Pilbara Onshore Rig", cap 1, 10 IC/day | Form showed 700 IC-days, 12,000 t metals, 220 t rare, 2,000 t parts, reserve 500,000, coastal hint and ~4 ticks / 500 workers; orders queued; map evidence of real Australia / NZ / New Caledonia |
| 1 — 2016-01-31 | Engine-only skip | Rigs at 150 IC-days each; **Oil / Gas stock 118,780 t** (output 19,000, burn 220); no events |
| 2 — 2016-03-01 | Skip | Rigs at 324; Oil / Gas **137,560** |
| 3 — 2016-03-31 | Skip | **Construction complete — Emutopia: Pilbara Onshore Rig complete in EMU-WA.** Oil / Gas **156,340**; offshore at 522/700 |
| 4 — 2016-04-30 | Skip | **Construction complete — Emutopia: Bass Strait Offshore Rig complete in EMU-VIC.** Oil / Gas **180,120**; output rises to **24,000/tick**; Ledger Stocks shows **Oil / Gas** |
| Turn 4 | Construction → Manage existing site → **Tasmanian Welfare** → **Demolish** | Warning: "Demolition removes the site on the next tick. No refund." Order queued; phone layout checked |
| 5 — 2016-05-30 | Skip | Event **"Site demolished — Emutopia: Tasmanian Welfare demolished in EMU-TAS."** Token gone (no refund); Oil / Gas **212,900**; output 33,000 |
| Before tick 6 | Isolated evidence seed: Queensland controller → **Kiwiland**, legal sovereign stays **Emutopia** (occupation) | Reloaded the real game; map shows Queensland held by Kiwiland |
| 6 — 2016-06-29 | Skip | Capture roll destroys **Cassowary Office District** and **Cassowary Power** (2 × Site destroyed). **Cassowary Welfare** and **Cassowary Shipyard & Works** become **Occupied by Kiwiland — idle** (0/24, 0/10 used). QLD metal mine + Cassowary Shelf Gas (Offshore Oil Rig) switch to Kiwiland. Construction: "2 owned sites are under enemy occupation and cannot be worked." Industry pool drops to **12 IC/day** with "1 owned factory site is under enemy occupation and adds nothing to the factory pool." Oil / Gas 236,720 |
| Before tick 7 | Isolated evidence seed: remove the sovereignty override (legal transfer of Queensland to its controller Kiwiland) | Reloaded the real game |
| 7 — 2016-07-29 | Skip | **"Site captured — Kiwiland: Cassowary Welfare captured in EMU-QLD from Emutopia."** and **"Site destroyed — Emutopia: Cassowary Shipyard & Works destroyed in EMU-QLD."** Emutopia's Ledger no longer lists QLD sites; Kiwiland's Ledger shows Cassowary Welfare (Owner Kiwiland, Active 24/24), Coral Vale Iron Mine (5,000 t metals) and Cassowary Shelf Gas (9,000 t Oil / Gas). Oil / Gas **260,540** |

The capture rolls were deterministic from the engine's `tokenId|tickDate|controller` hash at the 0.25 default. Phone (390×844) layout had no horizontal overflow on the offshore form (panel 390 px, scrollWidth 390); phone screenshots also cover demolition and the notice.

### 7.3 Verification

- **Full suite**: **9,212 tests, 9,208 pass, 0 fail** (2 skipped, 2 todo) — `npm test`.
- **Engine + MapFacts**: **157 tests, 157 pass** (`modernWar.test.js` 19 new tests; rigs/definition/mapFacts tests updated).
- **UI trio**: Construction **34**, Industry **29**, Ledger modern **21** — all pass; notice/catalog/no-gradient/architecture/language-pack tests green; ESLint clean on all changed source/test files.
- **Build**: `npm run build` succeeds (46.5 s).
- **Scenario**: **38 / 38 checks pass** (`scenarios/emutopia-kiwiland/verification.json`, 35 offline + 3 headless UI) on the final build; zero console errors. First tick: Emutopia GDP **$174,541,359,291.67**, tax **$48,871,580,601.67**, payroll **$205,375,729.17**, treasury **$108,666,204,872.50**, cost-centre workers **59,350**, power **11,000 / 9,470 / 1,530 MWh**, Oil / Gas **118,780**; Kiwiland Oil / Gas **34,940**, power 3,000 / 1,920 / 1,080; Kaguland Oil / Gas **7,480**, power **1,000 / 130 / 870**; zero bottlenecks/events.
- **Isolated-data hygiene**: only `analysis/emutopia-data` and port 3022 were used; the live save/port 3000 were never touched; the server was stopped before commit.

### 7.4 Known limits / not done

- **Oil / Gas is one combined stockpile** (`fuel` id, label "Oil / Gas"); separate oil and gas resources are not modelled. Onshore and offshore rigs both add to it; power plants burn it.
- **War rules apply to modern economies only**; the legacy non-modern token tick is unchanged.
- **Player demolition** is a queued order applied next tick, no refund, and is rejected for occupied or already-targeted sites.
- **Occupation/capture UI evidence** uses seeded control changes in the isolated save because no AI provider or front war is configured; the capture/combat hooks (air strikes, markerOps removal/destruction) are covered by runtime tests, not by a war-room UI screenshot. A `damaged` airstrike marker keeps the site running until a destroying strike removes it; only destroyed markers remove the token.
- **Where a building goes**: a captured-to-controller building can operate in the same tick it is captured; an occupied building is idle and keeps its legal owner. Sources (mines, rigs) switch to the region's controller immediately on occupation.
- **Map**: real Australia/NZ/New Caledonia geometry on the unlabelled ocean-relief basemap (coastlines now align with the real landmasses); tiny outlying islands (Ashmore/Cartier, Coral Sea Islands, Chatham, Southern Islands, Northern Islands) are dropped; Darwin and Port Kagu city centres were nudged a few km inland; 17 cities include both Hamilton and Tauranga. Kaguland is housing-capped at 100,000 (no growth, 62.5% welfare).
- The update notice is a **minor card** (`2026-12-war-economy`), not a themed major banner. No demolition of occupied sites, no building repair/damage model, no separate oil/gas stockpiles yet.

> **Follow-up (same day, `v2.5.6-open-megalomania.7`):** [map-site-actions.md](map-site-actions.md) makes sites workable straight from the map — Expand / Retool / Demolish on a site's card, Construction on an owned region's card, and a searchable, region-grouped existing-site picker — with real-UI evidence in [map-site-actions-ui/](map-site-actions-ui/).
