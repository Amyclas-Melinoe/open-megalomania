/*! Open Megalomania — fork: land engagement records (pure helpers) © 2026 Nicholas Krol, AGPL-3.0-or-later; see LICENSE. */
// What an ENGAGEMENT is, for the operational land layer
// (analysis/contact-and-site-capture-spec.md §8.1; stage12-contracts.md).
//
// An engagement is one connected cluster of opposing land formations in
// contact, per war: two sides, a set of members with a role (engaged, frontage
// reserve, support, withdrawing), a contact point, a battle zone, the loss
// ledger and a short log. `unitCombat.js` resolves them; this module is the
// record's vocabulary and its persistence helpers, shared by the resolver, the
// save normaliser, the operational prompt and the map overlay:
//
//   unitEngagementId(warId, ownersA, ownersB)  stable deterministic id
//   normalizeEngagement(s)                      safe read of stored records
//   activeEngagements(world) / engagementOfUnit(world, unitId)
//   engagementSummary(engagement)               plain read model for UI/tests
//
// Pure and import-free, like unitEchelons.js: no React, no game state, no I/O,
// no clock, no randomness. Every value here is derived from its input, so the
// same world always reads back the same record.

export const ENGAGEMENT_STATUSES = Object.freeze(["active", "ended"]);

// The four roles a committed land formation can hold in an engagement (§8.1):
//   engaged         in contact and inside frontage: full power, full losses
//   frontageReserve in contact beyond frontage: RESERVE_SHARE power/losses
//   support         unengaged friend within SUPPORT_RADIUS_KM: power only
//   withdrawing     executing Withdraw while still in contact: no power,
//                   disengagement losses
export const ENGAGEMENT_ROLES = Object.freeze(["engaged", "frontageReserve", "support", "withdrawing"]);

// The engagement log is a running record for UI/tests, not a full transcript:
// the resolver keeps the last entries only (contract: cap ~40).
export const ENGAGEMENT_LOG_LIMIT = 40;

// Ended records kept for tests/UI are optional in the world and capped (last 20).
export const ENGAGEMENT_HISTORY_LIMIT = 20;

// Escalation readout thresholds over a side's total power (both sides'
// engaged + support power after readiness): an event/readout, not a mechanic.
export const ENGAGEMENT_ESCALATIONS = Object.freeze(["contact", "skirmish", "battle", "major"]);

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const finiteNumber = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
const numberOr = (value, fallback = 0) => (finiteNumber(value) ? Number(value) : fallback);
const round4 = (value) => Math.round(Number(value) * 10000) / 10000;

// A stable id fragment for a key, name or id: lower-case ASCII words joined by
// hyphens. Non-Latin names keep their letters so two owners never collapse to
// the same "x" when it can be avoided; the fallback only covers empty input.
export const engagementSlug = (value, most = 60) => {
  const ascii = fold(value).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (ascii) return ascii.slice(0, most).replace(/-+$/g, "") || "x";
  const folded = fold(value).replace(/[\s/]+/g, "-").replace(/^-+|-+$/g, "");
  return folded.slice(0, most).replace(/-+$/g, "") || "x";
};

const ownerList = (value) => {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const name = clean(raw);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
};

// The deterministic id of an engagement between two sides of one war.
//
// Sides are unordered for the id: the two coalitions' alphabetically first
// owners are sorted, so the same two powers always name the same engagement no
// matter which side the resolver happened to colour 0, and an ally whose name
// sorts after the leading power does not rename it. (An engagement already
// stored keeps its id when members join: the resolver matches records by shared
// members, not by re-deriving the id.) Two disconnected fights between the same
// pair of powers in one war cannot share an id: the resolver passes a
// `disambiguator` (e.g. its smallest member id) and gets `-<slug>` appended.
export const unitEngagementId = (warId, ownersA = [], ownersB = [], disambiguator = "") => {
  // Also accept a single owners array as the second argument:
  // unitEngagementId(warId, [A, B]) — the two smallest names name the pair.
  const first = Array.isArray(ownersA) ? ownerList(ownersA) : ownerList([ownersA]);
  const second = Array.isArray(ownersB) ? ownerList(ownersB) : ownerList([ownersB]);
  let pair;
  if (second.length === 0 && first.length > 1) {
    const sorted = [...first].sort((a, b) => a.localeCompare(b));
    pair = [sorted[0], sorted[1]];
  } else {
    const left = [...first].sort((a, b) => a.localeCompare(b))[0] || "";
    const right = [...second].sort((a, b) => a.localeCompare(b))[0] || "";
    pair = [left, right].sort((a, b) => a.localeCompare(b));
  }
  const base = `eng-${engagementSlug(warId || "war", 40)}-${engagementSlug(pair[0] || "a", 24)}-${engagementSlug(pair[1] || "b", 24)}`;
  const extra = clean(disambiguator);
  return extra ? `${base}-${engagementSlug(extra, 24)}` : base;
};

const normalizeContact = (raw) => {
  if (!raw || typeof raw !== "object") return null;
  const lng = Number(raw.lng);
  const lat = Number(raw.lat);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return { lng: round4(lng), lat: round4(lat) };
};

const normalizeSide = (raw, index = 0) => {
  const side = raw && typeof raw === "object" ? raw : {};
  return {
    ...side,
    owners: ownerList(side.owners),
    contact: normalizeContact(side.contact),
    momentum: round4(numberOr(side.momentum, 0)),
    engagedPower: round4(numberOr(side.engagedPower, 0)),
    supportPower: round4(numberOr(side.supportPower, 0)),
    effectivePower: round4(numberOr(side.effectivePower, 0)),
    readinessFactor: finiteNumber(side.readinessFactor) ? round4(Number(side.readinessFactor)) : 1,
    holdingBonus: finiteNumber(side.holdingBonus) ? round4(Number(side.holdingBonus)) : 1,
    index,
  };
};

const normalizeMember = (raw) => {
  if (!raw || typeof raw !== "object") return null;
  const unitId = clean(raw.unitId);
  if (!unitId) return null;
  const role = ENGAGEMENT_ROLES.find((known) => known.toLowerCase() === fold(raw.role)) || "engaged";
  const side = Number(raw.side) === 1 ? 1 : 0;
  return {
    ...raw,
    unitId,
    owner: clean(raw.owner),
    side,
    role,
    power: round4(numberOr(raw.power, 0)),
    loss: round4(Math.max(0, numberOr(raw.loss, 0))),
  };
};

// One engagement record, safe to read from a save, a test fixture or the
// resolver. Missing fields take the contract defaults; malformed members and
// sides are dropped; ids are required. Unknown fields (future data) survive.
export const normalizeEngagement = (raw, index = 0) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = clean(raw.id);
  if (!id) return null;
  const status = fold(raw.status) === "ended" ? "ended" : "active";
  const sides = Array.isArray(raw.sides)
    ? raw.sides.filter((side) => side && typeof side === "object").slice(0, 8).map((side, sideIndex) => normalizeSide(side, sideIndex))
    : [];
  while (sides.length < 2) sides.push(normalizeSide({}, sides.length));
  const members = Array.isArray(raw.members) ? raw.members.map(normalizeMember).filter(Boolean) : [];
  const log = Array.isArray(raw.log)
    ? raw.log.filter((entry) => entry && typeof entry === "object").map((entry) => ({ at: clean(entry.at), text: clean(entry.text) })).slice(-ENGAGEMENT_LOG_LIMIT)
    : [];
  const losses = {};
  if (raw.losses && typeof raw.losses === "object" && !Array.isArray(raw.losses)) {
    for (const [owner, value] of Object.entries(raw.losses)) {
      const name = clean(owner);
      if (name && finiteNumber(value)) losses[name] = round4(Math.max(0, Number(value)));
    }
  }
  const escalation = ENGAGEMENT_ESCALATIONS.includes(fold(raw.escalation)) ? fold(raw.escalation) : "contact";
  return {
    ...raw,
    id,
    warId: clean(raw.warId),
    status,
    startedAt: clean(raw.startedAt),
    lastEventDate: clean(raw.lastEventDate) || clean(raw.startedAt),
    elapsedDays: round4(Math.max(0, numberOr(raw.elapsedDays, 0))),
    sides,
    members,
    contact: normalizeContact(raw.contact),
    zoneRadiusKm: Math.max(0, round4(numberOr(raw.zoneRadiusKm, 0))),
    escalation,
    losses,
    log,
    lastEvent: clean(raw.lastEvent),
    // The two resolver fields that must survive a save: hours since the last
    // push-back (the 6 h interval) and the winner's remaining advance budget
    // for the skip (reset to ADVANCE_KM at the start of each resolve).
    sincePushbackHours: Math.max(0, numberOr(raw.sincePushbackHours, 6)),
    advanceKm: Math.max(0, numberOr(raw.advanceKm, 0)),
    endedAt: status === "ended" ? clean(raw.endedAt) || clean(raw.lastEventDate) : "",
  };
};

// Every record in an array (or a world) normalised; the same id keeps its last
// definition, and records without an id are dropped. Order is preserved.
export const normalizeEngagements = (value) => {
  const list = Array.isArray(value)
    ? value
    : value && typeof value === "object" && Array.isArray(value.engagements)
      ? value.engagements
      : [];
  const byId = new Map();
  for (const entry of list) {
    const normalized = normalizeEngagement(entry);
    if (!normalized) continue;
    byId.delete(normalized.id);
    byId.set(normalized.id, normalized);
  }
  return [...byId.values()];
};

// The engagements still being fought in a world. Ended records (if a caller
// kept any in `world.engagements`) are ignored; `engagementHistory` is not
// included. Accepts a raw world or an engagements array.
export const activeEngagements = (world) => normalizeEngagements(world).filter((engagement) => engagement.status === "active");

// The active engagement a formation belongs to — as a fighting member, a
// frontage reserve, a withdrawing formation or an auto-support — or null.
export const engagementOfUnit = (world, unitId) => {
  const id = clean(unitId);
  if (!id) return null;
  for (const engagement of activeEngagements(world)) {
    if (engagement.members.some((member) => member.unitId === id)) return engagement;
  }
  return null;
};

const roleRank = (role) => {
  const index = ENGAGEMENT_ROLES.indexOf(role);
  return index < 0 ? ENGAGEMENT_ROLES.length : index;
};

// Plain read model for UI, prompts and tests: sides with their power and
// momentum, members in a stable order, losses and the tail of the log.
export const engagementSummary = (engagement) => {
  const record = normalizeEngagement(engagement);
  if (!record) return null;
  const members = [...record.members].sort((a, b) => a.side - b.side || roleRank(a.role) - roleRank(b.role) || a.unitId.localeCompare(b.unitId));
  const sides = record.sides.slice(0, 2).map((side) => ({
    owners: [...side.owners],
    contact: side.contact,
    momentum: side.momentum,
    engagedPower: side.engagedPower,
    supportPower: side.supportPower,
    effectivePower: side.effectivePower,
    readinessFactor: side.readinessFactor,
    holdingBonus: side.holdingBonus,
  }));
  const totalPower = round4(sides.reduce((sum, side) => sum + side.effectivePower, 0));
  const fighting = members.filter((member) => member.role === "engaged" || member.role === "frontageReserve").length;
  return {
    id: record.id,
    warId: record.warId,
    status: record.status,
    startedAt: record.startedAt,
    lastEventDate: record.lastEventDate,
    elapsedDays: record.elapsedDays,
    contact: record.contact,
    zoneRadiusKm: record.zoneRadiusKm,
    escalation: record.escalation,
    sides,
    members,
    losses: { ...record.losses },
    lastEvent: record.lastEvent,
    logCount: record.log.length,
    log: record.log.slice(-5),
    totalPower,
    fightingCount: fighting,
    memberCount: members.length,
    supportCount: members.filter((member) => member.role === "support").length,
    withdrawingCount: members.filter((member) => member.role === "withdrawing").length,
  };
};
