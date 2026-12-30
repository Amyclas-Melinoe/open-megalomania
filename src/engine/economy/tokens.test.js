/*! Open Megalomania — fork engine: map-bound token tests (resource nodes and production buildings), 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
import test from "node:test";
import assert from "node:assert/strict";
import { buildMapFacts, withMapOwners } from "../map/mapFacts.js";
import { SYNTHETIC_WORLD, syntheticRegionsFeatureCollection, buildSyntheticEconomyDefinition } from "../map/syntheticMap.js";
import { normalizeEconomyDefinition } from "./definitions.js";
import { createEconomyState, normalizeEconomyState } from "./state.js";
import { tickEconomy } from "./tick.js";
import { forecastEconomy, commitEconomyForecast } from "./forecast.js";
import { projectLedger } from "./summary.js";

const makeFacts = (mutate) => {
  const regions = syntheticRegionsFeatureCollection();
  if (mutate) mutate(regions);
  return buildMapFacts({ regions, world: SYNTHETIC_WORLD });
};

const tokenTypes = () => [
  {
    id: "grainland", label: "Grainland", role: "source", output: "grain", outputPerCapacity: 12, laborPerCapacity: 2, priority: 20,
    variables: [
      { id: "harvested", label: "Harvested", kind: "stock", unit: "t", initial: 0, update: "harvested + output" },
      { id: "yieldPerCapacity", label: "Yield per capacity", kind: "derived", unit: "t", formula: "output / capacity" },
    ],
  },
  { id: "fuelland", label: "Fuelland", role: "source", output: "fuel", outputPerCapacity: 8, laborPerCapacity: 1, priority: 10 },
  {
    id: "mill", label: "Mill", role: "transform", output: "grain", outputPerCapacity: 6, inputs: [{ resource: "fuel", perCapacity: 1 }], laborPerCapacity: 1, priority: 30,
    variables: [{ id: "processed", label: "Processed", kind: "stock", unit: "t", update: "processed + output" }],
  },
];

const tokenInstances = () => [
  { id: "ali-grain-1", type: "grainland", label: "Alder Grainland", region: "reg-ali-1", capacity: 2, reserve: 30 },
  { id: "ali-grain-2", type: "grainland", label: "Birch Grainland", region: "reg-ali-2", capacity: 2 },
  { id: "bor-fuel-1", type: "fuelland", label: "East Fuel Field", region: "reg-bor-1", capacity: 2 },
  { id: "ali-mill-1", type: "mill", label: "Alder Mill", region: "reg-ali-4", capacity: 2 },
];

const tokenDefinition = (facts, overrides = {}) => buildSyntheticEconomyDefinition(facts, {
  sectors: [],
  regions: {},
  trade: { enabled: false, maxExportShare: 0.25, prices: { grain: 2, fuel: 3 } },
  tokens: { types: tokenTypes(), instances: tokenInstances() },
  ...overrides,
});

const buildFixture = ({ mutate, overrides = {}, startDate = "2016-01-01" } = {}) => {
  const facts = makeFacts(mutate);
  const definition = normalizeEconomyDefinition(tokenDefinition(facts, overrides), { mapFacts: facts });
  const state = createEconomyState(definition, { startDate });
  return { facts, definition, state };
};

const tick = (fixture, date = "2016-01-31", mode = "constrained", commands = []) => tickEconomy({
  definition: fixture.definition,
  state: fixture.state,
  mapFacts: fixture.facts,
  mode,
  date,
  commands,
});

test("resource nodes extract, buildings process inputs into outputs, and all draw on the same labour pool", () => {
  const fixture = buildFixture();
  const out = tick(fixture);
  const aland = out.state.polities.Aland;
  const borland = out.state.polities.Borland;
  const cisland = out.state.polities.Cisland;

  // Aland: two grainlands (2 capacity each -> 24 grain each) and a mill
  // (2 capacity -> 12 grain from 2 fuel). Demand is 24 grain and 12 fuel.
  assert.deepEqual(aland.flows.output, { grain: 60, fuel: 0 });
  assert.deepEqual(aland.flows.consumed, { grain: 0, fuel: 2 });
  assert.equal(aland.flows.labor.used, 10, "labour used: 4 + 4 on the nodes, 2 on the mill");
  assert.deepEqual(aland.stocks, { grain: 76, fuel: 6 });
  // Borland: one fuelland (2 capacity -> 16 fuel); no grain production.
  assert.equal(borland.flows.output.fuel, 16);
  assert.equal(borland.flows.output.grain, 0);
  assert.deepEqual(borland.stocks, { grain: 0, fuel: 6 });
  assert.equal(borland.flows.unmet.grain, 30);
  // Cisland has no tokens: nothing is produced for it.
  assert.equal(cisland.flows.output.grain, 0);
  assert.equal(cisland.flows.output.fuel, 0);
  assert.equal(cisland.flows.unmet.fuel, 3);

  // Per-token state: ownership follows the region, flows are recorded per token,
  // and token-scoped tracked variables update on the same tick.
  const grain1 = out.state.tokens["ali-grain-1"];
  const grain2 = out.state.tokens["ali-grain-2"];
  const mill = out.state.tokens["ali-mill-1"];
  assert.equal(grain1.owner, "Aland");
  assert.equal(grain1.reserve, 6, "30 reserve - 24 produced");
  assert.equal(grain1.flows.output, 24);
  assert.equal(grain1.flows.capacityUsed, 2);
  assert.equal(grain1.variables.harvested, 24);
  assert.equal(grain1.variables.yieldPerCapacity, 12);
  assert.equal(grain2.flows.output, 24);
  assert.equal(grain2.variables.harvested, 24);
  assert.equal(mill.flows.output, 12);
  assert.equal(mill.flows.inputs.fuel, 2);
  assert.equal(mill.flows.laborUsed, 2);
  assert.equal(mill.variables.processed, 12);
  assert.equal(out.report.tokens["ali-mill-1"].flows.output, 12);
  assert.equal(out.report.polities.Aland.bottlenecks.some((entry) => entry.code === "shortage" && entry.resource === "grain"), false);
});

test("a finite reserve runs down by output actually made; after it is spent the node stops", () => {
  const fixture = buildFixture();
  const first = tick(fixture, "2016-01-31");
  assert.equal(first.state.tokens["ali-grain-1"].reserve, 6);
  const second = tick({ ...fixture, state: first.state }, "2016-03-01");
  // Only 6 grain left: 0.5 capacity at 12 grain each; the other 1.5 is lost.
  assert.equal(second.state.tokens["ali-grain-1"].reserve, 0);
  assert.equal(second.state.tokens["ali-grain-1"].flows.capacityUsed, 0.5);
  assert.equal(second.state.tokens["ali-grain-1"].flows.output, 6);
  assert.equal(second.state.tokens["ali-grain-1"].flows.lostToReserve, 1.5);
  assert.equal(second.state.tokens["ali-grain-1"].variables.harvested, 30);
  const third = tick({ ...fixture, state: second.state }, "2016-03-31");
  assert.equal(third.state.tokens["ali-grain-1"].reserve, 0);
  assert.equal(third.state.tokens["ali-grain-1"].flows.capacityUsed, 0);
  assert.equal(third.state.tokens["ali-grain-1"].flows.output, 0);
  assert.equal(third.state.tokens["ali-grain-1"].flows.lostToReserve, 2);
  // The inexhaustible sibling keeps producing.
  assert.equal(third.state.tokens["ali-grain-2"].flows.output, 24);
});

test("ownership follows the region on the map; an explicit owner does not move with it; unowned regions are inactive", () => {
  const facts = makeFacts((regions) => {
    for (const feature of regions.features) {
      if (feature.properties.id === "reg-ali-1" || feature.properties.id === "reg-ali-4") feature.properties.owner = "Borland";
    }
  });
  const instances = [
    { id: "moves-with-land", type: "grainland", region: "reg-ali-1", capacity: 1 },
    { id: "stays-with-owner", type: "fuelland", region: "reg-ali-4", capacity: 1, owner: "Aland" },
    { id: "unowned-corner", type: "grainland", region: "reg-cor-1", capacity: 1 },
  ];
  const definition = normalizeEconomyDefinition(buildSyntheticEconomyDefinition(facts, {
    sectors: [], regions: {}, trade: { enabled: false, maxExportShare: 0.25, prices: { grain: 2, fuel: 3 } },
    tokens: { types: tokenTypes(), instances },
  }), { mapFacts: facts });
  const state = createEconomyState(definition, { startDate: "2016-01-01" });
  const out = tickEconomy({ definition, state, mapFacts: facts, mode: "constrained", date: "2016-01-31" });

  assert.equal(out.state.tokens["moves-with-land"].owner, "Borland");
  assert.equal(out.state.tokens["moves-with-land"].flows.output, 12);
  assert.equal(out.state.polities.Borland.flows.output.grain, 12, "the node in the transferred region produces for Borland");
  assert.equal(out.state.tokens["stays-with-owner"].owner, "Aland");
  assert.equal(out.state.tokens["stays-with-owner"].flows.output, 8);
  assert.equal(out.state.polities.Aland.flows.output.fuel, 8, "an explicit owner keeps its building when the land changes hands");
  assert.equal(out.state.polities.Borland.flows.output.fuel, 0);
  assert.equal(out.state.tokens["unowned-corner"].owner, "");
  assert.equal(out.state.tokens["unowned-corner"].flows.output, 0, "a token on an unowned region produces nothing");
  assert.equal(out.state.tokens["unowned-corner"].capacity, 1, "but its state is kept");
});

test("missing inputs and scarce labour stop only the token units that need them, with token receipts", () => {
  const noFuel = buildFixture({
    overrides: {
      polities: buildSyntheticEconomyDefinition(makeFacts()).polities.map((polity) => ({
        ...polity,
        stocks: { grain: 0, fuel: 0 },
      })),
      tokens: {
        types: tokenTypes(),
        instances: [{ id: "ali-mill-1", type: "mill", label: "Alder Mill", region: "reg-ali-4", capacity: 2 }],
      },
    },
  });
  const out = tick(noFuel);
  const mill = out.state.tokens["ali-mill-1"];
  assert.equal(mill.flows.capacityUsed, 0);
  assert.equal(mill.flows.output, 0);
  assert.equal(mill.flows.lostToInputs.fuel, 2);
  const shortage = out.state.polities.Aland.bottlenecks.find((entry) => entry.code === "input_shortage");
  assert.equal(shortage.token, "ali-mill-1");
  assert.equal(shortage.sector, "mill");
  assert.equal(shortage.resource, "fuel");
  assert.equal(shortage.amount, 2);
  assert.match(shortage.message, /Aland: Alder Mill lost 2 capacity for want of Fuel\./);
  const event = out.events.find((entry) => entry.code === "input_shortage");
  assert.equal(event.sector, "mill");
  assert.equal(event.resource, "fuel");
  assert.equal(event.amount, 2);

  // Labour: 6000 available, a node that needs 6000 per capacity with capacity 2
  // can run only 1 capacity; the other 1 is recorded as lost to labour.
  const labour = buildFixture({
    overrides: {
      tokens: {
        types: [{ id: "greedy", label: "Greedy Works", role: "source", output: "grain", outputPerCapacity: 5, laborPerCapacity: 6000, priority: 10 }],
        instances: [{ id: "ali-greedy", type: "greedy", label: "Alder Greedy Works", region: "reg-ali-1", capacity: 2 }],
      },
    },
  });
  const labourOut = tick(labour);
  assert.equal(labourOut.state.tokens["ali-greedy"].flows.capacityUsed, 1);
  assert.equal(labourOut.state.tokens["ali-greedy"].flows.lostToLabor, 1);
  assert.equal(labourOut.state.tokens["ali-greedy"].flows.output, 5);
  const labourShortage = labourOut.state.polities.Aland.bottlenecks.find((entry) => entry.code === "labor_shortage");
  assert.equal(labourShortage.token, "ali-greedy");
  assert.match(labourShortage.message, /Aland: Alder Greedy Works lost 1 capacity for want of labour\./);
});

test("shadow is advisory with no events; abundant raises token output and halves input and labour needs", () => {
  const constrained = tick(buildFixture(), "2016-01-31", "constrained");
  const shadow = tick(buildFixture(), "2016-01-31", "shadow");
  assert.deepEqual(shadow.state.polities.Aland.stocks, constrained.state.polities.Aland.stocks);
  assert.deepEqual(shadow.state.polities.Aland.flows.output, constrained.state.polities.Aland.flows.output);
  assert.equal(shadow.state.tokens["ali-grain-1"].flows.output, constrained.state.tokens["ali-grain-1"].flows.output);
  assert.deepEqual(shadow.events, []);
  assert.ok(shadow.state.polities.Aland.bottlenecks.every((entry) => entry.advisory === true));

  const abundant = tick(buildFixture(), "2016-01-31", "abundant");
  const grain1 = abundant.state.tokens["ali-grain-1"];
  const mill = abundant.state.tokens["ali-mill-1"];
  // 2 capacity * 12 * 1.25 = 30 grain; the 30 reserve is exhausted exactly.
  assert.equal(grain1.flows.output, 30);
  assert.equal(grain1.reserve, 0);
  assert.equal(grain1.flows.lostToReserve, 0);
  // 2 capacity * 6 * 1.25 = 15 grain from 2 * 1 * 0.5 = 1 fuel.
  assert.equal(mill.flows.output, 15);
  assert.equal(mill.flows.inputs.fuel, 1);
  assert.equal(mill.flows.laborUsed, 1);
  assert.equal(abundant.state.polities.Aland.stocks.grain, 40 + 30 + 30 + 15 - 24);
});

test("token state survives JSON and normalization; forecast, commit and replay agree", () => {
  const fixture = buildFixture();
  const first = tick(fixture);
  const roundTripped = normalizeEconomyState(JSON.parse(JSON.stringify(first.state)), fixture.definition);
  assert.deepEqual(roundTripped.tokens, first.state.tokens);
  assert.equal(roundTripped.tokens["ali-grain-1"].reserve, 6);

  const forecastOut = forecastEconomy({
    definition: fixture.definition, state: fixture.state, mapFacts: fixture.facts,
    fromDate: "2016-01-01", toDate: "2016-01-31", mode: "constrained",
  });
  assert.deepEqual(forecastOut.forecast.state.tokens, first.state.tokens);
  assert.deepEqual(forecastOut.forecast.state.polities, first.state.polities);
  const committed = commitEconomyForecast({ state: fixture.state, definition: fixture.definition, forecast: forecastOut.forecast });
  assert.equal(committed.committed, true);
  assert.deepEqual(committed.state.tokens, first.state.tokens);
  const again = commitEconomyForecast({ state: committed.state, definition: fixture.definition, forecast: forecastOut.forecast });
  assert.equal(again.alreadyCommitted, true);
  assert.deepEqual(again.state.tokens, first.state.tokens);
  // Replaying the same base produces the same token state.
  assert.deepEqual(tick(fixture).state.tokens, first.state.tokens);
});

test("the read-only projection exposes map sites per polity, with capacities, reserves and tracked values", () => {
  const fixture = buildFixture();
  const out = tick(fixture);
  const projection = projectLedger({ definition: fixture.definition, state: out.state, mode: "constrained", player: "Aland" });
  assert.equal(projection.polities[0].polity, "Aland");
  const alandSites = projection.polities[0].tokens;
  assert.deepEqual(alandSites.map((site) => site.id), ["ali-grain-1", "ali-grain-2", "ali-mill-1"]);
  const grain = alandSites.find((site) => site.id === "ali-grain-1");
  assert.equal(grain.role, "source");
  assert.equal(grain.region, "reg-ali-1");
  assert.equal(grain.owner, "Aland");
  assert.equal(grain.capacity, 2);
  assert.equal(grain.output, 24);
  assert.equal(grain.outputResource, "grain");
  assert.equal(grain.reserve, 6);
  assert.equal(grain.variablesList.find((variable) => variable.id === "harvested").value, 24);
  assert.equal(grain.variablesList.find((variable) => variable.id === "yieldPerCapacity").value, 12);
  const mill = alandSites.find((site) => site.id === "ali-mill-1");
  assert.equal(mill.role, "transform");
  assert.equal(mill.inputs[0].amount, 2);
  assert.equal(projection.polities[1].tokens.map((site) => site.id).join(","), "bor-fuel-1");
  assert.equal(projection.definition.tokens.instanceCount, 4);
  assert.equal(projection.definition.tokens.types.length, 3);

  // Not yet run: the instance count is projected; a token without an explicit
  // owner has no polity until its region's MapFacts owner is read on a tick.
  const pending = projectLedger({ definition: fixture.definition, state: null, mode: "constrained", player: "Aland" });
  assert.equal(pending.pending, true);
  assert.equal(pending.definition.tokens.instanceCount, 4);
  assert.deepEqual(pending.polities[0].tokens, []);
});

test("token definitions are validated strictly: placement, recipes, owners, reserves, links and variables", () => {
  const facts = makeFacts();
  const base = tokenDefinition(facts);
  const withTokens = (tokens) => normalizeEconomyDefinition({ ...base, tokens }, { mapFacts: facts });

  assert.throws(() => withTokens({ types: tokenTypes(), instances: [{ id: "bad-region", type: "grainland", region: "not-a-region" }] }), /not on this map/);
  assert.throws(() => withTokens({ types: tokenTypes(), instances: [{ id: "bad-type", type: "nope", region: "reg-ali-1" }] }), /unknown token type/);
  assert.throws(() => withTokens({ types: tokenTypes(), instances: [{ id: "bad-owner", type: "grainland", region: "reg-ali-1", owner: "Nobody" }] }), /unknown polity/);
  assert.throws(() => withTokens({ types: tokenTypes(), instances: [{ id: "bad-reserve", type: "mill", region: "reg-ali-1", reserve: 5 }] }), /not a source/);
  assert.throws(() => withTokens({ types: tokenTypes(), instances: [{ id: "bad-link", type: "grainland", region: "reg-ali-1", links: ["missing"] }] }), /unknown token/);
  assert.throws(() => withTokens({ types: tokenTypes(), instances: [{ id: "self-link", type: "grainland", region: "reg-ali-1", links: ["self-link"] }] }), /cannot link to itself/);
  assert.throws(() => withTokens({ types: tokenTypes(), instances: [{ id: "dup", type: "grainland", region: "reg-ali-1" }, { id: "dup", type: "grainland", region: "reg-ali-2" }] }), /duplicate id/);
  assert.throws(() => withTokens({ types: [{ ...tokenTypes()[0], variables: [{ id: "bad", kind: "derived", formula: "unknown + 1" }] }], instances: [] }), /unknown value/);
  assert.throws(() => withTokens({ types: [{ ...tokenTypes()[0], variables: [{ id: "a", kind: "derived", formula: "b + 1" }, { id: "b", kind: "derived", formula: "a + 1" }] }], instances: [] }), /dependency cycle/);
  assert.throws(() => withTokens({ types: [{ ...tokenTypes()[0], variables: [{ id: "capacity", kind: "derived", formula: "1" }] }], instances: [] }), /reserved id/);
  assert.throws(() => withTokens({ types: [{ ...tokenTypes()[0], output: "unobtainium" }], instances: [] }), /unknown resource/);
  const ok = withTokens({ types: tokenTypes(), instances: [{ id: "linked-a", type: "grainland", region: "reg-ali-1", links: ["linked-b"], variables: { harvested: 3 } }, { id: "linked-b", type: "fuelland", region: "reg-ali-2" }] });
  assert.deepEqual(ok.tokens.instances[0].links, ["linked-b"]);
  const state = createEconomyState(ok, { startDate: "2016-01-01" });
  assert.equal(state.tokens["linked-a"].variables.harvested, 3, "an instance may seed a stock tracked variable");
  // A definition normalized without map facts still refuses a region the map lacks at tick time.
  const unfingerprinted = { ...ok, mapFingerprint: "" };
  const factsWithoutRegion = buildMapFacts({ regions: { type: "FeatureCollection", features: syntheticRegionsFeatureCollection().features.filter((f) => f.properties.id !== "reg-ali-1") }, world: SYNTHETIC_WORLD });
  assert.throws(() => tickEconomy({ definition: unfingerprinted, state, mapFacts: factsWithoutRegion, mode: "constrained", date: "2016-01-31" }), /region/);
});

test("a non-source token can have no reserve but can use tracked variables; token formulas see capacity, reserve and output", () => {
  const fixture = buildFixture({
    overrides: {
      tokens: {
        types: [{
          id: "works", label: "Works", role: "transform", output: "grain", outputPerCapacity: 4, inputs: [], laborPerCapacity: 0, priority: 10,
          variables: [
            { id: "runs", label: "Runs", kind: "stock", initial: 0, update: "runs + 1" },
            { id: "share", label: "Share", kind: "derived", formula: "output / (capacity * 4)" },
            { id: "alive", label: "Alive", kind: "derived", formula: "reserve + tick" },
          ],
        }],
        instances: [{ id: "ali-works", type: "works", label: "Alder Works", region: "reg-ali-1", capacity: 2 }],
      },
    },
  });
  const first = tick(fixture);
  assert.equal(first.state.tokens["ali-works"].flows.output, 8);
  assert.equal(first.state.tokens["ali-works"].variables.runs, 1);
  assert.equal(first.state.tokens["ali-works"].variables.share, 1);
  assert.equal(first.state.tokens["ali-works"].variables.alive, 1);
  const second = tick({ ...fixture, state: first.state }, "2016-03-01");
  assert.equal(second.state.tokens["ali-works"].variables.runs, 2);
  assert.equal(second.state.tokens["ali-works"].variables.alive, 2);
});

test("buildToken pays up front and completes after its build ticks; zero ticks builds at once", () => {
  const costed = tokenTypes().map((type) => (type.id === "grainland" ? { ...type, buildCost: 100, buildTicks: 2 } : type));
  const fixture = buildFixture({ overrides: { tokens: { types: costed, instances: tokenInstances() } } });
  // Tick 1: build order accepted; cost paid from treasury (1000 - 100), no output yet.
  const first = tick(fixture, "2016-01-31", "constrained", [{ type: "buildToken", polity: "Aland", tokenType: "grainland", region: "reg-ali-1", capacity: 2, id: "ali-built" }]);
  const built = first.state.tokens["ali-built"];
  assert.equal(built.construction.kind, "build");
  assert.equal(built.construction.targetCapacity, 2);
  assert.equal(built.construction.ticksRemaining, 1, "two-tick build: one tick has passed");
  assert.equal(built.capacity, 0, "no capacity while under construction");
  assert.equal(built.flows.output, 0);
  assert.equal(first.state.polities.Aland.treasury, 2700, "1000 - 100 build cost + 2400 tax - 600 spending");
  assert.equal(first.events.some((event) => event.code === "command_rejected"), false);
  const projection = projectLedger({ definition: fixture.definition, state: first.state, mode: "constrained", player: "Aland" });
  const site = projection.polities[0].tokens.find((entry) => entry.id === "ali-built");
  assert.equal(site.status, "under_construction");
  assert.equal(site.construction.targetCapacity, 2);
  assert.equal(site.construction.ticksRemaining, 1);

  // Tick 2: still no output; construction finishes at the end of the tick.
  const second = tick({ ...fixture, state: first.state }, "2016-03-01");
  assert.equal(second.state.tokens["ali-built"].flows.output, 0);
  assert.equal(second.state.tokens["ali-built"].construction, null);
  assert.equal(second.state.tokens["ali-built"].capacity, 2);
  // Tick 3: the new node runs.
  const third = tick({ ...fixture, state: second.state }, "2016-03-31");
  assert.equal(third.state.tokens["ali-built"].flows.output, 24);
  assert.equal(third.state.tokens["ali-built"].flows.capacityUsed, 2);

  // Zero build ticks: active in the same tick, and a generated id when omitted.
  const instantTypes = tokenTypes().map((type) => (type.id === "fuelland" ? { ...type, buildCost: 0, buildTicks: 0 } : type));
  const instant = buildFixture({ overrides: { tokens: { types: instantTypes, instances: [] } } });
  const out = tick(instant, "2016-01-31", "constrained", [{ type: "buildToken", polity: "Aland", tokenType: "fuelland", region: "reg-ali-2", capacity: 1 }]);
  const generated = Object.keys(out.state.tokens).find((id) => id.startsWith("site-fuelland-"));
  assert.ok(generated, "a deterministic id was generated");
  assert.equal(out.state.tokens[generated].flows.output, 8);
  assert.equal(out.state.tokens[generated].construction, null);
});

test("expandToken keeps current capacity producing while the new capacity is built", () => {
  const costed = tokenTypes().map((type) => (type.id === "grainland" ? { ...type, expandCostPerCapacity: 25, expandTicks: 2 } : type));
  const fixture = buildFixture({ overrides: { tokens: { types: costed, instances: tokenInstances() } } });
  const first = tick(fixture, "2016-01-31", "constrained", [{ type: "expandToken", polity: "Aland", tokenId: "ali-grain-2", amount: 2 }]);
  assert.equal(first.state.tokens["ali-grain-2"].capacity, 2, "old capacity still active");
  assert.equal(first.state.tokens["ali-grain-2"].flows.output, 24);
  assert.equal(first.state.tokens["ali-grain-2"].construction.kind, "expand");
  assert.equal(first.state.tokens["ali-grain-2"].construction.amount, 2);
  assert.equal(first.state.tokens["ali-grain-2"].construction.ticksRemaining, 1);
  assert.equal(first.state.polities.Aland.treasury, 2750, "50 credits for two capacity");
  const second = tick({ ...fixture, state: first.state }, "2016-03-01");
  assert.equal(second.state.tokens["ali-grain-2"].flows.output, 24, "last tick at the old capacity");
  assert.equal(second.state.tokens["ali-grain-2"].construction, null);
  assert.equal(second.state.tokens["ali-grain-2"].capacity, 4);
  const third = tick({ ...fixture, state: second.state }, "2016-03-31");
  assert.equal(third.state.tokens["ali-grain-2"].flows.output, 48);
});

test("retoolToken changes the recipe and pays the target type's retool cost and time", () => {
  const costed = tokenTypes().map((type) => (type.id === "mill" ? { ...type, retoolCost: 40, retoolTicks: 2 } : type));
  const polities = buildSyntheticEconomyDefinition(makeFacts()).polities.map((polity) => (
    polity.polity === "Aland" ? { ...polity, stocks: { grain: 40, fuel: 100 } } : polity
  ));
  const fixture = buildFixture({ overrides: { polities, tokens: { types: costed, instances: tokenInstances() } } });
  const first = tick(fixture, "2016-01-31", "constrained", [{ type: "retoolToken", polity: "Aland", tokenId: "ali-grain-1", tokenType: "mill" }]);
  const retooling = first.state.tokens["ali-grain-1"];
  assert.equal(retooling.type, "mill");
  assert.equal(retooling.construction.kind, "retool");
  assert.equal(retooling.flows.capacityUsed, 0, "a site being retooled produces nothing");
  assert.equal(retooling.flows.output, 0);
  assert.equal(first.state.polities.Aland.treasury, 2760, "1000 - 40 retool + 1800 net fiscal");
  const second = tick({ ...fixture, state: first.state }, "2016-03-01");
  assert.equal(second.state.tokens["ali-grain-1"].construction, null, "the second tick finishes the retool");
  assert.equal(second.state.tokens["ali-grain-1"].flows.output, 0, "still retooling during the second tick");
  const third = tick({ ...fixture, state: second.state }, "2016-03-31");
  const mill = third.state.tokens["ali-grain-1"];
  assert.equal(mill.construction, null);
  assert.equal(mill.flows.output, 12);
  assert.equal(mill.flows.inputs.fuel, 2);
  assert.equal(mill.variables.processed, 12, "target type's tracked variables start fresh and update");
  assert.equal(third.state.tokens["ali-grain-1"].reserve, undefined, "a transform token has no reserve");
});

test("site commands are rejected with receipts for bad placement, ownership, treasury and active construction", () => {
  const costed = tokenTypes().map((type) => (
    type.id === "mill" ? { ...type, buildCost: 5000, buildTicks: 2 }
      : type.id === "grainland" ? { ...type, expandCostPerCapacity: 25, expandTicks: 2 } : type
  ));
  const fixture = buildFixture({ overrides: { tokens: { types: costed, instances: tokenInstances() } } });
  const commands = [
    { type: "buildToken", polity: "Aland", tokenType: "nope", region: "reg-ali-1", capacity: 1 },
    { type: "buildToken", polity: "Aland", tokenType: "grainland", region: "not-a-region", capacity: 1 },
    { type: "buildToken", polity: "Aland", tokenType: "mill", region: "reg-ali-1", capacity: 1, reserve: 5 },
    { type: "buildToken", polity: "Aland", tokenType: "mill", region: "reg-ali-1", capacity: 1 },
    { type: "expandToken", polity: "Aland", tokenId: "missing", amount: 1 },
    { type: "expandToken", polity: "Aland", tokenId: "bor-fuel-1", amount: 1 },
    { type: "expandToken", polity: "Aland", tokenId: "ali-grain-2", amount: 0 },
    { type: "retoolToken", polity: "Aland", tokenId: "ali-grain-2", tokenType: "grainland" },
    { type: "expandToken", polity: "Aland", tokenId: "ali-grain-2", amount: 1 },
    { type: "expandToken", polity: "Aland", tokenId: "ali-grain-2", amount: 1 },
    { type: "buildToken", polity: "Aland", tokenType: "grainland", region: "reg-ali-2", capacity: 1, id: "ali-grain-1" },
  ];
  const out = tick(fixture, "2016-01-31", "constrained", commands);
  const rejections = out.report.rejectedCommands.map((entry) => entry.reason);
  assert.equal(out.state.polities.Aland.treasury, 2775, "only the one accepted expansion (25 for one capacity) was charged");
  assert.ok(rejections.some((reason) => /unknown token type/.test(reason)));
  assert.ok(rejections.some((reason) => /unknown region/.test(reason)));
  assert.ok(rejections.some((reason) => /reserve is only allowed on source/.test(reason)));
  assert.ok(rejections.some((reason) => /not enough treasury/.test(reason)));
  assert.ok(rejections.some((reason) => /unknown token "missing"/.test(reason)));
  assert.ok(rejections.some((reason) => /not owned by "Aland"/.test(reason)));
  assert.ok(rejections.some((reason) => /amount must be a positive/.test(reason)));
  assert.ok(rejections.some((reason) => /already of type "grainland"/.test(reason)));
  assert.equal(rejections.filter((reason) => /already has construction in progress/.test(reason)).length, 1, "a second order on the same token in the same batch is refused");
  assert.ok(rejections.some((reason) => /already exists/.test(reason)));
  const receipt = out.state.polities.Aland.bottlenecks.filter((entry) => entry.code === "command_rejected");
  assert.ok(receipt.length > 0);
  assert.match(receipt[0].message, /^Order rejected: /);
  // Expand queued once is accepted and running.
  assert.equal(out.state.tokens["ali-grain-2"].construction.kind, "expand");
  assert.equal(out.state.tokens["ali-grain-2"].construction.amount, 1);
});
