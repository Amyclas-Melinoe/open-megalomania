/*! Open Megalomania — fork: land engagement record helpers tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/unitEngagements.test.js
//
// The engagement record's vocabulary (stage12-contracts.md "Combat modules"):
// stable deterministic ids, safe reads of stored records, the active list and
// the UI/test summary. Pure data in, pure data out — no game state, no clock.

import test from "node:test";
import assert from "node:assert/strict";

import {
  ENGAGEMENT_LOG_LIMIT,
  ENGAGEMENT_ROLES,
  activeEngagements,
  engagementOfUnit,
  engagementSlug,
  engagementSummary,
  normalizeEngagement,
  normalizeEngagements,
  unitEngagementId,
} from "./unitEngagements.js";

const sample = (over = {}) => ({
  id: "eng-war-1-redland-blueland",
  warId: "war-1",
  status: "active",
  startedAt: "2026-01-01",
  lastEventDate: "2026-01-02",
  elapsedDays: 0.75,
  sides: [
    { owners: ["Redland"], contact: { lng: 1, lat: 2 }, momentum: 0.5, engagedPower: 2, supportPower: 0.5, effectivePower: 2.5, readinessFactor: 1, holdingBonus: 1 },
    { owners: ["Blueland"], contact: { lng: 1, lat: 2 }, momentum: 0, engagedPower: 1, supportPower: 0, effectivePower: 1, readinessFactor: 1, holdingBonus: 1 },
  ],
  members: [
    { unitId: "red-a", owner: "Redland", side: 0, role: "engaged", power: 1, loss: 4 },
    { unitId: "red-b", owner: "Redland", side: 0, role: "frontageReserve", power: 0.25, loss: 1 },
    { unitId: "blue-a", owner: "Blueland", side: 1, role: "engaged", power: 1, loss: 6 },
  ],
  contact: { lng: 1, lat: 2 },
  zoneRadiusKm: 45,
  escalation: "skirmish",
  losses: { Redland: 5, Blueland: 6 },
  log: [{ at: "2026-01-01", text: "Contact near 1.00°E, 2.00°N" }],
  lastEvent: "Contact near 1.00°E, 2.00°N",
  sincePushbackHours: 6,
  advanceKm: 5,
  ...over,
});

test("unitEngagementId is deterministic, unordered across sides and stable when an ally joins", () => {
  const a = unitEngagementId("war-1", ["Redland"], ["Blueland"]);
  const b = unitEngagementId("war-1", ["Blueland"], ["Redland"]);
  assert.equal(a, b, "the id does not depend on which side the resolver coloured 0");
  assert.equal(a, "eng-war-1-blueland-redland");
  assert.equal(unitEngagementId("war-1", ["Redland", "Zululand"], ["Blueland"]), a, "an ally whose name sorts after the leading power keeps the id");
  assert.equal(unitEngagementId("war-1", ["Redland"], ["Blueland", "Zululand"]), a, "the same on the other side");
  assert.equal(unitEngagementId("war-1", ["redland"], ["BLUELAND"]), a, "case and spacing do not matter");
  assert.notEqual(unitEngagementId("war-2", ["Redland"], ["Blueland"]), a, "another war is another engagement");
  assert.equal(unitEngagementId("war-1", ["Redland"], ["Blueland"], "red-a"), `${a}-red-a`);
  assert.equal(unitEngagementId("war-1", ["Redland", "Blueland"]), a, "a single owners array names the same pair");
  // Names with punctuation become clean hyphenated fragments.
  assert.equal(engagementSlug("  Cassowary Rebels! "), "cassowary-rebels");
  assert.equal(unitEngagementId("War Of 1812", ["New Zealand"], ["United Kingdom"]), "eng-war-of-1812-new-zealand-united-kingdom");
});

test("normalizeEngagement fills contract defaults and keeps resolver fields across a JSON round-trip", () => {
  const record = normalizeEngagement(sample());
  assert.equal(record.id, "eng-war-1-redland-blueland");
  assert.equal(record.status, "active");
  assert.equal(record.sides.length, 2);
  assert.equal(record.members.length, 3);
  assert.equal(record.members[0].role, "engaged");
  assert.equal(record.members[1].role, "frontageReserve");
  assert.equal(record.contact.lng, 1);
  assert.equal(record.zoneRadiusKm, 45);
  assert.equal(record.escalation, "skirmish");
  assert.equal(record.losses.Redland, 5);
  assert.equal(record.sincePushbackHours, 6);
  assert.equal(record.advanceKm, 5);
  // JSON persistence: what the save writes reads back identically.
  const roundTripped = normalizeEngagement(JSON.parse(JSON.stringify(record)));
  assert.deepEqual(roundTripped, record);
  assert.deepEqual(normalizeEngagement(roundTripped), roundTripped, "idempotent");
  // Sparse record: everything gets a safe default.
  const bare = normalizeEngagement({ id: "eng-x" });
  assert.equal(bare.status, "active");
  assert.equal(bare.sides.length, 2);
  assert.deepEqual(bare.sides[0].owners, []);
  assert.deepEqual(bare.members, []);
  assert.deepEqual(bare.losses, {});
  assert.deepEqual(bare.log, []);
  assert.equal(bare.sincePushbackHours, 6);
  assert.equal(bare.advanceKm, 0);
  assert.equal(bare.escalation, "contact");
  // Junk is dropped, not thrown on.
  assert.equal(normalizeEngagement(null), null);
  assert.equal(normalizeEngagement({}), null);
  assert.equal(normalizeEngagement("eng-x"), null);
  assert.equal(normalizeEngagement({ id: "  " }), null);
  // Bad members/sides vanish; unknown role falls back to engaged; sides always two.
  const messy = normalizeEngagement({
    id: "eng-messy",
    status: "ENDED",
    sides: [{ owners: ["A", "A", " "], momentum: "junk" }, null],
    members: [{ unitId: "" }, { unitId: "u1", role: "wizard", side: 9, loss: -4 }, null],
    log: [{ at: "d1", text: "one" }, "junk"],
    losses: { A: 2, B: "junk" },
    escalation: "nonsense",
  });
  assert.equal(messy.status, "ended");
  assert.deepEqual(messy.sides[0].owners, ["A"]);
  assert.equal(messy.sides[1].owners.length, 0);
  assert.equal(messy.members.length, 1);
  assert.equal(messy.members[0].role, "engaged");
  assert.equal(messy.members[0].side, 0);
  assert.equal(messy.members[0].loss, 0);
  assert.equal(messy.log.length, 1);
  assert.deepEqual(messy.losses, { A: 2 });
  assert.equal(messy.escalation, "contact");
  assert.ok(ENGAGEMENT_ROLES.includes(messy.members[0].role));
  // The log is capped at ~40 entries (the last ones survive).
  const chatty = normalizeEngagement({ id: "eng-log", log: Array.from({ length: 80 }, (_, i) => ({ at: "d", text: `entry ${i}` })) });
  assert.equal(chatty.log.length, ENGAGEMENT_LOG_LIMIT);
  assert.equal(chatty.log[0].text, "entry 40");
});

test("normalizeEngagements reads arrays and worlds, drops junk and lets the last record with an id win", () => {
  assert.deepEqual(normalizeEngagements(null), []);
  assert.deepEqual(normalizeEngagements({}), []);
  const list = normalizeEngagements([sample(), { id: "" }, null, sample({ status: "ended", elapsedDays: 2 })]);
  assert.equal(list.length, 1, "same id twice keeps one record");
  assert.equal(list[0].status, "ended");
  assert.equal(list[0].elapsedDays, 2);
  const world = { engagements: [sample(), { id: "eng-second", warId: "war-2" }] };
  assert.deepEqual(normalizeEngagements(world).map((record) => record.id), ["eng-war-1-redland-blueland", "eng-second"]);
});

test("activeEngagements ignores ended records; engagementOfUnit finds every committed role", () => {
  const active = sample();
  const ended = sample({ id: "eng-old", status: "ended", members: [{ unitId: "old-unit", owner: "Redland", side: 0, role: "engaged" }] });
  const support = sample({
    id: "eng-support",
    members: [
      { unitId: "red-a", owner: "Redland", side: 0, role: "engaged" },
      { unitId: "red-s", owner: "Redland", side: 0, role: "support" },
      { unitId: "red-w", owner: "Redland", side: 0, role: "withdrawing" },
    ],
  });
  const world = { engagements: [active, ended, support] };
  assert.deepEqual(activeEngagements(world).map((record) => record.id), ["eng-war-1-redland-blueland", "eng-support"]);
  assert.deepEqual(activeEngagements([ended, active]).map((record) => record.id), ["eng-war-1-redland-blueland"], "accepts a bare array");
  assert.equal(activeEngagements({}).length, 0);
  assert.equal(engagementOfUnit(world, "blue-a").id, "eng-war-1-redland-blueland");
  assert.equal(engagementOfUnit(world, "red-s").id, "eng-support");
  assert.equal(engagementOfUnit(world, "red-s").members.find((m) => m.unitId === "red-s").role, "support");
  assert.equal(engagementOfUnit(world, "red-w").id, "eng-support");
  assert.equal(engagementOfUnit(world, "old-unit"), null, "an ended engagement does not claim a unit");
  assert.equal(engagementOfUnit(world, "nobody"), null);
  assert.equal(engagementOfUnit({}, "blue-a"), null);
});

test("engagementSummary is a plain read model with totals and stable member order", () => {
  const summary = engagementSummary(sample());
  assert.equal(summary.id, "eng-war-1-redland-blueland");
  assert.equal(summary.warId, "war-1");
  assert.equal(summary.status, "active");
  assert.equal(summary.contact.lat, 2);
  assert.equal(summary.zoneRadiusKm, 45);
  assert.equal(summary.escalation, "skirmish");
  assert.deepEqual(summary.sides.map((side) => side.owners), [["Redland"], ["Blueland"]]);
  assert.equal(summary.sides[0].effectivePower, 2.5);
  assert.equal(summary.sides[0].readinessFactor, 1);
  // Members: side 0 before side 1, engaged before frontage reserve.
  assert.deepEqual(summary.members.map((member) => `${member.unitId}:${member.role}`), ["red-a:engaged", "red-b:frontageReserve", "blue-a:engaged"]);
  assert.equal(summary.totalPower, 3.5);
  assert.equal(summary.fightingCount, 3);
  assert.equal(summary.memberCount, 3);
  assert.equal(summary.supportCount, 0);
  assert.equal(summary.withdrawingCount, 0);
  assert.equal(summary.logCount, 1);
  assert.deepEqual(summary.losses, { Redland: 5, Blueland: 6 });
  // Summary is derived, not the stored record itself.
  const record = sample();
  const derived = engagementSummary(record);
  derived.losses.Redland = 999;
  assert.equal(record.losses.Redland, 5);
  assert.equal(engagementSummary(null), null);
  // Support and withdrawing counts reflect the roles.
  const mixed = engagementSummary(sample({
    members: [
      { unitId: "red-s", owner: "Redland", side: 0, role: "support", power: 0.25, loss: 0 },
      { unitId: "blue-w", owner: "Blueland", side: 1, role: "withdrawing", power: 0, loss: 3 },
      { unitId: "blue-a", owner: "Blueland", side: 1, role: "engaged", power: 1, loss: 0 },
    ],
  }));
  assert.equal(mixed.supportCount, 1);
  assert.equal(mixed.withdrawingCount, 1);
  assert.equal(mixed.fightingCount, 1);
  assert.deepEqual(mixed.members.map((member) => member.unitId), ["red-s", "blue-a", "blue-w"], "role order engaged → reserve → withdrawing → support, then id");
});
