/*! Open Megalomania — fork: naval vessel classes tests © 2026 Nicholas Krol, AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/navalVessels.test.js
//
// The class table is the contract a scenario author and the unit schema both
// build against, so every one of the twelve classes is pinned here cell by cell:
// ratings, hit points, payload capacities, exclusivity, radar, supply and
// labels. The loadout normaliser is the one place a stored payload is clamped
// and made mutually exclusive; its edge cases are pinned too.

import test from "node:test";
import assert from "node:assert/strict";
import {
  NAVAL_RATINGS,
  NAVAL_RATING_IDS,
  NAVAL_RATING_KEYS,
  NAVAL_CLASSES,
  NAVAL_CLASS_IDS,
  PAYLOAD_KEYS,
  normalizeNavalRating,
  ratingValue,
  ratingLabel,
  navalClassOf,
  navalClassLabel,
  payloadCapacityFor,
  maxHitPointsFor,
  defaultPayloadFor,
  normalizePayload,
  normalizeHitPoints,
  formatPayload,
} from "./navalVessels.js";
import { MODERN_EQUIPMENT } from "../engine/economy/modernEquipment.js";

// The design table, exactly as specified (ratings order: air defence, missile
// defence, anti-ship, anti-submarine).
const EXPECTED = [
  { id: "carrier", shortLabel: "Aircraft Carrier", label: "Queen Elizabeth Aircraft Carrier (no aircraft)", ratings: ["excellent", "none", "excellent", "good"], hitPoints: 120, capacity: [6, 0, 72, 0], exclusive: false, interceptorLabel: "", radar: "none", supplyNeed: 50, supplyCarry: 50 },
  { id: "arsenal-cruiser", shortLabel: "Arsenal Cruiser", label: "Guided-missile Battleship / Arsenal Cruiser", ratings: ["good", "excellent", "good", "meh"], hitPoints: 90, capacity: [0, 36, 72, 4], exclusive: true, interceptorLabel: "4 Any", radar: "Space/terminal/air defense", supplyNeed: 30, supplyCarry: 0 },
  { id: "cruiser", shortLabel: "Cruiser", label: "Ticonderoga-style Cruiser", ratings: ["good", "excellent", "meh", "meh"], hitPoints: 55, capacity: [0, 18, 36, 3], exclusive: true, interceptorLabel: "3 Any", radar: "Space/terminal/air defense", supplyNeed: 20, supplyCarry: 0 },
  { id: "destroyer", shortLabel: "Destroyer", label: "Air-defense / ASW Destroyer", ratings: ["good", "good", "bad", "excellent"], hitPoints: 45, capacity: [0, 0, 0, 2], exclusive: false, interceptorLabel: "2 SAM/Low", radar: "Terminal/air defense", supplyNeed: 10, supplyCarry: 0 },
  { id: "frigate", shortLabel: "Frigate", label: "ASW Frigate / Limited Area Air Defense", ratings: ["bad", "bad", "bad", "good"], hitPoints: 32, capacity: [0, 0, 0, 0.5], exclusive: false, interceptorLabel: "0.5 SAM only", radar: "Air defense", supplyNeed: 5, supplyCarry: 0 },
  { id: "attack-submarine", shortLabel: "Attack Submarine", label: "Diesel-electric Attack Submarine", ratings: ["none", "none", "excellent", "excellent"], hitPoints: 24, capacity: [0, 0, 0, 0], exclusive: false, interceptorLabel: "", radar: "none", supplyNeed: 5, supplyCarry: 0 },
  { id: "cruise-submarine", shortLabel: "Cruise-missile Submarine", label: "Diesel-electric Cruise-missile Submarine", ratings: ["none", "none", "excellent", "good"], hitPoints: 28, capacity: [0, 0, 18, 0], exclusive: false, interceptorLabel: "", radar: "none", supplyNeed: 5, supplyCarry: 0 },
  { id: "ballistic-submarine", shortLabel: "Ballistic-missile Submarine", label: "Conventional Ballistic-missile Submarine", ratings: ["none", "none", "meh", "meh"], hitPoints: 34, capacity: [0, 18, 0, 0], exclusive: false, interceptorLabel: "", radar: "none", supplyNeed: 10, supplyCarry: 0 },
  { id: "replenishment-ship", shortLabel: "Replenishment Ship", label: "Fleet Replenishment Ship", ratings: ["none", "none", "none", "none"], hitPoints: 55, capacity: [0, 0, 0, 0], exclusive: false, interceptorLabel: "", radar: "none", supplyNeed: 0, supplyCarry: 50 },
  { id: "uav-carrier", shortLabel: "UAV Carrier", label: "UAV Carrier / Amphibious Assault Ship", ratings: ["none", "none", "meh", "meh"], hitPoints: 65, capacity: [4, 0, 72, 0], exclusive: false, interceptorLabel: "", radar: "none", supplyNeed: 20, supplyCarry: 30 },
  { id: "helicopter-carrier", shortLabel: "Helicopter Carrier", label: "Helicopter Carrier / Amphibious Assault Ship", ratings: ["none", "none", "meh", "meh"], hitPoints: 70, capacity: [4, 0, 0, 0], exclusive: false, interceptorLabel: "", radar: "none", supplyNeed: 20, supplyCarry: 30 },
  { id: "lst", shortLabel: "LST", label: "Landing Ship Medium / LST", ratings: ["none", "none", "none", "none"], hitPoints: 22, capacity: [0, 0, 0, 0], exclusive: false, interceptorLabel: "", radar: "none", supplyNeed: 1, supplyCarry: 0 },
];

test("the twelve ship classes are keyed by the modern equipment naval ids and listed in table order", () => {
  const equipmentIds = MODERN_EQUIPMENT.filter((item) => item.category === "naval").map((item) => item.id);
  assert.equal(equipmentIds.length, 12, "the equipment table carries twelve naval rows");
  assert.deepEqual([...NAVAL_CLASS_IDS], equipmentIds);
  assert.deepEqual([...NAVAL_CLASS_IDS], EXPECTED.map((row) => row.id));
  assert.deepEqual(Object.keys(NAVAL_CLASSES), [...NAVAL_CLASS_IDS]);
  for (const id of NAVAL_CLASS_IDS) assert.equal(NAVAL_CLASSES[id], navalClassOf(id));
});

for (const row of EXPECTED) {
  test(`${row.id}: ratings, hit points, capacity, exclusivity, radar and supply match the design table`, () => {
    const cls = navalClassOf(row.id);
    assert.ok(cls, "the class exists");
    assert.equal(cls.id, row.id);
    assert.equal(cls.label, row.label);
    assert.equal(cls.shortLabel, row.shortLabel);
    assert.deepEqual(Object.keys(cls.ratings), [...NAVAL_RATING_KEYS], "ratings in air/missile/anti-ship/anti-submarine order");
    assert.deepEqual(NAVAL_RATING_KEYS.map((key) => cls.ratings[key]), row.ratings);
    for (const key of NAVAL_RATING_KEYS) assert.ok(NAVAL_RATING_IDS.includes(cls.ratings[key]), `${key} is a canonical rating`);
    assert.equal(cls.hitPoints, row.hitPoints);
    assert.deepEqual(Object.keys(cls.capacity), [...PAYLOAD_KEYS]);
    assert.deepEqual(PAYLOAD_KEYS.map((key) => cls.capacity[key]), row.capacity);
    assert.equal(cls.payloadExclusive, row.exclusive);
    assert.equal(cls.interceptorLabel, row.interceptorLabel);
    assert.equal(cls.radar, row.radar);
    assert.equal(cls.supplyNeed, row.supplyNeed);
    assert.equal(cls.supplyCarry, row.supplyCarry);
    assert.equal(typeof cls.note, "string");
    assert.ok(cls.note.length > 10, "each class carries a short note");
  });

  test(`${row.id}: default payload is the class default, with air squadrons always 0`, () => {
    const [air, ballistic, cruise, interceptors] = row.capacity;
    assert.deepEqual(defaultPayloadFor(row.id), {
      airSquadrons: 0,
      ballisticMissiles: cruise > 0 ? 0 : ballistic,
      cruiseMissiles: cruise,
      interceptors,
    });
    assert.equal(defaultPayloadFor(row.id).airSquadrons, 0, "aircraft are bought separately");
    if (row.exclusive) {
      assert.equal(defaultPayloadFor(row.id).ballisticMissiles, 0, "an exclusive class defaults to cruise, never both");
      assert.equal(defaultPayloadFor(row.id).cruiseMissiles, cruise);
    }
  });
}

test("the class table and every nested record are frozen", () => {
  const frozen = (value) => Object.isFrozen(value);
  assert.ok(frozen(NAVAL_CLASSES));
  assert.ok(frozen(NAVAL_CLASS_IDS));
  assert.ok(frozen(NAVAL_RATINGS));
  assert.ok(frozen(NAVAL_RATING_IDS));
  assert.ok(frozen(NAVAL_RATING_KEYS));
  assert.ok(frozen(PAYLOAD_KEYS));
  for (const id of NAVAL_CLASS_IDS) {
    const cls = NAVAL_CLASSES[id];
    assert.ok(frozen(cls), `${id} is frozen`);
    assert.ok(frozen(cls.ratings), `${id}.ratings is frozen`);
    assert.ok(frozen(cls.capacity), `${id}.capacity is frozen`);
  }
  assert.throws(() => { NAVAL_CLASSES.carrier.hitPoints = 1; }, TypeError);
  assert.throws(() => { NAVAL_CLASSES.carrier.ratings.airDefense = "bad"; }, TypeError);
  assert.throws(() => { NAVAL_CLASSES.carrier.capacity.cruiseMissiles = 1; }, TypeError);
});

test("the rating scale is None=0, Bad=25, Meh=50, Good=75, Excellent=100 with matching labels", () => {
  assert.deepEqual(NAVAL_RATING_IDS, ["none", "bad", "meh", "good", "excellent"]);
  assert.deepEqual(
    NAVAL_RATING_IDS.map((id) => [id, NAVAL_RATINGS[id].value, NAVAL_RATINGS[id].label]),
    [["none", 0, "None"], ["bad", 25, "Bad"], ["meh", 50, "Meh"], ["good", 75, "Good"], ["excellent", 100, "Excellent"]],
  );
  for (const id of NAVAL_RATING_IDS) {
    assert.equal(ratingValue(id), NAVAL_RATINGS[id].value);
    assert.equal(ratingLabel(id), NAVAL_RATINGS[id].label);
    assert.equal(normalizeNavalRating(id), id);
  }
  assert.equal(ratingValue("Good"), 75, "case is forgiven");
  assert.equal(ratingValue(" excellent "), 100);
  assert.equal(ratingValue("legendary"), 0, "an unknown rating scores 0, never NaN");
  assert.equal(ratingValue(undefined), 0);
  assert.equal(ratingValue(null), 0);
  assert.equal(ratingLabel("legendary"), "None");
  assert.equal(normalizeNavalRating("legendary"), null);
  assert.equal(normalizeNavalRating(75), null);
});

test("navalClassOf and navalClassLabel forgive case and whitespace and reject anything else", () => {
  assert.equal(navalClassOf("destroyer")?.id, "destroyer");
  assert.equal(navalClassOf(" Destroyer ")?.id, "destroyer");
  assert.equal(navalClassOf("DESTROYER")?.id, "destroyer");
  assert.equal(navalClassOf("battleship"), null);
  assert.equal(navalClassOf(""), null);
  assert.equal(navalClassOf(undefined), null);
  assert.equal(navalClassOf(null), null);
  assert.equal(navalClassOf(42), null);
  assert.equal(navalClassLabel("arsenal-cruiser"), "Guided-missile Battleship / Arsenal Cruiser");
  assert.equal(navalClassLabel("nope"), "");
  assert.equal(navalClassLabel(undefined), "");
});

test("capacity and maximum hit points lookups answer for classes and fall back safely for unknown ids", () => {
  assert.equal(maxHitPointsFor("carrier"), 120);
  assert.equal(maxHitPointsFor("lst"), 22);
  assert.equal(maxHitPointsFor("nope"), 0);
  assert.deepEqual(payloadCapacityFor("destroyer"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 2 });
  assert.equal(payloadCapacityFor("arsenal-cruiser"), NAVAL_CLASSES["arsenal-cruiser"].capacity);
  assert.deepEqual(payloadCapacityFor("nope"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 });
  // The helpers also accept a resolved class record.
  assert.equal(payloadCapacityFor(NAVAL_CLASSES.frigate).interceptors, 0.5);
  assert.equal(maxHitPointsFor(NAVAL_CLASSES.frigate), 32);
});

test("default payload: interceptors at capacity, cruise preferred, otherwise ballistic, never both; aircraft always 0", () => {
  assert.deepEqual(defaultPayloadFor("carrier"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 72, interceptors: 0 });
  assert.deepEqual(defaultPayloadFor("arsenal-cruiser"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 72, interceptors: 4 });
  assert.deepEqual(defaultPayloadFor("cruiser"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 36, interceptors: 3 });
  assert.deepEqual(defaultPayloadFor("destroyer"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 2 });
  assert.deepEqual(defaultPayloadFor("frigate"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0.5 });
  assert.deepEqual(defaultPayloadFor("attack-submarine"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 });
  assert.deepEqual(defaultPayloadFor("cruise-submarine"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 18, interceptors: 0 });
  assert.deepEqual(defaultPayloadFor("ballistic-submarine"), { airSquadrons: 0, ballisticMissiles: 18, cruiseMissiles: 0, interceptors: 0 });
  assert.deepEqual(defaultPayloadFor("replenishment-ship"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 });
  assert.deepEqual(defaultPayloadFor("uav-carrier"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 72, interceptors: 0 });
  assert.deepEqual(defaultPayloadFor("helicopter-carrier"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 });
  assert.deepEqual(defaultPayloadFor("lst"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 });
  assert.deepEqual(defaultPayloadFor("nope"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 });
  // A fresh object each time: callers may edit what they are given.
  const first = defaultPayloadFor("cruiser");
  first.cruiseMissiles = 1;
  assert.equal(defaultPayloadFor("cruiser").cruiseMissiles, 36);
});

test("normalizePayload: an absent, null or non-object payload is the class default", () => {
  for (const missing of [undefined, null, "payload", 42, ["cruiseMissiles"]]) {
    assert.deepEqual(normalizePayload(missing, "arsenal-cruiser"), defaultPayloadFor("arsenal-cruiser"));
    assert.deepEqual(normalizePayload(missing, "destroyer"), defaultPayloadFor("destroyer"));
    assert.deepEqual(normalizePayload(missing, "attack-submarine"), defaultPayloadFor("attack-submarine"));
  }
  assert.deepEqual(normalizePayload(undefined, "nope"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 });
});

test("normalizePayload: missing fields default to 0 for a provided payload, and each field is clamped to capacity", () => {
  // A provided payload names what the ship carries; unspecified fields are 0
  // (except the exclusive classes' missile pair, below).
  assert.deepEqual(normalizePayload({ cruiseMissiles: 10 }, "cruise-submarine"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 10, interceptors: 0 });
  assert.deepEqual(normalizePayload({ airSquadrons: 3 }, "carrier"), { airSquadrons: 3, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 });
  assert.deepEqual(normalizePayload({ interceptors: 1 }, "destroyer"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 1 });
  assert.deepEqual(normalizePayload({}, "destroyer"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 });

  // Above capacity clamps down to the class maximum.
  assert.deepEqual(normalizePayload({ airSquadrons: 99, cruiseMissiles: 999, interceptors: 99 }, "carrier"), { airSquadrons: 6, ballisticMissiles: 0, cruiseMissiles: 72, interceptors: 0 });
  assert.deepEqual(normalizePayload({ interceptors: 99 }, "destroyer"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 2 });
  assert.deepEqual(normalizePayload({ interceptors: 99 }, "frigate"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0.5 });
  assert.deepEqual(normalizePayload({ ballisticMissiles: 999 }, "ballistic-submarine"), { airSquadrons: 0, ballisticMissiles: 18, cruiseMissiles: 0, interceptors: 0 });
  assert.deepEqual(normalizePayload({ cruiseMissiles: 999 }, "cruise-submarine"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 18, interceptors: 0 });

  // Negative, NaN and non-numeric values count as 0 — never below zero or NaN.
  assert.deepEqual(normalizePayload({ airSquadrons: -4, cruiseMissiles: -2, interceptors: "many" }, "carrier"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 });
  assert.deepEqual(normalizePayload({ cruiseMissiles: Number.NaN, interceptors: Number.POSITIVE_INFINITY }, "destroyer"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 });
  // A vessel with no capacity for a field never carries it.
  assert.deepEqual(normalizePayload({ cruiseMissiles: 10, ballisticMissiles: 10, interceptors: 5, airSquadrons: 2 }, "attack-submarine"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 });
  assert.deepEqual(normalizePayload({ arcane: 7 }, "lst"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 });
});

test("normalizePayload: exclusive classes carry ballistic OR cruise, never both; cruise wins a tie", () => {
  for (const id of ["arsenal-cruiser", "cruiser"]) {
    const [ballisticCap, cruiseCap, interceptorCap] = ["ballisticMissiles", "cruiseMissiles", "interceptors"].map((key) => NAVAL_CLASSES[id].capacity[key]);

    // Neither missile named → the class default (cruise at capacity).
    assert.deepEqual(normalizePayload({ interceptors: 1 }, id), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: cruiseCap, interceptors: 1 });
    assert.deepEqual(normalizePayload({}, id), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: cruiseCap, interceptors: 0 });

    // Cruise alone is kept.
    assert.deepEqual(normalizePayload({ cruiseMissiles: 5, interceptors: 1 }, id), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 5, interceptors: 1 });
    // Ballistic alone is kept, with no cruise.
    assert.deepEqual(normalizePayload({ ballisticMissiles: 5, interceptors: 1 }, id), { airSquadrons: 0, ballisticMissiles: 5, cruiseMissiles: 0, interceptors: 1 });
    // Both above zero → cruise kept, ballistic zeroed.
    assert.deepEqual(normalizePayload({ ballisticMissiles: 5, cruiseMissiles: 6, interceptors: 1 }, id), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 6, interceptors: 1 });
    // Both above zero: clamping happens first, so a tie at the caps still keeps cruise.
    assert.deepEqual(normalizePayload({ ballisticMissiles: 999, cruiseMissiles: 999 }, id), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: cruiseCap, interceptors: 0 });
    // Each side clamps to its own capacity.
    assert.deepEqual(normalizePayload({ ballisticMissiles: 999 }, id), { airSquadrons: 0, ballisticMissiles: ballisticCap, cruiseMissiles: 0, interceptors: 0 });
    assert.deepEqual(normalizePayload({ cruiseMissiles: 999 }, id), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: cruiseCap, interceptors: 0 });
    // Both explicitly zero → an empty magazine stays empty (both were named).
    assert.deepEqual(normalizePayload({ ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 1 }, id), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 1 });
    // One named zero, the other named positive → the positive one stands.
    assert.deepEqual(normalizePayload({ ballisticMissiles: 0, cruiseMissiles: 7 }, id), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 7, interceptors: 0 });
    assert.deepEqual(normalizePayload({ ballisticMissiles: 7, cruiseMissiles: 0 }, id), { airSquadrons: 0, ballisticMissiles: 7, cruiseMissiles: 0, interceptors: 0 });
    // Interceptors clamp to the class capacity.
    assert.deepEqual(normalizePayload({ cruiseMissiles: 1, interceptors: 99 }, id), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 1, interceptors: interceptorCap });
  }
});

test("normalizePayload: non-exclusive classes accept both missile types and the carrier keeps its drones in the cruise slot", () => {
  // No other class carries both missile types, so this pins the generic branch.
  assert.deepEqual(normalizePayload({ airSquadrons: 4, cruiseMissiles: 72 }, "uav-carrier"), { airSquadrons: 4, ballisticMissiles: 0, cruiseMissiles: 72, interceptors: 0 });
  assert.deepEqual(normalizePayload({ ballisticMissiles: 9, cruiseMissiles: 9 }, "ballistic-submarine"), { airSquadrons: 0, ballisticMissiles: 9, cruiseMissiles: 0, interceptors: 0 }, "a class without a cruise slot drops cruise");
  assert.deepEqual(normalizePayload({ cruiseMissiles: 9 }, "destroyer"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 }, "a class with no cruise capacity carries none");
  assert.deepEqual(normalizePayload({ airSquadrons: 2 }, "helicopter-carrier"), { airSquadrons: 2, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 });
  // Numeric strings are read like numbers.
  assert.deepEqual(normalizePayload({ cruiseMissiles: "18" }, "cruise-submarine"), { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 18, interceptors: 0 });
  // Keys are in fixed order and the result is a plain, editable object.
  const loadout = normalizePayload({ cruiseMissiles: 4 }, "cruise-submarine");
  assert.deepEqual(Object.keys(loadout), [...PAYLOAD_KEYS]);
  assert.equal(Object.isFrozen(loadout), false);
});

test("normalizeHitPoints: default to class maximum, clamp to 0..max, and no class means no value", () => {
  assert.equal(normalizeHitPoints(undefined, "destroyer"), 45);
  assert.equal(normalizeHitPoints(null, "destroyer"), 45);
  assert.equal(normalizeHitPoints("oops", "carrier"), 120);
  assert.equal(normalizeHitPoints(Number.NaN, "frigate"), 32);
  assert.equal(normalizeHitPoints(0, "destroyer"), 0, "a destroyed ship sits at 0, not at its maximum");
  assert.equal(normalizeHitPoints(30, "destroyer"), 30);
  assert.equal(normalizeHitPoints(999, "destroyer"), 45);
  assert.equal(normalizeHitPoints(-10, "destroyer"), 0);
  assert.equal(normalizeHitPoints("30", "destroyer"), 30);
  assert.equal(normalizeHitPoints(12.5, "carrier"), 12.5);
  assert.equal(normalizeHitPoints(45, "nope"), null);
  assert.equal(normalizeHitPoints(undefined, "nope"), null);
  // Accepts a resolved class record too.
  assert.equal(normalizeHitPoints(999, NAVAL_CLASSES["arsenal-cruiser"]), 90);
});

test("formatPayload gives a short line for tooltips and omits an empty loadout", () => {
  assert.equal(formatPayload(undefined, "carrier"), "72 Shahed drones");
  assert.equal(formatPayload(defaultPayloadFor("uav-carrier"), "uav-carrier"), "72 Shahed drones");
  assert.equal(formatPayload(defaultPayloadFor("arsenal-cruiser"), "arsenal-cruiser"), "72 cruise missiles · 4 interceptors");
  assert.equal(formatPayload(defaultPayloadFor("cruiser"), "cruiser"), "36 cruise missiles · 3 interceptors");
  assert.equal(formatPayload(defaultPayloadFor("destroyer"), "destroyer"), "2 interceptors");
  assert.equal(formatPayload(defaultPayloadFor("frigate"), "frigate"), "0.5 interceptors");
  assert.equal(formatPayload(defaultPayloadFor("cruise-submarine"), "cruise-submarine"), "18 cruise missiles");
  assert.equal(formatPayload(defaultPayloadFor("ballistic-submarine"), "ballistic-submarine"), "18 ballistic missiles");
  assert.equal(formatPayload(defaultPayloadFor("attack-submarine"), "attack-submarine"), "");
  assert.equal(formatPayload(defaultPayloadFor("replenishment-ship"), "replenishment-ship"), "");
  assert.equal(formatPayload(defaultPayloadFor("helicopter-carrier"), "helicopter-carrier"), "");
  assert.equal(formatPayload(defaultPayloadFor("lst"), "lst"), "");
  assert.equal(formatPayload({ airSquadrons: 1 }, "carrier"), "1 air squadron");
  assert.equal(formatPayload({ airSquadrons: 2, cruiseMissiles: 10 }, "uav-carrier"), "2 air squadrons · 10 Shahed drones");
  assert.equal(formatPayload({ ballisticMissiles: 1 }, "arsenal-cruiser"), "1 ballistic missile");
  assert.equal(formatPayload({ interceptors: 1 }, "destroyer"), "1 interceptor");
  assert.equal(formatPayload(undefined, "nope"), "");
});
