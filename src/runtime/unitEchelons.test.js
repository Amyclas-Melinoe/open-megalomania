/*! Open Megalomania — fork: formation echelons and maneuver classes tests © 2026 Nicholas Krol, AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/unitEchelons.test.js
//
// The rules of analysis/contact-and-site-capture-spec.md §4.1–4.2: echelon
// weights, the maneuver-class derivation order (explicit field, legacy flags,
// unit type), the 40/60 km ground ZoC radii and which classes can capture sites.
// No combat is resolved here and none is tested.

import test from "node:test";
import assert from "node:assert/strict";
import {
  ECHELONS,
  UNIT_ECHELONS,
  ECHELON_IDS,
  normalizeEchelon,
  echelonOf,
  echelonLabel,
  echelonWeight,
  MANEUVER_CLASSES,
  MANEUVER_CLASS_IDS,
  normalizeManeuverClass,
  maneuverClassOf,
  maneuverClassLabel,
  zocRadiusKm,
  canCaptureSite,
} from "./unitEchelons.js";

// ---- echelons ---------------------------------------------------------------

test("the three echelons carry their weights, labels and plural labels", () => {
  assert.deepEqual([...ECHELON_IDS], ["battalion", "brigade", "division"]);
  assert.deepEqual(Object.keys(ECHELONS), ["battalion", "brigade", "division"]);
  assert.equal(UNIT_ECHELONS, ECHELONS, "both names expose the same registry");
  assert.deepEqual(
    ECHELON_IDS.map((id) => [id, ECHELONS[id].weight, ECHELONS[id].label, ECHELONS[id].plural]),
    [
      ["battalion", 1, "Battalion", "Battalions"],
      ["brigade", 3, "Brigade", "Brigades"],
      ["division", 9, "Division", "Divisions"],
    ],
  );
  for (const id of ECHELON_IDS) {
    assert.equal(ECHELONS[id].id, id);
    assert.equal(Object.isFrozen(ECHELONS[id]), true);
  }
  assert.equal(Object.isFrozen(ECHELONS), true);
  assert.equal(Object.isFrozen(ECHELON_IDS), true);
  assert.equal(Object.isFrozen(UNIT_ECHELONS), true);
});

test("normalizeEchelon accepts case and spacing, rejects anything else", () => {
  assert.equal(normalizeEchelon("battalion"), "battalion");
  assert.equal(normalizeEchelon("brigade"), "brigade");
  assert.equal(normalizeEchelon("division"), "division");
  assert.equal(normalizeEchelon(" Brigade "), "brigade");
  assert.equal(normalizeEchelon("DIVISION"), "division");
  assert.equal(normalizeEchelon("company"), null, "company is a future echelon, not one of the three");
  assert.equal(normalizeEchelon("corps"), null);
  assert.equal(normalizeEchelon(""), null);
  assert.equal(normalizeEchelon("   "), null);
  assert.equal(normalizeEchelon(null), null);
  assert.equal(normalizeEchelon(undefined), null);
  assert.equal(normalizeEchelon(3), null);
  assert.equal(normalizeEchelon({ weight: 3 }), null);
});

test("echelonOf returns the canonical echelon or null — it never invents one for existing units", () => {
  assert.equal(echelonOf({ type: "infantry" }), null, "a unit authored before echelons existed names none");
  assert.equal(echelonOf({ type: "infantry", echelon: "battalion" }), "battalion");
  assert.equal(echelonOf({ type: "armor", echelon: "Brigade" }), "brigade");
  assert.equal(echelonOf({ echelon: "division" }), "division");
  assert.equal(echelonOf({ echelon: "corps" }), null, "an unknown echelon is not guessed");
  assert.equal(echelonOf({ echelon: "" }), null);
  assert.equal(echelonOf({ echelon: 3 }), null);
  assert.equal(echelonOf("battalion"), "battalion", "an echelon id may be passed directly");
  assert.equal(echelonOf("regiment"), null);
  assert.equal(echelonOf(null), null);
  assert.equal(echelonOf(undefined), null);
});

test("echelonWeight yields the combat weight and falls back to one battalion", () => {
  assert.equal(echelonWeight({ echelon: "battalion" }), 1);
  assert.equal(echelonWeight({ echelon: "brigade" }), 3);
  assert.equal(echelonWeight({ echelon: "division" }), 9);
  assert.equal(echelonWeight({ type: "infantry" }), 1, "an unspecified echelon weighs as one battalion, not zero");
  assert.equal(echelonWeight({ echelon: "corps" }), 1, "an unknown echelon falls back to one battalion");
  assert.equal(echelonWeight({}), 1);
  assert.equal(echelonWeight(null), 1);
  assert.equal(echelonWeight("brigade"), 3, "an echelon id may be passed directly");
  assert.equal(echelonWeight("nonsense"), 1);
  assert.equal(echelonWeight({ echelon: "battalion", strength: 100 }), 1, "strength does not change the echelon weight");
  assert.equal(echelonWeight({ echelon: "division", strength: 50 }), 9);
});

test("echelonLabel names an echelon and is empty for none", () => {
  assert.equal(echelonLabel("battalion"), "Battalion");
  assert.equal(echelonLabel("Brigade"), "Brigade");
  assert.equal(echelonLabel({ echelon: "division" }), "Division");
  assert.equal(echelonLabel("corps"), "");
  assert.equal(echelonLabel(undefined), "");
});

// ---- maneuver classes -------------------------------------------------------

test("there are eight maneuver classes with the spec's ZoC radii and capture eligibility", () => {
  assert.deepEqual([...MANEUVER_CLASS_IDS], ["infantry", "irregular", "armour", "mechanized", "artillery", "garrison", "air", "naval"]);
  assert.deepEqual(Object.keys(MANEUVER_CLASSES), [...MANEUVER_CLASS_IDS]);
  assert.deepEqual(
    MANEUVER_CLASS_IDS.map((id) => [id, MANEUVER_CLASSES[id].zocRadiusKm, MANEUVER_CLASSES[id].canCaptureSite]),
    [
      ["infantry", 40, true],
      ["irregular", 40, true],
      ["armour", 60, true],
      ["mechanized", 60, true],
      ["artillery", 0, false],
      ["garrison", 0, false],
      ["air", 0, false],
      ["naval", 0, false],
    ],
  );
  assert.deepEqual(
    MANEUVER_CLASS_IDS.map((id) => MANEUVER_CLASSES[id].label),
    ["Infantry", "Irregular", "Armour", "Mechanized", "Artillery", "Garrison", "Air", "Naval"],
  );
  for (const id of MANEUVER_CLASS_IDS) {
    assert.equal(MANEUVER_CLASSES[id].id, id);
    assert.equal(Object.isFrozen(MANEUVER_CLASSES[id]), true);
  }
  assert.equal(Object.isFrozen(MANEUVER_CLASSES), true);
  assert.equal(Object.isFrozen(MANEUVER_CLASS_IDS), true);
});

test("normalizeManeuverClass accepts the canonical ids, the armour spelling and the armor alias", () => {
  for (const id of MANEUVER_CLASS_IDS) assert.equal(normalizeManeuverClass(id), id);
  assert.equal(normalizeManeuverClass("armor"), "armour", "the unit type's spelling is an alias");
  assert.equal(normalizeManeuverClass("Armor"), "armour");
  assert.equal(normalizeManeuverClass(" ARMOUR "), "armour");
  assert.equal(normalizeManeuverClass("Mechanized"), "mechanized");
  assert.equal(normalizeManeuverClass("tank"), null);
  assert.equal(normalizeManeuverClass("militia"), null);
  assert.equal(normalizeManeuverClass(""), null);
  assert.equal(normalizeManeuverClass(null), null);
  assert.equal(normalizeManeuverClass(undefined), null);
  assert.equal(normalizeManeuverClass(true), null);
});

test("maneuverClassOf derives the class from unit.type when nothing explicit is given", () => {
  assert.equal(maneuverClassOf({ type: "infantry" }), "infantry");
  assert.equal(maneuverClassOf({ type: "armor" }), "armour");
  assert.equal(maneuverClassOf({ type: "armour" }), "armour");
  assert.equal(maneuverClassOf({ type: "artillery" }), "artillery");
  assert.equal(maneuverClassOf({ type: "garrison" }), "garrison");
  assert.equal(maneuverClassOf({ type: "air" }), "air");
  assert.equal(maneuverClassOf({ type: "naval" }), "naval");
  assert.equal(maneuverClassOf({ type: "Infantry" }), "infantry", "case is forgiven");
  assert.equal(maneuverClassOf({ type: "mech" }), null, "an unknown type has no maneuver class");
  assert.equal(maneuverClassOf({}), null);
  assert.equal(maneuverClassOf(null), null);
  assert.equal(maneuverClassOf(undefined), null);
  assert.equal(maneuverClassOf("infantry"), null, "a string is not a unit record");
});

test("explicit maneuverClass wins over the type and the legacy flags", () => {
  assert.equal(maneuverClassOf({ type: "infantry", maneuverClass: "irregular" }), "irregular");
  assert.equal(maneuverClassOf({ type: "infantry", maneuverClass: "mechanized" }), "mechanized");
  assert.equal(maneuverClassOf({ type: "armor", maneuverClass: "mechanized" }), "mechanized");
  assert.equal(maneuverClassOf({ type: "armor", maneuverClass: "armor" }), "armour", "armor normalises to armour");
  assert.equal(maneuverClassOf({ type: "naval", maneuverClass: "infantry" }), "infantry", "an explicit class overrides even a domain type");
  assert.equal(maneuverClassOf({ type: "infantry", maneuverClass: "tank" }), "infantry", "an invalid explicit class falls back to the type");
  assert.equal(maneuverClassOf({ type: "infantry", maneuverClass: "irregular", irregular: false }), "irregular");
});

test("legacy irregular and mechanized flags are honoured when no explicit class is given", () => {
  assert.equal(maneuverClassOf({ type: "infantry", irregular: true }), "irregular");
  assert.equal(maneuverClassOf({ type: "infantry", mechanized: true }), "mechanized");
  assert.equal(maneuverClassOf({ type: "armor", mechanized: true }), "mechanized");
  assert.equal(maneuverClassOf({ type: "armor", irregular: true }), "irregular");
  assert.equal(maneuverClassOf({ irregular: true }), "irregular");
  assert.equal(maneuverClassOf({ mechanized: true }), "mechanized");
  // Only strictly true counts: a false or truthy-string flag is not a role.
  assert.equal(maneuverClassOf({ type: "infantry", irregular: false }), "infantry");
  assert.equal(maneuverClassOf({ type: "infantry", mechanized: "yes" }), "infantry");
  assert.equal(maneuverClassOf({ type: "armor", irregular: false, mechanized: false }), "armour");
  // Explicit class still beats a flag.
  assert.equal(maneuverClassOf({ type: "infantry", irregular: true, maneuverClass: "infantry" }), "infantry");
  assert.equal(maneuverClassOf({ type: "infantry", irregular: true, maneuverClass: "mechanized" }), "mechanized");
  // Irregular is checked before mechanized when a malformed record sets both.
  assert.equal(maneuverClassOf({ type: "infantry", irregular: true, mechanized: true }), "irregular");
});

test("zocRadiusKm is 40 for infantry and irregulars, 60 for armour and mechanized, 0 for everything else", () => {
  assert.equal(zocRadiusKm({ type: "infantry" }), 40);
  assert.equal(zocRadiusKm({ type: "infantry", echelon: "division" }), 40, "echelon never changes the ZoC radius");
  assert.equal(zocRadiusKm({ type: "infantry", irregular: true }), 40);
  assert.equal(zocRadiusKm({ type: "infantry", maneuverClass: "irregular" }), 40);
  assert.equal(zocRadiusKm({ type: "armor" }), 60);
  assert.equal(zocRadiusKm({ type: "armor", echelon: "brigade" }), 60);
  assert.equal(zocRadiusKm({ type: "armour" }), 60);
  assert.equal(zocRadiusKm({ type: "armor", mechanized: true }), 60);
  assert.equal(zocRadiusKm({ type: "infantry", maneuverClass: "mechanized" }), 60);
  assert.equal(zocRadiusKm({ type: "infantry", maneuverClass: "armour" }), 60);
  assert.equal(zocRadiusKm({ type: "armor", maneuverClass: "infantry" }), 40, "an explicit class sets the radius");
  assert.equal(zocRadiusKm({ type: "artillery" }), 0);
  assert.equal(zocRadiusKm({ type: "garrison" }), 0);
  assert.equal(zocRadiusKm({ type: "air" }), 0);
  assert.equal(zocRadiusKm({ type: "naval" }), 0);
  assert.equal(zocRadiusKm({ type: "unknown" }), 0);
  assert.equal(zocRadiusKm({}), 0);
  assert.equal(zocRadiusKm(null), 0);
});

test("canCaptureSite is true only for ground maneuver formations", () => {
  assert.equal(canCaptureSite({ type: "infantry" }), true);
  assert.equal(canCaptureSite({ type: "infantry", irregular: true }), true);
  assert.equal(canCaptureSite({ type: "infantry", maneuverClass: "irregular" }), true);
  assert.equal(canCaptureSite({ type: "armor" }), true);
  assert.equal(canCaptureSite({ type: "armor", mechanized: true }), true);
  assert.equal(canCaptureSite({ type: "infantry", maneuverClass: "mechanized" }), true);
  assert.equal(canCaptureSite({ type: "infantry", maneuverClass: "armour" }), true);
  assert.equal(canCaptureSite({ type: "artillery" }), false);
  assert.equal(canCaptureSite({ type: "garrison" }), false);
  assert.equal(canCaptureSite({ type: "air" }), false);
  assert.equal(canCaptureSite({ type: "naval" }), false);
  assert.equal(canCaptureSite({ type: "unknown" }), false);
  assert.equal(canCaptureSite({}), false);
  assert.equal(canCaptureSite(null), false);
  // A garrison is a static defender even if it carries a legacy flag? No: the
  // flag makes the formation's role explicit and the flag wins over the type.
  assert.equal(canCaptureSite({ type: "garrison", maneuverClass: "infantry" }), true);
  assert.equal(canCaptureSite({ type: "artillery", irregular: true }), true);
});

test("maneuverClassLabel names a class and is empty for an unknown one", () => {
  assert.equal(maneuverClassLabel("infantry"), "Infantry");
  assert.equal(maneuverClassLabel("armor"), "Armour");
  assert.equal(maneuverClassLabel("mechanized"), "Mechanized");
  assert.equal(maneuverClassLabel("naval"), "Naval");
  assert.equal(maneuverClassLabel("tank"), "");
  assert.equal(maneuverClassLabel(undefined), "");
});
