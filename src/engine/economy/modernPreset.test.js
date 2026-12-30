/*! Open Megalomania — fork economy: modern preset builder tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Validates the embedded equipment catalogue and the modern preset builder:
// resources, token types, sites, polities, stockpiles, the `modern` block and
// clear rejection of malformed input. The normalizer-acceptance and smoke-tick
// tests depend on the engine-core modern normalization landing; until then they
// skip with a note instead of blocking this module.
import test from "node:test";
import assert from "node:assert/strict";
import { buildMapFacts } from "../map/mapFacts.js";
import { SYNTHETIC_WORLD, syntheticRegionsFeatureCollection } from "../map/syntheticMap.js";
import { MODERN_EQUIPMENT, MODERN_EQUIPMENT_BY_ID } from "./modernEquipment.js";
import {
  MODERN_DEFAULTS,
  MODERN_PRESET_DEFAULTS,
  MODERN_RESOURCES,
  MODERN_TOKEN_TYPES,
  buildModernEconomyDefinition,
} from "./modernPreset.js";
import { ID_PATTERN } from "./schema.js";
import {
  assertEconomyDefinitionMatchesMap,
  isNormalizedEconomyDefinition,
  normalizeEconomyDefinition,
} from "./definitions.js";

const facts = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });

const ECONOMIC_IDS = ["office", "welfare", "factory", "power-plant", "metal-mine", "rare-mine", "onshore-rig", "offshore-rig", "port"];
const RESOURCE_IDS = ["metals", "rare_materials", "parts", "fuel", "electricity"];

const fixtureOptions = () => ({
  id: "modern-test-v1",
  label: "Modern test economy",
  polities: [
    {
      polity: "Aland",
      population: 120000,
      treasury: 2_000_000_000,
      debt: 500_000_000,
      gdpPerPerson: 30000,
      taxRate: 0.25,
      stocks: { metals: 100000, fuel: 5000 },
      equipmentStock: { destroyer: 1, parts: 50 },
    },
    { polity: "Borland", population: 60000, treasury: 500_000_000, gdpPerPerson: 18000 },
  ],
  sites: [
    { type: "office", region: "reg-ali-1", capacity: 2 },
    { id: "ali-power", type: "power", region: "reg-ali-2", capacity: 1, owner: "Aland", label: "Aland Grid" },
    { id: "ali-metal", type: "metal_mine", region: "reg-ali-3", capacity: 1, reserve: 90000 },
    { id: "ali-rare", type: "rare_mine", region: "reg-ali-4", capacity: 1, reserve: 40000 },
    { id: "ali-oil", type: "onshore_rig", region: "reg-ali-1", capacity: 1, reserve: 50000 },
    { id: "ali-offshore", type: "offshore_rig", region: "reg-ali-2", capacity: 1, reserve: 100000 },
    { id: "ali-welfare", type: "welfare", region: "reg-ali-2", capacity: 1 },
    { id: "ali-factory", type: "factory", region: "reg-ali-2", capacity: 10, owner: "Borland" },
    { type: "office", region: "reg-bor-1", capacity: 1 },
  ],
});

const rejects = (options, pattern, map = facts) => assert.throws(
  () => buildModernEconomyDefinition(map, options),
  (error) => error?.name === "EconomyDefinitionError" && pattern.test(error.message),
  `expected EconomyDefinitionError matching ${pattern}`,
);

// Pre-modern normalizers reject the new token roles. Treat only that known
// gap as "pending"; every other normalizer error is a real failure.
const PENDING_NORMALIZER = /role must be "source" or "transform"/;
const isPendingNormalizer = (error) => error?.name === "EconomyDefinitionError" && PENDING_NORMALIZER.test(error.message);
const tryNormalize = (definition, map = facts) => {
  try {
    return { normalized: normalizeEconomyDefinition(definition, { mapFacts: map }), pending: false, reason: "" };
  } catch (error) {
    if (isPendingNormalizer(error)) return { normalized: null, pending: true, reason: error.message };
    throw error;
  }
};

test("the embedded equipment catalogue has 90 entries: 97 design rows minus 8 economic rows plus the parts recipe", () => {
  assert.equal(MODERN_EQUIPMENT.length, 90);
  assert.equal(97 - 8 + 1, 90);
  assert.equal(Object.keys(MODERN_EQUIPMENT_BY_ID).length, 90);
  assert.ok(Object.isFrozen(MODERN_EQUIPMENT) && Object.isFrozen(MODERN_EQUIPMENT[0]) && Object.isFrozen(MODERN_EQUIPMENT[0].inputs));

  const ids = new Set();
  const categories = new Set();
  for (const item of MODERN_EQUIPMENT) {
    assert.match(item.id, ID_PATTERN, `equipment id ${item.id}`);
    assert.equal(ids.has(item.id), false, `duplicate equipment id ${item.id}`);
    ids.add(item.id);
    assert.equal(MODERN_EQUIPMENT_BY_ID[item.id], item, "lookup table points at the same frozen entry");
    assert.ok(item.label.length > 0 && item.issue.length > 0 && item.category.length > 0, `${item.id} has labels`);
    assert.ok(Number.isFinite(item.icDays) && item.icDays > 0, `${item.id} icDays > 0`);
    assert.ok(Number.isFinite(item.manpower) && item.manpower >= 0, `${item.id} manpower >= 0`);
    assert.deepEqual(Object.keys(item.inputs).sort(), Object.keys(item.inputs).filter((key) => ["metals", "rare_materials", "parts"].includes(key)).sort(), `${item.id} inputs only metals/rare_materials/parts`);
    for (const amount of Object.values(item.inputs)) assert.ok(Number.isFinite(amount) && amount >= 0, `${item.id} input amounts non-negative`);
    assert.ok(["stockpile", "resource"].includes(item.outputKind), `${item.id} outputKind`);
    categories.add(item.category);
    if (item.note !== undefined) assert.ok(typeof item.note === "string" && item.note.length > 0, `${item.id} note is text`);
  }
  for (const economicId of ECONOMIC_IDS) {
    assert.equal(MODERN_EQUIPMENT_BY_ID[economicId], undefined, `economic construction row ${economicId} is not equipment`);
  }
  assert.deepEqual([...categories].sort(), ["air", "ammunition", "facilities", "land", "munitions", "naval", "part", "space"]);

  const parts = MODERN_EQUIPMENT_BY_ID.parts;
  assert.deepEqual(parts, {
    id: "parts",
    label: "Parts",
    category: "part",
    issue: "1 t",
    icDays: 0.5,
    manpower: 0,
    inputs: { metals: 2, rare_materials: 0.2 },
    outputKind: "resource",
    outputResource: "parts",
  });
  const stockpileItems = MODERN_EQUIPMENT.filter((item) => item.outputKind === "stockpile");
  const resourceItems = MODERN_EQUIPMENT.filter((item) => item.outputKind === "resource");
  assert.equal(stockpileItems.length, 89);
  assert.deepEqual(resourceItems.map((item) => item.id), ["parts"], "only the parts recipe outputs a resource");
  for (const item of stockpileItems) {
    assert.equal("outputResource" in item, false, `${item.id} stockpile item has no outputResource`);
  }

  // Spot checks against the design table.
  const destroyer = MODERN_EQUIPMENT_BY_ID.destroyer;
  assert.equal(destroyer.label, "Air-defense / ASW Destroyer");
  assert.equal(destroyer.category, "naval");
  assert.equal(destroyer.issue, "1 ship");
  assert.equal(destroyer.icDays, 3600);
  assert.equal(destroyer.manpower, 330);
  assert.deepEqual(destroyer.inputs, { metals: 45000, rare_materials: 1000, parts: 3000 });
  assert.equal(destroyer.note, "~9,000 t; the worked example.");

  const carrier = MODERN_EQUIPMENT_BY_ID.carrier;
  assert.equal(carrier.icDays, 13135.825);
  assert.deepEqual(carrier.inputs, { metals: 375000, rare_materials: 5000, parts: 20000 });
  assert.equal(MODERN_EQUIPMENT_BY_ID.shahed.icDays, 0.0678);
  assert.deepEqual(MODERN_EQUIPMENT_BY_ID.shahed.inputs, { metals: 1, rare_materials: 0.05, parts: 0.1 });
  assert.equal(MODERN_EQUIPMENT_BY_ID["heavy-brigade"].manpower, 2100);
  assert.equal(MODERN_EQUIPMENT_BY_ID["heavy-brigade"].category, "land");
  assert.equal(MODERN_EQUIPMENT_BY_ID["orbital-kinetic"].icDays, 39500);
  assert.equal(MODERN_EQUIPMENT_BY_ID["orbital-kinetic"].category, "space");
  assert.equal(MODERN_EQUIPMENT_BY_ID["mobile-launcher-ballistic"].category, "facilities");
  assert.equal("note" in MODERN_EQUIPMENT_BY_ID["gen5-fighter"], false, "rows without a design note keep no note key");
});

test("buildModernEconomyDefinition returns a complete normalized definition with empty legacy aggregates and modern defaults", () => {
  const built = buildModernEconomyDefinition(facts, fixtureOptions());

  assert.equal(isNormalizedEconomyDefinition(built), true);
  assert.doesNotThrow(() => assertEconomyDefinitionMatchesMap(built, facts));
  assert.equal(built.version, 1);
  assert.equal(built.id, "modern-test-v1");
  assert.equal(built.label, "Modern test economy");
  assert.equal(built.mapFingerprint, facts.fingerprint);
  assert.deepEqual(built.unit, { label: "Dollars", symbol: "$" });
  assert.deepEqual(built.resources, [
    { id: "metals", label: "Metals", unit: "t", category: "materials", storable: true },
    { id: "rare_materials", label: "Rare materials", unit: "t", category: "materials", storable: true },
    { id: "parts", label: "Parts", unit: "t", category: "components", storable: true },
    { id: "fuel", label: "Oil / Gas", unit: "t", category: "energy", storable: true },
    { id: "electricity", label: "Electricity", unit: "MWh", category: "energy", storable: false },
  ]);
  assert.deepEqual(built.sectors, []);
  assert.deepEqual(built.regions, {});
  assert.deepEqual(built.demand, { perCapita: { metals: 0, rare_materials: 0, parts: 0, fuel: 0, electricity: 0 } });
  assert.deepEqual(built.labor, { participation: 1 });
  assert.deepEqual(built.fiscal, {
    taxBasePerCapita: 1,
    defaultTaxRate: 0.28,
    defaultSpendingPerCapita: 0,
    maxDebtPerCapita: 10000,
    monthlyInterestRate: 0.004,
  });
  assert.deepEqual(built.trade, {
    enabled: false,
    maxExportShare: 0,
    prices: { metals: 1, rare_materials: 1, parts: 1, fuel: 1, electricity: 1 },
  });
  assert.deepEqual(built.profiles, {});
  assert.deepEqual(built.variables, []);
  assert.deepEqual(MODERN_RESOURCES.map((resource) => resource.id), RESOURCE_IDS);
  assert.deepEqual(Object.keys(built.tokens).sort(), ["instances", "types"]);

  // The `modern` block: contract 1.1 defaults, per-polity inputs and equipment.
  const expectedModern = {
    ...MODERN_DEFAULTS,
    gdpPerPersonByPolity: { Aland: 30000, Borland: 18000 },
    initialStockpileByPolity: { Aland: { destroyer: 1, parts: 50 } },
    equipment: MODERN_EQUIPMENT,
  };
  assert.deepEqual(built.modern, expectedModern);
  assert.equal(built.modern.gdpPerPerson, 20000);
  assert.equal(built.modern.captureDestructionChance, 0.25, "capture destruction defaults to a 25% chance");
  assert.equal(built.modern.equipment.length, 90);
  assert.equal(built.modern.equipment, built.modern.equipment, "equipment is present");
  assert.notEqual(built.modern.equipment, MODERN_EQUIPMENT, "the builder clones the catalogue instead of sharing it");

  // Plain JSON: a round trip changes nothing.
  const roundTripped = JSON.parse(JSON.stringify(built));
  assert.deepEqual(roundTripped, built);
  assert.deepEqual(roundTripped.modern.equipment, JSON.parse(JSON.stringify(MODERN_EQUIPMENT)));
});

const construction = (icDaysPerCapacity, metals, rareMaterials, parts, reservePerCapacity) => ({
  icDaysPerCapacity,
  inputs: [
    { resource: "metals", perCapacity: metals },
    { resource: "rare_materials", perCapacity: rareMaterials },
    { resource: "parts", perCapacity: parts },
  ],
  ...(reservePerCapacity === undefined ? {} : { reservePerCapacity }),
});

test("token types carry the contract roles, input recipes, priorities, marker kinds and interim build costs", () => {
  const built = buildModernEconomyDefinition(facts, fixtureOptions());
  const types = built.tokens.types;
  assert.deepEqual(types.map((type) => type.id), ["office", "welfare", "factory", "power", "metal_mine", "rare_mine", "onshore_rig", "offshore_rig"]);

  const expected = {
    office: { role: "office", output: "", outputPerCapacity: 0, inputs: [{ resource: "electricity", perCapacity: 10 }], laborPerCapacity: 0, priority: 60, markerKind: "office district", buildCost: 1e9, buildTicks: 12, coastalOnly: false },
    welfare: { role: "welfare", output: "", outputPerCapacity: 0, inputs: [{ resource: "electricity", perCapacity: 30 }], laborPerCapacity: 500, priority: 70, markerKind: "welfare site", buildCost: 1e9, buildTicks: 12, coastalOnly: false },
    factory: { role: "factory", output: "", outputPerCapacity: 0, inputs: [{ resource: "electricity", perCapacity: 25 }], laborPerCapacity: 0, priority: 40, markerKind: "factory", buildCost: 1e7, buildTicks: 6, coastalOnly: false },
    power: { role: "transform", output: "electricity", outputPerCapacity: 1000, inputs: [{ resource: "fuel", perCapacity: 20 }], laborPerCapacity: 150, priority: 100, markerKind: "power plant", buildCost: 5e8, buildTicks: 6, coastalOnly: false },
    metal_mine: { role: "source", output: "metals", outputPerCapacity: 5000, inputs: [{ resource: "electricity", perCapacity: 50 }], laborPerCapacity: 200, priority: 80, markerKind: "mine", buildCost: 3e8, buildTicks: 6, coastalOnly: false },
    rare_mine: { role: "source", output: "rare_materials", outputPerCapacity: 500, inputs: [{ resource: "electricity", perCapacity: 60 }], laborPerCapacity: 200, priority: 78, markerKind: "mine", buildCost: 4e8, buildTicks: 6, coastalOnly: false },
    onshore_rig: { role: "source", output: "fuel", outputPerCapacity: 5000, inputs: [{ resource: "electricity", perCapacity: 30 }], laborPerCapacity: 150, priority: 82, markerKind: "oil field", buildCost: 2e8, buildTicks: 5, coastalOnly: false },
    offshore_rig: { role: "source", output: "fuel", outputPerCapacity: 9000, inputs: [{ resource: "electricity", perCapacity: 40 }], laborPerCapacity: 200, priority: 83, markerKind: "oil field", buildCost: 4e8, buildTicks: 8, coastalOnly: true },
  };
  for (const type of types) {
    for (const [key, value] of Object.entries(expected[type.id])) {
      assert.deepEqual(type[key], value, `${type.id}.${key}`);
    }
    assert.ok(type.label.length > 0, `${type.id} has a label`);
    assert.deepEqual(type.variables, []);
    assert.equal(type.expandCostPerCapacity, 0);
    assert.equal(type.retoolCost, 0);
    if (type.output) assert.ok(RESOURCE_IDS.includes(type.output), `${type.id} outputs a declared resource`);
    for (const input of type.inputs) assert.ok(RESOURCE_IDS.includes(input.resource), `${type.id} input resource declared`);
  }
  // Power, mines and rigs produce electricity/fuel/metals/rare; offices,
  // welfare and factories carry no stock output.
  assert.deepEqual(types.filter((type) => !type.output).map((type) => type.id), ["office", "welfare", "factory"]);
  // Rig labels and the coastal restriction: only the offshore rig needs a coast.
  assert.equal(types.find((type) => type.id === "onshore_rig").label, "Onshore Oil Rig");
  assert.equal(types.find((type) => type.id === "offshore_rig").label, "Offshore Oil Rig");
  assert.deepEqual(types.filter((type) => type.coastalOnly).map((type) => type.id), ["offshore_rig"]);
  for (const type of types) assert.equal(typeof type.coastalOnly, "boolean", `${type.id}.coastalOnly is a boolean`);
  // Offices consume electricity: 10 MWh per office capacity per tick (spec §7).
  const office = types.find((type) => type.id === "office");
  assert.deepEqual(office.inputs, [{ resource: "electricity", perCapacity: 10 }]);
  assert.equal(office.outputPerCapacity, 0, "offices produce no stock output");
  assert.equal(types.find((type) => type.id === "power").outputPerCapacity, 1000, "power output stays 1000 MWh per capacity");
  assert.ok(Object.isFrozen(MODERN_TOKEN_TYPES) && Object.isFrozen(MODERN_TOKEN_TYPES[0]) && Object.isFrozen(MODERN_TOKEN_TYPES[0].inputs));
  for (const type of MODERN_TOKEN_TYPES) {
    assert.ok(Object.isFrozen(type.construction), `${type.id}.construction is frozen`);
    assert.ok(Object.isFrozen(type.construction.inputs), `${type.id}.construction.inputs is frozen`);
    for (const input of type.construction.inputs) {
      assert.ok(Object.isFrozen(input), `${type.id}.construction.input ${input.resource} is frozen`);
    }
  }
});

test("every token type carries the economic construction table recipe, with reserves only on sources", () => {
  const expected = {
    office: construction(1000, 30000, 400, 2500),
    welfare: construction(1000, 12000, 700, 3000),
    factory: construction(100, 1200, 40, 100),
    power: construction(500, 20000, 600, 3000),
    metal_mine: construction(600, 10000, 200, 1500, 300000),
    rare_mine: construction(800, 8000, 300, 2000, 60000),
    onshore_rig: construction(400, 6000, 100, 1200, 250000),
    offshore_rig: construction(700, 12000, 220, 2000, 500000),
  };
  const built = buildModernEconomyDefinition(facts, fixtureOptions());
  assert.deepEqual(built.tokens.types.map((type) => type.id), Object.keys(expected));
  for (const type of built.tokens.types) {
    assert.deepEqual(type.construction, expected[type.id], `${type.id}.construction matches the preset table`);
    assert.ok(type.construction.icDaysPerCapacity > 0, `${type.id} construction icDaysPerCapacity > 0`);
    const resources = type.construction.inputs.map((input) => input.resource);
    assert.deepEqual(resources, ["metals", "rare_materials", "parts"], `${type.id} construction inputs`);
    for (const input of type.construction.inputs) {
      assert.ok(RESOURCE_IDS.includes(input.resource), `${type.id} construction input ${input.resource} is a declared resource`);
      assert.ok(Number.isFinite(input.perCapacity) && input.perCapacity > 0, `${type.id} construction input ${input.resource} > 0`);
    }
    const isSource = type.role === "source";
    assert.equal("reservePerCapacity" in type.construction, isSource, `${type.id} reservePerCapacity only on sources`);
    if (isSource) assert.ok(type.construction.reservePerCapacity > 0, `${type.id} reservePerCapacity > 0`);
  }
  // Anchors from the spec: a capacity-1 factory and a capacity-3 office district.
  const factory = built.tokens.types.find((type) => type.id === "factory").construction;
  assert.deepEqual(factory, construction(100, 1200, 40, 100));
  const office = built.tokens.types.find((type) => type.id === "office").construction;
  assert.equal(office.icDaysPerCapacity * 3, 3000);
  assert.equal(office.inputs.find((input) => input.resource === "metals").perCapacity * 3, 90000);
});

test("sites become token instances: explicit owner stays, omitted owner follows the land, reserves stay on sources", () => {
  const built = buildModernEconomyDefinition(facts, fixtureOptions());
  assert.deepEqual(built.tokens.instances, [
    { id: "site-office-1", type: "office", label: "Office / City", owner: "", region: "reg-ali-1", capacity: 2, variables: {}, links: [] },
    { id: "ali-power", type: "power", label: "Aland Grid", owner: "Aland", region: "reg-ali-2", capacity: 1, variables: {}, links: [] },
    { id: "ali-metal", type: "metal_mine", label: "Metal Mine", owner: "", region: "reg-ali-3", capacity: 1, reserve: 90000, variables: {}, links: [] },
    { id: "ali-rare", type: "rare_mine", label: "Rare-materials Mine", owner: "", region: "reg-ali-4", capacity: 1, reserve: 40000, variables: {}, links: [] },
    { id: "ali-oil", type: "onshore_rig", label: "Onshore Oil Rig", owner: "", region: "reg-ali-1", capacity: 1, reserve: 50000, variables: {}, links: [] },
    { id: "ali-offshore", type: "offshore_rig", label: "Offshore Oil Rig", owner: "", region: "reg-ali-2", capacity: 1, reserve: 100000, variables: {}, links: [] },
    { id: "ali-welfare", type: "welfare", label: "Welfare / Services", owner: "", region: "reg-ali-2", capacity: 1, variables: {}, links: [] },
    { id: "ali-factory", type: "factory", label: "Factory", owner: "Borland", region: "reg-ali-2", capacity: 10, variables: {}, links: [] },
    { id: "site-office-2", type: "office", label: "Office / City", owner: "", region: "reg-bor-1", capacity: 1, variables: {}, links: [] },
  ]);
  for (const instance of built.tokens.instances) {
    if (instance.type === "metal_mine" || instance.type === "rare_mine" || instance.type === "onshore_rig" || instance.type === "offshore_rig") {
      assert.equal(typeof instance.reserve, "number", `${instance.id} source reserve`);
    } else {
      assert.equal("reserve" in instance, false, `${instance.id} non-source has no reserve key`);
    }
  }

  // Auto ids skip explicit ids in the same list; counters are per type.
  const auto = buildModernEconomyDefinition(facts, {
    polities: [{ polity: "Aland", population: 1000 }],
    sites: [
      { id: "site-office-1", type: "office", region: "reg-ali-1", capacity: 1 },
      { type: "office", region: "reg-ali-1", capacity: 2 },
      { type: "office", region: "reg-ali-2", capacity: 3 },
      { type: "metal_mine", region: "reg-ali-3", capacity: 1, reserve: 100 },
    ],
  });
  assert.deepEqual(auto.tokens.instances.map((instance) => instance.id), ["site-office-1", "site-office-2", "site-office-3", "site-metal_mine-1"]);

  // No sites option means no instances, not an error.
  const bare = buildModernEconomyDefinition(facts, { polities: [{ polity: "Aland", population: 1000 }] });
  assert.deepEqual(bare.tokens.instances, []);
});

test("polities carry defaults, overrides and stockpiles, and default to the map's owners", () => {
  const built = buildModernEconomyDefinition(facts, fixtureOptions());
  assert.deepEqual(built.polities, [
    {
      polity: "Aland",
      population: 120000,
      treasury: 2_000_000_000,
      debt: 500_000_000,
      stocks: { metals: 100000, rare_materials: 20000, parts: 30000, fuel: 5000, electricity: 0 },
      policies: { taxRate: 0.25, spendingPerCapita: 0 },
    },
    {
      polity: "Borland",
      population: 60000,
      treasury: 500_000_000,
      debt: 0,
      stocks: { metals: 200000, rare_materials: 20000, parts: 30000, fuel: 50000, electricity: 0 },
      policies: { taxRate: 0.28, spendingPerCapita: 0 },
    },
  ]);
  assert.deepEqual(built.modern.gdpPerPersonByPolity, { Aland: 30000, Borland: 18000 });
  assert.deepEqual(built.modern.initialStockpileByPolity, { Aland: { destroyer: 1, parts: 50 } });
  assert.equal("Borland" in built.modern.initialStockpileByPolity, false, "polities without equipmentStock have no stockpile entry");

  // Defaults with only MapFacts: one polity per land owner, sorted, defaults everywhere.
  const derived = buildModernEconomyDefinition(facts);
  assert.equal(derived.id, MODERN_PRESET_DEFAULTS.id);
  assert.equal(derived.label, MODERN_PRESET_DEFAULTS.label);
  assert.deepEqual(derived.unit, { label: "Dollars", symbol: "$" });
  assert.deepEqual(derived.polities.map((polity) => polity.polity), ["Aland", "Borland", "Cisland"]);
  for (const polity of derived.polities) {
    assert.equal(polity.population, 1_000_000);
    assert.equal(polity.treasury, 10_000_000_000);
    assert.equal(polity.debt, 0);
    assert.deepEqual(polity.stocks, { metals: 200000, rare_materials: 20000, parts: 30000, fuel: 50000, electricity: 0 });
    assert.deepEqual(polity.policies, { taxRate: 0.28, spendingPerCapita: 0 });
  }
  assert.deepEqual(derived.modern.gdpPerPersonByPolity, {});
  assert.deepEqual(derived.modern.initialStockpileByPolity, {});
  assert.deepEqual(derived.tokens.instances, []);

  // A polity entry may omit population: it falls back to the preset default.
  const fallback = buildModernEconomyDefinition(facts, { polities: [{ polity: "Aland" }] });
  assert.equal(fallback.polities[0].population, 1_000_000);
  assert.equal(fallback.polities[0].treasury, 10_000_000_000);
});

test("modern, fiscal, unit and equipment options override the defaults and are reflected in the modern block", () => {
  const customEquipment = [
    { id: "widget", label: "Widget", category: "part", issue: "1 widget", icDays: 2, manpower: 1, inputs: { metals: 1, rare_materials: 0.5 }, outputKind: "stockpile" },
    { id: "gadget", label: "Gadget", category: "part", issue: "1 gadget", icDays: 0.25, manpower: 0, inputs: { parts: 0.5 }, outputKind: "resource", outputResource: "parts" },
  ];
  const built = buildModernEconomyDefinition(facts, {
    unit: { label: "Credits", symbol: "cr" },
    polities: [{ polity: "Aland", population: 1000, equipmentStock: { widget: 3 } }],
    equipment: customEquipment,
    fiscal: { taxRate: 0.2, monthlyInterestRate: 0.01, maxDebtPerCapita: 5000 },
    modern: {
      gdpPerPerson: 25000,
      workersPerIC: 40,
      retoolTicks: 3,
      efficiencyGainPerTick: 0.1,
      captureDestructionChance: 0.4,
      gdpPerPersonByPolity: { Aland: 27000 },
      initialStockpileByPolity: { Aland: { gadget: 7 } },
    },
  });
  assert.deepEqual(built.unit, { label: "Credits", symbol: "cr" });
  assert.deepEqual(built.modern.equipment, customEquipment);
  assert.equal(built.modern.gdpPerPerson, 25000);
  assert.equal(built.modern.workersPerIC, 40);
  assert.equal(built.modern.retoolTicks, 3);
  assert.equal(built.modern.efficiencyGainPerTick, 0.1);
  assert.equal(built.modern.captureDestructionChance, 0.4, "captureDestructionChance can be overridden");
  assert.equal(built.modern.peoplePerOfficeCapacity, 50000, "untouched modern fields keep their defaults");
  assert.deepEqual(built.modern.gdpPerPersonByPolity, { Aland: 27000 });
  assert.deepEqual(built.modern.initialStockpileByPolity, { Aland: { gadget: 7, widget: 3 } });
  assert.deepEqual(built.fiscal, {
    taxBasePerCapita: 1,
    defaultTaxRate: 0.2,
    defaultSpendingPerCapita: 0,
    maxDebtPerCapita: 5000,
    monthlyInterestRate: 0.01,
  });
  assert.deepEqual(built.polities[0].policies, { taxRate: 0.2, spendingPerCapita: 0 });
  assert.equal(built.tokens.instances.length, 0);

  // `modern.equipment` is also honoured when no top-level equipment override is given.
  const viaModern = buildModernEconomyDefinition(facts, {
    polities: [{ polity: "Aland", population: 1000 }],
    modern: { equipment: customEquipment },
  });
  assert.deepEqual(viaModern.modern.equipment, customEquipment);

  // A string unit normalizes to a label/symbol pair.
  const stringUnit = buildModernEconomyDefinition(facts, { polities: [{ polity: "Aland", population: 1000 }], unit: "Credits" });
  assert.deepEqual(stringUnit.unit, { label: "Credits", symbol: "Credits" });

  // Built output is independent of the frozen catalogue and of other builds.
  const first = buildModernEconomyDefinition(facts, { polities: [{ polity: "Aland", population: 1000 }] });
  first.modern.equipment[0].label = "Tampered";
  first.modern.equipment[0].inputs.metals = -1;
  first.tokens.types[0].priority = 1;
  first.tokens.types[0].inputs.push({ resource: "fuel", perCapacity: 1 });
  first.tokens.types[0].construction.inputs[0].perCapacity = -1;
  first.tokens.types[0].construction.icDaysPerCapacity = 1;
  first.polities[0].stocks.metals = 0;
  const second = buildModernEconomyDefinition(facts, { polities: [{ polity: "Aland", population: 1000 }] });
  assert.equal(second.modern.equipment[0].label, MODERN_EQUIPMENT[0].label);
  assert.equal(second.modern.equipment[0].inputs.metals, MODERN_EQUIPMENT[0].inputs.metals);
  assert.equal(second.tokens.types[0].priority, 60);
  assert.deepEqual(second.tokens.types[0].inputs, [{ resource: "electricity", perCapacity: 10 }]);
  assert.deepEqual(second.tokens.types[0].construction, construction(1000, 30000, 400, 2500));
  assert.equal(second.polities[0].stocks.metals, 200000);
  assert.equal(MODERN_EQUIPMENT[0].label, "Heavy (tank) Brigade");
  assert.equal(MODERN_TOKEN_TYPES[0].priority, 60);
  assert.deepEqual(MODERN_TOKEN_TYPES[0].construction.inputs[0], { resource: "metals", perCapacity: 30000 });
});

test("a minimal MapFacts object with fingerprint and owned regions is enough to build a preset", () => {
  const minimal = {
    fingerprint: "mf1-minimal",
    regions: {
      "r-1": { owner: "Testland", isWater: false },
      "r-2": { owner: "Testland", isWater: false },
      "r-w": { owner: "", isWater: true },
    },
  };
  const built = buildModernEconomyDefinition(minimal, {
    sites: [
      { type: "office", region: "r-1", capacity: 1 },
      { type: "power", region: "r-2", capacity: 1 },
    ],
  });
  assert.equal(built.mapFingerprint, "mf1-minimal");
  assert.equal(isNormalizedEconomyDefinition(built), true);
  assert.deepEqual(built.polities.map((polity) => polity.polity), ["Testland"]);
  assert.equal(built.tokens.instances[0].owner, "", "omitted owner follows the land");
  assert.equal(built.tokens.instances[0].region, "r-1");
});

test("malformed preset input is rejected with a clear EconomyDefinitionError", () => {
  // MapFacts and top-level options.
  assert.throws(() => buildModernEconomyDefinition(null), (error) => error?.name === "EconomyDefinitionError" && /needs MapFacts/.test(error.message));
  assert.throws(() => buildModernEconomyDefinition({}), (error) => error?.name === "EconomyDefinitionError" && /non-empty fingerprint/.test(error.message));
  assert.throws(() => buildModernEconomyDefinition({ fingerprint: "mf1-x" }), (error) => error?.name === "EconomyDefinitionError" && /MapFacts\.regions/.test(error.message));
  assert.throws(() => buildModernEconomyDefinition(facts, null), (error) => error?.name === "EconomyDefinitionError" && /options must be an object/.test(error.message));
  rejects({ polity: [] }, /Unknown modern preset option "polity"/, facts);
  assert.throws(
    () => buildModernEconomyDefinition({ fingerprint: "mf1-empty", regions: {} }),
    (error) => error?.name === "EconomyDefinitionError" && /polities must be provided: the map has no owned land regions/.test(error.message),
  );

  // Polities.
  rejects({ polities: [] }, /polities must be a non-empty array/);
  rejects({ polities: "Aland" }, /polities must be a non-empty array/);
  rejects({ polities: [{ polity: "Aland", population: 10 }, { polity: "aland", population: 10 }] }, /duplicate polity "aland"/);
  rejects({ polities: [{ population: 10 }] }, /polities\[0\]\.polity must not be empty/);
  rejects({ polities: [{ polity: "Aland", population: 0 }] }, /population must be between 1/);
  rejects({ polities: [{ polity: "Aland", population: "many" }] }, /population must be a finite number/);
  rejects({ polities: [{ polity: "Aland", population: 10, treasury: -1 }] }, /treasury must be between 0/);
  rejects({ polities: [{ polity: "Aland", population: 10, debt: -1 }] }, /debt must be between 0/);
  rejects({ polities: [{ polity: "Aland", population: 10, taxRate: 1.5 }] }, /taxRate must be between 0 and 1/);
  rejects({ polities: [{ polity: "Aland", population: 10, gdpPerPerson: -1 }] }, /gdpPerPerson must be between 0/);
  rejects({ polities: [{ polity: "Aland", population: 10, stocks: { unobtainium: 1 } }] }, /stocks names unknown resource "unobtainium"/);
  rejects({ polities: [{ polity: "Aland", population: 10, stocks: { metals: -1 } }] }, /stocks\.metals must be between 0/);
  rejects({ polities: [{ polity: "Aland", population: 10, stocks: { electricity: 5 } }] }, /stocks\.electricity: a flowing resource cannot start with stock/);
  rejects({ polities: [{ polity: "Aland", population: 10, equipmentStock: { tank: 1 } }] }, /equipmentStock names unknown equipment "tank"/);
  rejects({ polities: [{ polity: "Aland", population: 10, equipmentStock: { destroyer: -1 } }] }, /equipmentStock\.destroyer must be between 0/);

  // Sites.
  rejects({ polities: [{ polity: "Aland", population: 10 }], sites: {} }, /sites must be an array/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], sites: [{ id: "s1", type: "tank_factory", region: "reg-ali-1", capacity: 1 }] }, /sites\[0\] uses unknown token type "tank_factory"/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], sites: [{ id: "s1", type: "office", region: "reg-nope", capacity: 1 }] }, /sites\[0\] \(s1\) is placed on region "reg-nope", which is not on this map/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], sites: [{ id: "s1", type: "office", region: "reg-sea-1", capacity: 1 }] }, /sites\[0\] \(s1\) cannot be placed on water region "reg-sea-1"/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], sites: [{ id: "s1", type: "office", region: "", capacity: 1 }] }, /sites\[0\] \(s1\) must name a region/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], sites: [{ id: "s1", type: "office", region: "reg-ali-1", capacity: 1 }, { id: "s1", type: "office", region: "reg-ali-2", capacity: 1 }] }, /sites has a duplicate id "s1"/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], sites: [{ id: "bad id!", type: "office", region: "reg-ali-1", capacity: 1 }] }, /sites\[0\]\.id must start with a letter/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], sites: [{ type: "office", region: "reg-ali-1" }] }, /sites\[0\]\.capacity must be a finite number/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], sites: [{ type: "office", region: "reg-ali-1", capacity: -1 }] }, /sites\[0\]\.capacity must be between 0/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], sites: [{ type: "factory", region: "reg-ali-1", capacity: 1, reserve: 10 }] }, /declares a reserve, but token type "factory" is not a source/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], sites: [{ type: "metal_mine", region: "reg-ali-1", capacity: 1, reserve: -5 }] }, /reserve must be between 0/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], sites: [{ type: "office", region: "reg-ali-1", capacity: 1, owner: "Nowhere" }] }, /is owned by unknown polity "Nowhere"/);
  assert.equal(
    buildModernEconomyDefinition(facts, { polities: [{ polity: "Aland", population: 10 }], sites: [{ type: "office", region: "reg-ali-1", capacity: 1, label: "L".repeat(120) }] }).tokens.instances[0].label.length,
    80,
    "over-long site labels are trimmed to the schema label limit like the normalizer does",
  );

  // Modern block overrides.
  rejects({ polities: [{ polity: "Aland", population: 10 }], modern: { retoolTick: 2 } }, /Unknown modern option "retoolTick"/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], modern: { workersPerIC: 0 } }, /modern\.workersPerIC must be greater than 0/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], modern: { peoplePerOfficeCapacity: 0 } }, /modern\.peoplePerOfficeCapacity must be greater than 0/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], modern: { gdpPerPerson: -1 } }, /modern\.gdpPerPerson must be between 0/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], modern: { wageShare: 11 } }, /modern\.wageShare must be between 0 and 10/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], modern: { efficiencyStart: Number.NaN } }, /modern\.efficiencyStart must be a finite number/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], modern: { retoolTicks: -1 } }, /modern\.retoolTicks must be between 0/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], modern: { retoolTicks: 121 } }, /modern\.retoolTicks must be between 0 and 120/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], modern: { captureDestructionChance: -0.01 } }, /modern\.captureDestructionChance must be between 0 and 1/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], modern: { captureDestructionChance: 1.01 } }, /modern\.captureDestructionChance must be between 0 and 1/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], modern: { captureDestructionChance: Number.NaN } }, /modern\.captureDestructionChance must be a finite number/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], modern: { captureDestructionChance: "always" } }, /modern\.captureDestructionChance must be a finite number/);
  for (const chance of [0, 0.25, 1]) {
    assert.equal(
      buildModernEconomyDefinition(facts, { polities: [{ polity: "Aland", population: 10 }], modern: { captureDestructionChance: chance } }).modern.captureDestructionChance,
      chance,
      `captureDestructionChance ${chance} is accepted at the inclusive bounds`,
    );
  }
  assert.equal(
    buildModernEconomyDefinition(facts, { polities: [{ polity: "Aland", population: 10 }], modern: { retoolTicks: 2.9 } }).modern.retoolTicks,
    2,
    "retoolTicks is truncated to a whole number of ticks like the normalizer",
  );
  rejects({ polities: [{ polity: "Aland", population: 10 }], modern: { gdpPerPersonByPolity: { Nowhere: 1 } } }, /modern\.gdpPerPersonByPolity names unknown polity "Nowhere"/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], modern: { gdpPerPersonByPolity: { Aland: -1 } } }, /modern\.gdpPerPersonByPolity\.Aland must be between 0/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], modern: { initialStockpileByPolity: { Nowhere: { destroyer: 1 } } } }, /modern\.initialStockpileByPolity names unknown polity "Nowhere"/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], modern: { initialStockpileByPolity: { Aland: { tank: 1 } } } }, /initialStockpileByPolity\.Aland names unknown equipment "tank"/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], modern: { initialStockpileByPolity: { Aland: { destroyer: -1 } } } }, /initialStockpileByPolity\.Aland\.destroyer must be between 0/);

  // Fiscal overrides.
  rejects({ polities: [{ polity: "Aland", population: 10 }], fiscal: { taxRate: 0.3, incomeTax: 0.1 } }, /Unknown fiscal option "incomeTax"/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], fiscal: { taxRate: 1.5 } }, /fiscal\.defaultTaxRate must be between 0 and 1/);
  rejects({ polities: [{ polity: "Aland", population: 10 }], fiscal: { monthlyInterestRate: 2 } }, /fiscal\.monthlyInterestRate must be between 0 and 1/);

  // Equipment overrides.
  const base = { polities: [{ polity: "Aland", population: 10 }] };
  const withEquipment = (equipment) => ({ ...base, equipment });
  const widget = { id: "widget", label: "Widget", category: "part", issue: "1 unit", icDays: 2, manpower: 1, inputs: { metals: 1 }, outputKind: "stockpile" };
  rejects(withEquipment([]), /modern\.equipment must be a non-empty array/);
  rejects(withEquipment({}), /modern\.equipment must be a non-empty array/);
  rejects(withEquipment([widget, { ...widget }]), /modern\.equipment has a duplicate id "widget"/);
  rejects(withEquipment([{ ...widget, id: "bad id!" }]), /modern\.equipment\[0\]\.id must start with a letter/);
  rejects(withEquipment([{ ...widget, icDays: 0 }]), /modern\.equipment\[0\]\.icDays must be greater than 0/);
  rejects(withEquipment([{ ...widget, icDays: -1 }]), /modern\.equipment\[0\]\.icDays must be between 0 and/);
  rejects(withEquipment([{ ...widget, manpower: -1 }]), /modern\.equipment\[0\]\.manpower must be between 0/);
  rejects(withEquipment([{ ...widget, inputs: { unobtainium: 1 } }]), /modern\.equipment\[0\] \(widget\) inputs unknown resource "unobtainium"/);
  rejects(withEquipment([{ ...widget, inputs: { metals: -1 } }]), /modern\.equipment\[0\]\.inputs\.metals must be between 0/);
  rejects(withEquipment([{ ...widget, outputKind: "flow" }]), /modern\.equipment\[0\] \(widget\) outputKind must be "stockpile" or "resource"/);
  rejects(withEquipment([{ ...widget, outputKind: "resource" }]), /modern\.equipment\[0\] \(widget\) outputKind "resource" needs a declared outputResource/);
  rejects(withEquipment([{ ...widget, outputKind: "resource", outputResource: "gold" }]), /needs a declared outputResource \(got "gold"\)/);
  rejects(withEquipment([{ ...widget, outputResource: "parts" }]), /modern\.equipment\[0\] \(widget\) may only name outputResource when outputKind is "resource"/);
  rejects(withEquipment([{ ...widget, label: "" }]), /modern\.equipment\[0\]\.label must not be empty/);
  rejects(withEquipment([{ ...widget, issue: "" }]), /modern\.equipment\[0\]\.issue must not be empty/);

  // Zero inputs and zero stockpile entries are omitted, matching the normalizer.
  const zeroed = buildModernEconomyDefinition(facts, {
    polities: [{ polity: "Aland", population: 10, equipmentStock: { widget: 0, gadget: 4 } }],
    equipment: [
      { ...widget, inputs: { metals: 0, parts: 2 } },
      { id: "gadget", label: "Gadget", category: "part", issue: "1 gadget", icDays: 0.25, manpower: 0, inputs: { parts: 0.5 }, outputKind: "stockpile" },
    ],
  });
  assert.deepEqual(zeroed.modern.equipment[0].inputs, { parts: 2 });
  assert.deepEqual(zeroed.modern.initialStockpileByPolity, { Aland: { gadget: 4 } });
});

test("the built definition is accepted by normalizeEconomyDefinition once modern normalization lands", (t) => {
  const built = buildModernEconomyDefinition(facts, fixtureOptions());
  const { normalized, pending, reason } = tryNormalize(built);
  if (pending) {
    t.skip(`engine-core modern normalization is not available yet: ${reason}`);
    return;
  }
  assert.equal(isNormalizedEconomyDefinition(normalized), true);
  assert.ok(normalized.modern, "the modern block survives normalization");
  assert.equal(normalized.id, built.id);
  assert.deepEqual(normalized.resources, built.resources);
  assert.deepEqual(normalized.polities, built.polities);
  assert.deepEqual(normalized.fiscal, built.fiscal);
  assert.equal(normalized.labor.participation, 1);
  assert.deepEqual(normalized.sectors, []);
  assert.deepEqual(normalized.regions, {});
  assert.equal(normalized.trade.enabled, false);
  assert.equal(normalized.trade.maxExportShare, 0);
  assert.deepEqual(normalized.tokens.instances, built.tokens.instances, "instances survive normalization unchanged");

  const roles = Object.fromEntries(normalized.tokens.types.map((type) => [type.id, type.role]));
  assert.deepEqual(roles, {
    office: "office",
    welfare: "welfare",
    factory: "factory",
    power: "transform",
    metal_mine: "source",
    rare_mine: "source",
    onshore_rig: "source",
    offshore_rig: "source",
  });
  for (const builtType of built.tokens.types) {
    const type = normalized.tokens.types.find((candidate) => candidate.id === builtType.id);
    assert.ok(type, `token type ${builtType.id} survives normalization`);
    assert.equal(type.markerKind, builtType.markerKind, `${builtType.id}.markerKind`);
    assert.equal(type.coastalOnly, builtType.coastalOnly, `${builtType.id}.coastalOnly survives normalization`);
    assert.equal(type.output, builtType.output, `${builtType.id}.output`);
    assert.equal(type.outputPerCapacity, builtType.outputPerCapacity, `${builtType.id}.outputPerCapacity`);
    assert.deepEqual(type.inputs, builtType.inputs, `${builtType.id}.inputs`);
    assert.deepEqual(type.construction, builtType.construction, `${builtType.id}.construction survives normalization`);
    assert.equal(type.laborPerCapacity, builtType.laborPerCapacity, `${builtType.id}.laborPerCapacity`);
    assert.equal(type.priority, builtType.priority, `${builtType.id}.priority`);
    assert.equal(type.buildCost, builtType.buildCost, `${builtType.id}.buildCost`);
    assert.equal(type.buildTicks, builtType.buildTicks, `${builtType.id}.buildTicks`);
  }

  const modern = normalized.modern;
  assert.equal(modern.peoplePerOfficeCapacity, 50000);
  assert.equal(modern.gdpPerPerson, 20000);
  assert.equal(modern.wageShare, 0.55);
  assert.equal(modern.workersPerIC, 50);
  assert.equal(modern.workDaysPerTick, 30);
  assert.equal(modern.efficiencyStart, 0.5);
  assert.equal(modern.efficiencyGainPerTick, 0.08);
  assert.equal(modern.retoolTicks, 2);
  assert.equal(modern.welfareCoveragePerToken, 250000);
  assert.equal(modern.baseGrowthRate, 0.0005);
  assert.equal(modern.welfareGrowthBonus, 0.001);
  assert.equal(modern.captureDestructionChance, 0.25, "old definitions without captureDestructionChance normalize to 0.25");
  assert.deepEqual(modern.gdpPerPersonByPolity, { Aland: 30000, Borland: 18000 });
  assert.deepEqual(modern.initialStockpileByPolity, { Aland: { destroyer: 1, parts: 50 } });
  assert.equal(modern.equipment.length, 90);
  assert.deepEqual(modern.equipment.map((item) => item.id), MODERN_EQUIPMENT.map((item) => item.id));
  for (const builtItem of built.modern.equipment) {
    const item = modern.equipment.find((candidate) => candidate.id === builtItem.id);
    assert.equal(item.icDays, builtItem.icDays, `${builtItem.id}.icDays`);
    assert.equal(item.manpower, builtItem.manpower, `${builtItem.id}.manpower`);
    assert.equal(item.outputKind, builtItem.outputKind, `${builtItem.id}.outputKind`);
    assert.equal(item.outputResource, builtItem.outputResource, `${builtItem.id}.outputResource`);
    for (const [resource, amount] of Object.entries(builtItem.inputs)) {
      assert.equal(item.inputs[resource], amount, `${builtItem.id}.inputs.${resource}`);
    }
  }
  const parts = modern.equipment.find((item) => item.id === "parts");
  assert.equal(parts.outputKind, "resource");
  assert.equal(parts.outputResource, "parts");
  assert.deepEqual(parts.inputs, { metals: 2, rare_materials: 0.2 });

  // Normalizing the normalizer's own output is a fixed point.
  assert.deepEqual(normalizeEconomyDefinition(normalized, { mapFacts: facts }), normalized, "normalization of the built definition is idempotent");
  // A JSON round trip is accepted too.
  const roundTripped = tryNormalize(JSON.parse(JSON.stringify(built)));
  assert.equal(roundTripped.pending, false);
  assert.equal(roundTripped.normalized.id, built.id);
});

test("smoke tick: the modern preset runs one deterministic tick once engine-core is ready", async (t) => {
  const smokeOptions = {
    id: "modern-smoke-v1",
    polities: [
      { polity: "Aland", population: 60000, treasury: 5_000_000_000, gdpPerPerson: 30000, equipmentStock: { destroyer: 1 } },
    ],
    sites: [
      { id: "s-office", type: "office", region: "reg-ali-1", capacity: 2 },
      { id: "s-power", type: "power", region: "reg-ali-1", capacity: 1 },
      { id: "s-metal", type: "metal_mine", region: "reg-ali-2", capacity: 1, reserve: 50000 },
      { id: "s-rare", type: "rare_mine", region: "reg-ali-3", capacity: 1, reserve: 50000 },
      { id: "s-oil", type: "onshore_rig", region: "reg-ali-4", capacity: 1, reserve: 50000 },
      { id: "s-welfare", type: "welfare", region: "reg-ali-1", capacity: 1 },
      { id: "s-factory", type: "factory", region: "reg-ali-2", capacity: 10 },
    ],
  };
  const definition = buildModernEconomyDefinition(facts, smokeOptions);
  const { normalized, pending, reason } = tryNormalize(definition);
  if (pending) {
    t.skip(`engine-core modern normalization is not available yet: ${reason}`);
    return;
  }
  if (!normalized.modern) {
    t.skip("the economy normalizer does not preserve the modern block yet");
    return;
  }

  const { createEconomyState } = await import("./state.js");
  const { tickEconomy } = await import("./tick.js");
  let state;
  try {
    state = createEconomyState(definition, { startDate: "2030-01-01" });
  } catch (error) {
    if (isPendingNormalizer(error)) {
      t.skip(`engine-core modern state is not available yet: ${error.message}`);
      return;
    }
    throw error;
  }
  assert.ok(state.modern, "createEconomyState seeds state.modern");
  assert.deepEqual(state.modern.lines, {});
  assert.ok(state.modern.polities?.Aland, "modern polity row is seeded");
  assert.equal(typeof state.modern.polities.Aland.stockpile, "object");
  assert.equal(state.modern.polities.Aland.stockpile.destroyer, 1, "the initial equipment stockpile is seeded");

  // Run a parts line on the factory pool so the smoke covers token execution,
  // the factory workforce and the parts recipe chain in one tick.
  const commands = [{ type: "setLine", polity: "Aland", product: "parts", ic: 10 }];
  const first = tickEconomy({ definition, state, mapFacts: facts, mode: "constrained", date: "2030-02-01", commands });
  assert.equal(first.state.ticks, 1);
  assert.ok(first.report?.modern, "report carries the modern block");
  const row = first.state.modern.polities.Aland;
  assert.ok(row, "modern polity row exists after the tick");
  const stocks = first.state.polities.Aland.stocks;
  assert.ok(stocks.metals > 200000, `metal mine produced and the parts line consumed some (metals ${stocks.metals})`);
  assert.ok(stocks.rare_materials > 20000, `rare mine produced and the parts line consumed some (rare ${stocks.rare_materials})`);
  assert.ok(stocks.fuel > 50000, `onshore rig produced fuel and the power plant burned some (fuel ${stocks.fuel})`);
  assert.ok(stocks.parts > 30000, `parts line produced parts from metals and rare materials (parts ${stocks.parts})`);
  assert.equal(stocks.electricity, 0, "electricity is a non-storable flow and is cleared after the tick");
  assert.ok(row.officeWorkers > 0, "office workers are assigned");
  assert.ok(row.gdpMonthly > 0, "offices produce monthly GDP");
  assert.ok(row.welfare.coverage > 0, "staffed welfare covers part of the population");
  assert.ok(row.welfare.populationAfter >= 60000, "population does not shrink");
  assert.equal(row.factory.capacityIC, 10, "the factory contributes 10 IC/day of capacity");
  assert.equal(row.factory.allocatedIC, 10, "the parts line allocates 10 IC/day");
  assert.equal(row.factory.workers, 500, "the factory staffs 10 IC/day at 50 workers per IC");
  const line = first.state.modern.lines["line-parts-1"];
  assert.ok(line, "the parts line exists with the deterministic id line-parts-1");
  assert.equal(line.product, "parts");
  assert.equal(line.icAllocated, 10);
  assert.ok(line.last.workICDays > 0, "the parts line did work this tick");
  assert.ok(line.last.outputUnits > 0, "the parts line produced at least one unit of parts");
  assert.equal(line.last.outputResource, "parts");
  assert.ok(line.progressICDays >= 0 && line.progressICDays < 0.5, "completed units are deducted from line progress");
  assert.ok(line.efficiency > 0.5, "the line efficiency ramped up after working");
  assert.ok(line.last.inputs.metals > 0 && line.last.inputs.rare_materials > 0, "the parts line consumed metals and rare materials");
  assert.deepEqual(first.report.modern, first.state.modern, "report.modern mirrors state.modern");

  // Offices consume generic inputs: the grid's 1,000 MWh covers the office's
  // 10 MWh per capacity (capacity 2), so the office runs at full capacity.
  const officeToken = first.state.tokens["s-office"];
  assert.equal(officeToken.flows.capacityUsed, 2, "the powered office runs at full capacity");
  assert.equal(officeToken.flows.inputs.electricity, 20, "the office consumed 10 MWh per capacity");
  assert.equal(officeToken.flows.lostToInputs.electricity, 0, "the power plant covered office electricity demand");

  // The tick is pure/deterministic: a fresh identical state gives an identical result.
  const second = tickEconomy({
    definition,
    state: createEconomyState(definition, { startDate: "2030-01-01" }),
    mapFacts: facts,
    mode: "constrained",
    date: "2030-02-01",
    commands,
  });
  assert.deepEqual(second, first, "the modern tick is deterministic");
});
