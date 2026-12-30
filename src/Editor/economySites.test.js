/*! Open Megalomania — editor economy sites tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Editor/economySites.test.js
//
// Feature bindings (feature.economySite) are folded into the scenario's economy
// definition as tokens.instances on export. These tests pin the pure helpers:
// the token-type lookup the panel/popup use, id sanitising, owner/reserve
// semantics, and the merge that keeps hand-authored tokens and drops stale
// feature-managed ones.

import test from "node:test";
import assert from "node:assert/strict";

import { ID_PATTERN } from "../engine/economy/schema.js";
import { normalizeEconomyDefinition } from "../engine/economy/definitions.js";
import {
  FEATURE_TOKEN_ID_PREFIX,
  applyEconomySitesToDefinition,
  buildTokenInstancesFromFeatures,
  defaultEconomySiteForType,
  economySiteTokenId,
  isFeatureManagedTokenId,
  markerKindForTokenType,
  normalizeEconomySiteInput,
  normalizeTokenId,
  tokenTypesForEditor,
} from "./economySites.js";

// A legacy (source/transform) definition: valid under the engine normalizer
// before and after the modern roles arrive.
const legacyDefinition = () => ({
  version: 1,
  id: "editor-legacy",
  label: "Editor legacy economy",
  resources: [{ id: "grain", label: "Grain", unit: "t" }, { id: "fuel", label: "Fuel", unit: "t" }],
  sectors: [],
  polities: [{ polity: "Aland", population: 1000, treasury: 100 }],
  tokens: {
    types: [
      { id: "farm", label: "Farm", role: "source", output: "grain", outputPerCapacity: 10, inputs: [] },
      { id: "fuelworks", label: "Fuel works", role: "transform", output: "fuel", outputPerCapacity: 5, inputs: [{ resource: "grain", perCapacity: 1 }] },
    ],
    instances: [],
  },
});

// A modern-roles definition used only by helpers that do NOT call the engine
// normalizer (the merge keeps raw JSON; the game normalises on load).
const modernDefinition = () => ({
  version: 1,
  id: "editor-modern",
  label: "Editor modern economy",
  resources: [
    { id: "metals", label: "Metals", unit: "t" },
    { id: "rare_materials", label: "Rare materials", unit: "t" },
    { id: "fuel", label: "Fuel", unit: "t" },
    { id: "parts", label: "Parts", unit: "t" },
    { id: "electricity", label: "Electricity", unit: "MWh", storable: false },
  ],
  sectors: [],
  polities: [{ polity: "Aland", population: 1000, treasury: 100 }],
  tokens: {
    types: [
      { id: "metal_mine", label: "Metal mine", role: "source", output: "metals", outputPerCapacity: 50, inputs: [] },
      { id: "rare_mine", label: "Rare mine", role: "source", output: "rare_materials", outputPerCapacity: 5, inputs: [] },
      { id: "oilfield", label: "Oilfield", role: "source", output: "fuel", outputPerCapacity: 20, inputs: [] },
      { id: "power", label: "Power plant", role: "transform", output: "electricity", outputPerCapacity: 10, inputs: [] },
      { id: "factory", label: "Factory", role: "factory", output: "", outputPerCapacity: 0, inputs: [{ resource: "electricity", perCapacity: 2 }], markerKind: "factory" },
      { id: "office", label: "Office", role: "office", output: "", outputPerCapacity: 0, inputs: [] },
      { id: "welfare", label: "Welfare", role: "welfare", output: "", outputPerCapacity: 0, inputs: [{ resource: "electricity", perCapacity: 1 }] },
    ],
    instances: [
      { id: "hand-authored", type: "metal_mine", label: "Hand-authored mine", region: "r1", capacity: 3, reserve: 500 },
    ],
  },
});

test("tokenTypesForEditor reads the attached definition's token types, and says why when it cannot", () => {
  assert.deepEqual(tokenTypesForEditor(null), { types: [], error: "" });
  assert.deepEqual(tokenTypesForEditor(undefined), { types: [], error: "" });
  const ok = tokenTypesForEditor(legacyDefinition());
  assert.equal(ok.error, "");
  assert.deepEqual(ok.types.map((type) => type.id), ["farm", "fuelworks"]);
  assert.equal(ok.types[0].role, "source");
  assert.equal(ok.types[1].output, "fuel");

  // Modern roles (office, welfare, factory) come back with their fields too.
  const modern = tokenTypesForEditor(modernDefinition());
  assert.equal(modern.error, "");
  assert.deepEqual(modern.types.map((type) => [type.id, type.role]), [
    ["metal_mine", "source"],
    ["rare_mine", "source"],
    ["oilfield", "source"],
    ["power", "transform"],
    ["factory", "factory"],
    ["office", "office"],
    ["welfare", "welfare"],
  ]);
  assert.equal(modern.types.find((type) => type.id === "factory").markerKind, "factory");

  const broken = tokenTypesForEditor({ id: "broken", resources: [] });
  assert.deepEqual(broken.types, []);
  assert.ok(broken.error.length > 0, "an unreadable definition reports its validation error");
  assert.deepEqual(tokenTypesForEditor([]), { types: [], error: "" });
});

test("economySiteTokenId makes a stable, valid token id from a feature id", () => {
  assert.equal(economySiteTokenId({ id: "feat_1" }), "site-feat_1");
  assert.equal(economySiteTokenId({ id: "feat-1" }), "site-feat-1");
  const messy = economySiteTokenId({ id: "feat a/b!é" });
  assert.match(messy, ID_PATTERN);
  assert.ok(messy.startsWith(FEATURE_TOKEN_ID_PREFIX), "editor feature ids keep the feature-managed prefix");
  assert.equal(economySiteTokenId({ id: "123" }), "site-123");
  assert.match(economySiteTokenId({ id: "123" }), ID_PATTERN);
  assert.equal(economySiteTokenId({}), "site-feature");
  assert.equal(economySiteTokenId(null), "site-feature");
  const long = economySiteTokenId({ id: `feat_${"x".repeat(120)}` });
  assert.equal(long.length, 48);
  assert.match(long, ID_PATTERN);
  assert.equal(isFeatureManagedTokenId("site-feat_1"), true);
  assert.equal(isFeatureManagedTokenId("hand-authored"), false);
});

test("normalizeTokenId cleans a custom id to the engine pattern, or drops it", () => {
  assert.equal(normalizeTokenId("mine-1"), "mine-1");
  assert.equal(normalizeTokenId(" site-feat_x "), "site-feat_x");
  assert.equal(normalizeTokenId("9 mine!"), "site-9-mine");
  assert.equal(normalizeTokenId("!!!"), "");
  assert.equal(normalizeTokenId(""), "");
  assert.equal(normalizeTokenId(null), "");
  const long = normalizeTokenId("mine-" + "y".repeat(80));
  assert.equal(long.length, 48);
  assert.match(long, ID_PATTERN);
});

test("normalizeEconomySiteInput keeps a source's reserve and drops it for a building", () => {
  const source = { id: "metal_mine", role: "source" };
  const cleaned = normalizeEconomySiteInput(
    { type: "metal_mine", capacity: "2.5", reserve: "100", label: "  My mine  ", tokenId: " mine_1 " },
    { type: source },
  );
  assert.deepEqual(cleaned, { type: "metal_mine", capacity: 2.5, reserve: 100, label: "My mine", tokenId: "mine_1" });

  const building = { id: "factory", role: "factory" };
  assert.deepEqual(
    normalizeEconomySiteInput({ type: "factory", capacity: 2, reserve: 50, ownerExplicit: true }, { type: building }),
    { type: "factory", capacity: 2, ownerExplicit: true },
  );
  assert.equal("reserve" in normalizeEconomySiteInput({ type: "factory", capacity: 2, reserve: 50 }, { type: building }), false);
  assert.deepEqual(
    normalizeEconomySiteInput({ type: "factory", capacity: 0 }, { type: building }),
    { type: "factory", capacity: 0 },
    "zero capacity is accepted here; the popup's input keeps its own min",
  );
  // The type is checked against the one the caller is normalising for.
  assert.equal(normalizeEconomySiteInput({ type: "farm", capacity: 2 }, { type: building }), null);
  // No reserve on a source is valid: the source is simply unbounded.
  assert.deepEqual(normalizeEconomySiteInput({ type: "metal_mine", capacity: 1 }, { type: source }), { type: "metal_mine", capacity: 1 });
  // ownerExplicit is only stored when true.
  assert.deepEqual(normalizeEconomySiteInput({ type: "metal_mine", capacity: 1, ownerExplicit: false }, { type: source }), { type: "metal_mine", capacity: 1 });
  // Without a type record the binding still cleans; reserve is kept when given.
  assert.deepEqual(normalizeEconomySiteInput({ type: "power", capacity: 3, reserve: 10 }), { type: "power", capacity: 3, reserve: 10 });
});

test("normalizeEconomySiteInput refuses unusable bindings", () => {
  const source = { id: "metal_mine", role: "source" };
  assert.equal(normalizeEconomySiteInput(null, { type: source }), null);
  assert.equal(normalizeEconomySiteInput("nope", { type: source }), null);
  assert.equal(normalizeEconomySiteInput([], { type: source }), null);
  assert.equal(normalizeEconomySiteInput({ type: "metal_mine" }, { type: source }), null, "capacity is required");
  assert.equal(normalizeEconomySiteInput({ type: "metal_mine", capacity: "abc" }, { type: source }), null);
  assert.equal(normalizeEconomySiteInput({ type: "metal_mine", capacity: -1 }, { type: source }), null);
  assert.equal(normalizeEconomySiteInput({ type: "metal_mine", capacity: 1, reserve: -5 }, { type: source }), null);
  assert.equal(normalizeEconomySiteInput({ type: "metal_mine", capacity: 1, reserve: "much" }, { type: source }), null);
  assert.equal(normalizeEconomySiteInput({ type: "9bad", capacity: 1 }), null);
  assert.equal(normalizeEconomySiteInput({ capacity: 1 }), null);
});

test("defaultEconomySiteForType starts sources with a reserve and buildings without one", () => {
  assert.deepEqual(defaultEconomySiteForType({ id: "metal_mine", role: "source" }), { type: "metal_mine", capacity: 1, reserve: 100 });
  assert.deepEqual(defaultEconomySiteForType({ id: "factory", role: "factory" }), { type: "factory", capacity: 1 });
  assert.deepEqual(defaultEconomySiteForType({ id: "office", role: "office" }), { type: "office", capacity: 1 });
  assert.equal(defaultEconomySiteForType({}), null);
  assert.equal(defaultEconomySiteForType(null), null);
});

test("markerKindForTokenType picks the icon kind from markerKind, role or output", () => {
  assert.equal(markerKindForTokenType({ markerKind: "custom-glyph", role: "source", output: "metals" }), "custom-glyph");
  assert.equal(markerKindForTokenType({ role: "office" }), "office district");
  assert.equal(markerKindForTokenType({ role: "welfare" }), "welfare site");
  assert.equal(markerKindForTokenType({ role: "factory" }), "factory");
  assert.equal(markerKindForTokenType({ role: "source", output: "metals" }), "mine");
  assert.equal(markerKindForTokenType({ role: "source", output: "rare_materials" }), "mine");
  assert.equal(markerKindForTokenType({ role: "source", output: "fuel" }), "oil field");
  assert.equal(markerKindForTokenType({ role: "source", output: "grain" }), "landmark");
  assert.equal(markerKindForTokenType({ role: "transform", output: "electricity" }), "power plant");
  assert.equal(markerKindForTokenType({ role: "transform", output: "parts" }), "landmark");
  assert.equal(markerKindForTokenType({}), "landmark");
  assert.equal(markerKindForTokenType(null), "landmark");
});

test("buildTokenInstancesFromFeatures folds feature sites into tokens.instances and keeps hand-authored rows", () => {
  const definition = modernDefinition();
  definition.tokens.instances.push(
    { id: "site-feat_deleted", type: "metal_mine", region: "r1", capacity: 1 },
    { id: "site-other", type: "power", region: "r2", capacity: 2 },
  );
  const before = JSON.parse(JSON.stringify(definition));
  const features = [
    { id: "feat_mine", name: "Alder Mine", regionId: "r1", owner: "Aland", economySite: { type: "metal_mine", capacity: 4, reserve: 250 } },
    { id: "feat_rare", name: "Rare Pit", regionId: "r2", owner: "Aland", economySite: { type: "rare_mine", capacity: 2 } },
    { id: "feat_oil", name: "North Oil", regionId: "r3", owner: "Aland", economySite: { type: "oilfield", capacity: 2, reserve: 100 } },
    { id: "feat_power", name: "River Power", regionId: "r4", owner: "Aland", economySite: { type: "power", capacity: 6 } },
    { id: "feat_factory", name: "Parts Works", regionId: "r5", owner: "Aland", economySite: { type: "factory", capacity: 5 } },
    { id: "feat_office", name: "Civic Offices", regionId: "r1", economySite: { type: "office", capacity: 3 } },
    { id: "feat_no_region", name: "At Sea", regionId: "", economySite: { type: "welfare", capacity: 1 } },
    { id: "feat_unknown", name: "Reactor", regionId: "r1", economySite: { type: "martian_reactor", capacity: 1 } },
  ];
  const fresh = buildTokenInstancesFromFeatures(features, definition);
  assert.deepEqual(definition, before, "the source definition keeps only what it came with");
  assert.deepEqual(fresh.tokens.types, definition.tokens.types, "token types are carried through untouched");
  assert.deepEqual(fresh.tokens.instances.map((instance) => instance.id), [
    "hand-authored",
    "site-other",
    "site-feat_mine",
    "site-feat_rare",
    "site-feat_oil",
    "site-feat_power",
    "site-feat_factory",
    "site-feat_office",
  ]);
  const byId = Object.fromEntries(fresh.tokens.instances.map((instance) => [instance.id, instance]));
  assert.deepEqual(byId["site-feat_mine"], { id: "site-feat_mine", type: "metal_mine", label: "Alder Mine", region: "r1", capacity: 4, reserve: 250 });
  assert.equal("owner" in byId["site-feat_mine"], false, "resource nodes follow the land");
  assert.equal("owner" in byId["site-feat_rare"], false);
  assert.equal("reserve" in byId["site-feat_rare"], false, "a source with no reserve stays unbounded");
  assert.equal("owner" in byId["site-feat_oil"], false);
  assert.deepEqual(byId["site-feat_power"], { id: "site-feat_power", type: "power", label: "River Power", region: "r4", capacity: 6, owner: "Aland" });
  assert.deepEqual(byId["site-feat_factory"], { id: "site-feat_factory", type: "factory", label: "Parts Works", region: "r5", capacity: 5, owner: "Aland" });
  assert.equal("owner" in byId["site-feat_office"], false, "a building with no holder follows the land");
  assert.equal(fresh.tokens.instances.some((instance) => instance.id === "site-feat_no_region"), false);
  assert.equal(fresh.tokens.instances.some((instance) => instance.id === "site-feat_unknown"), false);

  // The merged modern definition is what the game normalises on load.
  const normalized = normalizeEconomyDefinition(fresh);
  const normalizedById = Object.fromEntries(normalized.tokens.instances.map((instance) => [instance.id, instance]));
  assert.equal(normalizedById["site-feat_mine"].owner, "");
  assert.equal(normalizedById["site-feat_power"].owner, "Aland");
  assert.equal(normalizedById["site-feat_factory"].owner, "Aland");
  assert.equal(normalizedById["hand-authored"].label, "Hand-authored mine");
});

test("a merge of legacy token types normalises cleanly for the game", () => {
  const definition = legacyDefinition();
  const features = [
    { id: "feat_farm", name: "Alder Farm", regionId: "r1", owner: "Aland", economySite: { type: "farm", capacity: 6, reserve: 300 } },
    { id: "feat_fuel", name: "River Fuel", regionId: "r2", owner: "Aland", economySite: { type: "fuelworks", capacity: 2 } },
  ];
  const seedDefinition = applyEconomySitesToDefinition(definition, features);
  const normalized = normalizeEconomyDefinition(seedDefinition);
  const byId = Object.fromEntries(normalized.tokens.instances.map((instance) => [instance.id, instance]));
  assert.deepEqual(byId["site-feat_farm"], {
    id: "site-feat_farm",
    type: "farm",
    label: "Alder Farm",
    owner: "",
    region: "r1",
    capacity: 6,
    reserve: 300,
    variables: {},
    links: [],
  });
  assert.equal(byId["site-feat_fuel"].owner, "Aland", "a building stays with the holder");
  assert.equal(byId["site-feat_fuel"].region, "r2");
  assert.deepEqual(normalizeEconomyDefinition(normalized), normalized, "the exported definition is idempotent");
});

test("custom token ids and labels replace their own rows; ownerExplicit forces a holder", () => {
  const definition = modernDefinition();
  definition.tokens.instances.push({ id: "custom-power", type: "power", label: "Old custom", region: "r1", capacity: 1 });
  const features = [
    { id: "feat_power", name: "River Power", regionId: "r4", owner: "Aland", economySite: { type: "power", capacity: 3, tokenId: "custom-power", label: "The Big Dam" } },
    { id: "feat_mine", name: "Alder Mine", regionId: "r1", owner: "Aland", economySite: { type: "metal_mine", capacity: 4, ownerExplicit: true } },
    { id: "feat_named", name: "Ignored feature name", regionId: "r2", owner: "Aland", economySite: { type: "factory", capacity: 1, label: "Renamed Works" } },
  ];
  const merged = buildTokenInstancesFromFeatures(features, definition);
  const byId = Object.fromEntries(merged.tokens.instances.map((instance) => [instance.id, instance]));
  assert.deepEqual(byId["custom-power"], { id: "custom-power", type: "power", label: "The Big Dam", region: "r4", capacity: 3, owner: "Aland" });
  assert.equal(byId["site-feat_mine"].owner, "Aland", "ownerExplicit keeps a source with its holder");
  assert.equal(byId["site-feat_named"].label, "Renamed Works", "a binding label overrides the feature name");

  // A feature unbound or deleted takes its default site-feat token with it.
  const without = buildTokenInstancesFromFeatures(features.filter((feature) => feature.id !== "feat_mine"), definition);
  assert.equal(without.tokens.instances.some((instance) => instance.id === "site-feat_mine"), false);
  assert.equal(without.tokens.instances.some((instance) => instance.id === "site-feat_named"), true);
  // A custom-id feature unbound leaves no site-feat token either.
  const withoutCustom = buildTokenInstancesFromFeatures(features.filter((feature) => feature.id !== "feat_power"), definition);
  assert.equal(withoutCustom.tokens.instances.some((instance) => instance.id === "site-feat_power"), false);
});

test("duplicate feature token ids keep the first; missing tokens or definition behave", () => {
  const definition = {
    ...modernDefinition(),
    tokens: {
      types: modernDefinition().tokens.types,
    },
  };
  const features = [
    { id: "feat_a", name: "First", regionId: "r1", economySite: { type: "power", capacity: 1, tokenId: "shared" } },
    { id: "feat_b", name: "Second", regionId: "r2", economySite: { type: "power", capacity: 2, tokenId: "shared" } },
  ];
  const merged = buildTokenInstancesFromFeatures(features, definition);
  assert.deepEqual(merged.tokens.instances.map((instance) => [instance.id, instance.label, instance.capacity]), [["shared", "First", 1]]);

  assert.equal(buildTokenInstancesFromFeatures(features, null), null);
  assert.equal(applyEconomySitesToDefinition(null, features), null);
  const bare = { id: "bare", resources: [], polities: [] };
  const withSite = buildTokenInstancesFromFeatures([{ id: "feat_x", name: "X", regionId: "r9", economySite: { type: "power", capacity: 1 } }], bare);
  assert.deepEqual(withSite.tokens, { instances: [] }, "no declared token types means no site is exported");
  const noTokens = { id: "empty", resources: [], polities: [] };
  assert.deepEqual(buildTokenInstancesFromFeatures([], noTokens).tokens, { instances: [] });
});
