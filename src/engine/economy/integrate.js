/*! Open Megalomania — fork engine: thin world adapters for the ledger, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// The boundary between the pure economy core and the game's world:
//   world.worldRules.economy = { mode, plan }  — the mode in force
//   world.economyDefinition                   — scenario-owned static definition
//   world.economy                             — engine-owned mutable ledger state
// These adapters never mutate their input; they return new world objects and
// native engine events separately so the turn layer can commit the ledger once
// with the rest of the world and append the events through the canonical log.
import {
  ECONOMY_SCHEMA_VERSION,
  LEDGER_ACTIVE_MODES,
  LEDGER_MODES,
  LEDGER_PLAN_DEFAULT,
  LEDGER_PLANS,
  WORLD_RULES_VERSION,
  cleanText,
  isRecord,
} from "./schema.js";
import {
  assertEconomyDefinitionMatchesMap,
  isNormalizedEconomyDefinition,
  normalizeEconomyDefinition,
} from "./definitions.js";
import { addRuntimeVariable, createEconomyState, normalizeEconomyState } from "./state.js";
import { forecastEconomy } from "./forecast.js";
import { commitEconomyForecast } from "./forecast.js";
import { buildLedgerBrief, projectLedger } from "./summary.js";
import { controlRightsSummary } from "./controlRights.js";

export const WORLD_RULES_ECONOMY_DEFAULTS = Object.freeze({
  mode: "constrained",
  plan: LEDGER_PLAN_DEFAULT,
});

// Normalized rules in force. A missing block means the default active ledger
// (constrained/engine-only) when a definition exists; a game with no definition
// never runs the ledger regardless of mode.
export const normalizeWorldRules = (value) => {
  const raw = isRecord(value) ? value : {};
  const economyRaw = isRecord(raw.economy) ? raw.economy : isRecord(raw.ledger) ? raw.ledger : {};
  const modeRaw = cleanText(economyRaw.mode).toLowerCase();
  const mode = LEDGER_MODES.includes(modeRaw) ? modeRaw : WORLD_RULES_ECONOMY_DEFAULTS.mode;
  const planRaw = cleanText(economyRaw.plan).toLowerCase();
  const plan = LEDGER_PLANS.includes(planRaw) ? planRaw : WORLD_RULES_ECONOMY_DEFAULTS.plan;
  return {
    schemaVersion: WORLD_RULES_VERSION,
    economy: { mode, plan },
  };
};

const normalizeDefinitionSoft = (raw) => {
  if (!raw || !isRecord(raw)) return null;
  if (isNormalizedEconomyDefinition(raw)) {
    // The normalized shape is already plain JSON; validate formulas / bounds
    // lightly only when cheap. Adapters normalize strictly when the ledger runs.
    return raw;
  }
  try {
    return normalizeEconomyDefinition(raw);
  } catch {
    return null;
  }
};

// Used inside normalizeWorldState: never throws, drops malformed definitions or
// a state that does not belong to the definition, and always returns the rules.
export const normalizeWorldLedgerFields = (world) => {
  const worldRules = normalizeWorldRules(world?.worldRules);
  const economyDefinition = normalizeDefinitionSoft(world?.economyDefinition);
  let economy = null;
  if (economyDefinition && world?.economy && isRecord(world.economy)) {
    try {
      economy = normalizeEconomyState(world.economy, economyDefinition);
    } catch {
      economy = null;
    }
  }
  return { worldRules, economyDefinition, economy };
};

export const ledgerModeForWorld = (world) => normalizeWorldRules(world?.worldRules).economy.mode;

export const ledgerIsActive = (world) => LEDGER_ACTIVE_MODES.includes(ledgerModeForWorld(world))
  && Boolean(world?.economyDefinition) && isRecord(world.economyDefinition);

// Strictly resolve the definition and current state, creating the initial state
// if the campaign has a definition but has never ticked.
export const ensureWorldLedger = (world, { mapFacts = null, startDate = "" } = {}) => {
  if (!world?.economyDefinition) return null;
  const definition = normalizeEconomyDefinition(world.economyDefinition, mapFacts ? { mapFacts } : {});
  if (mapFacts) assertEconomyDefinitionMatchesMap(definition, mapFacts);
  const state = world.economy
    ? normalizeEconomyState(world.economy, definition, { startDate })
    : createEconomyState(definition, { startDate });
  return { definition, state };
};

export const forecastWorldLedger = (world, {
  mapFacts,
  fromDate,
  toDate,
  commands = [],
  round = null,
  mode = null,
  plan = null,
} = {}) => {
  if (!ledgerIsActive(world)) return null;
  const rules = normalizeWorldRules(world.worldRules);
  const requestedMode = mode ?? rules.economy.mode;
  if (!LEDGER_ACTIVE_MODES.includes(requestedMode)) return null;
  const { definition, state } = ensureWorldLedger(world, { mapFacts, startDate: fromDate });
  const result = forecastEconomy({
    definition,
    state,
    mapFacts,
    fromDate,
    toDate,
    carryDays: state.carryDays,
    mode: requestedMode,
    plan: plan ?? rules.economy.plan,
    commands,
    round,
  });
  return { ...result, definition, baseState: state, mode: requestedMode };
};

// Commit the already-forecast ledger state once. The base is world.economy if
// present, otherwise the initial state the forecast was computed from. Events
// are returned, not stored on the world; the turn layer appends them through
// the canonical event log.
export const commitWorldLedger = (world, forecast, { mapFacts = null } = {}) => {
  if (!forecast) throw new Error("commitWorldLedger needs a forecast.");
  const definition = normalizeEconomyDefinition(world.economyDefinition, mapFacts ? { mapFacts } : {});
  const baseState = world.economy
    ? normalizeEconomyState(world.economy, definition, { startDate: forecast.fromDate })
    : createEconomyState(definition, { startDate: forecast.fromDate });
  const result = commitEconomyForecast({ state: baseState, definition, forecast });
  return {
    world: {
      ...world,
      // Stamp the rules actually used for this advance, so the save is
      // self-describing for replay even if the player's feature choice moves.
      worldRules: normalizeWorldRules({
        economy: {
          mode: forecast.mode ?? normalizeWorldRules(world.worldRules).economy.mode,
          plan: forecast.plan ?? normalizeWorldRules(world.worldRules).economy.plan,
        },
      }),
      economyDefinition: definition,
      economy: result.state,
    },
    events: result.events,
    reports: result.reports,
    committed: result.committed,
    alreadyCommitted: result.alreadyCommitted,
  };
};

export const advanceWorldLedger = (world, options = {}) => {
  const forecastResult = forecastWorldLedger(world, options);
  if (!forecastResult) return { active: false, world, events: [], reports: [], forecast: null };
  const committed = commitWorldLedger(world, forecastResult.forecast, { mapFacts: options.mapFacts });
  return {
    active: true,
    world: committed.world,
    events: committed.events,
    reports: committed.reports,
    forecast: forecastResult.forecast,
    committed: committed.committed,
    alreadyCommitted: committed.alreadyCommitted,
  };
};

export const ledgerBriefForWorld = (world, { player = "", focusPolity = "", maxChars = undefined } = {}) => {
  if (!world?.economyDefinition) return "";
  const rules = normalizeWorldRules(world.worldRules);
  if (!LEDGER_ACTIVE_MODES.includes(rules.economy.mode)) return "";
  let definition;
  try {
    definition = normalizeEconomyDefinition(world.economyDefinition);
  } catch {
    return "";
  }
  let state = null;
  if (world.economy) {
    try {
      state = normalizeEconomyState(world.economy, definition);
    } catch {
      state = null;
    }
  }
  return buildLedgerBrief({
    definition,
    state,
    mode: rules.economy.mode,
    player,
    focusPolity: focusPolity || player,
    controlRights: controlRightsSummary(world),
    ...(maxChars === undefined ? {} : { maxChars }),
  });
};

export const ledgerProjectionForWorld = (world, { player = "", focusPolity = "" } = {}) => {
  const rules = normalizeWorldRules(world?.worldRules);
  return projectLedger({
    definition: world?.economyDefinition ?? null,
    state: world?.economy ?? null,
    mode: rules.economy.mode,
    player,
    focusPolity: focusPolity || player,
    controlRights: controlRightsSummary(world),
  });
};

// Mid-game addition of a tracked variable (M1 extensibility). Returns a new
// world; the planner / player confirms before this is written.
export const addWorldLedgerVariable = (world, variable, { date = "", round = null, mapFacts = null } = {}) => {
  if (!world?.economyDefinition) throw new Error("This game has no economy definition to extend.");
  const definition = normalizeEconomyDefinition(world.economyDefinition, mapFacts ? { mapFacts } : {});
  const state = world.economy
    ? normalizeEconomyState(world.economy, definition, { startDate: date })
    : createEconomyState(definition, { startDate: date });
  const result = addRuntimeVariable(definition, state, variable, { date, round, mapFacts });
  return {
    world: {
      ...world,
      worldRules: normalizeWorldRules(world.worldRules),
      economyDefinition: result.definition,
      economy: result.state,
    },
    definition: result.definition,
    state: result.state,
  };
};

export const ECONOMY_INTEGRATION = Object.freeze({
  definitionVersion: ECONOMY_SCHEMA_VERSION,
});
