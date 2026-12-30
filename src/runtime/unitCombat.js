/*! Open Megalomania — fork: operational land combat rules (Stage 1), 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// The deterministic, continuous-time land resolver for fronts-off games: ZoC
// contact on the map, micro-step movement that cannot tunnel through a zone,
// engagement clusters, frontage and reserves, automatic support, readiness
// power, attrition, momentum/push-back/rout, and Withdraw with a cooldown.
//
// Pure: no React, no I/O, no clock, no randomness. Everything is derived from
// the world, the standing orders and elapsed days, so the same input always
// produces byte-identical output. Supply/readiness are consumed here, never
// changed here: runtime/supply.js ticks after this resolver in
// runtime/operationalTurn.js.

import { echelonWeight, maneuverClassOf, zocRadiusKm } from "./unitEchelons.js";
import { kmPerDay, stepToward, wrapLng, hashSeed } from "./unitMotion.js";
import { worldMeasureOf, mapKm, mapOffset, kmPerDegreeAt } from "../../server/mapDistance.js";
import { normalizeEngagements, unitEngagementId } from "./unitEngagements.js";
import { areFriendly, warBetween } from "./unitMapOrders.js";
import { capturableSites, findCapturableSite } from "./regionControl.js";
import {
  CAPTURE_CONSTANTS,
  CAPTURE_EVENT_CODES,
  garrisonAtSite,
  normalizeSiteCaptures,
  siteHostileTo,
  stepSiteCaptures,
} from "./siteCapture.js";

// Fast path for the hot loops: most values are already a plain token (an id, a
// polity name, a status) with no whitespace at all. Only when a control or
// whitespace character is present does the full collapse-and-trim run.
const clean = (value) => {
  if (value === null || value === undefined) return "";
  const text = typeof value === "string" ? value : String(value);
  if (!text) return "";
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code <= 32 || code === 160 || (code >= 0x2000 && /\s/.test(text[index]))) {
      return text.replace(/\s+/g, " ").trim();
    }
  }
  return text;
};
const fold = (value) => clean(value).toLowerCase();
const finite = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
const round2 = (value) => Math.round(Number(value) * 100) / 100;
const round4 = (value) => Math.round(Number(value) * 10000) / 10000;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const clampLat = (lat) => clamp(lat, -85, 85);
const slug = (value, most = 48) => fold(value).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, most) || "x";
const RAD = Math.PI / 180;

export const COMBAT_CONSTANTS = Object.freeze({
  FRONTAGE: 9,
  RESERVE_SHARE: 0.25,
  RESERVE_LOSS_SHARE: 0.25,
  SUPPORT_SHARE: 0.25,
  SUPPORT_CAP: 0.5,
  SUPPORT_RADIUS_KM: 60,
  ATTRITION_K: 10,
  ATTRITION_MAX_PER_DAY: 35,
  PUSHBACK_KM: 20,
  ADVANCE_KM: 5,
  PUSHBACK_THRESHOLD: 1.5,
  PUSHBACK_BREAK_STRENGTH: 0.35,
  PUSHBACK_MIN_INTERVAL_HOURS: 6,
  PUSHBACK_EXTRA_LOSS: 3,
  DISENGAGE_LOSS_MULT: 1.5,
  WITHDRAW_SAFE_KM: 15,
  WITHDRAW_COOLDOWN_HOURS: 12,
  MICROSTEP_MAX_KM: 10,
  MICROSTEP_MAX_DAYS: 0.05,
  MAX_MICROSTEPS: 2000,
  ENGAGEMENT_END_HISTORY: 20,
});

// Class combat weight: irregulars are lighter infantry, armour/mechanized the
// striking arm, artillery a little above infantry when it has to defend.
export const CLASS_POWER = Object.freeze({
  infantry: 1.0,
  irregular: 0.65,
  armour: 1.6,
  mechanized: 1.6,
  artillery: 1.2,
  garrison: 0.5,
});

export const isLandUnit = (unit) => Boolean(unit) && !["naval", "air"].includes(fold(unit.type));
export const isGarrisonUnit = (unit) => Boolean(unit) && (fold(unit.type) === "garrison" || maneuverClassOf(unit) === "garrison");
export const isOperationalLandUnit = (unit) => isLandUnit(unit) && !isGarrisonUnit(unit);
export const isLandManeuverUnit = (unit) => {
  if (!isOperationalLandUnit(unit)) return false;
  return ["infantry", "irregular", "armour", "mechanized"].includes(maneuverClassOf(unit));
};
const isLive = (unit) => Boolean(unit) && !["defeated", "pending"].includes(fold(unit.status)) && Number(unit.strength ?? 100) > 0;
const readinessOf = (unit) => {
  const value = Number(unit?.readiness);
  return Number.isFinite(value) ? clamp(value, 0, 100) : 100;
};
const isIneffective = (unit) => readinessOf(unit) <= 60;

export const basePower = (unit) => {
  if (!unit) return 0;
  const cls = maneuverClassOf(unit);
  const factor = CLASS_POWER[cls] ?? 1;
  const strength = finite(unit.strength) ? clamp(Number(unit.strength), 0, 100) : 100;
  return echelonWeight(unit) * factor * (strength / 100);
};

export const readinessFactorOf = (units) => {
  const rows = Array.isArray(units) ? units.filter(Boolean) : [];
  if (rows.length === 0) return 1;
  const average = rows.reduce((sum, unit) => sum + readinessOf(unit), 0) / rows.length;
  return 0.5 + 0.5 * (average / 100);
};

export { areFriendly, warBetween };
export const areHostile = (world, ownerA, ownerB) => Boolean(warBetween(world, ownerA, ownerB)) && !areFriendly(world, ownerA, ownerB);

const sideHasOwner = (side, owner) => Array.isArray(side) && side.some((name) => fold(name) === fold(owner));

// The active war and the side index of each owner for one engagement cluster.
const warForCluster = (world, units) => {
  let fallback = null;
  for (const unit of units) {
    for (const other of units) {
      if (unit === other) continue;
      const war = warBetween(world, unit.ownerCode, other.ownerCode);
      if (war && !areFriendly(world, unit.ownerCode, other.ownerCode)) {
        fallback = war;
        break;
      }
    }
    if (fallback) break;
  }
  return fallback;
};

const sideOfOwner = (war, owner) => {
  if (!war) return -1;
  if (sideHasOwner(war.sideA, owner)) return 0;
  if (sideHasOwner(war.sideB, owner)) return 1;
  return -1;
};

const bearingBetween = (from, to) => {
  if (!from || !to) return 0;
  const lat1 = from.lat * RAD;
  const lat2 = to.lat * RAD;
  const dLng = (to.lng - from.lng) * RAD;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (Math.atan2(y, x) / RAD + 360) % 360;
};
const seededBearing = (seed) => (hashSeed(seed) % 3600) / 10;
const avgPosition = (units) => {
  const rows = (units || []).filter((unit) => unit && finite(unit.lng) && finite(unit.lat));
  if (rows.length === 0) return null;
  return {
    lng: round4(rows.reduce((sum, unit) => sum + Number(unit.lng), 0) / rows.length),
    lat: round4(rows.reduce((sum, unit) => sum + Number(unit.lat), 0) / rows.length),
  };
};
const weightedCentroid = (units) => {
  let total = 0;
  let lng = 0;
  let lat = 0;
  for (const unit of units) {
    const weight = Math.max(0.01, basePower(unit));
    total += weight;
    lng += Number(unit.lng) * weight;
    lat += Number(unit.lat) * weight;
  }
  if (total <= 0) return null;
  return { lng: round4(lng / total), lat: round4(lat / total) };
};

// ---- spatial grid ----------------------------------------------------------
// Cells are at least one full micro-step plus a ZoC wide, so a mover and every
// enemy it could touch this step are always in the mover's own or neighbouring
// cells. Rebuilt cheaply each micro-step; updated as units move.
const buildGrid = (units, measure, cellKm) => {
  let kx = 111.32;
  let ky = 111.32;
  try {
    // Kilometres to one stored degree at the equator/centre of the map.
    const perDegree = kmPerDegreeAt(measure, 0, 0);
    kx = Math.max(1e-6, Number(perDegree.x) || kx);
    ky = Math.max(1e-6, Number(perDegree.y) || ky);
  } catch {
    /* plain defaults */
  }
  const cellLng = cellKm / kx;
  const cellLat = cellKm / ky;
  const cells = new Map();
  const cellOf = (unit) => `${Math.floor(Number(unit.lng) / cellLng)}|${Math.floor(Number(unit.lat) / cellLat)}`;
  const add = (unit) => {
    const key = cellOf(unit);
    let bucket = cells.get(key);
    if (!bucket) { bucket = new Set(); cells.set(key, bucket); }
    bucket.add(unit.id);
  };
  const remove = (unit, oldKey) => {
    const bucket = cells.get(oldKey);
    if (bucket) { bucket.delete(unit.id); if (bucket.size === 0) cells.delete(oldKey); }
  };
  for (const unit of units) if (finite(unit.lng) && finite(unit.lat)) add(unit);
  return {
    cellOf,
    neighbors(unit, radius = 1) {
      const cx = Math.floor(Number(unit.lng) / cellLng);
      const cy = Math.floor(Number(unit.lat) / cellLat);
      const out = [];
      for (let dx = -radius; dx <= radius; dx += 1) {
        for (let dy = -radius; dy <= radius; dy += 1) {
          const bucket = cells.get(`${cx + dx}|${cy + dy}`);
          if (bucket) for (const id of bucket) out.push(id);
        }
      }
      return out;
    },
    move(unit, previousKey) {
      if (previousKey) remove(unit, previousKey);
      add(unit);
    },
    keyOf: cellOf,
  };
};

// Distance in km from a point to a unit's position.
const km = (measure, a, b) => mapKm(measure, Number(a.lng), Number(a.lat), Number(b.lng), Number(b.lat));
const zocOf = (unit) => zocRadiusKm(unit);
// Hostility depends only on the two owner names and the skip's wars/alliances
// (none of which change inside a resolver run), so it is cached per owner pair
// for the world being resolved. The WeakMap entry lives as long as the input
// world object; a fresh call replaces it, and a nested call on another world
// simply computes directly.
const hostilityCaches = new WeakMap();
const isHostilePair = (world, a, b) => {
  const ownerA = a.ownerCode;
  const ownerB = b.ownerCode;
  const left = fold(ownerA);
  const right = fold(ownerB);
  if (!left || !right || left === right) return false;
  const cache = world && typeof world === "object" ? hostilityCaches.get(world) : null;
  if (!cache) return !areFriendly(world, ownerA, ownerB) && Boolean(warBetween(world, ownerA, ownerB));
  const key = left < right ? `${left}|${right}` : `${right}|${left}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const value = !areFriendly(world, ownerA, ownerB) && Boolean(warBetween(world, ownerA, ownerB));
  cache.set(key, value);
  return value;
};

// Earliest point on the segment from -> proposed at which the mover touches
// `enemy`'s combined zone. Returns null when it never does.
const firstContactOnSegment = (measure, from, proposed, enemy, threshold) => {
  if (km(measure, from, enemy) <= threshold + 1e-6) return { lng: Number(from.lng), lat: Number(from.lat) };
  if (km(measure, proposed, enemy) > threshold) return null;
  const total = km(measure, from, proposed);
  if (!(total > 0)) return null;
  let lo = 0;
  let hi = total;
  for (let i = 0; i < 28; i += 1) {
    const mid = (lo + hi) / 2;
    const point = stepToward(from, proposed, mid, measure);
    if (km(measure, point, enemy) <= threshold) hi = mid; else lo = mid;
  }
  const point = stepToward(from, proposed, hi, measure);
  return { lng: Number(point.lng), lat: Number(point.lat) };
};

const liveOperationalUnits = (units) => units.filter((unit) => isOperationalLandUnit(unit) && isLive(unit) && fold(unit.status) !== "routed");

// ---- public resolver -------------------------------------------------------

export const resolveOperationalLand = (world, {
  elapsedDays = 0,
  fromDate = "",
  toDate = "",
  date = "",
  round = 0,
  seed = "",
} = {}) => {
  const base = world && typeof world === "object" ? world : {};
  const elapsed = Math.max(0, Number(elapsedDays) || 0);
  const stampDate = clean(date || toDate || fromDate);
  hostilityCaches.set(base, new Map());
  // A formation's daily pace depends on its type and the game date only, so it
  // is worked out once per type for this skip instead of on every micro-step.
  const paceCache = new Map();
  const paceOf = (unit) => {
    const key = fold(unit.type);
    let value = paceCache.get(key);
    if (value === undefined) {
      value = kmPerDay(unit.type, stampDate || fromDate, { posture: "" });
      paceCache.set(key, value);
    }
    return value;
  };
  const dateCompact = stampDate.replace(/[^0-9]/g, "") || "00000000";
  const measure = worldMeasureOf(base);
  const originalOrders = Array.isArray(base.pendingUnitOrders) ? base.pendingUnitOrders.filter((order) => order && typeof order === "object") : [];
  const originalEngagements = normalizeEngagements(base.engagements);
  const worldSeed = clean(seed) || `${clean(fromDate)}|${clean(toDate)}|${round}`;

  // Stage 3: capture control changes (key controllers, markers, region control
  // and overrides) live in `controlWorld`; units, orders and engagements stay
  // the combat working set below. Economy token/population transfers follow
  // after the ledger commit (economy/controlRights.js).
  let controlWorld = base;
  let captureJobs = normalizeSiteCaptures(base.siteCaptures);
  const controlChanges = [];
  const regionChanges = [];

  // Clone the units once; nothing below mutates the input world.
  const units = (Array.isArray(base.units) ? base.units : []).filter((unit) => unit && typeof unit === "object").map((unit) => ({
    ...unit,
    lng: Number(unit.lng),
    lat: Number(unit.lat),
  }));
  const unitById = new Map(units.map((unit) => [clean(unit.id), unit]));

  // Events are coalesced by a stable key: one per state change, not per step.
  const eventMap = new Map();
  const usedEventIds = new Set();
  const addEvent = (key, fields = {}) => {
    if (!key || eventMap.has(key)) return;
    let id = `engine-op-${dateCompact}-${slug(key, 60)}`;
    if (usedEventIds.has(id)) id = `${id}-${hashSeed(key).toString(36).slice(0, 5)}`;
    usedEventIds.add(id);
    eventMap.set(key, {
      id,
      date: stampDate,
      title: clean(fields.title),
      description: clean(fields.description) || clean(fields.title),
      source: "engine",
      kind: "engine",
      tags: ["Military"],
      importance: fields.importance === "major" ? "major" : "minor",
      notable: false,
      playerRelated: false,
      code: clean(fields.code) || "OP_EVENT",
      ...(fields.warId ? { warId: clean(fields.warId) } : {}),
      ...(Array.isArray(fields.combatants) ? { combatants: [...new Set(fields.combatants.map(clean).filter(Boolean))].slice(0, 8) } : {}),
      ...(fields.engagementId ? { engagementId: clean(fields.engagementId) } : {}),
      ...(Array.isArray(fields.unitIds) ? { unitIds: [...new Set(fields.unitIds.map(clean).filter(Boolean))].slice(0, 24) } : {}),
      ...(fields.siteId ? { siteId: clean(fields.siteId) } : {}),
      ...(fields.regionId ? { regionId: clean(fields.regionId) } : {}),
      ...(fields.captor ? { captor: clean(fields.captor) } : {}),
      ...(fields.code ? {} : {}),
      round: Math.max(0, Math.trunc(Number(round) || 0)),
    });
    // The clean `code` set above is authoritative.
    eventMap.get(key).code = clean(fields.code) || "OP_EVENT";
  };

  // 1. War openings queued at order issue become timeline events and leave the
  // queue. No war is created here; unitMapOrders.openWarAtOrderIssue does that.
  const openings = Array.isArray(base.warOpenings) ? base.warOpenings : [];
  for (const opening of openings) {
    const war = opening && typeof opening === "object" ? opening : null;
    if (!war || !clean(war.warId)) continue;
    addEvent(`war-open-${clean(war.warId)}`, {
      code: "OP_WAR_OPEN",
      title: `War begins: ${clean(war.aggressor)} attacks ${clean(war.target)}`,
      description: `${clean(war.aggressor)} opens hostilities against ${clean(war.target)}. ${
        clean(war.cause) === "capture"
          ? "The capture order is issued"
          : ["declare", "declaration", "diplomacy"].includes(clean(war.cause))
            ? "War is declared"
            : "The attack order is issued"
      } and war is now in force.`,
      importance: "major",
      warId: clean(war.warId),
      combatants: [clean(war.aggressor), clean(war.target)],
    });
  }

  // 2. Standing land orders. Patrol orders and all non-land orders are left for
  // advanceStandingOrders; land Move/Attack/Withdraw belong to this resolver.
  const landOrders = new Map();
  for (const order of originalOrders) {
    const unit = unitById.get(clean(order.unitId));
    if (!unit || !isOperationalLandUnit(unit)) continue;
    if (["move", "attack", "withdraw", "patrol", "capture"].includes(fold(order.kind))) landOrders.set(clean(unit.id), order);
  }
  const clearOrder = (unit) => {
    const id = clean(unit?.id);
    if (id) landOrders.delete(id);
  };
  const orderOf = (unit) => landOrders.get(clean(unit?.id)) ?? null;

  // Stale/illegal orders are cleared before anything moves: a dead target, a
  // formation at peace with the target, non-manoeuvre attackers, combat
  // ineffective attackers, stale Withdraws and non-manoeuvre Move orders.
  for (const unit of units) {
    if (!isOperationalLandUnit(unit)) continue;
    const order = orderOf(unit);
    if (!order) continue;
    const kind = fold(order.kind);
    if (kind === "patrol") continue;
    if (fold(unit.status) === "pending" || fold(unit.status) === "defeated") { clearOrder(unit); continue; }
    if (kind === "move" && !isLandManeuverUnit(unit)) { clearOrder(unit); continue; }
    if (kind === "attack") {
      const target = unitById.get(clean(order.targetUnitId || order.targetId));
      const badTarget = !target || !isLive(target) || !isOperationalLandUnit(target)
        || fold(target.type) === "garrison"
        || !isLandManeuverUnit(unit)
        || isIneffective(unit)
        || fold(unit.status) === "withdrawing" || fold(unit.posture) === "withdrawing"
        || !isHostilePair(base, unit, target);
      if (badTarget) {
        clearOrder(unit);
        if (fold(unit.status) === "moving") unit.status = "idle";
        if (fold(unit.status) === "idle") unit.posture = "holding";
        continue;
      }
    }
    if (kind === "withdraw") {
      if (!isLandManeuverUnit(unit)) { clearOrder(unit); continue; }
    }
    if (kind === "capture") {
      // A capture order is valid only for a land manoeuvre formation, not
      // combat ineffective or cooling down, and only while its site is a real
      // hostile capturable site.
      const site = findCapturableSite(controlWorld, order.targetId);
      const badCapture = !site || !isLandManeuverUnit(unit) || isIneffective(unit)
        || fold(unit.status) === "withdrawing" || fold(unit.posture) === "withdrawing"
        || Number(unit.withdrawCooldownHours) > 0
        || !siteHostileTo(controlWorld, unit.ownerCode, site);
      if (badCapture) {
        clearOrder(unit);
        if (fold(unit.status) === "moving" || fold(unit.status) === "capturing") {
          unit.status = "idle";
          unit.posture = "holding";
        }
        const why = !site
          ? "the place is no longer a capturable site"
          : isIneffective(unit)
            ? "the formation is combat ineffective"
            : !siteHostileTo(controlWorld, unit.ownerCode, site)
              ? "the place is no longer hostile"
              : "the formation cannot take a capture order";
        addEvent(`capture-order-cancel-${clean(unit.id)}`, {
          code: CAPTURE_EVENT_CODES.CANCELLED,
          title: `Capture order called off — ${clean(unit.name) || clean(unit.id)}`,
          description: `${clean(unit.name) || "The formation"}'s capture order${site ? ` for ${site.name}` : ""} was cleared: ${why}.`,
          siteId: clean(order.targetId),
          captor: clean(unit.ownerCode),
          unitIds: [clean(unit.id)],
        });
        continue;
      }
    }
  }

  // 3. Active engagements carried in from the previous skip. `advanceKm` resets
  // each skip; momentum and the push-back interval persist.
  const activeEngagements = new Map();
  for (const record of originalEngagements) {
    if (record.status !== "active") continue;
    activeEngagements.set(record.id, { ...record, advanceKm: COMBAT_CONSTANTS.ADVANCE_KM });
  }
  const engagementHistory = Array.isArray(base.engagementHistory) ? base.engagementHistory.slice(-COMBAT_CONSTANTS.ENGAGEMENT_END_HISTORY) : [];
  // Existing engagements already announced their contact in an earlier skip;
  // only a newly formed/merged id emits a contact event this skip.
  const createdThisSkip = new Set(activeEngagements.keys());
  const supportSeen = new Map();
  for (const record of activeEngagements.values()) {
    supportSeen.set(record.id, new Set(record.members.filter((member) => member.role === "support").map((member) => member.unitId)));
  }
  const newlyWithdrawn = new Set();
  const withdrawEventOwners = new Set();
  const routed = new Set();
  // A withdrawal stopped at a third hostile's zone boundary stays put for the
  // rest of this skip (it is in contact there); it can try again next skip.
  const blockedWithdrawers = new Set();
  const withdrawBearings = new Map();
  const activeRoute = () => new Set();

  // Existing routed flags from a previous skip are transient; start them idle.
  for (const unit of units) {
    if (fold(unit.status) === "routed") { unit.status = "idle"; unit.posture = ""; delete unit.committedTo; }
  }

  const addWarOpeningsToWorld = () => { /* no-op placeholder for readability */ };

  // Helpers that read from the mutable working set.
  const activeUnits = () => liveOperationalUnits(units);
  const isWithdrawingNow = (unit) => fold(unit.status) === "withdrawing" || fold(unit.posture) === "withdrawing" || fold(orderOf(unit)?.kind) === "withdraw";
  const isRoutedNow = (unit) => routed.has(clean(unit.id)) || fold(unit.status) === "routed";
  // A withdrawing formation is leaving the line and projects no zone of control
  // of its own while it goes; the opposing formation's zone can still pin it.
  const combatZoc = (unit) => (isWithdrawingNow(unit) || Number(unit.withdrawCooldownHours) > 0 ? 0 : zocOf(unit));

  // Units of the enemy side that are still fighting this skip (routed units
  // have left the line and cannot pin anyone).
  const hostileFighters = (unit, pool) => pool.filter((other) => other.id !== unit.id && isHostilePair(base, unit, other) && !isRoutedNow(other) && isOperationalLandUnit(other) && isLive(other));

  // ---- contact graph -------------------------------------------------------
  const contactPairs = (pool, grid) => {
    const pairs = [];
    const seen = new Set();
    for (const unit of pool) {
      const zocU = combatZoc(unit);
      for (const id of grid.neighbors(unit, 1)) {
        if (id === unit.id) continue;
        if (id < unit.id) continue; // each pair once, from the lexicographically smaller id
        const other = unitById.get(id);
        if (!other || !isOperationalLandUnit(other) || !isLive(other) || isRoutedNow(other)) continue;
        const zocO = combatZoc(other);
        const threshold = Math.max(zocU, zocO);
        if (threshold <= 0) continue;
        if (!isHostilePair(base, unit, other)) continue;
        const key = unit.id < other.id ? `${unit.id}|${other.id}` : `${other.id}|${unit.id}`;
        if (seen.has(key)) continue;
        if (km(measure, unit, other) <= threshold + 1e-6) {
          seen.add(key);
          pairs.push({ a: unit, b: other, war: warBetween(base, unit.ownerCode, other.ownerCode) });
        }
      }
    }
    return pairs;
  };

  const componentsFromPairs = (pairs) => {
    const parent = new Map();
    const find = (id) => {
      let root = id;
      while (parent.has(root) && parent.get(root) !== root) root = parent.get(root);
      while (parent.has(id) && parent.get(id) !== id) { const next = parent.get(id); parent.set(id, root); id = next; }
      return root;
    };
    const union = (a, b) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) { if (ra < rb) parent.set(rb, ra); else parent.set(ra, rb); }
    };
    for (const pair of pairs) {
      if (!parent.has(pair.a.id)) parent.set(pair.a.id, pair.a.id);
      if (!parent.has(pair.b.id)) parent.set(pair.b.id, pair.b.id);
      union(pair.a.id, pair.b.id);
    }
    const groups = new Map();
    for (const pair of pairs) {
      const root = find(pair.a.id);
      if (!groups.has(root)) groups.set(root, { ids: new Set(), pairs: [] });
      groups.get(root).ids.add(pair.a.id);
      groups.get(root).ids.add(pair.b.id);
      groups.get(root).pairs.push(pair);
    }
    return [...groups.values()];
  };

  // ---- engagement record construction -------------------------------------
  const endRecord = (record, reason = "contact broken") => {
    if (!record || record.status !== "active") return;
    record.status = "ended";
    record.endedAt = stampDate;
    record.lastEventDate = stampDate;
    record.lastEvent = reason;
    record.log = [...record.log, { at: stampDate, text: `Engagement ends: ${reason}.` }].slice(-40);
    const owners = [...new Set([...(record.sides?.[0]?.owners || []), ...(record.sides?.[1]?.owners || [])])];
    for (const member of record.members || []) {
      if (member.role === "support") continue;
      const unit = unitById.get(member.unitId);
      if (!unit || clean(unit.committedTo) !== record.id) continue;
      delete unit.committedTo;
      if (fold(unit.status) === "engaged") { unit.status = "idle"; unit.posture = ""; }
      // A withdrawing formation keeps its order and status until it is clear
      // of every opposing zone by the safe margin; the resolver's finalisation
      // completes it then (or it carries on next skip if still too close).
      unit.orderId = "";
    }
    addEvent(`end-${record.id}`, {
      code: "OP_ENGAGEMENT_END",
      title: `Engagement ends — ${owners.join(" and ")}`,
      description: `The engagement at ${record.contact ? `${record.contact.lat.toFixed(2)}, ${record.contact.lng.toFixed(2)}` : "the contact point"} ends: ${reason}. Survivors hold their ground.`,
      importance: "minor",
      warId: record.warId,
      combatants: owners,
      engagementId: record.id,
      unitIds: (record.members || []).map((member) => member.unitId),
    });
    engagementHistory.push({ ...record });
    if (engagementHistory.length > COMBAT_CONSTANTS.ENGAGEMENT_END_HISTORY) engagementHistory.splice(0, engagementHistory.length - COMBAT_CONSTANTS.ENGAGEMENT_END_HISTORY);
    activeEngagements.delete(record.id);
  };

  const completeWithdrawal = (unit, engagementId = "") => {
    const id = clean(unit.id);
    clearOrder(unit);
    delete unit.committedTo;
    unit.status = "idle";
    unit.posture = "";
    unit.orderId = "";
    unit.withdrawCooldownHours = COMBAT_CONSTANTS.WITHDRAW_COOLDOWN_HOURS;
    newlyWithdrawn.add(id);
    const owner = clean(unit.ownerCode);
    const key = `withdraw-${engagementId || "contact"}-${owner}`;
    if (!withdrawEventOwners.has(key)) {
      withdrawEventOwners.add(key);
      addEvent(key, {
        code: "OP_WITHDRAW",
        title: `Withdrawal — ${owner} breaks contact`,
        description: `${clean(unit.name)} breaks contact and reaches safety. It is out of the line and cooling down for ${COMBAT_CONSTANTS.WITHDRAW_COOLDOWN_HOURS} hours.`,
        importance: "minor",
        warId: engagementId ? activeEngagements.get(engagementId)?.warId || "" : "",
        combatants: [owner],
        engagementId: engagementId || undefined,
        unitIds: [id],
      });
    }
  };

  // Whether a withdrawing formation is clear of every opposing zone by the
  // safe margin (and clear of contact, which uses the larger of the two zones).
  const withdrawalIsSafe = (unit, pool) => {
    for (const other of pool) {
      if (other.id === unit.id || !isHostilePair(base, unit, other) || isRoutedNow(other)) continue;
      const threshold = Math.max(combatZoc(unit), combatZoc(other)) + COMBAT_CONSTANTS.WITHDRAW_SAFE_KM;
      if (km(measure, unit, other) <= threshold + 1e-6) return false;
    }
    return true;
  };

  const makeRecord = (component, pool, previousList, fightingIds = new Set()) => {
    const memberUnits = [...component.ids].map((id) => unitById.get(id)).filter(Boolean).sort((a, b) => a.id.localeCompare(b.id));
    const war = warForCluster(base, memberUnits);
    const warId = war ? war.id : "";
    const priorRecords = previousList.filter(Boolean);
    // Reuse the lexicographically smallest active engagement id in the
    // component; several existing ids means two fights touched and merge.
    const reusedIds = [...new Set(priorRecords.map((record) => record.id))].sort();
    let id = reusedIds[0] || "";
    if (!id) {
      const ownersA = [...new Set(memberUnits.filter((u) => sideOfOwner(war, u.ownerCode) === 0).map((u) => u.ownerCode))].sort();
      const ownersB = [...new Set(memberUnits.filter((u) => sideOfOwner(war, u.ownerCode) === 1).map((u) => u.ownerCode))].sort();
      id = unitEngagementId(warId, ownersA, ownersB, memberUnits[0]?.id || "");
      for (let n = 2; activeEngagements.has(id) && !component.ids.has([...activeEngagements.get(id).members || []][0]?.unitId); n += 1) {
        id = unitEngagementId(warId, ownersA, ownersB, `${memberUnits[0]?.id || "x"}-${n}`);
      }
    }
    const prev = priorRecords.find((record) => record.id === id) || priorRecords[0] || null;
    const record = prev ? {
      ...prev,
      sides: (prev.sides || []).map((side) => ({ ...side, momentum: Number(side.momentum) || 0 })),
      members: [],
      losses: { ...(prev.losses || {}) },
      log: Array.isArray(prev.log) ? [...prev.log] : [],
      advanceKm: Number(prev.advanceKm) || COMBAT_CONSTANTS.ADVANCE_KM,
      sincePushbackHours: finite(prev.sincePushbackHours) ? Number(prev.sincePushbackHours) : COMBAT_CONSTANTS.PUSHBACK_MIN_INTERVAL_HOURS,
      status: "active",
      startedAt: prev.startedAt || stampDate,
    } : {
      id,
      warId,
      status: "active",
      startedAt: stampDate,
      lastEventDate: stampDate,
      elapsedDays: 0,
      sides: [{}, {}],
      members: [],
      contact: null,
      zoneRadiusKm: 0,
      escalation: "contact",
      losses: {},
      log: [],
      lastEvent: "",
      sincePushbackHours: COMBAT_CONSTANTS.PUSHBACK_MIN_INTERVAL_HOURS,
      advanceKm: COMBAT_CONSTANTS.ADVANCE_KM,
    };
    const sideUnits = [[], []];
    const withdrawing = [];
    for (const unit of memberUnits) {
      const side = war ? sideOfOwner(war, unit.ownerCode) : (fold(unit.ownerCode) === fold(memberUnits[0]?.ownerCode) ? 0 : 1);
      if (isWithdrawingNow(unit)) withdrawing.push({ unit, side });
      else sideUnits[side].push(unit);
    }
    // Frontage: by basePower then id; first nine battalion-equivalents fight at
    // full effect, any more are frontage reserves at a quarter share.
    const roleByUnit = new Map();
    for (const unit of withdrawing) roleByUnit.set(unit.unit.id, "withdrawing");
    for (let side = 0; side < 2; side += 1) {
      const sorted = [...sideUnits[side]].sort((a, b) => basePower(b) - basePower(a) || a.id.localeCompare(b.id));
      let used = 0;
      for (const unit of sorted) {
        const weight = echelonWeight(unit);
        if (used + weight <= COMBAT_CONSTANTS.FRONTAGE) { roleByUnit.set(unit.id, "engaged"); used += weight; }
        else roleByUnit.set(unit.id, "frontageReserve");
      }
    }
    // Auto-support: unengaged friendly manoeuvre formations within 60 km of the
    // contact, outside all opposing zones, with no order of their own. Assigned
    // to the nearest engagement only (first by id here; deterministic).
    const contact = avgPosition(memberUnits) || { lng: 0, lat: 0 };
    const supportBySide = [[], []];
    for (const [side, enemiesSide] of [[0, 1], [1, 0]]) {
      const enemyUnits = memberUnits.filter((unit) => (war ? sideOfOwner(war, unit.ownerCode) : 0) === enemiesSide && !isWithdrawingNow(unit));
      for (const candidate of pool) {
        if (memberUnits.includes(candidate)) continue;
        // A formation fighting in another contact cluster this step is not a
        // supporter here (including one that was a supporter last step).
        if (fightingIds.has(candidate.id)) continue;
        if (clean(candidate.committedTo)) continue;
        if (!isLandManeuverUnit(candidate) || !isLive(candidate)) continue;
        if (isWithdrawingNow(candidate) || isRoutedNow(candidate) || orderOf(candidate)) continue;
        if (fold(candidate.status) !== "idle" && fold(candidate.posture) !== "holding") continue;
        const ownerSide = war ? sideOfOwner(war, candidate.ownerCode) : -1;
        if (ownerSide !== side) continue;
        if (areFriendly(base, candidate.ownerCode, enemyUnits[0]?.ownerCode) && enemyUnits.length) continue;
        if (km(measure, candidate, contact) > COMBAT_CONSTANTS.SUPPORT_RADIUS_KM) continue;
        const outside = hostileFighters(candidate, enemyUnits).every((enemy) => km(measure, candidate, enemy) > Math.max(zocOf(candidate), zocOf(enemy)) + 1e-6);
        if (!outside) continue;
        const alreadySupport = [...activeEngagements.values()].some((other) => other.id !== id && other.members?.some((member) => member.unitId === candidate.id && member.role === "support"));
        if (alreadySupport) continue;
        supportBySide[side].push(candidate);
      }
    }
    const recordOwners = [0, 1].map((side) => [...new Set(memberUnits.filter((unit) => (war ? sideOfOwner(war, unit.ownerCode) : 0) === side).map((unit) => unit.ownerCode))]);
    const members = [];
    for (const unit of memberUnits) {
      const side = war ? sideOfOwner(war, unit.ownerCode) : 0;
      members.push({ unitId: unit.id, owner: unit.ownerCode, side, role: roleByUnit.get(unit.id) || "engaged", power: round4(basePower(unit)), loss: 0 });
    }
    for (const side of [0, 1]) {
      for (const unit of supportBySide[side]) {
        members.push({ unitId: unit.id, owner: unit.ownerCode, side, role: "support", power: round4(basePower(unit)), loss: 0 });
      }
    }
    members.sort((a, b) => a.side - b.side || a.unitId.localeCompare(b.unitId));
    const membersBySide = [0, 1].map((side) => members.filter((member) => member.side === side));
    const unitRole = (member) => member.role;
    const powerFor = (side) => {
      let engagedPower = 0;
      // Attrition and momentum are calibrated on paper/organisational power
      // (echelon weight × class × readiness × posture, not current strength),
      // so a damaging side keeps the same rate of loss instead of both sides
      // slowing one another to a crawl as their strengths fall. Effective
      // power reported on the record still includes current strength.
      let paperEngaged = 0;
      const committed = [];
      for (const member of membersBySide[side]) {
        const unit = unitById.get(member.unitId);
        if (!unit) continue;
        const paper = echelonWeight(unit) * (CLASS_POWER[maneuverClassOf(unit)] ?? 1);
        if (member.role === "engaged") { engagedPower += basePower(unit); paperEngaged += paper; committed.push(unit); }
        else if (member.role === "frontageReserve") {
          engagedPower += basePower(unit) * COMBAT_CONSTANTS.RESERVE_SHARE;
          paperEngaged += paper * COMBAT_CONSTANTS.RESERVE_SHARE;
          committed.push(unit);
        }
        else if (member.role === "withdrawing") { committed.push(unit); }
        else if (member.role === "support") { committed.push(unit); }
      }
      let supportRaw = 0;
      let paperSupportRaw = 0;
      for (const member of membersBySide[side]) {
        if (member.role !== "support") continue;
        const unit = unitById.get(member.unitId);
        if (unit) {
          supportRaw += basePower(unit) * COMBAT_CONSTANTS.SUPPORT_SHARE;
          paperSupportRaw += echelonWeight(unit) * (CLASS_POWER[maneuverClassOf(unit)] ?? 1) * COMBAT_CONSTANTS.SUPPORT_SHARE;
        }
      }
      const supportPower = Math.min(supportRaw, engagedPower * COMBAT_CONSTANTS.SUPPORT_CAP);
      const paperSupportPower = Math.min(paperSupportRaw, paperEngaged * COMBAT_CONSTANTS.SUPPORT_CAP);
      const readiness = readinessFactorOf(committed);
      const engagedUnits = membersBySide[side].filter((member) => member.role === "engaged" || member.role === "frontageReserve").map((member) => unitById.get(member.unitId)).filter(Boolean);
      const holdingBonus = engagedUnits.length > 0 && engagedUnits.every((unit) => fold(unit.posture) === "holding") ? 1.1 : 1;
      const effectivePower = (engagedPower + supportPower) * readiness * holdingBonus;
      const paperPower = (paperEngaged + paperSupportPower) * readiness * holdingBonus;
      return { engagedPower, supportPower, effectivePower, paperPower, readinessFactor: readiness, holdingBonus, committed };
    };
    const powers = [powerFor(0), powerFor(1)];
    record.warId = warId;
    record.members = members;
    record.sides = [0, 1].map((side) => {
      const sideContact = avgPosition(membersBySide[side].filter((member) => member.role !== "support").map((member) => unitById.get(member.unitId)).filter(Boolean)) || contact;
      const prevSide = prev?.sides?.[side] || {};
      return {
        ...prevSide,
        owners: recordOwners[side],
        contact: sideContact,
        momentum: round4(Number(prevSide.momentum) || 0),
        engagedPower: round4(powers[side].engagedPower),
        supportPower: round4(powers[side].supportPower),
        effectivePower: round4(powers[side].effectivePower),
        readinessFactor: round4(powers[side].readinessFactor),
        holdingBonus: powers[side].holdingBonus,
      };
    });
    record._committed = powers.map((power) => power.committed);
    record._paper = powers.map((power) => power.paperPower);
    record.contact = contact;
    let zoneRadius = 5;
    for (const unit of memberUnits) {
      if (isWithdrawingNow(unit)) continue;
      zoneRadius = Math.max(zoneRadius, km(measure, contact, unit) + zocOf(unit) + 5);
    }
    record.zoneRadiusKm = round2(zoneRadius);
    const totalPower = record.sides.reduce((sum, side) => sum + side.effectivePower, 0);
    record.escalation = totalPower < 3 ? "contact" : totalPower < 9 ? "skirmish" : totalPower < 27 ? "battle" : "major";
    record.elapsedDays = round4((Number(prev?.elapsedDays) || 0) + (Number(record._dt) || 0));
    record.lastEventDate = stampDate;
    // Contact and support events (once per skip/engagement).
    if (!createdThisSkip.has(id)) {
      createdThisSkip.add(id);
      const allOwners = [...new Set([...recordOwners[0], ...recordOwners[1]])];
      addEvent(`contact-${id}`, {
        code: "OP_CONTACT",
        title: `Contact near ${contact.lat.toFixed(2)}, ${contact.lng.toFixed(2)}`,
        description: `${recordOwners[0].join(" and ") || "Unknown"} and ${recordOwners[1].join(" and ") || "Unknown"} come into contact with ${memberUnits.length} formation(s). Fighting begins.`,
        importance: totalPower >= 9 ? "major" : "minor",
        warId,
        combatants: allOwners,
        engagementId: id,
        unitIds: memberUnits.map((unit) => unit.id),
      });
      record.log.push({ at: stampDate, text: `Contact: ${recordOwners[0].join(" + ")} vs ${recordOwners[1].join(" + ")}.` });
    }
    const priorSupport = supportSeen.get(id) || new Set();
    const nowSupport = new Set(members.filter((member) => member.role === "support").map((member) => member.unitId));
    const freshSupport = [...nowSupport].filter((unitId) => !priorSupport.has(unitId));
    if (freshSupport.length) {
      supportSeen.set(id, nowSupport);
      addEvent(`support-${id}`, {
        code: "OP_SUPPORT",
        title: `Support joins the engagement at ${contact.lat.toFixed(2)}, ${contact.lng.toFixed(2)}`,
        description: `${freshSupport.map((unitId) => clean(unitById.get(unitId)?.name) || unitId).join(", ")} moves into support within ${COMBAT_CONSTANTS.SUPPORT_RADIUS_KM} km of the contact.`,
        importance: "minor",
        warId,
        combatants: [...new Set([...recordOwners[0], ...recordOwners[1]])],
        engagementId: id,
        unitIds: freshSupport,
      });
      record.log.push({ at: stampDate, text: `Support arrives: ${freshSupport.join(", ")}.` });
      record.lastEvent = "Support arrives";
    }
    return record;
  };

  // ---- withdrawal movement -------------------------------------------------
  const stepWithdrawingUnit = (unit, budget, pool) => {
    if (blockedWithdrawers.has(clean(unit.id))) return;
    const closeEnemies = pool.filter((other) => other.id !== unit.id && isHostilePair(base, unit, other) && !isRoutedNow(other) && km(measure, unit, other) <= 200);
    if (closeEnemies.length === 0) { completeWithdrawal(unit, clean(unit.committedTo)); return; }
    const enemyZoc = (other) => combatZoc(other);
    const threatening = closeEnemies.filter((other) => km(measure, unit, other) <= enemyZoc(other) + COMBAT_CONSTANTS.WITHDRAW_SAFE_KM);
    if (threatening.length === 0) { completeWithdrawal(unit, clean(unit.committedTo)); return; }
    // Leave only as far as the safe margin needs: a fast modern formation must
    // not fly 500 km in a day just because its budget is that large.
    const needed = Math.max(...threatening.map((other) => (enemyZoc(other) + COMBAT_CONSTANTS.WITHDRAW_SAFE_KM) - km(measure, unit, other)));
    if (!(needed > 0)) { completeWithdrawal(unit, clean(unit.committedTo)); return; }
    // Steer away from the enemies currently in whose zones the formation sits.
    // If it is in the gap between two zones (not yet in either), keep the
    // bearing it already chose this skip rather than oscillating between them.
    const inZones = closeEnemies.filter((other) => km(measure, unit, other) <= enemyZoc(other) + 1e-6);
    let bearing = withdrawBearings.get(clean(unit.id));
    if (inZones.length > 0 || bearing === undefined) {
      const enemyCentroid = weightedCentroid(inZones.length ? inZones : threatening) || threatening[0];
      bearing = bearingBetween(enemyCentroid, unit);
      if (!Number.isFinite(bearing) || km(measure, enemyCentroid, unit) < 0.01) bearing = seededBearing(`${worldSeed}|withdraw|${unit.id}`);
      withdrawBearings.set(clean(unit.id), bearing);
    }
    const retreat = mapOffset(measure, unit.lng, unit.lat, bearing, 500);
    const dest = { lng: wrapLng(retreat[0]), lat: clampLat(retreat[1]) };
    const step = stepToward(unit, dest, Math.min(budget, needed + 0.05), measure);
    let pos = { lng: wrapLng(Number(step.lng)), lat: clampLat(Number(step.lat)) };
    // A withdrawing formation still may not pass through another hostile's zone
    // it was not already leaving: stop at the first such boundary. The next
    // contact sync turns that into a real contact with the new enemy.
    const start = { lng: unit.lng, lat: unit.lat };
    let hit = null;
    for (const other of closeEnemies) {
      const z = enemyZoc(other);
      if (z <= 0) continue;
      if (km(measure, start, other) <= z + 1e-6) continue;
      const point = firstContactOnSegment(measure, start, pos, other, z);
      if (!point) continue;
      const along = km(measure, start, point);
      if (!hit || along < hit.along) hit = { along, point };
    }
    if (hit) {
      pos = { lng: wrapLng(Number(hit.point.lng)), lat: clampLat(Number(hit.point.lat)) };
      blockedWithdrawers.add(clean(unit.id));
    }
    unit.lng = pos.lng;
    unit.lat = pos.lat;
  };

  // ---- one micro-step ------------------------------------------------------
  const runStep = ({ dt, grid, cellKm, pool, allowContact, battleOnly = false }) => {
    const budgetOf = (unit) => paceOf(unit) * dt;
    let gridDirty = false;
    let changed = false;

    if (!battleOnly) {

    // Movement, in deterministic id order. Withdrawing units move away without
    // stopping for contact; movers stop at the first boundary of any opposing
    // zone and their order ends there.
    const movers = pool.filter((unit) => {
      const order = orderOf(unit);
      if (!order) return false;
      const kind = fold(order.kind);
      if (kind === "withdraw") return true;
      if (fold(unit.status) === "routed" || isWithdrawingNow(unit)) return false;
      if (kind === "move" || kind === "attack" || kind === "capture") return true;
      return false;
    }).sort((a, b) => a.id.localeCompare(b.id));

    for (const unit of movers) {
      if (!isLive(unit) || isRoutedNow(unit)) continue;
      const order = orderOf(unit);
      if (!order) continue;
      const kind = fold(order.kind);
      const budget = budgetOf(unit);
      if (kind === "withdraw") {
        if (blockedWithdrawers.has(clean(unit.id))) continue;
        const oldWithdrawKey = grid?.keyOf?.(unit);
        stepWithdrawingUnit(unit, budget, pool);
        grid?.move(unit, oldWithdrawKey);
        gridDirty = true;
        continue;
      }
      const oldKey = grid?.keyOf?.(unit);
      let target = null;
      let captureZoc = 0;
      if (kind === "capture") {
        // Capture approach: march to the site until the formation's own ground
        // zone covers it, then pin there and let the capture phase run the timer.
        const captureSite = findCapturableSite(controlWorld, order.targetId);
        if (!captureSite || !siteHostileTo(controlWorld, unit.ownerCode, captureSite)) {
          clearOrder(unit);
          if (fold(unit.status) === "moving" || fold(unit.status) === "capturing") {
            unit.status = "idle";
            unit.posture = "holding";
          }
          delete unit.orderId;
          continue;
        }
        target = { lng: Number(captureSite.lng), lat: Number(captureSite.lat) };
        captureZoc = zocOf(unit);
        if (km(measure, unit, target) <= captureZoc + 1e-6) {
          // Already in position: pinned in place (the order stays until the
          // capture completes or is replaced).
          unit.status = "capturing";
          unit.posture = "holding";
          grid?.move(unit, oldKey);
          gridDirty = true;
          continue;
        }
      } else if (kind === "attack") {
        target = unitById.get(clean(order.targetUnitId || order.targetId));
        if (!target || !isLive(target) || !isOperationalLandUnit(target) || !isHostilePair(base, unit, target)) {
          clearOrder(unit);
          if (fold(unit.status) === "moving") unit.status = "idle";
          continue;
        }
      } else {
        if (!finite(order.toLng) || !finite(order.toLat)) { clearOrder(unit); if (fold(unit.status) === "moving") unit.status = "idle"; continue; }
        target = { lng: Number(order.toLng), lat: Number(order.toLat) };
      }
      const remaining = km(measure, unit, target);
      if (kind === "move" && remaining <= 60) {
        // Already inside the arrival radius: the order clears and the formation
        // does not march to the exact point.
        clearOrder(unit);
        unit.status = "idle";
        unit.posture = "";
        delete unit.orderId;
        grid?.move(unit, oldKey);
        gridDirty = true;
        continue;
      }
      // A capture mover stops on the edge of its own ring instead of stepping
      // through the site; the remaining time of this micro-step is spent
      // capturing once it is in position.
      const moveBudget = kind === "capture" ? Math.min(budget, Math.max(0, remaining - captureZoc)) : budget;
      const proposed = stepToward(unit, target, moveBudget, measure);
      const proposedPos = { lng: Number(proposed.lng), lat: Number(proposed.lat) };
      // Contact check against every live hostile in the neighbouring cells.
      let hit = null;
      if (allowContact && grid) {
        for (const id of grid.neighbors(unit, 1)) {
          if (id === unit.id) continue;
          const enemy = unitById.get(id);
          if (!enemy || !isLive(enemy) || isRoutedNow(enemy) || !isOperationalLandUnit(enemy)) continue;
          if (!isHostilePair(base, unit, enemy)) continue;
          const threshold = Math.max(combatZoc(unit), combatZoc(enemy));
          if (threshold <= 0) continue;
          const point = firstContactOnSegment(measure, unit, proposedPos, enemy, threshold);
          if (point) {
            // Earliest contact along the segment wins (nearest to the start).
            const along = km(measure, unit, point);
            if (!hit || along < hit.along) hit = { along, point, enemy };
          }
        }
      }
      if (hit) {
        unit.lng = wrapLng(Number(hit.point.lng));
        unit.lat = clampLat(Number(hit.point.lat));
        clearOrder(unit);
        unit.status = "idle";
        unit.posture = "";
        delete unit.orderId;
      } else if (kind === "capture") {
        unit.lng = wrapLng(proposedPos.lng);
        unit.lat = clampLat(proposedPos.lat);
        const ringLeft = km(measure, unit, target);
        if (ringLeft <= captureZoc + 1e-3 || proposed.arrived) {
          unit.status = "capturing";
          unit.posture = "holding";
        } else {
          unit.status = "moving";
          delete unit.posture;
        }
      } else {
        const arrivedDest = kind === "move" && (proposed.arrived || km(measure, proposedPos, target) <= 60);
        if (arrivedDest) {
          unit.lng = wrapLng(Number(order.toLng));
          unit.lat = clampLat(Number(order.toLat));
          clearOrder(unit);
          unit.status = "idle";
          unit.posture = "";
          delete unit.orderId;
        } else {
          unit.lng = wrapLng(proposedPos.lng);
          unit.lat = clampLat(proposedPos.lat);
          unit.status = "moving";
          delete unit.posture;
        }
      }
      grid?.move(unit, oldKey);
      gridDirty = true;
    }

    if (!allowContact && movers.length === 0) return false;
    // Withdrawers outside every opposing zone finish before contact is judged.
    for (const unit of pool) {
      if (!isLive(unit) || !isWithdrawingNow(unit)) continue;
      if (withdrawalIsSafe(unit, pool)) completeWithdrawal(unit, clean(unit.committedTo));
    }

    // Contact pairs and connected components.
    const live = activeUnits();
    const pairs = allowContact ? contactPairs(live, grid) : [];
    const components = componentsFromPairs(pairs);
    const fightingIds = new Set();
    for (const component of components) for (const id of component.ids) fightingIds.add(id);
    const nextActive = new Map();

    for (const component of components) {
      const memberUnits = [...component.ids].map((id) => unitById.get(id)).filter(Boolean);
      if (memberUnits.length < 2) continue;
      // Prior engagement ids touched by this component drive reuse and merges.
      const touchedIds = new Set();
      for (const unit of memberUnits) {
        if (clean(unit.committedTo)) touchedIds.add(clean(unit.committedTo));
      }
      for (const record of activeEngagements.values()) {
        // A supporter is not in the line: if a supporter is contacted it joins
        // its own new engagement, it does not inherit the one it was helping.
        if ((record.members || []).some((member) => member.role !== "support" && component.ids.has(member.unitId))) touchedIds.add(record.id);
      }
      const previous = [...touchedIds].map((id) => activeEngagements.get(id)).filter(Boolean);
      const record = makeRecord(component, live, previous, fightingIds);
      record._dt = dt;
      record.elapsedDays = round4((Number(previous[0]?.elapsedDays) || Number(record.elapsedDays) || 0) + dt);
      // Merge event if this component absorbed more than one existing engagement.
      if (previous.length > 1) {
        const merged = previous.map((entry) => entry.id).filter((entryId) => entryId !== record.id).sort();
        addEvent(`merge-${record.id}`, {
          code: "OP_MERGE",
          title: `Engagements merge at ${record.contact.lat.toFixed(2)}, ${record.contact.lng.toFixed(2)}`,
          description: `Touching fights join into one engagement${merged.length ? ` (absorbing ${merged.join(", ")})` : ""}.`,
          importance: "minor",
          warId: record.warId,
          combatants: [...new Set([...(record.sides?.[0]?.owners || []), ...(record.sides?.[1]?.owners || [])])],
          engagementId: record.id,
          unitIds: memberUnits.map((unit) => unit.id),
        });
        record.log.push({ at: stampDate, text: `Merged engagements: ${merged.join(", ")}.` });
        for (const entryId of merged) {
          const old = activeEngagements.get(entryId);
          if (old) {
            old.status = "ended";
            old.endedAt = stampDate;
            old.lastEventDate = stampDate;
            old.lastEvent = `merged into ${record.id}`;
            engagementHistory.push({ ...old });
          }
          activeEngagements.delete(entryId);
          supportSeen.delete(entryId);
        }
        if (engagementHistory.length > COMBAT_CONSTANTS.ENGAGEMENT_END_HISTORY) engagementHistory.splice(0, engagementHistory.length - COMBAT_CONSTANTS.ENGAGEMENT_END_HISTORY);
      }
      // Rebind committed/engaged state for fighting members; support stays free.
      for (const member of record.members) {
        const unit = unitById.get(member.unitId);
        if (!unit || member.role === "support") continue;
        if (member.role === "withdrawing" || isWithdrawingNow(unit)) {
          unit.status = "withdrawing";
          unit.posture = "withdrawing";
          unit.committedTo = record.id;
        } else {
          if (fold(unit.posture) !== "holding") delete unit.posture;
          unit.status = "engaged";
          unit.committedTo = record.id;
          // Contact ends any Move/Attack/patrol order and every non-Withdraw order.
          clearOrder(unit);
          unit.orderId = "";
        }
      }
      // Units whose old engagement was absorbed keep the merged id.
      nextActive.set(record.id, record);
    }

    // End active engagements that no longer have any contact cluster.
    for (const [id, record] of [...activeEngagements.entries()]) {
      if (nextActive.has(id)) continue;
      const stillTouched = record.members?.some((member) => {
        const unit = unitById.get(member.unitId);
        return unit && clean(unit.committedTo) === id;
      });
      if (!stillTouched) {
        endRecord(record, "the lines have separated");
        continue;
      }
      // The record's members are no longer in contact with each other at all.
      endRecord(record, "no hostile pair remains in contact");
    }
    activeEngagements.clear();
    for (const [id, record] of nextActive.entries()) activeEngagements.set(id, record);
    }

    // ---- attrition and push-back -----------------------------------------
    for (const record of [...activeEngagements.values()]) {
      const sides = [0, 1];
      const membersFor = (side) => record.members.filter((member) => member.side === side);
      const lossWeights = new Map();
      for (const member of record.members) {
        const unit = unitById.get(member.unitId);
        if (!unit || !isLive(unit)) continue;
        let weight = 0;
        if (member.role === "engaged") weight = COMBAT_CONSTANTS.RESERVE_LOSS_SHARE > 0 ? 1 : 1;
        else if (member.role === "frontageReserve") weight = COMBAT_CONSTANTS.RESERVE_LOSS_SHARE;
        else if (member.role === "withdrawing") weight = COMBAT_CONSTANTS.RESERVE_LOSS_SHARE * COMBAT_CONSTANTS.DISENGAGE_LOSS_MULT;
        if (weight > 0) lossWeights.set(unit.id, weight * basePower(unit));
      }
      // Paper effective power: echelon/class/readiness/posture, independent of
      // current strength, so attrition keeps its calibrated daily pace.
      const sidePower = Array.isArray(record._paper) ? record._paper : record.sides.map((side) => Number(side.effectivePower) || 0);
      const defeatedNow = [];
      for (const side of sides) {
        const own = sidePower[side];
        const enemy = sidePower[1 - side];
        if (!(enemy > 0)) continue;
        const lossPerDay = Math.min(COMBAT_CONSTANTS.ATTRITION_MAX_PER_DAY, COMBAT_CONSTANTS.ATTRITION_K * (enemy / Math.max(own, 1e-4)));
        const totalLoss = lossPerDay * dt;
        const sideMembers = membersFor(side);
        const weights = sideMembers.map((member) => lossWeights.get(member.unitId) || 0);
        const weightSum = weights.reduce((sum, value) => sum + value, 0);
        if (!(weightSum > 0)) continue;
        for (let index = 0; index < sideMembers.length; index += 1) {
          const member = sideMembers[index];
          const weight = weights[index];
          if (weight <= 0) continue;
          const unit = unitById.get(member.unitId);
          if (!unit || !isLive(unit)) continue;
          const loss = totalLoss * (weight / weightSum);
          if (!(loss > 0)) continue;
          unit.strength = round2(Math.max(0, Number(unit.strength ?? 100) - loss));
          member.loss = round4((Number(member.loss) || 0) + loss);
          record.losses[unit.ownerCode] = round4((Number(record.losses[unit.ownerCode]) || 0) + loss);
          if (unit.strength <= 0) defeatedNow.push({ unit, side });
        }
      }
      for (const { unit, side } of defeatedNow) {
        changed = true;
        unit.strength = 0;
        unit.status = "defeated";
        unit.posture = "";
        delete unit.committedTo;
        clearOrder(unit);
        record.members = record.members.filter((member) => member.unitId !== unit.id);
        addEvent(`defeat-${unit.id}`, {
          code: "OP_DEFEATED",
          title: `${clean(unit.name)} is defeated`,
          description: `${clean(unit.name)} (${clean(unit.ownerCode)}) is destroyed as a fighting formation in ${record.id}.`,
          importance: "major",
          warId: record.warId,
          combatants: [unit.ownerCode],
          engagementId: record.id,
          unitIds: [unit.id],
        });
        record.log.push({ at: stampDate, text: `${unit.name} (${unit.ownerCode}) is defeated.` });
        record.lastEvent = `${unit.name} defeated`;
        record.lastEventDate = stampDate;
      }

      // Momentum and push-back. Only the side losing the firefight accumulates;
      // a push resets both sides and starts the 6-hour interval again.
      const ratio = [0, 1].map((side) => {
        const own = sidePower[side];
        const enemy = sidePower[1 - side];
        const sum = own + enemy;
        return sum > 0 ? (enemy - own) / sum : 0;
      });
      for (const side of sides) {
        const prevMomentum = Number(record.sides[side].momentum) || 0;
        const nextMomentum = ratio[side] > 0 ? prevMomentum + ratio[side] * dt : Math.max(0, prevMomentum - Math.abs(ratio[side]) * dt * 2);
        record.sides[side].momentum = round4(clamp(nextMomentum, 0, 10));
      }
      const losingSide = ratio[0] > 0 ? 0 : ratio[1] > 0 ? 1 : -1;
      let pushedNow = false;
      if (losingSide >= 0) {
        const losingUnits = record.members.map((member) => ({ member, unit: unitById.get(member.unitId) }))
          .filter(({ member, unit }) => member.side === losingSide && unit && isLive(unit) && !isWithdrawingNow(unit) && member.role !== "support" && member.role !== "withdrawing");
        const engagedLosing = losingUnits.filter(({ member }) => member.role === "engaged");
        const avgStrength = engagedLosing.length ? engagedLosing.reduce((sum, { unit }) => sum + Number(unit.strength ?? 100), 0) / engagedLosing.length : 100;
        const intervalOk = (Number(record.sincePushbackHours) || 0) >= COMBAT_CONSTANTS.PUSHBACK_MIN_INTERVAL_HOURS;
        const momentumOk = (Number(record.sides[losingSide].momentum) || 0) >= COMBAT_CONSTANTS.PUSHBACK_THRESHOLD
          || (avgStrength < COMBAT_CONSTANTS.PUSHBACK_BREAK_STRENGTH * 100 && ratio[losingSide] > 0);
        const canPush = intervalOk && momentumOk && losingUnits.length > 0 && sidePower[1 - losingSide] > 0;
        if (canPush) {
          pushedNow = true;
          changed = true;
          const winningSide = 1 - losingSide;
          const winningFighters = record.members.map((member) => ({ member, unit: unitById.get(member.unitId) }))
            .filter(({ member, unit }) => member.side === winningSide && unit && isLive(unit) && (member.role === "engaged" || member.role === "frontageReserve"))
            .map(({ unit }) => unit);
          const winningCentroid = weightedCentroid(winningFighters) || record.contact;
          // The ground the winner advances into is where the losing line stood,
          // captured before the pushed units move away.
          const losingCentroid = weightedCentroid(losingUnits.map(({ unit }) => unit)) || record.contact;
          const pushed = [];
          for (const { member, unit } of losingUnits) {
            let bearing = bearingBetween(winningCentroid, unit);
            if (!Number.isFinite(bearing) || km(measure, winningCentroid, unit) < 0.01) bearing = seededBearing(`${worldSeed}|push|${record.id}|${unit.id}`);
            const pos = mapOffset(measure, unit.lng, unit.lat, bearing, COMBAT_CONSTANTS.PUSHBACK_KM);
            unit.lng = wrapLng(pos[0]);
            unit.lat = clampLat(pos[1]);
            const extra = Math.min(Number(unit.strength ?? 0), COMBAT_CONSTANTS.PUSHBACK_EXTRA_LOSS);
            unit.strength = round2(Math.max(0, Number(unit.strength ?? 100) - extra));
            member.loss = round4((Number(member.loss) || 0) + extra);
            record.losses[unit.ownerCode] = round4((Number(record.losses[unit.ownerCode]) || 0) + extra);
            delete unit.committedTo;
            clearOrder(unit);
            unit.orderId = "";
            unit.posture = "";
            if (unit.strength <= 0) {
              unit.status = "defeated";
              addEvent(`defeat-${unit.id}`, {
                code: "OP_DEFEATED",
                title: `${clean(unit.name)} is defeated`,
                description: `${clean(unit.name)} (${clean(unit.ownerCode)}) breaks under the push-back and is destroyed.`,
                importance: "major",
                warId: record.warId,
                combatants: [unit.ownerCode],
                engagementId: record.id,
                unitIds: [unit.id],
              });
            } else {
              unit.status = "routed";
              routed.add(unit.id);
              pushed.push({ id: unit.id, name: clean(unit.name), owner: unit.ownerCode });
            }
          }
          // Remove pushed units from the line; their fight is over for this skip.
          const pushedIds = new Set(losingUnits.map(({ unit }) => unit.id));
          record.members = record.members.filter((member) => !pushedIds.has(member.unitId));
          // Winning engaged units may advance a little, capped per engagement
          // per skip, and never into the enemy's remaining zone.
          let advanceLeft = Math.max(0, Number(record.advanceKm ?? COMBAT_CONSTANTS.ADVANCE_KM));
          if (advanceLeft > 0 && winningFighters.length > 0) {
            const targetCentroid = losingCentroid;
            const share = Math.min(advanceLeft, COMBAT_CONSTANTS.ADVANCE_KM) / winningFighters.length;
            for (const unit of winningFighters) {
              const remaining = km(measure, unit, targetCentroid);
              if (remaining <= share) continue;
              const proposed = stepToward(unit, targetCentroid, share, measure);
              const pos = { lng: wrapLng(Number(proposed.lng)), lat: clampLat(Number(proposed.lat)) };
              const unsafe = activeUnits().some((enemy) => enemy.id !== unit.id && isHostilePair(base, unit, enemy) && !isRoutedNow(enemy) && km(measure, pos, enemy) <= Math.max(combatZoc(unit), combatZoc(enemy)) + 0.5);
              if (unsafe) continue;
              unit.lng = pos.lng;
              unit.lat = pos.lat;
              advanceLeft -= share;
            }
            record.advanceKm = round2(Math.max(0, advanceLeft));
          }
          record.sides[losingSide].momentum = 0;
          record.sides[winningSide].momentum = 0;
          record.sincePushbackHours = 0;
          record.lastEventDate = stampDate;
          record.lastEvent = pushed.length ? "Push-back" : "Rout";
          record.log.push({ at: stampDate, text: pushed.length ? `${pushed.map((entry) => entry.name).join(", ")} pushed back and routed.` : "The losing line breaks." });
          addEvent(`pushback-${record.id}`, {
            code: "OP_PUSHBACK",
            title: `Push-back — ${[...new Set(pushed.map((entry) => entry.owner))].join(" and ") || "the losing line"} gives ground`,
            description: `${pushed.map((entry) => entry.name).join(", ") || "The losing formation(s)"} give${pushed.length === 1 ? "s" : ""} ground and rout for the rest of the skip. The winning line holds and may advance a little.`,
            importance: "major",
            warId: record.warId,
            combatants: [...new Set([...(record.sides?.[0]?.owners || []), ...(record.sides?.[1]?.owners || [])])],
            engagementId: record.id,
            unitIds: pushed.map((entry) => entry.id),
          });
        }
      }
      if (!pushedNow) {
        record.sincePushbackHours = round2((Number(record.sincePushbackHours) || 0) + dt * 24);
      }
      record.elapsedDays = round4((Number(record.elapsedDays) || 0) + 0);
      record.lastEventDate = record.lastEventDate || stampDate;
      // Drop the transient committed cache before persisting.
      delete record._committed;
      delete record._dt;
    }

    // Re-sync the simple per-side fields from the remaining members after
    // defeats/pushes (next micro-step recomputes them fully anyway).
    for (const record of activeEngagements.values()) {
      const owners = [0, 1].map((side) => [...new Set(record.members.filter((member) => member.side === side).map((member) => member.owner))]);
      record.sides[0].owners = owners[0];
      record.sides[1].owners = owners[1];
    }
    return changed;
  };

  // Whether any micro-step is needed before moving full distance in one go: a
  // mover can reach an enemy's zone this skip, or an engagement is active.
  const hostilePairExists = (() => {
    const pool = activeUnits();
    for (let i = 0; i < pool.length; i += 1) {
      for (let j = i + 1; j < pool.length; j += 1) {
        if (Math.max(combatZoc(pool[i]), combatZoc(pool[j])) <= 0) continue;
        if (isHostilePair(base, pool[i], pool[j])) return true;
      }
    }
    return false;
  })();
  const existingContact = activeEngagements.size > 0;
  // Only formations that are actually moving this skip set the distance-based
  // micro-step count; a stationary all-contact battle still advances in 0.05-day
  // steps for attrition/push-back without paying for 500 km/day rail speed.
  const maxSpeed = activeUnits().reduce((most, unit) => {
    const order = orderOf(unit);
    if (!order || !["move", "attack", "withdraw", "capture"].includes(fold(order.kind))) return most;
    return Math.max(most, kmPerDay(unit.type, stampDate || fromDate, { posture: "" }));
  }, 0);
  const maxBudget = maxSpeed * elapsed;
  let couldReach = false;
  if (hostilePairExists) {
    const pool = activeUnits();
    for (const unit of pool) {
      const order = orderOf(unit);
      if (!order || !["move", "attack", "capture"].includes(fold(order.kind)) || isWithdrawingNow(unit)) continue;
      for (const enemy of pool) {
        if (enemy.id === unit.id || !isHostilePair(base, unit, enemy)) continue;
        const threshold = Math.max(combatZoc(unit), combatZoc(enemy));
        if (threshold > 0 && km(measure, unit, enemy) <= maxBudget + threshold + 1) { couldReach = true; break; }
      }
      if (couldReach) break;
    }
  }
  // Any live hostile pair can fight this skip (a war may already put them in
  // contact, or a mover may still reach it), so never collapse such a skip into
  // one macro-step: attrition and push-back must progress day by day.
  // Stage 3: any war over a world with capturable sites also needs real
  // micro-steps so capture timers, coverage, denial and battlefield pauses
  // advance at the same sub-day cadence as movement and combat.
  const capturePossible = elapsed > 0
    && capturableSites(base).length > 0
    && (Array.isArray(base.wars) ? base.wars : []).some((war) => fold(war?.status) === "active");
  const needsMicroSteps = elapsed > 0 && (existingContact || couldReach || hostilePairExists || capturePossible);
  let steps = 1;
  if (needsMicroSteps) {
    const byTime = Math.ceil(elapsed / COMBAT_CONSTANTS.MICROSTEP_MAX_DAYS);
    const byDistance = maxSpeed > 0 ? Math.ceil(maxBudget / COMBAT_CONSTANTS.MICROSTEP_MAX_KM) : 0;
    steps = clamp(Math.max(1, byTime, byDistance), 1, COMBAT_CONSTANTS.MAX_MICROSTEPS);
  }
  const dt = elapsed > 0 ? elapsed / steps : 0;

  // Any territory-safety for withdrawers at the very start (e.g. an order kept
  // across a save after the enemy already left).
  if (elapsed > 0) {
    const pool = activeUnits();
    for (const unit of pool) {
      if (isWithdrawingNow(unit) && withdrawalIsSafe(unit, pool)) completeWithdrawal(unit, clean(unit.committedTo));
    }
  }

  // Spatial grid sized for this skip's step budget; rebuilt once and updated as
  // units move. When there is no contact possible it is not needed.
  const stepBudgetKm = maxSpeed * dt;
  const cellKmValue = Math.max(80, stepBudgetKm + 70);
  let grid = null;
  const gridFor = (pool) => {
    if (!grid) grid = buildGrid(pool, measure, cellKmValue);
    return grid;
  };

  // Once every mover has arrived or been pinned and the contact graph is fixed,
  // the rest of the skip is a battle-only simulation: reuse the engagement
  // records and skip the spatial/contact rebuild until a push-back or defeat
  // changes the line. This is what keeps a 500-unit, 30-day battle fast.
  let staticBattle = false;
  for (let step = 0; step < steps && elapsed > 0; step += 1) {
    let changed = false;
    if (staticBattle) {
      changed = runStep({ dt, grid: null, cellKm: null, pool: activeUnits(), allowContact: false, battleOnly: true });
      if (changed) staticBattle = false;
    } else {
      const pool = activeUnits();
      const allowContact = hostilePairExists || existingContact;
      const gridNow = allowContact ? gridFor(pool) : null;
      changed = runStep({ dt, grid: gridNow, cellKm: gridNow, pool, allowContact });
    }
    // Stage 3 capture phase: after movement, contact and battle for this step so
    // coverage, denial, garrisons and battlefield pauses see the current line.
    // Worlds with no capturable site and no existing job skip it entirely, so a
    // large battle without key settlements keeps its Stage 1 performance.
    if (capturePossible || captureJobs.length > 0) {
      const captureOutcome = stepSiteCaptures({
        world: controlWorld,
        setWorld: (next) => { controlWorld = next; },
        addEvent,
        units,
        jobs: captureJobs,
        orderOf,
        clearOrder,
        activeEngagements,
        routed,
        date: stampDate,
        round,
        dt,
        controlChanges,
        regionChanges,
      });
      captureJobs = captureOutcome.jobs;
      if (captureOutcome.changed) changed = true;
    }
    // Walk the orders that actually exist rather than every formation: in a
    // large static battle this runs every micro-step.
    let movingOrders = false;
    for (const order of landOrders.values()) {
      const kind = fold(order?.kind);
      if (kind !== "move" && kind !== "attack" && kind !== "withdraw" && kind !== "capture") continue;
      const owner = unitById.get(clean(order.unitId));
      if (owner && isOperationalLandUnit(owner) && isLive(owner)) { movingOrders = true; break; }
    }
    if (!changed && !movingOrders && activeEngagements.size > 0 && !capturePossible) staticBattle = true;
  }

  // ---- finalization --------------------------------------------------------
  // End any engagement whose members are no longer in contact after the final
  // push-back/defeat, and release survivors/support.
  const finalPool = activeUnits();
  if (hostilePairExists || existingContact) {
    // After the loop, an engagement with no live hostile pair in contact ends.
    for (const record of [...activeEngagements.values()]) {
      const liveMembers = record.members.map((member) => unitById.get(member.unitId)).filter((unit) => unit && isLive(unit) && !isRoutedNow(unit) && isOperationalLandUnit(unit));
      let contact = false;
      for (let i = 0; i < liveMembers.length && !contact; i += 1) {
        for (let j = i + 1; j < liveMembers.length; j += 1) {
          const threshold = Math.max(combatZoc(liveMembers[i]), combatZoc(liveMembers[j]));
          if (threshold > 0 && isHostilePair(base, liveMembers[i], liveMembers[j]) && km(measure, liveMembers[i], liveMembers[j]) <= threshold + 1e-6) { contact = true; break; }
        }
      }
      if (!contact) endRecord(record, "no hostile pair remains in contact");
    }
  }
  // Any remaining active engagement that was not ended keeps its members in
  // contact; any committed unit outside an active engagement is released.
  for (const unit of units) {
    if (!isOperationalLandUnit(unit)) continue;
    const committed = clean(unit.committedTo);
    if (!committed) continue;
    const record = activeEngagements.get(committed);
    if (record && record.members?.some((member) => member.unitId === unit.id && member.role !== "support")) continue;
    delete unit.committedTo;
    if (fold(unit.status) === "engaged") { unit.status = "idle"; unit.posture = ""; }
    // A withdrawing member of an ended engagement keeps its status and order
    // until it is safely clear; the loop below finishes it once it is.
  }
  // Withdrawers not in contact finish with the cooldown; routed units sit out
  // the rest of the skip and return to idle.
  for (const unit of units) {
    if (!isOperationalLandUnit(unit)) continue;
    if (isWithdrawingNow(unit) && isLive(unit)) {
      if (!orderOf(unit)) {
        // A saved withdrawing status without its order (or one released when an
        // engagement ended) still needs to keep moving away on the next skip.
        landOrders.set(clean(unit.id), {
          id: `player-withdraw-${clean(unit.id)}`,
          unitId: clean(unit.id),
          kind: "withdraw",
          targetLabel: clean(unit.committedTo),
          issuedAt: stampDate,
          issuedRound: Math.max(0, Math.trunc(Number(round) || 0)),
        });
      }
      if (withdrawalIsSafe(unit, finalPool)) completeWithdrawal(unit, clean(unit.committedTo));
    }
  }
  for (const unit of units) {
    if (!isOperationalLandUnit(unit)) continue;
    if (isRoutedNow(unit)) {
      unit.status = "idle";
      unit.posture = "";
      delete unit.committedTo;
      clearOrder(unit);
      unit.orderId = "";
    }
    // Attack/Move orders live on only while they are genuinely under way.
    const order = orderOf(unit);
    if (fold(unit.status) === "moving" && !order) unit.status = "idle";
    if (order && fold(order.kind) === "attack" && !isLive(unit)) clearOrder(unit);
    // Cooldown runs down for everyone except formations that just finished a
    // withdrawal this skip (they keep the full 12 hours).
    if (Number(unit.withdrawCooldownHours) > 0 && !newlyWithdrawn.has(clean(unit.id))) {
      const left = round2(Number(unit.withdrawCooldownHours) - elapsed * 24);
      if (left > 0) unit.withdrawCooldownHours = left; else delete unit.withdrawCooldownHours;
    }
    if (unit.pendingOrder && !orderOf(unit)) delete unit.pendingOrder;
  }

  // Orders: keep non-land orders and untouched land patrols; land Move/Attack/
  // Withdraw orders only where the map still holds them.
  const finalOrders = [];
  const emittedLand = new Set();
  for (const original of originalOrders) {
    const id = clean(original.unitId);
    const unit = unitById.get(id);
    if (!unit) continue;
    if (!isOperationalLandUnit(unit)) { finalOrders.push(original); continue; }
    if (emittedLand.has(id)) continue;
    const current = landOrders.get(id);
    if (!current) continue;
    emittedLand.add(id);
    finalOrders.push(current);
  }

  // ---- reports -------------------------------------------------------------
  const reports = [];
  const engagedReports = [...activeEngagements.values(), ...engagementHistory.slice(-COMBAT_CONSTANTS.ENGAGEMENT_END_HISTORY)];
  for (const record of engagedReports) {
    reports.push({
      kind: "engagement",
      id: record.id,
      warId: record.warId,
      status: record.status,
      contact: record.contact,
      escalation: record.escalation,
      zoneRadiusKm: record.zoneRadiusKm,
      sides: record.sides,
      members: record.members,
      losses: record.losses,
      elapsedDays: record.elapsedDays,
    });
  }
  for (const unit of units) {
    if (!isOperationalLandUnit(unit)) continue;
    reports.push({
      kind: "unit",
      unitId: unit.id,
      owner: unit.ownerCode,
      name: unit.name,
      lng: unit.lng,
      lat: unit.lat,
      strength: unit.strength,
      status: unit.status,
      posture: unit.posture ?? "",
      role: recordRoleFor(unit, activeEngagements),
      engagementId: clean(unit.committedTo),
      readiness: readinessOf(unit),
    });
  }
  // Stage 3: every active job (with its timer and pause) and every capture that
  // completed this skip, for the operational report and prompt.
  for (const job of captureJobs) {
    reports.push({ kind: "capture", completed: false, ...job });
  }
  for (const change of controlChanges) {
    reports.push({
      kind: "capture",
      completed: true,
      targetId: change.targetId,
      targetKind: change.targetKind,
      siteKind: change.siteKind,
      siteName: change.siteName,
      regionId: change.regionId,
      captor: change.captor,
      byUnitId: change.byUnitId,
      date: change.date,
      round: change.round,
      regionChange: change.regionChange,
    });
  }

  const controlFields = controlChanges.length ? {
    keySettlements: controlWorld.keySettlements,
    markers: controlWorld.markers,
    regionControl: controlWorld.regionControl,
    regionOwnershipOverrides: controlWorld.regionOwnershipOverrides,
    regionSovereigntyOverrides: controlWorld.regionSovereigntyOverrides,
    ...(controlWorld.regionControlUpdatedAt ? { regionControlUpdatedAt: controlWorld.regionControlUpdatedAt } : {}),
  } : {};
  const nextWorld = {
    ...base,
    ...controlFields,
    units,
    pendingUnitOrders: finalOrders,
    engagements: [...activeEngagements.values()].map((record) => {
      const { _committed, _dt, ...rest } = record;
      return rest;
    }),
    engagementHistory: engagementHistory.slice(-COMBAT_CONSTANTS.ENGAGEMENT_END_HISTORY),
    warOpenings: [],
    siteCaptures: captureJobs,
  };
  addWarOpeningsToWorld();
  return { world: nextWorld, events: [...eventMap.values()], reports, controlChanges, regionChanges };
};

const recordRoleFor = (unit, activeEngagements) => {
  const id = clean(unit?.committedTo);
  if (!id) return "reserve";
  const record = activeEngagements.get(id);
  const member = record?.members?.find((entry) => entry.unitId === unit.id);
  return member?.role || "engaged";
};
