/*! Open Megalomania — fork: unit schema for echelons, maneuver classes and naval vessel state: tests © 2026 Nicholas Krol, AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/gameState.unitRoles.test.js
//
// Needs a full install: gameState.js -> assets.js -> maplibre-gl.
//
// normalizeUnitEntry used to drop every field it did not name. It now keeps the
// optional formation role (echelon, maneuverClass, legacy irregular/mechanized
// flags) and the naval vessel state (shipClass, hitPoints, maxHitPoints,
// payload) — but only when authored and valid, so every existing unit still
// round-trips byte-for-byte as it did. That backward-compatibility promise is
// pinned first.

import test from "node:test";
import assert from "node:assert/strict";
import { normalizeUnitEntry, normalizeUnits } from "./gameState.js";
import { NAVAL_CLASS_IDS, defaultPayloadFor, navalClassOf } from "./navalVessels.js";
import { buildGameSeed } from "../Editor/exportPreset.js";

const at = (over = {}) => ({
  id: "unit-1",
  name: "1st Guards",
  type: "infantry",
  ownerCode: "France",
  strength: 80,
  lng: 2,
  lat: 48,
  regionId: "",
  status: "idle",
  composition: "",
  note: "",
  posture: "",
  covert: false,
  eventId: "",
  source: "scenario",
  orderId: "",
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
  ...over,
});

const NAVAL_FIELDS = ["shipClass", "hitPoints", "maxHitPoints", "payload"];
const ROLE_FIELDS = ["echelon", "maneuverClass", "irregular", "mechanized"];

test("a unit authored before echelons and ship classes round-trips exactly as it did, with no new keys", () => {
  const plain = at();
  const normalized = normalizeUnitEntry(plain);
  assert.deepEqual(normalized, plain, "the normalised record is byte-for-byte the old output");
  for (const key of [...NAVAL_FIELDS, ...ROLE_FIELDS]) {
    assert.equal(Object.hasOwn(normalized, key), false, `${key} is not invented for an ordinary unit`);
  }
  // The same holds for every existing type, with no role fields authored.
  for (const type of ["infantry", "armor", "artillery", "garrison", "air", "naval"]) {
    const unit = normalizeUnitEntry(at({ type }));
    for (const key of [...NAVAL_FIELDS, ...ROLE_FIELDS]) {
      assert.equal(Object.hasOwn(unit, key), false, `${type} without authored fields carries no ${key}`);
    }
  }
  // And a second pass is a no-op.
  assert.deepEqual(normalizeUnitEntry(normalized), normalized);
});

test("normalizeUnits keeps the optional fields and still drops unusable entries", () => {
  const units = normalizeUnits([
    at({ id: "a", echelon: "brigade" }),
    at({ id: "b", type: "naval", shipClass: "destroyer" }),
    { id: "broken", type: "infantry", ownerCode: "France", lng: "", lat: 10 },
    null,
  ]);
  assert.deepEqual(units.map((unit) => unit.id), ["a", "b"]);
  assert.equal(units[0].echelon, "brigade");
  assert.equal(units[1].shipClass, "destroyer");
  assert.equal(units[1].hitPoints, 45);
  assert.deepEqual(units[1].payload, defaultPayloadFor("destroyer"));
});

// ---- echelons and maneuver classes -------------------------------------------

test("a valid echelon is kept, canonicalised, and an invalid or absent one is omitted", () => {
  assert.equal(normalizeUnitEntry(at({ echelon: "battalion" })).echelon, "battalion");
  assert.equal(normalizeUnitEntry(at({ echelon: "brigade" })).echelon, "brigade");
  assert.equal(normalizeUnitEntry(at({ echelon: "division" })).echelon, "division");
  assert.equal(normalizeUnitEntry(at({ echelon: " Brigade " })).echelon, "brigade", "case and spacing are forgiven");
  assert.equal(normalizeUnitEntry(at({ echelon: "DIVISION" })).echelon, "division");
  for (const bad of ["regiment", "corps", "army", "", "   ", 3, true, { id: "brigade" }]) {
    const unit = normalizeUnitEntry(at({ echelon: bad }));
    assert.equal(Object.hasOwn(unit, "echelon"), false, `invalid echelon ${JSON.stringify(bad)} is dropped`);
  }
  // Every echelon round-trips.
  for (const echelon of ["battalion", "brigade", "division"]) {
    const once = normalizeUnitEntry(at({ echelon }));
    assert.equal(once.echelon, echelon);
    assert.equal(normalizeUnitEntry(once).echelon, echelon);
  }
});

test("a valid maneuverClass is kept, the armor spelling normalises to armour, and junk is dropped", () => {
  for (const cls of ["infantry", "irregular", "artillery", "garrison", "air", "naval"]) {
    assert.equal(normalizeUnitEntry(at({ maneuverClass: cls })).maneuverClass, cls);
  }
  assert.equal(normalizeUnitEntry(at({ maneuverClass: "armor" })).maneuverClass, "armour");
  assert.equal(normalizeUnitEntry(at({ maneuverClass: "armour" })).maneuverClass, "armour");
  assert.equal(normalizeUnitEntry(at({ maneuverClass: " Armor " })).maneuverClass, "armour");
  assert.equal(normalizeUnitEntry(at({ maneuverClass: "Mechanized" })).maneuverClass, "mechanized");
  for (const bad of ["tank", "militia", "", 42, true]) {
    const unit = normalizeUnitEntry(at({ maneuverClass: bad }));
    assert.equal(Object.hasOwn(unit, "maneuverClass"), false, `invalid maneuverClass ${JSON.stringify(bad)} is dropped`);
  }
});

test("legacy irregular/mechanized flags are preserved only when strictly true, and never invented", () => {
  const irregular = normalizeUnitEntry(at({ irregular: true }));
  assert.equal(irregular.irregular, true);
  assert.equal(Object.hasOwn(irregular, "mechanized"), false);
  const mechanized = normalizeUnitEntry(at({ type: "armor", mechanized: true }));
  assert.equal(mechanized.mechanized, true);
  assert.equal(Object.hasOwn(mechanized, "irregular"), false);
  // Both flags and an explicit class survive together; the reader decides priority.
  const both = normalizeUnitEntry(at({ type: "infantry", irregular: true, mechanized: true, maneuverClass: "mechanized" }));
  assert.equal(both.irregular, true);
  assert.equal(both.mechanized, true);
  assert.equal(both.maneuverClass, "mechanized");
  // Non-true values are dropped entirely.
  for (const bad of [false, "true", 1, null, undefined]) {
    const unit = normalizeUnitEntry(at({ irregular: bad, mechanized: bad }));
    assert.equal(Object.hasOwn(unit, "irregular"), false);
    assert.equal(Object.hasOwn(unit, "mechanized"), false);
  }
  // A unit with no role at all does not gain derived flags or a class.
  const derived = normalizeUnitEntry(at({ type: "armor" }));
  for (const key of ROLE_FIELDS) assert.equal(Object.hasOwn(derived, key), false);
});

// ---- naval vessel state --------------------------------------------------------

test("every one of the twelve ship classes is accepted and brings its hit points and default loadout", () => {
  for (const id of NAVAL_CLASS_IDS) {
    const cls = navalClassOf(id);
    const unit = normalizeUnitEntry(at({ type: "naval", shipClass: id }));
    assert.equal(unit.shipClass, id);
    assert.equal(unit.hitPoints, cls.hitPoints, `${id} starts at full hit points`);
    assert.equal(unit.maxHitPoints, cls.hitPoints, `${id} carries its class maximum`);
    assert.deepEqual(unit.payload, defaultPayloadFor(id), `${id} starts with its default loadout`);
    assert.deepEqual(Object.keys(unit.payload), ["airSquadrons", "ballisticMissiles", "cruiseMissiles", "interceptors"]);
    assert.equal(unit.payload.airSquadrons, 0, "aircraft are never part of the default loadout");
    // It round-trips unchanged.
    assert.deepEqual(normalizeUnitEntry(unit), unit);
  }
});

test("a valid shipClass forgives case and surrounding whitespace", () => {
  assert.equal(normalizeUnitEntry(at({ type: "naval", shipClass: " Destroyer " })).shipClass, "destroyer");
  assert.equal(normalizeUnitEntry(at({ type: "naval", shipClass: "ARsenal-Cruiser" })).shipClass, "arsenal-cruiser");
  assert.equal(normalizeUnitEntry(at({ type: "naval", shipClass: "carrier " })).shipClass, "carrier");
});

test("an invalid shipClass is dropped and never adds hit points or payload", () => {
  for (const bad of ["battleship", "submarine", "", 42, null, true]) {
    const unit = normalizeUnitEntry(at({
      type: "naval",
      shipClass: bad,
      hitPoints: 10,
      maxHitPoints: 10,
      payload: { airSquadrons: 1, ballisticMissiles: 1, cruiseMissiles: 1, interceptors: 1 },
    }));
    assert.equal(Object.hasOwn(unit, "shipClass"), false, `invalid shipClass ${JSON.stringify(bad)} is dropped`);
    for (const key of NAVAL_FIELDS) {
      assert.equal(Object.hasOwn(unit, key), false, `no ${key} without a valid ship class`);
    }
    assert.equal(unit.type, "naval", "the unit itself is still valid");
  }
});

test("hitPoints are clamped to the class maximum; maxHitPoints is always the class's own", () => {
  const destroyer = (over) => normalizeUnitEntry(at({ type: "naval", shipClass: "destroyer", ...over }));
  assert.equal(destroyer({ hitPoints: 20 }).hitPoints, 20);
  assert.equal(destroyer({ hitPoints: 20 }).maxHitPoints, 45);
  assert.equal(destroyer({ hitPoints: 0 }).hitPoints, 0, "a ship reduced to 0 hit points keeps 0");
  assert.equal(destroyer({ hitPoints: 999 }).hitPoints, 45, "above maximum clamps down");
  assert.equal(destroyer({ hitPoints: -10 }).hitPoints, 0, "below zero clamps up");
  assert.equal(destroyer({ hitPoints: "oops" }).hitPoints, 45, "non-numeric falls back to full");
  assert.equal(destroyer({ hitPoints: null }).hitPoints, 45, "null falls back to full");
  assert.equal(destroyer({ hitPoints: "30" }).hitPoints, 30, "a numeric string is read as a number");
  // An authored maxHitPoints cannot raise or lower the class's own ceiling.
  assert.equal(destroyer({ hitPoints: 999, maxHitPoints: 999 }).maxHitPoints, 45);
  assert.equal(destroyer({ hitPoints: 20, maxHitPoints: 10 }).hitPoints, 20);
  assert.equal(destroyer({ hitPoints: 20, maxHitPoints: 10 }).maxHitPoints, 45);
  // The carrier's larger hull.
  const carrier = normalizeUnitEntry(at({ type: "naval", shipClass: "carrier", hitPoints: 100 }));
  assert.equal(carrier.hitPoints, 100);
  assert.equal(carrier.maxHitPoints, 120);
});

test("a provided payload is normalised: clamped, missing fields 0, exclusive classes never carry both", () => {
  // Partial payload: unspecified fields are 0, interceptors are not silently refilled.
  const destroyer = normalizeUnitEntry(at({ type: "naval", shipClass: "destroyer", payload: { interceptors: 1 } }));
  assert.deepEqual(destroyer.payload, { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 1 });

  // Clamped to capacity; a carrier keeps its drones in the cruise slot.
  const carrier = normalizeUnitEntry(at({ type: "naval", shipClass: "carrier", payload: { airSquadrons: 99, cruiseMissiles: 999, interceptors: 4 } }));
  assert.deepEqual(carrier.payload, { airSquadrons: 6, ballisticMissiles: 0, cruiseMissiles: 72, interceptors: 0 });
  const uav = normalizeUnitEntry(at({ type: "naval", shipClass: "uav-carrier", payload: { airSquadrons: 2, cruiseMissiles: 72 } }));
  assert.deepEqual(uav.payload, { airSquadrons: 2, ballisticMissiles: 0, cruiseMissiles: 72, interceptors: 0 });

  // Exclusive classes: cruise wins when both are given; ballistic alone stays ballistic.
  const mixed = normalizeUnitEntry(at({ type: "naval", shipClass: "arsenal-cruiser", payload: { ballisticMissiles: 36, cruiseMissiles: 20, interceptors: 99 } }));
  assert.deepEqual(mixed.payload, { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 20, interceptors: 4 });
  const ballistic = normalizeUnitEntry(at({ type: "naval", shipClass: "cruiser", payload: { ballisticMissiles: 99 } }));
  assert.deepEqual(ballistic.payload, { airSquadrons: 0, ballisticMissiles: 18, cruiseMissiles: 0, interceptors: 0 });
  // Neither missile named on an exclusive class: the class default (cruise) instead of zeros.
  const neither = normalizeUnitEntry(at({ type: "naval", shipClass: "cruiser", payload: { interceptors: 1 } }));
  assert.deepEqual(neither.payload, { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 36, interceptors: 1 });
  // A class with no capacity for a field never keeps a value there.
  const submarine = normalizeUnitEntry(at({ type: "naval", shipClass: "attack-submarine", payload: { cruiseMissiles: 10, airSquadrons: 3, interceptors: 2 } }));
  assert.deepEqual(submarine.payload, { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 });
  // Garbage payload means the class default; a valid ship class always tracks a loadout.
  for (const bad of [null, "many", 42, ["interceptors"]]) {
    const unit = normalizeUnitEntry(at({ type: "naval", shipClass: "frigate", payload: bad }));
    assert.deepEqual(unit.payload, defaultPayloadFor("frigate"));
  }
  // A saved, normalised vessel round-trips unchanged.
  const once = normalizeUnitEntry(at({ type: "naval", shipClass: "arsenal-cruiser", hitPoints: 33, payload: { cruiseMissiles: 12, interceptors: 3 } }));
  assert.deepEqual(normalizeUnitEntry(once), once);
});

test("a land unit's own hit-point-looking fields are not preserved without a shipClass", () => {
  const unit = normalizeUnitEntry(at({ type: "infantry", hitPoints: 100, maxHitPoints: 100, payload: defaultPayloadFor("destroyer") }));
  for (const key of NAVAL_FIELDS) assert.equal(Object.hasOwn(unit, key), false);
});

// ---- the scenario export and the game's reader agree ----------------------------

test("units exported by buildGameSeed survive the game's own normaliser with the same role and naval fields", () => {
  const scenario = {
    name: "t",
    metadata: { kind: "import-world", startDate: "1950-01-01" },
    types: [],
    features: [],
    colorOverrides: {},
    flags: {},
    tags: {},
    polities: {},
  };
  const authored = [
    { id: "inf", name: "1st Battalion", type: "infantry", ownerCode: "Aland", strength: 100, lng: 0.5, lat: 0.5, echelon: "battalion" },
    { id: "irr", name: "Militia", type: "infantry", ownerCode: "Aland", strength: 70, lng: 0.6, lat: 0.5, echelon: "brigade", irregular: true },
    { id: "arm", name: "2nd Armoured", type: "armor", ownerCode: "Aland", strength: 90, lng: 0.7, lat: 0.5, echelon: "division", maneuverClass: "armor" },
    { id: "mech", name: "3rd Mechanised", type: "infantry", ownerCode: "Aland", strength: 85, lng: 0.8, lat: 0.5, echelon: "brigade", maneuverClass: "mechanized" },
    { id: "art", name: "4th Artillery", type: "artillery", ownerCode: "Aland", strength: 100, lng: 0.9, lat: 0.5, echelon: "battalion" },
    { id: "gar", name: "City Garrison", type: "garrison", ownerCode: "Aland", strength: 100, lng: 1.0, lat: 0.5 },
    { id: "carrier", name: "HMS Example", type: "naval", ownerCode: "Aland", strength: 100, lng: 1.1, lat: 0.5, shipClass: "carrier" },
    { id: "destroyer", name: "HMS Sample", type: "naval", ownerCode: "Aland", strength: 100, lng: 1.2, lat: 0.5, shipClass: "destroyer", hitPoints: 30, payload: { interceptors: 1 } },
    { id: "arsenal", name: "HMS Magazine", type: "naval", ownerCode: "Aland", strength: 100, lng: 1.3, lat: 0.5, shipClass: "arsenal-cruiser", payload: { ballisticMissiles: 20, cruiseMissiles: 10 } },
  ];
  const seed = buildGameSeed({ ...scenario, units: authored }, { type: "FeatureCollection", features: [] });
  const exported = seed.world.units;
  assert.equal(exported.length, authored.length);
  const loaded = normalizeUnits(exported);
  assert.equal(loaded.length, authored.length);
  // Whatever the exporter wrote is exactly what the game reads back for these fields.
  for (const key of [...ROLE_FIELDS, ...NAVAL_FIELDS]) {
    const pick = (unit) => (Object.hasOwn(unit, key) ? unit[key] : undefined);
    assert.deepEqual(loaded.map(pick), exported.map(pick), `${key} survives the game's normaliser unchanged`);
  }
  const byId = Object.fromEntries(loaded.map((unit) => [unit.id, unit]));
  assert.equal(byId.inf.echelon, "battalion");
  assert.equal(byId.irr.irregular, true);
  assert.equal(byId.arm.maneuverClass, "armour");
  assert.equal(byId.arm.echelon, "division");
  assert.equal(byId.mech.maneuverClass, "mechanized");
  assert.equal(byId.gar.echelon, undefined, "a unit authored with no echelon gains none");
  assert.equal(byId.carrier.hitPoints, 120);
  assert.deepEqual(byId.carrier.payload, defaultPayloadFor("carrier"));
  assert.equal(byId.destroyer.hitPoints, 30);
  assert.deepEqual(byId.destroyer.payload, { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 1 });
  // Arsenal: both missile types were given, so cruise is kept and ballistic zeroed.
  assert.deepEqual(byId.arsenal.payload, { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 10, interceptors: 0 });
  // A second pass through the reader is a no-op.
  assert.deepEqual(normalizeUnits(loaded), loaded);
});
