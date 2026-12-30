/*! Open Megalomania — fork engine: construction projection and brief tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
import test from "node:test";
import assert from "node:assert/strict";
import { LEDGER_ENGINE_PHRASE, LIMITS } from "./schema.js";
import { buildLedgerBrief, projectLedger } from "./summary.js";

// Hand-built modern scenario with construction recipes on four token types
// (office, welfare, factory, metal_mine) and a legacy transform type without a
// construction recipe ("workshop"). The raw definition/state are written the
// way the engine's normalizers receive them; projectLedger normalizes both.
const constructionDefinition = () => ({
  version: 1,
  id: "modern-construction-summary",
  label: "Modern construction summary test",
  mapFingerprint: "",
  unit: { label: "Dollars", symbol: "$" },
  resources: [
    { id: "metals", label: "Metals", unit: "t", category: "material", storable: true },
    { id: "rare_materials", label: "Rare materials", unit: "t", category: "material", storable: true },
    { id: "parts", label: "Parts", unit: "t", category: "part", storable: true },
    { id: "electricity", label: "Electricity", unit: "MWh", category: "energy", storable: false },
  ],
  sectors: [],
  regions: {},
  polities: [
    { polity: "Aland", population: 10000, treasury: 5000, debt: 1000, stocks: { metals: 100000, rare_materials: 10000, parts: 10000, electricity: 0 }, policies: { taxRate: 0.25, spendingPerCapita: 0 }, variables: {} },
    { polity: "Bland", population: 4000, treasury: 800, debt: 0, stocks: { metals: 1000, rare_materials: 100, parts: 100, electricity: 0 }, policies: { taxRate: 0.2, spendingPerCapita: 0 }, variables: {} },
  ],
  demand: { perCapita: { metals: 0, rare_materials: 0, parts: 0, electricity: 0 } },
  labor: { participation: 1 },
  fiscal: { defaultTaxRate: 0.25, defaultSpendingPerCapita: 0, monthlyInterestRate: 0.01, maxDebtPerCapita: 10000 },
  trade: { enabled: false, maxExportShare: 0, prices: { metals: 1, rare_materials: 1, parts: 1, electricity: 1 } },
  tokens: {
    types: [
      {
        id: "office",
        label: "Office / City",
        role: "office",
        output: "",
        outputPerCapacity: 0,
        inputs: [{ resource: "electricity", perCapacity: 10 }],
        priority: 60,
        markerKind: "office district",
        construction: {
          icDaysPerCapacity: 1000,
          inputs: [
            { resource: "metals", perCapacity: 30000 },
            { resource: "rare_materials", perCapacity: 400 },
            { resource: "parts", perCapacity: 2500 },
          ],
        },
      },
      {
        id: "welfare",
        label: "Welfare / Services",
        role: "welfare",
        output: "",
        outputPerCapacity: 0,
        inputs: [{ resource: "electricity", perCapacity: 30 }],
        priority: 70,
        markerKind: "welfare site",
        construction: {
          icDaysPerCapacity: 1000,
          inputs: [
            { resource: "metals", perCapacity: 12000 },
            { resource: "rare_materials", perCapacity: 700 },
            { resource: "parts", perCapacity: 3000 },
          ],
        },
      },
      {
        id: "factory",
        label: "Factory",
        role: "factory",
        output: "",
        outputPerCapacity: 0,
        inputs: [{ resource: "electricity", perCapacity: 25 }],
        priority: 40,
        markerKind: "factory",
        construction: {
          icDaysPerCapacity: 100,
          inputs: [
            { resource: "metals", perCapacity: 1200 },
            { resource: "rare_materials", perCapacity: 40 },
            { resource: "parts", perCapacity: 100 },
          ],
        },
      },
      {
        id: "metal_mine",
        label: "Metal Mine",
        role: "source",
        output: "metals",
        outputPerCapacity: 5000,
        inputs: [{ resource: "electricity", perCapacity: 50 }],
        priority: 80,
        markerKind: "mine",
        construction: {
          icDaysPerCapacity: 600,
          reservePerCapacity: 300000,
          inputs: [
            { resource: "metals", perCapacity: 10000 },
            { resource: "rare_materials", perCapacity: 200 },
            { resource: "parts", perCapacity: 1500 },
          ],
        },
      },
      {
        id: "workshop",
        label: "Workshop",
        role: "transform",
        output: "parts",
        outputPerCapacity: 10,
        inputs: [],
        priority: 50,
        markerKind: "workshop",
      },
    ],
    instances: [],
  },
  variables: [],
  modern: {
    peoplePerOfficeCapacity: 50000,
    gdpPerPerson: 20000,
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
      { id: "rifle", label: "Rifle", category: "small-arms", issue: "1 battalion", icDays: 100, manpower: 0, inputs: { metals: 2 }, outputKind: "stockpile" },
      { id: "destroyer", label: "Destroyer", category: "naval", issue: "1 ship", icDays: 3600, manpower: 0, inputs: { metals: 500, parts: 100 }, outputKind: "stockpile" },
    ],
  },
});

const baseState = () => ({
  version: 1,
  definitionId: "modern-construction-summary",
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
      stocks: { metals: 100000, rare_materials: 10000, parts: 10000, electricity: 0 },
      policies: { taxRate: 0.25, spendingPerCapita: 0 },
      flows: {
        fiscal: { taxBase: 1600000, taxRate: 0.25, revenue: 400000, interestRate: 0.01, interestDue: 10000, interestPaid: 10000, plannedSpending: 250000, actualSpending: 250000, borrowing: 5000, financingGap: 0, sandboxSubsidy: 0, debtBefore: 1000, debtAfter: 6000 },
        labor: { available: 1500, used: 1300 },
        output: { metals: 0, rare_materials: 0, parts: 20, electricity: 0 },
        consumed: { metals: 240, rare_materials: 0, parts: 8, electricity: 0 },
      },
      bottlenecks: [],
    },
    Bland: {
      population: 4000,
      treasury: 800,
      debt: 0,
      stocks: { metals: 1000, rare_materials: 100, parts: 100, electricity: 0 },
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
      "line-rifle-1": {
        id: "line-rifle-1",
        polity: "Aland",
        product: "rifle",
        icAllocated: 8,
        progressICDays: 20,
        efficiency: 0.6,
        retoolTicksRemaining: 0,
        pendingProduct: "",
        status: "active",
        last: { workICDays: 240, inputs: { metals: 40 }, outputUnits: 0, outputResource: "rifle", workers: 400, payroll: 500 },
      },
      "line-destroyer-1": {
        id: "line-destroyer-1",
        polity: "Aland",
        product: "destroyer",
        icAllocated: 4,
        progressICDays: 100,
        efficiency: 0.5,
        retoolTicksRemaining: 0,
        pendingProduct: "",
        status: "active",
        last: { workICDays: 60, inputs: { metals: 50, parts: 5 }, outputUnits: 0, outputResource: "destroyer", workers: 200, payroll: 250 },
      },
    },
    constructions: {
      "build-office-1": {
        id: "build-office-1",
        polity: "Aland",
        tokenType: "office",
        tokenId: "site-office-1",
        region: "reg-a",
        capacity: 2,
        label: "Civic office",
        icAllocated: 3,
        progressICDays: 600,
        efficiency: 0.75,
        status: "active",
        last: { workICDays: 90, inputs: { metals: 2700, rare_materials: 36, parts: 225 }, workers: 150, payroll: 900 },
      },
      "build-mine-1": {
        id: "build-mine-1",
        polity: "Aland",
        tokenType: "metal_mine",
        tokenId: "site-metal_mine-1",
        region: "reg-b",
        capacity: 1,
        reserve: 300000,
        label: "Outback mine",
        icAllocated: 2,
        progressICDays: 300,
        efficiency: 1,
        status: "paused",
        last: { workICDays: 60, inputs: { metals: 1000, rare_materials: 20, parts: 150 }, workers: 100, payroll: 600 },
      },
      "build-factory-1": {
        id: "build-factory-1",
        polity: "Bland",
        tokenType: "factory",
        tokenId: "site-factory-1",
        region: "reg-c",
        capacity: 1,
        label: "Border factory",
        icAllocated: 1,
        progressICDays: 20,
        efficiency: 0.5,
        status: "paused",
        last: { workICDays: 0, inputs: {}, workers: 0, payroll: 0 },
      },
    },
    pendingOrders: [
      { type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-a", capacity: 1, ic: 2, label: "New factory" },
      { type: "setConstructionAllocation", polity: "Bland", id: "build-factory-1", ic: 0 },
      { type: "cancelConstruction", polity: "Aland", id: "build-mine-1" },
    ],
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
        // 12 IC/day to production lines + 5 IC/day to construction = 17 allocated.
        factory: { capacityIC: 20, allocatedIC: 17, usedIC: 15, workers: 400 },
        stockpile: { rifle: 2, destroyer: 1 },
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
        factory: { capacityIC: 4, allocatedIC: 1, usedIC: 1, workers: 100 },
        stockpile: {},
      },
    },
  },
});

const expectedBuildable = () => [
  {
    id: "office",
    label: "Office / City",
    role: "office",
    coastalOnly: false,
    markerKind: "office district",
    icDaysPerCapacity: 1000,
    inputs: [
      { resourceId: "metals", label: "Metals", unit: "t", perCapacity: 30000 },
      { resourceId: "rare_materials", label: "Rare materials", unit: "t", perCapacity: 400 },
      { resourceId: "parts", label: "Parts", unit: "t", perCapacity: 2500 },
    ],
  },
  {
    id: "welfare",
    label: "Welfare / Services",
    role: "welfare",
    coastalOnly: false,
    markerKind: "welfare site",
    icDaysPerCapacity: 1000,
    inputs: [
      { resourceId: "metals", label: "Metals", unit: "t", perCapacity: 12000 },
      { resourceId: "rare_materials", label: "Rare materials", unit: "t", perCapacity: 700 },
      { resourceId: "parts", label: "Parts", unit: "t", perCapacity: 3000 },
    ],
  },
  {
    id: "factory",
    label: "Factory",
    role: "factory",
    coastalOnly: false,
    markerKind: "factory",
    icDaysPerCapacity: 100,
    inputs: [
      { resourceId: "metals", label: "Metals", unit: "t", perCapacity: 1200 },
      { resourceId: "rare_materials", label: "Rare materials", unit: "t", perCapacity: 40 },
      { resourceId: "parts", label: "Parts", unit: "t", perCapacity: 100 },
    ],
  },
  {
    id: "metal_mine",
    label: "Metal Mine",
    role: "source",
    coastalOnly: false,
    markerKind: "mine",
    icDaysPerCapacity: 600,
    reservePerCapacity: 300000,
    inputs: [
      { resourceId: "metals", label: "Metals", unit: "t", perCapacity: 10000 },
      { resourceId: "rare_materials", label: "Rare materials", unit: "t", perCapacity: 200 },
      { resourceId: "parts", label: "Parts", unit: "t", perCapacity: 1500 },
    ],
  },
];

const expectedAlandConstructions = () => [
  {
    id: "build-mine-1",
    polity: "Aland",
    kind: "build",
    tokenType: "metal_mine",
    tokenTypeLabel: "Metal Mine",
    role: "source",
    region: "reg-b",
    capacity: 1,
    reserve: 300000,
    label: "Outback mine",
    tokenId: "site-metal_mine-1",
    targetTokenId: "",
    icAllocated: 2,
    progressICDays: 300,
    targetICDays: 600,
    progressRatio: 0.5,
    efficiency: 1,
    status: "paused",
    occupied: false,
    last: {
      workICDays: 60,
      inputs: [
        { resourceId: "metals", label: "Metals", unit: "t", amount: 1000 },
        { resourceId: "rare_materials", label: "Rare materials", unit: "t", amount: 20 },
        { resourceId: "parts", label: "Parts", unit: "t", amount: 150 },
      ],
      workers: 100,
      payroll: 600,
    },
  },
  {
    id: "build-office-1",
    polity: "Aland",
    kind: "build",
    tokenType: "office",
    tokenTypeLabel: "Office / City",
    role: "office",
    region: "reg-a",
    capacity: 2,
    reserve: null,
    label: "Civic office",
    tokenId: "site-office-1",
    targetTokenId: "",
    icAllocated: 3,
    progressICDays: 600,
    targetICDays: 2000,
    progressRatio: 0.3,
    efficiency: 0.75,
    status: "active",
    occupied: false,
    last: {
      workICDays: 90,
      inputs: [
        { resourceId: "metals", label: "Metals", unit: "t", amount: 2700 },
        { resourceId: "rare_materials", label: "Rare materials", unit: "t", amount: 36 },
        { resourceId: "parts", label: "Parts", unit: "t", amount: 225 },
      ],
      workers: 150,
      payroll: 900,
    },
  },
];

const expectedBlandConstructions = () => [
  {
    id: "build-factory-1",
    polity: "Bland",
    kind: "build",
    tokenType: "factory",
    tokenTypeLabel: "Factory",
    role: "factory",
    region: "reg-c",
    capacity: 1,
    reserve: null,
    label: "Border factory",
    tokenId: "site-factory-1",
    targetTokenId: "",
    icAllocated: 1,
    progressICDays: 20,
    targetICDays: 100,
    progressRatio: 0.2,
    efficiency: 0.5,
    status: "paused",
    occupied: false,
    last: { workICDays: 0, inputs: [], workers: 0, payroll: 0 },
  },
];

// Raw state mixing an old build project with no `kind` (defaults to build), an
// expansion targeting an owned office, a retool of a mine to a factory and a
// retool of an office to a source mine (which carries a derived reserve).
const expansionState = () => {
  const state = baseState();
  state.tokens = {
    "site-office-a": { type: "office", owner: "Aland", explicitOwner: true, label: "Civic office", region: "reg-a", capacity: 2, links: [] },
    "site-mine-a": { type: "metal_mine", owner: "Aland", explicitOwner: true, label: "Outback mine", region: "reg-b", capacity: 1, reserve: 300000, links: [] },
    "site-office-b": { type: "office", owner: "Aland", explicitOwner: true, label: "Old bureau", region: "reg-a", capacity: 3, links: [] },
  };
  state.modern.constructions = {
    "build-welfare-1": {
      id: "build-welfare-1",
      polity: "Aland",
      tokenType: "welfare",
      tokenId: "site-welfare-1",
      region: "reg-a",
      capacity: 1,
      label: "New welfare",
      icAllocated: 1,
      progressICDays: 100,
      efficiency: 0.5,
      status: "active",
      last: { workICDays: 30, inputs: { metals: 1200, rare_materials: 70, parts: 300 }, workers: 50, payroll: 300 },
    },
    "expand-office-a": {
      id: "expand-office-a",
      kind: "expand",
      polity: "Aland",
      tokenType: "office",
      tokenId: "site-office-a",
      region: "reg-a",
      capacity: 2,
      label: "Civic office",
      icAllocated: 4,
      progressICDays: 500,
      efficiency: 0.8,
      status: "active",
      last: { workICDays: 120, inputs: { metals: 3600, rare_materials: 48, parts: 300 }, workers: 200, payroll: 1200 },
    },
    "retool-mine-a": {
      id: "retool-mine-a",
      kind: "retool",
      polity: "Aland",
      tokenType: "factory",
      tokenId: "site-mine-a",
      region: "reg-b",
      capacity: 2,
      label: "Outback factory",
      icAllocated: 2,
      progressICDays: 50,
      efficiency: 1,
      status: "paused",
      last: { workICDays: 0, inputs: {}, workers: 0, payroll: 0 },
    },
    "retool-office-b": {
      id: "retool-office-b",
      kind: "retool",
      polity: "Aland",
      tokenType: "metal_mine",
      tokenId: "site-office-b",
      region: "reg-a",
      capacity: 2,
      reserve: 600000,
      label: "Old bureau",
      icAllocated: 3,
      progressICDays: 600,
      efficiency: 0.75,
      status: "active",
      last: { workICDays: 90, inputs: { metals: 20000, rare_materials: 400, parts: 3000 }, workers: 150, payroll: 900 },
    },
  };
  state.modern.pendingOrders = [];
  // 12 IC/day to production lines + 10 IC/day to construction = 22 allocated.
  state.modern.polities.Aland.factory = { capacityIC: 24, allocatedIC: 22, usedIC: 20, workers: 400 };
  return state;
};

const expectedExpansionConstructions = () => [
  {
    id: "build-welfare-1",
    polity: "Aland",
    kind: "build",
    tokenType: "welfare",
    tokenTypeLabel: "Welfare / Services",
    role: "welfare",
    region: "reg-a",
    capacity: 1,
    reserve: null,
    label: "New welfare",
    tokenId: "site-welfare-1",
    targetTokenId: "",
    icAllocated: 1,
    progressICDays: 100,
    targetICDays: 1000,
    progressRatio: 0.1,
    efficiency: 0.5,
    status: "active",
    occupied: false,
    last: {
      workICDays: 30,
      inputs: [
        { resourceId: "metals", label: "Metals", unit: "t", amount: 1200 },
        { resourceId: "rare_materials", label: "Rare materials", unit: "t", amount: 70 },
        { resourceId: "parts", label: "Parts", unit: "t", amount: 300 },
      ],
      workers: 50,
      payroll: 300,
    },
  },
  {
    id: "expand-office-a",
    polity: "Aland",
    kind: "expand",
    tokenType: "office",
    tokenTypeLabel: "Office / City",
    role: "office",
    region: "reg-a",
    capacity: 2,
    reserve: null,
    label: "Civic office",
    tokenId: "site-office-a",
    targetTokenId: "site-office-a",
    icAllocated: 4,
    progressICDays: 500,
    targetICDays: 2000,
    progressRatio: 0.25,
    efficiency: 0.8,
    status: "active",
    occupied: false,
    last: {
      workICDays: 120,
      inputs: [
        { resourceId: "metals", label: "Metals", unit: "t", amount: 3600 },
        { resourceId: "rare_materials", label: "Rare materials", unit: "t", amount: 48 },
        { resourceId: "parts", label: "Parts", unit: "t", amount: 300 },
      ],
      workers: 200,
      payroll: 1200,
    },
  },
  {
    id: "retool-mine-a",
    polity: "Aland",
    kind: "retool",
    tokenType: "factory",
    tokenTypeLabel: "Factory",
    role: "factory",
    region: "reg-b",
    capacity: 2,
    reserve: null,
    label: "Outback factory",
    tokenId: "site-mine-a",
    targetTokenId: "site-mine-a",
    icAllocated: 2,
    progressICDays: 50,
    targetICDays: 200,
    progressRatio: 0.25,
    efficiency: 1,
    status: "paused",
    occupied: false,
    last: { workICDays: 0, inputs: [], workers: 0, payroll: 0 },
  },
  {
    id: "retool-office-b",
    polity: "Aland",
    kind: "retool",
    tokenType: "metal_mine",
    tokenTypeLabel: "Metal Mine",
    role: "source",
    region: "reg-a",
    capacity: 2,
    reserve: 600000,
    label: "Old bureau",
    tokenId: "site-office-b",
    targetTokenId: "site-office-b",
    icAllocated: 3,
    progressICDays: 600,
    targetICDays: 1200,
    progressRatio: 0.5,
    efficiency: 0.75,
    status: "active",
    occupied: false,
    last: {
      workICDays: 90,
      inputs: [
        { resourceId: "metals", label: "Metals", unit: "t", amount: 20000 },
        { resourceId: "rare_materials", label: "Rare materials", unit: "t", amount: 400 },
        { resourceId: "parts", label: "Parts", unit: "t", amount: 3000 },
      ],
      workers: 150,
      payroll: 900,
    },
  },
];

test("buildable options list construction token types in definition order with joined materials", () => {
  const definition = constructionDefinition();
  const projection = projectLedger({ definition, state: baseState(), mode: "constrained", player: "Aland" });
  assert.equal(projection.installed, true);
  assert.equal(projection.error, "");
  assert.ok(projection.definition.modern, "modern definition summary is exposed");
  assert.deepEqual(projection.definition.modern.buildable, expectedBuildable());
  // "workshop" has no construction recipe and is not offered.
  assert.equal(projection.definition.modern.buildable.some((option) => option.id === "workshop"), false);
  // A modern definition whose types carry no construction recipes offers nothing.
  const withoutRecipes = constructionDefinition();
  for (const type of withoutRecipes.tokens.types) delete type.construction;
  const none = projectLedger({ definition: withoutRecipes, state: baseState(), mode: "constrained" });
  assert.equal(none.installed, true);
  assert.deepEqual(none.definition.modern.buildable, []);
  // Buildable options are available before the first tick, from the definition alone.
  const pending = projectLedger({ definition, state: null, mode: "constrained", player: "Aland" });
  assert.deepEqual(pending.definition.modern.buildable, expectedBuildable());
});

test("construction rows join token type labels, roles, recipes and last-tick inputs per polity", () => {
  const definition = constructionDefinition();
  const state = baseState();
  const before = JSON.stringify({ definition, state });
  const projection = projectLedger({ definition, state, mode: "constrained", player: "Aland" });
  assert.equal(projection.installed, true);
  assert.equal(projection.pending, false);
  assert.equal(projection.error, "");
  assert.equal(JSON.stringify({ definition, state }), before, "projectLedger must not mutate definition or state");
  assert.equal(projection.polities[0].polity, "Aland", "the player's polity is focused first");
  const aland = projection.polities.find((polity) => polity.polity === "Aland");
  const bland = projection.polities.find((polity) => polity.polity === "Bland");
  assert.deepEqual(aland.modern.constructions, expectedAlandConstructions());
  assert.deepEqual(bland.modern.constructions, expectedBlandConstructions());
  // Rows are sorted by project id and scoped to their owning polity.
  assert.deepEqual(aland.modern.constructions.map((project) => project.id), ["build-mine-1", "build-office-1"]);
  // Derived progress: target = icDaysPerCapacity * capacity; ratio clamped to 0..1.
  const office = aland.modern.constructions.find((project) => project.id === "build-office-1");
  assert.equal(office.targetICDays, 1000 * 2);
  assert.ok(Math.abs(office.progressRatio - 0.3) < 1e-12);
  const mine = aland.modern.constructions.find((project) => project.id === "build-mine-1");
  assert.equal(mine.targetICDays, 600 * 1);
  assert.equal(mine.reserve, 300000, "source projects keep their derived reserve");
  assert.equal(office.reserve, null, "non-source projects have no reserve");
  // Raw old projects without `kind` behave as builds: tokenId is the new site,
  // and targetTokenId is empty.
  for (const project of [...aland.modern.constructions, ...bland.modern.constructions]) {
    assert.equal(project.kind, "build");
    assert.equal(project.targetTokenId, "");
  }
  // Deterministic projection.
  assert.deepEqual(projection, projectLedger({ definition, state, mode: "constrained", player: "Aland" }));
});

test("pending orders carry their state position as index and are scoped to the owning polity", () => {
  const projection = projectLedger({ definition: constructionDefinition(), state: baseState(), mode: "constrained", player: "Aland" });
  const aland = projection.polities.find((polity) => polity.polity === "Aland");
  const bland = projection.polities.find((polity) => polity.polity === "Bland");
  assert.deepEqual(aland.modern.pendingOrders, [
    { index: 0, type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-a", capacity: 1, ic: 2, label: "New factory" },
    { index: 2, type: "cancelConstruction", polity: "Aland", id: "build-mine-1" },
  ]);
  assert.deepEqual(bland.modern.pendingOrders, [
    { index: 1, type: "setConstructionAllocation", polity: "Bland", id: "build-factory-1", ic: 0 },
  ]);
  // The index refers to the original position in state.modern.pendingOrders.
  const raw = baseState().modern.pendingOrders;
  for (const project of [...aland.modern.pendingOrders, ...bland.modern.pendingOrders]) {
    assert.deepEqual(project, { ...raw[project.index], index: project.index });
  }
});

test("factory allocation split reports production, construction and spare IC/day alongside legacy fields", () => {
  const projection = projectLedger({ definition: constructionDefinition(), state: baseState(), mode: "constrained", player: "Aland" });
  const aland = projection.polities.find((polity) => polity.polity === "Aland");
  const bland = projection.polities.find((polity) => polity.polity === "Bland");
  // Aland: lines 8 + 4 = 12; constructions 3 + 2 = 5; 12 + 5 = 17 allocated of 20.
  assert.deepEqual(aland.modern.factory, {
    capacityIC: 20,
    allocatedIC: 17,
    usedIC: 15,
    workers: 400,
    productionAllocatedIC: 12,
    constructionAllocatedIC: 5,
    spareIC: 3,
  });
  // Bland: no lines, one construction at 1 IC/day of 4 capacity.
  assert.deepEqual(bland.modern.factory, {
    capacityIC: 4,
    allocatedIC: 1,
    usedIC: 1,
    workers: 100,
    productionAllocatedIC: 0,
    constructionAllocatedIC: 1,
    spareIC: 3,
  });
  // Over-allocation never yields a negative spare pool.
  const over = baseState();
  over.modern.polities.Aland.factory = { capacityIC: 10, allocatedIC: 14, usedIC: 10, workers: 400 };
  const overProjection = projectLedger({ definition: constructionDefinition(), state: over, mode: "constrained", player: "Aland" });
  assert.equal(overProjection.polities.find((polity) => polity.polity === "Aland").modern.factory.spareIC, 0);
  assert.equal(overProjection.polities.find((polity) => polity.polity === "Aland").modern.factory.productionAllocatedIC, 12);
  assert.equal(overProjection.polities.find((polity) => polity.polity === "Aland").modern.factory.constructionAllocatedIC, 5);
});

test("buildLedgerBrief adds bounded Construction lines for projects and pending orders", () => {
  const definition = constructionDefinition();
  const state = baseState();
  const brief = buildLedgerBrief({ definition, state, mode: "constrained", player: "Aland" });
  assert.ok(brief.startsWith("[Ledger Brief — engine-owned; mode: constrained; plan: engine-only]"));
  assert.ok(brief.includes(LEDGER_ENGINE_PHRASE));
  assert.ok(brief.length <= LIMITS.briefChars, `brief is ${brief.length} chars, cap is ${LIMITS.briefChars}`);
  assert.ok(brief.includes("  Construction: 2 projects (1 active, 1 paused), 2 pending orders."), brief);
  assert.ok(brief.includes("  Construction: Outback mine paused, IC 2/day, progress 300/600 IC-days (50%), eff 100%."), brief);
  assert.ok(brief.includes("  Construction: Civic office active, IC 3/day, progress 600/2,000 IC-days (30%), eff 75%."), brief);
  // Non-focus polities keep their modern detail out of the brief.
  assert.ok(brief.includes("Bland: treasury 800 $, debt 0 $."));
  assert.ok(!brief.includes("Border factory"), "the non-focus polity's construction projects are not listed");
  assert.equal(brief, buildLedgerBrief({ definition, state, mode: "constrained", player: "Aland" }));

  // Without a focus every polity is detailed, including its construction block.
  const full = buildLedgerBrief({ definition, state, mode: "constrained" });
  assert.ok(full.length <= LIMITS.briefChars, `full brief is ${full.length} chars, cap is ${LIMITS.briefChars}`);
  assert.ok(full.includes("  Construction: 1 project (0 active, 1 paused), 1 pending order."), full);
  assert.ok(full.includes("  Construction: Border factory paused, IC 1/day, progress 20/100 IC-days (20%), eff 50%."), full);

  // Pending orders alone still produce a Construction line ("no projects").
  const pendingOnly = baseState();
  pendingOnly.modern.constructions = {};
  pendingOnly.modern.pendingOrders = [{ type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-a", capacity: 1, ic: 2 }];
  const pendingBrief = buildLedgerBrief({ definition, state: pendingOnly, mode: "constrained", player: "Aland" });
  assert.ok(pendingBrief.includes("  Construction: no projects, 1 pending order."), pendingBrief);
  assert.ok(!pendingBrief.includes("Civic office"));

  // Constructions without pending orders omit the pending count.
  const projectsOnly = baseState();
  projectsOnly.modern.pendingOrders = [];
  const projectsBrief = buildLedgerBrief({ definition, state: projectsOnly, mode: "constrained", player: "Aland" });
  assert.ok(projectsBrief.includes("  Construction: 2 projects (1 active, 1 paused)."), projectsBrief);
  assert.ok(!projectsBrief.includes("pending order"));

  // Modern state with neither projects nor queued orders adds no Construction line.
  const quiet = baseState();
  quiet.modern.constructions = {};
  quiet.modern.pendingOrders = [];
  const quietBrief = buildLedgerBrief({ definition, state: quiet, mode: "constrained", player: "Aland" });
  assert.ok(!quietBrief.includes("Construction:"), quietBrief);

  // Narrative mode stays empty, as for every ledger.
  assert.equal(buildLedgerBrief({ definition, state, mode: "narrative", player: "Aland" }), "");
});

test("the Construction brief block lists at most four projects and respects the character cap", () => {
  const definition = constructionDefinition();
  const state = baseState();
  for (let index = 1; index <= 7; index += 1) {
    const id = `build-extra-${String(index).padStart(2, "0")}`;
    state.modern.constructions[id] = {
      id,
      polity: "Aland",
      tokenType: "factory",
      tokenId: `site-factory-extra-${index}`,
      region: "reg-a",
      capacity: 1,
      label: `Extra factory ${index}`,
      icAllocated: 1,
      progressICDays: 10,
      efficiency: 0.5,
      status: "active",
      last: { workICDays: 0, inputs: {}, workers: 0, payroll: 0 },
    };
  }
  const brief = buildLedgerBrief({ definition, state, mode: "constrained", player: "Aland" });
  assert.ok(brief.length <= LIMITS.briefChars, `brief is ${brief.length} chars, cap is ${LIMITS.briefChars}`);
  assert.ok(brief.includes("  Construction: 9 projects (8 active, 1 paused), 2 pending orders."), brief);
  // Sorted by project id: extra-01..04 are shown, the rest are elided.
  assert.ok(brief.includes("  Construction: Extra factory 1 active, IC 1/day, progress 10/100 IC-days (10%), eff 50%."), brief);
  assert.ok(brief.includes("  Construction: Extra factory 4 active, IC 1/day, progress 10/100 IC-days (10%), eff 50%."), brief);
  assert.ok(!brief.includes("Extra factory 5"), "the fifth project is not listed individually");
  assert.ok(brief.includes("  Construction: (+5 more projects)."), brief);

  // A tight cap drops the long optional lines (including the construction
  // summary and project lines) into the omission note, never exceeding the
  // budget and never losing the engine-authority header/phrase.
  const cap = 500;
  const tight = buildLedgerBrief({ definition, state, mode: "constrained", player: "Aland", maxChars: cap });
  assert.ok(tight.length <= cap, `tight brief is ${tight.length} chars, cap is ${cap}`);
  assert.ok(tight.startsWith("[Ledger Brief — engine-owned; mode: constrained; plan: engine-only]"));
  assert.ok(tight.includes(LEDGER_ENGINE_PHRASE));
  assert.ok(!tight.includes("Outback mine") && !tight.includes("Extra factory"), "project detail lines are omitted when they do not fit");
  assert.ok(!tight.includes("Modern economy:"), "other long optional modern lines are omitted at this cap too");
  assert.ok(tight.includes("more ledger line(s) omitted"), tight);
  assert.equal(tight, buildLedgerBrief({ definition, state, mode: "constrained", player: "Aland", maxChars: cap }));

  // The hard floor (300) still keeps the authority phrase and stays in budget.
  const tiny = buildLedgerBrief({ definition, state, mode: "constrained", player: "Aland", maxChars: 300 });
  assert.ok(tiny.length <= 300, `tiny brief is ${tiny.length} chars`);
  assert.ok(tiny.includes(LEDGER_ENGINE_PHRASE));
});

test("expand and retool construction rows expose kind and targetTokenId with recipe-based target IC-days", () => {
  const definition = constructionDefinition();
  const state = expansionState();
  const before = JSON.stringify({ definition, state });
  const projection = projectLedger({ definition, state, mode: "constrained", player: "Aland" });
  assert.equal(projection.installed, true);
  assert.equal(projection.pending, false);
  assert.equal(projection.error, "");
  assert.equal(JSON.stringify({ definition, state }), before, "projectLedger must not mutate definition or state");
  assert.equal(projection.polities[0].polity, "Aland", "the player's polity is focused first");
  const aland = projection.polities.find((polity) => polity.polity === "Aland");
  const bland = projection.polities.find((polity) => polity.polity === "Bland");
  assert.deepEqual(aland.modern.constructions, expectedExpansionConstructions());
  assert.deepEqual(bland.modern.constructions, [], "expand/retool projects stay scoped to their owning polity");

  // Rows are sorted by project id; targetTokenId repeats tokenId for
  // expand/retool (the existing site) and is empty for build (the new site).
  assert.deepEqual(aland.modern.constructions.map((project) => project.id), [
    "build-welfare-1",
    "expand-office-a",
    "retool-mine-a",
    "retool-office-b",
  ]);
  for (const project of aland.modern.constructions) {
    if (project.kind === "build") {
      assert.equal(project.targetTokenId, "", `${project.id} is a build and has no target token`);
      assert.ok(project.tokenId.length > 0, `${project.id} keeps its new tokenId`);
    } else {
      assert.ok(["expand", "retool"].includes(project.kind));
      assert.equal(project.targetTokenId, project.tokenId, `${project.id} targets its existing token id`);
    }
  }

  // targetICDays is always tokenType's construction recipe × capacity:
  // expand uses the ADDED capacity (office 1000 × 2), retool uses the TARGET
  // capacity with the NEW type's recipe (factory 100 × 2, metal_mine 600 × 2),
  // and an old build without `kind` keeps the existing build calculation.
  const byId = new Map(aland.modern.constructions.map((project) => [project.id, project]));
  const build = byId.get("build-welfare-1");
  assert.equal(build.kind, "build", "a raw project without kind defaults to build");
  assert.equal(build.targetICDays, 1000 * 1);
  const expand = byId.get("expand-office-a");
  assert.equal(expand.kind, "expand");
  assert.equal(expand.tokenType, "office");
  assert.equal(expand.capacity, 2, "expand capacity is the added capacity");
  assert.equal(expand.targetICDays, 1000 * 2);
  assert.equal(expand.reserve, null, "expanding a non-source site has no reserve");
  const retoolFactory = byId.get("retool-mine-a");
  assert.equal(retoolFactory.kind, "retool");
  assert.equal(retoolFactory.tokenType, "factory", "retool rows use the NEW target type for labels, role and recipe");
  assert.equal(retoolFactory.tokenTypeLabel, "Factory");
  assert.equal(retoolFactory.capacity, 2, "retool capacity is the target capacity");
  assert.equal(retoolFactory.targetICDays, 100 * 2);
  assert.equal(retoolFactory.reserve, null, "retooling to a non-source type has no reserve");
  const retoolSource = byId.get("retool-office-b");
  assert.equal(retoolSource.kind, "retool");
  assert.equal(retoolSource.tokenType, "metal_mine");
  assert.equal(retoolSource.targetICDays, 600 * 2);
  assert.equal(retoolSource.reserve, 600000, "retooling to a source keeps the derived reserve");
  assert.equal(retoolSource.tokenId, "site-office-b", "retool rows keep the target's stable token id");

  // Every kind shares the construction IC pool.
  assert.equal(aland.modern.factory.productionAllocatedIC, 12);
  assert.equal(aland.modern.factory.constructionAllocatedIC, 1 + 4 + 2 + 3);
  assert.equal(aland.modern.factory.spareIC, 24 - 12 - 10);
  // Deterministic projection.
  assert.deepEqual(projection, projectLedger({ definition, state, mode: "constrained", player: "Aland" }));
});

test("buildLedgerBrief prefixes Expand/Retool only for non-build construction lines", () => {
  const definition = constructionDefinition();
  const state = expansionState();
  const brief = buildLedgerBrief({ definition, state, mode: "constrained", player: "Aland" });
  assert.ok(brief.startsWith("[Ledger Brief — engine-owned; mode: constrained; plan: engine-only]"));
  assert.ok(brief.includes(LEDGER_ENGINE_PHRASE));
  assert.ok(brief.length <= LIMITS.briefChars, `brief is ${brief.length} chars, cap is ${LIMITS.briefChars}`);
  assert.ok(brief.includes("  Construction: 4 projects (3 active, 1 paused)."), brief);
  // A build row (here a raw old project with no kind) keeps the unchanged text.
  assert.ok(brief.includes("  Construction: New welfare active, IC 1/day, progress 100/1,000 IC-days (10%), eff 50%."), brief);
  // Expand / retool rows carry the kind label in front of the project label.
  assert.ok(brief.includes("  Construction: Expand Civic office active, IC 4/day, progress 500/2,000 IC-days (25%), eff 80%."), brief);
  assert.ok(brief.includes("  Construction: Retool Outback factory paused, IC 2/day, progress 50/200 IC-days (25%), eff 100%."), brief);
  assert.ok(brief.includes("  Construction: Retool Old bureau active, IC 3/day, progress 600/1,200 IC-days (50%), eff 75%."), brief);
  // Build lines are never prefixed with the kind name.
  assert.ok(!brief.includes("Construction: Build "), brief);
  assert.equal(brief, buildLedgerBrief({ definition, state, mode: "constrained", player: "Aland" }));
});

test("malformed construction state and pending orders never throw and fall back safely", () => {
  const definition = constructionDefinition();

  // No state at all: pending starting position with empty construction rows.
  const pending = projectLedger({ definition, state: null, mode: "constrained", player: "Aland" });
  assert.equal(pending.installed, true);
  assert.equal(pending.pending, true);
  const pendingAland = pending.polities.find((polity) => polity.polity === "Aland").modern;
  assert.deepEqual(pendingAland.constructions, []);
  assert.deepEqual(pendingAland.pendingOrders, []);
  assert.ok(pendingAland.factory && pendingAland.factory.spareIC === 0);

  // Garbage construction/pending blocks: safe empty arrays, finite factory values.
  const malformed = baseState();
  malformed.modern.constructions = "not-an-object";
  malformed.modern.pendingOrders = { not: "an-array" };
  let projected;
  assert.doesNotThrow(() => {
    projected = projectLedger({ definition, state: malformed, mode: "constrained", player: "Aland" });
  });
  assert.equal(projected.installed, true);
  for (const polity of projected.polities) {
    assert.ok(Array.isArray(polity.modern.constructions));
    assert.ok(Array.isArray(polity.modern.pendingOrders));
    for (const key of ["capacityIC", "allocatedIC", "usedIC", "workers", "productionAllocatedIC", "constructionAllocatedIC", "spareIC"]) {
      assert.ok(Number.isFinite(polity.modern.factory[key]), `${polity.polity}.modern.factory.${key} must be finite`);
      assert.ok(polity.modern.factory[key] >= 0, `${polity.polity}.modern.factory.${key} must be non-negative`);
    }
  }

  // A mix of invalid project entries and a partial-but-valid project: invalid
  // ones are dropped or zeroed, never leaking NaN/negative values.
  const messy = baseState();
  messy.modern.constructions = {
    "bad-null": null,
    "bad-number": 42,
    "bad-unknown-type": { id: "bad-unknown-type", polity: "Aland", tokenType: "no_such_type", region: "reg-a", capacity: 1, icAllocated: 1 },
    "bad-unbuildable": { id: "bad-unbuildable", polity: "Aland", tokenType: "workshop", region: "reg-a", capacity: 1, icAllocated: 1 },
    "bad-capacity": { id: "bad-capacity", polity: "Aland", tokenType: "factory", region: "reg-a", capacity: -3, icAllocated: 1 },
    "bad-region": { id: "bad-region", polity: "Aland", tokenType: "factory", region: "  ", capacity: 1, icAllocated: 1 },
    "build-partial-1": {
      id: "build-partial-1",
      polity: "Aland",
      tokenType: "office",
      tokenId: "site-partial-1",
      region: "reg-a",
      capacity: 1,
      icAllocated: -4,
      progressICDays: -10,
      efficiency: 9,
      status: "exploded",
      last: { workICDays: -5, inputs: { metals: -10, unknown_resource: 5, rare_materials: 1 }, workers: "bad", payroll: -2 },
    },
  };
  messy.modern.pendingOrders = [
    null,
    7,
    "nope",
    { type: "orderConstruction", polity: "Aland", tokenType: "office", region: "reg-a", capacity: 1, ic: 1 },
    { type: "cancelConstruction", polity: "Aland", id: "build-partial-1" },
    { type: "setConstructionAllocation", polity: "Bland", id: "missing", ic: 0 },
  ];
  let messyProjection;
  assert.doesNotThrow(() => {
    messyProjection = projectLedger({ definition, state: messy, mode: "constrained", player: "Aland" });
  });
  assert.equal(messyProjection.installed, true);
  const messyAland = messyProjection.polities.find((polity) => polity.polity === "Aland").modern;
  const messyBland = messyProjection.polities.find((polity) => polity.polity === "Bland").modern;
  for (const polity of messyProjection.polities) {
    for (const project of polity.modern.constructions) {
      for (const key of ["capacity", "icAllocated", "progressICDays", "targetICDays", "progressRatio", "efficiency"]) {
        assert.ok(Number.isFinite(project[key]), `${project.id}.${key} must be finite`);
        assert.ok(project[key] >= 0, `${project.id}.${key} must be non-negative`);
      }
      assert.ok(project.progressRatio <= 1, "progressRatio is clamped to 0..1");
      assert.ok(project.efficiency <= 1, "efficiency is clamped to 0..1");
      assert.ok(["active", "paused"].includes(project.status));
      assert.ok(Array.isArray(project.last.inputs));
      for (const input of project.last.inputs) {
        assert.ok(input.resourceId.length > 0);
        assert.ok(Number.isFinite(input.amount) && input.amount > 0, "only positive consumed amounts are listed");
      }
      for (const key of ["workICDays", "workers", "payroll"]) {
        assert.ok(Number.isFinite(project.last[key]) && project.last[key] >= 0, `${project.id}.last.${key} must be non-negative`);
      }
    }
    for (const order of polity.modern.pendingOrders) {
      assert.equal(Number.isInteger(order.index), true);
      assert.ok(order.index >= 0 && order.index < messy.modern.pendingOrders.length, "index stays within the queued batch");
    }
  }
  // Invalid projects are gone; the partial project survives with safe fallbacks.
  assert.deepEqual(messyAland.constructions.map((project) => project.id), ["build-partial-1"]);
  const partial = messyAland.constructions[0];
  assert.equal(partial.tokenTypeLabel, "Office / City");
  assert.equal(partial.role, "office");
  assert.equal(partial.capacity, 1);
  assert.equal(partial.targetICDays, 1000);
  assert.equal(partial.progressICDays, 0);
  assert.equal(partial.progressRatio, 0);
  assert.equal(partial.icAllocated, 0);
  assert.ok(partial.efficiency >= 0 && partial.efficiency <= 1);
  assert.ok(["active", "paused"].includes(partial.status));
  assert.equal(partial.reserve, null);
  assert.equal(partial.tokenId, "site-partial-1");
  assert.equal(partial.kind, "build", "a raw project without kind projects as a build");
  assert.equal(partial.targetTokenId, "", "a build has no target token");
  assert.ok(partial.label.length > 0, "label falls back to the token type label");
  assert.equal(partial.last.workICDays, 0);
  assert.equal(partial.last.workers, 0);
  assert.equal(partial.last.payroll, 0);
  assert.deepEqual(partial.last.inputs, [{ resourceId: "rare_materials", label: "Rare materials", unit: "t", amount: 1 }]);
  // Non-record pending entries are dropped by normalization; the surviving raw
  // commands keep their normalized batch positions. Bland's scoped order only
  // appears on Bland's row.
  const survivingOrders = messy.modern.pendingOrders.filter((entry) => entry && typeof entry === "object" && !Array.isArray(entry));
  assert.deepEqual(messyAland.pendingOrders.map((order) => order.index), [0, 1]);
  assert.deepEqual(messyBland.pendingOrders.map((order) => order.index), [2]);
  for (const order of messyAland.pendingOrders) {
    assert.equal(order.polity, "Aland");
    assert.deepEqual(order, { ...survivingOrders[order.index], index: order.index });
  }
  for (const order of messyBland.pendingOrders) {
    assert.equal(order.polity, "Bland");
    assert.deepEqual(order, { ...survivingOrders[order.index], index: order.index });
  }
  // The brief over malformed state never throws, stays in budget and still
  // carries the authority header/phrase.
  let messyBrief;
  assert.doesNotThrow(() => {
    messyBrief = buildLedgerBrief({ definition, state: messy, mode: "constrained", player: "Aland" });
  });
  assert.ok(messyBrief.length <= LIMITS.briefChars);
  assert.ok(messyBrief.startsWith("[Ledger Brief — engine-owned; mode: constrained; plan: engine-only]"));
  assert.ok(messyBrief.includes(LEDGER_ENGINE_PHRASE));
});

test("legacy definitions stay unchanged even when modern construction data is present in state", () => {
  const legacy = constructionDefinition();
  delete legacy.modern;
  legacy.id = "legacy-construction-summary";
  for (const type of legacy.tokens.types) delete type.construction;
  const stateWithModern = baseState();
  stateWithModern.definitionId = "legacy-construction-summary";

  const projection = projectLedger({ definition: legacy, state: stateWithModern, mode: "constrained", player: "Aland" });
  assert.equal(projection.installed, true);
  assert.equal(Object.prototype.hasOwnProperty.call(projection.definition, "modern"), false, "legacy projection.definition has no modern key");
  const aland = projection.polities.find((polity) => polity.polity === "Aland");
  assert.equal(Object.prototype.hasOwnProperty.call(aland, "modern"), false, "legacy polity row has no modern key");
  assert.equal(Object.prototype.hasOwnProperty.call(aland, "constructions"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(aland, "pendingOrders"), false);
  assert.deepEqual(Object.keys(aland).sort(), [
    "bottlenecks", "debt", "fiscal", "isPlayer", "labor", "policies", "polity", "population",
    "resources", "sectors", "stocks", "tokens", "trade", "treasury", "variables", "variablesList",
  ]);

  // The legacy brief contains no modern or construction lines, and matches the
  // brief for a state with no modern block at all.
  const stateWithoutModern = JSON.parse(JSON.stringify(stateWithModern));
  delete stateWithoutModern.modern;
  const brief = buildLedgerBrief({ definition: legacy, state: stateWithModern, mode: "constrained", player: "Aland" });
  assert.doesNotMatch(brief, /Modern economy|Welfare:|Production lines:|Construction:|Equipment stockpile:/);
  assert.ok(brief.length <= LIMITS.briefChars);
  assert.equal(brief, buildLedgerBrief({ definition: legacy, state: stateWithoutModern, mode: "constrained", player: "Aland" }));
});
