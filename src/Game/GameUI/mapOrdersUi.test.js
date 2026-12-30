/*! Open Megalomania — fork: scenario country picker + map Move / Hold wiring tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/GameUI/mapOrdersUi.test.js
//
// Covers the two map/playability fixes:
//   1. the Emutopia vs Kiwiland scenario declares its four playable nations, so
//      the new-game country picker offers Emutopia, Kiwiland, Kaguland and the
//      Cassowary Rebels only (and a world with owners but no ownerCodes derives
//      the same list); North-East Australia is rebel-held and yellow;
//   2. military tokens: clicking a token, its flag icon or its name label selects
//      it; an own moveable formation's card offers Move (enter map mode) and
//      Hold position (clear the order); the next map click writes the standing
//      move order through unitsController, and the banner explains/cancels it.
//   3. the scenario starts each rival with an infantry battalion at its capital
//      (Canberra Capital Guards, Wellington City Rifles);
//   4. the 2026-12-map-orders-and-countries notice and its catalog lines.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { buildScenarioCountryOptions } from "../../runtime/newGameWorld.js";
import { NOTICE_UPDATES } from "./updates/notes.js";

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8");
const units = read("../Selection/Units.jsx");
const nations = read("../Map/Nations.jsx");
const forces = read("./forces.jsx");
const controller = read("../Map/unitsController.js");
const orders = read("../../runtime/unitMapOrders.js");
const notes = read("./updates/notes.js");
const gameplay = read("../AI/gameplay.js");
const catalog = JSON.parse(read("../../../public/lang/catalog-en.json"));
const catalogSet = new Set(catalog);

test("the Emutopia scenario declares its four playable nations, so the new-game picker offers only them", () => {
  const world = JSON.parse(read("../../../scenarios/emutopia-kiwiland/source/world.json"));
  const bundle = JSON.parse(read("../../../scenarios/emutopia-kiwiland/emutopia-kiwiland.bundle.json"));
  for (const source of [world, bundle.data.world]) {
    assert.ok(Array.isArray(source.ownerCodes), "ownerCodes is declared in both the source world and the bundle");
    assert.deepEqual([...source.ownerCodes].sort(), ["Cassowary Rebels", "Emutopia", "Kaguland", "Kiwiland"]);
    assert.deepEqual(Object.keys(source.polityOverrides).sort(), ["Cassowary Rebels", "Emutopia", "Kaguland", "Kiwiland"]);
    assert.equal(source.regionOwnershipOverrides["CSW-NE"], "Cassowary Rebels");
    assert.equal(source.regionOwnershipOverrides["EMU-QLD"], "Emutopia");
  }
  assert.deepEqual(bundle.assets.colors.data["Cassowary Rebels"], [232, 198, 42], "the Cassowary Rebels are yellow");
  assert.equal(world.polityOverrides["Cassowary Rebels"].color, "#e8c62a");
  const rebelRegion = bundle.assets.regionsGeojson.data.features.find((feature) => feature.properties.id === "CSW-NE");
  assert.ok(rebelRegion, "North-East Australia is a region in the bundle");
  assert.equal(rebelRegion.properties.name, "North-East Australia");
  assert.equal(rebelRegion.properties.owner, "Cassowary Rebels");
  // Feed the picker the stock 242-country list plus the base country names, as
  // libraryBar.jsx does: only the scenario's own nations come back.
  const all = [
    { code: "AFG", name: "Afghanistan" },
    { code: "AUS", name: "Australia" },
    { code: "NZL", name: "New Zealand" },
    { code: "NCL", name: "New Caledonia" },
    { code: "Emutopia", name: "Emutopia" },
    { code: "Kiwiland", name: "Kiwiland" },
    { code: "Kaguland", name: "Kaguland" },
    { code: "Cassowary Rebels", name: "Cassowary Rebels" },
  ];
  const options = buildScenarioCountryOptions(bundle.data.world, all, bundle.scenario.countryNameOverrides);
  assert.deepEqual(options, [
    { code: "Cassowary Rebels", name: "Cassowary Rebels" },
    { code: "Emutopia", name: "Emutopia" },
    { code: "Kaguland", name: "Kaguland" },
    { code: "Kiwiland", name: "Kiwiland" },
  ]);
  assert.equal(options.some((entry) => /Afghanistan|Australia|New Zealand|New Caledonia/.test(entry.name)), false);
  // A scenario world with region owners but no ownerCodes gets the same list
  // from its owners instead of the whole world.
  const derived = buildScenarioCountryOptions({ regionOwnershipOverrides: world.regionOwnershipOverrides, polityOverrides: world.polityOverrides }, all);
  assert.deepEqual(derived.map((entry) => entry.name), ["Cassowary Rebels", "Emutopia", "Kaguland", "Kiwiland"]);
});

test("the scenario starts Emutopia, Kiwiland and the Cassowary Rebels with an infantry battalion at each capital", () => {
  const world = JSON.parse(read("../../../scenarios/emutopia-kiwiland/source/world.json"));
  const bundle = JSON.parse(read("../../../scenarios/emutopia-kiwiland/emutopia-kiwiland.bundle.json"));
  const capitalUnit = (units, id) => units.find((unit) => unit.id === id);
  for (const source of [world, bundle.data.world]) {
    assert.equal(source.units.length, 11, "eleven starting formations travel in the scenario");
    const emu = capitalUnit(source.units, "emu-canberra-capital-guards");
    const kiw = capitalUnit(source.units, "kiw-wellington-city-rifles");
    const csw = capitalUnit(source.units, "csw-cairns-guards");
    assert.ok(emu, "the Canberra Capital Guards exist");
    assert.equal(emu.name, "Canberra Capital Guards");
    assert.equal(emu.type, "infantry");
    assert.equal(emu.ownerCode, "Emutopia");
    assert.equal(emu.composition, "1 light infantry battalion");
    assert.ok(Math.abs(emu.lng - 149.13) < 0.5 && Math.abs(emu.lat - -35.28) < 0.5, "the Canberra battalion musters at Canberra");
    assert.ok(kiw, "the Wellington City Rifles exist");
    assert.equal(kiw.name, "Wellington City Rifles");
    assert.equal(kiw.type, "infantry");
    assert.equal(kiw.ownerCode, "Kiwiland");
    assert.equal(kiw.composition, "1 light infantry battalion");
    assert.ok(Math.abs(kiw.lng - 174.78) < 0.5 && Math.abs(kiw.lat - -41.29) < 0.5, "the Wellington battalion musters at Wellington");
    assert.ok(csw, "the Cairns People's Guards exist");
    assert.equal(csw.name, "Cairns People's Guards");
    assert.equal(csw.type, "infantry");
    assert.equal(csw.ownerCode, "Cassowary Rebels");
    assert.equal(csw.composition, "1 light infantry battalion");
    assert.ok(Math.abs(csw.lng - 145.77) < 0.5 && Math.abs(csw.lat - -16.92) < 0.5, "the rebel battalion musters at Cairns");
  }
  // All three are movable infantry (not garrisons): the Move action is available.
  const source = JSON.parse(read("../../../scenarios/emutopia-kiwiland/source/world.json"));
  for (const id of ["emu-canberra-capital-guards", "kiw-wellington-city-rifles", "csw-cairns-guards"]) {
    assert.equal(source.units.find((unit) => unit.id === id).type, "infantry");
  }
  const verification = JSON.parse(read("../../../scenarios/emutopia-kiwiland/verification.json"));
  const capitalCheck = verification.checks.find((check) => check.name === "Emutopia, Kiwiland and the Cassowary Rebels each start with an infantry battalion at their capital (Canberra, Wellington, Cairns)");
  assert.ok(capitalCheck?.pass, "the scenario verification asserts all three capital battalions");
  const cityCheck = verification.checks.find((check) => check.name.startsWith("every Australian city starts with at least one building nearby"));
  assert.ok(cityCheck?.pass, "the scenario verification asserts every Australian city has starting buildings");
  const rebelCheck = verification.checks.find((check) => check.name.startsWith("Cassowary Rebels hold North-East Australia as a yellow nation"));
  assert.ok(rebelCheck?.pass, "the scenario verification asserts the yellow rebel region and Cairns capital");
});

test("the unit map layers are all clickable targets and a unit-move mode turns the next map click into a destination", () => {
  // Selection: disc, flag icon and name label all select the formation.
  assert.match(nations, /for \(const layer of \["units-fill", "units-icons", "units-name"\]\) \{/);
  assert.match(nations, /const hit = hits\.find\(\(feature\) => feature\?\.properties\?\.id\);/);
  assert.match(nations, /import \{ onUnitSelected, focusUnit, dismissUnitPopup \} from "\.\.\/Selection\/Units";/);
  // Stage 3 added captureUnit / CAPTURE_TARGET_ERROR / getWorldSnapshot /
  // subscribeUnits beside the existing names in the same import block.
  assert.match(nations, /import \{[\s\S]{0,300}?moveUnit,[\s\S]{0,300}?ORDER_NOT_SAVED,[\s\S]{0,120}?UNIT_NOT_SAVED,[\s\S]{0,40}?\} from "\.\/unitsController\.js";/);
  // The unit-move branch runs before placement, unit-selection and feature clicks.
  const branch = nations.indexOf('if (mode.kind === "unit-move") {');
  assert.ok(branch > 0, "a unit-move branch exists");
  assert.ok(branch < nations.indexOf('if (mode.kind === "structure-place") {'), "unit-move is handled before structure placement");
  assert.ok(branch < nations.indexOf("const unitHits = unitsAt();"), "unit-move is handled before a token click selects a unit");
  const slice = nations.slice(branch, branch + 1200);
  assert.match(slice, /const host = resolveRegionHit\(\);/);
  assert.match(slice, /const targetLabel = host\?\.regionName \|\| "";/);
  assert.match(slice, /void moveUnit\(mode\.unitId, \{ lng: clicked\.lng, lat: clicked\.lat, targetLabel \}\)/);
  assert.match(slice, /if \(getInteractionMode\(\)\.kind === "unit-move"\) setInteractionMode\(\{ \.\.\.mode, error: result\?\.error \|\| ORDER_NOT_SAVED \}\);/);
  assert.match(slice, /clearInteractionMode\(\);\s*focusUnit\(\{ id: mode\.unitId, lngLat: \{ lng: clicked\.lng, lat: clicked\.lat \} \}\);/);
  // The map's mode banner has an instruction for the mode and the Cancel button.
  assert.match(forces, /"unit-move": "Click the map to set the destination",/);
  assert.match(forces, /"unit-move": "Tap the map to set the destination",/);
  assert.match(forces, /\{mode\.kind !== "idle" && \(/);
  assert.match(forces, /useBackToClose\(mode\.kind !== "idle", clearInteractionMode\);/);
});

test("an own movable formation's card offers Move and Hold position; enemy and garrison cards do not", () => {
  // Imports and gate.
  assert.match(units, /import \{ UNIT_MAP_ORDER_MESSAGES, unitMapMoveBlockReason \} from "\.\.\/\.\.\/runtime\/unitMapOrders\.js";/);
  assert.match(units, /import \{[\s\S]{0,320}?setInteractionMode,[\s\S]{0,80}?holdUnit,[\s\S]{0,40}?\} from "\.\.\/Map\/unitsController\.js";/);
  assert.match(units, /const moveBlocked = isOwn \? unitMapMoveBlockReason\(unit, getPlayerCode\(\)\) : "notMine";/);
  assert.match(units, /const canMove = isOwn && moveBlocked === "";/);
  // Move enters map mode and closes the card so the map can be clicked.
  assert.match(units, /const beginMove = \(\) => \{\s*if \(!canMove \|\| turnRunning \|\| holding\) return;\s*setInteractionMode\(\{ kind: "unit-move", unitId: unit\.id \}\);\s*_dismiss\?\.\(\);\s*\};/);
  assert.match(units, /const hold = async \(\) => \{[\s\S]{0,500}?result = await holdUnit\(unit\.id\);[\s\S]{0,320}?if \(!result\?\.ok\) setOrderError\(result\?\.error \|\| ORDER_NOT_SAVED\);/);
  // The buttons live inside the isOwn block; enemy formations get inspection only.
  const ownStart = units.indexOf("{isOwn && (");
  const ownBlock = units.slice(ownStart, units.indexOf("document.body", ownStart));
  assert.ok(ownBlock.includes("data-unit-map-actions"));
  // Stage 3 adds the Capture action beside Attack/Withdraw/Reinforce.
  assert.match(ownBlock, /\{\(canMove \|\| order \|\| \(canHold && inLine\) \|\| showAttack \|\| showCapture \|\| showWithdraw \|\| showReinforce\) && \(/);
  assert.match(ownBlock, /\{canMove && \(\s*<ActionButton\s+label="Move"\s+action="move"\s+tone="primary"\s+disabled=\{turnRunning \|\| holding\}\s+onClick=\{beginMove\}\s*\/>/);
  assert.match(ownBlock, /\{\(order \|\| \(canHold && inLine\)\) && \(\s*<ActionButton\s+label=\{holding \? "Holding…" : "Hold position"\}\s+action="hold"\s+tone="neutral"\s+disabled=\{turnRunning \|\| holding \|\| disbanding\}\s+onClick=\{hold\}\s*\/>/);
  // Stage 1/2 orders on the same action row, plus the blocker notes that say
  // why an order is not offered.
  assert.match(ownBlock, /\{showAttack && \(\s*<ActionButton\s+label="Attack"\s+action="attack"/);
  assert.match(ownBlock, /\{showWithdraw && \(\s*<ActionButton\s+label="Withdraw"\s+action="withdraw"/);
  assert.match(ownBlock, /\{showReinforce && \(\s*<ActionButton\s+label="Reinforce"\s+action="reinforce"/);
  assert.match(ownBlock, /blockerNotes\.map\(\(\{ key, text \}\) => \(\s*<div key=\{key\} data-unit-note=\{key\}/);
  assert.match(units, /data-war-confirm=""/);
  assert.match(units, /data-war-confirm-yes=""/);
  assert.match(units, /data-war-confirm-no=""/);
  assert.match(units, /data-unit-action=\{action \|\| undefined\}/);
  // The phone unit sheet sits above the HUD dock (same stacking as the site and
  // region cards); desktop keeps 21.
  assert.match(units, /zIndex: asSheet \? 9998 : 21,/);
  // The order helpers exist in the pure module with plain refusal messages.
  assert.match(orders, /export const applyUnitMoveOrder = \(world, \{/);
  assert.match(orders, /export const applyUnitHoldOrder = \(world, \{ unitId, player = ""/);
  assert.match(orders, /status: "moving",/);
  assert.match(orders, /posture: "holding",/);
});

test("unitsController persists Move and Hold through one world write and refuses while a turn runs", () => {
  assert.match(controller, /import \{ applyUnitHoldOrder, applyUnitMoveOrder \} from "\.\.\/\.\.\/runtime\/unitMapOrders\.js";/);
  assert.match(controller, /import \{[\s\S]{0,200}?mutateWorldState,[\s\S]{0,300}?\} from "\.\.\/\.\.\/runtime\/gameState\.js";/);
  // The Move / Hold write goes through the canonical queue, never a direct
  // whole-document write (directWriteRatchet.test.js enforces the ceiling).
  assert.match(controller, /const commitUnitOrder = async \(transform\) => \{\s*if \(busy\) return \{ ok: false, error: ORDER_NOT_SAVED \};\s*busy = true;\s*try \{\s*let result = null;\s*const saved = await mutateWorldState\(\(world\) => \{\s*result = transform\(world\);\s*if \(!result\?\.ok\) return null;\s*return result\.world;\s*\}\);[\s\S]{0,500}?if \(!result\?\.ok\) return \{ ok: false, error: result\?\.error \|\| ORDER_NOT_SAVED \};\s*if \(!saved\) return \{ ok: false, error: ORDER_NOT_SAVED \};/);
  assert.match(controller, /if \(result\?\.needsWarConfirmation\) return result;/, "an attack at peace asks first and writes nothing");
  const commitBlock = controller.slice(controller.indexOf("const commitUnitOrder ="), controller.indexOf("// Give one of the player's own formations"));
  assert.doesNotMatch(commitBlock, /writeWorldState\(/, "commitUnitOrder must write only inside mutateWorldState");
  assert.match(controller, /units = saved\.units \?\? result\.world\.units \?\? units;\s*pendingOrders = saved\.pendingUnitOrders \?\? result\.world\.pendingUnitOrders \?\? pendingOrders;\s*emit\(\);/);
  assert.match(controller, /export const moveUnit = async \(unitId, \{ lng, lat, targetLabel = "" \} = \{\}\) => \{\s*if \(unitsLocked\(\)\) return \{ ok: false, error: TURN_RUNNING_NOTE \};\s*return commitUnitOrder\(\(world\) => applyUnitMoveOrder\(world, \{\s*unitId,\s*toLng: lng,\s*toLat: lat,\s*targetLabel,\s*player: playerCode,\s*gameDate,\s*round,\s*\}\)\);/);
  assert.match(controller, /export const holdUnit = async \(unitId\) => \{\s*if \(unitsLocked\(\)\) return \{ ok: false, error: TURN_RUNNING_NOTE \};\s*return commitUnitOrder\(\(world\) => applyUnitHoldOrder\(world, \{ unitId, player: playerCode \}\)\);/);
});

test("the apply step hands the requested skip length to the engine's standing-order advance, so sub-day skips march", () => {
  // Both AI-driven and engine-only skips pass through applySimulationResult,
  // which calls advanceStandingOrders. It must receive the skip's requested
  // length (0.25 for 6 hours), not only the rounded whole-day date difference.
  assert.match(gameplay, /confirmResolvedDeployments\(advanceStandingOrders\([\s\S]{0,800}?fromDate: baseGame\.gameDate,\s*toDate: nextGame\.gameDate,[\s\S]{0,400}?elapsedDays: result\.requestedDays,/);
  assert.match(gameplay, /elapsedDays: result\.requestedDays,/);
  // Engine-only and AI skip builders both put the fractional requested length on
  // the result (safeDays = 0.25 for the Timeline's 6-hour preset).
  assert.match(gameplay, /requestedDays: context\.safeDays,/);
  assert.match(gameplay, /requestedDays: safeDays,/);
});

test("the map-orders-and-countries notice sits just below the newer notices and tells players what changed", () => {
  const notice = NOTICE_UPDATES.find((update) => update.id === "2026-12-map-orders-and-countries");
  assert.ok(notice, "the notice entry exists");
  assert.equal(NOTICE_UPDATES[0].id, "2026-12-windows-desktop", "the Windows desktop notice is the newest notice");
  assert.equal(NOTICE_UPDATES[1].id, "2026-12-ai-command", "the AI Command notice follows it");
  assert.equal(NOTICE_UPDATES[2].id, "2026-12-captures-and-control", "the captures-and-control notice follows it");
  assert.equal(NOTICE_UPDATES[3].id, "2026-12-operations-and-supply", "the operations-and-supply notice follows it");
  assert.equal(NOTICE_UPDATES[4].id, "2026-12-fronts-off-and-fleets", "the fronts-off-and-fleets notice follows it");
  assert.equal(NOTICE_UPDATES[5].id, "2026-12-cassowary-rebels", "the Cassowary Rebels notice follows it");
  assert.equal(NOTICE_UPDATES[6].id, "2026-12-map-orders-and-countries", "the map-orders-and-countries notice follows it");
  assert.equal(notice.kind, "minor");
  assert.equal(notice.date, "2026-12-30");
  assert.equal(notice.channel, "beta");
  assert.equal(notice.banners.length, 1);
  const [banner] = notice.banners;
  assert.equal(banner.title, "Pick a side, move your forces");
  assert.equal(Object.hasOwn(banner, "theme"), false, "a minor update gets the plain card");
  assert.equal(Object.hasOwn(banner, "sections"), false, "a minor card has plain lines, not major sections");
  assert.ok(Array.isArray(banner.items));
  assert.ok(banner.items.length >= 3 && banner.items.length <= 6, "a minor notice carries 3 to 6 player lines");
  assert.equal(banner.items.length, 5);
  const text = [banner.title, ...banner.items].join("\n");
  // What is true: the picker lists only the scenario's nations; own tokens get
  // Move and Hold position; name labels are clickable; garrisons stay put.
  assert.match(text, /new-game country picker now offers only the nations on that scenario's map/i);
  assert.match(text, /Emutopia, Kiwiland and Kaguland/i);
  assert.match(text, /instead of every country in the world/i);
  assert.match(text, /one of your own military tokens now shows a Move button/i);
  assert.match(text, /click the map to set its destination/i);
  assert.match(text, /marches there over the following time skips/i);
  assert.match(text, /Hold position calls the order off/i);
  assert.match(text, /name label can be clicked to select it/i);
  assert.match(text, /garrisons cannot be moved/i);
  assert.match(text, /start with an infantry battalion at their capitals/i);
  assert.match(text, /Canberra Capital Guards/i);
  assert.match(text, /Wellington City Rifles/i);
  // No internal names, ids, file names or claims of editing.
  assert.doesNotMatch(text, /ownerCodes|buildScenarioCountryOptions|unitMapOrders|applyUnitMoveOrder|pendingUnitOrders|unitsController|unit-move|src\/|\.jsx|\.js|2026-12-map-orders-and-countries/i);
  for (const line of [banner.title, ...banner.items]) assert.ok(catalogSet.has(line), `catalog-en.json is missing the notice line: ${line}`);
  for (const line of [
    "Move",
    "Hold position",
    "Holding…",
    "Click the map to set the destination",
    "Tap the map to set the destination",
    "Garrisons hold their station and cannot be moved.",
    "Pick a destination at least 60 km away.",
    // Stage 3: the refusal now covers every formation order, not only movement.
    "You can only order your own formations.",
  ]) assert.ok(catalogSet.has(line), `catalog-en.json is missing the interface string: ${line}`);
});

test("the Cassowary Rebels notice is a minor notice and tells players what changed", () => {
  const notice = NOTICE_UPDATES.find((update) => update.id === "2026-12-cassowary-rebels");
  assert.ok(notice, "the notice entry exists");
  assert.equal(NOTICE_UPDATES[0].id, "2026-12-windows-desktop", "the Windows desktop notice is the newest notice");
  assert.equal(NOTICE_UPDATES[1].id, "2026-12-ai-command", "the AI Command notice follows it");
  assert.equal(NOTICE_UPDATES[2].id, "2026-12-captures-and-control", "the captures-and-control notice follows it");
  assert.equal(NOTICE_UPDATES[3].id, "2026-12-operations-and-supply", "the operations-and-supply notice follows it");
  assert.equal(NOTICE_UPDATES[4].id, "2026-12-fronts-off-and-fleets", "the fronts-off-and-fleets notice follows it");
  assert.equal(NOTICE_UPDATES[5].id, "2026-12-cassowary-rebels", "the Cassowary Rebels notice follows it");
  assert.equal(notice.kind, "minor");
  assert.equal(notice.date, "2026-12-30");
  assert.equal(notice.channel, "beta");
  assert.equal(notice.banners.length, 1);
  const [banner] = notice.banners;
  assert.equal(banner.title, "The Cassowary Rebels raise their flag");
  assert.equal(Object.hasOwn(banner, "theme"), false, "a minor update gets the plain card");
  assert.equal(Object.hasOwn(banner, "sections"), false, "a minor card has plain lines, not major sections");
  assert.ok(Array.isArray(banner.items));
  assert.equal(banner.items.length, 4);
  const text = [banner.title, ...banner.items].join("\n");
  assert.match(text, /North-East Australia is now on the map/i);
  assert.match(text, /Cairns and Townsville/i);
  assert.match(text, /shown in yellow under the Cassowary Rebels/i);
  assert.match(text, /four playable nations/i);
  assert.match(text, /Emutopia, Kiwiland, Kaguland and the Cassowary Rebels/i);
  assert.match(text, /infantry battalion at their capital, Cairns/i);
  assert.match(text, /Cairns People's Guards/i);
  assert.match(text, /Australian cities now start with buildings of their own/i);
  assert.match(text, /Canberra gains federal offices, welfare and power/i);
  assert.doesNotMatch(text, /ownerCodes|unitMapOrders|applyUnitMoveOrder|unitsController|buildScenarioBuild\.mjs|src\/|\.jsx|\.js|2026-12-cassowary-rebels/i);
  for (const line of [banner.title, ...banner.items]) assert.ok(catalogSet.has(line), `catalog-en.json is missing the notice line: ${line}`);
});
