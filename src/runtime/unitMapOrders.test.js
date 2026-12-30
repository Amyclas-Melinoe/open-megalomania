/*! Open Megalomania — fork: map Move / Hold orders for military tokens, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/unitMapOrders.test.js
//
// The pure contract behind Move and Hold on a unit's map card:
//   - who may be ordered to move (own, non-garrison, not pending/committed);
//   - a destination written as a standing move order in world.pendingUnitOrders
//     (replacing any earlier order for that formation) without mutating input;
//   - Hold cancelling the order and leaving the formation on station;
//   - the engine's advanceStandingOrders (gameState.js) stepping the formation
//     across a time skip at its own pace and pruning the order on arrival —
//     the same path an AI-driven and an engine-only skip use.

import test from "node:test";
import assert from "node:assert/strict";

import {
  UNIT_MAP_MOVE_ARRIVAL_KM,
  UNIT_MAP_ORDER_MESSAGES,
  applyUnitAttackOrder,
  applyUnitHoldOrder,
  applyUnitMoveOrder,
  applyUnitWithdrawOrder,
  areFriendly,
  openWarAtOrderIssue,
  unitMapAttackBlockReason,
  unitMapMoveBlockReason,
  unitMapWithdrawBlockReason,
  warBetween,
} from "./unitMapOrders.js";
import { advanceStandingOrders } from "./gameState.js";
import { kmOnMap } from "./unitMotion.js";

const snapshot = () => ({
  units: [
    { id: "emu-inf", name: "1st Cassowary Guards", type: "infantry", ownerCode: "Emutopia", strength: 100, lng: 131.12, lat: -12.36, status: "idle", posture: "" },
    { id: "emu-navy", name: "Coral Sea Fleet", type: "naval", ownerCode: "Emutopia", strength: 100, lng: 150.66, lat: -33.62, status: "idle", posture: "" },
    { id: "emu-garr", name: "Darwin Garrison", type: "garrison", ownerCode: "Emutopia", strength: 100, lng: 130.8, lat: -12.4, status: "idle", posture: "" },
    { id: "emu-pending", name: "Pending Draft", type: "infantry", ownerCode: "Emutopia", strength: 100, lng: 140, lat: -30, status: "pending", posture: "" },
    { id: "emu-committed", name: "Committed Armour", type: "armor", ownerCode: "Emutopia", strength: 100, lng: 145, lat: -25, status: "engaged", posture: "assaulting", committedTo: "battle-1" },
    { id: "kiw-inf", name: "Auckland Rifles", type: "infantry", ownerCode: "Kiwiland", strength: 100, lng: 174.88, lat: -36.86, status: "idle", posture: "" },
  ],
  pendingUnitOrders: [
    { id: "keep-patrol", unitId: "emu-navy", kind: "patrol", toLng: 152, toLat: -35, radiusKm: 150, untilRound: 5 },
    { id: "other-unit", unitId: "kiw-inf", kind: "move", toLng: 170, toLat: -40 },
  ],
});

const DEST = { lng: 145, lat: -22 }; // inland Queensland, about 1,500 km from Darwin
const move = (world, overrides = {}) => applyUnitMoveOrder(world, {
  unitId: "emu-inf", toLng: DEST.lng, toLat: DEST.lat, targetLabel: "  Queensland  ",
  player: "Emutopia", gameDate: "2016-01-01", round: 2, ...overrides,
});

test("unitMapMoveBlockReason names why a formation cannot be moved, and allows an own movable one", () => {
  const world = snapshot();
  const unit = (id) => world.units.find((entry) => entry.id === id);
  assert.equal(unitMapMoveBlockReason(unit("emu-inf"), "Emutopia"), "");
  assert.equal(unitMapMoveBlockReason(unit("emu-navy"), "Emutopia"), "");
  assert.equal(unitMapMoveBlockReason(unit("emu-inf"), ""), "noPlayer");
  assert.equal(unitMapMoveBlockReason(null, "Emutopia"), "unknownUnit");
  assert.equal(unitMapMoveBlockReason(unit("kiw-inf"), "Emutopia"), "notMine");
  assert.equal(unitMapMoveBlockReason(unit("emu-garr"), "Emutopia"), "garrison");
  assert.equal(unitMapMoveBlockReason(unit("emu-pending"), "Emutopia"), "pending");
  assert.equal(unitMapMoveBlockReason(unit("emu-committed"), "Emutopia"), "committed");
  assert.equal(unitMapMoveBlockReason({ id: "x", type: "infantry", ownerCode: "Emutopia", lng: null, lat: 1 }, "Emutopia"), "unknownUnit");
  // Every refusal has a plain message in the catalog-visible message table.
  for (const reason of ["noPlayer", "unknownUnit", "notMine", "garrison", "pending", "committed", "noPlace", "tooClose", "noOrder"]) {
    assert.ok(UNIT_MAP_ORDER_MESSAGES[reason], reason);
  }
});

test("a Move writes a standing move order for the formation, replacing its earlier order, without mutating the world", () => {
  const before = snapshot();
  const frozen = JSON.stringify(before);
  const result = move(before);
  assert.equal(result.ok, true);
  assert.equal(JSON.stringify(before), frozen, "input world is not mutated");
  assert.equal(result.order.unitId, "emu-inf");
  assert.equal(result.order.kind, "move");
  assert.equal(result.order.toLng, 145);
  assert.equal(result.order.toLat, -22);
  assert.equal(result.order.radiusKm, 0);
  assert.equal(result.order.untilRound, 0);
  assert.equal(result.order.targetLabel, "Queensland");
  assert.equal(result.order.issuedAt, "2016-01-01");
  assert.equal(result.order.issuedRound, 2);
  assert.equal(result.order.id, "player-move-emu-inf");
  assert.ok(result.distanceKm > 1000 && result.distanceKm < 2500, `distance ${result.distanceKm}`);
  const unit = result.world.units.find((entry) => entry.id === "emu-inf");
  assert.equal(unit.status, "moving");
  assert.equal(unit.posture, "");
  assert.equal(unit.orderId, "");
  assert.equal(unit.lng, 131.12, "the formation does not teleport");
  assert.ok(unit.updatedAt);
  // Other formations and their orders are untouched.
  assert.equal(result.world.units.find((entry) => entry.id === "kiw-inf").status, "idle");
  assert.deepEqual(result.world.pendingUnitOrders.find((entry) => entry.id === "keep-patrol"), before.pendingUnitOrders[0]);
  assert.deepEqual(result.world.pendingUnitOrders.find((entry) => entry.id === "other-unit"), before.pendingUnitOrders[1]);
  assert.equal(result.world.pendingUnitOrders.length, 3);
  // Re-issuing replaces the formation's own order (no duplicates), and rounds coordinates.
  const again = move(result.world, { toLng: 145.123456, toLat: -22.987654, targetLabel: "" });
  assert.equal(again.ok, true);
  assert.equal(again.order.toLng, 145.1235);
  assert.equal(again.order.toLat, -22.9877);
  assert.equal(again.order.targetLabel, "");
  const forUnit = again.world.pendingUnitOrders.filter((entry) => entry.unitId === "emu-inf");
  assert.equal(forUnit.length, 1);
  assert.equal(again.world.pendingUnitOrders.length, 3);
  // A naval formation's patrol order is replaced by its new move order.
  const navy = applyUnitMoveOrder(result.world, { unitId: "emu-navy", toLng: 165, toLat: -38, player: "Emutopia" });
  assert.equal(navy.ok, true);
  assert.equal(navy.world.pendingUnitOrders.some((entry) => entry.unitId === "emu-navy" && entry.kind === "patrol"), false);
  assert.equal(navy.world.pendingUnitOrders.filter((entry) => entry.unitId === "emu-navy" && entry.kind === "move").length, 1);
});

test("a Move is refused with a readable reason for every blocked case", () => {
  const before = snapshot();
  const cases = [
    [{ unitId: "emu-garr" }, UNIT_MAP_ORDER_MESSAGES.garrison],
    [{ unitId: "emu-pending" }, UNIT_MAP_ORDER_MESSAGES.pending],
    [{ unitId: "emu-committed" }, UNIT_MAP_ORDER_MESSAGES.committed],
    [{ unitId: "kiw-inf" }, UNIT_MAP_ORDER_MESSAGES.notMine],
    [{ unitId: "missing" }, UNIT_MAP_ORDER_MESSAGES.unknownUnit],
    [{ player: "" }, UNIT_MAP_ORDER_MESSAGES.noPlayer],
    [{ toLat: null }, UNIT_MAP_ORDER_MESSAGES.noPlace],
    [{ toLat: 91 }, UNIT_MAP_ORDER_MESSAGES.noPlace],
    [{ toLng: 181 }, UNIT_MAP_ORDER_MESSAGES.noPlace],
    [{ toLng: Number.NaN }, UNIT_MAP_ORDER_MESSAGES.noPlace],
    [{ toLng: 131.12, toLat: -12.36 }, UNIT_MAP_ORDER_MESSAGES.tooClose],
    [{ toLng: 131.5, toLat: -12.4 }, UNIT_MAP_ORDER_MESSAGES.tooClose],
  ];
  for (const [overrides, error] of cases) {
    const result = move(before, overrides);
    assert.equal(result.ok, false, JSON.stringify(overrides));
    assert.equal(result.error, error, JSON.stringify(overrides));
    assert.equal(result.world, undefined);
  }
  assert.equal(JSON.stringify(before), JSON.stringify(snapshot()), "no refused call changed the world");
  assert.ok(UNIT_MAP_MOVE_ARRIVAL_KM >= 30 && UNIT_MAP_MOVE_ARRIVAL_KM <= 100);
});

test("Hold cancels only that formation's order and leaves it on station", () => {
  const moved = move(snapshot()).world;
  const frozen = JSON.stringify(moved);
  const held = applyUnitHoldOrder(moved, { unitId: "emu-inf", player: "Emutopia" });
  assert.equal(held.ok, true);
  assert.equal(JSON.stringify(moved), frozen, "input world is not mutated");
  const unit = held.world.units.find((entry) => entry.id === "emu-inf");
  assert.equal(unit.status, "idle");
  assert.equal(unit.posture, "holding");
  assert.equal(unit.orderId, "");
  assert.equal(held.world.pendingUnitOrders.some((entry) => entry.unitId === "emu-inf"), false);
  assert.equal(held.world.pendingUnitOrders.length, 2, "other formations keep their orders");
  assert.equal(held.clearedOrder.kind, "move");
  assert.equal(held.unit.id, "emu-inf");
  // Holding a formation under another standing order (the navy's patrol) clears it too.
  const navyHeld = applyUnitHoldOrder(moved, { unitId: "emu-navy", player: "Emutopia" });
  assert.equal(navyHeld.ok, true);
  assert.equal(navyHeld.clearedOrder.id, "keep-patrol");
  assert.equal(navyHeld.world.units.find((entry) => entry.id === "emu-navy").posture, "holding");
  // Refusals: no such formation, not yours, no player, nothing to call off.
  assert.equal(applyUnitHoldOrder(moved, { unitId: "missing", player: "Emutopia" }).error, UNIT_MAP_ORDER_MESSAGES.unknownUnit);
  assert.equal(applyUnitHoldOrder(moved, { unitId: "kiw-inf", player: "Emutopia" }).error, UNIT_MAP_ORDER_MESSAGES.notMine);
  assert.equal(applyUnitHoldOrder(moved, { unitId: "emu-inf", player: "" }).error, UNIT_MAP_ORDER_MESSAGES.noPlayer);
  // Fork: a committed formation may now Hold — it stays engaged and defends
  // in place (clearing an attack/withdraw order), rather than reporting that
  // there is nothing to call off.
  const committedHeld = applyUnitHoldOrder(moved, { unitId: "emu-committed", player: "Emutopia" });
  assert.equal(committedHeld.ok, true);
  assert.equal(committedHeld.unit.status, "engaged");
  assert.equal(committedHeld.unit.posture, "holding");
  assert.equal(committedHeld.unit.committedTo, "battle-1");
  // Holding a second time has nothing left to call off.
  assert.equal(applyUnitHoldOrder(held.world, { unitId: "emu-inf", player: "Emutopia" }).error, UNIT_MAP_ORDER_MESSAGES.noOrder);
  // A stale moving flag with no order is still cleared by Hold.
  const stale = { units: [{ id: "u", type: "infantry", ownerCode: "Emutopia", lng: 1, lat: 2, status: "moving", posture: "" }], pendingUnitOrders: [] };
  assert.equal(applyUnitHoldOrder(stale, { unitId: "u", player: "Emutopia" }).world.units[0].status, "idle");
});

test("the engine advances a player Move order across a skip and clears it on arrival, while Hold keeps the formation still", () => {
  // Day one: 500 km for an infantry redeployment in 2016 — part of the way,
  // still moving, order still standing.
  const start = { units: [{ ...snapshot().units[0] }], pendingUnitOrders: [] };
  const ordered = move(start).world;
  const afterOneDay = advanceStandingOrders(ordered, { fromDate: "2016-01-01", toDate: "2016-01-02", round: 2 });
  const march = afterOneDay.units.find((entry) => entry.id === "emu-inf");
  assert.equal(march.status, "moving");
  assert.ok(march.lng > ordered.units[0].lng + 1 && march.lat < ordered.units[0].lat - 1, "moved toward the destination");
  assert.equal(afterOneDay.pendingUnitOrders.some((entry) => entry.unitId === "emu-inf"), true, "order kept while en route");
  assert.ok(kmOnMap(march.lat, march.lng, DEST.lat, DEST.lng) < kmOnMap(-12.36, 131.12, DEST.lat, DEST.lng));
  // Enough time: it arrives, the order is pruned and it reads idle.
  const arrived = advanceStandingOrders(afterOneDay, { fromDate: "2016-01-02", toDate: "2016-03-01", round: 3 });
  const parked = arrived.units.find((entry) => entry.id === "emu-inf");
  assert.ok(kmOnMap(parked.lat, parked.lng, DEST.lat, DEST.lng) <= UNIT_MAP_MOVE_ARRIVAL_KM + 1, "within the arrival radius");
  assert.equal(parked.status, "idle");
  assert.equal(arrived.pendingUnitOrders.some((entry) => entry.unitId === "emu-inf"), false, "order cleared on arrival");
  // Hold before the skip: no order, no movement.
  const held = applyUnitHoldOrder(ordered, { unitId: "emu-inf", player: "Emutopia" }).world;
  const still = advanceStandingOrders(held, { fromDate: "2016-01-01", toDate: "2016-03-01", round: 2 });
  const stayed = still.units.find((entry) => entry.id === "emu-inf");
  assert.equal(stayed.lng, ordered.units[0].lng);
  assert.equal(stayed.lat, ordered.units[0].lat);
  assert.equal(stayed.status, "idle");
  assert.equal(stayed.posture, "holding");
});

test("a sub-day skip marches a standing order by the elapsed fraction of a day, not zero", () => {
  const ordered = move(snapshot()).world;
  const start = ordered.units.find((entry) => entry.id === "emu-inf");
  const fullDay = advanceStandingOrders(ordered, { fromDate: "2016-01-01", toDate: "2016-01-02", round: 2 });
  const dayMoved = kmOnMap(start.lat, start.lng, fullDay.units.find((entry) => entry.id === "emu-inf").lat, fullDay.units.find((entry) => entry.id === "emu-inf").lng);
  assert.ok(dayMoved > 500, `a full day is a real march, got ${dayMoved.toFixed(1)} km`);

  // Six hours stays on 2016-01-01 (the clock has no time of day), yet a quarter
  // of a day of marching must happen. This is the bug the owner hit: the Guards
  // sat still after a 6-hour skip with their order reading "En route".
  const sixHours = advanceStandingOrders(ordered, {
    fromDate: "2016-01-01", toDate: "2016-01-01", elapsedDays: 0.25, round: 2,
  });
  const afterSix = sixHours.units.find((entry) => entry.id === "emu-inf");
  const movedSix = kmOnMap(start.lat, start.lng, afterSix.lat, afterSix.lng);
  assert.ok(Math.abs(movedSix - dayMoved / 4) < 1, `six hours moves one quarter of a day's march (${dayMoved / 4}), got ${movedSix}`);
  assert.ok(movedSix > 100, "the formation visibly moved on the map");
  assert.equal(afterSix.status, "moving");
  assert.equal(sixHours.pendingUnitOrders.some((order) => order.unitId === "emu-inf"), true, "order still standing mid-march");
  assert.ok(kmOnMap(afterSix.lat, afterSix.lng, DEST.lat, DEST.lng) < kmOnMap(start.lat, start.lng, DEST.lat, DEST.lng) - 100);

  // Twelve hours lands on the next date but is still half a day of marching
  // (the requested length wins over the whole-day calendar difference).
  const twelveHours = advanceStandingOrders(ordered, {
    fromDate: "2016-01-01", toDate: "2016-01-02", elapsedDays: 0.5, round: 2,
  });
  const afterTwelve = twelveHours.units.find((entry) => entry.id === "emu-inf");
  const movedTwelve = kmOnMap(start.lat, start.lng, afterTwelve.lat, afterTwelve.lng);
  assert.ok(Math.abs(movedTwelve - dayMoved / 2) < 1, `twelve hours moves half a day's march (${dayMoved / 2}), got ${movedTwelve}`);
});

// ---- Attack, war opening and Withdraw -------------------------------------

test("an Attack at peace asks for war confirmation first, then opens exactly one war at order issue", () => {
  const before = snapshot();
  const frozen = JSON.stringify(before);
  const ask = applyUnitAttackOrder(before, {
    unitId: "emu-inf", targetUnitId: "kiw-inf", player: "Emutopia", gameDate: "2016-01-01", round: 2,
  });
  assert.equal(ask.ok, false);
  assert.equal(ask.needsWarConfirmation, true);
  assert.equal(ask.targetOwner, "Kiwiland");
  assert.equal(ask.targetName, "Auckland Rifles");
  assert.equal(ask.error, UNIT_MAP_ORDER_MESSAGES.needsWar);
  assert.equal(JSON.stringify(before), frozen, "asking first changes nothing");
  assert.equal(before.wars, undefined);

  const made = applyUnitAttackOrder(before, {
    unitId: "emu-inf", targetUnitId: "kiw-inf", player: "Emutopia", gameDate: "2016-01-01", round: 2, confirmWar: true,
  });
  assert.equal(made.ok, true);
  assert.equal(made.warOpened.status, "active");
  assert.deepEqual(made.warOpened.sideA, ["Emutopia"]);
  assert.deepEqual(made.warOpened.sideB, ["Kiwiland"]);
  assert.equal(made.warOpened.startedDate, "2016-01-01");
  assert.equal(made.warOpened.title, "Emutopia–Kiwiland War");
  assert.equal(made.world.wars.length, 1);
  assert.equal(made.world.warOpenings.length, 1);
  assert.equal(made.world.warOpenings[0].warId, made.warOpened.id);
  assert.equal(made.world.warOpenings[0].aggressor, "Emutopia");
  assert.equal(made.world.warOpenings[0].target, "Kiwiland");
  assert.equal(made.order.kind, "attack");
  assert.equal(made.order.targetUnitId, "kiw-inf");
  assert.equal(made.order.targetLabel, "Auckland Rifles");
  assert.equal(made.world.pendingUnitOrders.filter((order) => order.unitId === "emu-inf").length, 1);
  assert.equal(JSON.stringify(before), frozen, "the input world is not mutated");
  assert.equal(warBetween(made.world, "Emutopia", "Kiwiland").id, made.warOpened.id);
  assert.equal(areFriendly(made.world, "Emutopia", "Kiwiland"), false);

  // Already at war: no confirmation and no second war record.
  const again = applyUnitAttackOrder(made.world, {
    unitId: "emu-inf", targetUnitId: "kiw-inf", player: "Emutopia", gameDate: "2016-01-01", round: 2,
  });
  assert.equal(again.ok, true);
  assert.equal(again.warOpened, null);
  assert.equal(again.world.wars.length, 1);
  assert.equal(again.world.warOpenings.length, 1);
  const direct = openWarAtOrderIssue(made.world, { aggressor: "Emutopia", target: "Kiwiland", date: "2016-01-02" });
  assert.equal(direct.ok, true);
  assert.equal(direct.opened, false);
  assert.equal(direct.world.wars.length, 1);
});

test("Attack refusals: friendly allies, combat-ineffective, cooldown, non-maneuver and garrison targets", () => {
  const base = snapshot();
  const world = {
    ...base,
    agreements: [{ id: "ally-1", type: "alliance", status: "active", parties: ["Emutopia", "Kiwiland"] }],
  };
  assert.equal(areFriendly(world, "Emutopia", "Kiwiland"), true);
  assert.equal(unitMapAttackBlockReason(world.units[0], "Emutopia", world.units[5], world), "friendly");
  const allyAttack = applyUnitAttackOrder(world, { unitId: "emu-inf", targetUnitId: "kiw-inf", player: "Emutopia", confirmWar: true });
  assert.equal(allyAttack.ok, false);
  assert.equal(allyAttack.error, UNIT_MAP_ORDER_MESSAGES.friendly);
  assert.equal(allyAttack.world, undefined);

  const weak = { ...base, units: base.units.map((unit) => (unit.id === "emu-inf" ? { ...unit, readiness: 60 } : unit)) };
  assert.equal(unitMapAttackBlockReason(weak.units[0], "Emutopia", weak.units[5], weak), "combatIneffective");
  assert.equal(applyUnitAttackOrder(weak, { unitId: "emu-inf", targetUnitId: "kiw-inf", player: "Emutopia", confirmWar: true }).error, UNIT_MAP_ORDER_MESSAGES.combatIneffective);

  const cooling = { ...base, units: base.units.map((unit) => (unit.id === "emu-inf" ? { ...unit, withdrawCooldownHours: 6 } : unit)) };
  assert.equal(unitMapAttackBlockReason(cooling.units[0], "Emutopia", cooling.units[5], cooling), "cooldown");
  assert.equal(unitMapAttackBlockReason(base.units[1], "Emutopia", base.units[5], base), "notManeuver", "naval is not a land attacker");
  assert.equal(unitMapAttackBlockReason(base.units[2], "Emutopia", base.units[5], base), "notManeuver", "a garrison is not an attacker");
  // With a regular 100 readiness, a garrison attacker is still refused as a non-maneuver formation.
  const garr = { ...base, units: base.units.map((unit) => (unit.id === "emu-garr" ? { ...unit, strength: 100, readiness: 100 } : unit)) };
  assert.equal(unitMapAttackBlockReason(garr.units[2], "Emutopia", garr.units[5], garr), "notManeuver");
  // A garrison is not an Attack target.
  const armed = { ...base, units: base.units.map((unit) => (unit.id === "emu-inf" ? { ...unit, readiness: 100 } : unit)) };
  assert.equal(unitMapAttackBlockReason(armed.units[0], "Emutopia", { id: "g", type: "garrison", ownerCode: "Kiwiland", lng: 1, lat: 1, strength: 100 }, armed), "targetGarrison");
  assert.equal(applyUnitAttackOrder(armed, { unitId: "emu-inf", targetUnitId: "emu-inf", player: "Emutopia", confirmWar: true }).error, UNIT_MAP_ORDER_MESSAGES.self);
});

test("Withdraw is only for a formation in contact; Hold cancels it and keeps the formation engaged", () => {
  const base = snapshot();
  assert.equal(unitMapWithdrawBlockReason(base.units[0], "Emutopia"), "notInContact");
  assert.equal(applyUnitWithdrawOrder(base, { unitId: "emu-inf", player: "Emutopia" }).error, UNIT_MAP_ORDER_MESSAGES.notInContact);

  const inContact = {
    ...base,
    units: base.units.map((unit) => (unit.id === "emu-committed"
      ? { ...unit, committedTo: "eng-1", status: "engaged", posture: "" }
      : unit)),
    pendingUnitOrders: [{ id: "atk", unitId: "emu-committed", kind: "attack", targetUnitId: "kiw-inf" }],
  };
  assert.equal(unitMapWithdrawBlockReason(inContact.units[4], "Emutopia"), "");
  const withdrawing = applyUnitWithdrawOrder(inContact, { unitId: "emu-committed", player: "Emutopia", gameDate: "2016-01-02", round: 3 });
  assert.equal(withdrawing.ok, true);
  assert.equal(withdrawing.order.kind, "withdraw");
  assert.equal(withdrawing.unit.status, "withdrawing");
  assert.equal(withdrawing.unit.posture, "withdrawing");
  assert.equal(withdrawing.unit.committedTo, "eng-1");
  assert.equal(withdrawing.world.pendingUnitOrders.filter((order) => order.unitId === "emu-committed").length, 1);
  assert.equal(unitMapWithdrawBlockReason(withdrawing.unit, "Emutopia"), "alreadyWithdrawing");

  const held = applyUnitHoldOrder(withdrawing.world, { unitId: "emu-committed", player: "Emutopia" });
  assert.equal(held.ok, true);
  assert.equal(held.unit.status, "engaged");
  assert.equal(held.unit.posture, "holding");
  assert.equal(held.unit.committedTo, "eng-1");
  assert.equal(held.world.pendingUnitOrders.some((order) => order.unitId === "emu-committed"), false);

  // While engaged, Attack may only designate the same engagement.
  const same = applyUnitAttackOrder(inContact, {
    unitId: "emu-committed", targetUnitId: "kiw-inf", player: "Emutopia", gameDate: "2016-01-02", round: 3, confirmWar: true,
  });
  assert.equal(same.ok, false, "target is not in the same engagement");
  assert.equal(same.error, UNIT_MAP_ORDER_MESSAGES.engaged);
});
