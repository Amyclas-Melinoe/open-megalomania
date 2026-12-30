/*! Open Megalomania — fork engine: generic token inputs / office electricity tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
import test from "node:test";
import assert from "node:assert/strict";
import { buildMapFacts } from "../map/mapFacts.js";
import { SYNTHETIC_WORLD, syntheticRegionsFeatureCollection } from "../map/syntheticMap.js";
import { normalizeEconomyDefinition } from "./definitions.js";
import { createEconomyState } from "./state.js";
import { tickEconomy } from "./tick.js";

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
    inputs: {}, outputKind: "stockpile",
  },
];

const defaultTokenTypes = (patch = {}) => {
  const types = [
    {
      id: "office", label: "Office / City", role: "office", markerKind: "office district", priority: 60,
      inputs: [{ resource: "electricity", perCapacity: 10 }], buildCost: 0, buildTicks: 0,
    },
    {
      id: "welfare", label: "Welfare / Services", role: "welfare", markerKind: "welfare site", priority: 70,
      laborPerCapacity: 500, inputs: [{ resource: "electricity", perCapacity: 30 }], buildCost: 0, buildTicks: 0,
    },
    {
      id: "factory", label: "Factory", role: "factory", markerKind: "factory", priority: 40,
      inputs: [{ resource: "electricity", perCapacity: 25 }], buildCost: 0, buildTicks: 0,
    },
    {
      id: "power", label: "Power Plant", role: "transform", markerKind: "power plant", output: "electricity",
      outputPerCapacity: 1000, inputs: [{ resource: "fuel", perCapacity: 20 }], laborPerCapacity: 150, priority: 100,
      buildCost: 0, buildTicks: 0,
    },
    {
      id: "metal_mine", label: "Metal Mine", role: "source", markerKind: "mine", output: "metals",
      outputPerCapacity: 5000, inputs: [{ resource: "electricity", perCapacity: 50 }], laborPerCapacity: 200,
      priority: 80, buildCost: 0, buildTicks: 0,
    },
    {
      id: "rare_mine", label: "Rare-materials Mine", role: "source", markerKind: "mine", output: "rare_materials",
      outputPerCapacity: 500, inputs: [{ resource: "electricity", perCapacity: 60 }], laborPerCapacity: 200,
      priority: 78, buildCost: 0, buildTicks: 0,
    },
    {
      id: "oilfield", label: "Oil / Gas Field", role: "source", markerKind: "oil field", output: "fuel",
      outputPerCapacity: 5000, inputs: [{ resource: "electricity", perCapacity: 30 }], laborPerCapacity: 150,
      priority: 82, buildCost: 0, buildTicks: 0,
    },
  ];
  return types.map((type) => ({ ...type, ...(patch[type.id] ?? {}) }));
};

const aland = (patch = {}) => ({
  polity: "Aland",
  population: 1000000,
  treasury: 1000000000,
  debt: 0,
  stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 100 },
  policies: { taxRate: 0.28, spendingPerCapita: 0 },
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
  ...rest
} = {}) => ({
  version: 1,
  id: "modern-inputs-test-v1",
  label: "Modern inputs test economy",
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
  tokens: { types: clone(tokenTypes), instances: clone(instances) },
  modern: modern === null ? null : { equipment: clone(equipment), ...clone(modern) },
  ...rest,
});

const build = (options = {}) => {
  const definition = normalizeEconomyDefinition(rawModern(options), { mapFacts: FACTS });
  const state = createEconomyState(definition, { startDate: "2030-01-01" });
  return { facts: FACTS, definition, state };
};

const dateAt = (tickNumber) => new Date(Date.UTC(2030, 0, 1 + 30 * tickNumber)).toISOString().slice(0, 10);

const run = (fixture, tickNumber = 1, { commands = [], mode = "constrained", state = fixture.state } = {}) => tickEconomy({
  definition: fixture.definition,
  state,
  mapFacts: fixture.facts,
  mode,
  date: dateAt(tickNumber),
  commands,
});

// ---------------------------------------------------------------------------
// 1. Office electricity: full, limited, and cut
// ---------------------------------------------------------------------------

test("office electricity limits office capacity, housing, GDP and population growth", () => {
  // Full power: 1 IC/day? No: 0.01 power capacity would be 10 MWh; capacity 1
  // gives 1,000 MWh and covers both office capacity units (20 MWh).
  const full = build({
    polities: [aland({ population: 80000, stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 100 } })],
    instances: [
      { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 2 },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1 },
    ],
  });
  const fullOut = run(full);
  const fullRow = fullOut.state.modern.polities.Aland;
  assert.equal(fullRow.officeWorkers, 79850, "workforce 80,000 - 150 power workers, under the 100,000 housing cap");
  assert.equal(fullRow.gdpMonthly, 133083333.33, "79,850 x 20,000 / 12");
  assert.equal(fullRow.taxRevenue, 37263333.33);
  assert.equal(fullRow.welfare.housingCapacity, 100000);
  assert.equal(fullRow.welfare.populationBefore, 80000);
  assert.equal(fullRow.welfare.populationAfter, 80040, "80,000 x 1.0005, below the 100,000 housing cap");
  assert.equal(fullOut.state.polities.Aland.population, 80040);
  const fullOffice = fullOut.state.tokens["ali-office"].flows;
  assert.deepEqual(fullOffice, {
    capacity: 2, capacityUsed: 2, output: 0, inputs: { electricity: 20 }, laborUsed: 79850,
    lostToLabor: 0, lostToInputs: { electricity: 0 }, lostToReserve: 0,
  });
  assert.equal(fullOut.state.polities.Aland.flows.consumed.electricity, 20, "office draws 10 MWh per capacity");
  assert.equal(fullOut.state.polities.Aland.flows.discarded.electricity, 980);
  assert.equal(fullRow.costCentreWorkers, 150);

  // Partial power: only 10 MWh reaches the grid, so the office is capped at
  // capacity 1 (50,000 housing) even though its site is capacity 2.
  const limited = build({
    polities: [aland({ population: 80000, stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 100 } })],
    instances: [
      { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 2 },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 0.01 },
    ],
  });
  const limitedOut = run(limited);
  const limitedRow = limitedOut.state.modern.polities.Aland;
  assert.equal(limitedRow.officeWorkers, 50000, "housing is input-limited to 1 capacity x 50,000 people");
  assert.equal(limitedRow.gdpMonthly, 83333333.33, "50,000 powered office workers x 20,000 / 12");
  assert.equal(limitedRow.taxRevenue, 23333333.33);
  assert.equal(limitedRow.welfare.housingCapacity, 50000);
  assert.equal(limitedRow.welfare.populationAfter, 80000, "population above the powered housing cap does not grow");
  assert.equal(limitedRow.costCentreWorkers, 1.5, "only the 0.01-capacity power plant is staffed: 150 x 0.01");
  assert.equal(limitedRow.unemployed, 80000 - 50000 - 1.5);
  const limitedOffice = limitedOut.state.tokens["ali-office"].flows;
  assert.equal(limitedOffice.capacity, 2);
  assert.equal(limitedOffice.capacityUsed, 1);
  assert.equal(limitedOffice.inputs.electricity, 10);
  assert.equal(limitedOffice.lostToInputs.electricity, 1, "1 of 2 capacity is unpowered");
  assert.equal(limitedOffice.laborUsed, 50000, "all 50,000 office workers sit on the powered capacity");
  assert.equal(limitedOut.state.polities.Aland.flows.consumed.electricity, 10);
  assert.equal(limitedOut.state.polities.Aland.flows.discarded.electricity, 0);
  const officeShortage = limitedOut.state.polities.Aland.bottlenecks.find((entry) => entry.code === "input_shortage");
  assert.deepEqual(
    {
      code: officeShortage.code, resource: officeShortage.resource, sector: officeShortage.sector,
      token: officeShortage.token, amount: officeShortage.amount, polity: officeShortage.polity,
    },
    { code: "input_shortage", resource: "electricity", sector: "office", token: "ali-office", amount: 1, polity: "Aland" },
  );
  assert.match(officeShortage.message, /Office \/ City lost 1 capacity for want of Electricity/);
  assert.ok(limitedOut.events.some((event) => event.code === "input_shortage" && event.title === "Ledger input shortage"));

  // No power at all: the city cannot house or employ its capacity.
  const dark = build({
    polities: [aland({ population: 80000, stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 0 } })],
    instances: [{ id: "ali-office", type: "office", region: "reg-ali-1", capacity: 2 }],
  });
  const darkOut = run(dark);
  const darkRow = darkOut.state.modern.polities.Aland;
  assert.equal(darkRow.officeWorkers, 0);
  assert.equal(darkRow.gdpMonthly, 0);
  assert.equal(darkRow.taxRevenue, 0);
  assert.equal(darkRow.unemployed, 80000);
  assert.equal(darkRow.welfare.housingCapacity, 0);
  assert.equal(darkRow.welfare.populationAfter, 80000, "no powered housing: the base growth cap does not apply");
  assert.deepEqual(darkOut.state.tokens["ali-office"].flows, {
    capacity: 2, capacityUsed: 0, output: 0, inputs: { electricity: 0 }, laborUsed: 0,
    lostToLabor: 0, lostToInputs: { electricity: 2 }, lostToReserve: 0,
  });
  assert.equal(darkOut.state.polities.Aland.flows.consumed.electricity, 0);
  assert.equal(darkOut.state.polities.Aland.flows.discarded.electricity, 0);
  const darkShortage = darkOut.state.polities.Aland.bottlenecks.find((entry) => entry.code === "input_shortage");
  assert.equal(darkShortage.token, "ali-office");
  assert.equal(darkShortage.resource, "electricity");
  assert.equal(darkShortage.amount, 2);
});

test("token consumers run in priority order: power first, then mines, offices, and the factory pool last", () => {
  const fixture = build({
    polities: [aland({ population: 1000000, stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 100 } })],
    instances: [
      { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 5 },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 0.1 },
      { id: "ali-metal", type: "metal_mine", region: "reg-ali-2", capacity: 1 },
      { id: "ali-factory", type: "factory", region: "reg-ali-2", capacity: 2 },
    ],
  });
  const out = run(fixture, 1, { commands: [{ type: "setLine", polity: "Aland", product: "widget", ic: 2 }] });
  // 0.1 power capacity makes 100 MWh from 2 t fuel: metal mine (priority 80)
  // draws 50, office (priority 60) draws 50, leaving none for the factory pool
  // (priority 40), which is therefore idle.
  const power = out.state.tokens["ali-power"].flows;
  assert.equal(power.capacityUsed, 0.1);
  assert.equal(power.output, 100);
  assert.equal(power.inputs.fuel, 2);
  assert.equal(power.laborUsed, 15);
  const mine = out.state.tokens["ali-metal"].flows;
  assert.equal(mine.capacityUsed, 1);
  assert.equal(mine.inputs.electricity, 50, "the mine sits above the office and gets its power first");
  assert.equal(mine.output, 5000);
  const office = out.state.tokens["ali-office"].flows;
  assert.equal(office.capacityUsed, 5);
  assert.equal(office.inputs.electricity, 50);
  assert.equal(office.laborUsed, 250000);
  assert.equal(office.lostToInputs.electricity, 0);
  const factory = out.state.tokens["ali-factory"].flows;
  assert.equal(factory.capacityUsed, 0, "the factory pool runs after the office and finds no electricity");
  assert.equal(factory.inputs.electricity, 0);
  assert.equal(factory.lostToInputs.electricity, 2);
  assert.equal(factory.laborUsed, 0);

  const row = out.state.modern.polities.Aland;
  assert.equal(row.factory.capacityIC, 2);
  assert.equal(row.factory.allocatedIC, 2);
  assert.equal(row.factory.usedIC, 0);
  assert.equal(row.factory.workers, 0);
  assert.equal(row.welfare.housingCapacity, 250000);
  assert.equal(row.officeWorkers, 250000);
  assert.equal(row.gdpMonthly, 416666666.67);
  assert.equal(out.state.modern.lines["line-widget-1"].last.workICDays, 0);
  assert.equal(out.state.modern.lines["line-widget-1"].last.workers, 0);

  const consumed = out.state.polities.Aland.flows;
  assert.equal(consumed.consumed.electricity, 100, "metal mine 50 + office 50");
  assert.equal(consumed.discarded.electricity, 0);
  assert.equal(consumed.output.electricity, 100);
  const bottlenecks = out.state.polities.Aland.bottlenecks;
  assert.equal(bottlenecks.length, 1);
  assert.deepEqual(
    {
      code: bottlenecks[0].code, resource: bottlenecks[0].resource, sector: bottlenecks[0].sector,
      token: bottlenecks[0].token, amount: bottlenecks[0].amount,
    },
    { code: "input_shortage", resource: "electricity", sector: "factory", token: "ali-factory", amount: 2 },
  );
});

test("a scenario can reorder consumption by changing priorities: office above power gets no electricity", () => {
  const tokenTypes = defaultTokenTypes({
    office: { id: "office", label: "Office / City", role: "office", priority: 110, inputs: [{ resource: "electricity", perCapacity: 10 }], buildCost: 0, buildTicks: 0 },
  });
  const fixture = build({
    tokenTypes,
    polities: [aland({ population: 80000, stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 100 } })],
    instances: [
      { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 1 },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1 },
    ],
  });
  const out = run(fixture);
  const row = out.state.modern.polities.Aland;
  // Office (priority 110) consumes before power (priority 100) produces, so the
  // plan gives it zero usable capacity and it cannot house or employ anyone.
  assert.equal(out.state.tokens["ali-office"].flows.capacityUsed, 0);
  assert.equal(out.state.tokens["ali-office"].flows.lostToInputs.electricity, 1);
  assert.equal(out.state.tokens["ali-office"].flows.inputs.electricity, 0);
  assert.equal(out.state.tokens["ali-office"].flows.laborUsed, 0);
  assert.equal(row.officeWorkers, 0);
  assert.equal(row.gdpMonthly, 0);
  assert.equal(row.taxRevenue, 0);
  assert.equal(row.welfare.housingCapacity, 0);
  // Power still runs after the office, produces 1,000 MWh, and the unclaimed
  // non-storable electricity is discarded.
  const power = out.state.tokens["ali-power"].flows;
  assert.equal(power.capacityUsed, 1);
  assert.equal(power.output, 1000);
  assert.equal(out.state.polities.Aland.flows.output.electricity, 1000);
  assert.equal(out.state.polities.Aland.flows.consumed.electricity, 0);
  assert.equal(out.state.polities.Aland.flows.discarded.electricity, 1000);
  assert.equal(row.costCentreWorkers, 150);
  assert.ok(out.state.polities.Aland.bottlenecks.some((entry) => (
    entry.code === "input_shortage" && entry.sector === "office" && entry.resource === "electricity"
  )));
});

// ---------------------------------------------------------------------------
// 2. Generic inputs are data: any resource, any role
// ---------------------------------------------------------------------------

test("generic inputs are scenario data: offices can consume parts and the tightest input caps capacity", () => {
  // Offices on parts instead of electricity: no role special-casing.
  const partsOfficeTypes = defaultTokenTypes({
    office: { id: "office", label: "Office / City", role: "office", priority: 60, inputs: [{ resource: "parts", perCapacity: 2 }], buildCost: 0, buildTicks: 0 },
  });
  const partsFixture = build({
    tokenTypes: partsOfficeTypes,
    polities: [aland({ population: 100000, stocks: { metals: 0, rare_materials: 0, parts: 5, fuel: 0 } })],
    instances: [{ id: "ali-office", type: "office", region: "reg-ali-1", capacity: 3 }],
  });
  const partsOut = run(partsFixture);
  const partsRow = partsOut.state.modern.polities.Aland;
  assert.equal(partsRow.welfare.housingCapacity, 125000, "5 parts / 2 per capacity = 2.5 office capacity");
  assert.equal(partsRow.officeWorkers, 100000);
  assert.equal(partsRow.gdpMonthly, 166666666.67);
  assert.equal(partsRow.taxRevenue, 46666666.67);
  const office = partsOut.state.tokens["ali-office"].flows;
  assert.equal(office.capacityUsed, 2.5);
  assert.equal(office.inputs.parts, 5);
  assert.equal(office.lostToInputs.parts, 0.5);
  assert.equal(office.laborUsed, 100000);
  assert.equal(partsOut.state.polities.Aland.stocks.parts, 0);
  assert.equal(partsOut.state.polities.Aland.flows.consumed.parts, 5);
  const shortage = partsOut.state.polities.Aland.bottlenecks.find((entry) => entry.code === "input_shortage");
  assert.equal(shortage.resource, "parts");
  assert.equal(shortage.token, "ali-office");
  assert.equal(shortage.amount, 0.5);

  // A transform token with two inputs is limited by the tightest ratio.
  const multiTypes = [
    ...defaultTokenTypes(),
    {
      id: "steel", label: "Steel Mill", role: "transform", markerKind: "mill", output: "metals",
      outputPerCapacity: 100, inputs: [{ resource: "fuel", perCapacity: 40 }, { resource: "parts", perCapacity: 20 }],
      laborPerCapacity: 0, priority: 90, buildCost: 0, buildTicks: 0,
    },
  ];
  const multiFixture = build({
    tokenTypes: multiTypes,
    polities: [aland({ population: 1000, stocks: { metals: 0, rare_materials: 0, parts: 100, fuel: 100 } })],
    instances: [{ id: "ali-steel", type: "steel", region: "reg-ali-1", capacity: 3 }],
  });
  const multiOut = run(multiFixture);
  const steel = multiOut.state.tokens["ali-steel"].flows;
  // Capacity 3 needs 120 fuel (stock 100 -> 2.5) and 60 parts (stock 100 -> 5).
  assert.equal(steel.capacity, 3);
  assert.equal(steel.capacityUsed, 2.5);
  assert.equal(steel.output, 250, "2.5 capacity x 100 per capacity");
  assert.deepEqual(steel.inputs, { fuel: 100, parts: 50 });
  assert.deepEqual(steel.lostToInputs, { fuel: 0.5, parts: 0 });
  assert.equal(steel.laborUsed, 0);
  assert.equal(multiOut.state.polities.Aland.stocks.fuel, 0);
  assert.equal(multiOut.state.polities.Aland.stocks.parts, 50);
  assert.equal(multiOut.state.polities.Aland.stocks.metals, 250);
  assert.equal(multiOut.state.polities.Aland.flows.consumed.fuel, 100);
  assert.equal(multiOut.state.polities.Aland.flows.consumed.parts, 50);
  assert.equal(multiOut.state.polities.Aland.flows.output.metals, 250);
  const multiShortage = multiOut.state.polities.Aland.bottlenecks.filter((entry) => entry.code === "input_shortage");
  assert.equal(multiShortage.length, 1, "only the binding input reports a shortage");
  assert.equal(multiShortage[0].resource, "fuel");
  assert.equal(multiShortage[0].sector, "steel");
  assert.equal(multiShortage[0].token, "ali-steel");
  assert.equal(multiShortage[0].amount, 0.5);
});

test("factory pool inputs stay pool-level after the token pass and may name any resource", () => {
  // Factory running on parts (10 per capacity): 10 parts in store for a
  // capacity-2 factory -> theta 0.5, so only 1 IC/day of the pool is staffed.
  const tokenTypes = defaultTokenTypes({
    factory: { id: "factory", label: "Factory", role: "factory", priority: 40, inputs: [{ resource: "parts", perCapacity: 10 }], buildCost: 0, buildTicks: 0 },
  });
  const fixture = build({
    tokenTypes,
    polities: [aland({ population: 100000, stocks: { metals: 0, rare_materials: 0, parts: 10, fuel: 0 } })],
    instances: [{ id: "ali-factory", type: "factory", region: "reg-ali-2", capacity: 2 }],
  });
  const out = run(fixture, 1, { commands: [{ type: "setLine", polity: "Aland", product: "widget", ic: 2 }] });
  const row = out.state.modern.polities.Aland;
  const factory = out.state.tokens["ali-factory"].flows;
  assert.equal(row.factory.capacityIC, 2);
  assert.equal(row.factory.allocatedIC, 2);
  assert.equal(row.factory.usedIC, 1, "2 IC/day requested, half of the pool is powered");
  assert.equal(row.factory.workers, 50, "1 IC/day x 50 workers");
  assert.equal(factory.capacityUsed, 1);
  assert.equal(factory.laborUsed, 50);
  assert.equal(factory.inputs.parts, 10);
  assert.equal(factory.lostToInputs.parts, 1, "1 capacity lost for want of parts");
  assert.equal(out.state.polities.Aland.stocks.parts, 0);
  assert.equal(out.state.polities.Aland.flows.consumed.parts, 10);
  const line = out.state.modern.lines["line-widget-1"];
  assert.equal(line.last.workICDays, 15, "1 IC/day x 0.5 efficiency x 30 days");
  assert.equal(line.last.workers, 50);
  assert.equal(line.last.payroll, 45833.33);
  assert.equal(row.costCentreWorkers, 50);
  assert.equal(row.payroll, 45833.33);
  const shortage = out.state.polities.Aland.bottlenecks.find((entry) => entry.code === "input_shortage");
  assert.deepEqual(
    { resource: shortage.resource, sector: shortage.sector, token: shortage.token, amount: shortage.amount },
    { resource: "parts", sector: "factory", token: "ali-factory", amount: 1 },
  );
});

// ---------------------------------------------------------------------------
// 3. Offices are not scaled by the funded ratio; other roles keep their inputs
// ---------------------------------------------------------------------------

test("office capacity is not scaled by the funded ratio; GDP/tax follow the planned powered capacity while payroll is short", () => {
  // Office on parts (no power plant) with a welfare site whose payroll cannot
  // be funded: fundedRatio is 0, cost-centre welfare work stops, but the
  // office's input-limited capacity (and GDP/tax estimate) is not scaled.
  const tokenTypes = defaultTokenTypes({
    office: { id: "office", label: "Office / City", role: "office", priority: 60, inputs: [{ resource: "parts", perCapacity: 10 }], buildCost: 0, buildTicks: 0 },
    welfare: { id: "welfare", label: "Welfare / Services", role: "welfare", priority: 70, laborPerCapacity: 500, inputs: [], buildCost: 0, buildTicks: 0 },
  });
  const fixture = build({
    tokenTypes,
    polities: [aland({
      population: 100000,
      treasury: 0,
      stocks: { metals: 0, rare_materials: 0, parts: 100, fuel: 0 },
      policies: { taxRate: 0, spendingPerCapita: 0 },
    })],
    instances: [
      { id: "ali-office", type: "office", region: "reg-ali-1", capacity: 1 },
      { id: "ali-welfare", type: "welfare", region: "reg-ali-2", capacity: 1 },
    ],
  });
  const out = run(fixture);
  const row = out.state.modern.polities.Aland;
  assert.equal(row.fundedRatio, 0);
  assert.equal(row.costCentreWorkers, 0, "unfunded welfare staff do no work");
  assert.equal(row.payroll, 0);
  assert.equal(row.officeWorkers, 50000, "office jobs are not scaled by fundedRatio");
  assert.equal(row.gdpMonthly, 83333333.33);
  assert.equal(row.taxRevenue, 0, "zero tax rate");
  assert.equal(out.state.polities.Aland.stocks.parts, 90, "the office still consumes its input");

  const office = out.state.tokens["ali-office"].flows;
  assert.equal(office.capacityUsed, 1, "office is not scaled by fundedRatio");
  assert.equal(office.inputs.parts, 10);
  assert.equal(office.lostToInputs.parts, 0);
  assert.equal(office.laborUsed, 50000);
  const welfare = out.state.tokens["ali-welfare"].flows;
  assert.equal(welfare.capacityUsed, 0, "cost-centre welfare is scaled by fundedRatio 0");
  assert.equal(welfare.laborUsed, 0);
  assert.equal(welfare.inputs.electricity, undefined, "custom welfare type has no inputs");
  assert.equal(row.welfare.coveredPeople, 0);
  assert.equal(row.welfare.housingCapacity, 50000);
  assert.equal(row.welfare.populationAfter, 100000, "population 100,000 is already above the 50,000 housing cap");
  assert.equal(row.unemployed, 50000, "100,000 - 50,000 office workers - 0 paid cost-centre workers");

  const fiscal = out.state.polities.Aland.flows.fiscal;
  assert.equal(fiscal.taxBase, 83333333.33);
  assert.equal(fiscal.plannedSpending, 458333.33, "500 planned welfare staff x (0.55 x 20,000 / 12)");
  assert.equal(fiscal.actualSpending, 0);
  const codes = out.state.polities.Aland.bottlenecks.map((entry) => entry.code);
  assert.ok(codes.includes("payroll_shortage"));
  assert.ok(codes.includes("welfare_shortfall"));
  const payrollShortage = out.state.polities.Aland.bottlenecks.find((entry) => entry.code === "payroll_shortage");
  assert.equal(payrollShortage.amount, 458333.33);
  assert.match(payrollShortage.message, /funded\)/);
});

test("welfare and source tokens still consume their declared inputs in priority order", () => {
  const fixture = build({
    polities: [aland({ population: 1000000, stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 100 } })],
    instances: [
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 0.1 },
      { id: "ali-metal", type: "metal_mine", region: "reg-ali-2", capacity: 1 },
      { id: "ali-welfare", type: "welfare", region: "reg-ali-2", capacity: 1 },
    ],
  });
  const out = run(fixture);
  // Power makes 100 MWh: metal mine (50) runs, welfare (30) runs, 20 is unused.
  const power = out.state.tokens["ali-power"].flows;
  assert.equal(power.output, 100);
  assert.equal(power.inputs.fuel, 2);
  assert.equal(power.laborUsed, 15);
  const mine = out.state.tokens["ali-metal"].flows;
  assert.equal(mine.capacityUsed, 1);
  assert.equal(mine.inputs.electricity, 50);
  assert.equal(mine.output, 5000);
  assert.equal(mine.laborUsed, 200);
  const welfare = out.state.tokens["ali-welfare"].flows;
  assert.equal(welfare.capacityUsed, 1);
  assert.equal(welfare.inputs.electricity, 30);
  assert.equal(welfare.output, 0);
  assert.equal(welfare.laborUsed, 500);
  const row = out.state.modern.polities.Aland;
  assert.equal(row.costCentreWorkers, 15 + 200 + 500);
  assert.equal(row.payroll, 655416.67);
  assert.equal(row.welfare.coveredPeople, 250000);
  assert.equal(row.welfare.coverage, 0.25);
  assert.equal(row.welfare.growthRate, 0.00075);
  assert.equal(row.welfare.populationAfter, 1000000, "no office housing: population stays put");
  assert.equal(out.state.polities.Aland.flows.consumed.electricity, 80);
  assert.equal(out.state.polities.Aland.flows.output.electricity, 100);
  assert.equal(out.state.polities.Aland.flows.discarded.electricity, 20);
  assert.equal(out.state.polities.Aland.stocks.electricity, 0);
  assert.equal(out.state.polities.Aland.bottlenecks.some((entry) => entry.code === "input_shortage"), false);

  // Scarcer power: the higher-priority mine takes all 50 MWh and welfare gets
  // none, so it covers nobody and reports the shortfall.
  const scarce = build({
    polities: [aland({ population: 1000000, stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 100 } })],
    instances: [
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 0.05 },
      { id: "ali-metal", type: "metal_mine", region: "reg-ali-2", capacity: 1 },
      { id: "ali-welfare", type: "welfare", region: "reg-ali-2", capacity: 1 },
    ],
  });
  const scarceOut = run(scarce);
  const scarceWelfare = scarceOut.state.tokens["ali-welfare"].flows;
  assert.equal(scarceOut.state.tokens["ali-metal"].flows.capacityUsed, 1);
  assert.equal(scarceOut.state.tokens["ali-metal"].flows.inputs.electricity, 50);
  assert.equal(scarceWelfare.capacityUsed, 0);
  assert.equal(scarceWelfare.lostToInputs.electricity, 1);
  assert.equal(scarceWelfare.inputs.electricity, 0);
  assert.equal(scarceWelfare.laborUsed, 0);
  assert.equal(scarceOut.state.polities.Aland.flows.consumed.electricity, 50);
  assert.equal(scarceOut.state.polities.Aland.flows.discarded.electricity, 0);
  const scarceRow = scarceOut.state.modern.polities.Aland;
  assert.equal(scarceRow.costCentreWorkers, 7.5 + 200, "power 0.05 x 150 + mine 200; welfare 0");
  assert.equal(scarceRow.payroll, 190208.33);
  assert.equal(scarceRow.welfare.coveredPeople, 0);
  assert.equal(scarceRow.welfare.coverage, 0);
  assert.equal(scarceRow.welfare.growthRate, 0.0005);
  assert.equal(scarceRow.welfare.populationAfter, 1000000);
  const welfareShortfall = scarceOut.state.polities.Aland.bottlenecks.find((entry) => entry.code === "welfare_shortfall");
  assert.ok(welfareShortfall);
  assert.equal(welfareShortfall.amount, 250000);
  const welfareShortage = scarceOut.state.polities.Aland.bottlenecks.find((entry) => entry.code === "input_shortage");
  assert.equal(welfareShortage.sector, "welfare");
  assert.equal(welfareShortage.token, "ali-welfare");
  assert.equal(welfareShortage.resource, "electricity");
  assert.equal(welfareShortage.amount, 1);
});
