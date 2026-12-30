/*! Open Megalomania — fork: the Construction drawer's helpers, world writes, wiring and catalog contract, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/GameUI/constructionUi.test.js
//
// The panel is JSX and only renders in a browser. This file pins the contract
// the Construction drawer relies on three ways:
//   1. the pure helpers in constructionModel.js (costs, reserve, shared-pool
//      effective IC/day, the efficiency-ramp ETA, region ownership filtering,
//      plain-word order descriptions, form validation and the pure world
//      transforms that append/withdraw pending orders without mutating);
//   2. the source boundary of construction.jsx: it reads the runtime world/game
//      and the engine projection, writes only by handing a pure transform to
//      mutateWorldState, never asks the AI or the network, marks engine data
//      data-no-translate, and stays flat and neutral at phone width;
//   3. the wiring in main.jsx (lazy panel, HUD button beside the Ledger,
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
  CONSTRUCTION_MESSAGES,
  CONSTRUCTION_ORDER_TYPES,
  MAX_PENDING_ORDERS,
  buildAllocationOrder,
  buildCancelOrder,
  buildConstructionOrder,
  buildDemolitionOrder,
  buildExpansionOrder,
  buildRegionOptions,
  buildRetoolOrder,
  constructionCost,
  describePendingOrder,
  describeProjectKind,
  effectiveConstructionIC,
  eligibleExpansionSites,
  estimateSiteChange,
  estimateConstructionTicks,
  expansionCost,
  filterConstructionOrders,
  filterSitePickerSites,
  finiteNumber,
  formatConstructionNumber,
  groupSitesByRegion,
  isCoastalRegion,
  isConstructionOrderType,
  isOccupiedProject,
  isOccupiedToken,
  occupiedOwnedSites,
  occupiedSitesNote,
  ownerRuleForExpansion,
  ownerRuleForRetool,
  ownerRuleOf,
  parseConstructionForm,
  parseSiteChangeForm,
  preparePendingOrderWrite,
  projectKindOf,
  projectTargetICDays,
  regionCoastalStatus,
  regionOwnerOf,
  retoolCost,
  retoolTypeOptions,
  siteChangeUnavailableReason,
  withdrawPendingOrderFromWorld,
} from "./constructionModel.js";
import { NOTICE_UPDATES } from "./updates/notes.js";

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8");
const construction = read("./construction.jsx");
const model = read("./constructionModel.js");
const main = read("./main.jsx");
const ledger = read("./ledger.jsx");
const notes = read("./updates/notes.js");
const institutionSource = `${read("./InstitutionsWorkspace.jsx")}\n${read("./InstitutionAuthoringPanel.jsx")}`;
const catalog = JSON.parse(read("../../../public/lang/catalog-en.json"));
const catalogSet = new Set(catalog);

const OFFICE = {
  id: "office",
  label: "Office / City",
  role: "office",
  markerKind: "office district",
  icDaysPerCapacity: 1000,
  inputs: [
    { resourceId: "metals", label: "Metals", unit: "t", perCapacity: 30000 },
    { resourceId: "rare_materials", label: "Rare materials", unit: "t", perCapacity: 400 },
    { resourceId: "parts", label: "Parts", unit: "t", perCapacity: 2500 },
  ],
};
const FACTORY = {
  id: "factory",
  label: "Factory",
  role: "factory",
  markerKind: "factory",
  icDaysPerCapacity: 100,
  inputs: [
    { resourceId: "metals", label: "Metals", unit: "t", perCapacity: 1200 },
    { resourceId: "rare_materials", label: "Rare materials", unit: "t", perCapacity: 40 },
    { resourceId: "parts", label: "Parts", unit: "t", perCapacity: 100 },
  ],
};
const METAL_MINE = {
  id: "metal_mine",
  label: "Metal Mine",
  role: "source",
  markerKind: "mine",
  icDaysPerCapacity: 600,
  reservePerCapacity: 300000,
  inputs: [{ resourceId: "metals", label: "Metals", unit: "t", perCapacity: 10000 }],
};

// ---------------------------------------------------------------------------
// Pure helpers: costs, reserve, owner rule.

test("constructionCost scales IC-days, materials and the derived reserve by capacity", () => {
  const office = constructionCost(OFFICE, 3);
  assert.equal(office.targetICDays, 3000);
  assert.deepEqual(office.materials.map((material) => [material.resourceId, material.amount, material.unit]), [
    ["metals", 90000, "t"],
    ["rare_materials", 1200, "t"],
    ["parts", 7500, "t"],
  ]);
  assert.equal(office.reserve, null, "a non-source has no derived reserve");
  assert.equal(office.reservePerCapacity, null);
  assert.equal(ownerRuleOf(OFFICE), "country");

  const factory = constructionCost(FACTORY, 10);
  assert.equal(factory.targetICDays, 1000);
  assert.deepEqual(factory.materials.map((material) => material.amount), [12000, 400, 1000]);
  assert.equal(factory.reserve, null);

  const mine = constructionCost(METAL_MINE, 2);
  assert.equal(mine.targetICDays, 1200);
  assert.equal(mine.reserve, 600000, "capacity × reservePerCapacity");
  assert.equal(mine.reservePerCapacity, 300000);
  assert.equal(ownerRuleOf(METAL_MINE), "land");

  // Capacity is untrusted user input: blank, non-numeric or negative is zero.
  for (const bad of ["", "abc", null, undefined, -2]) {
    const free = constructionCost(FACTORY, bad);
    assert.equal(free.targetICDays, 0);
    assert.equal(free.materials.reduce((sum, material) => sum + material.amount, 0), 0);
    assert.equal(free.reserve, null);
  }
  // 0.5 capacity is allowed (the form accepts decimals down to 0.1).
  const half = constructionCost(OFFICE, "0.5");
  assert.equal(half.targetICDays, 500);
  assert.deepEqual(half.materials.map((material) => material.amount), [15000, 200, 1250]);

  // A reserve recipe only counts on a source; a source without one gets none.
  assert.equal(constructionCost({ ...FACTORY, reservePerCapacity: 999 }, 1).reserve, null);
  const { reservePerCapacity: _omitted, ...mineWithoutReserve } = METAL_MINE;
  assert.equal(constructionCost(mineWithoutReserve, 1).reserve, null);
});

// ---------------------------------------------------------------------------
// Pure helpers: shared factory pool and the ETA simulation.

test("effectiveConstructionIC only scales a request down when the pool is over-asked", () => {
  assert.equal(effectiveConstructionIC({ requestedIC: 4, existingAllocatedIC: 6, capacityIC: 10 }), 4);
  assert.equal(effectiveConstructionIC({ requestedIC: 8, existingAllocatedIC: 2, capacityIC: 10 }), 8);
  assert.equal(effectiveConstructionIC({ requestedIC: 6, existingAllocatedIC: 6, capacityIC: 10 }), 5, "6 × 10 / 12");
  assert.equal(effectiveConstructionIC({ requestedIC: 4, existingAllocatedIC: 16, capacityIC: 10 }), 2, "4 × 10 / 20");
  assert.equal(effectiveConstructionIC({ requestedIC: 0, existingAllocatedIC: 6, capacityIC: 10 }), 0);
  assert.equal(effectiveConstructionIC({ requestedIC: 4, existingAllocatedIC: 0, capacityIC: 0 }), 0, "no factories, no work");
  assert.equal(effectiveConstructionIC({ requestedIC: "abc", existingAllocatedIC: 6, capacityIC: 10 }), 0);
});

test("estimateConstructionTicks simulates the efficiency ramp and caps at 100%", () => {
  // Flat efficiency: 30 IC-days at 1 IC/day × 50% × 30 days = 15 per tick → 2 ticks.
  assert.deepEqual(
    estimateConstructionTicks({ remainingICDays: 30, icPerDay: 1, efficiency: 0.5, efficiencyGainPerTick: 0, workDaysPerTick: 30 }),
    { ticks: 2, days: 60, months: 2 },
  );
  // No ramp: 100 / 15 = 6.67 → 7 ticks. With +8 points per tick: 6 ticks.
  assert.equal(estimateConstructionTicks({ remainingICDays: 100, icPerDay: 1, efficiency: 0.5, efficiencyGainPerTick: 0, workDaysPerTick: 30 }).ticks, 7);
  assert.equal(estimateConstructionTicks({ remainingICDays: 100, icPerDay: 1, efficiency: 0.5, efficiencyGainPerTick: 0.08, workDaysPerTick: 30 }).ticks, 6);
  // A gain large enough to overshoot is capped at efficiency 1: 15 + 30 + 30 = 75 ≥ 50 in 3 ticks.
  const capped = estimateConstructionTicks({ remainingICDays: 50, icPerDay: 1, efficiency: 0.5, efficiencyGainPerTick: 10, workDaysPerTick: 30 });
  assert.equal(capped.ticks, 3, "efficiency never rises above 1");
  // A 10 IC/day factory builds its 100 IC-days in the first tick at 50% efficiency.
  assert.deepEqual(
    estimateConstructionTicks({ remainingICDays: 100, icPerDay: 10, efficiency: 0.5, efficiencyGainPerTick: 0.08, workDaysPerTick: 30 }),
    { ticks: 1, days: 30, months: 1 },
  );
  // Months are game days / 30, so a shorter work tick shows a fraction of a month.
  assert.deepEqual(
    estimateConstructionTicks({ remainingICDays: 15, icPerDay: 1, efficiency: 1, efficiencyGainPerTick: 0, workDaysPerTick: 15 }),
    { ticks: 1, days: 15, months: 0.5 },
  );
  // Nothing to do / can never start / never finishes.
  assert.deepEqual(estimateConstructionTicks({ remainingICDays: 0, icPerDay: 1, efficiency: 0.5 }), { ticks: 0, days: 0, months: 0 });
  assert.equal(estimateConstructionTicks({ remainingICDays: 100, icPerDay: 0, efficiency: 0.5 }), null);
  assert.equal(estimateConstructionTicks({ remainingICDays: 100, icPerDay: 1, efficiency: 0, efficiencyGainPerTick: 0 }), null);
  assert.equal(estimateConstructionTicks({ remainingICDays: 100, icPerDay: 1, efficiency: 0.5, workDaysPerTick: 0 }), null);
  assert.equal(estimateConstructionTicks({ remainingICDays: 100, icPerDay: 0.01, efficiency: 0.01, efficiencyGainPerTick: 0, maxTicks: 3 }), null, "too slow to finish within the cap");
});

test("formatConstructionNumber and finiteNumber read input boxes cleanly", () => {
  assert.equal(formatConstructionNumber(0.5), "0.5");
  assert.equal(formatConstructionNumber(1.0000001), "1");
  assert.equal(formatConstructionNumber("2.50"), "2.5");
  assert.equal(formatConstructionNumber(0), "0");
  assert.equal(formatConstructionNumber(""), "");
  assert.equal(formatConstructionNumber("abc"), "");
  assert.equal(finiteNumber(""), null, "a blank box is missing, not zero");
  assert.equal(finiteNumber("   "), null);
  assert.equal(finiteNumber(null), null);
  assert.equal(finiteNumber(false), null);
  assert.equal(finiteNumber("0"), 0);
  assert.equal(finiteNumber("2.5"), 2.5);
  assert.equal(finiteNumber("nope"), null);
});

// ---------------------------------------------------------------------------
// Pure helpers: region ownership filtering.

test("regionOwnerOf prefers the world override over the map's baked owner", () => {
  const row = { id: "AUS.1_1", name: "New South Wales", country: "Australia" };
  assert.equal(regionOwnerOf(row, {}), "Australia");
  assert.equal(regionOwnerOf(row, { "AUS.1_1": "New Zealand" }), "New Zealand");
  assert.equal(regionOwnerOf(row, { "AUS.1_1": "" }), "", "an explicit empty override means nobody owns it");
  assert.equal(regionOwnerOf({ id: "reg-1", name: "Alpha", owner: "Australia", country: "" }, {}), "Australia", "a drawn region's baked owner sits in owner");
  assert.equal(regionOwnerOf({ id: "reg-2", name: "Beta", owner: "", country: "" }, { reg_2: "Oz" }), "", "ids must match exactly");
});

test("buildRegionOptions keeps the player's own regions, sorted, and falls back to all when ownership is unknown", () => {
  const catalogRows = [
    { id: "AUS.2_1", name: "Victoria", country: "Australia" },
    { id: "AUS.1_1", name: "New South Wales", country: "Australia" },
    { id: "AUS.3_1", name: "Queensland", country: "Australia" },
    { id: "NZL.1_1", name: "Auckland", country: "New Zealand" },
    { id: "reg-1", name: "Alpha", owner: "Australia", country: "" },
    { id: "reg-2", name: "Beta", owner: "Other", country: "" },
    { id: "AUS.1_1", name: "Duplicate ignored", country: "Australia" },
  ];
  // Overrides move Queensland to New Zealand; Alpha's owner is in `owner`.
  const ownership = { "AUS.3_1": "New Zealand" };
  assert.deepEqual(
    buildRegionOptions({ catalog: catalogRows, ownership, player: "Australia" }).map((option) => option.id),
    ["reg-1", "AUS.1_1", "AUS.2_1"],
    "player-owned regions only, sorted by name (Alpha, New South Wales, Victoria)",
  );
  assert.deepEqual(
    buildRegionOptions({ catalog: catalogRows, ownership, player: "New Zealand" }).map((option) => option.id),
    ["NZL.1_1", "AUS.3_1"],
    "the override moved Queensland to New Zealand; Auckland before Queensland by name",
  );
  assert.deepEqual(
    buildRegionOptions({ catalog: catalogRows, ownership: {}, player: "Australia" }).map((option) => option.id),
    ["reg-1", "AUS.1_1", "AUS.3_1", "AUS.2_1"],
    "no overrides: baked country/owner decides",
  );
  // An explicit empty override takes a region out of everyone's list.
  assert.deepEqual(
    buildRegionOptions({ catalog: [{ id: "r1", name: "One", country: "Australia" }, { id: "r2", name: "Two", country: "Australia" }], ownership: { r1: "" }, player: "Australia" }).map((option) => option.id),
    ["r2"],
  );
  // No ownership information at all (old/custom catalog with only ids/names): show every region.
  const bare = [{ id: "b", name: "Beta" }, { id: "a", name: "Alpha" }];
  assert.deepEqual(buildRegionOptions({ catalog: bare, ownership: {}, player: "Australia" }).map((option) => option.id), ["a", "b"], "sorted by name");
  // Equal names sort by id.
  assert.deepEqual(
    buildRegionOptions({ catalog: [{ id: "z", name: "Central", country: "Australia" }, { id: "a", name: "Central", country: "Australia" }], ownership: {}, player: "Australia" }).map((option) => option.id),
    ["a", "z"],
  );
  assert.deepEqual(buildRegionOptions({ catalog: [], ownership: {}, player: "Australia" }), [], "failed/empty catalog: nothing to select");
  assert.deepEqual(buildRegionOptions({ catalog: catalogRows, ownership: {}, player: "" }).length, 6, "no player identity: show all unique regions (fallback)");
});

// ---------------------------------------------------------------------------
// Pure helpers: order shapes, plain descriptions, validation.

test("the three queued command shapes match the engine contract", () => {
  const start = buildConstructionOrder({ polity: " Aland ", siteType: "factory", region: " AUS.1_1 ", capacity: "2", ic: "4", label: "  Harbour Works  " });
  assert.deepEqual(start, {
    type: "orderConstruction",
    polity: "Aland",
    tokenType: "factory",
    region: "AUS.1_1",
    capacity: 2,
    ic: 4,
    label: "Harbour Works",
  });
  const bare = buildConstructionOrder({ polity: "Aland", siteType: "office", region: "AUS.1_1", capacity: 1, ic: 0 });
  assert.equal(Object.hasOwn(bare, "label"), false, "a blank label is omitted so the engine defaults to the type's label");
  assert.equal(bare.ic, 0, "0 IC/day is a valid (paused) order");
  assert.deepEqual(buildAllocationOrder({ polity: "Aland", id: "build-factory-1", ic: "6" }), {
    type: "setConstructionAllocation",
    polity: "Aland",
    id: "build-factory-1",
    ic: 6,
  });
  assert.deepEqual(buildCancelOrder({ polity: "Aland", id: "build-factory-1" }), {
    type: "cancelConstruction",
    polity: "Aland",
    id: "build-factory-1",
  });
});

test("describePendingOrder tells the player in plain words what each queued order will do", () => {
  const context = {
    regionNames: { "AUS.1_1": "New South Wales" },
    typeLabels: { factory: "Factory" },
    projectNames: { "build-factory-1": "Harbour Works" },
  };
  assert.equal(
    describePendingOrder({ type: "orderConstruction", tokenType: "factory", region: "AUS.1_1", capacity: 2, ic: 4 }, context),
    "Start Factory @ New South Wales (capacity 2, 4 IC/day)",
  );
  assert.equal(
    describePendingOrder({ type: "orderConstruction", tokenType: "factory", region: "AUS.1_1", capacity: 2, ic: 4, label: "Harbour Works" }, context),
    "Start Factory as “Harbour Works” @ New South Wales (capacity 2, 4 IC/day)",
  );
  assert.equal(
    describePendingOrder({ type: "orderConstruction", tokenType: "factory", region: "AUS.1_1", capacity: 1, ic: 1, label: "Factory" }, context),
    "Start Factory @ New South Wales (capacity 1, 1 IC/day)",
    "a label equal to the type label is not repeated",
  );
  assert.equal(
    describePendingOrder({ type: "orderConstruction", tokenType: "metal_mine", region: "reg_9", capacity: 1, ic: 1.5 }, context),
    "Start metal_mine @ reg_9 (capacity 1, 1.5 IC/day)",
    "unknown names fall back to their raw ids",
  );
  assert.equal(
    describePendingOrder({ type: "setConstructionAllocation", id: "build-factory-1", ic: 0 }, context),
    "Change IC/day on Harbour Works to 0 IC/day",
  );
  assert.equal(
    describePendingOrder({ type: "setConstructionAllocation", id: "build-unknown", ic: 6 }, context),
    "Change IC/day on build-unknown to 6 IC/day",
  );
  assert.equal(describePendingOrder({ type: "cancelConstruction", id: "build-factory-1" }, context), "Cancel Harbour Works");
  assert.equal(describePendingOrder({ type: "mystery", id: "x" }, context), "Queued order: mystery");
  assert.equal(describePendingOrder(null, context), "");
});

test("parseConstructionForm validates capacity, region and IC/day with text errors", () => {
  const good = parseConstructionForm({ siteType: "factory", capacity: "2", region: " AUS.1_1 ", ic: "4" });
  assert.equal(good.ok, true);
  assert.deepEqual(good.errors, {});
  assert.deepEqual(good.values, { siteType: "factory", region: "AUS.1_1", capacity: 2, ic: 4 });

  const zeroIc = parseConstructionForm({ siteType: "office", capacity: "1", region: "AUS.1_1", ic: "0" });
  assert.equal(zeroIc.ok, true, "0 IC/day is allowed: the project is queued paused");

  const tooSmall = parseConstructionForm({ siteType: "factory", capacity: "0.05", region: "AUS.1_1", ic: "1" });
  assert.equal(tooSmall.ok, false);
  assert.equal(tooSmall.errors.capacity, CONSTRUCTION_MESSAGES.badCapacity);
  assert.equal(tooSmall.errors.region, undefined);

  const missing = parseConstructionForm({ siteType: "", capacity: "", region: "   ", ic: "" });
  assert.equal(missing.ok, false);
  assert.deepEqual(Object.keys(missing.errors).sort(), ["capacity", "ic", "region", "siteType"]);
  assert.equal(missing.errors.siteType, CONSTRUCTION_MESSAGES.typeRequired);
  assert.equal(missing.errors.capacity, CONSTRUCTION_MESSAGES.badCapacity);
  assert.equal(missing.errors.region, CONSTRUCTION_MESSAGES.regionRequired);
  assert.equal(missing.errors.ic, CONSTRUCTION_MESSAGES.badIc);

  const negative = parseConstructionForm({ siteType: "factory", capacity: "1", region: "AUS.1_1", ic: "-1" });
  assert.equal(negative.ok, false);
  assert.equal(negative.errors.ic, CONSTRUCTION_MESSAGES.badIc);

  const nonNumeric = parseConstructionForm({ siteType: "factory", capacity: "two", region: "AUS.1_1", ic: "lots" });
  assert.equal(nonNumeric.ok, false);
  assert.equal(nonNumeric.errors.capacity, CONSTRUCTION_MESSAGES.badCapacity);
  assert.equal(nonNumeric.errors.ic, CONSTRUCTION_MESSAGES.badIc);
});

// ---------------------------------------------------------------------------
// Pure helpers: expand/retool existing sites (project kinds, eligible sites,
// cost/reserve/owner rules, ETA, form validation and order shapes).

test("projectKindOf and describeProjectKind label build, expand and retool rows clearly", () => {
  assert.equal(projectKindOf({}), "build", "old saves without kind read as build");
  assert.equal(projectKindOf({ kind: "build" }), "build");
  assert.equal(projectKindOf({ kind: "expand" }), "expand");
  assert.equal(projectKindOf({ kind: "retool" }), "retool");
  assert.equal(projectKindOf({ kind: "mystery" }), "build", "unknown kinds fall back to build");
  assert.equal(projectKindOf(null), "build");
  assert.equal(
    describeProjectKind({ kind: "build", tokenType: "factory", tokenTypeLabel: "Factory", label: "Harbour Works" }),
    "Build Factory",
  );
  assert.equal(
    describeProjectKind({ kind: "expand", tokenType: "office", tokenTypeLabel: "Office / City", capacity: 1, label: "Darwin Office District" }),
    "Expand Darwin Office District by 1 capacity",
  );
  assert.equal(
    describeProjectKind({ kind: "expand", capacity: 0.5, tokenTypeLabel: "Office / City" }),
    "Expand Office / City by 0.5 capacity",
    "a missing label falls back to the type label",
  );
  assert.equal(
    describeProjectKind({ kind: "retool", tokenType: "factory", tokenTypeLabel: "Factory", label: "Darwin Office District" }),
    "Retool Darwin Office District to Factory",
  );
  assert.equal(describeProjectKind({ kind: "retool", tokenType: "factory" }), "Retool factory to factory", "missing labels fall back to raw ids");
  assert.equal(describeProjectKind(null), "");
  // targetICDays: the projection's value wins; a missing/legacy value falls
  // back to recipe × capacity so old rows still show a progress target.
  assert.equal(projectTargetICDays({ tokenType: "factory", capacity: 2 }, [FACTORY]), 200);
  assert.equal(projectTargetICDays({ tokenType: "factory", capacity: 2, targetICDays: 250 }, [FACTORY]), 250);
  assert.equal(projectTargetICDays({ tokenType: "factory", capacity: "0.5" }, [FACTORY]), 50);
  assert.equal(projectTargetICDays({ tokenType: "unknown", capacity: 2 }, [FACTORY]), 0);
  assert.equal(projectTargetICDays({ tokenType: "factory", capacity: 2, targetICDays: 0 }, [FACTORY]), 200, "zero from an old projection uses the fallback");
  assert.equal(projectTargetICDays(null, [FACTORY]), 0);
});

const SITE_TOKENS = [
  { id: "tok-office-1", label: "Darwin Office District", typeId: "office", typeLabel: "Office / City", role: "office", region: "reg-ali-1", owner: "Aland", capacity: 4, reserve: null, status: "active" },
  { id: "tok-mine-1", label: "Pilbara Mine", typeId: "metal_mine", typeLabel: "Metal Mine", role: "source", region: "reg-ali-2", owner: "Aland", capacity: 2, reserve: 600000, status: "active" },
  { id: "tok-busy", label: "Busy Office", typeId: "office", typeLabel: "Office / City", role: "office", region: "reg-ali-1", owner: "Aland", capacity: 2, reserve: null, status: "expanding" },
  { id: "tok-other", label: "Foreign Office", typeId: "office", typeLabel: "Office / City", role: "office", region: "reg-ali-3", owner: "Kiwiland", capacity: 1, reserve: null, status: "active" },
  { id: "tok-unbuildable", label: "Odd Site", typeId: "wonder", typeLabel: "Wonder", role: "transform", region: "reg-ali-1", owner: "Aland", capacity: 1, reserve: null, status: "active" },
  { id: "tok-targeted", label: "Targeted Office", typeId: "office", typeLabel: "Office / City", role: "office", region: "reg-ali-1", owner: "Aland", capacity: 1, reserve: null, status: "active" },
];
const EXPAND_BUILDABLE = [OFFICE, FACTORY, METAL_MINE];

test("eligibleExpansionSites keeps active owned buildable sites and skips busy, foreign, unbuildable and targeted ones", () => {
  const sites = eligibleExpansionSites({ tokens: SITE_TOKENS, buildable: EXPAND_BUILDABLE, owner: "Aland", targetedTokenIds: ["tok-targeted"] });
  assert.deepEqual(sites.map((site) => site.id), ["tok-office-1", "tok-mine-1"], "sorted by label; only active owned buildable untargeted sites");
  assert.deepEqual(sites.find((site) => site.id === "tok-mine-1"), {
    id: "tok-mine-1",
    label: "Pilbara Mine",
    typeId: "metal_mine",
    typeLabel: "Metal Mine",
    role: "source",
    region: "reg-ali-2",
    capacity: 2,
    reserve: 600000,
    status: "active",
  });
  // A projection already scoped to the player needs no owner field, and a
  // token without status counts as active.
  const bare = eligibleExpansionSites({ tokens: [{ id: "t1", label: "Site", typeId: "factory", capacity: 1 }], buildable: EXPAND_BUILDABLE });
  assert.equal(bare.length, 1);
  assert.equal(bare[0].reserve, null);
  // Tokens under legacy construction or any non-active status are skipped.
  for (const status of ["under_construction", "expanding", "retooling", "paused", "closed"]) {
    assert.equal(
      eligibleExpansionSites({ tokens: [{ ...SITE_TOKENS[0], status }], buildable: EXPAND_BUILDABLE, owner: "Aland" }).length,
      0,
      `status ${status} is not offered`,
    );
  }
  // Owner filter is case-insensitive and excludes foreign tokens.
  assert.deepEqual(
    eligibleExpansionSites({ tokens: SITE_TOKENS, buildable: EXPAND_BUILDABLE, owner: "aland" }).map((site) => site.id),
    ["tok-office-1", "tok-mine-1", "tok-targeted"],
    "foreign tokens are excluded; an untargeted office is still offered",
  );
  // Why the picker is empty.
  assert.equal(siteChangeUnavailableReason({ tokens: [], buildable: EXPAND_BUILDABLE, owner: "Aland" }), "no-sites");
  assert.equal(siteChangeUnavailableReason({ tokens: [{ ...SITE_TOKENS[0], typeId: "wonder" }], buildable: EXPAND_BUILDABLE, owner: "Aland" }), "no-buildable-sites");
  assert.equal(siteChangeUnavailableReason({ tokens: [SITE_TOKENS[0]], buildable: EXPAND_BUILDABLE, owner: "Aland", targetedTokenIds: ["tok-office-1"] }), "sites-busy");
  assert.equal(siteChangeUnavailableReason({ tokens: [{ ...SITE_TOKENS[0], status: "expanding" }], buildable: EXPAND_BUILDABLE, owner: "Aland" }), "sites-busy");
  assert.equal(siteChangeUnavailableReason({ tokens: SITE_TOKENS, buildable: EXPAND_BUILDABLE, owner: "Aland" }), "");
  // Retool options: every buildable type except the site's current one, in definition order.
  assert.deepEqual(retoolTypeOptions(SITE_TOKENS[0], EXPAND_BUILDABLE).map((type) => type.id), ["factory", "metal_mine"]);
  assert.deepEqual(retoolTypeOptions(SITE_TOKENS[1], EXPAND_BUILDABLE).map((type) => type.id), ["office", "factory"]);
  assert.deepEqual(retoolTypeOptions(SITE_TOKENS[4], EXPAND_BUILDABLE).map((type) => type.id), ["office", "factory", "metal_mine"]);
  assert.deepEqual(retoolTypeOptions(null, EXPAND_BUILDABLE).map((type) => type.id), ["office", "factory", "metal_mine"]);
});

test("eligibleExpansionSites and siteChangeUnavailableReason accept the drawer's targeted-site Set", () => {
  // The drawer keeps targeted ids in a Set. An array-only check silently
  // ignored it and offered a site that already had an expansion or retool
  // under way, so the engine then rejected the order.
  const targeted = new Set(["tok-targeted"]);
  assert.deepEqual(
    eligibleExpansionSites({ tokens: SITE_TOKENS, buildable: EXPAND_BUILDABLE, owner: "Aland", targetedTokenIds: targeted }).map((site) => site.id),
    ["tok-office-1", "tok-mine-1"],
  );
  assert.equal(
    eligibleExpansionSites({ tokens: SITE_TOKENS, buildable: EXPAND_BUILDABLE, owner: "Aland", targetedTokenIds: new Set(["tok-targeted"]) }).some((site) => site.id === "tok-targeted"),
    false,
  );
  assert.equal(
    siteChangeUnavailableReason({ tokens: [SITE_TOKENS[0]], buildable: EXPAND_BUILDABLE, owner: "Aland", targetedTokenIds: new Set(["tok-office-1"]) }),
    "sites-busy",
  );
});

const OCCUPIED_TOKENS = [
  { id: "tok-free", label: "Free Office", typeId: "office", typeLabel: "Office / City", role: "office", region: "reg-ali-1", owner: "Aland", capacity: 2, reserve: null, status: "active" },
  { id: "tok-occupied-flag", label: "Occupied Office", typeId: "office", typeLabel: "Office / City", role: "office", region: "reg-ali-1", owner: "Aland", capacity: 3, reserve: null, status: "active", occupied: true, occupiedBy: "Kiwiland" },
  { id: "tok-occupied-by", label: "Occupied Mine", typeId: "metal_mine", typeLabel: "Metal Mine", role: "source", region: "reg-ali-2", owner: "Aland", capacity: 1, reserve: 300000, status: "active", occupiedBy: "Kiwiland" },
  { id: "tok-occupied-status", label: "Occupied Factory", typeId: "factory", typeLabel: "Factory", role: "factory", region: "reg-ali-1", owner: "Aland", capacity: 5, reserve: null, status: "occupied", occupied: true, occupiedBy: "Kiwiland" },
  { id: "tok-foreign-occupied", label: "Foreign Occupied Office", typeId: "office", typeLabel: "Office / City", role: "office", region: "reg-ali-3", owner: "Kiwiland", capacity: 1, reserve: null, status: "active", occupied: true, occupiedBy: "Aland" },
];

test("occupied tokens are never offered and are counted for the occupation note", () => {
  assert.equal(isOccupiedToken(OCCUPIED_TOKENS[0]), false);
  assert.equal(isOccupiedToken(OCCUPIED_TOKENS[1]), true, "occupied flag");
  assert.equal(isOccupiedToken(OCCUPIED_TOKENS[2]), true, "occupiedBy without status occupied");
  assert.equal(isOccupiedToken(OCCUPIED_TOKENS[3]), true, "status occupied");
  assert.equal(isOccupiedToken(null), false);
  // Only the free site can be expanded, retooled or demolished.
  assert.deepEqual(
    eligibleExpansionSites({ tokens: OCCUPIED_TOKENS, buildable: EXPAND_BUILDABLE, owner: "Aland" }).map((site) => site.id),
    ["tok-free"],
  );
  // Owned occupied sites only (foreign occupied sites are not the player's).
  const occupied = occupiedOwnedSites({ tokens: OCCUPIED_TOKENS, owner: "Aland" });
  assert.deepEqual(occupied.map((site) => site.id), ["tok-occupied-status", "tok-occupied-by", "tok-occupied-flag"], "sorted by label");
  assert.deepEqual(
    occupied.find((site) => site.id === "tok-occupied-status"),
    { id: "tok-occupied-status", label: "Occupied Factory", typeId: "factory", typeLabel: "Factory", role: "factory", region: "reg-ali-1", capacity: 5, owner: "Aland", occupiedBy: "Kiwiland" },
  );
  assert.deepEqual(occupiedOwnedSites({ tokens: OCCUPIED_TOKENS, owner: "Aland", role: "factory" }).map((site) => site.id), ["tok-occupied-status"]);
  assert.deepEqual(occupiedOwnedSites({ tokens: OCCUPIED_TOKENS, owner: "Aland", role: "office" }).map((site) => site.id), ["tok-occupied-flag"]);
  // When every workable site is occupied the picker says why.
  assert.equal(
    siteChangeUnavailableReason({
      tokens: OCCUPIED_TOKENS.filter((token) => token.id !== "tok-free"),
      buildable: EXPAND_BUILDABLE,
      owner: "Aland",
    }),
    "sites-occupied",
  );
  // A mix of occupied and busy sites is reported as busy; the occupation note still counts them.
  assert.equal(
    siteChangeUnavailableReason({
      tokens: [OCCUPIED_TOKENS[1], SITE_TOKENS[2]],
      buildable: EXPAND_BUILDABLE,
      owner: "Aland",
    }),
    "sites-busy",
  );
  // The note counts owned occupied sites and has a singular form.
  assert.equal(occupiedSitesNote(0), "");
  assert.equal(occupiedSitesNote(1), "1 owned site is under enemy occupation and cannot be worked.");
  assert.equal(occupiedSitesNote(3), "3 owned sites are under enemy occupation and cannot be worked.");
});

test("isOccupiedProject flags expand/retool projects whose target token is occupied", () => {
  assert.equal(isOccupiedProject({ kind: "expand", targetTokenId: "tok-occupied-status" }, OCCUPIED_TOKENS), true);
  assert.equal(isOccupiedProject({ kind: "retool", targetTokenId: "tok-free" }, OCCUPIED_TOKENS), false);
  assert.equal(isOccupiedProject({ kind: "expand", targetTokenId: "tok-occupied-flag", occupied: true }, []), true, "project-level occupied flag");
  assert.equal(isOccupiedProject({ kind: "build", id: "build-factory-1" }, OCCUPIED_TOKENS), false, "build projects target no token");
  assert.equal(isOccupiedProject(null, OCCUPIED_TOKENS), false);
  // Tokens may also come as the state's id-keyed map.
  const map = Object.fromEntries(OCCUPIED_TOKENS.map((token) => [token.id, token]));
  assert.equal(isOccupiedProject({ kind: "expand", targetTokenId: "tok-occupied-by" }, map), true);
});

test("coastal helpers filter owned regions to the coast and classify a region", () => {
  const rows = [
    { id: "coast-1", name: "Coastland", typeId: "coastal", country: "Aland" },
    { id: "coast-2", name: "West Coast", type: "Coast", country: "Aland" },
    { id: "inland-1", name: "Heartland", typeId: "inland", country: "Aland" },
    { id: "foreign-coast", name: "Far Coast", typeId: "coastal", country: "Kiwiland" },
    { id: "unknown-type", name: "Mystery", country: "Aland" },
  ];
  assert.equal(isCoastalRegion(rows[0]), true, "typeId coastal");
  assert.equal(isCoastalRegion(rows[1]), true, "label containing coast");
  assert.equal(isCoastalRegion(rows[2]), false);
  assert.equal(isCoastalRegion(rows[3]), true);
  assert.equal(isCoastalRegion(null), false);
  // Player-owned coastal regions only, sorted by name.
  assert.deepEqual(
    buildRegionOptions({ catalog: rows, ownership: {}, player: "Aland", coastalOnly: true }).map((option) => option.id),
    ["coast-1", "coast-2"],
  );
  // The ordinary list is unchanged when coastalOnly is not set.
  assert.deepEqual(
    buildRegionOptions({ catalog: rows, ownership: {}, player: "Aland" }).map((option) => option.id),
    ["coast-1", "inland-1", "unknown-type", "coast-2"],
  );
  // A region id is classified from the catalog; unknown ids keep the engine's final say.
  assert.equal(regionCoastalStatus({ catalog: rows, regionId: "coast-1" }), "coastal");
  assert.equal(regionCoastalStatus({ catalog: rows, regionId: "inland-1" }), "inland");
  assert.equal(regionCoastalStatus({ catalog: rows, regionId: "missing-region" }), "unknown");
  assert.equal(regionCoastalStatus({ catalog: rows, regionId: "" }), "missing");
});

test("expansionCost and retoolCost scale IC-days and materials; only a retool to a source derives a reserve", () => {
  const expand = expansionCost(OFFICE, 2);
  assert.equal(expand.targetICDays, 2000);
  assert.deepEqual(expand.materials.map((material) => [material.resourceId, material.amount]), [
    ["metals", 60000],
    ["rare_materials", 800],
    ["parts", 5000],
  ]);
  assert.equal(expand.reserve, null, "expanding keeps the site's own reserve, never derives one");
  assert.equal(expand.reservePerCapacity, null);
  // Even for a source recipe, expansion derives no new reserve.
  const expandMine = expansionCost(METAL_MINE, 1);
  assert.equal(expandMine.targetICDays, 600);
  assert.equal(expandMine.reserve, null);
  assert.equal(expandMine.reservePerCapacity, null);
  // Retool to a source derives capacity × reservePerCapacity.
  const retoolMine = retoolCost(METAL_MINE, 3);
  assert.equal(retoolMine.targetICDays, 1800);
  assert.equal(retoolMine.reserve, 900000);
  assert.equal(retoolMine.reservePerCapacity, 300000);
  // Retool to a non-source derives none.
  const retoolFactory = retoolCost(FACTORY, 4);
  assert.equal(retoolFactory.targetICDays, 400);
  assert.equal(retoolFactory.reserve, null);
  assert.equal(retoolFactory.reservePerCapacity, null);
  // Invalid capacity costs nothing.
  assert.equal(expansionCost(FACTORY, "").targetICDays, 0);
  assert.equal(retoolCost(FACTORY, "abc").targetICDays, 0);
  assert.equal(retoolCost(FACTORY, -2).targetICDays, 0);
  // Owner rules: expansion keeps the site's existing ownership; retool follows
  // the new type (resource sites follow the land, buildings stay).
  assert.equal(ownerRuleForExpansion(), "keep");
  assert.equal(ownerRuleForRetool(METAL_MINE), "land");
  assert.equal(ownerRuleForRetool(FACTORY), "country");
  assert.equal(ownerRuleForRetool(OFFICE), "country");
});

test("estimateSiteChange shares the spare-aware effective IC and the efficiency-ramp ETA", () => {
  // Expand office by 2: 2000 IC-days, 10 IC/day × 50% × 30 days = 150 per tick → 14 ticks.
  const expand = estimateSiteChange({
    action: "expand", recipe: OFFICE, capacity: 2, requestedIC: 10,
    existingAllocatedIC: 0, capacityIC: 10, efficiency: 0.5, efficiencyGainPerTick: 0, workDaysPerTick: 30,
  });
  assert.equal(expand.cost.targetICDays, 2000);
  assert.equal(expand.effectiveIC, 10);
  assert.deepEqual(expand.eta, { ticks: 14, days: 420, months: 14 });
  // Over-asked pool scales the request: 10 requested with 10 already asked of a 10 pool → 5 effective.
  const scaled = estimateSiteChange({
    action: "expand", recipe: OFFICE, capacity: 2, requestedIC: 10,
    existingAllocatedIC: 10, capacityIC: 10, efficiency: 0.5, efficiencyGainPerTick: 0, workDaysPerTick: 30,
  });
  assert.equal(scaled.effectiveIC, 5);
  assert.equal(scaled.eta.ticks, 27, "2000 / (5 × 0.5 × 30 = 75) = 26.67 → 27 ticks");
  // Retool to a source carries the new type's recipe and derived reserve.
  const retool = estimateSiteChange({
    action: "retool", recipe: METAL_MINE, capacity: 2, requestedIC: 4,
    existingAllocatedIC: 2, capacityIC: 10, efficiency: 1, efficiencyGainPerTick: 0.1, workDaysPerTick: 30,
  });
  assert.equal(retool.cost.targetICDays, 1200);
  assert.equal(retool.cost.reserve, 600000);
  assert.equal(retool.effectiveIC, 4);
  assert.deepEqual(retool.eta, { ticks: 10, days: 300, months: 10 });
  // Blank or zero IC/day: no ETA to show.
  assert.equal(estimateSiteChange({ action: "expand", recipe: OFFICE, capacity: 1, requestedIC: "", capacityIC: 10, efficiency: 0.5 }).eta, null);
  assert.equal(estimateSiteChange({ action: "expand", recipe: OFFICE, capacity: 1, requestedIC: 0, capacityIC: 10, efficiency: 0.5 }).eta, null);
  // No factories: effective IC is 0 and no work can start.
  const noPool = estimateSiteChange({ action: "expand", recipe: OFFICE, capacity: 1, requestedIC: 5, existingAllocatedIC: 0, capacityIC: 0, efficiency: 0.5 });
  assert.equal(noPool.effectiveIC, 0);
  assert.equal(noPool.eta, null);
});

test("parseSiteChangeForm and the expand/retool order shapes match the engine contract", () => {
  const site = { id: "tok-office-1", typeId: "office", typeLabel: "Office / City", label: "Darwin Office District", capacity: 4 };
  const expand = parseSiteChangeForm({ action: "expand", siteId: "tok-office-1", capacity: "1", ic: "2", label: "ignored", site });
  assert.equal(expand.ok, true);
  assert.deepEqual(expand.errors, {});
  assert.deepEqual(expand.values, { action: "expand", siteId: "tok-office-1", tokenType: "office", capacity: 1, ic: 2, label: "" }, "expand ignores a label and keeps the current type");
  assert.deepEqual(buildExpansionOrder({ polity: " Aland ", tokenId: " tok-office-1 ", capacity: "1", ic: "2" }), {
    type: "orderExpansion",
    polity: "Aland",
    tokenId: "tok-office-1",
    capacity: 1,
    ic: 2,
  });
  const retool = parseSiteChangeForm({ action: "retool", siteId: "tok-office-1", tokenType: "factory", capacity: "4", ic: "3", label: "  Darwin Works  ", site });
  assert.equal(retool.ok, true);
  assert.deepEqual(retool.values, { action: "retool", siteId: "tok-office-1", tokenType: "factory", capacity: 4, ic: 3, label: "Darwin Works" });
  assert.deepEqual(buildRetoolOrder({ polity: "Aland", tokenId: "tok-office-1", tokenType: "factory", capacity: "4", ic: "3", label: "  Darwin Works  " }), {
    type: "orderRetool",
    polity: "Aland",
    tokenId: "tok-office-1",
    tokenType: "factory",
    capacity: 4,
    ic: 3,
    label: "Darwin Works",
  });
  const bareRetool = buildRetoolOrder({ polity: "Aland", tokenId: "tok-office-1", tokenType: "factory", capacity: 4, ic: 0 });
  assert.equal(Object.hasOwn(bareRetool, "label"), false, "a blank label is omitted so the engine keeps the site's label");
  assert.equal(bareRetool.ic, 0, "0 IC/day is a valid (paused) retool order");
  // Validation: capacity, IC, same/missing retool type, missing site/action.
  const bad = parseSiteChangeForm({ action: "retool", siteId: "tok-office-1", tokenType: "office", capacity: "0.05", ic: "-1", site });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.tokenType, CONSTRUCTION_MESSAGES.sameType);
  assert.equal(bad.errors.capacity, CONSTRUCTION_MESSAGES.badCapacity);
  assert.equal(bad.errors.ic, CONSTRUCTION_MESSAGES.badIc);
  const empty = parseSiteChangeForm({ action: "warp", siteId: "", capacity: "", ic: "", tokenType: "", site: null });
  assert.equal(empty.ok, false);
  assert.deepEqual(Object.keys(empty.errors).sort(), ["action", "capacity", "ic", "site"]);
  assert.equal(empty.errors.action, CONSTRUCTION_MESSAGES.actionRequired);
  assert.equal(empty.errors.site, CONSTRUCTION_MESSAGES.siteRequired);
  const unknownSite = parseSiteChangeForm({ action: "expand", siteId: "tok-gone", capacity: "1", ic: "1", site: null });
  assert.equal(unknownSite.errors.site, CONSTRUCTION_MESSAGES.siteUnavailable);
  const noType = parseSiteChangeForm({ action: "retool", siteId: "tok-office-1", tokenType: "", capacity: "1", ic: "1", site });
  assert.equal(noType.errors.tokenType, CONSTRUCTION_MESSAGES.retoolTypeRequired);
});

test("demolition validation needs only a free owned site and queues the orderDemolition command", () => {
  const site = { id: "tok-office-1", typeId: "office", typeLabel: "Office / City", label: "Darwin Office District", capacity: 4 };
  // Demolition ignores capacity, IC/day, type and label: none of them are sent.
  const demolish = parseSiteChangeForm({ action: "demolish", siteId: "tok-office-1", capacity: "", ic: "", tokenType: "", label: "ignored", site });
  assert.equal(demolish.ok, true);
  assert.deepEqual(demolish.errors, {});
  assert.deepEqual(demolish.values, { action: "demolish", siteId: "tok-office-1", tokenType: "office", capacity: null, ic: null, label: "" });
  assert.equal(parseSiteChangeForm({ action: "demolish", siteId: "tok-office-1", capacity: "junk", ic: "-4", site }).ok, true, "bad cost fields do not block demolition");
  assert.equal(parseSiteChangeForm({ action: "demolish", siteId: "", site }).errors.site, CONSTRUCTION_MESSAGES.siteRequired);
  assert.equal(parseSiteChangeForm({ action: "demolish", siteId: "tok-gone", site: null }).errors.site, CONSTRUCTION_MESSAGES.siteUnavailable);
  assert.equal(
    parseSiteChangeForm({ action: "demolish", siteId: "tok-occupied", site: { ...site, occupied: true, occupiedBy: "Kiwiland" } }).errors.site,
    CONSTRUCTION_MESSAGES.siteUnavailable,
    "an occupied site cannot be demolished",
  );
  assert.equal(CONSTRUCTION_MESSAGES.demolishWarning, "Demolition removes the site on the next tick. No refund.");
  assert.equal(CONSTRUCTION_MESSAGES.coastalRequired, "Offshore oil rigs need a coastal region.");
  assert.deepEqual(buildDemolitionOrder({ polity: " Aland ", tokenId: " tok-office-1 " }), {
    type: "orderDemolition",
    polity: "Aland",
    tokenId: "tok-office-1",
  });
  assert.equal(Object.hasOwn(buildDemolitionOrder({ polity: "Aland", tokenId: "tok-office-1" }), "capacity"), false, "no cost fields on a demolition order");
});

test("filterConstructionOrders keeps only construction-domain orders and their original indices", () => {
  assert.deepEqual([...CONSTRUCTION_ORDER_TYPES], ["orderConstruction", "setConstructionAllocation", "cancelConstruction", "orderExpansion", "orderRetool", "orderDemolition"]);
  const orders = [
    { index: 0, type: "setLine", polity: "Aland", product: "light_infantry", ic: 3 },
    { index: 1, type: "orderExpansion", polity: "Aland", tokenId: "tok-office-1", capacity: 1, ic: 2 },
    { index: 2, type: "setPolicy", polity: "Aland", taxRate: 0.3 },
    { index: 3, type: "cancelLine", polity: "Aland", id: "line-1" },
    { index: 4, type: "orderRetool", polity: "Aland", tokenId: "tok-mine-1", tokenType: "factory", capacity: 2, ic: 3 },
    { index: 5, type: "orderConstruction", polity: "Aland", tokenType: "factory", region: "reg-ali-1", capacity: 1, ic: 2 },
    { index: 6, type: "setConstructionAllocation", polity: "Aland", id: "build-factory-1", ic: 1 },
    { index: 7, type: "cancelConstruction", polity: "Aland", id: "build-factory-1" },
    { index: 8, type: "orderDemolition", polity: "Aland", tokenId: "tok-office-1" },
  ];
  const kept = filterConstructionOrders(orders);
  assert.deepEqual(kept.map((order) => order.index), [1, 4, 5, 6, 7, 8], "original pending indices are preserved");
  assert.deepEqual(kept.map((order) => order.type), ["orderExpansion", "orderRetool", "orderConstruction", "setConstructionAllocation", "cancelConstruction", "orderDemolition"]);
  assert.equal(kept[0], orders[1], "order objects are neither copied nor renumbered");
  assert.equal(isConstructionOrderType("orderExpansion"), true);
  assert.equal(isConstructionOrderType("orderRetool"), true);
  assert.equal(isConstructionOrderType("orderDemolition"), true);
  assert.equal(isConstructionOrderType("setLine"), false);
  assert.equal(isConstructionOrderType("cancelLine"), false);
  assert.equal(isConstructionOrderType("setPolicy"), false);
  assert.deepEqual(filterConstructionOrders(null), []);
  assert.deepEqual(filterConstructionOrders([null, "x", { type: "mystery" }]), []);
});

test("describePendingOrder describes expansion and retool orders in plain words", () => {
  const context = {
    regionNames: {},
    typeLabels: { factory: "Factory" },
    projectNames: {},
    tokenNames: { "tok-office-1": "Darwin Office District", "tok-mine-1": "Pilbara Mine" },
  };
  assert.equal(
    describePendingOrder({ type: "orderExpansion", tokenId: "tok-office-1", capacity: 1, ic: 2 }, context),
    "Expand Darwin Office District by 1 capacity (2 IC/day)",
  );
  assert.equal(
    describePendingOrder({ type: "orderExpansion", tokenId: "tok-office-1", capacity: 0.5, ic: 1.5 }, context),
    "Expand Darwin Office District by 0.5 capacity (1.5 IC/day)",
  );
  assert.equal(
    describePendingOrder({ type: "orderRetool", tokenId: "tok-mine-1", tokenType: "factory", capacity: 2, ic: 3 }, context),
    "Retool Pilbara Mine to Factory (capacity 2, 3 IC/day)",
  );
  assert.equal(
    describePendingOrder({ type: "orderRetool", tokenId: "tok-mine-1", tokenType: "factory", capacity: 2, ic: 3, label: "Southern Works" }, context),
    "Retool Pilbara Mine to Factory as “Southern Works” (capacity 2, 3 IC/day)",
  );
  assert.equal(
    describePendingOrder({ type: "orderRetool", tokenId: "tok-mine-1", tokenType: "factory", capacity: 2, ic: 3, label: "Pilbara Mine" }, context),
    "Retool Pilbara Mine to Factory (capacity 2, 3 IC/day)",
    "a label equal to the site's current name is not repeated",
  );
  // Unknown names fall back to raw ids.
  assert.equal(
    describePendingOrder({ type: "orderExpansion", tokenId: "tok-unknown", capacity: 1, ic: 2 }, context),
    "Expand tok-unknown by 1 capacity (2 IC/day)",
  );
  assert.equal(
    describePendingOrder({ type: "orderRetool", tokenId: "tok-unknown", tokenType: "metal_mine", capacity: 1, ic: 1 }, context),
    "Retool tok-unknown to metal_mine (capacity 1, 1 IC/day)",
  );
  assert.equal(
    describePendingOrder({ type: "orderDemolition", tokenId: "tok-office-1" }, context),
    "Demolish Darwin Office District — removes the site next tick, no refund",
  );
  assert.equal(
    describePendingOrder({ type: "orderDemolition", tokenId: "tok-gone" }, context),
    "Demolish tok-gone — removes the site next tick, no refund",
  );
  // Existing descriptions are unchanged.
  assert.equal(
    describePendingOrder({ type: "setConstructionAllocation", id: "build-factory-1", ic: 2 }, { projectNames: { "build-factory-1": "Harbour Works" } }),
    "Change IC/day on Harbour Works to 2 IC/day",
  );
  assert.equal(describePendingOrder({ type: "cancelConstruction", id: "build-factory-1" }, { projectNames: { "build-factory-1": "Harbour Works" } }), "Cancel Harbour Works");
  assert.equal(describePendingOrder({ type: "setLine", id: "line-1" }, context), "Queued order: setLine");
});

// ---------------------------------------------------------------------------
// Pure helpers: pending-order world transforms (no mutation, capped at 32).

const modernDefinition = () => {
  const facts = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });
  return buildModernEconomyDefinition(facts, { polities: [{ polity: "Aland", population: 10000 }] });
};
const orderOf = (ic = 2) => buildConstructionOrder({ polity: "Aland", siteType: "factory", region: "reg-ali-1", capacity: 1, ic });

test("preparePendingOrderWrite creates the economy from the definition when the world has none", () => {
  const definition = modernDefinition();
  const order = orderOf();
  const world = { economyDefinition: definition, regionOwnershipOverrides: { "reg-ali-1": "Aland" } };
  const before = JSON.stringify(world);
  const prepared = preparePendingOrderWrite(world, order, { startDate: "2030-01-01" });
  assert.equal(prepared.ok, true);
  assert.equal(JSON.stringify(world), before, "the original world is untouched");
  assert.equal(Object.hasOwn(world, "economy"), false, "the original world grows no economy");
  const next = prepared.world;
  assert.notEqual(next, world);
  assert.equal(next.economy.definitionId, definition.id);
  assert.equal(next.economy.startedAt, "2030-01-01", "the game date is the new state's start date");
  assert.ok(Array.isArray(next.economy.modern.pendingOrders));
  assert.equal(next.economy.modern.pendingOrders.length, 1);
  assert.deepEqual(next.economy.modern.pendingOrders[0], order);
  assert.equal(next.economyDefinition, definition, "the definition rides along");
  assert.equal(next.regionOwnershipOverrides["reg-ali-1"], "Aland");
});

test("preparePendingOrderWrite appends to existing pendingOrders in a new array, never in place", () => {
  const definition = modernDefinition();
  const state = createEconomyState(definition, { startDate: "2030-01-01" });
  const existing = [orderOf(1), orderOf(3)];
  const stateWithOrders = { ...state, modern: { ...state.modern, pendingOrders: existing } };
  const world = { economyDefinition: definition, economy: stateWithOrders, ticks: 4, notes: "keep me" };
  const prepared = preparePendingOrderWrite(world, orderOf(5), { startDate: "ignored" });
  assert.equal(prepared.ok, true);
  const nextOrders = prepared.world.economy.modern.pendingOrders;
  assert.equal(nextOrders.length, 3);
  assert.deepEqual(nextOrders.slice(0, 2), existing);
  assert.deepEqual(nextOrders[2], orderOf(5));
  assert.notEqual(nextOrders, existing, "a new orders array is written");
  assert.equal(existing.length, 2, "the existing orders array is not mutated");
  assert.equal(prepared.world.economy.modern.pendingOrders, nextOrders);
  assert.deepEqual(prepared.world.economy.modern.lines, state.modern.lines, "other modern state is preserved");
  assert.deepEqual(prepared.world.economy.modern.constructions, state.modern.constructions);
  assert.equal(prepared.world.economy.ticks, state.ticks);
  assert.equal(prepared.world.ticks, 4);
  assert.equal(prepared.world.notes, "keep me");
  assert.equal(world.economy, stateWithOrders, "the old world still points at the old state");
  assert.equal(world.economy.modern.pendingOrders, existing);
});

test("preparePendingOrderWrite fills in a missing pendingOrders array (and modern block) and caps at 32", () => {
  const definition = modernDefinition();
  // A saved economy whose modern block predates pendingOrders/constructions.
  const legacyModernWorld = {
    economyDefinition: definition,
    economy: {
      version: 1,
      definitionId: definition.id,
      startedAt: "2029-01-01",
      ticks: 7,
      modern: { lines: {}, polities: {} },
    },
  };
  const filled = preparePendingOrderWrite(legacyModernWorld, orderOf(), { startDate: "2030-01-01" });
  assert.equal(filled.ok, true);
  assert.deepEqual(filled.world.economy.modern.pendingOrders, [orderOf()]);
  assert.deepEqual(filled.world.economy.modern.constructions, {});
  assert.deepEqual(filled.world.economy.modern.lines, {});
  assert.equal(legacyModernWorld.economy.modern.pendingOrders, undefined, "old modern block untouched");
  assert.equal(legacyModernWorld.economy.ticks, 7);

  // A modern definition whose saved state has no modern block at all gets one.
  const noModernWorld = {
    economyDefinition: definition,
    economy: { version: 1, definitionId: definition.id, startedAt: "2029-01-01", ticks: 1 },
  };
  const rebuilt = preparePendingOrderWrite(noModernWorld, orderOf(), { startDate: "2030-01-01" });
  assert.equal(rebuilt.ok, true);
  assert.equal(Array.isArray(rebuilt.world.economy.modern.pendingOrders), true);
  assert.equal(rebuilt.world.economy.modern.pendingOrders.length, 1);
  assert.equal(noModernWorld.economy.modern, undefined);

  // The queue is bounded at 32: the 33rd order is refused with a readable reason.
  assert.equal(MAX_PENDING_ORDERS, 32);
  const fullOrders = Array.from({ length: 32 }, (_, index) => orderOf(index + 1));
  const fullWorld = {
    economyDefinition: definition,
    economy: { ...createEconomyState(definition), modern: { ...createEconomyState(definition).modern, pendingOrders: fullOrders } },
  };
  const refused = preparePendingOrderWrite(fullWorld, orderOf(99));
  assert.equal(refused.ok, false);
  assert.equal(refused.error, CONSTRUCTION_MESSAGES.queueFull);
  assert.equal(Object.hasOwn(refused, "world"), false);
  assert.equal(fullWorld.economy.modern.pendingOrders.length, 32, "nothing was appended to the full queue");
  // A custom cap is honoured too.
  const small = preparePendingOrderWrite(fullWorld, orderOf(99), { max: 33 });
  assert.equal(small.ok, true);
  assert.equal(small.world.economy.modern.pendingOrders.length, 33);
});

test("preparePendingOrderWrite refuses worlds with no economy definition or no modern economy", () => {
  assert.equal(preparePendingOrderWrite(null, orderOf()).ok, false);
  assert.equal(preparePendingOrderWrite({}, orderOf()).error, CONSTRUCTION_MESSAGES.noEconomy);
  assert.equal(preparePendingOrderWrite({ economy: {} }, orderOf()).error, CONSTRUCTION_MESSAGES.noEconomy, "no definition to build from");
  const legacyWorld = {
    economyDefinition: { id: "legacy", modern: null },
    economy: { version: 1, definitionId: "legacy", modern: null },
  };
  const legacy = preparePendingOrderWrite(legacyWorld, orderOf());
  assert.equal(legacy.ok, false);
  assert.equal(legacy.error, CONSTRUCTION_MESSAGES.noModern);
  assert.equal(preparePendingOrderWrite({ economyDefinition: modernDefinition() }, null).error, CONSTRUCTION_MESSAGES.orderFailed);
});

test("withdrawPendingOrderFromWorld removes the order at its original index without mutating", () => {
  const definition = modernDefinition();
  const state = createEconomyState(definition, { startDate: "2030-01-01" });
  const orders = [orderOf(1), orderOf(2), orderOf(3)];
  const world = {
    economyDefinition: definition,
    economy: { ...state, ticks: 9, modern: { ...state.modern, pendingOrders: orders } },
  };
  const next = withdrawPendingOrderFromWorld(world, 1);
  assert.ok(next);
  assert.deepEqual(next.economy.modern.pendingOrders, [orderOf(1), orderOf(3)]);
  assert.notEqual(next.economy.modern.pendingOrders, orders);
  assert.equal(orders.length, 3, "the old array still holds all three");
  assert.equal(world.economy.modern.pendingOrders, orders);
  assert.equal(next.economy.ticks, 9);
  assert.equal(next.economyDefinition, definition);
  // The projection's `index` may arrive as a numeric string.
  assert.deepEqual(withdrawPendingOrderFromWorld(world, "2").economy.modern.pendingOrders, [orderOf(1), orderOf(2)]);
  // Out of range or malformed indices change nothing.
  for (const bad of [-1, 3, 99, "x", 1.5, null, undefined]) {
    assert.equal(withdrawPendingOrderFromWorld(world, bad), null, `index ${String(bad)} is refused`);
  }
  assert.equal(withdrawPendingOrderFromWorld({}, 0), null);
  assert.equal(withdrawPendingOrderFromWorld({ economy: { modern: {} } }, 0), null);
  assert.equal(withdrawPendingOrderFromWorld({ economy: { modern: { pendingOrders: [] } } }, 0), null);
});

test("expand/retool orders queue beside other drawers' orders and withdraw by their original index", () => {
  const definition = modernDefinition();
  const state = createEconomyState(definition, { startDate: "2030-01-01" });
  const industryOrder = { type: "setLine", polity: "Aland", product: "light_infantry", ic: 2 };
  const withIndustry = { ...state, modern: { ...state.modern, pendingOrders: [industryOrder] } };
  const expansion = buildExpansionOrder({ polity: "Aland", tokenId: "tok-office-1", capacity: 1, ic: 2 });
  const prepared = preparePendingOrderWrite({ economyDefinition: definition, economy: withIndustry }, expansion, { startDate: "2030-01-01" });
  assert.equal(prepared.ok, true);
  const retool = buildRetoolOrder({ polity: "Aland", tokenId: "tok-mine-1", tokenType: "factory", capacity: 2, ic: 3, label: "Southern Works" });
  const prepared2 = preparePendingOrderWrite(prepared.world, retool, { startDate: "2030-01-01" });
  assert.equal(prepared2.ok, true);
  const orders = prepared2.world.economy.modern.pendingOrders;
  assert.deepEqual(orders, [industryOrder, expansion, retool], "new orders are appended without touching the industry order");
  assert.notEqual(orders, prepared.world.economy.modern.pendingOrders, "a new orders array is written");
  assert.equal(withIndustry.modern.pendingOrders.length, 1, "the old orders array is not mutated");
  // The projection exposes every pending order with its original index; the
  // Construction panel filters to the two construction-domain orders.
  const projection = projectLedger({ definition, state: prepared2.world.economy, mode: "constrained", player: "Aland", focusPolity: "Aland" });
  const rowOrders = projection.polities[0].modern.pendingOrders;
  assert.deepEqual(rowOrders.map((order) => [order.index, order.type]), [[0, "setLine"], [1, "orderExpansion"], [2, "orderRetool"]]);
  const constructionOrders = filterConstructionOrders(rowOrders);
  assert.deepEqual(constructionOrders.map((order) => order.index), [1, 2]);
  assert.equal(constructionOrders[0].type, "orderExpansion");
  assert.equal(constructionOrders[1].type, "orderRetool");
  // Withdrawing the expansion uses its original index 1 and leaves the industry
  // order (index 0) and the retool order (now index 1) in place.
  const withdrawn = withdrawPendingOrderFromWorld(prepared2.world, 1);
  assert.deepEqual(withdrawn.economy.modern.pendingOrders, [industryOrder, retool]);
  const remaining = filterConstructionOrders(withdrawn.economy.modern.pendingOrders.map((order, index) => ({ index, ...order })));
  assert.deepEqual(remaining.map((order) => [order.index, order.type]), [[1, "orderRetool"]], "the retool keeps its new original index; the industry order is never shown");
  // Withdrawing the retool by its original index 2 (from the unwithdrawn queue)
  // leaves the industry order and expansion.
  const withdrawnRetool = withdrawPendingOrderFromWorld(prepared2.world, 2);
  assert.deepEqual(withdrawnRetool.economy.modern.pendingOrders, [industryOrder, expansion]);
});

test("a demolition order queues beside other orders, is listed by the Construction filter and withdraws by its original index", () => {
  const definition = modernDefinition();
  const state = createEconomyState(definition, { startDate: "2030-01-01" });
  const industryOrder = { type: "setLine", polity: "Aland", product: "light_infantry", ic: 2 };
  let world = { economyDefinition: definition, economy: { ...state, modern: { ...state.modern, pendingOrders: [industryOrder] } } };
  for (const order of [
    buildExpansionOrder({ polity: "Aland", tokenId: "tok-office-1", capacity: 1, ic: 2 }),
    buildDemolitionOrder({ polity: "Aland", tokenId: "tok-mine-1" }),
    buildRetoolOrder({ polity: "Aland", tokenId: "tok-office-2", tokenType: "factory", capacity: 2, ic: 3 }),
  ]) {
    const prepared = preparePendingOrderWrite(world, order, { startDate: "2030-01-01" });
    assert.equal(prepared.ok, true);
    world = prepared.world;
  }
  const projection = projectLedger({ definition, state: world.economy, mode: "constrained", player: "Aland", focusPolity: "Aland" });
  const constructionOrders = filterConstructionOrders(projection.polities[0].modern.pendingOrders);
  assert.deepEqual(
    constructionOrders.map((order) => [order.index, order.type, order.tokenId]),
    [
      [1, "orderExpansion", "tok-office-1"],
      [2, "orderDemolition", "tok-mine-1"],
      [3, "orderRetool", "tok-office-2"],
    ],
    "the industry order at index 0 is hidden; the demolition keeps its original index 2",
  );
  const context = { tokenNames: { "tok-mine-1": "Pilbara Mine" } };
  assert.equal(
    describePendingOrder(constructionOrders[1], context),
    "Demolish Pilbara Mine — removes the site next tick, no refund",
  );
  // Withdrawing the demolition by its original index 2 leaves the others in order.
  const withdrawn = withdrawPendingOrderFromWorld(world, 2);
  assert.deepEqual(withdrawn.economy.modern.pendingOrders.map((order) => order.type), [
    "setLine",
    "orderExpansion",
    "orderRetool",
  ]);
  const after = projectLedger({ definition, state: withdrawn.economy, mode: "constrained", player: "Aland", focusPolity: "Aland" });
  assert.deepEqual(
    filterConstructionOrders(after.polities[0].modern.pendingOrders).map((order) => [order.index, order.type]),
    [[1, "orderExpansion"], [2, "orderRetool"]],
    "the surviving orders are renumbered by the projection after withdrawal",
  );
});

// ---------------------------------------------------------------------------
// Integration with the engine's projection and tick: the shapes the panel
// reads survive projectLedger, and a queued order built by the panel's helpers
// is what the engine applies on the next tick (and a withdrawn one is not).

const constructionEconomy = () => {
  const facts = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });
  const definition = buildModernEconomyDefinition(facts, {
    polities: [{
      polity: "Aland",
      population: 120000,
      treasury: 2_000_000_000,
      debt: 500_000_000,
      gdpPerPerson: 30000,
      taxRate: 0.25,
      stocks: { metals: 500000, rare_materials: 50000, parts: 50000, fuel: 5000, electricity: 0 },
    }],
    sites: [{ type: "office", region: "reg-ali-1", capacity: 2, owner: "Aland" }],
  });
  const state = createEconomyState(definition, { startDate: "2030-01-01" });
  return { facts, definition, state };
};

test("the panel's order and pending list survive projectLedger and the next engine tick", () => {
  const { facts, definition, state } = constructionEconomy();
  const order = buildConstructionOrder({ polity: "Aland", siteType: "factory", region: "reg-ali-1", capacity: 1, ic: 4, label: "Harbour Works" });
  const prepared = preparePendingOrderWrite({ economyDefinition: definition, economy: state }, order, { startDate: "2030-01-01" });
  assert.equal(prepared.ok, true);
  const before = projectLedger({ definition, state: prepared.world.economy, mode: "constrained", player: "Aland", focusPolity: "Aland" });
  assert.equal(before.installed, true);
  assert.equal(before.error, "");
  // definition.modern.buildable: the site-type picker's options, with the
  // source reserve only where the recipe declares one.
  const buildable = before.definition.modern.buildable;
  const factoryOption = buildable.find((type) => type.id === "factory");
  assert.ok(factoryOption, "Factory is buildable");
  assert.equal(factoryOption.label, "Factory");
  assert.equal(factoryOption.role, "factory");
  assert.equal(factoryOption.icDaysPerCapacity, 100);
  assert.equal(Object.hasOwn(factoryOption, "reservePerCapacity"), false, "non-sources carry no reserve per capacity");
  assert.deepEqual(factoryOption.inputs.map((input) => [input.resourceId, input.perCapacity, input.unit]), [
    ["metals", 1200, "t"],
    ["rare_materials", 40, "t"],
    ["parts", 100, "t"],
  ]);
  const mineOption = buildable.find((type) => type.id === "metal_mine");
  assert.equal(mineOption.role, "source");
  assert.equal(mineOption.reservePerCapacity, 300000);
  // The modern preset's eight buildable types, including the two oil rigs
  // (oilfield is gone). Labels, roles and costs come from the summary.
  const expectedTypeIds = ["office", "welfare", "factory", "power", "metal_mine", "rare_mine", "onshore_rig", "offshore_rig"];
  assert.equal(buildable.some((type) => !expectedTypeIds.includes(type.id)), false, "only the eight buildable types are offered");
  for (const id of expectedTypeIds) assert.ok(buildable.some((type) => type.id === id), `${id} is buildable`);
  const onshoreRig = buildable.find((type) => type.id === "onshore_rig");
  const offshoreRig = buildable.find((type) => type.id === "offshore_rig");
  assert.equal(onshoreRig.label, "Onshore Oil Rig");
  assert.equal(offshoreRig.label, "Offshore Oil Rig");
  assert.equal(onshoreRig.role, "source");
  assert.equal(offshoreRig.role, "source");
  assert.equal(offshoreRig.coastalOnly, true, "the summary exposes coastalOnly on buildable rows");
  // row.modern.pendingOrders: the player's own queued orders with their original
  // index, so Withdraw can remove the exact entry.
  const row = before.polities[0];
  assert.equal(row.polity, "Aland");
  assert.equal(row.isPlayer, true);
  assert.equal(row.modern.pendingOrders.length, 1);
  assert.deepEqual(row.modern.pendingOrders[0], { index: 0, ...order });
  assert.equal(
    describePendingOrder(row.modern.pendingOrders[0], {
      regionNames: {},
      typeLabels: Object.fromEntries(buildable.map((type) => [type.id, type.label])),
      projectNames: {},
    }),
    "Start Factory as “Harbour Works” @ reg-ali-1 (capacity 1, 4 IC/day)",
  );
  // row.modern.factory: the split allocations and spare IC/day the pool summary reads.
  const factory = row.modern.factory;
  for (const key of ["capacityIC", "allocatedIC", "usedIC", "workers", "productionAllocatedIC", "constructionAllocatedIC", "spareIC"]) {
    assert.equal(typeof factory[key], "number", `factory.${key} is projected`);
  }
  assert.equal(factory.spareIC, Math.max(0, factory.capacityIC - factory.allocatedIC));

  // The next tick applies the order: the project appears with every field the
  // card reads, and the pending order is cleared.
  const ticked = tickEconomy({ definition, state: prepared.world.economy, mapFacts: facts, mode: "constrained", date: "2030-01-31", commands: [] });
  const after = projectLedger({ definition, state: ticked.state, mode: "constrained", player: "Aland", focusPolity: "Aland" });
  const afterRow = after.polities[0];
  assert.equal(afterRow.modern.pendingOrders.length, 0);
  assert.equal(afterRow.modern.constructions.length, 1);
  const project = afterRow.modern.constructions[0];
  assert.equal(project.id, "build-factory-1");
  assert.equal(project.label, "Harbour Works");
  assert.equal(project.tokenType, "factory");
  assert.equal(project.tokenTypeLabel, "Factory");
  assert.equal(project.role, "factory");
  assert.equal(project.region, "reg-ali-1");
  assert.equal(project.capacity, 1);
  assert.equal(project.reserve, null);
  assert.equal(project.icAllocated, 4);
  assert.equal(project.targetICDays, 100);
  assert.equal(project.status, "paused", "no factory IC/day exists in this fixture, so the project pauses without failing");
  assert.equal(typeof project.efficiency, "number");
  assert.equal(typeof project.progressICDays, "number");
  for (const key of ["workICDays", "workers", "payroll"]) assert.equal(typeof project.last[key], "number", `project.last.${key} is projected`);
  assert.ok(Array.isArray(project.last.inputs));
  const cost = constructionCost(factoryOption, project.capacity);
  assert.equal(cost.targetICDays, project.targetICDays, "the form's cost matches the projection's target");

  // Withdrawing before the tick means the engine applies nothing: no project
  // appears and the queue is cleared by the tick.
  const withdrawn = withdrawPendingOrderFromWorld(prepared.world, 0);
  assert.ok(withdrawn);
  const tickedWithout = tickEconomy({ definition, state: withdrawn.economy, mapFacts: facts, mode: "constrained", date: "2030-01-31", commands: [] });
  const afterWithout = projectLedger({ definition, state: tickedWithout.state, mode: "constrained", player: "Aland", focusPolity: "Aland" });
  assert.equal(afterWithout.polities[0].modern.constructions.length, 0);
  assert.equal(afterWithout.polities[0].modern.pendingOrders.length, 0);
});

test("the projection exposes occupied sites/projects, coastal-only rigs and a demolished site's absence", () => {
  const facts = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });
  const definition = buildModernEconomyDefinition(facts, {
    polities: [
      { polity: "Aland", population: 120000, treasury: 2_000_000_000, debt: 0, gdpPerPerson: 30000, taxRate: 0.25, stocks: { metals: 500000, rare_materials: 50000, parts: 50000, fuel: 5000, electricity: 0 } },
      { polity: "Kiwiland", population: 50000, treasury: 500_000_000, debt: 0, gdpPerPerson: 25000, taxRate: 0.25, stocks: { metals: 50000, rare_materials: 5000, parts: 5000, fuel: 1000, electricity: 0 } },
    ],
    sites: [
      { id: "site-office", type: "office", region: "reg-ali-1", capacity: 2, owner: "Aland", label: "Darwin Office District" },
      { id: "site-factory", type: "factory", region: "reg-ali-1", capacity: 4, owner: "Aland", label: "Harbour Works" },
    ],
  });
  const state = createEconomyState(definition, { startDate: "2030-01-01" });
  // Buildable rows expose coastalOnly on every type: the picker's coastal
  // filter reads it for the offshore rig only.
  const initial = projectLedger({ definition, state, mode: "constrained", player: "Aland", focusPolity: "Aland" });
  const buildable = initial.definition.modern.buildable;
  assert.equal(buildable.every((type) => typeof type.coastalOnly === "boolean"), true, "every buildable row carries coastalOnly");
  assert.equal(buildable.find((type) => type.id === "offshore_rig").coastalOnly, true);
  assert.equal(buildable.find((type) => type.id === "onshore_rig").coastalOnly, false);
  // Expand the office so a live project targets it; the tick accepts the
  // panel's order shape.
  const expansion = preparePendingOrderWrite(
    { economyDefinition: definition, economy: state },
    buildExpansionOrder({ polity: "Aland", tokenId: "site-office", capacity: 1, ic: 2 }),
    { startDate: "2030-01-01" },
  );
  assert.equal(expansion.ok, true);
  const ticked = tickEconomy({ definition, state: expansion.world.economy, mapFacts: facts, mode: "constrained", date: "2030-01-31", commands: [] });
  const withProject = projectLedger({ definition, state: ticked.state, mode: "constrained", player: "Aland", focusPolity: "Aland" });
  assert.equal(withProject.polities[0].modern.constructions.length, 1);

  // An enemy controller marks both owned sites occupied and the project paused.
  const occupiedState = {
    ...ticked.state,
    tokens: Object.fromEntries(Object.entries(ticked.state.tokens).map(([id, token]) => [id, { ...token, occupiedBy: "Kiwiland" }])),
  };
  const occupied = projectLedger({ definition, state: occupiedState, mode: "constrained", player: "Aland", focusPolity: "Aland" });
  const row = occupied.polities[0];
  const office = row.tokens.find((token) => token.id === "site-office");
  assert.equal(office.owner, "Aland", "an occupied building stays owned by its owner");
  assert.equal(office.occupied, true);
  assert.equal(office.occupiedBy, "Kiwiland");
  assert.equal(office.status, "occupied");
  const project = row.modern.constructions[0];
  assert.equal(project.targetTokenId, "site-office");
  assert.equal(project.occupied, true, "the project card note reads this flag");
  assert.equal(isOccupiedProject(project, row.tokens), true, "and the target-token fallback agrees");
  // The picker helpers exclude both occupied sites and explain why; the note
  // counts the owned occupied sites (and the factory-only count for Industry).
  assert.deepEqual(eligibleExpansionSites({ tokens: row.tokens, buildable, owner: "Aland" }), []);
  assert.equal(siteChangeUnavailableReason({ tokens: row.tokens, buildable, owner: "Aland" }), "sites-occupied");
  assert.equal(occupiedOwnedSites({ tokens: row.tokens, owner: "Aland" }).length, 2);
  assert.deepEqual(occupiedOwnedSites({ tokens: row.tokens, owner: "Aland", role: "factory" }).map((site) => site.id), ["site-factory"]);
  assert.equal(row.modern.factory.capacityIC, 0, "an occupied factory adds no live capacity to the pool the Industry note explains");

  // Demolition queues through the same append-only seam and the next tick
  // removes the site from the projection entirely (destroyed/demolished sites
  // are simply absent, not shown as placeholders).
  const demolish = preparePendingOrderWrite(
    { economyDefinition: definition, economy: ticked.state },
    buildDemolitionOrder({ polity: "Aland", tokenId: "site-factory" }),
    { startDate: "2030-02-01" },
  );
  assert.equal(demolish.ok, true);
  const queued = projectLedger({ definition, state: demolish.world.economy, mode: "constrained", player: "Aland", focusPolity: "Aland" });
  const pending = filterConstructionOrders(queued.polities[0].modern.pendingOrders);
  assert.deepEqual(pending.map((order) => [order.index, order.type, order.tokenId]), [[0, "orderDemolition", "site-factory"]]);
  const tokenNames = Object.fromEntries(queued.polities[0].tokens.map((token) => [token.id, token.label]));
  assert.equal(
    describePendingOrder(pending[0], { tokenNames }),
    "Demolish Harbour Works — removes the site next tick, no refund",
  );
  const demolished = tickEconomy({ definition, state: demolish.world.economy, mapFacts: facts, mode: "constrained", date: "2030-02-28", commands: [] });
  const after = projectLedger({ definition, state: demolished.state, mode: "constrained", player: "Aland", focusPolity: "Aland" });
  assert.equal(after.polities[0].tokens.some((token) => token.id === "site-factory"), false, "a demolished site is absent from the projection");
  assert.equal(after.polities[0].modern.pendingOrders.length, 0);
});

// ---------------------------------------------------------------------------
// Source boundary: reads, writes, no AI/network, flat style, accessibility.

test("the Construction panel reads the projection and writes only through mutateWorldState", () => {
  // One import from the write seam: mutateWorldState.
  assert.match(construction, /import \{ mutateWorldState \} from "\.\.\/\.\.\/runtime\/gameState\.js";/);
  assert.equal((construction.match(/mutateWorldState\(/g) || []).length, 1, "every write funnels through the single mutateWorldState call");
  assert.match(construction, /const result = await mutateWorldState\(\(currentWorld\) => \{/);
  // The callback hands the pure transform in constructionModel.js the freshly read world.
  assert.match(construction, /preparePendingOrderWrite\(currentWorld, order, \{ startDate: gameDate \}\)/);
  assert.match(construction, /withdrawPendingOrderFromWorld\(currentWorld, index\)/);
  // Expansion, retool and demolition orders take the same append/withdraw seam:
  // the form builds a raw command and hands it to appendOrder, never writing
  // the world.
  assert.match(construction, /const order = changeIsDemolish\s+\? buildDemolitionOrder\(\{[\s\S]{0,160}?\}\)\s+: changeIsRetool\s+\? buildRetoolOrder\(\{[\s\S]{0,380}?\}\)\s+: buildExpansionOrder\(\{/);
  assert.match(construction, /const ok = await appendOrder\(order, detail\);/);
  // The demolition action shows the warning, hides the cost/ETA controls and
  // labels its submit button "Queue demolition".
  assert.match(construction, /data-construction-change-demolish|data-construction-demolish-warning=""/);
  assert.match(construction, /CONSTRUCTION_MESSAGES\.demolishWarning/);
  assert.match(construction, /const changeSubmitLabel = changeIsDemolish \? "Queue demolition" : changeIsRetool \? "Queue retool" : "Queue expansion";/);
  // A queued demolition returns the form to Expand and clears the search, so
  // the fallback selection (the demo order left the picker) is not one click
  // away from being demolished too.
  assert.match(construction, /if \(changeIsDemolish\) \{\s*setChangeAction\("expand"\);\s*setChangeSiteSearch\(""\);\s*\}/);
  // The pure helper never touches the runtime store; it builds new world objects.
  assert.doesNotMatch(model, /gameState\.js|mutateWorldState|writeWorldState|writeJson|readWorldState\(/);
  assert.match(model, /import \{ createEconomyState \} from "\.\.\/\.\.\/engine\/economy\/state\.js";/);
  assert.match(model, /import \{ createModernState \} from "\.\.\/\.\.\/engine\/economy\/modernState\.js";/);
  assert.match(model, /return \{ ok: true, world: \{ \.\.\.world, economy: \{ \.\.\.baseState, modern: nextModern \} \}, orders: nextOrders \};/);
  // Neither file assigns into a world/state it read, writes whole documents or calls an engine tick.
  for (const source of [construction, model]) {
    assert.doesNotMatch(source, /\bworld\.economy\s*=|\bstate\.modern\.pendingOrders\s*=|\.pendingOrders\.push\(|\bstate\.modern\.pendingOrders\[\s*\d+\s*\]\s*=/);
    assert.doesNotMatch(source, /writeWorldState|readWorldState\(|writeJson|saveGame|saveScenario|saveLibrary|commitWorldLedger|advanceWorldLedger|tickEconomy|applyWorldLedger|applyEventImpactsToWorld/);
  }
  // No AI, network, storage or server import anywhere in the panel or its helpers.
  for (const source of [construction, model]) {
    assert.doesNotMatch(source, /from "\.\.\/AI\/|from "\.\.\/\.\.\/server\/|from "\.\.\/\.\.\/Game\/AI\//);
    assert.doesNotMatch(source, /sendMessage|callAI|runJsonTask|fetch\(|XMLHttpRequest|indexedDB|localStorage|sessionStorage|WebSocket|EventSource|navigator\.sendBeacon/);
  }
});

test("the panel reads world, game identity and active features and projects the focused player row", () => {
  assert.match(construction, /const world = useRuntimeState\("world"\);/);
  assert.match(construction, /const identity = useRuntimeState\("game", selectGameIdentity\);/);
  assert.match(construction, /const selectGameIdentity = \(game\) => \(\{ country: game\?\.country \|\| "", gameDate: game\?\.gameDate \|\| "" \}\);/);
  assert.match(construction, /const features = useActiveFeatures\(\);/);
  assert.match(construction, /const economy = economyOf\(features\);/);
  assert.match(construction, /const activeMode = economy\.enabled \? economy\.mode : "narrative";/);
  assert.match(construction, /projectLedger\(\{ definition, state: ledgerState, mode: activeMode, player: country, focusPolity: country \}\)/);
  // The projection fields the sections read.
  assert.match(construction, /const buildable = useMemo\(\s*\(\) => \(Array\.isArray\(projection\.definition\?\.modern\?\.buildable\) \? projection\.definition\.modern\.buildable : \[\]\),\s*\[projection\.definition\],?\s*\);/);
  assert.match(construction, /const constructions = useMemo\(\s*\(\) => \(Array\.isArray\(modern\?\.constructions\) \? modern\.constructions : \[\]\),\s*\[modern\],?\s*\);/);
  assert.match(construction, /const rawPendingOrders = useMemo\(\s*\(\) => \(Array\.isArray\(modern\?\.pendingOrders\) \? modern\.pendingOrders : \[\]\),\s*\[modern\],?\s*\);/);
  assert.match(construction, /const pendingOrders = useMemo\(\(\) => filterConstructionOrders\(rawPendingOrders\), \[rawPendingOrders\]\);/);
  assert.match(construction, /const factory = modern\?\.factory \?\? \{\};/);
  assert.match(construction, /const focusedRow = projection\.polities\.find\(\(row\) => row\.isPlayer\)/);
  // The region catalog is loaded asynchronously and never blocks the rest of the form.
  assert.match(construction, /import \{ loadScenarioRegionCatalog \} from "\.\.\/\.\.\/runtime\/assets\.js";/);
  assert.match(construction, /loadScenarioRegionCatalog\(\{ force: false \}\)/);
  assert.match(construction, /\.catch\(\(\) => \{/);
  assert.match(construction, /const regionOptions = useMemo\(/);
  assert.match(construction, /buildRegionOptions\(\{ catalog: regionCatalog, ownership: world\?\.regionOwnershipOverrides \?\? \{\}, player: country \}\)/);
  // Coastal-only types filter the owned region list to coastal regions from
  // the catalog; occupied owned sites are counted for the occupation note.
  assert.match(construction, /const coastalRegionOptions = useMemo\(\s*\(\) => buildRegionOptions\(\{ catalog: regionCatalog, ownership: world\?\.regionOwnershipOverrides \?\? \{\}, player: country, coastalOnly: true \}\),\s*\[regionCatalog, world\?\.regionOwnershipOverrides, country\],?\s*\);/);
  assert.match(construction, /const occupiedSites = useMemo\(\s*\(\) => occupiedOwnedSites\(\{ tokens, owner: ownerPolity \}\),\s*\[tokens, ownerPolity\],?\s*\);/);
  assert.match(construction, /const selectedTypeCoastalOnly = selectedType\?\.coastalOnly === true;/);
  assert.match(construction, /const buildRegionChoices = selectedTypeCoastalOnly && usesRegionSelect \? coastalRegionOptions : regionOptions;/);
  assert.match(construction, /const coastalBlocked = selectedTypeCoastalOnly && \(usesRegionSelect\s+\? buildRegionChoices\.length === 0\s+: regionCoast === "inland"\);/);
  assert.match(construction, /const submitDisabled = busy \|\| !worldReady \|\| !country \|\| !selectedType \|\| !parsed\.ok \|\| !modern \|\| coastalBlocked;/);
  // Token labels feed the expand/retool picker and the queued-order descriptions.
  assert.match(construction, /const tokens = useMemo\(\s*\(\) => \(Array\.isArray\(focusedRow\?\.tokens\)\s+\? focusedRow\.tokens\s+: \(Array\.isArray\(modern\?\.tokens\) \? modern\.tokens : \[\]\)\),\s*\[focusedRow, modern\],?\s*\);/);
  assert.match(construction, /const tokenNames = useMemo\(\s*\(\) => Object\.fromEntries\(tokens\.filter\(\(token\) => token && token\.id\)\.map\(\(token\) => \[token\.id, token\.label \|\| token\.typeLabel \|\| token\.id\]\)\),\s*\[tokens\],?\s*\);/);
  assert.match(construction, /const orderContext = useMemo\(\(\) => \(\{ regionNames, typeLabels, projectNames, tokenNames \}\), \[regionNames, typeLabels, projectNames, tokenNames\]\);/);
});

test("the panel surfaces all its states, errors and bottlenecks from the focused row", () => {
  // View selection: loading, no definition, invalid definition, ledger off, no
  // buildable types, and the working drawer.
  assert.match(construction, /const view = !worldReady\s+\? "loading"\s+: !installed\s+\? \(projection\.error \? "error" : "none"\)\s+: projection\.mode === "narrative"\s+\? "off"\s+: buildable\.length === 0\s+\? "nobuild"\s+: "construction";/);
  for (const prose of [
    "Opening construction",
    "This scenario does not define a buildable economy",
    "The construction ledger could not be read",
    "The economy ledger is off",
    "No site types can be constructed in this scenario",
    "No construction projects are under way. Start one below.",
    "No orders are waiting.",
    "Orders take effect on the next tick. Withdraw before time advances.",
  ]) {
    assert.ok(construction.includes(prose), `construction.jsx is missing state copy: ${prose}`);
  }
  // Rejected orders and unassigned construction shortages come from the focused
  // row's bottlenecks; project-scoped and shared-pool notes are filtered there too.
  assert.match(construction, /const rowBottlenecks = Array\.isArray\(focusedRow\?\.bottlenecks\) \? focusedRow\.bottlenecks : \[\];/);
  assert.match(construction, /const rejectedNotices = rowBottlenecks\.filter\(\(entry\) => entry\.code === "command_rejected"\);/);
  assert.match(construction, /entry\.code === "construction_shortage" && !\(entry\.construction && projectIds\.has\(entry\.construction\)\)/);
  assert.match(construction, /const poolNotes = rowBottlenecks\.filter\(\(entry\) => \(entry\.code === "factory_capacity" \|\| entry\.code === "payroll_shortage"\) && !entry\.construction\);/);
  assert.match(construction, /const notes = rowBottlenecks\.filter\(\(entry\) => entry\.construction === project\.id\);/);
  assert.match(construction, /data-construction-view=\{view\}/);
  // Write failures and validation messages are shown as text (role=alert/status), never silently.
  assert.match(construction, /role=\{feedback\.tone === "error" \? "alert" : "status"\}/);
  assert.match(construction, /data-construction-feedback=\{feedback\.tone\}/);
  assert.match(construction, /role="alert"/);
  assert.match(construction, /CONSTRUCTION_MESSAGES\.orderFailed/);
  assert.match(construction, /CONSTRUCTION_MESSAGES\.withdrawFailed/);
  // All form/action controls are real buttons with text or aria labels.
  assert.match(construction, /type="submit"/);
  assert.match(construction, /aria-label="Close construction"/);
  assert.match(construction, /title="Close construction"/);
});

test("the sections cover pool, projects, start form and queued orders with their controls", () => {
  for (const heading of ["Factory pool", "Active construction projects", "Manage an existing site", "Start a construction project", "Queued orders", "Order notices"]) {
    assert.ok(construction.includes(`title="${heading}"`), `missing section: ${heading}`);
  }
  // Factory pool: capacity, production split, construction split, spare, workers, used.
  for (const label of ["Total IC/day", "Production lines", "Construction", "Spare IC/day", "Factory workers", "Used last tick"]) {
    assert.ok(construction.includes(`label="${label}"`), `missing pool metric: ${label}`);
  }
  assert.match(construction, /data-construction-pool=""/);
  assert.match(construction, /productionAllocatedIC/);
  assert.match(construction, /constructionAllocatedIC/);
  assert.match(construction, /spareIC/);
  // Project card: status, progress/efficiency, last tick, IC input + Update,
  // Pause/Resume, Cancel with inline confirm, queued change + withdraw.
  assert.match(construction, /data-construction-project=\{project\.id\} data-construction-project-status=\{status\}/);
  for (const metric of ["allocated", "progress", "efficiency", "work-last", "workers", "payroll", "materials"]) {
    assert.ok(construction.includes(`metric="${metric}"`), `missing project metric: ${metric}`);
  }
  assert.match(construction, /label="Progress" value=\{`\$\{num\(progressICDays\)\} \/ \$\{num\(targetICDays\)\} IC-days · \$\{ratioPercent\(progressRatio\)\}`\}/);
  assert.match(construction, /const workStatus = project\.status === "active" \? "active" : "paused";/);
  assert.match(construction, /const status = occupied \? "occupied" : workStatus;/);
  assert.match(construction, /<Pill tone=\{occupied \? "warn" : workStatus === "active" \? "good" : "neutral"\}>/);
  assert.match(construction, /<Bar value=\{progressRatio\} tone=\{workStatus === "paused" \|\| occupied \? "warn" : "good"\} \/>/);
  assert.match(construction, /data-construction-project-occupied="" role="status" style=\{warnNoteStyle\}>Under occupation — work paused<\/div>/);
  assert.match(construction, /occupied=\{isOccupiedProject\(project, tokens\)\}/);
  assert.match(construction, /data-construction-ic-input=\{project\.id\}/);
  assert.match(construction, /data-construction-update=\{project\.id\}[\s\S]{0,180}>Update<\/button>/);
  assert.match(construction, /data-construction-pause=\{project\.id\}[\s\S]{0,180}>Pause<\/button>/);
  assert.match(construction, /data-construction-resume=\{project\.id\}[\s\S]{0,180}>Resume<\/button>/);
  assert.match(construction, /data-construction-cancel=\{project\.id\}[\s\S]{0,180}>Cancel<\/button>/);
  assert.match(construction, /data-construction-confirm-cancel=\{project\.id\}[\s\S]{0,180}>Cancel construction<\/button>/);
  assert.match(construction, /data-construction-keep=\{project\.id\}[\s\S]{0,180}>Keep building<\/button>/);
  assert.match(construction, />Cancel construction of this project\?<\/div>/);
  assert.match(construction, /Materials and IC-days already spent are lost\./);
  // One queued change per project: set/cancel orders matching the project id
  // block the card and are shown as queued with a Withdraw button.
  assert.match(construction, /const queuedOrders = pendingOrders\.filter\(\(order\) => \(order\.type === "setConstructionAllocation" \|\| order\.type === "cancelConstruction"\) && String\(order\.id\) === String\(project\.id\)\);/);
  assert.match(construction, /const blocked = queuedOrders\.length > 0 \|\| disabled;/);
  assert.match(construction, /data-construction-project-queued=\{order\.index\}/);
  // Start form: type, capacity, region (select or id fallback), label, IC/day,
  // live costs/owner rule/ETA, spare warning and Submit.
  assert.match(construction, /data-construction-site-type=""/);
  assert.match(construction, /data-construction-capacity=""/);
  assert.match(construction, /data-construction-region-select=""/);
  assert.match(construction, /data-construction-region-text=""/);
  assert.match(construction, /data-construction-label=""/);
  assert.match(construction, /data-construction-ic=""/);
  assert.match(construction, /data-construction-costs=""/);
  assert.match(construction, /data-construction-materials=""/);
  assert.match(construction, /data-construction-reserve=""/);
  assert.match(construction, /data-construction-owner-rule=\{ownerRuleOf\(selectedType\)\}/);
  assert.match(construction, /data-construction-eta=""/);
  assert.match(construction, /data-construction-submit=""/);
  assert.match(construction, /const eta = selectedType && validCapacity && requestedIC !== null\s+\? estimateConstructionTicks\(\{/);
  assert.match(construction, /const overSpare = requestedIC !== null && requestedIC > spareIC \+ 1e-9;/);
  assert.match(construction, /const usesRegionSelect = regionStatus === "ready" && regionOptions\.length > 0;/);
  assert.match(construction, /onSubmit=\{handleSubmit\}/);
  assert.match(construction, /The region list could not be loaded\. Enter the region ID the map uses instead\./);
  assert.match(construction, />Try loading regions again<\/button>/);
  // Queued orders list: plain description, Withdraw, explanation, and the
  // projection's original index as the withdraw key.
  assert.match(construction, /data-construction-pending=\{order\.index\}/);
  assert.match(construction, /data-construction-pending-type=\{order\.type\}/);
  assert.match(construction, /describePendingOrder\(order, orderContext\)/);
  assert.match(construction, /data-construction-withdraw=\{order\.index\}/);
  // Project rows read `kind` and show a clear label line; the progress target
  // comes from the projection with a recipe × capacity fallback.
  assert.match(construction, /const kind = projectKindOf\(project\);/);
  assert.match(construction, /const kindLabel = describeProjectKind\(project\);/);
  assert.match(construction, /const kindPill = kind === "expand" \? "Expand" : kind === "retool" \? "Retool" : "Build";/);
  assert.match(construction, /data-construction-project-kind=\{kind\}[\s\S]{0,220}<span data-no-translate>\{kindLabel\}<\/span>/);
  assert.match(construction, /const targetICDays = Math\.max\(0, Number\(projectedTargetICDays \?\? project\.targetICDays\) \|\| 0\);/);
  assert.match(construction, /const projectTargetDays = projectTargetICDays\(project, buildable\);/);
  assert.match(construction, /projectedTargetICDays=\{projectTargetDays\}/);
  // Expand/retool section: owned-site picker, action, expand capacity, retool
  // type/target capacity/optional label, IC/day, live cost/reserve/owner/ETA,
  // empty-site explanation and submit.
  assert.match(construction, /data-construction-change-form=""/);
  assert.match(construction, /data-construction-change-empty=""/);
  assert.match(construction, /data-construction-change-site=""/);
  assert.match(construction, /data-construction-change-site-info=""/);
  assert.match(construction, /<label htmlFor="construction-change-site" style=\{fieldLabelStyle\}>Existing site<\/label>/);
  assert.match(construction, /<label htmlFor="construction-change-action" style=\{fieldLabelStyle\}>What to do<\/label>/);
  assert.match(construction, /<label htmlFor="construction-change-capacity" style=\{fieldLabelStyle\}>Capacity to add<\/label>/);
  assert.match(construction, /data-construction-change-capacity=""/);
  assert.match(construction, /<label htmlFor="construction-change-type" style=\{fieldLabelStyle\}>New site type<\/label>/);
  assert.match(construction, /data-construction-change-type=""/);
  assert.match(construction, /<label htmlFor="construction-change-target-capacity" style=\{fieldLabelStyle\}>Target capacity<\/label>/);
  assert.match(construction, /data-construction-change-target-capacity=""/);
  assert.match(construction, /<label htmlFor="construction-change-label" style=\{fieldLabelStyle\}>Label \(optional\)<\/label>/);
  assert.match(construction, /data-construction-change-label=""/);
  assert.match(construction, /<label htmlFor="construction-change-ic" style=\{fieldLabelStyle\}>IC\/day to allocate<\/label>/);
  assert.match(construction, /data-construction-change-ic=""/);
  assert.match(construction, /data-construction-change-costs=""/);
  assert.match(construction, /data-construction-change-materials=""/);
  assert.match(construction, /data-construction-change-reserve=""/);
  assert.match(construction, /data-construction-change-owner-rule=\{changeOwnerRule\}/);
  assert.match(construction, /data-construction-change-eta=""/);
  assert.match(construction, /data-construction-change-submit=""/);
  assert.match(construction, /onSubmit=\{handleSiteChangeSubmit\}/);
  assert.match(construction, /const changeSubmitDisabled = busy \|\| !worldReady \|\| !country \|\| !modern \|\| !changeSite \|\| !changeParsed\.ok \|\| changeCoastalBlocked;/);
  assert.match(construction, /const changeControlsDisabled = busy \|\| eligibleSites\.length === 0;/);
  assert.match(construction, /const changeActionValue = changeAction === "demolish"\s+\? "demolish"\s+: changeAction === "retool" && retoolTypes\.length > 0\s+\? "retool"\s+: "expand";/);
  assert.match(construction, /const changeIsDemolish = changeActionValue === "demolish";/);
  assert.match(construction, /const retoolTypes = retoolTypeOptions\(changeSite, buildable\);/);
  assert.match(construction, /const changeEstimate = !changeIsDemolish && changeSite && changeRecipe && changeValidCapacity\s+\? estimateSiteChange\(\{/);
  assert.match(construction, /const changeCost = changeEstimate\?\.cost \?\? \{ capacity: 0, targetICDays: 0, materials: \[\], reserve: null, reservePerCapacity: null \};/);
  assert.match(construction, /const changeOwnerRule = changeIsRetool \? ownerRuleForRetool\(changeRecipe\) : ownerRuleForExpansion\(\);/);
  // Demolish action: third option, site info, clear warning, no cost/ETA/IC or
  // target-capacity controls, submit "Queue demolition".
  assert.match(construction, /<option value="demolish">Demolish<\/option>/);
  assert.match(construction, /data-construction-demolish-warning="" role="note"/);
  assert.match(construction, /\{!changeIsDemolish && \(/);
  assert.match(construction, /const changeSubmitLabel = changeIsDemolish \? "Queue demolition" : changeIsRetool \? "Queue retool" : "Queue expansion";/);
  assert.match(construction, /data-construction-occupied-note=""/);
  assert.match(construction, /occupiedSitesNote\(occupiedSites\.length\)/);
  // Retool to a coastal-only type: hint when selected, blocked when the site's
  // region is inland, and the submit check includes it.
  assert.match(construction, /const changeTypeCoastalOnly = changeIsRetool && changeType\?\.coastalOnly === true;/);
  assert.match(construction, /regionCoastalStatus\(\{ catalog: regionCatalog, regionId: changeSite\?\.region \|\| "" \}\)/);
  assert.match(construction, /const changeCoastalBlocked = changeTypeCoastalOnly && changeRegionCoast === "inland";/);
  assert.match(construction, /data-construction-change-coastal-hint=""/);
  assert.match(construction, /data-construction-change-coastal-blocked=""/);
  // Offshore build: coastal region choices, hint and block message.
  assert.match(construction, /const buildRegionChoices = selectedTypeCoastalOnly && usesRegionSelect \? coastalRegionOptions : regionOptions;/);
  assert.match(construction, /<option value="">No coastal regions owned<\/option>/);
  assert.match(construction, /data-construction-coastal-hint=""/);
  assert.match(construction, /data-construction-coastal-blocked=""/);
  assert.match(construction, /\{buildRegionChoices\.map\(\(option\) => \(/);
  assert.match(construction, /const siteChangeReason = useMemo\(\s*\(\) => siteChangeUnavailableReason\(\{ tokens, buildable, owner: ownerPolity, targetedTokenIds \}\),\s*\[tokens, buildable, ownerPolity, targetedTokenIds\],?\s*\);/);
  assert.match(construction, /const eligibleSites = useMemo\(\s*\(\) => eligibleExpansionSites\(\{ tokens, buildable, owner: ownerPolity, targetedTokenIds \}\),\s*\[tokens, buildable, ownerPolity, targetedTokenIds\],?\s*\);/);
  // Queued list count and rows use the construction-domain filtered list.
  assert.match(construction, /<Section title="Queued orders" meta=\{<span style=\{sectionMetaStyle\}>\{num\(pendingOrders\.length\)\}<\/span>\}>/);
  assert.match(construction, /This list shows construction orders only\. Production line and tax policy orders are in the Industry drawer\./);
  assert.match(construction, /const queuedOrders = pendingOrders\.filter\(\(order\) =>/);
});

test("the site picker searches by site, type or region and groups by region", () => {
  const sites = [
    { id: "emu-power-qld", label: "Cassowary Power", typeLabel: "Power Plant", region: "EMU-QLD", capacity: 2 },
    { id: "emu-welfare-tas", label: "Tasmanian Welfare", typeLabel: "Welfare Site", region: "EMU-TAS", capacity: 8 },
    { id: "emu-office-wa", label: "Swan River Office District", typeLabel: "Office / City", region: "EMU-WA", capacity: 70 },
    { id: "emu-power-wa", label: "Pilbara Power Grid", typeLabel: "Power Plant", region: "EMU-WA", capacity: 2 },
  ];
  const names = { "EMU-QLD": "Queensland", "EMU-TAS": "Tasmania", "EMU-WA": "Western Australia" };
  // Blank search keeps every site in order.
  assert.deepEqual(filterSitePickerSites(sites, "", names).map((site) => site.id), sites.map((site) => site.id));
  assert.deepEqual(filterSitePickerSites(sites, "   ", names).map((site) => site.id), sites.map((site) => site.id));
  // Region name, type label and every word matching (AND), case-insensitively.
  assert.deepEqual(filterSitePickerSites(sites, "queensland", names).map((site) => site.id), ["emu-power-qld"]);
  assert.deepEqual(filterSitePickerSites(sites, "power", names).map((site) => site.id), ["emu-power-qld", "emu-power-wa"]);
  assert.deepEqual(filterSitePickerSites(sites, "power queensland", names).map((site) => site.id), ["emu-power-qld"]);
  assert.deepEqual(filterSitePickerSites(sites, "WELFARE", names).map((site) => site.id), ["emu-welfare-tas"]);
  assert.deepEqual(filterSitePickerSites(sites, "EMU-WA", names).map((site) => site.id), ["emu-office-wa", "emu-power-wa"]);
  assert.deepEqual(filterSitePickerSites(sites, "zzz", names), []);
  // Groups sort by region name; sites keep their alphabetical order inside one.
  const groups = groupSitesByRegion(sites, names);
  assert.deepEqual(groups.map((group) => group.label), ["Queensland", "Tasmania", "Western Australia"]);
  assert.deepEqual(groups.map((group) => group.regionId), ["EMU-QLD", "EMU-TAS", "EMU-WA"]);
  assert.deepEqual(groups[2].sites.map((site) => site.id), ["emu-office-wa", "emu-power-wa"]);
  // A region-name function works too, and a site with no region stays in one group.
  assert.deepEqual(
    filterSitePickerSites(sites, "Western", (regionId) => names[regionId] || regionId).map((site) => site.id),
    ["emu-office-wa", "emu-power-wa"],
  );
  assert.deepEqual(groupSitesByRegion([{ id: "x", label: "Nowhere", region: "" }], names).map((group) => group.label), ["No region"]);
});

test("the existing-site picker is searchable and grouped, and the panel applies a map-card request", () => {
  // State and derived rows: the visible rows drive both the select and the
  // selected site; an empty match leaves nothing selected, so submit is off.
  assert.match(construction, /const \[changeSiteSearch, setChangeSiteSearch\] = useState\(""\);/);
  assert.match(construction, /const visibleSites = useMemo\(\s*\(\) => filterSitePickerSites\(eligibleSites, changeSiteSearch, regionNames\),\s*\[eligibleSites, changeSiteSearch, regionNames\],?\s*\);/);
  assert.match(construction, /const siteGroups = useMemo\(\s*\(\) => groupSitesByRegion\(visibleSites, regionNames\),\s*\[visibleSites, regionNames\],?\s*\);/);
  assert.match(construction, /const changeSite = visibleSites\.find\(\(site\) => site\.id === changeSiteId\) \|\| visibleSites\[0\] \|\| null;/);
  assert.match(construction, /const siteSearchEmpty = eligibleSites\.length > 0 && visibleSites\.length === 0;/);
  // Controls: a labelled search box, live count, grouped options and an empty state.
  assert.match(construction, /<label htmlFor="construction-change-site-search" style=\{fieldLabelStyle\}>Search sites<\/label>/);
  assert.match(construction, /data-construction-change-site-search=""/);
  assert.match(construction, /placeholder="Site, type or region"/);
  assert.match(construction, /onChange=\{\(event\) => handleSiteSearchChange\(event\.target\.value\)\}/);
  assert.match(construction, /const handleSiteSearchChange = \(value\) => \{\s*setChangeSiteSearch\(value\);\s*const nextVisible = filterSitePickerSites\(eligibleSites, value, regionNames\);\s*if \(nextVisible\.some\(\(site\) => site\.id === changeSiteId\)\) return;\s*setChangeSiteId\(nextVisible\[0\]\?\.id \|\| ""\);\s*setChangeCapacityDraft\(""\);\s*setChangeTypeDraft\(""\);\s*setChangeLabelDraft\(""\);/);
  assert.match(construction, /data-construction-change-site-count=""/);
  assert.match(construction, /Showing \$\{num\(visibleSites\.length\)\} of \$\{num\(eligibleSites\.length\)\} sites/);
  assert.match(construction, /<optgroup key=\{group\.regionId \|\| group\.label\} label=\{group\.label\} data-no-translate>/);
  assert.match(construction, /<option value="">No sites match your search<\/option>/);
  assert.match(construction, /data-construction-change-site-empty=""/);
  assert.match(construction, /No sites match your search\. Clear it to see every site\./);
  // The group label carries the region now, so each option no longer repeats it.
  assert.doesNotMatch(construction, /capacity \$\{num\(site\.capacity\)\} · \$\{regionNameOf\(site\.region\)\}/);
  // Both helpers are re-exported for tests and callers, and stay pure in the model.
  assert.match(construction, /filterSitePickerSites,/);
  assert.match(construction, /groupSitesByRegion,/);
  assert.match(model, /export const filterSitePickerSites = \(sites = \[\], query = "", regionNames = \{\}\) => \{/);
  assert.match(model, /export const groupSitesByRegion = \(sites = \[\], regionNames = \{\}\) => \{/);

  // A map card's request (constructionOpen.js) is applied once per nonce, and
  // scrolls to the Manage section (site) or the Start section (region).
  assert.match(construction, /const ConstructionPanel = \(\{ open, onClose, width, onResize, onResizeEnd, request \}\) => \{/);
  assert.match(construction, /const changeSectionRef = useRef\(null\);/);
  assert.match(construction, /const startSectionRef = useRef\(null\);/);
  assert.match(construction, /const appliedRequestRef = useRef\(0\);/);
  assert.match(construction, /const pendingScrollRef = useRef\(""\);/);
  assert.match(construction, /if \(!open \|\| !request \|\| !Number\.isFinite\(Number\(request\.nonce\)\) \|\| !request\.nonce\) return;/);
  assert.match(construction, /if \(appliedRequestRef\.current === nonce\) return;\s*appliedRequestRef\.current = nonce;/);
  assert.match(construction, /pendingScrollRef\.current = "change";\s*setChangeSiteSearch\(""\);\s*setChangeSiteId\(siteId\);/);
  assert.match(construction, /setChangeAction\(request\.action === "retool" \|\| request\.action === "demolish" \? request\.action : "expand"\);/);
  assert.match(construction, /pendingScrollRef\.current = "start";\s*setRegionDraft\(regionId\);/);
  assert.match(construction, /if \(target && typeof target\.scrollIntoView === "function"\) target\.scrollIntoView\(\{ block: "start" \}\);/);
  assert.match(construction, /const Section = \(\{ title, meta, children, sectionRef \}\) => \(/);
  assert.match(construction, /<Section title="Manage an existing site"[\s\S]{0,220}?sectionRef=\{changeSectionRef\}>/);
  assert.match(construction, /<Section title="Start a construction project"[\s\S]{0,220}?sectionRef=\{startSectionRef\}>/);
});

test("engine data is data-no-translate while fixed prose stays translatable; inputs are labelled", () => {
  const marks = construction.match(/data-no-translate/g) || [];
  assert.ok(marks.length >= 25, `expected dynamic values to be marked data-no-translate, found ${marks.length}`);
  // Dynamic labels/ids: project and type names, region names, description of
  // orders, bottleneck messages, engine error text, option labels, unit/country.
  for (const [pattern, what] of [
    [/data-no-translate style=\{\{[^}]*\}\}>\{name\}<\/span>/, "project name"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{project\.tokenTypeLabel\}<\/span>/, "project type label"],
    [/Region <strong data-no-translate style=\{inlineValueStyle\}>\{regionName\}<\/strong>/, "project region name"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{order\.message\}<\/span>|data-no-translate style=\{\{[^}]*\}\}>\{entry\.message\}<\/span>/, "bottleneck message"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{projection\.error\}<\/div>/, "engine error text"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{feedback\.detail\}<\/div>/, "queued-order description in feedback"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{describePendingOrder\(order, orderContext\)\}<\/span>/, "queued-order description"],
    [/<option key=\{option\.id\} value=\{option\.id\} data-no-translate>/, "region option labels"],
    [/<option key=\{type\.id\} value=\{type\.id\} data-no-translate>/, "site type option labels"],
    [/data-no-translate style=\{inlineValueStyle\}>\{country\}<\/strong>/, "country name"],
    [/data-no-translate style=\{inlineValueStyle\}>\{unitLabel\}<\/strong>/, "unit label"],
  ]) {
    assert.match(construction, pattern, `${what} should be inside data-no-translate`);
  }
  // Metrics and pool figures are wrapped by their own components.
  assert.match(construction, /data-no-translate\s+style=\{\{[\s\S]*?\}\}\s*>\{value\}<\/span>/);
  assert.match(construction, /data-no-translate style=\{\{ marginTop: "\.14rem"[\s\S]*?\}\}>\{value\}<\/div>/);
  // Expand/retool dynamic text: the kind line, the selected-site details, the
  // site/type option labels and the materials line.
  assert.match(construction, /<span data-no-translate>\{kindLabel\}<\/span>/);
  assert.match(construction, /Site <strong data-no-translate style=\{inlineValueStyle\}>\{changeSite\.label\}<\/strong>/);
  assert.match(construction, /Site type <strong data-no-translate style=\{inlineValueStyle\}>\{changeSite\.typeLabel\}<\/strong>/);
  assert.match(construction, /<option key=\{site\.id\} value=\{site\.id\} data-no-translate>/);
  assert.match(construction, /<option key=\{type\.id\} value=\{type\.id\} data-no-translate>/);
  assert.match(construction, /data-construction-change-materials=""[\s\S]{0,320}<span data-no-translate style=\{inlineValueStyle\}>\{changeCost\.materials\.map/);
  // Inputs have labels tied to their ids (form + per-project IC box).
  assert.match(construction, /<label htmlFor="construction-site-type" style=\{fieldLabelStyle\}>Site type<\/label>/);
  assert.match(construction, /<label htmlFor="construction-capacity" style=\{fieldLabelStyle\}>Capacity<\/label>/);
  assert.match(construction, /<label htmlFor="construction-label" style=\{fieldLabelStyle\}>Label \(optional\)<\/label>/);
  assert.match(construction, /<label htmlFor="construction-ic" style=\{fieldLabelStyle\}>IC\/day to allocate<\/label>/);
  assert.match(construction, /<label htmlFor=\{`construction-ic-\$\{project\.id\}`\} style=\{fieldLabelStyle\}>IC\/day for this project<\/label>/);
  assert.match(construction, /<label htmlFor="construction-change-site" style=\{fieldLabelStyle\}>Existing site<\/label>/);
  assert.match(construction, /<label htmlFor="construction-change-action" style=\{fieldLabelStyle\}>What to do<\/label>/);
  assert.match(construction, /<label htmlFor="construction-change-capacity" style=\{fieldLabelStyle\}>Capacity to add<\/label>/);
  assert.match(construction, /<label htmlFor="construction-change-type" style=\{fieldLabelStyle\}>New site type<\/label>/);
  assert.match(construction, /<label htmlFor="construction-change-target-capacity" style=\{fieldLabelStyle\}>Target capacity<\/label>/);
  assert.match(construction, /<label htmlFor="construction-change-label" style=\{fieldLabelStyle\}>Label \(optional\)<\/label>/);
  assert.match(construction, /<label htmlFor="construction-change-ic" style=\{fieldLabelStyle\}>IC\/day to allocate<\/label>/);
  // Buttons are real buttons; tap rows carry the shared touch-target class and
  // the base buttons are at least 40px tall.
  assert.match(construction, /className="oh-tap-row"/);
  assert.match(construction, /className="oh-tap"/);
  assert.match(construction, /minHeight: "40px"/);
  assert.doesNotMatch(construction, /<div[^>]*onClick=/);
});

test("the Construction drawer follows the right-drawer pattern and stays flat and neutral", () => {
  // Pinned top/bottom/right, slides in, shared slide, same z-order as the Ledger.
  assert.match(construction, /position: "fixed",\s+top: 0,\s+bottom: 0,\s+right: 0,\s+transform: open \? "translateX\(0\)" : "translateX\(100%\)",/);
  assert.match(construction, /zIndex: isMobile \? 10040 : 9997,/);
  assert.match(construction, /transition: `transform \$\{ADVISOR_SLIDE\}, box-shadow \$\{ADVISOR_SLIDE\}`,/);
  assert.match(construction, /\? \{ left: 0, paddingTop: SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingLeft: SAFE_LEFT, paddingRight: SAFE_RIGHT, boxSizing: "border-box" \}/);
  assert.match(construction, /width: `calc\(\$\{width \|\| CONSTRUCTION_PANEL_WIDTH\} \+ \$\{SAFE_RIGHT\}\)`/);
  assert.match(construction, /typeof onResize === "function" && !isMobile/);
  assert.match(construction, /onPointerDown=\{handleResizeStart\}/);
  assert.match(construction, /onResize\(window\.innerWidth - moveEvent\.clientX\)/);
  assert.match(construction, /const CONSTRUCTION_PANEL_WIDTH = "min\(24rem, calc\(100vw - 1rem\)\)";/);
  // Flat shared tokens, no gradient, no background image, no purple.
  assert.match(construction, /var\(--oh-grey-border/);
  assert.match(construction, /var\(--oh-grey-text/);
  assert.match(construction, /var\(--oh-grey-muted/);
  assert.match(construction, /var\(--oh-ui-overlay, rgba\(24, 24, 27, 0\.95\)\)/);
  assert.match(construction, /var\(--oh-ui-overlay-card/);
  for (const source of [construction, model]) {
    assert.doesNotMatch(source, /(?:linear|radial|conic)-gradient\s*\(|create(?:Linear|Radial|Conic)Gradient|backgroundImage/i);
    assert.doesNotMatch(source, /purple/i);
    assert.doesNotMatch(source, /#(?:7c3aed|8b5cf6|a78bfa|c4b5fd|ddd6fe|ede9fe|e9d5ff|f3f0ff)\b/i);
    assert.doesNotMatch(source, /rgba?\(\s*(?:109\s*,\s*66\s*,\s*217|124\s*,\s*58\s*,\s*237|139\s*,\s*92\s*,\s*246|154\s*,\s*127\s*,\s*255|167\s*,\s*139\s*,\s*250|196\s*,\s*181\s*,\s*253|237\s*,\s*233\s*,\s*254)/i);
  }
  // Flat bars: one grey track, one solid fill whose width is a percentage.
  assert.match(construction, /const Bar = \(\{ value, tone = "good" \}\) => \{/);
  assert.match(construction, /backgroundColor: "rgba\(255,255,255,\.08\)", borderRadius: "999px", height: "5px", overflow: "hidden"/);
  assert.match(construction, /width: `\$\{pct\}%`/);
  // Phone layout: form fields stack, the pool grid auto-fits, no fixed wide min-widths.
  assert.match(construction, /gridTemplateColumns: "repeat\(auto-fit, minmax\(7rem, 1fr\)\)"/);
  assert.doesNotMatch(construction, /minWidth: "(?:1[0-9]|[2-9][0-9])rem"/);
  assert.match(construction, /display: "flex", flexDirection: "column"/);
  // Numbers line up.
  const tabular = construction.match(/fontVariantNumeric: "tabular-nums"/g) || [];
  assert.ok(tabular.length >= 8, `expected tabular numbers across the panel, found ${tabular.length}`);
});

// ---------------------------------------------------------------------------
// main.jsx wiring: lazy panel, HUD button, exclusivity, back-to-close, logging.

test("main.jsx wires the Construction button above the Ledger, lazily and exclusively", () => {
  // Lazy: the panel's chunk is only fetched once the latch is set.
  assert.match(main, /const LazyConstructionPanel = lazy\(\(\) =>\s*import\("\.\/construction\.jsx"\)\.then\(\(module\) => \(\{ default: module\.ConstructionPanel \}\)\),?\s*\);/);
  assert.match(main, /const \[isConstructionOpen, setIsConstructionOpen\] = useState\(false\);/);
  assert.match(main, /const \[shouldLoadConstruction, setShouldLoadConstruction\] = useState\(false\);/);
  assert.match(main, /useEffect\(\(\) => \{\s*if \(isConstructionOpen\) setShouldLoadConstruction\(true\);\s*\}, \[isConstructionOpen\]\);/);
  assert.match(main, /<Suspense fallback=\{null\}>\s*\{shouldLoadConstruction && \(\s*<LazyConstructionPanel\s+open=\{isConstructionOpen\}\s+onClose=\{\(\) => setIsConstructionOpen\(false\)\}\s+width=\{advisorCssWidth\}\s+onResize=\{handleAdvisorResize\}\s+onResizeEnd=\{handleAdvisorResizeEnd\}\s+request=\{constructionRequest\}\s*\/>\s*\)\}\s*<\/Suspense>/);
  // A map card's site/region shortcut (constructionOpen.js) is held in state
  // and handed to the drawer; opening it closes the other right-hand drawers.
  assert.match(main, /const \[constructionRequest, setConstructionRequest\] = useState\(null\);/);
  assert.match(main, /import \{ onConstructionRequest \} from "\.\/constructionOpen\.js";/);
  assert.match(main, /useEffect\(\(\) => onConstructionRequest\(\(request\) => \{\s*setConstructionRequest\(request\);\s*setShouldLoadConstruction\(true\);\s*setIsWarRoomOpen\(false\);\s*setIsCountryOpen\(false\);\s*setIsAdvisorOpen\(false\);\s*setIsLedgerOpen\(false\);\s*setIsIndustryOpen\(false\);\s*setIsConstructionOpen\(true\);\s*\}\)\, \[\]\);/);

  // The HUD button mirrors the Ledger's: baseStyle + dockStyle, glass tokens,
  // themed, pressed state, beside the open drawer, above the Ledger's button
  // (16rem desktop; 10.6rem on a phone, above the Ledger's 7.1rem).
  assert.match(main, /const ConstructionButton = \(\{ isConstructionOpen, isMobile, dockStyle, onToggle \}\) => \(/);
  assert.match(main, /title="Construction"[\s\S]{0,90}aria-label="Construction"[\s\S]{0,90}aria-pressed=\{isConstructionOpen\}[\s\S]{0,90}data-oh-theme-hud=""/);
  assert.match(main, /bottom: `calc\(\$\{isMobile \? "10\.6rem" : "16rem"\} \+ \$\{SAFE_BOTTOM\}\)`,/);
  assert.match(main, /background: isConstructionOpen\s+\? "var\(--oh-ui-glass-active, rgba\(255,255,255,0\.085\)\)"\s+: "var\(--oh-ui-glass-pill, rgba\(35,35,39,0\.53\)\)",/);
  assert.match(main, /borderColor: isConstructionOpen \? "var\(--oh-ui-glass-active-line, var\(--oh-hud-border\)\)" : "var\(--oh-hud-border\)",/);
  assert.match(main, /const ConstructionDockIcon = \(\) => \(/);
  assert.match(main, /<ConstructionDockIcon \/>/);
  assert.match(main, /data-oh-construction-button=""/);

  // Mounted inside the game-entered HUD, after the Ledger button; the lazy
  // panel is not in the HUD (the war room hides the HUD, the panel is outside).
  const hudFrom = main.indexOf('<div data-oh-hud="" style={hudStyle}>');
  assert.notEqual(hudFrom, -1);
  const hud = main.slice(hudFrom, main.indexOf("\n      </div>", hudFrom));
  const gate = hud.indexOf("{gameEntered && (");
  assert.notEqual(gate, -1);
  assert.ok(hud.indexOf("<ConstructionButton") > gate, "the Construction button is mounted before a game is opened");
  assert.ok(hud.indexOf("<ConstructionButton") > hud.indexOf("<LedgerButton"), "the Construction button sits beside the Ledger button");
  assert.ok(!hud.includes("LazyConstructionPanel"), "the lazy panel is not inside the HUD");
  assert.match(hud, /<ConstructionButton\s+isConstructionOpen=\{isConstructionOpen\}\s+isMobile=\{isMobile\}\s+dockStyle=\{advisorDockStyle\}/);

  // Opening Construction closes the other right-hand drawers, and they close it.
  // (The Industry drawer joined the exclusive set; its own setIsIndustryOpen
  // calls may sit between the Construction ones without changing this contract.)
  assert.match(main, /<ConstructionButton\s+isConstructionOpen=\{isConstructionOpen\}\s+isMobile=\{isMobile\}\s+dockStyle=\{advisorDockStyle\}\s+onToggle=\{\(\) => \{[\s\S]{0,700}?setIsWarRoomOpen\(false\);[\s\S]{0,200}?setIsCountryOpen\(false\);[\s\S]{0,200}?setIsAdvisorOpen\(false\);[\s\S]{0,200}?setIsLedgerOpen\(false\);[\s\S]{0,200}?setIsConstructionOpen\(\(open\) => !open\);\s*\}\}\s*\/>/);
  assert.match(main, /<LedgerButton[\s\S]{0,900}?setIsConstructionOpen\(false\);[\s\S]{0,160}?setIsLedgerOpen\(\(open\) => !open\);/);
  assert.match(main, /<AdvisorButton[\s\S]{0,900}?setIsConstructionOpen\(false\);[\s\S]{0,160}?setIsAdvisorOpen\(\(open\) => !open\);/);
  assert.match(main, /const openAdvisor = useCallback\(\(seedPrompt\) => \{[\s\S]{0,700}?setIsConstructionOpen\(false\);[\s\S]{0,160}?setIsAdvisorOpen\(true\);/);
  assert.match(main, /const toggleCountry = \(\) => \{[\s\S]{0,700}?setIsConstructionOpen\(false\);[\s\S]{0,240}?setIsCountryOpen\(\(open\) => !open\);/);
  assert.match(main, /const toggleWarRoom = \(\) => \{[\s\S]{0,700}?setIsWarRoomOpen\(\(open\) => !open\);[\s\S]{0,180}?setIsLedgerOpen\(false\);[\s\S]{0,180}?setIsConstructionOpen\(false\);/);
  const rightDrawerLine = main.match(/const rightDrawerOpen = [^;]+;/)?.[0] || "";
  for (const flag of ["isAdvisorOpen", "isCountryOpen", "isLedgerOpen", "isConstructionOpen", "isWarRoomOpen"]) {
    assert.ok(rightDrawerLine.includes(flag), `rightDrawerOpen includes ${flag}`);
  }
  assert.match(main, /useBackToClose\(isConstructionOpen, \(\) => setIsConstructionOpen\(false\)\);/);
  // The phone's bottom-panel effect and a map card's Stats button put it away too.
  const phone = main.slice(main.indexOf("if (!isMobile || !activeBottomPanel) return undefined;"), main.indexOf("const onCardOpened"));
  assert.ok(phone.includes("setIsConstructionOpen(false);"), "an opened bottom panel closes Construction on a phone");
  const stats = main.slice(main.indexOf("const openCountryStats = (event) => {"), main.indexOf('window.addEventListener(OPEN_COUNTRY_STATS_EVENT'));
  assert.ok(stats.includes("setIsConstructionOpen(false);"), "opening a country's Stats closes Construction");
  // The open-panel debug log knows about it.
  assert.match(main, /isConstructionOpen && "construction",/);
  assert.match(main, /\[activeBottomPanel,[^\]]*isConstructionOpen[^\]]*\]/);
});

// ---------------------------------------------------------------------------
// Ledger label, notice and English catalog.

test("the Ledger knows the construction shortage code without changing its layout", () => {
  assert.match(ledger, /construction_shortage: "Construction material limit",/);
  assert.ok(catalogSet.has("Construction material limit"));
  // The Ledger stays read-only: the only construction addition is the label.
  assert.doesNotMatch(ledger, /construction\.jsx|constructionModel|orderConstruction|setConstructionAllocation|cancelConstruction/);
  // The Construction panel's own label map carries the same code.
  assert.match(construction, /construction_shortage: "Construction material limit",/);
});

test("the Construction notice sits near the top and tells players what changed", () => {
  const notice = NOTICE_UPDATES.find((update) => update.id === "2026-12-construction-orders");
  assert.ok(notice, "the notice entry exists");
  const noticeIndex = NOTICE_UPDATES.findIndex((update) => update.id === "2026-12-construction-orders");
  assert.ok(noticeIndex >= 0 && noticeIndex <= 11, "it sits at or near the top of the notice list");
  for (const aboveId of NOTICE_UPDATES.slice(0, noticeIndex).map((update) => update.id)) {
    assert.ok(
      ["2026-12-windows-desktop", "2026-12-ai-command", "2026-12-captures-and-control", "2026-12-operations-and-supply", "2026-12-fronts-off-and-fleets", "2026-12-cassowary-rebels", "2026-12-map-orders-and-countries", "2026-12-country-economy-ledger", "2026-12-map-site-actions", "2026-12-war-economy", "2026-12-industry-orders"].includes(aboveId),
      "only the newer Cassowary Rebels, map-orders-and-countries, country-economy-ledger, map-site-actions, war-economy and Industry update notices may sit above the Construction one",
    );
  }
  assert.equal(notice.kind, "minor");
  assert.equal(notice.date, "2026-12-30");
  assert.equal(notice.channel, "beta");
  assert.equal(notice.banners.length, 1);
  const [banner] = notice.banners;
  assert.equal(banner.title, "Build sites from your factories");
  assert.ok(Array.isArray(banner.items));
  assert.ok(banner.items.length >= 4 && banner.items.length <= 6, "the notice carries 4 to 6 player lines");
  const text = [banner.title, ...banner.items].join("\n");
  // What is true: factories build sites from IC-days, materials and workers with
  // no upfront money; a Construction panel orders/allocates/pauses/cancels;
  // construction shares factory capacity with production lines; offices draw
  // electricity where the scenario says so; the panel shows costs and time; the
  // orders apply on the next tick.
  assert.match(text, /built by your factories/i);
  assert.match(text, /IC-days, materials and workers/i);
  assert.match(text, /no money is paid up front/i);
  assert.match(text, /Construction button beside the Ledger/i);
  assert.match(text, /set each project's IC\/day, pause or resume it, and cancel it/i);
  assert.match(text, /shares factory capacity with your production lines/i);
  assert.match(text, /offices use electricity/i);
  assert.match(text, /power shortages now reduce a city's output/i);
  assert.match(text, /costs in IC-days and materials/i);
  assert.match(text, /rough time to finish/i);
  assert.match(text, /orders take effect on the next tick/i);
  // No internal names, ids, file names or claims of editing.
  assert.doesNotMatch(text, /economyDefinition|economyOf|projectLedger|construction\.jsx|gameState|world\.economy|pendingOrders|orderConstruction|src\/|\.jsx|2026-12-construction-orders/i);
  for (const line of [banner.title, ...banner.items]) assert.ok(catalogSet.has(line), `catalog-en.json is missing the notice line: ${line}`);
});

test("the war economy notice sits at the top and tells players what changed", () => {
  const notice = NOTICE_UPDATES.find((update) => update.id === "2026-12-war-economy");
  assert.ok(notice, "the notice entry exists");
  assert.deepEqual(
    NOTICE_UPDATES.slice(0, NOTICE_UPDATES.indexOf(notice)).map((update) => update.id),
    ["2026-12-windows-desktop", "2026-12-ai-command", "2026-12-captures-and-control", "2026-12-operations-and-supply", "2026-12-fronts-off-and-fleets", "2026-12-cassowary-rebels", "2026-12-map-orders-and-countries", "2026-12-country-economy-ledger", "2026-12-map-site-actions"],
    "only the newer captures-and-control, fronts-off-and-fleets, Cassowary Rebels, map-orders-and-countries, country-economy-ledger and map-site-actions notices sit above it",
  );
  assert.equal(notice.kind, "minor", "a minor update gets a plain card, not a major themed banner");
  assert.equal(notice.date, "2026-12-30");
  assert.equal(notice.channel, "beta");
  assert.equal(notice.banners.length, 1);
  const [banner] = notice.banners;
  assert.equal(banner.title, "Rigs, raids and real geography");
  assert.equal(Object.hasOwn(banner, "theme"), false, "no themed banner for a minor update");
  assert.equal(Object.hasOwn(banner, "sections"), false, "a minor card has plain lines, not major sections");
  assert.ok(Array.isArray(banner.items));
  assert.ok(banner.items.length >= 3 && banner.items.length <= 6, "a minor notice carries 3 to 6 player lines");
  const text = [banner.title, ...banner.items].join("\n");
  // What is true: the real Australia / New Zealand / Kaguland map, onshore and
  // offshore oil rigs feeding the Oil / Gas stockpile, demolition with no
  // refund, occupied buildings going idle, capture with the region, and
  // destruction by capture or combat.
  assert.match(text, /Emutopia is now Australia/i);
  assert.match(text, /Kiwiland is New Zealand/i);
  assert.match(text, /Kaguland/i);
  assert.match(text, /real geography/i);
  assert.match(text, /onshore and offshore oil rigs/i);
  assert.match(text, /Oil \/ Gas stockpile/i);
  assert.match(text, /offshore rigs need a coastal region/i);
  assert.match(text, /demolished from the Construction panel/i);
  assert.match(text, /removed on the next tick/i);
  assert.match(text, /nothing is refunded/i);
  assert.match(text, /under enemy occupation stops working/i);
  assert.match(text, /site card shows who occupies it/i);
  assert.match(text, /captured along with the region/i);
  assert.match(text, /owner changes in the Ledger/i);
  assert.match(text, /destroyed when they are captured or hit in combat/i);
  assert.match(text, /disappear from your Ledger and the map/i);
  // No internal names, ids, file names or claims of editing.
  assert.doesNotMatch(text, /economyDefinition|economyOf|projectLedger|construction\.jsx|gameState|world\.economy|pendingOrders|orderDemolition|onshore_rig|offshore_rig|coastalOnly|occupiedBy|src\/|\.jsx|2026-12-war-economy/i);
  for (const line of [banner.title, ...banner.items]) assert.ok(catalogSet.has(line), `catalog-en.json is missing the notice line: ${line}`);
});

test("every Construction string is in the sorted English catalog, none collides with the institution screens, and nothing was pruned", () => {
  assert.ok(catalog.length >= 15542, "the full catalog is still here (existing entries were not pruned)");
  assert.deepEqual(catalog, [...catalog].sort(), "catalog-en.json stays sorted");
  assert.equal(new Set(catalog).size, catalog.length, "no duplicates");
  // Extract exactly the strings the app's own extractor reads from the files
  // this change touched.
  const extracted = [];
  for (const [source, file, jsx, catchAll] of [
    [construction, "construction.jsx", true, true],
    [model, "constructionModel.js", false, false],
    [notes, "notes.js", false, false],
    [main, "main.jsx", true, true],
    [ledger, "ledger.jsx", true, true],
  ]) {
    const result = extractFromSource(source, file, { jsx, catchAll, messages: jsx });
    assert.equal(result.error, undefined, `${file} parses for the extractor`);
    for (const [text] of [...result.exact, ...result.patterns]) {
      const entry = catalogText(text);
      if (entry) extracted.push(entry);
    }
  }
  const missing = [...new Set(extracted)].filter((entry) => !catalogSet.has(entry));
  assert.deepEqual(missing, [], "every Construction, notice, HUD and Ledger string is in the catalog");
  // The catalog collision rule: any catalog entry that is a substring of the
  // institution screens is required in every shipped language pack, so none of
  // the strings this change adds may be one of them. The new strings are the
  // Construction panel/model strings, the six notice lines, the HUD label and
  // the Ledger's new bottleneck label.
  const notice = NOTICE_UPDATES.find((update) => update.id === "2026-12-construction-orders");
  const newStrings = new Set([notice.banners[0].title, ...notice.banners[0].items, "Construction", "Close construction", "Construction material limit"]);
  for (const [source, file, jsx, catchAll] of [
    [construction, "construction.jsx", true, true],
    [model, "constructionModel.js", false, false],
  ]) {
    const result = extractFromSource(source, file, { jsx, catchAll, messages: jsx });
    for (const [text] of [...result.exact, ...result.patterns]) {
      const entry = catalogText(text);
      if (entry) newStrings.add(entry);
    }
  }
  assert.ok(newStrings.size >= 90, `expected the Construction additions to be a broad set of new strings, found ${newStrings.size}`);
  for (const entry of newStrings) assert.ok(catalogSet.has(entry), `catalog-en.json is missing: ${entry}`);
  // A handful of labels the panel reuses were already in the catalog and in
  // every shipped language pack before this change ("Active", "Cancel",
  // "Country", "Region", "Update", "Withdraw"): they are not new strings.
  const REUSED_OLD_LABELS = new Set(["Active", "Cancel", "Country", "Region", "Update", "Withdraw"]);
  const collisions = [...newStrings].filter((entry) => !REUSED_OLD_LABELS.has(entry) && institutionSource.includes(entry));
  assert.deepEqual(collisions, [], "new Construction/notice/HUD strings must not collide with the institution UI");
});
