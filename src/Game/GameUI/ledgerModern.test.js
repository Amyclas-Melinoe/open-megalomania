/*! Open Megalomania — fork: the Ledger's modern-economy sections, notice and catalog contract tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/GameUI/ledgerModern.test.js
//
// The panel is JSX and only renders in a browser. This file pins the contract
// the Ledger's modern sections rely on two ways: at the source boundary (the
// sections appear only when a row carries `modern`, every field of the
// projection shape is read, legacy rows keep their old sections when `modern`
// is absent, dynamic labels carry data-no-translate while fixed prose does
// not, the four modern bottleneck codes have player labels), and against the
// real `projectLedger` with a hand-built modern definition/state fixture (the
// rows the sections read, the retooling line, the non-zero stockpile and the
// per-line bottleneck note all match contract §1.5). The notice is checked
// for player-facing copy and every string these two files render is checked
// against the sorted English catalog without colliding with the institution
// authoring screens. No test here runs an engine tick or mutates a world.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { extractFromSource, catalogText } from "../../../scripts/i18n/extractStrings.mjs";
import { buildM1Fixture } from "../../engine/economy/m1Fixture.js";
import { buildMapFacts } from "../../engine/map/mapFacts.js";
import { SYNTHETIC_WORLD, syntheticRegionsFeatureCollection } from "../../engine/map/syntheticMap.js";
import { buildModernEconomyDefinition } from "../../engine/economy/modernPreset.js";
import { createEconomyState } from "../../engine/economy/state.js";
import { projectLedger } from "../../engine/economy/summary.js";
import { NOTICE_UPDATES } from "./updates/notes.js";

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8");
const ledger = read("./ledger.jsx");
const notes = read("./updates/notes.js");
const catalog = JSON.parse(read("../../../public/lang/catalog-en.json"));
const catalogSet = new Set(catalog);
const institutionSource = `${read("./InstitutionsWorkspace.jsx")}\n${read("./InstitutionAuthoringPanel.jsx")}`;

// The strings this change adds to the catalog: 34 from ledger.jsx (four new
// bottleneck labels, the modern section headings, metric labels and empty-state
// hints) and 6 from the modern industry notice (its title and five lines).
// Pinned so the catalog addition stays reviewable and collision-checked; the
// extractor check below also proves the two files need no other new entries.
const NEW_STRINGS = [
  "Allocated capacity",
  "Cost-centre workers",
  "Coverage",
  "Covered people",
  "Economy sites your country owns now appear on the map with icons for offices, factories, welfare sites, mines, oil fields and power plants.",
  "Efficiency",
  "Equipment shortage",
  "Equipment stock",
  "Factories, payroll and welfare",
  "Factory allocated",
  "Factory capacity",
  "Factory capacity limit",
  "Factory used",
  "Factory workers",
  "Funded ratio",
  "GDP (monthly)",
  "Growth rate",
  "Housing capacity",
  "Inputs used last tick",
  "Interest",
  "No equipment is in stock for this economy.",
  "No production lines are set for this economy.",
  "Office workers",
  "Output last tick",
  "Payroll",
  "Payroll last tick",
  "Payroll shortage",
  "Production lines",
  "Queued units",
  "Retool ticks left",
  "Scenarios can now include a modern economy: factories and production lines make equipment, while offices, mines, power plants and welfare sites put people to work.",
  "Tax revenue",
  "The Ledger now shows workforce and payroll, welfare coverage and population growth, each production line's progress and efficiency, and the equipment in stock.",
  "Unemployed",
  "Welfare",
  "Welfare shortfall",
  "Workers are paid from tax revenue and borrowing; when the money runs short, sites and factories are funded only in part.",
  "Workers last tick",
  "Workforce & payroll",
  "Workshop authors can attach a modern economy to a scenario and bind places on the map as economy sites, with a map icon that matches each site's kind.",
];

// The modern sections in LedgerPanel: from the `modern` gate to the legacy
// "Stocks & demand" section that follows them.
const modernStart = ledger.indexOf("{modern && (");
const stocksStart = ledger.indexOf('<Section title="Stocks & demand">');
const modernSections = modernStart >= 0 && stocksStart > modernStart ? ledger.slice(modernStart, stocksStart) : "";
// The modern row components (MetricLine, LineRow) defined above the panel.
const modernComponentsStart = ledger.indexOf("const MetricLine = ");
const modernComponentsEnd = ledger.indexOf("const VariableRow = ");
const modernComponents = modernComponentsStart >= 0 && modernComponentsEnd > modernComponentsStart
  ? ledger.slice(modernComponentsStart, modernComponentsEnd)
  : "";

// A hand-built modern scenario and its saved state, shaped as contract §1.1
// and §1.2 describe; no tick is run. Two polities: Aland with active, paused
// and retooling lines plus a non-zero stockpile and a line-scoped bottleneck,
// and Bland with a retooling line and nothing in stock.
const modernFixture = () => ({
  definition: {
    version: 1,
    id: "modern-ledger-test",
    label: "Modern ledger test",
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
        { id: "destroyer", label: "Destroyer", category: "naval", issue: "1 ship", icDays: 3600, manpower: 0, inputs: { metals: 500, parts: 100 }, outputKind: "stockpile" },
        { id: "rifle", label: "Rifle", category: "small-arms", issue: "1 battalion", icDays: 100, manpower: 0, inputs: { metals: 2, parts: 1 }, outputKind: "stockpile" },
        { id: "parts", label: "Parts", category: "part", issue: "1 t", icDays: 0.5, manpower: 0, inputs: { metals: 2 }, outputKind: "resource", outputResource: "parts" },
      ],
    },
  },
  state: {
    version: 1,
    definitionId: "modern-ledger-test",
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
        bottlenecks: [{ code: "equipment_shortage", message: "Only 40 IC-days of work possible for want of Metals.", polity: "Aland", line: "line-destroyer-1", resource: "metals", amount: 200 }],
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
        "line-destroyer-1": { id: "line-destroyer-1", polity: "Aland", product: "destroyer", icAllocated: 8, progressICDays: 1800, efficiency: 0.6, retoolTicksRemaining: 0, pendingProduct: "", status: "active", last: { workICDays: 240, inputs: { metals: 40, parts: 8 }, outputUnits: 0, outputResource: "destroyer", workers: 400, payroll: 500 } },
        "line-parts-1": { id: "line-parts-1", polity: "Aland", product: "parts", icAllocated: 2, progressICDays: 0.2, efficiency: 0.75, retoolTicksRemaining: 0, pendingProduct: "", status: "active", last: { workICDays: 60, inputs: { metals: 240 }, outputUnits: 20, outputResource: "parts", workers: 100, payroll: 125 } },
        "line-rifle-1": { id: "line-rifle-1", polity: "Aland", product: "rifle", icAllocated: 0, progressICDays: 50, efficiency: 0.25, retoolTicksRemaining: 0, pendingProduct: "", status: "paused", last: { workICDays: 0, inputs: { metals: 0, parts: 0 }, outputUnits: 0, outputResource: "rifle", workers: 0, payroll: 0 } },
        "line-brigade-1": { id: "line-brigade-1", polity: "Bland", product: "rifle", icAllocated: 1, progressICDays: 50, efficiency: 0.5, retoolTicksRemaining: 2, pendingProduct: "destroyer", status: "retooling", last: { workICDays: 0, inputs: {}, outputUnits: 0, outputResource: "", workers: 0, payroll: 0 } },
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
  },
});

test("a legacy definition projects no modern block, so old rows keep their old sections", () => {
  // No tick: the fixture's own opening state is enough to prove the gate. A
  // legacy row without `modern` never enters any of the new sections.
  const base = buildM1Fixture();
  const projection = projectLedger({ definition: base.definition, state: base.state, mode: "constrained", player: "Aland" });
  assert.equal(projection.installed, true);
  assert.ok(projection.polities.length > 0, "the legacy fixture projects polities");
  for (const row of projection.polities) {
    assert.equal(Object.hasOwn(row, "modern"), false, `${row.polity} must not carry a modern block`);
  }
  assert.equal(projection.definition.modern, undefined, "a legacy definition has no modern summary");
});

test("a hand-built modern definition projects the exact row.modern shape the sections read", () => {
  const { definition, state } = modernFixture();
  const projection = projectLedger({ definition, state, mode: "constrained", player: "Aland", focusPolity: "Aland" });
  assert.equal(projection.installed, true);
  assert.equal(projection.error, "");
  assert.equal(projection.pending, false);
  const row = projection.polities[0];
  assert.equal(row.polity, "Aland");
  assert.equal(Object.hasOwn(row, "modern"), true, "a modern row carries its own modern block");
  const modern = row.modern;

  // Workforce, payroll, welfare and factory metrics: every field the sections
  // render is present with the state's values.
  assert.deepEqual(
    {
      gdpMonthly: modern.gdpMonthly, taxRevenue: modern.taxRevenue, payroll: modern.payroll, interest: modern.interest,
      borrowing: modern.borrowing, financingGap: modern.financingGap, fundedRatio: modern.fundedRatio,
      officeWorkers: modern.officeWorkers, costCentreWorkers: modern.costCentreWorkers, unemployed: modern.unemployed,
    },
    {
      gdpMonthly: 1600000, taxRevenue: 400000, payroll: 250000, interest: 10000,
      borrowing: 5000, financingGap: 0, fundedRatio: 1,
      officeWorkers: 800, costCentreWorkers: 500, unemployed: 200,
    },
  );
  assert.deepEqual(modern.factory, {
    capacityIC: 10, allocatedIC: 10, usedIC: 10, workers: 500,
    productionAllocatedIC: 10, constructionAllocatedIC: 0, spareIC: 0,
  });
  assert.deepEqual(modern.welfare, { coverage: 0.8, coveredPeople: 8000, housingCapacity: 12000, growthRate: 0.0013, populationBefore: 10000, populationAfter: 10013 });
  assert.equal(row.population, 10000, "covered people / population can be shown against the row's population");

  // Production lines: sorted by id, only this polity's; statuses and progress
  // fields are exactly what LineRow reads.
  assert.deepEqual(modern.lines.map((line) => line.id), ["line-destroyer-1", "line-parts-1", "line-rifle-1"]);
  assert.deepEqual(modern.lines.map((line) => line.status), ["active", "active", "paused"]);
  const destroyer = modern.lines[0];
  assert.deepEqual(
    {
      productLabel: destroyer.productLabel, issue: destroyer.issue, icDays: destroyer.icDays, icAllocated: destroyer.icAllocated,
      progressICDays: destroyer.progressICDays, queuedUnits: destroyer.queuedUnits, efficiency: destroyer.efficiency,
      retoolTicksRemaining: destroyer.retoolTicksRemaining, pendingProductLabel: destroyer.pendingProductLabel,
    },
    {
      productLabel: "Destroyer", issue: "1 ship", icDays: 3600, icAllocated: 8,
      progressICDays: 1800, queuedUnits: 0, efficiency: 0.6,
      retoolTicksRemaining: 0, pendingProductLabel: "",
    },
  );
  // Progress fraction for the bar: half of a destroyer's 3,600 IC-days.
  assert.equal(destroyer.progressICDays / destroyer.icDays, 0.5);
  assert.deepEqual(destroyer.last, {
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
  });
  const partsLine = modern.lines[1];
  assert.equal(partsLine.last.outputUnits, 20);
  assert.equal(partsLine.last.outputLabel, "Parts");
  assert.deepEqual(partsLine.last.inputs, [{ resourceId: "metals", label: "Metals", unit: "t", amount: 240 }]);
  const pausedLine = modern.lines[2];
  assert.equal(pausedLine.last.workers, 0);
  assert.deepEqual(pausedLine.last.inputs, [], "inputs list only what was consumed");

  // Equipment stock: non-zero entries only, in catalog order, with labels and
  // issue units.
  assert.deepEqual(modern.stockpile, [
    { equipmentId: "destroyer", label: "Destroyer", category: "naval", issue: "1 ship", count: 2 },
    { equipmentId: "rifle", label: "Rifle", category: "small-arms", issue: "1 battalion", count: 4 },
  ]);

  // Line-scoped bottleneck note: the projection keeps `line`, and the panel's
  // own filter picks it for the destroyer line only.
  const filtered = (line) => projection.topBottlenecks.filter((entry) => entry.line === line.id && (!entry.polity || entry.polity === row.polity));
  assert.equal(filtered(destroyer).length, 1);
  assert.equal(filtered(destroyer)[0].code, "equipment_shortage");
  assert.equal(filtered(destroyer)[0].message, "Only 40 IC-days of work possible for want of Metals.");
  assert.equal(filtered(partsLine).length, 0);
  assert.equal(filtered(pausedLine).length, 0);

  // The other polity: underfunded (fundedRatio 0.75 with cost-centre workers),
  // a retooling line showing pending product and ticks, and an empty stockpile
  // that reaches the empty-state hint.
  const bland = projection.polities.find((polity) => polity.polity === "Bland");
  assert.equal(bland.modern.fundedRatio, 0.75);
  assert.equal(bland.modern.costCentreWorkers, 100);
  assert.equal(bland.modern.fundedRatio < 1 && bland.modern.costCentreWorkers > 0, true, "the underfunded warning shows for Bland");
  assert.equal(Object.hasOwn(bland.modern, "lines"), true);
  assert.deepEqual(bland.modern.lines.map((line) => line.id), ["line-brigade-1"], "only Bland's own line is on Bland's row");
  const retooling = bland.modern.lines[0];
  assert.equal(retooling.status, "retooling");
  assert.equal(retooling.pendingProduct, "destroyer");
  assert.equal(retooling.pendingProductLabel, "Destroyer");
  assert.equal(retooling.retoolTicksRemaining, 2);
  assert.equal(retooling.productLabel, "Rifle");
  assert.equal(retooling.last.outputLabel, "");
  assert.deepEqual(bland.modern.stockpile, [], "a zero stockpile projects empty so the hint shows");

  // The modern definition summary is present for a modern definition, and no
  // legacy-only assumptions leak into the rows.
  assert.equal(projection.definition.modern.equipmentCount, 3);
  assert.equal(projection.definition.modern.gdpPerPerson, 20000);
});

test("modern sections are gated on row.modern, sit before the legacy rows, and are read-only", () => {
  assert.match(ledger, /const modern = focusedRow\?\.modern \?\? null;/);
  assert.match(ledger, /const modernFactory = modern\?\.factory \?\? \{\};/);
  assert.match(ledger, /const modernWelfare = modern\?\.welfare \?\? \{\};/);
  assert.match(ledger, /const modernLines = Array\.isArray\(modern\?\.lines\) \? modern\.lines : \[\];/);
  assert.match(ledger, /const modernStockpile = \(Array\.isArray\(modern\?\.stockpile\) \? modern\.stockpile : \[\]\)\.filter\(\(item\) => Number\(item\.count\) > 0\);/);
  assert.match(ledger, /const modernFundedRatio = clampRatio\(modern\?\.fundedRatio \?\? 1\);/);
  assert.match(ledger, /const modernUnderfunded = Boolean\(modern\) && Number\(modern\.costCentreWorkers\) > 0 && modernFundedRatio < 1;/);
  assert.ok(modernSections.length > 1000, "the modern sections are present in LedgerPanel");
  assert.ok(stocksStart > modernStart, "modern sections sit before the legacy Stocks & demand section");
  for (const heading of ["Workforce & payroll", "Welfare", "Production lines", "Equipment stock"]) {
    assert.ok(modernSections.includes(`title="${heading}"`), `missing modern section: ${heading}`);
  }
  // Legacy rows are still rendered unconditionally after the modern block, so
  // a row without `modern` sees exactly the old sections.
  const legacy = ledger.slice(stocksStart);
  for (const heading of ["Stocks & demand", "Production", "Bottlenecks", "Tracked values", "Other polities"]) {
    assert.ok(legacy.includes(heading), `legacy section lost: ${heading}`);
  }
  // The modern sections and their row components never write, never ask the
  // AI and never offer an edit control: they are read-only like the rest.
  for (const [what, source] of [["modern sections", modernSections], ["modern row components", modernComponents]]) {
    assert.doesNotMatch(source, /<button|<input|<select|<textarea|onClick=|onChange=|contentEditable/, `${what} must stay read-only`);
    assert.doesNotMatch(source, /writeWorldState|mutateWorldState|commitWorldLedger|tickEconomy|fetch\(|localStorage|sendMessage/, `${what} must not write or fetch`);
    assert.doesNotMatch(source, /(?:linear|radial|conic)-gradient|backgroundImage/i, `${what} must stay flat`);
    assert.doesNotMatch(source, /purple/i, `${what} must not use purple`);
  }
});

test("Workforce & payroll shows monthly GDP, tax, payroll, interest, shortfalls, workers and factory load", () => {
  const expected = [
    [/<MetricLine label="GDP \(monthly\)" value=\{amountText\(modern\.gdpMonthly, unitLabel\)\} metric="gdp" \/>/, "GDP (monthly)"],
    [/<MetricLine label="Tax revenue" value=\{amountText\(modern\.taxRevenue, unitLabel\)\} metric="tax" \/>/, "Tax revenue"],
    [/<MetricLine label="Payroll" value=\{amountText\(modern\.payroll, unitLabel\)\} metric="payroll" \/>/, "Payroll"],
    [/<MetricLine label="Interest" value=\{amountText\(modern\.interest, unitLabel\)\} metric="interest" \/>/, "Interest"],
    [/\{modern\.borrowing > 0 && <MetricLine label="Borrowing" value=\{amountText\(modern\.borrowing, unitLabel\)\} metric="borrowing" \/>\}/, "Borrowing only when non-zero"],
    [/\{modern\.financingGap > 0 && <MetricLine label="Financing gap" value=\{amountText\(modern\.financingGap, unitLabel\)\} metric="financing-gap" tone="bad" \/>\}/, "Financing gap only when non-zero"],
    [/\{modernUnderfunded && <MetricLine label="Funded ratio" value=\{ratioPercent\(modernFundedRatio\)\} metric="funded-ratio" tone="warn" \/>\}/, "Funded ratio when under 100%"],
    [/\{modernUnderfunded && <div style=\{\{ marginTop: "\.2rem", marginBottom: "\.18rem" \}\}><Bar value=\{modernFundedRatio\} tone="warn" \/><\/div>\}/, "funded ratio bar"],
    [/<MetricLine label="Office workers" value=\{num\(modern\.officeWorkers\)\} metric="office-workers" \/>/, "Office workers"],
    [/<MetricLine label="Cost-centre workers" value=\{num\(modern\.costCentreWorkers\)\} metric="cost-centre-workers" \/>/, "Cost-centre workers"],
    [/<MetricLine label="Unemployed" value=\{num\(modern\.unemployed\)\} metric="unemployed" \/>/, "Unemployed"],
    [/<MetricLine label="Factory capacity" value=\{`\$\{num\(modernFactory\.capacityIC\)\} IC\/day`\} metric="factory-capacity" \/>/, "Factory capacity"],
    [/<MetricLine label="Factory allocated" value=\{`\$\{num\(modernFactory\.allocatedIC\)\} IC\/day`\} metric="factory-allocated" \/>/, "Factory allocated"],
    [/<MetricLine label="Factory used" value=\{`\$\{num\(modernFactory\.usedIC\)\} IC\/day`\} metric="factory-used" \/>/, "Factory used"],
    [/<MetricLine label="Factory workers" value=\{num\(modernFactory\.workers\)\} metric="factory-workers" \/>/, "Factory workers"],
  ];
  for (const [pattern, what] of expected) assert.match(modernSections, pattern, `missing workforce row: ${what}`);
  assert.match(modernSections, /data-ledger-modern="workforce"/);
});

test("Welfare shows coverage, covered people, housing, growth and population before → after", () => {
  assert.match(modernSections, /<Section title="Welfare">/);
  assert.match(modernSections, /data-ledger-modern="welfare"/);
  assert.match(modernSections, /<MetricLine label="Coverage" value=\{ratioPercent\(modernWelfare\.coverage\)\} metric="coverage" \/>/);
  assert.match(modernSections, /<Bar value=\{clampRatio\(modernWelfare\.coverage\)\} tone=\{modernWelfare\.coverage >= 1 \? "good" : modernWelfare\.coverage > 0 \? "warn" : "neutral"\} \/>/);
  assert.match(modernSections, /<MetricLine label="Covered people" value=\{`\$\{num\(modernWelfare\.coveredPeople\)\} \/ \$\{num\(focusedRow\.population\)\}`\} metric="covered-people" \/>/);
  assert.match(modernSections, /<MetricLine label="Housing capacity" value=\{num\(modernWelfare\.housingCapacity\)\} metric="housing-capacity" \/>/);
  assert.match(modernSections, /<MetricLine label="Growth rate" value=\{ratioPercent\(modernWelfare\.growthRate, 3\)\} metric="growth-rate" \/>/);
  assert.match(
    modernSections,
    /<MetricLine label="Population" value=\{`\$\{num\(modernWelfare\.populationBefore\)\} → \$\{num\(modernWelfare\.populationAfter\)\}`\} metric="population" \/>/,
  );
  // Ratios become percentages: coverage rounded to whole percent, growth kept
  // to three decimals so a small monthly rate does not read as zero.
  assert.match(ledger, /const ratioPercent = \(value, decimals = 0\) => `\$\{formatLedgerNumber\(\(Number\(value\) \|\| 0\) \* 100, decimals\)\}%`;/);
  assert.match(ledger, /const clampRatio = \(value\) => Math\.max\(0, Math\.min\(1, Number\(value\) \|\| 0\)\);/);
});

test("Production lines list each line's product, status, progress, efficiency, last tick and retooling", () => {
  // Status pill labels and tones: Active / Retooling / Paused.
  assert.match(ledger, /const LINE_STATUS_LABELS = \{\s+active: "Active",\s+retooling: "Retooling",\s+paused: "Paused",\s+\};/);
  assert.match(ledger, /const LINE_STATUS_TONES = \{\s+active: "good",\s+retooling: "warn",\s+paused: "neutral",\s+\};/);
  assert.match(ledger, /const status = Object\.hasOwn\(LINE_STATUS_LABELS, line\.status\) \? line\.status : "paused";/);
  assert.match(ledger, /<Pill tone=\{LINE_STATUS_TONES\[status\]\}>\{LINE_STATUS_LABELS\[status\]\}<\/Pill>/);
  assert.match(ledger, /data-ledger-line=\{line\.id\} data-ledger-line-status=\{status\}/);
  // Product label and issue units are engine data and stay untranslated.
  assert.match(ledger, /<span data-no-translate style=\{\{[^}]*\}\}>\{line\.productLabel \|\| line\.product\}<\/span>/);
  assert.match(ledger, /\{line\.issue && <span data-no-translate style=\{\{[^}]*\}\}>\{line\.issue\}<\/span>\}/);
  // Allocated IC/day, progress in IC-days and percent, efficiency, queued units.
  assert.match(ledger, /<MetricLine label="Allocated capacity" value=\{`\$\{num\(line\.icAllocated\)\} IC\/day`\} metric="allocated" \/>/);
  assert.match(ledger, /const progressRatio = icDays > 0 \? clampRatio\(progress \/ icDays\) : 0;/);
  assert.match(ledger, /<MetricLine label="Progress" value=\{`\$\{num\(progress\)\} \/ \$\{num\(icDays\)\} IC-days · \$\{ratioPercent\(progressRatio\)\}`\} metric="progress" \/>/);
  assert.match(ledger, /<Bar value=\{progressRatio\} tone=\{status === "paused" \? "warn" : "good"\} \/>/);
  assert.match(ledger, /const efficiency = clampRatio\(line\.efficiency\);/);
  assert.match(ledger, /<MetricLine label="Efficiency" value=\{ratioPercent\(efficiency\)\} metric="efficiency" \/>/);
  assert.match(ledger, /\{queuedUnits > 0 && <MetricLine label="Queued units" value=\{num\(queuedUnits\)\} metric="queued-units" \/>\}/);
  // Last tick: workers, payroll, output and inputs used.
  assert.match(ledger, /<MetricLine label="Workers last tick" value=\{num\(last\.workers\)\} metric="workers" \/>/);
  assert.match(ledger, /<MetricLine label="Payroll last tick" value=\{amountText\(last\.payroll, unitLabel\)\} metric="payroll" \/>/);
  assert.match(ledger, /<MetricLine label="Output last tick" value=\{`\$\{num\(outputUnits\)\}\$\{outputLabel \? ` \$\{outputLabel\}` : ""\}`\} metric="output" \/>/);
  assert.match(ledger, /<MetricLine label="Inputs used last tick" value=\{inputs\.length > 0 \? inputs\.map\(\(input\) => `\$\{num\(input\.amount\)\} \$\{input\.unit\} \$\{input\.label\}`\)\.join\(", "\) : "—"\} metric="inputs" \/>/);
  // Retooling: pending product and ticks remaining, shown while retooling.
  assert.match(ledger, /const retoolTicks = Number\(line\.retoolTicksRemaining\) \|\| 0;/);
  assert.match(ledger, /const pendingLabel = line\.pendingProductLabel \|\| line\.pendingProduct \|\| "";/);
  assert.match(ledger, /const retooling = status === "retooling" \|\| retoolTicks > 0 \|\| Boolean\(line\.pendingProduct\);/);
  assert.match(ledger, /<MetricLine label="Retooling to" value=\{pendingLabel \|\| "—"\} metric="retooling-to" tone="warn" \/>/);
  assert.match(ledger, /<MetricLine label="Retool ticks left" value=\{num\(retoolTicks\)\} metric="retool-ticks" tone=\{retoolTicks > 0 \? "warn" : undefined\} \/>/);
  // The list, the empty-state hint, and per-line bottleneck notes scoped to the
  // focused polity (the projection carries `entry.line` for modern bottlenecks).
  assert.match(modernSections, /<Section title="Production lines" meta=\{<span style=\{sectionMetaStyle\}>\{num\(modernLines\.length\)\}<\/span>\}>/);
  assert.match(modernSections, /\{modernLines\.length === 0 \? \(/);
  assert.match(modernSections, /data-ledger-modern="lines-empty">No production lines are set for this economy\.<\/div>/);
  assert.match(modernSections, /modernLines\.map\(\(line\) => \(/);
  assert.match(modernSections, /notes=\{projection\.topBottlenecks\.filter\(\(entry\) => entry\.line === line\.id && \(!entry\.polity \|\| entry\.polity === focusedRow\.polity\)\)\}/);
  assert.match(ledger, /\{notes\.map\(\(entry, index\) => \(/);
  assert.match(ledger, /<Pill tone=\{entry\.advisory \? "warn" : "bad"\}>\{bottleneckLabel\(entry\.code\)\}<\/Pill>/);
  assert.match(ledger, /<span data-no-translate style=\{\{[^}]*\}\}>\{entry\.message\}<\/span>/);
});

test("Equipment stock lists only non-zero counts with issue units, compact and empty-safe", () => {
  assert.match(modernSections, /<Section title="Equipment stock" meta=\{<span style=\{sectionMetaStyle\}>\{num\(modernStockpile\.length\)\}<\/span>\}>/);
  assert.match(modernSections, /\{modernStockpile\.length === 0 \? \(/);
  assert.match(modernSections, /data-ledger-modern="stockpile-empty">No equipment is in stock for this economy\.<\/div>/);
  assert.match(modernSections, /data-ledger-modern="stockpile"/);
  assert.match(modernSections, /modernStockpile\.map\(\(item\) => \(/);
  assert.match(modernSections, /data-ledger-stock=\{item\.equipmentId\}/);
  assert.match(modernSections, /<span data-no-translate style=\{\{[^}]*\}\}>\{item\.label\}<\/span>/);
  assert.match(modernSections, /<strong data-no-translate style=\{\{[^}]*\}\}>\{num\(item\.count\)\}<\/strong>/);
  assert.match(modernSections, /\{item\.issue && <span data-no-translate style=\{\{[^}]*\}\}>\{item\.issue\}<\/span>\}/);
  // The non-zero filter lives on the modern projection before rendering.
  assert.match(ledger, /\.filter\(\(item\) => Number\(item\.count\) > 0\)/);
});

test("Sites show their owner and occupied sites show Occupied with the occupier and idle", () => {
  // Status labels: occupied is a status of its own, shown with a warning pill.
  assert.match(ledger, /const SITE_STATUS_LABELS = \{\s+active: "Active",\s+under_construction: "Under construction",\s+retooling: "Retooling",\s+expanding: "Expanding",\s+occupied: "Occupied",\s+\};/);
  assert.match(ledger, /const occupied = site\.occupied === true \|\| site\.status === "occupied";/);
  assert.match(ledger, /const occupier = String\(site\.occupiedBy \?\? ""\)\.trim\(\);/);
  assert.match(ledger, /const statusLabel = occupied \? SITE_STATUS_LABELS\.occupied : \(SITE_STATUS_LABELS\[site\.status\] \|\| SITE_STATUS_LABELS\.active\);/);
  assert.match(ledger, /const active = site\.status === "active" && !occupied;/);
  assert.match(ledger, /<Pill tone=\{occupied \? "warn" : active \? "good" : "warn"\}><span>\{statusLabel\}<\/span><\/Pill>/);
  assert.match(ledger, /data-ledger-site-occupied=\{occupied \? "true" : "false"\}/);
  // Owner is a summary row on every site card, so a capture's owner change
  // flows through from the projection; the label is fixed prose and the engine
  // owner is data-no-translate.
  assert.match(ledger, /\{site\.owner && <span>Owner <strong data-no-translate style=\{inlineValueStyle\}>\{site\.owner\}<\/strong><\/span>\}/);
  // The occupied line says who holds the site and that it is idle.
  assert.match(ledger, /data-ledger-site-occupied-note=""/);
  assert.match(ledger, /\{occupier \? `Occupied by \$\{occupier\} — idle` : "Occupied — idle"\}/);
  // Destroyed or demolished sites are absent from the projection's token list
  // and simply are not rendered: there is no placeholder row.
  assert.match(ledger, /focusedRow\.tokens\.map\(\(site\) => <SiteRow key=\{site\.id\} site=\{site\} \/>\)/);
  assert.doesNotMatch(ledger, /site_destroyed|site_demolished|Destroyed site|Demolished site/);
  // Every new string is in the sorted catalog and none collides with the
  // institution screens.
  for (const entry of ["Occupied", "Owner", "Occupied by {{occupier}} — idle", "Occupied — idle"]) {
    assert.ok(catalogSet.has(entry), `catalog-en.json is missing the site occupancy string: ${entry}`);
    assert.equal(institutionSource.includes(entry), false, `site occupancy string collides with the institution UI: ${entry}`);
  }
});

test("projectLedger feeds site owner, occupancy and absence to the Ledger's Sites cards", () => {
  const facts = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });
  const definition = buildModernEconomyDefinition(facts, {
    polities: [
      { polity: "Aland", population: 120000, treasury: 2_000_000_000, debt: 0, gdpPerPerson: 30000, taxRate: 0.25, stocks: { metals: 500000, rare_materials: 50000, parts: 50000, fuel: 5000, electricity: 0 } },
      { polity: "Kiwiland", population: 50000, treasury: 500_000_000, debt: 0, gdpPerPerson: 25000, taxRate: 0.25, stocks: { metals: 50000, rare_materials: 5000, parts: 5000, fuel: 1000, electricity: 0 } },
    ],
    sites: [
      { id: "site-office", type: "office", region: "reg-ali-1", capacity: 2, owner: "Aland", label: "Darwin Office District" },
      { id: "site-works", type: "factory", region: "reg-ali-1", capacity: 4, owner: "Aland", label: "Kauri Sound Dockyard" },
    ],
  });
  const state = createEconomyState(definition, { startDate: "2030-01-01" });
  // Free sites: Aland owns both, with the owner the card prints.
  const free = projectLedger({ definition, state, mode: "constrained", player: "Aland", focusPolity: "Aland" });
  const freeAland = free.polities.find((row) => row.polity === "Aland");
  assert.deepEqual(freeAland.tokens.map((site) => [site.id, site.owner, site.occupied, site.occupiedBy, site.status]), [
    ["site-office", "Aland", false, "", "active"],
    ["site-works", "Aland", false, "", "active"],
  ]);
  assert.deepEqual(free.polities.find((row) => row.polity === "Kiwiland").tokens, [], "Kiwiland has no sites until it captures or builds one");

  // Enemy occupation: the building stays owned by Aland, is flagged occupied
  // with the occupier's name and status "occupied" so the card shows the
  // Occupied pill and "Occupied by Kiwiland — idle"; Kiwiland's row does not
  // gain it (ownership has not passed).
  const occupiedState = {
    ...state,
    tokens: {
      ...state.tokens,
      "site-office": { ...state.tokens["site-office"], occupiedBy: "Kiwiland" },
    },
  };
  const occupied = projectLedger({ definition, state: occupiedState, mode: "constrained", player: "Aland", focusPolity: "Aland" });
  const occupiedAland = occupied.polities.find((row) => row.polity === "Aland");
  const occupiedOffice = occupiedAland.tokens.find((site) => site.id === "site-office");
  assert.equal(occupiedOffice.owner, "Aland");
  assert.equal(occupiedOffice.occupied, true);
  assert.equal(occupiedOffice.occupiedBy, "Kiwiland");
  assert.equal(occupiedOffice.status, "occupied");
  assert.equal(occupiedAland.tokens.find((site) => site.id === "site-works").occupied, false);
  assert.equal(occupied.polities.find((row) => row.polity === "Kiwiland").tokens.some((site) => site.id === "site-office"), false);

  // Capture: the site's owner changes to the captor, so it leaves the old
  // owner's cards and appears on the new owner's cards with the new owner shown.
  const capturedState = {
    ...state,
    tokens: {
      ...state.tokens,
      "site-office": { ...state.tokens["site-office"], owner: "Kiwiland" },
    },
  };
  const captured = projectLedger({ definition, state: capturedState, mode: "constrained", player: "Aland", focusPolity: "Aland" });
  assert.equal(captured.polities.find((row) => row.polity === "Aland").tokens.some((site) => site.id === "site-office"), false, "a captured site leaves the old owner's Sites");
  const kiwilandRow = captured.polities.find((row) => row.polity === "Kiwiland");
  assert.deepEqual(kiwilandRow.tokens.map((site) => [site.id, site.owner, site.label]), [["site-office", "Kiwiland", "Darwin Office District"]], "the new owner's card shows the new owner");

  // Destruction or demolition: a token missing from the state is absent from
  // every row's Sites (there is nothing to render, not a placeholder row).
  const destroyedState = {
    ...state,
    tokens: { "site-office": state.tokens["site-office"] },
  };
  const destroyed = projectLedger({ definition, state: destroyedState, mode: "constrained", player: "Aland", focusPolity: "Aland" });
  const destroyedAland = destroyed.polities.find((row) => row.polity === "Aland");
  assert.deepEqual(destroyedAland.tokens.map((site) => site.id), ["site-office"]);
  assert.equal(destroyed.polities.some((row) => row.tokens.some((site) => site.id === "site-works")), false);
});

test("bottleneckLabel knows the modern engine codes and keeps the legacy labels", () => {
  const labels = [
    ["shortage", "Shortage"],
    ["financing_gap", "Financing gap"],
    ["input_shortage", "Input shortage"],
    ["labor_shortage", "Labour shortage"],
    ["factory_capacity", "Factory capacity limit"],
    ["payroll_shortage", "Payroll shortage"],
    ["equipment_shortage", "Equipment shortage"],
    ["welfare_shortfall", "Welfare shortfall"],
    ["variable_error", "Tracked value error"],
    ["command_rejected", "Command rejected"],
  ];
  for (const [code, label] of labels) {
    assert.match(ledger, new RegExp(`\\b${code}: "${label}",`), `missing bottleneck label for ${code}`);
    assert.ok(catalogSet.has(label), `bottleneck label not in catalog: ${label}`);
  }
  assert.match(ledger, /const bottleneckLabel = \(code\) => BOTTLENECK_LABELS\[code\] \|\| "Bottleneck";/);
  assert.ok(catalogSet.has("Bottleneck"));
});

test("modern values are data-no-translate while fixed prose stays translatable", () => {
  assert.ok(modernComponents.length > 500, "modern row components are present");
  // MetricLine owns the single no-translate wrapper for every value it renders,
  // labelled values are fixed interface text, and nothing in MetricLine leaks
  // engine data into the label.
  assert.match(modernComponents, /const MetricLine = \(\{ label, value, metric, tone \}\) => \(/);
  assert.match(modernComponents, /<span style=\{\{ color: "var\(--oh-grey-muted, rgba\(231,231,234,\.6\)\)" \}\}>\{label\}<\/span>/);
  assert.match(modernComponents, /data-no-translate\s+style=\{\{[\s\S]*?\}\}\s*>\{value\}<\/span>/);
  const marks = modernComponents.match(/data-no-translate/g) || [];
  assert.ok(marks.length >= 4, `expected modern row values to be marked data-no-translate, found ${marks.length}`);
  const sectionMarks = modernSections.match(/data-no-translate/g) || [];
  assert.ok(sectionMarks.length >= 3, `expected stockpile values to be marked data-no-translate, found ${sectionMarks.length}`);
  // Fixed prose stays outside data-no-translate (headings, labels, hints).
  for (const prose of [
    "Workforce & payroll",
    "Welfare",
    "Production lines",
    "Equipment stock",
    "No production lines are set for this economy.",
    "No equipment is in stock for this economy.",
    "GDP (monthly)",
    "Tax revenue",
    "Payroll",
    "Interest",
    "Borrowing",
    "Financing gap",
    "Funded ratio",
    "Office workers",
    "Cost-centre workers",
    "Unemployed",
    "Factory capacity",
    "Factory allocated",
    "Factory used",
    "Factory workers",
    "Coverage",
    "Covered people",
    "Housing capacity",
    "Growth rate",
    "Population",
    "Allocated capacity",
    "Progress",
    "Efficiency",
    "Queued units",
    "Workers last tick",
    "Payroll last tick",
    "Output last tick",
    "Inputs used last tick",
    "Retooling to",
    "Retool ticks left",
  ]) {
    assert.ok(catalogSet.has(prose), `catalog-en.json is missing the modern ledger string: ${prose}`);
  }
});

test("the modern industry notice is the newest minor entry and tells players what changed", () => {
  const notice = NOTICE_UPDATES.find((update) => update.id === "2026-12-modern-industry");
  assert.ok(notice, "the notice entry exists");
  // Later notices may sit above it (newest first); it still has to be there
  // and be the newest of its own batch.
  const noticeIndex = NOTICE_UPDATES.findIndex((update) => update.id === "2026-12-modern-industry");
  assert.ok(NOTICE_UPDATES.slice(0, noticeIndex).every((update) => update.date >= "2026-12-30"), "only newer updates sit above it");
  assert.equal(notice.kind, "minor");
  assert.equal(notice.date, "2026-12-30");
  assert.equal(notice.channel, "beta");
  assert.equal(notice.banners.length, 1);
  const [banner] = notice.banners;
  assert.equal(banner.title, "Factories, payroll and welfare");
  assert.ok(Array.isArray(banner.items));
  assert.ok(banner.items.length >= 4 && banner.items.length <= 6, "the notice carries 4 to 6 player lines");
  const text = [banner.title, ...banner.items].join("\n");
  // What is true: factories and lines, workforce/payroll and welfare, workshop
  // authors attaching an economy and binding map sites, map icons, and the
  // Ledger's new modern sections.
  assert.match(text, /Scenarios can now include a modern economy/i);
  assert.match(text, /factories and production lines/i);
  assert.match(text, /Workers are paid/i);
  assert.match(text, /tax revenue and borrowing/i);
  assert.match(text, /welfare/i);
  assert.match(text, /Workshop authors/i);
  assert.match(text, /attach a modern economy/i);
  assert.match(text, /bind places on the map as economy sites/i);
  assert.match(text, /map icon/i);
  assert.match(text, /map with icons/i);
  assert.match(text, /The Ledger now shows/i);
  assert.match(text, /equipment in stock/i);
  // No internal names, ids, file names or claims of editing.
  assert.doesNotMatch(text, /economyDefinition|economyOf|projectLedger|ledger\.jsx|gameState|world\.economy|worldRules|src\/|\.jsx|engine\/economy|2026-12-modern-industry/i);
  assert.doesNotMatch(text, /\b(?:edit|editable|change the ledger|adjust|controls? to)\b/i);
  // Every line and the title is in the English catalog.
  for (const line of [banner.title, ...banner.items]) assert.ok(catalogSet.has(line), `catalog-en.json is missing the notice line: ${line}`);
});

test("every string the ledger and notice add is in the sorted catalog and none collides with the institution screens", () => {
  assert.deepEqual(catalog, [...catalog].sort(), "catalog-en.json stays sorted");
  assert.equal(new Set(catalog).size, catalog.length, "no duplicates");
  assert.equal(NEW_STRINGS.length, 40, "this change adds 40 strings: 34 from the ledger and 6 from the notice");
  assert.equal(new Set(NEW_STRINGS).size, NEW_STRINGS.length, "the pinned list has no duplicates");
  for (const entry of NEW_STRINGS) assert.ok(catalogSet.has(entry), `catalog-en.json is missing a new string: ${entry}`);
  // Extract exactly the strings the app's own extractor reads from the two
  // files this change touched (ledger.jsx as JSX, notes.js as a registry).
  const extracted = [];
  for (const [source, file, jsx] of [[ledger, "ledger.jsx", true], [notes, "notes.js", false]]) {
    const result = extractFromSource(source, file, { jsx, catchAll: jsx, messages: jsx });
    assert.equal(result.error, undefined, `${file} parses for the extractor`);
    for (const [text] of [...result.exact, ...result.patterns]) {
      const entry = catalogText(text);
      if (entry) extracted.push(entry);
    }
  }
  assert.ok(extracted.length > 100, "the extractor read the ledger and notice strings");
  const missing = extracted.filter((entry) => !catalogSet.has(entry));
  assert.deepEqual(missing, [], "every ledger and notice string is in the catalog");
  // The catalog collision rule: any catalog entry that is a substring of the
  // institution screens is required in every shipped language pack; none of
  // the strings this change adds may be one of them. (Older strings the
  // ledger already used, like "Active" and "You", are already in every pack.)
  const collisions = NEW_STRINGS.filter((entry) => institutionSource.includes(entry));
  assert.deepEqual(collisions, [], "new ledger/notice strings must not collide with the institution UI");
});
