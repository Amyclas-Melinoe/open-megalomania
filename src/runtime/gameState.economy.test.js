/*! Open Megalomania — fork: world ledger normalization tests, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeEvents, normalizeWorldState } from "./gameState.js";
import { buildM1Fixture } from "../engine/economy/m1Fixture.js";

test("normalizeWorldState carries the engine ledger fields and defaults a world without them to narrative-ready rules", () => {
  const empty = normalizeWorldState({});
  assert.deepEqual(empty.worldRules, { schemaVersion: 1, economy: { mode: "constrained", plan: "engine-only" } });
  assert.equal(empty.economyDefinition, null);
  assert.equal(empty.economy, null);

  const fixture = buildM1Fixture();
  const world = normalizeWorldState({
    worldRules: { economy: { mode: "shadow", plan: "engine-only" } },
    economyDefinition: fixture.definition,
    economy: fixture.state,
  });
  assert.deepEqual(world.worldRules, { schemaVersion: 1, economy: { mode: "shadow", plan: "engine-only" } });
  assert.equal(world.economyDefinition.id, "riverlands-v1");
  assert.equal(world.economyDefinition.resources.length, 2);
  assert.deepEqual(world.economy, fixture.state);
  assert.deepEqual(normalizeWorldState(world).economy, world.economy, "normalizing again is idempotent");
  assert.deepEqual(normalizeWorldState(world).worldRules, world.worldRules);
  assert.deepEqual(normalizeWorldState(world).economyDefinition, world.economyDefinition);
});

test("malformed ledger data is dropped on world read rather than crashing unrelated game reads", () => {
  const fixture = buildM1Fixture();
  const brokenDefinition = normalizeWorldState({ economyDefinition: { id: "broken", resources: [] }, economy: { version: 1 } });
  assert.equal(brokenDefinition.economyDefinition, null);
  assert.equal(brokenDefinition.economy, null);
  assert.deepEqual(brokenDefinition.worldRules.economy, { mode: "constrained", plan: "engine-only" });

  const mismatched = normalizeWorldState({
    economyDefinition: fixture.definition,
    economy: { ...fixture.state, definitionId: "another-economy" },
  });
  assert.equal(mismatched.economyDefinition.id, "riverlands-v1");
  assert.equal(mismatched.economy, null);

  const invalidRules = normalizeWorldState({ worldRules: { economy: { mode: "bogus", plan: "staged" } } });
  assert.deepEqual(invalidRules.worldRules.economy, { mode: "constrained", plan: "engine-only" });
});

test("an economy definition with runtime variables keeps plain formula text through world normalization and JSON", () => {
  const fixture = buildM1Fixture();
  const definition = {
    ...fixture.definition,
    variables: [
      { id: "silver", label: "Silver reserve", kind: "stock", unit: "kg", initial: 10, update: "silver + 1", addedDate: "2016-01-01", addedRound: 1, provenance: "runtime" },
      { id: "silverDouble", label: "Silver doubled", kind: "derived", unit: "kg", formula: "silver * 2", addedDate: "2016-01-01", addedRound: 1, provenance: "runtime" },
    ],
  };
  const world = normalizeWorldState({ economyDefinition: definition, worldRules: { economy: { mode: "constrained" } } });
  assert.deepEqual(world.economyDefinition.variables.map((variable) => variable.id), ["silver", "silverDouble"]);
  assert.equal(world.economyDefinition.variables[0].update, "silver + 1");
  assert.equal(world.economyDefinition.variables[1].formula, "silver * 2");
  assert.equal(typeof world.economyDefinition.variables[0].update, "string");
  const roundTripped = normalizeWorldState(JSON.parse(JSON.stringify(world)));
  assert.deepEqual(roundTripped.economyDefinition, world.economyDefinition);
});

test("native engine ledger events keep their typed receipt through timeline normalization; ordinary events do not gain fields", () => {
  const [engineEvent] = normalizeEvents([{
    id: "engine-econ-20160131-01",
    date: "2016-01-31",
    title: "Ledger shortage",
    description: "Cisland is short 5 t of Fuel: 1 of 6 supplied.",
    source: "economy",
    kind: "engine",
    round: 3,
    code: "shortage",
    polity: "Cisland",
    resource: "fuel",
    amount: 5,
    importance: "minor",
    tags: [],
  }]);
  assert.equal(engineEvent.source, "economy");
  assert.deepEqual({ code: engineEvent.code, polity: engineEvent.polity, resource: engineEvent.resource, amount: engineEvent.amount, round: engineEvent.round }, {
    code: "shortage", polity: "Cisland", resource: "fuel", amount: 5, round: 3,
  });
  assert.equal(engineEvent.title, "Ledger shortage");
  assert.equal(normalizeEvents([engineEvent])[0].code, "shortage", "the receipt survives a second normalization");

  const [ordinary] = normalizeEvents([{
    id: "evt-1", date: "2016-01-31", title: "A normal event", description: "No ledger here.", source: "ai", kind: "world",
    code: "not-ledger", polity: "NotLedger", amount: 7, round: 3,
  }]);
  assert.equal("code" in ordinary, false);
  assert.equal("polity" in ordinary, false);
  assert.equal("amount" in ordinary, false);
  assert.equal("round" in ordinary, false);
});
