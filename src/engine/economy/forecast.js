/*! Open Megalomania — fork engine: deterministic skip-span forecast and commit-once, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// Pure forecast over a whole-month ledger clock: a 30-day period is one tick;
// a multi-month skip loops ticks; leftover days carry to the next skip. The
// calendar dates are only labels — the clock is the deterministic 30-day
// accumulator the fork plan specifies.
//
// `forecastEconomy` never mutates the state or the world and makes no AI call
// (its only supported plan is `engine-only`). `commitEconomyForecast` applies
// an already-forecast state once: retries, held turns, rollbacks and replay
// commit absolute state, so the ledger can never tick twice for one span.
import {
  LEDGER_PLANS,
  MODE_PROFILE_DEFAULTS,
  cleanText,
  isRecord,
  resolveLedgerProfile,
} from "./schema.js";
import { assertEconomyDefinitionMatchesMap, normalizeEconomyDefinition } from "./definitions.js";
import { normalizeEconomyState } from "./state.js";
import { tickEconomy } from "./tick.js";

export const TICK_DAYS = 30;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const dayNumber = (date) => {
  const match = DATE_RE.exec(String(date ?? "").trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = Date.UTC(year, month - 1, day);
  const check = new Date(utc);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return Math.floor(utc / 86400000);
};

const isoFromDay = (day) => new Date(day * 86400000).toISOString().slice(0, 10);

export const validGameDate = (date) => dayNumber(date) !== null;
export const addDays = (date, days) => {
  const base = dayNumber(date);
  if (base === null) throw new Error(`Invalid game date "${date}".`);
  return isoFromDay(base + Math.trunc(days));
};
export const daysBetween = (fromDate, toDate) => {
  const from = dayNumber(fromDate);
  const to = dayNumber(toDate);
  if (from === null) throw new Error(`Invalid game date "${fromDate}".`);
  if (to === null) throw new Error(`Invalid game date "${toDate}".`);
  return to - from;
};

// Whole 30-day ticks completed between two dates, with leftover days carried.
// Tick labels are completion dates within the span; the last is never after
// `toDate`.
export const monthTicksFor = ({ fromDate, toDate, carryDays = 0 }) => {
  const elapsed = daysBetween(fromDate, toDate);
  if (elapsed < 0) throw new Error(`Cannot forecast backward from ${fromDate} to ${toDate}.`);
  const carry = Number.isFinite(Number(carryDays)) ? Math.max(0, Math.min(29, Math.trunc(Number(carryDays)))) : 0;
  const total = carry + elapsed;
  const ticks = Math.floor(total / TICK_DAYS);
  const carryAfter = total % TICK_DAYS;
  const tickDates = [];
  const fromDay = dayNumber(fromDate);
  for (let index = 0; index < ticks; index += 1) {
    tickDates.push(isoFromDay(fromDay + (TICK_DAYS - carry) + TICK_DAYS * index));
  }
  return { elapsedDays: elapsed, carryDaysBefore: carry, carryDaysAfter: carryAfter, ticks, tickDates, nextTickDate: isoFromDay(fromDay + (TICK_DAYS - carry) + TICK_DAYS * ticks) };
};

export const forecastKeyOf = ({ definition, state, fromDate, toDate, mode }) => {
  const plan = monthTicksFor({ fromDate, toDate, carryDays: state.carryDays });
  return [
    definition.id,
    state.ticks,
    cleanText(state.lastTickDate) || "-",
    plan.carryDaysBefore,
    `${fromDate}>${toDate}`,
    plan.ticks,
    plan.carryDaysAfter,
    mode,
  ].join("|").slice(0, 240);
};

// Forecast the period on a copy: no world or state mutation and zero AI calls.
export const forecastEconomy = ({
  definition: definitionInput,
  state: stateInput,
  mapFacts,
  fromDate,
  toDate,
  carryDays = undefined,
  mode = undefined,
  plan = "engine-only",
  commands = [],
  round = null,
} = {}) => {
  if (!LEDGER_PLANS.includes(plan)) {
    throw new Error(`Ledger plan "${plan}" is not supported (M1 supports ${LEDGER_PLANS.join(", ")}).`);
  }
  const definition = normalizeEconomyDefinition(definitionInput);
  assertEconomyDefinitionMatchesMap(definition, mapFacts);
  const base = normalizeEconomyState(stateInput, definition, { startDate: fromDate });
  const profile = resolveLedgerProfile(mode ?? base.lastTick?.mode ?? "constrained", definition);
  const effectiveCarry = carryDays === undefined ? base.carryDays : Math.max(0, Math.min(29, Math.trunc(Number(carryDays) || 0)));
  if (commands !== undefined && commands !== null && !Array.isArray(commands)) throw new Error("Ledger commands must be an array.");
  const clock = monthTicksFor({ fromDate, toDate, carryDays: effectiveCarry });
  const key = [
    definition.id,
    base.ticks,
    cleanText(base.lastTickDate) || "-",
    effectiveCarry,
    `${fromDate}>${toDate}`,
    clock.ticks,
    clock.carryDaysAfter,
    profile.mode,
  ].join("|").slice(0, 240);
  let current = normalizeEconomyState(base, definition);
  const reports = [];
  const events = [];
  for (let index = 0; index < clock.tickDates.length; index += 1) {
    const result = tickEconomy({
      definition,
      state: current,
      mapFacts,
      mode: profile.mode,
      date: clock.tickDates[index],
      commands: index === 0 ? commands ?? [] : [],
      round,
    });
    current = result.state;
    reports.push(result.report);
    events.push(...result.events);
  }
  current = { ...current, carryDays: clock.carryDaysAfter };
  const forecast = {
    key,
    definitionId: definition.id,
    definitionVersion: definition.version,
    plan,
    mode: profile.mode,
    advisory: profile.advisory,
    enforced: profile.enforced,
    fromDate,
    toDate,
    baseTicks: base.ticks,
    baseLastTickDate: base.lastTickDate,
    baseCarryDays: effectiveCarry,
    baseLastCommittedKey: base.lastCommittedKey,
    carryDaysAfter: clock.carryDaysAfter,
    ticks: clock.tickDates.length,
    tickDates: clock.tickDates,
    nextTickDate: clock.nextTickDate,
    round: round === null || round === undefined ? null : round,
    unit: definition.unit,
    events,
    reports,
    state: current,
  };
  return { state: current, forecast, events, reports };
};

// Commit a forecast exactly once. The state saved is absolute (the forecasted
// ledger, never a delta): a held turn or Intervene replay can apply it again
// safely. Re-committing the same forecast is a no-op; a forecast whose base no
// longer matches the current ledger is stale and throws, so a retry must
// re-forecast from the restored state.
export const commitEconomyForecast = ({ state: stateInput, definition: definitionInput, forecast } = {}) => {
  const definition = normalizeEconomyDefinition(definitionInput);
  const base = normalizeEconomyState(stateInput, definition);
  if (!isRecord(forecast) || !isRecord(forecast.state) || !forecast.key) {
    throw new Error("commitEconomyForecast needs the object returned by forecastEconomy.");
  }
  if (forecast.definitionId !== definition.id) {
    throw new Error(`Forecast belongs to definition "${forecast.definitionId}", not "${definition.id}".`);
  }
  if (forecast.state.definitionId !== definition.id) {
    throw new Error("Forecast state does not belong to this economy definition.");
  }
  if (!LEDGER_PLANS.includes(forecast.plan)) throw new Error(`Forecast plan "${forecast.plan}" is not supported.`);
  if (base.lastCommittedKey && base.lastCommittedKey === forecast.key) {
    return { state: base, events: [], reports: forecast.reports ?? [], committed: false, alreadyCommitted: true };
  }
  if (
    base.ticks !== forecast.baseTicks
    || base.lastTickDate !== forecast.baseLastTickDate
    || base.carryDays !== forecast.baseCarryDays
  ) {
    throw new Error("Economy forecast is stale: the ledger has advanced since it was computed. Re-forecast from the current state.");
  }
  const next = normalizeEconomyState(forecast.state, definition);
  if (next.ticks !== base.ticks + forecast.ticks) {
    throw new Error("Economy forecast state does not match the span it claims.");
  }
  if (next.carryDays !== forecast.carryDaysAfter) {
    throw new Error("Economy forecast carry does not match the span it claims.");
  }
  const committed = { ...next, carryDays: forecast.carryDaysAfter, lastCommittedKey: forecast.key };
  return {
    state: committed,
    events: forecast.events ?? [],
    reports: forecast.reports ?? [],
    committed: true,
    alreadyCommitted: false,
  };
};

// Convenience: forecast + commit in one pure call for tests and engine-only
// callers that do not need to inspect the intermediate forecast first.
export const advanceEconomy = (options = {}) => {
  const { forecast, reports } = forecastEconomy(options);
  const committed = commitEconomyForecast({ state: options.state, definition: options.definition, forecast });
  return { ...committed, forecast, reports, events: committed.events ?? [] };
};

export const defaultModeProfile = (mode) => MODE_PROFILE_DEFAULTS[mode] ?? null;
