<!-- Open Megalomania — modified fork of Open Historia, 2026-12-29. Licensed AGPL-3.0-or-later; see LICENSE. -->

# Open Megalomania: Fork Plan

> **Open Megalomania fork document (modified 2026-12-29).** Part of a modified fork of Open Historia. The entire modified work is licensed under AGPL-3.0-or-later; see [LICENSE](../LICENSE).

## 0. Confirmed direction (2026-12-29)

- **World generation flagship:** polish the existing Azgaar Fantasy Map Generator integration and the shared economy-seeding wizard first.
- **One shared pipeline:** FMG-generated, imported, and hand-authored maps all pass through `MapFacts` and the same seeding/validation flow. FMG gets the deepest polish; it does not get its own economic format.
- **Deferred:** a dedicated procedural-world generator. Revisit only if FMG's land, polity, province, or performance model becomes a real limit.
- **Still required:** the economy core stays map-agnostic and is tested on a synthetic non-Earth Freeform map before depending on Earth-like assumptions.
- **No localStorage key phase:** the fork never stores API keys in browser `localStorage`, not even temporarily during bring-up. Keyless llama.cpp or a stub provider is used for baseline testing; the server-side secret broker is the first fork patch and must exist before any real cloud key is entered.

## 1. Direction

**Target from the user:** a **power-fantasy sandbox** by default, but able to run a more serious world simulation with **hard variables**—real production, money/currency, inventories, and resource bottlenecks. AI access should work with **both frontier models and local llama.cpp**.

This is intentionally a deep fork: the current game has no treasury, no production stock-flow model, and AI-generated economic statistics. Those are exactly the systems worth replacing with a constrained, inspectable engine.

**Product statement:**

> Open Megalomania is a grand-strategy sandbox where the world can run in *Sovereign* mode—player-favored, fast, abundant—or in *Hard Ledger* mode, where the same actions pass through a deterministic economy of stocks, production recipes, budgets, currencies, and bottlenecks. AI narrates and negotiates; it never invents the hard numbers.

The ledger is **extensible at runtime**: new resources, flows, capacities, currencies, and derived indices can be added by a scenario, by a preset pack, or on the fly during a game without restarting the campaign.

It is also **map-agnostic**: every economic rule reads a versioned `MapFacts` layer derived from the scenario's map, so Earth, an imported world, or a generated fantasy map use the same engine. No economic rule assumes GADM regions, modern countries, or latitude/longitude geography.

## 2. Playstyle profiles

Keep one codebase and one game loop. Make the difference a visible, scenario-settable profile with explicit numeric modifiers.

| Profile | Default use | Economy | Narrative/combat bias |
|---|---|---|---|
| **Sovereign Sandbox** | Default for this fork | `abundant`: ledger runs, but constraints are relaxed by visible multipliers (output, inputs, treasury, build time, shortage immunity) | Player-favoring directives and existing Very Easy-style combat handicap |
| **Hard Ledger** | Serious world simulation | `constrained`: shortfalls, budgets, and currency actually bind | Neutral/realistic directives; combat handicap neutral |
| **Shadow Ledger** | Calibration, curiosity, “numbers without limits” | Ledger computes honestly but does not block actions; UI labels it advisory | Neutral |
| **Custom** | Advanced | Independent difficulty, economy mode, and modifiers | Independent |

Design each profile as data, not a separate engine branch. A `worldRules` feature (or equivalent) stores the profile and overrides; the pure tick engine reads the resolved modifiers. The ledger should support four modes:

- `narrative` — legacy Open Historia behavior, no hard ledger.
- `shadow` — compute and display the hard ledger, but never block or rewrite player/AI outcomes.
- `constrained` — enforce budgets, stocks, production, and currency; engine owns the results.
- `abundant` — run the same engine with explicit sandbox modifiers; it still owns the numbers, they just stop hurting the player.

`abundant` and `constrained` share the same state, so switching between them is safe. Moving from `narrative` into a ledger mode mid-game needs a one-time bootstrap (from current `countryStats` plus explicit defaults), recorded as an engine action.

## 3. Architectural principle: numbers by engine, words by AI

Open Historia already does this for land war: it forecasts the period's fighting **before** asking the model to write the turn (`simulateTimelineJump`, `src/Game/AI/gameplay.js:18402-18427`), puts that forecast in prompt variables, then commits the result. Mirror that pattern.

```text
read bundle
  -> tick economy/ledger on a copy for the skip span   (native, deterministic)
  -> inject compact "what the ledger says" brief into the prompt
  -> frontier/local model writes events, diplomacy, narration, and optionally policy intents
  -> native validation
  -> accept allowed policy commands only
  -> commit the ledger state with the rest of the turn at one canonical transaction
```

Rules:

1. **The model cannot create money, stock, capacity, or output.** It can narrate them, request policy changes if allowed, and propose events. In `constrained` mode, numeric claims in AI event impacts that conflict with engine-owned fields are ignored and reported in the receipt.
2. **AI is optional for the core loop.** The deterministic engine advances the economy and emits engine facts/events without calling a model. A local model can then narrate or simply be absent; the game remains playable.
3. **One request per turn remains the budget.** The economy adds no AI requests. It adds a bounded summary to the existing prompt and uses native events.
4. **Use the existing forecast/commit discipline.** Do not tick again on a held turn, retry, or rollback. Key ticks by campaign/round/date and commit the already-forecast result once, like the front engine.
5. **Upstream behavior remains reachable behind a feature flag.** New code lives in a dedicated directory and is wired through a small number of adapters.

## 4. New hard-economy core

### 4.1 Suggested module layout

```text
src/engine/economy/            # pure, import-free where possible, Node-testable
  schema.js                    # versions, definition/state validators, caps
  definitions.js               # normalize scenario economy definition
  state.js                     # normalize world.economy, migration, invariants
  tick.js                      # whole-month tick; no DOM, no fetch, no AI
  forecast.js                  # advance a copy across a skip span; merge commands
  commands.js                  # validate native policy/build/trade commands
  summary.js                   # compact prompt brief + UI projections + bottlenecks
  integrate.js                 # adapters to world/game/effects (thin)
```

Keep the core callable from plain Node and free of React/browser dependencies. Attach it to the existing turn at only the forecast, prompt-brief, apply/commit, and UI-projection seams.

### 4.2 Definitions and state

**Static definition (scenario-owned):**

- Resources/commodities: id, label, unit, storable/flowing, category.
- Sectors/industries: input recipes and output recipes, labor/capital requirements, construction cost/time.
- Countries: initial population/labor, capital, stocks, treasury, debt, currency, tax/spending policy defaults.
- Regions: natural endowments and key facilities (farmland, energy, mines, oil, industry), so ownership transfers matter.
- Trade graph/routes, tariffs, currency rules, and profile modifier defaults.

**Mutable state:** stocks, capacities, labor, finance (treasury, debt, currency, reserves/exchange rate when enabled), policies, construction queues, last flows, bottleneck records, version, and last tick date. History is compact and bounded.

**Storage decision for v1:** put the static definition in the scenario world (for example `world.economyDefinition`) and mutable state in `world.economy`. That reuses scenario copying, export/import, snapshots, and ordinary world commits. Add both keys explicitly to `normalizeWorldState`'s return and to `TEMPLATE_WORLD_OVERRIDE_KEYS` in both server and web stores. Do not create a new `/api` asset until size or sharing requirements force it; a separate asset means touching both persistence backends, bundle keys, and all export/import paths.

Keep the definition schema versioned and bounded. Treat any malformed definition as a scenario load error, not silent defaults that make numbers lie.

### 4.3 Tick model

Use a **monthly tick** with a deterministic date accumulator, matching the existing political background clock. A 30-day skip is one tick; a multi-month skip loops ticks. First version may aggregate to whole months and carry leftover days to the next turn.

Proposed order within one tick (keep it fixed and documented):

1. **Apply validated policy/queue commands** — tax/spending rates, tariffs, construction, allocation priorities.
2. **Produce** — capacity × productivity × modifiers, limited by available labor and inputs. Scarce inputs are allocated by a documented rule (essential consumption → defense → construction → exports, or scenario-defined priorities), never by the LLM.
3. **Meet demand and draw down/stock inventories** — household consumption, government demand, investment, exports. Unmet demand becomes a shortage record, not a negative stock.
4. **Trade** — flows over routes/trade agreements; war blockades reduce throughput; tariffs and embargoes apply. Currency settlement arrives in the currency milestone.
5. **Fiscal** — taxes, tariffs, spending, interest; borrow within rules or record a financing gap/default. In `constrained` mode this binds; in `abundant` mode the profile's treasury rules override the gap visibly.
6. **Invest and depreciate** — progress construction, commission new capacity, consume capital, raise productivity through explicit rules (not model fiat).
7. **Currency/external account** — once enabled: export earnings, import bills, FX reserves, exchange rate, imported-input cost pass-through, inflation.
8. **Emit a tick report** — top bottlenecks, changes, and engine events; update compact history.

Hard invariants to test: no negative stocks, resource conservation within stated losses, deterministic identical output from identical input, money arithmetic consistent, no unbounded lists, ticks idempotent for a given campaign/round/date, and no AI write path into engine-owned quantities.

### 4.4 What the hard core owns

When a ledger mode is active, the engine is authoritative for production, stockpiles, capacity, government revenue/spending/debt, hard-currency balances, exchange rates, inflation attributable to the ledger, and shortages. It projects those into the Statistics UI and prompt context. Existing `countryStats` can remain for non-economic descriptive fields (leaders, political descriptions, ratings), but AI patches to engine-owned fields must be rejected or ignored with a receipt.

Avoid a split-brain state where the Economy tab says one GDP/debt and the Ledger says another. Either replace the Economy tab in ledger modes or clearly separate “Engine ledger” from “AI assessment” views; do not silently mix them.

### 4.5 Currency scope

**Recommended sequence:**

1. **v1:** one scenario-level hard unit of account for government budgets and trade, even if each country still has a display name/symbol. This proves stocks, flows, and fiscal bottlenecks first.
2. **v2:** national currencies with exchange rates, FX reserves, and convertibility rules. Imports require foreign exchange; exports earn it; shortages can force devaluation, controls, or import cuts. The engine computes rates; the model cannot set them.

If multi-currency FX is required on day one, treat it as its own milestone before UI polish. Do not fold it into the first vertical slice.

### 4.6 Trade, regions, and war

- Region ownership should move region endowments and key facilities with the land. This is the main reason conquest matters in the hard mode.
- Trade routes can initially be a small, scenario-defined graph plus adjacency; link blockades and trade agreements where data already exists.
- Connect military funding, unit upkeep, construction, and war destruction to the ledger gradually. Do not replace the existing front-engine combat model in the first pass; feed it costs and material limits.

### 4.7 Dynamic variables, preset packs, and text queries

**Yes—both `hard` and `shadow` should be able to add variables on the fly.** They use the same variable definition and tick engine; the difference is what the engine is allowed to *enforce*, not what it can track.

#### Variable classes

| Class | Owner | Allowed to bind in hard mode? | Purpose |
|---|---|---|---|
| **Hard variable** | Engine | Yes: stock, flow, price, budget, capacity, constraint | Real production, money, resources, bottlenecks |
| **Exogenous/AI-input variable** | Declared external source, often AI-assessed | Only as an explicitly declared formula input, bounded and receipted | Public morale, investor confidence, political will, diplomatic credibility |
| **Derived/read-only variable or helper** | Engine or author formula | Never mutates state | UI readouts, prompt helpers, comparison indices, warnings |

A variable definition should carry at least: stable id, label, unit, scope (global / per polity / per region), kind (`stock`, `flow`, `derived`, `index`, `constraint`), initial value or formula, update formula, bounds, visibility, version, and provenance. Provenance records whether it came from the scenario, a preset, the player, or an AI-drafted definition, and whether the player confirmed it.

`shadow` computes all three classes and shows their values, shortages, and trends, but any `hard` variable is marked **advisory** there and cannot block an action or rewrite stats. `constrained` enforces hard variables; `abundant` runs the same definitions with the profile's relaxations. Promoting a variable from shadow to hard must pass validation and show a short "what would this constrain?" preview first.

#### Formula model

Use a small, deterministic expression language rather than arbitrary JavaScript or prompt arithmetic:

- Arithmetic, `min`, `max`, `clamp`, `round`, weighted sums, bounded lookups, and explicit date/round functions.
- Stateful recurrences through an explicit previous-tick reference, e.g. `steelStock[t+1] = clamp(steelStock[t] + steelOutput[t] - steelDemand[t], 0, steelCapacity[t])`.
- Dependency ordering and cycle detection. Non-stock dependencies must be acyclic; stocks are legal across ticks.
- Unit labels and optional conversion rules; validation rejects incompatible units.
- No network access, wall-clock time, ambient randomness, or hidden mutable globals. Any randomness must be a scenario-visible seed.
- Bounded computation: expression size, dependency depth, variables per campaign, and tick operations all have caps.

The engine must compile and test a definition against the current state and a small fixture before activating it. Numeric evaluation belongs in a worker or pure module, never in the LLM prompt.

#### Preset packs and mid-game changes

A **preset pack** is a versioned bundle of related variables, formulas, defaults, and policy templates—for example “Industrial base” (steel, coal, electricity, capacity), “War economy” (ammunition, fuel, manpower, war bonds), or “Currency board” (treasury, debt, FX reserves, exchange rate). Scenario authors ship packs; players can add, remove, or adjust them in a game.

Mid-game semantics must be explicit:

- A derived variable computes immediately from current state.
- A stock needs an explicit starting quantity, a formula-derived starting value, or a declared bootstrap rule; it starts at the current date and does not pretend to have existed earlier.
- Adding or changing a formula creates a new version at that date. Old history stays under the old version; constraints affect future ticks only, never past events.
- Disabling or removing a variable archives its definition rather than deleting history that receipts, events, or graphs may reference.
- Renames keep the stable id; a changed unit or scope is a new version requiring a preview.
- Units, conservation rules, and bottleneck identities are validated before a hard-mode definition can bind.

#### Text-based query and definition flow

The text interface has three distinct jobs; keep them separate so “asking a question” never silently changes the simulation:

1. **Inspect:** “What is my steel stock against demand?” Resolves to a deterministic read/aggregate over current state. The answer's numbers come from the engine; a model may only phrase it.
2. **Define/edit:** “Track lithium reserves: start with 5,000 tonnes, output 200/round plus 10% of capacity, warn below 1,000.” A model drafts a typed variable definition and formula; the engine validates and runs test ticks; the player previews and confirms before activation. In shadow mode, an AI-suggested variable may be auto-trialled as advisory if the player allows it; in hard mode it requires confirmation.
3. **Apply a preset/effect:** “Add a war-economy preset for twelve rounds.” Resolves to a versioned pack or policy pack with visible effects; again, preview before it can bind.

The draft is structured data, not a new hidden prompt. Models never directly write a hard variable's value; they can propose a definition, a policy command, or a bounded exogenous input. A read-only helper may be exposed to prompts using a scoped variable reference, but prompt helpers are not ledger variables and cannot enforce anything.

#### Relationship to Pax Historia

Pax Historia's public wiki documents editable **Template Helpers**—functions that compute values interpolated into prompts—and an advanced helper editor with testing and an AI-assisted edit flow ([Basic Prompt Editing](https://wiki.paxhistoria.co/wiki/Basic_Prompt_Editing), [Editing Helpers (Advanced)](https://wiki.paxhistoria.co/wiki/Editing_Helpers_(Advanced))). That is close to the *read-only/prompt-helper* class above. Our hard ledger goes further: typed, versioned state variables with a deterministic tick that can enforce bottlenecks. I did not find public documentation of Pax Historia creating authoritative economy state variables by text query, so treat that specific recollection as unverified; the capability is still worth building here.

#### Seams

- Keep built-in resources/sectors and custom variables in the same definition graph and tick path; do not hard-code a separate “custom variable” formula evaluator.
- Store custom definitions and versions with the ledger definition/state in `world`; scenario presets travel in bundles, player additions live in the game.
- The Ledger UI renders rows from definitions, not a fixed list. Adding a variable should add its chart, warnings, and optional policy controls automatically.
- AI context is generated from the same projection; no prompt-specific numbers.
- Extend the turn receipt and GM audit with `variable.added`, `variable.versionChanged`, `variable.promoted`, and `variable.archived` actions.

### 4.8 Map agnosticism: the map contract

Open Historia's existing map layer is already usable for non-Earth worlds:

- A scenario can render a **custom drawn map** from `regions.geojson` and `cities.geojson`, replacing the stock PMTiles geometry. It can use a custom image/vector background or detailed tile maps, and region IDs may be arbitrary (`reg_*`, `reg_fmg_*`).
- The editor can draw, split, merge, reshape, and paint regions; import a colour-coded province raster (for example HOI4-style BMP/PNG); bring in GeoJSON/KML/Shapefile-style backgrounds; convert between world projections; or use **Freeform** with a scale line.
- Distance-aware systems use the shared projection/distance helpers, so units, campaigns, and the war engine are not hard-coded to Web Mercator metres. Rendering happens on MapLibre on a laid-out sheet, whatever the scenario's projection.
- The embedded **Azgaar Fantasy Map Generator** (FMG v1.109, prepared copy) generates seeded land, countries, provinces, cultures, cities, and biomes. It runs in the local/desktop source build and is hidden in web/Android builds where its vendor files are absent.

For the hard ledger, extend this with one explicit **MapFacts** layer—the only interface the economy understands:

- Region id, name, current owner, region type, geometry, area and bounds.
- Land adjacency from actual shared borders (plus explicit sea/air/rail links where available), not from country names or neighbouring bounding boxes alone. Some Open Historia prompt/lookup helpers fall back to bounding-box touches when a region declares no `adjacencies`, and the FMG importer does not emit adjacency; the ledger needs a stricter logistics graph.
- Coastal/port status, city population and settlements, water/passability flags, and projection-aware distances from the existing map-measure code.
- Optional physical facts: terrain, climate/biome, elevation, land quality, and any scenario metadata. These are facts about the map, not economic assumptions baked into the engine.

**MapFacts is derived, versioned, and map-agnostic.** Store a map fingerprint/version with it; derive it once after import/generate/edit and cache it. Nothing in the ledger may reference real-world GADM ids, Earth country names, latitude/longitude assumptions, or a fixed set of geographic regions. Polity-level data should use stable polity ids (or the existing rename-aware key mechanism) so a rename is not a new economy, while region id remains the stable handle for land and facilities.

**Why this matters for gameplay:**

- Economy definitions reference stable ids and MapFacts, so the same rules work on Earth, a fictional FMG world, or a hand-drawn map.
- Regional endowments and key facilities belong to regions; conquest or occupation transfers control of those endowments with the land, while population/labor and finance follow the polity or occupation rules.
- Diplomatic and trade logic uses the map's political names and ids; cost/distance uses the map's projection and scale. Freeform maps are first-class.
- The AI is told the map's names and facts from prompt context, never assumed real-world geography.

**Map change rules:** scenario map edits do not mutate a live game, but they invalidate a scenario's derived economy definition. Compare the new map fingerprint and region ids: preserve definitions for unchanged ids, fill new regions from the selected era preset/defaults, archive removed ids, and show a "map changed—economy needs attention" diff in the Workshop before Apply & Play. Deleting or renaming a polity needs an explicit economy merge/rename/archive rule (treasury, currency, stocks, obligations) rather than silently orphaning records.

### 4.9 Map generation and economy seeding

Two generation paths should share one pipeline:

1. **Generated world (FMG):** the existing Generate drawer creates seeded terrain, polities, provinces, cities, and biomes. Extend the adapter to preserve or derive the map facts the economy needs: province/state membership, population, biome/elevation/coastal facts, and the region adjacency graph. Do not treat FMG's random names or economics as authoritative—names and starting economies are generated separately from deterministic preset rules.
2. **Imported/authored world:** a raster province map, drawn regions, or imported vector background plus regions/cities goes through the same MapFacts builder. Missing physical metadata uses declared defaults and the chosen era preset; authors can override.

Add an **economy seeding wizard** to the Scenario Workshop after the map exists:

1. Derive MapFacts and show a validation report (region count, unowned regions, adjacency/route gaps, population/city coverage).
2. Choose an **era/economic preset**—agrarian, early industrial, industrial, modern, or a custom pack—with sliders for resource abundance, trade openness, and state capacity. These are parametric tables, not AI prose.
3. The engine deterministically places baseline endowments and industries: arable land/food from land quality; energy/minerals from terrain/biome/geology-style metadata; ports and trade routes from coasts, adjacency, and cities; capacity and labor from population/urbanization; initial budgets/currencies from the preset and polity size. Every polity must start with a viable way to feed itself or a defined trade dependency; the report flags impossible seeds.
4. Optionally, the AI drafts names, lore, and resource-flavour text or proposes overrides. It does not set the underlying quantities. All outputs are previewed and validated before being saved into the scenario's economy definition.
5. Re-running the wizard never silently overwrites manual edits; show a diff and let the author accept per item. Saved definitions are keyed by stable region/polity ids and carry the map fingerprint.

This is a **map → MapFacts → era preset → economy definition** pipeline. It makes generated and imported worlds playable under hard constraints without hand-authoring two hundred economies, and it lets the same map run multiple economic eras.

For genuinely new procedural worlds, FMG is the fastest path already in the repo. A small headless generator CLI or custom map generator can come later if FMG's land/polity model is limiting; it should emit the same region/city/MapFacts contract, not a parallel format. For hosted web builds, either ship the prepared FMG assets or lead with the import-first path; do not fetch FMG at runtime from third parties.

## 5. AI integration

### 5.1 Prompt brief

Add a compact, bounded **Ledger Brief** to relevant prompts: player state and top bottlenecks for the jump/advisor; costs/materials for Projects and War Room; full visible ledger for the Game Master. Inject it as a runtime block (the same idea as world direction and GM reminders), not by editing core prompt templates. Include explicit language: “These quantities are computed by the engine; narrate them, do not alter them.”

Call sites to cover: jump/time skip, advisor, actions suggestions, interactive events, Game Master, Projects, and War Room. Keep the brief small so frontier context cost stays manageable and local models are not overwhelmed.

### 5.2 AI authority

**All plans:** hard state changes only through declared step contracts and native validation. Native UI controls and the Game Master are always valid input paths. A step executor may be a model (per the selected turn plan), but it writes only the typed delta of its step, and the engine validates bounds, arithmetic, conservation, and provenance. Models never get an unstructured “edit world” path.

**Default and later expansion:** conservative plans keep exact fiscal/monetary steps native unless the player selects model execution for them. Broader AI-proposed policy commands and all-model step plans are opt-in, previewed where practical, and still subject to the same validators. Do not allow a model to set output, prices, exchange rates, or stockpiles outside a validated step with declared bounds.

### 5.3 Local llama.cpp path

- Keep the hard loop independent of model availability; AI narration is optional and can fail without corrupting state.
- Use the `staged` plan by default for local models: one small step at a time, compact prompt, minimal schema, persisted handoff. No new lookup rounds or post-turn agents unless explicitly selected.
- Keep JSON-text/OpenAI-compatible fallback working, and retain `engine-only` / native fallback so an absent or failed local model never corrupts state.
- A local model may execute every step sequentially if configured; it is not limited to narration. Native executors remain the default for exact steps under `auto`, with per-step override.
- Use per-step model picks: a small local model for isolated calculation/summary/narration, frontier for diplomacy/strategy if both are configured.

### 5.4 Engine events and receipts

Shortfalls, defaults, completed works, and reserve depletion become source-tagged engine facts. They can appear on the timeline even without AI. The model's turn is told what the engine did and must not contradict it. Receipts tell the player what was rejected/ignored and why.

### 5.5 One configurable URL for any compatible model

The game should treat the model endpoint as an open setting, not a list of approved vendors. Its existing provider layer already supports `openai-compatible` and `anthropic-compatible` connections with arbitrary endpoints, optional keys, model discovery, custom body parameters, and a structured-output ladder. The fork should harden that into a reliable **universal compatible endpoint**:

- **Accepted inputs:** a base URL (for example `https://api.deepseek.com`, `https://api.z.ai/api/paas/v4`, or `http://localhost:8080/v1`) or a full endpoint (for example a URL ending in `/chat/completions`). Normalize once: never append `/chat/completions` to a full chat URL, use the matching base for `/models`, and strip the path correctly for discovery. If a bare host has no path, probe `/v1` then root rather than guessing silently and failing opaquely.
- **Supported dialects:** OpenAI-compatible Chat Completions for DeepSeek, z.ai/GLM, llama.cpp, Ollama, LM Studio, OpenRouter, and similar gateways; Anthropic Messages-compatible for endpoints that expose that shape (including z.ai's Anthropic-compatible route if used). A truly different API dialect needs an adapter; “any URL” means any URL implementing one of these wire formats.
- **Auth flexibility:** optional key; authentication mode `Bearer` / `x-api-key` / `api-key` / query parameter / none; optional custom headers JSON for gateways; keep the existing custom body parameters and strict-tool switch. Local endpoints may require no key.
- **Model handling:** model name typed or discovered from `/models`; keep the llama.cpp model-id/path matching logic. Do not assume a vendor-specific model list.
- **Test connection button:** checks reachability, lists models where supported, runs one small non-game request, and reports which structured-output mode works (tool call, JSON schema, JSON object, or JSON text). Store nothing on failure and expose latency/HTTP errors in plain language.
- **Secrets:** keys stay in browser-side connection settings, never in scenario files, prompts, or chat. A local app may send them through its loopback relay; the relay forwards opaquely. Do not ask the user to paste keys into this conversation.
- **First acceptance targets:** a DeepSeek-compatible endpoint, a z.ai/GLM-compatible endpoint, and a local llama.cpp server. The phase-0 smoke test needs only one live endpoint, with llama.cpp and DeepSeek both worth testing as soon as credentials/endpoint are available.

“Test with yourself first” means testing through the same DeepSeek-compatible API contract, not using the assistant's hidden runtime credentials: I cannot extract or reuse the model credentials behind this session. A DeepSeek test requires a key configured in the game (or supplied via an approved local secret mechanism); otherwise the first live test should be local llama.cpp. The implementation can be verified without a live key using local stub servers and unit tests.

### 5.6 Secret storage and retrieval resistance

**Requirement:** the player pastes API keys in Settings, and the app never shows them back, logs them, or writes them into localStorage, scenarios, exports, snapshots, prompts, or diagnostics.

**Threat model, stated honestly:** no local app can stop malware, a debugger, or a process running with the same OS account from reading a key while it is in memory or being used. “Can’t be retrieved” here means: not readable through the app UI or API after saving, not stored in plaintext at rest, not recoverable from game data or logs, and not derivable from browser storage. OS-user compromise remains the boundary.

**Design:**

- Move secret handling into a **local server secret broker**. Browser storage keeps only non-secret connection metadata (connection id, name, dialect, endpoint, model, structured mode, header template). Keys and secret header values live in a separate server-side store outside scenario/game assets.
- Store each secret encrypted at rest with authenticated encryption (for example AES-256-GCM). The per-install data key lives in the platform's secure store: Electron `safeStorage` where available, or a native OS keyring adapter for the standalone local server (Windows Credential Manager, macOS Keychain, Linux Secret Service). If no secure store is available, fail closed: offer a session-only in-memory key and do not persist it. Never silently fall back to plaintext.
- **No readback.** The API accepts “set/replace/delete key” and returns only `configured: true/false` (optionally a non-secret label/fingerprint the user assigns, not the key). Settings never send the saved key to the browser. The entry field is a password-style paste box whose value is cleared after save.
- **Requests use the relay, not browser-held keys.** Any connection with a stored secret routes through the local server relay by connection id; the server decrypts the key just in time, calls the provider, and never returns the key. Connections with no key (for example local llama.cpp) may keep using the direct/local path.
- **Bind secrets to their destination.** A stored key is tied to the connection id, normalized endpoint origin/base path, and dialect. Editing the endpoint/origin or dialect clears the secret and requires re-entering it; adding a new endpoint never receives an old key. The relay verifies the destination against that binding and refuses cross-origin redirects while an Authorization header is present. With stored secrets, the relay stays loopback-only even if LAN sharing is otherwise enabled.
- **Header and body secrets.** Extra header values and custom parameters may be secret; store them through the same broker, expose only header names, and resolve placeholders (for example `{{API_KEY}}`) server-side. Logs, error payloads, diagnostics, and connection tests must redact authorization headers, keys, and sensitive query parameters.
- **Migration from upstream behavior.** Upstream stores keys in browser `localStorage`. On first run of the fork, import any such keys into the secure store, remove them from localStorage, and tell the player to rotate keys that were previously stored in the browser. Do not keep a compatibility path that reads old plaintext keys indefinitely.
- **No temporary fallback.** The fork should not add new code paths that write keys to `localStorage`, IndexedDB, cookies, URL query strings, or scenario files. If the secure store cannot initialize, the key may be held for the current process only (or the connection remains unconfigured); it is never persisted in browser storage.
- **No secrets in bundles or snapshots.** Game/scenario/export/rollback paths must exclude the secret store by construction. Verify exports and diagnostics in tests, not just by convention.
- **Hosted web build:** there is no trusted local server; do not pretend otherwise. Offer session-only keys or a user-supplied passphrase vault if a web build is hosted later. The strong “paste and forget” guarantee belongs to the local/desktop app.

**Acceptance tests:** secret never appears in GET responses, logs, diagnostics, exports, snapshots, or prompt text; changing the endpoint/dialect clears the stored secret; the relay does not leak Authorization across a redirect; a stub provider confirms the key is sent only to its bound origin; restart keeps the secret usable on the same OS user; copying the data directory to another machine leaves secrets unusable without the OS keystore; clearing the key makes subsequent calls fail closed.

### 5.7 Scoped-task execution plans for local and frontier models

A smaller model can still perform any economic step; the limitation is how much it can hold in attention at once. The fix is therefore **scheduling and state handoff**, not permanently assigning whole categories to code or model. The ledger is the bookkeeper of record; who executes each step—native code or a model—is configurable.

#### Two layers

1. **Canonical ledger and contracts.** State, invariants, validators, receipts, and the atomic turn commit are native and identical under every execution plan. Hard constraints (no negative stocks, money arithmetic, conservation, bounds, provenance) are enforced here.
2. **Step executors.** Each turn is a small work graph: collect taxes, produce each sector, allocate food/inputs, clear trade, service debt, update currency, evaluate soft factors, propose events, narrate. A step can run as native code, as one scoped model call, or be deferred/disabled. The graph is persisted, so a small model can work through every step one at a time without holding the whole turn in context.

This means a low-attention model **can do the whole simulation sequentially** if the player wants: tax, then food, then production, then resources, then money, then diplomacy. Native implementations remain available as faster, exact fallbacks and as the default for `engine-only`; they are not the only allowed executor.

#### Step contract

Every step declares: stable id and phase order; input selectors and a hard input-size cap; typed output delta (or narrative-only output); validator/bounds; executor (`native`, `model`, or `auto`); optional per-step model pick; timeout/call cap; deterministic fallback; and a compact machine-generated handoff for the next step.

| Example step | Compact input | Output |
|---|---|---|
| `collectTaxes` | Tax rates, taxable base, exemptions, period | Revenue delta; validator checks arithmetic/bounds |
| `produceSector` | Capacity, labor, productivity, available inputs, policy modifiers | Inputs consumed and outputs produced; inventory caps enforced |
| `allocateFood` / `consume` | Stock, population, demand priorities, imports | Consumption, unmet demand, shortage record |
| `serviceDebt` / `trade` | Treasury, rates, obligations, routes/partners | Interest, borrowing/default, imports/exports, currency effects |
| `exogenousAssessor` | Declared soft inputs and a few recent facts | Bounded morale/confidence deltas with provenance |
| `orderInterpreter` | Player order text, legal command vocabulary, player ledger slice | Typed policy/build/command intents |
| `variableDrafter` | Player description, existing schema, fixture | Typed variable definition/formula draft; preview required |
| `eventNarrator` | Committed step deltas, a few recent events, style/audience | Prose/headline; no write authority |

For a model-executed numerical step, the model sees only that step's slice and returns a typed delta; the engine validates it, clamps or rejects invalid parts, records a receipt, and either applies it or falls back to the native step. The next step receives the **updated compact state and prior delta**, not the full transcript. Completed steps are checkpointed in the turn's work-state so a failed/timed-out call can resume without replaying earlier steps; canonical world state still changes only at the turn's atomic commit.

#### Turn plans

Make the execution plan an explicit setting; the same step graph and validators sit underneath every option:

- **`engine-only`** — every step uses its native executor; zero AI calls for the economy. Deterministic engine events populate the timeline. Safe fallback when no provider is configured.
- **`staged`** — works with any model and is the local default. Steps run sequentially (or parallel only where independent), each with its own compact prompt, output cap, timeout, and checkpoint. Per-step executor can be `auto`, `native`, or `model`; `auto` may choose native for exact arithmetic and model for judgment, while an explicit all-model setting lets the model handle every step one at a time. Prefer JSON-text-compatible schemas for small local models.
- **`folded`** — works with any model, default for large hosted ones. Eligible steps are collapsed into one prompt as upstream does today, while keeping the same step outputs, validators, and ledger facts. Good for request-count economy and rich global narrative.
- **`hybrid`** — per-step/per-task model routing: frontier for strategy and diplomacy, local for isolated calculation/narration/classification, native for cheap exact steps. Open Historia’s per-task model picks and Fallback list fit this directly.
- **`custom`** — the player sets executor and model for each step and chooses whether to stage or fold.

`auto` chooses `folded` for hosted models, `staged` for local endpoints, and `engine-only` with no provider; forcing any plan on any endpoint is allowed. Show the projected request range before the skip and actual calls afterward. Staged mode may use more requests than folded; that is an explicit trade-off for small-model reliability. A step budget (calls, time, tokens) is enforced, and exceeding it triggers native fallbacks or holds the turn with a resume point.

Global consistency comes from one work graph, one canonical state snapshot per step, machine-generated handoffs, identical validators, and one turn commit—not from asking each small prompt to remember the whole world. Engine-only and model-executed steps can legitimately produce different outcomes; validators enforce legality, not one particular policy result.

## 6. Power-fantasy controls

All of these are explicit settings in the profile, applied inside the deterministic engine or existing combat/prompt bias—not hidden prompt tricks:

- Output multiplier for the player's sectors / extraction.
- Input-requirement multiplier (or “no input shortage”).
- Construction and project speed multiplier; optional instant completion.
- Unlimited or strongly subsidized treasury; ignore debt limits.
- Shortage/unrest immunity switches.
- Enemy combat handicap (already exists in difficulty/profile combat modifiers).
- Diplomatic compliance bias (already exists as difficulty directives; extend the new profile).
- Reveal all bottlenecks and give “next tick” projections (information advantage without breaking the ledger).

Keep the Game Master console as the explicit “change anything” tool; it should audit economy edits in `gmChanges` and let the engine reconcile next tick.

## 7. UI plan

Add a self-contained **Ledger** workspace rather than growing `libraryBar.jsx` or `settings.jsx` unless a field is added to an existing editor section.

Screens/tabs:

- **Overview:** profile/mode badge, next tick, treasury, hard currency, top bottlenecks, warning cards.
- **Resources:** stocks vs. demand, production/consumption, import dependence, strategic reserves.
- **Production:** sector capacity, utilization, input gaps, build queue, expected completion.
- **Budget:** revenue/spending breakdown, deficit, debt, tax/spending/tariff controls.
- **Trade/FX (later):** trade balance, routes, reserves, exchange rate, controls.
- **Orders/Reports:** native policy and build orders; engine receipts and timeline of engine facts.

Add small, non-interactive map overlays only when the core works: resource deposits, shortage regions, trade routes. Follow `MapScene.jsx`/`mapLayerOrder.js` conventions and avoid adding a second click handler.

Every player-visible change needs an update notice in `src/Game/GameUI/updates/notes.js`; a major one needs its own theme and screenshots, per repository instructions. New UI strings must be catalogued for i18n.

## 8. Milestones

Effort is a rough sizing for one developer after initial familiarity; data authoring, AI evaluation, and rebalancing are extra.

### M0 — Baseline and fork hygiene (0.5–1 day)

- **Status 2026-12-29:** **all M0 gates are green** — lockfile-exact install, build, 8,750-test run (0 failures), server boot, map assets, FMG prep, browser UI, live FMG generation/import, and a real 6-hour time skip through the local `Erebus-RP-Engine-26B-A4B-Q8` endpoint all passed. See [M0 flight check](m0-baseline-flight-check.md) and [local skip evidence](m0-local-skip-summary.json).
- Keep the existing clone as upstream reference; create the working fork (or repoint `origin` after making a fork remote) with an `upstream` remote.
- Use Node 22 LTS or newer; install dependencies without Electron for server work (`npm ci --omit=optional` is the right first try), fetch map assets, run the full test suite and a production client build.
- Start the local server, create a Modern Day game, play/smoke-test a skip. Record baseline test failures, timings, and a sample prompt size. Reproduce/record the two-tab commit race.
- Do not paste a real cloud key into the stock build's browser `localStorage` for testing. Smoke-test with local llama.cpp or a non-sensitive test key first. The first small fork patch should then add the secure secret broker + universal endpoint normalization/auth/header/test-connection flow; after that, test DeepSeek/z.ai with real keys entered in Settings.
- **Done when:** the stock build runs locally and the team knows the exact baseline failures/costs.

### M1 — Vertical slice: resource ledger end to end (about 1 week)

- Add `worldRules`/ledger feature and mode plumbing; add `world.economyDefinition` and `world.economy` with versioned normalization, template-key mirroring, and tests.
- Add the minimal `MapFacts` adapter: stable region ids, exact shared-border land adjacency, coasts, region types, area, and projection-aware distances. Use it for the tick's logistics, not bounding-box guesses.
- Build the first fixture on a tiny **synthetic non-Earth, Freeform map** with arbitrary region ids and two or three polities so Earth assumptions cannot hide; add a second test that derives the same facts from a subset of the stock Modern Day map. Give the fixture two resources, two sectors, labor, a treasury in one hard unit, and a handful of active countries.
- Implement a **definition-driven** pure whole-month tick + forecast (no hard-coded resource list); hook pre-prompt forecast, Ledger Brief, native engine events, and commit-once.
- Add a read-only Ledger overview driven by definitions, showing stocks, flows, treasury, and bottlenecks. Prove extensibility with a test-only runtime variable added after game start.
- Define the scoped-task contract and make `engine-only` the first supported plan: the whole ledger tick and its engine events must run with zero AI calls.
- **Done when:** the same tick passes on both maps with no hard-coded region/country names; a 3-month skip yields deterministic hand-verifiable reports; rollback restores the ledger; an economy tick succeeds with no model configured; shadow/constrained/abundant switch changes enforcement without corrupting state; a newly defined stock begins at the current date and its derived companion computes immediately.

### M2 — Production, budgets, regions, custom variables, and war links (about 2–2.5 weeks)

- Multiple resources/industries, input substitution/priorities, capital/labor, construction queue, taxes/spending/debt.
- Region endowments/facilities that move with ownership; connect existing Projects and military funding/upkeep to costs where practical.
- Trade routes/tariffs and blockade effects; policy controls in UI; native observations and tests for bottleneck cascades.
- Add the variable-definition editor, versioned on-the-fly additions/archives, preset packs (industrial, war economy, currency), dependency-cycle/unit checks, and shadow-to-hard promotion preview.
- **Done when:** a scripted shortage (e.g., fuel cut) visibly reduces output, raises costs, and affects the next tick without AI invention; and a player can add a new hard variable mid-game, see its initial/derived values, and respectively trial or bind it in shadow and hard modes.

### M3 — Map agnosticism, generation, and economy seeding (about 1–1.5 weeks)

- Finish the `MapFacts` builder shared by generated, imported, and stock maps: exact adjacency + declared sea/air links, ports/coasts, area, cities/population, region types, optional terrain/biome/elevation, map fingerprint/version, and cached output.
- Extend the FMG adapter/driver to preserve the physical/demographic facts the economy needs (province/state membership, population, biome/elevation/coastal facts, adjacency or cells sufficient to derive it). Keep generated names separate from economic preset values.
- Add the Scenario Workshop **economy seeding wizard**: validate MapFacts, choose an era/economic preset and parametric profile (abundance, trade openness, state capacity), deterministically place baseline endowments/industries/ports/currencies, optionally AI-draft lore/overrides, preview, and save with the map fingerprint.
- Handle map edits: diff by stable ids, preserve unchanged definitions, seed new regions, archive removed ids, and warn/block Apply & Play when an enabled economy definition is stale or a polity rename/merge/delete would orphan balances. Add a one-click **Generate World** path (FMG map → polities → seeded economy) as a wrapper over the same pipeline.
- **Done when:** a freshly generated or imported non-Earth map with arbitrary ids gets a playable hard economy without hand-authoring it; the same map can be seeded with two different era presets; a map edit produces a correct definition diff; and missing physical metadata falls back to visible preset defaults rather than assuming Earth geography.

### M4 — Currency and external sector (about 1.5–2 weeks)

- National currencies, exchange rates, FX reserves, import/export settlement, inflation/monetary effects, exchange controls/devaluation.
- UI Trade/FX tab and prompt brief; tests for reserve depletion, devaluation pass-through, import cutoffs, and rounding.
- **Done when:** an import-dependent economy can suffer a currency bottleneck that is computed, displayed, and linked to real input shortages.

### M5 — Playstyle profiles, AI modes, and polish (about 1–1.5 weeks)

- Sovereign Sandbox / Hard Ledger / Shadow / Custom profiles with explicit modifiers; extend difficulty/combat/prompt bias for the player-favoring profile.
- Local llama.cpp uses **staged** execution by default; frontier models use **folded** execution by default; either plan can be forced on either model. Each numerical step may run natively or as a scoped model call, with receipts and fallback.
- Add the three-mode text interface: deterministic inspection, AI-drafted variable definitions with engine validation/preview, and preset application. Shadow may auto-trial AI-suggested variables when enabled; hard requires confirmation.
- Add the `engine-only` / `staged` / `folded` / `hybrid` / `custom` turn plans, per-step executor (`native`/`model`/`auto`) and model routing, projected/actual request counts, checkpointed step work-state, and hard input caps. Verify native executors produce the same hard state under every plan, while model-executed steps can differ in outcome but never bypass validators or invariants.
- Ledger panel full views, engine-event timeline display, update notice/theme and screenshots.
- **Done when:** the same campaign rules can be played as a generous power fantasy or a binding hard simulation, on both a frontier model and local llama.cpp; `engine-only` runs with zero economy calls; a small local model can complete a full staged turn executing every step one at a time; and every plan shows its request budget and actual call count.

### M6 — Hardening and optional productization (about 1 week)

- Add campaign revision/generation precondition or single-writer lock; migrations for versioned ledger state; backup/export tests.
- Worker execution if tick cost matters; performance profiling; accessibility/reduced motion; mobile-width checks if mobile matters.
- Update documentation, diagnostics/prompt fingerprints, and onboarding presets.
- Optional: branding, desktop packaging, local map-asset mirror, removal/hiding of hub/telemetry, source publication if hosting for others.

## 9. Testing and evaluation

**Unit/pure tests:** deterministic tick golden tests, hand-calculated conservation fixtures, no-negative-stock/property tests, fiscal arithmetic, FX rounding, normalizer idempotence, command validation, definition validation, summary bounds; formula parser/evaluator tests, dependency-cycle rejection, unit checking, versioned variable migration, mid-game bootstrap, definition-version immutability of past history, and promotion previews. A read-only helper must be provably unable to mutate ledger state.

**Integration tests:** forecast does not mutate the live world; commit happens once; held/retried/rolled-back turns do not double-tick; snapshot/restore includes ledger; export/import and server/web parity; AI stats patches cannot alter engine-owned fields; native policy mutations block while a turn is busy.

**Map tests:** the same golden economy runs on a synthetic Freeform map and a subset of the stock map with zero Earth/GADM assumptions; shared-border adjacency is exact and ignores diagonal/corner-only or bounding-box-only contacts; sea links/ports and projection-aware distances are deterministic; FMG import preserves enough facts; map edits preserve, seed, and archive definitions by stable id; map fingerprint changes flag stale definitions; polity rename/merge/delete migrates or blocks balances explicitly.

**AI tests:** jump prompt includes ledger brief; local/JSON-text mode parses; model-created numeric economy fields are rejected with receipts; narration does not block on AI failure.

**Scoped-task tests:** each step input has a hard size cap and schema; steps run only in their declared order/phase; both native and model executors return the same typed output shape and pass identical validators; invalid/clamped model deltas produce receipts and native fallback; checkpoint/resume does not double-apply a step; `engine-only` advances and emits events with no provider; `staged` respects call/time budgets and idempotency; `folded` stays within the folded-skip budget; with native executors, final hard state is identical across engine-only/staged/folded, while model-executed arithmetic may legitimately differ and must still satisfy invariants.

**Manual/LLM evaluation:** two fixed saves (Sandbox and Hard Ledger), run frontier and local llama.cpp on the same script, compare engine-vs-narration consistency, bottleneck plausibility, prompt tokens, time-to-first-byte, and failure/retry rates. Do not judge economic correctness with model prose; compare to computed ledger reports.

**Baseline caveat:** the current source already shows docs drift and an existing two-tab concurrency gap. Treat tests as protecting our new invariants first, then add regression coverage around hot seams we touch.

## 10. Fork, upstream, and licensing

- **Repository layout:** the working fork lives at [Amyclas-Melinoe/open-megalomania](https://github.com/Amyclas-Melinoe/open-megalomania) (public, AGPL-3.0). `origin` points there and `upstream` points at [Open-Historia/open-historia](https://github.com/Open-Historia/open-historia). The local `open-historia/` clone remains the clean upstream reference. Work in topic branches and treat upstream sync as a recurring task, not a one-off merge.
- **Retain all upstream notices:** never delete, move away, or rewrite the root `LICENSE`; never strip existing copyright or license headers from upstream files. The root `LICENSE` must remain byte-identical to upstream unless a deliberate legal review says otherwise.
- **Modification notice:** the root `README.md` opens with the fork notice (modified from Open Historia, changes beginning 2026-12-29, entire modified work under AGPL-3.0-or-later), and `NOTICE` records the source repository and license policy. New or heavily rewritten source files start with a brief header such as `/*! Open Megalomania — modified fork of Open Historia, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */` while preserving any upstream header they replace.
- **Network source link (AGPL-3.0 §13):** if a playable web build of this fork is ever hosted at a public URL, the running interface must contain a prominent, visible link to `https://github.com/Amyclas-Melinoe/open-megalomania` (for example in the main menu/footer/About surface). A hosted build must not ship without that link. Adding it is a player-visible UI change and therefore also needs the repo's update notice and screenshot evidence.
- Quarantine the new logic in `src/engine/economy` and thin adapters. Avoid reformatting monoliths; keep upstream diffs reviewable.
- Do not change app ID/product name/origin until save migration and export paths are settled—changing the desktop app ID or web origin moves the save library.
- Preserve licence notices. Code is AGPL-3.0-or-later: local/private use is unrestricted; if a modified version is distributed or exposed as a network service, users must be able to obtain the corresponding source and licence. The CLA is for upstream contributions, not required for a private fork. Shared scenarios are separately stated to be CC BY 4.0; third-party maps/music keep their own licences. This is not legal advice.
- Map binaries are external release assets; a private fork should mirror them or ship a local copy.

## 11. Key risks and mitigations

| Risk | Mitigation |
|---|---|
| AI and engine disagree about GDP/debt/output | Engine owns hard fields in ledger modes; reject AI patches; one clear UI source of truth |
| Tick integration double-applies on retry/rollback | Forecast-copy before prompt, single idempotent commit keyed by campaign/round/date; test held turns |
| Scope expands to a full economic textbook | Start with 2 resources/2 sectors/one money unit; advance only after vertical slice works |
| Local model cannot follow huge schema | AI optional; native engine facts/events; compact prompt; one request; expanded only in frontier mode |
| Upstream churn breaks the fork | Isolated pure modules, feature-flag default narrative, thin adapters, regular upstream review |
| Balance is arbitrary | Scenario-authored definitions, transparent modifiers, shadow mode, sensitivity tests, Curated seed data |
| Save/export breakage | Reuse `world` state first, versioned normalizers, migration tests, backups before legacy-save tests |
| Two tabs overwrite a campaign | Add revision precondition/single-writer lease before long campaigns |
| Earth assumptions leak into economy, AI prompts, or seeding | Use `MapFacts` and stable ids everywhere; test first on a synthetic non-Earth Freeform map; prompt briefs name map facts only |
| Map edits or polity renames orphan economic data | Fingerprint/version maps; diff by stable ids; explicit polity rename/merge/delete rules; warn before Apply & Play |
| Generated maps arrive without usable geography/economy facts | Extend FMG extraction or derive from geometry; era presets + validation report; optional AI lore, not AI-computed baseline quantities |
| Small local models lose attention or multiply calls under a full-world turn prompt | Turn work into a step graph with compact prompts and persisted handoffs; `staged` plan with native or model executors; checkpoint/resume; `engine-only` fallback; identical validators across all plans |
| Player-visible work ships without required notice/screenshots | Make update notice + visual evidence part of each milestone definition of done |

## 12. Decisions and open questions

Recommended defaults are in bold; changing any of these changes the plan materially.

1. **World generation path — confirmed:** **FMG-generated worlds are the flagship generator; imported/custom maps share the same `MapFacts` + seeding pipeline; a dedicated procedural generator is deferred.** The core is proven first on a synthetic non-Earth fixture, with a curated Modern Day scenario as a regression/reference case.
2. **Economic granularity:** province/region endowments and key facilities with polity-level finance, or every factory tracked per region? **Recommended: polity-level finance/flows, region-level endowments and key facilities.**
3. **Currency start:** one hard unit of account first, national currencies/FX in a separate milestone, or FX in the first slice? **Recommended: single unit first, FX as M4.**
4. **Default profile:** abundant ledger running by default, or legacy narrative economy by default? **Recommended: Sovereign Sandbox = `abundant` ledger by default for this fork.**
5. **AI authority in constrained mode:** player-only native controls first, or AI-proposed policy commands in v1? **Recommended: player-only v1; AI proposals later, opt-in.**
6. **Model endpoint and secrets — confirmed:** one configurable compatible URL, not a vendor allow-list. DeepSeek, z.ai/GLM, and local llama.cpp are first-class acceptance targets; OpenAI-compatible and Anthropic-compatible dialects cover them, with configurable auth/headers and a connection test. Keys are pasted in Settings, stored server-side behind an OS-backed secret broker, and are never readable back through the app or stored in browser `localStorage`.
7. **Distribution:** local/private only for now, or hosted for others? This is not blocking early work but determines branding, source-publication, and deployment work later.

## 13. Immediate next work package: FMG and the shared seeding spine

This is the first vertical slice of the confirmed generation direction. It can begin after M0 and should run alongside M1 so the economy engine is never built against Earth-only fixtures.

1. **Freeze a MapFacts v1 contract:** stable region/polity ids, owner, area, region type, exact shared-border adjacency, coasts, cities/population, projection-aware distances, optional terrain metadata, and a map fingerprint. Include a tiny Freeform test map with arbitrary ids.
2. **Make FMG output preserve facts:** extend the driver/import adapter and tests so a generated world retains or derives province/state membership, population, biome/elevation, coastal facts, and adjacency from cells or polygons. Keep the existing seed/template reproducibility.
3. **Build the seeding spine:** deterministic era preset → baseline resource endowments, industries, ports/routes, currencies, and budgets; validation report for missing/stale regions and universally impossible starts; optional AI lore/override draft.
4. **Polish the FMG → seed flow:** a single guided path from FMG inputs to map preview, MapFacts review, era/preset choices, economy preview, and scenario save. Surface deterministic seeds and what can be re-rolled versus preserved.
5. **Prove the shared pipeline:** run the same seeding wizard on an FMG world, a hand-drawn/raster map, and the stock-map fixture; save/reopen; create a new game; edit the map and confirm the definition diff preserves unchanged ids, seeds new regions, and archives removed ones; verify with no AI configured.
