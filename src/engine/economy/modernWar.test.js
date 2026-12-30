/*! Open Megalomania — fork engine: war rules tests (occupation, capture, destruction, demolition, events), 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Covers analysis/war-economy-followups.md §3 and the projection half of §4:
// MapFacts sovereigns, building occupation/capture/liberation, deterministic
// capture destruction, occupied idling (office/GDP/housing, factory pool,
// power, welfare), construction pause/lost, player demolition (no refund),
// occupied/coastal command validation, site events (ordering, cap, advisory),
// token-removal durability and state/projection round-trips.
import test from "node:test";
import assert from "node:assert/strict";
import { LIMITS } from "./schema.js";
import { buildMapFacts, withMapOwners } from "../map/mapFacts.js";
import { SYNTHETIC_WORLD, syntheticRegionsFeatureCollection } from "../map/syntheticMap.js";
import { normalizeEconomyDefinition } from "./definitions.js";
import { createEconomyState, normalizeEconomyState } from "./state.js";
import { tickEconomy } from "./tick.js";
import { forecastEconomy, commitEconomyForecast } from "./forecast.js";
import { validateLedgerCommands, applyLedgerCommands, LEDGER_COMMAND_TYPES } from "./commands.js";
import { projectLedger, buildLedgerBrief } from "./summary.js";
import { captureDestructionRoll } from "./modernTick.js";

const FACTS = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });

// Facts with ownership/sovereignty overrides for the synthetic map. A plain
// controller override is a legal transfer (sovereign = controller); a sparse
// sovereignty override marks an occupation or legal cession.
const factsWith = ({ controllers = {}, sovereigns = {} } = {}) => buildMapFacts({
  regions: syntheticRegionsFeatureCollection(),
  world: { ...SYNTHETIC_WORLD, regionOwnershipOverrides: controllers, regionSovereigntyOverrides: sovereigns },
});
const OCCUPIED_ALI_2 = factsWith({ controllers: { "reg-ali-2": "Borland" }, sovereigns: { "reg-ali-2": "Aland" } });
const OCCUPIED_BY_CISLAND = factsWith({ controllers: { "reg-ali-2": "Cisland" }, sovereigns: { "reg-ali-2": "Aland" } });
const TRANSFERRED_ALI_2 = factsWith({ controllers: { "reg-ali-2": "Borland" } });
const CEDED_ALI_2 = factsWith({ controllers: { "reg-ali-2": "Aland" }, sovereigns: { "reg-ali-2": "Borland" } });
const THIRD_PARTY_ALI_2 = factsWith({ controllers: { "reg-ali-2": "Cisland" }, sovereigns: { "reg-ali-2": "Borland" } });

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
      inputs: [{ resource: "electricity", perCapacity: 10 }], laborPerCapacity: 0,
      construction: { icDaysPerCapacity: 20, inputs: [{ resource: "parts", perCapacity: 1 }] },
    },
    {
      id: "welfare", label: "Welfare / Services", role: "welfare", markerKind: "welfare site", priority: 70,
      buildCost: 0, buildTicks: 0,
      inputs: [{ resource: "electricity", perCapacity: 30 }], laborPerCapacity: 500,
      construction: { icDaysPerCapacity: 1000, inputs: [{ resource: "metals", perCapacity: 12000 }, { resource: "rare_materials", perCapacity: 700 }, { resource: "parts", perCapacity: 3000 }] },
    },
    {
      id: "factory", label: "Factory", role: "factory", markerKind: "factory", priority: 40,
      buildCost: 0, buildTicks: 0,
      inputs: [{ resource: "electricity", perCapacity: 25 }], laborPerCapacity: 0,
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
        icDaysPerCapacity: 1000,
        inputs: [{ resource: "metals", perCapacity: 1 }],
        reservePerCapacity: 300000,
      },
    },
    {
      id: "onshore_rig", label: "Onshore Oil Rig", role: "source", markerKind: "oil field", output: "fuel",
      outputPerCapacity: 5000, inputs: [{ resource: "electricity", perCapacity: 30 }], laborPerCapacity: 150,
      priority: 82, buildCost: 0, buildTicks: 0,
      construction: {
        icDaysPerCapacity: 400,
        inputs: [{ resource: "metals", perCapacity: 6000 }, { resource: "rare_materials", perCapacity: 100 }, { resource: "parts", perCapacity: 1200 }],
        reservePerCapacity: 250000,
      },
    },
    {
      id: "offshore_rig", label: "Offshore Oil Rig", role: "source", markerKind: "oil field", output: "fuel",
      outputPerCapacity: 9000, inputs: [{ resource: "electricity", perCapacity: 40 }], laborPerCapacity: 200,
      priority: 83, buildCost: 0, buildTicks: 0, coastalOnly: true,
      construction: {
        icDaysPerCapacity: 700,
        inputs: [{ resource: "metals", perCapacity: 12000 }, { resource: "rare_materials", perCapacity: 220 }, { resource: "parts", perCapacity: 2000 }],
        reservePerCapacity: 500000,
      },
    },
  ];
  return types.map((type) => ({ ...type, ...(patch[type.id] ?? {}) }));
};

const wealthy = (polity, patch = {}) => ({
  polity,
  population: 100000,
  treasury: 1000000000,
  debt: 0,
  stocks: { metals: 100000, rare_materials: 5000, parts: 10000, fuel: 1000 },
  policies: { taxRate: 0.2, spendingPerCapita: 0 },
  ...patch,
});
const aland = (patch = {}) => wealthy("Aland", { policies: { taxRate: 0.28, spendingPerCapita: 0 }, ...patch });
const borland = (patch = {}) => wealthy("Borland", patch);
const cisland = (patch = {}) => wealthy("Cisland", patch);

const clone = (value) => JSON.parse(JSON.stringify(value));
const dateAt = (tickNumber) => new Date(Date.UTC(2030, 0, 1 + 30 * tickNumber)).toISOString().slice(0, 10);
const compactDate = (date) => date.replace(/-/g, "");

const rawFixture = ({
  modern = {},
  tokenTypes = defaultTokenTypes(),
  instances = [],
  polities = [aland(), borland(), cisland()],
} = {}) => ({
  version: 1,
  id: "modern-war-test-v1",
  label: "Modern war test economy",
  mapFingerprint: FACTS.fingerprint,
  unit: { label: "Dollars", symbol: "$" },
  resources: clone(RESOURCES),
  sectors: [],
  regions: {},
  polities: clone(polities),
  demand: { perCapita: {} },
  labor: { participation: 1 },
  fiscal: {
    taxBasePerCapita: 1, defaultTaxRate: 0.2, defaultSpendingPerCapita: 0,
    maxDebtPerCapita: 0, monthlyInterestRate: 0,
  },
  trade: { enabled: false, maxExportShare: 0, prices: {} },
  profiles: {},
  variables: [],
  tokens: { types: clone(tokenTypes), instances: clone(instances) },
  modern: { equipment: clone(EQUIPMENT), ...clone(modern) },
});

const build = (options = {}) => {
  const facts = options.facts ?? FACTS;
  const definition = normalizeEconomyDefinition(rawFixture(options), { mapFacts: facts });
  const state = createEconomyState(definition, { startDate: "2030-01-01" });
  return { definition, state, facts };
};

const run = (fixture, tickNumber, {
  commands = [], mode = "constrained", state = fixture.state, facts = fixture.facts,
  date = dateAt(tickNumber), round = null,
} = {}) => tickEconomy({
  definition: fixture.definition,
  state,
  mapFacts: facts,
  mode,
  date,
  commands,
  round,
});

const validate = (fixture, commands, state = fixture.state, mapFacts = fixture.facts) => validateLedgerCommands(
  commands,
  fixture.definition,
  { state, mapFacts },
);

const expectRejection = (out, pattern) => {
  assert.equal(out.commands.length, 0, `expected rejection, got ${JSON.stringify(out.commands)}`);
  assert.equal(out.rejected.length, 1);
  assert.match(out.rejected[0].reason, pattern);
};

const siteEvents = (events) => events.filter((event) => String(event.code).startsWith("site_"));
const bottleneckCodes = (state, polity) => state.polities[polity].bottlenecks.map((entry) => entry.code);

// ---------------------------------------------------------------------------
// 1. Occupation: buildings stop operating; office GDP/housing, factory pool,
//    power and welfare all exclude occupied buildings; liberation restores.
// ---------------------------------------------------------------------------

const occupationFixture = () => build({
  modern: { captureDestructionChance: 0 },
  instances: [
    { id: "ali-office-safe", type: "office", region: "reg-ali-1", capacity: 1, owner: "Aland", label: "Safe Office" },
    { id: "ali-office-occ", type: "office", region: "reg-ali-2", capacity: 1, owner: "Aland", label: "Occupied Office" },
    { id: "ali-factory-safe", type: "factory", region: "reg-ali-1", capacity: 10, owner: "Aland", label: "Safe Factory" },
    { id: "ali-factory-occ", type: "factory", region: "reg-ali-2", capacity: 5, owner: "Aland", label: "Occupied Factory" },
    { id: "ali-power-safe", type: "power", region: "reg-ali-1", capacity: 1, owner: "Aland", label: "Safe Grid" },
    { id: "ali-power-occ", type: "power", region: "reg-ali-2", capacity: 1, owner: "Aland", label: "Occupied Grid" },
    { id: "ali-welfare-occ", type: "welfare", region: "reg-ali-2", capacity: 1, owner: "Aland", label: "Occupied Welfare" },
    { id: "ali-mine", type: "metal_mine", region: "reg-ali-1", capacity: 1, reserve: 300000, label: "Frontier Mine" },
  ],
});

test("occupation stops occupied buildings; office GDP/housing, factory pool, power, welfare and labour exclude them; liberation restores", () => {
  const fixture = occupationFixture();
  // Tick 1: everything is Aland's and runs.
  const first = run(fixture, 1);
  const aland1 = first.state.polities.Aland;
  const modern1 = first.state.modern.polities.Aland;
  assert.equal(modern1.officeWorkers, 99000, "workforce 100,000 minus 1,000 cost-centre workers");
  assert.equal(modern1.welfare.housingCapacity, 100000, "two offices x 50,000 housed");
  assert.equal(modern1.gdpMonthly, 165000000, "99,000 office workers x 20,000 / 12");
  assert.equal(modern1.factory.capacityIC, 15, "10 + 5 IC/day factories (none occupied yet)");
  assert.equal(modern1.welfare.coveredPeople, 250000);
  assert.equal(first.state.tokens["ali-power-safe"].flows.output + first.state.tokens["ali-power-occ"].flows.output, 2000);
  assert.equal(first.state.tokens["ali-office-occ"].flows.capacityUsed, 1);
  assert.equal(first.state.tokens["ali-office-occ"].occupiedBy, undefined, "no occupation on tick 1");
  assert.deepEqual(first.events, []);

  // Tick 2: Borland occupies reg-ali-2 (sovereignty stays Aland). A line asks
  // for 12 IC/day: only the safe 10 IC/day factory is in the pool.
  const second = run(fixture, 2, {
    facts: OCCUPIED_ALI_2,
    commands: [{ type: "setLine", polity: "Aland", product: "widget", ic: 12 }],
  });
  const occupiedIds = ["ali-office-occ", "ali-factory-occ", "ali-power-occ", "ali-welfare-occ"];
  for (const tokenId of occupiedIds) {
    const token = second.state.tokens[tokenId];
    assert.equal(token.owner, "Aland", `${tokenId} stays owned by the legal sovereign`);
    assert.equal(token.occupiedBy, "Borland", `${tokenId} is held by the occupier`);
    assert.equal(token.flows.capacityUsed, 0, `${tokenId} operates no capacity`);
    assert.equal(token.flows.output, 0, `${tokenId} produces nothing`);
    assert.equal(token.flows.laborUsed, 0, `${tokenId} employs nobody`);
    for (const amount of Object.values(token.flows.inputs)) assert.equal(amount, 0, `${tokenId} consumes no inputs`);
  }
  // Safe buildings still run.
  assert.equal(second.state.tokens["ali-office-safe"].flows.capacityUsed, 1);
  assert.equal(second.state.tokens["ali-factory-safe"].flows.capacityUsed, 10);
  assert.equal(second.state.tokens["ali-power-safe"].flows.output, 1000, "only the safe grid produces");
  assert.equal(second.state.tokens["ali-mine"].flows.output, 5000, "sources follow the controller and keep producing");

  const modern2 = second.state.modern.polities.Aland;
  // Office GDP/housing halve: the occupied office no longer houses or employs.
  assert.equal(modern2.welfare.housingCapacity, 50000, "only the safe office houses people");
  assert.equal(modern2.officeWorkers, 50000, "office workers capped by the surviving office capacity");
  assert.equal(modern2.gdpMonthly, 83333333.33, "50,000 x 20,000 / 12");
  const aland2 = second.state.polities.Aland;
  assert.equal(aland2.flows.labor.used, 850, "safe power 150 + mine 200 + factory pool 500");
  assert.equal(modern2.costCentreWorkers, 850);
  assert.equal(modern2.welfare.coverage, 0, "the occupied welfare site covers nobody");
  assert.equal(modern2.welfare.coveredPeople, 0);
  assert.equal(modern2.welfare.growthRate, 0.0005, "growth falls back to the base rate");
  assert.equal(aland2.flows.output.electricity, 1000, "the occupied power plant produces no electricity");
  // Factory pool excludes the occupied factory: capacity 10, not 15.
  assert.equal(modern2.factory.capacityIC, 10);
  assert.equal(modern2.factory.allocatedIC, 12, "the line's request is recorded before scaling");
  assert.equal(modern2.factory.usedIC, 10);
  assert.equal(modern2.factory.workers, 500);
  assert.deepEqual(second.events.map((event) => event.code), ["factory_capacity"]);
  assert.equal(second.events[0].amount, 2, "12 requested - 10 live capacity");
  assert.equal(second.events[0].title, "Ledger factory limit");
  assert.deepEqual(siteEvents(second.events), [], "occupation alone is not a capture event");
  assert.equal(second.state.tokens["ali-office-occ"].flows.laborUsed, 0);
  assert.equal(second.state.tokens["ali-welfare-occ"].flows.output, 0);

  // Projection: occupied rows, status, occupier, and live factory capacity.
  const projection = projectLedger({ definition: fixture.definition, state: second.state, mode: "constrained", player: "Aland" });
  const alandRow = projection.polities.find((polity) => polity.polity === "Aland");
  const occupiedRow = alandRow.tokens.find((token) => token.id === "ali-office-occ");
  assert.equal(occupiedRow.occupied, true);
  assert.equal(occupiedRow.occupiedBy, "Borland");
  assert.equal(occupiedRow.status, "occupied");
  assert.equal(occupiedRow.capacityUsed, 0);
  const safeRow = alandRow.tokens.find((token) => token.id === "ali-office-safe");
  assert.equal(safeRow.occupied, false);
  assert.equal(safeRow.occupiedBy, "");
  assert.equal(safeRow.status, "active");
  assert.equal(alandRow.modern.factory.capacityIC, 10, "live factory capacity excludes occupied factories");
  assert.equal(alandRow.modern.factory.productionAllocatedIC, 12);
  assert.equal(alandRow.modern.factory.spareIC, 0, "capacity - production - construction, floored at 0");
  const brief = buildLedgerBrief({ definition: fixture.definition, state: second.state, mode: "constrained", player: "Aland" });
  assert.match(brief, /Occupied sites: 4 under foreign occupation, idle/);
  assert.match(brief, /Occupied Office \(held by Borland\)/);

  // Tick 3: still occupied under the same occupier — no re-roll, still idle, no
  // site events. (Chance is 0 here; the re-roll rule is exercised separately.)
  const third = run(fixture, 3, { state: second.state, facts: OCCUPIED_ALI_2 });
  for (const tokenId of occupiedIds) {
    assert.equal(third.state.tokens[tokenId].occupiedBy, "Borland");
    assert.equal(third.state.tokens[tokenId].flows.capacityUsed, 0);
  }
  assert.deepEqual(siteEvents(third.events), []);
  assert.equal(third.state.tokens["ali-office-occ"].owner, "Aland");

  // Tick 4: liberation (controller back to Aland) clears occupation and restores
  // every flow, housing, GDP, power and welfare. Cancel the line first.
  const fourth = run(fixture, 4, {
    state: third.state,
    facts: FACTS,
    commands: [{ type: "cancelLine", polity: "Aland", id: "line-widget-1" }],
  });
  for (const tokenId of occupiedIds) {
    assert.equal(Object.prototype.hasOwnProperty.call(fourth.state.tokens[tokenId], "occupiedBy"), false, `${tokenId} occupation cleared`);
  }
  const modern4 = fourth.state.modern.polities.Aland;
  assert.equal(modern4.welfare.housingCapacity, 100000);
  assert.equal(modern4.officeWorkers, 99000);
  assert.equal(modern4.gdpMonthly, 165000000);
  assert.equal(modern4.factory.capacityIC, 15);
  assert.equal(modern4.welfare.coveredPeople, 250000);
  assert.equal(fourth.state.tokens["ali-power-occ"].flows.output, 1000);
  assert.equal(fourth.state.tokens["ali-office-occ"].flows.capacityUsed, 1);
  assert.equal(fourth.state.tokens["ali-welfare-occ"].flows.capacityUsed, 1);
  assert.equal(fourth.state.polities.Aland.flows.labor.used, 1000);
  assert.deepEqual(fourth.events, []);
});

// ---------------------------------------------------------------------------
// 2. Capture, third-party controller, explicit sources and liberation
// ---------------------------------------------------------------------------

const captureFixture = (chance = 0) => build({
  modern: { captureDestructionChance: chance },
  instances: [
    { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1, owner: "Aland", label: "Aland Grid" },
    { id: "bor-power", type: "power", region: "reg-bor-1", capacity: 1, owner: "Borland", label: "Borland Grid" },
    { id: "ali-office", type: "office", region: "reg-ali-2", capacity: 1, owner: "Aland", label: "Coral Office" },
    { id: "ali-factory", type: "factory", region: "reg-ali-2", capacity: 10, owner: "Aland", label: "Coral Works" },
    { id: "ali-mine-explicit", type: "metal_mine", region: "reg-ali-2", capacity: 1, reserve: 300000, owner: "Aland", label: "Explicit Mine" },
    { id: "ali-mine-follow", type: "metal_mine", region: "reg-ali-2", capacity: 1, reserve: 300000, label: "Land Mine" },
  ],
});

test("a legal transfer captures explicit buildings with the region: ownership moves, the new owner runs them, explicit sources stay put", () => {
  const fixture = captureFixture();
  const first = run(fixture, 1);
  assert.deepEqual(siteEvents(first.events), []);
  assert.equal(first.state.tokens["ali-office"].owner, "Aland");
  assert.equal(first.state.tokens["ali-mine-explicit"].owner, "Aland");

  // Tick 2: plain ownership change reg-ali-2 -> Borland (legal transfer).
  const second = run(fixture, 2, {
    state: first.state,
    facts: TRANSFERRED_ALI_2,
    commands: [{ type: "setLine", polity: "Borland", product: "widget", ic: 10 }],
  });
  const tickDate = dateAt(2);
  assert.deepEqual(second.events, [
    {
      id: `engine-econ-${compactDate(tickDate)}-01`,
      date: tickDate,
      round: null,
      source: "economy",
      kind: "engine",
      category: "economy",
      title: "Site captured",
      description: "Borland: Coral Works captured in reg-ali-2 from Aland.",
      polity: "Borland",
      code: "site_captured",
      token: "ali-factory",
      region: "reg-ali-2",
    },
    {
      id: `engine-econ-${compactDate(tickDate)}-02`,
      date: tickDate,
      round: null,
      source: "economy",
      kind: "engine",
      category: "economy",
      title: "Site captured",
      description: "Borland: Coral Office captured in reg-ali-2 from Aland.",
      polity: "Borland",
      code: "site_captured",
      token: "ali-office",
      region: "reg-ali-2",
    },
  ]);
  assert.deepEqual(second.report.events, second.events);

  // Captured buildings pass to Borland and operate for it this tick.
  const office = second.state.tokens["ali-office"];
  const factory = second.state.tokens["ali-factory"];
  assert.equal(office.owner, "Borland");
  assert.equal(office.explicitOwner, true);
  assert.equal(Object.prototype.hasOwnProperty.call(office, "occupiedBy"), false, "controller is the new sovereign, so not occupied");
  assert.equal(factory.owner, "Borland");
  assert.equal(factory.flows.capacityUsed, 10, "the captured factory supplies Borland's pool");
  const borlandModern = second.state.modern.polities.Borland;
  assert.equal(borlandModern.factory.capacityIC, 10);
  assert.equal(borlandModern.factory.usedIC, 10);
  assert.equal(borlandModern.factory.workers, 500);
  assert.equal(borlandModern.officeWorkers, 50000);
  assert.equal(borlandModern.gdpMonthly, 83333333.33);
  assert.equal(second.state.modern.lines["line-widget-1"].last.outputUnits, 1);
  assert.equal(second.state.modern.lines["line-widget-1"].progressICDays, 50);
  assert.equal(borlandModern.welfare.coveredPeople, 0);
  const alandModern = second.state.modern.polities.Aland;
  assert.equal(alandModern.factory.capacityIC, 0, "Aland no longer owns the factory");
  assert.equal(alandModern.officeWorkers, 0);
  assert.equal(alandModern.gdpMonthly, 0);

  // Sources follow the controller unless explicitly owned: the explicit mine
  // stays Aland's and keeps producing for Aland; the land-following mine goes
  // to Borland. Neither source is ever occupied.
  const explicitMine = second.state.tokens["ali-mine-explicit"];
  const followMine = second.state.tokens["ali-mine-follow"];
  assert.equal(explicitMine.owner, "Aland");
  assert.equal(explicitMine.explicitOwner, true);
  assert.equal(Object.prototype.hasOwnProperty.call(explicitMine, "occupiedBy"), false);
  assert.equal(explicitMine.flows.output, 5000, "explicit source runs for Aland");
  assert.equal(second.state.polities.Aland.flows.output.metals, 5000);
  assert.equal(followMine.owner, "Borland");
  assert.equal(followMine.explicitOwner, false);
  assert.equal(Object.prototype.hasOwnProperty.call(followMine, "occupiedBy"), false);
  assert.equal(followMine.flows.output, 5000, "land-following source runs for Borland");
  assert.equal(second.state.polities.Borland.flows.output.metals, 5000);

  // Tick 3: ownership stays captured; explicitOwner survives normalization.
  const third = run(fixture, 3, { state: second.state, facts: TRANSFERRED_ALI_2 });
  assert.deepEqual(siteEvents(third.events), [], "a capture is reported once, not every tick");
  assert.equal(third.state.tokens["ali-office"].owner, "Borland");
  assert.equal(third.state.tokens["ali-office"].explicitOwner, true);
  assert.equal(third.state.tokens["ali-factory"].owner, "Borland");
});

test("a legal cession whose controller is still the old owner passes title to the sovereign and stays occupied by the old owner until they give up control", () => {
  const fixture = captureFixture();
  const first = run(fixture, 1);
  // Tick 2: Aland still controls reg-ali-2, but sovereignty has passed to Borland.
  const second = run(fixture, 2, { state: first.state, facts: CEDED_ALI_2 });
  const office = second.state.tokens["ali-office"];
  const factory = second.state.tokens["ali-factory"];
  for (const token of [office, factory]) {
    assert.equal(token.owner, "Borland", "title passes to the new sovereign");
    assert.equal(token.explicitOwner, true);
    assert.equal(token.occupiedBy, "Aland", "the old owner's controller keeps it occupied");
    assert.equal(token.flows.capacityUsed, 0, "occupied buildings stay idle");
    assert.equal(token.flows.output, 0);
    assert.equal(token.flows.laborUsed, 0);
  }
  assert.deepEqual(siteEvents(second.events).map((event) => [event.code, event.token, event.polity]), [
    ["site_captured", "ali-factory", "Borland"],
    ["site_captured", "ali-office", "Borland"],
  ]);
  assert.equal(siteEvents(second.events)[0].description, "Borland: Coral Works captured in reg-ali-2 from Aland.");
  assert.equal(second.state.modern.polities.Borland.factory.capacityIC, 0, "occupied factory is not in Borland's live pool");
  assert.equal(second.state.modern.polities.Aland.factory.capacityIC, 0, "Aland no longer owns it");

  const projection = projectLedger({ definition: fixture.definition, state: second.state, mode: "constrained", player: "Borland" });
  const borlandRow = projection.polities.find((polity) => polity.polity === "Borland");
  const officeRow = borlandRow.tokens.find((token) => token.id === "ali-office");
  assert.equal(officeRow.owner, "Borland");
  assert.equal(officeRow.occupied, true);
  assert.equal(officeRow.occupiedBy, "Aland");
  assert.equal(officeRow.status, "occupied");
  const alandRow = projection.polities.find((polity) => polity.polity === "Aland");
  assert.equal(alandRow.tokens.some((token) => token.id === "ali-office"), false, "Aland's site list no longer shows the ceded site");

  // Tick 3: Borland takes control too — the occupation clears, no new capture
  // event, and the buildings run for Borland.
  const third = run(fixture, 3, { state: second.state, facts: TRANSFERRED_ALI_2 });
  assert.deepEqual(siteEvents(third.events), [], "no second capture event on liberation/annexation");
  assert.equal(Object.prototype.hasOwnProperty.call(third.state.tokens["ali-office"], "occupiedBy"), false);
  assert.equal(third.state.tokens["ali-office"].flows.capacityUsed, 1);
  assert.equal(third.state.tokens["ali-factory"].flows.capacity, 10, "the factory is free to operate again");
  assert.equal(third.state.modern.polities.Borland.factory.capacityIC, 10);
  assert.equal(third.state.modern.polities.Borland.officeWorkers, 50000);
  assert.equal(third.state.modern.polities.Borland.gdpMonthly, 83333333.33);
});

test("rule 2 with a third-party controller captures to the sovereign and stays occupied by the third party without a second roll", () => {
  const fixture = captureFixture();
  const first = run(fixture, 1);
  const second = run(fixture, 2, { state: first.state, facts: THIRD_PARTY_ALI_2 });
  const office = second.state.tokens["ali-office"];
  assert.equal(office.owner, "Borland", "sovereignty moved to Borland");
  assert.equal(office.explicitOwner, true);
  assert.equal(office.occupiedBy, "Cisland", "Cisland still controls the region");
  assert.equal(office.flows.capacityUsed, 0);
  const captured = siteEvents(second.events);
  assert.deepEqual(captured.map((event) => [event.code, event.token, event.polity, event.description]), [
    ["site_captured", "ali-factory", "Borland", "Borland: Coral Works captured in reg-ali-2 from Aland."],
    ["site_captured", "ali-office", "Borland", "Borland: Coral Office captured in reg-ali-2 from Aland."],
  ]);
  assert.deepEqual(second.state.modern.polities.Borland.factory.capacityIC, 0);
  assert.equal(second.state.tokens["ali-mine-explicit"].owner, "Aland", "explicit source untouched by capture");
});

// ---------------------------------------------------------------------------
// 3. Deterministic capture destruction: hash, chance 0/1, occupation roll,
//    no re-roll for the same occupier, new occupier rolls again.
// ---------------------------------------------------------------------------

test("captureDestructionRoll is a deterministic [0,1) hash of tokenId|tickDate|controller", () => {
  const roll = captureDestructionRoll("ali-office", "2030-01-31", "Borland");
  assert.ok(roll >= 0 && roll < 1);
  assert.equal(captureDestructionRoll("ali-office", "2030-01-31", "Borland"), roll, "same inputs, same roll");
  assert.notEqual(captureDestructionRoll("ali-factory", "2030-01-31", "Borland"), roll, "tokenId changes the roll");
  assert.notEqual(captureDestructionRoll("ali-office", "2030-02-28", "Borland"), roll, "tickDate changes the roll");
  assert.notEqual(captureDestructionRoll("ali-office", "2030-01-31", "Cisland"), roll, "controller changes the roll");
  assert.equal(captureDestructionRoll("ali-office", "2030-01-31", "Borland"), captureDestructionRoll("ali-office", "2030-01-31", "Borland"));
});

test("chance 1 destroys a building on capture or new occupation, removes the token, reports site_destroyed, and the removal survives round-trip", () => {
  // Chance 1 + legal transfer: destroyed while being captured.
  const captureFixtureOne = captureFixture(1);
  const first = run(captureFixtureOne, 1);
  const second = run(captureFixtureOne, 2, { state: first.state, facts: TRANSFERRED_ALI_2 });
  assert.equal(second.state.tokens["ali-office"], undefined, "destroyed office is removed from state");
  assert.equal(second.state.tokens["ali-factory"], undefined, "destroyed factory is removed from state");
  assert.equal(siteEvents(second.events).every((event) => event.code === "site_destroyed"), true);
  assert.deepEqual(siteEvents(second.events).map((event) => [event.token, event.polity, event.title, event.description]), [
    ["ali-factory", "Aland", "Site destroyed", "Aland: Coral Works destroyed in reg-ali-2."],
    ["ali-office", "Aland", "Site destroyed", "Aland: Coral Office destroyed in reg-ali-2."],
  ]);
  assert.equal(second.state.modern.polities.Borland.factory.capacityIC, 0, "nothing was captured");
  // Both were definition instances: the removal still survives JSON + normalize.
  const roundTripped = normalizeEconomyState(JSON.parse(JSON.stringify(second.state)), captureFixtureOne.definition);
  assert.equal(roundTripped.tokens["ali-office"], undefined, "a destroyed instance token is not re-seeded");
  assert.equal(roundTripped.tokens["ali-factory"], undefined);
  // Ticking again neither resurrects nor re-reports them.
  const third = run(captureFixtureOne, 3, { state: second.state, facts: TRANSFERRED_ALI_2 });
  assert.equal(third.state.tokens["ali-office"], undefined);
  assert.deepEqual(siteEvents(third.events), []);
  // The source tokens survive (sources are never destroyed with a building).
  assert.ok(third.state.tokens["ali-mine-explicit"]);
  assert.ok(third.state.tokens["ali-mine-follow"]);

  // Chance 1 + new occupation: the building is destroyed as the occupier moves in.
  const occFixture = build({
    modern: { captureDestructionChance: 1 },
    instances: [
      { id: "ali-office", type: "office", region: "reg-ali-2", capacity: 1, owner: "Aland", label: "Coral Office" },
    ],
    polities: [aland(), borland()],
  });
  const occFirst = run(occFixture, 1);
  assert.ok(occFirst.state.tokens["ali-office"]);
  const occSecond = run(occFixture, 2, { state: occFirst.state, facts: OCCUPIED_ALI_2 });
  assert.equal(occSecond.state.tokens["ali-office"], undefined, "chance 1 destroys on a new occupation");
  assert.deepEqual(siteEvents(occSecond.events).map((event) => [event.code, event.token, event.description]), [
    ["site_destroyed", "ali-office", "Aland: Coral Office destroyed in reg-ali-2."],
  ]);
  const afterRoundTrip = normalizeEconomyState(JSON.parse(JSON.stringify(occSecond.state)), occFixture.definition);
  assert.equal(afterRoundTrip.tokens["ali-office"], undefined);
});

test("chance 0 never destroys: capture transfers title and reports site_captured only", () => {
  const fixture = build({
    modern: { captureDestructionChance: 0 },
    instances: [
      { id: "ali-office", type: "office", region: "reg-ali-2", capacity: 1, owner: "Aland", label: "Coral Office" },
    ],
    polities: [aland(), borland()],
  });
  const first = run(fixture, 1);
  const second = run(fixture, 2, { state: first.state, facts: TRANSFERRED_ALI_2 });
  assert.equal(second.state.tokens["ali-office"].owner, "Borland");
  assert.deepEqual(siteEvents(second.events).map((event) => event.code), ["site_captured"]);
});

test("the same occupier is not rolled again on later ticks; a new occupier rolls again", () => {
  // Choose a fixed chance and tick dates from the exported hash so the roll
  // outcome is fully deterministic and independent of iteration order.
  const tokenId = "ali-office";
  const pickDate = (controller, start, predicate) => {
    for (let tick = start; tick < 400; tick += 1) {
      const date = dateAt(tick);
      if (predicate(captureDestructionRoll(tokenId, date, controller))) return date;
    }
    throw new Error(`no tick date found for ${controller}`);
  };
  const surviveDate = pickDate("Borland", 2, (roll) => roll >= 0.5);
  const wouldDieDate = pickDate("Borland", 3, (roll) => roll < 0.5);
  const newOccupierDate = pickDate("Cisland", 3, (roll) => roll < 0.5);
  assert.notEqual(surviveDate, wouldDieDate);

  const fixture = build({
    modern: { captureDestructionChance: 0.5 },
    instances: [
      { id: tokenId, type: "office", region: "reg-ali-2", capacity: 1, owner: "Aland", label: "Coral Office" },
    ],
    polities: [aland(), borland(), cisland()],
  });
  const first = run(fixture, 1);

  // Tick 2 (first occupation by Borland): roll >= 0.5 -> survives.
  const second = run(fixture, 2, { state: first.state, facts: OCCUPIED_ALI_2, date: surviveDate });
  assert.ok(second.state.tokens[tokenId], "survives the first occupation roll");
  assert.equal(second.state.tokens[tokenId].occupiedBy, "Borland");
  assert.deepEqual(siteEvents(second.events), []);

  // Tick 3 (same occupier, a date whose roll would destroy): the building is
  // NOT rolled again while the occupier is unchanged.
  const third = run(fixture, 3, { state: second.state, facts: OCCUPIED_ALI_2, date: wouldDieDate });
  assert.ok(third.state.tokens[tokenId], "same occupier does not re-roll");
  assert.equal(third.state.tokens[tokenId].occupiedBy, "Borland");
  assert.deepEqual(siteEvents(third.events), []);

  // Tick 4 (new occupier Cisland, a date whose roll is below the chance): the
  // building is exposed to destruction once more and destroyed.
  const fourth = run(fixture, 4, { state: third.state, facts: OCCUPIED_BY_CISLAND, date: newOccupierDate });
  assert.equal(fourth.state.tokens[tokenId], undefined, "a new occupier rolls again");
  assert.deepEqual(siteEvents(fourth.events).map((event) => [event.code, event.token, event.description]), [
    ["site_destroyed", tokenId, "Aland: Coral Office destroyed in reg-ali-2."],
  ]);
});

// ---------------------------------------------------------------------------
// 4. Construction under occupation: pause (no IC, no progress) and loss
// ---------------------------------------------------------------------------

test("expand/retool projects pause with no factory IC and no progress while the target is occupied, and resume on liberation; a foreign target loses the project", () => {
  const fixture = build({
    modern: { captureDestructionChance: 0 },
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10, owner: "Aland", label: "Works" },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1, owner: "Aland", label: "Grid" },
      { id: "bor-power", type: "power", region: "reg-bor-1", capacity: 1, owner: "Borland", label: "Borland Grid" },
      { id: "ali-mine", type: "metal_mine", region: "reg-ali-1", capacity: 2, reserve: 123456, owner: "Aland", label: "Old Mine" },
      { id: "ali-office", type: "office", region: "reg-ali-2", capacity: 2, owner: "Aland", label: "Capital" },
    ],
  });
  // Tick 1: an expansion (source, never occupied) and a retool of the office
  // share the 10 IC/day pool (20 requested -> 5 IC/day each).
  const first = run(fixture, 1, {
    commands: [
      { type: "orderExpansion", polity: "Aland", tokenId: "ali-mine", capacity: 100, ic: 10 },
      { type: "orderRetool", polity: "Aland", tokenId: "ali-office", tokenType: "factory", capacity: 2, ic: 10 },
    ],
  });
  let expand = first.state.modern.constructions["expand-ali-mine-1"];
  let retool = first.state.modern.constructions["retool-ali-office-1"];
  assert.equal(expand.progressICDays, 75, "5 IC/day x 0.5 x 30");
  assert.equal(retool.progressICDays, 75);
  assert.equal(expand.efficiency, 0.58);
  assert.equal(retool.efficiency, 0.58);
  assert.equal(Object.prototype.hasOwnProperty.call(expand, "occupied"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(retool, "occupied"), false);
  assert.equal(first.state.tokens["ali-office"].flows.capacityUsed, 2, "the office still runs before occupation");

  // Tick 2: reg-ali-2 is occupied by Borland; the office is held but still
  // owned by Aland. The retool pauses and requests no IC, so the expansion gets
  // the whole 10 IC/day pool and the factory pool is not over-allocated.
  const second = run(fixture, 2, { state: first.state, facts: OCCUPIED_ALI_2 });
  expand = second.state.modern.constructions["expand-ali-mine-1"];
  retool = second.state.modern.constructions["retool-ali-office-1"];
  assert.equal(retool.progressICDays, 75, "paused project makes no progress");
  assert.equal(retool.efficiency, 0.58, "efficiency holds while occupied");
  assert.equal(retool.status, "paused");
  assert.equal(retool.occupied, true);
  assert.deepEqual(retool.last, { workICDays: 0, inputs: { metals: 0, parts: 0 }, workers: 0, payroll: 0 });
  assert.equal(expand.progressICDays, 249, "75 + 10 x 0.58 x 30 (full pool, no paused request)");
  assert.equal(expand.efficiency, 0.66);
  assert.equal(expand.status, "active");
  assert.equal(second.state.modern.polities.Aland.factory.allocatedIC, 10, "only the active project requested IC");
  assert.equal(second.state.modern.polities.Aland.factory.capacityIC, 10);
  assert.equal(second.state.modern.polities.Aland.factory.usedIC, 10);
  assert.equal(second.state.tokens["ali-office"].owner, "Aland");
  assert.equal(second.state.tokens["ali-office"].occupiedBy, "Borland");
  assert.equal(second.state.tokens["ali-office"].flows.capacityUsed, 0);
  assert.deepEqual(second.events, [], "no factory_capacity bottleneck: the paused project asked for nothing");

  // Projection marks the paused construction and the occupied target; spareIC
  // is capacity - production - active construction (the paused occupied project
  // asks for no IC, so it does not reserve the pool).
  const projection = projectLedger({ definition: fixture.definition, state: second.state, mode: "constrained", player: "Aland" });
  const alandRow = projection.polities.find((polity) => polity.polity === "Aland");
  const retoolRow = alandRow.modern.constructions.find((row) => row.id === "retool-ali-office-1");
  const expandRow = alandRow.modern.constructions.find((row) => row.id === "expand-ali-mine-1");
  assert.equal(retoolRow.occupied, true);
  assert.equal(retoolRow.status, "paused");
  assert.equal(retoolRow.progressICDays, 75);
  assert.equal(expandRow.occupied, false);
  assert.equal(expandRow.status, "active");
  const officeRow = alandRow.tokens.find((token) => token.id === "ali-office");
  assert.equal(officeRow.occupied, true);
  assert.equal(officeRow.occupiedBy, "Borland");
  assert.equal(officeRow.status, "occupied");
  assert.equal(alandRow.modern.factory.capacityIC, 10);
  assert.equal(alandRow.modern.factory.productionAllocatedIC, 0);
  assert.equal(alandRow.modern.factory.constructionAllocatedIC, 10, "only the active project requests the pool");
  assert.equal(alandRow.modern.factory.spareIC, 0, "capacity 10 - production 0 - active construction 10");

  // State round-trip keeps occupiedBy on the token and occupied on the project.
  const roundTripped = normalizeEconomyState(JSON.parse(JSON.stringify(second.state)), fixture.definition);
  assert.equal(roundTripped.tokens["ali-office"].occupiedBy, "Borland");
  assert.equal(roundTripped.modern.constructions["retool-ali-office-1"].occupied, true);
  assert.equal(roundTripped.modern.constructions["expand-ali-mine-1"].occupied, undefined);

  // Tick 3: liberation. Both projects run again; the office resumes.
  const third = run(fixture, 3, { state: second.state, facts: FACTS });
  expand = third.state.modern.constructions["expand-ali-mine-1"];
  retool = third.state.modern.constructions["retool-ali-office-1"];
  assert.equal(Object.prototype.hasOwnProperty.call(third.state.tokens["ali-office"], "occupiedBy"), false);
  assert.equal(third.state.tokens["ali-office"].flows.capacityUsed, 2);
  assert.equal(retool.status, "active");
  assert.equal(Object.prototype.hasOwnProperty.call(retool, "occupied"), false, "occupied flag clears when the project resumes");
  assert.equal(retool.progressICDays, 162, "75 + 5 x 0.58 x 30");
  assert.equal(retool.efficiency, 0.66);
  assert.equal(expand.progressICDays, 348, "249 + 5 x 0.66 x 30");
  assert.equal(expand.efficiency, 0.74);
  assert.deepEqual(third.events.map((event) => event.code), ["factory_capacity"]);
  assert.equal(third.events[0].amount, 10, "20 requested - 10 capacity once the retool is active again");

  // Tick 4: legal transfer of reg-ali-2 to Borland (controller also moves).
  // The ceded office is captured to Borland; the retool targeting it is lost
  // through construction_lost, while the source expansion keeps working.
  const fourth = run(fixture, 4, { state: third.state, facts: TRANSFERRED_ALI_2 });
  assert.equal(fourth.state.modern.constructions["retool-ali-office-1"], undefined, "the retool is dropped");
  assert.ok(fourth.state.tokens["ali-office"], "the captured office still exists under Borland");
  assert.equal(fourth.state.tokens["ali-office"].owner, "Borland");
  assert.equal(Object.prototype.hasOwnProperty.call(fourth.state.tokens["ali-office"], "occupiedBy"), false);
  expand = fourth.state.modern.constructions["expand-ali-mine-1"];
  assert.equal(expand.progressICDays, 570, "348 + 10 x 0.74 x 30");
  assert.equal(expand.efficiency, 0.82);
  assert.deepEqual(
    fourth.events.map((event) => [event.code, event.title, event.polity]),
    [
      ["construction_lost", "Ledger construction lost", "Aland"],
      ["site_captured", "Site captured", "Borland"],
    ],
  );
  assert.equal(fourth.events[0].construction, "retool-ali-office-1");
  assert.match(fourth.events[0].description, /construction retool-ali-office-1 lost its target site ali-office, which is no longer owned by Aland/);
  assert.equal(fourth.events[1].token, "ali-office");
  assert.equal(fourth.events[1].description, "Borland: Capital captured in reg-ali-2 from Aland.");
});

test("build projects pause while their region is held by someone else and are lost when the region's sovereignty leaves the polity", () => {
  const fixture = build({
    modern: { captureDestructionChance: 0 },
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10, owner: "Aland", label: "Works" },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1, owner: "Aland", label: "Grid" },
    ],
  });
  // Tick 1: start a factory in reg-ali-2 (controlled by Aland, so allowed).
  const first = run(fixture, 1, {
    commands: [{
      type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-ali-2",
      capacity: 1, ic: 10, id: "build-site", tokenId: "site-factory-1", label: "New Works",
    }],
  });
  // Target = 1000 IC-days; tick-1 potential = 10 x 0.5 x 30 = 150.
  let project = first.state.modern.constructions["build-site"];
  assert.equal(project.progressICDays, 150);
  assert.equal(project.efficiency, 0.58);
  assert.equal(project.status, "active");
  assert.equal(Object.prototype.hasOwnProperty.call(project, "occupied"), false);
  assert.equal(first.state.tokens["site-factory-1"], undefined);
  assert.deepEqual(first.events, []);

  // Tick 2: Borland occupies reg-ali-2 but sovereignty remains Aland's. The
  // build pauses: no IC requested, no progress, marked occupied.
  const second = run(fixture, 2, { state: first.state, facts: OCCUPIED_ALI_2 });
  project = second.state.modern.constructions["build-site"];
  assert.equal(project.progressICDays, 150, "paused build makes no progress");
  assert.equal(project.efficiency, 0.58);
  assert.equal(project.status, "paused");
  assert.equal(project.occupied, true);
  assert.deepEqual(project.last, { workICDays: 0, inputs: { metals: 0, parts: 0 }, workers: 0, payroll: 0 });
  assert.equal(second.state.modern.polities.Aland.factory.allocatedIC, 0, "no IC requested while paused");
  assert.equal(second.state.modern.polities.Aland.factory.capacityIC, 10);
  assert.equal(second.state.tokens["site-factory-1"], undefined);
  assert.deepEqual(second.events, [], "no bottleneck and no completion while paused");
  const projected = projectLedger({ definition: fixture.definition, state: second.state, mode: "constrained", player: "Aland" });
  const alandRow = projected.polities.find((polity) => polity.polity === "Aland");
  assert.equal(alandRow.modern.constructions.find((row) => row.id === "build-site").occupied, true);
  const roundTripped = normalizeEconomyState(JSON.parse(JSON.stringify(second.state)), fixture.definition);
  assert.equal(roundTripped.modern.constructions["build-site"].occupied, true);

  // Tick 3: sovereignty of reg-ali-2 leaves Aland (ceded to Borland) even
  // though Aland still controls it: the build project is lost with
  // construction_lost and creates nothing.
  const third = run(fixture, 3, { state: second.state, facts: CEDED_ALI_2 });
  assert.deepEqual(third.state.modern.constructions, {}, "the lost build project is removed");
  assert.equal(third.state.tokens["site-factory-1"], undefined, "the lost build creates no token");
  assert.equal(third.state.modern.polities.Aland.factory.capacityIC, 10, "the existing factory is untouched");
  assert.equal(third.state.polities.Aland.stocks.metals, second.state.polities.Aland.stocks.metals, "no materials consumed on the losing tick");
  const lostEvents = third.events.filter((event) => event.code === "construction_lost");
  assert.equal(lostEvents.length, 1);
  assert.equal(lostEvents[0].title, "Ledger construction lost");
  assert.equal(lostEvents[0].polity, "Aland");
  assert.equal(lostEvents[0].construction, "build-site");
  assert.match(lostEvents[0].description, /construction build-site lost its site in reg-ali-2, whose sovereignty is no longer Aland/);
  assert.equal(third.events.some((event) => event.code === "construction_complete"), false);
  assert.equal(third.state.polities.Aland.bottlenecks.some((entry) => entry.code === "construction_lost" && entry.construction === "build-site"), true);

  // Tick 4: the loss is not reported again and nothing is rebuilt.
  const fourth = run(fixture, 4, { state: third.state, facts: FACTS });
  assert.deepEqual(fourth.state.modern.constructions, {});
  assert.equal(fourth.state.tokens["site-factory-1"], undefined);
  assert.deepEqual(siteEvents(fourth.events), []);
  assert.equal(fourth.events.some((event) => event.code === "construction_lost"), false);
});

// ---------------------------------------------------------------------------
// 5. Player demolition: validation, receipts, apply, event, no refund, durability
// ---------------------------------------------------------------------------

const demolitionFixture = (options = {}) => build({
  modern: { captureDestructionChance: 0 },
  instances: [
    { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10, owner: "Aland", label: "Works" },
    { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1, owner: "Aland", label: "Grid" },
    { id: "bor-power", type: "power", region: "reg-bor-1", capacity: 1, owner: "Borland", label: "Borland Grid" },
    { id: "ali-office", type: "office", region: "reg-ali-2", capacity: 1, owner: "Aland", label: "Capital Office" },
    { id: "ali-mine", type: "metal_mine", region: "reg-ali-1", capacity: 1, reserve: 300000, owner: "Aland", label: "Explicit Mine" },
    { id: "bor-office", type: "office", region: "reg-bor-1", capacity: 1, owner: "Borland", label: "Borland Office" },
  ],
  ...options,
});

test("orderDemolition validates target existence, ownership, occupation, legacy construction, conflicting projects and batch duplicates", () => {
  const fixture = demolitionFixture();
  const { definition, state } = fixture;
  assert.ok(LEDGER_COMMAND_TYPES.includes("orderDemolition"));

  // Accepted receipt: deterministic id, receipt-only.
  const single = validate(fixture, [{ type: "orderDemolition", polity: "Aland", tokenId: "ali-office" }]);
  assert.deepEqual(single.rejected, []);
  assert.deepEqual(single.commands, [
    { type: "orderDemolition", polity: "Aland", tokenId: "ali-office", id: "demolish-ali-office-1" },
  ]);

  // Two distinct tokens in one batch get deterministic sequential receipt ids.
  const pair = validate(fixture, [
    { type: "orderDemolition", polity: "Aland", tokenId: "ali-office" },
    { type: "orderDemolition", polity: "Aland", tokenId: "ali-mine" },
  ]);
  assert.deepEqual(pair.rejected, []);
  assert.deepEqual(pair.commands.map((command) => command.id), ["demolish-ali-office-1", "demolish-ali-mine-2"]);

  const reject = (command, pattern) => expectRejection(validate(fixture, [command]), pattern);
  reject({ type: "orderDemolition", polity: "Nowhere", tokenId: "ali-office" }, /unknown polity "Nowhere"/);
  reject({ type: "orderDemolition", polity: "Aland", tokenId: "" }, /unknown token "\(empty\)"/);
  reject({ type: "orderDemolition", polity: "Aland", tokenId: "nope" }, /unknown token "nope"/);
  reject({ type: "orderDemolition", polity: "Aland", tokenId: "bor-office" }, /token "bor-office" is not owned by "Aland"/);
  reject({ type: "orderDemolition", polity: "Borland", tokenId: "ali-office" }, /token "ali-office" is not owned by "Borland"/);

  // Occupied targets cannot be demolished (or expanded/retooled).
  const occupiedState = clone(state);
  occupiedState.tokens["ali-office"].occupiedBy = "Borland";
  expectRejection(validate(fixture, [{ type: "orderDemolition", polity: "Aland", tokenId: "ali-office" }], occupiedState), /token "ali-office" is occupied and cannot be demolished/);
  expectRejection(validate(fixture, [{ type: "orderExpansion", polity: "Aland", tokenId: "ali-office", capacity: 1, ic: 1 }], occupiedState), /token "ali-office" is occupied and cannot be worked/);
  expectRejection(validate(fixture, [{ type: "orderRetool", polity: "Aland", tokenId: "ali-office", tokenType: "factory", capacity: 1, ic: 1 }], occupiedState), /token "ali-office" is occupied and cannot be worked/);

  // Legacy (non-modern) token construction blocks demolition.
  const legacyState = clone(state);
  legacyState.tokens["ali-mine"].construction = {
    kind: "expand", totalTicks: 2, ticksRemaining: 2, amount: 1, cost: 0,
  };
  expectRejection(validate(fixture, [{ type: "orderDemolition", polity: "Aland", tokenId: "ali-mine" }], legacyState), /token "ali-mine" already has construction in progress/);

  // Duplicate demolition in one batch.
  const duplicate = validate(fixture, [
    { type: "orderDemolition", polity: "Aland", tokenId: "ali-office" },
    { type: "orderDemolition", polity: "Aland", tokenId: "ali-office" },
  ]);
  assert.equal(duplicate.commands.length, 1);
  assert.equal(duplicate.rejected.length, 1);
  assert.equal(duplicate.rejected[0].index, 1);
  assert.match(duplicate.rejected[0].reason, /token "ali-office" already has a demolition order in this batch/);

  // An existing expand project targeting the token blocks demolition.
  const tick1 = run(fixture, 1, {
    commands: [{ type: "orderExpansion", polity: "Aland", tokenId: "ali-mine", capacity: 1, ic: 0 }],
  });
  assert.ok(tick1.state.modern.constructions["expand-ali-mine-1"]);
  expectRejection(validate(fixture, [{ type: "orderDemolition", polity: "Aland", tokenId: "ali-mine" }], tick1.state), /token "ali-mine" is already targeted by construction "expand-ali-mine-1"/);
  // ... and in-batch order matters: an earlier expansion blocks a later demolition.
  const expandThenDemolish = validate(fixture, [
    { type: "orderExpansion", polity: "Aland", tokenId: "ali-mine", capacity: 1, ic: 0 },
    { type: "orderDemolition", polity: "Aland", tokenId: "ali-mine" },
  ]);
  assert.equal(expandThenDemolish.commands.length, 1);
  assert.equal(expandThenDemolish.rejected.length, 1);
  assert.equal(expandThenDemolish.rejected[0].index, 1);
  assert.match(expandThenDemolish.rejected[0].reason, /token "ali-mine" is already targeted by construction/);
  // An earlier demolition blocks a later expansion/retool in the same batch.
  const demolishThenExpand = validate(fixture, [
    { type: "orderDemolition", polity: "Aland", tokenId: "ali-mine" },
    { type: "orderExpansion", polity: "Aland", tokenId: "ali-mine", capacity: 1, ic: 0 },
  ]);
  assert.equal(demolishThenExpand.commands.length, 1);
  assert.equal(demolishThenExpand.commands[0].type, "orderDemolition");
  assert.equal(demolishThenExpand.rejected.length, 1);
  assert.equal(demolishThenExpand.rejected[0].index, 1);
  assert.match(demolishThenExpand.rejected[0].reason, /token "ali-mine" is already targeted by demolition in this batch/);
  // Legacy token commands are blocked by an in-batch demolition too.
  const demolishThenLegacy = validate(fixture, [
    { type: "orderDemolition", polity: "Aland", tokenId: "ali-mine" },
    { type: "expandToken", polity: "Aland", tokenId: "ali-mine", amount: 1 },
    { type: "retoolToken", polity: "Aland", tokenId: "ali-mine", tokenType: "factory", capacity: 1 },
  ]);
  assert.deepEqual(demolishThenLegacy.commands.map((command) => command.type), ["orderDemolition"]);
  assert.equal(demolishThenLegacy.rejected.length, 2);
  assert.match(demolishThenLegacy.rejected[0].reason, /already targeted by demolition in this batch/);
  assert.match(demolishThenLegacy.rejected[1].reason, /already targeted by demolition in this batch/);
  // Cancelling the blocking project in the same batch frees the token.
  const cancelThenDemolish = validate(fixture, [
    { type: "cancelConstruction", polity: "Aland", id: "expand-ali-mine-1" },
    { type: "orderDemolition", polity: "Aland", tokenId: "ali-mine" },
  ], tick1.state);
  assert.deepEqual(cancelThenDemolish.rejected, []);
  assert.deepEqual(cancelThenDemolish.commands.map((command) => command.type), ["cancelConstruction", "orderDemolition"]);
});

test("demolition removes the token at the next tick, emits site_demolished, refunds nothing, and the removal survives round-trip and forecast", () => {
  const fixture = demolitionFixture();
  const tickDate = dateAt(1);
  const withDemolition = run(fixture, 1, {
    commands: [{ type: "orderDemolition", polity: "Aland", tokenId: "ali-office" }],
  });
  assert.equal(withDemolition.state.tokens["ali-office"], undefined, "the token is removed at the start of the tick");
  assert.equal(withDemolition.state.modern.polities.Aland.officeWorkers, 0);
  assert.equal(withDemolition.state.modern.polities.Aland.gdpMonthly, 0);
  assert.equal(withDemolition.state.polities.Aland.bottlenecks.some((entry) => entry.code === "command_rejected"), false);
  assert.deepEqual(withDemolition.events, [{
    id: `engine-econ-${compactDate(tickDate)}-01`,
    date: tickDate,
    round: null,
    source: "economy",
    kind: "engine",
    category: "economy",
    title: "Site demolished",
    description: "Aland: Capital Office demolished in reg-ali-2.",
    polity: "Aland",
    code: "site_demolished",
    token: "ali-office",
    region: "reg-ali-2",
  }]);
  assert.deepEqual(withDemolition.report.events, withDemolition.events);

  // No refund of money, materials or capacity: the result is identical to a
  // run whose state simply never had the site (the only difference is the event).
  const preRemoved = demolitionFixture();
  delete preRemoved.state.tokens["ali-office"];
  const withoutOffice = run(preRemoved, 1);
  assert.deepEqual(withDemolition.state.polities, withoutOffice.state.polities, "treasury, stocks and flows match a state without the site");
  assert.deepEqual(withDemolition.state.tokens, withoutOffice.state.tokens);
  assert.deepEqual(withDemolition.state.modern.polities, withoutOffice.state.modern.polities);
  assert.deepEqual(siteEvents(withoutOffice.events), []);

  // Durability: the removed definition instance stays gone across JSON +
  // normalize, another tick, and forecast/commit.
  const roundTripped = normalizeEconomyState(JSON.parse(JSON.stringify(withDemolition.state)), fixture.definition);
  assert.equal(roundTripped.tokens["ali-office"], undefined, "a demolished instance token is not re-seeded");
  const again = normalizeEconomyState(JSON.parse(JSON.stringify(roundTripped)), fixture.definition);
  assert.equal(again.tokens["ali-office"], undefined, "normalization is idempotent");
  const second = run(fixture, 2, { state: withDemolition.state });
  assert.equal(second.state.tokens["ali-office"], undefined);
  assert.deepEqual(siteEvents(second.events), [], "demolition is not reported again");
  assert.equal(second.state.polities.Aland.bottlenecks.some((entry) => entry.code === "command_rejected"), false);

  // Forecast + commit with the demolition command: the event stays in the
  // forecast events and the committed/reloaded state keeps the token gone.
  const forecastFixture = demolitionFixture();
  const forecastOut = forecastEconomy({
    definition: forecastFixture.definition,
    state: forecastFixture.state,
    mapFacts: forecastFixture.facts,
    fromDate: "2030-01-01",
    toDate: dateAt(1),
    mode: "constrained",
    commands: [{ type: "orderDemolition", polity: "Aland", tokenId: "ali-office" }],
  });
  assert.equal(forecastOut.forecast.ticks, 1);
  assert.deepEqual(siteEvents(forecastOut.events).map((event) => [event.code, event.token]), [["site_demolished", "ali-office"]]);
  assert.equal(forecastOut.state.tokens["ali-office"], undefined);
  const committed = commitEconomyForecast({ state: forecastFixture.state, definition: forecastFixture.definition, forecast: forecastOut.forecast });
  assert.equal(committed.state.tokens["ali-office"], undefined);
  const reloaded = normalizeEconomyState(JSON.parse(JSON.stringify(committed.state)), forecastFixture.definition);
  assert.equal(reloaded.tokens["ali-office"], undefined);
  assert.equal(run(forecastFixture, 2, { state: reloaded }).state.tokens["ali-office"], undefined, "still gone on the following tick");

  // A fresh game (createEconomyState) still seeds every definition instance,
  // and a legacy pre-token save (no `tokens` record) is still seeded too.
  const fresh = demolitionFixture();
  assert.ok(fresh.state.tokens["ali-office"], "fresh state seeds instances");
  const legacy = clone(withDemolition.state);
  delete legacy.tokens;
  const legacySeeded = normalizeEconomyState(legacy, fixture.definition);
  assert.ok(legacySeeded.tokens["ali-office"], "a pre-token save is seeded from the definition instances");
});

test("pending demolition orders apply once at the start of the next tick and are rejected when the site is occupied", () => {
  const fixture = demolitionFixture();
  const tickDate = dateAt(1);
  // Queued pending order: applied, event emitted, queue cleared.
  const pendingState = clone(fixture.state);
  pendingState.modern.pendingOrders = [{ type: "orderDemolition", polity: "Aland", tokenId: "ali-office" }];
  const pending = run(fixture, 1, { state: pendingState });
  assert.equal(pending.state.tokens["ali-office"], undefined);
  assert.deepEqual(pending.state.modern.pendingOrders, []);
  assert.deepEqual(siteEvents(pending.events).map((event) => [event.code, event.token, event.id]), [
    ["site_demolished", "ali-office", `engine-econ-${compactDate(tickDate)}-01`],
  ]);

  // Occupied target: the queued demolition is rejected with a command_rejected
  // bottleneck/event and the site stays (the state already records the occupier).
  const occupiedState = clone(fixture.state);
  occupiedState.tokens["ali-office"].occupiedBy = "Borland";
  occupiedState.modern.pendingOrders = [{ type: "orderDemolition", polity: "Aland", tokenId: "ali-office" }];
  const rejected = run(fixture, 1, { state: occupiedState });
  assert.ok(rejected.state.tokens["ali-office"], "an occupied site is not demolished");
  assert.deepEqual(rejected.state.modern.pendingOrders, []);
  assert.deepEqual(rejected.events.map((event) => [event.code, event.title, event.description]), [
    ["command_rejected", "Ledger order rejected", "Order rejected: token \"ali-office\" is occupied and cannot be demolished."],
  ]);
  assert.deepEqual(rejected.state.polities.Aland.bottlenecks.map((entry) => entry.code), ["command_rejected"]);
  assert.deepEqual(siteEvents(rejected.events), []);
});

// ---------------------------------------------------------------------------
// 6. Coastal rule: coastalOnly on orderConstruction / orderRetool + projection
// ---------------------------------------------------------------------------

test("coastalOnly types can only be built or retooled to in coastal regions; buildable rows and captureDestructionChance are projected", () => {
  const fixture = build({
    instances: [
      { id: "ali-mine-coast", type: "metal_mine", region: "reg-ali-3", capacity: 1, reserve: 100000, owner: "Aland", label: "Coastal Mine" },
      { id: "ali-mine-inland", type: "metal_mine", region: "reg-ali-4", capacity: 1, reserve: 100000, owner: "Aland", label: "Inland Mine" },
      { id: "bor-mine", type: "metal_mine", region: "reg-bor-1", capacity: 2, reserve: 100000, owner: "Borland", label: "Borland Mine" },
    ],
  });
  assert.equal(fixture.facts.regions["reg-ali-3"].coastal, true);
  assert.equal(fixture.facts.regions["reg-ali-4"].coastal, false);

  // orderConstruction: coastalOnly needs a coastal region the polity owns.
  const coastalBuild = validate(fixture, [{
    type: "orderConstruction", polity: "Aland", tokenType: "offshore_rig", region: "reg-ali-3", capacity: 1, ic: 1,
  }]);
  assert.deepEqual(coastalBuild.rejected, []);
  assert.equal(coastalBuild.commands[0].tokenType, "offshore_rig");
  expectRejection(validate(fixture, [{
    type: "orderConstruction", polity: "Aland", tokenType: "offshore_rig", region: "reg-ali-4", capacity: 1, ic: 1,
  }]), /region "reg-ali-4" is not coastal; "offshore_rig" can only be built in a coastal region/);
  expectRejection(validate(fixture, [{
    type: "orderConstruction", polity: "Aland", tokenType: "offshore_rig", region: "reg-bor-1", capacity: 1, ic: 1,
  }]), /region "reg-bor-1" is not owned by "Aland"/);
  // Non-coastalOnly types still build anywhere on owned land, including inland.
  const onshore = validate(fixture, [{
    type: "orderConstruction", polity: "Aland", tokenType: "onshore_rig", region: "reg-ali-4", capacity: 1, ic: 1,
  }]);
  assert.deepEqual(onshore.rejected, []);
  const inlandOffice = validate(fixture, [{
    type: "orderConstruction", polity: "Aland", tokenType: "office", region: "reg-ali-4", capacity: 1, ic: 1,
  }]);
  assert.deepEqual(inlandOffice.rejected, []);
  // Without MapFacts the coastal flag cannot be verified, so a coastalOnly build is refused.
  expectRejection(validate(fixture, [{
    type: "orderConstruction", polity: "Aland", tokenType: "offshore_rig", region: "reg-ali-3", capacity: 1, ic: 1,
  }], fixture.state, null), /region "reg-ali-3" is not coastal; "offshore_rig" can only be built in a coastal region/);

  // orderRetool: the target's existing region must be coastal for a coastalOnly type.
  expectRejection(validate(fixture, [{
    type: "orderRetool", polity: "Aland", tokenId: "ali-mine-inland", tokenType: "offshore_rig", capacity: 1, ic: 1,
  }]), /region "reg-ali-4" is not coastal; "offshore_rig" can only be built in a coastal region/);
  const coastalRetool = validate(fixture, [{
    type: "orderRetool", polity: "Aland", tokenId: "ali-mine-coast", tokenType: "offshore_rig", capacity: 1, ic: 1,
  }]);
  assert.deepEqual(coastalRetool.rejected, []);
  assert.deepEqual(coastalRetool.commands, [{
    type: "orderRetool", polity: "Aland", id: "retool-ali-mine-coast-1", tokenId: "ali-mine-coast",
    tokenType: "offshore_rig", capacity: 1, ic: 1,
  }]);
  const applied = applyLedgerCommands(clone(fixture.state), coastalRetool.commands, { definition: fixture.definition });
  assert.equal(applied.modern.constructions["retool-ali-mine-coast-1"].region, "reg-ali-3");
  assert.equal(applied.modern.constructions["retool-ali-mine-coast-1"].tokenType, "offshore_rig");
  // Retooling an inland site to a non-coastalOnly type is still allowed.
  const inlandRetool = validate(fixture, [{
    type: "orderRetool", polity: "Aland", tokenId: "ali-mine-inland", tokenType: "factory", capacity: 1, ic: 1,
  }]);
  assert.deepEqual(inlandRetool.rejected, []);

  // Projection: buildable rows carry coastalOnly; captureDestructionChance is
  // exposed (default 0.25, or the definition's override).
  const projection = projectLedger({ definition: fixture.definition, state: fixture.state, mode: "constrained", player: "Aland" });
  const buildable = projection.definition.modern.buildable;
  assert.equal(buildable.find((row) => row.id === "offshore_rig").coastalOnly, true);
  assert.equal(buildable.find((row) => row.id === "onshore_rig").coastalOnly, false);
  assert.equal(buildable.find((row) => row.id === "office").coastalOnly, false);
  assert.equal(buildable.every((row) => typeof row.coastalOnly === "boolean"), true);
  assert.equal(projection.definition.modern.captureDestructionChance, 0.25);

  const custom = build({
    modern: { captureDestructionChance: 0.4 },
    instances: [{ id: "ali-office", type: "office", region: "reg-ali-1", capacity: 1, owner: "Aland" }],
  });
  const customProjection = projectLedger({ definition: custom.definition, state: custom.state, mode: "constrained", player: "Aland" });
  assert.equal(customProjection.definition.modern.captureDestructionChance, 0.4);
});

// ---------------------------------------------------------------------------
// 7. Site events: order after bottlenecks/completions, deterministic sort,
//    eventsPerTick cap, advisory/shadow suppression.
// ---------------------------------------------------------------------------

const EVENT_DATE = dateAt(1);
const pickEventTokenId = (prefix, predicate) => {
  for (let n = 1; n <= 500; n += 1) {
    const id = `${prefix}-${n}`;
    if (predicate(captureDestructionRoll(id, EVENT_DATE, "Borland"))) return id;
  }
  throw new Error(`no token id found for ${prefix}`);
};
const SURVIVOR_ID = pickEventTokenId("site-survivor", (roll) => roll >= 0.5);
const VICTIM_ID = pickEventTokenId("site-victim", (roll) => roll < 0.5);

const eventFixture = () => build({
  modern: { captureDestructionChance: 0.5 },
  instances: [
    { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10, owner: "Aland", label: "Works" },
    { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1, owner: "Aland", label: "Grid" },
    { id: "bor-power", type: "power", region: "reg-bor-1", capacity: 1, owner: "Borland", label: "Borland Grid" },
    { id: SURVIVOR_ID, type: "office", region: "reg-ali-2", capacity: 1, owner: "Aland", label: "Coral Office" },
    { id: VICTIM_ID, type: "office", region: "reg-ali-2", capacity: 1, owner: "Aland", label: "Harbour Office" },
    { id: "site-demo-a", type: "office", region: "reg-ali-1", capacity: 1, owner: "Aland", label: "Demo A" },
    { id: "site-demo-b", type: "office", region: "reg-ali-1", capacity: 1, owner: "Aland", label: "Demo B" },
  ],
});

const eventCommands = () => [
  // Rejected first: a command_rejected bottleneck precedes planning bottlenecks.
  { type: "orderExpansion", polity: "Aland", tokenId: "no-such-token", capacity: 1, ic: 0 },
  // 20 IC/day line + 10 IC/day office build against a 10 IC/day factory.
  { type: "setLine", polity: "Aland", product: "widget", ic: 20 },
  {
    type: "orderConstruction", polity: "Aland", tokenType: "office", region: "reg-ali-1",
    capacity: 1, ic: 10, id: "build-office-1", tokenId: "site-build-1", label: "New Office",
  },
  // Two demolitions, in this command order (b then a).
  { type: "orderDemolition", polity: "Aland", tokenId: "site-demo-b" },
  { type: "orderDemolition", polity: "Aland", tokenId: "site-demo-a" },
];

test("site events follow bottleneck and completion events in deterministic order and respect the eventsPerTick cap", () => {
  const fixture = eventFixture();
  const tickDate = EVENT_DATE;
  const out = run(fixture, 1, { facts: TRANSFERRED_ALI_2, commands: eventCommands(), round: 3 });
  const events = out.events;
  assert.equal(LIMITS.eventsPerTick, 6);
  assert.equal(events.length, LIMITS.eventsPerTick, "events are capped at eventsPerTick");
  assert.deepEqual(events.map((event) => event.code), [
    "command_rejected",
    "factory_capacity",
    "construction_complete",
    "site_captured",
    "site_destroyed",
    "site_demolished",
  ]);
  assert.deepEqual(events.map((event) => event.id), Array.from({ length: 6 }, (_, index) => `engine-econ-${compactDate(tickDate)}-${String(index + 1).padStart(2, "0")}`));
  assert.deepEqual(events.map((event) => event.title), [
    "Ledger order rejected",
    "Ledger factory limit",
    "Construction complete",
    "Site captured",
    "Site destroyed",
    "Site demolished",
  ]);
  assert.ok(events.every((event) => event.date === tickDate && event.round === 3 && event.source === "economy" && event.kind === "engine" && event.category === "economy"));

  // Captured: the survivor (tokenId order within the captured group).
  assert.deepEqual(
    { token: events[3].token, region: events[3].region, polity: events[3].polity, description: events[3].description },
    { token: SURVIVOR_ID, region: "reg-ali-2", polity: "Borland", description: `Borland: Coral Office captured in reg-ali-2 from Aland.` },
  );
  // Destroyed: the roll victim.
  assert.deepEqual(
    { token: events[4].token, region: events[4].region, polity: events[4].polity, description: events[4].description },
    { token: VICTIM_ID, region: "reg-ali-2", polity: "Aland", description: `Aland: Harbour Office destroyed in reg-ali-2.` },
  );
  // Demolished: accepted-command order, so site-demo-b comes before site-demo-a;
  // the cap drops the second demolition's event even though the site is removed.
  assert.deepEqual(
    { token: events[5].token, region: events[5].region, polity: events[5].polity, description: events[5].description },
    { token: "site-demo-b", region: "reg-ali-1", polity: "Aland", description: "Aland: Demo B demolished in reg-ali-1." },
  );
  assert.deepEqual(out.report.events, events, "the report mirrors the emitted events");

  // Every action applied even though two of its events exceeded the cap.
  assert.equal(out.state.tokens[SURVIVOR_ID].owner, "Borland", "capture applied");
  assert.equal(out.state.tokens[VICTIM_ID], undefined, "destroy removed the token");
  assert.equal(out.state.tokens["site-demo-a"], undefined, "second demolition applied despite the event cap");
  assert.equal(out.state.tokens["site-demo-b"], undefined);
  assert.ok(out.state.tokens["site-build-1"], "completion created its token");
  assert.equal(out.state.tokens["site-build-1"].owner, "Aland");
  assert.equal(out.state.modern.lines["line-widget-1"].last.outputUnits, 1);
});

test("site events are entirely skipped in advisory/shadow mode while the ledger state still resolves occupation, capture, destruction and demolition", () => {
  const fixture = eventFixture();
  const shadow = run(fixture, 1, { facts: TRANSFERRED_ALI_2, commands: eventCommands(), mode: "shadow" });
  assert.deepEqual(shadow.events, [], "shadow mode emits no site events");
  assert.deepEqual(shadow.report.events, []);
  assert.equal(shadow.report.advisory, true);
  assert.equal(shadow.report.enforced, false);
  // The ledger still resolves the war state in shadow mode.
  assert.equal(shadow.state.tokens[SURVIVOR_ID].owner, "Borland");
  assert.equal(shadow.state.tokens[VICTIM_ID], undefined);
  assert.equal(shadow.state.tokens["site-demo-a"], undefined);
  assert.equal(shadow.state.tokens["site-demo-b"], undefined);
  assert.ok(shadow.state.tokens["site-build-1"]);
  // Bottlenecks are advisory and carry the same codes.
  const bottlenecks = shadow.state.polities.Aland.bottlenecks;
  assert.deepEqual(bottlenecks.map((entry) => entry.code).slice(0, 2), ["command_rejected", "factory_capacity"]);
  assert.ok(bottlenecks.every((entry) => entry.advisory === true));
  assert.ok(shadow.state.polities.Aland.bottlenecks.some((entry) => entry.code === "construction_lost" || entry.code === "factory_capacity"));
});

// ---------------------------------------------------------------------------
// 8. Round-trip: occupiedBy, ownership, project occupied flag, forecast replay
// ---------------------------------------------------------------------------

test("occupation state round-trips through JSON, normalize, forecast, commit and replay", () => {
  const fixture = occupationFixture();
  const first = run(fixture, 1);
  const second = run(fixture, 2, {
    state: first.state,
    facts: OCCUPIED_ALI_2,
    commands: [{ type: "setLine", polity: "Aland", product: "widget", ic: 12 }],
  });
  const saved = JSON.parse(JSON.stringify(second.state));
  const restored = normalizeEconomyState(saved, fixture.definition);
  assert.deepEqual(restored, second.state, "normalization is a fixed point for occupied state");
  for (const tokenId of ["ali-office-occ", "ali-factory-occ", "ali-power-occ", "ali-welfare-occ"]) {
    assert.equal(restored.tokens[tokenId].occupiedBy, "Borland");
    assert.equal(restored.tokens[tokenId].owner, "Aland");
  }
  assert.equal(restored.tokens["ali-office-safe"].occupiedBy, undefined, "occupiedBy is omitted when empty");
  assert.equal(JSON.stringify(restored.tokens["ali-office-safe"]).includes("occupiedBy"), false);

  // A forecast that starts from the occupied state keeps the occupation and
  // repeats no capture/destroy events; committing and replaying agrees.
  const forecastOut = forecastEconomy({
    definition: fixture.definition,
    state: second.state,
    mapFacts: OCCUPIED_ALI_2,
    fromDate: dateAt(2),
    toDate: dateAt(3),
    mode: "constrained",
  });
  assert.equal(forecastOut.forecast.ticks, 1);
  assert.deepEqual(siteEvents(forecastOut.events), [], "still occupied: no new site events");
  assert.equal(forecastOut.state.tokens["ali-office-occ"].occupiedBy, "Borland");
  assert.equal(forecastOut.state.tokens["ali-office-occ"].flows.capacityUsed, 0);
  const committed = commitEconomyForecast({ state: second.state, definition: fixture.definition, forecast: forecastOut.forecast });
  assert.equal(committed.committed, true);
  assert.equal(committed.state.tokens["ali-office-occ"].occupiedBy, "Borland");
  const again = commitEconomyForecast({ state: committed.state, definition: fixture.definition, forecast: forecastOut.forecast });
  assert.equal(again.alreadyCommitted, true);
  assert.equal(again.state.tokens["ali-office-occ"].occupiedBy, "Borland");
  // Replaying the same tick from the same base gives identical state.
  const replay = run(fixture, 2, { state: first.state, facts: OCCUPIED_ALI_2 });
  assert.deepEqual(replay.state.tokens["ali-office-occ"], second.state.tokens["ali-office-occ"]);

  // Liberation after the forecast clears occupiedBy everywhere.
  const liberated = run(fixture, 3, { state: committed.state, facts: FACTS });
  for (const tokenId of ["ali-office-occ", "ali-factory-occ", "ali-power-occ", "ali-welfare-occ"]) {
    assert.equal(Object.prototype.hasOwnProperty.call(liberated.state.tokens[tokenId], "occupiedBy"), false);
  }
});

test("buildings on a region with no controller are not operable but keep their owner and state; withMapOwners sovereigns drive tick resolution", () => {
  // reg-cor-1 has no owner in the synthetic map: controller and sovereign are empty.
  const fixture = build({
    modern: { captureDestructionChance: 0 },
    instances: [
      { id: "ali-corner-office", type: "office", region: "reg-cor-1", capacity: 1, owner: "Aland", label: "Corner Office" },
      { id: "ali-office", type: "office", region: "reg-ali-2", capacity: 1, owner: "Aland", label: "Coral Office" },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1, owner: "Aland", label: "Grid" },
    ],
    polities: [aland(), borland()],
  });
  const first = run(fixture, 1);
  const corner = first.state.tokens["ali-corner-office"];
  assert.equal(corner.owner, "Aland", "the owner is kept");
  assert.equal(Object.prototype.hasOwnProperty.call(corner, "occupiedBy"), false, "no controller means no occupier");
  assert.equal(corner.capacity, 1, "the token keeps its state");
  assert.equal(corner.flows.capacityUsed, 0, "a building with no controller is not operable");
  assert.equal(first.state.modern.polities.Aland.welfare.housingCapacity, 50000, "only the region-backed office houses people; the corner office contributes nothing");
  assert.equal(first.state.modern.polities.Aland.gdpMonthly, 83333333.33, "GDP comes from the backed office alone");

  // withMapOwners: a plain transfer moves controller and sovereign together, so
  // the office is captured; an ownership override plus a sovereignty override
  // is an occupation and leaves it owned by Aland, occupied by Borland.
  const transferred = withMapOwners(FACTS, { regionOwnershipOverrides: { "reg-ali-2": "Borland" } });
  assert.equal(transferred.sovereigns["reg-ali-2"], "Borland");
  const occupied = withMapOwners(FACTS, {
    regionOwnershipOverrides: { "reg-ali-2": "Borland" },
    regionSovereigntyOverrides: { "reg-ali-2": "Aland" },
  });
  assert.equal(occupied.sovereigns["reg-ali-2"], "Aland");
  const captured = run(fixture, 2, { state: first.state, facts: transferred });
  assert.equal(captured.state.tokens["ali-office"].owner, "Borland");
  const held = run(fixture, 2, { state: first.state, facts: occupied });
  assert.equal(held.state.tokens["ali-office"].owner, "Aland");
  assert.equal(held.state.tokens["ali-office"].occupiedBy, "Borland");
  assert.equal(held.state.tokens["ali-office"].flows.capacityUsed, 0);
});

test("the live factory pool reads 0 when every owned factory is occupied instead of falling back to the stale row", () => {
  const fixture = build({
    modern: { captureDestructionChance: 0 },
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-2", capacity: 10, owner: "Aland", label: "Coral Works" },
      { id: "ali-office", type: "office", region: "reg-ali-2", capacity: 1, owner: "Aland", label: "Coral Office" },
    ],
    polities: [aland(), borland()],
  });
  const first = run(fixture, 1);
  assert.equal(first.state.modern.polities.Aland.factory.capacityIC, 10);
  // Tick 2: both sites occupied. The engine row reports 0 live IC for Aland,
  // and the projection must agree rather than falling back to tick 1's 10.
  const second = run(fixture, 2, { state: first.state, facts: OCCUPIED_ALI_2 });
  assert.equal(second.state.modern.polities.Aland.factory.capacityIC, 0);
  const projection = projectLedger({ definition: fixture.definition, state: second.state, mode: "constrained", player: "Aland" });
  const alandRow = projection.polities.find((polity) => polity.polity === "Aland");
  assert.equal(alandRow.modern.factory.capacityIC, 0, "all owned factories occupied: live capacity is 0");
  assert.equal(alandRow.modern.factory.spareIC, 0);
  assert.equal(alandRow.tokens.find((token) => token.id === "ali-factory").occupied, true);
  assert.equal(alandRow.tokens.find((token) => token.id === "ali-factory").status, "occupied");
  // Before the next tick's resolution, a seeded occupiedBy already removes the
  // factory from the projected live pool.
  const seeded = clone(first.state);
  seeded.tokens["ali-factory"].occupiedBy = "Borland";
  const seededProjection = projectLedger({ definition: fixture.definition, state: seeded, mode: "constrained", player: "Aland" });
  assert.equal(seededProjection.polities.find((polity) => polity.polity === "Aland").modern.factory.capacityIC, 0);
});
