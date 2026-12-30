/*! Open Megalomania — fork: player Move / Hold / Attack / Capture / Withdraw orders for military tokens on the map, 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// A player's orders from a unit card and the next click on the map become
// standing orders in world.pendingUnitOrders — the same contract the engine's
// own unit director uses (gameState.js normalizePendingUnitOrderEntry). The
// engine steps the formation at its own pace on every time skip, AI-driven or
// engine-only, so nothing teleports and no second movement system is needed.
//
// Move: destination click, advanced by advanceStandingOrders (fronts on) or the
// operational land engine (fronts off). Hold: cancels the standing order and
// holds on station; while engaged it stays in the line and defends. Attack: a
// foreign field formation (requires war confirmation first when at peace; war
// opens at order issue through openWarAtOrderIssue). Capture: a hostile key
// settlement or capturable site of another polity (same war confirmation and
// opening; the engine marches the formation to the site and runs the timer).
// Withdraw: an engaged formation breaks contact and moves directly away to
// safety.
//
// Pure: functions take the world and return a new one, or
// { ok: false, error } in words a person can read.

import { kmOnMap } from "./unitMotion.js";
import { mapKm, worldMeasureOf } from "../../server/mapDistance.js";
import { maneuverClassOf, zocRadiusKm } from "./unitEchelons.js";
import { findCapturableSite } from "./regionControl.js";
import { siteInBattlefield } from "./siteCapture.js";

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const finite = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
const round4 = (value) => Math.round(Number(value) * 10000) / 10000;
const slug = (value) => fold(value).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "x";
// Stage 4: who issued a pending order. Manual orders from the unit card are
// "player"; AI plans, model-issued orders and the deterministic staff mark
// their own so manual precedence and the "AI order" badge can tell them apart.
// An order without an origin (or an unknown one) is a player's manual order.
export const UNIT_ORDER_ORIGINS = Object.freeze(["player", "ai-command", "model", "staff"]);
const normalizeOrderOrigin = (value) => {
  const origin = fold(value);
  return UNIT_ORDER_ORIGINS.includes(origin) ? origin : "player";
};
// A manual order carries no origin field (as before Stage 4); AI-issued ones do.
const orderOriginField = (value) => {
  const origin = normalizeOrderOrigin(value);
  return origin === "player" ? {} : { origin };
};

// The engine's own arrival radius (gameState.js PENDING_ORDER_ARRIVAL_KM): an
// order within this of the formation's current place would be pruned at once,
// so a click that close is refused with a reason instead of silently doing
// nothing. Also used by the unit card to decide whether Move is offered.
export const UNIT_MAP_MOVE_ARRIVAL_KM = 60;

// What a player can be told when a map order is refused. Plain words; the unit
// card and the map's mode banner show the same strings.
export const UNIT_MAP_ORDER_MESSAGES = Object.freeze({
  noPlayer: "No player country is set for this game.",
  unknownUnit: "That formation is no longer on the map.",
  notMine: "You can only order your own formations.",
  garrison: "Garrisons hold their station and cannot be moved.",
  artillery: "Artillery is a support arm and cannot move on its own.",
  pending: "This formation is still awaiting confirmation and cannot be ordered yet.",
  committed: "This formation is engaged in combat and cannot be moved. Use Withdraw to break contact.",
  noPlace: "That is not a place on the map.",
  tooClose: "Pick a destination at least 60 km away.",
  noOrder: "This formation has no standing order to call off.",
  engaged: "This formation is engaged in combat. Withdraw to break contact before moving or capturing.",
  withdrawing: "This formation is withdrawing and cannot take that order.",
  alreadyWithdrawing: "This formation is already withdrawing.",
  routed: "This formation is routing and cannot take that order yet.",
  defeated: "This formation has been defeated.",
  cooldown: "This formation is cooling down after a withdrawal and cannot re-enter contact yet.",
  combatIneffective: "This formation is combat ineffective (readiness 60% or lower) and cannot attack or capture.",
  notManeuver: "Only infantry, irregular, armour and mechanized formations can attack, capture or withdraw.",
  friendly: "That formation belongs to a friendly power and cannot be attacked.",
  self: "A formation cannot attack itself.",
  targetUnknown: "That target is no longer on the map.",
  targetGarrison: "Garrisons cannot be attacked directly.",
  badTarget: "Land formations can only attack enemy land formations.",
  notInContact: "Only a formation in contact can withdraw. Use Move or Hold instead.",
  needsWar: "This attack will open war.",
  // Stage 3 — Capture orders (spec §6.2, §10.2). Plain player words.
  ownSite: "That settlement or site is already yours.",
  friendlySite: "That settlement or site belongs to a friendly power and cannot be captured.",
  notCapturable: "That is not a settlement or site you can capture.",
  battlefield: "That site is inside an active battle zone and cannot be captured yet.",
  captureBattlefield: "That site is inside an active battle zone and cannot be captured yet.",
  captureCooldown: "This formation is cooling down after a withdrawal and cannot capture yet.",
  captureCombatIneffective: "This formation is combat ineffective (readiness 60% or lower) and cannot capture.",
  captureEngaged: "This formation is engaged in combat and cannot capture. Withdraw or hold first.",
  captureNeedsWar: "This capture will open war.",
  captureTargetError: "Click a hostile settlement or site",
});

// Empty-map-click hint for the Capture target mode (the unit card and the map
// banner show this while the player is choosing a target).
export const UNIT_MAP_CAPTURE_TARGET_ERROR = "Click a hostile settlement or site";

// How much readiness a unit has: the supply engine stores it; older saves and
// fixtures without it read as fully ready.
const readinessOf = (unit) => {
  const value = Number(unit?.readiness);
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 100;
};
const isIneffective = (unit) => readinessOf(unit) <= 60;
const isWithdrawing = (unit) => fold(unit?.status) === "withdrawing" || fold(unit?.posture) === "withdrawing";

// War/peace vocabulary for the order layer. Active wars and active alliance-like
// agreements are read here in the same way the combat rules read them: allies
// and co-belligerents never fight each other, even if a ledger record puts them
// on opposite sides of another war.
const ACTIVE_WAR_STATUSES = new Set(["active"]);
const FRIENDLY_AGREEMENT_TYPES = new Set(["alliance", "mutual_defense", "military_cooperation", "military_access", "guarantee"]);

const warIsActive = (war) => war && typeof war === "object" && ACTIVE_WAR_STATUSES.has(fold(war.status));
const sideHas = (side, owner) => Array.isArray(side) && side.some((name) => fold(name) === fold(owner));
const sameOwner = (a, b) => fold(a) !== "" && fold(a) === fold(b);

export const areFriendly = (world, ownerA, ownerB) => {
  if (!clean(ownerA) || !clean(ownerB)) return false;
  if (sameOwner(ownerA, ownerB)) return true;
  const wars = Array.isArray(world?.wars) ? world.wars : [];
  for (const war of wars) {
    if (!warIsActive(war)) continue;
    if ((sideHas(war.sideA, ownerA) && sideHas(war.sideA, ownerB))
      || (sideHas(war.sideB, ownerA) && sideHas(war.sideB, ownerB))) {
      return true;
    }
  }
  const agreements = Array.isArray(world?.agreements) ? world.agreements : [];
  for (const agreement of agreements) {
    if (fold(agreement?.status) !== "active") continue;
    if (!FRIENDLY_AGREEMENT_TYPES.has(fold(agreement?.type))) continue;
    if (sideHas(agreement.parties, ownerA) && sideHas(agreement.parties, ownerB)) return true;
  }
  return false;
};

// The active war in which the two owners are on opposite sides, or null.
export const warBetween = (world, ownerA, ownerB) => {
  if (!clean(ownerA) || !clean(ownerB) || sameOwner(ownerA, ownerB)) return null;
  // Allies and co-belligerents never fight, even when a contradictory war
  // record puts them on opposite sides: there is no war between them.
  if (areFriendly(world, ownerA, ownerB)) return null;
  const wars = Array.isArray(world?.wars) ? world.wars : [];
  for (const war of wars) {
    if (!warIsActive(war)) continue;
    if ((sideHas(war.sideA, ownerA) && sideHas(war.sideB, ownerB))
      || (sideHas(war.sideB, ownerA) && sideHas(war.sideA, ownerB))) return war;
  }
  return null;
};

// Why a formation cannot be given a map Move, or "" when it can. The card uses
// this to decide whether to offer Move; the writer uses it to refuse a request.
export const unitMapMoveBlockReason = (unit, player) => {
  if (!clean(player)) return "noPlayer";
  if (!unit || typeof unit !== "object") return "unknownUnit";
  if (fold(unit.ownerCode) !== fold(player)) return "notMine";
  const type = fold(unit.type);
  if (type === "garrison") return "garrison";
  if (type === "artillery" || maneuverClassOf(unit) === "artillery") return "artillery";
  if (fold(unit.status) === "pending") return "pending";
  if (fold(unit.status) === "defeated") return "defeated";
  if (fold(unit.status) === "routed") return "routed";
  if (isWithdrawing(unit)) return "withdrawing";
  if (clean(unit.committedTo) || fold(unit.status) === "engaged") return "committed";
  if (!finite(unit.lng) || !finite(unit.lat)) return "unknownUnit";
  return "";
};

const isLandManeuver = (unit) => {
  if (!unit || fold(unit.type) === "naval" || fold(unit.type) === "air" || fold(unit.type) === "garrison") return false;
  const cls = maneuverClassOf(unit);
  return cls === "infantry" || cls === "irregular" || cls === "armour" || cls === "mechanized";
};
const isLandFieldFormation = (unit) => {
  if (!unit || fold(unit.type) === "naval" || fold(unit.type) === "air" || fold(unit.type) === "garrison") return false;
  const cls = maneuverClassOf(unit);
  return ["infantry", "irregular", "armour", "mechanized", "artillery"].includes(cls);
};

// Why a formation cannot be given an Attack order against `target`, or "" when
// it can. `world` is needed for peace/alliance/war checks; a missing world is
// treated as "no known wars or alliances".
export const unitMapAttackBlockReason = (unit, player, target, world = null) => {
  if (!clean(player)) return "noPlayer";
  if (!unit || typeof unit !== "object") return "unknownUnit";
  if (fold(unit.ownerCode) !== fold(player)) return "notMine";
  if (fold(unit.status) === "pending") return "pending";
  if (fold(unit.status) === "defeated") return "defeated";
  if (fold(unit.status) === "routed") return "routed";
  if (isWithdrawing(unit)) return "withdrawing";
  if (Number(unit.withdrawCooldownHours) > 0) return "cooldown";
  if (!isLandManeuver(unit)) return "notManeuver";
  if (isIneffective(unit)) return "combatIneffective";
  if (!target || typeof target !== "object") return "targetUnknown";
  if (fold(target.status) === "defeated" || (finite(target.strength) && Number(target.strength) <= 0)) return "targetUnknown";
  if (sameOwner(unit.ownerCode, target.ownerCode)) return "self";
  if (fold(target.type) === "garrison" || maneuverClassOf(target) === "garrison") return "targetGarrison";
  if (!isLandFieldFormation(target)) return "badTarget";
  if (world && areFriendly(world, unit.ownerCode, target.ownerCode) && !warBetween(world, unit.ownerCode, target.ownerCode)) return "friendly";
  if (world && areFriendly(world, unit.ownerCode, target.ownerCode)) return "friendly";
  if (fold(unit.status) === "engaged" || clean(unit.committedTo)) {
    // An engaged formation may only designate the engagement it is already in;
    // it cannot march off to attack someone else without withdrawing first.
    if (!clean(unit.committedTo) || clean(target.committedTo) !== clean(unit.committedTo)) return "engaged";
  }
  return "";
};

// ---- Capture orders (Stage 3) ----------------------------------------------

// Resolve the target a capture request names into a capturable site record.
// `{ site }` on success; `{ reason }` ("targetUnknown" | "notCapturable") when
// the target is absent or is not a capturable settlement/site.
const resolveCapturableTarget = (world, target) => {
  if (target === null || target === undefined || clean(target) === "") return { reason: "targetUnknown" };
  if (typeof target === "string" || typeof target === "number") {
    if (!world) return { reason: "targetUnknown" };
    const site = findCapturableSite(world, clean(target));
    return site ? { site } : { reason: "notCapturable" };
  }
  if (typeof target !== "object") return { reason: "notCapturable" };
  const id = clean(target.targetId ?? target.id ?? "");
  if (world && id) {
    const site = findCapturableSite(world, id);
    if (site) return { site };
    // An object that carries a targetKind was shaped like a capture target but
    // no longer resolves (destroyed site, stale card); anything else (an
    // airfield marker, a unit, a landmark) is simply not capturable.
    return { reason: clean(target.targetKind) ? "targetUnknown" : "notCapturable" };
  }
  // No world to check against: accept a record already shaped like a capturable
  // site (targetId/targetKind/coordinates); refuse everything else.
  if ((clean(target.targetKind) === "key" || clean(target.targetKind) === "site")
    && finite(target.lng) && finite(target.lat)) {
    return { site: { ...target, targetId: clean(target.targetId ?? target.id ?? "") } };
  }
  return { reason: "notCapturable" };
};

// Why a formation cannot be given a Capture order against `target`, or "" when
// it can. `target` may be a capturable site record (from `findCapturableSite` /
// `capturableSites`), a target id, or null (the unit card's probe: with no
// target yet the unit checks run and "targetUnknown" is reported, exactly like
// `unitMapAttackBlockReason`). `world` supplies the capturable-site list,
// war/alliance checks and active engagements; a missing world still refuses
// own sites and non-manoeuvre/ineffective/committed formations.
export const unitMapCaptureBlockReason = (unit, player, target = null, world = null) => {
  if (!clean(player)) return "noPlayer";
  if (!unit || typeof unit !== "object") return "unknownUnit";
  if (fold(unit.ownerCode) !== fold(player)) return "notMine";
  if (fold(unit.status) === "pending") return "pending";
  if (fold(unit.status) === "defeated") return "defeated";
  if (fold(unit.status) === "routed") return "routed";
  if (isWithdrawing(unit)) return "withdrawing";
  if (Number(unit.withdrawCooldownHours) > 0) return "cooldown";
  if (!isLandManeuver(unit)) return "notManeuver";
  if (isIneffective(unit)) return "combatIneffective";
  if (clean(unit.committedTo) || fold(unit.status) === "engaged") return "engaged";
  const resolved = resolveCapturableTarget(world, target);
  if (!resolved.site) return resolved.reason || "targetUnknown";
  const site = resolved.site;
  const controller = clean(site.controller);
  const owner = clean(site.ownerCode);
  // The effective controller decides ownership; the nominal owner only when no
  // controller is recorded. (A site owned by the player but controlled by the
  // enemy is a hostile target — recapturing it is allowed.)
  const effective = controller || owner;
  if (sameOwner(unit.ownerCode, effective)) return "ownSite";
  if (world && areFriendly(world, unit.ownerCode, effective)) return "friendlySite";
  if (siteInBattlefield(world, site)) return "battlefield";
  return "";
};

// Why a formation cannot be given a Withdraw order, or "" when it can.
export const unitMapWithdrawBlockReason = (unit, player) => {
  if (!clean(player)) return "noPlayer";
  if (!unit || typeof unit !== "object") return "unknownUnit";
  if (fold(unit.ownerCode) !== fold(player)) return "notMine";
  if (fold(unit.status) === "pending") return "pending";
  if (fold(unit.status) === "defeated") return "defeated";
  if (fold(unit.status) === "routed") return "routed";
  if (!isLandManeuver(unit)) return "notManeuver";
  if (isWithdrawing(unit)) return "alreadyWithdrawing";
  if (!clean(unit.committedTo) && fold(unit.status) !== "engaged") return "notInContact";
  return "";
};

export const unitCanHold = (unit, player) => {
  if (!clean(player)) return false;
  if (!unit || typeof unit !== "object") return false;
  if (fold(unit.ownerCode) !== fold(player)) return false;
  if (fold(unit.status) === "pending" || fold(unit.status) === "defeated") return false;
  return true;
};

const unitOrderId = (unitId) => `player-move-${clean(unitId, 80)}`;

const findUnit = (world, unitId) => {
  const id = clean(unitId);
  if (!id || !Array.isArray(world?.units)) return null;
  return world.units.find((unit) => unit && clean(unit.id) === id) ?? null;
};

const ordersOf = (world) => (Array.isArray(world?.pendingUnitOrders) ? world.pendingUnitOrders.filter((order) => order && typeof order === "object") : []);

// Whether a place is inside an opposing formation's ground zone of control.
// Used only while a formation is cooling down after a withdrawal: it may move,
// but not straight back into contact.
const hostileZocAt = (world, owner, lng, lat) => {
  const units = Array.isArray(world?.units) ? world.units : [];
  const measure = worldMeasureOf(world);
  for (const unit of units) {
    if (!unit || !finite(unit.lng) || !finite(unit.lat)) continue;
    if (fold(unit.ownerCode) === fold(owner)) continue;
    if (!warBetween(world, owner, unit.ownerCode)) continue;
    if (fold(unit.status) === "defeated" || fold(unit.status) === "pending") continue;
    const zoc = zocRadiusKm(unit);
    if (zoc <= 0) continue;
    if (mapKm(measure, Number(unit.lng), Number(unit.lat), lng, lat) <= zoc + 0.01) return true;
  }
  return false;
};

// Write a player Move order for one of the player's formations. Replaces any
// standing order that formation already had (a move, patrol, attack or
// withdraw), and replaces the units array and pending orders on a new world;
// the input is never changed. Returns { ok: true, world, order, distanceKm, ... }
// or { ok: false, error } with a message from UNIT_MAP_ORDER_MESSAGES.
export const applyUnitMoveOrder = (world, {
  unitId,
  toLng,
  toLat,
  targetLabel = "",
  player = "",
  gameDate = "",
  round = 0,
  origin = "player",
} = {}) => {
  const unit = findUnit(world, unitId);
  const blocked = unitMapMoveBlockReason(unit, player);
  if (blocked) return { ok: false, error: UNIT_MAP_ORDER_MESSAGES[blocked] };
  if (!finite(toLng) || !finite(toLat) || Math.abs(Number(toLat)) > 90 || Math.abs(Number(toLng)) > 180) {
    return { ok: false, error: UNIT_MAP_ORDER_MESSAGES.noPlace };
  }
  const lng = round4(toLng);
  const lat = round4(toLat);
  const distanceKm = kmOnMap(Number(unit.lat), Number(unit.lng), lat, lng, worldMeasureOf(world));
  if (!Number.isFinite(distanceKm) || distanceKm <= UNIT_MAP_MOVE_ARRIVAL_KM) {
    return { ok: false, error: UNIT_MAP_ORDER_MESSAGES.tooClose };
  }
  if (Number(unit.withdrawCooldownHours) > 0 && hostileZocAt(world, unit.ownerCode, lng, lat)) {
    return { ok: false, error: UNIT_MAP_ORDER_MESSAGES.cooldown };
  }
  const id = clean(unit.id);
  const order = {
    id: unitOrderId(id),
    unitId: id,
    kind: "move",
    toLng: lng,
    toLat: lat,
    radiusKm: 0,
    untilRound: 0,
    targetLabel: clean(targetLabel, 160),
    issuedAt: clean(gameDate, 40),
    issuedRound: Math.max(0, Math.trunc(Number(round) || 0)),
    ...orderOriginField(origin),
  };
  const nextOrders = [...ordersOf(world).filter((entry) => clean(entry.unitId) !== id), order];
  const stamp = new Date().toISOString();
  const nextUnits = world.units.map((entry) => {
    if (!entry || clean(entry.id) !== id) return entry;
    return {
      ...entry,
      status: "moving",
      // No fixed posture: the formation is moving under its order until it
      // arrives, then reads idle. (A leftover "transit" posture would stay on
      // the card as "In transit" after the move was over.)
      posture: "",
      orderId: "",
      updatedAt: stamp,
    };
  });
  return {
    ok: true,
    world: { ...world, units: nextUnits, pendingUnitOrders: nextOrders },
    order,
    distanceKm,
    unit: nextUnits.find((entry) => entry && clean(entry.id) === id) ?? null,
  };
};

// Open war at order issue (spec §6.1): one engine-owned path, no AI provider
// needed. Creates exactly one active war between the two owners if none is
// active between them, and queues an opening for the engine's timeline event.
// Returns { ok, world, war, opening, opened }.
export const openWarAtOrderIssue = (world, {
  aggressor = "",
  target = "",
  cause = "attack",
  unitId = "",
  targetId = "",
  date = "",
  round = 0,
} = {}) => {
  const a = clean(aggressor);
  const b = clean(target);
  if (!a || !b || sameOwner(a, b)) return { ok: false, error: UNIT_MAP_ORDER_MESSAGES.self, world };
  const existing = warBetween(world, a, b);
  if (existing) return { ok: true, world, war: existing, opening: null, opened: false };
  if (areFriendly(world, a, b)) return { ok: false, error: UNIT_MAP_ORDER_MESSAGES.friendly, world };
  const stamp = clean(date, 40);
  const wars = Array.isArray(world?.wars) ? world.wars : [];
  const baseId = `war-${slug(a)}-${slug(b)}-${stamp || "unknown"}`;
  let id = baseId;
  for (let n = 2; wars.some((war) => fold(war?.id) === fold(id)); n += 1) id = `${baseId}-${n}`;
  const war = {
    id,
    title: `${a}–${b} War`,
    status: "active",
    sideA: [a],
    sideB: [b],
    startedDate: stamp,
    lastUpdatedDate: stamp,
    cause: clean(cause === "capture"
      ? "War opened by a capture order"
      : (cause === "declare" || cause === "declaration" || cause === "diplomacy")
        ? "War declared"
        : "War opened by an attack order", 200),
    note: "",
    sourceEventIds: [],
    storylineIds: [],
    createdRound: Math.max(0, Math.trunc(Number(round) || 0)),
    updatedRound: Math.max(0, Math.trunc(Number(round) || 0)),
  };
  const opening = {
    id: `war-open-${id}`,
    warId: id,
    aggressor: a,
    target: b,
    cause: clean(cause, 40) || "attack",
    unitId: clean(unitId, 80),
    targetId: clean(targetId, 80),
    date: stamp,
    round: Math.max(0, Math.trunc(Number(round) || 0)),
  };
  return {
    ok: true,
    world: {
      ...world,
      wars: [...wars, war],
      warOpenings: [...(Array.isArray(world?.warOpenings) ? world.warOpenings : []), opening],
    },
    war,
    opening,
    opened: true,
  };
};

// Attack order: own land maneuver formation -> foreign land field formation.
// At peace, war is confirmed first (confirmWar/confirmed true) and opens here.
// Already in contact with the target's engagement: designates it and holds.
export const applyUnitAttackOrder = (world, {
  unitId,
  targetUnitId = "",
  targetId = "",
  player = "",
  gameDate = "",
  round = 0,
  confirmWar = false,
  confirmed = false,
  origin = "player",
} = {}) => {
  const unit = findUnit(world, unitId);
  const wanted = clean(targetUnitId || targetId, 80);
  const target = findUnit(world, wanted);
  const blocked = unitMapAttackBlockReason(unit, player, target, world);
  if (blocked) {
    if (blocked === "targetUnknown" && !wanted) return { ok: false, error: UNIT_MAP_ORDER_MESSAGES.targetUnknown };
    return { ok: false, error: UNIT_MAP_ORDER_MESSAGES[blocked] || UNIT_MAP_ORDER_MESSAGES.targetUnknown };
  }
  const war = warBetween(world, unit.ownerCode, target.ownerCode);
  if (!war && !(confirmWar || confirmed)) {
    return {
      ok: false,
      needsWarConfirmation: true,
      targetOwner: target.ownerCode,
      targetName: target.name,
      targetUnitId: clean(target.id),
      error: UNIT_MAP_ORDER_MESSAGES.needsWar,
    };
  }
  let nextWorld = world;
  let warOpened = null;
  if (!war) {
    const opened = openWarAtOrderIssue(world, {
      aggressor: unit.ownerCode,
      target: target.ownerCode,
      cause: "attack",
      unitId: clean(unit.id),
      targetId: clean(target.id),
      date: gameDate,
      round,
    });
    if (!opened.ok) return { ok: false, error: opened.error };
    nextWorld = opened.world;
    warOpened = opened.war;
  }
  const id = clean(unit.id);
  const order = {
    id: `player-attack-${id}`,
    unitId: id,
    kind: "attack",
    targetUnitId: clean(target.id),
    targetId: clean(target.id),
    targetLabel: clean(target.name, 160),
    toLng: round4(target.lng),
    toLat: round4(target.lat),
    radiusKm: 0,
    untilRound: 0,
    issuedAt: clean(gameDate, 40),
    issuedRound: Math.max(0, Math.trunc(Number(round) || 0)),
    ...orderOriginField(origin),
  };
  const nextOrders = [...ordersOf(nextWorld).filter((entry) => clean(entry.unitId) !== id), order];
  const stamp = new Date().toISOString();
  const nextUnits = nextWorld.units.map((entry) => {
    if (!entry || clean(entry.id) !== id) return entry;
    const inContact = Boolean(clean(entry.committedTo));
    return {
      ...entry,
      status: inContact ? "engaged" : "idle",
      posture: inContact ? "holding" : "",
      orderId: "",
      updatedAt: stamp,
    };
  });
  return {
    ok: true,
    world: { ...nextWorld, units: nextUnits, pendingUnitOrders: nextOrders },
    order,
    unit: nextUnits.find((entry) => entry && clean(entry.id) === id) ?? null,
    target,
    warOpened,
  };
};

// Capture order: own land manoeuvre formation -> hostile key settlement or
// capturable site (spec §6.2, §10.2). At peace, war is confirmed first
// (confirmWar/confirmed true: the caller has shown the "Declare war?" dialog)
// and opens here, at order issue, through the same openWarAtOrderIssue path an
// Attack uses (cause "capture", exactly one war record). The order carries the
// target's fields the operational engine reads: kind "capture", targetId,
// targetKind, targetOwner, toLng/toLat. It replaces any earlier order for the
// formation; Move/Attack/Hold/Withdraw issued later replace it again.
// Returns { ok: true, world, order, unit, target, warOpened } or
// { ok: false, error } / { ok: false, needsWarConfirmation: true, ... }.
export const applyUnitCaptureOrder = (world, {
  unitId,
  targetId = "",
  player = "",
  gameDate = "",
  round = 0,
  confirmWar = false,
  confirmed = false,
  origin = "player",
} = {}) => {
  const unit = findUnit(world, unitId);
  const wanted = clean(targetId, 80);
  const blocked = unitMapCaptureBlockReason(unit, player, wanted, world);
  if (blocked) {
    return { ok: false, error: UNIT_MAP_ORDER_MESSAGES[blocked] || UNIT_MAP_ORDER_MESSAGES.targetUnknown };
  }
  const target = findCapturableSite(world, wanted);
  if (!target) return { ok: false, error: UNIT_MAP_ORDER_MESSAGES.notCapturable };
  const targetOwner = clean(target.controller) || clean(target.ownerCode);
  const war = targetOwner ? warBetween(world, unit.ownerCode, targetOwner) : null;
  if (targetOwner && !war && !(confirmWar || confirmed)) {
    return {
      ok: false,
      needsWarConfirmation: true,
      targetOwner,
      targetName: target.name,
      targetId: target.targetId,
      error: UNIT_MAP_ORDER_MESSAGES.captureNeedsWar,
    };
  }
  let nextWorld = world;
  let warOpened = null;
  if (targetOwner && !war) {
    const opened = openWarAtOrderIssue(world, {
      aggressor: unit.ownerCode,
      target: targetOwner,
      cause: "capture",
      unitId: clean(unit.id),
      targetId: target.targetId,
      date: gameDate,
      round,
    });
    if (!opened.ok) return { ok: false, error: opened.error };
    nextWorld = opened.world;
    warOpened = opened.war;
  }
  const id = clean(unit.id);
  const order = {
    id: `player-capture-${id}`,
    unitId: id,
    kind: "capture",
    targetId: target.targetId,
    targetKind: target.targetKind,
    targetOwner,
    targetLabel: clean(target.name, 160),
    toLng: round4(target.lng),
    toLat: round4(target.lat),
    radiusKm: 0,
    untilRound: 0,
    issuedAt: clean(gameDate, 40),
    issuedRound: Math.max(0, Math.trunc(Number(round) || 0)),
    ...orderOriginField(origin),
  };
  const nextOrders = [...ordersOf(nextWorld).filter((entry) => clean(entry.unitId) !== id), order];
  const stamp = new Date().toISOString();
  const nextUnits = nextWorld.units.map((entry) => {
    if (!entry || clean(entry.id) !== id) return entry;
    return {
      ...entry,
      // Marches to the site under the engine's normal movement rules; the
      // engine switches it to "capturing" once the site is in its zone of
      // control. committedTo is left untouched (a capture formation is not
      // engaged).
      status: "moving",
      posture: "",
      orderId: "",
      updatedAt: stamp,
    };
  });
  return {
    ok: true,
    world: { ...nextWorld, units: nextUnits, pendingUnitOrders: nextOrders },
    order,
    unit: nextUnits.find((entry) => entry && clean(entry.id) === id) ?? null,
    target,
    warOpened,
  };
};

// Withdraw order: an engaged land maneuver formation breaks contact. The
// operational engine moves it directly away from the enemy; no destination is
// clicked. While withdrawing it holds no attacking power and takes 1.5x losses.
export const applyUnitWithdrawOrder = (world, {
  unitId,
  player = "",
  gameDate = "",
  round = 0,
  origin = "player",
} = {}) => {
  const unit = findUnit(world, unitId);
  const blocked = unitMapWithdrawBlockReason(unit, player);
  if (blocked) return { ok: false, error: UNIT_MAP_ORDER_MESSAGES[blocked] };
  const id = clean(unit.id);
  const order = {
    id: `player-withdraw-${id}`,
    unitId: id,
    kind: "withdraw",
    targetLabel: clean(unit.committedTo, 160),
    issuedAt: clean(gameDate, 40),
    issuedRound: Math.max(0, Math.trunc(Number(round) || 0)),
    ...orderOriginField(origin),
  };
  const nextOrders = [...ordersOf(world).filter((entry) => clean(entry.unitId) !== id), order];
  const stamp = new Date().toISOString();
  const nextUnits = world.units.map((entry) => {
    if (!entry || clean(entry.id) !== id) return entry;
    return {
      ...entry,
      status: "withdrawing",
      posture: "withdrawing",
      orderId: "",
      updatedAt: stamp,
    };
  });
  return {
    ok: true,
    world: { ...world, units: nextUnits, pendingUnitOrders: nextOrders },
    order,
    unit: nextUnits.find((entry) => entry && clean(entry.id) === id) ?? null,
  };
};

// Call a formation's standing order off and leave it on station. While engaged
// this holds and defends in place: the attack/withdraw order clears, the
// formation stays committed to its engagement, and its posture reads holding.
// Returns { ok: true, world, unit, clearedOrder } or { ok: false, error }.
export const applyUnitHoldOrder = (world, { unitId, player = "", gameDate = "", round = 0 } = {}) => {
  if (!clean(player)) return { ok: false, error: UNIT_MAP_ORDER_MESSAGES.noPlayer };
  const unit = findUnit(world, unitId);
  if (!unit) return { ok: false, error: UNIT_MAP_ORDER_MESSAGES.unknownUnit };
  if (fold(unit.ownerCode) !== fold(player)) return { ok: false, error: UNIT_MAP_ORDER_MESSAGES.notMine };
  if (fold(unit.status) === "pending" || fold(unit.status) === "defeated") {
    return { ok: false, error: UNIT_MAP_ORDER_MESSAGES[fold(unit.status)] };
  }
  const id = clean(unit.id);
  const orders = ordersOf(world);
  const clearedOrder = orders.find((entry) => clean(entry.unitId) === id) ?? null;
  const engaged = Boolean(clean(unit.committedTo));
  // "capturing" is a formation camped around a site under a Capture order: it
  // is not engaged, and Hold calls the capture off and leaves it holding there.
  const inLine = engaged
    || fold(unit.status) === "engaged"
    || fold(unit.status) === "withdrawing"
    || fold(unit.status) === "routed"
    || fold(unit.status) === "capturing";
  if (!inLine && !clearedOrder && fold(unit.status) !== "moving") {
    return { ok: false, error: UNIT_MAP_ORDER_MESSAGES.noOrder };
  }
  const stamp = new Date().toISOString();
  const nextUnits = world.units.map((entry) => {
    if (!entry || clean(entry.id) !== id) return entry;
    let status = entry.status;
    if (engaged) status = "engaged";
    else if (fold(entry.status) === "moving"
      || fold(entry.status) === "withdrawing"
      || fold(entry.status) === "routed"
      || fold(entry.status) === "engaged"
      || fold(entry.status) === "capturing") status = "idle";
    return {
      ...entry,
      status,
      posture: "holding",
      orderId: "",
      updatedAt: stamp,
    };
  });
  const nextOrders = orders.filter((entry) => clean(entry.unitId) !== id);
  return {
    ok: true,
    world: { ...world, units: nextUnits, pendingUnitOrders: nextOrders },
    unit: nextUnits.find((entry) => entry && clean(entry.id) === id) ?? null,
    clearedOrder,
  };
};
