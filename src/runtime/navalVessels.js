/*! Open Megalomania — fork: naval vessel classes, ratings and loadouts (pure data + helpers) © 2026 Nicholas Krol, AGPL-3.0-or-later; see LICENSE. */
// Twelve ship classes keyed by the modern-equipment ids already used in
// src/engine/economy/modernEquipment.js. Each carries its design ratings
// (air defence, missile defence, anti-ship, anti-submarine), hit points, payload
// capacities, radar coverage, supply need/carry and a short note.
//
// PURE AND IMPORT-FREE: the schema (runtime/gameState.js), the scenario
// exporter (Editor/exportPreset.js), the UI and the future sea-combat engine all
// read one table from here, and its tests run in a bare checkout.
//
// This slice is DATA AND PERSISTENCE ONLY. Nothing here resolves combat, and
// the existing fronts/naval engine is untouched. A unit stores only which class
// it is, its current hit points and its current loadout; everything a class
// can carry lives in the frozen table below.
//
// Ratings: None=0, Bad=25, Meh=50, Good=75, Excellent=100. Canonical rating
// strings are lowercase ("none", "bad", "meh", "good", "excellent").
//
// Payload capacities (units): airSquadrons (squadrons carried; aircraft are
// bought separately and never defaulted above 0), ballisticMissiles,
// cruiseMissiles (for the carrier and UAV carrier this slot is the 72
// Shahed-class one-way attack drones), interceptors (SAM / hit-to-kill
// interceptors, fractional for the frigate's 0.5 SAM-only battery).
//
// Exclusive payloads: the arsenal-cruiser and cruiser load EITHER ballistic OR
// cruise missiles, never both. `normalizePayload` enforces that deterministically
// (cruise wins a tie; a payload naming neither gets the class default, which is
// cruise).

// ---- ratings ---------------------------------------------------------------

export const NAVAL_RATINGS = Object.freeze({
  none: Object.freeze({ id: "none", value: 0, label: "None" }),
  bad: Object.freeze({ id: "bad", value: 25, label: "Bad" }),
  meh: Object.freeze({ id: "meh", value: 50, label: "Meh" }),
  good: Object.freeze({ id: "good", value: 75, label: "Good" }),
  excellent: Object.freeze({ id: "excellent", value: 100, label: "Excellent" }),
});
// Best first, for code that ranks ratings without hard-coding the scale.
export const NAVAL_RATING_IDS = Object.freeze(["none", "bad", "meh", "good", "excellent"]);
// The rating scale, weakest first (None → Excellent).
// The four ratings every class carries, in the order the design table lists them.
export const NAVAL_RATING_KEYS = Object.freeze(["airDefense", "missileDefense", "antiShip", "antiSubmarine"]);

// Canonical rating id for a raw value ("Good" → "good"), or null when unknown.
export const normalizeNavalRating = (value) => {
  const key = typeof value === "string" ? value.trim().toLowerCase() : "";
  return Object.prototype.hasOwnProperty.call(NAVAL_RATINGS, key) ? key : null;
};

// Numeric score of a rating: None 0, Bad 25, Meh 50, Good 75, Excellent 100.
// An unknown rating scores 0 (None), never NaN.
export const ratingValue = (rating) => {
  const key = typeof rating === "string" ? rating.trim().toLowerCase() : "";
  return Object.prototype.hasOwnProperty.call(NAVAL_RATINGS, key) ? NAVAL_RATINGS[key].value : 0;
};

// Display word for a rating ("Good"); an unknown rating reads "None".
export const ratingLabel = (rating) => {
  const key = typeof rating === "string" ? rating.trim().toLowerCase() : "";
  return Object.prototype.hasOwnProperty.call(NAVAL_RATINGS, key) ? NAVAL_RATINGS[key].label : "None";
};

// ---- payload helpers -------------------------------------------------------

const ZERO_CAPACITY = Object.freeze({
  airSquadrons: 0,
  ballisticMissiles: 0,
  cruiseMissiles: 0,
  interceptors: 0,
});

// The four payload fields, in one fixed order everywhere a loadout is written.
export const PAYLOAD_KEYS = Object.freeze(["airSquadrons", "ballisticMissiles", "cruiseMissiles", "interceptors"]);

const capacity = (airSquadrons, ballisticMissiles, cruiseMissiles, interceptors) =>
  Object.freeze({ airSquadrons, ballisticMissiles, cruiseMissiles, interceptors });

const ratings = (airDefense, missileDefense, antiShip, antiSubmarine) =>
  Object.freeze({ airDefense, missileDefense, antiShip, antiSubmarine });

// ---- the twelve ship classes ------------------------------------------------

const defineClass = ({
  id,
  label,
  shortLabel,
  ratings: classRatings,
  hitPoints,
  capacity: classCapacity,
  payloadExclusive = false,
  interceptorLabel = "",
  radar = "none",
  supplyNeed = 0,
  supplyCarry = 0,
  note = "",
}) =>
  Object.freeze({
    id,
    label,
    shortLabel,
    ratings: classRatings,
    hitPoints,
    capacity: classCapacity,
    payloadExclusive,
    interceptorLabel,
    radar,
    supplyNeed,
    supplyCarry,
    note,
  });

const CLASS_LIST = [
  defineClass({
    id: "carrier",
    label: "Queen Elizabeth Aircraft Carrier (no aircraft)",
    shortLabel: "Aircraft Carrier",
    ratings: ratings("excellent", "none", "excellent", "good"),
    hitPoints: 120,
    capacity: capacity(6, 0, 72, 0),
    interceptorLabel: "",
    radar: "none",
    supplyNeed: 50,
    supplyCarry: 50,
    note: "Air wing of 6 squadrons and 72 Shahed-class one-way attack drones; carries 50 supply for air operations.",
  }),
  defineClass({
    id: "arsenal-cruiser",
    label: "Guided-missile Battleship / Arsenal Cruiser",
    shortLabel: "Arsenal Cruiser",
    ratings: ratings("good", "excellent", "good", "meh"),
    hitPoints: 90,
    capacity: capacity(0, 36, 72, 4),
    payloadExclusive: true,
    interceptorLabel: "4 Any",
    radar: "Space/terminal/air defense",
    supplyNeed: 30,
    supplyCarry: 0,
    note: "36 ballistic or 72 cruise missiles, mutually exclusive; 4 Any interceptors; radar covers space, terminal and air defence.",
  }),
  defineClass({
    id: "cruiser",
    label: "Ticonderoga-style Cruiser",
    shortLabel: "Cruiser",
    ratings: ratings("good", "excellent", "meh", "meh"),
    hitPoints: 55,
    capacity: capacity(0, 18, 36, 3),
    payloadExclusive: true,
    interceptorLabel: "3 Any",
    radar: "Space/terminal/air defense",
    supplyNeed: 20,
    supplyCarry: 0,
    note: "18 ballistic or 36 cruise missiles, mutually exclusive; 3 Any interceptors; radar covers space, terminal and air defence.",
  }),
  defineClass({
    id: "destroyer",
    label: "Air-defense / ASW Destroyer",
    shortLabel: "Destroyer",
    ratings: ratings("good", "good", "bad", "excellent"),
    hitPoints: 45,
    capacity: capacity(0, 0, 0, 2),
    interceptorLabel: "2 SAM/Low",
    radar: "Terminal/air defense",
    supplyNeed: 10,
    supplyCarry: 0,
    note: "2 SAM/Low interceptors; radar covers terminal and air defence.",
  }),
  defineClass({
    id: "frigate",
    label: "ASW Frigate / Limited Area Air Defense",
    shortLabel: "Frigate",
    ratings: ratings("bad", "bad", "bad", "good"),
    hitPoints: 32,
    capacity: capacity(0, 0, 0, 0.5),
    interceptorLabel: "0.5 SAM only",
    radar: "Air defense",
    supplyNeed: 5,
    supplyCarry: 0,
    note: "0.5 SAM-only interceptor; radar covers air defence.",
  }),
  defineClass({
    id: "attack-submarine",
    label: "Diesel-electric Attack Submarine",
    shortLabel: "Attack Submarine",
    ratings: ratings("none", "none", "excellent", "excellent"),
    hitPoints: 24,
    capacity: capacity(0, 0, 0, 0),
    interceptorLabel: "",
    radar: "none",
    supplyNeed: 5,
    supplyCarry: 0,
    note: "Excellent anti-ship and anti-submarine; no air or missile defence.",
  }),
  defineClass({
    id: "cruise-submarine",
    label: "Diesel-electric Cruise-missile Submarine",
    shortLabel: "Cruise-missile Submarine",
    ratings: ratings("none", "none", "excellent", "good"),
    hitPoints: 28,
    capacity: capacity(0, 0, 18, 0),
    interceptorLabel: "",
    radar: "none",
    supplyNeed: 5,
    supplyCarry: 0,
    note: "18 cruise missiles; excellent anti-ship, good anti-submarine.",
  }),
  defineClass({
    id: "ballistic-submarine",
    label: "Conventional Ballistic-missile Submarine",
    shortLabel: "Ballistic-missile Submarine",
    ratings: ratings("none", "none", "meh", "meh"),
    hitPoints: 34,
    capacity: capacity(0, 18, 0, 0),
    interceptorLabel: "",
    radar: "none",
    supplyNeed: 10,
    supplyCarry: 0,
    note: "18 ballistic missiles; limited anti-ship and anti-submarine.",
  }),
  defineClass({
    id: "replenishment-ship",
    label: "Fleet Replenishment Ship",
    shortLabel: "Replenishment Ship",
    ratings: ratings("none", "none", "none", "none"),
    hitPoints: 55,
    capacity: capacity(0, 0, 0, 0),
    interceptorLabel: "",
    radar: "none",
    supplyNeed: 0,
    supplyCarry: 50,
    note: "Carries 50 supply and cannot reload VLS.",
  }),
  defineClass({
    id: "uav-carrier",
    label: "UAV Carrier / Amphibious Assault Ship",
    shortLabel: "UAV Carrier",
    ratings: ratings("none", "none", "meh", "meh"),
    hitPoints: 65,
    capacity: capacity(4, 0, 72, 0),
    interceptorLabel: "",
    radar: "none",
    supplyNeed: 20,
    supplyCarry: 30,
    note: "4 air squadrons and 72 Shahed-class one-way attack drones; carries 30 supply.",
  }),
  defineClass({
    id: "helicopter-carrier",
    label: "Helicopter Carrier / Amphibious Assault Ship",
    shortLabel: "Helicopter Carrier",
    ratings: ratings("none", "none", "meh", "meh"),
    hitPoints: 70,
    capacity: capacity(4, 0, 0, 0),
    interceptorLabel: "",
    radar: "none",
    supplyNeed: 20,
    supplyCarry: 30,
    note: "4 air squadrons; carries 30 supply.",
  }),
  defineClass({
    id: "lst",
    label: "Landing Ship Medium / LST",
    shortLabel: "LST",
    ratings: ratings("none", "none", "none", "none"),
    hitPoints: 22,
    capacity: capacity(0, 0, 0, 0),
    interceptorLabel: "",
    radar: "none",
    supplyNeed: 1,
    supplyCarry: 0,
    note: "Landing ship, medium; no aircraft, missiles or interceptors.",
  }),
];

// The class table, keyed by id, and the ids in the design table's order.
export const NAVAL_CLASSES = Object.freeze(Object.fromEntries(CLASS_LIST.map((entry) => [entry.id, entry])));
export const NAVAL_CLASS_IDS = Object.freeze(CLASS_LIST.map((entry) => entry.id));

// The class record for an id, or null when the id names no ship class we know.
// Case and surrounding whitespace are forgiven; anything else is not.
export const navalClassOf = (id) => {
  const key = typeof id === "string" ? id.trim().toLowerCase() : "";
  return Object.prototype.hasOwnProperty.call(NAVAL_CLASSES, key) ? NAVAL_CLASSES[key] : null;
};

// Full display label for a class id ("Air-defense / ASW Destroyer"), or "".
export const navalClassLabel = (id) => navalClassOf(id)?.label ?? "";

// A class record for an id or an already-resolved class object (internal: lets
// the helpers below accept either without looking the object up by id).
const asClass = (shipClass) => {
  if (shipClass && typeof shipClass === "object" && shipClass.capacity) return shipClass;
  return navalClassOf(shipClass);
};

// Frozen maximum loadout for a class id (or class object). An unknown class
// gets the zero capacity, so callers can clamp without a null check.
export const payloadCapacityFor = (shipClass) => asClass(shipClass)?.capacity ?? ZERO_CAPACITY;

// Maximum hit points of a class (its `hitPoints`); 0 for an unknown class.
export const maxHitPointsFor = (shipClass) => asClass(shipClass)?.hitPoints ?? 0;

// The loadout a freshly-built ship of this class starts with:
//   - airSquadrons is ALWAYS 0 (aircraft are bought separately);
//   - interceptors start at capacity;
//   - cruise missiles start at capacity when the class can carry them,
//     otherwise ballistic missiles start at capacity — never both;
//   - everything else is 0 (attack/replenishment/helicopter/LST carry nothing).
export const defaultPayloadFor = (shipClass) => {
  const cls = asClass(shipClass);
  if (!cls) return { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 };
  const cap = cls.capacity;
  const cruiseMissiles = cap.cruiseMissiles > 0 ? cap.cruiseMissiles : 0;
  const ballisticMissiles = cruiseMissiles > 0 ? 0 : cap.ballisticMissiles > 0 ? cap.ballisticMissiles : 0;
  return {
    airSquadrons: 0,
    ballisticMissiles,
    cruiseMissiles,
    interceptors: cap.interceptors > 0 ? cap.interceptors : 0,
  };
};

// Normalise a stored loadout against a class's capacities:
//   - each field is a finite non-negative number, clamped to its capacity;
//     a missing, null or non-finite field counts as 0;
//   - a missing/undefined/null (or non-object) payload is the class default
//     (`defaultPayloadFor`), so a ship that has never been loaded still carries
//     a sensible loadout;
//   - for an exclusive class (arsenal-cruiser, cruiser): if the payload names
//     neither missile type, the class default (cruise) is used; if both are
//     above zero, cruise is kept and ballistic is zeroed; one of them alone is
//     kept as given. Each is still clamped to its own capacity first.
// Returns a fresh plain object with the four fields in fixed order, so callers
// can store or edit it freely.
export const normalizePayload = (payload, shipClass) => {
  const cls = asClass(shipClass);
  const cap = cls?.capacity ?? ZERO_CAPACITY;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return defaultPayloadFor(cls);

  const field = (key) => {
    const raw = payload[key];
    if (raw === undefined || raw === null) return null;
    const value = Number(raw);
    if (!Number.isFinite(value)) return null;
    return Math.max(0, Math.min(cap[key] ?? 0, value));
  };

  const airSquadrons = field("airSquadrons") ?? 0;
  const interceptors = field("interceptors") ?? 0;
  let ballisticMissiles = field("ballisticMissiles");
  let cruiseMissiles = field("cruiseMissiles");

  if (cls?.payloadExclusive) {
    if (ballisticMissiles === null && cruiseMissiles === null) {
      const fallback = defaultPayloadFor(cls);
      ballisticMissiles = fallback.ballisticMissiles;
      cruiseMissiles = fallback.cruiseMissiles;
    } else {
      ballisticMissiles = ballisticMissiles ?? 0;
      cruiseMissiles = cruiseMissiles ?? 0;
      if (ballisticMissiles > 0 && cruiseMissiles > 0) ballisticMissiles = 0;
    }
  } else {
    ballisticMissiles = ballisticMissiles ?? 0;
    cruiseMissiles = cruiseMissiles ?? 0;
  }

  return { airSquadrons, ballisticMissiles, cruiseMissiles, interceptors };
};

// Current hit points clamped to a class's maximum: a finite number in 0..max,
// defaulting to the class maximum when absent or not a number. Returns null for
// an unknown class (there is no maximum to clamp against).
export const normalizeHitPoints = (hitPoints, shipClass) => {
  const cls = asClass(shipClass);
  if (!cls) return null;
  const max = cls.hitPoints;
  if (hitPoints === undefined || hitPoints === null) return max;
  const value = Number(hitPoints);
  if (!Number.isFinite(value)) return max;
  return Math.max(0, Math.min(max, value));
};

// A short one-line description of a loadout for tooltips and compact UI — e.g.
// "72 cruise missiles · 4 interceptors"; an exclusive class never shows both
// missile types, and the carrier's cruise slot reads as its Shahed drones.
// Returns "" when the loadout is empty (so callers can omit the line). The full
// stat block is rendered from the class table and payload in the unit card.
export const formatPayload = (payload, shipClass) => {
  const cls = asClass(shipClass);
  const loadout = normalizePayload(payload, cls);
  const drones = cls?.id === "carrier" || cls?.id === "uav-carrier";
  const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
  const parts = [];
  if (loadout.airSquadrons > 0) parts.push(plural(loadout.airSquadrons, "air squadron", "air squadrons"));
  if (loadout.ballisticMissiles > 0) parts.push(plural(loadout.ballisticMissiles, "ballistic missile", "ballistic missiles"));
  if (loadout.cruiseMissiles > 0) {
    parts.push(drones
      ? plural(loadout.cruiseMissiles, "Shahed drone", "Shahed drones")
      : plural(loadout.cruiseMissiles, "cruise missile", "cruise missiles"));
  }
  if (loadout.interceptors > 0) parts.push(plural(loadout.interceptors, "interceptor", "interceptors"));
  return parts.join(" · ");
};
