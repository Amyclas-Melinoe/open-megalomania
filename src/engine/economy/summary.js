/*! Open Megalomania — fork engine: Ledger Brief and read-only UI projection, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// One projection feeds both the compact prompt brief and the read-only Ledger
// workspace, so the numbers a model is told and the numbers a player sees can
// never disagree. Everything here is derived from `world.economyDefinition` and
// `world.economy`; no hard-coded resource, sector or country names.
import {
  LEDGER_ENGINE_PHRASE,
  LIMITS,
  cleanText,
  isRecord,
  profileSummary,
  resolveLedgerProfile,
  roundTo,
} from "./schema.js";
import { normalizeEconomyDefinition } from "./definitions.js";
import { createEconomyState, normalizeEconomyState } from "./state.js";
import { controlRightsSummary } from "./controlRights.js";

export { controlRightsSummary } from "./controlRights.js";

export const LEDGER_MODE_LABELS = Object.freeze({
  narrative: "Narrative",
  shadow: "Shadow ledger",
  constrained: "Constrained ledger",
  abundant: "Abundant ledger",
});

export const formatLedgerNumber = (value, maxDecimals = 2) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return "0";
  const rounded = roundTo(number, maxDecimals);
  const negative = rounded < 0;
  const [whole, rawFraction = ""] = Math.abs(rounded).toFixed(maxDecimals).split(".");
  const fraction = rawFraction.replace(/0+$/, "");
  const withCommas = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${withCommas}${fraction ? `.${fraction}` : ""}`;
};

const BOTTLENECK_ORDER = Object.freeze({
  shortage: 0,
  financing_gap: 1,
  input_shortage: 2,
  labor_shortage: 3,
  variable_error: 4,
  command_rejected: 5,
});
const bottleneckRank = (entry) => BOTTLENECK_ORDER[entry?.code] ?? 9;

const emptyFlowsFor = (definition) => ({
  production: {},
  output: {}, consumed: {}, demand: {}, supplied: {}, unmet: {}, import: {}, export: {}, discarded: {}, sandboxTopUp: {},
  labor: { available: 0, used: 0 },
  fiscal: { taxBase: 0, taxRate: 0, revenue: 0, interestRate: 0, interestDue: 0, interestPaid: 0, plannedSpending: 0, actualSpending: 0, borrowing: 0, financingGap: 0, sandboxSubsidy: 0, debtBefore: 0, debtAfter: 0, treasuryBefore: 0, treasuryAfter: 0 },
  trade: { spend: 0, income: 0 },
});

const initialPolityFor = (definition, polity) => ({
  population: polity.population,
  stocks: { ...polity.stocks },
  treasury: polity.treasury,
  debt: polity.debt,
  policies: { ...polity.policies },
  variables: Object.fromEntries((definition.variables ?? []).filter((variable) => variable.kind === "stock").map((variable) => [variable.id, variable.initial])),
  flows: emptyFlowsFor(definition),
  bottlenecks: [],
});

const flattenBottlenecks = (polities) => {
  const rows = [];
  for (const polity of polities) {
    for (const entry of polity.bottlenecks) rows.push({ ...entry, polity: polity.polity, advisory: entry.advisory === true });
  }
  return rows.sort((left, right) => bottleneckRank(left) - bottleneckRank(right));
};

// Modern industrial economy projection. Everything below reads the optional
// normalized `definition.modern` / `state.modern` blocks; definitions without
// a modern block never enter these helpers, so their projection and brief stay
// byte-for-byte legacy. The state is treated as untrusted: missing, partial or
// malformed values fall back to zero/empty lists instead of throwing.
const MODERN_LINE_STATUSES = new Set(["active", "retooling", "paused"]);
const MODERN_CONSTRUCTION_STATUSES = new Set(["active", "paused"]);
const MODERN_CONSTRUCTION_KINDS = new Set(["build", "expand", "retool"]);
const MODERN_BRIEF_LINE_LIMIT = 4;
const MODERN_BRIEF_CONSTRUCTION_LIMIT = 4;
const MODERN_BRIEF_STOCKPILE_LIMIT = 4;
const MODERN_RATE_KEYS = Object.freeze([
  "peoplePerOfficeCapacity",
  "gdpPerPerson",
  "wageShare",
  "workersPerIC",
  "workDaysPerTick",
  "efficiencyStart",
  "efficiencyGainPerTick",
  "retoolTicks",
  "welfareCoveragePerToken",
  "baseGrowthRate",
  "welfareGrowthBonus",
]);

const finiteNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};
const nonNegative = (value) => Math.max(0, finiteNumber(value));
const ratioNumber = (value) => Math.min(1, nonNegative(value));
const wholeNumber = (value) => Math.max(0, Math.trunc(finiteNumber(value)));
// Old saves and malformed rows have no `kind`; behave exactly as a build.
const modernConstructionKind = (value) => {
  const kind = cleanText(value).toLowerCase();
  return MODERN_CONSTRUCTION_KINDS.has(kind) ? kind : "build";
};

const modernEquipmentList = (modernDefinition) => {
  const equipment = Array.isArray(modernDefinition?.equipment) ? modernDefinition.equipment : [];
  return equipment.filter((entry) => isRecord(entry) && cleanText(entry.id));
};

const modernResourcesList = (definition) => {
  const resources = Array.isArray(definition?.resources) ? definition.resources : [];
  return resources.filter((resource) => isRecord(resource) && cleanText(resource.id));
};

const modernTokenTypesList = (definition) => {
  const types = Array.isArray(definition?.tokens?.types) ? definition.tokens.types : [];
  return types.filter((type) => isRecord(type) && cleanText(type.id));
};

// A token type is buildable through construction lines when its normalized
// `construction` recipe carries a positive IC-days-per-capacity cost.
const modernBuildableTypes = (tokenTypes) => tokenTypes.filter((type) => {
  const construction = type.construction;
  return isRecord(construction) && nonNegative(construction.icDaysPerCapacity) > 0;
});

// `last.inputs` is normally `{ [resourceId]: amount }`; accept an array of
// `{ resourceId, amount }` too, and keep only resources actually consumed.
const modernInputRows = (context, rawInputs) => {
  const inputAmounts = new Map();
  const addInput = (rawId, rawAmount) => {
    const resourceId = cleanText(rawId);
    const amount = nonNegative(rawAmount);
    if (!resourceId || amount <= 0) return;
    inputAmounts.set(resourceId, (inputAmounts.get(resourceId) ?? 0) + amount);
  };
  if (isRecord(rawInputs)) {
    for (const [resourceId, amount] of Object.entries(rawInputs)) addInput(resourceId, amount);
  } else if (Array.isArray(rawInputs)) {
    for (const input of rawInputs) {
      if (isRecord(input)) addInput(input.resourceId, input.amount);
    }
  }
  const inputs = [];
  const seenResources = new Set();
  for (const resource of context.resources) {
    const resourceId = cleanText(resource.id);
    if (seenResources.has(resourceId) || !inputAmounts.has(resourceId)) continue;
    seenResources.add(resourceId);
    inputs.push({
      resourceId,
      label: cleanText(resource.label) || resourceId,
      unit: cleanText(resource.unit) || "units",
      amount: inputAmounts.get(resourceId),
    });
  }
  for (const resourceId of [...inputAmounts.keys()].filter((id) => !seenResources.has(id)).sort()) {
    inputs.push({ resourceId, label: resourceId, unit: "units", amount: inputAmounts.get(resourceId) });
  }
  return inputs;
};

const buildModernContext = (definition, modernDefinition, modernState) => {
  const equipment = modernEquipmentList(modernDefinition);
  const resources = modernResourcesList(definition);
  const tokenTypes = modernTokenTypesList(definition);
  return {
    modernDefinition,
    modernState: isRecord(modernState) ? modernState : null,
    equipment,
    equipmentById: new Map(equipment.map((entry) => [cleanText(entry.id), entry])),
    resources,
    resourcesById: new Map(resources.map((resource) => [cleanText(resource.id), resource])),
    tokenTypes,
    tokenTypesById: new Map(tokenTypes.map((type) => [cleanText(type.id), type])),
    buildable: modernBuildableTypes(tokenTypes),
  };
};

// `buildable` options for the Construction drawer: token types that declare a
// construction recipe, in definition order, with resource labels/units joined.
const projectModernBuildable = (context) => context.buildable.map((type) => {
  const construction = isRecord(type.construction) ? type.construction : {};
  const id = cleanText(type.id);
  const role = cleanText(type.role) || "transform";
  const rawInputs = Array.isArray(construction.inputs) ? construction.inputs : [];
  const inputs = [];
  const seen = new Set();
  for (const rawInput of rawInputs) {
    if (!isRecord(rawInput)) continue;
    const resourceId = cleanText(rawInput.resource ?? rawInput.resourceId);
    if (!resourceId || seen.has(resourceId)) continue;
    const perCapacity = nonNegative(rawInput.perCapacity);
    if (perCapacity <= 0) continue;
    seen.add(resourceId);
    const meta = context.resourcesById.get(resourceId) ?? null;
    inputs.push({
      resourceId,
      label: cleanText(meta?.label) || resourceId,
      unit: cleanText(meta?.unit) || "units",
      perCapacity,
    });
  }
  // `reservePerCapacity` is only meaningful (and only allowed) on sources.
  const rawReserve = construction.reservePerCapacity;
  const hasReserve = role === "source" && rawReserve !== undefined && rawReserve !== null && rawReserve !== ""
    && Number.isFinite(Number(rawReserve));
  return {
    id,
    label: cleanText(type.label) || id,
    role,
    // Build-site restriction (§2): coastalOnly types build only in coastal
    // regions; the picker filters regions with this flag.
    coastalOnly: type.coastalOnly === true,
    markerKind: cleanText(type.markerKind),
    icDaysPerCapacity: nonNegative(construction.icDaysPerCapacity),
    ...(hasReserve ? { reservePerCapacity: nonNegative(rawReserve) } : {}),
    inputs,
  };
});

// Compact `projection.definition.modern` for the UI: the scenario rates, the
// per-polity GDP overrides, the equipment catalog and the buildable site types.
const projectModernDefinition = (context) => {
  const modern = context.modernDefinition;
  const rates = {};
  for (const key of MODERN_RATE_KEYS) rates[key] = nonNegative(modern?.[key]);
  const gdpSource = isRecord(modern?.gdpPerPersonByPolity) ? modern.gdpPerPersonByPolity : {};
  const gdpPerPersonByPolity = {};
  for (const rawPolity of Object.keys(gdpSource).sort()) {
    const polity = cleanText(rawPolity);
    if (polity) gdpPerPersonByPolity[polity] = nonNegative(gdpSource[rawPolity]);
  }
  // War rules (§3): probability that a building is destroyed when a new
  // occupier or sovereignty capture rolls; normalized default is 0.25.
  const rawChance = modern?.captureDestructionChance;
  const captureDestructionChance = rawChance === undefined || rawChance === null || rawChance === ""
    ? 0.25
    : (Number.isFinite(Number(rawChance)) ? ratioNumber(rawChance) : 0.25);
  return {
    ...rates,
    captureDestructionChance,
    gdpPerPersonByPolity,
    equipmentCount: context.equipment.length,
    equipment: context.equipment.map((entry) => ({
      id: cleanText(entry.id),
      label: cleanText(entry.label) || cleanText(entry.id),
      category: cleanText(entry.category),
      issue: cleanText(entry.issue),
      icDays: nonNegative(entry.icDays),
    })),
    buildable: projectModernBuildable(context),
  };
};

const projectModernLines = ({ context, polityName }) => {
  const rawLines = context.modernState?.lines;
  const entries = [];
  if (Array.isArray(rawLines)) {
    rawLines.forEach((line, index) => {
      if (isRecord(line)) entries.push({ key: cleanText(line.id) || `line-${index + 1}`, line });
    });
  } else if (isRecord(rawLines)) {
    for (const [key, line] of Object.entries(rawLines)) {
      if (isRecord(line)) entries.push({ key: cleanText(key), line });
    }
  }
  const rows = [];
  for (const { key, line } of entries) {
    if (cleanText(line.polity) !== polityName) continue;
    const product = cleanText(line.product);
    const equipment = context.equipmentById.get(product) ?? null;
    const icDays = nonNegative(equipment?.icDays);
    const progressICDays = nonNegative(line.progressICDays);
    const retoolTicksRemaining = wholeNumber(line.retoolTicksRemaining);
    const pendingProduct = cleanText(line.pendingProduct);
    const rawStatus = cleanText(line.status).toLowerCase();
    const status = MODERN_LINE_STATUSES.has(rawStatus)
      ? rawStatus
      : retoolTicksRemaining > 0 ? "retooling" : "paused";
    const lastRaw = isRecord(line.last) ? line.last : {};
    const inputs = modernInputRows(context, lastRaw.inputs);
    const outputResource = cleanText(lastRaw.outputResource);
    const outputMeta = outputResource
      ? (context.resourcesById.get(outputResource) ?? context.equipmentById.get(outputResource) ?? null)
      : null;
    rows.push({
      id: cleanText(line.id) || key,
      polity: polityName,
      product,
      productLabel: cleanText(equipment?.label) || product || "Unknown",
      category: cleanText(equipment?.category),
      issue: cleanText(equipment?.issue),
      icDays,
      icAllocated: nonNegative(line.icAllocated),
      progressICDays,
      // IC-days banked toward the next unit of work. A tick cashes completed
      // units out immediately and subtracts them from progress, so this is
      // normally 0 between ticks; a progress bar should use progressICDays / icDays.
      queuedUnits: icDays > 0 ? Math.floor((progressICDays + 1e-9) / icDays) : 0,
      efficiency: ratioNumber(line.efficiency),
      retoolTicksRemaining,
      pendingProduct,
      pendingProductLabel: pendingProduct ? (cleanText(context.equipmentById.get(pendingProduct)?.label) || pendingProduct) : "",
      status,
      last: {
        workICDays: nonNegative(lastRaw.workICDays),
        inputs,
        outputUnits: nonNegative(lastRaw.outputUnits),
        outputResource,
        outputLabel: outputResource ? (cleanText(outputMeta?.label) || outputResource) : "",
        workers: nonNegative(lastRaw.workers),
        payroll: nonNegative(lastRaw.payroll),
      },
    });
  }
  rows.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  return rows;
};

const projectModernStockpile = ({ context, polityName }) => {
  const rawPolities = isRecord(context.modernState?.polities) ? context.modernState.polities : {};
  const rawStockpile = isRecord(rawPolities[polityName]?.stockpile) ? rawPolities[polityName].stockpile : {};
  const counts = new Map();
  for (const [rawId, rawCount] of Object.entries(rawStockpile)) {
    const equipmentId = cleanText(rawId);
    const count = nonNegative(rawCount);
    if (equipmentId && count > 0) counts.set(equipmentId, count);
  }
  const rows = [];
  const seen = new Set();
  for (const entry of context.equipment) {
    const equipmentId = cleanText(entry.id);
    if (seen.has(equipmentId) || !counts.has(equipmentId)) continue;
    seen.add(equipmentId);
    rows.push({
      equipmentId,
      label: cleanText(entry.label) || equipmentId,
      category: cleanText(entry.category),
      issue: cleanText(entry.issue),
      count: counts.get(equipmentId),
    });
  }
  for (const equipmentId of [...counts.keys()].filter((id) => !seen.has(id)).sort()) {
    rows.push({ equipmentId, label: equipmentId, category: "", issue: "", count: counts.get(equipmentId) });
  }
  return rows;
};

// Construction projects for one polity, joined with their token type's label,
// role and construction recipe. State is untrusted: missing recipes, labels or
// last-tick records fall back to safe zeros/empty lists.
const projectModernConstructions = ({ context, polityName, tokens = {} }) => {
  const rawConstructions = context.modernState?.constructions;
  const entries = [];
  if (Array.isArray(rawConstructions)) {
    rawConstructions.forEach((project, index) => {
      if (isRecord(project)) entries.push({ key: cleanText(project.id) || `construction-${index + 1}`, project });
    });
  } else if (isRecord(rawConstructions)) {
    for (const [key, project] of Object.entries(rawConstructions)) {
      if (isRecord(project)) entries.push({ key: cleanText(key), project });
    }
  }
  const rows = [];
  for (const { key, project } of entries) {
    if (cleanText(project.polity) !== polityName) continue;
    const id = cleanText(project.id) || key;
    const kind = modernConstructionKind(project.kind);
    const tokenId = cleanText(project.tokenId);
    const tokenType = cleanText(project.tokenType);
    const type = context.tokenTypesById.get(tokenType) ?? null;
    const construction = isRecord(type?.construction) ? type.construction : null;
    const role = cleanText(type?.role) || "transform";
    const tokenTypeLabel = cleanText(type?.label) || tokenType || "Unknown";
    const targetToken = kind === "build" ? null : (isRecord(tokens?.[tokenId]) ? tokens[tokenId] : null);
    // War rules (§3.2): a project is occupied/paused when its expand/retool
    // target is under occupation, or when the tick marked a build project as
    // paused because its region is not controlled by the project polity.
    const occupied = project.occupied === true || cleanText(targetToken?.occupiedBy) !== "";
    const capacity = nonNegative(project.capacity);
    const icDaysPerCapacity = nonNegative(construction?.icDaysPerCapacity);
    const targetICDays = roundTo(icDaysPerCapacity * capacity, 6);
    const progressICDays = nonNegative(project.progressICDays);
    const icAllocated = nonNegative(project.icAllocated);
    const rawStatus = cleanText(project.status).toLowerCase();
    const status = MODERN_CONSTRUCTION_STATUSES.has(rawStatus)
      ? rawStatus
      : icAllocated > 0 ? "active" : "paused";
    const lastRaw = isRecord(project.last) ? project.last : {};
    // A reserve only applies to source sites and only when it is a finite number.
    const rawReserve = project.reserve;
    const reserve = role === "source" && rawReserve !== undefined && rawReserve !== null && rawReserve !== ""
      && Number.isFinite(Number(rawReserve))
      ? nonNegative(rawReserve)
      : null;
    rows.push({
      id,
      polity: polityName,
      kind,
      tokenType,
      tokenTypeLabel,
      role,
      region: cleanText(project.region),
      capacity,
      reserve,
      label: cleanText(project.label) || tokenTypeLabel || id,
      tokenId,
      targetTokenId: kind === "build" ? "" : tokenId,
      icAllocated,
      progressICDays,
      targetICDays,
      progressRatio: targetICDays > 0 ? ratioNumber(progressICDays / targetICDays) : 0,
      efficiency: ratioNumber(project.efficiency),
      status,
      occupied,
      last: {
        workICDays: nonNegative(lastRaw.workICDays),
        inputs: modernInputRows(context, lastRaw.inputs),
        workers: nonNegative(lastRaw.workers),
        payroll: nonNegative(lastRaw.payroll),
      },
    });
  }
  rows.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  return rows;
};

// Raw one-shot commands queued by the player for the next tick, scoped to this
// polity. `index` is the entry's position in `state.modern.pendingOrders`, so
// the UI can withdraw the exact queued order before the tick applies it.
const projectModernPendingOrders = ({ context, polityName }) => {
  const rawOrders = Array.isArray(context.modernState?.pendingOrders) ? context.modernState.pendingOrders : [];
  const rows = [];
  rawOrders.forEach((raw, index) => {
    if (!isRecord(raw) || cleanText(raw.polity) !== polityName) return;
    const row = { index, ...raw };
    row.index = index;
    rows.push(row);
  });
  return rows;
};

const projectModernPolity = ({ context, polityName, tokens = {} }) => {
  const rawPolities = isRecord(context.modernState?.polities) ? context.modernState.polities : {};
  const rawPolity = isRecord(rawPolities[polityName]) ? rawPolities[polityName] : {};
  const welfare = isRecord(rawPolity.welfare) ? rawPolity.welfare : {};
  const factory = isRecord(rawPolity.factory) ? rawPolity.factory : {};
  const lines = projectModernLines({ context, polityName });
  const constructions = projectModernConstructions({ context, polityName, tokens });
  const pendingOrders = projectModernPendingOrders({ context, polityName });
  // The engine's last-tick row lags the live pool in two places a player sees
  // immediately: it is all zeros before the first tick, and it still carries
  // the old capacity for one tick after an expansion completes. The factory
  // tokens are authoritative for the pool the next tick will allocate, so take
  // total capacity from them and fall back to the row for partial fixtures or
  // saves without token states.
  let hasOwnedFactoryToken = false;
  const liveFactoryCapacityIC = roundTo(
    Object.values(isRecord(tokens) ? tokens : {}).reduce((sum, tokenState) => {
      if (!isRecord(tokenState) || cleanText(tokenState.owner) !== polityName) return sum;
      const type = context.tokenTypesById.get(cleanText(tokenState.type));
      if (cleanText(type?.role) !== "factory") return sum;
      hasOwnedFactoryToken = true;
      if (tokenState.construction && tokenState.construction.kind !== "expand") return sum;
      // Occupied factories are idle and contribute no live IC/day.
      if (cleanText(tokenState.occupiedBy)) return sum;
      return sum + nonNegative(tokenState.capacity);
    }, 0),
    6,
  );
  // A polity with factory tokens takes the pool capacity from them even when
  // every factory is occupied or under construction (so it reads 0, not a
  // stale last-tick row); only token-less fixtures/saves fall back to the row.
  const capacityIC = hasOwnedFactoryToken ? liveFactoryCapacityIC : nonNegative(factory.capacityIC);
  const allocatedIC = nonNegative(factory.allocatedIC);
  const productionAllocatedIC = roundTo(lines.reduce((sum, line) => sum + line.icAllocated, 0), 6);
  // An occupied target pauses its project: the engine requests no factory IC
  // for it, so it must not reserve pool capacity in the projected spare figure.
  const constructionAllocatedIC = roundTo(constructions.reduce((sum, project) => sum + (project.occupied ? 0 : project.icAllocated), 0), 6);
  return {
    officeWorkers: nonNegative(rawPolity.officeWorkers),
    costCentreWorkers: nonNegative(rawPolity.costCentreWorkers),
    unemployed: nonNegative(rawPolity.unemployed),
    gdpMonthly: nonNegative(rawPolity.gdpMonthly),
    taxRevenue: nonNegative(rawPolity.taxRevenue),
    payroll: nonNegative(rawPolity.payroll),
    interest: nonNegative(rawPolity.interest),
    borrowing: nonNegative(rawPolity.borrowing),
    financingGap: nonNegative(rawPolity.financingGap),
    fundedRatio: ratioNumber(rawPolity.fundedRatio),
    welfare: {
      coverage: ratioNumber(welfare.coverage),
      coveredPeople: nonNegative(welfare.coveredPeople),
      housingCapacity: nonNegative(welfare.housingCapacity),
      growthRate: nonNegative(welfare.growthRate),
      populationBefore: nonNegative(welfare.populationBefore),
      populationAfter: nonNegative(welfare.populationAfter),
    },
    factory: {
      capacityIC,
      allocatedIC,
      usedIC: nonNegative(factory.usedIC),
      workers: nonNegative(factory.workers),
      productionAllocatedIC,
      constructionAllocatedIC,
      // Spare capacity is what next tick's active allocations leave free: a
      // construction project that just completed is gone from `constructions`
      // while the engine's last-tick `allocatedIC` still counts its request.
      spareIC: Math.max(0, roundTo(capacityIC - productionAllocatedIC - constructionAllocatedIC, 6)),
    },
    lines,
    constructions,
    pendingOrders,
    stockpile: projectModernStockpile({ context, polityName }),
  };
};

// Read-only view model for the Ledger workspace and any inspector. Never
// throws on malformed game data: returns an installed/pending/error shape the
// UI can explain instead of breaking the game screen.
export const projectLedger = ({
  definition: definitionInput = null,
  state = null,
  mode = null,
  player = "",
  focusPolity = "",
  controlRights = null,
} = {}) => {
  if (!definitionInput || !isRecord(definitionInput)) {
    return {
      installed: false, pending: true, error: "", definition: null, mode: "narrative", modeLabel: LEDGER_MODE_LABELS.narrative,
      advisory: false, enforced: false, profile: null, polities: [], topBottlenecks: [], unit: null,
      lastTickDate: "", startedAt: "", ticks: 0, pendingReason: "no-definition",
    };
  }
  let definition;
  try {
    definition = normalizeEconomyDefinition(definitionInput);
  } catch (error) {
    return {
      installed: false, pending: false, error: error instanceof Error ? error.message : String(error), definition: null,
      mode: "narrative", modeLabel: LEDGER_MODE_LABELS.narrative, advisory: false, enforced: false, profile: null,
      polities: [], topBottlenecks: [], unit: null, lastTickDate: "", startedAt: "", ticks: 0, pendingReason: "",
    };
  }
  let ledger = null;
  let stateError = "";
  if (state !== null && state !== undefined) {
    try {
      ledger = normalizeEconomyState(state, definition);
    } catch (error) {
      stateError = error instanceof Error ? error.message : String(error);
    }
  }
  const hasLedgerState = ledger !== null;
  if (!hasLedgerState && !stateError) {
    // A definition without a tick yet still has starting values (and initial
    // derived companions) to show; the workspace marks it as not run.
    try {
      ledger = createEconomyState(definition);
    } catch {
      ledger = null;
    }
  }
  const modeName = cleanText(mode || ledger?.lastTick?.mode || "constrained").toLowerCase();
  const narrative = modeName === "narrative";
  const activeMode = ["shadow", "constrained", "abundant"].includes(modeName) ? modeName : "constrained";
  const profile = resolveLedgerProfile(activeMode, definition);
  const focus = cleanText(focusPolity || player);
  const ordered = definition.polities.map((polity) => polity.polity);
  if (focus && ordered.includes(focus)) {
    ordered.splice(ordered.indexOf(focus), 1);
    ordered.unshift(focus);
  }
  const tokenTypes = new Map((definition.tokens?.types ?? []).map((type) => [type.id, type]));
  const modernContext = isRecord(definition.modern)
    ? buildModernContext(definition, definition.modern, ledger?.modern)
    : null;
  const modernDefinitionSummary = modernContext ? projectModernDefinition(modernContext) : null;
  const polities = ordered.map((name) => {
    const initial = initialPolityFor(definition, definition.polities.find((polity) => polity.polity === name));
    const current = ledger?.polities?.[name] ?? initial;
    const flows = current.flows ?? emptyFlowsFor(definition);
    const resources = definition.resources.map((resource) => {
      const stock = current.stocks?.[resource.id] ?? 0;
      const demand = flows.demand?.[resource.id] ?? 0;
      const supplied = flows.supplied?.[resource.id] ?? 0;
      const unmet = flows.unmet?.[resource.id] ?? 0;
      return {
        id: resource.id,
        label: resource.label,
        unit: resource.unit,
        category: resource.category,
        storable: resource.storable !== false,
        stock,
        output: flows.output?.[resource.id] ?? 0,
        consumed: flows.consumed?.[resource.id] ?? 0,
        demand,
        supplied,
        unmet,
        import: flows.import?.[resource.id] ?? 0,
        export: flows.export?.[resource.id] ?? 0,
        discarded: flows.discarded?.[resource.id] ?? 0,
        sandboxTopUp: flows.sandboxTopUp?.[resource.id] ?? 0,
        shortage: unmet > 0,
        advisory: unmet > 0 && profile.advisory,
      };
    });
    const sectors = definition.sectors.map((sector) => {
      const row = flows.production?.[sector.id] ?? {};
      const capacity = row.capacity ?? 0;
      const capacityUsed = row.capacityUsed ?? 0;
      return {
        id: sector.id,
        label: sector.label,
        outputResource: sector.output,
        outputLabel: definition.resources.find((resource) => resource.id === sector.output)?.label ?? sector.output,
        priority: sector.priority,
        capacity,
        capacityUsed,
        utilisation: capacity > 0 ? capacityUsed / capacity : 0,
        output: row.output ?? 0,
        inputs: (sector.inputs ?? []).map((input) => ({
          resourceId: input.resource,
          label: definition.resources.find((resource) => resource.id === input.resource)?.label ?? input.resource,
          unit: definition.resources.find((resource) => resource.id === input.resource)?.unit ?? "units",
          amount: row.inputs?.[input.resource] ?? 0,
        })),
        laborUsed: row.laborUsed ?? 0,
        lostToLabor: row.lostToLabor ?? 0,
        lostToInputs: (sector.inputs ?? []).map((input) => ({
          resourceId: input.resource,
          label: definition.resources.find((resource) => resource.id === input.resource)?.label ?? input.resource,
          amount: row.lostToInputs?.[input.resource] ?? 0,
        })).filter((entry) => entry.amount > 0),
      };
    });
    const tokens = Object.entries(ledger?.tokens ?? {}).filter(([, tokenState]) => tokenState.owner === name).map(([tokenId, tokenState]) => {
      const type = tokenTypes.get(tokenState.type);
      const row = tokenState.flows ?? {};
      const capacity = tokenState.capacity ?? 0;
      const capacityUsed = row.capacityUsed ?? 0;
      const outputResource = type?.output ?? "";
      const outputMeta = definition.resources.find((resource) => resource.id === outputResource);
      const building = tokenState.construction ?? null;
      const occupiedBy = cleanText(tokenState.occupiedBy);
      const occupied = occupiedBy !== "";
      const construction = building ? {
        kind: building.kind,
        ticksRemaining: building.ticksRemaining ?? 0,
        totalTicks: building.totalTicks ?? 0,
        ...(building.amount === undefined ? {} : { amount: building.amount }),
        ...(building.targetType === undefined ? {} : { targetType: building.targetType }),
        ...(building.targetCapacity === undefined ? {} : { targetCapacity: building.targetCapacity }),
        cost: building.cost ?? 0,
      } : null;
      return {
        id: tokenId,
        label: tokenState.label || type?.label || tokenId,
        typeId: tokenState.type,
        typeLabel: type?.label ?? tokenState.type,
        role: type?.role ?? "transform",
        region: tokenState.region,
        owner: tokenState.owner,
        links: [...(tokenState.links ?? [])],
        capacity,
        capacityUsed,
        utilisation: capacity > 0 ? capacityUsed / capacity : 0,
        output: row.output ?? 0,
        outputResource,
        outputLabel: outputMeta?.label ?? outputResource,
        outputUnit: outputMeta?.unit ?? "units",
        inputs: (type?.inputs ?? []).map((input) => {
          const meta = definition.resources.find((resource) => resource.id === input.resource);
          return {
            resourceId: input.resource,
            label: meta?.label ?? input.resource,
            unit: meta?.unit ?? "units",
            amount: row.inputs?.[input.resource] ?? 0,
          };
        }),
        laborUsed: row.laborUsed ?? 0,
        lostToLabor: row.lostToLabor ?? 0,
        lostToInputs: (type?.inputs ?? []).map((input) => ({
          resourceId: input.resource,
          label: definition.resources.find((resource) => resource.id === input.resource)?.label ?? input.resource,
          amount: row.lostToInputs?.[input.resource] ?? 0,
        })).filter((entry) => entry.amount > 0),
        lostToReserve: row.lostToReserve ?? 0,
        reserve: tokenState.reserve ?? null,
        // War rules (§3.2): an occupied building is idle and reports the
        // foreign controller holding its region.
        status: occupied ? "occupied" : construction ? (construction.kind === "build" ? "under_construction" : construction.kind === "retool" ? "retooling" : "expanding") : "active",
        occupied,
        occupiedBy,
        construction,
        variablesList: (type?.variables ?? []).map((variable) => ({
          id: variable.id,
          label: variable.label,
          kind: variable.kind,
          unit: variable.unit,
          value: tokenState.variables?.[variable.id] ?? (variable.kind === "stock" ? variable.initial : 0),
        })),
      };
    });
    const modern = modernContext ? projectModernPolity({ context: modernContext, polityName: name, tokens: ledger?.tokens ?? {} }) : null;
    return {
      polity: name,
      isPlayer: Boolean(player && name === player),
      population: current.population ?? 0,
      treasury: current.treasury ?? 0,
      debt: current.debt ?? 0,
      policies: { taxRate: current.policies?.taxRate ?? 0, spendingPerCapita: current.policies?.spendingPerCapita ?? 0 },
      stocks: current.stocks ?? {},
      variables: current.variables ?? {},
      resources,
      sectors,
      tokens,
      fiscal: flows.fiscal ?? emptyFlowsFor(definition).fiscal,
      trade: flows.trade ?? { spend: 0, income: 0 },
      labor: flows.labor ?? { available: 0, used: 0 },
      variablesList: (definition.variables ?? []).map((variable) => ({
        id: variable.id,
        label: variable.label,
        kind: variable.kind,
        unit: variable.unit,
        value: current.variables?.[variable.id] ?? (variable.kind === "stock" ? variable.initial : 0),
        addedDate: variable.addedDate ?? "",
        addedRound: variable.addedRound ?? null,
        provenance: variable.provenance ?? "scenario",
      })),
      bottlenecks: (current.bottlenecks ?? []).map((entry) => ({ ...entry, advisory: profile.advisory || entry.advisory === true })),
      ...(modern ? { modern } : {}),
    };
  });
  const topBottlenecks = flattenBottlenecks(polities);
  const lastTickDate = ledger?.lastTickDate ?? "";
  return {
    installed: true,
    pending: !hasLedgerState,
    error: stateError,
    definition: {
      id: definition.id,
      label: definition.label,
      mapFingerprint: definition.mapFingerprint,
      unit: definition.unit,
      resources: definition.resources.map((resource) => ({ id: resource.id, label: resource.label, unit: resource.unit, category: resource.category, storable: resource.storable !== false })),
      sectors: definition.sectors.map((sector) => ({ id: sector.id, label: sector.label, output: sector.output, priority: sector.priority })),
      tokens: {
        types: (definition.tokens?.types ?? []).map((type) => ({ id: type.id, label: type.label, role: type.role, output: type.output, priority: type.priority })),
        instanceCount: definition.tokens?.instances?.length ?? 0,
      },
      variables: (definition.variables ?? []).map((variable) => ({ id: variable.id, label: variable.label, kind: variable.kind, unit: variable.unit })),
      ...(modernDefinitionSummary ? { modern: modernDefinitionSummary } : {}),
    },
    mode: narrative ? "narrative" : profile.mode,
    modeLabel: LEDGER_MODE_LABELS[narrative ? "narrative" : profile.mode] ?? profile.mode,
    advisory: narrative ? false : profile.advisory,
    enforced: narrative ? false : profile.enforced,
    profile: profileSummary(profile),
    unit: definition.unit,
    focusPolity: focus,
    lastTickDate,
    startedAt: ledger?.startedAt ?? "",
    ticks: ledger?.ticks ?? 0,
    carryDays: ledger?.carryDays ?? 0,
    polities,
    topBottlenecks,
    pendingReason: stateError ? "state-error" : narrative ? "narrative" : !hasLedgerState ? "not-run" : "",
    // Stage 3 control rights (§10.3): a bounded summary of controlled/contested
    // regions and captured keys/sites, passed by the world adapter. Omitted when
    // not supplied so the pure projection's existing shape is unchanged.
    ...(isRecord(controlRights) ? { controlRights } : {}),
  };
};

// Compact prompt block. `focusPolity` gets the detailed lines; other polities
// are one summary line each. Without a focus, every polity is detailed until
// the character cap is reached. The engine-authority sentence is always first.
export const buildLedgerBrief = ({
  definition: definitionInput = null,
  state = null,
  mode = null,
  focusPolity = "",
  player = "",
  maxChars = LIMITS.briefChars,
  controlRights = null,
} = {}) => {
  const projection = projectLedger({ definition: definitionInput, state, mode, focusPolity, player });
  if (!projection.installed || projection.mode === "narrative") return "";
  const cap = Math.max(240, Math.min(LIMITS.briefChars, Number(maxChars) || LIMITS.briefChars));
  const unit = projection.unit?.symbol || projection.unit?.label || "";
  const focus = cleanText(focusPolity || player);
  const lines = [];

  // Bounded modern block for a detailed polity: one line for money/workforce/
  // factory, one for welfare, at most a few production lines and the top
  // equipment stockpile items. Returns [] for legacy rows so the legacy brief
  // is unchanged when no modern block is present.
  const modernBriefLines = (polity) => {
    const modern = polity?.modern;
    if (!isRecord(modern)) return [];
    const fmt = formatLedgerNumber;
    const percent = (value) => `${fmt(ratioNumber(value) * 100, 0)}%`;
    const money = (value) => `${fmt(value, 2)}${unit ? ` ${unit}` : ""}`;
    const out = [];
    const economy = [
      `GDP ${money(modern.gdpMonthly)}/mo`,
      `tax ${money(modern.taxRevenue)}`,
      `payroll ${money(modern.payroll)}`,
    ];
    if (modern.interest > 0) economy.push(`interest ${money(modern.interest)}`);
    if (modern.borrowing > 0) economy.push(`borrowing ${money(modern.borrowing)}`);
    if (modern.financingGap > 0) economy.push(`financing gap ${money(modern.financingGap)}`);
    economy.push(`funded ${percent(modern.fundedRatio)}`);
    const factory = modern.factory;
    out.push(`  Modern economy: ${economy.join(", ")}; workforce office ${fmt(modern.officeWorkers, 0)}, cost-centre ${fmt(modern.costCentreWorkers, 0)}, unemployed ${fmt(modern.unemployed, 0)}; factory IC ${fmt(factory.usedIC)}/${fmt(factory.capacityIC)} used (${fmt(factory.allocatedIC)} allocated), ${fmt(factory.workers, 0)} workers.`);
    const welfare = modern.welfare;
    out.push(`  Welfare: coverage ${percent(welfare.coverage)} (${fmt(welfare.coveredPeople, 0)} covered), housing ${fmt(welfare.housingCapacity, 0)}, growth ${fmt(welfare.growthRate * 100, 2)}%/mo, population ${fmt(welfare.populationBefore, 0)} → ${fmt(welfare.populationAfter, 0)}.`);
    const occupiedTokens = Array.isArray(polity.tokens) ? polity.tokens.filter((token) => token.occupied === true) : [];
    if (occupiedTokens.length) {
      const shown = occupiedTokens.slice(0, MODERN_BRIEF_LINE_LIMIT).map((token) => `${token.label} (held by ${token.occupiedBy || "an occupier"})`);
      const more = occupiedTokens.length > shown.length ? ` (+${occupiedTokens.length - shown.length} more)` : "";
      out.push(`  Occupied sites: ${occupiedTokens.length} under foreign occupation, idle — ${shown.join("; ")}${more}.`);
    }
    if (!modern.lines.length) {
      out.push("  Production lines: none.");
    } else {
      const shown = modern.lines.slice(0, MODERN_BRIEF_LINE_LIMIT);
      const parts = shown.map((line) => {
        let status = line.status;
        if (line.status === "retooling") {
          const pending = line.pendingProductLabel || line.pendingProduct;
          const ticks = line.retoolTicksRemaining > 0 ? ` (${line.retoolTicksRemaining} tick${line.retoolTicksRemaining === 1 ? "" : "s"})` : "";
          status = `retooling${pending ? ` → ${pending}` : ""}${ticks}`;
        }
        const progress = line.icDays > 0
          ? `${fmt((line.progressICDays / line.icDays) * 100, 1)}%`
          : `${fmt(line.progressICDays)} IC-days`;
        const output = `${fmt(line.last.outputUnits)}${line.last.outputLabel ? ` ${line.last.outputLabel}` : ""}`;
        return `${line.productLabel} ${status}, IC ${fmt(line.icAllocated)}/day, eff ${percent(line.efficiency)}, progress ${progress}, out ${output}`;
      });
      const more = modern.lines.length > shown.length ? ` (+${modern.lines.length - shown.length} more)` : "";
      out.push(`  Production lines: ${parts.join("; ")}${more}.`);
    }
    const constructions = Array.isArray(modern.constructions) ? modern.constructions : [];
    const pendingOrders = Array.isArray(modern.pendingOrders) ? modern.pendingOrders : [];
    if (constructions.length || pendingOrders.length) {
      const activeCount = constructions.filter((project) => project.status === "active").length;
      const pausedCount = constructions.length - activeCount;
      const projectText = constructions.length
        ? `${constructions.length} project${constructions.length === 1 ? "" : "s"} (${activeCount} active${pausedCount > 0 ? `, ${pausedCount} paused` : ""})`
        : "no projects";
      const orderText = pendingOrders.length
        ? `, ${pendingOrders.length} pending order${pendingOrders.length === 1 ? "" : "s"}`
        : "";
      out.push(`  Construction: ${projectText}${orderText}.`);
      const shown = constructions.slice(0, MODERN_BRIEF_CONSTRUCTION_LIMIT);
      for (const project of shown) {
        const kindPrefix = project.kind === "expand" ? "Expand " : project.kind === "retool" ? "Retool " : "";
        const progress = project.targetICDays > 0
          ? `${fmt(project.progressICDays)}/${fmt(project.targetICDays)} IC-days (${fmt(project.progressRatio * 100, 1)}%), eff ${percent(project.efficiency)}`
          : `${fmt(project.progressICDays)} IC-days, eff ${percent(project.efficiency)}`;
        out.push(`  Construction: ${kindPrefix}${project.label} ${project.status}, IC ${fmt(project.icAllocated)}/day, progress ${progress}.`);
      }
      if (constructions.length > shown.length) {
        const rest = constructions.length - shown.length;
        out.push(`  Construction: (+${rest} more project${rest === 1 ? "" : "s"}).`);
      }
    }
    if (!modern.stockpile.length) {
      out.push("  Equipment stockpile: none.");
    } else {
      const top = [...modern.stockpile]
        .sort((left, right) => right.count - left.count)
        .slice(0, MODERN_BRIEF_STOCKPILE_LIMIT);
      const more = modern.stockpile.length > top.length ? ` (+${modern.stockpile.length - top.length} more)` : "";
      out.push(`  Equipment stockpile: ${top.map((item) => `${item.label} ×${fmt(item.count, 0)}`).join(", ")}${more}.`);
    }
    return out;
  };

  let used = 0;
  const omitted = [];
  const add = (line, { optional = false } = {}) => {
    const text = String(line);
    // Leave room for the truncation note when appending optional detail lines.
    const limit = optional ? cap - 48 : cap - 1;
    if (used + text.length + 1 <= limit) {
      lines.push(text);
      used += text.length + 1;
      return true;
    }
    if (optional) omitted.push(text);
    return false;
  };
  add(`[Ledger Brief — engine-owned; mode: ${projection.mode}; plan: engine-only]`);
  add(LEDGER_ENGINE_PHRASE);
  add(`Ledger clock: tick ${projection.ticks}${projection.lastTickDate ? `, last tick ${projection.lastTickDate}` : ", no tick yet"}, carry ${projection.carryDays} day(s). Unit: ${projection.unit?.label ?? "Credits"} (${unit}).`);
  if (projection.advisory) add("Mode note: advisory only — shortages and gaps are reported, not binding, and no binding ledger event is emitted.");
  if (projection.pending) add("No ledger tick has run yet; the numbers below are the starting position.");
  if (projection.error) add(`Ledger state warning: ${projection.error}`);
  // Stage 3 control rights: only when something is actually captured or
  // contested, so a no-capture brief stays byte-for-byte what it was.
  const controlText = isRecord(controlRights) ? cleanText(controlRights.summaryText) : "";
  if (controlText) add(`Control: ${controlText.slice(0, 360)}`);

  const polityLine = (polity, detailed) => {
    const stockText = polity.resources.map((resource) => {
      const details = [];
      if (resource.demand > 0) details.push(`demand ${formatLedgerNumber(resource.demand)}`, `supplied ${formatLedgerNumber(resource.supplied)}`);
      if (resource.unmet > 0) details.push(`unmet ${formatLedgerNumber(resource.unmet)}`);
      if (resource.import > 0) details.push(`imported ${formatLedgerNumber(resource.import)}`);
      if (resource.export > 0) details.push(`exported ${formatLedgerNumber(resource.export)}`);
      return `${resource.label} ${formatLedgerNumber(resource.stock)} ${resource.unit}${details.length ? ` (${details.join(", ")})` : ""}`;
    }).join("; ");
    if (!detailed) {
      const shortageCount = polity.resources.filter((resource) => resource.shortage).length;
      return `${polity.polity}${polity.isPlayer ? " (player)" : ""}: treasury ${formatLedgerNumber(polity.treasury)} ${unit}, debt ${formatLedgerNumber(polity.debt)} ${unit}${shortageCount ? `, ${shortageCount} shortage(s)` : ""}.`;
    }
    const out = [];
    out.push(`${polity.polity}${polity.isPlayer ? " (player)" : ""}: treasury ${formatLedgerNumber(polity.treasury)} ${unit}, debt ${formatLedgerNumber(polity.debt)} ${unit}, population ${formatLedgerNumber(polity.population, 0)}.`);
    out.push(`  Stocks: ${stockText || "none"}.`);
    const production = polity.sectors.map((sector) => {
      const inputText = sector.inputs.length ? ` using ${sector.inputs.map((input) => `${formatLedgerNumber(input.amount)} ${input.label}`).join(", ")}` : "";
      return `${sector.label} ${formatLedgerNumber(sector.capacityUsed)}/${formatLedgerNumber(sector.capacity)} capacity → ${formatLedgerNumber(sector.output)} ${sector.outputLabel}${inputText}`;
    }).join("; ");
    out.push(`  Production: ${production || "none"}.`);
    const fiscal = polity.fiscal;
    const fiscalBits = [
      `revenue ${formatLedgerNumber(fiscal.revenue)} ${unit}`,
      `spending ${formatLedgerNumber(fiscal.actualSpending)} of ${formatLedgerNumber(fiscal.plannedSpending)} planned`,
      `borrowing ${formatLedgerNumber(fiscal.borrowing)} ${unit}`,
      `financing gap ${formatLedgerNumber(fiscal.financingGap)} ${unit}`,
    ];
    if (fiscal.sandboxSubsidy > 0) fiscalBits.push(`sandbox subsidy ${formatLedgerNumber(fiscal.sandboxSubsidy)} ${unit}`);
    if (polity.debt > 0) fiscalBits.push(`debt ${formatLedgerNumber(polity.debt)} ${unit}`);
    out.push(`  Fiscal: ${fiscalBits.join(", ")}.`);
    for (const line of modernBriefLines(polity)) out.push(line);
    if (polity.variablesList.length) {
      out.push(`  Tracked: ${polity.variablesList.map((variable) => `${variable.label} ${formatLedgerNumber(variable.value)} ${variable.unit}`).join("; ")}.`);
    }
    if (polity.bottlenecks.length) {
      out.push(`  Bottlenecks: ${polity.bottlenecks.slice(0, 4).map((entry) => entry.message).join(" ")}${polity.bottlenecks.length > 4 ? ` (+${polity.bottlenecks.length - 4} more)` : ""}`);
    } else {
      out.push("  Bottlenecks: none.");
    }
    return out;
  };

  if (focus && projection.polities.some((polity) => polity.polity === focus)) {
    const focusPolityRow = projection.polities.find((polity) => polity.polity === focus);
    for (const line of polityLine(focusPolityRow, true)) add(line, { optional: true });
    const others = projection.polities.filter((polity) => polity.polity !== focus);
    for (const polity of others) add(polityLine(polity, false), { optional: true });
  } else {
    for (const polity of projection.polities) {
      for (const line of polityLine(polity, true)) add(line, { optional: true });
    }
  }
  if (projection.topBottlenecks.length) {
    add(`Top bottlenecks: ${projection.topBottlenecks.slice(0, 3).map((entry) => `${entry.polity}: ${entry.message}${entry.advisory ? " (advisory)" : ""}`).join(" | ")}`, { optional: true });
  }
  if (omitted.length) {
    const note = `… (${omitted.length} more ledger line(s) omitted)`;
    if (used + note.length + 1 <= cap) add(note);
  }
  return lines.join("\n").slice(0, cap);
};

// One-line summary for the turn receipt / timeline description.
export const summarizeLedgerForecast = (forecast) => {
  if (!isRecord(forecast)) return "";
  const ticks = Number(forecast.ticks) || 0;
  const events = Array.isArray(forecast.events) ? forecast.events.length : 0;
  return `${ticks} ledger tick${ticks === 1 ? "" : "s"} (${forecast.mode}${forecast.advisory ? ", advisory" : ""}), ${events} engine event${events === 1 ? "" : "s"}`;
};
