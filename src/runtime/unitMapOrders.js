/*! Open Megalomania — fork: player Move / Hold orders for military tokens on the map, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// A player's Move on a unit card and the next click on the map become a
// standing move order in world.pendingUnitOrders — the same contract the
// engine's own unit director uses (gameState.js normalizePendingUnitOrderEntry
// and advanceStandingOrders). The engine steps the formation toward the
// destination at its own pace on every time skip, AI-driven or engine-only, so
// nothing teleports and no second movement system is needed. The card already
// reads a standing order as "En route to … — about N km to go", and the map
// already draws its heading line.
//
// A Hold cancels the formation's standing order and leaves it on station
// (posture "holding", status idle). Pure: functions take the world and return a
// new one, or { ok: false, error } in words a person can read.

import { kmOnMap } from "./unitMotion.js";

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const finite = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
const round4 = (value) => Math.round(Number(value) * 10000) / 10000;

// The engine's own arrival radius (gameState.js PENDING_ORDER_ARRIVAL_KM): an
// order within this of the formation's current place would be pruned at once,
// so a click that close is refused with a reason instead of silently doing
// nothing. Also used by the unit card to decide whether Move is offered.
export const UNIT_MAP_MOVE_ARRIVAL_KM = 60;

// What a player can be told when a map Move / Hold is refused. Plain words;
// the unit card and the map's mode banner show the same strings.
export const UNIT_MAP_ORDER_MESSAGES = Object.freeze({
  noPlayer: "No player country is set for this game.",
  unknownUnit: "That formation is no longer on the map.",
  notMine: "You can only move your own formations.",
  garrison: "Garrisons hold their station and cannot be moved.",
  pending: "This formation is still awaiting confirmation and cannot be moved yet.",
  committed: "This formation is committed to a battle and cannot be moved.",
  noPlace: "That is not a place on the map.",
  tooClose: "Pick a destination at least 60 km away.",
  noOrder: "This formation has no standing order to call off.",
});

// Why a formation cannot be given a map Move, or "" when it can. The card uses
// this to decide whether to offer Move; the writer uses it to refuse a request.
export const unitMapMoveBlockReason = (unit, player) => {
  if (!clean(player)) return "noPlayer";
  if (!unit || typeof unit !== "object") return "unknownUnit";
  if (fold(unit.ownerCode) !== fold(player)) return "notMine";
  if (fold(unit.type) === "garrison") return "garrison";
  if (fold(unit.status) === "pending") return "pending";
  if (clean(unit.committedTo)) return "committed";
  if (!finite(unit.lng) || !finite(unit.lat)) return "unknownUnit";
  return "";
};

const unitOrderId = (unitId) => `player-move-${clean(unitId, 80)}`;

const findUnit = (world, unitId) => {
  const id = clean(unitId);
  if (!id || !Array.isArray(world?.units)) return null;
  return world.units.find((unit) => unit && clean(unit.id) === id) ?? null;
};

const ordersOf = (world) => (Array.isArray(world?.pendingUnitOrders) ? world.pendingUnitOrders.filter((order) => order && typeof order === "object") : []);

// Write a player Move order for one of the player's formations. Replaces any
// standing order that formation already had (a move or a patrol), and replaces
// the units array and pending orders on a new world; the input is never changed.
// Returns { ok: true, world, order, distanceKm, ... } or
// { ok: false, error } with a message from UNIT_MAP_ORDER_MESSAGES.
export const applyUnitMoveOrder = (world, {
  unitId,
  toLng,
  toLat,
  targetLabel = "",
  player = "",
  gameDate = "",
  round = 0,
} = {}) => {
  const unit = findUnit(world, unitId);
  const blocked = unitMapMoveBlockReason(unit, player);
  if (blocked) return { ok: false, error: UNIT_MAP_ORDER_MESSAGES[blocked] };
  if (!finite(toLng) || !finite(toLat) || Math.abs(Number(toLat)) > 90 || Math.abs(Number(toLng)) > 180) {
    return { ok: false, error: UNIT_MAP_ORDER_MESSAGES.noPlace };
  }
  const lng = round4(toLng);
  const lat = round4(toLat);
  const distanceKm = kmOnMap(Number(unit.lat), Number(unit.lng), lat, lng);
  if (!Number.isFinite(distanceKm) || distanceKm <= UNIT_MAP_MOVE_ARRIVAL_KM) {
    return { ok: false, error: UNIT_MAP_ORDER_MESSAGES.tooClose };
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

// Call a formation's standing order off: drop its move/patrol order and leave
// it on station (posture "holding", status idle if it was moving). Returns
// { ok: true, world, unit, clearedOrder } or { ok: false, error }.
export const applyUnitHoldOrder = (world, { unitId, player = "" } = {}) => {
  if (!clean(player)) return { ok: false, error: UNIT_MAP_ORDER_MESSAGES.noPlayer };
  const unit = findUnit(world, unitId);
  if (!unit) return { ok: false, error: UNIT_MAP_ORDER_MESSAGES.unknownUnit };
  if (fold(unit.ownerCode) !== fold(player)) return { ok: false, error: UNIT_MAP_ORDER_MESSAGES.notMine };
  const id = clean(unit.id);
  const orders = ordersOf(world);
  const clearedOrder = orders.find((entry) => clean(entry.unitId) === id) ?? null;
  if (!clearedOrder && fold(unit.status) !== "moving") {
    return { ok: false, error: UNIT_MAP_ORDER_MESSAGES.noOrder };
  }
  const stamp = new Date().toISOString();
  const nextUnits = world.units.map((entry) => {
    if (!entry || clean(entry.id) !== id) return entry;
    return {
      ...entry,
      status: fold(entry.status) === "moving" ? "idle" : entry.status,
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
