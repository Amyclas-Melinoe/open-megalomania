/*! Open Megalomania — fork: Stage 4 strategic command bridge tests, 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/strategicCommand.test.js
//
// Covers the Actions-panel plan bridge (validateStrategicPlan /
// applyStrategicPlan) and the next-skip operational request channel
// (applyOperationalOrderRequests) per analysis/stage4-contracts.md §3.5:
//   - normalisation, description and malformed input (never throws);
//   - troop orders: origin "ai-command", manual precedence / replaceManual,
//     war permission, at-peace attack/capture opening war via
//     openWarAtOrderIssue, land-manoeuvre restriction, engine refusals;
//   - raises/reinforcements through supply.js: real manpower cost, preview
//     cost, controlled key settlement, refusals;
//   - construction/industry: default off, player polity forced, ledger
//     validation (ownership, recipes, capacity, ids, costs, conflicts with the
//     player's queued manual orders), append with origin "ai-command",
//     forbidden cancel/reallocate types, no economy / no modern state;
//   - war declarations: permission, friendly/self/unknown/already-at-war,
//     warOpenings queue, war-first ordering with attack/capture;
//   - operational requests: owner scoping (orders / war / raises /
//     replaceManual), origins, next-skip queueing, refusals;
//   - determinism, input immutability, save-normaliser round-trip.

import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_PLAN_PERMISSIONS,
  STRATEGIC_PLAN_PERMISSIONS,
  applyOperationalOrderRequests,
  applyStrategicPlan,
  describeStrategicPlan,
  normalizeStrategicPlan,
  planOutcomeForPrompt,
  validateStrategicPlan,
} from "./strategicCommand.js";
import { buildMapFacts } from "../engine/map/mapFacts.js";
import { SYNTHETIC_WORLD, syntheticRegionsFeatureCollection } from "../engine/map/syntheticMap.js";
import { normalizeEconomyDefinition } from "../engine/economy/definitions.js";
import { createEconomyState } from "../engine/economy/state.js";
import { buildModernEconomyDefinition } from "../engine/economy/modernPreset.js";
import { tickEconomy } from "../engine/economy/tick.js";
import { normalizePendingUnitOrders, normalizeWorldState } from "./gameState.js";

const clone = (value) => JSON.parse(JSON.stringify(value));
const stripVolatile = (value) => JSON.parse(JSON.stringify(value, (key, field) => (key === "updatedAt" ? "" : field)));

// ---- fixture: synthetic Aland/Borland world with a modern economy -----------

const FACTS = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });

const REGION_OVERRIDES = {
  "reg-ali-1": "Aland", "reg-ali-2": "Aland", "reg-ali-3": "Aland", "reg-ali-4": "Aland",
  "reg-bor-1": "Borland", "reg-bor-2": "Borland", "reg-bor-3": "Borland", "reg-bor-4": "Borland", "reg-bor-5": "Borland",
};

const buildDefinition = (overrides = {}) => normalizeEconomyDefinition(buildModernEconomyDefinition(FACTS, {
  id: "strategic-command-test-v1",
  label: "Strategic command test economy",
  polities: [
    { polity: "Aland", population: 500000, treasury: 2_000_000_000, gdpPerPerson: 30000 },
    { polity: "Borland", population: 120000, treasury: 500_000_000, gdpPerPerson: 18000 },
  ],
  sites: [
    { id: "ali-factory", type: "factory", region: "reg-ali-2", capacity: 10, owner: "Aland", label: "Alder Works" },
    { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 2, owner: "Aland" },
    { id: "ali-office-2", type: "office", region: "reg-ali-1", capacity: 1, owner: "Aland" },
    { id: "bor-factory", type: "factory", region: "reg-bor-1", capacity: 4, owner: "Borland" },
  ],
  ...overrides,
}), { mapFacts: FACTS });

const DEFINITION = buildDefinition();

const units = () => [
  { id: "ali-inf-1", name: "1st Alder Rifles", type: "infantry", ownerCode: "Aland", strength: 100, readiness: 100, lng: 5, lat: 5, regionId: "reg-ali-1", status: "idle", posture: "", echelon: "battalion", maneuverClass: "infantry" },
  { id: "ali-armour-1", name: "1st Alder Armoured", type: "armor", ownerCode: "Aland", strength: 100, readiness: 100, lng: 6, lat: 5, regionId: "reg-ali-1", status: "idle", posture: "", echelon: "battalion", maneuverClass: "armour" },
  { id: "ali-arty-1", name: "Alder Field Artillery", type: "artillery", ownerCode: "Aland", strength: 100, readiness: 100, lng: 5, lat: 6, regionId: "reg-ali-1", status: "idle", posture: "", echelon: "battalion", maneuverClass: "artillery" },
  { id: "ali-garrison-1", name: "Alder Garrison", type: "garrison", ownerCode: "Aland", strength: 100, readiness: 100, lng: 5, lat: 3, regionId: "reg-ali-1", status: "idle", posture: "", echelon: "battalion", maneuverClass: "garrison" },
  { id: "ali-navy-1", name: "Alder Fleet", type: "naval", ownerCode: "Aland", strength: 100, readiness: 100, lng: 5, lat: 8, status: "idle", posture: "", maneuverClass: "naval" },
  { id: "ali-weak-1", name: "Depleted Battalion", type: "infantry", ownerCode: "Aland", strength: 40, readiness: 100, lng: 7, lat: 5, regionId: "reg-ali-1", status: "idle", posture: "", echelon: "battalion", maneuverClass: "infantry" },
  { id: "ali-engaged-1", name: "Engaged Brigade", type: "infantry", ownerCode: "Aland", strength: 100, readiness: 100, lng: 9, lat: 5, regionId: "reg-ali-1", status: "engaged", posture: "holding", committedTo: "eng-1", echelon: "brigade", maneuverClass: "infantry" },
  { id: "bor-inf-1", name: "1st Birch Guards", type: "infantry", ownerCode: "Borland", strength: 100, readiness: 100, lng: 25, lat: 5, regionId: "reg-bor-1", status: "idle", posture: "", echelon: "battalion", maneuverClass: "infantry" },
  { id: "bor-inf-2", name: "2nd Birch Guards", type: "infantry", ownerCode: "Borland", strength: 100, readiness: 100, lng: 26, lat: 5, regionId: "reg-bor-1", status: "idle", posture: "", echelon: "battalion", maneuverClass: "infantry" },
  { id: "bor-weak-1", name: "Depleted Birch Battalion", type: "infantry", ownerCode: "Borland", strength: 50, readiness: 100, lng: 24, lat: 5, regionId: "reg-bor-1", status: "idle", posture: "", echelon: "battalion", maneuverClass: "infantry" },
];

const baseWorld = (overrides = {}) => ({
  ownerCodes: ["Aland", "Borland"],
  regionOwnershipOverrides: { ...REGION_OVERRIDES },
  keySettlements: {
    "reg-ali-1": [{ id: "key-alder", name: "Alder", regionId: "reg-ali-1", kind: "city", city: "Alder", lng: 5, lat: 3, population: 500000, administrative: true, ownerCode: "Aland" }],
    "reg-bor-1": [{ id: "key-birch", name: "Birch", regionId: "reg-bor-1", kind: "city", city: "Birch", lng: 25, lat: 5, population: 120000, administrative: true, ownerCode: "Borland" }],
  },
  supplyRules: {
    version: 1,
    startingStockOverrides: { Aland: 3000, Borland: 1000 },
    startingManpowerOverrides: { Aland: 5000, Borland: 2600 },
  },
  supply: {},
  units: units(),
  pendingUnitOrders: [],
  wars: [],
  warOpenings: [],
  agreements: [],
  engagements: [],
  economyDefinition: DEFINITION,
  economy: createEconomyState(DEFINITION, { startDate: "2030-01-01" }),
  ...overrides,
});

const unitOf = (world, id) => world.units.find((entry) => entry.id === id) ?? null;
const pendingOf = (world, unitId) => (Array.isArray(world.pendingUnitOrders) ? world.pendingUnitOrders : []).find((order) => order && order.unitId === unitId) ?? null;
const pendingLedger = (world) => world.economy?.modern?.pendingOrders ?? [];

const plan = (overrides = {}) => ({
  summary: "Test plan",
  command: "Test command",
  troopOrders: [],
  raises: [],
  construction: [],
  wars: [],
  notes: [],
  ...overrides,
});

const aland = (overrides = {}) => ({
  player: "Aland",
  gameDate: "2030-02-01",
  round: 2,
  mapFacts: FACTS,
  ...overrides,
});

const withConstruction = (overrides = {}) => aland({ permissions: { construction: true }, ...overrides });

const withAlliance = () => {
  const world = baseWorld();
  world.agreements = [{ id: "ally-1", type: "alliance", status: "active", parties: ["Aland", "Borland"] }];
  return world;
};

const withWar = () => {
  const world = baseWorld();
  world.wars = [{ id: "war-1", title: "Existing War", status: "active", sideA: ["Aland"], sideB: ["Borland"], startedDate: "2030-01-01" }];
  return world;
};

const withAliases = () => baseWorld({
  polityOverrides: {
    Aland: { code: "AL", name: "Aland", aliases: ["Alandia"] },
    Borland: { code: "BOR", name: "Borland", aliases: ["Borlandia"] },
  },
});

// ===========================================================================
// 1. Constants, normalisation and description
// ===========================================================================

test("constants: the four plan permissions and the default toggles (construction off)", () => {
  assert.deepEqual([...STRATEGIC_PLAN_PERMISSIONS], ["troops", "raising", "construction", "war"]);
  assert.deepEqual({ ...DEFAULT_PLAN_PERMISSIONS }, { troops: true, raising: true, construction: false, war: true });
});

test("normalizeStrategicPlan bounds and sanitises a plan, accepts a full answer wrapper, and never throws", () => {
  for (const junk of [null, undefined, "plan", 42, true, [], [1, 2], () => {}]) {
    assert.equal(normalizeStrategicPlan(junk), null, `junk ${String(junk)} -> null`);
  }
  // An empty record, or a full answer that carries no plan, is not a plan.
  assert.equal(normalizeStrategicPlan({}), null);
  assert.equal(normalizeStrategicPlan({ reply: "No plan needed.", mode: "advice", plan: null }), null);
  assert.equal(normalizeStrategicPlan({ reply: "x", mode: "plan", plan: "nope" }), null);
  // A plan with every array present (even empty) is a valid empty plan.
  assert.deepEqual(normalizeStrategicPlan({ summary: "", command: "", troopOrders: [], raises: [], construction: [], wars: [], notes: [] }), {
    summary: "", command: "", troopOrders: [], raises: [], construction: [], wars: [], notes: [],
  });
  assert.deepEqual(normalizeStrategicPlan({ plan: { summary: "Only a summary" } }), {
    summary: "Only a summary", command: "", troopOrders: [], raises: [], construction: [], wars: [], notes: [],
  });

  // A full strategic-command answer carrying `.plan`.
  const wrapped = normalizeStrategicPlan({
    reply: "Here is the plan.",
    mode: "plan",
    plan: {
      summary: "  Take   Birch  ",
      command: "Take Birch",
      troopOrders: [{ unitId: "ali-inf-1", kind: "MOVE", toLng: "27.5", toLat: -5.25, targetLabel: "  North  ", reason: " advance ", junk: 1 }],
      raises: [{ cityId: "key-alder", echelon: "battalion", maneuverClass: "infantry" }],
      construction: [{ type: "orderconstruction", tokenType: "factory", region: "reg-ali-2", capacity: "1", ic: 2, reason: "grow" }],
      wars: ["Borland", { target: "Kaguland", reason: "x" }],
      notes: ["first", "", "  second  "],
      unknownField: true,
    },
  });
  assert.equal(wrapped.summary, "Take Birch");
  assert.equal(wrapped.command, "Take Birch");
  assert.deepEqual(wrapped.troopOrders, [{ unitId: "ali-inf-1", kind: "move", toLng: 27.5, toLat: -5.25, targetLabel: "North", reason: "advance" }]);
  assert.deepEqual(wrapped.raises, [{ kind: "raise", cityId: "key-alder", echelon: "battalion", maneuverClass: "infantry" }]);
  assert.deepEqual(wrapped.construction, [{ type: "orderConstruction", tokenType: "factory", region: "reg-ali-2", capacity: 1, ic: 2, reason: "grow" }]);
  assert.deepEqual(wrapped.wars, [{ target: "Borland" }, { target: "Kaguland", reason: "x" }]);
  assert.deepEqual(wrapped.notes, ["first", "second"]);
  assert.equal("unknownField" in wrapped, false);

  // Raise kind is inferred from unitId when omitted; explicit kinds are kept.
  const kinds = normalizeStrategicPlan({
    raises: [{ unitId: "ali-weak-1" }, { kind: "REINFORCE", unitId: "ali-army-1" }, { kind: "raise" }, { kind: "summon" }],
  });
  assert.deepEqual(kinds.raises.map((entry) => entry.kind), ["reinforce", "reinforce", "raise", "summon"]);

  // Bounds: oversized arrays and strings are truncated.
  const huge = normalizeStrategicPlan({
    summary: "s".repeat(1000),
    command: "c".repeat(1000),
    troopOrders: Array.from({ length: 40 }, () => ({ unitId: "ali-inf-1", kind: "move", toLng: 9, toLat: 9 })),
    raises: Array.from({ length: 40 }, () => ({ kind: "raise", cityId: "key-alder" })),
    construction: Array.from({ length: 40 }, () => ({ type: "setPolicy", taxRate: 0.2 })),
    wars: Array.from({ length: 40 }, (_, index) => ({ target: `T${index}` })),
    notes: Array.from({ length: 40 }, (_, index) => `note ${index}`),
  });
  assert.equal(huge.summary.length, 400);
  assert.equal(huge.command.length, 300);
  assert.equal(huge.troopOrders.length, 24);
  assert.equal(huge.raises.length, 16);
  assert.equal(huge.construction.length, 16);
  assert.equal(huge.wars.length, 8);
  assert.equal(huge.notes.length, 12);

  // Non-object array entries are dropped; numeric junk fields are dropped, not
  // coerced from booleans/NaN; the input is never mutated.
  const source = {
    troopOrders: [null, "x", { unitId: 123, kind: "move", toLng: "abc", toLat: null, targetLabel: ["x"] }],
    raises: [null, { kind: "raise", cityId: 7, amount: -4 }],
    construction: [null, { type: "setPolicy", taxRate: "0.3", ic: true, capacity: "NaN" }],
    wars: [null, 42, {}],
    notes: "one note",
  };
  const frozen = JSON.stringify(source);
  const sanitised = normalizeStrategicPlan(source);
  assert.equal(JSON.stringify(source), frozen, "input untouched");
  assert.deepEqual(sanitised.troopOrders, [{ unitId: "123", kind: "move", targetLabel: "x" }]);
  assert.deepEqual(sanitised.raises, [{ kind: "raise", cityId: "7" }]);
  assert.deepEqual(sanitised.construction, [{ type: "setPolicy", taxRate: 0.3 }]);
  assert.deepEqual(sanitised.wars, [{ target: "42" }, { target: "" }]);
  assert.deepEqual(sanitised.notes, ["one note"]);
});

test("describeStrategicPlan lists plain lines in plan order with the explicit war warning, and is safe on junk", () => {
  assert.deepEqual(describeStrategicPlan(null), { title: "Strategic plan", lines: [], warTargets: [], empty: true });
  assert.deepEqual(describeStrategicPlan("nope"), { title: "Strategic plan", lines: [], warTargets: [], empty: true });
  assert.equal(describeStrategicPlan({}).empty, true);
  assert.deepEqual(describeStrategicPlan({ notes: ["remember the fleet"] }).lines, ["Note: remember the fleet"]);

  const described = describeStrategicPlan(plan({
    summary: "Take the north",
    troopOrders: [
      { unitId: "1st Rifles", kind: "move", toLng: 147.2, toLat: -37.8 },
      { unitId: "1st Rifles", kind: "move", targetLabel: "Wellington", toLng: 174.7, toLat: -41.2 },
      { unitId: "1st Rifles", kind: "attack", targetLabel: "Birch Guards" },
      { unitId: "1st Rifles", kind: "capture", targetId: "key-birch" },
      { unitId: "1st Rifles", kind: "hold" },
      { unitId: "1st Rifles", kind: "withdraw" },
      { unitId: "1st Rifles", kind: "fly" },
    ],
    raises: [
      { kind: "raise", cityId: "Alder", echelon: "brigade", maneuverClass: "armour" },
      { kind: "reinforce", unitId: "1st Rifles" },
    ],
    construction: [
      { type: "orderConstruction", tokenType: "factory", region: "reg-ali-2", capacity: 1, ic: 2 },
      { type: "orderExpansion", tokenId: "ali-factory", capacity: 2, ic: 1.5 },
      { type: "orderRetool", tokenId: "ali-office", tokenType: "factory", capacity: 3, ic: 2 },
      { type: "orderDemolition", tokenId: "ali-office" },
      { type: "setLine", id: "line-1", product: "widget", ic: 2 },
      { type: "setPolicy", taxRate: 0.3, spendingPerCapita: 4 },
      { type: "cancelConstruction", id: "build-factory-1" },
    ],
    wars: [{ target: "Kiwiland" }, { target: "Kaguland" }],
    notes: ["Bring the fleet home"],
  }));
  assert.equal(described.title, "Take the north");
  assert.equal(described.empty, false);
  assert.deepEqual(described.warTargets, ["Kiwiland", "Kaguland"]);
  assert.deepEqual(described.lines, [
    "Move 1st Rifles to 147.2, -37.8",
    "Move 1st Rifles to Wellington",
    "Attack Birch Guards with 1st Rifles",
    "Capture key-birch with 1st Rifles",
    "Hold 1st Rifles",
    "Withdraw 1st Rifles",
    "Order (fly) for 1st Rifles",
    "Raise armour brigade at Alder",
    "Reinforce 1st Rifles",
    "Build factory in reg-ali-2 (capacity 1, 2 IC/day)",
    "Expand ali-factory by 2 capacity (1.5 IC/day)",
    "Retool ali-office to factory (capacity 3, 2 IC/day)",
    "Demolish ali-office",
    "Set production line line-1 to widget at 2 IC/day",
    "Set policy: tax rate 30%, spending 4 per person",
    "Construction order cancelConstruction (not allowed in a plan)",
    "Will open war with: Kiwiland",
    "Will open war with: Kaguland",
    "Note: Bring the fleet home",
  ]);
});

// ===========================================================================
// 2. Plan troop orders: origin, manual precedence, replaceManual
// ===========================================================================

test("a Move order for the player's land formation applies with origin ai-command and real order fields", () => {
  const world = baseWorld();
  const before = JSON.stringify(world);
  const result = applyStrategicPlan(world, plan({
    troopOrders: [{ unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8, targetLabel: "North ridge" }],
  }), aland());
  assert.equal(JSON.stringify(world), before, "input world untouched");
  assert.equal(result.ok, true);
  assert.equal(result.counts, undefined, "apply keeps the contract result shape");
  assert.equal(result.applied.length, 1);
  assert.equal(result.refused.length, 0);
  assert.equal(result.entries.length, 1);
  const entry = result.entries[0];
  assert.deepEqual(Object.keys(entry), ["domain", "index", "ok", "label", "detail"]);
  assert.equal(entry.domain, "troops");
  assert.equal(entry.index, 0);
  assert.equal(entry.ok, true);
  assert.equal(entry.label, "Move 1st Alder Rifles to North ridge");
  assert.match(entry.detail, /March distance: \d+ km\./);

  const order = pendingOf(result.world, "ali-inf-1");
  assert.equal(order.id, "player-move-ali-inf-1");
  assert.equal(order.kind, "move");
  assert.equal(order.toLng, 6);
  assert.equal(order.toLat, 8);
  assert.equal(order.targetLabel, "North ridge");
  assert.equal(order.origin, "ai-command");
  assert.equal(order.issuedAt, "2030-02-01");
  assert.equal(order.issuedRound, 2);
  assert.equal(unitOf(result.world, "ali-inf-1").status, "moving");
  assert.equal(result.world.pendingUnitOrders.length, 1);
  assert.equal(world.pendingUnitOrders.length, 0, "input world untouched");
});

test("manual precedence: a manual pending order (no origin, or origin player) is refused unless replaceManual is on", () => {
  for (const origin of [undefined, "player"]) {
    const world = baseWorld();
    world.pendingUnitOrders = [{ id: "player-move-ali-inf-1", unitId: "ali-inf-1", kind: "move", toLng: 9, toLat: 9, origin }];
    const before = JSON.stringify(world);
    const order = plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 }] });

    const validation = validateStrategicPlan(world, order, aland());
    assert.equal(validation.ok, false);
    assert.equal(validation.ready, false);
    assert.equal(validation.entries.length, 1);
    assert.equal(validation.entries[0].ok, false);
    assert.match(validation.entries[0].reason, /manual order takes precedence/);

    const result = applyStrategicPlan(world, order, aland());
    assert.equal(result.ok, false);
    assert.equal(result.world, world, "nothing applied -> the input world reference");
    assert.equal(result.applied.length, 0);
    assert.equal(result.refused.length, 1);
    assert.match(result.refused[0].reason, /manual order takes precedence/);
    assert.equal(JSON.stringify(world), before, "manual order and world untouched");
    assert.equal(pendingOf(world, "ali-inf-1").toLng, 9);
  }

  // A manual order on another formation does not block this one.
  const world = baseWorld();
  world.pendingUnitOrders = [{ id: "manual-armour", unitId: "ali-armour-1", kind: "move", toLng: 9, toLat: 9 }];
  const result = applyStrategicPlan(world, plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 }] }), aland());
  assert.equal(result.ok, true);
  assert.equal(pendingOf(result.world, "ali-armour-1").toLng, 9, "other manual order kept");
  assert.equal(pendingOf(result.world, "ali-inf-1").origin, "ai-command");
});

test("replaceManual lets the plan replace the player's manual order and says so in the preview", () => {
  const world = baseWorld();
  world.pendingUnitOrders = [{ id: "player-move-ali-inf-1", unitId: "ali-inf-1", kind: "move", toLng: 9, toLat: 9, targetLabel: "Old plan" }];
  const order = plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8, targetLabel: "New plan" }] });

  const validation = validateStrategicPlan(world, order, aland({ replaceManual: true }));
  assert.equal(validation.ok, true);
  assert.equal(validation.ready, true);
  assert.equal(validation.entries[0].ok, true);
  assert.match(validation.entries[0].detail, /Replaces your manual order\./);

  const result = applyStrategicPlan(world, order, aland({ replaceManual: true }));
  assert.equal(result.ok, true);
  const order2 = pendingOf(result.world, "ali-inf-1");
  assert.equal(order2.toLng, 6);
  assert.equal(order2.toLat, 8);
  assert.equal(order2.targetLabel, "New plan");
  assert.equal(order2.origin, "ai-command");
  assert.equal(result.world.pendingUnitOrders.length, 1, "the manual order was replaced, not duplicated");
  assert.match(result.entries[0].detail, /Replaces your manual order\./);
});

test("replaceManual does not drop a manual order when the plan order itself is refused", () => {
  const world = baseWorld();
  world.pendingUnitOrders = [{ id: "player-move-ali-inf-1", unitId: "ali-inf-1", kind: "move", toLng: 9, toLat: 9 }];
  // 60 km is the engine's arrival radius: (5, 5) -> (5.1, 5.1) is too close.
  const result = applyStrategicPlan(world, plan({
    troopOrders: [{ unitId: "ali-inf-1", kind: "move", toLng: 5.1, toLat: 5.1 }],
  }), aland({ replaceManual: true }));
  assert.equal(result.ok, false);
  assert.equal(result.world, world);
  assert.match(result.refused[0].reason, /at least 60 km away/);
  assert.equal(pendingOf(world, "ali-inf-1").toLng, 9, "manual order intact");
});

test("an AI-origin pending order is replaced by a plan order without replaceManual; AI plans mark origin ai-command", () => {
  for (const origin of ["ai-command", "model", "staff"]) {
    const world = baseWorld();
    world.pendingUnitOrders = [{ id: "player-move-ali-inf-1", unitId: "ali-inf-1", kind: "move", toLng: 9, toLat: 9, origin }];
    const result = applyStrategicPlan(world, plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 }] }), aland({ replaceManual: false }));
    assert.equal(result.ok, true, `replaces an ${origin} order`);
    assert.equal(pendingOf(result.world, "ali-inf-1").toLng, 6);
    assert.equal(pendingOf(result.world, "ali-inf-1").origin, "ai-command");
    assert.equal(result.world.pendingUnitOrders.length, 1);
    assert.doesNotMatch(result.entries[0].detail ?? "", /Replaces your manual order/);
  }
});

// ===========================================================================
// 3. Plan troop orders: refusals, land formations, hold/withdraw
// ===========================================================================

test("plan troop orders refuse foreign, missing and non-manoeuvre formations with clear reasons", () => {
  const world = baseWorld();
  const cases = [
    [{ unitId: "bor-inf-1", kind: "move", toLng: 26, toLat: 8 }, /only order your own formations/],
    [{ unitId: "ghost", kind: "move", toLng: 6, toLat: 8 }, /no longer on the map/],
    [{ kind: "move", toLng: 6, toLat: 8 }, /missing a formation id/],
    [{ unitId: "ali-navy-1", kind: "move", toLng: 6, toLat: 8 }, /Only land manoeuvre formations/],
    [{ unitId: "ali-navy-1", kind: "hold" }, /Only land manoeuvre formations/],
    [{ unitId: "ali-arty-1", kind: "move", toLng: 6, toLat: 8 }, /Only land manoeuvre formations/],
    [{ unitId: "ali-arty-1", kind: "hold" }, /Only land manoeuvre formations/],
    [{ unitId: "ali-garrison-1", kind: "move", toLng: 6, toLat: 8 }, /Only land manoeuvre formations/],
    [{ unitId: "ali-inf-1", kind: "teleport" }, /Unknown order kind "teleport"/],
    [{ unitId: "ali-inf-1", kind: "" }, /no kind/],
    [{ unitId: "ali-inf-1", kind: "move", toLng: "abc", toLat: 5 }, /not a place on the map/],
    [{ unitId: "ali-inf-1", kind: "move", toLng: 5.1, toLat: 5.1 }, /at least 60 km away/],
    [{ unitId: "ali-inf-1", kind: "attack", targetId: "ali-armour-1" }, /cannot attack itself/],
    [{ unitId: "ali-inf-1", kind: "attack", targetId: "ghost" }, /target is no longer on the map/],
    [{ unitId: "ali-inf-1", kind: "capture", targetId: "key-alder" }, /already yours/],
    [{ unitId: "ali-inf-1", kind: "capture", targetId: "ghost" }, /not a settlement or site/],
    [{ unitId: "ali-engaged-1", kind: "move", toLng: 6, toLat: 8 }, /engaged in combat/],
    [{ unitId: "ali-inf-1", kind: "withdraw" }, /in contact can withdraw/],
  ];
  for (const [order, pattern] of cases) {
    const result = applyStrategicPlan(world, plan({ troopOrders: [order] }), aland());
    assert.equal(result.ok, false, JSON.stringify(order));
    assert.equal(result.applied.length, 0, JSON.stringify(order));
    assert.equal(result.refused.length, 1, JSON.stringify(order));
    assert.match(result.refused[0].reason, pattern, JSON.stringify(order));
    assert.equal(result.world, world, "nothing applied -> input world");
  }
  assert.equal(world.pendingUnitOrders.length, 0);
  assert.equal(world.wars.length, 0);
});

test("a friendly target is refused by the order layer (never opens war), even without the war permission", () => {
  const world = withAlliance();
  const attack = applyStrategicPlan(world, plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "attack", targetId: "bor-inf-1" }] }), aland({ permissions: { war: false } }));
  assert.equal(attack.ok, false);
  assert.match(attack.refused[0].reason, /friendly power and cannot be attacked/);
  assert.equal(attack.world, world);
  assert.equal(world.wars.length, 0);

  const capture = applyStrategicPlan(world, plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "capture", targetId: "key-birch" }] }), aland({ permissions: { war: false } }));
  assert.equal(capture.ok, false);
  assert.match(capture.refused[0].reason, /friendly power and cannot be captured/);
  assert.equal(capture.world, world);
  assert.equal(world.wars.length, 0);
});

test("Hold clears the formation's AI pending order; Withdraw works for an engaged formation; both need no war permission", () => {
  // Hold on a moving formation with an AI order clears it and holds.
  let world = baseWorld();
  world.pendingUnitOrders = [{ id: "player-move-ali-inf-1", unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8, origin: "model" }];
  world.units = world.units.map((entry) => (entry.id === "ali-inf-1" ? { ...entry, status: "moving" } : entry));
  const held = applyStrategicPlan(world, plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "hold" }] }), aland({ permissions: { war: false } }));
  assert.equal(held.ok, true);
  assert.equal(held.entries[0].label, "Hold 1st Alder Rifles");
  assert.equal(held.world.pendingUnitOrders.length, 0, "order cleared");
  assert.equal(unitOf(held.world, "ali-inf-1").status, "idle");
  assert.equal(unitOf(held.world, "ali-inf-1").posture, "holding");

  // Hold on an idle formation with no order: the engine's plain refusal.
  const idle = applyStrategicPlan(baseWorld(), plan({ troopOrders: [{ unitId: "ali-armour-1", kind: "hold" }] }), aland());
  assert.equal(idle.ok, false);
  assert.match(idle.refused[0].reason, /no standing order to call off/);

  // Hold on a unit with a MANUAL order is manual precedence unless replaceManual.
  const manual = baseWorld();
  manual.pendingUnitOrders = [{ id: "player-move-ali-inf-1", unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 }];
  manual.units = manual.units.map((entry) => (entry.id === "ali-inf-1" ? { ...entry, status: "moving" } : entry));
  const blocked = applyStrategicPlan(manual, plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "hold" }] }), aland());
  assert.equal(blocked.ok, false);
  assert.match(blocked.refused[0].reason, /manual order takes precedence/);
  const replaced = applyStrategicPlan(manual, plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "hold" }] }), aland({ replaceManual: true }));
  assert.equal(replaced.ok, true);
  assert.equal(replaced.world.pendingUnitOrders.length, 0);
  assert.match(replaced.entries[0].detail, /Replaces your manual order\./);

  // Withdraw for an engaged formation.
  const withdrawn = applyStrategicPlan(baseWorld(), plan({ troopOrders: [{ unitId: "ali-engaged-1", kind: "withdraw" }] }), aland({ permissions: { war: false } }));
  assert.equal(withdrawn.ok, true);
  const order = pendingOf(withdrawn.world, "ali-engaged-1");
  assert.equal(order.kind, "withdraw");
  assert.equal(order.origin, "ai-command");
  assert.equal(order.targetLabel, "eng-1");
  assert.equal(unitOf(withdrawn.world, "ali-engaged-1").status, "withdrawing");
});

// ===========================================================================
// 4. War permission, at-peace attack/capture, war declarations
// ===========================================================================

test("an attack at peace needs the war permission and opens war at order issue with warOpenings queued", () => {
  const order = plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "attack", targetId: "bor-inf-1" }] });

  // Without the war permission: refused with a plain "would open war" reason.
  const world = baseWorld();
  const refused = applyStrategicPlan(world, order, aland({ permissions: { war: false } }));
  assert.equal(refused.ok, false);
  assert.equal(refused.world, world);
  assert.match(refused.refused[0].reason, /would open war with Borland/);
  assert.match(refused.refused[0].reason, /war declarations are turned off/);
  assert.equal(world.wars.length, 0);
  assert.equal(world.warOpenings.length, 0);
  const validation = validateStrategicPlan(world, order, aland({ permissions: { war: false } }));
  assert.equal(validation.ok, false);
  assert.equal(validation.ready, false);
  assert.equal(validation.entries[0].ok, false);
  assert.match(validation.entries[0].reason, /would open war/);

  // With the default war permission: war opens once, the order is issued
  // already confirmed with origin ai-command, and the preview said so.
  const before = JSON.stringify(world);
  const applied = applyStrategicPlan(world, order, aland());
  assert.equal(JSON.stringify(world), before, "input untouched");
  assert.equal(applied.ok, true);
  assert.equal(applied.applied.length, 1);
  assert.equal(applied.entries[0].label, "Attack 1st Birch Guards with 1st Alder Rifles");
  assert.match(applied.entries[0].detail, /Will open war with: Borland\./);
  assert.equal(applied.world.wars.length, 1);
  const war = applied.world.wars[0];
  assert.equal(war.id, "war-aland-borland-2030-02-01");
  assert.equal(war.status, "active");
  assert.deepEqual(war.sideA, ["Aland"]);
  assert.deepEqual(war.sideB, ["Borland"]);
  assert.match(war.cause, /attack/i);
  assert.equal(applied.world.warOpenings.length, 1);
  const opening = applied.world.warOpenings[0];
  assert.equal(opening.warId, war.id);
  assert.equal(opening.aggressor, "Aland");
  assert.equal(opening.target, "Borland");
  assert.equal(opening.cause, "attack");
  assert.equal(opening.unitId, "ali-inf-1");
  assert.equal(opening.targetId, "bor-inf-1");
  assert.equal(opening.date, "2030-02-01");
  assert.equal(opening.round, 2);
  const attackOrder = pendingOf(applied.world, "ali-inf-1");
  assert.equal(attackOrder.kind, "attack");
  assert.equal(attackOrder.targetUnitId, "bor-inf-1");
  assert.equal(attackOrder.origin, "ai-command");

  // The preview says the same thing without changing the world.
  const preview = validateStrategicPlan(world, order, aland());
  assert.equal(preview.ok, true);
  assert.equal(preview.ready, true);
  assert.match(preview.entries[0].detail, /Will open war with: Borland\./);
  assert.equal(world.wars.length, 0, "validate did not open the war");
});

test("a capture at peace needs the war permission, opens war with cause capture, and queues the capture order", () => {
  const order = plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "capture", targetId: "key-birch" }] });

  const world = baseWorld();
  const refused = applyStrategicPlan(world, order, aland({ permissions: { war: false } }));
  assert.equal(refused.ok, false);
  assert.equal(refused.world, world);
  assert.match(refused.refused[0].reason, /would open war with Borland/);
  assert.equal(world.wars.length, 0);

  const applied = applyStrategicPlan(world, order, aland());
  assert.equal(applied.ok, true);
  assert.equal(applied.entries[0].label, "Capture Birch with 1st Alder Rifles");
  assert.match(applied.entries[0].detail, /Will open war with: Borland\./);
  assert.equal(applied.world.wars.length, 1);
  assert.match(applied.world.wars[0].cause, /capture/i);
  assert.equal(applied.world.warOpenings.length, 1);
  assert.equal(applied.world.warOpenings[0].cause, "capture");
  assert.equal(applied.world.warOpenings[0].target, "Borland");
  const captureOrder = pendingOf(applied.world, "ali-inf-1");
  assert.equal(captureOrder.kind, "capture");
  assert.equal(captureOrder.targetId, "key-birch");
  assert.equal(captureOrder.targetKind, "key");
  assert.equal(captureOrder.targetOwner, "Borland");
  assert.equal(captureOrder.origin, "ai-command");
  assert.equal(unitOf(applied.world, "ali-inf-1").status, "moving");
});

test("Move/Hold/Withdraw never need war; attacking an existing enemy works with the war permission off", () => {
  const world = withWar();
  const move = applyStrategicPlan(world, plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 }] }), aland({ permissions: { war: false } }));
  assert.equal(move.ok, true, "move never needs war");
  const attack = applyStrategicPlan(world, plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "attack", targetId: "bor-inf-1" }] }), aland({ permissions: { war: false } }));
  assert.equal(attack.ok, true, "an attack on an existing enemy needs no war permission");
  assert.equal(attack.world.wars.length, 1, "no second war opened");
  assert.equal(attack.world.warOpenings.length, 0);
  assert.equal(pendingOf(attack.world, "ali-inf-1").origin, "ai-command");
  const preview = validateStrategicPlan(world, plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "attack", targetId: "bor-inf-1" }] }), aland({ permissions: { war: false } }));
  assert.equal(preview.entries[0].ok, true);
  assert.doesNotMatch(preview.entries[0].detail ?? "", /Will open war/);
});

test("a war declaration opens one war via openWarAtOrderIssue, refuses self/friendly/unknown, and treats already-at-war as a no-op note", () => {
  const before = baseWorld();
  const frozen = JSON.stringify(before);

  // Preview + apply: war with Borland.
  const order = plan({ wars: [{ target: "Borland", reason: "they are massing" }] });
  const validation = validateStrategicPlan(before, order, aland());
  assert.equal(validation.ok, true);
  assert.equal(validation.ready, true);
  assert.equal(validation.entries.length, 1);
  assert.equal(validation.entries[0].domain, "war");
  assert.equal(validation.entries[0].label, "Declare war on Borland");
  assert.match(validation.entries[0].detail, /Will open war with: Borland\./);
  assert.equal(validation.counts.war, 1);
  assert.equal(before.wars.length, 0);

  const result = applyStrategicPlan(before, order, aland());
  assert.equal(result.ok, true);
  assert.equal(JSON.stringify(before), frozen, "input untouched");
  assert.equal(result.applied.length, 1);
  assert.equal(result.refused.length, 0);
  const war = result.world.wars[0];
  assert.equal(war.id, "war-aland-borland-2030-02-01");
  assert.deepEqual(war.sideA, ["Aland"]);
  assert.deepEqual(war.sideB, ["Borland"]);
  assert.equal(war.cause, "War declared");
  assert.equal(result.world.warOpenings.length, 1);
  const opening = result.world.warOpenings[0];
  assert.equal(opening.id, "war-open-war-aland-borland-2030-02-01");
  assert.equal(opening.warId, war.id);
  assert.equal(opening.aggressor, "Aland");
  assert.equal(opening.target, "Borland");
  assert.equal(opening.cause, "declare");
  assert.equal(opening.date, "2030-02-01");
  assert.equal(opening.round, 2);

  // Permission off -> refused, nothing opened.
  const off = applyStrategicPlan(baseWorld(), order, aland({ permissions: { war: false } }));
  assert.equal(off.ok, false);
  assert.match(off.refused[0].reason, /War declarations are turned off for this plan\./);
  assert.equal(off.world.wars.length, 0);

  // Self, friendly and unknown targets are refused with reasons.
  const self = applyStrategicPlan(baseWorld(), plan({ wars: [{ target: "Aland" }] }), aland());
  assert.equal(self.ok, false);
  assert.match(self.refused[0].reason, /cannot declare war on itself/);
  const selfPreview = validateStrategicPlan(baseWorld(), plan({ wars: [{ target: "aland" }] }), aland());
  assert.equal(selfPreview.entries[0].ok, false);
  assert.equal(selfPreview.ok, false);
  assert.equal(selfPreview.ready, false);

  const alliedWorld = withAlliance();
  const allied = applyStrategicPlan(alliedWorld, plan({ wars: [{ target: "Borland" }] }), aland());
  assert.equal(allied.ok, false);
  assert.match(allied.refused[0].reason, /friendly or allied power/);
  assert.equal(allied.world, alliedWorld);
  assert.equal(alliedWorld.wars.length, 0);

  const unknown = applyStrategicPlan(baseWorld(), plan({ wars: [{ target: "Atlantis" }] }), aland());
  assert.equal(unknown.ok, false);
  assert.match(unknown.refused[0].reason, /Unknown country "Atlantis"\./);
  const missingTarget = applyStrategicPlan(baseWorld(), plan({ wars: [{}] }), aland());
  assert.equal(missingTarget.ok, false);
  assert.match(missingTarget.refused[0].reason, /needs a target country/);

  // Already at war: a no-op note, not an error. The entry is ok and applied
  // with an "already active" label; the world is returned unchanged.
  const atWar = withWar();
  const noopPreview = validateStrategicPlan(atWar, order, aland());
  assert.equal(noopPreview.ok, true, "no refusals");
  assert.equal(noopPreview.ready, true);
  assert.equal(noopPreview.entries[0].ok, true);
  assert.match(noopPreview.entries[0].detail, /Already at war with Borland; no new war was opened\./);
  const noop = applyStrategicPlan(atWar, order, aland());
  assert.equal(noop.ok, true);
  assert.equal(noop.world, atWar);
  assert.equal(noop.applied.length, 1);
  assert.equal(noop.applied[0].label, "War with Borland is already active");
  assert.match(noop.applied[0].detail, /Already at war with Borland; no new war was opened\./);
  assert.deepEqual(noop.refused, []);
  assert.equal(noop.entries.length, 1);
  assert.equal(noop.entries[0].ok, true);
  assert.equal(atWar.wars.length, 1);
  assert.equal(atWar.warOpenings.length, 0);
});

test("plan wars run before troop orders: a war entry opens the war once and the capture then needs no second opening", () => {
  const world = baseWorld();
  const order = plan({
    wars: [{ target: "Borland" }],
    troopOrders: [
      { unitId: "ali-inf-1", kind: "capture", targetId: "key-birch" },
      { unitId: "ali-armour-1", kind: "attack", targetId: "bor-inf-1" },
    ],
  });
  const validation = validateStrategicPlan(world, order, aland());
  assert.equal(validation.ok, true);
  assert.equal(validation.counts.war, 1);
  assert.equal(validation.counts.troops, 2);
  // Entries are in execution order: war first, then troops.
  assert.deepEqual(validation.entries.map((entry) => entry.domain), ["war", "troops", "troops"]);
  assert.deepEqual(validation.entries.map((entry) => entry.index), [0, 0, 1]);
  assert.equal(validation.entries[1].ok, true);
  assert.equal(validation.entries[2].ok, true);

  const result = applyStrategicPlan(world, order, aland());
  assert.equal(result.ok, true);
  assert.equal(result.applied.length, 3);
  assert.equal(result.world.wars.length, 1, "exactly one war");
  assert.equal(result.world.wars[0].cause, "War declared");
  assert.equal(result.world.warOpenings.length, 1, "exactly one opening");
  assert.equal(result.world.warOpenings[0].cause, "declare");
  assert.equal(pendingOf(result.world, "ali-inf-1").kind, "capture");
  assert.equal(pendingOf(result.world, "ali-armour-1").kind, "attack");
  assert.equal(pendingOf(result.world, "ali-armour-1").origin, "ai-command");
});

test("a war entry with the war permission off is refused and a following at-peace attack is refused with it", () => {
  const world = baseWorld();
  const order = plan({
    wars: [{ target: "Borland" }],
    troopOrders: [{ unitId: "ali-inf-1", kind: "attack", targetId: "bor-inf-1" }],
  });
  const result = applyStrategicPlan(world, order, aland({ permissions: { war: false } }));
  assert.equal(result.ok, false);
  assert.equal(result.world, world);
  assert.equal(result.refused.length, 2);
  assert.match(result.refused[0].reason, /War declarations are turned off/);
  assert.match(result.refused[1].reason, /This attack would open war with Borland/);
  assert.equal(world.wars.length, 0);
  assert.equal(world.warOpenings.length, 0);
});

// ===========================================================================
// 5. Raises and reinforcements
// ===========================================================================

test("a raise costs real manpower, places the formation at a controlled key settlement, and shows its cost in the preview", () => {
  const world = baseWorld();
  const before = JSON.stringify(world);
  const order = plan({ raises: [{ kind: "raise", cityId: "key-alder", echelon: "battalion", maneuverClass: "infantry" }] });

  const validation = validateStrategicPlan(world, order, aland());
  assert.equal(validation.ok, true);
  assert.equal(validation.ready, true);
  assert.equal(validation.counts.raising, 1);
  assert.match(validation.entries[0].label, /^Raise infantry battalion at Alder$/);
  assert.match(validation.entries[0].detail, /Costs 1,000 manpower at Alder\./);
  assert.equal(JSON.stringify(world), before, "validate does not spend manpower");
  assert.deepEqual(world.supply, {}, "validate does not even materialise supply state on the input");

  const result = applyStrategicPlan(world, order, aland());
  assert.equal(JSON.stringify(world), before, "input untouched");
  assert.equal(result.ok, true);
  assert.equal(result.applied.length, 1);
  assert.equal(result.refused.length, 0);
  assert.equal(result.entries[0].label, "Raise infantry battalion at Alder");
  assert.equal(result.entries[0].detail, "Costs 1,000 manpower at Alder.");
  assert.equal(result.world.units.length, world.units.length + 1);
  const raised = result.world.units[result.world.units.length - 1];
  assert.equal(raised.ownerCode, "Aland");
  assert.equal(raised.type, "infantry");
  assert.equal(raised.echelon, "battalion");
  assert.equal(raised.maneuverClass, "infantry");
  assert.equal(raised.strength, 100);
  assert.equal(raised.lng, 5);
  assert.equal(raised.lat, 3);
  assert.equal(raised.regionId, "reg-ali-1");
  assert.match(raised.name, /^\d+(st|nd|rd|th) Infantry Battalion$/);
  assert.match(raised.id, /^unit-aland-.*-r2$/);
  assert.equal(result.world.supply.Aland.manpowerPool, 4000);
  assert.equal(world.supply.Aland, undefined, "input world supply untouched");

  // A brigade costs 3,000 and an armour brigade is named for its arm.
  const brigade = applyStrategicPlan(baseWorld(), plan({ raises: [{ kind: "raise", cityId: "Alder", echelon: "brigade", maneuverClass: "armour" }] }), aland());
  assert.equal(brigade.ok, true);
  assert.equal(brigade.entries[0].label, "Raise armour brigade at Alder");
  assert.equal(brigade.entries[0].detail, "Costs 3,000 manpower at Alder.");
  const armoured = brigade.world.units[brigade.world.units.length - 1];
  assert.equal(armoured.name, "1st Armour Brigade");
  assert.equal(armoured.type, "armor");
  assert.equal(armoured.echelon, "brigade");
  assert.equal(brigade.world.supply.Aland.manpowerPool, 2000);
});

test("a raise the manpower pool cannot pay for is refused and changes nothing", () => {
  const world = baseWorld();
  const order = plan({ raises: [{ kind: "raise", cityId: "key-alder", echelon: "division", maneuverClass: "infantry" }] });
  const validation = validateStrategicPlan(world, order, aland());
  assert.equal(validation.ok, false);
  assert.equal(validation.ready, false);
  assert.match(validation.entries[0].reason, /not enough manpower/);
  const result = applyStrategicPlan(world, order, aland());
  assert.equal(result.ok, false);
  assert.equal(result.world, world);
  assert.equal(result.world.units.length, 10);
  assert.deepEqual(result.world.supply, {});
});

test("raises in a batch draw from the same pool in order: the later one that overruns is refused", () => {
  const world = baseWorld();
  world.supply = {}; // pool is materialised from the rules: Aland 5,000
  const result = applyStrategicPlan(world, plan({
    raises: [
      { kind: "raise", cityId: "key-alder", echelon: "brigade", maneuverClass: "infantry" }, // 3,000 -> 2,000
      { kind: "raise", cityId: "key-alder", echelon: "brigade", maneuverClass: "infantry" }, // 3,000 -> refused
      { kind: "raise", cityId: "key-alder", echelon: "battalion", maneuverClass: "infantry" }, // 1,000 -> 1,000
    ],
  }), aland());
  assert.equal(result.ok, true);
  assert.equal(result.applied.length, 2);
  assert.equal(result.refused.length, 1);
  assert.equal(result.refused[0].index, 1);
  assert.match(result.refused[0].reason, /not enough manpower/);
  assert.equal(result.world.supply.Aland.manpowerPool, 1000);
  assert.equal(result.world.units.length, 12);
});

test("raise refusals carry the supply layer's plain reasons: city, echelon, class, permission, supply mode", () => {
  const world = baseWorld();
  const cases = [
    [[{ kind: "raise", cityId: "key-birch", echelon: "battalion", maneuverClass: "infantry" }], aland(), /key settlements you control/],
    [[{ kind: "raise", cityId: "nowhere", echelon: "battalion", maneuverClass: "infantry" }], aland(), /Choose one of your key settlements/],
    [[{ kind: "raise", echelon: "battalion", maneuverClass: "infantry" }], aland(), /Choose one of your key settlements/],
    [[{ kind: "raise", cityId: "key-alder", echelon: "regiment", maneuverClass: "infantry" }], aland(), /Choose a battalion, brigade or division/],
    [[{ kind: "raise", cityId: "key-alder", echelon: "battalion", maneuverClass: "tanks" }], aland(), /Choose infantry, irregular, armour, mechanized, artillery or garrison/],
    [[{ kind: "raise", cityId: "key-alder" }], aland({ permissions: { raising: false } }), /Raising and reinforcements are turned off/],
    [[{ kind: "summon", cityId: "key-alder" }], aland(), /Unknown raise kind "summon"/],
  ];
  for (const [raises, options, pattern] of cases) {
    const result = applyStrategicPlan(world, plan({ raises }), options);
    assert.equal(result.ok, false, JSON.stringify(raises));
    assert.equal(result.world, world);
    assert.match(result.refused[0].reason, pattern, JSON.stringify(raises));
  }

  // Without any supply data the raise is refused with the supply layer's message.
  const noSupply = baseWorld();
  delete noSupply.keySettlements;
  delete noSupply.supplyRules;
  const result = applyStrategicPlan(noSupply, plan({ raises: [{ kind: "raise", cityId: "key-alder" }] }), aland());
  assert.equal(result.ok, false);
  assert.match(result.refused[0].reason, /does not use supply or manpower/);
});

test("reinforce restores strength for real manpower, previews the cost, and refuses full/foreign/non-land formations", () => {
  const world = baseWorld();
  const order = plan({ raises: [{ kind: "reinforce", unitId: "ali-weak-1" }] });
  const validation = validateStrategicPlan(world, order, aland());
  assert.equal(validation.ok, true);
  assert.equal(validation.entries[0].label, "Reinforce Depleted Battalion");
  assert.equal(validation.entries[0].detail, "Costs 600 manpower; restores 60 strength.");

  const result = applyStrategicPlan(world, order, aland());
  assert.equal(result.ok, true);
  assert.equal(result.entries[0].detail, "Costs 600 manpower; restores 60 strength.");
  assert.equal(unitOf(result.world, "ali-weak-1").strength, 100);
  assert.equal(result.world.supply.Aland.manpowerPool, 4400);
  assert.equal(unitOf(world, "ali-weak-1").strength, 40, "input untouched");

  // amount: a partial reinforcement restores only that many points.
  const partial = applyStrategicPlan(world, plan({ raises: [{ kind: "reinforce", unitId: "ali-weak-1", amount: 20 }] }), aland());
  assert.equal(partial.ok, true);
  assert.equal(unitOf(partial.world, "ali-weak-1").strength, 60);
  assert.equal(partial.world.supply.Aland.manpowerPool, 4800);
  assert.equal(partial.entries[0].detail, "Costs 200 manpower; restores 20 strength.");

  const cases = [
    [[{ kind: "reinforce", unitId: "ali-inf-1" }], aland(), /already at full strength/],
    [[{ kind: "reinforce", unitId: "ghost" }], aland(), /no longer on the map/],
    [[{ kind: "reinforce" }], aland(), /Reinforcing needs a formation id/],
    [[{ kind: "reinforce", unitId: "bor-inf-1" }], aland(), /only raise or reinforce your own formations/],
    [[{ kind: "reinforce", unitId: "ali-navy-1" }], aland(), /Only land formations can be raised or reinforced/],
    [[{ kind: "reinforce", unitId: "ali-weak-1" }], aland({ permissions: { raising: false } }), /Raising and reinforcements are turned off/],
  ];
  for (const [raises, options, pattern] of cases) {
    const refused = applyStrategicPlan(world, plan({ raises }), options);
    assert.equal(refused.ok, false, JSON.stringify(raises));
    assert.equal(refused.world, world);
    assert.match(refused.refused[0].reason, pattern, JSON.stringify(raises));
  }
});

// ===========================================================================
// 6. Construction / industry
// ===========================================================================

test("construction is off by default: the plan is refused whole and the preview does not mark it applicable", () => {
  const world = baseWorld();
  const order = plan({ construction: [{ type: "orderConstruction", tokenType: "factory", region: "reg-ali-2", capacity: 1, ic: 2 }] });
  const validation = validateStrategicPlan(world, order, aland());
  assert.equal(validation.ok, false);
  assert.equal(validation.ready, false);
  assert.deepEqual(validation.counts, { troops: 0, raising: 0, construction: 1, war: 0 });
  assert.equal(validation.entries.length, 1);
  assert.equal(validation.entries[0].domain, "construction");
  assert.equal(validation.entries[0].index, 0);
  assert.equal(validation.entries[0].ok, false);
  assert.match(validation.entries[0].reason, /Construction and industry orders are turned off for this plan\./);

  const result = applyStrategicPlan(world, order, aland());
  assert.equal(result.ok, false);
  assert.equal(result.world, world);
  assert.equal(result.applied.length, 0);
  assert.equal(result.refused.length, 1);
  assert.equal(pendingLedger(result.world).length, 0);
  assert.equal(world.economy.modern.pendingOrders.length, 0);
});

test("with the construction permission on: an orderConstruction is validated, appended with origin ai-command and charged at the next tick", () => {
  const world = baseWorld();
  const before = JSON.stringify(world);
  const order = plan({ construction: [{ type: "orderConstruction", tokenType: "factory", region: "reg-ali-2", capacity: 1, ic: 2, reason: "grow" }] });

  const validation = validateStrategicPlan(world, order, withConstruction());
  assert.equal(validation.ok, true);
  assert.equal(validation.ready, true);
  assert.equal(validation.entries[0].ok, true);
  assert.equal(validation.entries[0].label, "Build factory in reg-ali-2 (capacity 1, 2 IC/day)");
  assert.match(validation.entries[0].detail, /Queued for the next ledger tick/);
  assert.equal(world.economy.modern.pendingOrders.length, 0, "validate queues nothing");

  const result = applyStrategicPlan(world, order, withConstruction());
  assert.equal(JSON.stringify(world), before, "input untouched (own economy state objects too)");
  assert.equal(result.ok, true);
  assert.equal(result.applied.length, 1);
  assert.equal(result.entries[0].detail, "Queued for the next ledger tick; its cost is charged then.");
  const pending = pendingLedger(result.world);
  assert.equal(pending.length, 1);
  assert.deepEqual(pending[0], {
    type: "orderConstruction",
    polity: "Aland",
    tokenType: "factory",
    region: "reg-ali-2",
    capacity: 1,
    ic: 2,
    id: "build-factory-1",
    tokenId: "site-factory-1",
    origin: "ai-command",
  });
  // Real money and state move only at the ledger tick: nothing charged yet.
  assert.equal(result.world.economy.polities.Aland.treasury, world.economy.polities.Aland.treasury);
  assert.deepEqual(result.world.economy.modern.constructions, {});
  assert.equal(result.world.economy.tokens["site-factory-1"], undefined);

  // The ledger tolerates the extra origin field and acts on the order next tick.
  const tick = tickEconomy({
    definition: result.world.economyDefinition,
    state: result.world.economy,
    mapFacts: FACTS,
    mode: "constrained",
    date: "2030-01-31",
    commands: [],
  });
  assert.equal(tick.state.modern.pendingOrders.length, 0, "the queued order is consumed");
  assert.ok(tick.state.modern.constructions["build-factory-1"], "the factory construction project exists");
  assert.equal(tick.state.modern.constructions["build-factory-1"].kind, "build");
  assert.equal(tick.state.modern.constructions["build-factory-1"].polity, "Aland");
  assert.equal(tick.state.modern.constructions["build-factory-1"].tokenType, "factory");
  assert.equal(tick.state.modern.constructions["build-factory-1"].region, "reg-ali-2");
  assert.equal(tick.state.modern.constructions["build-factory-1"].capacity, 1);
});

test("construction plan entries pass explicit ids/token ids/labels through, and expansion, retool, demolition, setLine and setPolicy are accepted", () => {
  const world = baseWorld();
  const result = applyStrategicPlan(world, plan({
    construction: [
      { type: "orderConstruction", tokenType: "factory", region: "reg-ali-2", capacity: 1, ic: 4, id: "plan-factory", tokenId: "s-plan-factory", label: "Plan Works" },
      { type: "orderExpansion", tokenId: "ali-factory", capacity: 2, ic: 1.5 },
      { type: "orderRetool", tokenId: "ali-office-2", tokenType: "power", capacity: 4, ic: 2 },
      { type: "orderDemolition", tokenId: "ali-office" },
      { type: "setLine", product: "heavy-brigade", ic: 3 },
      { type: "setPolicy", taxRate: 0.32 },
      { type: "setPolicy", spendingPerCapita: 5 },
    ],
  }), withConstruction());
  assert.equal(result.ok, true);
  assert.equal(result.applied.length, 7, JSON.stringify(result.refused));
  assert.equal(result.refused.length, 0);
  const pending = pendingLedger(result.world);
  assert.deepEqual(pending, [
    { type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-ali-2", capacity: 1, ic: 4, label: "Plan Works", id: "plan-factory", tokenId: "s-plan-factory", origin: "ai-command" },
    { type: "orderExpansion", polity: "Aland", tokenId: "ali-factory", capacity: 2, ic: 1.5, id: "expand-ali-factory-1", origin: "ai-command" },
    { type: "orderRetool", polity: "Aland", tokenId: "ali-office-2", tokenType: "power", capacity: 4, ic: 2, id: "retool-ali-office-2-1", origin: "ai-command" },
    { type: "orderDemolition", polity: "Aland", tokenId: "ali-office", id: "demolish-ali-office-1", origin: "ai-command" },
    { type: "setLine", polity: "Aland", id: "line-heavy-brigade-1", product: "heavy-brigade", ic: 3, origin: "ai-command" },
    { type: "setPolicy", polity: "Aland", taxRate: 0.32, origin: "ai-command" },
    { type: "setPolicy", polity: "Aland", spendingPerCapita: 5, origin: "ai-command" },
  ]);
  for (const entry of result.entries) {
    assert.equal(entry.domain, "construction");
    assert.equal(entry.ok, true);
    assert.equal(entry.detail, "Queued for the next ledger tick; its cost is charged then.");
  }
  // No state mutation before the tick.
  assert.deepEqual(result.world.economy.modern.constructions, {});
  assert.equal(result.world.economy.modern.lines["line-heavy-brigade-1"], undefined);
  assert.equal(result.world.economy.polities.Aland.policies.taxRate, world.economy.polities.Aland.policies.taxRate);
});

test("construction validation refusals report the ledger's reasons: ownership, recipe, capacity, ids, conflicts", () => {
  const world = baseWorld();
  world.economy.modern.pendingOrders = [];
  const run = (entries) => applyStrategicPlan(world, plan({ construction: entries }), withConstruction());

  const cases = [
    [[{ type: "orderConstruction", tokenType: "factory", region: "reg-bor-1", capacity: 1, ic: 2 }], /region "reg-bor-1" is not owned by "Aland"/],
    [[{ type: "orderConstruction", tokenType: "factory", region: "reg-nowhere", capacity: 1, ic: 2 }], /unknown region "reg-nowhere"/],
    [[{ type: "orderConstruction", tokenType: "castle", region: "reg-ali-2", capacity: 1, ic: 2 }], /unknown token type "castle"/],
    [[{ type: "orderConstruction", tokenType: "office", region: "reg-ali-2", ic: 2 }], /capacity must be a positive finite number/],
    [[{ type: "orderConstruction", tokenType: "office", region: "reg-ali-2", capacity: 1 }], /ic must be a non-negative finite number/],
    [[{ type: "orderConstruction", tokenType: "office", region: "", capacity: 1, ic: 2 }], /region must not be empty/],
    [[{ type: "orderConstruction", tokenType: "office", region: "reg-ali-2", capacity: 1, ic: 2, id: "1 bad" }], /construction id must start with a letter/],
    [[{ type: "orderExpansion", tokenId: "bor-factory", capacity: 1, ic: 2 }], /not owned by "Aland"/],
    [[{ type: "orderExpansion", tokenId: "ghost", capacity: 1, ic: 2 }], /unknown token "ghost"/],
    [[{ type: "orderRetool", tokenId: "ali-factory", tokenType: "castle", capacity: 1, ic: 2 }], /unknown token type "castle"/],
    [[{ type: "orderDemolition", tokenId: "bor-factory" }], /not owned by "Aland"/],
    [[{ type: "orderDemolition", tokenId: "ghost" }], /unknown token "ghost"/],
    [[{ type: "setLine", product: "not-a-product", ic: 2 }], /unknown product "not-a-product"/],
    [[{ type: "setLine", product: "heavy-brigade" }], /ic must be a non-negative finite number/],
    [[{ type: "setPolicy", taxRate: 2 }], /taxRate must be between 0 and 1/],
    [[{ type: "setPolicy" }], /setPolicy needs taxRate or spendingPerCapita/],
    [[{ type: "buildToken", tokenType: "factory", region: "reg-ali-2", capacity: 1 }], /AI plans may not use "buildToken"/],
    [[{ type: "expandToken", tokenId: "ali-factory", amount: 1 }], /AI plans may not use "expandToken"/],
    [[{ type: "retoolToken", tokenId: "ali-factory", tokenType: "power" }], /AI plans may not use "retoolToken"/],
    [[{ type: "teleport" }], /unknown command type "teleport"/],
    [[{ type: "unknownKind" }], /unknown command type "unknownKind"/],
  ];
  for (const [entries, pattern] of cases) {
    const result = run(entries);
    assert.equal(result.ok, false, JSON.stringify(entries));
    assert.equal(result.applied.length, 0, JSON.stringify(entries));
    assert.equal(result.refused.length, 1, JSON.stringify(entries));
    assert.match(result.refused[0].reason, pattern, `${JSON.stringify(entries)} -> ${result.refused[0].reason}`);
    assert.equal(result.world, world, "nothing applied -> input world");
  }
  // The expansion-then-retool pair targets the same token; the second entry is
  // refused because the first already targets it in this batch.
  const pair = run([
    { type: "orderExpansion", tokenId: "ali-factory", capacity: 1, ic: 2 },
    { type: "orderRetool", tokenId: "ali-factory", tokenType: "power", capacity: 1, ic: 2 },
  ]);
  assert.equal(pair.ok, true);
  assert.equal(pair.applied.length, 1);
  assert.equal(pair.refused.length, 1);
  assert.match(pair.refused[0].reason, /already targeted by construction "expand-ali-factory-1"/);
  assert.equal(pendingLedger(pair.world).length, 1);
});

test("construction plan entries: polity is forced/checked to the player; duplicate ids and token ids in one batch are rejected on the later entry", () => {
  const world = baseWorld();
  // Omitted polity is forced to the player; a case-insensitive player spelling
  // is canonicalised; a different or unknown polity is refused.
  const forced = applyStrategicPlan(world, plan({
    construction: [
      { type: "orderConstruction", tokenType: "office", region: "reg-ali-2", capacity: 1, ic: 1 },
      { type: "orderConstruction", polity: "aland", tokenType: "office", region: "reg-ali-3", capacity: 1, ic: 1 },
    ],
  }), withConstruction());
  assert.equal(forced.ok, true);
  assert.deepEqual(pendingLedger(forced.world).map((order) => order.polity), ["Aland", "Aland"]);

  for (const polity of ["Borland", "Atlantis"]) {
    const result = applyStrategicPlan(world, plan({
      construction: [{ type: "orderConstruction", polity, tokenType: "office", region: "reg-ali-2", capacity: 1, ic: 1 }],
    }), withConstruction());
    assert.equal(result.ok, false);
    assert.equal(result.world, world);
    assert.match(result.refused[0].reason, new RegExp(`This order is for ${polity}; a plan may only give orders for Aland\\.`));
  }

  // Duplicate construction id: the first entry is accepted, the later rejected.
  const duplicateId = applyStrategicPlan(world, plan({
    construction: [
      { type: "orderConstruction", tokenType: "office", region: "reg-ali-2", capacity: 1, ic: 1, id: "build-same", tokenId: "s-one" },
      { type: "orderConstruction", tokenType: "office", region: "reg-ali-3", capacity: 1, ic: 1, id: "build-same", tokenId: "s-two" },
    ],
  }), withConstruction());
  assert.equal(duplicateId.ok, true);
  assert.equal(duplicateId.applied.length, 1);
  assert.equal(duplicateId.refused.length, 1);
  assert.equal(duplicateId.refused[0].index, 1);
  assert.match(duplicateId.refused[0].reason, /construction "build-same" already exists/);
  assert.equal(pendingLedger(duplicateId.world).length, 1);

  // Duplicate token id: the second entry is rejected.
  const duplicateToken = applyStrategicPlan(world, plan({
    construction: [
      { type: "orderConstruction", tokenType: "office", region: "reg-ali-2", capacity: 1, ic: 1, id: "build-a", tokenId: "s-shared" },
      { type: "orderConstruction", tokenType: "office", region: "reg-ali-3", capacity: 1, ic: 1, id: "build-b", tokenId: "s-shared" },
    ],
  }), withConstruction());
  assert.equal(duplicateToken.applied.length, 1);
  assert.equal(duplicateToken.refused.length, 1);
  assert.equal(duplicateToken.refused[0].index, 1);
  assert.match(duplicateToken.refused[0].reason, /token id "s-shared" already exists/);
});

test("manual Construction/Industry orders always win: the plan's batch sees the player's queued orders, conflicts are refused, and AI orders append after them", () => {
  const world = baseWorld();
  // The player already queued a plan-named factory (manually, no origin) and a
  // generic factory order whose id the ledger will generate as build-factory-1.
  world.economy.modern.pendingOrders = [
    { type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-ali-2", capacity: 1, ic: 2, id: "plan-factory", tokenId: "s-plan-factory" },
    { type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-ali-3", capacity: 1, ic: 2 },
  ];
  const result = applyStrategicPlan(world, plan({
    construction: [
      { type: "orderConstruction", tokenType: "factory", region: "reg-ali-2", capacity: 1, ic: 2, id: "plan-factory", tokenId: "s-plan-factory" },
      { type: "orderConstruction", tokenType: "factory", region: "reg-ali-2", capacity: 1, ic: 2 },
    ],
  }), withConstruction());
  assert.equal(result.ok, true);
  assert.equal(result.applied.length, 1, JSON.stringify(result.refused));
  assert.equal(result.refused.length, 1);
  assert.equal(result.refused[0].index, 0);
  assert.match(result.refused[0].reason, /construction "plan-factory" already exists/);
  assert.equal(result.applied[0].index, 1);

  const pending = pendingLedger(result.world);
  assert.equal(pending.length, 3);
  assert.equal(pending[0].id, "plan-factory", "the player's manual order stays first");
  assert.equal("origin" in pending[0], false, "manual order keeps no origin");
  assert.equal(pending[1].id, undefined, "the player's generic order is left exactly as queued");
  assert.equal("origin" in pending[1], false);
  assert.equal(pending[2].origin, "ai-command");
  assert.equal(pending[2].id, "build-factory-2", "the AI order takes the next free generated id");
  assert.equal(pending[2].tokenId, "site-factory-2");
});

test("the pending-order queue cap (32) refuses further plan orders with the Construction drawer's message", () => {
  const world = baseWorld();
  world.economy.modern.pendingOrders = Array.from({ length: 31 }, () => ({ type: "setPolicy", polity: "Aland", taxRate: 0.2 }));
  const result = applyStrategicPlan(world, plan({
    construction: [
      { type: "orderConstruction", tokenType: "office", region: "reg-ali-2", capacity: 1, ic: 1 },
      { type: "orderConstruction", tokenType: "office", region: "reg-ali-3", capacity: 1, ic: 1 },
    ],
  }), withConstruction());
  assert.equal(result.applied.length, 1, "31 + 1 fits");
  assert.equal(result.refused.length, 1);
  assert.equal(result.refused[0].index, 1);
  assert.equal(result.refused[0].reason, "The order queue is full. Withdraw an order before adding another.");
  assert.equal(pendingLedger(result.world).length, 32);
  assert.equal(pendingLedger(result.world)[31].origin, "ai-command");

  const full = baseWorld();
  full.economy.modern.pendingOrders = Array.from({ length: 32 }, () => ({ type: "setPolicy", polity: "Aland", taxRate: 0.2 }));
  const refused = applyStrategicPlan(full, plan({ construction: [{ type: "orderConstruction", tokenType: "office", region: "reg-ali-2", capacity: 1, ic: 1 }] }), withConstruction());
  assert.equal(refused.ok, false);
  assert.equal(refused.world, full);
  assert.equal(refused.refused[0].reason, "The order queue is full. Withdraw an order before adding another.");
  assert.equal(full.economy.modern.pendingOrders.length, 32);
});

test("forbidden construction/industry commands are refused with the plan-specific reason (never cancel or reallocate)", () => {
  const world = baseWorld();
  world.economy.modern.pendingOrders = [];
  const forbidden = [
    { type: "cancelConstruction", id: "build-factory-1" },
    { type: "cancelLine", id: "line-1" },
    { type: "setConstructionAllocation", id: "build-factory-1", ic: 3 },
  ];
  const result = applyStrategicPlan(world, plan({ construction: forbidden }), withConstruction());
  assert.equal(result.ok, false);
  assert.equal(result.world, world);
  assert.equal(result.refused.length, 3);
  for (const entry of result.refused) {
    assert.equal(entry.reason, "AI plans may not cancel or reallocate existing orders; use the Construction/Industry drawer.");
  }
  // With construction off the permission reason wins.
  const off = applyStrategicPlan(world, plan({ construction: forbidden }), aland());
  assert.equal(off.refused.length, 3);
  for (const entry of off.refused) {
    assert.match(entry.reason, /Construction and industry orders are turned off/);
  }
  assert.equal(pendingLedger(world).length, 0);
  assert.equal(world.economy.modern.pendingOrders.length, 0);
});

test("no economy definition / no economy state / no modern state: construction is refused while troops and raises still apply", () => {
  const noEconomy = baseWorld();
  delete noEconomy.economyDefinition;
  delete noEconomy.economy;
  const order = plan({
    troopOrders: [{ unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 }],
    construction: [{ type: "orderConstruction", tokenType: "factory", region: "reg-ali-2", capacity: 1, ic: 2 }],
  });
  const validation = validateStrategicPlan(noEconomy, order, withConstruction());
  assert.equal(validation.ok, false);
  assert.equal(validation.ready, true);
  assert.equal(validation.entries.length, 2);
  assert.equal(validation.entries[0].ok, true);
  assert.equal(validation.entries[1].ok, false);
  assert.equal(validation.entries[1].reason, "This scenario does not define a buildable economy.");
  const result = applyStrategicPlan(noEconomy, order, withConstruction());
  assert.equal(result.ok, true, "partial plan applies the troop order and reports the refusal");
  assert.equal(result.applied.length, 1);
  assert.equal(result.refused.length, 1);
  assert.equal(result.refused[0].reason, "This scenario does not define a buildable economy.");
  assert.equal(pendingOf(result.world, "ali-inf-1").origin, "ai-command");

  const economyOnly = baseWorld();
  delete economyOnly.economy;
  const noState = applyStrategicPlan(economyOnly, plan({ construction: [{ type: "setPolicy", taxRate: 0.3 }] }), withConstruction());
  assert.equal(noState.ok, false);
  assert.equal(noState.refused[0].reason, "This scenario has no economy state yet; construction and industry orders cannot be placed.");

  const legacyModern = baseWorld();
  delete legacyModern.economy.modern;
  const noModern = applyStrategicPlan(legacyModern, plan({ construction: [{ type: "setPolicy", taxRate: 0.3 }] }), withConstruction());
  assert.equal(noModern.ok, false);
  assert.equal(noModern.world, legacyModern);
  assert.equal(noModern.refused[0].reason, "This economy has no modern state; construction and industry orders cannot be placed.");
});

test("mapFacts: the caller's MapFacts govern region ownership and coastal-only types; a conservative fallback derives ownership from the world", () => {
  const world = baseWorld();

  // Without mapFacts the fallback still refuses a foreign region.
  const foreign = applyStrategicPlan(world, plan({ construction: [{ type: "orderConstruction", tokenType: "factory", region: "reg-bor-1", capacity: 1, ic: 2 }] }), aland({ permissions: { construction: true }, mapFacts: null }));
  assert.equal(foreign.ok, false);
  assert.match(foreign.refused[0].reason, /region "reg-bor-1" is not owned by "Aland"/);

  // Coastal-only offshore rig: reg-ali-4 is inland in FACTS -> refused.
  const notCoastal = applyStrategicPlan(world, plan({ construction: [{ type: "orderConstruction", tokenType: "offshore_rig", region: "reg-ali-4", capacity: 1, ic: 2 }] }), withConstruction());
  assert.equal(notCoastal.ok, false);
  assert.match(notCoastal.refused[0].reason, /is not coastal/);
  // ... and without mapFacts the fallback cannot prove coastal -> refused too.
  const unknownCoastal = applyStrategicPlan(world, plan({ construction: [{ type: "orderConstruction", tokenType: "offshore_rig", region: "reg-ali-4", capacity: 1, ic: 2 }] }), aland({ permissions: { construction: true }, mapFacts: null }));
  assert.equal(unknownCoastal.ok, false);
  assert.match(unknownCoastal.refused[0].reason, /is not coastal/);

  // A caller-supplied MapFacts marking reg-ali-4 coastal lets the rig order apply.
  const coastalFacts = {
    ...FACTS,
    regions: {
      ...FACTS.regions,
      "reg-ali-4": { ...(FACTS.regions["reg-ali-4"] ?? {}), owner: "Aland", isWater: false, coastal: true },
    },
  };
  const coastal = applyStrategicPlan(world, plan({ construction: [{ type: "orderConstruction", tokenType: "offshore_rig", region: "reg-ali-4", capacity: 1, ic: 2 }] }), aland({ permissions: { construction: true }, mapFacts: coastalFacts }));
  assert.equal(coastal.ok, true, JSON.stringify(coastal.refused));
  assert.equal(pendingLedger(coastal.world)[0].tokenType, "offshore_rig");
  assert.equal(pendingLedger(coastal.world)[0].origin, "ai-command");
});

test("a mixed plan applies its valid entries and reports the rest: validate ok is false, ready is true; counts total the plan", () => {
  const world = baseWorld();
  const order = plan({
    troopOrders: [
      { unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 }, // ok
      { unitId: "bor-inf-1", kind: "move", toLng: 26, toLat: 8 }, // not mine
    ],
    raises: [{ kind: "raise", cityId: "key-alder", echelon: "battalion", maneuverClass: "infantry" }], // ok
    construction: [{ type: "orderConstruction", tokenType: "factory", region: "reg-ali-2", capacity: 1, ic: 2 }], // off by default
    wars: [{ target: "Borland" }], // ok
  });
  const validation = validateStrategicPlan(world, order, aland());
  assert.equal(validation.ok, false, "not every entry is applicable");
  assert.equal(validation.ready, true, "some entries can be applied");
  assert.deepEqual(validation.counts, { troops: 2, raising: 1, construction: 1, war: 1 });
  assert.equal(validation.entries.length, 5);
  const refused = validation.entries.filter((entry) => !entry.ok);
  assert.equal(refused.length, 2);
  assert.deepEqual(refused.map((entry) => entry.domain), ["troops", "construction"]);
  assert.equal(validation.entries[0].domain, "war");

  const result = applyStrategicPlan(world, order, aland());
  assert.equal(result.ok, true);
  assert.equal(result.applied.length, 3);
  assert.equal(result.refused.length, 2);
  assert.equal(result.entries.length, 5);
  assert.equal(result.world.wars.length, 1);
  assert.equal(result.world.units.length, 11);
  assert.equal(pendingOf(result.world, "ali-inf-1").kind, "move");
  assert.equal(pendingOf(result.world, "bor-inf-1"), null);
  assert.equal(pendingLedger(result.world).length, 0);

  // validate can be called with the permission given as a partial object.
  const withPerm = validateStrategicPlan(world, order, aland({ permissions: { construction: true } }));
  assert.equal(withPerm.entries.filter((entry) => entry.domain === "construction")[0].ok, true);
  assert.equal(withPerm.counts.construction, 1);
  // ... and with non-boolean junk permissions treated as false.
  const junkPerm = validateStrategicPlan(world, plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 }] }), aland({ permissions: { troops: 0 } }));
  assert.equal(junkPerm.ready, false);
  assert.match(junkPerm.entries[0].reason, /Troop orders are turned off/);
});

// ===========================================================================
// 7. Player canonicalisation (aliases, world.playerCode fallback)
// ===========================================================================

test("player and target names canonicalise against the world's polities: aliases/codes resolve to the names units use", () => {
  const world = withAliases();
  // "AL" and "Alandia" are aliases of Aland; "BOR" of Borland.
  const order = plan({
    wars: [{ target: "BOR" }],
    troopOrders: [{ unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 }],
    construction: [{ type: "orderConstruction", polity: "AL", tokenType: "office", region: "reg-ali-2", capacity: 1, ic: 1 }],
  });
  const result = applyStrategicPlan(world, order, withConstruction({ player: "Alandia" }));
  assert.equal(result.ok, true, JSON.stringify(result.refused));
  assert.equal(result.world.wars.length, 1);
  assert.deepEqual(result.world.wars[0].sideA, ["Aland"]);
  assert.deepEqual(result.world.wars[0].sideB, ["Borland"]);
  assert.equal(result.world.warOpenings[0].aggressor, "Aland");
  assert.equal(result.world.warOpenings[0].target, "Borland");
  assert.equal(pendingOf(result.world, "ali-inf-1").origin, "ai-command");
  assert.equal(pendingOf(result.world, "ali-inf-1").issuedAt, "2030-02-01");
  assert.equal(pendingLedger(result.world)[0].polity, "Aland");

  // A plan player that is not a known polity is refused entry by entry.
  const unknownPlayer = applyStrategicPlan(baseWorld(), plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 }] }), aland({ player: "Atlantis" }));
  assert.equal(unknownPlayer.ok, false);
  assert.match(unknownPlayer.refused[0].reason, /Unknown country "Atlantis"\./);

  // No player at all (and none on the world): a plain reason for every entry.
  const noPlayer = applyStrategicPlan(baseWorld(), plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 }] }), { gameDate: "2030-02-01", round: 2 });
  assert.equal(noPlayer.ok, false);
  assert.equal(noPlayer.refused[0].reason, "No player country is set for this game.");

  // world.playerCode is used when the caller omits `player`.
  const worldPlayer = baseWorld({ playerCode: "Aland" });
  const fallback = applyStrategicPlan(worldPlayer, plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 }] }), { gameDate: "2030-02-01", round: 2 });
  assert.equal(fallback.ok, true, JSON.stringify(fallback.refused));
});

// ===========================================================================
// 8. Malformed input, immutability, determinism, save round-trip
// ===========================================================================

test("validate/apply never throw on malformed worlds or plans and return safe shapes", () => {
  const counts = { troops: 0, raising: 0, construction: 0, war: 0 };
  const order = plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 }] });
  for (const world of [null, undefined, 42, "world", [], [1]]) {
    assert.deepEqual(validateStrategicPlan(world, order, aland()), { ok: false, ready: false, entries: [], counts });
    const applied = applyStrategicPlan(world, order, aland());
    assert.equal(applied.ok, false);
    assert.equal(applied.world, world);
    assert.deepEqual(applied.applied, []);
    assert.deepEqual(applied.refused, []);
    assert.deepEqual(applied.entries, []);
  }
  const world = baseWorld();
  const before = JSON.stringify(world);
  for (const bad of [null, undefined, "plan", 42, [], [1], true]) {
    assert.deepEqual(validateStrategicPlan(world, bad, aland()), { ok: false, ready: false, entries: [], counts });
    const applied = applyStrategicPlan(world, bad, aland());
    assert.equal(applied.ok, false);
    assert.equal(applied.world, world);
    assert.deepEqual(applied.applied, []);
    assert.deepEqual(applied.refused, []);
    assert.deepEqual(applied.entries, []);
  }
  assert.equal(JSON.stringify(world), before);

  // A plan full of junk entries: every entry gets a refusal reason, no throw.
  const junk = {
    troopOrders: [null, "x", {}, { unitId: 42, kind: "move", toLng: "x", toLat: null }],
    raises: [null, {}, { kind: "summon" }],
    construction: [null, { type: 7 }],
    wars: [null, {}, 42],
    notes: [null, 5, "ok"],
  };
  const validation = validateStrategicPlan(world, junk, withConstruction());
  assert.equal(validation.ok, false);
  assert.equal(validation.ready, false);
  assert.deepEqual(validation.counts, { troops: 2, raising: 2, construction: 1, war: 2 });
  assert.equal(validation.entries.length, 7);
  for (const entry of validation.entries) assert.equal(entry.ok, false);
  const applied = applyStrategicPlan(world, junk, withConstruction());
  assert.equal(applied.ok, false);
  assert.equal(applied.world, world);
  assert.equal(applied.applied.length, 0);
  assert.equal(applied.refused.length, 7);
  assert.equal(JSON.stringify(world), before);

  // Junk options never throw.
  const noOptions = applyStrategicPlan(world, order);
  assert.equal(noOptions.ok, false, "no player -> player reason");
  assert.match(noOptions.refused[0].reason, /No player country is set/);
  const junkOptions = applyStrategicPlan(world, order, "nonsense");
  assert.equal(junkOptions.ok, false);
  const validateJunkOptions = validateStrategicPlan(world, order, null);
  assert.equal(validateJunkOptions.ok, false);

  // Oversized plan: bounded to 24 troop orders; the last one wins for the unit.
  const huge = plan({ troopOrders: Array.from({ length: 30 }, (_, index) => ({ unitId: "ali-inf-1", kind: "move", toLng: 6 + index * 0.1, toLat: 8 })) });
  const bounded = validateStrategicPlan(world, huge, aland());
  assert.equal(bounded.counts.troops, 24);
  assert.equal(bounded.entries.length, 24);
  assert.equal(bounded.ok, true);
  const appliedHuge = applyStrategicPlan(world, huge, aland());
  assert.equal(appliedHuge.applied.length, 24);
  assert.equal(appliedHuge.world.pendingUnitOrders.length, 1);
  assert.equal(pendingOf(appliedHuge.world, "ali-inf-1").toLng, 6 + 23 * 0.1);
});

test("deterministic and non-mutating: validate twice is equal, apply on equal inputs is equal, validate/apply leave the input untouched", () => {
  const seed = () => {
    const world = baseWorld();
    world.pendingUnitOrders = [{ id: "player-move-ali-armour-1", unitId: "ali-armour-1", kind: "move", toLng: 9, toLat: 9, origin: "model" }];
    return world;
  };
  const order = plan({
    wars: [{ target: "Borland" }],
    troopOrders: [
      { unitId: "ali-inf-1", kind: "capture", targetId: "key-birch" },
      { unitId: "ali-armour-1", kind: "move", toLng: 6, toLat: 8 },
    ],
    raises: [{ kind: "raise", cityId: "key-alder", echelon: "battalion", maneuverClass: "infantry" }, { kind: "reinforce", unitId: "ali-weak-1" }],
    construction: [{ type: "orderConstruction", tokenType: "office", region: "reg-ali-2", capacity: 1, ic: 2, id: "plan-office", tokenId: "s-plan-office" }],
  });
  const options = withConstruction();

  const first = seed();
  const frozen = JSON.stringify(first);
  const validationA = validateStrategicPlan(first, order, options);
  const validationB = validateStrategicPlan(first, order, options);
  assert.deepEqual(validationA, validationB, "validate is deterministic");
  assert.equal(JSON.stringify(first), frozen, "validate never mutates the input");
  assert.equal(validationA.ok, true, JSON.stringify(validationA.entries.filter((entry) => !entry.ok)));
  assert.equal(validationA.ready, true);
  assert.deepEqual(validationA.counts, { troops: 2, raising: 2, construction: 1, war: 1 });

  const appliedA = applyStrategicPlan(first, order, options);
  const appliedB = applyStrategicPlan(seed(), order, options);
  assert.equal(JSON.stringify(first), frozen, "apply never mutates the input");
  assert.equal(appliedA.ok, true);
  assert.equal(appliedA.applied.length, 6);
  assert.equal(appliedA.refused.length, 0);
  assert.deepEqual(stripVolatile(appliedA.world), stripVolatile(appliedB.world), "same base world + same plan -> same result");

  // Fixed ids, origins and timestamps are deterministic; only `updatedAt` is a
  // wall-clock stamp set by the order builders.
  assert.deepEqual(appliedA.world.wars, appliedB.world.wars);
  assert.deepEqual(appliedA.world.warOpenings, appliedB.world.warOpenings);
  assert.deepEqual(appliedA.world.pendingUnitOrders, appliedB.world.pendingUnitOrders);
  assert.deepEqual(appliedA.world.economy.modern.pendingOrders, appliedB.world.economy.modern.pendingOrders);
  assert.deepEqual(appliedA.world.supply, appliedB.world.supply);
  assert.equal(appliedA.world.wars[0].id, "war-aland-borland-2030-02-01");
  assert.equal(appliedA.world.warOpenings[0].cause, "declare");
  assert.equal(pendingOf(appliedA.world, "ali-armour-1").origin, "ai-command");
  assert.equal(appliedA.world.economy.modern.pendingOrders[0].origin, "ai-command");
  assert.equal(appliedA.world.economy.modern.pendingOrders[0].id, "plan-office");
  assert.equal(appliedA.world.supply.Aland.manpowerPool, 3400, "1,000 for the raise + 600 for the reinforcement");
  assert.equal(appliedA.world.units.length, 11);
});

test("save round-trip: order origins and the AI construction origin survive the normalisers", () => {
  const world = baseWorld();
  const result = applyStrategicPlan(world, plan({
    troopOrders: [{ unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 }],
    construction: [{ type: "orderConstruction", tokenType: "factory", region: "reg-ali-2", capacity: 1, ic: 2 }],
    wars: [{ target: "Borland" }],
  }), withConstruction());
  assert.equal(result.ok, true, JSON.stringify(result.refused));

  // Pending unit orders: origin is whitelisted and kept; a manual order still
  // normalises to no origin field.
  const orders = normalizePendingUnitOrders([
    ...result.world.pendingUnitOrders,
    { unitId: "ali-armour-1", kind: "move", toLng: 9, toLat: 9 },
    { unitId: "ali-weak-1", kind: "move", toLng: 9, toLat: 9, origin: "model" },
    { unitId: "ali-engaged-1", kind: "move", toLng: 9, toLat: 9, origin: "staff" },
    { unitId: "ali-army-1", kind: "move", toLng: 9, toLat: 9, origin: "bogus" },
  ]);
  assert.equal(orders.find((entry) => entry.unitId === "ali-inf-1").origin, "ai-command");
  assert.equal("origin" in orders.find((entry) => entry.unitId === "ali-armour-1"), false, "manual order carries no origin");
  assert.equal(orders.find((entry) => entry.unitId === "ali-weak-1").origin, "model");
  assert.equal(orders.find((entry) => entry.unitId === "ali-engaged-1").origin, "staff");
  assert.equal("origin" in orders.find((entry) => entry.unitId === "ali-army-1"), false, "unknown origin normalises to manual");

  // Full world normaliser: the AI order origin, the pending construction
  // origin, the war and its opening all survive.
  const normalised = normalizeWorldState(clone(result.world));
  assert.equal(normalised.pendingUnitOrders.find((entry) => entry.unitId === "ali-inf-1").origin, "ai-command");
  assert.equal(normalised.economy.modern.pendingOrders.length, 1);
  assert.equal(normalised.economy.modern.pendingOrders[0].origin, "ai-command");
  assert.equal(normalised.economy.modern.pendingOrders[0].id, "build-factory-1");
  assert.equal(normalised.wars.length, 1);
  assert.equal(normalised.wars[0].id, "war-aland-borland-2030-02-01");
  assert.equal(normalised.warOpenings.length, 1);
  assert.equal(normalised.warOpenings[0].cause, "declare");
  // Normalising twice is stable for the fields this bridge writes.
  const again = normalizeWorldState(clone(normalised));
  assert.deepEqual(again.economy.modern.pendingOrders, normalised.economy.modern.pendingOrders);
  assert.equal(again.pendingUnitOrders.find((entry) => entry.unitId === "ali-inf-1").origin, "ai-command");
});

// ===========================================================================
// 9. applyOperationalOrderRequests: owner scoping, origins, manual precedence
// ===========================================================================

const requestOptions = (overrides = {}) => ({
  player: "Aland",
  gameDate: "2030-02-01",
  round: 2,
  allowedOwners: ["Borland"],
  warOwners: [],
  raiseOwners: [],
  replaceManualOwners: [],
  ...overrides,
});

test("operational order requests: an AI owner's move is queued for the next skip with origin model, and extra fields are ignored", () => {
  const world = baseWorld();
  const before = JSON.stringify(world);
  const requests = [{ type: "order", eventId: "evt-1", owner: "Borland", unitId: "bor-inf-1", kind: "move", toLng: 26, toLat: 8, targetLabel: "Northern ridge", reason: "advance" }];
  const result = applyOperationalOrderRequests(world, requests, requestOptions());
  assert.equal(JSON.stringify(world), before, "input untouched");
  assert.equal(result.ok, true);
  assert.deepEqual(result.applied, [{ type: "order", owner: "Borland", unitId: "bor-inf-1", unitName: "1st Birch Guards", label: "Move 1st Birch Guards to Northern ridge" }]);
  assert.deepEqual(result.refused, []);
  const order = pendingOf(result.world, "bor-inf-1");
  assert.equal(order.kind, "move");
  assert.equal(order.toLng, 26);
  assert.equal(order.toLat, 8);
  assert.equal(order.targetLabel, "Northern ridge");
  assert.equal(order.origin, "model");
  assert.equal(order.issuedAt, "2030-02-01");
  assert.equal(order.issuedRound, 2);
  assert.equal(unitOf(result.world, "bor-inf-1").status, "moving");
  assert.equal(result.world.pendingUnitOrders.length, 1);
  assert.equal(world.pendingUnitOrders.length, 0, "the request is queued, not applied to the input world");

  // `origin` is stamped as given (staff, ai-command); unknown/player -> model.
  for (const [origin, expected] of [["staff", "staff"], ["ai-command", "ai-command"], ["banana", "model"], ["player", "model"], ["", "model"]]) {
    const next = applyOperationalOrderRequests(baseWorld(), requests, requestOptions({ origin }));
    assert.equal(pendingOf(next.world, "bor-inf-1").origin, expected, `origin ${origin}`);
  }

  // Owner may be omitted for an order: taken from the unit.
  const omitted = applyOperationalOrderRequests(baseWorld(), [{ type: "order", unitId: "bor-inf-1", kind: "move", toLng: 26, toLat: 8 }], requestOptions());
  assert.equal(omitted.ok, true);
  assert.equal(omitted.applied[0].owner, "Borland");
  assert.equal(pendingOf(omitted.world, "bor-inf-1").origin, "model");
});

test("operational order requests: owner scoping for orders (allowedOwners), owner mismatch and non-land formations", () => {
  const world = baseWorld();
  const move = (unitId, owner) => ({ type: "order", ...(owner !== undefined ? { owner } : {}), unitId, kind: "move", toLng: 26, toLat: 8 });

  // The player's formation is not delegated: only non-player polities allowed.
  const playerRefused = applyOperationalOrderRequests(world, [move("ali-inf-1")], requestOptions({ allowedOwners: ["Borland"] }));
  assert.equal(playerRefused.ok, false);
  assert.equal(playerRefused.world, world);
  assert.equal(playerRefused.refused.length, 1);
  assert.equal(playerRefused.refused[0].reason, "Ordering Aland's formations is not allowed in this request.");
  assert.equal(playerRefused.refused[0].owner, "Aland");
  assert.equal(pendingOf(world, "ali-inf-1"), null);

  // With the player in allowedOwners (troops delegation) the player's own
  // formation can be ordered; the origin is the in-skip origin, not manual.
  const playerAllowed = applyOperationalOrderRequests(world, [move("ali-inf-1")], requestOptions({ allowedOwners: ["Borland", "Aland"] }));
  assert.equal(playerAllowed.ok, true);
  assert.equal(playerAllowed.applied[0].owner, "Aland");
  assert.equal(pendingOf(playerAllowed.world, "ali-inf-1").origin, "model");

  // An owner that does not own the formation is refused.
  const mismatch = applyOperationalOrderRequests(world, [move("bor-inf-1", "Aland")], requestOptions({ allowedOwners: ["Borland", "Aland"] }));
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.refused[0].reason, "That formation belongs to Borland, not Aland.");

  // Missing/unknown unit and kind.
  const missing = applyOperationalOrderRequests(world, [move("ghost"), { type: "order", owner: "Borland", kind: "move" }, { type: "order", owner: "Borland", unitId: "bor-inf-1", kind: "teleport" }], requestOptions());
  assert.equal(missing.ok, false);
  assert.equal(missing.refused.length, 3);
  assert.equal(missing.refused[0].reason, "That formation is no longer on the map.");
  assert.match(missing.refused[1].reason, /missing a formation id/);
  assert.match(missing.refused[2].reason, /Unknown order kind "teleport"/);
  assert.equal(missing.world, world);

  // Non-manoeuvre formations are refused even when their owner is allowed
  // (naval/air/artillery/garrison are not ordered through this channel).
  const navy = applyOperationalOrderRequests(world, [move("ali-navy-1"), move("ali-arty-1"), move("ali-garrison-1")], requestOptions({ allowedOwners: ["Aland"] }));
  assert.equal(navy.ok, false);
  assert.equal(navy.refused.length, 3);
  for (const entry of navy.refused) assert.match(entry.reason, /Only land manoeuvre formations/);

  // Engine refusals come through with their plain message.
  const bad = applyOperationalOrderRequests(world, [
    { type: "order", owner: "Borland", unitId: "bor-inf-1", kind: "move", toLng: "abc", toLat: 8 },
    { type: "order", owner: "Borland", unitId: "bor-inf-1", kind: "move", toLng: 25.1, toLat: 5.1 },
    { type: "order", owner: "Borland", unitId: "bor-inf-1", kind: "hold" },
  ], requestOptions());
  assert.equal(bad.ok, false);
  assert.equal(bad.refused.length, 3);
  assert.match(bad.refused[0].reason, /not a place on the map/);
  assert.match(bad.refused[1].reason, /at least 60 km away/);
  assert.match(bad.refused[2].reason, /no standing order to call off/);
});

test("operational requests: manual precedence for the player's formations (replaceManualOwners) and for AI formations (always refused)", () => {
  // Player's formation with a manual pending order.
  const playerWorld = baseWorld();
  playerWorld.pendingUnitOrders = [{ id: "player-move-ali-inf-1", unitId: "ali-inf-1", kind: "move", toLng: 9, toLat: 9 }];
  const movePlayer = [{ type: "order", unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 }];
  const base = requestOptions({ allowedOwners: ["Borland", "Aland"] });

  const refused = applyOperationalOrderRequests(playerWorld, movePlayer, base);
  assert.equal(refused.ok, false);
  assert.equal(refused.world, playerWorld);
  assert.equal(refused.refused[0].reason, "A manual order takes precedence for this formation.");
  assert.equal(pendingOf(playerWorld, "ali-inf-1").toLng, 9, "manual order untouched");

  // replaceManualOwners for the player lets the model replace it.
  const replaced = applyOperationalOrderRequests(playerWorld, movePlayer, { ...base, replaceManualOwners: ["Aland"] });
  assert.equal(replaced.ok, true);
  const order = pendingOf(replaced.world, "ali-inf-1");
  assert.equal(order.toLng, 6);
  assert.equal(order.origin, "model");
  assert.equal(replaced.world.pendingUnitOrders.length, 1);
  assert.equal(playerWorld.pendingUnitOrders[0].toLng, 9, "input world untouched");

  // replaceManualOwners for another polity does not replace the player's order.
  const wrongReplacer = applyOperationalOrderRequests(playerWorld, movePlayer, { ...base, replaceManualOwners: ["Borland"] });
  assert.equal(wrongReplacer.ok, false);
  assert.match(wrongReplacer.refused[0].reason, /manual order takes precedence/);

  // An AI-origin pending order on the player's formation is replaced without any replaceManual permission.
  const aiOrdered = baseWorld();
  aiOrdered.pendingUnitOrders = [{ id: "player-move-ali-inf-1", unitId: "ali-inf-1", kind: "move", toLng: 9, toLat: 9, origin: "staff" }];
  const overwritten = applyOperationalOrderRequests(aiOrdered, movePlayer, base);
  assert.equal(overwritten.ok, true);
  assert.equal(pendingOf(overwritten.world, "ali-inf-1").toLng, 6);
  assert.equal(pendingOf(overwritten.world, "ali-inf-1").origin, "model");

  // AI-owned formation with a manual (player-origin) order: always refused,
  // even when replaceManualOwners names the player or the AI owner.
  const aiManual = baseWorld();
  aiManual.pendingUnitOrders = [{ id: "player-move-bor-inf-1", unitId: "bor-inf-1", kind: "move", toLng: 29, toLat: 9 }];
  const moveAi = [{ type: "order", unitId: "bor-inf-1", kind: "move", toLng: 26, toLat: 8 }];
  for (const replaceManualOwners of [[], ["Aland"], ["Borland"], ["Aland", "Borland"]]) {
    const blocked = applyOperationalOrderRequests(aiManual, moveAi, requestOptions({ replaceManualOwners }));
    assert.equal(blocked.ok, false, JSON.stringify(replaceManualOwners));
    assert.equal(blocked.world, aiManual);
    assert.equal(blocked.refused[0].reason, "A manual order takes precedence for this formation.");
    assert.equal(pendingOf(aiManual, "bor-inf-1").toLng, 29);
  }

  // AI-owned formation with an AI-origin order: replaced.
  const aiOwned = baseWorld();
  aiOwned.pendingUnitOrders = [{ id: "player-move-bor-inf-1", unitId: "bor-inf-1", kind: "move", toLng: 29, toLat: 9, origin: "model" }];
  const replacedAi = applyOperationalOrderRequests(aiOwned, moveAi, requestOptions());
  assert.equal(replacedAi.ok, true);
  assert.equal(pendingOf(replacedAi.world, "bor-inf-1").toLng, 26);
  assert.equal(pendingOf(replacedAi.world, "bor-inf-1").origin, "model");
});

test("operational requests: war declarations need warOwners, refuse friendly/self/unknown/duplicate, and open via openWarAtOrderIssue with warOpenings", () => {
  const war = [{ type: "war", owner: "Borland", target: "Aland", reason: "border incident" }];

  const notAllowed = applyOperationalOrderRequests(baseWorld(), war, requestOptions());
  assert.equal(notAllowed.ok, false);
  assert.equal(notAllowed.world.wars.length, 0);
  assert.equal(notAllowed.refused[0].reason, "War declarations for Borland are not allowed in this request.");
  assert.equal(notAllowed.refused[0].type, "war");
  assert.equal(notAllowed.refused[0].owner, "Borland");
  assert.equal(notAllowed.refused[0].label, "Declare war on Aland");

  const applied = applyOperationalOrderRequests(baseWorld(), war, requestOptions({ warOwners: ["Borland"] }));
  assert.equal(applied.ok, true);
  assert.deepEqual(applied.applied, [{ type: "war", owner: "Borland", label: "Declare war on Aland" }]);
  assert.equal(applied.world.wars.length, 1);
  const opened = applied.world.wars[0];
  assert.equal(opened.id, "war-borland-aland-2030-02-01");
  assert.deepEqual(opened.sideA, ["Borland"]);
  assert.deepEqual(opened.sideB, ["Aland"]);
  assert.equal(opened.cause, "War declared");
  assert.equal(applied.world.warOpenings.length, 1);
  assert.equal(applied.world.warOpenings[0].cause, "declare");
  assert.equal(applied.world.warOpenings[0].aggressor, "Borland");
  assert.equal(applied.world.warOpenings[0].target, "Aland");
  assert.equal(applied.world.warOpenings[0].date, "2030-02-01");
  assert.equal(applied.world.warOpenings[0].round, 2);
  assert.equal(baseWorld().wars.length, 0);

  // Owner/target refusals.
  const cases = [
    [[{ type: "war", target: "Aland" }], requestOptions({ warOwners: ["Borland"] }), /needs an owner/],
    [[{ type: "war", owner: "Borland" }], requestOptions({ warOwners: ["Borland"] }), /needs a target country/],
    [[{ type: "war", owner: "Borland", target: "Aland" }], requestOptions({ warOwners: ["Aland"] }), /War declarations for Borland are not allowed/],
    [[{ type: "war", owner: "Borland", target: "Atlantis" }], requestOptions({ warOwners: ["Borland"] }), /Unknown country "Atlantis"\./],
    [[{ type: "war", owner: "Atlantis", target: "Aland" }], requestOptions({ warOwners: ["Borland"] }), /Unknown country "Atlantis"\./],
    [[{ type: "war", owner: "Borland", target: "Borland" }], requestOptions({ warOwners: ["Borland"] }), /cannot declare war on itself/],
  ];
  for (const [requests, options, pattern] of cases) {
    const result = applyOperationalOrderRequests(baseWorld(), requests, options);
    assert.equal(result.ok, false, JSON.stringify(requests));
    assert.equal(result.world.wars.length, 0);
    assert.match(result.refused[0].reason, pattern, JSON.stringify(requests));
  }

  // Friendly/allied target refused; already-at-war is reported, not duplicated.
  const allied = applyOperationalOrderRequests(withAlliance(), war, requestOptions({ warOwners: ["Borland"] }));
  assert.equal(allied.ok, false);
  assert.match(allied.refused[0].reason, /friendly or allied power/);
  assert.equal(allied.world.wars.length, 0);

  const atWar = applyOperationalOrderRequests(withWar(), war, requestOptions({ warOwners: ["Borland"] }));
  assert.equal(atWar.ok, false);
  assert.equal(atWar.world.wars.length, 1);
  assert.equal(atWar.world.warOpenings.length, 0);
  assert.equal(atWar.refused[0].reason, "Already at war with Aland; no new war was opened.");
});

test("operational requests: attack/capture at peace need warOwners; attacks on an existing enemy need only allowedOwners; friendly targets are refused by the order layer", () => {
  const attack = [{ type: "order", owner: "Borland", unitId: "bor-inf-1", kind: "attack", targetId: "ali-inf-1" }];
  const capture = [{ type: "order", owner: "Borland", unitId: "bor-inf-1", kind: "capture", targetId: "key-alder" }];

  // At peace without warOwners: refused with a clear "would open war" reason.
  const attackRefused = applyOperationalOrderRequests(baseWorld(), attack, requestOptions());
  assert.equal(attackRefused.ok, false);
  assert.equal(attackRefused.world.wars.length, 0);
  assert.match(attackRefused.refused[0].reason, /This attack would open war with Aland, and Borland may not declare war in this request\./);
  assert.equal(pendingOf(attackRefused.world, "bor-inf-1"), null);
  const captureRefused = applyOperationalOrderRequests(baseWorld(), capture, requestOptions());
  assert.equal(captureRefused.ok, false);
  assert.equal(captureRefused.world.wars.length, 0);
  assert.match(captureRefused.refused[0].reason, /This capture would open war with Aland, and Borland may not declare war in this request\./);

  // With warOwners: war opens at order issue and the order is queued for the next skip.
  const attackApplied = applyOperationalOrderRequests(baseWorld(), attack, requestOptions({ warOwners: ["Borland"] }));
  assert.equal(attackApplied.ok, true, JSON.stringify(attackApplied.refused));
  assert.deepEqual(attackApplied.applied, [{ type: "order", owner: "Borland", unitId: "bor-inf-1", unitName: "1st Birch Guards", label: "Attack 1st Alder Rifles with 1st Birch Guards" }]);
  assert.equal(attackApplied.world.wars.length, 1);
  assert.equal(attackApplied.world.warOpenings.length, 1);
  assert.equal(attackApplied.world.warOpenings[0].cause, "attack");
  assert.equal(attackApplied.world.warOpenings[0].aggressor, "Borland");
  assert.equal(attackApplied.world.warOpenings[0].target, "Aland");
  const attackOrder = pendingOf(attackApplied.world, "bor-inf-1");
  assert.equal(attackOrder.kind, "attack");
  assert.equal(attackOrder.targetUnitId, "ali-inf-1");
  assert.equal(attackOrder.origin, "model");

  const captureApplied = applyOperationalOrderRequests(baseWorld(), capture, requestOptions({ warOwners: ["Borland"] }));
  assert.equal(captureApplied.ok, true, JSON.stringify(captureApplied.refused));
  assert.equal(captureApplied.world.wars.length, 1);
  assert.equal(captureApplied.world.warOpenings.length, 1);
  assert.equal(captureApplied.world.warOpenings[0].cause, "capture");
  const captureOrder = pendingOf(captureApplied.world, "bor-inf-1");
  assert.equal(captureOrder.kind, "capture");
  assert.equal(captureOrder.targetId, "key-alder");
  assert.equal(captureOrder.targetOwner, "Aland");
  assert.equal(captureOrder.origin, "model");
  assert.equal(captureApplied.applied[0].label, "Capture Alder with 1st Birch Guards");

  // Already at war: an attack needs only allowedOwners, no war permission, no new opening.
  const atWar = applyOperationalOrderRequests(withWar(), attack, requestOptions());
  assert.equal(atWar.ok, true, JSON.stringify(atWar.refused));
  assert.equal(atWar.world.wars.length, 1);
  assert.equal(atWar.world.warOpenings.length, 0);
  assert.equal(pendingOf(atWar.world, "bor-inf-1").kind, "attack");

  // Friendly target at peace: the order layer's friendly refusal, not a war refusal, and no war is opened even with warOwners.
  const allied = applyOperationalOrderRequests(withAlliance(), attack, requestOptions({ warOwners: ["Borland"] }));
  assert.equal(allied.ok, false);
  assert.match(allied.refused[0].reason, /friendly power and cannot be attacked/);
  assert.equal(allied.world.wars.length, 0);
  assert.equal(allied.world.warOpenings.length, 0);
  const alliedCapture = applyOperationalOrderRequests(withAlliance(), capture, requestOptions({ warOwners: ["Borland"] }));
  assert.equal(alliedCapture.ok, false);
  assert.match(alliedCapture.refused[0].reason, /friendly power and cannot be captured/);
  assert.equal(alliedCapture.world.wars.length, 0);

  // Owner omitted on the attack: the unit's owner (Borland) decides the war scope.
  const omitted = applyOperationalOrderRequests(baseWorld(), [{ type: "order", unitId: "bor-inf-1", kind: "attack", targetId: "ali-inf-1" }], requestOptions());
  assert.equal(omitted.ok, false);
  assert.match(omitted.refused[0].reason, /This attack would open war with Aland/);
  const omittedAllowed = applyOperationalOrderRequests(baseWorld(), [{ type: "order", unitId: "bor-inf-1", kind: "attack", targetId: "ali-inf-1" }], requestOptions({ warOwners: ["Borland"] }));
  assert.equal(omittedAllowed.ok, true);
  assert.equal(omittedAllowed.applied[0].owner, "Borland");
});

test("operational requests: raise/reinforce need raiseOwners, pay the owner's manpower at its own key, and map to raiseFormation/reinforceFormation", () => {
  const raise = [{ type: "raise", owner: "Borland", cityId: "key-birch", echelon: "battalion", maneuverClass: "infantry", name: "Birch Volunteers" }];

  const notAllowed = applyOperationalOrderRequests(baseWorld(), raise, requestOptions());
  assert.equal(notAllowed.ok, false);
  assert.equal(notAllowed.world.units.length, 10);
  assert.equal(notAllowed.refused[0].reason, "Raising formations for Borland is not allowed in this request.");
  assert.equal(notAllowed.refused[0].type, "raise");
  assert.equal(notAllowed.refused[0].owner, "Borland");

  const applied = applyOperationalOrderRequests(baseWorld(), raise, requestOptions({ raiseOwners: ["Borland"] }));
  assert.equal(applied.ok, true, JSON.stringify(applied.refused));
  assert.equal(applied.applied.length, 1);
  assert.equal(applied.applied[0].type, "raise");
  assert.equal(applied.applied[0].owner, "Borland");
  assert.equal(applied.applied[0].unitName, "Birch Volunteers");
  assert.equal(applied.applied[0].label, "Raise infantry battalion at Birch");
  assert.match(applied.applied[0].unitId, /^unit-borland-birch-volunteers-r2$/);
  const raised = unitOf(applied.world, applied.applied[0].unitId);
  assert.equal(raised.ownerCode, "Borland");
  assert.equal(raised.lng, 25);
  assert.equal(raised.lat, 5);
  assert.equal(raised.strength, 100);
  assert.equal(applied.world.supply.Borland.manpowerPool, 1600, "2,600 - 1,000 manpower");

  // Reinforce through the same raise request shape with unitId.
  const reinforce = [{ type: "raise", owner: "Borland", unitId: "bor-weak-1" }];
  const reinforced = applyOperationalOrderRequests(baseWorld(), reinforce, requestOptions({ raiseOwners: ["Borland"] }));
  assert.equal(reinforced.ok, true, JSON.stringify(reinforced.refused));
  assert.equal(reinforced.applied[0].type, "raise");
  assert.equal(reinforced.applied[0].unitId, "bor-weak-1");
  assert.equal(reinforced.applied[0].unitName, "Depleted Birch Battalion");
  assert.equal(reinforced.applied[0].label, "Reinforce Depleted Birch Battalion");
  assert.equal(unitOf(reinforced.world, "bor-weak-1").strength, 100);
  assert.equal(reinforced.world.supply.Borland.manpowerPool, 2100, "2,600 - 500 manpower");

  // A reinforce request whose unit belongs to someone else is refused by supply.js.
  const foreign = applyOperationalOrderRequests(baseWorld(), [{ type: "raise", owner: "Borland", unitId: "ali-weak-1" }], requestOptions({ raiseOwners: ["Borland"] }));
  assert.equal(foreign.ok, false);
  assert.match(foreign.refused[0].reason, /only raise or reinforce your own formations/);

  // Owner/city/supply refusals.
  const cases = [
    [[{ type: "raise", cityId: "key-birch" }], requestOptions({ raiseOwners: ["Borland"] }), /needs an owner/],
    [[{ type: "raise", owner: "Atlantis", cityId: "key-birch" }], requestOptions({ raiseOwners: ["Atlantis"] }), /Unknown country "Atlantis"\./],
    [[{ type: "raise", owner: "Borland", cityId: "key-alder" }], requestOptions({ raiseOwners: ["Borland"] }), /key settlements you control/],
    [[{ type: "raise", owner: "Borland", unitId: "bor-inf-2" }], requestOptions({ raiseOwners: ["Borland"] }), /already at full strength/],
    [[{ type: "raise", owner: "Borland", cityId: "key-birch", echelon: "regiment" }], requestOptions({ raiseOwners: ["Borland"] }), /Choose a battalion, brigade or division/],
  ];
  for (const [requests, options, pattern] of cases) {
    const result = applyOperationalOrderRequests(baseWorld(), requests, options);
    assert.equal(result.ok, false, JSON.stringify(requests));
    assert.match(result.refused[0].reason, pattern, JSON.stringify(requests));
  }

  // The player's own raise works when raiseOwners includes the player
  // (delegation.raising) and debits the player's pool.
  const playerRaise = applyOperationalOrderRequests(baseWorld(), [{ type: "raise", owner: "Aland", cityId: "key-alder" }], requestOptions({ raiseOwners: ["Aland"] }));
  assert.equal(playerRaise.ok, true, JSON.stringify(playerRaise.refused));
  assert.equal(playerRaise.applied[0].owner, "Aland");
  assert.equal(playerRaise.world.supply.Aland.manpowerPool, 4000);
});

test("operational requests: aliases resolve for owners and targets, and malformed input never throws", () => {
  const world = withAliases();
  // Owner "BOR" is Borland's code; allowedOwners names the canonical polity.
  const move = applyOperationalOrderRequests(world, [{ type: "order", owner: "BOR", unitId: "bor-inf-1", kind: "move", toLng: 26, toLat: 8 }], requestOptions());
  assert.equal(move.ok, true, JSON.stringify(move.refused));
  assert.equal(move.applied[0].owner, "Borland");
  assert.equal(pendingOf(move.world, "bor-inf-1").origin, "model");
  // War target "AL" resolves to Aland.
  const war = applyOperationalOrderRequests(world, [{ type: "war", owner: "Borlandia", target: "AL" }], requestOptions({ warOwners: ["Borland"] }));
  assert.equal(war.ok, true, JSON.stringify(war.refused));
  assert.deepEqual(war.world.wars[0].sideB, ["Aland"]);
  assert.equal(war.world.warOpenings[0].target, "Aland");

  // Malformed world: every request is refused with a reason, never a throw.
  for (const badWorld of [null, undefined, 42, "world", []]) {
    const result = applyOperationalOrderRequests(badWorld, [{ type: "order", unitId: "bor-inf-1", kind: "move", toLng: 26, toLat: 8 }]);
    assert.equal(result.ok, false);
    assert.equal(result.world, badWorld);
    assert.deepEqual(result.applied, []);
    assert.equal(result.refused.length, 1);
    assert.equal(result.refused[0].reason, "The world is not available.");
  }
  // Non-array requests: nothing applied, world returned unchanged.
  for (const badRequests of [null, undefined, "orders", 42, {}]) {
    const result = applyOperationalOrderRequests(baseWorld(), badRequests, requestOptions());
    assert.equal(result.ok, false);
    assert.deepEqual(result.applied, []);
    assert.deepEqual(result.refused, []);
  }
  const empty = applyOperationalOrderRequests(baseWorld(), [], requestOptions());
  assert.equal(empty.ok, false);
  assert.deepEqual(empty.applied, []);
  assert.deepEqual(empty.refused, []);

  // Junk request entries and unknown types.
  const w = baseWorld();
  const frozen = JSON.stringify(w);
  const junk = applyOperationalOrderRequests(w, [
    null, "order", 42,
    { type: "fortify", owner: "Borland" },
    { owner: "Borland" },
    { type: "order", owner: "Borland", unitId: "bor-inf-1", kind: "move", toLng: "abc", toLat: 8 },
    { type: "raise", owner: "Borland", cityId: "key-birch", echelon: "regiment" },
    { type: "war", owner: "Borland", target: "Atlantis" },
  ], requestOptions({ raiseOwners: ["Borland"], warOwners: ["Borland"] }));
  assert.equal(JSON.stringify(w), frozen, "input untouched");
  assert.equal(junk.ok, false);
  assert.equal(junk.applied.length, 0);
  assert.equal(junk.refused.length, 8);
  // War requests are considered first; the rest keep their request order.
  assert.equal(junk.refused[0].reason, 'Unknown country "Atlantis".');
  assert.equal(junk.refused[1].reason, "Request must be an object.");
  assert.equal(junk.refused[2].reason, "Request must be an object.");
  assert.equal(junk.refused[3].reason, "Request must be an object.");
  assert.equal(junk.refused[4].reason, 'Unknown request type "fortify".');
  assert.equal(junk.refused[5].reason, "This request has no type.");
  assert.match(junk.refused[6].reason, /not a place on the map/);
  assert.match(junk.refused[7].reason, /Choose a battalion, brigade or division/);
  assert.equal(junk.world, w, "nothing applied -> input world reference");

  // Mixed valid + invalid: valid requests apply, invalid ones are reported.
  const mixed = applyOperationalOrderRequests(baseWorld(), [
    { type: "order", owner: "Borland", unitId: "bor-inf-1", kind: "move", toLng: 26, toLat: 8 },
    { type: "war", owner: "Borland", target: "Nowhere" },
    { type: "order", owner: "Aland", unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 },
  ], requestOptions({ allowedOwners: ["Borland"] }));
  assert.equal(mixed.ok, true);
  assert.equal(mixed.applied.length, 1);
  assert.equal(mixed.refused.length, 2);
  assert.equal(pendingOf(mixed.world, "bor-inf-1").kind, "move");
  assert.equal(pendingOf(mixed.world, "ali-inf-1"), null);
});

test("operational requests: a request sequence applies in order and later orders for the same formation replace earlier AI ones", () => {
  const world = baseWorld();
  const requests = [
    { type: "order", owner: "Borland", unitId: "bor-inf-1", kind: "move", toLng: 26, toLat: 8 },
    { type: "order", owner: "Borland", unitId: "bor-inf-1", kind: "move", toLng: 28, toLat: 8 },
    { type: "order", owner: "Borland", unitId: "bor-inf-2", kind: "hold" },
  ];
  const result = applyOperationalOrderRequests(world, requests, requestOptions());
  assert.equal(result.ok, true);
  assert.equal(result.applied.length, 2, "the hold on an idle formation is refused");
  assert.equal(result.refused.length, 1);
  assert.equal(pendingOf(result.world, "bor-inf-1").toLng, 28, "the last request wins");
  assert.equal(result.world.pendingUnitOrders.length, 1);
  assert.equal(pendingOf(result.world, "bor-inf-1").origin, "model");

  // An attack and a war in the same request list: the war opens once.
  const combined = applyOperationalOrderRequests(baseWorld(), [
    { type: "war", owner: "Borland", target: "Aland" },
    { type: "order", owner: "Borland", unitId: "bor-inf-1", kind: "attack", targetId: "ali-inf-1" },
  ], requestOptions({ warOwners: ["Borland"] }));
  assert.equal(combined.ok, true, JSON.stringify(combined.refused));
  assert.equal(combined.applied.length, 2);
  assert.equal(combined.world.wars.length, 1);
  assert.equal(combined.world.warOpenings.length, 1);
  assert.equal(combined.world.warOpenings[0].cause, "declare");
  assert.equal(pendingOf(combined.world, "bor-inf-1").kind, "attack");
  assert.equal(pendingOf(combined.world, "bor-inf-1").origin, "model");

  // War declarations run first even when the attack line comes first: the
  // explicit WAR line opens the war once (cause declare) and the attack then
  // needs no second opening or extra war permission.
  const reversed = applyOperationalOrderRequests(baseWorld(), [
    { type: "order", owner: "Borland", unitId: "bor-inf-1", kind: "attack", targetId: "ali-inf-1" },
    { type: "war", owner: "Borland", target: "Aland" },
  ], requestOptions({ warOwners: ["Borland"] }));
  assert.equal(reversed.ok, true, JSON.stringify(reversed.refused));
  assert.equal(reversed.applied.length, 2);
  assert.equal(reversed.applied[0].type, "war", "the war entry is applied first");
  assert.equal(reversed.refused.length, 0, "no 'already at war' noise for the explicit WAR line");
  assert.equal(reversed.world.wars.length, 1);
  assert.equal(reversed.world.warOpenings.length, 1);
  assert.equal(reversed.world.warOpenings[0].cause, "declare");
  assert.equal(pendingOf(reversed.world, "bor-inf-1").kind, "attack");
});

// ===========================================================================
// 10. Receipt text
// ===========================================================================

test("planOutcomeForPrompt summarises applied and refused entries in one bounded text, and is safe on junk", () => {
  for (const junk of [null, undefined, "x", 42, []]) {
    assert.equal(planOutcomeForPrompt(junk), "");
  }
  assert.equal(planOutcomeForPrompt({}), "No strategic actions were in the plan.");
  assert.equal(planOutcomeForPrompt({ applied: [], refused: [], entries: [] }), "No strategic actions were in the plan.");

  const applied = applyStrategicPlan(baseWorld(), plan({
    troopOrders: [
      { unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 },
      { unitId: "bor-inf-1", kind: "move", toLng: 26, toLat: 8 },
    ],
    wars: [{ target: "Borland" }],
  }), aland());
  assert.equal(applied.ok, true);
  const text = planOutcomeForPrompt(applied);
  assert.match(text, /^2 applied, 1 refused\./);
  assert.match(text, /Applied: Declare war on Borland; Move 1st Alder Rifles to 6, 8\./);
  assert.match(text, /Refused: Move 1st Birch Guards to 26, 8 \(You can only order your own formations\.\)\./);
  assert.ok(text.length <= 1400);

  // A validate result (entries, no applied/refused arrays) summarises the same.
  const validation = validateStrategicPlan(baseWorld(), plan({
    troopOrders: [{ unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 }],
    construction: [{ type: "orderConstruction", tokenType: "factory", region: "reg-ali-2", capacity: 1, ic: 2 }],
  }), aland());
  const previewText = planOutcomeForPrompt(validation);
  assert.match(previewText, /^1 applied, 1 refused\./);
  assert.match(previewText, /Applied: Move 1st Alder Rifles to 6, 8\./);
  assert.match(previewText, /Refused: Build factory in reg-ali-2 \(capacity 1, 2 IC\/day\) \(Construction and industry orders are turned off for this plan\.\)\./);

  // Operational request results work too.
  const requests = applyOperationalOrderRequests(baseWorld(), [
    { type: "order", owner: "Borland", unitId: "bor-inf-1", kind: "move", toLng: 26, toLat: 8 },
    { type: "order", owner: "Aland", unitId: "ali-inf-1", kind: "move", toLng: 6, toLat: 8 },
  ], requestOptions());
  const requestText = planOutcomeForPrompt(requests);
  assert.match(requestText, /^1 applied, 1 refused\./);
  assert.match(requestText, /Applied: Move 1st Birch Guards to 26, 8\./);
  assert.match(requestText, /Refused: Move 1st Alder Rifles to 6, 8 \(Ordering Aland's formations is not allowed in this request\.\)\./);
});

// ===========================================================================
// 11. Human names: the bridge resolves unit / target / site names against the world
// ===========================================================================

test("plan orders resolve formation, target and site names against the world (and still prefer the player's own formation on a shared name)", () => {
  // Formation by name.
  const byName = applyStrategicPlan(baseWorld(), plan({ troopOrders: [{ unitId: "1st Alder Rifles", kind: "move", toLng: 6, toLat: 8 }] }), aland());
  assert.equal(byName.ok, true, JSON.stringify(byName.refused));
  assert.equal(byName.entries[0].label, "Move 1st Alder Rifles to 6, 8");
  assert.equal(pendingOf(byName.world, "ali-inf-1").origin, "ai-command");
  assert.equal(pendingOf(byName.world, "ali-inf-1").kind, "move");

  // A foreign formation named by name resolves to it, then fails the ownership check.
  const foreign = applyStrategicPlan(baseWorld(), plan({ troopOrders: [{ unitId: "1st Birch Guards", kind: "move", toLng: 26, toLat: 8 }] }), aland());
  assert.equal(foreign.ok, false);
  assert.match(foreign.refused[0].reason, /only order your own formations/);

  // Attack target by name -> canonical target id and the owner's war.
  const attack = applyStrategicPlan(baseWorld(), plan({ troopOrders: [{ unitId: "1st Alder Rifles", kind: "attack", targetId: "1st Birch Guards" }] }), aland());
  assert.equal(attack.ok, true, JSON.stringify(attack.refused));
  assert.equal(pendingOf(attack.world, "ali-inf-1").kind, "attack");
  assert.equal(pendingOf(attack.world, "ali-inf-1").targetUnitId, "bor-inf-1");
  assert.equal(attack.world.warOpenings.length, 1);
  assert.equal(attack.world.warOpenings[0].target, "Borland");
  assert.equal(attack.entries[0].label, "Attack 1st Birch Guards with 1st Alder Rifles");

  // Capture target by key settlement name -> canonical target id, war cause capture.
  const capture = applyStrategicPlan(baseWorld(), plan({ troopOrders: [{ unitId: "1st Alder Rifles", kind: "capture", targetId: "Birch" }] }), aland());
  assert.equal(capture.ok, true, JSON.stringify(capture.refused));
  const captureOrder = pendingOf(capture.world, "ali-inf-1");
  assert.equal(captureOrder.kind, "capture");
  assert.equal(captureOrder.targetId, "key-birch");
  assert.equal(captureOrder.targetOwner, "Borland");
  assert.equal(capture.world.warOpenings[0].cause, "capture");
  assert.equal(capture.entries[0].label, "Capture Birch with 1st Alder Rifles");

  // Reinforce by formation name -> canonical unit id, real cost.
  const reinforce = applyStrategicPlan(baseWorld(), plan({ raises: [{ kind: "reinforce", unitId: "Depleted Battalion" }] }), aland());
  assert.equal(reinforce.ok, true, JSON.stringify(reinforce.refused));
  assert.equal(unitOf(reinforce.world, "ali-weak-1").strength, 100);
  assert.equal(reinforce.world.supply.Aland.manpowerPool, 4400);
  assert.equal(reinforce.entries[0].label, "Reinforce Depleted Battalion");

  // A name shared by two formations: the player's own formation wins for the
  // ordered unit; a target with no owner hint is ambiguous and refused.
  const shared = baseWorld();
  shared.units = shared.units.map((unit) => {
    if (unit.id === "ali-inf-1") return { ...unit, name: "Shared Guards" };
    if (unit.id === "bor-inf-1") return { ...unit, name: "Shared Guards" };
    return unit;
  });
  const sharedOrder = applyStrategicPlan(shared, plan({ troopOrders: [{ unitId: "Shared Guards", kind: "move", toLng: 6, toLat: 8 }] }), aland());
  assert.equal(sharedOrder.ok, true, JSON.stringify(sharedOrder.refused));
  assert.equal(pendingOf(sharedOrder.world, "ali-inf-1").origin, "ai-command");
  const sharedTarget = applyStrategicPlan(shared, plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "attack", targetId: "Shared Guards" }] }), aland());
  assert.equal(sharedTarget.ok, false);
  assert.match(sharedTarget.refused[0].reason, /More than one formation is named "Shared Guards"; use its id\./);
  assert.equal(shared.wars.length, 0);

  // Two of the player's formations sharing a name: ambiguous, refused.
  const twins = baseWorld();
  twins.units = twins.units.map((unit) => (unit.id === "ali-armour-1" ? { ...unit, name: "1st Alder Rifles" } : unit));
  const twinOrder = applyStrategicPlan(twins, plan({ troopOrders: [{ unitId: "1st Alder Rifles", kind: "move", toLng: 6, toLat: 8 }] }), aland());
  assert.equal(twinOrder.ok, false);
  assert.match(twinOrder.refused[0].reason, /More than one formation is named "1st Alder Rifles"; use its id\./);
  // ... while the id still works.
  const byId = applyStrategicPlan(twins, plan({ troopOrders: [{ unitId: "ali-armour-1", kind: "move", toLng: 8, toLat: 8 }] }), aland());
  assert.equal(byId.ok, true, JSON.stringify(byId.refused));
  assert.equal(pendingOf(byId.world, "ali-armour-1").origin, "ai-command");

  // A capture target name matching both a key settlement and a capturable port: ambiguous.
  const namedSites = baseWorld();
  namedSites.markers = [{ id: "marker-birch-port", name: "Birch", kind: "port", ownerCode: "Borland", lng: 25.2, lat: 5.2, regionId: "reg-bor-1", status: "active" }];
  const ambiguousSite = applyStrategicPlan(namedSites, plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "capture", targetId: "Birch" }] }), aland());
  assert.equal(ambiguousSite.ok, false);
  assert.match(ambiguousSite.refused[0].reason, /More than one settlement or site is named "Birch"; use its id\./);
  assert.equal(namedSites.wars.length, 0);
  // The id is unambiguous.
  const bySiteId = applyStrategicPlan(namedSites, plan({ troopOrders: [{ unitId: "ali-inf-1", kind: "capture", targetId: "key-birch" }] }), aland());
  assert.equal(bySiteId.ok, true, JSON.stringify(bySiteId.refused));
  assert.equal(pendingOf(bySiteId.world, "ali-inf-1").targetId, "key-birch");
});

test("operational requests resolve human names for units, targets, sites and reinforcement formations, and refuse ambiguous names", () => {
  // Order a formation by its human name.
  const named = applyOperationalOrderRequests(baseWorld(), [{ type: "order", owner: "Borland", unitId: "1st Birch Guards", kind: "move", toLng: 26, toLat: 8, targetLabel: "North" }], requestOptions());
  assert.equal(named.ok, true, JSON.stringify(named.refused));
  assert.deepEqual(named.applied[0], { type: "order", owner: "Borland", unitId: "bor-inf-1", unitName: "1st Birch Guards", label: "Move 1st Birch Guards to North" });
  assert.equal(pendingOf(named.world, "bor-inf-1").origin, "model");

  // Attack by target name -> canonical target id, war opens.
  const attack = applyOperationalOrderRequests(baseWorld(), [{ type: "order", owner: "Borland", unitId: "1st Birch Guards", kind: "attack", targetId: "1st Alder Rifles" }], requestOptions({ warOwners: ["Borland"] }));
  assert.equal(attack.ok, true, JSON.stringify(attack.refused));
  assert.equal(pendingOf(attack.world, "bor-inf-1").targetUnitId, "ali-inf-1");
  assert.equal(attack.world.warOpenings[0].target, "Aland");

  // Capture by site name -> canonical site id, owner from the resolved site.
  const capture = applyOperationalOrderRequests(baseWorld(), [{ type: "order", owner: "Borland", unitId: "1st Birch Guards", kind: "capture", targetId: "Alder" }], requestOptions({ warOwners: ["Borland"] }));
  assert.equal(capture.ok, true, JSON.stringify(capture.refused));
  const captureOrder = pendingOf(capture.world, "bor-inf-1");
  assert.equal(captureOrder.kind, "capture");
  assert.equal(captureOrder.targetId, "key-alder");
  assert.equal(captureOrder.targetOwner, "Aland");
  assert.equal(capture.world.warOpenings[0].cause, "capture");
  // Without warOwners the named target is resolved first, so the "would open war" refusal is accurate.
  const captureRefused = applyOperationalOrderRequests(baseWorld(), [{ type: "order", owner: "Borland", unitId: "1st Birch Guards", kind: "capture", targetId: "Alder" }], requestOptions());
  assert.equal(captureRefused.ok, false);
  assert.match(captureRefused.refused[0].reason, /This capture would open war with Aland/);

  // Reinforce by formation name -> canonical unit id, real manpower cost.
  const reinforce = applyOperationalOrderRequests(baseWorld(), [{ type: "raise", owner: "Borland", unitId: "Depleted Birch Battalion" }], requestOptions({ raiseOwners: ["Borland"] }));
  assert.equal(reinforce.ok, true, JSON.stringify(reinforce.refused));
  assert.equal(reinforce.applied[0].unitId, "bor-weak-1");
  assert.equal(reinforce.applied[0].label, "Reinforce Depleted Birch Battalion");
  assert.equal(unitOf(reinforce.world, "bor-weak-1").strength, 100);
  assert.equal(reinforce.world.supply.Borland.manpowerPool, 2100);

  // Shared name: the request's owner picks the owner's own formation ...
  const shared = baseWorld();
  shared.units = shared.units.map((unit) => {
    if (unit.id === "ali-inf-1" || unit.id === "bor-inf-1") return { ...unit, name: "Shared Guards" };
    return unit;
  });
  const hinted = applyOperationalOrderRequests(shared, [{ type: "order", owner: "Borland", unitId: "Shared Guards", kind: "move", toLng: 26, toLat: 8 }], requestOptions());
  assert.equal(hinted.ok, true, JSON.stringify(hinted.refused));
  assert.equal(hinted.applied[0].unitId, "bor-inf-1");
  // ... and with no owner hint the shared name is ambiguous, refused, never guessed.
  const ambiguous = applyOperationalOrderRequests(shared, [{ type: "order", unitId: "Shared Guards", kind: "move", toLng: 26, toLat: 8 }], requestOptions({ allowedOwners: ["Borland", "Aland"] }));
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.world, shared);
  assert.match(ambiguous.refused[0].reason, /More than one formation is named "Shared Guards"; use its id\./);
  // An ambiguous attack target name is refused before any war can open.
  const ambiguousTarget = applyOperationalOrderRequests(shared, [{ type: "order", owner: "Borland", unitId: "bor-inf-1", kind: "attack", targetId: "Shared Guards" }], requestOptions({ warOwners: ["Borland"] }));
  assert.equal(ambiguousTarget.ok, false);
  assert.equal(ambiguousTarget.world, shared);
  assert.match(ambiguousTarget.refused[0].reason, /More than one formation is named "Shared Guards"; use its id\./);
  assert.equal(ambiguousTarget.world.wars.length, 0);
  // An ambiguous capture site name is likewise refused, not redirected.
  const namedSites = baseWorld();
  namedSites.markers = [{ id: "marker-alder-port", name: "Alder", kind: "port", ownerCode: "Aland", lng: 5.2, lat: 3.2, regionId: "reg-ali-1", status: "active" }];
  const ambiguousSite = applyOperationalOrderRequests(namedSites, [{ type: "order", owner: "Borland", unitId: "bor-inf-1", kind: "capture", targetId: "Alder" }], requestOptions({ warOwners: ["Borland"] }));
  assert.equal(ambiguousSite.ok, false);
  assert.equal(ambiguousSite.world, namedSites);
  assert.match(ambiguousSite.refused[0].reason, /More than one settlement or site is named "Alder"; use its id\./);
  assert.equal(namedSites.wars.length, 0);
});
