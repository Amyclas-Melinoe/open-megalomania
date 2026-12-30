/*! Open Megalomania — fork: key settlements, capturable sites and operational region control, 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// Stage 3 (spec revision 5, §10): de-facto control of key settlements and regions,
// separate from sovereignty. A key settlement is held by its `controller`; a region
// is controlled when every key in it is held by polities on the same side, and
// contested when its keys are split. Capturing changes control, never the nominal
// owner (`ownerCode` / `regionSovereigntyOverrides`).
//
// Pure and bare-Node safe: no React, no game state, no I/O, no clock, no randomness.
// Every function takes a world and returns a new world (or a derived value); the
// input is never mutated.

import { mapKm, worldMeasureOf } from "../../server/mapDistance.js";

// ---- small shared helpers ----------------------------------------------------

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
const slug = (value) => fold(value).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "x";
const samePolity = (a, b) => {
  const left = fold(a);
  const right = fold(b);
  return Boolean(left) && left === right;
};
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
const mapHas = (object, key) => mapLookup(object, key) !== undefined;
const cloneMap = (value) => (isPlainObject(value) ? { ...value } : {});

// ---- sides, friends and hostility ---------------------------------------------
// Mirrors the order layer's rule (unitMapOrders.areFriendly): same owner, two
// polities on the same side of an active war, or two parties to an active
// alliance/military-access agreement. Kept here so region control has no import
// cycle with unitMapOrders (which imports this module for capture targets).

const ACTIVE_WAR_STATUSES = new Set(["active"]);
const FRIENDLY_AGREEMENT_TYPES = new Set(["alliance", "mutual_defense", "military_cooperation", "military_access", "guarantee"]);
const warIsActive = (war) => Boolean(war) && typeof war === "object" && ACTIVE_WAR_STATUSES.has(fold(war.status));
const sideHas = (side, owner) => Array.isArray(side) && side.some((name) => fold(name) === fold(owner));

export const areFriendlyOwners = (world, ownerA, ownerB) => {
  if (!clean(ownerA) || !clean(ownerB)) return false;
  if (samePolity(ownerA, ownerB)) return true;
  for (const war of Array.isArray(world?.wars) ? world.wars : []) {
    if (!warIsActive(war)) continue;
    if ((sideHas(war.sideA, ownerA) && sideHas(war.sideA, ownerB))
      || (sideHas(war.sideB, ownerA) && sideHas(war.sideB, ownerB))) return true;
  }
  for (const agreement of Array.isArray(world?.agreements) ? world.agreements : []) {
    if (fold(agreement?.status) !== "active") continue;
    if (!FRIENDLY_AGREEMENT_TYPES.has(fold(agreement?.type))) continue;
    if (sideHas(agreement.parties, ownerA) && sideHas(agreement.parties, ownerB)) return true;
  }
  return false;
};

// Active war in which the two owners are on opposite sides, or null. Friends
// are never hostile even when a contradictory war record names them opposite.
export const warBetweenOwners = (world, ownerA, ownerB) => {
  if (!clean(ownerA) || !clean(ownerB) || samePolity(ownerA, ownerB)) return null;
  if (areFriendlyOwners(world, ownerA, ownerB)) return null;
  for (const war of Array.isArray(world?.wars) ? world.wars : []) {
    if (!warIsActive(war)) continue;
    if ((sideHas(war.sideA, ownerA) && sideHas(war.sideB, ownerB))
      || (sideHas(war.sideB, ownerA) && sideHas(war.sideA, ownerB))) return war;
  }
  return null;
};

export const areHostileOwners = (world, ownerA, ownerB) => Boolean(warBetweenOwners(world, ownerA, ownerB));

// ---- key settlements ----------------------------------------------------------

// Normalise `world.keySettlements` into `{ [regionId]: [entry, ...] }`.
// Accepts the canonical object-of-arrays and a flat array of entries. Every
// entry gains the documented defaults; nothing is shared with the input.
// `controller`, `controllerSince` and `capturedBy` survive Stage 3 captures.
export const normalizeKeySettlements = (raw) => {
  const groups = new Map();
  const push = (entry, fallbackRegion) => {
    if (!isPlainObject(entry)) return;
    const name = clean(entry.name || entry.city || entry.label || entry.id || "");
    const regionId = clean(entry.regionId || entry.region || fallbackRegion || "");
    const id = clean(entry.id) || `key-${slug(name || regionId || "settlement")}`;
    const normalized = {
      id,
      name: name || id,
      regionId,
      kind: clean(entry.kind) || "city",
      city: clean(entry.city) || name || id,
      lng: finiteNum(entry.lng) ? Number(entry.lng) : 0,
      lat: finiteNum(entry.lat) ? Number(entry.lat) : 0,
      population: finiteNum(entry.population) ? Math.max(0, Number(entry.population)) : 0,
      administrative: entry.administrative === true,
      ownerCode: clean(entry.ownerCode || entry.owner || entry.country || ""),
      controller: clean(entry.controller || ""),
      controllerSince: clean(entry.controllerSince || ""),
      capturedBy: clean(entry.capturedBy || ""),
    };
    if (!groups.has(regionId)) groups.set(regionId, []);
    groups.get(regionId).push(normalized);
  };

  if (Array.isArray(raw)) {
    for (const entry of raw) push(entry, "");
  } else if (isPlainObject(raw)) {
    for (const [regionId, value] of Object.entries(raw)) {
      if (Array.isArray(value)) {
        for (const entry of value) push(entry, regionId);
      } else if (isPlainObject(value)) {
        push(value, regionId);
      }
    }
  }

  const out = {};
  for (const [regionId, entries] of groups) {
    if (entries.length) out[regionId] = entries;
  }
  return out;
};

const regionOverridesOf = (world) => (isPlainObject(world?.regionOwnershipOverrides) ? world.regionOwnershipOverrides : {});
const sovereigntyOverridesOf = (world) => (isPlainObject(world?.regionSovereigntyOverrides) ? world.regionSovereigntyOverrides : {});

// The controller a key settlement has right now: an explicit `controller`
// wins, then the region's controller (ownership override), then its own
// nominal owner. Sovereignty is never consulted for control.
export const keyControllerOf = (entry, overrides) => (
  clean(entry?.controller)
  || clean(mapLookup(overrides, entry?.regionId))
  || clean(entry?.ownerCode)
  || ""
);

// The nominal owner (sovereign) of a key settlement: the recorded sovereignty
// override, then its own author-time owner.
export const keySovereignOf = (entry, world) => (
  clean(mapLookup(sovereigntyOverridesOf(world), entry?.regionId))
  || clean(entry?.ownerCode)
  || ""
);

// Every key settlement, flat, with its controller resolved. Fresh objects.
export const keySettlementList = (world) => {
  const groups = normalizeKeySettlements(world?.keySettlements);
  const overrides = regionOverridesOf(world);
  const list = [];
  for (const entries of Object.values(groups)) {
    for (const entry of entries) {
      list.push({ ...entry, controller: keyControllerOf(entry, overrides) });
    }
  }
  return list;
};

// One key settlement by id (exact first, then case-insensitive); null if none.
export const keySettlementById = (world, id) => {
  const target = clean(id);
  if (!target) return null;
  const list = keySettlementList(world);
  const exact = list.find((entry) => entry.id === target);
  if (exact) return exact;
  const wanted = fold(target);
  return list.find((entry) => fold(entry.id) === wanted) || null;
};

// Control of each region (spec §10.1), derived from its key settlements:
//   - all keys held by polities on the same side -> controlled by that side;
//     `controller` / `administeringPolity` is the holder of the administrative
//     key if the side holds it, else the last captor (when known) or the first
//     holder in id order;
//   - keys split between sides, or a key held by nobody -> contested, controller "";
//   - no keys -> the region's current owner, never contested operationally.
// `sovereignty` is the nominal owner and never changes by capture.
export const regionControlMap = (world, { lastCompleter = "" } = {}) => {
  const groups = normalizeKeySettlements(world?.keySettlements);
  const overrides = regionOverridesOf(world);
  const sovereigntyOverrides = sovereigntyOverridesOf(world);
  const existing = isPlainObject(world?.regionControl) ? world.regionControl : {};
  const groupByFold = new Map();
  for (const [regionId, entries] of Object.entries(groups)) groupByFold.set(fold(regionId), entries);

  const regionIds = [];
  const seen = new Set();
  const remember = (regionId) => {
    const name = clean(regionId);
    const key = fold(name);
    if (!name || seen.has(key)) return;
    seen.add(key);
    regionIds.push(name);
  };
  for (const regionId of Object.keys(groups)) remember(regionId);
  for (const regionId of Object.keys(overrides)) remember(regionId);
  for (const regionId of Object.keys(existing)) remember(regionId);

  const out = {};
  for (const regionId of regionIds) {
    const entries = groupByFold.get(fold(regionId)) || [];
    const prior = mapLookup(existing, regionId);
    if (!entries.length) {
      const controller = clean(mapLookup(overrides, regionId)) || clean(prior?.controller) || "";
      const sovereignty = clean(mapLookup(sovereigntyOverrides, regionId)) || controller || clean(prior?.sovereignty) || "";
      out[regionId] = {
        controller,
        administeringPolity: controller,
        contested: false,
        holders: controller ? [controller] : [],
        keyHolders: {},
        sovereignty,
      };
      continue;
    }
    const keyHolders = {};
    const holdersRaw = [];
    for (const entry of entries) {
      const holder = keyControllerOf(entry, overrides);
      keyHolders[entry.id] = holder;
      if (holder) holdersRaw.push(holder);
    }
    const holders = [];
    for (const holder of holdersRaw) {
      if (!holders.some((name) => samePolity(name, holder))) holders.push(holder);
    }
    holders.sort((a, b) => a.localeCompare(b, "en"));
    // Nominal owner: an explicit sovereignty override, then the keys' own
    // author-time/nominal owner (a legal transfer re-titles them), then the
    // cached control entry, then the current owner override.
    const sovereignty = clean(mapLookup(sovereigntyOverrides, regionId))
      || clean(entries.find((entry) => clean(entry.ownerCode))?.ownerCode)
      || clean(prior?.sovereignty)
      || clean(overrides[regionId])
      || "";
    const unheld = entries.some((entry) => !clean(keyHolders[entry.id]));
    let allSameSide = holders.length > 0;
    for (let i = 1; i < holders.length && allSameSide; i += 1) {
      if (!areFriendlyOwners(world, holders[0], holders[i])) allSameSide = false;
    }
    if (holders.length === 0) {
      // No key is held by anyone: unchanged/unknown, not a belligerent contest.
      out[regionId] = {
        controller: clean(mapLookup(overrides, regionId)) || "",
        administeringPolity: clean(mapLookup(overrides, regionId)) || "",
        contested: false,
        holders: [],
        keyHolders,
        sovereignty,
      };
      continue;
    }
    if (allSameSide && !unheld) {
      // Controlled by one side. Administering polity: captor of the
      // administrative key if the side holds it, else the last completer, else
      // the first holder in id order.
      const adminKeys = entries.filter((entry) => entry.administrative === true && clean(keyHolders[entry.id]));
      let administering = "";
      if (adminKeys.length) {
        const adminHolder = clean(keyHolders[adminKeys[0].id]);
        if (holders.some((name) => samePolity(name, adminHolder))) administering = adminHolder;
      }
      if (!administering && clean(lastCompleter) && holders.some((name) => samePolity(name, lastCompleter))) {
        administering = clean(lastCompleter);
      }
      if (!administering && clean(prior?.administeringPolity) && holders.some((name) => samePolity(name, prior.administeringPolity))) {
        administering = clean(prior.administeringPolity);
      }
      if (!administering) administering = holders[0];
      out[regionId] = {
        controller: administering,
        administeringPolity: administering,
        contested: false,
        holders,
        keyHolders,
        sovereignty,
      };
    } else {
      out[regionId] = {
        controller: "",
        administeringPolity: "",
        contested: true,
        holders,
        keyHolders,
        sovereignty,
      };
    }
  }
  return out;
};

export const regionControlOf = (world, regionId) => {
  const map = isPlainObject(world?.regionControl) ? world.regionControl : regionControlMap(world);
  const found = mapLookup(map, regionId);
  if (isPlainObject(found)) return found;
  return { controller: "", administeringPolity: "", contested: false, holders: [], keyHolders: {}, sovereignty: "" };
};

// Recompute region control after a control change and apply the ownership /
// sovereignty overrides the map and economy read:
//   - controlled: owner override = administering polity; sovereignty override
//     holds the nominal owner when it differs (sovereignty is preserved);
//   - contested: the region's owner override stays as it was (the previous
//     controller / sovereign); the contested split lives in `regionControl`;
//   - no keys: untouched.
// Returns { world, regionChanges } without mutating the input.
export const recomputeRegionControl = (world, { date = "", lastCompleter = "" } = {}) => {
  const base = isPlainObject(world) ? world : {};
  const before = regionControlMap(base);
  const nextControl = regionControlMap(base, { lastCompleter });
  const nextOwnership = cloneMap(base.regionOwnershipOverrides);
  const nextSovereignty = cloneMap(base.regionSovereigntyOverrides);
  const groups = normalizeKeySettlements(base.keySettlements);
  const hasKeys = (regionId) => Boolean((groups[regionId] ?? []).length || (Object.entries(groups).find(([key]) => fold(key) === fold(regionId))?.[1]?.length));

  const regionChanges = [];
  for (const [regionId, control] of Object.entries(nextControl)) {
    if (!hasKeys(regionId)) continue;
    if (!control.contested && control.controller) {
      if (clean(nextOwnership[regionId]) !== control.controller) nextOwnership[regionId] = control.controller;
      if (control.sovereignty && !samePolity(control.sovereignty, control.controller)) {
        if (clean(nextSovereignty[regionId]) !== control.sovereignty) nextSovereignty[regionId] = control.sovereignty;
      } else if (nextSovereignty[regionId] !== undefined && samePolity(nextSovereignty[regionId], control.controller)) {
        // Restored to its sovereign: the override is no longer needed.
        delete nextSovereignty[regionId];
      }
    } else if (control.contested) {
      // Keep the previous controller in place for the political map; record the
      // sovereign when the previous controller is not the nominal owner.
      const previousController = clean(mapLookup(nextOwnership, regionId)) || "";
      if (control.sovereignty && previousController && !samePolity(previousController, control.sovereignty)) {
        if (clean(nextSovereignty[regionId]) !== control.sovereignty) nextSovereignty[regionId] = control.sovereignty;
      } else if (control.sovereignty && !previousController) {
        if (clean(nextSovereignty[regionId]) !== control.sovereignty) nextSovereignty[regionId] = control.sovereignty;
      }
    }
    const prior = mapLookup(before, regionId) || { controller: "", contested: false };
    const changed = fold(prior.controller) !== fold(control.controller) || Boolean(prior.contested) !== Boolean(control.contested);
    if (changed) {
      regionChanges.push({
        regionId,
        fromController: clean(prior.controller),
        fromContested: Boolean(prior.contested),
        toController: clean(control.controller),
        toContested: Boolean(control.contested),
        administeringPolity: clean(control.administeringPolity),
        sovereignty: clean(control.sovereignty),
        keyHolders: { ...control.keyHolders },
        date: clean(date),
      });
    }
  }
  const next = {
    ...base,
    regionControl: nextControl,
    regionOwnershipOverrides: nextOwnership,
    regionSovereigntyOverrides: nextSovereignty,
  };
  if (date) {
    // Remember when the control map changed (used by cards and reconciliation).
    next.regionControlUpdatedAt = clean(date);
  }
  return { world: next, regionChanges };
};

// ---- capturable sites ---------------------------------------------------------

export const SITE_KINDS = Object.freeze({ KEY: "key", SITE: "site" });
export const ORDINARY_SITE_MARKER_KINDS = Object.freeze(["port"]);

const markerIsCapturable = (marker) => Boolean(marker) && typeof marker === "object"
  && (clean(marker.economySite?.tokenId) !== "" || ORDINARY_SITE_MARKER_KINDS.includes(fold(marker.kind)));

const usableCoord = (lng, lat) => finiteNum(lng) && finiteNum(lat) && Number.isFinite(Number(lng)) && Number.isFinite(Number(lat));

const tokenOfWorld = (world, tokenId) => {
  const id = clean(tokenId);
  if (!id) return null;
  const tokens = world?.economy?.tokens;
  if (isPlainObject(tokens)) {
    if (isPlainObject(tokens[id])) return tokens[id];
    const found = Object.entries(tokens).find(([key]) => fold(key) === fold(id));
    if (found && isPlainObject(found[1])) return found[1];
  }
  return null;
};

const regionSovereignName = (world, regionId) => (
  clean(mapLookup(sovereigntyOverridesOf(world), regionId))
  || clean(mapLookup(regionOverridesOf(world), regionId))
  || clean(keySettlementList(world).find((key) => fold(key.regionId) === fold(regionId) && fold(key.ownerCode))?.ownerCode)
  || ""
);

const markerEffectiveController = (world, marker, control = null) => {
  const tokenId = clean(marker?.economySite?.tokenId);
  const token = tokenOfWorld(world, tokenId);
  const explicit = clean(marker?.controller) || clean(token?.controller);
  if (explicit) return explicit;
  const regionId = clean(marker?.regionId);
  const region = control ? mapLookup(control, regionId) : null;
  if (region && !region.contested && clean(region.controller)) return clean(region.controller);
  return clean(marker?.ownerCode) || clean(token?.owner) || clean(region?.controller) || "";
};

// Every capturable site (spec §10.2): the key settlements and the ordinary
// capturable sites (economy sites bound to a token, and ports). Deterministic
// order: keys by id, then ordinary sites by id. Fresh objects.
export const capturableSites = (world) => {
  const base = isPlainObject(world) ? world : {};
  const control = regionControlMap(base);
  const sites = [];
  for (const key of keySettlementList(base).sort((a, b) => a.id.localeCompare(b.id, "en"))) {
    if (!usableCoord(key.lng, key.lat)) continue;
    sites.push({
      targetId: key.id,
      targetKind: SITE_KINDS.KEY,
      siteKind: "city",
      name: key.name,
      regionId: key.regionId,
      lng: Number(key.lng),
      lat: Number(key.lat),
      ownerCode: key.ownerCode || regionSovereignName(base, key.regionId),
      controller: key.controller || key.ownerCode || "",
      tokenId: "",
      markerId: "",
      keySettlementId: key.id,
      population: key.population,
      administrative: key.administrative === true,
    });
  }
  const markers = Array.isArray(base.markers) ? base.markers : [];
  for (const marker of [...markers].filter(markerIsCapturable).sort((a, b) => clean(a.id).localeCompare(clean(b.id), "en"))) {
    if (fold(marker.status) === "destroyed") continue;
    const markerId = clean(marker.id);
    if (!markerId || !usableCoord(marker.lng, marker.lat)) continue;
    const regionId = clean(marker.regionId);
    const tokenId = clean(marker.economySite?.tokenId);
    const controller = markerEffectiveController(base, marker, control);
    const sovereign = clean(marker.sovereignOwner)
      || clean(marker.ownerCode)
      || regionSovereignName(base, regionId)
      || controller;
    sites.push({
      targetId: markerId,
      targetKind: SITE_KINDS.SITE,
      siteKind: fold(marker.kind) === "port" ? "port" : "economy",
      name: clean(marker.name) || markerId,
      regionId,
      lng: Number(marker.lng),
      lat: Number(marker.lat),
      ownerCode: sovereign,
      controller: controller || sovereign,
      tokenId,
      markerId,
      keySettlementId: "",
    });
  }
  return sites;
};

export const findCapturableSite = (world, targetId) => {
  const wanted = clean(targetId);
  if (!wanted) return null;
  const sites = capturableSites(world);
  return sites.find((site) => site.targetId === wanted)
    || sites.find((site) => fold(site.targetId) === fold(wanted))
    || null;
};

export const siteController = (world, siteOrId) => {
  if (siteOrId && typeof siteOrId === "object") {
    return clean(siteOrId.controller) || clean(siteOrId.ownerCode) || "";
  }
  const site = findCapturableSite(world, siteOrId);
  return site ? clean(site.controller) || clean(site.ownerCode) || "" : "";
};

export const siteOwner = (world, siteOrId) => {
  if (siteOrId && typeof siteOrId === "object") {
    return clean(siteOrId.ownerCode) || clean(siteOrId.controller) || "";
  }
  const site = findCapturableSite(world, siteOrId);
  return site ? clean(site.ownerCode) || clean(site.controller) || "" : "";
};

// ---- nearest key settlement binding --------------------------------------------
// In a contested region each side keeps the sites it holds. Sites and tokens are
// bound to the nearest key settlement of their region, so a city's facilities and
// people follow that city; when the region is fully controlled every site follows
// the controller. Coordinates come from the marker that binds the token (or the
// token's own position when it carries one).

const markerForToken = (world, tokenId) => {
  const id = clean(tokenId);
  if (!id) return null;
  return (Array.isArray(world?.markers) ? world.markers : []).find((marker) => clean(marker?.economySite?.tokenId) === id) || null;
};

const keysByRegion = (world) => {
  const groups = new Map();
  for (const key of keySettlementList(world)) {
    const region = fold(key.regionId);
    if (!region) continue;
    if (!groups.has(region)) groups.set(region, []);
    groups.get(region).push(key);
  }
  return groups;
};

const nearestKeyId = (keys, lng, lat, measure) => {
  if (!Array.isArray(keys) || keys.length === 0) return "";
  let best = null;
  let bestKm = Infinity;
  for (const key of keys) {
    if (!usableCoord(key.lng, key.lat)) continue;
    const distance = mapKm(measure, Number(lng), Number(lat), Number(key.lng), Number(key.lat));
    if (!Number.isFinite(distance)) continue;
    if (distance < bestKm - 1e-9 || (Math.abs(distance - bestKm) <= 1e-9 && String(key.id).localeCompare(String(best?.id ?? ""), "en") < 0)) {
      best = key;
      bestKm = distance;
    }
  }
  return best ? clean(best.id) : "";
};

const fallbackKeyId = (keys) => {
  if (!Array.isArray(keys) || keys.length === 0) return "";
  const admin = keys.find((key) => key.administrative === true);
  const chosen = admin || [...keys].sort((a, b) => a.id.localeCompare(b.id, "en"))[0];
  return clean(chosen?.id);
};

// Nearest key settlement in the same region for a marker (or `{regionId, lng, lat}`).
export const markerKeyBinding = (world, markerOrId) => {
  const marker = typeof markerOrId === "string"
    ? (Array.isArray(world?.markers) ? world.markers.find((entry) => clean(entry?.id) === clean(markerOrId)) : null)
    : markerOrId;
  if (!marker || typeof marker !== "object") return "";
  const region = fold(marker.regionId);
  const keys = keysByRegion(world).get(region) || [];
  if (!keys.length) return "";
  if (usableCoord(marker.lng, marker.lat)) {
    return nearestKeyId(keys, Number(marker.lng), Number(marker.lat), worldMeasureOf(world));
  }
  return fallbackKeyId(keys);
};

// Nearest key settlement for an economy token (through its marker, else its
// region's administrative key).
export const tokenKeyBinding = (world, tokenId) => {
  const id = clean(tokenId);
  if (!id) return "";
  const marker = markerForToken(world, id);
  if (marker) return markerKeyBinding(world, marker);
  const token = tokenOfWorld(world, id);
  const instance = (Array.isArray(world?.economyDefinition?.tokens?.instances) ? world.economyDefinition.tokens.instances : [])
    .find((entry) => fold(entry?.id ?? entry?.tokenId) === fold(id));
  const region = fold(token?.region || token?.regionId || instance?.region || instance?.regionId);
  const keys = keysByRegion(world).get(region) || [];
  return fallbackKeyId(keys);
};

// ---- capture control application ------------------------------------------------

const cloneKeyGroups = (world) => normalizeKeySettlements(world?.keySettlements);

const mapMarkersInRegion = (markers, regionId) => {
  const target = fold(regionId);
  return (Array.isArray(markers) ? markers : []).filter((marker) => marker && fold(marker.regionId) === target);
};

// Apply the control consequences of a completed capture to the world's key
// settlements, markers, region control and ownership/sovereignty overrides. Pure:
// returns a new world and a structured `change` for events, supply, control
// rights and the UI. The economy's token/population reconciliation is a separate
// step (economy/controlRights.js) driven by the new controllers and markers.
//
// `neutraliseGarrisonIds` is passed in by the engine; this function only reports
// it back (garrisons are units and stay in the engine's working set).
export const applyCaptureControl = (world, {
  targetId,
  captor = "",
  byUnitId = "",
  date = "",
  round = 0,
  neutraliseGarrisonIds = [],
} = {}) => {
  const base = isPlainObject(world) ? world : {};
  const site = findCapturableSite(base, targetId);
  const captorName = clean(captor);
  if (!site || !captorName) return { world: base, change: null };
  const previousController = clean(site.controller) || clean(site.ownerCode);
  const stamp = clean(date);
  const roundNumber = Math.max(0, Math.trunc(Number(round) || 0));

  if (site.targetKind === SITE_KINDS.KEY) {
    const groups = cloneKeyGroups(base);
    const regionKey = Object.keys(groups).find((key) => fold(key) === fold(site.regionId)) || site.regionId;
    const entries = groups[regionKey] || [];
    let keyChanged = false;
    const nextEntries = entries.map((entry) => {
      if (fold(entry.id) !== fold(site.targetId)) return { ...entry };
      keyChanged = true;
      return {
        ...entry,
        controller: captorName,
        controllerSince: stamp,
        capturedBy: clean(byUnitId),
      };
    });
    if (!keyChanged) return { world: base, change: null };
    groups[regionKey] = nextEntries;
    let nextWorld = { ...base, keySettlements: groups };
    const recomputed = recomputeRegionControl(nextWorld, { date: stamp, lastCompleter: captorName });
    nextWorld = recomputed.world;
    const control = regionControlOf(nextWorld, site.regionId);

    // Markers: on full control every site in the region follows the controller
    // (coalition: each key's sites follow that key's holder, unbound sites the
    // administering polity); while contested only the sites bound to the
    // captured key change hands.
    const keyHolders = control.keyHolders || {};
    const keyList = keySettlementList(nextWorld);
    const keysOfRegion = keyList.filter((key) => fold(key.regionId) === fold(site.regionId));
    const bindingFor = (marker) => {
      if (!usableCoord(marker.lng, marker.lat)) return fallbackKeyId(keysOfRegion);
      return nearestKeyId(keysOfRegion, Number(marker.lng), Number(marker.lat), worldMeasureOf(nextWorld));
    };
    const markerChanges = [];
    const markers = (Array.isArray(nextWorld.markers) ? nextWorld.markers : []).map((marker) => {
      if (!marker || typeof marker !== "object" || fold(marker.regionId) !== fold(site.regionId)) return marker;
      if (!markerIsCapturable(marker) && fold(marker.kind) !== "airfield") return marker;
      const boundKey = bindingFor(marker);
      let nextHolder = "";
      if (!control.contested) {
        const boundHolder = clean(keyHolders[boundKey]);
        nextHolder = boundHolder || control.controller;
      } else if (fold(boundKey) === fold(site.targetId)) {
        nextHolder = captorName;
      } else {
        return marker;
      }
      if (!nextHolder) return marker;
      const current = markerEffectiveController(nextWorld, marker, null);
      if (samePolity(current, nextHolder) && clean(marker.controller)) return marker;
      markerChanges.push({ markerId: clean(marker.id), tokenId: clean(marker.economySite?.tokenId), from: current, to: nextHolder, keyId: boundKey });
      return {
        ...marker,
        controller: nextHolder,
        capturedBy: clean(byUnitId) || captorName,
        capturedAt: stamp,
        ...(marker.sovereignOwner ? {} : { sovereignOwner: clean(marker.ownerCode) || regionSovereignName(nextWorld, site.regionId) || current }),
      };
    });
    nextWorld = { ...nextWorld, markers };

    const regionChangeEntry = recomputed.regionChanges.find((entry) => fold(entry.regionId) === fold(site.regionId))
      || (() => {
        const prior = regionControlOf(base, site.regionId);
        const changed = fold(prior.controller) !== fold(control.controller) || Boolean(prior.contested) !== Boolean(control.contested);
        return changed ? {
          regionId: site.regionId,
          fromController: clean(prior.controller),
          fromContested: Boolean(prior.contested),
          toController: clean(control.controller),
          toContested: Boolean(control.contested),
          administeringPolity: clean(control.administeringPolity),
          sovereignty: clean(control.sovereignty),
          keyHolders: { ...control.keyHolders },
          date: stamp,
        } : null;
      })();

    return {
      world: nextWorld,
      change: {
        targetId: site.targetId,
        targetKind: site.targetKind,
        siteKind: site.siteKind,
        siteName: site.name,
        regionId: site.regionId,
        captor: captorName,
        previousController,
        byUnitId: clean(byUnitId),
        date: stamp,
        round: roundNumber,
        keyChanged: true,
        markerChanged: markerChanges.length > 0,
        markerChanges,
        regionChange: regionChangeEntry,
        neutralisedGarrisonIds: [...new Set((Array.isArray(neutraliseGarrisonIds) ? neutraliseGarrisonIds : []).map((value) => clean(value)).filter(Boolean))],
      },
    };
  }

  // Ordinary site capture: only that marker changes hands; key settlements and
  // region control are untouched (an enclave in an enemy-held region operates
  // for its captor).
  let changed = false;
  const markers = (Array.isArray(base.markers) ? base.markers : []).map((marker) => {
    if (!marker || typeof marker !== "object" || fold(marker.id) !== fold(site.targetId)) return marker;
    changed = true;
    const current = markerEffectiveController(base, marker, null);
    return {
      ...marker,
      controller: captorName,
      capturedBy: clean(byUnitId) || captorName,
      capturedAt: stamp,
      ...(marker.sovereignOwner ? {} : { sovereignOwner: clean(marker.ownerCode) || regionSovereignName(base, site.regionId) || current }),
    };
  });
  if (!changed) return { world: base, change: null };
  return {
    world: { ...base, markers },
    change: {
      targetId: site.targetId,
      targetKind: site.targetKind,
      siteKind: site.siteKind,
      siteName: site.name,
      regionId: site.regionId,
      captor: captorName,
      previousController,
      byUnitId: clean(byUnitId),
      date: stamp,
      round: roundNumber,
      keyChanged: false,
      markerChanged: true,
      markerChanges: [{ markerId: site.markerId, tokenId: site.tokenId, from: previousController, to: captorName, keyId: tokenKeyBinding(base, site.tokenId) }],
      regionChange: null,
      neutralisedGarrisonIds: [...new Set((Array.isArray(neutraliseGarrisonIds) ? neutraliseGarrisonIds : []).map((value) => clean(value)).filter(Boolean))],
    },
  };
};

// Reset an operational region's key settlements to a new controller when an
// event, peace deal or GM action changes the region's ownership directly (spec
// §10.3: those paths reconcile the registry the same way). Returns a new world.
export const syncRegionKeysToController = (world, regionId, controller, { date = "", capturedBy = "" } = {}) => {
  const base = isPlainObject(world) ? world : {};
  const target = fold(regionId);
  const holder = clean(controller);
  const groups = cloneKeyGroups(base);
  let changed = false;
  for (const [key, entries] of Object.entries(groups)) {
    if (fold(key) !== target && fold(entries[0]?.regionId) !== target) continue;
    groups[key] = entries.map((entry) => {
      if (fold(entry.controller) === fold(holder) && clean(entry.controller)) return entry;
      changed = true;
      return {
        ...entry,
        controller: holder,
        controllerSince: clean(date),
        capturedBy: clean(capturedBy),
      };
    });
  }
  if (!changed) return { world: base, changed: false };
  const recomputed = recomputeRegionControl({ ...base, keySettlements: groups }, { date, lastCompleter: holder });
  let nextWorld = recomputed.world;
  // Every site in a fully re-assigned region follows the new controller.
  const control = regionControlOf(nextWorld, regionId);
  if (!control.contested && holder) {
    const markers = (Array.isArray(nextWorld.markers) ? nextWorld.markers : []).map((marker) => {
      if (!marker || typeof marker !== "object" || fold(marker.regionId) !== target) return marker;
      if (!markerIsCapturable(marker) && fold(marker.kind) !== "airfield") return marker;
      const keyId = markerKeyBinding(nextWorld, marker);
      const boundHolder = clean(control.keyHolders?.[keyId]);
      const nextHolder = boundHolder || control.controller || holder;
      if (!nextHolder || (samePolity(markerEffectiveController(nextWorld, marker, null), nextHolder) && clean(marker.controller))) return marker;
      return {
        ...marker,
        controller: nextHolder,
        capturedBy: holder,
        capturedAt: clean(date),
        ...(marker.sovereignOwner ? {} : { sovereignOwner: clean(marker.ownerCode) || "" }),
      };
    });
    nextWorld = { ...nextWorld, markers };
  }
  return { world: nextWorld, changed: true, regionChanges: recomputed.regionChanges };
};

// A legal transfer/cession moves the nominal owner (sovereignty) of a region's
// key settlements without touching who holds them. Update `ownerCode` on the
// keys and let the control map re-derive the sovereign; the region's controller
// is whatever the event's own ownership left in place. Returns a new world.
export const syncRegionKeysSovereignty = (world, regionId, sovereign, { date = "" } = {}) => {
  const base = isPlainObject(world) ? world : {};
  const target = fold(regionId);
  const holder = clean(sovereign);
  if (!holder) return { world: base, changed: false };
  const groups = cloneKeyGroups(base);
  let changed = false;
  for (const [key, entries] of Object.entries(groups)) {
    if (fold(key) !== target && fold(entries[0]?.regionId) !== target) continue;
    groups[key] = entries.map((entry) => {
      if (samePolity(entry.ownerCode, holder)) return entry;
      changed = true;
      return { ...entry, ownerCode: holder };
    });
  }
  if (!changed) return { world: base, changed: false };
  // Drop any stale sovereignty override for the region first: the old owner
  // recorded there must not win over the keys' new nominal owner.
  const sovereigntyOverrides = cloneMap(base.regionSovereigntyOverrides);
  for (const key of Object.keys(sovereigntyOverrides)) {
    if (fold(key) === target) delete sovereigntyOverrides[key];
  }
  const recomputed = recomputeRegionControl({ ...base, keySettlements: groups, regionSovereigntyOverrides: sovereigntyOverrides }, { date });
  return { world: recomputed.world, changed: true, regionChanges: recomputed.regionChanges };
};

// Reconcile a world's key settlements against region owners that an event, a
// peace deal or a GM action set directly: for each named region (default: every
// region with keys) whose ownership override names a controller, the keys follow
// it. The targeted callers (gameState's applyEventImpactsToWorld) use
// syncRegionKeysToController only for the regions an event actually changed, so
// a contested region is never reset by an unrelated event; this wrapper is the
// contract's whole-world entry point for tests and future callers.
export const syncOperationalControlFromRegionOwnership = (world, { date = "", regionIds = null } = {}) => {
  const base = isPlainObject(world) ? world : {};
  const ids = Array.isArray(regionIds)
    ? [...new Set(regionIds.map((value) => clean(value)).filter(Boolean))]
    : [...new Set(keySettlementList(base).map((key) => clean(key.regionId)).filter(Boolean))];
  let next = base;
  let changed = false;
  const regionChanges = [];
  for (const regionId of ids) {
    const controller = clean(mapLookup(regionOverridesOf(base), regionId))
      || clean(mapLookup(sovereigntyOverridesOf(base), regionId));
    if (!controller) continue;
    const synced = syncRegionKeysToController(next, regionId, controller, { date });
    if (synced.changed) {
      next = synced.world;
      changed = true;
      regionChanges.push(...(synced.regionChanges ?? []));
    }
  }
  return { world: next, changed, regionChanges };
};

// The region's nominal owner for display: sovereignty override, then the
// author-time key owner, then the current owner override, then a marker's
// recorded sovereign. Never the controller when control is an occupation.
export const regionSovereign = (world, regionId) => (
  clean(mapLookup(sovereigntyOverridesOf(world), regionId))
  || clean(keySettlementList(world).find((key) => fold(key.regionId) === fold(regionId) && fold(key.ownerCode))?.ownerCode)
  || clean(mapLookup(regionOverridesOf(world), regionId))
  || ""
);

// A small stable name for a region's state for prompts/cards:
// "controlled by X", "contested", or "" when there is nothing to say.
export const regionControlLabel = (entry) => {
  if (!entry || typeof entry !== "object") return "";
  if (entry.contested) return "contested";
  return clean(entry.controller) ? `controlled by ${clean(entry.controller)}` : "";
};
