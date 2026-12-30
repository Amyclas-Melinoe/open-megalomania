/*! Open Megalomania — fork engine: modern economy Ledger projection and brief tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
import test from "node:test";
import assert from "node:assert/strict";
import { LEDGER_ENGINE_PHRASE, LIMITS } from "./schema.js";
import { buildLedgerBrief, projectLedger } from "./summary.js";
import { createEconomyState } from "./state.js";

// Raw (pre-normalization) modern scenario: two polities, three equipment
// entries producing one stockpile item, one resource and one retool target.
// Constructed here so the summary tests do not depend on the preset builder or
// the modern tick; only the definition/state normalizers are exercised.
const baseDefinition = () => ({
  version: 1,
  id: "modern-summary",
  label: "Modern summary test",
  mapFingerprint: "",
  unit: { label: "Dollars", symbol: "$" },
  resources: [
    { id: "metals", label: "Metals", unit: "t", category: "material", storable: true },
    { id: "parts", label: "Parts", unit: "t", category: "part", storable: true },
    { id: "electricity", label: "Electricity", unit: "MWh", category: "energy", storable: false },
  ],
  sectors: [],
  regions: {},
  polities: [
    { polity: "Aland", population: 10000, treasury: 5000, debt: 1000, stocks: { metals: 1000, parts: 200, electricity: 0 }, policies: { taxRate: 0.25, spendingPerCapita: 0 }, variables: {} },
    { polity: "Bland", population: 4000, treasury: 800, debt: 0, stocks: { metals: 100, parts: 50, electricity: 0 }, policies: { taxRate: 0.2, spendingPerCapita: 0 }, variables: {} },
  ],
  demand: { perCapita: { metals: 0, parts: 0, electricity: 0 } },
  labor: { participation: 1 },
  fiscal: { defaultTaxRate: 0.25, defaultSpendingPerCapita: 0, monthlyInterestRate: 0.01, maxDebtPerCapita: 10000 },
  trade: { enabled: false, maxExportShare: 0, prices: { metals: 1, parts: 1, electricity: 1 } },
  tokens: { types: [], instances: [] },
  variables: [],
});

const modernDefinition = () => ({
  ...baseDefinition(),
  modern: {
    peoplePerOfficeCapacity: 50000,
    gdpPerPerson: 20000,
    gdpPerPersonByPolity: { Aland: 24000 },
    wageShare: 0.55,
    workersPerIC: 50,
    workDaysPerTick: 30,
    efficiencyStart: 0.5,
    efficiencyGainPerTick: 0.08,
    retoolTicks: 2,
    welfareCoveragePerToken: 250000,
    baseGrowthRate: 0.0005,
    welfareGrowthBonus: 0.001,
    equipment: [
      { id: "destroyer", label: "Destroyer", category: "naval", issue: "1 ship", icDays: 3600, manpower: 0, inputs: { metals: 500, parts: 100 }, outputKind: "stockpile" },
      { id: "rifle", label: "Rifle", category: "small-arms", issue: "1 battalion", icDays: 100, manpower: 0, inputs: { metals: 2, parts: 1 }, outputKind: "stockpile" },
      { id: "parts", label: "Parts", category: "part", issue: "1 t", icDays: 0.5, manpower: 0, inputs: { metals: 2 }, outputKind: "resource", outputResource: "parts" },
    ],
  },
});

const legacyDefinition = () => {
  const definition = baseDefinition();
  return definition;
};

const baseState = () => ({
  version: 1,
  definitionId: "modern-summary",
  definitionVersion: 1,
  startedAt: "2026-01-01",
  lastTickDate: "2026-01-31",
  carryDays: 0,
  ticks: 1,
  lastCommittedKey: "",
  lastTick: { date: "2026-01-31", mode: "constrained", tick: 1, advisory: false, enforced: true },
  history: [],
  polities: {
    Aland: {
      population: 10000,
      treasury: 5000,
      debt: 1000,
      stocks: { metals: 1000, parts: 200, electricity: 0 },
      policies: { taxRate: 0.25, spendingPerCapita: 0 },
      flows: {
        fiscal: { taxBase: 1600000, taxRate: 0.25, revenue: 400000, interestRate: 0.01, interestDue: 10000, interestPaid: 10000, plannedSpending: 250000, actualSpending: 250000, borrowing: 5000, financingGap: 0, sandboxSubsidy: 0, debtBefore: 1000, debtAfter: 6000 },
        labor: { available: 1500, used: 1300 },
        output: { metals: 0, parts: 20, electricity: 0 },
        consumed: { metals: 240, parts: 8, electricity: 0 },
      },
      bottlenecks: [],
    },
    Bland: {
      population: 4000,
      treasury: 800,
      debt: 0,
      stocks: { metals: 100, parts: 50, electricity: 0 },
      policies: { taxRate: 0.2, spendingPerCapita: 0 },
      flows: {
        fiscal: { taxBase: 400000, taxRate: 0.2, revenue: 80000, interestRate: 0.01, interestDue: 0, interestPaid: 0, plannedSpending: 30000, actualSpending: 30000, borrowing: 0, financingGap: 0, sandboxSubsidy: 0, debtBefore: 0, debtAfter: 0 },
        labor: { available: 350, used: 300 },
      },
      bottlenecks: [],
    },
  },
  tokens: {},
  modern: {
    lines: {
      "line-destroyer-1": {
        id: "line-destroyer-1",
        polity: "Aland",
        product: "destroyer",
        icAllocated: 8,
        progressICDays: 1800,
        efficiency: 0.6,
        retoolTicksRemaining: 0,
        pendingProduct: "",
        status: "active",
        last: { workICDays: 240, inputs: { metals: 40, parts: 8 }, outputUnits: 0, outputResource: "destroyer", workers: 400, payroll: 500 },
      },
      "line-parts-1": {
        id: "line-parts-1",
        polity: "Aland",
        product: "parts",
        icAllocated: 2,
        progressICDays: 0.2,
        efficiency: 0.75,
        retoolTicksRemaining: 0,
        pendingProduct: "",
        status: "active",
        last: { workICDays: 60, inputs: { metals: 240 }, outputUnits: 20, outputResource: "parts", workers: 100, payroll: 125 },
      },
      "line-rifle-1": {
        id: "line-rifle-1",
        polity: "Aland",
        product: "rifle",
        icAllocated: 0,
        progressICDays: 50,
        efficiency: 0.25,
        retoolTicksRemaining: 0,
        pendingProduct: "",
        status: "paused",
        last: { workICDays: 0, inputs: { metals: 0, parts: 0 }, outputUnits: 0, outputResource: "rifle", workers: 0, payroll: 0 },
      },
      "line-brigade-1": {
        id: "line-brigade-1",
        polity: "Bland",
        product: "rifle",
        icAllocated: 1,
        progressICDays: 50,
        efficiency: 0.5,
        retoolTicksRemaining: 2,
        pendingProduct: "destroyer",
        status: "retooling",
        last: { workICDays: 0, inputs: {}, outputUnits: 0, outputResource: "", workers: 0, payroll: 0 },
      },
    },
    polities: {
      Aland: {
        officeWorkers: 800,
        costCentreWorkers: 500,
        unemployed: 200,
        gdpMonthly: 1600000,
        taxRevenue: 400000,
        payroll: 250000,
        interest: 10000,
        borrowing: 5000,
        financingGap: 0,
        fundedRatio: 1,
        welfare: { coverage: 0.8, coveredPeople: 8000, housingCapacity: 12000, growthRate: 0.0013, populationBefore: 10000, populationAfter: 10013 },
        factory: { capacityIC: 10, allocatedIC: 10, usedIC: 10, workers: 500 },
        stockpile: { destroyer: 2, rifle: 4 },
      },
      Bland: {
        officeWorkers: 200,
        costCentreWorkers: 100,
        unemployed: 50,
        gdpMonthly: 400000,
        taxRevenue: 80000,
        payroll: 30000,
        interest: 0,
        borrowing: 0,
        financingGap: 0,
        fundedRatio: 0.75,
        welfare: { coverage: 0.5, coveredPeople: 2000, housingCapacity: 4000, growthRate: 0.001, populationBefore: 4000, populationAfter: 4004 },
        factory: { capacityIC: 4, allocatedIC: 5, usedIC: 3, workers: 150 },
        stockpile: {},
      },
    },
  },
});

const zeroModern = () => ({
  officeWorkers: 0,
  costCentreWorkers: 0,
  unemployed: 0,
  gdpMonthly: 0,
  taxRevenue: 0,
  payroll: 0,
  interest: 0,
  borrowing: 0,
  financingGap: 0,
  fundedRatio: 0,
  welfare: { coverage: 0, coveredPeople: 0, housingCapacity: 0, growthRate: 0, populationBefore: 0, populationAfter: 0 },
  factory: { capacityIC: 0, allocatedIC: 0, usedIC: 0, workers: 0, productionAllocatedIC: 0, constructionAllocatedIC: 0, spareIC: 0 },
  lines: [],
  constructions: [],
  pendingOrders: [],
  stockpile: [],
});

const expectedAlandModern = () => ({
  officeWorkers: 800,
  costCentreWorkers: 500,
  unemployed: 200,
  gdpMonthly: 1600000,
  taxRevenue: 400000,
  payroll: 250000,
  interest: 10000,
  borrowing: 5000,
  financingGap: 0,
  fundedRatio: 1,
  welfare: { coverage: 0.8, coveredPeople: 8000, housingCapacity: 12000, growthRate: 0.0013, populationBefore: 10000, populationAfter: 10013 },
  factory: { capacityIC: 10, allocatedIC: 10, usedIC: 10, workers: 500, productionAllocatedIC: 10, constructionAllocatedIC: 0, spareIC: 0 },
  lines: [
    {
      id: "line-destroyer-1",
      polity: "Aland",
      product: "destroyer",
      productLabel: "Destroyer",
      category: "naval",
      issue: "1 ship",
      icDays: 3600,
      icAllocated: 8,
      progressICDays: 1800,
      queuedUnits: 0,
      efficiency: 0.6,
      retoolTicksRemaining: 0,
      pendingProduct: "",
      pendingProductLabel: "",
      status: "active",
      last: {
        workICDays: 240,
        inputs: [
          { resourceId: "metals", label: "Metals", unit: "t", amount: 40 },
          { resourceId: "parts", label: "Parts", unit: "t", amount: 8 },
        ],
        outputUnits: 0,
        outputResource: "destroyer",
        outputLabel: "Destroyer",
        workers: 400,
        payroll: 500,
      },
    },
    {
      id: "line-parts-1",
      polity: "Aland",
      product: "parts",
      productLabel: "Parts",
      category: "part",
      issue: "1 t",
      icDays: 0.5,
      icAllocated: 2,
      progressICDays: 0.2,
      queuedUnits: 0,
      efficiency: 0.75,
      retoolTicksRemaining: 0,
      pendingProduct: "",
      pendingProductLabel: "",
      status: "active",
      last: {
        workICDays: 60,
        inputs: [{ resourceId: "metals", label: "Metals", unit: "t", amount: 240 }],
        outputUnits: 20,
        outputResource: "parts",
        outputLabel: "Parts",
        workers: 100,
        payroll: 125,
      },
    },
    {
      id: "line-rifle-1",
      polity: "Aland",
      product: "rifle",
      productLabel: "Rifle",
      category: "small-arms",
      issue: "1 battalion",
      icDays: 100,
      icAllocated: 0,
      progressICDays: 50,
      queuedUnits: 0,
      efficiency: 0.25,
      retoolTicksRemaining: 0,
      pendingProduct: "",
      pendingProductLabel: "",
      status: "paused",
      last: {
        workICDays: 0,
        inputs: [],
        outputUnits: 0,
        outputResource: "rifle",
        outputLabel: "Rifle",
        workers: 0,
        payroll: 0,
      },
    },
  ],
  constructions: [],
  pendingOrders: [],
  stockpile: [
    { equipmentId: "destroyer", label: "Destroyer", category: "naval", issue: "1 ship", count: 2 },
    { equipmentId: "rifle", label: "Rifle", category: "small-arms", issue: "1 battalion", count: 4 },
  ],
});

const expectedBlandModern = () => ({
  officeWorkers: 200,
  costCentreWorkers: 100,
  unemployed: 50,
  gdpMonthly: 400000,
  taxRevenue: 80000,
  payroll: 30000,
  interest: 0,
  borrowing: 0,
  financingGap: 0,
  fundedRatio: 0.75,
  welfare: { coverage: 0.5, coveredPeople: 2000, housingCapacity: 4000, growthRate: 0.001, populationBefore: 4000, populationAfter: 4004 },
  // spareIC is derived from the active allocations (capacity - production -
  // construction), not from a stale last-tick allocatedIC.
  factory: { capacityIC: 4, allocatedIC: 5, usedIC: 3, workers: 150, productionAllocatedIC: 1, constructionAllocatedIC: 0, spareIC: 3 },
  lines: [
    {
      id: "line-brigade-1",
      polity: "Bland",
      product: "rifle",
      productLabel: "Rifle",
      category: "small-arms",
      issue: "1 battalion",
      icDays: 100,
      icAllocated: 1,
      progressICDays: 50,
      queuedUnits: 0,
      efficiency: 0.5,
      retoolTicksRemaining: 2,
      pendingProduct: "destroyer",
      pendingProductLabel: "Destroyer",
      status: "retooling",
      last: {
        workICDays: 0,
        inputs: [],
        outputUnits: 0,
        outputResource: "",
        outputLabel: "",
        workers: 0,
        payroll: 0,
      },
    },
  ],
  constructions: [],
  pendingOrders: [],
  stockpile: [],
});

test("legacy definitions keep the exact legacy projection and brief, even when modern data is present in state", () => {
  const definition = legacyDefinition();
  const legacyState = baseState();
  const projection = projectLedger({ definition, state: legacyState, mode: "constrained", player: "Aland" });
  assert.equal(projection.installed, true);
  assert.equal(projection.pending, false);
  assert.equal(Object.prototype.hasOwnProperty.call(projection.definition, "modern"), false, "legacy projection.definition has no modern key");
  assert.equal(Object.prototype.hasOwnProperty.call(projection.definition, "modern"), false);
  const aland = projection.polities.find((polity) => polity.polity === "Aland");
  const bland = projection.polities.find((polity) => polity.polity === "Bland");
  assert.equal(Object.prototype.hasOwnProperty.call(aland, "modern"), false, "legacy polity row has no modern key");
  assert.equal(Object.prototype.hasOwnProperty.call(bland, "modern"), false);
  assert.deepEqual(Object.keys(aland).sort(), [
    "bottlenecks", "debt", "fiscal", "isPlayer", "labor", "policies", "polity", "population",
    "resources", "sectors", "stocks", "tokens", "trade", "treasury", "variables", "variablesList",
  ]);
  // The legacy row values are unchanged.
  assert.equal(aland.treasury, 5000);
  assert.equal(aland.debt, 1000);
  assert.equal(aland.fiscal.revenue, 400000);
  assert.equal(aland.labor.available, 1500);
  assert.equal(aland.resources.find((row) => row.id === "metals").stock, 1000);

  // A legacy definition with no state at all, and with `modern: null`, both
  // behave exactly like the legacy path.
  const pendingLegacy = projectLedger({ definition, mode: "constrained" });
  assert.equal(pendingLegacy.pending, true);
  assert.equal(Object.prototype.hasOwnProperty.call(pendingLegacy.definition, "modern"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(pendingLegacy.polities[0], "modern"), false);

  const nullModernDefinition = { ...definition, modern: null };
  const nullModern = projectLedger({ definition: nullModernDefinition, state: legacyState, mode: "constrained", player: "Aland" });
  assert.equal(nullModern.installed, true);
  assert.equal(Object.prototype.hasOwnProperty.call(nullModern.definition, "modern"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(nullModern.polities[0], "modern"), false);

  const brief = buildLedgerBrief({ definition, state: legacyState, mode: "constrained", player: "Aland" });
  assert.ok(brief.startsWith("[Ledger Brief — engine-owned; mode: constrained; plan: engine-only]"));
  assert.ok(brief.includes(LEDGER_ENGINE_PHRASE));
  assert.ok(brief.includes("Aland (player): treasury 5,000 $, debt 1,000 $, population 10,000."));
  assert.ok(brief.includes("Fiscal: revenue 400,000 $, spending 250,000 of 250,000 planned, borrowing 5,000 $, financing gap 0 $, debt 1,000 $."));
  assert.ok(brief.includes("Bland: treasury 800 $, debt 0 $."));
  assert.doesNotMatch(brief, /Modern economy|Welfare:|Production lines:|Equipment stockpile:/);
  assert.ok(brief.length <= LIMITS.briefChars);
  assert.equal(brief, buildLedgerBrief({ definition, state: legacyState, mode: "constrained", player: "Aland" }));
  // Legacy projection is deterministic and read-only.
  const before = JSON.stringify({ definition, state: legacyState });
  assert.deepEqual(projection, projectLedger({ definition, state: legacyState, mode: "constrained", player: "Aland" }));
  assert.equal(JSON.stringify({ definition, state: legacyState }), before);
});

test("modern projection attaches workforce, fiscal, welfare, factory, lines and stockpile joins per polity", () => {
  const definition = modernDefinition();
  const state = baseState();
  const before = JSON.stringify({ definition, state });
  const projection = projectLedger({ definition, state, mode: "constrained", player: "Aland" });
  assert.equal(projection.installed, true);
  assert.equal(projection.pending, false);
  assert.equal(projection.error, "");
  assert.equal(JSON.stringify({ definition, state }), before, "projectLedger must not mutate definition or state");
  assert.equal(projection.polities[0].polity, "Aland", "the player's polity is focused first");
  assert.equal(projection.unit.label, "Dollars");
  assert.equal(projection.unit.symbol, "$");

  // Compact definition summary for the UI.
  const modernDefinitionSummary = projection.definition.modern;
  assert.ok(modernDefinitionSummary, "projection.definition.modern is exposed for modern definitions");
  assert.equal(modernDefinitionSummary.peoplePerOfficeCapacity, 50000);
  assert.equal(modernDefinitionSummary.gdpPerPerson, 20000);
  assert.equal(modernDefinitionSummary.wageShare, 0.55);
  assert.equal(modernDefinitionSummary.workersPerIC, 50);
  assert.equal(modernDefinitionSummary.workDaysPerTick, 30);
  assert.equal(modernDefinitionSummary.efficiencyStart, 0.5);
  assert.equal(modernDefinitionSummary.efficiencyGainPerTick, 0.08);
  assert.equal(modernDefinitionSummary.retoolTicks, 2);
  assert.equal(modernDefinitionSummary.welfareCoveragePerToken, 250000);
  assert.equal(modernDefinitionSummary.baseGrowthRate, 0.0005);
  assert.equal(modernDefinitionSummary.welfareGrowthBonus, 0.001);
  assert.equal(modernDefinitionSummary.gdpPerPersonByPolity.Aland, 24000);
  assert.equal(modernDefinitionSummary.equipmentCount, 3);
  assert.deepEqual(modernDefinitionSummary.equipment, [
    { id: "destroyer", label: "Destroyer", category: "naval", issue: "1 ship", icDays: 3600 },
    { id: "rifle", label: "Rifle", category: "small-arms", issue: "1 battalion", icDays: 100 },
    { id: "parts", label: "Parts", category: "part", issue: "1 t", icDays: 0.5 },
  ]);
  assert.equal(projection.definition.modern.equipmentCount, projection.definition.modern.equipment.length);

  const aland = projection.polities.find((polity) => polity.polity === "Aland");
  const bland = projection.polities.find((polity) => polity.polity === "Bland");
  assert.deepEqual(aland.modern, expectedAlandModern());
  assert.deepEqual(bland.modern, expectedBlandModern());

  // Legacy sections are still present and consistent alongside modern rows.
  assert.equal(aland.treasury, 5000);
  assert.equal(aland.debt, 1000);
  assert.equal(aland.resources.length, 3);
  assert.equal(aland.resources.find((row) => row.id === "parts").stock, 200);
  assert.equal(aland.fiscal.revenue, 400000);
  assert.equal(aland.fiscal.actualSpending, 250000);
  assert.equal(aland.labor.available, 1500);
  assert.equal(aland.sectors.length, 0);
  assert.equal(aland.tokens.length, 0);
  assert.equal(aland.modern.lines.length, 3);
  assert.equal(bland.modern.lines.length, 1);
  // Lines are only attached to their owning polity, sorted by id.
  assert.deepEqual(aland.modern.lines.map((line) => line.id), ["line-destroyer-1", "line-parts-1", "line-rifle-1"]);
  assert.deepEqual(aland.modern.stockpile.map((item) => item.equipmentId), ["destroyer", "rifle"]);
  assert.deepEqual(bland.modern.stockpile, []);
  // Deterministic projection.
  assert.deepEqual(projection, projectLedger({ definition, state, mode: "constrained", player: "Aland" }));
});

test("modern projection reads factory pool capacity from live factory tokens before tick 1 and after expansion", () => {
  const definition = modernDefinition();
  definition.tokens = {
    types: [{
      id: "factory",
      label: "Factory",
      role: "factory",
      output: "",
      outputPerCapacity: 0,
      inputs: [],
      priority: 40,
      markerKind: "factory",
      buildCost: 0,
      buildTicks: 0,
      expandCostPerCapacity: 0,
      expandTicks: 0,
      retoolCost: 0,
      retoolTicks: 0,
      construction: { icDaysPerCapacity: 100, inputs: [{ resource: "metals", perCapacity: 1 }] },
    }],
    instances: [
      { id: "ali-works", type: "factory", owner: "Aland", region: "reg-ali", capacity: 7, label: "Aland Works" },
      { id: "bland-works", type: "factory", owner: "Bland", region: "reg-bland", capacity: 3, label: "Bland Works" },
    ],
  };
  const freshState = createEconomyState(definition, { startDate: "2026-01-01" });
  assert.equal(freshState.ticks, 0);
  assert.equal(freshState.modern.polities.Aland.factory.capacityIC, 0, "the engine row is empty before the first tick");

  // Before tick 1 the pooling row is all zeros; the tokens are what the first
  // tick will actually allocate against.
  const before = projectLedger({ definition, state: freshState, mode: "constrained", player: "Aland" });
  const alandBefore = before.polities.find((polity) => polity.polity === "Aland");
  const blandBefore = before.polities.find((polity) => polity.polity === "Bland");
  assert.equal(alandBefore.modern.factory.capacityIC, 7);
  assert.equal(alandBefore.modern.factory.spareIC, 7);
  assert.equal(blandBefore.modern.factory.capacityIC, 3, "foreign factories are not in Aland's pool");

  // Expansion completes at the end of a tick: the token already holds the new
  // capacity while the engine's last-tick row still reports the old number.
  const expanded = JSON.parse(JSON.stringify(freshState));
  expanded.ticks = 1;
  expanded.tokens["ali-works"].capacity = 9;
  expanded.modern.polities.Aland.factory = { capacityIC: 7, allocatedIC: 4, usedIC: 4, workers: 200 };
  const after = projectLedger({ definition, state: expanded, mode: "constrained", player: "Aland" });
  const alandAfter = after.polities.find((polity) => polity.polity === "Aland");
  assert.equal(alandAfter.modern.factory.capacityIC, 9);
  assert.equal(alandAfter.modern.factory.allocatedIC, 4, "last tick's allocation is still reported as such");
  assert.equal(alandAfter.modern.factory.spareIC, 9, "next tick's spare pool uses the live capacity");
});

test("modern projection falls back to zeros/empty lists for pending, missing and malformed modern state", () => {
  const definition = modernDefinition();

  // No state at all: pending starting position with zeroed modern rows.
  const pending = projectLedger({ definition, state: null, mode: "constrained", player: "Aland" });
  assert.equal(pending.installed, true);
  assert.equal(pending.pending, true);
  assert.equal(pending.pendingReason, "not-run");
  const pendingAland = pending.polities.find((polity) => polity.polity === "Aland");
  assert.deepEqual(pendingAland.modern, zeroModern());
  assert.ok(pending.definition.modern, "definition summary is available even before the first tick");

  // State normalized without any modern block (legacy save / partial state).
  const noModernState = baseState();
  delete noModernState.modern;
  const missing = projectLedger({ definition, state: noModernState, mode: "constrained", player: "Aland" });
  assert.equal(missing.installed, true);
  assert.equal(missing.polities.find((polity) => polity.polity === "Aland").modern.gdpMonthly, 0);
  assert.deepEqual(missing.polities.find((polity) => polity.polity === "Aland").modern, zeroModern());

  // Malformed / partial modern state: never throws; every field is a safe zero,
  // empty list or empty string whether the state normalizer repairs or rejects it.
  const malformedState = baseState();
  malformedState.modern = {
    lines: null,
    polities: {
      Aland: { welfare: null, factory: "not-an-object", stockpile: "not-an-object", gdpMonthly: "not-a-number", officeWorkers: -50, fundedRatio: 9, efficiency: 7 },
      Bland: null,
    },
  };
  let malformed;
  assert.doesNotThrow(() => {
    malformed = projectLedger({ definition, state: malformedState, mode: "constrained", player: "Aland" });
  });
  assert.equal(malformed.installed, true);
  for (const polity of malformed.polities) {
    const modern = polity.modern;
    assert.ok(modern && typeof modern === "object");
    for (const key of ["officeWorkers", "costCentreWorkers", "unemployed", "gdpMonthly", "taxRevenue", "payroll", "interest", "borrowing", "financingGap", "fundedRatio"]) {
      assert.ok(Number.isFinite(modern[key]), `${polity.polity}.modern.${key} must be a finite number`);
      assert.ok(modern[key] >= 0, `${polity.polity}.modern.${key} must be non-negative`);
    }
    for (const key of ["coverage", "coveredPeople", "housingCapacity", "growthRate", "populationBefore", "populationAfter"]) {
      assert.ok(Number.isFinite(modern.welfare[key]), `${polity.polity}.modern.welfare.${key} must be finite`);
    }
    for (const key of ["capacityIC", "allocatedIC", "usedIC", "workers", "productionAllocatedIC", "constructionAllocatedIC", "spareIC"]) {
      assert.ok(Number.isFinite(modern.factory[key]), `${polity.polity}.modern.factory.${key} must be finite`);
    }
    assert.ok(Array.isArray(modern.lines));
    assert.ok(Array.isArray(modern.constructions));
    assert.ok(Array.isArray(modern.pendingOrders));
    assert.ok(Array.isArray(modern.stockpile));
  }
  const malformedAland = malformed.polities.find((polity) => polity.polity === "Aland").modern;
  // Whether normalized or fell back to the starting position, the malformed
  // values must never leak through as NaN, negative or out-of-range numbers.
  assert.equal(malformedAland.gdpMonthly, 0);
  assert.equal(malformedAland.officeWorkers, 0);
  assert.ok(malformedAland.fundedRatio <= 1);
  assert.deepEqual(malformedAland.lines, []);
  assert.deepEqual(malformedAland.stockpile, []);
  assert.deepEqual(malformedAland.welfare, zeroModern().welfare);
  assert.deepEqual(malformedAland.factory, zeroModern().factory);

  // A malformed modern definition is reported as an installed/error shape, never thrown.
  let broken;
  assert.doesNotThrow(() => {
    broken = projectLedger({ definition: { ...modernDefinition(), modern: { equipment: "not-an-array", gdpPerPerson: "bad" } }, state: baseState() });
  });
  assert.equal(typeof broken.installed, "boolean");
  if (!broken.installed) {
    assert.ok(broken.error.length > 0);
    assert.deepEqual(broken.polities, []);
  }

  // A wrong-owner state is reported as pending with a warning and still yields a modern row.
  const wrong = projectLedger({ definition, state: { version: 1, definitionId: "someone-else" }, mode: "constrained" });
  assert.equal(wrong.installed, true);
  assert.equal(wrong.pending, true);
  assert.match(wrong.error, /belongs to definition/);
  assert.equal(wrong.polities.find((polity) => polity.polity === "Aland").modern.officeWorkers, 0);
});

test("buildLedgerBrief adds a bounded modern block for the focus polity and stays within the cap", () => {
  const definition = modernDefinition();
  const state = baseState();
  const brief = buildLedgerBrief({ definition, state, mode: "constrained", player: "Aland" });
  assert.ok(brief.startsWith("[Ledger Brief — engine-owned; mode: constrained; plan: engine-only]"));
  assert.ok(brief.includes(LEDGER_ENGINE_PHRASE));
  assert.ok(brief.length <= LIMITS.briefChars, `brief is ${brief.length} chars, cap is ${LIMITS.briefChars}`);
  // Legacy blocks remain intact.
  assert.ok(brief.includes("Aland (player): treasury 5,000 $, debt 1,000 $, population 10,000."));
  assert.ok(brief.includes("Stocks: Metals 1,000 t; Parts 200 t; Electricity 0 MWh."));
  assert.ok(brief.includes("Fiscal: revenue 400,000 $, spending 250,000 of 250,000 planned, borrowing 5,000 $, financing gap 0 $, debt 1,000 $."));
  // Modern blocks for the focus polity.
  assert.ok(brief.includes("  Modern economy: GDP 1,600,000 $/mo, tax 400,000 $, payroll 250,000 $, interest 10,000 $, borrowing 5,000 $, funded 100%; workforce office 800, cost-centre 500, unemployed 200; factory IC 10/10 used (10 allocated), 500 workers."), brief);
  assert.ok(brief.includes("  Welfare: coverage 80% (8,000 covered), housing 12,000, growth 0.13%/mo, population 10,000 → 10,013."), brief);
  assert.ok(brief.includes("  Production lines: Destroyer active, IC 8/day, eff 60%, progress 50%, out 0 Destroyer; Parts active, IC 2/day, eff 75%, progress 40%, out 20 Parts; Rifle paused, IC 0/day, eff 25%, progress 50%, out 0 Rifle."), brief);
  assert.ok(brief.includes("  Equipment stockpile: Rifle ×4, Destroyer ×2."), brief);
  // Non-focus polities stay compact one-liners; their modern detail is omitted.
  assert.ok(brief.includes("Bland: treasury 800 $, debt 0 $."));
  assert.ok(!brief.includes("retooling"), "non-focus polity modern details stay out of the focus brief");
  assert.equal(brief, buildLedgerBrief({ definition, state, mode: "constrained", player: "Aland" }));

  // Without a focus every polity is detailed, including its modern block.
  const full = buildLedgerBrief({ definition, state, mode: "constrained" });
  assert.ok(full.length <= LIMITS.briefChars, `full brief is ${full.length} chars, cap is ${LIMITS.briefChars}`);
  assert.ok(full.includes("Aland: treasury 5,000 $, debt 1,000 $, population 10,000."));
  assert.ok(full.includes("Bland: treasury 800 $, debt 0 $, population 4,000."));
  assert.ok(full.includes("  Modern economy: GDP 400,000 $/mo, tax 80,000 $, payroll 30,000 $, funded 75%; workforce office 200, cost-centre 100, unemployed 50; factory IC 3/4 used (5 allocated), 150 workers."), full);
  assert.ok(full.includes("  Welfare: coverage 50% (2,000 covered), housing 4,000, growth 0.1%/mo, population 4,000 → 4,004."), full);
  assert.ok(full.includes("  Production lines: Rifle retooling → Destroyer (2 ticks), IC 1/day, eff 50%, progress 50%, out 0."), full);
  assert.ok(full.includes("  Equipment stockpile: none."), full);

  // Pending state still briefs the modern block (zeros) honestly.
  const pendingBrief = buildLedgerBrief({ definition, state: null, mode: "constrained", player: "Aland" });
  assert.ok(pendingBrief.includes("No ledger tick has run yet; the numbers below are the starting position."));
  assert.ok(pendingBrief.includes("  Modern economy: GDP 0 $/mo, tax 0 $, payroll 0 $, funded 0%; workforce office 0, cost-centre 0, unemployed 0; factory IC 0/0 used (0 allocated), 0 workers."), pendingBrief);
  assert.ok(pendingBrief.includes("  Welfare: coverage 0% (0 covered), housing 0, growth 0%/mo, population 0 → 0."));
  assert.ok(pendingBrief.includes("  Production lines: none."));
  assert.ok(pendingBrief.includes("  Equipment stockpile: none."));
  assert.ok(pendingBrief.length <= LIMITS.briefChars);

  // A tight cap truncates optional modern lines but never exceeds the budget
  // and never drops the engine-authority header/phrase.
  const tight = buildLedgerBrief({ definition, state, mode: "constrained", player: "Aland", maxChars: 900 });
  assert.ok(tight.length <= 900, `tight brief is ${tight.length} chars`);
  assert.ok(tight.startsWith("[Ledger Brief — engine-owned; mode: constrained; plan: engine-only]"));
  assert.ok(tight.includes(LEDGER_ENGINE_PHRASE));
  assert.ok(tight.includes("  Modern economy: GDP 1,600,000 $/mo"), "the modern economy line still fits in a 900-char brief");
  assert.equal(tight, buildLedgerBrief({ definition, state, mode: "constrained", player: "Aland", maxChars: 900 }));

  const tiny = buildLedgerBrief({ definition, state, mode: "constrained", player: "Aland", maxChars: 300 });
  assert.ok(tiny.length <= 300, `tiny brief is ${tiny.length} chars`);
  assert.ok(tiny.includes(LEDGER_ENGINE_PHRASE));
  assert.ok(tiny.includes("more ledger line(s) omitted"));

  // Shadow mode still notes advisory status alongside the modern block.
  const shadow = buildLedgerBrief({ definition, state, mode: "shadow", player: "Aland" });
  assert.ok(shadow.includes("advisory only"));
  assert.ok(shadow.includes("mode: shadow"));
  assert.ok(shadow.includes("  Modern economy:"));

  // Narrative mode stays empty, as for legacy definitions.
  assert.equal(buildLedgerBrief({ definition, state, mode: "narrative", player: "Aland" }), "");
});

test("the modern brief block is bounded in lines and stockpile entries", () => {
  const definition = modernDefinition();
  const stockpile = { destroyer: 1, rifle: 2 };
  for (let index = 1; index <= 8; index += 1) {
    definition.modern.equipment.push({
      id: `gear-${index}`,
      label: `Gear ${index}`,
      category: "gear",
      issue: "1 crate",
      icDays: 10,
      manpower: 0,
      inputs: { metals: 1 },
      outputKind: "stockpile",
    });
    stockpile[`gear-${index}`] = index + 2;
  }
  const state = baseState();
  state.modern.lines = {};
  for (let index = 1; index <= 12; index += 1) {
    const id = `line-extra-${String(index).padStart(2, "0")}`;
    state.modern.lines[id] = {
      id,
      polity: "Aland",
      product: `gear-${((index - 1) % 8) + 1}`,
      icAllocated: 1,
      progressICDays: index * 5,
      efficiency: 0.5,
      retoolTicksRemaining: 0,
      pendingProduct: "",
      status: "active",
      last: { workICDays: 10, inputs: { metals: 1 }, outputUnits: 0, outputResource: "", workers: 10, payroll: 20 },
    };
  }
  state.modern.polities.Aland.stockpile = stockpile;
  const brief = buildLedgerBrief({ definition, state, mode: "constrained", player: "Aland" });
  assert.ok(brief.length <= LIMITS.briefChars, `brief is ${brief.length} chars`);
  assert.ok(brief.includes("  Production lines: "));
  assert.ok(brief.includes("(+8 more)"), brief);
  assert.ok(brief.includes("  Equipment stockpile: "));
  assert.ok(brief.includes("(+6 more)"), brief);
  // Only the first four lines and top four stockpile rows are listed.
  assert.ok(brief.includes("Gear 1 active"));
  assert.ok(brief.includes("Gear 4 active"));
  assert.ok(!brief.includes("Gear 5 active"), "the fifth line is not listed individually");
  assert.ok(brief.includes("Gear 8 ×10"), "the top stockpile item by count is listed");
  assert.ok(brief.includes("Gear 5 ×7"));
  assert.ok(!brief.includes("Gear 1 ×3"), "lower stockpile entries are elided into the +N more note");
  // The modern block stays attached to the owning polity even when only its
  // lines changed; Bland's blocks are untouched.
  assert.ok(brief.includes("  Equipment stockpile: "));
});
