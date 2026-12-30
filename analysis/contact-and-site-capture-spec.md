<!-- Open Megalomania — modified fork of Open Historia, 2026-12-30. Licensed AGPL-3.0-or-later; see LICENSE. -->

# Operational combat, zone of control, site capture, control rights, operational command, supply and naval forces — design spec

> **Revision 4 (design; implementation in progress).** Supersedes Revision 3 and revisions 1–2. Written against `main` at commit `51aa0585` (release `v2.5.6-open-megalomania.13`), with the slice-0 work landed: fronts off in Emutopia vs Kiwiland, 12 naval classes as data/per-vessel tracking, echelon support, and Tiny Planet Test Range.
>
> **Status at a glance.** Fronts are switched off in Emutopia vs Kiwiland (`features.fronts.battlefields = false`; air, navies and transports stay on). The 12 naval classes' combat data and per-vessel tracking, echelon support, and Tiny Planet Test Range are implemented and released in `.13`. The operational combat engine itself — ZoC, contact, Attack/Capture/Withdraw, battles, supply/upkeep, capture timers, control rights/region control, operational command, shared fog of war and class-based naval combat — is **not yet implemented**; this document is its design. §2 separates what is landed from what is not.
>
> **Owner decisions recorded (settled; R4 = new in this revision).**
> - **Fronts fully off (R3).** The fronts engine is not used for land war at all: `fronts.battlefields = false` in Emutopia vs Kiwiland, intended globally for this mode. No battlefield opens, no front orders or prompts, no War Room fronts, no front region flips, no automatic mass-army raising, no front combat resolution.
> - **No narrative/event-only fallback for AI-vs-AI wars (R3).** All land fighting is performed by the operational system on actual map formations. AI wars need actual formations: AI raises, deploys and orders units through the same operational layer; a war with no formations has no land fighting until formations exist. Air/navy switches stay on so aircraft and fleet units can be raised; only `battlefields` is off.
> - **Control on key settlement capture, distinct from sovereignty (R4).** The controller of a key settlement/controlled region gets the use of its **facilities, revenues and manpower** — running its sites, drawing its income and recruiting/reinforcing from its workforce. This is de facto **control**, not internationally recognised territorial change: sovereignty/title stays with the recognised owner. Formal territorial transfer/recognition is explicitly **out of scope for the Kiwiland–Emutopia conflict for now** and deferred to peace/annexation/diplomacy. Region control = troops on the map controlling the key settlements; split key settlements make a region contested (§10).
> - **No arbitrary formation caps; supply/upkeep is the main anti-spam lever (R4).** Frontage reserves and mass are necessary for coherent lines and are **not** capped by a formation limit or a reserve-share nerf. Oversized armies are balanced by **supply, upkeep, readiness and manpower/equipment costs**: more formations cost more to raise and sustain, drain supply and degrade readiness when unsupported (§5.4). This brings a land supply/upkeep model into scope.
> - **Withdraw and Operational Command are new from scratch (R4).** The removed fronts system's staff, War Room and "commanders" are dead and not reused. If a larger model manages the line and rotates formations, it is a **new Operational Command system** written on top of the operational order layer only: deterministic policy first, an optional model commander second, sectors later; player consent, engine validation and audit throughout (§9).
> - **Naval forces, grouped into formations (R4).** The 12 ship classes are data + tracking in `.13`; a naval formation can hold **multiple vessels** (`vessels[]`, task groups/flotillas) of mixed classes, and ships can be grouped and split into formations. Class-based sea combat, formation grouping and basing are designed here, not yet implemented (§11).
> - **Fog of war is the target, as a shared system for all combat domains (R4).** Detection, contact states, estimates and per-side knowledge must be one model covering **land, air and naval**, not a naval-only sensor rule. It is a whole implementation workstream of its own; until it lands, tests may run under explicit full observation, and data/UI/API designed now must not assume permanent perfect knowledge (§11.4, §12).
> - **Key settlements (R4; owner delegated the choice).** Emutopia vs Kiwiland's key settlements are **all 19 authored cities** — capitals plus every obvious city. Multi-key regions: New South Wales (Canberra administrative + Sydney), North-East Australia (Cairns administrative + Townsville), Waikato–Bay of Plenty (Hamilton administrative + Tauranga); every other region has its one city. Tiny Planet's four cities are its key settlements, one per land region. Ports are ordinary sites unless a scenario adds them as keys (§13).
> - **War opens at Attack/Capture order issue (R3/R4).** On a foreign unit or foreign settlement/site of a polity not at war; the engine opens the war itself (works with no AI provider), and the player confirms first; contact occurs only at war, never auto-war at first contact.
> - **Echelons approved (R3).** Battalions (weight 1), brigades (3), divisions (9); the echelon field is in schema, deploy, UI and tests in `.13`; a brigade/division is a single formation carrying its weight in frontage and combat; raising/merging battalions into brigades/divisions is a later UI/logistics item.
> - **No starting war in the scenarios (R3).** Emutopia vs Kiwiland starts at peace; war begins with an Attack or Capture order. Never auto-start wars to showcase the system.
> - **Tiny Planet Test Range (R3/R4).** Ultra-small 600×300 km freeform planet (world rectangle −30..30 × −15..15, 10 km per unit), four land regions, four key settlements, all 12 ship classes per side and 8 land formations per side across every class and echelon; economy off, fronts off, no starting war (§13.2).
> - **Retained from Revision 2/3:** ZoC radii (infantry/irregular **40 km**, armour/mechanized **60 km**; artillery and garrisons project no ground ZoC); movers **stop at the contact point**; independent site control; garrisons contest capture; no capture while an active engagement covers the site/settlement; combat never auto-resumes a Move order; multi-unit battles with frontage, support, escalation, push-back and reserves.

---

## 1. Purpose and scope

Today map formations are independent points: `advanceStandingOrders` moves each token toward its coordinates, ignoring enemy formations, sites and ground. Land combat and region capture lived in a fronts engine that turned on automatically for wars, raised mass armies and flipped regions on its own grid (§3). With `battlefields: false` the fronts engine no longer runs. This spec defines the fork's replacement **operational layer**, independent of the fronts engine and built from scratch:

1. **ZoC** from maneuver formations' patrol radius, with echelons and irregulars.
2. **Micro-step movement and contact:** movers stop at the first contact point; opposing formations form **engagements**; nothing tunnels through a ZoC.
3. **Operational battles:** deterministic, fractional-day combat for many formations per side with frontage, support, escalation, attrition, reserves, rout/push-back and **Withdraw**.
4. **Supply, upkeep, manpower and readiness (R4):** formations cost supply and manpower to raise and sustain; unsupported or oversized forces lose readiness and combat power. This is the main anti-spam lever, not arbitrary caps.
5. **War opening:** Attack on a foreign unit and Capture on a foreign settlement/site open war at order issue through an engine-owned path; no war starts on its own or in the scenarios.
6. **Site capture, control rights and region control:** capturing key settlements gives the controller use of facilities, revenues and manpower; the key-settlement set determines regional control and contested status; sovereignty stays with the recognised owner; formal territorial change is out of scope for now.
7. **Operational Command / rotation (new system):** an optional larger model, when a player delegates it, manages the line and rotation — committing reserves, withdrawing units, setting support and priorities, relieving in place — through ordinary engine-validated orders. A deterministic policy engine runs rotations with no model at all; everything is logged.
8. **Naval forces and formations:** the 12 classes, ratings, hit points, payloads, radar and supply data, per-vessel tracking, multi-vessel formations (task groups), and the design for class-based sea combat, basing and land interaction.
9. **Shared fog of war (R4, target):** one detection/perception model for land, air and naval; each side acts on its own knowledge, not on the engine's full state. Its own workstream; full observation is only the trivial first implementation.
10. **Fronts entirely off:** with `battlefields` off the fronts engine does not run; one land-war system, the operational one, on actual map formations. AI countries fight through the same layer with real formations; no narrative fallback.

---

## 2. Current implementation status (landed in `.13`)

The foundations are **landed, verified and released** in `v2.5.6-open-megalomania.13` (commit `51aa0585`). **The operational combat engine is not implemented**; the sections after §3 are its design.

| Area | Status in `.13` | Evidence / notes |
|---|---|---|
| Emutopia vs Kiwiland: fronts off | **Landed** | `scenarios/emutopia-kiwiland/source/scenario.json` and bundle set `features.fronts = { "battlefields": false }`. Resolved: `{ enabled: true, battlefields: false, air: true, navies: true, railTransport: true, seaTransport: true, airTransport: true }`. `verification.json` passes **47/47** checks (44 offline + 3 headless UI), including fronts served off and every starting formation's echelon/role surviving the server. No `wars`, no `battlefields`: starts at peace. 11 formations, echelons/roles set (brigades: 1st Cassowary Guards, Sunward Armoured Group, Auckland Rifles; Cairns People's Guards irregular; capital battalions explicit battalions). |
| Fronts off globally | **Only Emutopia for now** | `fronts.battlefields` stays on for other scenarios; the feature remains the switch. |
| 12 naval classes | **Landed: data + tracking** | `src/runtime/navalVessels.js` holds ratings, HP, payload capacities, radar and supply; `normalizeUnitEntry`/`exportPreset` preserve flat per-unit `shipClass`, `hitPoints`, `maxHitPoints`, `payload`; deploy form, unit cards, tests. **Not** consumed by combat; no `vessels[]` grouping yet (designed §11.5). |
| Echelon support | **Landed** | `src/runtime/unitEchelons.js`: echelon weights 1/3/9, maneuver classes, `zocRadiusKm`, `canCaptureSite`; schema, deploy, card and tests; 79 additive catalog strings. No raise/merge/split UI. |
| Tiny Planet Test Range | **Landed** | `scenarios/tiny-planet-test-range/`, build/verify script; **29/29** checks; fingerprint `mf1-1ioz50t1m71mfk`; bundle 63,618 bytes; world rectangle −30..30 × −15..15, 10 km per unit (600 × 300 km), plain sea; 4 land regions + `OCEAN`; 4 cities + 2 ports; 40 units = 16 land (8/side) + 24 ships (12 classes/side); economy off, fronts off, no starting war. |
| Operational land engine: ZoC, contact, Attack/Capture/Withdraw/Support, engagements, push-back, capture timers, control rights, supply/upkeep | **Not implemented — design only (this document)** | `advanceStandingOrders` still moves tokens without contact checks; `pendingUnitOrders` has only `move`; no engagements, capture progress, readiness/upkeep or control changes from units. |
| Operational Command / rotation manager | **Not implemented — design only (§9)** | New system, built from scratch; no old fronts staff, War Room or "operational command" code is reused. |
| Supply, upkeep, manpower, readiness | **Not implemented — design only (§5.4)** | R4 brings this into scope as the anti-spam lever; no caps on formations. |
| Shared fog of war | **Not implemented — design only (§11.4)** | Target for all domains; none of it exists yet; full-observation is the trivial fallback for tuning. |
| Class-based naval combat and fleet formations | **Not implemented — design only (§11)** | Existing aggregate fleet layer (`src/runtime/naval/`) is unchanged and paused while battlefields are off; the class resolver is separate. |
| Site controller and control rights in the ledger | **Not implemented — design only (§10)** | `modernTick` still derives a site's fate purely from region owner/controller; facilities/revenues/manpower are not yet transferred to a controller. |

**What this means right now.** With `battlefields: false`, `frontsOn()` is false and `applyTurnFronts` returns `null`: no battlefield opens, no front orders or `[Fronts]` prompt block, no mass troops, no front region flips, no front combat. The existing air and naval steps run inside that fronts turn, so they do not execute either while battlefields are off — but `air`/`navies` switches stay on and air/fleet units remain raisable and movable. Until the operational engine lands (§16), a war in Emutopia vs Kiwiland has **no automatic land fighting**; formations can be moved and raised, but battles, supply, capture, control rights, Withdraw and Operational Command arrive with later slices. That is the direct consequence of the no-narrative-fallback decision.

---

## 3. What exists today

### 3.1 Map tokens and standing orders

| Aspect | Current behaviour |
|---|---|
| A unit | `world.units` record: id, name, type (`infantry`, `armor`, `air`, `naval`, `artillery`, `garrison`), ownerCode, strength 0–100, lng/lat, status (`idle`/`moving`/`engaged`/`defeated`/`pending`), posture, `committedTo`, optional `orderId`. `.13` adds `echelon`/`maneuverClass`; classed naval units carry flat `shipClass`, `hitPoints`, `maxHitPoints`, `payload` — multi-vessel `vessels[]` is designed (§11.5), not yet in the schema. |
| Orders | `world.pendingUnitOrders`: standing orders advanced by the engine; player Move/Hold write `kind: "move"` via `unitMapOrders.js`; AI/patrol orders share the store. No `attack`, `capture`, `withdraw` or `support` kind yet. |
| Movement | `advanceStandingOrders` (`gameState.js`): each unit with an order moves along a great circle toward `toLng/toLat` by `maxTravelKm(type, date, elapsedDays)`; `elapsedDays` is the skip's real length (6 h = 0.25, 12 h = 0.5, 1 month = 30). No enemy, terrain, ZoC or path check. |
| Blockers | `unitMapMoveBlockReason`: foreign, garrison, pending, engaged/committed, unknown, destination < 60 km or invalid. Nothing about enemies, sites or cooldowns. |
| Combat / capture | None in this layer. Named formations only fought if the fronts engine absorbed them (`committedTo`); moving onto a site/region changed nothing. |
| Timing | Fractional days; runs on every skip, AI-driven or engine-only. |

### 3.2 The fronts engine — not reused, now fully off

The fronts engine (`src/runtime/fronts/`) is a war-level, day-stepped, local-grid simulator: battlefields open wherever the land of two sides at war touches; sides raise mass troops from military strength; named formations only join within 250 km of the battle line; each day runs modifiers, staff/war-room orders, grid combat, control painting and supply; regions flip in name at >60% control and on the map at 95% whole control; flips become region transfers and the economy tick occupies/captures sites. It only advances on skips crossing a calendar day.

It is a strong strategic simulator but the wrong resolver for individual map formations, and the owner has taken it out of land war entirely: it raises mass armies, owns region flips, has no notion of a battalion holding a site in its ZoC or a local engagement between map formations, and its day-only step cannot resolve a 6-hour contact. Running it alongside the operational layer would double-count combat, capture and commitment. Its type power factors and difficulty edges are tuning starting points only; the new resolver never calls `runFronts`, `openBattle`, `absorbUnit` or front region flips.

### 3.3 The existing naval layer (context for §11)

`src/runtime/naval/` already holds an aggregate, day-stepped war-at-sea simulator used when `navies` is on: a fleet is a `world.units` record of type `naval`; its **strength** (0–100) and **posture** (seek battle/"assaulting", patrol, blockade, hold, withdraw, transit) are its orders; hostile fleets within reach (900 km modern) may fight, the outweighed side losing more; fleets are weakened, moved, broken off or sunk; a country at war with a coast and no fleet may be commissioned one; blockades press on a coastal country's economy and armies (`blockade.js`). It runs inside the fronts turn (`frontTurn.js` → `runNaval`), so with `battlefields: false` it does not execute today (§2).

That layer is not the ship-class resolver designed in §11: it has no classes, weapon roles, hit points, payloads, interception or radar. It is the behaviour the class layer must eventually replace or sit beside; the `navies` switch stays on so fleet units exist and can be raised and moved in the meantime.

---

## 4. Requirements, non-goals and settled principles

### 4.1 Fronts fully off

`fronts.battlefields` is the land-war switch. Set to `false` (as in Emutopia vs Kiwiland; intended globally for this mode), the fronts engine is **not used for land war at all**: no battlefield opens; no front orders are requested, planned or applied and no `[Fronts]` prompt block is sent; the War Room has no fronts; no automatic mass troops are raised and no named formations are absorbed into a front grid; no front combat runs and no region flips or ground control are painted; the fronts engine's records are not written, read or reconciled for land war. **The fronts engine's staff, commanders and War Room are not reused by anything in this spec.** Operational Command (§9) is new code written from scratch on the operational order layer.

**No narrative or event-only fallback.** Revision 2 recommended leaving AI-vs-AI wars to "narrative/events only" for v1. That is withdrawn; the owner explicitly rejected narrative resolutions. All land fighting is performed by the operational system on actual map formations:

- AI countries at war must **raise/deploy actual formations and order them through the same operational layer** (Attack, Capture, Move, Hold, Withdraw, Support; §14).
- A war with **no formations** has **no land fighting** until formations exist — no automatic raising, no front grid, no narrated battle, capture or region flip.
- AI behaviour that assumed fronts is removed or replaced: War Room/front-prompt assumptions, front-ledger orders, and any "the simulator fights this war" contract. AI must not invent front battles, casualties, control or region changes; the engine is the authority over contact, push-back, supply, capture and control.
- **Air and navy switches stay on** so aircraft and fleet units can be raised and ordered. Fronts gating only turns `battlefields` off; it must not disable naval or air unit types. (Today the existing air/naval steps run inside the gated fronts turn and pause while battlefields are off — §2, §11.1. The operational layer's naval rules are the designed home for sea fighting; land-based air is a hook, §17.)

### 4.2 Requirements

- ZoC 40 km infantry/irregular, 60 km armour/mechanized; irregulars count as infantry for capture/ZoC with lower combat weight; artillery and garrisons project no ground ZoC (garrisons contest their site).
- Movers entering an opposing ZoC stop at the first contact point; both sides pinned; no passing through; no tunnelling on fast or sub-day moves.
- No contact, battle or capture except at war; Attack/Capture on a foreign target **opens war at order issue** through an engine-owned path (works with no AI provider); confirmation before the order; no auto-war at first contact.
- Capture: an own maneuver formation with the site in its ZoC holds it for a timer (3 days; 2 undefended) or assaults it with a Capture order; garrisons contest; enemy maneuver ZoC denies/pauses; no capture while an active engagement's battle zone covers the site; troops stay around sites, not inside them; one active capture job per formation.
- **Control rights (R4):** a controller gets use of the controlled settlement/region's **facilities, revenues and manpower**; formal sovereignty stays with the recognised owner; internationally recognised territorial change is out of scope for now.
- Region control follows the key settlement set; split settlements make a region contested; sites and control rights follow; independent site control covers enclaves.
- Multi-unit engagements with frontage, support, reserves, escalation, push-back/rout; **no arbitrary formation caps**; mass is balanced by supply/upkeep/readiness and manpower/equipment costs (§5.4); no automatic resumption of a Move order.
- **Supply/upkeep/readiness (R4):** every formation consumes upkeep in supply and manpower; supply comes from controlled key settlements/facilities and the economy; unsupported or oversized forces lose readiness and combat power. No arbitrary caps.
- Withdraw: a deliberate order breaking contact, leaving the line to a safe distance respecting ZoC, costing losses while disengaging (including when the whole line withdraws) and imposing a cooldown; never automatic.
- **Operational Command (R4):** a new-from-scratch optional system where a larger model or a deterministic policy manages the line and rotates units only through ordinary engine-validated orders, under a player delegation toggle with limits, an audit log and a defined outcome when a line breaks. The old fronts staff/commanders are not reused; policy engine first, model optional.
- **Naval forces:** 12 classes as data + per-vessel tracking landed; a naval formation can hold multiple vessels of mixed classes (§11.5); sea rules designed here (detection first, one-day turns, role matchups, salvos, interception, hit points, repair/port, supply/basing, radar, land-layer interaction); ships can be grouped/split.
- **Shared fog of war (R4):** one per-side perception/detection model for land, air and naval; each side's UI, orders and AI use only its own knowledge/estimates; hidden units are not targetable and not leaked through prompts; own domain of its own workstream.
- Battles, supply, capture, control and region changes resolve on every skip (including engine-only, no AI key) in fractional days; deterministic; save/reload safe; scale to hundreds of formations without O(n²) checks or map clutter; **engine resolves before the story and commits once**, AI orders apply to the next skip.
- AI countries play by the same rules with real formations, supply and real orders; engine outcomes are authoritative; AI operates under its own fog.

### 4.3 Non-goals for this design

- **Formal territorial change, sovereignty transfer, international recognition, annexation and peace-time border settlement** — out of scope for the Kiwiland–Emutopia conflict for now. Control rights and de facto control are in scope; a captured settlement's recognised ownership does not change in this build.
- **Full fog of war in the first land-combat slice** — it is a target and its own workstream (§11.4); data/UI/API must be fog-ready, tests may run full observation until it lands.
- **Air combat redesign, land-based air interception zones and land-based air support** — existing air features are not redesigned; carrier air squadrons are part of §11; land-based air is a hook.
- **Artillery/MLRS auto-fire and firing ranges** — artillery is a non-ZoC, non-capturing formation for now; its support role is a hook.
- **Deep logistics beyond the R4 supply/upkeep model** — the simple supply pool, upkeep, readiness and manpower costs of §5.4 are in scope; individual supply lines, fuel types, spare parts, rail/convoy networks and full equipment replacement are later.
- **Formation recruitment/production UI, merging/splitting battalions into brigades/divisions, order-of-battle editor** — echelon field/deploy/display are in; raising UI is later. Supply/manpower costs of raising formations are in scope at the model level so free spam is not possible.
- **Amphibious lift UI beyond the §11.3.8 sketch**, **peace treaties and diplomacy beyond the existing war-ledger path** (peace terms may later override control/ownership; out of scope now).
- **Old fronts restoration** — no return of the fronts engine, War Room fronts, front staff/commanders or `frontOrders`; they remain off.

---

## 5. Units, echelons and scale

### 5.1 Maneuver classes and ZoC radii

`maneuverClassOf(unit)` (new `src/runtime/unitCombat.js`) is used by ZoC, contact, capture, support and battles:

| Maneuver class | Unit types / flags | ZoC radius | Capture? | Combat factor (tentative) |
|---|---|---|---|---|
| **Infantry** | `type: "infantry"`; light-infantry types | **40 km** | Yes | 1.0 |
| **Irregular** | `maneuverClass: "irregular"` or `irregular: true`; counts as infantry for capture/ZoC | **40 km** | Yes | 0.65 |
| **Armour / mechanized** | `type: "armor"`; `mechanized: true` or `maneuverClass: "mechanized"` | **60 km** | Yes | 1.6 |
| **Fires** | `type: "artillery"` (later MLRS) | 0 ground ZoC; future fires range | No | support 1.2 (hook) |
| **Static** | `type: "garrison"` | 0 ground ZoC; contests its site | No (neutralised by a Capture assault) | — |
| **Air / naval** | `type: "air"` / `"naval"` | Separate domain; no ground ZoC | No | Air: out of scope; naval: §11 |

- Radius = **patrol radius** (`DEFAULT_PATROL_RADIUS_KM`: infantry 40, armour 60); a patrol order's custom `radiusKm` overrides it (clamped 20–80 km). Echelon does not change it. Optional `maneuverClass`/`irregular`/`mechanized` fields are preserved by `normalizeUnitEntry`; unknown → derived from `type`.
- **Irregulars** count as infantry for capture/ZoC denial (40 km) but fight at 0.65 weight. **Artillery** projects no ZoC, cannot capture, and is subject to enemy ZoC like any token. **Garrisons** project no ZoC, are not "contacted" as field formations, do not block movement, and are handled by Capture of their site.
- **Covert** units neither project nor trigger ground ZoC in v1. **Pending/defeated** formations project none. **Withdrawing** formations project none (they cannot pin the enemy) but are still stopped by opposing ZoC boundaries they do not already occupy (§9.1). Moving formations do project ZoC: a moving enemy still denies capture wherever its circle covers the site, and a mover still triggers contact.

### 5.2 Echelons (approved)

Optional `unit.echelon` (default **`battalion`**; existing units keep working). It scales combat power and frontage, not ZoC radius or map speed.

| Echelon | Combat weight (battalion-equivalents) | Frontage cost | Status |
|---|---|---|---|
| **Battalion** | **1** | **1** | Default; existing units |
| **Brigade** | **3** | **3** | Supported |
| **Division** | **9** | **9** | Supported |
| Higher (corps etc.) | 27+ | 27+ | Future; not supported |

- `basePower(unit) = ECHELON_WEIGHT[echelon] × (strength/100) × CLASS_POWER[class]`; `CLASS_POWER`: infantry 1.0, irregular 0.65, armour/mechanized 1.6, artillery support 1.2 (tune).
- **A brigade or division is a single formation:** it carries its weight in frontage and combat as one unit (a full brigade fights like three battalions, a division like nine) — one counter, one order target, one Capture job, one withdrawal/rout. `strength` stays 0–100% of establishment for every echelon; losses reduce it proportionally and push-back/rout hits the whole formation in v1. A division has one ZoC circle (from its class), not nine.
- **Many formations per side (R4):** **no arbitrary formation cap**; frontage (§8.2) limits how much fights at the front, while supply/upkeep/readiness and manpower/equipment costs (§5.4) are what make mass expensive. Reserves and support remain additive.
- **Landed in `.13`:** `echelon`/`maneuverClass` are preserved by `normalizeUnitEntry` and `buildUnitsForGame`; deploy offers battalion/brigade/division and roles; the card shows echelon and role; Emutopia's and Tiny Planet's formations carry them; tests cover schema, deploy and display. **Later:** raising/merging/splitting formations or an order-of-battle editor; echelon support does not depend on them.

### 5.3 Stacking and spatial scale

- Any number of **friendly** units may share a location; no per-unit collision or one-per-cell rule. **Enemy** units cannot enter a ZoC (contact stops them), so opposing stacks are separated by the contact boundary unless already in contact. **R4:** no arbitrary stack cap either; stacks and reserves are constrained by supply/upkeep/readiness (§5.4), and map stack counters are a readability aid, not a cap.
- Spatial index: a grid hash (cell ≥ 100 km) for ZoC/contact/support queries, so 200–500 battalions avoid O(n²) pair checks; engagements use union-find clustering per war/side pair; naval contacts use a separate sea grid.
- Rendering: group friendly units within ~15 km into a **stack counter** at low zoom ("4 units / 2 brigades"), expanding to individual counters at high zoom or on click; selection chooses within a stack; no per-unit hard cap for the player (existing `enforceUnitVolume` keeps limiting AI spam).
- Performance target: 300 land units, 100 simultaneous contacts and 20 active engagements advance a month-long skip well under a second of engine time (benchmark a synthetic 500-unit case).

---

### 5.4 Supply, upkeep, manpower and readiness (R4 — the anti-spam lever)

**Why this exists.** The owner's decision is explicit: **no arbitrary caps**. Reserve formations and mass are necessary for coherent front lines, and frontage reserves stay additive (`RESERVE_SHARE = 0.25`, §8.2). The balance that prevents infinite free spam is **supply, upkeep, readiness and manpower/equipment cost**: every additional formation costs something to raise and something to keep in the field, and a force that outruns its supply fights worse. This section is the design for that lever; the full implementation is Stage 2 (§16).

#### 5.4.1 Formation cost and upkeep

- Every land formation (and naval formation through §11) has:
  - `readiness` in **0–100** (default 100): how well supplied and fit the formation is. It multiplies combat power and pace (§8.2) and gates some orders.
  - A daily **upkeep** in supply points: `upkeepPerDay = ECHELON_WEIGHT × CLASS_UPKEEP[maneuverClass] × (strength/100)` (so a brigade costs ~3× a battalion and a division ~9×; understrength formations cost less to sustain). Starting values [tune]: infantry 1.0, irregular 0.8, armour 1.6, mechanized 1.5, artillery 1.2, garrison 0.5 supply points per battalion-equivalent per day.
  - A **manpower establishment** and replacement cost, and an **equipment/raising cost** when deployed or reinforced: deploying a battalion/brigade/division draws manpower (and equipment where the economy provides it) from the controller's pool; reinforcing losses draws again. Free full-strength division deployment at will is not intended once this system lands.
- **No arbitrary cap on how many formations may exist or fight.** You may deploy and keep as many as you can pay for; reserves and supports are allowed. The limit is economic/logistical.

#### 5.4.2 Where supply, manpower and revenues come from

- **Controller's supply base:** a polity's daily supply capacity comes from the **key settlements and facilities it controls** (§10). Recommended base: each key settlement yields a supply quota per day (population/tier-based; scenario override); controlled facilities add supply: depots, factories, oil/fuel sites, ports (naval), and infrastructure. In an economy-off scenario like Tiny Planet, the scenario sets a flat yield per key settlement (e.g., 10 supply/day) plus any explicit depots — enough to maintain a few battalions, not an unlimited host.
- **Stock vs flow:** each polity has a `supply` pool (stockpile) and a daily flow (production from controlled sources minus upkeep). Surplus accumulates up to a cap; shortage draws down the stock. In economy-on games (Emutopia), supply production can be tied to existing equipment/fuel/factory output and stockpiles, or represented as a derived `supplyPoints` flow so the modern ledger stays the source of truth; exact integration is a tuning/implementation question (§15). In economy-off scenarios it is a scenario-defined flow.
- **Manpower (R4):** controlled settlements/regions provide a manpower pool — population/workforce available for recruitment, reinforcement and garrisons. The controller recruits from the **controlled** population; the sovereign does not get to recruit from it while it is controlled. Raised formations and replacements consume manpower; casualties reduce available manpower (and the population/workforce model should reflect it without double-counting the existing modern ledger population). Tiny Planet sets a simple per-side manpower pool/quota.
- **Revenues (R4):** tax/income and site output from controlled settlements/regions go to the controller (facilities, revenues, manpower — §10). Sovereignty does not take the income while control is lost.
- **Cut-off and distance:** v1: formations draw from the polity pool if supplied; a simple distance/cut-off check (e.g., formation out of friendly-controlled supply chain / beyond a supply radius) drops it to local stock and then to unsupplied readiness loss. Full supply-line pathing is later; the key test is that unsupported deployments degrade.

#### 5.4.3 Readiness effects (the balance)

- At each day/tick (and proportionally for sub-day skips), subtract upkeep from the polity's supply flow/stock. If the supply available is less than total upkeep:
  - A **shortfall ratio** applies: every formation's readiness drops by e.g. `k × (unmet/required)` per day; formations on the line/higher-priority sector may be prioritised over idle reserves (a command/supply priority policy), but **all unmaintained formations degrade** — reserves do not sit free.
  - When supply is met, readiness recovers slowly (e.g., +5–10 points/day when resting in friendly controlled territory; slower in contact; not at all when cut off).
- **Combat effect:** effective power `P_side` from §8.2 is multiplied by a readiness factor (e.g., `readiness/100`, or a curve such as `0.5 + 0.5 × readiness/100`; tune) and pace/travel may be reduced below a readiness threshold. A force with 200% of its supply base does not just get free extra power; it runs its supply down, loses readiness across the board and risks attrition. A lean, supplied force outperforms an oversized, starving one.
- **Attrition:** a formation at readiness 0 or below for sustained days takes attrition losses (e.g., 0.5–1% strength/day) and cannot launch Attacks/Captures or recover; this is the last step before a forced withdrawal, never a hidden instant deletion.
- **Frontage reserves are still useful:** a reserve that is paid for and supplied adds its 0.25 power share and can relieve the line; the owner's point is preserved — the cost of holding it is upkeep, not a ban.
- **Why this answers battalion/division spam:** 9 battalions on the line cost 9 supply/day (infantry); adding 9 more in reserve costs another 9/day; four divisions cost 36 supply/day. A controller whose key settlements yield, say, 12–20/day cannot sustain four divisions indefinitely: readiness falls and the extra power evaporates. The player chooses between more mass and sustainable readiness, and capturing key settlements (facilities, revenues, manpower) is how they expand the base. Actual yields/upkeep are tuned on Tiny Planet and Emutopia (§15).

#### 5.4.4 Interface with orders and combat

- Deploy/raise checks manpower and equipment stock; it applies starting readiness (e.g., 100 if supplied, lower if rushed) and adds the formation's upkeep from the next tick.
- `readiness` and supply state are shown on the unit card (readiness bar, supply status, upkeep/day) and in the operational report/AI prompt. Attacks/Captures are refused at readiness 0; low readiness warns.
- Supply and readiness are engine state, deterministic and saved; constants live in one versioned module (§12.1). Sub-day skips apply upkeep/readiness proportionally (`dt`), and no time-based supply state is lost across save/load.
- Naval supply reuses the same supply pool/control-rights model with the class supply values of §11.3.6 (deployment/sortie cost plus daily upkeep; replenishment ships carry cargo; ports refill); it is not a separate abstract economy.

#### 5.4.5 Tests (Stage 2 acceptance)

1. Deploying/raising a formation costs manpower/equipment; unlimited free full-strength divisions are impossible when the pool is finite.
2. 9 battalions vs 1 division sustained at equal supply are roughly equal; 10–18 battalions vs a division is decided by supply cost, not an arbitrary cap.
3. A force at 200% of supply capacity sees readiness fall and effective power drop accordingly; a supplied smaller force beats it.
4. Capturing a key settlement raises the controller's supply quota, revenues and manpower; losing it reverses them (with §10 control rights).
5. Readiness recovers in friendly territory and does not recover while cut off; readiness 0 blocks Attack/Capture and causes slow attrition.
6. Sub-day skips (6 h/12 h) apply fractional upkeep; 4×6 h and 1 day are consistent within the documented tolerance; save/reload preserves readiness and stock.

---

## 6. War, peace and orders

### 6.1 Hostility and war opening

- **Opposing** = owners on opposite sides of an **active war** (`world.wars`), including allies/co-belligerents named on its sides. Same side/friendly = no contact and no ZoC contest.
- **At peace** there is no automatic contact, battle or capture, even if formations overlap; moving through foreign territory at peace starts nothing. **Scenarios start at peace** (Emutopia vs Kiwiland has no war records or battlefields). Never auto-start a war to showcase the system; wars begin only through an explicit hostile order (or existing diplomacy/events).
- **War opens at order issue (settled; engine-owned, R4).** Issuing an **Attack** order on a foreign unit whose owner is not at war with the attacker's polity opens war immediately; issuing a **Capture** order on a foreign settlement/site likewise opens war immediately. War opens through an **engine-owned war-opening function** (e.g. `openWarAtOrderIssue(world, { aggressor, target, cause: "attack" | "capture", unitId, targetId })`) that creates exactly one `world.wars` record, applies relation/diplomacy effects and allies joining per existing rules, and emits an engine event, **before** movement or the timer begins. It works with no AI provider; the AI is told the war exists and cannot duplicate it. The player confirms first ("This will open war with X"). A Capture is not a peacetime land grab.
- **No auto-war at first contact.** Polities at peace never fight or capture merely because formations meet or overlap; contact exists only between opposing sides of an active war. After a war opens, any opposing formations already inside each other's ZoC are in contact immediately and form engagements at the next phase.
- **Friendly/ally targets** are refused; no war opens. **Already at war**: no new war, the order is simply issued.
- **War end / ceasefire (R4):** engagements end; Attack, Capture, Support and Withdraw orders clear; capture jobs cancel; units stay with no further losses. **Control stays as it stands** and control rights continue with the controller; **sovereignty never changes by capture** and formal transfer/recognition is out of scope for now (§10). No automatic resumption of old orders.
- **Who may issue what (v1):** land maneuver formations (infantry, irregular, armour/mechanized) issue Move, Attack, Capture, Hold, Withdraw and Support. Attack targets a foreign field formation (not a garrison — garrisons are neutralised by Capture of their site). Garrison/artillery cannot Attack or Capture. Naval formations may Attack foreign naval formations (war opens at issue; §11). Air formations are out of scope.

### 6.2 Orders

| Order | Issued by / target | Effect | Refused / blocked when |
|---|---|---|---|
| **Move** | Own land maneuver → destination | Micro-step movement under contact rules (§7). Cancels a Capture job and any Attack/Support order. Stops at contact; contact clears the order. | Engaged (move away only after Withdraw or push-back); withdrawing; pending/defeated; garrison/artillery/air/naval; destination < 60 km or invalid; during Withdraw cooldown, a destination entering any opposing ZoC. |
| **Attack** | Own land maneuver → foreign field unit; or own naval formation → foreign naval formation | If at peace: **opens war immediately**. Advances toward the target's current position in micro-steps; on contact (distance ≤ max ZoC) the order ends and the engagement takes over. Issued while in contact, it designates/joins that engagement without movement. Cancels a Capture job. | Friendly/ally target; target gone; attacker not a land maneuver formation (or not naval for a sea attack); withdrawing or in Withdraw cooldown; pending/defeated; garrison/artillery as attacker. |
| **Capture** | Own land maneuver → foreign site or key settlement | If at peace: **opens war immediately**. If the site is in the formation's ZoC, it camps (pinned) and the timer runs (§10.2). If not in ZoC, it moves toward the site under normal movement/contact rules; on entering its own ZoC at the site it stops and the timer starts. If contact stops it en route, the order ends and the engagement takes over (reissue after the battle). Cancels Move/Attack/Support. | Own/friendly site; non-maneuver formation; an active engagement's battle zone covers the site at issue; pending/defeated/withdrawing. A garrisoned site is allowed (assault). |
| **Hold** | Own unit | Cancels the pending Move/Attack/Capture/Support/Withdraw order; stays put, `posture: "holding"`, status `idle`; while engaged, holds and defends in place (clears attack intent, stays in the engagement). Defensive modifier in battle. | Pending/defeated. Does not break contact while engaged — use Withdraw. |
| **Withdraw** | Own engaged/in-contact land maneuver | Breaks contact: stops attacking, leaves the line, moves directly away from the engaged enemy to a safe distance outside all opposing ZoC (respecting other ZoC boundaries), takes extra losses while disengaging, and enters a cooldown during which it cannot re-enter contact. Full rules §9.1. Never automatic. | Not in contact/engaged (use Move/Hold); routed/defeated/pending; already withdrawing; in Withdraw cooldown. |
| **Support** | Own unengaged land maneuver → an engagement (or friendly engaged unit) | Moves under normal contact rules to a position within `SUPPORT_RADIUS_KM` of the engagement's contact/zone and outside all opposing ZoC, then holds as a supporting unit: contributes support power (§8.2) without being pinned or taking losses until contacted. If already in support position, simply holds. If contacted, or an enemy enters its ZoC, it becomes engaged and support ends. | Engaged; withdrawing; not a land maneuver formation; pending/defeated; target engagement ended. |

Additional rules: **no auto-resume** — contact, battle end, push-back, Withdraw, war end and Hold all leave the formation idle at its position; a new order is required. Orders are per formation. Attack while in contact joins/designates a target; Move while in contact is refused; Support is for unengaged formations; Withdraw is the only voluntary way out of contact. Capture and automatic coverage are separate: only an explicit Capture order (or standing automatic coverage, §10.2) accumulates progress; a unit merely moving through a site's area does not capture, and an explicit Capture mover stops as soon as the site is in its ZoC and begins the timer. Peacetime automatic capture does not exist: automatic coverage only runs against hostile sites at war.

**R4 targeting defaults:** v1 Attack is a move-to-contact/join order; the target selects the approach/engagement, and once in contact all units in the engagement fight as one cluster (no per-target focus fire). Artillery is a field formation and may be attacked like any other non-garrison unit (it projects no ZoC and cannot capture); garrisons are not Attack targets and are neutralised only by an explicit Capture assault (§10.2). Only one capture job may be active per formation.

### 6.3 Attack order details

The target is a foreign **unit id** (not a site; use Capture). The unit advances toward it, recomputing direction each micro-step at its normal redeploy pace. On contact the order ends and the engagement takes over; if already in contact at issue, the engagement is joined/designated immediately. If the war ends, the target is removed or the order is cancelled before contact, the order clears and the unit stays put. Friendly/ally targets are refused; against a polity at peace the order opens war at issue. If both sides move toward each other in the same micro-step, both stop at their last safe points on their own side of the boundary (§7.1).

---

## 7. Movement, ZoC and contact

### 7.1 Micro-step movement (no tunnelling, sub-day combat)

Replace the single-jump advance for land maneuver units with a synchronised micro-step loop inside the operational phase of each skip:

1. Elapsed time is the skip's real length (`elapsedDays`: 6 h = 0.25, 12 h = 0.5, 1 day = 1, 1 week = 7, 1 month = 30). Split it into micro-steps of at most **10 km of movement** (and/or 0.05 day), bounded by the fastest unit's speed; each micro-step carries a `dt` fraction of `elapsedDays`.
2. Each moving unit's next position is computed from its current position and remaining budget direction (`stepToward` for the micro-budget; existing sea/overland pace rules stay or are frozen per order at issue).
3. **Contact check before committing each micro-step:** for every mover and every opposing land maneuver formation in the spatial index (including stationary ones), if the segment would bring the distance to ≤ `max(zoc_mover, zoc_enemy)`, find the earliest entry point along the segment. Stop both formations at that **contact point** (the edge of the zone; if both are moving and cross in the same micro-step, both stop at their last safe points on their own side of the boundary). A unit already inside an opposing ZoC at the start is in contact immediately. A mover never crosses an opposing ZoC; its remaining budget is discarded for this skip.
4. Units not stopped continue; arrival uses the existing ≤ 60 km destination rule and prunes the order.
5. Deterministic order: all movers advance together; contacts in one micro-step are resolved sorted by unit id and nearest contact; a unit stopped earlier does not move again. Multiple contacts in one micro-step merge into the same engagement cluster (§8.1).
6. Withdrawing units move in the same loop under §9.1. Engaged units are pinned: they do not advance on their own while engaged, except for the automatic push-back/advance resolution of §8.2.

### 7.2 Contact consequences

- The mover's Move/Attack/Capture/Support order is **cleared** (not suspended, not auto-resumed). Status becomes `engaged`; posture cleared; `committedTo` = engagement id; the formation is pinned. When the engagement ends it is free and idle — the player or AI must issue a new order.
- Both sides are pinned at the contact point; a stationary defender is also pinned when contacted. A **meeting engagement** is created or merged at the contact point in the operational battle system (§8), never the fronts engine.
- Contact points are reported in events ("Contact near <place> — <units>"), cards ("Engaged near …") and on the map marker.
- **Move while already in contact** is disallowed (`unitMapMoveBlockReason` returns `"engaged"`/`"contact"`); the card offers Hold, Attack (join/target), Support (if unengaged) and Withdraw. No move-through.
- **Contact and capture:** a mover does not accumulate capture progress; only a stationary covering formation (idle/holding) or an explicit Capture order accumulates. A contact stop cancels an explicit Capture approach before the timer starts; the order must be reissued.
- **At peace:** none of this applies; formations pass through one another with no contact, no ZoC check and no capture.

### 7.3 Terrain and sea movement for land units

Land units can move over sea today (the `seaShare` mixed pace). For v1, ZoC, contact and push-back apply on the map plane regardless of terrain — a land formation's circle works over water too, and push-back may move a unit onto a coast or across water abstractly. Restricting contact/push-back to land/coastal ground needs per-step map lookups and is a tuning question (§15). The Tiny Planet Test Range's plain-sea background makes sea/land geometry easy to test either way.

---

## 8. The operational battle system

A lightweight, deterministic, **continuous-time (fractional-day)** combat resolver over map formations — the replacement for the fronts engine.

### 8.1 Engagements

- **Clustering:** an engagement is a connected cluster of opposing land maneuver units in contact, grouped per war (two sides). Edges: distance ≤ `max(zoc_a, zoc_b)` between opposing units; connected components become one engagement. Multiple units on either side merge into the same engagement rather than creating pairwise battles; touching engagements merge.
- **Engagement record** (`world.engagements`): id, warId, sides (owner lists), member units per side with role (`engaged`, `frontageReserve`, `support`, `withdrawing`), contact point/centroid, zone, startedAt, elapsed days, momentum/pressure per side, loss ledger, status (`active`/`ended`), last event/date. It is not a `battlefields` record; the fronts engine's records are separate and unused in this mode.
- **Battle zone:** the union of the ZoC circles of all **engaged** units on both sides (plus a small contact buffer, e.g., 5 km). A site inside any active engagement's zone is **under an active battlefield** → no capture. The zone grows/shrinks as units join, leave, rout or withdraw; new enemy units entering any engaged unit's ZoC join the engagement.
- **Roles:** **engaged** — in contact and within frontage; full power and losses. **Frontage reserve** — in contact but beyond frontage; `RESERVE_SHARE` of power, reduced losses, feeds the line as units ahead are lost or pushed (contact reserve, not operational reserve). **Support** — unengaged formations in support position (§6.2, §8.2); contribute power, not pinned, no losses until contacted. **Operational reserve** — unengaged formations in a sector's reserve area, not part of the engagement until ordered to Attack/Move/Support; operational command (§9.3) moves formations between reserve, line and support. **Withdrawing** — executing Withdraw while still in contact; no power, disengagement losses.
- **Escalation:** the engagement grows as reinforcements (units whose ZoC overlaps an engaged unit's, or that Move/Attack/Support into contact) join as engaged or frontage reserve; as support arrives within 60 km; and as reserves are committed beyond frontage. Display an escalation state (contact/skirmish → battle → major engagement) from committed power — a readout/event, not a separate mechanic.
- **End:** when no hostile pair remains in contact (distance > max ZoC), one side has no live engaged units left in contact (destroyed, pushed out, withdrawn), or the war ends. Survivors become `idle`/`holding`; orders were already cleared; supports return to holding; the record closes and yields event/log text. No automatic Move resumption.

### 8.2 Frontage, support, reserves and class power

At each micro-step (`dt` days), for every active engagement:

1. **Engaged power and frontage.** Per side, sort engaged units by `basePower` (then id). The first `FRONTAGE = 9` battalion-equivalents (sum of frontage costs) fight at full effect; engaged units beyond frontage are **frontage reserves**, counting at `RESERVE_SHARE = 0.25` of power and taking reduced losses. `FRONTAGE` is raised from Revision 2's 6 to **9** so a full division (weight 9) fits; it is a tuning constant and must be ≥ the largest echelon weight (or allow proportional overflow). **R4: no arbitrary caps** — frontage reserves and mass stay additive because coherent lines need them; every extra engaged, reserve or support formation costs upkeep, manpower and supply (§5.4), and when the controller's supply base cannot sustain them, readiness falls and effective power drops. Balance comes from that cost, not from banning or nerfing reserves.
2. **Support power.** Friendly land maneuver units not engaged and in support position — within `SUPPORT_RADIUS_KM = 60` km of the engagement contact/zone, outside opposing ZoC — add `SUPPORT_SHARE = 0.25` of their `basePower` each, capped at `SUPPORT_CAP = 0.5 × engaged power` of that side. They take no losses unless contacted; if an enemy enters their ZoC they become engaged and the battle escalates. Artillery/MLRS support is a later hook (`CLASS_POWER.artillery = 1.2` reserved).
3. **Effective power** `P_side = (engagedPower + supportPower) × readinessFactor(P_side units)`. `readinessFactor` comes from §5.4 (e.g. `0.5 + 0.5 × avgReadiness/100` or `readiness/100`; tune) so unsupported or oversized forces fight below their paper strength. Apply the difficulty edge (reuse `DIFFICULTY_EDGES` power/pace/reserves/mend mapped to combat: the side fighting a human gets its edge; difficulty never touches deterministic contact, capture or region-control rules) and small explicit modifiers (`posture: "holding"` defence bonus; terrain later).
4. **Attrition.** Each side loses strength at a rate proportional to the enemy's effective power and inversely to its own, e.g. `lossPerDay_side = ATTRITION_K × (P_enemy / max(P_own, 0.1))`, capped, distributed among its engaged/frontage-reserve units in proportion to their committed power (frontage reserves take `RESERVE_LOSS_SHARE` of the per-unit share). `ATTRITION_K` is tuned so equal battalions fight several days before a decision and a 2:1 edge wins in a few days; never delete a full-strength unit in one micro-step. Strength floors at 0; a unit at 0 is `defeated` and leaves the engagement. Apply `dt` proportionally so 6 h = 0.25 day of fighting.
5. **Momentum and push-back.** Track a per-side momentum from the power ratio (`ratio = (P_enemy − P_own) / (P_enemy + P_own)`; the losing side accumulates `ratio × dt`). When a side's momentum exceeds a threshold (e.g., 1.5 day-equivalents at a losing ratio) or its average engaged strength falls below a break point (e.g., 35%) with a losing ratio, it is **pushed back**: every engaged unit on that side moves `PUSHBACK_KM = 20 km` [tune] directly away from the enemy's power-weighted centroid (deterministic; seed-derived bearing if coincident); the winning side's engaged units may advance `ADVANCE_KM = 5 km` [tune] along the same axis; pushed units become `routed`/retreating for the remainder of the skip, lose a little extra strength/cohesion and have their orders cleared. **R4 invariants:** (a) **reset momentum to 0 after a push-back** (or a small negative fraction; tune) so a losing side is not pushed on every micro-step; (b) allow at most one push-back per engaged unit/engagement per `PUSHBACK_MIN_INTERVAL_HOURS` (default 6–12 h; tune) and cap the winner's advance per skip; (c) push direction is away from the enemy centroid, clamped to world bounds; if a pushed unit lands inside an enemy ZoC it is in contact again at the next interval/micro-step, and if it escapes all opposing ZoC the engagement may break; (d) push-back is automatic, clears orders, routs for the skip and applies a small extra loss, and never happens while winning. It remains the **automatic** retreat mechanism, distinct from Withdraw (§9.1): the 6–12 h push interval is not a Withdraw cooldown and it is never ordered.
6. **Break/end:** if one side's engaged units all leave contact (pushed out, defeated, withdrawn), the engagement ends; the winner holds. No auto-advance of old orders and no pursuit in v1.
7. **Events/log:** contact, engagement start/merge/escalation, support arrival, reserve commitment, push-back, rout/defeat, withdrawal, engagement end — deterministic entries with date/place for timeline and AI.

**Initial constants (tuning placeholders):**

| Constant | Initial value | Notes |
|---|---|---|
| `FRONTAGE` | 9 battalion-equivalents | Per side, per engagement; raised from 6 so a division fits |
| `RESERVE_SHARE` / `RESERVE_LOSS_SHARE` | 0.25 / 0.25 | Power share and relative loss share of frontage reserves (additive; **no arbitrary cap** — mass is balanced by supply/upkeep §5.4) |
| `SUPPORT_SHARE` / `SUPPORT_CAP` | 0.25 / 0.5 × engaged power | Per supporting formation / total cap |
| `SUPPORT_RADIUS_KM` | 60 | Support position / proximity |
| `ATTRITION_K` | calibrate | Equal battalions last days; 2:1 wins in a few days |
| `PUSHBACK_KM` / `ADVANCE_KM` | 20 / 5 | Per push-back event |
| Momentum reset / push-back interval | 0 after push / 6–12 h | No per-micro-step ping-pong; tune (§8.2 point 5) |
| Momentum threshold / break point | 1.5 day-equivalents / 35% | Push-back triggers |
| `DISENGAGE_LOSS_MULT` | 1.5 | Extra loss multiplier while withdrawing in contact (§9.1) |
| `WITHDRAW_SAFE_KM` / `WITHDRAW_COOLDOWN_HOURS` | 15 / 12 | Safe margin beyond enemy ZoC / no re-entry |
| `ROTATION_CADENCE_HOURS` / `ROTATION_ORDERS_PER_SECTOR` | 12 / 3 | Operational Command tick / order budget (§9.3) |

All arithmetic uses elapsed `dt`, so sub-day skips resolve fractional combat consistently. Tune with unit tests: equal battalions, 2:1, 3:1, brigade vs battalions, division frontage, support swing, multiple engagements.

**R4 supply/upkeep in battle.** A formation's readiness (0–100, §5.4) multiplies the side's effective power and pace; a side whose supply pool cannot cover upkeep loses readiness, and a formation at readiness 0 takes slow attrition and cannot Attack/Capture. Extra reserves/support thus cost upkeep every day whether they fight or not. The full supply/manpower model is §5.4; battle tests assume a supplied baseline unless testing shortage.

### 8.3 Player controls in battle (v1)

Hold keeps a unit on station/defending; Attack against a specific enemy joins/designates it; Support moves an unengaged formation to supporting position; Withdraw breaks contact; Move is blocked while engaged. Withdraw is the voluntary exit; push-back is the automatic result of losing the firefight; neither resumes an old Move order. Operational command (§9) is how a larger model rotates formations on/off the line on the player's behalf, using exactly these orders.

### 8.4 Determinism, difficulty and existing constants

We reuse the type power factors (1.0/1.6/1.2) and difficulty edges as starting points, but the new resolver is separate code and never calls `runFronts`, `openBattle`, `absorbUnit` or region flips. Resolution must be deterministic given (world, orders, elapsed days, seed); tie-breaking uses unit id and a seed-derived bearing for push-back direction.

---

## 9. Withdraw, relief in place and operational command (new system, written from scratch)

**R4 — this is not the removed fronts system.** The old fronts engine, its War Room, its staff and its "commanders" (`fronts/mind`, `warRoom.jsx`, `frontOrders`) are dead for land war and are not reused. **Operational Command** is a new system built from scratch on the operational order layer (§6.2). It is optional: the deterministic policy engine runs rotations with no model call at all; a larger model, if the player configures one, is only an input that writes policy or ordinary orders for the next skip. No front/sector/staff records from the old system exist or migrate; the fields below (`world.commandSectors`, `world.commandLog`) are new.

### 9.1 Withdraw / Break contact order

**What it is.** A voluntary disengagement from the current engagement(s). Available on the card for an own engaged (in-contact) land maneuver formation, and the order a operational commander uses to pull a unit off the line. Never automatic: losing a battle, low strength, an engagement ending or a new skip never triggers it. Automatic retreat is push-back only (§8.2).

**Execution** (same micro-step loop as movement):

1. At the next micro-step the formation stops attacking: Attack, Capture, Support and Hold intent clear, any Capture job is cancelled, and it becomes `status: "withdrawing"`, `posture: "withdrawing"`.
2. It **contributes no power** while disengaging (it cannot fight back), cannot capture or support, and remains a target while still inside an opposing ZoC.
3. It moves directly away from the power-weighted centroid of the opposing engaged units (or nearest opposing unit if in contact without an engagement record) at its normal redeploy pace (`WITHDRAW_SPEED_SHARE`, default 1.0) in normal micro-steps.
4. **Respecting ZoC.** It may move out through the ZoC of the formations it is engaged with — that is the act of breaking contact. It may **not** enter the ZoC of any other opposing formation: if the escape path crosses another hostile ZoC it stops at that boundary and is in contact with that formation (withdrawal blocked or partial; new contact reported).
5. **Safe distance.** It is safe once outside every opposing ZoC by a margin: distance > (largest opposing ZoC radius in the engagement) + `WITHDRAW_SAFE_KM` (default 15 km). The order then ends: `idle` at its position, posture cleared, cooldown starts.
6. **Losses while disengaging (R4: also for a whole-line withdrawal).** For each micro-step still inside any opposing engaged unit's ZoC, the withdrawing formation takes losses at `DISENGAGE_LOSS_MULT = 1.5` times its normal share, scaled by the enemy's engaged power covering it. This applies **whether or not other friendly formations remain in the line**: if every formation on a side withdraws at once, there is no "remaining line", and each withdrawing formation still takes disengagement fire while it is in enemy ZoC. That makes a general withdrawal under fire costly — the risk that makes rotation a decision, not a free reset.
7. **If it cannot get clear** within the skip's movement budget (or is boxed in) it remains in contact: the engagement stays active, the formation stays `withdrawing` (zero power, taking losses), and the order persists into the next skip. The player can cancel with Hold, resuming normal engaged fighting from the next micro-step; push-back ends the attempt normally. If the engagement ends for another reason, the order completes to safe distance if possible; otherwise the formation becomes idle.
8. **Cooldown.** On reaching safety the formation gets `withdrawCooldownUntil = now + WITHDRAW_COOLDOWN_HOURS` (default 12 h, tied to sub-day steps: a 6 h skip is not enough, a 12 h skip is). During cooldown, Attack, Capture, Support and any Move whose path would enter an opposing ZoC are refused; Move away and Hold are allowed. It cannot instantly re-enter the line.
9. **Cancellation:** no recall mid-micro-step; Hold cancels from the next micro-step; war end cancels. On completion old orders are gone — no auto-resume.

**Effects on the engagement.** Withdrawing units drop out of engaged power immediately, freeing frontage for the next formation in contact, and leave the engagement when out of all opposing ZoC. If all of a side's formations leave contact, the engagement ends and the other side holds the field. A withdrawing formation projects no ZoC, so it cannot pin the enemy; enemy units may advance once it is out, while its own escape respects enemy ZoC as above. It stops giving support, and leaving the battle zone can lift capture suppression once the engagement ends.

| | Withdraw (ordered) | Push-back (automatic) |
|---|---|---|
| Trigger | Explicit order from player or delegated operational commander | Losing momentum/strength threshold (§8.2) |
| Power / losses while leaving | 0 power; `DISENGAGE_LOSS_MULT` while in contact | Normal until pushed; normal attrition + small cohesion loss |
| Destination / after | Directly away through engaged enemies' ZoC to safe distance; idle, 12 h cooldown, cannot re-enter | `PUSHBACK_KM` away from enemy centroid; routed for the skip, then idle, no cooldown |
| If it cannot leave | Stays in contact, persists across skips, cancellable with Hold | May re-contact next micro-step if still in enemy ZoC |

### 9.2 Reserves, relief in place and battle handover

- **Operational reserve** = unengaged formations kept behind the line (sector reserve area or simply unassigned near the sector). **Frontage reserve** = engaged formations beyond `FRONTAGE` in contact. `commit` moves operational reserves to the line; the resolver turns them into engaged or frontage-reserve units on contact.
- **Committing a reserve:** the incoming formation gets an ordinary Attack order against a unit of the target engagement (or a Move to the contact point if no target); it travels in micro-steps, may be intercepted, and joins the engagement on contact, raising committed power and possibly the escalation readout; with frontage full it becomes a frontage reserve (0.25 share, reduced losses) until a slot opens.
- **Relief in place (`relieve`):** a composite manager action (outgoing, incoming) executed as ordinary orders with an engine-checked handover: (1) incoming gets Attack/Move-to-contact against the engagement; (2) outgoing keeps its engaged role; (3) each micro-step the engine checks the handover condition — incoming in contact with the engagement (or joined as frontage reserve); (4) once true, outgoing receives Withdraw, executed from the next micro-step (its zero-power/loss window overlaps the incoming's arrival — the line is never empty); (5) if the incoming is defeated, stopped elsewhere or the engagement ends first, the outgoing's pending Withdraw is cancelled and it keeps holding; the failure is logged. This is the only auto-sequenced pair; both halves are ordinary, visible and cancellable orders (a player Hold on the outgoing cancels the withdrawal).
- **Support:** a formation on a Support order sits within 60 km of the contact and outside opposing ZoC, contributing `SUPPORT_SHARE` (0.25) up to the cap (0.5 × engaged power) without being pinned. It can be released to reserve or committed to the line; if contacted it becomes engaged and the escalation grows.
- **Push-back feeds rotation:** a pushed-back formation leaves the line automatically (routed for the skip, orders cleared) and is visible to the manager as routing/reserve; after the skip it can be sent to a reserve point or re-committed with a new Attack order (no Withdraw cooldown applies). If no reserve fills the gap the sector becomes `pressured` then `broken` (§9.3).
- **Frontage relief:** replacing a depleted engaged unit with a fresh reserve restores engaged power and keeps frontage filled; a `relieve` during the 12 h post-Withdraw cooldown is not possible for the outgoing formation, so rotation plans account for cooldown and travel time. A withdrawing formation ends just outside enemy ZoC, not at an arbitrary reserve point; it reaches the reserve point only by a later Move.

### 9.3 Operational command / micromanagement mode

A new-from-scratch mode in which a larger model **optionally** manages the line of contact and chooses what to rotate on and off it. It is not the removed fronts system and not its War Room/staff: the commander is a new optional role on the operational order layer, configured by the player — it may be a separate, larger model or the turn's story model — and is called with a compact snapshot under its side's fog view. **Policy first:** the deterministic policy engine (below) performs routine rotation with **no model call**; the model sets policy or exceptions and writes direct rotation orders for the next skip. If no model is configured or the call fails, policy alone runs. Every action becomes an ordinary order on the same operational layer, validated and executed by the engine: **no teleporting, no bypassing contact, ZoC, capture, supply/readiness, cooldown or command rules, and no overruling of combat results.** In this section, **manager** and **commander** both mean this new optional operational commander.

**Sectors.** A **command sector** is a persisted command grouping (`world.commandSectors`), not a battlefield or region: it does not affect ZoC, contact, control, capture or battles by itself.

| Field | Meaning |
|---|---|
| `id`, `name`, `warId`, `owner` | Identity; the war and the polity whose formations it commands |
| `center {lng, lat}`, `radiusKm` | Area of the line/objective; default radius 100 km (range 60–150) |
| `priority`, `objective` | 1 high / 2 normal / 3 low — reserve allocation order and minimum-hold waivers; objective text or target ("Hold Redford and the western approach"), shown to the manager |
| `reservePoint {lng, lat}`, `assigned` | Where operational reserves gather (default behind the center, away from the enemy); unit ids under this sector's command (a formation belongs to at most one sector) |
| `minHold` | Minimum battalion-equivalents of non-withdrawing formations to keep in contact (default 2) |
| `delegation`, `policy` | `{ mode: "off" \| "advisory" \| "delegate", authority: "rotate" \| "sector" }`; rotation thresholds (§9.3) managed by the commander |
| `status`, `createdBy`, `updatedAt` | `idle` \| `held` \| `pressured` \| `broken` \| `abandoned`; provenance and last change |

Sectors are created by the player ("Create command sector here" on the map/engagement card, pre-filled from the contact point) or predefined by a scenario/AI. Unassigned formations are **army reserve** and untouched by any manager. With `rotate` authority a manager orders only `assigned` formations; with `sector` authority it may also pick up unassigned formations inside the sector radius. **R4:** v1 may first scope command to an engagement automatically (own formations in/near it plus reserves in reach) so delegation works before the player draws sectors; formal drawn sectors come with the sector-authority mode.

**What the manager receives (snapshot per skip / tick):**

- **Sector:** id, name, priority, objective, status, minHold, reserve point, delegation, authority, remaining order budget.
- **Own formations (assigned + nearby reserves):** unitId, name, echelon, maneuver class, strength %, supply/readiness % (simple readiness until land logistics exists), role (`engaged`, `frontageReserve`, `support`, `reserve`, `withdrawing`, `routing`), current order and time in it, position and distance to contact, cooldown remaining.
- **Frontage and hold:** frontage used vs `FRONTAGE` (9), hold value vs `minHold`, number of engaged formations.
- **Engagements:** id, contact point, committed power estimate per side, momentum/pressure (who is gaining), recent losses, escalation state, battle zone radius.
- **Enemy contact picture:** detected enemy formations inside/adjacent to the sector — id/name if known, echelon, class, observed strength (known or estimate), role, position; detected enemy reserves; nothing contact/detection rules do not expose.
- **Capture, control, support, reserves:** sites/key settlements in the sector, effective controllers and value, active capture jobs with progress/paused reason, battle-zone suppression, region contested/controlled state; support power vs cap; available operational reserves with travel-time estimate; unassigned formations in reach.
- **Events and audit:** contacts, push-backs, withdrawals, reliefs, rejections since the last report; current policy; recent log entries. The manager sees state and estimates, not future results or hidden enemy data.

**Orders the manager may issue:**

| Action | Becomes (ordinary layer order) | Constraints |
|---|---|---|
| `hold` | Hold for assigned line formations | Defensive posture; no movement; does not break contact |
| `commit` (unit → engagement/contact point) | Attack on a unit of the engagement (or Move to the contact point if none); joins on contact | Own operational reserve (unengaged, not withdrawing/routing); in `assigned` (or sector radius with `sector` authority); normal travel/interception; one order slot |
| `withdraw` (unit) | Withdraw order (§9.1) | Only an assigned engaged formation; refused if hold value after withdrawal would drop below `minHold`, unless priority 3 or `sector` authority with `abandon`; cooldown/loss rules apply |
| `relieve` (out → in) | Composite relief: incoming Attack/Move-to-contact, outgoing holds until incoming is in contact, then Withdraw (§9.2) | Both eligible and in the sector; outgoing not already withdrawing; incoming not cooling down; counts as two orders against budget |
| `support` (unit → engagement/unit) / release | Support order; a released supporter Holds or returns to reserve | Unit unengaged; support position within 60 km and outside enemy ZoC |
| `priority` (1–3), `objective` | Sets `sector.priority` / `sector.objective` | Guides reserve allocation and minimum-hold waivers; objective is informational (may name a site/key settlement/region) |
| `assign` / `release` (unit ↔ sector) | Adds/removes a formation in `sector.assigned` | `sector` authority only; own formations; unassigned or in this sector; within sector radius/reserve point or already assigned; release returns to army reserve |
| `reservePoint` (lng/lat) | Sets the reserve gathering point; reserves there get an ordinary Move to the new point | `sector` authority only; no teleport |
| `abandon` | Withdraw for all non-withdrawing assigned line formations; Move reserves/support to reserve point/fallback | `sector` authority only; explicit reason; sector becomes `abandoned`; delegation suspends; logged as voluntary |

**The manager may not:** create, delete, rename or clone formations or vessels; change strength, HP, payload, supply, equipment or readiness directly; set positions directly or teleport; change owners, control, sites or regions directly; declare/end wars or make diplomacy; issue Capture orders (capture stays a player/AI strategic order); touch formations outside its sector/authority or locked by the player; alter combat results, push-back, capture progress/timers, battle zones or the audit log.

**Engine validation and constraints.** Every manager action is validated as if a player issued it (ownership, role, range, cooldown, contact/ZoC, capture suppression, frontage, budget). Accepted orders go to `world.pendingUnitOrders` with `issuedBy: { kind: "frontManager", sectorId }` and execute in the same micro-step engine; from then on they are ordinary orders. Rejections are logged with the reason. **Budget:** at most `ROTATION_ORDERS_PER_SECTOR = 3` new orders per sector per 12 h tick (a `relieve` counts as 2; policy and model ticks share it), one pending order per formation. **Minimum hold:** `withdraw` and the outgoing half of `relieve` are refused if they would leave fewer than `minHold` battalion-equivalents of non-withdrawing engaged formations, unless priority is 3 or `abandon` is used (sector authority). **Player authority wins:** a formation can be locked (`playerOnly: true`) so no manager orders it; a direct player order cancels the manager's pending order for that formation and locks it for the current cadence. Switching delegation off/Advisory stops policy at the next tick; already-issued orders continue as ordinary orders and can be overridden individually. **No free reset:** committing reserves takes travel time; withdrawing costs losses and a 12 h cooldown; support needs a 60 km position; a relief can fail if the incoming is intercepted.

**Delegation, cadence and the larger model.**

- **Player-facing toggle:** per sector, `Delegation: Off | Advisory | Delegate — rotations | Delegate — sector`, default **Off** (game-level default Off too); the player opts in explicitly per sector. `Advisory` only writes proposals into the sector panel ("Proposed: relieve 1st Brigade with 4th Bn") which the player accepts, edits or rejects; nothing executes until accepted. `Delegate — rotations` enables `hold`, `commit`, `withdraw`, `relieve`, `support`, `priority`, `objective`; `Delegate — sector` adds `assign`, `release`, `reservePoint`, `abandon`.
- **Cadence tied to sub-day steps:** rotations are evaluated at a **rotation tick every `ROTATION_CADENCE_HOURS = 12` hours of elapsed game time**, plus at the start of each skip; orders execute in the micro-step loop (a relief ordered at hour 0 moves at the skip's pace; a 6 h skip issues at its start; the next tick falls after 12 h accumulated). To avoid calling a language model dozens of times inside a month-long skip, the manager submits a **rotation policy** at the skip boundary (and at each interactive tick); the engine evaluates it deterministically at every 12 h tick:

| Policy field | Meaning (default) |
|---|---|
| `rotateOutBelow` | Withdraw/relieve an engaged non-withdrawing formation below this strength % (default 40) |
| `keepEngaged` | Minimum non-withdrawing formations to keep in contact, on top of `minHold` (default 2) |
| `commitWhenFrontageBelow` | Commit the best available reserve if engaged frontage is below this fraction of `FRONTAGE` (default 0.75) |
| `commitWhenPowerGap` | Commit a reserve if enemy committed power exceeds own by this fraction (default 0.2) |
| `supportAt` | Attach a support unit when support power is below this fraction of `SUPPORT_CAP` (default 0.5) |
| `reservePoint` | Where reserves wait (default behind the sector center) |

  Policy actions execute as ordinary orders within the same validation, budget and minimum-hold rules and are logged with `source: "policy"`; the manager can replace the policy and issue direct rotation orders at the next skip boundary with a fresh snapshot. Engine-only skips without a model keep executing the last policy while delegation is on; with no policy set, no automatic rotations happen. Handover conditions, cooldown expiry and both halves of a relief are checked every micro-step.
- **Audit trail:** `world.commandLog` (capped, e.g., last 200 entries) records every proposal, acceptance, rejection, policy execution and relief handover: `at` (date and decimal day/time), round, skip index, sectorId, source (`player`/`manager`/`policy`), action, unit(s) (out/in), role change, manager reason (≤ 140 chars, optional), outcome (`issued`/`executed`/`rejected: reason`/`cancelled: reason`). The sector panel shows the log filtered by sector; timeline events are emitted for completed reliefs, sectors broken, sectors abandoned, and delegation/policy changes. The log answers "what did the model do and why".
- **Revoking:** switching delegation to Off/Advisory stops future manager/policy orders at the next tick; pending manager orders are cancelled unless already executed; direct player orders always win. Revocation and its reason are logged.

**Defeat condition if the line breaks.** **Hold value** = sum of frontage weights of the sector's non-withdrawing formations currently in contact with opposing formations inside the sector (engaged or frontage reserve); withdrawing and routing formations count zero. **Sector status** is evaluated every micro-step and reported each tick:

| Status | Condition | Meaning |
|---|---|---|
| `idle` | No assigned formation in contact and no enemy in the sector area | Quiet |
| `held` | Hold value ≥ `minHold` and at least one non-withdrawing formation in contact | The line holds |
| `pressured` | Hold value < `minHold`, or momentum strongly against with no reserve available, while still in contact | Warning: commit, support, relieve or plan a withdrawal |
| `broken` | No non-withdrawing friendly formation remains in contact in the sector while enemy formations are still present in contact or in the sector area (all line formations routed, defeated or withdrawn, and no reserve has taken over) | **The line has broken — sector defeat** |
| `abandoned` | Player or `sector`-authority manager ordered `abandon` | Voluntary concession |

**When a sector breaks:** (1) the sector is marked `broken`; an event and notification are raised ("Sector broken at <sector> — the line is open"); any delegation on it is **suspended** and reverts to the player, with the suspension and reason logged, so the manager stops feeding formations into a lost line. (2) The enemy is no longer pinned there: with no friendly engaged formations the engagement ends for the enemy side; enemy formations may advance freely and can start capturing key settlements/sites in the sector without a covering battle zone from it (all normal ZoC, garrison, capture-timer and contest rules still apply). (3) Surviving friendly formations are already out of contact (routed or withdrawn) and stay on the map where they are — no teleport to a fallback; the player must form a new line from reserves in other sectors or reissue orders; a broken sector can be re-created once a line re-forms. (4) **Consequences cascade through control, not directly:** a broken sector does not itself flip a region or site; it opens the road. If the enemy goes on to capture the region's key settlements, region control follows §10 (contested, then flipped). Losing an administrative key settlement/capital is a war-level defeat event for reporting and peace calculations, but v1 has no automatic total capitulation — the war continues under existing war/peace rules. An `abandon`ed sector has the same open-road effect but is recorded as a voluntary withdrawal, not a break, and delegation ends.

**Example (one tick).** Sector "Redland Gap", priority 1, `minHold` 3, reserve point 20 km behind the line; 1st Brigade engaged at 38%, 2nd Bn engaged at 70%, 3rd Bn supporting, 4th Bn in operational reserve at 96%. At the 12 h tick the policy `rotateOutBelow: 40` selects 1st Brigade and the manager issues `relieve(out: 1st Brigade, in: 4th Bn)`: 4th Bn Attacks into contact and joins (frontage 6 → 9); the handover condition holds, so 1st Brigade Withdraws (power 0, 1.5× losses while in contact) until outside enemy ZoC + 15 km, then idles with a 12 h cooldown. The log shows the issue, contact, withdrawal, safety and completion; 1st Brigade reaches the reserve point only by a later Move and cannot re-enter contact for 12 h. Had 4th Bn been stopped by another enemy's ZoC, the relief would be cancelled, 1st Brigade would keep holding, the rejection would be logged, and the manager could try another reserve at the next tick within budget.

---

### 9.4 Build order and the commander model (R4)

Operational Command is a new subsystem (Stage 5 in §16), built from scratch only after the land core and supply exist. It is delivered in this order:

1. **Deterministic policy engine first (no model).** A command sector or engagement scope, a compact snapshot built from the engine (own formations, roles, frontage, hold value, supply/readiness, cooldowns, contacts under fog, capture/control state, events/audit), and pure policy evaluation at each 12 h tick: hold, commit reserves, withdraw/replace, support, priority. Policy writes ordinary orders within budget (`ROTATION_ORDERS_PER_SECTOR = 3` per 12 h, relief counts 2), hold floor, cooldown and authority. Engine-only skips and AI-vs-AI rotation work with **no model call**; this is also the fallback whenever no model is configured or the call fails.
2. **Advisory / one-shot commander second.** An optional larger model (configured by the player — a separate, larger model or the turn's story model) is called at most once per skip (or per sector within a small budget) with the compact snapshot under its side's fog view, and returns policy changes and/or a few ordinary rotation orders/proposals for the **next** skip. Advisory proposals are shown to the player to accept, edit or reject; accepted ones become pending orders. The model never acts mid-skip, never receives raw hidden enemy state, and never edits formations/state directly.
3. **Delegate modes and sectors last.** Per-sector Off / Advisory / Delegate — rotations / Delegate — sector; auto-seeded sectors from engagements/contact so delegation works before the player learns sector drawing; player locks (`playerOnly`) and direct player orders always win; `assign`/`release`/`reservePoint`/`abandon`, the `relieve` handover state machine and line-break suspension come after the simple policy/advisory path is proven.

**Simplifications to lock now.** Merge the overlapping `minHold` and `keepEngaged` into one **hold floor** plus an explicit waiver for priority-3/`abandon`; scope v1 policy to an engagement or auto-seeded sector (formal drawn sectors later); keep the audit log (`world.commandLog`), budget, hold floor, cooldown and player lock from the first policy build because they are cheap and are what makes delegation safe; **no arbitrary formation caps** — the commander cannot create mass for free, and supply/upkeep/readiness (§5.4) constrains both sides; the commander cannot change supply/readiness, strength, HP, payload, control or sovereignty, and cannot issue Capture orders. The old fronts staff/commanders, War Room and `frontOrders` are never called; any similarity in purpose is intentional, no code or data is shared.

---

## 10. Site capture, control rights, key settlements and region control

**R4 decision — control, not sovereignty.** Capturing a key settlement gives the captor's side **control**: the use of the settlement's **facilities, revenues and manpower**. It does **not** change internationally recognised sovereignty or ownership. Formal territorial change, annexation and international recognition are out of scope for the Kiwiland–Emutopia conflict for now. Everything in this section is about de facto control on the map and in the economy; the nominal sovereign/owner remains as before until a later peace/annexation system says otherwise.

### 10.1 Key settlements and the control model

- **Designation.** Each land region that can change hands designates a non-empty set of **key settlements** as control points. They are stored in a persisted registry, not assumed to be economy tokens:

  `world.keySettlements = { [regionId]: [{ id, name, regionId, lng, lat, kind: "city" | "port" | "site", administrative?: true, city?: "Cairns", markerId?: "marker-port-cairns", tokenId?: "site-id", controller?: "polity", controllerSince?: date }] }`

  A key settlement can bind to a city feature, a world marker and/or an economy token; capturing it updates the registry, and any bound city marker, port, token and ledger row syncs from the registry controller. A city with no economy (Tiny Planet) is still a key settlement; a port or major site can be a key settlement when a scenario says so.
- **Settled default sets (R4):**
  - **Emutopia vs Kiwiland — all 19 authored cities are key settlements** (capitals plus every obvious city):
    - Emutopia: `EMU-WA` **Perth** (administrative), `EMU-NT` **Darwin** (admin), `EMU-SA` **Adelaide** (admin), `EMU-QLD` **Brisbane** (admin), `EMU-NSW` **Canberra** (admin; national capital) **+ Sydney**, `EMU-VIC` **Melbourne** (admin), `EMU-TAS` **Hobart** (admin).
    - Kiwiland: `KIW-NA` **Auckland** (admin), `KIW-WB` **Hamilton** (admin) **+ Tauranga**, `KIW-LN` **Wellington** (admin; national capital), `KIW-CS` **Christchurch** (admin), `KIW-SL` **Dunedin** (admin).
    - Kaguland: `KAG-N` **Driftwood Landing** (admin), `KAG-S` **Reefwatch** (admin), `KAG-I` **Port Kagu** (admin).
    - Cassowary Rebels: `CSW-NE` **Cairns** (admin; capital) **+ Townsville**.
    - Multi-key regions are therefore **New South Wales**, **North-East Australia** and **Waikato–Bay of Plenty**; all other regions have one key city. The eight ports (Port of Darwin, Port Hedland, Port Jackson, Port of Cairns, Port of Auckland, Port of Wellington, Driftwood Landing Port, Kagu Anchorage) are ordinary capturable sites, not key settlements, unless a scenario adds them later. Townsville and Port of Cairns remain separate entities (Townsville is a key city; Port of Cairns is a non-key port).
  - **Tiny Planet Test Range:** the four cities **Redport** (Redland West, admin), **Redford** (Redland East, admin), **Bluehaven** (Blueland West, admin), **Bluestone** (Blueland East, admin) — one key settlement per land region. Redport Harbour and Bluehaven Harbour are non-key ports (enclave/port-basing tests).
  - Ports or additional sites may be added as keys per scenario later (tuning, §15).
- **Holding a key settlement.** A side *holds* it when the settlement's effective controller is that side (its polity or a co-belligerent on the same war side). Control changes only by a completed capture under §10.2, an event/peace/GM transfer, or a region evaluation; passing through or camping nearby does not hold it.
- **Region control rule — "the set".** A region is controlled by the side that holds **all** of its key settlements:
  - **Controlled:** some side `S` holds every key settlement; `S` controls the region. For a single-key region this reduces to whoever holds that key.
  - **Contested:** key settlements are held by different sides (or one is not held by any belligerent). No side controls the region; the nominal owner remains the sovereign; the region is marked contested. Each side exercises control rights (§10.1.1) over the key settlements/sites it holds.
  - **Unchanged:** the nominal owner holds all keys; no belligerent has taken any.
  - A region with no key settlements cannot change control by operations.
  - `seatDecides: true` remains an optional per-region alternative (holding the administrative seat alone controls the region); default is the full set.
- **Administering polity:** the side controls the region; the administering polity is the captor of the administrative key settlement if that settlement is held by that side, otherwise the captor of the last key settlement completing the set. Coalition administration is open (§15). **Sovereignty never changes here:** the region's nominal owner/sovereign stays the recognised owner for ownership/recognition/peace terms; control is recorded separately.

#### 10.1.1 Control rights (R4)

The controller of a key settlement, and of a region once its key set is held, gets the use of:

| Right | What the controller gets | Notes |
|---|---|---|
| **Facilities** | Use and operation of the controlled settlement's and controlled region's sites and infrastructure: buildings operate for the controller (not merely idling as "occupied" because the owner differs); the controller may run production, construction/retool/expand/demolish, and use ports/airfields/depots. | Replaces the old "occupied buildings idle for their owner" behaviour for controlled territory: a captured site runs for its captor. Sovereign's former owner loses the use of those facilities while control is lost. |
| **Revenues** | Tax/income, GDP-related revenue and site outputs of controlled settlements/regions flow to the controller's ledger (with the economy on); in economy-off scenarios, scenario-defined revenue/supply yields. | The sovereign does not draw income from territory it does not control. Avoid double-counting when attributing population/GDP/tax. |
| **Manpower** | The population/workforce/recruitment pool of controlled settlements/regions: the controller recruits, reinforces and garrisons from it; the sovereign cannot recruit from it while it is controlled. Casualties/reinforcements draw on that pool (with the economy's population model and §5.4). | In economy-off scenarios, a per-side/scenario manpower pool or key-settlement quota. |
| **Supply base** | Supply capacity/stock (§5.4) from controlled key settlements and facilities; capturing expands the controller's sustainment, losing it shrinks it. | The economic foundation for the anti-spam lever. |
| **Sovereignty / title** | **Not transferred.** The recognised owner remains the sovereign; no annexation, no international recognition change in this build. | Formal territorial change is out of scope for now; a later peace/annexation system may recognise or reverse control. |

**Contested regions:** each side gets control rights over the key settlements and sites it holds (captured sites operate and yield for their captors), while region-level administration is suspended: no region-wide levy/yield; the nominal sovereign keeps title but not control of held settlements; the administrative-seat holder may get region-level civic rights (e.g. capital administration) as a tuning detail. Minimal v1: each side exercises the rights above over what it holds; no special region-wide yield exists unless the scenario defines one.

**Recapture and war end:** recapturing a key settlement transfers its control rights to the new captor (and its previous holder loses them). At a ceasefire/war end, control stays as it stands and no sovereignty changes; formal settlement/recognition is deferred (out of scope). Events/peace/GM transfers may override control or, in a future system, sovereignty; those paths reconcile the registry and sites the same way.

### 10.2 Capturing a site or key settlement

- **Targets:** hostile sites — owned/controlled by a polity on the opposing side of an active war — or a foreign site/key settlement targeted by an explicit Capture order, which opens war at issue (§6.1). A key settlement is captured exactly like a site; capturing it changes its `controller` and triggers the region evaluation of §10.1. **It does not change sovereignty.**
- **Covering formation:** an own **maneuver** formation (infantry/irregular or armour/mechanized; not artillery, garrison, air or naval) whose ZoC contains the settlement/site coordinates. Troops are camped/based **around** it; being within ZoC (40/60 km) is sufficient; the site is never "occupied" by the unit.
- **Automatic capture** requires the covering formation to be **stationary** (no Move/Attack/Support order; idle/holding on station, not passing through), sides at war, no garrison at the site and no opposing maneuver ZoC covering it. An **explicit Capture order** pins the formation (or moves it into ZoC first) and runs the timer even against a garrison.
- **One active capture job per formation (R4):** a covering formation runs **one** capture job at a time (explicit target, or the first site it covers). Other hostile sites in its ZoC wait/queue; no single battalion captures several sites in parallel. An explicit Capture targets one site.
- **Captor country** = owner of the covering formation that started the job; allied coverage can help deny/contest but does not steal credit.
- **Timer:** **3 days (72 h)** normal; **2 days (48 h)** if the site is undefended at that moment (no garrison and no opposing maneuver unit's ZoC covering it). Progress accrues in elapsed days (6 h = 0.25, 12 h = 0.5), shown as "Capturing — 1.5 / 3 days".
- **Contest and denial:** any opposing maneuver battalion (even moving) whose ZoC covers the site denies/contests: progress **pauses** (not reset) while denial stands; symmetric. A **garrison token** at the site contests: automatic hold does not progress; an explicit Capture is a **3-day assault** with the garrison contesting; on completion the garrison is neutralised/removed and the site captured. If another enemy maneuver battalion covers the site, the job pauses until denial clears. (Tuning: garrison alternative is defeat in an engagement first; recommended default is the explicit assault neutralising it.)
- **Coverage lost:** if no friendly stationary covering unit remains in the site's ZoC during a micro-step, progress resets to 0; losing all coverage cancels the job; a new covering unit starts from 0. Ordering the covering formation to Move/Attack/Support/Withdraw cancels its job.
- **Active battlefield:** while the site or key settlement lies in **any active engagement's battle zone** (union of engaged units' ZoC + buffer; §8.1), no capture progresses and no Capture order can start; existing progress is paused (kept) and resumes only when the battlefield no longer covers it and other conditions hold. **No capture while an active engagement covers the site/settlement.**
- **Completion:** the site's effective controller becomes the captor; for a key settlement its registry `controller` updates; any bound marker/token/label syncs. The site **operates for the captor** even while the region is still contested/enemy-held (enclave); the controller gets facilities, revenues and manpower from that settlement (§10.1.1); no destruction roll for a deliberate capture in v1. The covering formation stays and returns to idle/holding when its explicit order ends. If the site is a key settlement, run the region evaluation immediately (§10.1): it may make the region contested or hand the captor control of the region. Recapture follows the same rules and reverses the rights.
- **Key settlements use the same rules** — no shortcut capture; a capital is the same 3-day (2-day undefended) job, with its garrison/ZoC/battlefield contest rules.

### 10.3 Control rights in the ledger, sites and markers

- **Effective controller.** Add a settlement/key-settlement controller registry and a per-token `controller` (plus `capturedBy`, capture metadata). **Effective site controller** = the controller recorded for the key settlement/site, else the region controller if the region is controlled, else the token's own controller/default. Sovereignty (nominal owner) is separate and never overwritten by capture.
- **Sites operate for the controller.** For controlled territory, captured sites **run for their captor** — they are not merely occupied/idle because the nominal owner differs. `modernTick`, summary/ledger rows, markers, site cards, construction and site actions all use the effective controller: owner **and** controller both equal the captor, or the controller holds the rights; the sovereign former owner loses output/revenue/manpower. The old "foreign controller → occupied and idle" rule is replaced for captured/controlled sites; a third-party/occupied state can remain for other cases. No capture-destruction roll for deliberate capture in v1.
- **Revenues and manpower attribution.** With the economy on, attribute the controlled settlement/region's population, workforce, housing/office use, GDP/tax and site output to the controller's ledger, not the sovereign's; the controller recruits/reinforces from that manpower. This needs a defined mapping in the ledger projection (country stats by controller vs sovereign title; avoid double counting). With the economy off (Tiny Planet), use scenario-defined supply/revenue/manpower yields per key settlement.
- **Contested regions:** each side keeps the sites/key settlements it holds and exercises control rights over them; region-level yields (if any exist beyond sites) are suspended; nominal sovereign keeps title. When the key set completes, all sites in the region move to the controlling side's controller (enclaves cleared; the winning side already holds the keys); losing control reverses that.
- **Markers and cards:** key settlements show current controller (and contested state); city labels/markers follow control; captured facility cards show controller and the rights in use. A settlement captured without an economy token (Tiny Planet city) still flips controller and region evaluation.
- **Events/peace/GM transfers** override operational control and reset controllers through the same reconciliation; formal sovereignty changes are out of scope for now.

### 10.4 Settled, recommended and open

- **Settled (owner decisions):** control on key settlement capture gives the controller facilities, revenues and manpower; control is distinct from internationally recognised territorial change; formal territorial change is out of scope for the Kiwiland–Emutopia conflict for now; key settlements are the control points; troops on the map capture them; the region is controlled by its key settlement set; split keys make a region contested; sites and rights follow control; garrisons and maneuver ZoC denial apply to settlements; no capture under an active engagement; operational region control is in scope; key sets: all 19 Emutopia/Kiwiland cities and Tiny Planet's four cities (R4).
- **Recommended defaults (tunable):** full-set rule (seatDecides optional); administrative polity = captor of the seat, else captor of the last key; one capture job per formation; explicit Capture against a garrison = 3-day assault neutralising it; 3-day normal / 2-day undefended; captured sites run at full operation for the controller; contested region-level yields suspended; control stays as it stands at ceasefire; supply/manpower/revenue yields per city population/tier with scenario overrides.
- **Open for tuning (§15):** supply/manpower/revenue yield numbers; whether ports/major sites are added as keys; seatDecides; coalition administration; contested region-level rights; war-end default if a player wants control to revert; how population/GDP/tax are attributed for country stats vs controller; whether facilities of non-key sites in a controlled region all follow control (recommended) or only sites in held key settlements.

---

## 11. Naval forces: classes, tracking and sea rules

### 11.1 Scope and status

**Landed in `.13`:** the 12 ship classes exist as data in `src/runtime/navalVessels.js` (ratings, hit points, payload capacities/fits, radar, supply need/carried) plus flat per-unit tracking of `shipClass`, current/max HP and payload/loadout, preserved by the schema/exporter, shown on the deploy form/card and tested. Tiny Planet fields all 12 classes per side (24 one-ship naval formations). **R4 adds to the design:** multi-vessel formations/task groups (`vessels[]`, §11.5); shared fog-of-war detection (§11.4) instead of a naval-only sensor rule; break-off rules for long skips (§11.3.2); supply semantics aligned with §5.4. **Not implemented:** any sea combat resolution, detection, interception, damage, supply consumption, formation grouping/splitting, coastal fire, amphibious lift or blockade by the class layer; this section is the design for that layer.

**Relation to the existing naval layer.** `src/runtime/naval/` (fleet aggregate strength + posture, day rounds, blockade) is the current behaviour and is unchanged; with `battlefields: false` it does not run (§3.3). The class layer below is the intended operational sea resolver: it keeps the formation as a `world.units` naval unit with `vessels[]`, keeps posture-style orders (seek battle, patrol, hold/stand off, withdraw, blockade, escort, transit), and adds per-vessel classes, weapon roles, detection (shared fog), interception, HP, damage allocation and supply. It runs for formations carrying classed vessels; unclassed/legacy fleets (e.g. Emutopia's Coral Sea Fleet if left generic) keep the aggregate path in fronts-on games. Whether the class layer eventually supersedes the aggregate step entirely is a later decision (§16); the `navies` switch remains the gate, and all class data/tracking are inert while no formation carries classed vessels.

### 11.2 The 12 ship classes

Ratings: **None = 0, Bad = 25, Meh = 50, Good = 75, Excellent = 100.** `—` means none / not applicable. These are the exact values for the data slice.

**Table A — defence, offence and durability**

| Class (`id`) | Name | AD | MD | AS | ASW | HP |
|---|---|---|---|---|---|---|
| `carrier` | Aircraft carrier (Queen Elizabeth-class, no aircraft) | Excellent | None | Excellent | Good | 120 |
| `arsenal-cruiser` | Guided-missile battleship / arsenal cruiser | Good | Excellent | Good | Meh | 90 |
| `cruiser` | Ticonderoga-style cruiser | Good | Excellent | Meh | Meh | 55 |
| `destroyer` | Air-defense / ASW destroyer | Good | Good | Bad | Excellent | 45 |
| `frigate` | ASW / limited area air defense frigate | Bad | Bad | Bad | Good | 32 |
| `attack-submarine` | Diesel-electric attack submarine | None | None | Excellent | Excellent | 24 |
| `cruise-submarine` | Diesel-electric cruise-missile submarine | None | None | Excellent | Good | 28 |
| `ballistic-submarine` | Conventional ballistic-missile submarine | None | None | Meh | Meh | 34 |
| `replenishment-ship` | Fleet replenishment ship | None | None | None | None | 55 |
| `uav-carrier` | UAV carrier / amphibious assault ship | None | None | Meh | Meh | 65 |
| `helicopter-carrier` | Helicopter carrier / amphibious assault ship | None | None | Meh | Meh | 70 |
| `lst` | Landing ship medium / LST | None | None | None | None | 22 |

**Table B — payloads, radar and supply**

| Class (`id`) | Air squadrons carried | Ballistic missile payload (BM) | Cruise missile payload | Interceptor payload | Radar | Supply need | Carries supply |
|---|---|---|---|---|---|---|---|
| `carrier` | 6 | 0 | 72 (Shahed-class one-way attack drones) | 0 | none | 50 | 50 |
| `arsenal-cruiser` | 0 | 36 (BM fit) | 72 (cruise fit) | 4 Any | Space/terminal/air defense | 30 | — |
| `cruiser` | 0 | 18 (BM fit) | 36 (cruise fit) | 3 Any | Space/terminal/air defense | 20 | — |
| `destroyer` | 0 | 0 | 0 | 2 SAM/Low | Terminal/air defense | 10 | — |
| `frigate` | 0 | 0 | 0 | 0.5 SAM only | Air defense | 5 | — |
| `attack-submarine` | — | — | — | — | — | 5 | — |
| `cruise-submarine` | — | — | 18 | — | — | 5 | — |
| `ballistic-submarine` | — | 18 | — | — | — | 10 | — |
| `replenishment-ship` | — | — | — | — | — | — | 50 |
| `uav-carrier` | 4 | — | 72 (Shahed-class one-way attack drones) | — | — | 20 | 30 |
| `helicopter-carrier` | 4 | — | — | — | — | 20 | 30 |
| `lst` | — | — | — | — | — | 1 | — |

**Payload semantics.**

- **Air squadrons carried are a capacity, not aircraft owned.** Aircraft/squadrons are bought separately; the **current loadout is tracked separately and defaults to 0** (a carrier with 0 loadout is the "no aircraft" carrier; capacities are 6 for `carrier` and 4 for `uav-carrier`/`helicopter-carrier`).
- **BM vs cruise are mutually exclusive fits on `arsenal-cruiser` and `cruiser`:** a vessel is fitted for one, never both — `arsenal-cruiser` carries 36 BM **or** 72 cruise; `cruiser` carries 18 BM **or** 36 cruise. The fit is chosen when the vessel is created/built/refitted; current payload is tracked for the chosen fit.
- **Interceptor payload** covers AA / point-defence / SAM interceptor bundles and may be fractional (`frigate` 0.5). Interceptor **types**: `Any` — any incoming tier: ballistic, cruise and aircraft (arsenal-cruiser 4, cruiser 3); `SAM/Low` — low/terminal-tier SAM: aircraft and air-breathing missiles (cruise, one-way attack drones), not ballistic (destroyer 2); `SAM only` — area SAM: aircraft and cruise missiles, not ballistic; the frigate carries 0.5 of a bundle (limited area air defence).
- **Current payload is tracked per vessel alongside HP current/max.** Vessel record (field names illustrative): `{ id, classId, name, hp: { current, max }, payload: { air, bm, cruise, interceptors }, fit?, status }`. In the data slice, HP current = max; BM/cruise/interceptor current default to the class fit (with the chosen BM-or-cruise option); air current defaults to 0.
- **Hit points are a durability pool for the combat slice**; they are not consumed in this UI/data slice. Combat (§11.3) reduces them; at 0 the vessel is sunk/out of action.
- **Supply need** is read as relative supply points consumed per day at sea; **carries supply** is the vessel's supply cargo capacity. `replenishment-ship` has need `—` (it is a supplier, not a consumer in this table) and carries 50; `lst` needs 1; submarines need 5–10. Units/scaling are relative and tuned (§15).
- **Radar:** `none` (carrier; no radar listed for submarines, UAV/helicopter carriers, replenishment and LST → `—`), `Air defense` (frigate), `Terminal/air defense` (destroyer), `Space/terminal/air defense` (arsenal-cruiser, cruiser). Radar is about detection, early warning and cueing (§11.3.1, §11.3.7); a ship with `none` fights on off-board cueing from escorts, aircraft or shore.

### 11.3 Sea rules design

A ship-class, role-based, **one-day-turn** combat model with detection before combat. All numbers below are tuning placeholders unless stated.

#### 11.3.1 Detection before combat

**R4:** naval detection is one domain of the shared fog-of-war model (§11.4). The sensors, bands and contact states below are the naval sensor layer of that model; the same perception engine must serve land and air too. Until the shared fog lands, tuning may run explicit full observation (all vessels visible/targetable), with detection only affecting initiative/ambush once implemented. The initiative/ambush/targeting rules below still apply under fog.

- **Sensors:** each side builds a contact picture before any shot: ship radar (per class), ASW sonar/helos, loaded aircraft squadrons scouting, submarines' passive sonar/ESM, and off-board cueing from allies or shore. Detection is checked before combat each day (and when fleets enter reach).
- **Detection bands [tune]:** `Space/terminal/air defense` radar sees air/missile tracks and surface contacts farthest (e.g., 600–800 km, and cues ballistic interception); `Terminal/air defense` ~350 km; `Air defense` ~200 km; `none` ~0 organic (visual/off-board only, e.g., 50 km). Loaded carrier air extends the picture 300–600 km ahead. Submarines are normally **undetected**; ASW platforms detect them only at short range (~60–120 km, scaled by ASW rating) or when a submarine fires (revealed for that round). Submarines never emit radar. EMCON (radar emission revealing position) is a later refinement; default: radar-equipped ships emit.
- **Contact states:** unknown → detected (track) → identified (class known). Only **detected** formations/vessels can be targeted. A side that has detected nothing cannot launch (except a submarine ambush at close range). Detection sets **initiative**: the side that detects first may choose to engage, stand off or avoid; a submarine undetected when it attacks gets the first salvo (ambush) before ASW can react.
- **Carriers stand off:** carriers (and UAV/helicopter carriers) keep beyond enemy anti-ship/ballistic reach and project loaded aircraft/drones. Their `AD Excellent` and aircraft defend them, but with `MD None`, 0 interceptors and no radar they depend on escorts (arsenal-cruiser/cruiser/destroyer) for missile defence and cueing.

#### 11.3.2 One-day turns

Sea combat advances in **one-day rounds**: one round per completed day of elapsed time (a 6 h or 12 h skip accumulates; the first round resolves at the next day boundary; a month skip runs 30 rounds). Contact/detection may be established on any skip boundary, but shots resolve on day rounds. **Round sequence** (both sides simultaneous unless stated):

1. **Detection and contact update** — contacts, identification, initiative, ambush eligibility.
2. **Posture, targets and fire plan** — each fleet's posture (seek battle, patrol, hold/stand off, withdraw, blockade, escort, transit) and target priorities; how many missiles/aircraft/torpedoes to launch.
3. **Launch** — loaded aircraft squadrons generate sorties; surface ships and submarines launch anti-ship/land-attack/ballistic missiles up to a per-class daily launch rate; interceptor payload is held for defence. Launches use forces alive at round start.
4. **Interception** — the defender's eligible interceptors (by type), AD/MD ratings and radar cueing engage incoming salvos; interceptor bundles are consumed; leakers are computed (§11.3.4).
5. **Hit resolution and damage** — leakers expect/roll hits, are allocated to detected targets, damage reduces HP; 0 HP = sunk; low HP = degraded.
6. **ASW and submarine combat** — submarines that fired may be detected; ASW platforms attack detected submarines; undetected submarines may disengage; subs attack surface ships with torpedoes/anti-ship weapons.
7. **Supply, damage control, repair, reload, air-wing replenishment** — daily supply consumption; at-sea damage control only; port repair/reload when in port (§11.3.5–11.3.6).
8. **Break-off and disengagement** — a side may withdraw (posture `withdrawing`); a mauled side breaks off; an engagement ends when no hostile vessels remain in reach or one side withdraws out of reach.
9. **Events/log** — detection, launch, interception, hits, sinking, break-off, supply state, for the timeline and AI. Weather, sea state and night are future modifiers (hook).

**R4 break-off (long skips).** A 30-day skip runs up to 30 daily rounds; without a default break-off a fleet can be annihilated inside one skip before the player sees it. Add standing break-off rules: a formation with a crippled vessel, heavy total HP loss (e.g. >40–50%), low/zero supply, or on patrol/escort/transit posture disengages after a damage round (posture `withdrawing`, moves out of reach) and does not fight to destruction; only `seek battle`/assault keeps fighting. Report a naval engagement as one resolved battle (with rounds/time) rather than 30 invisible ticks. Tune thresholds (§15).

#### 11.3.3 Facing and role matchups

| Threat / attacker | What defends | Relevant stats |
|---|---|---|
| Aircraft / air strike | Fleet AD, interceptors, carrier air combat air patrol | `AD` rating; interceptor type `Any`/`SAM/Low`/`SAM only`; attacker's `AS` and loaded air squadrons; aircraft losses to AD |
| Cruise missiles / one-way attack drones (Shahed) | AD + interceptors + point defence; MD contributes in the terminal tier | `AD`; any interceptor type; attacker's `cruise` payload (arsenal/cruiser cruise fit, carrier, uav-carrier, cruise-submarine, land launchers) |
| Ballistic missiles | MD + `Any` interceptors + Space/terminal radar cueing; AD alone is not enough | `MD`; `Any` interceptors; attacker's `BM` payload (arsenal-cruiser 36 in BM fit, cruiser 18, ballistic-submarine 18, land launchers) |
| Surface ships (anti-ship) | AD/MD/interceptors vs incoming anti-ship missiles; AS for counter-fire; carriers strike from stand-off with aircraft | Attacker's `AS` and cruise/air payload; defender's `AD`, `MD`, interceptors, `AS` |
| Submarines (ASW) | ASW platforms detect and attack submarines: destroyer Excellent, attack-submarine Excellent, frigate Good, carrier Good, cruise-submarine Good, helicopter/UAV carriers and ballistic-sub Meh; attack-submarines hunt ships and subs | `ASW` rating vs submarine HP; the sub's `AD`/`MD` are None — once detected it cannot intercept and relies on stealth or evasion |
| Submarine attacks | Undetected submarine first salvo: torpedoes / anti-ship missiles / cruise; attack-submarine and cruise-submarine best (AS Excellent) | Attacker's `AS`, payload; ambush initiative; detection reveal after firing |
| Replenishment, LST, auxiliaries | No combat; supply or lift; need escorts | — |
| UAV / helicopter carriers | Air 4 each; `uav-carrier` adds 72 Shahed cruise; ASW Meh; carries 30 supply; amphibious assault / light carrier; AD/MD None | Escorts required; air and drones for strike/scout |
| Carrier | AD Excellent, AS Excellent, ASW Good, HP 120, air 6, cruise 72 drones, MD None, 0 interceptors, no radar | Stands off; air wing/drones strike; escorts provide missile defence and cueing |

**Facing** is by weapon role, not physical side: `AD` faces air/cruise, `MD` faces ballistic, `AS` faces surface ships, `ASW` faces submarines. A rating of `None` (0) means the platform cannot play that role at all (a submarine cannot intercept aircraft or missiles; a replenishment ship cannot fight). Ratings translate to capability `0 / 0.25 / 0.5 / 0.75 / 1.0`; ranges and launch rates are separate, tunable constants.

#### 11.3.4 Salvo and engagement resolution sketch

Starting formulas (all [tune]):

1. **Launch.** Each side chooses targets and salvo sizes from detected enemies. Anti-ship/cruise/ballistic launches: each vessel with the relevant payload and rating > 0 launches up to `LAUNCH_RATE` per day (e.g., up to 6–12 missiles per ship per day, capped by current payload). Air-breathing anti-ship/cruise missiles use `cruise` payload; a submarine's torpedo/anti-ship attack uses `AS` with the same launch allowance. Air strike: each loaded squadron generates `SORTIE_RATE` sorties per day; strike strength uses the carrier's `AS` rating and current aircraft; aircraft may be attrited by defending AD/interceptors. Ballistic: `BM` payload under the same launch allowance; only `MD` + `Any` + space/terminal cueing can intercept.
2. **Interception.** For each incoming threat type, eligible interceptor bundles: `Any` covers ballistic, cruise and aircraft; `SAM/Low` and `SAM only` cover aircraft and cruise only. Each bundle neutralises up to `MISSILES_PER_BUNDLE` incoming munitions (e.g., 2), modified by the defender's relevant rating (`AD` for air/cruise, `MD` for ballistic) and a **cueing factor** (1.0 with an appropriate radar, 0.5 without own/off-board cueing). Interceptor payload current is consumed by bundles used; when exhausted the fleet is defenceless against that tier until reloaded in port. `intercepted = min(incoming, eligibleBundles × bundleStrength × rating × MISSILES_PER_BUNDLE × cueing)`; `leakers = incoming − intercepted`.
3. **Hit resolution and damage.** Each leaker has hit probability `P_HIT` (e.g., 0.6 anti-ship/cruise, 0.5 air-delivered, 0.7 torpedoes). Expected hits are allocated to detected enemy vessels by the attacker's target priority (default suggestion: carriers, replenishment and amphibious ships first, then escorts) or proportionally; defender decoy/point-defence allocation is a tuning refinement. Each hit reduces HP by the warhead value: `DMG_AS/CRUISE = 8`, `DMG_BM = 12`, `DMG_AIR = 6`, `DMG_TORPEDO = 10` (tune). Cap hits per vessel per round (e.g., 2) so no single salvo deletes a fleet; overflow goes to the next priority target or is wasted. HP floors at 0 → sunk/out of action. Below 25% max → **crippled** (ratings × 0.5, must withdraw/repair); 25–50% → **damaged** (ratings × 0.75) (tune).
4. **Submarine ambush and ASW.** An undetected submarine (group) that attacks fires first (launch resolves before the defender returns fire); then an ASW detection check runs from the defender's `ASW` platforms; detected submarines can be attacked in the ASW phase (`ASW` rating × attack strength vs submarine HP; subs with `AD`/`MD` None cannot intercept). Undetected submarines may disengage freely.
5. **Simultaneity.** Both sides' launches in a round use forces alive at round start; damage lands after all launches resolve, so losses this round do not silence this round's outgoing fire. Break-off is checked after damage.
6. **Readiness and supply modifier.** A fleet with no supply left fights at readiness 0.5 (ratings × 0.5, launch rate × 0.5, speed × 0.5, must return to port); a resupplied fleet fights at 1.0. Interceptor, missile and air payloads are consumed as used and only restored in port (aircraft at a carrier/port).

#### 11.3.5 Hit points, damage, repair and ports

- **HP** is per vessel (current/max); at 0 the vessel is sunk/knocked out and removed from its fleet; a fleet with no vessels is gone. A fleet's map `strength` (0–100) may be derived from total HP percentage for compatibility and display.
- **At sea:** damage control only — no HP restored (or a small fraction up to a ceiling; tune); crippled vessels should withdraw. No at-sea reload of VLS/missiles, interceptors or aircraft.
- **In port:** a friendly/controlled port with repair capacity restores HP at `PORT_REPAIR_HP_PER_DAY` (e.g., 10% of max per day, tune), costs supply/IC, refills carried supply, reloads the chosen BM-or-cruise fit, interceptors and air loadout, and replenishes aircraft losses (aircraft bought separately). A **blockaded** port cannot resupply, repair or reload.
- **Captured/contested ports:** only ports controlled by the fleet's side/controller provide repair and reload; losing the port changes basing. Repair capacity/cost is a future economy hook.
- **Replenishment ships** transfer supply at sea but **cannot reload VLS**; they do not repair HP.

#### 11.3.6 Fleet supply, basing and endurance

- A **fleet** is a naval formation (`world.units`, type `naval`) with a list of vessels; its speed is the slowest vessel's; its posture and destination are its orders; it lives on the map (sea areas, open ocean, coastal waters).
- **Supply pool (R4 — align with §5.4):** each vessel has `carries supply` (current/max) and a `supply need`. The reference reads `supply need` as the supply required to deploy/operate away from port ("if the supply requirement is met by fleet replenishment, the vessel can deploy anywhere as opposed to starting in port"), not necessarily a per-day burn; under a literal per-day reading a carrier (50 need / 50 carried) is dry after one day and a destroyer (10 need / 0 carried) cannot leave port without a replenishment ship. Recommended model: treat `supply need` as the **sortie/deployment (and refit) cost**, and derive any daily upkeep from the shared §5.4 supply pool (e.g. a fraction of need per day; tune), with replenishment ships carrying 50 and port resupply refilling. The fleet pool is the sum of current carried supply; `replenishment-ship` is a supply source, not a consumer in the table. Carrier 50 carried; UAV and helicopter carriers 30 carried; LST 1; submarines 5–10; escorts 5–30. Pin the model and numbers before coding endurance (§15).
- **At sea:** each day subtract the fleet's total supply need (excluding the replenishment ship's `—`) from the pool; a replenishment ship may transfer up to its cargo to other vessels (rate [tune], e.g., 50 per day across the fleet). When the pool reaches 0, readiness drops (above) and the fleet should return to port. **In port:** resupply refills each vessel's carried supply to max and reloads payloads/air; a fleet without a friendly port relies on replenishment ships.
- **Basing:** ports are site markers/regions; a fleet's home port and any captured port it can use determine repair and refit. Diesel-electric submarines operate from port and can receive supply but do not reload VLS or aircraft at sea. Range is expressed through supply endurance, not separate fuel.

#### 11.3.7 Radar, cueing and signature

- Radar determines how early and how well a fleet sees: `Space/terminal/air defense` (arsenal-cruiser, cruiser) is the widest surveillance and the only tier that cues ballistic interception; `Terminal/air defense` (destroyer) cues terminal/low-tier interception; `Air defense` (frigate) is shorter-range surveillance/area cueing; `none` relies on escorts, aircraft or shore. Without relevant cueing, interception/MD effectiveness is halved (tune).
- Radar also gives early warning (initiative) and identifies targets (class known). Radar emission is a signature: emitting ships are easier to detect; submarines never emit. EMCON is a future refinement.
- The carrier's `none`, `MD None` and 0 interceptors are why it stands off and travels with missile-defence escorts; the arsenal-cruiser/cruiser are the fleet's radar and missile-defence backbone; the destroyer is the close escort/cueing node; the frigate is a cheap ASW picket with limited area defence; submarines are stealth strike/anti-ship platforms that become very vulnerable once detected.

#### 11.3.8 Interaction with the operational land system

| Interaction | Design |
|---|---|
| **Coastal fire support / bombardment** | Ships with `AS`, cruise, `BM` or loaded air squadrons within reach of a land engagement or site may strike land formations or garrisons, consuming payload per day. Recommended: a fleet on a support/strike mission adds `NAVAL_SUPPORT_SHARE` of its offensive power (e.g., 0.25, capped) to the support term of a land engagement within reach, like artillery support; it may also **suppress a garrison** (the garrison stops contesting an automatic capture while fired on) or weaken a site's defenders. Ships never capture sites, key settlements or regions; a land formation with ZoC and the Capture timer is still required. Land-based air defence may intercept shore strikes (hook). |
| **Transport and amphibious lift** | `lst`, `uav-carrier` and `helicopter-carrier` carry land formations: embark at a friendly port (LST may load at a coast), transit at fleet speed under micro-steps, land at a friendly port or hostile coast (assault landing places the land formation on the map at the coast with a normal order; no teleport inland). Embarked land formations are cargo: no ZoC, no combat, no capture, not on the map. Enemy fleets/air may intercept the convoy; escorts and air cover defend. Lift capacities are not in the owner's data: proposed defaults `lst` 1, `uav-carrier` 2, `helicopter-carrier` 2 battalion-equivalents (tune). Front transports (`seaTransport` in `runtime/fronts/transports.js`) do not run when fronts are off; this is the operational replacement. |
| **Blockade** | A fleet in blockade posture within reach of a hostile coast applies blockade pressure (the existing `blockade.js` coverage model, reused): blockaded ports cannot resupply, repair or reload ships; land formations and sites drawing supply from that coast get a readiness penalty; the coastal economy suffers per existing blockade effects. Enemy fleets/air lift it. Land control itself is unaffected. |
| **War at sea** | Attack on a foreign naval formation opens war at issue, like a land Attack (§6.1); Capture on a settlement opens war; contact and combat at sea only at war; war end closes sea engagements and blockades. |
| **Sea areas** | Fleets operate in sea regions (in the test range, the Open Ocean and coastal waters); control of waters is whoever can keep a fleet there; no separate "sea region owner" is defined in this revision. |

#### 11.3.9 What is implemented now vs designed

| Piece | Now (landed in `.13`) | Designed here, to build |
|---|---|---|
| 12 class definitions: ratings, HP, payloads, radar, supply | **Landed** as data (`navalVessels.js`) | — |
| Per-vessel current/max HP, payload/loadout tracking | **Landed** as flat per-unit fields; not consumed | Damage, reload, repair, supply consumption |
| Multi-vessel formations / grouping (`vessels[]`, split/merge) | — | §11.5 (R4) |
| Detection before combat, contact states, ambush | — | Shared fog-of-war model §11.4; naval bands in §11.3.1 |
| One-day round sequence, launch, interception, hit/damage, break-off | — | §11.3.2–11.3.4 |
| Repair/port, supply/replenishment, radar cueing | — | §11.3.5–11.3.7; supply aligned with §5.4 |
| Coastal fire, lift/transport, blockade integration | — | §11.3.8 |
| Existing aggregate `runtime/naval/` engine | Unchanged; paused while battlefields are off | Class resolver for classed formations; legacy aggregate for unclassed/fronts-on fleets |

---

### 11.4 Fog of war — shared across land, air and naval (R4 target)

**Decision.** Fog of war is the target for **all combat domains**, not a naval-only sensor rule. It is a substantial system of its own and must be designed once, centrally: one perception/detection model that land, air and naval combat, capture, the UI and the AI all read. Nothing in this section is implemented yet. Until it is, tests/tuning may run under an explicit **full-observation** mode, but every order, snapshot, UI card and AI prompt built before then must be expressed as "what this side knows", so full observation is simply the trivial implementation that returns everything.

**Core model.**

- **Truth vs knowledge.** The engine keeps ground truth (all formations, strengths, supply, positions). Each side (player or AI) has a **view**: its own formations are always known in full; hostile formations, forces and (where hidden) settlements exist in the view only as **contacts** derived from detection/intelligence. AI prompts, player-visible map/cards and order validation read the side's view, never the raw truth, for anything hidden.
- **Contact states:** `unknown → detected → identified → stale` for each enemy formation/force (and for hidden facility/site details where applicable). A contact records: last-seen position and time, uncertainty radius (grows while stale), contact level, observed class/echelon/strength estimate (a band/confidence, not exact), estimated posture/heading, and the sensor that supplied it. Contacts decay to stale after a scenario/domain time; stale contacts are not targetable until re-detected (an Attack at a last-known position moves toward it and stops on real contact or arrival).
- **Own knowledge:** own units' positions, strength, readiness, supply, payload and orders are exact. Own control of settlements and own sensor coverage are known. Public political facts (a key settlement fell, a war was declared) are announced as events; hidden dispositions, strengths, readiness and supply are not.

**Sensors and sources (shared vocabulary; per-domain implementations):**

| Domain | Detection sources (examples; ranges tune per scenario) | Notes |
|---|---|---|
| **Land** | formation observation/patrol radius (separate from ZoC; e.g. 40–60 km + recon), scouts/cavalry/recon units, airborne recon, signals/covert intelligence, local population/garrison reports | Contact still stops movers at ZoC; fog decides whether you *knew* the enemy was there. Ambush/meeting engagement when moving blind into an unseen ZoC. |
| **Air** | ground radar (per class/base), airborne radar/AWACS, patrol/strike aircraft, satellite/off-board cueing | Shared with naval radar cueing (§11.3.7); air units may be detected by radar ranges and identified by type. |
| **Naval** | ship radar (per class: space/terminal/air defense, terminal/air defense, air defense), sonar/ASW (destroyer, frigate, submarines, helicopters), carrier/UAV/helicopter air scout, submarines' passive sonar/ESM, shore/off-board cueing | Submarines are normally undetected until ASW detection or after firing; they never emit radar. Detection gates targeting, initiative, ambush and interception cueing (§11.3.1–11.3.4). |
| **Intelligence / scenario** | scenario initial knowledge, diplomatic/espionage reports, captured documents, public events | Scenario can seed contacts or known garrisons; espionage integration later. |

- **Common detector contract:** each potential observer has a detection capability (domain, range, sensor type, quality/rating, emission/visibility); each target has a signature (domain, size/class, emissions: radar, radio, moving, firing, submarine sonar). The perception engine checks observers against targets via the spatial index, applies range/rating/terrain/weather modifiers (weather/LOS later), and updates contacts deterministically with a seeded uncertainty model. No domain writes its own ad-hoc "is this unit visible" rule outside this contract.
- **Targeting and orders under fog:** Attack/Capture require a contact/settlement known to the side (detected enemy formation, known site/key settlement). Moving/patrolling blind is allowed; contact occurs when the mover actually enters an opposing ZoC/engagement range (engine truth), producing a contact report and an engagement. Fog does not stop the engine's contact rules; it changes what the side knew/planned. Capture requires knowledge of the site; the site itself is visible on the map as a settlement but its garrison/defenders may be unknown until scouted/attacked (assault into unknown garrison resolves normally).
- **AI and prompts:** the AI receives only its own side's perception (contacts with uncertainty bands, own exact state, public events); it never sees hidden enemy positions/strength/readiness in any prompt, tool or returned world slice. AI orders target contacts, not hidden unit ids. Same rules for all AI countries. The game's story model gets the player's side view for player-facing narrative; GM/debug observer mode may see truth but must be clearly separate.
- **UI:** own units exact; enemy contacts drawn as unknown/estimated markers (last seen, uncertainty ring, class/echelon/strength band once identified) not as perfect counters; sensor/patrol coverage overlays (optional); "no contact" is not "no enemy". Cards/reports use estimates and confidence. Full-observation mode is visibly marked (tuning range/GM).
- **Determinism, tests and non-leakage:** perception is deterministic; tests assert (a) the player/AI view and API/prompt serializers never contain hidden enemy data; (b) stale contacts expire and cannot be targeted; (c) moving blind into an unseen ZoC still contacts/stops correctly; (d) submarines undetected until fire/ASW detection; (e) a hidden enemy cannot be selected/attacked via UI or AI; (f) full-observation mode matches the existing behaviour; (g) own/known data survives save/load.
- **Implementation status and sequence:** not implemented; its own workstream (Stage 6 in §16, shared contract from Stage 1). Recommended order within it: (1) per-side view + contact records + full-observation adapter; (2) land observation/recon + UI unknown contacts + AI side-view plumbing; (3) naval radar/sonar/submarine contacts (replacing naval-only detection); (4) air radar/patrol; (5) stale contacts, estimates, decoys/EMCON, weather/LOS, espionage. The game's map/AI must not be considered finished for combat until at least (1)–(3) are in.

### 11.5 Naval formations and grouping (R4)

- **A naval formation is a task group/flotilla** (`world.units` of type `naval`) that holds **one or more vessels** in `world.units[].vessels[]` — mixed classes allowed (e.g. a carrier task group: carrier + arsenal cruiser + destroyer + frigate + replenishment ship; a submarine patrol; an amphibious group: UAV/helicopter carrier + LST). A single-ship formation is a task group of one. Ships can be **grouped and split** into formations through new/split/merge actions (at a controlled port or at sea within a formation; exact UI later); scenario data can start ships already grouped.
- **Vessel record** (aligned with the shipped flat fields): `{ id, classId, name, hp: { current, max }, payload: { airSquadrons, ballisticMissiles, cruiseMissiles, interceptors }, supply?: { current, max }, status: "active" | "crippled" | "sunk" }`. Class definitions come from `navalVessels.js` (or its successor); current flat unit fields (`shipClass`, `hitPoints`, `maxHitPoints`, `payload`) are backfilled into a one-vessel `vessels[]` on load for classed units, so existing Tiny Planet games keep working.
- **Formation rules:** the unit's position is the formation's position; **speed is the slowest vessel's**; orders/posture (seek battle, patrol, hold/stand off, withdraw, blockade, escort, transit) are issued to the formation; a formation has one ZoC-equivalent contact/detection profile derived from its vessels plus fog (§11.4); its map `strength` may be derived from total HP percentage for display/legacy; supply is a fleet pool (sum of carried supply minus daily upkeep/need; §11.3.6, §5.4). A formation with no surviving vessels is gone.
- **Targeting and damage:** in combat, vessels are individual targets inside the formation (target priority and hit allocation in §11.3.4); a carrier can be sunk while its escorts survive, and the formation continues with the survivors. Anti-ship fire can target a formation; allocation picks vessels by priority/class or proportionally; each vessel's HP/status is tracked. Interception/AD/MD are aggregated from surviving vessels and their ratings/radars; submarines inside a mixed formation still contribute ASW/anti-ship but their stealth applies to the formation profile (a formation containing an emitting surface ship is detectable; a submarine-only formation is stealthy).
- **Replenishment and escorts:** a replenishment ship in the formation can transfer its 50 supply to other vessels; escorts screen carriers/amphibious ships; LST/UAV/helicopter carriers carry land formations (§11.3.8). Splitting a replenishment ship or escort away changes the group's endurance/defence — a real decision.
- **Emutopia's Coral Sea Fleet** currently has no class and is a generic "Surface task group" unit; either leave it as a legacy/unclassified formation (aggregate layer only) or, in the naval slice, upgrade it to a small classed task group (e.g. destroyer + frigate + replenishment ship). Tiny Planet currently has 24 single-ship formations; add a grouped preset/variant (task groups) so both single-ship and formation play are tested while all 12 classes stay represented.
- **UI:** a naval formation's card lists its vessels (class, HP current/max, payload, status), total HP/fleet supply, speed (slowest) and formation orders; map counter shows the formation (stack/fleet symbol, not one counter per vessel at low zoom); grouping/splitting actions and validation (same side, in port or co-located at sea, vessel not sunk, no duplicate assignment); fog view shows only detected/identified vessels/contacts (§11.4).
- **Tests:** create a task group of mixed classes; split/merge; slowest-vessel speed; damage allocation and vessel sinking; fleet supply pool and replenishment transfer; carrier air/drone launch from a group; legacy flat classed unit backfills to one-vessel `vessels[]`; unclassed Coral Sea Fleet unchanged; Tiny Planet single-ship and grouped presets; fog view hides uncontacted vessels.

---

## 12. Data model, modules and skip pipeline

### 12.1 Modules

| Module (new or changed) | Responsibility | Status |
|---|---|---|
| `src/runtime/unitEchelons.js` | Existing: echelon weights 1/3/9, maneuver classes, `maneuverClassOf`, `zocRadiusKm`, `canCaptureSite`, labels | **Landed in `.13`** |
| `src/runtime/unitCombat.js` | **Reuses** `unitEchelons.js` (does not duplicate it): class power, war sides, spatial hash, contact-point/segment math, support-radius queries, readiness/combat modifiers | To build (Stage 1) |
| `src/runtime/unitEngagements.js` | Engagement records, contact clustering/merging, roles, frontage/support/reserves, attrition, momentum, push-back, end, event log | To build (Stage 1) |
| `src/runtime/supply.js` | Supply pool/flow from controlled key settlements/facilities, formation upkeep, readiness recovery/decay, manpower/raising costs, cut-off rules, scenario fallback yields | To build (Stage 2) |
| `src/runtime/siteCapture.js`, `siteControl.js` / `regionControl.js` | Key-settlement registry and capture jobs (coverage, contest/denial, suppression, timer, one job per formation); effective site controller; control rights (facilities/revenues/manpower); region control/contested evaluation; reconciliation with events/peace | To build (Stage 3) |
| `src/runtime/operationalCommand.js` | **New from scratch** (never the old fronts staff/War Room): command sectors, snapshot builder, deterministic policy engine, order validation, rotation/relief, line status, audit log, optional model commander interface | To build (Stages 5/operational command; policy first) |
| `src/runtime/perception.js` | **Shared fog-of-war** (§11.4): per-side views, sensors/detectors, contacts with uncertainty/staleness, hidden-unit filtering, full-observation adapter | To build (Stage 6; contract from Stage 1) |
| `src/runtime/navalVessels.js` | Existing: 12 class definitions (ratings, HP, payloads, fits, interceptors, radar, supply), per-vessel helpers | **Landed in `.13`** (data/tracking only) |
| `src/runtime/navalFormations.js` | **R4 grouping:** `vessels[]` backfill/normalization, task groups, split/merge, fleet card/speed/supply pool, damage allocation | To build (Stage 7) |
| `src/runtime/navalCombat.js` | Detection via shared `perception.js`, one-day rounds, launch/interception/hit resolution, ASW/ambush, supply, repair/reload, break-off, coastal fire, lift, blockade | To build (Stage 7) |
| `src/runtime/unitMapOrders.js`, `gameState.js` | Attack, Capture, Withdraw, Support helpers and block reasons; war-opening engine function; `issuedBy`; normalize `echelon`/`maneuverClass`, `readiness`, `vessels[]`, command sectors, command log, key settlements, captures, perception; operational movement phase supersedes `advanceStandingOrders` for land maneuver | Extend (Stages 1–3) |
| `src/runtime/unitMapOrders.js` / `Game/Map/unitsController.js` | New order flows and UI: Attack/Capture/Withdraw/Support, war confirmation, ZoC/contact display, readiness/supply cards, key settlement/control display, formation grouping | Extend (with each stage) |
| `src/engine/economy/modernTick.js`, `summary.js`, `economySiteSync.js` | Effective controller/control rights: facilities operate for controller, revenues/manpower attribution, contested-region rules, markers, ledger, construction/site-action ownership | Change (Stage 3) |
| `src/Game/AI/gameplay.js` (`applySimulationResult`) and AI/prompt modules (`frontApply.js`, `frontPrompt`, `buildFrontsBlock`, `frontLedger`, `unitOps`, War Room) | Operational phase; fronts stay skipped when `battlefields` off; **forecast before story, commit once**; AI orders for next skip; operational report; remove/replace fronts assumptions; AI raises/deploys and orders through the operational layer; War Room fronts hidden; fog-aware prompts; supply/manpower/control in reports | Change (Stages 1, 4, 6) |

### 12.2 Persistent fields (tentative; field names illustrative)

| Field | Shape | Notes |
|---|---|---|
| `world.units[]` | + `echelon`, `maneuverClass`/`irregular`/`mechanized`; `readiness` (0–100), `supplyState`/`upkeepPerDay` (derived or stored); status values `engaged`/`withdrawing`/`routed`; `committedTo` = engagement id; `withdrawCooldownUntil`; `vessels[]` (naval); `playerOnly`/lock for command | Existing units default safely (`readiness` 100, echelon battalion); `echelon`/`maneuverClass` landed in `.13`. |
| `world.units[].vessels[]` | `{ id, classId, name, hp: { current, max }, payload: { airSquadrons, ballisticMissiles, cruiseMissiles, interceptors }, supply?: { current, max }, status }` | **R4 grouping**; classed units backfill a one-vessel list from flat `shipClass`/`hitPoints`/`payload`; a formation may hold several vessels of mixed classes. |
| `world.pendingUnitOrders[]` | `move`; `attack { targetUnitId }`; `capture { siteId }`; `withdraw`; `support { engagementId? targetUnitId? }`; Hold posture/no-order; `issuedBy: { kind: "player" \| "operationalCommander" \| "policy", sectorId? }` | Model/commander orders queued for the **next** skip; player orders for the current skip are the ones pending at skip start. |
| `world.engagements[]` | `{ id, warId, sides, members: [{ unitId, owner, side, role }], contact, zoneRadiusKm, momentum, escalation, startedAt, elapsedDays, status, losses, log, lastEvent }` | Persisted for timeline/AI/save-resume; deterministic. |
| `world.siteCaptures[]` or token `capture` | `{ siteId, keySettlementId?, captor, byUnitId, startedAt, progressHours, paused, reason }` | `reason`: `coverage`/`garrison`/`denial`/`battlefield`; one active job per formation (R4). |
| `world.keySettlements` | `{ [regionId]: [{ id, name, regionId, lng, lat, kind: "city"\|"port"\|"site", administrative?, city?, markerId?, tokenId?, controller?, controllerSince? }] }` | **R4 registry**; Emutopia = 19 cities; Tiny Planet = 4 cities (§13). |
| `world.regionControl[]` (derived/persisted) | `{ [regionId]: { controller?, administeringPolity?, contested, keyHolders, sovereignty } }` | `sovereignty`/nominal owner is separate and unchanged by capture; control rights follow controller. |
| `world.supply` / per-polity pools | `{ [polity]: { supplyStock, supplyCap, dailyYield, dailyUpkeep, manpowerPool, ... } }` | Stage 2; economy-on maps derive flows from controlled sites/ledger; economy-off uses scenario yields. |
| `world.commandSectors[]` | `{ id, name, warId, owner, center, radiusKm, priority, objective, reservePoint, assigned[], minHold, delegation, policy, status, createdBy, updatedAt }` | **New Operational Command** data; no old fronts fields reused. |
| `world.commandLog[]` | `{ id, at, round, skipTick, sectorId, source, action, units, roleChange, reason, outcome }` | Capped (~200); audit trail of policy, model proposals/orders, rejections. |
| `world.perception` / side views | Per-side contacts `{ contactId, side, domain, subjectId?, level, lastSeenAt, position, uncertaintyKm, estimate: { class?, echelon?, strengthBand?, posture? }, confidence, sensor, stale }` | **R4 fog of war**; computed by `perception.js`; not exposed to the player/AI outside their own side view. |
| Economy tokens | `controller`, `capturedBy`, `capture`, effective controller; owner/sovereign remains nominal | Controller gets facilities/revenues/manpower (§10.3); sites run for controller; old foreign-occupier idle rule replaced for captured control. |
| `worldRules` / mode | **Single switch:** `fronts.battlefields = false` enables the operational land layer; **no second permanent `landWar` mode flag** | Avoids inconsistent dual switches; old saves keep fronts if their battlefields stay on; optional fields normalize safely. |

### 12.3 Skip pipeline (every skip, AI or engine-only)

**Timing (R4, pinned).** The engine is the authority and runs **before** the story is asked; the result is committed once, the same as the fronts engine's forecast/commit pattern. AI answers narrate the engine's result and may issue orders/policy for the **next** skip; they cannot change the current skip's outcome. A model-driven front/operational commander is a separate optional call that receives a compact snapshot under its side's fog view and writes orders/policy for the next skip; a deterministic policy engine runs inside the current skip with no model.

1. **Read world/game; compute elapsed `dt` (fractional days), war sides, active features, and side perception views** (full-observation adapter until fog lands). Snapshot owned sectors for delegated Operational Command; queue orders/policy submitted by the previous answer (AI/commander) together with player orders already pending.
2. **Operational land phase, per micro-step:** insert policy/rotation orders due at each 12 h tick; check handover conditions, cooldown expiry and line status; move units under Move/Attack/Capture-approach/Support/Withdraw; detect real contact at ZoC boundaries (engine truth; emit contact reports according to perception); stop movers, clear orders, create/merge engagements; update engagements (roles/frontage/support, readiness from supply, attrition, momentum, push-back, end); update capture jobs (coverage, contest/denial, battlefield suppression, timer, completion), apply site/key-settlement controller changes and control rights, evaluate key-settlement region control (contested/control change; **sovereignty unchanged**); apply arrival/prune Move orders.
3. **Supply/upkeep/manpower phase** (daily, proportional for sub-day skips): compute controlled yields from key settlements/facilities and the economy/scenario; add manpower/revenue/supply to controller; consume formation upkeep and raising/reinforcement costs; apply readiness recovery/decay and cut-off effects; emit supply/readiness warnings; supply 0 blocks Attack/Capture and causes slow attrition.
4. **Operational Command phase:** at each 12 h tick evaluate sector policy within authority/budget/minHold/cooldown and write ordinary orders; record proposals/executions/rejections; suspend delegation on a broken sector. The policy engine runs without a model; a model commander's policy/direct orders arrive next skip.
5. **Naval phase** (at each completed day boundary, accumulating across sub-day skips): detection under shared perception; formation sea-engagement rounds; launches/interception/damage per vessel; ASW/ambush; supply/upkeep, port repair/reload; auto break-off; blockade pressure; transport/landing movement; coastal fire support applied to the land phase as resolved.
6. **Apply control changes to economy and markers:** effective controllers/control rights in `modernTick`, summary/ledger, markers, city labels, site actions; reconcile economy tick; no fronts.
7. **Engine events/report:** contacts, engagements, push-backs, withdrawals, captures, contested/control changes (public), supply state, line breaks, naval battles. Events are generated deterministically; append to world state.
8. **Commit once / AI:** for an engine-only skip, commit the result. For an AI-driven skip, this deterministic run was produced as the forecast before the model call; the model receives the fog-limited operational report + public events, narrates, and may append strategic actions, `unitOps` and operational orders/policy. New orders are queued as `pendingUnitOrders` for the next skip (or rejected if they attempt to alter this skip's outcomes/engaged units). Commit the forecast result and the AI's narrative/next-skip orders together, idempotently; persist world/game/events; refresh UI.

Sub-day skips resolve 0.25/0.5 day of movement, contact, battle and supply pro-rata; naval rounds accrue to day boundaries; Operational Command policy ticks accrue to 12 h. No "fronts only on day boundaries" limitation remains for land combat. Deterministic tests must prove AI-driven and engine-only skips resolve identically for the same starting world, orders and elapsed days.

---

## 13. Scenarios

### 13.1 Emutopia vs Kiwiland (landed in `.13`, fronts off)

| Item | State |
|---|---|
| Polities / regions | Emutopia, Kiwiland, Kaguland, Cassowary Rebels; 16 regions (Emutopia 7, Kiwiland 5, Kaguland 3, Cassowary Rebels 1); 67 economy sites, 19 cities, 83 markers |
| Starting wars | **None.** Starts at peace; no `wars`, no `battlefields` |
| Features | `economy: { mode: "constrained", plan: "engine-only" }`; `fronts: { battlefields: false }`; air, navies and transports on — resolved `{ enabled: true, battlefields: false, air: true, navies: true, railTransport: true, seaTransport: true, airTransport: true }` |
| Formations (11) | **Emutopia:** 1st Cassowary Guards (infantry, brigade, infantry), Canberra Capital Guards (infantry, battalion, infantry), Sunward Armoured Group (armor, brigade, armour), Coral Sea Fleet (naval, unclassified surface task group). **Kiwiland:** Auckland Rifles (infantry, brigade, infantry), Wellington City Rifles (infantry, battalion, infantry), Wellington Guards (garrison, battalion, garrison), Southern Air Wing (air, maneuverClass air). **Cassowary Rebels:** Cairns People's Guards (infantry, battalion, irregular). **Kaguland:** Driftwood Volunteers (infantry, battalion, infantry), Kagu Home Guard (garrison, battalion, garrison). Echelons/roles carried and verified through the server. |
| Verification | `verification.json` passes **47/47** checks (44 offline + 3 headless UI), including fronts served off, air/navies on, and every starting formation's echelon/role. Fingerprint `mf1-1x1kghu1p8jiqa`. Bundle 512,288 bytes. |
| Runtime effect | `frontsOn()` is false → `applyTurnFronts` returns `null`: no battlefield opens, no front orders or `[Fronts]` prompt block, no mass raising, no front combat, no front flips. Air/naval unit types remain raisable; existing air/naval steps inside the fronts turn do not run while battlefields are off. |
| **Key settlements (R4)** | **All 19 authored cities**, one administrative per region plus extra keys where a region has two cities: `EMU-WA` Perth (admin); `EMU-NT` Darwin (admin); `EMU-SA` Adelaide (admin); `EMU-QLD` Brisbane (admin); `EMU-NSW` Canberra (admin, national capital) + Sydney; `EMU-VIC` Melbourne (admin); `EMU-TAS` Hobart (admin); `KIW-NA` Auckland (admin); `KIW-WB` Hamilton (admin) + Tauranga; `KIW-LN` Wellington (admin, national capital); `KIW-CS` Christchurch (admin); `KIW-SL` Dunedin (admin); `KAG-N` Driftwood Landing (admin); `KAG-S` Reefwatch (admin); `KAG-I` Port Kagu (admin); `CSW-NE` Cairns (admin, capital) + Townsville. Multi-key regions: NSW, CSW-NE, KIW-WB. The 8 ports are ordinary sites, not keys. |
| **Control rights (R4)** | With the modern ledger on, captured key settlements/regions give the controller their facilities, revenues and manpower: controlled sites operate for the controller, output/tax/GDP attribution and recruitment pool follow control; the nominal sovereign stays Emutopia/Kiwiland/Kaguland/Cassowary Rebels. Formal territorial change/international recognition is out of scope for this conflict. Supply/manpower/revenue yields from the 19 cities need to be added to the economic integration (Stage 3); the site controller ledger (§10.3) must replace the foreign-occupier idle rule for captured control. |
| **Supply/upkeep (R4)** | Economy is on; supply capacity should derive from controlled key settlements/facilities and the modern economy (production/fuel/factories) with a derived `supplyPoints` flow; manpower from controlled population/workforce; 11 starting formations consume upkeep immediately. Exact yield formula is a Stage 2/3 tuning item (§15). |
| **Naval grouping (R4)** | Coral Sea Fleet is a generic surface task group with no vessel classes. Either leave it legacy/unclassified (aggregate layer only) or upgrade it in the naval slice to a small classed formation (e.g. destroyer + frigate + replenishment ship). Tiny Planet is the classed naval test bed. |
| **Fog of war (R4)** | Not implemented; until Stage 6 the scenario runs under full observation, but prompts/UI should be built on the per-side view contract. |
| AI wars | With fronts off and no operational engine yet, an AI-vs-AI war has **no land fighting** until the operational layer and AI unit ops land (§14). No narrative fallback. |

### 13.2 Tiny Planet Test Range (landed in `.13`)

**Purpose.** A pure test/tuning bed for the operational layer: tiny distances fast to step, no economy, no starting war, fronts off, every land class/echelon and all 12 ship classes per side. It is where the tests of §16 are run and tuned.

| Property | Value (as built) |
|---|---|
| Planet | Ultra-small **600 × 300 km** freeform planet |
| World coordinates / scale | World rectangle **−30..30 (x) × −15..15 (y)**; projection freeform, aspect 2, **10 km per unit**; plain-sea background; centred on the origin so the default camera shows the island and most of both fleets |
| Land | One elongated island ≈ **460 × 57 km** (18,760 km²), split into **Redland West, Redland East, Blueland West, Blueland East** (3,645.1 / 5,709.5 / 5,795.4 / 3,610.3 km²) |
| Sea | One **Open Ocean** region (163,331.8 km²: world rectangle minus the island hole); carries the fleets; no key settlements, so no land control |
| Polities | **Redland** (player default, red) and **Blueland** (blue); no starting war |
| Key settlements (R4) | **Redport** (Redland West, capital/admin), **Redford** (Redland East, admin), **Bluehaven** (Blueland West, capital/admin), **Bluestone** (Blueland East, admin) — one per land region; single-key regions that change control when captured. Redport Harbour and Bluehaven Harbour are **non-key ports** (enclave/port-basing tests). A tuning variant can add the two ports as secondary keys or multiple keys per region to exercise contested states. |
| Ports | `redport-harbour` and `bluehaven-harbour`: ordinary capturable sites, useful for non-key enclave capture, port basing, repair/reload and blockade tests |
| Features | Fronts off (`fronts.battlefields = false`); **economy off**; air and navies on; no starting war; no scenario fronts |
| **Forces (40)** | **16 land formations (8 per side):** per side infantry battalion, irregular battalion, armour battalion, mechanized battalion, infantry brigade, armoured division, artillery battalion, capital garrison (Redland's 7 forward in `RED-E` + garrison in `RED-W`; Blueland's 7 forward in `BLU-W` + garrison in `BLU-E`). **24 ships (12 classes per side)** in `OCEAN`: carrier, arsenal-cruiser, cruiser, destroyer, frigate, attack-submarine, cruise-submarine, ballistic-submarine, replenishment-ship, uav-carrier, helicopter-carrier, lst; HP at class max; payloads set to demonstrate every slot (Redland's arsenal/cruisers ballistic, Blueland's cruise, carriers 4/6 squadrons, UAV/heli 2 squadrons, destroyer 2, frigate 0.5, subs 18). |
| Verification | **29/29** checks; fingerprint **`mf1-1ioz50t1m71mfk`**; bundle 63,618 bytes; 5 regions (4 land + 1 sea), 3 land borders, 46 distinct placed points (min 5.85 km); all optional fields survive server and client normalization. |
| **Supply/manpower fallback (R4, to add)** | Economy is off, so supply/manpower/revenue are scenario-defined: e.g. each key city yields a base supply quota/manpower pool per day (Redport, Redford, Bluehaven, Bluestone), controlled by the holder; no factories needed. A `supplyPoints` flow and manpower pool must be added to the scenario/world for Stage 2 testing. |
| **Naval grouping (R4, to add)** | Currently 24 single-ship naval formations (one ship each). When grouping lands, add a grouped preset/variant — e.g. per side a carrier task group, a surface action group, a submarine group and an amphibious/logistics group — while keeping all 12 classes represented; keep a single-ship variant to test both. |
| **Fog of war (R4)** | No fog yet; Stage 6 adds a fogged test variant. Its small scale (600 km wide; island only ~57 km tall vs 40/60 km ZoCs; naval radar ranges of 200–800 km cover the whole planet) makes it excellent for contact/frontage/gunnery tests but **one-dimensional for land flanking** and unable to test stand-off detection ranges; add a wider range or range-scale parameters for those. |
| Use | Test/tuning bed only; not a showcase scenario. It has no economy, so control-rights/economy/manpower attribution must also be tested on Emutopia or a small economy-enabled range. |

### 13.3 Other scenarios

Fronts stay on by default in other/upstream scenarios; the operational mode is opt-in per scenario via `fronts.battlefields = false` (single switch; no second permanent mode flag). Emutopia vs Kiwiland is the live-operations example; Tiny Planet Test Range is the tuning bed. Old/upstream saves with `fronts.battlefields` on keep fronts; scenes with `battlefields: false` but no operational records simply have no automatic land fighting until the operational slices land.

---

## 14. AI integration

**Authority.** The engine decides contact, stopping, engagement membership, roles, frontage, support, attrition, push-back, supply, readiness, capture progress, control rights, region control, naval damage, repairs and break-offs. The AI narrates results and issues orders/strategic actions; it never invents or overrides engine outcomes. No AI-generated battle result, casualty figure, capture, control change or region change is accepted unless the engine produced it.

**Timing (R4).** The engine resolves the skip **before** the model is asked (deterministic forecast; commit once). The AI receives the engine's operational report under its own side's fog view, narrates it, and may issue strategic actions, `unitOps` and operational orders/policy for the **next** skip. It cannot change the skip it is narrating. Orders/policy written now are queued as `pendingUnitOrders` for the next skip (or rejected); `unitOps` moves on engaged/withdrawing units, strength edits to engine-resolved casualties, deletions of defeated units and teleports are refused or converted to next-skip orders. The same deterministic engine must run identically for AI-driven and engine-only skips.

**AI wars need real formations (no narrative fallback).**

- The AI must **raise/deploy actual formations** (land, air, naval) through validated ops and **order them through the same operational layer** as the player: Attack, Capture, Move, Hold, Withdraw, Support. Attack/Capture against a polity at peace opens war through the engine's war-opening function; the AI is told the war exists and cannot duplicate it.
- A country at war with no formations has **no land fighting** until it raises some; no automatic mass-army raising, no front grid, no narrated battle. The AI should raise/deploy when at war (choosing echelon and class, with manpower/equipment/upkeep cost), within existing deploy rules and allowed locations (own territory, sites/ports).
- AI formations use the same contact stop, ZoC, capture, Withdraw cooldown, supply/readiness, control-rights and region-control rules; AI brigades/divisions are single formations with their weight. No arbitrary caps: AI can mass formations if it can sustain them; supply/upkeep/manpower constrain it just as the player.
- Existing "commission a navy / raise air arm" behaviour inside the fronts turn does not run when fronts are off; AI fleets/aircraft come from AI unit ops (or naval commissioning later). Air/navy switches stay on so those units exist and can be raised.
- AI-vs-AI wars use the operational layer on both sides; no side falls back to story-only resolution.

**Remove or replace fronts assumptions.**

- No `[Fronts]` prompt block, no front order requests, no front ledger, no War Room fronts when `battlefields` is off. Prompts describe the operational picture instead: contacts (from the side's perception), engagements (roles, committed power, momentum, losses, escalation), push-backs, withdrawals, capture jobs and paused reasons, key settlements and control/contested state, supply/readiness/upkeep and manpower, command sectors and their status/log, fleet state.
- Existing `unitOps` routing: move ops go through the micro-step movement/contact rules (no teleport; contact stops and clears the order); strength/remove ops must not alter, delete or reinforce engaged units against engine results; Attack/Capture ops open war through the engine. The model must not write front orders, battlefields, region ownership, sovereignty or combat outcomes. Capturing changes **control**, never sovereignty.
- War Room/front UI is hidden; it is **not** the basis of Operational Command. Operational Command (§9) is a new subsystem written from scratch on the operational order layer; do not reuse fronts staff, `fronts/mind`, War Room, `frontOrders` or their data structures.

**AI as operational commander (new, optional).**

- A delegated operational commander (§9.3) is a new optional role: a player-configured model (which may be the story model or a separate, larger model) receives a compact sector/engagement snapshot and writes policy or ordinary rotation orders for the **next** skip; the engine validates/executes them within authority, budget, `minHold`, cooldown and fog limits. The deterministic policy engine runs rotations with **no model call** when no model is configured; the model is an input, not a requirement.
- The commander cannot create/delete formations, edit strength/HP/payload/supply/readiness, teleport, change control/sovereignty, declare/end wars, or issue Capture orders; it cannot overrule supply/readiness, combat results, push-back, capture progress or the audit log. Keep player locks, default-Off delegation, model call budget/cadence, fallback to policy, and audit reasons.
- AI countries may use the same policy/sector machinery for their own formations, without a separate model call if desired.

**AI, supply and control rights.** The operational report gives the AI its own supply stock/flow, upkeep, readiness, manpower pool, controlled key settlements and facilities, and estimated enemy strength (within fog). AI decisions to mass, attack, rotate or withdraw should account for supply/upkeep and the value of capturing key settlements (facilities/revenues/manpower/supply), not just combat power.

**AI and fog of war (R4).** The AI operates under its **own side's perception** only: prompts, tool payloads, report builders and world slices exposed to the model must contain contacts/estimates (last seen, uncertainty, class/echelon/strength bands) for enemy forces, never hidden positions, HP, readiness, supply or orders. AI orders target contacts, not hidden unit ids; the engine resolves actual contact. Public events (wars, key settlement control changes) are shared; hidden disposition is not. Tests must assert no hidden-state leakage in AI prompts/tools for both player-facing and AI-vs-AI sides.

**Tests for the AI contract.** With `battlefields: false`, no front orders are produced, no `[Fronts]` block is sent, no battlefields are opened, and no region control changes without key-settlement capture; an AI skip cannot alter the skip it narrates; an AI Attack/Capture at peace opens exactly one engine war; an AI move op stops at contact; an AI cannot edit an engaged unit's strength/readiness or delete it; an AI-vs-AI war with no formations produces no land fighting; AI prompts under fog contain no hidden enemy data; AI massing is constrained by supply/upkeep, not by arbitrary caps; operational command orders are logged and rejected when they break authority/budget/minHold/cooldown.

---

## 15. Open tuning questions

These remain genuinely open; everything the owner decided is settled in the header and sections above. Recommended defaults are starting values for tests, not owner decisions.

| # | Question | Current recommendation / range |
|---|---|---|
| 1 | **Attrition constants** | `ATTRITION_K`, caps, class factors (1.0 / 0.65 / 1.6 / 1.2 for irregular/infantry/armour/artillery); equal battalions should last days, a 2:1 edge win in a few days; sub-day skips scale by `dt`; cap per-micro-step losses. |
| 2 | **Frontage, reserves and support — no arbitrary caps (R4 settled)** | `FRONTAGE` 9 (a division fits); `RESERVE_SHARE` 0.25 additive (reserves necessary for coherent lines); `RESERVE_LOSS_SHARE` 0.25; `SUPPORT_SHARE` 0.25, `SUPPORT_CAP` 0.5, `SUPPORT_RADIUS_KM` 60. Balance mass by supply/upkeep/readiness (#10), not by caps; test 9 battalions ≈ 1 division and oversized forces starving. |
| 3 | **Capture timers and contests** | 3 days normal vs 2 days undefended; garrison = explicit 3-day assault neutralising it; coverage loss resets to 0; denial/garrison/battlefield pause; **one active capture job per formation** (R4); key settlements use the same timer. |
| 4 | **Push-back** | `PUSHBACK_KM` 20, `ADVANCE_KM` 5, momentum threshold 1.5 day-equivalents / break point 35%; **reset momentum after push-back** and cap pushes per skip (e.g. one per 6–12 h per engagement) so there is no per-micro-step ping-pong; direction from power-weighted centroid/seed bearing; clamp bounds; test surrounded/water/edge. |
| 5 | **ZoC edges** | 40/60 km; custom patrol radius clamp 20–80 km; covert units; withdrawing units project none; whether land ZoC/contact/push-back applies over water/coast (Tiny Planet test first); artillery/garrison exceptions; clarify artillery as an Attack target and garrison as Capture-only. |
| 6 | **Sea engagement tuning** | Detection/radar/sonar via shared fog (#12); launch rates; `P_HIT`; warhead damage (AS/cruise 8, BM 12, air 6, torpedo 10); `MISSILES_PER_BUNDLE`; per-ship hit caps; damage-state bands; repair/reload rates; **break-off thresholds for long skips**; lift capacities; submarine ambush/detection; EMCON later. |
| 7 | **Operational Command policy and model** | Policy thresholds (`rotateOutBelow` 40, `commitWhenFrontageBelow` 0.75, `commitWhenPowerGap` 0.2, `supportAt` 0.5, `minHold`/hold floor merged), 12 h cadence, 3-order budget, sectors vs engagement-scoped v1; which model (optional separate commander vs story model), max calls/tokens per skip, fallback to policy-only; when to `abandon`. |
| 8 | **Key-settlement sets (R4 settled; tuning left)** | Emutopia: all 19 cities (NSW, CSW-NE, KIW-WB multi-key); Tiny Planet: four cities. Open: whether to add ports/major sites as keys later, `seatDecides`, contested region-level rights, war-end default (control stays vs reverts), coalition administration. |
| 9 | **Multi-country wars and groups** | War-side membership, allies joining mid-battle, coalition capture credit/control administration, puppets/groups, wars between third parties, attacks on a polity already at war elsewhere. |
| 10 | **Supply, upkeep, manpower and readiness (R4 — main balance lever)** | Supply yield per key settlement/facility (population/tier-based; Tiny Planet flat quota), supply stock cap, upkeep per echelon/class, readiness decay/recovery rates, power multiplier curve, attrition at readiness 0, cut-off rule, manpower pool/recruitment/reinforcement costs, equipment/raising costs, how supply/revenue/manpower derive from the modern ledger vs economy-off scenario overrides, how much of an oversized force starves and how fast. Tune so mass is possible but unsustainably expensive, never hard-capped. |
| 11 | **Strength and equipment logistics** | Meaning of strength (men/equipment), manpower/equipment cost of formations, reinforcement/replacement, division losses, raising/merging battalions into brigades/divisions UI; currently strength is relative and deploy/spawn can create arbitrary strength — R4 supply/manpower costs should close the free-spam gap before mass deployment. |
| 12 | **Fog of war scope (R4)** | Full target = shared perception for land, air and naval; open: how much in the first fog slice (own view + contacts + land/naval sensors + AI side-view first vs air radar/EMCON/weather/decoys), uncertainty/estimate bands, stale contact duration, sensor ranges/signatures per domain/scenario, whether political control of key settlements is always public (recommended: public capture events, hidden unit dispositions), full-observation tuning mode, and performance of the per-side view. |
| 13 | **Save compatibility, mode and grouping migration** | Single switch (`battlefields: false` enables operational land war; no second `landWar` flag); optional fields default safely; old saves with fronts-on keep working; switching mid-campaign; backfill flat classed naval units into one-vessel `vessels[]`; old engagement/sector/capture/perception records on load. |
| 14 | **Control-rights attribution details** | Which facilities/outputs/population count as the controller's; how GDP/tax/population/workforce are attributed between controller and sovereign without double-counting in country stats and the ledger; third-party/private owners; buildings in contested regions; whether all sites in a controlled region follow control or only held key settlements' sites (recommended: all, on full control). |

**Implementation details to settle in tests (defaults proposed here, not owner decisions):** garrison resolution (explicit Capture neutralises; alternative: defeat in engagement first); push-back edge cases and momentum reset; whole-line Withdraw disengagement fire; micro-step cap/coarse-stepping and 500-unit benchmark; key settlement registry binding to city/marker/token; region control/control-rights reconciliation with events/peace and `modernTick`; replacement of front transports; air-support hooks; naval formation grouping and damage allocation; Model/commander prompt budgets and no-leak fog tests.

---

## 16. Implementation slices (what is now vs next)

Revision 4 re-sequences the build: land combat core first, then supply and control rights, then AI; Operational Command, shared fog of war and full class-based naval combat follow as their own substantial stages. Each stage ships minimal legible UI and tests; do not defer all UI to the end.

| Stage | Contents | State |
|---|---|---|
| **0. Foundations** | Fronts off in Emutopia vs Kiwiland (`fronts.battlefields=false`, 47/47); 12 naval class combat data + flat per-vessel HP/payload tracking; echelon/maneuver-class support (schema/deploy/UI/tests); Tiny Planet Test Range (29/29, 40 units). **No operational engine, no supply, no fog, no naval combat.** | **Landed in `.13`** (commit `51aa0585`). |
| **1. Land combat core — pure rules + minimal playable orders** | `unitCombat` (reusing `unitEchelons.js`), `unitEngagements`: ZoC/contact-point math, spatial hash, micro-step checker, contact stop, engagement clustering, frontage, support cap, attrition, momentum/push-back with reset/cadence, end. Orders Move/Attack/Hold/Withdraw; **engine-owned war opening** on Attack; forecast-before-story/commit-once pipeline; persistence/normalization; minimal card/map UI: ZoC rings, contact markers, Attack/Hold/Withdraw buttons, war-declaration confirm, engagement readout. No capture/control, no supply yet (readiness 100), no Operational Command, no fog (full observation), no naval combat. | Next (Stage 1) |
| **2. Supply, upkeep, manpower and readiness (R4)** | `supply.js`: supply yield from controlled key settlements/facilities (scenario fallback for economy-off), stock/flow, formation upkeep by echelon/class, readiness decay/recovery, power/pace modifiers, attrition at zero readiness, manpower pool and raising/reinforcement costs, cut-off rule; UI: readiness/supply/upkeep on cards and prompt report; tests proving no caps but oversized forces starve and lose power. | Next (Stage 2) |
| **3. Capture, control rights and key settlements (R4)** | `keySettlements` registry (city/marker/token binding; Emutopia 19 cities; Tiny Planet 4 cities); `siteCapture`/`siteControl`/`regionControl`: capture jobs, one per formation, garrison assault, denial/battlefield suppression, timer, completion; effective controller in `modernTick`/summary/markers/site actions: facilities operate for controller, revenues and manpower follow control, sovereignty unchanged; contested regions; recapture; control UI/capture progress paused reasons; tests on Tiny Planet cities/ports and Emutopia economy/manpower. | Next (Stage 3) |
| **4. AI operational integration** | Engine-resolved-before-story flow and next-skip AI orders; remove/replace fronts assumptions; operational report; AI unit ops (Move/Attack/Capture/Hold/Withdraw/Support + raise/deploy with echelon/class and supply/manpower costs); AI `unitOps` restrictions (no edits to engaged/defeated units); engine war opening dedupe; AI-vs-AI formation warfare; supply/upkeep and control rights in AI decisions; tests (no narrative, no fronts, one war, no outcome edits). | After 1–3 |
| **5. Operational Command — new from scratch (R4)** | First the deterministic **policy engine** (pure; no model): command sectors seeded from engagements/contact, hold/commit/withdraw/support/priority policy at 12 h ticks within budget/minHold/cooldown, audit log entries. Then **advisory/one-shot manager orders** (compact snapshot; accept/reject); then **delegate** modes, sector creation/assignment UI, reserve point, relief/handover, line-break status + delegation suspension, player locks. An optional model commander (player-configured; may be the story model or a separate larger model) writes policy/orders for the next skip; no model → policy only. No old fronts staff/War Room/code. | After 1–2 (policy), then 4 |
| **6. Shared fog of war — all domains (R4 target)** | `perception.js`: per-side views, contacts/uncertainty/staleness, full-observation adapter; land observation/recon + unknown-contact map/cards; naval radar/sonar/submarine contacts, initiative/ambush/cueing; air radar/patrol; AI prompt/tool non-leakage and side-view plumbing; public control events vs hidden dispositions; fogged tests/tuning variant; later decoys/EMCON/weather/espionage. Own workstream; contract must not be bypassed by orders/AI/UI. | After Stage 1 (contract early; full implementation its own stage; land/naval minimum before combat is considered complete) |
| **7. Naval formations and class-based sea combat** | `navalFormations.js`: `vessels[]` backfill/normalize, task groups of mixed classes, split/merge, fleet supply/speed/HP, vessel damage/sinking, grouped Tiny Planet preset; `navalCombat.js`: surface duel (AD/MD/AS, launch/interception/hit/damage/HP), one-day rounds accumulating across skips, auto break-off; ASW/detection/ambush under shared fog; carrier/UAV/helicopter air and drones; ports/repair/supply/replenishment; coastal fire, amphibious lift, blockade; legacy aggregate layer retained for unclassed/fronts-on fleets; tests with the 12-class roster. | After 1, 2 and 6 (surface duel may start after 1–2 with full observation, but final detection uses shared fog) |
| **8. Round out / evidence** | Remaining map/card polish, sector panel/log, fleet card, catalog strings, update notices, real-browser evidence, verification and docs for each stage; 500-unit benchmark; determinism/replay tests; calibration of all open tuning constants on Tiny Planet and Emutopia. | Continuous; closes each stage |

Dependencies: 1 → 2 → 3; 2 → 4; 1 + 2 → 5 (policy) and 6 (contract from 1); 6 → final naval detection/ambush in 7; 3 → economy/control right tests; each stage ships its own tests/UI. **Not in the first playable slice:** capture/control, supply (can be a fast follow), Operational Command, fog of war, naval combat, formal sovereignty.

---

## 17. Future hooks

- **Formal territorial change and recognition:** a peace/annexation/diplomacy system that converts de facto control into recognised sovereignty, peace terms for controlled/contested settlements, war-weariness and public legitimacy around occupation; explicitly out of scope for the current Kiwiland–Emutopia conflict.
- **Artillery/MLRS auto-fire** with realistic ranges: fires zones separate from ground ZoC; MLRS higher burst, larger logistics footprint; artillery support role reserved.
- **Deeper logistics:** supply lines, fuel types, rail/convoy networks, depot capacity, cut-off pathing, airlift; the R4 supply/upkeep model is deliberately simpler.
- **Formation production, merging and splitting** (battalions → brigades → divisions), raising UI, order-of-battle editor; shipbuilding/refit linking economy stockpiles to classed vessels and carrier air wings.
- **Air integration:** land-based aircraft vs ships and land formations, air superiority affecting detection and strikes, interception of shore strikes; the existing air feature remains unchanged for now.
- **Fog-of-war refinements:** uncertainty estimates and decoys, EMCON/emissions, weather/sea state, terrain line-of-sight, signals intelligence, satellite/recon constellations, espionage feeding perception, true hidden movement for all domains.
- **Naval depth:** shore-based anti-ship missiles and air defence, mine warfare, port repair capacity/economy, carrier air-wing composition and aircraft types, task-group formations/doctrine, amphibious lift UI.
- **Engineers, fortifications, terrain and weather** on the line and at sites; coalition/alliance control administration, puppet control; post-war reconciliation of control with sovereignty.
