/*! Open Megalomania — fork: story unitOps routing for operational worlds, 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// Stage 4 (spec revision 5, §1.4, §2.2, §5): in a fronts-off operational world
// the land engine owns land formations. The story's `impacts.unitOps` may not
// move, spawn, edit or remove land formations directly any more:
//
//   - a land `move`, `attack` or `capture` becomes a queued order for the NEXT
//     skip, returned in `requests` for the strategic bridge
//     (runtime/strategicCommand.js applyOperationalOrderRequests). The land
//     engine resolves it on the next operational turn, so the story's own
//     outcome stays written first and the order lands after it;
//   - a land `spawn` is dropped unless `allowSpawn` (the GM/scenario path keeps
//     its own direct application: gmOperationalStoryOps, or callers passing
//     allowSpawn). Normal raising goes through raiseFormation/reinforceFormation;
//   - a land `strength` change or `remove` is always dropped: the land engine
//     owns losses and removals, and the story cannot edit land strength;
//   - non-land ops (naval and air formations) pass through unchanged in
//     `apply`, keeping their existing direct application.
//
// Split:
//   const { apply, requests, dropped } = splitStoryUnitOps(storyOps, world);
//   event.impacts.unitOps = apply;              // non-land ops still apply directly
//   bridge.applyOperationalOrderRequests(world, requests, { origin: "model", ... });
//
// `isOperationalLandUnit(unit)` is the routing test: anything that is not a
// naval or air unit (so garrisons and artillery are land here too — a story
// spawn of a garrison is still a land spawn). unitCombat.js's own
// isOperationalLandUnit is the combat-side notion and further excludes
// garrisons; the two are deliberately different questions.
//
// Pure and bare-Node safe: no React, no game state, no I/O, no clock, no
// randomness. The input world and ops are never mutated, and malformed input
// never throws: anything unreadable is dropped with a reason.
//
// Stage 4 contract shapes:
//   splitStoryUnitOps(ops, world, { allowSpawn = false } = {}) -> { apply, requests, dropped }
//   sanitizeOperationalStoryOps(ops, world, { allowSpawn = false } = {}) -> apply
//   gmOperationalStoryOps(ops) -> ops for the GM/scenario path, applied directly
//   isOperationalLandUnit(unit) -> boolean
// Request shapes (all `type: "order"`, owner = the acting formation's ownerCode,
// unitId = the resolved formation's id):
//   move    { type: "order", owner, unitId, kind: "move", toLng, toLat, targetLabel, reason? }
//   attack  { type: "order", owner, unitId, kind: "attack", targetId, targetUnitId, targetLabel, reason? }
//   capture { type: "order", owner, unitId, kind: "capture", targetId, targetLabel, reason? }

import { capturableSites, findCapturableSite } from "../../runtime/regionControl.js";
import { findUnitByRef, foldName } from "./nameRefs.js";

const asText = (value) => String(value ?? "").trim();
const asArray = (value) => (Array.isArray(value) ? value : []);
const fold = (value) => asText(value).toLowerCase();
const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const finite = (value) => value !== null && value !== undefined && value !== ""
  && typeof value !== "boolean" && Number.isFinite(Number(value));
const clampText = (value, most = 160) => asText(value).replace(/\s+/g, " ").slice(0, most).trim();
const firstText = (...values) => {
  for (const value of values) {
    const text = isPlainObject(value) ? "" : asText(value);
    if (text) return text;
  }
  return "";
};

// The reasons a story op is refused. `spawnRestricted` and `landEngineOwns` are
// the contract's own wording; the rest name the unit or target so a receipt
// note tells the player what was ignored and why.
export const STORY_UNIT_OP_REASONS = Object.freeze({
  notAnOp: "not a unit operation",
  unsupported: (kind) => `unsupported unit op "${kind || "(blank)"}"`,
  unreadable: "the operation could not be read as an order",
  spawnRestricted: "spawn is reserved for the GM console/scenario commands; raise through raiseFormation",
  landEngineOwns: "the land engine owns losses and removals",
  missingUnit: (kind, ref) => (ref ? `${kind} names no single unit on the map ("${ref}")` : `${kind} names no unit`),
  moveNoDestination: (name) => `move for "${name}" has no usable destination`,
  movePlaceholder: (name) => `move for "${name}" is to 0,0 — a placeholder, not a real place`,
  moveOutOfRange: (name) => `move for "${name}" has a destination out of range`,
  attackNoTarget: (name) => `attack by "${name}" names no target unit`,
  attackUnknownTarget: (ref) => `attack target "${ref}" names no single unit on the map`,
  attackSelf: (name) => `attack by "${name}" cannot target itself`,
  attackSameOwner: (target, owner) => `attack target "${target}" belongs to the same owner (${owner})`,
  captureNoTarget: (name) => `capture by "${name}" names no target key settlement or site`,
  captureUnknownTarget: (ref) => `capture target "${ref}" names no capturable key settlement or site`,
  captureAmbiguousTarget: (ref) => `capture target "${ref}" names more than one capturable site; use its id`,
});

// A land formation for story-op routing: a land unit, not a naval or air one.
// A missing/unknown type reads as land, as unit normalization defaults it to
// infantry. (The combat-side isOperationalLandUnit in unitCombat.js also
// excludes garrisons; here a garrison is still a land formation the story may
// not spawn, edit or remove.)
export const isOperationalLandUnit = (unit) => {
  if (!isPlainObject(unit)) return false;
  const type = fold(unit.type);
  return type !== "naval" && type !== "air";
};

// A spawn op classifies its own formation (the op's `unit`, or the op itself as
// gameState.js normalizeUnitOp reads it). A story ship is naval whatever it was
// called: applyUnitOpBatch turns it into a naval unit.
const spawnUnitOf = (op) => (isPlainObject(op?.unit) ? op.unit : op);
const isNonLandSpawn = (op) => {
  const unit = spawnUnitOf(op);
  if (unit?.storyVessel === true) return true;
  return !isOperationalLandUnit(unit);
};

const unitsOf = (world) => asArray(world?.units).filter(isPlainObject);

const ownerHintOf = (op) => firstText(op?.owner, op?.ownerCode, op?.unitOwner);
const unitRefOf = (op) => {
  for (const value of [op?.unitId, op?.id, op?.unitRef]) {
    const text = asText(value);
    if (text) return text;
  }
  return "";
};
const ownerOf = (unit) => asText(unit?.ownerCode);
const unitIdOf = (unit, fallback = "") => asText(unit?.id) || asText(fallback);
const unitNameOf = (unit) => clampText(unit?.name) || asText(unit?.id) || "unnamed formation";
const reasonOf = (op) => clampText(firstText(op?.reason, op?.note), 240);

// The acting formation a story op names: by id, or by name as the roster lists
// it ("Auckland Rifles", "1st Army (France)", "1st Army, France", "France's
// 1st Army"), with an optional owner on the op to disambiguate a shared name.
const resolveUnit = (world, op) => {
  const ref = unitRefOf(op);
  if (!ref) return null;
  try {
    return findUnitByRef(ref, unitsOf(world), { owner: ownerHintOf(op) });
  } catch {
    return null;
  }
};

// Attack target: a formation, by id or by name, or (when the op names it in
// words only) by label. The target's owner may be given to settle a shared
// name; the formation's own owner is not assumed.
const attackTargetRefs = (op) => {
  const refs = [];
  const push = (value) => {
    if (isPlainObject(value)) {
      push(value.unitId);
      push(value.id);
      push(value.targetId);
      push(value.name);
      push(value.label);
      return;
    }
    const text = asText(value);
    if (text && !refs.includes(text)) refs.push(text);
  };
  push(op?.targetUnitId);
  push(op?.targetId);
  push(op?.target);
  push(op?.targetLabel);
  return refs;
};

const attackTargetOwnerHint = (op) => firstText(
  op?.targetOwner,
  isPlainObject(op?.target) ? op.target.ownerCode : "",
  isPlainObject(op?.target) ? op.target.owner : "",
);

const resolveAttackTarget = (world, op) => {
  const refs = attackTargetRefs(op);
  if (refs.length === 0) return { target: null, ref: "", missing: true };
  const owner = attackTargetOwnerHint(op);
  const list = unitsOf(world);
  for (const ref of refs) {
    let found = null;
    try {
      found = findUnitByRef(ref, list, { owner });
    } catch {
      found = null;
    }
    if (found) return { target: found, ref };
  }
  return { target: null, ref: refs[0] };
};

// Capture target: a capturable key settlement or site, by id (key-..., a
// marker id: case-insensitive, as findCapturableSite reads it) or by name
// ("Auckland", "Port Cairns"). A targetId that was written as a name is read as
// one. A stale targetId is not silently redirected to a label: it is dropped.
const captureTargetRefs = (op) => {
  const ids = [];
  const names = [];
  const pushId = (value) => {
    if (isPlainObject(value)) {
      pushId(value.targetId);
      pushId(value.id);
      return;
    }
    const text = asText(value);
    if (text && !ids.includes(text)) ids.push(text);
  };
  const pushName = (value) => {
    const text = asText(value);
    if (text && !names.includes(text)) names.push(text);
  };
  const objectTarget = isPlainObject(op?.target) ? op.target : null;
  pushId(op?.targetId);
  pushId(op?.targetKeyId);
  pushId(op?.targetSiteId);
  if (objectTarget) {
    pushId(objectTarget.targetId);
    pushId(objectTarget.id);
    pushName(objectTarget.name);
    pushName(objectTarget.label);
  } else {
    pushId(op?.target);
  }
  pushName(op?.targetLabel);
  pushName(op?.targetName);
  pushName(op?.siteName);
  return { ids, names };
};

const resolveCaptureSiteByRef = (world, ref) => {
  const text = asText(ref);
  if (!text) return { site: null, reason: "missing" };
  try {
    const direct = findCapturableSite(world, text);
    if (direct) return { site: direct };
    const key = foldName(text);
    if (!key) return { site: null, reason: "missing" };
    let sites = [];
    try {
      sites = capturableSites(world);
    } catch {
      sites = [];
    }
    const unique = [];
    const seen = new Set();
    for (const site of asArray(sites)) {
      if (!isPlainObject(site)) continue;
      if (foldName(site?.name) !== key) continue;
      const id = asText(site?.targetId);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      unique.push(site);
    }
    if (unique.length === 1) return { site: unique[0] };
    if (unique.length > 1) return { site: null, reason: "ambiguous" };
    return { site: null, reason: "missing" };
  } catch {
    return { site: null, reason: "missing" };
  }
};

const resolveCaptureTarget = (world, op) => {
  const { ids, names } = captureTargetRefs(op);
  if (ids.length > 0) {
    for (const ref of ids) {
      const resolved = resolveCaptureSiteByRef(world, ref);
      if (resolved.site) return { site: resolved.site, ref, ambiguous: false };
      if (resolved.reason === "ambiguous") return { site: null, ref, ambiguous: true };
    }
    return { site: null, ref: ids[0], missing: false };
  }
  if (names.length > 0) {
    for (const ref of names) {
      const resolved = resolveCaptureSiteByRef(world, ref);
      if (resolved.site) return { site: resolved.site, ref, ambiguous: false };
      if (resolved.reason === "ambiguous") return { site: null, ref, ambiguous: true };
    }
    return { site: null, ref: names[0], missing: false };
  }
  return { site: null, ref: "", missing: true };
};

const orderBase = (unit, kind, reason) => ({
  type: "order",
  owner: ownerOf(unit),
  unitId: unitIdOf(unit),
  kind,
  ...(reason ? { reason } : {}),
});

// Each converter returns { request } or { drop: reason }. The unit is known to
// be a land formation at this point.
const moveRequest = (op, unit) => {
  const name = unitNameOf(unit);
  const rawLng = op?.toLng ?? op?.lng;
  const rawLat = op?.toLat ?? op?.lat;
  if (!finite(rawLng) || !finite(rawLat)) return { drop: STORY_UNIT_OP_REASONS.moveNoDestination(name) };
  const toLng = Number(rawLng);
  const toLat = Number(rawLat);
  if (Math.abs(toLat) > 90 || Math.abs(toLng) > 180) return { drop: STORY_UNIT_OP_REASONS.moveOutOfRange(name) };
  if (toLng === 0 && toLat === 0) return { drop: STORY_UNIT_OP_REASONS.movePlaceholder(name) };
  return {
    request: {
      ...orderBase(unit, "move", reasonOf(op)),
      toLng,
      toLat,
      targetLabel: clampText(firstText(op?.targetLabel, op?.label, op?.place, op?.at, op?.regionId)),
    },
  };
};

const attackRequest = (op, unit, target) => ({
  request: {
    ...orderBase(unit, "attack", reasonOf(op)),
    targetId: unitIdOf(target),
    targetUnitId: unitIdOf(target),
    targetLabel: clampText(target?.name) || unitIdOf(target),
  },
});

const captureRequest = (op, unit, site) => ({
  request: {
    ...orderBase(unit, "capture", reasonOf(op)),
    targetId: asText(site?.targetId),
    targetLabel: clampText(site?.name) || asText(site?.targetId),
  },
});

const splitOne = (op, world, allowSpawn) => {
  if (!isPlainObject(op)) return { drop: STORY_UNIT_OP_REASONS.notAnOp };
  const kind = fold(op.op);

  if (kind === "spawn") {
    if (isNonLandSpawn(op)) return { apply: op };
    if (allowSpawn) return { apply: op };
    return { drop: STORY_UNIT_OP_REASONS.spawnRestricted };
  }

  if (kind !== "move" && kind !== "attack" && kind !== "capture" && kind !== "strength" && kind !== "remove") {
    return { drop: STORY_UNIT_OP_REASONS.unsupported(kind) };
  }

  const unit = resolveUnit(world, op);
  if (!unit) {
    return { drop: STORY_UNIT_OP_REASONS.missingUnit(kind, unitRefOf(op)) };
  }

  // Non-land ops (naval and air) keep their existing direct application.
  if (!isOperationalLandUnit(unit)) return { apply: op };

  const name = unitNameOf(unit);

  if (kind === "strength" || kind === "remove") {
    return { drop: STORY_UNIT_OP_REASONS.landEngineOwns };
  }

  if (kind === "move") {
    const built = moveRequest(op, unit);
    return built.request ? { request: built.request } : { drop: built.drop };
  }

  if (kind === "attack") {
    const { target, ref, missing } = resolveAttackTarget(world, op);
    if (missing) return { drop: STORY_UNIT_OP_REASONS.attackNoTarget(name) };
    if (!target) return { drop: STORY_UNIT_OP_REASONS.attackUnknownTarget(ref) };
    if (unitIdOf(target) && unitIdOf(target) === unitIdOf(unit)) {
      return { drop: STORY_UNIT_OP_REASONS.attackSelf(name) };
    }
    const ownOwner = ownerOf(unit);
    if (ownOwner && fold(target?.ownerCode) === fold(ownOwner)) {
      return { drop: STORY_UNIT_OP_REASONS.attackSameOwner(unitNameOf(target), ownOwner) };
    }
    return attackRequest(op, unit, target);
  }

  // capture
  const { site, ref, ambiguous, missing } = resolveCaptureTarget(world, op);
  if (missing) return { drop: STORY_UNIT_OP_REASONS.captureNoTarget(name) };
  if (ambiguous) return { drop: STORY_UNIT_OP_REASONS.captureAmbiguousTarget(ref) };
  if (!site) return { drop: STORY_UNIT_OP_REASONS.captureUnknownTarget(ref) };
  return captureRequest(op, unit, site);
};

// Split story `impacts.unitOps` for an operational world.
//   ops: the event's unitOps (any value; a non-array is treated as empty)
//   world: the world the ops are about (the post-forecast world the lead applies
//          on top of); units and capturable sites are read from it, never mutated
//   options.allowSpawn: keep land spawns in `apply` (GM/scenario caller; the GM
//          path normally bypasses this module with gmOperationalStoryOps)
// Returns { apply, requests, dropped }:
//   apply    - ops that keep the normal impact application (non-land units)
//   requests - next-skip order requests for applyOperationalOrderRequests
//   dropped  - [{ op, reason }] for every op not applied and not converted
export const splitStoryUnitOps = (ops, world, options = {}) => {
  const opts = isPlainObject(options) ? options : {};
  const allowSpawn = opts.allowSpawn === true;
  const result = { apply: [], requests: [], dropped: [] };
  for (const op of asArray(ops)) {
    let outcome = null;
    try {
      outcome = splitOne(op, world, allowSpawn);
    } catch {
      outcome = { drop: STORY_UNIT_OP_REASONS.unreadable };
    }
    if (outcome?.apply !== undefined) result.apply.push(outcome.apply);
    else if (outcome?.request) result.requests.push(outcome.request);
    else result.dropped.push({ op, reason: asText(outcome?.drop) || STORY_UNIT_OP_REASONS.unreadable });
  }
  return result;
};

// The ops from a story event that still apply directly in an operational world:
// the `apply` half of splitStoryUnitOps, for callers that only need the filtered
// list.
export const sanitizeOperationalStoryOps = (ops, world, options = {}) =>
  splitStoryUnitOps(ops, world, options).apply;

// The GM console / god / scenario-wide path: its unitOps are applied directly,
// spawns for land formations included, so it bypasses the split altogether.
// Returns a plain array of the object ops (non-object entries ignored). The
// story path must NOT call this: only the GM console/scenario commands do.
export const gmOperationalStoryOps = (ops) => asArray(ops).filter(isPlainObject);
