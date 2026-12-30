# Open Megalomania

> **Modified work — AGPL-3.0-or-later.** Open Megalomania is a modified fork of [Open Historia](https://github.com/Open-Historia/open-historia), maintained at [Amyclas-Melinoe/open-megalomania](https://github.com/Amyclas-Melinoe/open-megalomania). Changes to this fork began on **2026-12-29** and are ongoing. All upstream copyright, attribution, and licence notices are retained, including the unchanged root [LICENSE](LICENSE). The entire modified work remains licensed under the **GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later)**. See [NOTICE](NOTICE) for the fork record and file-header policy.
>
> **Network source link (AGPL-3.0 §13).** Any public interactive web build of this fork must display a prominent link to its corresponding source repository: <https://github.com/Amyclas-Melinoe/open-megalomania>.

## Fork build

**Latest release:** [`v2.5.6-open-megalomania.17`](https://github.com/Amyclas-Melinoe/open-megalomania/releases/tag/v2.5.6-open-megalomania.17) — the public beta build of the fork, based on Open Historia **2.5.6** (31 December 2026). It adds the **Windows desktop app**: download [`Open-Megalomania-Setup.exe`](https://github.com/Amyclas-Melinoe/open-megalomania/releases/download/v2.5.6-open-megalomania.17/Open-Megalomania-Setup.exe) and play in its own window with its own save library. It carries the same game as `.16` — self-acting computer nations, AI Command in the Actions panel and engine-first time skips (Stage 4), on top of captures and control (Stage 3) and the land operations and supply of Stage 1+2; see [analysis/windows-desktop.md](analysis/windows-desktop.md) and [analysis/stage4-update.md](analysis/stage4-update.md).

Open Megalomania is a modern-economy grand-campaign fork: a real-geography **Emutopia vs Kiwiland** scenario on Australia, New Zealand, New Caledonia and the breakaway **North-East Australia**, an engine-run industrial ledger that skips time without an AI provider, and direct map control of your forces. This build adds **Stage 4** of the map-combat replacement: the computer-run nations now **give their own land orders** — move, attack, capture, hold, withdraw, raise and reinforce at war, and declare war when a coalition-aware policy finds a real case — and **wars call their defensive allies** however they began. The **AI Command** section in the **Actions** panel turns a question into advice and a direction into a plan you check and confirm: **Execute plan** applies real troop orders, raises, construction/industry orders and war declarations, while **your manual orders always win**, the AI can replace or cancel nothing unless you explicitly allow it, and any AI-issued order is marked **AI order**. Each skip now **resolves the period before the story is written**, so computer orders, movement, fighting, captures, supply and raises happen first and the story is written from them; model orders apply to the next skip, and new land formations are raised through the normal system, never spawned by the story. Captures (Stage 3), control rights and allied access, land combat, supply, readiness and manpower from Stages 1–3 remain. The old **fronts** system stays off in Emutopia vs Kiwiland and Tiny Planet Test Range; **twelve rated warship classes**, **battalion / brigade / division echelons** and **key settlements** are in place. Shared fog of war, class-based naval combat and unified theater command are still to come. Bring your own AI provider for narrative events, diplomacy and AI Command advice/plans, or run the economy and the war engine-only. The `.17` release adds a **Windows desktop app** (the same game in its own window, with its own installer and save library); see [analysis/windows-desktop.md](analysis/windows-desktop.md).

![Emutopia vs Kiwiland — North-East Australia and the Cassowary Rebels](scenarios/emutopia-kiwiland/ui/map-australia.png)

### What's in this build

- **Emutopia vs Kiwiland scenario** — real Australia / New Zealand / New Caledonia geometry plus the yellow **Cassowary Rebels** in North-East Australia (Cape York, Cairns and Townsville): 16 regions, 67 economy sites, 19 cities (all 19 key settlements), 83 markers and 11 starting formations. Emutopia, Kiwiland, Kaguland and the Cassowary Rebels are playable; every Australian city starts with buildings, and each capital musters an infantry battalion ([scenario guide](scenarios/emutopia-kiwiland/README.md)). **Land fronts are off** (`fronts.battlefields = false`; air/navies stay on): no battlefield opens, no front call-ups, no War Room fronts, no automatic region flips, and no narrative replacement. The scenario starts at peace; **war begins only when you order an Attack on another country's formation or a Capture of its settlement/site and confirm the Declare war? dialog** (Attack: "Open war and attack"; Capture: "Open war and capture"), when a computer nation declares it under the war policy, or when you confirm a war in an AI Command plan. Land fighting resolves on the map: zones of control, contact, engagements with a front line and reserves, attrition, push-back and routing, **Attack / Hold / Withdraw / Capture / Move**, and a 12-hour withdrawal cooldown. **Capture and control** are live: 19 key settlements, 67 economy sites and 8 ports can be taken; a captured key changes its controller, all keys held by one side make a region controlled, split keys make it contested, and sovereignty is unchanged. **Supply, upkeep, readiness and manpower** are active from the key settlements and facilities the controller holds. **Computer nations act on their own** (Kiwiland, Kaguland and the Cassowary Rebels give their own land orders, raise at war and may declare war when relations on record make a real case), and **AI Command** in the Actions panel applies the plans you confirm; see the Stage 4 bullet below. This scenario starts with no relation records and no alliances, so no computer nation declares war at the start and no ally is called until relations or alliances exist (the model records them as the campaign plays; Tiny Planet, with no relations at all, stays a sandbox). Shared fog, naval combat and unified theater command are not built yet. Automatic air/naval strikes, fleet battles/blockades and War Room aircraft/fleet tools are paused with the front turn; air and naval formations can still be deployed and moved. Existing active saves inherit the switch; reload open tabs.
- **Engine-run modern economy** — constrained ledger: offices → GDP, welfare → population growth, power plants, factories, metal/rare mines, onshore/offshore oil & gas rigs feeding an **Oil / Gas** stockpile, 90 equipment items, tax rate, payroll and treasury. Time skips run the ledger natively; no AI key is required.
- **Ledger, Industry and Construction** — read the monthly ledger; start and retool production lines; build, expand, retool and demolish sites from the drawers or straight from a site's map card; queue orders and withdraw them before the tick.
- **Map play** — select your own military tokens by counter, flag or name label, order **Move** to a clicked destination, **Hold position**, **Attack** a clicked enemy land formation, **Capture** a clicked hostile settlement or site (a confirmation asks before opening war with a country you are at peace with; Attack offers "Open war and attack", Capture "Open war and capture"), **Withdraw** from contact, and **Reinforce** an under-strength land formation from your manpower pool. The engine marches formations at era pace on every time skip, including 6-hour sub-day skips. A formation's card shows **Readiness**, **Upkeep/day**, **Supply state**, capture progress while a job runs, and a **Combat ineffective** badge at 60% readiness or below; a pending order given by the AI (a confirmed plan, a skip's next-period order or the national staff) is marked **AI order**, and a manual order replaces it. In fronts-on games (such as Modern Day), battlefields apply the chosen difficulty's handicap to enemies fighting you; difficulty also guides AI behaviour when a model answers.
- **Land operations on the map** — each land manoeuvre formation holds a **zone of control** (40 km for infantry and irregular, 60 km for armour and mechanized; artillery and garrisons hold none); enemy formations at war that meet start a fight as one **engagement** with a front line of up to nine battalions' worth, a reserve and nearby supporting friends. Battles wear both sides down over days; the weaker side is pushed back and can be routed, and an engaged formation cannot march away until the fight ends or it withdraws. **Withdraw** pulls a formation out beyond the enemy's rings at heavier (1.5×) losses and leaves a 12-hour cooldown in which it cannot attack or move into an opposing zone of control. A routed formation sits out the rest of that skip. An explicit Support order is not yet in; friendly formations within 60 km support automatically.
- **Captures on a clock** — an own land manoeuvre formation offers **Capture** beside Move and Attack. Choose it and click a **hostile settlement or site** (a key settlement, an economy site or a port); at peace the **Declare war?** dialog names the site ("Capture `<site>`.") and offers **Open war and capture** / **Cancel**. The formation marches to the site and stops once the site is inside its own zone of control; the capture clock starts then. An undefended site falls after **48 h (2 days)** of unopposed progress; a garrisoned site (a hostile garrison within 10 km) is a **three-day (72 h) assault** that neutralises the garrison when the site falls. An opposing land formation's zone over the site pauses the job (`Captured — paused: enemy zone`), an opposing garrison stops an automatic job (`garrison`), and an active battle over the site pauses it (`battle`); the clock shows three days while paused and progress is kept, resuming on the 48-hour requirement once the obstruction clears without a garrison. Losing all friendly coverage, ordering the formation away, routing it or letting it fall to 60% readiness or below cancels the job and its progress. Progress shows on the card ("Capturing — 1.5 / 2 days", row **Capture**, Status **Capturing**), on the map (capture ring and label) and on the timeline. An undefended hostile site covered by a stationary formation at war can also be captured automatically, with no order. One capture job per formation.
- **Control, not conquest** — a captured **key settlement** changes its controller (`controller`, `controllerSince`, `capturedBy`); its original owner keeps the land as **sovereign** (`ownerCode` is never overwritten). Hold **every** key in a region (same side, friendly or allied holders) and the region is **controlled** by the administering polity (the captor of the administrative key, else the last completer); split the keys (or leave one unheld) and the region is **contested**. New South Wales (Canberra + Sydney), North-East Australia (Cairns + Townsville) and Waikato–Bay of Plenty (Hamilton + Tauranga) are the multi-key regions; all others fall with their one key. **Control rights follow the controller:** captured sites operate for their captor (production, construction/expand/retool/demolish, site actions), captured keys pay supply and manpower to their holder, the Ledger credits controlled population, sites, output and taxes to the controller, and in a contested region each side keeps what it still holds (the keys and the facilities nearest them still pay their holder). **Sovereignty never changes**, formal annexation is out of scope, and there is no transfer of control to an ally. **Recapture** reverses the controllers and the rights. Site and region cards show **Sovereign** vs **Controller**, controlled/contested state, holders and control rights; the map marks the controller's colour with a sovereign pip and an amber contested halo (no region-polygon tint/hatch yet).
- **Allied access and supply** — the **Allied access** panel inside **Supply & Manpower** lets a host grant a **friendly** power (a side of an active war, or an active alliance or military-access agreement) **Ports**, **Airfields**, **Depots** and/or **Supply**, with a **supply allowance** of 0–500 SP/day (0 shares places without sharing supply; the form grants all ports and depots). Grants are explicit, only the named ally benefits, the host keeps control and ownership, and the grantor can **revoke** at any time. Granted ports and airfields carry an "Allied access" ring/label on the map; **Granted to allies** / **Received from allies** lists show what is shared. When time skips, an ally still in shortfall draws from its host's stock up to the allowance (the host must not itself be short and must have stock); the host's stock falls by what is drawn and both see it in the **Allied supply draw** section. A grant never transfers control, territory or the host's cities' manpower. Fresh Emutopia and Tiny Planet games start with no allies, so the panel shows its no-allies note until a war side or agreement makes a power friendly. Actual repair/reload/basing use of granted ports, airfields and depots has no mechanics yet, target-specific grants are not offered in the form (the rules accept target lists), and grant/revoke write no timeline event.
- **AI nations and AI Command (Stage 4)** — every computer-run nation (Kiwiland, Kaguland and the Cassowary Rebels in Emutopia; Blueland on Tiny Planet) now **gives its own land orders** on every skip: a formation with no pending order gets a staff order — at war it **captures** the nearest undefended or weak-enough hostile key/site, **attacks** a weaker enemy in reach, **marches** on the nearest enemy key or threat, or **defends** a threatened own key; a formation that is combat-ineffective or badly supplied **withdraws or holds**; at peace it stays on station. At war a nation **raises** at most one battalion (infantry or armour) per skip at its safest controlled key through the ordinary raising system, paying its own manpower, and **reinforces** depleted formations when its pool allows. A nation **declares war** only when the coalition-aware policy says it makes sense — a relation record exists, round 2 or later, no war already being fought, a non-friendly/non-allied target, relations at −20 or lower, attacker land power (discounted for weariness and existing wars) at least 1.25× the target plus its likely defensive allies, the coalition at most half the attacker's weight, and an expected-gain-minus-risk score of at least 8 (the player as target carries a −15 penalty); Tiny Planet has no relations and stays a sandbox, and both stock scenarios start with no relation records and no alliances, so no computer nation declares war on turn 1. **Every war now calls defensive allies however it began** — your Attack/Capture order at peace, a computer nation's declaration or an AI Command plan — through the same opening queue: AI allies join or break by the existing rule and, when an ally calls on you, you get the familiar **Honour / Break** card; a call is not repeated on a retry. **AI Command** in the **Actions** panel (under **Standing goal**) is your staff desk: save a **Standing directive** (≤600 characters; it steers the AI but is not itself an order), **Ask or direct** — a question such as "What should we build?" returns advice, a direction such as "Build up the economy" or "Take Wellington" returns a **plan** preview grouped into **Troop orders**, **Raising & reinforcements**, **Construction & industry**, **War declarations** and **Plan notes**, with a **Will open war with: `<targets>`** warning before any war. Choose what the plan may do — **Troops**, **Raising**, **Construction & industry** (off by default; real treasury, materials and factory time are spent at the next tick), **War declarations** and **Replace my manual orders** (off; only with Troops on) — then **Execute plan** or **Dismiss**. Nothing is written until Execute; a confirmed plan writes real engine records — pending unit orders (origin `ai-command`), formations raised/reinforced through `raiseFormation`/`reinforceFormation` paid in manpower, construction/industry ledger orders queued with an **AI order** tag (costs charged at the next tick), and wars opened through the war ledger so defensive allies are called at once. **Your manual orders always win:** the AI never touches a formation with one of your pending orders, a manual order replaces any AI order on it, and a plan can never cancel or reallocate existing construction/industry orders. Separate **standing delegation** switches (let the AI order your un-ordered formations, replace your manual orders, raise/reinforce for you, declare war for you; all off by default) steer what the AI may do for you on skips; an AI order on your formation shows **AI order** on its card. **The engine resolves before the story:** each skip first plans the computer nations' staff actions and resolves the whole period — movement, contact, fighting, captures, supply, control and raises — and the story is written from that report and those events; the model's land `unitOps` and **next-period** `operationalOrders` are validated against your delegation switches and queued for the following skip, never applied to the period just told. New land formations for any nation come through the normal raising system at a key settlement and are paid in manpower; the story cannot spawn a land formation, change its strength or remove it (the GM console and scenario setup keep their spawn path), and naval/air story ops behave as before. An **engine-only** skip runs the same staff plan and resolver from the same start world, so the map keeps moving and reaches the same operational result with no provider connected.
- **Supply, readiness and manpower** — the **Supply & Manpower** button opens a drawer with stock and cap, daily supply from key settlements and the facilities the controller holds, daily upkeep, net, the manpower pool, sources, and every formation's readiness, upkeep and supply state; held keys and facilities in a contested region are marked **Contested** and still pay their holder. Raise a battalion, brigade or division (infantry, irregular, armour, mechanized, artillery or garrison) at one of your own key settlements for 1,000 / 3,000 / 9,000 manpower, and reinforce an under-strength land formation from the same pool. Readiness starts at 100, recovers 10 a day out of contact and drops 40 a day under shortfall; at 60% or below a formation is **combat ineffective** (it cannot attack or capture and fights weaker, but can hold, move or withdraw), and at zero readiness it loses strength daily. Zones of control, battle zones and contact points are always drawn on the map; the **Supply overlay** switch adds key settlements, ordinary sites in capture mode and access badges. Supply is active in Emutopia vs Kiwiland and Tiny Planet Test Range; old saves without key settlements or supply rules are left untouched.
- **Naval classes and echelons** — deploy any of **twelve ship classes** (aircraft carrier, arsenal cruiser, Ticonderoga-style cruiser, air-defence/ASW destroyer, ASW frigate, attack/cruise-missile/ballistic-missile submarines, fleet replenishment ship, UAV carrier, helicopter carrier, LST) with air-defence, missile-defence, anti-ship and anti-submarine ratings, hit points, and tracked air squadrons, ballistic missiles, cruise missiles and interceptor payloads. Land formations deploy as **battalions, brigades or divisions**, with infantry/irregular/mechanized/armour roles shown on the unit card. Class stats and payloads are data and tracking in this build; class-based sea combat is specified in revision 5, not yet implemented.
- **Tiny Planet Test Range** — a pure 600 × 300 km freeform test/tuning scenario: one elongated island split into four land regions, Redland vs Blueland, four key settlements, 16 land formations covering every echelon/role and all twelve ship classes per side (24 ships) in open water. No starting war, fronts off, economy off; land operations, supply, captures and control are live here with explicit tuning numbers: each side yields 240 supply a day against 240 upkeep, starts with 720 stock, and musters 8,500 (Redland) / 7,500 (Blueland) manpower; each region has one key and the two harbours are ordinary capturable ports ([range guide](scenarios/tiny-planet-test-range/README.md)).
- **War economy** — construction and combat in fronts-on games (and AI-written events) can capture or destroy sites; occupation idles them, and ownership follows the land. In the operational layer, a deliberate capture takes the site for its captor without destroying it, and the captured site operates for whoever controls it.
- **Modern AI connections** — keys stay in the local server's encrypted vault (Windows DPAPI), never browser storage; OpenAI/Anthropic-compatible endpoints accept base URLs or full endpoints and have a **Test connection** button; OpenAI Compatible leads the provider catalog; diplomatic chats open only with other countries.
- **Country panel** — in ledger-mode games the legacy AI-assessed Economy tab is replaced by a Ledger shortcut; narrative games keep the old tab.
- **In-game update notices** — each player-facing change ships with its notice behind the vault door, with the full history on the main menu.

### Run it

Node 22 LTS or newer.

**Windows desktop app (no Node needed):** download [`Open-Megalomania-Setup.exe`](https://github.com/Amyclas-Melinoe/open-megalomania/releases/download/v2.5.6-open-megalomania.17/Open-Megalomania-Setup.exe) from the [`.17` release](https://github.com/Amyclas-Melinoe/open-megalomania/releases/tag/v2.5.6-open-megalomania.17). It is unsigned, so Windows may show "Windows protected your PC" — choose **More info**, then **Run anyway**. To build the installer yourself, run `npm ci` and then `npm run dist:win:fork` (see [analysis/windows-desktop.md](analysis/windows-desktop.md)).

From source:

```bash
git clone --branch v2.5.6-open-megalomania.17 https://github.com/Amyclas-Melinoe/open-megalomania.git
cd open-megalomania
npm ci --no-audit --no-fund
node scripts/fetch-map-assets.mjs
npm run build
node server/server.js
```

Open <http://localhost:3000>, go to **Scenarios**. **Emutopia vs Kiwiland → New Game** runs with fronts off; **Tiny Planet Test Range** is the pure tuning bed. The engine-only economy and the computer nations' land operations work without an AI provider once a war exists (their declarations need relation data, which a model-driven campaign builds); configure one in Settings for AI-written events, leaders, diplomacy and AI Command advice/plans. **AI Command:** open **Actions**, find **AI Command** under **Standing goal**, save a standing directive, ask a question for advice or give a direction for a plan, review its lines and permission toggles (Construction & industry is off by default), then press **Execute plan** and watch the queued orders, the Ledger and the map. **Watch a computer nation act:** on Tiny Planet (or Emutopia) start a war with **Attack** or **Capture** — or confirm a war in an AI Command plan — then skip time with no provider connected: the computer nation's formations with no pending order move under the staff's orders, and the timeline shows their captures and war events. For a first capture on Tiny Planet, select a Redland land formation in `RED-E`, choose **Capture**, click **Bluehaven** (or **Bluestone**), confirm **Open war and capture**, clear or push back the Blueland formations covering the site, then skip time: the capture ring fills over two undefended days (three against a garrison within 10 km, or while paused). Captured keys change colour and controller, and the Supply & Manpower drawer shows the new yield and manpower.

**Windows desktop app:** the `.17` installer runs the game in its own window and keeps its games and settings in a separate library under `%APPDATA%\Open Megalomania`; it creates its own **Open Megalomania** shortcuts and uninstall entry, leaves any Open Historia install alone, and neither updates itself nor sends install or visit counts. On first launch it downloads the pinned world-map data (about 145 MB) from the upstream Open Historia `map-data` release. It carries the same game as `.16`, including AI Command. No hosted fork website is published yet; the upstream Play links below install upstream Open Historia and do not include these fork changes.

**Live playtest server (maintainer, port 3022):** the `.17` build is already being served there (`dist/assets/index-D8QUqKvf.js`). `.17` changes no server code or game rules, so the running server picked up the rebuilt page without a restart and made no writes to the playtest library: its 15 games remain, including the fresh `.16` games **Emutopia vs Kiwiland - AI Command** (`emutopia-kiwiland-ai-command`, scenario **Emutopia vs Kiwiland**) and **Tiny Planet - AI Command** (`tiny-planet-ai-command`, scenario **Tiny Planet Test Range**), the earlier `.14`/`.15` games and the existing active save. Old saves are not retrofitted; start the `.16` games or a new game to see self-acting computer nations, AI Command and engine-first skips.

### Verification and docs

- Emutopia scenario verification: **69 checks (44 base + 4 Stage 2 supply + 11 Stage 3 + 7 Stage 4 + 3 headless UI)** in [`scenarios/emutopia-kiwiland/verification.json`](scenarios/emutopia-kiwiland/verification.json), all passing (`ui.ok` true, 0 console errors); screenshots refreshed in [`scenarios/emutopia-kiwiland/ui/`](scenarios/emutopia-kiwiland/ui/). Bundle 519,496 bytes, fingerprint `mf1-1x1kghu1p8jiqa` unchanged.
- Tiny Planet verification: **46 checks (33 prior + 7 Stage 3 + 6 Stage 4)** in [`scenarios/tiny-planet-test-range/verification.json`](scenarios/tiny-planet-test-range/verification.json), all passing (no UI probe in Tiny's script); bundle 65,409 bytes, fingerprint `mf1-1ioz50t1m71mfk` unchanged. Earlier real-browser evidence (27/27 assertions, 14 screenshots) is in [`analysis/naval-echelon-ui/`](analysis/naval-echelon-ui/).
- Test suite: `npm test` → **9,783 tests, 9,780 pass, 0 fail, 1 skipped, 2 todo**; the independent Stage 4 acceptance matrix (`src/runtime/stage4Acceptance.test.js`) passes **20/20** (including the 500-unit × 30-day benchmark, 671.65 ms at `.16`; gate 1 s); the Stage 3 acceptance matrix (`src/runtime/stage3Acceptance.test.js`) stays green.
- Stage 1+2 (land operations and supply) write-up, notice strings and hand-off: [`analysis/stage12-update.md`](analysis/stage12-update.md); the notice strings for the catalog are in [`analysis/stage12-notice-strings.json`](analysis/stage12-notice-strings.json). Real-browser evidence: **23/23 assertions, 16 screenshots** in [`analysis/operational-combat-ui/`](analysis/operational-combat-ui/) and the update notice in [`analysis/stage12-ui/`](analysis/stage12-ui/).
- Stage 3 (captures, control and allied access) write-up, notice strings and hand-off: [`analysis/stage3-update.md`](analysis/stage3-update.md); the notice strings are in [`analysis/stage3-notice-strings.json`](analysis/stage3-notice-strings.json). Real-browser evidence: the update notice in [`analysis/stage3-ui/`](analysis/stage3-ui/) (12 screenshots, report `report.json`, full app at `?updateNotice=2026-12-captures-and-control` on the final build) and the capture/control/allied-access evidence in [`analysis/stage3-capture-ui/`](analysis/stage3-capture-ui/) — **33/33 assertions, 20 screenshots, 0 console errors, 0 AI requests**: Tiny Planet's real UI capture flow (capture order → war confirm → 6 h → 30 h → completion → Supply 360 yield / 13,200 manpower), the Emutopia contested/controlled New South Wales views (worlds seeded with the pure `applyCaptureControl` and viewed in the real UI: contested map/region card/Canberra and Wellington site cards, controlled map/region card/Supply after control, allied-access granted, port badge, revoked; the allied grant/revoke is real UI on an Emutopia–Kaguland alliance fixture), and 390 px phone screenshots of the unit card and Supply drawer. Linked allied supply draw is covered by the acceptance tests (not a browser row), and there are no phone region/site-card screenshots.
- Stage 4 (computer nations, AI Command and engine-first skips) write-up, notice strings and hand-off: [`analysis/stage4-update.md`](analysis/stage4-update.md); the notice strings are in [`analysis/stage4-strings-docs.json`](analysis/stage4-strings-docs.json). Real-browser evidence: the update notice in [`analysis/stage4-ui/`](analysis/stage4-ui/) (12 screenshots, report `report.json`, full app at `?updateNotice=2026-12-ai-command` on the final build `dist/assets/index-Bw0l2K42.js`) and QA's command-surface evidence in [`analysis/stage4-command-ui/`](analysis/stage4-command-ui/) — **PASS, 82/82 assertions, 11 screenshots, 0 console errors, 0 external AI requests** on the final build (isolated server, temporary data; report `report.json` plus `emu-01..07` and `tiny-01..04`).
- Windows desktop app (`.17`) write-up and hand-off: [`analysis/windows-desktop.md`](analysis/windows-desktop.md); release notes: [`analysis/release-v2.5.6-open-megalomania.17.md`](analysis/release-v2.5.6-open-megalomania.17.md). Installer `Open-Megalomania-Setup.exe` (196,240,188 bytes, SHA-256 `46c8f96c16498a73cdcc3534cbe256c6622eae593625dc4a475a5c53a637eba2`, unsigned) is attached to the `.17` release with `SHA256SUMS.txt`; it is its own app (`io.github.amyclas-melinoe.open-megalomania`, own library `%APPDATA%\Open Megalomania`, no `app-update.yml`/`latest.yml`, updaters off, no install or visit counting). Real-browser notice evidence: **11/11 assertions, 2 screenshots (desktop 1440x1000, phone 390), 0 console errors** in [`analysis/windows-desktop-ui/`](analysis/windows-desktop-ui/) on the final build `dist/assets/index-D8QUqKvf.js`; installer smoke test passed (silent install, shortcuts and uninstall entry, launch with `/api/app-kind` `{"app":"uncounted"}`, `%APPDATA%\Open Megalomania`, silent uninstall removing the program and shortcuts), clean first launch downloaded all six map files and opened the game, packaging tests 49/49, full suite 9,783 / 9,780 pass / 0 fail / 1 skipped / 2 todo.
- Fork planning and evidence: [`analysis/README.md`](analysis/README.md) — map-bound tokens, modern economy, construction lines, war economy, site actions, ledger country panel, map picker / unit orders, North-East Australia and the Cassowary Rebels, fronts off / fleet classes / echelons / Tiny Planet, operations and supply (Stage 1+2), captures and control (Stage 3), computer nations and AI Command (Stage 4), Windows desktop packaging (`.17`), and specification revision 5. The operational combat design is [`analysis/contact-and-site-capture-spec.md`](analysis/contact-and-site-capture-spec.md).
- Release notes for the latest release: [`analysis/release-v2.5.6-open-megalomania.17.md`](analysis/release-v2.5.6-open-megalomania.17.md) (`.16` notes: [`analysis/release-v2.5.6-open-megalomania.16.md`](analysis/release-v2.5.6-open-megalomania.16.md)).
- Licence: AGPL-3.0-or-later for the code; scenarios CC BY 4.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

<!-- Fork modification notice added 2026-12-29. Everything below is the upstream Open Historia README, retained with its original copyright and licence notices. -->

---

## License & Copyright

Copyright (C) 2026 Open Historia

This project is licensed under the terms of the GNU Affero General Public License v3.0 or later (AGPL-3.0-or-later). See the [LICENSE](LICENSE) file for details.

Contributions are accepted under the [Contributor Copyright Assignment Agreement](CLA.md), which assigns the copyright in contributions to the Open Historia Organisation. CLA Assistant asks you to sign it on your first pull request; see [CONTRIBUTING.md](CONTRIBUTING.md).

## Scenarios Are Released Under CC BY 4.0

The licence above covers the game's code. **Scenarios are different: every scenario made in Open Historia that is posted or shared in any way is released under the [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/) licence (CC BY 4.0).** The same goes for changes suggested to a scenario on the [Scenario Hub](https://github.com/Open-Historia/Open-historia-scenarios).

The game says so on the screens a scenario leaves it from, and writes it into every exported file (`LICENSE.txt` in a `.zip`, a `license` record in the scenario's JSON). It does not cover material that was never the poster's to license, or a detailed map or a music track a scenario only names, each of which keeps the licence on its own post.

## Music

The game's music is by Scott Buckley ([www.scottbuckley.com.au](https://www.scottbuckley.com.au/)): "Passage Of Time", "Clear Skies", "Frankincense and Myrrh", "Discovery", "Honour Among Thieves", "A Kind Of Hope", "Legionnaire (2022 Remaster)" and "Vanguard", all released under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The files are in [public/audio](public/audio), re-encoded at a lower bitrate to make the game smaller and otherwise unchanged (all but "A Kind Of Hope", which is the composer's own file), with their credits beside them; that licence, not the game's, covers them.

## Privacy

What the game keeps on your device, what it sends and to whom, and what the project holds: see the [privacy policy](https://openhistoria.com/privacy/) (source: [public/privacy/index.html](public/privacy/index.html)).

<!-- Open Historia — portions (install, Android app, hub & preset docs) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). -->
<h1 align="center">Open Historia</h1>

<div align="center">
  <strong>An open-source, better alternative to <a href="https://www.paxhistoria.co/games">Pax Historia</a>.</strong>
</div>

> **Open Historia is an independent, open-source project** and is not affiliated with, endorsed, sponsored, approved, or authorized by Pax Historia. Pax Historia has no involvement in the development, operation, or distribution of Open Historia. Pax Historia™ and all associated trademarks, trade names, and logos are the exclusive property of Pax Historia.

<br />

<div align="center">
  <!-- Discord -->
  <a href="https://discord.gg/QaqAK7fQAg">
    <img src="https://img.shields.io/badge/discord-join-5865F2.svg?style=flat-square&logo=discord&logoColor=white"
      alt="Discord" />
  </a>
  <!-- Reddit -->
  <a href="https://www.reddit.com/r/OpenHistoria">
    <img src="https://img.shields.io/badge/reddit-r%2FOpenHistoria-FF4500.svg?style=flat-square&logo=reddit&logoColor=white"
      alt="Reddit" />
  </a>
  <!-- License -->
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg?style=flat-square"
      alt="License: AGPL-3.0" />
  </a>
  <!-- Status -->
  <a href="#">
    <img src="https://img.shields.io/badge/status-early%20development-orange.svg?style=flat-square"
      alt="Early Development" />
  </a>
</div>

<div align="center">
  <sub>Built with ❤︎ by <a href="https://github.com/Open-Historia/open-historia/graphs/contributors">contributors</a>.
</div>

<br />
<br />

![](https://github.com/Open-Historia/open-historia/blob/main/public/screenshot.png?raw=true)

---

## ✨ Features

- __interactive world map:__ watch territory, borders, and nations shift as history unfolds
- __ai-generated events:__ dynamic events shaped by your decisions and the state of the world
- __diplomacy:__ negotiate with AI-controlled nations through natural language chat — click any country to talk to it or get an AI intelligence briefing
- __ai advisor:__ consult your advisor for strategic guidance, economic analysis, and situation summaries
- __map editor:__ a full vector map editor (draw, split, merge, paint owners, cities) built into the scenario editor — build a world and hit *Apply & Play*
- __troops:__ deploy, move and battle armies; deployments stay pending until the AI resolves them; scenarios control which troop types exist in their era
- __scenario hub:__ browse, vote on and import community scenarios from the in-game **Community** tab, and publish your own
- __self-hostable:__ run your own instance with your own AI backend completely offline

---

## 🚀 Play

### In your browser

**[openhistoria.com](https://openhistoria.com)** — nothing to install. Games are saved in
your browser, and you bring your own AI key (it goes straight to your provider, never to
us). The world map is part of the site.

Local AI (Ollama, LM Studio) needs one extra step in the browser: the server has to allow
the site's origin, e.g. start Ollama with `OLLAMA_ORIGINS=https://openhistoria.com`. The
desktop app below needs no such setup.

### Desktop (offline, single-player)

Download the installer for your platform from the
**[Open Historia for Desktop release](https://github.com/Open-Historia/open-historia/releases/tag/desktop-stable)**, then:

- **Windows:** run **`Open-Historia-Setup.exe`**, then open Open Historia from the Start Menu
- **macOS:** unzip and drag **Open Historia** to Applications (first run: macOS closes it once as unsigned; choose *Done*, then System Settings -> Privacy & Security -> *Open Anyway*; on macOS 14 and earlier, right-click -> *Open*)
- **Linux:** `chmod +x Open-Historia-x86_64.AppImage` and run it

The app comes ready to run; the world map downloads the first time it opens. On
Windows and Linux it offers new versions itself. On macOS, or to update by hand,
install the newest download from the same release over the top: your saves,
scenarios and map data are kept.

#### Code signing policy

Windows builds of Open Historia are code-signed through SignPath Foundation. Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org). A release whose Windows build was signed says so on its release page.

- **What is signed:** the Windows installer, the app's program and its system speech program, built from the source in this repository. Electron's own runtime libraries are left as Electron ships them.
- **Where signed builds come from:** only this repository's release workflows ([desktop-installer.yml](.github/workflows/desktop-installer.yml), [desktop-beta.yml](.github/workflows/desktop-beta.yml)) on GitHub-hosted runners. Nothing built anywhere else is signed.
- **Team roles:** committers and reviewers: [Arkniem](https://github.com/Arkniem) (owner), who reviews every outside contribution before it is merged. Approvers: [Arkniem](https://github.com/Arkniem), who approves each signing request by hand.
- **Privacy:** what the app sends, and to whom (the player's own AI provider, the community hub, update checks, the map download), is set out in the [privacy policy](https://openhistoria.com/privacy/).
- **Other systems:** the macOS app is not signed (see above). The Android app is signed with the project's own release key.


#### Android app

Download **`open-historia.apk`** from the
[**Android release**](https://github.com/Open-Historia/open-historia/releases/tag/android)
and open it to install (allow installs from your browser when Android asks).
Everything is on the phone: your saves and scenarios, the scenario workshop and
the world map — it plays in airplane mode from the first launch. The community
hub and your own AI provider are the only things that use the network. A model
running on your own network (Ollama, LM Studio) works too, with no CORS setup.

<details>
<summary>Build the APK yourself (needs the Android SDK)</summary>

```bash
npm run build:android          # the app's bundle → dist-android/
cd mobile
npm install
npm run map                    # fetches + verifies the map data into map-cache/
npm run www                    # stages the bundle and the map into www/
npx cap sync android
cd android && ./gradlew assembleDebug   # gradlew.bat on Windows
```

The APK lands in `mobile/android/app/build/outputs/apk/debug/`. (Or open
`mobile/android` in Android Studio and press Run.) Maintainers: the
**Build Android APK** action in the Actions tab builds and republishes the
release APK — run it after changing `mobile/` or the client. See
[docs/mobile.md](docs/mobile.md).

</details>

### Manual

Prerequisites: [Git](https://git-scm.com/) and [Node.js](https://nodejs.org/en) 22 LTS or newer (minimum 20.19 / 22.12 — the client build runs on Vite 7, which requires it). Building the **desktop app** needs 22.12+, which is what Electron 44 requires; the server and the web client still run on 20.19.

```bash
git clone https://github.com/Open-Historia/open-historia.git
cd open-historia
node scripts/fetch-map-assets.mjs  # Download the world map data (see note below)
npm install                        # Install dependencies (includes OpenLayers etc. for the editor)
npm run build                      # Build the client
node server/server.js              # Start the server
```

Then open **http://localhost:3000** in your browser.

### Reaching the server from another device

Out of the box the server answers **only the machine it runs on** — which covers
the desktop app, Termux on the same phone, and a browser on the same computer.

To play from your phone or another computer, turn on
**Settings → Advanced → Network → "Let other devices connect"**. It takes effect
immediately (no restart), it is remembered for next time, and it shows you the
exact address to type into the Android app, so you never have to go and find
your own IP:

> Type this into the Android app:
> `http://192.168.1.20:3000`

Worth knowing before you do: **the game's API has no password.** While sharing is
on, anyone who can reach that address can read, change and delete your games and
scenarios — the server can't tell them apart from you. That's fine on a home
network you control and a bad idea on café, hotel, dorm or office Wi-Fi. The
switch is off by default for that reason, not because sharing is discouraged.

Running headless — Termux, a NAS, a box with no screen to click a toggle on? Set
`OH_HOST`. It overrides the setting and makes the in-game switch read-only, so a
script and a player can't disagree about who can reach the server:

```bash
OH_HOST=0.0.0.0 node server/server.js      # every interface
OH_HOST=192.168.1.20 node server/server.js # one interface only
```

| Variable | Default | What it does |
| --- | --- | --- |
| `OH_HOST` | unset | Which interface to listen on. Overrides the Settings toggle and locks it. Anything but loopback puts the API on your network. |
| `OH_ALLOW_REMOTE_RELAY` | off | Lets other devices use this server's AI relay. Off means the relay only answers this machine, so it can't be used as a proxy by anyone else on the network. The same switch is in Settings → Advanced → Network ("Let other devices send AI calls through this server", shown while sharing is on); this variable overrides it and locks it. |
| `OH_RATE_LIMIT` | `1200` | Requests per minute per network client (loopback is exempt). |

> [!TIP]
> **Running the server only — Termux/Android, a headless box, a NAS?** Skip the
> desktop-app tooling:
>
> ```bash
> npm install --omit=dev --omit=optional
> ```
>
> That drops Electron and its build chain (783 packages → 286) while keeping
> everything the client build and the server actually need. On Android it is the
> difference between working and not: Electron publishes no Android build, so its
> install script exits with *"Electron builds are not available on platform:
> android"*. A plain `npm install` still succeeds there — Electron is an
> `optionalDependency`, so npm reports the failure and carries on — but there is no
> reason to download it in the first place.

> **Note:** the large map binaries (`*.pmtiles`, `public/assets/*-seed.*`, and the stock
> world `server/data/stock/regions.geojson`) are **not** in the repo — they are
> hosted as [GitHub Release assets](https://github.com/Open-Historia/open-historia/releases/tag/map-data)
> and downloaded by `scripts/fetch-map-assets.mjs`. Run it once after cloning
> (`node scripts/fetch-map-assets.mjs`); the desktop app runs it for you on first
> launch — no Git LFS needed. The website and the Android app carry their own web-sized
> set, which their builds download themselves (`scripts/stage-map-assets.mjs`).

---

## 🌍 Scenarios

**Modern Day** is the only built-in scenario. All other official presets — *World War II — 1939*,
*Medieval — 1200 AD*, *Rome — 117 AD*, *Mongol World — 1300 AD*, *New World — 1650*, and
*Bronze Age — 1200 BC* — live on the
[**Scenario Hub**](https://github.com/Open-Historia/Open-historia-scenarios), pinned at the top of
the in-game **Community** tab. Import any of them with one click, or publish your own.

To rebuild an official preset from source (specs live in `scripts/presets/`):

```bash
node scripts/presets/build-preset.mjs scripts/presets/wwii-1939.spec.mjs
```

The built-in Modern Day map is authored in the Scenario Workshop and lives in the repo as
`server/seed/default/regions.geojson` (with its cities, world and colours beside it); the server
copies that seed into its data directory on first run and whenever the seed's `builtInMap` changes.
`node scripts/build-default-map.mjs` regenerates the *stock* GADM world instead — the map every
scenario without one of its own (the hub presets) renders on.

## 🗺️ Map editor

Open any scenario's editor and click **🗺️ Open Map Editor** (or visit
`http://localhost:3000/?editor=1` for the standalone editor). Draw regions, split and
merge borders freehand, paint owners, import 70k cities, sign your map, then
**Apply & Play**.

## 🖥️ Host the game yourself

Every build has its own copy of the map: the website and the Android app carry it, and the
desktop app downloads it from the
[`map-data` release](https://github.com/Open-Historia/open-historia/releases/tag/map-data)
the first time it opens. To host the game yourself, see [WEB-DEPLOY.md](WEB-DEPLOY.md) for
the website, or the manual install above for a local server.
