<!-- Open Megalomania — modified fork of Open Historia, 2026-12-29. Licensed AGPL-3.0-or-later; see LICENSE. -->

# Open Historia: System Analysis for a Personal Fork

> **Open Megalomania fork document (modified 2026-12-29).** Part of a modified fork of Open Historia. The entire modified work is licensed under AGPL-3.0-or-later; see [LICENSE](../LICENSE).

**Snapshot:** `main` at commit `85fb7d1fe2dbdb42a803511e9cd83143428ba17c` (2026-12-20), version 2.5.6.
**Clone:** `open-historia/` in this workspace, clean and unmodified.
**Method:** architecture docs plus source inspection across the AI loop, world state, runtime/storage, editor, map/UI, and the default scenario seed. Four parallel read-only code reviews were reconciled against source. No dependencies were installed and no application build was run; the map binaries are not present yet.

## 1. Executive read

1. **This is not one game file with a chatbot bolted on.** It is a 419k-line production codebase (plus about 990 test modules, roughly 153k lines) with a real multi-system problem: map, scenario editor, persistence, migration, replay, rollback, localization, provider transport, schema validation, and structured play all already exist.
2. **The simulation is a hybrid.** Language models author events, policy choices, magnitudes, and prose. Native code owns the ledgers, legality checks, movement, land/sea war resolution, some demography/fiscal consequences, and atomic persistence. The official wiki says plainly: **“There is no treasury… the economy is a description, not a bank account.”** That is the biggest gap relative to your goal.
3. **A time skip is one folded request.** The request asks for events and their own consequences, the Projects board changes, agent reports, and sometimes a history fold. A local model therefore only needs to produce one valid structured answer per period, not a chain of agent calls.
4. **The game already has unusually good tuning seams:** scenario feature switches, numeric world direction (pace, world share, territory tempo, priority rules, scripted events), editable prompt guidance, difficulty profiles with real combat modifiers, scenario-defined Statistics sheets, and a Game Master/cheat layer that can break rules explicitly.
5. **The fork should be additive.** The 21.6k-line `gameplay.js` and several 100k–380k-character UI files are hot spots. Put new rules in pure, tested modules and attach them at a few narrow turn/state/UI seams.
6. **A hard economy layer is a genuine new engine, not a prompt edit.** Production, stocks, budgets, currencies, and bottlenecks need authoritative state, a deterministic tick, validation, UI, migration, and tests. This is the part worth forking deeply for.

## 2. What the thing is

Open Historia is an AI-driven grand-strategy sandbox on a world map. A **scenario** is an immutable authored starting position (map, polities, opening state, prompts, rules, assets). A **game** is a mutable playthrough copied from a scenario. The player queues orders in natural language, skips time, and receives a timeline of events plus map changes. Diplomacy, advisor chat, interactive scenes, the Game Master, Projects, espionage, war, domestic politics, and Statistics sit around that loop.

### Runtime variants

| Variant | Client | `/api` backend | Storage | Notes |
|---|---|---|---|---|
| Source/local server | `dist/` from `npm run build` | Express 5, `server/server.js` | Files under `DATA_DIR` | What a personal desktop/source fork should use first. Supports local relay and Agent queue. |
| Desktop app | Same client in Electron | Express in-process | Electron user-data directory | Adds packaging, updates, native speech, Discord presence. |
| Web | `VITE_OH_WEB` build | In-page IndexedDB fake backend | Browser IndexedDB | No server; saves are origin-scoped. |
| Android | Web build in Capacitor | IndexedDB | APK + WebView storage | Extra native bridge and build tooling. |

The client always calls the same `/api/*` contract. That separation is useful: a personal fork can stay a local server app and ignore Electron/Android packaging until the mechanics are settled.

### One turn, simplified

```text
UI queues an order (actions.json, status = planned)
        |
        v
simulateTimelineJump() reads the whole game bundle
        |
        +--> build prompt context (focus-ranked, budgeted, history tiers)
        +--> forecast the land war for the period (native engine, before the prompt)
        |
        v
runJsonTask("jumpForward"/"autoJumpForward")
   prompt + tool schema -> provider -> parse -> schema -> world-aware validation
   (salvage in place; usually one provider request; deterministic fallback only if unusable)
        |
        v
finishTimelineJump() -> applySimulationResult()
   dedupe/screen/curate candidates -> native fronts, impacts, ledgers, projects, agents
   -> rollback snapshot -> atomic write of actions/events/game/colors/world (+chats)
        |
        v
UI/map update
```

Important source anchors:

- `src/Game/AI/gameplay.js:18346` `simulateTimelineJump`; `:18402-18427` pre-forecasts fronts and puts the result into prompt variables.
- `src/Game/AI/gameplay.js:16777` `runJumpSegments`; `:17063` calls the model task.
- `src/Game/AI/gameplay.js:9262` `applySimulationResult`; `:10731-10785` snapshot then canonical commit.
- `src/Game/AI/requestBudget.js:32-51` caps; `docs/ai-overview.md:471-495` folded skip.
- `src/Game/AI/gameplay.js:3911` task prompt assembly; `:4059-4878` provider attempt, validation, salvage, fallback.

### AI layer in more detail

- Providers: Gemini, OpenAI, Anthropic, OpenAI-compatible (Ollama, LM Studio, llama.cpp, gateways), Anthropic-compatible, and a local Agent queue. Config lives in browser `localStorage`; requests go browser-direct unless a local server relay is used.
- The Fallback list tries entries in order, marks failures, and can route different tasks to different models. That can be exploited later to send expensive narrative/policy work to a frontier model and routine summaries to a local model.
- Prompts are mostly fixed technical templates with editable **guidance passages**. Scenarios and games store only guidance edits, so upstream prompt changes still flow through.
- Structured tasks use provider tool/function calling where available and a structured-output ladder/JSON salvage otherwise. The folded jump contract is large; `FOLDED_SKIP_SCHEMA_BUDGET` is 30,400 characters and optional riders can be dropped to fit.
- Every provider HTTP response counts against the request ledger. Saving mode: one skip normally one request, hard cap 3, 500/day display default. “No request limit” mode: lookup function rounds up to 6, cap 8 per skip. Background work is capped at 30/day except idle diplomacy.
- Secrecy/knowledge is implemented through audience-scoped readers (`viewAsSeen`, `audience`, chat visibility), but this is spread across the call sites; any new AI-facing feature must explicitly use those helpers.

### World model and canonical state

`world.json` is the aggregate. It contains, among many other fields:

- **Territory:** ownership overrides, legal sovereignty overrides, claimants, polity renames/colors, groups and group areas, region types.
- **Diplomacy and war:** `wars`, `relations`, `agreements`, `puppets`, `storylines`, battlefields, transports, blockades, war weariness/resources, peace offers, reparations.
- **Domestic politics:** `politicalActors`, `politicalSimulation`, institutions, power status.
- **Forces and effort:** units, standing orders, markers/structures, projects, air strikes, fronts.
- **Information:** spies, encrypted intercepts, reports, reputation, intelligence.
- **History:** events, simulation history, consolidated history, canon facts, prompt snapshots.
- **Statistics:** `countryStats` (AI-generated sheets, later AI-patched) and compact history samples.

A critical invariant: `WORLD_DEFAULTS` is spread into the normalizer's return, but **new fields must also be explicitly returned or normalized** (`src/runtime/gameState.js:4627-4629` calls this “the documented new-world-field trap”). New scenario world fields also need mirroring in `TEMPLATE_WORLD_OVERRIDE_KEYS` in both `server/libraryStore.js` and `src/runtime/web/storeConstants.js` so new games inherit them.

### What is genuinely rule-driven

| System | Native code decides | LLM decides or proposes |
|---|---|---|
| Land war | Forecast/fronts, movement, supply, combat, captures | Narrative, orders, war aims |
| Naval war | Fleet combat, blockade, sinking, commissioning | Narrative, strategy |
| Unit movement | Speed/time caps; excess becomes a standing order | Destination/intent |
| War/diplomacy ledgers | Legal state transitions, binding combat to active wars, puppet constraints | When and how nations act |
| Espionage | Seeded rolls, caps, detection/capture; results exist before the skip prompt | Narrative and target intent |
| Domestic background | Monthly pressure/response/disposition ticks, bounded per advance | Party/office changes and narrative |
| War accounting | Manpower/population, blockade GDP damage, funding calculations | Stats changes in general |
| Production/resources | Not modelled as a stock-flow system | Everything |
| Projects | Caps, dates, completion latch, effect release | Starting, progress, milestones |
| Economy/currency | Arithmetic from AI-written figures; no spendable treasury | All figures and changes |

The game is therefore best understood as **an LLM policy layer over a partially deterministic world**, not a simulation with an LLM narrator. A hard economy should follow the front-engine pattern: compute first, tell the model, let the model narrate/decide within the computed facts, validate commands, then commit.

### State writes, concurrency, restore points

- Canonical writes use a promise queue, re-read the six documents, and commit through one canonical transaction: desktop uses a recovery journal and atomic per-file replacement; web uses one IndexedDB transaction.
- Restore points snapshots include game/world/events/actions/chats/colors and turn journals, bounded to 12 or 384 MiB.
- A residual risk (verified statically, not dynamically): the turn commit checks `expectedGameId` but not a generation/revision, so two tabs/processes running turns on the same campaign could let the last commit win. A deep fork should add a revision precondition or single-writer lease before relying on the new simulation for long sessions.

## 3. Authoring, content, and tuning surfaces

### Scenario and map authoring

- In-game Scenario Editor/Workshop covers overview, world, pre-history, fronts, politics, stats, features, prompts, assets, music, languages, and bundles.
- Map Editor (OpenLayers) edits regions, owners, cities/features, starting units, flags, tags, region types, war geography, backgrounds, projection; it can “Apply & Play” or export a map seed/JSON.
- Scenario bundle schema is `open-historia-scenario-bundle/2`: `{ scenario, data, assets }`. JSON assets are JSON, binaries base64; client ZIP exporter moves large assets to real zip entries. Legacy format-1 bundles import; `/3` is rejected and version is ignored. Authoring locally works without the hub or any AI.
- New games copy a whitelist of world template keys, then become mutable. Scenario edits can reach games for fields they never override.

### Built-in feature switches (`server/gameFeatures.js`)

- Espionage
- Groups
- Wars: land fronts, air, navies, rail/sea/air transport
- Social media (Rostra)
- Idle diplomacy, with a cadence setting
- Pre-game history generation
- **World direction:** event pace 40–250%, world's share 0–80%, priority rules (2400 chars), scripted dated events with conditions/chance/outcomes, territory tempo 0–60 regions/30 days
- **Player focus:** World first / Balanced / Focused / Spotlight

This registry is automatically rendered in both scenario and game editors and is the natural place to add `economyMode`, `hardLedger`, and sandbox modifiers.

### Prompt and difficulty tuning

- `src/Game/AI/defaultPrompts.json` + `promptGuidance.js` exposes help/tone/role passages; technical placeholders and output contracts are not editable.
- Difficulty levels (Very Easy through Impossible) change both the narrative directives and real combat handicap numbers. `src/runtime/difficulty.js:57-243`; `src/runtime/fronts/constants.js:483-502`; `src/Game/AI/frontPrompt.js:200-214`.
- Per-task temperatures (`sampling.js`), per-task model picks, per-connection custom request parameters, and the fallback list are already configurable.

### Statistics authoring

- `countryStats` is the canonical sheet; scenarios can ship a `stats.json` definition of sections/rows (`statIndexDefinitions.js`) and a starting `customStats` sheet.
- Custom Statistics are descriptive values generated/updated by AI. There is no formula engine and no automatic conservation/flow logic. This is useful UI scaffolding but not a basis for a real economy.

## 4. Fork strengths and risks

### Strengths

- Rich, working grand-strategy surface; no need to rebuild map, diplomacy UI, events, turns, or editor.
- Provider abstraction, fallback models, local endpoints, relay, context preflight, caching, request budget, and structured output salvage are mature.
- Scenario immutability, turn snapshots, canonical commit, and import/export are already designed for many playthroughs.
- Feature registry and world direction give a legitimate, visible way to add rules without hard-coding a fork.
- Tests are numerous and mostly pure-module unit tests; many run under bare Node.

### Costs and risks

- **Huge, fast-moving upstream.** Main is very active; alpha/beta/native branches exist. Long-lived deep forks will drift.
- **Monolithic hot spots.** `gameplay.js` (~21.6k lines), `cheats.jsx` (~384k chars), `chat.jsx` (~345k), `libraryBar.jsx` (~272k), and many source-text regression tests make broad edits brittle.
- **Dual persistence implementations.** Server and web stores mirror game/asset contracts. A new persistent asset or scenario field must be added in both; `world` reuse and scenario template-key mirroring reduce this cost.
- **Schema/migration surface.** Owner schema 2 migration, restore points, exports, IndexedDB versioning, and bundle formats are all real. Old builds cannot read new owner-keyed exports. Back up before testing legacy saves.
- **Documentation drift.** Docs are extensive but sometimes describe removed behavior or stale counts (for example, “no treasury” is accurate, but some AI task-count/prompt-size notes are not). Source is authoritative.
- **AI non-determinism and cost.** One folded skip is one request, but prompts are tens of thousands of tokens and function schema size limits can silently drop optional work. Local models need a realistic fallback path.
- **No cross-tab turn lock.** Mentioned above; fix before heavy long-form use.
- **External assets.** Map binaries come from an upstream GitHub Release; remote basemaps/search/flags and hub are optional but part of default UX. A local fork should mirror map assets or pre-populate `public/assets`.

## 5. Where a fork should attach

| Goal | Best seam | Avoid |
|---|---|---|
| New clickable game rule | Add a pure reducer/module, gate via feature registry, attach at turn forecast/apply and prompt/summary | Sprinkling conditionals through `gameplay.js` UI code |
| New persistent simulation state | `world.<module>` + explicit normalizer return; scenario world key in both template lists | New separate `/api` asset unless size/transaction needs justify touching both backends |
| Hard constraints on AI | Compute engine result before prompt; reject AI writes to engine-owned fields; expose a receipt | Trusting prompt instructions alone |
| New UI panel | New self-contained component, mounted from `GameUI/main.jsx`, subscribing to canonical world store | Expanding `libraryBar.jsx`/`settings.jsx` unless adding a field there |
| Map overlay | Child in `MapScene.jsx`, canonical layer order in `mapLayerOrder.js` | Adding a second click dispatcher in `Nations.jsx` |
| Player-facing change | Update notice in `NEW_UPDATES` and theme if major, per repository instructions | Shipping silently |

## 6. Verification performed

- Cloned at the commit above; worktree clean.
- Ran representative pure tests with no dependencies installed: **69 passed, 1 file failed to load** because `i18nCatalog.test.js` needs `@babel/parser` (expected before `npm install`).
- No build/server smoke test yet. Baseline bring-up is milestone M0 of the plan.

## 7. Bottom line

The existing code is a strong platform for a personal fork, but its economy is narrative, not operational. Your goal—“power fantasy sandbox, with an optional hard simulation of production, currency, and resource bottlenecks”—maps cleanly onto two additions the current architecture does not have:

1. **A deterministic economic/resource core** with real stocks, flows, money, prices, and shortages.
2. **A visible playstyle layer** that switches between abundant sandbox rules and constrained hard-ledger rules, and shapes AI bias without letting the model invent hard numbers.

The next document turns that into a concrete build plan.
