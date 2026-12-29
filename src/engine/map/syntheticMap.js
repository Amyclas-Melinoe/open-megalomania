/*! Open Megalomania — fork fixtures: synthetic non-Earth Freeform map and starter economy, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// A tiny fictional world for tests and demonstrations. It is NOT Earth: region
// ids are arbitrary, coordinates are a Freeform sheet with a 10 km-scale line,
// and there are no real country or region names. Three polities cover a 3×3
// land block plus an island:
//
//   y=20..30   Borland  Borland  Borland
//   y=10..20   Aland    Aland*  Borland       * = interior region (not coastal)
//   y=0..10    Aland    Aland   Borland    [island: Cisland] [sea]
//
// A corner-touching unowned region (reg-cor-1) shares only a point with Aland:
// it is never a land neighbour. Aland borders Borland; Cisland is an island
// with a sea neighbour and no land border.

export const SYNTHETIC_PROJECTION = Object.freeze({
  type: "freeform",
  aspect: 2,
  laidOut: true,
  scale: Object.freeze({ from: Object.freeze([0, 0]), to: Object.freeze([1, 0]), km: 10 }),
});

export const SYNTHETIC_REGION_TYPES = Object.freeze([
  Object.freeze({ id: "land", name: "Land", water: false }),
  Object.freeze({ id: "sea", name: "Sea", water: true }),
]);

const square = (x0, y0, x1, y1) => ({
  type: "Polygon",
  coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]],
});

const feature = (id, name, owner, typeId, x0, y0, x1, y1) => ({
  type: "Feature",
  properties: { id, owner, gid0: "", name, typeId },
  geometry: square(x0, y0, x1, y1),
});

export const SYNTHETIC_REGIONS = Object.freeze([
  feature("reg-ali-1", "Alder Plain", "Aland", "land", 0, 0, 10, 10),
  feature("reg-ali-2", "Birch Reach", "Aland", "land", 10, 0, 20, 10),
  feature("reg-ali-3", "Cedar Vale", "Aland", "land", 0, 10, 10, 20),
  feature("reg-ali-4", "Dunmere", "Aland", "land", 10, 10, 20, 20),
  feature("reg-bor-1", "East March", "Borland", "land", 20, 0, 30, 10),
  feature("reg-bor-2", "Fenwick", "Borland", "land", 20, 10, 30, 20),
  feature("reg-bor-3", "Grey Fen", "Borland", "land", 0, 20, 10, 30),
  feature("reg-bor-4", "Hollow Ridge", "Borland", "land", 10, 20, 20, 30),
  feature("reg-bor-5", "Iron Down", "Borland", "land", 20, 20, 30, 30),
  feature("reg-isl-1", "Salt Isle", "Cisland", "land", 50, 0, 60, 10),
  feature("reg-sea-1", "The Shallows", "", "sea", 60, 0, 70, 10),
  feature("reg-cor-1", "Far Corner", "", "land", -10, -10, 0, 0),
]);

export const SYNTHETIC_WORLD = Object.freeze({
  projection: SYNTHETIC_PROJECTION,
  regionTypes: SYNTHETIC_REGION_TYPES,
  regionOwnershipOverrides: {},
  markers: [],
  builtInMap: "synthetic-freeform-m1",
});

export const syntheticRegionsFeatureCollection = () => ({
  type: "FeatureCollection",
  // Copy properties too: a test or caller that changes an owner must not
  // rewrite the frozen fixture every later caller receives.
  features: SYNTHETIC_REGIONS.map((entry) => ({ ...entry, properties: { ...entry.properties } })),
});

// The M1 fixture definition: two resources, two sectors, labour, one hard unit
// of account, three active polities and region endowments. The tick only sees
// the definition and MapFacts; nothing here is hard-coded in the engine.
export const buildSyntheticEconomyDefinition = (mapFacts, overrides = {}) => {
  if (!mapFacts?.fingerprint) throw new Error("buildSyntheticEconomyDefinition needs MapFacts.");
  return {
    version: 1,
    id: "riverlands-v1",
    label: "Riverlands starter economy",
    mapFingerprint: mapFacts.fingerprint,
    unit: { label: "Credits", symbol: "cr" },
    resources: [
      { id: "grain", label: "Grain", unit: "t", category: "food" },
      { id: "fuel", label: "Fuel", unit: "t", category: "energy" },
    ],
    sectors: [
      { id: "fuelworks", label: "Fuel works", output: "fuel", outputPerCapacity: 8, inputs: [], laborPerCapacity: 1, priority: 10 },
      { id: "farms", label: "Farms", output: "grain", outputPerCapacity: 12, inputs: [{ resource: "fuel", perCapacity: 1 }], laborPerCapacity: 4, priority: 20 },
    ],
    regions: {
      "reg-ali-1": { endowments: { farms: 6 } },
      "reg-ali-2": { endowments: { farms: 4 } },
      "reg-ali-3": { endowments: { fuelworks: 2 } },
      "reg-ali-4": { endowments: { fuelworks: 2 } },
      "reg-bor-1": { endowments: { farms: 2 } },
      "reg-bor-2": { endowments: { fuelworks: 2 } },
      "reg-isl-1": { endowments: { farms: 2 } },
    },
    polities: [
      {
        polity: "Aland",
        population: 12000,
        treasury: 1000,
        debt: 0,
        stocks: { grain: 40, fuel: 20 },
        policies: { taxRate: 0.2, spendingPerCapita: 0.05 },
      },
      {
        polity: "Borland",
        population: 15000,
        treasury: 300,
        debt: 0,
        stocks: { grain: 0, fuel: 5 },
        policies: { taxRate: 0.2, spendingPerCapita: 0.05 },
      },
      {
        polity: "Cisland",
        population: 6000,
        treasury: 200,
        debt: 0,
        stocks: { grain: 0, fuel: 3 },
        policies: { taxRate: 0.2, spendingPerCapita: 0.05 },
      },
    ],
    demand: {
      perCapita: { grain: 0.002, fuel: 0.001 },
    },
    labor: { participation: 0.5 },
    fiscal: {
      taxBasePerCapita: 1,
      defaultTaxRate: 0.2,
      defaultSpendingPerCapita: 0.05,
      maxDebtPerCapita: 0.5,
      monthlyInterestRate: 0,
    },
    trade: {
      enabled: true,
      maxExportShare: 0.25,
      prices: { grain: 2, fuel: 3 },
    },
    profiles: {},
    variables: [],
    ...overrides,
  };
};
