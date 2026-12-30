import test from "node:test";
import assert from "node:assert/strict";
import { buildGameSeed, gameCityToFeature } from "./exportPreset.js";
import { buildMarkersForGame, markerToFeature } from "./mapFeatures.js";
import { normalizeCustomCityFeatureCollection } from "../runtime/cityFeatures.js";
import { normalizeRegionTypes } from "../runtime/regionTypes.js";
import { normalizeEconomyDefinition } from "../engine/economy/definitions.js";

const doc = (features) => ({
  name: "test",
  metadata: { kind: "import-world", startDate: "1950-01-01" },
  types: [{ id: "land", name: "Land" }],
  features,
  colorOverrides: {},
  flags: {},
  tags: {},
  polities: {},
});
const noRegions = { type: "FeatureCollection", features: [] };

// Save into the scenario, then open its map again.
const roundTrip = (features) =>
  buildGameSeed(doc(features), noRegions).cities.features.map((f, i) => gameCityToFeature(f, `feat_${i}`));

test("a city's tags, symbol and country survive saving a scenario and reopening its map", () => {
  const [fort, capital] = roundTrip([
    { id: "a", name: "Brest", type: "Coordinate", symbol: "star", coord: [23.7, 52.1], country: "Belarus", population: 340000, tags: ["city", "fortress", "border"], tier: 2 },
    { id: "b", name: "Minsk", type: "Coordinate", symbol: "circle", coord: [27.56, 53.9], country: "Belarus", population: 2000000, tags: ["city", "capital", "industry"] },
  ]);
  assert.equal(fort.name, "Brest");
  assert.equal(fort.symbol, "star");
  assert.equal(fort.country, "Belarus");
  assert.deepEqual(fort.tags, ["city", "fortress", "border"]);
  assert.equal(fort.tier, 2);
  assert.equal(capital.symbol, "circle");
  assert.deepEqual(capital.tags, ["city", "capital", "industry"]);
});

test("an ordinary city writes nothing extra, and comes back as it went", () => {
  const seed = buildGameSeed(doc([
    { id: "a", name: "Lyon", type: "Coordinate", symbol: "square", coord: [4.83, 45.76], country: "", population: 520000, tags: ["city"] },
    { id: "b", name: "Paris", type: "Coordinate", symbol: "square", coord: [2.35, 48.85], population: 2100000, tags: ["capital", "city"] },
  ]), noRegions);
  for (const f of seed.cities.features) {
    assert.equal("tags" in f.properties, false);
    assert.equal("symbol" in f.properties, false);
    assert.equal("country" in f.properties, false);
  }
  const [lyon, paris] = seed.cities.features.map((f, i) => gameCityToFeature(f, `feat_${i}`));
  assert.deepEqual(lyon.tags, ["city"]);
  assert.equal(lyon.symbol, "square");
  assert.equal(lyon.country, "");
  assert.deepEqual(paris.tags, ["city", "capital"]);
});

test("the game still reads the cities, with the new properties passed through", () => {
  const seed = buildGameSeed(doc([
    { id: "a", name: "Brest", type: "Coordinate", symbol: "star", coord: [23.7, 52.1], country: "Belarus", population: 340000, tags: ["city", "fortress"] },
  ]), noRegions);
  const [city] = normalizeCustomCityFeatureCollection(seed.cities).features;
  assert.equal(city.properties.city, "Brest");
  assert.equal(city.properties._ohCapital, false);
  assert.deepEqual(city.properties.tags, ["city", "fortress"]);
});

test("a stored city without the new properties opens as before", () => {
  const feature = gameCityToFeature({
    type: "Feature",
    geometry: { type: "Point", coordinates: [30.52, 50.45, 0] },
    properties: { city: "Kyiv", population: 2900000, capital: "primary", tier: 3, populationByYear: { 1950: 1000000 } },
  }, "feat_1");
  assert.deepEqual(feature.coord, [30.52, 50.45]);
  assert.deepEqual(feature.tags, ["city", "capital"]);
  assert.equal(feature.symbol, "square");
  assert.equal(feature.tier, 3);
  assert.deepEqual(feature.populationByYear, { 1950: 1000000 });
  assert.equal(gameCityToFeature({ type: "Feature", properties: { city: "Nowhere" }, geometry: null }, "x"), null);
});

test("the map's region types go to the game with the scenario, and a round trip keeps them", () => {
  const types = [
    { id: "land", name: "Land" },
    { id: "sea", name: "Sea", overrideColor: [20, 60, 140], passable: false, note: "the author's own field" },
  ];
  const regions = {
    type: "FeatureCollection",
    features: [{ type: "Feature", geometry: { type: "Point", coordinates: [0, 0] }, properties: { id: "reg_1", owner: "", typeId: "sea" } }],
  };
  const seed = buildGameSeed({ ...doc([]), types }, regions);
  assert.deepEqual(seed.world.regionTypes.map((type) => type.id), ["land", "sea"]);
  assert.deepEqual(seed.world.regionTypes[1].overrideColor, [20, 60, 140]);
  assert.equal(seed.world.regionTypes[1].passable, false);
  assert.equal(seed.world.regionTypes[1].note, "the author's own field");
  assert.equal(seed.regions.features[0].properties.typeId, "sea", "each region still names its type");
  // What the Workshop reads back when it opens the scenario (MapEditor.jsx).
  assert.deepEqual(normalizeRegionTypes(seed.world.regionTypes), seed.world.regionTypes);
});

// --- the map's projection and where its picture lies (server/mapProjection.js) ---

test("a save writes the projection and the picture's bounds, and nothing for a map that has neither", () => {
  const plain = buildGameSeed({ ...doc([]), metadata: { ...doc([]).metadata, customBackground: { kind: "image", dataUrl: "data:image/png;base64,AAAA" } } }, noRegions);
  assert.deepEqual(plain.world.background, { kind: "image" }, "a picture that fills the square is saved as it always was");
  assert.equal("projection" in plain.world, false);

  const bounds = { west: -180, south: -66.51326, east: 180, north: 66.51326 };
  const laid = buildGameSeed({
    ...doc([]),
    metadata: { ...doc([]).metadata, projection: { type: "equirectangular" }, customBackground: { kind: "image", dataUrl: "data:image/png;base64,AAAA", bounds } },
  }, noRegions);
  assert.deepEqual(laid.world.background, { kind: "image", bounds });
  assert.deepEqual(laid.world.projection, { type: "equirectangular", laidOut: true }, "marked laid out, so an import never converts it again");
  assert.deepEqual(laid.backgroundData, { dataUrl: "data:image/png;base64,AAAA" });

  const freeform = buildGameSeed({ ...doc([]), metadata: { ...doc([]).metadata, projection: { type: "freeform", aspect: 1.5 } } }, noRegions);
  assert.deepEqual(freeform.world.projection, { type: "freeform", aspect: 1.5, laidOut: true });

  // Away from Mercator with no basemap of its own: a plain sea, no payload.
  const sea = buildGameSeed({ ...doc([]), metadata: { ...doc([]).metadata, projection: { type: "robinson" }, customBackground: { kind: "plain" } } }, noRegions);
  assert.deepEqual(sea.world.background, { kind: "plain" });
  assert.equal(sea.backgroundData, null);
  assert.equal(sea.world.customRegions, true);
});

test("a Mercator map that only disables the globe or the looping still saves that", () => {
  const seed = buildGameSeed({ ...doc([]), metadata: { ...doc([]).metadata, projection: { type: "mercator", globe: false, wrap: false } } }, noRegions);
  assert.deepEqual(seed.world.projection, { type: "mercator", globe: false, wrap: false, laidOut: true });
});

test("the Projection panel's scale line is saved with the projection, on a freeform map and on Mercator", () => {
  const scale = { from: [-20, 10], to: [15, -5.5], km: 1800 };
  const sheet = buildGameSeed({ ...doc([]), metadata: { ...doc([]).metadata, projection: { type: "freeform", aspect: 2, scale } } }, noRegions);
  assert.deepEqual(sheet.world.projection, { type: "freeform", aspect: 2, scale, laidOut: true });
  const mercator = buildGameSeed({ ...doc([]), metadata: { ...doc([]).metadata, projection: { type: "mercator", scale } } }, noRegions);
  assert.deepEqual(mercator.world.projection, { type: "mercator", scale, laidOut: true }, "a Mercator map with a scale line is not the plain default");
  // And it is what the Workshop opens the scenario with again (MapEditor: the
  // world's projection is the document's), unchanged.
  const again = buildGameSeed({ ...doc([]), metadata: { ...doc([]).metadata, projection: sheet.world.projection } }, noRegions);
  assert.deepEqual(again.world.projection, sheet.world.projection);
});

test("a map started from the world map saves its own regions, the stock world only its owners", () => {
  const regions = { type: "FeatureCollection", features: [{ type: "Feature", properties: { id: "MNG.18_1", owner: "Mongolia", typeId: "land" }, geometry: { type: "Polygon", coordinates: [[[106, 50], [107, 50], [107, 51], [106, 50]]] } }] };
  assert.equal(buildGameSeed({ ...doc([]), metadata: { ...doc([]).metadata, kind: "modern-day" } }, regions).world.customRegions, true);
  const stock = buildGameSeed(doc([]), regions);
  assert.equal(stock.world.customRegions, false);
  assert.equal(stock.world.regionOwnershipOverrides["MNG.18_1"], "Mongolia");
});

// --- economy definition carry-through and economy sites (economySites.js) ---

const square = (x) => ({ type: "Polygon", coordinates: [[[x, 0], [x + 1, 0], [x + 1, 1], [x, 1], [x, 0]]] });
const siteRegions = {
  type: "FeatureCollection",
  features: [
    { type: "Feature", properties: { id: "reg_1", owner: "Aland", typeId: "land", name: "Alder Plain" }, geometry: square(0) },
    { type: "Feature", properties: { id: "reg_2", owner: "Aland", typeId: "land", name: "Birch Reach" }, geometry: square(1) },
  ],
};
const siteDoc = (economyDefinition, features = []) => ({ ...doc(features), economyDefinition });
// A legacy (source/transform) definition: valid under the engine normalizer
// before and after the modern roles arrive.
const siteEconomy = () => ({
  version: 1,
  id: "editor-export",
  label: "Editor export economy",
  resources: [{ id: "grain", label: "Grain", unit: "t" }, { id: "fuel", label: "Fuel", unit: "t" }],
  sectors: [],
  polities: [{ polity: "Aland", population: 1000, treasury: 100 }],
  tokens: {
    types: [
      { id: "farm", label: "Farm", role: "source", output: "grain", outputPerCapacity: 10, inputs: [] },
      { id: "fuelworks", label: "Fuel works", role: "transform", output: "fuel", outputPerCapacity: 5, inputs: [{ resource: "grain", perCapacity: 1 }] },
    ],
    instances: [{ id: "hand-authored", type: "farm", label: "Hand farm", region: "reg_1", capacity: 2, reserve: 100 }],
  },
});
const siteFeature = (id, regionId, economySite, extra = {}) => ({
  id,
  name: `Feature ${id}`,
  type: "Coordinate",
  symbol: "diamond",
  coord: [regionId === "reg_1" ? 0.5 : 1.5, 0.5],
  owner: "Aland",
  regionId,
  country: "",
  tags: ["feature"],
  kind: "mine",
  status: "active",
  note: "",
  createdAt: "2026-01-01T00:00:00.000Z",
  ...(economySite ? { economySite } : {}),
  ...extra,
});

test("buildGameSeed carries the economy definition with feature sites folded into tokens.instances", () => {
  const features = [
    siteFeature("feat_1", "reg_1", { type: "farm", capacity: 6, reserve: 300 }, { name: "Alder Farm" }),
    siteFeature("feat_2", "reg_2", { type: "fuelworks", capacity: 3 }, { name: "River Works", kind: "factory" }),
    siteFeature("feat_3", "reg_1", { type: "unknown_type", capacity: 1 }, { name: "Unbound Site" }),
    siteFeature("feat_4", null, { type: "farm", capacity: 2 }, { name: "At Sea" }),
  ];
  const seed = buildGameSeed(siteDoc(siteEconomy(), features), siteRegions);
  assert.equal(seed.world.economyDefinition.id, "editor-export");
  const ids = seed.world.economyDefinition.tokens.instances.map((instance) => instance.id);
  assert.deepEqual(ids, ["hand-authored", "site-feat_1", "site-feat_2"]);
  const byId = Object.fromEntries(seed.world.economyDefinition.tokens.instances.map((instance) => [instance.id, instance]));
  assert.deepEqual(byId["site-feat_1"], {
    id: "site-feat_1",
    type: "farm",
    label: "Alder Farm",
    region: "reg_1",
    capacity: 6,
    reserve: 300,
  });
  assert.equal("owner" in byId["site-feat_1"], false, "resource nodes follow the land");
  assert.equal(byId["site-feat_2"].owner, "Aland", "buildings stay with the holder");
  // The exported definition is what the game normalises, without a rewrite.
  const normalized = normalizeEconomyDefinition(seed.world.economyDefinition);
  assert.deepEqual(normalizeEconomyDefinition(JSON.parse(JSON.stringify(normalized))), normalized);

  // No definition attached: null, and a definition with no bound sites keeps
  // its hand-authored instances.
  assert.equal(buildGameSeed(doc([]), siteRegions).world.economyDefinition, null);
  const noSites = buildGameSeed(siteDoc(siteEconomy()), siteRegions);
  assert.deepEqual(noSites.world.economyDefinition.tokens.instances, siteEconomy().tokens.instances);
});

test("a map feature's region and economy site survive saving a scenario and reopening its map", () => {
  const features = [
    siteFeature("feat_1", "reg_1", { type: "farm", capacity: 6, reserve: 300 }, { name: "Alder Farm", note: "Deep shaft" }),
    {
      id: "feat_2",
      name: "Plain Port",
      type: "Coordinate",
      symbol: "diamond",
      coord: [1.5, 0.5],
      owner: "",
      regionId: null,
      country: "",
      tags: ["feature"],
      kind: "port",
      status: "active",
      note: "",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  ];
  const seed = buildGameSeed(doc(features), siteRegions);
  const [marker, plain] = seed.world.markers;
  assert.equal(marker.regionId, "reg_1");
  // The marker carries the token id the site exports as, so a reopened
  // scenario keeps the same token id and the game can match marker to token.
  assert.deepEqual(marker.economySite, { type: "farm", capacity: 6, reserve: 300, tokenId: "site-feat_1" });
  assert.equal("regionId" in plain, false, "a marker with no region writes no region key");
  assert.equal("economySite" in plain, false, "a marker with no site writes no site key");

  // What the Workshop reads back when it opens the scenario's map (MapEditor.jsx).
  const reopened = seed.world.markers.map((entry, index) => markerToFeature(entry, `feat_new_${index}`));
  assert.equal(reopened[0].regionId, "reg_1");
  assert.deepEqual(reopened[0].economySite, { type: "farm", capacity: 6, reserve: 300, tokenId: "site-feat_1" });
  assert.equal(reopened[0].markerId, "marker-feat_1");
  assert.equal(reopened[0].markerExtra?.regionId, undefined, "regionId is restored, not left in markerExtra");
  assert.equal(reopened[0].markerExtra?.economySite, undefined, "economySite is restored, not left in markerExtra");
  assert.equal(reopened[1].regionId, null);
  assert.equal("economySite" in reopened[1], false);

  // Saving that reopened map again writes the same markers and the same tokens.
  const again = buildGameSeed(siteDoc(siteEconomy(), reopened), siteRegions);
  assert.deepEqual(again.world.markers, seed.world.markers);
  assert.deepEqual(again.world.economyDefinition.tokens.instances.map((instance) => instance.id), ["hand-authored", "site-feat_1"]);
  const [back] = buildMarkersForGame(reopened);
  assert.equal(back.regionId, "reg_1");
  assert.deepEqual(back.economySite, { type: "farm", capacity: 6, reserve: 300, tokenId: "site-feat_1" });
});
