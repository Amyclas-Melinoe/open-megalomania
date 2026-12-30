/*! Open Megalomania — fork engine: economy definition validation tests, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
import test from "node:test";
import assert from "node:assert/strict";
import { buildMapFacts } from "../map/mapFacts.js";
import { SYNTHETIC_WORLD, syntheticRegionsFeatureCollection, buildSyntheticEconomyDefinition } from "../map/syntheticMap.js";
import { describeEconomyDefinition, normalizeEconomyDefinition } from "./definitions.js";

const facts = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });
const rawFixture = () => buildSyntheticEconomyDefinition(facts);
const rawWith = (patch) => ({ ...rawFixture(), ...patch });
const rejects = (value, pattern, options = {}) => assert.throws(
  () => normalizeEconomyDefinition(value, options),
  (error) => error?.name === "EconomyDefinitionError" && pattern.test(error.message),
);

test("normalizes the M1 definition, is idempotent and survives a JSON round trip", () => {
  const normalized = normalizeEconomyDefinition(rawFixture());
  assert.equal(normalized.version, 1);
  assert.equal(normalized.id, "riverlands-v1");
  assert.deepEqual(normalized.resources.map((resource) => resource.id), ["grain", "fuel"]);
  assert.deepEqual(normalized.sectors.map((sector) => sector.id), ["fuelworks", "farms"]);
  assert.deepEqual(normalized.polities.map((polity) => polity.polity), ["Aland", "Borland", "Cisland"]);
  assert.deepEqual(normalized.demand.perCapita, { grain: 0.002, fuel: 0.001 });
  assert.equal(normalized.trade.enabled, true);
  assert.equal(normalized.trade.prices.grain, 2);
  assert.equal(normalized.units, undefined);
  assert.deepEqual(normalized.unit, { label: "Credits", symbol: "cr" });
  assert.equal(normalized.regions["reg-ali-4"].endowments.fuelworks, 2);
  assert.equal(Object.keys(normalized.regions).length, 7, "regions without endowments are not stored");
  assert.ok(describeEconomyDefinition(normalized).includes("Riverlands starter economy"));

  assert.deepEqual(normalizeEconomyDefinition(normalized), normalized, "normalization is idempotent");
  const roundTripped = normalizeEconomyDefinition(JSON.parse(JSON.stringify(normalized)));
  assert.deepEqual(roundTripped, normalized, "the normalized definition is plain, serializable JSON");
});

test("optional definition fields get documented defaults", () => {
  const minimal = normalizeEconomyDefinition({
    id: "minimal",
    resources: [{ id: "widget" }],
    sectors: [{ id: "makers", output: "widget", outputPerCapacity: 2 }],
    polities: [{ polity: "Testland", population: 100 }],
  });
  assert.deepEqual(minimal.unit, { label: "Credits", symbol: "cr" });
  assert.deepEqual(minimal.resources[0], { id: "widget", label: "widget", unit: "units", category: "general", storable: true });
  assert.deepEqual(minimal.sectors[0].inputs, []);
  assert.equal(minimal.sectors[0].laborPerCapacity, 0);
  assert.equal(minimal.sectors[0].priority, 10);
  assert.equal(minimal.polities[0].treasury, 0);
  assert.equal(minimal.polities[0].policies.taxRate, 0.2);
  assert.equal(minimal.polities[0].policies.spendingPerCapita, 0);
  assert.deepEqual(minimal.demand.perCapita, { widget: 0 });
  assert.equal(minimal.labor.participation, 0.5);
  assert.equal(minimal.fiscal.taxBasePerCapita, 1);
  assert.equal(minimal.fiscal.maxDebtPerCapita, 0);
  assert.equal(minimal.trade.enabled, false);
  assert.equal(minimal.trade.maxExportShare, 0.25);
  assert.deepEqual(minimal.trade.prices, { widget: 1 });
  assert.deepEqual(minimal.variables, []);
  assert.deepEqual(minimal.profiles, {});
  assert.deepEqual(minimal.regions, {});
});

test("token types normalize coastalOnly to a boolean, defaulting to false for old definitions", () => {
  const rawTokens = (types) => ({ tokens: { types, instances: [] } });
  const types = [
    { id: "oilfield", label: "Oil field", role: "source", output: "fuel", outputPerCapacity: 5, inputs: [] },
    { id: "offshore_rig", label: "Offshore Oil Rig", role: "source", output: "fuel", outputPerCapacity: 9, inputs: [], coastalOnly: true },
  ];
  const normalized = normalizeEconomyDefinition(rawWith(rawTokens(types)));
  assert.equal(normalized.tokens.types[0].coastalOnly, false, "absent coastalOnly normalizes to false");
  assert.equal(normalized.tokens.types[1].coastalOnly, true, "coastalOnly: true is preserved as a boolean");
  for (const type of normalized.tokens.types) assert.equal(typeof type.coastalOnly, "boolean", `${type.id}.coastalOnly is boolean`);
  assert.deepEqual(normalizeEconomyDefinition(normalized), normalized, "coastalOnly is idempotent");
  assert.deepEqual(normalizeEconomyDefinition(JSON.parse(JSON.stringify(normalized))), normalized, "coastalOnly is JSON-safe");

  rejects(rawWith(rawTokens([{ ...types[1], coastalOnly: "yes" }])), /tokens\.types\[0\]\.coastalOnly must be true or false/);
  rejects(rawWith(rawTokens([{ ...types[1], coastalOnly: 1 }])), /tokens\.types\[0\]\.coastalOnly must be true or false/);
});

test("unknown references and malformed structure are load errors, never silent reinterpretations", () => {
  rejects(rawWith({ resources: [] }), /resources must be a non-empty array/);
  rejects(rawWith({ resources: [...rawFixture().resources, { id: "grain" }] }), /duplicate id "grain"/);
  rejects(rawWith({ sectors: [{ id: "bad", output: "nothing", outputPerCapacity: 1 }] }), /outputs unknown resource "nothing"/);
  rejects(rawWith({ sectors: [{ id: "bad", output: "grain", outputPerCapacity: 1, inputs: [{ resource: "nothing", perCapacity: 1 }] }] }), /unknown input resource "nothing"/);
  rejects(rawWith({ sectors: [{ id: "bad", output: "grain", outputPerCapacity: -1 }] }), /outputPerCapacity must be between/);
  rejects(rawWith({ polities: [{ ...rawFixture().polities[0], stocks: { unobtainium: 1 } }] }), /stocks names unknown resource "unobtainium"/);
  rejects(rawWith({ polities: [rawFixture().polities[0], rawFixture().polities[0]] }), /duplicate polity/);
  rejects(rawWith({ demand: { perCapita: { nothing: 1 } } }), /demand.perCapita names unknown resource "nothing"/);
  rejects(rawWith({ fiscal: { ...rawFixture().fiscal, defaultTaxRate: 1.5 } }), /defaultTaxRate must be between 0 and 1/);
  rejects(rawWith({ trade: { ...rawFixture().trade, prices: { nothing: 1 } } }), /trade.prices names unknown resource "nothing"/);
  rejects(rawWith({ regions: { "reg-missing": { endowments: { farms: 1 } } } }), /names "reg-missing", which is not on this map/, { mapFacts: facts });
  rejects(rawWith({ mapFingerprint: "mf1-wrong" }), /mapFingerprint .* does not match this map/, { mapFacts: facts });
  rejects(rawWith({ version: 2 }), /Unsupported economy definition version/);
  rejects(rawWith({ regions: { "reg-ali-1": { endowments: { unknownSector: 1 } } } }), /unknown sector "unknownSector"/);
});

test("variables compile safely, reject unknown references and order dependencies without allowing derived cycles", () => {
  const forward = normalizeEconomyDefinition(rawWith({
    variables: [
      { id: "doubleReserve", label: "Double reserve", kind: "derived", formula: "silver * 2", unit: "kg" },
      { id: "silver", label: "Silver", kind: "stock", initial: 10, update: "silver + 1", unit: "kg" },
    ],
  }));
  assert.deepEqual(forward.variables.map((variable) => variable.id), ["silver", "doubleReserve"], "dependency order is resolved");
  assert.equal(forward.variables[0].update, "silver + 1", "formula text stays plain JSON");
  assert.deepEqual(forward.variables[0].references, ["silver"]);
  assert.deepEqual(forward.variables[1].references, ["silver"]);
  assert.equal(typeof forward.variables[0].update, "string");
  assert.deepEqual(normalizeEconomyDefinition(JSON.parse(JSON.stringify(forward))), forward);

  rejects(rawWith({ variables: [{ id: "bad", kind: "derived", formula: "gold * 2" }] }), /reads unknown value\(s\): gold/);
  rejects(rawWith({ variables: [{ id: "bad", kind: "derived", formula: "Math.max(1, 2)" }] }), /not valid: Unknown function "Math.max"/);
  rejects(rawWith({ variables: [{ id: "bad", kind: "derived", formula: "process.exit()" }] }), /not valid: Unknown function "process.exit"/);
  rejects(rawWith({ variables: [{ id: "bad", kind: "derived", formula: "silver; fetch('x')" }] }), /not valid/);
  rejects(rawWith({ variables: [{ id: "a", kind: "derived", formula: "b + 1" }, { id: "b", kind: "derived", formula: "a + 1" }] }), /dependency cycle/);
  rejects(rawWith({ variables: [{ id: "self", kind: "derived", formula: "self + 1" }] }), /dependency cycle/);
  rejects(rawWith({ variables: [{ id: "treasury", kind: "stock", initial: 1 }] }), /reserved by the engine/);
  rejects(rawWith({ variables: [{ id: "x", kind: "stock", initial: 1 }, { id: "x", kind: "derived", formula: "1" }] }), /duplicate id "x"/);
  rejects(rawWith({ variables: [{ id: "x", kind: "derived", formula: " ".repeat(1) + "1 + ".repeat(120) + "1" }] }), /longer than|more than|nests deeper/);
  rejects(rawWith({ variables: [{ id: "x", kind: "stock", initial: 1, update: "x / 0" }] }), /Division by zero|not valid/, { mapFacts: null });
});

test("a stock update may read its own previous value but a derived cannot read itself", () => {
  const normal = normalizeEconomyDefinition(rawWith({
    variables: [{ id: "silver", kind: "stock", initial: 5, update: "silver + 1" }],
  }));
  assert.deepEqual(normal.normalize, undefined);
  assert.equal(normal.variables[0].references[0], "silver");
});
