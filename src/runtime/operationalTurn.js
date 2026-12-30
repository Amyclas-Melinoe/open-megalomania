/*! Open Megalomania — fork: one skip's operational land + supply phase, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// The pure orchestration between the two Stage 1/2 rule modules. Combat runs
// first with the readiness the formations brought into the skip; the supply
// tick then pays upkeep and moves readiness for the next skip. The application
// layer calls this once per skip (AI-driven or engine-only) and commits the
// returned world once.
//
// Pure: no React, no gameState, no I/O. Events are already canonical timeline
// entries ({id,date,title,description,source:"engine",kind:"engine",tags,...}).
import { resolveOperationalLand } from "./unitCombat.js";
import { advanceSupply } from "./supply.js";
import { cancelIneffectiveCaptureJobs } from "./siteCapture.js";

// Clamp a skip's effective length, falling back to the calendar distance when
// the caller knows only the dates. 4 x 6 h therefore equals 1 day.
export const operationalElapsedDays = ({ elapsedDays = null, fromDate = "", toDate = "", fallbackDays = null } = {}) => {
  const given = Number(elapsedDays);
  if (Number.isFinite(given)) return Math.max(0, given);
  const fallback = Number(fallbackDays);
  if (Number.isFinite(fallback)) return Math.max(0, fallback);
  return 0;
};

// Whether an operational skip has anything to resolve. Used by the engine-only
// skip path (Tiny Planet has no economy definition, so its skips are still
// legal) and by tests.
export const operationalSkipAvailable = (world) => Boolean(
  world
  && typeof world === "object"
  && (Array.isArray(world.units) || (world.keySettlements && Object.keys(world.keySettlements).length > 0)),
);

export const resolveOperationalTurn = (world, {
  elapsedDays = 0,
  fromDate = "",
  toDate = "",
  date = "",
  round = 0,
  seed = "",
} = {}) => {
  const days = Math.max(0, Number(elapsedDays) || 0);
  const stampDate = String(date || toDate || fromDate || "");
  const base = world && typeof world === "object" ? world : {};
  if (days <= 0) {
    // No time passed: still return the canonical shape so callers can append
    // events without special-casing (nothing moves or fights at zero elapsed).
    return { world: base, events: [], reports: { combat: [], supply: [] }, controlChanges: [], regionChanges: [] };
  }
  const combat = resolveOperationalLand(base, {
    elapsedDays: days,
    fromDate,
    toDate,
    date: stampDate,
    round,
    seed: seed || `${fromDate || ""}|${toDate || ""}|${round}`,
  });
  const afterCombat = combat?.world && typeof combat.world === "object" ? combat.world : base;
  const supply = advanceSupply(afterCombat, {
    elapsedDays: days,
    fromDate,
    toDate,
    date: stampDate,
    round,
  });
  const afterSupplyRaw = supply?.world && typeof supply.world === "object" ? supply.world : afterCombat;
  // Stage 3: supply may push a formation below 60% readiness; a combat-
  // ineffective formation cannot keep capturing, so its job and order are
  // cancelled after the tick with one coalesced event.
  const ineffective = cancelIneffectiveCaptureJobs(afterSupplyRaw, { date: stampDate, round });
  const afterSupply = ineffective?.world && typeof ineffective.world === "object" ? ineffective.world : afterSupplyRaw;
  const events = [
    ...(Array.isArray(combat?.events) ? combat.events : []),
    ...(Array.isArray(supply?.events) ? supply.events : []),
    ...(Array.isArray(ineffective?.events) ? ineffective.events : []),
  ].filter((event) => event && typeof event === "object" && event.title);
  return {
    world: afterSupply,
    events,
    controlChanges: Array.isArray(combat?.controlChanges) ? combat.controlChanges : [],
    regionChanges: Array.isArray(combat?.regionChanges) ? combat.regionChanges : [],
    reports: {
      combat: combat?.reports ?? [],
      supply: supply?.reports ?? [],
      cancelledCaptures: ineffective?.cancelled ?? [],
    },
  };
};
