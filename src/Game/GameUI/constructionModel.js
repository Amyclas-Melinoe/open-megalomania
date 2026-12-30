/*! Open Megalomania — fork: pure helpers behind the Construction drawer, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Everything the Construction panel computes that can be tested without React:
// costs, reserve, efficiency-ramp ETA, region ownership filtering, plain-word
// order descriptions, form validation and the pure world transforms used to
// queue and withdraw orders. No React, no runtime store, no fetch, no AI.
// construction.jsx re-exports these and is the only file that writes (through
// the runtime's world write queue).
import { createEconomyState } from "../../engine/economy/state.js";
import { createModernState } from "../../engine/economy/modernState.js";
import { formatLedgerNumber } from "../../engine/economy/summary.js";

// Pending orders the engine accepts in `state.modern.pendingOrders` before it
// refuses more (spec §4/§5: bounded at 32).
export const MAX_PENDING_ORDERS = 32;

// Player-facing messages the panel shows when a write or the form is refused.
// Kept in a display constant so the English catalog extracts them with the rest
// of the Construction panel's strings.
export const CONSTRUCTION_MESSAGES = Object.freeze({
  queueFull: "The order queue is full. Withdraw an order before adding another.",
  noEconomy: "This scenario does not define a buildable economy.",
  noModern: "This economy does not support construction orders.",
  orderFailed: "The order could not be queued. Try again.",
  withdrawFailed: "The order could not be withdrawn. Try again.",
  badCapacity: "Capacity must be at least 0.1.",
  badIc: "IC/day must be a number of 0 or more.",
  regionRequired: "Choose a region for this site.",
  typeRequired: "Choose a site type to build.",
  playerRequired: "No country is set for this game, so construction orders cannot be placed.",
});

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const cleanText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// A finite number from an input string/number, or null when blank or not one.
export const finiteNumber = (value) => {
  if (typeof value === "string" && value.trim() === "") return null;
  if (value === null || value === undefined || typeof value === "boolean") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const nonNegative = (value) => {
  const number = finiteNumber(value);
  return number !== null && number > 0 ? number : 0;
};

// A plain number the way an input box holds it: at most three decimals and no
// trailing zeros, so a 0.5 IC/day spare reads "0.5" and never "0.5000000001".
export const formatConstructionNumber = (value) => {
  const number = finiteNumber(value);
  if (number === null) return "";
  return String(Math.round(number * 1000) / 1000);
};

// What one construction project of `capacity` costs (spec §3/§8): IC-days,
// materials (perCapacity × capacity) and, for sources with a finite reserve
// recipe, the derived reserve (capacity × reservePerCapacity).
export const constructionCost = (buildable, capacity) => {
  const cap = nonNegative(capacity);
  const icDaysPerCapacity = nonNegative(buildable?.icDaysPerCapacity);
  const targetICDays = icDaysPerCapacity * cap;
  const rawInputs = Array.isArray(buildable?.inputs) ? buildable.inputs : [];
  const materials = [];
  for (const input of rawInputs) {
    if (!isRecord(input)) continue;
    const resourceId = cleanText(input.resourceId ?? input.resource);
    if (!resourceId) continue;
    const perCapacity = nonNegative(input.perCapacity);
    if (perCapacity <= 0) continue;
    materials.push({
      resourceId,
      label: cleanText(input.label) || resourceId,
      unit: cleanText(input.unit),
      perCapacity,
      amount: perCapacity * cap,
    });
  }
  // `reservePerCapacity` only counts on a source: the built site holds that
  // reserve per capacity unit. Anything else has no derived reserve.
  const rawReserve = finiteNumber(buildable?.reservePerCapacity);
  const reservePerCapacity = buildable?.role === "source" && rawReserve !== null && rawReserve >= 0 ? rawReserve : null;
  const reserve = reservePerCapacity !== null ? reservePerCapacity * cap : null;
  return { capacity: cap, targetICDays, materials, reserve, reservePerCapacity };
};

// How the built token's owner is decided (spec §4): sources follow the land
// they sit on; every other role stays with the polity that built it.
export const ownerRuleOf = (buildable) => {
  const role = cleanText(buildable?.role);
  return role === "source" ? "land" : "country";
};

// Simulate the efficiency ramp tick by tick: each tick does
// icPerDay × efficiency × workDaysPerTick IC-days and then raises efficiency
// by efficiencyGainPerTick (capped at 1). Returns { ticks, days, months }, or
// null when the work can never finish (no allocation, no work days, or zero
// efficiency with no gain). It is an estimate only: materials, power and
// shared factory capacity can pause or slow the work.
export const estimateConstructionTicks = ({
  remainingICDays,
  icPerDay,
  efficiency,
  efficiencyGainPerTick = 0,
  workDaysPerTick = 30,
  maxTicks = 100000,
} = {}) => {
  const remaining = Math.max(0, finiteNumber(remainingICDays) ?? 0);
  const rate = Math.max(0, finiteNumber(icPerDay) ?? 0);
  const workDays = Math.max(0, finiteNumber(workDaysPerTick) ?? 0);
  const gain = Math.max(0, finiteNumber(efficiencyGainPerTick) ?? 0);
  if (remaining <= 0) return { ticks: 0, days: 0, months: 0 };
  if (!(rate > 0) || !(workDays > 0)) return null;
  let currentEfficiency = Math.max(0, Math.min(1, finiteNumber(efficiency) ?? 0));
  if (currentEfficiency <= 0 && gain <= 0) return null;
  const limit = Math.max(1, Math.floor(Number(maxTicks) || 100000));
  let left = remaining;
  let ticks = 0;
  while (left > 1e-9 && ticks < limit) {
    const work = rate * currentEfficiency * workDays;
    left -= work;
    currentEfficiency = Math.min(1, currentEfficiency + gain);
    ticks += 1;
  }
  if (left > 1e-9) return null;
  const days = ticks * workDays;
  const rawMonths = days / 30;
  const months = rawMonths >= 1 ? Math.round(rawMonths * 10) / 10 : Math.round(rawMonths * 100) / 100;
  return { ticks, days, months };
};

// The IC/day a requested allocation actually gets from the shared factory pool
// once every request is scaled down to the factories' capacity. `existing`
// is what production lines and other projects already ask for.
export const effectiveConstructionIC = ({ requestedIC, existingAllocatedIC = 0, capacityIC = 0 } = {}) => {
  const requested = nonNegative(requestedIC);
  const existing = nonNegative(existingAllocatedIC);
  const capacity = nonNegative(capacityIC);
  if (requested <= 0 || capacity <= 0) return 0;
  const total = existing + requested;
  return total > capacity + 1e-9 ? (requested * capacity) / total : requested;
};

// Which polity owns a region: `world.regionOwnershipOverrides` wins over the
// map's own baked owner/country on the catalog row. An explicit empty override
// means the region has no owner (it does not fall back to the baked country).
export const regionOwnerOf = (row, ownership) => {
  if (!isRecord(row)) return "";
  const id = cleanText(row.id);
  const overrides = isRecord(ownership) ? ownership : {};
  if (id && Object.prototype.hasOwnProperty.call(overrides, id)) {
    return cleanText(overrides[id]);
  }
  return cleanText(row.owner) || cleanText(row.country);
};

// The regions the player may build in, as sorted { id, name } options. When
// the map says who owns its regions, only the player's land is offered (a
// region with an empty override is nobody's); when no ownership is known at
// all (an old or custom catalog), every catalog region is offered, and the
// panel falls back to a plain region-id box when this list comes back empty.
export const buildRegionOptions = ({ catalog, ownership = {}, player = "" } = {}) => {
  const overrides = isRecord(ownership) ? ownership : {};
  const rows = [];
  const seen = new Set();
  for (const row of Array.isArray(catalog) ? catalog : []) {
    if (!isRecord(row)) continue;
    const id = cleanText(row.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    rows.push({ id, name: cleanText(row.name) || id, owner: regionOwnerOf(row, overrides) });
  }
  const playerName = cleanText(player).toLowerCase();
  const ownershipKnown = Object.keys(overrides).length > 0 || rows.some((row) => row.owner !== "");
  const kept = ownershipKnown && playerName
    ? rows.filter((row) => row.owner.toLowerCase() === playerName)
    : rows;
  kept.sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
  return kept.map(({ id, name }) => ({ id, name }));
};

// The player's short name for a project in a queued-order line.
const projectNameOf = (order, projectNames) => {
  const id = cleanText(order?.id);
  return cleanText(projectNames?.[id]) || id || "project";
};

// A plain-words description of one raw pending order for the Queued orders
// list. Names come from the catalog/buildable/projects when available and fall
// back to the raw id; the whole line is rendered data-no-translate.
export const describePendingOrder = (order, { regionNames = {}, typeLabels = {}, projectNames = {} } = {}) => {
  if (!isRecord(order)) return "";
  const type = cleanText(order.type);
  if (type === "orderConstruction") {
    const tokenType = cleanText(order.tokenType);
    const typeLabel = cleanText(typeLabels?.[tokenType]) || tokenType || "site";
    const regionId = cleanText(order.region);
    const regionLabel = cleanText(regionNames?.[regionId]) || regionId || "region";
    const capacity = formatLedgerNumber(nonNegative(order.capacity));
    const ic = formatLedgerNumber(nonNegative(order.ic));
    const label = cleanText(order.label);
    const labelPart = label && label !== typeLabel ? ` as “${label}”` : "";
    return `Start ${typeLabel}${labelPart} @ ${regionLabel} (capacity ${capacity}, ${ic} IC/day)`;
  }
  if (type === "setConstructionAllocation") {
    const ic = formatLedgerNumber(nonNegative(order.ic));
    return `Change IC/day on ${projectNameOf(order, projectNames)} to ${ic} IC/day`;
  }
  if (type === "cancelConstruction") {
    return `Cancel ${projectNameOf(order, projectNames)}`;
  }
  return `Queued order: ${type || "unknown"}`;
};

// Validate the Start construction form. Capacity must be at least 0.1 and
// IC/day a finite number of 0 or more (0 is allowed: the project is queued
// paused until its IC/day is raised).
export const parseConstructionForm = ({ siteType, capacity, region, ic } = {}) => {
  const errors = {};
  const capacityValue = finiteNumber(capacity);
  const icValue = finiteNumber(ic);
  const siteTypeId = cleanText(siteType);
  const regionId = cleanText(region);
  if (!siteTypeId) errors.siteType = CONSTRUCTION_MESSAGES.typeRequired;
  if (capacityValue === null || capacityValue < 0.1) errors.capacity = CONSTRUCTION_MESSAGES.badCapacity;
  if (!regionId) errors.region = CONSTRUCTION_MESSAGES.regionRequired;
  if (icValue === null || icValue < 0) errors.ic = CONSTRUCTION_MESSAGES.badIc;
  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: { siteType: siteTypeId, region: regionId, capacity: capacityValue, ic: icValue },
  };
};

// The three ledger commands the panel queues (spec §5). Fields are exactly the
// command contract; `label` is omitted when blank so the engine defaults it to
// the token type's label.
export const buildConstructionOrder = ({ polity, siteType, region, capacity, ic, label } = {}) => {
  const order = {
    type: "orderConstruction",
    polity: cleanText(polity),
    tokenType: cleanText(siteType),
    region: cleanText(region),
    capacity: finiteNumber(capacity) ?? 0,
    ic: finiteNumber(ic) ?? 0,
  };
  const cleanLabel = cleanText(label);
  if (cleanLabel) order.label = cleanLabel;
  return order;
};

export const buildAllocationOrder = ({ polity, id, ic } = {}) => ({
  type: "setConstructionAllocation",
  polity: cleanText(polity),
  id: cleanText(id),
  ic: nonNegative(ic),
});

export const buildCancelOrder = ({ polity, id } = {}) => ({
  type: "cancelConstruction",
  polity: cleanText(polity),
  id: cleanText(id),
});

// Pure transform behind "Start construction" / Update / Pause / Resume /
// Cancel: returns a NEW world whose `economy.modern.pendingOrders` ends with
// `order`, never mutating the world, state or orders array passed in. If the
// world has no economy yet, one is created from `world.economyDefinition`
// with the game's current date as its start date; a modern state with no
// pendingOrders array (or no modern block) gains one. The queue is capped at
// MAX_PENDING_ORDERS; a full queue (or a world with no modern economy) returns
// `{ ok: false, error }` so the panel can show the reason as text.
export const preparePendingOrderWrite = (world, order, { startDate = "", max = MAX_PENDING_ORDERS } = {}) => {
  if (!isRecord(world) || !isRecord(order)) return { ok: false, error: CONSTRUCTION_MESSAGES.orderFailed };
  const definition = isRecord(world.economyDefinition) ? world.economyDefinition : null;
  let baseState;
  const hadEconomy = isRecord(world.economy);
  if (hadEconomy) {
    baseState = world.economy;
  } else if (definition) {
    try {
      baseState = createEconomyState(definition, { startDate: cleanText(startDate) });
    } catch {
      return { ok: false, error: CONSTRUCTION_MESSAGES.noEconomy };
    }
  } else {
    return { ok: false, error: CONSTRUCTION_MESSAGES.noEconomy };
  }
  let modern = isRecord(baseState.modern) ? baseState.modern : null;
  if (!modern) {
    if (!definition) return { ok: false, error: CONSTRUCTION_MESSAGES.noEconomy };
    if (!isRecord(definition.modern)) return { ok: false, error: CONSTRUCTION_MESSAGES.noModern };
    try {
      modern = createModernState(definition);
    } catch {
      return { ok: false, error: CONSTRUCTION_MESSAGES.noModern };
    }
    if (!isRecord(modern)) return { ok: false, error: CONSTRUCTION_MESSAGES.noModern };
  }
  const existingOrders = Array.isArray(modern.pendingOrders) ? modern.pendingOrders : [];
  const cap = Math.max(1, Math.floor(Number(max) || MAX_PENDING_ORDERS));
  if (existingOrders.length >= cap) return { ok: false, error: CONSTRUCTION_MESSAGES.queueFull };
  const nextOrders = [...existingOrders, { ...order }];
  const nextModern = {
    ...modern,
    constructions: isRecord(modern.constructions) ? modern.constructions : {},
    pendingOrders: nextOrders,
  };
  return { ok: true, world: { ...world, economy: { ...baseState, modern: nextModern } }, orders: nextOrders };
};

// Pure transform behind Withdraw: remove the order at its position in
// `state.modern.pendingOrders` (the projection's `index`), returning a new
// world and leaving the old orders array untouched. Returns null when there is
// nothing to remove at that position.
export const withdrawPendingOrderFromWorld = (world, index) => {
  if (!isRecord(world) || !isRecord(world.economy)) return null;
  const state = world.economy;
  if (!isRecord(state.modern)) return null;
  const orders = Array.isArray(state.modern.pendingOrders) ? state.modern.pendingOrders : null;
  if (!orders) return null;
  const at = finiteNumber(index);
  if (at === null || !Number.isInteger(at) || at < 0 || at >= orders.length) return null;
  const nextOrders = orders.filter((_, position) => position !== at);
  return {
    ...world,
    economy: { ...state, modern: { ...state.modern, pendingOrders: nextOrders } },
  };
};
