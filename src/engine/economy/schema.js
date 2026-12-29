/*! Open Megalomania — fork engine: hard-economy schema, limits and shared helpers, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// Pure, Node-testable constants for the fork's engine-owned resource ledger.
// No DOM, no fetch, no AI, no wall-clock time, no ambient randomness.
//
// The ledger is definition-driven: resource ids, sector recipes, polity names,
// region endowments and variable ids all come from the scenario definition.
// Nothing in this directory names a country, a resource or a region.

export const ECONOMY_SCHEMA_VERSION = 1;
export const ECONOMY_STATE_VERSION = 1;
export const WORLD_RULES_VERSION = 1;

// `narrative` keeps upstream Open Historia behaviour: no ledger tick. The three
// ledger modes share one computation and one state shape; only enforcement and
// explicit sandbox modifiers differ (section 2 of the fork plan).
export const LEDGER_MODES = Object.freeze(["narrative", "shadow", "constrained", "abundant"]);
export const LEDGER_ACTIVE_MODES = Object.freeze(["shadow", "constrained", "abundant"]);
export const LEDGER_PLANS = Object.freeze(["engine-only"]);
export const LEDGER_PLAN_DEFAULT = "engine-only";
export const LEDGER_MODE_DEFAULT = "constrained";

// The sentence every prompt carrying ledger numbers must include.
export const LEDGER_ENGINE_PHRASE = "These quantities are computed by the engine; narrate them, do not alter them.";

export const LIMITS = Object.freeze({
  resources: 32,
  sectors: 32,
  tokenTypes: 32,
  tokens: 512,
  tokenVariables: 16,
  tokenLinks: 16,
  polities: 96,
  regions: 200000,
  variables: 32,
  commands: 32,
  formulaChars: 240,
  formulaTokens: 128,
  formulaDepth: 24,
  history: 60,
  bottlenecksPerPolity: 12,
  eventsPerTick: 6,
  briefChars: 2200,
  labelChars: 80,
  unitChars: 24,
  regionIdChars: 160,
  polityChars: 120,
  maxAmount: 1e12,
  maxMoney: 1e12,
  maxPopulation: 1e11,
});

export const MONEY_DECIMALS = 2;
export const QUANTITY_DECIMALS = 6;

export const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,47}$/;

// A malformed scenario economy definition is a load error, never silently
// patched into a different set of numbers.
export class EconomyDefinitionError extends Error {
  constructor(message) {
    super(message);
    this.name = "EconomyDefinitionError";
  }
}

export const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
export const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
export const cleanText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// Round half away from zero on a scaled integer, with a tiny epsilon so values
// such as 1.005 cannot slip a cent through binary floating point.
export const roundTo = (value, places) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  const factor = 10 ** places;
  return Math.round((number + Math.sign(number) * Number.EPSILON) * factor) / factor;
};
export const roundMoney = (value) => roundTo(value, MONEY_DECIMALS);
export const roundQty = (value) => roundTo(value, QUANTITY_DECIMALS);

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Mode defaults are data: a scenario may override the numeric modifiers and
// the two sandbox switches under definition.profiles[mode]. The advisory /
// enforced split itself belongs to the mode, not to a scenario knob.
export const MODE_PROFILE_DEFAULTS = Object.freeze({
  shadow: Object.freeze({
    outputMultiplier: 1,
    inputRequirementMultiplier: 1,
    laborRequirementMultiplier: 1,
    treasurySubsidy: false,
    shortageImmunity: false,
  }),
  constrained: Object.freeze({
    outputMultiplier: 1,
    inputRequirementMultiplier: 1,
    laborRequirementMultiplier: 1,
    treasurySubsidy: false,
    shortageImmunity: false,
  }),
  abundant: Object.freeze({
    outputMultiplier: 1.25,
    inputRequirementMultiplier: 0.5,
    laborRequirementMultiplier: 0.5,
    treasurySubsidy: true,
    shortageImmunity: true,
  }),
});

export const MODE_PROFILE_NUMBER_KEYS = Object.freeze([
  "outputMultiplier",
  "inputRequirementMultiplier",
  "laborRequirementMultiplier",
]);
export const MODE_PROFILE_FLAG_KEYS = Object.freeze(["treasurySubsidy", "shortageImmunity"]);

export const normalizeModeProfileOverride = (value) => {
  if (!isRecord(value)) return {};
  const out = {};
  for (const key of MODE_PROFILE_NUMBER_KEYS) {
    if (value[key] === undefined || value[key] === null || value[key] === "") continue;
    const number = Number(value[key]);
    if (!Number.isFinite(number)) continue;
    out[key] = clamp(number, 0, 10);
  }
  for (const key of MODE_PROFILE_FLAG_KEYS) {
    if (typeof value[key] === "boolean") out[key] = value[key];
  }
  return out;
};

export const resolveLedgerProfile = (mode, definition = null) => {
  const name = String(mode ?? "").trim().toLowerCase();
  if (!LEDGER_ACTIVE_MODES.includes(name)) {
    throw new Error(`Ledger mode "${mode}" is not an active ledger mode.`);
  }
  const defaults = MODE_PROFILE_DEFAULTS[name];
  const overrides = normalizeModeProfileOverride(definition?.profiles?.[name]);
  const profile = { ...defaults, ...overrides };
  return {
    mode: name,
    advisory: name === "shadow",
    enforced: name !== "shadow",
    ...profile,
  };
};

export const profileSummary = (profile) => ({
  advisory: profile.advisory,
  enforced: profile.enforced,
  outputMultiplier: profile.outputMultiplier,
  inputRequirementMultiplier: profile.inputRequirementMultiplier,
  laborRequirementMultiplier: profile.laborRequirementMultiplier,
  treasurySubsidy: profile.treasurySubsidy,
  shortageImmunity: profile.shortageImmunity,
});
