<!-- Open Megalomania — modified fork of Open Historia, 2026-12-30. Licensed AGPL-3.0-or-later; see LICENSE. -->

# Fronts off, fleet classes, echelons and the Tiny Planet test range

This slice does four things, in the owner's order of priority:

1. **Turns the fronts system off in Emutopia vs Kiwiland** — fully, with no narrative replacement.
2. **Adds the twelve naval classes** with ratings, hit points and tracked payloads, plus **echelon and maneuver-class support** for land formations, in the schema, the deploy form and the unit card.
3. **Adds Tiny Planet Test Range**, a pure 600 × 300 km test/tuning scenario with one elongated island, four key settlements, a full range of land formations and all twelve ship classes per side, at peace and with fronts off.
4. **Revises the operational design spec to revision 3**: standalone map combat (no fronts engine), key-settlement region control, Attack/Capture/Withdraw orders, larger-model front command/rotation, and the sea-combat layer.

The operational combat engine itself — ZoC, contact, Attack/Capture/Withdraw, multi-unit battles, capture timers, key-settlement control, front command and class-based naval combat — remains **specified, not implemented**; this slice supplies the fronts-off switch, the class/echelon data and UI, and the proving ground.

---

## 1. Fronts fully off in Emutopia vs Kiwiland

### What changed

- Scenario features now carry `fronts: { battlefields: false }` next to the existing economy feature; the air, navy and transport switches stay on. Built by [`emutopia-scenario-build.mjs`](emutopia-scenario-build.mjs) into the bundle and `source/scenario.json`; the bundle is 512,288 bytes.
- Scenario README, the feature description in `server/gameFeatures.js` and `docs/game-ui.md` say what "Fronts off" means, including which air/naval tools pause.
- The AI skip prompt (`src/Game/AI/frontsGate.js warPartsOffBlock`) now gets an explicit `[Wars]` block when battlefields are off: no front opens, no front orders are requested, the game resolves no land battle by itself; do not write battlefields, fronts, front orders, troop plans or land battle outcomes, and ignore any rule above that speaks of battlefields. This closes the audit gap where the old static war-ledger prose still talked about battlefields and the model was never told they were off.
- `warParts.test.js` covers the new block (battlefields off alone and combined with air off).

### Audit: is it really off?

A read-only audit traced every path for the scenario's resolved features `{ battlefields: false, air: true, navies: true }`:

| Path | Result when battlefields are off |
|---|---|
| Forecast before the story (`forecastTurnFronts`) | Returns `null` before reading the cache or map; the model is never given front orders. |
| Apply (`applyTurnFronts` / `runTurnFronts`) | Returns `null` before doing anything; no battlefields open, no troops muster, no region flips, no front events. |
| `frontOrders`, `[Fronts]`, war figures, scenario fronts | Omitted from prompt/tool; model-written `frontOrders` are stripped; `maybeOpenScenarioFronts` returns `null`. |
| AI-vs-AI wars | No front run for any war. The war ledger still records wars; the unit director can still raise ordinary formations. |
| War Room | `hasFronts` is false; the button and panel are hidden; `generateWarRoomReply` refuses. |
| Air/naval automatic turns | Paused, because air strikes, sea battles and blockades run inside the front turn. Air/naval formations can still be **deployed and moved**; their classes/stats are tracked. The War Room's aircraft/fleet tools are likewise hidden. |
| Deploy types | Air and naval remain allowed because only `battlefields` is off. |
| Narrative fallback | None: no branch invents front events or flips. The model is now explicitly told not to write land battle outcomes. |

**Live state:** the scenario was re-imported in place on the playtest server (port 3022): `GET /api/scenarios` serves `fronts.battlefields = false`, `air = true`, `navies = true`. The active game `emutopia-vs-kiwiland-session-3` has an empty feature-override object, so it inherits the switch immediately; it already had zero battlefields and zero wars. A fresh game **Emutopia vs Kiwiland - Fronts Off** was created with 11 formations, no wars and no battlefields (active game left unchanged). An already-open browser tab keeps the old feature catalogue until reloaded/refreshed — **reload the page** to see the switch.

### Verification

- Emutopia bundle verification on an isolated server/data directory (port 3030, data removed afterwards): **47/47 checks** (44 offline + 3 headless UI), including "scenario library serves fronts off (battlefields false) and keeps air/navies on" and a check that every starting formation's echelon and role survives server normalisation. Fingerprint stays `mf1-1x1kghu1p8jiqa`. Report: [`../scenarios/emutopia-kiwiland/verification.json`](../scenarios/emutopia-kiwiland/verification.json).
- Live import used `PUT /api/scenarios/emutopia-kiwiland/import`; the old non-active fresh game was replaced with the new bundle; the user's active save was not touched.

---

## 2. Naval classes, hit points and payload tracking

### The twelve classes

New pure module `src/runtime/navalVessels.js` (403 lines, import-free) is the single source of truth for the schema, scenario export, deploy form, unit card and future combat layer. Ratings use None 0 / Bad 25 / Meh 50 / Good 75 / Excellent 100. Full stats:

| Class (id) | Air defence | Missile defence | Anti-ship | Anti-submarine | HP | Air sq | Ballistic | Cruise | Interceptors | Radar | Supply need / carry |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Aircraft carrier (`carrier`) | Excellent | None | Excellent | Good | 120 | 6 | — | 72 Shahed | — | — | 50 / 50 |
| Arsenal cruiser (`arsenal-cruiser`) | Good | Excellent | Good | Meh | 90 | — | 36* | 72* | 4 Any | Space/terminal/air defence | 30 / — |
| Ticonderoga-style cruiser (`cruiser`) | Good | Excellent | Meh | Meh | 55 | — | 18* | 36* | 3 Any | Space/terminal/air defence | 20 / — |
| Air-defence/ASW destroyer (`destroyer`) | Good | Good | Bad | Excellent | 45 | — | — | — | 2 SAM/Low | Terminal/air defence | 10 / — |
| ASW frigate (`frigate`) | Bad | Bad | Bad | Good | 32 | — | — | — | 0.5 SAM only | Air defence | 5 / — |
| Attack submarine (`attack-submarine`) | None | None | Excellent | Excellent | 24 | — | — | — | — | — | 5 / — |
| Cruise-missile submarine (`cruise-submarine`) | None | None | Excellent | Good | 28 | — | — | 18 | — | — | 5 / — |
| Ballistic-missile submarine (`ballistic-submarine`) | None | None | Meh | Meh | 34 | — | 18 | — | — | — | 10 / — |
| Fleet replenishment ship (`replenishment-ship`) | None | None | None | None | 55 | — | — | — | — | — | — / 50 |
| UAV carrier (`uav-carrier`) | None | None | Meh | Meh | 65 | 4 | — | 72 Shahed | — | — | 20 / 30 |
| Helicopter carrier (`helicopter-carrier`) | None | None | Meh | Meh | 70 | 4 | — | — | — | — | 20 / 30 |
| Landing ship, medium (`lst`) | None | None | None | None | 22 | — | — | — | — | — | 1 / — |

`*` **Mutually exclusive**: arsenal cruisers and cruisers carry ballistic **or** cruise missiles, never both. `normalizePayload` enforces it (cruise wins a tie; a payload naming neither uses the class default, cruise). The carrier's and UAV carrier's cruise slot is the 72 Shahed-class one-way attack drones. Aircraft are bought separately: a class's air-squadron capacity is tracked but a deployed ship's default air loadout is 0 squadrons. Interceptors are SAM / point-defence bundles, hence the frigate's 0.5. Each class also carries its note, short label, interceptor label and radar in the frozen table.

Helpers exported: `NAVAL_RATINGS`, `NAVAL_CLASS_IDS`, `NAVAL_CLASSES` (frozen), `navalClassOf`, `navalClassLabel`, `ratingValue`, `ratingLabel`, `payloadCapacityFor`, `maxHitPointsFor`, `defaultPayloadFor`, `normalizePayload`, `normalizeHitPoints`, `formatPayload`.

### Unit schema, deploy and UI

- `normalizeUnitEntry` (`src/runtime/gameState.js`) preserves optional `echelon`, `maneuverClass` (plus legacy `irregular`/`mechanized` flags). For a valid `shipClass` it also stores `hitPoints` (clamped 0..max, absent → max), `maxHitPoints` (the class maximum) and a full `payload` object `{ airSquadrons, ballisticMissiles, cruiseMissiles, interceptors }` clamped to capacity and made mutually exclusive. Invalid classes/values are dropped; a plain unit's normalised output is byte-for-byte unchanged.
- `buildUnitsForGame` (`src/Editor/exportPreset.js`) carries the same fields from scenario units into the game seed.
- `unitsController.deployUnit` accepts optional `echelon`, `maneuverClass`, `shipClass`, `hitPoints`, `payload`; the model-facing deploy request names the role/class when present.
- **Forces panel deploy form** (`src/Game/GameUI/forces.jsx`): land types show an **Echelon** select (Battalion / Brigade / Division) and a **Formation role** select where relevant (Infantry / Irregular / Mechanized for infantry; Armour / Mechanized for armour); naval shows a **Ship class** select with Unclassified + all twelve classes and a live readout of HP, four ratings and default loadout.
- **Unit card** (`src/Game/Selection/Units.jsx`): land formations show a role chip such as `Brigade · Infantry`, `Division · Armour`, `Battalion · Irregular`; naval units show the class, an HP current/max bar, the four ratings with colour bands, and payload rows for every slot the class carries (current/capacity), plus interceptor type and the class note.
- Catalog: 79 additive strings in `public/lang/catalog-en.json` (only additions; old entries preserved). Tests: `navalVessels.test.js` (36), `unitEchelons.test.js` (13), `gameState.unitRoles.test.js` (12), plus new export/deploy tests.

### Echelons and maneuver classes

New pure module `src/runtime/unitEchelons.js` (135 lines): echelons **battalion 1, brigade 3, division 9** (battalion-equivalents; `strength` stays 0–100% of establishment), maneuver classes `infantry`, `irregular`, `armour` (`armor` accepted), `mechanized`, `artillery`, `garrison`, `air`, `naval`. Rules helpers for the future engine: `zocRadiusKm` (infantry/irregular 40 km, armour/mechanized 60 km, others 0), `canCaptureSite` (infantry, irregular, armour, mechanized only), `echelonWeight`, `maneuverClassOf` (explicit field → legacy flags → unit type), labels.

Emutopia's 11 starting formations now carry echelons/roles: 1st Cassowary Guards brigade/infantry, Canberra Capital Guards battalion/infantry, Sunward Armoured Group brigade/armour, Auckland Rifles brigade/infantry, Wellington City Rifles battalion/infantry, Wellington Guards battalion/garrison, Southern Air Wing air, Cairns People's Guards battalion/irregular, Driftwood Volunteers battalion/infantry, Kagu Home Guard battalion/garrison; Coral Sea Fleet stays an unclassified surface task group. Compositions for the two brigades were adjusted to three battalions to match the weight. Existing saves are not retrofitted, but newly built formations get the fields.

---

## 3. Tiny Planet Test Range

Built by [`test-range-scenario-build.mjs`](test-range-scenario-build.mjs) into [`../scenarios/tiny-planet-test-range/`](../scenarios/tiny-planet-test-range/README.md).

- **World:** freeform **600 × 300 km** planet, world rectangle −30..30 × −15..15, scale 10 km per unit, plain-sea background, custom regions and cities, fingerprint `mf1-1ioz50t1m71mfk`. One elongated island runs west–east, split into `RED-W` – `RED-E` – `BLU-W` – `BLU-E`; `OCEAN` is the rest of the rectangle with the island as a hole. Five regions tile the 182,092.12 km² world rectangle exactly; island 18,760.35 km² (≈ 460 × 57 km), ocean 163,331.77 km². Land chain and the only cross-country border (`RED-E|BLU-W`) are checked.
- **Nations:** Redland (red `#c94f4f`, player default) and Blueland (blue `#4f7fc9`), both playable; nothing else in the picker.
- **Key settlements:** Redport (capital, Redland West), Redford (Redland East), Bluehaven (capital, Blueland West), Bluestone (Blueland East); ports at Redport Harbour and Bluehaven Harbour.
- **Forces (40):** 16 land (8 per side) covering infantry, irregular, armour, mechanized, artillery, garrison, one infantry brigade and one armoured division; 24 ships, all twelve classes per side, in open water; HP at class max and payloads demonstrating every slot (Redland's arsenal/cruisers ballistic, Blueland's cruise, carriers 4/6 squadrons, UAV/heli carriers 2 squadrons, destroyer 2, frigate 0.5, cruise/ballistic subs 18). All 46 points distinct, min separation 5.85 km.
- **State:** no wars, no battlefields, no pending orders, no scenario fronts; `fronts.battlefields = false`; economy off; no economy definition. New game creation succeeds without one.
- **Verification:** **29/29 checks** on isolated port 3031/data dir (removed afterwards), including all unit fields surviving server read and client `normalizeWorldState`. Live import on port 3022 created **Tiny Planet Test Range - Tuning Session** (set non-active; active game unchanged).

---

## 4. Spec revision 3

[`contact-and-site-capture-spec.md`](contact-and-site-capture-spec.md) is now **Revision 3** (123,782 bytes, 759 lines, mirrored byte-identically in the workspace). It records the settled decisions and makes concrete proposals:

- **Fronts fully off, no narrative fallback**: AI wars need real formations; a war with no formations has no land fighting until formations exist.
- **Region control via key settlements**: capturing a region's key settlements (with troops on the map) controls the region; split key settlements make it contested; sites follow; an administrative-seat alternative is documented.
- **War opens at Attack/Capture order issue**; no auto-war at contact; no starting wars in scenarios.
- **Orders**: Move, Attack, Capture, Hold, Withdraw/Break contact, Support. Withdraw has explicit costs (zero power while disengaging, 1.5× losses in contact, exit through enemies' ZoC, 15 km safe margin, 12 h cooldown, blocked if boxed in, never automatic).
- **Front command / rotation mode**: a larger model can manage a sector — snapshot of engaged/reserve/support formations, frontage, supply, objectives; allowed orders (hold/commit/withdraw/relieve/support/priority/objective/assign/release/reserve point/abandon); validation, order budget, min-hold, player lock, Off / Advisory / Delegate rotations / Delegate sector toggle (default Off), 12 h rotation tick, audit log, line-break handling; engine validates and executes, the model never teleports units or overrides combat results.
- **Naval sea rules**: detection first, one-day rounds, role matchups (air defence/interception vs aircraft and missiles, missile defence/point defence vs incoming salvos, anti-ship vs surface, ASW vs submarines), salvo/interception/damage formulas, repair/port, fleet supply/basing, radar, and coastal/interdiction interaction with the land layer. Only class data/tracking is implemented now.
- **Echelons** approved (1/3/9), schema/deploy/UI now, merge/split later.
- **Open tuning questions** and an implementation slice plan (0 = this slice; 1–7 for the operational engine, key settlements/region control, Withdraw/front command, naval combat, AI integration, etc.).

---

## 5. Verification summary

| Check | Result |
|---|---|
| Full test suite (`npm test`, after all changes) | **9,315 tests — 9,311 pass, 0 fail, 2 skipped, 2 todo** |
| Catalog/notice/gradient tests | 13/13 pass; catalog is +79 additive entries only |
| Production build (`npm run build`) | Passes; entry `assets/index-DLY23NiR.js` (4,181.73 kB) |
| Emutopia scenario verification (isolated) | **47/47** (44 offline + 3 headless UI) |
| Test-range verification (isolated) | **29/29** |
| Real-browser evidence (`analysis/naval-echelon-ui/`) | **27/27 assertions, 14 screenshots, 0 console errors, 0 AI requests** |
| Live playtest server | Serves new dist entry; both scenarios serve fronts off; active save untouched; two new games created |

Real-browser evidence covers: Emutopia game with no War Room button; brigade role card; Forces deploy form with echelon/role selects and all 13 ship-class options, plus Arsenal and Carrier readouts; both update-notice pages at desktop and the notice at 390 px phone width; Tiny Planet default map with the whole island and fleets; carrier, arsenal cruiser, frigate and armoured-division cards; an overview screenshot. See [`naval-echelon-ui/`](naval-echelon-ui/) and its `naval-echelon-ui-report.json`.

### Known limits and follow-ups

- **No operational combat yet.** With fronts off and no replacement engine, no land battle resolves automatically; ship stats and payloads are tracked/displayed, not consumed. The next build work is spec §16 slices 1–4 (orders/contact/engagement, capture and key settlements, Withdraw/front command, naval combat), then AI integration.
- **Air/naval automatic combat and War Room air/fleet tools are paused** while battlefields are off because they run inside the front turn. Air and naval formations remain deployable and movable.
- **Existing saves are not retrofitted.** The active playtest save keeps its 12 units (without new echelon fields); new games get echelons and the fresh scenario bundle. The War Room/map could still display stale battlefields in an old save that had active ones; no current save does.
- **Reload open tabs** after a server-side scenario re-import to pick up the new features and UI.
- **Tiny Planet `worldRules` mode:** the bundle says economy `off`; the client engine normaliser spells the inactive mode `narrative`/`constrained` but the economy feature is off and there is no economy definition, so the ledger never runs. Harmless today.
- **Front command and naval combat are design only** in rev 3; no code or UI exists for them yet.
