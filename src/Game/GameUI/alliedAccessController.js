/*! Open Megalomania — fork: allied logistics-access controller (browser), 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Browser-side glue between the Allied access panel (AlliedAccessPanel.jsx) and
// the pure rules in runtime/logisticsAccess.js. It follows the same write path
// as the units controller and the supply drawer's raise form:
//
//   1. read the canonical world (mutateWorldState in runtime/gameState.js reads
//      world.json inside the page's canonical write queue),
//   2. apply `grantLogisticsAccess` / `revokeLogisticsAccess` from the pure
//      module — the rules are never re-implemented here,
//   3. persist the new world through the same `writeWorldState` that every
//      other player order uses (mutateWorldState returns null when the rule
//      refused, so nothing is written),
//   4. emit to local subscribers. The world write also dispatches
//      `oh:world-updated`, so the units controller's snapshot, the map store
//      and the Supply drawer refresh themselves; no extra refresh path exists.
//
// The player is always the grantor (`actor`): the panel asks its own country to
// grant access, and only the grantor may revoke. `player` may be passed in by
// the panel (so it matches the country the drawer is showing); otherwise the
// units controller's player code is used.
//
// Timeline events: none are written by this controller in v1. A grant or
// revoke is a persisted `world.logisticsAccess` change shown immediately in the
// panel, the Supply drawer's allied-supply section and the map badges; the
// engine's own supply/capture events remain the timeline's voice for what
// happens on a skip. (Kept simple and documented per the Stage 3 contract.)
//
// Every function resolves to plain data; nothing here touches the DOM, neither
// does it compute supply numbers.

import { getPlayerCode, getWorldSnapshot, unitsLocked } from "../Map/unitsController.js";
import { TURN_RUNNING_NOTE } from "../AI/simulationStatus.js";
import { mutateWorldState } from "../../runtime/gameState.js";
import {
  LOGISTICS_ACCESS_MESSAGES,
  activeLogisticsGrants,
  friendlyPolitiesFor,
  grantLogisticsAccess,
  logisticsAccessSummary,
  revokeLogisticsAccess,
} from "../../runtime/logisticsAccess.js";

const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();

const listeners = new Set();
let lastResult = null;

// Subscribe to local grant/revoke completions (the Supply drawer also refreshes
// from the units controller's emit; this is for callers holding only the
// controller's snapshot). Returns an unsubscribe function.
export const subscribeAccess = (fn) => {
  if (typeof fn !== "function") return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
};

const emit = () => {
  for (const fn of [...listeners]) {
    try {
      fn(lastResult);
    } catch (error) {
      console.error("Allied access listener failed:", error);
    }
  }
};

const snapshotWorld = () => {
  try {
    return getWorldSnapshot() ?? null;
  } catch {
    return null;
  }
};

const emptySummary = () => ({
  granted: [],
  received: [],
  ports: false,
  airfields: false,
  depots: false,
  supply: false,
  supplyShareGiven: 0,
  supplyShareReceived: 0,
});

// Everything the panel needs, derived from the world the drawer is showing (or
// the units controller's latest snapshot when none is passed):
//   { ready, player, world, summary, active, candidates, latest }
// `summary` is logisticsAccessSummary(world, player); `active` is every active
// grant in the world; `candidates` are friendly polities that may receive a
// grant from the player (active-war co-belligerents and active friendly
// agreement partners).
export const getAccessSnapshot = (world = null, player = "") => {
  const current = world && typeof world === "object" && !Array.isArray(world) ? world : snapshotWorld();
  const me = clean(player) || clean(getPlayerCode());
  if (!current || !me) {
    return {
      ready: false,
      player: me,
      world: current,
      summary: emptySummary(),
      active: [],
      candidates: [],
      latest: lastResult,
    };
  }
  return {
    ready: true,
    player: me,
    world: current,
    summary: logisticsAccessSummary(current, me),
    active: activeLogisticsGrants(current),
    candidates: friendlyPolitiesFor(current, me),
    latest: lastResult,
  };
};

// The player-facing sentence for a controller result. Refusal codes map through
// LOGISTICS_ACCESS_MESSAGES; a thrown/transport failure is "grantFailed".
export const accessErrorMessage = (result) => {
  const code = String(result?.error ?? "").trim();
  return LOGISTICS_ACCESS_MESSAGES[code] || clean(result?.message) || LOGISTICS_ACCESS_MESSAGES.grantFailed;
};

const failure = (error, message = "") => {
  lastResult = { ok: false, error, message: message || LOGISTICS_ACCESS_MESSAGES[error] || LOGISTICS_ACCESS_MESSAGES.grantFailed };
  emit();
  return { ...lastResult };
};

// Grant access from the player's country to `grantee`.
//   grantAccess({ grantee, scopes, targets = "all", supplyShare = 0, terms = "", actor = "" })
// `actor` defaults to the units controller's player code. Resolves to
// `{ ok: true, grant, existing?, world }` or `{ ok: false, error, message }`.
export const grantAccess = async ({
  grantee = "",
  scopes = [],
  targets = "all",
  supplyShare = 0,
  terms = "",
  actor = "",
} = {}) => {
  // Same guard as raiseUnit / the unit orders: a running turn rewrites
  // world.json whole when it lands, so a grant made mid-turn would vanish.
  if (unitsLocked()) return failure("locked", TURN_RUNNING_NOTE);
  const grantor = clean(actor) || clean(getPlayerCode());
  if (!grantor) return failure("noGrantor");
  let outcome = null;
  try {
    const saved = await mutateWorldState((world) => {
      outcome = grantLogisticsAccess(world, {
        grantor,
        grantee: clean(grantee),
        scopes: Array.isArray(scopes) ? scopes : [],
        targets,
        supplyShare,
        terms: clean(terms, 400),
        date: clean(world?.currentDate, 40),
        round: Number.isFinite(Number(world?.round)) ? Math.max(0, Math.trunc(Number(world.round))) : 0,
      });
      return outcome?.ok ? outcome.world : null;
    });
    if (!outcome?.ok) return failure(outcome?.error || "grantFailed");
    if (!saved) return failure("grantFailed");
    lastResult = { ok: true, grant: outcome.grant, existing: outcome.existing === true };
    emit();
    return { ...lastResult, world: saved };
  } catch (error) {
    console.error("Failed to save the allied access grant:", error);
    return failure("grantFailed");
  }
};

// Revoke one grant of the player's country. Only the grantor can revoke; the
// panel only offers this on grants it extended.
//   revokeAccess({ grantId, actor = "" })
// Resolves to `{ ok: true, grant, alreadyRevoked?, world }` or `{ ok: false, error, message }`.
export const revokeAccess = async ({ grantId = "", actor = "" } = {}) => {
  if (unitsLocked()) return failure("locked", TURN_RUNNING_NOTE);
  const actorName = clean(actor) || clean(getPlayerCode());
  if (!actorName) return failure("notGrantor");
  let outcome = null;
  try {
    const saved = await mutateWorldState((world) => {
      outcome = revokeLogisticsAccess(world, {
        grantId: clean(grantId, 120),
        actor: actorName,
        date: clean(world?.currentDate, 40),
      });
      return outcome?.ok ? outcome.world : null;
    });
    if (!outcome?.ok) return failure(outcome?.error || "grantFailed");
    if (!saved) return failure("grantFailed");
    lastResult = { ok: true, grant: outcome.grant, alreadyRevoked: outcome.alreadyRevoked === true };
    emit();
    return { ...lastResult, world: saved };
  } catch (error) {
    console.error("Failed to save the allied access revocation:", error);
    return failure("grantFailed");
  }
};
