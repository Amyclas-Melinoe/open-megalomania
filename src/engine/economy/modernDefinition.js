/*! Open Megalomania — fork engine: modern industrial economy definition block, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Normalizes and validates the optional `definition.modern` block: the
// constants of the modern industrial economy (offices, welfare, factories,
// production lines and the equipment catalogue). Pure JSON in, pure JSON out,
// idempotent under normalization; no UI, network or storage imports.
import {
  EconomyDefinitionError,
  ID_PATTERN,
  LIMITS,
  cleanText,
  isFiniteNumber,
  isRecord,
} from "./schema.js";

const fail = (message) => {
  throw new EconomyDefinitionError(message);
};

const requireRecord = (value, label) => {
  if (!isRecord(value)) fail(`${label} must be an object.`);
  return value;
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

const requirePositive = (value, label, { max = LIMITS.maxAmount, fallback } = {}) => {
  if ((value === undefined || value === null || value === "") && fallback !== undefined) return fallback;
  if (!isFiniteNumber(value)) fail(`${label} must be a finite number.`);
  if (!(value > 0)) fail(`${label} must be greater than 0.`);
  if (value > max) fail(`${label} must be between 0 and ${max}.`);
  return value;
};

// Token roles understood by the shared token system. `source` and `transform`
// produce a tracked resource; `office`, `welfare` and `factory` are modern
// capacity roles whose output is GDP/housing, coverage and IC/day respectively.
export const MODERN_TOKEN_ROLES = Object.freeze(["source", "transform", "office", "welfare", "factory"]);

// Documented defaults from the modern engine contract (section 1.1). Every
// default applies when the corresponding key is omitted from `definition.modern`.
export const MODERN_DEFAULTS = Object.freeze({
  peoplePerOfficeCapacity: 50000,
  gdpPerPerson: 20000,
  gdpPerPersonByPolity: Object.freeze({}),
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
  initialStockpileByPolity: Object.freeze({}),
  equipment: Object.freeze([]),
});

// Rates and ratios must stay inside sane bounds; an out-of-range number is a
// load error rather than a silent clamp that would make the numbers lie.
const RATE_MAX = 10;

const normalizeEquipment = (rawEquipment, resourceIds) => {
  if (rawEquipment === undefined || rawEquipment === null) return [];
  if (!Array.isArray(rawEquipment)) fail("modern.equipment must be an array.");
  const seen = new Set();
  return rawEquipment.map((raw, index) => {
    const label = `modern.equipment[${index}]`;
    const item = requireRecord(raw, label);
    const id = requireId(item.id, `${label}.id`);
    if (seen.has(id.toLowerCase())) fail(`modern.equipment has a duplicate id "${id}".`);
    seen.add(id.toLowerCase());

    const icDays = requirePositive(item.icDays, `${label}.icDays`, { max: LIMITS.maxAmount });
    const manpower = requireFinite(item.manpower, `${label}.manpower`, { min: 0, max: LIMITS.maxAmount, fallback: 0 });

    const inputs = {};
    if (item.inputs !== undefined && item.inputs !== null) {
      const rawInputs = requireRecord(item.inputs, `${label}.inputs`);
      for (const [rawResource, rawAmount] of Object.entries(rawInputs)) {
        const resourceId = cleanText(rawResource);
        if (!resourceIds.has(resourceId)) fail(`${label} (${id}) inputs unknown resource "${rawResource}".`);
        const amount = requireFinite(rawAmount, `${label}.inputs.${resourceId}`, { min: 0, max: LIMITS.maxAmount });
        if (amount > 0) inputs[resourceId] = amount;
      }
    }

    const outputKind = cleanText(item.outputKind).toLowerCase() || "stockpile";
    if (outputKind !== "stockpile" && outputKind !== "resource") {
      fail(`${label} (${id}) outputKind must be "stockpile" or "resource".`);
    }
    let outputResource;
    if (outputKind === "resource") {
      outputResource = requireId(item.outputResource, `${label}.outputResource`);
      if (!resourceIds.has(outputResource)) fail(`${label} (${id}) outputs unknown resource "${outputResource}".`);
    } else if (cleanText(item.outputResource)) {
      fail(`${label} (${id}) may only set outputResource when outputKind is "resource".`);
    }

    return {
      id,
      label: cleanText(item.label).slice(0, LIMITS.labelChars) || id,
      category: cleanText(item.category).slice(0, 40) || "general",
      issue: cleanText(item.issue).slice(0, 120) || "1 unit",
      icDays,
      manpower,
      inputs,
      outputKind,
      ...(outputResource === undefined ? {} : { outputResource }),
    };
  });
};

const normalizePolityMap = (value, label, polityNames) => {
  if (value === undefined || value === null) return {};
  const record = requireRecord(value, label);
  const out = {};
  for (const [rawPolity, rawValue] of Object.entries(record)) {
    const polity = cleanText(rawPolity);
    if (!polityNames.has(polity)) fail(`${label} names unknown polity "${rawPolity}".`);
    out[polity] = requireFinite(rawValue, `${label}.${polity}`, { min: 0, max: LIMITS.maxMoney });
  }
  return out;
};

// Optional construction recipe on a token type (spec section 3). Omitted means
// the type is not buildable through construction lines; legacy token types
// without the block normalize unchanged. `inputs` must name declared
// resources; zero/negative per-capacity entries are dropped and duplicate
// resources are rejected. `reservePerCapacity` is allowed only on sources.
export const normalizeTokenConstruction = (value, { role = "", resourceIds = new Set(), label = "tokens.types", id = "" } = {}) => {
  if (value === undefined || value === null) return undefined;
  const record = requireRecord(value, `${label}.construction`);
  const icDaysPerCapacity = requirePositive(record.icDaysPerCapacity, `${label}.construction.icDaysPerCapacity`, { max: LIMITS.maxAmount });
  const rawInputs = record.inputs === undefined || record.inputs === null ? [] : record.inputs;
  if (!Array.isArray(rawInputs)) fail(`${label}.construction.inputs must be an array.`);
  if (rawInputs.length > LIMITS.resources) fail(`${label}.construction.inputs may not have more than ${LIMITS.resources} entries.`);
  const seen = new Set();
  const inputs = [];
  for (const [index, rawInput] of rawInputs.entries()) {
    const input = requireRecord(rawInput, `${label}.construction.inputs[${index}]`);
    const resource = requireId(input.resource, `${label}.construction.inputs[${index}].resource`);
    if (!resourceIds.has(resource)) {
      fail(`${label} (${id}) construction uses unknown input resource "${input.resource}".`);
    }
    if (seen.has(resource)) fail(`${label} (${id}) construction lists input "${resource}" more than once.`);
    seen.add(resource);
    if (!isFiniteNumber(input.perCapacity)) fail(`${label}.construction.inputs[${index}].perCapacity must be a finite number.`);
    if (input.perCapacity > LIMITS.maxAmount) fail(`${label}.construction.inputs[${index}].perCapacity must be between 0 and ${LIMITS.maxAmount}.`);
    if (input.perCapacity > 0) inputs.push({ resource, perCapacity: input.perCapacity });
  }
  let reservePerCapacity;
  if (record.reservePerCapacity !== undefined && record.reservePerCapacity !== null && record.reservePerCapacity !== "") {
    if (role !== "source") {
      fail(`${label} (${id}) construction.reservePerCapacity is only allowed on source token types.`);
    }
    reservePerCapacity = requireFinite(record.reservePerCapacity, `${label}.construction.reservePerCapacity`, { min: 0, max: LIMITS.maxAmount });
  }
  return {
    icDaysPerCapacity,
    inputs,
    ...(reservePerCapacity === undefined ? {} : { reservePerCapacity }),
  };
};

const normalizeInitialStockpile = (value, polityNames, equipmentIds) => {
  if (value === undefined || value === null) return {};
  const record = requireRecord(value, "modern.initialStockpileByPolity");
  const out = {};
  for (const [rawPolity, rawStockpile] of Object.entries(record)) {
    const polity = cleanText(rawPolity);
    if (!polityNames.has(polity)) fail(`modern.initialStockpileByPolity names unknown polity "${rawPolity}".`);
    const stockpile = requireRecord(rawStockpile, `modern.initialStockpileByPolity.${polity}`);
    const clean = {};
    for (const [rawEquipment, rawAmount] of Object.entries(stockpile)) {
      const equipmentId = cleanText(rawEquipment);
      if (!equipmentIds.has(equipmentId)) {
        fail(`modern.initialStockpileByPolity.${polity} names unknown equipment "${rawEquipment}".`);
      }
      const amount = requireFinite(rawAmount, `modern.initialStockpileByPolity.${polity}.${equipmentId}`, { min: 0, max: LIMITS.maxAmount });
      if (amount > 0) clean[equipmentId] = amount;
    }
    if (Object.keys(clean).length > 0) out[polity] = clean;
  }
  return out;
};

// Validate and normalize the modern block against the definition it belongs
// to. `resources` and `polities` are the already-normalized definition arrays.
export const normalizeModernBlock = (value, { resources = [], polities = [] } = {}) => {
  const record = requireRecord(value, "modern");
  const resourceIds = new Set(resources.map((resource) => resource.id));
  const polityNames = new Set(polities.map((polity) => polity.polity));

  const equipment = normalizeEquipment(record.equipment, resourceIds);
  const equipmentIds = new Set(equipment.map((item) => item.id));

  const peoplePerOfficeCapacity = requirePositive(record.peoplePerOfficeCapacity, "modern.peoplePerOfficeCapacity", {
    max: LIMITS.maxAmount,
    fallback: MODERN_DEFAULTS.peoplePerOfficeCapacity,
  });
  const gdpPerPerson = requireFinite(record.gdpPerPerson, "modern.gdpPerPerson", {
    min: 0,
    max: LIMITS.maxMoney,
    fallback: MODERN_DEFAULTS.gdpPerPerson,
  });
  const gdpPerPersonByPolity = normalizePolityMap(record.gdpPerPersonByPolity, "modern.gdpPerPersonByPolity", polityNames);
  const wageShare = requireFinite(record.wageShare, "modern.wageShare", {
    min: 0,
    max: RATE_MAX,
    fallback: MODERN_DEFAULTS.wageShare,
  });
  const workersPerIC = requirePositive(record.workersPerIC, "modern.workersPerIC", {
    max: LIMITS.maxAmount,
    fallback: MODERN_DEFAULTS.workersPerIC,
  });
  const workDaysPerTick = requireFinite(record.workDaysPerTick, "modern.workDaysPerTick", {
    min: 0,
    max: LIMITS.maxAmount,
    fallback: MODERN_DEFAULTS.workDaysPerTick,
  });
  const efficiencyStart = requireFinite(record.efficiencyStart, "modern.efficiencyStart", {
    min: 0,
    max: RATE_MAX,
    fallback: MODERN_DEFAULTS.efficiencyStart,
  });
  const efficiencyGainPerTick = requireFinite(record.efficiencyGainPerTick, "modern.efficiencyGainPerTick", {
    min: 0,
    max: RATE_MAX,
    fallback: MODERN_DEFAULTS.efficiencyGainPerTick,
  });
  const retoolTicks = Math.trunc(requireFinite(record.retoolTicks, "modern.retoolTicks", {
    min: 0,
    max: 120,
    fallback: MODERN_DEFAULTS.retoolTicks,
  }));
  const welfareCoveragePerToken = requireFinite(record.welfareCoveragePerToken, "modern.welfareCoveragePerToken", {
    min: 0,
    max: LIMITS.maxAmount,
    fallback: MODERN_DEFAULTS.welfareCoveragePerToken,
  });
  const baseGrowthRate = requireFinite(record.baseGrowthRate, "modern.baseGrowthRate", {
    min: 0,
    max: RATE_MAX,
    fallback: MODERN_DEFAULTS.baseGrowthRate,
  });
  const welfareGrowthBonus = requireFinite(record.welfareGrowthBonus, "modern.welfareGrowthBonus", {
    min: 0,
    max: RATE_MAX,
    fallback: MODERN_DEFAULTS.welfareGrowthBonus,
  });
  // Probability (0..1) that a building is destroyed when its region is
  // captured or newly occupied; read by the modern tick's deterministic roll.
  const captureDestructionChance = requireFinite(record.captureDestructionChance, "modern.captureDestructionChance", {
    min: 0,
    max: 1,
    fallback: MODERN_DEFAULTS.captureDestructionChance,
  });
  const initialStockpileByPolity = normalizeInitialStockpile(record.initialStockpileByPolity, polityNames, equipmentIds);

  return {
    peoplePerOfficeCapacity,
    gdpPerPerson,
    gdpPerPersonByPolity,
    wageShare,
    workersPerIC,
    workDaysPerTick,
    efficiencyStart,
    efficiencyGainPerTick,
    retoolTicks,
    welfareCoveragePerToken,
    baseGrowthRate,
    welfareGrowthBonus,
    captureDestructionChance,
    initialStockpileByPolity,
    equipment,
  };
};

// The per-polity annual money-per-person rate used by GDP and payroll.
export const gdpPerPersonFor = (modern, polity) => (
  modern.gdpPerPersonByPolity && Object.prototype.hasOwnProperty.call(modern.gdpPerPersonByPolity, polity)
    ? modern.gdpPerPersonByPolity[polity]
    : modern.gdpPerPerson
);

export const buildModernEquipmentIndex = (modern) => new Map((modern?.equipment ?? []).map((item) => [item.id, item]));
