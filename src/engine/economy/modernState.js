/*! Open Megalomania — fork engine: modern industrial economy runtime state, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Create and normalize `state.modern` (production lines + per-polity modern
// metrics and equipment stockpiles). `state.modern` lives only on definitions
// with a `modern` block; legacy states never grow the key. All values are
// plain JSON, clamped and idempotent under normalization so forecast/commit,
// replay and reload round-trip the industrial state exactly.
import {
  ID_PATTERN,
  LIMITS,
  clamp,
  cleanText,
  isFiniteNumber,
  isRecord,
  roundMoney,
  roundQty,
} from "./schema.js";

const num = (value, fallback = 0) => (isFiniteNumber(Number(value)) ? Number(value) : fallback);
const nonNeg = (value, fallback = 0, max = LIMITS.maxAmount) => clamp(num(value, fallback), 0, max);
const money = (value) => roundMoney(nonNeg(value, 0, LIMITS.maxMoney));
const qty = (value) => roundQty(nonNeg(value, 0, LIMITS.maxAmount));
const ratio = (value, min = 0, max = 1) => clamp(num(value, 0), min, max);

const equipmentListOf = (definition) => definition?.modern?.equipment ?? [];
const equipmentIndex = (definition) => new Map(equipmentListOf(definition).map((item) => [item.id, item]));

// Equipment stockpile a polity starts with (all equipment ids are present so
// lookups and report/state snapshots are stable regardless of what was built).
export const initialStockpileFor = (definition, polity) => {
  const initial = definition?.modern?.initialStockpileByPolity?.[polity] ?? {};
  const stockpile = {};
  for (const equipment of equipmentListOf(definition)) {
    stockpile[equipment.id] = qty(initial[equipment.id] ?? 0);
  }
  return stockpile;
};

// `last` records what one line did on the previous tick. `outputResource` is
// the resource id for a resource-output recipe and the equipment id for a
// stockpile-output recipe (empty when nothing was produced).
export const emptyLineLast = (equipment) => ({
  workICDays: 0,
  inputs: Object.fromEntries(Object.keys(equipment?.inputs ?? {}).map((resourceId) => [resourceId, 0])),
  outputUnits: 0,
  outputResource: "",
  workers: 0,
  payroll: 0,
});

export const createModernLine = (definition, { id, polity, product, ic = 0 }) => {
  const equipment = equipmentIndex(definition).get(product);
  return {
    id,
    polity,
    product,
    icAllocated: roundQty(nonNeg(ic, 0)),
    progressICDays: 0,
    efficiency: clamp(num(definition?.modern?.efficiencyStart, 0), 0, 10),
    retoolTicksRemaining: 0,
    pendingProduct: "",
    status: "active",
    last: emptyLineLast(equipment),
  };
};

export const emptyModernPolity = (definition, polity) => ({
  officeWorkers: 0,
  costCentreWorkers: 0,
  unemployed: 0,
  gdpMonthly: 0,
  taxRevenue: 0,
  payroll: 0,
  interest: 0,
  borrowing: 0,
  financingGap: 0,
  fundedRatio: 0,
  welfare: {
    coverage: 0,
    coveredPeople: 0,
    housingCapacity: 0,
    growthRate: 0,
    populationBefore: 0,
    populationAfter: 0,
  },
  factory: { capacityIC: 0, allocatedIC: 0, usedIC: 0, workers: 0 },
  stockpile: initialStockpileFor(definition, polity),
});

export const createModernState = (definition) => {
  const lines = {};
  const polities = {};
  for (const polity of definition?.polities ?? []) {
    polities[polity.polity] = emptyModernPolity(definition, polity.polity);
  }
  return { lines, polities };
};

const normalizeLast = (raw, equipment, { resourceIds, equipmentIds }) => {
  const last = emptyLineLast(equipment);
  if (!isRecord(raw)) return last;
  last.workICDays = qty(raw.workICDays);
  for (const resourceId of Object.keys(last.inputs)) {
    last.inputs[resourceId] = qty(raw.inputs?.[resourceId]);
  }
  last.outputUnits = qty(raw.outputUnits);
  const outputResource = cleanText(raw.outputResource).slice(0, 48);
  last.outputResource = outputResource === "" || resourceIds.has(outputResource) || equipmentIds.has(outputResource)
    ? outputResource
    : "";
  last.workers = qty(raw.workers);
  last.payroll = money(raw.payroll);
  return last;
};

const normalizeLine = (key, raw, definition, { equipmentById, resourceIds, equipmentIds }) => {
  if (!ID_PATTERN.test(key) || !isRecord(raw)) return null;
  const polity = cleanText(raw.polity);
  if (!definition.polities.some((entry) => entry.polity === polity)) return null;
  const product = cleanText(raw.product);
  const equipment = equipmentById.get(product);
  if (!equipment) return null;
  let pendingProduct = cleanText(raw.pendingProduct);
  if (pendingProduct && !equipmentById.has(pendingProduct)) pendingProduct = "";
  let retoolTicksRemaining = Math.trunc(clamp(num(raw.retoolTicksRemaining, 0), 0, 120));
  if (!pendingProduct) retoolTicksRemaining = 0;
  const savedStatus = cleanText(raw.status);
  const status = savedStatus === "active" || savedStatus === "retooling" || savedStatus === "paused"
    ? savedStatus
    : (retoolTicksRemaining > 0 ? "retooling" : "active");
  return {
    id: key,
    polity,
    product,
    icAllocated: roundQty(nonNeg(raw.icAllocated, 0)),
    progressICDays: roundQty(nonNeg(raw.progressICDays, 0)),
    efficiency: clamp(num(raw.efficiency, definition.modern.efficiencyStart), 0, 10),
    retoolTicksRemaining,
    pendingProduct,
    status,
    last: normalizeLast(raw.last, equipment, { resourceIds, equipmentIds }),
  };
};

const normalizePolityRow = (rawRow, definition, name) => {
  const row = emptyModernPolity(definition, name);
  if (!isRecord(rawRow)) return row;
  row.officeWorkers = qty(rawRow.officeWorkers);
  row.costCentreWorkers = qty(rawRow.costCentreWorkers);
  row.unemployed = qty(rawRow.unemployed);
  row.gdpMonthly = money(rawRow.gdpMonthly);
  row.taxRevenue = money(rawRow.taxRevenue);
  row.payroll = money(rawRow.payroll);
  row.interest = money(rawRow.interest);
  row.borrowing = money(rawRow.borrowing);
  row.financingGap = money(rawRow.financingGap);
  row.fundedRatio = ratio(rawRow.fundedRatio);
  const welfare = isRecord(rawRow.welfare) ? rawRow.welfare : {};
  row.welfare = {
    coverage: ratio(welfare.coverage),
    coveredPeople: qty(welfare.coveredPeople),
    housingCapacity: qty(welfare.housingCapacity),
    growthRate: nonNeg(welfare.growthRate, 0, 10),
    populationBefore: qty(welfare.populationBefore),
    populationAfter: qty(welfare.populationAfter),
  };
  const factory = isRecord(rawRow.factory) ? rawRow.factory : {};
  row.factory = {
    capacityIC: qty(factory.capacityIC),
    allocatedIC: qty(factory.allocatedIC),
    usedIC: qty(factory.usedIC),
    workers: qty(factory.workers),
  };
  // An explicit stockpile object is authoritative (missing ids mean zero);
  // a row with no stockpile at all falls back to the definition's initial seed.
  if (isRecord(rawRow.stockpile)) {
    const stockpile = {};
    for (const equipment of equipmentListOf(definition)) {
      stockpile[equipment.id] = qty(rawRow.stockpile[equipment.id]);
    }
    row.stockpile = stockpile;
  }
  return row;
};

// Normalize saved modern state against a modern definition. Tolerates an
// absent or partial block: unknown lines are dropped, unknown products reset,
// and every declared polity gets a complete metric row and stockpile map.
export const normalizeModernState = (raw, definition) => {
  const equipment = equipmentListOf(definition);
  const equipmentById = equipmentIndex(definition);
  const equipmentIds = new Set(equipmentById.keys());
  const resourceIds = new Set((definition.resources ?? []).map((resource) => resource.id));
  const lines = {};
  const rawLines = isRecord(raw) && isRecord(raw.lines) ? raw.lines : {};
  for (const [key, value] of Object.entries(rawLines)) {
    const line = normalizeLine(key, value, definition, { equipmentById, resourceIds, equipmentIds });
    if (line) lines[key] = line;
  }
  const polities = {};
  const rawPolities = isRecord(raw) && isRecord(raw.polities) ? raw.polities : {};
  for (const polity of definition.polities ?? []) {
    polities[polity.polity] = normalizePolityRow(rawPolities[polity.polity], definition, polity.polity);
  }
  return { lines, polities };
};
