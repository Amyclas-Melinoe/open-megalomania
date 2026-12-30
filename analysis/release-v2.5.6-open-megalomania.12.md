**Public beta build of Open Megalomania**, based on Open Historia 2.5.6 (30 December 2026).

This is the first public release since the initial `.1` beta, and it brings the fork's modern-economy campaign together: the **Emutopia vs Kiwiland** scenario on real geography, the engine-run industrial ledger, a fourth playable nation in yellow — the **Cassowary Rebels** in **North-East Australia** — and direct map control of your military tokens. It also keeps the secure AI connections, diplomacy and engine-hardened foundations from `.1`.

![Emutopia vs Kiwiland — North-East Australia and the Cassowary Rebels](https://github.com/Amyclas-Melinoe/open-megalomania/blob/v2.5.6-open-megalomania.12/scenarios/emutopia-kiwiland/ui/map-australia.png)

## Highlights

### Emutopia vs Kiwiland — real geography, four playable nations

- **Emutopia is Australia, Kiwiland is New Zealand, Kaguland is New Caledonia**, and **North-East Australia** (`CSW-NE`) is a breakaway state: the part of stock Queensland north of −20.5°S — Cape York, Cairns and Townsville — shown in **yellow** under the **Cassowary Rebels**.
- **16 regions** (Emutopia 7, Kiwiland 5, Kaguland 3, Cassowary Rebels 1), all coastal; 15 land border pairs, including the two-border Cassowary front with the Northern Territory and Queensland. Map fingerprint `mf1-1x1kghu1p8jiqa`.
- The new-game **country picker** offers exactly the scenario's four nations — Cassowary Rebels, Emutopia, Kaguland and Kiwiland — instead of the stock 242-country list.
- **Cairns** is the rebels' capital; **Cairns People's Guards** (an infantry battalion) musters there from the first turn, alongside the Canberra Capital Guards and Wellington City Rifles. All three are ordinary movable infantry.
- **Every Australian city starts with buildings**: Canberra gains federal offices, welfare and a power station (split out of New South Wales's existing capacities without changing regional totals or Emutopia's first-tick figures); Cairns and Townsville carry the rebels' offices, welfare, power and works. All ten Australian cities have a starting office district within 26 km.
- **Cassowary Rebels economy**: 480,000 people, $180M treasury, 12% tax, six sites (office 10, welfare 2, power 1, factory 1). First engine tick: GDP **$179,568,750**, tax $21,548,250, payroll $237,187.50, treasury $201,311,062.50, welfare 100%, zero bottlenecks.
- **Scale**: 67 economy sites (including 5 oil & gas rigs), 83 markers (67 sites + 16 landmarks, 8 ports), 19 cities, 11 starting formations. New landmarks include Port of Cairns, Cassowary Rebel HQ and the relocated Cassowary Free Front Camp.
- Scenario verification: **45/45 checks** (42 offline + 3 headless UI), report in [`verification.json`](https://github.com/Amyclas-Melinoe/open-megalomania/blob/v2.5.6-open-megalomania.12/scenarios/emutopia-kiwiland/verification.json) and refreshed map/library screenshots in [`scenarios/emutopia-kiwiland/ui/`](https://github.com/Amyclas-Melinoe/open-megalomania/tree/v2.5.6-open-megalomania.12/scenarios/emutopia-kiwiland/ui), including the new `map-north-east-australia.png`. Full guide: [`scenarios/emutopia-kiwiland/README.md`](https://github.com/Amyclas-Melinoe/open-megalomania/blob/v2.5.6-open-megalomania.12/scenarios/emutopia-kiwiland/README.md).

### Engine-owned modern economy and Ledger

- The **constrained** industrial ledger runs **engine-only** time skips: a 30-day month is one tick, with no AI provider or API key needed. Offices produce GDP, welfare drives population growth, power plants, factories, metal/rare mines and onshore/offshore oil & gas rigs feed the **Oil / Gas** stockpile; 90 equipment items, tax rate, payroll and treasury are all tracked.
- **First engine-only month** (2016-01-01 → 2016-01-31) is verified at exact figures: Emutopia GDP **$174,541,359,291.67**, Kiwiland $25,928,585,000, Kaguland $33,333,333.33, Cassowary Rebels $179,568,750; Oil / Gas 118,780 / 34,940 / 7,480 / 1,480; zero bottlenecks.
- **Ledger** drawer: treasury, revenue, spending, workforce and payroll, welfare, factory pool, production lines, equipment stock, stocks & demand and economy sites by polity.
- **Industry** drawer: start production lines, change product (retool), update IC/day, cancel; set the tax rate.
- **Construction** drawer: build any of the 8 site types, expand or retool existing sites, demolish with no refund; pause/resume/cancel projects; queue construction orders and withdraw them before the tick.
- **Map site actions**: Expand / Retool / Demolish straight from a site's map card, a Construction shortcut on owned region cards, and a searchable existing-site picker grouped by region.
- **War economy**: capture, occupation and combat can move or destroy sites; occupied sites idle; ownership follows the land, and construction/recruitment rules keep the ledgers honest.
- **Country panel**: in ledger-mode games the legacy AI-assessed Economy tab is hidden and replaced by a Ledger shortcut; narrative games keep the old tab.

### Direct map control of military tokens

- Click a formation's **counter, flag icon or name label** to select it. Own movable formations show **Move** and, while under a standing order, **Hold position**.
- **Move** puts the map into destination mode with a banner and Cancel; the next map click writes a standing move order (with the destination's region label), closes the mode and reopens the card reading “En route to …”.
- The **engine** advances standing orders on every time skip — AI-driven or engine-only — at the formation's era pace. Sub-day skips now march too: **6 hours = 0.25 day**, **12 hours = 0.5 day**; the Guard moved 3,855 km in the first week and arrived after the month in real-browser evidence.
- **Hold position** cancels the order and leaves the formation on station (`Holding position`, idle). Enemy and garrison tokens remain inspectable; garrisons, pending and engaged formations cannot be moved. Move/Hold writes go through the canonical world write queue.
- Evidence: 38/38 real-browser assertions, 15 screenshots and report in [`analysis/map-picker-units-ui/`](https://github.com/Amyclas-Melinoe/open-megalomania/tree/v2.5.6-open-megalomania.12/analysis/map-picker-units-ui); write-up in [`analysis/map-picker-and-unit-orders.md`](https://github.com/Amyclas-Melinoe/open-megalomania/blob/v2.5.6-open-megalomania.12/analysis/map-picker-and-unit-orders.md) and [`analysis/north-east-australia-and-cassowary-rebels.md`](https://github.com/Amyclas-Melinoe/open-megalomania/blob/v2.5.6-open-megalomania.12/analysis/north-east-australia-and-cassowary-rebels.md).

### Difficulty and battlefield behaviour

- Difficulty is real and not cosmetic: it tilts AI judgment (via prompts when a model answers) and applies a **stated battlefield handicap** to the side fighting a human country. Medium is neutral/fair; Very Easy gives enemies 85% strength and 70% reserves; Impossible gives them 175% strength, 300% reserves and a large pace/recovery edge. AI commanders also scale: plainer on Very Easy/Easy, trained on Medium, thorough (weighing your likely replies) on Hard+.
- Difficulty does **not** change the deterministic ledger, construction costs/times, map movement speeds, territory or the verified first-tick figures, and no outcome is invented without a stated cause.

### Modern AI connections, diplomacy and notices

- AI provider keys are stored in the local server's encrypted vault (Windows DPAPI), never browser storage; keys are write-only with Save / Replace / Remove and a **Test connection** button.
- OpenAI-compatible and Anthropic-compatible connections accept a base URL or a full endpoint, with auth style choice and non-secret custom headers/parameters; **OpenAI Compatible** leads the provider catalog.
- Diplomatic chats open only with other countries; old self-addressed threads close on load.
- In-game update notices cover every player-facing change — including **“The Cassowary Rebels raise their flag”** (`2026-12-cassowary-rebels`) and **“Pick a side, move your forces”** (`2026-12-map-orders-and-countries`) — with full history from the main menu.

## Verification

- **Full test suite: 9,246 tests — 9,242 pass, 0 fail, 2 skipped, 2 todo.**
- **Production build passes** (`npm run build`); the served dist entry is `assets/index-D83FE_5j.js`.
- **Scenario verification: 45/45 checks** (42 offline + 3 headless UI) on an isolated server/data directory, with 14 screenshots and 0 console errors.
- **Real-browser evidence:** picker + Move/Hold + sub-day movement (38/38 assertions, 15 screenshots, 0 console errors, 0 AI provider requests) in `analysis/map-picker-units-ui/`.
- **Write-queue safety:** Move/Hold persists through `mutateWorldState`; the full-suite direct-write ratchet passes.
- Working logs are kept in the maintainer's workspace (`analysis/release-tests-2026-12-30.log`) and are not committed.

## Run it

This is a source build: there is no packaged Open Megalomania desktop installer or hosted website yet. The upstream Open Historia installers and website do **not** include these fork changes. `main` is now this build.

```bash
git clone --branch v2.5.6-open-megalomania.12 https://github.com/Amyclas-Melinoe/open-megalomania.git
cd open-megalomania
npm ci --no-audit --no-fund
node scripts/fetch-map-assets.mjs
npm run build
node server/server.js
```

Open `http://localhost:3000` (Node 22 LTS or newer), go to **Scenarios → Emutopia vs Kiwiland → New Game**, pick one of the four nations and a difficulty. The engine-only economy works without an AI provider; configure one in Settings for AI-written events, leaders and diplomacy.

## Known limits

- **No packaged installer or hosted fork site yet.** Saved AI keys need the desktop app or a local server; on platforms without OS-backed crypto (non-Windows here) they last for the server session only. Anthropic batch submission is disabled for stored-key connections and runs synchronously instead.
- **Existing saves are not retrofitted.** Earlier games keep their own 15-region / 10-unit world (or older); start a new game (or open the fresh playtest game on the maintainer's local server) for North-East Australia, the Cassowary Rebels, the Cairns battalion and the city buildings.
- **North-East Australia is a straight −20.5° split of stock Queensland**, not a real state border; Cairns and Townsville sit inside it and Queensland's industrial cluster stays south.
- **Starting formations are flavour for the ledger.** They are real map tokens for movement and front battles, but do not consume or produce equipment. The 155 mm shell and towed/SPG stockpiles are still ledger-only: shell stock is not consumed by artillery fire.
- **Artillery/MLRS auto-attack is not in this build.** The intended direction is noted: engine-side artillery auto-attack at the closest enemy within realistic ranges, with MLRS following artillery behaviour with higher burst firepower and a larger logistical footprint. Combat was not changed in these slices.
- **Difficulty does not touch deterministic accounting.** It only tilts AI judgment (when a model answers) and the battlefield handicap/commander; the economy, movement and construction are neutral.
- Upstream deployment workflows that need upstream secrets are not used by this fork; the upstream website deploy workflow is disabled on this repository.
- The earlier `analysis/map-picker-units-ui/` evidence and `analysis/map-picker-and-unit-orders.md` remain snapshots from the three-nation stage; the current scenario evidence is `scenarios/emutopia-kiwiland/verification.json` and `scenarios/emutopia-kiwiland/ui/`.

**Full diff since the previous public release:** [`v2.5.6-open-megalomania.1...v2.5.6-open-megalomania.12`](https://github.com/Amyclas-Melinoe/open-megalomania/compare/v2.5.6-open-megalomania.1...v2.5.6-open-megalomania.12)
