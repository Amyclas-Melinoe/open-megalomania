/*! Open Megalomania — fork: supply, upkeep, readiness and manpower rules (pure) © 2026 Nicholas Krol, AGPL-3.0-or-later; see LICENSE. */
// Stage 2 supply model (spec §5.4, R4/R5). One pure module owns the numbers
// and the tick: a polity's supply comes from the key settlements and the
// facilities in the regions it controls; every land formation (and every air
// wing) draws upkeep from that pool each day; a deficit drains the stock and
// then costs readiness; a formation at 60% readiness or lower is combat
// ineffective; one at 0 loses 1% strength a day. New formations and
// reinforcements are paid for from the manpower pool, which is the controlled
// population divided by 100.
//
// Pure and bare-Node safe: no React, no game state, no I/O, no clock and no
// randomness. Every id and event key is derived from the inputs, so the same
// world and the same skip produce byte-identical output, and the state
// (stock, readiness, pools, last tick) survives a JSON save/reload.
//
// Control is read from the key settlements and the economy tokens; Stage 2
// never changes control itself (no capture yet). Capturing a key or a region
// is therefore just a matter of flipping `controller` / the region owner, and
// the next `ensureSupplyState` / `advanceSupply` / `supplyOverview` follows.

import {
  ECHELONS,
  MANEUVER_CLASSES,
  echelonWeight,
  maneuverClassOf,
  normalizeEchelon,
  normalizeManeuverClass,
} from "./unitEchelons.js";

// ---- canonical numbers (R5) -------------------------------------------------

// The spec's initial values (§5.4.6). Everything else reads these; a scenario
// may override the yield shape (flat city yield, multiplier, starting stock
// and manpower) through `world.supplyRules`.
export const SUPPLY_NUMBERS = Object.freeze({
  baseUpkeepPerBattalion: 10,
  classUpkeep: Object.freeze({
    infantry: 1.0,
    irregular: 0.8,
    armour: 1.6,
    mechanized: 1.5,
    artillery: 1.2,
    garrison: 0.5,
  }),
  airWingUpkeepPerDay: 10,
  cityYieldBase: 25,
  cityYieldPopulationDivisor: 50000,
  flatCityYield: null,
  facilityYields: Object.freeze({
    factory: 20,
    power: 10,
    onshore_rig: 15,
    offshore_rig: 15,
    metal_mine: 5,
    rare_mine: 5,
  }),
  startingStockMultiplier: 3,
  readinessStart: 100,
  readinessRecoveryPerDay: 10,
  readinessShortfallPerDay: 40,
  combatIneffectiveAtOrBelow: 60,
  zeroReadinessAttritionPerDay: 1,
  manpowerPopulationDivisor: 100,
  raisingCostPerBattalion: 1000,
});

// The land arms a player may raise (or reinforce). Air wings and ships are
// not raised through the supply panel.
const RAISABLE_CLASSES = Object.freeze(["infantry", "irregular", "armour", "mechanized", "artillery", "garrison"]);

// The unit `type` each raisable class is written as in `world.units`.
const CLASS_UNIT_TYPE = Object.freeze({
  infantry: "infantry",
  irregular: "infantry",
  armour: "armor",
  mechanized: "armor",
  artillery: "artillery",
  garrison: "garrison",
});

// Plain words for the composition line of a newly raised formation.
const CLASS_COMPOSITION_NOUN = Object.freeze({
  infantry: "infantry",
  irregular: "irregular",
  armour: "armoured",
  mechanized: "mechanised",
  artillery: "artillery",
  garrison: "garrison",
});

// What a player is told when a raise or reinforcement is refused. Plain
// sentences, one per reason; `raiseFormation` / `reinforceFormation` return the
// sentence itself in `error`, the same convention as the map-order layer.
export const SUPPLY_MESSAGES = Object.freeze({
  noSupply: "This scenario does not use supply or manpower.",
  unknownUnit: "That formation is no longer on the map.",
  notMine: "You can only raise or reinforce your own formations.",
  noCity: "Choose one of your key settlements to raise the formation in.",
  notOwnCity: "You can only raise formations in key settlements you control.",
  badEchelon: "Choose a battalion, brigade or division for the new formation.",
  badClass: "Choose infantry, irregular, armour, mechanized, artillery or garrison.",
  insufficientManpower: "There is not enough manpower in the pool.",
  alreadyFull: "That formation is already at full strength.",
  invalidUnit: "That formation cannot be reinforced.",
  pending: "This formation is still awaiting confirmation.",
  defeated: "This formation has been defeated.",
  notLand: "Only land formations can be raised or reinforced.",
  noOwner: "No owning power was set for this formation.",
});

// Stable event codes (also kept in the event's `code`, which the timeline and
// ledger reads use to tell one engine supply event from another).
export const SUPPLY_EVENT_CODES = Object.freeze({
  shortfall: "SUPPLY_SHORTFALL",
  restored: "SUPPLY_RESTORED",
  ineffective: "COMBAT_INEFFECTIVE",
  attrition: "SUPPLY_ATTRITION",
});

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
const num = (value, fallback = 0) => (finiteNum(value) ? Number(value) : fallback);
const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
const round2 = (value) => Math.round(Number(value) * 100) / 100;
const round6 = (value) => Math.round(Number(value) * 1000000) / 1000000;
const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const slug = (value) => fold(value).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "x";

// Look a name up in a plain object, exact first and then case-insensitively
// (polity names in a scenario are compared without regard to case).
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

const unitOwner = (unit) => clean(unit?.ownerCode) || clean(unit?.owner) || "";

const samePolity = (a, b) => {
  const left = fold(a);
  const right = fold(b);
  return Boolean(left) && left === right;
};

const ordinal = (value) => {
  const n = Math.max(1, Math.trunc(Number(value) || 1));
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
};

// YYYYMMDD for deterministic event ids, from any YYYY-MM-DD (or empty).
const eventDateCode = (date) => {
  const text = clean(date);
  const iso = text.match(/(\d{4})-?(\d{2})-?(\d{2})/);
  if (iso) return `${iso[1]}${iso[2]}${iso[3]}`;
  const digits = text.replace(/\D/g, "");
  return (digits || "00000000").padEnd(8, "0").slice(0, 8);
};

// ---- rules ------------------------------------------------------------------

const normalizeOverrideMap = (value) => {
  const out = {};
  if (!isPlainObject(value)) return out;
  for (const [rawKey, rawValue] of Object.entries(value)) {
    const key = clean(rawKey);
    if (!key) continue;
    if (!finiteNum(rawValue) || Number(rawValue) < 0) continue;
    out[key] = round2(Number(rawValue));
  }
  return out;
};

// Merge a scenario's `supplyRules` over the R5 defaults. Canonical result:
//   { ...SUPPLY_NUMBERS, version, startingStockMultiplier, flatCityYield,
//     startingStockOverrides, startingManpowerOverrides, facilityYields, ... }
// Accepts the legacy aliases `perCityYield`, `startingStock` and
// `startingManpower` (object form = overrides per polity, number form = one
// value for every polity, kept as `startingStockFlat` / `startingManpowerFlat`).
// Idempotent and never mutates the input.
export const normalizeSupplyRules = (raw) => {
  const source = isPlainObject(raw) ? raw : {};
  const version = finiteNum(source.version) ? Math.max(1, Math.trunc(Number(source.version))) : 1;

  const multiplier = finiteNum(source.startingStockMultiplier) && Number(source.startingStockMultiplier) >= 0
    ? Number(source.startingStockMultiplier)
    : SUPPLY_NUMBERS.startingStockMultiplier;

  const flatRaw = source.flatCityYield !== undefined ? source.flatCityYield : source.perCityYield;
  const flatCityYield = finiteNum(flatRaw) && Number(flatRaw) >= 0 ? round2(Number(flatRaw)) : null;

  const stockOverridesSource = isPlainObject(source.startingStockOverrides)
    ? source.startingStockOverrides
    : (isPlainObject(source.startingStock) ? source.startingStock : null);
  const startingStockOverrides = normalizeOverrideMap(stockOverridesSource);

  const manpowerOverridesSource = isPlainObject(source.startingManpowerOverrides)
    ? source.startingManpowerOverrides
    : (isPlainObject(source.startingManpower) ? source.startingManpower : null);
  const startingManpowerOverrides = normalizeOverrideMap(manpowerOverridesSource);

  const flatStockSource = source.startingStockFlat !== undefined
    ? source.startingStockFlat
    : source.startingStock;
  const startingStockFlat = !isPlainObject(flatStockSource)
    && finiteNum(flatStockSource)
    && Number(flatStockSource) >= 0
    ? round2(Number(flatStockSource))
    : null;
  const flatManpowerSource = source.startingManpowerFlat !== undefined
    ? source.startingManpowerFlat
    : source.startingManpower;
  const startingManpowerFlat = !isPlainObject(flatManpowerSource)
    && finiteNum(flatManpowerSource)
    && Number(flatManpowerSource) >= 0
    ? round2(Number(flatManpowerSource))
    : null;

  const facilityYields = { ...SUPPLY_NUMBERS.facilityYields };
  if (isPlainObject(source.facilityYields)) {
    for (const [rawType, rawValue] of Object.entries(source.facilityYields)) {
      const type = fold(rawType);
      if (!type) continue;
      if (!finiteNum(rawValue) || Number(rawValue) < 0) continue;
      facilityYields[type] = round2(Number(rawValue));
    }
  }

  return {
    ...SUPPLY_NUMBERS,
    version,
    startingStockMultiplier: multiplier,
    flatCityYield,
    startingStockOverrides,
    startingManpowerOverrides,
    facilityYields,
    ...(startingStockFlat !== null ? { startingStockFlat } : {}),
    ...(startingManpowerFlat !== null ? { startingManpowerFlat } : {}),
  };
};

// A scenario uses supply when it has at least one key settlement, or when it
// carries a supply-rules object. A save from before Stage 2 has neither and is
// left completely untouched (no starvation, no supply block).
export const supplyActive = (world) => {
  if (!world || typeof world !== "object") return false;
  if (isPlainObject(world.supplyRules)) return true;
  const raw = world.keySettlements;
  if (Array.isArray(raw)) return raw.some((entry) => isPlainObject(entry));
  if (isPlainObject(raw)) {
    return Object.values(raw).some((value) => (
      Array.isArray(value)
        ? value.some((entry) => isPlainObject(entry))
        : isPlainObject(value)
    ));
  }
  return false;
};

// ---- key settlements and regional control -----------------------------------

// Normalise `world.keySettlements` into `{ [regionId]: [entry, ...] }`.
// Accepts the canonical object-of-arrays and a flat array of entries. Every
// entry gains the documented defaults; nothing is shared with the input.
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

// The controller a key settlement has right now: an explicit `controller`
// wins, then the region's nominal owner, then the settlement's own owner.
const controllerOfKey = (entry, overrides) => (
  clean(entry?.controller)
  || clean(mapLookup(overrides, entry?.regionId))
  || clean(entry?.ownerCode)
  || ""
);

const regionOverridesOf = (world) => (
  isPlainObject(world?.regionOwnershipOverrides) ? world.regionOwnershipOverrides : {}
);

// Every key settlement, flat, with its controller resolved. Fresh objects.
export const keySettlementList = (world) => {
  const groups = normalizeKeySettlements(world?.keySettlements);
  const overrides = regionOverridesOf(world);
  const list = [];
  for (const entries of Object.values(groups)) {
    for (const entry of entries) {
      list.push({ ...entry, controller: controllerOfKey(entry, overrides) });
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

// Control of each region: all keys held by the same controller means that
// controller holds the region; keys split between controllers means the
// region is contested; a region with no keys is held by its nominal owner
// (`regionOwnershipOverrides`) and is not contested. Stage 2 never alters
// control itself.
export const regionControlMap = (world) => {
  const groups = normalizeKeySettlements(world?.keySettlements);
  const overrides = regionOverridesOf(world);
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

  const out = {};
  for (const regionId of regionIds) {
    const entries = groupByFold.get(fold(regionId)) || [];
    if (!entries.length) {
      out[regionId] = { controller: clean(mapLookup(overrides, regionId)), contested: false };
      continue;
    }
    const controllers = entries.map((entry) => controllerOfKey(entry, overrides));
    const distinct = new Set(controllers.map((name) => fold(name)));
    if (distinct.size <= 1) {
      out[regionId] = { controller: controllers[0] || "", contested: false };
    } else {
      out[regionId] = { controller: "", contested: true };
    }
  }
  return out;
};

// ---- sources: what a polity's controlled key settlements and facilities yield ----

const cityYieldOf = (population, rules) => {
  if (rules.flatCityYield !== null) return round2(rules.flatCityYield);
  const people = Math.max(0, num(population, 0));
  return Math.max(
    0,
    Math.round(SUPPLY_NUMBERS.cityYieldBase + people / SUPPLY_NUMBERS.cityYieldPopulationDivisor),
  );
};

const regionControlOf = (control, regionId) => {
  const name = clean(regionId);
  if (!name) return null;
  if (isPlainObject(control[name])) return control[name];
  const target = fold(name);
  for (const [key, value] of Object.entries(control)) {
    if (fold(key) === target) return value;
  }
  return null;
};

// A polity's supply base from the current world:
//   cities       controlled key settlements, each with its daily yield
//   facilities   positive-yield economy tokens in controlled, non-contested regions
//   cityYield / facilityYield / dailyYield / manpowerContribution
// A contested region yields no facility bonus to anyone (each side keeps the
// key settlements it actually holds); a key settlement yields to its controller.
// Offices and welfare give no supply, and are not listed as facilities.
export const controlledSources = (world, polity) => {
  const rules = normalizeSupplyRules(world?.supplyRules);
  const target = fold(polity);
  const cities = [];
  const facilities = [];
  let cityYield = 0;
  let facilityYield = 0;
  let manpowerContribution = 0;

  if (target) {
    for (const key of keySettlementList(world)) {
      if (fold(key.controller) !== target) continue;
      const cityYieldValue = cityYieldOf(key.population, rules);
      cities.push({
        id: key.id,
        name: key.name,
        regionId: key.regionId,
        population: key.population,
        yield: cityYieldValue,
      });
      cityYield += cityYieldValue;
      manpowerContribution += Math.max(0, num(key.population, 0)) / SUPPLY_NUMBERS.manpowerPopulationDivisor;
    }

    const control = regionControlMap(world);
    const rawInstances = world?.economyDefinition?.tokens?.instances;
    const instances = Array.isArray(rawInstances) ? rawInstances : [];
    for (const instance of instances) {
      if (!isPlainObject(instance)) continue;
      const regionId = clean(instance.region || instance.regionId || "");
      const region = regionControlOf(control, regionId);
      if (!region || region.contested || fold(region.controller) !== target) continue;
      const type = fold(instance.type);
      const value = num(rules.facilityYields[type], 0);
      if (!(value > 0)) continue;
      facilities.push({
        tokenId: clean(instance.id || instance.tokenId || ""),
        type,
        regionId: clean(regionId),
        yield: round2(value),
      });
      facilityYield += value;
    }
  }

  return {
    cities,
    facilities,
    cityYield: round2(cityYield),
    facilityYield: round2(facilityYield),
    dailyYield: round2(cityYield + facilityYield),
    manpowerContribution: round2(manpowerContribution),
  };
};

// ---- upkeep and readiness ---------------------------------------------------

// Supply points a formation burns per day:
//   naval 0 (its fleet pool is out of scope), air 10 per wing,
//   land 10 × echelon weight × class multiplier × strength/100, rounded to 2dp.
export const unitUpkeepPerDay = (unit) => {
  if (!unit || typeof unit !== "object") return 0;
  const type = fold(unit.type);
  const klass = maneuverClassOf(unit);
  if (type === "naval" || klass === "naval") return 0;
  if (type === "air" || klass === "air") return SUPPLY_NUMBERS.airWingUpkeepPerDay;
  const multiplier = SUPPLY_NUMBERS.classUpkeep[klass] ?? 1;
  const weight = echelonWeight(unit);
  const strength = clamp(num(unit.strength, 100), 0, 100);
  return round2(SUPPLY_NUMBERS.baseUpkeepPerBattalion * weight * multiplier * strength / 100);
};

// Total daily upkeep of a polity's formations (defeated formations cost
// nothing; they are off the map).
export const totalUpkeepPerDay = (world, polity) => {
  const target = fold(polity);
  if (!target) return 0;
  const units = Array.isArray(world?.units) ? world.units : [];
  let total = 0;
  for (const unit of units) {
    if (!isPlainObject(unit)) continue;
    if (fold(unitOwner(unit)) !== target) continue;
    if (fold(unit.status) === "defeated") continue;
    total += unitUpkeepPerDay(unit);
  }
  return round2(total);
};

// Readiness 0–100; a formation with no stored readiness (older saves, fresh
// fixtures) reads as fully ready.
export const readinessOf = (unit) => {
  const raw = unit && typeof unit === "object" ? unit.readiness : undefined;
  return round2(clamp(finiteNum(raw) ? Number(raw) : SUPPLY_NUMBERS.readinessStart, 0, 100));
};

// At 60% or lower a formation is combat ineffective: no Attack, Capture or
// Support, and reduced power.
export const isCombatIneffective = (unit) => (
  readinessOf(unit) <= SUPPLY_NUMBERS.combatIneffectiveAtOrBelow
);

// Combat power multiplier for a group of formations:
// 0.5 + 0.5 × average readiness / 100  (100 → 1.0, 60 → 0.8, 0 → 0.5).
// An empty group is neutral (1.0).
export const readinessPowerFactor = (units) => {
  const list = Array.isArray(units) ? units.filter((unit) => unit && typeof unit === "object") : [];
  if (!list.length) return 1;
  const average = list.reduce((sum, unit) => sum + readinessOf(unit), 0) / list.length;
  return 0.5 + 0.5 * (average / 100);
};

// ---- world polities and the supply state -----------------------------------

// Every polity the world knows: owners of units, owners/controllers of key
// settlements, nominal region owners and `ownerCodes`. Deduplicated without
// regard to case, in deterministic first-seen order.
const worldPolities = (world) => {
  const out = [];
  const seen = new Set();
  const add = (value) => {
    const name = clean(value);
    const key = fold(name);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(name);
  };

  const units = Array.isArray(world?.units) ? world.units : [];
  for (const unit of units) {
    if (isPlainObject(unit)) add(unitOwner(unit));
  }

  const overrides = regionOverridesOf(world);
  const groups = normalizeKeySettlements(world?.keySettlements);
  for (const entries of Object.values(groups)) {
    for (const entry of entries) {
      add(controllerOfKey(entry, overrides));
      add(entry.ownerCode);
    }
  }

  for (const value of Object.values(overrides)) add(value);

  const codes = world?.ownerCodes;
  if (Array.isArray(codes)) {
    for (const code of codes) add(code);
  } else if (isPlainObject(codes)) {
    for (const value of Object.values(codes)) add(value);
  }
  return out;
};

const overrideFor = (map, polity) => {
  const value = mapLookup(map, polity);
  return finiteNum(value) ? Number(value) : null;
};

const supplyEntryFor = (supply, polity) => {
  if (!isPlainObject(supply)) return null;
  const target = fold(polity);
  if (!target) return null;
  for (const [key, value] of Object.entries(supply)) {
    if (fold(key) === target && isPlainObject(value)) return { key, state: value };
  }
  return null;
};

// Return a new world whose `world.supply` has a complete, normalised entry for
// every polity:
//   { stock, cap, dailyYield, dailyUpkeep, manpowerPool, manpowerBase,
//     shortfall, shortfallDays, lastTickDate, lastTickRound }
// Existing values (stock, pool, base, last tick, shortfall) are preserved;
// current yields, upkeep and cap are recomputed from the world. A brand-new
// polity starts with `startingStockOverrides[polity] ?? round(yield × 3)`
// (cap at least the override) and `startingManpowerOverrides[polity] ??`
// `population / 100`. Inactive worlds are returned untouched — the very same
// object, with no `supply` added.
export const ensureSupplyState = (world) => {
  if (!supplyActive(world)) return world;
  const rules = normalizeSupplyRules(world?.supplyRules);
  const previousRaw = isPlainObject(world?.supply) ? world.supply : {};
  const previous = new Map();
  for (const [rawKey, rawState] of Object.entries(previousRaw)) {
    if (!isPlainObject(rawState)) continue;
    const key = clean(rawKey);
    if (!key) continue;
    previous.set(fold(key), { key, state: rawState });
  }

  const buildEntry = (polity) => {
    const sources = controlledSources(world, polity);
    const dailyYield = round2(sources.dailyYield);
    const dailyUpkeep = totalUpkeepPerDay(world, polity);
    const overrideStock = overrideFor(rules.startingStockOverrides, polity)
      ?? (rules.startingStockFlat ?? null);
    const overridePool = overrideFor(rules.startingManpowerOverrides, polity)
      ?? (rules.startingManpowerFlat ?? null);
    const multipliedStock = Math.round(dailyYield * rules.startingStockMultiplier);
    const initialStock = round2(overrideStock ?? multipliedStock);
    const cap = round2(Math.max(multipliedStock, overrideStock ?? 0));
    const initialPool = round2(overridePool ?? sources.manpowerContribution);
    const prev = previous.get(fold(polity))?.state;

    return {
      stock: prev && finiteNum(prev.stock) ? round2(Math.max(0, Number(prev.stock))) : initialStock,
      cap,
      dailyYield,
      dailyUpkeep,
      manpowerPool: prev && finiteNum(prev.manpowerPool)
        ? round2(Math.max(0, Number(prev.manpowerPool)))
        : initialPool,
      manpowerBase: prev && finiteNum(prev.manpowerBase)
        ? round2(Number(prev.manpowerBase))
        : round2(sources.manpowerContribution),
      shortfall: prev && finiteNum(prev.shortfall)
        ? round6(clamp(Number(prev.shortfall), 0, 1))
        : 0,
      shortfallDays: prev && finiteNum(prev.shortfallDays)
        ? round2(Math.max(0, Number(prev.shortfallDays)))
        : 0,
      lastTickDate: prev && typeof prev.lastTickDate === "string" ? clean(prev.lastTickDate) : "",
      lastTickRound: prev && finiteNum(prev.lastTickRound)
        ? Math.max(0, Math.trunc(Number(prev.lastTickRound)))
        : 0,
    };
  };

  const supply = {};
  const used = new Set();
  for (const polity of worldPolities(world)) {
    supply[polity] = buildEntry(polity);
    used.add(fold(polity));
  }
  // Keep state for a polity that still has a pool but no discoverable owners
  // any more, rather than silently dropping its stock.
  for (const [keyFold, { key }] of previous) {
    if (used.has(keyFold)) continue;
    supply[key] = buildEntry(key);
    used.add(keyFold);
  }
  return { ...world, supply };
};

// ---- the tick ----------------------------------------------------------------

const shortfallTitle = (polity) => `Supply shortfall for ${polity}`;
const restoredTitle = (polity) => `Supply restored for ${polity}`;
const ineffectiveTitle = (polity, count) => `${count} formation${count === 1 ? "" : "s"} of ${polity} combat ineffective`;
const attritionTitle = (polity) => `Attrition for ${polity} at zero readiness`;

const makeSupplyEvent = ({
  date,
  polity,
  kind,
  title,
  description,
  importance,
  player,
  round,
}) => ({
  id: `engine-supply-${eventDateCode(date)}-${slug(polity)}-${kind}`,
  date: clean(date),
  title,
  description,
  source: "engine",
  kind: "engine",
  tags: ["Economy"],
  importance,
  notable: false,
  playerRelated: Boolean(player) && samePolity(polity, player),
  code: SUPPLY_EVENT_CODES[kind],
  polity,
  resource: "supply",
  round,
});

const AT_ZERO_REASONS = Object.freeze({
  shortfall: "Supply shortfall",
});

// Advance supply over `elapsedDays` (fractional days are proportional):
//   1. Per polity: stock += yield × dt, then pay upkeep × dt. If the pool
//      cannot cover upkeep, stock is 0 and `shortfall` is the unpaid share
//      (0..1); otherwise the surplus refills stock up to the cap.
//   2. Every non-defeated unit: readiness −= 40 × shortfall × dt under
//      shortfall, or +10 × dt when fully supplied and not in contact
//      (status not engaged/withdrawing/routed, no `committedTo`); clamped
//      0..100. A unit whose readiness ends the tick at 0 loses 1% strength
//      per day; at 0 strength it is marked defeated.
//   3. Manpower: the controlled contribution is compared with the stored
//      `manpowerBase`; the difference moves the pool (never below 0). Spending
//      on raising/reinforcing is therefore kept, and losing or gaining a key
//      settlement changes the pool by that settlement's population / 100.
//   4. Unit fields `readiness` (2dp), `upkeepPerDay` and `supplyState`
//      ("ineffective" / "shortfall" / "supplied") are stored on every
//      non-defeated formation.
//   5. Coalesced events, one per polity and kind per date: entering shortfall,
//      supply restored, newly combat-ineffective formations, zero-readiness
//      attrition. Never one event per unit.
// Returns { world, events, reports }. Inputs are never mutated. `reports`
// holds { polity, shortfall, stock, yield, upkeep, ineffectiveUnitIds }.
export const advanceSupply = (world, options = {}) => {
  if (!supplyActive(world)) return { world, events: [], reports: [] };
  const opts = isPlainObject(options) ? options : {};
  const elapsed = num(opts.elapsedDays, 0);
  const dt = elapsed > 0 ? elapsed : 0;
  const roundInt = finiteNum(opts.round) ? Math.max(0, Math.trunc(Number(opts.round))) : 0;
  const eventDate = clean(opts.date || opts.toDate || opts.fromDate || "");
  const tickDate = clean(opts.toDate || opts.date || opts.fromDate || "");
  const player = clean(
    opts.player || opts.playerCode || world?.playerCode || world?.playerPolity || world?.player || "",
  );

  const ensured = ensureSupplyState(world);
  const polities = Object.keys(ensured.supply);
  const nextSupply = {};
  const ticks = new Map();
  const tallies = new Map();

  for (const polity of polities) {
    const state = ensured.supply[polity];
    const key = fold(polity);
    const prevShortfall = round6(clamp(num(state.shortfall, 0), 0, 1));
    const sources = controlledSources(world, polity);
    const contribution = round2(sources.manpowerContribution);

    let stock;
    let shortfall;
    let shortfallDays;
    if (dt > 0) {
      const available = state.stock + state.dailyYield * dt;
      const required = state.dailyUpkeep * dt;
      if (available >= required) {
        stock = round2(Math.min(state.cap, available - required));
        shortfall = 0;
        shortfallDays = 0;
      } else {
        stock = 0;
        shortfall = round6(clamp((required - available) / Math.max(required, 1e-9), 0, 1));
        shortfallDays = round2(state.shortfallDays + dt);
      }
    } else {
      // A zero-length tick changes nothing in the pool.
      stock = round2(state.stock);
      shortfall = prevShortfall;
      shortfallDays = round2(state.shortfallDays);
    }

    // The delta against the stored base keeps spending sticky and moves with
    // control of key settlements.
    const base = finiteNum(state.manpowerBase) ? Number(state.manpowerBase) : contribution;
    const poolBefore = finiteNum(state.manpowerPool) ? Number(state.manpowerPool) : contribution;
    const manpowerPool = round2(Math.max(0, poolBefore + (contribution - base)));

    const nextState = {
      ...state,
      stock,
      cap: state.cap,
      dailyYield: round2(state.dailyYield),
      dailyUpkeep: round2(state.dailyUpkeep),
      manpowerPool,
      manpowerBase: contribution,
      shortfall,
      shortfallDays,
      lastTickDate: tickDate,
      lastTickRound: roundInt,
    };
    nextSupply[polity] = nextState;
    ticks.set(key, { polity, prevShortfall, state: nextState, tickUpkeep: nextState.dailyUpkeep });
    tallies.set(key, { ineffectiveNew: 0, attrition: 0, ineffectiveIds: [] });
  }

  const inputUnits = Array.isArray(world.units) ? world.units : [];
  const nextUnits = inputUnits.map((unit) => {
    if (!isPlainObject(unit)) return unit;
    const ownerKey = fold(unitOwner(unit));
    const tick = ticks.get(ownerKey);
    const tally = tallies.get(ownerKey);
    if (!tick || !tally) return unit;
    if (fold(unit.status) === "defeated") return unit;

    const wasIneffective = isCombatIneffective(unit);
    const shortfall = tick.state.shortfall;
    let readiness = readinessOf(unit);
    let strength = clamp(num(unit.strength, 100), 0, 100);
    let defeatedNow = false;

    if (dt > 0) {
      if (shortfall > 0) {
        readiness -= SUPPLY_NUMBERS.readinessShortfallPerDay * shortfall * dt;
      } else {
        const status = fold(unit.status);
        const inContact = status === "engaged"
          || status === "withdrawing"
          || status === "routed"
          || clean(unit.committedTo) !== "";
        if (!inContact) readiness += SUPPLY_NUMBERS.readinessRecoveryPerDay * dt;
      }
      readiness = round2(clamp(readiness, 0, 100));

      if (readiness <= 0) {
        const nextStrength = Math.max(0, strength - SUPPLY_NUMBERS.zeroReadinessAttritionPerDay * dt);
        if (nextStrength < strength) tally.attrition += 1;
        strength = round2(nextStrength);
        if (nextStrength <= 0) {
          strength = 0;
          defeatedNow = true;
        }
      }
    } else {
      readiness = round2(clamp(readiness, 0, 100));
    }

    const updated = { ...unit, strength: round2(clamp(strength, 0, 100)), readiness };
    if (defeatedNow) updated.status = "defeated";
    const nowIneffective = readiness <= SUPPLY_NUMBERS.combatIneffectiveAtOrBelow;
    if (!wasIneffective && nowIneffective) tally.ineffectiveNew += 1;
    if (nowIneffective && clean(unit.id)) tally.ineffectiveIds.push(clean(unit.id));
    updated.upkeepPerDay = unitUpkeepPerDay(updated);
    updated.supplyState = nowIneffective
      ? "ineffective"
      : (shortfall > 0 ? "shortfall" : "supplied");
    return updated;
  });

  const nextWorld = { ...ensured, units: nextUnits, supply: nextSupply };
  // Keep each polity's stored upkeep equal to what its formations cost now
  // (zero-readiness attrition can lower a formation's strength, and therefore
  // its upkeep, during the tick). The tick itself was paid at `tickUpkeep`.
  for (const polity of polities) {
    const tick = ticks.get(fold(polity));
    tick.state.dailyUpkeep = totalUpkeepPerDay(nextWorld, polity);
  }

  const events = [];
  const seenEventIds = new Set();
  const pushEvent = (event) => {
    if (seenEventIds.has(event.id)) return;
    seenEventIds.add(event.id);
    events.push(event);
  };

  const reports = [];
  for (const polity of polities) {
    const key = fold(polity);
    const tick = ticks.get(key);
    const tally = tallies.get(key);
    const state = tick.state;

    if (dt > 0) {
      if (tick.prevShortfall <= 0 && state.shortfall > 0) {
        pushEvent(makeSupplyEvent({
          date: eventDate,
          polity,
          kind: "shortfall",
          title: shortfallTitle(polity),
          description: `Supplies have run short for ${polity}. Its formations lose readiness until supply recovers.`,
          importance: "major",
          player,
          round: roundInt,
        }));
      } else if (tick.prevShortfall > 0 && state.shortfall <= 0) {
        pushEvent(makeSupplyEvent({
          date: eventDate,
          polity,
          kind: "restored",
          title: restoredTitle(polity),
          description: `Supplies are flowing again for ${polity}. Formations out of contact can recover readiness.`,
          importance: "minor",
          player,
          round: roundInt,
        }));
      }
    }

    if (tally.ineffectiveNew > 0) {
      pushEvent(makeSupplyEvent({
        date: eventDate,
        polity,
        kind: "ineffective",
        title: ineffectiveTitle(polity, tally.ineffectiveNew),
        description: `Readiness is ${SUPPLY_NUMBERS.combatIneffectiveAtOrBelow}% or lower, so ${tally.ineffectiveNew === 1 ? "this formation cannot" : "these formations cannot"} attack or support until resupplied.`,
        importance: "major",
        player,
        round: roundInt,
      }));
    }

    if (tally.attrition > 0) {
      pushEvent(makeSupplyEvent({
        date: eventDate,
        polity,
        kind: "attrition",
        title: attritionTitle(polity),
        description: `${tally.attrition} formation${tally.attrition === 1 ? "" : "s"} of ${polity} ${tally.attrition === 1 ? "is" : "are"} losing strength at zero readiness.`,
        importance: "major",
        player,
        round: roundInt,
      }));
    }

    reports.push({
      polity,
      shortfall: state.shortfall,
      stock: state.stock,
      yield: state.dailyYield,
      upkeep: tick.tickUpkeep,
      ineffectiveUnitIds: tally.ineffectiveIds.slice(),
    });
  }

  return { world: nextWorld, events, reports };
};

// ---- overview: what the panel and the AI read -------------------------------

const overviewUnit = (unit) => ({
  id: clean(unit.id),
  name: clean(unit.name),
  readiness: readinessOf(unit),
  upkeepPerDay: unitUpkeepPerDay(unit),
  combatIneffective: isCombatIneffective(unit),
  status: clean(unit.status) || "idle",
  strength: round2(clamp(num(unit.strength, 100), 0, 100)),
  echelon: normalizeEchelon(unit.echelon) || "",
  maneuverClass: maneuverClassOf(unit) || "",
  ownerCode: unitOwner(unit),
});

// Everything the Supply & Manpower panel (and the AI report) needs, computed
// from the current world without touching it. `{ polity }` narrows the view to
// one power (its polities row, units and controlled key settlements).
// `shortfall` and `shortfallRatio` are the same 0..1 ratio stored by the last
// tick; `net = dailyYield − dailyUpkeep`. Returns null when supply is inactive.
export const supplyOverview = (world, { polity = "" } = {}) => {
  if (!supplyActive(world)) return null;
  const rules = normalizeSupplyRules(world?.supplyRules);
  const virtual = ensureSupplyState(world);
  const allPolities = worldPolities(world);
  for (const key of Object.keys(virtual.supply)) {
    if (!allPolities.some((name) => fold(name) === fold(key))) allPolities.push(key);
  }

  const wanted = fold(polity);
  const selected = wanted ? allPolities.filter((name) => fold(name) === wanted) : allPolities;
  const keys = keySettlementList(world);
  const allUnits = Array.isArray(world.units) ? world.units : [];

  const buildRow = (name) => {
    const sources = controlledSources(world, name);
    const entry = supplyEntryFor(virtual.supply, name);
    const state = entry?.state ?? {
      stock: 0,
      cap: 0,
      dailyYield: sources.dailyYield,
      dailyUpkeep: totalUpkeepPerDay(world, name),
      manpowerPool: sources.manpowerContribution,
      manpowerBase: sources.manpowerContribution,
      shortfall: 0,
    };
    const ownUnits = allUnits.filter((unit) => isPlainObject(unit) && samePolity(unitOwner(unit), name));
    const unitRows = ownUnits.map(overviewUnit);
    const keyRows = keys.filter((key) => samePolity(key.controller, name)).map((key) => ({ ...key }));
    const shortfallRatio = round6(clamp(num(state.shortfall, 0), 0, 1));
    return {
      polity: name,
      stock: round2(num(state.stock, 0)),
      cap: round2(num(state.cap, 0)),
      dailyYield: round2(num(state.dailyYield, sources.dailyYield)),
      dailyUpkeep: round2(num(state.dailyUpkeep, 0)),
      net: round2(num(state.dailyYield, sources.dailyYield) - num(state.dailyUpkeep, 0)),
      shortfall: shortfallRatio,
      shortfallRatio,
      manpowerPool: round2(num(state.manpowerPool, 0)),
      manpowerBase: round2(num(state.manpowerBase, 0)),
      cityYield: sources.cityYield,
      facilityYield: sources.facilityYield,
      sources,
      unitsCount: unitRows.length,
      ineffectiveCount: unitRows.filter((row) => row.combatIneffective).length,
      keySettlements: keyRows,
      facilities: sources.facilities.map((facility) => ({ ...facility })),
      units: unitRows,
    };
  };

  const polities = selected.map(buildRow);
  const visibleUnits = wanted
    ? allUnits.filter((unit) => isPlainObject(unit) && samePolity(unitOwner(unit), wanted))
    : allUnits;
  const visibleKeys = wanted ? keys.filter((key) => samePolity(key.controller, wanted)) : keys;

  return {
    active: true,
    rules,
    polities,
    units: visibleUnits.filter(isPlainObject).map(overviewUnit),
    keySettlements: visibleKeys.map((key) => ({ ...key })),
  };
};

// ---- manpower: raising and reinforcing formations ---------------------------

// Establishment in manpower points: 1,000 per battalion-equivalent
// (battalion 1,000; brigade 3,000; division 9,000). Accepts a unit or an
// echelon id; an unknown/absent formation reads as one battalion.
export const formationManpowerCost = (unitOrEchelon) => (
  Math.round(echelonWeight(unitOrEchelon) * SUPPLY_NUMBERS.raisingCostPerBattalion)
);

// Manpower to restore `strengthRestored` points: ceil(restored/100 × establishment).
export const reinforceManpowerCost = (unit, strengthRestored) => {
  const restored = clamp(num(strengthRestored, 0), 0, 100);
  if (restored <= 0) return 0;
  const establishment = formationManpowerCost(unit);
  return Math.max(0, Math.ceil((restored / 100) * establishment - 1e-9));
};

const ordinalName = (owner, klass, echelon, units) => {
  let count = 0;
  for (const unit of units) {
    if (!isPlainObject(unit)) continue;
    if (!samePolity(unitOwner(unit), owner)) continue;
    if (normalizeEchelon(unit.echelon) !== echelon) continue;
    if (maneuverClassOf(unit) !== klass) continue;
    count += 1;
  }
  const classLabel = MANEUVER_CLASSES[klass]?.label ?? "Infantry";
  const echelonLabel = ECHELONS[echelon]?.label ?? "Battalion";
  return `${ordinal(count + 1)} ${classLabel} ${echelonLabel}`;
};

const uniqueUnitId = (base, units) => {
  const taken = new Set(units.map((unit) => clean(unit?.id)).filter(Boolean));
  if (!taken.has(base)) return base;
  for (let suffix = 2; suffix < 10000; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base}-${units.length + 2}`;
};

const compositionOf = (klass, echelon) => {
  const weight = ECHELONS[echelon]?.weight ?? 1;
  const noun = CLASS_COMPOSITION_NOUN[klass] ?? "infantry";
  return `${weight} ${noun} ${weight === 1 ? "battalion" : "battalions"}`;
};

// Raise a new full-strength land formation in one of the owner's controlled key
// settlements, paid from the manpower pool. `cityId` may be a key settlement id
// or its city name. `player`, when given, must match `owner`. No formation cap
// exists: only manpower (and the supply the new formation will draw) limits it.
// Returns { ok: true, world, unit, cost } or { ok: false, error } in words.
export const raiseFormation = (world, options = {}) => {
  if (!supplyActive(world)) return { ok: false, error: SUPPLY_MESSAGES.noSupply };
  const opts = isPlainObject(options) ? options : {};
  const ownerInput = clean(opts.owner);
  if (!ownerInput) return { ok: false, error: SUPPLY_MESSAGES.noOwner };
  const player = clean(opts.player);
  if (player && !samePolity(ownerInput, player)) return { ok: false, error: SUPPLY_MESSAGES.notMine };

  const echelon = normalizeEchelon(opts.echelon ?? "battalion");
  if (!echelon) return { ok: false, error: SUPPLY_MESSAGES.badEchelon };
  const klass = normalizeManeuverClass(opts.maneuverClass ?? "infantry");
  if (!klass || !RAISABLE_CLASSES.includes(klass)) return { ok: false, error: SUPPLY_MESSAGES.badClass };

  const cityRef = clean(opts.cityId ?? opts.city ?? "");
  if (!cityRef) return { ok: false, error: SUPPLY_MESSAGES.noCity };
  const keys = keySettlementList(world);
  const city = keys.find((entry) => entry.id === cityRef)
    || keys.find((entry) => fold(entry.id) === fold(cityRef))
    || keys.find((entry) => fold(entry.name) === fold(cityRef) || fold(entry.city) === fold(cityRef));
  if (!city) return { ok: false, error: SUPPLY_MESSAGES.noCity };
  if (!samePolity(city.controller, ownerInput)) return { ok: false, error: SUPPLY_MESSAGES.notOwnCity };

  // Use the world's own spelling of the polity when it is known.
  const canonicalOwner = worldPolities(world).find((name) => samePolity(name, ownerInput)) || ownerInput;
  const ensured = ensureSupplyState(world);
  const entry = supplyEntryFor(ensured.supply, canonicalOwner);
  if (!entry) return { ok: false, error: SUPPLY_MESSAGES.noOwner };

  const cost = formationManpowerCost(echelon);
  if (Number(entry.state.manpowerPool || 0) + 1e-9 < cost) {
    return { ok: false, error: SUPPLY_MESSAGES.insufficientManpower };
  }

  const units = Array.isArray(ensured.units) ? ensured.units : [];
  const roundInt = finiteNum(opts.round) ? Math.max(0, Math.trunc(Number(opts.round))) : 0;
  const name = clean(opts.name, 120) || ordinalName(canonicalOwner, klass, echelon, units);
  const id = uniqueUnitId(`unit-${slug(canonicalOwner)}-${slug(name)}-r${roundInt}`, units);
  const upkeep = unitUpkeepPerDay({ type: CLASS_UNIT_TYPE[klass], maneuverClass: klass, echelon, strength: 100 });
  const cityState = entry.state;
  const unit = {
    id,
    name,
    type: CLASS_UNIT_TYPE[klass],
    ownerCode: canonicalOwner,
    strength: 100,
    lng: city.lng,
    lat: city.lat,
    regionId: city.regionId,
    status: "idle",
    posture: "holding",
    composition: compositionOf(klass, echelon),
    source: "player",
    echelon,
    maneuverClass: klass,
    readiness: SUPPLY_NUMBERS.readinessStart,
    upkeepPerDay: upkeep,
    supplyState: num(cityState.shortfall, 0) > 0 ? "shortfall" : "supplied",
  };

  const nextUnits = [...units, unit];
  const nextWorld = { ...ensured, units: nextUnits };
  nextWorld.supply = {
    ...ensured.supply,
    [entry.key]: {
      ...cityState,
      manpowerPool: round2(Math.max(0, Number(cityState.manpowerPool || 0) - cost)),
      dailyUpkeep: totalUpkeepPerDay(nextWorld, canonicalOwner),
    },
  };
  return { ok: true, world: nextWorld, unit, cost };
};

// Reinforce one of the player's own land formations from the manpower pool,
// restoring up to `amount` strength points (default: as many as fit under 100)
// and never above 100. Cost is ceil((restored/100) × establishment). Returns
// { ok: true, world, unit, cost, restored } or { ok: false, error }.
export const reinforceFormation = (world, options = {}) => {
  if (!supplyActive(world)) return { ok: false, error: SUPPLY_MESSAGES.noSupply };
  const opts = isPlainObject(options) ? options : {};
  const targetId = clean(opts.unitId);
  const units = Array.isArray(world.units) ? world.units : [];
  let index = -1;
  if (targetId) {
    index = units.findIndex((unit) => isPlainObject(unit) && clean(unit.id) === targetId);
    if (index < 0) index = units.findIndex((unit) => isPlainObject(unit) && fold(unit.id) === fold(targetId));
  }
  if (index < 0) return { ok: false, error: SUPPLY_MESSAGES.unknownUnit };
  const unit = units[index];

  const owner = unitOwner(unit);
  if (!owner) return { ok: false, error: SUPPLY_MESSAGES.noOwner };
  const player = clean(opts.player);
  if (player && !samePolity(owner, player)) return { ok: false, error: SUPPLY_MESSAGES.notMine };

  const klass = maneuverClassOf(unit);
  const type = fold(unit.type);
  if (type === "naval" || type === "air" || klass === "naval" || klass === "air") {
    return { ok: false, error: SUPPLY_MESSAGES.notLand };
  }

  const status = fold(unit.status);
  if (status === "pending") return { ok: false, error: SUPPLY_MESSAGES.pending };
  if (status === "defeated") return { ok: false, error: SUPPLY_MESSAGES.defeated };

  if (!finiteNum(unit.strength)) return { ok: false, error: SUPPLY_MESSAGES.invalidUnit };
  const strength = clamp(Number(unit.strength), 0, 100);
  if (strength >= 100) return { ok: false, error: SUPPLY_MESSAGES.alreadyFull };

  const rawAmount = opts.amount === undefined || opts.amount === null || opts.amount === ""
    ? 100
    : opts.amount;
  if (!finiteNum(rawAmount) || Number(rawAmount) <= 0) {
    return { ok: false, error: SUPPLY_MESSAGES.invalidUnit };
  }
  const requested = clamp(Number(rawAmount), 0, 100);
  const restored = round2(Math.min(100 - strength, requested));
  if (restored <= 0) return { ok: false, error: SUPPLY_MESSAGES.alreadyFull };

  const cost = reinforceManpowerCost(unit, restored);
  const canonicalOwner = worldPolities(world).find((name) => samePolity(name, owner)) || owner;
  const ensured = ensureSupplyState(world);
  const entry = supplyEntryFor(ensured.supply, canonicalOwner);
  if (!entry) return { ok: false, error: SUPPLY_MESSAGES.noOwner };
  if (Number(entry.state.manpowerPool || 0) + 1e-9 < cost) {
    return { ok: false, error: SUPPLY_MESSAGES.insufficientManpower };
  }

  const nextStrength = round2(clamp(strength + restored, 0, 100));
  const updated = {
    ...unit,
    strength: nextStrength,
    upkeepPerDay: unitUpkeepPerDay({ ...unit, strength: nextStrength }),
  };
  const nextUnits = units.slice();
  nextUnits[index] = updated;
  const nextWorld = { ...ensured, units: nextUnits };
  nextWorld.supply = {
    ...ensured.supply,
    [entry.key]: {
      ...entry.state,
      manpowerPool: round2(Math.max(0, Number(entry.state.manpowerPool || 0) - cost)),
      dailyUpkeep: totalUpkeepPerDay(nextWorld, canonicalOwner),
    },
  };
  return { ok: true, world: nextWorld, unit: updated, cost, restored };
};
