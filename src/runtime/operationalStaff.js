/*! Open Megalomania — fork: deterministic operational staff for AI nations (Stage 4), 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// Stage 4 (contract §3.7): the national staff of every computer-run polity.
// Engine-only and model-driven skips both call `planOperationalStaff` before
// `resolveOperationalTurn`: the staff fills the land formations the player (or
// a model) has not already ordered, declares war only when the coalition policy
// says it makes sense, and raises/reinforces at war from the manpower pool.
//
// One pure call does, in order:
//   1. Wars: each non-player polity with no active war may declare on the best
//      candidate for which `evaluateWarDeclaration` (coalitionPolicy.js) says
//      `declare` — low relations, weaker target after defensive coalitions,
//      weariness and existing wars. No relations (Tiny Planet), round 1 or a
//      zero-day skip mean no declarations. One new war per polity per skip.
//   2. Orders: every non-player polity's land manoeuvre formations that have
//      NO pending order (player, model and staff orders all stand). Wars are
//      declared first, so a formation can act on a war its nation just began.
//      Combat-ineffective or badly supplied formations withdraw or stand down;
//      at war the rest defend a threatened key, capture the nearest undefended
//      (or weak enough) hostile key/site, attack a weaker enemy in reach, or
//      march towards the nearest enemy key/site/threat. At peace there is no
//      movement. Attack/Capture are only ever aimed at someone the polity is
//      already at war with and pass `confirmed: true`; this module never starts
//      a war through an order.
//   3. Raises: a polity at war raises a battalion at its safest controlled key
//      through `raiseFormation` (paying manpower), and when manpower is
//      plentiful reinforces a depleted formation through `reinforceFormation`.
//
// Pure and deterministic: the input world is never mutated, polities and units
// are visited in stable sorted order, and no clock or randomness is read. The
// module never throws on a malformed world (it plans nothing it cannot read).
// Orders carry `origin: "staff"`; Hold clears the order, so it carries none.

import { PLAIN_MEASURE, mapKm, worldMeasureOf } from "../../server/mapDistance.js";
import { echelonWeight, maneuverClassOf } from "./unitEchelons.js";
import { capturableSites, keySettlementList } from "./regionControl.js";
import { siteInBattlefield } from "./siteCapture.js";
import {
  formationManpowerCost,
  raiseFormation,
  reinforceFormation,
  reinforceManpowerCost,
} from "./supply.js";
import {
  UNIT_MAP_MOVE_ARRIVAL_KM,
  applyUnitAttackOrder,
  applyUnitCaptureOrder,
  applyUnitHoldOrder,
  applyUnitMoveOrder,
  applyUnitWithdrawOrder,
  openWarAtOrderIssue,
  warBetween,
} from "./unitMapOrders.js";
import { evaluateWarDeclaration } from "./coalitionPolicy.js";

// The staff's numbers. Exported and frozen so tests and the lead's reports can
// read them, but nothing else should depend on the exact tuning.
export const STAFF_POLICY = Object.freeze({
  // Wars are never declared in round 1 (or before any time has passed).
  minDeclareRound: 2,
  // Caps per polity per skip.
  maxOrdersPerPolity: 24,
  maxRaisesPerPolity: 1,
  // An effective formation attacks an enemy only when its power exceeds the
  // enemy's by this factor, and only within this distance ("in reach").
  attackReachKm: 200,
  attackAdvantage: 1.15,
  // How close an enemy land formation must be to a site to count as cover for
  // that site, and what share of its power a capture needs to be "winnable".
  siteCoverageKm: 120,
  captureSafetyRatio: 1.25,
  undefendedShare: 0.25,
  // An enemy within this distance of one of our key settlements threatens it;
  // a controlled key is "safe" for raising when no enemy is within safeKeyKm.
  keyThreatKm: 120,
  safeKeyKm: 150,
  // A formation is combat-ineffective for the staff below this readiness (the
  // engine's own 60% line), at or below this strength, or when its supply
  // state reads shortfall/ineffective.
  combatIneffectiveReadiness: 60,
  lowStrength: 20,
  // Reinforce a depleted formation below this strength when manpower is
  // plentiful (at least twice the cost and the cost plus 500 in reserve).
  reinforceBelowStrength: 60,
  reinforceReserveManpower: 500,
  // The notes list is bounded like every other engine report.
  maxNotes: 80,
});

const LOW_SUPPLY_STATES = new Set(["shortfall", "ineffective", "unsupplied", "cutoff"]);
const DEFENSE_BLOCKED_STATUSES = new Set(["engaged", "withdrawing", "routed", "pending", "defeated", "capturing"]);

// ---- small pure helpers -----------------------------------------------------

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const finiteNum = (value) => (
  value !== null
  && value !== undefined
  && value !== ""
  && typeof value !== "boolean"
  && Number.isFinite(Number(value))
);
const num = (value, fallback = 0) => (finiteNum(value) ? Number(value) : fallback);
const clamp = (value, least, most) => Math.max(least, Math.min(most, value));

const compareNames = (a, b) => fold(a).localeCompare(fold(b), "en") || clean(a).localeCompare(clean(b), "en");
const unitIdOf = (unit) => clean(unit?.id);
const compareUnits = (a, b) => unitIdOf(a).localeCompare(unitIdOf(b), "en") || clean(a?.name).localeCompare(clean(b?.name), "en");
const unitOwnerOf = (unit) => clean(unit?.ownerCode) || clean(unit?.owner) || clean(unit?.ownerName) || "";
const strengthOf = (unit) => clamp(finiteNum(unit?.strength) ? Number(unit.strength) : 100, 0, 100);
const readinessOfUnit = (unit) => clamp(finiteNum(unit?.readiness) ? Number(unit.readiness) : 100, 0, 100);

// The land arms' weight in the staff's own rough power estimate (not the war
// policy's numbers — that one is coalitionPolicy.js's to own).
const CLASS_POWER = Object.freeze({
  infantry: 1,
  irregular: 0.8,
  armour: 1.5,
  mechanized: 1.4,
  artillery: 0.8,
  garrison: 0.6,
});

const isLandManeuver = (unit) => {
  const type = fold(unit?.type);
  if (type === "naval" || type === "air" || type === "garrison") return false;
  const klass = maneuverClassOf(unit);
  return klass === "infantry" || klass === "irregular" || klass === "armour" || klass === "mechanized";
};

// Any land formation: manoeuvre arms, artillery and garrisons. Garrisons
// cannot be attacked directly and do not manoeuvre, but they defend and cover
// their key settlement/site, so the staff counts them as land power here.
const isLandUnit = (unit) => {
  const type = fold(unit?.type);
  if (type === "naval" || type === "air") return false;
  const klass = maneuverClassOf(unit);
  return klass === "infantry" || klass === "irregular" || klass === "armour" || klass === "mechanized" || klass === "artillery" || klass === "garrison";
};

// A land formation the engine can aim an Attack at: garrisons cannot be
// attacked directly; artillery cannot attack but can be attacked.
const isLandAttackTarget = (unit) => isLandUnit(unit) && fold(unit?.type) !== "garrison" && maneuverClassOf(unit) !== "garrison";

// A formation the staff counts as still fighting: not dead, pending, routed or
// already leaving the line.
const isActiveEnemyUnit = (unit) => {
  if (!isPlainObject(unit)) return false;
  const status = fold(unit.status);
  if (status === "defeated" || status === "pending" || status === "routed" || status === "withdrawing") return false;
  return strengthOf(unit) > 0;
};

const isEffective = (unit) => (
  readinessOfUnit(unit) > STAFF_POLICY.combatIneffectiveReadiness
  && strengthOf(unit) > STAFF_POLICY.lowStrength
  && !LOW_SUPPLY_STATES.has(fold(unit?.supplyState))
);

const isCombatIneffectiveForStaff = (unit) => (
  fold(unit?.status) === "routed"
  || readinessOfUnit(unit) <= STAFF_POLICY.combatIneffectiveReadiness
  || strengthOf(unit) <= STAFF_POLICY.lowStrength
  || LOW_SUPPLY_STATES.has(fold(unit?.supplyState))
);

// Whether `applyUnitHoldOrder` would actually take: a formation with nothing
// to clear and not in the line has nothing to "hold" and the builder refuses
// with "no order", which the staff does not want to record as a refusal.
const holdWouldApply = (unit) => {
  const status = fold(unit?.status);
  return Boolean(clean(unit?.committedTo))
    || status === "engaged"
    || status === "withdrawing"
    || status === "routed"
    || status === "capturing"
    || status === "moving";
};

const canDefend = (unit) => (
  isEffective(unit)
  && !(Number(unit?.withdrawCooldownHours) > 0)
  && !clean(unit?.committedTo)
  && !DEFENSE_BLOCKED_STATUSES.has(fold(unit?.status))
);

const unitPower = (unit) => {
  const classFactor = CLASS_POWER[maneuverClassOf(unit)] ?? 0.5;
  const strength = strengthOf(unit) / 100;
  const readiness = readinessOfUnit(unit) / 100;
  return Number((strength * echelonWeight(unit) * (0.5 + 0.5 * readiness) * classFactor).toFixed(4));
};

const safeMeasure = (world) => {
  try {
    const measure = worldMeasureOf(world);
    return measure && typeof measure === "object" ? measure : PLAIN_MEASURE;
  } catch {
    return PLAIN_MEASURE;
  }
};

const safeKeys = (world) => {
  try {
    const keys = keySettlementList(world);
    return Array.isArray(keys) ? keys.filter(isPlainObject) : [];
  } catch {
    return [];
  }
};

const safeSites = (world) => {
  try {
    const sites = capturableSites(world);
    return Array.isArray(sites) ? sites.filter(isPlainObject) : [];
  } catch {
    return [];
  }
};

const unitsOf = (world) => {
  const units = Array.isArray(world?.units) ? world.units.filter(isPlainObject) : [];
  return units.slice().sort(compareUnits);
};

// Ids of formations that already have a pending order of any origin.
const pendingUnitIds = (world) => {
  const ids = new Set();
  for (const order of Array.isArray(world?.pendingUnitOrders) ? world.pendingUnitOrders : []) {
    if (!isPlainObject(order)) continue;
    const id = clean(order.unitId);
    if (id) ids.add(fold(id));
  }
  return ids;
};

// Case-, punctuation- and diacritic-insensitive identity for an owner token
// (the same idea as ownerNames.ownerIdentityKey): "Côte d'Ivoire", "cote
// divoire" and "COTE D'IVOIRE" are one polity.
const identityKey = (value) => fold(value).normalize("NFD").replace(/[^a-z0-9]+/g, "");

// The polity identity map for one world. A world may spell a polity in
// different places differently: a saved/normalized world can carry short codes
// in region ownership ("RED") while formations and wars say "Redland"; a
// scenario might say "Redland" in one field and its code in another. Every
// alias a polity has in `polityOverrides` (key, name, code, aliases,
// formerNames) resolves here to the spelling the engine uses for that polity
// in its formations, its owner list and its war sides — so whichever
// convention the world keeps (full names or tokens), the staff compares one
// identity. Polities that appear only in the explicit polity list, the key
// settlements, the region ownership overrides or the supply state are added
// as themselves, and everything is deduplicated and sorted stably.
const buildIdentity = (world) => {
  const overrides = isPlainObject(world?.polityOverrides) ? world.polityOverrides : {};
  const rows = [];
  for (const [key, value] of Object.entries(overrides)) {
    const aliases = new Set();
    const addAlias = (alias) => {
      const id = identityKey(alias);
      if (id) aliases.add(id);
    };
    addAlias(key);
    if (isPlainObject(value)) {
      addAlias(value.name);
      addAlias(value.code);
      if (Array.isArray(value.aliases)) for (const alias of value.aliases) addAlias(alias);
      if (Array.isArray(value.formerNames)) for (const alias of value.formerNames) addAlias(alias);
    }
    rows.push({ key, value, aliases, canonical: "" });
  }

  // The spellings the engine itself uses: formation owners, the owner code
  // list and existing war sides. These decide the canonical form of a polity.
  const observed = [];
  const observe = (value) => {
    const name = clean(value, 120);
    const id = identityKey(name);
    if (id) observed.push({ name, id });
  };
  for (const unit of Array.isArray(world?.units) ? world.units : []) {
    if (isPlainObject(unit)) observe(unitOwnerOf(unit));
  }
  const codes = world?.ownerCodes;
  if (Array.isArray(codes)) {
    for (const entry of codes) observe(typeof entry === "object" ? entry?.name || entry?.code : entry);
  } else if (isPlainObject(codes)) {
    for (const entry of Object.values(codes)) observe(isPlainObject(entry) ? entry.name || entry.code : entry);
  }
  for (const war of Array.isArray(world?.wars) ? world.wars : []) {
    if (!isPlainObject(war)) continue;
    for (const side of [war.sideA, war.sideB]) {
      for (const entry of Array.isArray(side) ? side : []) observe(entry);
    }
  }

  for (const row of rows) {
    const match = observed.find((entry) => row.aliases.has(entry.id));
    row.canonical = match ? match.name : (clean(row.value?.name, 120) || clean(row.key, 120));
  }

  const aliasMap = new Map();
  const canonicalValues = [];
  const seeCanonical = (name) => {
    const id = identityKey(name);
    if (id && !canonicalValues.some((entry) => entry.id === id)) canonicalValues.push({ name, id });
  };
  for (const row of rows) {
    for (const alias of row.aliases) {
      if (!aliasMap.has(alias)) aliasMap.set(alias, row.canonical);
    }
    seeCanonical(row.canonical);
  }
  for (const entry of observed) {
    if (!aliasMap.has(entry.id)) aliasMap.set(entry.id, entry.name);
    seeCanonical(aliasMap.get(entry.id) || entry.name);
  }
  const addSource = (value) => {
    const name = clean(value, 120);
    const id = identityKey(name);
    if (!id) return;
    if (!aliasMap.has(id)) aliasMap.set(id, name);
    seeCanonical(aliasMap.get(id));
  };
  const polities = world?.polities;
  if (Array.isArray(polities)) {
    for (const entry of polities) {
      addSource(typeof entry === "string" ? entry : entry?.name || entry?.code || entry?.ownerCode || entry?.polity || entry?.country);
    }
  } else if (isPlainObject(polities)) {
    for (const [key, value] of Object.entries(polities)) addSource(isPlainObject(value) && clean(value.name) ? value.name : key);
  }
  for (const key of safeKeys(world)) {
    addSource(key.controller);
    addSource(key.ownerCode);
  }
  if (isPlainObject(world?.regionOwnershipOverrides)) {
    for (const value of Object.values(world.regionOwnershipOverrides)) addSource(value);
  }
  if (isPlainObject(world?.supply)) {
    for (const key of Object.keys(world.supply)) addSource(key);
  }

  const canonical = (value) => {
    const name = clean(value, 120);
    const id = identityKey(name);
    if (!id) return "";
    return aliasMap.get(id) || name;
  };
  // Inactive/dissolved polities are not staff nations.
  const activeRows = rows.filter((row) => {
    const status = fold(row.value?.status);
    return status !== "dissolved" && status !== "inactive" && status !== "removed" && status !== "defunct";
  });
  const all = canonicalValues
    .filter((entry) => !rows.some((row) => !activeRows.includes(row) && identityKey(row.canonical) === entry.id))
    .map((entry) => entry.name)
    .sort(compareNames);
  return { canonical, polities: all };
};

const samePolityAs = (identity, polity, other) => {
  const left = fold(identity ? identity.canonical(polity) : polity);
  return Boolean(left) && left === fold(identity ? identity.canonical(other) : other);
};

const sideHas = (side, polity, identity = null) => Array.isArray(side) && side.some((name) => samePolityAs(identity, name, polity));

// The first active war the polity is on either side of, or null.
const activeWarOf = (world, polity, identity = null) => {
  const wanted = identity ? identity.canonical(polity) : clean(polity);
  if (!fold(wanted)) return null;
  for (const war of Array.isArray(world?.wars) ? world.wars : []) {
    if (!isPlainObject(war) || fold(war.status) !== "active") continue;
    if (sideHas(war.sideA, wanted, identity) || sideHas(war.sideB, wanted, identity)) return war;
  }
  return null;
};

// Some worlds spell one polity two ways: a saved/normalized world can carry
// short codes in its region ownership while its formations and wars say the
// full name (or the reverse). Every engine rule that compares owners — the
// order builders, raiseFormation, the land engine — compares them as plain
// strings, so a mixed world makes captures and raises fail or mint a second
// "country" under the code. When that mismatch is present, the staff plans on
// (and returns) a copy with every owner field written in the one canonical
// spelling the world uses for its formations and wars. A world that is already
// consistent — every raw scenario and every consistent save — comes back as
// the very same object, untouched.
const canonicalList = (identity, list) => {
  if (!Array.isArray(list)) return { list, changed: false };
  let changed = false;
  const out = list.map((entry) => {
    if (typeof entry !== "string" || !entry) return entry;
    const canon = identity.canonical(entry);
    if (canon && canon !== entry) {
      changed = true;
      return canon;
    }
    return entry;
  });
  return { list: changed ? out : list, changed };
};

const canonicalFields = (identity, object, fields) => {
  if (!isPlainObject(object)) return object;
  let local = object;
  for (const field of fields) {
    const raw = local[field];
    if (typeof raw !== "string" || !raw) continue;
    const canon = identity.canonical(raw);
    if (canon && canon !== raw) {
      local = local === object ? { ...object } : local;
      local[field] = canon;
    }
  }
  return local;
};

const canonicalListField = (identity, object, fields) => {
  if (!isPlainObject(object)) return object;
  let local = object;
  for (const field of fields) {
    const result = canonicalList(identity, local[field]);
    if (result.changed) {
      local = local === object ? { ...object } : local;
      local[field] = result.list;
    }
  }
  return local;
};

const repairOwnership = (world, identity) => {
  let candidate = world;
  const apply = (key, value) => {
    candidate = candidate === world ? { ...world } : candidate;
    candidate[key] = value;
  };

  // Region ownership: the usual source of code-vs-name drift.
  if (isPlainObject(world.regionOwnershipOverrides)) {
    let diff = false;
    const mapped = {};
    for (const [regionId, owner] of Object.entries(world.regionOwnershipOverrides)) {
      const canon = typeof owner === "string" && owner ? identity.canonical(owner) : owner;
      if (canon && canon !== owner) diff = true;
      mapped[regionId] = canon || owner;
    }
    if (diff) apply("regionOwnershipOverrides", mapped);
  }
  if (isPlainObject(world.regionSovereigntyOverrides)) {
    let diff = false;
    const mapped = {};
    for (const [regionId, owner] of Object.entries(world.regionSovereigntyOverrides)) {
      const canon = typeof owner === "string" && owner ? identity.canonical(owner) : owner;
      if (canon && canon !== owner) diff = true;
      mapped[regionId] = canon || owner;
    }
    if (diff) apply("regionSovereigntyOverrides", mapped);
  }
  if (isPlainObject(world.regionClaimants)) {
    let diff = false;
    const mapped = {};
    for (const [regionId, claimants] of Object.entries(world.regionClaimants)) {
      const result = canonicalList(identity, claimants);
      if (result.changed) diff = true;
      mapped[regionId] = result.list;
    }
    if (diff) apply("regionClaimants", mapped);
  }

  // Key settlements (array or region-grouped object) keep their shape.
  if (world.keySettlements && typeof world.keySettlements === "object") {
    const mapKey = (entry) => canonicalFields(identity, entry, ["ownerCode", "controller", "sovereignOwner"]);
    let diff = false;
    let mapped;
    if (Array.isArray(world.keySettlements)) {
      mapped = world.keySettlements.map((entry) => {
        const next = mapKey(entry);
        if (next !== entry) diff = true;
        return next;
      });
    } else {
      mapped = {};
      for (const [regionId, value] of Object.entries(world.keySettlements)) {
        if (Array.isArray(value)) {
          mapped[regionId] = value.map((entry) => {
            const next = mapKey(entry);
            if (next !== entry) diff = true;
            return next;
          });
        } else {
          const next = mapKey(value);
          if (next !== value) diff = true;
          mapped[regionId] = next;
        }
      }
    }
    if (diff) apply("keySettlements", mapped);
  }

  // Formations, wars, openings and pending capture orders.
  if (Array.isArray(world.units)) {
    let diff = false;
    const units = world.units.map((unit) => {
      const next = canonicalFields(identity, unit, ["ownerCode", "owner"]);
      if (next !== unit) diff = true;
      return next;
    });
    if (diff) apply("units", units);
  }
  if (Array.isArray(world.wars)) {
    let diff = false;
    const wars = world.wars.map((war) => {
      const next = canonicalListField(identity, war, ["sideA", "sideB"]);
      if (next !== war) diff = true;
      return next;
    });
    if (diff) apply("wars", wars);
  }
  if (Array.isArray(world.warOpenings)) {
    let diff = false;
    const openings = world.warOpenings.map((opening) => {
      const next = canonicalFields(identity, opening, ["aggressor", "target"]);
      if (next !== opening) diff = true;
      return next;
    });
    if (diff) apply("warOpenings", openings);
  }
  if (Array.isArray(world.pendingUnitOrders)) {
    let diff = false;
    const orders = world.pendingUnitOrders.map((order) => {
      const next = canonicalFields(identity, order, ["targetOwner"]);
      if (next !== order) diff = true;
      return next;
    });
    if (diff) apply("pendingUnitOrders", orders);
  }

  // Diplomacy the war policy reads: relations, agreements, institutions.
  if (Array.isArray(world.relations)) {
    let diff = false;
    const relations = world.relations.map((relation) => {
      const next = canonicalFields(identity, relation, ["a", "b"]);
      if (next !== relation) diff = true;
      return next;
    });
    if (diff) apply("relations", relations);
  }
  if (Array.isArray(world.agreements)) {
    let diff = false;
    const agreements = world.agreements.map((agreement) => {
      let next = canonicalListField(identity, agreement, ["parties"]);
      next = canonicalFields(identity, next, ["guarantor", "beneficiary", "grantor", "grantee"]);
      if (next !== agreement) diff = true;
      return next;
    });
    if (diff) apply("agreements", agreements);
  }
  if (isPlainObject(world.institutions?.byId)) {
    let diff = false;
    const byId = {};
    for (const [id, institution] of Object.entries(world.institutions.byId)) {
      let next = institution;
      if (isPlainObject(institution) && Array.isArray(institution.members)) {
        const members = institution.members.map((member) => {
          const mapped = canonicalFields(identity, member, ["polity"]);
          if (mapped !== member) {
            next = next === institution ? { ...institution } : next;
          }
          return mapped;
        });
        if (members.some((member, index) => member !== institution.members[index])) {
          next = next === institution ? { ...institution } : next;
          next.members = members;
        }
      }
      if (next !== institution) diff = true;
      byId[id] = next;
    }
    if (diff) {
      const institutions = { ...world.institutions, byId };
      apply("institutions", institutions);
    }
  }

  // Map markers carry explicit owners/controllers; capturable sites read them.
  if (Array.isArray(world.markers)) {
    let diff = false;
    const markers = world.markers.map((marker) => {
      const next = canonicalFields(identity, marker, ["ownerCode", "controller", "sovereignOwner"]);
      if (next !== marker) diff = true;
      return next;
    });
    if (diff) apply("markers", markers);
  }

  // Supply state and the owner list: re-key onto the canonical spelling when
  // a token-keyed entry exists (a canonical-keyed entry wins over a duplicate).
  if (isPlainObject(world.supply)) {
    let diff = false;
    const entries = Object.entries(world.supply);
    const mapped = {};
    for (const [key, value] of entries) {
      const canon = identity.canonical(key) || key;
      if (canon !== key) diff = true;
      if (canon === key) mapped[key] = value;
    }
    for (const [key, value] of entries) {
      const canon = identity.canonical(key) || key;
      if (canon !== key && !Object.prototype.hasOwnProperty.call(mapped, canon)) mapped[canon] = value;
    }
    if (diff) apply("supply", mapped);
  }
  const ownerCodes = canonicalList(identity, world.ownerCodes);
  if (ownerCodes.changed) apply("ownerCodes", ownerCodes.list);

  return candidate;
};

const supplyPoolOf = (world, owner, identity = null) => {
  const supply = world?.supply;
  if (!isPlainObject(supply)) return null;
  for (const [key, entry] of Object.entries(supply)) {
    if (samePolityAs(identity, key, owner) && isPlainObject(entry) && finiteNum(entry.manpowerPool)) return Number(entry.manpowerPool);
  }
  return null;
};

// ---- target choice ----------------------------------------------------------

// A site's hostile coverage: the power of enemy land formations (garrisons
// included) within siteCoverageKm of it.
const siteCoverageOf = (site, enemyCombatants, measure) => {
  let coverage = 0;
  for (const enemy of enemyCombatants) {
    const km = mapKm(measure, Number(site.lng), Number(site.lat), Number(enemy.lng), Number(enemy.lat));
    if (Number.isFinite(km) && km <= STAFF_POLICY.siteCoverageKm + 1e-9) coverage += unitPower(enemy);
  }
  return Number(coverage.toFixed(4));
};

// Pick the hostile capturable site to take. Tiers, best first:
//   0 undefended key settlement, 1 undefended ordinary site,
//   2 key settlement the formation is strong enough for, 3 such a site.
// "Undefended" means only a token hostile presence covers it; "strong enough"
// means attackerPower >= coverage * captureSafetyRatio. Within a tier the
// nearest site wins, then the id, so the result is deterministic.
const chooseCaptureTarget = (unit, { enemySites, enemyCombatants, measure, attackerPower }) => {
  const candidates = [];
  for (const site of enemySites) {
    const distanceKm = mapKm(measure, Number(unit.lng), Number(unit.lat), Number(site.lng), Number(site.lat));
    if (!Number.isFinite(distanceKm)) continue;
    const coverage = siteCoverageOf(site, enemyCombatants, measure);
    const isKey = clean(site.targetKind) === "key";
    const undefended = coverage <= attackerPower * STAFF_POLICY.undefendedShare + 1e-9;
    const winnable = coverage <= 1e-9 || attackerPower + 1e-9 >= coverage * STAFF_POLICY.captureSafetyRatio;
    if (!undefended && !winnable) continue;
    candidates.push({
      site,
      distanceKm,
      tier: undefended ? (isKey ? 0 : 1) : (isKey ? 2 : 3),
      reason: undefended
        ? (isKey ? "capture-undefended-key" : "capture-undefended-site")
        : (isKey ? "capture-key" : "capture-site"),
    });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => (
    a.tier - b.tier
    || a.distanceKm - b.distanceKm
    || clean(a.site.targetId).localeCompare(clean(b.site.targetId), "en")
  ));
  return candidates[0];
};

// Pick a weaker enemy formation in reach: within attackReachKm of the unit and,
// when defending a key, within keyThreatKm of that key. "Weaker" means the
// attacker's power beats the enemy's by attackAdvantage. Nearest first, then
// the weaker one, then id.
const chooseAttackTarget = (unit, enemyAttackable, measure, { attackerPower, nearPoint = null } = {}) => {
  const candidates = [];
  for (const enemy of enemyAttackable) {
    if (!isPlainObject(enemy) || unitIdOf(enemy) === unitIdOf(unit)) continue;
    const distanceKm = mapKm(measure, Number(unit.lng), Number(unit.lat), Number(enemy.lng), Number(enemy.lat));
    if (!Number.isFinite(distanceKm) || distanceKm > STAFF_POLICY.attackReachKm + 1e-9) continue;
    if (nearPoint) {
      const toPoint = mapKm(measure, Number(nearPoint.lng), Number(nearPoint.lat), Number(enemy.lng), Number(enemy.lat));
      if (!Number.isFinite(toPoint) || toPoint > STAFF_POLICY.keyThreatKm + 1e-9) continue;
    }
    const enemyPower = unitPower(enemy);
    if (attackerPower + 1e-9 < enemyPower * STAFF_POLICY.attackAdvantage) continue;
    candidates.push({ enemy, distanceKm, enemyPower });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => (
    a.distanceKm - b.distanceKm
    || a.enemyPower - b.enemyPower
    || compareUnits(a.enemy, b.enemy)
  ));
  return candidates[0].enemy;
};

// Where to march when out of reach: the nearest hostile key/site, else the
// nearest enemy formation.
const chooseAdvanceTarget = (unit, { enemySites, enemyCombatants, measure }) => {
  const candidates = [];
  for (const site of enemySites) {
    const km = mapKm(measure, Number(unit.lng), Number(unit.lat), Number(site.lng), Number(site.lat));
    if (!Number.isFinite(km)) continue;
    const isKey = clean(site.targetKind) === "key";
    candidates.push({
      km,
      lng: Number(site.lng),
      lat: Number(site.lat),
      targetId: clean(site.targetId),
      targetLabel: clean(site.name, 160),
      reason: isKey ? "advance-to-enemy-key" : "advance-to-enemy-site",
      rank: isKey ? 0 : 1,
    });
  }
  for (const enemy of enemyCombatants) {
    const km = mapKm(measure, Number(unit.lng), Number(unit.lat), Number(enemy.lng), Number(enemy.lat));
    if (!Number.isFinite(km)) continue;
    candidates.push({
      km,
      lng: Number(enemy.lng),
      lat: Number(enemy.lat),
      targetId: unitIdOf(enemy),
      targetLabel: clean(enemy.name, 160),
      reason: "advance-to-threat",
      rank: 2,
    });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => (
    a.km - b.km
    || a.rank - b.rank
    || clean(a.targetId).localeCompare(clean(b.targetId), "en")
  ));
  return candidates[0];
};

// ---- the per-formation decision --------------------------------------------

// Decide one order (or none) for a formation with no pending order. The
// decision is pure data: `{ kind, targetId?, targetLabel?, toLng?, toLat?, reason }`.
const decideOrder = (unit, context) => {
  const {
    atWar,
    measure,
    enemyCombatants,
    enemyMobile,
    enemyAttackable,
    enemySites,
    defenseAssignment,
    unitKey,
  } = context;
  const status = fold(unit.status);
  if (status === "pending" || status === "defeated") return null;
  // Already leaving the line: a Withdraw (from any owner) is in progress.
  if (status === "withdrawing" || fold(unit.posture) === "withdrawing") return null;

  const committed = clean(unit.committedTo);
  const lowSupply = LOW_SUPPLY_STATES.has(fold(unit.supplyState));

  // 1. Combat-ineffective / very low readiness or supply: break contact when
  //    in it, otherwise stand down (Hold) if there is anything to clear.
  if (isCombatIneffectiveForStaff(unit)) {
    const inContact = Boolean(committed) || status === "engaged";
    if (inContact && status !== "routed") {
      return {
        kind: "withdraw",
        reason: lowSupply && readinessOfUnit(unit) > STAFF_POLICY.combatIneffectiveReadiness ? "withdraw-low-supply" : "withdraw-ineffective",
      };
    }
    if (holdWouldApply(unit)) {
      return { kind: "hold", reason: status === "routed" ? "hold-routed" : "hold-ineffective" };
    }
    return null;
  }

  // 2. Effective and in the line already: hold the engagement (the land engine
  //    fights the engagement; Hold keeps the formation in it, posture holding).
  if (Boolean(committed) || status === "engaged") {
    return { kind: "hold", reason: "hold-engaged" };
  }

  // 3. At peace there is no movement: stay on station, no order.
  if (!atWar) return null;

  // 4. Cooling down after a withdrawal: recover, do not re-enter contact.
  if (Number(unit.withdrawCooldownHours) > 0) {
    return holdWouldApply(unit) ? { kind: "hold", reason: "hold-recovering" } : null;
  }

  const attackerPower = unitPower(unit);

  // 5. Defend an own key settlement under threat when this formation is the
  //    nearest available defender. A weaker threatening enemy in reach is
  //    attacked; otherwise the formation marches to the key (or holds there).
  const defense = defenseAssignment.get(unitKey);
  if (defense) {
    const threat = chooseAttackTarget(unit, enemyAttackable, measure, { attackerPower, nearPoint: defense.key });
    if (threat) {
      return {
        kind: "attack",
        targetId: unitIdOf(threat),
        targetLabel: clean(threat.name, 160),
        reason: "defend-key-attack",
      };
    }
    const key = defense.key;
    const kmToKey = mapKm(measure, Number(unit.lng), Number(unit.lat), Number(key.lng), Number(key.lat));
    if (Number.isFinite(kmToKey) && kmToKey > UNIT_MAP_MOVE_ARRIVAL_KM + 1e-6) {
      return {
        kind: "move",
        toLng: Number(key.lng),
        toLat: Number(key.lat),
        targetId: clean(key.id),
        targetLabel: clean(key.name, 160),
        reason: "defend-key",
      };
    }
    if (holdWouldApply(unit)) return { kind: "hold", reason: "hold-key" };
    return null;
  }

  // 6. Capture the nearest undefended (or weak enough) hostile key/site.
  if (enemySites.length) {
    const capture = chooseCaptureTarget(unit, { enemySites, enemyCombatants, measure, attackerPower });
    if (capture) {
      return {
        kind: "capture",
        targetId: clean(capture.site.targetId),
        targetLabel: clean(capture.site.name, 160),
        reason: capture.reason,
      };
    }
  }

  // 7. Attack a weaker enemy formation in reach.
  const weaker = chooseAttackTarget(unit, enemyAttackable, measure, { attackerPower });
  if (weaker) {
    return {
      kind: "attack",
      targetId: unitIdOf(weaker),
      targetLabel: clean(weaker.name, 160),
      reason: "attack-weaker-enemy",
    };
  }

  // 8. Out of reach: march towards the nearest hostile key/site or threat.
  //    Garrisons do not manoeuvre, so only mobile enemies count as a threat to
  //    march against; a garrison sitting on a key is covered by the site itself.
  const advance = chooseAdvanceTarget(unit, { enemySites, enemyCombatants: enemyMobile, measure });
  if (advance) {
    const km = mapKm(measure, Number(unit.lng), Number(unit.lat), advance.lng, advance.lat);
    if (Number.isFinite(km) && km > UNIT_MAP_MOVE_ARRIVAL_KM + 1e-6) {
      return {
        kind: "move",
        toLng: advance.lng,
        toLat: advance.lat,
        targetId: advance.targetId,
        targetLabel: advance.targetLabel,
        reason: advance.reason,
      };
    }
    if (holdWouldApply(unit)) return { kind: "hold", reason: "hold-at-contact" };
    return null;
  }

  // 9. Nothing hostile to do: hold when there is something to clear.
  if (holdWouldApply(unit)) return { kind: "hold", reason: "hold-station" };
  return null;
};

// Call one order builder, never letting a malformed world throw out of the staff.
const buildSafely = (builder, world, args) => {
  try {
    const result = builder(world, args);
    return isPlainObject(result) ? result : { ok: false, error: "The order could not be issued." };
  } catch (error) {
    return { ok: false, error: clean(error?.message, 200) || "The order could not be issued." };
  }
};

// The shared order builders stamp the formation they touch with `updatedAt`
// from the wall clock. The staff's returned world must be a pure function of
// its inputs (the forecast is recomputed on apply and must match the prompt
// forecast), so the touched formation keeps the stamp it arrived with — or no
// stamp, if it had none. The builder is not changed; only this returned copy is.
const stabilizeUnitStamp = (world, unitId, priorUnit) => {
  if (!Array.isArray(world?.units)) return world;
  const hadStamp = Object.prototype.hasOwnProperty.call(priorUnit ?? {}, "updatedAt");
  const priorStamp = priorUnit?.updatedAt;
  const wanted = clean(unitId);
  let changed = false;
  const units = world.units.map((entry) => {
    if (!isPlainObject(entry) || clean(entry.id) !== wanted) return entry;
    if (hadStamp && entry.updatedAt === priorStamp) return entry;
    changed = true;
    if (hadStamp) return { ...entry, updatedAt: priorStamp };
    const { updatedAt, ...rest } = entry;
    void updatedAt;
    return rest;
  });
  return changed ? { ...world, units } : world;
};

// Apply one decision through the order builder, updating the working world and
// recording the attempt. Returns the recorded entry.
const applyDecision = (state, owner, unit, decision, { gameDate, round }) => {
  const unitId = unitIdOf(unit);
  const base = { unitId, player: owner, gameDate, round };
  let result;
  switch (decision.kind) {
    case "move":
      result = buildSafely(applyUnitMoveOrder, state.world, {
        ...base,
        toLng: decision.toLng,
        toLat: decision.toLat,
        targetLabel: clean(decision.targetLabel, 160),
        origin: "staff",
      });
      break;
    case "attack":
      result = buildSafely(applyUnitAttackOrder, state.world, {
        ...base,
        targetUnitId: clean(decision.targetId),
        targetId: clean(decision.targetId),
        confirmed: true,
        origin: "staff",
      });
      break;
    case "capture":
      result = buildSafely(applyUnitCaptureOrder, state.world, {
        ...base,
        targetId: clean(decision.targetId),
        confirmed: true,
        origin: "staff",
      });
      break;
    case "withdraw":
      result = buildSafely(applyUnitWithdrawOrder, state.world, { ...base, origin: "staff" });
      break;
    case "hold":
      // Hold calls the standing order off; the builder takes no origin.
      result = buildSafely(applyUnitHoldOrder, state.world, base);
      break;
    default:
      result = { ok: false, error: "Unknown order." };
  }

  const ok = Boolean(result && result.ok);
  const record = {
    owner,
    unitId,
    unitName: clean(unit.name),
    kind: decision.kind,
    ...(clean(decision.targetId) ? { targetId: clean(decision.targetId) } : {}),
    ...(clean(decision.targetLabel) ? { targetLabel: clean(decision.targetLabel, 160) } : {}),
    ...(decision.kind === "move" && finiteNum(decision.toLng) && finiteNum(decision.toLat)
      ? { toLng: Number(decision.toLng), toLat: Number(decision.toLat) }
      : {}),
    ok,
    ...(!ok ? { error: clean(result?.error, 200) || "The order could not be issued." } : {}),
    reason: clean(decision.reason, 160),
  };
  state.orders.push(record);
  if (ok && isPlainObject(result.world)) {
    state.world = stabilizeUnitStamp(result.world, unitId, unit);
  } else if (!ok) {
    addNote(state, `${owner} ${record.unitName || unitId}: ${decision.kind} refused — ${record.error}`);
  }
  return record;
};

const addNote = (state, text) => {
  const note = clean(text, 240);
  if (!note) return;
  if (state.notes.length < STAFF_POLICY.maxNotes) state.notes.push(note);
};

// ---- war declarations -------------------------------------------------------

const planWars = (state, { player, playerKey, gameDate, round, elapsedDays, identity }) => {
  if (round < STAFF_POLICY.minDeclareRound || !(elapsedDays > 0)) return;
  // No relation data at all (Tiny Planet): the sandbox never starts a war.
  const relations = Array.isArray(state.world?.relations) ? state.world.relations : [];
  if (!relations.length) return;
  const all = identity.polities;
  const aggressors = all.filter((name) => fold(name) !== playerKey);
  for (const aggressor of aggressors) {
    // One offensive war at a time: no declaration while already in an active war.
    if (activeWarOf(state.world, aggressor, identity)) continue;
    let best = null;
    for (const target of all) {
      if (fold(target) === fold(aggressor)) continue;
      let verdict = null;
      try {
        // `player` is passed as an extra option so the policy can apply its
        // penalty when the human player is the target.
        verdict = evaluateWarDeclaration(state.world, { aggressor, target, date: gameDate, round, player });
      } catch {
        verdict = null;
      }
      if (!isPlainObject(verdict) || verdict.declare !== true) continue;
      const score = finiteNum(verdict.score) ? Number(verdict.score) : 0;
      if (!best
        || score > best.score + 1e-9
        || (Math.abs(score - best.score) <= 1e-9 && compareNames(target, best.target) < 0)) {
        best = { target, score, reason: clean(verdict.reason, 220) };
      }
    }
    if (!best) continue;
    let opened = null;
    try {
      // The single opener: queues the war-opening event and leaves the calls to
      // arms to turnWarAndPeace (warOpenings in the returned world).
      opened = openWarAtOrderIssue(state.world, {
        aggressor,
        target: best.target,
        cause: "declaration",
        date: gameDate,
        round,
      });
    } catch (error) {
      opened = { ok: false, error: clean(error?.message, 200) || "the war could not be opened" };
    }
    if (opened && opened.ok && isPlainObject(opened.world)) {
      state.world = opened.world;
      state.wars.push({
        aggressor,
        target: best.target,
        warId: clean(opened.war?.id || opened.opening?.warId),
        ok: true,
        score: best.score,
        reason: best.reason,
      });
    } else {
      const error = clean(opened?.error, 200) || "the war could not be opened";
      state.wars.push({ aggressor, target: best.target, warId: "", ok: false, score: best.score, reason: best.reason, error });
      addNote(state, `${aggressor} could not declare war on ${best.target}: ${error}`);
    }
  }
};

// ---- formation orders for one polity ---------------------------------------

const planOrdersForOwner = (state, owner, { playerKey, gameDate, round, measure, maxOrdersPerPolity, identity }) => {
  if (fold(owner) === playerKey) return;
  const world = state.world;
  const pending = pendingUnitIds(world);
  const allUnits = unitsOf(world);
  const ownAll = allUnits.filter((unit) => samePolityAs(identity, unitOwnerOf(unit), owner));
  const ownFormations = ownAll.filter((unit) => (
    isLandManeuver(unit)
    && !pending.has(fold(unitIdOf(unit)))
    && finiteNum(unit.lng)
    && finiteNum(unit.lat)
  ));
  if (!ownFormations.length) return;

  const atWar = Boolean(activeWarOf(world, owner, identity));

  // Hostility is looked up once per owner name (never for our own units).
  const hostileCache = new Map();
  const isHostileOwner = (other) => {
    const key = identity.canonical(other);
    if (!key || samePolityAs(identity, key, owner)) return false;
    if (!hostileCache.has(key)) {
      let hostile = false;
      try {
        hostile = Boolean(warBetween(world, owner, key));
      } catch {
        hostile = false;
      }
      hostileCache.set(key, hostile);
    }
    return hostileCache.get(key);
  };

  let enemyCombatants = [];
  let enemyMobile = [];
  let enemyAttackable = [];
  const enemySites = [];
  if (atWar) {
    enemyCombatants = allUnits.filter((unit) => (
      !samePolityAs(identity, unitOwnerOf(unit), owner)
      && isLandUnit(unit)
      && isActiveEnemyUnit(unit)
      && finiteNum(unit.lng)
      && finiteNum(unit.lat)
      && isHostileOwner(unitOwnerOf(unit))
    ));
    // Garrisons and artillery cannot manoeuvre: they count as cover for a site
    // (and artillery can be attacked) but never threaten a key settlement or
    // give chase.
    enemyMobile = enemyCombatants.filter(isLandManeuver);
    enemyAttackable = enemyCombatants.filter(isLandAttackTarget);
    for (const site of safeSites(world)) {
      if (!finiteNum(site.lng) || !finiteNum(site.lat)) continue;
      const controller = identity.canonical(clean(site.controller) || clean(site.ownerCode));
      if (!controller || !isHostileOwner(controller)) continue;
      let inBattlefield = false;
      try {
        inBattlefield = siteInBattlefield(world, site);
      } catch {
        inBattlefield = false;
      }
      if (inBattlefield) continue;
      enemySites.push(site);
    }
    enemySites.sort((a, b) => clean(a.targetId).localeCompare(clean(b.targetId), "en"));
  }

  // Which formation is the nearest available defender of each threatened own
  // key settlement? A formation designated for more than one key defends the
  // most urgently threatened one (nearest enemy to the key).
  const defenseAssignment = new Map();
  if (atWar && enemyMobile.length) {
    const ownKeys = safeKeys(world)
      .filter((key) => samePolityAs(identity, key.controller, owner) && finiteNum(key.lng) && finiteNum(key.lat))
      .sort((a, b) => clean(a.id).localeCompare(clean(b.id), "en"));
    if (ownKeys.length) {
      const defenderPool = ownAll
        .filter((unit) => isLandManeuver(unit) && !pending.has(fold(unitIdOf(unit))) && canDefend(unit) && finiteNum(unit.lng) && finiteNum(unit.lat))
        .sort(compareUnits);
      for (const key of ownKeys) {
        const threats = [];
        for (const enemy of enemyMobile) {
          const km = mapKm(measure, Number(key.lng), Number(key.lat), Number(enemy.lng), Number(enemy.lat));
          if (Number.isFinite(km) && km <= STAFF_POLICY.keyThreatKm + 1e-9) threats.push({ unit: enemy, km });
        }
        if (!threats.length) continue;
        threats.sort((a, b) => a.km - b.km || compareUnits(a.unit, b.unit));
        let chosen = null;
        let chosenKm = Infinity;
        for (const candidate of defenderPool) {
          const km = mapKm(measure, Number(candidate.lng), Number(candidate.lat), Number(key.lng), Number(key.lat));
          if (!Number.isFinite(km)) continue;
          if (!chosen
            || km < chosenKm - 1e-9
            || (Math.abs(km - chosenKm) <= 1e-9 && compareUnits(candidate, chosen) < 0)) {
            chosen = candidate;
            chosenKm = km;
          }
        }
        if (!chosen) continue;
        const chosenKey = fold(unitIdOf(chosen));
        const threatKm = threats[0].km;
        const existing = defenseAssignment.get(chosenKey);
        if (!existing
          || threatKm < existing.threatKm - 1e-9
          || (Math.abs(threatKm - existing.threatKm) <= 1e-9 && clean(key.id).localeCompare(clean(existing.key.id), "en") < 0)) {
          defenseAssignment.set(chosenKey, { key, threats, threatKm });
        }
      }
    }
  }

  const context = { atWar, measure, enemyCombatants, enemyMobile, enemyAttackable, enemySites, defenseAssignment };
  let attempts = 0;
  for (const unit of ownFormations) {
    if (attempts >= maxOrdersPerPolity) {
      addNote(state, `${owner}: order limit ${maxOrdersPerPolity} reached; the remaining formations stay on station.`);
      break;
    }
    const unitKey = fold(unitIdOf(unit));
    const decision = decideOrder(unit, { ...context, unitKey });
    if (!decision) continue;
    attempts += 1;
    applyDecision(state, owner, unit, decision, { gameDate, round });
  }
};

// ---- raising and reinforcing ------------------------------------------------

const planRaisesForOwner = (state, owner, { round, maxRaisesPerPolity, identity }) => {
  // Only a polity at war (or one that was just dragged into one) raises.
  if (!activeWarOf(state.world, owner, identity)) return;
  const allKeys = safeKeys(state.world);
  const ownKeys = allKeys
    .filter((key) => samePolityAs(identity, key.controller, owner) && finiteNum(key.lng) && finiteNum(key.lat))
    .sort((a, b) => clean(a.id).localeCompare(clean(b.id), "en"));
  if (!ownKeys.length) return;

  const measure = safeMeasure(state.world);
  const allUnits = unitsOf(state.world);
  const ownUnits = allUnits.filter((unit) => samePolityAs(identity, unitOwnerOf(unit), owner));
  const enemies = allUnits.filter((unit) => {
    // Only mobile enemies (manoeuvre arms) make a key settlement unsafe for
    // raising; a static garrison or artillery battery cannot march on it.
    if (samePolityAs(identity, unitOwnerOf(unit), owner) || !isLandManeuver(unit) || !isActiveEnemyUnit(unit)) return false;
    if (!finiteNum(unit.lng) || !finiteNum(unit.lat)) return false;
    try {
      return Boolean(warBetween(state.world, owner, identity.canonical(unitOwnerOf(unit))));
    } catch {
      return false;
    }
  });

  // Prefer a safe controlled key: no mobile enemy formation within safeKeyKm.
  // If every key is threatened, the one furthest from the nearest enemy wins.
  const rankedKeys = ownKeys.map((key) => {
    let threatKm = 1e9;
    for (const enemy of enemies) {
      const km = mapKm(measure, Number(key.lng), Number(key.lat), Number(enemy.lng), Number(enemy.lat));
      if (Number.isFinite(km) && km < threatKm) threatKm = km;
    }
    return { key, threatKm, safe: threatKm > STAFF_POLICY.safeKeyKm };
  }).sort((a, b) => (
    Number(b.safe) - Number(a.safe)
    || b.threatKm - a.threatKm
    || clean(a.key.id).localeCompare(clean(b.key.id), "en")
  ));
  const city = rankedKeys[0].key;

  const battalionCost = formationManpowerCost("battalion");
  const hasArmour = ownUnits.some((unit) => ["armour", "mechanized"].includes(maneuverClassOf(unit)));
  const budget = maxRaisesPerPolity;
  let used = 0;

  // 1. New formation: battalion of infantry (armour when the polity already
  //    fields armour and can afford to keep a reserve). raiseFormation pays the
  //    manpower cost from the pool and refuses when it is short.
  const poolBefore = supplyPoolOf(state.world, owner, identity);
  const canAfford = poolBefore === null || poolBefore + 1e-9 >= battalionCost;
  if (used < budget && canAfford) {
    const klass = hasArmour && (poolBefore === null || poolBefore >= battalionCost * 2) ? "armour" : "infantry";
    let result = null;
    try {
      result = raiseFormation(state.world, {
        owner,
        player: owner,
        cityId: clean(city.id),
        echelon: "battalion",
        maneuverClass: klass,
        round,
      });
    } catch (error) {
      result = { ok: false, error: clean(error?.message, 200) || "the formation could not be raised" };
    }
    used += 1;
    if (result && result.ok && isPlainObject(result.world)) {
      state.world = result.world;
      state.raises.push({
        owner,
        kind: "raise",
        cityId: clean(city.id),
        cityName: clean(city.name),
        unitId: clean(result.unit?.id),
        unitName: clean(result.unit?.name),
        maneuverClass: klass,
        cost: finiteNum(result.cost) ? Number(result.cost) : battalionCost,
        ok: true,
      });
    } else {
      const error = clean(result?.error, 200) || "the formation could not be raised";
      state.raises.push({ owner, kind: "raise", cityId: clean(city.id), cityName: clean(city.name), ok: false, error });
      addNote(state, `${owner}: could not raise a formation in ${clean(city.name) || clean(city.id)} — ${error}`);
    }
  }

  // 2. Optional: reinforce a depleted formation (< 60 strength) through
  //    reinforceFormation when manpower is plentiful, while the skip's raise
  //    budget lasts. With the default cap of one action per polity a successful
  //    raise uses the budget; a polity that could not raise may still reinforce.
  while (used < budget) {
    const pool = supplyPoolOf(state.world, owner, identity);
    if (pool === null) break;
    const depleted = unitsOf(state.world).filter((unit) => (
      samePolityAs(identity, unitOwnerOf(unit), owner)
      && isLandUnit(unit)
      && finiteNum(unit.strength)
      && Number(unit.strength) > 0
      && Number(unit.strength) < STAFF_POLICY.reinforceBelowStrength
      && fold(unit.status) !== "defeated"
      && fold(unit.status) !== "pending"
    ));
    if (!depleted.length) break;
    depleted.sort((a, b) => strengthOf(a) - strengthOf(b) || compareUnits(a, b));
    const target = depleted[0];
    const restored = 100 - strengthOf(target);
    const cost = reinforceManpowerCost(target, restored);
    if (!(cost > 0)) break;
    const plentiful = pool + 1e-9 >= Math.max(cost * 2, cost + STAFF_POLICY.reinforceReserveManpower);
    if (!plentiful) break;
    let result = null;
    try {
      result = reinforceFormation(state.world, {
        unitId: clean(target.id),
        player: owner,
        amount: restored,
        round,
      });
    } catch (error) {
      result = { ok: false, error: clean(error?.message, 200) || "the formation could not be reinforced" };
    }
    used += 1;
    if (result && result.ok && isPlainObject(result.world)) {
      state.world = result.world;
      state.raises.push({
        owner,
        kind: "reinforce",
        unitId: clean(target.id),
        unitName: clean(target.name),
        cost: finiteNum(result.cost) ? Number(result.cost) : cost,
        restored: finiteNum(result.restored) ? Number(result.restored) : restored,
        ok: true,
      });
    } else {
      const error = clean(result?.error, 200) || "the formation could not be reinforced";
      state.raises.push({ owner, kind: "reinforce", unitId: clean(target.id), unitName: clean(target.name), ok: false, error });
      addNote(state, `${owner}: could not reinforce ${clean(target.name) || clean(target.id)} — ${error}`);
      break;
    }
  }
};

// ---- the public entry point -------------------------------------------------

export const planOperationalStaff = (world, options = {}) => {
  // The options object is read defensively too: a malformed call must not throw.
  const opts = isPlainObject(options) ? options : {};
  const {
    player = "",
    gameDate = "",
    round = 0,
    elapsedDays = 0,
    fromDate = "",
    toDate = "",
    seed = "",
    declareWars = true,
    raise = true,
    maxOrdersPerPolity = STAFF_POLICY.maxOrdersPerPolity,
    maxRaisesPerPolity = STAFF_POLICY.maxRaisesPerPolity,
  } = opts;
  // fromDate/toDate/seed are accepted for the forecast call signature; the
  // staff's plan depends only on the world, the round and the elapsed days.
  void fromDate;
  void toDate;
  void seed;
  const notes = [];
  if (!isPlainObject(world)) {
    notes.push("Operational staff: the world is not readable; nothing was planned.");
    return { world: {}, orders: [], wars: [], raises: [], notes };
  }
  // Resolve every spelling of a polity (name, code, alias) to the one the
  // world's formations and wars use; the player is matched the same way.
  const identity = buildIdentity(world);
  const polities = identity.polities;
  const safePlayer = identity.canonical(player) || clean(player, 120);
  const playerKey = fold(safePlayer);
  const safeDate = clean(gameDate, 40);
  const safeRound = Math.max(0, Math.trunc(num(round, 0)));
  const days = Math.max(0, num(elapsedDays, 0));
  const wantWars = declareWars !== false;
  const wantRaise = raise !== false;
  const orderCap = Math.max(0, Math.min(200, Math.trunc(num(maxOrdersPerPolity, STAFF_POLICY.maxOrdersPerPolity))));
  const raiseCap = Math.max(0, Math.min(20, Math.trunc(num(maxRaisesPerPolity, STAFF_POLICY.maxRaisesPerPolity))));

  const state = {
    // A consistent world comes back as the very same object; a world whose
    // owner fields mix codes and display names is planned on a repaired copy
    // with one spelling, so the builders and the land engine agree on owners.
    world: repairOwnership(world, identity),
    orders: [],
    wars: [],
    raises: [],
    notes,
    measure: safeMeasure(world),
  };

  // 1. Wars first: a declaration is in force for this skip's orders and raises.
  if (wantWars) {
    try {
      planWars(state, { player: safePlayer, playerKey, gameDate: safeDate, round: safeRound, elapsedDays: days, identity });
    } catch (error) {
      addNote(state, `Operational staff: war planning skipped (${clean(error?.message, 120) || "unexpected world data"}).`);
    }
  }

  // 2. Orders for every AI polity's un-ordered land manoeuvre formations.
  for (const owner of polities) {
    if (fold(owner) === playerKey) continue;
    try {
      planOrdersForOwner(state, owner, {
        playerKey,
        gameDate: safeDate,
        round: safeRound,
        measure: state.measure,
        maxOrdersPerPolity: orderCap,
        identity,
      });
    } catch (error) {
      addNote(state, `${owner}: orders skipped (${clean(error?.message, 120) || "unexpected world data"}).`);
    }
  }

  // 3. Raising and reinforcing for AI polities at war.
  if (wantRaise && raiseCap > 0) {
    for (const owner of polities) {
      if (fold(owner) === playerKey) continue;
      try {
        planRaisesForOwner(state, owner, { round: safeRound, maxRaisesPerPolity: raiseCap, identity });
      } catch (error) {
        addNote(state, `${owner}: raising skipped (${clean(error?.message, 120) || "unexpected world data"}).`);
      }
    }
  }

  return { world: state.world, orders: state.orders, wars: state.wars, raises: state.raises, notes: state.notes };
};
