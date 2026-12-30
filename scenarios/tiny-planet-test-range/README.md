# Tiny Planet Test Range

A **pure test and tuning scenario** for the operational land, air, echelon and naval work — no economy, no starting war, fronts off. It is the proving ground for the systems designed in [`../../analysis/contact-and-site-capture-spec.md`](../../analysis/contact-and-site-capture-spec.md): every land formation type and echelon sits within a few kilometres of one border, and every one of the twelve ship classes is on the water for both sides, so a rule can be tuned in minutes. **Stages 1–3 are live here**: land formations fight on the map under your orders (zones of control, contact, engagements, Attack / Hold / Withdraw / Capture / Move, war opened only when you confirm an attack or capture); key settlements and ports can be captured over a 2–3 day clock and change controller and control rights; and supply, upkeep, readiness and manpower run on the explicit tuning numbers below. Shared fog, naval combat, unified theater command and AI-issued capture orders are not yet implemented.

> **An island, two coasts, twelve hulls apiece.**

- **Player country:** Redland (Blueland is the other playable nation)
- **Start date:** 1 January 2026 (`2026-01-01`, round 1)
- **World:** freeform **600 × 300 km** planet (world rectangle −30..30 × −15..15, scale line `[0,0]→[1,0]` = 10 km), plain-sea background, custom regions and cities
- **Map fingerprint:** `mf1-1ioz50t1m71mfk` — **5 regions** (4 land + 1 ocean), 3 land borders, 5 regions tiling the 182,092 km² world rectangle exactly
- **Wars:** none at start; **fronts off** (`fronts.battlefields = false`; air units and navies left on); the old battlefield/fronts engine does not run. War begins only when you order an Attack on an enemy land formation or a Capture of an enemy settlement or site, and confirm it
- **Economy:** **off** (`features.economy.mode = "off"`, no economy definition, no ledger)
- **Forces:** **40 formations** — 16 land (8 per side) and 24 ships (all 12 classes per side)
- **Supply (Stages 2–3):** 4 **key settlements** (one per land region), **240** daily yield vs **240** daily upkeep each, **720** starting stock each, manpower **8,500** (Redland) / **7,500** (Blueland); see [Supply at the range](#supply-at-the-range). Capturing a key moves its 120 supply/day and its people's manpower to the captor
- **Captures and control (Stage 3):** all four cities are keys (one per region) and the two harbours (**Redport Harbour**, **Bluehaven Harbour**) are ordinary capturable ports; the two capital garrisons sit 13.9 km (Redport) and 14.7 km (Bluestone) from their cities, outside the 10 km garrison radius, so no starting key is garrisoned — with enemy zones and battles cleared, an undefended key falls in two days (a garrison within 10 km would make it a three-day assault). One key per region means taking it controls the region at once; no multi-key region exists on this range, so contested regions cannot arise from a capture here
- **Accent colour:** `#c56a4a` (flat)
- **Bundle:** [`tiny-planet-test-range.bundle.json`](tiny-planet-test-range.bundle.json) (65,409 bytes, `open-historia-scenario-bundle/2`)
- **Verification:** **40/40 checks** (33 prior + 7 Stage 3), report in [`verification.json`](verification.json)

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

## Captures, control and allies at the range

All four cities are key settlements (one per land region), so this range tunes the **single-key** case: capturing **Bluehaven** gives Redland control of `BLU-W` at once (no contested step), capturing **Redford** gives Blueland control of `RED-E` at once, and so on. Because each region has only one key, a split-key **contested** region cannot arise from a capture on this range; contested regions, multi-key sets and the "all keys → controlled" transition are tuned on Emutopia vs Kiwiland (New South Wales, North-East Australia, Waikato–Bay of Plenty). The two **harbours** (`redport-harbour` in `RED-W`, `bluehaven-harbour` in `BLU-W`) are ordinary capturable sites: they can be taken in capture mode but pay no supply and have no naval effect yet.

The capture rules in play (see `src/runtime/siteCapture.js`): a job needs **48 h of unopposed progress** to complete (72 h when a hostile garrison is within **10 km** of the site — an explicit assault that neutralises the garrison on completion). While an opposing formation's zone covers the site, an active battle's zone covers it or a garrison blocks an automatic job, the job **pauses** with progress kept and reports `requiredHours: 72` (the "three-day" paused state); when the way is clear it resumes. On this range **no starting key has a garrison within 10 km**: the Redport Capital Garrison is 13.9 km from Redport and the Bluestone Capital Garrison 14.7 km from Bluestone, so both cities are undefended by the garrison rule (their defenders' zones and the border battle still pause a capture until they are cleared). A garrison could be moved within 10 km of a site to exercise the three-day assault here.

| Site | Kind | Region | Garrison within 10 km at start? | Progress needed once clear |
|---|---|---|---|---|
| **Redport** `key-redport` | key (admin), 540,000 people | `RED-W` | No — Redport Capital Garrison 13.9 km away | 48 h (2 days) |
| **Redford** `key-redford` | key, 310,000 people | `RED-E` | No | 48 h (2 days) |
| **Bluehaven** `key-bluehaven` | key (admin), 470,000 people | `BLU-W` | No | 48 h (2 days) |
| **Bluestone** `key-bluestone` | key, 280,000 people | `BLU-E` | No — Bluestone Capital Garrison 14.7 km away | 48 h (2 days) |
| **Redport Harbour** | port (ordinary site) | `RED-W` | No | 48 h (2 days) |
| **Bluehaven Harbour** | port (ordinary site) | `BLU-W` | No | 48 h (2 days) |

**Numbers to watch after a capture (no other losses):**

- Redland captures **Bluehaven** (one key, 470,000 people) → `BLU-W` becomes controlled by Redland; Redland's daily yield rises to **360** (240 + Bluehaven's 120), its manpower contribution rises by 4,700 (pool 8,500 → **13,200**, base 8,500 → 13,200), and its stock cap rises to 1,080; Blueland's daily yield falls to **120** (Bluestone only), its manpower pool falls by 4,700 (7,500 → **2,800**), and with upkeep still 240 against 120 yield its 720 stock drains at 120/day and runs out after about 6 days, after which every Blueland formation loses 20 readiness a day (shortfall 0.5 × 40) until combat ineffective. Blueland's region `BLU-W` is now controlled by Redland (administering polity Redland); Bluestone stays Blueland's, and `ownerCode` on Bluehaven remains Blueland (sovereignty unchanged).
- Redland captures **Bluestone** instead → it falls after 48 h of clear progress like any other key on this range (its garrison sits 14.7 km away, outside the 10 km assault radius); `BLU-E` becomes controlled by Redland and Redland gains 120 yield and 2,800 manpower (pool 11,300); Blueland keeps `BLU-W` and its yield only drops to 120.
- Redland captures **both** Blueland keys → every Blueland key is held by Redland, both `BLU-W` and `BLU-E` are controlled by Redland; Blueland has no key left and draws no key yield (upkeep still 240, so its stock drains at 240/day from 720 → shortfall after 3 days).
- **Recapture** works in reverse: Blueland retakes Bluehaven → `BLU-W` is controlled by Blueland again, yields return to 240 / 240 and manpower to 8,500 / 7,500.
- **Allied access on the range:** there are only two polities and both start at peace with no alliance or military-access agreement, so the **Allied access** panel shows its no-allies note; a grant needs a friendly power (a side of an active war or an active alliance/access agreement), so this two-nation range cannot exercise a grant by itself — the grant/revoke/draw flow is tuned on Emutopia vs Kiwiland once a friendly power exists.

---

## What to test in this build

- **Fronts off, no war:** open the scenario as Redland or Blueland. There is no War Room button, no battlefield, no front line, no automatic fighting, and no narrative resolution. Both sides start at peace.
- **Start a war with an attack:** select one of your land formations in `RED-E` (or `BLU-W`), choose **Attack**, then click an enemy land formation across the border. Because the two countries are at peace, the **Declare war?** dialog asks first — "This will open war with Blueland." (or Redland); **Open war and attack** starts the war and sends the formation in, **Cancel** leaves everything where it is. Two countries at peace do not fight, so Move alone will not start a battle here; once at war, a formation ordered to Move stops at the contact line and fights.
- **Land operations:** with seven formations per side near the border, the first skip after contact shows the new **engagement**: control rings overlapping, a battle zone and contact point on the overlay, a front line of up to nine battalions' worth (a division fills it), reserves waiting behind it and nearby friends adding support. Watch attrition wear both sides, the weaker side give ground or rout, the formation card's **Readiness**, **Upkeep/day** and **Supply state** rows, and the status badges **Engaged**, **Withdrawing** and **Combat ineffective**. **Withdraw** breaks contact (1.5× losses, 12-hour cooldown); **Hold position** keeps a formation on the line on the defensive; **Move** stops at the contact line instead of walking through the enemy. An engaged formation cannot march away until the fight ends or it withdraws.
- **Supply & Manpower in the range:** open the **Supply & Manpower** button (crate icon, right-hand stack). Redland and Blueland each show stock 720 / 720, daily yield 240 (cities 240, facilities 0), daily upkeep 240, net 0, manpower 8,500 / 7,500 and each formation's readiness (100 at the start). Raise a battalion, brigade or division at your own key settlement (Redport/Redford or Bluehaven/Bluestone) and see the manpower pool drop; reinforce an under-strength formation for the same pool. Turn the **Supply overlay** switch on to add the four key settlements coloured by holder; zones of control, battle zones and contact points stay drawn. Combat itself does not lower readiness on this range while supply balances: to see a shortfall, raise enough extra formations that daily upkeep exceeds the 240 yield, then skip days until stock runs out and readiness falls. At 60% or below a formation is marked **Combat ineffective** on both the card and the panel and cannot be ordered to attack.
- **Naval cards:** select any ship (map token or name label). The card shows the class, **HP current/max** with a bar, the four ratings, and every payload row the class carries: air squadrons, ballistic missiles, cruise missiles / Shahed drones, interceptors — each current out of capacity, plus the interceptor type and the class note. Compare `RNS Redoubt` (carrier: 4/6 squadrons, 72/72 Shahed drones, 120/120 HP) with `BNS Hammer` (arsenal cruiser: 0/36 ballistic, 72/72 cruise, 4/4 Any interceptors, 90/90 HP) and `RNS Kestrel` (frigate: 0.5/0.5 SAM-only interceptors, 32/32 HP). Class stats and payloads are tracked and displayed; they are not yet consumed by naval combat.
- **Echelon and role cards:** land formations show `Battalion · Infantry`, `Brigade · Infantry`, `Division · Armour`, `Battalion · Irregular`, `Battalion · Mechanized`, `Battalion · Artillery` or `Battalion · Garrison` under the formation name.
- **Deploy form:** open **Game menu → Cheats → Force Manager** (the Forces panel). With type Infantry/Artillery/Garrison/Armor you can pick **Battalion / Brigade / Division**; infantry can be **Infantry / Irregular / Mechanized**, armour **Armour / Mechanized**. With type **Naval** you can pick any of the twelve ship classes (or leave it unclassified), and the form shows that class's HP, ratings and default loadout before you place it. Deployed ships start at full HP with their class default loadout (air squadrons 0 — aircraft are bought separately; interceptors at capacity; cruise where the class carries it, otherwise ballistic).
- **Capture a key settlement:** select a Redland land manoeuvre formation (for example **1st Redland Rifles** in `RED-E`) and choose **Capture** — the banner says "Click a hostile settlement or site to capture", and capturable keys, economy sites and ports show on the overlay. Click **Bluehaven** (or **Bluestone**). At peace the **Declare war?** dialog shows "Capture Bluehaven." with **Open war and capture** / **Cancel**; confirm. On the following skips the formation marches toward the site. Blueland's seven formations near the border will usually meet it first — a battle over the site pauses the capture (and an enemy formation's zone over it pauses it too: "Captured — paused: enemy zone" / "battle"). Win or push back the covering formations and keep a friendly formation stationary within the site's zone; the job then runs **48 h (2 days)** of clear progress — the card shows "Capturing — 1.5 / 2 days", the map a capture ring and label, and the timeline start/pause/resume/complete events. No starting key on this range has a garrison within 10 km, so the **72 h (3-day) assault** only appears if a garrison is brought within 10 km of a site (it pauses an automatic job; an ordered Capture assaults it and neutralises the garrison on completion). Progress is lost if the site is left uncovered; a formation at 60% readiness or below cancels its job.
- **Control and supply after a capture:** once **Bluehaven** falls, the card and the region card show `BLU-W` **controlled** by Redland, the Supply & Manpower drawer shows Redland's yield 360 against 240 upkeep (stock rising toward its new cap), Blueland's yield 120 against 240, and manpower 13,200 / 2,800; **Bluestone** falls the same way once its covering formations are cleared. Blueland can take Bluehaven back with its own Capture order (recapture returns the yields and manpower). Because each region has one key, the region flips as soon as that key falls. Capture a harbour (**Redport Harbour** or **Bluehaven Harbour**) to see an ordinary site change controller without a region flip or any yield change.
- **Allied access and Supply drawer (Stage 3):** open **Supply & Manpower** to see **Allied supply draw** (empty on the first skips: "No allied supply was drawn or given on the last time skip.") and **Allied access** — on this two-nation range the panel shows the no-allies note because no friendly power exists; once a friendly power exists on Emutopia vs Kiwiland, the grant/revoke and supply-allowance flow is exercised there. The **Contested regions** card and contested source chips do not appear on this range unless a key is left held by nobody.
- **Movement:** all land, air and sea formations remain movable under the normal Move/Hold orders; land manoeuvre formations now also take Attack, Withdraw, Capture and Reinforce.

> **Not in this build (Stage 4+):** AI-issued Attack/Capture orders and AI operational policy (Stage 4; the model narrates and AI formations defend), shared fog of war (Stage 6), class-based **naval combat** (Stage 7), unified theater command, rotations, individual commanders and model advisors (Stage 5), actual repair/reload/basing use of granted ports, airfields and depots, target-specific grants, grant/revoke timeline events, transfer of control to an ally, formal annexation, and explicit Support order controls (friendly formations support automatically). Ship stats and payloads are tracked and displayed but are not yet consumed by combat. **No region-polygon tint/hatch for contested regions** in this build (contested is shown on each key settlement, the cards and the Supply drawer); contested regions cannot arise from capture on this one-key-per-region range. AI-driven skips resolve the operational turn once at apply, so the forecast-before-story for model-written battle or capture outcomes is not shown in advance. **Stages 1–3 are implemented**: zones of control, contact, engagements, Attack / Hold / Withdraw / Capture / Move, war opening with confirmation, supply / upkeep / readiness / manpower, 2–3 day captures with pauses and garrison assault, key-settlement and region control (controlled / contested), control rights and allied logistics access grants with allied supply draw. See [`../../analysis/contact-and-site-capture-spec.md`](../../analysis/contact-and-site-capture-spec.md), [`../../analysis/stage12-update.md`](../../analysis/stage12-update.md) and [`../../analysis/stage3-update.md`](../../analysis/stage3-update.md) for the slice status.

---

## Import

### Through the game UI

1. Open the game library → **Scenarios** → **Import Scenario**.
2. Pick [`tiny-planet-test-range.bundle.json`](tiny-planet-test-range.bundle.json) (embedded and complete: regions, cities, colours and world all inside the one file).
3. The card **Tiny Planet Test Range** appears under Your Scenarios with fronts and economy off. Choose **New Game**, pick **Redland** or **Blueland**, and start.

On the maintainer's live playtest server (3022) the scenario is already imported. For the `.15` release the server was restarted without losing saves and a fresh game **Tiny Planet - Captures & Control** (`tiny-planet-captures-control`) was created for this build; the earlier **Tiny Planet Test Range - Tuning Session** (`.14`) remains in the library. Old saves from before the key-settlement registry keep the Stage 1/2 behaviour (no operational control, supply inactive for them). Use the new `.15` game, or a new game you start yourself, to see captures and control.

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
| [`verification.json`](verification.json) | Full verification report: map geometry/areas/adjacency, region/city/marker/unit tables, payload and echelon expectations, key settlements and supply numbers (`supply` block), **Stage 3 capture/control/port-enclave/recapture checks (`stage3` block)**, isolated import/game results and all 40 checks. |
| [`../../analysis/test-range-scenario-build.mjs`](../../analysis/test-range-scenario-build.mjs) | The build + isolated verification script. |
| [`../../analysis/naval-echelon-ui/`](../../analysis/naval-echelon-ui/) | Real-browser evidence: default map view, carrier/arsenal/frigate/division cards, the deploy form's echelon/role/ship-class controls, the update notice and the report. |
| [`../../analysis/stage3-update.md`](../../analysis/stage3-update.md) | The Stage 3 write-up: captures, control rights, region control and allied access as implemented, the `2026-12-captures-and-control` notice and charter theme, catalog strings, verification/evidence and Stage 4+ gaps. |
| [`../../analysis/stage3-capture-ui/`](../../analysis/stage3-capture-ui/) | Real-browser evidence on this range (real UI): Capture-ready card, capture-target banner, **Declare war?** dialog with **Open war and capture**, capture order card, capturing card, progress ring map at Bluehaven, completion map, Supply drawer after capture (yield 360, manpower 13,200), and 390 px phone unit card and Supply drawer; 33/33 assertions across the Stage 3 evidence, 20 screenshots, 0 console errors, 0 AI requests. |
| [`../../analysis/contact-and-site-capture-spec.md`](../../analysis/contact-and-site-capture-spec.md) | Revision 5 design (control rights, supply/upkeep with the concrete test-range yields, unified theater command without individual commanders, shared fog of war with small radars, allied logistics access and naval formations) for the operational layer this range is built to tune. |

## Rebuild and verify

From the repo root:

```powershell
node analysis/test-range-scenario-build.mjs                # build bundle/source + isolated verify (port 3031)
node analysis/test-range-scenario-build.mjs --build-only   # rebuild bundle/source only
node analysis/test-range-scenario-build.mjs --verify-only  # verify the existing bundle
```

Verification (40 checks): bundle shape and metadata; economy off and fronts off with air/navies on; freeform 600 × 300 km projection, plain-sea background and custom map/city flags; Redland/Blueland only; MapFacts 5 regions (4 land + 1 sea), exact adjacency/owners/names, areas tiling the world rectangle, fingerprint `mf1-1ioz50t1m71mfk`; 4 cities and 2 ports; 46 distinct coordinates (min 5.85 km); 40 units (16 land + 24 ships, all twelve classes per side); every land echelon and maneuver class; every ship's HP and payload against capacity and exclusivity; served fields surviving server normalisation and client `normalizeWorldState`; zero wars/battlefields/pending orders; **4 key settlements (one per region, ids, owners, admin flags, coordinates) and `supplyRules` identical in bundle, served world and normalized world; starting stock 720/cap 720, manpower 8,500 / 7,500, daily yield 240 and daily upkeep 240 per side recomputed independently from the registry and checked against the contract**; **Stage 3 (7 checks, `stage3` block): initial control (4 regions controlled by their owners, none contested; 4 keys controller = sovereign = ownerCode); no capture keeps the 240 / 240, 720, 8,500 / 7,500 baseline; Redland captures Bluehaven (key controller Redland, `ownerCode`/sovereign still Blueland, `BLU-W` controlled by Redland); supply follows in the same tick (Redland 360 yield, 13,200 manpower; Blueland 120, 2,800); the economy-off world reconciles without crashing (4 keys, 4 regions, 2 port sites); Redland captures Bluehaven Harbour as an ordinary port enclave (port flips, key and region unchanged); Blueland recaptures Bluehaven (controller/owner restored, supply back to 240 / 240 and 8,500 / 7,500)**; isolated import, library listing, new game creation and served world flags. The isolated server and its temporary data directory are removed at the end.
