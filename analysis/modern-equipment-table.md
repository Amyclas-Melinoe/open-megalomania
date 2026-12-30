# Modern Industrial State — Equipment Bill of Materials (first pass)

Design draft, 2026-12-30. Source for prices/issue units: `Kiwiland_Procurement_Ben.xlsx`; tonnages are first-pass and deliberately generous.

**Calibration.** 1 IC-day = 1 IC-day of work, set equal to $1M of workbook procurement value, so the workbook's $M column reads directly as IC-days. `metals` and `rare_materials` are gross feedstock tonnes from mines (roughly 4–5× finished mass or more, covering refining loss and waste). `parts` are manufactured tonnes; a unit's parts input comes on top of its metals/rare, and parts themselves cost 0.5 IC-day + 2 t metals + 0.2 t rare per tonne. Cash cost is payroll (cost-centre wages), not these workbook prices; electricity is drawn per IC-day and fuel is a separate stockpile for power and operations.

Machine-readable copy: `modern-equipment.json`.

## Land formations and battalions

Manpower is the establishment per unit; formation rows include their package.

| Item | Issue unit | IC-days | Metals (t) | Rare materials (t) | Parts (t) | Manpower | Notes |
|---|---|---:|---:|---:|---:|---:|---|
| Heavy (tank) Brigade | 1 brigade (3 tank + 1 arty + logistics) | 5,500 | 90,000 | 1,800 | 4,000 | 2,100 | 3 tank bns + 1 artillery bn + logistics; ~18,000 t finished mass. |
| Medium (IFV) Brigade | 1 brigade (3 IFV + 1 arty + logistics) | 4,175 | 45,000 | 800 | 2,200 | 2,400 | ~9,000 t finished mass. |
| Light (motorized) Brigade | 1 brigade (3 inf + 1 arty + logistics) | 3,275 | 28,000 | 450 | 1,700 | 2,600 | 3 motorized battalions + towed artillery + brigade troops/logistics; the workbook's 'light infantry brigade with trucks'. |
| Marines (amphibious armour) Brigade | 1 brigade (3 IFV + 1 arty + logistics) | 4,700 | 47,000 | 900 | 2,400 | 2,700 | ~9,500 t finished mass; amphibious IFVs. |
| Airborne (parachute) Brigade | 1 brigade (3 inf + 1 arty + logistics) | 3,750 | 26,000 | 400 | 1,200 | 2,500 | 3 airborne battalions + artillery + brigade slice; organic air-droppable light vehicles included; strategic airlift required. |
| FPV/UAS Brigade | 1 brigade (2 FPV + 1 deep strike + 1 ISR) | 1,950 | 2,000 | 150 | 700 | 1,000 | Electronics-heavy, light on metal. |
| SHORAD / C-UAS Battalion | 1 battalion | 615 | 9,000 | 300 | 900 | 350 | Vehicles, radars, interceptors. |
| MLRS (Grad-like) Battalion | 1 battalion | 360 | 6,000 | 150 | 500 | 350 | Launchers and trucks; rockets counted separately. |
| Towed Artillery Battalion | 1 battalion | 435 | 5,000 | 100 | 350 | 400 | Guns and prime movers. |
| SPG Battalion | 1 battalion | 615 | 7,500 | 200 | 500 | 450 | ~24 self-propelled guns. |
| FPV/UAS Battalion | 1 battalion | 350 | 750 | 60 | 300 | 250 | Small airframes, lots of electronics. |
| Logistics Battalion | 1 battalion | 2,240 | 10,000 | 150 | 500 | 500 | Trucks, trailers, handling equipment; carries 12 supply. |
| MBT (Western) Battalion | 1 battalion | 815 | 22,000 | 500 | 1,200 | 450 | ~58 tanks at ~65 t plus support; combat power 3. |
| IFV Battalion | 1 battalion | 640 | 11,000 | 350 | 800 | 550 | ~60 IFVs at ~30 t plus support; organic IFVs included; fights mounted; combat power 2. |
| Light Infantry Battalion (motorized) | 1 battalion | 330 | 6,600 | 90 | 400 | 680 | Organic trucks (~60) and light utility vehicles included: 600 rifle troops + ~80 drivers/mechanics; 'light' = soft-skinned and limited protection/payload, not vehicle-less. Combat power 1. |
| Marines Battalion | 1 battalion | 762 | 4,500 | 120 | 350 | 650 | Organic amphibious/expeditionary kit and light vehicles included; sealifted; the marine brigade fields amphibious IFVs. Combat power 2. |
| Airborne Battalion | 1 battalion | 450 | 3,500 | 80 | 280 | 600 | Organic air-droppable light utility vehicles (GMV/Humvee/ATV class), light support weapons and airlanding kit included; no heavy truck fleet; airlift-dependent for strategic deployment (1 transport squadron per battalion/arty, 3 for para logistics). Combat power 1. |
| Special Forces Company | 1 company | 110 | 400 | 15 | 60 | 120 | Best of the best; small establishment. |
| Irregular Infantry Battalion (Militia / Guerrilla) | 1 battalion | 32 | 1,200 | 15 | 80 | 400 | Untrained/hastily trained irregulars: old/light weapons and light gear; transport deliberately vague — civilian vehicles/technicals assumed when available, no standard organic truck fleet or logistics. Combat power 0.33 vs 1 for light infantry. Raised politically/from old stockpiles rather than a normal production line; scenario may tag militia vs guerrilla. |

## Aircraft squadrons

Issue unit is the squadron shown in the workbook (12 aircraft, or 3 for large support aircraft).

| Item | Issue unit | IC-days | Metals (t) | Rare materials (t) | Parts (t) | Manpower | Notes |
|---|---|---:|---:|---:|---:|---:|---|
| 6th-generation Fighter Squadron | 12 aircraft | 8,600 | 1,300 | 250 | 600 | 200 | Stealth, advanced sensors. |
| 5th-generation Fighter Squadron | 12 aircraft | 3,820 | 1,200 | 200 | 500 | 180 |  |
| 4.5-generation Fighter Squadron | 12 aircraft | 2,870 | 1,000 | 120 | 350 | 170 |  |
| 4th-generation Fighter Squadron | 12 aircraft | 1,970 | 1,000 | 80 | 280 | 160 |  |
| 3rd-generation Fighter Squadron | 12 aircraft | 1,590 | 850 | 40 | 180 | 140 | Obsolete but cheap. |
| Stealth Bomber Squadron | 12 aircraft | 11,500 | 9,600 | 1,400 | 3,600 | 300 | ~160 t per aircraft. |
| Supersonic Bomber Squadron | 12 aircraft | 6,850 | 7,800 | 900 | 2,600 | 260 | ~130 t per aircraft. |
| Legacy Strategic Bomber Squadron | 12 aircraft | 5,095 | 9,600 | 300 | 2,000 | 250 | ~160 t per aircraft. |
| Large AWACS (3 aircraft) | 3 aircraft | 2,175 | 2,300 | 600 | 1,600 | 180 | Airborne early warning and control. |
| Ballistic-missile Warning Aircraft (3) | 3 aircraft | 2,775 | 2,300 | 650 | 1,700 | 180 |  |
| Large Electronic-warfare Aircraft (3) | 3 aircraft | 1,487.5 | 2,000 | 550 | 1,400 | 180 |  |
| Aerial-refuelling Tanker Squadron | 12 aircraft | 2,570 | 6,600 | 500 | 1,800 | 240 | ~110 t per aircraft. |
| Transport Aircraft Squadron | 12 aircraft | 2,370 | 4,500 | 300 | 1,100 | 240 | ~75 t per aircraft. |
| Attack Helicopter Squadron | 12 aircraft | 1,256 | 500 | 110 | 320 | 120 |  |
| Light Utility Helicopter Squadron | 12 aircraft | 836 | 220 | 40 | 120 | 100 |  |
| MALE Armed Reconnaissance UAV Squadron | 12 aircraft | 1,236 | 240 | 80 | 200 | 150 | Predator-class. |
| Jet Trainer Squadron | 12 aircraft | 1,895 | 380 | 45 | 140 | 120 |  |

## Naval vessels

Issue unit is one ship. Metals dominate; submarines are parts/rare-heavy for their displacement.

| Item | Issue unit | IC-days | Metals (t) | Rare materials (t) | Parts (t) | Manpower | Notes |
|---|---|---:|---:|---:|---:|---:|---|
| Aircraft Carrier (no aircraft) | 1 ship | 13,135.825 | 375,000 | 5,000 | 20,000 | 1,800 | ~75,000 t; aircraft bought separately. |
| Guided-missile Battleship / Arsenal Cruiser | 1 ship | 11,100 | 150,000 | 3,500 | 10,000 | 600 | ~30,000 t; diesel, lasers/railguns, VLS. |
| Ticonderoga-style Cruiser | 1 ship | 4,600 | 50,000 | 1,200 | 3,500 | 400 | ~10,000 t. |
| Air-defense / ASW Destroyer | 1 ship | 3,600 | 45,000 | 1,000 | 3,000 | 330 | ~9,000 t; the worked example. |
| ASW Frigate / Limited Area Air Defense | 1 ship | 1,700 | 23,000 | 500 | 1,500 | 200 | ~4,500 t. |
| Diesel-electric Attack Submarine | 1 ship | 1,650 | 14,000 | 700 | 2,800 | 90 | ~2,800 t; parts-heavy. |
| Diesel-electric Cruise-missile Submarine | 1 ship | 2,020 | 17,000 | 850 | 3,200 | 100 | ~3,300 t. |
| Conventional Ballistic-missile Submarine | 1 ship | 2,900 | 23,000 | 1,100 | 4,000 | 120 | ~4,500 t. |
| Fleet Replenishment Ship | 1 ship | 1,225 | 110,000 | 600 | 3,500 | 200 | ~22,000 t; carries 50 supply. |
| UAV Carrier / Amphibious Assault Ship | 1 ship | 3,450 | 80,000 | 1,200 | 4,500 | 500 | ~16,000 t; aircraft bought separately. |
| Helicopter Carrier / Amphibious Assault Ship | 1 ship | 4,600 | 110,000 | 1,500 | 5,000 | 800 | ~22,000 t; aircraft bought separately. |
| Landing Ship Medium / LST | 1 ship | 420 | 25,000 | 250 | 1,200 | 120 | ~5,000 t. |

## Space constellations

Unmanned; production is parts/rare-heavy and very IC-intensive.

| Item | Issue unit | IC-days | Metals (t) | Rare materials (t) | Parts (t) | Manpower | Notes |
|---|---|---:|---:|---:|---:|---:|---|
| Optical Reconnaissance Constellation | 1 constellation | 1,425 | 150 | 80 | 300 | 0 |  |
| Missile Launch-warning Constellation | 1 constellation | 5,700 | 300 | 180 | 600 | 0 |  |
| GEO Military Communications Constellation | 1 constellation | 3,475 | 350 | 200 | 650 | 0 |  |
| Orbital Kinetic Bombardment Constellation | 1 constellation | 39,500 | 4,000 | 2,500 | 2,500 | 0 | 48 tungsten rods; very expensive. |
| Co-orbital Hunter-killer Constellation | 1 constellation | 7,625 | 250 | 150 | 500 | 0 |  |
| Orbital RF Jamming Constellation | 1 constellation | 2,150 | 220 | 130 | 450 | 0 |  |

## Missiles, drones and bombs

Stockpiled individually and produced per single munition. The workbook prices an 18-missile pack (48 for interceptor reloads); IC-days per munition = pack price / pack size. Bombs are scenario estimates.

| Item | Issue unit | IC-days | Metals (t) | Rare materials (t) | Parts (t) | Manpower | Notes |
|---|---|---:|---:|---:|---:|---:|---|
| Shahed-class One-way Attack Drone | 1 drone | 0.0678 | 1 | 0.05 | 0.1 | 0 | Workbook: 18 for 1.22 IC-days ($1.22M). Pack: 18 for 1.22 IC-days. |
| Cruise Missile Gen 1 | 1 missile | 0.875 | 6 | 0.2 | 0.5 | 0 | Workbook: 18 for 15.75 IC-days. Pack: 18 for 15.75 IC-days. |
| Cruise Missile Gen 2 | 1 missile | 1.6306 | 7 | 0.25 | 0.6 | 0 | Workbook: 18 for 29.35 IC-days. Pack: 18 for 29.35 IC-days. |
| Cruise Missile Gen 3 | 1 missile | 3.8139 | 9 | 0.4 | 0.9 | 0 | Workbook: 18 for 68.65 IC-days. Pack: 18 for 68.65 IC-days. |
| Cruise Missile Gen 4 | 1 missile | 5.8139 | 11 | 0.6 | 1.2 | 0 | Workbook: 18 for 104.65 IC-days. Pack: 18 for 104.65 IC-days. |
| Ballistic Missile — MRBM, Gen 3, hypersonic manoeuvre | 1 missile | 43.2 | 100 | 4 | 12 | 0 | Workbook builder Missile 1: 54 x 9 x 1.6 = 777.6 IC-days per 18. Pack: 18 for 777.6 IC-days. |
| Ballistic Missile — TBM, Gen 1, no manoeuvre | 1 missile | 1.6667 | 10 | 0.3 | 1 | 0 | Workbook builder Missile 2: 30 x 1 x 1 = 30 IC-days per 18. Pack: 18 for 30 IC-days. |
| Ballistic Missile — IRBM, Gen 4, hypersonic cruise | 1 missile | 208 | 200 | 10 | 25 | 0 | Workbook builder Missile 3: 104 x 12 x 3 = 3,744 IC-days per 18. Pack: 18 for 3,744 IC-days. |
| SAM Interceptor | 1 missile | 4 | 7 | 0.4 | 0.8 | 0 | Workbook: battery reload of 48 for 192 IC-days. Pack: 48 for 192 IC-days. |
| Low-altitude Hit-to-kill Interceptor | 1 missile | 6.4 | 8 | 0.6 | 1.2 | 0 | Workbook: battery reload of 48 for 307.2 IC-days. Pack: 48 for 307.2 IC-days. |
| High-altitude Hit-to-kill Interceptor | 1 missile | 16.8 | 10 | 1 | 2 | 0 | Workbook: battery reload of 48 for 806.4 IC-days. Pack: 48 for 806.4 IC-days. |
| Anti-satellite Interceptor | 1 missile | 34.9 | 12 | 1.5 | 3 | 0 | Workbook: battery reload of 48 for 1,675.2 IC-days. Pack: 48 for 1,675.2 IC-days. |
| Guided Bomb, 500 lb | 1 bomb | 0.1 | 0.5 | 0.02 | 0.1 | 0 | Scenario estimate (not in workbook). |
| Guided Bomb, 2,000 lb | 1 bomb | 0.3 | 1.5 | 0.06 | 0.25 | 0 | Scenario estimate (not in workbook). |

## Ammunition by calibre

Scenario estimates (not priced in the workbook). Small arms are abstracted and not tracked. Per round.

| Item | Issue unit | IC-days | Metals (t) | Rare materials (t) | Parts (t) | Manpower | Notes |
|---|---|---:|---:|---:|---:|---:|---|
| 155 mm Artillery Shell | 1 round | 0.01 | 0.2 | 0.01 | 0.02 | 0 | 10 IC/day -> 1,000 rounds/day. |
| 120 mm Tank Round | 1 round | 0.008 | 0.15 | 0.006 | 0.02 | 0 |  |
| 30 mm Autocannon Round | 1 round | 0.001 | 0.01 | 0.0005 | 0.002 | 0 |  |
| 122 mm MLRS Rocket | 1 rocket | 0.03 | 0.4 | 0.02 | 0.05 | 0 |  |

## Facilities, defences and launchers

Workbook facilities and equipment-type defences; manpower is the staff/crew that must be on the payroll.

| Item | Issue unit | IC-days | Metals (t) | Rare materials (t) | Parts (t) | Manpower | Notes |
|---|---|---:|---:|---:|---:|---:|---|
| Large Military Airbase | 1 facility | 6,350 | 120,000 | 500 | 3,000 | 600 | Platforms 20 squadrons; resilient to attack. |
| Medium Military Airbase | 1 facility | 3,900 | 70,000 | 300 | 1,800 | 350 | Platforms 8 squadrons. |
| Expedient Dirt Airstrip | 1 facility | 95 | 2,000 | 20 | 100 | 60 | Platforms 2 squadrons; high readiness penalty. |
| Hardened Aircraft Shelters (12) | 12 shelters | 245 | 6,000 | 30 | 150 | 20 | Protects one squadron; attached to an airbase. |
| Generic Warehouse | 1 facility | 57 | 600 | 10 | 60 | 30 | Stores 50 supply; explodes when hit. |
| Hardened Storage Facility | 1 facility | 330 | 4,000 | 20 | 200 | 40 | Stores 50 supply; hardened. |
| Surface Launch Site | 1 facility | 300 | 2,000 | 20 | 100 | 100 | 18 max salvo; unlimited storage; vulnerable. |
| Mountainside Missile Launch Complex | 1 facility | 2,125 | 20,000 | 150 | 600 | 300 | 18 max salvo; unlimited magazine; hides 2 launcher units. |
| SAM Battery (6 launchers) | 1 battery | 1,600 | 8,000 | 400 | 2,000 | 80 | Radar sold separately; workbook row says 8 launchers, package 6-launcher battery. |
| Low-altitude Hit-to-kill Battery (6 launchers) | 1 battery | 2,150 | 9,000 | 600 | 2,500 | 80 | Radar sold separately. |
| High-altitude Hit-to-kill Battery (6 launchers) | 1 battery | 2,700 | 10,000 | 800 | 3,000 | 80 | Radar sold separately. |
| Anti-satellite Interceptor Battery (6 launchers) | 1 battery | 2,700 | 10,000 | 900 | 3,200 | 80 | Radar sold separately. |
| Air-defense Radar Station | 1 radar | 125 | 300 | 60 | 180 | 80 | Required for SAM and cruise-missile defence to fire. |
| Terminal ABM Fire-control Radar | 1 radar | 505 | 500 | 150 | 400 | 120 | Required for terminal ballistic-missile defence. |
| Long-range Space / Midcourse Radar | 1 radar | 1,110 | 1,500 | 300 | 900 | 200 | Required to target satellites or ballistic missiles. |
| Mobile Missile Launcher Battalion (Cruise) | 1 battalion (18 launchers) | 630 | 3,000 | 150 | 500 | 350 | Launchers only; missiles counted separately. |
| Mobile Missile Launcher Battalion (Ballistic) | 1 battalion (18 launchers) | 630 | 3,000 | 150 | 500 | 350 | Launchers only; missiles counted separately. |

## Economic construction (scenario estimates)

Facilities built through construction lines. IC-days are the work; resources are physical inputs; payroll is paid to construction workers while building. Staff counts are cost-centre jobs after completion.

| Item | Issue unit | IC-days | Metals (t) | Rare materials (t) | Parts (t) | Manpower | Notes |
|---|---|---:|---:|---:|---:|---:|---|
| Office / City Capacity | 1 capacity = 50,000 people | 1,000 | 30,000 | 400 | 2,500 | 0 | Housing + 50,000 office jobs. Office workers are private tax base (not state payroll). Matches the 1,000 IC / $1B work-value idea. |
| Welfare / Services | 1 token = up to 250,000 covered people | 1,000 | 12,000 | 700 | 3,000 | 500 | Hospital/school network; staff are cost-centre payroll; coverage drives population growth. |
| Factory Capacity | 1 IC/day of capacity | 100 | 1,200 | 40 | 100 | 50 | Construction IC-days per IC/day; staff column is the 50 line workers per IC/day once operating. A 10 IC/day plant = 1,000 IC-days, 12,000 t metals, 400 t rare, 1,000 t parts. |
| Power Plant Capacity | 1 capacity | 500 | 20,000 | 600 | 3,000 | 150 | Burns fuel to produce electricity flow; capacity/output rates to tune. |
| Metal Mine Capacity | 1 capacity | 600 | 10,000 | 200 | 1,500 | 200 | Produces 5,000 t metals/month at capacity 1 (first-pass rate). |
| Rare-materials Mine Capacity | 1 capacity | 800 | 8,000 | 300 | 2,000 | 200 | Produces 500 t rare_materials/month at capacity 1 (first-pass rate). |
| Oil / Gas Field Capacity | 1 capacity | 500 | 8,000 | 150 | 1,500 | 150 | Produces 5,000 t fuel/month at capacity 1 (first-pass rate). |
| Port Capacity | 1 capacity | 400 | 15,000 | 100 | 1,500 | 150 | Logistics site; trade/imports are disabled in this scenario pass. |

## Recipes for intermediate products

| Product | Output | IC-days | Metals (t) | Rare materials (t) | Parts (t) |
|---|---|---:|---:|---:|---:|
| Parts | 1 t parts | 0.5 | 2 | 0.2 | — |

## Worked example — one destroyer

| Requirement | IC-days | Metals (t) | Rare materials (t) | Parts (t) |
|---|---:|---:|---:|---:|
| Destroyer direct BOM | 3,600 | 45,000 | 1,000 | 3,000 |
| Parts chain (3,000 t parts) | 1,500 | 6,000 | 600 | — |
| **Total** | **5,100** | **51,000** | **1,600** | **3,000** |

At 50 workers per IC-day and Emutopia's wage (`gdpPerPerson` $75.5k × wageShare 0.55 ≈ $41.5k/year ≈ $114/day; at 0.60 it is ~$124/day and the payroll is ~$42M), the chain's payroll is about **$38M** over the 360 days a 10 IC/day shipyard takes (including parts and mining workers). The workbook's $3.6B price is therefore not a cash bill: it is 3,600 IC-days of work value. The binding constraints are the shipyard/parts plants (5,100 IC-days), the mines (51,000 t metals + 1,600 t rare), and about 930 worker-years of payroll.

## Mine and factory first-pass rates

| Site | Capacity 1 output | Workers | Notes |
|---|---|---:|---|
| Metal mine | 5,000 t metals/month | 200 | finite reserve (scenario data) |
| Rare-materials mine | 500 t rare_materials/month | 200 | finite reserve |
| Oil/gas field | 5,000 t fuel/month | 150 | finite reserve |
| Factory | 1 IC/day per capacity unit | 50 | 100 IC-days + 1,200 t metals + 40 t rare + 100 t parts to build per IC/day |
| Office | 1 capacity = 50,000 people / GDP base | 0 state staff | 1,000 IC-days + 30,000 t metals + 400 t rare + 2,500 t parts |
| Welfare | 1 token covers up to 250,000 people | 500 | 1,000 IC-days + 12,000 t metals + 700 t rare + 3,000 t parts |
