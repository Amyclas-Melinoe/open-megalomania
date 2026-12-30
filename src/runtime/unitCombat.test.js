/*! Open Megalomania — fork: operational land combat rules acceptance tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/unitCombat.test.js
//
// The Stage 1 acceptance matrix for runtime/unitCombat.js (stage12-contracts.md
// "Combat modules"): constants and power helpers, hostility (war/peace/allies),
// ZoC contact with no tunnelling, micro-step movement, clustering, frontage and
// reserves, automatic support and its cap, readiness power, attrition
// calibration, momentum/push-back/rout reset + interval, Withdraw losses and
// cooldown, war-opening events, coalesced deterministic events, 4x6h vs 1 day,
// determinism, save round-trip and a 500-unit/30-day performance sanity check.
//
// Fixtures sit on the Tiny Planet freeform map (10 km per degree): 1° of stored
// longitude or latitude at the equator is about 10 km. A 40 km infantry ZoC is
// therefore about 4°, and contact at 30–40 km is 3–4°.
//
// All tests import the module through a namespace so a missing optional export
// fails only its own test rather than the file.

import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

import * as Combat from "./unitCombat.js";
import { mapKm, worldMeasureOf } from "../../server/mapDistance.js";
import { normalizeEngagements } from "./unitEngagements.js";

const {
  COMBAT_CONSTANTS: C,
  CLASS_POWER,
  basePower,
  readinessFactorOf,
  resolveOperationalLand,
  areFriendly,
  warBetween,
} = Combat;

const PROJ = { type: "freeform", aspect: 2, scale: { from: [0, 0], to: [1, 0], km: 10 } };
const MEASURE = worldMeasureOf({ projection: PROJ });
const WAR = { id: "war-test", title: "Redland–Blueland War", status: "active", sideA: ["Redland"], sideB: ["Blueland"] };
const war = (over = {}) => ({ ...WAR, ...over });

const unit = (id, owner, lng, lat, over = {}) => ({
  id,
  name: id,
  type: "infantry",
  ownerCode: owner,
  strength: 100,
  lng,
  lat,
  status: "idle",
  posture: "",
  echelon: "battalion",
  maneuverClass: "infantry",
  ...over,
});

// `world({ units, wars, pendingUnitOrders, engagements, warOpenings })` — one
// Tiny Planet world at war with Blueland unless the fixture overrides it.
const world = (over = {}) => ({
  projection: PROJ,
  wars: [war()],
  units: [],
  pendingUnitOrders: [],
  engagements: [],
  warOpenings: [],
  ...over,
});

const run = (w, opts = {}) => resolveOperationalLand(w, {
  fromDate: "2026-01-01",
  toDate: "2026-01-01",
  date: "2026-01-01",
  round: 1,
  seed: "test",
  ...opts,
});

const byId = (out, id) => out.world.units.find((entry) => entry.id === id);
const recs = (out) => out.world.engagements;
const recOf = (out, unitId) => recs(out).find((rec) => rec.members.some((member) => member.unitId === unitId)) || null;
const roleOf = (rec, unitId) => rec?.members.find((member) => member.unitId === unitId)?.role ?? null;
const sideOf = (rec, owner) => rec.sides.findIndex((side) => side.owners.some((name) => name.toLowerCase() === owner.toLowerCase()));
const gapKm = (a, b) => mapKm(MEASURE, a.lng, a.lat, b.lng, b.lat);
const eventCodes = (out) => out.events.map((entry) => entry.code || "");
const hasEvent = (out, pattern) => out.events.some((entry) => pattern.test(entry.code || "") || pattern.test(entry.title || ""));
const pushEvents = (out) => out.events.filter((entry) => entry.code === "OP_PUSHBACK" || /push-back|pushed back/i.test(`${entry.title} ${entry.description}`));
const withdrawEvents = (out) => out.events.filter((entry) => entry.code === "OP_WITHDRAW" || /withdraw/i.test(`${entry.title} ${entry.description}`));
const contactEvents = (out) => out.events.filter((entry) => entry.code === "OP_CONTACT" || /^contact/i.test(entry.title || ""));
const isEngaged = (u) => u && u.status === "engaged" && Boolean(u.committedTo);
const active = (out) => recs(out).filter((rec) => rec.status === "active");

// A saved record for seeding existing engagements (momentum / interval tests).
const storedRecord = (over = {}) => ({
  id: "eng-war-test-blueland-redland",
  warId: "war-test",
  status: "active",
  startedAt: "2026-01-01",
  lastEventDate: "2026-01-01",
  elapsedDays: 0.25,
  sides: [
    { owners: ["Redland"], contact: { lng: 0, lat: 0 }, momentum: 0, engagedPower: 1, supportPower: 0, effectivePower: 1, readinessFactor: 1, holdingBonus: 1 },
    { owners: ["Blueland"], contact: { lng: 0, lat: 3 }, momentum: 0, engagedPower: 1, supportPower: 0, effectivePower: 1, readinessFactor: 1, holdingBonus: 1 },
  ],
  members: [
    { unitId: "red-a", owner: "Redland", side: 0, role: "engaged", power: 1, loss: 0 },
    { unitId: "blue-a", owner: "Blueland", side: 1, role: "engaged", power: 1, loss: 0 },
  ],
  contact: { lng: 0, lat: 1.5 },
  zoneRadiusKm: 45,
  escalation: "contact",
  losses: {},
  log: [],
  lastEvent: "",
  sincePushbackHours: 6,
  advanceKm: 5,
  ...over,
});

// ===========================================================================
// Constants, power and readiness helpers
// ===========================================================================

test("COMBAT_CONSTANTS carries the contract values and is frozen", () => {
  assert.ok(Object.isFrozen(C));
  const expected = {
    FRONTAGE: 9,
    RESERVE_SHARE: 0.25,
    RESERVE_LOSS_SHARE: 0.25,
    SUPPORT_SHARE: 0.25,
    SUPPORT_CAP: 0.5,
    SUPPORT_RADIUS_KM: 60,
    ATTRITION_K: 10,
    PUSHBACK_KM: 20,
    ADVANCE_KM: 5,
    PUSHBACK_THRESHOLD: 1.5,
    PUSHBACK_BREAK_STRENGTH: 0.35,
    PUSHBACK_MIN_INTERVAL_HOURS: 6,
    DISENGAGE_LOSS_MULT: 1.5,
    WITHDRAW_SAFE_KM: 15,
    WITHDRAW_COOLDOWN_HOURS: 12,
    MICROSTEP_MAX_KM: 10,
    MICROSTEP_MAX_DAYS: 0.05,
  };
  for (const [key, value] of Object.entries(expected)) assert.equal(C[key], value, `COMBAT_CONSTANTS.${key}`);
  // The per-side daily attrition cap (35) — either spelling a caller may use.
  const cap = C.ATTRITION_MAX_PER_DAY ?? C.ATTRITION_CAP_PER_DAY;
  assert.equal(cap, 35, "daily attrition cap per side");
});

test("basePower = echelon weight × strength × class factor, per the spec table", () => {
  assert.equal(basePower(unit("a", "Redland", 0, 0)), 1, "infantry battalion at 100%");
  assert.equal(basePower(unit("a", "Redland", 0, 0, { strength: 50 })), 0.5, "strength scales linearly");
  assert.equal(basePower(unit("a", "Redland", 0, 0, { strength: 0 })), 0, "a destroyed formation has no power");
  assert.equal(basePower(unit("a", "Redland", 0, 0, { strength: undefined })), 1, "missing strength reads as 100%");
  assert.equal(basePower(unit("a", "Redland", 0, 0, { echelon: "brigade" })), 3, "brigade = 3 battalions");
  assert.equal(basePower(unit("a", "Redland", 0, 0, { echelon: "division" })), 9, "division = 9 battalions");
  assert.equal(basePower(unit("a", "Redland", 0, 0, { maneuverClass: "irregular", type: "infantry" })), 0.65, "irregular factor 0.65 (spec §5.1/§5.2)");
  assert.equal(basePower(unit("a", "Redland", 0, 0, { type: "armor", maneuverClass: "armour" })), 1.6, "armour factor 1.6");
  assert.equal(basePower(unit("a", "Redland", 0, 0, { type: "armor", maneuverClass: "mechanized", mechanized: true })), 1.6, "mechanized factor 1.6");
  assert.equal(basePower(unit("a", "Redland", 0, 0, { type: "artillery", maneuverClass: "artillery" })), 1.2, "artillery factor 1.2");
  assert.equal(basePower(unit("a", "Redland", 0, 0, { type: "armor", maneuverClass: "armour", echelon: "division" })), 9 * 1.6, "armoured division = 9 × 1.6");
  assert.equal(CLASS_POWER.irregular, 0.65, "CLASS_POWER.irregular");
  assert.equal(CLASS_POWER.armour, 1.6, "CLASS_POWER.armour");
  assert.equal(CLASS_POWER.mechanized, 1.6, "CLASS_POWER.mechanized");
});

test("readinessFactorOf is 0.5 + 0.5 × avg readiness, with missing readiness reading 100", () => {
  assert.equal(readinessFactorOf([]), 1, "empty group is neutral");
  assert.equal(readinessFactorOf([{ readiness: 100 }]), 1);
  assert.equal(readinessFactorOf([{ readiness: 60 }]), 0.8);
  assert.equal(readinessFactorOf([{ readiness: 0 }]), 0.5);
  assert.ok(Math.abs(readinessFactorOf([{ readiness: 100 }, { readiness: 60 }]) - 0.9) < 1e-9);
  assert.equal(readinessFactorOf([{}]), 1, "missing readiness reads 100");
  assert.equal(readinessFactorOf([{ readiness: 140 }]), 1, "clamped to 100");
  assert.equal(readinessFactorOf([{ readiness: -5 }]), 0.5, "clamped to 0");
});

test("areFriendly / warBetween / areHostile: active war only; allies and co-belligerents never fight", () => {
  assert.equal(typeof Combat.areHostile, "function", "areHostile is exported for unitMapOrders.js");
  const areHostile = Combat.areHostile;
  const bare = { wars: [war()], agreements: [] };
  assert.equal(areHostile(bare, "Redland", "Blueland"), true, "opposite sides of an active war are hostile");
  assert.equal(areHostile(bare, "redland ", "BLUELAND"), true, "names compare case-insensitively");
  assert.equal(areHostile(bare, "Redland", "Redland"), false, "same owner is never hostile");
  assert.equal(areFriendly(bare, "Redland", "Redland"), true);
  assert.equal(areFriendly(bare, "Redland", "Blueland"), false);
  assert.equal(warBetween(bare, "Redland", "Blueland")?.id, "war-test");
  // Ceasefire and ended wars are not hostile.
  for (const status of ["ceasefire", "ended"]) {
    const ended = { wars: [war({ status })], agreements: [] };
    assert.equal(warBetween(ended, "Redland", "Blueland"), null, `${status} war is not hostile`);
    assert.equal(areHostile(ended, "Redland", "Blueland"), false, `${status} war is not hostile`);
    assert.equal(areFriendly(ended, "Redland", "Blueland"), false, `${status} war is not friendly either`);
  }
  // Co-belligerents on the same side are friendly, and neither fights the other.
  const coalition = { wars: [war({ sideA: ["Redland", "Kaguland"], sideB: ["Blueland"] })], agreements: [] };
  assert.equal(areFriendly(coalition, "Redland", "Kaguland"), true, "same side of the same active war");
  assert.equal(areHostile(coalition, "Redland", "Kaguland"), false);
  assert.equal(areHostile(coalition, "Kaguland", "Blueland"), true);
  assert.equal(warBetween(coalition, "Redland", "Kaguland"), null);
  // Each friendly agreement type, while active.
  for (const type of ["alliance", "mutual_defense", "military_cooperation", "military_access"]) {
    const bound = { wars: [], agreements: [{ id: "ag", type, status: "active", parties: ["Redland", "Kaguland"] }] };
    assert.equal(areFriendly(bound, "Redland", "Kaguland"), true, `${type} makes the pair friendly`);
    assert.equal(areHostile(bound, "Redland", "Kaguland"), false);
  }
  // Suspended or ended agreements do not bind.
  const lapsed = { wars: [], agreements: [{ id: "ag", type: "alliance", status: "ended", parties: ["Redland", "Kaguland"] }] };
  assert.equal(areFriendly(lapsed, "Redland", "Kaguland"), false);
  // Allies never fight even if a contradictory war record puts them opposite.
  const contradictory = {
    wars: [war({ sideA: ["Redland"], sideB: ["Kaguland"] })],
    agreements: [{ id: "ag", type: "alliance", status: "active", parties: ["Redland", "Kaguland"] }],
  };
  assert.equal(areFriendly(contradictory, "Redland", "Kaguland"), true, "alliance overrides the ledger conflict");
  assert.equal(areHostile(contradictory, "Redland", "Kaguland"), false, "allies never fight");
  assert.equal(warBetween(contradictory, "Redland", "Kaguland"), null, "no war between allies");
  // Missing/blank owners never match.
  assert.equal(areFriendly(bare, "", ""), false);
  assert.equal(areHostile(bare, "", "Redland"), false);
});

// ===========================================================================
// Movement, ZoC and contact (no tunnelling)
// ===========================================================================

test("Attack closes 49.5 km and stops on the 40 km contact edge within 6 hours", () => {
  const w = world({
    units: [unit("red-a", "Redland", 0, 0), unit("blue-a", "Blueland", 4.95, 0)],
    pendingUnitOrders: [{ id: "a1", unitId: "red-a", kind: "attack", targetUnitId: "blue-a", targetId: "blue-a", toLng: 4.95, toLat: 0 }],
  });
  const out = run(w, { elapsedDays: 0.25 });
  const red = byId(out, "red-a");
  const blue = byId(out, "blue-a");
  assert.equal(red.status, "engaged");
  assert.equal(blue.status, "engaged");
  assert.ok(red.committedTo && red.committedTo === blue.committedTo, "both committed to the same engagement");
  assert.equal(active(out).length, 1);
  assert.equal(active(out)[0].members.length, 2);
  assert.equal(contactEvents(out).length, 1, "one contact event");
  assert.equal(out.world.pendingUnitOrders.some((order) => order.unitId === "red-a"), false, "the Attack order ends at contact");
  const gap = gapKm(red, blue);
  assert.ok(gap >= 39 && gap <= 41, `stopped on the contact edge (${gap.toFixed(2)} km)`);
  assert.ok(gapKm(red, { lng: 0, lat: 0 }) > 9, "the attacker closed most of the 9.5 km to the boundary");
  assert.ok(gapKm(blue, { lng: 4.95, lat: 0 }) < 0.05, "the stationary defender did not move");
});

test("a full day's attack never tunnels through the zone: the mover stays on the contact edge", () => {
  const w = world({
    units: [unit("red-a", "Redland", 0, 0), unit("blue-a", "Blueland", 8, 0)],
    pendingUnitOrders: [{ id: "a1", unitId: "red-a", kind: "attack", targetUnitId: "blue-a", targetId: "blue-a" }],
  });
  const out = run(w, { elapsedDays: 1 });
  const red = byId(out, "red-a");
  const blue = byId(out, "blue-a");
  const gap = gapKm(red, blue);
  assert.ok(gap >= 39 && gap <= 41, `contact edge held over the whole skip (${gap.toFixed(2)} km)`);
  assert.ok(red.lng > 3.8 && red.lng < 4.2, `attacker stopped at about 4° (${red.lng})`);
  assert.ok(Math.abs(blue.lng - 8) < 1e-6, "the defender stayed put");
  assert.ok(isEngaged(red) && isEngaged(blue));
  assert.equal(out.world.pendingUnitOrders.length, 0);
});

test("two formations moving toward each other stop on their own sides of the boundary", () => {
  const w = world({
    units: [unit("red-a", "Redland", 0, 0), unit("blue-a", "Blueland", 10, 0)],
    pendingUnitOrders: [
      { id: "m1", unitId: "red-a", kind: "move", toLng: 20, toLat: 0 },
      { id: "m2", unitId: "blue-a", kind: "move", toLng: -10, toLat: 0 },
    ],
  });
  const out = run(w, { elapsedDays: 1 });
  const red = byId(out, "red-a");
  const blue = byId(out, "blue-a");
  assert.ok(red.lng < blue.lng, "they did not cross");
  assert.ok(Math.abs(red.lng - 3) < 0.15, `Red advanced to about 3° (${red.lng})`);
  assert.ok(Math.abs(blue.lng - 7) < 0.15, `Blue advanced to about 7° (${blue.lng})`);
  const gap = gapKm(red, blue);
  assert.ok(gap >= 39 && gap <= 41, `meeting engagement at the contact edge (${gap.toFixed(2)} km)`);
  assert.ok(isEngaged(red) && isEngaged(blue));
  assert.equal(out.world.pendingUnitOrders.length, 0, "both orders clear on contact");
});

test("a mover already in contact is pinned and its Move order clears", () => {
  const w = world({
    units: [unit("red-a", "Redland", 0, 0), unit("blue-a", "Blueland", 0, 3.6)],
    pendingUnitOrders: [{ id: "m1", unitId: "red-a", kind: "move", toLng: 0, toLat: 8 }],
  });
  const out = run(w, { elapsedDays: 0.25 });
  const red = byId(out, "red-a");
  const blue = byId(out, "blue-a");
  assert.ok(gapKm(red, { lng: 0, lat: 0 }) < 0.05, "the pinned mover did not advance");
  assert.ok(gapKm(blue, { lng: 0, lat: 3.6 }) < 0.05, "the stationary defender did not move");
  assert.ok(isEngaged(red) && isEngaged(blue));
  assert.equal(out.world.pendingUnitOrders.length, 0);
});

test("Move arrives within 60 km and clears its order; peace does not stop marching", () => {
  const peace = (units, orders) => world({ units, wars: [], pendingUnitOrders: orders });
  // 100 km at the modern overland pace (500 km/day) in 6 h = 125 km of budget:
  // the formation reaches the destination and is idle.
  const out = run(peace([unit("red-a", "Redland", 0, 0)], [{ id: "m1", unitId: "red-a", kind: "move", toLng: 10, toLat: 0 }]), { elapsedDays: 0.25 });
  const red = byId(out, "red-a");
  assert.equal(red.status, "idle");
  assert.equal(out.world.pendingUnitOrders.length, 0, "the arrived Move order is cleared");
  assert.ok(Math.abs(red.lng - 10) < 0.05, `arrived at the destination (lng ${red.lng})`);
  assert.equal(recs(out).length, 0, "at peace there is no contact");
  // A destination within the 60 km arrival radius is already "arrived": the
  // order clears and the formation stays where it is.
  const close = run(peace([unit("red-b", "Redland", 0, 0)], [{ id: "m2", unitId: "red-b", kind: "move", toLng: 5.5, toLat: 0 }]), { elapsedDays: 0.25 });
  assert.equal(byId(close, "red-b").status, "idle");
  assert.equal(close.world.pendingUnitOrders.length, 0, "a destination within 60 km clears at once");
  assert.ok(gapKm(byId(close, "red-b"), { lng: 0, lat: 0 }) < 0.05, "and the formation does not set off");
});

test("a war with no reachable enemy still lets a Move proceed without contact", () => {
  // The enemy is 600 km away — far outside this skip's budget — so the mover
  // marches normally and no contact or engagement appears.
  const w = world({
    units: [unit("red-a", "Redland", 0, 0), unit("blue-a", "Blueland", 60, 0)],
    pendingUnitOrders: [{ id: "m1", unitId: "red-a", kind: "move", toLng: 10, toLat: 0 }],
  });
  const out = run(w, { elapsedDays: 0.25 });
  const red = byId(out, "red-a");
  assert.ok(red.lng > 1, `the mover marched (lng ${red.lng})`);
  assert.equal(active(out).length, 0, "nobody is in contact");
  assert.equal(contactEvents(out).length, 0);
});

// ===========================================================================
// Attrition calibration: equal, 2:1, 3:1
// ===========================================================================

test("equal battalions fight for days: after two days both are at 80", () => {
  const out = run(world({ units: [unit("red-a", "Redland", 0, 0), unit("blue-a", "Blueland", 0, 3)] }), { elapsedDays: 2 });
  const red = byId(out, "red-a");
  const blue = byId(out, "blue-a");
  assert.ok(Math.abs(red.strength - 80) <= 0.3, `Red strength ${red.strength}`);
  assert.ok(Math.abs(blue.strength - 80) <= 0.3, `Blue strength ${blue.strength}`);
  assert.ok(isEngaged(red) && isEngaged(blue), "both still in the line");
  assert.equal(active(out).length, 1);
  const rec = active(out)[0];
  assert.equal(rec.members.length, 2);
  assert.equal(roleOf(rec, "red-a"), "engaged");
  assert.equal(roleOf(rec, "blue-a"), "engaged");
  assert.ok(Math.abs((rec.losses.Redland ?? 0) - 20) <= 0.3, `Redland losses ${rec.losses.Redland}`);
  assert.ok(Math.abs((rec.losses.Blueland ?? 0) - 20) <= 0.3, `Blueland losses ${rec.losses.Blueland}`);
  assert.equal(pushEvents(out).length, 0, "an even fight produces no push-back");
  assert.equal(rec.escalation, "contact", "two battalions are a contact, not a battle");
  // Attrition cap per side per day is 35; at equal power it is 10/day.
  assert.ok(Math.abs(red.strength - blue.strength) <= 0.05, "evenly matched formations wear down together");
});

test("equal battalions end in mutual defeat around ten days", () => {
  const out = run(world({ units: [unit("red-a", "Redland", 0, 0), unit("blue-a", "Blueland", 0, 3)] }), { elapsedDays: 10 });
  const red = byId(out, "red-a");
  const blue = byId(out, "blue-a");
  assert.equal(red.status, "defeated");
  assert.equal(blue.status, "defeated");
  assert.equal(red.strength, 0);
  assert.equal(blue.strength, 0);
  assert.equal(red.committedTo, undefined);
  assert.equal(blue.committedTo, undefined);
  assert.equal(active(out).length, 0, "no engagement survives both sides being destroyed");
  const defeats = out.events.filter((entry) => entry.code === "OP_DEFEATED" || /defeated|destroyed/i.test(`${entry.title} ${entry.description}`));
  assert.equal(defeats.length, 2, "one defeat event per formation");
  assert.ok(hasEvent(out, /engagement ends|no longer in contact/i), "the engagement ends");
  assert.equal(out.world.engagementHistory?.[0]?.status, "ended");
});

test("2:1 breaks the defender within a few days and the winner does not bleed out", () => {
  // Ten days is far longer than the fight lasts: the defender should be routed
  // after a few days and the winner should stop taking losses, not grind down
  // for the rest of the skip.
  const out = run(world({
    units: [unit("red-a", "Redland", 0, 0), unit("red-b", "Redland", 0, 0.5), unit("blue-a", "Blueland", 0, 3)],
  }), { elapsedDays: 10 });
  const redA = byId(out, "red-a");
  const redB = byId(out, "red-b");
  const blue = byId(out, "blue-a");
  assert.ok(pushEvents(out).length >= 1, "the losing side is pushed back and routed");
  assert.equal(blue.status, "idle", "routed formations return to idle at the end of the skip");
  assert.ok(blue.strength > 5 && blue.strength < 45, `the defender is broken but routed, not annihilated (strength ${blue.strength})`);
  assert.ok(redA.strength > 80, `winner still strong (red-a ${redA.strength})`);
  assert.ok(redB.strength > 80, `winner still strong (red-b ${redB.strength})`);
  assert.equal(blue.committedTo, undefined);
  assert.equal(active(out).length, 0, "the engagement is over once the loser is routed");
  assert.ok(out.world.engagementHistory?.some((rec) => rec.status === "ended"));
});

test("3:1 breaks the defender faster than 2:1", () => {
  const out = run(world({
    units: [
      unit("red-a", "Redland", 0, 0),
      unit("red-b", "Redland", 0, 0.3),
      unit("red-c", "Redland", 0, 0.6),
      unit("blue-a", "Blueland", 0, 3),
    ],
  }), { elapsedDays: 3 });
  const blue = byId(out, "blue-a");
  assert.equal(blue.status, "idle", "routed, then back to idle");
  assert.ok(pushEvents(out).length >= 1, "push-back event");
  assert.ok(gapKm(blue, { lng: 0, lat: 3 }) >= 15, `pushed at least 15 km away (moved ${gapKm(blue, { lng: 0, lat: 3 }).toFixed(1)} km)`);
  assert.ok(blue.strength > 5 && blue.strength < 45, `broken, not annihilated (strength ${blue.strength})`);
  for (const id of ["red-a", "red-b", "red-c"]) {
    assert.ok(byId(out, id).strength > 85, `${id} survived the win (${byId(out, id).strength})`);
  }
  assert.equal(active(out).length, 0);
});

test("push-back moves the loser 20 km away from the enemy centroid and advances the winner toward the enemy, capped at 5 km", () => {
  const base = world({ units: [unit("red-a", "Redland", 0, 0), unit("red-b", "Redland", 0, 0.5), unit("blue-a", "Blueland", 0, 3)] });
  const t1 = run(base, { elapsedDays: 2 });
  const blue1 = byId(t1, "blue-a");
  assert.ok(Math.abs(byId(t1, "red-a").strength - 95) <= 0.3, `Red after 2 days (${byId(t1, "red-a").strength})`);
  assert.ok(Math.abs(blue1.strength - 60) <= 0.5, `Blue after 2 days (${blue1.strength})`);
  assert.ok(isEngaged(blue1), "still holding after two days");
  assert.equal(pushEvents(t1).length, 0, "not yet pushed at two days");

  const before = { redA: byId(t1, "red-a"), redB: byId(t1, "red-b"), blue: blue1 };
  const t2 = run(t1.world, { elapsedDays: 2 });
  const redA = byId(t2, "red-a");
  const redB = byId(t2, "red-b");
  const blue = byId(t2, "blue-a");
  assert.equal(pushEvents(t2).length, 1, "one coalesced push-back event");
  assert.equal(blue.status, "idle");
  assert.equal(blue.committedTo, undefined);
  assert.ok(blue.strength > 20 && blue.strength < 45, `Blue strength after the push (${blue.strength})`);
  // Pushed directly away from the enemy centroid (north, away from Red at lat 0–0.5).
  assert.ok(Math.abs(blue.lat - 5) <= 0.1, `Blue pushed 20 km north to about lat 5 (${blue.lat})`);
  assert.ok(gapKm(blue, { lng: 0, lat: before.blue.lat }) >= 19, "moved the full PUSHBACK_KM");
  // Winner's engaged units advance toward the losing line, never backward, and
  // never more than ADVANCE_KM (5 km = 0.5°) in the skip.
  assert.ok(redA.lat > before.redA.lat + 0.05, `red-a advanced north (${before.redA.lat} → ${redA.lat})`);
  assert.ok(redB.lat > before.redB.lat + 0.02, `red-b advanced north, not backward (${before.redB.lat} → ${redB.lat})`);
  assert.ok(redA.lat - before.redA.lat <= 0.52, "red-a advance capped at 5 km");
  assert.ok(redB.lat - before.redB.lat <= 0.52, "red-b advance capped at 5 km");
  assert.equal(active(t2).length, 0, "the engagement ends after the rout");
  assert.ok(t2.world.engagementHistory?.some((rec) => rec.status === "ended"));
});

// ===========================================================================
// Frontage, reserves and class formation power
// ===========================================================================

const nineBattalions = (owner = "Redland") => Array.from({ length: 9 }, (_, i) => unit(`${owner === "Redland" ? "red" : "blue"}-${String(i + 1).padStart(2, "0")}`, owner, 0, i * 0.12));

test("nine battalions and a division have equal frontage power and a near-even opening", () => {
  const out = run(world({
    units: [...nineBattalions(), unit("blue-div", "Blueland", 0, 3.8, { echelon: "division", maneuverClass: "infantry" })],
  }), { elapsedDays: 0.05 });
  const rec = active(out)[0];
  assert.ok(rec, "the nine battalions and the division are one engagement");
  assert.equal(rec.members.length, 10);
  const redSide = sideOf(rec, "Redland");
  const blueSide = sideOf(rec, "Blueland");
  assert.ok(redSide >= 0 && blueSide >= 0);
  for (const i of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    assert.equal(roleOf(rec, `red-${String(i).padStart(2, "0")}`), "engaged", `battalion ${i} fits frontage`);
  }
  assert.equal(roleOf(rec, "blue-div"), "engaged", "a division (weight 9) fits frontage as one formation");
  const redPower = rec.sides[redSide].engagedPower;
  const bluePower = rec.sides[blueSide].engagedPower;
  assert.ok(Math.abs(redPower - bluePower) <= 0.06, `equal frontage power (Red ${redPower} vs Blue ${bluePower})`);
  assert.ok(Math.abs(redPower - 9) <= 0.15, `nine battalions ≈ 9 battalion-equivalents (${redPower})`);
  assert.ok(Math.abs(bluePower - 9) <= 0.15, `division ≈ 9 battalion-equivalents (${bluePower})`);
  assert.equal(rec.escalation, "battle", "18 battalion-equivalents is a battle");
  assert.ok(Math.abs(rec.sides[redSide].effectivePower - rec.sides[blueSide].effectivePower) <= 0.08, "near-even effective power");
});

test("a brigade fits the frontage like three battalions", () => {
  const out = run(world({
    units: [
      unit("red-bde", "Redland", 0, 0, { echelon: "brigade" }),
      unit("blue-1", "Blueland", 0, 3.2),
      unit("blue-2", "Blueland", 0, 3.5),
      unit("blue-3", "Blueland", 0, 3.8),
    ],
  }), { elapsedDays: 0.05 });
  const rec = active(out)[0];
  assert.ok(rec);
  assert.equal(roleOf(rec, "red-bde"), "engaged", "the brigade is one engaged formation");
  for (const id of ["blue-1", "blue-2", "blue-3"]) assert.equal(roleOf(rec, id), "engaged", `${id} fits frontage`);
  const redPower = rec.sides[sideOf(rec, "Redland")].engagedPower;
  const bluePower = rec.sides[sideOf(rec, "Blueland")].engagedPower;
  assert.ok(Math.abs(redPower - 3) <= 0.06, `brigade power ${redPower}`);
  assert.ok(Math.abs(bluePower - 3) <= 0.06, `three battalions power ${bluePower}`);
  assert.ok(Math.abs(redPower - bluePower) <= 0.06);
  assert.equal(rec.escalation, "skirmish");
});

test("a tenth battalion is frontage reserve at 0.25 power and reduced losses; mass is additive, never capped", () => {
  const ten = run(world({
    units: [
      ...Array.from({ length: 10 }, (_, i) => unit(`red-${String(i + 1).padStart(2, "0")}`, "Redland", 0, i * 0.12)),
      unit("blue-div", "Blueland", 0, 3.8, { echelon: "division" }),
    ],
  }), { elapsedDays: 0.05 });
  const rec = active(ten)[0];
  assert.ok(rec);
  const redSide = sideOf(rec, "Redland");
  const roles = rec.members.filter((m) => m.side === redSide).map((m) => m.role);
  assert.equal(roles.filter((role) => role === "engaged").length, 9, "exactly nine battalions fill the frontage");
  assert.equal(roles.filter((role) => role === "frontageReserve").length, 1, "the tenth is a frontage reserve");
  const reserve = rec.members.find((m) => m.side === redSide && m.role === "frontageReserve");
  const engaged = rec.members.filter((m) => m.side === redSide && m.role === "engaged");
  // `member.power` records the formation's own power; the role share (reserve
  // 0.25, support 0.25) is applied to the side's engagedPower/supportPower.
  assert.ok(reserve.power > 0.9, `reserve records its own power (${reserve.power})`);
  assert.ok(engaged.every((m) => Math.abs(m.power - 1) <= 0.03), "engaged battalions record their power");
  assert.ok(rec.sides[redSide].engagedPower > 9.05, `reserve power is additive (engagedPower ${rec.sides[redSide].engagedPower})`);

  // Compare against the same fight with only nine battalions: the tenth adds
  // reserve power; mass is not capped.
  const nine = run(world({
    units: [...nineBattalions(), unit("blue-div", "Blueland", 0, 3.8, { echelon: "division" })],
  }), { elapsedDays: 0.05 });
  const recNine = active(nine)[0];
  const tenPower = rec.sides[redSide].engagedPower;
  const ninePower = recNine.sides[sideOf(recNine, "Redland")].engagedPower;
  assert.ok(tenPower > ninePower + 0.12, `ten battalions out-power nine (${tenPower} vs ${ninePower})`);

  // The reserve takes RESERVE_LOSS_SHARE (0.25) of an engaged peer's losses.
  const avgEngagedLoss = engaged.reduce((sum, m) => sum + (m.loss || 0), 0) / engaged.length;
  assert.ok(avgEngagedLoss > 0 && reserve.loss > 0, "both took losses during the step");
  const ratio = reserve.loss / avgEngagedLoss;
  assert.ok(ratio > 0.15 && ratio < 0.35, `reserve loss share ${ratio.toFixed(2)} ≈ 0.25`);
});

test("a division fills the frontage as one formation; an extra battalion is the reserve", () => {
  const out = run(world({
    units: [
      unit("red-div", "Redland", 0, 0, { echelon: "division", type: "infantry", maneuverClass: "infantry" }),
      unit("red-bn", "Redland", 0, 0.1),
      ...Array.from({ length: 9 }, (_, i) => unit(`blue-${String(i + 1).padStart(2, "0")}`, "Blueland", 0, 3.0 + i * 0.1)),
    ],
  }), { elapsedDays: 0.05 });
  const rec = active(out)[0];
  assert.ok(rec);
  const redSide = sideOf(rec, "Redland");
  assert.equal(roleOf(rec, "red-div"), "engaged", "the division fills the frontage by itself");
  assert.equal(roleOf(rec, "red-bn"), "frontageReserve", "a battalion beside a division is reserve");
  assert.ok(rec.sides[redSide].engagedPower > 9.05, `reserve is additive (${rec.sides[redSide].engagedPower})`);
  for (let i = 1; i <= 9; i += 1) {
    assert.equal(roleOf(rec, `blue-${String(i).padStart(2, "0")}`), "engaged");
  }
});

// ===========================================================================
// Automatic support
// ===========================================================================

test("auto-support adds 0.25 of basePower within 60 km and outside opposing ZoC, and takes no losses", () => {
  const out = run(world({
    units: [
      unit("red-a", "Redland", 0, 0),
      unit("red-s", "Redland", 0, -3.5),
      unit("blue-a", "Blueland", 0, 3),
    ],
  }), { elapsedDays: 1 });
  const red = byId(out, "red-a");
  const blue = byId(out, "blue-a");
  const support = byId(out, "red-s");
  const rec = active(out)[0];
  assert.ok(rec);
  const redSide = sideOf(rec, "Redland");
  const blueSide = sideOf(rec, "Blueland");
  assert.equal(roleOf(rec, "red-s"), "support", "the nearby unengaged formation supports");
  assert.ok(Math.abs(rec.sides[redSide].supportPower - 0.25) <= 0.03, `support power 0.25 (${rec.sides[redSide].supportPower})`);
  assert.equal(rec.sides[blueSide].supportPower, 0);
  assert.ok(Math.abs(rec.sides[redSide].effectivePower - 1.25 * rec.sides[redSide].engagedPower) <= 0.08, "support multiplies effective power");
  assert.ok(red.strength > 90 && red.strength < 94, `supported formation loses less (${red.strength})`);
  assert.ok(blue.strength > 85 && blue.strength < 90, `unsupported defender loses more (${blue.strength})`);
  assert.ok(red.strength > blue.strength + 2, "support swung the exchange");
  assert.equal(support.strength, 100, "support takes no losses while uncontacted");
  assert.equal(support.status, "idle", "support is not pinned");
  assert.equal(support.committedTo, undefined, "support is not committed to the engagement");
  assert.equal(out.events.filter((entry) => entry.code === "OP_SUPPORT" || /support arrives|support joins/i.test(entry.title || "")).length, 1, "one support-arrival event");
});

test("support is capped at 0.5 × the side's engaged power", () => {
  const out = run(world({
    units: [
      unit("red-a", "Redland", 0, 0),
      unit("red-s1", "Redland", 0, -3.5),
      unit("red-s2", "Redland", 2, -3),
      unit("red-s3", "Redland", -2, -3),
      unit("red-s4", "Redland", 3, -2),
      unit("blue-a", "Blueland", 0, 3),
    ],
  }), { elapsedDays: 0.05 });
  const rec = active(out)[0];
  const redSide = sideOf(rec, "Redland");
  const supports = rec.members.filter((member) => member.role === "support");
  assert.equal(supports.length, 4, "all four nearby formations are listed as support");
  assert.ok(Math.abs(rec.sides[redSide].supportPower - 0.5) <= 0.02, `capped at 0.5 × engagedPower (${rec.sides[redSide].supportPower})`);
  assert.ok(Math.abs(rec.sides[redSide].supportPower - C.SUPPORT_CAP * rec.sides[redSide].engagedPower) <= 0.02);
  assert.ok(rec.sides[redSide].effectivePower <= 1.52, `effective power capped near 1.5 (${rec.sides[redSide].effectivePower})`);
  for (const support of supports) assert.equal(byId(out, support.unitId).strength, 100);
});

test("a formation inside the enemy's ZoC is engaged, not support; beyond 60 km it is not support", () => {
  // (a) 20 km from the enemy: contacted, so it fights in the line.
  const inside = run(world({
    units: [unit("red-a", "Redland", 0, 0), unit("red-s", "Redland", 0, 1), unit("blue-a", "Blueland", 0, 3)],
  }), { elapsedDays: 0.05 });
  const recIn = active(inside)[0];
  assert.equal(roleOf(recIn, "red-s"), "engaged", "inside the enemy ZoC it is engaged");
  assert.equal(recIn.sides[sideOf(recIn, "Redland")].supportPower, 0, "and contributes no support power");
  assert.ok(recIn.sides[sideOf(recIn, "Redland")].engagedPower > 1.9, "both Red formations are on the line");
  assert.equal(recIn.escalation, "skirmish", "2:1 is a skirmish");

  // (b) 65 km from the contact: out of support radius.
  const far = run(world({
    units: [unit("red-a", "Redland", 0, 0), unit("red-s", "Redland", 0, -5), unit("blue-a", "Blueland", 0, 3)],
  }), { elapsedDays: 0.05 });
  const recFar = active(far)[0];
  assert.equal(recFar.members.some((member) => member.unitId === "red-s"), false, "beyond 60 km it is not a member");
  assert.equal(recFar.sides[sideOf(recFar, "Redland")].supportPower, 0);
  assert.equal(byId(far, "red-s").status, "idle");
  assert.equal(byId(far, "red-s").committedTo, undefined);
});

test("a supporting formation that is contacted fights its own engagement without breaking the one it supported", () => {
  const out = run(world({
    units: [
      unit("red-a", "Redland", 0, 0),
      unit("red-s", "Redland", 0, -3.5),
      unit("blue-1", "Blueland", 0, 3),
      unit("blue-2", "Blueland", 0, -8),
    ],
    pendingUnitOrders: [{ id: "a1", unitId: "blue-2", kind: "attack", targetUnitId: "red-s", targetId: "red-s" }],
  }), { elapsedDays: 0.25 });
  const redA = byId(out, "red-a");
  const blue1 = byId(out, "blue-1");
  const redS = byId(out, "red-s");
  const blue2 = byId(out, "blue-2");
  assert.ok(isEngaged(redA) && isEngaged(blue1), "the original pair stays engaged with each other");
  assert.ok(isEngaged(redS) && isEngaged(blue2), "the contacted supporter becomes engaged with its attacker");
  const recA = recOf(out, "red-a");
  const recS = recOf(out, "red-s");
  assert.ok(recA && recS, "both engagements exist");
  assert.notEqual(recA.id, recS.id, "two separate fights, not a merge");
  assert.equal(roleOf(recA, "red-a"), "engaged");
  assert.equal(roleOf(recA, "blue-1"), "engaged");
  assert.equal(roleOf(recS, "red-s"), "engaged", "support ended when contacted");
  assert.equal(roleOf(recS, "blue-2"), "engaged");
  assert.equal(recA.members.some((member) => member.unitId === "red-s"), false, "the supporter left the supported engagement");
  assert.equal(out.events.some((entry) => entry.code === "OP_MERGE" || /engagements merge/i.test(entry.title || "")), false, "nothing merged");
});

test("neutral third parties neither fight nor support either side", () => {
  // Greenland is at peace with both Redland and Blueland, sitting between them.
  const out = run(world({
    units: [unit("red-a", "Redland", 0, 0), unit("green-a", "Greenland", 0, 1), unit("blue-a", "Blueland", 0, 3)],
  }), { elapsedDays: 0.5 });
  const rec = active(out)[0];
  assert.ok(rec, "Redland and Blueland are in contact");
  assert.deepEqual([...rec.sides[0].owners].sort(), ["Redland"], "Redland is the only owner on its side");
  assert.deepEqual([...rec.sides[1].owners].sort(), ["Blueland"], "Blueland is the only owner on its side");
  assert.equal(rec.members.some((member) => member.unitId === "green-a"), false, "a neutral formation is not a member or supporter");
  assert.equal(byId(out, "green-a").status, "idle");
  assert.equal(byId(out, "green-a").strength, 100, "and takes no losses");
  const redSide = sideOf(rec, "Redland");
  const blueSide = sideOf(rec, "Blueland");
  assert.equal(rec.sides[redSide].supportPower, 0, "no neutral support power for Redland");
  assert.ok(Math.abs(rec.sides[redSide].effectivePower - rec.sides[blueSide].effectivePower) <= 0.02, "Redland fights without the neutral's help");
});

// ===========================================================================
// Readiness power and the 60% combat-ineffective gate
// ===========================================================================

test("readiness 60 gives factor 0.8 and a tired formation loses more while defending at reduced power", () => {
  const out = run(world({
    units: [unit("red-a", "Redland", 0, 0), unit("blue-a", "Blueland", 0, 3, { readiness: 60 })],
  }), { elapsedDays: 1 });
  const red = byId(out, "red-a");
  const blue = byId(out, "blue-a");
  const rec = active(out)[0];
  const redSide = sideOf(rec, "Redland");
  const blueSide = sideOf(rec, "Blueland");
  assert.equal(red.readiness, undefined, "missing readiness stays missing — combat never invents it");
  assert.equal(blue.readiness, 60, "readiness is not changed by combat (supply owns it)");
  assert.equal(rec.sides[redSide].readinessFactor, 1, "fresh side factor 1");
  assert.equal(rec.sides[blueSide].readinessFactor, 0.8, "readiness 60 side factor 0.8");
  assert.ok(blue.strength >= 84 && blue.strength <= 90, `the 60% side loses more (${blue.strength})`);
  assert.ok(red.strength >= 90 && red.strength <= 95, `the fresh side loses less (${red.strength})`);
  assert.ok(red.strength > blue.strength + 2, "readiness 60 cost visible in strengths");
  assert.ok(rec.sides[blueSide].effectivePower < rec.sides[redSide].effectivePower * 0.85, "reduced power");
});

test("readiness 0 gives factor 0.5", () => {
  const out = run(world({
    units: [unit("red-a", "Redland", 0, 0), unit("blue-a", "Blueland", 0, 3, { readiness: 0 })],
  }), { elapsedDays: 1 });
  const red = byId(out, "red-a");
  const blue = byId(out, "blue-a");
  const rec = active(out)[0];
  const blueSide = sideOf(rec, "Blueland");
  assert.equal(rec.sides[blueSide].readinessFactor, 0.5);
  assert.ok(blue.strength >= 74 && blue.strength <= 83, `zero-readiness side loses heavily (${blue.strength})`);
  assert.ok(red.strength >= 93 && red.strength <= 97, `fresh side barely touched (${red.strength})`);
  assert.ok(red.strength > blue.strength + 10);
});

test("combat-ineffective (≤60) cannot Attack: its order clears to Hold; readiness 61 can", () => {
  const blocked = run(world({
    units: [unit("red-a", "Redland", 0, 0, { readiness: 60 }), unit("blue-a", "Blueland", 0, 5)],
    pendingUnitOrders: [{ id: "a1", unitId: "red-a", kind: "attack", targetUnitId: "blue-a", targetId: "blue-a" }],
  }), { elapsedDays: 0.25 });
  const red = byId(blocked, "red-a");
  assert.equal(red.status, "idle");
  assert.equal(red.posture, "holding", "the Attack order is cleared to Hold");
  assert.equal(blocked.world.pendingUnitOrders.length, 0, "the Attack order is gone");
  assert.ok(gapKm(red, { lng: 0, lat: 0 }) < 0.05, "it does not advance");
  assert.equal(active(blocked).length, 0, "no contact was made");

  const allowed = run(world({
    units: [unit("red-a", "Redland", 0, 0, { readiness: 61 }), unit("blue-a", "Blueland", 0, 5)],
    pendingUnitOrders: [{ id: "a1", unitId: "red-a", kind: "attack", targetUnitId: "blue-a", targetId: "blue-a" }],
  }), { elapsedDays: 0.25 });
  const red2 = byId(allowed, "red-a");
  assert.equal(red2.status, "engaged", "readiness 61 may attack");
  assert.ok(red2.lat > 0.9 && red2.lat < 1.1, `moved to the 40 km contact edge (${red2.lat})`);
  assert.equal(active(allowed).length, 1);
});

test("Hold posture adds the small defence bonus; equal battalions otherwise trade evenly", () => {
  const out = run(world({
    units: [unit("red-a", "Redland", 0, 0, { posture: "holding" }), unit("blue-a", "Blueland", 0, 3)],
  }), { elapsedDays: 0.05 });
  const rec = active(out)[0];
  const redSide = sideOf(rec, "Redland");
  const blueSide = sideOf(rec, "Blueland");
  assert.equal(rec.sides[redSide].holdingBonus, 1.1, "holding side gets the 1.1 defence bonus");
  assert.equal(rec.sides[blueSide].holdingBonus, 1, "the other side does not");
  assert.ok(Math.abs(rec.sides[redSide].effectivePower / rec.sides[blueSide].effectivePower - 1.1) <= 0.02, "effective power ×1.1");
  assert.ok(byId(out, "red-a").strength > byId(out, "blue-a").strength, "the holding side loses slightly less");
});

// ===========================================================================
// Artillery: stationary defender only
// ===========================================================================

test("artillery is a stationary defender: it can be attacked and defends at 1.2, never moves or attacks", () => {
  // Blue artillery at 80 km; Red infantry attacks it. The mover stops at the
  // infantry's 40 km contact edge; the guns stay put and defend a little better
  // than a rifle battalion would.
  const defended = run(world({
    units: [
      unit("red-a", "Redland", 0, 0),
      unit("blue-art", "Blueland", 0, 8, { type: "artillery", maneuverClass: "artillery" }),
    ],
    pendingUnitOrders: [{ id: "a1", unitId: "red-a", kind: "attack", targetUnitId: "blue-art", targetId: "blue-art" }],
  }), { elapsedDays: 1 });
  const red = byId(defended, "red-a");
  const art = byId(defended, "blue-art");
  const rec = active(defended)[0];
  assert.ok(rec, "artillery can be attacked and fights in contact");
  assert.ok(Math.abs(art.lat - 8) < 1e-6, "artillery never moves");
  assert.ok(red.lat > 3.9 && red.lat < 4.1, `the attacker stops at the 40 km infantry ZoC edge (${red.lat})`);
  assert.ok(gapKm(red, art) >= 39 && gapKm(red, art) <= 41, `contact at the edge (${gapKm(red, art).toFixed(2)} km)`);
  assert.equal(roleOf(rec, "blue-art"), "engaged", "artillery is an engaged defender");
  assert.equal(art.status, "engaged");
  assert.ok(art.strength > red.strength, `artillery defends at 1.2 (art ${art.strength} vs inf ${red.strength})`);
  assert.equal(active(defended).length, 1);

  // Artillery never moves under a Move order, and never attacks under an Attack order.
  const ordered = run(world({
    units: [
      unit("red-art", "Redland", 0, 0, { type: "artillery", maneuverClass: "artillery" }),
      unit("blue-a", "Blueland", 0, 3),
      unit("blue-b", "Blueland", 0, 20),
    ],
    pendingUnitOrders: [
      { id: "m1", unitId: "red-art", kind: "move", toLng: 0, toLat: 10 },
      { id: "a1", unitId: "red-art", kind: "attack", targetUnitId: "blue-b", targetId: "blue-b" },
    ],
  }), { elapsedDays: 0.25 });
  const redArt = byId(ordered, "red-art");
  assert.ok(gapKm(redArt, { lng: 0, lat: 0 }) < 0.05, "artillery ignores Move orders");
  assert.equal(ordered.world.pendingUnitOrders.some((order) => order.unitId === "red-art"), false, "its orders are cleared");
  assert.equal(redArt.status, "engaged", "it still defends in contact with the adjacent battalion");
  assert.equal(active(ordered).length, 1, "artillery's own Attack order created no second fight");
});

// ===========================================================================
// Withdraw: disengage losses, safety distance, cooldown, interruption
// ===========================================================================

test("withdrawing moves directly away until just outside enemy ZoC + 15 km, then stops with a 12 h cooldown", () => {
  const out = run(world({
    units: [
      unit("red-a", "Redland", 0, 0, { status: "engaged", committedTo: "eng-prev" }),
      unit("blue-a", "Blueland", 0, 3),
    ],
    pendingUnitOrders: [{ id: "w1", unitId: "red-a", kind: "withdraw" }],
  }), { elapsedDays: 1 });
  const red = byId(out, "red-a");
  const blue = byId(out, "blue-a");
  const distance = gapKm(red, blue);
  assert.equal(red.status, "idle", "withdrawal completed");
  assert.equal(red.posture, "");
  assert.equal(red.committedTo, undefined);
  assert.equal(red.withdrawCooldownHours, 12, "new completion keeps the full 12 h cooldown");
  assert.equal(out.world.pendingUnitOrders.length, 0, "the Withdraw order clears on completion");
  assert.ok(red.lat < 0, "moved directly away from the enemy (south)");
  assert.ok(distance >= 55 - 1, `outside the enemy ZoC by at least 15 km (${distance.toFixed(1)} km)`);
  assert.ok(distance <= 72, `stopped near the safe edge, not 500 km away (${distance.toFixed(1)} km)`);
  assert.ok(Math.abs(blue.lat - 3) < 1e-6, "the enemy did not move");
  assert.equal(blue.strength, 100, "the enemy took no losses");
  assert.equal(active(out).length, 0, "the engagement ends once the withdrawing side is clear");
  assert.equal(withdrawEvents(out).length, 1, "one withdrawal-completed event");
});

test("an armour formation withdrawing from infantry stops at the infantry's ZoC + 15 km, not its own 60 km ZoC", () => {
  const out = run(world({
    units: [
      unit("red-arm", "Redland", 0, 0, { type: "armor", maneuverClass: "armour", status: "engaged", committedTo: "eng-war-test-blueland-redland" }),
      unit("blue-a", "Blueland", 0, 3),
    ],
    engagements: [storedRecord({
      members: [
        { unitId: "red-arm", owner: "Redland", side: 0, role: "engaged", power: 1.6, loss: 0 },
        { unitId: "blue-a", owner: "Blueland", side: 1, role: "engaged", power: 1, loss: 0 },
      ],
    })],
    pendingUnitOrders: [{ id: "w1", unitId: "red-arm", kind: "withdraw" }],
  }), { elapsedDays: 0.5 });
  const red = byId(out, "red-arm");
  const blue = byId(out, "blue-a");
  const distance = gapKm(red, blue);
  assert.equal(red.status, "idle");
  assert.equal(red.withdrawCooldownHours, 12);
  // The withdrawing formation projects no ZoC; only the enemy infantry's 40 km
  // ZoC plus WITHDRAW_SAFE_KM (15) matters: safe beyond 55 km.
  assert.ok(distance >= 55 - 1, `clear of the enemy ZoC by 15 km (${distance.toFixed(1)} km)`);
  assert.ok(distance <= 72, `not held back to its own 60 km ZoC + 15 (${distance.toFixed(1)} km)`);
  assert.equal(blue.status, "idle", "the engagement ended; the defender is released to idle");
  assert.equal(blue.strength, 100, "the enemy infantry is left unharmed in the field");
  assert.ok(Math.abs(blue.lat - 3) < 1e-6, "and where it stood");
});

test("withdrawing formations take the disengage share (RESERVE_LOSS_SHARE × DISENGAGE_LOSS_MULT) while still in contact", () => {
  // R1 holds the line (engaged), R2 is withdrawing from 20 km; Blue is at 30 km.
  // Both Red formations have equal power, so the engaged peer sets the normal
  // share and the withdrawing formation's weight is 0.25 × 1.5 = 0.375 of it.
  const out = run(world({
    units: [
      unit("red-a", "Redland", 0, 0),
      unit("red-b", "Redland", 0, 1, { status: "withdrawing", posture: "withdrawing" }),
      unit("blue-a", "Blueland", 0, 3),
    ],
    pendingUnitOrders: [{ id: "w1", unitId: "red-b", kind: "withdraw" }],
  }), { elapsedDays: 0.02 });
  const redA = byId(out, "red-a");
  const redB = byId(out, "red-b");
  const lossA = 100 - redA.strength;
  const lossB = 100 - redB.strength;
  const rec = active(out)[0];
  assert.ok(rec, "the withdrawing formation is still in contact this step");
  assert.equal(roleOf(rec, "red-b"), "withdrawing");
  assert.equal(roleOf(rec, "red-a"), "engaged");
  assert.ok(lossA > 0 && lossB > 0, `both took losses (engaged ${lossA.toFixed(4)}, withdrawing ${lossB.toFixed(4)})`);
  const ratio = lossB / lossA;
  assert.ok(ratio > 0.28 && ratio < 0.47, `withdrawing weight ≈ 0.375 of an engaged peer (ratio ${ratio.toFixed(3)})`);
  assert.ok(Math.abs(ratio - C.RESERVE_LOSS_SHARE * C.DISENGAGE_LOSS_MULT) <= 0.06, "literal contract share 0.25 × 1.5");
  assert.ok(Math.abs((100 - byId(out, "blue-a").strength) - 0.2) <= 0.05, "Blue takes the ordinary 10/day share over 0.02 day");
  assert.equal(redB.status, "withdrawing");
  assert.ok(gapKm(redB, { lng: 0, lat: 1 }) > 5, "and it is already moving away");
});

test("a withdrawing formation that cannot get clear stays withdrawing with its order kept", () => {
  // Pre-modern march pace (25 km/day): in 6 hours the formation moves only
  // 6.25 km and is still inside the enemy's ZoC, taking disengagement losses.
  const start = world({
    units: [
      unit("red-a", "Redland", 0, 0, { status: "engaged", committedTo: "eng-prev" }),
      unit("blue-a", "Blueland", 0, 3),
    ],
    pendingUnitOrders: [{ id: "w1", unitId: "red-a", kind: "withdraw" }],
  });
  const opts = { elapsedDays: 0.25, fromDate: "1400-01-01", toDate: "1400-01-01", date: "1400-01-01" };
  const out = run(start, opts);
  const red = byId(out, "red-a");
  const blue = byId(out, "blue-a");
  assert.equal(red.status, "withdrawing", "still disengaging");
  assert.equal(red.posture, "withdrawing");
  assert.ok(red.committedTo, "still a member of the engagement while in contact");
  assert.equal(out.world.pendingUnitOrders.length, 1, "the Withdraw order persists to the next skip");
  assert.equal(out.world.pendingUnitOrders[0].kind, "withdraw");
  assert.ok(Math.abs(red.lat - -0.625) <= 0.03, `moved 6.25 km south at the 25 km/day pace (lat ${red.lat})`);
  assert.ok(Math.abs(red.strength - 91.25) <= 0.3, `took capped disengagement fire at zero power (${red.strength})`);
  assert.equal(blue.strength, 100);
  const rec = active(out)[0];
  assert.ok(rec, "the engagement stays active");
  assert.equal(roleOf(rec, "red-a"), "withdrawing");
  assert.equal(rec.sides[sideOf(rec, "Redland")].engagedPower, 0, "a withdrawing formation contributes no power");
  assert.equal(rec.sides[sideOf(rec, "Blueland")].engagedPower > 0.9, true);
  // Keep going: it gets clear, finishes, and takes the 12 h cooldown.
  const later = run(out.world, { ...opts, elapsedDays: 2 });
  const redLater = byId(later, "red-a");
  assert.equal(redLater.status, "idle", "completes once clear");
  assert.equal(redLater.withdrawCooldownHours, 12);
  assert.equal(later.world.pendingUnitOrders.length, 0);
  assert.ok(gapKm(redLater, { lng: 0, lat: 3 }) >= 55 - 1, "ended outside the enemy ZoC + 15 km");
  assert.ok(withdrawEvents(later).some((entry) => /withdraw/i.test(entry.title || "")), "withdrawal-completed event");
});

test("a whole-line withdrawal under fire is costly: zero power means the capped loss rate", () => {
  // Two battalions both withdraw from one defender at 25 km/day for 6 hours.
  // Their side power is zero, so the side takes the 35/day cap instead of
  // 10/day split; each withdrawing formation loses 17.5/day — seven times the
  // 2.5/day each would lose while holding the line against the same defender.
  const base = world({
    units: [
      unit("red-a", "Redland", 0, 0),
      unit("red-b", "Redland", 0, 0.5),
      unit("blue-a", "Blueland", 0, 3),
    ],
  });
  const opts = { elapsedDays: 0.25, fromDate: "1400-01-01", toDate: "1400-01-01", date: "1400-01-01" };
  const holding = run(base, opts);
  const holdLossA = 100 - byId(holding, "red-a").strength;
  const holdLossB = 100 - byId(holding, "red-b").strength;
  assert.ok(Math.abs(holdLossA - 0.625) <= 0.15, `holding: ${holdLossA}`);
  assert.ok(Math.abs(holdLossB - 0.625) <= 0.15, `holding: ${holdLossB}`);

  const withdrawing = run({
    ...base,
    units: base.units.map((entry) => (entry.ownerCode === "Redland" ? { ...entry, status: "withdrawing", posture: "withdrawing" } : entry)),
    pendingUnitOrders: [
      { id: "w1", unitId: "red-a", kind: "withdraw" },
      { id: "w2", unitId: "red-b", kind: "withdraw" },
    ],
  }, opts);
  const redA = byId(withdrawing, "red-a");
  const redB = byId(withdrawing, "red-b");
  const lossA = 100 - redA.strength;
  const lossB = 100 - redB.strength;
  assert.ok(Math.abs(lossA - 4.375) <= 0.25, `whole-line withdrawal loss per formation (${lossA.toFixed(3)})`);
  assert.ok(Math.abs(lossB - 4.375) <= 0.25, `whole-line withdrawal loss per formation (${lossB.toFixed(3)})`);
  assert.ok(lossA > holdLossA * 4, "withdrawing together costs several times the holding loss");
  assert.equal(byId(withdrawing, "blue-a").strength, 100, "the enemy is untouched — withdrawing formations have no power");
  const rec = active(withdrawing)[0];
  assert.equal(rec.sides[sideOf(rec, "Redland")].engagedPower, 0);
  assert.equal(roleOf(rec, "red-a"), "withdrawing");
  assert.equal(roleOf(rec, "red-b"), "withdrawing");
  assert.equal(withdrawing.world.pendingUnitOrders.length, 2, "both orders persist while still in contact");
});

test("a withdrawal may not enter another hostile formation's ZoC: it stops at that boundary and is in contact there", () => {
  // Blue-1 is the engaged enemy at 30 km north; Blue-2 sits at 70 km south.
  // Red withdraws south. The escape path crosses Blue-2's 40 km ZoC boundary
  // at lat -3: Red must stop there (in contact with Blue-2), never pass through
  // its zone toward -7 or beyond.
  const out = run(world({
    units: [
      unit("red-a", "Redland", 0, 0, { status: "withdrawing", posture: "withdrawing" }),
      unit("blue-1", "Blueland", 0, 3),
      unit("blue-2", "Blueland", 0, -7),
    ],
    pendingUnitOrders: [{ id: "w1", unitId: "red-a", kind: "withdraw" }],
  }), { elapsedDays: 0.1 });
  const red = byId(out, "red-a");
  const blue2 = byId(out, "blue-2");
  assert.ok(red.lat >= -3.15, `did not enter Blue-2's ZoC beyond its boundary (lat ${red.lat})`);
  assert.ok(red.lat <= -2.7, `advanced to the boundary (lat ${red.lat})`);
  assert.ok(gapKm(red, blue2) >= 39, `stopped at about 40 km from Blue-2 (${gapKm(red, blue2).toFixed(1)} km)`);
  assert.equal(red.status, "withdrawing", "still disengaging, now facing the blocking formation");
  const rec = recOf(out, "red-a");
  assert.ok(rec, "the formation at the boundary is a member of an engagement");
  assert.equal(rec.members.some((member) => member.unitId === "blue-2"), true, "in contact with the formation whose ZoC blocked it");
  assert.equal(roleOf(rec, "red-a"), "withdrawing");
});

test("two formations of one owner completing withdrawal in one skip produce one coalesced event", () => {
  const out = run(world({
    units: [
      unit("red-a", "Redland", 0, 0, { status: "withdrawing", posture: "withdrawing" }),
      unit("red-b", "Redland", 0, 1, { status: "withdrawing", posture: "withdrawing" }),
      unit("blue-a", "Blueland", 0, 3),
    ],
    pendingUnitOrders: [
      { id: "w1", unitId: "red-a", kind: "withdraw" },
      { id: "w2", unitId: "red-b", kind: "withdraw" },
    ],
  }), { elapsedDays: 1 });
  const redA = byId(out, "red-a");
  const redB = byId(out, "red-b");
  assert.equal(redA.status, "idle");
  assert.equal(redB.status, "idle");
  assert.equal(redA.withdrawCooldownHours, 12);
  assert.equal(redB.withdrawCooldownHours, 12);
  assert.equal(out.world.pendingUnitOrders.length, 0);
  assert.equal(withdrawEvents(out).length, 1, "one coalesced withdrawal event, not one per formation");
  assert.equal(active(out).length, 0);
});

test("withdraw cooldown ticks down by elapsed hours and clears at zero", () => {
  // Far-apart belligerents: no contact, just the cooldown clock.
  const base = world({
    units: [
      unit("red-a", "Redland", 0, 0, { withdrawCooldownHours: 12 }),
      unit("blue-a", "Blueland", 20, 20),
    ],
  });
  const quarter = run(base, { elapsedDays: 0.25 });
  assert.ok(Math.abs(Number(byId(quarter, "red-a").withdrawCooldownHours || 0) - 6) <= 0.01, "6 h of a 12 h cooldown");
  const half = run(quarter.world, { elapsedDays: 0.5 });
  assert.equal(Number(byId(half, "red-a").withdrawCooldownHours || 0), 0, "a later 12 h clears it");
  assert.equal(active(half).length, 0);
});

// ===========================================================================
// War openings, events and coalescing
// ===========================================================================

test("war openings become one timeline event each and the queue is consumed without creating a war", () => {
  const input = world({
    units: [unit("red-a", "Redland", 0, 0), unit("blue-a", "Blueland", 40, 0)],
    wars: [],
    warOpenings: [
      { id: "war-open-1", warId: "war-1", aggressor: "Redland", target: "Blueland", cause: "attack", unitId: "red-a", targetId: "blue-a", date: "2026-01-02", round: 2 },
      { id: "war-open-2", warId: "war-2", aggressor: "Kiwiland", target: "Emutopia", cause: "attack", date: "2026-01-02", round: 2 },
      { warId: "" },
    ],
  });
  const snapshot = JSON.stringify(input);
  const out = run(input, { date: "2026-01-02", fromDate: "2026-01-02", toDate: "2026-01-02", round: 2 });
  assert.equal(out.events.length, 2, "one event per well-formed opening; the malformed entry is consumed silently");
  const first = out.events[0];
  assert.equal(first.title, "War begins: Redland attacks Blueland");
  assert.equal(first.source, "engine");
  assert.equal(first.kind, "engine");
  assert.deepEqual(first.tags, ["Military"]);
  assert.equal(first.warId, "war-1");
  assert.deepEqual(first.combatants, ["Redland", "Blueland"]);
  assert.equal(first.date, "2026-01-02");
  assert.equal(first.importance, "major");
  assert.equal(first.playerRelated, false);
  assert.equal(first.round, 2);
  assert.match(first.id, /^engine-op-20260102-war-open-/);
  assert.equal(out.events[1].title, "War begins: Kiwiland attacks Emutopia");
  assert.deepEqual(out.events[1].combatants, ["Kiwiland", "Emutopia"]);
  assert.equal(out.world.warOpenings.length, 0, "the queue is consumed");
  assert.deepEqual(out.world.wars, [], "the resolver never creates a war — openWarAtOrderIssue does");
  assert.equal(JSON.stringify(input), snapshot, "the input world is not mutated");
  // With nothing queued, a world without the field does not gain a stale queue.
  const plain = run(world({ units: [unit("red-a", "Redland", 0, 0)] }), { elapsedDays: 0.25 });
  assert.deepEqual(plain.world.warOpenings, []);
});

test("contact events are coalesced: once when the engagement starts, not again on later skips", () => {
  const base = world({ units: [unit("red-a", "Redland", 0, 0), unit("blue-a", "Blueland", 0, 3)] });
  const first = run(base, { elapsedDays: 1 });
  assert.equal(contactEvents(first).length, 1, "one contact event when the engagement starts");
  assert.equal(active(first).length, 1);
  const recId = active(first)[0].id;
  const second = run(first.world, { elapsedDays: 1 });
  assert.equal(contactEvents(second).length, 0, "an ongoing engagement does not re-announce contact");
  assert.equal(second.events.some((entry) => entry.code === "OP_SUPPORT"), false, "nor does support re-announce itself");
  assert.equal(active(second).length, 1);
  assert.equal(active(second)[0].id, recId, "the engagement keeps its id");
  assert.ok(byId(second, "red-a").strength < byId(first, "red-a").strength, "the fight continues");
});

test("every event has a deterministic id shape and engine metadata", () => {
  const out = run(world({
    units: [unit("red-a", "Redland", 0, 0), unit("red-b", "Redland", 0, 0.5), unit("blue-a", "Blueland", 0, 3)],
  }), { elapsedDays: 4 });
  assert.ok(out.events.length >= 3, `contact, push-back and end events (${eventCodes(out).join(",")})`);
  const ids = new Set();
  for (const entry of out.events) {
    assert.match(entry.id, /^engine-op-\d{8}-[a-z0-9-]+$/, `id ${entry.id}`);
    assert.equal(ids.has(entry.id), false, "event ids are unique");
    ids.add(entry.id);
    assert.equal(entry.source, "engine");
    assert.equal(entry.kind, "engine");
    assert.deepEqual(entry.tags, ["Military"]);
    assert.equal(entry.date, "2026-01-01");
    assert.equal(entry.round, 1);
    assert.ok(["minor", "major"].includes(entry.importance));
    assert.equal(entry.playerRelated, false);
    assert.ok(entry.title && entry.description, "events carry player-readable text");
  }
  assert.ok(hasEvent(out, /contact/i), "contact event");
  assert.ok(pushEvents(out).length === 1, "push-back event");
  assert.ok(hasEvent(out, /engagement ends/i), "engagement-ended event");
  assert.ok(pushEvents(out)[0].importance === "major", "a rout is a major event");
});

// ===========================================================================
// Clustering, merging, ending and release
// ===========================================================================

test("engagements cluster connected fights into one and keep separate fights apart; records have the contract shape", () => {
  const joined = run(world({
    units: [
      unit("red-1", "Redland", 0, 0),
      unit("red-2", "Redland", 0, 6),
      unit("blue-1", "Blueland", 0, 3),
      unit("blue-2", "Blueland", 0, 9),
    ],
  }), { elapsedDays: 0.05 });
  assert.equal(active(joined).length, 1, "all four touch through a chain: one engagement");
  const rec = active(joined)[0];
  assert.equal(rec.members.length, 4);
  assert.equal(rec.status, "active");
  assert.equal(rec.warId, "war-test");
  assert.ok(rec.id && rec.startedAt === "2026-01-01");
  assert.ok(rec.lastEventDate);
  assert.equal(rec.sides.length, 2);
  for (const side of rec.sides) {
    assert.ok(Array.isArray(side.owners));
    assert.ok(side.contact && Number.isFinite(side.contact.lng) && Number.isFinite(side.contact.lat));
    for (const key of ["momentum", "engagedPower", "supportPower", "effectivePower"]) assert.equal(typeof side[key], "number", `side.${key}`);
  }
  for (const member of rec.members) {
    assert.equal(typeof member.unitId, "string");
    assert.equal(typeof member.owner, "string");
    assert.ok(member.side === 0 || member.side === 1);
    assert.ok(["engaged", "frontageReserve", "support", "withdrawing"].includes(member.role));
    assert.equal(typeof member.power, "number");
    assert.equal(typeof member.loss, "number");
  }
  assert.ok(rec.contact && Number.isFinite(rec.contact.lng) && Number.isFinite(rec.contact.lat));
  assert.ok(rec.zoneRadiusKm >= 45, `zone radius covers the ZoC plus buffer (${rec.zoneRadiusKm})`);
  assert.equal(rec.escalation, "skirmish");
  assert.equal(typeof rec.losses.Redland, "number");
  assert.ok(Array.isArray(rec.log) && rec.log.length >= 1 && typeof rec.log[0].at === "string" && typeof rec.log[0].text === "string");
  assert.equal(typeof rec.lastEvent, "string");
  assert.equal(rec.sides[sideOf(rec, "Redland")].engagedPower, 2);
  assert.equal(rec.sides[sideOf(rec, "Blueland")].engagedPower, 2);

  // Two pairs 300 km apart are two separate engagements with distinct ids.
  const apart = run(world({
    units: [
      unit("red-1", "Redland", 0, 0),
      unit("blue-1", "Blueland", 0, 3),
      unit("red-2", "Redland", 30, 0),
      unit("blue-2", "Blueland", 30, 3),
    ],
  }), { elapsedDays: 0.05 });
  assert.equal(active(apart).length, 2);
  const ids = active(apart).map((entry) => entry.id);
  assert.notEqual(ids[0], ids[1], "distinct deterministic ids for two disconnected fights in the same war");
  assert.equal(active(apart).every((entry) => entry.members.length === 2), true);
  assert.ok(contactEvents(apart).length === 2, "one contact event per engagement");
});

test("touching engagements merge into the earlier record, keeping its id, members and momentum", () => {
  const recA = storedRecord({
    id: "eng-old-a",
    startedAt: "2026-01-01",
    sides: [
      { owners: ["Redland"], contact: { lng: 0, lat: 0.5 }, momentum: 0, engagedPower: 1, supportPower: 0, effectivePower: 1, readinessFactor: 1, holdingBonus: 1 },
      { owners: ["Blueland"], contact: { lng: 0, lat: 3.5 }, momentum: 0.5, engagedPower: 1, supportPower: 0, effectivePower: 1, readinessFactor: 1, holdingBonus: 1 },
    ],
    members: [
      { unitId: "red-1", owner: "Redland", side: 0, role: "engaged", power: 1, loss: 0 },
      { unitId: "blue-1", owner: "Blueland", side: 1, role: "engaged", power: 1, loss: 0 },
    ],
  });
  const recB = storedRecord({
    id: "eng-old-b",
    startedAt: "2026-01-02",
    sides: [
      { owners: ["Redland"], contact: { lng: 0, lat: 1.5 }, momentum: 0, engagedPower: 1, supportPower: 0, effectivePower: 1, readinessFactor: 1, holdingBonus: 1 },
      { owners: ["Blueland"], contact: { lng: 0, lat: 4.5 }, momentum: 0.25, engagedPower: 1, supportPower: 0, effectivePower: 1, readinessFactor: 1, holdingBonus: 1 },
    ],
    members: [
      { unitId: "red-2", owner: "Redland", side: 0, role: "engaged", power: 1, loss: 0 },
      { unitId: "blue-2", owner: "Blueland", side: 1, role: "engaged", power: 1, loss: 0 },
    ],
  });
  const out = run(world({
    units: [
      unit("red-1", "Redland", 0, 0),
      unit("red-2", "Redland", 0, 1),
      unit("blue-1", "Blueland", 0, 3),
      unit("blue-2", "Blueland", 0, 4),
    ],
    engagements: [recA, recB],
  }), { elapsedDays: 0.05 });
  assert.equal(active(out).length, 1, "the two fights are now one connected cluster");
  const merged = active(out)[0];
  assert.equal(merged.id, "eng-old-a", "the earlier record's id survives the merge");
  assert.equal(merged.members.length, 4);
  for (const id of ["red-1", "red-2", "blue-1", "blue-2"]) {
    assert.equal(roleOf(merged, id), "engaged");
    assert.equal(byId(out, id).committedTo, "eng-old-a", `${id} is committed to the merged record`);
  }
  const blueSide = sideOf(merged, "Blueland");
  assert.ok(merged.sides[blueSide].momentum > 0.3, `momentum carried into the merge (${merged.sides[blueSide].momentum})`);
  assert.ok(out.events.some((entry) => entry.code === "OP_MERGE" || /engagements merge/i.test(entry.title || "")), "merge event");
});

test("a war that ends releases the line: units go idle, orders clear, the record closes and no more losses", () => {
  const first = run(world({
    units: [
      unit("red-a", "Redland", 0, 0),
      unit("blue-a", "Blueland", 0, 3),
      unit("red-b", "Redland", 0, 20),
    ],
  }), { elapsedDays: 1 });
  const redA = byId(first, "red-a");
  assert.equal(redA.status, "engaged");
  assert.ok(Math.abs(redA.strength - 90) <= 0.3);
  assert.equal(active(first).length, 1);

  // Ceasefire: the war is no longer active. A stale Attack order is cleared and
  // the engaged pair is released with no further losses.
  const ended = {
    ...first.world,
    wars: [war({ status: "ceasefire" })],
    pendingUnitOrders: [{ id: "a1", unitId: "red-b", kind: "attack", targetUnitId: "blue-a", targetId: "blue-a" }],
  };
  const out = run(ended, { elapsedDays: 0.5 });
  const redAfter = byId(out, "red-a");
  const blueAfter = byId(out, "blue-a");
  assert.ok(Math.abs(redAfter.strength - redA.strength) <= 0.05, "no further losses after the ceasefire");
  assert.ok(Math.abs(blueAfter.strength - 90) <= 0.4);
  assert.equal(redAfter.status, "idle");
  assert.equal(blueAfter.status, "idle");
  assert.equal(redAfter.committedTo, undefined);
  assert.equal(blueAfter.committedTo, undefined);
  assert.equal(out.world.engagements.length, 0, "the engagement record left the active list");
  assert.ok(out.world.engagementHistory?.some((rec) => rec.status === "ended"), "and is kept as ended history");
  assert.ok(hasEvent(out, /engagement ends|no longer in contact/i), "engagement-ended event");
  assert.equal(pushEvents(out).length, 0, "no push-back in a ceasefire");
  assert.equal(out.world.pendingUnitOrders.length, 0, "the Attack order on a now-friendly target cleared");
});

// ===========================================================================
// Peace and allies: no friendly fire
// ===========================================================================

test("peace, ceasefire and alliances produce no contact, no losses and no friendly fire", () => {
  // (a) At peace, overlapping formations pass through each other untouched.
  const peace = run(world({
    wars: [],
    units: [unit("red-a", "Redland", 0, 0), unit("blue-a", "Blueland", 0, 0.5)],
  }), { elapsedDays: 1 });
  assert.equal(peace.events.length, 0);
  assert.equal(active(peace).length, 0);
  assert.equal(byId(peace, "red-a").strength, 100);
  assert.equal(byId(peace, "blue-a").strength, 100);
  assert.equal(byId(peace, "red-a").status, "idle");
  assert.equal(byId(peace, "blue-a").status, "idle");

  // (b) A ceasefire war: adjacent formations still do not fight.
  const truce = run(world({
    wars: [war({ status: "ceasefire" })],
    units: [unit("red-a", "Redland", 0, 0), unit("blue-a", "Blueland", 0, 3)],
  }), { elapsedDays: 1 });
  assert.equal(active(truce).length, 0);
  assert.equal(truce.events.length, 0);
  assert.equal(byId(truce, "red-a").strength, 100);
  assert.equal(byId(truce, "blue-a").strength, 100);

  // (c) An alliance overrides a contradictory war record: allies never fight.
  const allied = run(world({
    wars: [war({ sideA: ["Redland"], sideB: ["Kaguland"] })],
    agreements: [{ id: "ag1", type: "alliance", status: "active", parties: ["Redland", "Kaguland"] }],
    units: [unit("red-a", "Redland", 0, 0), unit("kag-a", "Kaguland", 0, 0.5)],
  }), { elapsedDays: 1 });
  assert.equal(active(allied).length, 0, "allies never fight");
  assert.equal(allied.events.length, 0);
  assert.equal(byId(allied, "red-a").strength, 100);
  assert.equal(byId(allied, "kag-a").strength, 100);

  // (d) Co-belligerents sharing a side of an active war never fight each other,
  // even overlapping; the enemy far away is not in contact.
  const coalition = run(world({
    wars: [war({ sideA: ["Redland", "Kaguland"], sideB: ["Blueland"] })],
    units: [unit("red-a", "Redland", 0, 0), unit("kag-a", "Kaguland", 0, 0.4), unit("blue-a", "Blueland", 40, 0)],
  }), { elapsedDays: 0.5 });
  assert.equal(active(coalition).length, 0);
  assert.equal(coalition.events.length, 0);
  assert.equal(byId(coalition, "red-a").strength, 100);
  assert.equal(byId(coalition, "kag-a").strength, 100);
});

// ===========================================================================
// Determinism, immutability, save round-trip, reports and untouched units
// ===========================================================================

test("determinism: same input yields byte-identical world, events and reports, and the input is not mutated", () => {
  const input = world({
    units: [
      unit("red-a", "Redland", 0, 0),
      unit("red-b", "Redland", 0, 0.5),
      unit("red-s", "Redland", 0, -3.5),
      unit("red-mover", "Redland", 5, -5),
      unit("blue-a", "Blueland", 0, 3),
      unit("blue-art", "Blueland", 0, 7, { type: "artillery", maneuverClass: "artillery" }),
    ],
    pendingUnitOrders: [
      { id: "a1", unitId: "red-mover", kind: "attack", targetUnitId: "blue-a", targetId: "blue-a" },
    ],
    warOpenings: [{ id: "war-open-1", warId: "war-test", aggressor: "Redland", target: "Blueland", date: "2026-01-01", round: 1 }],
  });
  const snapshot = JSON.stringify(input);
  const first = run(input, { elapsedDays: 2, seed: "determinism" });
  const second = run(JSON.parse(snapshot), { elapsedDays: 2, seed: "determinism" });
  assert.equal(JSON.stringify(first.world), JSON.stringify(second.world), "world is byte-identical");
  assert.equal(JSON.stringify(first.events), JSON.stringify(second.events), "events are byte-identical");
  assert.equal(JSON.stringify(first.reports), JSON.stringify(second.reports), "reports are byte-identical");
  assert.equal(JSON.stringify(input), snapshot, "the input world is never mutated");
});

test("a saved world round-trips through JSON and continues identically; stored engagements survive", () => {
  const start = world({
    units: [unit("red-a", "Redland", 0, 0), unit("red-b", "Redland", 0, 0.5), unit("blue-a", "Blueland", 0, 3)],
  });
  const first = run(start, { elapsedDays: 2 });
  assert.equal(active(first).length, 1);
  const saved = JSON.parse(JSON.stringify(first.world));
  assert.equal(saved.engagements.length, 1);
  assert.equal(saved.engagements[0].members.length, 3);
  assert.equal(saved.engagements[0].warId, "war-test");
  assert.equal(saved.engagements[0].status, "active");
  assert.equal(normalizeEngagements(saved).length, 1, "the stored record reads back through unitEngagements");
  const direct = run(first.world, { elapsedDays: 2 });
  const reloaded = run(saved, { elapsedDays: 2 });
  assert.equal(JSON.stringify(reloaded.world), JSON.stringify(direct.world), "continuation from a reloaded save is identical");
  assert.equal(JSON.stringify(reloaded.events), JSON.stringify(direct.events));
  assert.equal(active(reloaded).length, 0, "the pushed-back side ends the fight");
  assert.ok(reloaded.world.engagementHistory?.some((rec) => rec.status === "ended"), "the closed record is retained in history");
});

test("reports are a structured array: one entry per active engagement and per operational land formation", () => {
  const out = run(world({
    units: [
      unit("red-a", "Redland", 0, 0),
      unit("red-b", "Redland", 0, 0.5),
      unit("blue-a", "Blueland", 0, 3),
      unit("blue-art", "Blueland", 0, 7, { type: "artillery", maneuverClass: "artillery" }),
      unit("blue-navy", "Blueland", 10, 10, { type: "naval", maneuverClass: "naval" }),
    ],
  }), { elapsedDays: 2 });
  assert.ok(Array.isArray(out.reports), "reports is an array");
  const engagementReports = out.reports.filter((entry) => entry.kind === "engagement");
  const unitReports = out.reports.filter((entry) => entry.kind === "unit");
  assert.equal(engagementReports.length, active(out).length);
  const report = engagementReports[0];
  assert.equal(report.id, active(out)[0].id);
  assert.equal(report.members.length, 3);
  assert.equal(report.sides.length, 2);
  assert.equal(report.status, "active");
  const reportByUnit = new Map(unitReports.map((entry) => [entry.unitId, entry]));
  for (const id of ["red-a", "red-b", "blue-a", "blue-art"]) {
    const entry = reportByUnit.get(id);
    assert.ok(entry, `unit report for ${id}`);
    assert.equal(entry.owner, id.startsWith("red") ? "Redland" : "Blueland");
    assert.equal(typeof entry.strength, "number");
    assert.equal(typeof entry.status, "string");
  }
  assert.equal(reportByUnit.get("red-a").role, "engaged");
  assert.equal(reportByUnit.get("red-a").engagementId, report.id);
  assert.equal(reportByUnit.has("blue-navy"), false, "naval formations are outside the operational land reports");
});

test("non-land formations and their orders pass through untouched; stale orders are dropped", () => {
  const navyOrder = { id: "n1", unitId: "blue-navy", kind: "move", toLng: 20, toLat: 5 };
  const garrisonOrder = { id: "g1", unitId: "red-garrison", kind: "move", toLng: 2, toLat: 2 };
  const airOrder = { id: "air1", unitId: "blue-air", kind: "move", toLng: 3, toLat: 3 };
  const patrolOrder = { id: "p1", unitId: "red-a", kind: "patrol", toLng: 0, toLat: 0, radiusKm: 40 };
  const input = world({
    units: [
      unit("red-a", "Redland", 0, 0),
      unit("red-garrison", "Redland", -10, 0, { type: "garrison", maneuverClass: "garrison" }),
      unit("red-patrol", "Redland", 12, 12),
      unit("blue-navy", "Blueland", 20, 20, { type: "naval", maneuverClass: "naval" }),
      unit("blue-air", "Blueland", 30, 30, { type: "air", maneuverClass: "air" }),
      unit("blue-a", "Blueland", 0, 3),
    ],
    pendingUnitOrders: [
      navyOrder,
      garrisonOrder,
      airOrder,
      { ...patrolOrder, unitId: "red-patrol" },
      { id: "x", unitId: "ghost-unit", kind: "move", toLng: 1, toLat: 1 },
    ],
  });
  const out = run(input, { elapsedDays: 0.25 });
  const kept = new Map(out.world.pendingUnitOrders.map((order) => [order.unitId, order]));
  assert.deepEqual(kept.get("blue-navy"), navyOrder, "naval Move order untouched");
  assert.deepEqual(kept.get("red-garrison"), garrisonOrder, "garrison order untouched");
  assert.deepEqual(kept.get("blue-air"), airOrder, "air order untouched");
  assert.equal(kept.has("ghost-unit"), false, "an order for a missing formation is dropped");
  // The naval/air/garrison formations themselves are not moved or damaged.
  assert.equal(byId(out, "blue-navy").lng, 20);
  assert.equal(byId(out, "red-garrison").lat, 0);
  assert.equal(byId(out, "blue-air").lng, 30);
  // The land formation with a patrol order keeps it for the old engine.
  assert.equal(kept.get("red-patrol")?.kind, "patrol");
});

// ===========================================================================
// 4 × 6 h versus 1 day
// ===========================================================================

test("four 6-hour skips match one day: stationary and moving fights stay within tolerance", () => {
  // (a) Stationary equal battalions: 20 × 0.05-day steps either way.
  const base = world({ units: [unit("red-a", "Redland", 0, 0), unit("blue-a", "Blueland", 0, 3)] });
  const oneDay = run(base, { elapsedDays: 1 });
  let quarter = base;
  for (let i = 0; i < 4; i += 1) quarter = run(quarter, { elapsedDays: 0.25, round: i + 1 }).world;
  const dayRed = byId(oneDay, "red-a");
  const qRed = quarter.units.find((entry) => entry.id === "red-a");
  const qBlue = quarter.units.find((entry) => entry.id === "blue-a");
  assert.ok(Math.abs(dayRed.strength - qRed.strength) <= 0.5, `strength 1d ${dayRed.strength} vs 4×6h ${qRed.strength}`);
  assert.ok(Math.abs(byId(oneDay, "blue-a").strength - qBlue.strength) <= 0.5);
  assert.ok(Math.abs(dayRed.lng - qRed.lng) <= 0.01 && Math.abs(dayRed.lat - qRed.lat) <= 0.01, "same position");
  assert.equal(quarter.engagements.length, 1, "one continuing engagement");
  assert.equal(quarter.engagements[0].id, oneDay.world.engagements[0].id);

  // (b) A moving attack (100 km apart): positions and strengths close within tolerance.
  const attack = () => world({
    units: [unit("red-a", "Redland", 0, 0), unit("blue-a", "Blueland", 0, 10)],
    pendingUnitOrders: [{ id: "a1", unitId: "red-a", kind: "attack", targetUnitId: "blue-a", targetId: "blue-a" }],
  });
  const dayAttack = run(attack(), { elapsedDays: 1, seed: "tol" });
  let quarterAttack = attack();
  for (let i = 0; i < 4; i += 1) quarterAttack = run(quarterAttack, { elapsedDays: 0.25, seed: "tol", round: i + 1 }).world;
  const dr = byId(dayAttack, "red-a");
  const qr = quarterAttack.units.find((entry) => entry.id === "red-a");
  const db = byId(dayAttack, "blue-a");
  const qb = quarterAttack.units.find((entry) => entry.id === "blue-a");
  assert.ok(Math.abs(dr.strength - qr.strength) <= 2, `Red strength 1d ${dr.strength} vs 4×6h ${qr.strength}`);
  assert.ok(Math.abs(db.strength - qb.strength) <= 2, `Blue strength 1d ${db.strength} vs 4×6h ${qb.strength}`);
  assert.ok(gapKm(dr, qr) <= 15, `Red position closes within 15 km (${gapKm(dr, qr).toFixed(1)} km)`);
  assert.equal(qr.status, "engaged");
  assert.equal(qb.status, "engaged");
  assert.ok(gapKm(dr, db) >= 39 && gapKm(dr, db) <= 41);
});

// ===========================================================================
// 500 units / 30 days performance sanity
// ===========================================================================

test("500 units over 30 days in contact resolves in under a second", (t) => {
  // Five sectors of 50 Redland + 50 Blueland battalions, all in contact across
  // the front (the two lines are 40 km apart with 8 km between files). Every
  // formation fights for the whole month.
  const units = [];
  for (let sector = 0; sector < 5; sector += 1) {
    const baseLng = -29 + sector * 14;
    for (let col = 0; col < 5; col += 1) {
      for (let row = 0; row < 10; row += 1) {
        const lat = -5.4 + row * 1.2;
        const mk = (id, owner, lng) => ({ id, name: id, type: "infantry", ownerCode: owner, strength: 100, lng, lat, status: "idle", posture: "", echelon: "battalion", maneuverClass: "infantry" });
        units.push(mk(`red-s${sector}-c${col}-r${row}`, "Redland", baseLng + col * 0.8));
        units.push(mk(`blue-s${sector}-c${col}-r${row}`, "Blueland", baseLng + 4 + col * 0.8));
      }
    }
  }
  assert.equal(units.length, 500);
  const w = world({ units, wars: [war({ id: "war-perf" })] });
  const started = performance.now();
  const out = run(w, { elapsedDays: 30, fromDate: "2026-01-01", toDate: "2026-01-31", date: "2026-01-31", round: 2, seed: "perf" });
  const elapsedMs = performance.now() - started;
  t.diagnostic(`500 units × 30 days: ${elapsedMs.toFixed(1)} ms`);
  assert.ok(elapsedMs < 1000, `resolved in ${elapsedMs.toFixed(1)} ms (target ≤ ~1000 ms)`);
  assert.equal(out.world.units.length, 500);
  assert.equal(active(out).length, 5, "one engagement per sector");
  const members = active(out).reduce((sum, rec) => sum + rec.members.length, 0);
  assert.equal(members, 500, "every formation is in an engagement");
  for (const rec of active(out)) {
    assert.equal(rec.members.length, 100);
    assert.ok(rec.sides.every((side) => Number.isFinite(side.effectivePower) && side.effectivePower > 0));
  }
  for (const u of out.world.units) {
    assert.ok(Number.isFinite(u.strength) && u.strength < 100 && u.strength > 0, `${u.id} strength ${u.strength}`);
    assert.ok(Number.isFinite(u.lng) && Number.isFinite(u.lat));
  }
  assert.ok(Number.isFinite(performance.now() - started));
});
