<!-- Open Megalomania — modified fork of Open Historia, 2026-12-30. Licensed AGPL-3.0-or-later; see LICENSE. -->

# Modern Industrial Economy Engine + Economy Map Sites

> **Open Megalomania fork document (modified 2026-12-30).** Part of a modified fork of Open Historia. The entire modified work is licensed under AGPL-3.0-or-later; see [LICENSE](../LICENSE).

**Date:** 2026-12-30 (Asia/Singapore)
**Branch:** `feat/modern-industry` (stacked on `feat/map-resource-tokens` / tag `v2.5.6-open-megalomania.2`)
**Scope:** Build both sides of the modern-economy design as one vertical slice — the production/payroll/welfare engine that runs on a scenario's own economy definition, and the Workshop/map work that binds map places to economy sites and draws their icons. The ruleset design notes are in [modern-economy-model.md](modern-economy-model.md) and [modern-equipment-table.md](modern-equipment-table.md); the build contract is [modern-engine-contract.md](modern-engine-contract.md).

## Verdict

**Green.** The modern industrial state exists as optional scenario data in the same pure economy engine, with its own tick; the Workshop can attach a scenario economy definition, bind map features to its token types and export them as token instances; and the game map draws authored sites and runtime economy tokens with matching icons. The Ledger shows the new workforce/payroll, welfare, production-line and equipment-stock sections, and the update notice has shipped.

- **Full suite:** 9,052 tests, 9,048 pass, 0 fail, 2 skipped, 2 todo (log in the working workspace; not committed).
- **Client build:** passes (`npm run build`, exit 0).
- **ESLint:** 0 errors on every changed/new file except 9 pre-existing empty-`catch` errors in `src/Game/Map/Nations.jsx` (lines 1386–2924, untouched; the new `featureAt` additions at line 1098 are clean).
- **Real-UI evidence:** isolated Modern Day demo, zero console errors, zero horizontal overflow on desktop and 390px phone; see [modern-industry-ui/](modern-industry-ui/).

## What the engine does

`definition.modern` is optional; when absent the legacy ledger path is unchanged byte-for-byte. The modern block carries `peoplePerOfficeCapacity` (50,000), `gdpPerPerson` with optional per-polity overrides, `wageShare`, `workersPerIC`, `workDaysPerTick`, `efficiencyStart`, `efficiencyGainPerTick`, `retoolTicks`, `welfareCoveragePerToken`, `baseGrowthRate`, `welfareGrowthBonus`, `initialStockpileByPolity` and the equipment catalog. New token roles `office`, `welfare` and `factory` join `source` and `transform`; token types also carry a `markerKind` hint for map icons.

The modern tick (`tickEconomy` branches to `modernTick.js`) runs, per polity:

1. **Commands first** — existing `setPolicy` / `buildToken` / `expandToken` / `retoolToken`, plus `setLine` (create a production line or change its product/IC; a product change retools) and `cancelLine`. Rejections carry the existing receipts and `command_rejected` events.
2. **Workforce plan** — power and mines/welfare are staffed by priority (`source`/`transform`/`welfare` token `laborPerCapacity`); factory workers = allocated IC/day × `workersPerIC`; residual workers fill office jobs up to office capacity × 50,000. Factory allocations above the factory pool are scaled with a `factory_capacity` bottleneck.
3. **Money plan** — GDP (monthly) = office workers × `gdpPerPerson` / 12; tax revenue = GDP × policy tax rate; cost-centre wage = `wageShare` × `gdpPerPerson` / 12 per worker; payroll and interest are funded from treasury + revenue + borrowing up to `maxDebtPerCapita` × population. A shortfall produces `fundedRatio < 1`, a `payroll_shortage`/`financing_gap` record and partial funding of sites/lines.
4. **Site production** — power burns fuel into electricity (flow resource), metal/rare mines and the oil/gas field draw electricity and produce feedstock, welfare sites consume electricity and staff and cover `welfareCoveragePerToken` each; raw material limits, labour limits and reserves scale capacity and record bottlenecks on the token and in the Ledger Sites section.
5. **Production lines** — each line has an equipment product, allocated IC/day, accumulated IC-days, efficiency and retool state. Work this tick = effective IC/day × efficiency × 30 days, limited by every recipe input in proportion. Inputs are consumed, progress rolls over into serial units, and units go to the equipment stockpile (or a resource stockpile for `parts`). New lines/products start at `efficiencyStart` (50%) and rise automatically by `efficiencyGainPerTick` (8 points) to 100%; a product switch pauses work for `retoolTicks` (2) and resets efficiency. No AI attention is needed per line.
6. **Welfare & population** — coverage = min(1, covered people / population); monthly growth = base 0.05% + up to +0.10% at full coverage; growth stops at the housing cap (office capacity × 50,000).
7. **Fiscal reconciliation, construction advancement, token/polity variables, events, history and report** — the existing `{ state, report, events }` contract is preserved, forecast/commit replays identically, and `report.modern` carries the modern state copy.

### Equipment and preset data

- [modernEquipment.js](../src/engine/economy/modernEquipment.js): 90 entries derived from the workbook design table — 89 equipment/unit/munition/facility rows plus the `parts` recipe (1 t parts = 0.5 IC-day + 2 t metals + 0.2 t rare materials). Every item has an IC-day cost (workbook $M ≈ IC-days), inputs in tonnes and manpower.
- [modernPreset.js](../src/engine/economy/modernPreset.js): `buildModernEconomyDefinition(mapFacts, options)` builds a complete modern definition for any mapFacts: resources metals, rare_materials, parts, fuel, electricity; token types `office`, `welfare`, `factory`, `power`, `metal_mine`, `rare_mine`, `oilfield` with first-pass rates/priorities and interim token build costs; sites → token instances; per-polity population, treasury, stocks, equipment stock and `gdpPerPerson`.

### Projection and brief

`projectLedger` attaches `modern` to each polity row: workforce/payroll/fiscal metrics, welfare, factory pool, production lines (joined with equipment labels/categories/issues/IC-days and last-tick inputs/outputs/payroll) and non-zero equipment stock. `buildLedgerBrief` appends bounded modern lines for the focus polity; legacy definitions/briefs are unchanged.

## Workshop authoring and map icons

- **Scenario data** — the Workshop document now carries `economyDefinition` through create/open/save, the scenario editor and `buildGameSeed` → `world.economyDefinition`; the library's `openMapEditorFor` / `applyMapToScenario` carry it into and out of the scenario.
- **Economy panel** (`src/Editor/EconomyPanel.jsx`) — attach, replace or remove the scenario's own economy definition (JSON pasted, validated by the engine's normalizer before it is kept). It lists the definition's token types, roles, outputs and inputs, and counts bound sites. The panel reads the scenario's definition, never a hard-coded list.
- **MarkerPopup "Economy site"** — pick one of the scenario's token types, capacity, reserve for resource sources, and a region; selecting a type sets the map feature's kind to the type's `markerKind` when it is still `landmark`. Resource nodes leave the owner unset so they follow the land; buildings keep the holder as an explicit owner. A feature without a region shows a clear "place it on a region" warning.
- **Export** — `buildMarkersForGame` keeps `regionId` and `economySite` (and materialises the default `site-<feature id>` token id); `markerToFeature` restores both on reopen; `buildTokenInstancesFromFeatures` merges feature-bound sites into the definition's `tokens.instances` (feature-managed `site-feat…` ids are rebuilt, so deletion/unbinding removes the token). `src/runtime/gameState.js` preserves both fields in `normalizeMarkerEntry`.
- **Map icons** — new kinds `office district` (●), `welfare site` (◇), `factory`/`shipyard` (✦), `warehouse` (■) join the existing `mine` (◆), `oil field` (◆), `power plant` (✦), `port` (■) and `airfield` (▲) glyph families in `presentationPolicy.js`. `MarkersLayer` merges authored markers with synthetic markers built from `world.economy.tokens` (located at region centroids via `loadScenarioRegionCatalog`), deduplicating token ids already represented by an authored marker. Both are clickable; the feature card shows the site's type/capacity/reserve (live from the ledger when available).

## Ledger and update notice

`ledger.jsx` adds, only when the focused polity has `modern`: **Workforce & payroll** (GDP monthly, tax revenue, payroll, interest, borrowing/financing gap when present, funded ratio when under 100%, office/cost-centre/unemployed workers, factory IC and workers), **Welfare** (coverage, covered people, housing, growth, population before → after), **Production lines** (status Active/Retooling/Paused, allocated IC, progress, efficiency, workers/payroll, output/inputs last tick, retool ticks/pending product, line-scoped bottleneck notes) and **Equipment stock** (non-zero counts with issue units). Bottleneck labels cover `factory_capacity`, `payroll_shortage`, `equipment_shortage` and `welfare_shortfall`; the legacy empty "Production" sector section is hidden for modern economies.

New minor notice **`2026-12-modern-industry`** — "Factories, payroll and welfare" — five player-facing lines in `src/Game/GameUI/updates/notes.js`. `public/lang/catalog-en.json` grew from 15,379 to **15,446** entries (+40 ledger/notice, +27 editor strings), sorted and collision-checked against the institution authoring screens.

## Isolated demo and evidence

Demo save built from a copy of the live data with no AI secrets (`analysis/modern-demo-data`, outside the repo), on the stock Modern Day map (`mf1-08hmcyc0eurjvy`), with three constrained ticks ending 2016-03-31:

- **Australia**: 27.8M people, $75.5k GDP/person, 570 office capacity (28.5M housing), 112 welfare capacity (28M covered), 8 power, 5 metal-mine capacity, 1 rare mine, 3 oil/gas, 22 IC/day in three factories; lines: destroyer 10 IC/day, parts 5, Cruise Gen 2 3, 155 mm shells 4.
- **New Zealand**: 5.36M people, $58.2k GDP/person, 112 office capacity (5.6M housing), 22 welfare capacity, 3 power, 1 metal mine, 1 rare mine, 1 gas field, 6 IC/day; lines: frigate 4, parts 2.
- 36 economy sites, 36 authored markers, 90 equipment entries. No bottlenecks after the three ticks.

After tick 3 (Australia): GDP **$175.06B/month**, tax **$49.02B**, payroll **$207.45M**, office workers 27,824,538.62, cost-centre workers **59,950**, unemployed 0, factory 22/22/22 IC/day and 1,100 workers, efficiency 74%, welfare coverage 100% (28M covered / 27.93M people), population 27.88M → 27.93M under a 28.5M housing cap. Destroyer line at **522 / 3,600 IC-days (14%)**; 7,920 155 mm shells, 37 Cruise Gen 2 and 198 t parts produced last tick; equipment stock shows 2 MBT battalions, 3 light infantry battalions, 114 cruise missiles and 32,880 shells. New Zealand: GDP **$26.01B/month**, frigate line 208.8 / 1,700 IC-days, welfare 100%, population 5.374M → 5.382M.

Screenshots and reports (all in [modern-industry-ui/](modern-industry-ui/)):

| File | Shows |
|---|---|
| [ledger-modern-top.png](modern-industry-ui/ledger-modern-top.png) | Desktop Ledger: Treasury, Workforce & payroll, Welfare and the top of Production lines. |
| [ledger-modern-lines.png](modern-industry-ui/ledger-modern-lines.png) | Production lines: shell, destroyer, Cruise Gen 2 and parts progress, efficiency, workers/payroll, inputs and outputs. |
| [ledger-modern-stockpile.png](modern-industry-ui/ledger-modern-stockpile.png) | Equipment stock, Stocks & demand, Sites (Australia) with no legacy empty-sector message. |
| [ledger-modern-workforce.png](modern-industry-ui/ledger-modern-workforce.png), [ledger-modern-welfare.png](modern-industry-ui/ledger-modern-welfare.png) | Workforce/payroll and Welfare sections at desktop width. |
| [ledger-modern-phone-top.png](modern-industry-ui/ledger-modern-phone-top.png), [ledger-modern-phone-lines.png](modern-industry-ui/ledger-modern-phone-lines.png) | The same sections at 390×844. |
| [map-economy-sites.png](modern-industry-ui/map-economy-sites.png), [map-economy-sites-nsw.png](modern-industry-ui/map-economy-sites-nsw.png) | Economy site icons on the game map: office districts, power, shipyard, mines and more around Australia and New South Wales. |
| [map-economy-site-card.png](modern-industry-ui/map-economy-site-card.png) | Clicking Sydney Shipyard: Owner Australia, Type Factory, Capacity 10, Region New South Wales, "Economy site · Factory". |
| [editor-workshop.png](modern-industry-ui/editor-workshop.png) | Scenario's map opened in the Workshop; the Economy panel button shows the scenario's own definition. |
| [editor-economy-panel.png](modern-industry-ui/editor-economy-panel.png) | Economy panel: attached definition, 36 bound sites, the seven token types with roles/outputs/inputs, attach/replace/remove. |
| [editor-marker-popup.png](modern-industry-ui/editor-marker-popup.png), [editor-marker-popup-phone.png](modern-industry-ui/editor-marker-popup-phone.png) | "New Shipyard Site" placed on New South Wales and bound to Factory, capacity 5, through the real MarkerPopup; phone fits (280×492 inside 390×844). |
| [update-notice-modern-industry.png](modern-industry-ui/update-notice-modern-industry.png), [update-notice-modern-industry-phone.png](modern-industry-ui/update-notice-modern-industry-phone.png) | Update notice "Factories, payroll and welfare" (desktop and phone). |
| [modern-ui-report.json](modern-industry-ui/modern-ui-report.json), [modern-editor-report.json](modern-industry-ui/modern-editor-report.json) | DOM/text checks, overflow measurements, console errors (none), site-card/popup/notice results. |

The demo is seeded by `analysis/modern-demo-seed.mjs` and captured by `analysis/modern-ui-shot.mjs` and `analysis/modern-editor-shot.mjs` in the working workspace (outside the repo); the live save and the player's server were not touched.

## Tests added/updated

- Engine: `modernTick.test.js` (21 tests), `modernPreset.test.js` (10), `modernSummary.test.js` (5); legacy `src/engine/economy/*.test.js` stay green (83 total); `engineArchitecture.test.js` updated to guard the new pure modules and allow the equipment/preset data.
- Editor: `economySites.test.js`, extended `exportPreset`, `featureImport`, `useMapDocument`, `mapEditorFields` tests (351 tests across editor + adjacent server/Game tests).
- Map: `economySites.test.js` (15 tests), `markerFeatures`, `useWorldState`, `presentationPolicy`, `mapPresentationPolicy`.
- Ledger/notice: `ledgerModern.test.js` (11 tests), `ledgerOverview`, `ledgerUiArchitecture`, `updateNotices`, `i18nCatalog`, `noGradients`, `institutionLocalizationCoverage`.

## Known limitations / not done

- **Construction is still interim**: `buildToken`/`expandToken`/`retoolToken` pay a token-type money cost and take whole ticks. Design-consistent construction lines (IC-days + materials + payroll) are not built yet.
- **No player command UI** for production lines, building or expanding sites; `setLine` / `cancelLine` and the token commands are engine/API commands (used by the demo seed). The Ledger is read-only and shows results.
- **Electricity for offices/cities** is not consumed in v1; power, mines, welfare and factories draw electricity. Ports, warehouses/storage pools, trade/imports, raw-material stock ownership and operational fuel/supply consumption are not simulated in the modern engine.
- **Equipment stockpiles are abstract counts**; units are not fielded into the wargame/front layer, combat stays out of the ledger, and ammunition/munitions are produced into stockpiles but not consumed by combat.
- **No dedicated Emutopia/Kiwiland scenario file**: the engine, preset builder and equipment table are ready for one; the demo uses real Australia/New Zealand on the stock Modern Day map.
- **Map icons**: authored sites are real `world.markers`; runtime-built tokens are drawn as synthetic markers from `world.economy.tokens` and at region centroids. Synthetic markers are clickable and show a card, but are not persisted as world markers. The default `site-<feature id>` token id is materialised into the marker binding; custom marker ids with a binding that omits `tokenId` are the one remaining pairing edge.
- **Mobile/desktop popup**: the taller MarkerPopup is clamped and scrolls; on desktop the Delete/Done row may require scrolling on a 905px-tall window.
- **Pre-existing lint**: 9 empty-`catch` errors in `Nations.jsx` remain (not introduced by this work); warnings exist in `useWorldState.js`/`Features.jsx`/`libraryBar.jsx`.

## Follow-up: construction lines and office electricity (same day)

The interim construction limitation above is superseded by [construction-lines.md](construction-lines.md) on branch `feat/construction-lines`: token types now carry a construction recipe (IC-days + materials per capacity), construction projects share the factory pool with production lines and complete into real tokens, the player has a Construction drawer to order/allocate/pause/cancel sites, and every token role — including offices — consumes its declared `inputs` generically. Evidence is in [construction-ui/](construction-ui/).

## Playable follow-up (2026-12-30)

[playable-modern-followups.md](playable-modern-followups.md) turns the above into a playable loop: the player **Industry** drawer starts/updates/retools/cancels production lines and sets tax policy, existing sites can be **expanded or retooled** as construction jobs that emit "Construction complete" events, the factory pool reads live token capacity (so turn 0 shows the true 22 IC/day and a completed expansion counts immediately), and the compact **Emutopia vs Kiwiland** scenario ships as [scenarios/emutopia-kiwiland/](../scenarios/emutopia-kiwiland/README.md). Real-UI evidence (desktop + phone, five engine-only months) is in [playable-modern-ui/](playable-modern-ui/); these follow-ups ship as `v2.5.6-open-megalomania.5`.

The next slice, [war-economy-followups.md](war-economy-followups.md) (`v2.5.6-open-megalomania.6`), replaces the preset's generic oilfield with **Onshore Oil Rig** and **Offshore Oil Rig** (the latter coastal-only) feeding the **Oil / Gas** stockpile, rebuilds the scenario on real Australia / New Zealand / New Caledonia geometry, and adds the war rules for player **demolition** and building **occupation / capture / destruction**.
