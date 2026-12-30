<!-- Open Megalomania — modified fork of Open Historia, 2026-12-30. Licensed AGPL-3.0-or-later; see LICENSE. -->

# Operational combat, zone of control, site capture, region control, front command and naval forces — design spec

> **Revision 3 (design; implementation in progress).** Supersedes Revision 2 (draft for review) and the first draft. Written against `main` at commit `785b9bd3` (release `v2.5.6-open-megalomania.12`) with the current slice's working-tree changes taken into account.
>
> **Status at a glance.** Fronts are switched off in Emutopia vs Kiwiland (`features.fronts.battlefields = false`; air, navies and transports stay on). The 12 naval classes' combat data and per-vessel tracking, echelon support, and the Tiny Planet Test Range are being added in this slice. The operational combat engine itself — ZoC, contact, Attack/Capture/Withdraw, battles, capture timers, region control, front command and class-based naval combat — is **not yet implemented**; this document is its design. §2 separates what is in the slice from what is not.
>
> **Owner decisions recorded in this revision (settled).**
> - **Fronts fully off.** The fronts engine is not used for land war at all: `fronts.battlefields = false` in Emutopia vs Kiwiland, intended globally for this mode. No battlefield opens, no front orders or prompts, no War Room fronts, no front region flips, no automatic mass-army raising, no front combat resolution.
> - **No narrative/event-only fallback for AI-vs-AI wars.** The owner explicitly rejected "narrative resolutions". All land fighting is performed by the operational system on actual map formations. AI wars need actual formations: AI raises, deploys and orders units through the same operational layer; a war with no formations simply has no land fighting until formations exist. Air/navy switches stay on so aircraft and fleet units can be raised; only `battlefields` is off.
> - **Region control = troops on the map controlling the key settlements.** No abstract front line flips regions. Each region designates key settlements as control points; capturing them transfers control; the region is controlled by the side holding its key settlement set; split key settlements make it contested; sites follow settlement/region control.
> - **War opens at Attack/Capture order issue** on a foreign unit or foreign settlement/site of a polity not at war. Contact occurs only at war; no auto-war at first contact.
> - **Withdraw and front command.** A formation can break contact by order; a larger model can manage the line of contact and rotate units on/off it through a player-delegated, engine-validated, audited front command mode.
> - **Naval forces.** 12 ship classes are implemented as data plus per-vessel tracking in this slice; class-based sea combat rules (detection first, one-day turns, role matchups, salvos, interception, damage, supply/basing, interaction with the land layer) are designed here, not yet implemented.
> - **Echelons approved.** Battalions (weight 1), brigades (3), divisions (9); the echelon field is in schema, deploy, UI and tests in this slice; a brigade/division is a single formation carrying its weight in frontage and combat; raising/merging battalions into brigades/divisions is a later UI/logistics item.
> - **No starting war in the scenarios.** Emutopia vs Kiwiland starts at peace; war begins with an Attack or Capture order. Never auto-start wars to showcase the system.
> - **New pure test scenario "Tiny Planet Test Range".** Ultra-small 600×300 km freeform planet with four land regions, key settlements, all 12 ship classes per side and land formations across every class and echelon; economy off, fronts off, no starting war (§13.2).
> - **Retained from Revision 2:** ZoC radii (infantry/irregular **40 km**, armour/mechanized **60 km**; artillery and garrisons project no ground ZoC); movers **stop at the contact point**; independent site control; garrisons contest capture; no capture while an active engagement covers the site/settlement; combat never auto-resumes a Move order; multi-unit battles with frontage, support, escalation, push-back and reserves.

---

## 1. Purpose and scope

Today map formations are independent points: `advanceStandingOrders` moves each token toward its coordinates, ignoring enemy formations, sites and ground. Land combat and region capture live in a fronts engine that turns on automatically for wars, raises mass armies and flips regions on its own grid (§3). This spec defines the fork's replacement **operational layer**, independent of the fronts engine:

1. **ZoC** from maneuver formations' patrol radius, with echelons and irregulars.
2. **Micro-step movement and contact:** movers stop at the first contact point; opposing formations form **engagements**; nothing tunnels through a ZoC.
3. **Operational battles:** deterministic, fractional-day combat for many formations per side with frontage, support, escalation, attrition, reserves, rout/push-back and **Withdraw**.
4. **War opening:** Attack on a foreign unit and Capture on a foreign settlement/site open war at order issue; no war starts on its own or in the scenarios.
5. **Site capture and region control:** capturing key settlements transfers the settlement, determines regional control, makes split regions contested, and carries the region's sites with it.
6. **Front command / rotation:** a larger model, when a player delegates it, manages the line and rotation — committing reserves, withdrawing units, setting support and priorities, relieving in place — issuing only ordinary orders the engine validates and executes; every action is logged.
7. **Naval forces:** the 12 classes, ratings, hit points, payloads, radar and supply data, per-vessel tracking, and the design for class-based sea combat, supply/basing and interaction with the land layer.
8. **Fronts entirely off:** with `battlefields` off the fronts engine does not run; one land-war system, the operational one, on actual map formations. AI countries fight through the same layer with real formations; no narrative fallback.

---

## 2. Current implementation status (this slice)

This slice lays foundations. **It does not implement the operational combat engine.**

| Area | Status in this slice | Evidence / notes |
|---|---|---|
| Emutopia vs Kiwiland: fronts off | **Landed in the working tree** | `scenarios/emutopia-kiwiland/source/scenario.json` and rebuilt bundle set `features.fronts = { "battlefields": false }`. Resolved features: `{ enabled: true, battlefields: false, air: true, navies: true, railTransport: true, seaTransport: true, airTransport: true }`. `verification.json` passes **46/46** checks, including "scenario library serves fronts off (battlefields false) and keeps air/navies on". No `wars`, no `battlefields`: starts at peace. 11 formations, none with `echelon` set (default battalion). |
| Fronts off globally | **Not yet the default** | Only the Emutopia scenario sets `battlefields: false`; `fronts.battlefields` stays on for other scenarios. Intended globally for this mode; the existing feature remains the switch. |
| 12 naval classes | **Data + per-vessel tracking being added in this slice** | All 12 equipment records already exist in `src/engine/economy/modernEquipment.js` (label, issue, cost, note). The combat data in §11.2 and per-vessel current/max HP and payload/loadout tracking are being added as data; not consumed by combat; hit points are not depleted in this slice. |
| Echelon support | **Being added in this slice** | Optional `echelon` in unit schema/normalization, deploy, card/UI display and tests; missing/unknown defaults to battalion. No raise/merge/split UI. |
| Tiny Planet Test Range | **Being added in this slice** | §13.2: 600×300 km freeform planet; fronts off, economy off, no starting war; 24 ships (all 12 classes per side) and land formations across every class and echelon. |
| Operational land engine: ZoC, micro-step contact, Attack/Capture/Withdraw/Support, engagements, capture timers, key-settlement region control | **Not implemented — design only (this document)** | `advanceStandingOrders` still moves tokens without contact checks; `pendingUnitOrders` has only `move`; no engagements, no capture progress, no region flips from units. |
| Front command / rotation manager | **Not implemented — design only (§9)** | No sectors, delegation, policies or audit log exist. |
| Class-based naval combat | **Not implemented — design only (§11)** | The existing aggregate sea layer (`src/runtime/naval/`, fleet strength + posture) is unchanged and is not the ship-class resolver. |
| Site controller and region-control ledger | **Not implemented — design only (§10)** | `modernTick` still derives a site's fate purely from the region controller. |

**What this means right now.** With `battlefields: false`, `frontsOn()` is false and `applyTurnFronts` returns `null`: no battlefield opens, no front orders or `[Fronts]` prompt block are produced, no mass troops are raised, no regions flip and no front combat runs. The existing air and naval steps run inside that fronts turn, so they do not execute either while battlefields are off — but the `air` and `navies` switches are on and air/fleet units remain raisable and movable. Until the operational engine lands (§16), a war in Emutopia vs Kiwiland has **no automatic land fighting**: formations can be moved and units raised, but battles, capture, Withdraw and region control arrive with the later slices. That is the direct consequence of the owner's "no narrative fallback" decision: no land fighting happens until actual formations are ordered to fight.

---

## 3. What exists today

### 3.1 Map tokens and standing orders

| Aspect | Current behaviour |
|---|---|
| A unit | `world.units` record: id, name, type (`infantry`, `armor`, `air`, `naval`, `artillery`, `garrison`), ownerCode, strength 0–100, lng/lat, status (`idle`/`moving`/`engaged`/`defeated`/`pending`), posture, `committedTo`, optional `orderId`. This slice adds `echelon`; naval formations gain per-vessel records (§11). |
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

`fronts.battlefields` is the land-war switch. Set to `false` (as in Emutopia vs Kiwiland; intended globally for this mode), the fronts engine is **not used for land war at all**: no battlefield opens; no front orders are requested, planned or applied and no `[Fronts]` prompt block is sent; the War Room has no fronts; no automatic mass troops are raised and no named formations are absorbed into a front grid; no front combat runs and no region flips or ground control are painted; the fronts engine's records are not written, read or reconciled for land war.

**No narrative or event-only fallback.** Revision 2 recommended leaving AI-vs-AI wars to "narrative/events only" for v1. That is withdrawn; the owner explicitly rejected narrative resolutions. All land fighting is performed by the operational system on actual map formations:

- AI countries at war must **raise/deploy actual formations and order them through the same operational layer** (Attack, Capture, Move, Hold, Withdraw, Support; §14).
- A war with **no formations** simply has **no land fighting** until formations exist — no automatic raising, no front grid, no narrated battle, capture or region flip.
- AI behaviour that assumed fronts is removed or replaced: War Room/front-prompt assumptions, front-ledger orders, and any "the simulator fights this war" contract. AI must not invent front battles, casualties or region control; the engine is the authority over contact, push-back and capture.
- **Air and navy switches stay on** so aircraft and fleet units can be raised and ordered. Fronts gating only turns `battlefields` off; it must not disable naval or air unit types. (Today the existing air/naval steps run inside the gated fronts turn and pause while battlefields are off — §2, §11.1. The operational layer's naval rules are the designed home for sea fighting; land-based air is a hook, §17.)

### 4.2 Requirements

- ZoC 40 km infantry/irregular, 60 km armour/mechanized; irregulars count as infantry for capture/ZoC with lower combat weight; artillery and garrisons project no ground ZoC (garrisons contest their site).
- Movers entering an opposing ZoC stop at the first contact point; both sides pinned; no passing through; no tunnelling on fast or sub-day moves.
- No contact, battle or capture except at war; Attack/Capture on a foreign target **opens war at order issue**; no auto-war at first contact.
- Capture: an own maneuver formation with the site in its ZoC holds it for a timer (3 days; 2 undefended) or assaults it with a Capture order; garrisons contest; enemy maneuver ZoC denies/pauses; no capture while an active engagement's battle zone covers the site; troops stay around sites, not inside them.
- Region control follows the key settlement set; split settlements make a region contested; sites follow; independent site control covers enclaves.
- Multi-unit engagements with frontage, support, reserves, escalation, push-back/rout; no automatic resumption of a Move order.
- Withdraw: a deliberate order breaking contact, leaving the line to a safe distance respecting ZoC, costing losses while disengaging and imposing a cooldown; never automatic.
- Front command: a larger model manages the line and rotates units only through ordinary engine-validated orders, under a player delegation toggle with limits, an audit log and a defined outcome when a line breaks.
- Naval forces: 12 classes as data + per-vessel tracking now; sea rules designed here (detection first, one-day turns, role matchups, salvos, interception, hit points, repair/port, supply/basing, radar, land-layer interaction).
- Battles, capture and region control resolve on every skip (including engine-only, no AI key) in fractional days; deterministic; save/reload safe; scale to hundreds of formations without O(n²) checks or map clutter.
- AI countries play by the same rules with real formations and real orders; engine outcomes are authoritative.

### 4.3 Non-goals for this design

Air combat redesign or land-based air interception zones (existing air features not redesigned; carrier air squadrons are part of §11; land-based air support is a hook); artillery/MLRS auto-fire and firing ranges; full land supply/logistics/readiness (combat uses a simple readiness baseline unless stated); formation recruitment/production, merging/splitting battalions into brigades/divisions and an order-of-battle editor; equipment/manpower costs, reinforcement and replacement (strength stays a percentage for now); amphibious lift UI beyond the §11.3.8 sketch; peace treaties, annexation and diplomacy beyond the existing war-ledger path (peace terms may override operational region control).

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
- **Many formations per side:** no cap per engagement or side; frontage (§8.2) limits how much fights at the front.
- **In this slice:** `echelon` is preserved by `normalizeUnitEntry`; deploy offers battalion/brigade/division; the card shows echelon and strength; scenario/AI spawns may set it; tests cover schema, deploy and display. **Not in this slice:** raising/merging/splitting formations or an order-of-battle editor — later UI/logistics; echelon support does not depend on them.

### 5.3 Stacking and spatial scale

- Any number of **friendly** units may share a location; no per-unit collision or one-per-cell rule. **Enemy** units cannot enter a ZoC (contact stops them), so opposing stacks are separated by the contact boundary unless already in contact.
- Spatial index: a grid hash (cell ≥ 100 km) for ZoC/contact/support queries, so 200–500 battalions avoid O(n²) pair checks; engagements use union-find clustering per war/side pair; naval contacts use a separate sea grid.
- Rendering: group friendly units within ~15 km into a **stack counter** at low zoom ("4 units / 2 brigades"), expanding to individual counters at high zoom or on click; selection chooses within a stack; no per-unit hard cap for the player (existing `enforceUnitVolume` keeps limiting AI spam).
- Performance target: 300 land units, 100 simultaneous contacts and 20 active engagements advance a month-long skip well under a second of engine time (benchmark a synthetic 500-unit case).

---

## 6. War, peace and orders

### 6.1 Hostility and war opening

- **Opposing** = owners on opposite sides of an **active war** (`world.wars`), including allies/co-belligerents named on its sides. Same side/friendly = no contact and no ZoC contest.
- **At peace** there is no automatic contact, battle or capture, even if formations overlap; moving through foreign territory at peace starts nothing. **Scenarios start at peace** (Emutopia vs Kiwiland has no war records or battlefields). Never auto-start a war to showcase the system; wars begin only through an explicit hostile order (or existing diplomacy/events).
- **War opens at order issue (settled).** Issuing an **Attack** order on a foreign unit whose owner is not at war with the attacker's polity opens war immediately; issuing a **Capture** order on a foreign settlement/site likewise opens war immediately. War opens through the existing war-ledger/event path (war record, notification, relation effects, allies joining per existing rules) before movement or the timer begins. A Capture is not a peacetime land grab.
- **No auto-war at first contact.** Polities at peace never fight or capture merely because formations meet or overlap; contact exists only between opposing sides of an active war. After a war opens, any opposing formations already inside each other's ZoC are in contact immediately and form engagements at the next phase.
- **Friendly/ally targets** are refused; no war opens. **Already at war**: no new war, the order is simply issued.
- **War end / ceasefire:** engagements end; Attack, Capture, Support and Withdraw orders clear; capture jobs cancel; units stay with no further losses; control stays as it stands unless peace terms transfer regions (§10). No automatic resumption of old orders.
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
- **Roles:** **engaged** — in contact and within frontage; full power and losses. **Frontage reserve** — in contact but beyond frontage; `RESERVE_SHARE` of power, reduced losses, feeds the line as units ahead are lost or pushed (contact reserve, not operational reserve). **Support** — unengaged formations in support position (§6.2, §8.2); contribute power, not pinned, no losses until contacted. **Operational reserve** — unengaged formations in a sector's reserve area, not part of the engagement until ordered to Attack/Move/Support; front command (§9.3) moves formations between reserve, line and support. **Withdrawing** — executing Withdraw while still in contact; no power, disengagement losses.
- **Escalation:** the engagement grows as reinforcements (units whose ZoC overlaps an engaged unit's, or that Move/Attack/Support into contact) join as engaged or frontage reserve; as support arrives within 60 km; and as reserves are committed beyond frontage. Display an escalation state (contact/skirmish → battle → major engagement) from committed power — a readout/event, not a separate mechanic.
- **End:** when no hostile pair remains in contact (distance > max ZoC), one side has no live engaged units left in contact (destroyed, pushed out, withdrawn), or the war ends. Survivors become `idle`/`holding`; orders were already cleared; supports return to holding; the record closes and yields event/log text. No automatic Move resumption.

### 8.2 Frontage, support, reserves and class power

At each micro-step (`dt` days), for every active engagement:

1. **Engaged power and frontage.** Per side, sort engaged units by `basePower` (then id). The first `FRONTAGE = 9` battalion-equivalents (sum of frontage costs) fight at full effect; engaged units beyond frontage are **frontage reserves**, counting at `RESERVE_SHARE = 0.25` of power and taking reduced losses. `FRONTAGE` is raised from Revision 2's 6 to **9** so a full division (weight 9) fits; it is a tuning constant and must be ≥ the largest echelon weight (or allow proportional overflow).
2. **Support power.** Friendly land maneuver units not engaged and in support position — within `SUPPORT_RADIUS_KM = 60` km of the engagement contact/zone, outside opposing ZoC — add `SUPPORT_SHARE = 0.25` of their `basePower` each, capped at `SUPPORT_CAP = 0.5 × engaged power` of that side. They take no losses unless contacted; if an enemy enters their ZoC they become engaged and the battle escalates. Artillery/MLRS support is a later hook (`CLASS_POWER.artillery = 1.2` reserved).
3. **Effective power** `P_side = engagedPower + supportPower`. Apply the difficulty edge (reuse `DIFFICULTY_EDGES` power/pace/reserves/mend mapped to combat: the side fighting a human gets its edge; difficulty never touches deterministic contact, capture or region-control rules) and small explicit modifiers (`posture: "holding"` defence bonus; terrain later).
4. **Attrition.** Each side loses strength at a rate proportional to the enemy's effective power and inversely to its own, e.g. `lossPerDay_side = ATTRITION_K × (P_enemy / max(P_own, 0.1))`, capped, distributed among its engaged/frontage-reserve units in proportion to their committed power (frontage reserves take `RESERVE_LOSS_SHARE` of the per-unit share). `ATTRITION_K` is tuned so equal battalions fight several days before a decision and a 2:1 edge wins in a few days; never delete a full-strength unit in one micro-step. Strength floors at 0; a unit at 0 is `defeated` and leaves the engagement. Apply `dt` proportionally so 6 h = 0.25 day of fighting.
5. **Momentum and push-back.** Track a per-side momentum from the power ratio (`ratio = (P_enemy − P_own) / (P_enemy + P_own)`; the losing side accumulates `ratio × dt`). When a side's momentum exceeds a threshold (e.g., 1.5 day-equivalents at a losing ratio) or its average engaged strength falls below a break point (e.g., 35%) with a losing ratio, it is **pushed back**: every engaged unit on that side moves `PUSHBACK_KM = 20 km` [tune] directly away from the enemy's power-weighted centroid (deterministic; seed-derived bearing if coincident); the winning side's engaged units may advance `ADVANCE_KM = 5 km` [tune] along the same axis; pushed units become `routed`/retreating for the remainder of the skip, lose a little extra strength/cohesion and have their orders cleared. If a pushed unit lands within an enemy ZoC it is in contact again next micro-step; if it escapes all opposing ZoC the engagement may break. Push-back applies per side, so multiple losing units give ground together and a side can be pushed repeatedly. It is the **automatic** retreat mechanism, distinct from Withdraw (§9.1): no cooldown beyond the skip, not ordered, never while winning.
6. **Break/end:** if one side's engaged units all leave contact (pushed out, defeated, withdrawn), the engagement ends; the winner holds. No auto-advance of old orders and no pursuit in v1.
7. **Events/log:** contact, engagement start/merge/escalation, support arrival, reserve commitment, push-back, rout/defeat, withdrawal, engagement end — deterministic entries with date/place for timeline and AI.

**Initial constants (tuning placeholders):**

| Constant | Initial value | Notes |
|---|---|---|
| `FRONTAGE` | 9 battalion-equivalents | Per side, per engagement; raised from 6 so a division fits |
| `RESERVE_SHARE` / `RESERVE_LOSS_SHARE` | 0.25 / 0.25 | Power share and relative loss share of frontage reserves |
| `SUPPORT_SHARE` / `SUPPORT_CAP` | 0.25 / 0.5 × engaged power | Per supporting formation / total cap |
| `SUPPORT_RADIUS_KM` | 60 | Support position / proximity |
| `ATTRITION_K` | calibrate | Equal battalions last days; 2:1 wins in a few days |
| `PUSHBACK_KM` / `ADVANCE_KM` | 20 / 5 | Per push-back event |
| Momentum threshold / break point | 1.5 day-equivalents / 35% | Push-back triggers |
| `DISENGAGE_LOSS_MULT` | 1.5 | Extra loss multiplier while withdrawing in contact (§9.1) |
| `WITHDRAW_SAFE_KM` / `WITHDRAW_COOLDOWN_HOURS` | 15 / 12 | Safe margin beyond enemy ZoC / no re-entry |
| `ROTATION_CADENCE_HOURS` / `ROTATION_ORDERS_PER_SECTOR` | 12 / 3 | Front command tick / order budget (§9.3) |

All arithmetic uses elapsed `dt`, so sub-day skips resolve fractional combat consistently. Tune with unit tests: equal battalions, 2:1, 3:1, brigade vs battalions, division frontage, support swing, multiple engagements.

### 8.3 Player controls in battle (v1)

Hold keeps a unit on station/defending; Attack against a specific enemy joins/designates it; Support moves an unengaged formation to supporting position; Withdraw breaks contact; Move is blocked while engaged. Withdraw is the voluntary exit; push-back is the automatic result of losing the firefight; neither resumes an old Move order. Front command (§9) is how a larger model rotates formations on/off the line on the player's behalf, using exactly these orders.

### 8.4 Determinism, difficulty and existing constants

We reuse the type power factors (1.0/1.6/1.2) and difficulty edges as starting points, but the new resolver is separate code and never calls `runFronts`, `openBattle`, `absorbUnit` or region flips. Resolution must be deterministic given (world, orders, elapsed days, seed); tie-breaking uses unit id and a seed-derived bearing for push-back direction.

---

## 9. Withdraw, relief in place and front command

### 9.1 Withdraw / Break contact order

**What it is.** A voluntary disengagement from the current engagement(s). Available on the card for an own engaged (in-contact) land maneuver formation, and the order a front manager uses to pull a unit off the line. Never automatic: losing a battle, low strength, an engagement ending or a new skip never triggers it. Automatic retreat is push-back only (§8.2).

**Execution** (same micro-step loop as movement):

1. At the next micro-step the formation stops attacking: Attack, Capture, Support and Hold intent clear, any Capture job is cancelled, and it becomes `status: "withdrawing"`, `posture: "withdrawing"`.
2. It **contributes no power** while disengaging (it cannot fight back), cannot capture or support, and remains a target while still inside an opposing ZoC.
3. It moves directly away from the power-weighted centroid of the opposing engaged units (or nearest opposing unit if in contact without an engagement record) at its normal redeploy pace (`WITHDRAW_SPEED_SHARE`, default 1.0) in normal micro-steps.
4. **Respecting ZoC.** It may move out through the ZoC of the formations it is engaged with — that is the act of breaking contact. It may **not** enter the ZoC of any other opposing formation: if the escape path crosses another hostile ZoC it stops at that boundary and is in contact with that formation (withdrawal blocked or partial; new contact reported).
5. **Safe distance.** It is safe once outside every opposing ZoC by a margin: distance > (largest opposing ZoC radius in the engagement) + `WITHDRAW_SAFE_KM` (default 15 km). The order then ends: `idle` at its position, posture cleared, cooldown starts.
6. **Losses while disengaging.** For each micro-step still in contact it takes losses at `DISENGAGE_LOSS_MULT = 1.5` times its normal share while the enemy's full power resolves against the remaining line. A withdrawal under a winning enemy is costly — the risk that makes rotation a decision, not a free reset.
7. **If it cannot get clear** within the skip's movement budget (or is boxed in) it remains in contact: the engagement stays active, the formation stays `withdrawing` (zero power, taking losses), and the order persists into the next skip. The player can cancel with Hold, resuming normal engaged fighting from the next micro-step; push-back ends the attempt normally. If the engagement ends for another reason, the order completes to safe distance if possible; otherwise the formation becomes idle.
8. **Cooldown.** On reaching safety the formation gets `withdrawCooldownUntil = now + WITHDRAW_COOLDOWN_HOURS` (default 12 h, tied to sub-day steps: a 6 h skip is not enough, a 12 h skip is). During cooldown, Attack, Capture, Support and any Move whose path would enter an opposing ZoC are refused; Move away and Hold are allowed. It cannot instantly re-enter the line.
9. **Cancellation:** no recall mid-micro-step; Hold cancels from the next micro-step; war end cancels. On completion old orders are gone — no auto-resume.

**Effects on the engagement.** Withdrawing units drop out of engaged power immediately, freeing frontage for the next formation in contact, and leave the engagement when out of all opposing ZoC. If all of a side's formations leave contact, the engagement ends and the other side holds the field. A withdrawing formation projects no ZoC, so it cannot pin the enemy; enemy units may advance once it is out, while its own escape respects enemy ZoC as above. It stops giving support, and leaving the battle zone can lift capture suppression once the engagement ends.

| | Withdraw (ordered) | Push-back (automatic) |
|---|---|---|
| Trigger | Explicit order from player or delegated front manager | Losing momentum/strength threshold (§8.2) |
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

### 9.3 Front command / micromanagement mode

A mode in which a larger model manages the line of contact and chooses what to rotate on and off it. The "larger model" is the turn's story/GM model that already writes orders for the player's side when delegated; it acts as a front commander, not an editor of state. Every action becomes an ordinary order on the same operational layer, validated and executed by the engine: **no teleporting, no bypassing contact, ZoC, capture, supply or cooldown rules, and no overruling of combat results.**

**Sectors.** A **front sector** is a persisted command grouping (`world.frontSectors`), not a battlefield or region: it does not affect ZoC, contact, control, capture or battles by itself.

| Field | Meaning |
|---|---|
| `id`, `name`, `warId`, `owner` | Identity; the war and the polity whose formations it commands |
| `center {lng, lat}`, `radiusKm` | Area of the line/objective; default radius 100 km (range 60–150) |
| `priority`, `objective` | 1 high / 2 normal / 3 low — reserve allocation order and minimum-hold waivers; objective text or target ("Hold Redford and the western approach"), shown to the manager |
| `reservePoint {lng, lat}`, `assigned` | Where operational reserves gather (default behind the center, away from the enemy); unit ids under this sector's command (a formation belongs to at most one sector) |
| `minHold` | Minimum battalion-equivalents of non-withdrawing formations to keep in contact (default 2) |
| `delegation`, `policy` | `{ mode: "off" \| "advisory" \| "delegate", authority: "rotate" \| "sector" }`; rotation thresholds (§9.3.5) managed by the manager |
| `status`, `createdBy`, `updatedAt` | `idle` \| `held` \| `pressured` \| `broken` \| `abandoned`; provenance and last change |

Sectors are created by the player ("Create front sector here" on the map/engagement card, pre-filled from the contact point) or predefined by a scenario/AI. Unassigned formations are **army reserve** and untouched by any manager. With `rotate` authority a manager orders only `assigned` formations; with `sector` authority it may also pick up unassigned formations inside the sector radius.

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
- **Audit trail:** `world.frontCommandLog` (capped, e.g., last 200 entries) records every proposal, acceptance, rejection, policy execution and relief handover: `at` (date and decimal day/time), round, skip index, sectorId, source (`player`/`manager`/`policy`), action, unit(s) (out/in), role change, manager reason (≤ 140 chars, optional), outcome (`issued`/`executed`/`rejected: reason`/`cancelled: reason`). The sector panel shows the log filtered by sector; timeline events are emitted for completed reliefs, sectors broken, sectors abandoned, and delegation/policy changes. The log answers "what did the model do and why".
- **Revoking:** switching delegation to Off/Advisory stops future manager/policy orders at the next tick; pending manager orders are cancelled unless already executed; direct player orders always win. Revocation and its reason are logged.

**Defeat condition if the line breaks.** **Hold value** = sum of frontage weights of the sector's non-withdrawing formations currently in contact with opposing formations inside the sector (engaged or frontage reserve); withdrawing and routing formations count zero. **Sector status** is evaluated every micro-step and reported each tick:

| Status | Condition | Meaning |
|---|---|---|
| `idle` | No assigned formation in contact and no enemy in the sector area | Quiet |
| `held` | Hold value ≥ `minHold` and at least one non-withdrawing formation in contact | The line holds |
| `pressured` | Hold value < `minHold`, or momentum strongly against with no reserve available, while still in contact | Warning: commit, support, relieve or plan a withdrawal |
| `broken` | No non-withdrawing friendly formation remains in contact in the sector while enemy formations are still present in contact or in the sector area (all line formations routed, defeated or withdrawn, and no reserve has taken over) | **The line has broken — sector defeat** |
| `abandoned` | Player or `sector`-authority manager ordered `abandon` | Voluntary concession |

**When a sector breaks:** (1) the sector is marked `broken`; an event and notification are raised ("Front broken at <sector> — the line is open"); any delegation on it is **suspended** and reverts to the player, with the suspension and reason logged, so the manager stops feeding formations into a lost line. (2) The enemy is no longer pinned there: with no friendly engaged formations the engagement ends for the enemy side; enemy formations may advance freely and can start capturing key settlements/sites in the sector without a covering battle zone from it (all normal ZoC, garrison, capture-timer and contest rules still apply). (3) Surviving friendly formations are already out of contact (routed or withdrawn) and stay on the map where they are — no teleport to a fallback; the player must form a new line from reserves in other sectors or reissue orders; a broken sector can be re-created once a line re-forms. (4) **Consequences cascade through control, not directly:** a broken sector does not itself flip a region or site; it opens the road. If the enemy goes on to capture the region's key settlements, region control follows §10 (contested, then flipped). Losing an administrative key settlement/capital is a war-level defeat event for reporting and peace calculations, but v1 has no automatic total capitulation — the war continues under existing war/peace rules. An `abandon`ed sector has the same open-road effect but is recorded as a voluntary withdrawal, not a break, and delegation ends.

**Example (one tick).** Sector "Redland Gap", priority 1, `minHold` 3, reserve point 20 km behind the line; 1st Brigade engaged at 38%, 2nd Bn engaged at 70%, 3rd Bn supporting, 4th Bn in operational reserve at 96%. At the 12 h tick the policy `rotateOutBelow: 40` selects 1st Brigade and the manager issues `relieve(out: 1st Brigade, in: 4th Bn)`: 4th Bn Attacks into contact and joins (frontage 6 → 9); the handover condition holds, so 1st Brigade Withdraws (power 0, 1.5× losses while in contact) until outside enemy ZoC + 15 km, then idles with a 12 h cooldown. The log shows the issue, contact, withdrawal, safety and completion; 1st Brigade reaches the reserve point only by a later Move and cannot re-enter contact for 12 h. Had 4th Bn been stopped by another enemy's ZoC, the relief would be cancelled, 1st Brigade would keep holding, the rejection would be logged, and the manager could try another reserve at the next tick within budget.

---

## 10. Site capture, key settlements and region control

### 10.1 Key settlements and the control model (settled)

- **Designation.** Each land region that can change hands designates a non-empty set of **key settlements** — site tokens (cities, capitals, ports, major sites) marked as control points: `region.keySettlements: [{ siteId, administrative?: boolean }]` (or a `world.keySettlements` map keyed by region id). A key settlement is an ordinary site token, so all site, garrison, ownership and capture rules apply. One may be marked **administrative** (the seat/capital). Recommended default: every national capital and regional administrative seat is a key settlement; ports and major cities are added where the scenario wants a multi-point region. A region with no key settlements cannot flip by operations (owner stays; events/peace may still transfer it). The scenario author or GM designates them; details are a tuning question (§15).
- **Holding a key settlement.** A side *holds* it when the settlement's effective controller is that side (its polity or a co-belligerent on the same war side). Control changes only by (a) a completed capture under §10.2 (timer, garrison contest, ZoC denial, battle-zone suppression all apply), (b) an event/peace/GM transfer, or (c) a region flip setting controllers. Passing through, covering with ZoC or camping nearby does **not** hold a settlement; troops must capture it, or already own it.
- **Region control rule — recommended default, "the set".** A region is controlled by the side that holds **all** of its key settlements. Let `K` be the set:
  - **Controlled:** some side `S` holds every `k ∈ K`; `S` controls the region (administering polity below). For a region with a single key settlement — commonly its administrative seat/capital — this reduces to "whoever holds the capital controls the region".
  - **Contested:** key settlements are held by different sides (or one is not held by any belligerent). No side controls the region; the previous/nominal owner remains the region's owner for diplomacy, peace terms and events; the region is marked **contested**.
  - **Unchanged:** the nominal owner holds all key settlements (no belligerent has taken any). Regions with no key settlements are never contested or flipped operationally.
- **Why "all", not "the capital alone".** A multi-key region is a campaign in itself: taking one key settlement makes the region contested — denying the old owner full control and giving the captor an enclave — but does not hand over the region until the set is complete. A region whose only key settlement is its seat flips with the seat. This is the recommended default. The owner's wording allows the alternative ("all, or the capital/administrative"): a scenario may flag a region `seatDecides: true`, where holding the administrative seat alone flips ownership and other key settlements only mark/deny contested. Keep that as a per-region tuning option; default = full set.
- **Which polity administers a flipped region.** Control is by side (war side, including co-belligerents); the administering polity is the captor of the administrative key settlement if that settlement is held by that side, otherwise the captor of the last key settlement that completed the set. Independent site controllers inside the region are cleared and all its sites follow the new controller (§10.3). Coalition administration is open for tuning (§15).
- **Flip evaluation** runs immediately whenever a key settlement's controller changes (capture completion, event/peace transfer) and on load/reconciliation:

| Region state | Condition | Region controller | Sites in the region | Region-level effects |
|---|---|---|---|---|
| Held by nominal owner | Nominal owner holds every key settlement | Nominal owner | Per site controller | Normal |
| **Contested** | No side holds every key settlement; at least one key settlement held by a different side | Nominal owner unchanged (for diplomacy/peace/events) | Each site operates for its own controller; captors keep key settlements and enclaves | Suspended (recommended): no region-level yields/levies; only site-level output |
| **Controlled by a new side** | One side holds every key settlement | Administering polity of that side | Every site in the region gets the new controller (enclaves cleared) | Normal, for the new controller |
| No key settlements | — | Unchanged | Per site controller | Normal |

- **Flip:** when a side completes the set — region controller/owner becomes the administering polity; status becomes controlled; every site in the region gets controller = the new controller; event "Region <name> falls to <polity>"; notification to the former owner/AI/player; markers, ledger, ownership and war/peace accounting updated. When the set is split — status contested; event "Region <name> contested — key settlements split"; nominal owner unchanged; site controllers stay as they are. **Recapture:** any side at war may capture key settlements back; the same evaluation runs; regaining all flips control back; splitting leaves it contested. Events/peace/GM transfers override operational control and reset site controllers.
- **This replaces Revision 2's "regions event-driven for v1".** Revision 2 left region ownership to events/GM/peace deals and treated a captured site as an enclave until an event changed the region. Revision 3 puts **operational region control in scope**: troops on the map capture key settlements, and the key settlement set determines region ownership, contested status and site control. Events, peace deals and GM edits remain and can transfer a region directly, but they are no longer the only way a region changes hands in war.

### 10.2 Capturing a site or key settlement

- **Targets:** hostile sites — owned/controlled by a polity on the opposing side of an active war — or a foreign site/key settlement targeted by an explicit Capture order, which opens war at issue (§6.1). A key settlement is captured exactly like any other site; capturing it triggers the region evaluation of §10.1.
- **Covering formation:** an own **maneuver** formation (infantry/irregular or armour/mechanized; not artillery, garrison, air or naval) whose ZoC contains the site's coordinates. Troops are camped/based **around** the site, not placed inside it; being within ZoC (40 km infantry/irregular, 60 km armour/mechanized) is sufficient; the site is never "occupied" by the unit.
- **Automatic capture** requires the covering formation to be **stationary** (no Move/Attack/Support order; idle/holding on station, not passing through), the sides at war, no garrison at the site and no opposing maneuver ZoC covering it. An **explicit Capture order** pins the formation (or moves it into ZoC first, §6.2) and runs the timer even against a garrison.
- **Captor country** = the owner of the covering formation that started the job; allied coverage can help deny/contest but does not steal credit. Multiple hostile sites in one ZoC each get an automatic job unless an explicit target is chosen; an explicit Capture targets one.
- **Timer:** **3 days (72 h)** normal; **2 days (48 h)** if the site is undefended at that moment (no garrison and no opposing maneuver unit's ZoC covering it). Progress accrues in elapsed days, including 6 h = 0.25 and 12 h = 0.5; shown as "Capturing — 1.5 / 3 days".
- **Contest and denial:** any **opposing maneuver battalion** (infantry/irregular or armour/mechanized, even moving) whose ZoC covers the site **denies/contests** the capture: progress pauses (not reset) while the denial stands; symmetric (the defender's battalion denies the attacker; the attacker's covering battalion denies a defender's recapture). A **garrison token** at the site contests: automatic hold does not progress; an explicit **Capture** is an assault running a **3-day timer** with the garrison contesting; on completion the garrison is neutralised/removed and the site captured. If another enemy maneuver battalion covers the site, the job pauses until that denial clears. (Tuning: whether a garrison must instead be defeated by an engagement first; recommended default is the explicit Capture assault neutralises it.)
- **Coverage lost:** if no friendly stationary covering unit remains in the site's ZoC during a micro-step, progress resets to 0; losing all coverage cancels the job; a new covering unit starts from 0. Ordering the covering formation to Move/Attack/Support/Withdraw cancels its job.
- **Active battlefield:** while the site or key settlement lies in **any active engagement's battle zone** (union of engaged units' ZoC + buffer; §8.1), no capture progresses and no Capture order can start; existing progress is paused (kept) and resumes only when the battlefield no longer covers it and other conditions hold. **No capture while an active engagement covers the site/settlement.**
- **Completion:** the site's effective controller becomes the captor; marker/token owner and controller update; label shows the captor ("Cairns Power Station — Cassowary Rebels"); the site **operates for the captor** even if the region is still enemy-held (enclave; §10.3); no destruction roll for a deliberate capture in v1; the covering formation stays, returning to idle/holding when its explicit Capture order ends. If the site is a key settlement, run the region-control evaluation immediately (§10.1) — it may make the region contested or flip it; on a flip all sites follow the new controller. Recapture follows the same rules.
- **Garrisons and ZoC on key settlements:** identical to any site — a garrison contests, a manoeuvre ZoC covering the settlement denies/pauses, an active engagement covering it suppresses capture. A key settlement gets no shortcut capture; taking a capital is the same 3-day (or 2-day undefended) job as any other site.

### 10.3 Site controller ledger (independent site control)

- Add an optional **site controller** (`token.controller` / `capturedBy` + capture metadata) to economy tokens, defaulting to the region controller when absent. **Effective site controller** = `token.controller` if set, else the region's controller.
- `modernTick` uses the effective controller: controller set and equals owner → the site operates for its owner regardless of the region controller; controller set and differs from owner → occupied/idle by that controller; absent → existing region rules unchanged.
- Markers sync, Ledger/summary rows, site cards and construction ownership checks read the effective owner/controller. A captured site's production/power/offices/welfare/factories count for the captor while it is an enclave (recommended: full operation, no supply network).
- **Region flip:** every site in the region gets controller = the new region controller (independent enclave controllers are cleared; key settlements are already held by the winning side) — sites follow settlement/region control. **Event/peace/GM region transfer** does the same and overrides operational control.
- **Unit capture** of a non-key site sets its controller (enclave). In a contested region each side keeps the sites and key settlements it holds; captures inside it operate for their captors; when the set completes, all sites follow the new region controller.
- `world.siteCaptures` (or per-token `capture: { by, hours, startedAt, paused, reason }`) holds jobs: `siteId`, `captor`, `byUnitId`, `startedAt`, `progressHours`, `paused`, `reason` (`coverage`, `garrison`, `denial`, `battlefield`).

### 10.4 Settled, recommended and open

- **Settled (owner decisions):** key settlements are the control points; troops on the map capture them; the region is controlled by holding its key settlement set; split key settlements make a region contested; sites follow settlement/region control; garrisons and manoeuvre ZoC denial apply to settlements; no capture under an active engagement covering the site/settlement; operational region control is in scope and replaces event-only v1.
- **Recommended defaults (tunable):** the full-set rule; administrative polity = captor of the seat, else captor of the last key settlement; contested suspends region-level yields; explicit Capture against a garrison is a 3-day assault that neutralises it; 3-day normal / 2-day undefended timers; full site operation for the captor.
- **Open for tuning (§15):** which and how many key settlements per region; the `seatDecides` alternative; coalition region administration; contested-region economy details; timer values; garrison resolution details.

---

## 11. Naval forces: classes, tracking and sea rules

### 11.1 Scope and status

**In this slice:** the 12 ship classes exist as equipment records and their combat data (ratings, hit points, payloads, radar, supply need/carried) plus per-vessel tracking of current/max HP and payload/loadout are being added as **data**. The Tiny Planet Test Range fields all 12 classes per side (§13.2). **Not in this slice:** any sea combat resolution, detection, interception, damage, supply consumption, coastal fire, amphibious lift or blockade by the class layer; this section is the design for that layer.

**Relation to the existing naval layer.** `src/runtime/naval/` (fleet aggregate strength + posture, day rounds, blockade) is the current behaviour and is unchanged; with `battlefields: false` it does not run (§3.3). The class layer below is the intended operational sea resolver: it keeps the fleet as a `world.units` naval formation, keeps posture-style orders (seek battle, patrol, hold/stand off, withdraw, blockade, escort, transit), and adds per-vessel classes, weapon roles, detection, interception, HP and supply. Whether it replaces the aggregate battle step outright or runs beside it for non-classed fleets is an implementation decision for the naval slice (§16); the `navies` switch remains the gate, and all class data/tracking are inert while no fleet carries vessels.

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
- **Supply pool:** each vessel has `carries supply` (current/max) and consumes `supply need` per day at sea; the fleet pool is the sum of current carried supply. `replenishment-ship` has no listed need and carries 50: it is a supply source, not a consumer in the table. Carrier 50/50; UAV and helicopter carriers 30 carried / 20 need; LST 1 need; submarines 5–10 need; escorts 5–30 need.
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

| Piece | Now (this slice) | Designed here, to build |
|---|---|---|
| 12 class definitions: ratings, HP, payloads, radar, supply | Being added as data | — |
| Per-vessel current/max HP, payload/loadout tracking | Being added as data; not consumed | Damage, reload, repair, supply consumption |
| Detection before combat, contact states, ambush | — | §11.3.1 |
| One-day round sequence, launch, interception, hit/damage | — | §11.3.2–11.3.4 |
| Repair/port, supply/replenishment, radar cueing | — | §11.3.5–11.3.7 |
| Coastal fire, lift/transport, blockade integration | — | §11.3.8 |
| Existing aggregate `runtime/naval/` engine | Unchanged; paused while battlefields are off | Alignment/replacement decision in the naval slice |

---

## 12. Data model, modules and skip pipeline

### 12.1 Modules

| Module (new or changed) | Responsibility | Status |
|---|---|---|
| `src/runtime/unitCombat.js` | `maneuverClassOf`, echelon weights, class power, ZoC radii, war sides, spatial hash, contact-point/segment math, support-radius queries | To build |
| `src/runtime/unitEngagements.js` | Engagement records, contact clustering/merging, roles, frontage/support/reserves, attrition, momentum, push-back, event log | To build |
| `src/runtime/siteCapture.js`, `siteControl.js` / `regionControl.js` | Capture jobs (coverage, contest/denial, suppression, timer, completion); effective site controller; key-settlement evaluation, contested/flip, reconciliation with events/peace | To build |
| `src/runtime/frontCommand.js` | Sectors, snapshot builder, policy evaluation, order validation, relief composite, line-break status, audit log | To build |
| `src/runtime/navalClasses.js` | The 12 class definitions (ratings, HP, payloads, fits, interceptors, radar, supply), per-vessel helpers | Data + tracking being added in this slice; combat fields not yet consumed |
| `src/runtime/navalCombat.js` (design) | Detection, day rounds, launch/interception/hit resolution, ASW/ambush, supply, repair/reload, coastal fire, lift, blockade | To build (naval slice) |
| `src/runtime/unitMapOrders.js`, `gameState.js` | Attack, Capture, Withdraw, Support helpers and block reasons; war opening on Attack/Capture; `issuedBy`; normalize `echelon`/`maneuverClass`/`vessels`, order kinds, engagements, sectors, log, captures, key settlements, site controllers; operational movement phase supersedes `advanceStandingOrders` for land maneuver | Extend |
| `src/engine/economy/modernTick.js`, `summary.js`, `economySiteSync.js` | Effective site controller; contested-region effects; markers; ledger; construction/site-action ownership | Change |
| `src/Game/AI/gameplay.js` (`applySimulationResult`) and AI/prompt/front modules (`frontApply.js`, `frontPrompt`, `buildFrontsBlock`, `frontLedger`, `unitOps`, War Room) | Operational phase; skip fronts when `battlefields` off; events; engine-only parity; AI report; naval rounds at day boundaries; remove/replace fronts assumptions; route AI orders through the operational layer; hide War Room fronts; report contacts/engagements/capture/control | Change (§14) |

### 12.2 Persistent fields (tentative; field names illustrative)

| Field | Shape | Notes |
|---|---|---|
| `world.units[]` | + `echelon` (`battalion`/`brigade`/`division`), `maneuverClass`/`irregular`/`mechanized`, status values `engaged`/`withdrawing`/`routed`, `committedTo` = engagement id, `withdrawCooldownUntil`, `vessels[]` (naval) | Existing units default safely; `echelon` in this slice |
| `world.units[].vessels[]` | `{ id, classId, name, hp: { current, max }, payload: { air, bm, cruise, interceptors }, fit?, status }` | Per-vessel tracking; HP current = max in this slice; air loadout default 0; BM/cruise exclusive |
| `world.pendingUnitOrders[]` | `move`; `attack { targetUnitId }`; `capture { siteId }`; `withdraw`; `support { engagementId? targetUnitId? }`; Hold clears the order and sets posture; `issuedBy: { kind: "player" \| "frontManager" \| "policy", sectorId? }` | Hold is posture/no-order, as today |
| `world.engagements[]` | `{ id, warId, sides, members: [{ unitId, owner, side, role }], contact, zoneRadiusKm, momentum, escalation, startedAt, elapsedDays, status, losses, log, lastEvent }` | Persisted for timeline/AI/save-resume |
| `world.siteCaptures[]` or token `capture` | `{ siteId, captor, byUnitId, startedAt, progressHours, paused, reason }` | `reason`: `coverage`/`garrison`/`denial`/`battlefield` |
| `world.frontSectors[]` | `{ id, name, warId, owner, center, radiusKm, priority, objective, reservePoint, assigned[], minHold, delegation, policy, status, createdBy, updatedAt }` | §9.3 |
| `world.frontCommandLog[]` | `{ id, at, round, skip, sectorId, source, action, units, roleChange, reason, outcome }` | Capped (~200); audit trail |
| `world.keySettlements` / `region.keySettlements` | `{ [regionId]: [{ siteId, administrative? }] }`; optional `region.seatDecides` | Scenario data; designation open for tuning |
| `world.regionControl` (derived/persisted) | `{ [regionId]: { controller?, contested, keyHolders } }` | Evaluated from key settlement controllers; persisted on change for timeline/peace/AI |
| Economy tokens | `controller`, `capturedBy`, `capture` | Effective controller = token controller ?? region controller |
| `worldRules.landWar` | `"operational"` (mode flag) | Gates the operational layer; `fronts.battlefields` remains the fronts switch. Open: mode opt-in/back-compat (§15) |
| `world.wars`, naval state | Existing war ledger; fleet supply current, vessel HP/payload, sea engagement rounds, blockade pressure | Attack/Capture opening uses the existing war-update/event path; war end closes engagements/sectors/capture jobs; existing `seaBattles`/blockades remain for the aggregate layer |

### 12.3 Skip pipeline (every skip, AI or engine-only)

1. Read world/game; compute elapsed `dt`, war sides and active features. Build snapshots for delegated sectors; process model/manager rotation orders for this skip (if interactive/model) and queue them before the first micro-step.
2. Operational land phase, per micro-step: insert rotation/policy orders due at this tick; check relief handover conditions, cooldown expiry and line-break status; move units with Move/Attack/Capture-approach/Support/Withdraw orders; detect contact; stop at contact; clear orders; create/merge engagements; mark withdrawing units; update active engagements (roles/frontage, support, attrition, momentum, push-back, end); update capture jobs (coverage, contest/denial, battlefield suppression, completion), apply site controller changes and evaluate key-settlement region control (contested/flip); arrival/prune Move orders.
3. Front command: at each 12 h tick, evaluate the sector policy within authority/budget/minHold/cooldown and write ordinary orders; record every proposal/execution/rejection in the log; suspend delegation on a broken sector.
4. Naval phase (at each completed day boundary): detection and sea-engagement rounds; launches/interception/damage; ASW; supply consumption; port repair/reload; blockade pressure; transport/landing movement (micro-step transit, convoy interception at day rounds); coastal fire support applied to the land phase as resolved.
5. Apply capture/site/region changes to world economy and markers; create engine events for contacts, engagements, push-backs, withdrawals, captures, region contested/flips, naval battles, supply state, line breaks.
6. Apply event impacts and the economy ledger tick (existing path) so captured sites and economy state reconcile; no fronts.
7. AI prompt (if any) receives the operational report: contacts, engagements, roles, losses, push-backs, withdrawals, capture jobs, region control, sector snapshots/log, fleet state. AI writes strategic actions and validated unit orders; engine results stand. Engine-only skips run steps 1–6 with no model.
8. Save world/game/events; refresh UI.

Sub-day skips resolve 0.25/0.5 day of movement, contact and battle; naval rounds accrue to day boundaries; rotation ticks accrue to 12 h. No "fronts only on day boundaries" limitation remains for land combat.

---

## 13. Scenarios

### 13.1 Emutopia vs Kiwiland (current, fronts off)

| Item | State |
|---|---|
| Polities / regions | Emutopia, Kiwiland, Kaguland, Cassowary Rebels; 16 regions (Emutopia 7, Kiwiland 5, Kaguland 3, Cassowary Rebels 1) |
| Starting wars | **None.** Starts at peace; no `wars`, no `battlefields` |
| Features | `economy: { mode: "constrained", plan: "engine-only" }`; `fronts: { battlefields: false }`; air, navies and transports on — resolved `{ enabled: true, battlefields: false, air: true, navies: true, railTransport: true, seaTransport: true, airTransport: true }` |
| Formations | 11: Emutopia — Canberra Capital Guards (infantry), 1st Cassowary Guards (infantry), Sunward Armoured Group (armour), Coral Sea Fleet (naval); Kiwiland — Auckland Rifles (infantry), Wellington City Rifles (infantry), Wellington Guards (garrison), Southern Air Wing (air); Cassowary Rebels — Cairns People's Guards (infantry); Kaguland — Driftwood Volunteers (infantry), Kagu Home Guard (garrison). All default to battalion (no `echelon` set yet) |
| Verification | `verification.json` passes **46/46** checks, including "scenario library serves fronts off (battlefields false) and keeps air/navies on" with detail `{"enabled":true,"battlefields":false,"air":true,"navies":true,"railTransport":true,"seaTransport":true,"airTransport":true}`. `source/scenario.json` and the bundle both carry the setting |
| Runtime effect | `frontsOn()` is false → `applyTurnFronts` returns `null`: no battlefield opens, no front orders or `[Fronts]` prompt block, no mass raising, no front combat, no region flips. Air/naval unit types remain raisable; the existing air/naval steps inside the fronts turn do not run while battlefields are off |
| Key settlements | To be designated in scenario data in the region-control slice: recommended capitals (Canberra, Wellington, Cairns and Kaguland's seat) plus designated ports/major sites per region; no key-settlement data or operational region control exists yet |
| AI wars | With fronts off and no operational engine yet, an AI-vs-AI war has **no land fighting** until the operational layer and AI unit ops land (§14). No narrative fallback |

### 13.2 Tiny Planet Test Range (new; being added in this slice)

**Purpose.** A pure test and tuning bed for the operational layer: tiny distances fast to step, no economy, no starting war, fronts off, every land class/echelon and all 12 ship classes per side. It is where the tests of §16 are run and tuned.

| Property | Value |
|---|---|
| Planet | Ultra-small **600 × 300 km** freeform planet |
| World coordinates | **0..120 (x) × 0..60 (y)**; **5 km per world unit** |
| Background | Plain sea |
| Land | One elongated landmass, split into four land regions: **Redland West, Redland East, Blueland West, Blueland East** |
| Sea | One **Open Ocean** region with an island hole; carries the fleets; no key settlements, so it takes no part in land region control |
| Polities | **Redland** and **Blueland**; no starting war |
| Key settlements | **Redport** (Redland capital), **Bluehaven** (Blueland capital), **Redford**, **Bluestone** — the four control points. Recommended default: one per land region (Redland West: Redport; Redland East: Redford; Blueland West: Bluehaven; Blueland East: Bluestone) — single-key regions that flip when captured. To exercise contested multi-key regions, a documented tuning variant counts the two ports as secondary key settlements (or gives one region two key settlements) |
| Ports | Two port sites (one per side, set in scenario data), ordinary capturable sites — useful for non-key enclave capture, port basing, repair/reload and blockade tests |
| Features | Fronts off (`fronts.battlefields = false`); **economy off**; air and navies on so aircraft and fleets can be raised; no starting war |
| Naval forces | All **12 ship classes per side** in the sea/Open Ocean — **24 ships** total; per-vessel HP current/max and payload/loadout tracked |
| Land forces | Formations covering battalions, a brigade, a division, irregular, armour, mechanized, artillery and garrison on both sides |
| Use | Test/tuning bed only; not a showcase scenario |

**Suggested starting roster (design; exact counts and positions fixed in the scenario data).** Per side: 2 infantry battalions, 1 infantry brigade, 1 infantry division, 1 irregular group, 1 armour battalion, 1 mechanized battalion, 1 artillery battalion, 1 garrison (9 land formations per side, 18 total), plus 12 vessels (one of each class). Every listed class and echelon must appear on each side. Ships may be grouped into one or more naval formations (e.g., a main surface fleet and submarine patrols); the scenario data defines grouping and initial postures.

**Uses:** ZoC 40/60 km and irregular capture; contact stop on 6 h/12 h skips; Attack/Capture opening war; capture timer (3 d / 2 d undefended), garrison assault, battlefield suppression; single-key region flip; Withdraw, cooldown, relief in place, rotation policy, line-break; push-back; naval detection, salvo, interception, HP/damage, supply/replenishment with all 12 classes; coastal fire, lift and blockade. It is being added in this slice and is not in the repository until the scenario lands.

### 13.3 Other scenarios

Fronts stay on by default in other/upstream scenarios; the operational mode is opt-in per scenario via `fronts.battlefields = false` (and the mode flag, §15). Emutopia vs Kiwiland is the live-operations example; Tiny Planet Test Range is the tuning bed.

---

## 14. AI integration

**Authority.** The engine decides contact, stopping, engagement membership, roles, frontage, support, attrition, push-back, capture progress, site/region control, naval damage, supply and repairs. The AI narrates results and issues orders/strategic actions; it never invents or overrides engine outcomes. No AI-generated battle result, casualty figure, capture or region flip is accepted unless the engine produced it.

**AI wars need real formations (no narrative fallback).**

- The AI must **raise/deploy actual formations** (land, air, naval) through validated ops and **order them through the same operational layer** as the player: Attack, Capture, Move, Hold, Withdraw, Support. Attack/Capture against a polity at peace opens war through the war ledger.
- A country at war with no formations has **no land fighting** until it raises some; no automatic mass-army raising, no front grid, no narrated battle. The AI should raise/deploy when at war (choosing echelon and class, within existing deploy limits/costs and allowed locations — own territory, sites/ports).
- AI formations use the same contact stop, ZoC, capture, Withdraw cooldown, supply and region-control rules; AI brigades/divisions are single formations with their weight.
- The existing "commission a navy / raise air arm" behaviour inside the fronts turn does not run when fronts are off; AI fleets/aircraft come from AI unit ops (or the naval layer's commissioning, later). Air and navy switches stay on so those units exist and can be raised.
- AI-vs-AI wars use the operational layer on both sides; no side falls back to story-only resolution.

**Remove or replace fronts assumptions in AI.**

- No `[Fronts]` prompt block, no front order requests, no front ledger, no War Room fronts when `battlefields` is off. Prompts describe the operational picture instead: contacts, engagements (roles, committed power, momentum, losses, escalation), push-backs, withdrawals, capture jobs and paused reasons, key settlements and contested/controlled regions, front sectors and their status/log, fleet state.
- Existing `unitOps` need review and routing: move ops go through the same micro-step movement/contact rules (no teleport; contact stops and clears the order); strength/remove ops must not alter, delete or reinforce engaged units against engine results; Attack/Capture ops open war through the war ledger. The model must not write front orders, battlefields, region ownership or combat outcomes.
- War Room/front UI is hidden or replaced by operational controls and the front command panel (§9.3); unit-director instructions describe formations, orders, contact and capture.

**AI as front commander.** A delegated front manager (§9.3) is an AI (the larger model) operating on the player's behalf with explicit authority, budget, minimum-hold and audit; it uses the same order layer and cannot do diplomacy, capture orders or state edits. AI countries can use the same sector/policy machinery for their own formations.

**Tests for the AI contract:** with `battlefields: false`, no front orders are produced, no `[Fronts]` block sent, no battlefields opened, and no region flips without key-settlement capture; an AI unit op Attack/Capture at peace opens war; an AI move op stops at contact; an AI cannot edit an engaged unit's strength or delete it; an AI-vs-AI war with no formations produces no land fighting.

---

## 15. Open tuning questions

These remain genuinely open; everything the owner decided is settled in the sections above. Recommended defaults are starting values for tests.

| # | Question | Current recommendation / range |
|---|---|---|
| 1 | **Attrition constants** | `ATTRITION_K`, caps, class factors (1.0 / 0.65 / 1.6 / 1.2), break thresholds; equal battalions should last days, a 2:1 edge win in a few days, sub-day skips scale by `dt` |
| 2 | **Frontage, reserves and support tuning** | `FRONTAGE` 9 (was 6; must fit a division), `RESERVE_SHARE` 0.25, `RESERVE_LOSS_SHARE` 0.25, `SUPPORT_SHARE` 0.25, `SUPPORT_CAP` 0.5, `SUPPORT_RADIUS_KM` 60; test battalion spam vs brigades/divisions |
| 3 | **Capture timers and contests** | 3 days normal vs 2 days undefended; garrison = explicit 3-day assault neutralising it; coverage loss resets to 0; denial pauses; multiple sites per ZoC each get a job; key settlements use the same timer |
| 4 | **Push-back** | `PUSHBACK_KM` 20, `ADVANCE_KM` 5, momentum threshold 1.5 day-equivalents / break point 35%; direction with multiple enemies or surrounded, water/map edge, repeated pushes, interaction with capture/support/Withdraw |
| 5 | **ZoC edges** | 40/60 km; custom patrol radius clamp 20–80 km; covert units; withdrawing units project none; whether land ZoC/contact/push-back applies over water/coast; artillery/garrison exceptions |
| 6 | **Sea engagement tuning** | Detection ranges/bands; launch rates; `P_HIT`; warhead damage (AS/cruise 8, BM 12, air 6, torpedo 10); `MISSILES_PER_BUNDLE`; per-ship hit caps; damage-state bands; repair/reload rates; supply need/carried scaling; lift capacities (LST 1, UAV/heli carriers 2); submarine detection/ambush; EMCON |
| 7 | **AI rotation policy** | Default policy thresholds (`rotateOutBelow` 40, `keepEngaged` 2, `commitWhenFrontageBelow` 0.75, `commitWhenPowerGap` 0.2, `supportAt` 0.5); 12 h cadence; 3-order budget; `minHold` default 2; when to `abandon`; how good the manager must be |
| 8 | **Key-settlement designation details** | Which sites count (capitals, ports, major cities), how many per region, administrative flag; full-set vs `seatDecides`; contested-region economy effects; coalition administration; regions with no key settlements; how Emutopia vs Kiwiland regions are designated |
| 9 | **Multi-country wars and groups** | War-side membership, allies joining mid-battle, coalition capture credit and region administration, puppets/groups, wars between third parties, attacks on a polity already at war elsewhere |
| 10 | **Strength and equipment logistics** | Meaning of strength (men/equipment), manpower/equipment cost of formations, reinforcement/replacement, land supply/readiness, division losses, raising/merging battalions into brigades/divisions UI; currently strength is relative/flavour and deploy/spawn can create arbitrary strength |
| 11 | **Save compatibility and mode opt-in** | New optional fields default safely; existing/upstream saves keep working; operational mode flag vs `battlefields: false`; switching mode mid-campaign; old engagement/sector/capture records on load; fronts default-on for other scenarios |

**Implementation details to settle in tests (defaults proposed here, not owner decisions):** garrison resolution (explicit Capture neutralises; alternative: defeat in an engagement first); push-back edge cases; land movement over sea/terrain; micro-step cap and benchmark (500-unit synthetic case); site/region ledger reconciliation with events/peace; replacement of front transports; air-support hooks; how the class naval layer aligns with or replaces the aggregate `runtime/naval/` engine.

---

## 16. Implementation slices (what is now vs next)

| Slice | Contents | State |
|---|---|---|
| **0. Foundations (this slice)** | Fronts off in Emutopia vs Kiwiland (`fronts: { battlefields: false }`, source + bundle + verification; air/navies on); 12 naval class combat data + per-vessel HP/payload/loadout tracking; echelon field in schema/deploy/UI/tests; Tiny Planet Test Range scenario. **No operational engine, no naval combat.** | In progress in the working tree: fronts-off landed; naval data, echelon and test range being added |
| **1. Pure operational rules + tests** | `unitCombat`, `unitEngagements`, `siteCapture`, `regionControl`, `frontCommand`: maneuver classes/ZoC/echelons, spatial hash, micro-step planner, contact-point math, engagement clustering, frontage/support/reserves/attrition/push-back, Withdraw/disengage/cooldown, relief composite, capture timers/contest/suppression, key-settlement region evaluation, policy validation/audit. Deterministic unit tests (battalion spam, brigades/divisions, 6 h/12 h, support swing, push-back, Withdraw, surrounded, capture/denial/reset, contested/flip, policy budgets) | Next |
| **2. Orders, war opening, engine wiring** | Attack/Capture/Withdraw/Support helpers and block reasons; Attack/Capture open war through the war ledger; micro-step movement replacing `advanceStandingOrders` for land maneuver; engagements/site captures persisted and normalized; events; skip phase order; engine-only + AI parity; no fronts | Next |
| **3. Site controller and region-control ledger** | Token controller/capture fields; effective controller in `modernTick`, summary, markers, site actions, construction; key-settlement data for Emutopia and Tiny Planet; contested/flip; recapture; reconciliation with events/peace; economy tests | Next |
| **4. AI operational integration** | AI unit ops (Move/Attack/Capture/Hold/Withdraw/Support + raise/deploy with echelon and class), war opening on hostile ops, report/prompt rewrite, removal of War Room/front-prompt assumptions, AI-vs-AI formation warfare; tests (no narrative fallback, no front orders/prompts) | Next |
| **5. Front command / rotation** | Sector data and UI (create/assign/priority/objective/reserve point/minHold), snapshots, policy engine at 12 h ticks, delegation toggle/authority, player lock, relief handover, line-break status and delegation suspension, audit log/panel; tests | Next |
| **6. Class-based naval combat and land interaction** | Detection, one-day rounds, launch/interception/hit resolution, HP/damage/repair/port, supply/replenishment, radar cueing, ASW/ambush, coastal fire support, amphibious lift/transport, blockade; tests with the 12-class roster; alignment with/replacement of the aggregate naval layer; gating with `navies` | Next |
| **7. Map/card UI, evidence, docs** | ZoC rings, stack counters, contact/engagement markers, Attack/Capture/Withdraw/Support controls, capture progress/contest, region contested/flip display, sector overlay/log/delegation controls, ship class/HP/payload cards, fleet supply; catalog strings, update notice, real-browser evidence, verification and docs | Last |

Dependencies: 1 → 2 → 3 (3 can start alongside 1); 2 → 4; 1/2 → 5; 1 → 6; each slice's UI and tests ship with it; 7 closes out evidence.

---

## 17. Future hooks

- **Artillery/MLRS auto-fire** with realistic ranges: fires zones separate from ground ZoC; MLRS higher burst, larger logistics footprint; `CLASS_POWER.artillery` reserved.
- **Land supply/logistics, cut-off penalties, readiness and equipment costs**; reinforcement and replacement; strength linked to men/equipment.
- **Formation production, merging and splitting** (battalions → brigades → divisions), raising UI, order-of-battle editor.
- **Air integration:** land-based aircraft vs ships and land formations, air superiority affecting detection and strikes, interception of shore strikes; existing air feature unchanged for now.
- **Naval depth:** EMCON/emissions, weather/sea state, decoys, shore-based anti-ship missiles and air defence, satellite/recon feeding detection, mine warfare, port repair capacity/economy, carrier air-wing composition and aircraft types.
- **Engineers, fortifications and terrain** at sites and on the line; weather modifiers on land.
- **Coalition/alliance region administration**, puppet control, peace terms for occupied/contested regions, war weariness.
