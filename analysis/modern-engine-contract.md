# Modern Industrial State + Economy Map Sites — build contract (2026-12-30)

Repo: `C:\Python\Open Megalomania\open-megalomania` (Windows, PowerShell, Node tests via `node --test`).
Branch: `feat/modern-industry` (root creates it; agents do **not** commit, switch branch, push or tag).
Design background: `analysis/rulesets/modern-economy-model.md`, `modern-equipment-table.md`, `modern-equipment.json` (all under `C:\Python\Open Megalomania\analysis\rulesets\`).
All new source files use the fork AGPL header:
`/*! Open Megalomania — <what> , 2026-12-30. AGPL-3.0-or-later; see LICENSE. */`
Pure engine files (`src/engine/**`) must not import React/DOM/network/storage/AI; engine boundary test `src/engine/economy/engineArchitecture.test.js` guards this.

## 1. Engine contract

### 1.1 Definition: optional `definition.modern`

`normalizeEconomyDefinition` must accept and normalize an optional `modern` block, and preserve it in the returned definition (when absent, omit `modern` so legacy definitions/tests are unchanged). For modern definitions it may be `null` when missing; `isNormalizedEconomyDefinition` should still accept both.

```
modern: {
  peoplePerOfficeCapacity: 50000,   // people housed / office jobs per 1 office capacity unit
  gdpPerPerson: 20000,              // default, ledger money unit per person-year (annual)
  gdpPerPersonByPolity: {},         // optional { [polity]: annual money per person }
  wageShare: 0.55,                  // annual cost-centre wage = wageShare * gdpPerPerson(polity)
  workersPerIC: 50,                 // factory workers per IC/day of capacity
  workDaysPerTick: 30,
  efficiencyStart: 0.5,
  efficiencyGainPerTick: 0.08,      // added per tick, capped at 1
  retoolTicks: 2,
  welfareCoveragePerToken: 250000,  // covered people per 1 welfare capacity unit
  baseGrowthRate: 0.0005,           // monthly
  welfareGrowthBonus: 0.001,        // monthly extra at 100% coverage
  initialStockpileByPolity: {},     // optional { [polity]: { [equipmentId]: number } }
  equipment: [
    { id, label, category, issue, icDays, manpower, inputs: { resourceId: number }, outputKind: "stockpile"|"resource", outputResource?: "parts" }
  ]
}
```
Validation: ids unique + `ID_PATTERN`; `icDays > 0`; inputs reference declared resources, finite ≥0; `outputResource` required iff `outputKind === "resource"` and must be a declared resource; numbers finite, non-negative (rates/ratios within sane 0..10 bounds; `peoplePerOfficeCapacity`, `workersPerIC`, `icDays` > 0); `gdpPerPersonByPolity`/`initialStockpileByPolity` keys must be declared polities, stockpile equipment ids must exist. All defaults above apply when omitted.

Token types: extend role to `"source" | "transform" | "office" | "welfare" | "factory"`. For `office`/`welfare`/`factory`, `output` and `outputPerCapacity` are optional/zero (normalize `output: ""`, `outputPerCapacity: 0`); `source`/`transform` still require a declared `output`. `inputs` are allowed on all roles (`office` inputs are ignored in v1). Preserve optional `markerKind` (string ≤48) on token types (editor/map icon hint); default `""`.

Resource ids in the modern preset: `metals` (t), `rare_materials` (t), `parts` (t), `fuel` (t), `electricity` (flow, `storable: false`, unit "MWh"). `parts` is a resource produced by the `parts` equipment entry; units/munitions/ammo are counted in the equipment stockpile.

### 1.2 State: `state.modern` (only when `definition.modern`)

```
state.modern = {
  lines: {
    [lineId]: {
      id, polity, product, icAllocated,
      progressICDays, efficiency,
      retoolTicksRemaining, pendingProduct,        // "" when not retooling
      status,                                      // "active" | "retooling" | "paused"
      last: { workICDays, inputs: {resourceId: number}, outputUnits, outputResource, workers, payroll }
    }
  },
  polities: {
    [name]: {
      officeWorkers, costCentreWorkers, unemployed,
      gdpMonthly, taxRevenue, payroll, interest, borrowing, financingGap, fundedRatio,
      welfare: { coverage, coveredPeople, housingCapacity, growthRate, populationBefore, populationAfter },
      factory: { capacityIC, allocatedIC, usedIC, workers },
      stockpile: { [equipmentId]: number }
    }
  }
}
```
- `createEconomyState` seeds `state.modern` with empty lines, zero metric rows, initial stockpiles from `initialStockpileByPolity`.
- `normalizeEconomyState` preserves `state.modern` (lines, stockpiles, metrics) and — crucial — preserves the saved `population` on `state.polities[name]` (clamped), so welfare growth survives reload/normalize; legacy states with no `modern` key are unchanged. History snapshots may include `population`.
- `state.polities[name].stocks/treasury/debt/policies` and `state.tokens` remain the same fields the rest of the engine uses.
- `state.polities[name].flows.fiscal` is filled as: `taxBase` = monthly GDP, `taxRate`, `revenue`, `interestRate`, `interestDue`, `interestPaid`, `plannedSpending` = full-staff payroll, `actualSpending` = payroll actually paid, `borrowing`, `financingGap`, `sandboxSubsidy: 0`, `debtBefore`, `debtAfter`, `treasuryBefore`, `treasuryAfter`. `flows.output/consumed` should reflect resources produced/consumed by tokens/lines; `flows.labor.available` = workforce, `flows.labor.used` = cost-centre workers; demand/unmet/trade stay zero.
- `state.tokens[id].flows` is filled for every owned token (capacity, capacityUsed, output, inputs, laborUsed, lostToLabor, lostToInputs, lostToReserve) so the Ledger Sites section keeps working.

### 1.3 Commands

Keep existing `setPolicy`, `buildToken`, `expandToken`, `retoolToken`. Add:
- `setLine { polity, id?, product, ic }`: `product` must be an equipment id; `ic` finite ≥ 0; existing `id` must belong to `polity`; omit `id` to create (deterministic id `line-<product>-<n>`). New line: `product` active immediately, `efficiency = efficiencyStart`, `progressICDays = 0`, `retoolTicksRemaining = 0`, `pendingProduct = ""`. Existing line with a different product: `pendingProduct = product`, `retoolTicksRemaining = modern.retoolTicks`, `progressICDays = 0`, `efficiency = efficiencyStart`; same product only updates `ic`. No treasury cost. Reject unknown polity/product/id, wrong owner, negative/NaN `ic`.
- `cancelLine { polity, id }`: remove; reject unknown/wrong owner.
Rejections produce the existing receipt shape + `command_rejected` bottleneck/event. Accepted receipts carry type/polity/id/product/ic. Existing build/expand/retool costs still work (modern preset token types carry interim money buildCost/buildTicks; construction lines are a later slice).

### 1.4 Tick (`tickEconomy` branches to modern when `definition.modern`)

Keep the legacy path byte-for-byte for definitions without `modern`. Modern tick is pure/deterministic, same `{ state, report, events }` return shape and the same event shape (existing `eventTitle` codes plus: `factory_capacity` → "Ledger factory limit", `payroll_shortage` → "Ledger payroll shortfall", `equipment_shortage` → "Ledger equipment limit", `welfare_shortfall` → "Ledger welfare shortfall"). New bottlenecks use `{ code, message, polity, amount?, resource?, token?, line? }`; `normalizeBottlenecks` must preserve optional `line`.

Per polity each tick:
1. **Commands** applied first (including modern commands and token construction commands).
2. **Workforce** = `population * definition.labor.participation` (modern preset uses 1). Assign full-staff plan in order:
   - Tokens owned by the polity (owner follows region when `explicitOwner` false) with role `source`/`transform`/`welfare`, descending `type.priority` (stable by token id): capacity = token capacity (skip build/retool construction; an expanding site keeps old capacity); reserve caps source capacity; workers = capacity × `laborPerCapacity` (welfare staff too), drawn from remaining workforce by priority (shortage → lower-priority capacity is labour-limited). Do **not** consume stocks in the plan pass; only reserve labour.
   - Factories: total factory capacity = sum of active `factory` token capacities (IC/day). Sum line allocations; if they exceed capacity, scale all lines proportionally (bottleneck `factory_capacity`). Factory workers = planned allocated IC × `workersPerIC`, drawn from remaining workforce (scale if short). Lines get `plannedIC = line.icAllocated × scale`.
   - Offices: office capacity = sum of `office` token capacities; housing = office capacity × `peoplePerOfficeCapacity`; office workers = min(remaining workforce, housing); residual = unemployed. GDP monthly = office workers × `gdpPerPersonFor(polity)` / 12; revenue = GDP × `state.polities[name].policies.taxRate`.
   - Cost-centre workers = token workers (mines/power/welfare) + factory workers. Monthly wage per worker = `wageShare * gdpPerPersonFor(polity) / 12`. `payrollFull = costCentreWorkers × wage`. `interestDue = debt × fiscal.monthlyInterestRate`. `available = treasury + revenue`; `headroom = max(0, maxDebtPerCapita * population - debt)`; `fundedRatio = 1` when `available >= payrollFull + interestDue`, else `clamp((available + min(headroom, max(0, payrollFull + interestDue - available)) - interestDue) / payrollFull, 0, 1)` (if payrollFull = 0 use 1). `payrollFull` is used for the funding estimate only; actual execution may use fewer workers/less work; reconcile fiscal from actual amounts after execution.
3. **Execute tokens** in the same priority order with `fundedRatio`:
   - Effective capacity = planned capacity × `fundedRatio`; source reserve cap; inputs need = `input.perCapacity × capacity`; available stock limits capacity (scale by the smallest stock/need ratio across inputs); consume inputs; produce `output = capacityUsed × outputPerCapacity` (mode multipliers apply as in legacy: `profile.outputMultiplier`, `profile.inputRequirementMultiplier`, `profile.laborRequirementMultiplier`, `profile.shortageImmunity`/`treasurySubsidy` for abundant); add output to stock; source reserve decreases by output; `workersUsed = capacityUsed × laborPerCapacity`; fill token flows and bottlenecks (`input_shortage`, `labor_shortage`) exactly in the legacy style with `{sector: type.id, token: tokenId}`.
   - Welfare tokens: capacityUsed is the staffed/powered welfare capacity (inputs electricity + staff); coveredPeople = capacityUsed × `welfareCoveragePerToken`.
   - Office tokens: capacityUsed = capacity (no inputs in v1); flows.laborUsed = assigned office workers share (optional); no stock output.
   - Factory tokens: capacityUsed = factory capacity actually powered/staffed (plannedIC total × fundedRatio, limited by factory token `inputs` per capacity — e.g. electricity); flows.output = 0; laborUsed = workers used.
   - Electricity is non-storable: after all consumers, clear leftovers to 0 and record discarded (like legacy step 6).
4. **Execute lines** for the polity (after tokens/factories; factory capacity available = actual factory capacity from step 3):
   - For each line in stable id order: if `retoolTicksRemaining > 0`: no work, decrement; when it reaches 0 set `product = pendingProduct`, `pendingProduct = ""`, `efficiency = efficiencyStart`, `progressICDays = 0`. Else: effective allocated IC/day = line share of actual factory capacity; `potentialICDays = effectiveIC × efficiency × workDaysPerTick`. Equipment inputs needed per IC-day of work = `equipment.inputs / equipment.icDays`; limit workICDays by available stock for every input (all-or-nothing scaling by min ratio); consume inputs; `progressICDays += workICDays`; `units = floor(progressICDays / equipment.icDays)` (cap multiple units if huge); if units > 0: reduce progress by units × icDays; if `outputKind === "resource"` add units to `stocks[outputResource]`, else `modern.polities[name].stockpile[equipment.id] += units`; record `last.{workICDays, inputs, outputUnits, outputResource, workers, payroll}`; raise `equipment_shortage` bottleneck when inputs limited work; after work, `efficiency = min(1, efficiency + efficiencyGainPerTick)`; `status = "active"` (or `"paused"` when workICDays = 0 for lack of inputs/funds/retool).
   - Factory workers payroll: actual workers = actual factory capacity × `workersPerIC`; actual payroll = workers × monthly wage. (Retooling lines do not stop factory workers from being paid; the factory pool is staffed.) Simpler and acceptable: all factory workers are paid while the factory capacity is staffed.
5. **Welfare & population:** `populationBefore = population`; `coveredPeople = sum welfare capacityUsed × welfareCoveragePerToken`; `coverage = min(1, coveredPeople / population)`; `growthRate = baseGrowthRate + welfareGrowthBonus × coverage`; `housingCapacity = office capacity × peoplePerOfficeCapacity`; if population < housingCapacity: `populationAfter = min(housingCapacity, population × (1 + growthRate))`, else `populationAfter = population`; round qty; set `state.polities[name].population`.
6. **Fiscal reconciliation:** `interestPaid = min(interestDue, available + borrowing)`; `payrollPaid = actualPayroll + actual welfare/token payroll` (= total cost-centre workers actually used × wage); `borrowing = clamp(max(0, interestDue + payrollPaid - available), 0, headroom)`; `financingGap = max(0, interestDue + payrollPaid - available - borrowing)`; `treasuryAfter = max(0, available + borrowing - interestPaid - payrollPaid)`; `debtAfter = debtBefore + borrowing`; fill `flows.fiscal` (taxBase = gdpMonthly, plannedSpending = payrollFull, actualSpending = payrollPaid...). When `fundedRatio < 1`, add `payroll_shortage` bottleneck. If cost-centre payroll is zero, still handle interest/financing gap.
   - Note: payroll is the only cash cost of production (no per-IC-day cash charge); physical inputs are resources.
7. Update token construction (existing end-of-tick advancement for all tokens), update token variables (`computeTokenVariables`), update variables (`computePolityVariables`) like legacy, then build events/history/report (`report.modern = state.modern`, `report.tokens` as legacy). `state.lastTick`, `state.ticks`, `state.lastTickDate` set as legacy. History snapshot keeps stocks/treasury/debt/variables (+ population).
8. Forecast/commit: `forecastEconomy`, `commitEconomyForecast`, `advanceEconomy` must round-trip modern state; idempotent re-commit and stale-base rejection unchanged. A test must prove a modern forecast commits identically and replays.

### 1.5 Projection (`summary.js`) — owner: summary agent

In `projectLedger`, for a definition with `modern`, attach to each polity row:
```
modern: {
  officeWorkers, costCentreWorkers, unemployed, gdpMonthly, taxRevenue, payroll, interest,
  borrowing, financingGap, fundedRatio,
  welfare: { coverage, coveredPeople, housingCapacity, growthRate, populationBefore, populationAfter },
  factory: { capacityIC, allocatedIC, usedIC, workers },
  lines: [ { id, polity, product, productLabel, category, issue, icDays, icAllocated, progressICDays,
             queuedUnits, efficiency, retoolTicksRemaining, pendingProduct, pendingProductLabel,
             status, last: { workICDays, inputs: [{resourceId,label,unit,amount}], outputUnits,
             outputResource, outputLabel, workers, payroll } } ],
  stockpile: [ { equipmentId, label, category, issue, count } ]
}
```
For non-modern definitions omit `modern` (or `null`); existing rows/shape otherwise unchanged. `definition.modern` (if present) may be summarized at `projection.definition.modern` (equipment count, rates) for UI. `buildLedgerBrief` adds a bounded modern block for the focus polity when present: GDP/tax/payroll, workforce, lines progress/efficiency, top stockpile items. Keep existing brief behavior for legacy definitions unchanged; add tests.

### 1.6 Equipment data + preset builder — owner: preset agent

- `src/engine/economy/modernEquipment.js`: `export const MODERN_EQUIPMENT = [...]` built from `C:\Python\Open Megalomania\analysis\rulesets\modern-equipment.json` (97 items; exclude group `economic`; add the `parts` recipe entry `{id:"parts", label:"Parts", category:"part", issue:"1 t", icDays:0.5, manpower:0, inputs:{metals:2, rare_materials:0.2}, outputKind:"resource", outputResource:"parts"}`). Map inputs `{metals, rare_materials, parts}`; outputKind `"stockpile"` for everything except parts. Keep labels/categories/issue/icDays/manpower/note. No runtime file reads from the workspace; embed the data.
- `src/engine/economy/modernPreset.js`: `buildModernEconomyDefinition(mapFacts, options)` where options (all optional except mapFacts): `id`, `label`, `polities: [{ polity, population, gdpPerPerson?, treasury?, debt?, taxRate?, stocks?, equipmentStock? }]`, `sites: [{ id?, type, region, capacity, reserve?, owner?, label? }]`, `unit` (default `{label:"Dollars", symbol:"$"}`), `modern` overrides, `equipment` override. Returns a normalized definition with:
  - resources metals/rare_materials/parts/fuel (t, storable) + electricity (MWh, storable false);
  - sectors: []; regions: {}; demand: {perCapita:{}}; labor: {participation: 1}; trade: {maxExportShare:0, prices:{}} (check normalizer defaults); fiscal with `taxRate`, `monthlyInterestRate` (e.g. 0.004), `maxDebtPerCapita` (e.g. 10000), other fields per normalizer defaults;
  - token types: `office` (role office, markerKind "office district"), `welfare` (role welfare, markerKind "welfare site", laborPerCapacity 500 staff, inputs electricity 30/capacity, priority 70), `factory` (role factory, markerKind "factory", priority 40, inputs electricity 25/capacity), `power` (role transform, output electricity, outputPerCapacity 1000, inputs fuel 20/capacity, laborPerCapacity 150, priority 100, markerKind "power plant"), `metal_mine` (source→metals, outputPerCapacity 5000, laborPerCapacity 200, inputs electricity 50, priority 80, markerKind "mine"), `rare_mine` (source→rare_materials, outputPerCapacity 500, laborPerCapacity 200, inputs electricity 60, priority 78, markerKind "mine"), `oilfield` (source→fuel, outputPerCapacity 5000, laborPerCapacity 150, inputs electricity 30, priority 82, markerKind "oil field"). Include interim buildCost/buildTicks on types (office 1e9/12, welfare 1e9/12, factory 1e7/6, power 5e8/6, metal_mine 3e8/6, rare_mine 4e8/6, oilfield 3e8/6) — note as interim in comments (construction lines later). Site instances from `options.sites` (owner omitted → follows land, explicit owner stays).
  - modern block: defaults from 1.1, `equipment: MODERN_EQUIPMENT`, per-polity gdpPerPerson overrides in `gdpPerPersonByPolity`, initial stockpiles.
  - Polities: each with population, treasury (default 10e9), debt 0, stocks (default metals 200000, rare_materials 20000, parts 30000, fuel 50000; overridable), policies taxRate (default 0.28; state policies come from definition.fiscal.taxRate), variables {}.
  - Unit dollars; tests pass small numbers.
- `src/engine/economy/modern.test.js` (or several test files) with a synthetic MapFacts fixture (use `src/engine/map/syntheticMap.js` buildMapFacts + syntheticRegionsFeatureCollection or build minimal mapFacts) proving the tick math above (destroyer example: 10 IC/day factory, efficiency ramp, ~12–13 ticks; parts chain; power→mine→parts; factory product switch retool; payroll/GDP/tax; welfare coverage/growth/housing cap; treasury gap/borrowing; forecast/commit; commands). Also legacy suite still passes.

## 2. Editor + map icon contract

### 2.1 Document carry-through (owner: editor agent)

Add optional `economyDefinition` (object|null) to the Workshop document:
- `useMapDocument.js`: `createDocument` includes `economyDefinition: null`; `openStoredDocument` copies `economyDefinition: doc.economyDefinition ?? null`.
- `MapEditor.jsx` `buildDocumentFields()` includes `economyDefinition: d.economyDefinition ?? null`; scenario hydration (`initialMap`) sets `base.economyDefinition = initialMap.economyDefinition ?? null`.
- `server/mapEditorFields.js` `DOCUMENT_FIELDS`: `economyDefinition: (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : null)`.
- `exportPreset.js` `buildGameSeed`: compute `economyDefinition` from `doc.economyDefinition` + feature bindings (helper below) and include `economyDefinition` in `world`; markers built with `regionId`/`economySite` (below).

### 2.2 Bindings (`src/Editor/economySites.js`, new pure module)

Feature binding shape: `feature.economySite = { type, capacity, reserve?, label?, tokenId? }` (`tokenId` optional stable id, default `site-${feature.id}`). Helpers (all pure, unit-tested):
- `tokenTypesForEditor(definition)` → `{ types, error }`: if no definition → `{types: [], error: ""}`; else try `normalizeEconomyDefinition(definition)` (import from `src/engine/economy/definitions.js`; pure) and return its token types; on error return `{types: [], error}`. (Engine normalizer after engine agent's change accepts modern roles; until then editor tests can use `source`/`transform` types.)
- `economySiteTokenId(feature)` → `site-${feature.id}` sanitized to ID_PATTERN (letters/digits/_-), ≤48.
- `normalizeEconomySiteInput(raw, { type })` → sanitized binding or null.
- `buildTokenInstancesFromFeatures(features, definition)`: returns cloned definition with `tokens.instances` merged: start with instances whose id does **not** start with `site-feat` and do not match any feature-managed id; for each feature with valid `economySite` and non-empty `regionId` and known type, add `{ id: economySite.tokenId || site-${feature.id}, type, label: feature.name, region: feature.regionId, capacity, ...(reserve if source), owner: feature.economySite.ownerExplicit ? feature.owner : (type.role === "source" ? undefined : (feature.owner || undefined)) }` — owner semantics: source/resource nodes follow the land (owner omitted); buildings (transform/office/welfare/factory) stay with the holder if the feature has an owner (explicit owner), otherwise follow the land. Keep hand-authored instances not named `site-feat...`. Remove feature-managed instances when their feature is deleted/unbound. Use `normalizeEconomyDefinition`? No, just merge raw JSON; export should stay normalizable. Validate region non-empty; skip invalid sites (and report in tests).
- `markerKindForTokenType(type)`: type.markerKind if set, else role/type mapping: office→"office district", welfare→"welfare site", factory→"factory", source output metals/rare_materials→"mine", source output fuel→"oil field", transform output electricity→"power plant", else "landmark".
- `applyEconomySitesToDefinition(definition, features)` returning merged definition or null.
- `exportPreset` uses it; `buildMarkersForGame` includes `regionId: feature.regionId || undefined` and `economySite: feature.economySite ? {...} : undefined`; `markerToFeature` restores `regionId` (from marker.regionId or regionId in rest) and `economySite` (explicit).

### 2.3 Editor UI (owner: editor agent)

- `MarkerPopup.jsx`: new "Economy site" section. Props gain `tokenTypes = []`, `hasEconomyDefinition = false`, `regionLabel = ""`. If no definition: note that this scenario has no economy definition (attach one in Economy). Else select: "No economy site" + type labels; when selected: capacity number input (min 0.1, step 0.5/1), reserve input when role === "source" (min 0, step 10), region readout (error hint if `!feature.regionId`), owner-semantics note (resource nodes follow the land; buildings stay with the holder). Selecting a type sets `economySite = { type, capacity: 1, reserve: source ? 100 : undefined }`; if the current feature kind is "landmark", set `kind = markerKindForTokenType(type)` so the map icon matches; changing type keeps capacity/reserve. Removing sets `economySite: undefined`. Changing region? Offer a region select if feasible: `regions` prop (array of `{id, name}` from MapEditor via `api.serializeRegions()`? MapEditor currently doesn't keep regions in state; can pass from `api` at popup time or skip; if no region, user can re-place feature by clicking map). Prefer simple: show current regionId and a hint if missing; allow typing/choosing region id via `<input list>` with region options if a `regions` prop is supplied. If wiring region list is heavy, keep regionId read-only and require the feature to be placed on a region; tests cover binding with regionId.
- `EconomyPanel.jsx` (new): a panel in the Workshop (like Features/Layers) that attaches/replaces/removes the scenario's economy definition. UI: status; textarea for JSON; "Attach economy" button → parse JSON, validate via `normalizeEconomyDefinition` (or `tokenTypesForEditor`), set `doc.economyDefinition` to parsed/normalized object; error message on invalid; "Remove" button; token type list (label, role, output/inputs) and site count; hint that token types are scenario-specific. Add an "Economy" sidebar/button to open it (inspect how `openPanel` works in MapEditor/EditorSidebar; add button near Features/Layers; add `openPanel === "economy"` render).
- `mapFeatures.js` `MAP_FEATURE_KINDS`: add `{ id: "office district", label: "Office district" }`, `{ id: "welfare site", label: "Welfare site" }`, `{ id: "factory", label: "Factory" }`, `{ id: "shipyard", label: "Shipyard" }`, `{ id: "warehouse", label: "Warehouse" }` (order near related kinds; tests that assume list contents may need updating — check `workshopAuthoring.test.js`, `mapFeatureKinds.test.js`, `featureImport.test.js`).
- New i18n strings: report the exact list of new UI strings to the root (do not edit `public/lang/catalog-en.json` — the ledger agent owns it; root will merge editor strings). Avoid generic standalone words that appear in `InstitutionsWorkspace.jsx`/`InstitutionAuthoringPanel.jsx` (catalog collision rule); prefer self-contained labels.
- Tests: `src/Editor/economySites.test.js` (new), update `exportPreset.test.js`/`workshopAuthoring.test.js` as needed; test doc round-trip (createDocument/openStoredDocument via pure helpers or store), buildGameSeed carries economyDefinition + generated tokens + markers preserve regionId/economySite; marker popup helper behavior.

### 2.4 Map icons (owner: map-icons agent)

- `src/Editor/mapFeatures.js` new kinds (above) need glyph mapping in `src/Game/Map/vnext/presentationPolicy.js`: add to settlement pattern `office|district` (so "office district" → ●), industryScience `shipyard` (factory/plant already ✦), infrastructure `warehouse|depot` (■), diplomatic `welfare|hospital|clinic|school` (◇). Check existing mapPresentationPolicy tests.
- `useWorldState.js`: expose `economy` and `economyDefinition` from the world snapshot (add to the projected slice & equality so updates propagate). Keep existing consumers unchanged.
- New pure helper `src/Game/Map/economySites.js`: `buildEconomySiteMarkers({ economy, definition, regionCentroids, existingMarkers })` → pseudo-markers for `economy.tokens` that are not already represented by a world marker (`marker.id === token.id` or `marker.economySite?.tokenId === token.id` or `marker.economySite?.tokenId === tokenId`) . For each token: id `economy-${token.id}`; name = token.label || type.label; kind = type.markerKind || default by role/output (office→"office district", welfare→"welfare site", factory→"factory", source fuel→"oil field", source→"mine", transform electricity→"power plant"); ownerCode = token.owner || region.country || ""; lng/lat from `regionCentroids[token.region]`; status = token.construction ? "under_construction" : "active"; note; economySite: { tokenId: token.id, type: token.type }; synthetic flag. Skip tokens with no centroid. `regionCentroids` from the region catalog (`loadScenarioRegionCatalog` in `src/runtime/assets.js` gives rows with `id`, `lng`, `lat`, `country`; confirm shape) or from `MapFacts` if available.
- `MarkersLayer.jsx`: fetch region centroids once via `loadScenarioRegionCatalog()` (handle failure silently), read `economy`, `economyDefinition` from `useWorldState`, merge `buildEconomySiteMarkers` output with `markers` before `buildMarkerFeatureCollection`. Do not duplicate editor-authored markers. Maybe don't show pseudo-markers when `economyDefinition` absent. Add tests for the pure helper (`src/Game/Map/economySites.test.js`).
- Optional: `src/Game/Selection/Features.jsx` popup shows economy-site binding (type label, capacity, reserve) for markers with `economySite`; keep simple if straightforward.
- No new MapLibre layer needed if merging into MarkersLayer; keep flat icons/glyphs.

## 3. Ledger UI + notice (owner: ledger agent)

- `ledger.jsx`: when `focusedRow.modern` exists, add sections (flat, no gradients/purple, read-only, `data-no-translate` on dynamic labels/ids):
  - **Workforce & payroll**: GDP (monthly), tax revenue, payroll, interest, borrowing/financing gap (if any), office workers, cost-centre workers, unemployed, funded ratio when < 1 (or always as %), factory capacity/allocated/used IC/day and workers.
  - **Welfare**: coverage %, covered people / population, housing capacity, growth rate, population before → after.
  - **Production lines**: list each line: product label, status pill (Active / Retooling / Paused), IC/day allocated, progress % (or units done / IC-days progress), efficiency %, workers/payroll last tick, outputs last tick (units or resource qty), inputs used last tick, retool ticks / pending product, bottleneck note when relevant. Show "No production lines" hint when none.
  - **Equipment stock**: list non-zero stockpile items with counts and issue units (compact).
  - Keep existing Sections readable; place modern sections sensibly (e.g., after Treasury / before Stocks, or after Sites). Update `ledgerUiArchitecture.test.js` if it hard-codes text/imports; add modern tests (ledgerOverview or new `ledgerModern.test.js`) using a modern state projection. `bottleneckLabel` add labels for new codes (`factory_capacity`, `payroll_shortage`, `equipment_shortage`, `welfare_shortfall`).
- Notice: add new top entry `2026-12-modern-industry` (minor, date 2026-12-30, channel beta, `banners` with 4–6 player-facing lines: scenario economies can run factories/lines, payroll/workforce and welfare; workshop authors can attach a scenario economy and bind map places as economy sites; site icons appear on the map; Ledger shows lines/workforce/stockpiles). Do NOT touch `notesPast.js`. Update `public/lang/catalog-en.json` with all new strings from ledger + notice **and** the editor agent's strings (root/ledger agent coordinates; root will provide editor strings after editor agent finishes — ledger agent can add its own now and leave a note; root will append editor strings). Avoid catalog collisions with institution authoring files (`InstitutionsWorkspace.jsx`, `InstitutionAuthoringPanel.jsx`).
- Run `node --test src/Game/GameUI/ledgerUiArchitecture.test.js src/Game/GameUI/ledgerOverview.test.js src/Game/GameUI/updates/updateNotices.test.js src/runtime/i18nCatalog.test.js src/noGradients.test.js src/runtime/institutionLocalizationCoverage.test.js` (catalog will fail until editor strings are merged; report status). Do not edit `src/Editor/**`, `src/Game/Map/**`, or engine files.

## 4. Verification / reporting

- Run targeted tests for your files (`node --test ...`); report exact pass/fail counts and any known gaps. Do not run `npm run build` (root builds once after integration) and do not start dev servers on :3000.
- Do not commit, push, tag, switch branch, or edit files outside your scope.
- Report: files changed, exact exports/interfaces implemented, tests run + results, known limitations, and any contract deviations.
