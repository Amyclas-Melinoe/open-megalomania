/*! Open Megalomania — fork: operational map overlay features (ZoC, engagements, key settlements) © 2026 Nicholas Krol, AGPL-3.0-or-later; see LICENSE. */
// The map's share of the operational layer (Stage 1 + 2): what a player needs
// to READ a fronts-off war at a glance, built as plain GeoJSON out of the world
// records so it can be tested in a bare checkout and drawn by
// OperationalLayers.jsx.
//
//   zocFeatures            one ground zone-of-control ring per land manoeuvre
//                          formation (infantry / irregular 40 km, armour /
//                          mechanized 60 km: runtime/unitEchelons.js). Sized by
//                          the world's own map measure (server/mapDistance.js),
//                          so on Tiny Planet's freeform 10 km-per-degree sheet a
//                          40 km ring is 4 sheet degrees across.
//   engagementFeatures     active engagements: a zone ring round the contact
//                          (zoneRadiusKm) and a contact point marker carrying
//                          the sides, members and escalation.
//   keySettlementFeatures  key settlements as points, with their resolved
//                          controller (runtime/supply.js keySettlementList, the
//                          same resolution the supply panel reads).
//
// PURE: no React, no game state, no drawing colours. Geometry in, records out;
// inputs are never mutated. The layers are OperationalLayers.jsx.

import { mapRing, worldMeasureOf } from "../../../server/mapDistance.js";
import { maneuverClassOf, zocRadiusKm } from "../../runtime/unitEchelons.js";
import { keySettlementList } from "../../runtime/supply.js";

// Ring resolution: a soft circle is plenty at 40–60 km; the first point is
// repeated at the end so the polygon closes.
export const ZOC_RING_POINTS = 48;
export const ENGAGEMENT_RING_POINTS = 48;

// The classes that hold ground: the same four whose zocRadiusKm is above zero
// (MANEUVER_CLASSES in runtime/unitEchelons.js). Artillery, garrisons, air and
// naval formations exert no ground zone of control and so draw no ring.
export const LAND_MANEUVER_CLASSES = Object.freeze(["infantry", "irregular", "armour", "mechanized"]);

// The plain label a contact marker carries. "contact" is the first rung of the
// escalation ladder (unitEngagements.js): a fight has started.
export const ESCALATION_LABELS = Object.freeze({
  contact: "Engaged",
  skirmish: "Skirmish",
  battle: "Battle",
  major: "Major battle",
});

const collection = (features = []) => ({ type: "FeatureCollection", features });
const finite = (value) => Number.isFinite(Number(value));
const coordsOf = (place) => (place && finite(place.lng) && finite(place.lat)
  ? [Number(place.lng), Number(place.lat)]
  : null);
const measureOf = (world, measure) => (measure && typeof measure === "object" ? measure : worldMeasureOf(world));
const idOf = (record) => String(record?.id ?? "");
const ownerOf = (record) => String(record?.ownerCode ?? record?.owner ?? "");

// Whether a unit is a land manoeuvre formation: the four classes that hold a
// ground ZoC. Exported so the layers and tests ask the same question.
export const isLandManeuverUnit = (unit) => Boolean(unit)
  && LAND_MANEUVER_CLASSES.includes(maneuverClassOf(unit));

// A unit whose strength has gone is no longer on the map as a fighting
// formation, so it holds no ground. A "pending" deployment is still drawn: it
// is where the player put it. Every other status (idle, moving, engaged,
// withdrawing, routed) holds its ring.
const holdsGround = (unit) => isLandManeuverUnit(unit)
  && String(unit.status ?? "").trim().toLowerCase() !== "defeated"
  && zocRadiusKm(unit) > 0;

// One closed circle ring per land manoeuvre formation, in map coordinates.
//   world.units
//   options.measure   a measure from server/mapDistance.js; the world's own by default
//   options.points    ring resolution (tests may ask for fewer)
// Properties: { id, owner, ownerCode, name, status, committedTo, inContact,
//               maneuverClass, radiusKm }
export const zocFeatures = (world, { measure, points = ZOC_RING_POINTS } = {}) => {
  const units = Array.isArray(world?.units) ? world.units : [];
  const mapMeasure = measureOf(world, measure);
  const features = [];
  for (const unit of [...units].sort((a, b) => idOf(a).localeCompare(idOf(b)))) {
    if (!holdsGround(unit)) continue;
    const at = coordsOf(unit);
    if (!at) continue;
    const radiusKm = zocRadiusKm(unit);
    const status = String(unit.status ?? "");
    const committedTo = String(unit.committedTo ?? "");
    features.push({
      type: "Feature",
      id: idOf(unit),
      geometry: {
        type: "Polygon",
        coordinates: [mapRing(mapMeasure, at[0], at[1], radiusKm, points)],
      },
      properties: {
        id: idOf(unit),
        owner: ownerOf(unit),
        ownerCode: ownerOf(unit),
        name: String(unit.name ?? ""),
        status,
        committedTo,
        // In contact: an engagement is being fought or the formation is pulling
        // out of one. The layer paints these rings red rather than owner colour.
        inContact: status === "engaged" || status === "withdrawing" || status === "routed" || Boolean(committedTo),
        maneuverClass: maneuverClassOf(unit) ?? "",
        radiusKm,
      },
    });
  }
  return collection(features);
};

// The sides of an engagement as owner names: [[ownerA...], [ownerB...]]. The
// world's sides are objects ({ owners, contact, ... }); a hand-written fixture
// may use a plain string or already be an array. Anything unreadable is left
// out rather than guessed.
const sideOwnersOf = (side) => {
  if (typeof side === "string") return side.trim() ? [side.trim()] : [];
  if (Array.isArray(side)) return side.map((name) => String(name ?? "").trim()).filter(Boolean);
  if (side && typeof side === "object") {
    const list = Array.isArray(side.owners)
      ? side.owners
      : side.owners
        ? [side.owners]
        : side.owner
          ? [side.owner]
          : [];
    return list.map((name) => String(name ?? "").trim()).filter(Boolean);
  }
  return [];
};

// Member unit ids from an engagement's members list (records or raw ids).
const memberIdsOf = (members) => (Array.isArray(members) ? members : [])
  .map((member) => (typeof member === "string" ? member : String(member?.unitId ?? member?.id ?? "")))
  .filter(Boolean);

// Whether an engagement record is one to draw: active (or a fixture that
// doesn't say) and with a readable contact point.
const isActiveEngagement = (engagement) => Boolean(engagement)
  && typeof engagement === "object"
  && (!engagement.status || String(engagement.status).toLowerCase() === "active")
  && Boolean(coordsOf(engagement.contact));

// Active engagements as two kinds of feature in one collection:
//   kind "zone"     a Polygon ring zoneRadiusKm round the contact (when > 0)
//   kind "contact"  a Point at the contact, with the label to print
// Both carry { id, engagementId, warId, escalation, zoneRadiusKm, members,
// sides, owners, label }. The top-level feature id is suffixed ":zone" /
// ":contact" so the two never collide as MapLibre feature ids; the engagement's
// own id stays on `id` and `engagementId`.
//   world.engagements
//   options.measure   the world's own by default
//   options.points    ring resolution
export const engagementFeatures = (world, { measure, points = ENGAGEMENT_RING_POINTS } = {}) => {
  const engagements = Array.isArray(world?.engagements) ? world.engagements : [];
  const mapMeasure = measureOf(world, measure);
  const features = [];
  for (const engagement of [...engagements].sort((a, b) => idOf(a).localeCompare(idOf(b)))) {
    if (!isActiveEngagement(engagement)) continue;
    const [lng, lat] = coordsOf(engagement.contact);
    const id = idOf(engagement);
    const escalation = String(engagement.escalation ?? "contact").trim().toLowerCase() || "contact";
    const zoneRadiusKm = Math.max(0, Number(engagement.zoneRadiusKm) || 0);
    const members = memberIdsOf(engagement.members);
    const sides = (Array.isArray(engagement.sides) ? engagement.sides : []).map(sideOwnersOf);
    const owners = [...new Set(sides.flat())];
    const label = ESCALATION_LABELS[escalation] ?? "Engaged";
    const shared = {
      id,
      engagementId: id,
      warId: String(engagement.warId ?? ""),
      escalation,
      zoneRadiusKm,
      members,
      memberCount: members.length,
      sides,
      owners,
      label,
    };
    if (zoneRadiusKm > 0) {
      features.push({
        type: "Feature",
        id: `${id}:zone`,
        geometry: {
          type: "Polygon",
          coordinates: [mapRing(mapMeasure, lng, lat, zoneRadiusKm, points)],
        },
        properties: { kind: "zone", ...shared },
      });
    }
    features.push({
      type: "Feature",
      id: `${id}:contact`,
      geometry: { type: "Point", coordinates: [lng, lat] },
      properties: { kind: "contact", ...shared, contactLng: lng, contactLat: lat },
    });
  }
  return collection(features);
};

// Key settlements as Point features, controller resolved by the same helper
// the supply panel uses (entry.controller, then the region's ownership
// override, then the entry's ownerCode). `controller` is what the layer colours
// by; `ownerCode` stays on the feature for reference.
//   world.keySettlements  (object by region id, or array)
// Properties: { id, name, controller, regionId, population, administrative,
//               ownerCode, kind, city }
// A record whose coordinates the world never gave is not drawn: supply.js
// normalizes a missing longitude/latitude to 0, and a marker at (0, 0) in the
// Gulf of Guinea would be a lie on any real map. The raw registry is checked
// for that case alone (the resolved entry still comes from keySettlementList).
const rawSettlementEntries = (world) => {
  const raw = world?.keySettlements;
  const entries = [];
  if (Array.isArray(raw)) {
    for (const entry of raw) if (entry && typeof entry === "object") entries.push(entry);
  } else if (raw && typeof raw === "object") {
    for (const value of Object.values(raw)) {
      if (Array.isArray(value)) {
        for (const entry of value) if (entry && typeof entry === "object") entries.push(entry);
      } else if (value && typeof value === "object") {
        entries.push(value);
      }
    }
  }
  return entries;
};

// Does this raw record match the resolved entry, and did it give usable
// coordinates? null when the record is a different settlement.
const rawCoordinateVerdict = (raw, entry) => {
  const rawId = String(raw.id ?? "").trim();
  const rawName = String(raw.name ?? raw.city ?? "").trim().toLowerCase();
  const id = String(entry.id ?? "").trim();
  const name = String(entry.name ?? "").trim().toLowerCase();
  const same = (rawId && rawId === id) || (!rawId && rawName && rawName === name);
  if (!same) return null;
  const usable = (value) => value !== null && value !== undefined && value !== "" && finite(value);
  return usable(raw.lng) && usable(raw.lat);
};

export const keySettlementFeatures = (world) => {
  let entries = [];
  try {
    entries = keySettlementList(world) ?? [];
  } catch {
    entries = [];
  }
  const rawEntries = rawSettlementEntries(world);
  const features = [];
  for (const entry of [...entries].sort((a, b) => idOf(a).localeCompare(idOf(b)))) {
    if (rawEntries.length > 0) {
      let matched = false;
      let drawable = false;
      for (const raw of rawEntries) {
        const verdict = rawCoordinateVerdict(raw, entry);
        if (verdict === null) continue;
        matched = true;
        if (verdict) {
          drawable = true;
          break;
        }
      }
      if (matched && !drawable) continue;
    }
    const at = coordsOf(entry);
    if (!at) continue;
    const name = String(entry.name ?? entry.city ?? "").trim();
    features.push({
      type: "Feature",
      id: idOf(entry) || `key-${name}`,
      geometry: { type: "Point", coordinates: at },
      properties: {
        id: idOf(entry),
        name,
        controller: String(entry.controller ?? "").trim(),
        regionId: String(entry.regionId ?? "").trim(),
        population: Math.max(0, Number(entry.population) || 0),
        administrative: entry.administrative === true,
        ownerCode: String(entry.ownerCode ?? "").trim(),
        kind: String(entry.kind ?? "city").trim() || "city",
        city: String(entry.city ?? entry.name ?? "").trim(),
      },
    });
  }
  return collection(features);
};

// Everything the operational overlay draws, in one call.
//   options.measure          the world's own by default
//   options.showSettlements  false leaves the settlements collection empty
// Returns { zoc, engagements, settlements } — three FeatureCollections.
export const operationalOverlayFeatures = (world, { measure, showSettlements = true } = {}) => {
  const mapMeasure = measureOf(world, measure);
  return {
    zoc: zocFeatures(world, { measure: mapMeasure }),
    engagements: engagementFeatures(world, { measure: mapMeasure }),
    settlements: showSettlements ? keySettlementFeatures(world) : collection(),
  };
};
