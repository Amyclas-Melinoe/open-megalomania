# Tiny Planet Test Range

A **pure test and tuning scenario** for the operational land, air, echelon and naval work — no economy, no starting war, fronts off. It is the proving ground for the systems designed in [`../../analysis/contact-and-site-capture-spec.md`](../../analysis/contact-and-site-capture-spec.md): every land formation type and echelon sits within a few kilometres of one border, and every one of the twelve ship classes is on the water for both sides, so a rule can be tuned in minutes. **Stage 1+2 are live here**: land formations fight on the map under your orders (zones of control, contact, engagements, Attack / Hold / Withdraw / Move, war opened only when you confirm an attack) and supply, upkeep, readiness and manpower run on the explicit tuning numbers below. Site capture/control, shared fog, naval combat and unified theater command are not yet implemented.

> **An island, two coasts, twelve hulls apiece.**

- **Player country:** Redland (Blueland is the other playable nation)
- **Start date:** 1 January 2026 (`2026-01-01`, round 1)
- **World:** freeform **600 × 300 km** planet (world rectangle −30..30 × −15..15, scale line `[0,0]→[1,0]` = 10 km), plain-sea background, custom regions and cities
- **Map fingerprint:** `mf1-1ioz50t1m71mfk` — **5 regions** (4 land + 1 ocean), 3 land borders, 5 regions tiling the 182,092 km² world rectangle exactly
- **Wars:** none at start; **fronts off** (`fronts.battlefields = false`; air units and navies left on); the old battlefield/fronts engine does not run. War begins only when you order an Attack on an enemy land formation and confirm it
- **Economy:** **off** (`features.economy.mode = "off"`, no economy definition, no ledger)
- **Forces:** **40 formations** — 16 land (8 per side) and 24 ships (all 12 classes per side)
- **Supply (Stage 2):** 4 **key settlements** (one per land region), **240** daily yield vs **240** daily upkeep each, **720** starting stock each, manpower **8,500** (Redland) / **7,500** (Blueland); see [Supply at the range](#supply-at-the-range)
- **Accent colour:** `#c56a4a` (flat)
- **Bundle:** [`tiny-planet-test-range.bundle.json`](tiny-planet-test-range.bundle.json) (65,409 bytes, `open-historia-scenario-bundle/2`)
- **Verification:** **33/33 checks**, report in [`verification.json`](verification.json)

![Tiny Planet Test Range — default map view](../../analysis/naval-echelon-ui/test-range-default-view.png)

---

## The world

One elongated island runs west to east through the middle of the planet; open ocean surrounds it and covers everything else. The island is split into four land regions in a chain, two per nation, with the only cross-country border between `RED-E` and `BLU-W`.

| Region | Owner | Type | Area (km²) | Key settlement | Notes |
|---|---|---|---|---|---|
| `RED-W` **Redland West** | Redland | land | 3,645.1 | **Redport** (capital, 540k) | Western third of the island, with Redport Harbour (`redport-harbour`, port) |
| `RED-E` **Redland East** | Redland | land | 5,709.5 | **Redford** (310k) | Eastern Redland; seven land formations muster along the `BLU-W` border |
| `BLU-W` **Blueland West** | Blueland | land | 5,795.4 | **Bluehaven** (capital, 470k) | Western Blueland; seven land formations face Redland; Bluehaven Harbour (`bluehaven-harbour`, port) |
| `BLU-E` **Blueland East** | Blueland | land | 3,610.3 | **Bluestone** (280k) | Eastern third of the island; Bluestone Capital Garrison |
| `OCEAN` **Open Ocean** | — | sea | 163,331.8 | — | World rectangle minus the island (a hole); every ship is in open water here |

Total land: 18,760.3 km². Land adjacency is the chain `RED-W – RED-E – BLU-W – BLU-E`; `OCEAN` touches all four land regions and has no land neighbours. Only `RED-W` and `BLU-W` are flagged `hasPort`.

**Key settlements** (cities): **Redport** `[-17.5, 0]`, **Redford** `[-5, -0.25]`, **Bluehaven** `[5, 0.25]`, **Bluestone** `[17.5, -0.25]`. Two ports: **Redport Harbour** `[-16.75, -1.475]` and **Bluehaven Harbour** `[6, 2.125]`. All 46 placed points (2 ports, 4 cities, 40 units) are distinct, at least 5.85 km apart.

The default camera opens on the island with both capitals' inner regions and most of the fleets in view; zoom out for the whole 600 × 300 km planet.

---

## The forces

### Land — 8 per side, one of every formation type

Each side has seven formations in its forward region (near the border at x = 0) and its capital garrison in its rear region. All are idle at 100% strength; `echelon` weights are battalion 1, brigade 3, division 9.

| Formation | Type | Echelon | Maneuver class | Region | Position |
|---|---|---|---|---|---|
| **Redland** | | | | | |
| 1st Redland Rifles | infantry | battalion | infantry | `RED-E` | `[-3.75, -0.5]` |
| Redland Frontier Irregulars | infantry | battalion | irregular | `RED-E` | `[-2.5, 0.3]` |
| 1st Redland Armoured | armor | battalion | armour | `RED-E` | `[-1.2, -0.3]` |
| 2nd Redland Mechanised | armor | battalion | mechanized | `RED-E` | `[-4.1, 1.1]` |
| 3rd Redland Infantry Brigade | infantry | brigade | infantry | `RED-E` | `[-1.2, 1.7]` |
| 1st Redland Armoured Division | armor | division | armour | `RED-E` | `[-2.85, 1.5]` |
| 7th Redland Field Artillery | artillery | battalion | artillery | `RED-E` | `[-4.85, 0.8]` |
| Redport Capital Garrison | garrison | battalion | garrison | `RED-W` | `[-18.75, 0.6]` |
| **Blueland** | | | | | |
| 1st Blueland Infantry | infantry | battalion | infantry | `BLU-W` | `[1.2, -0.5]` |
| Blueland Frontier Irregulars | infantry | battalion | irregular | `BLU-W` | `[2.5, 0.3]` |
| 1st Blueland Armoured | armor | battalion | armour | `BLU-W` | `[3.8, -0.3]` |
| 2nd Blueland Mechanised | armor | battalion | mechanized | `BLU-W` | `[0.95, 1.1]` |
| 4th Blueland Infantry Brigade | infantry | brigade | infantry | `BLU-W` | `[3.75, 1.3]` |
| 1st Blueland Armoured Division | armor | division | armour | `BLU-W` | `[2.2, 1.5]` |
| 8th Blueland Field Artillery | artillery | battalion | artillery | `BLU-W` | `[4.8, 0.8]` |
| Bluestone Capital Garrison | garrison | battalion | garrison | `BLU-E` | `[16.3, 0.6]` |

### Sea — all 12 classes per side, in open water

Redland's fleet is mostly south and west (10 south, 3 west); Blueland's mostly north and east (10 north, 3 east). Every ship starts at full hit points; payloads are set so the tracking is visible on the unit cards. Arsenal cruisers and cruisers carry **ballistic _or_ cruise** missiles, never both — Redland's carry ballistic, Blueland's carry cruise, so a card shows `0/36` on the empty row.

| Class | Redland ship | Blueland ship | HP | Loadout (Redland / Blueland) |
|---|---|---|---|---|
| Aircraft carrier | RNS Redoubt `[-20, -8]` | BNS Blue Horizon `[19, 8]` | 120 | air squadrons 4 / 6; Shahed drones 72 / 36 |
| Guided-missile battleship / arsenal cruiser | RNS Anvil `[-13.5, -9.5]` | BNS Hammer `[13, 6.5]` | 90 | ballistic 36 / 0; cruise 0 / 72; interceptors 4 / 4 |
| Ticonderoga-style cruiser | RNS Vigil `[-7.5, -7]` | BNS Tempest `[7, 9]` | 55 | ballistic 18 / 0; cruise 0 / 36; interceptors 3 / 3 |
| Air-defense / ASW destroyer | RNS Dart `[-1.5, -9]` | BNS Sabre `[1, 7]` | 45 | interceptors 2 / 2 |
| ASW frigate / limited area air defense | RNS Kestrel `[4.5, -7]` | BNS Petrel `[-5, 9]` | 32 | interceptors 0.5 / 0.5 |
| Diesel-electric attack submarine | RNS Pike `[10.5, -9]` | BNS Barracuda `[-11, 6.5]` | 24 | — |
| Diesel-electric cruise-missile submarine | RNS Harrier `[16.5, -6]` | BNS Marlin `[15, 5.5]` | 28 | cruise 18 / 18 |
| Conventional ballistic-missile submarine | RNS Sentinel `[-11.5, -5]` | BNS Providence `[22, 9.5]` | 34 | ballistic 18 / 18 |
| Fleet replenishment ship | RNS Provision `[-26, -1]` | BNS Sustainer `[25.5, 4]` | 55 | — (carries 50 supply) |
| UAV carrier / amphibious assault ship | RNS Dronecrest `[-25, 6]` | BNS Skyward `[26, -1.5]` | 65 | air squadrons 2 / 2; Shahed drones 36 / 36 |
| Helicopter carrier / amphibious assault ship | RNS Osprey `[-16.5, -4.5]` | BNS Albatross `[-17, 7]` | 70 | air squadrons 2 / 2 |
| Landing ship, medium / LST | RNS Beachhead `[-26.5, -7.5]` | BNS Landing `[26.5, -7]` | 22 | — |

Class ratings (air defence, missile defence, anti-ship, anti-submarine; None 0, Bad 25, Meh 50, Good 75, Excellent 100) and supply values are in the class table [`../../src/runtime/navalVessels.js`](../../src/runtime/navalVessels.js), and on each ship's unit card when selected. Tuning uses the same numbers everywhere: the module is the single source of truth for the schema, the deploy form, the card and the future combat layer.

---

## Supply at the range

The range carries a Stage 2 supply registry so the supply, readiness and manpower rules can be tuned against round numbers without an economy: `world.keySettlements` holds the four cities, one per land region, and `world.supplyRules` is `{ version: 1, flatCityYield: 120, startingStockOverrides: { Redland: 720, Blueland: 720 }, startingManpowerOverrides: { Redland: 8500, Blueland: 7500 } }`.

| | Redland | Blueland |
|---|---|---|
| Key settlements | **Redport** (`key-redport`, `RED-W`, admin, 540,000), **Redford** (`key-redford`, `RED-E`, 310,000) | **Bluehaven** (`key-bluehaven`, `BLU-W`, admin, 470,000), **Bluestone** (`key-bluestone`, `BLU-E`, 280,000) |
| Daily yield | **240** — 2 cities × flat 120 (no facilities: the scenario has no economy definition) | **240** — 2 cities × flat 120 |
| Daily upkeep | **240** — 10 × echelon weight × class upkeep for the 16 land formations; all 24 ships cost 0 | **240** |
| Net per day | **0** | **0** |
| Starting stock / cap | **720 / 720** (override, also 3 × 240) | **720 / 720** |
| Manpower pool and base | **8,500** (population 850,000 ÷ 100) | **7,500** (population 750,000 ÷ 100) |

Upkeep per side: four infantry/irregular battalions at 10 / 8 / 16 / 15 (infantry, irregular, armour, mechanized), artillery battalion 12, infantry brigade 30, armoured division 144, garrison battalion 5 = 240. Starting stock is the override, and the cap is the larger of the override and 3 × yield. On the first skip the two sides pay upkeep out of yield exactly, so stock stays at 720 and no formation loses readiness; spending manpower on Raise formation (1,000 per battalion, 3,000 per brigade, 9,000 per division) or Reinforce is the quickest way to see the pool drop. The Supply & Manpower drawer, the overlay switch and the readiness thresholds work exactly as in Emutopia vs Kiwiland.

---

## What to test in this build

- **Fronts off, no war:** open the scenario as Redland or Blueland. There is no War Room button, no battlefield, no front line, no automatic fighting, and no narrative resolution. Both sides start at peace.
- **Start a war with an attack:** select one of your land formations in `RED-E` (or `BLU-W`), choose **Attack**, then click an enemy land formation across the border. Because the two countries are at peace, the **Declare war?** dialog asks first — "This will open war with Blueland." (or Redland); **Open war and attack** starts the war and sends the formation in, **Cancel** leaves everything where it is. Two countries at peace do not fight, so Move alone will not start a battle here; once at war, a formation ordered to Move stops at the contact line and fights.
- **Land operations:** with seven formations per side near the border, the first skip after contact shows the new **engagement**: control rings overlapping, a battle zone and contact point on the overlay, a front line of up to nine battalions' worth (a division fills it), reserves waiting behind it and nearby friends adding support. Watch attrition wear both sides, the weaker side give ground or rout, the formation card's **Readiness**, **Upkeep/day** and **Supply state** rows, and the status badges **Engaged**, **Withdrawing** and **Combat ineffective**. **Withdraw** breaks contact (1.5× losses, 12-hour cooldown); **Hold position** keeps a formation on the line on the defensive; **Move** stops at the contact line instead of walking through the enemy. An engaged formation cannot march away until the fight ends or it withdraws.
- **Supply & Manpower in the range:** open the **Supply & Manpower** button (crate icon, right-hand stack). Redland and Blueland each show stock 720 / 720, daily yield 240 (cities 240, facilities 0), daily upkeep 240, net 0, manpower 8,500 / 7,500 and each formation's readiness (100 at the start). Raise a battalion, brigade or division at your own key settlement (Redport/Redford or Bluehaven/Bluestone) and see the manpower pool drop; reinforce an under-strength formation for the same pool. Turn the **Supply overlay** switch on to add the four key settlements coloured by holder; zones of control, battle zones and contact points stay drawn. Combat itself does not lower readiness on this range while supply balances: to see a shortfall, raise enough extra formations that daily upkeep exceeds the 240 yield, then skip days until stock runs out and readiness falls. At 60% or below a formation is marked **Combat ineffective** on both the card and the panel and cannot be ordered to attack.
- **Naval cards:** select any ship (map token or name label). The card shows the class, **HP current/max** with a bar, the four ratings, and every payload row the class carries: air squadrons, ballistic missiles, cruise missiles / Shahed drones, interceptors — each current out of capacity, plus the interceptor type and the class note. Compare `RNS Redoubt` (carrier: 4/6 squadrons, 72/72 Shahed drones, 120/120 HP) with `BNS Hammer` (arsenal cruiser: 0/36 ballistic, 72/72 cruise, 4/4 Any interceptors, 90/90 HP) and `RNS Kestrel` (frigate: 0.5/0.5 SAM-only interceptors, 32/32 HP). Class stats and payloads are tracked and displayed; they are not yet consumed by naval combat.
- **Echelon and role cards:** land formations show `Battalion · Infantry`, `Brigade · Infantry`, `Division · Armour`, `Battalion · Irregular`, `Battalion · Mechanized`, `Battalion · Artillery` or `Battalion · Garrison` under the formation name.
- **Deploy form:** open **Game menu → Cheats → Force Manager** (the Forces panel). With type Infantry/Artillery/Garrison/Armor you can pick **Battalion / Brigade / Division**; infantry can be **Infantry / Irregular / Mechanized**, armour **Armour / Mechanized**. With type **Naval** you can pick any of the twelve ship classes (or leave it unclassified), and the form shows that class's HP, ratings and default loadout before you place it. Deployed ships start at full HP with their class default loadout (air squadrons 0 — aircraft are bought separately; interceptors at capacity; cruise where the class carries it, otherwise ballistic).
- **Movement:** all land, air and sea formations remain movable under the normal Move/Hold orders; land manoeuvre formations now also take Attack, Withdraw and Reinforce.

> **Not in this build (Stage 3+):** site capture and control rights, region control and allied logistics access (Stage 3), shared fog of war (Stage 6), class-based **naval combat** (Stage 7), and unified theater command, rotations, individual commanders and model advisors (Stage 5). Explicit Support order controls are not present — friendly formations support automatically (Stage 1). Ship stats and payloads are tracked and displayed but are not yet consumed by combat. AI-driven skips resolve the operational turn once at apply, so the forecast-before-story for model-written battle outcomes is not shown in advance. Stage 1+2 (zone of control, contact, engagements, Attack / Hold / Withdraw / Move, war opening with confirmation, supply / upkeep / readiness / manpower and the Supply & Manpower drawer and overlay) **are implemented**. See [`../../analysis/contact-and-site-capture-spec.md`](../../analysis/contact-and-site-capture-spec.md) and [`../../analysis/stage12-update.md`](../../analysis/stage12-update.md) for the slice status.

---

## Import

### Through the game UI

1. Open the game library → **Scenarios** → **Import Scenario**.
2. Pick [`tiny-planet-test-range.bundle.json`](tiny-planet-test-range.bundle.json) (embedded and complete: regions, cities, colours and world all inside the one file).
3. The card **Tiny Planet Test Range** appears under Your Scenarios with fronts and economy off. Choose **New Game**, pick **Redland** or **Blueland**, and start.

On the maintainer's live playtest server (3022) the scenario is already imported and a fresh game **Tiny Planet Test Range - Tuning Session** exists in the library (not active; the active Emutopia game is untouched).

### Through the API

```js
const bundle = JSON.parse(fs.readFileSync("scenarios/tiny-planet-test-range/tiny-planet-test-range.bundle.json", "utf8"));
const imported = await (await fetch("http://127.0.0.1:3022/api/scenarios/import", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bundle),
})).json();
await fetch("http://127.0.0.1:3022/api/games", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ id: "tiny-planet-test-range-session", scenarioId: imported.scenario.id, name: "Tiny Planet Test Range - Tuning Session", setActive: false }),
});
```

> The build/verify script never touches port 3022 or the live data: it uses isolated port **3031** and a temporary data directory `analysis/test-range-verify-data`, which it removes afterwards.

---

## Folder contents

| Path | What it is |
|---|---|
| [`tiny-planet-test-range.bundle.json`](tiny-planet-test-range.bundle.json) | The importable scenario bundle (`open-historia-scenario-bundle/2`, 65,409 bytes), including the four key settlements and the Stage 2 supply rules. |
| [`source/`](source) | The authored pieces written out separately: `scenario.json`, `game.json`, `colors.json`, `world.json`, `regions.geojson`, `cities.geojson`. |
| [`verification.json`](verification.json) | Full verification report: map geometry/areas/adjacency, region/city/marker/unit tables, payload and echelon expectations, key settlements and supply numbers (`supply` block), isolated import/game results and all 33 checks. |
| [`../../analysis/test-range-scenario-build.mjs`](../../analysis/test-range-scenario-build.mjs) | The build + isolated verification script. |
| [`../../analysis/naval-echelon-ui/`](../../analysis/naval-echelon-ui/) | Real-browser evidence: default map view, carrier/arsenal/frigate/division cards, the deploy form's echelon/role/ship-class controls, the update notice and the report. |
| [`../../analysis/contact-and-site-capture-spec.md`](../../analysis/contact-and-site-capture-spec.md) | Revision 5 design (control rights, supply/upkeep with the concrete test-range yields, unified theater command without individual commanders, shared fog of war with small radars, allied logistics access and naval formations) for the operational layer this range is built to tune. |

## Rebuild and verify

From the repo root:

```powershell
node analysis/test-range-scenario-build.mjs                # build bundle/source + isolated verify (port 3031)
node analysis/test-range-scenario-build.mjs --build-only   # rebuild bundle/source only
node analysis/test-range-scenario-build.mjs --verify-only  # verify the existing bundle
```

Verification (33 checks): bundle shape and metadata; economy off and fronts off with air/navies on; freeform 600 × 300 km projection, plain-sea background and custom map/city flags; Redland/Blueland only; MapFacts 5 regions (4 land + 1 sea), exact adjacency/owners/names, areas tiling the world rectangle, fingerprint `mf1-1ioz50t1m71mfk`; 4 cities and 2 ports; 46 distinct coordinates (min 5.85 km); 40 units (16 land + 24 ships, all twelve classes per side); every land echelon and maneuver class; every ship's HP and payload against capacity and exclusivity; served fields surviving server normalisation and client `normalizeWorldState`; zero wars/battlefields/pending orders; **4 key settlements (one per region, ids, owners, admin flags, coordinates) and `supplyRules` identical in bundle, served world and normalized world; starting stock 720/cap 720, manpower 8,500 / 7,500, daily yield 240 and daily upkeep 240 per side recomputed independently from the registry and checked against the contract**; isolated import, library listing, new game creation and served world flags. The isolated server and its temporary data directory are removed at the end.
