/*! Open Megalomania — fork: allied logistics access grants (pure), 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Stage 3 allied logistics access (spec §10.5, contract §1.5 / §3.3).
//
// A nation can grant a friendly power the use of its ports, airfields, depots
// and supply network for logistics, WITHOUT transferring control or ownership.
// Grants are explicit: there is no default access. A grant only benefits the
// named grantee (never third parties), requires a friendly relationship at
// grant time (same active-war side or an active alliance / military-access
// agreement — the same `areFriendly` rule the map orders use), and can be
// revoked by its grantor. Revoking stamps `revokedAt`; only active (non-revoked)
// grants count.
//
// Persisted shape: `world.logisticsAccess = [grant, ...]` where a grant is
//   {
//     id: "la-<grantor>-<grantee>-<n>",
//     grantor, grantee,
//     scopes: ["ports", "airfields", "depots", "supply"],  // non-empty subset
//     targets: "all" | [port/airfield/depot id or regionId, ...],
//     supplyShare: number,   // max SP/day the grantee may draw from the grantor's stock (0..500)
//     since,                 // date string
//     revokedAt?,            // present only once revoked
//     terms?,                // optional free text
//   }
//
// Pure and bare-Node safe: no React, no DOM, no I/O, no wall clock and no
// randomness. Every function returns new objects and never mutates its input,
// so the same world and arguments give byte-identical output and the field
// survives a JSON save/reload unchanged.
//
// Notes for other modules:
//  - `grantedSupplyFor(world, grantee)` is the supply engine's entry point. It
//    returns every active supply-scope grant with a positive allowance as
//    `[{ id, grantor, supplyShare, targets }]`; targets are informational in
//    v1 (the supply network is not target-scoped), so every returned grant is
//    drawable up to `supplyShare` SP/day.
//  - Timeline events are emitted by the caller (the UI controller / engine) as
//    normal world events; this module only owns the grant records.

import { areFriendly } from "./unitMapOrders.js";

// The four kinds of access a grant can carry, in the order the UI lists them.
export const LOGISTICS_ACCESS_SCOPES = Object.freeze(["ports", "airfields", "depots", "supply"]);

// Upper bound for a daily supply allowance (SP/day), and the default when none
// is given: a grant with no allowance lets the grantee dock/repair/refuel but
// draw no supply from the host's stock.
export const LOGISTICS_ACCESS_MAX_SUPPLY_SHARE = 500;

// Plain player words for every refusal / failure this module can return. The
// UI maps the returned `error` code through this table (and falls back to the
// raw code only if a newer build adds one).
export const LOGISTICS_ACCESS_MESSAGES = Object.freeze({
  noWorld: "The game world could not be read.",
  noGrantor: "Choose the country granting access.",
  noGrantee: "Choose the allied country that will receive access.",
  samePolity: "A country cannot grant logistics access to itself.",
  notFriendly: "Only an allied or friendly country can receive logistics access.",
  noScopes: "Choose at least one kind of access to grant.",
  badScope: "That kind of access is not recognised.",
  badShare: "The supply allowance must be between 0 and 500 per day.",
  badTargets: "The access targets could not be read.",
  grantNotFound: "That access grant no longer exists.",
  notGrantor: "Only the country that granted access can revoke it.",
  grantFailed: "The access grant could not be saved. Try again.",
  locked: "A turn is running. This can be changed once it ends.",
});

// Agreement types that make two polities friendly (mirrors unitMapOrders.js).
const FRIENDLY_AGREEMENT_TYPES = new Set([
  "alliance",
  "mutual_defense",
  "military_cooperation",
  "military_access",
  "guarantee",
]);
const ACTIVE_WAR_STATUSES = new Set(["active"]);

const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const round2 = (value) => Math.round(Number(value) * 100) / 100;
const slug = (value) => fold(value).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "x";
const cloneGrant = (grant) => ({
  ...grant,
  scopes: grant.scopes.slice(),
  targets: Array.isArray(grant.targets) ? grant.targets.slice() : grant.targets,
});
const cloneGrants = (grants) => grants.map(cloneGrant);

// Read the raw list out of a world (or accept the raw array directly, which is
// handy for tests and for callers holding only `world.logisticsAccess`).
const rawGrantsOf = (world) => {
  if (Array.isArray(world)) return world;
  const raw = world?.logisticsAccess;
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object" && Array.isArray(raw.grants)) return raw.grants;
  return [];
};

const dateOf = (world, date) => clean(date, 40) || clean(world?.currentDate, 40) || clean(world?.date, 40) || "";

// Validate and normalise a scope list. Unknown scopes are dropped in normalize
// mode and reported in strict mode (grant refuses them). Output is de-duplicated
// and in canonical UI order.
const readScopes = (raw, { strict = false } = {}) => {
  const input = Array.isArray(raw) ? raw : [];
  const wanted = new Set();
  const invalid = [];
  for (const item of input) {
    const scope = fold(item);
    if (SCOPE_SET_HAS(scope)) wanted.add(scope);
    else if (strict && scope) invalid.push(clean(item));
  }
  return { scopes: LOGISTICS_ACCESS_SCOPES.filter((scope) => wanted.has(scope)), invalid };
};
const SCOPE_SET_HAS = (scope) => LOGISTICS_ACCESS_SCOPES.includes(scope);

// "all" (the default) or a de-duplicated list of non-empty target strings.
const normalizeTargets = (raw) => {
  if (raw === undefined || raw === null || raw === "all" || raw === "") return "all";
  const list = Array.isArray(raw) ? raw : [raw];
  const seen = new Set();
  const targets = [];
  for (const item of list) {
    const target = clean(item, 120);
    if (!target) continue;
    const key = fold(target);
    if (key === "all") return "all";
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push(target);
    if (targets.length >= 200) break;
  }
  return targets.length > 0 ? targets : "all";
};

// Supply allowance: finite, 0..500, rounded to 2 decimals; anything unreadable
// falls back to 0 in normalize mode (grant validates and refuses instead).
const normalizeShare = (raw) => {
  if (raw === undefined || raw === null || raw === "") return 0;
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return round2(Math.max(0, Math.min(LOGISTICS_ACCESS_MAX_SUPPLY_SHARE, n)));
};

// Normalise `world.logisticsAccess` (or any raw list) into a clean array of
// grant records. Invalid entries are dropped; ids are generated as
// `la-<grantor>-<grantee>-<n>` when missing or colliding.
export const normalizeLogisticsAccess = (raw) => {
  const list = Array.isArray(raw) ? raw : raw && Array.isArray(raw.grants) ? raw.grants : [];
  const used = new Set();
  const out = [];
  const generateId = (grantor, grantee) => {
    let n = 1;
    while (used.has(`la-${slug(grantor)}-${slug(grantee)}-${n}`)) n += 1;
    return `la-${slug(grantor)}-${slug(grantee)}-${n}`;
  };
  for (const entry of list) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const grantor = clean(entry.grantor);
    const grantee = clean(entry.grantee);
    if (!grantor || !grantee) continue;
    const { scopes } = readScopes(entry.scopes);
    if (scopes.length === 0) continue;
    let id = clean(entry.id, 120);
    if (!id || used.has(id)) id = generateId(grantor, grantee);
    used.add(id);
    const grant = {
      id,
      grantor,
      grantee,
      scopes,
      targets: normalizeTargets(entry.targets),
      supplyShare: normalizeShare(entry.supplyShare),
      since: clean(entry.since, 40),
    };
    const revokedAt = clean(entry.revokedAt, 40);
    if (revokedAt) grant.revokedAt = revokedAt;
    const terms = clean(entry.terms, 400);
    if (terms) grant.terms = terms;
    out.push(grant);
  }
  return out;
};

// Active (non-revoked) grants, optionally only those received by `grantee`
// and/or carrying `scope` (both matched case-insensitively). Returns copies.
export const activeLogisticsGrants = (world, { grantee = "", scope = "" } = {}) => {
  const wantedGrantee = fold(grantee);
  const wantedScope = fold(scope);
  return cloneGrants(
    normalizeLogisticsAccess(rawGrantsOf(world)).filter((grant) => !grant.revokedAt
      && (!wantedGrantee || fold(grant.grantee) === wantedGrantee)
      && (!wantedScope || grant.scopes.includes(wantedScope))),
  );
};

// Does `polity` hold an active received grant covering `scope`? With no scope,
// any active received grant counts. Used for indicators on cards and the map.
export const hasAccess = (world, polity, scope = "") => {
  const wanted = fold(polity);
  if (!wanted) return false;
  const wantedScope = fold(scope);
  return normalizeLogisticsAccess(rawGrantsOf(world)).some((grant) => !grant.revokedAt
    && fold(grant.grantee) === wanted
    && (!wantedScope || grant.scopes.includes(wantedScope)));
};

// Grants a grantor extends to others: `[{ id, grantor, supplyShare, targets }]`
// for every active grant received by `grantee` with the supply scope and a
// positive allowance. Every returned grant is drawable up to `supplyShare`
// SP/day; targets are informational in v1.
export const grantedSupplyFor = (world, grantee) => {
  const wanted = fold(grantee);
  if (!wanted) return [];
  return activeLogisticsGrants(world, { grantee: wanted, scope: "supply" })
    .filter((grant) => grant.supplyShare > 0)
    .map((grant) => ({
      id: grant.id,
      grantor: grant.grantor,
      supplyShare: grant.supplyShare,
      targets: Array.isArray(grant.targets) ? grant.targets.slice() : "all",
    }));
};

// Grant (or re-grant) logistics access from `grantor` to `grantee`.
//   grantLogisticsAccess(world, { grantor, grantee, scopes, targets = "all",
//     supplyShare = 0, date = "", round = 0, terms = "" })
// Returns `{ ok: true, world, grant }` (the new world holds the normalised
// grant list; `grant` is the newly active record) or `{ ok: false, error }`
// with a code from LOGISTICS_ACCESS_MESSAGES.
//
// Refused: missing grantor/grantee, granting to itself, non-friendly pairs
// ("notFriendly" — checked against the current world's wars/agreements),
// unknown or empty scopes, an unreadable or out-of-range supply allowance, and
// unreadable targets. A grant identical to an active one is idempotent (the
// world is returned unchanged, same grant). Otherwise any active grant with
// the same grantor, grantee, scopes and targets is revoked at `date` and a new
// grant is appended, so re-granting with a new allowance replaces the old one.
export const grantLogisticsAccess = (world, options = {}) => {
  if (!world || typeof world !== "object" || Array.isArray(world)) return { ok: false, error: "noWorld" };
  const grantor = clean(options.grantor);
  const grantee = clean(options.grantee);
  if (!grantor) return { ok: false, error: "noGrantor" };
  if (!grantee) return { ok: false, error: "noGrantee" };
  if (fold(grantor) === fold(grantee)) return { ok: false, error: "samePolity" };

  const rawScopes = options.scopes;
  if (!Array.isArray(rawScopes)) return { ok: false, error: "noScopes" };
  const { scopes, invalid } = readScopes(rawScopes, { strict: true });
  if (invalid.length > 0) return { ok: false, error: "badScope" };
  if (scopes.length === 0) return { ok: false, error: "noScopes" };

  let supplyShare = 0;
  const rawShare = options.supplyShare;
  if (rawShare !== undefined && rawShare !== null && rawShare !== "") {
    const n = Number(rawShare);
    if (!Number.isFinite(n) || n < 0 || n > LOGISTICS_ACCESS_MAX_SUPPLY_SHARE) return { ok: false, error: "badShare" };
    supplyShare = round2(n);
  }

  let targets = "all";
  const rawTargets = options.targets;
  if (rawTargets !== undefined && rawTargets !== null && rawTargets !== "all") {
    if (typeof rawTargets === "string") {
      const one = clean(rawTargets, 120);
      targets = !one || fold(one) === "all" ? "all" : [one];
    } else if (Array.isArray(rawTargets)) {
      targets = normalizeTargets(rawTargets);
    } else {
      return { ok: false, error: "badTargets" };
    }
  }

  if (!areFriendly(world, grantor, grantee)) return { ok: false, error: "notFriendly" };

  const terms = clean(options.terms, 400);
  const date = dateOf(world, options.date);
  const existing = normalizeLogisticsAccess(rawGrantsOf(world));
  const sameList = (a, b) => a.length === b.length && a.every((item, index) => fold(item) === fold(b[index]));
  const sameTargets = (a, b) => (a === "all" || b === "all" ? a === b : sameList(a, b));
  const matching = existing.filter((grant) => !grant.revokedAt
    && fold(grant.grantor) === fold(grantor)
    && fold(grant.grantee) === fold(grantee)
    && sameList(grant.scopes, scopes)
    && sameTargets(grant.targets, targets));

  // Idempotent: asking again for exactly what is already active changes nothing.
  const identical = matching.find((grant) => grant.supplyShare === supplyShare && (grant.terms || "") === terms);
  if (identical) {
    return { ok: true, world: { ...world, logisticsAccess: existing }, grant: cloneGrant(identical), existing: true };
  }

  // Re-granting replaces any active grant with the same parties/scopes/targets.
  const revokedAt = date || "revoked";
  const matchingIds = new Set(matching.map((grant) => grant.id));
  const kept = existing.map((grant) => (matchingIds.has(grant.id) ? { ...grant, revokedAt } : grant));

  const used = new Set(kept.map((grant) => grant.id));
  let n = 1;
  while (used.has(`la-${slug(grantor)}-${slug(grantee)}-${n}`)) n += 1;
  const grant = {
    id: `la-${slug(grantor)}-${slug(grantee)}-${n}`,
    grantor,
    grantee,
    scopes,
    targets: Array.isArray(targets) ? targets.slice() : targets,
    supplyShare,
    since: date,
  };
  if (terms) grant.terms = terms;

  return {
    ok: true,
    world: { ...world, logisticsAccess: [...kept, grant] },
    grant: cloneGrant(grant),
  };
};

// Revoke a grant. Only its grantor may revoke it (`actor` matched
// case-insensitively). Revoking an already-revoked grant is idempotent: the
// grant list is returned unchanged.
//   revokeLogisticsAccess(world, { grantId, actor, date })
// Returns `{ ok: true, world, grant }` or `{ ok: false, error }`.
export const revokeLogisticsAccess = (world, options = {}) => {
  if (!world || typeof world !== "object" || Array.isArray(world)) return { ok: false, error: "noWorld" };
  const grantId = clean(options.grantId, 120);
  if (!grantId) return { ok: false, error: "grantNotFound" };
  const list = normalizeLogisticsAccess(rawGrantsOf(world));
  const index = list.findIndex((grant) => grant.id === grantId);
  if (index < 0) return { ok: false, error: "grantNotFound" };
  const grant = list[index];
  const actor = clean(options.actor);
  if (!actor || fold(actor) !== fold(grant.grantor)) return { ok: false, error: "notGrantor" };
  if (grant.revokedAt) {
    return { ok: true, world: { ...world, logisticsAccess: list }, grant: cloneGrant(grant), alreadyRevoked: true };
  }
  const revokedAt = dateOf(world, options.date) || "revoked";
  const next = list.map((entry, entryIndex) => (entryIndex === index ? { ...entry, revokedAt } : entry));
  return { ok: true, world: { ...world, logisticsAccess: next }, grant: cloneGrant(next[index]) };
};

// Everything the UI, prompt or map needs about one polity's access at a glance:
//   granted: active grants this polity extends to others
//   received: active grants this polity receives from others
//   ports / airfields / depots / supply: whether the polity RECEIVES access for
//     that scope (indicators; true when at least one active received grant
//     carries it)
//   supplyShareGiven / supplyShareReceived: total SP/day allowed out / drawn
//     from active supply-scope grants (0 when none).
export const logisticsAccessSummary = (world, polity) => {
  const me = fold(polity);
  const all = normalizeLogisticsAccess(rawGrantsOf(world)).filter((grant) => !grant.revokedAt);
  const granted = me ? all.filter((grant) => fold(grant.grantor) === me) : [];
  const received = me ? all.filter((grant) => fold(grant.grantee) === me) : [];
  const hasScope = (grants, scope) => grants.some((grant) => grant.scopes.includes(scope));
  const shareOf = (grants) => round2(grants.reduce(
    (total, grant) => total + (grant.scopes.includes("supply") ? grant.supplyShare : 0),
    0,
  ));
  return {
    granted: cloneGrants(granted),
    received: cloneGrants(received),
    ports: hasScope(received, "ports"),
    airfields: hasScope(received, "airfields"),
    depots: hasScope(received, "depots"),
    supply: hasScope(received, "supply"),
    supplyShareGiven: shareOf(granted),
    supplyShareReceived: shareOf(received),
  };
};

// Friendly polities that could receive a grant from `polity`: every other
// member of a side it fights on in an active war, and every other party to an
// active friendly agreement (alliance / mutual defence / military cooperation /
// military access / guarantee). Names are returned as they appear in the
// world's war and agreement records (which is what `areFriendly` compares), in
// first-seen order, de-duplicated case-insensitively and without `polity`.
export const friendlyPolitiesFor = (world, polity) => {
  const me = clean(polity);
  const meFold = fold(me);
  if (!meFold) return [];
  const seen = new Set([meFold]);
  const out = [];
  const add = (name) => {
    const value = clean(name, 120);
    const key = fold(value);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(value);
  };
  const wars = Array.isArray(world?.wars) ? world.wars : [];
  for (const war of wars) {
    if (!war || typeof war !== "object" || !ACTIVE_WAR_STATUSES.has(fold(war.status))) continue;
    for (const side of [war.sideA, war.sideB]) {
      if (!Array.isArray(side)) continue;
      const onSide = side.some((name) => fold(name) === meFold);
      if (!onSide) continue;
      for (const name of side) add(name);
    }
  }
  const agreements = Array.isArray(world?.agreements) ? world.agreements : [];
  for (const agreement of agreements) {
    if (!agreement || typeof agreement !== "object" || fold(agreement.status) !== "active") continue;
    if (!FRIENDLY_AGREEMENT_TYPES.has(fold(agreement.type))) continue;
    const parties = Array.isArray(agreement.parties) ? agreement.parties : [];
    if (!parties.some((name) => fold(name) === meFold)) continue;
    for (const name of parties) add(name);
  }
  return out;
};

// A plain-words list of what a grant allows, e.g. "Ports, Depots and Supply".
// Used by the panel and the timeline description; no internal scope ids.
export const describeAccessScopes = (scopes) => {
  const labels = { ports: "Ports", airfields: "Airfields", depots: "Depots", supply: "Supply" };
  const names = LOGISTICS_ACCESS_SCOPES.filter((scope) => (Array.isArray(scopes) ? scopes : [scopes]).map(fold).includes(scope)).map((scope) => labels[scope]);
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
};
