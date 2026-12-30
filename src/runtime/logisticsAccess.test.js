/*! Open Megalomania — fork: allied logistics access tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/logisticsAccess.test.js
//
// Covers the pure allied-access rules (spec §10.5, contract §1.5 / §3.3):
// normalisation, grant/refusal, idempotency and replacement, revoke, active
// filtering, the supply-draw query, the summary/indicators used by the Supply
// drawer and prompt, friendly-candidate discovery, immutability and a JSON
// save/reload round-trip.

import test from "node:test";
import assert from "node:assert/strict";

import {
  LOGISTICS_ACCESS_MAX_SUPPLY_SHARE,
  LOGISTICS_ACCESS_MESSAGES,
  LOGISTICS_ACCESS_SCOPES,
  activeLogisticsGrants,
  describeAccessScopes,
  friendlyPolitiesFor,
  grantLogisticsAccess,
  grantedSupplyFor,
  hasAccess,
  logisticsAccessSummary,
  normalizeLogisticsAccess,
  revokeLogisticsAccess,
} from "./logisticsAccess.js";

const world = () => ({
  currentDate: "2026-12-30",
  wars: [
    { id: "w1", status: "active", sideA: ["Emutopia", "Kaguland"], sideB: ["Kiwiland"] },
    { id: "w2", status: "ended", sideA: ["Emutopia", "Kiwiland"], sideB: [] },
  ],
  agreements: [
    { id: "a1", status: "active", type: "alliance", parties: ["Emutopia", "Cassowary Rebels"] },
    { id: "a2", status: "ended", type: "alliance", parties: ["Emutopia", "Driftwood"] },
    { id: "a3", status: "active", type: "trade", parties: ["Emutopia", "Redland"] },
  ],
});

const grant = (w, over = {}) => grantLogisticsAccess(w, {
  grantor: "Emutopia",
  grantee: "Kaguland",
  scopes: ["ports", "supply"],
  targets: "all",
  supplyShare: 12,
  date: "2026-12-30",
  ...over,
});

// ---- scopes / messages ------------------------------------------------------

test("scopes and player messages are exported and frozen", () => {
  assert.deepEqual([...LOGISTICS_ACCESS_SCOPES], ["ports", "airfields", "depots", "supply"]);
  assert.equal(Object.isFrozen(LOGISTICS_ACCESS_SCOPES), true);
  assert.equal(LOGISTICS_ACCESS_MAX_SUPPLY_SHARE, 500);
  for (const code of ["notFriendly", "samePolity", "noScopes", "badScope", "badShare", "notGrantor", "grantNotFound"]) {
    assert.equal(typeof LOGISTICS_ACCESS_MESSAGES[code], "string", `message for ${code}`);
    assert.ok(LOGISTICS_ACCESS_MESSAGES[code].length > 8);
  }
  assert.equal(describeAccessScopes(["supply", "ports"]), "Ports and Supply");
  assert.equal(describeAccessScopes(["ports", "airfields", "depots", "supply"]), "Ports, Airfields, Depots and Supply");
  assert.equal(describeAccessScopes(["depots"]), "Depots");
  assert.equal(describeAccessScopes([]), "");
});

// ---- normalization ----------------------------------------------------------

test("normalizeLogisticsAccess cleans entries, validates scopes, defaults targets/share and generates ids", () => {
  const normalized = normalizeLogisticsAccess([
    // Missing id → generated; uppercase/unknown scopes dropped and de-duplicated; default targets/share.
    { grantor: " Emutopia ", grantee: "Kaguland", scopes: ["SUPPLY", "ports", "ports", "nonsense"] },
    // Explicit id kept; targets list cleaned and de-duplicated; share clamped; terms kept.
    { id: "custom-1", grantor: "Emutopia", grantee: "Cassowary Rebels", scopes: ["airfields"], targets: ["port-darwin", " port-darwin ", "EMU-QLD"], supplyShare: 7.5, since: "2026-12-01", terms: "  For the northern route. " },
    // Invalid: no grantor / no grantee / no valid scopes / not an object → dropped.
    { grantor: "", grantee: "Kaguland", scopes: ["ports"] },
    { grantor: "Emutopia", grantee: "", scopes: ["ports"] },
    { grantor: "Emutopia", grantee: "Kaguland", scopes: ["teleport"] },
    { grantor: "Emutopia", grantee: "Kaguland", scopes: [] },
    null,
    "nope",
    // Out-of-range share clamps to 500; bogus share falls back to 0; "all" targets stays "all".
    { grantor: "Emutopia", grantee: "Kiwiland", scopes: ["depots"], targets: "all", supplyShare: 900 },
    { grantor: "Emutopia", grantee: "Kiwiland", scopes: ["depots"], supplyShare: "abc" },
    // A duplicate explicit id is given a fresh generated id instead of colliding.
    { id: "custom-1", grantor: "Kaguland", grantee: "Emutopia", scopes: ["supply"] },
  ]);
  assert.equal(normalized.length, 5);
  const first = normalized[0];
  assert.equal(first.id, "la-emutopia-kaguland-1");
  assert.equal(first.grantor, "Emutopia");
  assert.deepEqual(first.scopes, ["ports", "supply"], "canonical order, de-duplicated, unknown dropped");
  assert.equal(first.targets, "all");
  assert.equal(first.supplyShare, 0);
  assert.equal(first.since, "");
  assert.equal("revokedAt" in first, false);
  assert.equal("terms" in first, false);
  const second = normalized[1];
  assert.equal(second.id, "custom-1");
  assert.deepEqual(second.targets, ["port-darwin", "EMU-QLD"]);
  assert.equal(second.supplyShare, 7.5);
  assert.equal(second.terms, "For the northern route.");
  assert.equal(normalized[2].supplyShare, 500);
  assert.equal(normalized[3].supplyShare, 0);
  assert.equal(normalized[4].id, "la-kaguland-emutopia-1", "colliding supplied id is replaced by a generated unique id");
  // A revoked grant keeps its revokedAt marker; normalize is idempotent.
  const revoked = normalizeLogisticsAccess([{ id: "g1", grantor: "A", grantee: "B", scopes: ["ports"], revokedAt: "2026-12-31" }]);
  assert.equal(revoked[0].revokedAt, "2026-12-31");
  assert.deepEqual(normalizeLogisticsAccess(normalized), normalized);
  // Garbage in → empty list; a single object or a `{ grants }` wrapper is tolerated.
  assert.deepEqual(normalizeLogisticsAccess(null), []);
  assert.deepEqual(normalizeLogisticsAccess({}), []);
  assert.deepEqual(normalizeLogisticsAccess("nope"), []);
  assert.equal(normalizeLogisticsAccess({ grants: [{ grantor: "A", grantee: "B", scopes: ["ports"] }] }).length, 1);
});

// ---- grant / refusal --------------------------------------------------------

test("grantLogisticsAccess grants friendly access and records the grant", () => {
  const base = world();
  const before = JSON.stringify(base);
  const result = grant(base);
  assert.equal(result.ok, true);
  assert.equal(JSON.stringify(base), before, "input world is not mutated");
  assert.equal(result.world === base, false);
  const g = result.grant;
  assert.equal(g.id, "la-emutopia-kaguland-1");
  assert.equal(g.grantor, "Emutopia");
  assert.equal(g.grantee, "Kaguland");
  assert.deepEqual(g.scopes, ["ports", "supply"]);
  assert.equal(g.targets, "all");
  assert.equal(g.supplyShare, 12);
  assert.equal(g.since, "2026-12-30");
  assert.deepEqual(result.world.logisticsAccess, [g]);
  // The original grant object is not shared with the returned world.
  g.scopes.push("depots");
  assert.deepEqual(result.world.logisticsAccess[0].scopes, ["ports", "supply"]);
  // Co-belligerents (same active-war side) and active-alliance partners both qualify.
  assert.equal(grant(base, { grantee: "Cassowary Rebels", scopes: ["airfields"] }).ok, true);
  // A scenario pre-grant can use world.currentDate when no date is given.
  assert.equal(grant(base, { date: "" }).grant.since, "2026-12-30");
  // Targets may be a list of places or regions; supply share may be 0..500.
  const targeted = grant(base, { targets: ["port-darwin", "EMU-QLD"], supplyShare: 500 });
  assert.deepEqual(targeted.grant.targets, ["port-darwin", "EMU-QLD"]);
  assert.equal(targeted.grant.supplyShare, 500);
  assert.equal(grant(base, { supplyShare: 0, scopes: ["ports"] }).grant.supplyShare, 0);
  assert.equal(grant(base, { targets: "all" }).grant.targets, "all");
});

test("grantLogisticsAccess refuses self, non-friendly, bad scopes, bad share and bad targets without changing the world", () => {
  const base = world();
  const before = JSON.stringify(base);
  const cases = [
    [{ grantor: "", grantee: "Kaguland" }, "noGrantor"],
    [{ grantor: undefined, grantee: "Kaguland" }, "noGrantor"],
    [{ grantor: "Emutopia", grantee: "" }, "noGrantee"],
    [{ grantor: "Emutopia", grantee: " emutopia " }, "samePolity"],
    [{ grantee: "Kiwiland" }, "notFriendly"],
    [{ grantee: "Redland" }, "notFriendly"],
    [{ grantee: "Driftwood" }, "notFriendly"],
    [{ grantee: "Nowhere" }, "notFriendly"],
    [{ scopes: [] }, "noScopes"],
    [{ scopes: undefined }, "noScopes"],
    [{ scopes: ["ports", "teleport"] }, "badScope"],
    [{ scopes: ["teleport"] }, "badScope"],
    [{ scopes: "supply" }, "noScopes"],
    [{ supplyShare: -1 }, "badShare"],
    [{ supplyShare: 500.01 }, "badShare"],
    [{ supplyShare: "lots" }, "badShare"],
    [{ supplyShare: NaN }, "badShare"],
    [{ supplyShare: Infinity }, "badShare"],
    [{ targets: 42 }, "badTargets"],
    [{ targets: { region: "EMU-QLD" } }, "badTargets"],
  ];
  for (const [over, error] of cases) {
    const result = grant(base, over);
    assert.equal(result.ok, false, `${JSON.stringify(over)} should fail`);
    assert.equal(result.error, error, `${JSON.stringify(over)} → ${error}`);
    assert.equal("world" in result, false, "a refused grant hands back no world");
    assert.ok(LOGISTICS_ACCESS_MESSAGES[result.error], `refusal ${error} has player words`);
  }
  assert.equal(JSON.stringify(base), before, "refusals never touch the world");
  assert.equal(grantLogisticsAccess(null, { grantor: "A", grantee: "B", scopes: ["ports"] }).error, "noWorld");
});

test("a repeated identical grant is idempotent; a changed allowance replaces the old grant", () => {
  const base = world();
  const first = grant(base);
  const again = grant(first.world);
  assert.equal(again.ok, true);
  assert.equal(again.existing, true);
  assert.equal(again.grant.id, first.grant.id);
  assert.deepEqual(again.world.logisticsAccess, first.world.logisticsAccess);
  assert.equal(activeLogisticsGrants(again.world).length, 1);

  // New allowance → old grant revoked, new grant appended, one active grant left.
  const raised = grant(first.world, { supplyShare: 25, date: "2026-12-31" });
  assert.equal(raised.ok, true);
  assert.equal(raised.existing, undefined);
  assert.equal(raised.grant.id, "la-emutopia-kaguland-2");
  assert.equal(raised.grant.supplyShare, 25);
  const list = raised.world.logisticsAccess;
  assert.equal(list.length, 2);
  assert.equal(list[0].revokedAt, "2026-12-31");
  assert.equal(list[1].revokedAt, undefined);
  const active = activeLogisticsGrants(raised.world);
  assert.equal(active.length, 1);
  assert.equal(active[0].id, "la-emutopia-kaguland-2");
  assert.equal(grantedSupplyFor(raised.world, "Kaguland")[0].supplyShare, 25);

  // Different scopes are a separate grant, so both stay active.
  const portsOnly = grant(raised.world, { scopes: ["ports"], supplyShare: 0, date: "2026-12-31" });
  assert.equal(portsOnly.ok, true);
  assert.equal(activeLogisticsGrants(portsOnly.world).length, 2);
  assert.equal(grantedSupplyFor(portsOnly.world, "Kaguland").length, 1, "only the supply-scope grant is drawable");
});

// ---- revoke -----------------------------------------------------------------

test("revokeLogisticsAccess is grantor-only, stamps revokedAt and is idempotent", () => {
  const base = world();
  const granted = grant(base);
  const worldWith = granted.world;
  const id = granted.grant.id;
  const before = JSON.stringify(worldWith);

  // Another power (even an ally) and an empty actor cannot revoke.
  for (const actor of ["Kaguland", "Kiwiland", "", "  "]) {
    const refused = revokeLogisticsAccess(worldWith, { grantId: id, actor, date: "2026-12-31" });
    assert.equal(refused.ok, false);
    assert.equal(refused.error, "notGrantor");
  }
  assert.equal(revokeLogisticsAccess(worldWith, { grantId: "nope", actor: "Emutopia" }).error, "grantNotFound");
  assert.equal(revokeLogisticsAccess(worldWith, { grantId: "", actor: "Emutopia" }).error, "grantNotFound");
  assert.equal(JSON.stringify(worldWith), before, "refused revokes never touch the world");

  // The grantor revokes (case-insensitive).
  const revoked = revokeLogisticsAccess(worldWith, { grantId: id, actor: "emutopia", date: "2026-12-31" });
  assert.equal(revoked.ok, true);
  assert.equal(revoked.grant.revokedAt, "2026-12-31");
  assert.equal(revoked.world.logisticsAccess[0].revokedAt, "2026-12-31");
  assert.equal(JSON.stringify(worldWith), before, "the revoke does not mutate its input");
  assert.equal(activeLogisticsGrants(revoked.world).length, 0);
  assert.deepEqual(grantedSupplyFor(revoked.world, "Kaguland"), []);
  assert.equal(hasAccess(revoked.world, "Kaguland", "ports"), false);
  assert.equal(logisticsAccessSummary(revoked.world, "Emutopia").granted.length, 0);

  // Revoking again is a no-op that keeps the first date.
  const twice = revokeLogisticsAccess(revoked.world, { grantId: id, actor: "Emutopia", date: "2027-01-05" });
  assert.equal(twice.ok, true);
  assert.equal(twice.alreadyRevoked, true);
  assert.equal(twice.grant.revokedAt, "2026-12-31");
  assert.deepEqual(twice.world.logisticsAccess, revoked.world.logisticsAccess);

  // A revoked grant does not block a fresh grant; the new id does not collide.
  const regrant = grant(revoked.world, { date: "2027-01-06" });
  assert.equal(regrant.ok, true);
  assert.equal(regrant.grant.id, "la-emutopia-kaguland-2");
  assert.equal(activeLogisticsGrants(regrant.world).length, 1);
  // Revoking without a date still marks the grant revoked (never silently active).
  const undated = revokeLogisticsAccess({ ...worldWith, currentDate: "" }, { grantId: id, actor: "Emutopia" });
  assert.equal(undated.ok, true);
  assert.ok(undated.grant.revokedAt);
  assert.equal(activeLogisticsGrants(undated.world).length, 0);
});

// ---- active filtering / queries --------------------------------------------

test("activeLogisticsGrants filters revoked, grantee and scope; grantedSupplyFor returns drawable supply grants", () => {
  let w = world();
  w = grant(w, { grantee: "Kaguland", scopes: ["ports", "supply"], supplyShare: 10 }).world;
  w = grant(w, { grantee: "Cassowary Rebels", scopes: ["supply"], supplyShare: 0 }).world;
  w = grant(w, { grantor: "Kaguland", grantee: "Emutopia", scopes: ["supply"], supplyShare: 4 }).world;
  const revokedOne = grant(w, { grantee: "Kaguland", scopes: ["depots"], supplyShare: 0 }).world;
  const lastId = revokedOne.logisticsAccess[revokedOne.logisticsAccess.length - 1].id;
  w = revokeLogisticsAccess(revokedOne, { grantId: lastId, actor: "Emutopia", date: "2026-12-31" }).world;

  assert.equal(activeLogisticsGrants(w).length, 3, "revoked depot grant is inactive");
  assert.equal(activeLogisticsGrants(w, { grantee: "kaguland" }).length, 1);
  assert.equal(activeLogisticsGrants(w, { grantee: "Kaguland", scope: "ports" }).length, 1);
  assert.equal(activeLogisticsGrants(w, { grantee: "Kaguland", scope: "depots" }).length, 0);
  assert.equal(activeLogisticsGrants(w, { scope: "supply" }).length, 3);
  assert.equal(activeLogisticsGrants(w, { grantee: "Kiwiland" }).length, 0);
  // Returned grants are copies: editing them does not affect the world.
  const active = activeLogisticsGrants(w, { grantee: "Kaguland" });
  active[0].scopes.push("depots");
  assert.deepEqual(activeLogisticsGrants(w, { grantee: "Kaguland" })[0].scopes, ["ports", "supply"]);

  // Supply draw: only active supply-scope grants with a positive allowance.
  const draws = grantedSupplyFor(w, "Kaguland");
  assert.deepEqual(draws, [{ id: "la-emutopia-kaguland-1", grantor: "Emutopia", supplyShare: 10, targets: "all" }]);
  assert.deepEqual(grantedSupplyFor(w, "Cassowary Rebels"), [], "zero allowance is not drawable");
  assert.deepEqual(grantedSupplyFor(w, "Emutopia"), [{ id: "la-kaguland-emutopia-1", grantor: "Kaguland", supplyShare: 4, targets: "all" }]);
  assert.deepEqual(grantedSupplyFor(w, ""), []);
  assert.deepEqual(grantedSupplyFor(w, "Kiwiland"), []);
  assert.deepEqual(grantedSupplyFor(null, "Kaguland"), []);
  // hasAccess covers received scopes only.
  assert.equal(hasAccess(w, "Kaguland", "ports"), true);
  assert.equal(hasAccess(w, "Kaguland", "supply"), true);
  assert.equal(hasAccess(w, "Kaguland", "airfields"), false);
  assert.equal(hasAccess(w, "Kaguland"), true);
  assert.equal(hasAccess(w, "Emutopia", "supply"), true, "received from Kaguland");
  assert.equal(hasAccess(w, "Emutopia", "ports"), false, "Emutopia's own grant to Kaguland is not received access");
  assert.equal(hasAccess(w, "Emutopia"), true);
  assert.equal(hasAccess(w, "Kiwiland", "ports"), false);
  assert.equal(hasAccess(w, "", "ports"), false);
});

test("logisticsAccessSummary splits given and received access and totals supply allowances", () => {
  let w = world();
  w = grant(w, { grantee: "Kaguland", scopes: ["ports", "depots", "supply"], supplyShare: 10 }).world;
  w = grant(w, { grantee: "Cassowary Rebels", scopes: ["airfields", "supply"], supplyShare: 5.5, targets: ["port-darwin"] }).world;
  w = grant(w, { grantor: "Kaguland", grantee: "Emutopia", scopes: ["supply"], supplyShare: 3.25 }).world;

  const emu = logisticsAccessSummary(w, "Emutopia");
  assert.equal(emu.granted.length, 2);
  assert.equal(emu.received.length, 1);
  assert.deepEqual(emu.granted.map((g) => g.grantee).sort(), ["Cassowary Rebels", "Kaguland"]);
  assert.equal(emu.received[0].grantor, "Kaguland");
  assert.equal(emu.ports, false, "granted ports do not count as received access");
  assert.equal(emu.airfields, false);
  assert.equal(emu.depots, false);
  assert.equal(emu.supply, true);
  assert.equal(emu.supplyShareGiven, 15.5);
  assert.equal(emu.supplyShareReceived, 3.25);

  const kagu = logisticsAccessSummary(w, "kaguland");
  assert.equal(kagu.granted.length, 1);
  assert.equal(kagu.received.length, 1);
  assert.equal(kagu.ports, true);
  assert.equal(kagu.airfields, false);
  assert.equal(kagu.depots, true);
  assert.equal(kagu.supply, true);
  assert.equal(kagu.supplyShareReceived, 10);
  assert.equal(kagu.supplyShareGiven, 3.25);
  assert.equal(kagu.received[0].targets, "all");
  assert.equal(kagu.received[0].scopes.includes("ports"), true);

  const csw = logisticsAccessSummary(w, "Cassowary Rebels");
  assert.equal(csw.granted.length, 0);
  assert.equal(csw.received.length, 1);
  assert.equal(csw.airfields, true);
  assert.equal(csw.ports, false);
  assert.equal(csw.supplyShareReceived, 5.5);
  assert.deepEqual(csw.received[0].targets, ["port-darwin"]);

  const kiw = logisticsAccessSummary(w, "Kiwiland");
  assert.deepEqual(kiw, {
    granted: [], received: [], ports: false, airfields: false, depots: false, supply: false,
    supplyShareGiven: 0, supplyShareReceived: 0,
  });
  // Unknown/empty polity → nothing granted or received.
  assert.equal(logisticsAccessSummary(w, "").received.length, 0);
  assert.equal(logisticsAccessSummary(null, "Emutopia").received.length, 0);
  // Editing summary output never edits the world.
  const portGrant = logisticsAccessSummary(w, "Kaguland").received[0];
  portGrant.scopes.push("airfields");
  assert.equal(logisticsAccessSummary(w, "Kaguland").airfields, false);
});

test("friendlyPolitiesFor lists active-war co-belligerents and active friendly agreement partners only", () => {
  const w = world();
  assert.deepEqual(friendlyPolitiesFor(w, "Emutopia"), ["Kaguland", "Cassowary Rebels"]);
  assert.deepEqual(friendlyPolitiesFor(w, "Kaguland"), ["Emutopia"]);
  assert.deepEqual(friendlyPolitiesFor(w, "Kiwiland"), []);
  assert.deepEqual(friendlyPolitiesFor(w, "Driftwood"), [], "ended agreements do not count");
  assert.deepEqual(friendlyPolitiesFor(w, "Redland"), [], "trade agreements are not friendly access");
  assert.deepEqual(friendlyPolitiesFor(w, ""), []);
  assert.deepEqual(friendlyPolitiesFor(null, "Emutopia"), []);
  // Every candidate from the helper is accepted by the grant rule.
  for (const candidate of friendlyPolitiesFor(w, "Emutopia")) {
    assert.equal(grant(w, { grantee: candidate }).ok, true, `${candidate} can receive a grant`);
  }
});

// ---- immutability / save round-trip ----------------------------------------

test("world and grants are immutable across the whole lifecycle and survive a JSON save round-trip", () => {
  const base = world();
  base.logisticsAccess = [{ id: "pre-1", grantor: "Emutopia", grantee: "Kaguland", scopes: ["ports"], since: "2026-12-01" }];
  const snapshot = JSON.stringify(base);
  const afterGrant = grant(base, { scopes: ["supply", "airfields"], supplyShare: 20, terms: "Northern route" });
  assert.equal(afterGrant.ok, true);
  assert.equal(JSON.stringify(base), snapshot, "granting never mutates the input world");
  const afterRevoke = revokeLogisticsAccess(afterGrant.world, { grantId: "pre-1", actor: "Emutopia", date: "2026-12-30" });
  assert.equal(afterRevoke.ok, true);
  assert.equal(JSON.stringify(afterGrant.world), JSON.stringify(grant(base, { scopes: ["supply", "airfields"], supplyShare: 20, terms: "Northern route" }).world));
  const finalWorld = afterRevoke.world;
  assert.equal(JSON.stringify(base), snapshot, "revoking never mutates earlier worlds");

  // JSON save → reload: identical normalized list, same active grants and summary.
  const reloaded = JSON.parse(JSON.stringify(finalWorld));
  assert.deepEqual(normalizeLogisticsAccess(reloaded.logisticsAccess), reloaded.logisticsAccess);
  assert.deepEqual(activeLogisticsGrants(reloaded), activeLogisticsGrants(finalWorld));
  assert.deepEqual(grantedSupplyFor(reloaded, "Kaguland"), [{ id: "la-emutopia-kaguland-1", grantor: "Emutopia", supplyShare: 20, targets: "all" }]);
  assert.deepEqual(logisticsAccessSummary(reloaded, "Kaguland"), logisticsAccessSummary(finalWorld, "Kaguland"));
  const summary = logisticsAccessSummary(reloaded, "Kaguland");
  assert.equal(summary.received.length, 1);
  assert.equal(summary.supplyShareReceived, 20);
  assert.equal(summary.ports, false, "the revoked pre-grant is gone");
  assert.equal(summary.airfields, true);
  assert.equal(summary.supply, true);
  assert.equal(summary.received[0].terms, "Northern route");
  // Save/reload determinism: the same inputs produce byte-identical fields.
  assert.equal(JSON.stringify(reloaded.logisticsAccess), JSON.stringify(finalWorld.logisticsAccess));
  // An old save without the field is inert.
  assert.deepEqual(activeLogisticsGrants({ currentDate: "2026-12-30" }), []);
  assert.equal(grantedSupplyFor({}, "Kaguland").length, 0);
});
