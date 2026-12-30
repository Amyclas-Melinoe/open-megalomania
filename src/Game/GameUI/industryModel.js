/*! Open Megalomania — fork: pure helpers behind the Industry drawer, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Everything the Industry panel computes that can be tested without React:
// equipment reading/grouping, the efficiency-ramp first-unit ETA, spare-aware
// effective IC/day, product-change/retool semantics, tax projection and
// validation, plain-word order descriptions, queue filtering, form validation
// and the pure world transforms that queue and withdraw orders. No React, no
// runtime store, no fetch, no AI.
//
// The one thing reused from constructionModel.js is withdrawPendingOrderFromWorld:
// both drawers withdraw the exact original index in
// `state.modern.pendingOrders` the same way, so a queued order is never
// renumbered or dropped by a sibling drawer.
import { createEconomyState } from "../../engine/economy/state.js";
import { createModernState } from "../../engine/economy/modernState.js";
import { formatLedgerNumber } from "../../engine/economy/summary.js";
import { withdrawPendingOrderFromWorld } from "./constructionModel.js";

export { withdrawPendingOrderFromWorld };

// Pending orders the engine accepts in `state.modern.pendingOrders` before it
// refuses more (the same bound the Construction drawer enforces).
export const MAX_PENDING_ORDERS = 32;

// The pending-order types this drawer owns. Construction keeps its own five;
// the engine carries any command type, so the two lists stay disjoint and each
// drawer shows only its own queue.
export const INDUSTRY_ORDER_TYPES = Object.freeze(["setLine", "cancelLine", "setPolicy"]);

// The Factory pool note shown when owned factory sites are under enemy
// occupation (their capacity is already excluded from the pool's live total).
// Empty when none are. Both wordings are in the English catalog.
export const occupiedFactoryNote = (count) => {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (!n) return "";
  return n === 1
    ? "1 owned factory site is under enemy occupation and adds nothing to the factory pool."
    : `${n} owned factory sites are under enemy occupation and add nothing to the factory pool.`;
};

// Player-facing messages the panel shows when a write or the form is refused.
// Kept in a display constant so the English catalog extracts them with the rest
// of the Industry panel's strings.
export const INDUSTRY_MESSAGES = Object.freeze({
  queueFull: "The order queue is full. Withdraw an order before adding another.",
  noEconomy: "This scenario does not define an economy that can run production lines.",
  noModern: "This economy does not support production lines or tax policy.",
  orderFailed: "The order could not be queued. Try again.",
  withdrawFailed: "The order could not be withdrawn. Try again.",
  badIc: "IC/day must be a number of 0 or more.",
  productRequired: "Choose a product to make.",
  unknownProduct: "Choose a product from the list.",
  sameProduct: "Choose a different product to retool this line.",
  badTaxRate: "Enter a tax rate between 0% and 100%.",
  playerRequired: "No country is set for this game, so industry orders cannot be placed.",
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

export const clampRatio = (value) => {
  const number = finiteNumber(value);
  if (number === null) return 0;
  return Math.max(0, Math.min(1, number));
};

// A plain number the way an input box holds it: at most three decimals and no
// trailing zeros, so a 0.5 IC/day spare reads "0.5" and never "0.5000000001".
export const formatIndustryNumber = (value) => {
  const number = finiteNumber(value);
  if (number === null) return "";
  return String(Math.round(number * 1000) / 1000);
};

// A quantity the way the engine reports it, with enough decimals for the
// smallest equipment inputs (a 30 mm round needs 0.0005 t of rare materials).
export const formatQty = (value, decimals = 4) => formatLedgerNumber(value, decimals);

// ---------------------------------------------------------------------------
// Equipment catalog: read the full definition from the world document (inputs
// and manpower live there, not in projectLedger's compact summary), with the
// projection's equipment list as a safe fallback when the raw definition is
// missing or malformed.

const normalizeResources = (rawResources) => {
  const out = [];
  const seen = new Set();
  for (const entry of Array.isArray(rawResources) ? rawResources : []) {
    if (!isRecord(entry)) continue;
    const id = cleanText(entry.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label: cleanText(entry.label) || id, unit: cleanText(entry.unit) || "units" });
  }
  return out;
};

// Inputs arrive as `{ resourceId: amount }` from the normalized definition, or
// as an array of `{ resourceId|resource, amount|perCapacity }` rows. Rows keep
// the resource catalog's order and labels/units where one exists.
const normalizeEquipmentInputs = (rawInputs, resources) => {
  const amounts = new Map();
  const add = (rawId, rawAmount) => {
    const resourceId = cleanText(rawId);
    const amount = nonNegative(rawAmount);
    if (!resourceId || amount <= 0) return;
    amounts.set(resourceId, (amounts.get(resourceId) ?? 0) + amount);
  };
  if (isRecord(rawInputs)) {
    for (const [resourceId, amount] of Object.entries(rawInputs)) add(resourceId, amount);
  } else if (Array.isArray(rawInputs)) {
    for (const input of rawInputs) {
      if (!isRecord(input)) continue;
      add(input.resourceId ?? input.resource, input.amount ?? input.perCapacity);
    }
  }
  const rows = [];
  const seen = new Set();
  for (const resource of resources) {
    if (!amounts.has(resource.id) || seen.has(resource.id)) continue;
    seen.add(resource.id);
    rows.push({ resourceId: resource.id, label: resource.label, unit: resource.unit, amount: amounts.get(resource.id) });
  }
  for (const resourceId of [...amounts.keys()].filter((id) => !seen.has(id)).sort()) {
    rows.push({ resourceId, label: resourceId, unit: "units", amount: amounts.get(resourceId) });
  }
  return rows;
};

export const normalizeEquipmentList = (rawEquipment, rawResources) => {
  const resources = normalizeResources(rawResources);
  const resourceLabels = new Map(resources.map((resource) => [resource.id, resource.label]));
  const list = [];
  const seen = new Set();
  for (const entry of Array.isArray(rawEquipment) ? rawEquipment : []) {
    if (!isRecord(entry)) continue;
    const id = cleanText(entry.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const outputResource = cleanText(entry.outputResource);
    const outputKind = cleanText(entry.outputKind).toLowerCase() === "resource" ? "resource" : "stockpile";
    list.push({
      id,
      label: cleanText(entry.label) || id,
      category: cleanText(entry.category) || "general",
      issue: cleanText(entry.issue) || "1 unit",
      icDays: nonNegative(entry.icDays),
      manpower: nonNegative(entry.manpower),
      inputs: normalizeEquipmentInputs(entry.inputs, resources),
      outputKind,
      outputResource,
      outputLabel: outputKind === "resource" ? (resourceLabels.get(outputResource) || outputResource) : (cleanText(entry.label) || id),
    });
  }
  return list;
};

// Read the equipment options the pickers offer. The world's own
// `economyDefinition.modern.equipment` carries the full inputs and manpower;
// `projection.definition.modern.equipment` only carries id/label/category/
// issue/icDays, so it is the fallback, never the primary source.
export const readEquipmentCatalog = (world, projection) => {
  const rawEquipment = world?.economyDefinition?.modern?.equipment;
  const projected = projection?.definition?.modern?.equipment;
  const rawResourceList = world?.economyDefinition?.resources;
  const projectedResources = projection?.definition?.resources;
  const source = Array.isArray(rawEquipment) && rawEquipment.length > 0
    ? rawEquipment
    : (Array.isArray(projected) ? projected : []);
  const resources = Array.isArray(rawResourceList) && rawResourceList.length > 0
    ? rawResourceList
    : (Array.isArray(projectedResources) ? projectedResources : []);
  return normalizeEquipmentList(source, resources);
};

export const categoryLabel = (category) => {
  const text = cleanText(category).replace(/[_-]+/g, " ");
  if (!text) return "";
  return text.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
};

// Filter products by a plain search over label, issue, category and id. Blank
// returns the whole list in definition order.
export const filterEquipment = (equipment, query = "") => {
  const list = Array.isArray(equipment) ? equipment : [];
  const needle = cleanText(query).toLowerCase();
  if (!needle) return [...list];
  return list.filter((item) => {
    if (!isRecord(item)) return false;
    return [item.label, item.issue, item.category, categoryLabel(item.category), item.id]
      .some((value) => cleanText(value).toLowerCase().includes(needle));
  });
};

// Group the (optionally searched) equipment by category, in first-appearance
// order so the catalog's own grouping survives. Empty groups are dropped.
export const equipmentGroups = (equipment, query = "") => {
  const filtered = filterEquipment(equipment, query);
  const groups = [];
  const byCategory = new Map();
  for (const item of filtered) {
    const category = cleanText(item.category) || "general";
    let group = byCategory.get(category);
    if (!group) {
      group = { category, label: categoryLabel(category), items: [] };
      byCategory.set(category, group);
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
};

// One-line inputs-per-unit text: "90,000 t Metals, 1,800 t Rare materials".
export const formatInputsText = (inputs) => {
  if (!Array.isArray(inputs) || inputs.length === 0) return "";
  return inputs.map((input) => {
    if (!isRecord(input)) return "";
    const unit = cleanText(input.unit);
    const label = cleanText(input.label) || cleanText(input.resourceId);
    return `${formatQty(input.amount)}${unit ? ` ${unit}` : ""} ${label}`.trim();
  }).filter(Boolean).join(", ");
};

export const equipmentInputsText = (equipment) => formatInputsText(equipment?.inputs);

// ---------------------------------------------------------------------------
// Shared factory pool and the first-unit ETA.

// The player-facing pool figures, read from `focusedRow.modern.factory` with
// safe fallbacks for older projections. Same numbers as Construction: the two
// drawers share one pool.
export const readFactoryPool = (modern) => {
  const factory = isRecord(modern?.factory) ? modern.factory : {};
  const lines = Array.isArray(modern?.lines) ? modern.lines : [];
  const constructions = Array.isArray(modern?.constructions) ? modern.constructions : [];
  const capacityIC = nonNegative(factory.capacityIC);
  const allocatedIC = nonNegative(factory.allocatedIC);
  const productionAllocatedIC = Number.isFinite(Number(factory.productionAllocatedIC))
    ? Math.max(0, Number(factory.productionAllocatedIC))
    : Math.max(0, lines.reduce((sum, line) => sum + nonNegative(line?.icAllocated), 0));
  const constructionAllocatedIC = Number.isFinite(Number(factory.constructionAllocatedIC))
    ? Math.max(0, Number(factory.constructionAllocatedIC))
    : Math.max(0, constructions.reduce((sum, project) => sum + nonNegative(project?.icAllocated), 0));
  const spareIC = Number.isFinite(Number(factory.spareIC))
    ? Math.max(0, Number(factory.spareIC))
    : Math.max(0, capacityIC - productionAllocatedIC - constructionAllocatedIC);
  return {
    capacityIC,
    allocatedIC,
    productionAllocatedIC,
    constructionAllocatedIC,
    spareIC,
    workers: nonNegative(factory.workers),
    usedIC: nonNegative(factory.usedIC),
    lineCount: lines.length,
    constructionCount: constructions.length,
  };
};

// The IC/day a requested allocation actually gets from the shared factory pool
// once every request is scaled down to the factories' capacity. `existing` is
// what production lines and construction projects already ask for.
export const effectiveIndustryIC = ({ requestedIC, existingAllocatedIC = 0, capacityIC = 0 } = {}) => {
  const requested = nonNegative(requestedIC);
  const existing = nonNegative(existingAllocatedIC);
  const capacity = nonNegative(capacityIC);
  if (requested <= 0 || capacity <= 0) return 0;
  const total = existing + requested;
  return total > capacity + 1e-9 ? (requested * capacity) / total : requested;
};

// Same formula under the shorter name the task uses ("effectiveIC like
// construction").
export const effectiveIC = effectiveIndustryIC;

// Simulate the efficiency ramp tick by tick until the first unit is finished:
// each tick does icPerDay × efficiency × workDaysPerTick IC-days and then raises
// efficiency by efficiencyGainPerTick (capped at 1). Returns { ticks, days,
// months }, or null when the first unit can never finish (no allocation, no
// work days, or zero efficiency with no gain). Materials, power, labour and
// shared factory capacity can pause or slow production, so this is an estimate.
export const estimateFirstUnitTicks = ({
  icDaysPerUnit,
  icPerDay,
  efficiency,
  efficiencyGainPerTick = 0,
  workDaysPerTick = 30,
  maxTicks = 100000,
} = {}) => {
  const required = Math.max(0, finiteNumber(icDaysPerUnit) ?? 0);
  const rate = Math.max(0, finiteNumber(icPerDay) ?? 0);
  const workDays = Math.max(0, finiteNumber(workDaysPerTick) ?? 0);
  const gain = Math.max(0, finiteNumber(efficiencyGainPerTick) ?? 0);
  if (required <= 0) return { ticks: 0, days: 0, months: 0 };
  if (!(rate > 0) || !(workDays > 0)) return null;
  let currentEfficiency = Math.max(0, Math.min(1, finiteNumber(efficiency) ?? 0));
  if (currentEfficiency <= 0 && gain <= 0) return null;
  const limit = Math.max(1, Math.floor(Number(maxTicks) || 100000));
  let left = required;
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

// ---------------------------------------------------------------------------
// Product-change / retool semantics and the line commands.

export const retoolTicksOf = (rates) => Math.max(0, Math.trunc(Number(rates?.retoolTicks) || 0));

// What switching a line's product does on the next tick (engine commands.js):
// the old product stays until the retool finishes, progress restarts from 0,
// efficiency resets to efficiencyStart, and work pauses for retoolTicks ticks
// (the line still pays its staffed share of payroll). Returns null when the
// product is blank or unchanged (that is an IC/day update only).
export const productChangePreview = ({ line, product, rates = {}, equipment = [] } = {}) => {
  const currentProduct = cleanText(line?.product ?? line?.currentProduct);
  const nextProduct = cleanText(product);
  if (!nextProduct || !currentProduct || nextProduct === currentProduct) return null;
  const item = (Array.isArray(equipment) ? equipment : []).find((entry) => isRecord(entry) && cleanText(entry.id) === nextProduct) || null;
  const retoolTicks = retoolTicksOf(rates);
  const efficiencyStart = clampRatio(rates?.efficiencyStart);
  return {
    changed: true,
    currentProduct,
    nextProduct,
    nextLabel: cleanText(item?.label) || nextProduct,
    retoolTicks,
    pausesWork: retoolTicks > 0,
    resetsProgress: true,
    resetsEfficiency: true,
    efficiencyStart,
    efficiencyStartPercent: efficiencyStart * 100,
  };
};

// The three ledger commands the panel queues. `id` is omitted for a new line so
// the engine allocates a deterministic `line-<product>-<n>` id on the next tick.
export const buildSetLineOrder = ({ polity, id, product, ic } = {}) => {
  const order = { type: "setLine", polity: cleanText(polity) };
  const cleanId = cleanText(id);
  if (cleanId) order.id = cleanId;
  order.product = cleanText(product);
  order.ic = nonNegative(ic);
  return order;
};

export const buildCancelLineOrder = ({ polity, id } = {}) => ({
  type: "cancelLine",
  polity: cleanText(polity),
  id: cleanText(id),
});

export const buildSetPolicyOrder = ({ polity, taxRate } = {}) => ({
  type: "setPolicy",
  polity: cleanText(polity),
  taxRate: clampRatio(finiteNumber(taxRate) ?? 0),
});

// ---------------------------------------------------------------------------
// Form validation.

export const parseStartLineForm = ({ product, ic, equipment } = {}) => {
  const errors = {};
  const productId = cleanText(product);
  const icValue = finiteNumber(ic);
  const list = Array.isArray(equipment) ? equipment : null;
  const found = productId && list ? (list.find((entry) => isRecord(entry) && cleanText(entry.id) === productId) || null) : null;
  if (!productId) errors.product = INDUSTRY_MESSAGES.productRequired;
  else if (list && !found) errors.product = INDUSTRY_MESSAGES.unknownProduct;
  if (icValue === null || icValue < 0) errors.ic = INDUSTRY_MESSAGES.badIc;
  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: { product: productId, ic: icValue },
    equipment: found,
  };
};

export const parseLineAllocation = ({ ic } = {}) => {
  const value = finiteNumber(ic);
  const errors = {};
  if (value === null || value < 0) errors.ic = INDUSTRY_MESSAGES.badIc;
  return { ok: Object.keys(errors).length === 0, errors, ic: value };
};

export const parseProductChange = ({ line, product } = {}) => {
  const errors = {};
  const next = cleanText(product);
  const current = cleanText(line?.product ?? line?.currentProduct);
  if (!next) errors.product = INDUSTRY_MESSAGES.productRequired;
  else if (next === current) errors.product = INDUSTRY_MESSAGES.sameProduct;
  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: { product: next, currentProduct: current, changed: Boolean(next && next !== current) },
  };
};

// ---------------------------------------------------------------------------
// Tax policy: current rate, projection and validation.

export const formatTaxPercent = (percent, decimals = 2) => `${formatLedgerNumber(finiteNumber(percent) ?? 0, decimals)}%`;
export const formatRatePercent = (rate, decimals = 2) => formatTaxPercent(clampRatio(rate) * 100, decimals);
// 0.28 × 100 is 28.000000000000004 in binary floating point; keep the percent
// a whole readable number for callers that display or compare it.
const percentOfRate = (rate) => Math.round((clampRatio(rate) * 100) * 1e6) / 1e6;

// Read the focused row's tax policy and modern money figures. Missing GDP or
// tax revenue is reported as 0 with `hasGdp` false so the panel can explain it.
export const readTaxPolicy = (row) => {
  const modern = isRecord(row?.modern) ? row.modern : null;
  const policies = isRecord(row?.policies) ? row.policies : {};
  const currentRate = clampRatio(policies.taxRate);
  const gdpMonthly = nonNegative(modern?.gdpMonthly);
  const taxRevenue = nonNegative(modern?.taxRevenue);
  return {
    hasEconomy: Boolean(modern),
    hasGdp: gdpMonthly > 0,
    currentRate,
    currentPercent: percentOfRate(currentRate),
    currentPercentText: formatRatePercent(currentRate),
    gdpMonthly,
    taxRevenue,
  };
};

// Projected monthly revenue at an entered percentage: GDP × rate, with the
// entered percentage clamped to 0–100 for the projection. `deltaRevenue` is
// against the current rate's own GDP × rate (the engine's actual tax revenue
// is shown separately as `taxRevenue`).
export const taxProjection = ({ gdpMonthly = 0, currentRate = 0, percent = null } = {}) => {
  const gdp = nonNegative(gdpMonthly);
  const current = clampRatio(currentRate);
  const entered = finiteNumber(percent);
  const clampedPercent = entered === null ? null : Math.max(0, Math.min(100, entered));
  const fraction = clampedPercent === null ? null : clampedPercent / 100;
  const currentRevenue = gdp * current;
  const projectedRevenue = fraction === null ? null : gdp * fraction;
  return {
    gdpMonthly: gdp,
    currentRate: current,
    currentPercent: percentOfRate(current),
    currentRevenue,
    enteredPercent: clampedPercent,
    fraction,
    projectedRevenue,
    deltaRevenue: projectedRevenue === null ? null : projectedRevenue - currentRevenue,
  };
};

// Validate the tax form: 0–100%, inclusive. Out-of-range or blank input is an
// error; the projection still clamps an out-of-range number to the boundary.
export const parseTaxForm = ({ percent, gdpMonthly = 0, currentRate = 0 } = {}) => {
  const errors = {};
  const value = finiteNumber(percent);
  if (value === null || value < 0 || value > 100) errors.taxRate = INDUSTRY_MESSAGES.badTaxRate;
  const projection = taxProjection({ gdpMonthly, currentRate, percent: value });
  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: {
      percent: value,
      clampedPercent: projection.enteredPercent,
      fraction: projection.fraction,
      projectedRevenue: projection.projectedRevenue,
    },
    projection,
  };
};

// ---------------------------------------------------------------------------
// Production-line reads: a projection line turned into what a card shows, with
// its status pill, progress bar, retool state, last-tick figures, queued
// change and line-scoped bottleneck notes.

export const LINE_STATUS_LABELS = Object.freeze({
  active: "Active",
  retooling: "Retooling",
  paused: "Paused",
});
export const LINE_STATUS_TONES = Object.freeze({
  active: "good",
  retooling: "warn",
  paused: "neutral",
});

export const lineStatusOf = (line) => {
  const raw = cleanText(line?.status).toLowerCase();
  const retoolTicks = Math.max(0, Math.trunc(Number(line?.retoolTicksRemaining) || 0));
  const code = raw === "active" || raw === "retooling" || raw === "paused"
    ? raw
    : (retoolTicks > 0 ? "retooling" : "paused");
  return { code, label: LINE_STATUS_LABELS[code], tone: LINE_STATUS_TONES[code] };
};

// Progress toward the next unit: the projection's `progressICDays` is what is
// banked since the last completed unit, so the bar is progressICDays / icDays.
export const lineProgressOf = (line) => {
  const icDays = nonNegative(line?.icDays);
  const progressICDays = nonNegative(line?.progressICDays);
  const ratio = icDays > 0 ? Math.max(0, Math.min(1, progressICDays / icDays)) : 0;
  const queuedUnits = Math.max(0, Math.trunc(Number(line?.queuedUnits) || 0));
  return { icDays, progressICDays, ratio, queuedUnits };
};

export const lineRetoolOf = (line) => {
  const ticks = Math.max(0, Math.trunc(Number(line?.retoolTicksRemaining) || 0));
  const pendingProduct = cleanText(line?.pendingProduct);
  const status = lineStatusOf(line);
  return {
    active: ticks > 0 || Boolean(pendingProduct) || status.code === "retooling",
    ticks,
    pendingProduct,
    targetLabel: cleanText(line?.pendingProductLabel) || pendingProduct,
  };
};

export const lineLastTickOf = (line, unitLabel = "") => {
  const last = isRecord(line?.last) ? line.last : {};
  const inputs = Array.isArray(last.inputs) ? last.inputs.filter(isRecord) : [];
  const outputUnits = nonNegative(last.outputUnits);
  const outputResource = cleanText(last.outputResource);
  const outputLabel = cleanText(last.outputLabel) || outputResource || cleanText(line?.productLabel) || cleanText(line?.product);
  return {
    workICDays: nonNegative(last.workICDays),
    workers: nonNegative(last.workers),
    payroll: nonNegative(last.payroll),
    payrollText: `${formatLedgerNumber(nonNegative(last.payroll))}${unitLabel ? ` ${unitLabel}` : ""}`,
    outputUnits,
    outputResource,
    outputLabel,
    outputText: `${formatLedgerNumber(outputUnits)}${outputLabel ? ` ${outputLabel}` : ""}`,
    inputs,
    inputsText: formatInputsText(inputs),
  };
};

// Queued changes scoped to one existing line: setLine/cancelLine orders that
// carry its id. A fresh setLine with no id starts a new line and does not block
// any existing card.
export const filterLineQueuedOrders = (orders, lineId) => {
  const id = cleanText(lineId);
  if (!id || !Array.isArray(orders)) return [];
  return orders.filter((order) => isRecord(order)
    && (order.type === "setLine" || order.type === "cancelLine")
    && cleanText(order.id) === id);
};

export const readProductionLine = (line, { pendingOrders = [], bottlenecks = [], unitLabel = "" } = {}) => {
  const source = isRecord(line) ? line : {};
  const id = cleanText(source.id);
  const status = lineStatusOf(source);
  const progress = lineProgressOf(source);
  const retool = lineRetoolOf(source);
  const last = lineLastTickOf(source, unitLabel);
  const queuedOrders = filterLineQueuedOrders(pendingOrders, id);
  // Line-scoped bottleneck notes: the engine tags line shortages with
  // `entry.line === line.id` (e.g. equipment_shortage).
  const notes = (Array.isArray(bottlenecks) ? bottlenecks : []).filter((entry) => isRecord(entry) && Boolean(id) && cleanText(entry.line) === id);
  return {
    id,
    polity: cleanText(source.polity),
    product: cleanText(source.product),
    productLabel: cleanText(source.productLabel) || cleanText(source.product) || "Unknown",
    category: cleanText(source.category),
    issue: cleanText(source.issue),
    icDays: progress.icDays,
    icAllocated: nonNegative(source.icAllocated),
    progressICDays: progress.progressICDays,
    progressRatio: progress.ratio,
    efficiency: clampRatio(source.efficiency),
    queuedUnits: progress.queuedUnits,
    status: status.code,
    statusLabel: status.label,
    statusTone: status.tone,
    retool,
    last,
    pendingProduct: retool.pendingProduct,
    pendingProductLabel: retool.targetLabel,
    retoolTicksRemaining: retool.ticks,
    queuedOrders,
    notes,
    // One queued change per line: an existing setLine/cancelLine blocks the
    // card's controls until the next tick applies it or it is withdrawn.
    blocked: queuedOrders.length > 0,
  };
};

// ---------------------------------------------------------------------------
// Pending industry orders: filter, plain descriptions and the pure append
// transform. Withdraw is constructionModel.js's withdrawPendingOrderFromWorld,
// re-exported above.

// Does this order belong to the industry queue for this player? Types
// setLine/cancelLine/setPolicy only; a named polity must match the player (the
// projection already scopes its pendingOrders to the focus polity, so a missing
// player name keeps the order).
export const isIndustryOrder = (order, player = "") => {
  if (!isRecord(order) || !INDUSTRY_ORDER_TYPES.includes(cleanText(order.type))) return false;
  const playerName = cleanText(player);
  const polity = cleanText(order.polity);
  if (playerName && polity && polity !== playerName) return false;
  return true;
};

// The player's queued industry orders, each with its ORIGINAL index in
// `state.modern.pendingOrders` (the projection's `index`, or the array position
// for a raw orders list) so Withdraw removes exactly that entry and never
// renumbers the construction orders beside it.
export const filterIndustryPendingOrders = (orders, player = "") => {
  const list = Array.isArray(orders)
    ? orders
    : (Array.isArray(orders?.pendingOrders) ? orders.pendingOrders : []);
  const rows = [];
  list.forEach((entry, position) => {
    if (!isRecord(entry) || !isIndustryOrder(entry, player)) return;
    const hasIndex = entry.index !== undefined && entry.index !== null && entry.index !== "";
    const rawIndex = hasIndex ? Number(entry.index) : NaN;
    const index = Number.isInteger(rawIndex) && rawIndex >= 0 ? rawIndex : position;
    rows.push({ ...entry, index });
  });
  rows.sort((left, right) => left.index - right.index);
  return rows;
};

// A plain-words description of one raw pending industry order. Product labels
// and current line names come from the equipment catalog and the projected
// lines; the whole line is rendered data-no-translate.
export const describeIndustryOrder = (order, { productLabels = {}, lineNames = {}, lines = [], rates = {} } = {}) => {
  if (!isRecord(order)) return "";
  const type = cleanText(order.type);
  const productLabelOf = (productId) => cleanText(productLabels?.[productId]) || productId || "product";
  const lineList = Array.isArray(lines) ? lines : (isRecord(lines) ? Object.values(lines) : []);
  const lineOf = (id) => lineList.find((entry) => isRecord(entry) && cleanText(entry.id) === id) || null;
  if (type === "setLine") {
    const id = cleanText(order.id);
    const product = cleanText(order.product);
    const label = productLabelOf(product);
    const ic = formatLedgerNumber(nonNegative(order.ic));
    if (!id) return `Start production line for ${label} at ${ic} IC/day`;
    const line = lineOf(id);
    const lineName = cleanText(line?.productLabel) || cleanText(lineNames?.[id]) || id || "line";
    const currentProduct = cleanText(line?.product);
    if (currentProduct && product && currentProduct !== product) {
      const ticks = retoolTicksOf(rates);
      return `Retool ${lineName} to ${label} (${ic} IC/day${ticks > 0 ? `, ${ticks} retool tick${ticks === 1 ? "" : "s"}` : ""})`;
    }
    return `Change IC/day on ${lineName} to ${ic} IC/day`;
  }
  if (type === "cancelLine") {
    const id = cleanText(order.id);
    const line = lineOf(id);
    const lineName = cleanText(line?.productLabel) || cleanText(lineNames?.[id]) || id || "line";
    return `Cancel production line ${lineName}`;
  }
  if (type === "setPolicy") {
    const parts = [];
    const hasTax = order.taxRate !== undefined && order.taxRate !== null;
    const hasSpending = order.spendingPerCapita !== undefined && order.spendingPerCapita !== null;
    if (hasTax) parts.push(`Set tax rate to ${formatRatePercent(order.taxRate)}`);
    if (order.spendingPerCapita !== undefined && order.spendingPerCapita !== null) {
      parts.push(`${hasTax ? "spending per person" : "Set spending per person"} to ${formatLedgerNumber(nonNegative(order.spendingPerCapita))}`);
    }
    if (parts.length > 0) return parts.join(hasTax && hasSpending ? " and " : "");
    return "Change tax policy";
  }
  return `Queued order: ${type || "unknown"}`;
};

// Pure transform behind Start production line / Update / Change product /
// Cancel line / Apply tax rate: returns a NEW world whose
// `economy.modern.pendingOrders` ends with `order`, never mutating the world,
// state or orders array passed in. If the world has no economy yet, one is
// created from `world.economyDefinition` with the game's current date as its
// start date; a modern state with no pendingOrders array (or no modern block)
// gains one. The queue is capped at MAX_PENDING_ORDERS; a full queue (or a
// world with no modern economy) returns `{ ok: false, error }` so the panel can
// show the reason as text.
export const prepareIndustryPendingOrderWrite = (world, order, { startDate = "", max = MAX_PENDING_ORDERS } = {}) => {
  if (!isRecord(world) || !isRecord(order)) return { ok: false, error: INDUSTRY_MESSAGES.orderFailed };
  const definition = isRecord(world.economyDefinition) ? world.economyDefinition : null;
  let baseState;
  const hadEconomy = isRecord(world.economy);
  if (hadEconomy) {
    baseState = world.economy;
  } else if (definition) {
    try {
      baseState = createEconomyState(definition, { startDate: cleanText(startDate) });
    } catch {
      return { ok: false, error: INDUSTRY_MESSAGES.noEconomy };
    }
  } else {
    return { ok: false, error: INDUSTRY_MESSAGES.noEconomy };
  }
  let modern = isRecord(baseState.modern) ? baseState.modern : null;
  if (!modern) {
    if (!definition) return { ok: false, error: INDUSTRY_MESSAGES.noEconomy };
    if (!isRecord(definition.modern)) return { ok: false, error: INDUSTRY_MESSAGES.noModern };
    try {
      modern = createModernState(definition);
    } catch {
      return { ok: false, error: INDUSTRY_MESSAGES.noModern };
    }
    if (!isRecord(modern)) return { ok: false, error: INDUSTRY_MESSAGES.noModern };
  }
  const existingOrders = Array.isArray(modern.pendingOrders) ? modern.pendingOrders : [];
  const cap = Math.max(1, Math.floor(Number(max) || MAX_PENDING_ORDERS));
  if (existingOrders.length >= cap) return { ok: false, error: INDUSTRY_MESSAGES.queueFull };
  const nextOrders = [...existingOrders, { ...order }];
  const nextModern = { ...modern, pendingOrders: nextOrders };
  return { ok: true, world: { ...world, economy: { ...baseState, modern: nextModern } }, orders: nextOrders };
};
