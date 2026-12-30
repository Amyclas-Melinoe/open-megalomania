/*! Open Megalomania — fork engine: modern definition normalization tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Covers the definition-normalization side of the war-economy contract
// (analysis/war-economy-followups.md §2): `modern.captureDestructionChance`
// (finite 0..1, default 0.25) and the optional per-token-type `coastalOnly`
// boolean (default false). Both are read by the modern tick/commands and must
// survive normalization for old definitions that never declared them.
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeEconomyDefinition } from "./definitions.js";
import { MODERN_DEFAULTS } from "./modernDefinition.js";

const tokenTypes = () => [
  {
    id: "onshore_rig",
    label: "Onshore Oil Rig",
    role: "source",
    output: "fuel",
    outputPerCapacity: 5000,
    inputs: [{ resource: "electricity", perCapacity: 30 }],
    markerKind: "oil field",
  },
  {
    id: "offshore_rig",
    label: "Offshore Oil Rig",
    role: "source",
    output: "fuel",
    outputPerCapacity: 9000,
    inputs: [{ resource: "electricity", perCapacity: 40 }],
    markerKind: "oil field",
    coastalOnly: true,
  },
];

const rawDefinition = (patch = {}) => ({
  id: "modern-definition-test",
  resources: [
    { id: "fuel", label: "Oil / Gas", unit: "t", category: "energy", storable: true },
    { id: "electricity", label: "Electricity", unit: "MWh", category: "energy", storable: false },
  ],
  sectors: [],
  polities: [{ polity: "Aland", population: 1000 }],
  tokens: { types: tokenTypes(), instances: [] },
  modern: {},
  ...patch,
});

const rejects = (value, pattern) => assert.throws(
  () => normalizeEconomyDefinition(value),
  (error) => error?.name === "EconomyDefinitionError" && pattern.test(error.message),
  `expected EconomyDefinitionError matching ${pattern}`,
);

test("token types carry coastalOnly as a boolean: absent old types normalize to false, true is preserved", () => {
  const normalized = normalizeEconomyDefinition(rawDefinition());
  const byId = new Map(normalized.tokens.types.map((type) => [type.id, type]));
  assert.equal(byId.get("onshore_rig").coastalOnly, false, "an old type without coastalOnly normalizes to false");
  assert.equal(byId.get("offshore_rig").coastalOnly, true, "coastalOnly: true is preserved");
  for (const type of normalized.tokens.types) {
    assert.equal(typeof type.coastalOnly, "boolean", `${type.id}.coastalOnly is a boolean`);
  }
  // A legacy definition without any modern block still normalizes its token types.
  const legacy = normalizeEconomyDefinition(rawDefinition({ modern: undefined }));
  assert.equal(Object.prototype.hasOwnProperty.call(legacy, "modern"), false);
  assert.equal(legacy.tokens.types.find((type) => type.id === "offshore_rig").coastalOnly, true);
  assert.equal(legacy.tokens.types.find((type) => type.id === "onshore_rig").coastalOnly, false);

  // Idempotent and JSON-safe.
  assert.deepEqual(normalizeEconomyDefinition(normalized), normalized);
  assert.deepEqual(normalizeEconomyDefinition(JSON.parse(JSON.stringify(normalized))), normalized);

  // Non-boolean values are load errors, not silent truthiness.
  rejects(rawDefinition({ tokens: { types: [{ ...tokenTypes()[1], coastalOnly: "yes" }], instances: [] } }), /tokens\.types\[0\]\.coastalOnly must be true or false/);
  rejects(rawDefinition({ tokens: { types: [{ ...tokenTypes()[1], coastalOnly: 1 }], instances: [] } }), /tokens\.types\[0\]\.coastalOnly must be true or false/);
  rejects(rawDefinition({ tokens: { types: [{ ...tokenTypes()[1], coastalOnly: "false" }], instances: [] } }), /tokens\.types\[0\]\.coastalOnly must be true or false/);
});

test("modern.captureDestructionChance defaults to 0.25 and accepts any finite number from 0 to 1", () => {
  assert.equal(MODERN_DEFAULTS.captureDestructionChance, 0.25, "the documented default is 0.25");

  const absent = normalizeEconomyDefinition(rawDefinition());
  assert.equal(absent.modern.captureDestructionChance, 0.25, "old definitions without the field normalize to 0.25");

  const nulled = normalizeEconomyDefinition(rawDefinition({ modern: { captureDestructionChance: null } }));
  assert.equal(nulled.modern.captureDestructionChance, 0.25, "null behaves like an absent field");

  for (const chance of [0, 0.1, 0.25, 0.75, 1]) {
    const normalized = normalizeEconomyDefinition(rawDefinition({ modern: { captureDestructionChance: chance } }));
    assert.equal(normalized.modern.captureDestructionChance, chance, `captureDestructionChance ${chance} is preserved`);
  }

  // Round trip / idempotence.
  const custom = normalizeEconomyDefinition(rawDefinition({ modern: { captureDestructionChance: 1 } }));
  assert.equal(custom.modern.captureDestructionChance, 1, "a 100% destruction chance is valid");
  assert.deepEqual(normalizeEconomyDefinition(custom), custom);
  assert.deepEqual(normalizeEconomyDefinition(JSON.parse(JSON.stringify(custom))), custom);

  // Out-of-range, non-finite and non-numeric values are load errors.
  rejects(rawDefinition({ modern: { captureDestructionChance: -0.01 } }), /modern\.captureDestructionChance must be between 0 and 1/);
  rejects(rawDefinition({ modern: { captureDestructionChance: 1.01 } }), /modern\.captureDestructionChance must be between 0 and 1/);
  rejects(rawDefinition({ modern: { captureDestructionChance: Number.NaN } }), /modern\.captureDestructionChance must be a finite number/);
  rejects(rawDefinition({ modern: { captureDestructionChance: Number.POSITIVE_INFINITY } }), /modern\.captureDestructionChance must be a finite number/);
  rejects(rawDefinition({ modern: { captureDestructionChance: "sometimes" } }), /modern\.captureDestructionChance must be a finite number/);
});

test("normalized modern tokens coexist with the existing defaults", () => {
  const normalized = normalizeEconomyDefinition(rawDefinition());
  assert.equal(normalized.modern.peoplePerOfficeCapacity, 50000);
  assert.equal(normalized.modern.gdpPerPerson, 20000);
  assert.equal(normalized.modern.welfareGrowthBonus, 0.001);
  assert.equal(normalized.modern.captureDestructionChance, 0.25);
  assert.deepEqual(normalized.modern.equipment, []);
  assert.equal(normalized.resources.find((resource) => resource.id === "fuel").label, "Oil / Gas");
  assert.equal(normalized.resources.find((resource) => resource.id === "electricity").storable, false);
});
