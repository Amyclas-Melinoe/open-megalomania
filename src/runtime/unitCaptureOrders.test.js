/*! Open Megalomania — fork: Stage 3 Capture orders tests, 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/unitCaptureOrders.test.js
//
// The pure contract behind the Capture action on a unit's map card (spec §6.2,
// §10.2; contract §1.7):
//   - who may capture (own land manoeuvre formation, ready, not withdrawing,
//     routed, defeated, pending, cooling down or engaged);
//   - which targets are refused (own/friendly site, sites under an active
//     battle zone, missing/non-capturable targets);
//   - at peace the player confirms first, then war opens exactly once at order
//     issue through openWarAtOrderIssue (cause "capture");
//   - the order carries the fields the operational engine reads (kind, targetId,
//     targetKind, targetOwner, toLng, toLat) and replaces the unit's old order;
//   - Move/Attack/Hold replace or cancel the order; Hold on a "capturing"
//     formation calls the capture off and leaves it holding;
//   - the pending-order normalizer and prune keep a capture order intact.

import test from "node:test";
import assert from "node:assert/strict";

import {
  UNIT_MAP_CAPTURE_TARGET_ERROR,
  UNIT_MAP_ORDER_MESSAGES,
  applyUnitAttackOrder,
  applyUnitCaptureOrder,
  applyUnitHoldOrder,
  applyUnitMoveOrder,
  applyUnitWithdrawOrder,
  areFriendly,
  unitMapAttackBlockReason,
  unitMapCaptureBlockReason,
  unitMapMoveBlockReason,
  warBetween,
} from "./unitMapOrders.js";
import { normalizePendingUnitOrders, normalizeWorldState, pruneSatisfiedUnitOrders } from "./gameState.js";

const clone = (value) => JSON.parse(JSON.stringify(value));

const snapshot = () => ({
  ownerCodes: ["Emutopia", "Kiwiland", "Kaguland"],
  keySettlements: {
    "EMU-NT": [{ id: "key-darwin", name: "Darwin", regionId: "EMU-NT", kind: "city", city: "Darwin", lng: 130.84, lat: -12.46, population: 150000, administrative: true, ownerCode: "Emutopia" }],
    "KIW-NA": [{ id: "key-auckland", name: "Auckland", regionId: "KIW-NA", kind: "city", city: "Auckland", lng: 174.76, lat: -36.85, population: 1650000, administrative: true, ownerCode: "Kiwiland" }],
    "KAG-N": [{ id: "key-driftwood", name: "Driftwood Landing", regionId: "KAG-N", kind: "city", city: "Driftwood Landing", lng: 167.2, lat: -15.4, population: 160000, administrative: true, ownerCode: "Kaguland" }],
  },
  regionOwnershipOverrides: { "EMU-NT": "Emutopia", "KIW-NA": "Kiwiland", "KAG-N": "Kaguland" },
  markers: [
    { id: "marker-port-darwin", name: "Port of Darwin", kind: "port", ownerCode: "Emutopia", lng: 130.85, lat: -12.47, regionId: "EMU-NT", status: "active" },
    { id: "marker-port-auckland", name: "Port of Auckland", kind: "port", ownerCode: "Kiwiland", lng: 174.78, lat: -36.84, regionId: "KIW-NA", status: "active" },
    { id: "marker-factory-akl", name: "Auckland Works", kind: "factory", ownerCode: "Kiwiland", lng: 174.75, lat: -36.86, regionId: "KIW-NA", status: "active", economySite: { tokenId: "kiw-factory-akl", type: "factory" } },
    { id: "marker-airfield-akl", name: "Auckland Airfield", kind: "airfield", ownerCode: "Kiwiland", lng: 174.8, lat: -36.9, regionId: "KIW-NA", status: "active" },
    { id: "marker-landmark-akl", name: "Auckland Landmark", kind: "landmark", ownerCode: "Kiwiland", lng: 174.77, lat: -36.87, regionId: "KIW-NA", status: "active" },
  ],
  units: [
    { id: "emu-inf", name: "1st Cassowary Guards", type: "infantry", maneuverClass: "infantry", ownerCode: "Emutopia", strength: 100, readiness: 100, lng: 131.12, lat: -12.36, status: "idle", posture: "" },
    { id: "emu-armour", name: "Sunward Armoured Group", type: "armor", maneuverClass: "armour", ownerCode: "Emutopia", strength: 100, readiness: 100, lng: 131.2, lat: -12.4, status: "idle", posture: "" },
    { id: "emu-arty", name: "7th Field Artillery", type: "artillery", maneuverClass: "artillery", ownerCode: "Emutopia", strength: 100, readiness: 100, lng: 131.1, lat: -12.3, status: "idle", posture: "" },
    { id: "emu-garr", name: "Darwin Garrison", type: "garrison", maneuverClass: "garrison", ownerCode: "Emutopia", strength: 100, readiness: 100, lng: 130.9, lat: -12.4, status: "idle", posture: "" },
    { id: "emu-navy", name: "Coral Sea Fleet", type: "naval", maneuverClass: "naval", ownerCode: "Emutopia", strength: 100, readiness: 100, lng: 150.66, lat: -33.62, status: "idle", posture: "" },
    { id: "emu-weak", name: "Weak Battalion", type: "infantry", maneuverClass: "infantry", ownerCode: "Emutopia", strength: 100, readiness: 60, lng: 131.2, lat: -12.5, status: "idle", posture: "" },
    { id: "emu-cool", name: "Cooling Battalion", type: "infantry", maneuverClass: "infantry", ownerCode: "Emutopia", strength: 100, readiness: 100, withdrawCooldownHours: 6, lng: 131.2, lat: -12.5, status: "idle", posture: "" },
    { id: "emu-engaged", name: "Engaged Armour", type: "armor", maneuverClass: "armour", ownerCode: "Emutopia", strength: 100, readiness: 100, lng: 131.3, lat: -12.5, status: "engaged", posture: "", committedTo: "eng-1" },
    { id: "emu-committed", name: "Committed Armour", type: "armor", maneuverClass: "armour", ownerCode: "Emutopia", strength: 100, readiness: 100, lng: 131.3, lat: -12.5, status: "idle", posture: "", committedTo: "eng-2" },
    { id: "emu-routed", name: "Routed Battalion", type: "infantry", maneuverClass: "infantry", ownerCode: "Emutopia", strength: 100, readiness: 100, lng: 131.3, lat: -12.5, status: "routed", posture: "" },
    { id: "emu-withdrawing", name: "Withdrawing Battalion", type: "infantry", maneuverClass: "infantry", ownerCode: "Emutopia", strength: 100, readiness: 100, lng: 131.3, lat: -12.5, status: "withdrawing", posture: "withdrawing" },
    { id: "emu-pending", name: "Pending Battalion", type: "infantry", maneuverClass: "infantry", ownerCode: "Emutopia", strength: 100, readiness: 100, lng: 131.3, lat: -12.5, status: "pending", posture: "" },
    { id: "emu-defeated", name: "Defeated Battalion", type: "infantry", maneuverClass: "infantry", ownerCode: "Emutopia", strength: 0, readiness: 100, lng: 131.3, lat: -12.5, status: "defeated", posture: "" },
    { id: "kiw-inf", name: "Auckland Rifles", type: "infantry", maneuverClass: "infantry", ownerCode: "Kiwiland", strength: 100, readiness: 100, lng: 174.88, lat: -36.86, status: "idle", posture: "" },
    { id: "kag-inf", name: "Driftwood Volunteers", type: "infantry", maneuverClass: "infantry", ownerCode: "Kaguland", strength: 100, readiness: 100, lng: 167.2, lat: -15.4, status: "idle", posture: "" },
  ],
  pendingUnitOrders: [
    { id: "keep-patrol", unitId: "emu-navy", kind: "patrol", toLng: 152, toLat: -35, radiusKm: 150, untilRound: 5 },
    { id: "other-unit", unitId: "kiw-inf", kind: "move", toLng: 170, toLat: -40 },
    { id: "old-emu-order", unitId: "emu-inf", kind: "move", toLng: 140, toLat: -20 },
  ],
});

const unitOf = (world, id) => world.units.find((entry) => entry.id === id);
const capture = (world, overrides = {}) => applyUnitCaptureOrder(world, {
  unitId: "emu-inf", targetId: "key-auckland", player: "Emutopia", gameDate: "2016-01-05", round: 4, ...overrides,
});

const withAlliance = () => ({
  ...clone(snapshot()),
  agreements: [{ id: "ally-1", type: "alliance", status: "active", parties: ["Emutopia", "Kiwiland"] }],
});

const withWar = (sideA, sideB) => ({
  ...clone(snapshot()),
  wars: [{ id: "war-1", title: "Test War", status: "active", sideA, sideB, startedDate: "2016-01-01" }],
});

// ---- block reasons ----------------------------------------------------------

test("unitMapCaptureBlockReason names every refusal and allows an own ready manoeuvre formation", () => {
  const world = snapshot();
  const inf = unitOf(world, "emu-inf");
  // No target yet: the unit checks pass and the target check reports
  // "targetUnknown" (the unit card's probe, exactly like Attack).
  assert.equal(unitMapCaptureBlockReason(inf, "Emutopia", null, world), "targetUnknown");
  assert.equal(unitMapCaptureBlockReason(inf, "Emutopia", "", world), "targetUnknown");
  // A hostile key, an economy site, a port, a target id string and a resolved
  // target record are all accepted.
  assert.equal(unitMapCaptureBlockReason(inf, "Emutopia", "key-auckland", world), "");
  assert.equal(unitMapCaptureBlockReason(inf, "Emutopia", "marker-port-auckland", world), "");
  assert.equal(unitMapCaptureBlockReason(inf, "Emutopia", "marker-factory-akl", world), "");
  assert.equal(unitMapCaptureBlockReason(unitOf(world, "emu-armour"), "Emutopia", "key-auckland", world), "", "armour can capture");
  // A neutral third party is a valid capture target (war opens at issue).
  assert.equal(unitMapCaptureBlockReason(inf, "Emutopia", "key-driftwood", world), "");

  // Formation refusals.
  assert.equal(unitMapCaptureBlockReason(inf, "", "key-auckland", world), "noPlayer");
  assert.equal(unitMapCaptureBlockReason(null, "Emutopia", "key-auckland", world), "unknownUnit");
  assert.equal(unitMapCaptureBlockReason(unitOf(world, "kiw-inf"), "Emutopia", "key-auckland", world), "notMine");
  assert.equal(unitMapCaptureBlockReason(unitOf(world, "emu-pending"), "Emutopia", "key-auckland", world), "pending");
  assert.equal(unitMapCaptureBlockReason(unitOf(world, "emu-defeated"), "Emutopia", "key-auckland", world), "defeated");
  assert.equal(unitMapCaptureBlockReason(unitOf(world, "emu-routed"), "Emutopia", "key-auckland", world), "routed");
  assert.equal(unitMapCaptureBlockReason(unitOf(world, "emu-withdrawing"), "Emutopia", "key-auckland", world), "withdrawing");
  assert.equal(unitMapCaptureBlockReason(unitOf(world, "emu-cool"), "Emutopia", "key-auckland", world), "cooldown");
  assert.equal(unitMapCaptureBlockReason(unitOf(world, "emu-arty"), "Emutopia", "key-auckland", world), "notManeuver", "artillery cannot capture");
  assert.equal(unitMapCaptureBlockReason(unitOf(world, "emu-garr"), "Emutopia", "key-auckland", world), "notManeuver", "garrison cannot capture");
  assert.equal(unitMapCaptureBlockReason(unitOf(world, "emu-navy"), "Emutopia", "key-auckland", world), "notManeuver", "naval cannot capture");
  assert.equal(unitMapCaptureBlockReason(unitOf(world, "emu-weak"), "Emutopia", "key-auckland", world), "combatIneffective", "readiness 60 blocks");
  assert.equal(unitMapCaptureBlockReason({ ...inf, readiness: 61 }, "Emutopia", "key-auckland", world), "", "readiness 61 is effective");
  assert.equal(unitMapCaptureBlockReason({ ...inf, readiness: 0 }, "Emutopia", "key-auckland", world), "combatIneffective");
  assert.equal(unitMapCaptureBlockReason(unitOf(world, "emu-engaged"), "Emutopia", "key-auckland", world), "engaged");
  assert.equal(unitMapCaptureBlockReason(unitOf(world, "emu-committed"), "Emutopia", "key-auckland", world), "engaged", "committedTo alone blocks");

  // Target refusals: own, friendly, not capturable, stale, battlefield.
  assert.equal(unitMapCaptureBlockReason(inf, "Emutopia", "key-darwin", world), "ownSite");
  assert.equal(unitMapCaptureBlockReason(inf, "Emutopia", "marker-port-darwin", world), "ownSite");
  assert.equal(unitMapCaptureBlockReason(inf, "Emutopia", "marker-airfield-akl", world), "notCapturable", "airfields are not capturable");
  assert.equal(unitMapCaptureBlockReason(inf, "Emutopia", "marker-landmark-akl", world), "notCapturable");
  assert.equal(unitMapCaptureBlockReason(inf, "Emutopia", { id: "marker-airfield-akl", kind: "airfield", lng: 174.8, lat: -36.9 }, world), "notCapturable");
  assert.equal(unitMapCaptureBlockReason(inf, "Emutopia", { targetId: "key-gone", targetKind: "key", lng: 174.76, lat: -36.85 }, world), "targetUnknown", "a stale target record is gone");

  const allied = withAlliance();
  assert.equal(unitMapCaptureBlockReason(unitOf(allied, "emu-inf"), "Emutopia", "key-auckland", allied), "friendlySite");
  assert.equal(unitMapCaptureBlockReason(unitOf(allied, "emu-inf"), "Emutopia", "marker-factory-akl", allied), "friendlySite");
  // Co-belligerents on the same side of an active war are friendly too.
  const coBelligerent = withWar(["Emutopia", "Kiwiland"], ["Kaguland"]);
  assert.equal(areFriendly(coBelligerent, "Emutopia", "Kiwiland"), true);
  assert.equal(unitMapCaptureBlockReason(unitOf(coBelligerent, "emu-inf"), "Emutopia", "key-auckland", coBelligerent), "friendlySite");
  assert.equal(unitMapCaptureBlockReason(unitOf(coBelligerent, "emu-inf"), "Emutopia", "key-driftwood", coBelligerent), "", "an enemy at war is a valid target");
});

test("a site inside any active engagement's battle zone cannot be captured; ended or distant battles do not block", () => {
  const base = snapshot();
  const inf = unitOf(base, "emu-inf");
  assert.equal(unitMapCaptureBlockReason(inf, "Emutopia", "key-auckland", base), "", "no engagements: no battlefield");
  assert.equal(unitMapCaptureBlockReason(inf, "Emutopia", "key-auckland", { ...base, engagements: [] }), "", "empty engagements: no battlefield");

  const covered = {
    ...base,
    engagements: [{ id: "eng-1", status: "active", contact: { lng: 174.76, lat: -36.85 }, zoneRadiusKm: 30 }],
  };
  assert.equal(unitMapCaptureBlockReason(unitOf(covered, "emu-inf"), "Emutopia", "key-auckland", covered), "battlefield");
  assert.equal(unitMapCaptureBlockReason(unitOf(covered, "emu-inf"), "Emutopia", "key-driftwood", covered), "", "a site outside the zone is fine");
  assert.equal(unitMapCaptureBlockReason(unitOf(covered, "emu-inf"), "Emutopia", "marker-port-auckland", covered), "battlefield", "a port inside the zone is blocked too");

  // A target in the zone but with the battle already ended is allowed.
  const ended = { ...covered, engagements: [{ ...covered.engagements[0], status: "ended" }] };
  assert.equal(unitMapCaptureBlockReason(unitOf(ended, "emu-inf"), "Emutopia", "key-auckland", ended), "");
  // An active battle far away does not cover Auckland.
  const distant = { ...base, engagements: [{ id: "eng-2", status: "active", contact: { lng: 140, lat: -25 }, zoneRadiusKm: 60 }] };
  assert.equal(unitMapCaptureBlockReason(unitOf(distant, "emu-inf"), "Emutopia", "key-auckland", distant), "");
  // A zero/missing zone radius covers nothing.
  const noZone = { ...base, engagements: [{ id: "eng-3", status: "active", contact: { lng: 174.76, lat: -36.85 }, zoneRadiusKm: 0 }] };
  assert.equal(unitMapCaptureBlockReason(unitOf(noZone, "emu-inf"), "Emutopia", "key-auckland", noZone), "");

  // A battlefield refusal happens before war confirmation: no war is asked for
  // or opened, and the world is untouched.
  const before = clone(covered);
  const result = capture(covered, { targetId: "key-auckland", confirmWar: true });
  assert.equal(result.ok, false);
  assert.equal(result.error, UNIT_MAP_ORDER_MESSAGES.captureBattlefield);
  assert.equal(result.world, undefined);
  assert.equal(covered.wars, undefined);
  assert.deepEqual(covered, before, "input world untouched");
});

test("every capture refusal has a plain player message and the target-mode hint is exported", () => {
  const reasons = [
    "noPlayer", "unknownUnit", "notMine", "pending", "defeated", "routed", "withdrawing",
    "cooldown", "notManeuver", "combatIneffective", "engaged", "targetUnknown",
    "notCapturable", "ownSite", "friendlySite", "battlefield",
  ];
  for (const reason of reasons) {
    assert.equal(typeof UNIT_MAP_ORDER_MESSAGES[reason], "string", `message for ${reason}`);
    assert.ok(UNIT_MAP_ORDER_MESSAGES[reason].length > 0, `message for ${reason} is not empty`);
  }
  // Capture-worded aliases and war/dialog copy.
  for (const key of ["captureBattlefield", "captureCooldown", "captureCombatIneffective", "captureEngaged", "captureNeedsWar", "captureTargetError"]) {
    assert.equal(typeof UNIT_MAP_ORDER_MESSAGES[key], "string", key);
    assert.ok(UNIT_MAP_ORDER_MESSAGES[key].length > 0, key);
  }
  assert.equal(UNIT_MAP_ORDER_MESSAGES.battlefield, "That site is inside an active battle zone and cannot be captured yet.");
  assert.equal(UNIT_MAP_ORDER_MESSAGES.captureBattlefield, UNIT_MAP_ORDER_MESSAGES.battlefield);
  assert.equal(UNIT_MAP_ORDER_MESSAGES.captureTargetError, "Click a hostile settlement or site");
  assert.equal(UNIT_MAP_CAPTURE_TARGET_ERROR, "Click a hostile settlement or site");
  assert.equal(UNIT_MAP_CAPTURE_TARGET_ERROR, UNIT_MAP_ORDER_MESSAGES.captureTargetError);
  assert.match(UNIT_MAP_ORDER_MESSAGES.notManeuver, /attack, capture or withdraw/);
  assert.match(UNIT_MAP_ORDER_MESSAGES.combatIneffective, /attack or capture/);
  assert.match(UNIT_MAP_ORDER_MESSAGES.engaged, /moving or capturing/);
});

// ---- applying the order and war opening -------------------------------------

test("a Capture at peace asks for war confirmation first, then opens exactly one war at order issue and queues the order", () => {
  const before = snapshot();
  const frozen = JSON.stringify(before);

  const ask = capture(before);
  assert.equal(ask.ok, false);
  assert.equal(ask.needsWarConfirmation, true);
  assert.equal(ask.targetOwner, "Kiwiland");
  assert.equal(ask.targetName, "Auckland");
  assert.equal(ask.targetId, "key-auckland");
  assert.equal(ask.error, UNIT_MAP_ORDER_MESSAGES.captureNeedsWar);
  assert.equal(ask.world, undefined);
  assert.equal(JSON.stringify(before), frozen, "asking first changes nothing");
  assert.equal(before.wars, undefined);

  const made = capture(before, { confirmWar: true });
  assert.equal(made.ok, true);
  assert.equal(JSON.stringify(before), frozen, "the input world is not mutated");
  assert.equal(made.warOpened.status, "active");
  assert.deepEqual(made.warOpened.sideA, ["Emutopia"]);
  assert.deepEqual(made.warOpened.sideB, ["Kiwiland"]);
  assert.equal(made.warOpened.startedDate, "2016-01-05");
  assert.match(made.warOpened.cause, /capture order/i);
  assert.equal(made.world.wars.length, 1);
  assert.equal(made.world.warOpenings.length, 1);
  assert.equal(made.world.warOpenings[0].warId, made.warOpened.id);
  assert.equal(made.world.warOpenings[0].aggressor, "Emutopia");
  assert.equal(made.world.warOpenings[0].target, "Kiwiland");
  assert.equal(made.world.warOpenings[0].cause, "capture");
  assert.equal(made.world.warOpenings[0].unitId, "emu-inf");
  assert.equal(made.world.warOpenings[0].targetId, "key-auckland");
  assert.equal(made.world.warOpenings[0].date, "2016-01-05");
  assert.equal(made.world.warOpenings[0].round, 4);
  assert.equal(warBetween(made.world, "Emutopia", "Kiwiland").id, made.warOpened.id);

  // The order carries every field the operational engine reads.
  assert.deepEqual(made.order, {
    id: "player-capture-emu-inf",
    unitId: "emu-inf",
    kind: "capture",
    targetId: "key-auckland",
    targetKind: "key",
    targetOwner: "Kiwiland",
    targetLabel: "Auckland",
    toLng: 174.76,
    toLat: -36.85,
    radiusKm: 0,
    untilRound: 0,
    issuedAt: "2016-01-05",
    issuedRound: 4,
  });
  assert.equal(made.target.targetId, "key-auckland");
  assert.equal(made.target.targetKind, "key");
  assert.equal(made.target.controller, "Kiwiland");
  // The formation marches under the order; it is not teleported and not pinned.
  const unit = unitOf(made.world, "emu-inf");
  assert.equal(unit.status, "moving");
  assert.equal(unit.posture, "");
  assert.equal(unit.orderId, "");
  assert.equal(unit.lng, 131.12);
  assert.equal(unit.lat, -12.36);
  assert.ok(unit.updatedAt);
  assert.equal(unit.committedTo, undefined);
  // The formation's old Move order is replaced; other formations keep theirs.
  const forUnit = made.world.pendingUnitOrders.filter((order) => order.unitId === "emu-inf");
  assert.equal(forUnit.length, 1);
  assert.equal(forUnit[0].kind, "capture");
  assert.equal(made.world.pendingUnitOrders.length, 3);
  assert.deepEqual(made.world.pendingUnitOrders.find((order) => order.id === "keep-patrol"), before.pendingUnitOrders[0]);
  assert.deepEqual(made.world.pendingUnitOrders.find((order) => order.id === "other-unit"), before.pendingUnitOrders[1]);

  // Already at war: no confirmation and no second war record.
  const again = capture(made.world);
  assert.equal(again.ok, true);
  assert.equal(again.warOpened, null);
  assert.equal(again.world.wars.length, 1);
  assert.equal(again.world.warOpenings.length, 1);
  assert.equal(again.order.kind, "capture");
  assert.equal(again.world.pendingUnitOrders.filter((order) => order.unitId === "emu-inf").length, 1);

  // `confirmed: true` is the other spelling of the confirmation flag.
  const confirmed = capture(before, { confirmed: true });
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.world.wars.length, 1);
  assert.equal(confirmed.warOpened.sideB[0], "Kiwiland");

  // An ended war record is not an active war: confirmation is asked for again.
  const endedWar = {
    ...clone(snapshot()),
    wars: [{ id: "old-war", title: "Old War", status: "ended", sideA: ["Emutopia"], sideB: ["Kiwiland"] }],
  };
  const afterEnded = capture(endedWar);
  assert.equal(afterEnded.ok, false);
  assert.equal(afterEnded.needsWarConfirmation, true);
  const reopened = capture(endedWar, { confirmWar: true });
  assert.equal(reopened.ok, true);
  assert.equal(reopened.world.wars.length, 2, "one ended war plus the newly opened one");
  assert.equal(reopened.world.warOpenings.length, 1);
  assert.equal(reopened.world.warOpenings[0].warId, reopened.warOpened.id);
});

test("Capture targets any capturable site kind; the war is opened against the site's controller, not its nominal owner", () => {
  // An ordinary economy site: targetKind "site", coordinates from the marker.
  const base = snapshot();
  const site = capture(base, { targetId: "marker-factory-akl", confirmWar: true });
  assert.equal(site.ok, true);
  assert.equal(site.order.kind, "capture");
  assert.equal(site.order.targetId, "marker-factory-akl");
  assert.equal(site.order.targetKind, "site");
  assert.equal(site.order.targetOwner, "Kiwiland");
  assert.equal(site.order.targetLabel, "Auckland Works");
  assert.equal(site.order.toLng, 174.75);
  assert.equal(site.order.toLat, -36.86);
  assert.equal(site.target.targetKind, "site");
  assert.equal(site.target.siteKind, "economy");

  // A port: same, targetKind "site", siteKind "port".
  const port = capture(base, { targetId: "marker-port-auckland", confirmWar: true });
  assert.equal(port.ok, true);
  assert.equal(port.order.targetId, "marker-port-auckland");
  assert.equal(port.order.targetKind, "site");
  assert.equal(port.target.siteKind, "port");
  assert.equal(port.order.targetOwner, "Kiwiland");

  // A neutral third party: war is opened against Kaguland, not Kiwiland.
  const neutralAsk = capture(base, { targetId: "key-driftwood" });
  assert.equal(neutralAsk.ok, false);
  assert.equal(neutralAsk.needsWarConfirmation, true);
  assert.equal(neutralAsk.targetOwner, "Kaguland");
  assert.equal(neutralAsk.targetName, "Driftwood Landing");
  assert.equal(neutralAsk.targetId, "key-driftwood");
  const neutral = capture(base, { targetId: "key-driftwood", confirmWar: true });
  assert.equal(neutral.ok, true);
  assert.equal(neutral.warOpened.sideA[0], "Emutopia");
  assert.equal(neutral.warOpened.sideB[0], "Kaguland");
  assert.equal(neutral.world.wars.length, 1);
  assert.equal(warBetween(neutral.world, "Emutopia", "Kiwiland"), null, "no war with Kiwiland");

  // A key whose nominal owner is Kiwiland but whose recorded controller is
  // Kaguland: the controller is the polity war is opened against.
  const occupied = clone(snapshot());
  occupied.keySettlements["KIW-NA"][0].controller = "Kaguland";
  const ask = capture(occupied);
  assert.equal(ask.ok, false);
  assert.equal(ask.needsWarConfirmation, true);
  assert.equal(ask.targetOwner, "Kaguland");
  const made = capture(occupied, { confirmWar: true });
  assert.equal(made.ok, true);
  assert.equal(made.order.targetOwner, "Kaguland");
  assert.equal(made.order.targetLabel, "Auckland");
  assert.equal(made.warOpened.sideB[0], "Kaguland");

  // A key at war already: no confirmation is asked for and no war is opened.
  const atWar = withWar(["Emutopia"], ["Kaguland"]);
  const direct = capture(atWar, { targetId: "key-driftwood" });
  assert.equal(direct.ok, true);
  assert.equal(direct.warOpened, null);
  assert.equal(direct.world.wars.length, 1);
  assert.equal(direct.world.warOpenings, undefined);
});

test("capture refusals return the readable message and change nothing (own, friendly, ineffective, cooldown, committed, non-manoeuvre)", () => {
  const before = snapshot();
  const frozen = JSON.stringify(before);
  const cases = [
    [{ unitId: "emu-weak" }, UNIT_MAP_ORDER_MESSAGES.combatIneffective],
    [{ unitId: "emu-cool" }, UNIT_MAP_ORDER_MESSAGES.cooldown],
    [{ unitId: "emu-arty" }, UNIT_MAP_ORDER_MESSAGES.notManeuver],
    [{ unitId: "emu-garr" }, UNIT_MAP_ORDER_MESSAGES.notManeuver],
    [{ unitId: "emu-navy" }, UNIT_MAP_ORDER_MESSAGES.notManeuver],
    [{ unitId: "emu-engaged" }, UNIT_MAP_ORDER_MESSAGES.engaged],
    [{ unitId: "emu-committed" }, UNIT_MAP_ORDER_MESSAGES.engaged],
    [{ unitId: "emu-routed" }, UNIT_MAP_ORDER_MESSAGES.routed],
    [{ unitId: "emu-withdrawing" }, UNIT_MAP_ORDER_MESSAGES.withdrawing],
    [{ unitId: "emu-pending" }, UNIT_MAP_ORDER_MESSAGES.pending],
    [{ unitId: "emu-defeated" }, UNIT_MAP_ORDER_MESSAGES.defeated],
    [{ unitId: "kiw-inf" }, UNIT_MAP_ORDER_MESSAGES.notMine],
    [{ unitId: "missing" }, UNIT_MAP_ORDER_MESSAGES.unknownUnit],
    [{ player: "" }, UNIT_MAP_ORDER_MESSAGES.noPlayer],
    [{ targetId: "key-darwin" }, UNIT_MAP_ORDER_MESSAGES.ownSite],
    [{ targetId: "marker-port-darwin" }, UNIT_MAP_ORDER_MESSAGES.ownSite],
    [{ targetId: "" }, UNIT_MAP_ORDER_MESSAGES.targetUnknown],
    [{ targetId: "marker-airfield-akl" }, UNIT_MAP_ORDER_MESSAGES.notCapturable],
    [{ targetId: "marker-landmark-akl" }, UNIT_MAP_ORDER_MESSAGES.notCapturable],
    [{ targetId: "no-such-site" }, UNIT_MAP_ORDER_MESSAGES.notCapturable],
    [{ targetId: "key-auckland", confirmWar: true, unitId: "emu-weak" }, UNIT_MAP_ORDER_MESSAGES.combatIneffective],
  ];
  for (const [overrides, error] of cases) {
    const result = capture(before, overrides);
    assert.equal(result.ok, false, JSON.stringify(overrides));
    assert.equal(result.error, error, JSON.stringify(overrides));
    assert.equal(result.needsWarConfirmation, undefined, JSON.stringify(overrides));
    assert.equal(result.world, undefined);
  }
  assert.equal(JSON.stringify(before), frozen, "no refused call changed the world");
  assert.equal(before.wars, undefined, "no refusal opened a war");

  // Allied site: refused as friendly and no war is opened even if confirmed.
  const allied = withAlliance();
  const allyFrozen = JSON.stringify(allied);
  const allyResult = capture(allied, { confirmWar: true });
  assert.equal(allyResult.ok, false);
  assert.equal(allyResult.error, UNIT_MAP_ORDER_MESSAGES.friendlySite);
  assert.equal(allyResult.world, undefined);
  assert.equal(JSON.stringify(allied), allyFrozen);
  assert.equal(allied.wars, undefined);
});

// ---- replacement by Move / Attack / Hold ------------------------------------

test("Move, Attack and Hold replace or cancel a capture order", () => {
  const made = capture(snapshot(), { confirmWar: true });
  const world = made.world;
  assert.equal(world.pendingUnitOrders.find((order) => order.unitId === "emu-inf").kind, "capture");

  // Move replaces the capture order (the units array and orders are new).
  const moved = applyUnitMoveOrder(world, {
    unitId: "emu-inf", toLng: 150, toLat: -25, targetLabel: "Queensland", player: "Emutopia", gameDate: "2016-01-06", round: 5,
  });
  assert.equal(moved.ok, true);
  assert.equal(moved.order.kind, "move");
  assert.deepEqual(moved.world.pendingUnitOrders.filter((order) => order.unitId === "emu-inf").map((order) => order.kind), ["move"]);
  assert.equal(unitOf(moved.world, "emu-inf").status, "moving");
  assert.equal(moved.world.wars.length, 1, "the war opened by the capture order stays open");
  assert.equal(world.pendingUnitOrders.find((order) => order.unitId === "emu-inf").kind, "capture", "input world keeps its order");

  // Attack replaces the capture order (war is already open: no confirmation).
  const attacked = applyUnitAttackOrder(world, {
    unitId: "emu-inf", targetUnitId: "kiw-inf", player: "Emutopia", gameDate: "2016-01-06", round: 5,
  });
  assert.equal(attacked.ok, true);
  assert.equal(attacked.order.kind, "attack");
  assert.deepEqual(attacked.world.pendingUnitOrders.filter((order) => order.unitId === "emu-inf").map((order) => order.kind), ["attack"]);
  assert.equal(attacked.world.wars.length, 1, "no second war is opened");
  assert.equal(attacked.warOpened, null);

  // Hold cancels the capture order and leaves the formation on station.
  const held = applyUnitHoldOrder(world, { unitId: "emu-inf", player: "Emutopia", gameDate: "2016-01-06", round: 5 });
  assert.equal(held.ok, true);
  assert.equal(held.clearedOrder.kind, "capture");
  assert.equal(held.clearedOrder.id, "player-capture-emu-inf");
  assert.equal(unitOf(held.world, "emu-inf").status, "idle");
  assert.equal(unitOf(held.world, "emu-inf").posture, "holding");
  assert.equal(held.world.pendingUnitOrders.some((order) => order.unitId === "emu-inf"), false);
  assert.equal(held.world.pendingUnitOrders.length, 2, "other formations keep their orders");
  assert.equal(held.world.wars.length, 1);

  // A formation camped at the site under a capture order reads "capturing":
  // Move, Attack and Withdraw rules treat it as a free (non-engaged) unit.
  const capturing = {
    ...world,
    units: world.units.map((unit) => (unit.id === "emu-inf"
      ? { ...unit, status: "capturing", posture: "holding" }
      : unit)),
  };
  const capturingUnit = unitOf(capturing, "emu-inf");
  assert.equal(unitMapMoveBlockReason(capturingUnit, "Emutopia"), "", "a capturing formation can be moved");
  assert.equal(unitMapAttackBlockReason(capturingUnit, "Emutopia", unitOf(capturing, "kiw-inf"), capturing), "", "a capturing formation can attack");
  assert.equal(applyUnitMoveOrder(capturing, { unitId: "emu-inf", toLng: 150, toLat: -25, player: "Emutopia" }).ok, true);
  assert.equal(applyUnitAttackOrder(capturing, { unitId: "emu-inf", targetUnitId: "kiw-inf", player: "Emutopia" }).ok, true);
  assert.equal(applyUnitWithdrawOrder(capturing, { unitId: "emu-inf", player: "Emutopia" }).error, UNIT_MAP_ORDER_MESSAGES.notInContact, "Withdraw is only for a formation in contact");

  // Hold on a capturing formation: clears the capture order and its status.
  const heldCapturing = applyUnitHoldOrder(capturing, { unitId: "emu-inf", player: "Emutopia", gameDate: "2016-01-07", round: 6 });
  assert.equal(heldCapturing.ok, true);
  assert.equal(heldCapturing.clearedOrder.kind, "capture");
  const camped = unitOf(heldCapturing.world, "emu-inf");
  assert.equal(camped.status, "idle");
  assert.equal(camped.posture, "holding");
  assert.equal(camped.committedTo, undefined);
  assert.equal(heldCapturing.world.pendingUnitOrders.some((order) => order.unitId === "emu-inf"), false);
  assert.equal(heldCapturing.world.pendingUnitOrders.length, 2);

  // A stale "capturing" flag with no order is still cleared by Hold.
  const stale = {
    units: [{ id: "u", type: "infantry", ownerCode: "Emutopia", lng: 1, lat: 2, status: "capturing", posture: "holding" }],
    pendingUnitOrders: [],
  };
  const staleHeld = applyUnitHoldOrder(stale, { unitId: "u", player: "Emutopia" });
  assert.equal(staleHeld.ok, true);
  assert.equal(staleHeld.unit.status, "idle");
  assert.equal(staleHeld.unit.posture, "holding");
  assert.equal(staleHeld.clearedOrder, null);

  // Hold on a formation still marching under a capture order also cancels it.
  const heldEnRoute = applyUnitHoldOrder(world, { unitId: "emu-inf", player: "Emutopia" });
  assert.equal(heldEnRoute.ok, true);
  assert.equal(heldEnRoute.clearedOrder.kind, "capture");
  assert.equal(unitOf(heldEnRoute.world, "emu-inf").status, "idle");
});

// ---- normalizer and prune acceptance ---------------------------------------

test("the pending-order normalizer and prune keep a capture order's fields (contract §1.7)", () => {
  const made = capture(snapshot(), { confirmWar: true });
  const order = made.order;
  const expected = {
    id: "player-capture-emu-inf",
    unitId: "emu-inf",
    kind: "capture",
    targetId: "key-auckland",
    targetKind: "key",
    targetOwner: "Kiwiland",
    targetLabel: "Auckland",
    toLng: 174.76,
    toLat: -36.85,
    radiusKm: 0,
    untilRound: 0,
    issuedAt: "2016-01-05",
    issuedRound: 4,
  };

  const normalized = normalizePendingUnitOrders([order]);
  assert.equal(normalized.length, 1);
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(normalized[0][key], value, `normalizePendingUnitOrders keeps ${key}`);
  }

  // Full world normalization keeps the same order for the engine and the UI.
  const normalizedWorld = normalizeWorldState({ units: made.world.units, pendingUnitOrders: [order] });
  const kept = normalizedWorld.pendingUnitOrders.find((entry) => entry.unitId === "emu-inf");
  assert.ok(kept, "the capture order survives normalizeWorldState");
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(kept[key], value, `normalizeWorldState keeps ${key}`);
  }

  // Prune must never treat a capture order as an arrived Move — even when the
  // formation is standing on its target and is not flagged "moving".
  const atTarget = made.world.units.map((unit) => (unit.id === "emu-inf" ? { ...unit, lng: 174.76, lat: -36.85, status: "capturing" } : unit));
  const keptCamped = pruneSatisfiedUnitOrders(atTarget, made.world.pendingUnitOrders);
  assert.equal(keptCamped.some((entry) => entry.unitId === "emu-inf" && entry.kind === "capture"), true, "capture order kept while camped on the target");
  const idleAtTarget = made.world.units.map((unit) => (unit.id === "emu-inf" ? { ...unit, lng: 174.76, lat: -36.85, status: "idle" } : unit));
  const keptIdle = pruneSatisfiedUnitOrders(idleAtTarget, made.world.pendingUnitOrders);
  assert.equal(keptIdle.some((entry) => entry.unitId === "emu-inf" && entry.kind === "capture"), true, "capture order kept even when the unit is idle at the target");
});
