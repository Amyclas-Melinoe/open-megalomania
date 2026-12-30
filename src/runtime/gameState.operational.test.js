/*! Open Megalomania — fork: persistence + order normalization for the operational land/supply layer, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/gameState.operational.test.js
//
// The schema boundary for Stage 1/2: new unit/order fields survive read/write
// (and an older ordinary unit still normalizes exactly as before), attack and
// withdraw orders are not mistaken for moves, and the world's key settlements,
// supply rules, pools, engagements and war-opening queue round-trip.

import test from "node:test";
import assert from "node:assert/strict";

import {
  advanceStandingOrders,
  normalizePendingUnitOrders,
  normalizeUnitEntry,
  normalizeWorldState,
  pruneSatisfiedUnitOrders,
} from "./gameState.js";

const unit = (over = {}) => ({
  id: "unit-1",
  name: "1st Rifles",
  type: "infantry",
  ownerCode: "Redland",
  strength: 100,
  lng: -3.75,
  lat: -0.5,
  status: "idle",
  echelon: "battalion",
  maneuverClass: "infantry",
  ...over,
});

test("readiness, cooldown and supply metadata survive normalization; an ordinary old unit invents none of them", () => {
  const rich = normalizeUnitEntry(unit({
    status: "withdrawing",
    readiness: 57.256,
    withdrawCooldownHours: 12,
    upkeepPerDay: 10,
    supplyState: "shortfall",
    committedTo: "eng-1",
  }));
  assert.equal(rich.readiness, 57.26);
  assert.equal(rich.withdrawCooldownHours, 12);
  assert.equal(rich.upkeepPerDay, 10);
  assert.equal(rich.supplyState, "shortfall");
  assert.equal(rich.status, "withdrawing");
  assert.equal(rich.committedTo, "eng-1");
  assert.equal(normalizeUnitEntry(rich).readiness, 57.26, "idempotent");
  for (const status of ["withdrawing", "routed", "engaged"]) {
    assert.equal(normalizeUnitEntry(unit({ status })).status, status);
  }
  const plain = normalizeUnitEntry(unit());
  for (const key of ["readiness", "withdrawCooldownHours", "upkeepPerDay", "supplyState"]) {
    assert.equal(Object.hasOwn(plain, key), false, `an old unit keeps no ${key}`);
  }
  assert.equal(normalizeUnitEntry(unit({ readiness: 140 })).readiness, 100);
  assert.equal(normalizeUnitEntry(unit({ readiness: -5 })).readiness, 0);
  assert.equal(normalizeUnitEntry(unit({ withdrawCooldownHours: 0 })).withdrawCooldownHours, undefined);
});

test("attack and withdraw orders normalize without a destination; a legacy attack becomes a move", () => {
  const attack = normalizePendingUnitOrders([
    { id: "a1", unitId: "unit-1", kind: "attack", targetUnitId: "t1", targetLabel: "Enemy" },
  ])[0];
  assert.equal(attack.kind, "attack");
  assert.equal(attack.targetUnitId, "t1");
  assert.equal(attack.targetId, "t1");
  assert.equal(attack.toLng, undefined);
  assert.equal(attack.targetLabel, "Enemy");
  const withdraw = normalizePendingUnitOrders([
    { id: "w1", unitId: "unit-1", kind: "withdraw" },
  ])[0];
  assert.equal(withdraw.kind, "withdraw");
  assert.equal(withdraw.toLng, undefined);
  const legacy = normalizePendingUnitOrders([
    { id: "old", unitId: "u1", kind: "attack", toLng: 10, toLat: 10, targetLabel: "Kronstadt" },
  ])[0];
  assert.equal(legacy.kind, "move");
  assert.equal(legacy.toLng, 10);
  assert.equal(legacy.targetLabel, "Kronstadt");
  // Neither new kind is "satisfied" by standing still next to its coordinates.
  const units = [unit({ lng: 10, lat: 10 })];
  assert.equal(pruneSatisfiedUnitOrders(units, [attack]).length, 1);
  assert.equal(pruneSatisfiedUnitOrders(units, [withdraw]).length, 1);
  assert.equal(pruneSatisfiedUnitOrders(units, [normalizePendingUnitOrders([{ unitId: "unit-1", kind: "move", toLng: 10, toLat: 10 }])[0]]).length, 0);
  // An attack with neither target nor place is dropped; so is a move without coordinates.
  assert.equal(normalizePendingUnitOrders([{ unitId: "unit-1", kind: "attack" }, { unitId: "unit-1", kind: "move" }]).length, 0);
});

test("advanceStandingOrders leaves attack/withdraw orders for the operational engine, and skips listed land units", () => {
  const world = {
    units: [unit({ id: "u1", status: "moving" }), unit({ id: "u2", lng: -10, lat: 1 })],
    pendingUnitOrders: [
      { id: "a1", unitId: "u1", kind: "attack", targetUnitId: "enemy" },
      { id: "w1", unitId: "u2", kind: "withdraw" },
    ],
  };
  const after = advanceStandingOrders(world, { fromDate: "2026-01-01", toDate: "2026-01-02", round: 2 });
  assert.deepEqual(after.pendingUnitOrders.map((order) => [order.id, order.kind]), [["a1", "attack"], ["w1", "withdraw"]]);
  assert.equal(after.units[0].lng, -3.75);
  assert.equal(after.units[1].lng, -10);
  // A Move on a skipped land unit is not advanced twice by the old engine.
  const moving = {
    units: [unit({ id: "u1", status: "moving" })],
    pendingUnitOrders: [{ id: "m1", unitId: "u1", kind: "move", toLng: 20, toLat: 20 }],
  };
  const skipped = advanceStandingOrders(moving, { fromDate: "2026-01-01", toDate: "2026-02-01", round: 2, elapsedDays: 30, skipUnitIds: ["u1"] });
  assert.equal(skipped.units[0].lng, -3.75, "the operational engine owns this move");
  assert.equal(skipped.pendingUnitOrders.length, 1, "the move order stays for it");
  const unskipped = advanceStandingOrders(moving, { fromDate: "2026-01-01", toDate: "2026-02-01", round: 2, elapsedDays: 30 });
  assert.notEqual(unskipped.units[0].lng, -3.75, "fronts-on worlds still march normally");
});

test("world normalization preserves key settlements, supply rules/pools, engagements and war openings", () => {
  const input = {
    units: [unit()],
    keySettlements: {
      "RED-W": [{ id: "key-redport", name: "Redport", regionId: "RED-W", kind: "city", lng: -17.5, lat: 0, population: 540000, administrative: true, ownerCode: "Redland" }],
    },
    supplyRules: { version: 1, flatCityYield: 120, startingStockOverrides: { Redland: 720 } },
    supply: {
      Redland: { stock: 720, cap: 720, dailyYield: 240, dailyUpkeep: 240, manpowerPool: 8500, manpowerBase: 8500, shortfall: 0, lastTickDate: "2026-01-02", lastTickRound: 2 },
      Junk: "not an object",
    },
    engagements: [{
      id: "eng-1",
      warId: "war-1",
      status: "active",
      startedAt: "2026-01-02",
      members: [{ unitId: "unit-1", owner: "Redland", side: 0, role: "engaged" }, { unitId: "", owner: "x" }],
      sides: [{ owners: ["Redland"], contact: { lng: -1, lat: 0 } }, { owners: ["Blueland"] }],
      contact: { lng: -1, lat: 0 },
      zoneRadiusKm: 40,
      escalation: "battle",
      elapsedDays: 0.25,
      log: [{ at: "2026-01-02", text: "Contact" }],
    }, { id: "" }],
    warOpenings: [{ id: "war-open-1", warId: "war-1", aggressor: "Redland", target: "Blueland", cause: "attack", date: "2026-01-02", round: 2 }, { warId: "" }],
  };
  const world = normalizeWorldState(input);
  assert.equal(world.keySettlements["RED-W"][0].name, "Redport");
  assert.equal(world.keySettlements["RED-W"][0].population, 540000);
  assert.equal(world.supplyRules.flatCityYield, 120);
  assert.equal(world.supply.Redland.stock, 720);
  assert.equal(world.supply.Redland.manpowerPool, 8500);
  assert.equal(world.supply.Junk, undefined);
  assert.equal(world.engagements.length, 1);
  assert.equal(world.engagements[0].id, "eng-1");
  assert.equal(world.engagements[0].members.length, 1);
  assert.equal(world.engagements[0].zoneRadiusKm, 40);
  assert.equal(world.warOpenings.length, 1);
  assert.equal(world.warOpenings[0].aggressor, "Redland");
  // Round-trip and idempotence.
  const again = normalizeWorldState(JSON.parse(JSON.stringify(world)));
  assert.equal(again.keySettlements["RED-W"][0].id, "key-redport");
  assert.equal(again.supplyRules.startingStockOverrides.Redland, 720);
  assert.equal(again.warOpenings[0].warId, "war-1");
  // A world with none of these fields starts empty, not undefined.
  const empty = normalizeWorldState({});
  assert.deepEqual(empty.keySettlements, {});
  assert.equal(empty.supplyRules, null);
  assert.deepEqual(empty.supply, {});
  assert.deepEqual(empty.engagements, []);
  assert.deepEqual(empty.warOpenings, []);
});
