**Public beta build of Open Megalomania**, based on Open Historia 2.5.6 (30 December 2026).

This build puts **land fighting on the map** and **live supply, readiness and manpower** behind your formations — Stage 1 + Stage 2 of the operational-combat replacement. Fronts stay off in **Emutopia vs Kiwiland** and **Tiny Planet Test Range**; land formations now march, meet, fight, hold, withdraw and run out of supply under engine rules on every time skip, with the complete controls on the unit card, the map and a new **Supply & Manpower** drawer. Twelve rated warship classes, echelons and the Tiny Planet proving ground from the previous build remain.

![Tiny Planet Test Range — a border engagement on the map](https://github.com/Amyclas-Melinoe/open-megalomania/blob/v2.5.6-open-megalomania.14/analysis/operational-combat-ui/tiny-planet-engagement-map.png)

## Highlights

### Land combat on the map

- **Zones of control and contact.** Each land manoeuvre formation projects a ground zone: **40 km** for infantry and irregulars, **60 km** for armour and mechanized; artillery and garrisons hold none. A moving formation stops at the **first contact edge** it meets — at 6 hours, at 1 day or at 30 days, it never tunnels through an opposing zone. Formations already in each other's zones when war is declared are in contact at once.
- **Engagements.** Connected fights become one engagement per war: a front line of up to **nine battalion-equivalents** (a full division fits), **frontage reserves** beyond it at a quarter power share, and **automatic support** from unengaged friendly formations within **60 km** and outside enemy zones, capped at half the engaged power. Readiness multiplies every side's power: `0.5 + 0.5 × average readiness / 100`.
- **Battles take days.** Attrition is calibrated so equal battalions trade about **10 strength a day** (both reach 80 after two days; they destroy each other around ten); a 2:1 edge breaks the defender in a few days. The weaker side builds momentum and is **pushed back 20 km**, loses a little extra strength and **routes** for the rest of the skip; the winning line may advance up to **5 km** per engagement per skip. Momentum resets after a push-back and there is at least a **6-hour** gap between pushes. A side that loses the line is not chased automatically.
- **Orders on the unit card.** Own land formations now offer **Move**, **Hold position**, **Attack**, **Withdraw** and **Reinforce**; the card shows **Readiness**, **Upkeep/day**, **Supply state**, **Engaged / In contact**, **Withdrawn cooldown**, and explains why an order is not available.
  - **Attack** targets a clicked enemy land formation. At peace it opens the **Declare war?** dialog — “This will open war with `<owner>`.”, target named, **Open war and attack** / **Cancel** — and confirming creates exactly one war at order issue, queues one Attack order and re-centres the map on your formation. A refusal (own or friendly formation, garrison, non-manoeuvre unit, combat ineffective, cooling down, already engaged elsewhere) leaves the formation where it is and says why.
  - **Hold position** keeps the formation on station; while engaged it holds and defends in place (with a small 1.1 defence bonus) and cancels a withdrawal.
  - **Withdraw** breaks contact: the formation leaves the line at **1.5× losses**, moves directly away until it is clear of every opposing zone by **15 km**, and gets a **12-hour cooldown** in which it cannot attack or move into an opposing zone. A withdrawal that cannot get clear keeps its order and carries on next skip; a withdrawing formation projects no zone of control while it leaves, and stops rather than entering a third hostile zone.
  - **Move** is refused while engaged, withdrawing or routing; a formation in contact must end the fight or withdraw first.
- **Wars open deliberately.** Both scenarios start at peace. No contact, battle or loss happens at peace, and friendly or allied formations never fight each other. War starts only from a confirmed attack order. A **War begins: A attacks B** event and a **Contact near …** event carry the engine result onto the timeline; engine events use their own deterministic ids and are not model prose.
- **Engine-only skips work on Tiny Planet.** With no economy and no AI provider, the Timeline still advances: the land and supply phase runs natively with zero requests. On Emutopia the economy ledger and the operational phase run together in the same skip. Existing fleet, aircraft and patrol movement continues through the old standing-order path; land formations are owned by the new engine.
- **The map shows the fight.** Zones of control are drawn in the owner's colour (red while in contact), engagement zones as dashed red rings, contact points with **Engaged / Skirmish / Battle / Major battle** labels, and key settlements in the controller's colour under the **Supply overlay** switch. The layers sit over the map and under country names and unit counters, and are absent while the old fronts switch is on.

### Supply, readiness and manpower — wired end to end

- **New Supply & Manpower drawer** (crate button in the right-hand HUD stack): stock and cap, daily yield with its city/facility breakdown, daily upkeep, net, manpower pool, shortfall banner, every controlled key settlement and facility, every formation's strength, readiness, upkeep and supply state, and **Raise a formation**. The panel is read-only apart from raising; the HUD manages it alongside the Ledger, Construction and Industry drawers, and it fits a 390 px phone.
- **Upkeep.** `10 × echelon weight × class multiplier × strength%` supply points per day (infantry 1.0, irregular 0.65, armour and mechanized 1.6, artillery 1.2, garrison 0.5); an air wing costs **10 SP/day**; naval fleets cost 0 in this stage (their own pools arrive with naval combat).
- **Yield.** Each controlled key settlement pays `25 + population / 50,000` SP/day (rounded); each controlled facility pays **factory +20**, **power +10**, **onshore/offshore rig +15**, **metal/rare mine +5**. Offices and welfare pay no supply. A contested region pays no region-wide facility yield; only held key settlements pay.
- **Stock and shortfall.** A surplus fills the stock up to **3× daily yield**; a deficit draws the stock down. When the stock and the day's yield cannot cover upkeep, the unmet share is a shortfall and every formation's readiness drops **40 × shortfall** per day. That continues even as strength (and therefore upkeep) falls, so an oversized force keeps degrading. Starting stock is three days of yield unless a scenario overrides it.
- **Readiness.** Starts at 100 and is stored per formation. Out of contact, fully supplied formations recover **+10/day**; engaged, withdrawing or routed formations do not recover. At **60% or below** a formation is **combat ineffective**: it cannot attack (an active Attack order is cancelled and the formation holds), it fights at reduced power, and it can still hold, move or withdraw. At **0 readiness** it loses **1 strength/day**.
- **Manpower.** The pool is **1% of the controlled key-settlement population**; capturing a settlement will add its people and losing one will remove them (control changes themselves are Stage 3). Raising costs **1,000 manpower per battalion-equivalent** (battalion 1,000, brigade 3,000, division 9,000); reinforcing to full costs `(strength restored / 100) × establishment`. Spending sticks; the pool only gains the growth of its contribution minus the stored base. Raise from the Supply drawer at one of your own key settlements; reinforce from the unit card.
- **Starting numbers.** **Tiny Planet:** two cities each at **120 SP/day**, **240 yield vs 240 upkeep**, stock **720**, manpower **8,500 Redland / 7,500 Blueland**; raising four extra battalions (+40/day) drains the reserve and within a month leaves the army combat ineffective. **Emutopia vs Kiwiland:** Emutopia **752 yield / 88 upkeep / 2,256 stock / 171,000 manpower** (cities 542 + facilities 210); Kiwiland **304 / 55 / 912 / 29,400**; Kaguland **125 / 15 / 375 / 2,600**; Cassowary Rebels **87 / 8 / 261 / 3,650** — all 19 cities are key settlements.
- **Timeline and AI.** Coalesced engine events report war opening, contact, support arrival, merges, push-backs, defeats, withdrawals, engagement end, shortfall, combat-ineffective formations and zero-readiness attrition — one per state change, never one per micro-step. The skip prompt gets a compact **Land Combat and Supply — engine-owned** block with the player's own stock, yield, upkeep, manpower, formations and public engagements, and is told not to invent land outcomes, move land formations under orders, or rewrite supply figures.

![Supply shortfall and combat-ineffective formations on Tiny Planet](https://github.com/Amyclas-Melinoe/open-megalomania/blob/v2.5.6-open-megalomania.14/analysis/operational-combat-ui/supply-panel-shortfall-combat-ineffective.png)

### Update notice and theme

The vault door carries a new **major** notice, `2026-12-operations-and-supply`, in a field-survey-map theme (`fieldLines`): olive sheet, cream ink, amber pencil, animated contact/orders/supply scenes, phone layout and Reduce-motion support, no gradients or purple. It pages through three banners — *The Front Line Comes Alive*, *A War You Choose to Start*, and *Supply Wins Wars* — ending with **Take command**.

![The new operations and supply notice](https://github.com/Amyclas-Melinoe/open-megalomania/blob/v2.5.6-open-megalomania.14/analysis/stage12-ui/notice-desktop-1.png)

## What is not in this build

- **Site capture, region control, control rights and allied logistics access (Stage 3).** There is no Capture order or timer yet, no region flips, and no allied port/depot/supply grants. Supply already derives its controlled sources from the key-settlement registry and current region ownership, so capture can move yields; control itself does not change hands yet.
- **Unified theater command, rotations, sectors or any national-level model involvement (Stage 5).** Per the owner decision, there are no generals, individual commanders, staff or rotations in this build.
- **Shared fog of war and radar horizons (Stage 6).** All formations and key settlements are visible; the small radars are specified only.
- **Class-based naval combat and fleet formations (Stage 7).** Ship classes, HP and payloads remain tracked and shown on cards; fleets still move under standing orders, and automatic air/naval war actions remain paused while fronts are off.
- **Explicit Support order button.** Support within 60 km is automatic; the explicit order/UI is not built.
- **Forecast-before-story for AI-driven skips.** Engine-only skips are native and deterministic; on a skip answered by a model, the operational and supply phase resolves once at apply, after the story is written. The AI cannot change the engine's outcome, but the story is not written after seeing it.
- **Language packs.** The 22 translation packs were not regenerated for the new strings; they fall back to the player's provider as before. The English catalog is complete and sorted.

## Verification and evidence

- **Test suite:** `npm test` → **9,453 tests, 9,449 pass, 0 fail, 2 skipped, 2 todo**. New coverage includes `unitCombat.test.js` **50/50** (including a 500-unit × 30-day all-in-contact skip at ~433 ms, under the 1 s gate), `supply.test.js` **34/34**, `unitEngagements.test.js` **5/5**, `operationalTurn.test.js` **7/7**, `unitMapOrders.test.js` **19/19**, `unitsController.test.js` + `unitsOrdersUi.test.js` **27/27**, `supplyUi.test.js` **13/13**, `operationalMapFeatures.test.js` **10/10**, `operationalPrompt.test.js` **3/3** and `mapLayerOrder.test.js` **8/8**.
- **Real-browser evidence** (isolated server, temporary data; live playtest data untouched): `analysis/operational-combat-ui-shot.mjs` → **23/23 assertions, 16 screenshots, 0 console errors, 0 AI requests**, in [`analysis/operational-combat-ui/`](analysis/operational-combat-ui/). It covers the peace map with 12 zones and 4 settlements, Attack → war confirmation, the 6-hour engine-only skip to contact, timeline events, the engaged card, Withdraw → cooldown, four raised battalions → one month → stock 0 / shortfall / combat-ineffective panel and card, Emutopia's starting supply, and the 390 px phone card.
- **Notice evidence** (isolated server): desktop and 375 px phone screenshots of all three banners, paging, Reduce motion and zero gradients in [`analysis/stage12-ui/`](analysis/stage12-ui/).
- **Scenario verification:** Emutopia vs Kiwiland **51/51** (48 offline + 3 headless UI, on isolated port 3030 and `analysis/emutopia-verify-data`); Tiny Planet **33/33** on isolated port 3031. Both bundles now carry the key-settlement registry and supply rules.
- **Catalog and static guards:** `i18nCatalog.test.js` passes with every new interface string and notice line; `noGradients.test.js`, `updateNotices.test.js` and the JSX/static guards pass.

![Phone unit card with readiness, upkeep, supply and orders](https://github.com/Amyclas-Melinoe/open-megalomania/blob/v2.5.6-open-megalomania.14/analysis/operational-combat-ui/unit-card-phone-390.png)

## Run it

This is a source build: no packaged Open Megalomania desktop installer or hosted website is published yet. The upstream Open Historia installers and website do not include these fork changes. `main` is this build.

```bash
git clone --branch v2.5.6-open-megalomania.14 https://github.com/Amyclas-Melinoe/open-megalomania.git
cd open-megalomania
npm ci --no-audit --no-fund
node scripts/fetch-map-assets.mjs
npm run build
node server/server.js
```

Open `http://localhost:3000`, go to **Scenarios**. **Tiny Planet Test Range** is the fast tuning bed: select the 1st Redland Rifles, press **Attack**, click the 1st Blueland Infantry, confirm the war, close the card and press the Timeline's **6 hours**; the border erupts into an engagement and the events land on the timeline. Open **Supply & Manpower** to see 720 stock against 240 yield and 240 upkeep; raise four battalions, skip **1 month**, and watch the reserve drain and the army turn combat ineffective. **Emutopia vs Kiwiland** starts at 752 yield against 88 upkeep and 2,256 stock. Existing saves are not retrofitted — start a new game or use the maintainer's fresh playtest games. **Reload any open tab** after updating.

## Known limits

- **Supply stock cushions a small deficit.** One extra battalion on Tiny Planet adds 10 SP/day; the 720 stock covers that for many weeks before readiness falls. A brigade or several battalions, or a longer skip, shows the shortfall sooner. The daily net in the Supply drawer is negative from the first day.
- **Withdraw cooldown** blocks Attack and moving into an opposing zone for 12 hours; a formation still outside contact can use Move during it to get farther away.
- **A just-withdrawn formation projects no zone of control during its cooldown**, so a faster formation can withdraw to the 15 km safety margin without its own wider ring immediately re-engaging it. When the cooldown ends normal zones apply again.
- **Tiny Planet is crowded on purpose.** At war opening many formations are already inside each other's zones, so the first contact can be a large multi-formation engagement (13 formations in the evidence run) with overlapping rings and labels. This is the proving-ground geometry, not a typical campaign front.
- **The AI still narrates the operational report rather than issuing AI Attack/Withdraw orders.** AI formations defend themselves when contacted; player formations are ordered from the card. The operational prompt tells the model not to edit engine outcomes or supply numbers.
- **Emutopia's economy ledger and supply are separate pools in this build.** Supply uses the key-settlement/facility yield formula (752 for Emutopia) rather than drawing from the treasury; ledger attribution of captured control rights comes with Stage 3.
- **Old front-off saves without a key-settlement registry** run land movement/contact, but supply stays inactive and no formation starves until a new game is started from the rebuilt scenario.
