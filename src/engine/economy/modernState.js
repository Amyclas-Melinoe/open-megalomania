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
import { computeTokenVariables } from "./context.js";

const num = (value, fallback = 0) => (isFiniteNumber(Number(value)) ? Number(value) : fallback);
const nonNeg = (value, fallback = 0, max = LIMITS.maxAmount) => clamp(num(value, fallback), 0, max);
const money = (value) => roundMoney(nonNeg(value, 0, LIMITS.maxMoney));
const qty = (value) => roundQty(nonNeg(value, 0, LIMITS.maxAmount));
const ratio = (value, min = 0, max = 1) => clamp(num(value, 0), min, max);

const equipmentListOf = (definition) => definition?.modern?.equipment ?? [];
const equipmentIndex = (definition) => new Map(equipmentListOf(definition).map((item) => [item.id, item]));
const tokenTypesOf = (definition) => definition?.tokens?.types ?? [];
const tokenTypeIndex = (definition) => new Map(tokenTypesOf(definition).map((type) => [type.id, type]));

// Seed a freshly created token's variables from its type (stock variables start
// at their declared initial; derived companions compute once).
export const seedTokenVariables = (type, tokenState) => {
  tokenState.variables = {};
  for (const variable of type?.variables ?? []) {
    if (variable.kind === "stock") tokenState.variables[variable.id] = variable.initial ?? 0;
  }
  const computed = computeTokenVariables({ type, tokenState, tick: 0, applyStockUpdates: false, strict: false });
  for (const variable of type?.variables ?? []) {
    if (tokenState.variables[variable.id] === undefined) tokenState.variables[variable.id] = computed.values[variable.id] ?? variable.initial ?? 0;
  }
};

// The target IC-days of a construction project: icDaysPerCapacity x capacity,
// clamped to the ledger's quantity bound so saved states cannot overflow.
export const constructionTargetICDays = (type, capacity) => {
  const recipe = type?.construction;
  if (!recipe) return 0;
  return roundQty(clamp(recipe.icDaysPerCapacity * num(capacity, 0), 0, LIMITS.maxAmount));
};

// Construction project kinds: `build` creates a new token; `expand` and
// `retool` modify the existing token named by the project's `tokenId`.
export const CONSTRUCTION_KINDS = Object.freeze(["build", "expand", "retool"]);

// `last` records what one construction project did on the previous tick.
export const emptyConstructionLast = (type) => ({
  workICDays: 0,
  inputs: Object.fromEntries((type?.construction?.inputs ?? []).map((input) => [input.resource, 0])),
  workers: 0,
  payroll: 0,
});

const reserveForConstruction = (type, capacity) => {
  const recipe = type?.construction;
  if (!recipe || type?.role !== "source" || recipe.reservePerCapacity === undefined) return undefined;
  return roundQty(clamp(recipe.reservePerCapacity * num(capacity, 0), 0, LIMITS.maxAmount));
};

export const createModernConstruction = (definition, {
  id, kind = "build", polity, tokenType, tokenId, region, capacity, ic = 0, label = "", reserve: reserveInput,
}) => {
  const type = tokenTypeIndex(definition).get(tokenType);
  const cleanCapacity = roundQty(nonNeg(capacity, 0));
  const normalizedKind = CONSTRUCTION_KINDS.includes(kind) ? kind : "build";
  let reserve;
  if (normalizedKind === "expand") {
    // An expansion keeps the target's existing reserve (if it has one) rather
    // than deriving a new one from the added capacity.
    if (type?.role === "source" && reserveInput !== undefined && reserveInput !== null && reserveInput !== "" && isFiniteNumber(Number(reserveInput))) {
      reserve = roundQty(nonNeg(reserveInput, 0));
    }
  } else {
    reserve = reserveForConstruction(type, cleanCapacity);
  }
  const icAllocated = roundQty(nonNeg(ic, 0));
  return {
    id,
    kind: normalizedKind,
    polity,
    tokenType: type?.id ?? tokenType,
    tokenId,
    region,
    capacity: cleanCapacity,
    ...(reserve === undefined ? {} : { reserve }),
    label: cleanText(label).slice(0, LIMITS.labelChars) || type?.label || tokenType,
    icAllocated,
    progressICDays: 0,
    efficiency: clamp(num(definition?.modern?.efficiencyStart, 0), 0, 1),
    status: icAllocated > 0 ? "active" : "paused",
    last: emptyConstructionLast(type),
  };
};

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
  return { lines, constructions: {}, pendingOrders: [], polities };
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

const normalizeConstructionLast = (raw, type) => {
  const last = emptyConstructionLast(type);
  if (!isRecord(raw)) return last;
  last.workICDays = qty(raw.workICDays);
  for (const input of type?.construction?.inputs ?? []) {
    last.inputs[input.resource] = qty(raw.inputs?.[input.resource]);
  }
  last.workers = qty(raw.workers);
  last.payroll = money(raw.payroll);
  return last;
};

// A saved construction project is kept only while it still names a known
// modern polity and a buildable token type, carries a valid token id, has a
// positive capacity and a non-empty region. Numbers are clamped and `last`
// inputs are keyed by the recipe's resources.
const normalizeConstructionProject = (key, raw, definition, { typesById, existingTokenIds, takenTokenIds }) => {
  if (!ID_PATTERN.test(key) || !isRecord(raw)) return null;
  const polity = cleanText(raw.polity);
  if (!definition.polities.some((entry) => entry.polity === polity)) return null;
  const kind = cleanText(raw.kind) || "build";
  if (!CONSTRUCTION_KINDS.includes(kind)) return null;
  const tokenType = cleanText(raw.tokenType);
  const type = typesById.get(tokenType);
  if (!type || !type.construction) return null;
  const tokenId = cleanText(raw.tokenId);
  if (!ID_PATTERN.test(tokenId)) return null;
  if (kind === "build") {
    // A build project creates its own new token id, which cannot collide with
    // an existing token or another project's new token.
    if (takenTokenIds.has(tokenId)) return null;
  } else if (existingTokenIds && !existingTokenIds.has(tokenId)) {
    // Expand/retool projects must name an existing target token.
    return null;
  }
  const region = cleanText(raw.region);
  if (!region || region.length > LIMITS.regionIdChars) return null;
  const rawCapacity = num(raw.capacity, 0);
  if (!(rawCapacity > 0)) return null;
  const capacity = roundQty(clamp(rawCapacity, 0, LIMITS.maxAmount));
  const targetICDays = constructionTargetICDays(type, capacity);
  const icAllocated = roundQty(nonNeg(raw.icAllocated, 0));
  let reserve;
  if (type.role === "source") {
    if (kind === "expand") {
      // Preserve the targeted source's reserve; no new reserve is derived.
      if (raw.reserve !== undefined && raw.reserve !== null && raw.reserve !== "" && isFiniteNumber(Number(raw.reserve))) {
        reserve = roundQty(nonNeg(raw.reserve, 0));
      }
    } else if (type.construction.reservePerCapacity !== undefined) {
      const derived = reserveForConstruction(type, capacity) ?? 0;
      reserve = roundQty(nonNeg(raw.reserve, derived));
    }
  }
  const savedStatus = cleanText(raw.status);
  const status = savedStatus === "active" || savedStatus === "paused"
    ? savedStatus
    : (icAllocated > 0 ? "active" : "paused");
  return {
    id: key,
    kind,
    polity,
    tokenType: type.id,
    tokenId,
    region,
    capacity,
    ...(reserve === undefined ? {} : { reserve }),
    label: cleanText(raw.label).slice(0, LIMITS.labelChars) || type.label,
    icAllocated,
    progressICDays: roundQty(clamp(num(raw.progressICDays, 0), 0, targetICDays)),
    efficiency: clamp(num(raw.efficiency, definition.modern?.efficiencyStart ?? 0), 0, 1),
    status,
    // War rules: a project paused because its target/region is occupied keeps
    // the flag across ticks and saves until the target is freed or lost.
    ...(raw.occupied === true ? { occupied: true } : {}),
    last: normalizeConstructionLast(raw.last, type),
  };
};

// Pending player orders are raw one-shot commands: keep plain records in order
// (bounded) and let the tick validate them like any other ledger command.
const normalizePendingOrders = (raw) => {
  if (!Array.isArray(raw)) return [];
  return raw.filter((entry) => isRecord(entry)).slice(0, LIMITS.commands).map((entry) => ({ ...entry }));
};

// Normalize saved modern state against a modern definition. Tolerates an
// absent or partial block: unknown lines are dropped, unknown products reset,
// and every declared polity gets a complete metric row and stockpile map.
export const normalizeModernState = (raw, definition, { tokenIds = null } = {}) => {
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
  const typesById = tokenTypeIndex(definition);
  const existingTokenIds = tokenIds === null || tokenIds === undefined ? null : new Set(tokenIds);
  const takenTokenIds = new Set(existingTokenIds ?? []);
  const constructions = {};
  const rawConstructions = isRecord(raw) && isRecord(raw.constructions) ? raw.constructions : {};
  for (const [key, value] of Object.entries(rawConstructions)) {
    const project = normalizeConstructionProject(key, value, definition, { typesById, existingTokenIds, takenTokenIds });
    if (!project) continue;
    if (project.kind === "build") takenTokenIds.add(project.tokenId);
    constructions[key] = project;
  }
  const pendingOrders = normalizePendingOrders(isRecord(raw) ? raw.pendingOrders : undefined);
  const polities = {};
  const rawPolities = isRecord(raw) && isRecord(raw.polities) ? raw.polities : {};
  for (const polity of definition.polities ?? []) {
    polities[polity.polity] = normalizePolityRow(rawPolities[polity.polity], definition, polity.polity);
  }
  return { lines, constructions, pendingOrders, polities };
};
