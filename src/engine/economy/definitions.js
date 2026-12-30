/*! Open Megalomania — fork engine: scenario economy definition validation, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// A scenario owns the static economy definition. This module validates and
// normalizes it strictly: unknown references, bad ranges, duplicate ids, a
// malformed formula or a stale map fingerprint are load errors, never silent
// defaults that make the numbers lie. The normalized shape is plain JSON and
// idempotent under normalization.
import {
  ECONOMY_SCHEMA_VERSION,
  EconomyDefinitionError,
  ID_PATTERN,
  LIMITS,
  MODE_PROFILE_FLAG_KEYS,
  MODE_PROFILE_NUMBER_KEYS,
  isFiniteNumber,
  isRecord,
  cleanText,
  clamp,
} from "./schema.js";
import { builtInFormulaContext, compileFormula } from "./formula.js";
import { MODERN_TOKEN_ROLES, normalizeModernBlock, normalizeTokenConstruction } from "./modernDefinition.js";

export const ECONOMY_TOP_LEVEL_KEYS = Object.freeze([
  "version",
  "id",
  "label",
  "mapFingerprint",
  "unit",
  "resources",
  "sectors",
  "regions",
  "polities",
  "demand",
  "labor",
  "fiscal",
  "trade",
  "profiles",
  "variables",
  "tokens",
  "modern",
]);

const RESERVED_VARIABLE_KEYS = new Set(["treasury", "debt", "population", "value", "tick"]);
const RESERVED_PREFIXES = ["stocks.", "flows.", "sectors."];

const fail = (message) => {
  throw new EconomyDefinitionError(message);
};

const requireRecord = (value, label) => {
  if (!isRecord(value)) fail(`${label} must be an object.`);
  return value;
};

const requireText = (value, label, max = 120) => {
  const text = cleanText(value);
  if (!text) fail(`${label} must not be empty.`);
  if (text.length > max) fail(`${label} is longer than ${max} characters.`);
  return text;
};

const requireId = (value, label) => {
  const id = cleanText(value);
  if (!ID_PATTERN.test(id)) {
    fail(`${label} must start with a letter and use only letters, digits, "_" or "-" (at most 48 characters).`);
  }
  return id;
};

const requireFinite = (value, label, { min = -Infinity, max = Infinity, fallback } = {}) => {
  if ((value === undefined || value === null || value === "") && fallback !== undefined) return fallback;
  if (!isFiniteNumber(value)) fail(`${label} must be a finite number.`);
  if (value < min || value > max) fail(`${label} must be between ${min} and ${max}.`);
  return value;
};

const requireBoolean = (value, label, fallback) => {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") fail(`${label} must be true or false.`);
  return value;
};

const normalizeUnit = (value) => {
  if (value === undefined || value === null || value === "") {
    return { label: "Credits", symbol: "cr" };
  }
  if (typeof value === "string") {
    const label = cleanText(value).slice(0, LIMITS.unitChars) || "Credits";
    return { label, symbol: label };
  }
  const record = requireRecord(value, "unit");
  return {
    label: cleanText(record.label).slice(0, LIMITS.unitChars) || "Credits",
    symbol: cleanText(record.symbol).slice(0, 8) || "cr",
  };
};

const normalizeResources = (value) => {
  if (!Array.isArray(value) || value.length === 0) fail("resources must be a non-empty array.");
  if (value.length > LIMITS.resources) fail(`resources may not have more than ${LIMITS.resources} entries.`);
  const seen = new Set();
  return value.map((raw, index) => {
    const item = requireRecord(raw, `resources[${index}]`);
    const id = requireId(item.id, `resources[${index}].id`);
    if (seen.has(id.toLowerCase())) fail(`resources has a duplicate id "${id}".`);
    seen.add(id.toLowerCase());
    return {
      id,
      label: cleanText(item.label).slice(0, LIMITS.labelChars) || id,
      unit: cleanText(item.unit).slice(0, LIMITS.unitChars) || "units",
      category: cleanText(item.category).slice(0, 40) || "general",
      storable: requireBoolean(item.storable, `resources[${index}].storable`, true),
    };
  });
};

const normalizeSectors = (value, resources) => {
  if (!Array.isArray(value)) fail("sectors must be an array.");
  if (value.length > LIMITS.sectors) fail(`sectors may not have more than ${LIMITS.sectors} entries.`);
  const resourceIds = new Set(resources.map((resource) => resource.id));
  const seen = new Set();
  return value.map((raw, index) => {
    const item = requireRecord(raw, `sectors[${index}]`);
    const id = requireId(item.id, `sectors[${index}].id`);
    if (seen.has(id.toLowerCase())) fail(`sectors has a duplicate id "${id}".`);
    seen.add(id.toLowerCase());
    const output = requireId(item.output, `sectors[${index}].output`);
    if (!resourceIds.has(output)) fail(`sectors[${index}] (${id}) outputs unknown resource "${output}".`);
    const inputs = [];
    const inputSeen = new Set();
    for (const [inputIndex, rawInput] of (Array.isArray(item.inputs) ? item.inputs : []).entries()) {
      const input = requireRecord(rawInput, `sectors[${index}].inputs[${inputIndex}]`);
      const resource = requireId(input.resource, `sectors[${index}].inputs[${inputIndex}].resource`);
      if (!resourceIds.has(resource)) fail(`sectors[${index}] (${id}) uses unknown input resource "${resource}".`);
      if (inputSeen.has(resource)) fail(`sectors[${index}] (${id}) lists input "${resource}" more than once.`);
      inputSeen.add(resource);
      const perCapacity = requireFinite(input.perCapacity, `sectors[${index}].inputs[${inputIndex}].perCapacity`, { min: 0, max: LIMITS.maxAmount });
      if (perCapacity > 0) inputs.push({ resource, perCapacity });
    }
    return {
      id,
      label: cleanText(item.label).slice(0, LIMITS.labelChars) || id,
      output,
      outputPerCapacity: requireFinite(item.outputPerCapacity, `sectors[${index}].outputPerCapacity`, { min: 0, max: LIMITS.maxAmount }),
      inputs,
      laborPerCapacity: requireFinite(item.laborPerCapacity, `sectors[${index}].laborPerCapacity`, { min: 0, max: LIMITS.maxAmount, fallback: 0 }),
      priority: requireFinite(item.priority, `sectors[${index}].priority`, { min: -1e6, max: 1e6, fallback: (index + 1) * 10 }),
    };
  });
};

const normalizeRegions = (value, sectors, mapFacts) => {
  if (value === undefined || value === null) return {};
  const record = requireRecord(value, "regions");
  const sectorIds = new Set(sectors.map((sector) => sector.id));
  const entries = Object.entries(record);
  if (entries.length > LIMITS.regions) fail(`regions may not have more than ${LIMITS.regions} entries.`);
  const out = {};
  for (const [rawId, rawEntry] of entries) {
    const regionId = cleanText(rawId);
    if (!regionId) fail("regions has an empty region id.");
    if (regionId.length > LIMITS.regionIdChars) fail(`Region id "${regionId.slice(0, 32)}…" is too long.`);
    if (mapFacts?.regions && !Object.prototype.hasOwnProperty.call(mapFacts.regions, regionId)) {
      fail(`regions names "${regionId}", which is not on this map.`);
    }
    const entry = requireRecord(rawEntry, `regions.${regionId}`);
    const rawEndowments = entry.endowments === undefined ? {} : requireRecord(entry.endowments, `regions.${regionId}.endowments`);
    const endowments = {};
    for (const [rawSector, rawAmount] of Object.entries(rawEndowments)) {
      const sector = cleanText(rawSector);
      if (!sectorIds.has(sector)) fail(`regions.${regionId}.endowments names unknown sector "${rawSector}".`);
      const amount = requireFinite(rawAmount, `regions.${regionId}.endowments.${sector}`, { min: 0, max: LIMITS.maxAmount });
      if (amount > 0) endowments[sector] = amount;
    }
    if (Object.keys(endowments).length > 0) out[regionId] = { endowments };
  }
  return out;
};

const normalizeDemand = (value, resources) => {
  const record = value === undefined || value === null ? {} : requireRecord(value, "demand");
  const perCapita = {};
  const rawPerCapita = record.perCapita === undefined ? {} : requireRecord(record.perCapita, "demand.perCapita");
  const resourceIds = new Set(resources.map((resource) => resource.id));
  for (const key of Object.keys(rawPerCapita)) {
    if (!resourceIds.has(key)) fail(`demand.perCapita names unknown resource "${key}".`);
  }
  for (const resource of resources) {
    perCapita[resource.id] = requireFinite(rawPerCapita[resource.id], `demand.perCapita.${resource.id}`, { min: 0, max: LIMITS.maxAmount, fallback: 0 });
  }
  return { perCapita };
};

const normalizeFiscal = (value) => {
  const record = value === undefined || value === null ? {} : requireRecord(value, "fiscal");
  return {
    taxBasePerCapita: requireFinite(record.taxBasePerCapita, "fiscal.taxBasePerCapita", { min: 0, max: LIMITS.maxAmount, fallback: 1 }),
    defaultTaxRate: requireFinite(record.defaultTaxRate, "fiscal.defaultTaxRate", { min: 0, max: 1, fallback: 0.2 }),
    defaultSpendingPerCapita: requireFinite(record.defaultSpendingPerCapita, "fiscal.defaultSpendingPerCapita", { min: 0, max: LIMITS.maxAmount, fallback: 0 }),
    maxDebtPerCapita: requireFinite(record.maxDebtPerCapita, "fiscal.maxDebtPerCapita", { min: 0, max: LIMITS.maxAmount, fallback: 0 }),
    monthlyInterestRate: requireFinite(record.monthlyInterestRate, "fiscal.monthlyInterestRate", { min: 0, max: 1, fallback: 0 }),
  };
};

const normalizeTrade = (value, resources) => {
  const record = value === undefined || value === null ? {} : requireRecord(value, "trade");
  const resourceIds = new Set(resources.map((resource) => resource.id));
  const rawPrices = record.prices === undefined ? {} : requireRecord(record.prices, "trade.prices");
  for (const key of Object.keys(rawPrices)) {
    if (!resourceIds.has(key)) fail(`trade.prices names unknown resource "${key}".`);
  }
  const prices = {};
  for (const resource of resources) {
    prices[resource.id] = requireFinite(rawPrices[resource.id], `trade.prices.${resource.id}`, { min: 0, max: LIMITS.maxAmount, fallback: 1 });
  }
  return {
    enabled: requireBoolean(record.enabled, "trade.enabled", false),
    maxExportShare: requireFinite(record.maxExportShare, "trade.maxExportShare", { min: 0, max: 1, fallback: 0.25 }),
    prices,
  };
};

const normalizeProfiles = (value) => {
  if (value === undefined || value === null) return {};
  const record = requireRecord(value, "profiles");
  const out = {};
  for (const mode of ["shadow", "constrained", "abundant"]) {
    if (record[mode] === undefined) continue;
    const raw = requireRecord(record[mode], `profiles.${mode}`);
    const profile = {};
    for (const key of MODE_PROFILE_NUMBER_KEYS) {
      if (raw[key] === undefined || raw[key] === null || raw[key] === "") continue;
      profile[key] = requireFinite(raw[key], `profiles.${mode}.${key}`, { min: 0, max: 10 });
    }
    for (const key of MODE_PROFILE_FLAG_KEYS) {
      if (raw[key] === undefined) continue;
      profile[key] = requireBoolean(raw[key], `profiles.${mode}.${key}`);
    }
    if (Object.keys(profile).length > 0) out[mode] = profile;
  }
  return out;
};

const normalizePolities = (value, resources, fiscal) => {
  if (!Array.isArray(value) || value.length === 0) fail("polities must be a non-empty array.");
  if (value.length > LIMITS.polities) fail(`polities may not have more than ${LIMITS.polities} entries.`);
  const seen = new Set();
  const resourceIds = new Set(resources.map((resource) => resource.id));
  const storableIds = new Set(resources.filter((resource) => resource.storable).map((resource) => resource.id));
  return value.map((raw, index) => {
    const item = requireRecord(raw, `polities[${index}]`);
    const polity = requireText(item.polity, `polities[${index}].polity`, LIMITS.polityChars);
    if (seen.has(polity.toLowerCase())) fail(`polities has a duplicate polity "${polity}".`);
    seen.add(polity.toLowerCase());
    const rawStocks = item.stocks === undefined ? {} : requireRecord(item.stocks, `polities[${index}].stocks`);
    for (const key of Object.keys(rawStocks)) {
      if (!resourceIds.has(key)) fail(`polities[${index}].stocks names unknown resource "${key}".`);
    }
    const stocks = {};
    for (const resource of resources) {
      const amount = requireFinite(rawStocks[resource.id], `polities[${index}].stocks.${resource.id}`, { min: 0, max: LIMITS.maxAmount, fallback: 0 });
      if (!resource.storable && amount !== 0) fail(`polities[${index}].stocks.${resource.id}: a flowing resource cannot start with stock.`);
      stocks[resource.id] = amount;
    }
    const rawPolicies = item.policies === undefined ? {} : requireRecord(item.policies, `polities[${index}].policies`);
    return {
      polity,
      population: requireFinite(item.population, `polities[${index}].population`, { min: 1, max: LIMITS.maxPopulation }),
      treasury: requireFinite(item.treasury, `polities[${index}].treasury`, { min: 0, max: LIMITS.maxMoney, fallback: 0 }),
      debt: requireFinite(item.debt, `polities[${index}].debt`, { min: 0, max: LIMITS.maxMoney, fallback: 0 }),
      stocks,
      policies: {
        taxRate: requireFinite(rawPolicies.taxRate, `polities[${index}].policies.taxRate`, { min: 0, max: 1, fallback: fiscal.defaultTaxRate }),
        spendingPerCapita: requireFinite(rawPolicies.spendingPerCapita, `polities[${index}].policies.spendingPerCapita`, { min: 0, max: LIMITS.maxAmount, fallback: fiscal.defaultSpendingPerCapita }),
      },
    };
  });
};

export const builtInFormulaContextKeys = (definition) => {
  const keys = new Set(["treasury", "debt", "population", "value", "tick"]);
  for (const resource of definition.resources) {
    keys.add(`stocks.${resource.id}`);
    keys.add(`flows.output.${resource.id}`);
    keys.add(`flows.consumed.${resource.id}`);
    keys.add(`flows.demand.${resource.id}`);
    keys.add(`flows.supplied.${resource.id}`);
    keys.add(`flows.unmet.${resource.id}`);
    keys.add(`flows.import.${resource.id}`);
    keys.add(`flows.export.${resource.id}`);
    keys.add(`flows.discarded.${resource.id}`);
  }
  for (const sector of definition.sectors) {
    keys.add(`sectors.${sector.id}.capacity`);
    keys.add(`sectors.${sector.id}.output`);
  }
  return keys;
};

// Stable topological order of runtime variables: a variable that reads another
// comes after it; otherwise definition order is kept. Cycles are a load error.
export const orderEconomyVariables = (variables) => {
  const ids = new Set(variables.map((variable) => variable.id));
  const byId = new Map(variables.map((variable, index) => [variable.id, { variable, index }]));
  // A stock's update formula may read its own previous value (`stockId + 1`);
  // that is a recurrence, not a dependency cycle. A derived formula reading
  // itself is still a cycle.
  const dependenciesOf = (variable) => (variable.references ?? []).filter((ref) => (
    ids.has(ref) && !(ref === variable.id && variable.kind === "stock")
  ));
  const remaining = new Set(variables.map((variable) => variable.id));
  const placed = new Set();
  const out = [];
  while (remaining.size > 0) {
    const next = variables
      .map((variable, index) => ({ variable, index }))
      .filter(({ variable }) => remaining.has(variable.id))
      .find(({ variable }) => dependenciesOf(variable).every((ref) => placed.has(ref)));
    if (!next) {
      const cycle = [...remaining].sort().join(", ");
      fail(`economy variables have a dependency cycle: ${cycle}.`);
    }
    remaining.delete(next.variable.id);
    placed.add(next.variable.id);
    out.push(byId.get(next.variable.id).variable);
  }
  return out;
};

const normalizeVariables = (value, definitionBase, mapFacts) => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail("variables must be an array.");
  if (value.length > LIMITS.variables) fail(`variables may not have more than ${LIMITS.variables} entries.`);
  const builtIns = builtInFormulaContextKeys({ ...definitionBase, variables: [] });
  const seen = new Set();
  const rawVariables = value.map((raw, index) => {
    const item = requireRecord(raw, `variables[${index}]`);
    const id = requireId(item.id, `variables[${index}].id`);
    if (seen.has(id.toLowerCase())) fail(`variables has a duplicate id "${id}".`);
    if (RESERVED_VARIABLE_KEYS.has(id) || RESERVED_PREFIXES.some((prefix) => id.startsWith(prefix))) {
      fail(`variables[${index}].id "${id}" is reserved by the engine.`);
    }
    seen.add(id.toLowerCase());
    const kind = cleanText(item.kind).toLowerCase();
    if (kind !== "stock" && kind !== "derived") {
      fail(`variables[${index}] (${id}) kind must be "stock" or "derived".`);
    }
    const label = cleanText(item.label).slice(0, LIMITS.labelChars) || id;
    const unit = cleanText(item.unit).slice(0, LIMITS.unitChars) || "units";
    const min = item.bounds?.min === undefined ? (kind === "stock" ? 0 : undefined) : requireFinite(item.bounds.min, `variables[${index}].bounds.min`, { min: -LIMITS.maxAmount, max: LIMITS.maxAmount });
    const max = item.bounds?.max === undefined ? (kind === "stock" ? LIMITS.maxAmount : undefined) : requireFinite(item.bounds.max, `variables[${index}].bounds.max`, { min: -LIMITS.maxAmount, max: LIMITS.maxAmount });
    if (min !== undefined && max !== undefined && min > max) fail(`variables[${index}] (${id}) has bounds.min greater than bounds.max.`);
    const entry = {
      id,
      label,
      kind,
      unit,
      ...(min === undefined ? {} : { min }),
      ...(max === undefined ? {} : { max }),
    };
    let compiled = null;
    if (kind === "stock") {
      entry.initial = requireFinite(item.initial, `variables[${index}].initial`, {
        min: min ?? 0,
        max: max ?? LIMITS.maxAmount,
        fallback: 0,
      });
      if (item.update !== undefined && item.update !== null && cleanText(item.update) !== "") {
        entry.update = cleanText(item.update);
        compiled = compileFormula(entry.update, { label: `variables[${index}] (${id}) update` });
      }
    } else {
      if (item.formula === undefined || item.formula === null || cleanText(item.formula) === "") {
        fail(`variables[${index}] (${id}) is derived and needs a formula.`);
      }
      entry.formula = cleanText(item.formula);
      compiled = compileFormula(entry.formula, { label: `variables[${index}] (${id}) formula` });
    }
    // References are plain data (so the normalized definition stays
    // JSON-serializable for world.json); the formula text itself is compiled
    // when evaluated, never stored as a function on disk.
    entry.references = compiled ? compiled.references : [];
    const addedDate = cleanText(item.addedDate);
    if (addedDate && !/^\d{4}-\d{2}-\d{2}$/.test(addedDate)) fail(`variables[${index}] (${id}) addedDate must be YYYY-MM-DD.`);
    if (addedDate) entry.addedDate = addedDate;
    if (item.addedRound !== undefined && item.addedRound !== null) {
      entry.addedRound = Math.max(0, Math.trunc(requireFinite(item.addedRound, `variables[${index}].addedRound`, { min: 0, max: 1e9 })));
    }
    entry.provenance = cleanText(item.provenance).slice(0, 40) || "scenario";
    return entry;
  });

  const variableIds = new Set(rawVariables.map((variable) => variable.id));
  for (const [index, variable] of rawVariables.entries()) {
    const refs = variable.references ?? [];
    const allowed = new Set([...builtIns, ...variableIds]);
    const unknown = refs.filter((ref) => !allowed.has(ref));
    if (unknown.length) {
      fail(`variables[${index}] (${variable.id}) reads unknown value(s): ${unknown.join(", ")}.`);
    }
  }
  const ordered = orderEconomyVariables(rawVariables);
  // Smoke-test every formula at the definition's starting values before the
  // definition may activate. A formula that cannot compute its first value
  // (a missing value, a literal division by zero) is a load error, not a
  // zero that quietly lies on the first tick.
  const smoke = builtInFormulaContext({ ...definitionBase, variables: ordered });
  for (const variable of ordered) {
    try {
      if (variable.kind === "stock") {
        const initial = variable.initial ?? 0;
        smoke.value = initial;
        smoke[variable.id] = initial;
        if (variable.update) compileFormula(variable.update, { label: `variables (${variable.id}) update` }).evaluate(smoke);
      } else {
        const value = compileFormula(variable.formula, { label: `variables (${variable.id}) formula` }).evaluate(smoke);
        smoke[variable.id] = value;
      }
    } catch (error) {
      fail(`variables (${variable.id}) formula fails at its starting values: ${error instanceof Error ? error.message : String(error)}.`);
    }
  }
  return ordered;
};

// Token types are data-defined recipes for map-bound things: a resource node
// (role "source") or a processing/production building (role "transform"). The
// modern economy adds capacity roles: "office" (housing + GDP/tax base),
// "welfare" (coverage + growth) and "factory" (industrial capacity pooled into
// production lines). A type carries the recipe and optional tracked variables;
// instances carry identity, location, capacity, an optional finite reserve and
// links. Nothing here hard-codes a factory, farm, mine or route.
const TOKEN_FORMULA_KEYS = Object.freeze(["capacity", "reserve", "output", "tick", "value"]);

const normalizeTokenVariables = (value, label) => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail(`${label}.variables must be an array.`);
  if (value.length > LIMITS.tokenVariables) fail(`${label}.variables may not have more than ${LIMITS.tokenVariables} entries.`);
  const seen = new Set(TOKEN_FORMULA_KEYS.map((key) => key.toLowerCase()));
  const rawVariables = value.map((raw, index) => {
    const item = requireRecord(raw, `${label}.variables[${index}]`);
    const id = requireId(item.id, `${label}.variables[${index}].id`);
    if (seen.has(id.toLowerCase())) fail(`${label}.variables has a duplicate or reserved id "${id}".`);
    seen.add(id.toLowerCase());
    const kind = cleanText(item.kind).toLowerCase();
    if (kind !== "stock" && kind !== "derived") fail(`${label}.variables[${index}] (${id}) kind must be "stock" or "derived".`);
    const min = item.bounds?.min === undefined ? (kind === "stock" ? 0 : undefined) : requireFinite(item.bounds.min, `${label}.variables[${index}].bounds.min`, { min: -LIMITS.maxAmount, max: LIMITS.maxAmount });
    const max = item.bounds?.max === undefined ? (kind === "stock" ? LIMITS.maxAmount : undefined) : requireFinite(item.bounds.max, `${label}.variables[${index}].bounds.max`, { min: -LIMITS.maxAmount, max: LIMITS.maxAmount });
    if (min !== undefined && max !== undefined && min > max) fail(`${label}.variables[${index}] (${id}) has bounds.min greater than bounds.max.`);
    const entry = {
      id,
      label: cleanText(item.label).slice(0, LIMITS.labelChars) || id,
      kind,
      unit: cleanText(item.unit).slice(0, LIMITS.unitChars) || "units",
      ...(min === undefined ? {} : { min }),
      ...(max === undefined ? {} : { max }),
    };
    let compiled = null;
    if (kind === "stock") {
      entry.initial = requireFinite(item.initial, `${label}.variables[${index}].initial`, { min: min ?? 0, max: max ?? LIMITS.maxAmount, fallback: 0 });
      if (item.update !== undefined && item.update !== null && cleanText(item.update) !== "") {
        entry.update = cleanText(item.update);
        compiled = compileFormula(entry.update, { label: `${label}.variables[${index}] (${id}) update` });
      }
    } else {
      if (item.formula === undefined || item.formula === null || cleanText(item.formula) === "") fail(`${label}.variables[${index}] (${id}) is derived and needs a formula.`);
      entry.formula = cleanText(item.formula);
      compiled = compileFormula(entry.formula, { label: `${label}.variables[${index}] (${id}) formula` });
    }
    entry.references = compiled ? compiled.references : [];
    return entry;
  });
  const allowed = new Set([...TOKEN_FORMULA_KEYS, ...rawVariables.map((variable) => variable.id)]);
  for (const [index, variable] of rawVariables.entries()) {
    const unknown = (variable.references ?? []).filter((ref) => !allowed.has(ref));
    if (unknown.length) fail(`${label}.variables[${index}] (${variable.id}) reads unknown value(s): ${unknown.join(", ")}.`);
  }
  const ordered = orderEconomyVariables(rawVariables);
  const smoke = { capacity: 1, reserve: 0, output: 0, tick: 0, value: 0 };
  for (const variable of ordered) {
    try {
      if (variable.kind === "stock") {
        const initial = variable.initial ?? 0;
        smoke.value = initial;
        smoke[variable.id] = initial;
        if (variable.update) compileFormula(variable.update, { label: `${label} (${variable.id}) update` }).evaluate(smoke);
      } else {
        smoke[variable.id] = compileFormula(variable.formula, { label: `${label} (${variable.id}) formula` }).evaluate(smoke);
      }
    } catch (error) {
      fail(`${label} (${variable.id}) formula fails at its starting values: ${error instanceof Error ? error.message : String(error)}.`);
    }
  }
  return ordered;
};

const normalizeTokens = (value, { resources, polities, mapFacts }) => {
  if (value === undefined || value === null) return { types: [], instances: [] };
  const record = requireRecord(value, "tokens");
  const resourceIds = new Set(resources.map((resource) => resource.id));
  const polityNames = new Set(polities.map((polity) => polity.polity));
  const rawTypes = record.types === undefined ? [] : record.types;
  if (!Array.isArray(rawTypes)) fail("tokens.types must be an array.");
  if (rawTypes.length > LIMITS.tokenTypes) fail(`tokens.types may not have more than ${LIMITS.tokenTypes} entries.`);
  const seenTypes = new Set();
  const types = rawTypes.map((raw, index) => {
    const item = requireRecord(raw, `tokens.types[${index}]`);
    const id = requireId(item.id, `tokens.types[${index}].id`);
    if (seenTypes.has(id.toLowerCase())) fail(`tokens.types has a duplicate id "${id}".`);
    seenTypes.add(id.toLowerCase());
    const role = cleanText(item.role).toLowerCase() || "transform";
    if (!MODERN_TOKEN_ROLES.includes(role)) {
      fail(`tokens.types[${index}] (${id}) role must be "source", "transform", "office", "welfare" or "factory".`);
    }
    // source/transform produce a tracked resource; office/welfare/factory are
    // capacity roles and normalize to no resource output.
    const producesResource = role === "source" || role === "transform";
    let output = "";
    if (producesResource) {
      output = requireId(item.output, `tokens.types[${index}].output`);
      if (!resourceIds.has(output)) fail(`tokens.types[${index}] (${id}) outputs unknown resource "${output}".`);
    }
    const inputs = [];
    const inputSeen = new Set();
    for (const [inputIndex, rawInput] of (Array.isArray(item.inputs) ? item.inputs : []).entries()) {
      const input = requireRecord(rawInput, `tokens.types[${index}].inputs[${inputIndex}]`);
      const resource = requireId(input.resource, `tokens.types[${index}].inputs[${inputIndex}].resource`);
      if (!resourceIds.has(resource)) fail(`tokens.types[${index}] (${id}) uses unknown input resource "${resource}".`);
      if (inputSeen.has(resource)) fail(`tokens.types[${index}] (${id}) lists input "${resource}" more than once.`);
      inputSeen.add(resource);
      const perCapacity = requireFinite(input.perCapacity, `tokens.types[${index}].inputs[${inputIndex}].perCapacity`, { min: 0, max: LIMITS.maxAmount });
      if (perCapacity > 0) inputs.push({ resource, perCapacity });
    }
    // Optional construction-line recipe (IC-days + materials per capacity).
    // Omitted on legacy token types so their normalized shape stays unchanged.
    const construction = normalizeTokenConstruction(item.construction, {
      role,
      resourceIds,
      label: `tokens.types[${index}]`,
      id,
    });
    return {
      id,
      label: cleanText(item.label).slice(0, LIMITS.labelChars) || id,
      role,
      output,
      outputPerCapacity: producesResource
        ? requireFinite(item.outputPerCapacity, `tokens.types[${index}].outputPerCapacity`, { min: 0, max: LIMITS.maxAmount })
        : 0,
      inputs,
      laborPerCapacity: requireFinite(item.laborPerCapacity, `tokens.types[${index}].laborPerCapacity`, { min: 0, max: LIMITS.maxAmount, fallback: 0 }),
      priority: requireFinite(item.priority, `tokens.types[${index}].priority`, { min: -1e6, max: 1e6, fallback: (index + 1) * 10 }),
      // Optional map/editor icon hint, preserved so map markers and the editor
      // can present a scenario's own site kinds; empty by default.
      markerKind: cleanText(item.markerKind).slice(0, 48),
      // Optional build-site restriction: coastalOnly types may only be built
      // in coastal regions. Normalized to a boolean, default false, so engine
      // code can always read `type.coastalOnly`.
      coastalOnly: requireBoolean(item.coastalOnly, `tokens.types[${index}].coastalOnly`, false),
      ...(construction === undefined ? {} : { construction }),
      // Construction economics: costs in the ledger's money unit, durations in
      // whole monthly ticks. Zero ticks completes at command time.
      buildCost: requireFinite(item.buildCost, `tokens.types[${index}].buildCost`, { min: 0, max: LIMITS.maxMoney, fallback: 0 }),
      buildTicks: Math.trunc(requireFinite(item.buildTicks, `tokens.types[${index}].buildTicks`, { min: 0, max: 120, fallback: 1 })),
      expandCostPerCapacity: requireFinite(item.expandCostPerCapacity, `tokens.types[${index}].expandCostPerCapacity`, { min: 0, max: LIMITS.maxMoney, fallback: 0 }),
      expandTicks: Math.trunc(requireFinite(item.expandTicks, `tokens.types[${index}].expandTicks`, { min: 0, max: 120, fallback: 1 })),
      retoolCost: requireFinite(item.retoolCost, `tokens.types[${index}].retoolCost`, { min: 0, max: LIMITS.maxMoney, fallback: 0 }),
      retoolTicks: Math.trunc(requireFinite(item.retoolTicks, `tokens.types[${index}].retoolTicks`, { min: 0, max: 120, fallback: 1 })),
      variables: normalizeTokenVariables(item.variables, `tokens.types[${index}] (${id})`),
    };
  });
  const typesById = new Map(types.map((type) => [type.id, type]));
  const rawInstances = record.instances === undefined ? [] : record.instances;
  if (!Array.isArray(rawInstances)) fail("tokens.instances must be an array.");
  if (rawInstances.length > LIMITS.tokens) fail(`tokens.instances may not have more than ${LIMITS.tokens} entries.`);
  const seenInstances = new Set();
  const instances = rawInstances.map((raw, index) => {
    const item = requireRecord(raw, `tokens.instances[${index}]`);
    const id = requireId(item.id, `tokens.instances[${index}].id`);
    if (seenInstances.has(id.toLowerCase())) fail(`tokens.instances has a duplicate id "${id}".`);
    seenInstances.add(id.toLowerCase());
    const typeId = requireId(item.type, `tokens.instances[${index}].type`);
    const type = typesById.get(typeId);
    if (!type) fail(`tokens.instances[${index}] (${id}) uses unknown token type "${typeId}".`);
    const region = cleanText(item.region);
    if (!region) fail(`tokens.instances[${index}] (${id}) must name a region.`);
    if (region.length > LIMITS.regionIdChars) fail(`tokens.instances[${index}] (${id}) region id is too long.`);
    if (mapFacts?.regions && !Object.prototype.hasOwnProperty.call(mapFacts.regions, region)) {
      fail(`tokens.instances[${index}] (${id}) is placed on region "${region}", which is not on this map.`);
    }
    const owner = cleanText(item.owner);
    if (owner && !polityNames.has(owner)) fail(`tokens.instances[${index}] (${id}) is owned by unknown polity "${owner}".`);
    const capacity = requireFinite(item.capacity, `tokens.instances[${index}].capacity`, { min: 0, max: LIMITS.maxAmount, fallback: 0 });
    let reserve;
    if (item.reserve !== undefined && item.reserve !== null && item.reserve !== "") {
      if (type.role !== "source") fail(`tokens.instances[${index}] (${id}) declares a reserve, but token type "${typeId}" is not a source.`);
      reserve = requireFinite(item.reserve, `tokens.instances[${index}].reserve`, { min: 0, max: LIMITS.maxAmount });
    }
    const variables = {};
    if (item.variables !== undefined && item.variables !== null) {
      const overrides = requireRecord(item.variables, `tokens.instances[${index}].variables`);
      for (const [key, rawValue] of Object.entries(overrides)) {
        const variable = type.variables.find((candidate) => candidate.id === key);
        if (!variable) fail(`tokens.instances[${index}] (${id}) sets unknown variable "${key}" for type "${typeId}".`);
        if (variable.kind !== "stock") fail(`tokens.instances[${index}] (${id}) may only seed stock variables; "${key}" is derived.`);
        variables[key] = requireFinite(rawValue, `tokens.instances[${index}].variables.${key}`, { min: variable.min ?? -LIMITS.maxAmount, max: variable.max ?? LIMITS.maxAmount });
      }
    }
    const rawLinks = item.links === undefined ? [] : item.links;
    if (!Array.isArray(rawLinks)) fail(`tokens.instances[${index}].links must be an array.`);
    if (rawLinks.length > LIMITS.tokenLinks) fail(`tokens.instances[${index}].links may not have more than ${LIMITS.tokenLinks} entries.`);
    const links = [...new Set(rawLinks.map((rawLink, linkIndex) => requireId(rawLink, `tokens.instances[${index}].links[${linkIndex}]`)))];
    return {
      id,
      type: typeId,
      label: cleanText(item.label).slice(0, LIMITS.labelChars) || type.label,
      owner,
      region,
      capacity,
      ...(reserve === undefined ? {} : { reserve }),
      variables,
      links,
    };
  });
  const instanceIds = new Set(instances.map((instance) => instance.id));
  for (const instance of instances) {
    for (const link of instance.links) {
      if (link === instance.id) fail(`tokens.instances (${instance.id}) cannot link to itself.`);
      if (!instanceIds.has(link)) fail(`tokens.instances (${instance.id}) links to unknown token "${link}".`);
    }
  }
  return { types, instances };
};

export const economyDefinitionFingerprint = (definition) => {
  const normalized = normalizeEconomyDefinition(definition);
  const { variables = [], ...rest } = normalized;
  return {
    id: rest.id,
    mapFingerprint: rest.mapFingerprint,
    resources: rest.resources.map((resource) => resource.id),
  };
};

export const assertEconomyDefinitionMatchesMap = (definition, mapFacts) => {
  if (!mapFacts || !isRecord(mapFacts.regions) || !mapFacts.fingerprint) {
    throw new EconomyDefinitionError("MapFacts are missing or have no fingerprint.");
  }
  if (definition.mapFingerprint && definition.mapFingerprint !== mapFacts.fingerprint) {
    throw new EconomyDefinitionError(
      `Economy definition "${definition.id}" was built for map ${definition.mapFingerprint}, not ${mapFacts.fingerprint}.`,
    );
  }
  for (const regionId of Object.keys(definition.regions ?? {})) {
    if (!Object.prototype.hasOwnProperty.call(mapFacts.regions, regionId)) {
      throw new EconomyDefinitionError(
        `Economy definition "${definition.id}" names region "${regionId}", which is not on map ${mapFacts.fingerprint}.`,
      );
    }
  }
  for (const token of definition.tokens?.instances ?? []) {
    if (!Object.prototype.hasOwnProperty.call(mapFacts.regions, token.region)) {
      throw new EconomyDefinitionError(
        `Economy definition "${definition.id}" places token "${token.id}" on region "${token.region}", which is not on map ${mapFacts.fingerprint}.`,
      );
    }
  }
};

export const normalizeEconomyDefinition = (input, { mapFacts = null } = {}) => {
  const raw = requireRecord(input, "economyDefinition");
  if (raw.version !== undefined && raw.version !== ECONOMY_SCHEMA_VERSION) {
    fail(`Unsupported economy definition version "${raw.version}" (expected ${ECONOMY_SCHEMA_VERSION}).`);
  }
  const id = requireText(raw.id, "economyDefinition.id", 80);
  const mapFingerprint = cleanText(raw.mapFingerprint).slice(0, 160);
  if (mapFacts?.fingerprint && mapFingerprint && mapFingerprint !== mapFacts.fingerprint) {
    fail(`economyDefinition.mapFingerprint "${mapFingerprint}" does not match this map (${mapFacts.fingerprint}).`);
  }
  const resources = normalizeResources(raw.resources);
  const sectors = normalizeSectors(raw.sectors, resources);
  const regions = normalizeRegions(raw.regions, sectors, mapFacts);
  const fiscal = normalizeFiscal(raw.fiscal);
  const polities = normalizePolities(raw.polities, resources, fiscal);
  const tokens = normalizeTokens(raw.tokens, { resources, polities, mapFacts });
  // Optional modern industrial block. Absent -> key omitted so legacy
  // definitions and their JSON stay byte-for-byte unchanged; an explicit null
  // is preserved as null. A malformed block is a load error.
  const modern = raw.modern === undefined
    ? undefined
    : (raw.modern === null ? null : normalizeModernBlock(raw.modern, { resources, polities }));
  const base = {
    version: ECONOMY_SCHEMA_VERSION,
    id,
    label: cleanText(raw.label).slice(0, LIMITS.labelChars) || id,
    mapFingerprint,
    unit: normalizeUnit(raw.unit),
    resources,
    sectors,
    regions,
    polities,
    demand: normalizeDemand(raw.demand, resources),
    labor: {
      participation: requireFinite(raw.labor?.participation, "labor.participation", { min: 0, max: 1, fallback: 0.5 }),
    },
    fiscal,
    trade: normalizeTrade(raw.trade, resources),
    profiles: normalizeProfiles(raw.profiles),
    tokens,
    ...(modern === undefined ? {} : { modern }),
  };
  const variables = raw.variables === undefined
    ? []
    : normalizeVariables(raw.variables, base, mapFacts);
  return { ...base, variables };
};

// The definition a test or a scenario builder hands to the engine is already
// normalized; this keeps a caller from accidentally passing raw JSON.
export const isNormalizedEconomyDefinition = (value) =>
  isRecord(value)
  && value.version === ECONOMY_SCHEMA_VERSION
  && Array.isArray(value.resources)
  && Array.isArray(value.sectors)
  && Array.isArray(value.polities)
  && Array.isArray(value.variables)
  && isRecord(value.tokens)
  && Array.isArray(value.tokens.types)
  && Array.isArray(value.tokens.instances)
  && isRecord(value.regions)
  && isRecord(value.fiscal)
  && isRecord(value.trade)
  && isRecord(value.labor)
  && isRecord(value.profiles)
  && isRecord(value.demand)
  && isRecord(value.unit)
  && (value.modern === undefined || value.modern === null || isRecord(value.modern));

export const describeEconomyDefinition = (definition) => {
  const d = normalizeEconomyDefinition(definition);
  const resources = d.resources.map((resource) => `${resource.id} (${resource.label}, ${resource.unit}${resource.storable ? "" : ", flowing"})`).join("; ");
  const sectors = d.sectors.map((sector) => {
    const inputs = sector.inputs.map((input) => `${input.perCapacity} ${input.resource}`).join(" + ") || "no inputs";
    return `${sector.id}: ${sector.outputPerCapacity} ${sector.output} per capacity from ${inputs}, labour ${sector.laborPerCapacity} per capacity, priority ${sector.priority}`;
  }).join("; ");
  const polities = d.polities.map((polity) => `${polity.polity} (${polity.population} people, treasury ${polity.treasury} ${d.unit.symbol})`).join("; ");
  return `${d.label}: resources [${resources}]; sectors [${sectors}]; polities [${polities}]; ${Object.keys(d.regions).length} endowed region(s).`;
};

export const clampDefinitionAmount = (value, max = LIMITS.maxAmount) => clamp(Number.isFinite(Number(value)) ? Number(value) : 0, 0, max);
