# Emutopia vs Kiwiland

A compact, self-contained fictional scenario for the modern industrial economy: **14 custom land regions**, **52 economy sites**, **14 authored cities**, **14 landmarks/features** and **8 named starting formations** on three invented landmasses, with no Earth names or region ids.

> **Five years. Two rivals. One contested archipelago.**
>
> 27,801,023 Emus. $2,099B GDP. $167B military.
>
> 5,358,100 Kiwis. $312B GDP. $31B military.
>
> A five-year arms race over Kaguland, with a Cassowary insurgency simmering in the Ember Highlands.

- **Player country:** Emutopia
- **Start date:** 1 January 2016 (`2016-01-01`, round 1)
- **Economy:** `constrained` mode, `engine-only` plan — time skips run the engine ledger natively and need **no AI provider**
- **Accent colour:** `#3f9e8c` (flat)
- **Bundle:** [`emutopia-kiwiland.bundle.json`](emutopia-kiwiland.bundle.json) (~153 KB, `open-historia-scenario-bundle/2`)

---

## Import

### Through the game UI

1. Open the game library (main menu).
2. Go to **Scenarios**.
3. Open the Scenarios menu and choose **Import Scenario**.
4. Pick [`emutopia-kiwiland.bundle.json`](emutopia-kiwiland.bundle.json). It is embedded and complete: geometry, cities, colours, world, economy definition and markers all travel inside the one file.
5. The card **Emutopia vs Kiwiland** appears under Your Scenarios (with the economy feature already on). Choose **New Game**.
6. Pick **Emutopia** as the country you lead (it is the scenario default) and start. A new game starts on its own clock at 1 January 2016.

### Through the API (isolated servers / scripts)

```powershell
$env:PORT = "3022"
$env:OH_DATA_DIR = "C:\Python\Open Megalomania\analysis\emutopia-data"
node server/server.js
```

```js
// POST the bundle, then create a game from it (the same calls the UI makes)
const bundle = JSON.parse(fs.readFileSync("scenarios/emutopia-kiwiland/emutopia-kiwiland.bundle.json", "utf8"));
const imported = await (await fetch("http://127.0.0.1:3022/api/scenarios/import", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bundle),
})).json();
const game = await (await fetch("http://127.0.0.1:3022/api/games", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ scenarioId: imported.scenario.id, id: "emutopia-session", name: "Emutopia vs Kiwiland Session", setActive: true }),
})).json();
```

> Never point the build/verify script at a live save or at ports 3000/3021. The shipped script uses its own data directory (`analysis/emutopia-data` outside the repo) and port **3022**.

---

## The world

Three separate landmasses in an anonymous ocean; every region is coastal and every border between neighbours is vertex-exact in lon/lat (Mercator default), so MapFacts land adjacency and coast/port detection work.

| Country | Regions | Region ids and names |
|---|---|---|
| **Emutopia** (larger continent) | 6 | `EMU-01` Cassowary Coast, `EMU-02` Coral Vale, `EMU-03` Verdant Bay, `EMU-04` Ember Highlands, `EMU-05` Sunward Plains, `EMU-06` Tidewater Reach |
| **Kiwiland** (two smaller islands) | 5 | `KIW-01` Kauri Sound, `KIW-02` Fernmark, `KIW-03` Harbour Fern (north island); `KIW-04` Mount Kettle, `KIW-05` Willowmere (south island) |
| **Kaguland** (contested island) | 3 | `KAG-01` Driftwood Landing, `KAG-02` Mango Cay, `KAG-03` Reefwatch |

Map fingerprint: `mf1-048pce211ktmsc` (14 land regions, 14 coastal, 12 land border pairs, no cross-country land borders).

**Capitals and cities** (`cities.geojson`, 14 cities; capitals carry `capital: "primary"` and a star): Cassowary City, Coral Vale, Verdant Bay, Ember Falls, Sunward, Tidewater; Kauri Haven, Fernmark, Harbour Fern, Kettle Downs, Willowmere; Driftwood Landing, Mango Cay, Reefwatch.

**Landmarks** (`world.markers`, 14 features besides the economy sites): **Camp Cassowary** and the **Cassowary Free Front Camp** (Cassowary insurgency), the **Kiwiland High Commission** in Cassowary City, **Kiwiland Defence HQ**, the **Cassowary Airfield** and **Fernmark Airfield**, **Mount Kettle Radar**, **Coral Vale Shipyard**, and five ports: **Port Ember**, **Port Sunward**, **Kauri Haven Port**, **Driftwood Landing Port** and **Mango Cay Jetty**. Ports sit inside their regions so MapFacts marks those regions `hasPort`.

**Starting formations** (`world.units`, flavour only — the ledger does not consume them): 1st Cassowary Guards, Sunward Armoured Group, Port Ember Garrison; Kauri Sound Rifles, Fernmark Border Watch, Kettle Air Wing; Driftwood Volunteers, Mango Cay Home Guard.

---

## Starting position (1 January 2016)

| | **Emutopia** (player) | **Kiwiland** | **Kaguland** |
|---|---|---|---|
| Population | 27,801,023 | 5,358,100 | 1,200,000 |
| GDP per person | $75,500 | $58,200 | $4,000 |
| Annual GDP (approx.) | $2,099B | $312B | $4.8B |
| Treasury | $60.0B | $12.0B | $0.4B |
| Tax rate | 28% | 28% | 15% |
| Office capacity (housing) | 570 → 28,500,000 | 112 → 5,600,000 | 2 → 100,000 |
| Welfare capacity (coverage) | 112 → 28,000,000 | 22 → 5,500,000 | 3 → 750,000 |
| Power capacity | 11 → 11,000 MWh | 3 → 3,000 MWh | 1 → 1,000 MWh |
| Full-load electricity demand | 10,010 MWh | 2,070 MWh | 150 MWh |
| Factories (IC/day) | 3 sites → 22 | 2 sites → 6 | 1 site → 1 |
| Metal mines | 3 sites → capacity 5 | 1 site → capacity 1 | — |
| Rare-materials mine | 1 site → capacity 1 | 1 site → capacity 1 | — |
| Oil/gas fields | 3 sites → capacity 3 | 1 site → capacity 1 | 1 site → capacity 0.5 |
| Economy sites total | **27** | **17** | **8** |
| Stocks (metals / rare / parts / fuel) | 400k / 40k / 60k / 100k t | 120k / 12k / 20k / 30k t | 5k / 500 / 1k / 3k t |
| Equipment stock | 3 light-infantry battalions, 2 MBT battalions, 12,000 155 mm shells, 18 Cruise Gen 2 | 2 light-infantry battalions, 4,000 155 mm shells | 1 light-infantry battalion, 500 155 mm shells |

Every site is an economy token in `economyDefinition.tokens.instances` **and** a map marker carrying `regionId` + `economySite: { tokenId, type, capacity, reserve?, label }`, at distinct coordinates inside its region. Buildings (office, welfare, factory, power) carry an explicit owner; mines and oil/gas fields follow the land they sit on. The scenario world carries `economyDefinition` and `worldRules`, **not** runtime `world.economy`, and pre-seeds **no** production lines or construction projects.

Power is sized so a full load is covered: Emutopia's 11 power capacity makes 11,000 MWh against 10,010 MWh if every site ran flat out (offices 5,700 + welfare 3,360 + factories 550 + mines 310 + oil 90); Kiwiland 3,000 vs 2,070; Kaguland 1,000 vs 150.

### First month (2016-01-01 → 2016-01-31, one 30-day tick), engine-only

| | **Emutopia** | **Kiwiland** | **Kaguland** |
|---|---|---|---|
| GDP (monthly) | $174,541,673,875 | $25,928,585,000 | $33,333,333.33 |
| Tax revenue | $48,871,668,685 | $7,260,003,800 | $5,000,000 |
| Payroll | $205,202,708.33 | $32,010,000 | $316,250 |
| Treasury after tick | $108,666,465,976.67 | $19,227,993,800 | $404,683,750 |
| Population after tick | 27,842,724.53 (housing 28.5M) | 5,366,137.15 (housing 5.6M) | 1,200,000 (housing caps growth at 100k) |
| Welfare coverage | 100% (28,000,000 covered) | 100% (5,500,000 covered) | 62.5% (750,000 covered) |
| Office workers / cost-centre workers | 27,741,723 / 59,300 | 5,346,100 / 12,000 | 100,000 / 1,725 |
| Electricity produced / consumed / spare | 11,000 / 9,460 / 1,540 MWh | 3,000 / 1,920 / 1,080 MWh | 1,000 / 125 / 875 MWh |
| Factory IC used | 0 of 22 (no lines yet) | 0 of 6 | 0 of 1 |
| Bottlenecks / ledger events | 0 / 0 | 0 / 0 | 0 / 0 |

After one month Emutopia's stocks are 425,000 t metals, 40,500 t rare materials, 60,000 t parts and 114,780 t fuel; Kiwiland's are 125,000 / 12,500 / 20,000 / 34,940; Kaguland's are 5,000 / 500 / 1,000 / 5,480. Kaguland is deliberately a minor economy: its two offices house 100,000 people, so it produces a small GDP, covers 750,000 people with welfare and does not grow until more offices are built.

---

## How to play

The ledger is **constrained** and **engine-only**: the engine owns production, payroll, tax and welfare, and time skips are computed natively (no AI calls, no API key needed). A 30-day month is one tick; orders apply on the next tick.

### Time skip
Open **Timeline** (top right) and pick a length — **1 month** is exactly one 30-day ledger tick (`1/1/2016 → 1/31/2016`). With the economy feature on and no model configured, the skip runs the engine-only branch: the ledger state is created if absent, the month is forecast and committed once, and the calendar and events update. You can also use the custom length + **Go**, or **Auto-jump**.

### Ledger
The **Ledger** drawer (book icon, right edge) is read-only: treasury, revenue, spending, workforce & payroll (GDP monthly, tax revenue, office/cost-centre workers, unemployed), welfare (coverage, housing, growth), factory pool, production lines, equipment stock, stocks & demand, economy sites and bottlenecks. After the first skip it shows `Ticks 1`, `Last tick 2016-01-31` and the figures above.

### Industry drawer — production lines and tax rate
Open **Industry** (gear/factory icon, above Construction) to run your factories:

- **Factory pool:** total IC/day (Emutopia 22, Kiwiland 6, Kaguland 1), how much production lines and construction each take, spare IC/day, workers and last-tick use. Production lines and construction projects share the same pool.
- **Start a production line:** choose one of the 90 equipment items in the modern catalog (grouped by category, showing IC-days per unit, inputs per unit, manpower and issue size) and an IC/day allocation. The line ramps efficiency (50% start, +8 points per tick), consumes metals/rare materials/parts/fuel as it works, and delivers its first unit when enough IC-days have accumulated (serial progress is banked). For example, a **parts** line at 2 IC/day (0.5 IC-days per tonne) yields about 79 t in its first month after the efficiency ramp, and a **cruise-2** line at 2 IC/day starts producing missiles in the first month.
- **Update** an existing line's IC/day, **Change product** (retools over 2 ticks, efficiency resets), or **Cancel line**. Orders queue and apply on the next tick; queued orders can be withdrawn.
- **Tax rate:** set a percentage (0–100%) and apply. Emutopia and Kiwiland start at 28%, Kaguland at 15%. Higher tax funds payroll but reduces private take; the ledger shows current and projected revenue. Tax is on GDP × rate, with no double-count; payroll is the only modern spending line and is funded from treasury + tax revenue, with borrowing headroom if needed.
- **Queued industry orders** are listed separately from construction orders.

### Construction drawer — build, expand and retool sites
Open **Construction** (hammer icon, right edge) to grow capacity through the factory pool:

- **Build a new site:** pick a type (office, welfare, factory, power plant, metal mine, rare-materials mine, oil/gas field), a region, capacity, IC/day and an optional label. The recipe fixes IC-days and materials per capacity (e.g. a factory costs 100 IC-days and 1,200 t metals + 40 t rare + 100 t parts per capacity; an office costs 1,000 IC-days); you only pay in IC-days, materials and workers, not cash up front.
- **Expand or retool an owned existing site:** expand adds capacity to an existing token; retool changes its type and capacity. Both are queued as construction projects sharing the factory pool with production lines; completion events are written to the timeline and the site keeps its token id.
- Active projects show progress, efficiency, allocated IC/day and last-tick inputs/workers; you can **Update**, **Pause/Resume** or **Cancel** them. Cancelling leaves an expanded/retooled target untouched and refunds nothing.
- Construction only advances when factories are staffed and funded; a new site starts producing on the tick after it completes.

### A simple opening for Emutopia
1. Open **Industry** and start a **parts** line at 2 IC/day and a **cruise-2** line at 2 IC/day (or a destroyer/frigate line if you want a long naval programme). Leave at least a few IC/day spare for construction.
2. Open **Construction** and order a factory expansion, a new office district in a region you want to grow, or a power plant if you plan new mines.
3. Skip **1 month** on the Timeline and read the Ledger: GDP, tax, payroll, welfare coverage, stocks and bottlenecks.
4. Raise or lower the tax rate if payroll or treasury becomes tight; fund more offices to raise housing and GDP; fund welfare to raise coverage and growth (base growth 0.05%/month + 0.1% × welfare coverage).

A complete five-month opening verified through the real UI — Parts at 4 IC/day and SAM Interceptor at 8 IC/day, tax 28% → 32%, Cassowary Shipyard expanded by +1, then Cassowary Shelf Gas retooled from oilfield to metal mine at 2→10 IC/day — is recorded with screenshots and figures in [playable-modern-followups.md §7.2](../../analysis/playable-modern-followups.md). The Industry drawer and the Construction expand/retool controls are part of this branch/build; the real-UI evidence lives in [analysis/playable-modern-ui/](../../analysis/playable-modern-ui/).

### Notes and limitations
- The map is a fictional overlay on the built-in unlabelled ocean-relief basemap: no Earth labels or stock cities are drawn (`customRegions: true`, `customCities: true`), but Earth's coastlines remain visible underneath. Change the basemap/background if you want a pure fictional sea.
- The first tick records **zero bottlenecks**: offices, welfare, power and mines run at full capacity, welfare covers the whole population in Emutopia and Kiwiland, and Kaguland's welfare sites run at full installed capacity (covering 750k of 1.2M people).
- **Mines and oil/gas fields follow the land.** Their owner is resolved on the first tick, so they enter the Construction expand/retool picker from month two onward; buildings (offices, welfare, power plants, factories) are available immediately. This folder ships scenario data, verification and scenario-level UI screenshots; the full player-UI playthrough is in [analysis/playable-modern-ui/](../../analysis/playable-modern-ui/).
- A retooled site starts producing on the tick after its retool completes; on the completion tick its output reads 0.
- This scenario is not the default Modern Day map and is not hardcoded into the engine or ledger.

---

## Folder contents

| Path | What it is |
|---|---|
| [`emutopia-kiwiland.bundle.json`](emutopia-kiwiland.bundle.json) | The importable scenario bundle (`open-historia-scenario-bundle/2`): embedded `regionsGeojson`, `citiesGeojson`, `colors`, plus world (economy definition, markers, units, region types), game and scenario metadata. |
| [`source/`](source) | The same authored pieces written out separately for review: `scenario.json`, `game.json`, `colors.json`, `world.json`, `regions.geojson`, `cities.geojson`. Regenerated by the build script. |
| [`verification.json`](verification.json) | Full verification report: bundle facts, map fingerprint/adjacency/coasts, site distribution and power balance, isolated import/game/runtime results, first-tick metrics, checks and limitations, headless UI evidence. |
| [`ui/`](ui) | Screenshots from the headless scenario UI probe (library card, custom map views, Industry and Construction drawers, ledger after the engine-only skip). |
| [`../../analysis/emutopia-scenario-build.mjs`](../../analysis/emutopia-scenario-build.mjs) | The self-contained build + verify script. The identical workspace copy lives at `C:/Python/Open Megalomania/analysis/emutopia-scenario-build.mjs`. |
| [`../../analysis/playable-modern-ui/`](../../analysis/playable-modern-ui/) | Real-UI evidence of the full Emutopia playable loop: production lines, tax, expand/retool with completion events, Ledger, events panel and phone layouts (from [`playable-modern-ui-shot.mjs`](../../analysis/playable-modern-ui-shot.mjs)). |

## Rebuild and verify

From `C:/Python/Open Megalomania` (workspace copy) or from the repo root (repo copy):

```powershell
node analysis/emutopia-scenario-build.mjs                # build bundle + isolated verification (port 3022)
node analysis/emutopia-scenario-build.mjs --build-only   # rebuild bundle/source only
node analysis/emutopia-scenario-build.mjs --verify-only  # verify the existing bundle
node analysis/emutopia-scenario-build.mjs --ui           # also run the headless Chrome UI probe (screenshots in ui/)
```

The script never reads the live save: it copies `open-megalomania/server/data` into `C:/Python/Open Megalomania/analysis/emutopia-data` omitting `ai-secrets.json`, logs, agent and games, starts its own server on `127.0.0.1:3022`, imports the bundle, creates `emutopia-session`, checks the served region/city/colour assets and recomputed fingerprint against `economyDefinition.mapFingerprint`, then forecasts and commits one engine-only month offline and asserts the exact first-tick figures above. It stops the server before returning unless `--keep-server` is passed.
