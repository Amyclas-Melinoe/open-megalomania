/*! Open Megalomania — fork: the Industry drawer's helpers, world writes, wiring and catalog contract, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/GameUI/industryUi.test.js
//
// The panel is JSX and only renders in a browser. This file pins the contract
// the Industry drawer relies on three ways:
//   1. the pure helpers in industryModel.js (equipment catalog/grouping/inputs,
//      spare-aware effective IC/day, efficiency-ramp first-unit ETA, product
//      change/retool semantics, tax projection and validation, plain-word order
//      descriptions, queue filtering and the pure world transforms that append
//      and withdraw pending orders without mutating);
//   2. the source boundary of industry.jsx: it reads the runtime world/game and
//      the engine projection, writes only by handing a pure transform to
//      mutateWorldState, never asks the AI or the network, marks engine data
//      data-no-translate, and stays flat and neutral at phone width;
//   3. the wiring in main.jsx (lazy panel, HUD button above Construction,
//      exclusive toggles, back-to-close, resize, mobile) and the player notice
//      and English catalog entries (sorted, collision-checked against the
//      institution screens).

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { extractFromSource, catalogText } from "../../../scripts/i18n/extractStrings.mjs";
import { buildMapFacts } from "../../engine/map/mapFacts.js";
import { SYNTHETIC_WORLD, syntheticRegionsFeatureCollection } from "../../engine/map/syntheticMap.js";
import { buildModernEconomyDefinition } from "../../engine/economy/modernPreset.js";
import { createEconomyState } from "../../engine/economy/state.js";
import { tickEconomy } from "../../engine/economy/tick.js";
import { projectLedger } from "../../engine/economy/summary.js";
import {
  INDUSTRY_MESSAGES,
  INDUSTRY_ORDER_TYPES,
  MAX_PENDING_ORDERS,
  buildCancelLineOrder,
  buildSetLineOrder,
  buildSetPolicyOrder,
  categoryLabel,
  describeIndustryOrder,
  effectiveIC,
  effectiveIndustryIC,
  equipmentGroups,
  equipmentInputsText,
  estimateFirstUnitTicks,
  filterEquipment,
  filterIndustryPendingOrders,
  filterLineQueuedOrders,
  finiteNumber,
  formatIndustryNumber,
  formatQty,
  isIndustryOrder,
  lineLastTickOf,
  lineProgressOf,
  lineRetoolOf,
  lineStatusOf,
  normalizeEquipmentList,
  occupiedFactoryNote,
  parseLineAllocation,
  parseProductChange,
  parseStartLineForm,
  parseTaxForm,
  prepareIndustryPendingOrderWrite,
  productChangePreview,
  readEquipmentCatalog,
  readFactoryPool,
  readProductionLine,
  readTaxPolicy,
  retoolTicksOf,
  taxProjection,
  withdrawPendingOrderFromWorld,
} from "./industryModel.js";
import { NOTICE_UPDATES } from "./updates/notes.js";

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8");
const industry = read("./industry.jsx");
const model = read("./industryModel.js");
const main = read("./main.jsx");
const notes = read("./updates/notes.js");
const institutionSource = `${read("./InstitutionsWorkspace.jsx")}\n${read("./InstitutionAuthoringPanel.jsx")}`;
const catalog = JSON.parse(read("../../../public/lang/catalog-en.json"));
const catalogSet = new Set(catalog);

// A small fixture built from the modern preset: 90 equipment items, an office,
// a power plant and a 10 IC/day factory. Enough fuel, metals, rare materials
// and parts for a line to work for several ticks.
const economyFixture = () => {
  const facts = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });
  const definition = buildModernEconomyDefinition(facts, {
    polities: [{
      polity: "Aland",
      population: 120000,
      treasury: 2_000_000_000,
      debt: 0,
      gdpPerPerson: 30000,
      taxRate: 0.25,
      stocks: { metals: 500000, rare_materials: 50000, parts: 50000, fuel: 5000, electricity: 0 },
    }],
    sites: [
      { type: "office", region: "reg-ali-1", capacity: 2, owner: "Aland" },
      { type: "power", region: "reg-ali-1", capacity: 1, owner: "Aland" },
      { type: "factory", region: "reg-ali-2", capacity: 10, owner: "Aland" },
    ],
  });
  const state = createEconomyState(definition, { startDate: "2030-01-01" });
  return { facts, definition, state };
};

const tickWithOrders = ({ fixture, state, tickNumber, orders }) => {
  // An explicit `orders` list replaces the pending queue for this tick; without
  // one, whatever the state already carries is left for the engine to apply.
  const queued = orders === undefined ? state : { ...state, modern: { ...state.modern, pendingOrders: orders } };
  const date = new Date(Date.UTC(2030, 0, 1 + 30 * tickNumber)).toISOString().slice(0, 10);
  return tickEconomy({ definition: fixture.definition, state: queued, mapFacts: fixture.facts, mode: "constrained", date, commands: [] });
};

const project = (fixture, state) => projectLedger({
  definition: fixture.definition,
  state,
  mode: "constrained",
  player: "Aland",
  focusPolity: "Aland",
}).polities[0];

// ---------------------------------------------------------------------------
// Pure helpers: equipment catalog, inputs, grouping and search.

const RAW_EQUIPMENT = [
  { id: "truck", label: "Truck", category: "land", issue: "1 truck", icDays: 35, manpower: 10, inputs: { metals: 120, parts: 8 }, outputKind: "stockpile" },
  { id: "drone", label: "Recon Drone", category: "air", issue: "1 drone", icDays: 12.5, manpower: 0, inputs: { metals: 4, rare_materials: 0.5 }, outputKind: "stockpile" },
  { id: "shell", label: "155 mm Shell", category: "ammunition", issue: "1 round", icDays: 0.01, manpower: 0, inputs: { metals: 0.2, rare_materials: 0.0005 }, outputKind: "stockpile" },
  { id: "parts", label: "Parts", category: "part", issue: "1 t", icDays: 0.5, manpower: 0, inputs: { metals: 2 }, outputKind: "resource", outputResource: "parts" },
];
const RAW_RESOURCES = [
  { id: "metals", label: "Metals", unit: "t" },
  { id: "rare_materials", label: "Rare materials", unit: "t" },
  { id: "parts", label: "Parts", unit: "t" },
];

test("readEquipmentCatalog reads full inputs and manpower from the world definition, with the projection as fallback", () => {
  // Raw world definition is primary: inputs and manpower are present.
  const full = readEquipmentCatalog({ economyDefinition: { resources: RAW_RESOURCES, modern: { equipment: RAW_EQUIPMENT } } }, null);
  assert.equal(full.length, 4);
  const truck = full.find((item) => item.id === "truck");
  assert.equal(truck.label, "Truck");
  assert.equal(truck.category, "land");
  assert.equal(truck.issue, "1 truck");
  assert.equal(truck.icDays, 35);
  assert.equal(truck.manpower, 10);
  assert.deepEqual(truck.inputs.map((input) => [input.resourceId, input.label, input.unit, input.amount]), [
    ["metals", "Metals", "t", 120],
    ["parts", "Parts", "t", 8],
  ]);
  const drone = full.find((item) => item.id === "drone");
  assert.deepEqual(drone.inputs.map((input) => [input.resourceId, input.amount]), [["metals", 4], ["rare_materials", 0.5]]);
  const parts = full.find((item) => item.id === "parts");
  assert.equal(parts.outputKind, "resource");
  assert.equal(parts.outputResource, "parts");
  assert.equal(parts.outputLabel, "Parts");

  // Projection's compact equipment list is the fallback when the raw
  // definition is absent: labels/costs survive, inputs/manpower default safely.
  const projected = {
    definition: {
      resources: RAW_RESOURCES,
      modern: {
        equipment: [
          { id: "truck", label: "Truck", category: "land", issue: "1 truck", icDays: 35 },
          { id: "drone", label: "Recon Drone", category: "air", issue: "1 drone", icDays: 12.5 },
        ],
      },
    },
  };
  const fallback = readEquipmentCatalog(null, projected);
  assert.equal(fallback.length, 2);
  assert.deepEqual(fallback[0].inputs, []);
  assert.equal(fallback[0].manpower, 0);
  assert.equal(fallback[0].icDays, 35);
  // An empty raw list also falls back.
  const emptyRaw = readEquipmentCatalog({ economyDefinition: { resources: RAW_RESOURCES, modern: { equipment: [] } } }, projected);
  assert.equal(emptyRaw.length, 2);
  // Garbage in, empty out (never throws).
  assert.deepEqual(readEquipmentCatalog(null, null), []);
  assert.deepEqual(normalizeEquipmentList([null, "junk", { id: "" }], RAW_RESOURCES), []);
});

test("occupiedFactoryNote explains an occupied factory site and stays empty when none are", () => {
  assert.equal(occupiedFactoryNote(0), "");
  assert.equal(occupiedFactoryNote(-1), "");
  assert.equal(occupiedFactoryNote("x"), "");
  assert.equal(occupiedFactoryNote(1), "1 owned factory site is under enemy occupation and adds nothing to the factory pool.");
  assert.equal(occupiedFactoryNote(2), "2 owned factory sites are under enemy occupation and add nothing to the factory pool.");
});

test("the modern preset exposes 90 products with full inputs and manpower, grouped by category", () => {
  const { definition } = economyFixture();
  const equipment = readEquipmentCatalog({ economyDefinition: definition }, null);
  assert.equal(equipment.length, 90, "the preset ships 90 equipment items");
  for (const item of equipment) {
    assert.ok(item.id && item.label && item.category && item.issue, `${item.id} carries its identity`);
    assert.ok(item.icDays > 0, `${item.id} has a positive IC-days cost`);
    assert.ok(typeof item.manpower === "number");
    assert.ok(Array.isArray(item.inputs));
  }
  const heavy = equipment.find((item) => item.id === "heavy-brigade");
  assert.equal(heavy.label, "Heavy (tank) Brigade");
  assert.equal(heavy.icDays, 5500);
  assert.equal(heavy.manpower, 2100);
  assert.equal(equipmentInputsText(heavy), "90,000 t Metals, 1,800 t Rare materials, 4,000 t Parts");
  const shell = equipment.find((item) => item.id === "shell-155");
  assert.equal(shell.icDays, 0.01);
  assert.equal(shell.manpower, 0);
  assert.equal(equipmentInputsText(shell), "0.2 t Metals, 0.01 t Rare materials, 0.02 t Parts", "tiny inputs keep enough decimals");

  const groups = equipmentGroups(equipment);
  const categories = groups.map((group) => group.category);
  assert.equal(new Set(categories).size, categories.length, "each category appears once");
  for (const expected of ["land", "air", "naval", "space", "munitions", "ammunition", "facilities", "part"]) {
    assert.ok(categories.includes(expected), `category ${expected} is offered`);
  }
  assert.equal(groups.find((group) => group.category === "land").label, "Land");
  assert.equal(groups.reduce((sum, group) => sum + group.items.length, 0), 90, "every product is in exactly one group");
  assert.equal(categoryLabel("rare_materials"), "Rare Materials");
  assert.equal(categoryLabel(""), "");
});

test("filterEquipment and equipmentGroups search label, issue, category and id, keeping order", () => {
  const groups = equipmentGroups(RAW_EQUIPMENT, "drone");
  assert.deepEqual(groups.map((group) => group.category), ["air"]);
  assert.deepEqual(groups[0].items.map((item) => item.id), ["drone"]);
  assert.deepEqual(filterEquipment(RAW_EQUIPMENT, "AMMUNITION").map((item) => item.id), ["shell"], "category search is case-insensitive");
  assert.deepEqual(filterEquipment(RAW_EQUIPMENT, "1 round").map((item) => item.id), ["shell"], "issue search works");
  assert.deepEqual(filterEquipment(RAW_EQUIPMENT, "part").map((item) => item.id), ["parts"], "id/label search works");
  assert.equal(filterEquipment(RAW_EQUIPMENT, "").length, 4, "blank search returns everything");
  assert.deepEqual(equipmentGroups(RAW_EQUIPMENT, "zzz"), [], "no match → no groups");
  // Groups keep first-appearance order (land, air, ammunition, part).
  assert.deepEqual(equipmentGroups(RAW_EQUIPMENT).map((group) => group.category), ["land", "air", "ammunition", "part"]);
});

// ---------------------------------------------------------------------------
// Pure helpers: shared pool, effective IC/day and the first-unit ETA.

test("readFactoryPool reads the shared pool with safe fallbacks", () => {
  const modern = {
    lines: [{ icAllocated: 4 }, { icAllocated: 2.5 }],
    constructions: [{ icAllocated: 1.5 }],
    factory: {
      capacityIC: 10,
      allocatedIC: 8,
      usedIC: 7.5,
      workers: 400,
      productionAllocatedIC: 6.5,
      constructionAllocatedIC: 1.5,
      spareIC: 2,
    },
  };
  const pool = readFactoryPool(modern);
  assert.equal(pool.capacityIC, 10);
  assert.equal(pool.productionAllocatedIC, 6.5);
  assert.equal(pool.constructionAllocatedIC, 1.5);
  assert.equal(pool.spareIC, 2);
  assert.equal(pool.workers, 400);
  assert.equal(pool.usedIC, 7.5);
  assert.equal(pool.lineCount, 2);
  assert.equal(pool.constructionCount, 1);
  // Older/partial projections: split allocations and spare are derived.
  const derived = readFactoryPool({ lines: [{ icAllocated: 3 }], constructions: [{ icAllocated: 2 }], factory: { capacityIC: 10, allocatedIC: 6 } });
  assert.equal(derived.productionAllocatedIC, 3);
  assert.equal(derived.constructionAllocatedIC, 2);
  assert.equal(derived.spareIC, 5);
  assert.equal(readFactoryPool(null).capacityIC, 0);
  assert.equal(readFactoryPool({}).spareIC, 0);
});

test("effectiveIndustryIC only scales a request down when the pool is over-asked (same rule as construction)", () => {
  assert.equal(effectiveIC, effectiveIndustryIC, "effectiveIC is the same function under the task's name");
  assert.equal(effectiveIndustryIC({ requestedIC: 4, existingAllocatedIC: 6, capacityIC: 10 }), 4);
  assert.equal(effectiveIndustryIC({ requestedIC: 8, existingAllocatedIC: 2, capacityIC: 10 }), 8);
  assert.equal(effectiveIndustryIC({ requestedIC: 6, existingAllocatedIC: 6, capacityIC: 10 }), 5, "6 × 10 / 12");
  assert.equal(effectiveIndustryIC({ requestedIC: 4, existingAllocatedIC: 16, capacityIC: 10 }), 2, "4 × 10 / 20");
  assert.equal(effectiveIndustryIC({ requestedIC: 0, existingAllocatedIC: 6, capacityIC: 10 }), 0);
  assert.equal(effectiveIndustryIC({ requestedIC: 4, existingAllocatedIC: 0, capacityIC: 0 }), 0, "no factories, no work");
  assert.equal(effectiveIndustryIC({ requestedIC: "abc", existingAllocatedIC: 6, capacityIC: 10 }), 0);
  assert.equal(effectiveIndustryIC({ requestedIC: 5, existingAllocatedIC: 0, capacityIC: 10 }), 5, "no construction, full spare");
});

test("estimateFirstUnitTicks simulates the efficiency ramp and caps at 100%", () => {
  // Flat efficiency: 30 IC-days at 1 IC/day × 50% × 30 days = 15 per tick → 2 ticks.
  assert.deepEqual(
    estimateFirstUnitTicks({ icDaysPerUnit: 30, icPerDay: 1, efficiency: 0.5, efficiencyGainPerTick: 0, workDaysPerTick: 30 }),
    { ticks: 2, days: 60, months: 2 },
  );
  // No ramp: 100 / 15 = 6.67 → 7 ticks. With +8 points per tick: 6 ticks.
  assert.equal(estimateFirstUnitTicks({ icDaysPerUnit: 100, icPerDay: 1, efficiency: 0.5, efficiencyGainPerTick: 0, workDaysPerTick: 30 }).ticks, 7);
  assert.equal(estimateFirstUnitTicks({ icDaysPerUnit: 100, icPerDay: 1, efficiency: 0.5, efficiencyGainPerTick: 0.08, workDaysPerTick: 30 }).ticks, 6);
  // A gain large enough to overshoot is capped at efficiency 1: 15 + 30 + 30 = 75 ≥ 50 in 3 ticks.
  assert.equal(estimateFirstUnitTicks({ icDaysPerUnit: 50, icPerDay: 1, efficiency: 0.5, efficiencyGainPerTick: 10, workDaysPerTick: 30 }).ticks, 3, "efficiency never rises above 1");
  // A 10 IC/day line makes its 100 IC-days first unit in one tick at 50% efficiency.
  assert.deepEqual(
    estimateFirstUnitTicks({ icDaysPerUnit: 100, icPerDay: 10, efficiency: 0.5, efficiencyGainPerTick: 0.08, workDaysPerTick: 30 }),
    { ticks: 1, days: 30, months: 1 },
  );
  // Months are game days / 30, so a shorter work tick shows a fraction of a month.
  assert.deepEqual(
    estimateFirstUnitTicks({ icDaysPerUnit: 15, icPerDay: 1, efficiency: 1, efficiencyGainPerTick: 0, workDaysPerTick: 15 }),
    { ticks: 1, days: 15, months: 0.5 },
  );
  // The preset line (4 IC/day, 50% start, +8 points) finishes a 350 IC-day unit first:
  // tick 1: 4×0.5×30 = 60; tick 2: 4×0.58×30 = 69.6; tick 3: 79.2; tick 4: 88.8; 60+69.6+79.2+88.8 = 297.6; tick 5: 98.4 → 396 ≥ 350.
  assert.equal(estimateFirstUnitTicks({ icDaysPerUnit: 350, icPerDay: 4, efficiency: 0.5, efficiencyGainPerTick: 0.08, workDaysPerTick: 30 }).ticks, 5);
  // A spare-scaled request (10 capacity, 8 already asked, 4 requested → 3.33 effective)
  // is slower than the same request with spare room.
  const shared = effectiveIndustryIC({ requestedIC: 4, existingAllocatedIC: 8, capacityIC: 10 });
  const slow = estimateFirstUnitTicks({ icDaysPerUnit: 100, icPerDay: shared, efficiency: 0.5, efficiencyGainPerTick: 0, workDaysPerTick: 30 });
  const fast = estimateFirstUnitTicks({ icDaysPerUnit: 100, icPerDay: 4, efficiency: 0.5, efficiencyGainPerTick: 0, workDaysPerTick: 30 });
  assert.equal(slow.ticks, 2, "50 per tick at 3.33 effective → 2 ticks");
  assert.equal(fast.ticks, 2);
  assert.ok(shared < 4);
  // Nothing to do / can never start / never finishes.
  assert.deepEqual(estimateFirstUnitTicks({ icDaysPerUnit: 0, icPerDay: 1, efficiency: 0.5 }), { ticks: 0, days: 0, months: 0 });
  assert.equal(estimateFirstUnitTicks({ icDaysPerUnit: 100, icPerDay: 0, efficiency: 0.5 }), null);
  assert.equal(estimateFirstUnitTicks({ icDaysPerUnit: 100, icPerDay: 1, efficiency: 0, efficiencyGainPerTick: 0 }), null);
  assert.equal(estimateFirstUnitTicks({ icDaysPerUnit: 100, icPerDay: 1, efficiency: 0.5, workDaysPerTick: 0 }), null);
  assert.equal(estimateFirstUnitTicks({ icDaysPerUnit: 100, icPerDay: 0.01, efficiency: 0.01, efficiencyGainPerTick: 0, maxTicks: 3 }), null, "too slow to finish within the cap");
});

test("formatIndustryNumber, formatQty and finiteNumber read input boxes cleanly", () => {
  assert.equal(formatIndustryNumber(0.5), "0.5");
  assert.equal(formatIndustryNumber(1.0000001), "1");
  assert.equal(formatIndustryNumber("2.50"), "2.5");
  assert.equal(formatIndustryNumber(0), "0");
  assert.equal(formatIndustryNumber(""), "");
  assert.equal(formatIndustryNumber("abc"), "");
  assert.equal(formatQty(0.0005), "0.0005");
  assert.equal(formatQty(90000), "90,000");
  assert.equal(finiteNumber(""), null, "a blank box is missing, not zero");
  assert.equal(finiteNumber("   "), null);
  assert.equal(finiteNumber(null), null);
  assert.equal(finiteNumber(false), null);
  assert.equal(finiteNumber("0"), 0);
  assert.equal(finiteNumber("2.5"), 2.5);
  assert.equal(finiteNumber("nope"), null);
});

// ---------------------------------------------------------------------------
// Pure helpers: product-change / retool semantics and the line commands.

test("productChangePreview describes the engine's retool rules and returns null for no change", () => {
  const rates = { retoolTicks: 2, efficiencyStart: 0.5 };
  const equipment = [{ id: "truck", label: "Truck" }, { id: "drone", label: "Recon Drone" }];
  const line = { id: "line-truck-1", product: "truck", productLabel: "Truck", icAllocated: 4 };
  assert.equal(productChangePreview({ line, product: "", rates, equipment }), null, "no selection is not a change");
  assert.equal(productChangePreview({ line, product: "truck", rates, equipment }), null, "same product only updates IC/day");
  const preview = productChangePreview({ line, product: "drone", rates, equipment });
  assert.deepEqual(preview, {
    changed: true,
    currentProduct: "truck",
    nextProduct: "drone",
    nextLabel: "Recon Drone",
    retoolTicks: 2,
    pausesWork: true,
    resetsProgress: true,
    resetsEfficiency: true,
    efficiencyStart: 0.5,
    efficiencyStartPercent: 50,
  });
  // A scenario with zero retool ticks switches at once: no paused work.
  const instant = productChangePreview({ line, product: "drone", rates: { retoolTicks: 0, efficiencyStart: 0.6 }, equipment });
  assert.equal(instant.pausesWork, false);
  assert.equal(instant.retoolTicks, 0);
  assert.equal(instant.efficiencyStart, 0.6);
  // Unknown label falls back to the product id; missing line has no change.
  assert.equal(productChangePreview({ line, product: "mystery", rates, equipment }).nextLabel, "mystery");
  assert.equal(productChangePreview({ line: null, product: "drone", rates, equipment }), null);
  assert.equal(retoolTicksOf({ retoolTicks: 3.9 }), 3);
  assert.equal(retoolTicksOf({}), 0);
});

test("the line order builders emit exactly the engine's command fields", () => {
  assert.deepEqual(buildSetLineOrder({ polity: "Aland", product: "truck", ic: 4 }), {
    type: "setLine", polity: "Aland", product: "truck", ic: 4,
  });
  assert.equal(Object.hasOwn(buildSetLineOrder({ polity: "Aland", product: "truck", ic: 4 }), "id"), false, "a new line has no id; the engine allocates one");
  assert.deepEqual(buildSetLineOrder({ polity: " Aland ", id: "line-truck-1", product: "truck", ic: "6.5" }), {
    type: "setLine", polity: "Aland", id: "line-truck-1", product: "truck", ic: 6.5,
  });
  assert.deepEqual(buildSetLineOrder({ polity: "Aland", id: "line-truck-1", product: "drone", ic: -3 }), {
    type: "setLine", polity: "Aland", id: "line-truck-1", product: "drone", ic: 0,
  }, "a negative IC/day is clamped to 0, never sent as negative");
  assert.deepEqual(buildCancelLineOrder({ polity: "Aland", id: "line-truck-1" }), { type: "cancelLine", polity: "Aland", id: "line-truck-1" });
  assert.deepEqual(buildSetPolicyOrder({ polity: "Aland", taxRate: 0.3 }), { type: "setPolicy", polity: "Aland", taxRate: 0.3 });
  assert.equal(buildSetPolicyOrder({ polity: "Aland", taxRate: 1.5 }).taxRate, 1, "fraction clamped to 1");
  assert.equal(buildSetPolicyOrder({ polity: "Aland", taxRate: -0.2 }).taxRate, 0, "fraction clamped to 0");
  assert.equal(INDUSTRY_ORDER_TYPES.includes("setLine") && INDUSTRY_ORDER_TYPES.includes("cancelLine") && INDUSTRY_ORDER_TYPES.includes("setPolicy"), true);
  assert.equal(INDUSTRY_ORDER_TYPES.includes("orderConstruction"), false, "construction commands belong to the Construction drawer");
});

test("parseStartLineForm, parseLineAllocation and parseProductChange validate their forms", () => {
  const equipment = [{ id: "truck", label: "Truck" }];
  const empty = parseStartLineForm({ product: "", ic: "4", equipment });
  assert.equal(empty.ok, false);
  assert.equal(empty.errors.product, INDUSTRY_MESSAGES.productRequired);
  const unknown = parseStartLineForm({ product: "ghost", ic: "4", equipment });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.errors.product, INDUSTRY_MESSAGES.unknownProduct);
  const badIc = parseStartLineForm({ product: "truck", ic: "-1", equipment });
  assert.equal(badIc.ok, false);
  assert.equal(badIc.errors.ic, INDUSTRY_MESSAGES.badIc);
  const good = parseStartLineForm({ product: "truck", ic: "4.5", equipment });
  assert.equal(good.ok, true);
  assert.deepEqual(good.errors, {});
  assert.deepEqual(good.values, { product: "truck", ic: 4.5 });
  assert.equal(good.equipment.id, "truck");
  assert.equal(parseStartLineForm({ product: "truck", ic: "0", equipment }).ok, true, "0 IC/day is allowed (queued paused)");
  assert.equal(parseStartLineForm({ product: "truck", ic: "", equipment }).errors.ic, INDUSTRY_MESSAGES.badIc);
  assert.equal(parseStartLineForm({ product: "truck", ic: "4" }).ok, true, "membership is only checked when a catalog is passed");

  assert.equal(parseLineAllocation({ ic: "6" }).ok, true);
  assert.equal(parseLineAllocation({ ic: "0" }).ok, true);
  assert.equal(parseLineAllocation({ ic: "-0.1" }).errors.ic, INDUSTRY_MESSAGES.badIc);
  assert.equal(parseLineAllocation({ ic: "abc" }).errors.ic, INDUSTRY_MESSAGES.badIc);

  const line = { product: "truck" };
  assert.equal(parseProductChange({ line, product: "" }).errors.product, INDUSTRY_MESSAGES.productRequired);
  assert.equal(parseProductChange({ line, product: "truck" }).errors.product, INDUSTRY_MESSAGES.sameProduct);
  const change = parseProductChange({ line, product: "drone" });
  assert.equal(change.ok, true);
  assert.deepEqual(change.values, { product: "drone", currentProduct: "truck", changed: true });
});

// ---------------------------------------------------------------------------
// Pure helpers: tax policy projection and validation.

test("readTaxPolicy reads the current rate, GDP and tax revenue with missing-economy safety", () => {
  const row = { policies: { taxRate: 0.28 }, modern: { gdpMonthly: 250000000, taxRevenue: 70000000 } };
  const tax = readTaxPolicy(row);
  assert.equal(tax.hasEconomy, true);
  assert.equal(tax.hasGdp, true);
  assert.equal(tax.currentRate, 0.28);
  assert.equal(tax.currentPercent, 28);
  assert.equal(tax.currentPercentText, "28%");
  assert.equal(tax.gdpMonthly, 250000000);
  assert.equal(tax.taxRevenue, 70000000);
  // Missing modern block: no economy, no GDP, nothing to project.
  const legacy = readTaxPolicy({});
  assert.equal(legacy.hasEconomy, false);
  assert.equal(legacy.hasGdp, false);
  assert.equal(legacy.currentRate, 0);
  assert.equal(legacy.gdpMonthly, 0);
  assert.equal(legacy.taxRevenue, 0);
  assert.equal(legacy.currentPercentText, "0%");
  // Rate is clamped to 0..1 and a tiny GDP still reads as GDP.
  assert.equal(readTaxPolicy({ policies: { taxRate: 2 }, modern: { gdpMonthly: 1, taxRevenue: 0 } }).currentRate, 1);
  assert.equal(readTaxPolicy({ policies: { taxRate: -1 } }).currentRate, 0);
  assert.equal(readTaxPolicy({ policies: { taxRate: 0.285 }, modern: { gdpMonthly: 100 } }).currentPercentText, "28.5%");
});

test("taxProjection projects GDP × entered rate and clamps the entered percentage to 0–100", () => {
  const base = taxProjection({ gdpMonthly: 1000, currentRate: 0.2, percent: "30" });
  assert.equal(base.enteredPercent, 30);
  assert.equal(base.fraction, 0.3);
  assert.equal(base.projectedRevenue, 300);
  assert.equal(base.currentRevenue, 200);
  assert.equal(base.deltaRevenue, 100);
  assert.equal(taxProjection({ gdpMonthly: 1000, currentRate: 0.2, percent: 28.5 }).projectedRevenue, 285);
  assert.equal(taxProjection({ gdpMonthly: 1000, currentRate: 0.2, percent: "100" }).projectedRevenue, 1000);
  assert.equal(taxProjection({ gdpMonthly: 1000, currentRate: 0.2, percent: "0" }).projectedRevenue, 0);
  // Out-of-range entries are clamped for the projection even though the form flags them.
  const high = taxProjection({ gdpMonthly: 1000, currentRate: 0.2, percent: 150 });
  assert.equal(high.enteredPercent, 100);
  assert.equal(high.projectedRevenue, 1000);
  const low = taxProjection({ gdpMonthly: 1000, currentRate: 0.2, percent: -10 });
  assert.equal(low.enteredPercent, 0);
  assert.equal(low.projectedRevenue, 0);
  // Blank input has no projection; missing GDP projects 0 rather than NaN.
  assert.equal(taxProjection({ gdpMonthly: 1000, currentRate: 0.2, percent: "" }).projectedRevenue, null);
  assert.equal(taxProjection({ gdpMonthly: 0, currentRate: 0.2, percent: 30 }).projectedRevenue, 0);
  assert.equal(taxProjection({ gdpMonthly: undefined, currentRate: undefined, percent: 30 }).projectedRevenue, 0);
  assert.equal(taxProjection({ gdpMonthly: 1000, currentRate: 0.2, percent: "abc" }).projectedRevenue, null);
});

test("parseTaxForm validates 0–100% inclusively and returns the fraction the engine wants", () => {
  const good = parseTaxForm({ percent: "28", gdpMonthly: 1000, currentRate: 0.2 });
  assert.equal(good.ok, true);
  assert.deepEqual(good.errors, {});
  assert.equal(good.values.percent, 28);
  assert.equal(good.values.fraction, 0.28);
  assert.equal(good.values.projectedRevenue, 280);
  assert.equal(good.projection.projectedRevenue, 280);
  assert.equal(parseTaxForm({ percent: "0", gdpMonthly: 1000 }).ok, true);
  assert.equal(parseTaxForm({ percent: "100", gdpMonthly: 1000 }).values.fraction, 1);
  for (const bad of ["", "abc", "-1", "100.1", "150", null, undefined]) {
    const parsed = parseTaxForm({ percent: bad, gdpMonthly: 1000, currentRate: 0.2 });
    assert.equal(parsed.ok, false, `percent ${String(bad)} is refused`);
    assert.equal(parsed.errors.taxRate, INDUSTRY_MESSAGES.badTaxRate);
  }
  // Even a refused out-of-range number projects at the clamped boundary.
  const high = parseTaxForm({ percent: "150", gdpMonthly: 1000 });
  assert.equal(high.ok, false);
  assert.equal(high.values.clampedPercent, 100);
  assert.equal(high.values.fraction, 1);
  assert.equal(high.values.projectedRevenue, 1000);
  const low = parseTaxForm({ percent: "-5", gdpMonthly: 1000 });
  assert.equal(low.values.fraction, 0);
  assert.equal(low.values.projectedRevenue, 0);
});

// ---------------------------------------------------------------------------
// Pure helpers: pending orders (filter, descriptions, append and withdraw).

const ORDER_CONTEXT = {
  productLabels: { "fpv-battalion": "FPV/UAS Battalion", "fpv-brigade": "FPV/UAS Brigade" },
  lineNames: { "line-fpv-battalion-1": "FPV/UAS Battalion" },
  lines: [{ id: "line-fpv-battalion-1", product: "fpv-battalion", productLabel: "FPV/UAS Battalion" }],
  rates: { retoolTicks: 2 },
};

test("isIndustryOrder and filterIndustryPendingOrders scope to the player's line/policy orders with original indexes", () => {
  const raw = [
    { type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-ali-1", capacity: 1, ic: 2 }, // 0 construction
    { type: "setLine", polity: "Aland", product: "fpv-battalion", ic: 4 }, // 1 industry
    { type: "setPolicy", polity: "Borland", taxRate: 0.3 }, // 2 another polity
    { type: "cancelLine", polity: "Aland", id: "line-fpv-battalion-1" }, // 3 industry
    { type: "orderRetool", polity: "Aland", tokenId: "site-1", tokenType: "factory", ic: 1 }, // 4 construction
    { type: "setPolicy", polity: "Aland", taxRate: 0.3 }, // 5 industry
  ];
  assert.equal(isIndustryOrder(raw[0], "Aland"), false);
  assert.equal(isIndustryOrder(raw[1], "Aland"), true);
  assert.equal(isIndustryOrder(raw[2], "Aland"), false, "another polity's policy is not ours");
  assert.equal(isIndustryOrder(raw[1], ""), true, "no player name keeps the row (projection already scoped it)");
  assert.equal(isIndustryOrder(null, "Aland"), false);
  assert.equal(isIndustryOrder({ type: "setLine" }, "Aland"), true, "a missing polity row is kept for the player");

  const rows = filterIndustryPendingOrders(raw, "Aland");
  assert.deepEqual(rows.map((row) => row.index), [1, 3, 5], "original indexes, not filtered positions");
  assert.deepEqual(rows.map((row) => row.type), ["setLine", "cancelLine", "setPolicy"]);
  assert.equal(Object.hasOwn(rows[0], "index"), true);
  // The projection's own rows already carry their original indexes; those win
  // over the array position.
  const projectedRows = [
    { index: 4, type: "setLine", polity: "Aland", product: "fpv-brigade", ic: 2 },
    { index: 9, type: "setPolicy", polity: "Aland", taxRate: 0.3 },
  ];
  assert.deepEqual(filterIndustryPendingOrders(projectedRows, "Aland").map((row) => row.index), [4, 9]);
  // Accepts the modern block itself, and malformed input yields an empty list.
  assert.deepEqual(filterIndustryPendingOrders({ pendingOrders: raw }, "Aland").map((row) => row.index), [1, 3, 5]);
  assert.deepEqual(filterIndustryPendingOrders(null, "Aland"), []);
  assert.deepEqual(filterIndustryPendingOrders({ pendingOrders: "nope" }, "Aland"), []);
  // A row with a null index falls back to its position rather than index 0.
  assert.equal(filterIndustryPendingOrders([{ index: null, type: "setPolicy", polity: "Aland", taxRate: 0.2 }], "Aland")[0].index, 0);
});

test("describeIndustryOrder writes plain words for start, update, retool, cancel and tax orders", () => {
  assert.equal(
    describeIndustryOrder({ type: "setLine", polity: "Aland", product: "fpv-battalion", ic: 4 }, ORDER_CONTEXT),
    "Start production line for FPV/UAS Battalion at 4 IC/day",
    "a new line has no id yet",
  );
  assert.equal(
    describeIndustryOrder({ type: "setLine", polity: "Aland", id: "line-fpv-battalion-1", product: "fpv-battalion", ic: 6 }, ORDER_CONTEXT),
    "Change IC/day on FPV/UAS Battalion to 6 IC/day",
    "same product only changes IC/day",
  );
  assert.equal(
    describeIndustryOrder({ type: "setLine", polity: "Aland", id: "line-fpv-battalion-1", product: "fpv-brigade", ic: 6 }, ORDER_CONTEXT),
    "Retool FPV/UAS Battalion to FPV/UAS Brigade (6 IC/day, 2 retool ticks)",
    "a different product is a retool",
  );
  assert.equal(
    describeIndustryOrder({ type: "setLine", polity: "Aland", id: "line-fpv-battalion-1", product: "fpv-brigade", ic: 6 }, { ...ORDER_CONTEXT, rates: { retoolTicks: 1 } }),
    "Retool FPV/UAS Battalion to FPV/UAS Brigade (6 IC/day, 1 retool tick)",
  );
  assert.equal(
    describeIndustryOrder({ type: "setLine", polity: "Aland", id: "line-fpv-battalion-1", product: "fpv-brigade", ic: 6 }, { ...ORDER_CONTEXT, rates: { retoolTicks: 0 } }),
    "Retool FPV/UAS Battalion to FPV/UAS Brigade (6 IC/day)",
  );
  assert.equal(
    describeIndustryOrder({ type: "cancelLine", polity: "Aland", id: "line-fpv-battalion-1" }, ORDER_CONTEXT),
    "Cancel production line FPV/UAS Battalion",
  );
  assert.equal(
    describeIndustryOrder({ type: "setPolicy", polity: "Aland", taxRate: 0.3 }, ORDER_CONTEXT),
    "Set tax rate to 30%",
  );
  assert.equal(
    describeIndustryOrder({ type: "setPolicy", polity: "Aland", taxRate: 0.285 }, ORDER_CONTEXT),
    "Set tax rate to 28.5%",
  );
  assert.equal(
    describeIndustryOrder({ type: "setPolicy", polity: "Aland", taxRate: 0.3, spendingPerCapita: 100 }, ORDER_CONTEXT),
    "Set tax rate to 30% and spending per person to 100",
  );
  // Unknown lines/products fall back to ids instead of crashing.
  assert.equal(
    describeIndustryOrder({ type: "setLine", polity: "Aland", id: "line-gone-1", product: "ghost", ic: 2 }, { productLabels: {}, lines: [], rates: {} }),
    "Change IC/day on line-gone-1 to 2 IC/day",
  );
  assert.equal(describeIndustryOrder({ type: "mystery", polity: "Aland" }, ORDER_CONTEXT), "Queued order: mystery");
  assert.equal(describeIndustryOrder(null, ORDER_CONTEXT), "");
});

test("prepareIndustryPendingOrderWrite appends without mutating, creates state if absent and caps the queue", () => {
  const { definition, state } = economyFixture();
  const setLine = buildSetLineOrder({ polity: "Aland", product: "fpv-battalion", ic: 4 });
  const construction = { type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-ali-1", capacity: 1, ic: 2 };
  const baseWorld = {
    economyDefinition: definition,
    economy: { ...state, modern: { ...state.modern, pendingOrders: [construction] } },
  };
  const prepared = prepareIndustryPendingOrderWrite(baseWorld, setLine, { startDate: "2030-01-01" });
  assert.equal(prepared.ok, true);
  assert.deepEqual(prepared.world.economy.modern.pendingOrders, [construction, setLine]);
  assert.notEqual(prepared.world.economy.modern.pendingOrders, baseWorld.economy.modern.pendingOrders);
  assert.equal(baseWorld.economy.modern.pendingOrders.length, 1, "the old world is untouched");
  assert.equal(baseWorld.economy.modern.pendingOrders[0], construction);
  assert.equal(prepared.orders.length, 2);
  // A world with a definition but no economy state yet gains a fresh state with
  // the order queued.
  const fresh = prepareIndustryPendingOrderWrite({ economyDefinition: definition }, setLine, { startDate: "2030-01-01" });
  assert.equal(fresh.ok, true);
  assert.equal(fresh.world.economy.startedAt, "2030-01-01");
  assert.deepEqual(fresh.world.economy.modern.pendingOrders, [setLine]);
  assert.deepEqual(fresh.world.economyDefinition, definition);
  // A state with a modern block but no pendingOrders array gains one.
  const { pendingOrders: _dropped, ...modernWithoutOrders } = state.modern;
  const noOrders = prepareIndustryPendingOrderWrite({ economyDefinition: definition, economy: { ...state, modern: modernWithoutOrders } }, setLine);
  assert.equal(noOrders.ok, true);
  assert.deepEqual(noOrders.world.economy.modern.pendingOrders, [setLine]);
  // Queue cap.
  const fullOrders = Array.from({ length: MAX_PENDING_ORDERS }, (_, index) => ({ type: "setLine", polity: "Aland", product: "truck", ic: index }));
  const fullWorld = { economyDefinition: definition, economy: { ...state, modern: { ...state.modern, pendingOrders: fullOrders } } };
  const refused = prepareIndustryPendingOrderWrite(fullWorld, setLine);
  assert.equal(refused.ok, false);
  assert.equal(refused.error, INDUSTRY_MESSAGES.queueFull);
  assert.equal(Object.hasOwn(refused, "world"), false);
  assert.equal(fullWorld.economy.modern.pendingOrders.length, MAX_PENDING_ORDERS, "nothing was appended to the full queue");
  assert.equal(prepareIndustryPendingOrderWrite(fullWorld, setLine, { max: MAX_PENDING_ORDERS + 1 }).ok, true);
  // Refusals: no economy, no modern block, bad arguments.
  assert.equal(prepareIndustryPendingOrderWrite(null, setLine).error, INDUSTRY_MESSAGES.orderFailed);
  assert.equal(prepareIndustryPendingOrderWrite({}, setLine).error, INDUSTRY_MESSAGES.noEconomy);
  assert.equal(prepareIndustryPendingOrderWrite({ economy: {} }, setLine).error, INDUSTRY_MESSAGES.noEconomy, "no definition to build from");
  assert.equal(prepareIndustryPendingOrderWrite({ economyDefinition: { id: "legacy", modern: null }, economy: { version: 1, definitionId: "legacy", modern: null } }, setLine).error, INDUSTRY_MESSAGES.noModern);
  assert.equal(prepareIndustryPendingOrderWrite({ economyDefinition: definition }, null).error, INDUSTRY_MESSAGES.orderFailed);
});

test("withdrawPendingOrderFromWorld removes an industry order at its original index without renumbering the rest", () => {
  const { definition, state } = economyFixture();
  const construction = { type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-ali-1", capacity: 1, ic: 2 };
  const setLine = buildSetLineOrder({ polity: "Aland", product: "fpv-battalion", ic: 4 });
  const tax = buildSetPolicyOrder({ polity: "Aland", taxRate: 0.3 });
  const orders = [construction, setLine, tax];
  const world = { economyDefinition: definition, economy: { ...state, ticks: 9, modern: { ...state.modern, pendingOrders: orders } } };
  // Withdrawing the industry order at index 1 (the construction order at index 0
  // and policy order at index 2 were queued before/after it) keeps both others
  // in their original order.
  const next = withdrawPendingOrderFromWorld(world, 1);
  assert.deepEqual(next.economy.modern.pendingOrders, [construction, tax]);
  assert.notEqual(next.economy.modern.pendingOrders, orders);
  assert.equal(orders.length, 3, "the old array still holds all three");
  assert.equal(world.economy.modern.pendingOrders, orders);
  assert.equal(next.economy.ticks, 9);
  assert.equal(next.economyDefinition, definition);
  // The projection's `index` may arrive as a numeric string.
  assert.deepEqual(withdrawPendingOrderFromWorld(world, "2").economy.modern.pendingOrders, [construction, setLine]);
  // Out-of-range or malformed indices change nothing.
  for (const bad of [-1, 3, 99, "x", 1.5, null, undefined]) {
    assert.equal(withdrawPendingOrderFromWorld(world, bad), null, `index ${String(bad)} is refused`);
  }
  assert.equal(withdrawPendingOrderFromWorld({}, 0), null);
  assert.equal(withdrawPendingOrderFromWorld({ economy: { modern: {} } }, 0), null);
  assert.equal(withdrawPendingOrderFromWorld({ economy: { modern: { pendingOrders: [] } } }, 0), null);
});

// ---------------------------------------------------------------------------
// Pure helpers: production-line reads.

test("lineStatusOf, lineProgressOf, lineRetoolOf and lineLastTickOf read every field the card shows", () => {
  assert.deepEqual(lineStatusOf({ status: "active" }), { code: "active", label: "Active", tone: "good" });
  assert.deepEqual(lineStatusOf({ status: "retooling" }), { code: "retooling", label: "Retooling", tone: "warn" });
  assert.deepEqual(lineStatusOf({ status: "paused" }), { code: "paused", label: "Paused", tone: "neutral" });
  assert.deepEqual(lineStatusOf({ status: "weird", retoolTicksRemaining: 2 }), { code: "retooling", label: "Retooling", tone: "warn" }, "unknown status falls back to retooling when ticks remain");
  assert.equal(lineStatusOf({ status: "" }).code, "paused");

  const progress = lineProgressOf({ icDays: 350, progressICDays: 175, queuedUnits: 3 });
  assert.equal(progress.icDays, 350);
  assert.equal(progress.progressICDays, 175);
  assert.equal(progress.ratio, 0.5);
  assert.equal(progress.queuedUnits, 3);
  assert.equal(lineProgressOf({ icDays: 0, progressICDays: 5 }).ratio, 0, "no division by zero");
  assert.equal(lineProgressOf({ icDays: 100, progressICDays: 500 }).ratio, 1, "the bar never exceeds 100%");

  const retool = lineRetoolOf({ status: "retooling", retoolTicksRemaining: 2, pendingProduct: "truck", pendingProductLabel: "Truck" });
  assert.deepEqual(retool, { active: true, ticks: 2, pendingProduct: "truck", targetLabel: "Truck" });
  assert.equal(lineRetoolOf({ status: "active", pendingProduct: "", retoolTicksRemaining: 0 }).active, false);

  const last = lineLastTickOf({
    productLabel: "Truck",
    last: {
      workICDays: 12,
      workers: 400,
      payroll: 550000,
      outputUnits: 2,
      outputResource: "truck",
      outputLabel: "Truck",
      inputs: [
        { resourceId: "metals", label: "Metals", unit: "t", amount: 240 },
        { resourceId: "rare_materials", label: "Rare materials", unit: "t", amount: 0.0005 },
      ],
    },
  }, "$");
  assert.equal(last.workers, 400);
  assert.equal(last.payroll, 550000);
  assert.equal(last.payrollText, "550,000 $");
  assert.equal(last.outputUnits, 2);
  assert.equal(last.outputLabel, "Truck");
  assert.equal(last.outputText, "2 Truck");
  assert.equal(last.inputs.length, 2);
  assert.equal(last.inputsText, "240 t Metals, 0.0005 t Rare materials");
  // Missing last tick and empty inputs fall back to zero/empty, never throw.
  const empty = lineLastTickOf({ productLabel: "Drone" });
  assert.equal(empty.workers, 0);
  assert.equal(empty.outputText, "0 Drone");
  assert.equal(empty.inputsText, "");
});

test("readProductionLine scopes queued changes and bottleneck notes to the line", () => {
  const line = {
    id: "line-truck-1",
    polity: "Aland",
    product: "truck",
    productLabel: "Truck",
    category: "land",
    issue: "1 truck",
    icDays: 35,
    icAllocated: 4,
    progressICDays: 17.5,
    efficiency: 0.58,
    queuedUnits: 0,
    status: "active",
    retoolTicksRemaining: 0,
    pendingProduct: "",
    pendingProductLabel: "",
    last: {
      workICDays: 60,
      workers: 200,
      payroll: 275000,
      outputUnits: 0,
      outputLabel: "Truck",
      inputs: [{ resourceId: "metals", label: "Metals", unit: "t", amount: 60 }],
    },
  };
  const pendingOrders = [
    { index: 0, type: "setLine", polity: "Aland", id: "line-truck-1", product: "drone", ic: 4 },
    { index: 1, type: "setLine", polity: "Aland", product: "truck", ic: 2 },
    { index: 2, type: "setPolicy", polity: "Aland", taxRate: 0.3 },
    { index: 3, type: "cancelLine", polity: "Aland", id: "line-other-1" },
  ];
  const bottlenecks = [
    { code: "equipment_shortage", line: "line-truck-1", message: "Aland: line line-truck-1 lost 4 IC-days for want of Metals." },
    { code: "factory_capacity", message: "Aland: production lines and construction asked for 2 IC/day more." },
    { code: "equipment_shortage", line: "line-other-1", message: "other line" },
  ];
  const view = readProductionLine(line, { pendingOrders, bottlenecks, unitLabel: "Dollars" });
  assert.equal(view.id, "line-truck-1");
  assert.equal(view.productLabel, "Truck");
  assert.equal(view.status, "active");
  assert.equal(view.statusLabel, "Active");
  assert.equal(view.statusTone, "good");
  assert.equal(view.icAllocated, 4);
  assert.equal(view.icDays, 35);
  assert.equal(view.progressICDays, 17.5);
  assert.equal(view.progressRatio, 0.5);
  assert.equal(view.efficiency, 0.58);
  assert.equal(view.queuedUnits, 0);
  assert.equal(view.last.workers, 200);
  assert.equal(view.last.payrollText, "275,000 Dollars");
  assert.equal(view.last.outputText, "0 Truck");
  assert.equal(view.last.inputsText, "60 t Metals");
  // Only the setLine for THIS line blocks it; the fresh setLine (no id), the
  // policy order and another line's cancel do not.
  assert.deepEqual(view.queuedOrders.map((order) => order.index), [0]);
  assert.equal(view.blocked, true);
  assert.deepEqual(view.notes.map((entry) => entry.code), ["equipment_shortage"]);
  assert.equal(view.notes[0].line, "line-truck-1", "only line-scoped notes belong to the card");
  // A line with no queued changes is not blocked.
  const free = readProductionLine(line, { pendingOrders, bottlenecks, unitLabel: "Dollars" });
  assert.equal(free.blocked, true, "the pending setLine for the same line is still present");
  const noQueue = readProductionLine(line, { pendingOrders: pendingOrders.slice(1), bottlenecks: [], unitLabel: "Dollars" });
  assert.equal(noQueue.blocked, false);
  assert.deepEqual(noQueue.notes, []);
  // Retooling reads: pending target and ticks are on the card.
  const retooling = readProductionLine({ ...line, status: "retooling", retoolTicksRemaining: 2, pendingProduct: "drone", pendingProductLabel: "Recon Drone", progressICDays: 0, efficiency: 0.5 }, { pendingOrders: [], bottlenecks: [] });
  assert.equal(retooling.statusLabel, "Retooling");
  assert.equal(retooling.retool.active, true);
  assert.equal(retooling.retool.targetLabel, "Recon Drone");
  assert.equal(retooling.retool.ticks, 2);
  assert.equal(retooling.pendingProductLabel, "Recon Drone");
  assert.equal(retooling.retoolTicksRemaining, 2);
  // filterLineQueuedOrders ignores a blank line id and malformed lists.
  assert.deepEqual(filterLineQueuedOrders(pendingOrders, "line-truck-1").map((order) => order.index), [0]);
  assert.deepEqual(filterLineQueuedOrders(pendingOrders, ""), []);
  assert.deepEqual(filterLineQueuedOrders(null, "line-truck-1"), []);
});

// ---------------------------------------------------------------------------
// Integration with the engine's projection and tick: the shapes the panel
// reads survive projectLedger, and the orders it builds are what the engine
// applies on the next tick (and a withdrawn one is not).

test("industry orders survive projectLedger and the next engine tick: start, update, retool, cancel and tax", () => {
  const fixture = economyFixture();
  const before = project(fixture, fixture.state);
  assert.equal(before.modern.lines.length, 0);

  // Tick 1: queue a new line through the panel's pure transform + world helper.
  const setLine = buildSetLineOrder({ polity: "Aland", product: "fpv-battalion", ic: 4 });
  assert.equal(Object.hasOwn(setLine, "id"), false, "a new line has no id");
  const queued = prepareIndustryPendingOrderWrite({ economyDefinition: fixture.definition, economy: fixture.state }, setLine, { startDate: "2030-01-01" });
  assert.equal(queued.ok, true);
  const pending = project(fixture, queued.world.economy);
  assert.deepEqual(pending.modern.pendingOrders, [{ index: 0, ...setLine }]);
  const pendingRow = readProductionLine({ id: "not-yet", product: "fpv-battalion" });
  assert.equal(pendingRow.productLabel, "fpv-battalion");
  const tick1 = tickWithOrders({ fixture, state: queued.world.economy, tickNumber: 1 });
  const after1 = project(fixture, tick1.state);
  assert.equal(after1.modern.pendingOrders.length, 0, "the tick applied and cleared the queue");
  assert.equal(after1.modern.lines.length, 1);
  const line = after1.modern.lines[0];
  assert.equal(line.id, "line-fpv-battalion-1", "the engine allocated the deterministic id");
  assert.equal(line.product, "fpv-battalion");
  assert.equal(line.productLabel, "FPV/UAS Battalion");
  assert.equal(line.category, "land");
  assert.equal(line.issue, "1 battalion");
  assert.equal(line.icDays, 350);
  assert.equal(line.icAllocated, 4);
  assert.equal(line.progressICDays, 60, "4 IC/day × 50% × 30 days");
  assert.equal(line.efficiency, 0.58);
  assert.equal(line.status, "active");
  // The card reads every number the panel shows.
  const view = readProductionLine(line, { pendingOrders: after1.modern.pendingOrders, bottlenecks: after1.bottlenecks, unitLabel: "Dollars" });
  assert.equal(view.statusLabel, "Active");
  assert.equal(view.icAllocated, 4);
  assert.equal(view.progressICDays, 60);
  assert.ok(Math.abs(view.progressRatio - 60 / 350) < 1e-9);
  assert.equal(view.efficiency, 0.58);
  assert.equal(view.queuedUnits, 0);
  assert.equal(view.last.workers, 200, "4 IC/day × 50 workers per IC");
  assert.equal(view.last.payroll, 275000);
  assert.equal(view.last.outputUnits, 0);
  assert.equal(view.last.inputs.length, 3, "the last tick recorded metals, rare materials and parts");
  assert.equal(view.retool.active, false);
  // The pool split matches Construction's numbers.
  const pool = readFactoryPool(after1.modern);
  assert.equal(pool.productionAllocatedIC, 4);
  assert.equal(pool.constructionAllocatedIC, 0);
  assert.equal(pool.spareIC, 6);
  assert.equal(pool.capacityIC, 10);
  // The form's ETA and the projection's icDays agree.
  assert.equal(estimateFirstUnitTicks({ icDaysPerUnit: line.icDays, icPerDay: 4, efficiency: 0.5, efficiencyGainPerTick: 0.08, workDaysPerTick: 30 }).ticks, 5);
  // Description of the queued start order and the retool order.
  const context = { productLabels: { "fpv-battalion": "FPV/UAS Battalion", "fpv-brigade": "FPV/UAS Brigade" }, lines: after1.modern.lines, rates: { retoolTicks: 2 } };
  assert.equal(describeIndustryOrder({ type: "setLine", polity: "Aland", product: "fpv-battalion", ic: 4 }, context), "Start production line for FPV/UAS Battalion at 4 IC/day");

  // Tick 2: update IC/day with the same product — no retool, progress continues.
  const update = buildSetLineOrder({ polity: "Aland", id: line.id, product: line.product, ic: 6 });
  assert.equal(describeIndustryOrder({ index: 0, ...update }, context), "Change IC/day on FPV/UAS Battalion to 6 IC/day");
  let state = tickWithOrders({ fixture, state: tick1.state, tickNumber: 2, orders: [update] }).state;
  let after = project(fixture, state);
  let current = after.modern.lines[0];
  assert.equal(current.product, "fpv-battalion");
  assert.equal(current.icAllocated, 6);
  assert.equal(current.progressICDays, 164.4, "60 + 6 × 0.58 × 30");
  assert.equal(current.efficiency, 0.66);
  assert.equal(current.retoolTicksRemaining, 0);
  assert.equal(current.status, "active");

  // Tick 3: change product — the engine retools: old product stays, pendingProduct
  // is recorded, progress/efficiency reset, work pauses and a retool tick is consumed.
  const retool = buildSetLineOrder({ polity: "Aland", id: line.id, product: "fpv-brigade", ic: 6 });
  assert.equal(describeIndustryOrder({ index: 0, ...retool }, context), "Retool FPV/UAS Battalion to FPV/UAS Brigade (6 IC/day, 2 retool ticks)");
  state = tickWithOrders({ fixture, state, tickNumber: 3, orders: [retool] }).state;
  after = project(fixture, state);
  current = after.modern.lines[0];
  const retoolView = readProductionLine(current, { pendingOrders: [], bottlenecks: after.bottlenecks, unitLabel: "Dollars" });
  assert.equal(current.product, "fpv-battalion", "the old product stays until the retool finishes");
  assert.equal(current.pendingProduct, "fpv-brigade");
  assert.equal(current.pendingProductLabel, "FPV/UAS Brigade");
  assert.equal(current.icAllocated, 6);
  assert.equal(current.progressICDays, 0, "progress restarts from zero");
  assert.equal(current.efficiency, 0.5, "efficiency resets to the scenario's starting rate");
  assert.equal(current.retoolTicksRemaining, 1, "2 retool ticks, one consumed by this tick");
  assert.equal(current.status, "retooling");
  assert.equal(current.last.workICDays, 0, "no work happens while retooling");
  assert.equal(current.last.workers, 300, "staff are still paid while the line retools");
  assert.equal(retoolView.statusLabel, "Retooling");
  assert.equal(retoolView.retool.active, true);
  assert.equal(retoolView.retool.ticks, 1);
  assert.equal(retoolView.retool.targetLabel, "FPV/UAS Brigade");
  // Tick 4: the retool finishes and switches product; still no work that tick.
  state = tickWithOrders({ fixture, state, tickNumber: 4 }).state;
  after = project(fixture, state);
  current = after.modern.lines[0];
  assert.equal(current.product, "fpv-brigade");
  assert.equal(current.productLabel, "FPV/UAS Brigade");
  assert.equal(current.pendingProduct, "");
  assert.equal(current.retoolTicksRemaining, 0);
  assert.equal(current.progressICDays, 0);
  assert.equal(current.efficiency, 0.5);
  assert.equal(current.status, "paused");
  assert.equal(current.last.workICDays, 0);

  // Tick 5: the line works on the new product. Then queue a cancel: the line is
  // removed at the next tick and the pending queue is cleared.
  state = tickWithOrders({ fixture, state, tickNumber: 5 }).state;
  after = project(fixture, state);
  current = after.modern.lines[0];
  assert.equal(current.product, "fpv-brigade");
  assert.equal(current.status, "active");
  assert.ok(current.progressICDays > 0);
  const cancel = buildCancelLineOrder({ polity: "Aland", id: line.id });
  const queuedCancel = prepareIndustryPendingOrderWrite({ economyDefinition: fixture.definition, economy: state }, cancel, { startDate: "2030-01-01" });
  assert.deepEqual(queuedCancel.world.economy.modern.pendingOrders, [cancel]);
  state = tickWithOrders({ fixture, state: queuedCancel.world.economy, tickNumber: 6 }).state;
  after = project(fixture, state);
  assert.equal(after.modern.lines.length, 0, "the cancel order removed the line");
  assert.equal(after.modern.pendingOrders.length, 0);

  // Tax policy: a setPolicy order changes the next tick's rate, and a withdrawn
  // policy order never reaches the engine.
  const beforeTax = project(fixture, state);
  const taxOrder = buildSetPolicyOrder({ polity: "Aland", taxRate: 0.3 });
  const queuedTax = prepareIndustryPendingOrderWrite({ economyDefinition: fixture.definition, economy: state }, taxOrder, { startDate: "2030-01-01" });
  const pendingTaxRow = project(fixture, queuedTax.world.economy);
  assert.deepEqual(filterIndustryPendingOrders(pendingTaxRow.modern.pendingOrders, "Aland"), [{ index: 0, ...taxOrder }]);
  const withdrawn = withdrawPendingOrderFromWorld(queuedTax.world, 0);
  assert.deepEqual(project(fixture, withdrawn.economy).modern.pendingOrders, []);
  state = tickWithOrders({ fixture, state: withdrawn.economy, tickNumber: 7 }).state;
  assert.equal(project(fixture, state).policies.taxRate, 0.25, "the withdrawn order changed nothing");
  state = tickWithOrders({ fixture, state, tickNumber: 8, orders: [taxOrder] }).state;
  const afterTax = project(fixture, state);
  assert.equal(afterTax.policies.taxRate, 0.3, "the tax order applied on the next tick");
  assert.ok(afterTax.modern.gdpMonthly > 0);
  const tax = readTaxPolicy(afterTax);
  assert.equal(tax.currentRate, 0.3);
  assert.equal(tax.currentPercentText, "30%");
  assert.equal(taxProjection({ gdpMonthly: tax.gdpMonthly, currentRate: tax.currentRate, percent: 30 }).projectedRevenue, afterTax.modern.gdpMonthly * 0.3);
  assert.ok(beforeTax.modern.gdpMonthly > 0);
});

// ---------------------------------------------------------------------------
// Source boundary: reads, writes, no AI/network, flat style, accessibility.

test("the Industry panel reads the projection and writes only through mutateWorldState", () => {
  assert.match(industry, /import \{ mutateWorldState \} from "\.\.\/\.\.\/runtime\/gameState\.js";/);
  assert.equal((industry.match(/mutateWorldState\(/g) || []).length, 1, "every write funnels through the single mutateWorldState call");
  assert.match(industry, /const result = await mutateWorldState\(\(currentWorld\) => \{/);
  assert.match(industry, /prepareIndustryPendingOrderWrite\(currentWorld, order, \{ startDate: gameDate \}\)/);
  assert.match(industry, /withdrawPendingOrderFromWorld\(currentWorld, index\)/);
  // The pure helper never touches the runtime store; it builds new world objects.
  assert.doesNotMatch(model, /gameState\.js|mutateWorldState|writeWorldState|writeJson|readWorldState\(/);
  assert.match(model, /import \{ createEconomyState \} from "\.\.\/\.\.\/engine\/economy\/state\.js";/);
  assert.match(model, /import \{ createModernState \} from "\.\.\/\.\.\/engine\/economy\/modernState\.js";/);
  // The only helper reused from constructionModel.js is withdraw; production and
  // policy descriptions are local to industryModel.js.
  assert.match(model, /import \{ withdrawPendingOrderFromWorld \} from "\.\/constructionModel\.js";/);
  assert.doesNotMatch(model, /preparePendingOrderWrite|describePendingOrder|buildConstructionOrder|constructionCost|from "\.\/construction\.jsx"/);
  assert.match(model, /return \{ ok: true, world: \{ \.\.\.world, economy: \{ \.\.\.baseState, modern: nextModern \} \}, orders: nextOrders \};/);
  for (const source of [industry, model]) {
    assert.doesNotMatch(source, /\bworld\.economy\s*=|\bstate\.modern\.pendingOrders\s*=|\.pendingOrders\.push\(|\bstate\.modern\.pendingOrders\[\s*\d+\s*\]\s*=/);
    assert.doesNotMatch(source, /writeWorldState|readWorldState\(|writeJson|saveGame|saveScenario|saveLibrary|commitWorldLedger|advanceWorldLedger|tickEconomy|applyWorldLedger|applyEventImpactsToWorld/);
    assert.doesNotMatch(source, /from "\.\.\/AI\/|from "\.\.\/\.\.\/server\/|from "\.\.\/\.\.\/Game\/AI\//);
    assert.doesNotMatch(source, /sendMessage|callAI|runJsonTask|fetch\(|XMLHttpRequest|indexedDB|localStorage|sessionStorage|WebSocket|EventSource|navigator\.sendBeacon/);
  }
  // The panel's only engine import is the pure projection and its number formatter.
  assert.match(industry, /import \{ formatLedgerNumber, projectLedger \} from "\.\.\/\.\.\/engine\/economy\/summary\.js";/);
  assert.doesNotMatch(industry, /from "\.\.\/\.\.\/engine\/economy\/(?!summary\.js")/);
});

test("the panel reads world, game identity and active features and projects the focused player row", () => {
  assert.match(industry, /const world = useRuntimeState\("world"\);/);
  assert.match(industry, /const identity = useRuntimeState\("game", selectGameIdentity\);/);
  assert.match(industry, /const selectGameIdentity = \(game\) => \(\{ country: game\?\.country \|\| "", gameDate: game\?\.gameDate \|\| "" \}\);/);
  assert.match(industry, /const features = useActiveFeatures\(\);/);
  assert.match(industry, /const economy = economyOf\(features\);/);
  assert.match(industry, /const activeMode = economy\.enabled \? economy\.mode : "narrative";/);
  assert.match(industry, /projectLedger\(\{ definition, state: ledgerState, mode: activeMode, player: country, focusPolity: country \}\)/);
  assert.match(industry, /const definition = world\?\.economyDefinition \?\? null;/);
  assert.match(industry, /const ledgerState = world\?\.economy \?\? null;/);
  // The full equipment catalog (inputs and manpower) comes from the world
  // definition, projected equipment is only the fallback inside the helper.
  assert.match(industry, /const equipment = useMemo\(\(\) => readEquipmentCatalog\(world, projection\), \[world, projection\]\);/);
  assert.match(industry, /const lines = useMemo\(\(\) => \(Array\.isArray\(modern\?\.lines\) \? modern\.lines : \[\]\), \[modern\]\);/);
  assert.match(industry, /filterIndustryPendingOrders\(rawPendingOrders, country\)/);
  assert.match(industry, /const pool = useMemo\(\(\) => readFactoryPool\(modern\), \[modern\]\);/);
  // Occupied factory sites are already left out of the live pool total; the
  // drawer counts them from the focused row's tokens for its short note.
  assert.match(industry, /import \{ occupiedOwnedSites \} from "\.\/constructionModel\.js";/);
  assert.match(industry, /const occupiedFactories = useMemo\(\s*\(\) => occupiedOwnedSites\(\{ tokens: ownedTokens, owner: focusedRow\?\.polity \|\| country, role: "factory" \}\),\s*\[ownedTokens, focusedRow, country\],?\s*\);/);
  assert.match(industry, /readProductionLine\(line, \{ pendingOrders, bottlenecks: rowBottlenecks, unitLabel \}\)/);
  assert.match(industry, /readTaxPolicy\(focusedRow\)/);
  assert.match(industry, /const focusedRow = projection\.polities\.find\(\(row\) => row\.isPlayer\)/);
  assert.match(industry, /const modernRates = useMemo\(\(\) => projection\.definition\?\.modern \?\? \{\}, \[projection\.definition\]\);/);
});

test("the panel surfaces all its states, errors and bottlenecks from the focused row", () => {
  assert.match(industry, /const view = !worldReady\s+\? "loading"\s+: !installed\s+\? \(projection\.error \? "error" : "none"\)\s+: projection\.mode === "narrative"\s+\? "off"\s+: !focusedRow\s+\? "nopolities"\s+: \(!modern \|\| equipment\.length === 0\)\s+\? "nobuild"\s+: "industry";/);
  for (const prose of [
    "Opening industry",
    "This scenario does not define a productive economy",
    "The industry ledger could not be read",
    "The economy ledger is off",
    "No production lines can be run in this scenario",
    "No production lines are running. Start one below.",
    "No industry orders are waiting.",
    "Orders take effect on the next tick. Withdraw before time advances.",
    "The ledger has not run yet — these are starting values",
    "This ledger has no polities to show.",
  ]) {
    assert.ok(industry.includes(prose), `industry.jsx is missing state copy: ${prose}`);
  }
  assert.match(industry, /const rowBottlenecks = useMemo\(\s*\(\) => \(Array\.isArray\(focusedRow\?\.bottlenecks\) \? focusedRow\.bottlenecks : \[\]\),\s*\[focusedRow\],?\s*\);/);
  assert.match(industry, /const rejectedNotices = rowBottlenecks\.filter\(\(entry\) => entry\.code === "command_rejected"\);/);
  assert.match(industry, /const poolNotes = rowBottlenecks\.filter\(\(entry\) => \(entry\.code === "factory_capacity" \|\| entry\.code === "payroll_shortage"\) && !entry\.construction && !entry\.line\);/);
  assert.match(industry, /data-industry-view=\{view\}/);
  assert.match(industry, /role=\{feedback\.tone === "error" \? "alert" : "status"\}/);
  assert.match(industry, /data-industry-feedback=\{feedback\.tone\}/);
  assert.match(industry, /role="alert"/);
  assert.match(industry, /INDUSTRY_MESSAGES\.orderFailed/);
  assert.match(industry, /INDUSTRY_MESSAGES\.withdrawFailed/);
  assert.match(industry, /type="submit"/);
  assert.match(industry, /aria-label="Close industry"/);
  assert.match(industry, /title="Close industry"/);
  // Pending note only for a clean, not-yet-run ledger; state error gets its own note.
  assert.match(industry, /\{projection\.pending && !projection\.error && \(/);
  assert.match(industry, /\{projection\.error && \(/);
});

test("the sections cover pool, lines, start form, tax rate and the industry-only queue with their controls", () => {
  for (const heading of ["Factory pool", "Production lines", "Start a production line", "Tax rate", "Queued industry orders", "Order notices"]) {
    assert.ok(industry.includes(`title="${heading}"`), `missing section: ${heading}`);
  }
  // Factory pool: same metrics as Construction, both sharing the pool.
  for (const label of ["Total IC/day", "Production lines", "Construction", "Spare IC/day", "Factory workers", "Used last tick"]) {
    assert.ok(industry.includes(`label="${label}"`), `missing pool metric: ${label}`);
  }
  assert.match(industry, /data-industry-pool=""/);
  assert.match(industry, /data-industry-pool-metric=\{metric\}/);
  assert.match(industry, /data-industry-occupied-note=""/);
  assert.match(industry, /occupiedFactoryNote\(occupiedFactories\.length\)/);
  assert.match(industry, /pool\.productionAllocatedIC/);
  assert.match(industry, /pool\.constructionAllocatedIC/);
  assert.match(industry, /pool\.spareIC/);
  // Line card: status pill, progress, efficiency, last tick, retool, IC input +
  // Update, Change product + retool note, Cancel line with inline confirm.
  assert.match(industry, /data-industry-line=\{line\.id\} data-industry-line-status=\{line\.status\}/);
  for (const metric of ["allocated", "progress", "efficiency", "queued-units", "workers", "payroll", "output", "inputs", "retooling-to", "retool-ticks"]) {
    assert.ok(industry.includes(`metric="${metric}"`), `missing line metric: ${metric}`);
  }
  assert.match(industry, /label="Progress" value=\{`\$\{num\(line\.progressICDays\)\} \/ \$\{num\(line\.icDays\)\} IC-days · \$\{ratioPercent\(line\.progressRatio\)\}`\}/);
  assert.match(industry, /<Bar value=\{line\.progressRatio\} tone=\{line\.status === "paused" \? "warn" : "good"\} \/>/);
  assert.match(industry, /data-industry-ic-input=\{line\.id\}/);
  assert.match(industry, /data-industry-update=\{line\.id\}[\s\S]{0,180}>Update<\/button>/);
  assert.match(industry, /data-industry-product-select=\{line\.id\}/);
  assert.match(industry, /data-industry-retool-note=\{line\.id\}/);
  assert.match(industry, /data-industry-change-product=\{line\.id\}[\s\S]{0,180}>Change product<\/button>/);
  assert.match(industry, /data-industry-cancel=\{line\.id\}[\s\S]{0,180}>Cancel line<\/button>/);
  assert.match(industry, /data-industry-confirm-cancel=\{line\.id\}[\s\S]{0,180}>Cancel production line<\/button>/);
  assert.match(industry, /data-industry-keep=\{line\.id\}[\s\S]{0,180}>Keep line<\/button>/);
  assert.match(industry, />Cancel this production line\?<\/div>/);
  assert.match(industry, /Its product and progress are removed, and the factory IC\/day it uses is freed for other lines or construction\. Nothing is refunded\./);
  // Product change excludes the current product and carries a retool warning.
  assert.match(industry, /const retoolGroups = equipmentGroups\(equipment\.filter\(\(item\) => item\.id !== line\.product\)\);/);
  assert.match(industry, />Keep current product<\/option>/);
  assert.match(industry, /Changing product retools this line: production pauses for/);
  assert.match(industry, /productChangePreview\(\{/);
  // One queued change per line blocks the card's controls.
  assert.match(industry, /const blocked = line\.blocked \|\| disabled;/);
  assert.match(industry, /data-industry-line-queued=\{order\.index\}/);
  assert.match(industry, /data-industry-line-blocked=\{line\.id\}/);
  assert.match(industry, /A change is queued for this line\. Withdraw it under Queued industry orders to make another change\./);
  // Start form: search, grouped product picker, live per-unit costs, IC/day,
  // spare-aware effective IC, first-unit ETA and Submit.
  assert.match(industry, /data-industry-form=""/);
  assert.match(industry, /data-industry-product-search=""/);
  assert.match(industry, /data-industry-product=""/);
  assert.match(industry, /data-industry-product-details=""/);
  assert.match(industry, /data-industry-selected-product=\{selectedEquipment\.id\}/);
  assert.match(industry, /data-industry-ic=""/);
  assert.match(industry, /data-industry-eta=""/);
  assert.match(industry, /data-industry-submit=""/);
  assert.match(industry, /data-industry-effective-ic=""/);
  assert.match(industry, /<optgroup key=\{group\.category\} label=\{group\.label\} data-no-translate>/);
  assert.match(industry, /const eta = selectedEquipment && requestedIC !== null\s+\? estimateFirstUnitTicks\(\{/);
  assert.match(industry, /const overSpare = requestedIC !== null && requestedIC > pool\.spareIC \+ 1e-9;/);
  assert.match(industry, /const effectiveIC = effectiveIndustryIC\(\{ requestedIC: requestedIC \?\? 0, existingAllocatedIC, capacityIC: pool\.capacityIC \}\);/);
  assert.match(industry, /const existingAllocatedIC = pool\.productionAllocatedIC \+ pool\.constructionAllocatedIC;/);
  for (const label of ["IC-days per unit", "Inputs per unit", "Manpower per unit", "Issue", "Category"]) {
    assert.ok(industry.includes(`label="${label}"`), `missing product detail: ${label}`);
  }
  assert.match(industry, /onSubmit=\{handleStart\}/);
  assert.match(industry, /const searchable|handleSearchChange/);
  // Tax section: current rate, GDP, tax revenue, input, projection, Apply note.
  assert.match(industry, /data-industry-tax=""/);
  assert.match(industry, /data-industry-tax-current=""/);
  assert.match(industry, /data-industry-tax-input=""/);
  assert.match(industry, /data-industry-tax-projection=""/);
  assert.match(industry, /data-industry-tax-apply=""/);
  assert.match(industry, /data-industry-tax-apply=""[\s\S]{0,260}>Apply tax rate<\/button>/);
  assert.match(industry, /const taxParsed = parseTaxForm\(\{ percent: taxText, gdpMonthly: tax\.gdpMonthly, currentRate: tax\.currentRate \}\);/);
  assert.match(industry, /const taxApplyDisabled = busy \|\| !worldReady \|\| !country \|\| !modern \|\| !taxParsed\.ok;/);
  assert.match(industry, /onSubmit=\{handleApplyTax\}/);
  assert.match(industry, /handleApplyTax = async \(event\) => \{/);
  assert.match(industry, /buildSetPolicyOrder\(\{ polity: country, taxRate: taxParsed\.values\.fraction \}\)/);
  // Queued industry orders: only line/policy orders, original index, Withdraw.
  assert.match(industry, /data-industry-pending=\{order\.index\}/);
  assert.match(industry, /data-industry-pending-type=\{order\.type\}/);
  assert.match(industry, /data-industry-pending-empty=""/);
  assert.match(industry, /describeIndustryOrder\(order, orderContext\)/);
  assert.match(industry, /data-industry-withdraw=\{order\.index\}/);
  assert.match(industry, /onClick=\{\(\) => withdrawOrder\(order\)\}/);
  // Writes funnel through the model builders with the player's country.
  assert.match(industry, /buildSetLineOrder\(\{ polity: country, id: line\.id, product: line\.product, ic: parsed\.ic \}\)/);
  assert.match(industry, /buildSetLineOrder\(\{ polity: country, id: line\.id, product: preview\.nextProduct, ic: line\.icAllocated \}\)/);
  assert.match(industry, /buildCancelLineOrder\(\{ polity: country, id: line\.id \}\)/);
  assert.match(industry, /buildSetLineOrder\(\{ polity: country, product: selectedEquipment\.id, ic: startParsed\.values\.ic \}\)/);
});

test("engine data is data-no-translate while fixed prose stays translatable; inputs are labelled", () => {
  const marks = industry.match(/data-no-translate/g) || [];
  assert.ok(marks.length >= 25, `expected dynamic values to be marked data-no-translate, found ${marks.length}`);
  for (const [pattern, what] of [
    [/data-no-translate style=\{\{[^}]*\}\}>\{line\.productLabel\}<\/span>/, "line product label"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{line\.issue\}<\/span>/, "line issue"],
    [/data-no-translate style=\{inlineValueStyle\}>\{line\.id\}<\/strong>/, "line id"],
    [/label="Inputs last tick" value=\{line\.last\.inputsText \|\| "—"\} metric="inputs"/, "line inputs last tick"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{entry\.message\}<\/span>/, "bottleneck message"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{projection\.error\}<\/div>/, "engine error text"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{feedback\.detail\}<\/div>/, "queued-order description in feedback"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{describeIndustryOrder\(order, orderContext\)\}<\/span>/, "queued-order description"],
    [/<optgroup key=\{group\.category\} label=\{group\.label\} data-no-translate>/, "category group labels"],
    [/<option key=\{item\.id\} value=\{item\.id\} data-no-translate>/, "product option labels"],
    [/data-no-translate style=\{inlineValueStyle\}>\{country\}<\/strong>/, "country name"],
    [/data-no-translate style=\{inlineValueStyle\}>\{unitLabel\}<\/strong>/, "unit label"],
    [/data-no-translate style=\{inlineValueStyle\}>\{line\.id\}<\/strong>/, "line id in the meta row"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{line\.productLabel\}<\/div>/, "cancel confirmation line name"],
  ]) {
    assert.match(industry, pattern, `${what} should be inside data-no-translate`);
  }
  // Metric and pool figures are wrapped by their own components.
  assert.match(industry, /data-no-translate\s+style=\{\{[\s\S]*?\}\}\s*>\{value\}<\/span>/);
  assert.match(industry, /data-no-translate style=\{\{ marginTop: "\.14rem"[\s\S]*?\}\}>\{value\}<\/div>/);
  // Inputs have labels tied to their ids.
  assert.match(industry, /<label htmlFor="industry-product-search" style=\{fieldLabelStyle\}>Search products<\/label>/);
  assert.match(industry, /<label htmlFor="industry-product" style=\{fieldLabelStyle\}>Product<\/label>/);
  assert.match(industry, /<label htmlFor="industry-ic" style=\{fieldLabelStyle\}>IC\/day to allocate<\/label>/);
  assert.match(industry, /<label htmlFor="industry-tax-rate" style=\{fieldLabelStyle\}>Tax rate \(%\)<\/label>/);
  assert.match(industry, /<label htmlFor=\{`industry-ic-\$\{line\.id\}`\} style=\{fieldLabelStyle\}>IC\/day for this line<\/label>/);
  assert.match(industry, /<label htmlFor=\{`industry-product-\$\{line\.id\}`\} style=\{fieldLabelStyle\}>Change product<\/label>/);
  // Buttons are real buttons; tap rows carry the shared touch-target class and
  // the base buttons are at least 40px tall.
  assert.match(industry, /className="oh-tap-row"/);
  assert.match(industry, /className="oh-tap"/);
  assert.match(industry, /minHeight: "40px"/);
  assert.doesNotMatch(industry, /<div[^>]*onClick=/);
});

test("the Industry drawer follows the right-drawer pattern and stays flat and neutral", () => {
  // Pinned top/bottom/right, slides in, shared slide, same z-order as the Ledger.
  assert.match(industry, /position: "fixed",\s+top: 0,\s+bottom: 0,\s+right: 0,\s+transform: open \? "translateX\(0\)" : "translateX\(100%\)",/);
  assert.match(industry, /zIndex: isMobile \? 10040 : 9997,/);
  assert.match(industry, /transition: `transform \$\{ADVISOR_SLIDE\}, box-shadow \$\{ADVISOR_SLIDE\}`,/);
  assert.match(industry, /\? \{ left: 0, paddingTop: SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingLeft: SAFE_LEFT, paddingRight: SAFE_RIGHT, boxSizing: "border-box" \}/);
  assert.match(industry, /width: `calc\(\$\{width \|\| INDUSTRY_PANEL_WIDTH\} \+ \$\{SAFE_RIGHT\}\)`/);
  assert.match(industry, /typeof onResize === "function" && !isMobile/);
  assert.match(industry, /onPointerDown=\{handleResizeStart\}/);
  assert.match(industry, /onResize\(window\.innerWidth - moveEvent\.clientX\)/);
  assert.match(industry, /const INDUSTRY_PANEL_WIDTH = "min\(24rem, calc\(100vw - 1rem\)\)";/);
  // Escape closes the drawer on a desktop, as back does on a phone.
  assert.match(industry, /window\.addEventListener\("keydown", onKeyDown\);/);
  assert.match(industry, /if \(event\.key === "Escape"\) onClose\(\);/);
  assert.match(industry, /return \(\) => window\.removeEventListener\("keydown", onKeyDown\);/);
  assert.match(industry, /data-oh-industry=""/);
  assert.match(industry, /data-industry-view=\{view\}/);
  // Shared neutral/theme tokens, not baked-in coloured surfaces.
  assert.match(industry, /var\(--oh-grey-border/);
  assert.match(industry, /var\(--oh-grey-text/);
  assert.match(industry, /var\(--oh-grey-muted/);
  assert.match(industry, /var\(--oh-ui-overlay, rgba\(24, 24, 27, 0\.95\)\)/);
  assert.match(industry, /var\(--oh-ui-overlay-card/);
  assert.match(industry, /var\(--oh-ui-accent/);
  // Flat: no gradient, no background image, no purple tone or retired purple hex.
  for (const source of [industry, model]) {
    assert.doesNotMatch(source, /(?:linear|radial|conic)-gradient\s*\(|create(?:Linear|Radial|Conic)Gradient|backgroundImage/i);
    assert.doesNotMatch(source, /purple/i);
    assert.doesNotMatch(source, /#(?:7c3aed|8b5cf6|a78bfa|c4b5fd|ddd6fe|ede9fe|e9d5ff|f3f0ff)\b/i);
    assert.doesNotMatch(source, /rgba?\(\s*(?:109\s*,\s*66\s*,\s*217|124\s*,\s*58\s*,\s*237|139\s*,\s*92\s*,\s*246|154\s*,\s*127\s*,\s*255|167\s*,\s*139\s*,\s*250|196\s*,\s*181\s*,\s*253|237\s*,\s*233\s*,\s*254)/i);
  }
  // Flat bars: one grey track, one solid fill whose width is a percentage.
  assert.match(industry, /const Bar = \(\{ value, tone = "good" \}\) => \{/);
  assert.match(industry, /backgroundColor: "rgba\(255,255,255,\.08\)", borderRadius: "999px", height: "5px", overflow: "hidden"/);
  assert.match(industry, /width: `\$\{pct\}%`/);
  // Phone layout: form fields stack, the pool grid auto-fits, no fixed wide min-widths.
  assert.match(industry, /gridTemplateColumns: "repeat\(auto-fit, minmax\(7rem, 1fr\)\)"/);
  assert.doesNotMatch(industry, /minWidth: "(?:1[0-9]|[2-9][0-9])rem"/);
  assert.match(industry, /display: "flex", flexDirection: "column"/);
  // Numbers line up.
  const tabular = industry.match(/fontVariantNumeric: "tabular-nums"/g) || [];
  assert.ok(tabular.length >= 8, `expected tabular numbers across the panel, found ${tabular.length}`);
});

// ---------------------------------------------------------------------------
// main.jsx wiring: lazy panel, HUD button above Construction, exclusivity,
// back-to-close, logging.

test("main.jsx wires the Industry button above Construction, lazily and exclusively", () => {
  // Lazy: the panel's chunk is only fetched once the latch is set.
  assert.match(main, /const LazyIndustryPanel = lazy\(\(\) =>\s*import\("\.\/industry\.jsx"\)\.then\(\(module\) => \(\{ default: module\.IndustryPanel \}\)\),?\s*\);/);
  assert.match(main, /const \[isIndustryOpen, setIsIndustryOpen\] = useState\(false\);/);
  assert.match(main, /const \[shouldLoadIndustry, setShouldLoadIndustry\] = useState\(false\);/);
  assert.match(main, /useEffect\(\(\) => \{\s*if \(isIndustryOpen\) setShouldLoadIndustry\(true\);\s*\}, \[isIndustryOpen\]\);/);
  assert.match(main, /<Suspense fallback=\{null\}>\s*\{shouldLoadIndustry && \(\s*<LazyIndustryPanel\s+open=\{isIndustryOpen\}\s+onClose=\{\(\) => setIsIndustryOpen\(false\)\}\s+width=\{advisorCssWidth\}\s+onResize=\{handleAdvisorResize\}\s+onResizeEnd=\{handleAdvisorResizeEnd\}\s*\/>\s*\)\}\s*<\/Suspense>/);

  // The HUD button mirrors the Construction button: baseStyle + dockStyle, glass
  // tokens, themed, pressed state, beside the open drawer, above Construction's
  // button (20.4rem desktop; 14.1rem on a phone, above Construction's 10.6rem).
  assert.match(main, /const IndustryButton = \(\{ isIndustryOpen, isMobile, dockStyle, onToggle \}\) => \(/);
  assert.match(main, /title="Industry"[\s\S]{0,90}aria-label="Industry"[\s\S]{0,90}aria-pressed=\{isIndustryOpen\}[\s\S]{0,90}data-oh-theme-hud=""/);
  assert.match(main, /bottom: `calc\(\$\{isMobile \? "14\.1rem" : "20\.4rem"\} \+ \$\{SAFE_BOTTOM\}\)`,/);
  assert.match(main, /background: isIndustryOpen\s+\? "var\(--oh-ui-glass-active, rgba\(255,255,255,0\.085\)\)"\s+: "var\(--oh-ui-glass-pill, rgba\(35,35,39,0\.53\)\)",/);
  assert.match(main, /borderColor: isIndustryOpen \? "var\(--oh-ui-glass-active-line, var\(--oh-hud-border\)\)" : "var\(--oh-hud-border\)",/);
  assert.match(main, /const IndustryDockIcon = \(\) => \(/);
  assert.match(main, /<IndustryDockIcon \/>/);
  assert.match(main, /data-oh-industry-button=""/);

  // Mounted inside the game-entered HUD, after Construction; the lazy panel is
  // not in the HUD (the war room hides the HUD, the panel is outside).
  const hudFrom = main.indexOf('<div data-oh-hud="" style={hudStyle}>');
  assert.notEqual(hudFrom, -1);
  const hud = main.slice(hudFrom, main.indexOf("\n      </div>", hudFrom));
  const gate = hud.indexOf("{gameEntered && (");
  assert.notEqual(gate, -1);
  assert.ok(hud.indexOf("<IndustryButton") > gate, "the Industry button is mounted before a game is opened");
  assert.ok(hud.indexOf("<IndustryButton") > hud.indexOf("<ConstructionButton"), "the Industry button sits above the Construction button");
  assert.ok(hud.indexOf("<IndustryButton") > hud.indexOf("<LedgerButton"), "the Industry button sits beside the Ledger button");
  assert.ok(!hud.includes("LazyIndustryPanel"), "the lazy panel is not inside the HUD");
  assert.match(hud, /<IndustryButton\s+isIndustryOpen=\{isIndustryOpen\}\s+isMobile=\{isMobile\}\s+dockStyle=\{advisorDockStyle\}/);

  // Opening Industry closes the other right-hand drawers, and they close it.
  assert.match(main, /<IndustryButton\s+isIndustryOpen=\{isIndustryOpen\}\s+isMobile=\{isMobile\}\s+dockStyle=\{advisorDockStyle\}\s+onToggle=\{\(\) => \{\s+setIsWarRoomOpen\(false\);\s+setIsCountryOpen\(false\);\s+setIsAdvisorOpen\(false\);\s+setIsLedgerOpen\(false\);\s+setIsConstructionOpen\(false\);\s+setIsIndustryOpen\(\(open\) => !open\);\s+\}\}\s*\/>/);
  assert.match(main, /<ConstructionButton[\s\S]*?setIsLedgerOpen\(false\);\s+setIsIndustryOpen\(false\);\s+setIsConstructionOpen\(\(open\) => !open\);/);
  assert.match(main, /<LedgerButton[\s\S]*?setIsConstructionOpen\(false\);\s+setIsIndustryOpen\(false\);\s+setIsLedgerOpen\(\(open\) => !open\);/);
  assert.match(main, /<AdvisorButton[\s\S]*?setIsConstructionOpen\(false\);\s+setIsIndustryOpen\(false\);\s+setIsAdvisorOpen\(\(open\) => !open\);\s+setIsLedgerOpen\(false\);/);
  assert.match(main, /const openAdvisor = useCallback\(\(seedPrompt\) => \{[\s\S]*?setIsConstructionOpen\(false\);\s+setIsIndustryOpen\(false\);\s+setIsAdvisorOpen\(true\);/);
  assert.match(main, /const toggleCountry = \(\) => \{[\s\S]*?setIsConstructionOpen\(false\);\s+setIsIndustryOpen\(false\);\s+setIsCountryOpen\(\(open\) => !open\);/);
  assert.match(main, /const toggleWarRoom = \(\) => \{[\s\S]*?setIsConstructionOpen\(false\);\s+setIsIndustryOpen\(false\);\s*\};/);
  assert.match(main, /const rightDrawerOpen = isAdvisorOpen \|\| isCountryOpen \|\| isLedgerOpen \|\| isConstructionOpen \|\| isIndustryOpen \|\| isWarRoomOpen;/);
  assert.match(main, /useBackToClose\(isIndustryOpen, \(\) => setIsIndustryOpen\(false\)\);/);
  // The phone's bottom-panel effect and a map card's Stats button put it away too.
  const phone = main.slice(main.indexOf("if (!isMobile || !activeBottomPanel) return undefined;"), main.indexOf("const onCardOpened"));
  assert.ok(phone.includes("setIsIndustryOpen(false);"), "an opened bottom panel closes Industry on a phone");
  const stats = main.slice(main.indexOf("const openCountryStats = (event) => {"), main.indexOf('window.addEventListener(OPEN_COUNTRY_STATS_EVENT'));
  assert.ok(stats.includes("setIsIndustryOpen(false);"), "opening a country's Stats closes Industry");
  // The open-panel debug log knows about it.
  assert.match(main, /isIndustryOpen && "industry",/);
  assert.match(main, /\[activeBottomPanel, isSettingsOpen, isCheatsOpen, isAdvisorOpen, isCountryOpen, isLedgerOpen, isConstructionOpen, isIndustryOpen, isForcesOpen\]/);
  // The HUD stack order stays: Advisor, Ledger, Construction, Industry.
  assert.ok(hud.indexOf("<AdvisorButton") < hud.indexOf("<LedgerButton"));
  assert.ok(hud.indexOf("<LedgerButton") < hud.indexOf("<ConstructionButton"));
  assert.ok(hud.indexOf("<ConstructionButton") < hud.indexOf("<IndustryButton"));
});

// ---------------------------------------------------------------------------
// Player notice and English catalog.

test("the Industry notice sits at the top and tells players what changed", () => {
  const notice = NOTICE_UPDATES.find((update) => update.id === "2026-12-industry-orders");
  assert.ok(notice, "the notice entry exists");
  const noticeIndex = NOTICE_UPDATES.findIndex((update) => update.id === "2026-12-industry-orders");
  assert.ok(noticeIndex >= 0 && noticeIndex <= 10, "only newer update notices sit above it");
  assert.ok(
    NOTICE_UPDATES.slice(0, noticeIndex).every((update) => ["2026-12-windows-desktop", "2026-12-ai-command", "2026-12-captures-and-control", "2026-12-operations-and-supply", "2026-12-fronts-off-and-fleets", "2026-12-cassowary-rebels", "2026-12-map-orders-and-countries", "2026-12-country-economy-ledger", "2026-12-map-site-actions", "2026-12-war-economy"].includes(update.id)),
    "the fronts-off-and-fleets, Cassowary Rebels, map-orders-and-countries, country-economy-ledger, map-site-actions and war-economy notices are the only newer ones",
  );
  assert.equal(notice.kind, "minor");
  assert.equal(notice.date, "2026-12-30");
  assert.equal(notice.channel, "beta");
  assert.equal(notice.banners.length, 1);
  const [banner] = notice.banners;
  assert.equal(banner.title, "Run your factories");
  assert.ok(Array.isArray(banner.items));
  assert.ok(banner.items.length >= 3 && banner.items.length <= 6, "a minor notice carries 3 to 6 player lines");
  assert.equal(banner.items.length, 5, "about five player lines");
  const text = [banner.title, ...banner.items].join("\n");
  // What is true: an Industry button above Construction opens a panel that
  // starts/updates/retools/cancels production lines (serial production), shows
  // their progress and last tick, sets the tax rate 0–100% with projected
  // revenue, shares factory IC/day with construction, expands/retools existing
  // sites from Construction with completion notices, and applies orders next tick.
  assert.match(text, /Industry button above Construction/);
  assert.match(text, /production lines/i);
  assert.match(text, /IC\/day/);
  assert.match(text, /change what a line makes/);
  assert.match(text, /cancel it/);
  assert.match(text, /one unit after another/);
  assert.match(text, /retools it/);
  assert.match(text, /pausing work/);
  assert.match(text, /efficiency and progress start over/);
  assert.match(text, /progress, efficiency, workers, payroll and last tick's output/);
  assert.match(text, /tax rate from 0% to 100%/);
  assert.match(text, /monthly revenue it should raise/);
  assert.match(text, /same factory IC\/day/);
  assert.match(text, /shared between them/);
  assert.match(text, /expanded or retooled from the Construction panel/);
  assert.match(text, /notice when a site or change finishes/);
  assert.match(text, /take effect on the next tick/);
  assert.match(text, /withdrawn until then/);
  // No internal names, ids, file names or claims of editing.
  assert.doesNotMatch(text, /economyDefinition|economyOf|projectLedger|industry\.jsx|industryModel|constructionModel|gameState|world\.economy|pendingOrders|setLine|cancelLine|setPolicy|orderConstruction|orderExpansion|orderRetool|src\/|\.jsx|2026-12-industry-orders/i);
  // Every line and the title is in the English catalog.
  for (const line of [banner.title, ...banner.items]) assert.ok(catalogSet.has(line), `catalog-en.json is missing the notice line: ${line}`);
});

test("every Industry string is in the sorted English catalog, none collides with the institution screens, and nothing was pruned", () => {
  assert.ok(catalog.length >= 15624, "the full catalog is still here (existing entries plus the Industry additions)");
  assert.deepEqual(catalog, [...catalog].sort(), "catalog-en.json stays sorted");
  assert.equal(new Set(catalog).size, catalog.length, "no duplicates");
  // Extract exactly the strings the app's own extractor reads from the files
  // this change touched.
  const extracted = [];
  for (const [source, file, jsx, catchAll] of [
    [industry, "industry.jsx", true, true],
    [model, "industryModel.js", false, false],
    [notes, "notes.js", false, false],
    [main, "main.jsx", true, true],
  ]) {
    const result = extractFromSource(source, file, { jsx, catchAll, messages: jsx });
    assert.equal(result.error, undefined, `${file} parses for the extractor`);
    for (const [text] of [...result.exact, ...result.patterns]) {
      const entry = catalogText(text);
      if (entry) extracted.push(entry);
    }
  }
  const missing = [...new Set(extracted)].filter((entry) => !catalogSet.has(entry));
  assert.deepEqual(missing, [], "every Industry, notice and HUD string is in the catalog");
  // The new strings are the Industry panel/model strings, the notice lines and
  // the HUD labels. They must not be substrings of the institution screens
  // (which would require every shipped language pack to carry them); labels
  // that were already in the catalog and in every pack before this change
  // ("Active", "Cancel", "Country", "Update", "Withdraw"…) are reused, not new.
  const notice = NOTICE_UPDATES.find((update) => update.id === "2026-12-industry-orders");
  const newStrings = new Set([notice.banners[0].title, ...notice.banners[0].items, "Industry", "Close industry"]);
  for (const [source, file, jsx, catchAll] of [
    [industry, "industry.jsx", true, true],
    [model, "industryModel.js", false, false],
  ]) {
    const result = extractFromSource(source, file, { jsx, catchAll, messages: jsx });
    for (const [text] of [...result.exact, ...result.patterns]) {
      const entry = catalogText(text);
      if (entry) newStrings.add(entry);
    }
  }
  assert.ok(newStrings.size >= 80, `expected the Industry additions to be a broad set of new strings, found ${newStrings.size}`);
  for (const entry of newStrings) assert.ok(catalogSet.has(entry), `catalog-en.json is missing: ${entry}`);
  const REUSED_OLD_LABELS = new Set(["Active", "Cancel", "Country", "Update", "Withdraw", "Construction", "Production lines", "Factory pool", "Tax revenue"]);
  const collisions = [...newStrings].filter((entry) => institutionSource.includes(entry));
  for (const entry of collisions) {
    assert.ok(REUSED_OLD_LABELS.has(entry), `new Industry string collides with the institution screens: ${entry}`);
  }
  // A sample of the Industry-specific strings is present verbatim.
  for (const entry of [
    "Industry",
    "Close industry",
    "Start a production line",
    "Queued industry orders",
    "Apply tax rate",
    "Projected monthly revenue",
    "Current tax rate",
    "Cancel production line",
    "Keep line",
    "No industry orders are waiting.",
    "Run your factories",
  ]) {
    assert.ok(catalogSet.has(entry), `catalog-en.json is missing: ${entry}`);
  }
  // Old entries from earlier updates were not pruned.
  for (const old of ["Construction", "Build sites from your factories", "A ledger the engine keeps", "Construction material limit", "Ledger"]) {
    assert.ok(catalogSet.has(old), `existing catalog entry was pruned: ${old}`);
  }
});
