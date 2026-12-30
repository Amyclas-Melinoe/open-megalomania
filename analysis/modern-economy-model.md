# Modern Industrial State — Scenario Economy Draft

Working design note, 2026-12-30. A **scenario preset**, not a global default; another scenario can define different resources, token types and rules. Motivated by the Emutopia vs Kiwiland tabletop game (`emutopia-kiwiland.md`).

## Scope and abstraction

We simulate **governments and regimes**, not people or every supply chain. The model tracks money, strategic chokepoints, industrial capacity, military stockpiles and the civilian-vs-military spending trade-off. Food, silicon fabs, rare-earth mines and similar are not simulated as full chains; a scenario includes only the chokepoints that change decisions (for a modern Pacific scenario: fuel, electricity, metals, rare/electronic materials, parts, ammunition, units). Food can remain untracked or be one aggregate resource if a scenario makes it a lever.

## Token graph

| Token / site | Role | Consumes | Produces | Notes |
|---|---|---|---|---|
| **Office / City** (Services/Office Space) | revenue base | electricity | **GDP** ($/tick) | Each unit of capacity contributes GDP; total GDP is the tax base. National capital is an objective plus an office cluster. |
| **Electricity** (power utility) | utility | oil/gas (fuel) | **electricity** (flow resource) | Powers Cities/Offices, Mines, Manufacturing, Welfare. Fuel shortage throttles power; power shortage throttles consumers by priority. |
| **Oil/gas field** (or import) + **Oil/gas storage** | fuel source + storage | labour/capacity | **fuel** | Fuel is also a military stockpile (fixed upfront in the tabletop rules). Storage tokens hold stock up to capacity. |
| **Mine** | extraction | electricity | **metals** and/or **rare materials** | Broad categories, not every mineral. Rare materials/electronics are the high-value chokepoint for advanced units. |
| **Manufacturing** | industrial capacity | electricity (+ labour) | **industrial capacity / parts** | See rules below; can be a generic IC producer feeding parts/ammo/assembly, or dedicated plants. |
| **Welfare / Services** (hospital/school) | civilian pole | money (upkeep), electricity | **wellbeing / stability / human capital** | Competes with military procurement for the same budget. Unfunded welfare degrades stability and/or growth. |
| **Port** | logistics | — | import/export/supply reach | Routes/links layer; needed for imports and sea supply. |
| **Warehouse / Hardened storage** | storage | — | holds **supply / fuel / parts / ammo** | Capacity in stock units; existing tabletop token stores 50 supply. |
| **Airbase / Airfield** | military facility | money upkeep, electricity | sortie capacity | Capacity 20/8/2 squadrons from the tabletop rules; mostly a wargame facility, with an economy upkeep. |
| **Unit tokens** | military force | money + IC + parts + ammo/rare materials | combat power / supply demand | Procurement/production outputs; combat resolution stays in the wargame/front layer. |

## Draft hard rules (tunable; not locked)

**1. Money and GDP.**
- Office/City capacity produces GDP. Set one scenario-global constant, e.g. **1 office-capacity = $1B GDP per year**, then a country's starting office capacity = its starting GDP (Emutopia 2099, Kiwiland 312) or split across capital/regional offices.
- Government revenue = GDP × tax rate. The time step matters: on a monthly tick, revenue = annual GDP × tax rate / 12; a 5-year game multiplies the annual military budget by 5 (the workbook's `167000×5`, `31000×5` in $M).
- Start with the historical split: Emutopia military 8% GDP, Kiwiland 10% GDP. The rest of government revenue is available for welfare/services; any shortfall goes to debt/financing gap (our existing fiscal rules).
- Alternative: keep population-based tax and let offices add to it; offices directly producing GDP is cleaner for the government/regime abstraction.

**2. Electricity.**
- Electricity is a non-storable flow resource. A Power token has capacity; each capacity burns fuel (e.g. **1 fuel → 4 electricity** per tick, or scenario-defined).
- Consumers draw electricity as an input by priority: households/cities first (stability), then mines/industry; a shortage records a bottleneck and throttles the affected sites. This uses our existing input-shortage machinery.
- Fuel storage is a stock; no domestic fuel production means the stockpile must be built before a war (fixed supply upfront).

**3. Mines and materials.**
- Mine tokens are `source` tokens with capacity, optionally finite reserves; they produce broad resources (`metals`, `rare_materials`) rather than a full periodic table.
- Advanced units and precision munitions require `rare_materials`/`electronics`; basic ground units and shells need `metals` + `parts` + `ammo`.

**4. Manufacturing and industrial capacity.**
- Draft option A (fits our current token engine): **Manufacturing tokens produce `industrial_capacity` (IC), a non-storable flow resource**. Separate plant tokens consume IC + materials + electricity:
  - Parts plant: `1 IC + 1 metal + 1 electricity → 2 parts`
  - Ammunition plant: `1 IC + 1 metal + 1 part + 1 electricity → 1 ammo batch` (an ammo batch is calibre-specific, e.g. 155 mm, 120 mm, 30 mm; small arms are abstracted)
  - Assembly plant: `IC + parts + ammo + rare materials → unit equipment` (ground brigade/battalion, aircraft squadron, ship; unit tokens are created from equipment via a procurement/deploy order)
- Draft option B: one flexible industrial pool allocated each tick among parts/ammo/unit orders. More flexible, but needs a new production-order layer; option A reuses our priority/input/bottleneck machinery now and can still let the player retool/expand plants.
- Procurement can also be **imported with money only** (the tabletop arms market), with lead time and procurement risk; domestic production uses IC/parts and is slower/safer. This makes factories meaningful without forcing every purchase through them.
- Hard numbers: calibrate IC so one Manufacturing capacity produces a useful fraction of a unit per tick. Example starting scale: a parts/ammo plant = 10 IC/tick; a ground battalion costs e.g. 30 IC-turns + parts + ammo; a 5th-gen squadron costs e.g. 120 IC-turns + rare materials; ships/missiles scale by the workbook prices. Exact values should be tuned to the 5-year game length.

**5. Units, shells, parts and supply.**
- Units are real unit tokens/stock entries, not money. Heavier munitions stay individual (as the tabletop game already tracks missiles/bombs); **shells are tracked by calibre** (e.g. `ammo_155`, `ammo_120`, `ammo_30`); small arms and food are abstracted into a generic `supply` or left out; **parts** are their own abstracted resource used in unit production/maintenance.
- Unit fielding consumes money (if imported) or IC + parts + ammo/rare materials (if domestic), then creates the unit token. Upkeep/operations consume fuel, ammo by calibre and supply from warehouses. Procurement risk can delay or reduce delivery (seeded/deterministic; no ambient randomness).

**6. Welfare / services.**
- A Welfare token (hospital/school) has an upkeep in money and electricity, and covers population/regions. Funded coverage produces **wellbeing** points; each tick, a share of government revenue is split between military procurement and welfare upkeep (a budget policy).
- Proposed effect (needs choice): funded welfare gives a small GDP growth/productivity bonus and a stability floor; unfunded welfare erodes stability/legitimacy, raising unrest/insurgency risk (Cassowary-style). Military orders compete directly with welfare upkeep for treasury; no free lunches.
- Do not model individual people: use coverage, stability and GDP growth as aggregate government-level variables.

**7. Government budget loop.**
- GDP (offices) → tax revenue → split between military budget and welfare/services + debt interest → procurement orders and construction pay from treasury; welfare upkeep is a recurrent claim; debt/financing-gap rules as in the M1 ledger.
- The government does not directly command private production; it buys or contracts. (Later: private vs state-owned distinction, not now.)

## Engine pieces needed

Already present: tokens with `source`/`transform` roles, recipe inputs/outputs, capacity/labour/priority, reserves, tracked variables, build/expand/retool commands with cost/time, stock/flow/bottleneck/event machinery, Ledger Sites UI, marker infrastructure.

Needed for this preset:

1. A **GDP/revenue source** from Office tokens (fiscal tax base from GDP flow/variable rather than only population; or a GDP stock/flow resource with treasury revenue rule).
2. **Storage tokens** (warehouses/oil/gas storage) with capacity and stock accounting (current reserves are only finite extractable reserves).
3. **Money upkeep / budget-split policy** for welfare and facilities, and welfare/stability variables; possibly a stability/legitimacy index tied to GDP growth.
4. **Unit/equipment procurement**: production orders or commands that consume IC + parts/ammo/rare materials and create unit tokens/stock; import-purchase path with money and procurement risk; units as consumers of supply/fuel/ammo.
5. **Manufacturing allocation** (option A plant types first; option B flexible IC pool later).
6. **Scenario preset + editor**: token types, resources, recipes and starting offices/mines/plants authored per scenario; map icons binding for sites.

## Questions to lock

1. Budget period: annual income vs 5-year envelope (the sheet uses ×5), and monthly tick revenue = annual/12?
2. Factories: option A (fixed plant types producing IC/parts/ammo) or option B (shared IC pool with production orders)? Are imports money-only, or must every unit pass through factory capacity?
3. Welfare effect: GDP-growth/productivity bonus, stability/legitimacy penalty, or both? How direct is the link to insurgency/Cassowary?
4. Resource granularity: is `metals` + `rare_materials` + `parts` + calibre-specific ammo enough, or do you want a few more categories (e.g. fuel types, electronics, food)?
5. Are units tokens/stockpiles now, and does combat stay out of the ledger (wargame/front layer), with the ledger only producing/fielding/supplying them?

## Refinement pass (2026-12-30)

### Office = 50k population / GDP — arithmetic check

`50,000 people × $20,000/person/year = $1B/year` per office capacity — consistent in itself. But the Emutopia/Kiwiland scenario's stated figures imply much higher output per head:

- Emutopia: 27,801,023 people → **556 office tokens** at 50k/token → $556B GDP at $1B/token, not $2,099B. $2,099B / 27.8M ≈ **$75.5k/person**.
- Kiwiland: 5,358,100 people → **107 office tokens** → $107B GDP, not $312B. $312B / 5.36M ≈ **$58.2k/person**.

So either:

- **Tune GDP per person per scenario** (recommended): keep 50,000 people per office capacity, let the scenario set `gdpPerPerson` (Emutopia ~$75k, Kiwiland ~$58k → ~$3.75B and ~$2.9B per office/year); or
- **Keep the universal $20k/person** and rescale this scenario's starting GDP to ~$556B / $107B and the military budgets to ~$44.5B / $10.7B; or
- Treat office capacity as something other than total population (e.g. 50k **workers** with dependents outside the model), which still leaves income per head below the scenario figures.

Recommended: per-scenario `gdpPerPerson` with 50k/pop per office capacity; the universal $20k/$1B is a good default preset.

### Taxable fraction and budget

Office GDP is the only GDP source. Only a fraction is taxable; e.g. `taxRate = 28%` of GDP:

- Emutopia: $2,099B × 28% ≈ $588B revenue; 8% GDP military = $167B; ~$421B remains for welfare/services + debt.
- Kiwiland: $312B × 28% ≈ $87B revenue; 10% GDP military = $31B; ~$56B remains for welfare/services + debt.

So the military budget is a share of GDP; the rest of tax revenue is the welfare/civilian pole and debt service. A five-year envelope = annual × 5 (the workbook's `167000×5` / `31000×5`).

### Population, housing and clustering

- **v1: no separate spatial housing/commuting layer.** Population lives on Office/City tokens (one urban site at a map region; 50k residents per capacity). Housing and jobs are bundled into that capacity. Welfare coverage drives population growth; city/office expansion adds capacity and people. This avoids simulating people/commuting and lets power/welfare serve real map sites.
- Optional later: add housing as a capacity cap on city tokens, and an agglomeration bonus for clusters of offices/services (e.g. +X% GDP per adjacent/urban cluster); only add if a scenario's decisions depend on it.

### Storage pools

Recommended: **each storage token owns its own pool** (resource → amount) with a capacity (and optionally accepted resource types). The polity's usable stock is the sum of its storage pools; consumption draws from the pools (no transport graph yet; per-region/pool logistics later). Destroying or capturing a storage token destroys or captures its pool — this makes guarding stockpiles meaningful, as the tabletop rules require. Fuel tanks and dry warehouses can accept different resource sets; a mixed warehouse can hold supply, parts, ammo etc. up to capacity.

### Manufacturing output: dollars or physical?

Recommended: keep manufacturing output **physical / IC**, not dollars. Money is the budget; industrial capacity is factory throughput; allowing factories to output dollars would create a second money printer and obscure whether an order is limited by budget or capacity.

- Introduce a scenario constant `valuePerIC` (dollars of procurement value per IC-month) to translate the workbook's $M prices into IC requirements. Example: `1 IC = $250M` → heavy brigade $5,500M ≈ 22 IC; 5th-gen squadron $3,820M ≈ 15.3 IC; destroyer $3,600M ≈ 14.4 IC; carrier $13,136M ≈ 52.5 IC. A factory token producing 5 IC/tick takes ~4.4 months for a brigade; tune `valuePerIC` and factory capacities so the five-year game has meaningful build times.
- **Imports:** pay the workbook money price, get procurement risk/lead time.
- **Domestic production:** pay money for inputs/labour (e.g. 50–70% of the imported price) + IC-time + parts + ammo/rare materials; slower/safer. This makes factories a real means of spending/converting money and materials into units.
- Factories may also contribute their output value to GDP (accounting), but that GDP is just taxable income; it is not a second spendable procurement currency.

## Refinement pass 2 (IC, production lines, office/welfare costs)

### GDP per person and tax rate

Both are scenario policies/data:

- `gdpPerPerson` is scenario data (default $20k; Emutopia ~$75.5k, Kiwiland ~$58.2k to match the doc figures).
- `taxRate` is an adjustable policy (e.g. 20–35%; 28% working example). Military spending is a share of GDP (8% / 10%) or a policy split of the budget; the remainder is the civilian/welfare pole + debt.
- One Office token = 50,000 people (capacity); GDP per office = 50,000 × gdpPerPerson / year.

### IC: work-days, not a second currency

- **1 IC = 1 IC-day of industrial work**, calibrated as roughly **$1M of procurement value**. The workbook's prices in $M therefore read directly as IC costs: destroyer $3,600M = 3,600 IC; heavy brigade $5,500M = 5,500 IC; 5th-gen squadron $3,820M = 3,820 IC.
- **Factory tokens are pools of IC capacity**, rated in **IC per day** (e.g. a 10 IC shipyard = 10 IC/day), expandable/scalable. They have no fixed recipe; their capacity is allocated to production lines. Default capacity cost: **$1M per IC/day** (so light industry of 10–50 IC = $10–50M); heavy yards may carry a capacity-cost multiplier if a 10 IC/day shipyard should cost more than $10M.
- **Production lines (HOI4-style)** are the new state layer: each line has a product, total IC cost, accumulated IC-days, allocated factory IC/day, optional required inputs (parts, rare materials, ammo, fuel), and a queue/serial count. Each monthly tick adds `IC/day × days in tick` (30) to progress; on reaching total IC the product is delivered and excess progress rolls to the next item. A 10 IC/day shipyard builds a 3,600 IC destroyer in 360 days (~12 monthly ticks).
- **Money and IC are both charged for domestic orders**: the government pays the order's money price from the budget (it is how the state spends money), and factories must supply the IC-days to build it. **Imports** pay money only, with lead time and procurement risk, and need no factory IC. (If we want domestic to be cheaper in money, charge a domestic money discount, e.g. 60–80% of the import price, while still requiring IC.)
- **Construction** is also a line: Office token = **1,000 IC / $1B**, Welfare token = **1,000 IC** (plus money); factory capacity expansion = 1 IC/day per $1M. A 10 IC/day construction pool builds an office in 100 days (~3.3 ticks). This unifies offices, welfare, factories and units under the same line/queue mechanic.

**Payback check:** with `gdpPerPerson = $75.5k`, one office generates ~$3.75B GDP/year; at 28% tax that is ~$1.05B/year against a $1B + 1,000 IC build cost — about a one-year payback in a mature economy. At $20k/person it is $1B GDP → $280M/year → ~3.6-year payback. Either raise office cost when gdpPerPerson is high (e.g. 2,000–3,000 IC / $2–3B for an Emutopia-scale office) or accept fast office growth; tune in playtest.

**HOI4-line details to choose:** flat IC or efficiency ramp (e.g. 50% → 100% over N months); retooling delay when switching a line's product; serial queue vs one item per line; whether factory pools are split across lines by explicit allocation each tick or by fixed factory assignments. Start flat with explicit factory-to-line assignment and serial queues; add efficiency/retool later if needed.

## Refinement pass 3 — money vs IC accounting, automatic efficiency

### Don't double-charge the order

The clean rule: **the $1M per IC-day is the value of the work, not an extra bill on top of the price.** A $3,600M destroyer needs 3,600 IC-days of work; that work is worth $3.6B. A 10 IC/day shipyard therefore contributes **$10M/day of production value** and completes the destroyer in 360 days. Over those 360 days the government pays $3.6B in **progress payments** from the budget (equivalent to the workbook price), and the line consumes the physical inputs (metals, parts, rare materials, electricity) as **physical constraints**. The physical inputs are not also charged as a second $3.6B; their cost is inside the price/work value.

- **Domestic order:** progress payments = effective IC/day × $1M/day from treasury; IC-days gate the build time; physical inputs consumed by the recipe; delivery when progress reaches cost. No lump-sum price on top of progress payments.
- **Import order:** full workbook price paid at order, no IC-days or tracked physical inputs, lead time + procurement risk.
- **Factory capex is separate:** building/expanding a factory costs $1M per IC/day of capacity (e.g. 10 IC/day = $10M; heavy shipyards can carry a capacity-cost multiplier like ×20). It is a one-time capital cost, not a daily charge; operating wages/energy are covered by the order's progress payments (or a small factory upkeep if we choose to add one).
- If a domestic order is paid in full at order time instead of progress payments, do not also charge daily IC cash; the IC-days only gate delivery time then.

So: a destroyer costs **$3.6B in treasury + 3,600 IC-days of factory time + physical materials**, whether the money is paid over 360 days or upfront. It never costs $3.6B twice.

### Efficiency ramp and retooling as automatic hard rules

Yes — put it in the engine and make it invisible/mandatory, never an AI chore:

- Each production line has an `efficiency` value (0–1). Effective IC/day = allocated factory IC/day × efficiency. When a line starts a new product (or is retooled), efficiency starts at `efficiencyStart` (e.g. 0.5) and rises automatically by `efficiencyGainPerTick` (e.g. +0.08 per monthly tick) to 1.0. No decisions, no prompts.
- Retooling: changing a line's product resets efficiency to `efficiencyStart` and blocks output for `retoolTicks` (e.g. 1–2 ticks); the engine does this automatically on the line's state.
- Serial queues: a line produces the assigned item repeatedly; on completion, leftover progress rolls to the next item (or idles). Commands choose product, factory allocation and desired repeats once; the tick does the rest.
- All values are scenario constants (`efficiencyStart`, `efficiencyGainPerTick`, `retoolTicks`, `lineRetool`) with defaults. Forecast/commit already carries state, so line progress and efficiency survive skips, replay and reload; the Ledger shows the efficiency/progress; the AI only sees a summary and never has to manage per-line ramps.
- Start with a mild ramp (e.g. 0.5 → 1.0 over ~6–8 ticks) plus retool delay; flat efficiency is a config away.

## Refinement pass 4 — production only (no arms market)

Decision: **scrap the upfront purchase / foreign arms market.** In this scenario production *is* the game; no pseudo Eagleland/America sells finished arms to everyone. Everything military is built at home from factories, labour, energy and materials.

- **No imported units, aircraft, ships, missiles, ammo or parts.** There is no money-only path and no foreign procurement risk table. The workbook prices remain as **work-value calibration**: $1M ≈ 1 IC-day, so a destroyer is 3,600 IC-days + physical inputs; a heavy brigade 5,500 IC-days + inputs; a 5th-gen squadron 3,820 IC-days + inputs.
- **No upfront purchase or instant build.** All military output, munitions, parts and construction come from **production/construction lines**: IC-days accumulated over ticks, inputs consumed, progress payments from the budget while work proceeds. Lines pause if the treasury cannot pay the progress installment (financing gap/debt rules decide whether the state borrows instead); factories idle if materials or electricity are short. This makes budget, factories, energy and materials bind together.
- **Procurement risk is gone; industrial risk replaces it.** Instead of a foreign seller failing to deliver, the hard constraints are IC capacity, factory efficiency/retooling, material shortages, electricity/fuel shortfalls and (if scenario rules add them) blockades/sabotage. Shortfalls appear as automatic bottlenecks in the Ledger.
- **Construction follows the same rule.** Office tokens (1,000 IC-days + ~$1B work value), Welfare tokens (1,000 IC-days + work value), factory capacity and airbases/warehouses are all built through construction lines. Factory capacity itself must cost meaningful IC-days to build (e.g. a 10 IC/day factory needs 1,000 IC-days of construction work, not 10), so a factory cannot bootstrap-clone itself in a day; this is a tuning constant.
- **Raw materials:** finished arms are not imported. The scenario can still choose whether **raw inputs** (fuel, metals, rare materials) are domestic only or can be imported through ports with money (and blockade exposure). For the first Emutopia/Kiwiland pass, default to domestic production + starting stockpiles; enable raw imports later only if ports/trade are meant to matter.
- **The loop becomes:** Offices/Services → GDP → tax revenue → budget split between production progress payments, welfare upkeep and debt → factories consume IC + materials + electricity → units/ammo/parts/facilities → offices/factories expand → more GDP/population. Welfare competes with production for the same budget; factories and resources gate what money can become.
- **Welfare still TBD**; its role as the civilian budget pole and population-growth driver is unchanged. Unit tokens and combat remain in the wargame/front layer; the ledger produces, fields and supplies them.

## Refinement pass 5 — population assignment (tax base vs cost centres)

Population becomes an explicit tracked pool with **assignments**, not just a number:

- **One Office capacity unit = 50,000 people** (housing + 50k office job slots). A single city/office token can have capacity > 1 (e.g. 10 capacity = 500k people), so a country's 27.8M people need ~556 office capacity units, not 556 map tokens.
- Each person is assigned to exactly one role:
  - **Office** → tax base. GDP = office-assigned people × `gdpPerPerson`; tax revenue = GDP × tax rate. This is the only GDP source.
  - **Mine / Manufacturing / production** → cost centre. These workers produce resources/IC/parts/ammo/units; they cost wages/upkeep and do **not** generate GDP/tax.
  - **Military units / facilities** → cost centre. Manpower drawn from the same population; they cost wages + supply, and being understrength throttles the unit/facility.
- **GDP formula:** `GDP = taxBasePopulation × gdpPerPerson`, where `taxBasePopulation` is the number of people working in office roles. `taxBasePopulation = population − costCentreWorkers` (bounded by office capacity). Assigning 100k people from offices to factories or the army reduces the tax base and GDP; building offices adds capacity/housing and, once populated, grows the tax base.
- **Housing/office capacity:** office capacity is housing + office jobs. Population growth is driven by welfare and cannot exceed available housing (or grows slowly beyond it with an overcrowding penalty — choose later). A new/expanded office token creates capacity; welfare makes population grow into it and thrive. No separate spatial housing layer or commuting yet; people are a national pool rooted in cities/offices, assignable to any owned site (transport abstraction).
- **Cost-centre wages/upkeep:** each cost-centre worker draws a scenario-set wage or upkeep from the treasury per tick (e.g. `wagePerWorkerPerTick`; military may have a higher upkeep plus supply). This makes a mine/factory/military unit a real budget cost, competing with welfare and with lost tax revenue. (Alternatively wages can be absorbed into production progress payments; explicit payroll is cleaner for the tax-base vs cost-centre contrast.)
- **Assignment is automatic:** the engine allocates population to cost-centre jobs by token priority (military/facility requirements first or scenario priority, then mines/manufacturing; existing M1 `laborPerCapacity` allocation becomes `manpowerPerCapacity`). Unassigned residual population fills office jobs up to office capacity. If there are not enough people for a new unit/factory, it is understaffed and reports a bottleneck; if there are more people than office jobs, the excess is unemployed (no GDP; welfare/unrest hook later). No AI per-token labour micromanagement.
- **Unit manpower is per unit type, not per “battalion”.** Each producible unit/facility type carries an explicit `manpower` value in scenario data:
  - infantry battalion ~600 people; heavy armour battalion ~450; artillery battalion ~500; FPV/UAS unit much fewer people per combat power; special forces company ~100–150;
  - fighter squadron (12 aircraft) ~150–300 including pilots and ground crew, differing by generation/support; AWACS/bomber squadrons larger;
  - destroyer ~300 crew; cruiser ~350; carrier ~1,500–2,000 plus air wing; submarine ~70–100;
  - missile launcher battalion ~300–500; airbase/warehouse staff etc.
  These are placeholders to tune; a high-tech “battalion” can draw very different manpower from an infantry battalion while keeping the same echelon name. Unit tokens store their `manpower`/`assignedPopulation`; combat losses (wargame layer) return or remove people from the pool.
- The population state is per polity plus per-token assignment records (`workersAssigned`, `personnel`, `residents` on offices); the Ledger can show tax-base vs cost-centre population, wages, and per-site staffing. Forecast/commit carries assignment state like any other ledger state.

**Choices to confirm:** whether cost-centre wages are an explicit payroll or folded into progress payments; the exact office-capacity-to-population cap (hard housing cap vs overcrowding penalty); whether welfare growth is the only population-growth driver; and whether military/facility manpower has priority over industrial manpower (or is set by a policy).

## Refinement pass 6 — explicit payroll, welfare coverage, calibration warning

### Payroll formula (cost centres)

- Every cost-centre person — mines, manufacturing, construction, military units, facilities, welfare staff — is on the state payroll while assigned. Office workers are private/tax base and are not on the state payroll (their income is captured through GDP/tax); if office workers are also to be paid by the regime, say so, because then their net contribution is tax − wage.
- `annualWagePerCostCentreWorker = wageShare × gdpPerPerson`, with `wageShare` a scenario constant (e.g. 0.55–0.65). Monthly payroll = assigned workers × annual wage / 12 (or per tick days/365). This automatically scales payroll with the scenario's `gdpPerPerson`; when gdpPerPerson is adjusted, wages follow.
- Payroll is explicit in the state:
  - each token records `workersAssigned`/`personnel`; the polity's monthly payroll is the sum over cost-centre roles; the treasury pays it as part of the tick's fiscal step; unpaid payroll is a financing gap/bottleneck and can throttle assignments.
  - **On top of physical inputs:** manufacturing a unit consumes its material inputs (metals, parts, rare materials, electricity, fuel) *and* the payroll of the workers building it, plus whatever non-labour costs the line carries.
  - Military units/facilities have their own `manpower` (per unit type, see pass 5) and draw payroll + upkeep/supply; high-tech units differ in people and materials even when both are called a battalion.

### Calibration warning: payroll-only makes equipment far cheaper than the workbook

At Emutopia's `gdpPerPerson` ~$75.5k and a 55% wage share, a cost-centre worker costs ~$41.5k/year (~$114/day). Even a destroyer needing 3,600 IC-days with a generous 100 workers per IC-day would be 360,000 worker-days ≈ **$41M** in payroll — far below the workbook's **$3.6B**. A payroll-only world would therefore either make equipment extremely cheap relative to budgets, or require absurd worker counts per IC.

Two consistent ways out:

1. **Recommended: keep `$1M per IC-day` as the total production cost, split it into explicit payroll + non-labour cost.** A 10 IC/day shipyard costs $10M/day total, of which `workers × daily wage` is explicit payroll (e.g. $1–2M/day) and the remainder is non-labour production cost (energy, materials/consumables, depreciation/overhead). Physical inputs are additionally consumed as bottlenecks. The workbook's $3.6B destroyer then equals 360 days × $10M/day, wages are explicit and gdpPerPerson-scaled, and the budget stays calibrated. The payroll share is tunable (`workersPerIC` × wage / `$1M/IC-day`).
2. **Payroll + materials only, rescale the catalogue:** drop the $1M/IC-day cash rate; the destroyer's money cost is payroll + purchased materials; then rescale unit prices/budgets down to fit (or accept much larger forces per budget). Simpler to explain but breaks comparison with the workbook.

Welfare staff and construction workers are cost-centre payroll too, included in the same monthly payroll.

### Welfare coverage and population growth

- Each welfare token has a **coverage cap**: `coveragePerWelfareToken` people (scenario constant; e.g. 100,000–250,000, tune against office capacity of 50k people/unit). Total covered = funded/staffed welfare tokens × cap, capped at population.
- `coverage = min(1, covered / population)`.
- Monthly population growth = `baseGrowthRate + welfareGrowthBonus × coverage` (e.g. base 0.05%/month, bonus up to +0.08%/month at full coverage), applied up to the housing/office capacity cap (`office capacity units × 50k`). Over capacity: growth stops (or overcrowding penalty, TBD).
- Welfare tokens are built through construction lines (1,000 IC-days + materials), consume electricity, and employ welfare staff (cost-centre payroll); if payroll/electricity is short, coverage falls proportionally, slowing growth. This is how welfare competes with military/industrial payroll and construction for the same budget.
- Offices vs welfare: offices add housing + office jobs + GDP capacity; welfare does not add GDP directly but raises population growth (future tax base and workers) and can later feed a stability/legitimacy hook.

**Still open:** whether office workers receive a state wage in addition to being the tax base (recommended: no); choice of option 1 vs 2 for production cost; `wageShare`, `workersPerIC`, `coveragePerWelfareToken`, base growth and welfare bonus values.

## Refinement pass 7 — resources from mines + payroll, and the equipment table

Decision: equipment costs **payroll + physical resources from mines**. There is no cash price tag on top. This is option 2 from pass 6; the calibration consequence is spelled out below.

### What money now pays for, and what the workbook $M column means

- **Resources are physical inputs, not purchases.** Mines, oil/gas fields, factories and power plants are part of the state's production system; their workers are cost-centre payroll. The cash cost of a domestically built item is the **payroll of every worker in its chain** (direct factory workers, parts workers, miners, construction workers); resources are tonnage constraints.
- **Workbook $M → IC-days.** One IC-day of work is calibrated at $1M of workbook procurement value, so the workbook's price column reads directly as IC-days: destroyer $3,600M = 3,600 IC-days; heavy brigade 5,500; 5th-gen squadron 3,820; carrier 13,135.8; 155 mm shell is a scenario estimate. Missile packs divide by pack size (18 missiles, 48 for interceptor reloads).
- **Consequence:** a destroyer's direct payroll is ~$20.5M (3,600 IC-days × 50 workers × $114/day), and the whole chain including parts and mining is ~$38M (about 930 worker-years), not $3.6B. The $3.6B is production effort, not a cash bill. If the $167B / $31B military envelopes are meant to remain binding on equipment purchases, we would need either a resource levy/work-value cash rate or a rescale; with payroll-only cash, money binds on **headcount** (every worker moved out of offices costs lost tax + a wage) and equipment is gated mainly by **resources, IC-days and people**. This is consistent with "production is the game", but the scenario's tax/budget numbers should be re-tuned around payroll rather than the workbook price totals. Flagged, not yet resolved.

### Resource categories

| Resource | Unit | Source | Used by |
|---|---|---|---|
| `metals` | tonnes of gross feedstock | metal mines | everything: hulls, structures, armour, barrels, vehicle bodies |
| `rare_materials` | tonnes of gross feedstock | rare-materials mines | engines, sensors, electronics, alloys, magnets, explosives/energetics feedstock |
| `fuel` | tonnes of oil/gas equivalent | oil/gas fields | power plants (→ electricity), operational fuel for ships/air/vehicles |
| `parts` | tonnes of manufactured components | parts production lines | units, aircraft, ships, missiles, radars, facilities |
| `electricity` | flow | power plants (fuel in) | offices, mines, factories, welfare (consumption per capacity / per IC-day) |

Food, silicon fabs and specific rare earths are not modelled; `rare_materials` and `parts` are the deliberate high-end chokepoints. `metals` and `rare_materials` are **gross tonnage from mines**, deliberately generous (roughly 4–5× finished mass or more) to cover refining loss, scrap and waste; no separate refining stage. Munitions: heavy munitions tracked individually (missiles, bombs, interceptors), shells by calibre (155 mm, 120 mm, 30 mm, 122 mm rocket), small arms abstracted and untracked. `fuel` is not in the equipment bills of material — it is consumed by power and operations.

### Equipment table

Full first-pass table (97 entries): [modern-equipment-table.md](modern-equipment-table.md); machine-readable: [modern-equipment.json](modern-equipment.json); generator: [build_equipment_table.py](build_equipment_table.py). Covers land formations/battalions, aircraft squadrons, ships, space constellations, missiles/drones/bombs, ammunition by calibre, facilities/defences/launchers, and economic construction (office, welfare, factory per IC/day, power, mines, oil/gas, port).

Representative rows (IC-days | metals t | rare t | parts t | manpower):

| Item | IC-days | Metals (t) | Rare (t) | Parts (t) | Manpower |
|---|---:|---:|---:|---:|---:|
| Heavy (tank) Brigade | 5,500 | 90,000 | 1,800 | 4,000 | 2,100 |
| MBT Battalion | 815 | 22,000 | 500 | 1,200 | 450 |
| Light Infantry Battalion (motorized) | 330 | 6,600 | 90 | 400 | 680 |
| 5th-generation Fighter Squadron (12) | 3,820 | 1,200 | 200 | 500 | 180 |
| 6th-generation Fighter Squadron (12) | 8,600 | 1,300 | 250 | 600 | 200 |
| Air-defense / ASW Destroyer | 3,600 | 45,000 | 1,000 | 3,000 | 330 |
| Aircraft Carrier | 13,135.8 | 375,000 | 5,000 | 20,000 | 1,800 |
| 155 mm Shell (1 round) | 0.01 | 0.2 | 0.01 | 0.02 | — |
| Cruise Missile Gen 2 (1) | 1.6306 | 7 | 0.25 | 0.6 | — |
| Office capacity (50,000 people) | 1,000 | 30,000 | 400 | 2,500 | — |
| Welfare token (up to 250,000 covered) | 1,000 | 12,000 | 700 | 3,000 | 500 staff |
| Factory capacity (1 IC/day) | 100 | 1,200 | 40 | 100 | 50 line workers |

**Parts recipe:** 1 t parts = 0.5 IC-day + 2 t metals + 0.2 t rare_materials (generous). Parts are a manufactured intermediate; a unit's parts input is on top of its own metals/rare, and the parts' metals/rare are counted when parts are made. Electricity is drawn per IC-day; payroll is paid to all workers in the chain.

### Worked example — one destroyer

| Requirement | IC-days | Metals (t) | Rare (t) | Parts (t) |
|---|---:|---:|---:|---:|
| Destroyer direct BOM | 3,600 | 45,000 | 1,000 | 3,000 |
| Parts chain (3,000 t parts) | 1,500 | 6,000 | 600 | — |
| **Total** | **5,100** | **51,000** | **1,600** | **3,000** |

A 10 IC/day shipyard finishes the hull in 360 days; a parts plant needs ~4.2 IC/day alongside it; the mines must deliver ~4,250 t metals and ~133 t rare per month. Payroll: ~335,000 worker-days × $114/day ≈ **$38M** (direct 180,000 + parts 75,000 + metal mining 61,200 + rare mining 19,200 worker-days). 50 workers per IC-day is the first-pass default.

### Mine, factory and construction first-pass figures

- Metal mine: 1 capacity → 5,000 t metals/month, 200 workers; build 600 IC-days, 10,000 t metals, 200 t rare, 1,500 t parts; finite reserve (scenario data).
- Rare-materials mine: 1 capacity → 500 t rare/month, 200 workers; build 800 IC-days, 8,000 t metals, 300 t rare, 2,000 t parts; finite reserve.
- Oil/gas field: 1 capacity → 5,000 t fuel/month, 150 workers; build 500 IC-days, 8,000 t metals, 150 t rare, 1,500 t parts; finite reserve.
- Factory: 1 IC/day capacity = 50 line workers; build 100 IC-days + 1,200 t metals + 40 t rare + 100 t parts per IC/day (so a 10 IC/day factory = 1,000 IC-days + materials). Heavy yards can carry a multiplier later.
- Office: 1 capacity = 50,000 people = 1,000 IC-days + 30,000 t metals + 400 t rare + 2,500 t parts; produces GDP/tax base, not payroll staff.
- Welfare: 1 token covers up to 250,000 people = 1,000 IC-days + 12,000 t metals + 700 t rare + 3,000 t parts; 500 staff (cost-centre payroll), electricity; growth effect as pass 6.
- Power plant: 1 capacity = 500 IC-days + 20,000 t metals + 600 t rare + 3,000 t parts; 150 staff; burns fuel → electricity.
- Port: 1 capacity = 400 IC-days + 15,000 t metals + 100 t rare + 1,500 t parts; 150 staff; logistics, not used for imports in this pass.

### Engine implications (not yet built)

1. **Factory pools + production lines:** state per polity: factory capacity in IC/day, lines with `{product, allocatedIC, progressICDays, efficiency, retoolingUntil, queue}`; inputs consumed from stockpiles per progress; output to stockpiles or unit tokens; progress payments = actual payroll per tick (and any overhead if we later add it).
2. **Stockpiles:** polity stocks for `metals`, `rare_materials`, `parts`, `fuel`, shells by calibre, heavy munitions; mines/parts/ammo lines feed them; units/facilities consume operational stock (later). Storage tokens own pools (pass 6).
3. **Population assignment/payroll:** roles and wages as pass 5–6; workersPerIC first-pass 50; payroll accrues as work happens; unpaid wages bottleneck/stop lines.
4. **Construction:** currently `buildToken` pays upfront cost and counts ticks; under the new production-only rules construction should become construction lines (IC-days + materials + payroll), or token type buildCost/buildTicks becomes a scenario mapping of an IC-days + BOM recipe. Needs an engine decision.
5. **Scenario preset + editor:** equipment table is scenario data; the editor reads the scenario's own token types/resources; map markers for sites (the slice that was next before this design detour).

**Open questions:** (a) do the $167B/$31B 8%/10% envelopes stay as binding military spending, or is money deliberately looser and the game is resource/IC/people-bound? (b) first-pass values to tune: workersPerIC 50, parts recipe, mine rates, office/welfare/factory costs; (c) item granularity: squadrons/ships as one production item vs aircraft/individual ships; (d) whether heavy industry (shipyards) gets a construction/IC multiplier; (e) fuel feedstock in BOM or only power + operations.

## Refinement pass 8 — infantry mobility classes: foot, motorized, airborne, marines, militia

> **Superseded on transport (see pass 9):** the Foot Battalion + Truck Lift Package split below was rejected. Modern regular battalions — including light and airborne — hold organic utility vehicles and transport; the corrected model folds transport into the battalion and reserves "no standard motor pool" for militia. The light-battalion and brigade numbers below remain valid; passes 8's foot/package rows were removed from the equipment table.

The user asked "how light is our light infantry?" — the source is ambiguous, so the table now makes the classes explicit.

### What the source says

- Workbook `Light (motorized) Brigade`: package "3 inf + 1 arty + logistics", note "A light infantry brigade with trucks (actual light infantry, not US Army 'light')".
- Workbook `Ind. Light Infantry Battalion`: note "LARGE PENALTY IF NOT ATTACHED TO BRIGADE!" — no separate foot-infantry price, and it does not say the battalion itself owns trucks.
- Operational unit list: "Light Infantry Battalion (motorized)" and "Light Infantry Brigade"; "Marines Brigade (expeditionary capability)"; "Insurgents (Battalion sized)".
- Basic Stats combat power: Light Inf Bn 1; Airborne Bn 1; Marines Bn 2; IFV Bn 2; MBT Bn 3; Militia 0.33; Special Forces Company 0.5; artillery/MLRS/SPG/FPV 1; logistics "-".
- TTS pieceset vocabulary distinguishes Light Infantry, Motorised Infantry, Mechanized Infantry, Airborne Infantry, Airmobile Infantry, Amphibious Infantry, Mountain Infantry and more — the wargame clearly expects the motorized/foot distinction visually.
- Lift assets in the workbook: 1 transport squadron moves 1 airborne battalion (or artillery), 3 for para logistics; 3 light utility helicopter squadrons (trips) move 1 infantry battalion or supply.

**Verdict:** in the tabletop rules "light infantry" is **modern motorized line infantry** (truck-borne regulars, not airborne/air-assault and not foot), and the truck fleet is priced either inside the light battalion or in the brigade package. Our earlier row had 330 IC-days / 3,000 t metals with no trucks, so in resource terms it was silently a foot battalion. Fixed by splitting the class and showing the truck package.

### The classes in the table

| Class | IC-days | Metals (t) | Rare (t) | Parts (t) | Manpower | Mobility / vehicles | Combat power |
|---|---:|---:|---:|---:|---:|---|---:|
| Foot (Leg) Infantry Battalion | 270 | 3,000 | 60 | 250 | 600 | none integral; lifted by truck company, rail, helicopter or transport aircraft | 1 |
| Truck Lift Package (one battalion) | 60 | 3,600 | 30 | 150 | 80 | ~60 trucks + drivers/mechanics | — |
| Light Infantry Battalion (motorized) | 330 | 6,600 | 90 | 400 | 680 | ~60 integral trucks; road-mobile | 1 |
| Airborne (parachute) Battalion | 450 | 3,500 | 80 | 280 | 600 | no organic trucks; parachute/airlanding kit; airlift-dependent | 1 |
| Marines Battalion | 762 | 4,500 | 120 | 350 | 650 | amphibious/expeditionary kit; sealifted; brigade fields amphibious IFVs | 2 |
| IFV (mechanized) Battalion | 640 | 11,000 | 350 | 800 | 550 | ~60 IFVs; fights mounted | 2 |
| MBT Battalion | 815 | 22,000 | 500 | 1,200 | 450 | ~58 tanks | 3 |
| Insurgent / Militia Battalion | 32 | 1,200 | 15 | 80 | 400 | no standard motor pool or artillery; old/light weapons; ad hoc technicals | 0.33 |

- **Motorized = foot + truck lift:** 270 + 60 = 330 IC-days; 3,000 + 3,600 = 6,600 t metals; 60 + 30 = 90 t rare; 250 + 150 = 400 t parts; 600 + 80 = 680 men. The workbook's 330 IC-days is treated as the motorized standard; the foot battalion (270) and truck package (60) are scenario estimates. If a different convention is preferred (e.g. 330 = foot, motorization a separate add-on), the numbers can be relabelled without changing the model.
- **Light (motorized) Brigade reconciled:** 3 motorized battalions + towed artillery + brigade troops/logistics = 3,275 IC-days (workbook), 28,000 t metals, 450 t rare, 1,700 t parts, 2,600 men. This matches 3 × 680 + 400 artillery + 160 brigade slice.
- **Airborne Brigade reconciled:** 3 airborne battalions + artillery + slice = 3,750 IC-days (workbook), 26,000 t metals, 400 t rare, 1,200 t parts, 2,500 men.
- **Marines are not light infantry:** they cost more than light/motorized (762 IC-days, combat power 2) and are expeditionary/amphibious; the marine brigade is built around amphibious IFVs (3 IFV + 1 arty + logistics).
- **Militia is not just cheap infantry:** irregular, old/light weapons, no integral trucks or artillery, low training and readiness, combat power 0.33 vs 1 for a light battalion. In play it should be raised politically or equipped from old stockpiles rather than produced on a normal defence line; the table row (32 IC-days) is only a notional cost if a scenario wants militia equipment as a line. It also consumes little supply and has no motor pool. A scenario should usually make militia non-producible through the standard equipment table and treat it as a scenario/political action.
- **Airmobile / air-assault** is not a separate production line: model it as a foot or airborne battalion plus helicopter lift (light utility/attack helicopter squadrons) in the operational layer.
- **What the ledger owns vs the wargame layer:** the economic model differentiates these classes by what they consume (trucks, lift, fuel/spares, payroll, manpower) and by combat power stored as unit-type data; actual movement, airlift, amphibious lift and combat remain the wargame/front layer's rules. If operational supply is later modelled, motorized/mechanized/airborne units draw more fuel and spares than foot or militia, and airborne/marine deployments depend on transport/amphibious shipping.

## Refinement pass 9 — transport is organic; correction to pass 8

Decision: **do not separate infantry from its organic transport.** Pass 8's Foot Battalion + Truck Lift Package split is removed from the equipment table. It was an over-correction to the workbook's ambiguity: modern regular battalions — including the lightest US IBCT and airborne formations — hold organic utility vehicles (Humvees/GMVs/light tactical vehicles) and trucks in their HQ, weapons, medical and logistics elements. What differs is the **kind and scale** of integral transport, protection and strategic lift, not whether a battalion owns vehicles at all.

### Corrected principle

- Every regular infantry battalion's row already includes its organic vehicles and the drivers/mechanics who crew them. The metals, rare materials, parts, IC-days and manpower shown are for the whole battalion slice; there is no separate "buy trucks to motorize this battalion" item.
- Classes differ by:
  - **Light infantry (motorized/truck-borne):** organic soft-skinned trucks (~60) and light utility vehicles; road-mobile as a battalion, limited protection and payload; 330 IC-days, 6,600 t metals, 90 t rare, 400 t parts, 680 men (600 rifle + ~80 drivers/mechanics), combat power 1. This is the source's "Light (motorized)" standard.
  - **Mechanized / IFV:** organic IFVs (~60); fights mounted; 640 IC-days, 11,000 t metals, 350 t rare, 800 t parts, 550 men, combat power 2.
  - **Airborne:** organic air-droppable light utility vehicles (GMV/Humvee/ATV class), light support weapons and airlanding kit included; no heavy truck fleet; requires strategic airlift (1 transport squadron per battalion/artillery, 3 for para logistics); 450 IC-days, 3,500 t metals, 80 t rare, 280 t parts, 600 men, combat power 1. Its dependence is on airlift and resupply, not on being vehicle-less.
  - **Marines:** organic amphibious/expeditionary kit and light vehicles; sealifted; the marine brigade fields amphibious IFVs; 762 IC-days, 4,500 t metals, 120 t rare, 350 t parts, 650 men, combat power 2.
  - **Airmobile / air assault:** organic light vehicles plus helicopter lift (light utility/attack helicopter squadrons); no separate production line.
  - **Militia / insurgent:** the one class where ad hoc or absent transport is appropriate — old/light weapons, technicals or civilian trucks rather than a standard motor pool, no integral artillery or logistics, low training; raised politically/from stockpiles; 32 IC-days, 1,200 t metals, 15 t rare, 80 t parts, 400 men, combat power 0.33.

### What happened to "infantry without motorized equipment"

- If a scenario wants to model a regular light battalion stripped of its truck lift (a vehicle-poor or dismounted role, or vehicle attrition), treat it as a **readiness/mobility state**, not a separate standard production item. The arithmetic still exists: removing the ~60 trucks from a light battalion leaves its organic light utility vehicles and rifle elements — ~270 IC-days, 3,000 t metals, 60 t rare, 250 t parts, 600 men. That is a conditional state or scenario variant; the default modern light battalion includes its transport. Likewise, a scenario that wants both light (partial organic truck lift) and motorized (full truck lift) can define two organic variants differing in truck count/cost, rather than a battalion plus a separate truck package.
- Militia remains a different type rather than a truck-less light battalion: irregular weapons, readiness and supply, no standard motor pool.
- The TTS pieceset has both "Light Infantry" and "Motorised Infantry" symbols, but the workbook prices one light battalion and the operational list calls it "Light Infantry Battalion (motorized)"; the table therefore keeps one standard light (motorized) battalion and does not invent a vehicle-less regular one.

### Table impact

- Removed: Foot (Leg) Infantry Battalion (270 IC-days) and Truck Lift Package (60 IC-days) from the equipment table; 99 → 97 entries.
- Unchanged: Light Infantry Battalion (motorized) at 330 IC-days / 6,600 t metals / 90 t rare / 400 t parts / 680 men; Light (motorized) Brigade at 3,275 IC-days / 28,000 t metals / 450 t rare / 1,700 t parts / 2,600 men. Both already include organic transport.
- Notes updated: Airborne Battalion (organic air-droppable light vehicles included; strategic airlift required), Marines Battalion (organic amphibious kit and light vehicles included), Militia Battalion (ad hoc technicals/civilian trucks, no standard motor pool).

## Refinement pass 10 — the irregular infantry tier (militia / guerrillas)

Decision: add one dedicated irregular infantry type covering both militia and guerrillas. It is the untrained/hastily trained tier, deliberately vague on motorized transport: civilian vehicles/technicals are assumed when available, with no standard organic truck fleet.

### The type

The earlier `Insurgent / Militia Battalion` row is replaced by **Irregular Infantry Battalion (Militia / Guerrilla)**:

| Field | Value |
|---|---|
| Issue unit | 1 battalion |
| IC-days | 32 (workbook's "SPECIAL!" notional price for old weapons handed out) |
| Metals (t) | 1,200 |
| Rare materials (t) | 15 |
| Parts (t) | 80 |
| Manpower | 400 |
| Combat power | 0.33 (vs 1 for a light infantry battalion) |
| Training tier | untrained / hastily trained |
| Transport | ad hoc: civilian vehicles/technicals assumed when available; no standard organic truck fleet or logistics |
| Roles | militia, guerrilla (scenario tags; one equipment type) |
| Raising | political / from population and old stockpiles; not a standard factory line by default |

### What this means in the model

- **Untrained/hastily trained tier:** quick to raise and cheap in equipment, low readiness, poor in conventional combat (0.33 vs 1); suited to insurgency, territorial defence, rear-area security and irregular warfare. The 32 IC-days is not comparable to a trained regular battalion's cost — it is the old-weapons-and-light-gear package, with training mostly an issue of personnel time and political mobilisation, not factory output.
- **Vague motorization:** no fixed truck or utility-vehicle count in the BOM; civilian vehicles/technicals are assumed ad hoc and are not part of military production. The wargame layer should treat irregular mobility as improvised/uncertain. If a scenario wants explicitly motorised irregulars, use a scenario tag/modifier; do not turn them into the regular light (motorized) battalion.
- **Militia vs guerrilla:** same equipment type and training tier; the scenario can tag a raised unit `militia` (local/territorial, part-time defence, tied to home regions) or `guerrilla` (dispersed insurgent/irregular fighters, operating behind lines or in contested territory). Both can be raised politically/from old stockpiles; neither is a normal production-line product.
- **Equipment:** old/light weapons and light gear — no heavy weapons, artillery, standard trucks or logistics slice. Small arms are abstracted; the row's small tonnage covers old weapons, ammunition and gear. A scenario that wants to model militia/guerrilla equipment production can use this row, or require an old-weapons/small-arms stockpile; the default is to make them non-producible through the standard defence table.
- **Not a regular infantry variant:** it is a separate tier — not a truck-less light battalion, not a cheap motorized battalion, and not a reserve of regulars. Regular light infantry remains trained and organically transported.

### Table impact

- Renamed/re-specified `Insurgent / Militia Battalion` → `Irregular Infantry Battalion (Militia / Guerrilla)`; row count stays 97.
- JSON item gains explicit `trainingTier`, `transport`, `combatPower`, `roles` and `raising` fields; the markdown note carries the same description.
