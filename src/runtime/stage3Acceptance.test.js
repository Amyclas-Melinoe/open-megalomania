/*! Open Megalomania — fork: independent Stage 3 acceptance matrix, 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/stage3Acceptance.test.js
//
// Independent QA acceptance matrix for Stage 3 (captures, key settlements,
// region control, control rights, supply and allied access). This file does
// not import or copy the lead's or any teammate's tests: it builds its own
// Tiny-like and Emutopia-like worlds (key settlements, markers, economy tokens
// and population) and drives the public APIs:
//   - applyUnitCaptureOrder / unitMapCaptureBlockReason / applyUnitMoveOrder /
//     applyUnitHoldOrder  (src/runtime/unitMapOrders.js)
//   - resolveOperationalTurn (src/runtime/operationalTurn.js)
//   - capturableSites / findCapturableSite / applyCaptureControl /
//     recomputeRegionControl / regionControlMap / syncOperationalControlFromRegionOwnership
//   - normalizeWorldState / pruneSatisfiedUnitOrders (src/runtime/gameState.js)
//   - controlledSources / advanceSupply / ensureSupplyState (src/runtime/supply.js)
//   - grant/revoke/active/grantedSupplyFor/logisticsAccessSummary (logisticsAccess.js)
//   - reconcileControlRights / reconcileControlRightsForTurn / modern ledger tick
//     (src/engine/economy/controlRights.js, src/Game/AI/economyTurn.js, integrate.js)

import test from "node:test";
import assert from "node:assert/strict";

import {
  CAPTURE_CONSTANTS,
  CAPTURE_EVENT_CODES,
  normalizeSiteCaptures,
  captureJobId,
  captureTargetsInZoc,
  garrisonAtSite,
  deniersAtSite,
  battlefieldsCovering,
  siteInBattlefield,
  cancelIneffectiveCaptureJobs,
  stepSiteCaptures,
} from "./siteCapture.js";
import {
  capturableSites,
  findCapturableSite,
  applyCaptureControl,
  recomputeRegionControl,
  regionControlMap,
  regionControlOf,
  keySettlementList,
  keySettlementById,
  normalizeKeySettlements,
  markerKeyBinding,
  tokenKeyBinding,
  syncRegionKeysToController,
  syncRegionKeysSovereignty,
  areFriendlyOwners,
  warBetweenOwners,
} from "./regionControl.js";
import {
  applyUnitCaptureOrder,
  applyUnitMoveOrder,
  applyUnitHoldOrder,
  unitMapCaptureBlockReason,
  areFriendly,
  warBetween,
  UNIT_MAP_ORDER_MESSAGES,
} from "./unitMapOrders.js";
import { resolveOperationalTurn } from "./operationalTurn.js";
import { controlledSources, advanceSupply, ensureSupplyState } from "./supply.js";
import {
  grantLogisticsAccess,
  revokeLogisticsAccess,
  activeLogisticsGrants,
  grantedSupplyFor,
  logisticsAccessSummary,
  normalizeLogisticsAccess,
  friendlyPolitiesFor,
  hasAccess,
  LOGISTICS_ACCESS_MESSAGES,
} from "./logisticsAccess.js";
import { normalizeWorldState, normalizePendingUnitOrders, pruneSatisfiedUnitOrders } from "./gameState.js";
import { reconcileControlRights, normalizeControlRights, controlRightsSummary } from "../engine/economy/controlRights.js";
import { reconcileControlRightsForTurn } from "../Game/AI/economyTurn.js";
import { advanceWorldLedger } from "../engine/economy/integrate.js";
import { projectLedger } from "../engine/economy/summary.js";
import { buildMapFacts } from "../engine/map/mapFacts.js";
import { normalizeEconomyDefinition } from "../engine/economy/definitions.js";
import { createEconomyState } from "../engine/economy/state.js";

const clone = (value) => JSON.parse(JSON.stringify(value));
const DAY = 1;
const round2 = (value) => Math.round(Number(value) * 100) / 100;

// ===========================================================================
// Fixtures
// ===========================================================================
// Freeform sheet at 10 km per coordinate unit (same scale family as the Tiny
// Planet test range), so a 40 km infantry ZoC is 4 units and a 60 km armour ZoC
// is 6 units. Both worlds below are built from scratch here.

const PROJ = { type: "freeform", aspect: 2, laidOut: true, scale: { from: [0, 0], to: [1, 0], km: 10 } };

const square = (x0, y0, x1, y1) => ({
  type: "Polygon",
  coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]],
});
const regionFeature = (id, name, owner, x0, y0, x1, y1) => ({
  type: "Feature",
  properties: { id, owner, gid0: "", name, typeId: "land" },
  geometry: square(x0, y0, x1, y1),
});

// ---- Tiny-like world: Redland vs Blueland, 4 keys, 2 non-key ports ---------
//   RED-W  (0..10, 0..10)  Redport (3,3), Redport Harbour (7,3)
//   RED-E  (10..20, 0..10) Redford (17,3)
//   BLU-W  (0..10, 10..20) Bluehaven (3,15), Bluehaven Harbour (7,15)
//   BLU-E  (10..20, 10..20) Bluestone (17,17)
const REDPORT = { lng: 3, lat: 3 };
const BLUEHAVEN = { lng: 3, lat: 15 };
const BLUEHAVEN_HARBOUR = { lng: 7, lat: 15 };

const TINY_WAR = Object.freeze({
  id: "war-redland-blueland",
  title: "Redlandâ€“Blueland War",
  status: "active",
  sideA: ["Redland"],
  sideB: ["Blueland"],
  startedDate: "2026-01-01",
});

const tinyKeys = () => ({
  "RED-W": [{ id: "key-redport", name: "Redport", regionId: "RED-W", kind: "city", city: "Redport", lng: 3, lat: 3, population: 540000, administrative: true, ownerCode: "Redland" }],
  "RED-E": [{ id: "key-redford", name: "Redford", regionId: "RED-E", kind: "city", city: "Redford", lng: 17, lat: 3, population: 310000, administrative: false, ownerCode: "Redland" }],
  "BLU-W": [{ id: "key-bluehaven", name: "Bluehaven", regionId: "BLU-W", kind: "city", city: "Bluehaven", lng: 3, lat: 15, population: 470000, administrative: true, ownerCode: "Blueland" }],
  "BLU-E": [{ id: "key-bluestone", name: "Bluestone", regionId: "BLU-E", kind: "city", city: "Bluestone", lng: 17, lat: 17, population: 280000, administrative: false, ownerCode: "Blueland" }],
});

const tinyMarkers = () => ([
  { id: "redport-harbour", name: "Redport Harbour", kind: "port", ownerCode: "Redland", regionId: "RED-W", lng: 7, lat: 3, status: "active" },
  { id: "bluehaven-harbour", name: "Bluehaven Harbour", kind: "port", ownerCode: "Blueland", regionId: "BLU-W", lng: 7, lat: 15, status: "active" },
]);

const TINY_SUPPLY_RULES = Object.freeze({
  version: 1,
  flatCityYield: 120,
  startingStockMultiplier: 3,
  startingStockOverrides: { Redland: 720, Blueland: 720 },
  startingManpowerOverrides: { Redland: 8500, Blueland: 7500 },
});

const tinyWorld = ({ units = [], wars = [], keySettlements, markers, supplyRules, ...rest } = {}) => ({
  projection: PROJ,
  ownerCodes: ["Redland", "Blueland"],
  regionOwnershipOverrides: { "RED-W": "Redland", "RED-E": "Redland", "BLU-W": "Blueland", "BLU-E": "Blueland" },
  keySettlements: keySettlements ?? tinyKeys(),
  markers: markers ?? tinyMarkers(),
  supplyRules: supplyRules ?? clone(TINY_SUPPLY_RULES),
  wars,
  units,
  pendingUnitOrders: [],
  engagements: [],
  warOpenings: [],
  ...rest,
});

const unit = (id, owner, lng, lat, over = {}) => ({
  id,
  name: id,
  type: "infantry",
  maneuverClass: "infantry",
  echelon: "battalion",
  ownerCode: owner,
  strength: 100,
  readiness: 100,
  lng,
  lat,
  status: "idle",
  posture: "",
  ...over,
});

const tinyRedUnit = (id = "red-1", over = {}) => unit(id, "Redland", 3, 12.5, over); // 25 km south of Bluehaven

const resolve = (world, elapsedDays, over = {}) => resolveOperationalTurn(world, {
  elapsedDays,
  fromDate: "2026-01-05",
  toDate: "2026-01-07",
  date: "2026-01-07",
  round: 3,
  seed: "stage3-acceptance",
  ...over,
});

const captureOrder = (world, over = {}) => applyUnitCaptureOrder(world, {
  unitId: "red-1",
  targetId: "key-bluehaven",
  player: "Redland",
  gameDate: "2026-01-05",
  round: 2,
  ...over,
});

const siteOf = (world, targetId) => findCapturableSite(world, targetId);
const keyOf = (world, id) => keySettlementById(world, id);
const unitOf = (world, id) => world.units.find((entry) => entry.id === id);
const eventCodes = (out) => out.events.map((entry) => entry.code || "");
const hasCode = (out, code) => eventCodes(out).includes(code);
const titleOf = (out, code) => out.events.find((entry) => entry.code === code)?.title || "";

// ---- Emutopia-like world: 5 regions / 7 keys, economy tokens + population ---
//   EMU-NSW (0..20, 0..20)   key-canberra (4,4, admin), key-sydney (16,16)
//   EMU-NT  (20..40, 0..20)  key-darwin (30,10, admin)
//   KIW-WB  (0..20, 20..40)  key-hamilton (4,24, admin), key-tauranga (16,36)
//   KIW-LN  (20..40, 20..40) key-wellington (30,30, admin)
//   KAG-N   (40..60, 0..20)  key-driftwood (50,10, admin)
const EMU_REGIONS = () => ({
  type: "FeatureCollection",
  features: [
    regionFeature("EMU-NSW", "New South Wales", "Emutopia", 0, 0, 20, 20),
    regionFeature("EMU-NT", "Northern Territory", "Emutopia", 20, 0, 40, 20),
    regionFeature("KIW-WB", "Waikato", "Kiwiland", 0, 20, 20, 40),
    regionFeature("KIW-LN", "Wellington", "Kiwiland", 20, 20, 40, 40),
    regionFeature("KAG-N", "Kaguland North", "Kaguland", 40, 0, 60, 20),
  ],
});

const EMU_BASE_WORLD = () => ({
  projection: PROJ,
  regionTypes: [{ id: "land", name: "Land", water: false }],
  regionOwnershipOverrides: {},
  markers: [],
  builtInMap: "qa-emutopia-shaped-freeform",
});

const EMU_FACTS = buildMapFacts({ regions: EMU_REGIONS(), world: EMU_BASE_WORLD() });

const emuKeys = () => ({
  "EMU-NSW": [
    { id: "key-canberra", name: "Canberra", regionId: "EMU-NSW", kind: "city", city: "Canberra", lng: 4, lat: 4, population: 100000, administrative: true, ownerCode: "Emutopia" },
    { id: "key-sydney", name: "Sydney", regionId: "EMU-NSW", kind: "city", city: "Sydney", lng: 16, lat: 16, population: 250000, administrative: false, ownerCode: "Emutopia" },
  ],
  "EMU-NT": [{ id: "key-darwin", name: "Darwin", regionId: "EMU-NT", kind: "city", city: "Darwin", lng: 30, lat: 10, population: 150000, administrative: true, ownerCode: "Emutopia" }],
  "KIW-WB": [
    { id: "key-hamilton", name: "Hamilton", regionId: "KIW-WB", kind: "city", city: "Hamilton", lng: 4, lat: 24, population: 150000, administrative: true, ownerCode: "Kiwiland" },
    { id: "key-tauranga", name: "Tauranga", regionId: "KIW-WB", kind: "city", city: "Tauranga", lng: 16, lat: 36, population: 50000, administrative: false, ownerCode: "Kiwiland" },
  ],
  "KIW-LN": [{ id: "key-wellington", name: "Wellington", regionId: "KIW-LN", kind: "city", city: "Wellington", lng: 30, lat: 30, population: 200000, administrative: true, ownerCode: "Kiwiland" }],
  "KAG-N": [{ id: "key-driftwood", name: "Driftwood Landing", regionId: "KAG-N", kind: "city", city: "Driftwood Landing", lng: 50, lat: 10, population: 50000, administrative: true, ownerCode: "Kaguland" }],
});

const EMU_SITE_SPEC = [
  ["marker-office-canberra", "Canberra Office", "office district", "Emutopia", "EMU-NSW", 4, 4.4, "tok-canberra-office", "office"],
  ["marker-office-sydney", "Sydney Office", "office district", "Emutopia", "EMU-NSW", 16, 16.4, "tok-sydney-office", "office"],
  ["marker-plant-sydney", "Sydney Plant", "factory", "Emutopia", "EMU-NSW", 15.5, 16.6, "tok-sydney-plant", "factory"],
  ["marker-power-sydney", "Sydney Power", "power plant", "Emutopia", "EMU-NSW", 15.5, 15.5, "tok-sydney-power", "power"],
  ["marker-office-darwin", "Darwin Office", "office district", "Emutopia", "EMU-NT", 30, 10.4, "tok-darwin-office", "office"],
  ["marker-welfare-darwin", "Darwin Welfare", "welfare site", "Emutopia", "EMU-NT", 31, 11, "tok-darwin-welfare", "welfare"],
  ["marker-power-darwin", "Darwin Power", "power plant", "Emutopia", "EMU-NT", 31, 9, "tok-darwin-power", "power"],
  ["marker-office-hamilton", "Hamilton Office", "office district", "Kiwiland", "KIW-WB", 4, 24.4, "tok-hamilton-office", "office"],
  ["marker-plant-tauranga", "Tauranga Plant", "factory", "Kiwiland", "KIW-WB", 16, 35.5, "tok-tauranga-plant", "factory"],
  ["marker-office-wellington", "Wellington Office", "office district", "Kiwiland", "KIW-LN", 30, 30.4, "tok-wellington-office", "office"],
  ["marker-welfare-wellington", "Wellington Welfare", "welfare site", "Kiwiland", "KIW-LN", 31, 31, "tok-wellington-welfare", "welfare"],
  ["marker-power-wellington", "Wellington Power", "power plant", "Kiwiland", "KIW-LN", 31, 29, "tok-wellington-power", "power"],
  ["marker-office-driftwood", "Driftwood Office", "office district", "Kaguland", "KAG-N", 50, 10.4, "tok-driftwood-office", "office"],
];

const emuMarkers = () => ([
  ...EMU_SITE_SPEC.map(([id, name, kind, ownerCode, regionId, lng, lat, tokenId, type]) => ({
    id, name, kind, ownerCode, regionId, lng, lat, status: "active", economySite: { tokenId, type },
  })),
  { id: "marker-port-wellington", name: "Port of Wellington", kind: "port", ownerCode: "Kiwiland", regionId: "KIW-LN", lng: 32, lat: 32, status: "active" },
  { id: "marker-port-darwin", name: "Port of Darwin", kind: "port", ownerCode: "Emutopia", regionId: "EMU-NT", lng: 32, lat: 12, status: "active" },
]);

// Installed capacities (office capacity x 50,000 = housed people; factory IC;
// power MW; welfare x 250,000 covered). Sized so Emutopia houses 850k of 900k
// people and Kiwiland 650k of 800k, and both power grids cover full load.
const EMU_CAPACITY = Object.freeze({
  "tok-canberra-office": 5, "tok-sydney-office": 8, "tok-sydney-plant": 4, "tok-sydney-power": 1,
  "tok-darwin-office": 4, "tok-darwin-welfare": 2, "tok-darwin-power": 1,
  "tok-hamilton-office": 6, "tok-tauranga-plant": 3,
  "tok-wellington-office": 7, "tok-wellington-welfare": 2, "tok-wellington-power": 1,
  "tok-driftwood-office": 2,
});

const emuPolity = (name, population) => ({
  polity: name,
  population,
  treasury: 1000000000,
  debt: 0,
  stocks: { metals: 100000, rare_materials: 5000, parts: 5000, fuel: 10000 },
  policies: { taxRate: 0.28, spendingPerCapita: 0 },
});

let cachedEmuDefinition = null;
const emuDefinition = () => {
  if (cachedEmuDefinition) return cachedEmuDefinition;
  cachedEmuDefinition = normalizeEconomyDefinition({
    version: 1,
    id: "qa-emutopia-shaped-v1",
    label: "QA Emutopia-shaped economy",
    mapFingerprint: EMU_FACTS.fingerprint,
    unit: { label: "Dollars", symbol: "$" },
    resources: [
      { id: "metals", label: "Metals", unit: "t", category: "material" },
      { id: "rare_materials", label: "Rare materials", unit: "t", category: "material" },
      { id: "parts", label: "Parts", unit: "t", category: "part" },
      { id: "fuel", label: "Fuel", unit: "t", category: "energy" },
      { id: "electricity", label: "Electricity", unit: "MWh", category: "energy", storable: false },
    ],
    sectors: [],
    regions: {},
    polities: [emuPolity("Emutopia", 900000), emuPolity("Kiwiland", 800000), emuPolity("Kaguland", 100000), emuPolity("Cassowary Rebels", 50000)],
    demand: { perCapita: {} },
    labor: { participation: 1 },
    fiscal: { taxBasePerCapita: 1, defaultTaxRate: 0.28, defaultSpendingPerCapita: 0, maxDebtPerCapita: 5000, monthlyInterestRate: 0.004 },
    trade: { enabled: false, maxExportShare: 0, prices: {} },
    profiles: {},
    variables: [],
    tokens: {
      types: [
        { id: "office", label: "Office district", role: "office", markerKind: "office district", priority: 60, buildCost: 0, buildTicks: 0 },
        { id: "welfare", label: "Welfare site", role: "welfare", markerKind: "welfare site", priority: 70, laborPerCapacity: 500, inputs: [{ resource: "electricity", perCapacity: 30 }], buildCost: 0, buildTicks: 0 },
        { id: "factory", label: "Factory", role: "factory", markerKind: "factory", priority: 40, inputs: [{ resource: "electricity", perCapacity: 25 }], buildCost: 0, buildTicks: 0 },
        { id: "power", label: "Power plant", role: "transform", markerKind: "power plant", output: "electricity", outputPerCapacity: 1000, inputs: [{ resource: "fuel", perCapacity: 20 }], laborPerCapacity: 150, priority: 100, buildCost: 0, buildTicks: 0 },
      ],
      instances: EMU_SITE_SPEC.map(([, label, , , region, , , tokenId, type]) => ({
        id: tokenId, type, region, capacity: EMU_CAPACITY[tokenId] ?? 2, label,
      })),
    },
    modern: {
      equipment: [],
      gdpPerPersonByPolity: { Emutopia: 26000, Kiwiland: 22000, Kaguland: 9000, "Cassowary Rebels": 7000 },
      initialStockpileByPolity: {},
    },
  }, { mapFacts: EMU_FACTS });
  return cachedEmuDefinition;
};

const emuWorld = ({ units = [], wars = [], agreements = [], economy = true, ...rest } = {}) => {
  const definition = emuDefinition();
  return {
    ...EMU_BASE_WORLD(),
    ownerCodes: ["Emutopia", "Kiwiland", "Kaguland", "Cassowary Rebels"],
    regionOwnershipOverrides: { "EMU-NSW": "Emutopia", "EMU-NT": "Emutopia", "KIW-WB": "Kiwiland", "KIW-LN": "Kiwiland", "KAG-N": "Kaguland" },
    keySettlements: emuKeys(),
    markers: emuMarkers(),
    wars,
    agreements,
    units,
    pendingUnitOrders: [],
    engagements: [],
    warOpenings: [],
    worldRules: { schemaVersion: 1, economy: { mode: "constrained", plan: "engine-only" } },
    ...(economy ? { economyDefinition: definition, economy: createEconomyState(definition, { startDate: "2016-01-01" }) } : {}),
    ...rest,
  };
};

const EMU_ALLY = Object.freeze({ id: "ally-emu-kag", type: "alliance", status: "active", parties: ["Emutopia", "Kaguland"] });
const emuAtWar = () => emuWorld({ wars: [TINY_WAR] });

const emuCapture = (world, targetId, captor, over = {}) => {
  const result = applyCaptureControl(world, {
    targetId,
    captor,
    byUnitId: over.byUnitId ?? `${captor.toLowerCase()}-unit`,
    date: over.date ?? "2016-02-01",
    round: over.round ?? 2,
  });
  assert.ok(result.change, `capture of ${targetId} by ${captor} must produce a change`);
  return result;
};

const emuPopulations = (world) => Object.fromEntries(
  ["Emutopia", "Kiwiland", "Kaguland", "Cassowary Rebels"].map((name) => [name, world.economy.polities[name].population]),
);

const emuTick = (world, over = {}) => advanceWorldLedger(world, {
  mapFacts: EMU_FACTS,
  fromDate: "2016-01-01",
  toDate: "2016-01-31",
  round: 1,
  mode: "constrained",
  plan: "engine-only",
  ...over,
});

const modernFigures = (world) => {
  const out = {};
  for (const name of ["Emutopia", "Kiwiland", "Kaguland", "Cassowary Rebels"]) {
    const modern = world.economy.modern.polities[name];
    out[name] = {
      population: modern.welfare.populationAfter,
      gdpMonthly: modern.gdpMonthly,
      taxRevenue: modern.taxRevenue,
      officeWorkers: modern.officeWorkers,
      costCentreWorkers: modern.costCentreWorkers,
      treasury: world.economy.polities[name].treasury,
    };
  }
  return out;
};

// ===========================================================================
// A. Explicit Capture â†’ resolveOperationalTurn (Tiny-like world)
// ===========================================================================

test("A1 explicit Capture at peace: confirmation first, one war with cause capture, order queued; 2-day undefended capture completes exactly at 48 h (not at 47.04 h)", () => {
  assert.deepEqual(
    { normal: CAPTURE_CONSTANTS.NORMAL_HOURS, undefended: CAPTURE_CONSTANTS.UNDEFENDED_HOURS, garrison: CAPTURE_CONSTANTS.GARRISON_HOURS, siteKm: CAPTURE_CONSTANTS.GARRISON_SITE_KM },
    { normal: 72, undefended: 48, garrison: 72, siteKm: 10 },
    "the contract's capture timers",
  );
  const base = tinyWorld({ units: [tinyRedUnit()] });
  const frozen = JSON.stringify(base);

  const ask = captureOrder(base);
  assert.equal(ask.ok, false, "at peace a Capture needs confirmation");
  assert.equal(ask.needsWarConfirmation, true);
  assert.equal(ask.targetOwner, "Blueland");
  assert.equal(ask.targetName, "Bluehaven");
  assert.equal(ask.error, UNIT_MAP_ORDER_MESSAGES.captureNeedsWar);
  assert.equal(ask.world, undefined);
  assert.equal(JSON.stringify(base), frozen, "asking first changes nothing");
  assert.equal(base.wars.length, 0);

  const made = captureOrder(base, { confirmWar: true });
  assert.equal(made.ok, true);
  assert.equal(JSON.stringify(base), frozen, "the input world is not mutated");
  assert.equal(made.warOpened.status, "active");
  assert.deepEqual(made.warOpened.sideA, ["Redland"]);
  assert.deepEqual(made.warOpened.sideB, ["Blueland"]);
  assert.match(made.warOpened.cause, /capture/i, "war cause names the capture order");
  assert.equal(made.world.wars.length, 1, "exactly one war record");
  assert.equal(made.world.warOpenings.length, 1);
  assert.equal(made.world.warOpenings[0].warId, made.warOpened.id);
  assert.equal(made.world.warOpenings[0].aggressor, "Redland");
  assert.equal(made.world.warOpenings[0].target, "Blueland");
  assert.equal(made.world.warOpenings[0].cause, "capture");
  assert.equal(made.world.warOpenings[0].targetId, "key-bluehaven");
  assert.equal(made.world.warOpenings[0].unitId, "red-1");
  assert.equal(warBetween(made.world, "Redland", "Blueland").id, made.warOpened.id);

  assert.deepEqual(made.order, {
    id: "player-capture-red-1",
    unitId: "red-1",
    kind: "capture",
    targetId: "key-bluehaven",
    targetKind: "key",
    targetOwner: "Blueland",
    targetLabel: "Bluehaven",
    toLng: 3,
    toLat: 15,
    radiusKm: 0,
    untilRound: 0,
    issuedAt: "2026-01-05",
    issuedRound: 2,
  });
  assert.equal(unitOf(made.world, "red-1").status, "moving", "the formation marches under the order");
  assert.equal(unitOf(made.world, "red-1").lng, 3, "not teleported");
  assert.equal(unitOf(made.world, "red-1").lat, 12.5);
  assert.equal(made.world.pendingUnitOrders.filter((order) => order.unitId === "red-1").length, 1);

  // At war already: no confirmation, no second war.
  const again = captureOrder(made.world);
  assert.equal(again.ok, true);
  assert.equal(again.warOpened, null);
  assert.equal(again.world.wars.length, 1);
  assert.equal(again.world.warOpenings.length, 1);
  assert.equal(again.world.pendingUnitOrders.filter((order) => order.unitId === "red-1").length, 1);

  // 47.04 h (1.96 days: 98 micro-steps of 0.48 h) is not enough: job active,
  // Bluehaven still Blueland.
  const almost = resolve(made.world, 1.96);
  const almostKey = keyOf(almost.world, "key-bluehaven");
  assert.equal(almostKey.controller, "Blueland", "not captured before 48 h");
  assert.equal(almostKey.ownerCode, "Blueland");
  assert.equal(almost.world.siteCaptures.length, 1);
  const job = almost.world.siteCaptures[0];
  assert.equal(job.id, captureJobId("key-bluehaven", "red-1"));
  assert.equal(job.targetId, "key-bluehaven");
  assert.equal(job.targetKind, "key");
  assert.equal(job.siteName, "Bluehaven");
  assert.equal(job.regionId, "BLU-W");
  assert.equal(job.captor, "Redland");
  assert.equal(job.byUnitId, "red-1");
  assert.equal(job.explicit, true);
  assert.equal(job.paused, "");
  assert.equal(job.progressHours, 47.04, "1.96 days of progress = 47.04 h (98 x 0.48 h micro-steps)");
  assert.equal(unitOf(almost.world, "red-1").status, "capturing", "pinned in its own ZoC of the site");
  assert.equal(unitOf(almost.world, "red-1").posture, "holding");
  assert.equal(almost.world.pendingUnitOrders.some((order) => order.unitId === "red-1" && order.kind === "capture"), true, "explicit order kept while capturing");
  assert.equal(hasCode(almost, CAPTURE_EVENT_CODES.START), true, "OP_CAPTURE_START emitted");
  assert.equal(titleOf(almost, CAPTURE_EVENT_CODES.START), "Capture of Bluehaven begins — Redland");
  assert.equal(hasCode(almost, CAPTURE_EVENT_CODES.COMPLETE), false, "no completion before 48 h");
  assert.equal(hasCode(almost, "OP_WAR_OPEN"), true, "queued war opening becomes a timeline event");
  assert.match(almost.events.find((entry) => entry.code === "OP_WAR_OPEN").description, /capture order/i);

  // 48.0 h (0.04 day more = 2 micro-steps of 0.48 h): completes exactly on the boundary.
  const done = resolve(almost.world, 0.04, { date: "2026-01-08", toDate: "2026-01-08", round: 4 });
  const key = keyOf(done.world, "key-bluehaven");
  assert.equal(key.controller, "Redland", "captured at exactly 48 h");
  assert.equal(key.controllerSince, "2026-01-08");
  assert.equal(key.capturedBy, "red-1");
  assert.equal(key.ownerCode, "Blueland", "sovereignty is never overwritten by capture");
  const control = regionControlOf(done.world, "BLU-W");
  assert.equal(control.controller, "Redland");
  assert.equal(control.administeringPolity, "Redland");
  assert.equal(control.contested, false);
  assert.deepEqual(control.holders, ["Redland"]);
  assert.deepEqual(control.keyHolders, { "key-bluehaven": "Redland" });
  assert.equal(control.sovereignty, "Blueland");
  assert.equal(done.world.regionOwnershipOverrides["BLU-W"], "Redland", "map/ledger controller override set");
  assert.equal(done.world.regionSovereigntyOverrides["BLU-W"], "Blueland", "sovereignty override keeps the nominal owner");
  assert.equal(keyOf(done.world, "key-bluestone").controller, "Blueland", "the other Blueland region is untouched");
  assert.equal(regionControlOf(done.world, "BLU-E").controller, "Blueland");
  assert.equal(done.world.siteCaptures.length, 0, "completed job leaves the list");
  assert.equal(done.world.pendingUnitOrders.some((order) => order.unitId === "red-1"), false, "explicit order consumed");
  const red = unitOf(done.world, "red-1");
  assert.equal(red.status, "idle");
  assert.equal(red.posture, "holding");
  assert.equal(hasCode(done, CAPTURE_EVENT_CODES.COMPLETE), true);
  assert.equal(titleOf(done, CAPTURE_EVENT_CODES.COMPLETE), "Redland captures Bluehaven");
  assert.equal(hasCode(done, CAPTURE_EVENT_CODES.CONTROL_CHANGED), true);
  assert.equal(hasCode(done, CAPTURE_EVENT_CODES.REGION_CONTESTED), false, "single-key capture is controlled, not contested");
  assert.equal(done.controlChanges.length, 1);
  assert.equal(done.controlChanges[0].targetId, "key-bluehaven");
  assert.equal(done.controlChanges[0].captor, "Redland");
  assert.equal(done.controlChanges[0].regionChange.toController, "Redland");
  const completeText = done.events.find((entry) => entry.code === CAPTURE_EVENT_CODES.COMPLETE).description;
  assert.match(completeText, /Sovereignty remains with Blueland/);
  assert.match(completeText, /Redland now controls BLU-W/);
});

test("A2 explicit Capture against a hostile garrison is a 3-day assault: active at 48 h, neutralises the garrison at 72 h", () => {
  const garrison = unit("blue-garr", "Blueland", 3, 15.3, { type: "garrison", maneuverClass: "garrison", echelon: "battalion", name: "Bluehaven Garrison" });
  const base = tinyWorld({ units: [tinyRedUnit(), garrison], wars: [TINY_WAR] });
  const made = captureOrder(base);
  assert.equal(made.ok, true, "at war no confirmation is needed");
  assert.equal(made.warOpened, null);
  assert.equal(made.world.wars.length, 1);

  const day1 = resolve(made.world, 1);
  assert.equal(day1.world.siteCaptures.length, 1);
  assert.equal(day1.world.siteCaptures[0].progressHours, 24);
  assert.equal(day1.world.siteCaptures[0].paused, "", "an explicit assault progresses through the garrison");
  assert.equal(day1.world.siteCaptures[0].requiredHours, 72, "garrison assault shows the 3-day timer");
  assert.equal(keyOf(day1.world, "key-bluehaven").controller, "Blueland");
  assert.equal(unitOf(day1.world, "blue-garr").status, "idle", "garrison alive on day 1");

  const day2 = resolve(day1.world, 1, { date: "2026-01-08", toDate: "2026-01-08", round: 4 });
  assert.equal(day2.world.siteCaptures.length, 1);
  assert.equal(day2.world.siteCaptures[0].progressHours, 48, "48 h of a 72 h assault");
  assert.equal(keyOf(day2.world, "key-bluehaven").controller, "Blueland", "a garrisoned site is not taken on the 2-day undefended timer");
  assert.equal(unitOf(day2.world, "blue-garr").status, "idle");
  assert.equal(hasCode(day2, CAPTURE_EVENT_CODES.COMPLETE), false);
  assert.equal(hasCode(day2, CAPTURE_EVENT_CODES.GARRISON_NEUTRALISED), false);

  const day3 = resolve(day2.world, 1, { date: "2026-01-09", toDate: "2026-01-09", round: 5 });
  assert.equal(keyOf(day3.world, "key-bluehaven").controller, "Redland", "assault completes at 72 h");
  assert.equal(day3.world.siteCaptures.length, 0);
  const g = unitOf(day3.world, "blue-garr");
  assert.equal(g.strength, 0, "garrison neutralised");
  assert.equal(g.status, "defeated");
  assert.equal(g.posture, "");
  assert.equal(hasCode(day3, CAPTURE_EVENT_CODES.GARRISON_NEUTRALISED), true);
  assert.equal(titleOf(day3, CAPTURE_EVENT_CODES.GARRISON_NEUTRALISED), "Garrison neutralised at Bluehaven");
  assert.equal(hasCode(day3, CAPTURE_EVENT_CODES.COMPLETE), true);
  assert.equal(garrisonAtSite(day3.world, day3.world.units, siteOf(day3.world, "key-bluehaven"), "Redland").length, 0, "no live hostile garrison remains");
  assert.equal(garrisonAtSite(base, base.units, siteOf(base, "key-bluehaven"), "Redland").length, 1, "the fixture garrison is detected before the assault");
  assert.equal(day3.controlChanges[0].neutralisedGarrisonIds.includes("blue-garr"), true, "control change reports the neutralised garrison");
});

test("A3 automatic coverage: a stationary formation at war captures an undefended site in exactly 2 days; no capture at peace; no auto job against a garrison or an enemy ZoC", () => {
  // Undefended: 1.95 days not enough, +0.05 day completes.
  const auto = tinyWorld({ units: [tinyRedUnit("red-a")], wars: [TINY_WAR] });
  const almost = resolve(auto, 1.95);
  assert.equal(almost.world.siteCaptures.length, 1);
  assert.equal(almost.world.siteCaptures[0].explicit, false, "idle formation starts an automatic job");
  assert.equal(almost.world.siteCaptures[0].byUnitId, "red-a");
  assert.equal(almost.world.siteCaptures[0].targetId, "key-bluehaven");
  assert.equal(almost.world.siteCaptures[0].progressHours, 46.8);
  assert.equal(keyOf(almost.world, "key-bluehaven").controller, "Blueland");
  assert.equal(hasCode(almost, CAPTURE_EVENT_CODES.START), true, "OP_CAPTURE_START emitted on the skip that starts the job");
  assert.equal(hasCode(almost, CAPTURE_EVENT_CODES.COMPLETE), false, "no completion before 48 h");
  assert.equal(titleOf(almost, CAPTURE_EVENT_CODES.START), "Capture of Bluehaven begins — Redland");
  const done = resolve(almost.world, 0.05, { date: "2026-01-08", toDate: "2026-01-08", round: 4 });
  assert.equal(keyOf(done.world, "key-bluehaven").controller, "Redland", "auto capture completes at 48 h");
  assert.equal(done.world.siteCaptures.length, 0);
  const red = unitOf(done.world, "red-a");
  assert.equal(red.status, "idle");
  assert.equal(red.posture, "holding");
  assert.equal(done.world.pendingUnitOrders.length, 0, "auto job never creates an order");
  assert.equal(hasCode(done, CAPTURE_EVENT_CODES.COMPLETE), true);
  assert.equal(titleOf(done, CAPTURE_EVENT_CODES.COMPLETE), "Redland captures Bluehaven");

  // No war: nothing starts and nothing is captured.
  const peace = tinyWorld({ units: [tinyRedUnit("red-a")] });
  const peaceOut = resolve(peace, 2.5);
  assert.equal(peaceOut.world.siteCaptures.length, 0, "no automatic capture at peace");
  assert.equal(keyOf(peaceOut.world, "key-bluehaven").controller, "Blueland");
  assert.equal(hasCode(peaceOut, CAPTURE_EVENT_CODES.START), false);
  assert.equal(hasCode(peaceOut, CAPTURE_EVENT_CODES.COMPLETE), false);

  // A capture order present at peace (e.g. a stale save) is cleared and captures nothing.
  const stale = tinyWorld({
    units: [tinyRedUnit("red-a", { status: "moving" })],
    pendingUnitOrders: [{ id: "player-capture-red-a", unitId: "red-a", kind: "capture", targetId: "key-bluehaven", targetKind: "key", targetOwner: "Blueland", targetLabel: "Bluehaven", toLng: 3, toLat: 15, radiusKm: 0, untilRound: 0, issuedAt: "2026-01-05", issuedRound: 2 }],
  });
  const staleOut = resolve(stale, 2.5);
  assert.equal(staleOut.world.siteCaptures.length, 0, "no capture job at peace");
  assert.equal(keyOf(staleOut.world, "key-bluehaven").controller, "Blueland", "no capture while there is no war");
  assert.equal(staleOut.world.pendingUnitOrders.length, 0, "the impossible capture order is cleared");
  assert.equal(hasCode(staleOut, CAPTURE_EVENT_CODES.CANCELLED), true);
  assert.match(staleOut.events.find((entry) => entry.code === CAPTURE_EVENT_CODES.CANCELLED).description, /no longer hostile/);

  // Garrison at the site: auto never starts (and therefore never completes).
  const garr = unit("blue-garr", "Blueland", 3, 15.3, { type: "garrison", maneuverClass: "garrison" });
  const withGarrison = tinyWorld({ units: [tinyRedUnit("red-a"), garr], wars: [TINY_WAR] });
  const garrisonOut = resolve(withGarrison, 2.5);
  assert.equal(garrisonOut.world.siteCaptures.length, 0, "no auto job against a garrison");
  assert.equal(keyOf(garrisonOut.world, "key-bluehaven").controller, "Blueland");
  assert.equal(unitOf(garrisonOut.world, "blue-garr").strength, 100);
  assert.equal(hasCode(garrisonOut, CAPTURE_EVENT_CODES.START), false);

  // Enemy manoeuvre ZoC covering the site: auto never starts.
  const denier = unit("blue-inf", "Blueland", 3, 18); // 30 km north of Bluehaven, 55 km from red-a
  const withDenier = tinyWorld({ units: [tinyRedUnit("red-a"), denier], wars: [TINY_WAR] });
  assert.equal(deniersAtSite(withDenier, withDenier.units, siteOf(withDenier, "key-bluehaven"), "Redland").length, 1, "the denying formation is detected");
  assert.equal(garrisonAtSite(withDenier, withDenier.units, siteOf(withDenier, "key-bluehaven"), "Redland").length, 0);
  const denierOut = resolve(withDenier, 2.5);
  assert.equal(denierOut.world.siteCaptures.length, 0, "no auto job while an enemy ZoC covers the site");
  assert.equal(keyOf(denierOut.world, "key-bluehaven").controller, "Blueland");
  assert.equal(hasCode(denierOut, CAPTURE_EVENT_CODES.START), false);
});

test("A4 auto coverage: nearest site first, key before an ordinary site on a tie, one job per formation, and no second auto job on a site a friendly job already targets", () => {
  // Symmetric position: Bluehaven key (3,15) and Bluehaven Harbour port (7,15)
  // are both exactly 20 km from (5,15) and inside the infantry ZoC.
  const tieWorld = tinyWorld({ units: [unit("red-a", "Redland", 5, 15)], wars: [TINY_WAR] });
  const inZoc = captureTargetsInZoc(tieWorld, tieWorld.units[0]);
  assert.deepEqual(inZoc.map((entry) => entry.targetId), ["key-bluehaven", "bluehaven-harbour"], "tie broken key before ordinary site; deterministic order");
  const tieOut = resolve(tieWorld, 0.1);
  assert.equal(tieOut.world.siteCaptures.length, 1, "one job per formation: the port waits");
  assert.equal(tieOut.world.siteCaptures[0].targetId, "key-bluehaven", "the key wins the tie");
  assert.equal(tieOut.world.siteCaptures[0].progressHours, 2.4, "0.1 day = 2.4 h");
  assert.equal(keyOf(tieOut.world, "key-bluehaven").controller, "Blueland");

  // Finishing the key gives Redland full control of BLU-W, so the port follows
  // the controller and is no longer a hostile target; nothing new starts.
  const afterKey = resolve(tieOut.world, 1.9, { date: "2026-01-08", toDate: "2026-01-08", round: 4 });
  assert.equal(keyOf(afterKey.world, "key-bluehaven").controller, "Redland", "key captured after 2 days total");
  assert.equal(afterKey.world.siteCaptures.length, 0, "no time left in the skip for a second job");
  assert.equal(regionControlOf(afterKey.world, "BLU-W").controller, "Redland");
  assert.equal(siteOf(afterKey.world, "bluehaven-harbour").controller, "Redland", "all sites in the region follow full control");
  const afterKeyMore = resolve(afterKey.world, 0.1, { date: "2026-01-09", toDate: "2026-01-09", round: 5 });
  assert.equal(afterKeyMore.world.siteCaptures.length, 0, "the port is friendly now: no auto job");

  // A formation that captures an enclave (the port first) can start on the
  // next covered hostile site on a later skip. At (6,15) the port (10 km) is
  // nearer than the key (30 km).
  const portFirst = tinyWorld({ units: [unit("red-a", "Redland", 6, 15)], wars: [TINY_WAR] });
  const firstTargets = captureTargetsInZoc(portFirst, portFirst.units[0]).map((entry) => entry.targetId);
  assert.deepEqual(firstTargets, ["bluehaven-harbour", "key-bluehaven"], "nearest first: the port before the key");
  const firstSkip = resolve(portFirst, 0.1);
  assert.equal(firstSkip.world.siteCaptures.length, 1, "one job per formation: the key waits");
  assert.equal(firstSkip.world.siteCaptures[0].targetId, "bluehaven-harbour");
  const portDone = resolve(firstSkip.world, 1.9, { date: "2026-01-08", toDate: "2026-01-08", round: 4 });
  assert.equal(siteOf(portDone.world, "bluehaven-harbour").controller, "Redland", "the port falls after 2 days total");
  assert.equal(keyOf(portDone.world, "key-bluehaven").controller, "Blueland", "the key is still hostile (enclave)");
  assert.equal(regionControlOf(portDone.world, "BLU-W").controller, "Blueland");
  assert.equal(portDone.world.siteCaptures.length, 0, "no time left in the skip for a second job");
  const nextSkip = resolve(portDone.world, 0.1, { date: "2026-01-09", toDate: "2026-01-09", round: 5 });
  assert.equal(nextSkip.world.siteCaptures.length, 1, "the same formation starts the next covered hostile site on the next skip");
  assert.equal(nextSkip.world.siteCaptures[0].targetId, "key-bluehaven");
  assert.equal(nextSkip.world.siteCaptures[0].byUnitId, "red-a");
  assert.equal(nextSkip.world.siteCaptures[0].explicit, false);
  assert.equal(nextSkip.world.siteCaptures[0].progressHours, 2.4, "a fresh job starts from 0 and accrues 0.1 day = 2.4 h");

  // red-b at (1,15) covers only the key (20 km); red-a at (5,15) starts the
  // key first (tie-break), so red-b must not start a second job on the key.
  const skipWorld = tinyWorld({ units: [unit("red-a", "Redland", 5, 15), unit("red-b", "Redland", 1, 15)], wars: [TINY_WAR] });
  const skipOut = resolve(skipWorld, 0.1);
  assert.equal(skipOut.world.siteCaptures.length, 1, "only one auto job on key-bluehaven");
  assert.equal(skipOut.world.siteCaptures[0].byUnitId, "red-a");
  assert.equal(skipOut.world.siteCaptures[0].targetId, "key-bluehaven");
  assert.equal(skipOut.world.siteCaptures.some((job) => job.byUnitId === "red-b"), false, "red-b skips the site a friendly job already targets");

  // Reversed order: red-b starts the key; red-a (tie between key and port)
  // skips the taken key and starts on the port — still one job per formation
  // and one auto job per site.
  const reversedWorld = tinyWorld({ units: [unit("red-b", "Redland", 1, 15), unit("red-a", "Redland", 5, 15)], wars: [TINY_WAR] });
  const reversedOut = resolve(reversedWorld, 0.1);
  assert.equal(reversedOut.world.siteCaptures.length, 2);
  const keyJobs = reversedOut.world.siteCaptures.filter((job) => job.targetId === "key-bluehaven");
  assert.equal(keyJobs.length, 1, "one auto job per site");
  assert.equal(keyJobs[0].byUnitId, "red-b");
  const portJob = reversedOut.world.siteCaptures.find((job) => job.targetId === "bluehaven-harbour");
  assert.equal(portJob?.byUnitId, "red-a", "the second formation takes the port instead of duplicating the key job");
});

test("A5 capture orders are refused for own/friendly sites and every non-eligible formation, without opening a war or changing the world", () => {
  const base = tinyWorld({
    units: [
      tinyRedUnit("red-1"),
      unit("red-weak", "Redland", 3, 12.5, { readiness: 60 }),
      unit("red-edge", "Redland", 3, 12.5, { readiness: 61 }),
      unit("red-arty", "Redland", 3, 12.5, { type: "artillery", maneuverClass: "artillery" }),
      unit("red-garr", "Redland", 3, 12.5, { type: "garrison", maneuverClass: "garrison" }),
      unit("red-navy", "Redland", 8, 2, { type: "naval", maneuverClass: "naval" }),
      unit("red-routed", "Redland", 3, 12.5, { status: "routed" }),
      unit("red-withdrawing", "Redland", 3, 12.5, { status: "withdrawing", posture: "withdrawing" }),
      unit("red-pending", "Redland", 3, 12.5, { status: "pending" }),
      unit("red-defeated", "Redland", 3, 12.5, { status: "defeated", strength: 0 }),
      unit("red-engaged", "Redland", 3, 12.5, { status: "engaged", committedTo: "eng-1" }),
      unit("red-cool", "Redland", 3, 12.5, { withdrawCooldownHours: 6 }),
      unit("blue-1", "Blueland", 5, 15),
    ],
  });
  const frozen = JSON.stringify(base);
  assert.equal(unitMapCaptureBlockReason(unitOf(base, "red-weak"), "Redland", "key-bluehaven", base), "combatIneffective");
  assert.equal(unitMapCaptureBlockReason(unitOf(base, "red-edge"), "Redland", "key-bluehaven", base), "", "readiness 61 is effective");
  assert.equal(unitMapCaptureBlockReason(unitOf(base, "red-arty"), "Redland", "key-bluehaven", base), "notManeuver");
  assert.equal(unitMapCaptureBlockReason(unitOf(base, "red-garr"), "Redland", "key-bluehaven", base), "notManeuver");
  assert.equal(unitMapCaptureBlockReason(unitOf(base, "red-navy"), "Redland", "key-bluehaven", base), "notManeuver");
  assert.equal(unitMapCaptureBlockReason(unitOf(base, "red-routed"), "Redland", "key-bluehaven", base), "routed");
  assert.equal(unitMapCaptureBlockReason(unitOf(base, "red-withdrawing"), "Redland", "key-bluehaven", base), "withdrawing");
  assert.equal(unitMapCaptureBlockReason(unitOf(base, "red-pending"), "Redland", "key-bluehaven", base), "pending");
  assert.equal(unitMapCaptureBlockReason(unitOf(base, "red-defeated"), "Redland", "key-bluehaven", base), "defeated");
  assert.equal(unitMapCaptureBlockReason(unitOf(base, "red-engaged"), "Redland", "key-bluehaven", base), "engaged");
  assert.equal(unitMapCaptureBlockReason(unitOf(base, "red-cool"), "Redland", "key-bluehaven", base), "cooldown");
  assert.equal(unitMapCaptureBlockReason(unitOf(base, "blue-1"), "Redland", "key-bluehaven", base), "notMine");
  assert.equal(unitMapCaptureBlockReason(unitOf(base, "red-1"), "Redland", "key-redport", base), "ownSite", "own key refused");
  assert.equal(unitMapCaptureBlockReason(unitOf(base, "red-1"), "Redland", "redport-harbour", base), "ownSite", "own port refused");
  assert.equal(unitMapCaptureBlockReason(unitOf(base, "red-1"), "Redland", "no-such-target", base), "notCapturable");

  const cases = [
    [{ unitId: "red-weak" }, UNIT_MAP_ORDER_MESSAGES.combatIneffective],
    [{ unitId: "red-arty" }, UNIT_MAP_ORDER_MESSAGES.notManeuver],
    [{ unitId: "red-routed" }, UNIT_MAP_ORDER_MESSAGES.routed],
    [{ unitId: "red-engaged" }, UNIT_MAP_ORDER_MESSAGES.engaged],
    [{ unitId: "red-cool" }, UNIT_MAP_ORDER_MESSAGES.cooldown],
    [{ unitId: "blue-1" }, UNIT_MAP_ORDER_MESSAGES.notMine],
    [{ targetId: "key-redport" }, UNIT_MAP_ORDER_MESSAGES.ownSite],
    [{ targetId: "redport-harbour" }, UNIT_MAP_ORDER_MESSAGES.ownSite],
    [{ targetId: "key-bluehaven", unitId: "red-weak", confirmWar: true }, UNIT_MAP_ORDER_MESSAGES.combatIneffective],
  ];
  for (const [overrides, message] of cases) {
    const refused = captureOrder(base, overrides);
    assert.equal(refused.ok, false, JSON.stringify(overrides));
    assert.equal(refused.error, message, JSON.stringify(overrides));
    assert.equal(refused.world, undefined, "a refused order changes nothing");
  }
  assert.equal(JSON.stringify(base), frozen, "no refusal mutated the world");
  assert.equal(base.wars.length, 0, "no refusal opened a war");
  assert.equal(captureOrder(base, { unitId: "red-edge", confirmWar: true }).ok, true, "readiness 61 may capture");
});

test("A6 denial pause keeps progress and resumes when the denying formation leaves; events report pause and resume", () => {
  const start = tinyWorld({ units: [tinyRedUnit()], wars: [TINY_WAR] });
  const made = captureOrder(start);
  assert.equal(made.ok, true);

  const half = resolve(made.world, 0.5);
  assert.equal(half.world.siteCaptures.length, 1);
  assert.equal(half.world.siteCaptures[0].progressHours, 12, "0.5 day = 12 h");
  assert.equal(half.world.siteCaptures[0].paused, "");
  assert.equal(keyOf(half.world, "key-bluehaven").controller, "Blueland");

  // An opposing manoeuvre formation arrives whose ZoC covers Bluehaven.
  const denier = unit("blue-inf", "Blueland", 3, 18); // 30 km from the site, 55 km from red-1 -> no contact
  const contested = { ...clone(half.world), units: [...clone(half.world.units), clone(denier)] };
  const paused = resolve(contested, 0.5, { date: "2026-01-08", toDate: "2026-01-08", round: 4 });
  assert.equal(paused.world.siteCaptures.length, 1, "the job stays active while paused");
  assert.equal(paused.world.siteCaptures[0].paused, "denial");
  assert.deepEqual(paused.world.siteCaptures[0].pausedBy, ["blue-inf"]);
  assert.equal(paused.world.siteCaptures[0].progressHours, 12, "progress is kept, not reset and not advanced");
  assert.equal(keyOf(paused.world, "key-bluehaven").controller, "Blueland");
  assert.equal(hasCode(paused, CAPTURE_EVENT_CODES.PAUSED), true);
  assert.equal(titleOf(paused, CAPTURE_EVENT_CODES.PAUSED), "Capture of Bluehaven paused");
  assert.match(paused.events.find((entry) => entry.code === CAPTURE_EVENT_CODES.PAUSED).description, /paused at 12\.0 h: an enemy formation's zone of control covers the site/);
  assert.equal(hasCode(paused, CAPTURE_EVENT_CODES.RESUMED), false);
  assert.equal(unitOf(paused.world, "red-1").status, "capturing", "the covering formation stays pinned");
  assert.equal(paused.world.pendingUnitOrders.some((order) => order.unitId === "red-1" && order.kind === "capture"), true);

  // The denier leaves: progress resumes from 12 h and the capture completes at 48 h.
  const cleared = { ...clone(paused.world), units: clone(paused.world.units).filter((entry) => entry.id !== "blue-inf") };
  const resumed = resolve(cleared, 1.5, { date: "2026-01-09", toDate: "2026-01-09", round: 5 });
  assert.equal(keyOf(resumed.world, "key-bluehaven").controller, "Redland", "12 h + 36 h = 48 h completes");
  assert.equal(resumed.world.siteCaptures.length, 0);
  assert.equal(hasCode(resumed, CAPTURE_EVENT_CODES.RESUMED), true);
  assert.equal(titleOf(resumed, CAPTURE_EVENT_CODES.RESUMED), "Capture of Bluehaven resumes");
  assert.match(resumed.events.find((entry) => entry.code === CAPTURE_EVENT_CODES.RESUMED).description, /resumes from 12\.0 h/);
  assert.equal(hasCode(resumed, CAPTURE_EVENT_CODES.COMPLETE), true);
});

test("A7 battlefield pause keeps progress; a Capture order cannot be issued into an active battle zone; capture resumes when the battle clears", () => {
  // Kaguland and the Cassowary Rebels fight a private war near Bluehaven. Neither
  // is at war with Redland or Blueland, so the Redland formation is not drawn in.
  const warKagCsw = { id: "war-kag-csw", title: "Kagulandâ€“Cassowary War", status: "active", sideA: ["Kaguland"], sideB: ["Cassowary Rebels"], startedDate: "2026-01-01" };
  const kagFar = unit("kag-a", "Kaguland", 30, 30.2);
  const cswFar = unit("csw-a", "Cassowary Rebels", 30, 29.8);
  const far = tinyWorld({
    ownerCodes: ["Redland", "Blueland", "Kaguland", "Cassowary Rebels"],
    units: [tinyRedUnit(), kagFar, cswFar],
    wars: [TINY_WAR, warKagCsw],
  });
  const made = captureOrder(far);
  assert.equal(made.ok, true);
  const quarter = resolve(made.world, 0.25);
  assert.equal(quarter.world.siteCaptures.length, 1);
  assert.equal(quarter.world.siteCaptures[0].progressHours, 5.98, "0.25 day = 13 micro-steps of 0.46 h = 5.98 h");
  assert.equal(quarter.world.siteCaptures[0].paused, "");
  assert.equal(keyOf(quarter.world, "key-bluehaven").controller, "Blueland");

  // The Kagulandâ€“Cassowary battle moves onto Bluehaven: both formations sit
  // within 12 km of the site and in contact with each other (the old distant
  // engagement is dropped; the engine forms the new one during the skip).
  const battleUnits = clone(quarter.world.units).map((entry) => {
    if (entry.id === "kag-a") return { ...entry, lng: 3, lat: 15.6 };
    if (entry.id === "csw-a") return { ...entry, lng: 3, lat: 14.4 };
    return entry;
  });
  const battleWorld = { ...clone(quarter.world), units: battleUnits, engagements: [] };
  const paused = resolve(battleWorld, 0.5, { date: "2026-01-08", toDate: "2026-01-08", round: 4 });
  const activeBattle = (paused.world.engagements || []).filter((record) => record.status === "active");
  assert.ok(activeBattle.length >= 1, "the Kagulandâ€“Cassowary battle is active");
  const coveredBy = activeBattle.filter((record) => battlefieldsCovering(paused.world, [record], siteOf(paused.world, "key-bluehaven")).length > 0);
  assert.equal(coveredBy.length >= 1, true, "an active battle zone covers Bluehaven");
  assert.equal(paused.world.siteCaptures.length, 1, "the capture job stays active while paused");
  assert.equal(paused.world.siteCaptures[0].paused, "battlefield");
  assert.equal(paused.world.siteCaptures[0].progressHours, 5.98, "progress is kept during a battlefield pause");
  assert.equal(keyOf(paused.world, "key-bluehaven").controller, "Blueland");
  assert.equal(hasCode(paused, CAPTURE_EVENT_CODES.PAUSED), true);
  assert.match(paused.events.find((entry) => entry.code === CAPTURE_EVENT_CODES.PAUSED).description, /an active battle covers the site/);
  assert.equal(hasCode(paused, CAPTURE_EVENT_CODES.COMPLETE), false);

  // While the battle covers the site, issuing a Capture order is refused.
  const blocked = captureOrder(paused.world, { unitId: "red-1", confirmWar: false });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, UNIT_MAP_ORDER_MESSAGES.battlefield);
  assert.equal(unitMapCaptureBlockReason(unitOf(paused.world, "red-1"), "Redland", "key-bluehaven", paused.world), "battlefield");
  assert.equal(siteInBattlefield(paused.world, "key-bluehaven"), true);
  assert.equal(blocked.world, undefined, "the refusal leaves the world untouched");

  // The battle ends/leaves: the paused job resumes from 5.98 h and completes
  // once it passes 48 h (1.8 days = 43.2 h more => 49.18 h).
  const cleared = { ...clone(paused.world), units: clone(paused.world.units).filter((entry) => entry.ownerCode === "Redland"), engagements: [] };
  assert.equal(siteInBattlefield(cleared, "key-bluehaven"), false, "no battlefield after the battle clears");
  const resumed = resolve(cleared, 1.8, { date: "2026-01-09", toDate: "2026-01-09", round: 5 });
  assert.equal(keyOf(resumed.world, "key-bluehaven").controller, "Redland", "5.98 h kept + resumed progress passes 48 h and completes");
  assert.equal(resumed.world.siteCaptures.length, 0);
  assert.equal(hasCode(resumed, CAPTURE_EVENT_CODES.RESUMED), true);
  assert.equal(hasCode(resumed, CAPTURE_EVENT_CODES.COMPLETE), true);
});

test("A8 coverage loss, replaced orders and routing cancel the job and reset progress; a new covering formation starts from 0", () => {
  const start = tinyWorld({ units: [tinyRedUnit()], wars: [TINY_WAR] });
  const made = captureOrder(start);
  const half = resolve(made.world, 0.5);
  assert.equal(half.world.siteCaptures[0].progressHours, 12);
  const snapshot = JSON.stringify(half.world);

  // (a) The formation is displaced out of its ZoC of the site: coverage lost.
  const displaced = clone(half.world);
  displaced.units.find((entry) => entry.id === "red-1").lng = 3;
  displaced.units.find((entry) => entry.id === "red-1").lat = 8; // 70 km from Bluehaven, outside the 40 km ZoC
  const lost = resolve(displaced, 0.25);
  assert.equal(lost.world.siteCaptures.length, 0, "job cancelled when coverage is lost");
  assert.equal(keyOf(lost.world, "key-bluehaven").controller, "Blueland");
  assert.equal(hasCode(lost, CAPTURE_EVENT_CODES.CANCELLED), true);
  assert.equal(titleOf(lost, CAPTURE_EVENT_CODES.CANCELLED), "Capture of Bluehaven called off");
  assert.match(lost.events.find((entry) => entry.code === CAPTURE_EVENT_CODES.CANCELLED).description, /left the site's ring/);
  assert.equal(lost.world.pendingUnitOrders.some((order) => order.unitId === "red-1"), false, "the capture order is cleared with the job");
  assert.equal(unitOf(lost.world, "red-1").status, "idle");
  assert.equal(unitOf(lost.world, "red-1").posture, "holding");
  assert.equal(hasCode(lost, CAPTURE_EVENT_CODES.COMPLETE), false);

  // (b) The player replaces Capture with Move: the job cancels and the move stands.
  const moved = applyUnitMoveOrder(half.world, { unitId: "red-1", toLng: 8, toLat: 8, targetLabel: "Redport", player: "Redland", gameDate: "2026-01-06", round: 3 });
  assert.equal(moved.ok, true);
  assert.equal(moved.order.kind, "move");
  const afterMove = resolve(moved.world, 0.25);
  assert.equal(afterMove.world.siteCaptures.length, 0, "Move replaces the capture order and cancels the job");
  assert.equal(keyOf(afterMove.world, "key-bluehaven").controller, "Blueland");
  assert.equal(hasCode(afterMove, CAPTURE_EVENT_CODES.CANCELLED), true);
  assert.match(afterMove.events.find((entry) => entry.code === CAPTURE_EVENT_CODES.CANCELLED).description, /the order was replaced/);
  assert.equal(afterMove.world.pendingUnitOrders.some((order) => order.kind === "capture"), false);
  assert.equal(hasCode(afterMove, CAPTURE_EVENT_CODES.COMPLETE), false);

  // (c) Hold cancels the capture order and the explicit job; the formation stays
  // on station, so automatic coverage immediately starts a fresh auto job from
  // 0 (explicit: false) rather than continuing the old 12 h of progress.
  const held = applyUnitHoldOrder(half.world, { unitId: "red-1", player: "Redland", gameDate: "2026-01-06", round: 3 });
  assert.equal(held.ok, true);
  assert.equal(held.clearedOrder?.kind, "capture");
  assert.equal(unitOf(held.world, "red-1").status, "idle");
  assert.equal(unitOf(held.world, "red-1").posture, "holding");
  const afterHold = resolve(held.world, 0.25);
  assert.equal(hasCode(afterHold, CAPTURE_EVENT_CODES.CANCELLED), true, "the explicit capture job is cancelled");
  assert.equal(afterHold.world.pendingUnitOrders.some((order) => order.kind === "capture"), false);
  assert.equal(afterHold.world.siteCaptures.length, 1, "the idle formation on station starts an automatic job instead");
  assert.equal(afterHold.world.siteCaptures[0].explicit, false, "the new job is automatic, not the old explicit one");
  assert.equal(afterHold.world.siteCaptures[0].progressHours, 6, "the fresh job starts from 0 (0.25 day with no marching formation = 5 micro-steps x 1.2 h = 6 h), not from 12 h");
  assert.equal(keyOf(afterHold.world, "key-bluehaven").controller, "Blueland");
  assert.equal(hasCode(afterHold, CAPTURE_EVENT_CODES.COMPLETE), false);

  // (d) A formation routed during the battle phase: the engine's capture phase
  // receives it in the `routed` set and cancels its job with a cancel event.
  // (A routed flag is a one-skip state: a fresh skip starts pre-flagged routed
  // formations idle, so this branch is exercised on the capture step itself.)
  const routedCancelEvents = [];
  const routedStep = stepSiteCaptures({
    world: clone(half.world),
    units: clone(half.world.units).map((entry) => (entry.id === "red-1" ? { ...entry, status: "routed" } : entry)),
    jobs: clone(half.world.siteCaptures),
    orderOf: () => ({ kind: "capture", targetId: "key-bluehaven" }),
    clearOrder: () => {},
    routed: new Set(["red-1"]),
    date: "2026-01-07",
    round: 3,
    dt: 0.02,
    activeEngagements: new Map(),
    controlChanges: [],
    regionChanges: [],
    addEvent: (key, fields) => routedCancelEvents.push({ key, ...fields }),
  });
  assert.equal(routedStep.jobs.length, 0, "a routed formation loses its job");
  const routedCancel = routedCancelEvents.find((entry) => entry.code === CAPTURE_EVENT_CODES.CANCELLED);
  assert.ok(routedCancel, "a cancel event is emitted for the routed formation");
  assert.equal(routedCancel.title, "Capture of Bluehaven called off");
  assert.match(routedCancel.description, /routing/);
  assert.equal(routedStep.controlChanges.length, 0, "a routed formation captures nothing");
  assert.equal(routedStep.jobs.some((job) => job.explicit), false);

  // (e) A second covering formation re-issues Capture and starts from 0, not 12 h.
  const fresh = tinyWorld({ units: [unit("red-2", "Redland", 3, 12.5), unit("red-1", "Redland", 8, 8)], wars: [TINY_WAR] });
  const reissued = captureOrder(fresh, { unitId: "red-2" });
  assert.equal(reissued.ok, true);
  const restarted = resolve(reissued.world, 0.25);
  assert.equal(restarted.world.siteCaptures.length, 1);
  assert.equal(restarted.world.siteCaptures[0].byUnitId, "red-2");
  assert.equal(restarted.world.siteCaptures[0].explicit, true);
  assert.equal(restarted.world.siteCaptures[0].progressHours, 5.98, "new covering formation starts from 0 (0.25 day = 5.98 h), not 12 h");
  assert.equal(JSON.stringify(half.world), snapshot, "the mid-capture fixture was not mutated by these branches");
});

test("A9 combat-ineffective: Capture refused at readiness <= 60; a job whose formation drops to 60 after the supply tick is cancelled with one event", () => {
  const ready = unit("red-weak", "Redland", 3, 12.5, { readiness: 60 });
  const ok = unit("red-ok", "Redland", 3, 12.5, { readiness: 61 });
  const world = tinyWorld({ units: [ready, ok], wars: [TINY_WAR] });
  const refused = captureOrder(world, { unitId: "red-weak" });
  assert.equal(refused.ok, false);
  assert.equal(refused.error, UNIT_MAP_ORDER_MESSAGES.combatIneffective);
  assert.equal(refused.needsWarConfirmation, undefined);
  assert.equal(world.pendingUnitOrders.length, 0, "refusal queues nothing");
  assert.equal(captureOrder(world, { unitId: "red-ok" }).ok, true, "readiness 61 is effective");

  // A captor with no controlled cities and no stock runs a shortfall: after one
  // day its readiness falls from 100 to 60, so the post-supply sweep cancels the
  // job and the explicit order.
  const blueOnlyKeys = {
    "BLU-W": tinyKeys()["BLU-W"],
    "BLU-E": tinyKeys()["BLU-E"],
  };
  const starved = tinyWorld({
    units: [tinyRedUnit()],
    wars: [TINY_WAR],
    keySettlements: blueOnlyKeys,
    supplyRules: { version: 1, flatCityYield: 120, startingStockMultiplier: 3 },
  });
  const order = captureOrder(starved);
  assert.equal(order.ok, true, "at war the order is accepted while the formation is still effective");
  const out = resolve(order.world, 1);
  const unitAfter = unitOf(out.world, "red-1");
  assert.equal(unitAfter.readiness, 60, "one day of full shortfall costs 40 readiness (100 -> 60)");
  assert.equal(out.world.siteCaptures.length, 0, "job cancelled after the supply tick made the formation combat ineffective");
  assert.equal(out.world.pendingUnitOrders.some((entry) => entry.unitId === "red-1" && entry.kind === "capture"), false, "explicit Capture order dropped");
  assert.equal(unitAfter.status, "idle");
  assert.equal(unitAfter.posture, "holding");
  assert.equal(keyOf(out.world, "key-bluehaven").controller, "Blueland", "nothing is captured by an ineffective formation");
  const cancelEvents = out.events.filter((entry) => entry.code === CAPTURE_EVENT_CODES.CANCELLED);
  assert.equal(cancelEvents.length, 1, "one coalesced cancel event");
  assert.match(cancelEvents[0].title, /combat ineffective/);
  assert.match(cancelEvents[0].description, /readiness 60%/);
  assert.equal(out.reports.cancelledCaptures.includes(captureJobId("key-bluehaven", "red-1")), true);
  assert.equal(hasCode(out, CAPTURE_EVENT_CODES.COMPLETE), false);

  // Direct helper: the post-supply sweep leaves effective jobs alone and drops
  // jobs for missing formations without a false "combat ineffective" event.
  const effective = cancelIneffectiveCaptureJobs(order.world, { date: "2026-01-07", round: 3 });
  assert.equal(effective.cancelled.length, 0);
  assert.equal(normalizeSiteCaptures(effective.world.siteCaptures).length, 0, "no job had started yet");
  assert.equal(effective.events.length, 0);
});

// ===========================================================================
// B. Region control, sovereignty, coalition and enclaves (pure)
// ===========================================================================

test("B1 single-key capture â†’ controlled; sovereignty unchanged; ownership/sovereignty overrides set; input untouched; capturable site inventory", () => {
  const base = tinyWorld();
  const frozen = JSON.stringify(base);
  const sites = capturableSites(base);
  assert.equal(sites.length, 6, "4 keys + 2 non-key ports; airfields/landmarks are not capturable");
  assert.deepEqual(sites.map((entry) => `${entry.targetId}:${entry.targetKind}/${entry.siteKind}`), [
    "key-bluehaven:key/city",
    "key-bluestone:key/city",
    "key-redford:key/city",
    "key-redport:key/city",
    "bluehaven-harbour:site/port",
    "redport-harbour:site/port",
  ], "deterministic order: keys by id, then ordinary sites by id");
  assert.equal(findCapturableSite(base, "KEY-BLUEHAVEN").targetId, "key-bluehaven", "find is case-insensitive");
  assert.equal(findCapturableSite(base, "nope"), null);
  assert.equal(siteOf(base, "key-bluehaven").controller, "Blueland");
  assert.equal(siteOf(base, "key-bluehaven").ownerCode, "Blueland");

  const before = regionControlMap(base);
  assert.equal(before["BLU-W"].controller, "Blueland");
  assert.equal(before["BLU-W"].contested, false);
  assert.deepEqual(before["BLU-W"].keyHolders, { "key-bluehaven": "Blueland" });
  assert.equal(before["BLU-W"].sovereignty, "Blueland");
  assert.equal(before["RED-W"].controller, "Redland");

  const { world, change } = applyCaptureControl(base, { targetId: "key-bluehaven", captor: "Redland", byUnitId: "red-1", date: "2026-01-07", round: 3 });
  assert.equal(JSON.stringify(base), frozen, "applyCaptureControl never mutates its input");
  assert.equal(change.targetId, "key-bluehaven");
  assert.equal(change.targetKind, "key");
  assert.equal(change.siteKind, "city");
  assert.equal(change.siteName, "Bluehaven");
  assert.equal(change.regionId, "BLU-W");
  assert.equal(change.captor, "Redland");
  assert.equal(change.previousController, "Blueland");
  assert.equal(change.keyChanged, true);
  assert.deepEqual(change.neutralisedGarrisonIds, []);
  assert.deepEqual(change.regionChange, {
    regionId: "BLU-W",
    fromController: "Blueland",
    fromContested: false,
    toController: "Redland",
    toContested: false,
    administeringPolity: "Redland",
    sovereignty: "Blueland",
    keyHolders: { "key-bluehaven": "Redland" },
    date: "2026-01-07",
  });

  const key = keyOf(world, "key-bluehaven");
  assert.equal(key.controller, "Redland");
  assert.equal(key.controllerSince, "2026-01-07");
  assert.equal(key.capturedBy, "red-1");
  assert.equal(key.ownerCode, "Blueland", "nominal sovereign is never overwritten");
  assert.equal(keyOf(world, "key-bluestone").controller, "Blueland");
  assert.equal(keyOf(world, "key-redport").controller, "Redland");
  const control = regionControlOf(world, "BLU-W");
  assert.equal(control.controller, "Redland");
  assert.equal(control.contested, false);
  assert.equal(control.sovereignty, "Blueland");
  assert.equal(world.regionOwnershipOverrides["BLU-W"], "Redland");
  assert.equal(world.regionSovereigntyOverrides["BLU-W"], "Blueland");
  assert.equal(regionControlOf(world, "BLU-E").controller, "Blueland");
  assert.equal(regionControlOf(world, "RED-W").controller, "Redland");
  assert.equal(world.regionOwnershipOverrides["RED-W"], "Redland");
  assert.equal(siteOf(world, "key-bluehaven").controller, "Redland");
  assert.equal(siteOf(world, "key-bluehaven").ownerCode, "Blueland");

  // Unknown target / empty captor are no-ops.
  const noop = applyCaptureControl(base, { targetId: "key-nowhere", captor: "Redland" });
  assert.equal(noop.change, null);
  assert.equal(noop.world, base);
  const noCaptor = applyCaptureControl(base, { targetId: "key-bluehaven", captor: "" });
  assert.equal(noCaptor.change, null);
  assert.equal(noCaptor.world, base);
});

test("B2 multi-key split â†’ contested (defender keeps its key and sites, ownership override stays, sovereignty unchanged); completing the set flips all sites; recapture reverses and cleans up the sovereignty override", () => {
  const base = recomputeRegionControl(emuWorld()).world;
  const initial = regionControlOf(base, "EMU-NSW");
  assert.equal(initial.controller, "Emutopia");
  assert.equal(initial.contested, false);
  assert.deepEqual(initial.keyHolders, { "key-canberra": "Emutopia", "key-sydney": "Emutopia" });
  assert.equal(initial.sovereignty, "Emutopia");
  assert.equal(initial.administeringPolity, "Emutopia");

  // Kiwiland takes Sydney only: 2-key region becomes contested.
  const sydney = emuCapture(base, "key-sydney", "Kiwiland", { byUnitId: "kiw-1", date: "2016-02-01", round: 2 });
  const contestedWorld = sydney.world;
  assert.equal(sydney.change.regionChange.fromController, "Emutopia");
  assert.equal(sydney.change.regionChange.toController, "");
  assert.equal(sydney.change.regionChange.fromContested, false);
  assert.equal(sydney.change.regionChange.toContested, true);
  assert.equal(sydney.change.regionChange.sovereignty, "Emutopia");
  assert.equal(sydney.change.regionChange.administeringPolity, "");
  const contested = regionControlOf(contestedWorld, "EMU-NSW");
  assert.equal(contested.controller, "");
  assert.equal(contested.administeringPolity, "");
  assert.equal(contested.contested, true);
  assert.deepEqual(contested.holders, ["Emutopia", "Kiwiland"]);
  assert.deepEqual(contested.keyHolders, { "key-canberra": "Emutopia", "key-sydney": "Kiwiland" });
  assert.equal(contested.sovereignty, "Emutopia");
  assert.equal(keyOf(contestedWorld, "key-canberra").controller, "Emutopia", "defender keeps its remaining key");
  assert.equal(keyOf(contestedWorld, "key-canberra").ownerCode, "Emutopia");
  assert.equal(keyOf(contestedWorld, "key-sydney").controller, "Kiwiland");
  assert.equal(keyOf(contestedWorld, "key-sydney").ownerCode, "Emutopia", "sovereignty of the captured key is unchanged");
  assert.equal(contestedWorld.regionOwnershipOverrides["EMU-NSW"], "Emutopia", "contested keeps the previous controller for the political map");
  assert.deepEqual(contestedWorld.regionSovereigntyOverrides ?? {}, {}, "no sovereignty override is needed when the previous controller is the sovereign");

  // Contested: only the sites bound to the captured key change hands; the
  // defender keeps its own key's sites.
  assert.equal(siteOf(contestedWorld, "marker-office-sydney").controller, "Kiwiland");
  assert.equal(siteOf(contestedWorld, "marker-plant-sydney").controller, "Kiwiland");
  assert.equal(siteOf(contestedWorld, "marker-power-sydney").controller, "Kiwiland");
  const canberraOffice = contestedWorld.markers.find((marker) => marker.id === "marker-office-canberra");
  assert.equal(canberraOffice.controller || undefined, undefined, "the defender's site is not swept into the captor's hands");
  assert.equal(siteOf(contestedWorld, "marker-office-canberra").controller, "Emutopia");
  assert.equal(siteOf(contestedWorld, "marker-office-canberra").ownerCode, "Emutopia");
  assert.equal(contestedWorld.markers.find((marker) => marker.id === "marker-office-sydney").sovereignOwner, "Emutopia", "captured sites record their sovereign");
  assert.equal(contestedWorld.markers.find((marker) => marker.id === "marker-office-sydney").capturedBy, "kiw-1");
  assert.equal(siteOf(contestedWorld, "key-sydney").controller, "Kiwiland");
  assert.equal(siteOf(contestedWorld, "marker-office-darwin").controller, "Emutopia", "other Emutopia regions are unaffected");
  assert.equal(regionControlOf(contestedWorld, "EMU-NT").controller, "Emutopia");

  // Complete set: Kiwiland also takes Canberra. All sites in the region follow
  // the captor; sovereignty stays Emutopia.
  const full = emuCapture(contestedWorld, "key-canberra", "Kiwiland", { byUnitId: "kiw-2", date: "2016-02-02", round: 3 });
  const fullWorld = full.world;
  assert.equal(full.change.regionChange.fromController, "");
  assert.equal(full.change.regionChange.fromContested, true);
  assert.equal(full.change.regionChange.toController, "Kiwiland");
  assert.equal(full.change.regionChange.toContested, false);
  assert.equal(full.change.regionChange.administeringPolity, "Kiwiland");
  assert.equal(full.change.regionChange.sovereignty, "Emutopia");
  const controlled = regionControlOf(fullWorld, "EMU-NSW");
  assert.equal(controlled.controller, "Kiwiland");
  assert.equal(controlled.contested, false);
  assert.deepEqual(controlled.keyHolders, { "key-canberra": "Kiwiland", "key-sydney": "Kiwiland" });
  assert.equal(controlled.sovereignty, "Emutopia");
  assert.equal(fullWorld.regionOwnershipOverrides["EMU-NSW"], "Kiwiland", "map colour/ledger controller follows full control");
  assert.equal(fullWorld.regionSovereigntyOverrides["EMU-NSW"], "Emutopia", "sovereignty override records the nominal owner");
  for (const id of ["marker-office-canberra", "marker-office-sydney", "marker-plant-sydney", "marker-power-sydney"]) {
    assert.equal(siteOf(fullWorld, id).controller, "Kiwiland", `${id} follows full control`);
  }
  assert.equal(fullWorld.markers.find((marker) => marker.id === "marker-office-canberra").capturedBy, "kiw-2");
  assert.equal(fullWorld.markers.find((marker) => marker.id === "marker-office-canberra").sovereignOwner, "Emutopia");
  assert.equal(keyOf(fullWorld, "key-canberra").ownerCode, "Emutopia", "sovereignty still unchanged after full capture");

  // Recapture Sydney: region becomes contested again; ownership override stays
  // as the previous controller (Kiwiland); the sovereignty override remains.
  const sydneyBack = emuCapture(fullWorld, "key-sydney", "Emutopia", { byUnitId: "emu-1", date: "2016-02-03", round: 4 });
  const backContested = sydneyBack.world;
  assert.equal(sydneyBack.change.regionChange.toContested, true);
  assert.equal(sydneyBack.change.regionChange.toController, "");
  assert.equal(sydneyBack.change.regionChange.sovereignty, "Emutopia");
  assert.equal(regionControlOf(backContested, "EMU-NSW").contested, true);
  assert.equal(regionControlOf(backContested, "EMU-NSW").controller, "");
  assert.equal(backContested.regionOwnershipOverrides["EMU-NSW"], "Kiwiland", "contested leaves the previous controller in place");
  assert.equal(backContested.regionSovereigntyOverrides["EMU-NSW"], "Emutopia");
  assert.deepEqual(regionControlOf(backContested, "EMU-NSW").keyHolders, { "key-canberra": "Kiwiland", "key-sydney": "Emutopia" });
  assert.equal(siteOf(backContested, "marker-office-sydney").controller, "Emutopia");
  assert.equal(siteOf(backContested, "marker-plant-sydney").controller, "Emutopia");
  assert.equal(siteOf(backContested, "marker-office-canberra").controller, "Kiwiland", "Kiwiland keeps Canberra's sites while contested");

  // Recapture Canberra: Emutopia restores its own region; the sovereignty
  // override is cleaned up and ownership returns to the sovereign.
  const canberraBack = emuCapture(backContested, "key-canberra", "Emutopia", { byUnitId: "emu-2", date: "2016-02-04", round: 5 });
  const restored = canberraBack.world;
  assert.equal(canberraBack.change.regionChange.toController, "Emutopia");
  assert.equal(canberraBack.change.regionChange.toContested, false);
  assert.equal(canberraBack.change.regionChange.sovereignty, "Emutopia");
  const restoredControl = regionControlOf(restored, "EMU-NSW");
  assert.equal(restoredControl.controller, "Emutopia");
  assert.equal(restoredControl.contested, false);
  assert.deepEqual(restoredControl.keyHolders, { "key-canberra": "Emutopia", "key-sydney": "Emutopia" });
  assert.equal(restored.regionOwnershipOverrides["EMU-NSW"], "Emutopia");
  assert.equal(Object.prototype.hasOwnProperty.call(restored.regionSovereigntyOverrides ?? {}, "EMU-NSW"), false, "sovereignty override cleaned up when restored to the sovereign");
  for (const id of ["marker-office-canberra", "marker-office-sydney", "marker-plant-sydney", "marker-power-sydney"]) {
    assert.equal(siteOf(restored, id).controller, "Emutopia", `${id} returns to Emutopia on recapture`);
  }
  assert.equal(keyOf(restored, "key-canberra").ownerCode, "Emutopia");
  assert.equal(keyOf(restored, "key-sydney").ownerCode, "Emutopia");

  // Captures elsewhere never change sovereignty.
  const wellington = emuCapture(base, "key-wellington", "Emutopia", { byUnitId: "emu-3", date: "2016-02-05", round: 6 });
  assert.equal(keyOf(wellington.world, "key-wellington").ownerCode, "Kiwiland");
  assert.equal(regionControlOf(wellington.world, "KIW-LN").sovereignty, "Kiwiland");
  assert.equal(regionControlOf(wellington.world, "KIW-LN").controller, "Emutopia");
  assert.equal(wellington.world.regionSovereigntyOverrides["KIW-LN"], "Kiwiland");
  assert.equal(wellington.world.regionOwnershipOverrides["KIW-LN"], "Emutopia");
});

test("B3 coalition: keys held by friendly polities on the same side are controlled, administered by the admin-key captor (else last completer); a non-friendly split is contested; regionControlMap agrees with the persisted map", () => {
  const base = recomputeRegionControl(emuWorld({ agreements: [EMU_ALLY] })).world;
  assert.equal(areFriendlyOwners(base, "Emutopia", "Kaguland"), true);
  assert.equal(warBetweenOwners(base, "Emutopia", "Kaguland"), null);

  // Friendly Kaguland takes Sydney while Emutopia holds admin Canberra: the
  // region is NOT contested; Emutopia administers it (admin-key holder), and
  // each side keeps the sites bound to its own key.
  const allied = emuCapture(base, "key-sydney", "Kaguland", { byUnitId: "kag-1", date: "2016-02-01", round: 2 });
  const world = allied.world;
  const control = regionControlOf(world, "EMU-NSW");
  assert.equal(control.contested, false, "same-side key holders control the region");
  assert.equal(control.controller, "Emutopia", "admin key Canberra is still held by Emutopia");
  assert.equal(control.administeringPolity, "Emutopia");
  assert.deepEqual(control.holders, ["Emutopia", "Kaguland"]);
  assert.deepEqual(control.keyHolders, { "key-canberra": "Emutopia", "key-sydney": "Kaguland" });
  assert.equal(control.sovereignty, "Emutopia");
  assert.equal(allied.change.regionChange, null, "controller and contested state did not change, so no region change event is raised");
  assert.equal(world.regionOwnershipOverrides["EMU-NSW"], "Emutopia");
  assert.deepEqual(regionControlMap(world)["EMU-NSW"].keyHolders, { "key-canberra": "Emutopia", "key-sydney": "Kaguland" });
  assert.deepEqual(regionControlMap(world)["EMU-NSW"].holders, ["Emutopia", "Kaguland"]);
  assert.equal(regionControlMap(world)["EMU-NSW"].controller, "Emutopia");
  assert.equal(siteOf(world, "marker-office-sydney").controller, "Kaguland", "the ally's captured key's sites follow the ally");
  assert.equal(siteOf(world, "marker-plant-sydney").controller, "Kaguland");
  assert.equal(siteOf(world, "marker-office-canberra").controller, "Emutopia", "the admin key's sites stay with Emutopia");
  assert.equal(keyOf(world, "key-sydney").controller, "Kaguland");
  assert.equal(keyOf(world, "key-sydney").ownerCode, "Emutopia", "an ally capturing a key does not change its sovereignty");

  // When the ally holds the administrative key (Kaguland takes Canberra while
  // Emutopia keeps Sydney), the ally administers the region.
  const allyAdmin = emuCapture(base, "key-canberra", "Kaguland", { byUnitId: "kag-2", date: "2016-02-01", round: 2 });
  const allyControl = regionControlOf(allyAdmin.world, "EMU-NSW");
  assert.equal(allyControl.contested, false);
  assert.equal(allyControl.controller, "Kaguland", "admin-key captor administers the coalition region");
  assert.equal(allyControl.administeringPolity, "Kaguland");
  assert.deepEqual(allyControl.holders, ["Emutopia", "Kaguland"]);
  assert.equal(allyAdmin.world.regionOwnershipOverrides["EMU-NSW"], "Kaguland");
  assert.equal(allyAdmin.world.regionSovereigntyOverrides["EMU-NSW"], "Emutopia");
  assert.equal(allyAdmin.change.regionChange.toController, "Kaguland");
  assert.equal(allyAdmin.change.regionChange.sovereignty, "Emutopia");
  assert.equal(siteOf(allyAdmin.world, "marker-office-canberra").controller, "Kaguland");
  assert.equal(siteOf(allyAdmin.world, "marker-office-sydney").controller, "Emutopia", "Emutopia keeps the sites of the key it still holds");

  // Without the alliance the same split is contested (no friendly rule).
  const alone = recomputeRegionControl(emuWorld()).world;
  const split = regionControlMap({ ...clone(alone), keySettlements: { ...clone(alone.keySettlements), "EMU-NSW": [{ ...emuKeys()["EMU-NSW"][0], controller: "Emutopia" }, { ...emuKeys()["EMU-NSW"][1], controller: "Kaguland" }] } });
  assert.equal(split["EMU-NSW"].contested, true, "a non-friendly split is contested");
  assert.equal(split["EMU-NSW"].controller, "");
  assert.equal(split["EMU-NSW"].administeringPolity, "");
  // Co-belligerents on the same side of an active war are friendly too.
  const coBelligerent = emuWorld({ wars: [{ id: "war-co", status: "active", sideA: ["Emutopia", "Kaguland"], sideB: ["Kiwiland"] }] });
  assert.equal(areFriendlyOwners(coBelligerent, "Emutopia", "Kaguland"), true);
  assert.equal(warBetweenOwners(coBelligerent, "Emutopia", "Kaguland"), null, "friends are never hostile");
  const coSplit = regionControlMap({ ...clone(coBelligerent), keySettlements: { ...clone(coBelligerent.keySettlements), "EMU-NSW": [{ ...emuKeys()["EMU-NSW"][0], controller: "Emutopia" }, { ...emuKeys()["EMU-NSW"][1], controller: "Kaguland" }] } });
  assert.equal(coSplit["EMU-NSW"].contested, false, "co-belligerents count as the same side");
  assert.equal(coSplit["EMU-NSW"].controller, "Emutopia");
  assert.equal(coSplit["EMU-NSW"].administeringPolity, "Emutopia");

  // A war record that contradicts a friendly agreement never makes friends hostile.
  const contradictory = emuWorld({ agreements: [EMU_ALLY], wars: [{ id: "war-bad", status: "active", sideA: ["Emutopia"], sideB: ["Kaguland"] }] });
  assert.equal(warBetweenOwners(contradictory, "Emutopia", "Kaguland"), null, "friendly rule wins over a contradictory war record");
  assert.equal(areFriendlyOwners(contradictory, "Emutopia", "Kaguland"), true);
});

test("B4 ordinary site enclave: a port or economy marker flips controller only; keys and region control stay; recapture restores the marker; no-key regions never change control operationally", () => {
  const base = tinyWorld();
  const port = emuCaptureFromTiny(base, "bluehaven-harbour", "Redland", "red-1");
  assert.equal(port.change.targetKind, "site");
  assert.equal(port.change.siteKind, "port");
  assert.equal(port.change.keyChanged, false);
  assert.equal(port.change.markerChanged, true);
  assert.equal(port.change.regionChange, null, "an enclave does not change region control");
  assert.equal(port.change.previousController, "Blueland");
  const marker = port.world.markers.find((entry) => entry.id === "bluehaven-harbour");
  assert.equal(marker.controller, "Redland");
  assert.equal(marker.capturedBy, "red-1");
  assert.equal(marker.ownerCode, "Blueland", "owner stays the nominal sovereign");
  assert.equal(marker.sovereignOwner, "Blueland");
  assert.equal(keyOf(port.world, "key-bluehaven").controller, "Blueland", "the key is untouched by a port capture");
  assert.equal(keyOf(port.world, "key-bluehaven").ownerCode, "Blueland");
  assert.equal(regionControlOf(port.world, "BLU-W").controller, "Blueland", "the region stays with the key holder");
  assert.equal(regionControlOf(port.world, "BLU-W").contested, false);
  assert.equal(regionControlOf(port.world, "BLU-W").sovereignty, "Blueland");
  assert.equal(port.world.regionOwnershipOverrides["BLU-W"], "Blueland");
  assert.equal(siteOf(port.world, "bluehaven-harbour").controller, "Redland", "effective controller of the enclave");
  assert.equal(siteOf(port.world, "bluehaven-harbour").ownerCode, "Blueland");
  assert.equal(siteOf(port.world, "key-bluehaven").controller, "Blueland");
  assert.deepEqual(capturableSites(port.world).map((entry) => entry.targetId), capturableSites(base).map((entry) => entry.targetId), "inventory is unchanged");

  // Recapture the port: the marker returns to Blueland; keys/region untouched.
  const back = emuCaptureFromTiny(port.world, "bluehaven-harbour", "Blueland", "blue-1", "2026-01-09");
  assert.equal(back.change.regionChange, null);
  assert.equal(siteOf(back.world, "bluehaven-harbour").controller, "Blueland");
  assert.equal(back.world.markers.find((entry) => entry.id === "bluehaven-harbour").capturedBy, "blue-1");
  assert.equal(back.world.markers.find((entry) => entry.id === "bluehaven-harbour").sovereignOwner, "Blueland");
  assert.equal(regionControlOf(back.world, "BLU-W").controller, "Blueland");
  assert.equal(keyOf(back.world, "key-bluehaven").controller, "Blueland");

  // Economy site enclave in a multi-key region: Kiwiland takes Sydney Plant
  // while Emutopia holds every NSW key. Only that marker flips.
  const emu = recomputeRegionControl(emuWorld()).world;
  const plant = emuCapture(emu, "marker-plant-sydney", "Kiwiland", { byUnitId: "kiw-9", date: "2016-02-01", round: 2 });
  assert.equal(plant.change.targetKind, "site");
  assert.equal(plant.change.siteKind, "economy");
  assert.equal(plant.change.regionChange, null);
  assert.equal(siteOf(plant.world, "marker-plant-sydney").controller, "Kiwiland");
  assert.equal(siteOf(plant.world, "marker-office-sydney").controller, "Emutopia", "other Sydney sites stay with the defender");
  assert.equal(keyOf(plant.world, "key-sydney").controller, "Emutopia");
  assert.equal(regionControlOf(plant.world, "EMU-NSW").controller, "Emutopia");
  assert.equal(regionControlOf(plant.world, "EMU-NSW").contested, false);
  const recaptured = emuCapture(plant.world, "marker-plant-sydney", "Emutopia", { byUnitId: "emu-9", date: "2016-02-02", round: 3 });
  assert.equal(siteOf(recaptured.world, "marker-plant-sydney").controller, "Emutopia");
  assert.equal(recaptured.world.markers.find((entry) => entry.id === "marker-plant-sydney").sovereignOwner, "Emutopia");

  // A region with no key settlements cannot change control operationally: a
  // port there is still capturable, but region control keeps the owner.
  const noKeyWorld = recomputeRegionControl({ regionOwnershipOverrides: { "FREE-1": "Redland" }, markers: [{ id: "free-port", name: "Free Port", kind: "port", ownerCode: "Redland", regionId: "FREE-1", lng: 1, lat: 1 }] }).world;
  const noKeyControl = regionControlMap(noKeyWorld);
  assert.equal(noKeyControl["FREE-1"].controller, "Redland");
  assert.equal(noKeyControl["FREE-1"].contested, false);
  assert.deepEqual(noKeyControl["FREE-1"].keyHolders, {});
  const freeCapture = applyCaptureControl(noKeyWorld, { targetId: "free-port", captor: "Blueland", byUnitId: "blue-1", date: "2026-01-05" });
  assert.equal(freeCapture.change.regionChange, null);
  assert.equal(freeCapture.change.keyChanged, false);
  assert.equal(freeCapture.world.markers.find((entry) => entry.id === "free-port").controller, "Blueland");
  assert.equal(freeCapture.world.regionOwnershipOverrides["FREE-1"], "Redland", "a keyless region's control is never changed by an enclave");
});

// Small helper for tiny-world captures with date/round defaults.
function emuCaptureFromTiny(world, targetId, captor, byUnitId, date = "2026-01-07") {
  const result = applyCaptureControl(world, { targetId, captor, byUnitId, date, round: 3 });
  assert.ok(result.change, `capture of ${targetId} by ${captor} must produce a change`);
  return result;
}

test("B5 event/GM region control ops and legal transfers reset keys and sites through the region-control sync helpers (the path gameState's applyEventImpactsToWorld calls)", () => {
  const base = recomputeRegionControl(emuWorld()).world;
  // A GM/event control op gives Emutopia control of KIW-LN directly. This is the
  // helper applyEventImpactsToWorld calls for regionControlOps / regionTransfers
  // that change the owner override.
  const synced = syncRegionKeysToController(base, "KIW-LN", "Emutopia", { date: "2016-02-01" });
  assert.equal(synced.changed, true);
  assert.equal(keyOf(synced.world, "key-wellington").controller, "Emutopia", "the key follows the new controller");
  assert.equal(keyOf(synced.world, "key-wellington").ownerCode, "Kiwiland", "the nominal owner on the key is not rewritten by a control op");
  assert.equal(regionControlOf(synced.world, "KIW-LN").controller, "Emutopia");
  assert.equal(regionControlOf(synced.world, "KIW-LN").contested, false);
  assert.equal(regionControlOf(synced.world, "KIW-LN").sovereignty, "Kiwiland", "sovereignty stays the nominal owner");
  assert.equal(synced.world.regionOwnershipOverrides["KIW-LN"], "Emutopia");
  assert.equal(synced.world.regionSovereigntyOverrides["KIW-LN"], "Kiwiland");
  assert.equal(siteOf(synced.world, "marker-office-wellington").controller, "Emutopia", "every site in the re-assigned region follows");
  assert.equal(siteOf(synced.world, "marker-welfare-wellington").controller, "Emutopia");
  assert.equal(siteOf(synced.world, "marker-power-wellington").controller, "Emutopia");
  assert.equal(siteOf(synced.world, "marker-port-wellington").controller, "Emutopia");
  assert.equal(keyOf(synced.world, "key-wellington").controllerSince, "2016-02-01");
  const again = syncRegionKeysToController(synced.world, "KIW-LN", "Emutopia", { date: "2016-02-02" });
  assert.equal(again.changed, false, "idempotent when the keys already follow the controller");
  // A region with no keys is left alone.
  const keyless = syncRegionKeysToController({ regionOwnershipOverrides: { "NO-KEYS": "Redland" } }, "NO-KEYS", "Emutopia", { date: "2016-02-03" });
  assert.equal(keyless.changed, false);
  assert.deepEqual(keyless.world.regionOwnershipOverrides, { "NO-KEYS": "Redland" });
  // A second region: Hamilton/Tauranga and Tauranga Plant follow Emutopia.
  const forced = syncRegionKeysToController(base, "KIW-WB", "Emutopia", { date: "2016-02-03" });
  assert.equal(forced.changed, true);
  assert.equal(keyOf(forced.world, "key-hamilton").controller, "Emutopia");
  assert.equal(keyOf(forced.world, "key-tauranga").controller, "Emutopia");
  assert.equal(regionControlOf(forced.world, "KIW-WB").controller, "Emutopia");
  assert.equal(siteOf(forced.world, "marker-plant-tauranga").controller, "Emutopia");
  assert.equal(forced.world.regionOwnershipOverrides["KIW-WB"], "Emutopia");

  // A legal transfer (cession) moves the nominal owner (sovereignty): the keys
  // are re-titled and the region is then restored to its new sovereign with no
  // leftover sovereignty override.
  const ceded = syncRegionKeysSovereignty(forced.world, "KIW-WB", "Emutopia", { date: "2016-02-04" });
  assert.equal(ceded.changed, true);
  assert.equal(keyOf(ceded.world, "key-hamilton").ownerCode, "Emutopia", "a legal transfer changes the nominal owner");
  assert.equal(keyOf(ceded.world, "key-tauranga").ownerCode, "Emutopia");
  assert.equal(regionControlOf(ceded.world, "KIW-WB").sovereignty, "Emutopia");
  assert.equal(regionControlOf(ceded.world, "KIW-WB").controller, "Emutopia");
  assert.equal(ceded.world.regionOwnershipOverrides["KIW-WB"], "Emutopia");
  assert.equal(Object.prototype.hasOwnProperty.call(ceded.world.regionSovereigntyOverrides ?? {}, "KIW-WB"), false, "no sovereignty override when controller equals sovereign");
  assert.equal(syncRegionKeysSovereignty(ceded.world, "KIW-WB", "Emutopia", { date: "2016-02-05" }).changed, false, "idempotent");
});

// ===========================================================================
// C. Control rights, the modern ledger tick and save round-trips
// ===========================================================================

test("C1 reconcileControlRights initialises from current controllers with no transfer, is idempotent, and reconcileControlRightsForTurn syncs markers", () => {
  const base = recomputeRegionControl(emuWorld()).world;
  const frozen = JSON.stringify(base);
  const first = reconcileControlRights(base, { date: "2016-02-01", round: 2 });
  assert.equal(JSON.stringify(base), frozen, "reconcile never mutates its input");
  assert.deepEqual(first.economy, base.economy, "first run moves no population or token");
  assert.equal(first.controlRights.version, 1);
  assert.deepEqual(Object.keys(first.controlRights.keys).sort(), ["key-canberra", "key-darwin", "key-driftwood", "key-hamilton", "key-sydney", "key-tauranga", "key-wellington"]);
  assert.equal(first.controlRights.keys["key-sydney"], "Emutopia");
  assert.equal(first.controlRights.keys["key-wellington"], "Kiwiland");
  assert.equal(first.controlRights.keys["key-driftwood"], "Kaguland");
  assert.equal(first.controlRights.regions["EMU-NSW"], "Emutopia");
  assert.equal(first.controlRights.regions["KIW-LN"], "Kiwiland");
  assert.equal(first.controlRights.sites["marker-plant-sydney"], "Emutopia");
  assert.equal(first.controlRights.sites["marker-port-wellington"], "Kiwiland");
  assert.equal(normalizeControlRights(base) && JSON.stringify(normalizeControlRights(base)), JSON.stringify(first.controlRights), "normalizeControlRights derives the same baseline");

  const second = reconcileControlRights(first, { date: "2016-02-01", round: 2 });
  assert.deepEqual(second, first, "idempotent second call");
  assert.equal(second.economy, first.economy, "nothing is cloned or moved on a no-op second call");

  // reconcileControlRightsForTurn (economyTurn) is the runtime seam: reconcile
  // + marker sync. On the baseline it changes nothing.
  const viaTurn = reconcileControlRightsForTurn(base, { date: "2016-02-01", round: 2 });
  assert.deepEqual(viaTurn.controlRights, first.controlRights);
  assert.deepEqual(viaTurn.economy, base.economy);

  // A Tiny-like world without any economy still records applied state and
  // never crashes the runtime seam.
  const tiny = tinyWorld();
  const tinySynced = reconcileControlRightsForTurn(tiny, { date: "2026-01-07", round: 3 });
  assert.equal(tinySynced.controlRights.keys["key-bluehaven"], "Blueland");
  assert.equal(tinySynced.controlRights.regions["BLU-W"], "Blueland");
  assert.equal(tinySynced.economy, undefined, "no economy state is invented for an economy-off world");
  assert.equal(tinySynced.supplyRules.flatCityYield, 120);

  // A world with no key settlements and no economy is a harmless no-op.
  const empty = reconcileControlRights({ markers: [] });
  assert.deepEqual(empty.controlRights, { version: 1, keys: {}, sites: {}, regions: {} });
});

test("C2 contested multi-key capture: population and the captured key's bound tokens move to the captor, the defender keeps its sites; full control sweeps the region; recapture returns tokens and region control; ordinary-site and port enclaves move tokens only", () => {
  // Start from a world whose economy has run its first tick: tokens carry the
  // owners the ledger resolved from the map (a real game state).
  let world = reconcileControlRights(emuTick(emuWorld()).world);
  const baselinePop = emuPopulations(world);
  assert.deepEqual(baselinePop, { Emutopia: 900000, Kiwiland: 800000, Kaguland: 100000, "Cassowary Rebels": 50000 });
  // Emutopia holds 100k + 250k + 150k = 500k key population. Sydney is 250k of it.
  // Moving 250000/500000 = 1/2 of 900,000 = 450,000.
  world = reconcileControlRights(emuCapture(world, "key-sydney", "Kiwiland", { byUnitId: "kiw-1", date: "2016-02-01", round: 2 }).world);
  assert.deepEqual(emuPopulations(world), { Emutopia: 450000, Kiwiland: 1250000, Kaguland: 100000, "Cassowary Rebels": 50000 }, "proportional population share: round(900000 x 250000/500000) = 450000");
  const ownToken = (id, controller) => {
    const token = world.economy.tokens[id];
    assert.equal(token.owner, controller, `${id} owner follows control`);
    assert.equal(token.controller, controller, `${id} controller recorded`);
    assert.equal(token.capturedBy, controller, `${id} capturedBy recorded`);
    assert.equal(token.explicitOwner, true, `${id} ownership becomes explicit`);
  };
  ownToken("tok-sydney-office", "Kiwiland");
  ownToken("tok-sydney-plant", "Kiwiland");
  ownToken("tok-sydney-power", "Kiwiland");
  assert.equal(world.economy.tokens["tok-canberra-office"].owner, "Emutopia", "the defender keeps its key's office");
  assert.equal(world.economy.tokens["tok-canberra-office"].controller || "", "", "kept sites are not marked captured");
  assert.equal(world.economy.tokens["tok-darwin-office"].owner, "Emutopia");
  assert.equal(world.economy.tokens["tok-darwin-welfare"].owner, "Emutopia");
  assert.equal(world.economy.tokens["tok-darwin-power"].owner, "Emutopia");
  assert.equal(world.economy.tokens["tok-hamilton-office"].owner, "Kiwiland", "Kiwan's untouched sites stay");
  assert.equal(world.economy.tokens["tok-tauranga-plant"].owner, "Kiwiland");
  assert.equal(world.economy.tokens["tok-wellington-office"].owner, "Kiwiland");
  assert.equal(world.economy.tokens["tok-driftwood-office"].owner, "Kaguland", "a third party's site is untouched while contested");
  assert.equal(world.regionControl["EMU-NSW"].contested, true);
  assert.equal(world.controlRights.regions["EMU-NSW"], "contested");
  assert.equal(world.controlRights.keys["key-sydney"], "Kiwiland");
  assert.equal(world.controlRights.sites["marker-plant-sydney"], "Kiwiland");
  assert.equal(world.controlRights.sites["marker-office-canberra"], "Emutopia");
  const afterContested = clone(world);
  assert.deepEqual(reconcileControlRights(world), afterContested, "idempotent while contested");

  // Full control: Kiwiland takes Canberra too. Emutopia now holds 100k (Canberra)
  // + 150k (Darwin) = 250k key population and 450,000 people; round(450000 x
  // 100000/250000) = 180000 moves. The region sweep also moves Canberra Office.
  world = reconcileControlRights(emuCapture(world, "key-canberra", "Kiwiland", { byUnitId: "kiw-2", date: "2016-02-02", round: 3 }).world);
  assert.deepEqual(emuPopulations(world), { Emutopia: 270000, Kiwiland: 1430000, Kaguland: 100000, "Cassowary Rebels": 50000 });
  for (const id of ["tok-canberra-office", "tok-sydney-office", "tok-sydney-plant", "tok-sydney-power"]) {
    ownToken(id, "Kiwiland");
  }
  assert.equal(world.regionControl["EMU-NSW"].contested, false);
  assert.equal(world.regionControl["EMU-NSW"].controller, "Kiwiland");
  assert.equal(world.controlRights.regions["EMU-NSW"], "Kiwiland");
  assert.equal(world.economy.tokens["tok-darwin-office"].owner, "Emutopia", "other regions are not swept");
  assert.equal(world.economy.tokens["tok-driftwood-office"].owner, "Kaguland");

  // Recapture Sydney first: the region is contested again, Sydney's bound
  // tokens return to Emutopia while Canberra's stay with Kiwiland.
  world = reconcileControlRights(emuCapture(world, "key-sydney", "Emutopia", { byUnitId: "emu-1", date: "2016-02-03", round: 4 }).world);
  // Kiwiland (the old holder) holds Canberra 100k + Sydney 250k + Hamilton
  // 150k + Tauranga 50k + Wellington 200k = 750k keys and 1,430,000 people;
  // round(1430000 x 250000/750000) = 476667 moves back to Emutopia.
  assert.deepEqual(emuPopulations(world), { Emutopia: 746667, Kiwiland: 953333, Kaguland: 100000, "Cassowary Rebels": 50000 });
  for (const id of ["tok-sydney-office", "tok-sydney-plant", "tok-sydney-power"]) ownToken(id, "Emutopia");
  ownToken("tok-canberra-office", "Kiwiland");
  assert.equal(world.regionControl["EMU-NSW"].contested, true);
  assert.equal(world.controlRights.regions["EMU-NSW"], "contested");

  // Recapture Canberra: Emutopia restores its own region. Kiwiland (the old
  // holder) still holds Canberra 100k + Hamilton 150k + Tauranga 50k +
  // Wellington 200k = 500k keys and 953,333 people; round(953333 x 100000/500000)
  // = round(190666.6) = 190667 moves back. The proportional share is not an
  // exact inverse: population ends 3.2% above the 900k/800k baseline.
  world = reconcileControlRights(emuCapture(world, "key-canberra", "Emutopia", { byUnitId: "emu-2", date: "2016-02-04", round: 5 }).world);
  assert.deepEqual(emuPopulations(world), { Emutopia: 937334, Kiwiland: 762666, Kaguland: 100000, "Cassowary Rebels": 50000 }, "population returns through the documented proportional share (rounding leaves a small drift from the 900k/800k baseline)");
  for (const id of ["tok-canberra-office", "tok-sydney-office", "tok-sydney-plant", "tok-sydney-power"]) ownToken(id, "Emutopia");
  assert.equal(world.regionControl["EMU-NSW"].controller, "Emutopia");
  assert.equal(world.regionControl["EMU-NSW"].contested, false);
  assert.equal(world.controlRights.regions["EMU-NSW"], "Emutopia");
  assert.equal(world.regionOwnershipOverrides["EMU-NSW"], "Emutopia");
  assert.equal(Object.prototype.hasOwnProperty.call(world.regionSovereigntyOverrides ?? {}, "EMU-NSW"), false);
  const afterRestore = clone(world);
  assert.deepEqual(reconcileControlRights(world), afterRestore, "idempotent after recapture");

  // Ordinary-site enclave on the baseline: Kiwiland takes Sydney Plant only.
  // Only that bound token moves; no population moves; the region stays Emutopia.
  let enclave = reconcileControlRights(emuTick(emuWorld()).world);
  enclave = reconcileControlRights(emuCapture(enclave, "marker-plant-sydney", "Kiwiland", { byUnitId: "kiw-9", date: "2016-02-01", round: 2 }).world);
  assert.deepEqual(emuPopulations(enclave), { Emutopia: 900000, Kiwiland: 800000, Kaguland: 100000, "Cassowary Rebels": 50000 }, "an enclave moves no population");
  for (const id of ["tok-sydney-plant"]) {
    const token = enclave.economy.tokens[id];
    assert.equal(token.owner, "Kiwiland");
    assert.equal(token.controller, "Kiwiland");
  }
  assert.equal(enclave.economy.tokens["tok-sydney-office"].owner, "Emutopia", "other Sydney sites stay Emutopia");
  assert.equal(enclave.economy.tokens["tok-sydney-power"].owner, "Emutopia");
  assert.equal(regionControlOf(enclave, "EMU-NSW").controller, "Emutopia");
  assert.equal(regionControlOf(enclave, "EMU-NSW").contested, false);
  assert.equal(enclave.controlRights.sites["marker-plant-sydney"], "Kiwiland");
  assert.equal(enclave.controlRights.regions["EMU-NSW"], "Emutopia");
  const enclaveAgain = clone(enclave);
  assert.deepEqual(reconcileControlRights(enclave), enclaveAgain, "idempotent enclave");
  // Recapture the plant: its token returns, population never moved.
  enclave = reconcileControlRights(emuCapture(enclave, "marker-plant-sydney", "Emutopia", { byUnitId: "emu-9", date: "2016-02-02", round: 3 }).world);
  assert.equal(enclave.economy.tokens["tok-sydney-plant"].owner, "Emutopia");
  assert.equal(enclave.economy.tokens["tok-sydney-plant"].controller, "Emutopia");
  assert.deepEqual(emuPopulations(enclave), { Emutopia: 900000, Kiwiland: 800000, Kaguland: 100000, "Cassowary Rebels": 50000 });

  // Port capture (no bound token): no token or population moves; the applied
  // site state records the new controller.
  let port = reconcileControlRights(emuTick(emuWorld()).world);
  port = reconcileControlRights(emuCapture(port, "marker-port-wellington", "Emutopia", { byUnitId: "emu-7", date: "2016-02-01", round: 2 }).world);
  assert.deepEqual(emuPopulations(port), { Emutopia: 900000, Kiwiland: 800000, Kaguland: 100000, "Cassowary Rebels": 50000 }, "a port has no population or token");
  assert.equal(port.controlRights.sites["marker-port-wellington"], "Emutopia");
  assert.equal(port.controlRights.regions["KIW-LN"], "Kiwiland", "the region stays Kiwiland");
  assert.equal(port.economy.tokens["tok-wellington-office"].owner, "Kiwiland", "the region's tokens stay with Kiwiland");
  assert.equal(regionControlOf(port, "KIW-LN").controller, "Kiwiland");
});

test("C3 modern ledger tick: no-capture baseline is unchanged by initialising control rights; captured sites operate for the captor on the next tick, Kiwiland loses them, and recapture restores the baseline figures", () => {
  // Baseline Emutopia-shaped economy: one 30-day tick.
  const rawBase = recomputeRegionControl(emuWorld()).world;
  const baseInit = reconcileControlRights(rawBase);
  const tickA = emuTick(baseInit);
  assert.equal(tickA.active, true);
  const figuresA = modernFigures(tickA.world);
  // Sanity on the fixture: Emutopia 900,000 people, Kiwiland 800,000; the tick
  // caps employed people at the installed office capacity.
  assert.equal(figuresA.Emutopia.population, 900000);
  assert.equal(figuresA.Kiwiland.population, 800000);
  assert.ok(figuresA.Emutopia.gdpMonthly > 0 && figuresA.Kiwiland.gdpMonthly > 0);
  assert.equal(figuresA.Emutopia.costCentreWorkers, 1300, "Emutopia runs its power plants, factory and welfare sites");
  assert.equal(figuresA.Kiwiland.costCentreWorkers, 1150);
  assert.equal(figuresA.Emutopia.gdpMonthly, 1841666666.67, "baseline Emutopia GDP");
  assert.equal(figuresA.Emutopia.officeWorkers, 850000);
  assert.equal(figuresA.Kiwiland.officeWorkers, 650000);
  assert.equal(figuresA.Kiwiland.gdpMonthly, 1191666666.67, "baseline Kiwiland GDP");

  // Same world without the controlRights state at all: identical figures (the
  // control-rights layer is invisible to a no-capture game).
  const rawNoRights = emuTick(rawBase);
  assert.deepEqual(modernFigures(rawNoRights.world), figuresA, "no capture: the control-rights layer leaves the old tick figures identical");

  // Re-running the same baseline tick is deterministic.
  const tickA2 = emuTick(baseInit);
  assert.deepEqual(modernFigures(tickA2.world), figuresA);
  assert.deepEqual(tickA2.world.economy, tickA.world.economy, "same world + dates + mode => identical ledger state");

  // Capture Wellington as Emutopia after the first tick, reconcile, then run
  // the next 30-day tick. The forecast uses the pre-capture map; after the
  // commit the reconciliation's transfers make the captured sites operate for
  // the captor on the next tick.
  const capture = emuCapture(tickA.world, "key-wellington", "Emutopia", { byUnitId: "emu-1", date: "2016-02-01", round: 2 });
  const reconciled = reconcileControlRights(capture.world, { date: "2016-02-01", round: 2 });
  assert.equal(reconciled.regionControl["KIW-LN"].controller, "Emutopia");
  assert.equal(reconciled.regionControl["KIW-LN"].sovereignty, "Kiwiland");
  const kiwPopBase = baseInit.economy.polities.Kiwiland.population;
  const emuPopBase = baseInit.economy.polities.Emutopia.population;
  const kiwPopBefore = reconciled.economy.polities.Kiwiland.population;
  const emuPopBefore = reconciled.economy.polities.Emutopia.population;
  assert.equal(emuPopBase, 900000);
  assert.equal(kiwPopBase, 800000);
  // Emutopia held Canberra 100k + Sydney 250k + Darwin 150k = 500k key
  // population; Wellington is 200k => round(900000 x 200000/500000) = 360000.
  // Kiwiland held Hamilton 150k + Tauranga 50k + Wellington 200k = 400k;
  // round(800000 x 200000/400000) = 400000. Total 1,700,000 is conserved.
  assert.equal(round2(emuPopBefore), 1300000, "Emutopia population after gaining Wellington");
  assert.equal(round2(kiwPopBefore), 400000, "Kiwiland population after losing Wellington");
  assert.equal(round2(emuPopBefore - emuPopBase), 400000);
  assert.equal(round2(kiwPopBase - kiwPopBefore), 400000, "population moved by equal and opposite amounts");
  const movedWellingtonTokens = Object.entries(reconciled.economy.tokens)
    .filter(([, token]) => token.region === "KIW-LN")
    .map(([id]) => id).sort();
  assert.deepEqual(movedWellingtonTokens, ["tok-wellington-office", "tok-wellington-power", "tok-wellington-welfare"], "all three KIW-LN tokens exist and move");
  for (const id of movedWellingtonTokens) {
    assert.equal(reconciled.economy.tokens[id].owner, "Emutopia", `${id} operates for Emutopia`);
    assert.equal(reconciled.economy.tokens[id].controller, "Emutopia");
  }
  const idem = clone(reconciled);
  assert.deepEqual(reconcileControlRights(reconciled), idem, "reconciliation is idempotent on the real ledger state");

  // Next tick: no-capture chain vs capture chain.
  const nextSpan = { fromDate: "2016-01-31", toDate: "2016-03-02", round: 2 };
  const noCapNext = emuTick(tickA.world, nextSpan);
  const capNext = emuTick(reconciled, nextSpan);
  const figNoCap = modernFigures(noCapNext.world);
  const figCap = modernFigures(capNext.world);
  // The same no-capture second tick without any controlRights bookkeeping
  // (rawNoRights.world is tick 1 of the raw world with no controlRights).
  const noCapRaw = emuTick(rawNoRights.world, nextSpan);
  assert.deepEqual(modernFigures(noCapRaw.world), figNoCap, "no-capture next tick is unchanged by control rights");
  assert.equal(Object.prototype.hasOwnProperty.call(noCapRaw.world, "controlRights"), false, "the reference world carries no controlRights state");
  // Captured sites operate for the captor: Emutopia grows, Kiwiland shrinks.
  assert.ok(figCap.Emutopia.gdpMonthly > figNoCap.Emutopia.gdpMonthly, "Emutopia's GDP includes captured Wellington sites");
  assert.ok(figCap.Kiwiland.gdpMonthly < figNoCap.Kiwiland.gdpMonthly, "Kiwiland no longer earns from Wellington");
  assert.ok(figCap.Emutopia.officeWorkers > figNoCap.Emutopia.officeWorkers, "the captured office capacity is worked for Emutopia");
  assert.ok(figCap.Kiwiland.officeWorkers < figNoCap.Kiwiland.officeWorkers, "Kiwiland lost the Wellington office");
  assert.ok(figCap.Kiwiland.costCentreWorkers < figNoCap.Kiwiland.costCentreWorkers, "Kiwiland lost Wellington's cost-centre sites");
  assert.equal(figNoCap.Emutopia.population, 900000, "no-capture population is unchanged");
  assert.equal(figNoCap.Kiwiland.population, 800000);
  assert.equal(figNoCap.Emutopia.gdpMonthly, figuresA.Emutopia.gdpMonthly, "no-capture second tick keeps the baseline GDP");
  assert.equal(figNoCap.Kiwiland.gdpMonthly, figuresA.Kiwiland.gdpMonthly);
  assert.equal(figCap.Emutopia.population, 1300000, "Emutopia's population includes the transferred Wellington share");
  assert.equal(figCap.Kiwiland.population, 400000);
  assert.equal(figCap.Emutopia.gdpMonthly, 2600000000, "Emutopia operates Wellington's office (7 x 50k), welfare and power: GDP rises from 1,841.67M to 2,600M");
  assert.equal(figCap.Emutopia.taxRevenue, 728000000);
  assert.equal(figCap.Emutopia.officeWorkers, 1200000, "Emutopia works 850k + 350k (7 Wellington office capacity x 50,000)");
  assert.equal(figCap.Emutopia.costCentreWorkers, 2450, "Emutopia runs Wellington's power/welfare cost-centre workers");
  assert.equal(figCap.Kiwiland.gdpMonthly, 550000000, "Kiwiland falls from 1,191.67M to 550M without its capital's sites");
  assert.equal(figCap.Kiwiland.taxRevenue, 154000000);
  assert.equal(figCap.Kiwiland.officeWorkers, 300000, "Kiwiland lost the 7-capacity Wellington office (650k -> 300k)");
  assert.equal(figCap.Kiwiland.costCentreWorkers, 0, "Kiwiland lost Wellington's cost-centre sites");
  assert.ok(figNoCap.Emutopia.gdpMonthly < figCap.Emutopia.gdpMonthly, "Emutopia's GDP includes captured Wellington sites");
  assert.ok(figNoCap.Kiwiland.gdpMonthly > figCap.Kiwiland.gdpMonthly, "Kiwiland no longer earns from Wellington");
  assert.equal(capNext.events.length, 0, "no capture-destruction events fired for a deliberate capture");

  // Recapture: Kiwiland takes Wellington back after the captured tick. Tokens,
  // region control and sovereignty reverse; the following tick's figures match
  // a no-capture chain (population returns through the proportional share, so
  // the exact 900k/800k baseline is restored to within the documented drift).
  const recap = reconcileControlRights(emuCapture(capNext.world, "key-wellington", "Kiwiland", { byUnitId: "kiw-2", date: "2016-03-02", round: 3 }).world, { date: "2016-03-02", round: 3 });
  assert.equal(recap.regionControl["KIW-LN"].controller, "Kiwiland");
  assert.equal(recap.regionControl["KIW-LN"].sovereignty, "Kiwiland");
  assert.equal(recap.regionOwnershipOverrides["KIW-LN"], "Kiwiland");
  assert.equal(Object.prototype.hasOwnProperty.call(recap.regionSovereigntyOverrides ?? {}, "KIW-LN"), false);
  for (const id of movedWellingtonTokens) {
    assert.equal(recap.economy.tokens[id].owner, "Kiwiland", `${id} returns to Kiwiland on recapture`);
    assert.equal(recap.economy.tokens[id].controller, "Kiwiland");
  }
  const thirdSpan = { fromDate: "2016-03-02", toDate: "2016-04-01", round: 3 };
  const capRestored = emuTick(recap, thirdSpan);
  const noCapThird = emuTick(noCapNext.world, thirdSpan);
  const figRestored = modernFigures(capRestored.world);
  const figNoCapThird = modernFigures(noCapThird.world);
  assert.deepEqual(emuPopulations(recap), { Emutopia: 928571, Kiwiland: 771429, Kaguland: 100000, "Cassowary Rebels": 50000 }, "recapture returns population through the proportional share: round(1300000 x 200000/700000) = 371429 back");
  // Output figures return exactly; population returns through the proportional
  // share (a small drift from 900k/800k), and treasuries keep the tax earned
  // while Wellington was held, so only the production figures are compared.
  for (const name of ["Emutopia", "Kiwiland", "Kaguland", "Cassowary Rebels"]) {
    for (const field of ["gdpMonthly", "taxRevenue", "officeWorkers", "costCentreWorkers"]) {
      assert.deepEqual(figRestored[name][field], figNoCapThird[name][field], `after recapture ${name}.${field} matches the no-capture chain`);
    }
  }
  assert.equal(figRestored.Emutopia.population, 928571, "Emutopia population after the round trip (3.2% above the 900,000 baseline: proportional-share drift)");
  assert.equal(figRestored.Kiwiland.population, 771429);
  assert.ok(Math.abs(figRestored.Emutopia.population - 900000) / 900000 < 0.05, "population is within 5% of the original 900,000 baseline after the round trip");
  assert.ok(Math.abs(figRestored.Kiwiland.population - 800000) / 800000 < 0.05, "population is within 5% of the original 800,000 baseline after the round trip");
  assert.equal(figRestored.Emutopia.gdpMonthly, figuresA.Emutopia.gdpMonthly, "GDP returns to its baseline after recapture");
  assert.equal(figRestored.Kiwiland.gdpMonthly, figuresA.Kiwiland.gdpMonthly);
  assert.equal(figRestored.Emutopia.officeWorkers, 850000);
  assert.equal(figRestored.Kiwiland.officeWorkers, 650000);
  assert.equal(figRestored.Emutopia.treasury, 2753315416.67, "Emutopia keeps the tax it collected while it held Wellington");
  assert.equal(figNoCapThird.Emutopia.treasury, 2542352500);
  assert.ok(figRestored.Emutopia.treasury > figNoCapThird.Emutopia.treasury, "Emutopia keeps the tax it collected while it held Wellington");
});

test("C4 controlRightsSummary and projectLedger reflect the new controller", () => {
  // Ticked baseline so tokens/population are real ledger state (pop 900k/800k).
  let world = reconcileControlRights(emuTick(emuWorld()).world);
  const quiet = controlRightsSummary(world);
  assert.equal(quiet.counts.contested, 0);
  assert.equal(quiet.counts.capturedKeys, 0);
  assert.equal(quiet.counts.capturedSites, 0);
  assert.equal(quiet.summaryText, "");
  world = reconcileControlRights(emuCapture(world, "key-sydney", "Kiwiland", { byUnitId: "kiw-1", date: "2016-02-01", round: 2 }).world);
  const summary = controlRightsSummary(world);
  assert.equal(summary.counts.contested, 1);
  assert.equal(summary.counts.capturedRegions, 1);
  assert.equal(summary.counts.capturedKeys, 1);
  assert.deepEqual(summary.capturedKeys.map((row) => [row.id, row.controller]), [["key-sydney", "Kiwiland"]]);
  const nsw = summary.regions.find((row) => row.regionId === "EMU-NSW");
  assert.equal(nsw.state, "contested");
  assert.equal(nsw.sovereignty, "Emutopia");
  assert.deepEqual(nsw.keyHolders, { "key-canberra": "Emutopia", "key-sydney": "Kiwiland" });
  assert.ok(summary.capturedSites.some((row) => row.markerId === "marker-plant-sydney" && row.controller === "Kiwiland"));
  assert.match(summary.summaryText, /Contested: EMU-NSW/);

  // Ledger projection after reconciliation: Emutopia captured Wellington (after
  // the last tick) and the reconciliation moved +400,000 people to its row.
  // (The next tick's production figures follow; the projected population in
  // state.economy.polities, which the ledger row reads, has already moved.)
  const captured = reconcileControlRights(emuCapture(world, "key-wellington", "Emutopia", { byUnitId: "emu-1", date: "2016-01-05", round: 2 }).world, { date: "2016-01-05", round: 2 });
  const projection = projectLedger({ definition: captured.economyDefinition, state: captured.economy, mode: "constrained", player: "Emutopia", focusPolity: "Emutopia" });
  const emuRow = projection.polities.find((row) => row.polity === "Emutopia");
  const kiwRow = projection.polities.find((row) => row.polity === "Kiwiland");
  assert.ok(emuRow && kiwRow, "Emutopia and Kiwiland rows exist");
  // Kiwiland captured Sydney (Leaving Emutopia 450,000 and Kiwiland 1,250,000),
  // then Emutopia captured Wellington from Kiwiland: Kiwiland held Sydney 250k +
  // Hamilton 150k + Tauranga 50k + Wellington 200k = 650k keys, so
  // round(1,250,000 x 200,000/650,000) = 384,615 moves to Emutopia.
  assert.equal(captured.economy.polities.Emutopia.population, 834615, "Emutopia's state population after both reconciliations");
  assert.equal(captured.economy.polities.Kiwiland.population, 865385);
  assert.equal(Number(emuRow.population), 834615, "Emutopia's ledger row population follows the captured share (450,000 + 384,615)");
  assert.equal(Number(kiwRow.population), 865385, "Kiwiland's ledger row population drops the captured share (1,250,000 - 384,615)");
  assert.equal(emuRow.tokens.some((token) => token.id === "tok-wellington-office" && token.owner === "Emutopia"), true, "Wellington's office is an Emutopia token in the projection");
  assert.equal(emuRow.tokens.some((token) => token.id === "tok-sydney-plant" && token.owner === "Kiwiland"), false, "the captured Sydney plant is no longer an Emutopia token");
  assert.equal(kiwRow.tokens.some((token) => token.id === "tok-sydney-office" && token.owner === "Kiwiland"), true, "Sydney's office is a Kiwiland token in the projection");
  assert.equal(kiwRow.tokens.some((token) => token.id === "tok-wellington-office"), false, "Wellington's office is no longer a Kiwiland token");
  assert.ok(Number(emuRow.modern?.gdpMonthly) > 0 && Number(kiwRow.modern?.gdpMonthly) > 0, "projected modern GDP rows are populated");
  // The next tick then attributes Wellington's production to Emutopia (C3).
  const emuTokens = projection.polities.find((row) => row.polity === "Emutopia")?.tokens ?? [];
  assert.equal(Array.isArray(emuTokens), true);
});

// ===========================================================================
// D. Supply: controlled sources, contested split, capture/manpower shifts, allied draw
// ===========================================================================

const tinySupplyWorld = () => ensureSupplyState(tinyWorld());

test("D1 Tiny-like supply: capturing Bluehaven shifts Redland to 3 cities / 360 yield / 13,200 manpower and Blueland to 1 city / 120 / 2,800; a port enclave changes no yield; the tick pays the new yields", () => {
  const base = tinySupplyWorld();
  assert.equal(base.supply.Redland.dailyYield, 240);
  assert.equal(base.supply.Redland.stock, 720);
  assert.equal(base.supply.Redland.manpowerPool, 8500);
  assert.equal(base.supply.Redland.manpowerBase, 8500);
  assert.equal(base.supply.Blueland.dailyYield, 240);
  assert.equal(base.supply.Blueland.stock, 720);
  assert.equal(base.supply.Blueland.manpowerPool, 7500);
  const redBase = controlledSources(base, "Redland");
  assert.deepEqual(redBase.cities.map((city) => [city.id, city.yield]), [["key-redport", 120], ["key-redford", 120]]);
  assert.equal(redBase.cityYield, 240);
  assert.equal(redBase.facilityYield, 0);
  assert.equal(redBase.manpowerContribution, 8500);
  const blueBase = controlledSources(base, "Blueland");
  assert.deepEqual(blueBase.cities.map((city) => [city.id, city.yield]), [["key-bluehaven", 120], ["key-bluestone", 120]]);
  assert.equal(blueBase.manpowerContribution, 7500);

  const captured = applyCaptureControl(base, { targetId: "key-bluehaven", captor: "Redland", byUnitId: "red-1", date: "2026-01-07", round: 3 }).world;
  const red = controlledSources(captured, "Redland");
  const blue = controlledSources(captured, "Blueland");
  assert.deepEqual(red.cities.map((city) => [city.id, city.yield]), [["key-redport", 120], ["key-redford", 120], ["key-bluehaven", 120]], "Redland now draws Bluehaven's 120 yield");
  assert.equal(red.cityYield, 360);
  assert.equal(red.dailyYield, 360);
  assert.equal(red.manpowerContribution, 13200, "540k + 310k + 470k people / 100 = 13,200");
  assert.deepEqual(blue.cities.map((city) => [city.id, city.yield]), [["key-bluestone", 120]], "Blueland keeps only Bluestone");
  assert.equal(blue.cityYield, 120);
  assert.equal(blue.dailyYield, 120);
  assert.equal(blue.manpowerContribution, 2800);

  const ticked = advanceSupply(captured, { elapsedDays: 1, fromDate: "2026-01-06", toDate: "2026-01-07", date: "2026-01-07", round: 3 });
  assert.equal(ticked.world.supply.Redland.dailyYield, 360, "the tick recomputes yield from control");
  assert.equal(ticked.world.supply.Redland.dailyUpkeep, 0);
  assert.equal(ticked.world.supply.Redland.cap, 1080, "cap follows the new yield x3");
  assert.equal(ticked.world.supply.Redland.stock, 1080, "720 + 360, capped at 1,080");
  assert.equal(ticked.world.supply.Redland.manpowerBase, 13200);
  assert.equal(ticked.world.supply.Redland.manpowerPool, 13200, "the pool moves by the controlled contribution delta");
  assert.equal(ticked.world.supply.Blueland.dailyYield, 120);
  assert.equal(ticked.world.supply.Blueland.cap, 720, "the 720 starting-stock override is the cap floor (max(round(120 x 3), 720))");
  assert.equal(ticked.world.supply.Blueland.stock, 720, "720 + 120, capped at 720");
  assert.equal(ticked.world.supply.Blueland.manpowerBase, 2800);
  assert.equal(ticked.world.supply.Blueland.manpowerPool, 2800);
  assert.equal(ticked.events.length, 0, "no shortfall/ineffective events: both sides stay supplied");

  // No capture: the old figures stay exactly.
  const noCap = advanceSupply(clone(base), { elapsedDays: 1, fromDate: "2026-01-06", toDate: "2026-01-07", date: "2026-01-07", round: 3 });
  assert.equal(noCap.world.supply.Redland.dailyYield, 240);
  assert.equal(noCap.world.supply.Redland.stock, 720);
  assert.equal(noCap.world.supply.Redland.manpowerPool, 8500);
  assert.equal(noCap.world.supply.Blueland.dailyYield, 240);
  assert.equal(noCap.world.supply.Blueland.stock, 720);
  assert.equal(noCap.world.supply.Blueland.manpowerPool, 7500);
  assert.equal(noCap.world.supply.Redland.alliedReceived, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(noCap.world.supply.Redland, "alliedDraw"), false, "no allied-draw fields without grants");

  // Port enclave: Bluehaven Harbour (no token, no yield) flips controller but
  // neither side's yields or manpower change.
  const enclave = applyCaptureControl(base, { targetId: "bluehaven-harbour", captor: "Redland", byUnitId: "red-1", date: "2026-01-07", round: 3 }).world;
  assert.deepEqual(controlledSources(enclave, "Redland").cities.map((city) => city.id), ["key-redport", "key-redford"]);
  assert.equal(controlledSources(enclave, "Redland").dailyYield, 240);
  assert.equal(controlledSources(enclave, "Blueland").dailyYield, 240, "the port does not move a city or key yield");
  assert.equal(siteOf(enclave, "bluehaven-harbour").controller, "Redland");
  assert.equal(regionControlOf(enclave, "BLU-W").controller, "Blueland");
});

test("D2 contested NSW: Emutopia keeps Canberra/Darwin, Kiwiland gains Sydney and the Sydney-bound plant/power; full control sweeps every NSW facility; recapture returns them", () => {
  const base = ensureSupplyState(recomputeRegionControl(emuWorld()).world);
  const emu0 = controlledSources(base, "Emutopia");
  assert.deepEqual(emu0.cities.map((city) => [city.id, city.yield]), [["key-canberra", 27], ["key-sydney", 30], ["key-darwin", 28]]);
  assert.equal(emu0.cityYield, 85);
  assert.equal(emu0.facilityYield, 40, "Sydney factory 20 + Sydney power 10 + Darwin power 10");
  assert.equal(emu0.dailyYield, 125);
  assert.equal(emu0.manpowerContribution, 5000);
  const kiw0 = controlledSources(base, "Kiwiland");
  assert.deepEqual(kiw0.cities.map((city) => [city.id, city.yield]), [["key-hamilton", 28], ["key-tauranga", 26], ["key-wellington", 29]]);
  assert.equal(kiw0.cityYield, 83);
  assert.equal(kiw0.facilityYield, 30, "Tauranga factory 20 + Wellington power 10");
  assert.equal(kiw0.dailyYield, 113);
  assert.equal(kiw0.manpowerContribution, 4000);
  const kag0 = controlledSources(base, "Kaguland");
  assert.deepEqual(kag0.cities.map((city) => [city.id, city.yield]), [["key-driftwood", 26]], "Driftwood Landing 50k yields 26");
  assert.equal(kag0.dailyYield, 26);
  assert.equal(kag0.manpowerContribution, 500);

  // Kiwiland takes Sydney only: NSW is contested. Each side keeps what it holds:
  // Sydney-bound plant (20) + power (10) go to Kiwiland; Canberra Office and
  // Darwin's power (10) stay with Emutopia.
  const contestedWorld = applyCaptureControl(base, { targetId: "key-sydney", captor: "Kiwiland", byUnitId: "kiw-1", date: "2016-02-01", round: 2 }).world;
  const emu1 = controlledSources(contestedWorld, "Emutopia");
  const kiw1 = controlledSources(contestedWorld, "Kiwiland");
  assert.deepEqual(emu1.cities.map((city) => [city.id, city.yield]), [["key-canberra", 27], ["key-darwin", 28]], "Emutopia keeps Canberra and Darwin");
  assert.deepEqual(emu1.facilities.map((facility) => [facility.tokenId, facility.yield, facility.keyId ?? ""]), [["tok-darwin-power", 10, ""]], "only Darwin's power still yields to Emutopia in NSW");
  assert.equal(emu1.cityYield, 55);
  assert.equal(emu1.facilityYield, 10);
  assert.equal(emu1.dailyYield, 65);
  assert.equal(emu1.manpowerContribution, 2500, "Canberra 100k + Darwin 150k = 2,500");
  assert.deepEqual(kiw1.cities.map((city) => [city.id, city.yield]), [["key-sydney", 30], ["key-hamilton", 28], ["key-tauranga", 26], ["key-wellington", 29]], "Kiwiland adds Sydney (30)");
  assert.deepEqual(kiw1.facilities.map((facility) => [facility.tokenId, facility.yield, facility.keyId ?? ""]).sort(), [
    ["tok-sydney-plant", 20, "key-sydney"],
    ["tok-sydney-power", 10, "key-sydney"],
    ["tok-tauranga-plant", 20, ""],
    ["tok-wellington-power", 10, ""],
  ].sort());
  assert.equal(kiw1.cityYield, 113);
  assert.equal(kiw1.facilityYield, 60, "Tauranga 20 + Wellington power 10 + Sydney plant 20 + Sydney power 10");
  assert.equal(kiw1.dailyYield, 173);
  assert.equal(kiw1.manpowerContribution, 6500);
  const emuState1 = ensureSupplyState(contestedWorld).supply.Emutopia;
  assert.equal(emuState1.dailyYield, 65, "tick state follows the contested split");
  assert.equal(ensureSupplyState(contestedWorld).supply.Kiwiland.dailyYield, 173);

  // Full control: Kiwiland also takes Canberra. Every NSW facility follows the
  // controller; Emutopia keeps only Darwin (28 + 10 power).
  const fullWorld = applyCaptureControl(contestedWorld, { targetId: "key-canberra", captor: "Kiwiland", byUnitId: "kiw-2", date: "2016-02-02", round: 3 }).world;
  const emu2 = controlledSources(fullWorld, "Emutopia");
  const kiw2 = controlledSources(fullWorld, "Kiwiland");
  assert.deepEqual(emu2.cities.map((city) => [city.id, city.yield]), [["key-darwin", 28]]);
  assert.deepEqual(emu2.facilities.map((facility) => [facility.tokenId, facility.yield]), [["tok-darwin-power", 10]]);
  assert.equal(emu2.cityYield, 28);
  assert.equal(emu2.facilityYield, 10);
  assert.equal(emu2.dailyYield, 38);
  assert.equal(emu2.manpowerContribution, 1500);
  assert.deepEqual(kiw2.cities.map((city) => [city.id, city.yield]), [["key-canberra", 27], ["key-sydney", 30], ["key-hamilton", 28], ["key-tauranga", 26], ["key-wellington", 29]]);
  assert.equal(kiw2.cityYield, 140, "83 + Canberra 27 + Sydney 30");
  assert.equal(kiw2.facilityYield, 60, "Sydney factory 20 + Sydney power 10 + Tauranga factory 20 + Wellington power 10 (Canberra Office/Welfare yield no supply)");
  assert.equal(kiw2.dailyYield, 200);
  assert.equal(kiw2.manpowerContribution, 7500, "Kiwiland now holds 400k + 100k + 250k people = 7,500");
  const kiwState = ensureSupplyState(fullWorld).supply.Kiwiland;
  assert.equal(kiwState.dailyYield, 200);
  assert.equal(kiwState.cityCount, undefined);
  assert.equal(ensureSupplyState(fullWorld).supply.Emutopia.dailyYield, 38);
  // The yield tick moves the stock with the new yields (no units in this fixture).
  const ticked = advanceSupply(fullWorld, { elapsedDays: 1, fromDate: "2016-02-02", toDate: "2016-02-03", date: "2016-02-03", round: 4 });
  assert.equal(ticked.world.supply.Kiwiland.dailyYield, 200);
  assert.equal(ticked.world.supply.Kiwiland.manpowerPool, 4000 + (7500 - 4000), "pool moves by the controlled contribution delta");
  assert.equal(ticked.world.supply.Kiwiland.manpowerBase, 7500);
  assert.equal(ticked.world.supply.Emutopia.manpowerBase, 1500);
  assert.equal(ticked.world.supply.Emutopia.manpowerPool, 5000 + (1500 - 5000));

  // Recapture: Emutopia takes Sydney and Canberra back; yields return to the
  // baseline split (no units, so the whole supply state returns to baseline).
  const back1 = applyCaptureControl(fullWorld, { targetId: "key-sydney", captor: "Emutopia", byUnitId: "emu-1", date: "2016-02-04", round: 5 }).world;
  const midEmu = controlledSources(back1, "Emutopia");
  const midKiw = controlledSources(back1, "Kiwiland");
  // Emutopia now holds Sydney + Darwin (58 city: 30 + 28; Canberra stays
  // Kiwiland's) and Sydney's plant + power plus Darwin's power (40 facility)
  // = 98. Kiwiland holds Hamilton, Tauranga, Wellington and Canberra (110
  // city) with Tauranga's plant and Wellington's power (30 facility) = 140.
  // Canberra has no yielding facility.
  assert.equal(midEmu.dailyYield, 98);
  assert.equal(midEmu.cityYield, 58);
  assert.equal(midEmu.facilityYield, 40);
  assert.deepEqual(midEmu.cities.map((city) => city.id), ["key-sydney", "key-darwin"]);
  assert.equal(midKiw.dailyYield, 140);
  assert.equal(midKiw.cityYield, 110);
  assert.equal(midKiw.facilityYield, 30);
  assert.deepEqual(midKiw.cities.map((city) => city.id), ["key-canberra", "key-hamilton", "key-tauranga", "key-wellington"]);
  const back2 = applyCaptureControl(back1, { targetId: "key-canberra", captor: "Emutopia", byUnitId: "emu-2", date: "2016-02-05", round: 6 }).world;
  const emuBack = controlledSources(back2, "Emutopia");
  const kiwBack = controlledSources(back2, "Kiwiland");
  assert.equal(emuBack.dailyYield, 125);
  assert.equal(emuBack.cityYield, 85);
  assert.equal(emuBack.facilityYield, 40);
  assert.equal(emuBack.manpowerContribution, 5000);
  assert.equal(kiwBack.dailyYield, 113);
  assert.equal(kiwBack.cityYield, 83);
  assert.equal(kiwBack.facilityYield, 30);
  assert.equal(kiwBack.manpowerContribution, 4000);
});

// ---- allied supply draw fixture (Aland short of supply, Borland friendly host) ----

const ALLIED_AGREEMENT = { id: "ally-aland-borland", type: "alliance", status: "active", parties: ["Aland", "Borland"] };
let alliedUnitCounter = 0;
const alliedWorld = ({ units, grants, hostUnits } = {}) => ({
  ownerCodes: ["Aland", "Borland"],
  keySettlements: {
    "N-A": [{ id: "key-a", name: "Alder", regionId: "N-A", kind: "city", city: "Alder", lng: 1, lat: 1, population: 0, administrative: true, ownerCode: "Aland" }],
    "N-B": [{ id: "key-b", name: "Boral", regionId: "N-B", kind: "city", city: "Boral", lng: 5, lat: 5, population: 200000, administrative: true, ownerCode: "Borland" }],
  },
  regionOwnershipOverrides: { "N-A": "Aland", "N-B": "Borland" },
  agreements: [ALLIED_AGREEMENT],
  supplyRules: { version: 1, startingStockMultiplier: 3, startingStockOverrides: { Aland: 0, Borland: 600 }, startingManpowerOverrides: { Aland: 1000, Borland: 5000 } },
  supply: {
    Aland: { stock: 0, cap: 75, dailyYield: 25, dailyUpkeep: 50, manpowerPool: 1000, manpowerBase: 1000 },
    Borland: { stock: 600, cap: 600, dailyYield: 29, dailyUpkeep: 0, manpowerPool: 5000, manpowerBase: 5000 },
  },
  // Aland: 5 infantry formations at 10 SP/day each = 50 SP/day upkeep against a
  // 25 SP/day yield (Alder's 0 people -> 25). Borland: no units, 29 SP/day,
  // 600 stock. Both stay in supply except Aland, whose daily shortfall is
  // (50 - 25) / 50 = 0.5.
  units: [
    ...(units ?? Array.from({ length: 5 }, () => {
      alliedUnitCounter += 1;
      return unit(`aland-${alliedUnitCounter}`, "Aland", 1, 1 + alliedUnitCounter * 0.1);
    })),
    ...(hostUnits ?? []),
  ],
  ...(grants ? { logisticsAccess: grants } : {}),
});

test("D3 allied supply draw: covers a shortfall up to supplyShare/day, debits host stock, records alliedReceived/alliedDraw/alliedGiven; share 0 / no supply scope / non-grantee / short host draw nothing; revoke stops it; no grants = old tick unchanged", () => {
  const friendly = alliedWorld();
  // Baseline: no grants -> Aland short 0.5, stock 0, readiness 100 -> 80 after a day; no allied fields.
  const plain = advanceSupply(friendly, { elapsedDays: 1, fromDate: "2026-01-04", toDate: "2026-01-05", date: "2026-01-05", round: 2 });
  assert.equal(plain.world.supply.Aland.stock, 0);
  assert.equal(plain.world.supply.Aland.shortfall, 0.5);
  assert.equal(plain.world.supply.Aland.readiness, undefined);
  for (const unitRow of plain.world.units.filter((entry) => entry.ownerCode === "Aland")) {
    assert.equal(unitRow.readiness, 80, "shortfall 0.5 costs 40 x 0.5 = 20 readiness");
    assert.equal(unitRow.supplyState, "shortfall");
  }
  assert.equal(Object.prototype.hasOwnProperty.call(plain.world.supply.Aland, "alliedReceived"), false, "no alliedReceived without a grant");
  assert.equal(Object.prototype.hasOwnProperty.call(plain.world.supply.Aland, "alliedDraw"), false, "no alliedDraw without a grant");
  assert.equal(Object.prototype.hasOwnProperty.call(plain.world.supply.Borland, "alliedGiven"), false, "no alliedGiven without a grant");
  assert.equal(plain.world.supply.Borland.stock, 600);
  assert.equal(plain.events.length, 1, "one shortfall event for Aland");

  // Grant 30 SP/day (more than the 25 SP/day shortfall): covers it fully.
  const granted = grantLogisticsAccess(friendly, { grantor: "Borland", grantee: "Aland", scopes: ["supply"], supplyShare: 30, date: "2026-01-05", round: 2 });
  assert.equal(granted.ok, true);
  assert.equal(granted.grant.grantor, "Borland");
  assert.equal(granted.grant.grantee, "Aland");
  const covered = advanceSupply(granted.world, { elapsedDays: 1, fromDate: "2026-01-04", toDate: "2026-01-05", date: "2026-01-05", round: 2 });
  assert.equal(covered.world.supply.Aland.alliedReceived, 25, "draw stops at the unmet requirement: required 50 - available 25 = 25");
  assert.deepEqual(covered.world.supply.Aland.alliedDraw, { Borland: 25 });
  assert.equal(covered.world.supply.Aland.shortfall, 0, "allied supply clears the shortfall");
  assert.equal(covered.world.supply.Aland.stock, 0);
  assert.equal(covered.world.supply.Borland.stock, 575, "host stock is debited by the 25 SP actually drawn (600 - 25; the host's own 29 yield is capped at 600)");
  assert.deepEqual(covered.world.supply.Borland.alliedGiven, { Aland: 25 });
  assert.equal(covered.world.supply.Borland.alliedReceived, undefined, "the host receives nothing");
  for (const unitRow of covered.world.units.filter((entry) => entry.ownerCode === "Aland")) {
    assert.equal(unitRow.readiness, 100, "fully supplied units recover instead of losing readiness (clamped at 100)");
    assert.equal(unitRow.supplyState, "supplied");
  }
  assert.equal(covered.events.length, 0, "no shortfall event when allied supply covers the gap");

  // Partial allowance: 10 SP/day covers only 10 of the 25 needed.
  const partial = grantLogisticsAccess(friendly, { grantor: "Borland", grantee: "Aland", scopes: ["supply"], supplyShare: 10, date: "2026-01-05", round: 2 });
  assert.equal(partial.ok, true);
  const half = advanceSupply(partial.world, { elapsedDays: 1, fromDate: "2026-01-04", toDate: "2026-01-05", date: "2026-01-05", round: 2 });
  assert.equal(half.world.supply.Aland.alliedReceived, 10, "drawn up to supplyShare x dt = 10");
  assert.deepEqual(half.world.supply.Aland.alliedDraw, { Borland: 10 });
  assert.equal(half.world.supply.Aland.shortfall, 0.3, "(50 - 35) / 50 = 0.3 remains");
  assert.equal(half.world.supply.Borland.stock, 590, "host debited 10");
  assert.deepEqual(half.world.supply.Borland.alliedGiven, { Aland: 10 });
  for (const unitRow of half.world.units.filter((entry) => entry.ownerCode === "Aland")) {
    assert.equal(unitRow.readiness, 88, "readiness 100 - 40 x 0.3 = 88");
    assert.equal(unitRow.supplyState, "shortfall");
  }
  assert.equal(half.events.some((entry) => entry.code === "SUPPLY_SHORTFALL"), true, "still in shortfall: event emitted");

  // Multi-day tick: allowance scales with dt (0.5 day -> at most 5 SP drawn).
  const halfDay = advanceSupply(partial.world, { elapsedDays: 0.5, fromDate: "2026-01-04", toDate: "2026-01-04", date: "2026-01-04", round: 2 });
  // 0.5 day: Aland available 12.5 vs required 25 -> needs 12.5; allowance 10 x 0.5 = 5.
  assert.equal(halfDay.world.supply.Aland.alliedReceived, 5);
  assert.deepEqual(halfDay.world.supply.Aland.alliedDraw, { Borland: 5 });
  assert.equal(halfDay.world.supply.Aland.shortfall, 0.3, "remaining shortfall (25 - 12.5 - 5) / 25 = 0.3");
  assert.equal(halfDay.world.supply.Borland.stock, 595);

  // Port-only grant with a big allowance: no supply scope -> no draw.
  const portOnly = grantLogisticsAccess(friendly, { grantor: "Borland", grantee: "Aland", scopes: ["ports", "airfields"], supplyShare: 100, date: "2026-01-05", round: 2 });
  assert.equal(portOnly.ok, true);
  const portTick = advanceSupply(portOnly.world, { elapsedDays: 1, fromDate: "2026-01-04", toDate: "2026-01-05", date: "2026-01-05", round: 2 });
  assert.equal(portTick.world.supply.Aland.alliedReceived, undefined, "ports-only grant draws no supply");
  assert.equal(portTick.world.supply.Aland.shortfall, 0.5);
  assert.equal(portTick.world.supply.Borland.stock, 600);
  // Supply scope with zero share: no draw either.
  const zeroShare = grantLogisticsAccess(friendly, { grantor: "Borland", grantee: "Aland", scopes: ["supply"], supplyShare: 0, date: "2026-01-05", round: 2 });
  assert.equal(zeroShare.ok, true);
  const zeroTick = advanceSupply(zeroShare.world, { elapsedDays: 1, fromDate: "2026-01-04", toDate: "2026-01-05", date: "2026-01-05", round: 2 });
  assert.equal(zeroTick.world.supply.Aland.alliedReceived, undefined, "zero allowance draws nothing");
  assert.equal(zeroTick.world.supply.Aland.shortfall, 0.5);

  // A grant to a third party does not benefit Aland.
  const thirdParty = { ...alliedWorld(), logisticsAccess: [{ id: "la-borland-cisland-1", grantor: "Borland", grantee: "Cisland", scopes: ["supply"], targets: "all", supplyShare: 100, since: "2026-01-05" }] };
  const thirdTick = advanceSupply(thirdParty, { elapsedDays: 1, fromDate: "2026-01-04", toDate: "2026-01-05", date: "2026-01-05", round: 2 });
  assert.equal(thirdTick.world.supply.Aland.alliedReceived, undefined, "a grant only benefits the named grantee");
  assert.equal(thirdTick.world.supply.Aland.shortfall, 0.5);
  assert.equal(thirdTick.world.supply.Borland.stock, 600);

  // A host that is itself short cannot give.
  const shortHost = alliedWorld({ hostUnits: Array.from({ length: 25 }, (_, index) => unit(`borland-${index}`, "Borland", 5, 5 + index * 0.05)), grants: [{ id: "la-borland-aland-1", grantor: "Borland", grantee: "Aland", scopes: ["supply"], targets: "all", supplyShare: 30, since: "2026-01-05" }] });
  shortHost.supply.Borland.stock = 0;
  const shortHostTick = advanceSupply(shortHost, { elapsedDays: 1, fromDate: "2026-01-04", toDate: "2026-01-05", date: "2026-01-05", round: 2 });
  assert.ok(shortHostTick.world.supply.Borland.shortfall > 0, "the host is in shortfall itself");
  assert.equal(shortHostTick.world.supply.Aland.alliedReceived, undefined, "a short host gives nothing");
  assert.equal(shortHostTick.world.supply.Aland.shortfall, 0.5);

  // Revoke: the draw stops on the next tick and the allied fields disappear.
  const revoked = revokeLogisticsAccess(partial.world, { grantId: partial.grant.id, actor: "Borland", date: "2026-01-06" });
  assert.equal(revoked.ok, true);
  assert.equal(revoked.grant.revokedAt, "2026-01-06");
  const afterRevoke = advanceSupply(revoked.world, { elapsedDays: 1, fromDate: "2026-01-05", toDate: "2026-01-06", date: "2026-01-06", round: 3 });
  assert.equal(Object.prototype.hasOwnProperty.call(afterRevoke.world.supply.Aland, "alliedReceived"), false, "revoke stops the draw and drops the stale allied fields");
  assert.equal(Object.prototype.hasOwnProperty.call(afterRevoke.world.supply.Aland, "alliedDraw"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(afterRevoke.world.supply.Borland, "alliedGiven"), false);
  assert.equal(afterRevoke.world.supply.Aland.shortfall, 0.5);
  assert.equal(afterRevoke.world.supply.Borland.stock, 600, "host stock is not debited after revoke");
  assert.equal(grantedSupplyFor(revoked.world, "Aland").length, 0);
});

// ===========================================================================
// E. Allied access: grants, revoke, validation, no friendly fire / capture
// ===========================================================================

test("E1 logistics access grant/revoke validation and lifecycle: self, non-friendly, bad scope/share/targets, non-grantor revoke, idempotent re-grant, replacement, active lists, summary and friendly candidates", () => {
  const base = recomputeRegionControl(emuWorld({ agreements: [EMU_ALLY] })).world;
  const frozen = JSON.stringify(base);
  const grant = (over = {}) => grantLogisticsAccess(base, { grantor: "Emutopia", grantee: "Kaguland", scopes: ["ports", "supply"], supplyShare: 25, date: "2016-02-01", round: 2, ...over });

  // Validation refusals.
  assert.deepEqual(grant({ grantee: "Emutopia" }), { ok: false, error: "samePolity" });
  assert.equal(LOGISTICS_ACCESS_MESSAGES.samePolity, "A country cannot grant logistics access to itself.");
  assert.deepEqual(grant({ grantee: "Kiwiland" }), { ok: false, error: "notFriendly" }, "non-friendly grantee refused");
  assert.deepEqual(grant({ grantor: "" }), { ok: false, error: "noGrantor" });
  assert.deepEqual(grant({ grantee: "" }), { ok: false, error: "noGrantee" });
  assert.deepEqual(grant({ scopes: [] }), { ok: false, error: "noScopes" });
  assert.deepEqual(grant({ scopes: ["teleport"] }), { ok: false, error: "badScope" });
  assert.deepEqual(grant({ scopes: "ports" }), { ok: false, error: "noScopes" });
  assert.deepEqual(grant({ supplyShare: -1 }), { ok: false, error: "badShare" });
  assert.deepEqual(grant({ supplyShare: 501 }), { ok: false, error: "badShare" });
  assert.deepEqual(grant({ supplyShare: "lots" }), { ok: false, error: "badShare" });
  assert.deepEqual(grant({ targets: 42 }), { ok: false, error: "badTargets" });
  assert.equal(JSON.stringify(base), frozen, "no refusal mutated the input world");
  assert.equal(base.logisticsAccess, undefined);

  // Valid grant: normalised scopes (canonical order, de-duplicated), default
  // targets "all", allowance, since date, deterministic id.
  const made = grant({ scopes: ["supply", "ports", "supply"] });
  assert.equal(made.ok, true);
  assert.equal(made.world.logisticsAccess.length, 1);
  assert.deepEqual(made.grant, {
    id: "la-emutopia-kaguland-1",
    grantor: "Emutopia",
    grantee: "Kaguland",
    scopes: ["ports", "supply"],
    targets: "all",
    supplyShare: 25,
    since: "2016-02-01",
  });
  assert.equal(JSON.stringify(base), frozen, "grant never mutates its input");
  assert.equal(activeLogisticsGrants(made.world, { grantee: "Kaguland" }).length, 1);
  assert.equal(activeLogisticsGrants(made.world, { grantee: "Kiwiland" }).length, 0, "only the named grantee benefits");
  assert.equal(activeLogisticsGrants(made.world, { grantee: "Kaguland", scope: "ports" }).length, 1);
  assert.equal(activeLogisticsGrants(made.world, { grantee: "Kaguland", scope: "airfields" }).length, 0);
  assert.equal(hasAccess(made.world, "Kaguland", "ports"), true);
  assert.equal(hasAccess(made.world, "Kaguland", "supply"), true);
  assert.equal(hasAccess(made.world, "Kaguland", "airfields"), false);
  assert.equal(hasAccess(made.world, "Kiwiland"), false, "no default access");
  assert.deepEqual(grantedSupplyFor(made.world, "Kaguland").map((entry) => [entry.id, entry.grantor, entry.supplyShare]), [["la-emutopia-kaguland-1", "Emutopia", 25]]);
  assert.deepEqual(grantedSupplyFor(made.world, "Kiwiland"), []);
  assert.deepEqual(grantedSupplyFor(made.world, "Emutopia"), [], "the grantor does not draw from itself");

  const kagSummary = logisticsAccessSummary(made.world, "Kaguland");
  assert.equal(kagSummary.granted.length, 0);
  assert.equal(kagSummary.received.length, 1);
  assert.equal(kagSummary.ports, true);
  assert.equal(kagSummary.supply, true);
  assert.equal(kagSummary.airfields, false);
  assert.equal(kagSummary.depots, false);
  assert.equal(kagSummary.supplyShareReceived, 25);
  assert.equal(kagSummary.supplyShareGiven, 0);
  const emuSummary = logisticsAccessSummary(made.world, "Emutopia");
  assert.equal(emuSummary.granted.length, 1);
  assert.equal(emuSummary.received.length, 0);
  assert.equal(emuSummary.ports, false, "the grantor does not receive its own grant's scopes");
  assert.equal(emuSummary.supplyShareGiven, 25);
  assert.equal(emuSummary.supplyShareReceived, 0);
  assert.deepEqual(friendlyPolitiesFor(base, "Emutopia"), ["Kaguland"], "alliance partner is a candidate");
  assert.deepEqual(friendlyPolitiesFor(base, "Kiwiland"), [], "no friendly partner for Kiwiland in this fixture");

  // Idempotent re-grant with identical terms (on the world that holds the grant).
  const same = grantLogisticsAccess(made.world, { grantor: "Emutopia", grantee: "Kaguland", scopes: ["ports", "supply"], supplyShare: 25, date: "2016-02-01", round: 2 });
  assert.equal(same.ok, true);
  assert.equal(same.existing, true);
  assert.equal(same.grant.id, "la-emutopia-kaguland-1");
  assert.equal(same.world.logisticsAccess.length, 1);
  assert.deepEqual(same.world.logisticsAccess, made.world.logisticsAccess);

  // Re-granting with a new allowance revokes the old record and appends a new one.
  const changed = grantLogisticsAccess(made.world, { grantor: "Emutopia", grantee: "Kaguland", scopes: ["ports", "supply"], supplyShare: 40, date: "2016-02-01", round: 2 });
  assert.equal(changed.ok, true);
  assert.equal(changed.existing, undefined);
  assert.equal(changed.grant.id, "la-emutopia-kaguland-2");
  assert.equal(changed.grant.supplyShare, 40);
  assert.equal(changed.world.logisticsAccess.length, 2);
  assert.equal(changed.world.logisticsAccess[0].revokedAt, "2016-02-01", "old grant revoked at the replacement date");
  assert.deepEqual(activeLogisticsGrants(changed.world).map((entry) => [entry.id, entry.supplyShare]), [["la-emutopia-kaguland-2", 40]]);
  assert.deepEqual(grantedSupplyFor(changed.world, "Kaguland").map((entry) => entry.supplyShare), [40]);

  // Revoke: only the grantor; unknown id; idempotent second revoke.
  assert.deepEqual(revokeLogisticsAccess(changed.world, { grantId: "la-emutopia-kaguland-2", actor: "Kaguland", date: "2016-02-02" }), { ok: false, error: "notGrantor" }, "the grantee cannot revoke");
  assert.deepEqual(revokeLogisticsAccess(changed.world, { grantId: "la-emutopia-kaguland-2", actor: "Kiwiland", date: "2016-02-02" }), { ok: false, error: "notGrantor" }, "a third party cannot revoke");
  assert.deepEqual(revokeLogisticsAccess(changed.world, { grantId: "la-nope", actor: "Emutopia", date: "2016-02-02" }), { ok: false, error: "grantNotFound" });
  const revoked = revokeLogisticsAccess(changed.world, { grantId: "la-emutopia-kaguland-2", actor: "emutopia", date: "2016-02-02" });
  assert.equal(revoked.ok, true);
  assert.equal(revoked.grant.revokedAt, "2016-02-02", "revoke stamps revokedAt");
  assert.equal(activeLogisticsGrants(revoked.world).length, 0, "no active grants after revoke");
  assert.equal(activeLogisticsGrants(revoked.world, { grantee: "Kaguland" }).length, 0);
  assert.deepEqual(grantedSupplyFor(revoked.world, "Kaguland"), []);
  assert.equal(logisticsAccessSummary(revoked.world, "Kaguland").supply, false);
  assert.equal(logisticsAccessSummary(revoked.world, "Emutopia").supplyShareGiven, 0);
  const again = revokeLogisticsAccess(revoked.world, { grantId: "la-emutopia-kaguland-2", actor: "Emutopia", date: "2016-02-03" });
  assert.equal(again.ok, true);
  assert.equal(again.alreadyRevoked, true);
  assert.deepEqual(again.world.logisticsAccess, revoked.world.logisticsAccess, "second revoke is idempotent");

  // Normalizer: invalid entries dropped, ids generated, revokedAt/terms kept.
  const normalized = normalizeLogisticsAccess([
    { grantor: "Emutopia", grantee: "Kaguland", scopes: ["ports", "bogus"], supplyShare: 9999, targets: ["port-x", "port-x"] },
    { grantor: "Emutopia", grantee: "Kaguland", scopes: ["ports", "missing"] },
    null,
    { grantee: "Kaguland", scopes: ["ports"] },
    { grantor: "Emutopia", grantee: "Kaguland", scopes: [], revokedAt: "2016-01-01" },
    { grantor: "Kiwiland", grantee: "Kaguland", scopes: ["supply"], supplyShare: 5, targets: "all", revokedAt: "2016-01-02", terms: " old " },
  ]);
  assert.equal(normalized.length, 3, "entries with a grantor, grantee and at least one valid scope survive; null, grantor-less and scope-less entries are dropped");
  assert.equal(normalized[0].grantor, "Emutopia");
  assert.deepEqual(normalized[0].scopes, ["ports"], "unknown scopes are dropped in normalize mode");
  assert.equal(normalized[0].supplyShare, 500, "share clamped to 500 in normalize mode");
  assert.deepEqual(normalized[0].targets, ["port-x"], "targets de-duplicated");
  assert.equal(normalized[0].id, "la-emutopia-kaguland-1", "missing id generated");
  assert.equal(normalized[1].id, "la-emutopia-kaguland-2", "colliding generated id increments");
  assert.equal(normalized[1].supplyShare, 0);
  assert.equal(normalized[2].grantor, "Kiwiland");
  assert.equal(normalized[2].revokedAt, "2016-01-02", "revokedAt is kept");
  assert.equal(normalized[2].terms, "old", "terms are trimmed and kept");

  // Every message is a non-empty player sentence.
  for (const [key, value] of Object.entries(LOGISTICS_ACCESS_MESSAGES)) {
    assert.equal(typeof value, "string", key);
    assert.ok(value.length > 5, key);
    assert.doesNotMatch(value, /[a-z]+_[a-z]+/, `${key} has no internal id`);
  }
});

test("E2 no friendly fire: allied and co-belligerent sites are refused as capture targets (own site refused), no war is opened, and default access stays empty", () => {
  const allied = recomputeRegionControl(emuWorld({ agreements: [EMU_ALLY], units: [unit("emu-1", "Emutopia", 30, 27)] })).world;
  const frozen = JSON.stringify(allied);
  assert.equal(areFriendly(allied, "Emutopia", "Kaguland"), true);
  assert.equal(unitMapCaptureBlockReason(unitOf(allied, "emu-1"), "Emutopia", "key-driftwood", allied), "friendlySite", "an ally's key is not a capture target");
  assert.equal(unitMapCaptureBlockReason(unitOf(allied, "emu-1"), "Emutopia", "marker-office-driftwood", allied), "friendlySite", "an ally's economy site is not a capture target");
  assert.equal(unitMapCaptureBlockReason(unitOf(allied, "emu-1"), "Emutopia", "key-wellington", allied), "", "an enemy at war is a valid target");
  const refused = applyUnitCaptureOrder(allied, { unitId: "emu-1", targetId: "key-driftwood", player: "Emutopia", gameDate: "2016-02-01", round: 2, confirmWar: true });
  assert.equal(refused.ok, false);
  assert.equal(refused.error, UNIT_MAP_ORDER_MESSAGES.friendlySite);
  assert.equal(refused.needsWarConfirmation, undefined, "no war dialog is offered for an ally");
  assert.equal(refused.world, undefined);
  assert.equal(JSON.stringify(allied), frozen, "refusing a friendly target changes nothing");

  // Co-belligerents on the same side of an active war are friendly too.
  const co = recomputeRegionControl(emuWorld({
    wars: [{ id: "war-co", status: "active", sideA: ["Emutopia", "Kaguland"], sideB: ["Kiwiland"], startedDate: "2016-02-01" }],
    units: [unit("emu-1", "Emutopia", 30, 27)],
  })).world;
  assert.equal(areFriendly(co, "Emutopia", "Kaguland"), true);
  assert.equal(warBetween(co, "Emutopia", "Kaguland"), null, "co-belligerents are never at war with each other");
  assert.equal(unitMapCaptureBlockReason(unitOf(co, "emu-1"), "Emutopia", "key-driftwood", co), "friendlySite");
  assert.equal(unitMapCaptureBlockReason(unitOf(co, "emu-1"), "Emutopia", "key-wellington", co), "", "the common enemy is still a valid target");
  const coWar = applyUnitCaptureOrder(co, { unitId: "emu-1", targetId: "key-wellington", player: "Emutopia", gameDate: "2016-02-01", round: 2 });
  assert.equal(coWar.ok, true, "already at war with Kiwiland: no confirmation");
  assert.equal(coWar.warOpened, null, "no second war record");
  assert.equal(coWar.world.wars.length, 1);

  // Own key, own port and own economy site are refused.
  const atWar = recomputeRegionControl(emuWorld({ wars: [TINY_WAR], units: [unit("emu-1", "Emutopia", 30, 27)] })).world;
  assert.equal(unitMapCaptureBlockReason(unitOf(atWar, "emu-1"), "Emutopia", "key-canberra", atWar), "ownSite");
  assert.equal(unitMapCaptureBlockReason(unitOf(atWar, "emu-1"), "Emutopia", "marker-plant-sydney", atWar), "ownSite");
  assert.equal(unitMapCaptureBlockReason(unitOf(atWar, "emu-1"), "Emutopia", "marker-port-darwin", atWar), "ownSite");
  const own = applyUnitCaptureOrder(atWar, { unitId: "emu-1", targetId: "key-canberra", player: "Emutopia", gameDate: "2016-02-01", round: 2 });
  assert.equal(own.ok, false);
  assert.equal(own.error, UNIT_MAP_ORDER_MESSAGES.ownSite);

  // Default access: no grants on a fresh world; no query reports access.
  for (const world of [allied, co, atWar]) {
    assert.equal(activeLogisticsGrants(world).length, 0);
    assert.equal(hasAccess(world, "Emutopia"), false);
    assert.deepEqual(grantedSupplyFor(world, "Emutopia"), []);
    assert.deepEqual(logisticsAccessSummary(world, "Emutopia").received, []);
    assert.equal(logisticsAccessSummary(world, "Emutopia").ports, false);
    assert.equal(logisticsAccessSummary(world, "Emutopia").supplyShareReceived, 0);
  }
  // A grant cannot be made to a non-friendly polity even when the would-be
  // grantor has an alliance with someone else.
  const nonFriendly = grantLogisticsAccess(allied, { grantor: "Emutopia", grantee: "Kiwiland", scopes: ["ports"], date: "2016-02-01" });
  assert.deepEqual(nonFriendly, { ok: false, error: "notFriendly" });
  assert.equal(allied.logisticsAccess, undefined, "the refused grant did not touch the world");
});

// ===========================================================================
// F. Save/normalizer round-trip, determinism, sub-day consistency, performance
// ===========================================================================

test("F1 normalizeWorldState round-trip keeps siteCaptures, regionControl, key controller fields, capture orders, logisticsAccess and controlRights; save/reload mid-capture resumes exactly", () => {
  // Mid-capture world at 24 h (0.5 day + 1 day) on the Tiny-like world with an
  // allied-access grant on a friendly Emutopia-shaped world for the extra fields.
  const start = tinyWorld({ units: [tinyRedUnit()], wars: [TINY_WAR] });
  const made = captureOrder(start);
  const half = resolve(made.world, 0.5);
  const mid = resolve(half.world, 1, { date: "2026-01-08", toDate: "2026-01-08", round: 4 });
  assert.equal(mid.world.siteCaptures.length, 1);
  assert.equal(mid.world.siteCaptures[0].progressHours, 36, "0.5 day + 1 day = 36 h");
  const midUnit = unitOf(mid.world, "red-1");
  assert.equal(midUnit.status, "capturing");
  assert.equal(midUnit.posture, "holding");

  const normalized = normalizeWorldState(clone(mid.world));
  assert.equal(normalized.siteCaptures.length, 1, "siteCaptures survive normalization");
  const job = normalized.siteCaptures[0];
  for (const field of ["id", "targetId", "targetKind", "siteKind", "siteName", "regionId", "captor", "byUnitId", "explicit", "paused"]) {
    assert.deepEqual(job[field], mid.world.siteCaptures[0][field], `normalize keeps siteCaptures[0].${field}`);
  }
  assert.equal(job.progressHours, 36, "progress survives normalization");
  assert.equal(job.requiredHours, 48);
  assert.equal(typeof job.lastDate, "string");

  // Capture order keeps every field through normalizePendingUnitOrders,
  // normalizeWorldState and pruneSatisfiedUnitOrders (never treated as an
  // arrived Move, even with the formation camped on the target).
  const order = made.order;
  const normalizedOrders = normalizePendingUnitOrders([order]);
  assert.equal(normalizedOrders.length, 1);
  for (const [field, value] of Object.entries(order)) {
    assert.deepEqual(normalizedOrders[0][field], value, `normalizePendingUnitOrders keeps ${field}`);
  }
  const keptOrder = normalized.pendingUnitOrders.find((entry) => entry.unitId === "red-1");
  assert.ok(keptOrder, "the capture order survives normalizeWorldState");
  assert.equal(keptOrder.kind, "capture");
  for (const field of ["id", "targetId", "targetKind", "targetOwner", "targetLabel", "toLng", "toLat", "issuedAt", "issuedRound"]) {
    assert.deepEqual(keptOrder[field], order[field], `normalizeWorldState keeps order.${field}`);
  }
  const camped = normalized.units.map((entry) => (entry.id === "red-1" ? { ...entry, lng: 3, lat: 15, status: "capturing" } : entry));
  const pruned = pruneSatisfiedUnitOrders(camped, normalized.pendingUnitOrders);
  assert.equal(pruned.some((entry) => entry.unitId === "red-1" && entry.kind === "capture"), true, "prune keeps a Capture order on the target");
  const idleAtSite = normalized.units.map((entry) => (entry.id === "red-1" ? { ...entry, lng: 3, lat: 15, status: "idle" } : entry));
  assert.equal(pruneSatisfiedUnitOrders(idleAtSite, normalized.pendingUnitOrders).some((entry) => entry.kind === "capture"), true, "prune keeps a Capture order even if the unit reads idle");

  // A real JSON save round-trip of the normalized world resumes at 36 h and
  // captures exactly at 48 h with the original captor/unit/date stamps.
  const saved = JSON.parse(JSON.stringify(normalized));
  const reloaded = normalizeWorldState(saved);
  assert.equal(reloaded.siteCaptures[0].progressHours, 36, "reload keeps the mid-capture progress");
  const resumed = resolve(reloaded, 0.5, { date: "2026-01-09", toDate: "2026-01-09", round: 5 });
  assert.equal(keyOf(resumed.world, "key-bluehaven").controller, "Redland", "36 h + 12 h = 48 h completes after reload");
  assert.equal(keyOf(resumed.world, "key-bluehaven").capturedBy, "red-1");
  assert.equal(keyOf(resumed.world, "key-bluehaven").controllerSince, "2026-01-09");
  assert.equal(resumed.world.siteCaptures.length, 0);

  // A contested Emutopia-shaped world + logistics grant + controlRights state.
  // Tick first so the economy tokens carry resolved owners before capture.
  let emu = reconcileControlRights(emuTick(recomputeRegionControl(emuWorld({ agreements: [EMU_ALLY] })).world).world);
  emu = reconcileControlRights(emuCapture(emu, "key-sydney", "Kiwiland", { byUnitId: "kiw-1", date: "2016-02-01", round: 2 }).world);
  const granted = grantLogisticsAccess(emu, { grantor: "Emutopia", grantee: "Kaguland", scopes: ["ports", "supply"], supplyShare: 30, date: "2016-02-01", round: 2 });
  assert.equal(granted.ok, true);
  const rich = normalizeWorldState(clone(granted.world));
  // Keys keep controller/controllerSince/capturedBy and ownerCode.
  const sydneyKey = keyOf(rich, "key-sydney");
  assert.equal(sydneyKey.controller, "Kiwiland");
  assert.equal(sydneyKey.controllerSince, "2016-02-01");
  assert.equal(sydneyKey.capturedBy, "kiw-1");
  assert.equal(sydneyKey.ownerCode, "Emutopia", "ownerCode survives normalization");
  assert.equal(keyOf(rich, "key-canberra").controller, "Emutopia");
  // regionControl fields survive.
  const nsw = regionControlOf(rich, "EMU-NSW");
  assert.equal(nsw.contested, true);
  assert.equal(nsw.controller, "");
  assert.deepEqual(nsw.keyHolders, { "key-canberra": "Emutopia", "key-sydney": "Kiwiland" });
  assert.deepEqual(nsw.holders, ["Emutopia", "Kiwiland"]);
  assert.equal(nsw.sovereignty, "Emutopia");
  assert.equal(rich.regionOwnershipOverrides["EMU-NSW"], "Emutopia");
  // controlRights survives.
  assert.equal(rich.controlRights.keys["key-sydney"], "Kiwiland");
  assert.equal(rich.controlRights.regions["EMU-NSW"], "contested");
  assert.equal(rich.controlRights.sites["marker-plant-sydney"], "Kiwiland");
  assert.equal(rich.controlRights.sites["marker-office-canberra"], "Emutopia");
  // logisticsAccess survives with every field.
  assert.equal(rich.logisticsAccess.length, 1);
  assert.equal(rich.logisticsAccess[0].id, "la-emutopia-kaguland-1");
  assert.equal(rich.logisticsAccess[0].grantee, "Kaguland");
  assert.deepEqual(rich.logisticsAccess[0].scopes, ["ports", "supply"]);
  assert.equal(rich.logisticsAccess[0].supplyShare, 30);
  assert.equal(rich.logisticsAccess[0].since, "2016-02-01");
  assert.deepEqual(activeLogisticsGrants(rich).map((entry) => entry.id), ["la-emutopia-kaguland-1"]);
  // Tokens keep their controller/capturedBy metadata.
  const plantToken = rich.economy.tokens["tok-sydney-plant"];
  assert.equal(plantToken.owner, "Kiwiland");
  assert.equal(plantToken.controller, "Kiwiland");
  assert.equal(plantToken.capturedBy, "Kiwiland");
  // A second normalization is a fixed point for these fields; reconciliation
  // on the reloaded world moves nothing.
  const richAgain = normalizeWorldState(clone(rich));
  assert.deepEqual(richAgain.controlRights, rich.controlRights);
  assert.deepEqual(richAgain.logisticsAccess, rich.logisticsAccess);
  assert.deepEqual(richAgain.siteCaptures, rich.siteCaptures);
  assert.deepEqual(richAgain.regionControl, rich.regionControl);
  assert.deepEqual(reconcileControlRights(rich), rich, "reconciling the reloaded world moves nothing");
  // The reloaded world still ticks the ledger (it had one baseline tick, so
  // the next tick is number 2).
  const ticked = emuTick(rich);
  assert.equal(ticked.active, true);
  assert.equal(ticked.world.economy.ticks, 2);
  assert.equal(ticked.world.economy.lastTickDate, "2016-01-31");
});

test("F2 determinism and sub-day consistency: same world+orders+days+seed is deep-equal; 4 x 6 h equals 1 day and 4 x 12 h equals 2 days for every capture figure", () => {
  const start = tinyWorld({ units: [tinyRedUnit()], wars: [TINY_WAR] });
  const made = captureOrder(start);
  const frozen = JSON.stringify(made.world);

  const runA = resolve(made.world, 0.5);
  const runB = resolve(made.world, 0.5);
  assert.equal(JSON.stringify(made.world), frozen, "resolving never mutates the world it was given");
  assert.deepEqual(runA.world, runB.world, "same world + orders + days + seed => deep-equal world");
  assert.deepEqual(runA.events, runB.events, "deep-equal events");
  assert.deepEqual(runA.reports, runB.reports);
  assert.deepEqual(runA.controlChanges, runB.controlChanges);
  assert.deepEqual(runA.regionChanges, runB.regionChanges);

  // Pre-initialise the supply state (as a running game has it) so the sub-day
  // comparisons measure the capture timers, not first-tick initialisation.
  const prepared = ensureSupplyState(clone(made.world));
  const supplyNumbers = (world) => Object.fromEntries(Object.entries(world.supply).map(([polity, state]) => [polity, {
    stock: state.stock, cap: state.cap, dailyYield: state.dailyYield, dailyUpkeep: state.dailyUpkeep,
    manpowerPool: state.manpowerPool, manpowerBase: state.manpowerBase, shortfall: state.shortfall,
  }]));

  // 4 x 6 h (0.25 day) vs 1 x 24 h (1 day): same progress within micro-step
  // quantisation, same supply figures, same unit state.
  let stepwise = prepared;
  const steps = [];
  const dates = ["2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09"];
  for (let index = 0; index < 4; index += 1) {
    const out = resolve(stepwise, 0.25, { fromDate: dates[index], toDate: dates[index], date: dates[index], round: 3 + index });
    steps.push(out);
    stepwise = out.world;
  }
  // A 0.25-day skip takes 13 micro-steps (0.46 h each: the marching formation
  // sets by-distance stepping), so 4 x 6 h accumulates 23.92 h against 24.0 h
  // in one 24 h skip. Within the documented sub-day tolerance they are equal;
  // every non-timer figure is exact.
  assert.deepEqual(steps.map((out) => out.world.siteCaptures[0]?.progressHours), [5.98, 11.96, 17.94, 23.92], "each 6 h skip adds 5.98 h of quantised progress");
  const oneday = resolve(prepared, 1);
  assert.equal(oneday.world.siteCaptures[0].progressHours, 24);
  for (const field of ["requiredHours", "paused", "targetId", "byUnitId", "explicit", "captor"]) {
    assert.deepEqual(stepwise.siteCaptures[0][field], oneday.world.siteCaptures[0][field], `4 x 6 h equals 1 day for siteCaptures.${field}`);
  }
  assert.ok(Math.abs(stepwise.siteCaptures[0].progressHours - oneday.world.siteCaptures[0].progressHours) <= 0.1, "4 x 6 h equals 1 day within 0.1 h (sub-day tolerance)");
  assert.deepEqual(supplyNumbers(stepwise), supplyNumbers(oneday.world), "4 x 6 h equals 1 day for every supply figure (stock, yield, pool, shortfall)");
  for (const field of ["status", "posture", "lng", "lat", "readiness", "strength", "supplyState"]) {
    assert.deepEqual(unitOf(stepwise, "red-1")[field], unitOf(oneday.world, "red-1")[field], `4 x 6 h equals 1 day for unit red-1.${field}`);
  }

  // 4 x 12 h (0.5 day) vs 2 days: the capture completes in both; the final
  // control state, orders, jobs and units are deep-equal.
  let halfStep = prepared;
  for (let index = 0; index < 4; index += 1) {
    halfStep = resolve(halfStep, 0.5, {
      fromDate: ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08"][index],
      toDate: ["2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09"][index],
      date: ["2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09"][index],
      round: 3 + index,
    }).world;
  }
  const twoday = resolve(prepared, 2, { toDate: "2026-01-09", date: "2026-01-09", round: 6 });
  assert.equal(keyOf(halfStep, "key-bluehaven").controller, "Redland", "4 x 12 h captures Bluehaven");
  assert.equal(keyOf(twoday.world, "key-bluehaven").controller, "Redland", "1 x 2 days captures Bluehaven");
  assert.equal(halfStep.siteCaptures.length, 0);
  assert.equal(twoday.world.siteCaptures.length, 0);
  assert.equal(halfStep.pendingUnitOrders.length, 0);
  assert.equal(twoday.world.pendingUnitOrders.length, 0);
  assert.deepEqual(halfStep.keySettlements, twoday.world.keySettlements, "keys/controllers deep-equal for 4 x 12 h vs 2 days");
  assert.deepEqual(regionControlOf(halfStep, "BLU-W"), regionControlOf(twoday.world, "BLU-W"));
  assert.deepEqual(halfStep.regionOwnershipOverrides, twoday.world.regionOwnershipOverrides);
  assert.deepEqual(halfStep.regionSovereigntyOverrides, twoday.world.regionSovereigntyOverrides);
  for (const field of ["status", "posture", "lng", "lat", "readiness", "strength", "supplyState"]) {
    assert.deepEqual(unitOf(halfStep, "red-1")[field], unitOf(twoday.world, "red-1")[field], `4 x 12 h equals 2 days for unit red-1.${field}`);
  }
  // Both capture chains pay the new yield after control changes within the same
  // skip. The single 2-day skip credits Bluehaven's 360 yield for both days
  // (720 + 720 - 20, capped at 1,080); the 4 x 12 h chain only pays it in its
  // last half-day (720 + 180 - 5 = 895). Manpower pools and bases match.
  assert.equal(halfStep.supply.Redland.dailyYield, 360);
  assert.equal(twoday.world.supply.Redland.dailyYield, 360);
  assert.equal(halfStep.supply.Redland.manpowerBase, 13200);
  assert.equal(twoday.world.supply.Redland.manpowerBase, 13200);
  assert.equal(halfStep.supply.Redland.manpowerPool, 13200);
  assert.equal(twoday.world.supply.Redland.manpowerPool, 13200);
  assert.equal(halfStep.supply.Redland.stock, 895, "old 240 yield for 1.5 days, then 360 for the last 0.5 day");
  assert.equal(twoday.world.supply.Redland.stock, 1080, "360 yield for both days of the single skip");
  assert.equal(halfStep.supply.Blueland.dailyYield, 120);
  assert.equal(twoday.world.supply.Blueland.dailyYield, 120);
  assert.equal(halfStep.supply.Blueland.manpowerPool, 2800);
  assert.equal(twoday.world.supply.Blueland.manpowerPool, 2800);
  assert.equal(halfStep.supply.Blueland.stock, 720);
  assert.equal(twoday.world.supply.Blueland.stock, 720);
  assert.equal(titleOf(twoday, CAPTURE_EVENT_CODES.COMPLETE), "Redland captures Bluehaven");

  // Deterministic auto start: same world => same job id and job order.
  const autoWorld = tinyWorld({ units: [unit("red-a", "Redland", 5, 15), unit("red-b", "Redland", 1, 15)], wars: [TINY_WAR] });
  const autoA = resolve(autoWorld, 0.1);
  const autoB = resolve(autoWorld, 0.1);
  assert.deepEqual(autoA.world.siteCaptures, autoB.world.siteCaptures);
  assert.deepEqual(autoA.events, autoB.events);
});

test("F3 performance: 500-unit / 30-day engine-only skip stays well under 1 s with no capture regression (no key settlements), and the ledger-less path does no capture work", () => {
  // 250 hostile pairs in contact, spaced 200 km apart so only each pair fights:
  // 500 land formations, 30 days, no key settlements (sites = 0).
  const pairs = 250;
  const units = [];
  for (let index = 0; index < pairs; index += 1) {
    const x = index * 20;
    units.push(unit(`red-${index}`, "Redland", x, 0));
    units.push(unit(`blue-${index}`, "Blueland", x, 0.5));
  }
  const world = {
    projection: PROJ,
    wars: [{ id: "war-perf", status: "active", sideA: ["Redland"], sideB: ["Blueland"], startedDate: "2026-01-01" }],
    units,
    pendingUnitOrders: [],
    engagements: [],
    warOpenings: [],
  };
  assert.equal(capturableSites(world).length, 0, "no key settlements => no capture work");
  const started = process.hrtime.bigint();
  const out = resolveOperationalTurn(world, { elapsedDays: 30, fromDate: "2026-01-01", toDate: "2026-01-31", date: "2026-01-31", round: 1, seed: "perf" });
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  assert.equal(out.world.units.length, 500);
  assert.equal(out.world.siteCaptures.length, 0, "a world without sites never grows capture jobs");
  assert.equal(out.world.pendingUnitOrders.length, 0);
  assert.equal(Array.isArray(out.world.engagements), true);
  assert.ok(elapsedMs < 1000, `500-unit/30-day operational skip took ${elapsedMs.toFixed(1)} ms (target <= 1000 ms)`);
  assert.equal(world.units[0].readiness, 100, "input world untouched");
  console.log(`[perf] 500 units x 30 days: ${elapsedMs.toFixed(1)} ms`);
});
