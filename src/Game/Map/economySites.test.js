/*! Open Megalomania — economy site marker helper tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/Map/economySites.test.js
import test from "node:test";
import assert from "node:assert/strict";

import {
  buildEconomySiteMarkers,
  defaultKindForTokenType,
  indexRegionCentroids,
  markerKindForTokenType,
} from "./economySites.js";

const DEFINITION = {
  tokens: {
    types: [
      { id: "office", label: "Office district", role: "office", markerKind: "office district" },
      { id: "welfare", label: "Welfare site", role: "welfare", markerKind: "welfare site" },
      { id: "factory", label: "Factory", role: "factory", markerKind: "factory" },
      { id: "power", label: "Power plant", role: "transform", output: "electricity", markerKind: "power plant" },
      { id: "oilfield", label: "Oil field", role: "source", output: "fuel", markerKind: "oil field" },
      { id: "metal_mine", label: "Metal mine", role: "source", output: "metals", markerKind: "mine" },
      // No markerKind hint: the icon follows the role/output rule.
      { id: "shipyard", label: "Shipyard", role: "factory", output: "ships" },
      { id: "hinted", label: "Hinted site", role: "transform", output: "parts", markerKind: "warehouse" },
      { id: "works", label: "Works", role: "transform", output: "parts" },
    ],
  },
};

const CENTROIDS = {
  "RUS.1_1": { lng: 37.6, lat: 55.7, country: "Russia", name: "Moscow" },
  "FRA.2_1": { lng: 2.35, lat: 48.85, country: "France", name: "Paris" },
  "SEA.1_1": { lng: 10, lat: 20, name: "Open sea" },
};

const token = (overrides = {}) => ({
  owner: "Russia",
  type: "office",
  label: "Moscow Ministry",
  region: "RUS.1_1",
  capacity: 4,
  construction: null,
  ...overrides,
});

test("a ledger token becomes a pseudo-marker at its region's centroid", () => {
  const economy = { tokens: { "site-moscow": token() } };
  const markers = buildEconomySiteMarkers({
    economy,
    definition: DEFINITION,
    regionCentroids: CENTROIDS,
    existingMarkers: [],
  });
  assert.deepEqual(markers, [{
    id: "economy-site-moscow",
    name: "Moscow Ministry",
    kind: "office district",
    ownerCode: "Russia",
    lng: 37.6,
    lat: 55.7,
    status: "active",
    note: "Economy site · Office district",
    economySite: { tokenId: "site-moscow", type: "office" },
    synthetic: true,
  }]);
});

test("name, owner, status and note follow the contract's fallbacks", () => {
  const economy = {
    tokens: {
      unnamed: token({ type: "welfare", label: "", owner: "", region: "FRA.2_1", construction: { kind: "build", ticksRemaining: 2 } }),
      nameless: token({ type: "office", label: "", owner: "", region: "SEA.1_1" }),
    },
  };
  const [welfare, office] = buildEconomySiteMarkers({
    economy,
    definition: DEFINITION,
    regionCentroids: CENTROIDS,
  });
  assert.equal(welfare.name, "Welfare site", "falls back to the token type's label");
  assert.equal(welfare.ownerCode, "France", "falls back to the region's country");
  assert.equal(welfare.status, "under_construction");
  assert.equal(welfare.kind, "welfare site");
  assert.equal(welfare.note, "Economy site · Welfare site");
  // A region with no country leaves the owner empty rather than inventing one.
  assert.equal(office.name, "Office district");
  assert.equal(office.ownerCode, "");
  assert.equal(office.status, "active");
});

test("a missing definition still draws with safe names and kinds", () => {
  const economy = { tokens: {
    "site-unknown": token({ type: "office", label: "", owner: "", region: "FRA.2_1" }),
    "site-labelled": token({ type: "mystery", label: "Mystery works", region: "FRA.2_1" }),
  } };
  const markers = buildEconomySiteMarkers({ economy, definition: null, regionCentroids: CENTROIDS });
  const unknown = markers.find((marker) => marker.id === "economy-site-unknown");
  assert.equal(unknown.kind, "landmark");
  assert.equal(unknown.name, "office", "falls back to the token's type id when no label exists");
  assert.equal(unknown.note, "Economy site · office");
  assert.deepEqual(unknown.economySite, { tokenId: "site-unknown", type: "office" });
  const labelled = markers.find((marker) => marker.id === "economy-site-labelled");
  assert.equal(labelled.name, "Mystery works");
  assert.equal(labelled.kind, "landmark");
});

test("the default kind follows the token type's role and output", () => {
  assert.equal(defaultKindForTokenType({ role: "office" }), "office district");
  assert.equal(defaultKindForTokenType({ role: "welfare" }), "welfare site");
  assert.equal(defaultKindForTokenType({ role: "factory" }), "factory");
  assert.equal(defaultKindForTokenType({ role: "source", output: "fuel" }), "oil field");
  assert.equal(defaultKindForTokenType({ role: "source", output: "metals" }), "mine");
  assert.equal(defaultKindForTokenType({ role: "source", output: "rare_materials" }), "mine");
  assert.equal(defaultKindForTokenType({ role: "transform", output: "electricity" }), "power plant");
  assert.equal(defaultKindForTokenType({ role: "transform", output: "parts" }), "landmark");
  assert.equal(defaultKindForTokenType({ role: "office", markerKind: "custom" }), "office district");
  assert.equal(defaultKindForTokenType({}), "landmark");
  assert.equal(defaultKindForTokenType(null), "landmark");
  assert.equal(defaultKindForTokenType(undefined), "landmark");
});

test("a type's markerKind hint wins over the role/output default", () => {
  assert.equal(markerKindForTokenType({ role: "office", markerKind: "office district" }), "office district");
  assert.equal(markerKindForTokenType({ role: "transform", output: "parts", markerKind: "warehouse" }), "warehouse");
  assert.equal(markerKindForTokenType({ role: "transform", output: "parts", markerKind: "" }), "landmark");
  assert.equal(markerKindForTokenType({ role: "factory", markerKind: "  shipyard  " }), "shipyard");
  assert.equal(markerKindForTokenType(null), "landmark");
});

test("each definition type draws with its hinted or implied kind", () => {
  const tokens = {
    office: token({ type: "office" }),
    welfare: token({ type: "welfare" }),
    factory: token({ type: "factory" }),
    power: token({ type: "power" }),
    oilfield: token({ type: "oilfield" }),
    metal_mine: token({ type: "metal_mine" }),
    shipyard: token({ type: "shipyard" }),
    hinted: token({ type: "hinted" }),
    works: token({ type: "works" }),
  };
  const kinds = Object.fromEntries(buildEconomySiteMarkers({
    economy: { tokens },
    definition: DEFINITION,
    regionCentroids: CENTROIDS,
  }).map((marker) => [marker.economySite.type, marker.kind]));
  assert.deepEqual(kinds, {
    office: "office district",
    welfare: "welfare site",
    factory: "factory",
    power: "power plant",
    oilfield: "oil field",
    metal_mine: "mine",
    shipyard: "factory",
    hinted: "warehouse",
    works: "landmark",
  });
});

test("a token with no locatable centroid is skipped", () => {
  const economy = { tokens: {
    "no-region": token({ region: "" }),
    "missing-region": token({ region: "NOWHERE.1_1" }),
    "no-coordinates": token({ region: "BAD.1_1" }),
    "on-the-map": token({ region: "RUS.1_1", label: "Kept" }),
  } };
  const markers = buildEconomySiteMarkers({
    economy,
    definition: DEFINITION,
    regionCentroids: {
      ...CENTROIDS,
      "BAD.1_1": { lng: null, lat: 10 },
      "NO-LAT.1_1": { lng: 10, lat: Number.NaN },
    },
  });
  assert.deepEqual(markers.map((marker) => marker.id), ["economy-on-the-map"]);
});

test("a world marker already standing for the token suppresses the pseudo-marker", () => {
  const economy = { tokens: {
    "site-by-id": token({ label: "By id" }),
    "site-by-binding": token({ label: "By binding" }),
    "site-by-workshop-pair": token({ label: "By workshop pair" }),
    "site-free": token({ label: "Free" }),
    "site-free-2": token({ label: "Free too" }),
  } };
  const existingMarkers = [
    null,
    "not a marker",
    { id: "site-by-id" },
    { id: "marker-77", economySite: { tokenId: "site-by-binding", type: "factory" } },
    { id: "marker-by-workshop-pair" },
    { id: "site-by-nested-id" },
    { id: "marker-other" },
  ];
  // A token whose own id is not its state-map key: marker.id === token.id.
  const tokens = {
    ...economy.tokens,
    "alias-key": { ...token({ label: "Nested" }), id: "site-by-nested-id" },
  };
  const markers = buildEconomySiteMarkers({
    economy: { tokens },
    definition: DEFINITION,
    regionCentroids: CENTROIDS,
    existingMarkers,
  });
  const ids = markers.map((marker) => marker.id);
  assert.ok(!ids.includes("economy-site-by-id"), "marker.id === token.id");
  assert.ok(!ids.includes("economy-site-by-binding"), "marker.economySite.tokenId === token.id");
  assert.ok(!ids.includes("economy-site-by-workshop-pair"), "the Workshop's marker-<x>/site-<x> pairing");
  assert.ok(!ids.includes("economy-alias-key"), "marker.id === token.id when the token carries its own id");
  assert.deepEqual(ids, ["economy-site-free", "economy-site-free-2"]);
  // A marker named for another feature does not suppress these tokens.
  assert.ok(ids.includes("economy-site-free-2"));
});

test("a binding tokenId matches the token's own tokenId as well as its id", () => {
  const economy = { tokens: {
    "state-key": { ...token({ label: "Aliased" }), tokenId: "site-stable" },
    "site-other": token({ label: "Other" }),
  } };
  const markers = buildEconomySiteMarkers({
    economy,
    definition: DEFINITION,
    regionCentroids: CENTROIDS,
    existingMarkers: [{ id: "marker-stable", economySite: { tokenId: "site-stable", type: "office" } }],
  });
  assert.deepEqual(markers.map((marker) => marker.id), ["economy-site-other"]);
});

test("region centroids come from catalog rows, a plain map or a Map", () => {
  const economy = { tokens: { "site-paris": token({ region: "FRA.2_1", label: "Paris site" }) } };
  const catalog = [
    { id: "RUS.1_1", lng: 37.6, lat: 55.7, country: "Russia" },
    { id: "FRA.2_1", lng: 2.35, lat: 48.85, country: "France" },
  ];
  const fromCatalog = buildEconomySiteMarkers({ economy, definition: DEFINITION, regionCentroids: catalog });
  const fromObject = buildEconomySiteMarkers({ economy, definition: DEFINITION, regionCentroids: CENTROIDS });
  const fromMap = buildEconomySiteMarkers({ economy, definition: DEFINITION, regionCentroids: indexRegionCentroids(catalog) });
  assert.equal(fromCatalog.length, 1);
  assert.deepEqual(fromCatalog, fromObject);
  assert.deepEqual(fromMap, fromObject);
  assert.equal(fromCatalog[0].lng, 2.35);
  assert.equal(fromCatalog[0].lat, 48.85);
});

test("indexRegionCentroids keeps only rows with finite coordinates and trims text", () => {
  const indexed = indexRegionCentroids([
    { id: " A ", lng: "1.5", lat: 2, country: "", owner: "Land" },
    { id: "B", lng: null, lat: 2, country: "Nowhere" },
    { id: "C", lng: 1, lat: "", country: "Nowhere" },
    { id: "D", lng: "", lat: 1 },
    { id: "", lng: 1, lat: 2 },
    { lng: 1, lat: 2 },
    null,
  ]);
  assert.deepEqual([...indexed.entries()], [["A", { lng: 1.5, lat: 2, country: "Land", name: "" }]]);
  assert.equal(indexRegionCentroids(null).size, 0);
  assert.equal(indexRegionCentroids(undefined).size, 0);
  assert.equal(indexRegionCentroids("nope").size, 0);
});

test("missing or malformed economy data yields no markers instead of throwing", () => {
  const cases = [
    undefined,
    {},
    { economy: null, definition: null },
    { economy: {}, definition: DEFINITION },
    { economy: { tokens: null }, definition: DEFINITION, regionCentroids: CENTROIDS },
    { economy: { tokens: [] }, definition: DEFINITION, regionCentroids: CENTROIDS },
    { economy: { tokens: "nope" }, definition: DEFINITION, regionCentroids: CENTROIDS },
    { economy: { tokens: { bad: null, worse: "text" } }, definition: DEFINITION, regionCentroids: CENTROIDS },
    { economy: { tokens: { a: token() } }, definition: DEFINITION, regionCentroids: null },
  ];
  for (const input of cases) {
    assert.deepEqual(buildEconomySiteMarkers(input), [], JSON.stringify(input));
  }
  assert.deepEqual(buildEconomySiteMarkers(), []);
});

test("a malformed definition or mixed token entries still draw safely", () => {
  const economy = { tokens: { bad: null, worse: "text", good: token(), "site-b": token({ type: "factory" }) } };
  for (const definition of [
    { tokens: { types: "nope" } },
    { tokens: { types: [null, "x", { label: "No id" }] } },
    { tokens: null },
    "not a definition",
  ]) {
    const markers = buildEconomySiteMarkers({ economy, definition, regionCentroids: CENTROIDS });
    assert.deepEqual(markers.map((marker) => marker.id), ["economy-good", "economy-site-b"]);
    assert.equal(markers[0].kind, "landmark", "no readable type: a landmark");
    assert.equal(markers[0].note, "Economy site · office");
    assert.deepEqual(markers[0].economySite, { tokenId: "good", type: "office" });
  }
});

test("an array of tokens is accepted as well as the state map", () => {
  const markers = buildEconomySiteMarkers({
    economy: { tokens: [
      { id: "site-array", type: "factory", label: "Array site", region: "RUS.1_1", capacity: 1 },
      { type: "factory", label: "No id", region: "RUS.1_1" },
      null,
    ] },
    definition: DEFINITION,
    regionCentroids: CENTROIDS,
  });
  assert.deepEqual(markers.map((marker) => marker.id), ["economy-site-array"]);
  assert.deepEqual(markers[0].economySite, { tokenId: "site-array", type: "factory" });
});

test("the helper never mutates the world's economy, definition or marker list", () => {
  const economy = { tokens: { "site-moscow": token() } };
  const existingMarkers = [{ id: "marker-other", name: "Elsewhere" }];
  const before = JSON.stringify({ economy, existingMarkers });
  buildEconomySiteMarkers({ economy, definition: DEFINITION, regionCentroids: CENTROIDS, existingMarkers });
  assert.equal(JSON.stringify({ economy, existingMarkers }), before);
});
