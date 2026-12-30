<!-- Open Megalomania — modified fork of Open Historia, 2026-12-30. Licensed AGPL-3.0-or-later; see LICENSE. -->

# North-East Australia and the Cassowary Rebels

> **Open Megalomania fork document (modified 2026-12-30).** Part of a modified fork of Open Historia. The entire modified work is licensed under AGPL-3.0-or-later; see [LICENSE](../LICENSE).

This slice adds a fourth nation and region to the **Emutopia vs Kiwiland** scenario, and fills out the Australian cities with starting buildings:

1. **North-East Australia** is now a region on the map: the part of stock Queensland north of **−20.5°S** — Cape York, Cairns and Townsville — split off from Emutopia's Queensland.
2. **The Cassowary Rebels** are a fourth playable polity, shown in **yellow** (`#e8c62a`, RGB `[232, 198, 42]`), with **Cairns** as their capital.
3. **Cairns People's Guards**, an infantry battalion, starts at the rebel capital — the same treatment as the Canberra Capital Guards and Wellington City Rifles.
4. **Every Australian city starts with buildings**: Canberra gains federal offices, welfare and a power station (split out of New South Wales's existing capacities, so regional totals and Emutopia's first-tick figures are unchanged); Cairns and Townsville carry the rebels' offices, welfare, power and works.

The update ships in a new minor notice, **`2026-12-cassowary-rebels`** ("The Cassowary Rebels raise their flag", 2026-12-30, beta), with four player lines. The previous `2026-12-map-orders-and-countries` notice stays in the history as shipped.

---

## What changed

All scenario changes are in **`analysis/emutopia-scenario-build.mjs`**; the rebuilt bundle and source files live under `scenarios/emutopia-kiwiland/`.

### Region split and borders

- Stock Queensland (`AUS.7_1`, 14 polygons) is cut with `polygon-clipping`:
  - `CSW-NE` **North-East Australia** = intersection with the rectangle north of latitude **−20.5°** (9 polygons: the mainland north of the line plus its islands; ~540,000 km²).
  - `EMU-QLD` **Queensland** = difference (6 polygons, including the offshore rig's coast and Coral Vale Iron Mine).
- Result: **16 regions** — Emutopia 7, Kiwiland 5, Kaguland 3, Cassowary Rebels 1. All 16 are coastal.
- **15 land border pairs**: Emutopia 9 internal (unchanged), Kiwiland 3, Kaguland 1, and **2 cross-country** — the Cassowary front `CSW-NE`–`EMU-NT` and `CSW-NE`–`EMU-QLD`. `EMU-QLD` still borders `EMU-NT` and `EMU-SA` south of the cut, so Emutopia's internal adjacency stays at 9 pairs.
- Map fingerprint changes to **`mf1-1x1kghu1p8jiqa`** (old `mf1-1th1rpa0rw9la7`); the structural assertions and verification checks were updated for 16 regions, 15 border pairs and the two expected cross-country borders.

### Cassowary Rebels polity

- Added to `POLITIES`, `POLITY_ORDER`, `POLITY_DOCS`, `POLITY_OPTIONS` and therefore to `polityOverrides`, `regionOwnershipOverrides`, `ownerCodes` and the country picker. Code `CSW`; name **Cassowary Rebels**; aliases “Cassowary Free Front”, “Cassowary Republic”; colour **yellow** `#e8c62a` / `[232, 198, 42]`.
- `ownerCodes` becomes `["Cassowary Rebels", "Emutopia", "Kaguland", "Kiwiland"]`; the new-game picker lists **four** nations (Cassowary Rebels, Emutopia, Kaguland, Kiwiland), still without the stock 242-country list.
- Deliberately small breakaway economy (all values verified against the first engine tick):

| | Cassowary Rebels |
|---|---|
| Population | 480,000 |
| GDP per person | $4,500 |
| Treasury / tax rate | $180,000,000 / 12% |
| Stocks (metals / rare / parts / Oil-Gas) | 2,000 / 200 / 500 / 1,500 t |
| Equipment stock | 1 light-infantry battalion, 250 155 mm shells |
| Sites | 6: office 10, welfare 2, power 1, factory 1 |
| First tick | cost-centre 1,150; office workers 478,850; GDP $179,568,750; tax $21,548,250; payroll $237,187.50; treasury $201,311,062.50; population 480,720; welfare 100% |
| Power | 1,000 MWh produced / 160 consumed (offices 100 + welfare 60) / 840 discarded; static full load 185 MWh |
| Oil / Gas | 1,500 start − 20 power-plant fuel = **1,480** |

- The scenario description, `simulationRules`, `startingTimelineText`, Emutopia note and the README lore now describe the Cassowary breakaway state in North-East Australia rather than an insurgency in the Northern Territory.

### Capital, cities and starting buildings

**Cities** (`CITY_DEFS`, 17 → **19**):
- `cairns` — **Cairns**, region `CSW-NE`, population 170,000, tier 2, **capital** (star), `[145.77, −16.92]`.
- `townsville` — **Townsville**, region `CSW-NE`, population 195,000, tier 2, `[146.82, −19.26]`.
- Capitals are now Canberra, Wellington, Driftwood Landing and **Cairns**.

**Rebel sites** (6, all owner `Cassowary Rebels`, `region: CSW-NE`):

| Site | Type | Capacity | Coord |
|---|---|---|---|
| Cairns People's Offices | office | 6 | `145.70, −16.96` |
| Cairns People's Welfare | welfare | 1 | `145.64, −16.86` |
| Cairns Power Station | power | 1 | `145.74, −17.02` |
| Townsville People's Offices | office | 4 | `146.90, −19.32` |
| Townsville People's Welfare | welfare | 1 | `146.72, −19.21` |
| Townsville People's Works | factory | 1 | `146.70, −19.36` |

**Canberra buildings** — the existing New South Wales office/welfare/power capacities are split between Sydney and Canberra (capacity totals unchanged: office 96 + 34 = 130, welfare 21 + 5 = 26, power 1 + 1 = 2; factory 6 stays in Sydney):

| Site | Type | Capacity | Coord |
|---|---|---|---|
| Canberra Federal Offices | office | 34 | `149.02, −35.34` |
| Canberra Welfare | welfare | 5 | `149.26, −35.34` |
| Canberra Power Station | power | 1 | `148.98, −35.16` |

The result is that **all 10 Australian cities** (Perth, Darwin, Adelaide, Brisbane, Cairns, Townsville, Sydney, Canberra, Melbourne, Hobart) have at least one starting building within 150 km — every one of them in fact has an office district within 26 km. The other Australian cities already had their clusters (Swan River, Top End, Sunward Plains, Cassowary, Coral Vale, Verdant Bay, Tasmanian). Total sites: 58 → **67** (Emutopia 35, Kiwiland 18, Kaguland 8, Cassowary Rebels 6).

**Landmarks** (`LANDMARK_DEFS`, 14 → **16**; ports 7 → **8**):
- **Port of Cairns** — port, region `CSW-NE`, placed `145.86, −16.89`; gives the rebel region `hasPort`.
- **Cassowary Rebel HQ** — military hq, region `CSW-NE`, `145.45, −16.80`.
- **Cassowary Free Front Camp** moved from `EMU-NT` to `CSW-NE` at `145.32, −17.20`, with its note updated to the North-East Australian rainforest.
- **Camp Cassowary** stays in `EMU-NT` as the historical Emutopia base the Guards took their name from. `EMU-QLD` has no port marker (unchanged from before; Emutopia's ports remain in NSW, NT and WA).

**Starting formations** (`UNIT_DEFS`, 10 → **11**): **Cairns People's Guards** — `csw-cairns-guards`, infantry, owner `Cassowary Rebels`, at Cairns, placed `145.847, −16.883` (9.2 km from Cairns), composition “1 light infantry battalion”. Like the other two capital battalions it is ordinary movable infantry (not a garrison), so a player leading the rebels (or inspecting them as Emutopia) sees a real movable token.

**Coordinates and markers:** 67 sites + 16 landmarks = **83 markers**; 19 cities; 11 units; **113 placed features**, all distinct with minimum separation **1.589 km** (≥ 1.5 km). The two offshore rig markers are unchanged (still bound to `EMU-QLD` and `KAG-I`).

### Notice, catalog and tests

- `src/Game/GameUI/updates/notes.js` — new top minor notice `2026-12-cassowary-rebels` with title and four lines (North-East Australia in yellow; four playable nations; Cairns infantry battalion; Australian city buildings). `public/lang/catalog-en.json` grows 15,750 → **15,755** entries (+5), kept sorted and unique.
- Notice-ordering assertions updated in `constructionUi.test.js`, `industryUi.test.js`, `siteActions.test.js`, `countryEconomyLedger.test.js` and `mapOrdersUi.test.js`.
- `mapOrdersUi.test.js`: picker now expects four nations and checks `CSW-NE` ownership, yellow `[232, 198, 42]`/`#e8c62a`; capital-battalion test covers 11 formations, the Cairns battalion, the yellow-region check and the Australian-city-buildings check.
- Targeted tests after the change: **122/122 pass** (`mapOrdersUi`, `constructionUi`, `industryUi`, `siteActions`, `countryEconomyLedger`, `updateNotices`, `i18nCatalog`, `noGradients`, `newGameWorld`). Full `npm test` was not run.

---

## Verification

- `node analysis/emutopia-scenario-build.mjs --build-only` → bundle **511,544 bytes** (~500 KB), map `mf1-1x1kghu1p8jiqa`: **16 land regions (16 coastal, 15 land borders), 67 economy sites, 83 markers, 19 cities, 11 units**.
- Isolated full verification (port 3030, data `analysis/emutopia-verify-data`, `--verify-only --ui`): **45/45 checks pass = 42 offline + 3 headless UI**, `verification.json` rewritten.
  - Region/name/coastal checks: 16 regions; Emutopia 7, Kiwiland 5, Kaguland 3, Cassowary Rebels 1; all coastal; every polity has a port region (`CSW-NE` via Port of Cairns).
  - Border checks: only `CSW-NE|EMU-NT` and `CSW-NE|EMU-QLD` are cross-country; 15 total land adjacency pairs; expected adjacency matches.
  - New check: *“Cassowary Rebels hold North-East Australia as a yellow nation (CSW-NE, color #e8c62a), with Cairns as their capital”* — passes (colour `[232,198,42]`, capital list includes Cairns, Cairns city belongs to the rebels).
  - New check: *“every Australian city starts with at least one building nearby (within 150 km) …”* — passes for all 10 cities; nearest sites are Canberra Federal Offices 12.0 km from Canberra, Cairns People's Offices 8.7 km from Cairns, Townsville People's Offices 10.7 km from Townsville, and existing offices 6.6–25 km from the other seven.
  - Extended check: *“Emutopia, Kiwiland and the Cassowary Rebels each start with an infantry battalion at their capital (Canberra, Wellington, Cairns)”* — Canberra 15.2 km, Wellington 11.1 km, Cairns 9.2 km; all infantry.
  - New checks for the rebel economy: full-load electricity (1,000 MWh vs 185), site distribution (6 sites), first tick (figures above); electricity balance now includes rebels 1,000 / 160 / 840; Oil/Gas 1,480; stocks 2k / 200 / 500 / 1,480; equipment stock 1 battalion / 250 shells; zero bottlenecks and shortage-free flows for all four polities.
  - Updated checks: 67 token instances, 83 markers = 67 sites + 16 landmarks, 8 ports (including Port of Cairns in `CSW-NE`), 19 cities, 11 units, 113 placed features; capitals now include Cairns; picker check now four playable nations; port-region list includes `CSW-NE`; landmark checks cover `marker-port-cairns`, `marker-cassowary-rebel-hq` and the relocated `marker-cassowary-free-front-camp`.
  - Headless UI: 16 real regions render (including `CSW-NE` “North-East Australia”), engine-only 1-month skip completes, Ledger shows the tick and includes Cassowary Rebels, Construction drawer unchanged, 0 console errors. 14 UI screenshots refreshed, including new **`map-north-east-australia.png`** and updated `map-australia.png` / `map-world-view.png` showing the yellow rebel region; `ledger-emutopia.png` includes the new polity.
- Visual check of `map-australia.png` and `map-north-east-australia.png`: North-East Australia is yellow with the “CASSOWARY REBELS” region label; Cairns and Townsville offices/works markers and the Cairns People's Guards counter are visible; Queensland south of the cut remains Emutopia green.

## Playtest server state

- The updated scenario was imported into the live playtest server on **3022** in place through `PUT /api/scenarios/emutopia-kiwiland/import` (single scenario card, no duplicate), then a fresh game **`emutopia-playtest-northeast`** (“Emutopia vs Kiwiland - North-East Playtest”) was created and made active: 1 January 2016, Emutopia, 16-region world, **11 formations**, 0 orders.
- Existing saves are untouched: `emutopia-vs-kiwiland-session-2`, `emutopia-vs-kiwiland-session` and the archived `emutopia-playtest` keep their own 15-region / 10-unit worlds and still load. Reload the page (or pick the new game from the library) to see North-East Australia and the Cassowary Rebels.
- The isolated 3023/3030 verification server and its data were stopped/deleted; only the 3022 playtest server is running.

## Limits / notes

- **Existing saves are not retrofitted**: they keep their old map and order of battle; start a new game (or open the fresh playtest game) for North-East Australia and the Cassowary Rebels. If the player picks the Cassowary Rebels in the picker, the existing ownership rule gives them Move/Hold on their own tokens; the default Emutopia game sees them as a foreign yellow nation.
- The North-East border is a straight **−20.5° latitude cut** through stock Queensland (a clean, reproducible split of the coarse stock polygons), not a real state boundary; Cairns and Townsville sit inside it and Brisbane/Queensland's industrial cluster sits south of it.
- The Cassowary Rebels' 480,000 population and 6 sites are an authored, small economy; they have one factory that starts idle and no mines or rigs. They are playable and have a working ledger, but there is no bespoke AI faction behaviour beyond the existing generic polity/war systems.
- **Military formations remain flavour for the ledger**: starting battalions do not consume or produce equipment; the 155 mm shells in each stockpile are still ledger-only (not consumed by artillery fire, as noted in the previous slice).
- **Artillery/MLRS direction noted:** the owner confirmed that engine-side artillery auto-attack (closest enemy target, realistic ranges) is intended and that MLRS should follow artillery behaviour with a trade-off of higher burst firepower for a larger logistical footprint. That combat/logistics work is **not part of this scenario slice**; this slice changes only the Emutopia vs Kiwiland scenario content (regions, polity, cities, sites, landmarks, units, notice and docs).
- The earlier `map-picker-units-ui` evidence and its report remain a historical snapshot of the three-nation scenario; current verification is in `scenarios/emutopia-kiwiland/verification.json` and `scenarios/emutopia-kiwiland/ui/`.
