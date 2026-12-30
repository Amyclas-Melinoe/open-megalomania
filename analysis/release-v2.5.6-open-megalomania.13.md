**Public beta build of Open Megalomania**, based on Open Historia 2.5.6 (30 December 2026).

This build turns **the old fronts system off in Emutopia vs Kiwiland** — no battlefields, no automatic front call-ups, no War Room fronts, no narrative replacement — brings in **twelve warship classes with rated defences, hit points and tracked payloads**, adds **battalion / brigade / division echelons** to land formations, and adds **Tiny Planet Test Range**, a pure 600 × 300 km proving ground for the map-combat system now being built.

![Tiny Planet Test Range — default view](https://github.com/Amyclas-Melinoe/open-megalomania/blob/v2.5.6-open-megalomania.13/analysis/naval-echelon-ui/test-range-default-view.png)

## Highlights

### Fronts are off in Emutopia vs Kiwiland

- The scenario now carries **`fronts: { battlefields: false }`** (air and navies stay on). No battlefield opens by itself, no front troops are raised, no front orders are requested from the model, the War Room is hidden, no region flips and no land battle resolves automatically. There is deliberately **no narrative or event-only fallback** for fronts.
- The scenario starts at peace. A war is meant to begin only when an Attack or Capture order is issued — and land fighting is moving onto the map with real formations; that operational engine is designed in **specification revision 3**, not yet in this build. Until then, land, air and sea formations remain under the player's Move/Hold orders.
- **Automatic air strikes, sea battles/blockades and the War Room's aircraft/fleet tools run inside the front turn, so they are paused too.** Air and naval formations can still be deployed and moved, and their new classes/stats are tracked on the unit card.
- The AI skip prompt now explicitly tells the model that no front opens and not to write battlefields, fronts, front orders or land battle outcomes.
- Evidence: Emutopia scenario verification **47/47** (44 offline + 3 headless UI), including "fronts served off while air/navies stay on" and every starting formation's echelon/role surviving the server. A fresh game **Emutopia vs Kiwiland - Fronts Off** is in the playtest library; the existing active save was not reset and already inherits the switch (zero battlefields, zero wars). **Reload an open browser tab** to pick up the new feature settings and UI.

### Twelve ship classes, rated and tracked

- New deployable naval classes: **Queen Elizabeth-class aircraft carrier** (no aircraft), **guided-missile battleship / arsenal cruiser**, **Ticonderoga-style cruiser**, **air-defence / ASW destroyer**, **ASW frigate / limited-area air defence**, **diesel-electric attack submarine**, **diesel-electric cruise-missile submarine**, **conventional ballistic-missile submarine**, **fleet replenishment ship**, **UAV carrier / amphibious assault ship**, **helicopter carrier / amphibious assault ship**, and **landing ship, medium / LST**.
- Each class has **air-defence, missile-defence, anti-ship and anti-submarine ratings** (None / Bad / Meh / Good / Excellent → 0/25/50/75/100), **hit points**, supply need/carried, radar coverage, and tracked capacities for **air squadrons carried, ballistic-missile payload, cruise-missile payload and interceptor (AA/point-defence) payload**.
  - Carrier: HP 120, air squadrons 6, 72 Shahed-class drones, Excellent air defence/anti-ship, Good ASW, carries 50 supply.
  - Arsenal cruiser: HP 90, **36 ballistic OR 72 cruise** missiles (mutually exclusive), 4 Any interceptors, Excellent missile defence.
  - Ticonderoga-style cruiser: HP 55, **18 ballistic OR 36 cruise**, 3 Any interceptors; destroyer: HP 45, 2 SAM/Low interceptors, Excellent ASW; frigate: HP 32, 0.5 SAM-only interceptor; attack sub HP 24, cruise sub HP 28 with 18 cruise missiles, ballistic sub HP 34 with 18 ballistic missiles; replenishment ship HP 55 carries 50 supply; UAV carrier HP 65 with 4 squadrons + 72 Shahed drones; helicopter carrier HP 70 with 4 squadrons; LST HP 22.
- **Deploy them** from the Forces panel: choose Naval, pick any of the twelve classes (or leave it unclassified), and see that class's HP, ratings and default loadout before placing it. Ships start at full HP with their class fit — interceptors at capacity, cruise where the class carries it (otherwise ballistic), no air squadrons until aircraft are embarked.
- **Read them on the unit card**: class name, an HP current/max bar, all four ratings with colour bands, every payload row current/capacity (air squadrons, ballistic missiles, cruise missiles / Shahed drones, interceptors, plus the interceptor type) and the class note. Full table in `src/runtime/navalVessels.js` and the [slice write-up](fronts-off-fleets-and-test-range.md).
- Stats are data and tracking in this build; class-based sea combat is specified in rev 3 and not yet implemented.

### Battalions, brigades and divisions

- Land formations now carry an **echelon** — **battalion (weight 1), brigade (weight 3), division (weight 9)** in battalion-equivalents — and a **maneuver class**: infantry, irregular, armour, mechanized, artillery, garrison, air, naval.
- Deploy any land type as a battalion, brigade or division; infantry can be irregulars or mechanized, armour can be mechanized. Unit cards show a role chip such as `Brigade · Infantry`, `Division · Armour`, `Battalion · Irregular` or `Battalion · Mechanized`.
- Emutopia vs Kiwiland's starting formations now carry their roles: 1st Cassowary Guards and Auckland Rifles are brigades, Sunward Armoured Group an armoured brigade, the Cairns People's Guards irregular infantry, garrisons and air wing marked, and the three capital battalions explicit battalions.
- The rules helpers the operational engine will use are already in place: infantry/irregular **40 km** ZoC, armour/mechanized **60 km**, only those maneuver classes can capture sites. Existing saves are not retrofitted; new games and the test range get the fields.

### Tiny Planet Test Range — a pure tuning bed

- A new importable scenario with an **ultra-small 600 × 300 km freeform planet**, plain-sea background, **one elongated island** (≈ 460 × 57 km) split into **four land regions** — Redland West/East, Blueland West/East — and **Open Ocean** around it.
- **Four key settlements**: Redport and Redford (Redland; Redport the capital), Bluehaven and Bluestone (Blueland; Bluehaven the capital), plus Redport Harbour and Bluehaven Harbour.
- **40 formations**: 16 land (8 per side: infantry, irregular, armour, mechanized, artillery and garrison battalions, an infantry brigade and an armoured division) and **24 ships — all twelve classes for each side — in open water**.
- **No starting war; fronts off; economy off.** Redland (player default) and Blueland are the only playable nations. Map fingerprint `mf1-1ioz50t1m71mfk`.
- Verified **29/29** on an isolated server (map areas/adjacency, 46 distinct coordinates, every echelon and payload, all fields surviving server normalisation, zero wars/battlefields). Live playtest library has **Tiny Planet Test Range - Tuning Session** ready to open. Guide: [`scenarios/tiny-planet-test-range/README.md`](https://github.com/Amyclas-Melinoe/open-megalomania/blob/v2.5.6-open-megalomania.13/scenarios/tiny-planet-test-range/README.md).

### The operational design: specification revision 3

[`analysis/contact-and-site-capture-spec.md`](https://github.com/Amyclas-Melinoe/open-megalomania/blob/v2.5.6-open-megalomania.13/analysis/contact-and-site-capture-spec.md) is rewritten as **Revision 3** (759 lines): standalone map combat with no fronts engine; **region control through troops on the map holding key settlements**; wars opened at **Attack/Capture order issue**; **Withdraw / Break contact**; a **front-command mode** where a larger model can micromanage a sector and rotate formations on and off the line of contact; the full **naval sea-combat layer** (detection, one-day rounds, role matchups, salvo interception, damage/repair, supply/basing, land interaction); echelons; the Tiny Planet range; open tuning questions and an implementation slice plan. **None of the operational combat or naval-combat engine is implemented in this build** — this is the design the next slices build.

### Update notice

- The vault-door notice **“The front line goes quiet” / “Twelve hulls, three echelons, a tiny planet”** (`2026-12-fronts-off-and-fleets`) covers the fronts switch, ship classes, echelons and the test range. 79 additive catalog strings; desktop and 390 px phone screenshots in [`analysis/naval-echelon-ui/`](https://github.com/Amyclas-Melinoe/open-megalomania/tree/v2.5.6-open-megalomania.13/analysis/naval-echelon-ui).

## Verification

- **Full test suite: 9,315 tests — 9,311 pass, 0 fail, 2 skipped, 2 todo.**
- **Production build passes** (`npm run build`); entry `assets/index-DLY23NiR.js`.
- **Emutopia vs Kiwiland scenario: 47/47 checks** (44 offline + 3 headless UI) on an isolated server/data directory; fingerprint `mf1-1x1kghu1p8jiqa`; bundle 512,288 bytes.
- **Tiny Planet Test Range: 29/29 checks** on an isolated server; fingerprint `mf1-1ioz50t1m71mfk`; bundle 63,618 bytes.
- **Real-browser evidence: 27/27 assertions, 14 screenshots, 0 console errors, 0 AI provider requests** (`analysis/naval-echelon-ui/`): no War Room button in either fronts-off game, brigade role card, Forces deploy form with echelon/role selects and all 13 ship-class options, Arsenal and Carrier readouts, both notice pages + phone layout, Tiny Planet map and carrier/arsenal/frigate/division cards.
- **Live playtest server (3022):** serves the new build entry; both scenarios serve fronts off; active save `emutopia-vs-kiwiland-session-3` untouched; fresh games `emutopia-kiwiland-fronts-off` and `tiny-planet-test-range-session` created; old non-active fresh game replaced.

## Run it

This is a source build: no packaged Open Megalomania desktop installer or hosted website is published yet. The upstream Open Historia installers and website do not include these fork changes. `main` is this build.

```bash
git clone --branch v2.5.6-open-megalomania.13 https://github.com/Amyclas-Melinoe/open-megalomania.git
cd open-megalomania
npm ci --no-audit --no-fund
node scripts/fetch-map-assets.mjs
npm run build
node server/server.js
```

Open `http://localhost:3000`, go to **Scenarios**. **Emutopia vs Kiwiland** now runs with fronts off; **Tiny Planet Test Range** is the pure tuning range. Existing saves are not retrofitted — start a new game or use the maintainer's fresh playtest games. **Reload any open tab** after updating.

## Known limits

- **The new land-combat engine is not in this build.** With fronts off there is no automatic land fighting at all: no zone of control/contact, no Attack/Capture/Withdraw orders, no multi-unit battles, no site/key-settlement capture, no front-command rotation. They are designed in revision 3 and the next slices.
- **Ship stats and payloads are tracked, not yet used in combat.** Class-based sea combat, detection, salvo interception and damage are design only.
- **Air strikes, fleet battles/blockades and War Room aircraft/fleet tools are paused while fronts are off**, because they run inside the front turn. Air and naval formations can be deployed, inspected and moved.
- **No narrative replacement for fronts.** The model is told not to write battlefield results; the game does not invent them either.
- **Existing saves keep their old formations** (without echelon fields) and old scenario copy; new games get the new bundle. No current save has stale battlefields, but an old save that did would still show them frozen until cleaned.
- **Tiny Planet economy:** features are off with no economy definition; the client's world-rules normaliser names the inactive mode differently but nothing runs. Harmless.
- **Spec rev 3's defaults are proposals**, not commitments: attrition constants, frontage 9, reserve/support shares, push-back 20 km, withdraw 15 km/12 h/1.5× losses, capture timers, rotation policy thresholds and sea-combat formulas are listed as open tuning questions.
