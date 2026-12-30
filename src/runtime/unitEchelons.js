/*! Open Megalomania — fork: formation echelons and maneuver classes (pure rules) © 2026 Nicholas Krol, AGPL-3.0-or-later; see LICENSE. */
// What a land formation IS, for the operational layer: its echelon (battalion,
// brigade, division) and its maneuver class (infantry, irregular, armour,
// mechanized, artillery, garrison, air, naval).
//
// PURE AND IMPORT-FREE, like unitMotion.js: the schema (runtime/gameState.js),
// the future land-combat engine and the UI all read one vocabulary from here,
// and its tests run in a bare checkout. No combat is resolved in this file —
// these are the rules of the design spec (analysis/contact-and-site-capture-spec.md
// §4.1–4.2): how much combat weight an echelon carries, how far a formation's
// ground zone of control reaches, and whether it can capture a site.
//
// Backward compatibility: an older unit has no `echelon` and no `maneuverClass`.
// `echelonOf` therefore returns null for it (it does NOT invent "battalion");
// `echelonWeight` falls back to a battalion's weight (1) so strength maths keeps
// working, and `maneuverClassOf` derives the class from `unit.type` (and the
// legacy `irregular` / `mechanized` flags) exactly as the spec says.

// ---- echelons ---------------------------------------------------------------

// Combat weight is in battalion-equivalents: one battalion = 1, a brigade = 3,
// a division = 9. `strength` stays 0–100% of establishment for every echelon.
export const ECHELONS = Object.freeze({
  battalion: Object.freeze({ id: "battalion", label: "Battalion", plural: "Battalions", weight: 1 }),
  brigade: Object.freeze({ id: "brigade", label: "Brigade", plural: "Brigades", weight: 3 }),
  division: Object.freeze({ id: "division", label: "Division", plural: "Divisions", weight: 9 }),
});
// The name the task/schema contract also uses for the same registry.
export const UNIT_ECHELONS = ECHELONS;
export const ECHELON_IDS = Object.freeze(Object.keys(ECHELONS));

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

// Canonical echelon id for a raw value, or null when it names no echelon we
// know. "Battalion", " brigade " and "DIVISION" are accepted; junk is not.
export const normalizeEchelon = (value) => {
  const key = typeof value === "string" ? value.trim().toLowerCase() : "";
  return hasOwn(ECHELONS, key) ? key : null;
};

// The echelon a unit record names, canonicalised; null for a unit that names
// none (every unit authored before echelons existed). A string is accepted too
// so callers holding only an id need not wrap it.
export const echelonOf = (unit) => {
  if (typeof unit === "string") return normalizeEchelon(unit);
  return unit && typeof unit === "object" ? normalizeEchelon(unit.echelon) : null;
};

// The display name of an echelon ("Battalion"), or "" when none is named.
// Takes a raw echelon id or a unit record, like `echelonOf`.
export const echelonLabel = (value) => ECHELONS[echelonOf(value)]?.label ?? "";

// Combat weight in battalion-equivalents for a unit (or a raw echelon id).
// An unspecified or unknown echelon counts as one battalion, never zero.
export const echelonWeight = (unit) => {
  const id = unit && typeof unit === "object" ? echelonOf(unit) : normalizeEchelon(unit);
  return ECHELONS[id]?.weight ?? 1;
};

// ---- maneuver classes -------------------------------------------------------

// Ground zone-of-control radius and site-capture eligibility per class, in the
// terms of spec §4.1:
//   infantry / irregular   40 km, can capture
//   armour / mechanized    60 km, can capture
//   artillery / garrison    0 km, cannot capture (garrison defends only)
//   air / naval             0 km on the ground, cannot capture
// `armor` (the unit type's spelling) is accepted as an alias of `armour`.
export const MANEUVER_CLASSES = Object.freeze({
  infantry: Object.freeze({ id: "infantry", label: "Infantry", zocRadiusKm: 40, canCaptureSite: true }),
  irregular: Object.freeze({ id: "irregular", label: "Irregular", zocRadiusKm: 40, canCaptureSite: true }),
  armour: Object.freeze({ id: "armour", label: "Armour", zocRadiusKm: 60, canCaptureSite: true }),
  mechanized: Object.freeze({ id: "mechanized", label: "Mechanized", zocRadiusKm: 60, canCaptureSite: true }),
  artillery: Object.freeze({ id: "artillery", label: "Artillery", zocRadiusKm: 0, canCaptureSite: false }),
  garrison: Object.freeze({ id: "garrison", label: "Garrison", zocRadiusKm: 0, canCaptureSite: false }),
  air: Object.freeze({ id: "air", label: "Air", zocRadiusKm: 0, canCaptureSite: false }),
  naval: Object.freeze({ id: "naval", label: "Naval", zocRadiusKm: 0, canCaptureSite: false }),
});
export const MANEUVER_CLASS_IDS = Object.freeze(Object.keys(MANEUVER_CLASSES));

// Spellings a caller or an authored scenario may use for a canonical class.
const MANEUVER_CLASS_ALIASES = Object.freeze({ armor: "armour" });

// Canonical maneuver class for a raw value, or null when it names none we know.
export const normalizeManeuverClass = (value) => {
  const key = typeof value === "string" ? value.trim().toLowerCase() : "";
  const canonical = hasOwn(MANEUVER_CLASS_ALIASES, key) ? MANEUVER_CLASS_ALIASES[key] : key;
  return hasOwn(MANEUVER_CLASSES, canonical) ? canonical : null;
};

// The unit type each maneuver class is derived from when the unit names none.
// "armour" is accepted as well as the schema's "armor".
const TYPE_MANEUVER_CLASS = Object.freeze({
  infantry: "infantry",
  armor: "armour",
  armour: "armour",
  artillery: "artillery",
  garrison: "garrison",
  air: "air",
  naval: "naval",
});

// The maneuver class a unit belongs to (spec §4.1):
//   1. an explicit valid `maneuverClass` wins ("armor" is read as "armour");
//   2. the legacy `irregular: true` / `mechanized: true` flags, so an authored
//      scenario or older save needs no new type;
//   3. otherwise derived from `unit.type` (infantry, armor, artillery,
//      garrison, air, naval);
//   4. anything else is null — an unknown formation has no ground role.
// An explicit manoeuvre class is NOT written back to the unit record; this is
// derived on read.
export const maneuverClassOf = (unit) => {
  if (!unit || typeof unit !== "object") return null;
  const explicit = normalizeManeuverClass(unit.maneuverClass);
  if (explicit) return explicit;
  if (unit.irregular === true) return "irregular";
  if (unit.mechanized === true) return "mechanized";
  const type = typeof unit.type === "string" ? unit.type.trim().toLowerCase() : "";
  return hasOwn(TYPE_MANEUVER_CLASS, type) ? TYPE_MANEUVER_CLASS[type] : null;
};

// The display name of a maneuver class ("Infantry", "Armour", "Mechanized"…),
// or "" when the class is unknown.
export const maneuverClassLabel = (value) => MANEUVER_CLASSES[normalizeManeuverClass(value)]?.label ?? "";

// Ground zone-of-control radius in km for a formation: 40 for infantry and
// irregulars, 60 for armour and mechanized formations, 0 for everything else
// (artillery, garrison, air, naval, unknown). This is the class radius; a
// patrol order's own radius is the combat engine's concern, not this helper's.
export const zocRadiusKm = (unit) => MANEUVER_CLASSES[maneuverClassOf(unit)]?.zocRadiusKm ?? 0;

// Whether a formation can capture a site: only ground manoeuvre formations
// (infantry, irregular, armour, mechanized). Artillery, garrisons, air and
// naval units cannot.
export const canCaptureSite = (unit) => MANEUVER_CLASSES[maneuverClassOf(unit)]?.canCaptureSite ?? false;
