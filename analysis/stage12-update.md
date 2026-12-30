# Operations and supply — Stage 1+2 landed, the update notice, and what remains

> **Open Megalomania fork document (2026-12-30).** Part of a modified fork of Open Historia. The entire modified work is licensed under AGPL-3.0-or-later; see [LICENSE](../LICENSE).

This is the player-facing write-up, evidence index and hand-off for **Stage 1 (land operations) + Stage 2 (supply, upkeep, readiness and manpower)** of the operational combat replacement, built to [`stage12-contracts.md`](stage12-contracts.md) from revision 5 of [`contact-and-site-capture-spec.md`](contact-and-site-capture-spec.md).

## What players can now do

- **Fight land battles on the map.** Each land manoeuvre formation (infantry, irregular, armour, mechanized) holds a **zone of control** (40 km for infantry and irregular, 60 km for armour and mechanized; artillery and garrisons hold none). Enemy formations of countries at war that meet form one **engagement**: a front line of up to nine battalions' worth (a division fills it), reserves behind it and nearby friendly support within 60 km. Battles wear both sides down over days; the weaker side is pushed back, can be routed, and the winner's engaged units advance a little.
- **Order formations directly.** The unit card's actions are **Move**, **Hold position**, **Attack**, **Withdraw** and **Reinforce**. Attack arms a map click on an enemy land formation. If the two countries are at peace, the **Declare war?** dialog shows "This will open war with `<owner>`." with **Open war and attack** / **Cancel**; confirming opens exactly one war at order issue and commits the attack. Withdraw breaks contact at 1.5× losses and leaves a 12-hour cooldown in which the formation cannot move or attack. Hold keeps a formation on the line on the defensive (and cancels a withdrawal); an engaged formation cannot march away until the fight ends or it withdraws.
- **Start a war deliberately.** Emutopia vs Kiwiland and Tiny Planet both start at peace. Countries at peace do not fight, so Move alone does not start a battle; war opens only through a confirmed attack. A **War begins: A attacks B** event records it on the first skip.
- **Run supply, readiness and manpower.** A new **Supply & Manpower** drawer (crate button, right-hand HUD stack, `data-oh-supply-button`) shows stock/cap, daily yield (key settlements + facilities), daily upkeep, net, the manpower pool and base, a shortfall banner, the yield breakdown, controlled key settlements and facilities, contested regions that pay nothing, every formation's strength/readiness/upkeep/supply state, **Raise a formation** and other powers' stock. **Combat ineffective** at 60% readiness or below: cannot attack, fights weaker, can still hold/move/withdraw. Readiness recovers 10/day out of contact, falls 40/day under shortfall (scaled by the unmet share); at zero readiness a formation loses 1 strength/day.
- **Raise and reinforce.** Raise a battalion, brigade or division (infantry, irregular, armour, mechanized, artillery or garrison) at an own controlled key settlement for 1,000 / 3,000 / 9,000 manpower; reinforce an under-strength land formation to 100 strength for the missing points from the same pool. Spending sticks: the pool only gains the growth of the contribution minus its base.
- **Read the map.** Zones of control (owner colour, red while in contact), engagement zones (dashed red rings), contact points with escalation labels (Engaged / Skirmish / Battle / Major battle) are always drawn in fronts-off games; the **Supply overlay** switch in the drawer adds key settlements coloured by who holds them. The overlay draws nothing while the Wars feature's Fronts switch is on (the War Room owns that war).
- **Tuning bed.** Tiny Planet carries explicit numbers: `flatCityYield: 120`, `startingStockOverrides: { Redland: 720, Blueland: 720 }`, `startingManpowerOverrides: { Redland: 8500, Blueland: 7500 }`; each side yields 240/day against 240/day upkeep, starts at 720 stock/cap and musters 8,500 / 7,500 manpower. Emutopia vs Kiwiland carries all 19 cities as key settlements with `{ version: 1, startingStockMultiplier: 3 }`: Emutopia 752 yield / 88 upkeep / 2256 stock / 171,000 manpower; Kiwiland 304 / 55 / 912 / 29,400; Kaguland 125 / 15 / 375 / 2,600; Cassowary Rebels 87 / 8 / 261 / 3,650.

## Not in this build (Stage 3+)

- **Stage 3:** site capture, region control, control rights, allied logistics access. Stage 2 derives controlled sources from the key-settlement registry and region ownership, and never changes control; there is no capture order or capture timer.
- **Stage 5:** unified theater command, rotations, individual commanders, model advisors; the user decision stands ("no rotations of generals etc right now").
- **Stage 6:** shared fog of war / radar horizons; all formations and key settlements are visible.
- **Stage 7:** class-based naval combat, fleet battles and blockades; naval and air formations remain deployable and movable, their class stats/payloads are tracked and shown but not consumed by combat, and automatic air/naval strikes stay paused with the front turn.
- **Other boundaries:** no explicit Support order button (support is automatic within 60 km and subject to the cap); AI-driven skips resolve the operational turn once at apply, so battle/supply outcomes are not forecast before the AI story is written; the AI prompt gets a read-only operational block and is told the engine owns land combat and supply numbers.

## The update notice

Entry at the top of `NEW_UPDATES` in `src/Game/GameUI/updates/notes.js`:

- **id:** `2026-12-operations-and-supply`
- **kind:** `major`, **date:** `2026-12-30`, **channel:** `beta`
- **banners:** 3, all `theme: "fieldLines"`:
  1. `scene: "contact"` — "The Front Line Comes Alive" (sections: Contact on the map, The cost of battle)
  2. `scene: "orders"` — "A War You Choose to Start" (sections: Declaring war, Holding the line)
  3. `scene: "supply"` — "Supply Wins Wars" (sections: Supply and readiness, Raising and reinforcing, Seeing it on the map; button "Take command")
- **copy:** plain player words; no file/module/function names or ids. Labels match the shipped UI: "Attack", "Hold position", "Withdraw", "Reinforce", "Move", "Combat ineffective", "Supply & Manpower", "Supply overlay", "key settlements", "Declare war?" / "Open war and attack". Icons used: `map`, `swords`, `flag`, `wall`, `gear`, `people`, `eye` (all existing kit icons).

### Theme: `fieldLines` (field map)

Files:

- `src/Game/GameUI/updates/themes/FieldLines.jsx` — three animated SVG scenes on a survey-map sheet in deep olive, cream ink, amber pencil, teal for your formations and coral for the enemy:
  - **contact:** control rings overlap and pulse, your counters advance, the contact line draws itself, the attack arrow lands on a burst, the enemy's fall-back arrow appears;
  - **orders:** a formation holds behind its shield, the attack arrow crosses into the enemy's ring, the withdraw path pulls back out, the move arrow stops short, and a seal of war stamps in on the dispatch;
  - **supply:** a key settlement's depot pulses, crates travel the supply road to the formations at the front, and stock/upkeep/readiness bars fill, with the 60% threshold marked.
  - Page decoration: survey grid and contour rings behind the whole plate, an inset sheet frame, corner brackets, a compass rose on wide screens, a ruled amber divider, monospaced section headings in map-card trays, and a serif title and lead.
- `src/Game/GameUI/updates/themes/fieldLinesChrome.js` — `FIELD_LINES_CHROME`: amber square map-sheet buttons, panel arrows in amber on olive, square markers (`radius: "1px"`), monospaced Skip; no game-blue left.
- `src/Game/GameUI/updates/themes/index.js` — registered as `fieldLines: { Page: lazy(() => import("./FieldLines.jsx")), chrome: FIELD_LINES_CHROME }`.

House rules:

- **No gradients, no purple:** only flat colours, lines and shapes; `src/noGradients.test.js` passes. Palette: `#101c17` ground, `#14261e` panel, `#f2e8cc` ink, `#e6b34d` amber, `#5cc0ab` teal, `#ff7d5c` coral, `#93a86b` olive.
- **Reduce motion:** every animation goes through `motion` / `forever` / the theme's own `loop()` guarded by `useStill()`; with Reduce motion (game setting or system) every scene is drawn where it ends, crates sit along the road, bars show their values, and nothing moves. The notice's `.oh-upd-anim` rule also covers `prefers-reduced-motion`.
- **Phone width:** `useNarrow()` shrinks the header, hides the compass rose and title padding, stacks the section cards in one column, and lowers the scene; all essential artwork sits between x≈170 and x≈620 of the 800-wide scene so it survives the `slice` crop at 375 px (verified by layout reasoning; see "Open items" for a browser screenshot pass).
- **Every animation timing string** carries a `cubic-bezier(…)` or `linear`; decorative SVG is `aria-hidden`; the only text in the theme besides banner/update data is the already-catalogued "Major update".

### New strings for `public/lang/catalog-en.json`

The notice/theme added **40** strings: **39 notice strings + the last banner's button "Take command"**. The theme itself adds no new string beyond the existing "Major update" (the date is formatted at runtime). The verbatim, sorted list of all 40 (the catalog hand-off) is in [`stage12-notice-strings.json`](stage12-notice-strings.json) (a plain JSON array).

Lead built `public/lang/catalog-en.json` from this list on 2026-12-30 (catalog now 16,022 entries, including the final wording of the first banner's zone-of-control item after it was aligned with the overlay's "zone of control" label); `i18nCatalog.test.js` passes with all 40 present, and the notice/no-gradient/i18n trio passes 13/13. The JSON stays as the record of exactly which strings the notice ship.

## Files owned and changed by notice-docs

- `src/Game/GameUI/updates/notes.js` — new `2026-12-operations-and-supply` major entry at the top of `NEW_UPDATES`.
- `src/Game/GameUI/updates/themes/FieldLines.jsx`, `themes/fieldLinesChrome.js` — new theme and chrome.
- `src/Game/GameUI/updates/themes/index.js` — theme registered.
- `README.md` — feature status: Stage 1+2 land operations, supply/readiness/manpower, drawer and overlay; tiny-planet numbers; Stage 3+ gaps; latest release line later updated by the lead to `.14` with the release notes link (the rest of the notice-docs README text is retained).
- `scenarios/emutopia-kiwiland/README.md` — Stage 2 supply registry and figures, fronts-off meaning, land operations/supply how-to, limitations, verify isolation (port 3030 / `analysis/emutopia-verify-data`), verification counts (51: 44 offline + 4 supply + 3 headless UI, after the lead re-ran `--ui` on the final build), bundle size, new write-up links.
- `scenarios/tiny-planet-test-range/README.md` — Stage 1+2 status, supply tuning numbers (240/240/720/8,500–7,500), what to test, remaining Stage 3+ gaps, 33 checks, bundle 65,409 bytes.
- `analysis/README.md` — Stage 1+2 entry; spec bullet now records Stages 1+2 implemented and 3+/5/6/7 not yet.
- `docs/game-ui.md` — new §10-quinquies (unit card/orders/war dialog, Supply & Manpower drawer, operational overlay), Forces mode-banner row, master reference rows 25–27.
- `docs/game-map.md` — §9 operational overlay layers/sources, controller commands, attack/withdraw click dispatch.
- `docs/world-state.md` — new §2g (key settlements, supplyRules, supply, engagements, warOpenings, orders, unit fields, tick, turn order, stage boundaries), normalizer note.
- `analysis/stage12-update.md` (this file) and `analysis/stage12-notice-strings.json` (catalog hand-off list).

Not touched: `public/lang/catalog-en.json`, any test file, any runtime/UI code outside `updates/` (notes + theme files), the scenario bundles/build scripts, `server/`, release notes or tags.

## Evidence and test status

- **Notice/no-gradient/i18n tests (run by notice-docs after lead's catalog build):** `node --test src/Game/GameUI/updates/updateNotices.test.js src/noGradients.test.js src/runtime/i18nCatalog.test.js` → **13 tests, 13 pass, 0 fail** (theme registration, icon existence, banner shape, all existing notice order assertions, the gradient scan, and every interface string in `src/` present in the committed catalog).
- **Theme syntax:** all four touched JS files (`notes.js`, `themes/index.js`, `FieldLines.jsx`, `fieldLinesChrome.js`) parse cleanly with `@babel/parser` (jsx), 0 extractor errors from `scripts/i18n/extractStrings.mjs`.
- **Scenario data (owned by scenario-data, reported 2026-12-30):**
  - Emutopia vs Kiwiland: **51/51 checks PASS** (44 prior offline checks + 4 Stage 2 supply checks + 3 headless-UI checks). The lead re-ran `node analysis/emutopia-scenario-build.mjs --verify-only --ui` on the final build, so the committed [`verification.json`](../scenarios/emutopia-kiwiland/verification.json) now carries all 51 checks and `ui.ok === true`; the screenshots in `scenarios/emutopia-kiwiland/ui/` were refreshed against that build. Bundle 519,496 bytes (SHA-256 `a95f3e3b8ceebb310f548760abb3c7cd4dde0eb3c5bb9d12a360ff6a6f238453`), fingerprint `mf1-1x1kghu1p8jiqa` unchanged. Verify isolated on port **3030** / `analysis/emutopia-verify-data`; live port 3022 and `analysis/emutopia-data` untouched.
  - Tiny Planet: **33/33 checks PASS** (29 prior + 4 supply). Bundle 65,409 bytes, fingerprint `mf1-1ioz50t1m71mfk` unchanged. Verify isolated on port 3031 / `analysis/test-range-verify-data`, removed afterwards.
  - Supply blocks in both `verification.json` files confirm the key-settlement registries, `supplyRules`, yields, upkeep, stock/cap and manpower on bundle world, served world and client-normalised world, with independent recomputation in the build scripts.
- **Stage 1+2 runtime/UI suites (owned by other agents; see their reports for final counts):** `src/runtime/supply.test.js`, `src/runtime/unitCombat.test.js`, `src/runtime/unitEngagements.test.js`, `src/runtime/operationalTurn.test.js`, `src/runtime/unitMapOrders.test.js`, `src/runtime/gameState.operational.test.js`, `src/Game/Map/unitsController.test.js`, `src/Game/Selection/unitsOrdersUi.test.js`, `src/Game/Map/operationalMapFeatures.test.js`, `src/Game/GameUI/supplyUi.test.js`, `src/Game/AI/warParts.test.js`. notice-docs did not run or edit these.
- **Catalog:** lead's catalog build now contains all 40 notice/theme strings (and the other agents' new UI strings); `i18nCatalog.test.js` passes.

## Final verification and evidence (lead)

- **Pure rules / integration:** `src/runtime/unitCombat.test.js` **50/50 pass** (including the 500-unit × 30-day all-in-contact heap at ~433 ms, under the 1 s gate); `unitEngagements.test.js` **5/5**; `supply.test.js` **34/34**; `operationalTurn.test.js` **7/7**; `operationalPrompt.test.js` **3/3**; `unitMapOrders.test.js` **19/19**; `gameState.operational.test.js` **4/4**.
- **UI / controller:** `unitsController.test.js` + `unitsOrdersUi.test.js` **27/27**; `supplyUi.test.js` **13/13**; `operationalMapFeatures.test.js` **10/10**; `mapLayerOrder.test.js` **8/8** (operational layers registered between `units-station` and `country-curved-labels`).
- **Full suite:** `npm test` → **9,453 tests, 9,449 pass, 0 fail, 2 skipped, 2 todo**. `npm run build` succeeds; the final production build (00:29:43) has entry `dist/assets/index-BtUh6a42.js`, and no source changed after it.
- **Real-browser evidence (isolated :3039, temporary data dir; live :3022 untouched):** `analysis/operational-combat-ui-shot.mjs` → **23/23 assertions, 16 screenshots, 0 console errors, 0 AI requests**; report and PNGs in `analysis/operational-combat-ui/`. Covers: 12 ZoC rings + 4 key settlements at peace; Attack → `Declare war?` dialog → confirm → one war + one Attack order; 6-hour engine-only skip → engagement, war/contact timeline events, both named formations engaged; Withdraw order → next skip idle, clear of enemy zones, 12h cooldown, card cooldown note; four raised battalions → 1-month skip → stock 0, shortfall, 24 combat-ineffective Redland formations, Supply panel shortfall banner, Combat ineffective unit card with disabled Attack; Emutopia supply panel (2,256/752/88/+664/171,000) and 7 ZoC rings + 19 key settlements; 390px phone unit card with the action row and no document overflow.
- **Notice evidence (isolated :3029):** `analysis/stage12-notice-shot.mjs` → PASS; desktop + 375px phone all three banners, paging, Take command, Reduce motion, 0 gradients/console errors; screenshots and report in `analysis/stage12-ui/`.
- **Scenario verification:** Tiny Planet **33/33**; Emutopia **51/51** (44 offline + 4 supply + 3 headless UI, `ui.ok === true`, 0 console errors) on the isolated :3030 / `analysis/emutopia-verify-data`, re-run with `--ui` on the final build; the 3 UI screenshots were refreshed and the live :3022 save was never touched.
- **Layer order fix:** the eight operational layer ids (`operational-zoc-fill`, `operational-zoc-line`, `operational-engagement-fill`, `operational-engagement-zone`, `operational-contact-points`, `operational-contact-labels`, `operational-settlements`, `operational-settlement-labels`) are in `MAP_LAYER_ORDER` after `units-station` and before political labels; the browser probe confirms they render above the map and below unit counters.
- **Live playtest library:** rebuilt bundles imported into the live :3022 server (restarted to pick up the fresh-game allowlist and feature description; `analysis/emutopia-data` preserved), with fresh games created for testing and the existing active save left intact.
- **Release:** shipped as `v2.5.6-open-megalomania.14`; release notes in `analysis/release-v2.5.6-open-megalomania.14.md`; README updated to the new latest release.

## Remaining after this build (not gaps in Stage 1+2)

1. **Stage 3:** site capture, region control, control rights, key-settlement markers/controllers, allied logistics access. Supply derives controlled sources from the registry and region ownership, but no capture order/timer exists yet.
2. **Stage 5:** unified theater command, rotations, sectors, any national model involvement — deliberately out of scope per the owner's "no rotations of generals etc right now".
3. **Stage 6:** shared fog of war and small radar horizons; all formations and settlements are visible in this build.
4. **Stage 7:** class-based naval combat and fleet formations; ship stats/payloads remain tracked only.
5. **Explicit Support order UI** (automatic support within 60 km is live) and **forecast-before-story for AI-driven skips** (engine-only skips are native; AI-driven skips resolve the operational phase once at apply, after the story). Both are documented boundaries, not silent omissions.
6. **Language packs:** the 22 translation packs were not regenerated (they need the translation service); new strings fall back to the player's provider as before. `public/lang/catalog-en.json` has all new strings sorted, and the catalog test passes.
