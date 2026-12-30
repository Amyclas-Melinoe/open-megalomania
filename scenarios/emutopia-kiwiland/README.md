# Emutopia vs Kiwiland

A compact, self-contained modern-economy scenario on **real geography**: **Emutopia is Australia**, **Kiwiland is New Zealand**, **Kaguland is New Caledonia**, and **North-East Australia** is a breakaway state held by the **Cassowary Rebels** — **16 regions**, **67 economy sites** (including **5 onshore/offshore oil & gas rigs**), **19 authored cities**, **16 landmarks/ports** and **11 named starting formations** (including an infantry battalion at each rival capital and at Cairns).

> **Five years. Two rivals. One contested archipelago — and a rebellion in the north-east.**
>
> 27,801,023 Emus. $2,099B GDP. $167B military.
>
> 5,358,100 Kiwis. $312B GDP. $31B military.
>
> 480,000 Cassowary Rebels. A breakaway state in North-East Australia.
>
> A five-year arms race over Kaguland, while the Cassowary Rebels hold the north-east.

- **Player country:** Emutopia
- **Start date:** 1 January 2016 (`2016-01-01`, round 1)
- **Economy:** `constrained` mode, `engine-only` plan — time skips run the engine ledger natively and need **no AI provider**
- **Wars:** land **fronts are off** (`fronts.battlefields = false`; air units and navies stay on) — the scenario starts at peace; **war begins only when you order an Attack on another country's formation and confirm it**, and land fighting now resolves on the map (zones of control, contact, engagements, Attack / Hold / Withdraw / Move)
- **Supply (Stages 2–3):** **19 key settlements** (all 19 cities) and `world.supplyRules = { version: 1, startingStockMultiplier: 3 }`; starting daily yield / upkeep / stock / manpower are **752 / 88 / 2256 / 171,000** (Emutopia), **304 / 55 / 912 / 29,400** (Kiwiland), **125 / 15 / 375 / 2,600** (Kaguland), **87 / 8 / 261 / 3,650** (Cassowary Rebels); see [Supply at the start](#supply-at-the-start-stage-2). After a capture the yields, facilities and manpower follow the controller
- **Captures, control and allies (Stage 3):** **Capture** orders take hostile settlements, economy sites and ports (48 h of unopposed progress, or a 72 h assault on a garrison within 10 km; an enemy zone, a garrison against an automatic job or an active battle pauses it, with progress kept and the clock showing three days while paused); capturing a **key settlement** changes its controller, all keys make a region **controlled**, split keys make it **contested**, and **sovereignty never changes**. **67 economy sites + 8 ports** are ordinary capturable sites beside the 19 keys. Allied access (ports, airfields, depots, supply with a 0–500 SP/day allowance) can be granted to a friendly power; the host keeps control and can revoke
- **Accent colour:** `#3f9e8c` (flat)
- **Bundle:** [`emutopia-kiwiland.bundle.json`](emutopia-kiwiland.bundle.json) (519,496 bytes, `open-historia-scenario-bundle/2`)
- **Map fingerprint:** `mf1-1x1kghu1p8jiqa` (16 coastal land regions, 15 land border pairs, 2 of them the Cassowary front)

---

## Import

### Through the game UI

1. Open the game library (main menu).
2. Go to **Scenarios**.
3. Open the Scenarios menu and choose **Import Scenario**.
4. Pick [`emutopia-kiwiland.bundle.json`](emutopia-kiwiland.bundle.json). It is embedded and complete: geometry, cities, colours, world, economy definition and markers all travel inside the one file.
5. The card **Emutopia vs Kiwiland** appears under Your Scenarios (with the economy feature already on). Choose **New Game**.
6. Pick **Emutopia** as the country you lead (it is the scenario default) and start. The picker offers only the scenario's four nations — Emutopia, Kiwiland, Kaguland and the Cassowary Rebels — so the stock 242-country list never appears. A new game starts on its own clock at 1 January 2016.

> **On the maintainer's live playtest server (3022)** the `.15` release was published without losing saves and a fresh game **Emutopia vs Kiwiland - Captures & Control** (`emutopia-kiwiland-captures-control`) was created for this build. The `.14` games remain in the library; old saves from before the key-settlement registry keep their Stage 1/2 behaviour (no operational control, supply inactive for them). Use the new `.15` game, or a new game you start yourself, to see captures and control.

### Through the API (isolated servers / scripts)

```powershell
$env:PORT = "3030"
$env:OH_DATA_DIR = "C:\Python\Open Megalomania\analysis\emutopia-verify-data"
node server/server.js
```

```js
// POST the bundle, then create a game from it (the same calls the UI makes)
const bundle = JSON.parse(fs.readFileSync("scenarios/emutopia-kiwiland/emutopia-kiwiland.bundle.json", "utf8"));
const imported = await (await fetch("http://127.0.0.1:3030/api/scenarios/import", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bundle),
})).json();
const game = await (await fetch("http://127.0.0.1:3030/api/games", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ scenarioId: imported.scenario.id, id: "emutopia-session", name: "Emutopia vs Kiwiland Session", setActive: true }),
})).json();
```

> Never point the build/verify script at a live save, the live playtest server on port 3022 or `analysis/emutopia-data`. The shipped script isolates itself on port **3030** with its own copy of `server/data` in `analysis/emutopia-verify-data` outside the repo; it stops the server when it finishes (the data dir is kept).

---

## The world

Real Australia, New Zealand and New Caledonia geometry is extracted from the stock region polygons in `server/data/scenarios/default/regions.geojson` (owner/gid0 `AUS`, `NZL`, `NCL`) and merged with **`polygon-clipping`**. Stock Queensland (`AUS.7_1`) is split at latitude **−20.5°**: north of the line is the Cassowary Rebels' **North-East Australia** (Cape York, Cairns and Townsville), and the rest stays Emutopia's **Queensland**. Stock areas dropped: `AUS.1_1` (Ashmore and Cartier Islands), `AUS.3_1` (Coral Sea Islands), `NZL.4_1` (Chatham Islands), `NZL.10_1` (Northern Islands), `NZL.13_1` (Southern Islands). Holes and islands in the stock geometry are kept; every region is `typeId: "coastal"`.

| Country | Regions | Region ids, names and stock sources |
|---|---|---|
| **Emutopia** (Australia) | 7 | `EMU-WA` Western Australia (`AUS.11_1`); `EMU-NT` Northern Territory (`AUS.6_1`); `EMU-SA` South Australia (`AUS.8_1`); `EMU-QLD` Queensland (`AUS.7_1`); `EMU-NSW` New South Wales (`AUS.5_1` + `AUS.2_1` ACT + `AUS.4_1` Jervis Bay); `EMU-VIC` Victoria (`AUS.10_1`); `EMU-TAS` Tasmania (`AUS.9_1`) |
| **Cassowary Rebels** (North-East Australia) | 1 | `CSW-NE` North-East Australia (the part of `AUS.7_1` north of −20.5°) |
| **Kiwiland** (New Zealand) | 5 | `KIW-NA` Northland – Auckland (`NZL.11_1` + `NZL.1_1`); `KIW-WB` Waikato – Bay of Plenty (`NZL.17_1` + `NZL.2_1` + `NZL.5_1`); `KIW-LN` Taranaki – Wellington (`NZL.15_1` + `NZL.7_1` + `NZL.6_1` + `NZL.18_1`); `KIW-CS` Canterbury – West Coast (`NZL.16_1` + `NZL.9_1` + `NZL.8_1` + `NZL.19_1` + `NZL.3_1`); `KIW-SL` Otago – Southland (`NZL.12_1` + `NZL.14_1`) |
| **Kaguland** (New Caledonia) | 3 | `KAG-N` Nord (Driftwood Landing) (`NCL.2_1`); `KAG-S` Sud (Reefwatch) (`NCL.3_1`); `KAG-I` Kagu Isles (`NCL.1_1`) |

Map fingerprint: **`mf1-1x1kghu1p8jiqa`** — 16 land regions, all 16 coastal (`typeId: "coastal"`), 15 land border pairs: 13 within countries and the 2-border Cassowary front.

**Land borders (15 pairs):** Emutopia 9 internal — WA–NT, WA–SA, NT–SA, NT–QLD, SA–QLD, SA–NSW, SA–VIC, QLD–NSW, NSW–VIC (Tasmania is an island); Kiwiland 3 — KIW-NA–KIW-WB, KIW-WB–KIW-LN, KIW-CS–KIW-SL (North and South Islands are separate); Kaguland 1 — KAG-N–KAG-S (Kagu Isles is separate); **cross-country 2** — `CSW-NE`–`EMU-NT` and `CSW-NE`–`EMU-QLD`, the Cassowary front. NSW's ACT/Jervis Bay hole is filled by the union into one polygon; Canterbury – West Coast keeps its holes/islands (2 polygons, the first with 4 rings); North-East Australia has 9 polygons (the mainland north of the line plus its islands) and Queensland 6.

**Cities** (`cities.geojson`, 19 cities at real locations; capitals carry `capital: "primary"` and a star):

- Emutopia: **Perth, Darwin, Adelaide, Brisbane, Sydney, Canberra** (capital), **Melbourne, Hobart**
- Cassowary Rebels: **Cairns** (capital), **Townsville**
- Kiwiland: **Auckland, Hamilton, Tauranga, Wellington** (capital), **Christchurch, Dunedin**
- Kaguland: **Driftwood Landing** (capital), **Reefwatch, Port Kagu**

**Landmarks** (`world.markers`, 16 features besides the economy sites; 8 are ports): **Camp Cassowary** in the Northern Territory (the base the Cassowary Guards took their name from), the **Cassowary Free Front Camp** and **Cassowary Rebel HQ** in North-East Australia, the **Cassowary Airfield**, **Kiwiland Defence HQ** (Wellington), **Canterbury Airfield**, **Mount Kettle Radar**, **Reefwatch Lookout**, and eight ports: **Port of Darwin**, **Port Hedland**, **Port Jackson**, **Port of Cairns** (rebel-held), **Port of Auckland**, **Port of Wellington**, **Driftwood Landing Port** and **Kagu Anchorage**. Every port marker sits inside its region, so MapFacts marks those regions `hasPort`.

**Starting formations** (`world.units`, 11, flavour only — the ledger does not consume them): 1st Cassowary Guards (brigade, near Darwin/Katherine), **Canberra Capital Guards** (Emutopia's capital infantry battalion at Canberra), Sunward Armoured Group (armoured brigade, near Adelaide), Coral Sea Fleet (Sydney); Auckland Rifles (brigade), **Wellington City Rifles** (Kiwiland's capital infantry battalion at Wellington), Wellington Guards (garrison), Southern Air Wing (air, Christchurch); **Cairns People's Guards** (the Cassowary Rebels' capital battalion at Cairns, irregular infantry); Driftwood Volunteers (battalion), Kagu Home Guard (garrison). Every unit sits near its anchor city, inside the region and clear of every site. All three capital battalions are ordinary `infantry` formations (not `garrison`), so the player can select them and order them to Move from the first turn. Land formations carry an `echelon` (`battalion` weight 1, `brigade` weight 3, `division` weight 9) and a `maneuverClass` (`infantry`, `irregular`, `armour`, `mechanized`, `artillery`, `garrison`, `air`); the brigades are 3-battalion formations and the Cassowary guards count as irregular infantry for zone-of-control and capture rules.

**Markers and coordinates:** 83 markers = 67 economy sites + 16 landmarks. Every site has an authored marker with `regionId` and an `economySite` binding (`tokenId`, `type`, `capacity`, `reserve?`, `label`). The two **offshore rig** markers (Cassowary Shelf Gas, Reefwatch Offshore Rig) sit just offshore — outside all land, about 28 km and 9 km from their bound coast — but carry `regionId: "EMU-QLD"` / `"KAG-I"` matching their token. All other markers, all 19 cities and all 11 units are inside their regions; every site, landmark, city and unit coordinate is distinct (minimum separation ~1.6 km). Every Australian city (Perth, Darwin, Adelaide, Brisbane, Cairns, Townsville, Sydney, Canberra, Melbourne, Hobart) has at least one starting building within 150 km: the NSW office/welfare/power capacity is split between Sydney and Canberra, and Cairns and Townsville carry the rebel sites.

---

## Starting position (1 January 2016)

| | **Emutopia** (player) | **Kiwiland** | **Kaguland** | **Cassowary Rebels** |
|---|---|---|---|---|
| Population | 27,801,023 | 5,358,100 | 1,200,000 | 480,000 |
| GDP per person | $75,500 | $58,200 | $4,000 | $4,500 |
| Annual GDP (approx.) | $2,099B | $312B | $4.8B | $2.16B |
| Treasury | $60.0B | $12.0B | $0.4B | $0.18B |
| Tax rate | 28% | 28% | 15% | 12% |
| Office capacity (housing) | 570 → 28,500,000 | 112 → 5,600,000 | 2 → 100,000 | 10 → 500,000 |
| Welfare capacity (coverage) | 112 → 28,000,000 | 22 → 5,500,000 | 3 → 750,000 | 2 → 500,000 |
| Power capacity | 11 → 11,000 MWh | 3 → 3,000 MWh | 1 → 1,000 MWh | 1 → 1,000 MWh |
| Full-load electricity demand (with rigs) | 10,020 MWh | 2,070 MWh | 155 MWh | 185 MWh |
| Factories (IC/day) | 3 sites → 22 | 2 sites → 6 | 1 site → 1 | 1 site → 1 |
| Metal mines | 4 sites → capacity 5 | 1 site → capacity 1 | — | — |
| Rare-materials mine | 1 site → capacity 1 | 1 site → capacity 1 | — | — |
| Oil & gas rigs | 2 onshore (WA, SA) + 1 offshore (QLD) → capacity 3 | 1 onshore (Taranaki) → capacity 1 | 1 offshore (Kagu Isles) → capacity 0.5 | — |
| Economy sites total | **35** | **18** | **8** | **6** |
| Stocks (metals / rare / parts / Oil-Gas) | 400k / 40k / 60k / 100k t | 120k / 12k / 20k / 30k t | 5k / 500 / 1k / 3k t | 2k / 200 / 500 / 1.5k t |
| Equipment stock | 3 light-infantry battalions, 2 MBT battalions, 12,000 155 mm shells, 18 Cruise Gen 2 | 2 light-infantry battalions, 4,000 155 mm shells | 1 light-infantry battalion, 500 155 mm shells | 1 light-infantry battalion, 250 155 mm shells |

### Supply at the start (Stage 2)

All **19 cities** are **key settlements** (one array per region under `world.keySettlements`, ids `key-<cityId>`, `ownerCode` from the region owner, 13 of them administrative), and `world.supplyRules` is `{ version: 1, startingStockMultiplier: 3 }` — the stock formula and default rules, with no overrides. The build script recomputes the figures below independently from the registry and the economy definition and checks them on the bundle world, the served fresh-game world and the client-normalised world (see the `supply` block of [`verification.json`](verification.json)).

| | **Emutopia** | **Kiwiland** | **Kaguland** | **Cassowary Rebels** |
|---|---|---|---|---|
| Key settlements | 8 — Perth, Darwin, Adelaide, Brisbane, Sydney, Canberra, Melbourne, Hobart | 6 — Auckland, Hamilton, Tauranga, Wellington, Christchurch, Dunedin | 3 — Driftwood Landing, Reefwatch, Port Kagu | 2 — Cairns, Townsville |
| City yield (25 + population / 50,000) | 542 | 209 | 80 | 57 |
| Facility yield (controlled token instances) | 210 | 95 | 45 | 30 |
| **Daily yield** | **752** | **304** | **125** | **87** |
| **Daily upkeep** | **88** | **55** (incl. air wing 10) | **15** | **8** |
| Net per day | +664 | +249 | +110 | +79 |
| **Starting stock / cap** (3 × yield) | **2256 / 2256** | **912 / 912** | **375 / 375** | **261 / 261** |
| **Manpower pool and base** (population ÷ 100) | **171,000** | **29,400** | **2,600** | **3,650** |

Upkeep is 10 × echelon weight × class upkeep (infantry 1.0, irregular 0.8, armour 1.6, mechanized 1.5, artillery 1.2, garrison 0.5) × strength / 100; air wings cost 10 a day and naval formations cost 0 (out of scope for supply). Emutopia's 88 is the 1st Cassowary Guards brigade (30), Canberra Capital Guards (10) and Sunward Armoured Group (48), with the Coral Sea Fleet at 0; Kiwiland's 55 is Auckland Rifles brigade (30), Wellington City Rifles (10), Wellington Guards garrison (5) and the Southern Air Wing (10); Kaguland's 15 is Driftwood Volunteers (10) plus Kagu Home Guard (5), and the Cassowary Rebels' 8 is the irregular Cairns People's Guards battalion. Since Stage 3 facility yield follows control: in a controlled region every facility in the region follows the region controller; in a contested region each side keeps the facilities nearest the keys it holds (a facility captured outright yields to its captor); a region with no keys keeps its former region-level behaviour. The figures above are the at-start, no-capture numbers. Starting stock is 3× daily yield and capped there; manpower starts at the population ÷ 100 of the polity's key settlements, and spending it on Raise formation or Reinforce is not replaced until the pool's contribution grows.

### Captures, control and allies (Stage 3)

- **What can be captured:** the **19 key settlements** above, the **67 economy sites** and the **8 ports** (Port of Darwin, Port Hedland, Port Jackson, Port of Cairns, Port of Auckland, Port of Wellington, Driftwood Landing Port, Kagu Anchorage). Airfields, bases and landmarks are not capturable. A key settlement is taken exactly like any other site — no shortcut for capitals.
- **Multi-key regions:** **New South Wales** (`EMU-NSW`: Canberra, the administrative seat, and Sydney), **North-East Australia** (`CSW-NE`: Cairns, the seat, and Townsville) and **Waikato–Bay of Plenty** (`KIW-WB`: Hamilton, the seat, and Tauranga) need **every** key before the region changes controller; every other region has one key and falls with it.
- **Worked example:** Kiwiland captures **Canberra** → Canberra's controller becomes Kiwiland, but `EMU-NSW` is **contested** (Sydney still held by Emutopia), so no region-wide flip yet: each side keeps the key settlements, sites, facilities and people it still holds (the facilities nearest Canberra's key go with Kiwiland; Sydney's with Emutopia), and Emutopia's sovereignty over New South Wales is unchanged. Capture **Sydney** as well → every key of `EMU-NSW` is held by Kiwiland → the region is **controlled** by Kiwiland (the administering polity is Kiwiland, the captor of the administrative key), `regionOwnershipOverrides["EMU-NSW"]` becomes Kiwiland, all facilities in the region follow the region controller and the Ledger credits the region's population, sites, output and taxes to Kiwiland; `regionSovereigntyOverrides["EMU-NSW"]` records Emutopia as the nominal sovereign, and `ownerCode` on both keys stays Emutopia. Recapturing Canberra and Sydney reverses the rights; a region restored to its sovereign sets ownership back to the sovereign.
- **Single-key regions:** taking Auckland (`KIW-NA`) or Wellington (`KIW-LN`) immediately makes Kiwiland's region controlled by the captor (or contested only if a key is held by nobody); holding every key of a region with friendly/co-belligerent/allied holders counts as controlled by that side, with the administering polity being the captor of the administrative key.
- **Capture clock:** an own land manoeuvre formation ordered to **Capture** a hostile settlement/site marches into its own zone of control around the site and stops; with the way clear a job needs **48 h (2 days)** of progress. A hostile **garrison within 10 km** of the site makes it a **72 h (3-day) assault** (explicit Capture only; the garrison is neutralised on completion), and a paused job reports the three-day timer (`requiredHours: 72`) with its progress kept. An opposing land manoeuvre zone over the site pauses the job (`Captured — paused: enemy zone`), an opposing garrison pauses an automatic job (`garrison`), an active battle over the site pauses it (`battle`); when the way is clear it resumes. **None of the starting garrisons sits within 10 km of a key** (Wellington Guards 23.7 km from Wellington, Kagu Home Guard 11.9 km from Port Kagu), so starting cities are defended by their formations' zones and the border battles rather than by a garrison assault; a garrison brought within 10 km of a site exercises the three-day assault. Losing all friendly coverage resets and cancels the job; a formation reduced to 60% readiness or below by the supply tick cancels its job. An undefended hostile site covered by a stationary formation at war can be captured automatically without an order.
- **Allied access:** the scenario starts at peace with no alliances, so **no power can receive access at first** — the Allied access panel in Supply & Manpower shows its no-allies note. Once a war side, active alliance or military-access agreement makes a power friendly, the host can grant it **Ports**, **Airfields**, **Depots** and/or **Supply** (allowance 0–500 SP/day, default "All ports and depots"), see the grant on granted ports/airfields on the map and in **Granted to allies**, and revoke it at any time. The host keeps control and ownership; only the named ally benefits; a short ally draws up to the allowance from the host's stock on each skip, shown under **Allied supply draw**. Repair/reload/basing use of granted ports, airfields and depots has no mechanics yet, and there is no transfer of control to an ally.

### Economy sites by region (capacities per §1 of `analysis/war-economy-followups.md`)

| Region | office | welfare | power | factory (IC/day) | metal_mine | rare_mine | onshore_rig | offshore_rig | sites |
|---|---|---|---|---|---|---|---|---|---|
| `EMU-WA` Western Australia | 70 | 14 | 2 | — | 2 | — | 1 | — | 5 |
| `EMU-NT` Northern Territory | 55 | 12 | 2 | — | — | 1 | — | — | 4 |
| `EMU-SA` South Australia | 55 | 10 | 1 | — | 1 | — | 1 | — | 5 |
| `EMU-QLD` Queensland | 120 | 24 | 2 | 10 | 1 | — | — | 1 | 6 |
| `EMU-NSW` New South Wales | 130 | 26 | 2 | 6 | — | — | — | — | 7 |
| `EMU-VIC` Victoria | 100 | 18 | 1 | 6 | — | — | — | — | 4 |
| `EMU-TAS` Tasmania | 40 | 8 | 1 | — | 1 | — | — | — | 4 |
| **Emutopia total** | **570** | **112** | **11** | **22** | **5** | **1** | **2** | **1** | **35** |
| `KIW-NA` Northland – Auckland | 38 | 8 | 1 | 4 | — | — | — | — | 4 |
| `KIW-WB` Waikato – Bay of Plenty | 24 | 5 | 1 | — | 1 | — | — | — | 4 |
| `KIW-LN` Taranaki – Wellington | 22 | 4 | — | — | — | — | 1 | — | 3 |
| `KIW-CS` Canterbury – West Coast | 18 | 3 | 1 | 2 | — | — | — | — | 4 |
| `KIW-SL` Otago – Southland | 10 | 2 | — | — | — | 1 | — | — | 3 |
| **Kiwiland total** | **112** | **22** | **3** | **6** | **1** | **1** | **1** | **—** | **18** |
| `KAG-N` Nord (Driftwood Landing) | 1 | 1 | — | 1 | — | — | — | — | 3 |
| `KAG-S` Sud (Reefwatch) | 1 | 1 | 1 | — | — | — | — | — | 3 |
| `KAG-I` Kagu Isles | — | 1 | — | — | — | — | — | 0.5 | 2 |
| **Kaguland total** | **2** | **3** | **1** | **1** | **—** | **—** | **—** | **0.5** | **8** |
| `CSW-NE` North-East Australia | 10 | 2 | 1 | 1 | — | — | — | — | 6 |
| **Cassowary Rebels total** | **10** | **2** | **1** | **1** | **—** | **—** | **—** | **—** | **6** |
| **All** | **694** | **139** | **16** | **30** | **6** | **2** | **3** | **1.5** | **67** |

**Named sites:** Pilbara Iron Mine + Pilbara Onshore Oil (WA); Ember Rare-earth Mine (NT); Sunward Plains Mine + Sunward Plains Oil (SA); Cassowary Shipyard & Works + Cassowary Shelf Gas (offshore, QLD); Coral Vale Iron Mine (QLD); Coral Vale Office District + Coral Vale Welfare + Coral Vale Power + Coral Vale Works (Sydney, NSW); **Canberra Federal Offices + Canberra Welfare + Canberra Power Station** (Canberra, NSW); Verdant Bay Munitions (VIC); Tasmanian West Coast Mine (TAS); Kauri Sound Dockyard (KIW-NA); Fernmark Iron Mine (KIW-WB); Taranaki Oil (KIW-LN); Harbour Fern Works (KIW-CS); Mount Kettle Rare-materials Mine (KIW-SL); Driftwood Landing Works (KAG-N); Reefwatch Offshore Rig (KAG-I); **Cairns People's Offices + Cairns People's Welfare + Cairns Power Station** (Cairns, CSW-NE); **Townsville People's Offices + Townsville People's Welfare + Townsville People's Works** (Townsville, CSW-NE). Every Australian city has at least one starting building within 150 km; the Sydney/Canberra split keeps New South Wales's office, welfare and power capacities (130 / 26 / 2) unchanged, so Emutopia's first-tick figures do not move.

### Oil & gas rigs and the Oil / Gas stockpile

The modern preset's old `oilfield` type is replaced by two rig types (per §2 of the follow-up contract); this scenario uses both and no `oilfield`:

- **`onshore_rig` — Onshore Oil Rig:** output `fuel` 5,000 per capacity, electricity input 30 per capacity, 150 workers per capacity, priority 82. Buildable in any owned region. Scenario rigs: Pilbara Onshore Oil (WA, cap 1), Sunward Plains Oil (SA, cap 1), Taranaki Oil (KIW-LN, cap 1).
- **`offshore_rig` — Offshore Oil Rig:** output `fuel` 9,000 per capacity, electricity input 40 per capacity, 200 workers per capacity, priority 83, **`coastalOnly: true`**. Buildable only in a coastal region. Scenario rigs: Cassowary Shelf Gas (QLD, cap 1, marker offshore), Reefwatch Offshore Rig (KAG-I, cap 0.5, marker offshore).

`fuel` keeps its resource id, but its label is now **"Oil / Gas"** (unit t, energy, storable): the stockpile shown in the Ledger's Stocks & demand. Rigs add to it; power plants draw 20 t per capacity from it. Rig reserves in the scenario use the modern construction `reservePerCapacity`: 250,000 t per capacity onshore, 500,000 t per capacity offshore (so 250,000 for the 0.5-capacity KAG-I rig). Mines and rigs are sources: their tokens omit `owner` and follow the land; offices, welfare, factories and power plants carry an explicit owner.

Every site is an economy token in `economyDefinition.tokens.instances` **and** a map marker carrying `regionId` + `economySite: { tokenId, type, capacity, reserve?, label }`. The scenario world carries `economyDefinition` and `worldRules`, **not** runtime `world.economy`, and pre-seeds **no** production lines or construction projects.

Power is sized so a full load is covered with rig electricity included: Emutopia's 11 power capacity makes 11,000 MWh against 10,020 MWh if every site ran flat out (offices 5,700 + welfare 3,360 + factories 550 + mines 310 + rigs 100); Kiwiland 3,000 vs 2,070 (offices 1,120 + welfare 660 + factories 150 + mines 110 + rig 30); Kaguland 1,000 vs 155 (offices 20 + welfare 90 + factory 25 + rig 20); the Cassowary Rebels 1,000 vs 185 (offices 100 + welfare 60 + factory 25), drawing 160 MWh in the first tick while the factory sits idle.

### First month (2016-01-01 → 2016-01-31, one 30-day tick), engine-only

| | **Emutopia** | **Kiwiland** | **Kaguland** | **Cassowary Rebels** |
|---|---|---|---|---|
| GDP (monthly) | $174,541,359,291.67 | $25,928,585,000 | $33,333,333.33 | $179,568,750 |
| Tax revenue | $48,871,580,601.67 | $7,260,003,800 | $5,000,000 | $21,548,250 |
| Payroll | $205,375,729.17 | $32,010,000 | $320,833.33 | $237,187.50 |
| Treasury after tick | $108,666,204,872.50 | $19,227,993,800 | $404,679,166.67 | $201,311,062.50 |
| Population after tick | 27,842,724.53 (housing 28.5M) | 5,366,137.15 (housing 5.6M) | 1,200,000 (housing caps growth at 100k) | 480,720 (housing 500k) |
| Welfare coverage | 100% (28,000,000 covered) | 100% (5,500,000 covered) | 62.5% (750,000 covered) | 100% (500,000 covered) |
| Office workers / cost-centre workers | 27,741,673 / 59,350 | 5,346,100 / 12,000 | 100,000 / 1,750 | 478,850 / 1,150 |
| Electricity produced / consumed / spare | 11,000 / 9,470 / 1,530 MWh | 3,000 / 1,920 / 1,080 MWh | 1,000 / 130 / 870 MWh | 1,000 / 160 / 840 MWh |
| Factory IC used | 0 of 22 (no lines yet) | 0 of 6 | 0 of 1 | 0 of 1 |
| Bottlenecks / ledger events | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |

**Why these figures differ slightly from the first draft of §1:** §2 gives offshore rigs 200 workers and 40 MWh per capacity. Emutopia's QLD offshore rig therefore adds 50 workers over the old oilfield (cost-centre workers 59,350, not 59,300), so payroll is $205,375,729.17 and treasury $108,666,204,872.50; Kaguland's 0.5-capacity offshore rig draws 20 MWh, making power 1,000 / 130 / 870 (not 150 / 850). Kiwiland is unchanged (onshore rig labour 150 equals the old oilfield). The lead approved these engine-derived figures and corrected §1 of `analysis/war-economy-followups.md`.

After one month the stocks are — Emutopia: 425,000 t metals, 40,500 t rare materials, 60,000 t parts, **118,780 t Oil / Gas** (100,000 start + 5,000 WA onshore + 5,000 SA onshore + 9,000 QLD offshore − 220 burnt by 11 power plants); Kiwiland: 125,000 / 12,500 / 20,000 / **34,940** (30,000 + 5,000 Taranaki − 60); Kaguland: 5,000 / 500 / 1,000 / **7,480** (3,000 + 4,500 Kagu Isles offshore − 20); Cassowary Rebels: 2,000 / 200 / 500 / **1,480** (1,500 − 20 burnt by its one power plant). Kaguland is deliberately a minor economy: its two offices house 100,000 people, so it produces a small GDP, covers 750,000 people with welfare and does not grow until more offices are built. The Cassowary Rebels are a small breakaway economy too: 480,000 people, 10 office capacity, welfare for 500,000, one power plant and one idle factory.

---

## How to play

The ledger is **constrained** and **engine-only**: the engine owns production, payroll, tax and welfare, and time skips are computed natively (no AI calls, no API key needed). A 30-day month is one tick; orders apply on the next tick.

### Fronts are off — what that means now

This scenario uses **`fronts: { battlefields: false }`** (air and naval units remain enabled). The old fronts system does not run here, and the replacement land-operations, supply, capture and control layer (Stages 1–3) is live:

- **No battlefield opens by itself**, no front troops are raised, no front orders are requested from the model, the War Room's front controls are hidden, and no region flips or automatic land fighting happens behind your back.
- **Land fighting runs on the map through your own formations.** Each land manoeuvre formation (infantry, irregular, armour and mechanized; not artillery or garrisons) holds a **zone of control** (40 km for infantry and irregular, 60 km for armour and mechanized); enemy formations at war that meet form an **engagement** with a front line of up to nine battalions' worth, reserves and nearby supporting friends, then wear each other down over days, push the weaker side back and can rout it. **Attack** sends a formation at a clicked enemy land formation and opens war only after you confirm; **Capture** takes a hostile settlement, economy site or port for your side over a 2–3 day clock (see [Captures, control and allies](#captures-control-and-allies-stage-3)); **Hold position** keeps it on the line on the defensive; **Withdraw** breaks contact at 1.5× losses with a 12-hour cooldown; **Move** stops at the contact line if it meets the enemy.
- **The scenario starts at peace** (no wars, no battlefields). There is deliberately **no narrative or event-only replacement** for fronts: war begins only when you order an Attack on another country's formation or a Capture of its settlement or site and confirm the **Declare war?** dialog, and it is fought by actual formations on the map. AI formations defend; the model narrates, and it cannot issue Attack/Capture orders or change control.
- **Supply, upkeep, readiness and manpower are active from the start** (19 key settlements; see [Supply at the start](#supply-at-the-start-stage-2)): the **Supply & Manpower** drawer shows stock, daily yield, upkeep, net, manpower, sources and every formation's readiness/upkeep/supply state, lets you raise formations at your own key settlements and reinforce under-strength ones, and switches the key-settlement map overlay. Captured keys, sites and facilities pay their controller; contested regions still pay each holder for what it holds. The drawer's **Allied access** panel manages grants and its **Allied supply draw** section shows allied draws. Zones of control, battle zones and contact points are always drawn; key settlements show controller colour, a sovereign pip and a contested halo; capture rings and "Allied access" badges appear as they apply.
- **Automatic air strikes and naval battles/blockades, and the War Room's aircraft and fleet tools, run inside the front turn, so they are paused too.** Air and naval formations can still be deployed and moved like any other formation; their ship classes and stats are tracked on the unit card, and class-based naval combat is not yet implemented.
- **Not yet implemented (Stage 4+):** AI-issued Attack/Capture orders and AI operational policy (Stage 4; the model narrates and AI formations defend), unified theater command / rotations / individual commanders / model advisors (Stage 5), shared fog of war (Stage 6), class-based naval combat (Stage 7), actual repair/reload/basing use of granted ports, airfields and depots, target-specific grants, grant/revoke timeline events, transfer of control to an ally, formal annexation, and explicit Support order controls (friendly support is automatic). See [`../../analysis/contact-and-site-capture-spec.md`](../../analysis/contact-and-site-capture-spec.md), [`../../analysis/stage12-update.md`](../../analysis/stage12-update.md) and [`../../analysis/stage3-update.md`](../../analysis/stage3-update.md).

### Land operations and supply

- **Card read-outs:** select one of your land formations. Its card shows **Readiness** (bar and `NN%`), **Upkeep/day** (`<n> supply`), **Supply state** ("Supplied" / "Short supply" / "Combat ineffective"), **Status** ("Idle" / "Moving" / "Engaged" / "Withdrawing" / "Routing" / "Defeated" / "Capturing"), **Engagement** ("In contact" while committed), capture progress when a job runs, and badges **Engaged**, **Withdrawing** and **Combat ineffective** (60% readiness or lower). At 60% or below a formation cannot attack or capture and fights weaker, but can still hold, move or withdraw.
- **Attack and declaring war:** choose **Attack**, then click an enemy land formation on the map (banner: "Click an enemy land formation to attack"). Against a country you are at peace with, the **Declare war?** dialog says "This will open war with <owner>." and offers **Open war and attack** / **Cancel**; confirming opens exactly one war between the two countries at order issue and commits your formation, and cancelling leaves everything where it is. Garrisons, artillery, air and naval formations, friendlies and formations at 60% readiness or below are refused with a plain message on the card.
- **Capture, progress and control:** choose **Capture**, then click a hostile settlement or site on the map (banner: "Click a hostile settlement or site to capture"; the overlay shows every capturable key settlement, economy site and port while the mode is armed). At peace, the **Declare war?** dialog shows "Capture <site>." and **Open war and capture** / **Cancel**; confirming opens one war and sends the formation in. Once the site is inside the formation's zone of control the clock starts: **Capturing — X / Y days** on the card, the map and the timeline — 2 days undefended, 3 days defended, 3 days against a garrison (assaulted and neutralised on completion). An enemy formation's zone over the site pauses it ("Captured — paused: enemy zone"), as does a garrison against an automatic capture ("garrison") or an active battle over the site ("battle"); progress is kept and resumes. Progress is lost if no friendly formation still covers the site or the formation is ordered away, routed or becomes combat ineffective. The site/region cards show **Sovereign** vs **Controller**, controlled/contested state, holders and control rights; capturing a **key settlement** changes its controller and re-evaluates the region at once (every key held by one side → **controlled**; split keys → **contested**; sovereignty unchanged), and recapturing reverses it. Captured sites run for their controller, and the Ledger credits controlled population, sites and taxes to the controller.
- **Holding, moving, withdrawing, routing:** **Hold position** cancels a standing order and, while engaged, keeps the formation on the line on the defensive (while withdrawing, it calls the withdrawal off). **Move** marches to a clicked point and stops where it meets the enemy; an engaged formation cannot march away. **Withdraw** is available to a land manoeuvre formation in contact: it pulls back beyond the enemy's zones of control, takes 1.5× losses while falling back and leaves a 12-hour cooldown in which it cannot move or attack ("Breaks contact; 1.5× losses; 12h cooldown."). A **routed** formation falls back, sits out the rest of that skip and returns to idle afterwards.
- **Battles:** contact forms an engagement per war. A front line holds up to nine battalions' worth (a division fills it); excess formations wait in reserve; friendly formations within 60 km of the contact and outside the enemy's zones add support, up to half the engaged power. Both sides lose strength daily (faster when outmatched), the weaker side is pushed back and routed once momentum builds, and the winner's engaged units advance a little. The overlay draws the battle zone and contact point; the card and Supply drawer show the result on each formation's strength and readiness.
- **Supply & Manpower drawer:** open the crate button **Supply & manpower** (top of the right-hand HUD stack). It shows stock/cap, daily yield (cities + facilities), daily upkeep, net per day, manpower pool and base, a shortfall banner, the yield breakdown, every controlled key settlement and facility paying in, contested regions (each side keeps the keys and facilities it holds and those still pay their holder), every formation's strength/readiness/upkeep/supply state, a **Raise a formation** form (echelon, class, own key settlement, optional name; 1,000 / 3,000 / 9,000 manpower for a battalion / brigade / division), **Allied supply draw**, the **Allied access** grant/revoke panel, and other powers' stock and net. Readiness recovers 10 a day out of contact and falls 40 a day under shortfall; at zero readiness a formation loses 1 strength a day.
- **Overlay:** zones of control, engagement zones and contact points are always drawn. The **Supply overlay** switch inside the drawer adds key settlements coloured by who holds them; it is remembered on the device.
- **Reinforcing:** on a land formation below 100% strength, **Reinforce** restores its missing strength from your manpower pool (for example "Restores 40% for 400 manpower.") and shows "Reinforced by 40% for 400 manpower."; a pool too small for the cost refuses with a plain message.

### Time skip
Open **Timeline** (top right) and pick a length — **1 month** is exactly one 30-day ledger tick (`1/1/2016 → 1/31/2016`). With the economy feature on and no model configured, the skip runs the engine-only branch: the ledger state is created if absent, the month is forecast and committed once, and the calendar and events update. You can also use the custom length + **Go**, or **Auto-jump**.

### Ledger
The **Ledger** drawer (book icon, right edge) is read-only: treasury, revenue, spending, workforce & payroll (GDP monthly, tax revenue, office/cost-centre workers, unemployed), welfare (coverage, housing, growth), factory pool, production lines, equipment stock, stocks & demand (including **Oil / Gas**), economy sites and bottlenecks. After the first skip it shows `Ticks 1`, `Last tick 2016-01-31` and the figures above. The Sites cards show sites under occupation as idle, owner changes after capture, and drop destroyed or demolished sites; new capture/demolition events appear in the Events panel.

### Industry drawer — production lines and tax rate
Open **Industry** (gear/factory icon, above Construction) to run your factories:

- **Factory pool:** total IC/day (Emutopia 22, Kiwiland 6, Kaguland 1), how much production lines and construction each take, spare IC/day, workers and last-tick use. Production lines and construction projects share the same pool.
- **Start a production line:** choose one of the 90 equipment items in the modern catalog (grouped by category, showing IC-days per unit, inputs per unit, manpower and issue size) and an IC/day allocation. The line ramps efficiency (50% start, +8 points per tick), consumes metals/rare materials/parts/fuel as it works, and delivers its first unit when enough IC-days have accumulated (serial progress is banked). For example, a **parts** line at 2 IC/day (0.5 IC-days per tonne) yields about 79 t in its first month after the efficiency ramp, and a **cruise-2** line at 2 IC/day starts producing missiles in the first month.
- **Update** an existing line's IC/day, **Change product** (retools over 2 ticks, efficiency resets), or **Cancel line**. Orders queue and apply on the next tick; queued orders can be withdrawn.
- **Tax rate:** set a percentage (0–100%) and apply. Emutopia and Kiwiland start at 28%, Kaguland at 15%. Higher tax funds payroll but reduces private take; the ledger shows current and projected revenue. Tax is on GDP × rate, with no double-count; payroll is the only modern spending line and is funded from treasury + tax revenue, with borrowing headroom if needed.
- **Queued industry orders** are listed separately from construction orders.

### Construction drawer — build, expand, retool and demolish sites
Open **Construction** (hammer icon, right edge) to grow capacity through the factory pool:

- **Build a new site:** pick one of the 8 buildable types — office, welfare, factory, power plant, metal mine, rare-materials mine, **Onshore Oil Rig**, **Offshore Oil Rig** — a region, capacity, IC/day and an optional label. Offshore rigs need a coastal region (all 16 scenario regions are coastal). The recipe fixes IC-days and materials per capacity (e.g. a factory costs 100 IC-days and 1,200 t metals + 40 t rare + 100 t parts per capacity; an office costs 1,000 IC-days; an onshore rig 400 IC-days and 6,000 t metals + 100 t rare + 1,200 t parts per capacity; an offshore rig 700 IC-days and 12,000 t metals + 220 t rare + 2,000 t parts); you only pay in IC-days, materials and workers, not cash up front.
- **Manage an existing site:** expand adds capacity to an existing token; retool changes its type and capacity; **demolish** removes an owned site on the next tick with **no refund**. Occupied sites cannot be worked or demolished. Expand, retool and demolish are queued as projects/orders sharing the factory pool; completion and demolition events are written to the timeline and the site keeps its token id for expand/retool.
- Active projects show progress, efficiency, allocated IC/day and last-tick inputs/workers; you can **Update**, **Pause/Resume** or **Cancel** them. Cancelling leaves an expanded/retooled target untouched and refunds nothing.
- Construction only advances when factories are staffed and funded; a new site starts producing on the tick after it completes.

### A simple opening for Emutopia
1. Open **Industry** and start a **parts** line at 2 IC/day and a **cruise-2** line at 2 IC/day (or a destroyer/frigate line if you want a long naval programme). Leave at least a few IC/day spare for construction.
2. Open **Construction** and order a factory expansion, a new office district in a region you want to grow, an **Onshore Oil Rig** in any owned region or an **Offshore Oil Rig** in a coastal region (or expand Taranaki Oil / Cassowary Shelf Gas), or a power plant if you plan new mines and rigs.
3. Skip **1 month** on the Timeline and read the Ledger: GDP, tax, payroll, welfare coverage, stocks (watch **Oil / Gas** rise), and bottlenecks.
4. Raise or lower the tax rate if payroll or treasury becomes tight; fund more offices to raise housing and GDP; fund welfare to raise coverage and growth (base growth 0.05%/month + 0.1% × welfare coverage).
5. For the war side, open **Supply & Manpower** to check Emutopia's 752 daily yield against 88 daily upkeep, 2,256 stock and 171,000 manpower (and Kiwiland's 304 / 55 / 912 / 29,400). Select the **Canberra Capital Guards** or another land formation near the Cassowary front or the coast, raise extra battalions (1,000 manpower each) at Perth, Sydney, Brisbane, Canberra or another own key settlement, and use **Attack** only when you are ready for the **Declare war?** dialog. A battle is won by concentrating a division-sized force on the line with ready friends supporting within 60 km, not by feeding battalions in one at a time.

### Playing as the Cassowary Rebels
Pick **Cassowary Rebels** in the country picker instead of the Emutopia default. You start in **North-East Australia** (`CSW-NE`), with **Cairns** as your capital and the **Cairns People's Guards** infantry battalion there (movable like any own formation), plus offices, welfare, power and a factory across Cairns and Townsville. The rebels are a small breakaway economy — 480,000 people, $180M treasury, 10 office capacity and 1,500 t of oil/gas — facing Emutopia's much larger economy and army, so defend the Cassowary front (`CSW-NE` borders `EMU-NT` and `EMU-QLD`), use the terrain and diplomacy, and grow offices, welfare and power before you expand the factory.

### Notes and limitations
- The map is **real Australia / New Zealand / New Caledonia geometry** on the built-in unlabelled ocean-relief basemap (`world.basemap = 'ocean'`, `world.background = null`): no Earth labels or stock cities are drawn (`customRegions: true`, `customCities: true`), and Earth's coastlines underneath now match the regions. Tiny external Australian territories and outlying NZ islands are not separate regions (dropped as listed above).
- Coastal cities whose exact centre falls in water in the coarse stock polygons (**Darwin, Port Kagu, Cairns**) and a few coastal ports were moved a few kilometres inland to the nearest interior point; all other cities use their real coordinates. Every site, landmark, city and unit coordinate is distinct (minimum separation ~1.6 km). Every Australian city has at least one starting building within 150 km; the NSW office/welfare/power capacities are split between Sydney and Canberra, so the regional totals and Emutopia's first-tick figures stay unchanged.
- The two offshore rig markers are intentionally **outside all region polygons** (just offshore, ~28 km and ~9 km from their bound coast) while carrying `regionId` `EMU-QLD` / `KAG-I`; every other marker, city and unit is inside its region. The 8 port markers all sit inside their regions and are detected by MapFacts `hasPort`. The only cross-country land border is the Cassowary front: `CSW-NE`–`EMU-NT` and `CSW-NE`–`EMU-QLD`.
- The first tick records **zero bottlenecks**: offices, welfare, power, mines and rigs run at full capacity, welfare covers the whole population in Emutopia and Kiwiland, and Kaguland's welfare sites run at full installed capacity (covering 750k of 1.2M people).
- **Mines and rigs follow the land.** Their owner is resolved on the first tick, so they enter the Construction expand/retool picker from month two onward; buildings (offices, welfare, power plants, factories) are available immediately.
- A retooled site starts producing on the tick after its retool completes; on the completion tick its output reads 0.
- Buildings are captured with the region and stop operating while occupied; capture/combat can destroy them (per `analysis/war-economy-followups.md` §3). This scenario folder ships scenario data, verification and scenario-level UI screenshots; full real-UI evidence for the war-economy controls lives in [analysis/war-economy-ui/](../../analysis/war-economy-ui/).
- This scenario is not the default Modern Day map and is not hardcoded into the engine or ledger.
- **Fronts are off** in this scenario: no battlefields, War Room fronts, front call-ups or automatic region flips run. Air units and navies remain enabled for deployment and the naval class data, but automatic air/naval strikes and fleet battles are paused with the front turn. Existing games with no feature overrides (including the earlier playtest saves) inherit the scenario's switch; a game that explicitly overrides `fronts` keeps its own setting.
- **Stages 1–3 are implemented; Stage 4+ are not.** Land zones of control, contact, engagements, Attack / Hold / Withdraw / Capture / Move, war opened with confirmation, supply, upkeep, readiness, manpower, captures and the 2–3 day capture clock, key-settlement and region control (controlled / contested), control rights in supply, the ledger and site actions, allied logistics access grants and allied supply draw, the Supply & Manpower drawer and the map overlay are live. **Not yet built:** AI-issued Attack/Capture orders and AI operational policy (Stage 4; the model narrates and AI formations defend), unified theater command / rotations / individual commanders / model advisors (Stage 5), shared fog of war (Stage 6), naval combat (Stage 7), actual repair/reload/basing use of granted ports, airfields and depots, target-specific grants, grant/revoke timeline events, transfer of control to an ally, formal annexation, and explicit Support order controls (friendly formations support automatically). **No region-polygon tint/hatch for contested regions** — contested state shows on each key settlement, on the site and region cards, and in the Supply drawer. An AI-driven skip resolves the operational turn once when it applies, so its battle and capture outcomes are not forecast before the story is written. `analysis/emutopia-scenario-build.mjs` verifies the scenario data, first-tick figures and the Stage 3 registry/control checks; the operational rules themselves are covered by the runtime test suites (`regionControl.test.js`, `siteCapture.test.js`, `supply.test.js`, `unitCombat.test.js`, `unitEngagements.test.js`, `unitMapOrders.test.js`, `unitCaptureOrders.test.js`, `logisticsAccess.test.js`, `controlRights.test.js`, `operationalTurn.test.js`, and the UI suites).

---

## Folder contents

| Path | What it is |
|---|---|
| [`emutopia-kiwiland.bundle.json`](emutopia-kiwiland.bundle.json) | The importable scenario bundle (`open-historia-scenario-bundle/2`): embedded `regionsGeojson`, `citiesGeojson`, `colors`, plus world (economy definition, markers, units, region types), game and scenario metadata. |
| [`source/`](source) | The same authored pieces written out separately for review: `scenario.json`, `game.json`, `colors.json`, `world.json`, `regions.geojson`, `cities.geojson`. Regenerated by the build script. |
| [`verification.json`](verification.json) | Full verification report: bundle facts (519,496 bytes, SHA-256 recorded), geography sources, map fingerprint/adjacency/coasts, offshore rig marker distances, site distribution by polity and region, power balance with rig electricity, isolated import/game/runtime results, first-tick metrics, **Stage 2 key settlements and supply numbers (`supply` block: registry, rules, bundle/served/normalized yields, upkeep, stock and manpower)**, the **Stage 3 capturable-site/control checks**, the full check list and limitations, and headless UI evidence from the `--ui` run. |
| [`ui/`](ui) | Screenshots from the headless scenario UI probe (library card, real-geography map views of Australia, North-East Australia/Cassowary Rebels, Canberra/Sydney, the Northern Territory, New Zealand and Kaguland, Industry and Construction drawers, ledger after the engine-only skip). |
| [`../../analysis/emutopia-scenario-build.mjs`](../../analysis/emutopia-scenario-build.mjs) | The self-contained build + verify script. |
| [`../../analysis/war-economy-ui/`](../../analysis/war-economy-ui/) | Root's real-UI evidence of the war-economy update: rigs, Oil/Gas stockpile, demolition, occupied/captured sites, events and phone layouts. |
| [`../../analysis/map-site-actions-ui/`](../../analysis/map-site-actions-ui/) | Root's real-UI evidence of the map/region site shortcuts on this scenario: map-card Expand/Retool/Demolish, region-card Construction, searchable site picker, occupied/busy/foreign/destroyed cards, map-queued demolition and the notice. |
| [`../../analysis/country-economy-tab-ui/`](../../analysis/country-economy-tab-ui/) | Root's real-UI evidence that the ledger-mode Country panel hides the legacy AI-assessed Economy tab and opens the engine Ledger instead (desktop + phone), while a narrative game keeps the old tab. |
| [`../../analysis/map-picker-units-ui/`](../../analysis/map-picker-units-ui/) | Root's real-UI evidence from the earlier slice when the scenario had three playable nations: the country picker offering only those nations, selecting military tokens (disc, flag, name label), Move / Hold orders advancing over timeline skips, the two capital battalions added then, and the phone layouts. |
| [`../../analysis/map-picker-and-unit-orders.md`](../../analysis/map-picker-and-unit-orders.md) | The slice write-up: scenario `ownerCodes`, selectable/movable tokens with direct Move/Hold standing orders, and the Canberra Capital Guards and Wellington City Rifles. |
| [`../../analysis/north-east-australia-and-cassowary-rebels.md`](../../analysis/north-east-australia-and-cassowary-rebels.md) | The slice write-up: the North-East Australia region split from Queensland, the yellow Cassowary Rebels and their Cairns capital battalion, and the starting buildings added to Australian cities (Canberra, Cairns, Townsville). |
| [`../../analysis/stage12-update.md`](../../analysis/stage12-update.md) | The Stage 1+2 write-up: land operations and supply as implemented, the `2026-12-operations-and-supply` notice and its field-map theme, the exact notice strings added to the catalog, verification and test status, and the Stage 3+ gaps. |
| [`../../analysis/stage3-update.md`](../../analysis/stage3-update.md) | The Stage 3 write-up: captures, control rights, region control and allied access as implemented, the `2026-12-captures-and-control` notice and its charter theme, the new catalog strings, verification/evidence status and the Stage 4+ gaps. |
| [`../../analysis/stage3-ui/`](../../analysis/stage3-ui/) | Real-browser evidence of the Stage 3 update notice and charter theme: desktop, 375 px and 390 px phone screenshots of all three banners, Reduce motion, report and zero-gradient/zero-purple audit. |
| [`../../analysis/stage3-capture-ui/`](../../analysis/stage3-capture-ui/) | Real-browser evidence of the Stage 3 flows (33/33 assertions, 20 screenshots, 0 console errors, 0 AI requests): Tiny Planet's real UI capture (order → war confirm → 6 h → 30 h → completion → Supply) and this scenario's contested/controlled New South Wales views (worlds seeded with the pure `applyCaptureControl` and viewed in the real UI: contested map/region card/site cards, controlled map/region card/Supply), plus a real UI allied **Grant access** / **Revoke** on an Emutopia–Kaguland alliance fixture (port badge) and 390 px phone card/Supply drawer; linked allied supply draw is covered by the acceptance tests. |
| [`../tiny-planet-test-range/`](../tiny-planet-test-range/) | The pure test/tuning scenario: a 600 × 300 km freeform planet with one elongated island (four land regions, four key settlements) and open ocean, Redland vs Blueland, land echelons and all twelve ship classes, at peace with fronts off. |
| [`../../analysis/contact-and-site-capture-spec.md`](../../analysis/contact-and-site-capture-spec.md) | Revision 5 design for the operational combat, control rights, key-settlement control, supply/upkeep, the new-from-scratch unified theater command (no individual commanders), shared fog of war with small radars, allied logistics access and naval formations that replaces fronts. |

## Rebuild and verify

From the repo root (or with the workspace copy of the script):

```powershell
node analysis/emutopia-scenario-build.mjs                # build bundle + isolated verification (port 3030)
node analysis/emutopia-scenario-build.mjs --build-only   # rebuild bundle/source only
node analysis/emutopia-scenario-build.mjs --verify-only  # verify the existing bundle
node analysis/emutopia-scenario-build.mjs --ui           # also run the headless Chrome UI probe (screenshots in ui/)
```

The script never reads the live save, the live playtest server on port 3022 or `analysis/emutopia-data`: it copies `open-megalomania/server/data` into `C:/Python/Open Megalomania/analysis/emutopia-verify-data` omitting `ai-secrets.json`, logs, agent and games, starts its own server on `127.0.0.1:3030`, imports the bundle, creates `emutopia-session`, checks the served region/city/colour assets and recomputed fingerprint against `economyDefinition.mapFingerprint`, then forecasts and commits one engine-only month offline and asserts the exact first-tick figures above. It stops the server before returning unless `--keep-server` is passed (the verify data directory is kept).

Verification checks: **62** in the committed [`verification.json`](verification.json) — **44 base offline + 4 Stage 2 supply checks + 11 Stage 3 checks + 3 headless UI checks**, all passing (`ui.ok === true`, 0 console errors, screenshots refreshed in `ui/`). The offline checks cover: 16 regions / all 16 coastal / exact adjacency and names, expected fingerprint `mf1-1x1kghu1p8jiqa`, 67 sites and 5 rigs, per-region and per-polity capacity tables, power balances with rig electricity, 83 markers / 19 cities / 11 units with distinct coordinates, the three capital infantry battalions (Canberra Capital Guards 15.2 km from Canberra, Wellington City Rifles 11.1 km from Wellington, Cairns People's Guards 9.2 km from Cairns) and every starting formation's echelon and role surviving the server, every Australian city with a starting building within 150 km, the yellow Cassowary Rebels holding North-East Australia with Cairns as capital, offshore rig marker placement, ports detected by `hasPort` (including rebel-held Port of Cairns), the scenario's four `ownerCodes` offered by the country picker, **fronts served off while air/navies stay on**, the first engine-only tick metrics (including Cassowary Rebels GDP $179,568,750), Oil/Gas stock 118,780 / 34,940 / 7,480 / 1,480, zero bottlenecks/events, and **the Stage 2 supply registry**: all 19 key settlements (ids, names, populations, regions, owners, admin flags, coordinates) identical in the bundle, the served game world and the normalised world; `world.supplyRules` exactly `{ version: 1, startingStockMultiplier: 3 }`; daily yields and manpower recomputed independently (Emutopia 752 = 542 + 210; Kiwiland 304 = 209 + 95; Kaguland 125 = 80 + 45; Cassowary Rebels 87 = 57 + 30; manpower 171,000 / 29,400 / 2,600 / 3,650; stocks 2256 / 912 / 375 / 261); and daily upkeep 88 / 55 / 15 / 8. **Stage 3 (11 checks, `stage3` block):** initial control on the served world (16 regions controlled by their owners, none contested; 19 keys with controller = sovereign = ownerCode); no capture leaves the 752 / 304 / 125 / 87 supply baseline untouched; Emutopia captures Wellington on the served world (controller Emutopia, `ownerCode`/sovereign still Kiwiland, `KIW-LN` controlled by Emutopia); supply follows in the same tick (Emutopia 800 = 575 cities + 225 facilities, 9 cities / 20 facilities, 175,200 manpower); Kiwiland recaptures Wellington (controller/owner overrides restored, sovereignty override removed, supply returns); contested New South Wales when Kiwiland takes only Canberra (controller empty, holders Emutopia + Kiwiland, keyHolders Canberra→Kiwiland and Sydney→Emutopia); complete key set when Kiwiland also takes Sydney (controlled by Kiwiland, sovereignty Emutopia, ownership override Kiwiland); control rights initialise on the ticked ledger world (19 keys, 75 ordinary sites, 16 regions); after Emutopia captures Wellington, reconcile moves 766,591 people and the next 30-day tick operates Wellington's sites for Emutopia (GDP $179,613,339,404.56 vs $174,803,731,446.23 without the capture); and contested New South Wales moves 732,704 people on reconcile. The three `--ui` checks are the headless UI on the real map (library card, custom-regions map, 1-month skip, Ledger with Oil / Gas and Cassowary Rebels, Construction rig options).
