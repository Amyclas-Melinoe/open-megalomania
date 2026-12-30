/*! Open Megalomania — fork: war declaration policy and defensive coalitions (pure) © 2026 Nicholas Krol, AGPL-3.0-or-later; see LICENSE. */
// Stage 4: an AI country declares war only when it makes sense. This module is
// the rule the deterministic staff (runtime/operationalStaff.js), the model
// bridge and any other caller ask before opening a war:
//
//   relationScoreOf      the bilateral score from world.relations, or null
//                        when the world keeps no relation data for the pair
//                        (Tiny Planet is a sandbox: no relations -> no wars)
//   landPowerOf          a country's land formations, weighted by echelon,
//                        strength and readiness, plus its garrisons
//   defensiveCoalitionOf who is bound to defend a target and whether it would
//                        actually come (the existing alliances.js honour rule)
//   evaluateWarDeclaration  eligible? does it make sense? what would it cost?
//
// A declaration is never allowed against someone the aggressor is friendly or
// allied with (areFriendly, defendersOf / isBoundToDefend), never while the
// aggressor already fights a war (one offensive war at a time), never without
// relation data, and never against a target already at war with it.
//
// Power is compared after the aggressor's own weariness and existing wars have
// discounted it, against the target plus the defenders likely to honour their
// bond. The score is expected gain minus risk; attacking the human player's
// country carries an extra penalty (the human is named by the caller's
// `player`/`players` option, or by world.player / world.playerPolity /
// world.players where the caller stores it). Everything is deterministic and
// never throws on a malformed world.
//
// Pure, and loads in plain Node.

import { defendersOf, honoursCall, isBoundToDefend } from "./alliances.js";
import { areFriendly, warBetween } from "./unitMapOrders.js";
import { echelonWeight, maneuverClassOf } from "./unitEchelons.js";
import { wearinessOf } from "./warWeariness.js";
import { startingWearinessOf } from "./militaryStats.js";

const clean = (value, most = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const numberOr = (value, fallback) => {
  if (value === null || value === undefined || value === "") return fallback;
  const read = Number(value);
  return Number.isFinite(read) ? read : fallback;
};
const clamp = (value, least, most) => Math.min(most, Math.max(least, value));
const roundTo = (value, places = 2) => {
  const factor = 10 ** places;
  return Math.round((Number.isFinite(value) ? value : 0) * factor) / factor;
};

// The policy's numbers. `minRelation`, `minScore`, `minRatio` and
// `playerTargetPenalty` are the contract's; the rest are the tuning of the
// expected-gain-minus-risk score and of the strength discounts. Kept frozen so
// callers may read them but not drift them.
export const WAR_POLICY = Object.freeze({
  // A pair must be at or below this relation score to be worth a war.
  minRelation: -20,
  // The expected gain minus risk must reach this score.
  minScore: 8,
  // The aggressor's discounted strength must be at least this many times the
  // target plus its likely defenders.
  minRatio: 1.25,
  // Extra score cost when the target is the human player's country.
  playerTargetPenalty: 15,
  // The likely third-party defenders' weight may not exceed this share (0-100)
  // of the aggressor's discounted strength.
  maxCoalitionRisk: 50,
  // Weariness (0-100) and existing wars discount the aggressor's land power.
  wearinessStrengthCost: 0.5,
  existingWarStrengthCost: 0.5,
  // And they cost score as well.
  wearinessScoreCost: 18,
  existingWarScoreCost: 12,
  coalitionScoreCost: 30,
  // Expected gain: hostility of relations, relative power edge, and how much
  // of the aggressor's own weight the target is worth. Weights sum to 50.
  gainHostilityWeight: 24,
  gainEdgeWeight: 20,
  gainTargetWeight: 6,
  relationSpan: 80,
  edgeSpan: 2,
  // How much each land arm counts in landPowerOf (garrisons defend, so they
  // count too, at a lower rate; artillery supports at a lower rate).
  classWeights: Object.freeze({
    infantry: 1,
    irregular: 0.9,
    armour: 1.2,
    mechanized: 1.15,
    artillery: 0.8,
    garrison: 0.5,
  }),
  // A routed formation is still on the map, but only a fraction of a force.
  routedFactor: 0.35,
});

// ---- relation ---------------------------------------------------------------------------

// The score of the two countries' relation, -100..100, from world.relations
// ({ a, b, score } in either order). Null when the world keeps no relation
// record for the pair: no relation data means no war (Tiny Planet stays a
// sandbox until attacked, dragged in by allies, or the model declares).
export const relationScoreOf = (world, a, b) => {
  const first = fold(a);
  const second = fold(b);
  if (!first || !second || first === second) return null;
  for (const row of list(world?.relations)) {
    if (!row || typeof row !== "object") continue;
    const x = fold(row.a);
    const y = fold(row.b);
    if ((x === first && y === second) || (x === second && y === first)) {
      return clamp(numberOr(row.score, 0), -100, 100);
    }
  }
  return null;
};

// ---- land power -------------------------------------------------------------------------

const isActiveWar = (war) => Boolean(war) && typeof war === "object" && fold(war.status || "active") === "active";
const sideHas = (side, name) => list(side).some((entry) => fold(entry) === fold(name));
const ownerOfUnit = (unit) => clean(unit?.ownerCode || unit?.owner || unit?.ownerName || unit?.code);

// The active wars a country is fighting in (as either side).
const activeWarsOf = (world, name) => {
  const wanted = fold(name);
  if (!wanted) return [];
  return list(world?.wars).filter((war) => isActiveWar(war) && (sideHas(war.sideA, wanted) || sideHas(war.sideB, wanted)));
};

// A country's land power: every land formation it owns, weighted by its
// echelon (battalion 1, brigade 3, division 9), its strength and its readiness,
// times the arm's class weight; garrisons count as defensive land power.
// Defeated formations count nothing; routed ones count at routedFactor.
//   excludeWarWith   optional owner name (or array of names) whose formations
//                    are left out of the total
export const landPowerOf = (world, polity, { excludeWarWith = null } = {}) => {
  const wanted = fold(polity);
  if (!wanted) return 0;
  const excluded = new Set((Array.isArray(excludeWarWith) ? excludeWarWith : [excludeWarWith]).map(fold).filter(Boolean));
  let total = 0;
  for (const unit of list(world?.units)) {
    if (!unit || typeof unit !== "object") continue;
    const owner = fold(ownerOfUnit(unit));
    if (owner !== wanted || excluded.has(owner)) continue;
    const type = fold(unit.type);
    if (type === "naval" || type === "air") continue;
    const klass = maneuverClassOf(unit) || (type === "" || type === "garrison" ? "infantry" : "");
    if (!klass || klass === "air" || klass === "naval") continue;
    if (fold(unit.status) === "defeated") continue;
    const strength = clamp(numberOr(unit.strength, 100), 0, 100);
    const readiness = clamp(numberOr(unit.readiness, 100), 0, 100);
    if (!(strength > 0) || !(readiness > 0)) continue;
    const statusFactor = fold(unit.status) === "routed" ? WAR_POLICY.routedFactor : 1;
    const classWeight = WAR_POLICY.classWeights[klass] ?? 1;
    total += echelonWeight(unit) * (strength / 100) * (readiness / 100) * classWeight * statusFactor;
  }
  return roundTo(total, 2);
};

// ---- defensive coalition ----------------------------------------------------------------

const wearinessFor = (world, name) => {
  const game = wearinessOf(world?.warWeariness, name);
  if (game > 0) return clamp(game, 0, 100);
  try {
    const start = startingWearinessOf(world);
    const value = typeof start === "function" ? Number(start(name)) : NaN;
    return Number.isFinite(value) ? clamp(value, 0, 100) : 0;
  } catch {
    return 0;
  }
};

// Who is bound to defend a target, and whether each would actually come.
// `likely` is the existing alliances.js honour rule (honoursCall: relation to
// the defender at or above HONOUR_RELATION_LEAST, weariness below
// HONOUR_WEARINESS_MOST); `weight` is the ally's land power; `via` is the bond
// defendersOf found. Strongest first, then by name, so the list is stable.
// Returns [] for a missing target or a world with no bonds.
export const defensiveCoalitionOf = (world, target) => {
  const wanted = clean(target);
  if (!wanted) return [];
  return defendersOf(world, wanted)
    .map((entry) => {
      const name = clean(entry.ally);
      const relation = relationScoreOf(world, name, wanted);
      return {
        name,
        weight: landPowerOf(world, name),
        likely: honoursCall({ relation: relation ?? 0, weariness: wearinessOf(world?.warWeariness, name) }),
        relation,
        via: entry.via,
      };
    })
    .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name));
};

// ---- the policy -------------------------------------------------------------------------

// Who the humans are, for the player-target penalty: the caller's option wins,
// else the names the world itself carries (world.player / playerCode /
// playerPolity / playerCountry / players / humanPolities / humanCountries).
const playersIn = (world, options = {}) => {
  const out = new Set();
  const add = (value) => {
    if (Array.isArray(value)) {
      for (const entry of value) add(entry);
      return;
    }
    if (value && typeof value === "object") {
      // (A player record rather than a name: read its country/polity/name.)
      add(value.country);
      add(value.polity);
      add(value.name);
      return;
    }
    const key = fold(value);
    if (key) out.add(key);
  };
  for (const source of [options.player, options.players, options.humans, options.humanCountries]) add(source);
  for (const source of [world?.player, world?.playerCode, world?.playerPolity, world?.playerCountry, world?.players, world?.humanPolities, world?.humanCountries]) add(source);
  return out;
};

// Whether the aggressor may declare war on the target, and whether it makes
// sense. Returns:
//   aggressor, target        the cleaned names asked about
//   eligible                 structural gate: relation data exists, not the
//                            same country, not friendly/allied/co-belligerent,
//                            not already at war with each other, aggressor not
//                            already fighting a war, target not bound to defend
//                            the aggressor
//   declare                  eligible AND low enough relations, strong enough
//                            after weariness and existing wars, the expected
//                            score at or above minScore, and the defensive
//                            coalition's risk acceptable
//   score                    expected gain minus risk (rounded to 0.1)
//   relation                 the bilateral score, or null without relation data
//   attackerStrength         aggressor land power, discounted for weariness and
//                            existing wars
//   defenderStrength         target land power + likely defenders' land power
//   coalitionRisk            0-100: likely third-party defenders' power as a
//                            share of attackerStrength (capped at 100)
//   defenders                [target itself, ...defensiveCoalitionOf(target)],
//                            each { name, weight, likely, relation, via }; an
//                            ally friendly with / bound to the aggressor, or
//                            already fighting the target, is marked not likely
//   allies                   defendersOf(aggressor), each { name, weight,
//                            relation, via }: they do not join an offensive war,
//                            but are reported as a deterrent
//   weariness                0-100, the aggressor's
//   existingWars             how many active wars the aggressor is already in
//   reason                   one line: why war is declared, or why not
export const evaluateWarDeclaration = (world, { aggressor = "", target = "", date = "", round = 0, ...options } = {}) => {
  void date;
  void round;
  const a = clean(aggressor);
  const b = clean(target);
  const relation = relationScoreOf(world, a, b);
  const aggressorPower = landPowerOf(world, a);
  const targetPower = landPowerOf(world, b);
  const weariness = wearinessFor(world, a);
  const warIds = activeWarsOf(world, a);
  const existingWars = warIds.length;
  const strengthFactor = clamp(1 - WAR_POLICY.wearinessStrengthCost * (weariness / 100), 0.1, 1)
    / (1 + WAR_POLICY.existingWarStrengthCost * existingWars);
  const attackerStrength = roundTo(aggressorPower * strengthFactor, 2);
  const humanTarget = playersIn(world, options).has(fold(b));

  const warPair = a && b ? warBetween(world, a, b) : null;
  const same = Boolean(a && b) && fold(a) === fold(b);
  const friendly = Boolean(a && b) && !same && areFriendly(world, a, b);
  const aggressorBound = Boolean(a && b) && !same && isBoundToDefend(world, a, b);
  const targetBound = Boolean(a && b) && !same && isBoundToDefend(world, b, a);

  // The target itself, then who is bound to defend it. A defender that is
  // already friendly with (or bound to) the aggressor, or already fighting the
  // target, stands aside and is not likely.
  const coalition = b ? defensiveCoalitionOf(world, b) : [];
  const self = { name: b, weight: targetPower, likely: true, relation: null, via: null };
  const defenders = [
    ...(b ? [self] : []),
    ...coalition.map((entry) => {
      const standsAside = fold(entry.name) === fold(a)
        || areFriendly(world, entry.name, a)
        || isBoundToDefend(world, entry.name, a)
        || Boolean(warBetween(world, entry.name, b));
      return { ...entry, likely: Boolean(entry.likely) && !standsAside };
    }),
  ];
  const likelyDefenderPower = roundTo(defenders.filter((entry) => entry !== self && entry.likely).reduce((sum, entry) => sum + entry.weight, 0), 2);
  const defenderStrength = roundTo(targetPower + likelyDefenderPower, 2);
  const coalitionRisk = attackerStrength > 0
    ? roundTo(clamp((100 * likelyDefenderPower) / attackerStrength, 0, 100), 1)
    : (likelyDefenderPower > 0 ? 100 : 0);

  // Expected gain: low relations, a clear power edge, and a target worth taking.
  const hostility = relation === null ? 0 : clamp((WAR_POLICY.minRelation - relation) / WAR_POLICY.relationSpan, 0, 1);
  const edge = defenderStrength > 0
    ? clamp((attackerStrength / defenderStrength - 1) / WAR_POLICY.edgeSpan, 0, 1)
    : (attackerStrength > 0 ? 1 : 0);
  const targetShare = attackerStrength > 0 ? clamp(targetPower / attackerStrength, 0, 1) : 0;
  const expectedGain = WAR_POLICY.gainHostilityWeight * hostility
    + WAR_POLICY.gainEdgeWeight * edge
    + WAR_POLICY.gainTargetWeight * targetShare;
  const defenderShare = attackerStrength > 0 ? clamp(likelyDefenderPower / attackerStrength, 0, 1) : (likelyDefenderPower > 0 ? 1 : 0);
  const risk = WAR_POLICY.coalitionScoreCost * defenderShare
    + WAR_POLICY.wearinessScoreCost * (weariness / 100)
    + WAR_POLICY.existingWarScoreCost * existingWars
    + (humanTarget ? WAR_POLICY.playerTargetPenalty : 0);
  const score = roundTo(expectedGain - risk, 1);

  const allies = (a ? defendersOf(world, a) : [])
    .map((entry) => ({
      name: clean(entry.ally),
      weight: landPowerOf(world, entry.ally),
      relation: relationScoreOf(world, entry.ally, a),
      via: entry.via,
    }))
    .sort((x, y) => y.weight - x.weight || x.name.localeCompare(y.name));

  // Structural eligibility first: the reasons no amount of strength can cure.
  let ineligible = "";
  if (!a || !b) ineligible = "no aggressor or target named";
  else if (same) ineligible = `${a} cannot declare war on itself`;
  else if (relation === null) ineligible = `no relation data between ${a} and ${b} (sandbox)`;
  else if (friendly || aggressorBound) ineligible = `${a} and ${b} are friendly or allied; never attack an ally`;
  else if (targetBound) ineligible = `${b} is bound to defend ${a}; never attack a defensive ally`;
  else if (warPair) ineligible = `${a} is already at war with ${b}`;
  else if (existingWars > 0) ineligible = `${a} already has an active war (one offensive war at a time)`;

  const eligible = ineligible === "";
  let declare = false;
  let reason = ineligible;
  if (eligible) {
    if (relation > WAR_POLICY.minRelation) {
      reason = `relations with ${b} are not low enough (${relation} > ${WAR_POLICY.minRelation})`;
    } else if (!(attackerStrength > 0) || attackerStrength < defenderStrength * WAR_POLICY.minRatio) {
      reason = `not strong enough: attacker ${attackerStrength} against defender ${defenderStrength} x ${WAR_POLICY.minRatio}`;
    } else if (coalitionRisk > WAR_POLICY.maxCoalitionRisk) {
      reason = `defensive coalition too strong: risk ${coalitionRisk} > ${WAR_POLICY.maxCoalitionRisk}`;
    } else if (score < WAR_POLICY.minScore) {
      reason = `score too low: ${score} < ${WAR_POLICY.minScore}${humanTarget ? " (target is the player)" : ""}`;
    } else {
      declare = true;
      const ratio = defenderStrength > 0 ? `${roundTo(attackerStrength / defenderStrength, 2)}x` : "unopposed";
      reason = `declare war on ${b}: relations ${relation}, strength ${ratio}, coalition risk ${coalitionRisk}, score ${score}`;
    }
  }

  return {
    aggressor: a,
    target: b,
    eligible,
    declare,
    score,
    relation,
    attackerStrength,
    defenderStrength,
    coalitionRisk,
    defenders,
    allies,
    weariness: roundTo(weariness, 1),
    existingWars,
    reason,
  };
};
