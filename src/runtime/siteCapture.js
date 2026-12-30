/*! Open Megalomania — fork: site and key-settlement capture jobs, 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// Stage 3 capture rules (spec revision 5, §10.2). A land manoeuvre formation
// covers a hostile site inside its ground zone of control. An explicit Capture
// order marches it to the ring and pins it; a stationary formation at war also
// starts an automatic job on an undefended site it covers. Progress is measured
// in elapsed hours: 2 days (48 h) while the site is undefended, 3 days (72 h)
// once a garrison contests (an explicit assault neutralises it) or a defender's
// zone covers the site. An opposing manoeuvre zone pauses the job ("denial"), a
// garrison pauses an automatic job ("garrison"), and an active engagement whose
// battle zone covers the site pauses it ("battlefield"). Losing coverage cancels
// it. Completion goes through regionControl.applyCaptureControl.
//
// Pure: the engine passes its working units/orders/engagements and receives the
// next job list, events and control changes; nothing here mutates the input
// world or uses the clock.

import { mapKm, worldMeasureOf } from "../../server/mapDistance.js";
import { maneuverClassOf, zocRadiusKm } from "./unitEchelons.js";
import {
  applyCaptureControl,
  areFriendlyOwners,
  areHostileOwners,
  capturableSites,
  findCapturableSite,
  keySettlementList,
} from "./regionControl.js";

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const finiteNum = (value) => (
  value !== null
  && value !== undefined
  && value !== ""
  && typeof value !== "boolean"
  && Number.isFinite(Number(value))
);
const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const round2 = (value) => Math.round(Number(value) * 100) / 100;
const slug = (value) => fold(value).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "x";

export const CAPTURE_CONSTANTS = Object.freeze({
  NORMAL_HOURS: 72,
  UNDEFENDED_HOURS: 48,
  GARRISON_HOURS: 72,
  GARRISON_SITE_KM: 10,
  MAX_JOBS: 200,
  PAUSE_REASONS: Object.freeze(["denial", "garrison", "battlefield"]),
});

export const CAPTURE_EVENT_CODES = Object.freeze({
  START: "OP_CAPTURE_START",
  PAUSED: "OP_CAPTURE_PAUSED",
  RESUMED: "OP_CAPTURE_RESUMED",
  COMPLETE: "OP_CAPTURE_COMPLETE",
  CANCELLED: "OP_CAPTURE_CANCELLED",
  GARRISON_NEUTRALISED: "OP_GARRISON_NEUTRALISED",
  REGION_CONTESTED: "OP_REGION_CONTESTED",
  CONTROL_CHANGED: "OP_CONTROL_CHANGED",
});

// ---- jobs -----------------------------------------------------------------------

export const captureJobId = (targetId, unitId) => `cap-${slug(targetId)}-${slug(unitId)}`.slice(0, 160);

// Normalise `world.siteCaptures` into a fresh, deterministic list. Keeps only
// well-formed jobs; bounds the list; defaults every documented field.
export const normalizeSiteCaptures = (raw) => {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  const seen = new Set();
  for (const entry of list) {
    if (!isPlainObject(entry)) continue;
    const targetId = clean(entry.targetId || entry.siteId || entry.keySettlementId || "");
    const byUnitId = clean(entry.byUnitId || entry.unitId || "");
    const captor = clean(entry.captor || entry.ownerCode || "");
    if (!targetId || !byUnitId || !captor) continue;
    const id = clean(entry.id) || captureJobId(targetId, byUnitId);
    if (seen.has(id)) continue;
    seen.add(id);
    const targetKind = fold(entry.targetKind) === "key" ? "key" : "site";
    const pausedRaw = fold(entry.paused);
    const paused = CAPTURE_CONSTANTS.PAUSE_REASONS.includes(pausedRaw) ? pausedRaw : "";
    out.push({
      id,
      targetId,
      targetKind,
      siteKind: clean(entry.siteKind) || (targetKind === "key" ? "city" : "economy"),
      siteName: clean(entry.siteName || entry.targetLabel || entry.targetId || ""),
      regionId: clean(entry.regionId || ""),
      lng: finiteNum(entry.lng) ? Number(entry.lng) : 0,
      lat: finiteNum(entry.lat) ? Number(entry.lat) : 0,
      captor,
      byUnitId,
      explicit: entry.explicit === true,
      startedAt: clean(entry.startedAt || ""),
      startedRound: finiteNum(entry.startedRound) ? Math.max(0, Math.trunc(Number(entry.startedRound))) : 0,
      progressHours: finiteNum(entry.progressHours) ? Math.max(0, round2(Number(entry.progressHours))) : 0,
      requiredHours: Number(entry.requiredHours) === 72 || paused ? 72 : CAPTURE_CONSTANTS.UNDEFENDED_HOURS,
      paused,
      pausedBy: [...new Set((Array.isArray(entry.pausedBy) ? entry.pausedBy : []).map((value) => clean(value)).filter(Boolean))].slice(0, 24),
      lastDate: clean(entry.lastDate || ""),
      lastRound: finiteNum(entry.lastRound) ? Math.max(0, Math.trunc(Number(entry.lastRound))) : 0,
      lastEventDate: clean(entry.lastEventDate || ""),
    });
    if (out.length >= CAPTURE_CONSTANTS.MAX_JOBS) break;
  }
  out.sort((a, b) => a.id.localeCompare(b.id, "en"));
  return out;
};

// ---- unit predicates ------------------------------------------------------------

const isLive = (unit) => Boolean(unit) && !["defeated", "pending"].includes(fold(unit.status)) && Number(unit.strength ?? 100) > 0;
const isManeuver = (unit) => {
  if (!unit || ["naval", "air", "garrison"].includes(fold(unit.type))) return false;
  const cls = maneuverClassOf(unit);
  return cls === "infantry" || cls === "irregular" || cls === "armour" || cls === "mechanized";
};
const isGarrison = (unit) => Boolean(unit) && (fold(unit.type) === "garrison" || maneuverClassOf(unit) === "garrison");
const isWithdrawing = (unit) => fold(unit?.status) === "withdrawing" || fold(unit?.posture) === "withdrawing";
const isRouted = (unit) => fold(unit?.status) === "routed" || fold(unit?.posture) === "routed";
const readinessOf = (unit) => {
  const value = Number(unit?.readiness);
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 100;
};
const isIneffective = (unit) => readinessOf(unit) <= 60;

export const siteHostileTo = (world, captor, site) => {
  if (!site) return false;
  const holder = clean(site.controller) || clean(site.ownerCode);
  if (!holder || fold(holder) === fold(captor)) return false;
  if (areFriendlyOwners(world, captor, holder)) return false;
  return areHostileOwners(world, captor, holder);
};

// Whether a unit's own ground zone covers the site (the covering rule).
export const unitCoversSite = (unit, site, measure, world = null) => {
  if (!unit || !site || !isLive(unit) || !isManeuver(unit)) return false;
  if (isWithdrawing(unit) || isRouted(unit)) return false;
  const zoc = zocRadiusKm(unit);
  if (!(zoc > 0)) return false;
  if (!finiteNum(unit.lng) || !finiteNum(unit.lat)) return false;
  const mapMeasure = measure || worldMeasureOf(world);
  return mapKm(mapMeasure, Number(unit.lng), Number(unit.lat), Number(site.lng), Number(site.lat)) <= zoc + 1e-6;
};

const orderKind = (order) => fold(order?.kind ?? "");
const orderIsMovement = (order) => ["move", "attack", "withdraw", "patrol", "support"].includes(orderKind(order));

// An opposed garrison at the site: a live hostile garrison within
// GARRISON_SITE_KM of the site coordinates. Garrisons project no zone; they
// contest the site itself.
export const garrisonAtSite = (world, units, site, captor) => {
  const mapMeasure = worldMeasureOf(world);
  return (Array.isArray(units) ? units : []).filter((unit) => {
    if (!unit || !isLive(unit) || !isGarrison(unit)) return false;
    if (fold(unit.ownerCode) === fold(captor)) return false;
    if (!areHostileOwners(world, captor, unit.ownerCode)) return false;
    if (!finiteNum(unit.lng) || !finiteNum(unit.lat)) return false;
    return mapKm(mapMeasure, Number(unit.lng), Number(unit.lat), Number(site.lng), Number(site.lat)) <= CAPTURE_CONSTANTS.GARRISON_SITE_KM + 1e-6;
  });
};

// Opposing land manoeuvre formations whose zone covers the site. Any order and
// any posture except routed/withdrawing counts; a withdrawing formation projects
// no zone (spec §5.1).
export const deniersAtSite = (world, units, site, captor, { isRoutedNow = isRouted } = {}) => {
  const mapMeasure = worldMeasureOf(world);
  return (Array.isArray(units) ? units : []).filter((unit) => {
    if (!unit || !isLive(unit) || !isManeuver(unit)) return false;
    if (fold(unit.ownerCode) === fold(captor)) return false;
    if (!areHostileOwners(world, captor, unit.ownerCode)) return false;
    if (isWithdrawing(unit) || isRoutedNow(unit)) return false;
    const zoc = zocRadiusKm(unit);
    if (!(zoc > 0)) return false;
    if (!finiteNum(unit.lng) || !finiteNum(unit.lat)) return false;
    return mapKm(mapMeasure, Number(unit.lng), Number(unit.lat), Number(site.lng), Number(site.lat)) <= zoc + 1e-6;
  });
};

const engagementCenter = (record) => {
  const contact = record?.contact;
  if (!isPlainObject(contact) || !finiteNum(contact.lng) || !finiteNum(contact.lat)) return null;
  return { lng: Number(contact.lng), lat: Number(contact.lat) };
};

// Active engagements whose battle zone covers the site (union of the engaged
// units' zones + buffer, stored as `contact` + `zoneRadiusKm`).
export const battlefieldsCovering = (world, engagements, site) => {
  const mapMeasure = worldMeasureOf(world);
  const out = [];
  const list = engagements instanceof Map ? [...engagements.values()] : Array.isArray(engagements) ? engagements : [];
  for (const record of list) {
    if (!record || fold(record.status) !== "active") continue;
    const center = engagementCenter(record);
    const radius = Number(record.zoneRadiusKm);
    if (!center || !Number.isFinite(radius) || radius <= 0) continue;
    if (mapKm(mapMeasure, center.lng, center.lat, Number(site.lng), Number(site.lat)) <= radius + 1e-6) {
      out.push(clean(record.id) || "engagement");
    }
  }
  return out;
};

// Whether a site lies in any active engagement's battle zone right now. Used by
// the order layer to refuse a Capture issued inside a battle.
export const siteInBattlefield = (world, targetIdOrSite, engagements = null) => {
  const site = targetIdOrSite && typeof targetIdOrSite === "object"
    ? targetIdOrSite
    : findCapturableSite(world, targetIdOrSite);
  if (!site) return false;
  const list = engagements ?? (Array.isArray(world?.engagements) ? world.engagements : []);
  return battlefieldsCovering(world, list, site).length > 0;
};

// Deterministic ordering of candidate sites for automatic coverage: nearest
// first, then key settlements before ordinary sites, then id.
export const captureTargetsInZoc = (world, unit) => {
  if (!unit || !isManeuver(unit) || !finiteNum(unit.lng) || !finiteNum(unit.lat)) return [];
  const mapMeasure = worldMeasureOf(world);
  const zoc = zocRadiusKm(unit);
  if (!(zoc > 0)) return [];
  return capturableSites(world)
    .map((site) => ({
      site,
      distanceKm: mapKm(mapMeasure, Number(unit.lng), Number(unit.lat), Number(site.lng), Number(site.lat)),
    }))
    .filter((entry) => Number.isFinite(entry.distanceKm) && entry.distanceKm <= zoc + 1e-6)
    .sort((left, right) => (left.distanceKm - right.distanceKm)
      || (Number(right.site.targetKind === "key") - Number(left.site.targetKind === "key"))
      || left.site.targetId.localeCompare(right.site.targetId, "en"))
    .map((entry) => entry.site);
};

// ---- event helpers --------------------------------------------------------------

const addCaptureEvent = (addEvent, key, fields) => {
  if (typeof addEvent !== "function") return;
  addEvent(key, {
    tags: ["Military"],
    importance: fields.importance === "major" ? "major" : "minor",
    ...fields,
  });
};

const keyHolderSummary = (world, regionChange) => {
  const holders = isPlainObject(regionChange?.keyHolders) ? regionChange.keyHolders : {};
  const keys = keySettlementList(world).filter((key) => fold(key.regionId) === fold(regionChange?.regionId));
  const parts = [];
  for (const key of keys) {
    const holder = clean(holders[key.id]) || clean(key.controller) || "unheld";
    parts.push(`${key.name} — ${holder}`);
  }
  return parts.join("; ");
};

const emitControlEvents = (addEvent, world, change) => {
  const regionChange = change?.regionChange;
  if (!regionChange) return;
  const regionId = clean(regionChange.regionId);
  const siteName = clean(change.siteName);
  const sovereignty = clean(regionChange.sovereignty);
  if (regionChange.toContested) {
    const summary = keyHolderSummary(world, regionChange) || siteName;
    addCaptureEvent(addEvent, `region-contested-${regionId}`, {
      code: CAPTURE_EVENT_CODES.REGION_CONTESTED,
      title: `${regionId} contested`,
      description: `${regionId} is contested: ${summary}. Each side keeps the key settlements and sites it holds; region-level administration is suspended. Sovereignty remains with ${sovereignty || "the recognised owner"}.`,
      importance: "major",
      siteId: clean(change.targetId),
      regionId,
      captor: clean(change.captor),
    });
    return;
  }
  const controller = clean(regionChange.toController);
  if (controller && (!fold(regionChange.fromController) || fold(regionChange.fromController) !== fold(controller) || regionChange.fromContested)) {
    const sovereignNote = sovereignty && fold(sovereignty) !== fold(controller)
      ? ` Sovereignty remains with ${sovereignty}.`
      : "";
    addCaptureEvent(addEvent, `region-control-${regionId}-${slug(controller)}`, {
      code: CAPTURE_EVENT_CODES.CONTROL_CHANGED,
      title: `${controller} controls ${regionId}`,
      description: `${controller} now holds every key settlement in ${regionId} and administers the region. All sites in the region follow ${controller}; its facilities, revenues, manpower and supply follow control.${sovereignNote}`,
      importance: "major",
      siteId: clean(change.targetId),
      regionId,
      captor: controller,
    });
  }
};

// ---- the per-micro-step capture phase -------------------------------------------

// Advance every capture job by one micro-step. The engine calls this after
// movement/contact/attrition for the step, with its mutable working units and
// the current active-engagement map.
//
// ctx = {
//   world, setWorld(next), addEvent(key, fields),
//   units, jobs, orderOf(unit), clearOrder(unit),
//   activeEngagements (Map|array), rout: Set(unitId) / isRoutedNow(unit),
//   date, round, dt, monthDay?,
//   controlChanges: [], regionChanges: [],
// }
// Returns { jobs, changed, controlChanges, regionChanges, neutralised: [] }.
export const stepSiteCaptures = (ctx) => {
  const base = isPlainObject(ctx?.world) ? ctx.world : {};
  let world = base;
  const setWorld = (next) => {
    if (next && typeof next === "object") {
      world = next;
      ctx.setWorld?.(next);
    }
  };
  const units = Array.isArray(ctx?.units) ? ctx.units : [];
  const unitById = new Map(units.map((unit) => [clean(unit.id), unit]));
  const orderOf = typeof ctx?.orderOf === "function" ? ctx.orderOf : () => null;
  const clearOrder = typeof ctx?.clearOrder === "function" ? ctx.clearOrder : () => {};
  const isRoutedNow = (unit) => Boolean(ctx?.routed?.has?.(clean(unit.id))) || fold(unit?.status) === "routed" || fold(unit?.posture) === "routed";
  const isWithdrawingNow = (unit) => isWithdrawing(unit) || orderKind(orderOf(unit)) === "withdraw";
  const dt = Math.max(0, Number(ctx?.dt) || 0);
  const date = clean(ctx?.date);
  const round = Math.max(0, Math.trunc(Number(ctx?.round) || 0));
  const addEvent = ctx?.addEvent;
  const controlChanges = Array.isArray(ctx.controlChanges) ? ctx.controlChanges : [];
  const regionChanges = Array.isArray(ctx.regionChanges) ? ctx.regionChanges : [];
  const neutralised = [];
  const mapMeasure = worldMeasureOf(world);
  const activeEngagements = ctx?.activeEngagements;

  let jobs = normalizeSiteCaptures(ctx?.jobs);
  if (dt <= 0) return { jobs, changed: false, controlChanges, regionChanges, neutralised };
  let changed = jobs.length > 0;

  const cancelJob = (job, reason, { silent = false } = {}) => {
    changed = true;
    const unit = unitById.get(clean(job.byUnitId));
    if (unit) {
      const order = orderOf(unit);
      if (orderKind(order) === "capture" && clean(order?.targetId) === clean(job.targetId)) {
        clearOrder(unit);
        if (["capturing", "moving"].includes(fold(unit.status))) {
          unit.status = "idle";
          unit.posture = "holding";
        }
        delete unit.orderId;
      }
    }
    if (!silent || job.explicit || job.progressHours > 0) {
      addCaptureEvent(addEvent, `capture-cancel-${job.id}`, {
        code: CAPTURE_EVENT_CODES.CANCELLED,
        title: `Capture of ${job.siteName || job.targetId} called off`,
        description: `${job.captor}'s capture of ${job.siteName || job.targetId} did not go on: ${reason}.`,
        siteId: job.targetId,
        regionId: job.regionId,
        captor: job.captor,
        unitIds: [job.byUnitId],
      });
    }
  };

  const covers = (unit, site) => unitCoversSite(unit, site, mapMeasure, world);
  const jobOrderOk = (job, unit) => {
    if (!job.explicit) return true;
    const order = orderOf(unit);
    return orderKind(order) === "capture" && clean(order?.targetId) === clean(job.targetId);
  };
  const stationaryForJob = (job, unit, order) => {
    if (isWithdrawingNow(unit) || isRoutedNow(unit)) return false;
    if (orderKind(order) === "move" || orderKind(order) === "attack" || orderKind(order) === "withdraw" || orderKind(order) === "support" || orderKind(order) === "patrol") return false;
    if (fold(unit.status) === "moving") return false;
    if (job.explicit) return orderKind(order) === "capture" && clean(order?.targetId) === clean(job.targetId);
    return !order;
  };

  // 1. Validate existing jobs; drop the ones whose formation left, lost its
  // order, became ineffective or no longer covers the site.
  let activeJobs = [];
  for (const job of jobs) {
    const unit = unitById.get(clean(job.byUnitId));
    const site = findCapturableSite(world, job.targetId);
    const order = unit ? orderOf(unit) : null;
    let reason = "";
    if (!site) reason = "the place is gone";
    else if (!unit || !isLive(unit)) reason = "the formation is gone";
    else if (isIneffective(unit)) reason = "the formation is combat ineffective";
    else if (isWithdrawingNow(unit)) reason = "the formation is withdrawing";
    else if (isRoutedNow(unit)) reason = "the formation is routing";
    else if (!jobOrderOk(job, unit)) reason = "the order was replaced";
    else if (!siteHostileTo(world, job.captor, site)) reason = "the place is no longer hostile";
    else if (!covers(unit, site)) reason = "the formation left the site's ring";
    else if (!stationaryForJob(job, unit, order)) reason = "the formation is on the move";
    if (reason) {
      cancelJob(job, reason);
      continue;
    }
    activeJobs.push(job);
  }

  // 2. Explicit jobs: a capture order that has reached its own ring starts the
  // timer (0 / 2 days), pinned in place. A unit still marching has no job yet.
  for (const unit of units) {
    if (!isLive(unit) || !isManeuver(unit)) continue;
    const order = orderOf(unit);
    if (orderKind(order) !== "capture") continue;
    if (activeJobs.some((job) => clean(job.byUnitId) === clean(unit.id))) continue;
    if (isIneffective(unit) || isWithdrawingNow(unit) || isRoutedNow(unit)) continue;
    const site = findCapturableSite(world, order.targetId);
    if (!site || !siteHostileTo(world, unit.ownerCode, site)) continue;
    if (!covers(unit, site)) continue;
    if (fold(unit.status) === "moving") continue;
    const job = normalizeSiteCaptures([{
      id: captureJobId(site.targetId, unit.id),
      targetId: site.targetId,
      targetKind: site.targetKind,
      siteKind: site.siteKind,
      siteName: site.name,
      regionId: site.regionId,
      lng: Number(unit.lng),
      lat: Number(unit.lat),
      captor: clean(unit.ownerCode),
      byUnitId: clean(unit.id),
      explicit: true,
      startedAt: date,
      startedRound: round,
      progressHours: 0,
      requiredHours: CAPTURE_CONSTANTS.UNDEFENDED_HOURS,
      paused: "",
      pausedBy: [],
      lastDate: date,
      lastRound: round,
      lastEventDate: date,
    }])[0];
    if (!job) continue;
    activeJobs.push(job);
    changed = true;
    addCaptureEvent(addEvent, `capture-start-${job.id}`, {
      code: CAPTURE_EVENT_CODES.START,
      title: `Capture of ${site.name} begins — ${job.captor}`,
      description: `${clean(unit.name) || job.captor} is in position around ${site.name} and assaulting it. Progress is 0 / 2 days unless the site is held by a garrison or a defender's zone reaches it.`,
      siteId: site.targetId,
      regionId: site.regionId,
      captor: job.captor,
      unitIds: [job.byUnitId],
    });
  }

  // 3. Automatic coverage: a stationary, non-engaged, effective formation at war
  // starts one job on the nearest hostile site it covers that is undefended (no
  // garrison, no opposing manoeuvre zone, no battle zone) and not already being
  // captured by a friend. Never more than one job per formation.
  const anyWar = Array.isArray(world?.wars) && world.wars.some((war) => fold(war?.status) === "active");
  if (anyWar) {
    const candidates = units.filter((unit) => {
      if (!isLive(unit) || !isManeuver(unit) || isIneffective(unit) || isWithdrawingNow(unit) || isRoutedNow(unit)) return false;
      if (orderOf(unit)) return false;
      if (["moving", "withdrawing", "routed", "engaged", "capturing", "defeated", "pending"].includes(fold(unit.status))) return false;
      if (clean(unit.committedTo)) return false;
      return true;
    });
    if (candidates.length) {
      let sites = null;
      const siteList = () => {
        if (!sites) sites = capturableSites(world);
        return sites;
      };
      for (const unit of candidates) {
        if (activeJobs.some((job) => clean(job.byUnitId) === clean(unit.id))) continue;
        const zoc = zocRadiusKm(unit);
        if (!(zoc > 0) || !finiteNum(unit.lng) || !finiteNum(unit.lat)) continue;
        const sorted = siteList()
          .filter((site) => siteHostileTo(world, unit.ownerCode, site))
          .map((site) => ({ site, distanceKm: mapKm(mapMeasure, Number(unit.lng), Number(unit.lat), Number(site.lng), Number(site.lat)) }))
          .filter((entry) => Number.isFinite(entry.distanceKm) && entry.distanceKm <= zoc + 1e-6)
          .sort((left, right) => (left.distanceKm - right.distanceKm)
            || (Number(right.site.targetKind === "key") - Number(left.site.targetKind === "key"))
            || left.site.targetId.localeCompare(right.site.targetId, "en"));
        let chosen = null;
        for (const { site } of sorted) {
          if (activeJobs.some((job) => clean(job.targetId) === clean(site.targetId) && areFriendlyOwners(world, job.captor, unit.ownerCode))) continue;
          if (garrisonAtSite(world, units, site, unit.ownerCode).length) continue;
          if (deniersAtSite(world, units, site, unit.ownerCode, { isRoutedNow }).length) continue;
          if (battlefieldsCovering(world, activeEngagements, site).length) continue;
          chosen = site;
          break;
        }
        if (!chosen) continue;
        const job = normalizeSiteCaptures([{
          id: captureJobId(chosen.targetId, unit.id),
          targetId: chosen.targetId,
          targetKind: chosen.targetKind,
          siteKind: chosen.siteKind,
          siteName: chosen.name,
          regionId: chosen.regionId,
          lng: Number(unit.lng),
          lat: Number(unit.lat),
          captor: clean(unit.ownerCode),
          byUnitId: clean(unit.id),
          explicit: false,
          startedAt: date,
          startedRound: round,
          progressHours: 0,
          requiredHours: CAPTURE_CONSTANTS.UNDEFENDED_HOURS,
          paused: "",
          pausedBy: [],
          lastDate: date,
          lastRound: round,
          lastEventDate: date,
        }])[0];
        if (!job) continue;
        activeJobs.push(job);
        changed = true;
        addCaptureEvent(addEvent, `capture-start-${job.id}`, {
          code: CAPTURE_EVENT_CODES.START,
          title: `Capture of ${chosen.name} begins — ${job.captor}`,
          description: `${clean(unit.name) || job.captor} holds its ground around ${chosen.name}; the undefended site will fall in 2 days unless a garrison or an enemy zone contests it.`,
          siteId: chosen.targetId,
          regionId: chosen.regionId,
          captor: job.captor,
          unitIds: [job.byUnitId],
        });
      }
    }
  }

  // 4. Progress every active job by this micro-step's elapsed time.
  const nextJobs = [];
  for (const job of activeJobs) {
    const unit = unitById.get(clean(job.byUnitId));
    const site = findCapturableSite(world, job.targetId);
    if (!unit || !site) { cancelJob(job, "the place is gone"); continue; }
    const garrison = garrisonAtSite(world, units, site, job.captor);
    const denial = deniersAtSite(world, units, site, job.captor, { isRoutedNow });
    const battlefield = battlefieldsCovering(world, activeEngagements, site);
    let paused = "";
    let pausedBy = [];
    if (battlefield.length) {
      paused = "battlefield";
      pausedBy = battlefield;
    } else if (denial.length) {
      paused = "denial";
      pausedBy = denial.map((entry) => clean(entry.id));
    } else if (garrison.length && !job.explicit) {
      paused = "garrison";
      pausedBy = garrison.map((entry) => clean(entry.id));
    }
    const previousPaused = clean(job.paused);
    // The timer a player sees: 2 days while the site is undefended; 3 days
    // once a garrison contests (explicit assault) or while a pause applies.
    job.requiredHours = paused || garrison.length ? CAPTURE_CONSTANTS.NORMAL_HOURS : CAPTURE_CONSTANTS.UNDEFENDED_HOURS;
    if (paused !== previousPaused) {
      if (paused) {
        const why = paused === "battlefield"
          ? "an active battle covers the site"
          : paused === "denial"
            ? `an enemy formation's zone of control covers the site (${denial.map((entry) => clean(entry.name) || clean(entry.id)).slice(0, 3).join(", ")})`
            : "a garrison holds the site and must be assaulted with an explicit Capture order";
        addCaptureEvent(addEvent, `capture-pause-${job.id}-${paused}`, {
          code: CAPTURE_EVENT_CODES.PAUSED,
          title: `Capture of ${site.name} paused`,
          description: `${job.captor}'s capture of ${site.name} is paused at ${job.progressHours.toFixed(1)} h: ${why}. Progress is kept and resumes when the site is clear.`,
          siteId: job.targetId,
          regionId: job.regionId,
          captor: job.captor,
          unitIds: [job.byUnitId],
        });
      } else if (previousPaused) {
        addCaptureEvent(addEvent, `capture-resume-${job.id}-${slug(previousPaused)}`, {
          code: CAPTURE_EVENT_CODES.RESUMED,
          title: `Capture of ${site.name} resumes`,
          description: `${job.captor}'s capture of ${site.name} resumes from ${job.progressHours.toFixed(1)} h.`,
          siteId: job.targetId,
          regionId: job.regionId,
          captor: job.captor,
          unitIds: [job.byUnitId],
        });
      }
      job.paused = paused;
      job.pausedBy = [...new Set(pausedBy)].slice(0, 24);
      job.lastEventDate = date;
    } else if (paused && pausedBy.length) {
      job.pausedBy = [...new Set(pausedBy)].slice(0, 24);
    }

    if (paused) {
      job.lastDate = date;
      job.lastRound = round;
      nextJobs.push(job);
      continue;
    }

    const requiredHours = garrison.length ? CAPTURE_CONSTANTS.GARRISON_HOURS : CAPTURE_CONSTANTS.UNDEFENDED_HOURS;
    job.progressHours = round2(job.progressHours + dt * 24);
    job.lastDate = date;
    job.lastRound = round;
    if (job.progressHours + 1e-9 < requiredHours) {
      nextJobs.push(job);
      continue;
    }

    // Completion: control changes hands; a garrison on an explicit assault is
    // neutralised; the formation returns to idle/holding and the order ends.
    const result = applyCaptureControl(world, {
      targetId: job.targetId,
      captor: job.captor,
      byUnitId: job.byUnitId,
      date,
      round,
      neutraliseGarrisonIds: garrison.map((entry) => clean(entry.id)),
    });
    if (!result.change) {
      cancelJob(job, "the place could not be taken");
      continue;
    }
    setWorld(result.world);
    changed = true;
    controlChanges.push(result.change);
    if (result.change.regionChange) regionChanges.push(result.change.regionChange);

    for (const garrisonUnit of garrison) {
      garrisonUnit.strength = 0;
      garrisonUnit.status = "defeated";
      garrisonUnit.posture = "";
      delete garrisonUnit.committedTo;
      garrisonUnit.orderId = "";
      clearOrder(garrisonUnit);
      neutralised.push(clean(garrisonUnit.id));
      addCaptureEvent(addEvent, `garrison-neutral-${job.targetId}-${garrisonUnit.id}`, {
        code: CAPTURE_EVENT_CODES.GARRISON_NEUTRALISED,
        title: `Garrison neutralised at ${site.name}`,
        description: `${clean(garrisonUnit.name) || "The garrison"} at ${site.name} was neutralised in the assault and ${job.captor} took the site.`,
        siteId: job.targetId,
        regionId: job.regionId,
        captor: job.captor,
        unitIds: [job.byUnitId, clean(garrisonUnit.id)],
      });
    }

    const regionChange = result.change.regionChange;
    let outcome = "";
    if (regionChange) {
      if (regionChange.toContested) outcome = ` ${regionChange.regionId} is now contested: each side keeps the key settlements and sites it holds.`;
      else if (regionChange.toController) outcome = ` ${job.captor} now controls ${regionChange.regionId}.`;
      if (regionChange.sovereignty && fold(regionChange.sovereignty) !== fold(job.captor)) outcome += ` Sovereignty remains with ${regionChange.sovereignty}.`;
    } else if (job.targetKind === "key") {
      outcome = ` ${job.captor} now holds ${site.name}.`;
    } else {
      outcome = ` ${job.captor} now operates ${site.name} for its own supply, facilities and revenues.`;
    }
    addCaptureEvent(addEvent, `capture-complete-${job.targetId}`, {
      code: CAPTURE_EVENT_CODES.COMPLETE,
      title: `${job.captor} captures ${site.name}`,
      description: `${job.captor} took ${site.name} after ${(job.progressHours / 24).toFixed(2)} days (${job.progressHours.toFixed(1)} h).${outcome}`,
      importance: "major",
      siteId: job.targetId,
      regionId: job.regionId,
      captor: job.captor,
      unitIds: [job.byUnitId],
    });
    emitControlEvents(addEvent, world, result.change);

    // The covering formation stays where it is, released from the order.
    const order = orderOf(unit);
    if (job.explicit && orderKind(order) === "capture" && clean(order?.targetId) === clean(job.targetId)) {
      clearOrder(unit);
    }
    if (unit && !clean(unit.committedTo) && fold(unit.status) !== "engaged") {
      unit.status = "idle";
      unit.posture = "holding";
    }
    if (unit) delete unit.orderId;
  }

  return { jobs: nextJobs, changed, controlChanges, regionChanges, neutralised };
};

// After the supply tick: a formation that has become combat ineffective (or
// gone) loses its capture job and its explicit Capture order; the timeline gets
// one cancel event. Pure; returns { world, events, cancelled }.
export const cancelIneffectiveCaptureJobs = (world, { date = "", round = 0 } = {}) => {
  const base = isPlainObject(world) ? world : {};
  const jobs = normalizeSiteCaptures(base.siteCaptures);
  if (!jobs.length) return { world: base, events: [], cancelled: [] };
  const units = Array.isArray(base.units) ? base.units : [];
  const unitById = new Map(units.map((unit) => [clean(unit.id), unit]));
  const stamp = clean(date);
  const dateCompact = stamp.replace(/[^0-9]/g, "") || "00000000";
  const roundNumber = Math.max(0, Math.trunc(Number(round) || 0));
  const events = [];
  const cancelled = [];
  const cancelledUnits = new Map();
  const keptJobs = [];
  for (const job of jobs) {
    const unit = unitById.get(clean(job.byUnitId));
    const ineffective = unit && isIneffective(unit);
    const gone = !unit || !isLive(unit);
    if (!ineffective && !gone) {
      keptJobs.push(job);
      continue;
    }
    cancelled.push(job.id);
    if (unit) {
      cancelledUnits.set(clean(unit.id), { job, unit });
      if (unit.status === "capturing" || unit.status === "moving") {
        unit.status = "idle";
        unit.posture = "holding";
      }
      delete unit.orderId;
    }
    if (ineffective) {
      events.push({
        id: `engine-op-${dateCompact}-capture-cancelled-${slug(job.id)}`.slice(0, 160),
        date: stamp,
        title: `Capture of ${job.siteName || job.targetId} called off — ${clean(unit.name) || job.captor} is combat ineffective`,
        description: `${clean(unit.name) || job.captor} is combat ineffective (readiness ${round2(readinessOf(unit))}%). Its capture of ${job.siteName || job.targetId} was called off at ${job.progressHours.toFixed(1)} h.`,
        source: "engine",
        kind: "engine",
        tags: ["Military"],
        importance: "minor",
        notable: false,
        playerRelated: false,
        code: CAPTURE_EVENT_CODES.CANCELLED,
        siteId: job.targetId,
        regionId: job.regionId,
        captor: job.captor,
        unitIds: [job.byUnitId],
        round: roundNumber,
      });
    }
  }
  if (!cancelled.length) return { world: base, events: [], cancelled: [] };
  const pending = (Array.isArray(base.pendingUnitOrders) ? base.pendingUnitOrders : []).filter((order) => {
    if (orderKind(order) !== "capture") return true;
    const cancelledUnit = cancelledUnits.get(clean(order.unitId));
    return !(cancelledUnit && clean(order.targetId) === clean(cancelledUnit.job.targetId));
  });
  const nextWorld = {
    ...base,
    siteCaptures: keptJobs,
    pendingUnitOrders: pending,
    units: units.map((unit) => (unit && cancelledUnits.has(clean(unit.id)) ? { ...unit } : unit)),
  };
  return { world: nextWorld, events, cancelled };
};
