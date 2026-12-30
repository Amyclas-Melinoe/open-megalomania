/*! Open Megalomania — the player's AI command settings © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run the tests: node --test src/runtime/playerCommand.test.js
//
// `world.playerCommand` holds what the player has told the AI-assisted parts
// of their government, once and for all (the standing directive) and what they
// have delegated to the time skip (`delegation`). It is the sibling of
// `world.playerGoals` (runtime/playerGoal.js): plain data on the world, so it
// rolls back with a turn and survives a save.
//
// The directive is a direction, never an order: the time skip and the Actions
// panel's strategic command read it, and a manual order always wins. The
// delegation switches are opt-in; with none of them set the AI does nothing
// for the player's own formations, raises or wars.
//
// Import-free: the rules run on plain data, tested under bare node. gameState.js
// imports normalizePlayerCommand from here, so this module must not import
// anything back (no gameState.js, no other runtime module).

export const PLAYER_COMMAND_MAX_CHARS = 600;

const DELEGATION_KEYS = ["troops", "replaceManual", "raising", "war", "construction"];

const asText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

const defaultDelegation = () => ({
  troops: false,
  replaceManual: false,
  raising: false,
  war: false,
  construction: false,
});

// A fresh copy of the defaults; frozen so a caller cannot edit the shared object.
export const DEFAULT_PLAYER_COMMAND = Object.freeze({
  directive: "",
  delegation: Object.freeze(defaultDelegation()),
  updatedAt: "",
  updatedRound: 0,
});

// The delegation switches, always booleans. "Replace my manual orders" only
// means anything while the AI may order the player's un-ordered formations, so
// it is off whenever `troops` is off (contract 3.1).
export const normalizeDelegation = (value) => {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const troops = source.troops === true;
  return {
    troops,
    replaceManual: troops && source.replaceManual === true,
    raising: source.raising === true,
    war: source.war === true,
    construction: source.construction === true,
  };
};

// A playerCommand reading, from anything (missing, malformed, older save).
// The directive is capped at PLAYER_COMMAND_MAX_CHARS; every switch is a
// boolean; a round that is not a positive number reads as 0.
export const normalizePlayerCommand = (value) => {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const round = Number(source.updatedRound);
  return {
    directive: asText(source.directive).slice(0, PLAYER_COMMAND_MAX_CHARS),
    delegation: normalizeDelegation(source.delegation),
    updatedAt: asText(source.updatedAt).slice(0, 64),
    updatedRound: Number.isFinite(round) && round > 0 ? Math.round(round) : 0,
  };
};

// The player's AI command settings on a world, defaults when absent (older
// saves have no playerCommand at all).
export const playerCommandOf = (world) => normalizePlayerCommand(world?.playerCommand);

// What the time skip's delegation reads: the five switches as booleans.
export const delegationOf = (world) => playerCommandOf(world).delegation;

// The world with its playerCommand patched. `patch` may carry `directive` (a
// string) and/or a partial `delegation` (only the switches named are changed).
// `{ date, round }` stamp when it changed; omitted fields keep the old stamp.
// The world is never mutated, and a non-object world becomes `{ playerCommand }`.
export const withPlayerCommand = (world, patch, { date = "", round = 0 } = {}) => {
  const base = world && typeof world === "object" && !Array.isArray(world) ? world : {};
  const current = normalizePlayerCommand(base.playerCommand);
  const change = patch && typeof patch === "object" && !Array.isArray(patch) ? patch : {};
  const delegationPatch = change.delegation && typeof change.delegation === "object" && !Array.isArray(change.delegation)
    ? change.delegation
    : {};
  const merged = { ...current.delegation };
  for (const key of DELEGATION_KEYS) {
    if (typeof delegationPatch[key] === "boolean") merged[key] = delegationPatch[key];
  }
  const nextDelegation = normalizeDelegation(merged);
  const nextDirective = Object.prototype.hasOwnProperty.call(change, "directive")
    ? asText(change.directive).slice(0, PLAYER_COMMAND_MAX_CHARS)
    : current.directive;
  const dateText = asText(date).slice(0, 64);
  const roundNumber = Number(round);
  const next = {
    directive: nextDirective,
    delegation: nextDelegation,
    updatedAt: dateText || current.updatedAt,
    updatedRound: Number.isFinite(roundNumber) && roundNumber > 0 ? Math.round(roundNumber) : current.updatedRound,
  };
  return { ...base, playerCommand: normalizePlayerCommand(next) };
};
