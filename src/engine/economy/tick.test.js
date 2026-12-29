/*! Open Megalomania — fork engine: whole-month ledger tick tests, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
import test from "node:test";
import assert from "node:assert/strict";
import { withMapOwners } from "../map/mapFacts.js";
import { buildM1Fixture } from "./m1Fixture.js";
import { normalizeEconomyDefinition } from "./definitions.js";
import { addRuntimeVariable } from "./state.js";
import { tickEconomy } from "./tick.js";

const tick = (fixture, mode, overrides = {}) => tickEconomy({
  definition: fixture.definition,
  state: fixture.state,
  mapFacts: fixture.facts,
  mode,
  date: "2016-01-31",
  ...overrides,
});

test("tick 1 constrained: hand-verifiable production, adjacency trade, shortage and fiscal results", () => {
  const fixture = buildM1Fixture();
  const out = tick(fixture, "constrained");
  const aland = out.state.polities.Aland;
  const borland = out.state.polities.Borland;
  const cisland = out.state.polities.Cisland;

  // Aland: 4 fuel capacity -> 32 fuel; 10 farm capacity -> 120 grain using 10 fuel.
  assert.deepEqual(aland.stocks, { grain: 130, fuel: 30 });
  assert.deepEqual(aland.flows.output, { grain: 120, fuel: 32 });
  assert.deepEqual(aland.flows.consumed, { grain: 0, fuel: 10 });
  assert.deepEqual(aland.flows.demand, { grain: 24, fuel: 12 });
  assert.deepEqual(aland.flows.supplied, { grain: 24, fuel: 12 });
  assert.deepEqual(aland.flows.unmet, { grain: 0, fuel: 0 });
  assert.deepEqual(aland.flows.export, { grain: 6, fuel: 0 });
  assert.equal(aland.treasury, 2812, "1000 + 12 trade income + 2400 tax - 600 spending");
  assert.equal(aland.debt, 0);
  assert.deepEqual(aland.bottlenecks, []);

  // Borland is short 6 grain after producing 24 against demand 30; its land
  // border with Aland lets it buy 6 grain for 12 credits, so it ends with no
  // unmet demand and treasury 300 - 12 + 3000 - 750 = 2538.
  assert.deepEqual(borland.stocks, { grain: 0, fuel: 4 });
  assert.deepEqual(borland.flows.output, { grain: 24, fuel: 16 });
  assert.deepEqual(borland.flows.consumed, { grain: 0, fuel: 2 });
  assert.deepEqual(borland.flows.demand, { grain: 30, fuel: 15 });
  assert.deepEqual(borland.flows.supplied, { grain: 30, fuel: 15 });
  assert.deepEqual(borland.flows.unmet, { grain: 0, fuel: 0 });
  assert.deepEqual(borland.flows.import, { grain: 6, fuel: 0 });
  assert.deepEqual(borland.flows.trade, { spend: 12, income: 0 });
  assert.equal(borland.treasury, 2538);
  assert.deepEqual(borland.bottlenecks, []);

  // Cisland is an island: no land neighbour can supply its 5-unit fuel gap.
  assert.deepEqual(cisland.stocks, { grain: 12, fuel: 0 });
  assert.deepEqual(cisland.flows.output, { grain: 24, fuel: 0 });
  assert.deepEqual(cisland.flows.consumed, { grain: 0, fuel: 2 });
  assert.deepEqual(cisland.flows.demand, { grain: 12, fuel: 6 });
  assert.deepEqual(cisland.flows.supplied, { grain: 12, fuel: 1 });
  assert.deepEqual(cisland.flows.unmet, { grain: 0, fuel: 5 });
  assert.equal(cisland.treasury, 1100);
  assert.deepEqual(cisland.bottlenecks.map((entry) => entry.message), ["Cisland is short 5 t of Fuel: 1 of 6 supplied."]);
  assert.equal(cisland.bottlenecks[0].advisory, false);

  assert.equal(out.report.tick, 1);
  assert.equal(out.report.lastTick, undefined);
  assert.equal(out.state.lastTickDate, "2016-01-31");
  assert.equal(out.report.advisory, false);
  assert.equal(out.report.enforced, true);
  assert.equal(out.events.length, 1);
  assert.deepEqual({ id: out.events[0].id, date: out.events[0].date, source: out.events[0].source, kind: out.events[0].kind, title: out.events[0].title, code: out.events[0].code, polity: out.events[0].polity }, {
    id: "engine-econ-20160131-01", date: "2016-01-31", source: "economy", kind: "engine", title: "Ledger shortage", code: "shortage", polity: "Cisland",
  });
  assert.match(out.events[0].description, /Cisland is short 5 t of Fuel/);
});

test("a tick is pure and deterministic; stocks never go negative", () => {
  const fixture = buildM1Fixture();
  const snapshot = JSON.stringify(fixture.state);
  const first = tick(fixture, "constrained");
  const second = tick(fixture, "constrained");
  assert.equal(JSON.stringify(fixture.state), snapshot, "the input state is not mutated");
  assert.deepEqual(first.state, second.state);
  assert.deepEqual(first.events, second.events);
  for (const polity of Object.values(first.state.polities)) {
    for (const value of Object.values(polity.stocks)) assert.ok(value >= 0);
    assert.ok(polity.treasury >= 0);
    assert.ok(polity.debt >= 0);
  }
});

test("shadow computes the same invariant-safe ledger as constrained but marks bottlenecks advisory and emits no binding event", () => {
  const fixture = buildM1Fixture();
  const constrained = tick(fixture, "constrained");
  const shadow = tick(fixture, "shadow");
  for (const name of ["Aland", "Borland", "Cisland"]) {
    const a = constrained.state.polities[name];
    const b = shadow.state.polities[name];
    assert.deepEqual(b.stocks, a.stocks);
    assert.deepEqual(b.treasury, a.treasury);
    assert.deepEqual(b.flows, a.flows);
    assert.deepEqual(b.bottlenecks.map((entry) => ({ ...entry, advisory: undefined })), a.bottlenecks.map((entry) => ({ ...entry, advisory: undefined })));
  }
  assert.equal(shadow.events.length, 0, "shadow mode never binds the timeline");
  assert.equal(shadow.report.advisory, true);
  assert.equal(shadow.report.enforced, false);
  assert.equal(shadow.state.lastTick.mode, "shadow");
  assert.ok(shadow.state.polities.Cisland.bottlenecks.every((entry) => entry.advisory === true));
  assert.equal(constrained.state.lastTick.enforced, true);
});

test("abundant mode applies visible sandbox modifiers, shortage immunity and a treasury subsidy without corrupting state", () => {
  const fixture = buildM1Fixture();
  const abundant = tick(fixture, "abundant");
  const aland = abundant.state.polities.Aland;
  const borland = abundant.state.polities.Borland;
  const cisland = abundant.state.polities.Cisland;
  assert.deepEqual(aland.stocks, { grain: 166, fuel: 43 }, "output x1.25, input x0.5");
  assert.deepEqual(aland.flows.output, { grain: 150, fuel: 40 });
  assert.deepEqual(aland.flows.consumed, { grain: 0, fuel: 5 });
  assert.equal(aland.treasury, 2800);
  assert.deepEqual(borland.stocks, { grain: 0, fuel: 9 });
  assert.equal(borland.treasury, 2550);
  assert.deepEqual(cisland.stocks, { grain: 18, fuel: 0 });
  assert.deepEqual(cisland.flows.supplied, { grain: 12, fuel: 6 });
  assert.deepEqual(cisland.flows.sandboxTopUp, { grain: 0, fuel: 4 }, "shortage immunity fills the 4-unit fuel gap visibly");
  assert.deepEqual(cisland.flows.unmet, { grain: 0, fuel: 0 });
  assert.equal(cisland.treasury, 1100);
  for (const polity of Object.values(abundant.state.polities)) {
    assert.deepEqual(polity.bottlenecks, []);
    for (const value of Object.values(polity.stocks)) assert.ok(value >= 0);
  }
  assert.equal(abundant.events.length, 0);
  assert.equal(abundant.report.mode, "abundant");
  assert.equal(abundant.report.profile.outputMultiplier, 1.25);
  assert.equal(abundant.report.profile.inputRequirementMultiplier, 0.5);
  assert.equal(abundant.report.profile.shortageImmunity, true);
});

test("disabling trade removes the land-neighbour import and leaves Borland's grain shortage binding", () => {
  const fixture = buildM1Fixture({ overrides: { trade: { enabled: false, maxExportShare: 0.25, prices: { grain: 2, fuel: 3 } } } });
  const out = tick(fixture, "constrained");
  const borland = out.state.polities.Borland;
  assert.deepEqual(borland.flows.import, { grain: 0, fuel: 0 });
  assert.deepEqual(borland.flows.unmet, { grain: 6, fuel: 0 });
  assert.deepEqual(borland.stocks, { grain: 0, fuel: 4 });
  assert.equal(borland.treasury, 2550, "300 + 3000 - 750; no trade spending");
  assert.ok(borland.bottlenecks.some((entry) => entry.code === "shortage" && entry.resource === "grain" && /short 6 t of Grain/.test(entry.message)));
  assert.equal(out.state.polities.Aland.flows.export.grain, 0);
  assert.ok(out.events.some((event) => event.polity === "Borland" && event.code === "shortage"));
});

test("region endowments follow current ownership from MapFacts", () => {
  const fixture = buildM1Fixture();
  const movedFacts = withMapOwners(fixture.facts, { regionOwnershipOverrides: { "reg-ali-2": "Borland" } });
  const out = tickEconomy({ definition: fixture.definition, state: fixture.state, mapFacts: movedFacts, mode: "constrained", date: "2016-01-31" });
  const aland = out.state.polities.Aland;
  const borland = out.state.polities.Borland;
  assert.equal(aland.flows.production.farms.capacity, 6, "Aland keeps reg-ali-1's 6 farm capacity");
  assert.equal(borland.flows.production.farms.capacity, 6, "Borland gains reg-ali-2's 4 farm capacity on top of reg-bor-1's 2");
  assert.deepEqual(aland.stocks, { grain: 88, fuel: 34 });
  assert.deepEqual(borland.stocks, { grain: 42, fuel: 0 });
  assert.deepEqual(borland.flows.import, { grain: 0, fuel: 0 }, "no grain shortage remains to trade for");
});

test("labour is allocated by sector priority and a labour shortage is reported", () => {
  const fixture = buildM1Fixture({ overrides: { labor: { participation: 0.001 } } });
  const out = tick(fixture, "constrained");
  const farms = out.state.polities.Aland.flows.production.farms;
  assert.equal(out.state.polities.Aland.flows.labor.available, 12);
  assert.equal(out.state.polities.Aland.flows.production.fuelworks.capacityUsed, 4, "higher-priority fuel works staffed first");
  assert.equal(farms.capacity, 10);
  assert.equal(farms.capacityUsed, 2);
  assert.equal(farms.lostToLabor, 8);
  assert.equal(farms.laborUsed, 8);
  assert.equal(farms.output, 24);
  assert.ok(out.state.polities.Aland.bottlenecks.some((entry) => entry.code === "labor_shortage" && /\bFarms lost 8 capacity for want of labour/.test(entry.message)));
});

test("fiscal constraints bind under constrained, borrow up to the cap and record a financing gap; abundant covers it with a visible subsidy", () => {
  const fixture = buildM1Fixture();
  const command = [{ type: "setPolicy", polity: "Aland", spendingPerCapita: 100 }];
  const constrained = tick(fixture, "constrained", { commands: command });
  const fiscal = constrained.state.polities.Aland.flows.fiscal;
  assert.equal(fiscal.plannedSpending, 1200000);
  assert.equal(fiscal.borrowing, 6000, "maxDebtPerCapita 0.5 x 12000 people");
  assert.equal(fiscal.actualSpending, 9412, "treasury before fiscal 3412 (1000 + 12 trade income + 2400 tax) plus 6000 borrowed");
  assert.equal(fiscal.financingGap, 1190588);
  assert.equal(fiscal.debtAfter, 6000);
  assert.equal(fiscal.treasuryAfter, 0);
  assert.equal(constrained.state.polities.Aland.debt, 6000);
  assert.ok(constrained.state.polities.Aland.bottlenecks.some((entry) => entry.code === "financing_gap" && /could not fund 1190588 cr/.test(entry.message)));
  assert.ok(constrained.events.some((event) => event.code === "financing_gap"));

  const abundant = tick(fixture, "abundant", { commands: command });
  const af = abundant.state.polities.Aland.flows.fiscal;
  assert.equal(af.plannedSpending, 1200000);
  assert.equal(af.borrowing, 0, "abundant sandbox does not borrow");
  assert.equal(af.sandboxSubsidy, 1196600, "1200000 needed - (1000 treasury + 2400 tax)");
  assert.equal(af.actualSpending, 1200000);
  assert.equal(af.financingGap, 0);
  assert.equal(af.debtAfter, 0);
  assert.equal(abundant.state.polities.Aland.debt, 0);
  assert.ok(!abundant.state.polities.Aland.bottlenecks.some((entry) => entry.code === "financing_gap"));
});

test("invalid native commands are rejected with receipts and leave policy untouched; valid ones apply", () => {
  const fixture = buildM1Fixture();
  const rejected = tick(fixture, "constrained", {
    commands: [
      { type: "setPolicy", polity: "Aland", taxRate: 2 },
      { type: "doThing", polity: "Aland" },
      { type: "setPolicy", polity: "Nowhere", taxRate: 0.1 },
      { type: "setPolicy", polity: "Aland" },
    ],
  });
  assert.equal(rejected.report.rejectedCommands.length, 4);
  assert.deepEqual(rejected.state.polities.Aland.policies, { taxRate: 0.2, spendingPerCapita: 0.05 });
  assert.ok(rejected.state.polities.Aland.bottlenecks.some((entry) => entry.code === "command_rejected" && /taxRate must be between 0 and 1/.test(entry.message)));

  const accepted = tick(fixture, "constrained", { commands: [{ type: "setPolicy", polity: "Aland", taxRate: 0.3, spendingPerCapita: 0.1 }] });
  assert.deepEqual(accepted.report.rejectedCommands, []);
  assert.deepEqual(accepted.state.polities.Aland.policies, { taxRate: 0.3, spendingPerCapita: 0.1 });
  assert.equal(accepted.state.polities.Aland.flows.fiscal.revenue, 3600);
  assert.equal(accepted.state.polities.Aland.flows.fiscal.plannedSpending, 1200);
});

test("runtime variables: a new stock starts at the current date and its derived companion computes immediately and on every tick", () => {
  const fixture = buildM1Fixture();
  const addedStock = addRuntimeVariable(fixture.definition, fixture.state, { id: "silver", label: "Silver reserve", kind: "stock", unit: "kg", initial: 10, update: "silver + 1" }, { date: "2016-01-15", round: 1 });
  assert.deepEqual(addedStock.state.polities.Aland.variables, { silver: 10 });
  assert.equal(addedStock.definition.variables[0].addedDate, "2016-01-15");
  assert.equal(addedStock.definition.variables[0].addedRound, 1);
  assert.equal(addedStock.definition.variables[0].provenance, "runtime");
  assert.equal(addedStock.state.history.length, 0, "the new stock has no make-believe history before its date");

  const addedDerived = addRuntimeVariable(addedStock.definition, addedStock.state, { id: "silverDouble", label: "Silver doubled", kind: "derived", unit: "kg", formula: "silver * 2" }, { date: "2016-01-15", round: 1 });
  assert.deepEqual(addedDerived.state.polities.Aland.variables, { silver: 10, silverDouble: 20 }, "the derived companion computes at once, before any tick");
  assert.deepEqual(addedDerived.state.polities.Cisland.variables, { silver: 10, silverDouble: 20 });

  const out = tickEconomy({ definition: addedDerived.definition, state: addedDerived.state, mapFacts: fixture.facts, mode: "constrained", date: "2016-01-31" });
  assert.deepEqual(out.state.polities.Aland.variables, { silver: 11, silverDouble: 22 });
  assert.deepEqual(out.state.history[0].polities.Aland.variables, { silver: 11, silverDouble: 22 });
  assert.equal(out.events.some((event) => event.code === "variable_error"), false);

  // Round-trip through JSON: formula text and references survive, functions do not leak into world.json.
  const roundTripped = normalizeEconomyDefinition(JSON.parse(JSON.stringify(addedDerived.definition)));
  assert.deepEqual(roundTripped, addedDerived.definition);
  assert.equal(addedDerived.definition.variables[0].update, "silver + 1");
});

test("a failing runtime formula is reported and leaves the previous value in place", () => {
  const fixture = buildM1Fixture();
  const added = addRuntimeVariable(fixture.definition, fixture.state, { id: "ratio", label: "Ratio", kind: "derived", unit: "x", formula: "100 / (stocks.fuel - 30)" }, { date: "2016-01-01" });
  // At the starting state Aland has 20 fuel, so this computes (-10) and passes
  // the definition smoke test; after production and demand Aland has exactly
  // 30 fuel, making the denominator zero at evaluation time.
  assert.equal(added.state.polities.Aland.variables.ratio, -10);
  const out = tickEconomy({ definition: added.definition, state: added.state, mapFacts: fixture.facts, mode: "constrained", date: "2016-01-31" });
  const aland = out.state.polities.Aland;
  assert.ok(aland.bottlenecks.some((entry) => entry.code === "variable_error" && /ratio/.test(entry.message)));
  assert.equal(aland.variables.ratio, -10, "the previous value is kept");
});
