# Stage 3 build contract — captures, control rights, key settlements and allied access

Working repo: `C:\Python\Open Megalomania\open-megalomania` (branch `main`, clean at `c9daa987`,
release `v2.5.6-open-megalomania.14`). Spec: `analysis/contact-and-site-capture-spec.md`
revision 5 (`§10`, `§12`, `§14`, `§16`). Previous stage hand-off: `analysis/stage12-update.md`.

**Goal:** Stage 3 of the operational-combat replacement, playable end to end on Tiny Planet
Test Range and Emutopia vs Kiwiland. Land formations capture sites and key settlements, control
changes hands without changing sovereignty, control rights (supply, manpower, facilities and the
ledger) follow the controller, and allies/access are respected. Ship it as
`v2.5.6-open-megalomania.15` with full UI, update notice, docs, verification, evidence and tests.

**Out of scope (state as boundaries, do not fake):** Stage 4 AI-issued Attack/Capture orders
(AI formations defend; the model narrates; it cannot change control), Stage 5 theater command,
Stage 6 fog of war, Stage 7 naval combat, formal sovereignty/annexation, transfer of control to an
ally, explicit Support order UI, forecast-before-story for AI skips, regenerating the 22 translation
packs. Naval/airfield *use* of allied access (repair/reload/basing) has no mechanics yet; grants,
visible indicators, queries and supply draw do.

## Ground rules for every teammate

- Read this file first; then the relevant spec sections. The spec wins on numbers; this file wins
  on interfaces and names. If something here is wrong or impossible, message the lead **early**
  (`send_message({ agent: "lead", ... })`) rather than silently diverging.
- **Only edit files in your task's write scope.** Shared files have one owner. Do not touch
  `src/runtime/unitCombat.js`, `src/runtime/regionControl.js`, `src/runtime/siteCapture.js`,
  `src/runtime/gameState.js`, `src/Game/AI/gameplay.js`, `analysis/contact-and-site-capture-spec.md`
  or release/tag state unless the lead assigned them to you. Lead owns those.
- Pure rules modules must stay bare-Node safe (no React, DOM, I/O, wall clock, randomness). Same
  world + orders + elapsed days + seed ⇒ byte-identical result. Never mutate inputs; return new
  objects.
- Never touch the live playtest server on **:3022** or `analysis/emutopia-data`, never run `git
  commit/push/tag`, never create GitHub releases. The lead does the release. Don't leave servers
  or ports running: isolated ports 3030–3041 only, temp data under
  `C:\Python\Open Megalomania\analysis\...`, cleaned up.
- Tests: `node --test <file>` for focused feedback; `npm test` only when the lead asks (it is
  expensive and shared). Keep new test files next to modules as `*.test.js` and run every test file
  you touch. Never weaken an existing assertion to make it pass; if behaviour intentionally changed,
  update the assertion with a comment and tell the lead.
- UI work: player words only, no internal names/ids in visible text; every new interface string
  goes to `public/lang/catalog-en.json` (sorted) — `notice-docs` owns the final catalog build, so
  list your new strings in your completion report (or add them if you are `notice-docs`). No
  gradients, no purple; respect Reduce motion; phone layout matters.
- Update shared task status: claim before starting, complete with a concise report (files, tests,
  what works, what is deferred/blocked).

## 1. Data model and persisted fields

Normalized by `normalizeWorldState` in `src/runtime/gameState.js` (lead). Unknown/old saves must keep
working: no `keySettlements` ⇒ no operational control, Stage 1/2 behaviour unchanged.

### 1.1 `world.keySettlements` (exists; extend)

`{ [regionId]: KeySettlement[] }` — `{ id, name, regionId, kind: "city", city, lng, lat,
population, administrative, ownerCode, controller?, controllerSince?, capturedBy? }`.
- `ownerCode` is the **nominal sovereign**; never overwritten by capture.
- `controller` is the current holder; omitted/empty means the region controller/owner. Stage 3 sets
  `controller`, `controllerSince` (date), `capturedBy` (unit id) on capture and keeps them on
  recapture.
- `normalizeKeySettlements` keeps `controllerSince` and `capturedBy` when present.

### 1.2 Capturable sites (derived; no extra registry)

`capturableSites(world)` in `src/runtime/regionControl.js` returns deterministic entries:
```
{
  targetId,            // key settlement id (key-*) or marker id (marker-* / redport-harbour)
  targetKind: "key" | "site",
  siteKind: "city" | "port" | "economy",
  name, regionId, lng, lat,
  ownerCode,           // nominal owner: key.ownerCode; marker.ownerCode; else region owner
  controller,          // effective controller: key controller; marker.controller/token/economy fallback
  tokenId?, markerId?, keySettlementId?, population?, administrative?
}
```
Ordinary capturable sites are markers whose `economySite.tokenId` is non-empty (economy sites), plus
markers whose `kind` is `"port"` (the 8 Emutopia ports and Tiny Planet's 2 harbours). Airfields,
bases and landmarks are not capturable. Keys are captured exactly like sites. Tiny Planet therefore
has 4 keys + 2 ports; Emutopia 19 keys + 67 economy sites + 8 ports.

`findCapturableSite(world, targetId)` resolves a target id (exact, then case-insensitive) from the
same list. **Order/target ids are the plain `targetId`** (no prefix).

### 1.3 `world.regionControl` (derived + persisted)

```
{
  [regionId]: {
    controller: "Emutopia",          // administering polity; "" when contested
    administeringPolity: "Emutopia",  // captor of the admin key if the side holds it, else last completer
    contested: false,
    holders: ["Emutopia"],           // distinct key holders (same side when controlled)
    keyHolders: { "key-sydney": "Emutopia", "key-canberra": "Emutopia" },
    sovereignty: "Emutopia",         // nominal owner (key.ownerCode / regionSovereigntyOverrides / region owner)
  }
}
```
- **Controlled:** every key of the region is held by polities on the same side (same owner or
  friendly/co-belligerent/allied). `controller` = administering polity. For a single-key region
  this is simply whoever holds the key.
- **Contested:** keys split between sides (not all friendly with each other). `controller: ""`,
  `contested: true`, each key's holder stays recorded. Region-level administration and region-wide
  yields are suspended; each side keeps the keys/sites it holds.
- **Unchanged/no keys:** nominal owner holds the region; `contested: false`, `controller` =
  region owner (or `""` if unknown). A region with no keys cannot change control operationally.
- **Sovereignty never changes by capture.** When a region is first taken out of its nominal owner's
  hands, `regionSovereigntyOverrides[regionId]` is set to the nominal owner (from `key.ownerCode`)
  and `regionOwnershipOverrides[regionId]` is the current controller (map colour/ledger controller).
- **On full control by the captor's side:** `regionOwnershipOverrides[regionId] = administering
  polity`; `regionSovereigntyOverrides[regionId] = nominal owner`; all key controllers are on that
  side. **While contested:** `regionOwnershipOverrides[regionId]` is left as it was (previous
  controller/sovereign); the contested state lives in `regionControl` + per-key controllers.
- Capture **reverses** on recapture: key controllers change, the region is re-evaluated, full
  control by the new side sets the overrides again, and a region restored to its sovereign can
  clear/set `regionOwnershipOverrides` to the sovereign (keep the sovereignty override equal to the
  owner; harmless).
- Events/peace/GM transfers that change a region's owner through `regionControlOps`/
  `regionTransfers` must reset the keys' controllers to the new owner and re-evaluate
  (`syncOperationalControlFromRegionOwnership(world, { date })` in `regionControl.js`, called from
  `applyEventImpactsToWorld` in `gameState.js`).

### 1.4 `world.siteCaptures` (new, persisted)

Active capture jobs only (completed/cancelled jobs leave the list; events record history).
```
{
  id: "cap-<targetId>-<unitId>",
  targetId, targetKind: "key" | "site", siteKind: "city" | "port" | "economy",
  siteName, regionId, lng, lat,
  captor,               // ownerCode of the covering formation that started the job
  byUnitId,
  explicit: false,      // true when started from an explicit Capture order
  startedAt, startedRound,
  progressHours,        // 0..required (2 decimals)
  paused: "",           // "" | "denial" | "garrison" | "battlefield"  (coverage loss cancels)
  pausedBy: [],         // unit ids denying / garrison ids (for the card and prompt)
  lastDate, lastRound,
  lastEventDate,
}
```
One job per formation (`byUnitId`); one auto job per site (an explicit job may coexist on a site
that already has a friendly auto job; whichever completes first captures it and drops the other).
`normalizeSiteCaptures` keeps valid entries and defaults; bounded (cap 200).

### 1.5 `world.logisticsAccess` (new, persisted)

`normalizeLogisticsAccess(raw)` in `src/runtime/logisticsAccess.js`:
```
{
  id, grantor, grantee,
  scopes: ["ports","airfields","depots","supply"],   // non-empty subset, de-duplicated
  targets: "all" | [port/airfield/depot id or regionId, ...],  // default "all"
  supplyShare?: number,      // max SP/day the grantee may draw from the grantor's stock (supply scope); default 0
  since, revokedAt?, terms?
}
```
Grants are explicit (no default access); a scenario may pre-grant. Revoking sets `revokedAt`.
Only active, non-revoked grants count; a grant only benefits the named `grantee` (not third
parties) and requires a friendly relationship at grant time (allies/co-belligerents per
`areFriendly`); revoke is allowed by the grantor (or the lead's engine for cleanup).

### 1.6 `world.controlRights` (new, persisted, owned by `control-rights`)

Idempotency state for the economy control-rights reconciliation (token/population transfers):
`{ version: 1, keys: { [keyId]: controller }, sites: { [markerId]: controller }, regions: {
[regionId]: controllerOrContested } }`. Written only by `reconcileControlRights`. On capture the
lead's `applyCaptureControl` updates keys/markers/regionControl/overrides; after the ledger commit
the teammate's `reconcileControlRights(world, { date, round })` moves tokens and population from the
recorded old holder to the new one and records the applied state. Missing state initializes from
the world's current nominal controllers (no transfer on first run).

### 1.7 Orders

`pendingUnitOrders` gains `kind: "capture"` (normalizer already accepts the kind and requires a
place; lead extends the normalizer to keep the capture fields):
```
{
  id: "player-capture-<unitId>", unitId, kind: "capture",
  targetId, targetKind: "key" | "site", targetOwner,
  targetLabel, toLng, toLat, radiusKm: 0, untilRound: 0,
  issuedAt, issuedRound,
}
```
`targetOwner` is the polity whose war is opened/confirmed against (the site's effective controller
or nominal owner). `openWarAtOrderIssue` is reused with `cause: "capture"`. A capture order
replaces Move/Attack/Support; Move/Attack/Hold/Withdraw issued later replace the capture order and
the engine cancels the job. `pruneSatisfiedUnitOrders` must never treat a capture order as an
arrived move.

## 2. Capture rules (engine; lead owns `siteCapture.js` + `unitCombat.js`)

Numbers (`CAPTURE_CONSTANTS`, exported from `siteCapture.js`):
`NORMAL_HOURS: 72`, `UNDEFENDED_HOURS: 48`, `GARRISON_HOURS: 72`, `GARRISON_SITE_KM: 10`.
- **Covering formation:** own land manoeuvre formation (infantry/irregular/armour/mechanized; not
  artillery/garrison/air/naval) whose ZoC contains the site (distance ≤ its ZoC radius).
- **Hostile site:** effective controller (or nominal owner) is at war with the captor's polity and
  not friendly. At peace an explicit Capture opens war at order issue (`openWarAtOrderIssue`), then
  the site is hostile.
- **Explicit Capture:** unit marches toward the site under normal movement/contact rules; once
  within its **own ZoC** of the site it stops (pinned, `status: "capturing"`, `posture: "holding"`,
  order kept) and the timer starts. If contact stops it en route, the order clears and the
  engagement takes over (player reissues after the battle). Refused if: own/friendly site; not a
  land manoeuvre formation; combat ineffective (readiness ≤ 60); withdrawing; routed; defeated;
  pending; engaged (`committedTo`/status engaged); in withdrawal cooldown; an active engagement's
  battle zone covers the site at issue; target missing/not capturable.
- **Automatic coverage:** a stationary (idle or holding, no Move/Attack/Capture/Withdraw order),
  live, non-engaged, effective formation at war whose ZoC covers a hostile site, where the site is
  **undefended** (no hostile garrison at it, no opposing manoeuvre unit's ZoC covering it) and no
  active engagement's battle zone covers it, starts one auto job on the first (nearest, then key
  before site, then id) such site. It does not start a second auto job on a site that already has a
  friendly job. One job per formation.
- **Timer:** 3 days (72 h) normal; 2 days (48 h) while the site is **undefended** at that moment
  (no garrison and no opposing manoeuvre ZoC covering it). A garrison at the site means a 72 h
  assault (explicit only; auto pauses). Progress accrues in elapsed days × 24 hours per day
  (`dt * 24`), so 6 h = 6 h of progress (a quarter of a day).
- **Denial / pause (progress kept, not reset):**
  - `denial`: any live opposing land manoeuvre formation (any order, moving or stationary; not
    routed, not withdrawing, projects a ZoC > 0) whose ZoC covers the site.
  - `garrison`: a live opposing garrison at the site (within `GARRISON_SITE_KM`). An explicit job
    progresses through it (assault); an auto job pauses and never completes while the garrison is
    there.
  - `battlefield`: the site lies in any active engagement's battle zone (its `contact` within
    `zoneRadiusKm`).
  - No progress while paused; the card/prompt reads "Captured — paused: <reason>".
- **Coverage lost:** if no friendly stationary covering formation (live, non-routed, not
  withdrawing/moving, no Move/Attack/Withdraw order) remains within the site's ZoC, progress resets
  to 0 and the job cancels; ordering the job's own formation to Move/Attack/Withdraw/Support or it
  becoming routed/defeated/withdrawing cancels the job (and clears an explicit Capture order when
  the player replaced it). A new covering unit starts from 0.
- **Completion:** the site's controller becomes the captor; a key update sets
  `controller`/`controllerSince`/`capturedBy`; an ordinary site updates marker
  `controller`/`ownerCode`/`capturedBy` and the bound token through reconciliation. If a hostile
  garrison was present on an explicit assault, it is neutralised (`strength: 0`, `status:
  "defeated"`). The region is evaluated immediately (contested → controlled transition). Explicit
  order ends: unit returns `idle`/`posture: "holding"`, order consumed. Auto jobs end the same way
  and may start a new job next skip if another hostile site is covered.
- **Combat-ineffective:** readiness ≤ 60 blocks an explicit Capture and cancels active jobs (after
  the supply tick, `resolveOperationalTurn` drops jobs/orders for now-ineffective units and emits a
  cancel event).
- **War end/ceasefire:** jobs cancel when the site is no longer hostile; explicit Capture orders
  clear.
- **Events** (engine `source: "engine"`, coalesced, deterministic ids; codes):
  `OP_CAPTURE_START`, `OP_CAPTURE_PAUSED` (reason in description), `OP_CAPTURE_RESUMED` (optional),
  `OP_CAPTURE_COMPLETE`, `OP_CAPTURE_CANCELLED`, `OP_GARRISON_NEUTRALISED`, `OP_REGION_CONTESTED`,
  `OP_CONTROL_CHANGED`. Titles in plain player words, e.g. "Capture of Auckland begins — Emutopia",
  "Emutopia captures Auckland", "New South Wales contested", "Emutopia controls New South Wales".
  Descriptions name the site, the captor and the region outcome; no internal ids.
- **Determinism/sub-day:** 4 × 6 h equals 1 day for progress and completion; a 6 h skip can advance
  a 2-day capture by 6 h; save/reload mid-capture resumes exactly. Same seed/world/orders ⇒
  byte-identical siteCaptures, regionControl, events.
- **Performance:** existing 500-unit/30-day benchmark stays under 1 s (fixture has no sites, so no
  capture work; the engine avoids the static-battle fast path while jobs/eligible sites exist).

## 3. Module APIs (fixed names; other teammates may rely on these)

### 3.1 `src/runtime/regionControl.js` (lead)

Exports (also re-exported from `supply.js` for backwards compatibility):
- `normalizeKeySettlements(raw)`, `keySettlementList(world)`, `keySettlementById(world, id)`,
  `regionControlMap(world)` — moved here from `supply.js`; Stage 3 shape above. `supply.js` imports
  and re-exports these names; **delete its old definitions** so there is one source of truth.
- `SITE_KINDS`, `capturableSites(world)`, `findCapturableSite(world, targetId)`,
  `siteController(world, siteOrId)`, `siteOwner(world, siteOrId)`.
- `recomputeRegionControl(world, { date = "", round = 0, lastCompleter = "" } = {})` → returns
  `{ world, regionChanges }` without mutating; sets `world.regionControl` and the overrides per
  rules above.
- `applyCaptureControl(world, { targetId, captor, byUnitId, date, round, neutraliseGarrisonIds })`
  → `{ world, change }`; pure; updates key/marker/region control as above. `change`:
  `{ targetId, targetKind, siteKind, siteName, regionId, captor, previousController,
  regionChange: { regionId, fromController, toController, fromContested, toContested, sovereignty,
  administeringPolity } | null, keyChanged, markerChanged, neutralisedGarrisonIds }`.
- `syncOperationalControlFromRegionOwnership(world, { date = "" } = {})` → `{ world, changed }` for
  event/GM region control ops and transfers: where a region's owner differs from its keys'
  controllers, set all keys to the owner and recompute; where a region has no keys, leave.
- `markerKeyBinding(world, markerOrTokenId)` / `tokenKeyBinding(world, tokenId)` → nearest key
  settlement id in the same region (Euclidean km via marker coordinates or token/marker lng/lat;
  ties by key id; `""` if the region has no keys). Used by supply and economy control rights.
- `regionControlOf(world, regionId)` → entry with `{ controller, contested, keyHolders, sovereignty,
  administeringPolity, holders }`.

### 3.2 `src/runtime/siteCapture.js` (lead)

Exports: `CAPTURE_CONSTANTS`, `normalizeSiteCaptures(raw)`, `captureJobId(targetId, unitId)`,
`captureTargetsInZoc(world, unit)` (sorted candidate sites in a unit's ZoC), `siteDefendedBy(world,
site)` helpers and the pure step helpers the engine uses (`captureStep` etc. — lead's internal API;
UI/prompt read the persisted fields only). Teammates should not depend on internals beyond the
persisted shapes and constants.

### 3.3 `src/runtime/logisticsAccess.js` (`allied-access`; deliver FIRST, others import it)

`normalizeLogisticsAccess(raw)`, `grantLogisticsAccess(world, { grantor, grantee, scopes, targets,
supplyShare, date, round, terms })` → `{ ok, world, grant }` or `{ ok: false, error }`,
`revokeLogisticsAccess(world, { grantId, actor, date })` → `{ ok, world, grant }` or `{ ok: false,
error }`, `activeLogisticsGrants(world, { grantee = "", scope = "" } = {})`,
`grantedSupplyFor(world, grantee)` → `[{ id, grantor, supplyShare, targets }]`,
`logisticsAccessSummary(world, polity)` → `{ granted, received, ports, airfields, depots, supply,
supplyShareGiven, supplyShareReceived }` for UI/prompt, `LOGISTICS_ACCESS_SCOPES`,
`LOGISTICS_ACCESS_MESSAGES`. Events: grant/revoke can be emitted by the UI/controller as normal
timeline events or via world `logisticsAccessEvents`; keep it simple and documented.

### 3.4 `src/Game/AI/operationalPrompt.js` (`ai-prompt`)

`buildOperationalReport(world, { player })` gains `captures`, `control`, `logistics`; the prompt
block gains a concise **Captures and Control** section and **Allied access** line. Keep under the
existing `maxChars` budget (raise to ~4200 if needed; test that it stays bounded).

## 4. Workstreams and file ownership

| Owner | Files (write scope) | Task |
|---|---|---|
| **lead** | `analysis/stage3-contracts.md`; `src/runtime/regionControl.js`; `src/runtime/siteCapture.js`; `src/runtime/unitCombat.js`; `src/runtime/operationalTurn.js`; `src/runtime/gameState.js`; `src/Game/AI/gameplay.js`; `analysis/stage3-*.md`; verification/release | Core rules + combat integration + normalizer + gameplay/economy commit hook + release |
| **control-rights** | `src/engine/economy/controlRights.js` (new); `src/engine/economy/modernTick.js`; `src/engine/economy/summary.js`; `src/engine/economy/integrate.js`; `src/runtime/economySiteSync.js`; `src/Game/AI/economyTurn.js`; their tests | Population/token control-rights reconciliation; operational control in the ledger; markers/summary attribution; tests. Keep existing Emutopia numbers identical with no capture. |
| **orders-supply** | `src/runtime/unitMapOrders.js`; `src/runtime/unitMapOrders.test.js`; `src/runtime/unitCaptureOrders.test.js` (new); `src/runtime/supply.js`; `src/runtime/supply.test.js` | Capture order validation/writing + war confirmation; supply control-aware yields (keys/facilities contested + full control), capture/control yield correctness, allied supply draw using `logisticsAccess.js`; tests. |
| **ui-orders-map** | `src/Game/Map/unitsController.js`; `src/Game/Map/unitsController.test.js`; `src/Game/Selection/Units.jsx`; `src/Game/Selection/unitsOrdersUi.test.js`; `src/Game/Map/Nations.jsx`; `src/Game/Map/OperationalLayers.jsx`; `src/Game/Map/operationalMapFeatures.js`; `src/Game/Map/operationalMapFeatures.test.js`; `src/Game/Map/MapScene.jsx`; related UI tests | Capture button/target mode/dialog/card progress; `captureUnit()` controller; map markers for controllers/contested/capture progress/access indicators; click dispatch; tests + a UI evidence-friendly DOM (`data-*` attributes). |
| **ui-cards-access** | `src/runtime/logisticsAccess.js`; `src/runtime/logisticsAccess.test.js`; `src/Game/Selection/Features.jsx`; `src/Game/Selection/siteActions.js`; `src/Game/Selection/siteActions.test.js`; `src/Game/Selection/Regions.jsx`; `src/Game/GameUI/supply.jsx`; `src/Game/GameUI/supplyUi.test.js`; `src/Game/GameUI/AlliedAccessPanel.jsx` (new); `src/Game/GameUI/alliedAccessController.js` (new); related tests | Site/region cards: sovereign vs controller, contested/controlled, control rights, capture progress/paused reason, actions gated by controller; Supply drawer: control sources, contested, allied access panel + grant/revoke + indicators, allied draw; `logisticsAccess.js` module first. |
| **ai-prompt** | `src/Game/AI/operationalPrompt.js`; `src/Game/AI/operationalPrompt.test.js`; `src/Game/AI/frontsGate.js`; `src/Game/AI/warParts.test.js`; `src/Game/AI/promptContext.js`; `src/Game/AI/nativeUnitDirector.js`; corresponding tests | Prompt/report: capture jobs, paused reasons, key settlement control, contested/controlled regions, control rights, logistics grants; warPartsOffBlock says the engine owns captures/control and the story must not write them; ensure capture orders don't break prompt/native director; tests. Propose `gameplay.js` edits to lead. |
| **allied-access / notice-docs** | See tasks: `allied-access` merged into `ui-cards-access`; **notice-docs** owns `src/Game/GameUI/updates/notes.js`, `updates/themes/*` (new theme + chrome + index), `public/lang/catalog-en.json`, `README.md`, `analysis/README.md`, `docs/game-ui.md`, `docs/game-map.md`, `docs/world-state.md`, scenario READMEs, `analysis/stage3-update.md`, `analysis/stage3-notice-strings.json`, `analysis/release-v2.5.6-open-megalomania.15.md`, `analysis/stage3-notice-shot.mjs` + `analysis/stage3-ui/` | New major update notice + its own theme; catalog; docs; release notes; notice screenshots. |
| **qa-evidence** | `analysis/stage3-capture-ui-shot.mjs`; `analysis/stage3-capture-ui/`; `src/runtime/stage3Acceptance.test.js` (new, own acceptance matrix); verification script updates if assigned | Independent acceptance matrix (pure rules + integration), real-browser capture/control/allied-access evidence with phone width, screenshots, 0 console errors/AI requests; scenario verification additions. |

## 5. UI behaviour (player-facing)

- **Unit card** (own land manoeuvre, not ineffective/withdrawing/routed/cooldown/engaged/pending):
  new **Capture** action beside Move/Attack. Clicking enters a capture-target mode with a banner
  ("Click a hostile settlement or site") and a Cancel button. Clicking a capturable enemy site/key
  marker (map click) calls `captureUnit(unitId, targetId)`: at peace it opens the existing **Declare
  war?** dialog with the site owner named and an **Open war and capture** button; confirming calls
  `captureUnit(..., { confirm: true })`, re-centres on the formation and reopens its card. Own or
  friendly targets show a clear refusal; a battlefield-covered target / ineffective / etc. show the
  block reason. After issuing, the card shows the Capture order ("Capturing — 0 / 2 days" or "On
  the way to <site>"), and while the job runs "Capturing — 1.5 / 3 days", paused reason when
  paused, and the site's name. Withdraw/Hold/Move remain available per their own rules (Hold
  cancels capture; Move/Attack replace it; Withdraw only when engaged).
- **Map:** key settlement markers show the controller's colour (the existing overlay marker uses
  controller; add a ring/badge distinguishing sovereign vs controller and contested state); a
  contested-region tint or hatching for regions with split key holders; capture progress ring/arc
  or label at the site; ordinary capturable site markers rendered/selectable in capture mode;
  allied-access badges on ports (and airfields where applicable); captured facility indicators.
  Operational layers stay above the map and below labels/counters (extend `MAP_LAYER_ORDER` if a
  new layer is added; keep the order test passing).
- **Site card** (`Features.jsx`): Sovereign / Controller, controlled/contested state, capture
  progress + paused reason, control rights summary (facilities/revenues/manpower/supply), site
  actions gated to the controller (owned = controller; occupied/foreign rules updated for captured
  operation).
- **Region card** (`Regions.jsx`): control block already shows sovereign/controller/claimants;
  add the operational region control (controlled by X / contested — key holders list) and key
  settlements with controllers where available.
- **Supply & Manpower drawer** (`supply.jsx`): sources already list controlled cities/facilities;
  add contested/control labels where relevant, allied access grants (grant/revoke with scopes,
  supply/day allowance, targets all), received/given access, allied supply draw, and indicators
  for grants. Works at 390 px phone.
- **Ledger** (`summary.js`/UI): attributed population/GDP/tax/facilities follow the controller after
  capture; show controlled vs sovereign where the ledger surfaces it (at minimum the numbers move
  correctly and the Ledger notice/brief names captured control).
- All new visible strings in the English catalog; no internal names; desktop + phone.

## 6. AI and scenario rules

- The model **narrates**; the engine owns captures, controllers, control changes, supply and
  readiness. The fronts-off `warPartsOffBlock` says so, and `gameplay.js` (lead) strips AI
  `regionControlOps`/control-change attempts in fronts-off operational games so the story cannot
  change control; legal treaties/transfers still reconcile through the same control sync if they
  occur. AI formations defend; the model does **not** issue Attack/Withdraw (or Capture) orders in
  this build. No AI-vs-AI operational policy beyond existing behaviour.
- Tiny Planet: 4 keys, 2 non-key ports. Emutopia: 19 keys, 67 economy sites, 8 ports. Scenario
  bundles do not need data changes for Stage 3 (keySettlements/supplyRules already there); do not
  change map fingerprints. Verification scripts add Stage 3 checks and re-run.

## 7. Acceptance gates for `.15`

- Pure tests: capture timers/coverage/denial/garrison/battlefield/ineffective/cancel/recapture;
  region control controlled/contested/unchanged/coalition/no-key; sovereignty unchanged; supply
  yield/manpower/facilities before/after; control rights population/tokens/ledger; logistics
  grants/revoke/allied draw; orders validation; normalizer/save round-trip; determinism and 4×6 h
  ≈ 1 day; 500-unit benchmark.
- Emutopia and Tiny Planet verification scripts pass with new Stage 3 checks (`--ui` too);
  existing checks stay green and bundle fingerprints/bytes unchanged.
- Real-browser evidence on an isolated server: Capture → war confirm → progress → completion →
  control/supply change → site/region card → Supply drawer; contested region view; allied access
  grant/revoke and indicator; phone screenshot; 0 console errors/0 AI requests.
- Full `npm test` green; `npm run build`; update notice + theme screenshots desktop + phone +
  Reduce motion; catalog sorted and complete; no gradients.
- Docs and release notes written, version links `.15`, release published, live :3022 restarted
  without losing saves and fresh games created with the Stage 3 build.
