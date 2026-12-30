/*! Open Megalomania — fork engine: construction lines tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
import test from "node:test";
import assert from "node:assert/strict";
import { buildMapFacts } from "../map/mapFacts.js";
import { SYNTHETIC_WORLD, syntheticRegionsFeatureCollection } from "../map/syntheticMap.js";
import { normalizeEconomyDefinition, isNormalizedEconomyDefinition } from "./definitions.js";
import { createEconomyState, normalizeEconomyState } from "./state.js";
import { tickEconomy } from "./tick.js";
import { validateLedgerCommands, applyLedgerCommands, LEDGER_COMMAND_TYPES } from "./commands.js";
import { forecastEconomy, commitEconomyForecast } from "./forecast.js";
import { buildModernEconomyDefinition } from "./modernPreset.js";

const FACTS = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });

const RESOURCES = [
  { id: "metals", label: "Metals", unit: "t", category: "material" },
  { id: "rare_materials", label: "Rare materials", unit: "t", category: "material" },
  { id: "parts", label: "Parts", unit: "t", category: "part" },
  { id: "fuel", label: "Fuel", unit: "t", category: "energy" },
  { id: "electricity", label: "Electricity", unit: "MWh", category: "energy", storable: false },
];

const EQUIPMENT = [
  {
    id: "widget", label: "Widget", category: "general", issue: "1 unit", icDays: 100, manpower: 0,
    inputs: { metals: 1000 }, outputKind: "stockpile",
  },
];

const defaultTokenTypes = (patch = {}) => {
  const types = [
    {
      id: "office", label: "Office / City", role: "office", markerKind: "office district", priority: 60,
      buildCost: 0, buildTicks: 0,
      construction: { icDaysPerCapacity: 20, inputs: [{ resource: "parts", perCapacity: 1 }] },
    },
    {
      id: "factory", label: "Factory", role: "factory", markerKind: "factory", priority: 40,
      buildCost: 0, buildTicks: 0,
      construction: {
        icDaysPerCapacity: 1000,
        inputs: [{ resource: "metals", perCapacity: 100 }, { resource: "parts", perCapacity: 20 }],
      },
    },
    {
      id: "power", label: "Power Plant", role: "transform", markerKind: "power plant", output: "electricity",
      outputPerCapacity: 1000, inputs: [{ resource: "fuel", perCapacity: 20 }], laborPerCapacity: 150,
      priority: 100, buildCost: 0, buildTicks: 0,
      construction: { icDaysPerCapacity: 50, inputs: [{ resource: "metals", perCapacity: 5 }] },
    },
    {
      id: "metal_mine", label: "Metal Mine", role: "source", markerKind: "mine", output: "metals",
      outputPerCapacity: 5000, inputs: [{ resource: "electricity", perCapacity: 50 }], laborPerCapacity: 200,
      priority: 80, buildCost: 0, buildTicks: 0,
      construction: {
        icDaysPerCapacity: 20,
        inputs: [{ resource: "metals", perCapacity: 1 }],
        reservePerCapacity: 300000,
      },
    },
    {
      id: "works", label: "Workshop", role: "transform", markerKind: "workshop", output: "parts",
      outputPerCapacity: 10, inputs: [], laborPerCapacity: 10, priority: 50, buildCost: 0, buildTicks: 0,
    },
  ];
  return types.map((type) => ({ ...type, ...(patch[type.id] ?? {}) }));
};

const aland = (patch = {}) => ({
  polity: "Aland",
  population: 1000000,
  treasury: 1000000000,
  debt: 0,
  stocks: { metals: 100000, rare_materials: 5000, parts: 10000, fuel: 1000 },
  policies: { taxRate: 0.28, spendingPerCapita: 0 },
  ...patch,
});

const borland = (patch = {}) => ({
  polity: "Borland",
  population: 1000,
  treasury: 1000000000,
  debt: 0,
  stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 0 },
  policies: { taxRate: 0.2, spendingPerCapita: 0 },
  ...patch,
});

const clone = (value) => JSON.parse(JSON.stringify(value));

const rawModern = ({
  modern = {},
  resources = RESOURCES,
  equipment = EQUIPMENT,
  tokenTypes = defaultTokenTypes(),
  instances = [],
  polities = [aland()],
  fiscal = {},
  labor = { participation: 1 },
  tokens,
  ...rest
} = {}) => ({
  version: 1,
  id: "modern-construction-test-v1",
  label: "Modern construction test economy",
  mapFingerprint: FACTS.fingerprint,
  unit: { label: "Dollars", symbol: "$" },
  resources: clone(resources),
  sectors: [],
  regions: {},
  polities: clone(polities),
  demand: { perCapita: {} },
  labor,
  fiscal: {
    taxBasePerCapita: 1,
    defaultTaxRate: 0.2,
    defaultSpendingPerCapita: 0,
    maxDebtPerCapita: 0,
    monthlyInterestRate: 0,
    ...fiscal,
  },
  trade: { enabled: false, maxExportShare: 0, prices: {} },
  profiles: {},
  variables: [],
  tokens: tokens ?? { types: clone(tokenTypes), instances: clone(instances) },
  modern: modern === null ? null : { equipment: clone(equipment), ...clone(modern) },
  ...rest,
});

const build = (options = {}) => {
  const definition = normalizeEconomyDefinition(rawModern(options), { mapFacts: FACTS });
  const state = createEconomyState(definition, { startDate: "2030-01-01" });
  return { facts: FACTS, definition, state };
};

const dateAt = (tickNumber) => new Date(Date.UTC(2030, 0, 1 + 30 * tickNumber)).toISOString().slice(0, 10);

const run = (fixture, tickNumber, { commands = [], mode = "constrained", state = fixture.state } = {}) => tickEconomy({
  definition: fixture.definition,
  state,
  mapFacts: fixture.facts,
  mode,
  date: dateAt(tickNumber),
  commands,
});

const runTicks = (fixture, count, { commandsFor = () => [], mode = "constrained" } = {}) => {
  let state = fixture.state;
  const reports = [];
  const events = [];
  for (let index = 1; index <= count; index += 1) {
    const out = tickEconomy({
      definition: fixture.definition,
      state,
      mapFacts: fixture.facts,
      mode,
      date: dateAt(index),
      commands: commandsFor(index),
    });
    state = out.state;
    reports.push(out.report);
    events.push(...out.events);
  }
  return { state, reports, events, last: reports[reports.length - 1] };
};

// A worked modern polity with one 10 IC/day factory and ample materials/payroll.
const factoryFixture = (overrides = {}) => build({
  instances: [
    { id: "ali-factory", type: "factory", region: "reg-ali-2", capacity: 10 },
  ],
  ...overrides,
});

const orderFactory = (patch = {}) => ({
  type: "orderConstruction",
  polity: "Aland",
  tokenType: "factory",
  region: "reg-ali-1",
  capacity: 1,
  ic: 10,
  ...patch,
});

// ---------------------------------------------------------------------------
// 1. Recipe normalization
// ---------------------------------------------------------------------------

test("construction recipes normalize on token types, drop non-positive inputs, keep legacy types unchanged", () => {
  const tokenTypes = defaultTokenTypes({
    factory: {
      id: "factory", label: "Factory", role: "factory", markerKind: "factory", priority: 40,
      buildCost: 1234, buildTicks: 6,
      construction: {
        icDaysPerCapacity: 100,
        inputs: [
          { resource: "metals", perCapacity: 30000 },
          { resource: "rare_materials", perCapacity: 0 },
          { resource: "parts", perCapacity: -5 },
        ],
      },
    },
    metal_mine: {
      id: "metal_mine", label: "Metal Mine", role: "source", markerKind: "mine", output: "metals",
      outputPerCapacity: 5000, inputs: [], laborPerCapacity: 200, priority: 80, buildCost: 0, buildTicks: 0,
      construction: { icDaysPerCapacity: 600, inputs: [{ resource: "metals", perCapacity: 10000 }], reservePerCapacity: 300000 },
    },
    power: {
      id: "power", label: "Power Plant", role: "transform", markerKind: "power plant", output: "electricity",
      outputPerCapacity: 1000, inputs: [{ resource: "fuel", perCapacity: 20 }], laborPerCapacity: 150, priority: 100,
      buildCost: 0, buildTicks: 0,
      construction: { icDaysPerCapacity: 500, inputs: [{ resource: "metals", perCapacity: 20000 }], reservePerCapacity: "" },
    },
  });
  const normalized = normalizeEconomyDefinition(rawModern({ tokenTypes }), { mapFacts: FACTS });
  const byId = new Map(normalized.tokens.types.map((type) => [type.id, type]));

  assert.deepEqual(byId.get("factory").construction, {
    icDaysPerCapacity: 100,
    inputs: [{ resource: "metals", perCapacity: 30000 }],
  });
  assert.equal(byId.get("factory").buildCost, 1234, "legacy build fields stay for legacy commands");
  assert.equal(byId.get("factory").buildTicks, 6);
  assert.deepEqual(byId.get("metal_mine").construction, {
    icDaysPerCapacity: 600,
    inputs: [{ resource: "metals", perCapacity: 10000 }],
    reservePerCapacity: 300000,
  });
  assert.equal(Object.prototype.hasOwnProperty.call(byId.get("power").construction, "reservePerCapacity"), false);

  // Legacy token types without a recipe keep their exact normalized shape.
  const works = byId.get("works");
  assert.equal(Object.prototype.hasOwnProperty.call(works, "construction"), false);
  assert.equal(isNormalizedEconomyDefinition(normalized), true);
  assert.deepEqual(normalizeEconomyDefinition(normalized, { mapFacts: FACTS }), normalized, "idempotent");
  assert.deepEqual(normalizeEconomyDefinition(JSON.parse(JSON.stringify(normalized)), { mapFacts: FACTS }), normalized, "JSON round trip");
});

test("malformed construction recipes are load errors, never silent defaults", () => {
  const reject = (mutate, pattern) => {
    const draft = rawModern();
    mutate(draft);
    assert.throws(
      () => normalizeEconomyDefinition(draft, { mapFacts: FACTS }),
      (error) => error?.name === "EconomyDefinitionError" && pattern.test(error.message),
    );
  };
  const typeOf = (draft, id) => draft.tokens.types.find((type) => type.id === id);

  reject((draft) => { delete typeOf(draft, "factory").construction.icDaysPerCapacity; }, /construction\.icDaysPerCapacity/);
  reject((draft) => { typeOf(draft, "factory").construction.icDaysPerCapacity = 0; }, /icDaysPerCapacity must be greater than 0/);
  reject((draft) => { typeOf(draft, "factory").construction.icDaysPerCapacity = -5; }, /icDaysPerCapacity must be greater than 0/);
  reject((draft) => { typeOf(draft, "factory").construction.icDaysPerCapacity = "lots"; }, /icDaysPerCapacity must be a finite number/);
  reject((draft) => { typeOf(draft, "factory").construction = "cheap"; }, /construction must be an object/);
  reject((draft) => { typeOf(draft, "factory").construction.inputs = {}; }, /construction\.inputs must be an array/);
  reject((draft) => { typeOf(draft, "factory").construction.inputs = [{ resource: "unobtainium", perCapacity: 1 }]; }, /unknown input resource "unobtainium"/);
  reject((draft) => {
    typeOf(draft, "factory").construction.inputs = [
      { resource: "metals", perCapacity: 10 },
      { resource: "metals", perCapacity: 20 },
    ];
  }, /more than once/);
  reject((draft) => { typeOf(draft, "factory").construction.inputs = [{ resource: "metals", perCapacity: "x" }]; }, /perCapacity must be a finite number/);
  reject((draft) => { typeOf(draft, "factory").construction.reservePerCapacity = 10; }, /reservePerCapacity is only allowed on source/);
  reject((draft) => { typeOf(draft, "metal_mine").construction.reservePerCapacity = -1; }, /reservePerCapacity must be between/);

  // A non-source setting a reserve in raw preset data is rejected the same way.
  const raw = rawModern();
  raw.tokens.types.find((type) => type.id === "office").construction.reservePerCapacity = 100;
  assert.throws(() => normalizeEconomyDefinition(raw, { mapFacts: FACTS }), /only allowed on source/);
});

// ---------------------------------------------------------------------------
// 2. Commands: orderConstruction
// ---------------------------------------------------------------------------

test("orderConstruction validates and returns deterministic receipts; rejects bad types, polities, capacity, ic, regions and ids", () => {
  const fixture = factoryFixture({ polities: [aland(), borland()] });
  const { definition, state } = fixture;
  const validate = (commands, target = state) => validateLedgerCommands(commands, definition, { state: target, mapFacts: FACTS });

  assert.ok(LEDGER_COMMAND_TYPES.includes("orderConstruction"));
  assert.ok(LEDGER_COMMAND_TYPES.includes("setConstructionAllocation"));
  assert.ok(LEDGER_COMMAND_TYPES.includes("cancelConstruction"));

  const accepted = validate([
    orderFactory({ capacity: 2, ic: 5 }),
    orderFactory({ capacity: 1, ic: 0 }),
    { type: "orderConstruction", polity: "Aland", tokenType: "metal_mine", region: "reg-ali-2", capacity: 2, ic: 4, id: "iron-proj", tokenId: "iron-site" },
    { type: "orderConstruction", polity: "Aland", tokenType: "office", region: "reg-ali-3", capacity: 1, ic: 2, id: "office-proj", tokenId: "office-site", label: "Capital" },
  ]);
  assert.deepEqual(accepted.rejected, []);
  assert.deepEqual(accepted.commands, [
    {
      type: "orderConstruction", polity: "Aland", id: "build-factory-1", tokenId: "site-factory-1",
      tokenType: "factory", region: "reg-ali-1", capacity: 2, ic: 5,
    },
    {
      type: "orderConstruction", polity: "Aland", id: "build-factory-2", tokenId: "site-factory-2",
      tokenType: "factory", region: "reg-ali-1", capacity: 1, ic: 0,
    },
    {
      type: "orderConstruction", polity: "Aland", id: "iron-proj", tokenId: "iron-site",
      tokenType: "metal_mine", region: "reg-ali-2", capacity: 2, ic: 4,
    },
    {
      type: "orderConstruction", polity: "Aland", id: "office-proj", tokenId: "office-site",
      tokenType: "office", region: "reg-ali-3", capacity: 1, ic: 2, label: "Capital",
    },
  ]);

  const reject = (command, pattern) => {
    const out = validate([command]);
    assert.equal(out.commands.length, 0, `expected rejection for ${JSON.stringify(command)}`);
    assert.equal(out.rejected.length, 1);
    assert.match(out.rejected[0].reason, pattern);
    assert.deepEqual(Object.keys(out.rejected[0]).sort(), ["index", "reason", "type"]);
  };
  reject(orderFactory({ polity: "Nowhere" }), /unknown polity "Nowhere"/);
  reject(orderFactory({ tokenType: "nope" }), /unknown token type "nope"/);
  reject(orderFactory({ tokenType: "works" }), /no construction recipe/);
  reject(orderFactory({ capacity: 0 }), /capacity must be a positive finite number/);
  reject(orderFactory({ capacity: -2 }), /capacity must be a positive finite number/);
  reject(orderFactory({ capacity: "many" }), /capacity must be a positive finite number/);
  reject(orderFactory({ capacity: undefined }), /capacity must be a positive finite number/);
  reject(orderFactory({ ic: -1 }), /ic must be a non-negative finite number/);
  reject(orderFactory({ ic: "x" }), /ic must be a non-negative finite number/);
  reject(orderFactory({ ic: undefined }), /ic must be a non-negative finite number/);
  reject(orderFactory({ ic: true }), /ic must be a non-negative finite number/);
  reject(orderFactory({ region: "" }), /region must not be empty/);
  reject(orderFactory({ region: "reg-nowhere" }), /unknown region "reg-nowhere"/);
  reject(orderFactory({ region: "reg-sea-1" }), /water, not land/);
  reject(orderFactory({ region: "reg-bor-1" }), /not owned by "Aland"/);
  reject(orderFactory({ id: "bad id!" }), /construction id must start with a letter/);
  reject(orderFactory({ tokenId: "bad id!" }), /token id must start with a letter/);
  reject(orderFactory({ tokenId: "ali-factory" }), /token id "ali-factory" already exists/);

  // Duplicate ids inside one batch (project id and token id).
  const dupProject = validate([orderFactory(), orderFactory({ id: "build-factory-1" })]);
  assert.equal(dupProject.commands.length, 1);
  assert.match(dupProject.rejected[0].reason, /construction "build-factory-1" already exists/);
  const dupToken = validate([orderFactory(), orderFactory({ tokenId: "site-factory-1" })]);
  assert.equal(dupToken.commands.length, 1);
  assert.match(dupToken.rejected[0].reason, /token id "site-factory-1" already exists/);

  // Without MapFacts only the non-empty region rule applies; with MapFacts the
  // region must exist, be land and belong to the polity.
  const noFacts = validateLedgerCommands([orderFactory({ region: "anywhere-1" })], definition, { state });
  assert.equal(noFacts.commands.length, 1);
  assert.equal(noFacts.commands[0].region, "anywhere-1");

  // Legacy definitions and missing state reject construction commands.
  const legacy = clone(definition);
  delete legacy.modern;
  const legacyOut = validateLedgerCommands([orderFactory()], legacy, { state, mapFacts: FACTS });
  assert.match(legacyOut.rejected[0].reason, /needs a modern economy definition/);
  const noState = validateLedgerCommands([orderFactory()], definition, { mapFacts: FACTS });
  assert.match(noState.rejected[0].reason, /construction commands need ledger state/);
});

// ---------------------------------------------------------------------------
// 3. Commands: setConstructionAllocation / cancelConstruction
// ---------------------------------------------------------------------------

test("setConstructionAllocation updates ic without resetting progress, pauses at 0, and cancel removes with no refund", () => {
  const fixture = factoryFixture();
  const first = run(fixture, 1, { commands: [orderFactory()] });
  let project = first.state.modern.constructions["build-factory-1"];
  assert.ok(project, "orderConstruction created the deterministic project");
  assert.equal(project.tokenType, "factory");
  assert.equal(project.tokenId, "site-factory-1");
  assert.equal(project.region, "reg-ali-1");
  assert.equal(project.capacity, 1);
  assert.equal(project.label, "Factory");
  assert.equal(project.icAllocated, 10);
  assert.equal(project.progressICDays, 150, "new project works on the tick it is ordered");
  assert.equal(project.efficiency, 0.58);
  assert.equal(project.status, "active");
  assert.deepEqual(project.last, {
    workICDays: 150, inputs: { metals: 15, parts: 3 }, workers: 500, payroll: 458333.33,
  });
  assert.equal(Object.prototype.hasOwnProperty.call(project, "reserve"), false, "non-sources carry no reserve");
  assert.equal(first.state.polities.Aland.stocks.metals, 100000 - 15);
  assert.equal(first.state.polities.Aland.stocks.parts, 10000 - 3);

  // Allocation 0 pauses without touching progress, efficiency or stocks.
  const paused = run(fixture, 2, {
    state: first.state,
    commands: [{ type: "setConstructionAllocation", polity: "Aland", id: "build-factory-1", ic: 0 }],
  });
  project = paused.state.modern.constructions["build-factory-1"];
  assert.equal(project.icAllocated, 0);
  assert.equal(project.status, "paused");
  assert.equal(project.progressICDays, 150);
  assert.equal(project.efficiency, 0.58);
  assert.deepEqual(project.last, { workICDays: 0, inputs: { metals: 0, parts: 0 }, workers: 0, payroll: 0 });
  assert.equal(paused.state.polities.Aland.stocks.metals, 100000 - 15);
  assert.equal(paused.state.polities.Aland.stocks.parts, 10000 - 3);

  // Resume: progress and efficiency continue from where they were.
  const resumed = run(fixture, 3, {
    state: paused.state,
    commands: [{ type: "setConstructionAllocation", polity: "Aland", id: "build-factory-1", ic: 10 }],
  });
  project = resumed.state.modern.constructions["build-factory-1"];
  assert.equal(project.icAllocated, 10);
  assert.equal(project.status, "active");
  assert.equal(project.progressICDays, 150 + 174, "10 IC/day x 0.58 x 30 = 174 IC-days");
  assert.equal(project.efficiency, 0.66);

  // Cancel: the project disappears and spent materials are not refunded.
  const stocksBefore = clone(resumed.state.polities.Aland.stocks);
  const treasuryBefore = resumed.state.polities.Aland.treasury;
  const cancelled = run(fixture, 4, {
    state: resumed.state,
    commands: [{ type: "cancelConstruction", polity: "Aland", id: "build-factory-1" }],
  });
  assert.equal(cancelled.state.modern.constructions["build-factory-1"], undefined);
  assert.deepEqual(cancelled.state.modern.constructions, {});
  assert.equal(cancelled.state.tokens["site-factory-1"], undefined, "cancelling never creates the token");
  assert.deepEqual(cancelled.state.polities.Aland.stocks, stocksBefore, "no material refund");
  assert.equal(cancelled.state.polities.Aland.treasury, treasuryBefore, "no money refund or charge");
  assert.deepEqual(cancelled.report.rejectedCommands, []);
});

test("set/cancel reject unknown projects, wrong owners and bad ic; batch shadows follow order", () => {
  const fixture = factoryFixture({ polities: [aland(), borland()] });
  const { definition, state: initial } = fixture;
  const first = run(fixture, 1, { commands: [orderFactory()] });
  const state = first.state;
  const validate = (commands, target = state) => validateLedgerCommands(commands, definition, { state: target, mapFacts: FACTS });

  const set = validate([{ type: "setConstructionAllocation", polity: "Aland", id: "build-factory-1", ic: 3 }]);
  assert.deepEqual(set.rejected, []);
  assert.deepEqual(set.commands, [{ type: "setConstructionAllocation", polity: "Aland", id: "build-factory-1", ic: 3 }]);
  const cancel = validate([{ type: "cancelConstruction", polity: "Aland", id: "build-factory-1" }]);
  assert.deepEqual(cancel.commands, [{ type: "cancelConstruction", polity: "Aland", id: "build-factory-1" }]);

  const reject = (command, pattern) => {
    const out = validate([command]);
    assert.equal(out.commands.length, 0);
    assert.equal(out.rejected.length, 1);
    assert.match(out.rejected[0].reason, pattern);
    assert.deepEqual(Object.keys(out.rejected[0]).sort(), ["index", "reason", "type"]);
  };
  reject({ type: "setConstructionAllocation", polity: "Aland", id: "nope", ic: 1 }, /unknown construction "nope"/);
  reject({ type: "setConstructionAllocation", polity: "Aland", id: "", ic: 1 }, /unknown construction "\(empty\)"/);
  reject({ type: "setConstructionAllocation", polity: "Borland", id: "build-factory-1", ic: 1 }, /not owned by "Borland"/);
  reject({ type: "setConstructionAllocation", polity: "Aland", id: "build-factory-1", ic: -1 }, /ic must be a non-negative finite number/);
  reject({ type: "setConstructionAllocation", polity: "Aland", id: "build-factory-1", ic: NaN }, /ic must be a non-negative finite number/);
  reject({ type: "setConstructionAllocation", polity: "Aland", id: "build-factory-1" }, /ic must be a non-negative finite number/);
  reject({ type: "cancelConstruction", polity: "Aland", id: "nope" }, /unknown construction "nope"/);
  reject({ type: "cancelConstruction", polity: "Borland", id: "build-factory-1" }, /not owned by "Borland"/);

  // Order + set + cancel in one batch: apply follows command order.
  const batch = validate(
    [
      { type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-ali-1", capacity: 1, ic: 1, id: "p2", tokenId: "site-p2" },
      { type: "setConstructionAllocation", polity: "Aland", id: "p2", ic: 4 },
      { type: "cancelConstruction", polity: "Aland", id: "p2" },
      { type: "setConstructionAllocation", polity: "Aland", id: "p2", ic: 5 },
    ],
    initial,
  );
  assert.equal(batch.commands.length, 3);
  assert.equal(batch.rejected.length, 1);
  assert.equal(batch.rejected[0].index, 3);
  assert.match(batch.rejected[0].reason, /unknown construction "p2"/);
  const next = clone(initial);
  applyLedgerCommands(next, batch.commands, { definition });
  assert.equal(next.modern.constructions.p2, undefined, "batch cancel removed the project before it could be saved");
  assert.equal(next.tokens["site-p2"], undefined);

  // Cancel in a batch shadows the saved project for later commands in the batch.
  const cancelThenSet = validate(
    [
      { type: "cancelConstruction", polity: "Aland", id: "build-factory-1" },
      { type: "setConstructionAllocation", polity: "Aland", id: "build-factory-1", ic: 5 },
    ],
    state,
  );
  assert.equal(cancelThenSet.commands.length, 1);
  assert.match(cancelThenSet.rejected[0].reason, /unknown construction "build-factory-1"/);
});

// ---------------------------------------------------------------------------
// 4. Pending orders: merged, applied once, cleared
// ---------------------------------------------------------------------------

test("pending orders apply once at the start of the next tick, ahead of explicit commands, then clear", () => {
  const fixture = factoryFixture();
  fixture.state.modern.pendingOrders = [
    { type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-ali-1", capacity: 1, ic: 10 },
    { type: "orderConstruction", polity: "Aland", tokenType: "works", region: "reg-ali-1", capacity: 1, ic: 10 },
    { type: "orderConstruction", polity: "Aland", tokenType: "power", region: "reg-ali-1", capacity: 1, ic: 0 },
  ];
  const first = run(fixture, 1, {
    commands: [
      { type: "orderConstruction", polity: "Aland", tokenType: "office", region: "reg-ali-2", capacity: 2, ic: 0 },
    ],
  });
  assert.deepEqual(first.state.modern.pendingOrders, [], "the applied queue is cleared in the resulting state");
  assert.deepEqual(
    Object.keys(first.state.modern.constructions).sort(),
    ["build-factory-1", "build-office-1", "build-power-1"],
  );
  assert.equal(first.state.modern.constructions["build-factory-1"].tokenId, "site-factory-1");
  assert.equal(first.state.modern.constructions["build-power-1"].tokenId, "site-power-1");
  assert.equal(first.state.modern.constructions["build-office-1"].tokenId, "site-office-1");
  assert.equal(first.state.modern.constructions["build-factory-1"].progressICDays, 150, "the pending factory order worked this tick");
  assert.equal(first.state.modern.constructions["build-power-1"].status, "paused", "zero ic orders start paused");
  assert.equal(first.state.modern.constructions["build-office-1"].status, "paused");

  // The rejected pending order (index 1 in the merged list) produced a receipt
  // and a command_rejected bottleneck on its polity.
  assert.deepEqual(first.report.rejectedCommands.map((entry) => ({ index: entry.index, type: entry.type })), [
    { index: 1, type: "orderConstruction" },
  ]);
  assert.match(first.report.rejectedCommands[0].reason, /no construction recipe/);
  const rejected = first.state.polities.Aland.bottlenecks.find((entry) => entry.code === "command_rejected");
  assert.ok(rejected);
  assert.match(rejected.message, /Order rejected: token type "works" has no construction recipe/);
  assert.ok(first.events.some((event) => event.code === "command_rejected" && event.title === "Ledger order rejected"));

  // A second tick applies nothing new: same project set, progress continues.
  const second = run(fixture, 2, { state: first.state });
  assert.deepEqual(
    Object.keys(second.state.modern.constructions).sort(),
    ["build-factory-1", "build-office-1", "build-power-1"],
  );
  assert.equal(second.state.modern.constructions["build-factory-1"].progressICDays, 150 + 174);
  assert.equal(Object.keys(second.state.tokens).filter((id) => id.startsWith("site-")).length, 0);
});

// ---------------------------------------------------------------------------
// 5. Shared factory pool
// ---------------------------------------------------------------------------

test("production lines and construction share the factory pool proportionally; factory_capacity covers both", () => {
  const fixture = factoryFixture();
  const out = run(fixture, 1, {
    commands: [
      { type: "setLine", polity: "Aland", product: "widget", ic: 10 },
      orderFactory({ ic: 10 }),
    ],
  });
  const row = out.state.modern.polities.Aland;
  const line = out.state.modern.lines["line-widget-1"];
  const project = out.state.modern.constructions["build-factory-1"];

  // 20 IC/day requested against 10 IC/day of factories: each takes half.
  assert.equal(row.factory.capacityIC, 10);
  assert.equal(row.factory.allocatedIC, 20, "allocatedIC includes production and construction");
  assert.equal(row.factory.usedIC, 10);
  assert.equal(row.factory.workers, 500);
  assert.equal(row.costCentreWorkers, 500);
  assert.equal(row.payroll, 458333.33);

  assert.equal(line.last.workICDays, 5 * 0.5 * 30, "5 IC/day x 0.5 efficiency x 30 days = 75");
  assert.equal(project.last.workICDays, 75);
  assert.equal(project.progressICDays, 75);
  // Staff shares sum to the factory pool: 250 + 250 workers.
  assert.equal(line.last.workers, 250);
  assert.equal(project.last.workers, 250);
  assert.equal(line.last.payroll, 229166.67);
  assert.equal(project.last.payroll, 229166.67);
  // Production lines execute first: the line consumes its metals before the project.
  assert.equal(line.last.inputs.metals, 750, "75 IC-days x 1000/100 metals per IC-day");
  assert.deepEqual(project.last.inputs, { metals: 7.5, parts: 1.5 });
  assert.equal(out.state.polities.Aland.stocks.metals, 100000 - 750 - 7.5);
  assert.equal(out.state.polities.Aland.stocks.parts, 10000 - 1.5);
  assert.equal(out.state.polities.Aland.flows.consumed.metals, 757.5);

  const capacity = out.state.polities.Aland.bottlenecks.find((entry) => entry.code === "factory_capacity");
  assert.ok(capacity);
  assert.equal(capacity.amount, 10, "20 requested - 10 capacity");
  assert.match(capacity.message, /production lines and construction asked for 10 IC\/day more than the 10 IC\/day factories provide/);
  assert.equal(Object.prototype.hasOwnProperty.call(capacity, "construction"), false, "factory_capacity is polity-level");
});

// ---------------------------------------------------------------------------
// 6. Material-limited work and shortage
// ---------------------------------------------------------------------------

test("construction materials limit work, record construction_shortage and pause when exhausted", () => {
  const tokenTypes = defaultTokenTypes({
    factory: {
      id: "factory", label: "Factory", role: "factory", markerKind: "factory", priority: 40, buildCost: 0, buildTicks: 0,
      construction: {
        icDaysPerCapacity: 100,
        inputs: [{ resource: "metals", perCapacity: 10 }, { resource: "parts", perCapacity: 2 }],
      },
    },
  });
  const fixture = factoryFixture({
    tokenTypes,
    polities: [aland({ stocks: { metals: 5, rare_materials: 0, parts: 100, fuel: 0 } })],
  });
  const first = run(fixture, 1, { commands: [orderFactory()] });
  let project = first.state.modern.constructions["build-factory-1"];
  // Potential = 10 x 0.5 x 30 = 150, capped at remaining 100 IC-days.
  // Metals 5 at 10/100 = 0.1 per IC-day -> at most 50 IC-days.
  assert.equal(project.last.workICDays, 50);
  assert.deepEqual(project.last.inputs, { metals: 5, parts: 1 });
  assert.equal(project.progressICDays, 50);
  assert.equal(project.efficiency, 0.58, "partial work still ramps efficiency");
  assert.equal(project.status, "active");
  assert.equal(first.state.polities.Aland.stocks.metals, 0);
  assert.equal(first.state.polities.Aland.stocks.parts, 99);
  assert.equal(first.state.polities.Aland.flows.consumed.metals, 5);
  assert.equal(first.state.polities.Aland.flows.consumed.parts, 1);
  assert.equal(first.state.polities.Aland.flows.fiscal.actualSpending, 458333.33, "construction workers are paid via the factory pool");

  const shortage = first.state.polities.Aland.bottlenecks.find((entry) => entry.code === "construction_shortage");
  assert.deepEqual(
    { code: shortage.code, polity: shortage.polity, construction: shortage.construction, resource: shortage.resource, amount: shortage.amount },
    { code: "construction_shortage", polity: "Aland", construction: "build-factory-1", resource: "metals", amount: 50 },
  );
  assert.match(shortage.message, /construction build-factory-1 lost 50 IC-days for want of Metals/);
  const event = first.events.find((entry) => entry.code === "construction_shortage");
  assert.ok(event, "construction_shortage event is emitted");
  assert.equal(event.title, "Ledger construction limit");
  assert.equal(event.construction, "build-factory-1");
  assert.equal(event.resource, "metals");

  // The construction field survives state normalization (forecast/commit/reload seam).
  const saved = normalizeEconomyState(JSON.parse(JSON.stringify(first.state)), fixture.definition);
  assert.equal(saved.polities.Aland.bottlenecks[0].construction, "build-factory-1");

  // Next tick: metals are exhausted, so the project pauses with zero work and
  // keeps its progress and efficiency; staff are still the factory share.
  const second = run(fixture, 2, { state: first.state });
  project = second.state.modern.constructions["build-factory-1"];
  assert.equal(project.last.workICDays, 0);
  assert.deepEqual(project.last.inputs, { metals: 0, parts: 0 });
  assert.equal(project.progressICDays, 50);
  assert.equal(project.efficiency, 0.58, "paused project keeps efficiency");
  assert.equal(project.status, "paused");
  assert.equal(project.last.workers, 500, "the factory share is staffed while allocated");
  assert.equal(second.state.polities.Aland.stocks.metals, 0);
  assert.equal(second.state.polities.Aland.stocks.parts, 99);
  const secondShortage = second.state.polities.Aland.bottlenecks.find((entry) => entry.code === "construction_shortage");
  assert.equal(secondShortage.amount, 50, "remaining 50 IC-days of potential work lost");
  assert.equal(secondShortage.resource, "metals");
});

// ---------------------------------------------------------------------------
// 7. Efficiency ramp
// ---------------------------------------------------------------------------

test("construction efficiency starts at efficiencyStart, ramps on active ticks, and holds while paused", () => {
  const tokenTypes = defaultTokenTypes({
    factory: {
      id: "factory", label: "Factory", role: "factory", markerKind: "factory", priority: 40, buildCost: 0, buildTicks: 0,
      construction: { icDaysPerCapacity: 10000, inputs: [] },
    },
  });
  const fixture = factoryFixture({ tokenTypes });
  const first = run(fixture, 1, { commands: [orderFactory()] });
  let project = first.state.modern.constructions["build-factory-1"];
  assert.equal(project.efficiency, 0.58, "0.5 start + 0.08 gain after the first active tick");
  assert.equal(project.progressICDays, 150);
  assert.equal(project.status, "active");

  const second = run(fixture, 2, { state: first.state });
  project = second.state.modern.constructions["build-factory-1"];
  assert.equal(project.progressICDays, 150 + 174, "10 x 0.58 x 30 = 174");
  assert.equal(project.efficiency, 0.66);

  const pausedOut = run(fixture, 3, {
    state: second.state,
    commands: [{ type: "setConstructionAllocation", polity: "Aland", id: "build-factory-1", ic: 0 }],
  });
  project = pausedOut.state.modern.constructions["build-factory-1"];
  assert.equal(project.efficiency, 0.66, "paused ticks do not ramp");
  assert.equal(project.progressICDays, 324);
  assert.equal(project.status, "paused");

  const resumed = run(fixture, 4, {
    state: pausedOut.state,
    commands: [{ type: "setConstructionAllocation", polity: "Aland", id: "build-factory-1", ic: 10 }],
  });
  project = resumed.state.modern.constructions["build-factory-1"];
  assert.equal(project.progressICDays, 324 + 198, "10 x 0.66 x 30 = 198");
  assert.equal(project.efficiency, 0.74);
  assert.equal(project.status, "active");

  // An order queued with ic 0 starts paused at efficiencyStart and does no work.
  const idle = factoryFixture({ tokenTypes });
  const idleOut = run(idle, 1, { commands: [orderFactory({ ic: 0 })] });
  const idleProject = idleOut.state.modern.constructions["build-factory-1"];
  assert.equal(idleProject.status, "paused");
  assert.equal(idleProject.efficiency, 0.5);
  assert.equal(idleProject.progressICDays, 0);
  assert.deepEqual(idleProject.last, { workICDays: 0, inputs: {}, workers: 0, payroll: 0 });
});

// ---------------------------------------------------------------------------
// 8. Completion
// ---------------------------------------------------------------------------

test("completion creates a source token that follows the land, with derived reserve, label, region, capacity and tokenId", () => {
  const tokenTypes = defaultTokenTypes({
    metal_mine: {
      id: "metal_mine", label: "Metal Mine", role: "source", markerKind: "mine", output: "metals",
      outputPerCapacity: 5000, inputs: [], laborPerCapacity: 200, priority: 80, buildCost: 0, buildTicks: 0,
      construction: {
        icDaysPerCapacity: 10,
        inputs: [{ resource: "metals", perCapacity: 1 }],
        reservePerCapacity: 300000,
      },
    },
  });
  const fixture = factoryFixture({ tokenTypes });
  const first = run(fixture, 1, {
    commands: [{
      type: "orderConstruction", polity: "Aland", tokenType: "metal_mine", region: "reg-ali-2",
      capacity: 2, ic: 10, label: "Iron Mine", id: "proj-iron", tokenId: "iron-site",
    }],
  });
  // Target = 10 x 2 = 20 IC-days; potential 10 x 0.5 x 30 = 150, capped at 20.
  assert.deepEqual(first.state.modern.constructions, {}, "completed project is removed");
  const token = first.state.tokens["iron-site"];
  assert.ok(token, "completed token exists at the ordered tokenId");
  assert.equal(token.owner, "", "source tokens follow the land they sit on");
  assert.equal(token.explicitOwner, false);
  assert.equal(token.type, "metal_mine");
  assert.equal(token.label, "Iron Mine");
  assert.equal(token.region, "reg-ali-2");
  assert.equal(token.capacity, 2);
  assert.equal(token.reserve, 600000, "capacity x reservePerCapacity");
  assert.deepEqual(token.links, []);
  assert.equal(token.construction, null);
  assert.deepEqual(token.variables, {});
  assert.deepEqual(token.flows, {
    capacity: 0, capacityUsed: 0, output: 0, inputs: {}, laborUsed: 0,
    lostToLabor: 0, lostToInputs: {}, lostToReserve: 0,
  });
  assert.equal(first.state.polities.Aland.flows.output.metals, 0, "no production on the completion tick");
  assert.equal(first.state.tokens["ali-factory"].flows.capacityUsed, 10, "the existing factory supplied the construction IC-days");
  assert.equal(first.state.polities.Aland.stocks.metals, 100000 - 2, "20 IC-days x 1/10 metals = 2 t");

  // The completed token produces from the following tick and depletes its reserve.
  const second = run(fixture, 2, { state: first.state });
  const producing = second.state.tokens["iron-site"];
  assert.equal(producing.flows.capacityUsed, 2);
  assert.equal(producing.flows.output, 10000, "2 capacity x 5000 per capacity");
  assert.equal(producing.flows.laborUsed, 400, "2 x 200 workers");
  assert.equal(producing.reserve, 590000);
  assert.equal(second.state.polities.Aland.flows.output.metals, 10000);
  assert.equal(second.state.modern.polities.Aland.costCentreWorkers, 400);
});

test("completion creates a building token owned by the builder; the new factory adds pool capacity next tick", () => {
  const tokenTypes = defaultTokenTypes({
    factory: {
      id: "factory", label: "Factory", role: "factory", markerKind: "factory", priority: 40, buildCost: 0, buildTicks: 0,
      construction: { icDaysPerCapacity: 10, inputs: [{ resource: "metals", perCapacity: 1 }] },
    },
  });
  const fixture = factoryFixture({ tokenTypes });
  const first = run(fixture, 1, {
    commands: [{
      type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-ali-1",
      capacity: 1, ic: 10, label: "Truck Works", id: "proj-factory", tokenId: "truck-works",
    }],
  });
  assert.deepEqual(first.state.modern.constructions, {});
  const token = first.state.tokens["truck-works"];
  assert.ok(token);
  assert.equal(token.owner, "Aland", "buildings stay with the polity that built them");
  assert.equal(token.explicitOwner, true);
  assert.equal(token.type, "factory");
  assert.equal(token.label, "Truck Works");
  assert.equal(token.region, "reg-ali-1");
  assert.equal(token.capacity, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(token, "reserve"), false, "non-sources never get a reserve");
  assert.deepEqual(token.links, []);
  assert.equal(token.construction, null);
  assert.deepEqual(token.variables, {});
  assert.equal(first.state.polities.Aland.stocks.metals, 100000 - 1, "10 IC-days x 1/10 metals = 1 t");
  assert.equal(first.state.modern.polities.Aland.factory.capacityIC, 10, "the new factory is not counted on its completion tick");

  const second = run(fixture, 2, {
    state: first.state,
    commands: [{ type: "setLine", polity: "Aland", product: "widget", ic: 2 }],
  });
  const row = second.state.modern.polities.Aland;
  assert.equal(row.factory.capacityIC, 11, "10 existing + 1 completed factory");
  assert.equal(row.factory.allocatedIC, 2);
  assert.equal(row.factory.usedIC, 2);
  assert.equal(row.factory.workers, 100);
  assert.equal(second.state.modern.lines["line-widget-1"].last.workICDays, 30, "2 IC/day x 0.5 x 30");
});

// ---------------------------------------------------------------------------
// 9. State normalization, forecast/commit/replay
// ---------------------------------------------------------------------------

test("normalizeModernState round-trips projects and pending orders, clamps numbers and drops malformed projects", () => {
  const fixture = factoryFixture();
  const first = run(fixture, 1, { commands: [orderFactory()] });
  const raw = JSON.parse(JSON.stringify(first.state));
  const valid = raw.modern.constructions["build-factory-1"];
  assert.ok(valid);

  // Malformed projects that must be dropped.
  raw.modern.constructions["bad id!"] = { ...valid, tokenId: "site-bad-1" };
  raw.modern.constructions["ghost-polity"] = { ...valid, polity: "Nowhere", tokenId: "site-ghost-1" };
  raw.modern.constructions["ghost-type"] = { ...valid, tokenType: "nope", tokenId: "site-ghost-2" };
  raw.modern.constructions["not-buildable"] = { ...valid, tokenType: "works", tokenId: "site-ghost-3" };
  raw.modern.constructions["zero-cap"] = { ...valid, capacity: 0, tokenId: "site-ghost-4" };
  raw.modern.constructions["empty-region"] = { ...valid, region: "", tokenId: "site-ghost-5" };
  raw.modern.constructions["bad-token"] = { ...valid, tokenId: "bad id!" };
  raw.modern.constructions["dup-token"] = { ...valid, tokenId: valid.tokenId };
  raw.modern.constructions["token-collision"] = { ...valid, tokenId: "ali-factory" };

  // A project whose numbers are out of range gets clamped; `last.inputs` is
  // keyed by the recipe resources only and non-sources never keep a reserve.
  raw.modern.constructions["clamp-me"] = {
    id: "clamp-me", polity: "Aland", tokenType: "factory", tokenId: "site-clamp-1", region: "reg-ali-1",
    capacity: 1, label: "", icAllocated: -50, progressICDays: 99999, efficiency: 9, status: "weird",
    reserve: 12345,
    last: { workICDays: -4, inputs: { metals: -2, unknown: 50, parts: 3 }, workers: -5, payroll: -10 },
  };
  // Source projects keep/derive their reserve.
  raw.modern.constructions["source-proj"] = {
    id: "source-proj", polity: "Aland", tokenType: "metal_mine", tokenId: "site-source-9", region: "reg-ali-1",
    capacity: 2, reserve: 999, icAllocated: 0, efficiency: 0.5, status: "paused", progressICDays: 0, last: {},
  };
  raw.modern.constructions["source-derived"] = {
    id: "source-derived", polity: "Aland", tokenType: "metal_mine", tokenId: "site-source-10", region: "reg-ali-1",
    capacity: 2, icAllocated: 0, efficiency: 0.5, status: "paused", progressICDays: 0, last: {},
  };
  const pending = Array.from({ length: 40 }, (_, index) => ({
    type: "orderConstruction", polity: "Aland", tokenType: "office", region: "reg-ali-1",
    capacity: 1, ic: index,
  }));
  raw.modern.pendingOrders = [pending[0], "junk", null, { type: "setPolicy", polity: "Aland", taxRate: 0.2 }, ...pending.slice(1)];

  const normalized = normalizeEconomyState(raw, fixture.definition);
  assert.deepEqual(
    Object.keys(normalized.modern.constructions).sort(),
    ["build-factory-1", "clamp-me", "source-derived", "source-proj"],
  );
  const clamped = normalized.modern.constructions["clamp-me"];
  assert.equal(clamped.icAllocated, 0);
  assert.equal(clamped.progressICDays, 1000, "clamped to targetICDays");
  assert.equal(clamped.efficiency, 1);
  assert.equal(clamped.status, "paused", "zero ic defaults to paused");
  assert.equal(clamped.label, "Factory", "empty label falls back to the type label");
  assert.equal(Object.prototype.hasOwnProperty.call(clamped, "reserve"), false, "non-source reserve dropped");
  assert.deepEqual(clamped.last, {
    workICDays: 0, inputs: { metals: 0, parts: 3 }, workers: 0, payroll: 0,
  });
  assert.equal(normalized.modern.constructions["source-proj"].reserve, 999);
  assert.equal(normalized.modern.constructions["source-derived"].reserve, 600000, "missing reserve is derived from the recipe");
  assert.deepEqual(normalized.modern.constructions["source-proj"].last.inputs, { metals: 0 });

  // Pending orders are preserved as plain records in order and bounded to 32.
  assert.equal(normalized.modern.pendingOrders.length, 32);
  assert.deepEqual(normalized.modern.pendingOrders[0], pending[0]);
  assert.deepEqual(normalized.modern.pendingOrders[1], { type: "setPolicy", polity: "Aland", taxRate: 0.2 });
  assert.ok(normalized.modern.pendingOrders.every((entry) => entry && typeof entry === "object" && !Array.isArray(entry)));

  // The valid project round-trips exactly; normalization is idempotent.
  assert.deepEqual(normalized.modern.constructions["build-factory-1"], valid);
  const again = normalizeEconomyState(JSON.parse(JSON.stringify(normalized)), fixture.definition);
  assert.deepEqual(again, normalized);
});

test("construction projects survive forecast, commit, replay and JSON reload", () => {
  const fixture = factoryFixture();
  fixture.state.modern.pendingOrders = [orderFactory()];
  const before = clone(fixture.state);
  const forecast = forecastEconomy({
    definition: fixture.definition,
    state: fixture.state,
    mapFacts: FACTS,
    fromDate: "2030-01-01",
    toDate: "2030-03-02",
    mode: "constrained",
  });
  assert.deepEqual(fixture.state, before, "forecast is pure: pending orders and projects are not mutated");
  assert.deepEqual(forecast.state.modern.pendingOrders, []);
  assert.equal(forecast.state.modern.constructions["build-factory-1"].progressICDays, 150 + 174);
  assert.equal(forecast.state.modern.constructions["build-factory-1"].last.workICDays, 174);
  assert.deepEqual(forecast.reports[0].modern.constructions["build-factory-1"].last, {
    workICDays: 150, inputs: { metals: 15, parts: 3 }, workers: 500, payroll: 458333.33,
  });
  assert.deepEqual(forecast.reports[1].modern, forecast.reports[1].modern);
  assert.equal(forecast.reports[1].modern.constructions["build-factory-1"].progressICDays, 324);
  assert.equal(forecast.reports[0].modern.pendingOrders.length, 0, "report.modern reflects the cleared queue");

  // The forecast matches ticking the same base directly.
  const direct = runTicks(fixture, 2);
  assert.deepEqual(forecast.state.modern, direct.state.modern);
  assert.deepEqual(forecast.state.tokens, direct.state.tokens);
  assert.deepEqual(forecast.events, direct.events);
  assert.deepEqual(forecast.reports.map((report) => report.modern), direct.reports.map((report) => report.modern));

  const committed = commitEconomyForecast({ state: fixture.state, definition: fixture.definition, forecast: forecast.forecast });
  assert.equal(committed.committed, true);
  assert.equal(committed.state.lastCommittedKey, forecast.forecast.key);
  assert.deepEqual(committed.state.modern, forecast.state.modern);
  assert.deepEqual(committed.state.tokens, forecast.state.tokens);

  const restored = normalizeEconomyState(JSON.parse(JSON.stringify(committed.state)), fixture.definition);
  assert.deepEqual(restored, committed.state, "committed state round-trips through JSON and normalization");

  // Continuing from the committed state keeps the in-progress project and
  // gives identical results on replay.
  const continuation = forecastEconomy({
    definition: fixture.definition,
    state: committed.state,
    mapFacts: FACTS,
    fromDate: "2030-03-02",
    toDate: "2030-05-01",
    mode: "constrained",
  });
  const replay = forecastEconomy({
    definition: fixture.definition,
    state: committed.state,
    mapFacts: FACTS,
    fromDate: "2030-03-02",
    toDate: "2030-05-01",
    mode: "constrained",
  });
  assert.deepEqual(replay.state, continuation.state);
  assert.deepEqual(replay.events, continuation.events);
  assert.equal(continuation.state.modern.constructions["build-factory-1"].progressICDays, 324 + 198 + 222);
  assert.equal(continuation.state.modern.pendingOrders.length, 0);
  const reloaded = normalizeEconomyState(JSON.parse(JSON.stringify(continuation.state)), fixture.definition);
  assert.deepEqual(reloaded, continuation.state);
});

// ---------------------------------------------------------------------------
// 10. Modern preset integration: recipes + office electricity + construction
// ---------------------------------------------------------------------------

test("modern preset recipes and office electricity drive a construction order end to end", () => {
  const definition = normalizeEconomyDefinition(buildModernEconomyDefinition(FACTS, {
    id: "modern-preset-construction-v1",
    polities: [{ polity: "Aland", population: 60000, treasury: 5_000_000_000, gdpPerPerson: 30000 }],
    sites: [
      { id: "s-office", type: "office", region: "reg-ali-1", capacity: 2 },
      { id: "s-power", type: "power", region: "reg-ali-1", capacity: 1 },
      { id: "s-factory", type: "factory", region: "reg-ali-2", capacity: 10 },
    ],
  }), { mapFacts: FACTS });
  const typeById = new Map(definition.tokens.types.map((type) => [type.id, type]));
  // Contract table: factory = 100 IC-days + 1,200 t metals + 40 t rare + 100 t parts per capacity.
  assert.deepEqual(typeById.get("factory").construction, {
    icDaysPerCapacity: 100,
    inputs: [
      { resource: "metals", perCapacity: 1200 },
      { resource: "rare_materials", perCapacity: 40 },
      { resource: "parts", perCapacity: 100 },
    ],
  });
  assert.deepEqual(typeById.get("office").inputs, [{ resource: "electricity", perCapacity: 10 }]);
  assert.deepEqual(typeById.get("metal_mine").construction, {
    icDaysPerCapacity: 600,
    inputs: [
      { resource: "metals", perCapacity: 10000 },
      { resource: "rare_materials", perCapacity: 200 },
      { resource: "parts", perCapacity: 1500 },
    ],
    reservePerCapacity: 300000,
  });

  const state = createEconomyState(definition, { startDate: "2030-01-01" });
  const first = tickEconomy({
    definition,
    state,
    mapFacts: FACTS,
    mode: "constrained",
    date: "2030-01-31",
    commands: [{
      type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-ali-2",
      capacity: 1, ic: 10, id: "new-factory", tokenId: "s-new-factory", label: "Built Factory",
    }],
  });
  // 100 IC-days at 10 IC/day, 50% start efficiency, 30 workdays = 150 potential,
  // capped at the 100 IC-days remaining -> completes on the first tick.
  assert.deepEqual(first.state.modern.constructions, {});
  const built = first.state.tokens["s-new-factory"];
  assert.ok(built, "the ordered factory exists at its tokenId");
  assert.equal(built.owner, "Aland");
  assert.equal(built.explicitOwner, true);
  assert.equal(built.type, "factory");
  assert.equal(built.label, "Built Factory");
  assert.equal(built.region, "reg-ali-2");
  assert.equal(built.capacity, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(built, "reserve"), false);
  assert.equal(built.construction, null);
  assert.deepEqual(built.variables, {});
  assert.deepEqual(built.flows, {
    capacity: 0, capacityUsed: 0, output: 0, inputs: { electricity: 0 }, laborUsed: 0,
    lostToLabor: 0, lostToInputs: { electricity: 0 }, lostToReserve: 0,
  });

  const stocks = first.state.polities.Aland.stocks;
  assert.equal(stocks.metals, 200000 - 1200);
  assert.equal(stocks.rare_materials, 20000 - 40);
  assert.equal(stocks.parts, 30000 - 100);
  assert.equal(stocks.fuel, 50000 - 20, "the power plant burned its fuel");
  assert.equal(stocks.electricity, 0, "non-storable electricity is cleared after the tick");
  const flows = first.state.polities.Aland.flows;
  assert.equal(flows.output.electricity, 1000);
  assert.equal(flows.consumed.metals, 1200);
  assert.equal(flows.consumed.rare_materials, 40);
  assert.equal(flows.consumed.parts, 100);
  assert.equal(flows.consumed.electricity, 20 + 250, "office 10 MWh x 2 capacity + factory pool 25 MWh x 10 IC/day");
  assert.equal(flows.discarded.electricity, 1000 - 20 - 250);
  assert.equal(first.state.tokens["s-office"].flows.capacityUsed, 2, "the preset office is powered at full capacity");
  assert.equal(first.state.tokens["s-office"].flows.inputs.electricity, 20);
  assert.equal(first.state.tokens["s-office"].flows.lostToInputs.electricity, 0);
  assert.equal(first.state.modern.polities.Aland.factory.capacityIC, 10, "the built factory joins the pool next tick");
  assert.equal(first.state.modern.polities.Aland.factory.allocatedIC, 10, "the construction allocation is included");
  assert.equal(first.state.modern.polities.Aland.factory.usedIC, 10);
  assert.equal(first.state.modern.polities.Aland.factory.workers, 500);
  assert.equal(first.state.polities.Aland.treasury, 5_000_000_000 + first.state.polities.Aland.flows.fiscal.revenue - first.state.polities.Aland.flows.fiscal.actualSpending);

  const second = tickEconomy({
    definition,
    state: first.state,
    mapFacts: FACTS,
    mode: "constrained",
    date: "2030-03-02",
    commands: [],
  });
  assert.equal(second.state.modern.polities.Aland.factory.capacityIC, 11, "the completed factory adds 1 IC/day to the pool");
  assert.equal(second.state.modern.polities.Aland.factory.allocatedIC, 0);
});
