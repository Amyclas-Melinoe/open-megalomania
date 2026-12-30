/*! Open Megalomania — fork: supply, upkeep, readiness and manpower rules tests © 2026 Nicholas Krol, AGPL-3.0-or-later; see LICENSE. */
// Stage 2 supply acceptance tests (spec §5.4 / §5.4.6–5.4.7, contract
// "supply.js"). Everything here runs in bare Node with self-contained fixtures:
// Tiny Planet (8 land formations a side, 240 SP/day against 240 SP/day, stock
// 720, manpower 8,500 / 7,500) and Emutopia–Kiwiland (19 cities, the economy's
// facility tokens, yields 752 / 304 / 125 / 87, manpower 171,000 / 29,400 /
// 2,600 / 3,650, stocks 2256 / 912 / 375 / 261, upkeep 88 / 55 / 15 / 8).
// No scenario bundle is read, so the tests do not depend on a bundle rebuild.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as supplyModule from "./supply.js";
import {
  SUPPLY_EVENT_CODES,
  SUPPLY_MESSAGES,
  SUPPLY_NUMBERS,
  advanceSupply,
  controlledSources,
  ensureSupplyState,
  formationManpowerCost,
  isCombatIneffective,
  keySettlementById,
  keySettlementList,
  normalizeKeySettlements,
  normalizeSupplyRules,
  raiseFormation,
  readinessOf,
  readinessPowerFactor,
  regionControlMap,
  reinforceFormation,
  reinforceManpowerCost,
  supplyActive,
  supplyOverview,
  totalUpkeepPerDay,
  unitUpkeepPerDay,
} from "./supply.js";
import { applyCaptureControl } from "./regionControl.js";

// ---- fixtures ---------------------------------------------------------------

const clone = (value) => JSON.parse(JSON.stringify(value));

const landUnit = (id, name, ownerCode, echelon, maneuverClass, extra = {}) => ({
  id,
  name,
  type: maneuverClass === "armour" || maneuverClass === "mechanized"
    ? "armor"
    : (maneuverClass === "irregular" ? "infantry" : maneuverClass),
  ownerCode,
  strength: 100,
  lng: -9.5,
  lat: 1.25,
  status: "idle",
  source: "scenario",
  echelon,
  maneuverClass,
  ...extra,
});

const navalUnit = (id, name, ownerCode) => ({
  id,
  name,
  type: "naval",
  ownerCode,
  strength: 100,
  lng: -18,
  lat: -16,
  status: "idle",
  source: "scenario",
  maneuverClass: "naval",
});

// Tiny Planet: eight land formations a side (spec §5.4.6 worked example),
// plus two ships a side to prove naval upkeep is zero and does not skew 240.
const TINY_LAND = [
  landUnit("red-1st-rifles", "1st Redland Rifles", "Redland", "battalion", "infantry", { lng: -3.75, lat: -0.5, regionId: "RED-E" }),
  landUnit("red-border-irregulars", "Redland Frontier Irregulars", "Redland", "battalion", "irregular", { lng: -2.5, lat: 0.3, regionId: "RED-E" }),
  landUnit("red-1st-armoured", "1st Redland Armoured", "Redland", "battalion", "armour", { lng: -1.2, lat: -0.3, regionId: "RED-E" }),
  landUnit("red-2nd-mechanised", "2nd Redland Mechanised", "Redland", "battalion", "mechanized", { lng: -4.1, lat: 1.1, regionId: "RED-E" }),
  landUnit("red-3rd-brigade", "3rd Redland Infantry Brigade", "Redland", "brigade", "infantry", { lng: -1.2, lat: 1.7, regionId: "RED-E" }),
  landUnit("red-1st-armoured-division", "1st Redland Armoured Division", "Redland", "division", "armour", { lng: -2.85, lat: 1.5, regionId: "RED-E" }),
  landUnit("red-7th-artillery", "7th Redland Field Artillery", "Redland", "battalion", "artillery", { lng: -4.85, lat: 0.8, regionId: "RED-E" }),
  landUnit("red-capital-garrison", "Redport Capital Garrison", "Redland", "battalion", "garrison", { lng: -18.75, lat: 0.6, regionId: "RED-W" }),
  landUnit("blue-1st-infantry", "1st Blueland Infantry", "Blueland", "battalion", "infantry", { lng: 1.2, lat: -0.5, regionId: "BLU-W" }),
  landUnit("blue-frontier-irregulars", "Blueland Frontier Irregulars", "Blueland", "battalion", "irregular", { lng: 2.5, lat: 0.3, regionId: "BLU-W" }),
  landUnit("blue-1st-armoured", "1st Blueland Armoured", "Blueland", "battalion", "armour", { lng: 3.8, lat: -0.3, regionId: "BLU-W" }),
  landUnit("blue-2nd-mechanised", "2nd Blueland Mechanised", "Blueland", "battalion", "mechanized", { lng: 0.9, lat: 1.1, regionId: "BLU-W" }),
  landUnit("blue-4th-brigade", "4th Blueland Infantry Brigade", "Blueland", "brigade", "infantry", { lng: 3.8, lat: 1.7, regionId: "BLU-W" }),
  landUnit("blue-1st-armoured-division", "1st Blueland Armoured Division", "Blueland", "division", "armour", { lng: 2.15, lat: 1.5, regionId: "BLU-W" }),
  landUnit("blue-8th-artillery", "8th Blueland Field Artillery", "Blueland", "battalion", "artillery", { lng: 0.15, lat: 0.8, regionId: "BLU-W" }),
  landUnit("blue-capital-garrison", "Bluestone Capital Garrison", "Blueland", "battalion", "garrison", { lng: 16.25, lat: 0.6, regionId: "BLU-E" }),
];

const TINY_UNITS = [
  ...TINY_LAND,
  navalUnit("red-carrier", "RNS Redoubt", "Redland"),
  navalUnit("red-destroyer", "RNS Dart", "Redland"),
  navalUnit("blue-carrier", "BNS Blue Horizon", "Blueland"),
  navalUnit("blue-destroyer", "BNS Sabre", "Blueland"),
];

const TINY_KEYS = {
  "RED-W": [{ id: "key-redport", name: "Redport", regionId: "RED-W", kind: "city", city: "Redport", lng: -17.5, lat: 0, population: 540000, administrative: true, ownerCode: "Redland" }],
  "RED-E": [{ id: "key-redford", name: "Redford", regionId: "RED-E", kind: "city", city: "Redford", lng: -5, lat: -0.25, population: 310000, administrative: false, ownerCode: "Redland" }],
  "BLU-W": [{ id: "key-bluehaven", name: "Bluehaven", regionId: "BLU-W", kind: "city", city: "Bluehaven", lng: 5, lat: 0.25, population: 470000, administrative: true, ownerCode: "Blueland" }],
  "BLU-E": [{ id: "key-bluestone", name: "Bluestone", regionId: "BLU-E", kind: "city", city: "Bluestone", lng: 17.5, lat: -0.25, population: 280000, administrative: false, ownerCode: "Blueland" }],
};

const TINY_OVERRIDES = { "RED-W": "Redland", "RED-E": "Redland", "BLU-W": "Blueland", "BLU-E": "Blueland" };

const TINY_RULES = {
  version: 1,
  flatCityYield: 120,
  startingStockOverrides: { Redland: 720, Blueland: 720 },
  startingManpowerOverrides: { Redland: 8500, Blueland: 7500 },
};

const tinyWorld = (overrides = {}) => ({
  keySettlements: clone(TINY_KEYS),
  supplyRules: clone(TINY_RULES),
  units: clone(TINY_UNITS),
  regionOwnershipOverrides: { ...TINY_OVERRIDES },
  ownerCodes: ["Blueland", "Redland"],
  ...overrides,
});

// Emutopia–Kiwiland: 19 cities, exact populations from the scenario build's
// CITY_DEFS, and the economy's facility tokens by region and type (counts
// only matter for supply; offices and welfare are included to prove they give
// nothing). Mines and rigs carry no token owner, exactly as in the bundle, so
// the test proves yield follows region control rather than token ownership.
const EMUTOPIA_CITIES = [
  ["perth", "Perth", "EMU-WA", 2100000, "Emutopia", true],
  ["darwin", "Darwin", "EMU-NT", 150000, "Emutopia", true],
  ["adelaide", "Adelaide", "EMU-SA", 1350000, "Emutopia", true],
  ["brisbane", "Brisbane", "EMU-QLD", 2500000, "Emutopia", true],
  ["cairns", "Cairns", "CSW-NE", 170000, "Cassowary Rebels", true],
  ["townsville", "Townsville", "CSW-NE", 195000, "Cassowary Rebels", false],
  ["sydney", "Sydney", "EMU-NSW", 5300000, "Emutopia", false],
  ["canberra", "Canberra", "EMU-NSW", 450000, "Emutopia", true],
  ["melbourne", "Melbourne", "EMU-VIC", 5000000, "Emutopia", false],
  ["hobart", "Hobart", "EMU-TAS", 250000, "Emutopia", false],
  ["auckland", "Auckland", "KIW-NA", 1650000, "Kiwiland", true],
  ["hamilton", "Hamilton", "KIW-WB", 180000, "Kiwiland", true],
  ["tauranga", "Tauranga", "KIW-WB", 160000, "Kiwiland", false],
  ["wellington", "Wellington", "KIW-LN", 420000, "Kiwiland", true],
  ["christchurch", "Christchurch", "KIW-CS", 400000, "Kiwiland", true],
  ["dunedin", "Dunedin", "KIW-SL", 130000, "Kiwiland", false],
  ["driftwood-landing", "Driftwood Landing", "KAG-N", 160000, "Kaguland", true],
  ["reefwatch", "Reefwatch", "KAG-S", 60000, "Kaguland", true],
  ["port-kagu", "Port Kagu", "KAG-I", 40000, "Kaguland", true],
].map(([id, name, regionId, population, ownerCode, administrative]) => ({
  id: `key-${id}`,
  name,
  regionId,
  kind: "city",
  city: name,
  lng: 0,
  lat: 0,
  population,
  administrative,
  ownerCode,
}));

const EMUTOPIA_OVERRIDES = {
  "EMU-WA": "Emutopia",
  "EMU-NT": "Emutopia",
  "EMU-SA": "Emutopia",
  "EMU-QLD": "Emutopia",
  "CSW-NE": "Cassowary Rebels",
  "EMU-NSW": "Emutopia",
  "EMU-VIC": "Emutopia",
  "EMU-TAS": "Emutopia",
  "KIW-NA": "Kiwiland",
  "KIW-WB": "Kiwiland",
  "KIW-LN": "Kiwiland",
  "KIW-CS": "Kiwiland",
  "KIW-SL": "Kiwiland",
  "KAG-N": "Kaguland",
  "KAG-S": "Kaguland",
  "KAG-I": "Kaguland",
};

const EMUTOPIA_FACILITY_TYPES = {
  "EMU-WA": ["power", "metal_mine", "onshore_rig"],
  "EMU-NT": ["power", "rare_mine"],
  "EMU-SA": ["power", "metal_mine", "onshore_rig"],
  "EMU-QLD": ["power", "factory", "metal_mine", "offshore_rig"],
  "EMU-NSW": ["power", "power", "factory"],
  "EMU-VIC": ["power", "factory"],
  "EMU-TAS": ["power", "metal_mine"],
  "KIW-NA": ["power", "factory"],
  "KIW-WB": ["power", "metal_mine"],
  "KIW-LN": ["onshore_rig"],
  "KIW-CS": ["power", "factory"],
  "KIW-SL": ["rare_mine"],
  "KAG-N": ["factory"],
  "KAG-S": ["power"],
  "KAG-I": ["offshore_rig"],
  "CSW-NE": ["power", "factory"],
};

const EMUTOPIA_OFFICES = {
  "EMU-WA": ["office", "welfare"],
  "EMU-NT": ["office", "welfare"],
  "EMU-SA": ["office", "welfare"],
  "EMU-QLD": ["office", "welfare"],
  "EMU-NSW": ["office", "welfare"],
  "EMU-VIC": ["office", "welfare"],
  "EMU-TAS": ["office", "welfare"],
  "KIW-NA": ["office", "welfare"],
  "KIW-WB": ["office", "welfare"],
  "KIW-LN": ["office", "welfare"],
  "KIW-CS": ["office", "welfare"],
  "KIW-SL": ["office", "welfare"],
  "KAG-N": ["office", "welfare"],
  "KAG-S": ["office", "welfare"],
  "KAG-I": ["welfare"],
  "CSW-NE": ["office", "welfare"],
};

const buildEmutopiaTokens = () => {
  const instances = [];
  const unowned = new Set(["metal_mine", "rare_mine", "onshore_rig", "offshore_rig"]);
  for (const [regionId, types] of Object.entries(EMUTOPIA_FACILITY_TYPES)) {
    types.forEach((type, index) => {
      instances.push({
        id: `${regionId.toLowerCase()}-${type}-${index}`,
        type,
        label: `${type} ${index}`,
        owner: unowned.has(type) ? "" : EMUTOPIA_OVERRIDES[regionId],
        region: regionId,
        capacity: 1,
      });
    });
  }
  for (const [regionId, types] of Object.entries(EMUTOPIA_OFFICES)) {
    types.forEach((type, index) => {
      instances.push({
        id: `${regionId.toLowerCase()}-${type}-${index}`,
        type,
        label: `${type} ${index}`,
        owner: EMUTOPIA_OVERRIDES[regionId],
        region: regionId,
        capacity: 1,
      });
    });
  }
  return instances;
};

const EMUTOPIA_UNITS = [
  landUnit("emu-1st-cassowary-guards", "1st Cassowary Guards", "Emutopia", "brigade", "infantry"),
  landUnit("emu-canberra-capital-guards", "Canberra Capital Guards", "Emutopia", "battalion", "infantry"),
  landUnit("emu-sunward-armoured", "Sunward Armoured Group", "Emutopia", "brigade", "armour"),
  navalUnit("emu-coral-sea-fleet", "Coral Sea Fleet", "Emutopia"),
  landUnit("kiw-auckland-rifles", "Auckland Rifles", "Kiwiland", "brigade", "infantry"),
  landUnit("kiw-wellington-city-rifles", "Wellington City Rifles", "Kiwiland", "battalion", "infantry"),
  landUnit("kiw-wellington-guards", "Wellington Guards", "Kiwiland", "battalion", "garrison"),
  { id: "kiw-southern-air-wing", name: "Southern Air Wing", ownerCode: "Kiwiland", type: "air", maneuverClass: "air", strength: 100, lng: 172, lat: -43, status: "idle", source: "scenario" },
  landUnit("csw-cairns-guards", "Cairns People's Guards", "Cassowary Rebels", "battalion", "irregular"),
  landUnit("kag-driftwood-volunteers", "Driftwood Volunteers", "Kaguland", "battalion", "infantry"),
  landUnit("kag-kagu-home-guard", "Kagu Home Guard", "Kaguland", "battalion", "garrison"),
];

const buildEmutopiaKeys = () => {
  const keys = {};
  for (const city of EMUTOPIA_CITIES) {
    if (!keys[city.regionId]) keys[city.regionId] = [];
    keys[city.regionId].push({ ...city });
  }
  return keys;
};

const emutopiaWorld = (overrides = {}) => ({
  keySettlements: buildEmutopiaKeys(),
  supplyRules: { version: 1, startingStockMultiplier: 3 },
  units: clone(EMUTOPIA_UNITS),
  economyDefinition: { tokens: { instances: buildEmutopiaTokens() } },
  regionOwnershipOverrides: { ...EMUTOPIA_OVERRIDES },
  ownerCodes: ["Cassowary Rebels", "Emutopia", "Kaguland", "Kiwiland"],
  ...overrides,
});

// One starving Redland (one city, flat yield 0, no stock): shortfall is exactly
// 1 every day, so readiness falls 40/day and attrition starts on day 3.
const redlandUnits = () => clone(TINY_LAND.filter((unit) => unit.ownerCode === "Redland"));

const starvationWorld = (units) => ({
  keySettlements: { "RED-W": clone(TINY_KEYS["RED-W"]) },
  supplyRules: {
    version: 1,
    flatCityYield: 0,
    startingStockOverrides: { Redland: 0 },
    startingManpowerOverrides: { Redland: 8500 },
  },
  units: clone(units),
  regionOwnershipOverrides: { "RED-W": "Redland" },
  ownerCodes: ["Redland"],
});

const reportFor = (reports, polity) => reports.find((report) => report.polity === polity);
const dateReport = (reports, polity) => reports.find((report) => report.polity === polity);
const unitWithReadiness = (readiness) => ({ readiness });

// ---- exports and purity -----------------------------------------------------

test("exports every contracted name and stays a pure module", () => {
  const expected = [
    "SUPPLY_EVENT_CODES",
    "SUPPLY_MESSAGES",
    "SUPPLY_NUMBERS",
    "advanceSupply",
    "controlledSources",
    "ensureSupplyState",
    "formationManpowerCost",
    "isCombatIneffective",
    "keySettlementById",
    "keySettlementList",
    "normalizeKeySettlements",
    "normalizeSupplyRules",
    "raiseFormation",
    "readinessOf",
    "readinessPowerFactor",
    "regionControlMap",
    "reinforceFormation",
    "reinforceManpowerCost",
    "supplyActive",
    "supplyOverview",
    "totalUpkeepPerDay",
    "unitUpkeepPerDay",
  ];
  assert.deepEqual(Object.keys(supplyModule).sort(), expected);

  const source = readFileSync(new URL("./supply.js", import.meta.url), "utf8");
  assert.equal(/Date\.now|Math\.random|new Date\b/.test(source), false, "no clock or randomness");
  assert.equal(/from\s+["'][^"']*gameState/.test(source), false, "no gameState import");
  assert.equal(/from\s+["'][^"']*react/i.test(source), false, "no React import");
  assert.equal(/require\(|node:fs|fetch\(|process\./.test(source), false, "no I/O");
  const imports = [...source.matchAll(/from\s+["']([^"']+)["']/g)].map((match) => match[1]);
  // Stage 3: supply imports the key-settlement helpers from regionControl.js
  // (re-exporting the four public ones, hence the repeated path) and the
  // allied supply grants from logisticsAccess.js. All are pure rules modules.
  assert.deepEqual(
    imports,
    ["./unitEchelons.js", "./regionControl.js", "./logisticsAccess.js", "./regionControl.js"],
    "only pure rules modules are imported (regionControl helpers are re-exported)",
  );
});

test("SUPPLY_NUMBERS carries the exact R5 defaults", () => {
  assert.deepEqual(clone(SUPPLY_NUMBERS), {
    baseUpkeepPerBattalion: 10,
    classUpkeep: { infantry: 1.0, irregular: 0.8, armour: 1.6, mechanized: 1.5, artillery: 1.2, garrison: 0.5 },
    airWingUpkeepPerDay: 10,
    cityYieldBase: 25,
    cityYieldPopulationDivisor: 50000,
    flatCityYield: null,
    facilityYields: { factory: 20, power: 10, onshore_rig: 15, offshore_rig: 15, metal_mine: 5, rare_mine: 5 },
    startingStockMultiplier: 3,
    readinessStart: 100,
    readinessRecoveryPerDay: 10,
    readinessShortfallPerDay: 40,
    combatIneffectiveAtOrBelow: 60,
    zeroReadinessAttritionPerDay: 1,
    manpowerPopulationDivisor: 100,
    raisingCostPerBattalion: 1000,
  });
  assert.equal(Object.isFrozen(SUPPLY_NUMBERS), true);
  assert.equal(Object.isFrozen(SUPPLY_NUMBERS.classUpkeep), true);
  assert.equal(Object.isFrozen(SUPPLY_NUMBERS.facilityYields), true);
});

// ---- rules ------------------------------------------------------------------

test("normalizeSupplyRules merges defaults, aliases, overrides and is idempotent", () => {
  const defaults = normalizeSupplyRules(undefined);
  assert.equal(defaults.version, 1);
  assert.equal(defaults.startingStockMultiplier, 3);
  assert.equal(defaults.flatCityYield, null);
  assert.deepEqual(defaults.startingStockOverrides, {});
  assert.deepEqual(defaults.startingManpowerOverrides, {});
  assert.deepEqual(defaults.facilityYields, clone(SUPPLY_NUMBERS.facilityYields));
  // "merged rules object": the R5 constants travel with the rules too.
  assert.equal(defaults.baseUpkeepPerBattalion, 10);
  assert.equal(defaults.cityYieldBase, 25);
  assert.equal(defaults.readinessShortfallPerDay, 40);
  assert.equal(defaults.combatIneffectiveAtOrBelow, 60);
  assert.equal(defaults.raisingCostPerBattalion, 1000);

  const raw = {
    version: 1,
    startingStockMultiplier: 4,
    flatCityYield: 90,
    startingStockOverrides: { Redland: 500 },
    startingManpowerOverrides: { Redland: 4000 },
    facilityYields: { factory: 30, custom_port: 7 },
  };
  const snapshot = clone(raw);
  const rules = normalizeSupplyRules(raw);
  assert.deepEqual(raw, snapshot, "input untouched");
  assert.equal(rules.startingStockMultiplier, 4);
  assert.equal(rules.flatCityYield, 90);
  assert.deepEqual(rules.startingStockOverrides, { Redland: 500 });
  assert.deepEqual(rules.startingManpowerOverrides, { Redland: 4000 });
  assert.equal(rules.facilityYields.factory, 30);
  assert.equal(rules.facilityYields.power, 10);
  assert.equal(rules.facilityYields.custom_port, 7);
  const again = normalizeSupplyRules(rules);
  assert.deepEqual(again, rules, "normalize(normalize(x)) === normalize(x)");

  const aliased = normalizeSupplyRules({
    perCityYield: 120,
    startingStock: { Redland: 720 },
    startingManpower: { Redland: 8500 },
  });
  assert.equal(aliased.flatCityYield, 120);
  assert.deepEqual(aliased.startingStockOverrides, { Redland: 720 });
  assert.deepEqual(aliased.startingManpowerOverrides, { Redland: 8500 });

  const flat = normalizeSupplyRules({ perCityYield: 120, startingStock: 720, startingManpower: 8500 });
  assert.equal(flat.flatCityYield, 120);
  assert.equal(flat.startingStockFlat, 720);
  assert.equal(flat.startingManpowerFlat, 8500);
  assert.deepEqual(flat.startingStockOverrides, {});
  assert.deepEqual(normalizeSupplyRules(flat), flat, "flat aliases stay idempotent");

  const junk = normalizeSupplyRules({
    startingStockMultiplier: -4,
    flatCityYield: "lots",
    startingStockOverrides: { Redland: -1, Blueland: "x", Kaguland: 300 },
    facilityYields: { factory: -2, power: 12 },
  });
  assert.equal(junk.startingStockMultiplier, 3);
  assert.equal(junk.flatCityYield, null);
  assert.deepEqual(junk.startingStockOverrides, { Kaguland: 300 });
  assert.equal(junk.facilityYields.factory, 20);
  assert.equal(junk.facilityYields.power, 12);
});

test("supplyActive: keys or a rules object activate supply; old saves stay inactive", () => {
  assert.equal(supplyActive(tinyWorld()), true);
  assert.equal(supplyActive({ keySettlements: TINY_KEYS }), true, "keys alone");
  assert.equal(supplyActive({ supplyRules: { version: 1 } }), true, "rules object alone");
  assert.equal(supplyActive({ supplyRules: {} }), true, "even an empty rules object");
  assert.equal(supplyActive({ keySettlements: [{ id: "key-a", name: "A", regionId: "R" }] }), true, "flat array of keys");
  assert.equal(supplyActive({ keySettlements: {} }), false, "empty keys and no rules");
  assert.equal(supplyActive({ keySettlements: { R: [] } }), false, "empty region arrays and no rules");
  assert.equal(supplyActive({ supplyRules: null }), false);
  assert.equal(supplyActive({ units: clone(TINY_UNITS), regionOwnershipOverrides: { ...TINY_OVERRIDES } }), false, "old save");
  assert.equal(supplyActive(null), false);
});

// ---- key settlements and control -------------------------------------------

test("normalizeKeySettlements handles objects, arrays, defaults and never shares the input", () => {
  const raw = {
    "EMU-WA": [{ id: "key-perth", name: "Perth", regionId: "EMU-WA", kind: "city", city: "Perth", lng: 115.86, lat: -31.95, population: 2100000, administrative: true, ownerCode: "Emutopia" }],
    "EMU-NT": [{ id: "key-darwin", name: "Darwin" }],
    "EMU-EMPTY": [],
  };
  const normalized = normalizeKeySettlements(raw);
  assert.deepEqual(Object.keys(normalized), ["EMU-WA", "EMU-NT"], "empty regions dropped");
  // Stage 3: the normaliser keeps controller, controllerSince and capturedBy
  // (empty defaults when absent) so a captured key survives save/reload.
  assert.deepEqual(normalized["EMU-WA"][0], {
    id: "key-perth", name: "Perth", regionId: "EMU-WA", kind: "city", city: "Perth",
    lng: 115.86, lat: -31.95, population: 2100000, administrative: true,
    ownerCode: "Emutopia", controller: "", controllerSince: "", capturedBy: "",
  });
  assert.deepEqual(normalized["EMU-NT"][0], {
    id: "key-darwin", name: "Darwin", regionId: "EMU-NT", kind: "city", city: "Darwin",
    lng: 0, lat: 0, population: 0, administrative: false, ownerCode: "", controller: "",
    controllerSince: "", capturedBy: "",
  });
  assert.notEqual(normalized["EMU-WA"][0], raw["EMU-WA"][0], "fresh entry objects");
  assert.deepEqual(normalizeKeySettlements(normalized), normalized, "idempotent");

  // Captured keys keep controllerSince/capturedBy through normalisation, and
  // capture never touches the nominal owner (sovereignty).
  const captured = normalizeKeySettlements({
    "EMU-NSW": [{ id: "key-canberra", name: "Canberra", regionId: "EMU-NSW", ownerCode: "Emutopia", controller: "Kiwiland", controllerSince: "2016-01-03", capturedBy: "kiw-1st" }],
  });
  assert.equal(captured["EMU-NSW"][0].controller, "Kiwiland");
  assert.equal(captured["EMU-NSW"][0].ownerCode, "Emutopia", "ownership is unchanged by capture");
  assert.equal(captured["EMU-NSW"][0].controllerSince, "2016-01-03");
  assert.equal(captured["EMU-NSW"][0].capturedBy, "kiw-1st");
  assert.deepEqual(normalizeKeySettlements(captured), captured, "captured fields are idempotent");

  const fromArray = normalizeKeySettlements([
    { id: "key-a", name: "Alpha", regionId: "R-1", population: 100000, controller: "Redland" },
    { id: "key-b", name: "Beta", regionId: "R-1", ownerCode: "Blueland" },
    { id: "key-c", name: "Gamma", regionId: "R-2" },
  ]);
  assert.deepEqual(Object.keys(fromArray), ["R-1", "R-2"]);
  assert.equal(fromArray["R-1"].length, 2);
  assert.equal(fromArray["R-1"][0].controller, "Redland");
  assert.equal(fromArray["R-1"][1].ownerCode, "Blueland");
  assert.equal(fromArray["R-2"][0].id, "key-c");
  assert.deepEqual(normalizeKeySettlements(undefined), {});
});

test("keySettlementList resolves controller as entry.controller > region override > ownerCode > blank", () => {
  const world = {
    keySettlements: {
      "R-1": [{ id: "key-a", name: "Alpha", regionId: "R-1", ownerCode: "OwnerA", controller: "Explicit" }],
      "R-2": [{ id: "key-b", name: "Beta", regionId: "R-2", ownerCode: "OwnerB" }],
      "R-3": [{ id: "key-c", name: "Gamma", regionId: "R-3", ownerCode: "OwnerC" }],
      "R-4": [{ id: "key-d", name: "Delta", regionId: "R-4" }],
    },
    regionOwnershipOverrides: { "R-1": "Override1", "R-2": "Override2", "R-3": "", "R-4": "" },
  };
  const list = keySettlementList(world);
  assert.deepEqual(list.map((entry) => [entry.id, entry.controller]), [
    ["key-a", "Explicit"],
    ["key-b", "Override2"],
    ["key-c", "OwnerC"],
    ["key-d", ""],
  ]);
  assert.equal(keySettlementById(world, "key-b").name, "Beta");
  assert.equal(keySettlementById(world, "KEY-B").name, "Beta", "id lookup is case-insensitive");
  assert.equal(keySettlementById(world, "missing"), null);
  assert.equal(keySettlementById(world, ""), null);
  const entry = keySettlementById(world, "key-c");
  entry.controller = "mutated";
  assert.equal(keySettlementList(world)[2].controller, "OwnerC", "list entries are fresh objects");
});

test("regionControlMap: one holder controls, mixed keys contest, no keys follow the nominal owner", () => {
  // Stage 3 shape: regionControlMap now carries the additive control fields
  // (administeringPolity, holders, keyHolders, sovereignty) alongside the
  // controller/contested pair; supply reads controller, contested and
  // keyHolders.
  const tiny = regionControlMap(tinyWorld());
  assert.deepEqual(tiny, {
    "RED-W": { controller: "Redland", administeringPolity: "Redland", contested: false, holders: ["Redland"], keyHolders: { "key-redport": "Redland" }, sovereignty: "Redland" },
    "RED-E": { controller: "Redland", administeringPolity: "Redland", contested: false, holders: ["Redland"], keyHolders: { "key-redford": "Redland" }, sovereignty: "Redland" },
    "BLU-W": { controller: "Blueland", administeringPolity: "Blueland", contested: false, holders: ["Blueland"], keyHolders: { "key-bluehaven": "Blueland" }, sovereignty: "Blueland" },
    "BLU-E": { controller: "Blueland", administeringPolity: "Blueland", contested: false, holders: ["Blueland"], keyHolders: { "key-bluestone": "Blueland" }, sovereignty: "Blueland" },
  });

  const split = tinyWorld();
  split.keySettlements["EMU-NSW"] = [
    { id: "key-sydney", name: "Sydney", regionId: "EMU-NSW", population: 5300000, ownerCode: "Emutopia" },
    { id: "key-canberra", name: "Canberra", regionId: "EMU-NSW", population: 450000, ownerCode: "Emutopia", controller: "Kiwiland" },
  ];
  split.regionOwnershipOverrides["EMU-NSW"] = "Emutopia";
  assert.deepEqual(regionControlMap(split)["EMU-NSW"], {
    controller: "", administeringPolity: "", contested: true,
    holders: ["Emutopia", "Kiwiland"],
    keyHolders: { "key-sydney": "Emutopia", "key-canberra": "Kiwiland" },
    sovereignty: "Emutopia",
  });

  const nominal = regionControlMap({
    keySettlements: {},
    regionOwnershipOverrides: { "X-1": "Redland", "X-2": "Blueland" },
  });
  assert.deepEqual(nominal, {
    "X-1": { controller: "Redland", administeringPolity: "Redland", contested: false, holders: ["Redland"], keyHolders: {}, sovereignty: "Redland" },
    "X-2": { controller: "Blueland", administeringPolity: "Blueland", contested: false, holders: ["Blueland"], keyHolders: {}, sovereignty: "Blueland" },
  });

  const mixedOwners = regionControlMap({
    keySettlements: {
      "R-1": [
        { id: "key-a", regionId: "R-1", ownerCode: "Redland" },
        { id: "key-b", regionId: "R-1", ownerCode: "Redland" },
      ],
      "R-2": [
        { id: "key-c", regionId: "R-2", ownerCode: "Redland" },
        { id: "key-d", regionId: "R-2", ownerCode: "Blueland" },
      ],
    },
  });
  assert.equal(mixedOwners["R-1"].controller, "Redland");
  assert.equal(mixedOwners["R-1"].contested, false);
  assert.deepEqual(mixedOwners["R-1"].keyHolders, { "key-a": "Redland", "key-b": "Redland" });
  assert.equal(mixedOwners["R-2"].controller, "");
  assert.equal(mixedOwners["R-2"].contested, true);
  assert.deepEqual(mixedOwners["R-2"].holders, ["Blueland", "Redland"]);
  assert.equal(mixedOwners["R-2"].sovereignty, "Redland");
});

// ---- exact scenario numbers -------------------------------------------------

test("Tiny Planet: 240/day from two cities, 240/day upkeep, stock 720, manpower 8,500 / 7,500", () => {
  const world = tinyWorld();
  assert.equal(supplyActive(world), true);

  const redSources = controlledSources(world, "Redland");
  assert.equal(redSources.cityYield, 240);
  assert.equal(redSources.facilityYield, 0);
  assert.equal(redSources.dailyYield, 240);
  assert.equal(redSources.manpowerContribution, 8500);
  assert.deepEqual(redSources.cities.map((city) => [city.id, city.name, city.yield]), [
    ["key-redport", "Redport", 120],
    ["key-redford", "Redford", 120],
  ]);
  assert.deepEqual(redSources.facilities, []);
  const blueSources = controlledSources(world, "Blueland");
  assert.equal(blueSources.dailyYield, 240);
  assert.equal(blueSources.manpowerContribution, 7500);

  assert.equal(totalUpkeepPerDay(world, "Redland"), 240);
  assert.equal(totalUpkeepPerDay(world, "Blueland"), 240);
  assert.equal(totalUpkeepPerDay(world, "Nobody"), 0);

  const ensured = ensureSupplyState(world);
  assert.notEqual(ensured, world, "new world");
  assert.equal(world.supply, undefined, "input world untouched");
  assert.deepEqual(ensured.supply.Redland, {
    stock: 720,
    cap: 720,
    dailyYield: 240,
    dailyUpkeep: 240,
    manpowerPool: 8500,
    manpowerBase: 8500,
    shortfall: 0,
    shortfallDays: 0,
    lastTickDate: "",
    lastTickRound: 0,
  });
  assert.deepEqual(ensured.supply.Blueland, {
    stock: 720,
    cap: 720,
    dailyYield: 240,
    dailyUpkeep: 240,
    manpowerPool: 7500,
    manpowerBase: 7500,
    shortfall: 0,
    shortfallDays: 0,
    lastTickDate: "",
    lastTickRound: 0,
  });
  assert.deepEqual(Object.keys(ensured.supply), ["Redland", "Blueland"]);
  assert.deepEqual(ensureSupplyState(ensured), ensured, "ensure is idempotent");
});

test("Emutopia–Kiwiland: exact yields, facility bonuses, manpower and starting stocks", () => {
  const world = emutopiaWorld();
  const expected = {
    Emutopia: { city: 542, facility: 210, yield: 752, manpower: 171000, stock: 2256, upkeep: 88, cities: 8, facilities: 19 },
    Kiwiland: { city: 209, facility: 95, yield: 304, manpower: 29400, stock: 912, upkeep: 55, cities: 6, facilities: 8 },
    Kaguland: { city: 80, facility: 45, yield: 125, manpower: 2600, stock: 375, upkeep: 15, cities: 3, facilities: 3 },
    "Cassowary Rebels": { city: 57, facility: 30, yield: 87, manpower: 3650, stock: 261, upkeep: 8, cities: 2, facilities: 2 },
  };
  const ensured = ensureSupplyState(world);
  for (const [polity, want] of Object.entries(expected)) {
    const sources = controlledSources(world, polity);
    assert.equal(sources.cityYield, want.city, `${polity} city yield`);
    assert.equal(sources.facilityYield, want.facility, `${polity} facility yield`);
    assert.equal(sources.dailyYield, want.yield, `${polity} daily yield`);
    assert.equal(sources.manpowerContribution, want.manpower, `${polity} manpower contribution`);
    assert.equal(sources.cities.length, want.cities, `${polity} key cities`);
    assert.equal(sources.facilities.length, want.facilities, `${polity} yielding facilities`);
    assert.equal(totalUpkeepPerDay(world, polity), want.upkeep, `${polity} upkeep`);
    const state = ensured.supply[polity];
    assert.equal(state.stock, want.stock, `${polity} starting stock (3 × yield)`);
    assert.equal(state.cap, want.stock, `${polity} cap (3 × yield)`);
    assert.equal(state.dailyYield, want.yield);
    assert.equal(state.dailyUpkeep, want.upkeep);
    assert.equal(state.manpowerPool, want.manpower);
    assert.equal(state.manpowerBase, want.manpower);
    // Offices and welfare are never listed as supply facilities.
    assert.equal(sources.facilities.some((facility) => facility.type === "office" || facility.type === "welfare"), false);
    assert.equal(sources.facilities.every((facility) => ["factory", "power", "onshore_rig", "offshore_rig", "metal_mine", "rare_mine"].includes(facility.type)), true);
  }
  assert.deepEqual(Object.keys(ensured.supply), ["Emutopia", "Kiwiland", "Cassowary Rebels", "Kaguland"]);
  // Every yielding facility was accounted for (19 + 8 + 3 + 2 = 32), the rest
  // of the 63 tokens are offices and welfare (31) and yield nothing.
  const totalYielding = Object.values(expected).reduce((sum, row) => sum + row.facilities, 0);
  assert.equal(totalYielding, 32);
  const instances = world.economyDefinition.tokens.instances;
  assert.equal(instances.length, 63);
  // Mines/rigs with owner "" still yield to the region's controller: Emutopia's
  // 210 includes 10 metal (2+1+1+1... see counts), rigs and the like.
  const emuFacilityTypes = controlledSources(world, "Emutopia").facilities.reduce((counts, facility) => {
    counts[facility.type] = (counts[facility.type] || 0) + 1;
    return counts;
  }, {});
  assert.deepEqual(emuFacilityTypes, { power: 8, metal_mine: 4, onshore_rig: 2, rare_mine: 1, factory: 3, offshore_rig: 1 });
});

test("Emutopia city and facility yields follow the formula, and overrides change only what they name", () => {
  const world = emutopiaWorld();
  // City yield = round(25 + population / 50,000), per city.
  const perth = controlledSources(world, "Emutopia").cities.find((city) => city.id === "key-perth");
  assert.equal(perth.yield, 67); // 25 + 2,100,000 / 50,000 = 67
  assert.equal(perth.population, 2100000);
  const kiwilandCities = controlledSources(world, "Kiwiland").cities;
  assert.deepEqual(kiwilandCities.map((city) => [city.name, city.yield]), [
    ["Auckland", 58], ["Hamilton", 29], ["Tauranga", 28], ["Wellington", 33], ["Christchurch", 33], ["Dunedin", 28],
  ]);
  assert.equal(kiwilandCities.reduce((sum, city) => sum + city.yield, 0), 209);
  const kagulandCities = controlledSources(world, "Kaguland").cities;
  assert.deepEqual(kagulandCities.map((city) => [city.name, city.yield]), [["Driftwood Landing", 28], ["Reefwatch", 26], ["Port Kagu", 26]]);
  assert.equal(kagulandCities.reduce((sum, city) => sum + city.yield, 0), 80);

  // A facility override changes the bonus without touching city yield.
  const boosted = emutopiaWorld({ supplyRules: { version: 1, startingStockMultiplier: 3, facilityYields: { factory: 30 } } });
  const boostedSources = controlledSources(boosted, "Emutopia");
  assert.equal(boostedSources.cityYield, 542);
  assert.equal(boostedSources.facilityYield, 210 + 3 * 10, "Emutopia has three factories");
  assert.equal(boostedSources.dailyYield, 782);
  assert.equal(controlledSources(boosted, "Kiwiland").facilityYield, 95 + 2 * 10);
  assert.equal(controlledSources(boosted, "Cassowary Rebels").facilityYield, 30 + 10);

  // A flat city yield replaces the formula for every city.
  const flat = emutopiaWorld({ supplyRules: { version: 1, flatCityYield: 120 } });
  const flatEmu = controlledSources(flat, "Emutopia");
  assert.equal(flatEmu.cityYield, 8 * 120);
  assert.equal(flatEmu.facilityYield, 210, "facilities still come from controlled tokens");
  assert.equal(flatEmu.dailyYield, 960 + 210);
});

// ---- control changes (Stage 3 hooks) ---------------------------------------

test("capturing a key settlement moves its yield and manpower; a contested region splits cities and keeps only facilities bound to a held key", () => {
  // Contested EMU-NSW: Sydney stays Emutopian, Canberra is held by Kiwiland.
  // Stage 3: in a contested region each side keeps the facilities bound to the
  // keys it holds. This Stage 2 fixture's tokens carry no marker coordinates,
  // so tokenKeyBinding falls back to the region's administrative key — Canberra
  // (key-canberra), now held by Kiwiland. Kiwiland therefore draws EMU-NSW's
  // 40 SP/day of facilities (power 10 + power 10 + factory 20); Emutopia keeps
  // its other regions' facilities. The nearest-key split with marker
  // coordinates is covered by the dedicated Stage 3 tests below.
  const contested = emutopiaWorld();
  contested.keySettlements["EMU-NSW"] = [
    { ...contested.keySettlements["EMU-NSW"][0] },
    { ...contested.keySettlements["EMU-NSW"][1], controller: "Kiwiland" },
  ];
  const contestedControl = regionControlMap(contested)["EMU-NSW"];
  assert.equal(contestedControl.controller, "");
  assert.equal(contestedControl.contested, true);
  assert.deepEqual(contestedControl.keyHolders, { "key-sydney": "Emutopia", "key-canberra": "Kiwiland" });
  const emu = controlledSources(contested, "Emutopia");
  const kiw = controlledSources(contested, "Kiwiland");
  assert.equal(emu.cityYield, 542 - 34, "Canberra (34) left Emutopia");
  assert.equal(emu.facilityYield, 210 - 40, "EMU-NSW's facilities follow the administrative key, now held by Kiwiland");
  assert.equal(emu.dailyYield, 678);
  assert.equal(emu.manpowerContribution, 171000 - 4500);
  assert.equal(kiw.cityYield, 209 + 34);
  assert.equal(kiw.facilityYield, 95 + 40, "Kiwiland draws the EMU-NSW facilities bound to Canberra");
  assert.equal(kiw.dailyYield, 243 + 135);
  assert.equal(kiw.manpowerContribution, 29400 + 4500);
  assert.equal(emu.cities.some((city) => city.id === "key-canberra"), false);

  // Full capture of EMU-NSW by Kiwiland: all its keys and its facilities follow.
  const captured = emutopiaWorld();
  captured.keySettlements["EMU-NSW"] = captured.keySettlements["EMU-NSW"].map((entry) => ({ ...entry, controller: "Kiwiland" }));
  captured.regionOwnershipOverrides["EMU-NSW"] = "Kiwiland";
  const capturedControl = regionControlMap(captured)["EMU-NSW"];
  assert.equal(capturedControl.controller, "Kiwiland");
  assert.equal(capturedControl.contested, false);
  assert.deepEqual(capturedControl.holders, ["Kiwiland"]);
  const emuAfter = controlledSources(captured, "Emutopia");
  const kiwAfter = controlledSources(captured, "Kiwiland");
  assert.equal(emuAfter.cityYield, 542 - 165);
  assert.equal(emuAfter.facilityYield, 210 - 40);
  assert.equal(emuAfter.dailyYield, 752 - 205);
  assert.equal(emuAfter.manpowerContribution, 171000 - 57500);
  assert.equal(kiwAfter.cityYield, 209 + 165);
  assert.equal(kiwAfter.facilityYield, 95 + 40);
  assert.equal(kiwAfter.dailyYield, 304 + 205);
  assert.equal(kiwAfter.manpowerContribution, 29400 + 57500);

  // A region with no keys is controlled by its nominal owner, and its sites yield to them.
  const emptyKeys = {
    keySettlements: {},
    regionOwnershipOverrides: { "R-1": "Redland", "R-2": "Blueland" },
    economyDefinition: {
      tokens: {
        instances: [
          { id: "site-1", type: "factory", owner: "", region: "R-1" },
          { id: "site-2", type: "power", owner: "", region: "R-2" },
        ],
      },
    },
  };
  assert.equal(controlledSources(emptyKeys, "Redland").facilityYield, 20);
  assert.equal(controlledSources(emptyKeys, "Blueland").facilityYield, 10);
  assert.equal(controlledSources(emptyKeys, "Redland").dailyYield, 20);
});

// ---- upkeep, readiness, power ----------------------------------------------

test("unitUpkeepPerDay: every class, echelon, strength scaling, air wings and zero-cost ships", () => {
  const at = (echelon, maneuverClass, extra = {}) => unitUpkeepPerDay({
    ...landUnit("u", "U", "Redland", echelon, maneuverClass),
    ...extra,
  });
  assert.equal(at("battalion", "infantry"), 10);
  assert.equal(at("brigade", "infantry"), 30);
  assert.equal(at("division", "infantry"), 90);
  assert.equal(at("battalion", "irregular"), 8);
  assert.equal(at("brigade", "irregular"), 24);
  assert.equal(at("battalion", "armour"), 16);
  assert.equal(at("brigade", "armour"), 48);
  assert.equal(at("division", "armour"), 144);
  assert.equal(at("battalion", "mechanized"), 15);
  assert.equal(at("battalion", "artillery"), 12);
  assert.equal(at("battalion", "garrison"), 5);
  assert.equal(at("brigade", "garrison"), 15);

  assert.equal(unitUpkeepPerDay({ type: "air", maneuverClass: "air", strength: 100 }), 10, "air wing");
  assert.equal(unitUpkeepPerDay({ type: "air", strength: 40 }), 10, "legacy air wing, flat");
  assert.equal(unitUpkeepPerDay({ type: "naval", strength: 100 }), 0);
  assert.equal(unitUpkeepPerDay({ type: "naval", maneuverClass: "naval", echelon: "division", strength: 100 }), 0);
  assert.equal(unitUpkeepPerDay({ type: "infantry", strength: 100, irregular: true, echelon: "battalion" }), 8, "legacy irregular flag");
  assert.equal(unitUpkeepPerDay({ type: "infantry", strength: 100, mechanized: true, echelon: "battalion" }), 15, "legacy mechanized flag");
  assert.equal(unitUpkeepPerDay({ type: "armor", strength: 100, echelon: "battalion" }), 16, "class read from type");
  assert.equal(unitUpkeepPerDay({ type: "infantry", strength: 100 }), 10, "no echelon = one battalion");
  assert.equal(unitUpkeepPerDay({ type: "infantry", echelon: "battalion", maneuverClass: "infantry" }), 10, "no strength = full strength");

  assert.equal(at("battalion", "infantry", { strength: 50 }), 5);
  assert.equal(at("battalion", "infantry", { strength: 0 }), 0);
  assert.equal(at("battalion", "irregular", { strength: 33.33 }), 2.67, "rounded to two decimals");
  assert.equal(at("brigade", "armour", { strength: 50 }), 24);
  assert.equal(unitUpkeepPerDay(null), 0);
  assert.equal(unitUpkeepPerDay(undefined), 0);
});

test("totalUpkeepPerDay matches the worked examples and drops defeated formations", () => {
  const tiny = tinyWorld();
  assert.equal(totalUpkeepPerDay(tiny, "Redland"), 240);
  assert.equal(totalUpkeepPerDay(tiny, "Blueland"), 240);
  assert.equal(totalUpkeepPerDay(tiny, "redland"), 240, "polity lookup is case-insensitive");

  const emu = emutopiaWorld();
  assert.equal(totalUpkeepPerDay(emu, "Emutopia"), 88);
  assert.equal(totalUpkeepPerDay(emu, "Kiwiland"), 55);
  assert.equal(totalUpkeepPerDay(emu, "Kaguland"), 15);
  assert.equal(totalUpkeepPerDay(emu, "Cassowary Rebels"), 8);

  const withDefeated = clone(tiny);
  withDefeated.units.find((unit) => unit.id === "red-1st-armoured").status = "defeated";
  assert.equal(totalUpkeepPerDay(withDefeated, "Redland"), 240 - 16);
  assert.equal(totalUpkeepPerDay({ units: [] }, "Redland"), 0);
  assert.equal(totalUpkeepPerDay({}, "Redland"), 0);
});

test("readiness defaults, clamps, the 60% combat-ineffective line and the power factor", () => {
  assert.equal(readinessOf({}), 100);
  assert.equal(readinessOf({ readiness: 80 }), 80);
  assert.equal(readinessOf({ readiness: 150 }), 100);
  assert.equal(readinessOf({ readiness: -20 }), 0);
  assert.equal(readinessOf({ readiness: "abc" }), 100);
  assert.equal(readinessOf(null), 100);

  assert.equal(isCombatIneffective({ readiness: 60 }), true, "60 is ineffective");
  assert.equal(isCombatIneffective({ readiness: 60.01 }), false);
  assert.equal(isCombatIneffective({ readiness: 59.5 }), true);
  assert.equal(isCombatIneffective({ readiness: 0 }), true);
  assert.equal(isCombatIneffective({}), false, "default 100 is effective");
  assert.equal(isCombatIneffective({ readiness: 100 }), false);

  assert.equal(readinessPowerFactor([{ readiness: 100 }]), 1);
  assert.equal(readinessPowerFactor([{ readiness: 100 }, { readiness: 100 }]), 1);
  assert.equal(readinessPowerFactor([{ readiness: 60 }]), 0.8);
  assert.equal(readinessPowerFactor([{ readiness: 0 }]), 0.5);
  const mixedFactor = readinessPowerFactor([{ readiness: 100 }, { readiness: 60 }, { readiness: 0 }]);
  assert.ok(Math.abs(mixedFactor - (0.5 + 0.5 * (160 / 3) / 100)) < 1e-12, "mixed readiness averages 160/3");
  assert.equal(readinessPowerFactor([]), 1, "no committed formations is neutral");
  assert.equal(readinessPowerFactor([{}]), 1, "missing readiness reads as 100");
  assert.equal(readinessPowerFactor(null), 1);
});

// ---- the tick: supplied, recovery and contact --------------------------------

test("advanceSupply on a supplied Tiny Planet keeps stock at 720, stores readiness/upkeep/state and emits no events", () => {
  const world = tinyWorld();
  const snapshot = clone(world);
  const result = advanceSupply(world, { elapsedDays: 1, date: "2016-01-01", fromDate: "2015-12-31", toDate: "2016-01-01", round: 4 });

  assert.deepEqual(world, snapshot, "input world is never mutated");
  assert.equal(result.events.length, 0);
  assert.equal(result.reports.length, 2);
  assert.deepEqual(result.reports.map((report) => report.polity), ["Redland", "Blueland"]);
  assert.deepEqual(Object.keys(result.reports[0]).sort(), ["ineffectiveUnitIds", "polity", "shortfall", "stock", "upkeep", "yield"]);
  for (const report of result.reports) {
    assert.equal(report.shortfall, 0);
    assert.equal(report.stock, 720);
    assert.equal(report.yield, 240);
    assert.equal(report.upkeep, 240);
    assert.deepEqual(report.ineffectiveUnitIds, []);
  }

  const next = result.world;
  assert.equal(next.supply.Redland.stock, 720);
  assert.equal(next.supply.Redland.shortfall, 0);
  assert.equal(next.supply.Redland.shortfallDays, 0);
  assert.equal(next.supply.Redland.manpowerPool, 8500);
  assert.equal(next.supply.Redland.lastTickDate, "2016-01-01");
  assert.equal(next.supply.Redland.lastTickRound, 4);
  assert.equal(next.supply.Blueland.stock, 720);
  assert.equal(next.supply.Blueland.manpowerPool, 7500);

  const rifle = next.units.find((unit) => unit.id === "red-1st-rifles");
  assert.equal(rifle.readiness, 100);
  assert.equal(rifle.upkeepPerDay, 10);
  assert.equal(rifle.supplyState, "supplied");
  const carrier = next.units.find((unit) => unit.id === "red-carrier");
  assert.equal(carrier.upkeepPerDay, 0);
  assert.equal(carrier.readiness, 100);
  assert.equal(carrier.supplyState, "supplied");
  const airWing = emutopiaWorld().units.find((unit) => unit.id === "kiw-southern-air-wing");
  assert.equal(unitUpkeepPerDay(airWing), 10);

  // No ship or air wing sneaks into land upkeep; the sum is still 240.
  assert.equal(totalUpkeepPerDay(next, "Redland"), 240);
  assert.equal(totalUpkeepPerDay(next, "Blueland"), 240);
});

test("readiness recovers +10/day when supplied and resting, but never in contact or withdrawing, and caps at 100", () => {
  const world = tinyWorld();
  const set = (id, patch) => {
    const unit = world.units.find((entry) => entry.id === id);
    Object.assign(unit, patch);
  };
  set("red-1st-rifles", { readiness: 50, status: "idle" });
  set("red-border-irregulars", { readiness: 50, status: "moving" });
  set("red-1st-armoured", { readiness: 50, status: "engaged" });
  set("red-2nd-mechanised", { readiness: 50, status: "withdrawing" });
  set("red-3rd-brigade", { readiness: 50, status: "routed" });
  set("red-1st-armoured-division", { readiness: 50, status: "idle", committedTo: "eng-1" });
  set("red-7th-artillery", { readiness: 98, status: "idle" });
  set("red-capital-garrison", { readiness: 55, status: "idle" });

  const day1 = advanceSupply(world, { elapsedDays: 1, date: "2016-01-02", round: 5 }).world;
  const read = (id) => day1.units.find((unit) => unit.id === id).readiness;
  assert.equal(read("red-1st-rifles"), 60, "idle recovers +10");
  assert.equal(read("red-border-irregulars"), 60, "moving is not in contact and recovers");
  assert.equal(read("red-1st-armoured"), 50, "engaged does not recover");
  assert.equal(read("red-2nd-mechanised"), 50, "withdrawing does not recover");
  assert.equal(read("red-3rd-brigade"), 50, "routed does not recover");
  assert.equal(read("red-1st-armoured-division"), 50, "committedTo does not recover");
  assert.equal(read("red-7th-artillery"), 100, "recovery caps at 100");
  assert.equal(read("red-capital-garrison"), 65);

  const rifle1 = day1.units.find((unit) => unit.id === "red-1st-rifles");
  assert.equal(rifle1.supplyState, "ineffective", "exactly 60 is combat ineffective");
  assert.equal(isCombatIneffective(rifle1), true);
  assert.equal(day1.units.find((unit) => unit.id === "red-capital-garrison").supplyState, "supplied");

  const day2Result = advanceSupply(day1, { elapsedDays: 1, date: "2016-01-03", round: 6 });
  const day2 = day2Result.world;
  const read2 = (id) => day2.units.find((unit) => unit.id === id).readiness;
  assert.equal(read2("red-1st-rifles"), 70, "recovers past the threshold");
  assert.equal(day2.units.find((unit) => unit.id === "red-1st-rifles").supplyState, "supplied");
  assert.equal(read2("red-border-irregulars"), 70);
  assert.equal(read2("red-1st-armoured"), 50);
  assert.equal(read2("red-2nd-mechanised"), 50);
  assert.equal(read2("red-3rd-brigade"), 50);
  assert.equal(read2("red-1st-armoured-division"), 50);
  assert.equal(read2("red-7th-artillery"), 100);
  assert.equal(day2.supply.Redland.stock, 720);
  assert.equal(day2Result.events.length, 0);
});

// ---- shortfall, ineffective formations and recovery -------------------------

test("Tiny Planet with an extra battalion: deficit drains the stock, then shortfall drops readiness and power; a captured city restores supply", () => {
  const world = tinyWorld();
  world.units.push(landUnit("red-extra-battalion", "Redport Extra Battalion", "Redland", "battalion", "infantry"));
  assert.equal(totalUpkeepPerDay(world, "Redland"), 250);
  assert.equal(controlledSources(world, "Redland").dailyYield, 240);
  const redlandUnitCount = world.units.filter((unit) => unit.ownerCode === "Redland").length;

  // 72 days: the stock (720) covers the 10/day deficit exactly; still supplied.
  const after72 = advanceSupply(world, { elapsedDays: 72, date: "2016-03-13", round: 10 });
  assert.equal(after72.events.length, 0, "no shortfall event while the stock still covers the deficit");
  assert.equal(after72.world.supply.Redland.stock, 0);
  assert.equal(after72.world.supply.Redland.shortfall, 0);
  assert.equal(after72.world.units.find((unit) => unit.id === "red-1st-rifles").readiness, 100);
  assert.equal(after72.world.units.find((unit) => unit.id === "red-1st-rifles").supplyState, "supplied");
  assert.equal(after72.world.supply.Blueland.stock, 720, "Blueland is balanced and untouched");

  // Day 73: 240 available against 250 required → shortfall 10/250 = 0.04.
  const day73 = advanceSupply(after72.world, { elapsedDays: 1, date: "2016-03-14", round: 11, player: "Redland" });
  assert.equal(day73.world.supply.Redland.stock, 0);
  assert.equal(day73.world.supply.Redland.shortfall, 0.04);
  assert.equal(day73.world.supply.Redland.shortfallDays, 1);
  assert.equal(day73.world.supply.Redland.lastTickDate, "2016-03-14");
  const day73Red = dateReport(day73.reports, "Redland");
  assert.equal(day73Red.shortfall, 0.04);
  assert.equal(day73Red.stock, 0);
  assert.equal(day73Red.yield, 240);
  assert.equal(day73Red.upkeep, 250);
  assert.deepEqual(day73Red.ineffectiveUnitIds, []);
  assert.equal(day73.events.length, 1);
  const shortfallEvent = day73.events[0];
  assert.equal(shortfallEvent.title, "Supply shortfall for Redland");
  assert.equal(shortfallEvent.code, "SUPPLY_SHORTFALL");
  assert.equal(shortfallEvent.id, "engine-supply-20160314-redland-shortfall");
  assert.equal(shortfallEvent.playerRelated, true);
  assert.equal(shortfallEvent.importance, "major");
  assert.equal(shortfallEvent.date, "2016-03-14");
  assert.equal(shortfallEvent.round, 11);
  assert.equal(shortfallEvent.source, "engine");
  assert.equal(shortfallEvent.kind, "engine");
  assert.deepEqual(shortfallEvent.tags, ["Economy"]);
  assert.equal(shortfallEvent.notable, false);
  assert.equal(shortfallEvent.polity, "Redland");
  assert.equal(shortfallEvent.resource, "supply");
  assert.equal(typeof shortfallEvent.description, "string");
  assert.ok(shortfallEvent.description.length > 10);
  assert.deepEqual(Object.keys(shortfallEvent).sort(), [
    "code", "date", "description", "id", "importance", "kind", "notable",
    "playerRelated", "polity", "resource", "round", "source", "tags", "title",
  ]);
  // 40 × 0.04 × 1 day = 1.6 readiness lost; every Redland formation is short.
  const after73 = day73.world.units.filter((unit) => unit.ownerCode === "Redland");
  assert.equal(after73.length, redlandUnitCount);
  assert.equal(after73.every((unit) => unit.readiness === 98.4), true);
  assert.equal(after73.every((unit) => unit.supplyState === "shortfall"), true);
  assert.equal(day73.world.units.find((unit) => unit.id === "blue-1st-infantry").readiness, 100);
  assert.equal(day73.world.units.find((unit) => unit.id === "blue-1st-infantry").supplyState, "supplied");

  // A second shortfall tick emits no second shortfall event (coalesced).
  const day74 = advanceSupply(day73.world, { elapsedDays: 1, date: "2016-03-15", round: 12 });
  assert.equal(day74.events.length, 0);
  assert.equal(day74.world.supply.Redland.shortfall, 0.04);
  assert.equal(day74.world.supply.Redland.shortfallDays, 2);
  assert.equal(day74.world.units.find((unit) => unit.id === "red-1st-rifles").readiness, 96.8);

  // After 23 more days at 1.6/day: 96.8 − 36.8 = 60 exactly → combat ineffective,
  // all Redland formations at once, one coalesced event, power factor 0.8.
  const at60 = advanceSupply(day74.world, { elapsedDays: 23, date: "2016-04-07", round: 13, player: "Redland" });
  const redAt60 = at60.world.units.filter((unit) => unit.ownerCode === "Redland");
  assert.equal(redAt60.every((unit) => unit.readiness === 60), true);
  assert.equal(redAt60.every((unit) => unit.supplyState === "ineffective"), true);
  assert.equal(isCombatIneffective(redAt60[0]), true);
  assert.equal(readinessPowerFactor(redAt60), 0.8);
  assert.equal(readinessPowerFactor([unitWithReadiness(100)]), 1);
  const ineffectiveEvents = at60.events.filter((event) => event.code === SUPPLY_EVENT_CODES.ineffective);
  assert.equal(ineffectiveEvents.length, 1, "one event for the whole polity, not one per formation");
  assert.equal(ineffectiveEvents[0].title, `${redAt60.length} formations of Redland combat ineffective`);
  assert.equal(ineffectiveEvents[0].id, "engine-supply-20160407-redland-ineffective");
  assert.equal(ineffectiveEvents[0].playerRelated, true);
  assert.equal(ineffectiveEvents[0].importance, "major");
  assert.equal(at60.events.some((event) => event.code === SUPPLY_EVENT_CODES.shortfall), false, "no repeat shortfall event");
  assert.equal(at60.world.supply.Redland.shortfallDays, 25);

  // Capturing Bluehaven (+120/day) turns the deficit into a +110/day surplus:
  // the next day is supplied, stock refills, readiness recovers, and one
  // "Supply restored" event is emitted. Blueland loses the city's yield.
  const captured = clone(at60.world);
  captured.keySettlements["BLU-W"] = captured.keySettlements["BLU-W"].map((entry) => ({ ...entry, controller: "Redland" }));
  captured.keySettlements["BLU-W"][0].controller = "Redland";
  const dayAfterCapture = advanceSupply(captured, { elapsedDays: 1, date: "2016-04-08", round: 14, player: "Redland" });
  assert.equal(controlledSources(captured, "Redland").dailyYield, 360);
  assert.equal(controlledSources(captured, "Blueland").dailyYield, 120);
  assert.equal(dayAfterCapture.world.supply.Redland.shortfall, 0);
  assert.equal(dayAfterCapture.world.supply.Redland.stock, 110);
  assert.equal(dayAfterCapture.world.supply.Redland.shortfallDays, 0);
  assert.equal(dayAfterCapture.world.supply.Blueland.dailyYield, 120);
  const redAfter = dayAfterCapture.world.units.filter((unit) => unit.ownerCode === "Redland");
  assert.equal(redAfter.every((unit) => unit.readiness === 70), true, "+10 recovery from 60");
  assert.equal(redAfter.every((unit) => unit.supplyState === "supplied"), true);
  assert.equal(dayAfterCapture.events.length, 1);
  const restored = dayAfterCapture.events[0];
  assert.equal(restored.code, "SUPPLY_RESTORED");
  assert.equal(restored.title, "Supply restored for Redland");
  assert.equal(restored.id, "engine-supply-20160408-redland-restored");
  assert.equal(restored.importance, "minor");
  assert.equal(restored.playerRelated, true);

  // Once restored, further supplied days emit nothing more.
  const nextDay = advanceSupply(dayAfterCapture.world, { elapsedDays: 1, date: "2016-04-09", round: 15 });
  assert.equal(nextDay.events.length, 0);
  assert.equal(nextDay.world.supply.Redland.stock, 110 + 110);
  assert.equal(nextDay.world.units.find((unit) => unit.id === "red-1st-rifles").readiness, 80);
});

test("full shortfall (starvation): -40 readiness/day, ≤60 is ineffective, 0 readiness loses 1%/day and can be defeated", () => {
  const world = starvationWorld(redlandUnits().slice(0, 3)); // infantry 10 + irregular 8 + armour 16 = 34/day
  assert.equal(controlledSources(world, "Redland").dailyYield, 0);
  assert.equal(totalUpkeepPerDay(world, "Redland"), 34);
  const ensured = ensureSupplyState(world);
  assert.equal(ensured.supply.Redland.stock, 0);
  assert.equal(ensured.supply.Redland.cap, 0);

  // Day 1: 30 required against 0 → shortfall 1; readiness 100 → 60 (ineffective).
  const day1 = advanceSupply(world, { elapsedDays: 1, date: "2016-01-01", round: 1, player: "Redland" });
  assert.equal(day1.world.supply.Redland.shortfall, 1);
  assert.equal(day1.world.supply.Redland.stock, 0);
  assert.equal(day1.world.supply.Redland.shortfallDays, 1);
  for (const unit of day1.world.units) {
    assert.equal(unit.readiness, 60);
    assert.equal(unit.strength, 100, "no attrition yet: readiness only just reached 60");
    assert.equal(unit.supplyState, "ineffective");
  }
  assert.equal(day1.events.length, 2, "shortfall + combat ineffective");
  assert.equal(day1.events[0].code, "SUPPLY_SHORTFALL");
  assert.equal(day1.events[0].id, "engine-supply-20160101-redland-shortfall");
  assert.equal(day1.events[0].playerRelated, true);
  assert.equal(day1.events[1].code, "COMBAT_INEFFECTIVE");
  assert.equal(day1.events[1].title, "3 formations of Redland combat ineffective");
  assert.equal(day1.events[1].id, "engine-supply-20160101-redland-ineffective");
  assert.equal(day1.events[1].importance, "major");
  assert.equal(day1.events[1].playerRelated, true);
  const report1 = reportFor(day1.reports, "Redland");
  assert.equal(report1.shortfall, 1);
  assert.deepEqual(report1.ineffectiveUnitIds.slice().sort(), ["red-1st-armoured", "red-1st-rifles", "red-border-irregulars"]);

  // Day 2: readiness 20; still ineffective; no new ineffective event.
  const day2 = advanceSupply(day1.world, { elapsedDays: 1, date: "2016-01-02", round: 2, player: "Redland" });
  assert.equal(day2.events.length, 0, "already in shortfall and already ineffective: nothing new to announce");
  assert.equal(day2.world.units.every((unit) => unit.readiness === 20), true);
  assert.equal(day2.world.units.every((unit) => unit.strength === 100), true);
  assert.equal(day2.world.supply.Redland.shortfallDays, 2);
  assert.deepEqual(reportFor(day2.reports, "Redland").ineffectiveUnitIds.length, 3);

  // Day 3: readiness 0; 1%/day attrition begins; one coalesced attrition event.
  const day3 = advanceSupply(day2.world, { elapsedDays: 1, date: "2016-01-03", round: 3, player: "Redland" });
  assert.equal(day3.world.units.every((unit) => unit.readiness === 0), true);
  assert.equal(day3.world.units.every((unit) => unit.strength === 99), true);
  assert.equal(day3.world.units.every((unit) => unit.status === "idle"), true, "still above 0 strength");
  assert.equal(day3.events.length, 1);
  const attrition = day3.events[0];
  assert.equal(attrition.code, "SUPPLY_ATTRITION");
  assert.equal(attrition.id, "engine-supply-20160103-redland-attrition");
  assert.equal(attrition.title, "Attrition for Redland at zero readiness");
  assert.equal(attrition.importance, "major");
  assert.equal(attrition.playerRelated, true);
  assert.match(attrition.description, /3 formations of Redland are losing strength at zero readiness\./);
  assert.equal(day3.world.units.every((unit) => unit.supplyState === "ineffective"), true);

  // Day 4: 98.
  const day4 = advanceSupply(day3.world, { elapsedDays: 1, date: "2016-01-04", round: 4 });
  assert.equal(day4.world.units.every((unit) => unit.strength === 98), true);
  assert.equal(day4.events.length, 1);
  assert.equal(day4.events[0].code, "SUPPLY_ATTRITION");
  assert.equal(day4.events[0].playerRelated, false, "no player given");
  const report4 = reportFor(day4.reports, "Redland");
  assert.equal(report4.shortfall, 1);
  assert.equal(report4.stock, 0);
  assert.equal(report4.yield, 0);
  assert.equal(report4.upkeep, 33.66, "the day after attrition: 99% strength → 9.9 + 7.92 + 15.84");
});

test("a formation at 0 strength is marked defeated and stops costing upkeep and taking attrition", () => {
  const world = starvationWorld([landUnit("red-1st-rifles", "1st Redland Rifles", "Redland", "battalion", "infantry", { strength: 0.5, readiness: 0 })]);
  const day1 = advanceSupply(world, { elapsedDays: 1, date: "2016-01-05", round: 1 });
  const unit = day1.world.units[0];
  assert.equal(unit.strength, 0, "strength floors at 0");
  assert.equal(unit.status, "defeated");
  assert.equal(unit.readiness, 0);
  assert.equal(unit.supplyState, "ineffective");
  assert.equal(unit.upkeepPerDay, 0);
  assert.equal(day1.events.some((event) => event.code === "SUPPLY_ATTRITION"), true);
  assert.equal(day1.events.some((event) => event.code === "COMBAT_INEFFECTIVE"), false, "it was already at 0 readiness");

  assert.equal(totalUpkeepPerDay(day1.world, "Redland"), 0, "defeated formations cost no upkeep");
  const day2 = advanceSupply(day1.world, { elapsedDays: 1, date: "2016-01-06", round: 2 });
  const still = day2.world.units[0];
  assert.deepEqual(still, unit, "a defeated formation is left exactly as it is");
  assert.equal(day2.events.some((event) => event.code === "SUPPLY_ATTRITION"), false, "no attrition event for a defeated formation");
  assert.equal(day2.world.supply.Redland.shortfall, 0, "zero upkeep means no shortfall");
  assert.deepEqual(day2.events.map((event) => event.code), ["SUPPLY_RESTORED"], "the drain is gone, so supply is reported restored once");
  const day3 = advanceSupply(day2.world, { elapsedDays: 1, date: "2016-01-07", round: 3 });
  assert.equal(day3.events.length, 0, "the restoration is not announced again");
});

// ---- sub-day proportionality and 4 × 6 h vs 1 day ----------------------------

test("sub-day ticks are proportional: 4 × 6 h matches 1 day for supplied, deficit and zero-readiness states", () => {
  // (a) Supplied resting: +10/day → 4 × 0.25 gives the same world as one day.
  const supplied = tinyWorld();
  supplied.units.find((unit) => unit.id === "red-1st-rifles").readiness = 40;
  const oneDay = advanceSupply(supplied, { elapsedDays: 1, date: "2016-02-01", round: 20 });
  let four = supplied;
  for (let tick = 0; tick < 4; tick += 1) {
    four = advanceSupply(four, { elapsedDays: 0.25, date: "2016-02-01", round: 20 }).world;
  }
  assert.equal(oneDay.world.units.find((unit) => unit.id === "red-1st-rifles").readiness, 50);
  assert.equal(four.units.find((unit) => unit.id === "red-1st-rifles").readiness, 50);
  assert.deepEqual(four, oneDay.world, "same world byte-for-byte");

  // (b) Deficit from stock: 720 − 10/day → 4 × 0.25 matches 1 day.
  const deficit = tinyWorld();
  deficit.units.push(landUnit("red-extra-battalion", "Redport Extra Battalion", "Redland", "battalion", "infantry"));
  const deficitDay = advanceSupply(deficit, { elapsedDays: 1, date: "2016-02-02", round: 21 });
  let deficitFour = deficit;
  for (let tick = 0; tick < 4; tick += 1) {
    deficitFour = advanceSupply(deficitFour, { elapsedDays: 0.25, date: "2016-02-02", round: 21 }).world;
  }
  assert.equal(deficitDay.world.supply.Redland.stock, 710);
  assert.equal(deficitFour.supply.Redland.stock, 710);
  assert.deepEqual(deficitFour, deficitDay.world, "same world byte-for-byte");

  // (c) Already at zero readiness under shortfall: 1%/day attrition, 4 × 0.25 = 1 day.
  const zero = starvationWorld([landUnit("red-1st-rifles", "1st Redland Rifles", "Redland", "battalion", "infantry", { readiness: 0 })]);
  const zeroDay = advanceSupply(zero, { elapsedDays: 1, date: "2016-02-03", round: 22 });
  let zeroFour = zero;
  for (let tick = 0; tick < 4; tick += 1) {
    zeroFour = advanceSupply(zeroFour, { elapsedDays: 0.25, date: "2016-02-03", round: 22 }).world;
  }
  assert.equal(zeroDay.world.units[0].strength, 99);
  assert.equal(zeroFour.units[0].strength, 99);
  assert.equal(zeroDay.world.units[0].readiness, 0);
  assert.equal(zeroFour.units[0].readiness, 0);
  assert.deepEqual(zeroFour, zeroDay.world, "same world byte-for-byte");

  // (d) Fractional upkeep/readiness: one 6 h tick of a shortfall hits −10 readiness
  // and leaves strength untouched; stock moves fractionally under a deficit.
  const quarter = advanceSupply(starvationWorld([landUnit("u", "U", "Redland", "battalion", "infantry")]), {
    elapsedDays: 0.25, date: "2016-02-04", round: 23,
  });
  assert.equal(quarter.world.units[0].readiness, 90, "40 × 1 × 0.25 = 10");
  assert.equal(quarter.world.units[0].strength, 100);
  assert.equal(quarter.world.supply.Redland.shortfall, 1);
  assert.equal(quarter.world.supply.Redland.shortfallDays, 0.25);
});

// ---- events: coalescing, keys and dedupe ------------------------------------

test("events coalesce per polity and kind; shortfall, ineffective, restored and attrition keys are deterministic", () => {
  // Three formations, full starvation.
  const three = starvationWorld(redlandUnits().slice(0, 3));
  const day1 = advanceSupply(three, { elapsedDays: 1, date: "2016-01-01", round: 8, player: "Redland" });
  assert.deepEqual(day1.events.map((event) => event.code), ["SUPPLY_SHORTFALL", "COMBAT_INEFFECTIVE"]);
  assert.deepEqual(day1.events.map((event) => event.id), [
    "engine-supply-20160101-redland-shortfall",
    "engine-supply-20160101-redland-ineffective",
  ]);

  // A fresh equal unit reaching the same state later is announced on its own.
  const day2 = advanceSupply(day1.world, { elapsedDays: 1, date: "2016-01-02", round: 9, player: "Redland" });
  assert.equal(day2.events.length, 0, "no input is new on day 2");

  // Recover: give Redland yield (flat 120 → 120 > 30 upkeep) → restored once.
  const recoveredWorld = clone(day2.world);
  recoveredWorld.supplyRules.flatCityYield = 120;
  const day3 = advanceSupply(recoveredWorld, { elapsedDays: 1, date: "2016-01-03", round: 10, player: "Redland" });
  assert.equal(day3.world.supply.Redland.shortfall, 0);
  assert.equal(day3.world.supply.Blueland?.shortfall ?? 0, 0);
  assert.deepEqual(day3.events.map((event) => event.code), ["SUPPLY_RESTORED"]);
  assert.equal(day3.events[0].id, "engine-supply-20160103-redland-restored");
  assert.equal(day3.events[0].title, "Supply restored for Redland");
  assert.equal(day3.events[0].importance, "minor");
  assert.equal(day3.events[0].playerRelated, true);
  assert.equal(day3.world.units.every((unit) => unit.readiness === 30 && unit.supplyState === "ineffective"), true);

  // Day 4: still supplied, still recovering, no restored repeat.
  const day4 = advanceSupply(day3.world, { elapsedDays: 1, date: "2016-01-04", round: 11 });
  assert.equal(day4.events.length, 0);
  assert.equal(day4.world.units.every((unit) => unit.readiness === 40), true);

  // Day 5: readiness crosses above 60 (40 → 50 → 60 → 70): no event for
  // becoming effective again, and the ineffective event is not repeated.
  const day5 = advanceSupply(day4.world, { elapsedDays: 1, date: "2016-01-05", round: 12 });
  assert.equal(day5.world.units.every((unit) => unit.readiness === 50), true);
  assert.equal(day5.events.length, 0);

  // Re-enter shortfall on a later date → a new shortfall key for that date.
  const reenteredWorld = clone(day5.world);
  reenteredWorld.supplyRules.flatCityYield = 0;
  reenteredWorld.supply.Redland.stock = 0;
  const day6 = advanceSupply(reenteredWorld, { elapsedDays: 1, date: "2016-01-06", round: 13 });
  assert.equal(day6.events[0].id, "engine-supply-20160106-redland-shortfall");
  assert.equal(day6.events[0].code, "SUPPLY_SHORTFALL");
  assert.equal(day6.world.supply.Redland.shortfall, 1);
  assert.equal(day6.events.some((event) => event.code === "SUPPLY_RESTORED"), false, "restored only when recovering, not when falling short");

  // No per-unit spam: with many formations the event count stays one per kind.
  const manyUnits = [
    ...redlandUnits(),
    landUnit("red-extra-1", "Extra 1", "Redland", "battalion", "infantry"),
    landUnit("red-extra-2", "Extra 2", "Redland", "battalion", "infantry"),
  ];
  const many = advanceSupply(starvationWorld(manyUnits), { elapsedDays: 1, date: "2016-01-01", round: 1 });
  assert.equal(many.world.units.length, 10);
  assert.equal(many.events.length, 2, "one shortfall + one ineffective event for ten formations");
  assert.equal(many.events[1].title, "10 formations of Redland combat ineffective");
  assert.deepEqual(many.events.map((event) => event.id), [
    "engine-supply-20160101-redland-shortfall",
    "engine-supply-20160101-redland-ineffective",
  ]);
  assert.equal(new Set(many.events.map((event) => event.id)).size, many.events.length, "unique event keys");
});

test("a single newly ineffective formation uses singular wording; a single attritioning formation too", () => {
  const one = starvationWorld([landUnit("red-1st-rifles", "1st Redland Rifles", "Redland", "battalion", "infantry")]);
  const day1 = advanceSupply(one, { elapsedDays: 1, date: "2016-01-01", round: 1 });
  assert.equal(day1.events.find((event) => event.code === "COMBAT_INEFFECTIVE").title, "1 formation of Redland combat ineffective");
  assert.match(day1.events.find((event) => event.code === "COMBAT_INEFFECTIVE").description, /this formation cannot attack or support/);

  const zero = starvationWorld([landUnit("red-1st-rifles", "1st Redland Rifles", "Redland", "battalion", "infantry", { readiness: 0 })]);
  const day = advanceSupply(zero, { elapsedDays: 1, date: "2016-01-01", round: 1 });
  const attrition = day.events.find((event) => event.code === "SUPPLY_ATTRITION");
  assert.equal(attrition.title, "Attrition for Redland at zero readiness");
  assert.match(attrition.description, /1 formation of Redland is losing strength at zero readiness\./);
});

// ---- manpower: delta and persistence ----------------------------------------

test("manpower follows control gains and losses, while spending on raising and reinforcing sticks", () => {
  // Start Tiny Planet, raise a battalion: pool 8500 → 7500.
  let world = tinyWorld();
  const raised = raiseFormation(world, { owner: "Redland", cityId: "key-redport", player: "Redland", round: 1 });
  assert.equal(raised.ok, true);
  assert.equal(raised.cost, 1000);
  world = raised.world;
  assert.equal(world.supply.Redland.manpowerPool, 7500);
  assert.equal(world.supply.Redland.manpowerBase, 8500);
  assert.equal(ensureSupplyState(world).supply.Redland.manpowerPool, 7500, "ensure never resets spending");
  assert.equal(ensureSupplyState(world).supply.Redland.manpowerBase, 8500);

  // A supplied day: contribution still 8500, base still 8500 → pool stays 7500.
  let next = advanceSupply(world, { elapsedDays: 1, date: "2016-01-01", round: 2 }).world;
  assert.equal(next.supply.Redland.manpowerPool, 7500);
  assert.equal(next.supply.Redland.manpowerBase, 8500);

  // Lose Redford (310,000 → 3,100 manpower): contribution 5,400; the pool
  // loses exactly the 3,100 difference: 7,500 → 4,400.
  const lost = clone(next);
  lost.keySettlements["RED-E"] = lost.keySettlements["RED-E"].map((entry) => ({ ...entry, controller: "Blueland" }));
  next = advanceSupply(lost, { elapsedDays: 1, date: "2016-01-02", round: 3 }).world;
  assert.equal(controlledSources(lost, "Redland").manpowerContribution, 5400);
  assert.equal(next.supply.Redland.manpowerPool, 4400);
  assert.equal(next.supply.Redland.manpowerBase, 5400);

  // Retake Redford: contribution back to 8,500; pool regains 3,100: 4,400 → 7,500.
  const retaken = clone(next);
  retaken.keySettlements["RED-E"] = retaken.keySettlements["RED-E"].map((entry) => ({ ...entry, controller: "" }));
  next = advanceSupply(retaken, { elapsedDays: 1, date: "2016-01-03", round: 4 }).world;
  assert.equal(next.supply.Redland.manpowerPool, 7500);
  assert.equal(next.supply.Redland.manpowerBase, 8500);

  // Capture Bluehaven (470,000 → 4,700): contribution 13,200; pool +4,700 → 12,200.
  const gained = clone(next);
  gained.keySettlements["BLU-W"] = gained.keySettlements["BLU-W"].map((entry) => ({ ...entry, controller: "Redland" }));
  next = advanceSupply(gained, { elapsedDays: 1, date: "2016-01-04", round: 5 }).world;
  assert.equal(controlledSources(gained, "Redland").manpowerContribution, 13200);
  assert.equal(next.supply.Redland.manpowerPool, 12200);
  assert.equal(next.supply.Redland.manpowerBase, 13200);

  // A starting pool override is a starting balance, not a recurring grant: a
  // polity that spends down to 0 stays at 0 when control is unchanged.
  const poor = tinyWorld({ supplyRules: { ...clone(TINY_RULES), startingManpowerOverrides: { Redland: 1000, Blueland: 7500 } } });
  const poorEnsured = ensureSupplyState(poor);
  assert.equal(poorEnsured.supply.Redland.manpowerPool, 1000);
  assert.equal(poorEnsured.supply.Redland.manpowerBase, 8500);
  const poorDay = advanceSupply(poorEnsured, { elapsedDays: 1, date: "2016-01-01", round: 1 }).world;
  assert.equal(poorDay.supply.Redland.manpowerPool, 1000, "override pool is preserved, not reset to contribution");
  const poorSpent = raiseFormation(poorEnsured, { owner: "Redland", cityId: "key-redport", round: 1 });
  assert.equal(poorSpent.ok, true);
  assert.equal(poorSpent.world.supply.Redland.manpowerPool, 0);
  const poorAfter = advanceSupply(poorSpent.world, { elapsedDays: 1, date: "2016-01-02", round: 2 }).world;
  assert.equal(poorAfter.supply.Redland.manpowerPool, 0, "spending to zero stays at zero");
});

// ---- raising formations ------------------------------------------------------

test("raiseFormation creates a full-strength formation, charges its establishment, and maps classes/types", () => {
  const world = tinyWorld();
  const snapshot = clone(world);
  const result = raiseFormation(world, {
    owner: "Redland", cityId: "key-redport", player: "Redland", round: 7,
  });
  assert.equal(result.ok, true);
  assert.equal(result.cost, 1000);
  assert.deepEqual(world, snapshot, "input world untouched");
  assert.equal(world.units.length, 20);
  assert.equal(world.supply, undefined);
  assert.equal(result.world.units.length, 21);
  assert.equal(result.world.units[20], result.unit);

  const unit = result.unit;
  assert.equal(unit.id, "unit-redland-2nd-infantry-battalion-r7", "deterministic id from owner/name/round");
  assert.equal(unit.name, "2nd Infantry Battalion");
  assert.equal(unit.type, "infantry");
  assert.equal(unit.ownerCode, "Redland");
  assert.equal(unit.strength, 100);
  assert.equal(unit.readiness, 100);
  assert.equal(unit.source, "player");
  assert.equal(unit.status, "idle");
  assert.equal(unit.posture, "holding");
  assert.equal(unit.regionId, "RED-W");
  assert.equal(unit.echelon, "battalion");
  assert.equal(unit.maneuverClass, "infantry");
  assert.equal(unit.lng, -17.5);
  assert.equal(unit.lat, 0);
  assert.equal(unit.composition, "1 infantry battalion");
  assert.equal(unit.upkeepPerDay, 10);
  assert.equal(unit.supplyState, "supplied");

  assert.equal(result.world.supply.Redland.manpowerPool, 7500);
  assert.equal(result.world.supply.Redland.manpowerBase, 8500);
  assert.equal(result.world.supply.Redland.stock, 720);
  assert.equal(result.world.supply.Redland.dailyUpkeep, 250, "the new formation's upkeep shows at once");
  assert.equal(result.world.supply.Redland.dailyYield, 240);
  assert.equal(result.world.supply.Blueland.manpowerPool, 7500, "other powers are untouched");
  assert.equal(ensureSupplyState(result.world).supply.Redland.manpowerPool, 7500);

  // Next tick: the extra 10/day draws the stock down, and spending persists.
  const tick = advanceSupply(result.world, { elapsedDays: 1, date: "2016-01-01", round: 8 }).world;
  assert.equal(tick.supply.Redland.stock, 710);
  assert.equal(tick.supply.Redland.manpowerPool, 7500);
  assert.equal(tick.units.find((entry) => entry.id === unit.id).readiness, 100);

  // Default names count same-class, same-echelon formations: a second
  // infantry battalion is the 3rd, a brigade is the 1st brigade.
  const second = raiseFormation(result.world, { owner: "Redland", cityId: "Redport", player: "Redland", round: 8 });
  assert.equal(second.ok, true);
  assert.equal(second.unit.name, "3rd Infantry Battalion");
  assert.equal(second.unit.id, "unit-redland-3rd-infantry-battalion-r8");
  assert.equal(second.world.supply.Redland.manpowerPool, 6500);
  const brigade = raiseFormation(result.world, { owner: "Redland", cityId: "Redford", echelon: "brigade", maneuverClass: "infantry", round: 8 });
  assert.equal(brigade.ok, true);
  assert.equal(brigade.cost, 3000);
  assert.equal(brigade.unit.name, "2nd Infantry Brigade", "the existing 3rd Redland Infantry Brigade already counts");
  assert.equal(brigade.unit.composition, "3 infantry battalions");
  assert.equal(brigade.unit.upkeepPerDay, 30);
  assert.equal(brigade.world.supply.Redland.manpowerPool, 4500);

  // Every raisable class maps to the right unit type, class and composition.
  const classCases = [
    ["infantry", "infantry", "infantry", 10, "1 infantry battalion"],
    ["irregular", "infantry", "irregular", 8, "1 irregular battalion"],
    ["armour", "armor", "armour", 16, "1 armoured battalion"],
    ["mechanized", "armor", "mechanized", 15, "1 mechanised battalion"],
    ["artillery", "artillery", "artillery", 12, "1 artillery battalion"],
    ["garrison", "garrison", "garrison", 5, "1 garrison battalion"],
    ["armor", "armor", "armour", 16, "1 armoured battalion"],
  ];
  for (const [requested, type, canonical, upkeep, composition] of classCases) {
    const raised = raiseFormation(tinyWorld(), {
      owner: "Redland", cityId: "key-redport", echelon: "battalion", maneuverClass: requested, name: `Test ${requested}`, round: 1,
    });
    assert.equal(raised.ok, true, `${requested} can be raised`);
    assert.equal(raised.unit.type, type, `${requested} type`);
    assert.equal(raised.unit.maneuverClass, canonical, `${requested} maneuver class`);
    assert.equal(raised.unit.upkeepPerDay, upkeep, `${requested} upkeep`);
    assert.equal(raised.unit.composition, composition, `${requested} composition`);
    assert.equal(raised.cost, 1000);
  }

  // Brigade and division costs: battalion 1,000, brigade 3,000, division 9,000.
  const brigade2 = raiseFormation(tinyWorld(), { owner: "Redland", cityId: "key-redport", echelon: "brigade", name: "Brigade Test", round: 1 });
  assert.equal(brigade2.cost, 3000);
  assert.equal(brigade2.unit.upkeepPerDay, 30);
  assert.equal(brigade2.unit.composition, "3 infantry battalions");
  const richWorld = tinyWorld({ supplyRules: { ...clone(TINY_RULES), startingManpowerOverrides: { Redland: 9000, Blueland: 7500 } } });
  const division = raiseFormation(richWorld, { owner: "Redland", cityId: "key-redport", echelon: "division", name: "Division Test", round: 1 });
  assert.equal(division.ok, true);
  assert.equal(division.cost, 9000);
  assert.equal(division.world.supply.Redland.manpowerPool, 0);
  assert.equal(division.unit.upkeepPerDay, 90);
  assert.equal(division.unit.composition, "9 infantry battalions");
  const divisionNext = advanceSupply(division.world, { elapsedDays: 1, date: "2016-01-01", round: 2 }).world;
  assert.equal(divisionNext.supply.Redland.manpowerPool, 0, "zero after a 9,000 spend stays zero");
});

test("raiseFormation refuses clearly: no supply, owner, foreign city, bad echelon/class, insufficient manpower", () => {
  const world = tinyWorld();
  const snapshot = clone(world);
  const attempt = (args, patchWorld = world) => raiseFormation(patchWorld, {
    owner: "Redland", cityId: "key-redport", player: "Redland", round: 3, ...args,
  });

  // Inactive old save.
  const oldSave = { units: clone(TINY_UNITS), regionOwnershipOverrides: { ...TINY_OVERRIDES }, ownerCodes: ["Blueland", "Redland"] };
  const inactive = raiseFormation(oldSave, { owner: "Redland", cityId: "key-redport", round: 3 });
  assert.deepEqual(inactive, { ok: false, error: SUPPLY_MESSAGES.noSupply });
  assert.equal("world" in inactive, false);
  assert.equal(oldSave.supply, undefined);

  assert.deepEqual(attempt({ owner: "" }), { ok: false, error: SUPPLY_MESSAGES.noOwner });
  assert.deepEqual(attempt({ owner: "Blueland" }), { ok: false, error: SUPPLY_MESSAGES.notMine }, "owner must match the player");
  assert.deepEqual(attempt({ owner: "Redland", player: "Blueland" }), { ok: false, error: SUPPLY_MESSAGES.notMine });

  assert.deepEqual(attempt({ echelon: "regiment" }), { ok: false, error: SUPPLY_MESSAGES.badEchelon });
  assert.deepEqual(attempt({ echelon: "" }), { ok: false, error: SUPPLY_MESSAGES.badEchelon });
  for (const badClass of ["air", "naval", "tank", "", "mech"]) {
    assert.deepEqual(attempt({ maneuverClass: badClass }), { ok: false, error: SUPPLY_MESSAGES.badClass }, `class ${badClass}`);
  }

  assert.deepEqual(attempt({ cityId: "" }), { ok: false, error: SUPPLY_MESSAGES.noCity });
  assert.deepEqual(attempt({ cityId: "Atlantis" }), { ok: false, error: SUPPLY_MESSAGES.noCity });
  assert.deepEqual(attempt({ cityId: "key-bluehaven" }), { ok: false, error: SUPPLY_MESSAGES.notOwnCity }, "a foreign key settlement");
  assert.deepEqual(attempt({ cityId: "Bluehaven" }), { ok: false, error: SUPPLY_MESSAGES.notOwnCity }, "by city name too");

  // Division costs 9,000 against a pool of 8,500.
  assert.deepEqual(attempt({ echelon: "division" }), { ok: false, error: SUPPLY_MESSAGES.insufficientManpower });
  // A spent-down pool also refuses.
  const spent = raiseFormation(world, { owner: "Redland", cityId: "key-redport", player: "Redland", round: 3 });
  assert.equal(spent.world.supply.Redland.manpowerPool, 7500);
  assert.deepEqual(
    raiseFormation(spent.world, { owner: "Redland", cityId: "key-redport", echelon: "division", player: "Redland", round: 3 }),
    { ok: false, error: SUPPLY_MESSAGES.insufficientManpower },
  );
  // No formation cap: seven more battalions fit in 7,500 manpower; the eighth does not.
  let capped = spent.world;
  for (let index = 0; index < 7; index += 1) {
    const next = raiseFormation(capped, { owner: "Redland", cityId: "key-redport", player: "Redland", round: 4 + index });
    assert.equal(next.ok, true, `battalion ${index + 1} can be raised`);
    capped = next.world;
  }
  assert.equal(capped.units.filter((unit) => unit.ownerCode === "Redland").length, 18, "8 original + 9 raised; no cap");
  assert.equal(capped.supply.Redland.manpowerPool, 500);
  const eighth = raiseFormation(capped, { owner: "Redland", cityId: "key-redport", player: "Redland", round: 20 });
  assert.equal(eighth.ok, false, "a battalion costs 1,000; 500 is not enough");
  assert.equal(eighth.error, SUPPLY_MESSAGES.insufficientManpower);

  assert.deepEqual(world, snapshot, "refusals never mutate the world");
  assert.equal(SUPPLY_MESSAGES.noCity, "Choose one of your key settlements to raise the formation in.");
  for (const key of ["noSupply", "unknownUnit", "notMine", "noCity", "notOwnCity", "badEchelon", "badClass", "insufficientManpower", "alreadyFull", "invalidUnit", "pending", "defeated", "notLand", "noOwner"]) {
    assert.equal(typeof SUPPLY_MESSAGES[key], "string", `message ${key} exists`);
    assert.ok(SUPPLY_MESSAGES[key].length > 5);
    assert.equal(/[{}]|_/.test(SUPPLY_MESSAGES[key]), false, `message ${key} is a plain sentence`);
  }
});

test("raiseFormation is deterministic and keeps ids unique for repeated names and rounds", () => {
  const args = { owner: "Redland", cityId: "key-redport", echelon: "brigade", maneuverClass: "armour", name: "Redport Guards", player: "Redland", round: 7 };
  const first = raiseFormation(tinyWorld(), args);
  const again = raiseFormation(tinyWorld(), args);
  assert.deepEqual(first, again, "same input, same output");
  assert.equal(JSON.stringify(first), JSON.stringify(again));
  assert.equal(first.unit.id, "unit-redland-redport-guards-r7");
  assert.equal(first.unit.composition, "3 armoured battalions");

  const second = raiseFormation(first.world, args);
  assert.equal(second.ok, true);
  assert.equal(second.unit.id, "unit-redland-redport-guards-r7-2", "colliding id gets a deterministic suffix");
  assert.equal(second.unit.name, "Redport Guards");
  assert.equal(new Set([first.unit.id, second.unit.id]).size, 2);
  assert.equal(second.world.supply.Redland.manpowerPool, 2500);
  assert.equal(second.world.supply.Redland.dailyUpkeep, 240 + 48 + 48);
});

// ---- reinforcing formations --------------------------------------------------

test("reinforceFormation restores strength for ceil(restored/100 × establishment) manpower and updates the unit", () => {
  const world = tinyWorld();
  world.units.find((unit) => unit.id === "red-1st-rifles").strength = 50;
  world.units.find((unit) => unit.id === "red-1st-armoured-division").strength = 10;
  const snapshot = clone(world);

  const full = reinforceFormation(world, { unitId: "red-1st-rifles", player: "Redland" });
  assert.equal(full.ok, true);
  assert.equal(full.restored, 50);
  assert.equal(full.cost, 500, "50% of a 1,000 battalion");
  assert.equal(full.unit.strength, 100);
  assert.equal(full.unit.upkeepPerDay, 10);
  assert.equal(full.world.supply.Redland.manpowerPool, 8000);
  assert.equal(full.world.supply.Redland.manpowerBase, 8500);
  assert.equal(full.world.supply.Redland.dailyUpkeep, 110.4, "240 − 5 (rifle at 50%) − 129.6 (division at 10%) + 5 restored");
  assert.deepEqual(world, snapshot, "input world untouched");
  assert.equal(world.units.find((unit) => unit.id === "red-1st-rifles").strength, 50);
  assert.equal(ensureSupplyState(full.world).supply.Redland.manpowerPool, 8000);

  // A day passes: the 500 spent stays spent.
  const tick = advanceSupply(full.world, { elapsedDays: 1, date: "2016-01-01", round: 2 }).world;
  assert.equal(tick.supply.Redland.manpowerPool, 8000);
  assert.equal(tick.supply.Redland.manpowerBase, 8500);

  // Partial reinforcement by amount: 20 points of a battalion = 200 manpower.
  const damaged = clone(world);
  const partial = reinforceFormation(damaged, { unitId: "red-1st-rifles", player: "Redland", amount: 20 });
  assert.equal(partial.ok, true);
  assert.equal(partial.restored, 20);
  assert.equal(partial.cost, 200);
  assert.equal(partial.unit.strength, 70);
  assert.equal(partial.unit.upkeepPerDay, 7, "70% of 10");
  assert.equal(partial.world.supply.Redland.manpowerPool, 8300);
  assert.equal(partial.world.supply.Redland.dailyUpkeep, 107.4, "240 − 5 (rifle at 50%) − 129.6 (division at 10%) + 2 restored");
  // A top-up never exceeds 100: asking for 100 more restores only the missing 30.
  const topUp = reinforceFormation(partial.world, { unitId: "red-1st-rifles", player: "Redland", amount: 100 });
  assert.equal(topUp.restored, 30);
  assert.equal(topUp.cost, 300);
  assert.equal(topUp.unit.strength, 100);
  assert.equal(topUp.world.supply.Redland.manpowerPool, 8000);

  // Division reinforcement: 90 points of 9,000 = 8,100.
  const division = reinforceFormation(world, { unitId: "red-1st-armoured-division", player: "Redland" });
  assert.equal(division.ok, true);
  assert.equal(division.restored, 90);
  assert.equal(division.cost, 8100, "ceil(0.9 × 9,000)");
  assert.equal(division.unit.strength, 100);
  assert.equal(division.unit.upkeepPerDay, 144);
  assert.equal(division.world.supply.Redland.manpowerPool, 400);
  assert.equal(division.world.supply.Redland.dailyUpkeep, 235, "240 − 5 (rifle at 50%) − 129.6 (division at 10%) + 129.6 restored");

  // Fractional strength: 99.5 → 100 restores 0.5, costing ceil(5) = 5 for a battalion.
  const chipped = tinyWorld();
  chipped.units.find((unit) => unit.id === "red-1st-rifles").strength = 99.5;
  const chip = reinforceFormation(chipped, { unitId: "red-1st-rifles", player: "Redland" });
  assert.equal(chip.ok, true);
  assert.equal(chip.restored, 0.5);
  assert.equal(chip.cost, 5);
  assert.equal(chip.unit.strength, 100);
  assert.equal(chip.world.supply.Redland.manpowerPool, 8495);

  // A brigade at 50%: 50 points of 3,000 = 1,500.
  const bdeWorld = tinyWorld();
  bdeWorld.units.find((unit) => unit.id === "red-3rd-brigade").strength = 50;
  const bde = reinforceFormation(bdeWorld, { unitId: "red-3rd-brigade", player: "Redland" });
  assert.equal(bde.restored, 50);
  assert.equal(bde.cost, 1500);
  assert.equal(bde.unit.strength, 100);
  assert.equal(bde.world.supply.Redland.manpowerPool, 7000);

  // unitId lookup is trimmed / case-insensitive, and `player` may be omitted.
  const loose = reinforceFormation(world, { unitId: " RED-1ST-RIFLES " });
  assert.equal(loose.ok, true);
  assert.equal(loose.cost, 500);
});

test("reinforceFormation refuses clearly: supply, unit, ownership, arm, status, full strength, pool, bad amount", () => {
  const base = tinyWorld();
  const attempt = (args, patch = (world) => world) => reinforceFormation(patch(clone(base)), { unitId: "red-1st-rifles", player: "Redland", ...args });
  const withStrength = (id, strength) => (world) => {
    world.units.find((unit) => unit.id === id).strength = strength;
    return world;
  };

  // Inactive old save.
  const oldSave = { units: clone(TINY_UNITS) };
  const inactive = reinforceFormation(oldSave, { unitId: "red-1st-rifles", player: "Redland" });
  assert.deepEqual(inactive, { ok: false, error: SUPPLY_MESSAGES.noSupply });

  assert.deepEqual(attempt({ unitId: "not-a-unit" }), { ok: false, error: SUPPLY_MESSAGES.unknownUnit });
  assert.deepEqual(attempt({ unitId: "" }), { ok: false, error: SUPPLY_MESSAGES.unknownUnit });

  const noOwner = (world) => {
    world.units.find((unit) => unit.id === "red-1st-rifles").ownerCode = "";
    return world;
  };
  assert.deepEqual(attempt({}, noOwner), { ok: false, error: SUPPLY_MESSAGES.noOwner });

  assert.deepEqual(attempt({ player: "Blueland" }), { ok: false, error: SUPPLY_MESSAGES.notMine });

  assert.deepEqual(attempt({ unitId: "red-carrier" }), { ok: false, error: SUPPLY_MESSAGES.notLand }, "naval");
  const addAir = (world) => {
    world.units.push({ id: "red-air-wing", name: "Redland Air Wing", type: "air", maneuverClass: "air", ownerCode: "Redland", strength: 100, status: "idle" });
    return world;
  };
  assert.deepEqual(attempt({ unitId: "red-air-wing" }, addAir), { ok: false, error: SUPPLY_MESSAGES.notLand }, "air");

  const pending = (world) => {
    world.units.find((unit) => unit.id === "red-1st-rifles").status = "pending";
    return world;
  };
  assert.deepEqual(attempt({}, pending), { ok: false, error: SUPPLY_MESSAGES.pending });
  const defeated = (world) => {
    world.units.find((unit) => unit.id === "red-1st-rifles").status = "defeated";
    return world;
  };
  assert.deepEqual(attempt({}, defeated), { ok: false, error: SUPPLY_MESSAGES.defeated });

  assert.deepEqual(attempt({}, withStrength("red-1st-rifles", 100)), { ok: false, error: SUPPLY_MESSAGES.alreadyFull });
  assert.deepEqual(attempt({ amount: 0 }, withStrength("red-1st-rifles", 50)), { ok: false, error: SUPPLY_MESSAGES.invalidUnit });
  assert.deepEqual(attempt({ amount: -5 }, withStrength("red-1st-rifles", 50)), { ok: false, error: SUPPLY_MESSAGES.invalidUnit });
  assert.deepEqual(attempt({ amount: "lots" }, withStrength("red-1st-rifles", 50)), { ok: false, error: SUPPLY_MESSAGES.invalidUnit });
  const badStrength = (world) => {
    world.units.find((unit) => unit.id === "red-1st-rifles").strength = "full";
    return world;
  };
  assert.deepEqual(attempt({}, badStrength), { ok: false, error: SUPPLY_MESSAGES.invalidUnit });

  // Not enough in the pool: 50-point battalion repair costs 500; pool is 60.
  const poorWorld = tinyWorld({ supplyRules: { ...clone(TINY_RULES), startingManpowerOverrides: { Redland: 60, Blueland: 7500 } } });
  poorWorld.units.find((unit) => unit.id === "red-1st-rifles").strength = 50;
  assert.deepEqual(
    reinforceFormation(poorWorld, { unitId: "red-1st-rifles", player: "Redland" }),
    { ok: false, error: SUPPLY_MESSAGES.insufficientManpower },
  );
  assert.equal(ensureSupplyState(poorWorld).supply.Redland.manpowerPool, 60, "a refusal charges nothing");

  // Every message is a plain sentence, never the bare key.
  for (const [key, message] of Object.entries(SUPPLY_MESSAGES)) {
    assert.equal(typeof message, "string");
    assert.notEqual(message, key, `${key} message is not the bare key`);
    assert.ok(message.length > 10, `${key} is a sentence`);
  }
});

test("formationManpowerCost and reinforceManpowerCost follow the R5 tables", () => {
  assert.equal(formationManpowerCost("battalion"), 1000);
  assert.equal(formationManpowerCost("brigade"), 3000);
  assert.equal(formationManpowerCost("division"), 9000);
  assert.equal(formationManpowerCost({ echelon: "battalion" }), 1000);
  assert.equal(formationManpowerCost({ echelon: "brigade" }), 3000);
  assert.equal(formationManpowerCost({ echelon: "division" }), 9000);
  assert.equal(formationManpowerCost({}), 1000, "unknown echelon = one battalion");
  assert.equal(formationManpowerCost(undefined), 1000);

  const battalion = { echelon: "battalion" };
  const brigade = { echelon: "brigade" };
  const division = { echelon: "division" };
  assert.equal(reinforceManpowerCost(battalion, 10), 100);
  assert.equal(reinforceManpowerCost(battalion, 25), 250);
  assert.equal(reinforceManpowerCost(battalion, 50), 500);
  assert.equal(reinforceManpowerCost(battalion, 100), 1000);
  assert.equal(reinforceManpowerCost(brigade, 50), 1500);
  assert.equal(reinforceManpowerCost(division, 100), 9000);
  assert.equal(reinforceManpowerCost(division, 33.33), 3000, "ceil(2,999.7)");
  assert.equal(reinforceManpowerCost(battalion, 0), 0);
  assert.equal(reinforceManpowerCost(battalion, -10), 0);
  assert.equal(reinforceManpowerCost(battalion, 0.1), 1, "any fraction of a point costs at least one");
  assert.equal(reinforceManpowerCost(battalion, 33.34), 334, "ceil(333.4)");
  assert.equal(reinforceManpowerCost(battalion, 50.01), 501, "ceil(500.1)");
});

// ---- persistence, round-trip, save compatibility, determinism ----------------

test("save/reload round-trip preserves stock, readiness, manpower and the exact next tick", () => {
  // Raise a battalion, then let the 10/day deficit run the stock dry and lose readiness.
  let world = tinyWorld();
  world = raiseFormation(world, { owner: "Redland", cityId: "key-redport", player: "Redland", round: 3 }).world;
  const day80 = advanceSupply(world, { elapsedDays: 80, date: "2016-03-21", round: 4 }).world; // stock: 720 → 0; shortfall 0.004
  assert.equal(day80.supply.Redland.stock, 0);
  assert.equal(day80.supply.Redland.manpowerPool, 7500);
  assert.equal(day80.units.find((unit) => unit.id === "red-1st-rifles").readiness, 87.2);

  const reloaded = JSON.parse(JSON.stringify(day80));
  assert.deepEqual(reloaded, day80, "plain JSON keeps every field");

  const direct = advanceSupply(day80, { elapsedDays: 10, date: "2016-03-31", round: 5, player: "Redland" });
  const afterReload = advanceSupply(reloaded, { elapsedDays: 10, date: "2016-03-31", round: 5, player: "Redland" });
  assert.equal(JSON.stringify(afterReload.world), JSON.stringify(direct.world), "byte-identical ticks after reload");
  assert.equal(JSON.stringify(afterReload.events), JSON.stringify(direct.events));
  assert.equal(JSON.stringify(afterReload.reports), JSON.stringify(direct.reports));

  const red = direct.world.supply.Redland;
  assert.equal(red.stock, 0);
  assert.equal(red.shortfall, 0.04);
  assert.equal(red.manpowerPool, 7500, "spending survives the save");
  assert.equal(red.manpowerBase, 8500);
  assert.equal(red.lastTickDate, "2016-03-31");
  assert.equal(red.lastTickRound, 5);
  assert.equal(red.shortfallDays, 90, "80 days in the first tick plus 10 more");
  assert.equal(direct.world.units.find((unit) => unit.id === "red-1st-rifles").readiness, 71.2);
  assert.equal(direct.world.units.find((unit) => unit.id === "red-1st-rifles").supplyState, "shortfall");
  assert.equal(direct.world.units.find((unit) => unit.id === "red-1st-rifles").upkeepPerDay, 10);
  assert.equal(direct.world.units.find((unit) => unit.id === "red-extra" || unit.id === "unit-redland-2nd-infantry-battalion-r3").strength, 100);

  // Reinforce after reload: strength and pool both persist through another round-trip.
  const damaged = JSON.parse(JSON.stringify(direct.world));
  damaged.units.find((unit) => unit.id === "red-1st-rifles").strength = 40;
  const reinforced = reinforceFormation(damaged, { unitId: "red-1st-rifles", player: "Redland" });
  assert.equal(reinforced.ok, true);
  assert.equal(reinforced.restored, 60);
  assert.equal(reinforced.cost, 600);
  const savedAgain = JSON.parse(JSON.stringify(reinforced.world));
  assert.equal(savedAgain.supply.Redland.manpowerPool, 6900);
  assert.equal(savedAgain.units.find((unit) => unit.id === "red-1st-rifles").strength, 100);
  const afterReload2 = advanceSupply(savedAgain, { elapsedDays: 1, date: "2016-04-01", round: 6 }).world;
  assert.equal(afterReload2.supply.Redland.manpowerPool, 6900);
});

test("old saves without key settlements or rules are untouched: no supply block, no starvation, no refusals only", () => {
  const oldSave = {
    units: [
      landUnit("old-1st", "Old 1st", "Redland", "battalion", "infantry", { readiness: 55, status: "engaged" }),
      landUnit("old-2nd", "Old 2nd", "Blueland", "division", "armour"),
      navalUnit("old-ship", "Old Ship", "Redland"),
    ],
    regionOwnershipOverrides: { "R-1": "Redland", "R-2": "Blueland" },
    ownerCodes: ["Blueland", "Redland"],
  };
  const snapshot = clone(oldSave);
  assert.equal(supplyActive(oldSave), false);
  assert.equal(ensureSupplyState(oldSave), oldSave, "ensure returns the very same object");
  assert.equal("supply" in ensureSupplyState(oldSave), false);

  const result = advanceSupply(oldSave, { elapsedDays: 30, date: "2016-01-01", round: 1 });
  assert.equal(result.world, oldSave, "no-op returns the same world");
  assert.deepEqual(result.world, snapshot, "nothing added, nothing starved");
  assert.deepEqual(result.events, []);
  assert.deepEqual(result.reports, []);
  assert.equal("supply" in result.world, false);
  assert.equal(result.world.units[0].readiness, 55, "readiness untouched");
  assert.equal(result.world.units[0].supplyState, undefined, "no supply fields invented");
  assert.equal(result.world.units[1].readiness, undefined);

  assert.equal(supplyOverview(oldSave), null);
  assert.equal(supplyOverview(oldSave, { polity: "Redland" }), null);
  assert.deepEqual(
    raiseFormation(oldSave, { owner: "Redland", cityId: "key-redport", round: 1 }),
    { ok: false, error: SUPPLY_MESSAGES.noSupply },
  );
  assert.deepEqual(
    reinforceFormation(oldSave, { unitId: "old-1st", player: "Redland" }),
    { ok: false, error: SUPPLY_MESSAGES.noSupply },
  );
  assert.deepEqual(oldSave, snapshot);
});

test("advanceSupply is deterministic, never mutates inputs and handles zero-length ticks without inventing events", () => {
  const world = starvationWorld(redlandUnits().slice(0, 4));
  const snapshot = clone(world);
  const a = advanceSupply(world, { elapsedDays: 1, date: "2016-01-01", round: 2, player: "Redland" });
  const b = advanceSupply(world, { elapsedDays: 1, date: "2016-01-01", round: 2, player: "Redland" });
  assert.equal(JSON.stringify(a), JSON.stringify(b), "byte-identical output");
  assert.deepEqual(a, b);
  assert.deepEqual(world, snapshot, "input untouched");
  assert.equal(world.supply, undefined);
  assert.equal(world.units[0].readiness, undefined, "unit objects are not mutated in place");
  assert.equal(world.units[0].supplyState, undefined);

  // A zero-length tick keeps the state as it was and announces nothing, even
  // when the polity is already in shortfall.
  const entered = advanceSupply(world, { elapsedDays: 1, date: "2016-01-01", round: 2 }).world;
  const zero = advanceSupply(entered, { elapsedDays: 0, date: "2016-01-01", round: 2 });
  assert.deepEqual(zero.events, []);
  assert.equal(zero.world.supply.Redland.shortfall, 1, "still short after no time passes");
  assert.equal(zero.world.supply.Redland.stock, 0);
  assert.equal(zero.world.units[0].readiness, 60, "no change without time");
  assert.equal(zero.world.supply.Redland.lastTickRound, 2);

  // A skipped tick with a negative elapsed time is treated as no time too.
  const negative = advanceSupply(entered, { elapsedDays: -3, date: "2016-01-02", round: 3 });
  assert.equal(negative.world.units[0].readiness, 60);
  assert.equal(negative.world.supply.Redland.shortfall, 1);
});

test("supplyOverview: shapes for Tiny Planet, Emutopia, filtered views, current state and no mutation", () => {
  const world = tinyWorld();
  const snapshot = clone(world);
  const overview = supplyOverview(world);
  assert.notEqual(overview, null);
  assert.equal(overview.active, true);
  assert.equal(overview.rules.flatCityYield, 120);
  assert.equal(overview.rules.startingStockMultiplier, 3);
  assert.equal(overview.polities.length, 2);
  assert.deepEqual(overview.polities.map((row) => row.polity), ["Redland", "Blueland"]);
  assert.equal(overview.units.length, 20);
  assert.equal(overview.keySettlements.length, 4);
  assert.deepEqual(world, snapshot, "overview never mutates the world");
  assert.equal(world.supply, undefined, "state is computed virtually when absent");

  const red = overview.polities[0];
  assert.equal(red.polity, "Redland");
  assert.equal(red.stock, 720);
  assert.equal(red.cap, 720);
  assert.equal(red.dailyYield, 240);
  assert.equal(red.dailyUpkeep, 240);
  assert.equal(red.net, 0);
  assert.equal(red.shortfall, 0);
  assert.equal(red.shortfallRatio, 0);
  assert.equal(red.manpowerPool, 8500);
  assert.equal(red.manpowerBase, 8500);
  assert.equal(red.cityYield, 240);
  assert.equal(red.facilityYield, 0);
  assert.deepEqual(red.sources, {
    cities: [
      { id: "key-redport", name: "Redport", regionId: "RED-W", population: 540000, yield: 120 },
      { id: "key-redford", name: "Redford", regionId: "RED-E", population: 310000, yield: 120 },
    ],
    facilities: [],
    cityYield: 240,
    facilityYield: 0,
    dailyYield: 240,
    manpowerContribution: 8500,
  });
  assert.equal(red.unitsCount, 10);
  assert.equal(red.ineffectiveCount, 0);
  assert.equal(red.keySettlements.length, 2);
  assert.deepEqual(red.keySettlements.map((entry) => entry.id), ["key-redport", "key-redford"]);
  assert.deepEqual(red.facilities, []);
  assert.equal(red.units.length, 10);
  assert.deepEqual(Object.keys(red.units[0]).sort(), [
    "combatIneffective", "echelon", "id", "maneuverClass", "name", "ownerCode",
    "readiness", "status", "strength", "upkeepPerDay",
  ]);
  assert.deepEqual(red.units.find((row) => row.id === "red-1st-rifles"), {
    id: "red-1st-rifles",
    name: "1st Redland Rifles",
    readiness: 100,
    upkeepPerDay: 10,
    combatIneffective: false,
    status: "idle",
    strength: 100,
    echelon: "battalion",
    maneuverClass: "infantry",
    ownerCode: "Redland",
  });
  assert.equal(overview.units.find((row) => row.id === "red-capital-garrison").upkeepPerDay, 5);
  assert.equal(overview.units.find((row) => row.id === "red-carrier").upkeepPerDay, 0);

  // Filtered view: only Redland's row, units and keys.
  const redOnly = supplyOverview(world, { polity: "Redland" });
  assert.deepEqual(redOnly.polities.map((row) => row.polity), ["Redland"]);
  assert.equal(redOnly.units.every((row) => row.ownerCode === "Redland"), true);
  assert.equal(redOnly.units.length, 10);
  assert.equal(redOnly.keySettlements.length, 2);
  assert.equal(supplyOverview(world, { polity: "Nobody" }).polities.length, 0);
  assert.equal(supplyOverview(world, { polity: "Nobody" }).units.length, 0);
  assert.equal(supplyOverview(world, { polity: "redland" }).polities[0].polity, "Redland", "case-insensitive");
  assert.equal(supplyOverview(world, { polity: "" }).polities.length, 2);

  // After a shortfall tick, overview reflects stored stock, shortfall and states.
  const starving = starvationWorld(redlandUnits().slice(0, 2));
  const day1 = advanceSupply(starving, { elapsedDays: 1, date: "2016-01-01", round: 1 }).world;
  const overStarving = supplyOverview(day1);
  const row = overStarving.polities[0];
  assert.equal(row.polity, "Redland");
  assert.equal(row.stock, 0);
  assert.equal(row.cap, 0);
  assert.equal(row.dailyYield, 0);
  assert.equal(row.dailyUpkeep, 18, "infantry battalion 10 + irregular battalion 8");
  assert.equal(row.net, -18);
  assert.equal(row.shortfall, 1);
  assert.equal(row.shortfallRatio, 1);
  assert.equal(row.manpowerPool, 8500);
  assert.equal(row.ineffectiveCount, 2);
  assert.equal(row.unitsCount, 2);
  assert.equal(row.units.every((unit) => unit.combatIneffective === true && unit.readiness === 60 && unit.status === "idle"), true);
  assert.deepEqual(row.units.map((unit) => unit.upkeepPerDay), [10, 8]);

  // Emutopia: four polities with exact totals, sources and facilities.
  const emuOverview = supplyOverview(emutopiaWorld());
  assert.deepEqual(emuOverview.polities.map((entry) => entry.polity), ["Emutopia", "Kiwiland", "Cassowary Rebels", "Kaguland"]);
  const emuRow = emuOverview.polities[0];
  assert.equal(emuRow.stock, 2256);
  assert.equal(emuRow.cap, 2256);
  assert.equal(emuRow.dailyYield, 752);
  assert.equal(emuRow.dailyUpkeep, 88);
  assert.equal(emuRow.net, 664);
  assert.equal(emuRow.cityYield, 542);
  assert.equal(emuRow.facilityYield, 210);
  assert.equal(emuRow.manpowerPool, 171000);
  assert.equal(emuRow.unitsCount, 4);
  assert.equal(emuRow.ineffectiveCount, 0);
  assert.equal(emuRow.keySettlements.length, 8);
  assert.equal(emuRow.facilities.length, 19);
  assert.equal(emuRow.facilities.every((facility) => typeof facility.tokenId === "string" && facility.tokenId.length > 0), true);
  assert.equal(emuRow.facilities.every((facility) => facility.yield > 0), true);
  assert.equal(emuRow.facilities.reduce((sum, facility) => sum + facility.yield, 0), 210);
  const kiwiRow = emuOverview.polities[1];
  assert.equal(kiwiRow.dailyYield, 304);
  assert.equal(kiwiRow.dailyUpkeep, 55);
  assert.equal(kiwiRow.net, 249);
  assert.equal(kiwiRow.manpowerPool, 29400);
  assert.equal(kiwiRow.unitsCount, 4);
  assert.equal(kiwiRow.units.find((unit) => unit.id === "kiw-southern-air-wing").upkeepPerDay, 10);
  assert.equal(kiwiRow.units.find((unit) => unit.id === "kiw-southern-air-wing").maneuverClass, "air");
  const kagRow = emuOverview.polities[3];
  assert.equal(kagRow.dailyYield, 125);
  assert.equal(kagRow.dailyUpkeep, 15);
  assert.equal(kagRow.net, 110);
  assert.equal(kagRow.manpowerPool, 2600);
  assert.equal(emuOverview.units.length, 11);
  assert.equal(emuOverview.keySettlements.length, 19);
  assert.equal(emuOverview.keySettlements.filter((entry) => entry.administrative === true).length, 13);
});

// ---- integration with the other pure rules ----------------------------------

test("move/contact statuses from the order layer do not recover readiness; a withdrawn unit resumes recovery once idle", () => {
  const world = tinyWorld();
  world.units.find((unit) => unit.id === "red-1st-rifles").readiness = 50;
  world.units.find((unit) => unit.id === "red-1st-rifles").status = "engaged";
  world.units.find((unit) => unit.id === "red-1st-rifles").committedTo = "engagement-1";
  world.units.find((unit) => unit.id === "red-1st-rifles").posture = "holding";
  const engaged = advanceSupply(world, { elapsedDays: 1, date: "2016-01-01", round: 1 }).world;
  assert.equal(engaged.units.find((unit) => unit.id === "red-1st-rifles").readiness, 50);

  // Withdrawing (status and posture as the order layer sets them): no recovery.
  const withdrawing = clone(engaged);
  Object.assign(withdrawing.units.find((unit) => unit.id === "red-1st-rifles"), { status: "withdrawing", posture: "withdrawing" });
  const w2 = advanceSupply(withdrawing, { elapsedDays: 1, date: "2016-01-02", round: 2 }).world;
  assert.equal(w2.units.find((unit) => unit.id === "red-1st-rifles").readiness, 50);

  // Back to idle with no commitment: recovery resumes at +10/day.
  const resting = clone(w2);
  Object.assign(resting.units.find((unit) => unit.id === "red-1st-rifles"), { status: "idle", posture: "holding" });
  delete resting.units.find((unit) => unit.id === "red-1st-rifles").committedTo;
  const r1 = advanceSupply(resting, { elapsedDays: 1, date: "2016-01-03", round: 3 }).world;
  assert.equal(r1.units.find((unit) => unit.id === "red-1st-rifles").readiness, 60);
  assert.equal(r1.units.find((unit) => unit.id === "red-1st-rifles").supplyState, "ineffective");
  const r2 = advanceSupply(r1, { elapsedDays: 1, date: "2016-01-04", round: 4 }).world;
  assert.equal(r2.units.find((unit) => unit.id === "red-1st-rifles").readiness, 70);
  assert.equal(r2.units.find((unit) => unit.id === "red-1st-rifles").supplyState, "supplied");
});

// ---- Stage 3: control-aware supply (spec §10.1.1, R4/R5) -------------------

// A compact two-sided frontier for capture economics. NSW has two keys (Sydney
// on the coast, Canberra inland); each key has facility markers bound to economy
// tokens near it. QLD is Emutopia's single-key home region; KIW is Kiwiland's.
//   Sydney  pop 5,300,000 -> 131 SP/day, 53,000 manpower
//   Canberra pop 450,000  ->  34 SP/day,  4,500 manpower
//   Brisbane pop 2,500,000 -> 75 SP/day, 25,000 manpower
//   Auckland pop 1,650,000 -> 58 SP/day, 16,500 manpower
// Facilities: NSW factory (Sydney) 20, NSW power (Canberra) 10, NSW rig
// (Canberra) 15, QLD factory 20, KIW power 10.
// Start: Emutopia 240 city + 65 facility = 305/day, 82,500 manpower;
//        Kiwiland  58 city + 10 facility =  68/day, 16,500 manpower.
const stage3World = (overrides = {}) => ({
  keySettlements: {
    NSW: [
      { id: "key-sydney", name: "Sydney", regionId: "NSW", kind: "city", city: "Sydney", lng: 151.2, lat: -33.86, population: 5300000, administrative: false, ownerCode: "Emutopia" },
      { id: "key-canberra", name: "Canberra", regionId: "NSW", kind: "city", city: "Canberra", lng: 149.13, lat: -35.28, population: 450000, administrative: true, ownerCode: "Emutopia" },
    ],
    QLD: [
      { id: "key-brisbane", name: "Brisbane", regionId: "QLD", kind: "city", city: "Brisbane", lng: 153.02, lat: -27.47, population: 2500000, administrative: true, ownerCode: "Emutopia" },
    ],
    KIW: [
      { id: "key-auckland", name: "Auckland", regionId: "KIW", kind: "city", city: "Auckland", lng: 174.76, lat: -36.85, population: 1650000, administrative: true, ownerCode: "Kiwiland" },
    ],
  },
  regionOwnershipOverrides: { NSW: "Emutopia", QLD: "Emutopia", KIW: "Kiwiland" },
  supplyRules: { version: 1, startingStockMultiplier: 3 },
  units: [
    landUnit("emu-1st", "1st Emutopia", "Emutopia", "battalion", "infantry"),
    landUnit("kiw-1st", "1st Kiwiland", "Kiwiland", "battalion", "infantry"),
  ],
  economyDefinition: {
    tokens: {
      instances: [
        { id: "nsw-factory-near-syd", type: "factory", owner: "Emutopia", region: "NSW" },
        { id: "nsw-power-near-cbr", type: "power", owner: "Emutopia", region: "NSW" },
        { id: "nsw-rig-near-cbr", type: "onshore_rig", owner: "Emutopia", region: "NSW" },
        { id: "qld-factory-bri", type: "factory", owner: "Emutopia", region: "QLD" },
        { id: "kiw-power-akl", type: "power", owner: "Kiwiland", region: "KIW" },
        { id: "nsw-office", type: "office", owner: "Emutopia", region: "NSW" },
      ],
    },
  },
  markers: [
    { id: "marker-nsw-factory-syd", name: "Sydney Works", kind: "factory", ownerCode: "Emutopia", regionId: "NSW", lng: 151.0, lat: -33.8, status: "active", economySite: { tokenId: "nsw-factory-near-syd", type: "factory" } },
    { id: "marker-nsw-power-cbr", name: "Canberra Grid", kind: "power", ownerCode: "Emutopia", regionId: "NSW", lng: 149.2, lat: -35.2, status: "active", economySite: { tokenId: "nsw-power-near-cbr", type: "power" } },
    { id: "marker-nsw-rig-cbr", name: "Canberra Rig", kind: "onshore_rig", ownerCode: "Emutopia", regionId: "NSW", lng: 149.0, lat: -35.35, status: "active", economySite: { tokenId: "nsw-rig-near-cbr", type: "onshore_rig" } },
    { id: "marker-qld-factory-bri", name: "Brisbane Works", kind: "factory", ownerCode: "Emutopia", regionId: "QLD", lng: 153.0, lat: -27.5, status: "active", economySite: { tokenId: "qld-factory-bri", type: "factory" } },
    { id: "marker-kiw-power-akl", name: "Auckland Grid", kind: "power", ownerCode: "Kiwiland", regionId: "KIW", lng: 174.7, lat: -36.9, status: "active", economySite: { tokenId: "kiw-power-akl", type: "power" } },
  ],
  ownerCodes: ["Emutopia", "Kiwiland"],
  ...overrides,
});

const facilityTokenIds = (sources) => sources.facilities.map((facility) => facility.tokenId);
const cityIds = (sources) => sources.cities.map((city) => city.id);

test("Stage 3 supply: capturing a key moves its yield, facilities and manpower to the captor; a contested region splits by nearest key", () => {
  const world = stage3World();
  const emu0 = controlledSources(world, "Emutopia");
  const kiw0 = controlledSources(world, "Kiwiland");
  assert.deepEqual([emu0.cityYield, emu0.facilityYield, emu0.dailyYield, emu0.manpowerContribution], [240, 65, 305, 82500]);
  assert.deepEqual([kiw0.cityYield, kiw0.facilityYield, kiw0.dailyYield, kiw0.manpowerContribution], [58, 10, 68, 16500]);

  // Kiwiland captures Canberra (the administrative key): NSW becomes contested.
  const taken = applyCaptureControl(world, {
    targetId: "key-canberra", captor: "Kiwiland", byUnitId: "kiw-1st", date: "2016-01-05", round: 2,
  });
  const after = taken.world;
  assert.ok(taken.change && taken.change.keyChanged);
  assert.equal(taken.change.regionChange.regionId, "NSW");
  assert.equal(taken.change.regionChange.toContested, true);
  assert.equal(taken.change.regionChange.toController, "");

  // The key keeps its nominal owner, records its captor and date.
  const canberra = keySettlementList(after).find((key) => key.id === "key-canberra");
  assert.equal(canberra.controller, "Kiwiland");
  assert.equal(canberra.ownerCode, "Emutopia", "capture never changes sovereignty");
  assert.equal(canberra.controllerSince, "2016-01-05");
  assert.equal(canberra.capturedBy, "kiw-1st");
  const normalised = normalizeKeySettlements(after.keySettlements);
  assert.equal(normalised.NSW.find((key) => key.id === "key-canberra").controllerSince, "2016-01-05");
  assert.equal(normalised.NSW.find((key) => key.id === "key-canberra").capturedBy, "kiw-1st");

  // Emutopia loses Canberra's city yield, manpower, power plant and rig; it
  // keeps Sydney, the Sydney factory, Brisbane and its factory.
  const emu = controlledSources(after, "Emutopia");
  assert.deepEqual(cityIds(emu), ["key-sydney", "key-brisbane"]);
  assert.deepEqual(facilityTokenIds(emu), ["nsw-factory-near-syd", "qld-factory-bri"]);
  assert.deepEqual([emu.cityYield, emu.facilityYield, emu.dailyYield, emu.manpowerContribution], [206, 40, 246, 78000]);
  assert.equal(emu.facilities.find((facility) => facility.tokenId === "nsw-factory-near-syd").controller, "Emutopia");
  assert.equal(emu.facilities.find((facility) => facility.tokenId === "nsw-factory-near-syd").keyId, "key-sydney");

  // Kiwiland gains Canberra's yield/manpower plus the facilities nearest it.
  const kiw = controlledSources(after, "Kiwiland");
  assert.deepEqual(cityIds(kiw), ["key-canberra", "key-auckland"]);
  assert.deepEqual(facilityTokenIds(kiw), ["nsw-power-near-cbr", "nsw-rig-near-cbr", "kiw-power-akl"]);
  assert.deepEqual([kiw.cityYield, kiw.facilityYield, kiw.dailyYield, kiw.manpowerContribution], [92, 35, 127, 21000]);
  assert.equal(kiw.facilities.find((facility) => facility.tokenId === "nsw-power-near-cbr").controller, "Kiwiland");
  assert.equal(kiw.facilities.find((facility) => facility.tokenId === "nsw-power-near-cbr").keyId, "key-canberra");
  assert.equal(kiw.facilities.find((facility) => facility.tokenId === "nsw-power-near-cbr").markerId, "marker-nsw-power-cbr");
  // Nothing is created or destroyed: the two sides' yields still sum to 373.
  assert.equal(emu.dailyYield + kiw.dailyYield, 305 + 68);
  assert.equal(emu.manpowerContribution + kiw.manpowerContribution, 82500 + 16500);

  // The same split holds when the key controllers are set without markers
  // carrying an explicit controller: attribution follows the nearest key.
  const direct = stage3World();
  direct.keySettlements.NSW[1].controller = "Kiwiland";
  assert.deepEqual([cityIds(controlledSources(direct, "Emutopia")), facilityTokenIds(controlledSources(direct, "Emutopia"))], [
    ["key-sydney", "key-brisbane"], ["nsw-factory-near-syd", "qld-factory-bri"],
  ]);
  assert.deepEqual([controlledSources(direct, "Emutopia").dailyYield, controlledSources(direct, "Kiwiland").dailyYield], [246, 127]);
});

test("Stage 3 supply: full control sweeps every facility to the controller, and recapture reverses it", () => {
  const world = stage3World();
  const afterCanberra = applyCaptureControl(world, {
    targetId: "key-canberra", captor: "Kiwiland", byUnitId: "kiw-1st", date: "2016-01-05", round: 2,
  }).world;

  // Kiwiland takes Sydney too: NSW is now controlled by Kiwiland and every
  // facility in the region follows the controller.
  const controlled = applyCaptureControl(afterCanberra, {
    targetId: "key-sydney", captor: "Kiwiland", byUnitId: "kiw-1st", date: "2016-01-07", round: 3,
  }).world;
  const control = regionControlMap(controlled).NSW;
  assert.equal(control.controller, "Kiwiland");
  assert.equal(control.contested, false);
  assert.deepEqual(control.holders, ["Kiwiland"]);
  assert.equal(control.sovereignty, "Emutopia", "sovereignty stays with the nominal owner");
  assert.deepEqual(controlled.regionOwnershipOverrides.NSW, "Kiwiland", "the map/ledger controller changes");

  const kiwFull = controlledSources(controlled, "Kiwiland");
  assert.deepEqual(cityIds(kiwFull), ["key-sydney", "key-canberra", "key-auckland"]);
  assert.deepEqual(facilityTokenIds(kiwFull), ["nsw-factory-near-syd", "nsw-power-near-cbr", "nsw-rig-near-cbr", "kiw-power-akl"]);
  assert.deepEqual([kiwFull.cityYield, kiwFull.facilityYield, kiwFull.dailyYield, kiwFull.manpowerContribution], [223, 55, 278, 74000]);
  assert.equal(kiwFull.facilities.every((facility) => facility.controller === "Kiwiland" && facility.keyId === ""), true);
  const emuFull = controlledSources(controlled, "Emutopia");
  assert.deepEqual(cityIds(emuFull), ["key-brisbane"]);
  assert.deepEqual(facilityTokenIds(emuFull), ["qld-factory-bri"]);
  assert.deepEqual([emuFull.cityYield, emuFull.facilityYield, emuFull.dailyYield, emuFull.manpowerContribution], [75, 20, 95, 25000]);
  assert.equal(kiwFull.dailyYield + emuFull.dailyYield, 373);

  // Recapture Canberra by Emutopia: NSW is contested again. Each side keeps the
  // key and the facilities nearest the keys it holds (Emutopia: Canberra's
  // power and rig; Kiwiland: Sydney's factory).
  const recaptured = applyCaptureControl(controlled, {
    targetId: "key-canberra", captor: "Emutopia", byUnitId: "emu-1st", date: "2016-01-09", round: 4,
  }).world;
  const split = regionControlMap(recaptured).NSW;
  assert.equal(split.contested, true);
  assert.equal(split.controller, "");
  assert.deepEqual(split.keyHolders, { "key-sydney": "Kiwiland", "key-canberra": "Emutopia" });
  const emuSplit = controlledSources(recaptured, "Emutopia");
  const kiwSplit = controlledSources(recaptured, "Kiwiland");
  assert.deepEqual(cityIds(emuSplit), ["key-canberra", "key-brisbane"]);
  assert.deepEqual(facilityTokenIds(emuSplit), ["nsw-power-near-cbr", "nsw-rig-near-cbr", "qld-factory-bri"]);
  assert.deepEqual([emuSplit.cityYield, emuSplit.facilityYield, emuSplit.dailyYield, emuSplit.manpowerContribution], [109, 45, 154, 29500]);
  assert.deepEqual(cityIds(kiwSplit), ["key-sydney", "key-auckland"]);
  assert.deepEqual(facilityTokenIds(kiwSplit), ["nsw-factory-near-syd", "kiw-power-akl"]);
  assert.deepEqual([kiwSplit.cityYield, kiwSplit.facilityYield, kiwSplit.dailyYield, kiwSplit.manpowerContribution], [189, 30, 219, 69500]);
  assert.equal(emuSplit.dailyYield + kiwSplit.dailyYield, 373);

  // Emutopia retakes Sydney: full control, and the original numbers are restored.
  const restored = applyCaptureControl(recaptured, {
    targetId: "key-sydney", captor: "Emutopia", byUnitId: "emu-1st", date: "2016-01-11", round: 5,
  }).world;
  const emuRestored = controlledSources(restored, "Emutopia");
  const kiwRestored = controlledSources(restored, "Kiwiland");
  assert.deepEqual([emuRestored.cityYield, emuRestored.facilityYield, emuRestored.dailyYield, emuRestored.manpowerContribution], [240, 65, 305, 82500]);
  assert.deepEqual([kiwRestored.cityYield, kiwRestored.facilityYield, kiwRestored.dailyYield, kiwRestored.manpowerContribution], [58, 10, 68, 16500]);
  assert.deepEqual(facilityTokenIds(emuRestored), ["nsw-factory-near-syd", "nsw-power-near-cbr", "nsw-rig-near-cbr", "qld-factory-bri"]);
  assert.equal(regionControlMap(restored).NSW.controller, "Emutopia");
  assert.equal(regionControlMap(restored).NSW.contested, false);
});

test("Stage 3 supply: a facility captured inside a contested region yields to its captor (R5: each side keeps what it holds)", () => {
  const world = stage3World();
  const contested = applyCaptureControl(world, {
    targetId: "key-canberra", captor: "Kiwiland", byUnitId: "kiw-1st", date: "2016-01-05", round: 2,
  }).world;
  // Emutopia captures the Canberra power plant (an ordinary site) while NSW is
  // contested and Kiwiland holds nearby Canberra.
  const taken = applyCaptureControl(contested, {
    targetId: "marker-nsw-power-cbr", captor: "Emutopia", byUnitId: "emu-1st", date: "2016-01-06", round: 2,
  });
  const after = taken.world;
  assert.equal(taken.change.targetKind, "site");
  assert.equal(taken.change.keyChanged, false);
  assert.equal(taken.change.regionChange, null, "an ordinary site capture does not change region control");
  assert.equal(regionControlMap(after).NSW.contested, true, "the region is still contested");
  const marker = after.markers.find((entry) => entry.id === "marker-nsw-power-cbr");
  assert.equal(marker.controller, "Emutopia");
  assert.equal(marker.capturedBy, "emu-1st", "the capturing formation is recorded on the marker");

  // The captured plant now yields to Emutopia, not to Kiwiland whose key is
  // nearer; every other contested facility stays with its side's key.
  const emu = controlledSources(after, "Emutopia");
  const kiw = controlledSources(after, "Kiwiland");
  assert.deepEqual(facilityTokenIds(emu), ["nsw-factory-near-syd", "nsw-power-near-cbr", "qld-factory-bri"]);
  assert.deepEqual([emu.cityYield, emu.facilityYield, emu.dailyYield], [206, 50, 256]);
  assert.deepEqual(facilityTokenIds(kiw), ["nsw-rig-near-cbr", "kiw-power-akl"]);
  assert.deepEqual([kiw.cityYield, kiw.facilityYield, kiw.dailyYield], [92, 25, 117]);
  assert.equal(emu.dailyYield + kiw.dailyYield, 373);
  assert.equal(emu.facilities.find((facility) => facility.tokenId === "nsw-power-near-cbr").controller, "Emutopia");
});

test("Stage 3 supply: a region with no keys behaves as before, and a facility captured there yields to its captor", () => {
  const world = {
    keySettlements: {},
    regionOwnershipOverrides: { "R-1": "Redland" },
    economyDefinition: { tokens: { instances: [{ id: "site-1", type: "factory", owner: "", region: "R-1" }] } },
    markers: [{ id: "m-site-1", name: "Site One", kind: "factory", regionId: "R-1", lng: 5, lat: 5, ownerCode: "", status: "active", economySite: { tokenId: "site-1", type: "factory" } }],
    ownerCodes: ["Blueland", "Redland"],
  };
  // No keys: the nominal region controller draws the site, exactly as in Stage 2.
  assert.equal(controlledSources(world, "Redland").facilityYield, 20);
  assert.equal(controlledSources(world, "Blueland").facilityYield, 0);
  // Capture the facility itself: it now runs for the captor even though the
  // region has no keys to flip.
  const taken = applyCaptureControl(world, { targetId: "m-site-1", captor: "Blueland", byUnitId: "b-1st", date: "2016-01-02" }).world;
  assert.equal(regionControlMap(taken)["R-1"].controller, "Redland", "region control is unchanged without keys");
  assert.equal(controlledSources(taken, "Blueland").facilityYield, 20);
  assert.equal(controlledSources(taken, "Redland").facilityYield, 0);
});

// ---- Stage 3: allied supply draw (spec §10.5) ------------------------------

// A Redland in shortfall: 3 extra infantry battalions (upkeep 270/day against
// 240/day yield) and no stock. Its 1st Rifles start at 80 readiness so the
// readiness consequence of the covered shortfall is visible.
const alliedWorld = ({
  redExtras = 3,
  bluExtras = 0,
  redStock = 0,
  bluStock = null,
  grants = [],
  extraPolities = [],
  supplyRulesExtra = {},
} = {}) => {
  const world = tinyWorld();
  for (let i = 0; i < redExtras; i += 1) {
    world.units.push(landUnit(`red-extra-${i + 1}`, `Extra Redland ${i + 1}`, "Redland", "battalion", "infantry"));
  }
  for (let i = 0; i < bluExtras; i += 1) {
    world.units.push(landUnit(`blue-extra-${i + 1}`, `Extra Blueland ${i + 1}`, "Blueland", "battalion", "infantry"));
  }
  world.units.find((unit) => unit.id === "red-1st-rifles").readiness = 80;
  world.supply = { Redland: { stock: redStock, cap: 720 } };
  if (bluStock !== null) world.supply.Blueland = { stock: bluStock, cap: 720 };
  if (grants.length) world.logisticsAccess = grants.map((grant) => ({ ...grant }));
  if (extraPolities.length) world.ownerCodes = [...world.ownerCodes, ...extraPolities];
  if (Object.keys(supplyRulesExtra).length) world.supplyRules = { ...world.supplyRules, ...supplyRulesExtra };
  return world;
};

const supplyGrant = (grantor, grantee, supplyShare, extra = {}) => ({
  id: `grant-${grantor}-${grantee}-${supplyShare}`,
  grantor,
  grantee,
  scopes: ["supply"],
  targets: "all",
  supplyShare,
  since: "2016-01-01",
  ...extra,
});

test("Stage 3 allied supply draw: a grant covers the shortfall up to its allowance and debits the host's stock", () => {
  const tick = (world, over = {}) => advanceSupply(world, { elapsedDays: 1, date: "2016-01-01", round: 1, ...over });

  // No grant: 30 SP/day short (270 required − 240 yield). Readiness falls by
  // 40 × (30/270) = 4.44; no allied fields are invented.
  const noGrant = tick(alliedWorld());
  const red0 = noGrant.world.supply.Redland;
  assert.equal(red0.stock, 0);
  assert.equal(red0.shortfall, round6Value(30 / 270));
  assert.equal(red0.shortfallDays, 1);
  assert.equal("alliedReceived" in red0, false);
  assert.equal("alliedDraw" in red0, false);
  assert.equal("alliedGiven" in noGrant.world.supply.Blueland, false);
  assert.equal(noGrant.world.supply.Blueland.stock, 720, "the host is untouched with no grant");
  assert.equal(noGrant.world.units.find((unit) => unit.id === "red-1st-rifles").readiness, 75.56);
  assert.equal(noGrant.world.units.find((unit) => unit.id === "red-1st-rifles").supplyState, "shortfall");

  // Allowance 10 SP/day: 10 of the 30 SP gap is covered; the remaining 20 SP
  // still bites (shortfall 20/270 = 0.074074; readiness 80 − 40 × 0.074074 = 77.04).
  const partial = tick(alliedWorld({ grants: [supplyGrant("Blueland", "Redland", 10)] }));
  const redP = partial.world.supply.Redland;
  const bluP = partial.world.supply.Blueland;
  assert.equal(redP.stock, 0);
  assert.equal(redP.shortfall, round6Value(20 / 270));
  assert.equal(redP.shortfallDays, 1);
  assert.equal(redP.alliedReceived, 10);
  assert.deepEqual(redP.alliedDraw, { Blueland: 10 });
  assert.equal(bluP.stock, 710, "the host's stock is debited by what was drawn");
  assert.equal(bluP.shortfall, 0);
  assert.deepEqual(bluP.alliedGiven, { Redland: 10 });
  assert.equal(partial.world.units.find((unit) => unit.id === "red-1st-rifles").readiness, 77.04);
  assert.equal(partial.world.units.find((unit) => unit.id === "red-1st-rifles").supplyState, "shortfall");
  // No new event types: the ordinary shortfall event still fires.
  assert.equal(partial.events.every((event) => Object.values(SUPPLY_EVENT_CODES).includes(event.code)), true);

  // Allowance 30 SP/day covers the gap exactly: no shortfall, readiness recovers
  // (+10/day, rested), and the host paid exactly the 30 SP that was missing.
  const covered = tick(alliedWorld({ grants: [supplyGrant("Blueland", "Redland", 30)] }));
  const redC = covered.world.supply.Redland;
  const bluC = covered.world.supply.Blueland;
  assert.equal(redC.stock, 0);
  assert.equal(redC.shortfall, 0);
  assert.equal(redC.shortfallDays, 0);
  assert.equal(redC.alliedReceived, 30);
  assert.deepEqual(redC.alliedDraw, { Blueland: 30 });
  assert.equal(bluC.stock, 690);
  assert.equal(bluC.shortfall, 0);
  assert.deepEqual(bluC.alliedGiven, { Redland: 30 });
  assert.equal(covered.world.units.find((unit) => unit.id === "red-1st-rifles").readiness, 90);
  assert.equal(covered.world.units.find((unit) => unit.id === "red-1st-rifles").supplyState, "supplied");
  assert.equal(covered.events.length, 0, "a covered shortfall is not a shortfall event");

  // A larger allowance never over-draws: only the unmet requirement is taken.
  const big = tick(alliedWorld({ grants: [supplyGrant("Blueland", "Redland", 100)] }));
  assert.equal(big.world.supply.Redland.alliedReceived, 30);
  assert.deepEqual(big.world.supply.Redland.alliedDraw, { Blueland: 30 });
  assert.equal(big.world.supply.Blueland.stock, 690);

  // Sub-day tick (6 h = 0.25 day): allowance and gap scale with dt. Gap 7.5 SP,
  // allowance 7.5 SP → covered; host stock 712.5, readiness +2.5.
  const sixHours = advanceSupply(alliedWorld({ grants: [supplyGrant("Blueland", "Redland", 30)] }), {
    elapsedDays: 0.25, date: "2016-01-01", round: 1,
  });
  const redQ = sixHours.world.supply.Redland;
  assert.equal(redQ.shortfall, 0);
  assert.equal(redQ.alliedReceived, 7.5);
  assert.deepEqual(redQ.alliedDraw, { Blueland: 7.5 });
  assert.equal(sixHours.world.supply.Blueland.stock, 712.5);
  assert.deepEqual(sixHours.world.supply.Blueland.alliedGiven, { Redland: 7.5 });
  assert.equal(sixHours.world.units.find((unit) => unit.id === "red-1st-rifles").readiness, 82.5);

  // Two days: gap 60 SP, allowance 60 SP → covered exactly; host stock 660.
  const twoDays = advanceSupply(alliedWorld({ grants: [supplyGrant("Blueland", "Redland", 30)] }), {
    elapsedDays: 2, date: "2016-01-02", round: 2,
  });
  assert.equal(twoDays.world.supply.Redland.shortfall, 0);
  assert.equal(twoDays.world.supply.Redland.alliedReceived, 60);
  assert.deepEqual(twoDays.world.supply.Redland.alliedDraw, { Blueland: 60 });
  assert.equal(twoDays.world.supply.Blueland.stock, 660);

  // Next tick, no shortfall (the stock has been replenished): nothing is drawn
  // and the previous tick's allied fields are dropped, not left stale.
  const flush = clone(covered.world);
  flush.supply.Redland.stock = 1000;
  const after = tick(flush);
  const redA = after.world.supply.Redland;
  assert.equal(redA.shortfall, 0);
  assert.equal("alliedReceived" in redA, false, "no stale alliedReceived");
  assert.equal("alliedDraw" in redA, false, "no stale alliedDraw");
  assert.equal("alliedGiven" in after.world.supply.Blueland, false, "no stale alliedGiven on the host");
  assert.equal(after.world.supply.Blueland.stock, 690, "the host keeps the stock it did not give");
});

test("Stage 3 allied supply draw: a host that is itself short does not give, and grants to others do not help", () => {
  // Blueland too is short (10 extra infantry, no stock): it gives nothing.
  const bothShort = advanceSupply(alliedWorld({
    bluExtras: 10,
    bluStock: 0,
    grants: [supplyGrant("Blueland", "Redland", 60)],
  }), { elapsedDays: 1, date: "2016-01-01", round: 1 });
  const red = bothShort.world.supply.Redland;
  const blu = bothShort.world.supply.Blueland;
  assert.equal(blu.shortfall, round6Value(100 / 340), "Blueland is short by 100/340");
  assert.equal(blu.stock, 0);
  assert.equal(red.stock, 0);
  assert.equal(red.shortfall, round6Value(30 / 270), "the uncovered shortfall is unchanged");
  assert.equal("alliedReceived" in red, false);
  assert.equal("alliedDraw" in red, false);
  assert.equal("alliedGiven" in blu, false);
  assert.equal(bothShort.world.units.find((unit) => unit.id === "red-1st-rifles").readiness, 75.56);

  // A grant to another polity (or a grant in the wrong direction) is not drawn.
  const otherGrantee = advanceSupply(alliedWorld({
    extraPolities: ["Cascadia"],
    supplyRulesExtra: { startingStockOverrides: { Redland: 720, Blueland: 720, Cascadia: 500 } },
    grants: [
      supplyGrant("Blueland", "Cascadia", 100),
      supplyGrant("Blueland", "Redland", 100, { scopes: ["ports", "airfields"] }),
      supplyGrant("Redland", "Blueland", 100),
    ],
  }), { elapsedDays: 1, date: "2016-01-01", round: 1 });
  assert.equal(otherGrantee.world.supply.Redland.alliedReceived, undefined);
  assert.equal("alliedDraw" in otherGrantee.world.supply.Redland, false);
  assert.equal(otherGrantee.world.supply.Redland.shortfall, round6Value(30 / 270));
  assert.equal(otherGrantee.world.supply.Blueland.stock, 720, "neither a non-supply scope nor a wrong-direction grant moves stock");
  assert.equal(otherGrantee.world.supply.Cascadia.stock, 500);

  // A revoked grant draws nothing either.
  const revoked = advanceSupply(alliedWorld({
    grants: [
      supplyGrant("Blueland", "Redland", 60, { revokedAt: "2016-01-01" }),
      supplyGrant("Blueland", "Redland", 60, { scopes: ["depots"] }),
    ],
  }), { elapsedDays: 1, date: "2016-01-01", round: 1 });
  assert.equal("alliedDraw" in revoked.world.supply.Redland, false);
  assert.equal(revoked.world.supply.Redland.shortfall, round6Value(30 / 270));
  assert.equal(revoked.world.supply.Blueland.stock, 720);
});

test("Stage 3 allied supply draw: multiple grantors draw in order, and supplyOverview exposes the draw", () => {
  // Blueland (allowance 20) and Cascadia (allowance 25, no units/keys, 500
  // stock from an override): the 30 SP gap is covered 20 + 10.
  const world = alliedWorld({
    extraPolities: ["Cascadia"],
    supplyRulesExtra: { startingStockOverrides: { Redland: 720, Blueland: 720, Cascadia: 500 } },
    grants: [
      supplyGrant("Blueland", "Redland", 20),
      supplyGrant("Cascadia", "Redland", 25),
    ],
  });
  const snapshot = clone(world);
  const result = advanceSupply(world, { elapsedDays: 1, date: "2016-01-01", round: 1 });
  assert.deepEqual(world, snapshot, "advanceSupply never mutates the input");
  const red = result.world.supply.Redland;
  assert.equal(red.shortfall, 0);
  assert.equal(red.alliedReceived, 30);
  assert.deepEqual(red.alliedDraw, { Blueland: 20, Cascadia: 10 }, "grants are drawn in world order, each up to its allowance");
  assert.equal(result.world.supply.Blueland.stock, 700);
  assert.equal(result.world.supply.Cascadia.stock, 490);
  assert.deepEqual(result.world.supply.Blueland.alliedGiven, { Redland: 20 });
  assert.deepEqual(result.world.supply.Cascadia.alliedGiven, { Redland: 10 });

  // Persisted state survives a JSON save/reload unchanged.
  assert.deepEqual(JSON.parse(JSON.stringify(result.world.supply)), result.world.supply);

  // Supply overview rows carry the allied fields for the drawer and the report.
  const overview = supplyOverview(result.world);
  const redRow = overview.polities.find((row) => row.polity === "Redland");
  const bluRow = overview.polities.find((row) => row.polity === "Blueland");
  const casRow = overview.polities.find((row) => row.polity === "Cascadia");
  assert.equal(redRow.alliedReceived, 30);
  assert.deepEqual(redRow.alliedDraw, { Blueland: 20, Cascadia: 10 });
  assert.equal(redRow.alliedDrawTotal, 30);
  assert.deepEqual(redRow.alliedGiven, {});
  assert.equal(redRow.alliedGivenTotal, 0);
  assert.equal(bluRow.alliedReceived, 0);
  assert.deepEqual(bluRow.alliedDraw, {});
  assert.equal(bluRow.alliedDrawTotal, 0);
  assert.deepEqual(bluRow.alliedGiven, { Redland: 20 });
  assert.equal(bluRow.alliedGivenTotal, 20);
  assert.equal(casRow.alliedGivenTotal, 10);
  assert.deepEqual(casRow.alliedGiven, { Redland: 10 });

  // Filtered overview keeps the maps intact and adds no world mutation.
  const redOnly = supplyOverview(result.world, { polity: "Redland" });
  assert.deepEqual(redOnly.polities.map((row) => row.polity), ["Redland"]);
  assert.deepEqual(redOnly.polities[0].alliedDraw, { Blueland: 20, Cascadia: 10 });
  // With no draw the overview still exposes the fields as zero / empty objects.
  const quiet = supplyOverview(tinyWorld());
  for (const row of quiet.polities) {
    assert.equal(row.alliedReceived, 0);
    assert.deepEqual(row.alliedDraw, {});
    assert.equal(row.alliedDrawTotal, 0);
    assert.deepEqual(row.alliedGiven, {});
    assert.equal(row.alliedGivenTotal, 0);
  }
});

// round6 helper matching supply.js's shortfall rounding (kept local to the test).
function round6Value(value) {
  return Math.round(Number(value) * 1000000) / 1000000;
}
