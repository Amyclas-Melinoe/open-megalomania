/*! Open Megalomania — fork: time-skip ledger turn adapters, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// The thin seam between the game's time-skip pipeline (gameplay.js) and the
// engine-owned economy ledger (src/engine/economy/). Everything here is native:
// MapFacts, forecast, brief and commit make zero AI calls. Nothing in this
// module mutates a world it is given; forecasts carry absolute state and a
// commit is keyed by forecast.key so a retry, held turn, rollback or Intervene
// replay can never tick the ledger twice for one span.
import { buildMapFacts } from "../../engine/map/mapFacts.js";
import {
  commitWorldLedger,
  forecastWorldLedger,
  ledgerBriefForWorld,
  normalizeWorldRules,
} from "../../engine/economy/integrate.js";
import { summarizeLedgerForecast } from "../../engine/economy/summary.js";
import { normalizeEventEntry } from "../../runtime/gameState.js";
import { getActiveEconomy } from "../../runtime/gameFeatures.js";
import { syncEconomySiteMarkers } from "../../runtime/economySiteSync.js";
import { reconcileControlRights } from "../../engine/economy/controlRights.js";

const ACTIVE_LEDGER_MODES = Object.freeze(["shadow", "constrained", "abundant"]);
const MAX_LEDGER_PROMPT_CHARS = 2400;

const cleanText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const finiteRound = (value) => {
  if (value === null || value === undefined || value === "") return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.trunc(number)) : undefined;
};

// A small per-world cache: a skip builds MapFacts once and both its forecast and
// any bounded re-forecast for an early stop reuse it. WeakMap so nothing keeps a
// world (or the parsed map) alive after the turn releases it. Never put these
// facts on the world, in a held turn or on disk.
const mapFactsCache = new WeakMap();

// Build MapFacts from the map the game renders (the GeoJSON FeatureCollection)
// and the normalized world (projection, region types, ownership overrides,
// markers, built-in map id). `loadRegions` may be a reader function (such as
// gameplay.js's createRenderedRegionsReader) or the FeatureCollection itself.
// Returns { mapFacts, regions } or null on failure or an empty map. Never
// throws for I/O / map problems, so a broken map can never cost an AI skip.
export const buildTurnMapFacts = async (world, loadRegions, { signal } = {}) => {
  if (!world || typeof world !== "object") return null;
  if (signal?.aborted) return null;
  const cached = mapFactsCache.get(world);
  if (cached) return cached;
  let regions = null;
  try {
    regions = typeof loadRegions === "function" ? await loadRegions() : loadRegions;
  } catch {
    return null;
  }
  if (signal?.aborted) return null;
  if (!regions || typeof regions !== "object" || !Array.isArray(regions.features) || regions.features.length === 0) {
    return null;
  }
  try {
    const mapFacts = buildMapFacts({ regions, world });
    if (!mapFacts || !mapFacts.fingerprint || !Array.isArray(mapFacts.regionIds) || mapFacts.regionIds.length === 0) {
      return null;
    }
    const built = { mapFacts, regions };
    mapFactsCache.set(world, built);
    return built;
  } catch {
    return null;
  }
};

// The ledger settings this game plays with, from the active Economy feature, or
// from explicit { mode, plan } for tests / a turn whose mode was stamped when it
// was forecast. "off" resolves to narrative; a game with no definition never
// runs the ledger regardless of mode.
export const ledgerTurnSettings = (settings = null) => {
  if (settings && typeof settings === "object") {
    const rawMode = cleanText(settings.mode).toLowerCase();
    const mode = ACTIVE_LEDGER_MODES.includes(rawMode) ? rawMode : "narrative";
    return { mode, plan: "engine-only", enabled: mode !== "narrative" };
  }
  try {
    const active = getActiveEconomy();
    const rawMode = cleanText(active?.mode).toLowerCase();
    const mode = ACTIVE_LEDGER_MODES.includes(rawMode) ? rawMode : "narrative";
    return { mode, plan: "engine-only", enabled: mode !== "narrative" };
  } catch {
    return { mode: "narrative", plan: "engine-only", enabled: false };
  }
};

export const ledgerTurnMode = (settings = null) => ledgerTurnSettings(settings).mode;

// Forecast the ledger for a skip span. Returns null when the ledger is off, the
// world has no economy definition, no MapFacts were built, or dates are missing.
// Otherwise returns { forecast, events, brief, mapFacts, mode, fromDate, toDate,
// round } without touching `world`.
export const forecastLedgerForSkip = ({
  world = null,
  game = null,
  fromDate = "",
  toDate = "",
  mode = undefined,
  plan = undefined,
  mapFacts = null,
  round = null,
} = {}) => {
  if (!world || !world.economyDefinition) return null;
  if (!mapFacts || typeof mapFacts !== "object") return null;
  const settings = ledgerTurnSettings(mode !== undefined || plan !== undefined ? { mode, plan } : null);
  if (!settings.enabled) return null;
  const from = cleanText(fromDate) || cleanText(game?.gameDate);
  const to = cleanText(toDate);
  if (!from || !to) return null;
  const rules = normalizeWorldRules({ economy: { mode: settings.mode, plan: settings.plan } });
  // Stamp the requested mode on a copy for the call: the engine gates on the
  // world's rules, and the feature may have changed since the last tick. The
  // original world keeps its own rules until the turn commits.
  const forecastResult = forecastWorldLedger({ ...world, worldRules: rules }, {
    mapFacts,
    fromDate: from,
    toDate: to,
    round: finiteRound(round),
    mode: settings.mode,
    plan: settings.plan,
  });
  if (!forecastResult || !forecastResult.forecast) return null;
  const player = cleanText(game?.country);
  const brief = ledgerBriefForWorld({
    ...world,
    worldRules: rules,
    economyDefinition: world.economyDefinition,
    economy: forecastResult.state,
  }, { player, focusPolity: player, maxChars: MAX_LEDGER_PROMPT_CHARS });
  return {
    forecast: forecastResult.forecast,
    events: Array.isArray(forecastResult.events) ? forecastResult.events : [],
    brief,
    mapFacts,
    mode: forecastResult.mode,
    fromDate: from,
    toDate: to,
    round: finiteRound(round),
  };
};

// Forecast decision for the turn being applied: reuse the skip's forecast only
// when it covers the span the turn actually takes (an auto-jump may stop short
// of the date it asked for, and Intervene closes a round on its last kept
// event); otherwise re-forecast deterministically for the actual span. Returns
// null when the ledger is off or cannot be forecast with what was handed in.
export const ledgerForecastForTurn = ({
  world = null,
  game = null,
  fromDate = "",
  toDate = "",
  forecast = null,
  mode = undefined,
  plan = undefined,
  mapFacts = null,
  round = null,
} = {}) => {
  if (!world || !world.economyDefinition) return null;
  const attached = forecast && typeof forecast === "object" && forecast.key && forecast.state ? forecast : null;
  const requestedMode = mode !== undefined ? mode : attached?.mode;
  const settings = ledgerTurnSettings(
    requestedMode !== undefined || plan !== undefined || attached?.plan
      ? { mode: requestedMode, plan: plan ?? attached?.plan }
      : null,
  );
  if (!settings.enabled) return null;
  const from = cleanText(fromDate) || cleanText(game?.gameDate);
  const to = cleanText(toDate) || cleanText(game?.gameDate);
  if (!from || !to) return null;
  if (attached
    && cleanText(attached.fromDate) === from
    && cleanText(attached.toDate) === to
    && cleanText(attached.mode) === settings.mode) {
    return {
      forecast: attached,
      events: Array.isArray(attached.events) ? attached.events : [],
      mode: settings.mode,
      plan: settings.plan,
      reused: true,
    };
  }
  if (!mapFacts) return null;
  const reforecast = forecastLedgerForSkip({
    world,
    game,
    fromDate: from,
    toDate: to,
    mode: settings.mode,
    plan: settings.plan,
    mapFacts,
    round,
  });
  if (!reforecast) return null;
  return {
    forecast: reforecast.forecast,
    events: reforecast.events,
    mode: reforecast.mode,
    plan: settings.plan,
    reused: false,
  };
};

// Stage 3 control rights: reconcile the economy with the world's operational
// controllers (captured key settlements/sites/regions move tokens and
// population) and then make the bound map markers follow token owner/controller.
// Pure and idempotent: a second call on the result records the same applied
// state and moves nothing. `date`/`round` are accepted for the call site's
// symmetry; the transfers are state-driven.
export const reconcileControlRightsForTurn = (world, { date = "", round = 0 } = {}) => {
  const reconciled = reconcileControlRights(world, { date, round });
  return syncEconomySiteMarkers(reconciled);
};

// Commit an already-forecast ledger state once. Thin wrapper around
// commitWorldLedger; the forecast is absolute state keyed by forecast.key, so
// a repeat commit is a no-op with no new events and a stale base throws /stale/.
// MapFacts are not needed for a commit that matches its base; pass them only if
// the caller has them.
//
// Stage 3 (§10.3): after the absolute ledger state is committed, the economy's
// control rights are reconciled against the world's controllers before the
// bound markers are synced. The forecast was taken from the pre-capture base,
// so its tokens/population still reflect the old holders; the reconciliation
// after the commit is what moves them to the new controllers and its result is
// not overwritten by a later commit. Idempotent: gameplay may call
// `reconcileControlRightsForTurn` again after this commit (e.g. after
// `reconcileCommittedEconomySites`) with no further change.
export const commitLedgerForTurn = (world, forecast, { mapFacts = null, date = "", round = 0, reconcileControl = true } = {}) => {
  if (!forecast) return { world, events: [], reports: [], committed: false, alreadyCommitted: false };
  const committed = commitWorldLedger(world, forecast, mapFacts ? { mapFacts } : {});
  const withControlRights = reconcileControl
    ? reconcileControlRights(committed.world, { date, round })
    : committed.world;
  return {
    // War-economy fork (§3.5): after a ledger advance, captured/occupied/
    // demolished/destroyed sites update the map: bound markers follow their
    // token's owner and a missing token marks its marker destroyed. A world
    // with no economy state (or no bound markers) comes back unchanged.
    world: syncEconomySiteMarkers(withControlRights),
    events: committed.events,
    reports: committed.reports,
    committed: committed.committed,
    alreadyCommitted: committed.alreadyCommitted,
  };
};

// Is this an engine ledger event (as opposed to one the model wrote)?
// Source "economy"/"engine", the engine id shape, or the explicit marker.
export const isEngineEconomyEvent = (event) => {
  if (!event || typeof event !== "object") return false;
  const source = cleanText(event.source).toLowerCase();
  if (source === "economy" || source === "engine") return true;
  if (event.economy === true || cleanText(event.kind).toLowerCase() === "engine") return true;
  return /^engine-econ-\d{8}-\d{2}$/.test(cleanText(event.id));
};

// Map native engine events to the canonical timeline event shape
// normalizeEventEntry accepts and saves. `source: "economy"` keeps the engine
// receipt fields (code, polity, resource, sector, amount, round) that
// gameState's normalizer preserves for engine-sourced events; tags carry
// [Economy] so the timeline's filter chips see them; the engine id
// (engine-econ-YYYYMMDD-NN) is kept so a re-apply cannot mint a second identity
// for the same tick's event. Malformed entries (no title or description) and
// duplicate ids are dropped. Deterministic order: date, then input order.
export const engineEventsForTimeline = (events, { round } = {}) => {
  const source = Array.isArray(events) ? events : Array.isArray(events?.events) ? events.events : [];
  const overrideRound = finiteRound(round);
  const seen = new Set();
  const rows = [];
  source.forEach((event, index) => {
    if (!event || typeof event !== "object") return;
    const date = cleanText(event.date);
    const title = cleanText(event.title) || (cleanText(event.description) ? "Ledger event" : "");
    if (!title) return;
    const compactDate = date.replace(/[^0-9]/g, "") || "00000000";
    const id = cleanText(event.id) || `engine-econ-${compactDate}-${String(index + 1).padStart(2, "0")}`;
    if (seen.has(id)) return;
    seen.add(id);
    const eventRound = overrideRound ?? finiteRound(event.round);
    const mapped = {
      id,
      date,
      title,
      description: cleanText(event.description) || title,
      source: "economy",
      kind: "engine",
      importance: cleanText(event.importance) === "major" ? "major" : "minor",
      notable: event.notable === true,
      playerRelated: event.playerRelated === true,
      tags: ["Economy"],
      ...(cleanText(event.code) ? { code: event.code } : {}),
      ...(cleanText(event.polity) ? { polity: event.polity } : {}),
      ...(cleanText(event.resource) ? { resource: event.resource } : {}),
      ...(cleanText(event.sector) ? { sector: event.sector } : {}),
      ...(Number.isFinite(Number(event.amount)) && event.amount !== null && event.amount !== "" ? { amount: Number(event.amount) } : {}),
      ...(eventRound === undefined ? {} : { round: eventRound }),
    };
    const normalized = normalizeEventEntry(mapped, index);
    if (!normalized) return;
    rows.push({ event: normalized, index });
  });
  rows.sort((left, right) => {
    const a = left.event.date || "";
    const b = right.event.date || "";
    return a < b ? -1 : a > b ? 1 : left.index - right.index;
  });
  return rows.map((row) => row.event);
};

// The bounded live prompt block for a skip or advisor. The engine brief already
// opens with its own [Ledger Brief — engine-owned; ...] heading and the
// engine-authority sentence, so only a missing heading is added; long hand-made
// briefs are cut at a line boundary.
export const buildLedgerPromptBlock = (brief, { maxChars = MAX_LEDGER_PROMPT_CHARS } = {}) => {
  const text = String(brief ?? "").trim();
  if (!text) return "";
  const cap = Math.max(240, Math.min(4000, Number(maxChars) || MAX_LEDGER_PROMPT_CHARS));
  const headed = text.startsWith("[Ledger Brief") ? text : `[Ledger Brief]\n${text}`;
  if (headed.length <= cap) return headed;
  const cut = headed.slice(0, cap - 1);
  const line = cut.lastIndexOf("\n");
  return `${(line > cap * 0.6 ? cut.slice(0, line) : cut).trimEnd()}…`;
};

// Everything an engine-only skip needs, pure and testable: the forecast for the
// span, the canonical engine events, and the minimal result payload the shared
// canonical turn commit reads. Null when the ledger is off or cannot forecast.
// No AI call, no world mutation.
export const prepareEngineOnlyTurn = ({
  world = null,
  game = null,
  fromDate = "",
  toDate = "",
  turnMode = "jump",
  economyMode = undefined,
  plan = undefined,
  mapFacts = null,
  round = null,
  requestedDays = 0,
} = {}) => {
  const prepared = forecastLedgerForSkip({
    world,
    game,
    fromDate,
    toDate,
    mode: economyMode,
    plan,
    mapFacts,
    round,
  });
  if (!prepared) return null;
  const timelineEvents = engineEventsForTimeline(prepared.events, { round: finiteRound(round) ?? finiteRound(game?.round) });
  return {
    ...prepared,
    timelineEvents,
    result: {
      clearActions: false,
      events: timelineEvents,
      filedEvents: [],
      frontsForetold: false,
      frontsGiven: [],
      generation: { source: "engine", fallbackReason: "" },
      hiddenEvents: [],
      holdOnPlayerFailures: false,
      mode: turnMode,
      requestedDays,
      stopDate: toDate,
      summary: summarizeLedgerForecast(prepared.forecast),
      boardProvisionalEventIds: [],
      economyForecast: prepared.forecast,
      economyMode: prepared.mode,
    },
  };
};
