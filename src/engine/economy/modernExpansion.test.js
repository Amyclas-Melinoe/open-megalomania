/*! Open Megalomania — fork engine: expansion/retool construction jobs + completion events tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
import test from "node:test";
import assert from "node:assert/strict";
import { ID_PATTERN, LIMITS } from "./schema.js";
import { buildMapFacts } from "../map/mapFacts.js";
import { SYNTHETIC_WORLD, syntheticRegionsFeatureCollection } from "../map/syntheticMap.js";
import { normalizeEconomyDefinition } from "./definitions.js";
import { createEconomyState, normalizeEconomyState } from "./state.js";
import { tickEconomy } from "./tick.js";
import { validateLedgerCommands, applyLedgerCommands, LEDGER_COMMAND_TYPES } from "./commands.js";
import { forecastEconomy, commitEconomyForecast } from "./forecast.js";

const FACTS = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });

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
      construction: { icDaysPerCapacity: 20, inputs: [{ resource: "parts", perCapacity: 1 }] },
    },
    {
      id: "factory", label: "Factory", role: "factory", markerKind: "factory", priority: 40,
      buildCost: 0, buildTicks: 0,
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
        icDaysPerCapacity: 20,
        inputs: [{ resource: "metals", perCapacity: 1 }],
        reservePerCapacity: 300000,
      },
    },
    {
      id: "oil_well", label: "Oil Well", role: "source", markerKind: "derrick", output: "fuel",
      outputPerCapacity: 100, inputs: [], laborPerCapacity: 10, priority: 80, buildCost: 0, buildTicks: 0,
      construction: {
        icDaysPerCapacity: 20,
        inputs: [{ resource: "metals", perCapacity: 1 }],
        reservePerCapacity: 500000,
      },
    },
    {
      id: "refinery", label: "Refinery", role: "transform", markerKind: "refinery", output: "parts",
      outputPerCapacity: 20, inputs: [{ resource: "metals", perCapacity: 10 }], laborPerCapacity: 10,
      priority: 50, buildCost: 0, buildTicks: 0,
      construction: { icDaysPerCapacity: 5, inputs: [{ resource: "metals", perCapacity: 1 }] },
      variables: [
        { id: "wear", label: "Wear", kind: "stock", initial: 7, unit: "pts" },
        { id: "wear_double", label: "Wear x2", kind: "derived", formula: "wear * 2", unit: "pts" },
      ],
    },
    {
      id: "works", label: "Workshop", role: "transform", markerKind: "workshop", output: "parts",
      outputPerCapacity: 10, inputs: [], laborPerCapacity: 10, priority: 50, buildCost: 0, buildTicks: 0,
    },
  ];
  return types.map((type) => ({ ...type, ...(patch[type.id] ?? {}) }));
};

const aland = (patch = {}) => ({
  polity: "Aland",
  population: 1000000,
  treasury: 1000000000,
  debt: 0,
  stocks: { metals: 100000, rare_materials: 5000, parts: 10000, fuel: 1000 },
  policies: { taxRate: 0.28, spendingPerCapita: 0 },
  ...patch,
});

const borland = (patch = {}) => ({
  polity: "Borland",
  population: 1000,
  treasury: 1000000000,
  debt: 0,
  stocks: { metals: 0, rare_materials: 0, parts: 0, fuel: 0 },
  policies: { taxRate: 0.2, spendingPerCapita: 0 },
  ...patch,
});

const clone = (value) => JSON.parse(JSON.stringify(value));

const rawModern = ({
  modern = {},
  resources = RESOURCES,
  equipment = EQUIPMENT,
  tokenTypes = defaultTokenTypes(),
  instances = [],
  polities = [aland()],
  fiscal = {},
  labor = { participation: 1 },
  tokens,
  ...rest
} = {}) => ({
  version: 1,
  id: "modern-expansion-test-v1",
  label: "Modern expansion test economy",
  mapFingerprint: FACTS.fingerprint,
  unit: { label: "Dollars", symbol: "$" },
  resources: clone(resources),
  sectors: [],
  regions: {},
  polities: clone(polities),
  demand: { perCapita: {} },
  labor,
  fiscal: {
    taxBasePerCapita: 1,
    defaultTaxRate: 0.2,
    defaultSpendingPerCapita: 0,
    maxDebtPerCapita: 0,
    monthlyInterestRate: 0,
    ...fiscal,
  },
  trade: { enabled: false, maxExportShare: 0, prices: {} },
  profiles: {},
  variables: [],
  tokens: tokens ?? { types: clone(tokenTypes), instances: clone(instances) },
  modern: modern === null ? null : { equipment: clone(equipment), ...clone(modern) },
  ...rest,
});

const build = (options = {}) => {
  const definition = normalizeEconomyDefinition(rawModern(options), { mapFacts: FACTS });
  const state = createEconomyState(definition, { startDate: "2030-01-01" });
  return { facts: FACTS, definition, state };
};

const dateAt = (tickNumber) => new Date(Date.UTC(2030, 0, 1 + 30 * tickNumber)).toISOString().slice(0, 10);
const compactDate = (date) => date.replace(/-/g, "");

const run = (fixture, tickNumber, { commands = [], mode = "constrained", state = fixture.state, round = null } = {}) => tickEconomy({
  definition: fixture.definition,
  state,
  mapFacts: fixture.facts,
  mode,
  date: dateAt(tickNumber),
  commands,
  round,
});

const fastFactoryFixture = (overrides = {}) => build({
  tokenTypes: defaultTokenTypes({
    factory: {
      id: "factory", label: "Factory", role: "factory", markerKind: "factory", priority: 40,
      buildCost: 0, buildTicks: 0,
      construction: { icDaysPerCapacity: 1, inputs: [] },
    },
  }),
  instances: [{ id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10 }],
  ...overrides,
});

const validate = (fixture, commands, state = fixture.state) => validateLedgerCommands(commands, fixture.definition, { state, mapFacts: fixture.facts });

const expectRejection = (out, pattern) => {
  assert.equal(out.commands.length, 0, `expected rejection, got ${JSON.stringify(out.commands)}`);
  assert.equal(out.rejected.length, 1);
  assert.match(out.rejected[0].reason, pattern);
  assert.deepEqual(Object.keys(out.rejected[0]).sort(), ["index", "reason", "type"]);
};

// ---------------------------------------------------------------------------
// 1. Project kinds: create, normalize, reload
// ---------------------------------------------------------------------------

test("expansion and retool projects carry kind and round-trip; unknown kinds and missing targets are dropped on normalize", () => {
  const fixture = build({
    polities: [aland(), borland()],
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10 },
      { id: "ali-mine", type: "metal_mine", region: "reg-ali-1", capacity: 2, reserve: 123456, label: "Old Mine" },
      { id: "ali-works", type: "factory", region: "reg-ali-2", capacity: 3, owner: "Aland", label: "Old Works" },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1 },
    ],
  });
  // Order all three kinds paused (ic 0) so they stay in state for inspection.
  const first = run(fixture, 1, {
    commands: [
      { type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-ali-1", capacity: 1, ic: 0 },
      { type: "orderExpansion", polity: "Aland", tokenId: "ali-mine", capacity: 2, ic: 0 },
      { type: "orderRetool", polity: "Aland", tokenId: "ali-works", tokenType: "refinery", ic: 0, label: "Refinery" },
    ],
  });
  const raw = clone(first.state);
  const expandRaw = raw.modern.constructions["expand-ali-mine-1"];
  const retoolRaw = raw.modern.constructions["retool-ali-works-1"];
  assert.equal(expandRaw.kind, "expand");
  assert.equal(retoolRaw.kind, "retool");
  assert.equal(raw.modern.constructions["build-factory-1"].kind, "build");
  assert.equal(expandRaw.tokenId, "ali-mine");
  assert.equal(expandRaw.reserve, 123456, "expansion keeps the target's reserve");
  assert.equal(retoolRaw.tokenId, "ali-works");
  assert.equal(retoolRaw.label, "Refinery", "retool label comes from the command");
  assert.equal(Object.prototype.hasOwnProperty.call(retoolRaw, "reserve"), false, "non-source retool carries no reserve");

  // Old builds with no kind default to build.
  delete raw.modern.constructions["build-factory-1"].kind;
  // Malformed rows: unknown kinds, missing targets, build token collisions.
  raw.modern.constructions["bad-kind-expand"] = { ...expandRaw, id: "bad-kind-expand", kind: "upgrade" };
  raw.modern.constructions["bad-kind-retool"] = { ...retoolRaw, id: "bad-kind-retool", kind: "rebuild" };
  raw.modern.constructions["expand-ghost"] = { ...expandRaw, id: "expand-ghost", tokenId: "ghost-site" };
  raw.modern.constructions["retool-ghost"] = { ...retoolRaw, id: "retool-ghost", tokenId: "ghost-site" };
  raw.modern.constructions["build-collision"] = {
    ...raw.modern.constructions["build-factory-1"], id: "build-collision", tokenId: "ali-mine", kind: "build",
  };
  // A retool to a source derives its reserve; an expansion to a source keeps the saved one.
  raw.modern.constructions["retool-source"] = {
    id: "retool-source", kind: "retool", polity: "Aland", tokenType: "metal_mine", tokenId: "ali-power",
    region: "reg-ali-1", capacity: 3, label: "Iron", icAllocated: 0, progressICDays: 0,
    efficiency: 0.5, status: "paused", last: {},
  };
  raw.modern.constructions["expand-source-custom"] = {
    ...expandRaw, id: "expand-source-custom", tokenId: "ali-power", reserve: 777,
  };

  const normalized = normalizeEconomyState(raw, fixture.definition);
  const projects = normalized.modern.constructions;
  assert.deepEqual(
    Object.keys(projects).sort(),
    ["build-factory-1", "expand-ali-mine-1", "expand-source-custom", "retool-ali-works-1", "retool-source"],
  );
  assert.equal(projects["build-factory-1"].kind, "build", "missing kind defaults to build");
  assert.equal(projects["expand-ali-mine-1"].kind, "expand");
  assert.equal(projects["expand-ali-mine-1"].tokenId, "ali-mine");
  assert.equal(projects["expand-ali-mine-1"].tokenType, "metal_mine");
  assert.equal(projects["expand-ali-mine-1"].region, "reg-ali-1");
  assert.equal(projects["expand-ali-mine-1"].label, "Old Mine");
  assert.equal(projects["expand-ali-mine-1"].reserve, 123456);
  assert.equal(projects["expand-source-custom"].reserve, 777, "expand reserve is not re-derived from capacity");
  assert.equal(projects["retool-ali-works-1"].kind, "retool");
  assert.equal(projects["retool-ali-works-1"].tokenType, "refinery");
  assert.equal(projects["retool-ali-works-1"].capacity, 3, "default retool capacity is the target's capacity");
  assert.equal(projects["retool-ali-works-1"].reserve, undefined);
  assert.equal(projects["retool-source"].reserve, 900000, "retool-to-source derives capacity x reservePerCapacity");

  // Idempotent and JSON round-trip; report.modern exposes the kind too.
  const again = normalizeEconomyState(JSON.parse(JSON.stringify(normalized)), fixture.definition);
  assert.deepEqual(again, normalized);
  assert.equal(first.report.modern.constructions["expand-ali-mine-1"].kind, "expand");
  assert.equal(first.report.modern.constructions["retool-ali-works-1"].kind, "retool");
  assert.equal(first.report.modern.constructions["build-factory-1"].kind, "build");
});

// ---------------------------------------------------------------------------
// 2. Command validation: orderExpansion
// ---------------------------------------------------------------------------

test("orderExpansion validates targets, ownership, capacity, ic and ids; receipts and deterministic ids are stable", () => {
  const fixture = build({
    polities: [aland(), borland()],
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10 },
      { id: "ali-mine", type: "metal_mine", region: "reg-ali-1", capacity: 2, reserve: 123456, label: "Old Mine" },
      { id: "ali-works", type: "factory", region: "reg-ali-2", capacity: 3, owner: "Aland" },
      { id: "ali-workshop", type: "works", region: "reg-ali-2", capacity: 1 },
      { id: "bor-mine", type: "metal_mine", region: "reg-bor-1", capacity: 2, owner: "Borland" },
    ],
  });
  const { definition, state } = fixture;
  assert.ok(LEDGER_COMMAND_TYPES.includes("orderExpansion"));
  assert.ok(LEDGER_COMMAND_TYPES.includes("orderRetool"));

  const accepted = validate(fixture, [
    { type: "orderExpansion", polity: "Aland", tokenId: "ali-mine", capacity: 2, ic: 5 },
  ]);
  assert.deepEqual(accepted.rejected, []);
  assert.deepEqual(accepted.commands, [
    { type: "orderExpansion", polity: "Aland", id: "expand-ali-mine-1", tokenId: "ali-mine", capacity: 2, ic: 5 },
  ]);

  // Deterministic numbering skips ids already used in state or earlier in the batch.
  const batch = validate(fixture, [
    { type: "orderExpansion", polity: "Aland", tokenId: "ali-works", capacity: 1, ic: 1, id: "expand-ali-mine-1" },
    { type: "orderExpansion", polity: "Aland", tokenId: "ali-mine", capacity: 2, ic: 5 },
  ]);
  assert.deepEqual(batch.rejected, []);
  assert.deepEqual(batch.commands.map((command) => command.id), ["expand-ali-mine-1", "expand-ali-mine-2"]);

  // Long token ids are truncated to fit 48 characters while staying a valid id.
  const longId = `mine-${"a".repeat(43)}`;
  assert.equal(longId.length, 48);
  const longFixture = build({
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10 },
      { id: longId, type: "metal_mine", region: "reg-ali-1", capacity: 2 },
    ],
  });
  const longOut = validate(longFixture, [
    { type: "orderExpansion", polity: "Aland", tokenId: longId, capacity: 1, ic: 1 },
  ]);
  assert.equal(longOut.rejected.length, 0);
  const longProjectId = longOut.commands[0].id;
  assert.ok(longProjectId.length <= 48, `id length ${longProjectId.length}`);
  assert.match(longProjectId, ID_PATTERN);
  assert.ok(longProjectId.startsWith("expand-"));
  assert.ok(longProjectId.endsWith("-1"));

  const reject = (command, pattern) => expectRejection(validate(fixture, [command]), pattern);
  const expansion = (patch = {}) => ({ type: "orderExpansion", polity: "Aland", tokenId: "ali-mine", capacity: 2, ic: 5, ...patch });
  reject(expansion({ polity: "Nowhere" }), /unknown polity "Nowhere"/);
  reject(expansion({ tokenId: "" }), /unknown token "\(empty\)"/);
  reject(expansion({ tokenId: "nope" }), /unknown token "nope"/);
  reject(expansion({ tokenId: "bor-mine" }), /token "bor-mine" is not owned by "Aland"/);
  reject(expansion({ polity: "Borland", tokenId: "ali-mine" }), /token "ali-mine" is not owned by "Borland"/);
  reject(expansion({ tokenId: "ali-workshop" }), /token type "works" has no construction recipe/);
  reject(expansion({ capacity: 0 }), /capacity must be a positive finite number/);
  reject(expansion({ capacity: -2 }), /capacity must be a positive finite number/);
  reject(expansion({ capacity: "many" }), /capacity must be a positive finite number/);
  reject(expansion({ capacity: undefined }), /capacity must be a positive finite number/);
  reject(expansion({ capacity: true }), /capacity must be a positive finite number/);
  reject(expansion({ capacity: LIMITS.maxAmount + 1 }), /capacity must be a positive finite number/);
  reject(expansion({ ic: -1 }), /ic must be a non-negative finite number/);
  reject(expansion({ ic: "x" }), /ic must be a non-negative finite number/);
  reject(expansion({ ic: undefined }), /ic must be a non-negative finite number/);
  reject(expansion({ ic: true }), /ic must be a non-negative finite number/);
  reject(expansion({ id: "bad id!" }), /construction id must start with a letter/);
  const duplicateId = validate(fixture, [
    expansion({ id: "custom-id", capacity: 1 }),
    { type: "orderExpansion", polity: "Aland", tokenId: "ali-works", capacity: 1, ic: 5, id: "custom-id" },
  ]);
  assert.equal(duplicateId.commands.length, 1);
  assert.equal(duplicateId.rejected[0].index, 1);
  assert.match(duplicateId.rejected[0].reason, /construction "custom-id" already exists/);

  // An id already used by a saved project is refused too.
  const saved = run(fixture, 1, {
    commands: [{ type: "orderExpansion", polity: "Aland", tokenId: "ali-works", capacity: 1, ic: 0, id: "custom-id" }],
  });
  expectRejection(validate(fixture, [expansion({ id: "custom-id", capacity: 1 })], saved.state), /construction "custom-id" already exists/);

  // Legacy token construction blocks modern expansion orders on that target.
  const legacyTarget = clone(state);
  legacyTarget.tokens["ali-mine"].construction = {
    kind: "expand", totalTicks: 2, ticksRemaining: 2, amount: 1, cost: 0,
  };
  expectRejection(validate(fixture, [expansion()], legacyTarget), /already has construction in progress/);

  // A legacy expandToken earlier in the same batch also blocks it.
  const legacyBatch = validate(fixture, [
    { type: "expandToken", polity: "Aland", tokenId: "ali-mine", amount: 1 },
    expansion(),
  ]);
  assert.equal(legacyBatch.commands.length, 1);
  assert.equal(legacyBatch.commands[0].type, "expandToken");
  assert.equal(legacyBatch.rejected[0].index, 1);
  assert.match(legacyBatch.rejected[0].reason, /already has construction in progress/);

  // Legacy definitions and missing state reject the new commands.
  const legacyDefinition = clone(definition);
  delete legacyDefinition.modern;
  const legacyOut = validateLedgerCommands([expansion()], legacyDefinition, { state, mapFacts: FACTS });
  assert.match(legacyOut.rejected[0].reason, /orderExpansion needs a modern economy definition/);
  const noState = validateLedgerCommands([expansion()], definition, { mapFacts: FACTS });
  assert.match(noState.rejected[0].reason, /construction commands need ledger state/);
});

// ---------------------------------------------------------------------------
// 3. Command validation: orderRetool
// ---------------------------------------------------------------------------

test("orderRetool validates new type, capacity, ic, labels and target overlap; apply creates retool/expand projects", () => {
  const fixture = build({
    polities: [aland(), borland()],
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10 },
      { id: "ali-mine", type: "metal_mine", region: "reg-ali-1", capacity: 2, reserve: 123456, label: "Old Mine" },
      { id: "ali-works", type: "factory", region: "reg-ali-2", capacity: 3, owner: "Aland", label: "Old Works" },
      { id: "ali-power", type: "power", region: "reg-ali-1", capacity: 1, label: "Old Plant" },
      { id: "ali-empty", type: "factory", region: "reg-ali-2", capacity: 0, owner: "Aland" },
      { id: "ali-workshop", type: "works", region: "reg-ali-2", capacity: 1 },
      { id: "bor-works", type: "factory", region: "reg-bor-1", capacity: 2, owner: "Borland" },
    ],
  });
  const { definition, state } = fixture;

  const accepted = validate(fixture, [
    { type: "orderRetool", polity: "Aland", tokenId: "ali-works", tokenType: "refinery", ic: 4 },
    { type: "orderRetool", polity: "Aland", tokenId: "ali-power", tokenType: "metal_mine", capacity: 3, ic: 0, label: "New Mine", id: "retool-iron" },
  ]);
  assert.deepEqual(accepted.rejected, []);
  assert.deepEqual(accepted.commands, [
    { type: "orderRetool", polity: "Aland", id: "retool-ali-works-1", tokenId: "ali-works", tokenType: "refinery", capacity: 3, ic: 4 },
    { type: "orderRetool", polity: "Aland", id: "retool-iron", tokenId: "ali-power", tokenType: "metal_mine", capacity: 3, ic: 0, label: "New Mine" },
  ]);

  // Apply the accepted receipts plus an expansion onto a copy of the state.
  const expansion = validate(fixture, [
    { type: "orderExpansion", polity: "Aland", tokenId: "ali-mine", capacity: 2, ic: 3 },
  ]);
  const next = clone(state);
  applyLedgerCommands(next, [...accepted.commands, ...expansion.commands], { definition });
  const retool = next.modern.constructions["retool-ali-works-1"];
  assert.equal(retool.kind, "retool");
  assert.equal(retool.tokenType, "refinery");
  assert.equal(retool.tokenId, "ali-works");
  assert.equal(retool.region, "reg-ali-2");
  assert.equal(retool.capacity, 3, "capacity defaults to the target's current capacity");
  assert.equal(retool.label, "Old Works", "label defaults to the target's label");
  assert.equal(Object.prototype.hasOwnProperty.call(retool, "reserve"), false);
  assert.equal(retool.icAllocated, 4);
  assert.equal(retool.status, "active");
  assert.equal(retool.efficiency, 0.5);
  assert.equal(retool.progressICDays, 0);
  assert.deepEqual(retool.last, { workICDays: 0, inputs: { metals: 0 }, workers: 0, payroll: 0 });

  const retoolSource = next.modern.constructions["retool-iron"];
  assert.equal(retoolSource.kind, "retool");
  assert.equal(retoolSource.tokenType, "metal_mine");
  assert.equal(retoolSource.tokenId, "ali-power");
  assert.equal(retoolSource.region, "reg-ali-1");
  assert.equal(retoolSource.capacity, 3);
  assert.equal(retoolSource.label, "New Mine", "command label overrides the target's label");
  assert.equal(retoolSource.reserve, 900000, "3 capacity x 300000 reservePerCapacity");
  assert.equal(retoolSource.status, "paused");

  const expand = next.modern.constructions["expand-ali-mine-1"];
  assert.equal(expand.kind, "expand");
  assert.equal(expand.tokenType, "metal_mine");
  assert.equal(expand.tokenId, "ali-mine");
  assert.equal(expand.region, "reg-ali-1");
  assert.equal(expand.capacity, 2);
  assert.equal(expand.label, "Old Mine");
  assert.equal(expand.reserve, 123456, "expansion carries the target's current reserve, not a derived one");
  assert.equal(expand.icAllocated, 3);
  assert.equal(expand.status, "active");
  // Applying commands never edits the target tokens themselves.
  assert.equal(next.tokens["ali-works"].type, "factory");
  assert.equal(next.tokens["ali-power"].type, "power");
  assert.equal(next.tokens["ali-mine"].capacity, 2);

  const reject = (command, pattern) => expectRejection(validate(fixture, [command]), pattern);
  const retoolCommand = (patch = {}) => ({
    type: "orderRetool", polity: "Aland", tokenId: "ali-works", tokenType: "refinery", ic: 4, ...patch,
  });
  reject(retoolCommand({ tokenId: "" }), /unknown token "\(empty\)"/);
  reject(retoolCommand({ tokenId: "nope" }), /unknown token "nope"/);
  reject(retoolCommand({ tokenId: "bor-works" }), /token "bor-works" is not owned by "Aland"/);
  reject(retoolCommand({ tokenType: "" }), /unknown token type "\(empty\)"/);
  reject(retoolCommand({ tokenType: "nope" }), /unknown token type "nope"/);
  reject(retoolCommand({ tokenType: "works" }), /token type "works" has no construction recipe/);
  reject(retoolCommand({ tokenType: "factory" }), /token "ali-works" is already of type "factory"/);
  reject(retoolCommand({ capacity: 0 }), /capacity must be a positive finite number/);
  reject(retoolCommand({ capacity: -1 }), /capacity must be a positive finite number/);
  reject(retoolCommand({ capacity: "two" }), /capacity must be a positive finite number/);
  reject(retoolCommand({ capacity: true }), /capacity must be a positive finite number/);
  reject(retoolCommand({ tokenId: "ali-empty" }), /capacity must be a positive finite number/);
  reject(retoolCommand({ ic: -1 }), /ic must be a non-negative finite number/);
  reject(retoolCommand({ ic: "x" }), /ic must be a non-negative finite number/);
  reject(retoolCommand({ ic: true }), /ic must be a non-negative finite number/);
  reject(retoolCommand({ id: "bad id!" }), /construction id must start with a letter/);

  // Target overlap: existing project, earlier batch command, any kind.
  const overlapped = validate(fixture, [
    { type: "orderExpansion", polity: "Aland", tokenId: "ali-mine", capacity: 1, ic: 1 },
    { type: "orderExpansion", polity: "Aland", tokenId: "ali-mine", capacity: 2, ic: 2 },
    { type: "orderRetool", polity: "Aland", tokenId: "ali-mine", tokenType: "oil_well" },
  ]);
  assert.equal(overlapped.commands.length, 1);
  assert.equal(overlapped.rejected.length, 2);
  assert.equal(overlapped.rejected[0].index, 1);
  assert.match(overlapped.rejected[0].reason, /token "ali-mine" is already targeted by construction "expand-ali-mine-1"/);
  assert.equal(overlapped.rejected[1].index, 2);
  assert.match(overlapped.rejected[1].reason, /token "ali-mine" is already targeted by construction "expand-ali-mine-1"/);

  // Existing saved project blocks both kinds; a cancelled project in the batch releases the target.
  const withProject = run(fixture, 1, {
    commands: [{ type: "orderExpansion", polity: "Aland", tokenId: "ali-mine", capacity: 1, ic: 0 }],
  });
  expectRejection(validate(fixture, [retoolCommand({ tokenId: "ali-mine", tokenType: "oil_well" })], withProject.state), /already targeted by construction "expand-ali-mine-1"/);
  const released = validate(fixture, [
    { type: "cancelConstruction", polity: "Aland", id: "expand-ali-mine-1" },
    { type: "orderRetool", polity: "Aland", tokenId: "ali-mine", tokenType: "oil_well", ic: 0 },
  ], withProject.state);
  assert.equal(released.rejected.length, 0);
  assert.equal(released.commands.length, 2);
  assert.equal(released.commands[1].id, "retool-ali-mine-1");

  // Legacy token construction blocks retool orders too.
  const legacyTarget = clone(state);
  legacyTarget.tokens["ali-works"].construction = {
    kind: "retool", totalTicks: 2, ticksRemaining: 2, targetType: "refinery", targetCapacity: 3, cost: 0,
  };
  expectRejection(validate(fixture, [retoolCommand()], legacyTarget), /already has construction in progress/);
});

// ---------------------------------------------------------------------------
// 4. Pending orders: merged, applied once, cleared
// ---------------------------------------------------------------------------

test("expansion/retool pending orders apply once at the start of the next tick, ahead of explicit commands, then clear", () => {
  const fixture = build({
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10 },
      { id: "ali-mine", type: "metal_mine", region: "reg-ali-1", capacity: 2, reserve: 500, label: "Old Mine" },
      { id: "ali-works", type: "factory", region: "reg-ali-2", capacity: 3, owner: "Aland", label: "Old Works" },
    ],
  });
  fixture.state.modern.pendingOrders = [
    { type: "orderExpansion", polity: "Aland", tokenId: "ali-mine", capacity: 1, ic: 0 },
    { type: "orderRetool", polity: "Aland", tokenId: "ali-works", tokenType: "refinery", ic: 0 },
  ];
  const first = run(fixture, 1, {
    commands: [
      { type: "orderExpansion", polity: "Aland", tokenId: "ali-mine", capacity: 2, ic: 10 },
      { type: "orderRetool", polity: "Aland", tokenId: "ali-works", tokenType: "refinery", ic: 10 },
    ],
  });
  assert.deepEqual(first.state.modern.pendingOrders, [], "the applied queue is cleared in the resulting state");
  assert.deepEqual(Object.keys(first.state.modern.constructions).sort(), ["expand-ali-mine-1", "retool-ali-works-1"]);
  assert.equal(first.state.modern.constructions["expand-ali-mine-1"].kind, "expand");
  assert.equal(first.state.modern.constructions["retool-ali-works-1"].kind, "retool");
  assert.equal(first.state.modern.constructions["expand-ali-mine-1"].status, "paused");
  assert.deepEqual(first.report.rejectedCommands.map((entry) => ({ index: entry.index, type: entry.type })), [
    { index: 2, type: "orderExpansion" },
    { index: 3, type: "orderRetool" },
  ]);
  assert.match(first.report.rejectedCommands[0].reason, /already targeted by construction "expand-ali-mine-1"/);
  assert.match(first.report.rejectedCommands[1].reason, /already targeted by construction "retool-ali-works-1"/);
  assert.equal(first.events.filter((event) => event.code === "command_rejected").length, 2);
  assert.equal(first.state.tokens["ali-mine"].capacity, 2, "targets stay unchanged");
  assert.equal(first.state.tokens["ali-mine"].reserve, 500);
  assert.equal(first.state.tokens["ali-works"].type, "factory");
  assert.equal(first.state.tokens["ali-works"].label, "Old Works");

  // The second tick applies nothing new, does no work, and keeps both projects.
  const second = run(fixture, 2, { state: first.state });
  assert.deepEqual(Object.keys(second.state.modern.constructions).sort(), ["expand-ali-mine-1", "retool-ali-works-1"]);
  assert.deepEqual(second.report.rejectedCommands, []);
  assert.deepEqual(second.state.modern.pendingOrders, []);
  assert.equal(second.state.modern.constructions["expand-ali-mine-1"].progressICDays, 0);
  assert.equal(second.state.tokens["ali-mine"].capacity, 2);
});

// ---------------------------------------------------------------------------
// 5. Shared factory pool
// ---------------------------------------------------------------------------

test("production lines, build projects and expand/retool projects share the factory pool proportionally", () => {
  const fixture = build({
    tokenTypes: defaultTokenTypes({
      metal_mine: {
        id: "metal_mine", label: "Metal Mine", role: "source", markerKind: "mine", output: "metals",
        outputPerCapacity: 5000, inputs: [{ resource: "electricity", perCapacity: 50 }], laborPerCapacity: 200,
        priority: 80, buildCost: 0, buildTicks: 0,
        construction: { icDaysPerCapacity: 100, inputs: [{ resource: "metals", perCapacity: 1 }], reservePerCapacity: 300000 },
      },
      refinery: {
        id: "refinery", label: "Refinery", role: "transform", markerKind: "refinery", output: "parts",
        outputPerCapacity: 20, inputs: [{ resource: "metals", perCapacity: 10 }], laborPerCapacity: 10,
        priority: 50, buildCost: 0, buildTicks: 0,
        construction: { icDaysPerCapacity: 100, inputs: [{ resource: "metals", perCapacity: 1 }] },
      },
    }),
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10 },
      { id: "ali-mine", type: "metal_mine", region: "reg-ali-1", capacity: 2, reserve: 1000, label: "Old Mine" },
      { id: "ali-office", type: "office", region: "reg-ali-2", capacity: 2, owner: "Aland", label: "Old Office" },
    ],
  });
  const out = run(fixture, 1, {
    commands: [
      { type: "setLine", polity: "Aland", product: "widget", ic: 10 },
      { type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-ali-1", capacity: 1, ic: 10 },
      { type: "orderExpansion", polity: "Aland", tokenId: "ali-mine", capacity: 2, ic: 10 },
      { type: "orderRetool", polity: "Aland", tokenId: "ali-office", tokenType: "refinery", ic: 10 },
    ],
  });
  const row = out.state.modern.polities.Aland;
  const line = out.state.modern.lines["line-widget-1"];
  const buildProject = out.state.modern.constructions["build-factory-1"];
  const expandProject = out.state.modern.constructions["expand-ali-mine-1"];
  const retoolProject = out.state.modern.constructions["retool-ali-office-1"];
  assert.ok(buildProject && expandProject && retoolProject);
  assert.equal(buildProject.kind, "build");
  assert.equal(expandProject.kind, "expand");
  assert.equal(retoolProject.kind, "retool");

  // 40 IC/day requested against 10 IC/day of factories: each takes a quarter.
  assert.equal(row.factory.capacityIC, 10);
  assert.equal(row.factory.allocatedIC, 40, "allocatedIC includes production, build, expand and retool");
  assert.equal(row.factory.usedIC, 10);
  assert.equal(row.factory.workers, 500);
  assert.equal(row.costCentreWorkers, 500);
  assert.equal(row.payroll, 458333.33);
  assert.equal(out.report.modern.polities.Aland.factory.allocatedIC, 40);

  // 2.5 effective IC each x 0.5 start efficiency x 30 days = 37.5 IC-days.
  assert.equal(line.last.workICDays, 37.5);
  assert.equal(buildProject.last.workICDays, 37.5);
  assert.equal(expandProject.last.workICDays, 37.5);
  assert.equal(retoolProject.last.workICDays, 37.5);
  assert.equal(buildProject.progressICDays, 37.5);
  assert.equal(expandProject.progressICDays, 37.5);
  assert.equal(retoolProject.progressICDays, 37.5);
  assert.equal(buildProject.efficiency, 0.58);
  assert.equal(expandProject.efficiency, 0.58);
  assert.equal(retoolProject.efficiency, 0.58);

  // Staff shares sum to the factory pool: four x 125 workers.
  for (const unit of [line, buildProject, expandProject, retoolProject]) {
    assert.equal(unit.last.workers, 125);
    assert.equal(unit.last.payroll, 114583.33);
  }

  // Lines execute first, then projects in stable project-id order:
  // build-factory-1, expand-ali-mine-1, retool-ali-office-1.
  assert.equal(line.last.inputs.metals, 375, "37.5 IC-days x 1000/100 metals per IC-day");
  assert.deepEqual(buildProject.last.inputs, { metals: 3.75, parts: 0.75 });
  assert.deepEqual(expandProject.last.inputs, { metals: 0.375 });
  assert.deepEqual(retoolProject.last.inputs, { metals: 0.375 });
  assert.equal(out.state.polities.Aland.stocks.metals, 100000 - 375 - 3.75 - 0.375 - 0.375);
  assert.equal(out.state.polities.Aland.stocks.parts, 10000 - 0.75);
  assert.equal(out.state.polities.Aland.flows.consumed.metals, 379.5);

  const capacity = out.state.polities.Aland.bottlenecks.find((entry) => entry.code === "factory_capacity");
  assert.ok(capacity);
  assert.equal(capacity.amount, 30, "40 requested - 10 capacity");
  assert.equal(Object.prototype.hasOwnProperty.call(capacity, "construction"), false, "factory_capacity is polity-level");
});

// ---------------------------------------------------------------------------
// 6. Expand completion
// ---------------------------------------------------------------------------

test("expand completion adds capacity to the existing target, keeping identity/ownership/reserve and leaving the pool unchanged until next tick", () => {
  const fixture = build({
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10 },
      { id: "ali-well", type: "oil_well", region: "reg-ali-1", capacity: 2, reserve: 123456, label: "Old Well" },
      { id: "ali-office", type: "office", region: "reg-ali-2", capacity: 2, owner: "Aland", label: "Capital", links: ["ali-well"] },
    ],
  });
  const before = Object.keys(fixture.state.tokens).sort();
  const first = run(fixture, 1, {
    commands: [
      { type: "orderExpansion", polity: "Aland", tokenId: "ali-well", capacity: 3, ic: 5 },
      { type: "orderExpansion", polity: "Aland", tokenId: "ali-office", capacity: 1, ic: 5 },
    ],
  });
  // 10 IC/day split 5/5; tick-1 potential = 5 x 0.5 x 30 = 75 IC-days.
  // Well target = 20 x 3 = 60 IC-days; office target = 20 x 1 = 20 IC-days.
  assert.deepEqual(first.state.modern.constructions, {}, "both completed projects are removed");
  assert.deepEqual(Object.keys(first.state.tokens).sort(), before, "expand neither creates nor deletes tokens");
  assert.deepEqual(first.report.modern.constructions, {});

  const well = first.state.tokens["ali-well"];
  assert.equal(well.type, "oil_well");
  assert.equal(well.capacity, 5, "2 existing + 3 added capacity");
  assert.equal(well.label, "Old Well");
  assert.equal(well.region, "reg-ali-1");
  assert.equal(well.owner, "Aland", "source follows the land");
  assert.equal(well.explicitOwner, false);
  assert.deepEqual(well.links, []);
  assert.equal(well.construction, null);
  assert.equal(well.reserve, 123456 - 200, "produced 200 fuel this tick; the reserve itself is preserved by completion");

  const office = first.state.tokens["ali-office"];
  assert.equal(office.type, "office");
  assert.equal(office.capacity, 3, "2 existing + 1 added capacity");
  assert.equal(office.label, "Capital");
  assert.equal(office.region, "reg-ali-2");
  assert.equal(office.owner, "Aland", "explicit building ownership preserved");
  assert.equal(office.explicitOwner, true);
  assert.deepEqual(office.links, ["ali-well"]);
  assert.equal(office.construction, null);
  assert.equal(Object.prototype.hasOwnProperty.call(office, "reserve"), false);

  // Construction materials: well 60 IC-days x 1/20 metals = 3; office 20 IC-days
  // x 1/20 parts = 1 (the office recipe consumes parts, not metals).
  assert.equal(first.state.polities.Aland.stocks.metals, 100000 - 3);
  assert.equal(first.state.polities.Aland.stocks.parts, 10000 - 1);

  // Completion events: in completion order (project ids sorted), after any bottlenecks (none here).
  const tickDate = dateAt(1);
  assert.deepEqual(first.events, [
    {
      id: `engine-econ-${compactDate(tickDate)}-01`,
      date: tickDate,
      round: null,
      source: "economy",
      kind: "engine",
      category: "economy",
      title: "Construction complete",
      description: "Aland: Capital complete in reg-ali-2.",
      polity: "Aland",
      code: "construction_complete",
      construction: "expand-ali-office-1",
    },
    {
      id: `engine-econ-${compactDate(tickDate)}-02`,
      date: tickDate,
      round: null,
      source: "economy",
      kind: "engine",
      category: "economy",
      title: "Construction complete",
      description: "Aland: Old Well complete in reg-ali-1.",
      polity: "Aland",
      code: "construction_complete",
      construction: "expand-ali-well-1",
    },
  ]);
  assert.deepEqual(first.report.events, first.events);

  // Next tick the site runs at its expanded capacity.
  const second = run(fixture, 2, { state: first.state });
  assert.equal(second.events.length, 0, "no completion or bottleneck events on the following tick");
  assert.equal(second.state.tokens["ali-well"].flows.capacity, 5);
  assert.equal(second.state.tokens["ali-well"].flows.capacityUsed, 5);
  assert.equal(second.state.tokens["ali-well"].flows.output, 500, "5 capacity x 100 fuel");
  assert.equal(second.state.tokens["ali-well"].reserve, 123256 - 500);
  assert.equal(second.state.tokens["ali-office"].flows.capacity, 3);
  assert.equal(second.state.tokens["ali-office"].flows.capacityUsed, 3);
  assert.equal(second.state.modern.polities.Aland.costCentreWorkers, 50, "expanded oil well employs 5 x 10 workers");
});

// ---------------------------------------------------------------------------
// 7. Retool completion
// ---------------------------------------------------------------------------

test("retool completion switches type/capacity/label/variables/flows, keeps owner/explicitOwner/region/links and deletes stale reserves", () => {
  // A: non-source -> non-source with variables; command label; old variables cleared.
  const officeWithVar = defaultTokenTypes({
    office: {
      id: "office", label: "Office / City", role: "office", markerKind: "office district", priority: 60,
      buildCost: 0, buildTicks: 0,
      construction: { icDaysPerCapacity: 20, inputs: [{ resource: "parts", perCapacity: 1 }] },
      variables: [{ id: "old_stock", label: "Old stock", kind: "stock", initial: 3, unit: "pts" }],
    },
  });
  const fixtureA = build({
    tokenTypes: officeWithVar,
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10 },
      { id: "ali-office", type: "office", region: "reg-ali-2", capacity: 2, owner: "Aland", label: "Old Office", links: ["ali-factory"] },
    ],
  });
  assert.deepEqual(fixtureA.state.tokens["ali-office"].variables, { old_stock: 3 });
  const firstA = run(fixtureA, 1, {
    commands: [{
      type: "orderRetool", polity: "Aland", tokenId: "ali-office", tokenType: "refinery", ic: 10, label: "New Refinery",
    }],
  });
  // Refinery recipe 5 x 2 capacity = 10 IC-days; potential 150 -> completes tick 1.
  assert.deepEqual(firstA.state.modern.constructions, {});
  assert.deepEqual(Object.keys(firstA.state.tokens).sort(), ["ali-factory", "ali-office"], "retool keeps token ids stable");
  const retooled = firstA.state.tokens["ali-office"];
  assert.equal(retooled.type, "refinery");
  assert.equal(retooled.capacity, 2);
  assert.equal(retooled.label, "New Refinery", "command label wins");
  assert.equal(retooled.region, "reg-ali-2");
  assert.equal(retooled.owner, "Aland");
  assert.equal(retooled.explicitOwner, true);
  assert.deepEqual(retooled.links, ["ali-factory"]);
  assert.equal(retooled.construction, null);
  assert.equal(Object.prototype.hasOwnProperty.call(retooled, "reserve"), false, "non-source has no reserve");
  assert.deepEqual(retooled.variables, { wear: 7, wear_double: 14 }, "seeded stock + derived companion for the new type");
  assert.deepEqual(retooled.flows, {
    capacity: 0, capacityUsed: 0, output: 0, inputs: { metals: 0 }, laborUsed: 0,
    lostToLabor: 0, lostToInputs: { metals: 0 }, lostToReserve: 0,
  });
  assert.equal(firstA.state.polities.Aland.stocks.metals, 100000 - 2, "10 IC-days x 1/5 metals = 2 t");
  assert.deepEqual(firstA.events, [{
    id: `engine-econ-${compactDate(dateAt(1))}-01`,
    date: dateAt(1),
    round: null,
    source: "economy",
    kind: "engine",
    category: "economy",
    title: "Construction complete",
    description: "Aland: New Refinery complete in reg-ali-2.",
    polity: "Aland",
    code: "construction_complete",
    construction: "retool-ali-office-1",
  }]);

  // Next tick runs as the new type: 2 capacity x 20 parts output, 2 x 10 metals, 2 x 10 labour.
  const secondA = run(fixtureA, 2, { state: firstA.state });
  assert.equal(secondA.events.length, 0);
  const running = secondA.state.tokens["ali-office"];
  assert.equal(running.flows.capacity, 2);
  assert.equal(running.flows.capacityUsed, 2);
  assert.equal(running.flows.output, 40);
  assert.equal(running.flows.inputs.metals, 20);
  assert.equal(running.flows.laborUsed, 20);
  assert.equal(secondA.state.polities.Aland.stocks.metals, 100000 - 2 - 20);
  assert.equal(secondA.state.polities.Aland.stocks.parts, 10000 + 40);
  assert.deepEqual(running.variables, { wear: 7, wear_double: 14 });

  // B: retool to a source derives its reserve from the new recipe and keeps explicit ownership.
  const fixtureB = build({
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10 },
      { id: "ali-works", type: "office", region: "reg-ali-2", capacity: 3, owner: "Aland", label: "Old Office", links: ["ali-factory"] },
    ],
  });
  const firstB = run(fixtureB, 1, {
    commands: [{ type: "orderRetool", polity: "Aland", tokenId: "ali-works", tokenType: "oil_well", capacity: 4, ic: 10 }],
  });
  // Oil well recipe 20 x 4 = 80 IC-days; potential 150 -> completes tick 1.
  assert.deepEqual(firstB.state.modern.constructions, {});
  const source = firstB.state.tokens["ali-works"];
  assert.equal(source.type, "oil_well");
  assert.equal(source.capacity, 4);
  assert.equal(source.label, "Old Office", "no command label keeps the target's label");
  assert.equal(source.region, "reg-ali-2");
  assert.equal(source.owner, "Aland", "explicit building ownership is kept on retool");
  assert.equal(source.explicitOwner, true);
  assert.deepEqual(source.links, ["ali-factory"]);
  assert.equal(source.reserve, 4 * 500000, "capacity x new source recipe reservePerCapacity");
  assert.equal(source.construction, null);
  assert.deepEqual(source.variables, {});
  assert.equal(firstB.events.length, 1);
  assert.equal(firstB.events[0].description, "Aland: Old Office complete in reg-ali-2.");
  assert.equal(firstB.events[0].construction, "retool-ali-works-1");
  const secondB = run(fixtureB, 2, { state: firstB.state });
  assert.equal(secondB.state.tokens["ali-works"].reserve, 2000000 - 400, "4 capacity x 100 fuel depletes the new reserve");

  // C: retool from a source to a non-source deletes the target's reserve; land-following ownership is kept.
  const fixtureC = build({
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10 },
      { id: "ali-well", type: "oil_well", region: "reg-ali-1", capacity: 2, reserve: 123456, label: "Old Well" },
    ],
  });
  const firstC = run(fixtureC, 1, {
    commands: [{ type: "orderRetool", polity: "Aland", tokenId: "ali-well", tokenType: "refinery", capacity: 2, ic: 10 }],
  });
  assert.deepEqual(firstC.state.modern.constructions, {});
  const converted = firstC.state.tokens["ali-well"];
  assert.equal(converted.type, "refinery");
  assert.equal(converted.capacity, 2);
  assert.equal(converted.label, "Old Well");
  assert.equal(converted.region, "reg-ali-1");
  assert.equal(converted.owner, "Aland");
  assert.equal(converted.explicitOwner, false, "land-following ownership is kept");
  assert.equal(Object.prototype.hasOwnProperty.call(converted, "reserve"), false, "source reserve deleted on non-source retool");
  assert.deepEqual(converted.variables, { wear: 7, wear_double: 14 });
  assert.equal(firstC.events.length, 1);
  assert.equal(firstC.events[0].construction, "retool-ali-well-1");
  assert.equal(firstC.events[0].description, "Aland: Old Well complete in reg-ali-1.");
});

// ---------------------------------------------------------------------------
// 8. Missing / foreign targets -> construction_lost
// ---------------------------------------------------------------------------

test("missing and foreign targets drop expand/retool projects with construction_lost, no completion event and no target change", () => {
  const fixture = build({
    polities: [aland(), borland()],
    tokenTypes: defaultTokenTypes({
      refinery: {
        id: "refinery", label: "Refinery", role: "transform", markerKind: "refinery", output: "parts",
        outputPerCapacity: 20, inputs: [{ resource: "metals", perCapacity: 10 }], laborPerCapacity: 10,
        priority: 50, buildCost: 0, buildTicks: 0,
        construction: { icDaysPerCapacity: 1000, inputs: [{ resource: "metals", perCapacity: 1 }] },
      },
    }),
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10 },
      { id: "ali-well", type: "oil_well", region: "reg-ali-1", capacity: 2, reserve: 123456, label: "Old Well", owner: "Aland" },
    ],
  });
  // A dynamically built token (not a definition instance) can disappear from a
  // saved state; its retool project is then malformed and dropped by normalize.
  fixture.state.tokens["ali-office"] = {
    owner: "Aland", explicitOwner: true, type: "office", label: "Old Office", region: "reg-ali-2",
    links: [], capacity: 2, construction: null, variables: {}, flows: {},
  };
  // Tick 1: both projects are created in progress and share the 10 IC/day pool
  // (5 each). Expand target = 20 x 100 = 2000; retool target = 1000 x 2 = 2000;
  // tick-1 potential each = 5 x 0.5 x 30 = 75.
  const first = run(fixture, 1, {
    commands: [
      { type: "orderExpansion", polity: "Aland", tokenId: "ali-well", capacity: 100, ic: 10 },
      { type: "orderRetool", polity: "Aland", tokenId: "ali-office", tokenType: "refinery", capacity: 2, ic: 10 },
    ],
  });
  assert.equal(first.state.modern.constructions["expand-ali-well-1"].progressICDays, 75);
  assert.equal(first.state.modern.constructions["retool-ali-office-1"].progressICDays, 75);

  // Before tick 2: the retool target disappears, the expand target changes hands,
  // and the expand job is nearly complete so it reaches the completion branch.
  const before = clone(first.state);
  delete before.tokens["ali-office"];
  before.tokens["ali-well"].explicitOwner = true;
  before.tokens["ali-well"].owner = "Borland";
  before.modern.constructions["expand-ali-well-1"].progressICDays = 1990;

  // Normalization drops the expand/retool project whose target is missing.
  const normalized = normalizeEconomyState(clone(before), fixture.definition);
  assert.equal(normalized.modern.constructions["retool-ali-office-1"], undefined, "missing target project is dropped on normalize");
  assert.ok(normalized.modern.constructions["expand-ali-well-1"], "existing foreign target keeps the project until completion");
  assert.equal(normalized.tokens["ali-office"], undefined);

  const second = run(fixture, 2, { state: before });
  assert.deepEqual(second.state.modern.constructions, {}, "both projects are gone");
  assert.equal(second.state.tokens["ali-office"], undefined, "lost retool does not recreate the target");
  assert.deepEqual(Object.keys(second.state.tokens).sort(), ["ali-factory", "ali-well"], "lost expand creates no token");
  const well = second.state.tokens["ali-well"];
  assert.equal(well.capacity, 2, "lost expansion leaves capacity untouched");
  assert.equal(well.type, "oil_well");
  assert.equal(well.label, "Old Well");
  assert.equal(well.region, "reg-ali-1");
  assert.equal(well.owner, "Borland", "foreign ownership is untouched");
  assert.equal(well.explicitOwner, true);
  assert.equal(well.reserve, 123256 - 200, "Borland now runs the foreign-owned site (200 fuel this tick)");

  // The lost retool (missing target) is reported first, then the lost expand
  // (foreign target) when its completion step is reached. No completion events.
  assert.equal(second.events.some((event) => event.code === "construction_complete"), false);
  const lostEvents = second.events.filter((event) => event.code === "construction_lost");
  assert.equal(lostEvents.length, 2);
  for (const event of lostEvents) {
    assert.equal(event.title, "Ledger construction lost");
    assert.equal(event.source, "economy");
    assert.equal(event.kind, "engine");
    assert.equal(event.category, "economy");
    assert.equal(event.date, dateAt(2));
    assert.match(event.id, /^engine-econ-\d{8}-\d{2}$/);
    assert.equal(event.polity, "Aland");
  }
  assert.equal(lostEvents[0].construction, "retool-ali-office-1");
  assert.match(lostEvents[0].description, /construction retool-ali-office-1 lost its target site ali-office, which no longer exists/);
  assert.equal(lostEvents[1].construction, "expand-ali-well-1");
  assert.match(lostEvents[1].description, /construction expand-ali-well-1 lost its target site ali-well, which is no longer owned by Aland/);
  assert.deepEqual(second.report.events, second.events);
  assert.deepEqual(second.report.rejectedCommands, []);

  // Bottlenecks carry the code and construction id and survive normalization.
  const lost = second.state.polities.Aland.bottlenecks.filter((entry) => entry.code === "construction_lost");
  assert.deepEqual(
    lost.map((entry) => ({ code: entry.code, polity: entry.polity, construction: entry.construction })),
    [
      { code: "construction_lost", polity: "Aland", construction: "retool-ali-office-1" },
      { code: "construction_lost", polity: "Aland", construction: "expand-ali-well-1" },
    ],
  );
  assert.ok(lost.every((entry) => entry.message.length > 0));
  const reloaded = normalizeEconomyState(JSON.parse(JSON.stringify(second.state)), fixture.definition);
  assert.deepEqual(
    reloaded.polities.Aland.bottlenecks.filter((entry) => entry.code === "construction_lost").map((entry) => entry.construction),
    ["retool-ali-office-1", "expand-ali-well-1"],
  );
});

// ---------------------------------------------------------------------------
// 9. Completion events: order, cap, shadow mode
// ---------------------------------------------------------------------------

test("completion events follow bottleneck events, carry the exact shape, are capped by eventsPerTick and skipped in shadow mode", () => {
  const fixture = fastFactoryFixture({ polities: [aland()] });
  const tickDate = dateAt(1);
  const commands = [
    { type: "orderExpansion", polity: "Aland", tokenId: "no-such-token", capacity: 1, ic: 1 },
    ...Array.from({ length: 8 }, () => ({
      type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-ali-1", capacity: 1, ic: 20,
    })),
  ];
  const out = run(fixture, 1, { commands, round: 4 });
  const events = out.events;
  assert.equal(events.length, LIMITS.eventsPerTick, "events are capped at eventsPerTick");
  assert.equal(LIMITS.eventsPerTick, 6);
  assert.deepEqual(events.map((event) => event.code), [
    "command_rejected", "factory_capacity",
    "construction_complete", "construction_complete", "construction_complete", "construction_complete",
  ]);
  assert.deepEqual(events.map((event) => event.id), [
    `engine-econ-${compactDate(tickDate)}-01`,
    `engine-econ-${compactDate(tickDate)}-02`,
    `engine-econ-${compactDate(tickDate)}-03`,
    `engine-econ-${compactDate(tickDate)}-04`,
    `engine-econ-${compactDate(tickDate)}-05`,
    `engine-econ-${compactDate(tickDate)}-06`,
  ]);
  assert.equal(events[0].title, "Ledger order rejected");
  assert.equal(events[1].title, "Ledger factory limit");
  assert.deepEqual(events[2], {
    id: `engine-econ-${compactDate(tickDate)}-03`,
    date: tickDate,
    round: 4,
    source: "economy",
    kind: "engine",
    category: "economy",
    title: "Construction complete",
    description: "Aland: Factory complete in reg-ali-1.",
    polity: "Aland",
    code: "construction_complete",
    construction: "build-factory-1",
  });
  assert.deepEqual(events.slice(2).map((event) => event.construction), [
    "build-factory-1", "build-factory-2", "build-factory-3", "build-factory-4",
  ]);
  assert.ok(events.slice(2).every((event) => event.title === "Construction complete" && event.round === 4));

  // All eight projects completed even though only four completion events fit.
  assert.deepEqual(out.state.modern.constructions, {});
  for (let n = 1; n <= 8; n += 1) {
    assert.ok(out.state.tokens[`site-factory-${n}`], `site-factory-${n} exists`);
  }
  assert.deepEqual(out.report.events, events);
  assert.deepEqual(out.report.modern.constructions, {});

  // Shadow mode: the project still completes in the ledger state, but no
  // completion (or bottleneck) events are emitted.
  const shadowFixture = build({
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10 },
      { id: "ali-well", type: "oil_well", region: "reg-ali-1", capacity: 2, reserve: 123456, label: "Old Well" },
    ],
  });
  const shadow = run(shadowFixture, 1, {
    mode: "shadow",
    commands: [{ type: "orderExpansion", polity: "Aland", tokenId: "ali-well", capacity: 3, ic: 10 }],
  });
  assert.deepEqual(shadow.events, [], "shadow mode emits no completion events");
  assert.deepEqual(shadow.report.events, []);
  assert.equal(shadow.report.advisory, true);
  assert.deepEqual(shadow.state.modern.constructions, {});
  assert.equal(shadow.state.tokens["ali-well"].capacity, 5, "shadow mode still advances the ledger state");

  // Shadow mode also suppresses construction_lost events.
  const lostFixture = build({
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10 },
    ],
  });
  lostFixture.state.tokens["ali-well"] = {
    owner: "", explicitOwner: false, type: "oil_well", label: "Old Well", region: "reg-ali-1",
    links: [], capacity: 2, reserve: 123456, construction: null, variables: {}, flows: {},
  };
  const paused = run(lostFixture, 1, {
    mode: "shadow",
    commands: [{ type: "orderExpansion", polity: "Aland", tokenId: "ali-well", capacity: 3, ic: 0 }],
  });
  const withMissingTarget = clone(paused.state);
  delete withMissingTarget.tokens["ali-well"];
  const lostShadow = run(lostFixture, 2, { state: withMissingTarget, mode: "shadow" });
  assert.deepEqual(lostShadow.events, [], "shadow mode emits no construction_lost events");
  assert.equal(lostShadow.state.polities.Aland.bottlenecks.some((entry) => entry.code === "construction_lost" && entry.advisory === true), true);
  assert.deepEqual(lostShadow.state.modern.constructions, {});
});

// ---------------------------------------------------------------------------
// 10. Allocation / cancellation on any kind; cancel has no effect on targets
// ---------------------------------------------------------------------------

test("setConstructionAllocation and cancelConstruction work on expand/retool; cancelling leaves targets untouched with no refund", () => {
  const slowTypes = defaultTokenTypes({
    oil_well: {
      id: "oil_well", label: "Oil Well", role: "source", markerKind: "derrick", output: "fuel",
      outputPerCapacity: 100, inputs: [], laborPerCapacity: 10, priority: 80, buildCost: 0, buildTicks: 0,
      construction: { icDaysPerCapacity: 1000, inputs: [{ resource: "metals", perCapacity: 1 }], reservePerCapacity: 500000 },
    },
    refinery: {
      id: "refinery", label: "Refinery", role: "transform", markerKind: "refinery", output: "parts",
      outputPerCapacity: 20, inputs: [{ resource: "metals", perCapacity: 10 }], laborPerCapacity: 10,
      priority: 50, buildCost: 0, buildTicks: 0,
      construction: { icDaysPerCapacity: 1000, inputs: [{ resource: "metals", perCapacity: 1 }] },
    },
  });
  const fixture = build({
    tokenTypes: slowTypes,
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10 },
      { id: "ali-well", type: "oil_well", region: "reg-ali-1", capacity: 2, reserve: 123456, label: "Old Well" },
      { id: "ali-office", type: "office", region: "reg-ali-2", capacity: 2, owner: "Aland", label: "Old Office" },
    ],
  });
  // 20 IC/day allocated against a 10 IC/day factory: each project gets 5 IC/day.
  // Tick-1 potential per project = 5 x 0.5 x 30 = 75 IC-days; targets are 3000/2000.
  const first = run(fixture, 1, {
    commands: [
      { type: "orderExpansion", polity: "Aland", tokenId: "ali-well", capacity: 3, ic: 10 },
      { type: "orderRetool", polity: "Aland", tokenId: "ali-office", tokenType: "refinery", capacity: 2, ic: 10 },
    ],
  });
  assert.equal(first.state.modern.constructions["expand-ali-well-1"].progressICDays, 75);
  assert.equal(first.state.modern.constructions["expand-ali-well-1"].efficiency, 0.58);
  assert.equal(first.state.modern.constructions["retool-ali-office-1"].progressICDays, 75);
  assert.equal(first.state.modern.constructions["retool-ali-office-1"].efficiency, 0.58);
  assert.equal(first.state.tokens["ali-well"].capacity, 2);
  assert.equal(first.state.tokens["ali-well"].type, "oil_well");
  assert.equal(first.state.tokens["ali-well"].label, "Old Well");
  assert.equal(first.state.tokens["ali-office"].type, "office");
  assert.equal(first.state.tokens["ali-office"].capacity, 2);
  assert.equal(first.state.tokens["ali-office"].label, "Old Office");
  assert.equal(first.state.tokens["ali-office"].explicitOwner, true);

  // Pause both projects: progress/efficiency hold, targets stay untouched.
  const second = run(fixture, 2, {
    state: first.state,
    commands: [
      { type: "setConstructionAllocation", polity: "Aland", id: "expand-ali-well-1", ic: 0 },
      { type: "setConstructionAllocation", polity: "Aland", id: "retool-ali-office-1", ic: 0 },
    ],
  });
  for (const id of ["expand-ali-well-1", "retool-ali-office-1"]) {
    const project = second.state.modern.constructions[id];
    assert.equal(project.status, "paused");
    assert.equal(project.icAllocated, 0);
    assert.equal(project.progressICDays, 75);
    assert.equal(project.efficiency, 0.58);
    assert.deepEqual(project.last, {
      workICDays: 0, inputs: { metals: 0 }, workers: 0, payroll: 0,
    });
    assert.equal(project.kind, id.startsWith("expand-") ? "expand" : "retool");
  }
  assert.equal(second.state.tokens["ali-well"].capacity, 2);
  assert.equal(second.state.tokens["ali-office"].type, "office");
  assert.equal(second.state.tokens["ali-office"].capacity, 2);

  // Cancel both: projects vanish, targets persist unchanged, spent materials are not refunded.
  const stocksBefore = clone(second.state.polities.Aland.stocks);
  const cancelled = run(fixture, 3, {
    state: second.state,
    commands: [
      { type: "cancelConstruction", polity: "Aland", id: "expand-ali-well-1" },
      { type: "cancelConstruction", polity: "Aland", id: "retool-ali-office-1" },
    ],
  });
  assert.deepEqual(cancelled.state.modern.constructions, {});
  assert.equal(cancelled.state.tokens["ali-well"].capacity, 2);
  assert.equal(cancelled.state.tokens["ali-well"].type, "oil_well");
  assert.equal(cancelled.state.tokens["ali-well"].label, "Old Well");
  assert.equal(cancelled.state.tokens["ali-office"].type, "office");
  assert.equal(cancelled.state.tokens["ali-office"].capacity, 2);
  assert.equal(cancelled.state.tokens["ali-office"].label, "Old Office");
  assert.equal(cancelled.state.tokens["ali-office"].region, "reg-ali-2");
  assert.deepEqual(
    { metals: cancelled.state.polities.Aland.stocks.metals, parts: cancelled.state.polities.Aland.stocks.parts },
    { metals: stocksBefore.metals, parts: stocksBefore.parts },
    "cancelling neither consumes nor refunds materials",
  );
  assert.deepEqual(cancelled.report.rejectedCommands, []);

  // Ordering and cancelling in one batch creates then removes the project with
  // no work and no effect on the target.
  const batchFixture = build({
    tokenTypes: slowTypes,
    instances: [
      { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10 },
      { id: "ali-well", type: "oil_well", region: "reg-ali-1", capacity: 2, reserve: 123456, label: "Old Well" },
    ],
  });
  const batch = run(batchFixture, 1, {
    commands: [
      { type: "orderExpansion", polity: "Aland", tokenId: "ali-well", capacity: 3, ic: 10, id: "temp-expand" },
      { type: "cancelConstruction", polity: "Aland", id: "temp-expand" },
    ],
  });
  assert.deepEqual(batch.report.rejectedCommands, []);
  assert.deepEqual(batch.state.modern.constructions, {});
  assert.equal(batch.state.tokens["ali-well"].capacity, 2);
  assert.equal(batch.state.polities.Aland.stocks.metals, 100000, "no construction work happened");
});

// ---------------------------------------------------------------------------
// 11. Forecast / commit / replay / reload round-trip
// ---------------------------------------------------------------------------

test("expand/retool projects and completion events survive forecast, commit, replay and reload", () => {
  // Expand completes on tick 2, retool completes on tick 3, so the three-tick
  // forecast span exercises in-progress projects, kind in report.modern, and
  // completion events across ticks.
  const slowTypes = defaultTokenTypes({
    oil_well: {
      id: "oil_well", label: "Oil Well", role: "source", markerKind: "derrick", output: "fuel",
      outputPerCapacity: 100, inputs: [], laborPerCapacity: 10, priority: 80, buildCost: 0, buildTicks: 0,
      construction: { icDaysPerCapacity: 150, inputs: [{ resource: "metals", perCapacity: 1 }], reservePerCapacity: 500000 },
    },
    refinery: {
      id: "refinery", label: "Refinery", role: "transform", markerKind: "refinery", output: "parts",
      outputPerCapacity: 20, inputs: [{ resource: "metals", perCapacity: 10 }], laborPerCapacity: 10,
      priority: 50, buildCost: 0, buildTicks: 0,
      construction: { icDaysPerCapacity: 100, inputs: [{ resource: "metals", perCapacity: 1 }] },
      variables: [
        { id: "wear", label: "Wear", kind: "stock", initial: 7, unit: "pts" },
        { id: "wear_double", label: "Wear x2", kind: "derived", formula: "wear * 2", unit: "pts" },
      ],
    },
  });
  const slowInstances = [
    { id: "ali-factory", type: "factory", region: "reg-ali-1", capacity: 10 },
    { id: "ali-well", type: "oil_well", region: "reg-ali-1", capacity: 2, reserve: 123456, label: "Old Well" },
    { id: "ali-office", type: "office", region: "reg-ali-2", capacity: 2, owner: "Aland", label: "Old Office" },
  ];
  const fixture = build({ tokenTypes: slowTypes, instances: slowInstances });
  fixture.state.modern.pendingOrders = [
    { type: "orderExpansion", polity: "Aland", tokenId: "ali-well", capacity: 1, ic: 5 },
    { type: "orderRetool", polity: "Aland", tokenId: "ali-office", tokenType: "refinery", capacity: 2, ic: 5 },
  ];
  const before = JSON.stringify(fixture.state);
  const options = {
    definition: fixture.definition,
    state: fixture.state,
    mapFacts: FACTS,
    fromDate: "2030-01-01",
    toDate: "2030-04-01",
    mode: "constrained",
    round: 9,
  };
  const forecast = forecastEconomy(options);
  assert.equal(JSON.stringify(fixture.state), before, "forecast never mutates the base state or pending orders");
  assert.equal(forecast.forecast.ticks, 3);
  assert.equal(forecast.reports.length, 3);

  // Tick 1: both projects in progress at 75 IC-days; report.modern exposes kind.
  assert.equal(forecast.reports[0].modern.pendingOrders.length, 0);
  assert.equal(forecast.reports[0].modern.constructions["expand-ali-well-1"].kind, "expand");
  assert.equal(forecast.reports[0].modern.constructions["retool-ali-office-1"].kind, "retool");
  assert.equal(forecast.reports[0].modern.constructions["expand-ali-well-1"].progressICDays, 75);
  assert.equal(forecast.reports[0].modern.constructions["retool-ali-office-1"].progressICDays, 75);
  assert.deepEqual(forecast.reports[0].events, []);

  // Tick 2: expand reaches its 150 IC-days target (75 + 75 capped) and completes;
  // retool continues to 162 IC-days of 200.
  assert.deepEqual(Object.keys(forecast.reports[1].modern.constructions), ["retool-ali-office-1"]);
  assert.equal(forecast.reports[1].modern.constructions["retool-ali-office-1"].progressICDays, 162);
  assert.equal(forecast.reports[1].events.length, 1);
  assert.equal(forecast.reports[1].events[0].code, "construction_complete");
  assert.equal(forecast.reports[1].events[0].construction, "expand-ali-well-1");
  assert.equal(forecast.reports[1].events[0].description, "Aland: Old Well complete in reg-ali-1.");
  assert.equal(forecast.reports[1].events[0].round, 9);
  assert.equal(forecast.reports[1].events[0].id, `engine-econ-${compactDate(dateAt(2))}-01`);
  assert.equal(forecast.reports[1].tokens["ali-well"].capacity, 3);
  assert.equal(forecast.reports[1].tokens["ali-well"].reserve, 123456 - 200 - 200);

  // Tick 3: retool completes (remaining 38 IC-days); its target changes type.
  assert.deepEqual(forecast.reports[2].modern.constructions, {});
  assert.equal(forecast.reports[2].events.length, 1);
  assert.equal(forecast.reports[2].events[0].code, "construction_complete");
  assert.equal(forecast.reports[2].events[0].construction, "retool-ali-office-1");
  assert.equal(forecast.reports[2].events[0].description, "Aland: Old Office complete in reg-ali-2.");
  assert.equal(forecast.reports[2].events[0].round, 9);
  assert.equal(forecast.reports[2].events[0].id, `engine-econ-${compactDate(dateAt(3))}-01`);
  assert.equal(forecast.reports[2].tokens["ali-office"].type, "refinery");
  assert.equal(forecast.reports[2].tokens["ali-office"].capacity, 2);
  assert.deepEqual(forecast.reports[2].tokens["ali-office"].variables, { wear: 7, wear_double: 14 });

  // Aggregate events are in tick/completion order.
  assert.deepEqual(forecast.events.map((event) => [event.date, event.code, event.construction]), [
    [dateAt(2), "construction_complete", "expand-ali-well-1"],
    [dateAt(3), "construction_complete", "retool-ali-office-1"],
  ]);
  const finalWell = forecast.state.tokens["ali-well"];
  assert.equal(finalWell.capacity, 3);
  assert.equal(finalWell.reserve, 123456 - 200 - 200 - 300, "200 fuel on ticks 1-2 at capacity 2, then 300 on tick 3 at capacity 3");
  assert.equal(forecast.state.modern.pendingOrders.length, 0);

  // The forecast matches direct ticking of the same base.
  const directFixture = build({ tokenTypes: slowTypes, instances: slowInstances });
  assert.deepEqual(directFixture.definition, fixture.definition, "the direct-tick fixture uses the same definition");
  directFixture.state.modern.pendingOrders = clone(fixture.state.modern.pendingOrders);
  let directState = directFixture.state;
  const directReports = [];
  const directEvents = [];
  for (let index = 1; index <= 3; index += 1) {
    const out = run(directFixture, index, { state: directState, round: 9 });
    directState = out.state;
    directReports.push(out.report);
    directEvents.push(...out.events);
  }
  assert.deepEqual(forecast.state.modern, directState.modern);
  assert.deepEqual(forecast.state.tokens, directState.tokens);
  assert.deepEqual(forecast.events, directEvents);
  assert.deepEqual(forecast.reports.map((report) => report.modern), directReports.map((report) => report.modern));
  assert.deepEqual(forecast.reports.map((report) => report.events), directReports.map((report) => report.events));

  // Commit once; commit marker differs, ledger state matches the forecast.
  const committed = commitEconomyForecast({ state: fixture.state, definition: fixture.definition, forecast: forecast.forecast });
  assert.equal(committed.committed, true);
  assert.equal(committed.alreadyCommitted, false);
  assert.equal(committed.state.lastCommittedKey, forecast.forecast.key);
  assert.deepEqual(committed.events, forecast.events);
  assert.deepEqual(committed.state.modern, forecast.state.modern);
  assert.deepEqual(committed.state.tokens, forecast.state.tokens);
  assert.deepEqual(forecast.reports.map((report) => report.events).flat(), forecast.events);

  // Reload normalization preserves completed tokens and events-shaped state.
  const restored = normalizeEconomyState(JSON.parse(JSON.stringify(committed.state)), fixture.definition);
  assert.deepEqual(restored, committed.state, "committed state round-trips through JSON and normalization");

  // Replay from the original base yields the identical state and events.
  const replay = forecastEconomy(options);
  assert.deepEqual(replay.state, forecast.state);
  assert.deepEqual(replay.events, forecast.events);
  assert.deepEqual(replay.reports, forecast.reports);

  // Committing an in-progress expand/retool keeps both projects and their kinds.
  const inProgress = forecastEconomy({
    definition: fixture.definition,
    state: fixture.state,
    mapFacts: FACTS,
    fromDate: "2030-01-01",
    toDate: "2030-02-01",
    mode: "constrained",
  });
  assert.equal(inProgress.forecast.ticks, 1);
  const committedProgress = commitEconomyForecast({ state: fixture.state, definition: fixture.definition, forecast: inProgress.forecast });
  assert.equal(committedProgress.state.modern.constructions["expand-ali-well-1"].kind, "expand");
  assert.equal(committedProgress.state.modern.constructions["retool-ali-office-1"].kind, "retool");
  assert.deepEqual(
    normalizeEconomyState(JSON.parse(JSON.stringify(committedProgress.state)), fixture.definition),
    committedProgress.state,
  );
});
