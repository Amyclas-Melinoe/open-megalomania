/*! Open Megalomania — fork: deterministic AI operational staff tests (Stage 4, contract §3.7), 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/operationalStaff.test.js
//
// The staff is what makes computer-run nations act on their own during a skip:
//   1. wars first — only with relation data, from round 2, on a nonzero skip,
//      only when coalitionPolicy.evaluateWarDeclaration says declare; at most
//      one new war per polity and never while already at war;
//   2. orders for non-player land manoeuvre formations with NO pending order of
//      any origin: capture the nearest undefended/weak-enough hostile key or
//      site, attack a weaker enemy in reach, march toward the nearest hostile
//      key/site/threat, defend a threatened own key, hold the line, or
//      withdraw/stand down when combat-ineffective — never at peace, never the
//      player's formations, and never a war opened through an order;
//   3. raises/reinforcements at war through raiseFormation / reinforceFormation,
//      which pay manpower.
// The tests also hold the staff to its purity promises: deterministic output,
// stable order regardless of input array order, no mutation, malformed worlds
// never throw, and a 500-unit planning call stays quick.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { STAFF_POLICY, planOperationalStaff } from "./operationalStaff.js";
import { resolveOperationalTurn } from "./operationalTurn.js";
import { normalizeKeySettlements, normalizeSupplyRules } from "./supply.js";
import { normalizeWorldState } from "./gameState.js";

// ---- fixtures ---------------------------------------------------------------

const clone = (value) => JSON.parse(JSON.stringify(value));

const key = (id, name, regionId, lng, lat, ownerCode) => ({
  id, name, regionId, kind: "city", city: name, lng, lat, population: 120000, administrative: true, ownerCode,
});

const formation = (id, name, ownerCode, lng, lat, overrides = {}) => ({
  id, name, ownerCode,
  type: "infantry", maneuverClass: "infantry", echelon: "battalion",
  strength: 100, readiness: 100, lng, lat, status: "idle", posture: "",
  ...overrides,
});

const war = (id, sideA, sideB, overrides = {}) => ({
  id, title: `${sideA[0]}–${sideB[0]} War`, status: "active", sideA, sideB, startedDate: "2026-01-01", ...overrides,
});

const pool = (manpowerPool) => ({
  stock: 720, cap: 720, dailyYield: 240, dailyUpkeep: 0,
  manpowerPool, manpowerBase: manpowerPool, shortfall: 0,
});

const supplyRulesFor = (overrides = {}) => normalizeSupplyRules({
  version: 1,
  flatCityYield: 120,
  startingStockOverrides: { Redland: 720, Blueland: 720 },
  startingManpowerOverrides: { Redland: 5000, Blueland: 500 },
  ...overrides,
});

const POLITY = {
  Playerland: { code: "PLA", name: "Playerland", status: "active" },
  Redland: { code: "RED", name: "Redland", status: "active" },
  Blueland: { code: "BLU", name: "Blueland", status: "active" },
  Greenland: { code: "GRN", name: "Greenland", status: "active" },
  Kiwiland: { code: "KIW", name: "Kiwiland", status: "active" },
};

const makeWorld = (overrides = {}) => ({
  ownerCodes: ["Playerland", "Redland", "Blueland"],
  polityOverrides: { Playerland: POLITY.Playerland, Redland: POLITY.Redland, Blueland: POLITY.Blueland },
  regionOwnershipOverrides: {},
  keySettlements: {},
  units: [],
  markers: [],
  wars: [],
  warOpenings: [],
  relations: [],
  agreements: [],
  pendingUnitOrders: [],
  ...overrides,
});

const ordersOf = (out, unitId) => out.orders.filter((entry) => entry.unitId === unitId);
const orderOf = (out, unitId) => out.orders.find((entry) => entry.unitId === unitId);
const pendingOf = (out, unitId) => out.world.pendingUnitOrders.find((entry) => entry.unitId === unitId);

// Four full Redland battalions against one weak Blueland battalion, with low
// Redland–Blueland relations and friendly relations to the human player.
const lowRelationWorld = (overrides = {}) => makeWorld({
  units: [
    formation("red-a", "1st Redland Rifles", "Redland", 0, 0),
    formation("red-b", "2nd Redland Rifles", "Redland", -0.01, 0),
    formation("red-c", "3rd Redland Rifles", "Redland", -0.02, 0),
    formation("red-d", "4th Redland Rifles", "Redland", -0.03, 0),
    formation("blue-weak", "Weak Blueland Battalion", "Blueland", 50, 50, { strength: 40 }),
    formation("player-guard", "Player Guard", "Playerland", 60, 60, { strength: 80 }),
  ],
  relations: [
    { a: "Redland", b: "Blueland", score: -80 },
    { a: "Redland", b: "Playerland", score: 50 },
    { a: "Blueland", b: "Playerland", score: 50 },
  ],
  ...overrides,
});

// ---- 1. orders at war -------------------------------------------------------

test("at war, captures the nearest undefended enemy key, marks the order staff and the engine takes the key", () => {
  const world = makeWorld({
    regionOwnershipOverrides: { "RED-E": "Redland", "BLU-W": "Blueland", "BLU-N": "Blueland", "PLA-N": "Playerland" },
    keySettlements: {
      "RED-E": [key("key-redport", "Redport", "RED-E", 0, 0, "Redland")],
      "BLU-W": [key("key-bluehaven", "Bluehaven", "BLU-W", 1.4, 0, "Blueland")],
      "BLU-N": [key("key-bluenorth", "Bluenorth", "BLU-N", 3.0, 0, "Blueland")],
      "PLA-N": [key("key-player", "Player City", "PLA-N", 20, 20, "Playerland")],
    },
    supplyRules: supplyRulesFor({ startingManpowerOverrides: { Redland: 5000, Blueland: 0 } }),
    supply: { Redland: pool(5000), Blueland: pool(0) },
    units: [
      formation("red-inf-1", "1st Redland Rifles", "Redland", 0.2, 0),
      formation("player-1st", "Player Guards", "Playerland", 60, 0),
    ],
    wars: [war("war-red-blue", ["Redland"], ["Blueland"])],
  });
  const before = clone(world);
  const out = planOperationalStaff(world, { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 30 });
  assert.deepEqual(world, before, "the input world is never mutated");

  const capture = orderOf(out, "red-inf-1");
  assert.ok(capture, "the Redland formation got an order");
  assert.equal(capture.owner, "Redland");
  assert.equal(capture.unitName, "1st Redland Rifles");
  assert.equal(capture.kind, "capture");
  assert.equal(capture.targetId, "key-bluehaven", "nearest undefended key, not the farther one");
  assert.equal(capture.ok, true);
  assert.equal(capture.reason, "capture-undefended-key");
  assert.equal(capture.error, undefined);

  const pending = pendingOf(out, "red-inf-1");
  assert.ok(pending, "the order is a pending order on the returned world");
  assert.equal(pending.kind, "capture");
  assert.equal(pending.targetId, "key-bluehaven");
  assert.equal(pending.targetOwner, "Blueland");
  assert.equal(pending.origin, "staff", "AI order origin is staff");
  assert.equal(out.world.pendingUnitOrders.some((entry) => entry.unitId === "player-1st"), false, "the player's formation is never ordered");
  assert.deepEqual(out.wars, [], "no relation data, so no declaration");
  assert.equal(out.world.wars.length, 1, "no extra war opened by the capture");
  assert.equal(out.world.warOpenings.length, 0);

  // The engine resolves the staff order like any other: the key changes hands.
  const resolved = resolveOperationalTurn(out.world, {
    elapsedDays: 30, fromDate: "2026-01-10", toDate: "2026-02-09", date: "2026-02-09", round: 5, seed: "staff-capture",
  });
  assert.equal(resolved.world.keySettlements["BLU-W"][0].controller, "Redland", "Redland captured Bluehaven");
  assert.equal(resolved.world.keySettlements["BLU-N"][0].controller, "", "the farther key was not captured in the same skip");
  assert.ok(resolved.events.some((event) => event.code === "OP_CAPTURE_COMPLETE" && /Bluehaven/.test(event.title)));

  // Raising: Redland (at war, with manpower) raises once; Blueland (no manpower) does not.
  const redRaises = out.raises.filter((entry) => entry.owner === "Redland");
  assert.equal(redRaises.length, 1);
  assert.equal(redRaises[0].kind, "raise");
  assert.equal(redRaises[0].ok, true);
  assert.equal(redRaises[0].cost, 1000);
  assert.equal(out.raises.some((entry) => entry.owner === "Blueland"), false);
});

test("at war, attacks a weaker enemy formation in reach and never an equal or stronger one", () => {
  // Weak enemy at 89 km: attack it, with no war opened by the order.
  const weakWorld = makeWorld({
    units: [
      formation("red-line", "Redline Battalion", "Redland", 0, 0),
      formation("blue-weak", "Blue Weak Battalion", "Blueland", 0.8, 0, { strength: 40 }),
      formation("blue-far", "Blue Far Battalion", "Blueland", 5, 0),
    ],
    wars: [war("war-red-blue", ["Redland"], ["Blueland"])],
  });
  const out = planOperationalStaff(weakWorld, { player: "Playerland", round: 5, elapsedDays: 10 });
  const attack = orderOf(out, "red-line");
  assert.ok(attack);
  assert.equal(attack.kind, "attack");
  assert.equal(attack.targetId, "blue-weak");
  assert.equal(attack.reason, "attack-weaker-enemy");
  assert.equal(attack.ok, true);
  const pending = pendingOf(out, "red-line");
  assert.equal(pending.kind, "attack");
  assert.equal(pending.targetUnitId, "blue-weak");
  assert.equal(pending.targetId, "blue-weak");
  assert.equal(pending.targetOwner, undefined, "attacks carry no capture target owner");
  assert.equal(pending.origin, "staff");
  assert.equal(out.world.wars.length, 1, "an attack at war never opens another war");
  assert.equal(out.world.warOpenings.length, 0);

  // Equal enemy at 55.6 km (inside the 60 km arrival radius) and armour at 133 km:
  // Redline is neither stronger than the equal battalion nor able to close, so
  // it gets no attack and no move; the engine's own combat is left to decide.
  const equalWorld = makeWorld({
    units: [
      formation("red-line", "Redline Battalion", "Redland", 0, 0),
      formation("blue-equal", "Blue Equal Battalion", "Blueland", 0.5, 0),
      formation("blue-armour", "Blue Armour", "Blueland", 1.2, 0, { type: "armor", maneuverClass: "armour" }),
    ],
    wars: [war("war-red-blue", ["Redland"], ["Blueland"])],
  });
  const out2 = planOperationalStaff(equalWorld, { player: "Playerland", round: 5, elapsedDays: 10 });
  assert.deepEqual(ordersOf(out2, "red-line"), [], "no attack on an equal or stronger formation, no move inside 60 km");
  // The stronger armour on the Blue side does see a weaker target and attacks it.
  const armourOrder = orderOf(out2, "blue-armour");
  assert.equal(armourOrder.kind, "attack");
  assert.equal(armourOrder.targetId, "red-line");
  assert.equal(armourOrder.ok, true);
  assert.equal(out2.world.pendingUnitOrders.some((entry) => entry.origin !== "staff"), false);
});

test("withdraws combat-ineffective formations in contact and holds routed or engaged ones", () => {
  const world = makeWorld({
    units: [
      formation("red-broken", "Broken Rifles", "Redland", 0.5, 0, { readiness: 35, status: "engaged", committedTo: "eng-1" }),
      formation("red-hungry", "Hungry Rifles", "Redland", 0.5, 0.2, { supplyState: "shortfall", status: "engaged", committedTo: "eng-2" }),
      formation("red-routed", "Routed Rifles", "Redland", 0.4, 0.3, { status: "routed" }),
      formation("blue-engaged", "Blue Engaged", "Blueland", 1.0, 0, { status: "engaged", committedTo: "eng-1" }),
      formation("blue-fresh", "Blue Fresh", "Blueland", 5, 5),
    ],
    wars: [war("war-red-blue", ["Redland"], ["Blueland"])],
  });
  const out = planOperationalStaff(world, { player: "Playerland", round: 5, elapsedDays: 5 });

  const broken = orderOf(out, "red-broken");
  assert.equal(broken.kind, "withdraw");
  assert.equal(broken.reason, "withdraw-ineffective");
  assert.equal(broken.ok, true);
  const brokenPending = pendingOf(out, "red-broken");
  assert.equal(brokenPending.kind, "withdraw");
  assert.equal(brokenPending.origin, "staff");
  assert.equal(out.world.units.find((unit) => unit.id === "red-broken").status, "withdrawing");

  const hungry = orderOf(out, "red-hungry");
  assert.equal(hungry.kind, "withdraw");
  assert.equal(hungry.reason, "withdraw-low-supply");
  assert.equal(hungry.ok, true);

  // A routed formation cannot take a Withdraw from the builder; it stands down
  // with Hold instead (the engine starts the next skip by clearing the routed flag).
  const routed = orderOf(out, "red-routed");
  assert.equal(routed.kind, "hold");
  assert.equal(routed.reason, "hold-routed");
  assert.equal(routed.ok, true);

  // An effective engaged formation holds the line. Hold clears any order, so no
  // pending order is written for it.
  const holding = orderOf(out, "blue-engaged");
  assert.equal(holding.kind, "hold");
  assert.equal(holding.reason, "hold-engaged");
  assert.equal(holding.ok, true);
  assert.equal(out.world.pendingUnitOrders.some((entry) => entry.unitId === "blue-engaged"), false);
  assert.equal(out.world.units.find((unit) => unit.id === "blue-engaged").status, "engaged", "Hold keeps the formation in its engagement");
  assert.equal(out.orders.every((entry) => entry.ok), true);
});

test("does not move, order or raise when there is no war", () => {
  const world = makeWorld({
    regionOwnershipOverrides: { "RED-E": "Redland", "BLU-W": "Blueland", "PLA-N": "Playerland" },
    keySettlements: {
      "RED-E": [key("key-redport", "Redport", "RED-E", 0, 0, "Redland")],
      "BLU-W": [key("key-bluehaven", "Bluehaven", "BLU-W", 1.4, 0, "Blueland")],
      "PLA-N": [key("key-player", "Player City", "PLA-N", 20, 20, "Playerland")],
    },
    supplyRules: supplyRulesFor({ startingManpowerOverrides: { Redland: 5000, Blueland: 5000 } }),
    supply: { Redland: pool(5000), Blueland: pool(5000) },
    units: [
      formation("red-idle", "1st Redland Rifles", "Redland", 0.2, 0),
      formation("blue-idle", "1st Blueland Infantry", "Blueland", 1.4, 0),
    ],
  });
  const out = planOperationalStaff(world, { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 30 });
  assert.deepEqual(out.orders, [], "no orders in peacetime");
  assert.deepEqual(out.raises, [], "no raising in peacetime");
  assert.deepEqual(out.wars, [], "no declaration without relation data");
  assert.equal(out.world, world, "an idle staff returns the very same world");
  assert.deepEqual(out.world.pendingUnitOrders, []);
});

test("respects existing pending orders of every origin and leaves them untouched", () => {
  const world = makeWorld({
    regionOwnershipOverrides: { "RED-E": "Redland", "BLU-W": "Blueland" },
    keySettlements: {
      "RED-E": [key("key-redport", "Redport", "RED-E", 0, 0, "Redland")],
      "BLU-W": [key("key-bluehaven", "Bluehaven", "BLU-W", 5, 0, "Blueland")],
    },
    units: [
      formation("red-ai-order", "Red AI-Ordered", "Redland", 0.2, 0),
      formation("red-player-order", "Red Player-Ordered", "Redland", 0.2, 0.1),
      formation("red-model-order", "Red Model-Ordered", "Redland", 0.2, 0.2),
      formation("red-free", "Red Free", "Redland", 0.2, 0.3),
      formation("blue-idle", "Blue Idle", "Blueland", 10, 5),
    ],
    pendingUnitOrders: [
      { id: "staff-1", unitId: "red-ai-order", kind: "move", toLng: 4, toLat: 4, origin: "staff", issuedAt: "2026-01-01", issuedRound: 4 },
      { id: "player-1", unitId: "red-player-order", kind: "move", toLng: 4.5, toLat: 4, issuedAt: "2026-01-01", issuedRound: 4 },
      { id: "model-1", unitId: "red-model-order", kind: "move", toLng: 5, toLat: 4, origin: "model", issuedAt: "2026-01-01", issuedRound: 4 },
    ],
    wars: [war("war-red-blue", ["Redland"], ["Blueland"])],
  });
  const out = planOperationalStaff(world, { player: "Playerland", round: 5, elapsedDays: 5 });
  assert.deepEqual(out.orders.filter((entry) => entry.owner === "Redland").map((entry) => entry.unitId), ["red-free"], "only the formation without a pending order is ordered");
  const free = orderOf(out, "red-free");
  assert.equal(free.kind, "capture");
  assert.equal(free.ok, true);
  for (const id of ["staff-1", "player-1", "model-1"]) {
    assert.deepEqual(out.world.pendingUnitOrders.find((entry) => entry.id === id), world.pendingUnitOrders.find((entry) => entry.id === id), `${id} is untouched`);
  }
  assert.equal(out.world.pendingUnitOrders.find((entry) => entry.unitId === "red-free").origin, "staff");
  // All three old orders are still present, with the new one appended.
  assert.equal(out.world.pendingUnitOrders.filter((entry) => ["red-ai-order", "red-player-order", "red-model-order"].includes(entry.unitId)).length, 3);
});

test("never orders or raises for the player's formations, even when the player is at war", () => {
  const world = makeWorld({
    regionOwnershipOverrides: { "RED-E": "Redland", "PLA-N": "Playerland", "BLU-W": "Blueland" },
    keySettlements: {
      "RED-E": [key("key-redport", "Redport", "RED-E", 0, 0, "Redland")],
      "PLA-N": [key("key-player", "Player City", "PLA-N", 1.4, 0, "Playerland")],
      "BLU-W": [key("key-bluehaven", "Bluehaven", "BLU-W", 10, 10, "Blueland")],
    },
    supplyRules: supplyRulesFor({ startingManpowerOverrides: { Redland: 5000, Playerland: 5000, Blueland: 5000 } }),
    supply: { Redland: pool(5000), Playerland: pool(5000), Blueland: pool(5000) },
    units: [
      formation("red-1", "1st Redland Rifles", "Redland", 0.2, 0),
      formation("player-front", "Player Front", "Playerland", 1.2, 0),
      formation("player-broken", "Player Broken", "Playerland", 1.0, 0.1, { readiness: 20, status: "engaged", committedTo: "e1" }),
      formation("blue-peace", "Blue Peace", "Blueland", 10, 10),
    ],
    wars: [war("war-red-player", ["Redland"], ["Playerland"])],
  });
  const out = planOperationalStaff(world, { player: "Playerland", gameDate: "2026-01-15", round: 5, elapsedDays: 30 });
  assert.ok(out.orders.length > 0, "Redland's staff acted");
  assert.equal(out.orders.every((entry) => entry.owner !== "Playerland"), true, "no order is ever issued for the player");
  const playerIds = ["player-front", "player-broken"];
  assert.equal(out.world.pendingUnitOrders.some((entry) => playerIds.includes(entry.unitId)), false, "no pending order for a player formation");
  assert.equal(out.raises.every((entry) => entry.owner !== "Playerland"), true, "no raising for the player");
  assert.equal(out.wars.some((entry) => entry.aggressor === "Playerland"), false, "the player never appears as a staff aggressor");
  assert.equal(out.raises.some((entry) => entry.owner === "Redland" && entry.ok), true, "Redland raised at its key");
  assert.equal(out.raises.some((entry) => entry.owner === "Blueland"), false, "Blueland is at peace and does not raise");
  assert.equal(out.orders.filter((entry) => entry.owner === "Blueland").length, 0, "Blueland is at peace and gets no orders");
  // The player's records are byte-identical: the staff only reads them.
  assert.deepEqual(out.world.units.filter((unit) => unit.ownerCode === "Playerland"), world.units.filter((unit) => unit.ownerCode === "Playerland"));
  const pendingOnPlayer = out.world.pendingUnitOrders.filter((entry) => playerIds.includes(entry.unitId));
  assert.deepEqual(pendingOnPlayer, []);
});

test("defends an own key under threat with the nearest available defender, others carry on", () => {
  const make = (blueStrength) => makeWorld({
    regionOwnershipOverrides: { "RED-E": "Redland", "BLU-W": "Blueland" },
    keySettlements: {
      "RED-E": [key("key-redport", "Redport", "RED-E", 0, 0, "Redland")],
      "BLU-W": [key("key-bluehaven", "Bluehaven", "BLU-W", 5, 0, "Blueland")],
    },
    units: [
      // A formation already under a manual/model order is not available to defend.
      formation("red-busy", "Red Busy", "Redland", 0.3, 0, { status: "moving" }),
      formation("red-near", "Red Near", "Redland", 1.0, 0),
      formation("red-far", "Red Far", "Redland", 2.0, 0),
      formation("blue-threat", "Blue Threat", "Blueland", 0.9, 0, { strength: blueStrength }),
    ],
    pendingUnitOrders: [
      { id: "busy-1", unitId: "red-busy", kind: "move", toLng: 5, toLat: 5, origin: "model" },
    ],
    wars: [war("war-red-blue", ["Redland"], ["Blueland"])],
  });

  // Threat equal in strength to Red Near: it cannot attack it, so it marches
  // to the threatened key. Red Busy (closer, but already ordered) is skipped;
  // Red Far is not the nearest defender and captures Bluehaven instead.
  const world = make(100);
  const out = planOperationalStaff(world, { player: "Playerland", round: 5, elapsedDays: 10 });
  const near = orderOf(out, "red-near");
  assert.ok(near);
  assert.equal(near.kind, "move");
  assert.equal(near.reason, "defend-key");
  assert.equal(near.targetId, "key-redport");
  assert.equal(near.toLng, 0);
  assert.equal(near.toLat, 0);
  assert.equal(near.ok, true);
  const nearPending = pendingOf(out, "red-near");
  assert.equal(nearPending.origin, "staff");
  assert.equal(nearPending.kind, "move");
  assert.equal(nearPending.toLng, 0);
  assert.equal(nearPending.toLat, 0);
  assert.deepEqual(ordersOf(out, "red-busy"), [], "a formation with an existing order is not re-tasked");
  const far = orderOf(out, "red-far");
  assert.equal(far.kind, "capture");
  assert.equal(far.targetId, "key-bluehaven");
  assert.equal(far.reason, "capture-undefended-key");

  // A weaker threatening enemy is attacked instead of letting it reach the key.
  const weakWorld = make(40);
  const out2 = planOperationalStaff(weakWorld, { player: "Playerland", round: 5, elapsedDays: 10 });
  const attack = orderOf(out2, "red-near");
  assert.equal(attack.kind, "attack");
  assert.equal(attack.targetId, "blue-threat");
  assert.equal(attack.reason, "defend-key-attack");
  assert.equal(attack.ok, true);
  assert.equal(pendingOf(out2, "red-near").kind, "attack");
});

test("avoids strongly covered sites unless the attacking formation is strong enough", () => {
  const make = (echelon) => makeWorld({
    regionOwnershipOverrides: { "RED-E": "Redland", "BLU-W": "Blueland" },
    keySettlements: {
      "RED-E": [key("key-redport", "Redport", "RED-E", 0, 0, "Redland")],
      "BLU-W": [key("key-bluehaven", "Bluehaven", "BLU-W", 1.4, 0, "Blueland")],
    },
    units: [
      formation("red-1", "Red Spearhead", "Redland", 0, 0, { echelon }),
      formation("blue-g1", "Blue Guard 1", "Blueland", 1.4, 0),
      formation("blue-g2", "Blue Guard 2", "Blueland", 1.45, 0),
    ],
    wars: [war("war-red-blue", ["Redland"], ["Blueland"])],
  });

  // One battalion (power 1.0) against two guarding battalions (coverage 2.0):
  // not strong enough to take the key — it marches towards it, no capture.
  const battalion = planOperationalStaff(make("battalion"), { player: "Playerland", round: 5, elapsedDays: 10 });
  const cautious = orderOf(battalion, "red-1");
  assert.equal(cautious.kind, "move");
  assert.equal(cautious.reason, "advance-to-enemy-key");
  assert.equal(cautious.targetId, "key-bluehaven");
  assert.equal(battalion.world.pendingUnitOrders.some((entry) => entry.unitId === "red-1" && entry.kind === "capture"), false);

  // A division (power 9.0) is strong enough; it captures the key in one order.
  const division = planOperationalStaff(make("division"), { player: "Playerland", round: 5, elapsedDays: 10 });
  const bold = orderOf(division, "red-1");
  assert.equal(bold.kind, "capture");
  assert.equal(bold.targetId, "key-bluehaven");
  assert.equal(bold.ok, true);
  assert.equal(pendingOf(division, "red-1").kind, "capture");
});

test("garrisons cover a site but do not threaten a key or make it unsafe for raising", () => {
  const world = makeWorld({
    regionOwnershipOverrides: { "RED-E": "Redland", "BLU-W": "Blueland" },
    keySettlements: {
      "RED-E": [key("key-redport", "Redport", "RED-E", 0, 0, "Redland")],
      "BLU-W": [key("key-bluehaven", "Bluehaven", "BLU-W", 5, 0, "Blueland")],
    },
    supplyRules: supplyRulesFor({ startingManpowerOverrides: { Redland: 5000, Blueland: 0 } }),
    supply: { Redland: pool(5000), Blueland: pool(0) },
    units: [
      // Red Spearhead sits 100 km from its own key with an enemy garrison 33 km
      // away from it; the static garrison is no threat to Redport, so the
      // formation takes the undefended Bluehaven instead of rushing home.
      formation("red-1", "Red Spearhead", "Redland", 1.2, 0),
      formation("blue-garr", "Blue Static Garrison", "Blueland", 0.9, 0, { type: "garrison", maneuverClass: "garrison", echelon: "brigade" }),
    ],
    wars: [war("war-red-blue", ["Redland"], ["Blueland"])],
  });
  const out = planOperationalStaff(world, { player: "Playerland", round: 5, elapsedDays: 10 });
  const red = orderOf(out, "red-1");
  assert.ok(red);
  assert.equal(red.kind, "capture", "a static garrison does not pull the nearest defender home");
  assert.equal(red.targetId, "key-bluehaven");
  assert.equal(red.reason, "capture-undefended-key");
  assert.equal(out.orders.some((entry) => entry.unitId === "blue-garr"), false, "garrisons are never given orders");
  const raise = out.raises.find((entry) => entry.owner === "Redland" && entry.kind === "raise");
  assert.ok(raise);
  assert.equal(raise.cityId, "key-redport", "the garrison does not make Redport unsafe");
});

test("garrisons count as site coverage: two garrison battalions deter a lone attacking battalion", () => {
  const world = makeWorld({
    regionOwnershipOverrides: { "RED-E": "Redland", "BLU-W": "Blueland" },
    keySettlements: {
      "RED-E": [key("key-redport", "Redport", "RED-E", 0, 0, "Redland")],
      "BLU-W": [key("key-bluehaven", "Bluehaven", "BLU-W", 1.4, 0, "Blueland")],
    },
    units: [
      formation("red-1", "Red Spearhead", "Redland", 0, 0),
      formation("blue-garr-1", "Blue Garrison 1", "Blueland", 1.4, 0, { type: "garrison", maneuverClass: "garrison" }),
      formation("blue-garr-2", "Blue Garrison 2", "Blueland", 1.42, 0, { type: "garrison", maneuverClass: "garrison" }),
    ],
    wars: [war("war-red-blue", ["Redland"], ["Blueland"])],
  });
  const out = planOperationalStaff(world, { player: "Playerland", round: 5, elapsedDays: 10 });
  const red = orderOf(out, "red-1");
  assert.ok(red);
  assert.equal(red.kind, "move", "two garrison battalions cover the key enough that a lone battalion does not storm it");
  assert.equal(red.reason, "advance-to-enemy-key");
  assert.equal(out.world.pendingUnitOrders.some((entry) => entry.unitId === "red-1" && entry.kind === "capture"), false);
  assert.equal(out.orders.some((entry) => entry.unitId.startsWith("blue-garr")), false, "garrisons stay on their station");
});

test("marches toward the nearest enemy key, site or threat when out of reach", () => {
  // No hostile sites: advance toward the nearest enemy formation.
  const threatWorld = makeWorld({
    units: [
      formation("red-1", "1st Redland Rifles", "Redland", 0, 0),
      formation("blue-1", "1st Blueland Infantry", "Blueland", 5, 0),
    ],
    wars: [war("war-red-blue", ["Redland"], ["Blueland"])],
  });
  const out = planOperationalStaff(threatWorld, { player: "Playerland", round: 5, elapsedDays: 10 });
  const move = orderOf(out, "red-1");
  assert.ok(move);
  assert.equal(move.kind, "move");
  assert.equal(move.reason, "advance-to-threat");
  assert.equal(move.targetId, "blue-1");
  assert.equal(move.toLng, 5);
  assert.equal(move.toLat, 0);
  assert.equal(move.ok, true);
  const pending = pendingOf(out, "red-1");
  assert.equal(pending.kind, "move");
  assert.equal(pending.toLng, 5);
  assert.equal(pending.toLat, 0);
  assert.equal(pending.origin, "staff");

  // A strongly covered key the battalion cannot take, far out of reach: march
  // toward the key itself ("nearest enemy key/site or threat").
  const keyWorld = makeWorld({
    regionOwnershipOverrides: { "RED-E": "Redland", "BLU-W": "Blueland" },
    keySettlements: {
      "RED-E": [key("key-redport", "Redport", "RED-E", 0, 0, "Redland")],
      "BLU-W": [key("key-bluehaven", "Bluehaven", "BLU-W", 5, 0, "Blueland")],
    },
    units: [
      formation("red-1", "1st Redland Rifles", "Redland", 0, 0),
      formation("blue-g1", "Blue Guard 1", "Blueland", 5, 0),
      formation("blue-g2", "Blue Guard 2", "Blueland", 5.05, 0),
    ],
    wars: [war("war-red-blue", ["Redland"], ["Blueland"])],
  });
  const out2 = planOperationalStaff(keyWorld, { player: "Playerland", round: 5, elapsedDays: 10 });
  const move2 = orderOf(out2, "red-1");
  assert.equal(move2.kind, "move");
  assert.equal(move2.reason, "advance-to-enemy-key");
  assert.equal(move2.targetId, "key-bluehaven");
  assert.equal(move2.toLng, 5);
  assert.equal(move2.toLat, 0);
  assert.equal(move2.ok, true);
});

test("records refused attempts with the builder's own error and a note", () => {
  // A malformed formation that reads as infantry by manoeuvre class but is
  // typed artillery: the staff sees a manoeuvre formation, the Move builder
  // refuses with its own words — the attempt is recorded as ok:false.
  const world = makeWorld({
    units: [
      formation("red-odd", "Odd Battery", "Redland", 0, 0, { type: "artillery", maneuverClass: "infantry" }),
      formation("blue-1", "1st Blueland Infantry", "Blueland", 0.8, 0),
    ],
    wars: [war("war-red-blue", ["Redland"], ["Blueland"])],
  });
  const out = planOperationalStaff(world, { player: "Playerland", round: 5, elapsedDays: 10 });
  const refused = orderOf(out, "red-odd");
  assert.ok(refused, "the refused attempt is recorded");
  assert.equal(refused.kind, "move");
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Artillery is a support arm/);
  assert.equal(refused.owner, "Redland");
  assert.equal(out.world.pendingUnitOrders.some((entry) => entry.unitId === "red-odd"), false, "no order was written");
  assert.equal(out.notes.some((note) => /Odd Battery/.test(note) && /refused/.test(note)), true, "the refusal is noted");
});

test("caps order attempts per polity and notes when the cap is reached", () => {
  const world = makeWorld({
    units: [
      formation("red-a", "Red A", "Redland", 0, 0),
      formation("red-b", "Red B", "Redland", 0.1, 0.1),
      formation("red-c", "Red C", "Redland", 0.2, 0.1),
      formation("blue-1", "Blue 1", "Blueland", 5, 0),
    ],
    wars: [war("war-red-blue", ["Redland"], ["Blueland"])],
  });
  const out = planOperationalStaff(world, { player: "Playerland", round: 5, elapsedDays: 10, maxOrdersPerPolity: 1 });
  const redOrders = out.orders.filter((entry) => entry.owner === "Redland");
  assert.equal(redOrders.length, 1);
  assert.equal(redOrders[0].unitId, "red-a", "units are visited in sorted id order");
  assert.equal(out.notes.some((note) => /Redland: order limit 1 reached/.test(note)), true);
  assert.equal(out.world.pendingUnitOrders.filter((entry) => ["red-a", "red-b", "red-c"].includes(entry.unitId)).length, 1);
  assert.equal(STAFF_POLICY.maxOrdersPerPolity, 24);
});

// ---- 2. war declarations ----------------------------------------------------

test("Tiny Planet (no relation data), round 1 and zero-day skips never declare war", () => {
  // Tiny Planet: the sandbox has no relations at all.
  const sandbox = lowRelationWorld({ relations: [] });
  const sandboxOut = planOperationalStaff(sandbox, { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 30 });
  assert.deepEqual(sandboxOut.wars, []);
  assert.equal(sandboxOut.world.wars, sandbox.wars, "no war record was added");
  assert.equal(sandboxOut.world.warOpenings, sandbox.warOpenings);

  // Relation data present, but round 1 is a quiet start.
  const roundOne = planOperationalStaff(lowRelationWorld(), { player: "Playerland", gameDate: "2026-01-10", round: 1, elapsedDays: 30 });
  assert.deepEqual(roundOne.wars, []);
  assert.equal(roundOne.world.wars.length, 0);

  // Round 2+ but the skip has no elapsed days (a forecast at zero time).
  const zeroDays = planOperationalStaff(lowRelationWorld(), { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 0 });
  assert.deepEqual(zeroDays.wars, []);
  assert.equal(zeroDays.world.wars.length, 0);

  // declareWars:false never starts a war even when the case is strong.
  const disabled = planOperationalStaff(lowRelationWorld(), { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 30, declareWars: false });
  assert.deepEqual(disabled.wars, []);
  assert.equal(disabled.world.wars.length, 0);
  assert.deepEqual(disabled.orders, [], "no war means nobody at war to order");
  assert.deepEqual(disabled.raises, []);
});

test("declares war only with low relations and a weaker target, opening through openWarAtOrderIssue with warOpenings", () => {
  const world = lowRelationWorld();
  const out = planOperationalStaff(world, { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 10 });
  assert.equal(out.wars.length, 1, "only Redland declares: it is strong and its relation with Blueland is -80");
  const entry = out.wars[0];
  assert.equal(entry.aggressor, "Redland");
  assert.equal(entry.target, "Blueland");
  assert.equal(entry.ok, true);
  assert.equal(typeof entry.warId, "string");
  assert.ok(entry.warId.startsWith("war-redland-blueland-"));
  assert.equal(typeof entry.score, "number");
  assert.ok(entry.score >= 8, `score ${entry.score}`);
  assert.match(entry.reason, /declare war on Blueland/);

  // The war record is a normal active war with sides, and the opening is queued
  // for the engine's timeline event and turnWarAndPeace's calls-to-arms.
  const opened = out.world.wars.find((record) => record.id === entry.warId);
  assert.ok(opened);
  assert.equal(opened.status, "active");
  assert.deepEqual(opened.sideA, ["Redland"]);
  assert.deepEqual(opened.sideB, ["Blueland"]);
  const opening = out.world.warOpenings.find((record) => record.warId === entry.warId);
  assert.ok(opening);
  assert.equal(opening.aggressor, "Redland");
  assert.equal(opening.target, "Blueland");
  assert.equal(opening.cause, "declaration");
  assert.equal(out.world.warOpenings.length, 1);

  // The same skip's orders act on the just-declared war (wars are planned first).
  assert.ok(out.orders.some((record) => record.owner === "Redland" && record.ok));

  // resolveOperationalTurn consumes the opening into an OP_WAR_OPEN event.
  const resolved = resolveOperationalTurn(out.world, {
    elapsedDays: 10, fromDate: "2026-01-10", toDate: "2026-01-20", date: "2026-01-20", round: 5, seed: "staff-war-opening",
  });
  assert.ok(resolved.events.some((event) => event.code === "OP_WAR_OPEN" && event.warId === entry.warId && /War begins: Redland attacks Blueland/.test(event.title)));
  assert.equal(resolved.world.warOpenings.length, 0, "the queue is consumed");

  // High relations: no case for war.
  const friendly = lowRelationWorld({
    relations: [
      { a: "Redland", b: "Blueland", score: -10 },
      { a: "Redland", b: "Playerland", score: 50 },
      { a: "Blueland", b: "Playerland", score: 50 },
    ],
  });
  assert.deepEqual(planOperationalStaff(friendly, { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 10 }).wars, []);

  // The stronger side is the one that declares: a weak Redland never attacks a
  // stronger Blueland (Blueland, now the strong side, declares on Redland).
  const reverse = lowRelationWorld({
    units: [
      formation("red-weak", "Weak Redland Battalion", "Redland", 0, 0, { strength: 30 }),
      formation("blue-a", "1st Blueland Infantry", "Blueland", 50, 50),
      formation("blue-b", "2nd Blueland Infantry", "Blueland", 50.05, 50),
      formation("blue-c", "3rd Blueland Infantry", "Blueland", 50.1, 50),
      formation("player-guard", "Player Guard", "Playerland", 60, 60, { strength: 80 }),
    ],
  });
  const reverseOut = planOperationalStaff(reverse, { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 10 });
  assert.equal(reverseOut.wars.some((record) => record.aggressor === "Redland"), false, "the weaker nation does not declare");
  assert.equal(reverseOut.wars.length, 1);
  assert.equal(reverseOut.wars[0].aggressor, "Blueland");
  assert.equal(reverseOut.wars[0].target, "Redland");
});

test("passes the human player to the war policy so attacking the player is penalised", () => {
  const world = makeWorld({
    units: [
      formation("red-a", "1st Redland Rifles", "Redland", 0, 0),
      formation("blue-a", "1st Blueland Infantry", "Blueland", 60, 60),
      formation("player-a", "Player Guards", "Playerland", 50, 50, { strength: 80 }),
    ],
    relations: [
      { a: "Redland", b: "Playerland", score: -50 },
      { a: "Redland", b: "Blueland", score: 50 },
      { a: "Blueland", b: "Playerland", score: 50 },
    ],
  });
  // Redland (power 1.0) vs Playerland (0.8) at -50: without the player penalty
  // the policy declares (score 16.3); with Playerland named as the player the
  // penalty drops the score below the threshold and nothing is declared.
  const withPlayer = planOperationalStaff(world, { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 10 });
  assert.deepEqual(withPlayer.wars, []);
  const withoutPlayer = planOperationalStaff(world, { player: "", gameDate: "2026-01-10", round: 5, elapsedDays: 10 });
  assert.equal(withoutPlayer.wars.length, 1);
  assert.equal(withoutPlayer.wars[0].aggressor, "Redland");
  assert.equal(withoutPlayer.wars[0].target, "Playerland");
  assert.equal(withoutPlayer.wars[0].ok, true);
});

test("accounts for defensive coalitions before declaring", () => {
  const coalitionWorld = (allied) => makeWorld({
    ownerCodes: ["Redland", "Blueland", "Kiwiland"],
    polityOverrides: { Redland: POLITY.Redland, Blueland: POLITY.Blueland, Kiwiland: POLITY.Kiwiland },
    units: [
      formation("red-a", "1st Redland Rifles", "Redland", 0, 0),
      formation("red-b", "2nd Redland Rifles", "Redland", -0.01, 0),
      formation("red-c", "3rd Redland Rifles", "Redland", -0.02, 0),
      formation("red-d", "4th Redland Rifles", "Redland", -0.03, 0),
      formation("blue-weak", "Weak Blueland Battalion", "Blueland", 50, 50, { strength: 40 }),
      formation("kiwi-a", "1st Kiwiland Rifles", "Kiwiland", 60, 60),
      formation("kiwi-b", "2nd Kiwiland Rifles", "Kiwiland", 60.01, 60),
      formation("kiwi-c", "3rd Kiwiland Rifles", "Kiwiland", 60.02, 60),
      formation("kiwi-d", "4th Kiwiland Rifles", "Kiwiland", 60.03, 60),
    ],
    agreements: allied
      ? [{ id: "ally-1", type: "alliance", status: "active", title: "Blue–Kiwi Alliance", parties: ["Blueland", "Kiwiland"] }]
      : [],
    relations: [
      { a: "Redland", b: "Blueland", score: -80 },
      { a: "Redland", b: "Kiwiland", score: -80 },
      { a: "Blueland", b: "Kiwiland", score: 50 },
    ],
  });

  // With Kiwiland bound to defend Blueland, the coalition outweighs Redland:
  // 4.0 against 0.4 + 4.0 — no declaration anywhere.
  const allied = planOperationalStaff(coalitionWorld(true), { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 10 });
  assert.deepEqual(allied.wars, []);
  assert.equal(allied.world.wars.length, 0);

  // Without the alliance, Redland declares on the weak Blueland — and not on
  // the equally strong Kiwiland.
  const alone = planOperationalStaff(coalitionWorld(false), { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 10 });
  assert.equal(alone.wars.length, 1);
  assert.equal(alone.wars[0].aggressor, "Redland");
  assert.equal(alone.wars[0].target, "Blueland");
  assert.equal(alone.wars[0].ok, true);
});

test("declares at most one war per polity per skip, picks the best score, and never declares while already at war", () => {
  const twoTargets = () => makeWorld({
    ownerCodes: ["Playerland", "Redland", "Blueland", "Greenland"],
    polityOverrides: { Playerland: POLITY.Playerland, Redland: POLITY.Redland, Blueland: POLITY.Blueland, Greenland: POLITY.Greenland },
    units: [
      formation("red-a", "1st Redland Rifles", "Redland", 0, 0),
      formation("red-b", "2nd Redland Rifles", "Redland", -0.01, 0),
      formation("red-c", "3rd Redland Rifles", "Redland", -0.02, 0),
      formation("red-d", "4th Redland Rifles", "Redland", -0.03, 0),
      formation("blue-weak", "Weak Blueland Battalion", "Blueland", 50, 50, { strength: 50 }),
      formation("green-weak", "Weak Greenland Battalion", "Greenland", 60, 60, { strength: 40 }),
    ],
    relations: [
      { a: "Redland", b: "Blueland", score: -50 },
      { a: "Redland", b: "Greenland", score: -80 },
      { a: "Redland", b: "Playerland", score: 60 },
      { a: "Blueland", b: "Greenland", score: 60 },
      { a: "Blueland", b: "Playerland", score: 60 },
      { a: "Greenland", b: "Playerland", score: 60 },
    ],
  });
  const out = planOperationalStaff(twoTargets(), { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 10 });
  const redWars = out.wars.filter((record) => record.aggressor === "Redland");
  assert.equal(redWars.length, 1, "at most one new war per polity per skip");
  assert.equal(redWars[0].target, "Greenland", "the best score wins: lower relations and a weaker target");
  assert.equal(redWars[0].ok, true);
  assert.ok(redWars[0].score > 0);
  assert.equal(out.wars.length, 1, "the weak nations make no case");
  assert.equal(out.world.wars.length, 1);
  assert.equal(out.world.warOpenings.length, 1);

  // Already at war: Redland declares no second war, even with a strong case.
  const busyWorld = twoTargets();
  busyWorld.wars = [war("war-red-blue", ["Redland"], ["Blueland"])];
  const busy = planOperationalStaff(busyWorld, { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 10 });
  assert.equal(busy.wars.some((record) => record.aggressor === "Redland"), false);
  assert.equal(busy.world.wars.length, 1, "the existing war is the only one");
  assert.equal(busy.world.warOpenings.length, 0);
});

// ---- 3. raises and reinforcements ------------------------------------------

test("raises one battalion at a safe controlled key through raiseFormation and pays manpower", () => {
  const world = makeWorld({
    regionOwnershipOverrides: { "RED-E": "Redland", "BLU-W": "Blueland", "PLA-N": "Playerland" },
    keySettlements: {
      "RED-E": [key("key-redport", "Redport", "RED-E", 0, 0, "Redland")],
      "BLU-W": [key("key-bluehaven", "Bluehaven", "BLU-W", 5, 0, "Blueland")],
      "PLA-N": [key("key-player", "Player City", "PLA-N", 20, 20, "Playerland")],
    },
    supplyRules: supplyRulesFor({ startingManpowerOverrides: { Redland: 5000, Blueland: 500 } }),
    supply: { Redland: pool(5000), Blueland: pool(500) },
    units: [
      formation("red-1", "1st Redland Rifles", "Redland", 0.2, 0),
      formation("blue-1", "1st Blueland Infantry", "Blueland", 10, 0),
    ],
    wars: [war("war-red-blue", ["Redland"], ["Blueland"])],
  });
  const out = planOperationalStaff(world, { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 30 });
  assert.equal(out.raises.length, 1, "only Redland raises: Blueland cannot afford a battalion");
  const raise = out.raises[0];
  assert.equal(raise.owner, "Redland");
  assert.equal(raise.kind, "raise");
  assert.equal(raise.ok, true);
  assert.equal(raise.cityId, "key-redport");
  assert.equal(raise.cost, 1000);
  assert.equal(raise.maneuverClass, "infantry");
  assert.ok(raise.unitId);
  assert.ok(raise.unitName);

  const created = out.world.units.find((unit) => unit.id === raise.unitId);
  assert.ok(created, "the raised formation is in the returned world");
  assert.equal(created.ownerCode, "Redland");
  assert.equal(created.echelon, "battalion");
  assert.equal(created.maneuverClass, "infantry");
  assert.equal(created.strength, 100);
  assert.equal(created.lng, 0);
  assert.equal(created.lat, 0);
  assert.equal(out.world.units.length, world.units.length + 1);
  assert.equal(out.world.supply.Redland.manpowerPool, 4000, "manpower was paid from the pool");
  assert.equal(out.world.warOpenings.length, 0, "no relation data, so no declaration");
  assert.equal(out.world.pendingUnitOrders.some((entry) => entry.unitId === raise.unitId), false, "a new formation waits for the next skip for its orders");
});

test("raises at a safe key when one is available and not at all without a controlled key", () => {
  const base = {
    regionOwnershipOverrides: { "RED-E": "Redland", "RED-W": "Redland", "BLU-W": "Blueland" },
    keySettlements: {
      "RED-E": [key("key-redfront", "Redfront", "RED-E", 0, 0, "Redland")],
      "RED-W": [key("key-redback", "Redback", "RED-W", -8, 0, "Redland")],
      "BLU-W": [key("key-bluehaven", "Bluehaven", "BLU-W", 0.9, 0, "Blueland")],
    },
    supplyRules: supplyRulesFor({ startingManpowerOverrides: { Redland: 5000, Blueland: 0 } }),
    supply: { Redland: pool(5000), Blueland: pool(0) },
    units: [
      formation("red-1", "1st Redland Rifles", "Redland", 0.1, 0),
      formation("blue-1", "1st Blueland Infantry", "Blueland", 1.0, 0),
    ],
    wars: [war("war-red-blue", ["Redland"], ["Blueland"])],
  };
  const world = makeWorld(base);
  const out = planOperationalStaff(world, { player: "Playerland", round: 5, elapsedDays: 10 });
  const raise = out.raises.find((entry) => entry.owner === "Redland" && entry.kind === "raise");
  assert.ok(raise);
  assert.equal(raise.ok, true);
  assert.equal(raise.cityId, "key-redback", "the key far from the enemy is preferred over the threatened one");
  assert.equal(out.world.units.find((unit) => unit.id === raise.unitId).lng, -8);

  // No controlled key settlement at all: no raising even with manpower.
  const noKey = makeWorld({
    ...base,
    regionOwnershipOverrides: {},
    keySettlements: {},
    supply: { Redland: pool(5000), Blueland: pool(0) },
  });
  const out2 = planOperationalStaff(noKey, { player: "Playerland", round: 5, elapsedDays: 10 });
  assert.deepEqual(out2.raises, []);
});

test("reinforces a depleted formation when manpower is plentiful and the raise budget allows", () => {
  const run = (manpowerPool, maxRaisesPerPolity) => {
    const world = makeWorld({
      regionOwnershipOverrides: { "RED-E": "Redland", "BLU-W": "Blueland" },
      keySettlements: {
        "RED-E": [key("key-redport", "Redport", "RED-E", 0, 0, "Redland")],
        "BLU-W": [key("key-bluehaven", "Bluehaven", "BLU-W", 10, 0, "Blueland")],
      },
      supplyRules: supplyRulesFor({ startingManpowerOverrides: { Redland: manpowerPool, Blueland: 0 } }),
      supply: { Redland: pool(manpowerPool), Blueland: pool(0) },
      units: [
        formation("red-1", "1st Redland Rifles", "Redland", 0.2, 0),
        formation("red-battered", "Battered Rifles", "Redland", 0.4, 0, { strength: 40 }),
        formation("blue-1", "1st Blueland Infantry", "Blueland", 10, 0),
      ],
      wars: [war("war-red-blue", ["Redland"], ["Blueland"])],
    });
    return planOperationalStaff(world, { player: "Playerland", round: 5, elapsedDays: 10, maxRaisesPerPolity });
  };

  // Two actions allowed and plenty of manpower: raise, then reinforce the
  // depleted battalion back to full strength (60 restored -> 600 manpower).
  const both = run(5000, 2);
  const bothRaises = both.raises.filter((entry) => entry.owner === "Redland");
  assert.deepEqual(bothRaises.map((entry) => entry.kind), ["raise", "reinforce"]);
  const reinforce = bothRaises[1];
  assert.equal(reinforce.ok, true);
  assert.equal(reinforce.unitId, "red-battered");
  assert.equal(reinforce.unitName, "Battered Rifles");
  assert.equal(reinforce.cost, 600);
  assert.equal(reinforce.restored, 60);
  assert.equal(both.world.units.find((unit) => unit.id === "red-battered").strength, 100);
  assert.equal(both.world.supply.Redland.manpowerPool, 5000 - 1000 - 600);
  assert.equal(both.raises.some((entry) => entry.owner === "Blueland"), false);

  // Default cap of one action per polity: only the new formation, no reinforcement.
  const capped = run(5000, 1);
  assert.deepEqual(capped.raises.filter((entry) => entry.owner === "Redland").map((entry) => entry.kind), ["raise"]);
  assert.equal(capped.world.units.find((unit) => unit.id === "red-battered").strength, 40);
  assert.equal(capped.world.supply.Redland.manpowerPool, 4000);

  // Manpower is not plentiful after the raise (500 left, reinforcement costs
  // 600): no reinforcement is attempted and the depleted formation stays so.
  const poor = run(1500, 2);
  assert.deepEqual(poor.raises.filter((entry) => entry.owner === "Redland").map((entry) => entry.kind), ["raise"]);
  assert.equal(poor.world.supply.Redland.manpowerPool, 500);
  assert.equal(poor.world.units.find((unit) => unit.id === "red-battered").strength, 40);
});

// ---- 4. phase toggles, determinism, malformed worlds, performance ----------

test("declareWars:false and raise:false disable only their own phase", () => {
  const phaseWorld = () => makeWorld({
    ownerCodes: ["Playerland", "Redland", "Blueland", "Greenland"],
    polityOverrides: { Playerland: POLITY.Playerland, Redland: POLITY.Redland, Blueland: POLITY.Blueland, Greenland: POLITY.Greenland },
    regionOwnershipOverrides: { "RED-E": "Redland", "BLU-W": "Blueland", "GRN-E": "Greenland" },
    keySettlements: {
      "RED-E": [key("key-redport", "Redport", "RED-E", 0, 0, "Redland")],
      "BLU-W": [key("key-bluehaven", "Bluehaven", "BLU-W", 50, 50, "Blueland")],
      "GRN-E": [key("key-greenfield", "Greenfield", "GRN-E", 60, 60, "Greenland")],
    },
    supplyRules: normalizeSupplyRules({
      version: 1, flatCityYield: 120,
      startingStockOverrides: { Redland: 720, Blueland: 720, Greenland: 720 },
      startingManpowerOverrides: { Redland: 5000, Blueland: 500, Greenland: 0 },
    }),
    supply: { Redland: pool(5000), Blueland: pool(500), Greenland: pool(0), Playerland: pool(0) },
    units: [
      formation("red-a", "1st Redland Rifles", "Redland", 0, 0),
      formation("red-b", "2nd Redland Rifles", "Redland", -0.01, 0),
      formation("red-c", "3rd Redland Rifles", "Redland", -0.02, 0),
      formation("red-d", "4th Redland Rifles", "Redland", -0.03, 0),
      formation("blue-weak", "Weak Blueland Battalion", "Blueland", 50, 50, { strength: 50 }),
      formation("green-weak", "Weak Greenland Battalion", "Greenland", 60, 60, { strength: 40 }),
    ],
    // Blueland and Greenland are already at war with each other; Redland is free.
    wars: [war("war-blue-green", ["Blueland"], ["Greenland"])],
    relations: [
      { a: "Redland", b: "Blueland", score: -50 },
      { a: "Redland", b: "Greenland", score: -80 },
      { a: "Redland", b: "Playerland", score: 60 },
      { a: "Blueland", b: "Greenland", score: -80 },
      { a: "Blueland", b: "Playerland", score: 60 },
      { a: "Greenland", b: "Playerland", score: 60 },
    ],
  });
  const call = (flags) => planOperationalStaff(phaseWorld(), { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 10, ...flags });

  // Default: Redland declares on the best target (Greenland), then orders and raises.
  const normal = call({});
  assert.equal(normal.wars.length, 1);
  assert.equal(normal.wars[0].aggressor, "Redland");
  assert.equal(normal.wars[0].target, "Greenland");
  assert.equal(normal.world.wars.length, 2, "one existing war plus the declared one");
  assert.equal(normal.world.warOpenings.length, 1);
  assert.deepEqual([...new Set(normal.orders.map((entry) => entry.owner))].sort(), ["Blueland", "Greenland", "Redland"]);
  assert.equal(normal.raises.some((entry) => entry.owner === "Redland" && entry.ok), true);
  assert.equal(normal.raises.some((entry) => entry.owner === "Blueland" || entry.owner === "Greenland"), false, "their pools cannot pay for a battalion");

  // declareWars:false: no new war. Redland is at peace -> no orders and no
  // raises for it; Blueland and Greenland still fight their existing war.
  const noWars = call({ declareWars: false });
  assert.deepEqual(noWars.wars, []);
  assert.equal(noWars.world.wars.length, 1);
  assert.equal(noWars.world.warOpenings.length, 0);
  assert.equal(noWars.orders.every((entry) => entry.owner !== "Redland"), true);
  assert.equal(noWars.orders.some((entry) => entry.owner === "Blueland"), true);
  assert.equal(noWars.orders.some((entry) => entry.owner === "Greenland"), true);
  assert.deepEqual(noWars.raises, []);

  // raise:false: war and orders still happen, no raise/reinforcement records.
  const noRaise = call({ raise: false });
  assert.equal(noRaise.wars.length, 1);
  assert.equal(noRaise.world.wars.length, 2);
  assert.ok(noRaise.orders.length > 0);
  assert.deepEqual(noRaise.raises, []);
  assert.equal(noRaise.world.units.length, phaseWorld().units.length, "no formation was added");
});

test("deterministic and stable: replay is identical, unit array order does not matter, input is untouched", async () => {
  const world = makeWorld({
    ownerCodes: ["Playerland", "Redland", "Blueland", "Greenland"],
    polityOverrides: { Playerland: POLITY.Playerland, Redland: POLITY.Redland, Blueland: POLITY.Blueland, Greenland: POLITY.Greenland },
    regionOwnershipOverrides: { "RED-E": "Redland", "BLU-W": "Blueland", "GRN-E": "Greenland" },
    keySettlements: {
      "RED-E": [key("key-redport", "Redport", "RED-E", 0, 0, "Redland")],
      "BLU-W": [key("key-bluehaven", "Bluehaven", "BLU-W", 50, 50, "Blueland")],
      "GRN-E": [key("key-greenfield", "Greenfield", "GRN-E", 60, 60, "Greenland")],
    },
    supplyRules: normalizeSupplyRules({
      version: 1, flatCityYield: 120,
      startingStockOverrides: { Redland: 720, Blueland: 720, Greenland: 720 },
      startingManpowerOverrides: { Redland: 5000, Blueland: 500, Greenland: 0 },
    }),
    supply: { Redland: pool(5000), Blueland: pool(500), Greenland: pool(0), Playerland: pool(0) },
    units: [
      formation("red-a", "1st Redland Rifles", "Redland", 0, 0),
      formation("red-b", "2nd Redland Rifles", "Redland", -0.01, 0),
      formation("red-c", "3rd Redland Rifles", "Redland", -0.02, 0),
      formation("red-d", "4th Redland Rifles", "Redland", -0.03, 0),
      formation("blue-weak", "Weak Blueland Battalion", "Blueland", 50, 50, { strength: 50 }),
      formation("green-weak", "Weak Greenland Battalion", "Greenland", 60, 60, { strength: 40 }),
    ],
    wars: [war("war-blue-green", ["Blueland"], ["Greenland"])],
    relations: [
      { a: "Redland", b: "Blueland", score: -50 },
      { a: "Redland", b: "Greenland", score: -80 },
      { a: "Redland", b: "Playerland", score: 60 },
      { a: "Blueland", b: "Greenland", score: -80 },
      { a: "Blueland", b: "Playerland", score: 60 },
      { a: "Greenland", b: "Playerland", score: 60 },
    ],
  });
  const before = clone(world);
  const options = { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 10, fromDate: "2026-01-01", toDate: "2026-01-11", seed: "abc|5|2026-01-01" };

  const first = planOperationalStaff(world, options);
  // Let the wall clock move on: the shared order builders would stamp a new
  // `updatedAt` on every touched formation if the staff let them through.
  await new Promise((resolve) => { setTimeout(resolve, 8); });
  const second = planOperationalStaff(clone(before), options);
  assert.deepEqual(first.orders, second.orders);
  assert.deepEqual(first.wars, second.wars);
  assert.deepEqual(first.raises, second.raises);
  assert.deepEqual(first.notes, second.notes);
  assert.equal(JSON.stringify(first.world.pendingUnitOrders), JSON.stringify(second.world.pendingUnitOrders));
  assert.equal(JSON.stringify(first.world.wars), JSON.stringify(second.world.wars));
  // The whole returned world, including every unit field, is identical between
  // the two runs: the staff restores the prior `updatedAt` the shared order
  // builders would otherwise stamp from the wall clock.
  assert.equal(JSON.stringify(first.world.units), JSON.stringify(second.world.units));
  assert.equal(JSON.stringify(first.world.supply), JSON.stringify(second.world.supply));
  assert.ok(first.orders.length > 0);
  assert.ok(first.wars.length > 0);
  assert.ok(first.raises.length > 0);
  assert.deepEqual(world, before, "the input world is never mutated");

  // Reversing the units (and keys) array must not change the staff's plan or
  // the order in which it visits polities and formations.
  const shuffled = {
    ...clone(before),
    units: [...clone(before).units].reverse(),
    keySettlements: Object.fromEntries(Object.entries(clone(before).keySettlements).reverse()),
  };
  const third = planOperationalStaff(shuffled, options);
  assert.deepEqual(third.orders, first.orders);
  assert.deepEqual(third.wars, first.wars);
  assert.deepEqual(third.raises, first.raises);
  assert.deepEqual(third.notes, first.notes);
  assert.equal(JSON.stringify(third.world.pendingUnitOrders), JSON.stringify(first.world.pendingUnitOrders));
  assert.equal(JSON.stringify(third.world.warOpenings), JSON.stringify(first.world.warOpenings));
});

test("never throws on malformed worlds and always returns the full result shape", () => {
  const inputs = [
    null, undefined, 0, 42, "world", [], true, {},
    { units: "nope" },
    {
      units: [null, 7, "x", { id: null }, { id: "u1", ownerCode: "Redland", lng: "bad", lat: null }],
      wars: "nope", warOpenings: 7, keySettlements: 5, pendingUnitOrders: { x: 1 }, relations: "bad",
      supply: [], polityOverrides: 3, ownerCodes: null, markers: "nope", regionOwnershipOverrides: 1,
      agreements: null, ownerSchema: 9, regionControl: "x", engagements: "y", markers2: {},
    },
    {
      units: [{ id: "u1", ownerCode: "Redland", type: "infantry", maneuverClass: "infantry", lng: 0, lat: 0, strength: "strong", readiness: "ready", status: null }],
      wars: [{ id: "w", status: "active", sideA: "Redland", sideB: ["Blueland"] }],
      keySettlements: { "RED-E": [{ id: "key-redport", name: "Redport", lng: 0, lat: 0, ownerCode: "Redland" }] },
      relations: [{ a: "Redland", b: "Blueland", score: "very low" }, null, 7],
      supplyRules: { version: 1, flatCityYield: "lots" },
      supply: { Redland: { manpowerPool: "many" } },
      polityOverrides: { Redland: null, Blueland: "ok" },
    },
  ];
  for (const input of inputs) {
    let out;
    assert.doesNotThrow(() => { out = planOperationalStaff(input, { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 30 }); }, `input: ${JSON.stringify(input)?.slice(0, 80)}`);
    assert.ok(out && typeof out === "object");
    assert.equal(Array.isArray(out.orders), true);
    assert.equal(Array.isArray(out.wars), true);
    assert.equal(Array.isArray(out.raises), true);
    assert.equal(Array.isArray(out.notes), true);
    assert.ok(out.world && typeof out.world === "object" && !Array.isArray(out.world));
    assert.equal(out.orders.every((entry) => typeof entry.owner === "string" && typeof entry.kind === "string" && typeof entry.ok === "boolean"), true);
    assert.equal(out.wars.every((entry) => typeof entry.aggressor === "string" && typeof entry.target === "string" && typeof entry.ok === "boolean"), true);
    assert.equal(out.raises.every((entry) => typeof entry.owner === "string" && typeof entry.kind === "string" && typeof entry.ok === "boolean"), true);
  }
  // Malformed options are tolerated too.
  assert.doesNotThrow(() => planOperationalStaff({}, null));
  assert.doesNotThrow(() => planOperationalStaff({}, { round: "x", elapsedDays: "y", maxOrdersPerPolity: "z", maxRaisesPerPolity: null }));
});

test("half-broken but readable worlds: good formations are ordered, junk is skipped", () => {
  const weird = {
    units: [
      null,
      { id: "red-ok", name: "OK Rifles", ownerCode: "Redland", type: "infantry", maneuverClass: "infantry", strength: 100, readiness: 100, lng: 0, lat: 0 },
      { id: "red-bad-coords", name: "Bad Coords", ownerCode: "Redland", type: "infantry", lng: "oops", lat: null },
      { id: "blue-ok", name: "Blue Rifles", ownerCode: "Blueland", type: "infantry", lng: 5, lat: 0 },
    ],
    wars: [{ id: "w", status: "active", sideA: ["Redland"], sideB: ["Blueland"] }, null, "junk"],
    keySettlements: { "RED-E": [{ id: "key-redport", name: "Redport", lng: "bad", lat: 1, ownerCode: "Redland" }] },
  };
  const out = planOperationalStaff(weird, { player: "Playerland", round: 5, elapsedDays: 10 });
  assert.equal(orderOf(out, "red-ok")?.ok, true, "the readable formation is ordered");
  assert.equal(out.orders.some((entry) => entry.unitId === "red-bad-coords"), false, "a formation with unreadable coordinates is skipped");
  assert.equal(out.orders.some((entry) => entry.unitId === ""), false);
  assert.deepEqual(out.wars, [], "no readable relations means no declaration");
  assert.equal(Array.isArray(out.raises), true);
});

// ---- 5. real scenario and performance --------------------------------------

test("Tiny Planet: quiet at peace; once attacked, the AI nation moves under staff orders and the player is untouched", () => {
  const bundle = JSON.parse(fs.readFileSync(new URL("../../scenarios/tiny-planet-test-range/tiny-planet-test-range.bundle.json", import.meta.url), "utf8"));
  const raw = bundle.data.world;
  const tiny = () => ({
    ...structuredClone(raw),
    keySettlements: normalizeKeySettlements(raw.keySettlements),
    supplyRules: normalizeSupplyRules(raw.supplyRules),
    pendingUnitOrders: [], wars: [], warOpenings: [], engagements: [], supply: {}, relations: [],
  });

  // At peace: Redland is the player and excluded; Blueland is at peace. Nothing happens.
  const peace = tiny();
  const quiet = planOperationalStaff(peace, { player: "Redland", gameDate: "2026-01-10", round: 5, elapsedDays: 30 });
  assert.deepEqual(quiet.orders, []);
  assert.deepEqual(quiet.wars, []);
  assert.deepEqual(quiet.raises, []);
  assert.equal(quiet.world, peace);

  // Once Redland attacks Blueland (a war exists), Blueland's staff acts on its
  // own: it raises and orders its land formations. Redland, the player, is not
  // ordered, and with no relation data the sandbox still sees no declaration.
  const atWar = { ...tiny(), wars: [war("war-red-blue", ["Redland"], ["Blueland"])] };
  const out = planOperationalStaff(atWar, { player: "Redland", gameDate: "2026-01-10", round: 5, elapsedDays: 30 });
  assert.deepEqual(out.wars, [], "Tiny Planet never declares war");
  assert.ok(out.orders.length > 0, "Blueland's staff issued orders");
  assert.equal(out.orders.every((entry) => entry.owner === "Blueland"), true, "only the AI nation is ordered");
  assert.equal(out.orders.every((entry) => entry.ok), true);
  const kinds = new Set(out.orders.map((entry) => entry.kind));
  assert.ok(kinds.has("capture") || kinds.has("attack") || kinds.has("move"));
  assert.ok(out.orders.some((entry) => entry.kind === "capture" || entry.kind === "attack"), "it takes the offensive");
  const expectedPending = out.orders.filter((entry) => entry.ok && entry.kind !== "hold").length;
  assert.equal(out.world.pendingUnitOrders.length, expectedPending);
  assert.equal(out.world.pendingUnitOrders.every((entry) => entry.origin === "staff"), true);
  assert.equal(out.world.pendingUnitOrders.every((entry) => String(entry.unitId).startsWith("blue-")), true, "no Redland formation gets a staff order");

  assert.ok(out.raises.length >= 1, "Blueland raised at war");
  assert.equal(out.raises.every((entry) => entry.owner === "Blueland" && entry.ok), true);

  const redBefore = atWar.units.filter((unit) => unit.ownerCode === "Redland");
  const blueBefore = atWar.units.filter((unit) => unit.ownerCode === "Blueland");
  assert.deepEqual(out.world.units.filter((unit) => unit.ownerCode === "Redland"), redBefore, "Redland's formations are untouched");
  const blueAfter = out.world.units.filter((unit) => unit.ownerCode === "Blueland");
  assert.ok(blueAfter.length > blueBefore.length, "a new Blueland formation was raised");

  // The engine resolves the staff's orders: Blueland formations actually move.
  const resolved = resolveOperationalTurn(out.world, {
    elapsedDays: 30, fromDate: "2026-01-10", toDate: "2026-02-09", date: "2026-02-09", round: 5, seed: "staff-tiny",
  });
  const moved = resolved.world.units.some((unit) => {
    if (unit.ownerCode !== "Blueland") return false;
    const before = blueBefore.find((entry) => entry.id === unit.id);
    return !before || before.lng !== unit.lng || before.lat !== unit.lat || before.status !== unit.status;
  });
  assert.ok(moved, "Blueland's formations moved under staff orders");
  assert.ok(resolved.events.length > 0);
  // The engine's war resolution may move the player's formations in combat,
  // but the staff never gave them an order: every surviving pending order is
  // still a Blueland one, and none of the player's formations ever carried a
  // staff order into the skip.
  assert.equal(resolved.world.pendingUnitOrders.every((entry) => String(entry.unitId).startsWith("blue-")), true, "the staff never ordered a Redland formation");
  assert.equal(out.world.pendingUnitOrders.some((entry) => String(entry.unitId).startsWith("red-")), false);
});

test("legacy short-code region controllers are resolved to display names and the returned world is repaired", () => {
  // How normalizeWorldState leaves a raw bundle world whose polities still
  // carry legacy `code`s: region ownership is keyed by the short code while
  // formations, key owners and wars say the full display name. The staff
  // resolves RED/BLU to Redland/Blueland and plans on a world whose owner
  // fields are all the display name, so the builders and the land engine agree.
  const world = makeWorld({
    polityOverrides: {
      Playerland: { ...POLITY.Playerland, code: "PLA" },
      Redland: { ...POLITY.Redland, code: "RED" },
      Blueland: { ...POLITY.Blueland, code: "BLU" },
    },
    regionOwnershipOverrides: { "RED-E": "RED", "BLU-W": "BLU", "PLA-N": "PLA" },
    keySettlements: {
      "RED-E": [key("key-redport", "Redport", "RED-E", 0, 0, "Redland")],
      "BLU-W": [key("key-bluehaven", "Bluehaven", "BLU-W", 1.4, 0, "Blueland")],
      "PLA-N": [key("key-player", "Player City", "PLA-N", 20, 20, "Playerland")],
    },
    supplyRules: supplyRulesFor({ startingManpowerOverrides: { Redland: 5000, Blueland: 0 } }),
    supply: { Redland: pool(5000), Blueland: pool(0) },
    units: [
      formation("red-inf-1", "1st Redland Rifles", "Redland", 0.2, 0),
      formation("player-1st", "Player Guards", "Playerland", 60, 0),
    ],
    wars: [war("war-red-blue", ["Redland"], ["Blueland"])],
  });
  const before = clone(world);
  const out = planOperationalStaff(world, { player: "Playerland", gameDate: "2026-01-10", round: 5, elapsedDays: 30 });
  assert.deepEqual(world, before, "the mixed-world input is not mutated");
  assert.equal(world.regionOwnershipOverrides["BLU-W"], "BLU", "the input keeps its codes");

  // Returned world: canonical display names, matching units and wars.
  assert.equal(out.world.regionOwnershipOverrides["RED-E"], "Redland");
  assert.equal(out.world.regionOwnershipOverrides["BLU-W"], "Blueland");
  assert.equal(out.world.regionOwnershipOverrides["PLA-N"], "Playerland");

  // RED/BLU controllers were recognised as the real nations: the capture and
  // the raise happen, and no phantom "BLU" war is opened by the capture.
  const capture = orderOf(out, "red-inf-1");
  assert.ok(capture);
  assert.equal(capture.owner, "Redland");
  assert.equal(capture.kind, "capture");
  assert.equal(capture.targetId, "key-bluehaven");
  assert.equal(capture.ok, true);
  const pending = pendingOf(out, "red-inf-1");
  assert.equal(pending.origin, "staff");
  assert.equal(pending.targetOwner, "Blueland", "the capture targets the display-name owner, not BLU");
  assert.equal(out.world.wars.length, 1, "no phantom war against the short code");
  assert.equal(out.world.warOpenings.length, 0);
  assert.equal(out.orders.every((entry) => entry.owner === "Redland"), true, "no phantom RED/BLU polity was visited");
  const raise = out.raises.find((entry) => entry.owner === "Redland");
  assert.ok(raise);
  assert.equal(raise.ok, true);
  assert.equal(raise.cityId, "key-redport", "raiseFormation accepted the display-name controller");
  assert.equal(out.world.units.some((unit) => unit.id === raise.unitId && unit.ownerCode === "Redland"), true);
  assert.equal(out.world.supply.Redland.manpowerPool, 4000);

  // The engine takes the key from the repaired world.
  const resolved = resolveOperationalTurn(out.world, {
    elapsedDays: 30, fromDate: "2026-01-10", toDate: "2026-02-09", date: "2026-02-09", round: 5, seed: "staff-mixed-identity",
  });
  assert.equal(resolved.world.keySettlements["BLU-W"][0].controller, "Redland");
  assert.ok(resolved.events.some((event) => event.code === "OP_CAPTURE_COMPLETE" && /Bluehaven/.test(event.title)));
});

test("a Tiny Planet world in the real game convention (legacy polity codes stripped before normalizeWorldState) gives the same staff actions as the raw world", () => {
  const bundle = JSON.parse(fs.readFileSync(new URL("../../scenarios/tiny-planet-test-range/tiny-planet-test-range.bundle.json", import.meta.url), "utf8"));
  const raw = bundle.data.world;
  const opening = war("war-red-blue", ["Redland"], ["Blueland"]);
  const rawWorld = {
    ...structuredClone(raw),
    keySettlements: normalizeKeySettlements(raw.keySettlements),
    supplyRules: normalizeSupplyRules(raw.supplyRules),
    pendingUnitOrders: [], wars: [opening], warOpenings: [], engagements: [], supply: {}, relations: [],
  };
  // Real game worlds have no legacy `code` on their polities; stripping it
  // makes normalizeWorldState keep display names everywhere (units, keys,
  // region ownership and war sides all agree).
  const stripped = { ...structuredClone(raw), wars: [opening], warOpenings: [], pendingUnitOrders: [], engagements: [], supply: {}, relations: [] };
  for (const polity of Object.values(stripped.polityOverrides)) delete polity.code;
  const normalized = normalizeWorldState(stripped);
  const options = { player: "Redland", gameDate: "2026-01-10", round: 5, elapsedDays: 30 };

  const fromRaw = planOperationalStaff(rawWorld, options);
  const fromNormalized = planOperationalStaff(normalized, options);
  assert.deepEqual(fromNormalized.orders, fromRaw.orders, "the same orders, whatever spelling the world arrived in");
  assert.deepEqual(fromNormalized.raises, fromRaw.raises);
  assert.deepEqual(fromNormalized.wars, fromRaw.wars);
  assert.equal(JSON.stringify(fromNormalized.world.pendingUnitOrders), JSON.stringify(fromRaw.world.pendingUnitOrders));

  // Blueland (the AI nation) takes the offensive and raises; Redland (the
  // player, at war) is never ordered or raised for, and no phantom war exists.
  assert.ok(fromNormalized.orders.some((entry) => entry.kind === "capture" && entry.targetId === "key-redport"));
  assert.equal(fromNormalized.orders.every((entry) => entry.owner === "Blueland"), true);
  assert.equal(fromNormalized.raises.some((entry) => entry.owner === "Blueland" && entry.kind === "raise" && entry.ok && entry.cityId === "key-bluestone"), true);
  assert.equal(fromNormalized.world.wars.length, 1, "only the existing Redland–Blueland war");
  assert.equal(fromNormalized.world.warOpenings.length, 0);

  // The engine resolves the normalized world and acts on the staff's orders.
  const resolved = resolveOperationalTurn(fromNormalized.world, {
    elapsedDays: 30, fromDate: "2026-01-10", toDate: "2026-02-09", date: "2026-02-09", round: 5, seed: "staff-tiny-normalized",
  });
  assert.ok(resolved.events.length > 0, "engine events were produced");
  assert.equal(resolved.world.pendingUnitOrders.every((entry) => String(entry.unitId).startsWith("blue-")), true, "no Redland formation was ever given a staff order");
});

test("500-unit x 30-day planning stays quick and well-behaved", () => {
  const owners = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"];
  const polityOverrides = { Playerland: POLITY.Playerland };
  const regionOwnershipOverrides = {};
  const keySettlements = {};
  const units = [];
  const supply = {};
  const startingManpowerOverrides = {};
  owners.forEach((owner, ownerIndex) => {
    polityOverrides[owner] = { code: owner.slice(0, 3).toUpperCase(), name: owner, status: "active" };
    regionOwnershipOverrides[`${owner}-R`] = owner;
    keySettlements[`${owner}-R`] = [key(`key-${owner.toLowerCase()}`, `${owner} City`, `${owner}-R`, ownerIndex * 20 - 40, ownerIndex * 5, owner)];
    supply[owner] = pool(3000);
    startingManpowerOverrides[owner] = 3000;
    for (let index = 0; index < 100; index += 1) {
      const type = index % 13 === 0 ? "garrison" : index % 11 === 0 ? "artillery" : index % 7 === 0 ? "armor" : "infantry";
      const echelon = index % 10 === 0 ? "division" : index % 5 === 0 ? "brigade" : "battalion";
      const klass = type === "armor" ? "armour" : type === "garrison" ? "garrison" : type === "artillery" ? "artillery" : "infantry";
      units.push({
        id: `u-${owner.toLowerCase()}-${String(index).padStart(3, "0")}`,
        name: `${owner} ${index + 1}`,
        ownerCode: owner,
        type, maneuverClass: klass, echelon,
        strength: 70 + (index % 31),
        readiness: 70 + (index % 31),
        lng: -50 + (index % 20) * 5 + (ownerIndex % 3),
        lat: -20 + Math.floor(index / 20) * 8 + ownerIndex * 3,
        status: "idle",
        posture: "",
      });
    }
  });
  const relations = [];
  for (let i = 0; i < owners.length; i += 1) {
    for (let j = i + 1; j < owners.length; j += 1) {
      relations.push({ a: owners[i], b: owners[j], score: (owners[i] === "Epsilon" || owners[j] === "Epsilon") ? -40 : -60 });
    }
    relations.push({ a: owners[i], b: "Playerland", score: 60 });
  }
  const world = makeWorld({
    ownerCodes: ["Playerland", ...owners],
    polityOverrides,
    regionOwnershipOverrides,
    keySettlements,
    units,
    // Two wars keep four of the five AI nations fighting; the fifth weighs a
    // declaration but is not strong enough against a peer.
    wars: [war("war-a-b", ["Alpha"], ["Beta"]), war("war-g-d", ["Gamma"], ["Delta"])],
    relations,
    supplyRules: supplyRulesFor({ startingManpowerOverrides }),
    supply,
  });
  assert.equal(world.units.length, 500);

  const started = performance.now();
  const out = planOperationalStaff(world, { player: "Playerland", gameDate: "2026-02-01", round: 6, elapsedDays: 30 });
  const elapsedMs = performance.now() - started;

  assert.ok(out.orders.length > 0, "the staff ordered formations");
  assert.ok(out.orders.length <= 4 * STAFF_POLICY.maxOrdersPerPolity, `orders ${out.orders.length} stay within the per-polity cap`);
  assert.equal(out.orders.every((entry) => entry.owner !== "Playerland"), true);
  assert.equal(out.wars.some((entry) => entry.aggressor === "Epsilon"), false, "no declaration against an equal peer");
  assert.ok(out.raises.length <= 4, "at most one raise per at-war polity per skip");
  assert.ok(out.raises.every((entry) => entry.kind === "raise" && entry.ok));
  assert.equal(out.world.supply.Alpha.manpowerPool, 2000, "each raised battalion paid 1000 manpower");
  assert.ok(out.world.pendingUnitOrders.every((entry) => entry.origin === "staff" && String(entry.unitId).startsWith("u-")));
  assert.ok(elapsedMs < 400, `staff planning for 500 units x 30 days took ${elapsedMs.toFixed(1)} ms; expected well under 400 ms (target ~150 ms or less)`);
  // The plan itself is a pure function of the world.
  const again = planOperationalStaff(world, { player: "Playerland", gameDate: "2026-02-01", round: 6, elapsedDays: 30 });
  assert.deepEqual(again.orders, out.orders);
  assert.deepEqual(again.wars, out.wars);
  assert.deepEqual(again.raises, out.raises);
  // eslint-disable-next-line no-console
  console.log(`# staff 500u x 30d planning: ${elapsedMs.toFixed(1)} ms (${out.orders.length} orders, ${out.wars.length} wars, ${out.raises.length} raises)`);
});
