# Stage 1 + Stage 2 implementation contracts (build now)

Working repo: `C:\Python\Open Megalomania\open-megalomania`. Spec: `analysis/contact-and-site-capture-spec.md` (Revision 5).
Scope: **Stage 1 land combat core + Stage 2 supply/upkeep/manpower/readiness wired end-to-end**, with their UIs.
**Not in this build:** site capture / control rights / region control / allied logistics access (Stage 3), shared fog (Stage 6), naval combat (Stage 7), unified theater command / rotations / individual commanders / model advisors (Stage 5), explicit Support order UI (auto-support only), forecast-before-story for AI-driven skips (engine resolves once at apply; engine-only skip works with no economy definition).
User decision: “no rotations of generals etc right now.”

Do not touch the live server on port **3022** or `analysis/emutopia-data`. Never run `analysis/emutopia-scenario-build.mjs` full verify unless its port/data are first isolated (scenario-data task does that).

## Ownership / write scopes (one writer per file)

| Owner | Files |
|---|---|
| lead | `src/runtime/gameState.js`, `src/runtime/unitMapOrders.js`, `src/runtime/unitMapOrders.test.js`, `src/runtime/operationalTurn.js`, `src/runtime/operationalTurn.test.js`, `src/Game/AI/gameplay.js`, `src/Game/AI/economyTurn.js`, `src/Game/AI/operationalPrompt.js`, `src/Game/AI/frontsGate.js`, `src/Game/AI/frontApply.js` / prompt wiring, `src/Game/GameUI/time.jsx`, `src/Game/AI/warParts.test.js`, `public/lang/catalog-en.json`, update-notice test index fixes if any |
| combat-rules | `src/runtime/unitCombat.js`, `src/runtime/unitEngagements.js`, `src/runtime/unitCombat.test.js`, `src/runtime/unitEngagements.test.js` |
| supply-rules | `src/runtime/supply.js`, `src/runtime/supply.test.js` |
| scenario-data | `analysis/emutopia-scenario-build.mjs`, `analysis/test-range-scenario-build.mjs`, `scenarios/emutopia-kiwiland/**`, `scenarios/tiny-planet-test-range/**` (except READMEs unless needed for verify counts) |
| ui-orders | `src/Game/Map/unitsController.js`, `src/Game/Map/unitsController.test.js`, `src/Game/Selection/Units.jsx`, `src/Game/Map/Nations.jsx`, `src/Game/GameUI/forces.jsx`, `src/Game/Selection/*unit*test*` / new `unitsOrdersUi.test.js` |
| ui-supply | `src/Game/GameUI/supply.jsx`, `src/Game/Map/OperationalLayers.jsx`, `src/Game/Map/operationalMapFeatures.js` (+ test), `src/Game/Map/MapScene.jsx`, `src/Game/GameUI/main.jsx`, `src/Game/GameUI/supplyUi.test.js` |
| notice-docs | `src/Game/GameUI/updates/notes.js`, `src/Game/GameUI/updates/themes/**`, `src/Game/GameUI/updates/themes/index.js`, `docs/` and `README.md` / scenario READMEs (feature docs only; coordinate), new `analysis/stage12-update.md` if useful |

Do NOT edit `public/lang/catalog-en.json`, `src/Game/GameUI/updates/notes.js` (except notice-docs), `gameplay.js`, `gameState.js`, `unitMapOrders.js` outside your scope. Collect new UI strings naturally; lead adds catalog entries.

## Shared vocabulary

- Polity owners are full names (`Emutopia`, `Kiwiland`, `Kaguland`, `Cassowary Rebels`, `Redland`, `Blueland`). Compare case-insensitively.
- Game dates are `YYYY-MM-DD`; elapsed time is fractional days (`elapsedDays`: 6h = 0.25, 12h = 0.5, 1d = 1, 30d = 30).
- `src/runtime/unitEchelons.js`: `echelonWeight` (battalion 1, brigade 3, division 9), `maneuverClassOf`, `zocRadiusKm` (infantry/irregular 40, armour/mechanized 60, else 0), `canCaptureSite`, `normalizeEchelon`, `normalizeManeuverClass`.
- `src/runtime/unitMotion.js`: `kmPerDay(type, date, opts)`, `maxTravelKm`, `stepToward(from, to, maxKm, measure)`, `kmOnMap(lat, lng, lat2, lng2, measure)`, `wrapLng`, `clampLat`, `daysBetweenDates`, `hashSeed`.
- `server/mapDistance.js`: `worldMeasureOf(world)`, `mapKm(measure, lngA, latA, lngB, latB)`, `mapStep(measure, from, to, km)`, `mapOffset(measure, lng, lat, bearingDeg, km)`, `mapRing(measure, lng, lat, km, points)`, `kmPerDegreeAt(measure, lng, lat)`. Always measure with the world's map measure (Tiny Planet is freeform **10 km per degree**, 600×300 km).
- Pure modules must run in bare Node (`node --test`) and must not import React, server state, or `gameState.js`. `unitEchelons.js`, `unitMotion.js`, `gameDates.js`, `server/mapDistance.js` are safe pure imports.
- No gradients, no purple. Mobile layouts must work. New player-facing strings go in the catalog (lead does it).

## Scenario data schema (scenario-data writes; lead normalizes)

```js
world.keySettlements = {
  "EMU-WA": [{ id:"key-perth", name:"Perth", regionId:"EMU-WA", kind:"city", city:"Perth",
               lng:115.86, lat:-31.95, population:2100000, administrative:true, ownerCode:"Emutopia" }],
  // ... one array per region that has key settlements
};
world.supplyRules = {
  version: 1,
  startingStockMultiplier: 3,             // default
  flatCityYield: null,                    // null = formula 25 + pop/50,000; Tiny Planet = 120
  startingStockOverrides: {},             // Tiny Planet: { Redland: 720, Blueland: 720 }
  startingManpowerOverrides: {},          // Tiny Planet: { Redland: 8500, Blueland: 7500 }
};
```

**Emutopia (all 19 cities, exact city names/populations from `CITY_DEFS`):**
- Emutopia: Perth (EMU-WA, admin), Darwin (EMU-NT, admin), Adelaide (EMU-SA, admin), Brisbane (EMU-QLD, admin), Sydney + Canberra (EMU-NSW; Canberra admin), Melbourne (EMU-VIC), Hobart (EMU-TAS).
- Kiwiland: Auckland (KIW-NA, admin), Hamilton (KIW-WB, admin) + Tauranga (KIW-WB), Wellington (KIW-LN, admin), Christchurch (KIW-CS, admin), Dunedin (KIW-SL).
- Kaguland: Driftwood Landing (KAG-N, admin), Reefwatch (KAG-S, admin), Port Kagu (KAG-I, admin).
- Cassowary Rebels: Cairns (CSW-NE, admin) + Townsville (CSW-NE).
- IDs `key-<cityId>`; `ownerCode` = region's owner (`REGION_DEFS`). `population` = city population.
- `world.supplyRules = { version: 1, startingStockMultiplier: 3 }`.
- Expected runtime numbers: yields Emutopia **752** (cities 542 + facilities 210), Kiwiland **304** (209+95), Kaguland **125** (80+45), Cassowary Rebels **87** (57+30); manpower 171,000 / 29,400 / 2,600 / 3,650; starting stock 3× yield (Emutopia 2256, Kiwiland 912, Kaguland 375, Cassowary 261); upkeep Emutopia 88, Kiwiland 55 (incl. air wing 10), Kaguland 15, Cassowary 8.
- Facility bonuses use controlled `economyDefinition.tokens.instances` types: factory +20, power +10, onshore_rig +15, offshore_rig +15, metal_mine +5, rare_mine +5 (count each instance, not capacity). offices/welfare 0.

**Tiny Planet (all 4 cities as keys, one per region):** Redport (RED-W, admin, 540000), Redford (RED-E, 310000), Bluehaven (BLU-W, admin, 470000), Bluestone (BLU-E, 280000); ownerCode Redland/Blueland. `world.supplyRules = { version: 1, flatCityYield: 120, startingStockOverrides: { Redland: 720, Blueland: 720 }, startingManpowerOverrides: { Redland: 8500, Blueland: 7500 } }`. Expected runtime: yield 240, upkeep 240, stock 720, manpower 8,500 / 7,500.

Add real verification checks in the build scripts for keys/rules and expected yields/upkeep/manpower (compute via `src/runtime/supply.js` or independently). Rebuild both bundles (`--build-only` first). For Tiny Planet run `--verify-only` on its own isolated port 3031/data. For Emutopia, **first change its verify server to isolated port 3030 / `analysis/emutopia-verify-data`**, then verify (or validate the built bundle against an isolated temp server yourself). Never touch 3022.

## supply.js (supply-rules)

Pure, side-effect-free. Canonical defaults (R5):

```js
export const SUPPLY_NUMBERS = {
  baseUpkeepPerBattalion: 10,
  classUpkeep: { infantry: 1.0, irregular: 0.8, armour: 1.6, mechanized: 1.5, artillery: 1.2, garrison: 0.5 },
  airWingUpkeepPerDay: 10,
  cityYieldBase: 25,
  cityYieldPopulationDivisor: 50000,
  flatCityYield: null,
  facilityYields: { factory: 20, power: 10, onshore_rig: 15, offshore_rig: 15, metal_mine: 5, rare_mine: 5 },
  startingStockMultiplier: 3,
  readinessStart: 100,
  readinessRecoveryPerDay: 10,
  readinessShortfallPerDay: 40,
  combatIneffectiveAtOrBelow: 60,
  zeroReadinessAttritionPerDay: 1,
  manpowerPopulationDivisor: 100,
  raisingCostPerBattalion: 1000,
};
```

Exports required:

- `normalizeSupplyRules(raw)` → merged rules object; accepts `flatCityYield`, `startingStockMultiplier`, `startingStockOverrides`, `startingManpowerOverrides`, optional facility overrides, aliases `perCityYield`/`startingStock`/`startingManpower`.
- `supplyActive(world)` → true iff `world.keySettlements` has at least one entry or `world.supplyRules` is an object. Old saves without both are left untouched (no starvation).
- `normalizeKeySettlements(raw)` → `{ [regionId]: [entry...] }`; entries as above with defaults (`kind:"city"`, `administrative:false`, `population:0`, `ownerCode:""`, `controller: entry.controller || ""`); also accepts an array.
- `keySettlementList(world)` → flat normalized array with `controller` resolved: `entry.controller || regionOwnershipOverrides[entry.regionId] || entry.ownerCode || ""`. `keySettlementById(world, id)`.
- `regionControlMap(world)` → `{ [regionId]: { controller, contested } }`: all keys same controller ⇒ controlled by it; mixed keys ⇒ contested; no keys ⇒ nominal `regionOwnershipOverrides` owner, not contested. Stage 2 never changes control (no capture).
- `controlledSources(world, polity)` → `{ cities: [{id,name,regionId,population,yield}], facilities: [{tokenId,type,regionId,yield}], cityYield, facilityYield, dailyYield, manpowerContribution }`. Facility yield only from controlled (non-contested) regions; token instances from `world.economyDefinition.tokens.instances`.
- `unitUpkeepPerDay(unit)` → naval 0 (out of scope), air `10`, else `10 × echelonWeight × classUpkeep × strength/100` (round to 2 decimals); `totalUpkeepPerDay(world, polity)`.
- `readinessOf(unit)` (default 100, clamped 0–100); `isCombatIneffective(unit)` → readiness ≤ 60; `readinessPowerFactor(units)` → `0.5 + 0.5 × avg(readiness)/100` (100→1, 60→0.8, 0→0.5).
- `ensureSupplyState(world)` → new world with normalized `world.supply[polity] = { stock, cap, dailyYield, dailyUpkeep, manpowerPool, manpowerBase, shortfall, shortfallDays, lastTickDate, lastTickRound }`; initial stock = `startingStockOverrides[polity] ?? round(dailyYield × startingStockMultiplier)`, cap = `max(round(dailyYield × startingStockMultiplier), startingStockOverrides[polity] ?? 0)`; initial manpowerPool = `startingManpowerOverrides[polity] ?? contribution`, manpowerBase = contribution. Polkities = all owners found in units, key settlements, regionOwnershipOverrides, ownerCodes. No-op if `!supplyActive(world)` (return world as-is, no `supply`).
- `advanceSupply(world, { elapsedDays = 0, fromDate = "", toDate = "", round = 0, date = "" } = {})` → `{ world, events, reports }`.
  - Tick per skip proportionally to `elapsedDays` (so 4×6h ≈ 1 day). Start from `ensureSupplyState(world)`.
  - For each polity: `available = stock + dailyYield*dt`; `required = dailyUpkeep*dt`; if available ≥ required: stock = min(cap, available - required), shortfall = 0; else stock = 0, shortfall = max(0, (required - available) / max(required, 1e-9)) (ratio 0..1). Store `shortfall` (ratio of the tick).
  - Every unit readiness: if shortfall > 0 → `readiness -= 40 × shortfall × dt`; else if not in contact (`status` not `engaged`/`withdrawing`/`routed`, no `committedTo`) → `readiness += 10 × dt`; clamp 0..100. Cap readiness damage by dt; never below 0.
  - Readiness 0: attrition `strength = max(0, strength - 1 × dt)` (1 percentage point/day; if reaches 0 mark `defeated`? leave strength floor 0 and status defeated when 0).
  - Manpower delta: `contribution = current controlled sources`; `pool = max(0, (state.manpowerPool ?? 0) + (contribution - (state.manpowerBase ?? contribution)))`; `manpowerBase = contribution`. Spending by raise/reinforce therefore sticks.
  - Store unit `readiness` (rounded 2 decimals), `upkeepPerDay` (derived number; also useful), and `supplyState`: `"ineffective"` if combat ineffective, else `"shortfall"` if shortfall>0, else `"supplied"`.
  - Coalesced events: one event per polity on entering shortfall (`Supply shortfall for <polity>`), one when newly combat-ineffective units appear (`<n> formations of <polity> combat ineffective`), one when recovering from shortfall (`Supply restored for <polity>`), one on zero-readiness attrition if it occurs. Events shape: `{ id: "engine-supply-YYYYMMDD-<slug>-<kind>", date, title, description, source: "engine", kind: "engine", tags: ["Economy"], importance: "minor"|"major", notable: false, playerRelated: polity === player, code: "SUPPLY_SHORTFALL"|..., polity, resource: "supply", round }`. Dedupe by event key per date/polity/kind; no per-unit spam. `reports` = structured `{ polity, shortfall, stock, yield, upkeep, ineffectiveUnitIds }` per polity for AI/UI.
- `supplyOverview(world, { polity = "" } = {})` → null when inactive; else `{ active: true, rules, polities: [{ polity, stock, cap, dailyYield, dailyUpkeep, net, shortfall, shortfallRatio, manpowerPool, manpowerBase, cityYield, facilityYield, sources, unitsCount, ineffectiveCount, keySettlements, facilities, units: [{id,name,readiness,upkeepPerDay,combatIneffective,status,strength,echelon,maneuverClass,ownerCode}] }], units, keySettlements }` computed from current world (ensure state virtually if `world.supply` absent; do not mutate).
- Manpower: `formationManpowerCost(unitOrEchelon)` → echelonWeight × 1000. `reinforceManpowerCost(unit, strengthRestored)` → `(strengthRestored/100) × establishment` (ceil). `raiseFormation(world, { owner, cityId, echelon="battalion", maneuverClass="infantry", name="", player="", gameDate="", round=0 })` → `{ ok, world, unit, cost }` or `{ ok:false, error }`; validates supply active, owner matches player (if player given), city is an own-controlled key settlement (`keySettlementById` by id or city name), valid echelon/class in `{infantry, irregular, armour, mechanized, artillery, garrison}` (armour→type armor; irregular→type infantry; mechanized→type armor), enough `manpowerPool`; creates a full-strength (100) unit at the settlement with `readiness: 100`, `source: "player"`, `status: "idle"`, `posture: "holding"`, `regionId`, `echelon`, `maneuverClass`, composition, unique deterministic id `unit-<slug(owner)>-<slug(name)>-r<round>`; deducts manpower. Name default e.g. `<n>th <Class> <Echelon>`. No formation cap.
- `reinforceFormation(world, { unitId, player="", amount=100 })` → `{ ok, world, unit, cost, restored }` or `{ ok:false, error }`; own land unit (not naval; not pending/defeated); restores up to `100 - strength` (or `amount` points); cost = `ceil((restored/100) × establishment)`; insufficient pool rejected with clear reason; deducts pool and raises strength.
- `SUPPLY_MESSAGES` plain-language messages for every refusal: `noSupply`, `unknownUnit`, `notMine`, `noCity`, `notOwnCity`, `badEchelon`, `badClass`, `insufficientManpower`, `alreadyFull`, `invalidUnit`, `pending`, `defeated`, `notLand`, `noOwner`.
- Tests: exact expected numbers for Tiny Planet and Emutopia fixtures (construct from bundle or fixture); 240 vs 240, stock 720, readiness falling under shortfall, +10 recovery resting, no recovery in contact/withdrawing, ≤60 ineffective, 0 attrition, sub-day proportionality, save/reload round-trip (JSON), raise/reinforce cost & rejection, manpower delta/spend persistence, active/inactive old save, event coalescing, determinism (no timestamps or random ids).

## Combat modules (combat-rules)

`unitCombat.js` + `unitEngagements.js`, pure. Use `unitEchelons.js` for weights/ZoC/class, `unitMotion.js` for pace/wrap, `server/mapDistance.js` for world measure. Export constants and helpers as needed, plus at least:

- `COMBAT_CONSTANTS`: `FRONTAGE: 9`, `RESERVE_SHARE: 0.25`, `RESERVE_LOSS_SHARE: 0.25`, `SUPPORT_SHARE: 0.25`, `SUPPORT_CAP: 0.5`, `SUPPORT_RADIUS_KM: 60`, `ATTRITION_K` calibrated (suggest 10 strength points/day at equal power, cap per side/day 35), `PUSHBACK_KM: 20`, `ADVANCE_KM: 5`, `PUSHBACK_THRESHOLD: 1.5` day-equivalents, `PUSHBACK_BREAK_STRENGTH: 0.35`, `PUSHBACK_MIN_INTERVAL_HOURS: 6`, `DISENGAGE_LOSS_MULT: 1.5`, `WITHDRAW_SAFE_KM: 15`, `WITHDRAW_COOLDOWN_HOURS: 12`, `MICROSTEP_MAX_KM: 10`, `MICROSTEP_MAX_DAYS: 0.05`.
- `basePower(unit)`, `readinessFactorOf(units)`, `areHostile(world, ownerA, ownerB)` / `warBetween(world, ownerA, ownerB)` / `areFriendly(world, ownerA, ownerB)` (active wars only; same owner/same side/active alliance/mutual_defense/military_cooperation/military_access ⇒ friendly, allies never fight; ceasefire/ended wars not hostile). Export these for `unitMapOrders.js` too (war-opening UI validation can import).
- `unitEngagementId(...)`, `normalizeEngagements`, `activeEngagements(world)`, `engagementOfUnit(world, unitId)`, `engagementSummary(engagement)` for UI/tests.
- `resolveOperationalLand(world, { elapsedDays = 0, fromDate = "", toDate = "", date = "", round = 0, seed = "" } = {})` → `{ world, events, reports }`.
  - Only land non-garrison formations of owners in active wars / with orders. Naval/air/garrison untouched. Artillery is a stationary defender (can be attacked, defends in contact, never moves/attacks). Land maneuver = infantry/irregular/armour/mechanized.
  - Preserve all world fields; return units with updated `lng/lat/strength/status/posture/committedTo/readiness?` (do NOT change readiness here; supply tick owns it), `withdrawCooldownHours`, `orderId:""`; update/append `world.engagements` (active records; ended records may be dropped or kept capped); update/remove `world.pendingUnitOrders`; clear consumed `world.warOpenings` after turning each into a war-start event.
  - War openings: for each `world.warOpenings` entry, emit an event `"War begins: <A> attacks <B>"` (`source:"engine"`, `kind:"engine"`, tags `["Military"]`, `warId`, `combatants:[A,B]`, date) and remove it from world. Do not create or alter wars here (`unitMapOrders.openWarAtOrderIssue` does that at order issue).
  - Micro-steps: at most 0.05 day and no mover advancing more than 10 km per micro-step; deterministic; no tunnelling; spatial hash for contact queries so a 500-unit/30-day skip stays ≤ ~1 s. No enemies/at-war ⇒ fast path (whole elapsed time, no contact checks).
  - Movement: Move order toward destination; Attack order toward target's current position (recompute each micro-step); target gone/friendly/truce ⇒ clear order, stay; arrival for Move within 60 km ⇒ clear order, status idle. Withdraw: move directly away from enemy power-weighted centroid until outside all opposing ZoCs by 15 km; if it cannot get clear this skip it stays `withdrawing` with the order kept for the next skip; if clear ⇒ status idle, posture "", order cleared, `withdrawCooldownHours: 12`; no power, 1.5× losses while withdrawing. Engaged units pinned (no movement except push-back); routed units do not move/re-engage this skip.
  - Contact: opposing land formations with distance ≤ `max(zoc_a, zoc_b)` (max > 0; artillery's 0 ZoC still lets enemy ZoC reach it). Stop movers at the first contact point (no crossing; if both move, both end on their own side of the boundary). Already in contact at start ⇒ contact immediately. Mover's Move/Attack order clears on contact; `status:"engaged"`, `posture:""`, `committedTo: engagementId`, `orderId:""`. Stationary defender becomes engaged too. Withdrawing units are not pinned but remain members with role `withdrawing`.
  - Clustering: connected components of hostile contact pairs become/merge into one engagement per war; stable deterministic id; record shape:
    ```js
    { id, warId, status:"active", startedAt, lastEventDate, elapsedDays,
      sides: [{ owners:[...], contact:{lng,lat}, momentum:0, engagedPower:0, supportPower:0, effectivePower:0 }],
      members: [{ unitId, owner, side:0|1, role:"engaged"|"frontageReserve"|"support"|"withdrawing", power, loss }],
      contact: { lng, lat }, zoneRadiusKm, escalation: "contact"|"skirmish"|"battle"|"major",
      losses: { [owner]: number }, log: [{ at, text }], lastEvent: "" }
    }
    ```
    Ended members released: `committedTo` removed, status idle (or keep `withdrawing` only if still in contact and withdrawing), posture cleared, order cleared. Ended engagement record may be removed from active list; keep optional `world.engagementHistory` capped (last 20) for tests/UI not required.
  - Roles: per side, sort non-withdrawing members by `basePower` desc then id; first `FRONTAGE=9` echelon weight are `engaged` (a division weight 9 fits); excess `frontageReserve` at `RESERVE_SHARE` power. Support: unengaged friendly maneuver formations within 60 km of contact and outside all opposing ZoC; each adds `0.25 × basePower`, capped at `0.5 × engagedPower`; no losses unless contacted (then they become members). Support members listed with role `support`.
  - Power: per side `effectivePower = (engagedPower + supportPower) × readinessFactor`, readiness factor `0.5 + 0.5 × avg(readiness)/100` over committed members (engaged + reserve + withdrawing + support); holding posture defence bonus small (e.g. ×1.1 for side whose engaged units mostly hold) optional; no difficulty edge needed in pure tests.
  - Attrition: per side per day `ATTRITION_K × (P_enemy / max(P_own, 0.1))`, capped at 35/day; apply `× dt`; distribute across engaged + frontageReserve + withdrawing in proportion to `basePower × roleShare` (reserve 0.25, withdrawing counts as 0.25 × 1.5); strength floor 0; at 0 mark `defeated`, remove from engagement, clear order/committedTo; never delete a full-strength unit in one micro-step. Equal battalions should last several days; 2:1 wins in a few days.
  - Momentum/push-back: losing side accumulates `ratio × dt` where `ratio = (P_enemy-P_own)/(P_enemy+P_own)`; push when momentum ≥ 1.5 or avg engaged strength < 35% with losing ratio, at most once per engagement per 6 h; every engaged unit of losing side moves 20 km directly away from enemy power-weighted centroid (deterministic seed-derived bearing if coincident; clamp lat to ±85, wrap lng); winner engaged units advance up to 5 km total per engagement per skip; pushed units take +3 strength extra loss, become `status:"routed"`, `posture:""`, orders cleared, `committedTo` removed, out of contact for remainder of skip; reset momentum both sides to 0; record push-back. Routed units return to idle at end of skip.
  - Withdraw completion/cooldown; decrement existing `withdrawCooldownHours` by `elapsedDays×24` at the end of the resolver (new completions keep 12).
  - Events (coalesced, deterministic ids e.g. `engine-op-<YYYYMMDD>-<slug(key)>`, `source:"engine"`, `kind:"engine"`, tags `["Military"]`, `warId`, `combatants`, date, importance minor/major, playerRelated false): contact/engagement start, merge, push-back/rout, unit defeated, withdrawal completed, engagement ended, support arrival (one per engagement), war opening. No per-micro-step spam. Cap engagement `log` (~40). `reports` structured per engagement/unit.
  - Idempotence/determinism: same input ⇒ byte-identical output; input not mutated; no Date.now/random; `seed` default deterministic from fromDate+round. 4×6 h vs 1 day: results close within tolerance (strength ±2, positions close). `readiness` defaults 100 when absent; readiness ≤60 units are combat ineffective: cannot initiate/maintain Attack (attacker order cleared to hold) but defend at reduced power; may Move/Withdraw/Hold.
  - Tests: no tunnelling/contact edge stop; equal battalions multi-day; 2:1 and 3:1; brigade vs 3 battalions ≈ division frontage; 9 battalions vs division; frontage reserve; support cap; readiness 60 power drop; push-back once + reset; withdraw losses/cooldown; no friendly fire/allied; peace no contact; attack opens contact/clears order; artillery stationary defender; determinism; 4×6h vs 1 day; 500 units / 30 days performance (≤1s sanity, log actual time); persistence JSON round-trip.

## unitMapOrders.js + gameState.js (lead)

`world.pendingUnitOrders` kinds: `move`, `patrol`, `attack`, `withdraw`. Attack: `targetUnitId`, `targetId`, `targetLabel`; toLng/toLat optional snapshot. Withdraw: no destination. Normalizer keeps new fields and preserves old `attack` without target as `move`. New unit fields: `readiness` (0–100, default 100), `withdrawCooldownHours` (≥0), `upkeepPerDay`, `supplyState`, status `withdrawing`/`routed`, echelon etc. World fields: `engagements`, `keySettlements`, `supplyRules`, `supply`, `warOpenings`.

`applyUnitAttackOrder(world, { unitId, targetUnitId, player, gameDate, round, confirmWar=false })`:
- validates own land maneuver (infantry/irregular/armour/mechanized), not pending/defeated/garrison/artillery/naval/air, not withdrawing, cooldown 0, readiness > 60, target exists, target owner foreign, target not friendly/allied (refuse `friendly`), target not garrison, target is field formation (land non-garrison), war needed → if not confirmed: `{ ok:false, needsWarConfirmation:true, targetOwner, targetName }`; if confirmed: opens war (adds exactly one `world.wars` record, appends `world.warOpenings` entry, returns `warOpened`), sets order `{id:"player-attack-<unitId>", unitId, kind:"attack", targetUnitId, targetId:targetUnitId, targetLabel:target.name, toLng:target.lng, toLat:target.lat, ...}`, clears withdraw/status, sets `status: unit.committedTo ? "engaged" : "idle"` (if already engaged in same engagement, clears withdraw order and sets `posture:"holding"`), replaces existing order for unit. Refusals have plain messages in `UNIT_MAP_ORDER_MESSAGES`.
- `applyUnitWithdrawOrder(world, { unitId, player })`: only own engaged/in-contact land maneuver (status engaged/withdrawing? already withdrawing refused; routed/pending/defeated refused; not in contact refused); replaces order with `{kind:"withdraw", unitId, issuedAt, issuedRound}`; sets `status:"withdrawing"`, posture `"withdrawing"`, keeps `committedTo`. Returns `{ok, world, order, unit}`.
- `applyUnitHoldOrder`: own unit; while engaged clears orders, `posture:"holding"`, stays `status:"engaged"`, keeps `committedTo`; while withdrawing? Hold cancels withdrawal: if committedTo and was withdrawing, revert to engaged/holding; if not committedTo, idle. Existing behavior preserved fronts-on.
- `unitMapMoveBlockReason`: blocks engaged/committed, withdrawing, cooldown (>0), readiness <=60 only for Attack (not Move), artillery/garrison for land maneuvers; existing tests updated for new reasons; keep fronts-on fleet/air moves.
- `openWarAtOrderIssue(world, { aggressor, target, cause, unitId, targetId, date, round })` exported; creates exactly one war if none active between them; title `${aggressor}–${target} War`; `sideA:[aggressor]`, `sideB:[target]`; status active; cause; `world.warOpenings` entry; relation effects minimal (optional relations drop). No duplicate if already at war.
- Messages exported for UI: `UNIT_MAP_ORDER_MESSAGES` keys: existing + `engaged`, `contact`, `withdrawing`, `cooldown`, `combatIneffective`, `notManeuver`, `friendly`, `self`, `notInContact`, `notEngaged`, `targetUnknown`, `targetGarrison`, `routed`, `needsWar`, maybe `badTarget`. UI uses `unitMapAttackBlockReason(unit, player, target?, world?)`, `unitMapWithdrawBlockReason(unit, player)`, `unitCanHold`.

## Engine integration (lead)

- `src/runtime/operationalTurn.js`: `resolveOperationalTurn(world, { elapsedDays, fromDate, toDate, date, round, seed })` → calls combat resolver then supply advance; returns `{ world, events, reports }`. Events ordered war opening/combat then supply; ensure supply does not run before combat (readiness used in combat from start-of-skip fields; supply updates after). If `frontsOn()` false and `supplyActive(world)` false, combat still runs if keys absent? Combat should run in operational mode even on old front-off saves; supply tick no-ops.
- `applySimulationResult`: when `!frontsOn()` (operational mode): after impact merge and before `advanceStandingOrders`, call `resolveOperationalTurn` on impactedWorld with elapsedDays `result.requestedDays ?? daysBetweenDates(baseGame.gameDate, nextGame.gameDate)`; merge events into `freshEvents` (engine entries sorted chronologically with existing? append then sort? timeline may sort; keep events appended; update `nextWorld` via impactedWorld). Skip land maneuver units in `advanceStandingOrders` via `skipUnitIds` so they are not moved twice; non-operational orders (naval/air/patrol/artillery?) advance as before. `world.engagements`, `pendingUnitOrders` from operational result survive. Ensure war merge doesn't duplicate/close wars; war opening already in world. Engine-only and AI skips use same path.
  - For AI path, model events may move land units. We won't block; operational engine moves pending land orders from the post-impact world. Fine.
  - Engine-only skip on Tiny Planet (economy off, no economyDefinition, no AI provider): extend `simulateEngineOnlyJump` + `prepareEngineOnlyTurn` so when `fronts off && operational mode` and no economy ledger, it can run with an empty ledger forecast (engine events empty), preview events maybe none, `applySimulationResult` produces operational events/supply. `time.jsx`: `engineOnlyAvailable = Boolean(getActiveEconomy()?.enabled && worldState?.economyDefinition) || Boolean(activeWars().battlefields === false && worldState)`? Need avoid imports cycles; import `activeWars` from gameFeatures already? time.jsx can check `getActiveEconomy`, maybe helper `engineOnlyOperational` from gameplay module or new helper. Define `operationalSkipAvailable(world)` in `operationalTurn.js`? time.jsx can import `frontsOn` from `../AI/frontsGate.js` and `activeWars`; simpler export `engineSkipAvailable(worldState)` from gameplay? It's already lazy? time.jsx imports simulateEngineOnlyJump from gameplay? check; likely via `../AI/gameplay.js` dynamic/static. We can add exported `engineOnlySkipAvailable(world)` or use `getActiveEconomy()?.enabled && worldState?.economyDefinition` OR `!frontsOn() && worldState?.units`. Need ensure skip with no model works on Tiny Planet. Also `prepareEngineOnlyTurn` when no economyDefinition: return a minimal prepared object (events [], timelineEvents [], forecast null, mode "operational", etc.) so simulateEngineOnlyJump can apply; adjust its guard and `if (!prepared?.forecast)` check. Avoid breaking engine-only tests that expect null for no definition; add option `allowOperational` or let `simulateEngineOnlyJump` branch. We'll implement carefully.
- `time.jsx`: show skip working with no AI on Tiny Planet; `replaceTimeSkip` handle applied events. Also live skip events: `onEvents(prepared.timelineEvents)` for engine-only; operational events only known at apply, so `applied.events` gets revealed; existing reveal code handles returned events. Check `simulateEngineOnlyJump` return shape used by time.jsx; likely same as timeline jump. It should work.
- AI prompt/report: new `src/Game/AI/operationalPrompt.js` pure `buildOperationalPromptBlock(world, { player, maxChars })` (supply summary for own polity + formations readiness/orders + active engagements + key settlements; no hidden data; informs AI engine handles land combat/supply, do not invent outcomes, Attack/Withdraw orders are player-only now; AI may still narrate). Wire into `buildTaskSystemPrompt` near war block. Update `warPartsOffBlock` text when operational engine exists: no more "game resolves no land battle by itself"; say land combat and supply are engine-owned, do not write battle outcomes or supply numbers, formations fight through engine orders. Update `warParts.test.js` regex.
- AI restrictions: existing `unitOps` could still move units arbitrarily. In operational mode, we can keep model unitOps for deployments/non-land or ignore? Dangerous: model could move land units via events and bypass ZoC. We can filter land-unit move ops in `applyEventImpactsToWorld`? Hard. Could add prompt instruction; operational engine runs after impacts, so model move could teleport land units. For Stage 1 we should prevent model land-unit move/attack outcomes from overriding engine. Find where unitOps applied (`applyUnitOpBatch`) and maybe filter in `applySimulationResult` before impacts? Too deep. The AI isn't configured in tests/evidence likely; user might use AI on Emutopia. We can add prompt block strong instruction and state limitation. Or modify `applyEventImpactsToWorld` call to filter `unitOps` for land moves in operational mode. Let's see where impactMerge computed; maybe pass `eventImpacts` list. Could intercept `baseEvents`? Later if time.
- Supply & capture linkage hooks: Stage 3 not built; `supply.js` derives controlled sources from key settlement controllers/region control so Stage 3 can flip them. No capture UI.

## UI contracts

### ui-orders (unitsController.js, Selection/Units.jsx, Nations.jsx, forces.jsx)

Controller additions (exports):
- `getWorldSnapshot()` → latest world adopted by sync (units/orders/supply/engagements/keySettlements/wars).
- `attackUnit(unitId, targetUnitId, { confirm = false } = {})` → calls `applyUnitAttackOrder` via `commitUnitOrder`; if result `needsWarConfirmation` return it (no write); on success update units/orders and return `{ok, unit, order, warOpened}`.
- `withdrawUnit(unitId)` → `applyUnitWithdrawOrder`; returns `{ok, unit, order}`.
- `reinforceUnit(unitId)` → `reinforceFormation` via `commitUnitOrder`; returns `{ok, unit, cost, restored}` or error.
- `raiseUnit({ cityId, echelon, maneuverClass, name })` → `raiseFormation` via `commitUnitOrder`; returns `{ok, unit, cost}` or error.
- `holdUnit` extended via pure helper (still uses `commitUnitOrder`).
- On success, adopt returned world/units/orders and emit; `busy` guard as existing.

Selection/Units.jsx (own formation card):
- Show Readiness row (bar + `NN%`) and badge `Combat ineffective` when ≤60; show Upkeep/day and Supply state; engaged shows `Engaged` status/engagement; withdrawing/cooldown notes.
- Action buttons with `data-unit-action`: existing `move`, `hold`; new `attack`, `withdraw`, `reinforce`. Show:
  - Attack: own land maneuver formation (not garrison/artillery/naval/air), enabled when not withdrawing, cooldown 0, readiness > 60, not pending/defeated. On click set interactionMode `{ kind: "unit-attack", unitId }`; map click on enemy formation triggers `attackUnit`; if `needsWarConfirmation`, show confirmation dialog (portal/modal, `data-war-confirm`, buttons `data-war-confirm-yes` / `data-war-confirm-no`) "This will open war with <owner>." On confirm call `attackUnit(..., {confirm:true})`; on cancel clear mode. Friendly target refusal shows error on card/banner. If target invalid, stay armed with error. After success clear mode, focus unit card.
  - Withdraw: own land maneuver engaged/in contact (status engaged, committedTo); on click confirm? simple direct click calls `withdrawUnit`; button label "Withdraw"; disabled if routed/pending/defeated; error shown. (Could add status warning "Breaks contact; 1.5× losses; 12h cooldown".)
  - Hold: existing; while engaged stays engaged and defends; allow even with no standing order if engaged/withdrawing/routed? `holdUnit` handles; card shows Hold when engaged/withdrawing/moving/standing order.
  - Reinforce: own land non-naval formation with strength < 100; shows cost and button; calls `reinforceUnit`; error if insufficient manpower.
  - Move: only offer when `unitMapMoveBlockReason` empty; now blocks engaged/withdrawing/cooldown; show reason note.
  - New block messages for Attack/Withdraw/Reinforce visible (readiness ≤60 explains combat ineffective).
- Map click (`Nations.jsx`): handle `mode.kind === "unit-attack"`: find clicked unit (enemy formation) via unitsAt(); if none, error "Click an enemy land formation" stay armed; if own unit on click ignored/error. Call `attackUnit(mode.unitId, targetId)`; if `needsWarConfirmation`, keep mode and surface dialog (controller/card state? simplest: Selection/Units card subscribes to units controller; add controller interaction mode `{kind:"unit-attack-confirm", unitId, targetUnitId, targetLabel, targetOwner}` when needing confirmation; card renders dialog from `getInteractionMode()` subscription? `unitsController` setInteractionMode emits? Check `setInteractionMode` emits? likely yes. Card currently doesn't import getInteractionMode; can add subscription. Or handle confirmation inside controller with a `pendingAttack` store + `getPendingAttackConfirmation`/`subscribeUnits` emit; ui-orders can design. Evidence requires deterministic selectors: `[data-war-confirm]`, `[data-war-confirm-yes]`. We'll inspect agent implementation. Flow must work.
- Mode banner in forces.jsx (mobile/desktop) for `unit-attack`: "Click an enemy land formation to attack" / "Tap an enemy land formation to attack"; error shown.
- After success focus/reopen unit card; if war opened, card shows enemy target? focus own unit with lngLat current, or keep.

### ui-supply (supply.jsx, OperationalLayers.jsx, MapScene.jsx, main.jsx)

- `main.jsx`: add lazy `SupplyPanel` (`./supply.jsx`), `SupplyButton` in HUD stack above Industry/others with `data-oh-supply-button`, title "Supply & manpower", aria-label same; open state; drawer rendered alongside others; pass close/toggle; only show when supply active? Could always show (panel says "Supply is not configured in this scenario" for old saves) or show when `worldState` has keySettlements/supplyRules. Requirement UI for Stage 2; show button always? Cleaner show when supply active. But main.jsx needs detect; can always render button, panel handles no-supply message. We'll do always, or check `getActiveEconomy`? Keep always so discoverable; old saves see explanation. Mobile: button in dock stack/HUD; panel drawer responsive width like ledger (inspect existing pattern). Ensure button doesn't overlap existing stack; use dockStyle offsets.
- `supply.jsx`: export `SupplyPanel({ open, onClose, mapRef, ... })`. Reads `getWorldSnapshot()` + subscribes via `subscribeUnits`, and player via `getPlayerCode()`. Computes `supplyOverview(world)` from `../../runtime/supply.js`. Show:
  - Header "Supply & Manpower" + close.
  - If inactive: explanation that scenario has no key settlement supply registry (old save/other scenario).
  - Player summary cards/rows with data attributes: stock/cap (`data-supply-stock`), daily yield (`data-supply-yield`), daily upkeep (`data-supply-upkeep`), net (`data-supply-net`), manpower (`data-supply-manpower`), shortfall warning (`data-supply-shortfall`). Show yield breakdown cities + facilities; sources list (key settlements + facilities; controllers/contested).
  - Formations table: name, strength, readiness (bar or %), upkeep, state; `data-supply-unit="<id>"`; badge combat ineffective.
  - Raise formation form: echelon select, class select, city select (own controlled keys), name input optional, cost preview, button `data-supply-raise`; calls `raiseUnit` from unitsController; shows error/success. Keep compact.
  - Supply overlay toggle checkbox `data-supply-overlay-toggle` controlling key-settlement/overlay visibility via localStorage/window event (`oh:supply-overlay`). Default on.
  - "Other powers" section optional (public key settlement controllers already visible in sources/overlay); at least own.
  - Mobile: full-width/bottom sheet or compatible drawer; test at 390px.
- `operationalMapFeatures.js` pure helper: builds GeoJSON FeatureCollections from `world` + options:
  - `zocFeatures(world, { measure })`: one polygon ring per land maneuver unit (infantry/irregular/armour/mechanized) with properties `id, owner, color? (not here), status, committedTo, radiusKm`.
  - `engagementFeatures(world, { measure })`: active engagement zones (ring around contact with zoneRadiusKm) + contact point markers with `id, warId, escalation, members, sides`.
  - `keySettlementFeatures(world)`: points with `id, name, controller, regionId, population, administrative, ownerCode`.
  - `operationalOverlayFeatures(world, { showSettlements=true })` returns `{ zoc, engagements, settlements }`.
  Tests for count/ring radius on Tiny Planet (40 km = 4 units).
- `OperationalLayers.jsx`: subscribe units/world (like Units.jsx), render `${frontsOn() ? null : ...}` sources/layers:
  - `operational-zoc-source` (GeoJSON polygons, fill/line subtle owner-neutral? use owner RGB or status color). Owner colors: can reuse `resolveOwnerRgb`? Simpler use fixed teal/grey for ZoC rings with line-opacity 0.35, fill 0.03; engaged red-ish. But on dark map, visible. Better owner colors via `ownerDisplayCss` existing helper? UI-supply agent can inspect Units.jsx/ownerColors.js. Use simple: ring line `#e2e8f0` opacity .35, engaged/withdrawing stroke `#f87171`, enemy? No fog; all visible. Friendly/enemy distinction unknown player; use owner color via read colors? Keep neutral; key settlement controller color maybe owner color needed. Could use color map from `getNationColors` as Units.jsx does; agent can decide, but keep simple and robust.
  - `operational-engage-source`: fill ring zone dashed line + `operational-contact` circle markers with text label (`Engaged` or escalation).
  - `operational-settlement-source`: circle/diamond markers with labels (name) when overlay on; colored by controller via color map or fallback.
  - Add `<OperationalLayers />` in `MapScene.jsx` before `<Units />`; must respect `beforeId` labels (copy Units labelsReady pattern or omit beforeId?). Use `beforeId={labelsReady ? "country-curved-labels" : undefined}` and listen styledata; or place below units and labels. Simpler beforeId to country-curved-labels once ready. Need not break map tests.
  - Layer IDs stable for evidence: `operational-zoc-fill`, `operational-zoc-line`, `operational-engagement-zone`, `operational-contact-points`, `operational-settlements`.
- `supplyUi.test.js`: source architecture tests (button/panel wiring, data attrs, supply overlay toggle, no gradients, catalog strings? catalog lead). Could test map feature helpers separately.

### notice-docs

- New update notice at top of `NEW_UPDATES` in `src/Game/GameUI/updates/notes.js`: id `2026-12-operations-and-supply` (date 2026-12-30, channel beta, kind major). 2–3 banners, plain player words, no internal names/file names/ids. Theme major: create `themes/FieldLines.jsx` (name e.g. `OperationsTheme`), register in `themes/index.js`; decorated/animated (CSS keyframes, respects `prefers-reduced-motion`), no gradients, no purple, phone width. Use `updateKit.jsx` components and follow `ThemeTemplate.jsx`/existing theme examples. Copy can describe: formations now fight on the map when ordered to attack (ZoC contact, frontage, attrition, push-back, withdraw), war declared with confirmation, supply/upkeep/readiness panel, combat ineffective at 60%, raise/reinforce with manpower, supply overlay; fronts-off scenarios Tiny Planet/Emutopia; capture/control/naval combat still to come? Don't mention future too much; no internal names.
- Add the notice's title/items strings to catalog? Lead runs catalog build; notice-docs should not edit catalog. Instead report all exact strings in final message. Tests that assert notice order will be updated by lead. Ensure notice tests (`updateNotices.test.js`, `noGradients.test.js`) pass after catalog build; run targeted tests once lead adds catalog (coordinate).
- Docs: update `README.md` feature status, `docs/` relevant page(s) if any, scenario READMEs (`scenarios/emutopia-kiwiland/README.md`, `scenarios/tiny-planet-test-range/README.md`) to describe the implemented Stage 1+2 and remaining Stage 3+/5/6/7; update `analysis/README.md` maybe; write `analysis/release-v2.5.6-open-megalomania.14.md`? Lead likely does release notes. You may draft `analysis/stage12-update.md` with player-facing summary and test/evidence checklist; don't edit release notes unless asked.
- Do not run catalog build; do not edit tests owned by lead.

## Done criteria per agent

- Code + targeted tests passing (`node --test <your test files>`), no mutation of inputs, no `Date.now()`/random ids in pure rules, all strings plain and player-facing.
- Report: files changed, exports/signatures as built, tests run + counts, any deviations, new UI strings added (list verbatim), known gaps.
- Commit nothing; leave worktree for lead review/integration.
