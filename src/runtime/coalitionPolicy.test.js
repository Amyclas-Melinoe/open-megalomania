/*! Open Megalomania — fork: war declaration policy and defensive coalitions: tests © 2026 Nicholas Krol, AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/coalitionPolicy.test.js
//
// Stage 4 §3.6: an AI country declares war only when it makes sense. Relations
// low, a clear land-power edge after weariness and existing wars, and after
// counting the defensive coalition likely to honour its bonds; never an ally,
// never without relation data (Tiny Planet), one offensive war at a time, and
// the human player as target carries a penalty.

import test from "node:test";
import assert from "node:assert/strict";

import {
  WAR_POLICY,
  defensiveCoalitionOf,
  evaluateWarDeclaration,
  landPowerOf,
  relationScoreOf,
} from "./coalitionPolicy.js";

// ---- fixtures ---------------------------------------------------------------------------

const unit = (id, owner, over = {}) => ({
  id,
  ownerCode: owner,
  type: "infantry",
  maneuverClass: "infantry",
  echelon: "battalion",
  strength: 100,
  readiness: 100,
  status: "idle",
  ...over,
});
// A country's force: `count` full-strength infantry battalions (each power 1).
const force = (owner, count, over = {}) => Array.from({ length: count }, (_, at) => unit(`${owner.toLowerCase()}-${at + 1}`, owner, over));
const pact = (id, type, parties, extra = {}) => ({ id, title: `The ${id} treaty`, type, status: "active", parties, ...extra });
const institution = (id, kind, members) => ({
  id,
  name: `${id} Organisation`,
  shortName: id.toUpperCase(),
  kind,
  status: "active",
  members: members.map((polity) => ({ polity, status: "member" })),
});
const world = (over = {}) => ({
  units: [],
  relations: [],
  wars: [],
  agreements: [],
  institutions: { byId: {} },
  warWeariness: [],
  polityOverrides: {},
  countryStats: {},
  groups: {},
  ...over,
});
const pair = (a, b, score) => ({ id: `rel-${a}-${b}`, a, b, score, status: "neutral", summary: "", lastUpdatedDate: "" });
const atWar = (id, sideA, sideB, extra = {}) => ({ id, title: `${sideA[0]}–${sideB[0]} War`, status: "active", sideA, sideB, ...extra });

// Aland (2 battalions) is stronger than Borduria (1); they are on bad terms.
const base = (over = {}) => world({
  units: [...force("Aland", 2), ...force("Borduria", 1)],
  relations: [pair("Aland", "Borduria", -50)],
  ...over,
});
const evaluate = (state, options = {}) => evaluateWarDeclaration(state, { aggressor: "Aland", target: "Borduria", ...options });

// ---- constants --------------------------------------------------------------------------

test("WAR_POLICY carries the contracted thresholds and is frozen", () => {
  assert.equal(WAR_POLICY.minRelation, -20);
  assert.equal(WAR_POLICY.minScore, 8);
  assert.equal(WAR_POLICY.minRatio, 1.25);
  assert.equal(WAR_POLICY.playerTargetPenalty, 15);
  assert.equal(Object.isFrozen(WAR_POLICY), true);
  assert.throws(() => { WAR_POLICY.minScore = 0; }, TypeError);
});

// ---- relationScoreOf --------------------------------------------------------------------

test("relationScoreOf reads the bilateral score either way round and returns null when there is no record", () => {
  const state = world({
    relations: [
      pair("Aland", "Borduria", -50),
      pair("Cisland", "Dorland", 70),
      { a: "Eland", b: "Fland", score: 500 },
      { a: "Gland", b: "Hland" },
    ],
  });
  assert.equal(relationScoreOf(state, "Aland", "Borduria"), -50);
  assert.equal(relationScoreOf(state, "Borduria", "Aland"), -50, "order does not matter");
  assert.equal(relationScoreOf(state, "aland", "BORDURIA"), -50, "case does not matter");
  assert.equal(relationScoreOf(state, "Cisland", "Dorland"), 70);
  assert.equal(relationScoreOf(state, "Aland", "Cisland"), null, "no record for this pair");
  assert.equal(relationScoreOf(world({ relations: [] }), "Aland", "Borduria"), null, "Tiny Planet: no relation data at all");
  assert.equal(relationScoreOf(world(), "Aland", "Borduria"), null, "missing relations ledger");
  assert.equal(relationScoreOf(state, "Eland", "Fland"), 100, "scores are clamped to -100..100");
  assert.equal(relationScoreOf(state, "Gland", "Hland"), 0, "a record without a score reads as neutral");
  assert.equal(relationScoreOf(state, "Aland", "Aland"), null, "a country has no relation with itself");
  assert.equal(relationScoreOf(state, "", "Borduria"), null);
  assert.equal(relationScoreOf(null, "Aland", "Borduria"), null);
});

// ---- landPowerOf ------------------------------------------------------------------------

test("landPowerOf weights land formations by echelon, strength, readiness and arm, and includes garrisons", () => {
  const state = world({
    units: [
      unit("a1", "Aland"), // battalion, infantry, full: 1
      unit("a2", "Aland", { echelon: "brigade", maneuverClass: "armour", type: "armor", strength: 50, readiness: 80 }), // 3 * .5 * .8 * 1.2 = 1.44
      unit("a3", "Aland", { echelon: "division", readiness: 50 }), // 9 * 1 * .5 * 1 = 4.5
      unit("a4", "Aland", { type: "garrison", maneuverClass: "garrison" }), // 1 * .5 = 0.5
      unit("a5", "Aland", { type: "artillery", maneuverClass: "artillery" }), // 0.8
      unit("a6", "Aland", { type: "naval", maneuverClass: "naval" }), // not land
      unit("a7", "Aland", { type: "air", maneuverClass: "air" }), // not land
      unit("a8", "Aland", { status: "defeated" }), // gone
      unit("a9", "Aland", { status: "routed" }), // 0.35
      unit("a10", "Aland", { strength: 0 }), // nothing left
      unit("a11", "Aland", { readiness: 0 }), // combat ineffective
      unit("b1", "Borduria"), // another country
      unit("a12", "Aland", { strength: undefined, readiness: undefined }), // old formation: reads as 100/100
      { id: "a13", owner: "Aland", type: "infantry", echelon: "battalion", strength: 100, readiness: 100, status: "idle" }, // raw owner field
    ],
  });
  // 1 + 1.44 + 4.5 + 0.5 + 0.8 + 0.35 + 1 (old formation) + 1 (owner field) = 10.59
  assert.equal(landPowerOf(state, "Aland"), 10.59);
  assert.equal(landPowerOf(state, "aland"), 10.59, "case-insensitive");
  assert.equal(landPowerOf(state, "Borduria"), 1);
  assert.equal(landPowerOf(state, "Cisland"), 0, "a country with no formations has no land power");
  assert.equal(landPowerOf(state, "Aland", { excludeWarWith: "Aland" }), 0, "excludeWarWith leaves that owner's formations out");
  assert.equal(landPowerOf(state, "Aland", { excludeWarWith: ["Aland", "Borduria"] }), 0);
  assert.equal(landPowerOf(state, "Aland", { excludeWarWith: "Borduria" }), 10.59, "excluding somebody else changes nothing");
  assert.equal(landPowerOf({}, "Aland"), 0);
  assert.equal(landPowerOf(null, "Aland"), 0);
  assert.equal(landPowerOf({ units: "nope" }, "Aland"), 0);
  assert.equal(landPowerOf(state, ""), 0);
  // The input is not written to.
  assert.equal(state.units[0].strength, 100);
});

// ---- defensiveCoalitionOf ---------------------------------------------------------------

test("defensiveCoalitionOf lists who is bound to defend a target, its weight, and whether the honour rule says it comes", () => {
  const state = world({
    units: [...force("Borduria", 1), ...force("Cisland", 2), ...force("Dorland", 3), ...force("Eland", 4)],
    relations: [
      pair("Borduria", "Cisland", 30),
      pair("Borduria", "Dorland", -60), // bad terms: will not come
      pair("Borduria", "Eland", 40),
    ],
    agreements: [
      pact("pact", "alliance", ["Borduria", "Cisland"]),
      pact("old", "mutual_defense", ["Borduria", "Dorland"], { status: "ended" }),
    ],
    institutions: { byId: { nato: institution("nato", "security_alliance", ["Borduria", "Dorland", "Eland"]) } },
    warWeariness: [{ country: "Eland", value: 80 }], // too weary: will not come
  });
  const coalition = defensiveCoalitionOf(state, "Borduria");
  assert.deepEqual(coalition.map((entry) => entry.name).sort(), ["Cisland", "Dorland", "Eland"]);
  const byName = Object.fromEntries(coalition.map((entry) => [entry.name, entry]));
  // Cisland: allied on good terms, strongest of the two that might come.
  assert.deepEqual(
    { weight: byName.Cisland.weight, likely: byName.Cisland.likely, relation: byName.Cisland.relation, via: byName.Cisland.via },
    { weight: 2, likely: true, relation: 30, via: { kind: "agreement", id: "pact", title: "The pact treaty" } },
  );
  // Dorland: bound by the security alliance but on bad terms with Borduria -> not likely.
  assert.deepEqual(
    { weight: byName.Dorland.weight, likely: byName.Dorland.likely, relation: byName.Dorland.relation, via: byName.Dorland.via },
    { weight: 3, likely: false, relation: -60, via: { kind: "institution", id: "nato", title: "NATO" } },
  );
  // Eland: friendly enough but too weary of war -> not likely.
  assert.deepEqual([byName.Eland.weight, byName.Eland.likely, byName.Eland.relation], [4, false, 40]);
  // The strongest first, then by name.
  assert.deepEqual(coalition.map((entry) => entry.name), ["Eland", "Dorland", "Cisland"]);
  // A mutual alliance binds both ways: Borduria is bound to defend Cisland too.
  assert.deepEqual(defensiveCoalitionOf(state, "Cisland").map((entry) => entry.name), ["Borduria"]);
  // Nobody bound, missing target, bare world.
  assert.deepEqual(defensiveCoalitionOf(state, "Fland"), []);
  assert.deepEqual(defensiveCoalitionOf(state, ""), []);
  assert.deepEqual(defensiveCoalitionOf(null, "Borduria"), []);
  // The honour rule is honoured at its exact edges.
  const edge = (relation, weariness) => defensiveCoalitionOf(world({
    relations: [pair("Borduria", "Cisland", relation)],
    agreements: [pact("pact", "alliance", ["Borduria", "Cisland"])],
    warWeariness: [{ country: "Cisland", value: weariness }],
  }), "Borduria")[0].likely;
  assert.equal(edge(-30, 69), true);
  assert.equal(edge(-31, 0), false);
  assert.equal(edge(0, 70), false);
  // The target itself is not a defender in the coalition list.
  assert.equal(coalition.some((entry) => entry.name === "Borduria"), false);
});

// ---- evaluateWarDeclaration: eligibility ------------------------------------------------

test("Tiny Planet stays a sandbox: no relation record means no declaration, however strong the aggressor", () => {
  const state = world({ units: [...force("Aland", 20), ...force("Borduria", 1)], relations: [] });
  const result = evaluate(state);
  assert.equal(result.relation, null);
  assert.equal(result.eligible, false);
  assert.equal(result.declare, false);
  assert.ok(result.attackerStrength > result.defenderStrength * 10, "strength is not what stops it");
  assert.match(result.reason, /no relation data/i);
  assert.match(result.reason, /sandbox/i);
  // A world with relation data for other pairs only is still a sandbox for this pair.
  const otherPairs = evaluate(base({ relations: [pair("Cisland", "Dorland", -90)] }));
  assert.equal(otherPairs.relation, null);
  assert.equal(otherPairs.eligible, false);
  assert.equal(otherPairs.declare, false);
  assert.match(otherPairs.reason, /sandbox/i);
  // No hard feelings needed: even -100 relations do not help without data.
  const missingLedger = evaluate(base({ relations: undefined }));
  assert.equal(missingLedger.eligible, false);
  assert.equal(missingLedger.declare, false);
});

test("eligible is false for the same polity, missing names, allies, co-belligerents, defensive allies, existing war or an active war of its own", () => {
  // Same country.
  const self = evaluate(base(), { target: "aland" });
  assert.deepEqual([self.eligible, self.declare], [false, false]);
  assert.match(self.reason, /itself/i);

  // Missing names / malformed inputs never throw.
  for (const options of [{}, { aggressor: "Aland" }, { target: "Borduria" }, { aggressor: "", target: "" }]) {
    const result = evaluateWarDeclaration(base(), options);
    assert.equal(result.eligible, false, JSON.stringify(options));
    assert.equal(result.declare, false, JSON.stringify(options));
    assert.equal(typeof result.reason, "string");
  }

  // A formal alliance: never attack an ally, even at -100 relations and 20:1 strength.
  const allied = evaluate(world({
    units: [...force("Aland", 20), ...force("Borduria", 1)],
    relations: [pair("Aland", "Borduria", -100)],
    agreements: [pact("entente", "alliance", ["Aland", "Borduria"])],
  }));
  assert.deepEqual([allied.eligible, allied.declare], [false, false]);
  assert.match(allied.reason, /friendly or allied|never attack an ally/i);
  // An ended alliance binds nobody.
  const ended = evaluate(world({
    units: [...force("Aland", 20), ...force("Borduria", 1)],
    relations: [pair("Aland", "Borduria", -100)],
    agreements: [pact("entente", "alliance", ["Aland", "Borduria"], { status: "ended" })],
  }));
  assert.deepEqual([ended.eligible, ended.declare], [true, true]);

  // A security alliance (an institution: areFriendly does not read it, isBoundToDefend does): never an ally.
  const institutional = evaluate(world({
    units: [...force("Aland", 20), ...force("Borduria", 1)],
    relations: [pair("Aland", "Borduria", -100)],
    institutions: { byId: { nato: institution("nato", "security_alliance", ["Aland", "Borduria"]) } },
  }));
  assert.deepEqual([institutional.eligible, institutional.declare], [false, false]);
  assert.match(institutional.reason, /ally|defend|friendly/i);

  // Co-belligerents on the same side of an active war: friendly, never attacked.
  const co = evaluate(world({
    units: [...force("Aland", 20), ...force("Borduria", 1)],
    relations: [pair("Aland", "Borduria", -100)],
    wars: [atWar("war-1", ["Aland", "Borduria"], ["Cisland"])],
  }));
  assert.deepEqual([co.eligible, co.declare], [false, false]);
  assert.match(co.reason, /friendly or allied|never attack an ally/i);

  // Already at war with the target.
  const pairWar = evaluate(world({
    units: [...force("Aland", 20), ...force("Borduria", 1)],
    relations: [pair("Aland", "Borduria", -100)],
    wars: [atWar("war-ab", ["Aland"], ["Borduria"])],
  }));
  assert.deepEqual([pairWar.eligible, pairWar.declare], [false, false]);
  assert.match(pairWar.reason, /already at war with Borduria/i);
  assert.equal(pairWar.existingWars, 1);

  // One offensive war at a time: an aggressor already fighting anybody may not open another.
  const busy = evaluate(world({
    units: [...force("Aland", 20), ...force("Borduria", 1), ...force("Cisland", 1)],
    relations: [pair("Aland", "Borduria", -100)],
    wars: [atWar("war-ac", ["Aland"], ["Cisland"])],
  }));
  assert.deepEqual([busy.eligible, busy.declare], [false, false]);
  assert.match(busy.reason, /already has an active war|one offensive war at a time/i);
  assert.equal(busy.existingWars, 1);
  // A defensive war counts too: being attacked does not license a second front.
  const defending = evaluate(world({
    units: [...force("Aland", 20), ...force("Borduria", 1), ...force("Cisland", 1)],
    relations: [pair("Aland", "Borduria", -100)],
    wars: [atWar("war-ca", ["Cisland"], ["Aland"])],
  }));
  assert.equal(defending.eligible, false);
  assert.equal(defending.declare, false);
  // An ended or ceasefire war is not an active war.
  for (const status of ["ended", "ceasefire"]) {
    const quiet = evaluate(world({
      units: [...force("Aland", 20), ...force("Borduria", 1), ...force("Cisland", 1)],
      relations: [pair("Aland", "Borduria", -100)],
      wars: [atWar("war-ac", ["Aland"], ["Cisland"], { status })],
    }));
    assert.deepEqual([quiet.eligible, quiet.declare, quiet.existingWars], [true, true, 0], status);
  }
});

// ---- evaluateWarDeclaration: the decision -----------------------------------------------

test("a clearly stronger country on bad terms declares; the score is expected gain minus risk", () => {
  const result = evaluate(base());
  assert.equal(result.eligible, true);
  assert.equal(result.declare, true);
  assert.equal(result.relation, -50);
  assert.equal(result.attackerStrength, 2);
  assert.equal(result.defenderStrength, 1);
  assert.equal(result.coalitionRisk, 0);
  assert.equal(result.weariness, 0);
  assert.equal(result.existingWars, 0);
  assert.equal(result.score, 22, "9 hostility + 10 edge + 3 target share - 0 risk");
  assert.equal(result.score, Number(result.score.toFixed(1)));
  assert.match(result.reason, /declare war on Borduria/i);
  assert.match(result.reason, /-50/);
  assert.equal(result.aggressor, "Aland");
  assert.equal(result.target, "Borduria");
  // Target itself is the first defender, at its own land power.
  assert.deepEqual(result.defenders, [{ name: "Borduria", weight: 1, likely: true, relation: null, via: null }]);
  assert.deepEqual(result.allies, []);
  // Deterministic: the same world and question answers the same, and nothing is written.
  const frozen = JSON.stringify(base());
  assert.deepEqual(evaluate(base()), evaluate(base()));
  assert.equal(JSON.stringify(base()), frozen);
  // date and round are accepted and do not change the policy.
  assert.deepEqual(evaluate(base(), { date: "2026-03-01", round: 7 }), result);
});

test("declare needs relation at or below minRelation, an edge of minRatio, and a score at or above minScore", () => {
  // Relations: -20 declares against a 2:1 target; -19 does not.
  const atEdge = evaluate(world({ units: [...force("Aland", 2), ...force("Borduria", 1)], relations: [pair("Aland", "Borduria", -20)] }));
  assert.deepEqual([atEdge.eligible, atEdge.declare, atEdge.relation], [true, true, -20]);
  const warm = evaluate(world({ units: [...force("Aland", 2), ...force("Borduria", 1)], relations: [pair("Aland", "Borduria", -19)] }));
  assert.deepEqual([warm.eligible, warm.declare, warm.relation], [true, false, -19]);
  assert.match(warm.reason, /relations with Borduria are not low enough/i);
  assert.equal(warm.score, 13, "the score alone would have allowed it: only relations stop it");

  // Strength: 4 vs 4 fails; 5 vs 4 passes at exactly 1.25x; 6 vs 5 fails at 1.2x.
  const equal = evaluate(world({ units: [...force("Aland", 4), ...force("Borduria", 4)], relations: [pair("Aland", "Borduria", -50)] }));
  assert.deepEqual([equal.eligible, equal.declare], [true, false]);
  assert.equal(equal.attackerStrength, 4);
  assert.equal(equal.defenderStrength, 4);
  assert.match(equal.reason, /not strong enough/i);
  assert.ok(equal.score >= WAR_POLICY.minScore, "only the ratio stops it");
  const exact = evaluate(world({ units: [...force("Aland", 5), ...force("Borduria", 4)], relations: [pair("Aland", "Borduria", -50)] }));
  assert.deepEqual([exact.eligible, exact.declare], [true, true]);
  assert.equal(exact.attackerStrength, 5);
  assert.equal(exact.defenderStrength, 4);
  const justShort = evaluate(world({ units: [...force("Aland", 6), ...force("Borduria", 5)], relations: [pair("Aland", "Borduria", -50)] }));
  assert.deepEqual([justShort.eligible, justShort.declare], [true, false]);
  assert.match(justShort.reason, /not strong enough/i);
  // No land power at all is never "stronger": a country with no formations (or no
  // formations left) does not declare war, even against another with none.
  const landless = evaluate(world({ units: [], relations: [pair("Aland", "Borduria", -100)] }));
  assert.deepEqual([landless.eligible, landless.declare, landless.attackerStrength, landless.defenderStrength], [true, false, 0, 0]);
  assert.match(landless.reason, /not strong enough/i);
  const disarmed = evaluate(world({
    units: [...force("Aland", 3, { status: "defeated" }), ...force("Borduria", 1)],
    relations: [pair("Aland", "Borduria", -100)],
  }));
  assert.deepEqual([disarmed.eligible, disarmed.declare, disarmed.attackerStrength], [true, false, 0]);
  assert.match(disarmed.reason, /not strong enough/i);

  // Score: weariness can pass the ratio and still sink the score (or the strength).
  const fresh = evaluate(world({ units: [...force("Aland", 2), ...force("Borduria", 1)], relations: [pair("Aland", "Borduria", -50)] }));
  assert.equal(fresh.declare, true);
  const weary60 = evaluate(world({ units: [...force("Aland", 2), ...force("Borduria", 1)], relations: [pair("Aland", "Borduria", -50)], warWeariness: [{ country: "Aland", value: 60 }] }));
  assert.equal(weary60.eligible, true);
  assert.equal(weary60.declare, false);
  assert.equal(weary60.weariness, 60);
  assert.equal(weary60.attackerStrength, 1.4, "2 x (1 - 0.5 x 0.6)");
  assert.equal(weary60.score, 6.5, "17.29 expected gain - 10.8 risk");
  assert.match(weary60.reason, /score too low/i);
  assert.ok(weary60.attackerStrength >= weary60.defenderStrength * WAR_POLICY.minRatio, "ratio passed: the score stops it");
  const weary40 = evaluate(world({ units: [...force("Aland", 2), ...force("Borduria", 1)], relations: [pair("Aland", "Borduria", -50)], warWeariness: [{ country: "Aland", value: 40 }] }));
  assert.deepEqual([weary40.declare, weary40.attackerStrength, weary40.score], [true, 1.6, 11.6]);
  const weary100 = evaluate(world({ units: [...force("Aland", 2), ...force("Borduria", 1)], relations: [pair("Aland", "Borduria", -50)], warWeariness: [{ country: "Aland", value: 100 }] }));
  assert.deepEqual([weary100.declare, weary100.attackerStrength, weary100.weariness], [false, 1, 100]);
  assert.match(weary100.reason, /not strong enough/i);
  assert.ok(weary100.score < 0, "a spent country's expected gain is negative after risk");
});

test("existing wars discount attacker strength as reported, even though they make the aggressor ineligible", () => {
  const state = world({
    units: [...force("Aland", 4), ...force("Borduria", 1), ...force("Cisland", 1)],
    relations: [pair("Aland", "Borduria", -50)],
    wars: [atWar("war-ac", ["Aland"], ["Cisland"])],
  });
  const result = evaluate(state);
  assert.equal(result.eligible, false);
  assert.equal(result.declare, false);
  assert.equal(result.existingWars, 1);
  assert.equal(result.attackerStrength, 2.67, "4 / (1 + 0.5 x 1)");
  assert.equal(result.defenderStrength, 1);
});

test("the human player as target carries playerTargetPenalty, whether passed in or named on the world", () => {
  const aiTarget = evaluate(base());
  assert.equal(aiTarget.declare, true);
  assert.equal(aiTarget.score, 22);

  const byOption = evaluate(base(), { player: "Borduria" });
  assert.equal(byOption.eligible, true);
  assert.equal(byOption.declare, false);
  assert.equal(byOption.score, aiTarget.score - WAR_POLICY.playerTargetPenalty, "the score is 15 lower against the player");
  assert.match(byOption.reason, /score too low/i);
  assert.match(byOption.reason, /player/i);
  assert.equal(evaluate(base(), { players: ["Borduria"] }).score, 7);
  // Other ways to name the human: a field on the world itself.
  for (const state of [
    base({ player: "Borduria" }),
    base({ playerCode: "Borduria" }),
    base({ playerPolity: "Borduria" }),
    base({ playerCountry: "Borduria" }),
    base({ players: ["Borduria"] }),
    base({ humanPolities: ["Borduria"] }),
    base({ humanCountries: ["Borduria"] }),
  ]) {
    const result = evaluate(state);
    assert.equal(result.score, 7, JSON.stringify({ player: state.player, players: state.players }));
    assert.equal(result.declare, false);
  }
  // A human country other than the target does not change the score.
  const otherHuman = evaluate(base(), { player: "Cisland" });
  assert.deepEqual([otherHuman.score, otherHuman.declare], [22, true]);
  // A marginal case: the AI declares on a 1.75:1 target it dislikes, but not on the player.
  const marginal = (over = {}) => world({
    units: [...force("Aland", 7), ...force("Borduria", 4)],
    relations: [pair("Aland", "Borduria", -25)],
    ...over,
  });
  const vsAi = evaluate(marginal());
  const vsPlayer = evaluate(marginal(), { player: "Borduria" });
  assert.ok(vsAi.score >= WAR_POLICY.minScore && vsAi.score < WAR_POLICY.minScore + WAR_POLICY.playerTargetPenalty, `AI score ${vsAi.score}`);
  assert.deepEqual([vsAi.declare, vsPlayer.declare], [true, false]);
  assert.equal(vsPlayer.score, Math.round((vsAi.score - WAR_POLICY.playerTargetPenalty) * 10) / 10);
});

test("the defensive coalition: likely allies add to defender strength and coalition risk; unlikely ones do not", () => {
  const alliedWorld = (over = {}) => world({
    units: [...force("Aland", 8), ...force("Borduria", 2), ...force("Cisland", 2)],
    relations: [pair("Aland", "Borduria", -50), pair("Borduria", "Cisland", 30)],
    agreements: [pact("pact", "alliance", ["Borduria", "Cisland"])],
    ...over,
  });
  // Cisland is bound to defend Borduria, on good terms, not weary: it is likely.
  const withAlly = evaluate(alliedWorld());
  assert.equal(withAlly.eligible, true);
  assert.equal(withAlly.declare, true);
  assert.equal(withAlly.attackerStrength, 8);
  assert.equal(withAlly.defenderStrength, 4, "Borduria 2 + Cisland 2");
  assert.equal(withAlly.coalitionRisk, 25, "Cisland's 2 is 25% of Aland's 8");
  assert.equal(withAlly.score, 13, "20.5 expected gain - 7.5 risk");
  assert.deepEqual(withAlly.defenders.map((entry) => [entry.name, entry.weight, entry.likely]), [["Borduria", 2, true], ["Cisland", 2, true]]);
  assert.deepEqual(withAlly.defenders[1].via, { kind: "agreement", id: "pact", title: "The pact treaty" });
  assert.deepEqual(withAlly.allies, []);

  // On bad terms with the country it is bound to, the ally is not likely: it does not count.
  const sour = evaluate(alliedWorld({ relations: [pair("Aland", "Borduria", -50), pair("Borduria", "Cisland", -60)] }));
  assert.equal(sour.declare, true);
  assert.equal(sour.defenderStrength, 2);
  assert.equal(sour.coalitionRisk, 0);
  assert.equal(sour.score, 30.5, "30.5 expected gain - 0 risk");
  assert.equal(sour.defenders.find((entry) => entry.name === "Cisland").likely, false);
  assert.equal(sour.defenders.find((entry) => entry.name === "Cisland").weight, 2, "still reported, just not counted");

  // Weary of war, the ally is not likely either.
  const wearyAlly = evaluate(alliedWorld({ warWeariness: [{ country: "Cisland", value: 80 }] }));
  assert.equal(wearyAlly.defenderStrength, 2);
  assert.equal(wearyAlly.coalitionRisk, 0);
  assert.equal(wearyAlly.defenders.find((entry) => entry.name === "Cisland").likely, false);

  // The target's own weariness is not the aggressor's; the defender's land power is not discounted.
  const wearyTarget = evaluate(alliedWorld({ warWeariness: [{ country: "Borduria", value: 100 }] }));
  assert.equal(wearyTarget.attackerStrength, 8);
  assert.equal(wearyTarget.defenderStrength, 4);
  assert.equal(wearyTarget.weariness, 0);
});

test("a defensive coalition can stop a declaration: by the ratio, or by coalition risk even when the ratio passes", () => {
  // 5 against 1 + 3 = 4 passes the 1.25x ratio exactly, but the 3-strong ally is 60% of the attacker's strength: too risky.
  const risky = evaluate(world({
    units: [...force("Aland", 5), ...force("Borduria", 1), ...force("Cisland", 3)],
    relations: [pair("Aland", "Borduria", -50), pair("Borduria", "Cisland", 30)],
    agreements: [pact("pact", "alliance", ["Borduria", "Cisland"])],
  }));
  assert.equal(risky.eligible, true);
  assert.equal(risky.attackerStrength, 5);
  assert.equal(risky.defenderStrength, 4);
  assert.equal(risky.coalitionRisk, 60);
  assert.equal(risky.declare, false);
  assert.match(risky.reason, /defensive coalition too strong/i);
  assert.ok(risky.coalitionRisk > WAR_POLICY.maxCoalitionRisk);

  // 4 against 1 + 3 = 4 fails the ratio outright.
  const outnumbered = evaluate(world({
    units: [...force("Aland", 4), ...force("Borduria", 1), ...force("Cisland", 3)],
    relations: [pair("Aland", "Borduria", -50), pair("Borduria", "Cisland", 30)],
    agreements: [pact("pact", "alliance", ["Borduria", "Cisland"])],
  }));
  assert.equal(outnumbered.declare, false);
  assert.equal(outnumbered.defenderStrength, 4);
  assert.match(outnumbered.reason, /not strong enough/i);
  // 10 against 1 + 3 = 4: strong enough and the coalition is only 30% of its strength.
  const strong = evaluate(world({
    units: [...force("Aland", 10), ...force("Borduria", 1), ...force("Cisland", 3)],
    relations: [pair("Aland", "Borduria", -50), pair("Borduria", "Cisland", 30)],
    agreements: [pact("pact", "alliance", ["Borduria", "Cisland"])],
  }));
  assert.deepEqual([strong.declare, strong.defenderStrength, strong.coalitionRisk], [true, 4, 30]);
  assert.ok(strong.score >= WAR_POLICY.minScore);
});

test("an ally friendly with or bound to the aggressor stands aside, and the aggressor's own allies are reported but do not join", () => {
  // Cisland is allied to both Aland and Borduria: bound to both sides, it stands aside.
  const boundBoth = evaluate(world({
    units: [...force("Aland", 8), ...force("Borduria", 2), ...force("Cisland", 2)],
    relations: [pair("Aland", "Borduria", -50), pair("Borduria", "Cisland", 30), pair("Aland", "Cisland", 40)],
    agreements: [pact("pact-bc", "alliance", ["Borduria", "Cisland"]), pact("pact-ac", "alliance", ["Aland", "Cisland"])],
  }));
  assert.equal(boundBoth.declare, true);
  assert.equal(boundBoth.defenderStrength, 2, "Cisland stands aside");
  assert.equal(boundBoth.coalitionRisk, 0);
  assert.equal(boundBoth.defenders.find((entry) => entry.name === "Cisland").likely, false);

  // Cisland is bound to defend Aland by an institution and to defend Borduria by pact: again it stands aside.
  const boundAggressor = evaluate(world({
    units: [...force("Aland", 8), ...force("Borduria", 2), ...force("Cisland", 2)],
    relations: [pair("Aland", "Borduria", -50), pair("Borduria", "Cisland", 30)],
    agreements: [pact("pact-bc", "alliance", ["Borduria", "Cisland"])],
    institutions: { byId: { nato: institution("nato", "security_alliance", ["Aland", "Cisland"]) } },
  }));
  assert.equal(boundAggressor.declare, true);
  assert.equal(boundAggressor.defenderStrength, 2);
  assert.equal(boundAggressor.defenders.find((entry) => entry.name === "Cisland").likely, false);

  // An ally already at war with the target cannot come to its defence (bound by a
  // defence pact, which does not make the two friendly, while they fight each other).
  const fightingTarget = evaluate(world({
    units: [...force("Aland", 8), ...force("Borduria", 2), ...force("Cisland", 2)],
    relations: [pair("Aland", "Borduria", -50), pair("Borduria", "Cisland", 30)],
    institutions: { byId: { pact: institution("pact", "defense_pact", ["Borduria", "Cisland"]) } },
    wars: [atWar("war-bc", ["Borduria"], ["Cisland"])],
  }));
  assert.equal(fightingTarget.defenderStrength, 2);
  assert.equal(fightingTarget.defenders.find((entry) => entry.name === "Cisland").likely, false);
  // (The target is at war already, but that is not the aggressor's war; Aland is free to declare.)
  assert.equal(fightingTarget.eligible, true);
  assert.equal(fightingTarget.existingWars, 0);

  // The aggressor's own allies: defendersOf(aggressor), reported with weight and relation; they do not join the attack.
  const withOwnAllies = evaluate(world({
    units: [...force("Aland", 8), ...force("Borduria", 1), ...force("Cisland", 2)],
    relations: [pair("Aland", "Borduria", -50), pair("Aland", "Cisland", 10)],
    agreements: [pact("pact-ac", "alliance", ["Aland", "Cisland"])],
  }));
  assert.equal(withOwnAllies.declare, true);
  assert.equal(withOwnAllies.attackerStrength, 8, "allies do not add to the attacker's strength");
  assert.equal(withOwnAllies.defenderStrength, 1);
  assert.deepEqual(withOwnAllies.allies.map((entry) => [entry.name, entry.weight, entry.relation]), [["Cisland", 2, 10]]);
  assert.deepEqual(withOwnAllies.allies[0].via, { kind: "agreement", id: "pact-ac", title: "The pact-ac treaty" });
});

test("one line explains every refusal, and malformed worlds never throw", () => {
  const cases = [
    [base({ relations: [] }), /sandbox/i],
    [base({ agreements: [pact("p", "alliance", ["Aland", "Borduria"])] }), /ally|friendly/i],
    [base({ wars: [atWar("w", ["Aland"], ["Borduria"])] }), /already at war/i],
    [base({ relations: [pair("Aland", "Borduria", 0)] }), /not low enough/i],
    [world({ units: [...force("Aland", 1), ...force("Borduria", 1)], relations: [pair("Aland", "Borduria", -50)] }), /not strong enough/i],
  ];
  for (const [state, pattern] of cases) {
    const result = evaluate(state);
    assert.equal(result.declare, false, String(pattern));
    assert.equal(typeof result.reason, "string");
    assert.ok(result.reason.length > 8, String(pattern));
    assert.match(result.reason, pattern);
  }
  // Malformed worlds and options.
  const malformed = [
    null,
    undefined,
    {},
    [],
    { units: "not-a-list", relations: {}, wars: 5, agreements: [], institutions: null },
    { units: [null, 5, { id: "u" }], relations: [{ a: 1, b: 2, score: "bad" }], wars: [null, "x"], agreements: [null] },
  ];
  for (const state of malformed) {
    const result = evaluateWarDeclaration(state, { aggressor: "Aland", target: "Borduria", date: "2026-01-01", round: 2 });
    assert.equal(result.eligible, false);
    assert.equal(result.declare, false);
    assert.equal(result.relation, null);
    assert.equal(typeof result.score, "number");
    assert.ok(Number.isFinite(result.score));
    assert.equal(typeof result.reason, "string");
    assert.ok(Array.isArray(result.defenders));
    assert.ok(Array.isArray(result.allies));
  }
  assert.equal(evaluateWarDeclaration(undefined, undefined).eligible, false);
  // No aggressive country at all: an empty world never declares war.
  assert.equal(evaluateWarDeclaration({}, { aggressor: "Aland", target: "Borduria" }).declare, false);
});
