/*! Open Megalomania — fork economy: modern industrial scenario preset builder, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Builds the "Modern Industrial State" scenario preset from MapFacts and
// caller options: five resources (metals, rare_materials, parts, fuel — shown
// as "Oil / Gas" — and the non-storable electricity flow), eight token types
// (office, welfare, factory, power, metal_mine, rare_mine, onshore_rig,
// offshore_rig), map-bound site instances, the equipment catalogue and the
// `modern` block the modern tick reads.
//
// Everything here is pure data: no DOM, no fetch, no file reads, no clock.
// The preset is authored in the normalized definition shape, so it can be
// built and tested before the engine normalizer learns about `modern`; once
// modern normalization is available `normalizeEconomyDefinition` accepts the
// result and is idempotent on it.
//
// Contract: analysis/rulesets/modern-engine-contract.md sections 1.1 and 1.6.
import {
  ECONOMY_SCHEMA_VERSION,
  EconomyDefinitionError,
  ID_PATTERN,
  LIMITS,
  cleanText,
  isFiniteNumber,
  isRecord,
} from "./schema.js";
import { MODERN_EQUIPMENT } from "./modernEquipment.js";

const fail = (message) => {
  throw new EconomyDefinitionError(message);
};

const cloneJson = (value) => JSON.parse(JSON.stringify(value));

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

const requirePositive = (value, label, { max = LIMITS.maxAmount } = {}) => {
  const number = requireFinite(value, label, { min: 0, max });
  if (number <= 0) fail(`${label} must be greater than 0.`);
  return number;
};

// Preset-level defaults (contract 1.6). `population` is only used when a
// polity entry omits it or when polities are derived from the map's owners.
export const MODERN_PRESET_DEFAULTS = Object.freeze({
  id: "modern-industrial-state-v1",
  label: "Modern Industrial State",
  population: 1_000_000,
  treasury: 10_000_000_000,
  debt: 0,
  taxRate: 0.28,
  unit: Object.freeze({ label: "Dollars", symbol: "$" }),
  fiscal: Object.freeze({
    taxBasePerCapita: 1,
    defaultTaxRate: 0.28,
    defaultSpendingPerCapita: 0,
    maxDebtPerCapita: 10000,
    monthlyInterestRate: 0.004,
  }),
  stocks: Object.freeze({
    metals: 200000,
    rare_materials: 20000,
    parts: 30000,
    fuel: 50000,
  }),
  electricityStock: 0,
});

// Contract 1.1 defaults for the `modern` block. `gdpPerPersonByPolity`,
// `initialStockpileByPolity` and `equipment` are filled in by the builder.
export const MODERN_DEFAULTS = Object.freeze({
  peoplePerOfficeCapacity: 50000,
  gdpPerPerson: 20000,
  wageShare: 0.55,
  workersPerIC: 50,
  workDaysPerTick: 30,
  efficiencyStart: 0.5,
  efficiencyGainPerTick: 0.08,
  retoolTicks: 2,
  welfareCoveragePerToken: 250000,
  baseGrowthRate: 0.0005,
  welfareGrowthBonus: 0.001,
  captureDestructionChance: 0.25,
});

export const MODERN_RESOURCES = Object.freeze([
  Object.freeze({ id: "metals", label: "Metals", unit: "t", category: "materials", storable: true }),
  Object.freeze({ id: "rare_materials", label: "Rare materials", unit: "t", category: "materials", storable: true }),
  Object.freeze({ id: "parts", label: "Parts", unit: "t", category: "components", storable: true }),
  Object.freeze({ id: "fuel", label: "Oil / Gas", unit: "t", category: "energy", storable: true }),
  Object.freeze({ id: "electricity", label: "Electricity", unit: "MWh", category: "energy", storable: false }),
]);

const frozenInputs = (pairs) => Object.freeze(pairs.map(([resource, perCapacity]) => Object.freeze({ resource, perCapacity })));

// Construction recipe normalization: IC-days per capacity, materials per
// capacity (same { resource, perCapacity } shape as token inputs) and the
// optional reserve per capacity on source types.
const frozenConstruction = (spec) => Object.freeze({
  icDaysPerCapacity: spec.icDaysPerCapacity,
  inputs: frozenInputs(spec.inputs ?? []),
  ...(spec.reservePerCapacity === undefined ? {} : { reservePerCapacity: spec.reservePerCapacity }),
});

const tokenType = (spec) => Object.freeze({
  ...spec,
  coastalOnly: spec.coastalOnly === true,
  inputs: frozenInputs(spec.inputs ?? []),
  ...(spec.construction ? { construction: frozenConstruction(spec.construction) } : {}),
  variables: Object.freeze([]),
  expandCostPerCapacity: 0,
  expandTicks: 1,
  retoolCost: 0,
  retoolTicks: 1,
});

// Token types are scenario data. `construction` is the construction-line
// recipe (IC-days + materials per capacity, optional reserve per capacity on
// sources); modern play builds sites through it. `buildCost`/`buildTicks` stay
// interim money/time fields for the legacy build/expand/retool commands only.
// `priority` drives the workforce/execution order: power first, then fuel
// (offshore rigs before onshore rigs), metals, rare materials, welfare,
// offices, factories. Office priority is a preset choice (the contract pins
// the others); offices draw only residual workforce. Every token role's
// `inputs` are generic consumption per capacity per tick; offices draw
// electricity alongside welfare, factories and mines. `coastalOnly` marks a
// type buildable only in coastal regions (normalized to a boolean, false by
// default; onshore rigs build anywhere, offshore rigs need a coast).
export const MODERN_TOKEN_TYPES = Object.freeze([
  tokenType({
    id: "office",
    label: "Office / City",
    role: "office",
    output: "",
    outputPerCapacity: 0,
    inputs: [["electricity", 10]],
    laborPerCapacity: 0,
    priority: 60,
    buildCost: 1_000_000_000,
    buildTicks: 12,
    construction: {
      icDaysPerCapacity: 1000,
      inputs: [["metals", 30000], ["rare_materials", 400], ["parts", 2500]],
    },
    markerKind: "office district",
  }),
  tokenType({
    id: "welfare",
    label: "Welfare / Services",
    role: "welfare",
    output: "",
    outputPerCapacity: 0,
    inputs: [["electricity", 30]],
    laborPerCapacity: 500,
    priority: 70,
    buildCost: 1_000_000_000,
    buildTicks: 12,
    construction: {
      icDaysPerCapacity: 1000,
      inputs: [["metals", 12000], ["rare_materials", 700], ["parts", 3000]],
    },
    markerKind: "welfare site",
  }),
  tokenType({
    id: "factory",
    label: "Factory",
    role: "factory",
    output: "",
    outputPerCapacity: 0,
    inputs: [["electricity", 25]],
    laborPerCapacity: 0,
    priority: 40,
    buildCost: 10_000_000,
    buildTicks: 6,
    construction: {
      icDaysPerCapacity: 100,
      inputs: [["metals", 1200], ["rare_materials", 40], ["parts", 100]],
    },
    markerKind: "factory",
  }),
  tokenType({
    id: "power",
    label: "Power Plant",
    role: "transform",
    output: "electricity",
    outputPerCapacity: 1000,
    inputs: [["fuel", 20]],
    laborPerCapacity: 150,
    priority: 100,
    buildCost: 500_000_000,
    buildTicks: 6,
    construction: {
      icDaysPerCapacity: 500,
      inputs: [["metals", 20000], ["rare_materials", 600], ["parts", 3000]],
    },
    markerKind: "power plant",
  }),
  tokenType({
    id: "metal_mine",
    label: "Metal Mine",
    role: "source",
    output: "metals",
    outputPerCapacity: 5000,
    inputs: [["electricity", 50]],
    laborPerCapacity: 200,
    priority: 80,
    buildCost: 300_000_000,
    buildTicks: 6,
    construction: {
      icDaysPerCapacity: 600,
      inputs: [["metals", 10000], ["rare_materials", 200], ["parts", 1500]],
      reservePerCapacity: 300000,
    },
    markerKind: "mine",
  }),
  tokenType({
    id: "rare_mine",
    label: "Rare-materials Mine",
    role: "source",
    output: "rare_materials",
    outputPerCapacity: 500,
    inputs: [["electricity", 60]],
    laborPerCapacity: 200,
    priority: 78,
    buildCost: 400_000_000,
    buildTicks: 6,
    construction: {
      icDaysPerCapacity: 800,
      inputs: [["metals", 8000], ["rare_materials", 300], ["parts", 2000]],
      reservePerCapacity: 60000,
    },
    markerKind: "mine",
  }),
  tokenType({
    id: "onshore_rig",
    label: "Onshore Oil Rig",
    role: "source",
    output: "fuel",
    outputPerCapacity: 5000,
    inputs: [["electricity", 30]],
    laborPerCapacity: 150,
    priority: 82,
    buildCost: 200_000_000,
    buildTicks: 5,
    construction: {
      icDaysPerCapacity: 400,
      inputs: [["metals", 6000], ["rare_materials", 100], ["parts", 1200]],
      reservePerCapacity: 250000,
    },
    markerKind: "oil field",
  }),
  tokenType({
    id: "offshore_rig",
    label: "Offshore Oil Rig",
    role: "source",
    output: "fuel",
    outputPerCapacity: 9000,
    inputs: [["electricity", 40]],
    laborPerCapacity: 200,
    priority: 83,
    coastalOnly: true,
    buildCost: 400_000_000,
    buildTicks: 8,
    construction: {
      icDaysPerCapacity: 700,
      inputs: [["metals", 12000], ["rare_materials", 220], ["parts", 2000]],
      reservePerCapacity: 500000,
    },
    markerKind: "oil field",
  }),
]);

const OPTION_KEYS = new Set(["id", "label", "polities", "sites", "unit", "modern", "equipment", "fiscal"]);

// Numeric `modern` keys: default, and whether the value must be > 0. Rates and
// ratios are bounded to a sane 0..10; counts are bounded by the schema limits.
const MODERN_NUMERIC_FIELDS = Object.freeze({
  peoplePerOfficeCapacity: Object.freeze({ positive: true, max: LIMITS.maxAmount }),
  gdpPerPerson: Object.freeze({ positive: false, max: LIMITS.maxMoney }),
  wageShare: Object.freeze({ positive: false, max: 10 }),
  workersPerIC: Object.freeze({ positive: true, max: LIMITS.maxAmount }),
  workDaysPerTick: Object.freeze({ positive: false, max: LIMITS.maxAmount }),
  efficiencyStart: Object.freeze({ positive: false, max: 10 }),
  efficiencyGainPerTick: Object.freeze({ positive: false, max: 10 }),
  retoolTicks: Object.freeze({ positive: false, max: 120, integer: true }),
  welfareCoveragePerToken: Object.freeze({ positive: false, max: LIMITS.maxAmount }),
  baseGrowthRate: Object.freeze({ positive: false, max: 10 }),
  welfareGrowthBonus: Object.freeze({ positive: false, max: 10 }),
  captureDestructionChance: Object.freeze({ positive: false, max: 1 }),
});

const MODERN_KEYS = new Set([
  ...Object.keys(MODERN_NUMERIC_FIELDS),
  "gdpPerPersonByPolity",
  "initialStockpileByPolity",
  "equipment",
]);

const normalizeUnit = (value) => {
  if (value === undefined || value === null || value === "") return { ...MODERN_PRESET_DEFAULTS.unit };
  if (typeof value === "string") {
    const label = cleanText(value).slice(0, LIMITS.unitChars) || MODERN_PRESET_DEFAULTS.unit.label;
    return { label, symbol: label };
  }
  const record = requireRecord(value, "unit");
  return {
    label: cleanText(record.label).slice(0, LIMITS.unitChars) || MODERN_PRESET_DEFAULTS.unit.label,
    symbol: cleanText(record.symbol).slice(0, 8) || MODERN_PRESET_DEFAULTS.unit.symbol,
  };
};

const normalizeFiscalOptions = (value) => {
  const defaults = MODERN_PRESET_DEFAULTS.fiscal;
  const record = value === undefined || value === null ? {} : requireRecord(value, "fiscal");
  const allowed = new Set(["taxBasePerCapita", "defaultTaxRate", "taxRate", "defaultSpendingPerCapita", "maxDebtPerCapita", "monthlyInterestRate"]);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) fail(`Unknown fiscal option "${key}".`);
  }
  // `taxRate` is accepted as an alias for the normalizer's `defaultTaxRate`.
  const defaultTaxRate = record.defaultTaxRate !== undefined ? record.defaultTaxRate : record.taxRate;
  return {
    taxBasePerCapita: requireFinite(record.taxBasePerCapita, "fiscal.taxBasePerCapita", { min: 0, max: LIMITS.maxAmount, fallback: defaults.taxBasePerCapita }),
    defaultTaxRate: requireFinite(defaultTaxRate, "fiscal.defaultTaxRate", { min: 0, max: 1, fallback: defaults.defaultTaxRate }),
    defaultSpendingPerCapita: requireFinite(record.defaultSpendingPerCapita, "fiscal.defaultSpendingPerCapita", { min: 0, max: LIMITS.maxAmount, fallback: defaults.defaultSpendingPerCapita }),
    maxDebtPerCapita: requireFinite(record.maxDebtPerCapita, "fiscal.maxDebtPerCapita", { min: 0, max: LIMITS.maxAmount, fallback: defaults.maxDebtPerCapita }),
    monthlyInterestRate: requireFinite(record.monthlyInterestRate, "fiscal.monthlyInterestRate", { min: 0, max: 1, fallback: defaults.monthlyInterestRate }),
  };
};

// Validate and normalize the equipment list (default: the embedded design
// catalogue). Equipment ids are referenced by production lines, initial
// stockpiles and the ledger projection, so ids and recipes are checked here as
// well as by the definition normalizer.
const normalizeEquipment = (value, resourceIds) => {
  if (!Array.isArray(value) || value.length === 0) fail("modern.equipment must be a non-empty array.");
  const seen = new Set();
  return value.map((raw, index) => {
    const item = requireRecord(raw, `modern.equipment[${index}]`);
    const id = requireId(item.id, `modern.equipment[${index}].id`);
    if (seen.has(id.toLowerCase())) fail(`modern.equipment has a duplicate id "${id}".`);
    seen.add(id.toLowerCase());
    const label = requireText(item.label, `modern.equipment[${index}].label`, LIMITS.labelChars);
    const category = requireText(item.category, `modern.equipment[${index}].category`, 40);
    const issue = requireText(item.issue, `modern.equipment[${index}].issue`, 120);
    const icDays = requirePositive(item.icDays, `modern.equipment[${index}].icDays`);
    const manpower = requireFinite(item.manpower, `modern.equipment[${index}].manpower`, { min: 0, max: LIMITS.maxAmount });
    const rawInputs = requireRecord(item.inputs, `modern.equipment[${index}].inputs`);
    const inputs = {};
    for (const [resource, rawAmount] of Object.entries(rawInputs)) {
      if (!resourceIds.has(resource)) fail(`modern.equipment[${index}] (${id}) inputs unknown resource "${resource}".`);
      const amount = requireFinite(rawAmount, `modern.equipment[${index}].inputs.${resource}`, { min: 0, max: LIMITS.maxAmount });
      // Match the normalizer: zero inputs are omitted, not stored as keys.
      if (amount > 0) inputs[resource] = amount;
    }
    const outputKind = cleanText(item.outputKind);
    if (outputKind !== "stockpile" && outputKind !== "resource") {
      fail(`modern.equipment[${index}] (${id}) outputKind must be "stockpile" or "resource".`);
    }
    const outputResource = cleanText(item.outputResource);
    if (outputKind === "resource") {
      if (!outputResource || !resourceIds.has(outputResource)) {
        fail(`modern.equipment[${index}] (${id}) outputKind "resource" needs a declared outputResource${outputResource ? ` (got "${outputResource}")` : ""}.`);
      }
    } else if (outputResource) {
      fail(`modern.equipment[${index}] (${id}) may only name outputResource when outputKind is "resource".`);
    }
    const note = cleanText(item.note);
    return {
      id,
      label,
      category,
      issue,
      icDays,
      manpower,
      inputs,
      outputKind,
      ...(outputResource ? { outputResource } : {}),
      ...(note ? { note } : {}),
    };
  });
};

const defaultPolitiesFromMap = (mapFacts) => {
  const owners = new Set();
  for (const region of Object.values(mapFacts.regions)) {
    if (!isRecord(region) || region.isWater === true) continue;
    const owner = cleanText(region.owner);
    if (owner) owners.add(owner);
  }
  if (owners.size === 0) {
    fail("polities must be provided: the map has no owned land regions to derive them from.");
  }
  // Codepoint sort keeps the derived order deterministic in every locale.
  const names = [...owners].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  return names.map((polity) => ({ polity, population: MODERN_PRESET_DEFAULTS.population }));
};

const normalizePolities = (rawList, { taxRateDefault, equipmentIds, resourceIds }) => {
  if (!Array.isArray(rawList) || rawList.length === 0) fail("polities must be a non-empty array.");
  if (rawList.length > LIMITS.polities) fail(`polities may not have more than ${LIMITS.polities} entries.`);
  const seen = new Set();
  const polities = [];
  const gdpPerPersonByPolity = {};
  const initialStockpileByPolity = {};
  rawList.forEach((raw, index) => {
    const item = requireRecord(raw, `polities[${index}]`);
    const polity = requireText(item.polity, `polities[${index}].polity`, LIMITS.polityChars);
    if (seen.has(polity.toLowerCase())) fail(`polities has a duplicate polity "${polity}".`);
    seen.add(polity.toLowerCase());
    const population = requireFinite(item.population, `polities[${index}].population`, {
      min: 1,
      max: LIMITS.maxPopulation,
      fallback: MODERN_PRESET_DEFAULTS.population,
    });
    const treasury = requireFinite(item.treasury, `polities[${index}].treasury`, {
      min: 0,
      max: LIMITS.maxMoney,
      fallback: MODERN_PRESET_DEFAULTS.treasury,
    });
    const debt = requireFinite(item.debt, `polities[${index}].debt`, {
      min: 0,
      max: LIMITS.maxMoney,
      fallback: MODERN_PRESET_DEFAULTS.debt,
    });
    const rawStocks = item.stocks === undefined || item.stocks === null ? {} : requireRecord(item.stocks, `polities[${index}].stocks`);
    for (const key of Object.keys(rawStocks)) {
      if (!resourceIds.has(key)) fail(`polities[${index}].stocks names unknown resource "${key}".`);
    }
    const stocks = {};
    for (const resource of MODERN_RESOURCES) {
      const fallback = resource.storable ? (MODERN_PRESET_DEFAULTS.stocks[resource.id] ?? 0) : MODERN_PRESET_DEFAULTS.electricityStock;
      const amount = requireFinite(rawStocks[resource.id], `polities[${index}].stocks.${resource.id}`, {
        min: 0,
        max: LIMITS.maxAmount,
        fallback,
      });
      if (!resource.storable && amount !== 0) {
        fail(`polities[${index}].stocks.${resource.id}: a flowing resource cannot start with stock.`);
      }
      stocks[resource.id] = amount;
    }
    const taxRate = requireFinite(item.taxRate, `polities[${index}].taxRate`, {
      min: 0,
      max: 1,
      fallback: taxRateDefault,
    });
    if (item.gdpPerPerson !== undefined && item.gdpPerPerson !== null && item.gdpPerPerson !== "") {
      gdpPerPersonByPolity[polity] = requireFinite(item.gdpPerPerson, `polities[${index}].gdpPerPerson`, {
        min: 0,
        max: LIMITS.maxMoney,
      });
    }
    if (item.equipmentStock !== undefined && item.equipmentStock !== null) {
      const rawEquipmentStock = requireRecord(item.equipmentStock, `polities[${index}].equipmentStock`);
      const stockpile = {};
      for (const [equipmentId, rawAmount] of Object.entries(rawEquipmentStock)) {
        if (!equipmentIds.has(equipmentId)) {
          fail(`polities[${index}].equipmentStock names unknown equipment "${equipmentId}".`);
        }
        const amount = requireFinite(rawAmount, `polities[${index}].equipmentStock.${equipmentId}`, {
          min: 0,
          max: LIMITS.maxAmount,
        });
        // Match the normalizer: zero stockpile entries are omitted.
        if (amount > 0) stockpile[equipmentId] = amount;
      }
      if (Object.keys(stockpile).length > 0) initialStockpileByPolity[polity] = stockpile;
    }
    polities.push({
      polity,
      population,
      treasury,
      debt,
      stocks,
      // Modern spending is payroll-driven; the legacy per-capita field stays 0.
      policies: { taxRate, spendingPerCapita: 0 },
    });
  });
  return { polities, gdpPerPersonByPolity, initialStockpileByPolity };
};

const mergeModernOverrides = (rawModern, { polityNames, equipmentIds, gdpPerPersonByPolity, initialStockpileByPolity }) => {
  if (rawModern.gdpPerPersonByPolity !== undefined && rawModern.gdpPerPersonByPolity !== null) {
    const record = requireRecord(rawModern.gdpPerPersonByPolity, "modern.gdpPerPersonByPolity");
    for (const [polity, rawValue] of Object.entries(record)) {
      if (!polityNames.has(polity)) fail(`modern.gdpPerPersonByPolity names unknown polity "${polity}".`);
      gdpPerPersonByPolity[polity] = requireFinite(rawValue, `modern.gdpPerPersonByPolity.${polity}`, {
        min: 0,
        max: LIMITS.maxMoney,
      });
    }
  }
  if (rawModern.initialStockpileByPolity !== undefined && rawModern.initialStockpileByPolity !== null) {
    const record = requireRecord(rawModern.initialStockpileByPolity, "modern.initialStockpileByPolity");
    for (const [polity, rawStockpile] of Object.entries(record)) {
      if (!polityNames.has(polity)) fail(`modern.initialStockpileByPolity names unknown polity "${polity}".`);
      const stockpileRecord = requireRecord(rawStockpile, `modern.initialStockpileByPolity.${polity}`);
      const merged = { ...(initialStockpileByPolity[polity] ?? {}) };
      for (const [equipmentId, rawAmount] of Object.entries(stockpileRecord)) {
        if (!equipmentIds.has(equipmentId)) {
          fail(`modern.initialStockpileByPolity.${polity} names unknown equipment "${equipmentId}".`);
        }
        const amount = requireFinite(rawAmount, `modern.initialStockpileByPolity.${polity}.${equipmentId}`, {
          min: 0,
          max: LIMITS.maxAmount,
        });
        // Match the normalizer: zero stockpile entries are omitted.
        if (amount > 0) merged[equipmentId] = amount;
        else delete merged[equipmentId];
      }
      if (Object.keys(merged).length > 0) initialStockpileByPolity[polity] = merged;
      else delete initialStockpileByPolity[polity];
    }
  }
};

const buildModernNumbers = (rawModern) => {
  const out = {};
  for (const [key, bounds] of Object.entries(MODERN_NUMERIC_FIELDS)) {
    const raw = rawModern[key] === undefined ? MODERN_DEFAULTS[key] : rawModern[key];
    const label = `modern.${key}`;
    const value = bounds.positive
      ? requirePositive(raw, label, { max: bounds.max })
      : requireFinite(raw, label, { min: 0, max: bounds.max });
    // `retoolTicks` is a whole number of ticks, matching the normalizer.
    out[key] = bounds.integer ? Math.trunc(value) : value;
  }
  return out;
};

// Sites become token instances. `owner` omitted means the site follows the
// land (the MapFacts owner of its region at tick time); an explicit owner
// stays with that polity. Auto ids are `site-<type>-<n>` and never collide
// with explicit ids supplied in the same list.
const normalizeSites = (rawSites, { mapFacts, typesById, polityNames }) => {
  if (rawSites === undefined || rawSites === null) return [];
  if (!Array.isArray(rawSites)) fail("sites must be an array.");
  if (rawSites.length > LIMITS.tokens) fail(`sites may not have more than ${LIMITS.tokens} entries.`);

  // First pass: validate records and reserve explicit ids so auto ids skip them.
  const usedIds = new Set();
  rawSites.forEach((raw, index) => {
    const item = requireRecord(raw, `sites[${index}]`);
    const rawId = cleanText(item.id);
    if (rawId) {
      const id = requireId(rawId, `sites[${index}].id`);
      if (usedIds.has(id.toLowerCase())) fail(`sites has a duplicate id "${id}".`);
      usedIds.add(id.toLowerCase());
    }
  });

  const autoCounters = new Map();
  return rawSites.map((raw, index) => {
    const item = raw;
    const typeId = requireId(item.type, `sites[${index}].type`);
    const type = typesById.get(typeId);
    if (!type) {
      fail(`sites[${index}] uses unknown token type "${typeId}" (expected one of ${[...typesById.keys()].join(", ")}).`);
    }
    let id = cleanText(item.id);
    if (id) {
      id = requireId(id, `sites[${index}].id`);
    } else {
      let counter = autoCounters.get(typeId) ?? 0;
      do {
        counter += 1;
        id = `site-${typeId}-${counter}`;
      } while (usedIds.has(id.toLowerCase()));
      autoCounters.set(typeId, counter);
      usedIds.add(id.toLowerCase());
    }
    const region = cleanText(item.region);
    if (!region) fail(`sites[${index}] (${id}) must name a region.`);
    if (region.length > LIMITS.regionIdChars) fail(`sites[${index}] (${id}) region id is too long.`);
    if (!Object.prototype.hasOwnProperty.call(mapFacts.regions, region)) {
      fail(`sites[${index}] (${id}) is placed on region "${region}", which is not on this map.`);
    }
    if (mapFacts.regions[region]?.isWater === true) {
      fail(`sites[${index}] (${id}) cannot be placed on water region "${region}".`);
    }
    const capacity = requireFinite(item.capacity, `sites[${index}].capacity`, { min: 0, max: LIMITS.maxAmount });
    let reserve;
    if (item.reserve !== undefined && item.reserve !== null && item.reserve !== "") {
      if (type.role !== "source") {
        fail(`sites[${index}] (${id}) declares a reserve, but token type "${typeId}" is not a source.`);
      }
      reserve = requireFinite(item.reserve, `sites[${index}].reserve`, { min: 0, max: LIMITS.maxAmount });
    }
    const owner = cleanText(item.owner);
    if (owner && !polityNames.has(owner)) {
      fail(`sites[${index}] (${id}) is owned by unknown polity "${owner}".`);
    }
    const label = cleanText(item.label).slice(0, LIMITS.labelChars) || type.label;
    return {
      id,
      type: typeId,
      label,
      owner,
      region,
      capacity,
      ...(reserve === undefined ? {} : { reserve }),
      variables: {},
      links: [],
    };
  });
};

/**
 * Build the normalized Modern Industrial State economy definition.
 *
 * @param {object} mapFacts MapFacts v1 (`fingerprint` + `regions` keyed by id).
 * @param {object} [options]
 * @param {string} [options.id] Definition id (default "modern-industrial-state-v1").
 * @param {string} [options.label] Definition label.
 * @param {Array<object>} [options.polities] `{ polity, population?, gdpPerPerson?, treasury?, debt?, taxRate?, stocks?, equipmentStock? }`.
 *   Omitted: one polity per land-owning polity on the map, at the default population.
 * @param {Array<object>} [options.sites] `{ id?, type, region, capacity, reserve?, owner?, label? }`.
 * @param {object|string} [options.unit] Money unit (default `{ label: "Dollars", symbol: "$" }`).
 * @param {object} [options.modern] Overrides for the `modern` block (validated; unknown keys rejected).
 * @param {Array<object>} [options.equipment] Override the equipment list (default MODERN_EQUIPMENT).
 * @param {object} [options.fiscal] Overrides for the fiscal defaults (`taxRate` alias for `defaultTaxRate`).
 * @returns {object} A normalized economy definition, including `modern`.
 */
export const buildModernEconomyDefinition = (mapFacts, options = {}) => {
  if (!isRecord(mapFacts)) fail("buildModernEconomyDefinition needs MapFacts (an object with fingerprint and regions).");
  const mapFingerprint = cleanText(mapFacts.fingerprint);
  if (!mapFingerprint) fail("buildModernEconomyDefinition needs MapFacts with a non-empty fingerprint.");
  if (!isRecord(mapFacts.regions)) fail("buildModernEconomyDefinition needs MapFacts.regions (an object keyed by region id).");
  const opts = options === undefined ? {} : requireRecord(options, "options");
  for (const key of Object.keys(opts)) {
    if (!OPTION_KEYS.has(key)) fail(`Unknown modern preset option "${key}".`);
  }

  const rawModern = opts.modern === undefined || opts.modern === null ? {} : requireRecord(opts.modern, "modern");
  for (const key of Object.keys(rawModern)) {
    if (!MODERN_KEYS.has(key)) fail(`Unknown modern option "${key}".`);
  }

  const id = opts.id === undefined ? MODERN_PRESET_DEFAULTS.id : requireText(opts.id, "id", 80);
  const label = cleanText(opts.label).slice(0, LIMITS.labelChars) || MODERN_PRESET_DEFAULTS.label;
  const unit = normalizeUnit(opts.unit);
  const fiscal = normalizeFiscalOptions(opts.fiscal);

  const resources = cloneJson(MODERN_RESOURCES);
  const resourceIds = new Set(resources.map((resource) => resource.id));

  const rawEquipment = opts.equipment !== undefined ? opts.equipment : (rawModern.equipment !== undefined ? rawModern.equipment : MODERN_EQUIPMENT);
  const equipment = normalizeEquipment(rawEquipment, resourceIds);
  const equipmentIds = new Set(equipment.map((item) => item.id));

  const rawPolities = opts.polities === undefined ? defaultPolitiesFromMap(mapFacts) : opts.polities;
  const {
    polities,
    gdpPerPersonByPolity,
    initialStockpileByPolity,
  } = normalizePolities(rawPolities, { taxRateDefault: fiscal.defaultTaxRate, equipmentIds, resourceIds });
  const polityNames = new Set(polities.map((polity) => polity.polity));

  mergeModernOverrides(rawModern, {
    polityNames,
    equipmentIds,
    gdpPerPersonByPolity,
    initialStockpileByPolity,
  });

  const types = cloneJson(MODERN_TOKEN_TYPES);
  const typesById = new Map(types.map((type) => [type.id, type]));
  const instances = normalizeSites(opts.sites, { mapFacts, typesById, polityNames });

  const modern = {
    ...buildModernNumbers(rawModern),
    gdpPerPersonByPolity,
    initialStockpileByPolity,
    equipment,
  };

  return {
    version: ECONOMY_SCHEMA_VERSION,
    id,
    label,
    mapFingerprint,
    unit,
    resources,
    sectors: [],
    regions: {},
    polities,
    demand: { perCapita: Object.fromEntries(resources.map((resource) => [resource.id, 0])) },
    labor: { participation: 1 },
    fiscal,
    trade: {
      enabled: false,
      maxExportShare: 0,
      prices: Object.fromEntries(resources.map((resource) => [resource.id, 1])),
    },
    profiles: {},
    tokens: { types, instances },
    variables: [],
    modern,
  };
};
