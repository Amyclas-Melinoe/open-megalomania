/*! Open Megalomania — fork engine: Ledger Brief and read-only projection tests, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
import test from "node:test";
import assert from "node:assert/strict";
import { buildSyntheticEconomyDefinition } from "../map/syntheticMap.js";
import { buildM1Fixture } from "./m1Fixture.js";
import { addRuntimeVariable } from "./state.js";
import { tickEconomy } from "./tick.js";
import { LEDGER_ENGINE_PHRASE } from "./schema.js";
import { buildLedgerBrief, formatLedgerNumber, projectLedger } from "./summary.js";

const ticked = () => {
  const fixture = buildM1Fixture();
  const out = tickEconomy({ definition: fixture.definition, state: fixture.state, mapFacts: fixture.facts, mode: "constrained", date: "2016-01-31" });
  return { ...fixture, state: out.state };
};

test("projectLedger returns honest empty/error states instead of throwing on missing or malformed data", () => {
  const none = projectLedger({});
  assert.deepEqual({ installed: none.installed, pending: none.pending, pendingReason: none.pendingReason, polities: none.polities }, {
    installed: false, pending: true, pendingReason: "no-definition", polities: [],
  });

  const malformed = projectLedger({ definition: { id: "broken", resources: [] } });
  assert.equal(malformed.installed, false);
  assert.match(malformed.error, /resources must be a non-empty array/);
  assert.deepEqual(malformed.polities, []);

  const fixture = buildM1Fixture();
  const narrative = projectLedger({ definition: fixture.definition, state: fixture.state, mode: "narrative" });
  assert.equal(narrative.installed, true);
  assert.equal(narrative.mode, "narrative");
  assert.equal(narrative.modeLabel, "Narrative");
  assert.equal(narrative.enforced, false);
  assert.equal(narrative.pendingReason, "narrative");

  const badState = projectLedger({ definition: fixture.definition, state: { version: 1, definitionId: "someone-else" }, mode: "constrained" });
  assert.equal(badState.installed, true);
  assert.equal(badState.pending, true);
  assert.match(badState.error, /belongs to definition/);
});

test("projectLedger is driven by the definition: rows, labels, stocks, flows, sectors, treasury and bottlenecks", () => {
  const fixture = ticked();
  const projection = projectLedger({ definition: fixture.definition, state: fixture.state, mode: "constrained", player: "Aland" });
  assert.equal(projection.installed, true);
  assert.equal(projection.pending, false);
  assert.equal(projection.mode, "constrained");
  assert.equal(projection.modeLabel, "Constrained ledger");
  assert.equal(projection.advisory, false);
  assert.equal(projection.enforced, true);
  assert.equal(projection.lastTickDate, "2016-01-31");
  assert.equal(projection.ticks, 1);
  assert.equal(projection.unit.label, "Credits");
  assert.equal(projection.polities[0].polity, "Aland", "the player's polity is focused first");
  assert.equal(projection.polities[0].isPlayer, true);
  assert.deepEqual(projection.definition.resources.map((resource) => resource.label), ["Grain", "Fuel"]);
  assert.deepEqual(projection.definition.sectors.map((sector) => sector.label), ["Fuel works", "Farms"]);

  const aland = projection.polities.find((polity) => polity.polity === "Aland");
  assert.equal(aland.treasury, 2812);
  assert.equal(aland.resources.length, 2);
  assert.deepEqual(aland.resources.map((row) => ({ id: row.id, label: row.label, unit: row.unit, stock: row.stock, output: row.output, consumed: row.consumed, demand: row.demand, supplied: row.supplied, unmet: row.unmet, export: row.export, import: row.import, shortage: row.shortage })), [
    { id: "grain", label: "Grain", unit: "t", stock: 130, output: 120, consumed: 0, demand: 24, supplied: 24, unmet: 0, export: 6, import: 0, shortage: false },
    { id: "fuel", label: "Fuel", unit: "t", stock: 30, output: 32, consumed: 10, demand: 12, supplied: 12, unmet: 0, export: 0, import: 0, shortage: false },
  ]);
  assert.deepEqual(aland.sectors.map((row) => ({ id: row.id, capacity: row.capacity, capacityUsed: row.capacityUsed, output: row.output, utilisation: row.utilisation })), [
    { id: "fuelworks", capacity: 4, capacityUsed: 4, output: 32, utilisation: 1 },
    { id: "farms", capacity: 10, capacityUsed: 10, output: 120, utilisation: 1 },
  ]);
  assert.equal(aland.fiscal.revenue, 2400);
  assert.equal(aland.fiscal.actualSpending, 600);
  assert.equal(aland.labor.available, 6000);
  assert.deepEqual(aland.bottlenecks, []);

  const cisland = projection.polities.find((polity) => polity.polity === "Cisland");
  assert.equal(cisland.resources.find((row) => row.id === "fuel").shortage, true);
  assert.equal(cisland.resources.find((row) => row.id === "fuel").advisory, false);
  assert.equal(projection.topBottlenecks.length, 1);
  assert.equal(projection.topBottlenecks[0].polity, "Cisland");
  assert.equal(projection.topBottlenecks[0].code, "shortage");
  assert.match(projection.topBottlenecks[0].message, /Cisland is short 5 t of Fuel/);
});

test("runtime variables and definition changes appear in the projection without any UI changes", () => {
  const fixture = buildM1Fixture();
  const added = addRuntimeVariable(fixture.definition, fixture.state, { id: "silver", label: "Silver reserve", kind: "stock", unit: "kg", initial: 10, update: "silver + 1" }, { date: "2016-01-01", round: 1 });
  const added2 = addRuntimeVariable(added.definition, added.state, { id: "silverDouble", label: "Silver doubled", kind: "derived", unit: "kg", formula: "silver * 2" }, { date: "2016-01-01", round: 1 });
  const out = tickEconomy({ definition: added2.definition, state: added2.state, mapFacts: fixture.facts, mode: "constrained", date: "2016-01-31" });
  const projection = projectLedger({ definition: added2.definition, state: out.state, mode: "constrained", player: "Aland" });
  const aland = projection.polities[0];
  assert.deepEqual(aland.variablesList.map((variable) => ({ id: variable.id, label: variable.label, kind: variable.kind, unit: variable.unit, value: variable.value, addedDate: variable.addedDate })), [
    { id: "silver", label: "Silver reserve", kind: "stock", unit: "kg", value: 11, addedDate: "2016-01-01" },
    { id: "silverDouble", label: "Silver doubled", kind: "derived", unit: "kg", value: 22, addedDate: "2016-01-01" },
  ]);
  assert.ok(projection.definition.variables.some((variable) => variable.id === "silverDouble"));

  // A different definition (different resource and sector ids) yields different rows verbatim.
  const raw = buildSyntheticEconomyDefinition(fixture.facts, {
    resources: [
      { id: "ore", label: "Ore", unit: "t", category: "material" },
      { id: "power", label: "Power", unit: "MWh", category: "energy" },
    ],
    sectors: [
      { id: "pit", label: "Ore pit", output: "ore", outputPerCapacity: 7, inputs: [], laborPerCapacity: 1, priority: 10 },
      { id: "plant", label: "Power plant", output: "power", outputPerCapacity: 9, inputs: [{ resource: "ore", perCapacity: 1 }], laborPerCapacity: 2, priority: 20 },
    ],
    regions: { "reg-ali-1": { endowments: { pit: 2 } }, "reg-ali-2": { endowments: { plant: 2 } } },
    polities: [{ polity: "Aland", population: 12000, treasury: 100, stocks: { ore: 0, power: 0 }, policies: { taxRate: 0.2, spendingPerCapita: 0.05 } }],
    demand: { perCapita: { ore: 0, power: 0.001 } },
    trade: { enabled: true, maxExportShare: 0.25, prices: { ore: 1, power: 1 } },
  });
  const other = projectLedger({ definition: raw, mode: "shadow" });
  assert.deepEqual(other.definition.resources.map((resource) => resource.label), ["Ore", "Power"]);
  assert.deepEqual(other.definition.sectors.map((sector) => sector.label), ["Ore pit", "Power plant"]);
  assert.deepEqual(other.polities[0].resources.map((row) => `${row.label} ${row.unit}`), ["Ore t", "Power MWh"]);
  assert.equal(other.advisory, true);
  assert.equal(other.pending, true);
});

test("projectLedger is read-only and deterministic", () => {
  const fixture = ticked();
  const before = JSON.stringify({ definition: fixture.definition, state: fixture.state });
  const first = projectLedger({ definition: fixture.definition, state: fixture.state, mode: "constrained", player: "Aland" });
  const second = projectLedger({ definition: fixture.definition, state: fixture.state, mode: "constrained", player: "Aland" });
  assert.equal(JSON.stringify({ definition: fixture.definition, state: fixture.state }), before);
  assert.deepEqual(first, second);
});

test("buildLedgerBrief is compact, engine-authoritative, definition-driven and bounded", () => {
  const fixture = ticked();
  assert.equal(buildLedgerBrief({}), "");
  assert.equal(buildLedgerBrief({ definition: fixture.definition, state: fixture.state, mode: "narrative" }), "");
  const brief = buildLedgerBrief({ definition: fixture.definition, state: fixture.state, mode: "constrained", player: "Aland" });
  assert.ok(brief.startsWith("[Ledger Brief — engine-owned; mode: constrained; plan: engine-only]"));
  assert.ok(brief.includes(LEDGER_ENGINE_PHRASE));
  assert.match(brief, /Aland \(player\): treasury 2,812 cr, debt 0 cr, population 12,000\./);
  assert.match(brief, /Stocks: Grain 130 t \(demand 24, supplied 24, exported 6\); Fuel 30 t \(demand 12, supplied 12\)\./);
  assert.match(brief, /Fiscal: revenue 2,400 cr, spending 600 of 600 planned, borrowing 0 cr, financing gap 0 cr\./);
  assert.match(brief, /Borland: treasury 2,538 cr, debt 0 cr\./);
  assert.match(brief, /Cisland: treasury 1,100 cr, debt 0 cr, 1 shortage\(s\)\./);
  assert.match(brief, /Top bottlenecks: Cisland: Cisland is short 5 t of Fuel: 1 of 6 supplied\./);
  assert.ok(brief.length <= 2200);
  assert.equal(brief, buildLedgerBrief({ definition: fixture.definition, state: fixture.state, mode: "constrained", player: "Aland" }));
  assert.equal(buildLedgerBrief({ definition: fixture.definition, state: fixture.state, mode: "narrative", player: "Aland" }), "");

  const shadowBrief = buildLedgerBrief({ definition: fixture.definition, state: fixture.state, mode: "shadow", player: "Aland" });
  assert.match(shadowBrief, /advisory only/);
  assert.match(shadowBrief, /\(advisory\)/);
  assert.match(shadowBrief, /mode: shadow/);

  // Defined cap: even a tiny budget keeps the authority sentence and stays within the limit.
  const short = buildLedgerBrief({ definition: fixture.definition, state: fixture.state, mode: "constrained", player: "Aland", maxChars: 300 });
  assert.ok(short.length <= 300);
  assert.ok(short.includes(LEDGER_ENGINE_PHRASE));
  assert.ok(short.includes("more ledger line(s) omitted"));
});

test("the brief stays bounded with many polities and added variables", () => {
  const fixture = buildM1Fixture();
  const base = buildSyntheticEconomyDefinition(fixture.facts);
  const polities = Array.from({ length: 40 }, (_, index) => ({
    polity: `Polity ${index + 1}`,
    population: 1000 + index * 10,
    treasury: 100 + index,
    debt: 0,
    stocks: { grain: 10, fuel: 5 },
    policies: { taxRate: 0.2, spendingPerCapita: 0.05 },
  }));
  const definition = { ...base, polities, regions: { "reg-ali-1": { endowments: { farms: 2 } } }, mapFingerprint: fixture.facts.fingerprint };
  const brief = buildLedgerBrief({ definition, state: null, mode: "constrained", maxChars: 700 });
  assert.ok(brief.length <= 700);
  assert.ok(brief.includes(LEDGER_ENGINE_PHRASE));
  assert.ok(brief.includes("more ledger line(s) omitted"));
  assert.match(brief, /No ledger tick has run yet/);
  assert.equal(formatLedgerNumber(1234567.891), "1,234,567.89");
  assert.equal(formatLedgerNumber(1000), "1,000");
  assert.equal(formatLedgerNumber(0.5), "0.5");
});
