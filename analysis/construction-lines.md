<!-- Open Megalomania — modified fork of Open Historia, 2026-12-30. Licensed AGPL-3.0-or-later; see LICENSE. -->

# Construction Lines + Construction Player UI + Generic Token Inputs — Spec

> **Open Megalomania fork document (modified 2026-12-30).** Part of a modified fork of Open Historia. The entire modified work is licensed under AGPL-3.0-or-later; see [LICENSE](../LICENSE).

Status: **proposed and implemented in this slice** (branch `feat/modern-industry`). Builds on [modern-industry.md](modern-industry.md), [modern-economy-model.md](modern-economy-model.md) and [modern-equipment-table.md](modern-equipment-table.md).

## 1. Problem

The modern tick already runs equipment production lines from factory IC/day pools, materials and payroll, but building a site (office, welfare, factory, power plant, mine, oil field) still uses the placeholder `buildToken` command: a money cost paid upfront plus a fixed number of ticks. That contradicts the agreed ruleset: **production/construction is the game** — every facility should be built from IC-days, materials and workers' payroll, competing with equipment for the same factory capacity, with no pseudo-market or lump-sum purchase. And the player has no way to order or manage any of it.

This slice adds:

1. **Construction lines** — buildable token types carry a construction recipe (IC-days + materials per capacity). A construction project is a queued job that draws IC/day from the same factory pool as production lines, starts at the same efficiency ramp, consumes materials as work is done, pays the factory workers through the existing payroll, and creates the token on the map when the work is complete.
2. **Player Construction UI** — a new right-hand drawer where the player orders sites, allocates factory IC/day to each project, pauses/updates/cancels, and sees materials, progress, efficiency and estimated completion.
3. **Generic per-token inputs / offices on electricity** — any token role may declare `inputs`; the engine consumes them for whatever resource the scenario names. The modern preset now makes offices consume electricity, with electricity coming from power plants (fuel) and competing with mines, welfare and factories.

## 2. What is a construction line?

- It is a **job to build one new token instance** on a region: a token type plus `capacity` (and a derived reserve for resource sources), owned by the polity.
- It is **not** an equipment production line: production lines output stockpile units/resources from `modern.equipment`; construction lines output a map site. They share the factory pool (IC/day), workers, efficiency ramp and payroll logic.
- There is **no upfront money cost**. Cash cost is the payroll of the workers in the shared factory pool while the work runs (already counted by the factory pool); the physical cost is IC-days plus the construction recipe's materials, drawn from the polity's stockpiles.
- Work is **automatic** once ordered: every tick the engine allocates the project's share of the factory pool, applies efficiency and material limits, consumes materials, advances progress, and completes the token when `progressICDays >= icDaysPerCapacity × capacity`. No AI attention, no per-tick confirmation.
- Construction shares the factory pool with production lines: if the sum of all production-line and construction-line IC/day requests exceeds the owned factories' capacity, everything is scaled proportionally (existing `factory_capacity` bottleneck). Players must take IC/day away from equipment lines to build faster, or build more factories.

### Out of scope for this slice

- Expanding or retooling an existing site through construction lines (`expandToken` / `retoolToken` still work as legacy commands; a later slice can turn them into construction jobs).
- Demolition, multi-stage construction, contractors/private industry, and a separate construction workforce pool.
- Reworking the legacy `buildToken` command: it remains for older scenarios/tests; the modern preset keeps interim `buildCost`/`buildTicks` fields only because the legacy command reads them. Modern play uses construction lines.

## 3. Scenario data: token type construction recipe

Token types gain an optional normalized `construction` block:

```js
construction: {
  icDaysPerCapacity: 1000,                  // IC-days to build 1 capacity unit; finite > 0
  inputs: [ { resource: "metals", perCapacity: 30000 }, ... ], // materials per 1 capacity unit
  reservePerCapacity: 300000                // optional; only on role "source"; finite >= 0
}
```

- Omitted → the token type is not buildable through construction lines. `orderConstruction` rejects it.
- Cost of a project: `targetICDays = icDaysPerCapacity × capacity`; total materials = `perCapacity × capacity` for each input; material consumption rate per IC-day of work = `perCapacity / icDaysPerCapacity` (capacity cancels).
- `inputs` must name declared resources; zero/negative per-capacity entries are dropped; duplicate resources rejected. Any resource the scenario declares can be a construction input (metals, rare_materials, parts, fuel, …).
- `reservePerCapacity` is allowed only on `source` types. A built source gets `reserve = capacity × reservePerCapacity`; omitted means no finite reserve (scenario's choice). Non-source types must not set it.
- `markerKind`, role and icon semantics are unchanged; the built token appears on the map through the existing economy-site marker layer (authored markers or synthetic token markers at the region centroid).

### Modern preset recipes (first-pass, from the economic construction table)

| Token type | IC-days per capacity | Metals (t) | Rare materials (t) | Parts (t) | Reserve per capacity |
|---|---:|---:|---:|---:|---:|
| Office / City | 1,000 | 30,000 | 400 | 2,500 | — |
| Welfare / Services | 1,000 | 12,000 | 700 | 3,000 | — |
| Factory | 100 | 1,200 | 40 | 100 | — |
| Power Plant | 500 | 20,000 | 600 | 3,000 | — |
| Metal Mine | 600 | 10,000 | 200 | 1,500 | 300,000 t |
| Rare-materials Mine | 800 | 8,000 | 300 | 2,000 | 60,000 t |
| Oil / Gas Field | 500 | 8,000 | 150 | 1,500 | 300,000 t |

Capacity scales every number: a 10 IC/day factory costs 1,000 IC-days + 12,000 t metals + 400 t rare + 1,000 t parts; an office district of capacity 3 costs 3,000 IC-days + 90,000 t metals + 1,200 t rare + 7,500 t parts, houses 150,000 people and employs up to 150,000 office workers.

## 4. Engine state

`state.modern` gains:

```js
state.modern = {
  lines: { ... },                 // equipment production lines (unchanged)
  constructions: {
    [projectId]: {
      id, polity, tokenType, tokenId, region, capacity,
      reserve,                    // only for source types with reservePerCapacity
      label,
      icAllocated,                // IC/day requested for this project
      progressICDays,             // completed IC-days
      efficiency,                 // starts at modern.efficiencyStart, rises at efficiencyGainPerTick, capped 1
      status,                     // "active" | "paused"
      last: {                     // what happened on the previous tick
        workICDays, inputs: { [resourceId]: qty }, workers, payroll
      }
    }
  },
  pendingOrders: [ ... ],         // raw one-shot ledger commands queued by the player UI for the next tick
  polities: { ... }               // unchanged shape
}
```

- `createModernState` seeds `constructions: {}` and `pendingOrders: []`.
- `normalizeModernState` round-trips constructions and pending orders: projects are dropped if the id is invalid, the polity/token type is unknown, the token type has no construction recipe, capacity is not > 0, or region is empty; numbers are clamped; `last.inputs` is keyed by the recipe's resources; `reserve` is kept only on sources. `pendingOrders` is preserved as a bounded array of plain records (commands are validated when the tick applies them).
- Completing a project removes it from `state.modern.constructions` and adds a token state to `state.tokens` under `tokenId` (shape identical to `createEconomyState` token states: `owner`, `explicitOwner`, `type`, `label`, `region`, `capacity`, optional `reserve`, `links: []`, `construction: null`, `variables`, `flows`). It produces on the following tick.
- Owner semantics mirror scenario sites: **source** tokens are created with `owner: ""`, `explicitOwner: false` so they follow the land they sit on; **transform / office / welfare / factory** tokens are created with `owner: polity`, `explicitOwner: true` so they stay with the country that built them.
- Token ids are allocated when the order is validated (`tokenId` optional in the command; otherwise deterministic `site-<tokenType>-<n>` unique against `state.tokens`, existing constructions and the same command batch). Project ids are optional; otherwise `build-<tokenType>-<n>` unique against constructions and the batch.
- `report.modern`/`state.modern` round-trip through forecast/commit/replay/reload unchanged.

## 5. Commands

Added to `LEDGER_COMMAND_TYPES` (alongside `setPolicy`, `buildToken`, `expandToken`, `retoolToken`, `setLine`, `cancelLine`):

| Command | Fields | Effect |
|---|---|---|
| `orderConstruction` | `{ polity, tokenType, region, capacity, ic, label?, id?, tokenId? }` | Queue a new project. Reject unknown type/no recipe, bad polity/id, capacity not > 0, bad `ic`, empty region, region unknown/water/not owned by the polity when MapFacts are available, duplicate project or token id. No money changes hands. Receipt: `{ type, polity, id, tokenId, tokenType, region, capacity, ic }`. |
| `setConstructionAllocation` | `{ polity, id, ic }` | Change an existing project's IC/day allocation (`ic` finite ≥ 0; 0 pauses). Does not reset progress or efficiency. Receipt `{ type, polity, id, ic }`. |
| `cancelConstruction` | `{ polity, id }` | Remove a project; IC-days and materials already spent are lost (no refund). Receipt `{ type, polity, id }`. |

- Unknown/wrong-owner projects are rejected with the existing receipt shape (`{ index, type, reason }`) and produce the existing `command_rejected` bottleneck/event.
- **Application timing:** commands are one-shot and apply at the start of the next tick. The player UI does not mutate `constructions` directly; it appends commands to `state.modern.pendingOrders`. At the start of the next modern tick the engine validates and applies `[...pendingOrders, ...explicitTurnCommands]`, then clears `pendingOrders` in the resulting state. Forecast/commit is absolute, so a committed skip contains the applied commands and cleared queue; a stale/failed turn leaves the queue intact to try again. Pending orders are bounded (32) and validated like any other ledger command.
- The legacy `buildToken` / `expandToken` / `retoolToken` commands stay for existing scenarios/tests and still work in modern definitions (interim money cost + ticks). New player UI never emits them.

## 6. Tick algorithm changes

Per polity, inside the modern tick:

1. **Commands** — merge/apply `pendingOrders` and explicit commands, then clear `pendingOrders`.
2. **Workforce plan** — unchanged for resource/transform/welfare tokens and offices, except that offices now take part in the generic input pass (see §7). Factory pool plan now sums **both** production-line `icAllocated` and construction-project `icAllocated`; capacity and labour scaling apply to the combined total, and the `factory_capacity` message covers lines and construction. Each production line and each construction project gets an allocation share `allocated / totalAllocated`.
3. **Execute tokens / factory pool** — unchanged (factory actual capacity/workers/theta, including factory electricity inputs). Office inputs are consumed in the token pass.
4. **Production lines** — unchanged (retool countdown, input-limited work, efficiency ramp, outputs).
5. **Construction projects** — in stable id order, after production lines, using the same `factoryActualCapacity`:
   - The project's effective IC/day = `factoryActualCapacity × (icAllocated / totalAllocated)`; staffed workers/payroll for `last` mirror production lines (`effectiveIC × workersPerIC`, `workers × monthlyWage`) so project + line staff shares sum to the factory worker payroll.
   - `potentialICDays = effectiveIC × efficiency × workDaysPerTick`, capped at the remaining work `targetICDays − progressICDays`.
   - Materials: for each construction input, rate = `perCapacity / icDaysPerCapacity`; work is limited by the smallest available-stock/rate ratio. If limited, record a `construction_shortage` bottleneck `{ code, polity, construction: projectId, resource, amount, message }` (amount = lost IC-days) and raise the event title "Ledger construction limit".
   - Consume the materials actually needed; record `last.inputs`, `last.workICDays`, `last.workers`, `last.payroll`; advance `progressICDays`.
   - If `progressICDays >= targetICDays` (within epsilon): complete — create the token (owner semantics above, label, region, capacity, derived reserve, seeded variables, empty flows), remove the project, and (optional) append an audit note; no equipment stockpile change. Otherwise ramp efficiency (`min(1, efficiency + efficiencyGainPerTick)`), set `status` active when work > 0 else paused.
   - A project whose factory allocation share is 0, or whose materials are exhausted, simply pauses; it consumes nothing and keeps its progress/efficiency.
6. **Fiscal** — payroll already includes factory workers from the combined pool; no other money flow for construction. `factory` metrics keep their shape (`capacityIC`, `allocatedIC` now includes construction, `usedIC`, `workers`).
7. **Events / history / report / forecast** — construction bottlenecks appear in `state.polities[name].bottlenecks` and events; `report.modern` carries constructions. Completion is visible in the token list/Sites/Ledger; a `construction_completed` event is not required in this slice.

## 7. Generic token inputs (scenario-flexible consumption)

The engine must not care *which* resource a token consumes: token types declare `inputs: [{ resource, perCapacity }]`, and the modern tick consumes them for **every role** (`source`, `transform`, `office`, `welfare`, `factory`).

- **Token consumers in priority order** — `source`, `transform`, `welfare` and `office` tokens are one list sorted by descending `type.priority` then token id. Power plants (priority 100) therefore produce electricity before consumers; offices sit at priority 60 and draw electricity before the factory pool (factory priority 40 in the preset). A scenario can reorder consumption by changing priorities.
- **Factory pool** — inputs on factory token types are consumed for the actual factory capacity after the token pass (existing behaviour); any resource can be named.
- **Planning** — before GDP/tax/payroll/funding, run a virtual-stock pass over the token consumers in priority order using planned capacities: each consumer's capacity is input-limited by virtual stocks, inputs are subtracted, and outputs (e.g. electricity from power) are added to the virtual stock for later consumers. Office usable capacity from that pass gives housing, office workers and GDP/tax; planned cost-centre payroll/funding uses the same pass. The factory pool virtual consumption is applied afterwards to complete the plan.
- **Execution** — token consumers run in the same priority order against real stocks with the funded ratio applied to cost-centre tokens; each consumes its inputs and records `capacityUsed`, `inputs`, `lostToInputs` and an `input_shortage` bottleneck on itself when short. Offices consume inputs too; their usable capacity is capped by the plan's input-limited capacity (so a funding shortfall does not silently change the tax estimate), and their `capacityUsed`, `inputs`, `lostToInputs` and `laborUsed` (office-worker share) are recorded on the token's flows. Housing is the input-limited office capacity × `peoplePerOfficeCapacity`; a city whose power is cut cannot house or employ its full capacity. GDP/tax are computed from the powered office capacity.
- **No role special-casing for inputs.** The only role-specific behaviour left is what a role *does*: source/transform produce an output, welfare gives coverage, office gives housing/GDP, factory supplies IC/day. Resource consumption itself is data.
- **Preset change:** the modern preset's `office` token type now declares `inputs: [["electricity", 10]]` (10 MWh per office capacity per tick). Power plants produce 1,000 MWh per capacity from 20 t fuel, so the demo's Australia grid is sized accordingly. This is scenario data: another ruleset can make offices consume nothing, consume water, or require a different resource.

## 8. Projection for the UI

`projectLedger` (modern definitions only) adds to each polity row's `modern`:

```js
constructions: [ {
  id, polity, tokenType, tokenTypeLabel, role, region, capacity, reserve, label, tokenId,
  icAllocated, progressICDays, targetICDays, progressRatio, efficiency, status,
  last: { workICDays, inputs: [{ resourceId, label, unit, amount }], workers, payroll }
} ],
pendingOrders: [ { index, type, ...fields } ],   // raw queued commands, index = position in state.modern.pendingOrders
```

and extends `modern.factory` with `productionAllocatedIC`, `constructionAllocatedIC`, `spareIC` (keeping `capacityIC`, `allocatedIC`, `usedIC`, `workers`).

`projection.definition.modern` gains `buildable`: the token types with a construction recipe:

```js
buildable: [ { id, label, role, markerKind, icDaysPerCapacity, reservePerCapacity,
               inputs: [{ resourceId, label, unit, perCapacity }] } ]
```

`buildLedgerBrief` gains bounded `Construction:` lines (active projects progress, pending orders count) when present. Legacy definitions/projections stay unchanged.

## 9. Player Construction UI

A new lazy right-hand drawer **Construction** alongside the Ledger and Advisor, with its own HUD button (same drawer width/resize/close/back behavior, flat grey surfaces, no gradients or purple, `data-no-translate` on dynamic labels). It reads the runtime world/game through `useRuntimeState` and `projectLedger`; it writes only through `mutateWorldState` appending commands to `world.economy.modern.pendingOrders` (never edits world directly in render, never calls the AI).

### 9.1 Header and shared pool

- Title **Construction**, engine-computed subtitle, country name and current unit.
- **Factory pool** summary: total IC/day, allocated to production lines, allocated to construction, spare IC/day, and factory workers. This makes the competition with equipment lines visible before the player commits IC.
- If the game has no economy definition / ledger is off / no buildable token types: plain empty states ("This scenario does not define a buildable economy", "No site types can be constructed in this scenario").

### 9.2 Active construction projects

For each project of the player's polity (from `row.modern.constructions`):

- Name (label), token type label, role, region, capacity, reserve for sources; status pill **Active** / **Paused**.
- Progress: `progressICDays / targetICDays IC-days` and percent, flat progress bar; efficiency percent.
- IC/day allocated, workers and payroll last tick, materials used last tick, and any `construction_shortage`/`factory_capacity`/`payroll_shortage` bottleneck notes scoped to this project.
- **IC/day control**: numeric input + "Update" (queues `setConstructionAllocation`), and quick "Pause" (set 0) / "Resume" (restore previous allocation remembered locally or field). One queued change per project at a time: if there is a pending `setConstructionAllocation` for the same id, show it as queued and allow withdrawing it before adding another.
- **Cancel**: confirms ("Cancel construction of X? Materials and IC-days already spent are lost.") then queues `cancelConstruction`.

### 9.3 Start a construction project

A form:

- **Site type**: select over `projection.definition.modern.buildable`, showing label and role (e.g. "Office / City — houses 50,000 people").
- **Capacity**: numeric input (min 0.1, step 1; default 1) with the unit explained for the selected type (IC/day of factory capacity, 50,000 people, 250,000 covered people, or 1 deposit). Unit economics are shown live: total IC-days, materials (resource, amount, unit), derived reserve for sources ("the mine will hold 300,000 t per capacity"), and the owner rule ("resource sites follow the land; buildings stay with [country]").
- **Region**: select of regions the player owns (from the map/catalog; falls back to a text input if the region catalog cannot load). The region must be land owned by the player.
- **Label**: optional text (defaults to the token type label).
- **IC/day**: numeric input (min 0, step 0.5/1), defaulting to the spare factory IC/day or 1 when none is spare. The form shows whether the request fits the current spare capacity; if not, it warns that production and other projects will be scaled proportionally.
- **Start construction**: appends `orderConstruction` to `pendingOrders`. It does not spend money or start work until the next tick. The form clears / shows the queued order immediately.
- A rough **estimated time** (ticks/months) using the efficiency ramp and current allocation; materials and workers shown; no promise of exact completion (materials/power may pause it).

### 9.4 Queued orders

List `pendingOrders` for the player with a plain description ("Start Factory @ New South Wales (capacity 2, 4 IC/day)", "Change IC/day on Office…", "Cancel …") and a **Withdraw** button that removes that entry from `pendingOrders` before the next tick. Explain: "Orders take effect on the next tick. Withdraw before time advances."

After the next tick the engine either applied the order (project appears/updates/disappears) or rejected it (`command_rejected` appears in the Ledger and in the panel's notices). Pending orders are not shown in the Ledger.

### 9.5 Mobile and accessibility

- Same drawer at 390px width; forms stack single-column, inputs full width, buttons at least 40px tall, no horizontal overflow; back closes the drawer; Escape closes it as other drawers do.
- Inputs have labels; buttons are real `<button type="button">`; disabled states when there is nothing to submit; errors are text (not colour only).
- New UI strings go into `public/lang/catalog-en.json`, sorted, avoiding collisions with the institution authoring screens. Update notice `2026-12-construction-orders` (minor) in `src/Game/GameUI/updates/notes.js`.

## 10. Tests and evidence

- Engine: `modernConstruction.test.js` covering construction recipe normalization/rejection, `orderConstruction` / `setConstructionAllocation` / `cancelConstruction` validation and receipts, shared factory capacity scaling between production lines and projects, input-limited work and shortage bottleneck, efficiency ramp, completion token creation (owner semantics, reserve, label, region, capacity, tokenId), cancel (no refund), pending orders applied once and cleared, forecast/commit/replay round-trip, reload normalization; generic inputs on office (electricity limits office capacity, GDP and population growth) and factory/welfare/source unchanged; preset recipes and office electricity.
- Projection: construction rows, pending orders, factory allocation split, buildable options, brief lines; legacy unaffected.
- UI: `constructionUi.test.js` (source/architecture guards for read/write seams and pending order helpers), main drawer wiring/button tests updated; panel pure helpers unit-tested (cost/target/ETA/region filtering/order descriptions/validation).
- Real-UI evidence: isolated modern demo with office electricity and a construction order queued and completed over ticks; screenshots of the Construction drawer (desktop + phone), queued orders, active project, and the Ledger/Ledger Sites showing the completed site; update notice desktop + phone. Evidence goes in `analysis/construction-ui/` and is linked from `modern-industry.md` / this spec.

## 11. Implementation status and evidence (2026-12-30)

**Implemented.** Branch `feat/construction-lines` (stacked on `feat/modern-industry`). Full suite: **9,107 tests, 9,103 pass, 0 fail** (2 skipped, 2 todo); engine economy suite **113 tests, 113 pass**; `npm run build` passes; ESLint 0 errors on all changed/new files. `public/lang/catalog-en.json` is **15,542** entries (+96, sorted, collision-checked); update notice **`2026-12-construction-orders`** — "Build sites from your factories".

### What landed

- **Engine (`definitions.js`, `modernDefinition.js`, `modernState.js`, `commands.js`, `modernTick.js`)**: `construction` token-type recipes; `state.modern.constructions` and `pendingOrders`; `orderConstruction`, `setConstructionAllocation`, `cancelConstruction`; shared factory pool allocation across production and construction (with proportional scaling, efficiency ramp and material-limited pauses); automatic completion into a real token (source follows land, buildings stay with the builder; derived reserve; deterministic ids); construction bottlenecks/events; forecast/commit/reload round-trip. Generic per-token inputs: every role's `inputs` are consumed in priority order; offices now draw electricity, with a virtual-stock plan pass that makes office capacity, housing, office workers and GDP/tax depend on the power available. Tests: `modernConstruction.test.js` (14), `modernInputs.test.js` (7), existing 92 economy tests unchanged and green.
- **Preset (`modernPreset.js`)**: seven construction recipes per §3 table (office/welfare 1,000 IC-days; factory 100; power 500; metal mine 600 + 300k t reserve/capacity; rare mine 800 + 60k; oil field 500 + 300k); office `inputs: [["electricity", 10]]`. Existing `buildCost`/`buildTicks` remain only for legacy `buildToken`/`expandToken`/`retoolToken`.
- **Projection (`summary.js`)**: `row.modern.constructions`, `row.modern.pendingOrders` (with original state index), extended `modern.factory` (`productionAllocatedIC`, `constructionAllocatedIC`, `spareIC`), `definition.modern.buildable`, bounded `Construction:` brief lines. Tests: `modernConstructionSummary.test.js` (8) + updated fixtures.
- **Player UI (`construction.jsx` + `constructionModel.js`, `main.jsx`)**: Construction HUD button (above Ledger) and right drawer with Factory pool, Active construction projects (IC/day Update, Pause/Resume, Cancel confirm, progress/efficiency/ETA/workers/payroll/materials/bottleneck notes), Start a construction project form (site type, capacity, owned-region picker, label, IC/day, live IC-days/materials/reserve/owner rule/ETA/spare warning), and Queued orders with Withdraw. All writes go through `mutateWorldState` appending commands to `state.modern.pendingOrders`; orders apply at the next tick. Tests: `constructionUi.test.js` (25) + main/ledger wiring pin updates.

### Isolated demo (real browser, no AI secrets)

Demo save: `analysis/modern-demo-data` (outside the repo), Modern Day map, 36 authored sites, three seeded ticks ending 2016-03-31. Three construction orders were queued on tick 1: Port Augusta Works (Factory, capacity 1, 3 IC/day, South Australia), Darwin Office District (Office, capacity 1, 2 IC/day, Northern Territory) and Taranaki Peaker (Power, capacity 1, 1 IC/day, New Zealand). One order — Hobart Welfare Services @ Tasmania (welfare, capacity 1, 2 IC/day) — was left pending for the player UI.

- **Completed via construction:** Port Augusta Works finished at the end of tick 3 (100 IC-days for 1 factory capacity); it appears as a new factory token and raises Australia's factory pool from 22 to 23 IC/day. The two other seeded projects remain active: Darwin Office at 104.4/1,000 IC-days (10%, 74% efficiency), Taranaki Peaker at 74.4/500 IC-days in New Zealand. No bottlenecks in any of the three ticks.
- **Office electricity:** Australia's 11 power-plant capacity produced 11,000 MWh; consumers drew 10,010 MWh (offices 5,700, welfare 3,360, mines 310, oil/gas 90, factories 550) and 990 MWh were discarded. The Sydney Office District (capacity 210) consumed 2,100 MWh; GDP $175.06B/month, 27.82M office workers, 100% welfare coverage and 27.88M → 27.93M population were unchanged because the grid covered the full office load.
- **Player UI flow:** the Construction drawer opened with the Darwin project active and the Hobart order queued (Factory pool 22 total / 17 production / 2 construction / 3 spare IC/day). Through the real form the test selected **Metal Mine**, capacity 1, region **Western Australia (AUS.11_1)**, label "Pilbara Expansion Mine", 2 IC/day; the live cost showed 600 IC-days, 10,000 t metals, 200 t rare materials, 1,500 t parts, a 300,000 t reserve per capacity, the resource-follows-land rule, and an estimate of about 13 ticks (13 months) at 1.83 effective IC/day and ~91.67 workers. Submit queued `orderConstruction`; Update on Darwin queued `setConstructionAllocation` (3 IC/day); Withdraw removed that allocation order. The queue then held the seeded Hobart order and the new mine order.
- **Time skip:** clicking the timeline's "1 month" preset ran a real engine-only skip (zero `/api/ai/relay` requests) from 2016-03-31 to 2016-04-30. The queue was applied and cleared; the Construction drawer then showed **3 active Australian projects** — Darwin Office District (148.8/1,000 IC-days, 15%, 82% efficiency), Hobart Welfare Services (30/1,000, started from the queued order), Pilbara Expansion Mine (30/600, started from the UI form order) — plus the New Zealand Taranaki project; the factory pool read 23 total / 17 production / 6 construction / 0 spare / 1,150 workers. Zero console errors and zero horizontal overflow at 390px; phone screenshots at 390×844 show the drawer at x=0, width 390.

### Evidence files (`analysis/construction-ui/`)

| File | Shows |
|---|---|
| [construction-ui/construction-top.png](construction-ui/construction-top.png) | Desktop Construction drawer: Factory pool 22 / 17 production / 2 construction / 3 spare, and the active Darwin Office District project. |
| [construction-ui/construction-projects.png](construction-ui/construction-projects.png) | Active construction projects section scrolled into view. |
| [construction-ui/construction-form-empty.png](construction-ui/construction-form-empty.png) | Start form before entry. |
| [construction-ui/construction-form-filled.png](construction-ui/construction-form-filled.png) | Metal Mine form filled: capacity, Western Australia, label, 2 IC/day, 600 IC-days, materials, 300,000 t reserve, owner rule and ETA. |
| [construction-ui/construction-queued.png](construction-ui/construction-queued.png) | Queued orders before submission (seeded Hobart welfare order). |
| [construction-ui/construction-queued-after-submit.png](construction-ui/construction-queued-after-submit.png) | Queued orders after submitting the mine order (Hobart + Pilbara). |
| [construction-ui/construction-after-skip.png](construction-ui/construction-after-skip.png) | After the engine-only month skip: three active projects, pending queue cleared, factory pool 23 / 17 / 6 / 0 and 1,150 workers. |
| [construction-ui/construction-phone-top.png](construction-ui/construction-phone-top.png), [construction-ui/construction-phone-projects.png](construction-ui/construction-phone-projects.png), [construction-ui/construction-phone-form.png](construction-ui/construction-phone-form.png) | The same drawer at 390×844 (pool/project/form). |
| [construction-ui/update-notice-construction-orders.png](construction-ui/update-notice-construction-orders.png), [construction-ui/update-notice-construction-orders-phone.png](construction-ui/update-notice-construction-orders-phone.png) | Update notice "Build sites from your factories" (desktop and phone). |
| [construction-ui/construction-ui-report.json](construction-ui/construction-ui-report.json) | DOM/text checks, form values, queued/withdrawn orders, skip result, world read-back (pending 0; three active projects + NZ; factory split), console errors (none), AI requests (0), phone overflow checks. |

The demo is built by `analysis/modern-demo-seed.mjs` and captured by `analysis/construction-ui-shot.mjs` in the working workspace (outside the repo). The live save and player server were not touched.

### Known limitations / follow-ups

- Construction lines build **new** sites only; expanding/retooling existing sites still uses the legacy `expandToken`/`retoolToken` commands (money + ticks) and is not in the Construction drawer yet.
- Orders are queued in `state.modern.pendingOrders` and apply on the next tick; there is no separate "in flight turn" lock, so an order queued while a time skip is already being forecast could be overwritten by the committed forecast state (the normal flow is to order, then advance time). Pending orders are capped at 32.
- No completion event/marker is emitted for a finished project; the new site appears in `state.tokens`, the Sites section and the economy map markers. Cancel is permanent with no material/IC refund.
- The region picker uses the player-owned rows of the map catalog; if the catalog cannot load it falls back to typing a region id. Construction requires a region owned by the player at validation time (when MapFacts are available); build orders on occupied/foreign land are rejected.
- Office electricity is first-pass scenario data (10 MWh per office capacity per tick); a scenario can change or remove it. A power shortage now reduces office capacity, housing cap, office workers and GDP/tax; the construction UI and Ledger show the resulting bottlenecks.
- The existing 9 pre-existing empty-`catch` lint errors in `src/Game/Map/Nations.jsx` remain untouched; all changed/new files in this slice lint clean.
