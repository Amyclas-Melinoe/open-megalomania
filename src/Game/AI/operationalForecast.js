/*! Open Megalomania - Stage 4: the engine resolves the period's land operations before the story is asked for. AGPL-3.0-or-later; see LICENSE. */
// Forecast-before-story for fronts-off operational worlds (analysis/stage4-contracts.md).
//
// One deterministic function runs the whole engine side of a period, with ZERO
// AI calls and no Date.now/Math.random:
//
//   1. planOperationalStaff  - every non-player polity's orders, war declarations
//                              and raises for the period (operationalStaff.js).
//   2. resolveOperationalTurn - movement, contact, combat, capture, control and
//                              supply over the elapsed days (operationalTurn.js).
//   3. buildOperationalReport - the structured report the prompt is given.
//
// simulateTimelineJump calls it BEFORE the model request and puts the result in
// the prompt; applySimulationResult calls the same function on the same base
// world for the span actually applied (the exact span on a normal skip), so an
// engine-only skip and an AI-driven skip from the same start state resolve the
// same period identically. Nothing here mutates its inputs.

import { operationalSkipAvailable, resolveOperationalTurn } from "../../runtime/operationalTurn.js";
import { planOperationalStaff } from "../../runtime/operationalStaff.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { buildOperationalReport } from "./operationalPrompt.js";

// Stable identity of one forecast: the campaign round, the span and its length.
export const operationalForecastKey = ({ campaignId = "", round = 0, fromDate = "", toDate = "", elapsedDays = 0 } = {}) =>
  `${campaignId}|${Number(round) || 0}|${fromDate}|${toDate}|${Math.max(0, Number(elapsedDays) || 0)}`;

const list = (value) => (Array.isArray(value) ? value : []);

// Run the engine side of the period. Returns null when the world has no
// operational land phase or no time passes (a Scene resolving a moment).
export const planOperationalForecast = ({
  world,
  game = null,
  campaignId = "",
  fromDate = "",
  toDate = "",
  date = "",
  elapsedDays = 0,
  round = 0,
} = {}) => {
  if (!operationalSkipAvailable(world)) return null;
  const days = Math.max(0, Number(elapsedDays) || 0);
  if (!(days > 0)) return null;
  const player = String(game?.country ?? "").replace(/\s+/g, " ").trim();
  const roundInt = Math.max(0, Math.trunc(Number(round) || 0));
  // One canonical base for both the prompt forecast and the apply: the same
  // normalised world the old post-impact operational phase used to receive.
  const sourceWorld = normalizeWorldState(world);
  // The same seed the operational phase has always used, so a given base world
  // and span roll the same contacts whether a model answers or not.
  const seed = `${campaignId || game?.gameId || ""}|${roundInt}|${fromDate}`;

  const staff = planOperationalStaff(sourceWorld, {
    player,
    gameDate: fromDate,
    round: roundInt,
    elapsedDays: days,
    fromDate,
    toDate,
    seed,
  });
  const planned = staff?.world && typeof staff.world === "object" ? staff.world : sourceWorld;

  const resolved = resolveOperationalTurn(planned, {
    elapsedDays: days,
    fromDate,
    toDate,
    date: date || toDate || fromDate,
    round: roundInt,
    seed,
  });
  const resolvedWorld = resolved?.world && typeof resolved.world === "object" ? resolved.world : planned;
  const events = list(resolved?.events);
  let report = null;
  try {
    report = buildOperationalReport(resolvedWorld, { player });
  } catch {
    report = null;
  }

  return {
    key: operationalForecastKey({ campaignId, round: roundInt, fromDate, toDate, elapsedDays: days }),
    world: resolvedWorld,
    events,
    report,
    fromDate,
    toDate,
    date: date || toDate || fromDate,
    elapsedDays: days,
    round: roundInt,
    player,
    seed,
    staff: {
      orders: list(staff?.orders),
      wars: list(staff?.wars),
      raises: list(staff?.raises),
      notes: list(staff?.notes),
    },
  };
};
