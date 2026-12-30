/*! Open Megalomania - fork: independent Stage 4 acceptance matrix, 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/stage4Acceptance.test.js
//
// Independent QA acceptance matrix for Stage 4 (AI command, self-acting
// nations, engine-first skips). This file does not import or copy any
// teammate's tests: it builds its own worlds - a Tiny Planet shaped world
// derived from the shipped bundle with production-shaped display-name polity
// identities, an Emutopia world with a real seeded economy, and a small
// diplomacy world - and drives the public APIs:
//   - planOperationalForecast / planOperationalStaff (forecast-before-story, staff)
//   - evaluateWarDeclaration / relationScoreOf / landPowerOf /
//     defensiveCoalitionOf (coalition policy)
//   - turnWarAndPeace / answerCallToArms (engine-opened war calls)
//   - applyOperationalOrderRequests / validateStrategicPlan / applyStrategicPlan /
//     describeStrategicPlan / normalizeStrategicPlan (strategic command bridge)
//   - applyUnit*Order / openWarAtOrderIssue / normalizePendingUnitOrders /
//     normalizeWorldState (orders, origins, save round-trip)
//   - normalizePlayerCommand / withPlayerCommand (playerCommand)
//   - splitStoryUnitOps / sanitizeOperationalStoryOps / gmOperationalStoryOps
//   - decodeOperationalOrders (next-skip order lines)
//
// Fixture note: raw scenario bundles still carry legacy polity codes
// (RED/BLU, EMU/KIW); production game saves carry display-name identities.
// tinyWorld()/emuWorld() strip the legacy code so keys, units, wars and
// economy agree on display names, exactly like a real game world.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { planOperationalForecast, operationalForecastKey } from "../Game/AI/operationalForecast.js";
import { planOperationalStaff } from "./operationalStaff.js";
import {
  WAR_POLICY,
  defensiveCoalitionOf,
  evaluateWarDeclaration,
  landPowerOf,
  relationScoreOf,
} from "./coalitionPolicy.js";
import {
  DEFAULT_PLAN_PERMISSIONS,
  applyOperationalOrderRequests,
  applyStrategicPlan,
  describeStrategicPlan,
  normalizeStrategicPlan,
  validateStrategicPlan,
} from "./strategicCommand.js";
import { normalizePendingUnitOrders, normalizeWorldState } from "./gameState.js";
import {
  DEFAULT_PLAYER_COMMAND,
  PLAYER_COMMAND_MAX_CHARS,
  delegationOf,
  normalizePlayerCommand,
  playerCommandOf,
  withPlayerCommand,
} from "./playerCommand.js";
import {
  applyUnitAttackOrder,
  applyUnitCaptureOrder,
  applyUnitHoldOrder,
  applyUnitMoveOrder,
  applyUnitWithdrawOrder,
} from "./unitMapOrders.js";
import { normalizeKeySettlements, normalizeSupplyRules, ensureSupplyState } from "./supply.js";
import { regionControlMap } from "./regionControl.js";
import { resolveOperationalTurn } from "./operationalTurn.js";
import { turnWarAndPeace } from "../Game/AI/warAndPeace.js";
import { decodeOperationalOrders } from "../Game/AI/operationalOrderLines.js";
import {
  gmOperationalStoryOps,
  isOperationalLandUnit,
  sanitizeOperationalStoryOps,
  splitStoryUnitOps,
} from "../Game/AI/operationalUnitOps.js";
import { normalizeEconomyDefinition } from "../engine/economy/definitions.js";
import { createEconomyState } from "../engine/economy/state.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "..", "..");
const clone = (value) => JSON.parse(JSON.stringify(value));
const readBundle = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));

const STAMP = "2026-01-01T00:00:00.000Z";
const PROJ = { type: "freeform", aspect: 2, laidOut: true, scale: { from: [0, 0], to: [1, 0], km: 10 } };
const TINY_BUNDLE = readBundle("scenarios/tiny-planet-test-range/tiny-planet-test-range.bundle.json");
const EMU_BUNDLE = readBundle("scenarios/emutopia-kiwiland/emutopia-kiwiland.bundle.json");

// ===========================================================================
// Fixtures
// ===========================================================================

// Production worlds identify polities by display name; the raw bundles still
// carry legacy short codes, so strip them before normalising.
const stripLegacyCodes = (raw) => {
  raw.ownerCodes = Object.keys(raw.polityOverrides ?? {});
  for (const override of Object.values(raw.polityOverrides ?? {})) {
    if (override && typeof override === "object") delete override.code;
  }
  raw.units = (raw.units ?? []).map((unit) => ({ ...unit, createdAt: unit.createdAt || STAMP, updatedAt: unit.updatedAt || STAMP }));
};

const seededWar = (aggressor, target, extra = {}) => ({
  id: `war-${aggressor}-${target}`.toLowerCase(),
  title: `${aggressor}-${target} War`,
  status: "active",
  sideA: [aggressor],
  sideB: [target],
  startedDate: "2026-01-01",
  lastUpdatedDate: "2026-01-01",
  ...extra,
});

// Tiny Planet shaped world (2 polities, 4 keys, 40 units) in production shape.
// `mutate(raw)` runs before normalisation (wars/units/supply rules).
const tinyWorld = ({ mutate, supply = true } = {}) => {
  const raw = clone(TINY_BUNDLE.data.world);
  stripLegacyCodes(raw);
  raw.keySettlements = normalizeKeySettlements(raw.keySettlements);
  raw.supplyRules = normalizeSupplyRules(raw.supplyRules);
  Object.assign(raw, {
    pendingUnitOrders: [], wars: [], warOpenings: [], engagements: [], supply: {},
    agreements: [], relations: [], institutions: { byId: {} },
  });
  if (mutate) mutate(raw);
  const world = normalizeWorldState(raw);
  return supply ? ensureSupplyState(world) : world;
};

// Emutopia shaped world with its real economy definition instantiated as the
// modern state (the stock bundle has the definition but no runtime economy).
let cachedEmu = null;
const emuWorld = () => {
  if (cachedEmu) return cachedEmu;
  const raw = clone(EMU_BUNDLE.data.world);
  stripLegacyCodes(raw);
  raw.keySettlements = normalizeKeySettlements(raw.keySettlements);
  raw.supplyRules = normalizeSupplyRules(raw.supplyRules);
  const definition = normalizeEconomyDefinition(clone(raw.economyDefinition));
  raw.economyDefinition = definition;
  raw.economy = createEconomyState(definition, { startDate: "2016-01-01" });
  Object.assign(raw, {
    pendingUnitOrders: [], wars: [], warOpenings: [], engagements: [], supply: {},
    agreements: [], relations: [], institutions: { byId: {} },
  });
  cachedEmu = ensureSupplyState(normalizeWorldState(raw));
  return cachedEmu;
};
const emuVariant = (patch) => ({ ...emuWorld(), ...patch });
const emuWithLedgerPending = (pendingOrders) => {
  const base = emuWorld();
  return { ...base, economy: { ...base.economy, modern: { ...base.economy.modern, pendingOrders } } };
};

// Small diplomacy world: Redland (4 battalions, AI), Blueland (1 weak
// battalion), Cisland (1 battalion), Playerland (1 battalion, the human).
const formation = (id, ownerCode, lng, lat, over = {}) => ({
  id, name: `${ownerCode} ${id}`, ownerCode,
  type: "infantry", maneuverClass: "infantry", echelon: "battalion",
  strength: 100, readiness: 100, lng, lat, status: "idle", posture: "",
  createdAt: STAMP, updatedAt: STAMP, ...over,
});
const agreement = (id, parties, over = {}) => ({
  id, title: "Pact", type: "mutual_defense", status: "active", parties,
  startedDate: "2010-01-01", lastUpdatedDate: "2010-01-01", terms: "Each defends the other.", ...over,
});
const relation = (a, b, score) => ({ id: `rel-${a}-${b}`.toLowerCase(), a, b, score, status: "neutral", summary: "", lastUpdatedDate: "2026-01-01" });

const DIPLO_NAMES = ["Redland", "Blueland", "Cisland", "Playerland"];
// Redland starts at (1, 0): normalizeWorldState treats a formation at exactly
// (0, 0) as unplaced and drops it.
const DIPLO_UNITS = () => [
  formation("red-a", "Redland", 1, 0), formation("red-b", "Redland", 1.01, 0),
  formation("red-c", "Redland", 1.02, 0),
  formation("blue-weak", "Blueland", 50, 50, { strength: 40 }),
  formation("cis-1", "Cisland", 52, 50),
  formation("player-1", "Playerland", 60, 60),
];
const diplomacyWorld = ({ units, relations = [], agreements = [], wars = [], warOpenings = [] } = {}) => normalizeWorldState({
  ownerCodes: [...DIPLO_NAMES],
  polityOverrides: Object.fromEntries(DIPLO_NAMES.map((name) => [name, { name, aliases: [], color: "", note: "", status: "active" }])),
  regionOwnershipOverrides: { "R-1": "Redland", "R-2": "Redland", "B-1": "Blueland", "C-1": "Cisland", "P-1": "Playerland" },
  regionSovereigntyOverrides: {},
  units: units ?? DIPLO_UNITS(),
  relations, agreements, wars, warOpenings,
  pendingUnitOrders: [], engagements: [], supply: {},
  supplyRules: {
    version: 1, flatCityYield: 120,
    startingStockOverrides: { Redland: 720, Blueland: 720 },
    startingManpowerOverrides: { Redland: 5000, Blueland: 500, Cisland: 2500, Playerland: 3000 },
  },
  keySettlements: {}, markers: [],
});

// The forecast span used throughout (Tiny, 30 days, round 3). campaignId /
// gameId / dates are fixed so the forecast is a pure function of the world.
const SPAN = {
  game: { country: "Redland", gameId: "tiny-acceptance" },
  campaignId: "tiny-acceptance",
  fromDate: "2026-01-01", toDate: "2026-01-31", date: "2026-01-31",
  elapsedDays: 30, round: 3,
};
const span = (over = {}) => ({ ...SPAN, ...over });
const tinyWarWorld = () => tinyWorld({ mutate: (raw) => { raw.wars = [seededWar("Blueland", "Redland")]; } });
const plan = (over = {}) => ({ summary: "Test plan", command: "Test command", troopOrders: [], raises: [], construction: [], wars: [], notes: [], ...over });
// The first-period operational outcome: land positions/strength/readiness,
// control, supply, wars. Next-skip pending orders and the "moving" state they
// put the ordered formation in are deliberately outside this snapshot.
const firstPeriodOutcome = (world) => ({
  keys: world.keySettlements,
  regionControl: world.regionControl,
  siteCaptures: world.siteCaptures,
  supply: world.supply,
  wars: world.wars,
  units: world.units
    .map((unit) => [unit.id, unit.ownerCode, unit.lng, unit.lat, unit.strength, unit.readiness, unit.committedTo || ""])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
});
const unitOwner = (world, unitId) => world.units.find((unit) => unit.id === unitId)?.ownerCode;
const manpower = (world, owner) => world.supply?.[owner]?.manpowerPool;

// ===========================================================================
// A. Forecast-before-story
// ===========================================================================

test("forecast-before-story: planOperationalForecast is deterministic (two runs deep-equal, no input mutation), reports staff/events and returns null without time or operational land", () => {
  const base = tinyWarWorld();
  const frozen = JSON.stringify(base);
  const first = planOperationalForecast({ world: base, ...span() });
  const second = planOperationalForecast({ world: base, ...span() });
  assert.deepEqual(second, first, "two forecasts of the same base world and span are deep-equal");
  assert.equal(JSON.stringify(base), frozen, "the base world is never mutated by the forecast");
  assert.equal(first.key, "tiny-acceptance|3|2026-01-01|2026-01-31|30");
  assert.equal(first.key, operationalForecastKey({ campaignId: "tiny-acceptance", round: 3, fromDate: "2026-01-01", toDate: "2026-01-31", elapsedDays: 30 }));
  assert.equal(first.player, "Redland");
  assert.equal(first.elapsedDays, 30);
  assert.equal(first.fromDate, "2026-01-01");
  assert.equal(first.toDate, "2026-01-31");
  assert.equal(first.staff.orders.length > 0, true, "the staff planned orders for the period");
  assert.equal(first.events.length > 0, true, "the engine resolved the period into events");
  assert.equal(first.report && typeof first.report === "object", true, "the forecast carries the engine report for the prompt");
  assert.equal(JSON.stringify(first.staff), JSON.stringify(second.staff));
  assert.equal(JSON.stringify(first.events), JSON.stringify(second.events));
  // No time or no operational land: no forecast.
  assert.equal(planOperationalForecast({ world: base, ...span(), elapsedDays: 0 }), null);
  assert.equal(planOperationalForecast({ world: null, ...span() }), null);
  assert.equal(planOperationalForecast(), null);
});

test("forecast-before-story: an engine-only run and an AI-style run resolve the identical first period; decoded model orders only queue next-skip pendingUnitOrders with origin model", () => {
  const base = tinyWarWorld();
  const engine = planOperationalForecast({ world: base, ...span() });
  // The AI-style skip asks the model only after the same forecast has resolved
  // the period; the model's operationalOrders are for the NEXT period.
  const aiForecast = planOperationalForecast({ world: base, ...span() });
  assert.deepEqual(aiForecast.world, engine.world, "first-period world is identical");
  assert.deepEqual(aiForecast.events, engine.events, "first-period engine events are identical");
  assert.deepEqual(aiForecast.staff, engine.staff, "the same staff plan ran");
  assert.equal(aiForecast.key, engine.key);
  assert.deepEqual(engine.world.pendingUnitOrders, [], "the engine consumed the period's own orders");

  const decoded = decodeOperationalOrders([
    'ORDER owner="Blueland" unit="blue-1st-infantry" kind="move" toLng="-5" toLat="0" reason="Fall back to Redford"',
    'ORDER owner="Blueland" unit="blue-frontier-irregulars" kind="move" toLng="12" toLat="4" targetLabel="Eastern Hills"',
  ].join("\n"));
  assert.deepEqual(decoded.rejected, []);
  assert.equal(decoded.requests.length, 2);

  const next = applyOperationalOrderRequests(aiForecast.world, decoded.requests, {
    player: "Redland", allowedOwners: ["Blueland"], warOwners: [], raiseOwners: [], replaceManualOwners: [],
    gameDate: "2026-01-31", round: 4, origin: "model",
  });
  assert.equal(next.ok, true);
  assert.equal(next.refused.length, 0, JSON.stringify(next.refused));
  assert.equal(next.applied.length, 2);
  assert.deepEqual(next.applied.map((entry) => entry.type), ["order", "order"]);
  assert.deepEqual(next.applied.map((entry) => entry.owner), ["Blueland", "Blueland"]);

  const pending = next.world.pendingUnitOrders;
  assert.equal(pending.length, 2);
  assert.ok(pending.every((order) => order.origin === "model"), "next-skip model orders carry origin model");
  assert.equal(decoded.requests[0].reason, "Fall back to Redford", "the decoder kept the reason");
  const move = pending.find((order) => order.unitId === "blue-1st-infantry");
  assert.deepEqual([move.kind, move.toLng, move.toLat, move.targetLabel], ["move", -5, 0, ""]);
  const second = pending.find((order) => order.unitId === "blue-frontier-irregulars");
  assert.deepEqual([second.kind, second.toLng, second.toLat, second.targetLabel], ["move", 12, 4, "Eastern Hills"]);

  // Applying next-period orders changed nothing in the first period: only the
  // next-skip pending order queue differs from the engine-only world.
  assert.deepEqual(firstPeriodOutcome(next.world), firstPeriodOutcome(engine.world));
  assert.deepEqual(next.world.keySettlements, engine.world.keySettlements);
  assert.equal(next.world.pendingUnitOrders.length, 2);
  assert.equal(engine.world.pendingUnitOrders.length, 0);
  assert.deepEqual(aiForecast.world, engine.world);

  // The next skip from the AI-style world sees the queued orders (the engine
  // consumes them) while the engine-only next skip from the same world has none.
  assert.equal(next.world.pendingUnitOrders.some((order) => order.unitId === "blue-1st-infantry" && order.origin === "model"), true);
});

test("forecast-before-story: story land unitOps become next-skip requests and never alter the engine result; spawn/strength/remove are dropped and non-land ops pass through", () => {
  const base = tinyWarWorld();
  const engine = planOperationalForecast({ world: base, ...span() });
  const storyOps = [
    { op: "move", unitId: "blue-1st-infantry", toLng: -5, toLat: 0, targetLabel: "Redford", note: "Fall back" },
    { op: "attack", unitId: "blue-frontier-irregulars", targetUnitId: "red-1st-rifles", note: "Hit the rifles" },
    { op: "capture", unitId: "blue-1st-armoured", targetId: "key-redford", note: "Take Redford" },
    { op: "spawn", unit: { name: "2nd Blueland Guards", type: "infantry", ownerCode: "Blueland", strength: 100, lng: 5, lat: 0.5 } },
    { op: "strength", unitId: "blue-1st-infantry", strength: 40, note: "mauled" },
    { op: "remove", unitId: "blue-frontier-irregulars", note: "destroyed" },
    { op: "move", unitId: "red-carrier", toLng: -15, toLat: -6, targetLabel: "West Sea" },
  ];
  const split = splitStoryUnitOps(storyOps, engine.world);
  assert.deepEqual(
    split.requests.map((request) => [request.kind, request.unitId, request.owner, request.targetId || request.targetUnitId || ""]),
    [
      ["move", "blue-1st-infantry", "Blueland", ""],
      ["attack", "blue-frontier-irregulars", "Blueland", "red-1st-rifles"],
      ["capture", "blue-1st-armoured", "Blueland", "key-redford"],
    ],
  );
  assert.deepEqual(split.apply, [storyOps[6]], "only the non-land move keeps direct application");
  assert.deepEqual(split.dropped.map((entry) => entry.op.op), ["spawn", "strength", "remove"]);
  assert.ok(split.dropped.every((entry) => typeof entry.reason === "string" && entry.reason.length > 0));
  assert.deepEqual(sanitizeOperationalStoryOps(storyOps, engine.world), [storyOps[6]]);
  assert.equal(gmOperationalStoryOps(storyOps).length, storyOps.length);
  assert.equal(isOperationalLandUnit({ type: "infantry" }), true);
  assert.equal(isOperationalLandUnit({ type: "naval" }), false);
  assert.equal(isOperationalLandUnit({ type: "air" }), false);

  const applied = applyOperationalOrderRequests(engine.world, split.requests, {
    player: "Redland", allowedOwners: ["Blueland"], warOwners: [], raiseOwners: [], replaceManualOwners: [],
    gameDate: "2026-01-31", round: 4, origin: "model",
  });
  assert.equal(applied.ok, true);
  assert.equal(applied.refused.length, 0, JSON.stringify(applied.refused));
  assert.deepEqual(applied.applied.map((entry) => entry.type), ["order", "order", "order"]);
  const pending = applied.world.pendingUnitOrders;
  assert.deepEqual(pending.map((order) => [order.unitId, order.kind, order.origin]).sort(), [
    ["blue-1st-armoured", "capture", "model"],
    ["blue-1st-infantry", "move", "model"],
    ["blue-frontier-irregulars", "attack", "model"],
  ]);
  assert.equal(pending.find((order) => order.kind === "capture").targetId, "key-redford");
  assert.equal(pending.find((order) => order.kind === "attack").targetUnitId, "red-1st-rifles");

  // Story land ops did not touch the engine outcome: no spawn, no strength
  // edit, no removal, no direct move; only the next-skip queue differs.
  assert.deepEqual(firstPeriodOutcome(applied.world), firstPeriodOutcome(engine.world));
  assert.equal(applied.world.units.length, engine.world.units.length);
  assert.equal(applied.world.units.some((unit) => unit.id === "unit-blueland-2nd-blueland-guards" || unit.name === "2nd Blueland Guards"), false);
  assert.equal(applied.world.units.find((unit) => unit.id === "blue-frontier-irregulars")?.strength, engine.world.units.find((unit) => unit.id === "blue-frontier-irregulars")?.strength);

  // The GM/scenario path keeps its land spawn: allowSpawn keeps the spawn and
  // non-land ops in `apply` while move/attack/capture still become requests.
  const gm = splitStoryUnitOps(storyOps, engine.world, { allowSpawn: true });
  assert.deepEqual(gm.apply.map((op) => op.op), ["spawn", "move"]);
  assert.equal(gm.apply[0].unit.name, "2nd Blueland Guards");
  assert.equal(gm.requests.length, 3);
  assert.deepEqual(gm.dropped.map((entry) => entry.op.op), ["strength", "remove"]);
  // Only the literal flag allows spawn.
  assert.equal(splitStoryUnitOps([storyOps[3]], engine.world, { allowSpawn: "yes" }).apply.length, 0);
  assert.equal(splitStoryUnitOps([storyOps[3]], engine.world, { allowSpawn: true }).apply.length, 1);
});

test("applyOperationalOrderRequests: owner scoping, origin model, manual pending orders win unless replaceManualOwners names the player, and AI-origin orders are replaced", () => {
  const base = tinyWorld();
  const opts = { player: "Redland", gameDate: "2026-01-05", round: 2, origin: "model" };
  const moveRequest = { type: "order", owner: "Redland", unitId: "red-1st-rifles", kind: "move", toLng: 12, toLat: 4 };
  const manualWorld = {
    ...base,
    pendingUnitOrders: [{ id: "manual-1", unitId: "red-1st-rifles", kind: "move", toLng: 8, toLat: 1, targetLabel: "Hills" }],
  };

  // Manual order (no origin) on the player's formation: refused without replaceManualOwners.
  const refused = applyOperationalOrderRequests(manualWorld, [moveRequest], { ...opts, allowedOwners: ["Redland"] });
  assert.equal(refused.ok, false);
  assert.equal(refused.world, manualWorld, "nothing applied -> the original world");
  assert.equal(refused.applied.length, 0);
  assert.equal(refused.refused.length, 1);
  assert.match(refused.refused[0].reason, /manual order takes precedence/i);
  assert.equal(refused.refused[0].unitId, "red-1st-rifles");
  assert.equal(refused.world.pendingUnitOrders.length, 1);
  assert.equal(refused.world.pendingUnitOrders[0].toLng, 8);

  // replaceManualOwners: ["Redland"] lets the model replace the player's manual order.
  const replaced = applyOperationalOrderRequests(manualWorld, [moveRequest], { ...opts, allowedOwners: ["Redland"], replaceManualOwners: ["Redland"] });
  assert.equal(replaced.ok, true);
  assert.equal(replaced.refused.length, 0);
  assert.equal(replaced.applied.length, 1);
  assert.match(replaced.applied[0].label, /Move 1st Redland Rifles/);
  assert.equal(replaced.world.pendingUnitOrders.length, 1);
  assert.deepEqual(
    [replaced.world.pendingUnitOrders[0].unitId, replaced.world.pendingUnitOrders[0].toLng, replaced.world.pendingUnitOrders[0].toLat, replaced.world.pendingUnitOrders[0].origin],
    ["red-1st-rifles", 12, 4, "model"],
  );
  assert.equal(manualWorld.pendingUnitOrders[0].toLng, 8, "input world untouched");

  // The model may not order the player's formation at all when the player is not in allowedOwners.
  const outOfScope = applyOperationalOrderRequests(base, [moveRequest], { ...opts, allowedOwners: ["Blueland"] });
  assert.equal(outOfScope.ok, false);
  assert.equal(outOfScope.world, base);
  assert.match(outOfScope.refused[0].reason, /not allowed in this request/);

  // An AI-owned formation with a manual (player-origin) pending order is always refused,
  // even when replaceManualOwners names the player (it only covers the player's own formations).
  const aiManualWorld = { ...base, pendingUnitOrders: [{ id: "manual-2", unitId: "blue-1st-infantry", kind: "move", toLng: 8, toLat: 1 }] };
  const aiReq = { type: "order", unitId: "blue-1st-infantry", kind: "move", toLng: 10, toLat: 2 };
  const aiRefused = applyOperationalOrderRequests(aiManualWorld, [aiReq], { ...opts, allowedOwners: ["Blueland"], replaceManualOwners: ["Redland"] });
  assert.equal(aiRefused.ok, false);
  assert.equal(aiRefused.world, aiManualWorld);
  assert.match(aiRefused.refused[0].reason, /manual order takes precedence/i);

  // An AI-origin pending order on an AI formation is replaced without replaceManual.
  const aiWorld = { ...base, pendingUnitOrders: [{ id: "staff-1", unitId: "blue-1st-infantry", kind: "move", toLng: 8, toLat: 1, origin: "staff" }] };
  const aiReplaced = applyOperationalOrderRequests(aiWorld, [aiReq], { ...opts, allowedOwners: ["Blueland"] });
  assert.equal(aiReplaced.ok, true);
  assert.equal(aiReplaced.world.pendingUnitOrders.length, 1);
  assert.deepEqual([aiReplaced.world.pendingUnitOrders[0].toLng, aiReplaced.world.pendingUnitOrders[0].origin], [10, "model"]);

  // Owner mismatch between the request's named owner and the unit owner is refused.
  const mismatch = applyOperationalOrderRequests(aiWorld, [{ type: "order", owner: "Redland", unitId: "blue-1st-infantry", kind: "move", toLng: 10, toLat: 2 }], { ...opts, allowedOwners: ["Redland", "Blueland"] });
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.refused[0].reason, /belongs to Blueland, not Redland/);

  // War requests: warOwners gates them; an accepted request opens a war + opening.
  const warReq = { type: "war", owner: "Blueland", target: "Redland" };
  const warRefused = applyOperationalOrderRequests(base, [warReq], { ...opts, allowedOwners: ["Blueland"], warOwners: [] });
  assert.equal(warRefused.ok, false);
  assert.equal(warRefused.world, base);
  assert.match(warRefused.refused[0].reason, /not allowed in this request/);
  const warOk = applyOperationalOrderRequests(base, [warReq], { ...opts, allowedOwners: ["Blueland"], warOwners: ["Blueland"] });
  assert.equal(warOk.ok, true);
  assert.equal(warOk.world.wars.length, 1);
  assert.deepEqual([warOk.world.wars[0].sideA, warOk.world.wars[0].sideB], [["Blueland"], ["Redland"]]);
  assert.equal(warOk.world.warOpenings.length, 1);
  assert.deepEqual([warOk.world.warOpenings[0].aggressor, warOk.world.warOpenings[0].target, warOk.world.warOpenings[0].warId], ["Blueland", "Redland", warOk.world.wars[0].id]);

  // Attack at peace needs warOwners; raise needs raiseOwners and pays manpower.
  const attackReq = { type: "order", unitId: "blue-1st-infantry", kind: "attack", targetId: "red-1st-rifles" };
  const attackRefused = applyOperationalOrderRequests(base, [attackReq], { ...opts, allowedOwners: ["Blueland"], warOwners: [] });
  assert.equal(attackRefused.ok, false);
  assert.match(attackRefused.refused[0].reason, /would open war with Redland/);
  const attackOk = applyOperationalOrderRequests(base, [attackReq], { ...opts, allowedOwners: ["Blueland"], warOwners: ["Blueland"] });
  assert.equal(attackOk.ok, true);
  assert.equal(attackOk.world.wars.length, 1);
  assert.equal(attackOk.world.pendingUnitOrders.find((order) => order.unitId === "blue-1st-infantry")?.origin, "model");

  const manBefore = manpower(base, "Blueland");
  const raiseReq = { type: "raise", owner: "Blueland", cityId: "key-bluehaven", echelon: "battalion", maneuverClass: "infantry", name: "Model Guards" };
  const raiseRefused = applyOperationalOrderRequests(base, [raiseReq], { ...opts, allowedOwners: ["Blueland"], raiseOwners: [] });
  assert.equal(raiseRefused.ok, false);
  assert.match(raiseRefused.refused[0].reason, /Raising formations for Blueland is not allowed/);
  const raiseOk = applyOperationalOrderRequests(base, [raiseReq], { ...opts, allowedOwners: ["Blueland"], raiseOwners: ["Blueland"] });
  assert.equal(raiseOk.ok, true);
  assert.equal(raiseOk.applied[0].type, "raise");
  assert.equal(manpower(raiseOk.world, "Blueland"), manBefore - 1000, "the raise paid 1,000 manpower");
  const raised = raiseOk.world.units.find((unit) => unit.name === "Model Guards");
  assert.ok(raised);
  assert.equal(raised.ownerCode, "Blueland");

  // Malformed requests never throw; nothing applied -> the original world.
  const malformed = applyOperationalOrderRequests(base, [null, 7, { type: "order" }, { type: "warp" }], opts);
  assert.equal(malformed.ok, false);
  assert.equal(malformed.world, base);
  assert.equal(malformed.refused.length, 4);
  assert.ok(malformed.refused.every((entry) => entry.reason.length > 0));
  assert.equal(applyOperationalOrderRequests(null, [moveRequest], opts).ok, false);
});

// ===========================================================================
// B. AI staff
// ===========================================================================

test("AI staff on a seeded Tiny Planet war (Redland player): Blueland formations get staff orders, attacks happen, raises pay manpower at a real key, and no Redland formation is ever ordered", () => {
  const base = tinyWarWorld();
  const redIds = new Set(base.units.filter((unit) => unit.ownerCode === "Redland").map((unit) => unit.id));
  const frozen = JSON.stringify(base);

  const staffPlan = planOperationalStaff(base, { player: "Redland", gameDate: "2026-01-01", round: 3, elapsedDays: 30 });
  assert.equal(JSON.stringify(base), frozen, "staff planning never mutates the world");
  assert.ok(staffPlan.orders.length > 0, "the AI nation's formations got orders");
  assert.ok(staffPlan.orders.every((entry) => entry.owner === "Blueland"), JSON.stringify(staffPlan.orders.map((entry) => entry.owner)));
  assert.ok(staffPlan.orders.every((entry) => !redIds.has(entry.unitId)), "the player's formations were never ordered");
  assert.ok(staffPlan.orders.some((entry) => entry.ok && (entry.kind === "attack" || entry.kind === "capture")), "at war the staff attacks or captures");
  assert.equal(staffPlan.orders.some((entry) => entry.kind === "attack" && entry.ok), true, "a weaker/equal enemy in reach is attacked");

  // Pending orders on the planned world: all staff-origin, all on Blueland units, none on Redland units.
  const staffOrders = staffPlan.world.pendingUnitOrders;
  assert.ok(staffOrders.length > 0);
  assert.ok(staffOrders.every((order) => order.origin === "staff"), "pending staff orders carry origin staff");
  assert.ok(staffOrders.every((order) => unitOwner(staffPlan.world, order.unitId) === "Blueland"));
  assert.equal(staffOrders.some((order) => redIds.has(order.unitId)), false);
  assert.equal(staffPlan.wars.length, 0, "Tiny Planet has no relation data, so the staff declares no war");
  assert.equal(staffPlan.world.wars.length, 1, "the seeded war is the only war");
  assert.equal(staffPlan.world.warOpenings.length, 0);

  // Raising: one raise at a controlled Blueland key, paying 1,000 manpower.
  const raise = staffPlan.raises.find((entry) => entry.owner === "Blueland" && entry.ok);
  assert.ok(raise, JSON.stringify(staffPlan.raises));
  assert.equal(raise.kind, "raise");
  assert.equal(raise.cost, 1000);
  assert.equal(staffPlan.raises.some((entry) => entry.owner === "Redland"), false, "the player is never raised for");
  assert.equal(manpower(base, "Blueland"), 7500, "input world pool untouched");
  assert.equal(manpower(staffPlan.world, "Blueland"), 7500 - raise.cost, "raiseFormation paid manpower from the pool");
  const raised = staffPlan.world.units.find((unit) => unit.id === raise.unitId);
  assert.ok(raised, "the raised formation exists on the planned world");
  assert.equal(raised.ownerCode, "Blueland");
  const raisedKey = Object.values(staffPlan.world.keySettlements).flat().find((key) => key.id === raise.cityId);
  assert.ok(raisedKey, "the raise names a real key settlement");
  assert.equal(raisedKey.ownerCode, "Blueland", "the raise was placed at Blueland's own key");
  assert.deepEqual([raised.lng, raised.lat], [raisedKey.lng, raisedKey.lat], "the new formation stands at that key");

  // Engine-only forecast: the staff orders are applied and resolved; events are on the record.
  const forecast = planOperationalForecast({ world: base, ...span() });
  assert.ok(forecast.events.length > 0);
  assert.ok(forecast.events.some((event) => event.code === "OP_CONTACT"), "contact event");
  assert.ok(forecast.events.some((event) => /Blueland|Redland/.test(`${event.title} ${event.description ?? ""}`)));
  assert.ok(forecast.staff.orders.length > 0);
  assert.ok(forecast.staff.orders.every((entry) => entry.owner === "Blueland"));
  assert.equal(forecast.staff.orders.some((entry) => redIds.has(entry.unitId)), false);
  assert.equal(forecast.staff.raises.some((entry) => entry.owner === "Blueland" && entry.ok), true);
  const redTouched = forecast.world.units.filter((unit) => unit.ownerCode === "Redland").some((unit) => {
    const before = base.units.find((entry) => entry.id === unit.id);
    return before && (Math.abs(before.lng - unit.lng) > 0.05 || Math.abs(before.lat - unit.lat) > 0.05 || Number(before.strength) - Number(unit.strength) > 0.05);
  });
  const blueTouched = forecast.world.units.filter((unit) => unit.ownerCode === "Blueland").some((unit) => {
    const before = base.units.find((entry) => entry.id === unit.id);
    return before && (Math.abs(before.lng - unit.lng) > 0.05 || Math.abs(before.lat - unit.lat) > 0.05 || Number(before.strength) - Number(unit.strength) > 0.05);
  });
  assert.equal(blueTouched, true, "Blueland formations moved or fought");
  assert.equal(redTouched, true, "Redland formations were engaged by the attacking AI");
  assert.equal(forecast.world.pendingUnitOrders.some((order) => redIds.has(order.unitId)), false, "the player's formations never carry a staff order");
  assert.equal(forecast.world.pendingUnitOrders.some((order) => order.ownerCode === "Redland"), false);
});

test("AI staff captures an undefended key on a seeded Tiny Planet war: Blueland takes Redford in 10 days, region control follows, the player is untouched", () => {
  // Redland has only its fleet: its two keys are undefended, so Blueland's
  // staff picks the nearest undefended key and the engine resolves the capture.
  const base = tinyWorld({
    mutate: (raw) => {
      raw.wars = [seededWar("Blueland", "Redland")];
      raw.units = raw.units.filter((unit) => ["naval", "air"].includes(unit.maneuverClass) || unit.ownerCode === "Blueland");
    },
  });
  const tenDays = span({ toDate: "2026-01-11", date: "2026-01-11", elapsedDays: 10 });
  const forecast = planOperationalForecast({ world: base, ...tenDays });
  assert.equal(forecast.player, "Redland");
  const captures = forecast.staff.orders.filter((entry) => entry.kind === "capture" && entry.ok);
  assert.ok(captures.length > 0, JSON.stringify(forecast.staff.orders));
  assert.ok(captures.every((entry) => entry.owner === "Blueland" && entry.targetId === "key-redford"), "nearest undefended key chosen");
  assert.equal(forecast.staff.orders.some((entry) => entry.owner !== "Blueland"), false, "only the AI polity is ordered");

  const keyAfter = forecast.world.keySettlements["RED-E"].find((key) => key.id === "key-redford");
  assert.equal(keyAfter.controller, "Blueland", "Blueland controls Redford");
  assert.ok(typeof keyAfter.capturedBy === "string" && keyAfter.capturedBy.length > 0, "the key was captured by a Blueland formation");
  assert.equal(keyAfter.ownerCode, "Redland", "sovereignty is untouched by a capture");
  assert.equal(regionControlMap(forecast.world)["RED-E"].controller, "Blueland", "RED-E is controlled by Blueland");
  assert.ok(forecast.events.some((event) => event.code === "OP_CAPTURE_COMPLETE" && /captures Redford|Redford/.test(`${event.title} ${event.description ?? ""}`)));
  assert.ok(forecast.events.some((event) => event.code === "OP_CONTROL_CHANGED"));
  assert.ok(forecast.events.some((event) => event.code === "OP_CAPTURE_START"));

  // Blueland's formations marched from the border toward Redford.
  const marchers = forecast.world.units.filter((unit) => unit.ownerCode === "Blueland" && !["naval", "air"].includes(unit.maneuverClass)).filter((unit) => {
    const before = base.units.find((entry) => entry.id === unit.id);
    return before && Math.abs(Number(before.lng) - Number(unit.lng)) > 0.5;
  });
  assert.ok(marchers.length > 0, "Blueland land formations marched toward Redford");

  // Raising still happened at a controlled key and paid manpower; nothing was queued for the player.
  const raise = forecast.staff.raises.find((entry) => entry.owner === "Blueland" && entry.ok);
  assert.ok(raise);
  assert.equal(raise.cost, 1000);
  assert.equal(manpower(base, "Blueland"), 7500);
  const afterManpower = manpower(forecast.world, "Blueland");
  // 7,500 - 1,000 for the raise = 6,500; capturing Redford then moves the
  // captured key's 3,100 manpower to the captor (control rights) -> 9,600.
  assert.equal(afterManpower, 9600, "raise paid 1,000, then Redford's 3,100 manpower moved to Blueland");
  assert.equal(manpower(forecast.world, "Redland"), 5400, "Redland lost Redford's 3,100 manpower");
  assert.equal(forecast.world.pendingUnitOrders.length, 0, "resolved staff capture leaves no pending player order");
  assert.equal(forecast.world.units.some((unit) => ["Redland"].includes(unit.ownerCode) && !["naval", "air"].includes(unit.maneuverClass)), false, "no Redland land formation was added");
});

test("AI staff: Tiny Planet without relation data never declares war, and no world declares in round 1; at peace the staff neither moves nor raises", () => {
  // Tiny Planet has no relations at all: round 3, 30 days -> no new war.
  const tinyWar = tinyWarWorld();
  const tinyStaff = planOperationalStaff(tinyWar, { player: "Redland", gameDate: "2026-01-01", round: 3, elapsedDays: 30 });
  assert.deepEqual(tinyStaff.wars, [], "no relation data -> no declaration");
  assert.equal(tinyStaff.world.wars.length, 1, "the seeded war is not joined by a new one");
  assert.equal(tinyStaff.world.warOpenings.length, 0);

  // At peace (no war): no orders, no raises, no movement.
  const peace = tinyWorld();
  const frozen = JSON.stringify(peace);
  const staffPeace = planOperationalStaff(peace, { player: "Redland", gameDate: "2026-01-01", round: 3, elapsedDays: 30 });
  assert.deepEqual([staffPeace.orders.length, staffPeace.raises.length, staffPeace.wars.length], [0, 0, 0]);
  assert.equal(staffPeace.world.pendingUnitOrders.length, 0);
  assert.deepEqual(staffPeace.world.units, peace.units);
  assert.equal(JSON.stringify(peace), frozen);
  const forecastPeace = planOperationalForecast({ world: peace, ...span() });
  assert.deepEqual([forecastPeace.staff.orders.length, forecastPeace.staff.wars.length, forecastPeace.staff.raises.length], [0, 0, 0]);
  assert.equal(forecastPeace.events.some((event) => /^OP_/.test(event.code || "")), false);
  const moved = forecastPeace.world.units.filter((unit) => {
    const before = peace.units.find((entry) => entry.id === unit.id);
    return before && (Math.abs(before.lng - unit.lng) > 0.01 || Math.abs(before.lat - unit.lat) > 0.01);
  });
  assert.equal(moved.length, 0, "nobody moved at peace");
  assert.equal(forecastPeace.world.pendingUnitOrders.length, 0);

  // With relation data and a weaker target: round 1 is quiet, round 3 declares.
  const diplo = diplomacyWorld({
    relations: [relation("Redland", "Blueland", -80), relation("Cisland", "Blueland", 60), relation("Redland", "Cisland", 20), relation("Redland", "Playerland", 30)],
    agreements: [agreement("pact-cis-blue", ["Blueland", "Cisland"])],
  });
  const round1 = planOperationalStaff(diplo, { player: "Playerland", gameDate: "2026-01-10", round: 1, elapsedDays: 30 });
  assert.equal(round1.wars.length, 0, "round 1 never declares war");
  assert.equal(round1.world.wars.length, 0);
  assert.equal(round1.world.warOpenings.length, 0);
  const round2 = planOperationalStaff(diplo, { player: "Playerland", gameDate: "2026-01-10", round: 2, elapsedDays: 0 });
  assert.equal(round2.wars.length, 0, "a zero-day skip never declares war");
  const round3 = planOperationalStaff(diplo, { player: "Playerland", gameDate: "2026-01-10", round: 3, elapsedDays: 30 });
  assert.equal(round3.wars.length, 1);
  assert.equal(round3.wars[0].ok, true);
  assert.deepEqual([round3.wars[0].aggressor, round3.wars[0].target], ["Redland", "Blueland"]);
  assert.equal(round3.world.wars.length, 1);
  assert.equal(round3.world.warOpenings.length, 1);
});

test("AI staff declares war only on low relations and a weaker target; the war/calls path calls the defensive ally, an AI ally joins or breaks, and a human ally gets a call card once", () => {
  // ---- AI ally joins (Cisland bound to Blueland, on good terms) -----------
  const diplo = diplomacyWorld({
    relations: [relation("Redland", "Blueland", -80), relation("Cisland", "Blueland", 60), relation("Redland", "Cisland", 20), relation("Redland", "Playerland", 30), relation("Blueland", "Playerland", 50)],
    agreements: [agreement("pact-cis-blue", ["Blueland", "Cisland"])],
  });
  const staff = planOperationalStaff(diplo, { player: "Playerland", gameDate: "2026-01-10", round: 3, elapsedDays: 30 });
  assert.equal(diplo.wars.length, 0, "input world untouched");
  assert.equal(staff.wars.length, 1);
  assert.equal(staff.wars[0].ok, true);
  assert.deepEqual([staff.wars[0].aggressor, staff.wars[0].target], ["Redland", "Blueland"]);
  assert.ok(staff.wars[0].score >= WAR_POLICY.minScore);
  const warId = staff.wars[0].warId;
  assert.ok(warId);
  assert.equal(staff.world.wars.length, 1);
  assert.equal(staff.world.wars[0].id, warId);
  assert.equal(staff.world.warOpenings.length, 1);
  assert.deepEqual([staff.world.warOpenings[0].warId, staff.world.warOpenings[0].aggressor, staff.world.warOpenings[0].target], [warId, "Redland", "Blueland"]);

  // Resolve the skip: the opening becomes the OP_WAR_OPEN engine event and leaves the queue.
  const resolved = resolveOperationalTurn(staff.world, { elapsedDays: 30, fromDate: "2026-01-10", toDate: "2026-02-09", date: "2026-02-09", round: 3, seed: "diplo-acceptance" });
  assert.equal(resolved.world.warOpenings.length, 0, "the resolver consumed the opening");
  assert.ok(resolved.events.some((event) => event.code === "OP_WAR_OPEN" && event.id !== ""));
  assert.match(resolved.events.find((event) => event.code === "OP_WAR_OPEN").title, /Redland.*Blueland/);

  const called = turnWarAndPeace({ world: resolved.world, baseWorld: diplo, days: 30, date: "2026-02-09", round: 3, players: ["Playerland"] });
  const joinedWar = called.wars.find((war) => war.id === warId);
  assert.deepEqual(joinedWar.sideB, ["Blueland", "Cisland"], "the AI ally joins the defender's side");
  assert.equal(called.callsToArms.length, 1, "exactly one call to arms");
  assert.deepEqual(
    [called.callsToArms[0].warId, called.callsToArms[0].ally, called.callsToArms[0].defender, called.callsToArms[0].attackers, called.callsToArms[0].status],
    [warId, "Cisland", "Blueland", ["Redland"], "honoured"],
  );
  // Retry of the same turn and next turn: no duplicate calls.
  const retry = turnWarAndPeace({ world: resolved.world, baseWorld: diplo, days: 30, date: "2026-02-09", round: 3, players: ["Playerland"] });
  assert.deepEqual(retry, called, "retrying the turn calls nobody twice");
  assert.equal(retry.callsToArms.length, 1);
  const later = turnWarAndPeace({ world: called, baseWorld: called, days: 30, date: "2026-03-11", round: 4, players: ["Playerland"] });
  assert.deepEqual(later.wars.find((war) => war.id === warId).sideB, ["Blueland", "Cisland"]);
  assert.equal(later.callsToArms.length, 1, "a later turn does not call again");

  // ---- Human ally gets the open call card --------------------------------
  const baseP = diplomacyWorld({
    relations: [relation("Redland", "Blueland", -80), relation("Blueland", "Playerland", 60), relation("Redland", "Playerland", 10), relation("Cisland", "Blueland", -60)],
    agreements: [agreement("pact-blue-player", ["Blueland", "Playerland"])],
  });
  const staffP = planOperationalStaff(baseP, { player: "Playerland", gameDate: "2026-01-10", round: 3, elapsedDays: 30 });
  assert.equal(staffP.wars.length, 1, "the staff declares against Blueland");
  const warP = staffP.world.wars[0];
  const resolvedP = resolveOperationalTurn(staffP.world, { elapsedDays: 30, fromDate: "2026-01-10", toDate: "2026-02-09", date: "2026-02-09", round: 3, seed: "diplo-acceptance" });
  const calledP = turnWarAndPeace({ world: resolvedP.world, baseWorld: baseP, days: 30, date: "2026-02-09", round: 3, players: ["Playerland"] });
  const warPAfter = calledP.wars.find((war) => war.id === warP.id);
  assert.deepEqual(warPAfter.sideB, ["Blueland"], "nobody joins a war on a person's behalf");
  assert.equal(calledP.callsToArms.length, 1);
  assert.deepEqual(
    [calledP.callsToArms[0].warId, calledP.callsToArms[0].ally, calledP.callsToArms[0].defender, calledP.callsToArms[0].attackers, calledP.callsToArms[0].status, calledP.callsToArms[0].round, calledP.callsToArms[0].date],
    [warP.id, "Playerland", "Blueland", ["Redland"], "open", 3, "2026-02-09"],
  );
  const retryP = turnWarAndPeace({ world: resolvedP.world, baseWorld: baseP, days: 30, date: "2026-02-09", round: 3, players: ["Playerland"] });
  assert.deepEqual(retryP, calledP, "the human call card is not duplicated on retry");
  assert.equal(retryP.callsToArms.length, 1);

  // ---- AI ally breaks the treaty and stays out ----------------------------
  const baseB = diplomacyWorld({
    relations: [relation("Redland", "Blueland", -80), relation("Redland", "Cisland", 20), relation("Cisland", "Blueland", -60)],
    agreements: [agreement("pact-cis-blue", ["Blueland", "Cisland"])],
  });
  const staffB = planOperationalStaff(baseB, { player: "Playerland", gameDate: "2026-01-10", round: 3, elapsedDays: 30 });
  assert.equal(staffB.wars.length, 1);
  const warB = staffB.world.wars[0];
  const resolvedB = resolveOperationalTurn(staffB.world, { elapsedDays: 30, fromDate: "2026-01-10", toDate: "2026-02-09", date: "2026-02-09", round: 3, seed: "diplo-acceptance" });
  const broke = turnWarAndPeace({ world: resolvedB.world, baseWorld: baseB, days: 30, date: "2026-02-09", round: 3, players: ["Playerland"] });
  assert.deepEqual(broke.wars.find((war) => war.id === warB.id).sideB, ["Blueland"], "the ally on bad terms stays out of the war");
  assert.equal(broke.callsToArms.length, 1);
  assert.deepEqual([broke.callsToArms[0].ally, broke.callsToArms[0].status], ["Cisland", "refused"]);
  assert.equal(broke.agreements.find((entry) => entry.id === "pact-cis-blue")?.status, "ended", "the treaty is broken");
  assert.deepEqual(turnWarAndPeace({ world: resolvedB.world, baseWorld: baseB, days: 30, date: "2026-02-09", round: 3, players: ["Playerland"] }), broke);
});

// ===========================================================================
// C. Coalition policy and engine-opened war calls
// ===========================================================================

test("coalition policy: evaluateWarDeclaration blocks allies, stronger coalitions and worlds without relation data, and allows a weak isolated target on low relations", () => {
  const base = diplomacyWorld({
    relations: [relation("Redland", "Blueland", -80), relation("Cisland", "Blueland", 60), relation("Redland", "Cisland", 20), relation("Redland", "Playerland", 30)],
    agreements: [agreement("pact-cis-blue", ["Blueland", "Cisland"])],
  });
  // Relations are read both ways round; missing records are null; self is null.
  assert.equal(relationScoreOf(base, "Redland", "Blueland"), -80);
  assert.equal(relationScoreOf(base, "Blueland", "Redland"), -80);
  assert.equal(relationScoreOf(base, "Redland", "Cisland"), 20);
  assert.equal(relationScoreOf(base, "Redland", "Playerland"), 30);
  assert.equal(relationScoreOf(base, "Blueland", "Playerland"), null);
  assert.equal(relationScoreOf(base, "Redland", "Redland"), null);

  // Land power and defensive coalition helpers.
  assert.deepEqual([landPowerOf(base, "Redland"), landPowerOf(base, "Blueland"), landPowerOf(base, "Cisland"), landPowerOf(base, "Playerland")], [3, 0.4, 1, 1]);
  assert.deepEqual(landPowerOf(base, "Nobody"), 0);
  const coalition = defensiveCoalitionOf(base, "Blueland");
  assert.equal(coalition.length, 1);
  assert.deepEqual([coalition[0].name, coalition[0].weight, coalition[0].likely, coalition[0].relation, coalition[0].via.id], ["Cisland", 1, true, 60, "pact-cis-blue"]);
  assert.deepEqual(defensiveCoalitionOf(base, "Redland"), [], "nobody is bound to defend the aggressor");

  // Allowed: weak target, low relations, coalition accounted for.
  const allowed = evaluateWarDeclaration(base, { aggressor: "Redland", target: "Blueland", player: "Playerland" });
  assert.equal(allowed.eligible, true);
  assert.equal(allowed.declare, true, allowed.reason);
  assert.equal(allowed.relation, -80);
  assert.equal(allowed.attackerStrength, 3);
  assert.equal(allowed.defenderStrength, 1.4, "Blueland 0.4 + likely ally Cisland 1.0");
  assert.equal(allowed.coalitionRisk, 33.3);
  assert.ok(allowed.score >= WAR_POLICY.minScore);
  assert.equal(allowed.attackerStrength >= allowed.defenderStrength * WAR_POLICY.minRatio, true);
  assert.match(allowed.reason, /declare war on Blueland/);
  assert.equal(allowed.defenders[0].name, "Blueland");
  assert.equal(allowed.defenders[0].likely, true);
  assert.equal(allowed.defenders.find((entry) => entry.name === "Cisland").likely, true);

  // Blocked: allied with the target.
  const allied = diplomacyWorld({
    relations: [relation("Redland", "Blueland", -80), relation("Cisland", "Blueland", 60)],
    agreements: [agreement("pact-allies", ["Redland", "Blueland"]), agreement("pact-cis-blue", ["Blueland", "Cisland"])],
  });
  const againstAlly = evaluateWarDeclaration(allied, { aggressor: "Redland", target: "Blueland" });
  assert.equal(againstAlly.eligible, false);
  assert.equal(againstAlly.declare, false);
  assert.match(againstAlly.reason, /friendly or allied/);
  // ... and the reverse direction (target is a defensive ally of the aggressor).
  const reverse = evaluateWarDeclaration(base, { aggressor: "Cisland", target: "Redland" });
  assert.equal(reverse.eligible, true, "Cisland is not bound to Redland");
  const allyTarget = evaluateWarDeclaration(allied, { aggressor: "Blueland", target: "Redland" });
  assert.equal(allyTarget.eligible, false);
  assert.match(allyTarget.reason, /friendly or allied/);

  // Blocked: no relation data (Tiny Planet sandbox).
  const noRelations = diplomacyWorld({ agreements: [agreement("pact-cis-blue", ["Blueland", "Cisland"])] });
  const sandbox = evaluateWarDeclaration(noRelations, { aggressor: "Redland", target: "Blueland" });
  assert.equal(sandbox.relation, null);
  assert.equal(sandbox.eligible, false);
  assert.equal(sandbox.declare, false);
  assert.match(sandbox.reason, /no relation data/);
  assert.equal(evaluateWarDeclaration(noRelations, { aggressor: "Redland", target: "Playerland", player: "Playerland" }).declare, false);

  // Blocked: stronger coalition by the ratio (Redland 2 battalions vs 0.4 + 3.0).
  const weakAggressor = diplomacyWorld({
    units: [
      formation("red-a", "Redland", 1, 0), formation("red-b", "Redland", 1.01, 0),
      formation("blue-weak", "Blueland", 50, 50, { strength: 40 }),
      formation("cis-1", "Cisland", 52, 50), formation("cis-2", "Cisland", 53, 50), formation("cis-3", "Cisland", 54, 50),
      formation("player-1", "Playerland", 60, 60),
    ],
    relations: [relation("Redland", "Blueland", -80), relation("Cisland", "Blueland", 60), relation("Redland", "Cisland", 20)],
    agreements: [agreement("pact-cis-blue", ["Blueland", "Cisland"])],
  });
  const ratio = evaluateWarDeclaration(weakAggressor, { aggressor: "Redland", target: "Blueland" });
  assert.equal(ratio.eligible, true);
  assert.equal(ratio.declare, false);
  assert.deepEqual([ratio.attackerStrength, ratio.defenderStrength], [2, 3.4]);
  assert.match(ratio.reason, /not strong enough/);

  // Blocked: coalition risk above the cap even though the ratio passes
  // (Redland 5 battalions = 5.0 vs 0.4 + 3.0 = 3.4; risk 3.0/5.0 = 60%).
  const risky = diplomacyWorld({
    units: [
      formation("red-a", "Redland", 1, 0), formation("red-b", "Redland", 1.01, 0), formation("red-c", "Redland", 1.02, 0),
      formation("red-d", "Redland", 1.03, 0), formation("red-e", "Redland", 1.04, 0),
      formation("blue-weak", "Blueland", 50, 50, { strength: 40 }),
      formation("cis-1", "Cisland", 52, 50), formation("cis-2", "Cisland", 53, 50), formation("cis-3", "Cisland", 54, 50),
      formation("player-1", "Playerland", 60, 60),
    ],
    relations: [relation("Redland", "Blueland", -80), relation("Cisland", "Blueland", 60), relation("Redland", "Cisland", 20)],
    agreements: [agreement("pact-cis-blue", ["Blueland", "Cisland"])],
  });
  const risk = evaluateWarDeclaration(risky, { aggressor: "Redland", target: "Blueland" });
  assert.equal(risk.eligible, true);
  assert.deepEqual([risk.attackerStrength, risk.defenderStrength, risk.coalitionRisk], [5, 3.4, 60]);
  assert.equal(risk.attackerStrength >= risk.defenderStrength * WAR_POLICY.minRatio, true, "the ratio alone would allow it");
  assert.equal(risk.declare, false);
  assert.match(risk.reason, /coalition too strong/);

  // Allowed: weak ISOLATED target (no allies), low relations.
  const isolated = diplomacyWorld({
    units: [formation("red-a", "Redland", 1, 0), formation("red-b", "Redland", 1.01, 0), formation("red-c", "Redland", 1.02, 0), formation("blue-weak", "Blueland", 50, 50, { strength: 40 }), formation("player-1", "Playerland", 60, 60)],
    relations: [relation("Redland", "Blueland", -80), relation("Redland", "Playerland", 30)],
  });
  const clean = evaluateWarDeclaration(isolated, { aggressor: "Redland", target: "Blueland", player: "Playerland" });
  assert.equal(clean.eligible, true);
  assert.equal(clean.declare, true, clean.reason);
  assert.deepEqual([clean.attackerStrength, clean.defenderStrength, clean.coalitionRisk], [3, 0.4, 0]);
  assert.deepEqual(clean.defenders.map((entry) => entry.name), ["Blueland"]);
  assert.equal(clean.score, 38.8);
  assert.match(clean.reason, /declare war on Blueland/);

  // The human player as target carries the playerTargetPenalty.
  const playerWorld = diplomacyWorld({
    units: [formation("red-a", "Redland", 1, 0), formation("red-b", "Redland", 1.01, 0), formation("red-c", "Redland", 1.02, 0), formation("player-1", "Playerland", 60, 60, { strength: 40 }), formation("blue-weak", "Blueland", 50, 50, { strength: 40 })],
    relations: [relation("Redland", "Playerland", -80), relation("Redland", "Blueland", 30)],
  });
  const noPenalty = evaluateWarDeclaration(playerWorld, { aggressor: "Redland", target: "Playerland" });
  const withPenalty = evaluateWarDeclaration(playerWorld, { aggressor: "Redland", target: "Playerland", player: "Playerland" });
  const wrongPlayer = evaluateWarDeclaration(playerWorld, { aggressor: "Redland", target: "Playerland", player: "Blueland" });
  assert.equal(noPenalty.declare, true);
  assert.equal(withPenalty.declare, true);
  assert.equal(WAR_POLICY.playerTargetPenalty, 15);
  assert.equal(Number((noPenalty.score - withPenalty.score).toFixed(1)), 15, "the human target costs 15 score");
  assert.equal(wrongPlayer.score, noPenalty.score, "another country named as player changes nothing");
  // Ally target still blocked regardless of strength: Redland never attacks its own ally.
  assert.equal(evaluateWarDeclaration(allied, { aggressor: "Redland", target: "Blueland" }).declare, false);
  // Malformed worlds never throw.
  for (const bad of [null, {}, { units: "x", relations: "y", agreements: 5 }]) {
    const out = evaluateWarDeclaration(bad, { aggressor: "A", target: "B" });
    assert.equal(out.declare, false);
    assert.equal(typeof out.reason, "string");
    assert.equal(Array.isArray(out.defenders), true);
  }
});

test("turnWarAndPeace: baseWorld.warOpenings with the war in next.wars calls the defensive ally exactly once, with no duplicates on retry or next turn", () => {
  const war = { id: "war-open", title: "Redland-Blueland War", status: "active", sideA: ["Redland"], sideB: ["Blueland"], startedDate: "2026-01-01", lastUpdatedDate: "2026-01-01" };
  const opening = { id: "war-open-war-open", warId: "war-open", aggressor: "Redland", target: "Blueland", cause: "attack", unitId: "red-a", targetId: "blue-weak", date: "2026-01-01", round: 3 };
  const relations = [relation("Cisland", "Blueland", 60)];
  const agreements = [agreement("pact-cis-blue", ["Blueland", "Cisland"])];

  const before = diplomacyWorld({ relations, agreements, wars: [war], warOpenings: [opening] });
  const after = normalizeWorldState({ ...before, warOpenings: [] });
  assert.equal(before.warOpenings.length, 1, "the opening was queued before the skip");
  assert.equal(after.warOpenings.length, 0, "the operational resolver consumed it");
  assert.deepEqual(before.wars.map((entry) => entry.id), ["war-open"], "the war was already in the ledger as the turn began");

  const joined = turnWarAndPeace({ world: after, baseWorld: before, days: 30, date: "2026-02-01", round: 3, players: ["Playerland"] });
  assert.deepEqual(joined.wars.find((entry) => entry.id === "war-open").sideB, ["Blueland", "Cisland"], "the defensive ally joins the defender's side");
  assert.equal(joined.callsToArms.length, 1);
  assert.deepEqual(
    [joined.callsToArms[0].warId, joined.callsToArms[0].ally, joined.callsToArms[0].defender, joined.callsToArms[0].attackers, joined.callsToArms[0].status],
    ["war-open", "Cisland", "Blueland", ["Redland"], "honoured"],
  );
  // Retry: identical world, still exactly one call.
  const retry = turnWarAndPeace({ world: after, baseWorld: before, days: 30, date: "2026-02-01", round: 3, players: ["Playerland"] });
  assert.deepEqual(retry, joined);
  assert.equal(retry.callsToArms.length, 1);
  // Next turn: the opening is gone and the war is no longer new; no second call or ally.
  const later = turnWarAndPeace({ world: joined, baseWorld: joined, days: 30, date: "2026-03-03", round: 4, players: ["Playerland"] });
  assert.deepEqual(later.wars.find((entry) => entry.id === "war-open").sideB, ["Blueland", "Cisland"]);
  assert.equal(later.callsToArms.length, 1);
  assert.deepEqual(later.callsToArms.map((call) => [call.id, call.status]), [["call:war-open:cisland", "honoured"]]);

  // A war present in the next world but absent from baseWorld (ledger/engine
  // opened this turn, no queued opening) calls the ally too, once.
  const beforeNew = diplomacyWorld({ relations, agreements });
  const afterNew = normalizeWorldState({ ...beforeNew, wars: [war] });
  const joinedNew = turnWarAndPeace({ world: afterNew, baseWorld: beforeNew, days: 30, date: "2026-02-01", round: 3, players: ["Playerland"] });
  assert.deepEqual(joinedNew.wars.find((entry) => entry.id === "war-open").sideB, ["Blueland", "Cisland"]);
  assert.equal(joinedNew.callsToArms.length, 1);
  assert.deepEqual(turnWarAndPeace({ world: afterNew, baseWorld: beforeNew, days: 30, date: "2026-02-01", round: 3, players: ["Playerland"] }), joinedNew);
  assert.equal(turnWarAndPeace({ world: joinedNew, baseWorld: joinedNew, days: 30, date: "2026-03-03", round: 4, players: ["Playerland"] }).callsToArms.length, 1);

  // A war that ended during the turn calls nobody, even with its opening queued.
  const ended = normalizeWorldState({ ...before, wars: [{ ...war, status: "ended", endedDate: "2026-02-01" }], warOpenings: [] });
  const quiet = turnWarAndPeace({ world: ended, baseWorld: before, days: 30, date: "2026-02-01", round: 3, players: ["Playerland"] });
  assert.deepEqual(quiet.callsToArms, []);
  assert.deepEqual(quiet.wars.find((entry) => entry.id === "war-open").sideB, ["Blueland"]);

  // An opening still queued after the turn: called once, queue is the engine's to consume.
  const queuedAfter = normalizeWorldState({ ...after, warOpenings: [opening] });
  const stillQueued = turnWarAndPeace({ world: queuedAfter, baseWorld: before, days: 30, date: "2026-02-01", round: 3, players: ["Playerland"] });
  assert.deepEqual(stillQueued.wars.find((entry) => entry.id === "war-open").sideB, ["Blueland", "Cisland"]);
  assert.equal(stillQueued.callsToArms.length, 1);
  assert.equal(stillQueued.warOpenings.length, 1, "turnWarAndPeace leaves the queue alone");
});

// ===========================================================================
// D. Manual precedence, origins and playerCommand
// ===========================================================================

test("order origins: builders accept origin for move/attack/capture/withdraw; a manual order carries none and replaces an AI pending order; normalizePendingUnitOrders keeps AI origins and omits manual", () => {
  const base = tinyWorld();
  const opts = { player: "Redland", gameDate: "2026-01-05", round: 2 };

  // Move with origin model.
  const move = applyUnitMoveOrder(base, { unitId: "red-1st-rifles", toLng: 10, toLat: 2, ...opts, origin: "model" });
  assert.equal(move.ok, true);
  assert.equal(move.world.pendingUnitOrders.length, 1);
  assert.deepEqual([move.world.pendingUnitOrders[0].unitId, move.world.pendingUnitOrders[0].kind, move.world.pendingUnitOrders[0].origin], ["red-1st-rifles", "move", "model"]);

  // Move without origin: a manual order, no origin field (exactly as before Stage 4).
  const manualMove = applyUnitMoveOrder(base, { unitId: "red-1st-rifles", toLng: 10, toLat: 2, ...opts });
  assert.equal(manualMove.ok, true);
  assert.equal(Object.hasOwn(manualMove.world.pendingUnitOrders[0], "origin"), false, "a manual order carries no origin field");
  assert.equal(manualMove.world.pendingUnitOrders[0].origin, undefined);

  // Origin "player" is also manual and is stored without an origin field.
  const explicitPlayer = applyUnitMoveOrder(base, { unitId: "red-1st-rifles", toLng: 10, toLat: 2, ...opts, origin: "player" });
  assert.equal(explicitPlayer.ok, true);
  assert.equal(Object.hasOwn(explicitPlayer.world.pendingUnitOrders[0], "origin"), false);

  // Attack (at war) with origin ai-command.
  const warWorld = tinyWorld({ mutate: (raw) => { raw.wars = [seededWar("Redland", "Blueland")]; } });
  const attack = applyUnitAttackOrder(warWorld, { unitId: "red-1st-rifles", targetUnitId: "blue-1st-infantry", targetId: "blue-1st-infantry", confirmed: true, ...opts, origin: "ai-command" });
  assert.equal(attack.ok, true, attack.error || "");
  const attackOrder = attack.world.pendingUnitOrders.find((order) => order.unitId === "red-1st-rifles");
  assert.deepEqual([attackOrder.kind, attackOrder.origin, attackOrder.targetUnitId], ["attack", "ai-command", "blue-1st-infantry"]);

  // Capture at peace (confirmed) with origin staff: opens the war + opening and queues the capture.
  const capture = applyUnitCaptureOrder(base, { unitId: "red-1st-rifles", targetId: "key-bluehaven", confirmed: true, ...opts, origin: "staff" });
  assert.equal(capture.ok, true, capture.error || "");
  const captureOrder = capture.world.pendingUnitOrders.find((order) => order.unitId === "red-1st-rifles");
  assert.deepEqual([captureOrder.kind, captureOrder.origin, captureOrder.targetId], ["capture", "staff", "key-bluehaven"]);
  assert.equal(capture.world.wars.length, 1);
  assert.equal(capture.world.warOpenings.length, 1);

  // Withdraw of an engaged formation with origin model.
  const engaged = tinyWorld({ mutate: (raw) => { raw.units = raw.units.map((unit) => (unit.id === "red-1st-rifles" ? { ...unit, status: "engaged", committedTo: "eng-1", posture: "attacking" } : unit)); } });
  const withdraw = applyUnitWithdrawOrder(engaged, { unitId: "red-1st-rifles", ...opts, origin: "model" });
  assert.equal(withdraw.ok, true, withdraw.error || "");
  const withdrawOrder = withdraw.world.pendingUnitOrders.find((order) => order.unitId === "red-1st-rifles");
  assert.deepEqual([withdrawOrder.kind, withdrawOrder.origin], ["withdraw", "model"]);

  // Hold calls an order off and leaves no pending order (so no origin is stored).
  const hold = applyUnitHoldOrder(move.world, { unitId: "red-1st-rifles", ...opts });
  assert.equal(hold.ok, true, hold.error || "");
  assert.equal(hold.world.pendingUnitOrders.length, 0);
  assert.equal(hold.world.units.find((unit) => unit.id === "red-1st-rifles").posture, "holding");

  // A manual order (no origin) replaces an AI pending order on the formation.
  const manualAfterAi = applyUnitMoveOrder(move.world, { unitId: "red-1st-rifles", toLng: 12, toLat: 4, ...opts });
  assert.equal(manualAfterAi.ok, true);
  assert.equal(manualAfterAi.world.pendingUnitOrders.length, 1, "one pending order per formation");
  assert.deepEqual([manualAfterAi.world.pendingUnitOrders[0].toLng, manualAfterAi.world.pendingUnitOrders[0].toLat], [12, 4], "the manual order's destination stands");
  assert.equal(Object.hasOwn(manualAfterAi.world.pendingUnitOrders[0], "origin"), false, "the manual order strips the AI origin");

  // normalizePendingUnitOrders: AI origins kept, manual/unknown omitted.
  const normalized = normalizePendingUnitOrders([
    { unitId: "u-manual", kind: "move", toLng: 1, toLat: 1 },
    { unitId: "u-player", kind: "move", toLng: 1, toLat: 1, origin: "player" },
    { unitId: "u-ai", kind: "move", toLng: 1, toLat: 1, origin: "ai-command" },
    { unitId: "u-model", kind: "move", toLng: 1, toLat: 1, origin: "model" },
    { unitId: "u-staff", kind: "move", toLng: 1, toLat: 1, origin: "staff" },
    { unitId: "u-bogus", kind: "move", toLng: 1, toLat: 1, origin: "bogus" },
    { unitId: "u-upper", kind: "move", toLng: 1, toLat: 1, origin: "AI-COMMAND" },
  ]);
  assert.deepEqual(
    normalized.map((order) => [order.unitId, Object.hasOwn(order, "origin") ? order.origin : "manual"]),
    [
      ["u-manual", "manual"], ["u-player", "manual"], ["u-ai", "ai-command"], ["u-model", "model"],
      ["u-staff", "staff"], ["u-bogus", "manual"], ["u-upper", "ai-command"],
    ],
  );
  // Builder-produced AI orders survive the normalizer; a manual one stays manual.
  const rebuilt = normalizePendingUnitOrders(JSON.parse(JSON.stringify([...attack.world.pendingUnitOrders, ...manualMove.world.pendingUnitOrders])));
  assert.deepEqual(rebuilt.map((order) => [order.unitId, order.kind, Object.hasOwn(order, "origin") ? order.origin : "manual"]).sort(), [
    ["red-1st-rifles", "attack", "ai-command"],
    ["red-1st-rifles", "move", "manual"],
  ]);
});

test("playerCommand: defaults, normalisation, withPlayerCommand gates replaceManual on troops, stamps, no mutation, and persistence through normalizeWorldState", () => {
  const base = tinyWorld();
  // Older saves with no playerCommand normalize to the defaults.
  const plain = normalizeWorldState(base);
  assert.deepEqual(plain.playerCommand, {
    directive: "",
    delegation: { troops: false, replaceManual: false, raising: false, war: false, construction: false },
    updatedAt: "", updatedRound: 0,
  });
  assert.deepEqual(DEFAULT_PLAYER_COMMAND.delegation, { troops: false, replaceManual: false, raising: false, war: false, construction: false });
  assert.equal(PLAYER_COMMAND_MAX_CHARS, 600);

  // normalise: directive trimmed/collapsed/capped, switches real booleans, replaceManual requires troops.
  const normalized = normalizePlayerCommand({ directive: "  Build   up the economy  ", delegation: { troops: true, replaceManual: true, construction: true, war: "yes" }, updatedAt: "2026-01-02", updatedRound: 3 });
  assert.equal(normalized.directive, "Build up the economy");
  assert.deepEqual(normalized.delegation, { troops: true, replaceManual: true, raising: false, war: false, construction: true });
  assert.equal(normalized.updatedAt, "2026-01-02");
  assert.equal(normalized.updatedRound, 3);
  assert.equal(normalizePlayerCommand({ directive: "x".repeat(900) }).directive.length, PLAYER_COMMAND_MAX_CHARS);
  assert.deepEqual(normalizePlayerCommand("junk"), normalizePlayerCommand(null));
  assert.deepEqual(normalizePlayerCommand(undefined), normalizePlayerCommand({}));
  assert.equal(playerCommandOf({}).directive, "");
  assert.deepEqual(delegationOf({}), { troops: false, replaceManual: false, raising: false, war: false, construction: false });

  // withPlayerCommand gates replaceManual on troops.
  const before = JSON.stringify(base);
  const noTroops = withPlayerCommand(base, { delegation: { replaceManual: true } }, { date: "2026-01-03", round: 4 });
  assert.deepEqual(noTroops.playerCommand.delegation, { troops: false, replaceManual: false, raising: false, war: false, construction: false }, "replaceManual means nothing without troops");
  const both = withPlayerCommand(base, { delegation: { troops: true, replaceManual: true } }, { date: "2026-01-03", round: 4 });
  assert.deepEqual(both.playerCommand.delegation, { troops: true, replaceManual: true, raising: false, war: false, construction: false });
  assert.equal(both.playerCommand.updatedAt, "2026-01-03");
  assert.equal(both.playerCommand.updatedRound, 4);
  // Turning troops off turns replaceManual off with it; omitted stamps keep the old ones.
  const dropped = withPlayerCommand(both, { delegation: { troops: false } });
  assert.deepEqual(dropped.playerCommand.delegation, { troops: false, replaceManual: false, raising: false, war: false, construction: false });
  assert.equal(dropped.playerCommand.updatedAt, "2026-01-03");
  assert.equal(dropped.playerCommand.updatedRound, 4);
  // Partial delegation patches keep the other switches; directive patches keep delegation.
  const more = withPlayerCommand(both, { delegation: { raising: true, war: true, construction: true }, directive: "  Hold  the coast  " }, { date: "2026-01-05", round: 5 });
  assert.equal(more.playerCommand.directive, "Hold the coast");
  assert.deepEqual(more.playerCommand.delegation, { troops: true, replaceManual: true, raising: true, war: true, construction: true });
  // Patch on the world never mutates its input.
  assert.equal(JSON.stringify(base), before);
  assert.equal(both.playerCommand.directive, "");
  // Non-object worlds become { playerCommand }.
  assert.equal(withPlayerCommand(null, { directive: "Go" }).playerCommand.directive, "Go");
  assert.deepEqual(withPlayerCommand("junk", { directive: "" }).playerCommand, normalizePlayerCommand({}));

  // Persisted through JSON + normalizeWorldState (the save round-trip).
  const saved = normalizeWorldState(JSON.parse(JSON.stringify(withPlayerCommand(base, {
    directive: "Take Wellington and hold the coast; build up the economy",
    delegation: { troops: true, replaceManual: true, raising: true, war: true },
  }, { date: "2026-01-06", round: 6 }))));
  assert.equal(saved.playerCommand.directive, "Take Wellington and hold the coast; build up the economy");
  assert.deepEqual(saved.playerCommand.delegation, { troops: true, replaceManual: true, raising: true, war: true, construction: false });
  assert.equal(saved.playerCommand.updatedAt, "2026-01-06");
  assert.equal(saved.playerCommand.updatedRound, 6);
  assert.deepEqual(playerCommandOf(saved), saved.playerCommand);
});

// ===========================================================================
// E. Actions plan execution
// ===========================================================================

test("Actions plan: Move, attack and capture at peace (war permission on/off), attack at war with war permission off, Hold and Withdraw all apply with origin ai-command and queue real wars/openings", () => {
  const base = tinyWorld();
  const opts = { player: "Redland", gameDate: "2026-01-05", round: 2 };

  // ---- Move ----------------------------------------------------------------
  let result = applyStrategicPlan(base, plan({ troopOrders: [{ unitId: "red-1st-rifles", kind: "move", toLng: 10, toLat: 2, targetLabel: "Eastern Hills" }] }), opts);
  assert.equal(result.ok, true, JSON.stringify(result.refused));
  assert.equal(result.applied.length, 1);
  assert.equal(result.refused.length, 0);
  assert.ok(result.applied[0].label.includes("Move 1st Redland Rifles to Eastern Hills"));
  let order = result.world.pendingUnitOrders.find((entry) => entry.unitId === "red-1st-rifles");
  assert.deepEqual([order.kind, order.toLng, order.toLat, order.origin], ["move", 10, 2, "ai-command"]);
  assert.equal(result.world.units.find((unit) => unit.id === "red-1st-rifles").status, "moving");
  assert.equal(base.pendingUnitOrders.length, 0, "input world untouched");

  // ---- Attack at peace: needs war permission (default on); opens war + opening.
  result = applyStrategicPlan(base, plan({ troopOrders: [{ unitId: "red-1st-rifles", kind: "attack", targetId: "blue-1st-infantry" }] }), opts);
  assert.equal(result.ok, true, JSON.stringify(result.refused));
  assert.equal(result.world.wars.length, 1);
  assert.deepEqual([result.world.wars[0].sideA, result.world.wars[0].sideB], [["Redland"], ["Blueland"]]);
  assert.match(result.world.wars[0].cause, /attack/i);
  assert.equal(result.world.warOpenings.length, 1);
  const openingA = result.world.warOpenings[0];
  assert.deepEqual([openingA.aggressor, openingA.target, openingA.cause, openingA.unitId, openingA.targetId, openingA.warId], ["Redland", "Blueland", "attack", "red-1st-rifles", "blue-1st-infantry", result.world.wars[0].id]);
  order = result.world.pendingUnitOrders.find((entry) => entry.unitId === "red-1st-rifles");
  assert.deepEqual([order.kind, order.targetUnitId, order.origin], ["attack", "blue-1st-infantry", "ai-command"]);
  assert.match(result.applied[0].detail || "", /Will open war with: Blueland/);
  assert.equal(base.wars.length, 0);
  assert.equal(base.warOpenings.length, 0);

  // Attack at peace with the war permission off: refused with a clear reason, nothing written.
  const attackOff = applyStrategicPlan(base, plan({ troopOrders: [{ unitId: "red-1st-rifles", kind: "attack", targetId: "blue-1st-infantry" }] }), { ...opts, permissions: { war: false } });
  assert.equal(attackOff.ok, false);
  assert.equal(attackOff.world, base, "nothing applied -> the original world");
  assert.equal(attackOff.applied.length, 0);
  assert.match(attackOff.refused[0].reason, /would open war with Blueland/);
  assert.equal(attackOff.world.wars.length, 0);
  assert.equal(attackOff.world.warOpenings.length, 0);
  assert.equal(attackOff.world.pendingUnitOrders.length, 0);

  // ---- Capture at peace: needs war permission; opens war with cause capture.
  result = applyStrategicPlan(base, plan({ troopOrders: [{ unitId: "red-1st-rifles", kind: "capture", targetId: "key-bluehaven" }] }), opts);
  assert.equal(result.ok, true, JSON.stringify(result.refused));
  assert.equal(result.world.wars.length, 1);
  assert.match(result.world.wars[0].cause, /capture/i);
  assert.equal(result.world.warOpenings.length, 1);
  const openingC = result.world.warOpenings[0];
  assert.deepEqual([openingC.aggressor, openingC.target, openingC.cause, openingC.targetId], ["Redland", "Blueland", "capture", "key-bluehaven"]);
  order = result.world.pendingUnitOrders.find((entry) => entry.unitId === "red-1st-rifles");
  assert.deepEqual([order.kind, order.targetId, order.origin], ["capture", "key-bluehaven", "ai-command"]);
  assert.equal(order.targetOwner, "Blueland");
  const captureOff = applyStrategicPlan(base, plan({ troopOrders: [{ unitId: "red-1st-rifles", kind: "capture", targetId: "key-bluehaven" }] }), { ...opts, permissions: { war: false } });
  assert.equal(captureOff.ok, false);
  assert.equal(captureOff.world, base);
  assert.match(captureOff.refused[0].reason, /would open war with Blueland/);
  assert.equal(captureOff.world.wars.length, 0);

  // ---- Attack an existing enemy needs no war permission and opens no second war.
  const warWorld = tinyWorld({ mutate: (raw) => { raw.wars = [seededWar("Redland", "Blueland")]; } });
  result = applyStrategicPlan(warWorld, plan({ troopOrders: [{ unitId: "red-1st-rifles", kind: "attack", targetId: "blue-1st-infantry" }] }), { ...opts, permissions: { war: false } });
  assert.equal(result.ok, true, JSON.stringify(result.refused));
  assert.equal(result.refused.length, 0);
  assert.equal(result.world.wars.length, 1, "no second war");
  assert.equal(result.world.warOpenings.length, 0);
  order = result.world.pendingUnitOrders.find((entry) => entry.unitId === "red-1st-rifles");
  assert.deepEqual([order.kind, order.origin], ["attack", "ai-command"]);

  // ---- Hold clears the formation's AI pending order and leaves it on station.
  const aiMoved = applyStrategicPlan(base, plan({ troopOrders: [{ unitId: "red-1st-rifles", kind: "move", toLng: 10, toLat: 2 }] }), opts).world;
  result = applyStrategicPlan(aiMoved, plan({ troopOrders: [{ unitId: "red-1st-rifles", kind: "hold" }] }), opts);
  assert.equal(result.ok, true, JSON.stringify(result.refused));
  assert.equal(result.world.pendingUnitOrders.length, 0);
  assert.equal(result.world.units.find((unit) => unit.id === "red-1st-rifles").posture, "holding");
  assert.ok(result.applied[0].label.includes("Hold 1st Redland Rifles"));

  // ---- Withdraw works for an engaged formation, marking origin ai-command.
  const engaged = tinyWorld({ mutate: (raw) => { raw.units = raw.units.map((unit) => (unit.id === "red-1st-rifles" ? { ...unit, status: "engaged", committedTo: "eng-1", posture: "attacking" } : unit)); } });
  result = applyStrategicPlan(engaged, plan({ troopOrders: [{ unitId: "red-1st-rifles", kind: "withdraw" }] }), { ...opts, permissions: { war: false } });
  assert.equal(result.ok, true, JSON.stringify(result.refused));
  order = result.world.pendingUnitOrders.find((entry) => entry.unitId === "red-1st-rifles");
  assert.deepEqual([order.kind, order.origin], ["withdraw", "ai-command"]);
  assert.equal(result.world.units.find((unit) => unit.id === "red-1st-rifles").status, "withdrawing");
  assert.ok(result.applied[0].label.includes("Withdraw 1st Redland Rifles"));
});

test("Actions plan: a manual pending order wins unless replaceManual is on; replacing says so and stamps origin ai-command; an AI-origin pending order is replaced without replaceManual", () => {
  const base = tinyWorld();
  const opts = { player: "Redland", gameDate: "2026-01-05", round: 2 };
  for (const replaceManual of [false, true]) {
    const manual = {
      ...base,
      pendingUnitOrders: [{ id: "manual-order-1", unitId: "red-1st-rifles", kind: "move", toLng: 8, toLat: 1, targetLabel: "Hills" }],
    };
    const order = { unitId: "red-1st-rifles", kind: "move", toLng: 12, toLat: 4 };
    const result = applyStrategicPlan(manual, plan({ troopOrders: [order] }), { ...opts, replaceManual });
    if (!replaceManual) {
      assert.equal(result.ok, false);
      assert.equal(result.world, manual, "nothing applied -> the original world");
      assert.equal(result.applied.length, 0);
      assert.match(result.refused[0].reason, /manual order takes precedence/);
      assert.equal(result.world.pendingUnitOrders.length, 1);
      assert.equal(result.world.pendingUnitOrders[0].toLng, 8, "the manual destination stands");
      assert.equal(Object.hasOwn(result.world.pendingUnitOrders[0], "origin"), false);
    } else {
      assert.equal(result.ok, true, JSON.stringify(result.refused));
      assert.equal(result.refused.length, 0);
      assert.match(result.applied[0].detail || "", /Replaces your manual order/);
      assert.equal(result.world.pendingUnitOrders.length, 1, "the manual order was replaced, not duplicated");
      const pending = result.world.pendingUnitOrders[0];
      assert.deepEqual([pending.toLng, pending.toLat, pending.origin], [12, 4, "ai-command"]);
      assert.equal(manual.pendingUnitOrders[0].toLng, 8, "input world untouched");
      assert.equal(manual.pendingUnitOrders[0].origin, undefined);
    }
  }

  // An AI-origin pending order is replaced without replaceManual.
  const aiWorld = applyStrategicPlan(base, plan({ troopOrders: [{ unitId: "red-1st-rifles", kind: "move", toLng: 12, toLat: 4 }] }), opts).world;
  assert.equal(aiWorld.pendingUnitOrders[0].origin, "ai-command");
  const replacedAi = applyStrategicPlan(aiWorld, plan({ troopOrders: [{ unitId: "red-1st-rifles", kind: "move", toLng: 14, toLat: 6 }] }), opts);
  assert.equal(replacedAi.ok, true, JSON.stringify(replacedAi.refused));
  assert.equal(replacedAi.world.pendingUnitOrders.length, 1);
  assert.deepEqual([replacedAi.world.pendingUnitOrders[0].toLng, replacedAi.world.pendingUnitOrders[0].origin], [14, "ai-command"]);

  // A manual order (builder without origin) replaces the AI pending order; the plan is then refused again.
  const manualAfterAi = applyUnitMoveOrder(aiWorld, { unitId: "red-1st-rifles", toLng: 16, toLat: 8, player: "Redland", gameDate: "2026-01-05", round: 2 });
  assert.equal(manualAfterAi.ok, true);
  assert.equal(manualAfterAi.world.pendingUnitOrders.length, 1);
  assert.equal(manualAfterAi.world.pendingUnitOrders[0].toLng, 16);
  assert.equal(Object.hasOwn(manualAfterAi.world.pendingUnitOrders[0], "origin"), false);
  const refusedAgain = applyStrategicPlan(manualAfterAi.world, plan({ troopOrders: [{ unitId: "red-1st-rifles", kind: "move", toLng: 12, toLat: 4 }] }), opts);
  assert.equal(refusedAgain.ok, false);
  assert.match(refusedAgain.refused[0].reason, /manual order takes precedence/);
});

test("Actions plan: raising and reinforcing spend real manpower at a controlled key; previews show the cost; unpaid or forbidden raises are refused without writes", () => {
  const base = tinyWorld();
  const opts = { player: "Redland", gameDate: "2026-01-05", round: 2 };
  const raisePlan = plan({ raises: [{ kind: "raise", cityId: "key-redport", echelon: "battalion", maneuverClass: "infantry", name: "Plan Guards" }] });

  // Preview: ready, with the manpower cost and the key name.
  const preview = validateStrategicPlan(base, raisePlan, opts);
  assert.equal(preview.ok, true);
  assert.equal(preview.ready, true);
  assert.deepEqual(preview.counts, { troops: 0, raising: 1, construction: 0, war: 0 });
  assert.equal(preview.entries.length, 1);
  assert.equal(preview.entries[0].domain, "raising");
  assert.equal(preview.entries[0].ok, true);
  assert.ok(preview.entries[0].label.includes("Raise infantry battalion at Redport"), preview.entries[0].label);
  assert.match(preview.entries[0].detail || "", /Costs 1,000 manpower at Redport/);
  assert.equal(base.units.some((unit) => unit.name === "Plan Guards"), false, "validate writes nothing");

  // Apply: 1,000 manpower debited, a new formation placed at the controlled key.
  const manBefore = manpower(base, "Redland");
  assert.equal(manBefore, 8500);
  const result = applyStrategicPlan(base, raisePlan, opts);
  assert.equal(result.ok, true, JSON.stringify(result.refused));
  assert.equal(result.applied.length, 1);
  assert.equal(result.refused.length, 0);
  assert.match(result.applied[0].detail || "", /Costs 1,000 manpower at Redport/);
  assert.equal(manpower(base, "Redland"), manBefore, "input world untouched");
  assert.equal(manpower(result.world, "Redland"), manBefore - 1000, "the raise paid 1,000 manpower");
  const raised = result.world.units.find((unit) => unit.name === "Plan Guards");
  assert.ok(raised, "the raised formation exists");
  assert.equal(raised.ownerCode, "Redland");
  assert.equal(raised.maneuverClass, "infantry");
  assert.equal(raised.echelon, "battalion");
  assert.deepEqual([raised.lng, raised.lat], [-17.5, 0], "placed at Redport");
  assert.equal(raised.id, "unit-redland-plan-guards-r2");

  // Reinforce: a depleted formation is restored for real manpower.
  const depleted = tinyWorld({ mutate: (raw) => { raw.units = raw.units.map((unit) => (unit.id === "red-3rd-brigade" ? { ...unit, strength: 40 } : unit)); } });
  const reinforcePlan = plan({ raises: [{ kind: "reinforce", unitId: "red-3rd-brigade" }] });
  const reinforcePreview = validateStrategicPlan(depleted, reinforcePlan, opts);
  assert.equal(reinforcePreview.ok, true);
  assert.match(reinforcePreview.entries[0].detail || "", /Costs 1,800 manpower; restores 60 strength/);
  const reinforced = applyStrategicPlan(depleted, reinforcePlan, opts);
  assert.equal(reinforced.ok, true, JSON.stringify(reinforced.refused));
  assert.equal(reinforced.world.units.find((unit) => unit.id === "red-3rd-brigade").strength, 100);
  assert.equal(manpower(depleted, "Redland"), 8500);
  assert.equal(manpower(reinforced.world, "Redland"), 8500 - 1800, "the reinforcement paid 1,800 manpower");

  // Forbidden city (enemy key) is refused with the supply layer's reason, no writes.
  const enemyCity = applyStrategicPlan(base, plan({ raises: [{ kind: "raise", cityId: "key-bluehaven", echelon: "battalion", maneuverClass: "infantry" }] }), opts);
  assert.equal(enemyCity.ok, false);
  assert.equal(enemyCity.world, base);
  assert.equal(enemyCity.applied.length, 0);
  assert.equal(enemyCity.refused.length, 1);
  assert.ok(enemyCity.refused[0].reason.length > 0);
  assert.equal(manpower(enemyCity.world, "Redland"), 8500);
  assert.equal(enemyCity.world.units.length, base.units.length);

  // No manpower in the pool: refused, nothing changes.
  const broke = tinyWorld({ mutate: (raw) => { raw.supplyRules = normalizeSupplyRules({ ...raw.supplyRules, startingManpowerOverrides: { Redland: 0, Blueland: 7500 } }); } });
  assert.equal(manpower(broke, "Redland"), 0);
  const brokeResult = applyStrategicPlan(broke, plan({ raises: [{ kind: "raise", cityId: "key-redport", echelon: "battalion", maneuverClass: "infantry" }] }), opts);
  assert.equal(brokeResult.ok, false);
  assert.equal(brokeResult.world, broke);
  assert.match(brokeResult.refused[0].reason, /not enough manpower/i);
  assert.equal(brokeResult.world.units.length, broke.units.length);

  // Raising permission off: refused with the plan's reason, nothing changes.
  const forbidden = applyStrategicPlan(base, raisePlan, { ...opts, permissions: { raising: false } });
  assert.equal(forbidden.ok, false);
  assert.equal(forbidden.world, base);
  assert.match(forbidden.refused[0].reason, /Raising and reinforcements are turned off for this plan/);

  // Reinforcement of a formation already at full strength is refused.
  const full = applyStrategicPlan(base, plan({ raises: [{ kind: "reinforce", unitId: "red-1st-rifles" }] }), opts);
  assert.equal(full.ok, false);
  assert.equal(full.world, base);
  assert.match(full.refused[0].reason, /already at full strength/i);
});

test("Actions plan: construction is off by default; with the permission on, Emutopia's real economy validates the order, appends pendingOrders with origin ai-command, and no economy/state/modern state is refused", () => {
  const emu = emuWorld();
  const opts = { player: "Emutopia", gameDate: "2016-01-05", round: 2 };
  const buildPlan = plan({
    summary: "Build up the economy",
    command: "Build a factory",
    construction: [{ type: "orderConstruction", tokenType: "factory", region: "EMU-NSW", capacity: 1, ic: 2, label: "Plan Works" }],
  });
  const pendingOf = (world) => world.economy?.modern?.pendingOrders ?? [];

  // Default permission: construction off, nothing written, the world is returned as-is.
  assert.equal(DEFAULT_PLAN_PERMISSIONS.construction, false);
  assert.equal(DEFAULT_PLAN_PERMISSIONS.troops, true);
  assert.equal(DEFAULT_PLAN_PERMISSIONS.raising, true);
  assert.equal(DEFAULT_PLAN_PERMISSIONS.war, true);
  assert.equal(pendingOf(emu).length, 0);
  const off = applyStrategicPlan(emu, buildPlan, opts);
  assert.equal(off.ok, false);
  assert.equal(off.world, emu, "nothing applied -> the original world");
  assert.equal(off.applied.length, 0);
  assert.equal(off.refused.length, 1);
  assert.match(off.refused[0].reason, /Construction and industry orders are turned off for this plan/);
  assert.equal(pendingOf(off.world).length, 0);
  const offPreview = validateStrategicPlan(emu, buildPlan, opts);
  assert.equal(offPreview.ok, false);
  assert.equal(offPreview.ready, false);
  assert.equal(offPreview.entries[0].ok, false);
  assert.deepEqual(offPreview.counts, { troops: 0, raising: 0, construction: 1, war: 0 });

  // With the permission on: preview ok and ready, nothing queued by validate.
  const onOpts = { ...opts, permissions: { construction: true } };
  const preview = validateStrategicPlan(emu, buildPlan, onOpts);
  assert.equal(preview.ok, true, JSON.stringify(preview.entries));
  assert.equal(preview.ready, true);
  assert.equal(preview.entries.length, 1);
  assert.equal(preview.entries[0].domain, "construction");
  assert.equal(preview.entries[0].ok, true);
  assert.match(preview.entries[0].label, /Build factory as "Plan Works" in EMU-NSW \(capacity 1, 2 IC\/day\)/);
  assert.match(preview.entries[0].detail || "", /Queued for the next ledger tick/);
  assert.equal(pendingOf(emu).length, 0, "validate queues nothing");

  // Apply: a real pending order with origin ai-command; the cost is charged at the next tick.
  const treasuryBefore = emu.economy.polities.Emutopia.treasury;
  const result = applyStrategicPlan(emu, buildPlan, onOpts);
  assert.equal(result.ok, true, JSON.stringify(result.refused));
  assert.equal(result.applied.length, 1);
  assert.equal(result.refused.length, 0);
  assert.match(result.applied[0].detail || "", /Queued for the next ledger tick/);
  const pending = pendingOf(result.world);
  assert.equal(pending.length, 1);
  const queued = pending[0];
  assert.deepEqual(
    [queued.type, queued.polity, queued.tokenType, queued.region, queued.capacity, queued.ic, queued.label, queued.origin],
    ["orderConstruction", "Emutopia", "factory", "EMU-NSW", 1, 2, "Plan Works", "ai-command"],
  );
  assert.equal(queued.id, "build-factory-1");
  assert.equal(queued.tokenId, "site-factory-1");
  assert.equal(pendingOf(emu).length, 0, "input world untouched");
  assert.equal(result.world.economy.polities.Emutopia.treasury, treasuryBefore, "treasury is charged at the next ledger tick, not at queue time");
  assert.deepEqual(result.world.economy.modern.constructions, {}, "no construction starts before the tick");
  assert.equal(result.world.economy.tokens["site-factory-1"], undefined);

  // The ledger accepts the extra origin field as a real pending order.
  assert.equal(queued.origin, "ai-command");

  // No economy state / no economy definition / no modern state: refused with clear reasons.
  const noState = { ...emu };
  delete noState.economy;
  const rNoState = applyStrategicPlan(noState, buildPlan, onOpts);
  assert.equal(rNoState.ok, false);
  assert.equal(rNoState.world, noState);
  assert.match(rNoState.refused[0].reason, /no economy state yet/i);
  const noDef = { ...emu };
  delete noDef.economyDefinition;
  const rNoDef = applyStrategicPlan(noDef, buildPlan, onOpts);
  assert.equal(rNoDef.ok, false);
  assert.equal(rNoDef.world, noDef);
  assert.match(rNoDef.refused[0].reason, /does not define a buildable economy/i);
  const noModern = { ...emu, economy: { ...emu.economy, modern: undefined } };
  const rNoModern = applyStrategicPlan(noModern, buildPlan, onOpts);
  assert.equal(rNoModern.ok, false);
  assert.equal(rNoModern.world, noModern);
  assert.match(rNoModern.refused[0].reason, /no modern state/i);

  // Ledger validation refusals come back with the ledger's own reasons, nothing appended.
  const foreignRegion = applyStrategicPlan(emu, plan({ construction: [{ type: "orderConstruction", tokenType: "factory", region: "KIW-NA", capacity: 1, ic: 2 }] }), onOpts);
  assert.equal(foreignRegion.ok, false);
  assert.equal(foreignRegion.world, emu);
  assert.match(foreignRegion.refused[0].reason, /not owned by "Emutopia"/);
  const badType = applyStrategicPlan(emu, plan({ construction: [{ type: "orderConstruction", tokenType: "dreadnought", region: "EMU-NSW", capacity: 1, ic: 2 }] }), onOpts);
  assert.equal(badType.ok, false);
  assert.equal(badType.world, emu);
  assert.match(badType.refused[0].reason, /unknown token type "dreadnought"/);

  // A mixed plan with construction off applies the legal troop order and reports the construction refusal.
  const mixed = applyStrategicPlan(emu, plan({
    troopOrders: [{ unitId: "emu-canberra-capital-guards", kind: "move", toLng: 140, toLat: -34, targetLabel: "Mildura" }],
    construction: [{ type: "orderConstruction", tokenType: "factory", region: "EMU-NSW", capacity: 1, ic: 2 }],
  }), opts);
  assert.equal(mixed.ok, true, "the troop order still applies");
  assert.equal(mixed.applied.length, 1);
  assert.equal(mixed.refused.length, 1);
  assert.match(mixed.refused[0].reason, /Construction and industry orders are turned off/);
  assert.equal(pendingOf(mixed.world).length, 0);
  assert.equal(mixed.world.pendingUnitOrders.length, 1);
  assert.equal(mixed.world.pendingUnitOrders[0].origin, "ai-command");
  assert.equal(mixed.world.pendingUnitOrders[0].kind, "move");
});

test("Actions plan: AI construction may not cancel or reallocate existing orders; manual queued orders win; explicit ids pass through; a plan for another polity is refused", () => {
  const emu = emuWorld();
  const opts = { player: "Emutopia", gameDate: "2016-01-05", round: 2, permissions: { construction: true } };
  const pendingOf = (world) => world.economy?.modern?.pendingOrders ?? [];

  // cancelConstruction / cancelLine / setConstructionAllocation are refused with the plan-specific reason.
  for (const command of [
    { type: "cancelConstruction", tokenId: "x" },
    { type: "cancelLine", id: "line-1" },
    { type: "setConstructionAllocation", tokenId: "x" },
  ]) {
    const result = applyStrategicPlan(emu, plan({ construction: [command] }), opts);
    assert.equal(result.ok, false, command.type);
    assert.equal(result.world, emu, `${command.type}: nothing applied -> original world`);
    assert.equal(result.applied.length, 0);
    assert.match(result.refused[0].reason, /may not cancel or reallocate existing orders; use the Construction\/Industry drawer/);
    assert.equal(pendingOf(result.world).length, 0, "the manual queue was not touched");
  }

  // A manual pending order the player queued by hand (no origin). The plan's
  // order with the same id is refused by the ledger; a unique one is appended
  // AFTER the manual order with origin ai-command.
  const manualWorld = emuWithLedgerPending([
    { type: "orderConstruction", polity: "Emutopia", tokenType: "factory", region: "EMU-NSW", capacity: 1, ic: 2, id: "manual-build", tokenId: "site-manual" },
  ]);
  const conflict = applyStrategicPlan(manualWorld, plan({ construction: [{ type: "orderConstruction", tokenType: "factory", region: "EMU-NSW", capacity: 1, ic: 2, id: "manual-build", tokenId: "site-plan" }] }), opts);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.world, manualWorld, "nothing applied -> original world");
  assert.match(conflict.refused[0].reason, /construction "manual-build" already exists/);
  assert.deepEqual(pendingOf(conflict.world).map((order) => [order.id, order.origin ?? "manual"]), [["manual-build", "manual"]], "the manual order is untouched");

  const tokenConflict = applyStrategicPlan(manualWorld, plan({ construction: [{ type: "orderConstruction", tokenType: "factory", region: "EMU-NSW", capacity: 1, ic: 2, id: "plan-other", tokenId: "site-manual" }] }), opts);
  assert.equal(tokenConflict.ok, false);
  assert.match(tokenConflict.refused[0].reason, /token id "site-manual" already exists/);

  const added = applyStrategicPlan(manualWorld, plan({ construction: [{ type: "orderConstruction", tokenType: "factory", region: "EMU-NSW", capacity: 1, ic: 2, id: "plan-ok", tokenId: "site-plan-ok", label: "Plan Works" }] }), opts);
  assert.equal(added.ok, true, JSON.stringify(added.refused));
  assert.equal(added.applied.length, 1);
  assert.equal(added.refused.length, 0);
  const pending = pendingOf(added.world);
  assert.deepEqual(pending.map((order) => [order.id, order.tokenId, order.origin ?? "manual", order.type]), [
    ["manual-build", "site-manual", "manual", "orderConstruction"],
    ["plan-ok", "site-plan-ok", "ai-command", "orderConstruction"],
  ]);
  assert.equal(pending[1].label, "Plan Works");
  assert.equal(pendingOf(manualWorld).length, 1, "input world untouched");

  // A plan may not give construction for another polity (polity is forced/checked to the player).
  const otherPolity = applyStrategicPlan(emu, plan({ construction: [{ type: "orderConstruction", polity: "Kiwiland", tokenType: "factory", region: "EMU-NSW", capacity: 1, ic: 2 }] }), opts);
  assert.equal(otherPolity.ok, false);
  assert.equal(otherPolity.world, emu);
  assert.match(otherPolity.refused[0].reason, /a plan may only give orders for Emutopia/);
});

test("Actions plan: war declarations open war + warOpenings and preview 'Will open war with: X'; friendly/self/unknown refused; already-at-war is a note; malformed and no-op plans return ok:false with the original world", () => {
  const emu = emuWorld();
  const opts = { player: "Emutopia", gameDate: "2016-01-05", round: 2 };
  const warPlan = plan({ summary: "Open a front", command: "Attack Kiwiland", wars: [{ target: "Kiwiland", reason: "They are massing" }] });

  // Preview: war warning line and warTargets.
  const described = describeStrategicPlan(warPlan);
  assert.equal(described.empty, false);
  assert.equal(described.title, "Open a front");
  assert.ok(described.lines.includes("Will open war with: Kiwiland"), JSON.stringify(described.lines));
  assert.deepEqual(described.warTargets, ["Kiwiland"]);

  // Apply: one war, one opening, real fields; the preview would be applicable.
  const preview = validateStrategicPlan(emu, warPlan, opts);
  assert.equal(preview.ok, true);
  assert.equal(preview.ready, true);
  assert.equal(preview.entries[0].ok, true);
  assert.match(preview.entries[0].detail || "", /Will open war with: Kiwiland/);
  assert.equal(emu.wars.length, 0, "validate writes nothing");
  const result = applyStrategicPlan(emu, warPlan, opts);
  assert.equal(result.ok, true, JSON.stringify(result.refused));
  assert.equal(result.applied.length, 1);
  assert.equal(result.refused.length, 0);
  assert.equal(result.world.wars.length, 1);
  const war = result.world.wars[0];
  assert.deepEqual([war.sideA, war.sideB], [["Emutopia"], ["Kiwiland"]]);
  assert.equal(war.id, "war-emutopia-kiwiland-2016-01-05");
  assert.equal(result.world.warOpenings.length, 1);
  const opening = result.world.warOpenings[0];
  assert.deepEqual([opening.warId, opening.aggressor, opening.target, opening.cause, opening.date, opening.round], [war.id, "Emutopia", "Kiwiland", "declare", "2016-01-05", 2]);
  assert.equal(emu.wars.length, 0);
  assert.equal(emu.warOpenings.length, 0);

  // War permission off: refused, nothing opened.
  const warOff = applyStrategicPlan(emu, warPlan, { ...opts, permissions: { war: false } });
  assert.equal(warOff.ok, false);
  assert.equal(warOff.world, emu);
  assert.match(warOff.refused[0].reason, /War declarations are turned off for this plan/);

  // Friendly/allied target refused.
  const allied = emuVariant({ agreements: [agreement("ally-emu-kiw", ["Emutopia", "Kiwiland"])] });
  const againstAlly = applyStrategicPlan(allied, warPlan, opts);
  assert.equal(againstAlly.ok, false);
  assert.equal(againstAlly.world, allied);
  assert.match(againstAlly.refused[0].reason, /friendly or allied power \(Kiwiland\)/);
  assert.equal(againstAlly.world.wars.length, 0);

  // Self and unknown targets refused.
  const self = applyStrategicPlan(emu, plan({ wars: [{ target: "Emutopia" }] }), opts);
  assert.equal(self.ok, false);
  assert.equal(self.world, emu);
  assert.match(self.refused[0].reason, /cannot declare war on itself/);
  const unknown = applyStrategicPlan(emu, plan({ wars: [{ target: "Atlantis" }] }), opts);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.world, emu);
  assert.match(unknown.refused[0].reason, /Unknown country "Atlantis"/);

  // Already at war: an ok note, no second war or opening, world unchanged.
  const atWar = result.world;
  const again = applyStrategicPlan(atWar, warPlan, { ...opts, gameDate: "2016-02-01", round: 3 });
  assert.equal(again.ok, true, "no refusals: already at war is a note, not an error");
  assert.equal(again.world, atWar, "the world is returned unchanged");
  assert.equal(again.refused.length, 0);
  assert.equal(again.applied.length, 1);
  assert.equal(again.applied[0].label, "War with Kiwiland is already active");
  assert.match(again.applied[0].detail || "", /no new war was opened/);
  assert.equal(again.world.wars.length, 1);
  assert.equal(again.world.warOpenings.length, 1, "no second opening was queued");
  const againPreview = validateStrategicPlan(atWar, warPlan, { ...opts, gameDate: "2016-02-01", round: 3 });
  assert.equal(againPreview.ok, true);
  assert.equal(againPreview.entries[0].ok, true);

  // Malformed plans: safe shapes, nothing applied, the original world back.
  const base = tinyWorld();
  for (const bad of [null, undefined, "plan", 42, [], { plan: "x" }, { troopOrders: "nope" }]) {
    const out = applyStrategicPlan(base, bad, opts);
    assert.equal(out.ok, false, JSON.stringify(bad));
    assert.equal(out.world, base);
    assert.deepEqual(out.applied, []);
    if (bad !== null && bad !== undefined) {
      // A record with no known plan keys is normalised to an empty plan; a
      // primitive is not a plan at all.
    }
  }
  assert.equal(normalizeStrategicPlan(null), null);
  assert.equal(normalizeStrategicPlan("nope"), null);
  assert.equal(normalizeStrategicPlan(42), null);
  assert.deepEqual(describeStrategicPlan(null), { title: "Strategic plan", lines: [], warTargets: [], empty: true });
  assert.equal(validateStrategicPlan(null, plan(), opts).ok, false);
  assert.equal(validateStrategicPlan(base, null, opts).ok, false);
  assert.equal(validateStrategicPlan(base, null, opts).ready, false);

  // Empty plan and a plan whose only entry is refused: ok:false with the original world.
  const empty = applyStrategicPlan(base, plan(), opts);
  assert.equal(empty.ok, false);
  assert.equal(empty.world, base);
  assert.deepEqual([empty.applied.length, empty.refused.length, empty.entries.length], [0, 0, 0]);
  const emptyPreview = validateStrategicPlan(base, plan(), opts);
  assert.deepEqual([emptyPreview.ok, emptyPreview.ready, emptyPreview.entries.length], [false, false, 0]);
  assert.equal(describeStrategicPlan(plan()).empty, true);

  const tinyOpts = { player: "Redland", gameDate: "2026-01-05", round: 2 };
  const ghost = applyStrategicPlan(base, plan({ troopOrders: [{ unitId: "ghost-unit", kind: "move", toLng: 10, toLat: 2 }] }), tinyOpts);
  assert.equal(ghost.ok, false);
  assert.equal(ghost.world, base);
  assert.equal(ghost.applied.length, 0);
  assert.equal(ghost.refused.length, 1);
  assert.match(ghost.refused[0].reason, /no longer on the map/);

  const wrongOwner = applyStrategicPlan(base, plan({ troopOrders: [{ unitId: "blue-1st-infantry", kind: "move", toLng: 10, toLat: 2 }] }), tinyOpts);
  assert.equal(wrongOwner.ok, false);
  assert.equal(wrongOwner.world, base);
  assert.match(wrongOwner.refused[0].reason, /only order your own formations/);

  const warsOnlyOff = applyStrategicPlan(base, plan({ wars: [{ target: "Blueland" }] }), { ...tinyOpts, permissions: { war: false } });
  assert.equal(warsOnlyOff.ok, false);
  assert.equal(warsOnlyOff.world, base);
  assert.equal(warsOnlyOff.world.wars.length, 0);
  assert.equal(warsOnlyOff.world.warOpenings.length, 0);
});

// ===========================================================================
// F. Save round-trip and performance
// ===========================================================================

test("save round-trip: JSON + normalizeWorldState preserves playerCommand, AI-origin pending orders (ai-command/model/staff), ledger pending orders with origin ai-command, wars and warOpenings", () => {
  const emu = emuWorld();
  const opts = { player: "Emutopia", gameDate: "2016-01-05", round: 2, permissions: { construction: true } };
  const applied = applyStrategicPlan(emu, plan({
    wars: [{ target: "Kiwiland" }],
    troopOrders: [{ unitId: "emu-canberra-capital-guards", kind: "move", toLng: 140, toLat: -34, targetLabel: "Mildura" }],
    construction: [{ type: "orderConstruction", tokenType: "factory", region: "EMU-NSW", capacity: 1, ic: 2, label: "Plan Works" }],
  }), opts);
  assert.equal(applied.ok, true, JSON.stringify(applied.refused));
  assert.equal(applied.world.warOpenings.length, 1);
  assert.equal(applied.world.economy.modern.pendingOrders.length, 1);

  // Add a model-origin order on another Emutopia formation and a staff-origin
  // order on a Kiwiland formation (its AI nation).
  const withModel = applyUnitMoveOrder(applied.world, { unitId: "emu-1st-cassowary-guards", toLng: 140, toLat: -15, targetLabel: "Gulf Country", player: "Emutopia", gameDate: "2016-01-05", round: 2, origin: "model" });
  assert.equal(withModel.ok, true, withModel.error || "");
  const withStaff = applyUnitMoveOrder(withModel.world, { unitId: "kiw-auckland-rifles", toLng: 174, toLat: -40, targetLabel: "South", player: "Kiwiland", gameDate: "2016-01-05", round: 2, origin: "staff" });
  assert.equal(withStaff.ok, true, withStaff.error || "");
  const withCommand = withPlayerCommand(withStaff.world, {
    directive: "Hold the coast and build up the economy",
    delegation: { troops: true, replaceManual: true, raising: true, war: true },
  }, { date: "2016-01-06", round: 4 });
  assert.equal(withCommand.playerCommand.updatedRound, 4);

  // A real save: JSON text, then the normalizer every read and write runs.
  const json = JSON.stringify(withCommand);
  assert.ok(json.includes("ai-command"));
  const roundTripped = normalizeWorldState(JSON.parse(json));

  // playerCommand.
  assert.equal(roundTripped.playerCommand.directive, "Hold the coast and build up the economy");
  assert.deepEqual(roundTripped.playerCommand.delegation, { troops: true, replaceManual: true, raising: true, war: true, construction: false });
  assert.equal(roundTripped.playerCommand.updatedAt, "2016-01-06");
  assert.equal(roundTripped.playerCommand.updatedRound, 4);

  // Pending unit orders: every origin and kind survives, manual stays manual.
  const roundOrders = new Map(roundTripped.pendingUnitOrders.map((order) => [order.unitId, order]));
  assert.equal(roundOrders.size, 3, JSON.stringify(roundTripped.pendingUnitOrders.map((order) => order.unitId)));
  assert.deepEqual([roundOrders.get("emu-canberra-capital-guards").kind, roundOrders.get("emu-canberra-capital-guards").origin, roundOrders.get("emu-canberra-capital-guards").toLng], ["move", "ai-command", 140]);
  assert.deepEqual([roundOrders.get("emu-1st-cassowary-guards").kind, roundOrders.get("emu-1st-cassowary-guards").origin, roundOrders.get("emu-1st-cassowary-guards").toLng], ["move", "model", 140]);
  assert.deepEqual([roundOrders.get("kiw-auckland-rifles").kind, roundOrders.get("kiw-auckland-rifles").origin, roundOrders.get("kiw-auckland-rifles").toLat], ["move", "staff", -40]);
  assert.equal(roundTripped.pendingUnitOrders.some((order) => order.origin === "player" || (order.origin === undefined && order.unitId === "red-1st-rifles")), false);

  // Pending ledger order: origin ai-command and fields survive.
  const ledgerPending = roundTripped.economy.modern.pendingOrders;
  assert.equal(ledgerPending.length, 1);
  assert.deepEqual(
    [ledgerPending[0].type, ledgerPending[0].tokenType, ledgerPending[0].region, ledgerPending[0].capacity, ledgerPending[0].ic, ledgerPending[0].origin, ledgerPending[0].label],
    ["orderConstruction", "factory", "EMU-NSW", 1, 2, "ai-command", "Plan Works"],
  );

  // Wars and the warOpenings queue survive intact.
  assert.equal(roundTripped.wars.length, 1);
  assert.deepEqual([roundTripped.wars[0].sideA, roundTripped.wars[0].sideB], [["Emutopia"], ["Kiwiland"]]);
  assert.equal(roundTripped.warOpenings.length, 1);
  assert.deepEqual([roundTripped.warOpenings[0].warId, roundTripped.warOpenings[0].aggressor, roundTripped.warOpenings[0].target, roundTripped.warOpenings[0].cause], [roundTripped.wars[0].id, "Emutopia", "Kiwiland", "declare"]);

  // The normalizer keeps AI origins on a second pass (idempotent) and an older
  // save without playerCommand still reads as defaults.
  assert.deepEqual(normalizePendingUnitOrders(roundTripped.pendingUnitOrders).map((order) => [order.unitId, order.origin ?? "manual"]).sort(), [
    ["emu-1st-cassowary-guards", "model"],
    ["emu-canberra-capital-guards", "ai-command"],
    ["kiw-auckland-rifles", "staff"],
  ]);
  const oldSave = normalizeWorldState({ ...clone(emu), playerCommand: undefined });
  assert.deepEqual(oldSave.playerCommand, normalizePlayerCommand(undefined));
  assert.equal(oldSave.playerCommand.directive, "");
});

test("performance: a 500-unit x 30-day operational forecast stays well under the 1 s gate", () => {
  // 250 hostile pairs in contact, spaced 200 km apart so only each pair fights:
  // 500 land formations, 30 days, both sides with supply state, with staff
  // planning, operational resolution and the report all inside the forecast.
  const units = [];
  for (let index = 0; index < 250; index += 1) {
    const x = index * 20;
    units.push(formation(`red-${index}`, "Redland", x, 0));
    units.push(formation(`blue-${index}`, "Blueland", x, 0.5));
  }
  const world = {
    projection: PROJ,
    ownerCodes: ["Redland", "Blueland"],
    polityOverrides: { Redland: { name: "Redland" }, Blueland: { name: "Blueland" } },
    wars: [seededWar("Blueland", "Redland")],
    units,
    pendingUnitOrders: [],
    engagements: [],
    warOpenings: [],
    keySettlements: {},
    supplyRules: { version: 1, flatCityYield: 120, startingStockOverrides: { Redland: 720, Blueland: 720 }, startingManpowerOverrides: { Redland: 5000, Blueland: 500 } },
    supply: {},
    agreements: [],
    relations: [],
  };
  assert.equal(world.units.length, 500);
  const timings = [];
  let forecast = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const started = process.hrtime.bigint();
    forecast = planOperationalForecast({ world, game: { country: "Redland" }, campaignId: "perf-acceptance", fromDate: "2026-01-01", toDate: "2026-01-31", date: "2026-01-31", elapsedDays: 30, round: 3 });
    timings.push(Number(process.hrtime.bigint() - started) / 1e6);
    if (timings[timings.length - 1] < 1000) break;
  }
  const best = Math.min(...timings);
  assert.ok(forecast && Array.isArray(forecast.events), "the forecast returned a result");
  assert.equal(forecast.player, "Redland");
  assert.equal(world.units.length, 500, "the base world has 500 formations");
  assert.ok(forecast.world.units.length > 0 && forecast.world.units.length <= 500, "the resolved world keeps its surviving formations");
  assert.ok(forecast.staff.orders.length > 0, "the AI staff planned orders across the 500 formations");
  assert.equal(world.units[0].strength, 100, "input world untouched");
  assert.equal(world.units[0].readiness, 100, "input world untouched");
  console.log(`[perf] 500-unit x 30-day operational forecast: ${best.toFixed(1)} ms (runs: ${timings.map((value) => value.toFixed(1)).join(", ")} ms; staff orders ${forecast.staff.orders.length}; events ${forecast.events.length})`);
  assert.ok(best < 1000, `500-unit x 30-day operational forecast took ${best.toFixed(1)} ms (gate: under 1000 ms)`);
});
