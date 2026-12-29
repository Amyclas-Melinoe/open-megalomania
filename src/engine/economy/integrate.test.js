/*! Open Megalomania — fork engine: world adapters, rollback and Modern Day subset tests, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildMapFacts } from "../map/mapFacts.js";
import { SYNTHETIC_WORLD } from "../map/syntheticMap.js";
import { buildM1Fixture } from "./m1Fixture.js";
import { normalizeEconomyDefinition } from "./definitions.js";
import { createEconomyState } from "./state.js";
import { tickEconomy } from "./tick.js";
import {
  addWorldLedgerVariable,
  advanceWorldLedger,
  commitWorldLedger,
  ensureWorldLedger,
  forecastWorldLedger,
  ledgerBriefForWorld,
  ledgerIsActive,
  ledgerModeForWorld,
  ledgerProjectionForWorld,
  normalizeWorldLedgerFields,
  normalizeWorldRules,
} from "./integrate.js";
import { LEDGER_ENGINE_PHRASE } from "./schema.js";

const ledgerWorld = (fixture, mode = "constrained", extra = {}) => ({
  ...SYNTHETIC_WORLD,
  worldRules: { economy: { mode, plan: "engine-only" } },
  economyDefinition: fixture.definition,
  economy: fixture.state,
  ...extra,
});

test("world ledger fields normalize safely, idempotently and drop malformed or mismatched ledger data", () => {
  const empty = normalizeWorldLedgerFields({});
  assert.deepEqual(empty, {
    worldRules: { schemaVersion: 1, economy: { mode: "constrained", plan: "engine-only" } },
    economyDefinition: null,
    economy: null,
  });
  assert.deepEqual(normalizeWorldRules({ economy: { mode: "shadow", plan: "engine-only" } }), { schemaVersion: 1, economy: { mode: "shadow", plan: "engine-only" } });
  assert.deepEqual(normalizeWorldRules({ economy: { mode: "nonsense", plan: "staged" } }), { schemaVersion: 1, economy: { mode: "constrained", plan: "engine-only" } });
  assert.deepEqual(normalizeWorldRules({ ledger: { mode: "abundant" } }).economy, { mode: "abundant", plan: "engine-only" });

  const fixture = buildM1Fixture();
  const fields = normalizeWorldLedgerFields(ledgerWorld(fixture));
  assert.equal(fields.economyDefinition.id, "riverlands-v1");
  assert.equal(fields.economy.ticks, 0);
  assert.deepEqual(fields.economy, fixture.state);
  assert.deepEqual(normalizeWorldLedgerFields({ worldRules: fields.worldRules, economyDefinition: fields.economyDefinition, economy: fields.economy }), fields, "idempotent");

  const malformed = normalizeWorldLedgerFields({ economyDefinition: { id: "broken" }, economy: { version: 1 } });
  assert.equal(malformed.economyDefinition, null);
  assert.equal(malformed.economy, null);
  const mismatched = normalizeWorldLedgerFields({ economyDefinition: fixture.definition, economy: { ...fixture.state, definitionId: "someone-else" } });
  assert.equal(mismatched.economyDefinition.id, "riverlands-v1");
  assert.equal(mismatched.economy, null, "a state from another definition is not adopted");
});

test("forecast + commit on a world: no input mutation, ONE ledger advance, and rollback restores then replays identically", () => {
  const fixture = buildM1Fixture();
  const world = ledgerWorld(fixture);
  const worldBefore = JSON.stringify(world);
  assert.equal(ledgerIsActive(world), true);
  assert.equal(ledgerModeForWorld(world), "constrained");

  const forecast = forecastWorldLedger(world, { mapFacts: fixture.facts, fromDate: "2016-01-01", toDate: "2016-03-31" });
  assert.equal(forecast.mode, "constrained");
  assert.equal(forecast.forecast.plan, "engine-only");
  assert.equal(forecast.forecast.ticks, 3);
  assert.equal(forecast.events.length, 6);
  assert.equal(JSON.stringify(world), worldBefore, "forecast leaves the world untouched");

  const committed = commitWorldLedger(world, forecast.forecast, { mapFacts: fixture.facts });
  assert.equal(committed.committed, true);
  assert.equal(committed.events.length, 6);
  assert.equal(committed.world.economy.ticks, 3);
  assert.equal(committed.world.economy.polities.Aland.treasury, 6436);
  assert.deepEqual(committed.world.economy.polities.Aland.stocks, { grain: 310, fuel: 50 });
  assert.equal(committed.world.economy.lastTickDate, "2016-03-31");
  assert.equal(committed.world.worldRules.economy.mode, "constrained");
  assert.equal(JSON.stringify(world), worldBefore, "commit returns a new world; the input world is not mutated");
  assert.notEqual(committed.world.economy, world.economy);

  // Retry / held turn: the same forecast committed again is a no-op with no new events.
  const retried = commitWorldLedger(committed.world, forecast.forecast, { mapFacts: fixture.facts });
  assert.equal(retried.committed, false);
  assert.equal(retried.alreadyCommitted, true);
  assert.deepEqual(retried.events, []);
  assert.deepEqual(retried.world.economy, committed.world.economy);

  // Rollback restores the pre-turn world; re-advancing the same span gives the same ledger and events.
  const restoredWorld = JSON.parse(worldBefore);
  const replayed = commitWorldLedger(restoredWorld, forecast.forecast, { mapFacts: fixture.facts });
  assert.equal(replayed.committed, true);
  assert.deepEqual(replayed.world.economy, committed.world.economy);
  assert.deepEqual(replayed.events, committed.events);

  // advanceWorldLedger is the forecast+commit convenience; a state that moved on refuses the old forecast.
  const advanced = advanceWorldLedger(world, { mapFacts: fixture.facts, fromDate: "2016-01-01", toDate: "2016-03-31" });
  assert.deepEqual(advanced.world.economy, committed.world.economy);
  const after = advanceWorldLedger(advanced.world, { mapFacts: fixture.facts, fromDate: "2016-03-31", toDate: "2016-04-30" });
  assert.equal(after.world.economy.ticks, 4);
  assert.throws(() => commitWorldLedger(after.world, forecast.forecast, { mapFacts: fixture.facts }), /stale/);
});

test("narrative mode gates the whole ledger; players still get a truthful empty projection and no brief", () => {
  const fixture = buildM1Fixture();
  const world = ledgerWorld(fixture, "narrative");
  assert.equal(ledgerIsActive(world), false);
  assert.equal(forecastWorldLedger(world, { mapFacts: fixture.facts, fromDate: "2016-01-01", toDate: "2016-01-31" }), null);
  assert.equal(advanceWorldLedger(world, { mapFacts: fixture.facts, fromDate: "2016-01-01", toDate: "2016-01-31" }).active, false);
  assert.equal(ledgerBriefForWorld(world, { player: "Aland" }), "");
  const projection = ledgerProjectionForWorld(world, { player: "Aland" });
  assert.equal(projection.installed, true);
  assert.equal(projection.mode, "narrative");
  assert.equal(projection.enforced, false);
  assert.equal(projection.pendingReason, "narrative");
  // A world without a definition has no ledger at all.
  const noDefinition = ledgerProjectionForWorld({ ...SYNTHETIC_WORLD }, { player: "Aland" });
  assert.equal(noDefinition.installed, false);
  assert.equal(noDefinition.pendingReason, "no-definition");
});

test("Ledger Brief and projection read the live world, and runtime variables can be added mid-game", () => {
  const fixture = buildM1Fixture();
  const world = ledgerWorld(fixture);
  const advanced = advanceWorldLedger(world, { mapFacts: fixture.facts, fromDate: "2016-01-01", toDate: "2016-01-31" }).world;
  const brief = ledgerBriefForWorld(advanced, { player: "Aland" });
  assert.ok(brief.includes(LEDGER_ENGINE_PHRASE));
  assert.match(brief, /Aland \(player\): treasury 2,812 cr/);
  assert.match(brief, /Top bottlenecks: Cisland: Cisland is short 5 t of Fuel/);

  const projection = ledgerProjectionForWorld(advanced, { player: "Aland" });
  assert.equal(projection.installed, true);
  assert.equal(projection.pending, false);
  assert.equal(projection.lastTickDate, "2016-01-31");
  assert.equal(projection.polities[0].polity, "Aland");
  assert.equal(projection.topBottlenecks[0].polity, "Cisland");

  const added = addWorldLedgerVariable(advanced, { id: "silver", label: "Silver reserve", kind: "stock", unit: "kg", initial: 10, update: "silver + 1" }, { date: "2016-02-01", round: 1, mapFacts: fixture.facts });
  const added2 = addWorldLedgerVariable(added.world, { id: "silverDouble", label: "Silver doubled", kind: "derived", unit: "kg", formula: "silver * 2" }, { date: "2016-02-01", round: 1, mapFacts: fixture.facts });
  assert.deepEqual(added2.world.economy.polities.Aland.variables, { silver: 10, silverDouble: 20 }, "immediate values, no tick needed");
  assert.equal(added2.world.economyDefinition.variables.length, 2);
  assert.equal(advanced.economyDefinition.variables.length, 0, "the original world is untouched");
  const addedProjection = ledgerProjectionForWorld(added2.world, { player: "Aland" });
  assert.deepEqual(addedProjection.polities[0].variablesList.map((variable) => [variable.id, variable.value]), [["silver", 10], ["silverDouble", 20]]);
  const next = advanceWorldLedger(added2.world, { mapFacts: fixture.facts, fromDate: "2016-01-31", toDate: "2016-03-01" });
  assert.deepEqual(next.world.economy.polities.Aland.variables, { silver: 11, silverDouble: 22 });
  assert.match(ledgerBriefForWorld(next.world, { player: "Aland" }), /Tracked: Silver reserve 11 kg; Silver doubled 22 kg\./);
});

test("the same tick runs on a real Modern Day subset with different resources, sectors, polities and region ids", () => {
  const regions = JSON.parse(fs.readFileSync(new URL("../../../server/seed/default/regions.geojson", import.meta.url), "utf8"));
  const worldSeed = JSON.parse(fs.readFileSync(new URL("../../../server/seed/default/world.json", import.meta.url), "utf8"));
  const owners = new Set(["Belgium", "Netherlands"]);
  const subset = { type: "FeatureCollection", features: regions.features.filter((feature) => owners.has(feature.properties.owner)) };
  const facts = buildMapFacts({ regions: subset, world: worldSeed });
  const belgianRegion = facts.regionIds.find((id) => facts.regions[id].owner === "Belgium");
  const dutchRegion = facts.regionIds.find((id) => facts.regions[id].owner === "Netherlands");
  assert.ok(belgianRegion && dutchRegion);
  const definition = normalizeEconomyDefinition({
    version: 1,
    id: "lowlands-m1",
    label: "Lowlands test economy",
    mapFingerprint: facts.fingerprint,
    unit: { label: "Credits", symbol: "cr" },
    resources: [
      { id: "ore", label: "Ore", unit: "t", category: "material" },
      { id: "tools", label: "Tools", unit: "units", category: "goods" },
    ],
    sectors: [
      { id: "mines", label: "Mines", output: "ore", outputPerCapacity: 10, inputs: [], laborPerCapacity: 1, priority: 10 },
      { id: "works", label: "Works", output: "tools", outputPerCapacity: 5, inputs: [{ resource: "ore", perCapacity: 2 }], laborPerCapacity: 2, priority: 20 },
    ],
    regions: {
      [belgianRegion]: { endowments: { works: 4 } },
      [dutchRegion]: { endowments: { mines: 2 } },
    },
    polities: [
      { polity: "Belgium", population: 5000, treasury: 100, debt: 0, stocks: { ore: 10, tools: 0 }, policies: { taxRate: 0.1, spendingPerCapita: 0 } },
      { polity: "Netherlands", population: 5000, treasury: 100, debt: 0, stocks: { ore: 0, tools: 0 }, policies: { taxRate: 0.1, spendingPerCapita: 0 } },
    ],
    demand: { perCapita: { ore: 0, tools: 0.001 } },
    labor: { participation: 0.5 },
    fiscal: { taxBasePerCapita: 1, defaultTaxRate: 0.1, defaultSpendingPerCapita: 0, maxDebtPerCapita: 0, monthlyInterestRate: 0 },
    trade: { enabled: true, maxExportShare: 1, prices: { ore: 1, tools: 3 } },
  });

  // Same engine, different names and real geometry: Belgium's works produce 20
  // tools from 8 ore; the Netherlands' mines produce 20 ore. The Netherlands is
  // short 5 tools, buys 5 from its land neighbour Belgium for 15 credits, so
  // neither ends with unmet demand. Belgium: 100 + 15 + 500 = 615; Netherlands:
  // 100 - 15 + 500 = 585.
  const state = createEconomyState(definition, { startDate: "2016-01-01" });
  const out = tickEconomy({ definition, state, mapFacts: facts, mode: "constrained", date: "2016-01-31" });
  const belgium = out.state.polities.Belgium;
  const netherlands = out.state.polities.Netherlands;
  assert.deepEqual(belgium.stocks, { ore: 2, tools: 10 });
  assert.deepEqual(belgium.flows.output, { ore: 0, tools: 20 });
  assert.deepEqual(belgium.flows.consumed, { ore: 8, tools: 0 });
  assert.deepEqual(belgium.flows.export, { ore: 0, tools: 5 });
  assert.equal(belgium.treasury, 615);
  assert.deepEqual(netherlands.stocks, { ore: 20, tools: 0 });
  assert.deepEqual(netherlands.flows.output, { ore: 20, tools: 0 });
  assert.deepEqual(netherlands.flows.import, { ore: 0, tools: 5 });
  assert.deepEqual(netherlands.flows.supplied, { ore: 0, tools: 5 });
  assert.deepEqual(netherlands.flows.unmet, { ore: 0, tools: 0 });
  assert.equal(netherlands.treasury, 585);
  assert.deepEqual(out.events, []);

  // The same world adapter applies on this real-map definition too.
  const world = { ...worldSeed, worldRules: { economy: { mode: "shadow", plan: "engine-only" } }, economyDefinition: definition, economy: state };
  const shadow = advanceWorldLedger(world, { mapFacts: facts, fromDate: "2016-01-01", toDate: "2016-01-31" });
  assert.equal(shadow.active, true);
  assert.equal(shadow.world.economy.polities.Belgium.treasury, 615);
  assert.deepEqual(shadow.world.economy.polities.Netherlands.stocks, { ore: 20, tools: 0 });
});
