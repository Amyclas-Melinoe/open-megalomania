/*! Open Megalomania — fork: operational map overlay features (ZoC, engagements, key settlements, capture targets) © 2026 Nicholas Krol, AGPL-3.0-or-later; see LICENSE. */
// The map's share of the operational layer (Stage 1 + 2 + 3): what a player
// needs to READ a fronts-off war at a glance, built as plain GeoJSON out of the
// world records so it can be tested in a bare checkout and drawn by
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
//   keySettlementFeatures  key settlements as points: controller colour, nominal
//                          sovereign, contested state and any capture job.
//   capturableSiteFeatures ordinary capturable sites (economy markers + ports)
//                          with controller/sovereign/capture/access data.
//   captureFeatures        one point per active capture job, with its progress
//                          (0..1 and hours) and paused reason for the map label.
//   alliedAccessFeatures   ports/airfields covered by an active logistics grant.
//
// PURE: no React, no game state, no drawing colours. Geometry in, records out;
// inputs are never mutated. The layers are OperationalLayers.jsx.

import { mapRing, worldMeasureOf } from "../../../server/mapDistance.js";
import { maneuverClassOf, zocRadiusKm } from "../../runtime/unitEchelons.js";
import { capturableSites, keySettlementList, regionControlMap } from "../../runtime/regionControl.js";
import { activeLogisticsGrants } from "../../runtime/logisticsAccess.js";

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

// ---- capture labels shared by the map and the unit card ---------------------
// Spec §10.2 / §5: a running job reads "Capturing — 1.5 / 3 days"; a paused job
// keeps its progress and reads "Captured — paused: enemy zone | garrison | battle".
export const CAPTURE_HOURS = Object.freeze({ normal: 72, undefended: 48, garrison: 72 });
export const CAPTURE_PAUSE_LABELS = Object.freeze({
  denial: "enemy zone",
  garrison: "garrison",
  battlefield: "battle",
});
export const CAPTURE_PAUSE_TEXT = Object.freeze({
  denial: "The site is in an enemy formation's zone of control.",
  garrison: "An enemy garrison holds the site.",
  battlefield: "An active battle covers the site.",
});

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const finite = (value) => value !== null && value !== undefined && value !== "" && typeof value !== "boolean" && Number.isFinite(Number(value));
const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const mapLookup = (object, key) => {
  if (!isPlainObject(object)) return undefined;
  const name = clean(key);
  if (!name) return undefined;
  if (Object.prototype.hasOwnProperty.call(object, name)) return object[name];
  const target = fold(name);
  for (const [entryKey, value] of Object.entries(object)) {
    if (fold(entryKey) === target) return value;
  }
  return undefined;
};

export const capturePauseLabel = (paused) => CAPTURE_PAUSE_LABELS[fold(paused)] || "";

// How many hours the running job needs in total. The persisted job carries
// `requiredHours` (48 undefended, 72 when paused or a garrison is present /
// assaulted), which always wins. A fixture without it falls back to the same
// rule: 72 h while paused or once progress has passed 48 h, else 48 h.
export const captureRequiredHours = (job) => {
  for (const key of ["requiredHours", "totalHours", "hoursRequired", "targetHours"]) {
    const value = Number(job?.[key]);
    if (Number.isFinite(value) && value > 0) return value;
  }
  const paused = fold(job?.paused);
  if (paused) return CAPTURE_HOURS.normal;
  if (job?.undefended === true || job?.defended === false) return CAPTURE_HOURS.undefended;
  if (job?.undefended === false || job?.defended === true || job?.garrison === true) return CAPTURE_HOURS.normal;
  if ((Number(job?.progressHours) || 0) > CAPTURE_HOURS.undefended + 1e-9) return CAPTURE_HOURS.normal;
  return CAPTURE_HOURS.undefended;
};

// Progress as a 0..1 fraction of the required hours (clamped, never negative).
export const captureProgressOf = (job) => {
  if (!job || typeof job !== "object") return 0;
  const required = captureRequiredHours(job);
  const hours = Math.max(0, Number(job.progressHours) || 0);
  if (!(required > 0)) return 0;
  return Math.max(0, Math.min(1, hours / required));
};

// "0", "0.5", "1", "1.5", "2", "3" — days with at most one decimal.
export const captureDaysText = (hours) => {
  const value = Math.max(0, Number(hours) || 0);
  const days = Math.round((value / 24) * 10) / 10;
  return Number.isInteger(days) ? String(days) : days.toFixed(1);
};

// The player-facing status line for a capture job.
export const captureStatusLabel = (job) => {
  if (!job || typeof job !== "object") return "";
  const paused = fold(job.paused);
  if (paused) return `Captured — paused: ${CAPTURE_PAUSE_LABELS[paused] || paused}`;
  const hours = Math.max(0, Number(job.progressHours) || 0);
  return `Capturing — ${captureDaysText(hours)} / ${captureDaysText(captureRequiredHours(job))} days`;
};

// The map label for a job: the site's name and its status.
export const captureMapLabel = (job, name = "") => {
  const status = captureStatusLabel(job);
  if (!status) return "";
  const site = clean(name) || clean(job?.siteName) || "the site";
  return `${site} — ${status}`;
};

export const captureJobHours = (job) => Math.max(0, Number(job?.progressHours) || 0);
const normalizedPaused = (job) => {
  const paused = fold(job?.paused);
  return paused && CAPTURE_PAUSE_LABELS[paused] ? paused : paused ? paused : "";
};

// ---- ZoC / engagements (Stage 1) -------------------------------------------

const collection = (features = []) => ({ type: "FeatureCollection", features });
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

// ---- Stage 3: control, capture jobs and allied access ----------------------

// regionControlMap derives fresh control from the key settlements and the
// ownership/sovereignty overrides (never a stale persisted map).
const controlOfWorld = (world) => {
  try {
    return regionControlMap(world) ?? {};
  } catch {
    return {};
  }
};

const controlFor = (control, regionId) => {
  const found = mapLookup(control, regionId);
  return isPlainObject(found) ? found : null;
};

// Every active capture job, indexed by the folded target id. A site can carry
// two jobs at once (an explicit one and a friendly automatic one); the map
// shows both in `captureFeatures` and the marker takes the more advanced one.
const jobsByTarget = (world) => {
  const map = new Map();
  for (const job of Array.isArray(world?.siteCaptures) ? world.siteCaptures : []) {
    if (!job || typeof job !== "object") continue;
    const targetId = fold(job.targetId);
    if (!targetId) continue;
    const prior = map.get(targetId);
    if (!prior) {
      map.set(targetId, job);
      continue;
    }
    const priorScore = (prior.explicit === true ? 1 : 0) * 1000 + (Number(prior.progressHours) || 0);
    const nextScore = (job.explicit === true ? 1 : 0) * 1000 + (Number(job.progressHours) || 0);
    if (nextScore > priorScore) map.set(targetId, job);
  }
  return map;
};

const captureProperties = (job) => {
  if (!job) {
    return {
      capturing: false,
      captor: "",
      captureProgress: 0,
      captureHours: 0,
      captureRequiredHours: CAPTURE_HOURS.normal,
      capturePaused: "",
      capturePausedLabel: "",
      captureLabel: "",
      captureJobId: "",
      captureByUnitId: "",
      captureExplicit: false,
      mapLabel: "",
    };
  }
  const paused = normalizedPaused(job);
  const label = captureStatusLabel(job);
  return {
    capturing: true,
    captor: clean(job.captor),
    captureProgress: Math.round(captureProgressOf(job) * 1000) / 1000,
    captureHours: Math.round(captureJobHours(job) * 100) / 100,
    captureRequiredHours: captureRequiredHours(job),
    capturePaused: paused,
    capturePausedLabel: paused ? (CAPTURE_PAUSE_LABELS[paused] || paused) : "",
    captureLabel: label,
    captureJobId: clean(job.id),
    captureByUnitId: clean(job.byUnitId),
    captureExplicit: job.explicit === true,
    mapLabel: captureMapLabel(job),
  };
};

// Sites (ports and airfields) that can carry an allied-access badge, with the
// active grants covering each. A grant covers a site when its scope matches the
// site's kind, the grantor is the site's current controller (or nominal owner),
// and its targets are "all" or name the site id, its token id or its region.
const accessSitesOfWorld = (world) => {
  const control = controlOfWorld(world);
  const markers = Array.isArray(world?.markers) ? world.markers : [];
  const sites = [];
  for (const marker of [...markers].sort((a, b) => clean(a?.id).localeCompare(clean(b?.id), "en"))) {
    if (!marker || typeof marker !== "object" || fold(marker.status) === "destroyed") continue;
    const kind = fold(marker.kind);
    if (kind !== "port" && kind !== "airfield") continue;
    const at = coordsOf(marker);
    if (!at) continue;
    const regionId = clean(marker.regionId);
    const region = controlFor(control, regionId);
    const controller = clean(marker.controller)
      || (!region?.contested ? clean(region?.controller) : "")
      || clean(marker.ownerCode)
      || "";
    sites.push({
      id: clean(marker.id),
      name: clean(marker.name) || clean(marker.id),
      kind,
      regionId,
      tokenId: clean(marker.economySite?.tokenId),
      ownerCode: clean(marker.ownerCode),
      controller,
      lng: at[0],
      lat: at[1],
    });
  }
  return sites;
};

const grantCoversSite = (grant, site) => {
  const targets = grant?.targets;
  if (targets === undefined || targets === null || targets === "all") return true;
  const list = Array.isArray(targets) ? targets : [targets];
  const wanted = [site.id, site.regionId, site.tokenId].filter(Boolean).map(fold);
  return list.some((target) => wanted.includes(fold(target)));
};

const accessBySite = (world, sites) => {
  let grants = [];
  try {
    grants = activeLogisticsGrants(world) ?? [];
  } catch {
    grants = [];
  }
  const map = new Map();
  for (const site of sites) {
    const host = clean(site.controller) || clean(site.ownerCode);
    if (!host) continue;
    const scope = site.kind === "airfield" ? "airfields" : "ports";
    const matching = grants.filter((grant) => (
      grant
      && Array.isArray(grant.scopes)
      && grant.scopes.includes(scope)
      && fold(grant.grantor) === fold(host)
      && clean(grant.grantee) !== ""
      && grantCoversSite(grant, site)
    ));
    if (!matching.length) continue;
    map.set(site.id, {
      grantors: [...new Set(matching.map((grant) => clean(grant.grantor)).filter(Boolean))],
      grantees: [...new Set(matching.map((grant) => clean(grant.grantee)).filter(Boolean))],
      scopes: [...new Set(matching.flatMap((grant) => (Array.isArray(grant.scopes) ? grant.scopes : [])))],
    });
  }
  return map;
};

const accessProperties = (access) => ({
  alliedAccess: Boolean(access),
  accessGrantors: access ? access.grantors : [],
  accessGrantees: access ? access.grantees : [],
  accessScopes: access ? access.scopes : [],
  accessLabel: access ? "Allied access" : "",
});

const accessForWorld = (world) => {
  const sites = accessSitesOfWorld(world);
  return { sites, byId: accessBySite(world, sites) };
};

// Key settlements as Point features: the marker is coloured by its current
// controller, carries the nominal sovereign and contested state, any capture
// job in progress and its region's control. `ownerCode` stays the nominal
// sovereign; `sovereign` mirrors it (with the sovereignty override applied).
//   world.keySettlements  (object by region id, or array)
//   world.siteCaptures    (active capture jobs, optional)
//   world.markers         (for allied access on... keys are never ports)
// Properties: { id, name, controller, regionId, population, administrative,
//               ownerCode, sovereign, kind, city, contested, regionController,
//               regionSovereignty, foreignControl, holders, capturing, captor,
//               captureProgress, captureHours, captureRequiredHours,
//               capturePaused, capturePausedLabel, captureLabel, mapLabel, ... }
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

const settlementControlInfo = (world, entry, control) => {
  const regionId = clean(entry.regionId);
  const region = controlFor(control, regionId);
  const controller = clean(entry.controller)
    || clean(region?.keyHolders?.[entry.id])
    || (!region?.contested ? clean(region?.controller) : "")
    || clean(entry.ownerCode)
    || "";
  const sovereignOverride = mapLookup(world?.regionSovereigntyOverrides, regionId);
  const sovereign = clean(sovereignOverride)
    || clean(entry.ownerCode)
    || clean(region?.sovereignty)
    || "";
  return {
    controller,
    sovereign,
    contested: Boolean(region?.contested),
    regionController: clean(region?.controller),
    regionSovereignty: clean(region?.sovereignty),
    holders: Array.isArray(region?.holders) ? region.holders.map(clean).filter(Boolean) : [],
    foreignControl: Boolean(controller && sovereign && fold(controller) !== fold(sovereign)),
  };
};

export const keySettlementFeatures = (world) => {
  let entries = [];
  try {
    entries = keySettlementList(world) ?? [];
  } catch {
    entries = [];
  }
  const rawEntries = rawSettlementEntries(world);
  const control = controlOfWorld(world);
  const jobs = jobsByTarget(world);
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
    const info = settlementControlInfo(world, entry, control);
    const job = jobs.get(fold(entry.id));
    features.push({
      type: "Feature",
      id: idOf(entry) || `key-${name}`,
      geometry: { type: "Point", coordinates: at },
      properties: {
        id: idOf(entry),
        name,
        controller: info.controller,
        regionId: String(entry.regionId ?? "").trim(),
        population: Math.max(0, Number(entry.population) || 0),
        administrative: entry.administrative === true,
        ownerCode: String(entry.ownerCode ?? "").trim(),
        sovereign: info.sovereign,
        kind: String(entry.kind ?? "city").trim() || "city",
        city: String(entry.city ?? entry.name ?? "").trim(),
        contested: info.contested,
        regionController: info.regionController,
        regionSovereignty: info.regionSovereignty,
        foreignControl: info.foreignControl,
        holders: info.holders,
        // Keys are never ports/airfields: an allied-access badge does not apply.
        ...accessProperties(null),
        ...captureProperties(job),
      },
    });
  }
  return collection(features);
};

// Ordinary capturable sites (economy markers bound to a token, and ports) as
// Point features, straight from the same `capturableSites(world)` list the
// capture order and the target click resolve. `rgb`/colours are added by the
// layer; `controller` is the effective controller, `sovereign` the nominal
// owner, `contested` the region's state, and the capture/access fields mirror
// the key settlement features.
export const capturableSiteFeatures = (world) => {
  let sites = [];
  try {
    sites = (capturableSites(world) ?? []).filter((site) => site && site.targetKind === "site");
  } catch {
    sites = [];
  }
  const control = controlOfWorld(world);
  const jobs = jobsByTarget(world);
  const { byId: accessById } = accessForWorld(world);
  const markers = Array.isArray(world?.markers) ? world.markers : [];
  const markerById = new Map();
  for (const marker of markers) {
    if (marker && typeof marker === "object" && clean(marker.id)) markerById.set(fold(marker.id), marker);
  }
  const features = [];
  for (const site of [...sites].sort((a, b) => idOf(a).localeCompare(idOf(b)))) {
    const at = coordsOf(site);
    if (!at) continue;
    const id = clean(site.targetId) || clean(site.markerId);
    const marker = markerById.get(fold(site.markerId || id));
    const region = controlFor(control, site.regionId);
    const controller = clean(site.controller) || clean(site.ownerCode) || "";
    const sovereign = clean(site.ownerCode) || clean(region?.sovereignty) || controller;
    const job = jobs.get(fold(id));
    features.push({
      type: "Feature",
      id,
      geometry: { type: "Point", coordinates: at },
      properties: {
        id,
        targetId: id,
        targetKind: "site",
        siteKind: clean(site.siteKind) || "economy",
        name: clean(site.name) || id,
        kind: clean(marker?.kind) || (site.siteKind === "port" ? "port" : "economy"),
        controller,
        ownerCode: clean(site.ownerCode) || sovereign,
        sovereign,
        regionId: clean(site.regionId),
        tokenId: clean(site.tokenId),
        markerId: clean(site.markerId) || id,
        population: 0,
        administrative: false,
        kindLabel: clean(marker?.kind),
        contested: Boolean(region?.contested),
        regionController: clean(region?.controller),
        foreignControl: Boolean(controller && sovereign && fold(controller) !== fold(sovereign)),
        ...accessProperties(accessById.get(id) || null),
        ...captureProperties(job),
      },
    });
  }
  return collection(features);
};

// One Point feature per active capture job (world.siteCaptures), carrying its
// progress and paused state for the map's progress ring and label. A target
// with two jobs (an explicit one and a friendly automatic one) yields two
// features with distinct ids; both finish the same site, so overlapping rings
// are harmless.
// Properties: { id, targetId, jobId, siteKind, regionId, captor, byUnitId,
//               explicit, progressHours, requiredHours, captureProgress,
//               capturePaused, captureLabel, pausedLabel, mapLabel }
export const captureFeatures = (world) => {
  const jobs = Array.isArray(world?.siteCaptures) ? world.siteCaptures : [];
  let sitesById = new Map();
  try {
    for (const site of capturableSites(world) ?? []) {
      if (site && clean(site.targetId)) sitesById.set(fold(site.targetId), site);
    }
  } catch {
    sitesById = new Map();
  }
  const features = [];
  const sorted = [...jobs]
    .filter((job) => job && typeof job === "object" && clean(job.targetId))
    .sort((a, b) => (clean(a.id) || clean(a.targetId)).localeCompare(clean(b.id) || clean(b.targetId)));
  for (const job of sorted) {
    const targetId = clean(job.targetId);
    const site = sitesById.get(fold(targetId));
    // The persisted job's lng/lat are the formation's position when the job
    // started (siteCapture.js), not the site's; the progress ring and label
    // belong at the site, so resolve the target first and use the job's
    // coordinates only as a fallback when the target is gone.
    const at = coordsOf(site) || coordsOf(job);
    if (!at) continue;
    const name = clean(job.siteName) || clean(site?.name) || targetId;
    const paused = normalizedPaused(job);
    const status = captureStatusLabel(job);
    const id = clean(job.id) || `capture-${targetId}`;
    features.push({
      type: "Feature",
      id,
      geometry: { type: "Point", coordinates: at },
      properties: {
        id,
        targetId,
        jobId: clean(job.id),
        targetKind: clean(job.targetKind) || (site?.targetKind ?? ""),
        siteKind: clean(job.siteKind) || clean(site?.siteKind) || "",
        name,
        regionId: clean(job.regionId) || clean(site?.regionId) || "",
        captor: clean(job.captor),
        byUnitId: clean(job.byUnitId),
        explicit: job.explicit === true,
        progressHours: Math.round(captureJobHours(job) * 100) / 100,
        requiredHours: captureRequiredHours(job),
        captureProgress: Math.round(captureProgressOf(job) * 1000) / 1000,
        capturePaused: paused,
        pausedLabel: paused ? (CAPTURE_PAUSE_LABELS[paused] || paused) : "",
        captureLabel: status,
        mapLabel: captureMapLabel(job, name),
        startedAt: clean(job.startedAt),
        startedRound: Math.max(0, Math.trunc(Number(job.startedRound) || 0)),
      },
    });
  }
  return collection(features);
};

// Ports and airfields covered by an active allied logistics grant: the layer
// draws a ring and an "Allied access" label on each. `alliedAccess` is always
// true here; the full per-site flag lives on the settlement/site features too.
export const alliedAccessFeatures = (world) => {
  const { sites, byId } = accessForWorld(world);
  const features = [];
  for (const site of [...sites].sort((a, b) => idOf(a).localeCompare(idOf(b)))) {
    const access = byId.get(site.id);
    if (!access) continue;
    features.push({
      type: "Feature",
      id: site.id,
      geometry: { type: "Point", coordinates: [site.lng, site.lat] },
      properties: {
        id: site.id,
        name: site.name,
        kind: site.kind,
        regionId: site.regionId,
        controller: site.controller,
        ownerCode: site.ownerCode,
        ...accessProperties(access),
      },
    });
  }
  return collection(features);
};

// Everything the operational overlay draws, in one call.
//   options.measure          the world's own by default
//   options.showSettlements  false leaves the settlements collection empty
//   options.showSites        false leaves the capturable-sites collection empty
// Returns { zoc, engagements, settlements, sites, captures, access } — six
// FeatureCollections.
export const operationalOverlayFeatures = (world, { measure, showSettlements = true, showSites = true } = {}) => {
  const mapMeasure = measureOf(world, measure);
  return {
    zoc: zocFeatures(world, { measure: mapMeasure }),
    engagements: engagementFeatures(world, { measure: mapMeasure }),
    settlements: showSettlements ? keySettlementFeatures(world) : collection(),
    sites: showSites ? capturableSiteFeatures(world) : collection(),
    captures: captureFeatures(world),
    access: alliedAccessFeatures(world),
  };
};
