# Map and region site actions — Construction shortcuts and a searchable site picker

> **Open Megalomania fork document (modified 2026-12-30).** Part of a modified fork of Open Historia. The entire modified work is licensed under AGPL-3.0-or-later; see [LICENSE](../LICENSE). This is fork-specific design and evidence material, not upstream Open Historia documentation.

Follow-up to the playable modern economy and war-economy slices ([playable-modern-followups.md](playable-modern-followups.md), [war-economy-followups.md](war-economy-followups.md)): a playtest of the rebuilt Emutopia scenario found three friction points in how sites are worked from the Construction drawer. Shipped on branch `feat/map-site-actions` (stacked on `feat/war-economy`) as tag **`v2.5.6-open-megalomania.7`**.

## 1. What the playtest asked for

The player sent two screenshots and three observations:

1. **The "Manage an existing site" picker was one flat native `<select>`** with roughly thirty options (`Name — Type · capacity N · Region`), hard for a human to go through.
2. **Expand / Retool / Demolish were only in the Construction drawer.** The site's map card (e.g. Cassowary Power: Owner, Status, Type, Capacity, Region) offered no way to act on the site the player was already looking at.
3. **Construction had no entry point from a region's information panel**, even though starting a project always begins by choosing a region.

The same message also gave explicit permission to remove the old live saves/scenarios and whatever was on port 3000 (§7).

## 2. What shipped

### 2.1 Expand / Retool / Demolish on a site's map card

Selecting an economy site's map marker opens its feature card as before. When the site is the player's, live and workable, the card now ends with a **Site actions** row containing **Expand**, **Retool** and **Demolish** (`[data-feature-site-actions]`, each button `[data-feature-site-action="expand|retool|demolish"]`). Demolish is tinted red to read as destructive. Clicking a button:

1. sends `{ siteId, action }` through the new request bridge (`src/Game/GameUI/constructionOpen.js`);
2. closes the feature card;
3. opens the Construction drawer (closing the Advisor, Country, Ledger, Industry and War Room drawers, exactly as the HUD button does), with the **Manage an existing site** section scrolled to the top;
4. prefills **Existing site** with that site and **What to do** with that action (Expand, Retool or Demolish), clearing any previous search and change-form drafts. Demolish opens with the usual warning and **Queue demolition** button; nothing is queued until the player presses it.

The card's availability decision is a pure helper, `resolveSiteActions` in `src/Game/Selection/siteActions.js`, mirroring the drawer's own eligibility (`eligibleExpansionSites`): an active, owned, buildable site that is neither occupied nor already targeted by a project or queued change. The states are:

| State | Card shows | Buttons |
| --- | --- | --- |
| Owned, active, workable (turn 0 included, before the first tick) | Site actions row | **Expand**, **Retool**, **Demolish** (Retool omitted if the site's type is the only buildable type) |
| Occupied owned site (`occupiedBy` set on the ledger token) | Status pill and Status row read **Occupied**; amber note `Occupied by <country> — this site can't be worked until it is liberated.` (`[data-feature-site-note="occupied"]`) | None |
| Owned site with an expand/retool project, token construction, or queued expansion/retool/demolition | Note `Work or a change order is already under way on this site.` (`[data-feature-site-note="busy"]`) | None |
| Foreign site (another owner) | Normal card | None, no note |
| Destroyed site (marker `destroyed`, or ledger token missing once the economy exists) | Normal card (status Destroyed) | None, no note |
| Site type with no buildable recipe / game without a buildable definition / no player country | Normal card | None, no note |

Turn zero is supported deliberately: `preparePendingOrderWrite` creates the economy from the definition when the world has none yet, so the shortcuts work on the fresh Emutopia start before any tick. Once a ledger exists, a missing token means the site is gone and the buttons disappear even if the bound marker is still drawn as destroyed; the live token's owner is authoritative for ownership. The player's country is matched through the world's polity registry (`targetsPlayerPolity`), so codes, aliases and renames count as the player's own, and it is read reactively from the game record so the buttons appear as soon as the game is loaded.

### 2.2 Construction from a region's card

For a region the player controls, the region information card now shows a **Construction** button (`[data-region-construction="<regionId>"]`, hammer glyph, accent `#8ecbe8`) above the Rostra button. It is shown only when the controller is the player (`isOwnCountry`): foreign regions and owned regions under enemy occupation do not offer it, matching where building is allowed. Clicking it sends `{ regionId }` through the same bridge, closes the region card, opens the Construction drawer, and scrolls **Start a construction project** to the top with the region already selected in the Region picker (`[data-construction-region-select]`). The region's name is resolved from the async region catalog as before; the catalog already lists every owned region for the picker.

### 2.3 A searchable, region-grouped existing-site picker

The "Manage an existing site" form now has:

- a **Search sites** input (`[data-construction-change-site-search]`, placeholder `Site, type or region`);
- a live count line (`[data-construction-change-site-count]`): `32 sites grouped by region` when the search is blank, or `Showing 6 of 32 sites` while searching;
- options grouped under **`<optgroup>` per region** (`Queensland`, `Tasmania`, …), sorted by region name, with each option shortened to `Site — Type · capacity N` (the region is no longer repeated in every option);
- a no-match state: one disabled-looking `No sites match your search` option, the message `No sites match your search. Clear it to see every site.` (`[data-construction-change-site-empty]`), no selected site, and submit disabled until the search is cleared.

Search is case-insensitive and word-based: every whitespace-separated word must appear somewhere in the site's label, type label, id, region id or region name. So `queensland`, `power`, `power queensland`, `welfare`, `EMU-WA` and `tasmania` all narrow the list; a blank or whitespace-only query returns every site in its original alphabetical order. The visible rows drive the selection: a search that hides the currently selected site moves the selection to the first matching site (and resets the per-site drafts, like picking another site does), and there is no way to submit a change for a hidden site; clearing the search keeps the site the player moved to rather than jumping back. The pure helpers are `filterSitePickerSites` and `groupSitesByRegion` in `src/Game/GameUI/constructionModel.js`.

After a demolition is queued, the form returns its action to **Expand** and clears the search: the queued site leaves the picker, so the selection falls to the next site, and this reset means a second click cannot demolish that next site by accident.

At turn zero the picker lists **24** owned sites (4 in Queensland): the 12 mines and rigs that start without an explicit owner are not Emutopia's until the first tick adopts them to the region's controller. After one tick the picker lists **32** sites (6 in Queensland), which is why the evidence run captures the picker after one month's skip (`Showing 6 of 32 sites`).

### 2.4 Update notice

New minor notice **`2026-12-map-site-actions`** (top of `NEW_UPDATES`, title **"Work on your sites right from the map"**, 5 player lines) covers the map-card buttons, the prefilled drawer, the region Construction button, the searchable/grouped list, and the occupied/busy explanations. `public/lang/catalog-en.json` grew from **15,707** to **15,725** entries (+18 new interface strings/patterns, sorted and unique); only additions were made — no existing entry was pruned or reordered relative to the previous catalog. The notice was looked at on desktop and phone (§6).

## 3. Implementation map

| File | Change |
| --- | --- |
| `src/Game/Selection/siteActions.js` (new) | Pure map-card decisions: `resolveSiteActions`, `siteChangeInProgress`, `playerOwnsSite`, `SITE_ACTION_IDS`. Reads the live marker, raw `world.economy` (tokens, `modern.constructions`, `modern.pendingOrders`), the buildable types of `world.economyDefinition` (token types whose `construction.icDaysPerCapacity > 0`, the same rule `summary.js` projects into `modern.buildable`; a projected `modern.buildable` list is also accepted) and the world registry; never mutates or imports React. |
| `src/Game/Selection/Features.jsx` | Computes `siteActions` for the live marker; overrides the status pill/row to **Occupied** while a bound site is occupied; renders the Site actions row and the occupied/busy notes; `openSiteAction(action)` calls `requestConstructionFocus({ siteId, action })` and dismisses the card. Player country comes reactively from `useRuntimeState("game")`. |
| `src/Game/Selection/Regions.jsx` | Adds the `ConstructionGlyph`, `constructionButtonStyle` and the `isOwnCountry`-gated Construction button; clicking calls `requestConstructionFocus({ regionId })` and dismisses the card. |
| `src/Game/GameUI/constructionOpen.js` (new) | Request bridge: `requestConstructionFocus`, `onConstructionRequest`, `SITE_CHANGE_ACTIONS`. Cleans target ids, drops unknown actions, stamps a fresh `nonce` per request, returns `null` for an empty target. No window event; listeners are registered by `main.jsx`. |
| `src/Game/GameUI/main.jsx` | Subscribes `onConstructionRequest`: stores the request (`constructionRequest` state), sets the lazy-load latch, closes the other right-hand drawers and opens Construction; passes `request={constructionRequest}` to `LazyConstructionPanel`. |
| `src/Game/GameUI/construction.jsx` | Accepts `request`; applies it once per nonce (site/action + clean change form, or region draft); scrolls the Manage or Start section into view once rendered via `Section` refs; renders the search input, count, grouped `<optgroup>` options, empty-match state and the post-demolition reset; `Section` now accepts `sectionRef`. |
| `src/Game/GameUI/constructionModel.js` | Adds `filterSitePickerSites` and `groupSitesByRegion` (re-exported from `construction.jsx` like the other pure helpers). |
| `src/Game/GameUI/updates/notes.js` | New minor notice `2026-12-map-site-actions`. |
| `public/lang/catalog-en.json` | +18 strings/patterns for the new card controls, notes, drawer search and notice. |
| Tests | `src/Game/Selection/siteActions.test.js` (new): pure availability states, request bridge, popup/region source contracts, main/drawer request wiring, notice + catalog. `src/Game/GameUI/constructionUi.test.js`: picker search/grouping unit tests, drawer request/prefill source assertions, updated notice ordering/catalog assertions. `src/Game/GameUI/industryUi.test.js`: notice-ordering allowance for the new top notice. |

## 4. Behaviour notes and edge cases

- **One request, one application.** `requestConstructionFocus` returns a clean request with a monotonically increasing `nonce`; the drawer remembers the last applied nonce, so React re-renders or repeated opens of the HUD button do not re-apply an old request. Clicking the same map action again produces a new nonce and re-focuses the drawer.
- **Opening the lazy drawer for the first time.** The drawer may mount for the first time because of a map-card request while the runtime world is still loading. State is applied immediately; the scroll waits until the working `construction` view (with the target section in the DOM) is rendered, then scrolls once. The scroll uses `scrollIntoView({ block: "start" })` on the drawer's own scroll container, so the target section lands at the top of the drawer body below its fixed header.
- **Request for a site that is no longer eligible.** The map helper only offers actions for eligible sites, so in normal use the prefilled site is in `eligibleSites`. If the world changes between the click and the drawer opening, the drawer falls back to the first eligible site rather than submitting an invalid order; the map card itself refuses to send a request when `available` is false.
- **Search and selection.** `changeSite` is derived from the visible, filtered rows (`visibleSites.find(...) || visibleSites[0] || null`); the form info card, cost/ETA, and Queue button all follow it. An empty result set therefore has no `changeSite` and disables submit.
- **Region button visibility vs. ledger state.** Like the HUD's Construction button, the region shortcut is shown for a player-controlled region regardless of whether the economy feature is off or the definition has no buildable types; the drawer explains those states instead of hiding the entry point. Only foreign/occupied regions hide it.
- **Type label on the card.** The card's Type row now prefers the scenario definition's type label (e.g. **Power Plant**) over the authored binding's `label`, which on every Emutopia marker is the site's own name (e.g. *Cassowary Power*). This fixes the card's pre-existing "Type Cassowary Power" reading seen in the playtest screenshot; the site name stays in the card heading and the Economy site note.
- **No new AI or network path.** The shortcuts only request a drawer and reuse the existing `mutateWorldState` order path; nothing reads or calls AI, and the evidence run sees zero AI requests.
- **Mobile.** The site popup is a bottom sheet on phones; the three action buttons fit within it. The Construction drawer is full-screen on phones and the search input/grouped select/region picker keep the existing single-column layout with no horizontal overflow (verified in the evidence run).
- **Phone sheet stacking.** The tall site and region bottom sheets are raised above the phone's right-hand HUD dock (`zIndex` 9998 on sheet layouts instead of 21/20) while staying below Search (9999) and the full-screen drawers (10040). Before this, the dock icons drew over a tall card's right-hand column — hiding the Demolish button's edge and the region card's buttons. The evidence run checks `document.elementFromPoint` on each card button and the HUD-dock intersection.

## 5. Verification

### 5.1 Automated checks

- **New/updated targeted tests:** `siteActions.test.js`, `constructionUi.test.js`, `industryUi.test.js`, `i18nCatalog.test.js`, `updateNotices.test.js`, `noGradients.test.js` — all passing after the final changes (see §6 for the exact counts).
- **Catalog:** `catalog-en.json` remains sorted and duplicate-free with 15,725 entries; every interface string extracted from the touched files is present; none of the new strings collides with the institution screens' text; the existing 15,707 entries were left in place.
- **Full suite / lint / build:** see §6.

### 5.2 Real-UI evidence

Frozen final build `assets/index-a7YwGCjx.js`, run against the isolated server on port 3022 (`analysis/emutopia-data`) with its own evidence game `emutopia-sites-evidence` (created, exercised and deleted; never `emutopia-playtest`). Every marker and region click was a real CDP mouse click at coordinates projected by the live MapLibre map (`window.__OH_MAP__.project` / `queryRenderedFeatures` for the region hit); the month advances were the real Timeline 1-month engine-only skips. **Report: [map-site-actions-ui/map-site-actions-ui-report.json](map-site-actions-ui/map-site-actions-ui-report.json) — `ok: true`, 64/64 assertions, 0 console errors, 0 AI requests. 19 screenshots (16 required + 3 supporting), ~15.5 MB.** Script: [map-site-actions-ui-shot.mjs](map-site-actions-ui-shot.mjs).

| Screenshot | What it shows |
| --- | --- |
| [map-site-popup-actions.png](map-site-actions-ui/map-site-popup-actions.png) | Turn zero: Cassowary Power's map card — Owner Emutopia, Status Active, **Type Power Plant**, Capacity 2, Region Queensland — with the **Site actions** row: Expand, Retool, Demolish. |
| [map-site-expand-prefilled.png](map-site-actions-ui/map-site-expand-prefilled.png) | After clicking Expand: card closed; Construction drawer opens on **Manage an existing site** at the top (0 px offset, scrollTop 501), Existing site = Cassowary Power, What to do = Expand, "Queue expansion". |
| [map-site-retool-prefilled.png](map-site-actions-ui/map-site-retool-prefilled.png) | After clicking Retool: action = Retool, 7 new-type options (selected Office / City), target capacity 2, "Queue retool". |
| [map-site-demolish-prefilled.png](map-site-actions-ui/map-site-demolish-prefilled.png) | After clicking Demolish: destructive warning "Demolition removes the site on the next tick. No refund.", cost/IC fields hidden, submit "Queue demolition". |
| [construction-site-search-grouped.png](map-site-actions-ui/construction-site-search-grouped.png) | After one real month skip (tick 1, 2016-01-31: 58 tokens, 32 Emutopia, 6 QLD): search `queensland` → "Showing 6 of 32 sites", one Queensland `<optgroup>` of 6 QLD ids, selected option "Cassowary Power — Power Plant · capacity 2", no region repeated in options. Turn-zero baseline recorded as `picker.turnZero`: 24 sites / QLD 4; groups after tick 1: NSW 4, NT 4, QLD 6, SA 5, TAS 4, VIC 4, WA 5. |
| [construction-site-search-empty.png](map-site-actions-ui/construction-site-search-empty.png) | Search `zzz` → "Showing 0 of 32 sites", "No sites match your search. Clear it to see every site.", select shows "No sites match your search", submit disabled; clearing restores 32. |
| [region-popup-construction.png](map-site-actions-ui/region-popup-construction.png) | Queensland's region card (Emutopia) with **Construction** above **Check in Rostra**. A foreign region (Canterbury – West Coast, Kiwiland) asserted to have no Construction button. |
| [region-construction-prefilled.png](map-site-actions-ui/region-construction-prefilled.png) | After clicking Construction: region card closed; drawer opens on **Start a construction project** at the top (0 px offset, scrollTop 973), Region = **Queensland (EMU-QLD)** with 7 owned-region options. |
| [map-foreign-site.png](map-site-actions-ui/map-foreign-site.png) | Kauri Sound Power (Kiwiland): normal card, no site actions, no status note. |
| [map-busy-site.png](map-site-actions-ui/map-busy-site.png) | Tasmanian Welfare after a demolition order was queued from its map card: busy note "Work or a change order is already under way on this site.", no buttons. |
| [map-destroyed-site.png](map-site-actions-ui/map-destroyed-site.png) | A destroyed bound site: no action buttons, no notes. |
| [map-occupied-site.png](map-site-actions-ui/map-occupied-site.png) | After seeding QLD controller = Kiwiland (sovereign Emutopia) and a real month skip to 2016-03-31: Cassowary Welfare shows **OCCUPIED** status and "Occupied by Kiwiland — this site can't be worked until it is liberated.", with no buttons. Occupied tokens were `emu-welfare-qld`, `emu-power-qld`, `emu-factory-qld` (office destroyed by the deterministic roll); the evidence opened the first. |
| [map-demolition-queued.png](map-site-actions-ui/map-demolition-queued.png), [events-demolition-from-map.png](map-site-actions-ui/events-demolition-from-map.png) | Demolition queued from the Tasmanian Welfare map card (`orderDemolition`), then a real Timeline 1-month skip to 2016-03-01: Events shows **Site demolished — Emutopia: Tasmanian Welfare demolished in EMU-TAS.**; the token is gone and the bound marker remains as destroyed. After queueing, the form reset to Expand, cleared its search and the site left the picker. |
| [map-site-phone-popup.png](map-site-actions-ui/map-site-phone-popup.png), [construction-phone-prefilled.png](map-site-actions-ui/construction-phone-prefilled.png), [region-construction-phone.png](map-site-actions-ui/region-construction-phone.png) | Phone 390×844: card 374/374 px wide, drawer 390/390, region card 374/374 → no horizontal overflow; buttons inside the card; sheet z-index 9998 above the HUD dock's 9997; `document.elementFromPoint` at each action's centre returned the button itself (Expand (77,741), Retool (195,741), Demolish (313,741)) and the region Construction centre hit its SPAN → `occluded: false`; phone drawer prefilled on Cassowary Power + Expand, "Queue expansion". |
| [update-notice-map-site-actions.png](map-site-actions-ui/update-notice-map-site-actions.png), [update-notice-map-site-actions-phone.png](map-site-actions-ui/update-notice-map-site-actions-phone.png) | The `2026-12-map-site-actions` minor notice: title "Work on your sites right from the map", 5 player lines, no overflow at 1424 px or 390 px. |

## 6. Final validation

- **Full suite:** `npm test` on final code — **9,226 tests, 9,222 pass, 0 fail** (2 skipped, 2 todo).
- **Targeted:** `siteActions.test.js` **12/12**; `constructionUi.test.js` **43/43**; `industryUi.test.js` **30/30**; `ledgerModern.test.js` **13/13**; engine + MapFacts **157/157**. Catalog (`i18nCatalog.test.js`), update notices, update notice ordering, and no-gradients tests are green.
- **Catalog:** 15,725 entries (+18 new strings/patterns over the previous 15,707), sorted and duplicate-free; every interface string extracted from the touched files is present; none of the new strings collides with the institution screens; no existing entry was pruned.
- **Build:** `npm run build` succeeds on the final code (frozen `dist/`, entry `assets/index-a7YwGCjx.js`, served on port 3022).
- **Lint:** ESLint clean (0 errors; only the pre-existing warnings in the touched legacy files) on every changed/new source, test and evidence-script file.
- **Real-UI evidence:** final frozen-build run as §5.2 — `ok: true`, **64/64 assertions**, **19 screenshots**, **0 console errors**, **0 AI requests**, phone `occluded: false`; evidence game deleted, `emutopia-playtest` active and fresh (1 January 2016, 0 ticks), server PID 61800 still listening on port 3022. Script and workspace mirror are hash-identical (`ABC12EC4…`).
- **Release:** branch `feat/map-site-actions` (stacked on `feat/war-economy`), commit "Add site actions to map and region cards, searchable site picker", tag **`v2.5.6-open-megalomania.7`** — pushed to `origin` with the branch.

## 7. Old saves and port 3000 cleanup

The player gave explicit permission: “you can nuke old saves/scenarios and anything that was on port 3000, we wont be revisiting those”. Before this slice's work, the live server data (`server/data`, the data directory behind port 3000) held exactly one old save and the built-in default scenario:

- **Removed:** `server/data/games/modern-day-session` — the old "Modern Day Session" save (`game.json`: country Singapore, 1 January 2016; `game-instance.json`: created 29 Dec 2026, played 3 times; ~0.12 MB of world/game files).
- **Reset:** `server/data/game-manifest.json` — was `{ "activeGameId": "modern-day-session", "order": ["modern-day-session"], "version": 2 }`; now `{ "activeGameId": "", "order": [], "version": 2 }`, and `server/data/games/` is empty. This is the shape `libraryStore.js` expects for "no games yet — nothing is created implicitly".
- **Kept on purpose:** `server/data/scenarios/default` (the built-in default scenario, 13 files, ~10.62 MB — the stock world and Modern Day base, not an old save), `server/data/stock` (~52 MB), `server/data/basemaps` and `basemaps-manifest.json`, `ai-secrets.json` (untouched), `agent/`, `logs/`, `mapeditor-documents/`, `mapeditor-manifest.json`, `scenario-manifest.json`. No other scenario uploads existed under `server/data/scenarios`.
- **Port 3000:** nothing was listening on port 3000 at the time of cleanup (the only game server was the isolated playtest instance on port 3022). No old server process was found to stop.
- **Isolated playtest data:** `analysis/emutopia-data` (outside the repo, behind port 3022) was not treated as a live save; it keeps the fresh `emutopia-playtest` game for the player and was never pointed at `server/data`.

There was no other old save or scenario file under `server/data` to remove.

## 8. Limits and what was not changed

- The site shortcuts cover **bound modern economy sites** (authored markers with an `economySite.tokenId`, or synthetic markers drawn from ledger tokens) in a scenario that defines `modern.buildable`. Cities, landmarks, narrative-only structures and non-buildable token types keep their existing cards unchanged.
- Demolish from the map still goes through the drawer's warning and **Queue demolition** confirmation; there is no one-click demolition and no native `confirm()` dialog.
- Availability is decided when the card is read; if a site becomes occupied/busy/destroyed while the card stays open, the card's live world state re-renders and the buttons/notes update, but an order already submitted remains an ordinary queued command validated by the engine on the next tick.
- The site picker search is plain substring matching over site/type/id/region name with AND across words; there is no fuzzy matching, accent folding beyond `toLocaleLowerCase`, or search across other countries' sites (the picker only lists the player's eligible sites).
- The region card always opens the **Start a construction project** form with the region prefilled; it does not preselect a site type or capacity.
- No economy/AI command bridge was added for typed free-text orders (the earlier answer about the game's AI not issuing ledger orders still stands); this slice is UI-only plus the notice/catalog/tests/evidence.
- The update notice is a minor card, not a themed major banner. No new gradient or purple styling was introduced.
