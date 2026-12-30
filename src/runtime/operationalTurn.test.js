/*! Open Megalomania — fork: operational land + supply orchestration tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/operationalTurn.test.js
//
// One skip runs combat with the readiness the formations brought in, then the
// supply tick pays upkeep and moves readiness for the next skip. On Tiny Planet
// the first 6 h of an Attack opens war, closes the distance to contact and
// leaves an active engagement; an oversized force later runs its stock dry and
// becomes combat ineffective.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { resolveOperationalTurn, operationalElapsedDays, operationalSkipAvailable } from "./operationalTurn.js";
import { applyUnitAttackOrder } from "./unitMapOrders.js";
import { normalizeKeySettlements, normalizeSupplyRules } from "./supply.js";

const bundle = JSON.parse(fs.readFileSync(new URL("../../scenarios/tiny-planet-test-range/tiny-planet-test-range.bundle.json", import.meta.url), "utf8"));
const tiny = () => {
  const world = bundle.data.world;
  return {
    ...structuredClone(world),
    keySettlements: normalizeKeySettlements(world.keySettlements),
    supplyRules: normalizeSupplyRules(world.supplyRules),
    pendingUnitOrders: [],
    wars: [],
    warOpenings: [],
    engagements: [],
    supply: {},
  };
};

test("elapsed helper and skip availability", () => {
  assert.equal(operationalElapsedDays({ elapsedDays: 0.25, fromDate: "2026-01-01", toDate: "2026-01-01" }), 0.25);
  assert.equal(operationalElapsedDays({ elapsedDays: null, fromDate: "2026-01-01", toDate: "2026-01-02" }), 0);
  assert.equal(operationalSkipAvailable(tiny()), true);
  assert.equal(operationalSkipAvailable({ units: [] }), true);
  assert.equal(operationalSkipAvailable(null), false);
});

test("zero elapsed time changes nothing and emits nothing", () => {
  const world = tiny();
  const out = resolveOperationalTurn(world, { elapsedDays: 0, fromDate: "2026-01-01", toDate: "2026-01-01", round: 2 });
  assert.equal(out.world, world);
  assert.deepEqual(out.events, []);
});

test("one 6-hour skip after an Attack opens war, makes contact and opens an engagement, then pays supply", () => {
  // Isolate the two formations near the border: the other land formations on
  // the crowded test island start inside each other's ZoC, which would turn
  // this into a multi-unit meeting engagement before anyone marched.
  const all = tiny();
  const base = {
    ...all,
    units: all.units.filter((unit) => unit.type === "naval" || ["red-1st-rifles", "blue-1st-infantry"].includes(unit.id)),
  };
  // Redland 1st Rifles (-3.75, -0.5) and Blueland 1st Infantry (1.2, -0.5) are
  // 49.5 km apart; an infantry ZoC is 40 km, so the first march must stop at
  // the edge of contact and never tunnel through.
  const ordered = applyUnitAttackOrder(base, {
    unitId: "red-1st-rifles",
    targetUnitId: "blue-1st-infantry",
    player: "Redland",
    gameDate: "2026-01-01",
    round: 2,
    confirmWar: true,
  });
  assert.equal(ordered.ok, true);
  assert.equal(ordered.world.wars.length, 1);
  const out = resolveOperationalTurn(ordered.world, {
    elapsedDays: 0.25,
    fromDate: "2026-01-01",
    toDate: "2026-01-01",
    date: "2026-01-01",
    round: 2,
    seed: "tiny-contact",
  });
  const red = out.world.units.find((unit) => unit.id === "red-1st-rifles");
  const blue = out.world.units.find((unit) => unit.id === "blue-1st-infantry");
  assert.equal(red.status, "engaged");
  assert.equal(blue.status, "engaged");
  assert.ok(red.committedTo && red.committedTo === blue.committedTo);
  assert.equal(out.world.engagements.length, 1);
  assert.equal(out.world.engagements[0].status, "active");
  assert.equal(out.world.engagements[0].members.length, 2);
  assert.equal(out.world.pendingUnitOrders.some((order) => order.unitId === "red-1st-rifles"), false, "the Attack order ends when contact takes over");
  assert.equal(out.world.warOpenings.length, 0, "the war-opening queue became an event");
  // Distance never below the contact edge (the two stopped at the 40 km boundary).
  const km = Math.hypot(Number(red.lng) - Number(blue.lng), Number(red.lat) - Number(blue.lat)) * 10;
  assert.ok(km >= 39 && km <= 41, `contact stop distance ${km.toFixed(2)} km`);
  // Supply ticked after combat: both sides start at 240/day yield and 240/day
  // upkeep, stock 720, so the stock stays whole and no readiness changes.
  assert.equal(out.world.supply.Redland.stock, 720);
  assert.equal(out.world.supply.Blueland.stock, 720);
  assert.equal(red.readiness, 100);
  assert.equal(blue.readiness, 100);
  assert.equal(red.supplyState, "supplied");
  // Events: war opening (Military) and contact/engagement (Military), all engine-sourced.
  assert.ok(out.events.length >= 2, `events: ${out.events.map((event) => event.title).join(" | ")}`);
  assert.ok(out.events.some((event) => /War begins/i.test(event.title) && event.source === "engine"));
  assert.ok(out.events.some((event) => /contact|engagement/i.test(event.title)));
  assert.ok(out.events.every((event) => event.source === "engine" && event.kind === "engine" && event.date === "2026-01-01"));
  // Deterministic replay.
  const again = resolveOperationalTurn(ordered.world, {
    elapsedDays: 0.25, fromDate: "2026-01-01", toDate: "2026-01-01", date: "2026-01-01", round: 2, seed: "tiny-contact",
  });
  assert.equal(JSON.stringify(again.world), JSON.stringify(out.world));
  assert.deepEqual(again.events, out.events);
});

test("an oversized force runs its stock dry and becomes combat ineffective; supply events are coalesced", () => {
  const base = tiny();
  // Eight extra infantry battalions: +80 SP/day against a 240/240 balance, so
  // the 720 stock lasts nine days and the 30-day skip spends the rest short.
  const extra = Array.from({ length: 8 }, (_, index) => ({
    id: `red-extra-${index + 1}`,
    name: `${index + 1}th Extra Infantry`,
    type: "infantry",
    ownerCode: "Redland",
    strength: 100,
    lng: -20 + index * 0.4,
    lat: 5,
    status: "idle",
    echelon: "battalion",
    maneuverClass: "infantry",
  }));
  const world = { ...base, units: [...base.units, ...extra] };
  const out = resolveOperationalTurn(world, {
    elapsedDays: 30,
    fromDate: "2026-01-01",
    toDate: "2026-01-31",
    date: "2026-01-31",
    round: 2,
    seed: "oversize",
  });
  const red = out.world.supply.Redland;
  assert.equal(red.stock, 0, "the reserve ran out");
  assert.ok(red.shortfall > 0, "the tick reports a shortfall");
  // Upkeep is proportional to strength, so after the zero-readiness attrition
  // has worn the formations down the stored upkeep is lower than the 320 they
  // started with; the shortfall ratio is still reported on the tick.
  assert.ok(red.dailyUpkeep > 0);
  const extraOne = out.world.units.find((unit) => unit.id === "red-extra-1");
  assert.ok(extraOne.readiness < 60, `readiness ${extraOne.readiness} should be combat ineffective`);
  assert.equal(extraOne.supplyState, "ineffective");
  assert.ok(out.events.some((event) => /Supply shortfall for Redland/.test(event.title)), "one shortfall event");
  assert.ok(out.events.some((event) => /combat ineffective/i.test(event.title)), "one ineffective event");
  assert.equal(out.events.filter((event) => /Supply shortfall for Redland/.test(event.title)).length, 1, "not one per day");
  assert.equal(out.events.filter((event) => /combat ineffective/i.test(event.title)).length, 1, "not one per unit");
  // Blueland stayed balanced and fully ready.
  assert.equal(out.world.supply.Blueland.stock, 720);
  assert.equal(out.world.units.find((unit) => unit.id === "blue-1st-infantry").readiness, 100);
  // Sub-day ticks make up the same ground smoothly: four 6-hour turns over one
  // day leave the stock where one 1-day turn does (240/240 balance keeps 720).
  const day = resolveOperationalTurn(base, { elapsedDays: 1, fromDate: "2026-02-01", toDate: "2026-02-02", date: "2026-02-02", round: 3 });
  let quarter = base;
  for (let step = 0; step < 4; step += 1) {
    quarter = resolveOperationalTurn(quarter, { elapsedDays: 0.25, fromDate: "2026-02-01", toDate: "2026-02-02", date: "2026-02-02", round: 3, seed: "quarter" }).world;
  }
  assert.equal(day.world.supply.Redland.stock, 720);
  assert.equal(quarter.supply.Redland.stock, 720);
});
