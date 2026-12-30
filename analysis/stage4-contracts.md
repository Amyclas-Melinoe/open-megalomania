# Stage 4 contracts - AI command, self-acting nations, engine-first skips

Release target: `v2.5.6-open-megalomania.16` on `main`, based on `.15` commit `5f5de668`.
Working tree root: `C:\Python\Open Megalomania\open-megalomania` (workspace root `C:\Python\Open Megalomania`).
All paths below are relative to the repo. Do not touch `analysis/emutopia-data` or port 3022; evidence uses isolated ports and temp data dirs.

Owner legend: **LEAD** = root agent (gameplay.js, gameState.js, unitMapOrders.js, unitCombat.js, release, integration). Everyone else owns only the files listed for them. Shared files not listed for you are read-only. If you need a change outside your scope, message the lead instead of editing.

## 1. User decisions (authoritative)

1. **Computer nations act on their own.** AI nations issue Move / Attack / Capture / Hold / Withdraw orders for their land formations, raise/reinforce via `raiseFormation` / `reinforceFormation`, and may declare war. Engine-only AI (no model provider) uses a deterministic staff; model-driven AI can also issue orders and declare war through the skip answer. No random turn-1 wars; Tiny Planet (no relations/alliances) stays a sandbox until attacked, dragged in by allies, or the model declares.
2. **War and coalitions.** AI declares war only "if it makes sense": dragged in by allies, relations low, weaker target, and after accounting for defensive coalitions, its own allies, relative land strength, war weariness and existing wars. Engine-opened wars (player Attack/Capture order at peace, AI staff declaration, Actions-panel war declaration) must go through the war-ledger call-to-arms path so defensive allies are called. AI allies join/break by the existing rule (`alliances.js` `honoursCall`); a human ally gets the existing Honour/Break call card.
3. **Player manual orders always win.** AI-assist may only order formations the player has not manually ordered. AI may replace a player's manual pending order only when the player explicitly enables `replaceManual`. Delegation is opt-in, origin is shown ("AI order"), and a manual order cancels/replaces an AI pending order.
4. **Narrative spawn / edits.** Story `unitOps.spawn` stays only for the GM console / god / scenario-wide commands. Normal AI/narrative raising goes through `raiseFormation` / `reinforceFormation`, paying manpower at a controlled key settlement. In fronts-off operational worlds the story cannot edit land formation strength or remove land formations, and cannot move land formations directly; such orders become queued orders for the NEXT skip.
5. **Forecast-before-story.** The engine resolves operational movement, combat, capture, supply, AI staff orders and raises BEFORE the model is asked. The model receives the engine report and writes reports/events from it. Model orders go to the NEXT skip. Engine-only and AI-driven skips resolve identically from the same start state.
6. **Actions panel is the main command surface.** The player can ask "what should we build?" and get recommendations; give a direction ("build up the economy") and get a concrete plan; confirm and the engine applies validated strategic actions: troop orders, raising/reinforcing, construction/industry ledger commands and war declarations. Construction/industry AI execution is behind its own toggle (default off when executing a plan). Plan-then-confirm is the default; execution writes real engine queues and costs real treasury/materials/IC/manpower.
7. **Existing older `.14`/`.15` saves keep working.** Fronts-on legacy paths unchanged. In operational worlds an AI nation is any non-player polity.

## 2. Turn pipeline (fronts-off operational worlds)

### 2.1 Forecast phase (before the model call, in `simulateTimelineJump`)

For `!frontsOn() && operationalSkipAvailable(bundle.world)` and a time skip (`mode` jump/auto, days > 0):

1. `planOperationalStaff(baseWorld, { player, gameDate: originDate, round: nextRound, elapsedDays: safeDays, fromDate: originDate, toDate: targetDate, seed })`
   - deterministic; issues next-skip? No: its orders/wars/raises are applied to the forecast world and resolve in THIS skip. It only fills formations that have no pending order, never the player's formations.
2. `resolveOperationalTurn(staff.world, { elapsedDays: safeDays, fromDate: originDate, toDate: targetDate, date: targetDate, round: nextRound, seed: `${campaignId}|${nextRound}|${originDate}` })`
   - returns the post-operational world and engine events (movement, combat, capture, control, supply, OP_WAR_OPEN for `warOpenings`).
3. Attach `operationalForecast = { key, fromDate, toDate, elapsedDays, events, staff, report }` to the prompt variables. `report = buildOperationalReport(resolvedWorld, { player })`; `staff = { orders, wars, raises }` from step 1.
4. The model is told: the engine has already resolved the period; write the story from the report and events; do not contradict them; your `operationalOrders` are for the NEXT period.

The forecast is deterministic from `(baseWorld, originDate, targetDate, safeDays, nextRound, campaignId, player)` and makes zero AI calls.

### 2.2 Model answer

- Narrative `events` (existing schema).
- New field `operationalOrders` (compact text lines, parsed by `decodeOperationalOrders`): orders/raises/war declarations for the NEXT skip, for AI nations and (only when delegated) the player's formations.
- Story `unitOps` for land formations in operational worlds are NOT applied directly; they are converted to order requests for the NEXT skip (or dropped with a receipt note for `spawn`/`strength`/`remove`). Non-land (naval/air) ops keep their existing behaviour.

### 2.3 Apply phase (`applySimulationResult`)

For an operational time skip, in this order:

1. Recompute (or reuse) the same deterministic operational forecast from `baseWorld` for the actual applied span: `elapsedDays = result.requestedDays ?? turnDays(baseGame, nextGame)`, `fromDate = baseGame.gameDate`, `toDate = nextGame.gameDate`, `date = nextGame.gameDate`, `round = nextGame.round`, same seed. On a normal skip this is byte-identical to the prompt forecast. On an early auto-stop / Intervene it resolves the shorter actual span (same as the ledger re-forecast).
2. Start narrative impact application from the **forecast world** (post-operational), not `baseWorld`; operational engine events are inserted into `freshEvents` before impacts are applied (no model-only steps can move land units on top of the engine result). Narrative effects that remain legal in operational worlds (treaties/region transfers, polity changes, markers that are not capturable, projects, reports, chats, non-land units) apply on top.
3. After the operational world is in place, apply next-skip order requests:
   - story land unitOps converted by `operationalUnitOpRequests` (origin `"model"`);
   - model `operationalOrders` decoded by `decodeOperationalOrders` -> `applyOperationalOrderRequests` (origin `"model"`).
   Requests are validated; accepted ones become `pendingUnitOrders` entries that survive into the next skip; refused ones are noted in the receipt/log.
4. `turnWarAndPeace({ world, baseWorld, ... })` must see wars opened by engine orders/staff as "began this turn": `began` includes new war IDs versus `baseWorld` AND war IDs in `baseWorld.warOpenings` that the operational resolver consumed. Existing AI join/break and human call-card logic then runs.
5. Ledger commit, restore point and canonical write stay where they are (ledger forecast still from `baseWorld`, commit once after all impacts). Captured sites continue to operate from the next ledger tick.

### 2.4 Engine-only skips (`simulateEngineOnlyJump`)

Uses the same `applySimulationResult` path with `engineOnly: true`; the operational forecast is recomputed there, so the same staff plan + operational resolution runs with zero AI calls. Given the same base world and orders, engine-only and AI-driven skips produce identical operational outcomes; the AI-driven path merely adds narrative events and next-skip model orders. `turnWarAndPeace` also runs for engine-only, so staff-declared wars call allies.

### 2.5 Segmented jumps / held turns / replay / parked turns

- The forecast is computed once for the whole jump before the first request (like `frontsForecast`) and stored on the jump context; all segments receive the same `operationalForecast` prompt block. Apply resolves the whole applied span once.
- Held-turn retries reuse the same forecast inputs; apply's deterministic recompute yields the same world.
- Parked/kept turns and rollbacks re-apply from the same base world; no operational state needs to be serialized beyond the orders already in `pendingUnitOrders` and the staff/wars in the world.

## 3. Data shapes

### 3.1 `world.playerCommand` (new; LEAD normalizes in gameState.js; `src/runtime/playerCommand.js` owned by actions-ui)

```js
{
  directive: "",            // max 600 chars, the player's general direction for AI-assisted play
  delegation: {
    troops: false,          // let the skip model order player formations with no manual order
    replaceManual: false,   // ... and replace a manual pending order (only with troops true)
    raising: false,         // let the skip model raise/reinforce for the player
    war: false,             // let the skip model declare war / attack at peace for the player
    construction: false,    // permission for construction/industry in a confirmed Actions plan (default off)
  },
  updatedAt: "",
  updatedRound: 0,
}
```

`src/runtime/playerCommand.js` exports: `DEFAULT_PLAYER_COMMAND`, `PLAYER_COMMAND_MAX_CHARS = 600`, `normalizePlayerCommand(value)`, `playerCommandOf(world)`, `withPlayerCommand(world, patch, { date, round })`, `delegationOf(world)`.
Existing saves with no `playerCommand` normalize to defaults. The Actions panel persists directive + delegation (with the same world write pattern as the standing goal). Real skip delegation reads `world.playerCommand.delegation`; the one-shot Actions plan execution receives the UI's current permission toggles.

### 3.2 Pending unit orders: `origin` (LEAD adds to unitMapOrders.js + normalizePendingUnitOrders)

Every order builder (`applyUnitMoveOrder`, `applyUnitAttackOrder`, `applyUnitCaptureOrder`, `applyUnitWithdrawOrder`, `applyUnitHoldOrder`) accepts `origin = "player"`. A manual order (`"player"`, the default) carries **no** `origin` field, exactly as before Stage 4, so existing saves/tests are untouched; AI-issued orders store `origin` = `"ai-command"`, `"model"` or `"staff"`. Missing origin always means a manual player order. `normalizePendingUnitOrders` keeps a non-player `origin` (whitelist: `ai-command`, `model`, `staff`) and omits it for manual orders. Existing callers (UI) pass nothing and stay manual. `unitMapOrders` auto-replaces the single pending order per formation as today, so a manual order always replaces an AI pending order. Helpers in the bridge/UI must treat `!order.origin || order.origin === "player"` as manual.

### 3.3 Model operational orders (`operationalOrders`, text lines)

Schema field `operationalOrders: string` (empty when none), decoded by `decodeOperationalOrders` in `src/Game/AI/operationalOrderLines.js` (ai-prompt-schema owner) into requests:

```js
[
  { type: "order", owner: "Kiwiland", unitId: "unit-...", kind: "move|attack|capture|hold|withdraw",
    targetId: "unit-id|site-id|key-id", targetLabel: "", toLng: 0, toLat: 0, reason: "" },
  { type: "raise", owner: "Kiwiland", cityId: "key-id", echelon: "battalion", maneuverClass: "infantry", name: "", unitId: "" }, // unitId => reinforce
  { type: "war", owner: "Kiwiland", target: "Emutopia", reason: "" },
]
```

Line format (one per line; parser tolerates missing optional keys, extra spaces, quoted values, unknown keys are reported and skipped):
```
ORDER owner="Kiwiland" unit="unit-..." kind="attack" target="unit-..." reason="..."
ORDER owner="Kiwiland" unit="unit-..." kind="move" toLng="147.2" toLat="-37.8" reason="..."
ORDER owner="Kiwiland" unit="unit-..." kind="capture" target="site-..." reason="..."
ORDER owner="Kiwiland" unit="unit-..." kind="hold"|"withdraw"
RAISE owner="Kiwiland" city="key-..." echelon="battalion" class="infantry" [unit="unit-..."] [name="..."]
WAR owner="Kiwiland" target="Emutopia" reason="..."
```
`owner` and `unit` may be human names or ids; the bridge resolves names against the world (units by id or name within the owner's units; keys/sites by id or name). Lines are bounded (e.g. 32 requests). `decodeOperationalOrders` never throws; invalid lines are returned in `rejected` with a reason (`{ decoded: [...], rejected: [...] }` or an array with a `rejected` property on the result; fix the exact return in the file and tell the lead). Contract choice: **`decodeOperationalOrders(value)` returns `{ requests, rejected }`**.

### 3.4 Actions-panel Strategic Command task (`strategicCommand`, ai-prompt-schema owner)

- Task key `strategicCommand`; tool `submit_strategic_command`; schema `STRATEGIC_COMMAND_SCHEMA`; tool `STRATEGIC_COMMAND_TOOL`; registered in `gameplaySchemas.js` (`GAMEPLAY_SCHEMAS`, `GAMEPLAY_TOOLS`, plus any validator map), `defaultPrompts.json` (`tasks.strategicCommand`), `gameplayPrompts.js` (`PROMPT_SECTION_DEFINITIONS`), `providerConfig.js` task list, `contextDiagnostics.js`, and any other table used by `runJsonTask` for tasks (trace with `goalProgress`/`warRoom`).
- Output schema:
```js
{
  reply: string,                      // answer/recommendation, or a short confirmation of the plan
  mode: "advice" | "plan",
  plan?: {                            // present when mode === "plan"
    summary: string,
    command: string,                  // the player's command this answers
    troopOrders: [{ unitId, kind, targetId?, toLng?, toLat?, targetLabel?, reason? }],
    raises: [{ kind: "raise"|"reinforce", cityId?, echelon?, maneuverClass?, unitId?, name?, reason? }],
    construction: [{ type, polity?, tokenType?, region?, capacity?, ic?, tokenId?, tokenType?, label?, id?, product?, taxRate?, reason? }],
    wars: [{ target, reason? }],
    notes: [string],
  }
}
```
  All `plan` arrays required in schema even when empty. `construction` entries are ledger commands (flat object, only fields relevant to `type`); the bridge normalizes/validates them.
- Prompt state block (`buildStrategicCommandPromptBlock({ world, game, player, message, command })` in new `src/Game/AI/strategicCommandPrompt.js`): current date, player, standing goal, `playerCommand.directive`, delegation toggles, treasury/materials/IC/pending construction orders/active constructions/production lines (from `world.economy`, `world.economyDefinition`, `constructionModel` helpers), supply, manpower, land formations (id, name, echelon/class, strength, readiness, supply state, location, region, pending order), known wars/relations/allies/coalition, key-settlement control and capture status. Real ids and names. Also explicit rules: use only real ids; ask/advice -> mode advice, no plan; direction -> mode plan; troops first, construction only when asked and affordable; war entries open war and must be listed; never claim an action was executed (the player confirms first).
- `gameplay.js` handlers (LEAD): `requestStrategicCommand({ message, signal })` and `executeStrategicCommandPlan({ plan, permissions, replaceManual, signal })`, exported through `gameplayLazy.js` (actions-ui adds the two lazy wrappers).

### 3.5 `src/runtime/strategicCommand.js` (strategic-command-engine owner)

Pure, node-testable, no React/DOM. Exports:

```js
export const STRATEGIC_PLAN_PERMISSIONS = ["troops", "raising", "construction", "war"];
export const DEFAULT_PLAN_PERMISSIONS = { troops: true, raising: true, construction: false, war: true };
export const normalizeStrategicPlan = (value) => plan | null;   // bounded, sanitised
export const describeStrategicPlan = (plan) => ({ title, lines: [string], warTargets: [string], empty: boolean });
export const validateStrategicPlan = (world, plan, {
  player, gameDate = "", round = 0,
  permissions = DEFAULT_PLAN_PERMISSIONS, replaceManual = false, mapFacts = null,
}) => ({ ok, ready, entries: [{ domain, index, ok, label, detail?, reason? }], counts: { troops, raising, construction, war } });
export const applyStrategicPlan = (world, plan, {
  player, gameDate = "", round = 0,
  permissions = DEFAULT_PLAN_PERMISSIONS, replaceManual = false, mapFacts = null,
}) => ({ ok, world, applied: [entry], refused: [entry], entries });
export const applyOperationalOrderRequests = (world, requests, {
  player = "", allowedOwners = [], warOwners = [], raiseOwners = [], replaceManualOwners = [],
  gameDate = "", round = 0, origin = "model", mapFacts = null,
}) => ({ ok, world, applied: [{ type, owner, unitId?, unitName?, label }], refused: [{ type, owner, unitId?, label, reason }] });
```

Rules:

- **Plan is for the player.** `player` is the acting polity; canonicalize names against `world.polities`/units. Troop orders: only the player's land manoeuvre formations (reject naval/air, missing, not owned). Attack/Capture against a polity at peace require the `war` permission and are applied with `confirmed: true` (the confirmation dialog lists the war targets); if the plan has a `wars` entry for that target, open that war first via `openWarAtOrderIssue` and then the order needs no second war. Without `war` permission at peace, refuse with a clear "would open war" reason. `Hold`/`Withdraw`/`Move` never need war. Manual precedence: if the formation has a pending order whose origin is `player` (or missing) and `replaceManual` is false, refuse the plan order with "manual order takes precedence". If `replaceManual` is true, replace it.
- **Raises/reinforcements.** `raise`: `raiseFormation(world, { owner: player, player, cityId, echelon, maneuverClass, name, round })`; `reinforce`: `reinforceFormation(world, { ... })` using its real option names (inspect supply.js). Must cost manpower, place at a controlled key settlement; refusal reasons from supply.js. Permission `raising` required. Raising a formation must show in the preview with its manpower cost.
- **Construction/industry.** Permission `construction` required (default false). `command.polity` is forced/checked to the player (canonical name). Commands must pass `validateLedgerCommands(commands, world.economyDefinition, { state: world.economy, mapFacts })`; report each rejection with its reason. Accepted commands are appended to `world.economy.modern.pendingOrders` via `preparePendingOrderWrite` (or equivalent) with `origin: "ai-command"` (verify the ledger tolerates the extra field; `validateLedgerCommands` ignores unknown fields). **Manual Construction/Industry orders always win:** AI plans may append `orderConstruction`, `orderExpansion`, `orderRetool`, `orderDemolition`, `setLine`, `setPolicy`; v1 refuses `cancelConstruction`, `cancelLine`, `setConstructionAllocation` with "AI plans may not cancel or reallocate existing orders; use the Construction/Industry drawer". No economy definition / no modern state -> refuse with reason. Real costs are charged at the next ledger tick; `validateLedgerCommands` does the affordability checks (treasury/materials/IC).
- **Wars.** Permission `war` required. Each `{ target }` resolves to a real polity (not self, not friendly/allied already or co-belligerent; not already at war — already at war is a no-op note, not an error). Opens via `openWarAtOrderIssue(world, { aggressor: player, target, cause: "declare", date: gameDate, round })`, so `warOpenings` queues the timeline event and `turnWarAndPeace` calls the target's defensive allies. Preview lists "Will open war with: X".
- **`applyOperationalOrderRequests`** (used for in-skip model orders and story `unitOps`): requests are applied to `world` for the NEXT skip. Owner checks: `allowedOwners` (canonical) for orders, `warOwners` for wars and for attack/capture against a polity at peace (already-at-war attacks allowed with `allowedOwners`), `raiseOwners` for raises. `allowedOwners` for a normal skip = all non-player polities + `player` if `delegation.troops`; `warOwners` = non-player polities + `player` if `delegation.war`; `raiseOwners` = non-player polities + `player` if `delegation.raising`; `replaceManualOwners` = `[player]` only if `delegation.replaceManual`. For the player's units, an existing pending order with origin `player`/missing is refused unless `replaceManualOwners` includes the player; existing AI-origin pending orders are replaced. For AI-owned units, any existing AI-origin order is replaced; a `player` origin is refused. Owner of an order: match the unit's owner; `owner` may be omitted for orders (taken from the unit), required for raise/war. Return refusals with reasons; never throw on bad input. Origin set to `origin` for all order entries (for story unitOps also `"model"`).
- Unsupported/forbidden facts are reported, not silently dropped; apply only when `world` is a plain object and never mutate the input world.
- Tests (`src/runtime/strategicCommand.test.js`): manual precedence, replaceManual, war permission, raises cost manpower, construction validation/refusal/append + default-off, plan with no economy, malformed plan/requests, origin marking, deterministic idempotence, owner scoping for AI requests, forbidden constructions.

### 3.6 `src/runtime/coalitionPolicy.js` (war-coalition owner)

```js
export const WAR_POLICY = Object.freeze({ minRelation: -20, minScore: 8, minRatio: 1.25, playerTargetPenalty: 15, ... });
export const relationScoreOf = (world, a, b) => number | null;   // null when no relation data
export const landPowerOf = (world, polity, { excludeWarWith = null } = {}) => number; // land formations weighted by strength/echelon/readiness + garrison
export const defensiveCoalitionOf = (world, target) => [{ name, weight, likely, relation, via }];
export const evaluateWarDeclaration = (world, { aggressor, target, date = "", round = 0 } = {}) => ({
  aggressor, target, eligible, declare, score, relation,
  attackerStrength, defenderStrength, coalitionRisk,
  defenders, allies, weariness, existingWars, reason,
});
```

Policy requirements (tune thresholds, keep deterministic):

- `eligible` false when: no relation record between the pair (Tiny Planet stays a sandbox), already at war, same polity, friendly/allied/co-belligerent (use existing `areFriendly`, `defendersOf`, agreement helpers; never attack an ally), aggressor already has an active war (one offensive war at a time), or target is a defensive ally of the aggressor.
- `relationScoreOf` returns the bilateral score from `world.relations` (`{ a, b, score }`, scale -100..100; inspect `normalizeWorldRelation` in gameState.js for exact field names).
- `defenders`: target itself plus `defendersOf(world, target)` (active agreements/alliances), with `likely` from the existing honour heuristic (relation to target, weariness); coalition weight = target power + sum of likely defenders' power.
- `attackerStrength`: aggressor's land power, discounted for its existing wars and weariness; `allies`: `defendersOf(world, aggressor)` (they do not join an offensive war, but deter third parties; report them).
- `declare` true only when `eligible`, `relation <= minRelation`, `attackerStrength >= defenderStrength * minRatio`, `coalitionRisk` acceptable, and `score >= minScore` (score = expected gain - risk; penalize the human player as target by `playerTargetPenalty`). `reason` explains in one line.
- `turnWarAndPeace` (same owner) change: expose `opened` war IDs from `baseWorld.warOpenings` in `began` so engine-opened wars call allies. `callsForTurn` must not duplicate a call for the same war on retries; test AI ally joins vs breaks, human ally gets a call, no repeated calls, war-ledger-opened wars still work. Keep `openWarAtOrderIssue` as the single opener; LEAD updates its cause text.
- Tests: `src/runtime/coalitionPolicy.test.js` and war/calls tests (existing warAndPeace/alliances tests must stay green; add new ones).

### 3.7 `src/runtime/operationalStaff.js` (operational-staff owner)

```js
export const planOperationalStaff = (world, {
  player = "", gameDate = "", round = 0, elapsedDays = 0, fromDate = "", toDate = "", seed = "",
  declareWars = true, raise = true,
  maxOrdersPerPolity = 24, maxRaisesPerPolity = 1,
} = {}) => ({ world, orders, wars, raises, notes });
```

- Pure/deterministic; never throws on a malformed world; never mutates input; ordering stable (sort polities, units by id).
- Never orders the player's formations (`player` is excluded from staff orders). AI nation = every polity in the world (from `world.units`, `world.polities`/`world.polityOverrides`, key settlements, supply state) other than the player.
- Orders, for each non-player polity's land manoeuvre formations (skip naval/air) that have NO pending order (existing player/model/staff order stands):
  - if combat-ineffective / very low readiness or supply: Withdraw (if engaged/contact) or Hold/stand down;
  - if at war: Capture a capturable hostile key/site (prefer nearest undefended; avoid heavily garrisoned/strongly covered sites unless strong enough), Attack a weaker adjacent/enemy formation in reach, Move toward the nearest enemy key/site or threat when out of reach; defend own key under threat; Hold when appropriate;
  - if not at war: stay on station (no order) except a defensive move toward a hostile formation/key on its own territory near a border? Keep conservative: no movement when no war and no threat.
  - Use `applyUnitMoveOrder` / `applyUnitAttackOrder` / `applyUnitCaptureOrder` / `applyUnitWithdrawOrder` / `applyUnitHoldOrder` with `player: owner` (acting owner) and `origin: "staff"`, `confirmed: true` for attacks/captures (the staff's war policy decides wars; if not permitted to declare, only attack/capture when already at war with the target's owner). `applyUnitAttackOrder` needs `targetUnitId`/`targetId`; `applyUnitCaptureOrder` needs a capturable `targetId`; move needs `toLng`/`toLat` or a target coordinate helper. Record each attempt `{ owner, unitId, unitName, kind, targetId?, ok, error?, reason }`.
  - `orders` array includes attempts (ok true/false); refusals noted.
- Wars: when `declareWars` and `round >= 2` and `elapsedDays > 0` and the world has relation data: evaluate each non-player polity with no active war against every other polity except the player? Include the player as a possible target (policy penalizes it), excluding itself/allies. Pick the best candidate where `evaluateWarDeclaration(...).declare` is true; declare via `openWarAtOrderIssue(world, { aggressor, target, cause: "declaration", date: gameDate, round })` and record `{ aggressor, target, warId, ok, score, reason }`. At most 1 new war per polity per skip. Do not declare if the aggressor has an active war. Rely on `evaluateWarDeclaration` for Tiny Planet (no relations -> no declarations). `world.wars`/`warOpenings` updated in the returned world.
- Raises/reinforcements: when `raise` and the polity is at war (or was attacked) and has a controlled key settlement: use `raiseFormation(world, { owner, player: owner, cityId, echelon: "battalion", maneuverClass: "infantry"|"armor" (choose affordable/era-appropriate), name, round })` while manpower/supply allow; at most `maxRaisesPerPolity` per skip; prefer a safe owned key (not adjacent to an enemy formation if avoidable). Optionally `reinforceFormation` a depleted formation (< 60 strength) when manpower is plentiful. Record `{ owner, kind, unitId?, unitName?, cityId?, cost?, ok, error? }`. Must pay manpower (raiseFormation does).
- `warOpenings` created by the staff are consumed by `resolveOperationalTurn` (OP_WAR_OPEN events) and detected by `turnWarAndPeace` (`began`) for calls-to-arms.
- Tests (`src/runtime/operationalStaff.test.js`): AI at war captures nearest undefended key, attacks weaker enemy, withdraws when routed, does not move/raise when no war, respects existing pending orders, never orders player's formations, Tiny Planet no wars, round-1 no wars, declaration only with low relations + weaker target, raises pay manpower via raiseFormation, no player formation ever touched, deterministic output, malformed worlds safe, and a 500-unit x 30-day performance sanity check (planning should stay well under ~150 ms).

## 4. Prompt and schema changes (ai-prompt-schema owner)

Files owned: `src/Game/AI/operationalPrompt.js`, `src/Game/AI/operationalOrderLines.js` (new), `src/Game/AI/strategicCommandPrompt.js` (new), `src/Game/AI/gameplaySchemas.js`, `src/Game/AI/gameplayPrompts.js`, `src/Game/AI/defaultPrompts.json`, `src/Game/AI/providerConfig.js`, `src/Game/AI/contextDiagnostics.js`, `src/Game/AI/promptGuidance.js` (only if required by task registration), plus tests `src/Game/AI/operationalOrders.test.js`, `src/Game/AI/strategicCommandSchema.test.js` and updates to existing prompt tests.

Deliverables:

1. **`operationalPrompt.js`**:
   - Extend `buildOperationalPromptBlock(world, { player, operational, forecast, maxChars })`: when `forecast` is present, render a `[Engine Report - Already Resolved]` section: engine events (title + short description, up to N), staff actions (orders/wars/raises that happened), post-operational report (`buildOperationalReport(forecastWorld...)` or a report text passed in `forecast.report`), and the rule: "These outcomes are already on the record. Write reports/events consistent with them; do not move land formations or change control yourself; your orders apply to the NEXT period." Include explicit note that the engine-only skip would resolve the same way. Keep `maxChars` bounded.
   - Add `buildOperationalOrdersPromptBlock({ world, game, player, delegation, maxChars })`: explains the `operationalOrders` field, line format, which formations are available (AI nations always: list each AI belligerent's/land formations' id, name, owner, location, strength/readiness, current order; the player's formations only when `delegation.troops` with the player's directive), war/raise rules (AI may declare war only when the policy case is real; raises cost manpower), manual precedence, and that orders are for the NEXT skip. Only include in operational worlds.
   - Keep the existing Stage 3 `[Operational Control]` rules and report fields.
2. **`operationalOrderLines.js`**: `decodeOperationalOrders(value)` -> `{ requests, rejected }`; `formatOperationalOrderLine(request)` for tests/prompts; bounded.
3. **`strategicCommandPrompt.js`**: `buildStrategicCommandPromptBlock({ world, game, player, message, command, maxChars })` (state + rules; use real state and `constructionModel`/engine helpers safely, bounded, no throws) and `fallbackStrategicCommandReply(message)`.
4. **`gameplaySchemas.js`**:
   - Register `strategicCommand` in `GAMEPLAY_SCHEMAS`, `GAMEPLAY_TOOLS`, validator maps/required fields as needed; add `STRATEGIC_COMMAND_SCHEMA` + `STRATEGIC_COMMAND_TOOL` + validator (reply non-empty, mode enum, plan shape when mode plan).
   - Jump answer schema: add `operationalOrders` text field (jumpForward and autoJumpForward use the same schema; check `JUMP_ANSWER_CHECKED_SCHEMA` and JSON-schema mode copies too). Do not make it required (older/other callers). Add to prompt docs there as needed.
   - `unitOpSchema`: allow `attack` and `capture` ops beside `move` (optional target fields) for the story unitOps channel; keep `spawn`/`strength`/`remove` for existing paths (GM/fronts-on); the lead routes land ops in operational worlds.
5. **`gameplayPrompts.js` / `defaultPrompts.json`**: add `strategicCommand` prompt (static contract: role, state block comes in the user message, plan rules, permissions, war and construction rules, no execution by the model). Add `PROMPT_SECTION_DEFINITIONS` entry. Update the jump prompt rules for operational worlds (engine-first report, `operationalOrders` for next skip, story `unitOps` on land are converted to next-skip orders not direct movement, spawn only GM/scenario, no land strength/remove edits). Keep prompt passage counts consistent; coordinate with notice-docs/catalog.
6. **`providerConfig.js`** (task list entry `strategicCommand`, Player group, mid/high-tier hint) and **`contextDiagnostics.js`** (profile, e.g. ADVISOR or WORLD_SIMULATION).
7. Tests: decoder round-trips/invalid lines, prompt blocks contain engine report/orders rules/delegation gating, schema accepts/rejects plans, new task registered in every table (`GAMEPLAY_SCHEMAS`, `GAMEPLAY_TOOLS`, prompt defaults, providerConfig, diagnostics).
8. **Coordinate:** `nativeUnitDirector.js` + `gameplaySchemas.js` unitOps schema overlap; unit-director owns `nativeUnitDirector.js`, ai-prompt-schema owns `gameplaySchemas.js`. Keep the unitOps schema addition minimal (spawn/move/attack/capture branches) so existing tests accept it.

## 5. Unit director / story unitOps (unit-director owner)

Files owned: `src/Game/AI/nativeUnitDirector.js`, new `src/Game/AI/operationalUnitOps.js`, tests `src/Game/AI/operationalUnitOps.test.js`, updates to existing `nativeUnitDirector` tests.

- `nativeUnitDirector.js`: remove the `attack` and `capture` rejections (AI can issue these ops; in operational worlds they become next-skip orders via the bridge). Keep validation of targets/ownership. `spawn` must not be freely allowed for normal AI/narrative: when the director is used in an operational story path, `spawn` ops for land formations are dropped (GM console/scenario commands have their own path and must still work). Do not globally break the fronts-on legacy path: gate the stricter behaviour on the operational world context if needed, or expose it via the helper below so the lead can use it.
- `operationalUnitOps.js`:
  ```js
  export const isOperationalLandUnit = (unit) => boolean; // land manoeuvre formation (not naval/air)
  export const splitStoryUnitOps = (ops, world, { allowSpawn = false } = {}) => ({
    apply: [ops],          // ops that keep the normal impact application (non-land units, marker-free ops)
    requests: [{ type: "order", owner, unitId, kind, targetId?, targetUnitId?, toLng?, toLat?, targetLabel?, reason? }],
    dropped: [{ op, reason }],
  });
  export const sanitizeOperationalStoryOps = (ops, world, { allowSpawn = false } = {}) => ops; // filtered ops for direct application
  ```
  Land `move` -> order request `kind: "move"` (toLng/toLat/targetLabel). Land `attack` -> `kind: "attack"` with target unit id/name resolved if possible (`targetUnitId`/`targetId`); land `capture` -> `kind: "capture"` with target id (site/key). Land `spawn` -> dropped ("spawn is reserved for the GM console/scenario commands; raise through raiseFormation") unless `allowSpawn`. Land `strength`/`remove` -> dropped ("the land engine owns losses and removals"). Non-land ops pass through unchanged. Never throws on malformed ops.
  Also expose `gmOperationalStoryOps(ops)` or an `allowSpawn: true` option so the GM path can keep spawns; document the GM call site (lead wires GM path to bypass the split).
- Tests: conversion of each op, owner resolution, missing/unknown unit dropped, non-land untouched, spawn/strength/remove restricted, GM allowSpawn, director accepts attack/capture and reports why not when target invalid, existing director tests updated (old "never issues attack/capture" assertions).

## 6. Actions panel AI Command UI (actions-ui owner)

Files owned: `src/Game/GameUI/actions.jsx`, new `src/Game/GameUI/aiCommand.jsx`/`aiCommandModel.js` (pure display helpers), `src/runtime/playerCommand.js` (new), `src/Game/AI/gameplayLazy.js` (add two wrappers), `src/Game/GameUI/construction.jsx`/`industry.jsx` origin tags if straightforward, `src/Game/Selection/Units.jsx` AI-order origin badge (small), plus tests `src/runtime/playerCommand.test.js`, `src/Game/GameUI/aiCommandModel.test.js` and any existing actions UI tests that need updates.

Requirements:

1. **AI Command section in the Actions panel** (same panel as standing goal/actions/projects). It must be obvious, compact and mobile-friendly (existing styling patterns in actions.jsx):
   - **Directive** (standing): textarea ("General direction for your forces and economy, e.g. 'Take Wellington and hold the coast; build up the economy'"), Save/Clear, persisted to `world.playerCommand.directive` with `withPlayerCommand`. Copy states it steers delegated skips; it is not itself an order.
   - **Ask or direct**: text input + Send button. Placeholder e.g. `Ask or direct, e.g. "What should we build?" or "Build up the economy"`. Calls `requestStrategicCommand({ message })` via lazy wrapper; disabled while running/sending; shows spinner/state; errors shown as text.
   - **Reply**: the model's `reply` text.
   - **Plan preview** (when `plan` present): title/summary; grouped lines for troops (unit name/id, kind, target label/id), raises (with manpower cost when known), construction/industry commands (type + polity + region/site/product/cost details), wars with an explicit **"Will open war with: X"** warning; notes; each line marked applicable/refused with reason if validate says so? The plan is stored in component state after request; preview shows `describeStrategicPlan` lines. On Execute call `executeStrategicCommandPlan({ plan, permissions, replaceManual })`; show applied/refused results and keep the reply; clear plan after execution; refresh world/units state (the handler writes world; UI should re-read runtime state / dispatch refresh like other world actions).
   - **Permission toggles** for the plan: Troops (default on), Raising (default on), Construction & industry (default off, labelled with real-cost warning), Replace my manual orders (default off), War declarations (default on; off refuses war entries). Plus **standing delegation** switches saved to `world.playerCommand.delegation`: "Let AI order my un-ordered formations on skips" (troops), "Let AI replace my manual orders" (replaceManual), "Let AI raise/reinforce for me" (raising), "Let AI declare war for me" (war), and construction permission (used for plans; in-skip construction is not issued in v1). Manual precedence note always visible: "Your manual orders always win."
   - Dismiss button clears the plan/reply state.
2. **Origin visibility**: in `Units.jsx` (unit card pending order display) show "AI order" (and maybe kind/label) when `order.origin` is `ai-command`, `model`, or `staff`; in construction/industry queued order rows show an `AI` tag when `order.origin === "ai-command"`. Keep the existing "Request orders" box working; optionally add a one-line hint "For real engine orders use AI Command in the Actions panel." Do not break existing unit card tests.
3. **Writes**: `playerCommand.js` helpers; saving directive/delegation via `mutateWorldState` or the same `writeWorldState` pattern as the standing goal, with `oh:world-updated` dispatch (match existing actions.jsx/unitsController patterns). `executeStrategicCommandPlan` is implemented by the lead in gameplay.js; it reads the world, applies the bridge, writes and dispatches; the UI should not write plan outcomes itself.
4. **Strings**: every new user-facing string goes into `analysis/stage4-strings-ui.json` as a JSON array of English strings (for notice-docs to add to the catalog additively). Match the existing `uiString`/plain-string conventions in actions.jsx. Do not regenerate language packs.
5. Tests: pure `playerCommand` normalize/with helpers; `aiCommandModel` plan line formatting/toggles default logic; any existing UI tests affected. Browser evidence is QA's job, but keep stable `data-testid`/aria labels for QA: `ai-command`, `ai-command-input`, `ai-command-send`, `ai-command-reply`, `ai-command-plan`, `ai-command-execute`, `ai-command-dismiss`, `ai-command-toggle-<permission>`, `ai-command-delegate-<key>`.

## 7. Lead work (gameplay.js, gameState.js, unitMapOrders.js, unitCombat.js)

- Add `world.playerCommand` default + normalizer in `gameState.js` (import `normalizePlayerCommand` from `runtime/playerCommand.js`; watch for import cycles: playerCommand.js must stay import-free/pure like playerGoal.js).
- Add `origin` to order builders and `normalizePendingUnitOrders`; accept `origin` option; default player.
- `gameplay.js`:
  - operational forecast before prompt in `simulateTimelineJump`; pass `operationalForecast` into jump variables; `buildJumpLiveState` calls the extended prompt block and orders block.
  - apply: operational forecast first; impacts applied on top of forecast world; operational engine events inserted; story land unitOps split (`splitStoryUnitOps`) and applied as next-skip requests after operational; `result.operationalOrders` decoded and applied; `turnWarAndPeace` receives world/baseWorld so began includes staff wars and `baseWorld.warOpenings`; receipt/log notes.
  - engine-only path parity (same apply path; no model).
  - new exported handlers `requestStrategicCommand`, `executeStrategicCommandPlan`; prompt/schema registration is ai-prompt-schema's; `gameplay.js` `PLAYER_GROUP_TASKS` includes `strategicCommand`; `runJsonTask` call validation per task.
  - use `evaluateWarDeclaration`/staff/bridge modules per contract.
- `unitCombat.js`: war-open event text for cause `"declaration"`/`"diplomacy"`; ensure `warOpenings` queue cleared; no double events.
- Keep the 500-unit x 30-day benchmark well under 1 s (standalone ~0.2 s at `.15`; staff planning adds a little).

## 8. Acceptance gates (QA owner, with lead)

- Full `npm test`: all existing tests green plus new Stage 4 suites; performance gate still passes (~<1 s for 500 units x 30 days).
- Independent `src/runtime/stage4Acceptance.test.js` covering at least:
  - operational forecast-before-story determinism: same base world & orders -> engine-only run and AI-driven (mocked model) run have identical post-operational world (land units, supply, control) and engine events; model orders land only in the next skip; story direct land moves/spawn/strength/remove do not alter the engine outcome;
  - AI staff: moves, attacks, captures, holds/withdraws, raises via raiseFormation; never touches the player's formations; engine-only AI nation acts on its own;
  - war/coalition: AI declares only when policy says so (low relation, weaker target, coalition accounted), never an ally, no turn-1/Tiny Planet wars; engine-opened war (player order at peace and staff declaration) calls defensive allies; AI ally joins/breaks, human ally gets the call; no duplicate calls;
  - manual precedence: manual order wins, AI cannot replace without permission, replaceManual allows, manual order replaces AI pending order, origin preserved through save/normalize; plan construction default off; AI construction cannot cancel manual orders;
  - Actions plan execution: troops/raising/construction/war applied with real effects (manpower debited, pendingOrders appended, war opened, warOpenings queued); refusals returned with reasons; malformed plans safe; no write when nothing applied;
  - spawn restriction: story spawn for land dropped in operational worlds, raiseFormation path pays manpower, GM path still allowed;
  - save round-trip: playerCommand, order origins, pending construction origin, staff/model orders persist and normalize.
- Scenario verification: Emutopia baseline 62 checks -> add Stage 4 checks (AI staff moves/captures/war/calls, Actions plan?), Tiny Planet baseline 40 -> add checks (engine-only AI moves/fights, manual precedence, forecast parity). Keep all previous checks passing. `--verify-only --ui` should pass.
- Real-browser evidence (isolated port, temp data dir, never 3022 or `analysis/emutopia-data`): Actions panel AI Command advice -> reply; command -> plan preview -> Execute -> world changes (orders queued, construction in queued list, war opened); AI-origin badge on a unit card; engine-only Tiny Planet skip where AI formations move under staff orders; Emutopia skip with AI staff actions/war; mobile shot of the AI Command section. No console errors, no real AI requests (use a mock/fixture provider or fallback as previous evidence did). Report JSON + screenshots in `analysis/stage4-command-ui/`.
- Notice evidence: new major notice (never reuse a shipped id) in a new/updated theme, `?updateNotice=<id>` full app screenshots, report, 0 errors.
- Catalog: additive only (never regenerate from scratch; `build-catalog.mjs`'s extractor skips `src/Game/AI/`, which drops legacy strings). Union new prompt/UI strings into `public/lang/catalog-en.json`; keep language packages >= 93.3% coverage (not regenerated).

## 9. Notice / docs / release (notice-docs owner, with lead)

- New major update notice (e.g. id `2026-12-ai-command` or similar, check existing notice ids and never reuse) covering: AI nations act on their own; wars and allies; AI Command in the Actions panel (ask, plan, confirm, execute); manual orders always win; engine-first reports; raiseFormation/spawn boundary. Use a distinctive theme (check existing themes; a new one is expected like Stage 3's Charter) and add notice evidence.
- Docs: README (features, test counts, scenario verification, live games), `docs/game-ui.md` (Actions AI Command, origin badges, delegation), `docs/game-map.md` (AI orders/captures markers if any), `docs/world-state.md` (`playerCommand`, order origin, operational forecast/next-skip orders, warOpenings/calls), scenario READMEs and verification descriptions, `analysis/stage4-update.md` (hand-off record), `analysis/release-v2.5.6-open-megalomania.16.md` (release notes/GitHub body - final numbers after QA).
- Catalog additive merge of all Stage 4 strings from `analysis/stage4-strings-*.json` + extractor additions; prompts catalog adds the new `strategicCommand` passage and updated passages (verify prompt counts tests).
- Keep docs UTF-8 clean (no mojibake markers `Ã|â€|â†|Â`; verify with Node). Do not write with PowerShell here-strings that double-encode; use the write/edit tools or Node scripts.
- Lead handles final commit/tag/release/live server/fresh `.16` games.

## 10. Workflow and coordination

- Shared tasks on the team board: claim your task (`team_task_update` action claim with the current revision), keep it in_progress until your deliverables and tests are green, then complete it. Write scopes are advisory; stay inside your owned files. Message the lead (`send_message` agent `lead`) early with interface issues or when a dependency from another owner is missing; do not edit another owner's files.
- Start by reading this contract and the relevant module + existing tests. Reuse existing helpers and conventions; do not regenerate catalogs or language packs.
- Run `node --test <your test files>` as you go. Do not run the full `npm test` concurrently with other heavy work unless asked; the lead runs the final full suite.
- Never touch `analysis/emutopia-data`, port 3022, or commit/rebuild the release. Do not run `npm run build` unless asked by the lead.
- New user-facing strings: collect them in `analysis/stage4-strings-<owner>.json` (JSON array) and mention the file when you complete.
- When done: report files changed, tests run + results, public exports/signatures as implemented, and any known limits or follow-ups.
