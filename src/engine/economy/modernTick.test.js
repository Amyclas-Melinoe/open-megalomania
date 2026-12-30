/*! Open Megalomania — fork engine: modern industrial economy tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
import test from "node:test";
import assert from "node:assert/strict";
import { buildMapFacts } from "../map/mapFacts.js";
import { SYNTHETIC_WORLD, syntheticRegionsFeatureCollection } from "../map/syntheticMap.js";
import { normalizeEconomyDefinition, isNormalizedEconomyDefinition } from "./definitions.js";
import { createEconomyState, normalizeEconomyState } from "./state.js";
import { tickEconomy } from "./tick.js";
import { validateLedgerCommands, applyLedgerCommands } from "./commands.js";
import { advanceEconomy, commitEconomyForecast, forecastEconomy } from "./forecast.js";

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
    id: "parts", label: "Parts", category: "part", issue: "1 t", icDays: 0.5, manpower: 0,
    inputs: { metals: 2, rare_materials: 0.2 }, outputKind: "resource", outputResource: "parts",
  },
  {
    id: "destroyer", label: "Destroyer", category: "naval", issue: "1 ship", icDays: 3600, manpower: 330,
    inputs: { metals: 45000, rare_materials: 1000, parts: 3000 }, outputKind: "stockpile",
  },
  {
    id: "truck", label: "Truck", category: "land", issue: "1 truck", icDays: 35, manpower: 10,
    inputs: { metals: 100 }, outputKind: "stockpile",
  },
  {
    id: "drone", label: "Drone", category: "air", issue: "1 drone", icDays: 20, manpower: 0,
    inputs: { metals: 10 }, outputKind: "stockpile",
  },
];

const defaultTokenTypes = () => [
  { id: "office", label: "Office district", role: "office", markerKind: "office district", priority: 60, buildCost: 0, buildTicks: 0 },
  {
    id: "welfare", label: "Welfare site", role: "welfare", markerKind: "welfare site", priority: 70,
    laborPerCapacity: 500, inputs: [{ resource: "electricity", perCapacity: 30 }], buildCost: 0, buildTicks: 0,
  },
  {
    id: "factory", label: "Factory", role: "factory", markerKind: "factory", priority: 40,
    inputs: [{ resource: "electricity", perCapacity: 25 }], buildCost: 0, buildTicks: 0,
  },
  {
    id: "power", label: "Power plant", role: "transform", markerKind: "power plant", output: "electricity",
    outputPerCapacity: 1000, inputs: [{ resource: "fuel", perCapacity: 20 }], laborPerCapacity: 150, priority: 100,
    buildCost: 0, buildTicks: 0,
  },
  {
    id: "metal_mine", label: "Metal mine", role: "source", markerKind: "mine", output: "metals",
    outputPerCapacity: 5000, inputs: [{ resource: "electricity", perCapacity: 50 }], laborPerCapacity: 200,
    priority: 80, buildCost: 0, buildTicks: 0,
  },
  {
    id: "rare_mine", label: "Rare mine", role: "source", markerKind: "mine", output: "rare_materials",
    outputPerCapacity: 500, inputs: [{ resource: "electricity", perCapacity: 60 }], laborPerCapacity: 200,
    priority: 78, buildCost: 0, buildTicks: 0,
  },
  {
    id: "oilfield", label: "Oil field", role: "source", markerKind: "oil field", output: "fuel",
    outputPerCapacity: 5000, inputs: [{ resource: "electricity", perCapacity: 30 }], laborPerCapacity: 150,
    priority: 82, buildCost: 0, buildTicks: 0,
  },
];

const aland = (patch = {}) => ({
  polity: "Aland",
  population: 1000000,
  treasury: 1000000000,
  debt: 0,
  stocks: { metals: 100000, rare_materials: 5000, parts: 5000, fuel: 1000 },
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
  id: "modern-test-v1",
  label: "Modern test economy",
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

const tickOnce = (fixture, options = {}) => run(fixture, 1, options);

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

// Standard chain: office + power plant + factory; enough fuel and feedstock.
const destroyerFixture = (overrides = {}) => build({
  polities: [aland({ stocks: { metals: 100000, rare_materials: 5000, parts: 10000, fuel: 1000 } })],
  fiscal: { maxDebtPerCapita: 10000, monthlyInterestRate: 0.004 },
  instances: [
    { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 2 },
    { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1 },
    { id: "ali-factory", type: "factory", region: "reg-ali-2", capacity: 10 },
  ],
  ...overrides,
});

// ---------------------------------------------------------------------------
// 1. Definition + state normalization
// ---------------------------------------------------------------------------

test("modern definition normalization: defaults, roles, markerKind, equipment shape, idempotent JSON round trip", () => {
  const normalized = normalizeEconomyDefinition(rawModern({
    modern: {
      gdpPerPersonByPolity: { Aland: 24000 },
      initialStockpileByPolity: { Aland: { destroyer: 2, parts: 50, truck: 0 } },
      retoolTicks: 3,
    },
  }), { mapFacts: FACTS });

  assert.equal(normalized.modern.peoplePerOfficeCapacity, 50000);
  assert.equal(normalized.modern.gdpPerPerson, 20000);
  assert.equal(normalized.modern.wageShare, 0.55);
  assert.equal(normalized.modern.workersPerIC, 50);
  assert.equal(normalized.modern.workDaysPerTick, 30);
  assert.equal(normalized.modern.efficiencyStart, 0.5);
  assert.equal(normalized.modern.efficiencyGainPerTick, 0.08);
  assert.equal(normalized.modern.retoolTicks, 3);
  assert.equal(normalized.modern.welfareCoveragePerToken, 250000);
  assert.equal(normalized.modern.baseGrowthRate, 0.0005);
  assert.equal(normalized.modern.welfareGrowthBonus, 0.001);
  assert.deepEqual(normalized.modern.gdpPerPersonByPolity, { Aland: 24000 });
  assert.deepEqual(normalized.modern.initialStockpileByPolity, { Aland: { destroyer: 2, parts: 50 } }, "zero stockpile entries are not stored");
  assert.equal(normalized.modern.equipment.length, 4);

  const parts = normalized.modern.equipment.find((item) => item.id === "parts");
  assert.deepEqual(parts, {
    id: "parts", label: "Parts", category: "part", issue: "1 t", icDays: 0.5, manpower: 0,
    inputs: { metals: 2, rare_materials: 0.2 }, outputKind: "resource", outputResource: "parts",
  });
  const destroyer = normalized.modern.equipment.find((item) => item.id === "destroyer");
  assert.equal(destroyer.outputKind, "stockpile");
  assert.equal(Object.prototype.hasOwnProperty.call(destroyer, "outputResource"), false, "stockpile equipment has no outputResource");
  assert.deepEqual(Object.keys(destroyer.inputs), ["metals", "rare_materials", "parts"]);

  // Roles: office / welfare / factory normalize to no resource output; markerKind is preserved or defaulted.
  const byId = new Map(normalized.tokens.types.map((type) => [type.id, type]));
  assert.equal(byId.get("office").role, "office");
  assert.equal(byId.get("office").output, "");
  assert.equal(byId.get("office").outputPerCapacity, 0);
  assert.equal(byId.get("office").markerKind, "office district");
  assert.equal(byId.get("welfare").role, "welfare");
  assert.equal(byId.get("welfare").output, "");
  assert.equal(byId.get("welfare").outputPerCapacity, 0);
  assert.equal(byId.get("factory").role, "factory");
  assert.equal(byId.get("factory").output, "");
  assert.equal(byId.get("factory").outputPerCapacity, 0);
  assert.equal(byId.get("factory").markerKind, "factory");
  assert.equal(byId.get("power").markerKind, "power plant");
  assert.equal(byId.get("power").output, "electricity");
  assert.equal(byId.get("power").outputPerCapacity, 1000);

  // Stale output values on capacity roles are normalized away.
  const capacityOnly = normalizeEconomyDefinition(rawModern({
    tokenTypes: [
      { id: "office", role: "office", output: "metals", outputPerCapacity: 99, priority: 60 },
      { id: "works", role: "transform", output: "metals", outputPerCapacity: 5, priority: 10 },
    ],
  }), { mapFacts: FACTS });
  assert.equal(capacityOnly.tokens.types[0].markerKind, "", "markerKind defaults to empty");
  assert.equal(capacityOnly.tokens.types[0].output, "");
  assert.equal(capacityOnly.tokens.types[0].outputPerCapacity, 0);
  assert.equal(capacityOnly.tokens.types[1].output, "metals");

  // Idempotent and JSON-safe.
  assert.deepEqual(normalizeEconomyDefinition(normalized, { mapFacts: FACTS }), normalized);
  assert.deepEqual(normalizeEconomyDefinition(JSON.parse(JSON.stringify(normalized)), { mapFacts: FACTS }), normalized);
  assert.equal(isNormalizedEconomyDefinition(normalized), true);
});

test("legacy definitions stay modern-free; explicit null modern is preserved and accepted", () => {
  const legacyRaw = rawModern();
  delete legacyRaw.modern;
  const legacy = normalizeEconomyDefinition(legacyRaw, { mapFacts: FACTS });
  assert.equal(Object.prototype.hasOwnProperty.call(legacy, "modern"), false, "absent modern is omitted");
  assert.equal(isNormalizedEconomyDefinition(legacy), true);
  assert.equal(legacy.tokens.types.find((type) => type.id === "office").markerKind, "office district");
  assert.equal(legacy.tokens.types.find((type) => type.id === "metal_mine").markerKind, "mine");
  assert.deepEqual(normalizeEconomyDefinition(legacy, { mapFacts: FACTS }), legacy);

  const nullModernRaw = rawModern({ modern: null });
  const nullModern = normalizeEconomyDefinition(nullModernRaw, { mapFacts: FACTS });
  assert.equal(Object.prototype.hasOwnProperty.call(nullModern, "modern"), true);
  assert.equal(nullModern.modern, null);
  assert.equal(isNormalizedEconomyDefinition(nullModern), true);
  assert.deepEqual(normalizeEconomyDefinition(nullModern, { mapFacts: FACTS }), nullModern);

  const badModern = { ...legacy, modern: "not-an-object" };
  assert.equal(isNormalizedEconomyDefinition(badModern), false);
});

test("modern definition validation rejects malformed blocks, references and bounds", () => {
  const reject = (mutate, pattern) => {
    const draft = rawModern();
    mutate(draft);
    assert.throws(
      () => normalizeEconomyDefinition(draft, { mapFacts: FACTS }),
      (error) => error?.name === "EconomyDefinitionError" && pattern.test(error.message),
    );
  };
  const equipmentOf = (draft, id) => draft.modern.equipment.find((item) => item.id === id);
  const typeOf = (draft, id) => draft.tokens.types.find((type) => type.id === id);

  reject((draft) => { typeOf(draft, "office").role = "bank"; }, /role must be "source", "transform", "office", "welfare" or "factory"/);
  reject((draft) => { delete typeOf(draft, "power").output; }, /tokens\.types\[\d+\]\.output/);
  reject((draft) => { typeOf(draft, "power").output = "unobtainium"; }, /outputs unknown resource "unobtainium"/);
  reject((draft) => { typeOf(draft, "metal_mine").inputs = [{ resource: "unobtainium", perCapacity: 1 }]; }, /uses unknown input resource "unobtainium"/);
  reject((draft) => { draft.modern = "nope"; }, /modern must be an object/);
  reject((draft) => { draft.modern.equipment = {}; }, /modern\.equipment must be an array/);
  reject((draft) => { draft.modern.equipment.push({ ...equipmentOf(draft, "truck") }); }, /duplicate id "truck"/);
  reject((draft) => { equipmentOf(draft, "truck").id = "bad id"; }, /modern\.equipment\[\d+\]\.id must start with a letter/);
  reject((draft) => { equipmentOf(draft, "truck").icDays = 0; }, /icDays must be greater than 0/);
  reject((draft) => { equipmentOf(draft, "truck").icDays = -5; }, /icDays must be greater than 0/);
  reject((draft) => { equipmentOf(draft, "truck").manpower = -1; }, /manpower must be between/);
  reject((draft) => { equipmentOf(draft, "parts").inputs = { unobtainium: 1 }; }, /inputs unknown resource "unobtainium"/);
  reject((draft) => { equipmentOf(draft, "parts").inputs = { metals: -1 }; }, /inputs\.metals must be between/);
  reject((draft) => { equipmentOf(draft, "destroyer").outputKind = "resource"; }, /outputResource/);
  reject((draft) => { equipmentOf(draft, "destroyer").outputKind = "resource"; equipmentOf(draft, "destroyer").outputResource = "unobtainium"; }, /outputs unknown resource "unobtainium"/);
  reject((draft) => { equipmentOf(draft, "destroyer").outputResource = "metals"; }, /may only set outputResource when outputKind is "resource"/);
  reject((draft) => { equipmentOf(draft, "parts").outputKind = "magic"; }, /outputKind must be "stockpile" or "resource"/);
  reject((draft) => { draft.modern.peoplePerOfficeCapacity = 0; }, /peoplePerOfficeCapacity must be greater than 0/);
  reject((draft) => { draft.modern.workersPerIC = 0; }, /workersPerIC must be greater than 0/);
  reject((draft) => { draft.modern.gdpPerPerson = -1; }, /gdpPerPerson must be between/);
  reject((draft) => { draft.modern.wageShare = -0.1; }, /wageShare must be between/);
  reject((draft) => { draft.modern.wageShare = 11; }, /wageShare must be between/);
  reject((draft) => { draft.modern.efficiencyStart = -0.1; }, /efficiencyStart must be between/);
  reject((draft) => { draft.modern.efficiencyGainPerTick = 10.5; }, /efficiencyGainPerTick must be between/);
  reject((draft) => { draft.modern.retoolTicks = -1; }, /retoolTicks must be between/);
  reject((draft) => { draft.modern.baseGrowthRate = -1; }, /baseGrowthRate must be between/);
  reject((draft) => { draft.modern.welfareGrowthBonus = 11; }, /welfareGrowthBonus must be between/);
  reject((draft) => { draft.modern.workDaysPerTick = -1; }, /workDaysPerTick must be between/);
  reject((draft) => { draft.modern.gdpPerPersonByPolity = { Nowhere: 1000 }; }, /names unknown polity "Nowhere"/);
  reject((draft) => { draft.modern.initialStockpileByPolity = { Nowhere: { truck: 1 } }; }, /names unknown polity "Nowhere"/);
  reject((draft) => { draft.modern.initialStockpileByPolity = { Aland: { "no-such-item": 1 } }; }, /names unknown equipment "no-such-item"/);
  reject((draft) => { draft.modern.initialStockpileByPolity = { Aland: { truck: -1 } }; }, /initialStockpileByPolity\.Aland\.truck must be between/);
});

test("createEconomyState seeds state.modern; normalizeEconomyState preserves modern state, stockpiles, metrics and saved population", () => {
  const fixture = build({
    modern: { initialStockpileByPolity: { Aland: { destroyer: 2, parts: 50 } } },
    instances: [
      { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 2 },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1 },
      { id: "ali-factory", type: "factory", region: "reg-ali-2", capacity: 10 },
    ],
  });
  const { definition, state } = fixture;
  assert.ok(state.modern, "state.modern is created");
  assert.deepEqual(state.modern.lines, {});
  assert.equal(state.modern.polities.Aland.stockpile.destroyer, 2);
  assert.equal(state.modern.polities.Aland.stockpile.parts, 50);
  assert.equal(state.modern.polities.Aland.stockpile.truck, 0);
  assert.deepEqual(Object.keys(state.modern.polities.Aland.stockpile).sort(), [...definition.modern.equipment.map((item) => item.id)].sort());
  assert.deepEqual(state.modern.polities.Aland.factory, { capacityIC: 0, allocatedIC: 0, usedIC: 0, workers: 0 });
  assert.equal(state.modern.polities.Aland.fundedRatio, 0);
  assert.equal(state.polities.Aland.population, 1000000);

  // Run a tick so lines, metrics, stockpile changes and population exist.
  const first = tickOnce(fixture, { commands: [{ type: "setLine", polity: "Aland", product: "truck", ic: 10 }] });
  assert.equal(first.state.modern.lines["line-truck-1"].progressICDays, 10, "150 IC-days -> 4 trucks (140) + 10 banked");
  assert.equal(first.state.modern.lines["line-truck-1"].last.workICDays, 150);
  const saved = JSON.parse(JSON.stringify(first.state));
  // Simulate a save whose population grew through welfare: normalize must keep it.
  saved.polities.Aland.population = 123456;
  const restored = normalizeEconomyState(saved, definition);
  assert.equal(restored.polities.Aland.population, 123456, "saved population survives normalize");
  assert.deepEqual(restored.modern, { ...saved.modern, polities: { ...saved.modern.polities, Aland: { ...saved.modern.polities.Aland } } });
  assert.equal(restored.modern.lines["line-truck-1"].progressICDays, 10);
  assert.equal(restored.modern.lines["line-truck-1"].efficiency, 0.58);
  assert.deepEqual(restored.modern.lines["line-truck-1"].last, saved.modern.lines["line-truck-1"].last);
  assert.equal(restored.modern.polities.Aland.stockpile.truck, saved.modern.polities.Aland.stockpile.truck);
  assert.deepEqual(restored.history, saved.history, "history round-trips with population");
  assert.ok(Object.prototype.hasOwnProperty.call(restored.history[0].polities.Aland, "population"));

  // A modern state saved without its modern block gets a clean modern state back.
  const withoutModern = JSON.parse(JSON.stringify(saved));
  delete withoutModern.modern;
  const rebuilt = normalizeEconomyState(withoutModern, definition);
  assert.deepEqual(rebuilt.modern.lines, {});
  assert.equal(rebuilt.modern.polities.Aland.stockpile.destroyer, 2, "initial stockpile seeds a missing modern block");
  assert.equal(rebuilt.polities.Aland.population, 123456, "population still survives");

  // Legacy states never grow a modern key and keep the definition population.
  const legacyRaw = rawModern({ instances: [{ id: "ali-office", type: "office", region: "reg-ali-1", capacity: 1 }] });
  delete legacyRaw.modern;
  const legacyDefinition = normalizeEconomyDefinition(legacyRaw, { mapFacts: FACTS });
  const legacyState = createEconomyState(legacyDefinition, { startDate: "2030-01-01" });
  assert.equal(Object.prototype.hasOwnProperty.call(legacyState, "modern"), false);
  const legacyNormalized = normalizeEconomyState({
    ...legacyState,
    polities: { ...legacyState.polities, Aland: { ...legacyState.polities.Aland, population: 5 } },
  }, legacyDefinition);
  assert.equal(Object.prototype.hasOwnProperty.call(legacyNormalized, "modern"), false);
  assert.equal(legacyNormalized.polities.Aland.population, 1000000, "legacy normalization keeps the definition population");
});

// ---------------------------------------------------------------------------
// 2. Destroyer example: efficiency ramp, serial progress, stockpile output
// ---------------------------------------------------------------------------

test("destroyer example: 10 IC/day factory, 3,600 IC-days, 50% start, +0.08/tick ramp, completes on tick 14 with rollout progress", () => {
  const fixture = destroyerFixture();
  const first = run(fixture, 1, { commands: [{ type: "setLine", polity: "Aland", product: "destroyer", ic: 10 }] });
  const lineId = "line-destroyer-1";
  let line = first.state.modern.lines[lineId];
  assert.ok(line, "setLine created a deterministic line id");
  assert.equal(line.id, lineId);
  assert.equal(line.polity, "Aland");
  assert.equal(line.product, "destroyer");
  assert.equal(line.icAllocated, 10);
  assert.equal(line.progressICDays, 150, "10 IC/day x 0.5 efficiency x 30 days");
  assert.equal(line.efficiency, 0.58, "ramp +0.08 after work");
  assert.equal(line.retoolTicksRemaining, 0);
  assert.equal(line.pendingProduct, "");
  assert.equal(line.status, "active");
  assert.deepEqual(line.last, {
    workICDays: 150,
    inputs: { metals: 1875, rare_materials: 41.666667, parts: 125 },
    outputUnits: 0,
    outputResource: "",
    workers: 500,
    payroll: 458333.33,
  });

  // Token + line execution: power burns 20 fuel for 1,000 MWh; factory draws 250
  // MWh; the rest is discarded electricity. 650 cost-centre workers are paid.
  const alandState = first.state.polities.Aland;
  assert.deepEqual(alandState.stocks, { metals: 98125, rare_materials: 4958.333333, parts: 9875, fuel: 980, electricity: 0 });
  assert.equal(alandState.flows.output.electricity, 1000);
  assert.equal(alandState.flows.consumed.fuel, 20);
  assert.equal(alandState.flows.consumed.electricity, 250);
  assert.equal(alandState.flows.discarded.electricity, 750);
  assert.equal(alandState.flows.labor.available, 1000000);
  assert.equal(alandState.flows.labor.used, 650);

  const row = first.state.modern.polities.Aland;
  assert.equal(row.officeWorkers, 100000, "office capacity 2 houses/employs 100,000 people; workforce is ample");
  assert.equal(row.costCentreWorkers, 650, "150 power + 500 factory workers");
  assert.equal(row.unemployed, 1000000 - 100000 - 650);
  assert.equal(row.gdpMonthly, 166666666.67, "100,000 office workers x 20,000 / 12");
  assert.equal(row.taxRevenue, 46666666.67, "28% of monthly GDP");
  assert.equal(row.payroll, 595833.33, "650 x (0.55 x 20,000 / 12)");
  assert.equal(row.fundedRatio, 1);
  assert.equal(row.borrowing, 0);
  assert.equal(row.financingGap, 0);
  assert.equal(row.factory.capacityIC, 10);
  assert.equal(row.factory.allocatedIC, 10);
  assert.equal(row.factory.usedIC, 10);
  assert.equal(row.factory.workers, 500);
  assert.deepEqual(row.welfare, {
    coverage: 0, coveredPeople: 0, housingCapacity: 100000, growthRate: 0.0005,
    populationBefore: 1000000, populationAfter: 1000000,
  });

  const fiscal = alandState.flows.fiscal;
  assert.deepEqual({
    taxBase: fiscal.taxBase, taxRate: fiscal.taxRate, revenue: fiscal.revenue,
    interestRate: fiscal.interestRate, interestDue: fiscal.interestDue, interestPaid: fiscal.interestPaid,
    plannedSpending: fiscal.plannedSpending, actualSpending: fiscal.actualSpending,
    borrowing: fiscal.borrowing, financingGap: fiscal.financingGap, sandboxSubsidy: fiscal.sandboxSubsidy,
    debtBefore: fiscal.debtBefore, debtAfter: fiscal.debtAfter,
    treasuryBefore: fiscal.treasuryBefore, treasuryAfter: fiscal.treasuryAfter,
  }, {
    taxBase: 166666666.67, taxRate: 0.28, revenue: 46666666.67,
    interestRate: 0.004, interestDue: 0, interestPaid: 0,
    plannedSpending: 595833.33, actualSpending: 595833.33,
    borrowing: 0, financingGap: 0, sandboxSubsidy: 0,
    debtBefore: 0, debtAfter: 0,
    treasuryBefore: 1000000000, treasuryAfter: 1046070833.34,
  });
  assert.equal(alandState.treasury, 1046070833.34);
  assert.equal(alandState.debt, 0);
  assert.deepEqual(alandState.bottlenecks, []);

  // Token flows are filled for every owned token.
  const power = first.state.tokens["ali-power"];
  assert.deepEqual(power.flows, {
    capacity: 1, capacityUsed: 1, output: 1000, inputs: { fuel: 20 }, laborUsed: 150,
    lostToLabor: 0, lostToInputs: { fuel: 0 }, lostToReserve: 0,
  });
  const factory = first.state.tokens["ali-factory"];
  assert.deepEqual(factory.flows, {
    capacity: 10, capacityUsed: 10, output: 0, inputs: { electricity: 250 }, laborUsed: 500,
    lostToLabor: 0, lostToInputs: { electricity: 0 }, lostToReserve: 0,
  });
  assert.equal(first.report.modern.lines[lineId].progressICDays, 150);
  assert.deepEqual(first.report.modern, first.state.modern);
  assert.equal(first.state.history.length, 1);
  assert.equal(first.state.history[0].polities.Aland.population, 1000000);

  // Run through tick 13: 150+174+198+222+246+270+294 (ticks 1-7) + 6 x 300 = 3,354 IC-days.
  const first13 = runTicks(fixture, 13, {
    commandsFor: (index) => (index === 1 ? [{ type: "setLine", polity: "Aland", product: "destroyer", ic: 10 }] : []),
  });
  line = first13.state.modern.lines[lineId];
  assert.equal(line.progressICDays, 3354);
  assert.equal(line.efficiency, 1);
  assert.equal(line.status, "active");
  assert.equal(first13.state.modern.polities.Aland.stockpile.destroyer, 0, "not finished at tick 13");

  // Tick 14: +300 IC-days reaches 3,654; one destroyer is delivered and 54 IC-days remain banked.
  const tick14 = run({ ...fixture, state: first13.state }, 14);
  line = tick14.state.modern.lines[lineId];
  assert.equal(line.progressICDays, 54, "leftover progress rolls to the next unit");
  assert.equal(line.efficiency, 1);
  assert.equal(line.last.outputUnits, 1);
  assert.equal(line.last.outputResource, "destroyer", "stockpile output records the equipment id");
  assert.equal(line.last.workICDays, 300);
  assert.deepEqual(line.last.inputs, { metals: 3750, rare_materials: 83.333333, parts: 250 });
  assert.equal(tick14.state.modern.polities.Aland.stockpile.destroyer, 1);
  assert.equal(tick14.state.modern.polities.Aland.stockpile.truck, 0);

  // A second unit completes 12 ticks later (tick 26) with the same 54 IC-days left over.
  // (The line already exists, so no command is re-issued: omitting `id` creates
  // a new line, while passing the id would update the existing allocation.)
  const tick26 = run({ ...fixture, state: runTicks({ ...fixture, state: first13.state }, 12).state }, 27);
  assert.equal(tick26.state.modern.polities.Aland.stockpile.destroyer, 2);
  assert.equal(tick26.state.modern.lines[lineId].progressICDays, 54);
});

// ---------------------------------------------------------------------------
// 3. Retool delay on a product switch; same product only updates IC
// ---------------------------------------------------------------------------

test("switching a line's product resets progress/efficiency and blocks work for retoolTicks; same product only updates IC", () => {
  const fixture = build({
    polities: [aland({ stocks: { metals: 1000000, rare_materials: 5000, parts: 5000, fuel: 1000 } })],
    instances: [
      { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 1 },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1 },
      { id: "ali-factory", type: "factory", region: "reg-ali-2", capacity: 10 },
    ],
  });
  const lineId = "line-destroyer-1";
  const tick1 = run(fixture, 1, { commands: [{ type: "setLine", polity: "Aland", product: "destroyer", ic: 10 }] });
  assert.equal(tick1.state.modern.lines[lineId].progressICDays, 150);
  assert.equal(tick1.state.modern.lines[lineId].efficiency, 0.58);

  // Tick 2: same product, narrower allocation — no retool, progress continues at the ramped efficiency.
  const tick2 = run({ ...fixture, state: tick1.state }, 2, {
    commands: [{ type: "setLine", polity: "Aland", id: lineId, product: "destroyer", ic: 5 }],
  });
  let line = tick2.state.modern.lines[lineId];
  assert.equal(line.product, "destroyer");
  assert.equal(line.icAllocated, 5);
  assert.equal(line.pendingProduct, "");
  assert.equal(line.retoolTicksRemaining, 0);
  assert.equal(line.status, "active");
  assert.equal(line.progressICDays, 150 + 87, "5 IC/day x 0.58 x 30 = 87");
  assert.equal(line.efficiency, 0.66);

  // Tick 3: switch product -> pendingProduct, 2 retool ticks, progress/efficiency reset, no work.
  const tick3 = run({ ...fixture, state: tick2.state }, 3, {
    commands: [{ type: "setLine", polity: "Aland", id: lineId, product: "truck", ic: 10 }],
  });
  line = tick3.state.modern.lines[lineId];
  assert.equal(line.product, "destroyer", "old product stays until the retool completes");
  assert.equal(line.pendingProduct, "truck");
  assert.equal(line.retoolTicksRemaining, 1, "2 retool ticks, one consumed by this tick");
  assert.equal(line.progressICDays, 0);
  assert.equal(line.efficiency, 0.5, "efficiency was reset to efficiencyStart");
  assert.equal(line.status, "retooling");
  assert.equal(line.last.workICDays, 0);
  assert.equal(line.last.outputUnits, 0);
  assert.equal(line.last.workers, 500, "factory staff are still paid while the line retools");
  assert.equal(line.last.payroll, 458333.33);
  const tick3Row = tick3.state.modern.polities.Aland;
  assert.equal(tick3Row.costCentreWorkers, 650);
  assert.equal(tick3Row.payroll, 595833.33);
  assert.equal(tick3.state.polities.Aland.flows.fiscal.actualSpending, 595833.33, "retooling does not stop factory payroll");

  // Tick 4: countdown reaches zero; product switches, progress starts fresh, still no work this tick.
  const tick4 = run({ ...fixture, state: tick3.state }, 4);
  line = tick4.state.modern.lines[lineId];
  assert.equal(line.product, "truck");
  assert.equal(line.pendingProduct, "");
  assert.equal(line.retoolTicksRemaining, 0);
  assert.equal(line.progressICDays, 0);
  assert.equal(line.efficiency, 0.5);
  assert.equal(line.status, "paused", "the tick that finishes retooling does no work");
  assert.equal(line.last.workICDays, 0);
  assert.equal(line.last.outputUnits, 0);

  // Tick 5: the new product runs at efficiencyStart: 10 x 0.5 x 30 = 150 IC-days -> 4 trucks, 10 IC-days banked.
  const tick5 = run({ ...fixture, state: tick4.state }, 5);
  line = tick5.state.modern.lines[lineId];
  assert.equal(line.status, "active");
  assert.equal(line.last.workICDays, 150);
  assert.equal(line.last.outputUnits, 4);
  assert.equal(line.last.outputResource, "truck");
  assert.equal(line.progressICDays, 10);
  assert.equal(line.efficiency, 0.58);
  assert.deepEqual(line.last.inputs, { metals: 428.571429 });
  assert.equal(tick5.state.modern.polities.Aland.stockpile.truck, 4);
  assert.deepEqual(tick5.state.modern.polities.Aland.stockpile.destroyer, 0);
});

// ---------------------------------------------------------------------------
// 4. Parts chain and materials inputs
// ---------------------------------------------------------------------------

test("parts line turns metals and rare materials into the parts resource at 0.5 IC-day per tonne", () => {
  const fixture = build({
    polities: [aland({ stocks: { metals: 10000, rare_materials: 1000, parts: 0, fuel: 1000 } })],
    instances: [
      { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 1 },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1 },
      { id: "ali-factory", type: "factory", region: "reg-ali-2", capacity: 10 },
    ],
  });
  const out = run(fixture, 1, { commands: [{ type: "setLine", polity: "Aland", product: "parts", ic: 10 }] });
  const line = out.state.modern.lines["line-parts-1"];
  assert.equal(line.last.workICDays, 150);
  assert.equal(line.last.outputUnits, 300, "150 IC-days / 0.5 IC-days per tonne");
  assert.equal(line.last.outputResource, "parts");
  assert.equal(line.progressICDays, 0, "exact multiple leaves no progress");
  assert.deepEqual(line.last.inputs, { metals: 600, rare_materials: 60 });
  const stocks = out.state.polities.Aland.stocks;
  assert.deepEqual(stocks, { metals: 9400, rare_materials: 940, parts: 300, fuel: 980, electricity: 0 });
  assert.equal(out.state.polities.Aland.flows.output.parts, 300);
  assert.equal(out.state.polities.Aland.flows.consumed.metals, 600);
  assert.equal(out.state.polities.Aland.flows.consumed.rare_materials, 60);
  assert.equal(out.state.modern.polities.Aland.stockpile.parts, 0, "a resource-output recipe does not fill the equipment stockpile");
});

test("materials inputs scale line work down; a short input pauses the line and raises equipment_shortage", () => {
  // Metals are the binding input: 12.5 t per IC-day and only 1,250 t in stock
  // -> at most 100 IC-days of work this tick (potential was 150).
  const fixture = build({
    polities: [aland({ stocks: { metals: 1250, rare_materials: 5000, parts: 5000, fuel: 1000 } })],
    instances: [
      { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 1 },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1 },
      { id: "ali-factory", type: "factory", region: "reg-ali-2", capacity: 10 },
    ],
  });
  const first = run(fixture, 1, { commands: [{ type: "setLine", polity: "Aland", product: "destroyer", ic: 10 }] });
  let line = first.state.modern.lines["line-destroyer-1"];
  assert.equal(line.last.workICDays, 100);
  assert.equal(line.progressICDays, 100);
  assert.equal(line.status, "active");
  assert.equal(line.efficiency, 0.58, "efficiency still ramps after a partial-work tick");
  assert.deepEqual(line.last.inputs, { metals: 1250, rare_materials: 27.777778, parts: 83.333333 });
  assert.deepEqual(first.state.polities.Aland.stocks, { metals: 0, rare_materials: 4972.222222, parts: 4916.666667, fuel: 980, electricity: 0 });
  const shortage = first.state.polities.Aland.bottlenecks.find((entry) => entry.code === "equipment_shortage");
  assert.ok(shortage, "equipment_shortage bottleneck raised when inputs limit work");
  assert.equal(shortage.line, "line-destroyer-1");
  assert.equal(shortage.resource, "metals");
  assert.equal(shortage.amount, 50, "150 potential - 100 worked IC-days");
  assert.match(shortage.message, /line line-destroyer-1 lost 50 IC-days for want of Metals/);
  assert.ok(first.events.some((event) => event.code === "equipment_shortage" && event.title === "Ledger equipment limit"));

  // Next tick has no metals at all: the line pauses and banks its 100 IC-days.
  const second = run({ ...fixture, state: first.state }, 2);
  line = second.state.modern.lines["line-destroyer-1"];
  assert.equal(line.last.workICDays, 0);
  assert.equal(line.progressICDays, 100);
  assert.equal(line.status, "paused");
  assert.equal(line.efficiency, 0.66, "the ramp still advances on a non-retool tick");
  const pausedShortage = second.state.polities.Aland.bottlenecks.find((entry) => entry.code === "equipment_shortage");
  assert.equal(pausedShortage.amount, 174, "10 IC/day x 0.58 x 30 = 174 potential IC-days");
  assert.equal(pausedShortage.resource, "metals");
});

// ---------------------------------------------------------------------------
// 5. Power -> mines chain and electricity clearing
// ---------------------------------------------------------------------------

test("power burns fuel into electricity; mines spend electricity in priority order; unused electricity is discarded", () => {
  const fixture = build({
    polities: [aland({ population: 100000, stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 100 } })],
    instances: [
      { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 1 },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1 },
      { id: "ali-metal", type: "metal_mine", region: "reg-ali-2", capacity: 1 },
      { id: "ali-rare", type: "rare_mine", region: "reg-ali-3", capacity: 1 },
      { id: "ali-oil", type: "oilfield", region: "reg-ali-4", capacity: 1 },
    ],
  });
  const out = run(fixture, 1);
  const alandState = out.state.polities.Aland;
  // Power (150 workers) -> oilfield (150) -> metal mine (200) -> rare mine (200).
  assert.deepEqual(alandState.stocks, { metals: 5000, rare_materials: 500, parts: 0, fuel: 5080, electricity: 0 });
  assert.equal(alandState.flows.output.electricity, 1000);
  assert.equal(alandState.flows.output.fuel, 5000);
  assert.equal(alandState.flows.output.metals, 5000);
  assert.equal(alandState.flows.output.rare_materials, 500);
  assert.equal(alandState.flows.consumed.fuel, 20);
  assert.equal(alandState.flows.consumed.electricity, 30 + 50 + 60, "oilfield + metal mine + rare mine");
  assert.equal(alandState.flows.discarded.electricity, 1000 - 140, "leftover electricity is cleared");
  assert.equal(alandState.flows.labor.used, 700);

  const oil = out.state.tokens["ali-oil"];
  assert.deepEqual(oil.flows, {
    capacity: 1, capacityUsed: 1, output: 5000, inputs: { electricity: 30 }, laborUsed: 150,
    lostToLabor: 0, lostToInputs: { electricity: 0 }, lostToReserve: 0,
  });
  const metal = out.state.tokens["ali-metal"];
  assert.equal(metal.flows.output, 5000);
  assert.equal(metal.flows.inputs.electricity, 50);
  assert.equal(metal.flows.laborUsed, 200);
  // Ownership follows the land because the sites have no explicit owner.
  assert.equal(metal.owner, "Aland");
  assert.equal(out.state.modern.polities.Aland.officeWorkers, 50000, "office capacity 1 houses 50,000");
  assert.equal(out.state.modern.polities.Aland.costCentreWorkers, 700);
  assert.equal(out.state.modern.polities.Aland.gdpMonthly, 83333333.33);

  // Limited electricity: power capacity 0.1 gives 100 MWh. Metal mine (priority
  // 80) takes its 50 first; the rare mine (78) can only staff 50/60 capacity.
  const limited = build({
    polities: [aland({ population: 100000, stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 2 } })],
    instances: [
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 0.1 },
      { id: "ali-metal", type: "metal_mine", region: "reg-ali-2", capacity: 1 },
      { id: "ali-rare", type: "rare_mine", region: "reg-ali-3", capacity: 1 },
    ],
  });
  const partial = run(limited, 1);
  assert.equal(partial.state.tokens["ali-power"].flows.capacityUsed, 0.1);
  assert.equal(partial.state.tokens["ali-power"].flows.output, 100);
  assert.equal(partial.state.tokens["ali-metal"].flows.capacityUsed, 1, "higher-priority mine is fully powered");
  assert.equal(partial.state.tokens["ali-metal"].flows.output, 5000);
  const rareFlows = partial.state.tokens["ali-rare"].flows;
  assert.equal(rareFlows.capacityUsed, 0.833333);
  assert.equal(rareFlows.lostToInputs.electricity, 0.166667);
  assert.equal(rareFlows.output, 416.6665);
  assert.equal(partial.state.polities.Aland.stocks.electricity, 0);
  const rareShortage = partial.state.polities.Aland.bottlenecks.find((entry) => entry.code === "input_shortage");
  assert.equal(rareShortage.resource, "electricity");
  assert.equal(rareShortage.sector, "rare_mine");
  assert.equal(rareShortage.token, "ali-rare");
  assert.equal(rareShortage.amount, 0.166667);
  assert.match(rareShortage.message, /Rare mine lost 0\.166667 capacity for want of Electricity/);

  // No fuel at all: the power plant cannot run; every mine loses its electricity.
  const dark = build({
    polities: [aland({ population: 100000, stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 0 } })],
    instances: [
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1 },
      { id: "ali-metal", type: "metal_mine", region: "reg-ali-2", capacity: 1 },
    ],
  });
  const darkOut = run(dark, 1);
  assert.equal(darkOut.state.tokens["ali-power"].flows.capacityUsed, 0);
  assert.equal(darkOut.state.tokens["ali-power"].flows.lostToInputs.fuel, 1);
  assert.equal(darkOut.state.tokens["ali-metal"].flows.capacityUsed, 0);
  assert.equal(darkOut.state.tokens["ali-metal"].flows.output, 0);
  assert.equal(darkOut.state.polities.Aland.stocks.metals, 0);
  const darkCodes = darkOut.state.polities.Aland.bottlenecks.filter((entry) => entry.code === "input_shortage").map((entry) => `${entry.sector}:${entry.resource}`);
  assert.deepEqual(darkCodes, ["power:fuel", "metal_mine:electricity"]);
});

// ---------------------------------------------------------------------------
// 6. Labour shortage scaling (tokens and the factory pool)
// ---------------------------------------------------------------------------

test("labour is planned by descending priority; lower-priority sites are labour-limited and reported", () => {
  const fixture = build({
    polities: [aland({ population: 400, treasury: 1000000, stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 100 } })],
    instances: [
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1 },
      { id: "ali-metal", type: "metal_mine", region: "reg-ali-2", capacity: 1 },
      { id: "ali-rare", type: "rare_mine", region: "reg-ali-3", capacity: 1 },
    ],
  });
  const out = run(fixture, 1);
  // Workforce 400: power takes 150, metal mine 200, rare mine the remaining 50.
  const rare = out.state.tokens["ali-rare"].flows;
  assert.equal(rare.capacity, 1);
  assert.equal(rare.capacityUsed, 0.25);
  assert.equal(rare.lostToLabor, 0.75);
  assert.equal(rare.laborUsed, 50);
  assert.equal(rare.output, 125);
  assert.equal(rare.inputs.electricity, 15);
  assert.equal(out.state.tokens["ali-metal"].flows.capacityUsed, 1);
  assert.equal(out.state.tokens["ali-metal"].flows.laborUsed, 200);
  assert.equal(out.state.tokens["ali-power"].flows.capacityUsed, 1);

  const row = out.state.modern.polities.Aland;
  assert.equal(row.costCentreWorkers, 400, "150 + 200 + 50");
  assert.equal(row.officeWorkers, 0, "no office capacity");
  assert.equal(row.unemployed, 0);
  assert.equal(row.payroll, 366666.67, "400 x (0.55 x 20,000 / 12)");
  assert.equal(row.gdpMonthly, 0);
  assert.equal(row.fundedRatio, 1);
  assert.equal(out.state.polities.Aland.treasury, 633333.33);

  const shortage = out.state.polities.Aland.bottlenecks.find((entry) => entry.code === "labor_shortage");
  assert.ok(shortage);
  assert.equal(shortage.sector, "rare_mine");
  assert.equal(shortage.token, "ali-rare");
  assert.equal(shortage.amount, 0.75);
  assert.match(shortage.message, /Aland: Rare mine lost 0\.75 capacity for want of labour\./);
  // Mines still clear the unused electricity (1,000 produced - 50 - 15 consumed).
  assert.equal(out.state.polities.Aland.flows.discarded.electricity, 935);
  assert.equal(out.state.polities.Aland.stocks.electricity, 0);
});

test("factory pool scales line IC for capacity and labour shortages and reports factory_capacity / labor_shortage", () => {
  const fixture = build({
    polities: [aland({ population: 300, treasury: 1000000, stocks: { metals: 100000, rare_materials: 5000, parts: 5000, fuel: 100 } })],
    instances: [
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1 },
      { id: "ali-factory", type: "factory", region: "reg-ali-2", capacity: 10 },
    ],
  });
  const out = run(fixture, 1, { commands: [{ type: "setLine", polity: "Aland", product: "destroyer", ic: 20 }] });
  // Workforce 300: power takes 150; the factory pool (20 IC/day x 50 = 1000
  // workers requested) only gets 150 workers -> 3 IC/day planned.
  const row = out.state.modern.polities.Aland;
  assert.equal(row.factory.capacityIC, 10);
  assert.equal(row.factory.allocatedIC, 20, "line allocations are recorded before scaling");
  assert.equal(row.factory.usedIC, 3, "150 remaining workers / 50 per IC");
  assert.equal(row.factory.workers, 150);
  const line = out.state.modern.lines["line-destroyer-1"];
  assert.equal(line.last.workICDays, 45, "3 IC/day x 0.5 efficiency x 30 days");
  assert.equal(line.progressICDays, 45);
  assert.equal(line.last.workers, 150);
  assert.equal(line.last.payroll, 137500);
  assert.equal(row.costCentreWorkers, 300);
  assert.equal(row.payroll, 275000, "300 x (0.55 x 20,000 / 12)");
  const factory = out.state.tokens["ali-factory"].flows;
  assert.equal(factory.capacity, 10);
  assert.equal(factory.capacityUsed, 3);
  assert.equal(factory.laborUsed, 150);
  assert.equal(factory.lostToLabor, 7, "10 capacity worth of lines requested beyond the labour-limited 3");
  assert.equal(factory.inputs.electricity, 75, "25 MWh per IC/day x 3 IC/day");

  const factoryCapacity = out.state.polities.Aland.bottlenecks.find((entry) => entry.code === "factory_capacity");
  assert.equal(factoryCapacity.amount, 10, "20 IC/day requested - 10 IC/day capacity");
  const factoryLabour = out.state.polities.Aland.bottlenecks.find((entry) => entry.code === "labor_shortage");
  assert.equal(factoryLabour.amount, 7, "10 capacity-scaled IC/day - 3 labour-scaled IC/day");
  assert.match(factoryLabour.message, /factories lost 7 IC\/day for want of labour/);

  // Capacity shortage without a labour shortage: ample workers, 10 IC/day factory,
  // two lines allocating 8 IC/day each -> both scaled by 10/16.
  const ample = build({
    polities: [aland({ population: 1000000, stocks: { metals: 100000, rare_materials: 5000, parts: 5000, fuel: 100 } })],
    instances: [
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1 },
      { id: "ali-factory", type: "factory", region: "reg-ali-2", capacity: 10 },
    ],
  });
  const scaled = run(ample, 1, {
    commands: [
      { type: "setLine", polity: "Aland", id: "line-a", product: "destroyer", ic: 8 },
      { type: "setLine", polity: "Aland", id: "line-b", product: "truck", ic: 8 },
    ],
  });
  const scaledRow = scaled.state.modern.polities.Aland;
  assert.equal(scaledRow.factory.allocatedIC, 16);
  assert.equal(scaledRow.factory.usedIC, 10, "capacity scale 10/16");
  assert.equal(scaledRow.factory.workers, 500);
  assert.equal(scaled.state.modern.lines["line-a"].last.workICDays, 8 * (10 / 16) * 0.5 * 30, "5 IC/day x 0.5 x 30 = 75");
  assert.equal(scaled.state.modern.lines["line-b"].last.workICDays, 75);
  const capacityOnly = scaled.state.polities.Aland.bottlenecks.filter((entry) => entry.code === "factory_capacity");
  assert.equal(capacityOnly.length, 1);
  assert.equal(capacityOnly[0].amount, 6);
  assert.equal(scaled.state.polities.Aland.bottlenecks.some((entry) => entry.code === "labor_shortage"), false);
});

// ---------------------------------------------------------------------------
// 7. Payroll, GDP, tax and treasury with gdpPerPerson overrides
// ---------------------------------------------------------------------------

test("office workers set GDP/tax; cost-centre workers are paid wageShare x gdpPerPerson / 12; treasury reconciles", () => {
  const fixture = build({
    polities: [aland({
      population: 100000,
      treasury: 1000000,
      stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 100 },
      policies: { taxRate: 0.25, spendingPerCapita: 0 },
    })],
    instances: [
      { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 2 },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1 },
      { id: "ali-metal", type: "metal_mine", region: "reg-ali-2", capacity: 1 },
    ],
    modern: { gdpPerPerson: 24000, wageShare: 0.5 },
    fiscal: { maxDebtPerCapita: 1000, monthlyInterestRate: 0.01 },
  });
  const out = run(fixture, 1);
  const row = out.state.modern.polities.Aland;
  // Workforce 100,000: 150 power + 200 mine = 350 cost-centre; 99,650 office
  // workers (office capacity 2 houses 100,000); no unemployment.
  assert.equal(row.costCentreWorkers, 350);
  assert.equal(row.officeWorkers, 99650);
  assert.equal(row.unemployed, 0);
  assert.equal(row.gdpMonthly, 99650 * 24000 / 12);
  assert.equal(row.taxRevenue, 49825000);
  assert.equal(row.payroll, 350 * 1000);
  assert.equal(row.interest, 0);
  assert.equal(row.fundedRatio, 1);
  assert.equal(row.borrowing, 0);
  assert.equal(row.financingGap, 0);

  const alandState = out.state.polities.Aland;
  assert.equal(alandState.treasury, 50475000, "1,000,000 treasury + 49,825,000 tax - 350,000 payroll");
  assert.equal(alandState.debt, 0);
  const fiscal = alandState.flows.fiscal;
  assert.equal(fiscal.taxBase, 199300000);
  assert.equal(fiscal.taxRate, 0.25);
  assert.equal(fiscal.revenue, 49825000);
  assert.equal(fiscal.interestRate, 0.01);
  assert.equal(fiscal.interestDue, 0);
  assert.equal(fiscal.interestPaid, 0);
  assert.equal(fiscal.plannedSpending, 350000);
  assert.equal(fiscal.actualSpending, 350000);
  assert.equal(fiscal.borrowing, 0);
  assert.equal(fiscal.financingGap, 0);
  assert.equal(fiscal.sandboxSubsidy, 0);
  assert.equal(fiscal.debtBefore, 0);
  assert.equal(fiscal.debtAfter, 0);
  assert.equal(fiscal.treasuryBefore, 1000000);
  assert.equal(fiscal.treasuryAfter, 50475000);
  assert.deepEqual(alandState.stocks, { metals: 5000, rare_materials: 0, parts: 0, fuel: 80, electricity: 0 });
  assert.equal(alandState.flows.labor.available, 100000);
  assert.equal(alandState.flows.labor.used, 350);
  assert.equal(alandState.flows.discarded.electricity, 950, "1,000 MWh produced - 50 consumed by the metal mine");

  // Per-polity override drives both GDP and payroll wage.
  const override = build({
    polities: [aland({
      population: 100000,
      treasury: 1000000,
      stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 100 },
      policies: { taxRate: 0.25, spendingPerCapita: 0 },
    })],
    instances: [
      { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 2 },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1 },
      { id: "ali-metal", type: "metal_mine", region: "reg-ali-2", capacity: 1 },
    ],
    modern: { gdpPerPerson: 24000, gdpPerPersonByPolity: { Aland: 36000 }, wageShare: 0.5 },
    fiscal: { maxDebtPerCapita: 1000, monthlyInterestRate: 0.01 },
  });
  const overrideOut = run(override, 1);
  const overrideRow = overrideOut.state.modern.polities.Aland;
  assert.equal(overrideRow.gdpMonthly, 99650 * 36000 / 12, "298,950,000");
  assert.equal(overrideRow.taxRevenue, 99650 * 36000 / 12 * 0.25, "74,737,500");
  assert.equal(overrideRow.payroll, 350 * 1500, "wage = 0.5 x 36,000 / 12");
  assert.equal(overrideOut.state.polities.Aland.treasury, 1000000 + 74737500 - 525000);
});

// ---------------------------------------------------------------------------
// 8. Borrowing, financing gap and funded ratio
// ---------------------------------------------------------------------------

const creditTokenTypes = () => [
  { id: "office", label: "Office district", role: "office", markerKind: "office district", priority: 60, buildCost: 0, buildTicks: 0 },
  {
    id: "plant", label: "Plant", role: "transform", markerKind: "power plant", output: "electricity", outputPerCapacity: 1000,
    inputs: [{ resource: "fuel", perCapacity: 20 }], laborPerCapacity: 100, priority: 100, buildCost: 0, buildTicks: 0,
  },
];

const creditFixture = ({ polity = {}, modern = {}, fiscal = {} } = {}) => build({
  tokenTypes: creditTokenTypes(),
  instances: [
    { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 1 },
    { id: "ali-plant", type: "plant", region: "reg-ali-2", capacity: 1 },
  ],
  polities: [aland({
    population: 1000,
    treasury: 0,
    debt: 0,
    stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 100 },
    policies: { taxRate: 0.2, spendingPerCapita: 0 },
    ...polity,
  })],
  modern: { gdpPerPerson: 12000, wageShare: 0.5, peoplePerOfficeCapacity: 100, baseGrowthRate: 0, welfareGrowthBonus: 0, ...modern },
  fiscal: { maxDebtPerCapita: 5, monthlyInterestRate: 0, ...fiscal },
});

test("funded ratio scales token execution and payroll; borrowing covers the gap up to headroom", () => {
  const fixture = creditFixture();
  const out = run(fixture, 1);
  const row = out.state.modern.polities.Aland;
  // Office 1 houses 100; 900 remain after 100 planned cost-centre workers;
  // GDP 100,000, tax 20,000; payrollFull 50,000; headroom 5,000 -> 25,000 / 50,000.
  assert.equal(row.officeWorkers, 100);
  assert.equal(row.gdpMonthly, 100000);
  assert.equal(row.taxRevenue, 20000);
  assert.equal(row.fundedRatio, 0.5);
  assert.equal(row.costCentreWorkers, 50, "only half the plant's 100 planned workers are funded");
  assert.equal(row.payroll, 25000);
  assert.equal(row.interest, 0);
  assert.equal(row.borrowing, 5000);
  assert.equal(row.financingGap, 0);
  assert.equal(row.unemployed, 850, "workforce - office workers - actually paid cost-centre workers");
  assert.equal(row.factory.workers, 0);

  const plant = out.state.tokens["ali-plant"].flows;
  assert.equal(plant.capacity, 1);
  assert.equal(plant.capacityUsed, 0.5);
  assert.equal(plant.output, 500);
  assert.equal(plant.laborUsed, 50);
  assert.equal(plant.inputs.fuel, 10);
  assert.equal(out.state.polities.Aland.flows.discarded.electricity, 500);
  assert.equal(out.state.polities.Aland.stocks.electricity, 0);

  const fiscal = out.state.polities.Aland.flows.fiscal;
  assert.equal(fiscal.plannedSpending, 50000);
  assert.equal(fiscal.actualSpending, 25000);
  assert.equal(fiscal.borrowing, 5000);
  assert.equal(fiscal.financingGap, 0);
  assert.equal(fiscal.interestDue, 0);
  assert.equal(fiscal.interestPaid, 0);
  assert.equal(fiscal.debtBefore, 0);
  assert.equal(fiscal.debtAfter, 5000);
  assert.equal(fiscal.treasuryBefore, 0);
  assert.equal(fiscal.treasuryAfter, 0);
  assert.equal(out.state.polities.Aland.treasury, 0);
  assert.equal(out.state.polities.Aland.debt, 5000);

  const shortage = out.state.polities.Aland.bottlenecks.find((entry) => entry.code === "payroll_shortage");
  assert.ok(shortage, "fundedRatio < 1 raises payroll_shortage");
  assert.equal(shortage.amount, 25000, "planned 50,000 - paid 25,000");
  assert.match(shortage.message, /payroll covered 25000 of 50000 \$ planned \(50% funded\)/);
  assert.equal(out.state.polities.Aland.bottlenecks.some((entry) => entry.code === "financing_gap"), false);
  assert.ok(out.events.some((event) => event.code === "payroll_shortage" && event.title === "Ledger payroll shortfall"));
});

test("borrowing fully covering the shortfall yields fundedRatio 1 with borrowing and no payroll_shortage", () => {
  // Debt 500,000 at 1%/month -> 5,000 interest; headroom 500,000; revenue 20,000;
  // payrollFull 50,000 -> 35,000 borrowed, funded ratio 1, payroll paid in full.
  const fixture = creditFixture({
    polity: { debt: 500000, policies: { taxRate: 0.2, spendingPerCapita: 0 } },
    fiscal: { maxDebtPerCapita: 1000, monthlyInterestRate: 0.01 },
  });
  const out = run(fixture, 1);
  const row = out.state.modern.polities.Aland;
  assert.equal(row.fundedRatio, 1);
  assert.equal(row.costCentreWorkers, 100);
  assert.equal(row.payroll, 50000);
  assert.equal(row.interest, 5000);
  assert.equal(row.borrowing, 35000);
  assert.equal(row.financingGap, 0);
  assert.equal(row.unemployed, 800);
  const fiscal = out.state.polities.Aland.flows.fiscal;
  assert.equal(fiscal.interestDue, 5000);
  assert.equal(fiscal.interestPaid, 5000);
  assert.equal(fiscal.plannedSpending, 50000);
  assert.equal(fiscal.actualSpending, 50000);
  assert.equal(fiscal.borrowing, 35000);
  assert.equal(fiscal.financingGap, 0);
  assert.equal(fiscal.debtBefore, 500000);
  assert.equal(fiscal.debtAfter, 535000);
  assert.equal(fiscal.treasuryBefore, 0);
  assert.equal(fiscal.treasuryAfter, 0);
  assert.equal(out.state.polities.Aland.debt, 535000);
  assert.equal(out.state.polities.Aland.treasury, 0);
  assert.equal(out.state.polities.Aland.bottlenecks.some((entry) => entry.code === "payroll_shortage"), false);
  assert.equal(out.state.polities.Aland.bottlenecks.some((entry) => entry.code === "financing_gap"), false);
  // Plant runs at full capacity (1) and output is multiplied by the default constrained profile (x1).
  assert.equal(out.state.tokens["ali-plant"].flows.capacityUsed, 1);
  assert.equal(out.state.tokens["ali-plant"].flows.output, 1000);
});

test("financing gap with zero payroll: interest is paid from revenue only and the unpaid interest is reported", () => {
  // Debt 1,000,000 at 2%/month -> 20,000 due; revenue 10,000; headroom 0;
  // payrollFull 50,000 but funded ratio 0 -> no workers, payroll 0.
  const fixture = creditFixture({
    polity: { debt: 1000000, policies: { taxRate: 0.1, spendingPerCapita: 0 } },
    fiscal: { maxDebtPerCapita: 1000, monthlyInterestRate: 0.02 },
  });
  const out = run(fixture, 1);
  const row = out.state.modern.polities.Aland;
  assert.equal(row.fundedRatio, 0);
  assert.equal(row.costCentreWorkers, 0);
  assert.equal(row.payroll, 0);
  assert.equal(row.interest, 10000);
  assert.equal(row.borrowing, 0);
  assert.equal(row.financingGap, 10000);
  assert.equal(row.officeWorkers, 100);
  assert.equal(row.unemployed, 900);
  assert.equal(row.gdpMonthly, 100000);
  assert.equal(row.taxRevenue, 10000);

  assert.equal(out.state.tokens["ali-plant"].flows.capacityUsed, 0);
  assert.equal(out.state.tokens["ali-plant"].flows.laborUsed, 0);

  const fiscal = out.state.polities.Aland.flows.fiscal;
  assert.equal(fiscal.taxBase, 100000);
  assert.equal(fiscal.revenue, 10000);
  assert.equal(fiscal.interestDue, 20000);
  assert.equal(fiscal.interestPaid, 10000);
  assert.equal(fiscal.plannedSpending, 50000);
  assert.equal(fiscal.actualSpending, 0);
  assert.equal(fiscal.borrowing, 0);
  assert.equal(fiscal.financingGap, 10000);
  assert.equal(fiscal.sandboxSubsidy, 0);
  assert.equal(fiscal.debtBefore, 1000000);
  assert.equal(fiscal.debtAfter, 1000000);
  assert.equal(fiscal.treasuryBefore, 0);
  assert.equal(fiscal.treasuryAfter, 0);
  assert.equal(out.state.polities.Aland.treasury, 0);
  assert.equal(out.state.polities.Aland.debt, 1000000, "no headroom left to borrow");

  const bottlenecks = out.state.polities.Aland.bottlenecks;
  assert.ok(bottlenecks.some((entry) => entry.code === "financing_gap" && entry.amount === 10000));
  assert.ok(bottlenecks.some((entry) => entry.code === "payroll_shortage" && entry.amount === 50000));
  assert.deepEqual(out.events.map((event) => event.title), ["Ledger financing gap", "Ledger payroll shortfall"]);
});

test("abundant mode covers the shortfall with a visible sandbox subsidy and never borrows", () => {
  // Same insolvent setup as the zero-payroll case; abundant halves input and
  // labour needs, multiplies output and lets the sandbox cover the shortfall.
  const fixture = creditFixture({
    polity: { debt: 1000000, policies: { taxRate: 0.1, spendingPerCapita: 0 } },
    fiscal: { maxDebtPerCapita: 1000, monthlyInterestRate: 0.02 },
  });
  const out = run(fixture, 1, { mode: "abundant" });
  const row = out.state.modern.polities.Aland;
  assert.equal(row.fundedRatio, 1, "abundant sandbox funding covers full payroll");
  // Plant: labour 100 x 0.5 = 50 workers; office 100; payrollFull 25,000.
  assert.equal(row.costCentreWorkers, 50);
  assert.equal(row.payroll, 25000);
  assert.equal(row.borrowing, 0);
  assert.equal(row.financingGap, 0);
  const fiscal = out.state.polities.Aland.flows.fiscal;
  assert.equal(fiscal.plannedSpending, 25000);
  assert.equal(fiscal.actualSpending, 25000);
  assert.equal(fiscal.interestDue, 20000);
  assert.equal(fiscal.interestPaid, 20000);
  assert.equal(fiscal.borrowing, 0);
  assert.equal(fiscal.financingGap, 0);
  assert.equal(fiscal.sandboxSubsidy, 35000, "20,000 interest + 25,000 payroll - 10,000 revenue");
  assert.equal(fiscal.debtBefore, 1000000);
  assert.equal(fiscal.debtAfter, 1000000);
  assert.equal(fiscal.treasuryAfter, 0);
  assert.equal(out.state.polities.Aland.debt, 1000000);
  const plant = out.state.tokens["ali-plant"].flows;
  assert.equal(plant.capacityUsed, 1);
  assert.equal(plant.inputs.fuel, 10, "input requirement halved");
  assert.equal(plant.output, 1250, "output multiplied by 1.25");
  assert.equal(plant.laborUsed, 50, "labour requirement halved");
  assert.equal(out.state.polities.Aland.bottlenecks.some((entry) => entry.code === "payroll_shortage"), false);
  assert.equal(out.state.polities.Aland.bottlenecks.some((entry) => entry.code === "financing_gap"), false);
  assert.equal(out.events.length, 0, "abundant mode emits no binding events");
});

// ---------------------------------------------------------------------------
// 9. Welfare coverage, growth and housing cap
// ---------------------------------------------------------------------------

test("welfare coverage drives population growth up to the housing cap (office capacity x peoplePerOfficeCapacity)", () => {
  const fixture = build({
    polities: [aland({ population: 149900, treasury: 1000000000, stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 100 } })],
    instances: [
      { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 3 },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1 },
      { id: "ali-welfare", type: "welfare", region: "reg-ali-2", capacity: 1 },
    ],
  });
  const first = run(fixture, 1);
  const row = first.state.modern.polities.Aland;
  // 3 office capacity = 150,000 housing; welfare covers 250,000 people -> 100%.
  assert.equal(row.welfare.housingCapacity, 150000);
  assert.equal(row.welfare.coveredPeople, 250000);
  assert.equal(row.welfare.coverage, 1);
  assert.equal(row.welfare.growthRate, 0.0015, "0.0005 base + 0.001 x 1.0 coverage");
  assert.equal(row.welfare.populationBefore, 149900);
  assert.equal(row.welfare.populationAfter, 150000, "150,124.85 capped at housing capacity 150,000");
  assert.equal(first.state.polities.Aland.population, 150000);
  assert.equal(first.state.history[0].polities.Aland.population, 150000);
  assert.equal(first.report.polities.Aland.population, 150000);
  assert.equal(row.costCentreWorkers, 650, "150 power + 500 welfare staff");
  assert.equal(row.officeWorkers, 149900 - 650, "remaining workforce fits under housing");
  assert.equal(row.unemployed, 0);
  assert.equal(first.state.tokens["ali-welfare"].flows.capacityUsed, 1);
  assert.equal(first.state.tokens["ali-welfare"].flows.output, 0, "welfare has no resource output");
  assert.equal(first.state.tokens["ali-welfare"].flows.laborUsed, 500);
  assert.equal(first.state.tokens["ali-welfare"].flows.inputs.electricity, 30);
  assert.equal(first.state.polities.Aland.flows.discarded.electricity, 1000 - 30);

  // At the housing cap population no longer grows even at 100% coverage.
  const second = run({ ...fixture, state: first.state }, 2);
  const secondRow = second.state.modern.polities.Aland;
  assert.equal(secondRow.welfare.populationBefore, 150000);
  assert.equal(secondRow.welfare.populationAfter, 150000);
  assert.equal(secondRow.welfare.growthRate, 0.0015);
  assert.equal(second.state.polities.Aland.population, 150000);
});

test("partial welfare coverage gives partial growth; missing electricity causes welfare_shortfall and slower growth", () => {
  const partial = build({
    polities: [aland({ population: 100000, treasury: 1000000000, stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 100 } })],
    instances: [
      { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 3 },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1 },
      { id: "ali-welfare", type: "welfare", region: "reg-ali-2", capacity: 1 },
    ],
    modern: { welfareCoveragePerToken: 20000 },
  });
  const partialOut = run(partial, 1);
  const partialRow = partialOut.state.modern.polities.Aland;
  assert.equal(partialRow.welfare.coveredPeople, 20000);
  assert.equal(partialRow.welfare.coverage, 0.2);
  assert.equal(partialRow.welfare.growthRate, 0.0007, "0.0005 + 0.001 x 0.2");
  assert.equal(partialRow.welfare.populationAfter, 100070);
  assert.equal(partialOut.state.modern.polities.Aland.welfare.housingCapacity, 150000);

  // No power plant: welfare gets no electricity, covers nobody, and reports the
  // shortfall against what its sites could serve.
  const dark = build({
    polities: [aland({ population: 100000, treasury: 1000000000, stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 0 } })],
    instances: [
      { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 3 },
      { id: "ali-welfare", type: "welfare", region: "reg-ali-2", capacity: 1 },
    ],
  });
  const darkOut = run(dark, 1);
  const darkRow = darkOut.state.modern.polities.Aland;
  assert.equal(darkRow.welfare.coveredPeople, 0);
  assert.equal(darkRow.welfare.coverage, 0);
  assert.equal(darkRow.welfare.growthRate, 0.0005);
  assert.equal(darkRow.welfare.populationAfter, 100050, "base growth only: 100,000 x 1.0005");
  assert.equal(darkRow.costCentreWorkers, 0, "welfare staff do no work without electricity");
  assert.equal(darkRow.unemployed, 100000 - 99500, "500 planned welfare workers were not actually used");
  const fiscal = darkOut.state.polities.Aland.flows.fiscal;
  assert.equal(fiscal.plannedSpending, 458333.33, "500 welfare staff x (0.55 x 20,000 / 12)");
  assert.equal(fiscal.actualSpending, 0);
  assert.equal(darkOut.state.tokens["ali-welfare"].flows.capacityUsed, 0);
  assert.equal(darkOut.state.tokens["ali-welfare"].flows.lostToInputs.electricity, 1);
  const welfareShortfall = darkOut.state.polities.Aland.bottlenecks.find((entry) => entry.code === "welfare_shortfall");
  assert.ok(welfareShortfall, "welfare_shortfall raised when welfare sites cannot serve their capacity");
  assert.equal(welfareShortfall.amount, 250000);
  assert.match(welfareShortfall.message, /welfare covers 0 of the 250000 people its sites could serve/);
  assert.ok(darkOut.events.some((event) => event.code === "welfare_shortfall" && event.title === "Ledger welfare shortfall"));
});

// ---------------------------------------------------------------------------
// 10. setLine / cancelLine commands: validation, receipts, application
// ---------------------------------------------------------------------------

test("setLine and cancelLine validate strictly, return receipts, allocate ids deterministically and apply in batch", () => {
  const fixture = build({ polities: [aland(), borland()] });
  const { definition, state } = fixture;
  const validate = (commands, target = state) => validateLedgerCommands(commands, definition, { state: target, mapFacts: FACTS });

  // Deterministic auto ids and batch-aware cancel.
  const batch = validate([
    { type: "setLine", polity: "Aland", product: "destroyer", ic: 10 },
    { type: "setLine", polity: "Aland", product: "destroyer", ic: 4 },
    { type: "cancelLine", polity: "Aland", id: "line-destroyer-1" },
    { type: "cancelLine", polity: "Aland", id: "line-destroyer-1" },
  ]);
  assert.deepEqual(batch.commands, [
    { type: "setLine", polity: "Aland", id: "line-destroyer-1", product: "destroyer", ic: 10 },
    { type: "setLine", polity: "Aland", id: "line-destroyer-2", product: "destroyer", ic: 4 },
    { type: "cancelLine", polity: "Aland", id: "line-destroyer-1" },
  ]);
  assert.equal(batch.rejected.length, 1);
  assert.deepEqual({ index: batch.rejected[0].index, type: batch.rejected[0].type }, { index: 3, type: "cancelLine" });
  assert.match(batch.rejected[0].reason, /unknown line "line-destroyer-1"/);

  const applied = applyLedgerCommands(JSON.parse(JSON.stringify(state)), batch.commands, { definition });
  assert.deepEqual(Object.keys(applied.modern.lines), ["line-destroyer-2"]);
  const created = applied.modern.lines["line-destroyer-2"];
  assert.deepEqual({
    id: created.id, polity: created.polity, product: created.product, icAllocated: created.icAllocated,
    progressICDays: created.progressICDays, efficiency: created.efficiency,
    retoolTicksRemaining: created.retoolTicksRemaining, pendingProduct: created.pendingProduct,
    status: created.status,
  }, {
    id: "line-destroyer-2", polity: "Aland", product: "destroyer", icAllocated: 4,
    progressICDays: 0, efficiency: 0.5, retoolTicksRemaining: 0, pendingProduct: "", status: "active",
  });
  assert.deepEqual(created.last, { workICDays: 0, inputs: { metals: 0, rare_materials: 0, parts: 0 }, outputUnits: 0, outputResource: "", workers: 0, payroll: 0 });

  // Same product updates ic only; a different product sets a retool.
  const update = validate([
    { type: "setLine", polity: "Aland", id: "line-destroyer-2", product: "destroyer", ic: 7 },
  ], applied);
  assert.deepEqual(update.commands, [{ type: "setLine", polity: "Aland", id: "line-destroyer-2", product: "destroyer", ic: 7 }]);
  const updated = applyLedgerCommands(JSON.parse(JSON.stringify(applied)), update.commands, { definition });
  assert.equal(updated.modern.lines["line-destroyer-2"].icAllocated, 7);
  assert.equal(updated.modern.lines["line-destroyer-2"].pendingProduct, "");
  assert.equal(updated.modern.lines["line-destroyer-2"].retoolTicksRemaining, 0);
  assert.equal(updated.modern.lines["line-destroyer-2"].status, "active");
  // Existing progress/efficiency are preserved when only ic changes.
  updated.modern.lines["line-destroyer-2"].progressICDays = 120;
  updated.modern.lines["line-destroyer-2"].efficiency = 0.74;
  const updateAgain = validate([
    { type: "setLine", polity: "Aland", id: "line-destroyer-2", product: "destroyer", ic: 3 },
  ], updated);
  const updatedAgain = applyLedgerCommands(JSON.parse(JSON.stringify(updated)), updateAgain.commands, { definition });
  assert.equal(updatedAgain.modern.lines["line-destroyer-2"].progressICDays, 120);
  assert.equal(updatedAgain.modern.lines["line-destroyer-2"].efficiency, 0.74);
  assert.equal(updatedAgain.modern.lines["line-destroyer-2"].icAllocated, 3);

  const retool = validate([
    { type: "setLine", polity: "Aland", id: "line-destroyer-2", product: "truck", ic: 5 },
  ], updatedAgain);
  assert.deepEqual(retool.commands, [{ type: "setLine", polity: "Aland", id: "line-destroyer-2", product: "truck", ic: 5 }]);
  const retooled = applyLedgerCommands(JSON.parse(JSON.stringify(updatedAgain)), retool.commands, { definition });
  const retoolLine = retooled.modern.lines["line-destroyer-2"];
  assert.equal(retoolLine.product, "destroyer");
  assert.equal(retoolLine.pendingProduct, "truck");
  assert.equal(retoolLine.retoolTicksRemaining, 2, "default retoolTicks");
  assert.equal(retoolLine.icAllocated, 5);
  assert.equal(retoolLine.progressICDays, 0);
  assert.equal(retoolLine.efficiency, 0.5);
  assert.equal(retoolLine.status, "retooling");

  // Explicit id creation, zero ic allowed.
  const explicit = validate([{ type: "setLine", polity: "Aland", id: "fleet-line", product: "truck", ic: 0 }]);
  assert.deepEqual(explicit.commands, [{ type: "setLine", polity: "Aland", id: "fleet-line", product: "truck", ic: 0 }]);
  assert.deepEqual(explicit.rejected, []);
  const withFleet = applyLedgerCommands(JSON.parse(JSON.stringify(state)), explicit.commands, { definition });
  assert.equal(withFleet.modern.lines["fleet-line"].icAllocated, 0);
  assert.equal(withFleet.modern.lines["fleet-line"].status, "active");

  // Rejections: bad product, bad ic, bad id, wrong owner, unknown cancel target.
  const bad = validate([
    { type: "setLine", polity: "Aland", product: "no-such-product", ic: 1 },
    { type: "setLine", polity: "Aland", product: "truck", ic: -1 },
    { type: "setLine", polity: "Aland", product: "truck", ic: NaN },
    { type: "setLine", polity: "Aland", product: "truck" },
    { type: "setLine", polity: "Nowhere", product: "truck", ic: 1 },
    { type: "setLine", polity: "Aland", id: "bad id!", product: "truck", ic: 1 },
    { type: "setLine", polity: "Borland", id: "fleet-line", product: "truck", ic: 1 },
    { type: "cancelLine", polity: "Aland", id: "missing-line" },
    { type: "cancelLine", polity: "Borland", id: "fleet-line" },
    { type: "cancelLine", polity: "Aland" },
  ], withFleet);
  assert.equal(bad.commands.length, 0);
  assert.equal(bad.rejected.length, 10);
  assert.deepEqual(bad.rejected.map((entry) => entry.index), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.match(bad.rejected[0].reason, /unknown product "no-such-product"/);
  assert.match(bad.rejected[1].reason, /ic must be a non-negative finite number/);
  assert.match(bad.rejected[2].reason, /ic must be a non-negative finite number/);
  assert.match(bad.rejected[3].reason, /ic must be a non-negative finite number/);
  assert.match(bad.rejected[4].reason, /unknown polity "Nowhere"/);
  assert.match(bad.rejected[5].reason, /line id must start with a letter/);
  assert.match(bad.rejected[6].reason, /line "fleet-line" is not owned by "Borland"/);
  assert.match(bad.rejected[7].reason, /unknown line "missing-line"/);
  assert.match(bad.rejected[8].reason, /line "fleet-line" is not owned by "Borland"/);
  assert.match(bad.rejected[9].reason, /unknown line/);

  // Accepted cancelLine removes the line and carries a receipt.
  const cancel = validate([{ type: "cancelLine", polity: "Aland", id: "fleet-line" }], withFleet);
  assert.deepEqual(cancel.commands, [{ type: "cancelLine", polity: "Aland", id: "fleet-line" }]);
  assert.deepEqual(cancel.rejected, []);
  const cancelled = applyLedgerCommands(JSON.parse(JSON.stringify(withFleet)), cancel.commands, { definition });
  assert.equal(cancelled.modern.lines["fleet-line"], undefined);

  // A legacy definition rejects line commands with the existing receipt shape.
  const legacyRaw = rawModern();
  delete legacyRaw.modern;
  const legacyDefinition = normalizeEconomyDefinition(legacyRaw, { mapFacts: FACTS });
  const legacyState = createEconomyState(legacyDefinition, { startDate: "2030-01-01" });
  const legacyValidate = validateLedgerCommands([
    { type: "setLine", polity: "Aland", product: "truck", ic: 1 },
    { type: "cancelLine", polity: "Aland", id: "line-x-1" },
  ], legacyDefinition, { state: legacyState, mapFacts: FACTS });
  assert.equal(legacyValidate.commands.length, 0);
  assert.equal(legacyValidate.rejected.length, 2);
  assert.match(legacyValidate.rejected[0].reason, /setLine needs a modern economy definition/);
  assert.match(legacyValidate.rejected[1].reason, /cancelLine needs a modern economy definition/);
});

test("rejected line commands in a tick produce receipts and command_rejected bottlenecks; valid ones apply before production", () => {
  const fixture = destroyerFixture();
  const out = run(fixture, 1, {
    commands: [
      { type: "setLine", polity: "Aland", product: "no-such-product", ic: 10 },
      { type: "setLine", polity: "Aland", product: "destroyer", ic: -4 },
      { type: "cancelLine", polity: "Aland", id: "line-missing-1" },
      { type: "setLine", polity: "Aland", product: "destroyer", ic: 10 },
    ],
  });
  assert.equal(out.report.rejectedCommands.length, 3);
  assert.deepEqual(out.report.rejectedCommands.map((entry) => ({ index: entry.index, type: entry.type })), [
    { index: 0, type: "setLine" }, { index: 1, type: "setLine" }, { index: 2, type: "cancelLine" },
  ]);
  assert.ok(out.state.modern.lines["line-destroyer-1"], "the valid command was applied in the same tick");
  assert.equal(out.state.modern.lines["line-destroyer-1"].last.workICDays, 150);
  const rejected = out.state.polities.Aland.bottlenecks.filter((entry) => entry.code === "command_rejected");
  assert.equal(rejected.length, 3);
  assert.ok(rejected.every((entry) => /^Order rejected: /.test(entry.message)));
  assert.ok(out.events.some((event) => event.code === "command_rejected" && event.title === "Ledger order rejected"));
});

// ---------------------------------------------------------------------------
// 11. Forecast / commit / replay round-trip for modern state
// ---------------------------------------------------------------------------

test("modern forecast commits identically, replays, stays idempotent and rejects stale bases", () => {
  const fixture = destroyerFixture();
  const before = JSON.stringify(fixture.state);
  const options = {
    definition: fixture.definition,
    state: fixture.state,
    mapFacts: fixture.facts,
    fromDate: "2030-01-01",
    toDate: "2030-04-01",
    mode: "constrained",
    commands: [{ type: "setLine", polity: "Aland", product: "destroyer", ic: 10 }],
  };
  const first = forecastEconomy(options);
  const second = forecastEconomy(options);
  assert.equal(JSON.stringify(fixture.state), before, "forecast never mutates the base state");
  assert.deepEqual(first.state, second.state);
  assert.deepEqual(first.events, second.events);
  assert.deepEqual(first.reports, second.reports);
  assert.equal(first.forecast.ticks, 3);
  assert.equal(first.state.ticks, 3);
  assert.equal(first.reports.length, 3);
  assert.equal(first.state.lastCommittedKey, "", "forecast alone does not mark the state committed");

  // Modern state advances through the skip: ticks 1-3 add 150 + 174 + 198 IC-days.
  const line = first.state.modern.lines["line-destroyer-1"];
  assert.equal(line.progressICDays, 522);
  assert.equal(line.efficiency, 0.74);
  assert.equal(line.status, "active");
  assert.equal(first.state.modern.polities.Aland.factory.usedIC, 10);
  assert.equal(first.state.history.length, 3);
  assert.equal(first.reports[0].modern.lines["line-destroyer-1"].progressICDays, 150);
  assert.equal(first.reports[1].modern.lines["line-destroyer-1"].progressICDays, 324);
  assert.equal(first.reports[2].modern.lines["line-destroyer-1"].progressICDays, 522);

  const forecast = first.forecast;
  const committed = commitEconomyForecast({ state: fixture.state, definition: fixture.definition, forecast });
  assert.equal(committed.committed, true);
  assert.equal(committed.alreadyCommitted, false);
  assert.equal(committed.state.ticks, 3);
  assert.equal(committed.state.lastCommittedKey, forecast.key);
  assert.deepEqual(committed.events, first.events);
  assert.deepEqual({ ...committed.state, lastCommittedKey: "" }, first.state, "only the commit marker differs from the forecast state");
  assert.deepEqual(committed.state.modern, first.state.modern, "modern lines/metrics/stockpiles survive commit normalization");

  // Re-committing the same forecast on the committed state is a no-op with no new events.
  const again = commitEconomyForecast({ state: committed.state, definition: fixture.definition, forecast });
  assert.equal(again.committed, false);
  assert.equal(again.alreadyCommitted, true);
  assert.deepEqual(again.state, committed.state);
  assert.deepEqual(again.events, []);

  // Replay from the original base yields the identical committed state.
  const replay = commitEconomyForecast({ state: fixture.state, definition: fixture.definition, forecast });
  assert.equal(replay.committed, true);
  assert.deepEqual(replay.state, committed.state);
  assert.deepEqual(replay.events, committed.events);

  // State JSON round-trip is a fixed point (lines, last record, metrics, stockpile, history).
  const saved = normalizeEconomyState(JSON.parse(JSON.stringify(committed.state)), fixture.definition);
  assert.deepEqual(saved, committed.state, "modern state round-trips through JSON and normalize");

  // Equipment stockpile survives commit; further ticks continue from banked progress.
  const resumed = run({ ...fixture, state: committed.state }, 4);
  assert.equal(resumed.state.ticks, 4);
  assert.equal(resumed.state.lastCommittedKey, forecast.key, "a tick copies the base state's commit marker until the next commit");

  // advanceEconomy (forecast + commit) works on modern state; an old forecast is then stale.
  const advanced = advanceEconomy({
    definition: fixture.definition,
    state: committed.state,
    mapFacts: fixture.facts,
    fromDate: "2030-04-01",
    toDate: "2030-05-01",
    mode: "constrained",
  });
  assert.equal(advanced.committed, true);
  assert.equal(advanced.state.ticks, 4);
  assert.equal(advanced.forecast.ticks, 1);
  assert.ok(advanced.state.modern.lines["line-destroyer-1"].progressICDays > 522);
  assert.throws(
    () => commitEconomyForecast({ state: advanced.state, definition: fixture.definition, forecast }),
    /stale/,
  );
});

// ---------------------------------------------------------------------------
// Stage 3 control rights: captured sites operate for their controller
// ---------------------------------------------------------------------------

const stage3Facts = ({ controllers = {}, sovereigns = {} } = {}) => buildMapFacts({
  regions: syntheticRegionsFeatureCollection(),
  world: { ...SYNTHETIC_WORLD, regionOwnershipOverrides: controllers, regionSovereigntyOverrides: sovereigns },
});

test("Stage 3: an enclave token (token.controller = captor = owner) operates for its captor while the region is still held by the defender — no occupation, no destruction roll", () => {
  const fixture = build({
    modern: { captureDestructionChance: 1 },
    instances: [{ id: "ali-office", type: "office", region: "reg-ali-2", capacity: 1, owner: "Borland", label: "Enclave Office" }],
    polities: [aland(), borland()],
  });
  const facts = stage3Facts({ controllers: { "reg-ali-2": "Aland" }, sovereigns: { "reg-ali-2": "Aland" } });
  // Reconciliation's result: the enclave token's owner and recorded controller
  // are the captor, while the region controller is still the defender.
  const base = {
    ...fixture.state,
    tokens: {
      ...fixture.state.tokens,
      "ali-office": { ...fixture.state.tokens["ali-office"], owner: "Borland", explicitOwner: true, controller: "Borland", capturedBy: "Borland" },
    },
  };
  const out = tickEconomy({ definition: fixture.definition, state: base, mapFacts: facts, mode: "constrained", date: dateAt(1) });
  const token = out.state.tokens["ali-office"];
  assert.ok(token, "no capture-destruction roll (chance 1 would destroy a legacy occupation)");
  assert.equal(token.owner, "Borland");
  assert.equal(token.controller, "Borland");
  assert.equal(token.capturedBy, "Borland");
  assert.equal(Object.prototype.hasOwnProperty.call(token, "occupiedBy"), false, "not occupied");
  assert.equal(out.events.some((event) => event.code === "site_destroyed" || event.code === "site_captured"), false);
  assert.ok(out.state.modern.polities.Borland.gdpMonthly > 0, "the captured office produces GDP for the captor");
  assert.equal(out.state.modern.polities.Aland.gdpMonthly, 0, "the sovereign no longer draws GDP from the enclave");

  // The controller metadata survives a tick normalization and the next tick
  // still runs the enclave for its captor (round-trip through the ledger).
  const second = tickEconomy({ definition: fixture.definition, state: out.state, mapFacts: facts, mode: "constrained", date: dateAt(2) });
  assert.ok(second.state.tokens["ali-office"], "the enclave survives the next tick");
  assert.equal(Object.prototype.hasOwnProperty.call(second.state.tokens["ali-office"], "occupiedBy"), false);
  assert.equal(second.state.tokens["ali-office"].controller, "Borland");
  assert.equal(second.events.some((event) => event.code === "site_destroyed"), false);
  assert.ok(second.state.modern.polities.Borland.gdpMonthly > 0);
});

test("Stage 3: a captured token in a fully controlled region (controller = owner, sovereign = old owner) operates for the controller with no destruction roll", () => {
  const fixture = build({
    modern: { captureDestructionChance: 1 },
    instances: [{ id: "ali-office", type: "office", region: "reg-ali-2", capacity: 1, owner: "Borland", label: "Captured Office" }],
    polities: [aland(), borland()],
  });
  // Full control by Borland; sovereignty stays Aland.
  const facts = stage3Facts({ controllers: { "reg-ali-2": "Borland" }, sovereigns: { "reg-ali-2": "Aland" } });
  const base = {
    ...fixture.state,
    tokens: {
      ...fixture.state.tokens,
      "ali-office": { ...fixture.state.tokens["ali-office"], owner: "Borland", explicitOwner: true, controller: "Borland", capturedBy: "Borland" },
    },
  };
  const out = tickEconomy({ definition: fixture.definition, state: base, mapFacts: facts, mode: "constrained", date: dateAt(1) });
  const token = out.state.tokens["ali-office"];
  assert.ok(token, "the captured building survives (no Rule 2 capture-destruction roll)");
  assert.equal(token.owner, "Borland");
  assert.equal(token.explicitOwner, true);
  assert.equal(Object.prototype.hasOwnProperty.call(token, "occupiedBy"), false);
  assert.equal(out.events.some((event) => event.code === "site_destroyed" || event.code === "site_captured"), false, "no second capture event for a building already held by the controller");
  assert.ok(out.state.modern.polities.Borland.gdpMonthly > 0, "the controller runs the captured office");
  assert.equal(out.state.modern.polities.Aland.gdpMonthly, 0);
});

test("Stage 3: the legacy foreign-occupier rule is unchanged for a token still owned by the sovereign with no capture metadata", () => {
  const fixture = build({
    modern: { captureDestructionChance: 0 },
    instances: [{ id: "ali-office", type: "office", region: "reg-ali-2", capacity: 1, owner: "Aland", label: "Occupied Office" }],
    polities: [aland(), borland()],
  });
  // Foreign controller, sovereign owner, no token.controller/capturedBy.
  const facts = stage3Facts({ controllers: { "reg-ali-2": "Borland" }, sovereigns: { "reg-ali-2": "Aland" } });
  const out = tickEconomy({ definition: fixture.definition, state: fixture.state, mapFacts: facts, mode: "constrained", date: dateAt(1) });
  const token = out.state.tokens["ali-office"];
  assert.equal(token.owner, "Aland");
  assert.equal(token.occupiedBy, "Borland", "still occupied by the foreign controller");
  assert.equal(token.flows.capacityUsed, 0, "occupied building stays idle");
  assert.equal(out.state.modern.polities.Aland.gdpMonthly, 0);
  assert.equal(out.state.modern.polities.Borland.gdpMonthly, 0);
  assert.equal(out.events.some((event) => event.code === "site_destroyed"), false);
});
