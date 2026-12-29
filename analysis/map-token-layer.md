<!-- Open Megalomania — modified fork of Open Historia, 2026-12-30. Licensed AGPL-3.0-or-later; see LICENSE. -->

# Map-Bound Tokens v0 — Resource Nodes and Production Buildings

> **Open Megalomania fork document (modified 2026-12-30).** Part of a modified fork of Open Historia. The entire modified work is licensed under AGPL-3.0-or-later; see [LICENSE](../LICENSE).

**Date:** 2026-12-30 (Asia/Singapore)
**Branch:** `feat/map-resource-tokens`, stacked on `feat/openai-compatible-default` (`34cf0f71`) and M1 (`84e80705`)
**Scope:** The engine capacity to define and run **map-bound resource nodes and processing/production buildings** as tokens over tracked variables, before deriving indices and building strategy/UI on top.

## Why this slice

The blank-slate index review pointed at the same starting point: food, energy, water and the rest are not really a fixed list of 0–100 scores. They are readings over **places** — farmland, oil and gas fields, mines, processing plants, factories — and over the flows between them. This slice adds those places to the M1 ledger as a generic, data-defined token layer.

## Schema

`economyDefinition.tokens = { types, instances }`. Both are data; nothing in the engine names a farm, mine, factory or fuel.

### Token types (`tokens.types[]`, max 32)

| Field | Meaning |
|---|---|
| `id`, `label` | Stable type id and display name. |
| `role` | `source` for a resource node (extraction/harvest with an optional finite reserve); `transform` for a processing/production building (inputs → output). |
| `output`, `outputPerCapacity` | The resource produced, per unit of capacity per tick. |
| `inputs[]` | `{ resource, perCapacity }` — scarce inputs consumed from the owning polity's stock, like a sector recipe. |
| `laborPerCapacity` | Workers per unit of capacity; allocated from the owning polity's pool with sector and token units in one priority order. |
| `priority` | Lower runs first for labour and inputs (default `(index + 1) * 10`). |
| `variables[]` | Optional token-scoped **tracked variables** (stock and derived) in the M1 formula language. Formulas see the token's built-ins `capacity`, `reserve`, `output`, `tick`, `value`, and its own variables. Stock `update` runs after production; derived values recompute on init and after every tick. `capacity`, `reserve`, `output`, `tick` and `value` are reserved ids. |

### Token instances (`tokens.instances[]`, max 512)

| Field | Meaning |
|---|---|
| `id`, `type` | Stable instance id and token type. |
| `label` | Optional display name (defaults to the type label). |
| `region` | **MapFacts region id** the token sits on (validated against the map; checked again at tick/forecast). |
| `owner` | Optional polity name. Omitted or empty means the token **follows the MapFacts owner of its region**, so conquest moves it. An explicit owner stays with that polity when the land changes hands. |
| `capacity` | Starting capacity units (stock; can be 0). |
| `reserve` | Optional finite resource amount on a `source` node, drawn down by output actually made; absent means inexhaustible. Not allowed on `transform`. |
| `variables` | Optional initial overrides for the type's **stock** tracked variables (e.g. seed `harvested`). |
| `links` | Optional token ids (validated, no self-link), reserved for the logistics layer; not yet used by the tick. |

Constants: `LIMITS.tokenTypes = 32`, `LIMITS.tokens = 512`, `LIMITS.tokenVariables = 16`, `LIMITS.tokenLinks = 16`. `sectors` may now be empty when a definition is built only from token types; a definition with no tokens behaves exactly as M1.

## What a tick does

1. **Resolve ownership.** Each token's runtime owner is `instance.owner || MapFacts owner of its region`. Region-owned tokens move with land; explicit owners stay. A token on an unowned region (or whose region owner is not a defined polity) stays in state but produces nothing.
2. **Build production units.** Legacy sector aggregates (capacity from region endowments) and token instances are placed in **one per-polity priority queue**: lower `priority` first, then declaration order (sectors before tokens on a tie).
3. **Allocate labour and inputs** exactly as sectors do: scarce labour first by priority, then each recipe's inputs in declared order; lost capacity is recorded per unit as `lostToLabor` / `lostToInputs` with a bottleneck and a native engine event, carrying `sector` (the recipe/type id) and `token` (the instance id).
4. **Respect a finite reserve.** For a `source` token with a reserve, available output is capped at what remains; capacity that cannot be used is recorded as `lostToReserve`. Reserves are drawn down by output actually produced (including the abundant output multiplier).
5. **Produce.** Output joins the owning polity's stock and flow; inputs leave it; the token's own flows (`capacity`, `capacityUsed`, `output`, `inputs`, `laborUsed`, `lostToLabor`, `lostToInputs`, `lostToReserve`) are stored under `state.tokens[id].flows`.
6. **Update token tracked variables** after production: stock `update` formulas, then derived formulas; a failing runtime formula keeps its previous value and raises a `variable_error` bottleneck naming the token. Init computes derived values immediately from the declared starting values.
7. **Forecast / commit.** Token state lives in `world.economy.tokens` and participates in `forecastEconomy`, `commitEconomyForecast`, rollback/replay and `normalizeEconomyState`; round-trip is JSON-safe. A save with no token state initializes from the definition; M1 state and forecasts are unchanged.

## Read-only projection

`projectLedger` now exposes per-polity `tokens` (map sites): `id`, `label`, `typeId`, `typeLabel`, `role`, `region`, `owner`, `links`, `capacity`, `capacityUsed`, `utilisation`, `output`, `outputResource`, `outputLabel/Unit`, `inputs`, `laborUsed`, `lostToLabor`, `lostToInputs`, `lostToReserve`, `reserve`, and `variablesList` (with values). `definition.tokens` lists the types and `instanceCount`. A token with no explicit owner has no polity until the first tick resolves its region's owner, so the pending projection shows the count but not yet a per-polity placement.

The Ledger UI is not changed in this slice; sites are ready for the UI and for indices to consume.

## Real-map demo

[map-tokens-demo.json](map-tokens-demo.json) (generated by a workspace script on the built-in Modern Day seed, not committed) places six tokens on six real regions:

- Singapore: Farmland on `SGP.1_1` (Central) with a 30 t reserve, and a Processing Plant on `SGP.2_1` (East) consuming fuel to make grain.
- Malaysia: Farmland on `MYS.10_1` (Perlis) and an Oil and Gas Field on `MYS.11_1` (Pulau Pinang).
- Indonesia: an Oil and Gas Field on `AUS.1_1` (Ashmore and Cartier Islands, owned by Indonesia in the seed).
- Thailand: Farmland on `THA.10_1` (Chiang Mai).

After tick 1 (2016-01-31, constrained):

- Singapore Farmland produced 24 grain (reserve 30 → 6; `harvested=24`, `outputPerCapacityNow=12`); the Processing Plant produced 12 grain from 2 fuel (`processed=12`). Singapore's stocks: grain 32, fuel 0.
- Malaysia's Farmland produced 24 grain, its field 16 fuel; stock fuel 4.5.
- Indonesia's field produced 16 fuel; stock fuel 6.
- Thailand's Farmland produced 12 grain (`harvested=12`); stock grain 0.

After tick 2 (2016-03-01): Singapore's reserve-bound Farmland could make only 6 more grain (capacityUsed 0.5 of 2, lostToReserve 1.5, reserve 0; `harvested=30`, `outputPerCapacityNow=3`), and the Plant made 12 grain. The report records each site, its region and its tracked values.

## Verification

| Check | Result |
|---|---|
| Token tests (`src/engine/economy/tokens.test.js`, 9 tests) | Pass: extraction + processing + shared labour, finite reserve, ownership transfer/explicit owner/unowned, input and labour bottlenecks with token receipts, shadow/abundant modifiers, state round-trip + forecast/commit/replay, projection, strict validation, token formula variables. |
| Existing engine + MapFacts tests | Pass unchanged (48 tests across the engine and map suites, including the 9 token tests). |
| Full suite (`npm test`) | **8,963 tests, 8,959 pass, 0 fail, 2 skipped, 2 todo** (log in workspace `analysis/map-tokens-tests.log`). |
| ESLint on changed files | 0 errors. |
| Real-map demo | Ran two constrained ticks over six tokens on six Modern Day regions: see above and [map-tokens-demo.json](map-tokens-demo.json). |

No player-facing UI changed, so no update notice or screenshots are added for this slice.

## Deliberately not in v0 / next

- **No construction, demolition, retooling or capacity commands yet.** Tokens are placed in the definition and capacity is a starting stock; build queues, costs, time and command validation are the next layer. The command pipeline already has a validated seam (`commands.js`).
- **Links are stored and validated but not simulated.** Routes, logistics flows, sea lanes and node-to-node dependencies come with the network/logistics pass.
- **Token variables are tracked, not yet recipe inputs.** Capacity, reserve and recipe rates drive production; custom formulas are observability/derived state for now. Letting formula-driven capacity or condition scale output is a small next extension.
- **Map editor/UI placement and markers:** no authoring UI or map icons yet; tokens are definition data bound to region ids. This is the next visible step once the engine shape is agreed (scenario editor + map marker layer + Ledger sites section).
- **Indices:** food/energy autonomy and other material readings can now be derived from tokens/stocks; the blank-slate index review continues after the placement/UI and construction mechanics are agreed.
- One output resource per token type; multiple outputs/co-products are a later recipe extension.
