/*! Open Megalomania — fork: economy control-rights reconciliation (Stage 3), 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// Stage 3 (spec revision 5, §10.1.1 / §10.3): the economy follows control, not
// sovereignty. When operational land capture changes the controller of a key
// settlement, an ordinary capturable site or a whole region, this module moves
// the economy's control rights:
//
//   - key settlement: a proportional slice of the old holder's population moves
//     to the new holder (`share = key.population / totalKeyPopulationHeldBy(old)`,
//     `moved = round(oldPopulation * share)`), and every economy token bound to
//     that key (nearest key via `tokenKeyBinding`) whose owner/controller still
//     belongs to the old holder's side moves to the new holder;
//   - ordinary capturable site (an economy-site marker or a port): its bound
//     token moves to the new controller; no population moves;
//   - region: when `world.regionControl[regionId]` becomes fully controlled by a
//     new polity, every remaining token in the region and any remaining key
//     population follows it. While contested nothing is swept: each side keeps
//     what it holds. Recapture reverses through the same comparisons.
//
// `world.controlRights` records the state the economy has already applied:
//   { version: 1, keys: { keyId: controller }, sites: { markerId: controller },
//     regions: { regionId: controllerOrContested } }
// A missing state (or a missing entry) initializes from the world's current
// controllers with NO transfer. Every call is idempotent, pure and deterministic:
// the same world always yields the same result, and applying twice changes
// nothing the second time.
//
// Bare-Node safe: no React, DOM, I/O, wall clock or randomness. Imported only by
// the runtime sync layer and tests; it does not import the economy tick (it only
// reads/writes the plain `world.economy` records).

import {
  areFriendlyOwners,
  keySettlementList,
  regionControlMap,
  regionSovereign,
  tokenKeyBinding,
} from "../../runtime/regionControl.js";

const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const sameName = (left, right) => {
  const a = fold(left);
  const b = fold(right);
  return a !== "" && a === b;
};
const compare = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const round6 = (value) => Math.round(value * 1e6) / 1e6;

// ---- controller identity ------------------------------------------------------
// A world can name a controller three ways: the economy's polity name
// ("Emutopia"), a map owner code ("EMU", which regionOwnershipOverrides fold to
// in some saves) or an alias. Control rights, tokens and populations all belong
// to the economy's polities, so every controller read from keys/markers/region
// control is canonicalised to the polity name via the economy definition and
// polityOverrides (key/name/code/aliases). An unknown controller is kept as-is
// so a change to or from it is still detected; with no polity list at all the
// raw name is used unchanged (synthetic worlds, unit tests).
const canonicalPolityNames = (world) => {
  const names = [];
  const add = (raw) => {
    const name = clean(raw);
    if (name && !names.some((existing) => fold(existing) === fold(name))) names.push(name);
  };
  const definition = world?.economyDefinition;
  if (definition && Array.isArray(definition.polities)) {
    for (const polity of definition.polities) add(polity?.polity);
  }
  if (isRecord(world?.economy?.polities)) {
    for (const name of Object.keys(world.economy.polities)) add(name);
  }
  const overrides = isRecord(world?.polityOverrides) ? world.polityOverrides : {};
  for (const [key, value] of Object.entries(overrides)) {
    if (!isRecord(value)) continue;
    add(key);
    add(value.name);
  }
  return names;
};

// The resolver is built once per world object: canonicalController is called
// for every key, site and region in a world, and rebuilding the 300-polity
// alias list each time made normalization quadratic (a 6,000-region world took
// minutes). Worlds are treated as immutable between calls, as everywhere else
// in this module; a WeakMap keeps no memory once the world is collected.
const controllerResolverCache = new WeakMap();
const controllerResolverFor = (world) => {
  const cacheable = Boolean(world) && typeof world === "object";
  if (cacheable) {
    const cached = controllerResolverCache.get(world);
    if (cached) return cached;
  }
  const names = canonicalPolityNames(world);
  const namesByFold = new Map();
  for (const name of names) namesByFold.set(fold(name), name);
  const aliases = new Map();
  const overrides = isRecord(world?.polityOverrides) ? world.polityOverrides : {};
  for (const [key, value] of Object.entries(overrides)) {
    if (!isRecord(value)) continue;
    const aliasList = [key, value.name, value.code, ...(Array.isArray(value.aliases) ? value.aliases : [])];
    const canonical = [value.name, key].map((name) => clean(name)).find((name) => namesByFold.has(fold(name)));
    const resolved = canonical
      ? namesByFold.get(fold(canonical))
      : (names.length === 0 ? (clean(value.name) || clean(key) || "") : "");
    for (const alias of aliasList) {
      const folded = fold(alias);
      if (!folded || aliases.has(folded)) continue;
      aliases.set(folded, resolved || clean(alias));
    }
  }
  const resolver = { namesByFold, aliases };
  if (cacheable) controllerResolverCache.set(world, resolver);
  return resolver;
};

const canonicalController = (world, raw) => {
  const text = clean(raw, 120);
  if (!text) return "";
  if (fold(text) === "contested") return "contested";
  const { namesByFold, aliases } = controllerResolverFor(world);
  const direct = namesByFold.get(fold(text));
  if (direct) return direct;
  const aliased = aliases.get(fold(text));
  if (aliased) return aliased;
  return text;
};

// The applied-state maps are bounded so an old or hand-edited save can never
// grow `world.controlRights` without limit. The live entity count is the real
// bound; these caps are a hard ceiling for malformed input.
export const CONTROL_RIGHTS_LIMITS = Object.freeze({
  version: 1,
  keys: 1000,
  sites: 4000,
  regions: 1000,
});

const normalizeControllerMap = (raw, limit, world) => {
  const out = {};
  if (!isRecord(raw)) return out;
  const rows = Object.entries(raw)
    .filter(([, rawController]) => typeof rawController === "string")
    .map(([rawId, rawController]) => [clean(rawId, 120), canonicalController(world, rawController)])
    .filter(([id]) => id !== "")
    .sort(([left], [right]) => compare(left, right))
    .slice(0, limit);
  for (const [id, controller] of rows) out[id] = controller;
  return out;
};

const boundMap = (map, limit) => {
  const out = {};
  const ids = Object.keys(map).sort(compare).slice(0, limit);
  for (const id of ids) out[id] = map[id];
  return out;
};

// Current nominal controllers for the applied-state initialization: a missing
// or empty state map is initialized from these with NO transfer, exactly as a
// first reconciliation would. This lets `normalizeWorldState` persist a
// meaningful pre-capture baseline as soon as the world is loaded, so a capture
// in the very first skip still transfers rights when reconciliation runs.
const currentKeyControllers = (world) => {
  const out = {};
  for (const key of keySettlementList(world)) {
    const id = clean(key?.id);
    if (!id || has(out, id)) continue;
    out[id] = canonicalController(world, key.controller || key.ownerCode || "");
  }
  return out;
};

const currentSiteControllers = (world) => {
  const out = {};
  const control = isRecord(world?.regionControl) ? world.regionControl : regionControlMap(world);
  const markers = (Array.isArray(world?.markers) ? world.markers : [])
    .filter(isOrdinarySiteMarker)
    .sort((left, right) => compare(clean(left.id), clean(right.id)));
  for (const marker of markers) {
    const id = clean(marker.id);
    if (!id || has(out, id)) continue;
    out[id] = siteControllerOf(world, marker, control);
  }
  return out;
};

// Normalize `world.controlRights` into its canonical bounded shape. A map that
// is missing or empty initializes from the world's current controllers (the
// "first run, no transfer" baseline); a populated map is kept as recorded.
// Never throws, never mutates.
export const normalizeControlRights = (world) => {
  const raw = isRecord(world?.controlRights) ? world.controlRights : {};
  const rawKeys = isRecord(raw.keys) ? normalizeControllerMap(raw.keys, CONTROL_RIGHTS_LIMITS.keys, world) : {};
  const rawSites = isRecord(raw.sites) ? normalizeControllerMap(raw.sites, CONTROL_RIGHTS_LIMITS.sites, world) : {};
  const rawRegions = isRecord(raw.regions) ? normalizeControllerMap(raw.regions, CONTROL_RIGHTS_LIMITS.regions, world) : {};
  return {
    version: 1,
    keys: Object.keys(rawKeys).length ? rawKeys : boundMap(currentKeyControllers(world), CONTROL_RIGHTS_LIMITS.keys),
    sites: Object.keys(rawSites).length ? rawSites : boundMap(currentSiteControllers(world), CONTROL_RIGHTS_LIMITS.sites),
    regions: Object.keys(rawRegions).length ? rawRegions : boundMap(regionStateMap(world), CONTROL_RIGHTS_LIMITS.regions),
  };
};

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

const lookupKey = (object, key) => {
  if (!isRecord(object)) return "";
  const name = clean(key);
  if (!name) return "";
  if (has(object, name)) return name;
  const target = fold(name);
  for (const candidate of Object.keys(object)) {
    if (fold(candidate) === target) return candidate;
  }
  return "";
};

const tokenOf = (world, tokenId) => {
  const tokens = world?.economy?.tokens;
  if (!isRecord(tokens)) return null;
  const id = clean(tokenId);
  if (!id) return null;
  if (isRecord(tokens[id])) return tokens[id];
  const target = fold(id);
  for (const [candidate, token] of Object.entries(tokens)) {
    if (fold(candidate) === target) return isRecord(token) ? token : null;
  }
  return null;
};

const ORDINARY_PORT_KINDS = new Set(["port"]);

const isOrdinarySiteMarker = (marker) => isRecord(marker)
  && clean(marker.id) !== ""
  && fold(marker.status) !== "destroyed"
  && (clean(marker.economySite?.tokenId) !== "" || ORDINARY_PORT_KINDS.has(fold(marker.kind)));

// The effective controller of an ordinary site marker, mirroring the lead's
// `capturableSites`: explicit marker/token controller, then the region
// controller when the region is fully controlled, then the marker/token owner.
const siteControllerOf = (world, marker, control) => {
  const token = tokenOf(world, marker?.economySite?.tokenId);
  const explicit = clean(marker?.controller) || clean(token?.controller);
  if (explicit) return canonicalController(world, explicit);
  const regionId = clean(marker?.regionId);
  const region = isRecord(control) ? control[lookupKey(control, regionId)] : null;
  if (isRecord(region) && region.contested !== true && clean(region.controller)) return canonicalController(world, region.controller);
  return canonicalController(world, clean(marker?.ownerCode) || clean(token?.owner) || clean(region?.controller) || "");
};

const regionStateMap = (world) => {
  const out = {};
  const rc = isRecord(world?.regionControl) ? world.regionControl : null;
  if (rc) {
    for (const regionId of Object.keys(rc).sort(compare)) {
      const entry = rc[regionId];
      if (!isRecord(entry)) continue;
      const id = clean(regionId);
      if (!id) continue;
      out[id] = entry.contested === true ? "contested" : canonicalController(world, entry.controller);
    }
    return out;
  }
  // Old saves / Tiny Planet before the first reconciliation: derive from the
  // keys and the ownership overrides (the lead's regionControl is derived too).
  const derived = regionControlMap(world);
  for (const regionId of Object.keys(derived).sort(compare)) {
    const entry = derived[regionId];
    if (!isRecord(entry)) continue;
    const id = clean(regionId);
    if (!id) continue;
    out[id] = entry.contested === true ? "contested" : canonicalController(world, entry.controller);
  }
  return out;
};

// Reconcile the economy with the world's current operational controllers.
// Returns a new world (never mutates `world`); the input economy's tokens and
// polities are cloned only when something moves. `date` and `round` are accepted
// for call-site symmetry and deterministic logging; the reconciliation itself is
// purely state-driven, so retries are safe.
export const reconcileControlRights = (world, { date = "", round = 0 } = {}) => {
  void date;
  void round;
  const base = isRecord(world) ? world : {};
  const prev = normalizeControlRights(base);

  const keys = keySettlementList(base)
    .filter((key) => clean(key.id) !== "")
    .sort((left, right) => compare(clean(left.id), clean(right.id)));
  const keyById = new Map();
  const keyIdByFold = new Map();
  const currentKeys = {};
  for (const key of keys) {
    const id = clean(key.id);
    keyById.set(id, key);
    keyIdByFold.set(fold(id), id);
    currentKeys[id] = canonicalController(base, key.controller || key.ownerCode || "");
  }

  const currentRegions = regionStateMap(base);
  // Region control used as the site fallback must match `capturableSites`:
  // prefer the persisted regionControl, else derive it.
  const siteControl = isRecord(base.regionControl) ? base.regionControl : regionControlMap(base);
  const siteMarkers = (Array.isArray(base.markers) ? base.markers : [])
    .filter(isOrdinarySiteMarker)
    .sort((left, right) => compare(clean(left.id), clean(right.id)));
  const currentSites = {};
  for (const marker of siteMarkers) {
    const id = clean(marker.id);
    if (has(currentSites, id)) continue;
    currentSites[id] = siteControllerOf(base, marker, siteControl);
  }

  const economy = isRecord(base.economy) ? base.economy : null;
  const tokens = economy && isRecord(economy.tokens) ? { ...economy.tokens } : null;
  const polities = economy && isRecord(economy.polities) ? { ...economy.polities } : null;
  let economyChanged = false;

  // Total key population held by each previous controller, measured from the
  // applied state BEFORE any transfer in this call, so multiple simultaneous
  // changes in one reconciliation use one consistent denominator.
  const previousTotals = new Map();
  for (const [rawKeyId, rawController] of Object.entries(prev.keys)) {
    const keyId = keyById.has(rawKeyId) ? rawKeyId : (keyIdByFold.get(fold(rawKeyId)) ?? "");
    const key = keyId ? keyById.get(keyId) : null;
    const holder = fold(rawController);
    if (!key || !holder) continue;
    previousTotals.set(holder, (previousTotals.get(holder) ?? 0) + (Number(key.population) || 0));
  }

  const resolveTokenId = (rawTokenId) => {
    if (!tokens) return "";
    const id = clean(rawTokenId);
    if (!id) return "";
    if (has(tokens, id)) return id;
    const target = fold(id);
    for (const candidate of Object.keys(tokens)) if (fold(candidate) === target) return candidate;
    return "";
  };

  const polityKeyOf = (name) => {
    if (!polities || !clean(name)) return "";
    if (has(polities, clean(name))) return clean(name);
    const target = fold(name);
    for (const candidate of Object.keys(polities)) {
      if (fold(candidate) === target) return candidate;
    }
    return "";
  };

  // Move a proportional slice of the old holder's population to the new holder.
  // Returns the moved amount (0 when there is no economy/polities or either
  // side is unknown/missing).
  const movePopulation = (key, fromName, toName) => {
    if (!polities || !key) return 0;
    if (!clean(fromName) || !clean(toName) || sameName(fromName, toName)) return 0;
    const total = previousTotals.get(fold(fromName)) ?? 0;
    const keyPopulation = Number(key.population) || 0;
    if (!(total > 0) || !(keyPopulation > 0)) return 0;
    const fromId = polityKeyOf(fromName);
    const toId = polityKeyOf(toName);
    if (!fromId || !toId || fromId === toId) return 0;
    const fromRow = polities[fromId];
    const toRow = polities[toId];
    if (!isRecord(fromRow) || !isRecord(toRow)) return 0;
    const fromPopulation = Number(fromRow.population);
    const toPopulation = Number(toRow.population);
    if (!Number.isFinite(fromPopulation) || fromPopulation <= 0) return 0;
    const proposed = Math.round(fromPopulation * (keyPopulation / total));
    if (!(proposed > 0)) return 0;
    const moved = Math.min(proposed, fromPopulation);
    if (!(moved > 0)) return 0;
    polities[fromId] = { ...fromRow, population: round6(Math.max(0, fromPopulation - moved)) };
    polities[toId] = { ...toRow, population: round6((Number.isFinite(toPopulation) ? toPopulation : 0) + moved) };
    economyChanged = true;
    return moved;
  };

  // Move one economy token to a new controller: the token's owner follows the
  // controller (so the ledger, modernTick and markers attribute it to the
  // controller), ownership becomes explicit, and controller/capturedBy record
  // the holder. Every other field is kept as it was.
  const moveToken = (tokenId, rawController) => {
    if (!tokens || !has(tokens, tokenId)) return false;
    const token = tokens[tokenId];
    const target = clean(rawController);
    if (!isRecord(token) || !target) return false;
    tokens[tokenId] = {
      ...token,
      owner: target,
      explicitOwner: true,
      controller: target,
      capturedBy: target,
    };
    economyChanged = true;
    return true;
  };

  const tokenHolderOf = (token) => canonicalController(base, clean(token?.controller) || clean(token?.owner) || "");
  const belongsToSide = (polity, side) => {
    if (!clean(polity) || !clean(side)) return false;
    if (sameName(polity, side)) return true;
    try {
      return areFriendlyOwners(base, polity, side);
    } catch {
      return false;
    }
  };

  const nextKeys = {};
  const nextSites = {};
  const nextRegions = {};
  const handledKeys = new Set();
  const movedTokens = new Set();

  // 1. Key settlements -----------------------------------------------------
  for (const key of keys) {
    const keyId = clean(key.id);
    const current = clean(currentKeys[keyId]);
    nextKeys[keyId] = current;
    if (!has(prev.keys, keyId)) continue; // first run / new key: initialize only
    const previous = clean(prev.keys[keyId]);
    if (sameName(previous, current)) continue;
    if (!previous || !current) continue; // unheld before/after: nobody to move rights from/to
    handledKeys.add(keyId);
    movePopulation(key, previous, current);
    // Tokens bound to this key whose current holder is still on the old
    // holder's side move to the new holder.
    if (tokens) {
      for (const tokenId of Object.keys(tokens).sort(compare)) {
        if (movedTokens.has(tokenId)) continue;
        const token = tokens[tokenId];
        if (!isRecord(token)) continue;
        const rawBinding = clean(tokenKeyBinding(base, tokenId));
        const binding = keyById.has(rawBinding) ? rawBinding : (keyIdByFold.get(fold(rawBinding)) ?? rawBinding);
        if (binding !== keyId) continue;
        const holder = tokenHolderOf(token);
        if (!holder || !belongsToSide(holder, previous)) continue;
        if (sameName(holder, current)) continue;
        moveToken(tokenId, current);
        movedTokens.add(tokenId);
      }
    }
  }

  // 2. Ordinary capturable sites (economy-site markers and ports) -----------
  for (const marker of siteMarkers) {
    const markerId = clean(marker.id);
    if (has(nextSites, markerId)) continue;
    const current = clean(currentSites[markerId]);
    nextSites[markerId] = current;
    if (!has(prev.sites, markerId)) continue; // initialize only
    const previous = clean(prev.sites[markerId]);
    if (sameName(previous, current)) continue;
    if (!current) continue;
    const rawTokenId = clean(marker.economySite?.tokenId);
    if (!rawTokenId) continue; // a port (or unbound site): controller only
    const tokenId = resolveTokenId(rawTokenId);
    if (!tokenId || movedTokens.has(tokenId)) {
      if (tokenId) movedTokens.add(tokenId);
      continue;
    }
    moveToken(tokenId, current);
    movedTokens.add(tokenId);
  }

  // 3. Regions: full control sweeps what remains; contested sweeps nothing ---
  const keysByRegion = new Map();
  for (const key of keys) {
    const region = fold(key.regionId);
    if (!region) continue;
    if (!keysByRegion.has(region)) keysByRegion.set(region, []);
    keysByRegion.get(region).push(key);
  }
  for (const regionId of Object.keys(currentRegions).sort(compare)) {
    const current = clean(currentRegions[regionId]);
    nextRegions[regionId] = current;
    if (!has(prev.regions, regionId)) continue; // initialize only
    const previous = clean(prev.regions[regionId]);
    if (sameName(previous, current)) continue;
    if (fold(current) === "contested" || !current) continue; // contested or unheld: no sweep
    const target = current;
    // Remaining key populations: keys in this region not already handled
    // individually and not already under the new controller.
    for (const key of keysByRegion.get(fold(regionId)) ?? []) {
      if (handledKeys.has(key.id)) continue;
      handledKeys.add(key.id);
      if (sameName(currentKeys[key.id], target)) continue;
      if (!has(prev.keys, key.id)) continue;
      const oldController = clean(prev.keys[key.id]);
      if (!oldController || sameName(oldController, target)) continue;
      movePopulation(key, oldController, target);
    }
    // Remaining tokens in the region (not already moved individually).
    if (tokens) {
      for (const tokenId of Object.keys(tokens).sort(compare)) {
        if (movedTokens.has(tokenId)) continue;
        const token = tokens[tokenId];
        if (!isRecord(token)) continue;
        const region = fold(token.region || token.regionId);
        if (region !== fold(regionId)) continue;
        const owner = canonicalController(base, token.owner);
        const controller = canonicalController(base, token.controller);
        if (sameName(owner, target) && (!controller || sameName(controller, target))) {
          movedTokens.add(tokenId);
          continue;
        }
        moveToken(tokenId, target);
        movedTokens.add(tokenId);
      }
    }
  }

  const nextControlRights = {
    version: 1,
    keys: boundMap(nextKeys, CONTROL_RIGHTS_LIMITS.keys),
    sites: boundMap(nextSites, CONTROL_RIGHTS_LIMITS.sites),
    regions: boundMap(nextRegions, CONTROL_RIGHTS_LIMITS.regions),
  };

  const nextWorld = {
    ...base,
    controlRights: nextControlRights,
    ...(economy && economyChanged
      ? {
        economy: {
          ...economy,
          ...(tokens ? { tokens } : {}),
          ...(polities ? { polities } : {}),
        },
      }
      : {}),
  };
  return nextWorld;
};

// ---- UI / prompt summary ------------------------------------------------------

// A read-only, bounded summary of control rights for the Ledger, site/region
// cards and prompts. Regions are reported as controlled/contested, keys and
// ordinary capturable sites as held by someone other than their sovereign, and
// a short plain-text line is provided for prompts. Never throws; missing world
// fields yield empty lists and zero counts.
export const controlRightsSummary = (world) => {
  const base = isRecord(world) ? world : {};
  const keys = keySettlementList(base)
    .filter((key) => clean(key.id) !== "")
    .sort((left, right) => compare(clean(left.id), clean(right.id)));
  const keyRows = keys.map((key) => {
    const controller = canonicalController(base, key.controller || key.ownerCode || "");
    const ownerCode = canonicalController(base, key.ownerCode || "");
    // A key is captured when its controller is not its nominal sovereign. A
    // recapture back to the sovereign clears it again (capturedBy may still
    // name the recapturing unit/polity, so it is not used here).
    const captured = Boolean(controller && ownerCode && !sameName(controller, ownerCode));
    return {
      id: clean(key.id),
      name: clean(key.name) || clean(key.id),
      regionId: clean(key.regionId),
      ownerCode,
      controller,
      captured,
      administrative: key.administrative === true,
      population: Number(key.population) || 0,
    };
  });
  const capturedKeys = keyRows.filter((row) => row.captured);

  const control = isRecord(base.regionControl) ? base.regionControl : regionControlMap(base);
  const regionRows = Object.keys(control).sort(compare).map((rawRegionId) => {
    const regionId = clean(rawRegionId);
    const entry = isRecord(control[rawRegionId]) ? control[rawRegionId] : {};
    const regionKeys = keyRows.filter((row) => fold(row.regionId) === fold(regionId));
    const keyHolders = {};
    if (isRecord(entry.keyHolders)) {
      for (const [keyId, holder] of Object.entries(entry.keyHolders)) keyHolders[clean(keyId)] = canonicalController(base, holder);
    } else {
      for (const row of regionKeys) keyHolders[row.id] = row.controller;
    }
    const holders = Array.isArray(entry.holders)
      ? entry.holders.map((name) => canonicalController(base, name)).filter(Boolean)
      : [...new Set(regionKeys.map((row) => row.controller).filter(Boolean))].sort(compare);
    const contested = entry.contested === true;
    const controller = contested ? "" : canonicalController(base, entry.controller);
    const sovereignty = canonicalController(base, clean(entry.sovereignty) || clean(regionSovereign(base, regionId)));
    const state = contested ? "contested" : controller ? "controlled" : "unheld";
    const captured = contested
      ? regionKeys.some((row) => row.captured)
      : Boolean(controller && sovereignty && !sameName(controller, sovereignty));
    return {
      regionId,
      controller: contested ? "" : controller,
      administeringPolity: contested ? "" : (canonicalController(base, entry.administeringPolity) || controller),
      contested,
      state,
      captured,
      sovereignty,
      holders,
      keyHolders,
      keys: regionKeys.map((row) => ({
        id: row.id,
        name: row.name,
        controller: row.controller,
        ownerCode: row.ownerCode,
        captured: row.captured,
      })),
    };
  });
  const controlledRegions = regionRows.filter((row) => row.state === "controlled");
  const contestedRegions = regionRows.filter((row) => row.state === "contested");
  const capturedRegions = regionRows.filter((row) => row.captured);

  const siteControl = isRecord(base.regionControl) ? base.regionControl : regionControlMap(base);
  const siteRows = (Array.isArray(base.markers) ? base.markers : [])
    .filter(isOrdinarySiteMarker)
    .sort((left, right) => compare(clean(left.id), clean(right.id)))
    .map((marker) => {
      const markerId = clean(marker.id);
      const controller = siteControllerOf(base, marker, siteControl);
      const sovereign = canonicalController(base, clean(marker.sovereignOwner)
        || clean(regionSovereign(base, marker.regionId))
        || clean(marker.ownerCode)
        || "");
      const tokenId = clean(marker.economySite?.tokenId);
      const captured = Boolean(controller && sovereign && !sameName(controller, sovereign));
      return {
        markerId,
        targetId: markerId,
        name: clean(marker.name) || markerId,
        kind: clean(marker.kind),
        siteKind: fold(marker.kind) === "port" ? "port" : "economy",
        regionId: clean(marker.regionId),
        ownerCode: sovereign,
        controller,
        tokenId,
        captured,
        capturedBy: clean(marker.capturedBy),
        status: clean(marker.status) || "active",
      };
    });
  const capturedSites = siteRows.filter((row) => row.captured);

  const bounded = (list, most) => list.slice(0, most);
  const textParts = [];
  if (capturedRegions.length) {
    const full = capturedRegions.filter((row) => !row.contested);
    if (full.length) {
      textParts.push(`Controlled: ${bounded(full, 4).map((row) => `${row.regionId}: ${row.controller} (sovereign ${row.sovereignty || "unknown"})`).join("; ")}${full.length > 4 ? ` (+${full.length - 4} more)` : ""}`);
    }
    if (contestedRegions.length) {
      textParts.push(`Contested: ${bounded(contestedRegions, 4).map((row) => `${row.regionId} (${row.keys.map((key) => `${key.name}: ${key.controller || "unheld"}`).join(", ")})`).join("; ")}${contestedRegions.length > 4 ? ` (+${contestedRegions.length - 4} more)` : ""}`);
    }
  }
  if (capturedKeys.length) {
    textParts.push(`Captured keys: ${bounded(capturedKeys, 4).map((row) => `${row.name}: ${row.controller}`).join("; ")}${capturedKeys.length > 4 ? ` (+${capturedKeys.length - 4} more)` : ""}`);
  }
  if (capturedSites.length) {
    textParts.push(`Captured sites: ${bounded(capturedSites, 4).map((row) => `${row.name}: ${row.controller}`).join("; ")}${capturedSites.length > 4 ? ` (+${capturedSites.length - 4} more)` : ""}`);
  }
  return {
    version: 1,
    keys: keyRows,
    capturedKeys,
    sites: siteRows,
    capturedSites,
    regions: regionRows,
    controlledRegions,
    contestedRegions,
    capturedRegions,
    counts: {
      regions: regionRows.length,
      controlled: controlledRegions.length,
      contested: contestedRegions.length,
      capturedRegions: capturedRegions.length,
      keys: keyRows.length,
      capturedKeys: capturedKeys.length,
      sites: siteRows.length,
      capturedSites: capturedSites.length,
    },
    summaryText: textParts.join(". ") + (textParts.length ? "." : ""),
  };
};
