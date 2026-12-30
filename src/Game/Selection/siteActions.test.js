/*! Open Megalomania — fork: map-card site actions and region Construction shortcut tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/Selection/siteActions.test.js
//
// Covers the shortcuts added on the map:
//   1. resolveSiteActions (siteActions.js), the pure decision behind the
//      Expand / Retool / Demolish buttons on a site's map card: turn zero,
//      owned/foreign, occupied, busy/queued, destroyed and non-buildable sites;
//   2. the request bridge (GameUI/constructionOpen.js) that carries a site or
//      region request from a map card to main.jsx / the Construction drawer;
//   3. the source contracts of Features.jsx and Regions.jsx (the card shows the
//      buttons only when the pure helper allows them, closes itself, and opens
//      the drawer on the same site/action or region);
//   4. the player notice 2026-12-map-site-actions and its catalog lines.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import {
  SITE_ACTION_IDS,
  playerOwnsSite,
  resolveSiteActions,
  resolveSiteControl,
  siteCaptureJobsFor,
  siteChangeInProgress,
} from "./siteActions.js";
import {
  SITE_CHANGE_ACTIONS,
  onConstructionRequest,
  requestConstructionFocus,
} from "../GameUI/constructionOpen.js";
import { NOTICE_UPDATES } from "../GameUI/updates/notes.js";

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8");
const features = read("./Features.jsx");
const regions = read("./Regions.jsx");
const construction = read("../GameUI/construction.jsx");
const breakpoint = read("../GameUI/constructionOpen.js");
const catalog = JSON.parse(read("../../../public/lang/catalog-en.json"));
const catalogSet = new Set(catalog);

const definition = {
  modern: {
    buildable: [
      { id: "office", label: "Office / City" },
      { id: "welfare", label: "Welfare Site" },
      { id: "power", label: "Power Plant" },
    ],
  },
};
const SITE = {
  id: "marker-site-emu-power-qld",
  name: "Cassowary Power",
  kind: "power plant",
  ownerCode: "Emutopia",
  status: "active",
  regionId: "EMU-QLD",
  economySite: { tokenId: "emu-power-qld", type: "power", capacity: 2, label: "Cassowary Power" },
};
const emptyEconomy = () => ({
  tokens: {
    "emu-power-qld": {
      owner: "Emutopia",
      type: "power",
      label: "Cassowary Power",
      region: "EMU-QLD",
      capacity: 2,
      status: "active",
    },
  },
  modern: { constructions: {}, pendingOrders: [] },
});
// The raw scenario shape: world.economyDefinition carries no modern.buildable;
// buildability is the token type's construction recipe (as summary.js derives).
const rawDefinition = {
  tokens: {
    types: [
      { id: "office", label: "Office / City", construction: { icDaysPerCapacity: 1000 } },
      { id: "welfare", label: "Welfare / Services", construction: { icDaysPerCapacity: 1000 } },
      { id: "power", label: "Power Plant", construction: { icDaysPerCapacity: 500 } },
      { id: "legacy", label: "Legacy Token", construction: { icDaysPerCapacity: 0 } },
      { id: "landmark", label: "Landmark" },
    ],
  },
  modern: { workDaysPerTick: 30 },
};
const resolve = (overrides = {}) => resolveSiteActions({
  marker: SITE,
  economy: null,
  definition,
  player: "Emutopia",
  world: null,
  ...overrides,
});

test("a non-site marker offers no site actions", () => {
  assert.equal(resolveSiteActions({ marker: { id: "marker-port", name: "Port", kind: "port" }, definition, player: "Emutopia" }), null);
  assert.equal(resolveSiteActions({ marker: { ...SITE, economySite: {} }, definition, player: "Emutopia" }), null);
  assert.equal(resolveSiteActions({ marker: null, definition, player: "Emutopia" }), null);
});

test("turn zero: an owned active site can be expanded, retooled or demolished before the first tick", () => {
  const state = resolve();
  assert.equal(state.siteId, "emu-power-qld");
  assert.equal(state.label, "Cassowary Power");
  assert.equal(state.typeId, "power");
  assert.equal(state.owner, "Emutopia");
  assert.equal(state.owned, true);
  assert.equal(state.occupied, false);
  assert.equal(state.available, true);
  assert.equal(state.reason, "");
  assert.equal(state.retoolable, true);
  assert.deepEqual(state.actions, ["expand", "retool", "demolish"]);
  assert.deepEqual(SITE_ACTION_IDS, ["expand", "retool", "demolish"]);
  // Other countries and a game with no player country get no buttons.
  assert.equal(resolve({ player: "Kiwiland" }).reason, "foreign");
  assert.deepEqual(resolve({ player: "Kiwiland" }).actions, []);
  assert.equal(resolve({ player: "" }).reason, "no-player");
  assert.deepEqual(resolve({ player: "" }).actions, []);
  // A marker already destroyed is not offered, even before the ledger exists.
  assert.equal(resolve({ marker: { ...SITE, status: "destroyed" } }).reason, "destroyed");
  assert.deepEqual(resolve({ marker: { ...SITE, status: "destroyed" } }).actions, []);
});

test("the live ledger decides ownership, occupation, destruction and availability", () => {
  // Owned and active.
  const owned = resolve({ economy: emptyEconomy() });
  assert.equal(owned.available, true);
  assert.deepEqual(owned.actions, ["expand", "retool", "demolish"]);
  // Captured by another country.
  const foreignEconomy = emptyEconomy();
  foreignEconomy.tokens["emu-power-qld"].owner = "Kiwiland";
  assert.equal(resolve({ economy: foreignEconomy }).reason, "foreign");
  assert.deepEqual(resolve({ economy: foreignEconomy }).actions, []);
  // Occupied by an enemy while the legal owner stays the player.
  const occupiedEconomy = emptyEconomy();
  occupiedEconomy.tokens["emu-power-qld"].occupiedBy = "Kiwiland";
  const occupied = resolve({ economy: occupiedEconomy });
  assert.equal(occupied.occupied, true);
  assert.equal(occupied.occupiedBy, "Kiwiland");
  assert.equal(occupied.owned, true);
  assert.equal(occupied.available, false);
  assert.equal(occupied.reason, "occupied");
  assert.deepEqual(occupied.actions, []);
  // A foreign, occupied site still reads as foreign first (occupied is reported too).
  const foreignOccupied = emptyEconomy();
  foreignOccupied.tokens["emu-power-qld"].owner = "Kiwiland";
  foreignOccupied.tokens["emu-power-qld"].occupiedBy = "Kaguland";
  assert.equal(resolve({ economy: foreignOccupied }).reason, "foreign");
  assert.equal(resolve({ economy: foreignOccupied }).occupied, true);
  // A token missing from a live ledger is a destroyed site, even if the marker
  // is still drawn and its old status says active.
  const gone = emptyEconomy();
  delete gone.tokens["emu-power-qld"];
  assert.equal(resolve({ economy: gone }).reason, "destroyed");
  assert.deepEqual(resolve({ economy: gone }).actions, []);
  // A marker already marked destroyed stays unavailable even with a token.
  assert.equal(resolve({ economy: emptyEconomy(), marker: { ...SITE, status: "destroyed" } }).reason, "destroyed");
});

test("a site type with no construction recipe offers no change actions", () => {
  const state = resolve({ definition: { modern: { buildable: [{ id: "office", label: "Office / City" }] } } });
  assert.equal(state.reason, "not-buildable");
  assert.deepEqual(state.actions, []);
  // With only the site's own type buildable, Expand/Demolish stay and Retool is dropped.
  assert.equal(resolve({ definition: { modern: { buildable: [{ id: "power", label: "Power Plant" }] } } }).retoolable, false);
  assert.deepEqual(resolve({ definition: { modern: { buildable: [{ id: "power", label: "Power Plant" }] } } }).actions, ["expand", "demolish"]);
});

test("a raw world definition derives buildable types from its construction recipes", () => {
  // Raw world.economyDefinition has no modern.buildable (the ledger projection
  // builds that list). The map card passes the raw definition, so the helper
  // must find the recipe on the token type itself or every site would read as
  // not-buildable and show no buttons.
  assert.equal(rawDefinition.modern.buildable, undefined);
  const state = resolve({ definition: rawDefinition });
  assert.equal(state.available, true);
  assert.deepEqual(state.actions, ["expand", "retool", "demolish"]);
  assert.equal(state.reason, "");
  // A type with no positive construction recipe is not buildable.
  const legacy = resolve({
    definition: rawDefinition,
    marker: { ...SITE, economySite: { tokenId: "emu-power-qld", type: "legacy" } },
  });
  assert.equal(legacy.reason, "not-buildable");
  assert.deepEqual(legacy.actions, []);
  // Only a power recipe is buildable: Retool is dropped for a power site.
  const powerOnly = resolve({
    definition: { tokens: { types: [{ id: "power", construction: { icDaysPerCapacity: 500 } }] }, modern: {} },
  });
  assert.equal(powerOnly.retoolable, false);
  assert.deepEqual(powerOnly.actions, ["expand", "demolish"]);
  // A projected definition (modern.buildable present) still takes precedence.
  const projected = resolve({
    definition: { modern: { buildable: [{ id: "power" }] }, tokens: { types: [{ id: "office", construction: { icDaysPerCapacity: 1 } }] } },
  });
  assert.deepEqual(projected.actions, ["expand", "demolish"]);
});

test("a site already under work or with a queued change is busy, not offered again", () => {
  // The token carries an in-progress construction.
  const tokenBusy = emptyEconomy();
  tokenBusy.tokens["emu-power-qld"].construction = { kind: "expand", ticksRemaining: 2 };
  assert.equal(resolve({ economy: tokenBusy }).reason, "busy");
  assert.equal(siteChangeInProgress("emu-power-qld", { token: tokenBusy.tokens["emu-power-qld"], economy: tokenBusy }), true);
  // A saved expand/retool project targets the token; a build project does not.
  const projectBusy = emptyEconomy();
  projectBusy.modern.constructions = { "expand-emu-power-qld": { kind: "expand", tokenId: "emu-power-qld" } };
  assert.equal(resolve({ economy: projectBusy }).reason, "busy");
  const buildProject = emptyEconomy();
  buildProject.modern.constructions = { "build-1": { kind: "build", tokenId: "", region: "EMU-QLD", tokenType: "office" } };
  assert.equal(resolve({ economy: buildProject }).available, true);
  // A queued expansion, retool or demolition order targets the token.
  for (const type of ["orderExpansion", "orderRetool", "orderDemolition"]) {
    const queued = emptyEconomy();
    queued.modern.pendingOrders = [{ type, polity: "Emutopia", tokenId: "emu-power-qld" }];
    assert.equal(resolve({ economy: queued }).reason, "busy", `${type} marks the site busy`);
  }
  // Orders for other sites, production lines or tax do not block it.
  const otherOrders = emptyEconomy();
  otherOrders.modern.pendingOrders = [
    { type: "orderDemolition", polity: "Emutopia", tokenId: "emu-welfare-tas" },
    { type: "setLine", polity: "Emutopia", lineId: "line-1", ic: 4 },
    { type: "setPolicy", polity: "Emutopia", taxRate: 0.3 },
  ];
  otherOrders.modern.constructions = { "expand-emu-welfare-tas": { kind: "expand", tokenId: "emu-welfare-tas" } };
  assert.equal(resolve({ economy: otherOrders }).available, true);
  // Clearing the queue makes it available again.
  const cleared = emptyEconomy();
  assert.equal(resolve({ economy: cleared }).available, true);
});

test("the player's aliases and codes match their own sites through the world registry", () => {
  const world = { polityOverrides: { Emutopia: { name: "Emutopia", code: "EMU", aliases: ["Emu"] } } };
  assert.equal(playerOwnsSite("Emutopia", "Emutopia"), true);
  assert.equal(playerOwnsSite("emutopia", "Emutopia"), true);
  assert.equal(playerOwnsSite("Emu", "Emutopia", world), true);
  assert.equal(playerOwnsSite("EMU", "Emutopia", world), true);
  assert.equal(playerOwnsSite("Emutopia", "EMU", world), true);
  assert.equal(playerOwnsSite("Kiwiland", "Emutopia", world), false);
  assert.equal(playerOwnsSite("", "Emutopia", world), false);
  assert.equal(playerOwnsSite("Emutopia", "", world), false);
  const token = emptyEconomy();
  token.tokens["emu-power-qld"].owner = "Emu";
  assert.equal(resolve({ economy: token, world }).available, true);
});

test("requestConstructionFocus carries a clean site or region request to listeners once", () => {
  const seen = [];
  const off = onConstructionRequest((request) => seen.push(request));
  try {
    const first = requestConstructionFocus({ siteId: "  emu-power-qld  ", action: "retool", regionId: "EMU-QLD" });
    assert.ok(first);
    assert.equal(first.siteId, "emu-power-qld");
    assert.equal(first.action, "retool");
    assert.equal(first.regionId, "EMU-QLD");
    assert.equal(seen.length, 1);
    assert.equal(seen[0].nonce, first.nonce);
    // A region-only request has no site/action; its region is trimmed.
    const second = requestConstructionFocus({ regionId: "  EMU-QLD " });
    assert.equal(second.siteId, "");
    assert.equal(second.action, "");
    assert.equal(second.regionId, "EMU-QLD");
    assert.ok(second.nonce > first.nonce, "each request gets a fresh nonce so the drawer applies it again");
    assert.equal(seen.length, 2);
    // Unknown actions are dropped (the drawer falls back to Expand); a site
    // with no action still opens on the site.
    assert.equal(requestConstructionFocus({ siteId: "s1", action: "nuke" }).action, "");
    assert.equal(seen.length, 3);
    // No target means no request and no listener call.
    assert.equal(requestConstructionFocus({}), null);
    assert.equal(requestConstructionFocus({ siteId: "   ", regionId: "" }), null);
    assert.equal(requestConstructionFocus(null), null);
    assert.equal(seen.length, 3);
    // The same clean request reaches every listener.
    const other = [];
    const offOther = onConstructionRequest((request) => other.push(request));
    const third = requestConstructionFocus({ siteId: "s2", action: "demolish" });
    assert.equal(other.length, 1);
    assert.equal(other[0].nonce, third.nonce);
    assert.equal(seen.length, 4);
    offOther();
    requestConstructionFocus({ siteId: "s3", action: "expand" });
    assert.equal(other.length, 1, "unsubscribed listener stops receiving requests");
    assert.equal(seen.length, 5);
  } finally {
    off();
  }
  assert.deepEqual([...SITE_CHANGE_ACTIONS], ["expand", "retool", "demolish"]);
  // A non-function listener is ignored.
  assert.equal(typeof onConstructionRequest(null), "function");
});

test("a site's map card shows the helper's actions, closes itself and focuses the drawer", () => {
  // Imports and the pure call: the card never decides availability inline.
  assert.match(features, /import \{ resolveSiteActions \} from "\.\/siteActions\.js";/);
  assert.match(features, /import \{ requestConstructionFocus \} from "\.\.\/GameUI\/constructionOpen\.js";/);
  assert.match(features, /const playerCountry = useRuntimeState\("game", \(game\) => String\(game\?\.country \|\| ""\)\);/);
  assert.match(features, /const siteActions = resolveSiteActions\(\{\s*marker: liveMarker,\s*economy,\s*definition: economyDefinition,\s*player: playerCountry \|\| getPlayerCode\(\),\s*world: getWorldStateSnapshot\(\),\s*\}\);/);
  assert.match(features, /const siteOccupied = siteActions\?\.occupied === true;/);
  // Status pill and Status row say Occupied while a bound site is occupied.
  assert.match(features, /const statusLabel = siteOccupied \? "Occupied" : statusMeta\.label;/);
  assert.match(features, /const statusColor = siteOccupied \? "#fbbf24" : statusMeta\.color;/);
  assert.match(features, /border: `1px solid \$\{statusColor\}55`/);
  assert.match(features, /<DetailRow label="Status" value=\{statusLabel\} \/>/);
  // A phone bottom sheet sits above the HUD dock (9997), below Search (9999)
  // and the full-screen drawers (10040), so its buttons are never under an icon.
  assert.match(features, /zIndex: asSheet \? 9998 : 21,/);
  // The Type row prefers the definition's type label ("Power Plant"); the
  // authored binding's label is the site's own name ("Cassowary Power").
  assert.match(features, /const bindingType = economyBinding\s+\? \(economyType\?\.label \|\| economyBinding\.label \|\| economyBinding\.type \|\| ""\)\s+: "";/);
  // Only available actions render, as real buttons in a labelled site-actions row.
  assert.match(features, /\{siteActions && siteActions\.available \? \(\s*<div data-feature-site-actions=""/);
  assert.match(features, /\{siteActions\.actions\.map\(\(action\) => \(/);
  assert.match(features, /data-feature-site-action=\{action\}/);
  assert.match(features, /type="button"[\s\S]{0,120}data-feature-site-action=\{action\}/);
  assert.match(features, /action === "expand" \? "Expand" : action === "retool" \? "Retool" : "Demolish"/);
  assert.match(features, /Site actions/);
  assert.doesNotMatch(features, /gradient/i);
  // A click asks main.jsx to open Construction on that site and action, then closes the card.
  assert.match(features, /const openSiteAction = \(action\) => \{\s*if \(!siteActions\?\.available\) return;\s*const request = requestConstructionFocus\(\{ siteId: siteActions\.siteId, action \}\);\s*if \(request\) _dismiss\?\.\(\);/);
  assert.match(features, /onClick=\{\(\) => openSiteAction\(action\)\}/);
  // Occupied and busy sites explain themselves instead of showing dead buttons.
  assert.match(features, /\{siteActions && siteActions\.owned && siteActions\.reason === "occupied" \? \(\s*<div data-feature-site-note="occupied" role="status"/);
  assert.match(features, /Occupied by \$\{siteActions\.occupiedBy \|\| "another power"\} — this site can't be worked until it is liberated\./);
  assert.match(features, /\{siteActions && siteActions\.owned && siteActions\.reason === "busy" \? \(\s*<div data-feature-site-note="busy" role="status"/);
  assert.match(features, /Work or a change order is already under way on this site\./);
});

test("an owned region's card has a Construction button that opens the drawer on that region", () => {
  assert.match(regions, /import \{ requestConstructionFocus \} from "\.\.\/GameUI\/constructionOpen\.js";/);
  // Shown only when the player controls the region; hidden on foreign and occupied ground.
  assert.match(regions, /\{isOwnCountry && regionId && \(\s*<button\s*type="button"\s*className="oh-tap-row"\s*data-region-construction=\{regionId \|\| ""\}/);
  assert.match(regions, /title="Open Construction for this region"/);
  assert.match(regions, /if \(requestConstructionFocus\(\{ regionId \}\)\) _dismiss\?\.\(\);/);
  assert.match(regions, /<ConstructionGlyph \/>\s*<span>Construction<\/span>/);
  assert.match(regions, /const constructionButtonStyle = \{/);
  assert.match(regions, /zIndex: asSheet \? 9998 : 20,/);
  assert.doesNotMatch(regions, /gradient/i);
  // The button sits before the Rostra button and does not depend on social media.
  assert.ok(regions.indexOf("data-region-construction") < regions.indexOf("Check in Rostra"));
  assert.ok(regions.indexOf("{isOwnCountry && regionId && (") < regions.indexOf("isActiveFeatureEnabled(\"socialMedia\")"));
});

test("main.jsx and the Construction drawer consume the request once and scroll to the target section", () => {
  const main = read("../GameUI/main.jsx");
  assert.match(main, /import \{ onConstructionRequest \} from "\.\/constructionOpen\.js";/);
  assert.match(main, /const \[constructionRequest, setConstructionRequest\] = useState\(null\);/);
  assert.match(main, /useEffect\(\(\) => onConstructionRequest\(\(request\) => \{\s*setConstructionRequest\(request\);\s*setShouldLoadConstruction\(true\);\s*setIsWarRoomOpen\(false\);\s*setIsCountryOpen\(false\);\s*setIsAdvisorOpen\(false\);\s*setIsLedgerOpen\(false\);\s*setIsIndustryOpen\(false\);\s*setIsConstructionOpen\(true\);\s*\}\)\, \[\]\);/);
  assert.match(main, /request=\{constructionRequest\}/);
  assert.match(construction, /if \(appliedRequestRef\.current === nonce\) return;\s*appliedRequestRef\.current = nonce;/);
  assert.match(construction, /scrollIntoView\(\{ block: "start" \}\)/);
  assert.equal(breakpoint.includes("window.dispatchEvent"), false);
});

test("the map-site-actions notice sits just below the newest minor notice and tells players what changed", () => {
  const notice = NOTICE_UPDATES.find((update) => update.id === "2026-12-map-site-actions");
  assert.ok(notice, "the notice entry exists");
  assert.deepEqual(
    NOTICE_UPDATES.slice(0, NOTICE_UPDATES.indexOf(notice)).map((update) => update.id),
    ["2026-12-windows-desktop", "2026-12-ai-command", "2026-12-captures-and-control", "2026-12-operations-and-supply", "2026-12-fronts-off-and-fleets", "2026-12-cassowary-rebels", "2026-12-map-orders-and-countries", "2026-12-country-economy-ledger"],
    "only the newer captures-and-control, fronts-off-and-fleets, Cassowary Rebels, map-orders-and-countries and country-economy-ledger notices sit above it",
  );
  assert.equal(notice.kind, "minor");
  assert.equal(notice.date, "2026-12-30");
  assert.equal(notice.channel, "beta");
  assert.equal(notice.banners.length, 1);
  const [banner] = notice.banners;
  assert.equal(banner.title, "Work on your sites right from the map");
  assert.equal(Object.hasOwn(banner, "theme"), false, "a minor update gets the plain card");
  assert.equal(Object.hasOwn(banner, "sections"), false, "a minor card has plain lines, not major sections");
  assert.ok(Array.isArray(banner.items));
  assert.ok(banner.items.length >= 3 && banner.items.length <= 6, "a minor notice carries 3 to 6 player lines");
  assert.equal(banner.items.length, 5);
  const text = [banner.title, ...banner.items].join("\n");
  // What is true: map-card Expand/Retool/Demolish, the prefilled drawer, the
  // region card's Construction button, searchable/grouped site list and the
  // occupied/busy explanations.
  assert.match(text, /site you own on the map/i);
  assert.match(text, /Expand, Retool and Demolish buttons on its card/i);
  assert.match(text, /already set to that site and action/i);
  assert.match(text, /Demolish still asks you to confirm the order/i);
  assert.match(text, /Own regions now have a Construction button on their card/i);
  assert.match(text, /region chosen for a new project/i);
  assert.match(text, /searched by site, type or region/i);
  assert.match(text, /grouped by region/i);
  assert.match(text, /count of the sites shown/i);
  assert.match(text, /occupied site says who holds it/i);
  assert.match(text, /already being changed or queued/i);
  assert.match(text, /instead of showing the buttons/i);
  // No internal names, ids, file names or claims of editing.
  assert.doesNotMatch(text, /economyDefinition|economyOf|projectLedger|construction\.jsx|siteActions|gameState|world\.economy|pendingOrders|orderDemolition|requestConstructionFocus|src\/|\.jsx|\.js|2026-12-map-site-actions/i);
  for (const line of [banner.title, ...banner.items]) assert.ok(catalogSet.has(line), `catalog-en.json is missing the notice line: ${line}`);
});

// ---- Stage 3: control rights on the site card, region control, captures ------

// A small Stage 3 world: New South Wales is contested (Canberra held by
// Kiwiland, Sydney by Emutopia); Queensland is fully controlled by Kiwiland
// while its nominal sovereign stays Emutopia.
const controlWorld = () => ({
  currentDate: "2026-12-31",
  keySettlements: {
    "EMU-NSW": [
      { id: "key-canberra", name: "Canberra", regionId: "EMU-NSW", kind: "city", ownerCode: "Emutopia", administrative: true, controller: "Kiwiland", controllerSince: "2026-12-30" },
      { id: "key-sydney", name: "Sydney", regionId: "EMU-NSW", kind: "city", ownerCode: "Emutopia", controller: "Emutopia" },
    ],
    "EMU-QLD": [
      { id: "key-brisbane", name: "Brisbane", regionId: "EMU-QLD", kind: "city", ownerCode: "Emutopia", administrative: true, controller: "Kiwiland" },
    ],
  },
  regionOwnershipOverrides: { "EMU-QLD": "Kiwiland" },
  regionSovereigntyOverrides: { "EMU-QLD": "Emutopia" },
});
const capturedMarker = (overrides = {}) => ({
  ...SITE,
  regionId: "EMU-QLD",
  ownerCode: "Emutopia",
  sovereignOwner: "Emutopia",
  controller: "Kiwiland",
  capturedBy: "Kiwiland",
  ...overrides,
});

test("Stage 3: a captured site belongs to its controller, not its nominal sovereign, and works for them", () => {
  const world = controlWorld();
  // Captured by Kiwiland from Emutopia: the Kiwiland player can work it, the
  // Emutopian sovereign cannot, and the card can name both.
  const marker = capturedMarker();
  // The old occupancy marker on the ledger ("occupiedBy: Kiwiland") describes
  // the captor, not a third party: the captor's site is at work, not idle.
  const economy = emptyEconomy();
  economy.tokens["emu-power-qld"].owner = "Kiwiland";
  economy.tokens["emu-power-qld"].occupiedBy = "Kiwiland";
  const forKiwiland = resolve({ marker, world, player: "Kiwiland", economy });
  assert.equal(forKiwiland.owned, true, "owned means the player is the controller");
  assert.equal(forKiwiland.available, true);
  assert.deepEqual(forKiwiland.actions, ["expand", "retool", "demolish"]);
  assert.equal(forKiwiland.occupied, false, "the captor's own site is not occupied");
  assert.equal(forKiwiland.occupiedBy, "");
  assert.equal(forKiwiland.sovereign, "Emutopia");
  assert.equal(forKiwiland.controller, "Kiwiland");
  assert.equal(forKiwiland.regionId, "EMU-QLD");
  assert.equal(forKiwiland.regionContested, false);

  // Before the ledger reconciliation the token may still name the old owner;
  // the marker controller (or region control) still decides who works it.
  const unreconciled = emptyEconomy();
  unreconciled.tokens["emu-power-qld"].owner = "Emutopia";
  const byMarker = resolve({ marker, world, player: "Kiwiland", economy: unreconciled });
  assert.equal(byMarker.owned, true, "marker controller wins over the unreconciled token owner");
  assert.equal(byMarker.available, true);
  assert.equal(byMarker.sovereign, "Emutopia");
  assert.equal(byMarker.controller, "Kiwiland");

  // The old sovereign loses the site's actions while it is held by Kiwiland.
  const forEmutopia = resolve({ marker, world, player: "Emutopia", economy });
  assert.equal(forEmutopia.owned, false);
  assert.equal(forEmutopia.reason, "foreign");
  assert.deepEqual(forEmutopia.actions, []);
  assert.equal(forEmutopia.sovereign, "Emutopia", "sovereignty is preserved on the card");
  assert.equal(forEmutopia.controller, "Kiwiland");

  // With no marker controller, a full region control by Kiwiland still makes
  // Kiwiland the site's controller (all sites follow full control).
  const plain = { ...SITE, regionId: "EMU-QLD", ownerCode: "Emutopia" };
  const byRegion = resolve({ marker: plain, world, player: "Kiwiland", economy: null });
  assert.equal(byRegion.controller, "Kiwiland");
  assert.equal(byRegion.owned, true);
  assert.equal(byRegion.available, true);

  // A genuine third-party occupier (not the controller) still leaves the site
  // idle for the controller, as before.
  const thirdParty = emptyEconomy();
  thirdParty.tokens["emu-power-qld"].owner = "Kiwiland";
  thirdParty.tokens["emu-power-qld"].occupiedBy = "Kaguland";
  const blocked = resolve({ marker, world, player: "Kiwiland", economy: thirdParty });
  assert.equal(blocked.owned, true);
  assert.equal(blocked.occupied, true);
  assert.equal(blocked.occupiedBy, "Kaguland");
  assert.equal(blocked.reason, "occupied");
  assert.deepEqual(blocked.actions, []);
});

test("Stage 3: a site captured inside a contested region works for its captor, and the region reports contested", () => {
  const world = controlWorld();
  // A site in contested New South Wales, held by Emutopia (bound to Sydney).
  const marker = capturedMarker({ regionId: "EMU-NSW", controller: "Emutopia", capturedBy: "Emutopia" });
  const economy = emptyEconomy();
  economy.tokens["emu-power-qld"].owner = "Emutopia";
  const mine = resolve({ marker, world, player: "Emutopia", economy });
  assert.equal(mine.owned, true, "each side keeps the sites it holds in a contested region");
  assert.equal(mine.available, true);
  assert.equal(mine.regionContested, true);
  assert.equal(mine.regionController, "");
  assert.equal(mine.controller, "Emutopia");
  assert.equal(mine.sovereign, "Emutopia");
  // A marker captured by Kiwiland inside the same contested region belongs to Kiwiland.
  const theirs = resolvedContestedEnemy(world, economy);
  assert.equal(theirs.owned, false);
  assert.equal(theirs.reason, "foreign");
  assert.equal(theirs.controller, "Kiwiland");
});

// Kiwiland's site in contested New South Wales (a separate helper so the main
// test reads cleanly).
function resolvedContestedEnemy(world, economy) {
  return resolve({
    marker: capturedMarker({ regionId: "EMU-NSW", controller: "Kiwiland", capturedBy: "Kiwiland" }),
    world,
    player: "Emutopia",
    economy,
  });
}

test("resolveSiteControl names the sovereign, the controller, the contested key holders and the region state", () => {
  const world = controlWorld();
  // Contested region: no single controller; each key settlement and its holder.
  const contested = resolveSiteControl({
    world,
    marker: { id: "marker-port-sydney", name: "Port Jackson", kind: "port", ownerCode: "Emutopia", regionId: "EMU-NSW" },
  });
  assert.equal(contested.regionId, "EMU-NSW");
  assert.equal(contested.contested, true);
  assert.equal(contested.controlled, false);
  assert.equal(contested.hasControl, true);
  assert.equal(contested.sovereign, "Emutopia");
  assert.equal(contested.regionController, "");
  assert.deepEqual(contested.keys.map((key) => [key.id, key.name, key.controller, key.administrative]), [
    ["key-canberra", "Canberra", "Kiwiland", true],
    ["key-sydney", "Sydney", "Emutopia", false],
  ]);
  assert.equal(contested.keyHolders["key-canberra"], "Kiwiland");

  // Controlled region: Kiwiland holds every key while Emutopia stays sovereign.
  const controlled = resolveSiteControl({
    world,
    marker: { id: "marker-port-darwin", name: "Port of Darwin", kind: "port", ownerCode: "Emutopia", regionId: "EMU-QLD" },
  });
  assert.equal(controlled.contested, false);
  assert.equal(controlled.controlled, true);
  assert.equal(controlled.sovereign, "Emutopia");
  assert.equal(controlled.controller, "Kiwiland", "region control decides a marker with no controller of its own");
  assert.equal(controlled.regionController, "Kiwiland");
  assert.equal(controlled.sovereignty, "Emutopia");
  assert.deepEqual(controlled.keys.map((key) => [key.name, key.controller]), [["Brisbane", "Kiwiland"]]);

  // A marker's own controller wins over the region controller (a captured
  // enclave in a region held by the other side).
  const enclave = resolveSiteControl({
    world,
    marker: { id: "marker-site-emu-power-qld", name: "Cassowary Power", ownerCode: "Emutopia", regionId: "EMU-QLD", controller: "Emutopia", sovereignOwner: "Emutopia" },
  });
  assert.equal(enclave.controller, "Emutopia");
  assert.equal(enclave.sovereign, "Emutopia");
  assert.equal(enclave.contested, false, "region control is still Kiwiland's; the site is an enclave");
  assert.equal(enclave.regionController, "Kiwiland");

  // No world / old save: no control block data for a plain marker; a site
  // result (resolveSiteActions) still supplies sovereign/controller.
  const oldSave = resolveSiteControl({ world: null, marker: { id: "m", name: "Port", kind: "port", ownerCode: "Emutopia", regionId: "EMU-QLD" } });
  assert.equal(oldSave.hasControl, false);
  assert.equal(oldSave.contested, false);
  assert.deepEqual(oldSave.keys, []);
  const site = resolve({ marker: capturedMarker(), world, player: "Kiwiland" });
  const fromSite = resolveSiteControl({ world, marker: capturedMarker(), site });
  assert.equal(fromSite.sovereign, "Emutopia");
  assert.equal(fromSite.controller, "Kiwiland");
  assert.equal(fromSite.hasControl, true);
});

test("siteCaptureJobsFor reads a running job by marker id or token id, with progress, allowance and paused reason", () => {
  const world = controlWorld();
  world.siteCaptures = [
    {
      id: "cap-marker-site-emu-power-qld-unit-1",
      targetId: "marker-site-emu-power-qld",
      targetKind: "site",
      siteKind: "economy",
      siteName: "Cassowary Power",
      regionId: "EMU-QLD",
      captor: "Kiwiland",
      byUnitId: "unit-1",
      explicit: false,
      startedAt: "2026-12-30",
      progressHours: 36,
      paused: "garrison",
      pausedBy: ["garrison-qld"],
      requiredHours: 72,
    },
    {
      id: "cap-emu-port-sydney-unit-2",
      targetId: "emu-port-sydney",
      targetKind: "site",
      siteKind: "port",
      siteName: "Port Jackson",
      regionId: "EMU-NSW",
      captor: "Emutopia",
      byUnitId: "unit-2",
      explicit: true,
      progressHours: 12,
      paused: "",
      pausedBy: [],
      requiredHours: 48,
    },
    {
      id: "cap-other",
      targetId: "marker-other-site",
      siteName: "Elsewhere",
      captor: "Kaguland",
      progressHours: 60,
      paused: "",
    },
  ];
  // By marker id, paused by a garrison: progress is kept, 3-day allowance shown.
  const paused = siteCaptureJobsFor(world, { markerId: "marker-site-emu-power-qld" })[0];
  assert.equal(paused.id, "cap-marker-site-emu-power-qld-unit-1");
  assert.equal(paused.captor, "Kiwiland");
  assert.equal(paused.explicit, false);
  assert.equal(paused.paused, "garrison");
  assert.deepEqual(paused.pausedBy, ["garrison-qld"]);
  assert.equal(paused.progressHours, 36);
  assert.equal(paused.requiredHours, 72);
  assert.equal(paused.progressDays, 1.5);
  assert.equal(paused.requiredDays, 3);
  // By bound economy token id too.
  const byToken = siteCaptureJobsFor(world, { markerId: "marker-other-id", tokenId: "emu-port-sydney" });
  assert.equal(byToken.length, 1);
  assert.equal(byToken[0].targetId, "emu-port-sydney");
  assert.equal(byToken[0].paused, "");
  assert.equal(byToken[0].requiredHours, 48);
  assert.equal(byToken[0].explicit, true);
  // Unrelated jobs are ignored; missing ids/world/captures return [].
  assert.equal(siteCaptureJobsFor(world, { markerId: "marker-unknown" }).length, 0);
  assert.equal(siteCaptureJobsFor(world, {}).length, 0);
  assert.equal(siteCaptureJobsFor(null, { markerId: "marker-site-emu-power-qld" }).length, 0);
  assert.equal(siteCaptureJobsFor({}, { markerId: "x" }).length, 0);
  // A job without a stored allowance falls back to 72 h while paused and 48 h
  // when running; an explicit job wins over an auto job on the same target.
  const twoJobs = {
    siteCaptures: [
      { id: "auto", targetId: "marker-x", explicit: false, progressHours: 40, paused: "denial" },
      { id: "explicit", targetId: "marker-x", explicit: true, progressHours: 10, paused: "" },
    ],
  };
  const jobs = siteCaptureJobsFor(twoJobs, { markerId: "marker-x" });
  assert.deepEqual(jobs.map((job) => job.id), ["explicit", "auto"]);
  assert.equal(jobs[0].requiredHours, 48);
  assert.equal(jobs[1].requiredHours, 72);
  assert.equal(jobs[1].progressDays, 1.7);
});

test("Stage 3: the site card shows Sovereign vs Controller, control state, capture progress and controller-gated actions", () => {
  // Pure helpers feed the card; it never decides control or capture state itself.
  assert.match(features, /import \{ resolveSiteActions \} from "\.\/siteActions\.js";/);
  assert.match(features, /import \{ playerOwnsSite, resolveSiteControl, siteCaptureJobsFor \} from "\.\/siteActions\.js";/);
  assert.match(features, /import \{ findCapturableSite \} from "\.\.\/\.\.\/runtime\/regionControl\.js";/);
  assert.match(features, /import \{ CAPTURE_PAUSE_TEXT, captureStatusLabel \} from "\.\.\/Map\/operationalMapFeatures\.js";/);
  assert.match(features, /const siteControl = resolveSiteControl\(\{ world: controlWorld, marker: liveMarker, site: siteActions \}\);/);
  assert.match(features, /const captureJob = liveMarker && controlWorld\s*\? siteCaptureJobsFor\(controlWorld, \{\s*markerId: liveMarker\.id,\s*tokenId: liveMarker\.economySite\?\.tokenId \|\| controlSite\?\.tokenId \|\| "",\s*\}\)\[0\] \?\? null\s*: null;/);
  // Sovereign and Controller rows replace the single Owner row when control is known.
  assert.match(features, /\{siteControl\.hasControl && \(siteControl\.sovereign \|\| siteControl\.controller\) \? \(/);
  assert.match(features, /<DetailRow label="Sovereign" value=\{sovereignName \|\| siteControl\.sovereign\} \/>/);
  assert.match(features, /<DetailRow label="Controller" value=\{controllerName \|\| siteControl\.controller\} \/>/);
  assert.match(features, /\) : ownerName \? <DetailRow label="Owner" value=\{ownerName\} \/> : null\}/);
  // Control block: contested with key holders, controlled region, or site held.
  assert.match(features, /data-feature-control=""/);
  assert.match(features, /data-feature-control-state=\{siteControl\.contested \? "contested" : "controlled"\}/);
  assert.match(features, /data-feature-control-summary=""/);
  assert.match(features, /data-feature-control-key=\{key\.id \|\| ""\}/);
  assert.match(features, /Region contested/);
  // Stage 3 copy: "Canberra Held by Emutopia" (capital H, the existing catalog word).
  assert.match(features, /Held by <span data-no-translate>\{key\.controller \|\| "nobody"\}<\/span>/);
  assert.match(features, /Region controlled/);
  assert.match(features, /every key settlement here is held by /);
  assert.match(features, /Site held/);
  assert.match(features, /operates it\./);
  // Rights in plain words: what follows the controller and where sovereignty stays.
  assert.match(features, /data-feature-control-rights=""/);
  assert.match(features, /"Facilities, output, supply and manpower follow the controller\. "/);
  assert.match(features, /"Each side keeps the key settlements, sites and facilities it holds; region-wide control waits until one side holds every key\. "/);
  assert.match(features, /Sovereignty stays with <span data-no-translate>\{sovereignName \|\| siteControl\.sovereign\}<\/span>\./);
  assert.match(features, /"Sovereignty is unchanged\."/);
  // Capture job block: status (running or paused with the reason), captor and progress.
  assert.match(features, /data-feature-capture=\{captureJob\.paused \? "paused" : "capturing"\}/);
  assert.match(features, /data-feature-capture-target=\{captureJob\.targetId \|\| ""\}/);
  assert.match(features, /data-feature-capture-paused=\{captureJob\.paused \|\| ""\}/);
  assert.match(features, /data-feature-capture-progress=\{String\(captureJob\.progressHours\)\}/);
  assert.match(features, /data-feature-capture-required=\{String\(captureJob\.requiredHours\)\}/);
  assert.match(features, /data-feature-capture-status=""[\s\S]{0,160}\{captureStatusLabel\(captureJob\)\}/);
  assert.match(features, /Capturing power: <span data-no-translate style=\{\{ color: "rgba\(255,255,255,0\.9\)", fontWeight: 700 \}\}>\{captureJob\.captor\}<\/span>\./);
  assert.match(features, /CAPTURE_PAUSE_TEXT\[captureJob\.paused\] \|\| "Progress is paused\."/);
  assert.match(features, /"The site changes hands when the timer finishes\."/);
  assert.match(features, /Progress <span data-no-translate>\{captureJob\.progressHours\.toFixed\(1\)\}<\/span> of <span data-no-translate>\{captureJob\.requiredHours\}<\/span> hours\./);
  // The old sovereign keeps the ground but lost control: explain why no actions show.
  assert.match(features, /const lostControl = Boolean\(siteActions && !siteActions\.owned && siteActions\.reason === "foreign"/);
  assert.match(features, /\{lostControl \? \(\s*<div data-feature-site-note="controlled-by-other" role="status"/);
  assert.match(features, /Held by \$\{controllerName \|\| siteActions\.controller\} — this site now works for whoever controls it\. Take it back to use its facilities again\./);
  // Site actions still come only from resolveSiteActions (now controller-gated).
  assert.match(features, /\{siteActions && siteActions\.available \? \(\s*<div data-feature-site-actions=""/);
  assert.doesNotMatch(features, /gradient/i);
});

test("Stage 3: the region card shows operational control, the key settlements and their holders, and keeps the sovereignty block", () => {
  assert.match(regions, /import \{ keySettlementList, regionControlOf \} from "\.\.\/\.\.\/runtime\/regionControl\.js";/);
  assert.match(regions, /const operationalControl = regionId && operationalWorld \? regionControlOf\(operationalWorld, regionId\) : null;/);
  assert.match(regions, /keySettlementList\(operationalWorld\)/);
  assert.match(regions, /const operationalContested = operationalControl\?\.contested === true;/);
  // Existing control block stays: sovereign, controlled by, status, claimants.
  assert.match(regions, />Sovereign<\/span>/);
  assert.match(regions, />Controlled by<\/span>/);
  assert.match(regions, />Status<\/span>/);
  assert.match(regions, />Claimants<\/span>/);
  // In a contested region the "Controlled by" row no longer claims a controller.
  assert.match(regions, /\{operationalContested \? "Contested" : displayPolity\(controllerCode\)\}/);
  // Operational block: controlled by X or contested, key settlements with controllers.
  assert.match(regions, /\{hasOperationalKeys && \(/);
  assert.match(regions, /data-region-control=\{regionId \|\| ""\}/);
  assert.match(regions, /data-region-control-state=\{operationalContested \? "contested" : "controlled"\}/);
  assert.match(regions, /data-region-operational=\{operationalContested \? "contested" : "controlled"\}/);
  assert.match(regions, /data-region-key=\{key\.id \|\| ""\} data-region-key-controller=\{key\.controller \|\| ""\}/);
  assert.match(regions, /<span style=\{\{ color: "rgba\(255,255,255,0\.42\)" \}\}>Region control<\/span>/);
  assert.match(regions, /<span style=\{\{ color: "rgba\(255,255,255,0\.42\)" \}\}>Key settlements<\/span>/);
  assert.match(regions, /\? "Contested"\s*: `Controlled by \$\{displayPolity\(operationalControl\?\.controller \|\| operationalControl\?\.administeringPolity \|\| controllerCode\)\}`/);
  assert.match(regions, /\{key\.controller \? displayPolity\(key\.controller\) : "nobody"\}/);
  assert.match(regions, /Each side keeps the key settlements, sites and facilities it holds; region-wide control waits until one side holds every key\. Sovereignty is unchanged\./);
  assert.match(regions, /Facilities, revenues, manpower and supply follow the controller\. Sovereignty is unchanged\./);
  // No gradient and the existing construction button still sits between the
  // operational block and the Rostra button (asserted in the older test above).
  assert.doesNotMatch(regions, /gradient/i);
});
