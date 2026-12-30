#!/usr/bin/env node
// Tiny Planet Test Range — pure test/tuning scenario for operational warfare.
//
// Builds, from code, a self-contained Open Historia scenario bundle
// (schema open-historia-scenario-bundle/2) and verifies it in an isolated data
// directory (analysis/test-range-verify-data, own server on :3031). It never
// touches the live save, port 3000, port 3021, port 3022 or analysis/emutopia-data.
//
// The world is a 600 x 300 km freeform sheet centred on the origin (x -30..30,
// y -15..15 at 10 km per unit) with a plain sea background and no Earth
// geometry: one elongated, irregular island (x ~-23..23, y ~-2.9..2.9, about
// 460 x 57 km on the sheet) cut into four land regions by vertical lines at
// x = -11.5, 0 and 11.5 (RED-W, RED-E, BLU-W, BLU-E), and one OCEAN region (the
// world rectangle minus the island, as a hole). Redland owns the two western
// regions, Blueland the two eastern ones. Centring everything on (0,0) puts the
// island, the front and the fleets in the default camera's first view.
//
// No economy runs, no war starts and fronts are off. The range carries four
// cities (two capitals), two port markers, 16 land formations (battalions,
// a brigade, a division, irregular, armour, mechanised, artillery and garrison)
// and 24 ships — all twelve naval classes per side — to exercise echelons,
// manoeuvre classes, ship classes, hit points and payload tracking.
//
//   node analysis/test-range-scenario-build.mjs                build + verify
//   node analysis/test-range-scenario-build.mjs --build-only   build files only
//   node analysis/test-range-scenario-build.mjs --verify-only  verify existing bundle
//   node analysis/test-range-scenario-build.mjs --no-verify    alias for --build-only
//
// The optional unit fields (echelon, maneuverClass, shipClass, hitPoints,
// maxHitPoints, payload) are emitted by src/Editor/exportPreset.js and preserved
// by src/runtime/gameState.js (naval-echelon, task-27). If they are not on disk
// yet the build fails with an explicit message; re-run once they land.
//
// No live-save dependency: the isolated data dir is copied from
// open-megalomania/server/data minus ai-secrets.json, logs, agent and games.
// The isolated server and temp data dir are removed when verification ends.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = fs.existsSync(path.join(SCRIPT_DIR, "..", "src", "engine", "economy", "modernPreset.js"))
  ? path.resolve(SCRIPT_DIR, "..")
  : path.resolve(SCRIPT_DIR, "..", "open-megalomania");
const WORKSPACE = path.dirname(REPO);
const OUT_DIR = path.join(REPO, "scenarios", "tiny-planet-test-range");
const BUNDLE_PATH = path.join(OUT_DIR, "tiny-planet-test-range.bundle.json");
const VERIFICATION_PATH = path.join(OUT_DIR, "verification.json");
const DATA_DIR = path.join(WORKSPACE, "analysis", "test-range-verify-data");
const PORT = 3031;
const BASE = `http://127.0.0.1:${PORT}`;
const ARGS = new Set(process.argv.slice(2));
const BUILD_ONLY = ARGS.has("--build-only") || ARGS.has("--no-verify");
const VERIFY_ONLY = ARGS.has("--verify-only");

const load = (rel) => import(pathToFileURL(path.join(REPO, rel)).href);
const round6 = (value) => {
  const n = Number(value);
  return Math.round((n + Math.sign(n) * Number.EPSILON) * 1e6) / 1e6;
};
const round4 = (value) => Math.round(Number(value) * 1e4) / 1e4;
const assert = (condition, message) => { if (!condition) throw new Error(message); };

// Order-independent deep equality for JSON-shaped values.
const canonical = (value) => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
};
const sameJson = (a, b) => canonical(a) === canonical(b);

const START_DATE = "2026-01-01";
const START_ISO = "2026-01-01T00:00:00.000Z";

// ---------------------------------------------------------------------------
// Scenario metadata, world projection and rules
// ---------------------------------------------------------------------------
const SCENARIO = Object.freeze({
  id: "tiny-planet-test-range",
  name: "Tiny Planet Test Range",
  subtitle: "Operational warfare proving ground",
  eyebrow: "Scenario",
  heroTitle: "Tiny Planet Test Range",
  heroSubtitle: "An island, two coasts, twelve hulls apiece.",
  description:
    "A pure test and tuning world, not a campaign: one island, two coasts and two small powers. No economy runs, no war starts and fronts are off, so land formations, echelons and all twelve ship classes can be exercised in isolation.",
  accentColor: "#c56a4a",
  countryNameOverrides: {},
  playerCountry: "Redland",
});
const FEATURES = { economy: { mode: "off", plan: "engine-only" }, fronts: { battlefields: false } };
const WORLD_RULES = { schemaVersion: 1, economy: { mode: "off", plan: "engine-only" } };

const PROJECTION = { type: "freeform", aspect: 2, scale: { from: [0, 0], to: [1, 0], km: 10 } };
const WORLD_PROJECTION = { type: "freeform", aspect: 2, laidOut: true, scale: { from: [0, 0], to: [1, 0], km: 10 } };
const WORLD_BACKGROUND = { kind: "plain" };
const WORLD_RECT = Object.freeze({ west: -30, south: -15, east: 30, north: 15 });

// The freeform sheet's own measure (server/mapDistance.js): a flat sheet, with
// distance = hypot(dx, latToY(y2) - latToY(y1)) * km-per-sheet-degree. The scale
// line [0,0] -> [1,0] = 10 km makes one sheet degree 10 km (world 600 x 300 km
// nominal). The flat measure stretches y by latToY, so the world rectangle
// measures 600 x ~303.5 km and the island ~460 x ~57 km, and areas follow that
// measure (the island is ~18,760 km², not the ~21,696 km² it measured when the
// same shape sat at y ~30 where the Mercator stretch was ~1.15).
const SHEET_KM_PER_DEGREE = 10;
const latToY = (lat) => Math.log(Math.tan(Math.PI / 4 + ((Number(lat) || 0) * Math.PI) / 360)) / (Math.PI / 180);
const kmBetween = (a, b) => Math.hypot(Number(b[0]) - Number(a[0]), latToY(b[1]) - latToY(a[1])) * SHEET_KM_PER_DEGREE;
const WORLD_RECT_AREA_KM2 = (WORLD_RECT.east - WORLD_RECT.west) * (latToY(WORLD_RECT.north) - latToY(WORLD_RECT.south)) * SHEET_KM_PER_DEGREE ** 2;
const MIN_SEPARATION_KM = 1.5;

// ---------------------------------------------------------------------------
// Polities
// ---------------------------------------------------------------------------
const POLITIES = Object.freeze({
  Redland: {
    code: "RED",
    name: "Redland",
    color: [201, 79, 79],
    hex: "#c94f4f",
    note: "The western half of the island: two regions, the capital Redport and the bulk of the land formations facing the border. Its fleet is based in the southern and western seas.",
    aliases: ["Redland", "Redland Republic"],
  },
  Blueland: {
    code: "BLU",
    name: "Blueland",
    color: [79, 127, 201],
    hex: "#4f7fc9",
    note: "The eastern half of the island: two regions, the capital Bluehaven and the bulk of the land formations facing the border. Its fleet is based in the northern and eastern seas.",
    aliases: ["Blueland", "Blueland Federation"],
  },
});
const POLITY_ORDER = ["Redland", "Blueland"];
const COLORS = Object.fromEntries(POLITY_ORDER.map((name) => [name, [...POLITIES[name].color]]));
const POLITY_DOCS = Object.fromEntries(POLITY_ORDER.map((name) => [name, {
  code: POLITIES[name].code,
  name: POLITIES[name].name,
  aliases: [...POLITIES[name].aliases],
  color: POLITIES[name].hex,
  note: POLITIES[name].note,
  status: "active",
  verbatim: false,
}]));

// ---------------------------------------------------------------------------
// Geometry: one lens-shaped island with an irregular coastline, split into
// four land regions by vertical cuts at x = -11.5, 0 and 11.5; OCEAN is the
// world rectangle (-30..30 x -15..15) minus the island (a hole).
// ---------------------------------------------------------------------------
const REGION_TYPES = [
  { id: "land", name: "Land", water: false },
  { id: "sea", name: "Sea", water: true },
];
const ISLAND = Object.freeze({ west: -23, east: 23, midX: 0, midY: 0, halfLength: 23, halfHeight: 2.6 });
const REGION_CUTS = [-11.5, 0, 11.5];
const REGION_DEFS = [
  { id: "RED-W", name: "Redland West", owner: "Redland", typeId: "land", x0: -24, x1: -11.5 },
  { id: "RED-E", name: "Redland East", owner: "Redland", typeId: "land", x0: -11.5, x1: 0 },
  { id: "BLU-W", name: "Blueland West", owner: "Blueland", typeId: "land", x0: 0, x1: 11.5 },
  { id: "BLU-E", name: "Blueland East", owner: "Blueland", typeId: "land", x0: 11.5, x1: 24 },
];
const OCEAN_DEF = { id: "OCEAN", name: "Open Ocean", owner: "", typeId: "sea" };
const EXPECTED_REGION_IDS = [...REGION_DEFS.map((region) => region.id), OCEAN_DEF.id].sort();
const EXPECTED_NEIGHBOURS = {
  "RED-W": ["RED-E"],
  "RED-E": ["BLU-W", "RED-W"],
  "BLU-W": ["BLU-E", "RED-E"],
  "BLU-E": ["BLU-W"],
  OCEAN: [],
};

const polygonsOf = (geometry) => {
  if (geometry?.type === "Polygon") return [geometry.coordinates];
  if (geometry?.type === "MultiPolygon") return geometry.coordinates;
  return [];
};

// Island top/bottom coast at x. A lens that tapers to zero at x = -23 and x = 23,
// modulated by two slow waves so the coastline is irregular but never crosses
// itself (top is always above y = 0, bottom always below it). The wave phases
// are evaluated at the original x = 2x + 60, so the recentred island is exactly
// the old shape transformed by (oldX, oldY) -> ((oldX - 60) / 2, (oldY - 30) / 2).
const islandShape = (x) => {
  const t = (x - ISLAND.midX) / ISLAND.halfLength;
  if (Math.abs(t) >= 1) return { top: ISLAND.midY, bottom: ISLAND.midY };
  const lens = Math.sqrt(1 - t * t);
  const coastX = 2 * x + 60;
  const top = ISLAND.midY + ISLAND.halfHeight * lens * (1 + 0.10 * Math.sin(0.33 * coastX + 0.6) + 0.045 * Math.sin(0.87 * coastX + 2.2));
  const bottom = ISLAND.midY - ISLAND.halfHeight * lens * (1 + 0.09 * Math.sin(0.39 * coastX + 1.9) + 0.04 * Math.cos(0.95 * coastX + 0.4));
  return { top, bottom };
};
const buildIslandRing = () => {
  // 0.75 new units = 1.5 old units; 120 coast samples + three tips = a 123-point
  // closed ring (the same sampled shape as the old 1.5-unit ring, halved).
  const step = 0.75;
  const ring = [[ISLAND.west, ISLAND.midY]];
  for (let x = ISLAND.west + step; x <= ISLAND.east - step; x += step) ring.push([x, round6(islandShape(x).top)]);
  ring.push([ISLAND.east, ISLAND.midY]);
  for (let x = ISLAND.east - step; x >= ISLAND.west + step; x -= step) ring.push([x, round6(islandShape(x).bottom)]);
  ring.push([ISLAND.west, ISLAND.midY]);
  return ring;
};

const loadPolygonClipping = async () => {
  const requireFromRepo = createRequire(path.join(REPO, "package.json"));
  const module = await import(pathToFileURL(requireFromRepo.resolve("polygon-clipping")).href);
  const clipping = module.default ?? module;
  if (typeof clipping.intersection !== "function" || typeof clipping.difference !== "function") {
    throw new Error("polygon-clipping did not expose intersection()/difference()");
  }
  return clipping;
};

const cleanRing = (ring) => {
  const out = [];
  for (const point of ring) {
    const next = [round6(point[0]), round6(point[1])];
    const last = out[out.length - 1];
    if (!last || last[0] !== next[0] || last[1] !== next[1]) out.push(next);
  }
  if (out.length && (out[0][0] !== out[out.length - 1][0] || out[0][1] !== out[out.length - 1][1])) out.push([out[0][0], out[0][1]]);
  return out;
};
const validateGeometry = (geometry, label) => {
  const polygons = polygonsOf(geometry);
  assert(polygons.length > 0, `${label}: geometry has no polygons`);
  for (const polygon of polygons) {
    assert(Array.isArray(polygon) && polygon.length > 0, `${label}: empty polygon`);
    for (const ring of polygon) {
      assert(Array.isArray(ring) && ring.length >= 4, `${label}: ring with fewer than 4 points`);
      const first = ring[0];
      const last = ring[ring.length - 1];
      assert(first[0] === last[0] && first[1] === last[1], `${label}: unclosed ring`);
      for (const point of ring) assert(Number.isFinite(point[0]) && Number.isFinite(point[1]), `${label}: non-finite coordinate`);
    }
  }
};
const geometryFromPolygons = (rawPolygons, label) => {
  const polygons = rawPolygons.map((polygon) => polygon.map(cleanRing)).filter((polygon) => polygon.length && polygon[0].length >= 4);
  assert(polygons.length > 0, `${label}: geometry produced no polygons`);
  const geometry = polygons.length === 1 ? { type: "Polygon", coordinates: polygons[0] } : { type: "MultiPolygon", coordinates: polygons };
  validateGeometry(geometry, label);
  return geometry;
};

const buildRegionsFC = async () => {
  const clipping = await loadPolygonClipping();
  const islandRing = buildIslandRing();
  const islandPolygon = [islandRing];
  const features = REGION_DEFS.map((region) => {
    const slab = [[[region.x0, -5], [region.x1, -5], [region.x1, 5], [region.x0, 5], [region.x0, -5]]];
    const geometry = geometryFromPolygons(clipping.intersection(islandPolygon, slab), region.id);
    assert(geometry.type === "Polygon", `region ${region.id}: intersect of island with one slab must stay one connected polygon`);
    return {
      type: "Feature",
      geometry,
      properties: { id: region.id, owner: region.owner, gid0: "", name: region.name, typeId: region.typeId },
    };
  });
  const oceanGeometry = geometryFromPolygons(
    clipping.difference([[[-30, -15], [30, -15], [30, 15], [-30, 15], [-30, -15]]], islandPolygon),
    OCEAN_DEF.id,
  );
  assert(oceanGeometry.type === "Polygon", "OCEAN: expected a single polygon with the island as a hole");
  assert(oceanGeometry.coordinates.length === 2, `OCEAN: expected one outer ring and one hole, got ${oceanGeometry.coordinates.length} rings`);
  features.push({
    type: "Feature",
    geometry: oceanGeometry,
    properties: { id: OCEAN_DEF.id, owner: OCEAN_DEF.owner, gid0: "", name: OCEAN_DEF.name, typeId: OCEAN_DEF.typeId },
  });
  return { type: "FeatureCollection", features };
};

// Point-in-polygon helpers (holes respected).
const pointInRing = (lng, lat, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = Number(ring[i][0]);
    const yi = Number(ring[i][1]);
    const xj = Number(ring[j][0]);
    const yj = Number(ring[j][1]);
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const pointInGeometry = (lng, lat, geometry) => {
  for (const polygon of polygonsOf(geometry)) {
    if (!polygon.length || !pointInRing(lng, lat, polygon[0])) continue;
    let inHole = false;
    for (let index = 1; index < polygon.length; index += 1) {
      if (pointInRing(lng, lat, polygon[index])) { inHole = true; break; }
    }
    if (!inHole) return true;
  }
  return false;
};
const regionFeature = (regionsFC, regionId) => regionsFC.features.find((entry) => entry.properties.id === regionId);
const pointInRegion = (regionsFC, regionId, lng, lat) => {
  const feature = regionFeature(regionsFC, regionId);
  return feature ? pointInGeometry(lng, lat, feature.geometry) : false;
};
const regionOfPoint = (regionsFC, lng, lat) => regionsFC.features.find((feature) => pointInGeometry(lng, lat, feature.geometry))?.properties.id ?? "";
const pointInAnyLand = (regionsFC, lng, lat) => regionsFC.features.some((feature) => feature.properties.typeId === "land" && pointInGeometry(lng, lat, feature.geometry));
// Distance from a point to a region's outer ring, in the sheet's own km measure.
const distanceToRegionKm = (regionsFC, regionId, lng, lat) => {
  const feature = regionFeature(regionsFC, regionId);
  if (!feature) return Infinity;
  const px = lng;
  const py = latToY(lat);
  let best = Infinity;
  for (const polygon of polygonsOf(feature.geometry)) {
    const ring = polygon[0];
    for (let index = 0; index < ring.length - 1; index += 1) {
      const x1 = ring[index][0];
      const y1 = latToY(ring[index][1]);
      const x2 = ring[index + 1][0];
      const y2 = latToY(ring[index + 1][1]);
      const dx = x2 - x1;
      const dy = y2 - y1;
      const length2 = dx * dx + dy * dy;
      let t = length2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / length2 : 0;
      t = Math.max(0, Math.min(1, t));
      best = Math.min(best, Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t)) * SHEET_KM_PER_DEGREE);
    }
  }
  return best;
};

// MapFacts contract this scenario is built to. Used for build-time assertions
// and checked again on the served map during verification.
const assertMapContract = (facts, label, { portRegions = [] } = {}) => {
  const stats = facts.stats;
  assert(stats.regionCount === 5 && stats.landCount === 4 && stats.waterCount === 1, `${label}: expected 5 regions (4 land, 1 sea), got ${JSON.stringify(stats)}`);
  assert(stats.coastalLandCount === 4, `${label}: expected all 4 land regions coastal, got ${stats.coastalLandCount}`);
  assert(stats.landAdjacencyPairs === 3, `${label}: expected 3 land adjacency pairs, got ${stats.landAdjacencyPairs}`);
  assert(sameJson(facts.regionIds, EXPECTED_REGION_IDS), `${label}: region ids ${facts.regionIds.join(",")}`);
  for (const region of REGION_DEFS) {
    const row = facts.regions[region.id];
    assert(row, `${label}: missing region ${region.id}`);
    assert(row.name === region.name && row.owner === region.owner && row.typeId === "land" && !row.isWater && row.coastal, `${label}: ${region.id} metadata wrong: ${JSON.stringify({ name: row.name, owner: row.owner, typeId: row.typeId, isWater: row.isWater, coastal: row.coastal })}`);
    assert(sameJson([...row.neighbours].sort(), EXPECTED_NEIGHBOURS[region.id]), `${label}: ${region.id} neighbours ${row.neighbours.join(",")} != ${EXPECTED_NEIGHBOURS[region.id].join(",")}`);
    assert(sameJson(row.seaNeighbours, ["OCEAN"]), `${label}: ${region.id} should touch OCEAN only, got ${row.seaNeighbours.join(",")}`);
    assert(row.areaKm2 > 2500 && row.areaKm2 < 9000, `${label}: ${region.id} area ${row.areaKm2} km2 outside sane 2500..9000 range`);
    assert(row.bounds.west >= WORLD_RECT.west && row.bounds.east <= WORLD_RECT.east && row.bounds.south >= WORLD_RECT.south && row.bounds.north <= WORLD_RECT.north, `${label}: ${region.id} bounds outside world ${WORLD_RECT.west}..${WORLD_RECT.east} x ${WORLD_RECT.south}..${WORLD_RECT.north}`);
  }
  const ocean = facts.regions.OCEAN;
  assert(ocean && ocean.name === OCEAN_DEF.name && ocean.owner === "" && ocean.typeId === "sea" && ocean.isWater && !ocean.coastal, `${label}: OCEAN metadata wrong`);
  assert(ocean.neighbours.length === 0 && ocean.seaNeighbours.length === 0, `${label}: OCEAN must have no land or sea neighbours`);
  assert(sameJson(ocean.bounds, WORLD_RECT), `${label}: OCEAN bounds ${JSON.stringify(ocean.bounds)} != world rectangle`);
  const landArea = REGION_DEFS.reduce((sum, region) => sum + facts.regions[region.id].areaKm2, 0);
  const totalArea = landArea + ocean.areaKm2;
  assert(landArea > 16000 && landArea < 28000, `${label}: island area ${landArea.toFixed(1)} km2 outside sane range`);
  assert(ocean.areaKm2 > 140000, `${label}: ocean area ${ocean.areaKm2} km2 unexpectedly small`);
  assert(Math.abs(totalArea - WORLD_RECT_AREA_KM2) < 1, `${label}: regions do not tile the world rectangle: ${totalArea} vs ${WORLD_RECT_AREA_KM2}`);
  assert(facts.measure.flat === true && facts.measure.scale === SHEET_KM_PER_DEGREE, `${label}: freeform measure wrong: ${JSON.stringify(facts.measure)}`);
  const crossCountry = [...new Set(facts.regionIds.flatMap((id) => facts.regions[id].neighbours
    .filter((other) => facts.regions[other].owner !== facts.regions[id].owner)
    .map((other) => [id, other].sort().join("|"))))].sort();
  assert(sameJson(crossCountry, ["BLU-W|RED-E"]), `${label}: cross-country land borders ${crossCountry.join(",")} != BLU-W|RED-E`);
  const actualPortRegions = facts.regionIds.filter((id) => facts.regions[id].hasPort).sort();
  assert(sameJson(actualPortRegions, [...portRegions].sort()), `${label}: hasPort regions ${actualPortRegions.join(",")} != ${portRegions.join(",")}`);
};

// ---------------------------------------------------------------------------
// Authored content: cities, port markers, land formations, ships
// ---------------------------------------------------------------------------
const CITY_DEFS = [
  { id: "redport", name: "Redport", regionId: "RED-W", owner: "Redland", population: 540000, tier: 2, capital: true, administrative: true, coord: [-17.5, 0] },
  { id: "redford", name: "Redford", regionId: "RED-E", owner: "Redland", population: 310000, tier: 2, capital: false, coord: [-5, -0.25] },
  { id: "bluehaven", name: "Bluehaven", regionId: "BLU-W", owner: "Blueland", population: 470000, tier: 2, capital: true, administrative: true, coord: [5, 0.25] },
  { id: "bluestone", name: "Bluestone", regionId: "BLU-E", owner: "Blueland", population: 280000, tier: 2, capital: false, coord: [17.5, -0.25] },
];

// ---------------------------------------------------------------------------
// Stage 2 supply registry: key settlements + supply rules
// (analysis/stage12-contracts.md, "Scenario data schema").
//
// All 4 cities are key settlements (one per region). Tiny Planet has no
// economyDefinition, so facility yield is 0; each city yields a flat 120,
// starting stock is overridden to 720 and manpower is overridden to
// 8,500 (Redland) / 7,500 (Blueland). The expected tables are written out
// independently of CITY_DEFS and LAND_DEFS so build assertions and
// verification compare two derivations.
// ---------------------------------------------------------------------------
const SUPPLY_RULES = {
  version: 1,
  flatCityYield: 120,
  startingStockOverrides: { Redland: 720, Blueland: 720 },
  startingManpowerOverrides: { Redland: 8500, Blueland: 7500 },
};
const EXPECTED_KEYS = [
  { id: "key-redport", name: "Redport", regionId: "RED-W", kind: "city", city: "Redport", population: 540000, administrative: true, ownerCode: "Redland" },
  { id: "key-redford", name: "Redford", regionId: "RED-E", kind: "city", city: "Redford", population: 310000, administrative: false, ownerCode: "Redland" },
  { id: "key-bluehaven", name: "Bluehaven", regionId: "BLU-W", kind: "city", city: "Bluehaven", population: 470000, administrative: true, ownerCode: "Blueland" },
  { id: "key-bluestone", name: "Bluestone", regionId: "BLU-E", kind: "city", city: "Bluestone", population: 280000, administrative: false, ownerCode: "Blueland" },
];
const EXPECTED_SUPPLY = Object.freeze({
  Redland: { cityCount: 2, cityYield: 240, facilityCount: 0, facilityYield: 0, dailyYield: 240, upkeep: 240, manpower: 8500, stock: 720, cap: 720 },
  Blueland: { cityCount: 2, cityYield: 240, facilityCount: 0, facilityYield: 0, dailyYield: 240, upkeep: 240, manpower: 7500, stock: 720, cap: 720 },
});
const SUPPLY_FACILITY_YIELD = Object.freeze({ factory: 20, power: 10, onshore_rig: 15, offshore_rig: 15, metal_mine: 5, rare_mine: 5 });
const ECHELON_WEIGHT = Object.freeze({ battalion: 1, brigade: 3, division: 9 });
const CLASS_UPKEEP = Object.freeze({ infantry: 1.0, irregular: 0.8, armour: 1.6, mechanized: 1.5, artillery: 1.2, garrison: 0.5 });
const sameOwner = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

const buildKeySettlements = (cities, coords, regions) => {
  const out = {};
  for (const region of regions) {
    const rows = cities.filter((city) => city.regionId === region.id).map((city) => ({
      id: `key-${city.id}`,
      name: city.name,
      regionId: city.regionId,
      kind: "city",
      city: city.name,
      lng: coords[city.name][0],
      lat: coords[city.name][1],
      population: city.population,
      administrative: city.administrative === true,
      ownerCode: region.owner,
    }));
    if (rows.length) out[region.id] = rows;
  }
  return out;
};

const flattenKeySettlements = (world) => {
  const out = [];
  for (const [regionId, rows] of Object.entries(world?.keySettlements ?? {})) {
    for (const row of Array.isArray(rows) ? rows : []) {
      out.push({
        id: row?.id ?? "",
        name: row?.name ?? "",
        regionId: row?.regionId ?? regionId,
        kind: row?.kind ?? "city",
        city: row?.city ?? row?.name ?? "",
        lng: Number(row?.lng),
        lat: Number(row?.lat),
        population: Number(row?.population ?? 0),
        administrative: row?.administrative === true,
        ownerCode: row?.ownerCode ?? "",
      });
    }
  }
  return out;
};

const keySignature = (rows) => JSON.stringify([...rows].map((row) => ({
  id: row.id,
  name: row.name,
  regionId: row.regionId,
  kind: row.kind ?? "city",
  city: row.city ?? row.name,
  population: Number(row.population ?? 0),
  administrative: row.administrative === true,
  ownerCode: row.ownerCode ?? "",
})).sort((a, b) => a.id.localeCompare(b.id)));
const expectedKeySignature = keySignature(EXPECTED_KEYS);

// Independent implementation of the contract's Stage 2 numbers: flat 120 per
// city, manpower pop/100, starting stock override ?? round(yield x multiplier),
// cap max(round(yield x multiplier), override), upkeep naval 0 / air 10 /
// 10 x echelon x class-upkeep x strength.
const unitUpkeepPerDay = (unit) => {
  if (sameOwner(unit?.type, "naval")) return 0;
  if (sameOwner(unit?.type, "air")) return 10;
  const weight = ECHELON_WEIGHT[String(unit?.echelon ?? "battalion")] ?? 1;
  const classUpkeep = CLASS_UPKEEP[String(unit?.maneuverClass ?? "infantry")] ?? 1;
  const strength = Number.isFinite(Number(unit?.strength)) ? Number(unit.strength) : 100;
  return Math.round(10 * weight * classUpkeep * (strength / 100) * 100) / 100;
};

const supplyReportFor = (world) => {
  const rawRules = world?.supplyRules && typeof world.supplyRules === "object" ? world.supplyRules : {};
  const rules = {
    version: Number(rawRules.version ?? 1),
    startingStockMultiplier: Number(rawRules.startingStockMultiplier ?? 3),
    flatCityYield: rawRules.flatCityYield ?? null,
    startingStockOverrides: rawRules.startingStockOverrides ?? {},
    startingManpowerOverrides: rawRules.startingManpowerOverrides ?? {},
  };
  const keys = flattenKeySettlements(world);
  const overrides = world?.regionOwnershipOverrides ?? {};
  const control = {};
  for (const [regionId, rows] of Object.entries(world?.keySettlements ?? {})) {
    const list = Array.isArray(rows) ? rows : [];
    const controllers = [...new Set(list.map((row) => String(row?.controller || overrides[regionId] || row?.ownerCode || "")).filter(Boolean))];
    control[regionId] = controllers.length === 1
      ? { controller: controllers[0], contested: false }
      : { controller: "", contested: true };
  }
  const instances = Array.isArray(world?.economyDefinition?.tokens?.instances) ? world.economyDefinition.tokens.instances : [];
  const facilityRows = [];
  for (const row of instances) {
    const yieldValue = SUPPLY_FACILITY_YIELD[row.type] ?? 0;
    if (yieldValue <= 0) continue;
    const owner = String(row.owner || overrides[row.region] || "");
    const regionControl = control[row.region];
    if (regionControl?.contested) continue;
    if (regionControl?.controller && owner && !sameOwner(regionControl.controller, owner)) continue;
    facilityRows.push({ tokenId: row.id, type: row.type, regionId: row.region, owner, yield: yieldValue });
  }
  const overrideFor = (map, polity) => {
    for (const [key, value] of Object.entries(map ?? {})) {
      if (sameOwner(key, polity)) return Number(value);
    }
    return undefined;
  };
  const polities = {};
  for (const polity of POLITY_ORDER) {
    const cities = keys
      .filter((row) => !control[row.regionId]?.contested && sameOwner(control[row.regionId]?.controller, polity))
      .map((row) => ({
        id: row.id,
        name: row.name,
        regionId: row.regionId,
        population: row.population,
        yield: rules.flatCityYield !== null && rules.flatCityYield !== undefined
          ? Number(rules.flatCityYield)
          : 25 + Number(row.population) / 50000,
      }));
    const cityYield = Math.round(cities.reduce((sum, row) => sum + row.yield, 0));
    const ownedFacilities = facilityRows.filter((row) => sameOwner(row.owner, polity));
    const facilityYield = ownedFacilities.reduce((sum, row) => sum + row.yield, 0);
    const facilityByType = {};
    for (const row of ownedFacilities) facilityByType[row.type] = (facilityByType[row.type] ?? 0) + 1;
    const dailyYield = cityYield + facilityYield;
    const units = (Array.isArray(world?.units) ? world.units : [])
      .filter((unit) => sameOwner(unit.ownerCode, polity))
      .map((unit) => ({
        id: unit.id,
        name: unit.name,
        type: unit.type,
        echelon: unit.echelon ?? null,
        maneuverClass: unit.maneuverClass ?? null,
        strength: Number.isFinite(Number(unit.strength)) ? Number(unit.strength) : 100,
        upkeep: unitUpkeepPerDay(unit),
      }));
    const upkeep = Math.round(units.reduce((sum, row) => sum + row.upkeep, 0) * 100) / 100;
    const population = cities.reduce((sum, row) => sum + row.population, 0);
    const manpowerContribution = Math.round(population / 100);
    const manpowerOverride = overrideFor(rules.startingManpowerOverrides, polity);
    const stockOverride = overrideFor(rules.startingStockOverrides, polity);
    const stockDerived = Math.round(dailyYield * rules.startingStockMultiplier);
    const stock = stockOverride ?? stockDerived;
    const cap = Math.max(stockDerived, stockOverride ?? 0);
    polities[polity] = {
      cityCount: cities.length,
      cities,
      cityYield,
      facilityCount: ownedFacilities.length,
      facilities: ownedFacilities,
      facilityByType,
      facilityYield,
      dailyYield,
      units,
      upkeep,
      population,
      manpowerContribution,
      manpowerOverride: manpowerOverride ?? null,
      manpower: manpowerOverride ?? manpowerContribution,
      stockDerived,
      stockOverride: stockOverride ?? null,
      stock,
      cap,
      net: dailyYield - upkeep,
    };
  }
  return { rules, control, keys, polities };
};

const MARKER_DEFS = [
  { id: "redport-harbour", name: "Redport Harbour", kind: "port", regionId: "RED-W", owner: "Redland", coord: [-16.75, -1.475], note: "Redland's small southern anchorage below Redport." },
  { id: "bluehaven-harbour", name: "Bluehaven Harbour", kind: "port", regionId: "BLU-W", owner: "Blueland", coord: [6, 2.125], note: "Blueland's northern anchorage above Bluehaven." },
];

const LAND_DEFS = [
  { id: "red-1st-rifles", name: "1st Redland Rifles", owner: "Redland", type: "infantry", regionId: "RED-E", echelon: "battalion", maneuverClass: "infantry", coord: [-3.75, -0.5], composition: "1 infantry battalion", note: "Holds the Redland side of the border facing Blueland West." },
  { id: "red-border-irregulars", name: "Redland Frontier Irregulars", owner: "Redland", type: "infantry", regionId: "RED-E", echelon: "battalion", maneuverClass: "irregular", coord: [-2.5, 0.3], composition: "1 irregular battalion", note: "Frontier scouts and volunteers screening the eastern border." },
  { id: "red-1st-armoured", name: "1st Redland Armoured", owner: "Redland", type: "armor", regionId: "RED-E", echelon: "battalion", maneuverClass: "armour", coord: [-1.2, -0.3], composition: "1 armoured battalion", note: "Redland's tank battalion, ready behind the eastern border." },
  { id: "red-2nd-mechanised", name: "2nd Redland Mechanised", owner: "Redland", type: "armor", regionId: "RED-E", echelon: "battalion", maneuverClass: "mechanized", coord: [-4.1, 1.1], composition: "1 mechanised battalion", note: "Mounted infantry in armoured carriers, ready to follow the tanks." },
  { id: "red-3rd-brigade", name: "3rd Redland Infantry Brigade", owner: "Redland", type: "infantry", regionId: "RED-E", echelon: "brigade", maneuverClass: "infantry", coord: [-1.2, 1.7], composition: "3 infantry battalions", note: "Redland's infantry brigade, the main body on the eastern front." },
  { id: "red-1st-armoured-division", name: "1st Redland Armoured Division", owner: "Redland", type: "armor", regionId: "RED-E", echelon: "division", maneuverClass: "armour", coord: [-2.85, 1.5], composition: "3 armoured battalions", note: "Redland's heaviest formation, massed for a break-through." },
  { id: "red-7th-artillery", name: "7th Redland Field Artillery", owner: "Redland", type: "artillery", regionId: "RED-E", echelon: "battalion", maneuverClass: "artillery", coord: [-4.85, 0.8], composition: "1 artillery battalion", note: "Field guns covering the Redland approaches to the border." },
  { id: "red-capital-garrison", name: "Redport Capital Garrison", owner: "Redland", type: "garrison", regionId: "RED-W", echelon: "battalion", maneuverClass: "garrison", coord: [-18.75, 0.6], composition: "1 garrison battalion", note: "Home guard on station at the capital, Redport." },
  { id: "blue-1st-infantry", name: "1st Blueland Infantry", owner: "Blueland", type: "infantry", regionId: "BLU-W", echelon: "battalion", maneuverClass: "infantry", coord: [1.2, -0.5], composition: "1 infantry battalion", note: "Holds the Blueland side of the border facing Redland East." },
  { id: "blue-frontier-irregulars", name: "Blueland Frontier Irregulars", owner: "Blueland", type: "infantry", regionId: "BLU-W", echelon: "battalion", maneuverClass: "irregular", coord: [2.5, 0.3], composition: "1 irregular battalion", note: "Frontier irregulars screening the western border of Blueland." },
  { id: "blue-1st-armoured", name: "1st Blueland Armoured", owner: "Blueland", type: "armor", regionId: "BLU-W", echelon: "battalion", maneuverClass: "armour", coord: [3.8, -0.3], composition: "1 armoured battalion", note: "Blueland's tank battalion, positioned to counter a Redland push." },
  { id: "blue-2nd-mechanised", name: "2nd Blueland Mechanised", owner: "Blueland", type: "armor", regionId: "BLU-W", echelon: "battalion", maneuverClass: "mechanized", coord: [0.95, 1.1], composition: "1 mechanised battalion", note: "Mounted infantry ready to move behind the border battalions." },
  { id: "blue-4th-brigade", name: "4th Blueland Infantry Brigade", owner: "Blueland", type: "infantry", regionId: "BLU-W", echelon: "brigade", maneuverClass: "infantry", coord: [3.75, 1.3], composition: "3 infantry battalions", note: "Blueland's infantry brigade, the core of the western line." },
  { id: "blue-1st-armoured-division", name: "1st Blueland Armoured Division", owner: "Blueland", type: "armor", regionId: "BLU-W", echelon: "division", maneuverClass: "armour", coord: [2.2, 1.5], composition: "3 armoured battalions", note: "Blueland's armoured division, concentrated near the border." },
  { id: "blue-8th-artillery", name: "8th Blueland Field Artillery", owner: "Blueland", type: "artillery", regionId: "BLU-W", echelon: "battalion", maneuverClass: "artillery", coord: [4.8, 0.8], composition: "1 artillery battalion", note: "Blueland's field artillery, covering the western approaches." },
  { id: "blue-capital-garrison", name: "Bluestone Capital Garrison", owner: "Blueland", type: "garrison", regionId: "BLU-E", echelon: "battalion", maneuverClass: "garrison", coord: [16.3, 0.6], composition: "1 garrison battalion", note: "Home guard on station at Bluestone, watching the eastern coast." },
];

// Ship classes (naval-echelon contract): max hit points and payload capacity.
// `exclusive` keys may not both be positive at once (ballistic OR cruise).
const SHIP_CLASS_ORDER = ["carrier", "arsenal-cruiser", "cruiser", "destroyer", "frigate", "attack-submarine", "cruise-submarine", "ballistic-submarine", "replenishment-ship", "uav-carrier", "helicopter-carrier", "lst"];
const CAPACITY_KEYS = ["airSquadrons", "ballisticMissiles", "cruiseMissiles", "interceptors"];
const PAYLOAD_KEYS = ["airSquadrons", "ballisticMissiles", "cruiseMissiles", "interceptors"];
const SHIP_CLASSES = {
  carrier: { hp: 120, capacity: { airSquadrons: 6, ballisticMissiles: 0, cruiseMissiles: 72, interceptors: 0 } },
  "arsenal-cruiser": { hp: 90, capacity: { airSquadrons: 0, ballisticMissiles: 36, cruiseMissiles: 72, interceptors: 4 }, exclusive: ["ballisticMissiles", "cruiseMissiles"] },
  cruiser: { hp: 55, capacity: { airSquadrons: 0, ballisticMissiles: 18, cruiseMissiles: 36, interceptors: 3 }, exclusive: ["ballisticMissiles", "cruiseMissiles"] },
  destroyer: { hp: 45, capacity: { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 2 } },
  frigate: { hp: 32, capacity: { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0.5 } },
  "attack-submarine": { hp: 24, capacity: { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 } },
  "cruise-submarine": { hp: 28, capacity: { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 18, interceptors: 0 } },
  "ballistic-submarine": { hp: 34, capacity: { airSquadrons: 0, ballisticMissiles: 18, cruiseMissiles: 0, interceptors: 0 } },
  "replenishment-ship": { hp: 55, capacity: { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 } },
  "uav-carrier": { hp: 65, capacity: { airSquadrons: 4, ballisticMissiles: 0, cruiseMissiles: 72, interceptors: 0 } },
  "helicopter-carrier": { hp: 70, capacity: { airSquadrons: 4, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 } },
  lst: { hp: 22, capacity: { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 0 } },
};
const CLASS_LABELS = {
  carrier: "aircraft carrier",
  "arsenal-cruiser": "arsenal cruiser",
  cruiser: "cruiser",
  destroyer: "destroyer",
  frigate: "frigate",
  "attack-submarine": "attack submarine",
  "cruise-submarine": "cruise-missile submarine",
  "ballistic-submarine": "ballistic-missile submarine",
  "replenishment-ship": "replenishment ship",
  "uav-carrier": "UAV carrier",
  "helicopter-carrier": "helicopter carrier",
  lst: "landing ship",
};
const p = (airSquadrons = 0, ballisticMissiles = 0, cruiseMissiles = 0, interceptors = 0) => ({ airSquadrons, ballisticMissiles, cruiseMissiles, interceptors });

// Expected order of battle, written out independently of the authoring tables
// above so build-time assertions and verification compare two derivations.
// Land tuple: [owner, type, echelon, maneuverClass, regionId].
const EXPECTED_LAND = {
  "red-1st-rifles": ["Redland", "infantry", "battalion", "infantry", "RED-E"],
  "red-border-irregulars": ["Redland", "infantry", "battalion", "irregular", "RED-E"],
  "red-1st-armoured": ["Redland", "armor", "battalion", "armour", "RED-E"],
  "red-2nd-mechanised": ["Redland", "armor", "battalion", "mechanized", "RED-E"],
  "red-3rd-brigade": ["Redland", "infantry", "brigade", "infantry", "RED-E"],
  "red-1st-armoured-division": ["Redland", "armor", "division", "armour", "RED-E"],
  "red-7th-artillery": ["Redland", "artillery", "battalion", "artillery", "RED-E"],
  "red-capital-garrison": ["Redland", "garrison", "battalion", "garrison", "RED-W"],
  "blue-1st-infantry": ["Blueland", "infantry", "battalion", "infantry", "BLU-W"],
  "blue-frontier-irregulars": ["Blueland", "infantry", "battalion", "irregular", "BLU-W"],
  "blue-1st-armoured": ["Blueland", "armor", "battalion", "armour", "BLU-W"],
  "blue-2nd-mechanised": ["Blueland", "armor", "battalion", "mechanized", "BLU-W"],
  "blue-4th-brigade": ["Blueland", "infantry", "brigade", "infantry", "BLU-W"],
  "blue-1st-armoured-division": ["Blueland", "armor", "division", "armour", "BLU-W"],
  "blue-8th-artillery": ["Blueland", "artillery", "battalion", "artillery", "BLU-W"],
  "blue-capital-garrison": ["Blueland", "garrison", "battalion", "garrison", "BLU-E"],
};
// Ship tuple: [owner, shipClass, maxHitPoints, [airSquadrons, ballisticMissiles, cruiseMissiles, interceptors]].
const EXPECTED_SHIPS = {
  "red-carrier": ["Redland", "carrier", 120, [4, 0, 72, 0]],
  "red-arsenal-cruiser": ["Redland", "arsenal-cruiser", 90, [0, 36, 0, 4]],
  "red-cruiser": ["Redland", "cruiser", 55, [0, 18, 0, 3]],
  "red-destroyer": ["Redland", "destroyer", 45, [0, 0, 0, 2]],
  "red-frigate": ["Redland", "frigate", 32, [0, 0, 0, 0.5]],
  "red-attack-submarine": ["Redland", "attack-submarine", 24, [0, 0, 0, 0]],
  "red-cruise-submarine": ["Redland", "cruise-submarine", 28, [0, 0, 18, 0]],
  "red-ballistic-submarine": ["Redland", "ballistic-submarine", 34, [0, 18, 0, 0]],
  "red-replenishment-ship": ["Redland", "replenishment-ship", 55, [0, 0, 0, 0]],
  "red-uav-carrier": ["Redland", "uav-carrier", 65, [2, 0, 36, 0]],
  "red-helicopter-carrier": ["Redland", "helicopter-carrier", 70, [2, 0, 0, 0]],
  "red-lst": ["Redland", "lst", 22, [0, 0, 0, 0]],
  "blue-carrier": ["Blueland", "carrier", 120, [6, 0, 36, 0]],
  "blue-arsenal-cruiser": ["Blueland", "arsenal-cruiser", 90, [0, 0, 72, 4]],
  "blue-cruiser": ["Blueland", "cruiser", 55, [0, 0, 36, 3]],
  "blue-destroyer": ["Blueland", "destroyer", 45, [0, 0, 0, 2]],
  "blue-frigate": ["Blueland", "frigate", 32, [0, 0, 0, 0.5]],
  "blue-attack-submarine": ["Blueland", "attack-submarine", 24, [0, 0, 0, 0]],
  "blue-cruise-submarine": ["Blueland", "cruise-submarine", 28, [0, 0, 18, 0]],
  "blue-ballistic-submarine": ["Blueland", "ballistic-submarine", 34, [0, 18, 0, 0]],
  "blue-replenishment-ship": ["Blueland", "replenishment-ship", 55, [0, 0, 0, 0]],
  "blue-uav-carrier": ["Blueland", "uav-carrier", 65, [2, 0, 36, 0]],
  "blue-helicopter-carrier": ["Blueland", "helicopter-carrier", 70, [2, 0, 0, 0]],
  "blue-lst": ["Blueland", "lst", 22, [0, 0, 0, 0]],
};
const payloadTuple = (payload) => PAYLOAD_KEYS.map((key) => Number(payload?.[key]));
const payloadError = (shipClass, payload) => {
  const spec = SHIP_CLASSES[shipClass];
  if (!spec) return `unknown shipClass ${shipClass}`;
  if (!payload || typeof payload !== "object") return "missing payload";
  for (const key of CAPACITY_KEYS) {
    const value = Number(payload[key]);
    if (!Number.isFinite(value) || value < 0) return `${key} is not a non-negative number`;
    if (value > spec.capacity[key]) return `${key} ${value} exceeds ${shipClass} capacity ${spec.capacity[key]}`;
  }
  if (spec.exclusive) {
    const [a, b] = spec.exclusive;
    if (Number(payload[a]) > 0 && Number(payload[b]) > 0) return `${a} and ${b} are mutually exclusive (${payload[a]} and ${payload[b]})`;
  }
  return null;
};

// Authored ship payloads come straight from EXPECTED_SHIPS, so the bundle and
// the verification contract cannot drift apart.
const SHIP_NAMES = {
  "red-carrier": "RNS Redoubt",
  "red-arsenal-cruiser": "RNS Anvil",
  "red-cruiser": "RNS Vigil",
  "red-destroyer": "RNS Dart",
  "red-frigate": "RNS Kestrel",
  "red-attack-submarine": "RNS Pike",
  "red-cruise-submarine": "RNS Harrier",
  "red-ballistic-submarine": "RNS Sentinel",
  "red-replenishment-ship": "RNS Provision",
  "red-uav-carrier": "RNS Dronecrest",
  "red-helicopter-carrier": "RNS Osprey",
  "red-lst": "RNS Beachhead",
  "blue-carrier": "BNS Blue Horizon",
  "blue-arsenal-cruiser": "BNS Hammer",
  "blue-cruiser": "BNS Tempest",
  "blue-destroyer": "BNS Sabre",
  "blue-frigate": "BNS Petrel",
  "blue-attack-submarine": "BNS Barracuda",
  "blue-cruise-submarine": "BNS Marlin",
  "blue-ballistic-submarine": "BNS Providence",
  "blue-replenishment-ship": "BNS Sustainer",
  "blue-uav-carrier": "BNS Skyward",
  "blue-helicopter-carrier": "BNS Albatross",
  "blue-lst": "BNS Landing",
};
// Redland's fleet is mostly in the south sea with a western approach group;
// Blueland's is mostly in the north sea with an eastern approach group.
// Every coordinate is open water: outside the island (x -23..23, y ~-2.9..2.9)
// and inside the world rectangle (-30..30 x -15..15). All are on a 0.5 grid.
const SHIP_COORDS = {
  "red-carrier": [-20, -8],
  "red-arsenal-cruiser": [-13.5, -9.5],
  "red-cruiser": [-7.5, -7],
  "red-destroyer": [-1.5, -9],
  "red-frigate": [4.5, -7],
  "red-attack-submarine": [10.5, -9],
  "red-cruise-submarine": [16.5, -6],
  "red-ballistic-submarine": [-11.5, -5],
  "red-replenishment-ship": [-26, -1],
  "red-uav-carrier": [-25, 6],
  "red-helicopter-carrier": [-16.5, -4.5],
  "red-lst": [-26.5, -7.5],
  "blue-carrier": [19, 8],
  "blue-arsenal-cruiser": [13, 6.5],
  "blue-cruiser": [7, 9],
  "blue-destroyer": [1, 7],
  "blue-frigate": [-5, 9],
  "blue-attack-submarine": [-11, 6.5],
  "blue-cruise-submarine": [15, 5.5],
  "blue-ballistic-submarine": [22, 9.5],
  "blue-replenishment-ship": [25.5, 4],
  "blue-uav-carrier": [26, -1.5],
  "blue-helicopter-carrier": [-17, 7],
  "blue-lst": [26.5, -7],
};
const SHIP_NOTES = {
  "red-carrier": "Redland's flagship, the centre of the southern fleet.",
  "red-arsenal-cruiser": "Redland's arsenal cruiser, carrying the fleet's ballistic missiles.",
  "red-cruiser": "Redland's cruiser, built around its ballistic missile battery.",
  "red-destroyer": "Redland's destroyer, screening the southern squadron.",
  "red-frigate": "Redland's frigate, the lightest escort in the southern sea.",
  "red-attack-submarine": "Redland's attack submarine, hunting on the southern approach.",
  "red-cruise-submarine": "Redland's cruise-missile submarine, on station south of the island.",
  "red-ballistic-submarine": "Redland's ballistic-missile submarine, the fleet's deterrent.",
  "red-replenishment-ship": "Redland's replenishment ship, keeping the western approaches supplied.",
  "red-uav-carrier": "Redland's drone carrier, watching the north-west passage.",
  "red-helicopter-carrier": "Redland's helicopter carrier, covering the south-west coast.",
  "red-lst": "Redland's landing ship, waiting in the south-west.",
  "blue-carrier": "Blueland's flagship, the centre of the northern fleet.",
  "blue-arsenal-cruiser": "Blueland's arsenal cruiser, carrying the fleet's cruise missiles.",
  "blue-cruiser": "Blueland's cruiser, built around its cruise missile battery.",
  "blue-destroyer": "Blueland's destroyer, screening the northern squadron.",
  "blue-frigate": "Blueland's frigate, the lightest escort in the northern sea.",
  "blue-attack-submarine": "Blueland's attack submarine, hunting on the northern approach.",
  "blue-cruise-submarine": "Blueland's cruise-missile submarine, on station north-east of the island.",
  "blue-ballistic-submarine": "Blueland's ballistic-missile submarine, the fleet's deterrent.",
  "blue-replenishment-ship": "Blueland's replenishment ship, keeping the eastern approaches supplied.",
  "blue-uav-carrier": "Blueland's drone carrier, watching the eastern passage.",
  "blue-helicopter-carrier": "Blueland's helicopter carrier, covering the north-west coast.",
  "blue-lst": "Blueland's landing ship, waiting in the south-east.",
};

const SHIP_DEFS = SHIP_CLASS_ORDER.flatMap((shipClass) => ["red", "blue"].map((side) => {
  const id = `${side}-${shipClass}`;
  const [owner, cls, , tuple] = EXPECTED_SHIPS[id];
  return {
    id, name: SHIP_NAMES[id], owner, type: "naval", regionId: "OCEAN", maneuverClass: "naval", shipClass: cls,
    coord: SHIP_COORDS[id], payload: p(...tuple), note: SHIP_NOTES[id],
  };
}));
const UNIT_DEFS = [...LAND_DEFS, ...SHIP_DEFS];
const UNIT_BY_ID = Object.fromEntries(UNIT_DEFS.map((unit) => [unit.id, unit]));

// Composition line for a ship, in words ("1 aircraft carrier, 4 air squadrons, 72 cruise missiles").
const shipComposition = (ship) => {
  const parts = [];
  if (ship.payload.airSquadrons) parts.push(`${ship.payload.airSquadrons} air squadron${ship.payload.airSquadrons === 1 ? "" : "s"}`);
  if (ship.payload.ballisticMissiles) parts.push(`${ship.payload.ballisticMissiles} ballistic missiles`);
  if (ship.payload.cruiseMissiles) parts.push(`${ship.payload.cruiseMissiles} cruise missiles`);
  if (ship.payload.interceptors) parts.push(`${ship.payload.interceptors} interceptor${ship.payload.interceptors === 1 ? "" : "s"}`);
  const label = CLASS_LABELS[ship.shipClass];
  return `1 ${label}${parts.length ? `, ${parts.join(", ")}` : ""}`;
};

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------
const buildScenario = async () => {
  const { buildGameSeed } = await load("src/Editor/exportPreset.js");
  const { buildMapFacts } = await load("src/engine/map/mapFacts.js");

  const regionsFC = await buildRegionsFC();
  const preFacts = buildMapFacts({ regions: regionsFC, world: { regionTypes: REGION_TYPES, projection: PROJECTION } });
  assertMapContract(preFacts, "pre-build MapFacts");

  // Every authored point (cities, port markers, land units, ships) must land
  // inside its region and at least 1.5 km from every other point.
  const usedCoords = [];
  const placeOnMap = ({ regionId, preferred, label }) => {
    const coord = [round4(preferred[0]), round4(preferred[1])];
    assert(pointInRegion(regionsFC, regionId, coord[0], coord[1]), `${label}: [${coord.join(", ")}] is not inside region ${regionId}`);
    const close = usedCoords.find((entry) => kmBetween([entry.lng, entry.lat], coord) < MIN_SEPARATION_KM);
    assert(!close, `${label}: [${coord.join(", ")}] is only ${close ? kmBetween([close.lng, close.lat], coord).toFixed(2) : "?"} km from ${close?.label}`);
    usedCoords.push({ label, lng: coord[0], lat: coord[1] });
    return coord;
  };

  const features = [];
  const cityCoords = {};
  for (const city of CITY_DEFS) {
    const coord = placeOnMap({ regionId: city.regionId, preferred: city.coord, label: `city ${city.name}` });
    cityCoords[city.name] = coord;
    features.push({
      id: `feat_city_${city.id}`,
      name: city.name,
      type: "Coordinate",
      symbol: city.capital ? "star" : "square",
      coord,
      country: city.owner,
      owner: null,
      regionId: null,
      population: city.population,
      tier: city.tier,
      tags: city.capital ? ["city", "capital"] : ["city"],
    });
  }
  const markerCoords = {};
  for (const marker of MARKER_DEFS) {
    const coord = placeOnMap({ regionId: marker.regionId, preferred: marker.coord, label: `port marker ${marker.id}` });
    markerCoords[marker.id] = coord;
    features.push({
      id: `feat_lm_${marker.id}`,
      name: marker.name,
      type: "Coordinate",
      symbol: "diamond",
      coord,
      country: marker.owner,
      owner: marker.owner,
      regionId: marker.regionId,
      tags: ["feature"],
      kind: marker.kind,
      status: "active",
      note: marker.note,
      createdAt: START_ISO,
      markerId: marker.id,
    });
  }

  const landUnits = LAND_DEFS.map((unit) => {
    const coord = placeOnMap({ regionId: unit.regionId, preferred: unit.coord, label: `land unit ${unit.id}` });
    return { ...unit, coord };
  });
  const shipUnits = SHIP_DEFS.map((unit) => {
    const coord = placeOnMap({ regionId: "OCEAN", preferred: unit.coord, label: `ship ${unit.id}` });
    assert(!pointInAnyLand(regionsFC, coord[0], coord[1]), `ship ${unit.id}: [${coord.join(", ")}] must be open water, not land`);
    assert(payloadError(unit.shipClass, unit.payload) === null, `ship ${unit.id}: ${payloadError(unit.shipClass, unit.payload)}`);
    return { ...unit, coord };
  });

  const unitsDoc = [...landUnits, ...shipUnits].map((unit) => {
    const base = {
      id: unit.id,
      name: unit.name,
      type: unit.type,
      ownerCode: unit.owner,
      strength: 100,
      lng: unit.coord[0],
      lat: unit.coord[1],
      regionId: unit.regionId,
      composition: unit.type === "naval" ? shipComposition(unit) : unit.composition,
      note: unit.note,
      status: "idle",
      ...(unit.echelon ? { echelon: unit.echelon } : {}),
      maneuverClass: unit.maneuverClass,
    };
    if (unit.shipClass) {
      const max = SHIP_CLASSES[unit.shipClass].hp;
      return { ...base, shipClass: unit.shipClass, hitPoints: max, maxHitPoints: max, payload: { ...unit.payload } };
    }
    return base;
  });

  const doc = {
    ownerSchema: 4,
    name: SCENARIO.name,
    metadata: {
      name: SCENARIO.name,
      kind: "blank",
      author: "Open Megalomania",
      basemap: "ocean",
      startDate: START_DATE,
      gameDate: START_DATE,
      customBackground: { ...WORLD_BACKGROUND },
      projection: JSON.parse(JSON.stringify(PROJECTION)),
      customRegions: true,
      customCities: true,
      simulationRules:
        "Pure test and tuning world on a 600 x 300 km freeform sheet: one island split into four land regions, one sea region, no economy, no starting war and fronts off. Land formations, echelons, manoeuvre classes, ship classes, hit points and payloads are the subject; nothing here is a campaign.",
      startingTimelineText:
        "January 2026. The Tiny Planet Test Range opens with one island, two coasts and two small powers. Redland holds the west, Blueland the east, and every ship class and land formation waits at idle for orders.",
    },
    types: JSON.parse(JSON.stringify(REGION_TYPES)),
    features,
    polities: POLITY_DOCS,
    colorOverrides: COLORS,
    groups: {},
    puppets: {},
    units: unitsDoc,
    flags: {},
    tags: {},
  };

  const seed = buildGameSeed(doc, regionsFC, COLORS, { playerCountry: SCENARIO.playerCountry });
  // Playable nations for the new-game country picker: the scenario's owners.
  // buildGameSeed does not emit ownerCodes itself, so a bundle built from code
  // would otherwise fall back to every stock country in the picker.
  seed.world.ownerCodes = [...new Set(Object.values(seed.world.regionOwnershipOverrides ?? {}))].sort();
  // Exact rules object as specified (mode "off"). Note: the engine's
  // normalizeWorldRules (src/engine/economy/schema.js) spells the inactive mode
  // "narrative" and falls back to "constrained" for "off" on read; with the
  // economy feature off and no economyDefinition the ledger never runs.
  seed.world.worldRules = JSON.parse(JSON.stringify(WORLD_RULES));
  // Every unit also records the region it stands on. normalizeUnitEntry already
  // preserves regionId; buildUnitsForGame does not forward it, so fold it in here
  // (idempotent if a later export starts emitting it).
  seed.world.units = seed.world.units.map((unit) => ({ ...unit, regionId: UNIT_BY_ID[unit.id]?.regionId ?? unit.regionId }));
  // Stage 2 supply registry: the four cities as key settlements (one per
  // region, in REGION_DEFS order) and the Tiny Planet supply rules.
  seed.world.keySettlements = buildKeySettlements(CITY_DEFS, cityCoords, REGION_DEFS);
  seed.world.supplyRules = JSON.parse(JSON.stringify(SUPPLY_RULES));

  // ---- world contract assertions -------------------------------------------
  assert(sameJson(seed.world.projection, WORLD_PROJECTION), `world.projection ${JSON.stringify(seed.world.projection)} != ${JSON.stringify(WORLD_PROJECTION)}`);
  assert(sameJson(seed.world.background, WORLD_BACKGROUND), `world.background ${JSON.stringify(seed.world.background)} != plain`);
  assert(seed.world.customRegions === true && seed.world.customCities === true, "world.customRegions and world.customCities must both be true");
  assert(sameJson(seed.world.ownerCodes, ["Blueland", "Redland"]), `world.ownerCodes ${JSON.stringify(seed.world.ownerCodes)}`);
  assert(sameJson(seed.world.regionOwnershipOverrides, { "RED-W": "Redland", "RED-E": "Redland", "BLU-W": "Blueland", "BLU-E": "Blueland" }), `regionOwnershipOverrides ${JSON.stringify(seed.world.regionOwnershipOverrides)}`);
  assert(sameJson(seed.world.worldRules, { schemaVersion: 1, economy: { mode: "off", plan: "engine-only" } }), `world.worldRules ${JSON.stringify(seed.world.worldRules)}`);
  assert(seed.world.economyDefinition === null && !Object.hasOwn(seed.world, "economy"), "test range world must carry no economy definition or runtime economy state");
  const keyRowsBuilt = flattenKeySettlements(seed.world);
  assert(keyRowsBuilt.length === 4, `expected 4 key settlements, got ${keyRowsBuilt.length}`);
  assert(keySignature(keyRowsBuilt) === expectedKeySignature, `key settlements differ from the contract table: ${keySignature(keyRowsBuilt)}`);
  for (const city of CITY_DEFS) {
    const key = keyRowsBuilt.find((row) => row.id === `key-${city.id}`);
    assert(key, `missing key settlement for ${city.id}`);
    assert(key.ownerCode === REGION_DEFS.find((region) => region.id === city.regionId)?.owner, `key ${key.id} owner ${key.ownerCode} does not match its region owner`);
    assert(key.lng === cityCoords[city.name][0] && key.lat === cityCoords[city.name][1], `key ${key.id} coordinates do not match its city feature`);
  }
  assert(sameJson(seed.world.supplyRules, SUPPLY_RULES), `world.supplyRules ${JSON.stringify(seed.world.supplyRules)} != ${JSON.stringify(SUPPLY_RULES)}`);
  const builtSupply = supplyReportFor(seed.world);
  for (const polity of POLITY_ORDER) {
    const expected = EXPECTED_SUPPLY[polity];
    const actual = builtSupply.polities[polity];
    for (const field of ["cityCount", "cityYield", "facilityCount", "facilityYield", "dailyYield", "upkeep", "manpower", "stock", "cap"]) {
      assert(actual[field] === expected[field], `supply ${polity}.${field} = ${actual[field]} != expected ${expected[field]}`);
    }
  }
  assert(seed.world.markers.length === 2, `expected 2 port markers, got ${seed.world.markers.length}`);
  assert(seed.cities.features.length === 4, `expected 4 cities, got ${seed.cities.features.length}`);
  assert(seed.world.units.length === 40, `expected 40 units, got ${seed.world.units.length}`);
  assert(sameJson(seed.colors, COLORS), `colors ${JSON.stringify(seed.colors)}`);

  // ---- optional unit fields must survive buildUnitsForGame ------------------
  const fieldErrors = [];
  for (const def of UNIT_DEFS) {
    const unit = seed.world.units.find((entry) => entry.id === def.id);
    if (!unit) { fieldErrors.push(`${def.id}: missing from seed`); continue; }
    if (def.type === "naval") {
      const expected = EXPECTED_SHIPS[def.id];
      if (unit.type !== "naval") fieldErrors.push(`${def.id}: type ${unit.type}`);
      if (unit.maneuverClass !== "naval") fieldErrors.push(`${def.id}: maneuverClass ${unit.maneuverClass}`);
      if (unit.echelon !== undefined) fieldErrors.push(`${def.id}: ship should not carry echelon (${unit.echelon})`);
      if (unit.shipClass !== expected[1]) fieldErrors.push(`${def.id}: shipClass ${unit.shipClass}`);
      if (unit.hitPoints !== expected[2] || unit.maxHitPoints !== expected[2]) fieldErrors.push(`${def.id}: hitPoints ${unit.hitPoints}/${unit.maxHitPoints} != ${expected[2]}`);
      if (!sameJson(payloadTuple(unit.payload), expected[3])) fieldErrors.push(`${def.id}: payload ${JSON.stringify(unit.payload)}`);
    } else {
      const expected = EXPECTED_LAND[def.id];
      if (unit.type !== expected[1]) fieldErrors.push(`${def.id}: type ${unit.type}`);
      if (unit.echelon !== expected[2]) fieldErrors.push(`${def.id}: echelon ${unit.echelon}`);
      if (unit.maneuverClass !== expected[3]) fieldErrors.push(`${def.id}: maneuverClass ${unit.maneuverClass}`);
      if (Object.hasOwn(unit, "shipClass") || Object.hasOwn(unit, "hitPoints") || Object.hasOwn(unit, "payload")) fieldErrors.push(`${def.id}: land unit unexpectedly carries naval fields`);
    }
    if (unit.regionId !== (def.regionId ?? "OCEAN")) fieldErrors.push(`${def.id}: regionId ${unit.regionId}`);
    if (unit.status !== "idle" || unit.strength !== 100) fieldErrors.push(`${def.id}: status/strength ${unit.status}/${unit.strength}`);
  }
  if (fieldErrors.length) {
    throw new Error(
      `optional unit fields did not survive buildGameSeed (src/Editor/exportPreset.js buildUnitsForGame):\n  - ${fieldErrors.join("\n  - ")}\n` +
      "naval-echelon's unit schema/export work (task-27) has not landed in this working tree yet; wait for it and re-run this script.",
    );
  }

  // ---- final map facts (regions + markers so ports are detected) -----------
  const facts = buildMapFacts({ regions: seed.regions, world: seed.world });
  assert(facts.fingerprint === preFacts.fingerprint, `map fingerprint changed between pre-build (${preFacts.fingerprint}) and seed (${facts.fingerprint})`);
  assertMapContract(facts, "seed MapFacts", { portRegions: ["BLU-W", "RED-W"] });

  // ---- cells and unit geometry ---------------------------------------------
  for (const city of CITY_DEFS) {
    const coord = cityCoords[city.name];
    assert(pointInRegion(seed.regions, city.regionId, coord[0], coord[1]), `city ${city.name} must be inside ${city.regionId}`);
  }
  for (const marker of MARKER_DEFS) {
    const coord = markerCoords[marker.id];
    assert(pointInRegion(seed.regions, marker.regionId, coord[0], coord[1]), `port marker ${marker.id} must be inside ${marker.regionId}`);
  }
  for (const unit of seed.world.units) {
    if (unit.type === "naval") {
      assert(unit.regionId === "OCEAN" && pointInRegion(seed.regions, "OCEAN", unit.lng, unit.lat), `ship ${unit.id} must be in OCEAN`);
      assert(!pointInAnyLand(seed.regions, unit.lng, unit.lat), `ship ${unit.id} must not be on land`);
    } else {
      assert(pointInRegion(seed.regions, unit.regionId, unit.lng, unit.lat), `land unit ${unit.id} must be inside ${unit.regionId}`);
    }
  }
  // All 46 placed points (2 ports + 4 cities + 40 units) are distinct and >= 1.5 km apart.
  const placedCoords = [
    ...seed.world.markers.map((marker) => ({ label: `marker:${marker.id}`, lng: marker.lng, lat: marker.lat })),
    ...seed.cities.features.map((feature) => ({ label: `city:${feature.properties.city}`, lng: Number(feature.geometry.coordinates[0]), lat: Number(feature.geometry.coordinates[1]) })),
    ...seed.world.units.map((unit) => ({ label: `unit:${unit.id}`, lng: unit.lng, lat: unit.lat })),
  ];
  assert(placedCoords.length === 46, `expected 46 placed features, got ${placedCoords.length}`);
  for (let i = 0; i < placedCoords.length; i += 1) {
    for (let j = i + 1; j < placedCoords.length; j += 1) {
      const km = kmBetween([placedCoords[i].lng, placedCoords[i].lat], [placedCoords[j].lng, placedCoords[j].lat]);
      assert(km >= MIN_SEPARATION_KM, `${placedCoords[i].label} and ${placedCoords[j].label} are only ${km.toFixed(2)} km apart`);
    }
  }

  // ---- scenario document pieces --------------------------------------------
  const bundleScenario = {
    accentColor: SCENARIO.accentColor,
    countryNameOverrides: { ...SCENARIO.countryNameOverrides },
    features: JSON.parse(JSON.stringify(FEATURES)),
    description: SCENARIO.description,
    eyebrow: SCENARIO.eyebrow,
    heroSubtitle: SCENARIO.heroSubtitle,
    heroTitle: SCENARIO.heroTitle,
    id: SCENARIO.id,
    name: SCENARIO.name,
    subtitle: SCENARIO.subtitle,
  };
  const nowIso = new Date().toISOString();
  const scenarioFile = { ...bundleScenario, createdAt: nowIso, updatedAt: nowIso };
  const gameFile = {
    country: SCENARIO.playerCountry,
    startDate: START_DATE,
    gameDate: START_DATE,
    difficulty: "standard",
    language: "English",
  };
  const data = {
    actions: [],
    advisor: [],
    chat: [],
    events: [],
    game: gameFile,
    prompts: {},
    world: seed.world,
  };
  const assets = {
    cover: { fileName: "cover-image.bin", mode: "default" },
    colors: { data: seed.colors, fileName: "colors.json", mode: "embedded" },
    flags: { fileName: "flags.json", mode: "default" },
    institutionLogos: { fileName: "institution-logos.json", mode: "default" },
    tags: { fileName: "tags.json", mode: "default" },
    stats: { fileName: "stats.json", mode: "default" },
    countries: { fileName: "countries.pmtiles", mode: "default" },
    regions: { fileName: "regions.pmtiles", mode: "default" },
    regionsGeojson: { contentType: "application/json", data: seed.regions, fileName: "regions.geojson", mode: "embedded" },
    citiesGeojson: { contentType: "application/json", data: seed.cities, fileName: "cities.geojson", mode: "embedded" },
    backgroundData: { fileName: "background.json", mode: "default" },
    ownBasemapsData: { fileName: "own-basemaps.json", mode: "default" },
  };
  const bundle = {
    assets,
    data,
    exportedAt: nowIso,
    mode: "full",
    scenario: bundleScenario,
    schema: "open-historia-scenario-bundle/2",
    version: 2,
  };

  return { bundle, seed, regionsFC, facts, preFacts, scenarioFile, gameFile, citiesFC: seed.cities, colors: seed.colors, doc };
};

const writeBuild = (built) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const sourceDir = path.join(OUT_DIR, "source");
  fs.mkdirSync(sourceDir, { recursive: true });
  fs.writeFileSync(BUNDLE_PATH, `${JSON.stringify(built.bundle, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(sourceDir, "scenario.json"), `${JSON.stringify(built.scenarioFile, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(sourceDir, "game.json"), `${JSON.stringify(built.gameFile, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(sourceDir, "colors.json"), `${JSON.stringify(built.colors, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(sourceDir, "regions.geojson"), `${JSON.stringify(built.seed.regions)}\n`, "utf8");
  fs.writeFileSync(path.join(sourceDir, "cities.geojson"), `${JSON.stringify(built.citiesFC)}\n`, "utf8");
  fs.writeFileSync(path.join(sourceDir, "world.json"), `${JSON.stringify(built.seed.world)}\n`, "utf8");
  return { bundlePath: BUNDLE_PATH, bundleBytes: fs.statSync(BUNDLE_PATH).size, sourceDir };
};

// ---------------------------------------------------------------------------
// Verification (isolated data dir + server :3031)
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const prepareIsolatedDataDir = () => {
  if (fs.existsSync(DATA_DIR)) fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const baseData = path.join(REPO, "server", "data");
  const skip = new Set(["ai-secrets.json", "logs", "agent", "games", "game-manifest.json"]);
  for (const entry of fs.readdirSync(baseData)) {
    if (skip.has(entry)) continue;
    if (/^ai-secrets/i.test(entry)) continue;
    fs.cpSync(path.join(baseData, entry), path.join(DATA_DIR, entry), { recursive: true });
  }
  return { dataDir: DATA_DIR, copiedFrom: baseData, skipped: [...skip] };
};

const startServer = async () => {
  const log = [];
  const child = spawn(process.execPath, ["server/server.js"], {
    cwd: REPO,
    env: { ...process.env, PORT: String(PORT), OH_DATA_DIR: DATA_DIR, OH_HOST: "127.0.0.1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const push = (chunk) => {
    const text = String(chunk);
    log.push(text);
    if (log.length > 200) log.splice(0, log.length - 200);
  };
  child.stdout.on("data", push);
  child.stderr.on("data", push);
  const deadline = Date.now() + 30000;
  let ready = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try {
      const response = await fetch(`${BASE}/api/scenarios`, { signal: AbortSignal.timeout(1500) });
      if (response.ok) { ready = true; break; }
    } catch { /* not listening yet */ }
    await sleep(250);
  }
  if (!ready) {
    try { child.kill(); } catch { /* ignore */ }
    throw new Error(`isolated server did not start on :${PORT}\n${log.join("").slice(-2000)}`);
  }
  return { child, log };
};

const stopServer = async (server) => {
  if (!server) return;
  try { server.child.kill(); } catch { /* ignore */ }
  await sleep(700);
  if (server.child.exitCode === null) {
    try { server.child.kill("SIGKILL"); } catch { /* ignore */ }
    await sleep(400);
  }
};

const removeIsolatedDataDir = async () => {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      if (fs.existsSync(DATA_DIR)) fs.rmSync(DATA_DIR, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
    } catch { /* a handle may still be closing; retry */ }
    if (!fs.existsSync(DATA_DIR)) return true;
    await sleep(300);
  }
  return !fs.existsSync(DATA_DIR);
};

const api = async (method, route, body = undefined) => {
  const response = await fetch(`${BASE}${route}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: response.status, ok: response.ok, json, text };
};

const trimUnit = (unit) => ({
  id: unit.id,
  name: unit.name,
  type: unit.type,
  ownerCode: unit.ownerCode,
  regionId: unit.regionId ?? null,
  lng: unit.lng,
  lat: unit.lat,
  strength: unit.strength,
  status: unit.status,
  source: unit.source ?? null,
  composition: unit.composition ?? "",
  note: unit.note ?? "",
  hasCommittedTo: Boolean(unit.committedTo),
  echelon: unit.echelon ?? null,
  maneuverClass: unit.maneuverClass ?? null,
  shipClass: unit.shipClass ?? null,
  hitPoints: unit.hitPoints ?? null,
  maxHitPoints: unit.maxHitPoints ?? null,
  payload: unit.payload ?? null,
  hasPayload: Object.hasOwn(unit, "payload"),
});

const verifyIsolated = async (built) => {
  const { buildMapFacts } = await load("src/engine/map/mapFacts.js");
  const { normalizeWorldState } = await load("src/runtime/gameState.js");
  const { mapMeasureOf, mapKm } = await load("server/mapDistance.js");

  const bundleBytes = fs.statSync(BUNDLE_PATH).size;
  const bundle = VERIFY_ONLY ? JSON.parse(fs.readFileSync(BUNDLE_PATH, "utf8")) : built.bundle;
  const regionsForVerify = bundle.assets.regionsGeojson.data;
  const citiesForVerify = bundle.assets.citiesGeojson.data;
  const worldForVerify = bundle.data.world;
  const bundleSupply = supplyReportFor(worldForVerify);
  const buildFacts = buildMapFacts({ regions: regionsForVerify, world: worldForVerify });
  const measure = mapMeasureOf(bundle.data.world.projection);

  // Recompute placement from the bundle (works for --verify-only too).
  const placedCoords = [
    ...(worldForVerify.markers ?? []).map((marker) => ({ label: `marker:${marker.id}`, lng: Number(marker.lng), lat: Number(marker.lat) })),
    ...(citiesForVerify.features ?? []).map((feature) => ({ label: `city:${feature.properties.city}`, lng: Number(feature.geometry.coordinates[0]), lat: Number(feature.geometry.coordinates[1]) })),
    ...(worldForVerify.units ?? []).map((unit) => ({ label: `unit:${unit.id}`, lng: Number(unit.lng), lat: Number(unit.lat) })),
  ];
  let minSeparationKm = Infinity;
  let minPair = null;
  let duplicateCoords = 0;
  let maxGameMeasureDelta = 0;
  for (let i = 0; i < placedCoords.length; i += 1) {
    for (let j = i + 1; j < placedCoords.length; j += 1) {
      const km = kmBetween([placedCoords[i].lng, placedCoords[i].lat], [placedCoords[j].lng, placedCoords[j].lat]);
      const gameKm = mapKm(measure, placedCoords[i].lng, placedCoords[i].lat, placedCoords[j].lng, placedCoords[j].lat);
      maxGameMeasureDelta = Math.max(maxGameMeasureDelta, Math.abs(km - gameKm));
      if (km < minSeparationKm) { minSeparationKm = km; minPair = [placedCoords[i].label, placedCoords[j].label]; }
      if (km === 0) duplicateCoords += 1;
    }
  }

  const bundleUnits = (worldForVerify.units ?? []).map(trimUnit);
  const verification = {
    schema: "open-megalomania-tiny-planet-test-range-verification/1",
    generatedAt: new Date().toISOString(),
    scenario: {
      id: SCENARIO.id,
      name: bundle.scenario.name,
      subtitle: bundle.scenario.subtitle,
      eyebrow: bundle.scenario.eyebrow,
      heroTitle: bundle.scenario.heroTitle,
      heroSubtitle: bundle.scenario.heroSubtitle,
      description: bundle.scenario.description,
      accentColor: bundle.scenario.accentColor,
      features: bundle.scenario.features,
      worldRules: bundle.data.world.worldRules,
      ownerCodes: bundle.data.world.ownerCodes ?? null,
      playerCountry: bundle.data.game.country,
      startDate: bundle.data.game.startDate,
      gameDate: bundle.data.game.gameDate,
      difficulty: bundle.data.game.difficulty,
      language: bundle.data.game.language,
    },
    bundle: {
      path: BUNDLE_PATH,
      bytes: bundleBytes,
      schema: bundle.schema,
      version: bundle.version,
      mode: bundle.mode,
      sourceFiles: ["scenario.json", "game.json", "world.json", "regions.geojson", "cities.geojson", "colors.json"],
      polityOverrides: bundle.data.world.polityOverrides ?? {},
      regionOwnershipOverrides: bundle.data.world.regionOwnershipOverrides ?? {},
      assets: Object.fromEntries(Object.entries(bundle.assets).map(([key, value]) => [key, {
        mode: value.mode,
        fileName: value.fileName,
        ...(value.mode === "embedded" && key !== "cover" ? { dataKind: Array.isArray(value.data?.features) ? "FeatureCollection" : typeof value.data } : {}),
      }])),
    },
    geography: {
      method: "One irregular lens-shaped island (x -23..23, y ~-2.9..2.9, 123-point ring sampled from top/bottom coast functions and rounded to 6 decimals), centred on the origin. Land regions are polygon-clipping intersections of the island with vertical slabs at x = -11.5, 0 and 11.5; OCEAN is the world rectangle (-30,-15)-(30,15) minus the island (hole).",
      worldRect: WORLD_RECT,
      island: { west: ISLAND.west, east: ISLAND.east, midX: ISLAND.midX, midY: ISLAND.midY, halfLength: ISLAND.halfLength, halfHeight: ISLAND.halfHeight },
      regionCuts: REGION_CUTS,
      landRegions: REGION_DEFS.map((region) => ({ id: region.id, name: region.name, owner: region.owner, xRange: [region.id === "RED-W" ? ISLAND.west : region.x0, region.id === "BLU-E" ? ISLAND.east : region.x1] })),
      oceanRegion: { id: OCEAN_DEF.id, name: OCEAN_DEF.name, owner: OCEAN_DEF.owner, kind: "world rectangle minus island (hole)" },
    },
    map: {
      regions: buildFacts.stats.regionCount,
      landRegions: buildFacts.stats.landCount,
      seaRegions: buildFacts.stats.waterCount,
      coastalLandRegions: buildFacts.stats.coastalLandCount,
      landAdjacencyPairs: buildFacts.stats.landAdjacencyPairs,
      fingerprint: buildFacts.fingerprint,
      projection: buildFacts.projection,
      measure: { type: buildFacts.measure.type, flat: buildFacts.measure.flat, scaleKmPerDegree: buildFacts.measure.scale, worldWidthKm: (WORLD_RECT.east - WORLD_RECT.west) * buildFacts.measure.scale, worldHeightKm: (WORLD_RECT.north - WORLD_RECT.south) * buildFacts.measure.scale },
      regionIds: buildFacts.regionIds,
      regionNames: Object.fromEntries(buildFacts.regionIds.map((id) => [id, buildFacts.regions[id].name])),
      regionOwners: Object.fromEntries(buildFacts.regionIds.map((id) => [id, buildFacts.regions[id].owner])),
      regionTypes: Object.fromEntries(buildFacts.regionIds.map((id) => [id, buildFacts.regions[id].typeId])),
      areasKm2: Object.fromEntries(buildFacts.regionIds.map((id) => [id, buildFacts.regions[id].areaKm2])),
      totalLandAreaKm2: Number(REGION_DEFS.reduce((sum, region) => sum + buildFacts.regions[region.id].areaKm2, 0).toFixed(3)),
      oceanAreaKm2: buildFacts.regions.OCEAN.areaKm2,
      worldRectAreaKm2: Number(WORLD_RECT_AREA_KM2.toFixed(3)),
      areaSumKm2: Number(buildFacts.regionIds.reduce((sum, id) => sum + buildFacts.regions[id].areaKm2, 0).toFixed(3)),
      adjacency: Object.fromEntries(buildFacts.regionIds.map((id) => [id, buildFacts.regions[id].neighbours])),
      seaNeighbours: Object.fromEntries(buildFacts.regionIds.map((id) => [id, buildFacts.regions[id].seaNeighbours])),
      coastalRegions: buildFacts.regionIds.filter((id) => buildFacts.regions[id].coastal),
      portRegions: buildFacts.regionIds.filter((id) => buildFacts.regions[id].hasPort),
      crossCountryLandBorders: [...new Set(buildFacts.regionIds.flatMap((id) => buildFacts.regions[id].neighbours
        .filter((other) => buildFacts.regions[other].owner !== buildFacts.regions[id].owner)
        .map((other) => [id, other].sort().join("|"))))].sort(),
      gid0AllEmpty: regionsForVerify.features.every((feature) => (feature.properties.gid0 ?? "") === ""),
      countries: Object.fromEntries(POLITY_ORDER.map((name) => [name, {
        regions: buildFacts.regionIds.filter((id) => buildFacts.regions[id].owner === name),
        areaKm2: Number(buildFacts.regionIds.filter((id) => buildFacts.regions[id].owner === name).reduce((sum, id) => sum + buildFacts.regions[id].areaKm2, 0).toFixed(3)),
      }])),
      polityColors: Object.fromEntries(POLITY_ORDER.map((name) => [name, bundle.assets.colors.data?.[name] ?? null])),
      polityColorHex: Object.fromEntries(POLITY_ORDER.map((name) => [name, bundle.data.world.polityOverrides?.[name]?.color ?? ""])),
      placement: {
        placedFeatures: placedCoords.length,
        markers: (worldForVerify.markers ?? []).length,
        cities: (citiesForVerify.features ?? []).length,
        units: (worldForVerify.units ?? []).length,
        duplicateCoordinates: duplicateCoords,
        minSeparationKm: Number(minSeparationKm.toFixed(3)),
        minSeparationPair: minPair,
        maxGameMeasureDeltaKm: Number(maxGameMeasureDelta.toFixed(6)),
      },
    },
    markers: {
      total: (worldForVerify.markers ?? []).length,
      ports: (worldForVerify.markers ?? []).filter((marker) => marker.kind === "port").length,
      details: (worldForVerify.markers ?? []).map((marker) => ({
        id: marker.id, name: marker.name, kind: marker.kind, regionId: marker.regionId, ownerCode: marker.ownerCode, lng: marker.lng, lat: marker.lat, note: marker.note, status: marker.status,
        inRegion: pointInRegion(regionsForVerify, marker.regionId, marker.lng, marker.lat),
        distanceToRegionBoundaryKm: Number(distanceToRegionKm(regionsForVerify, marker.regionId, marker.lng, marker.lat).toFixed(2)),
      })),
    },
    cities: {
      total: (citiesForVerify.features ?? []).length,
      names: (citiesForVerify.features ?? []).map((feature) => feature.properties.city),
      capitals: (citiesForVerify.features ?? []).filter((feature) => feature.properties.capital === "primary").map((feature) => feature.properties.city),
      details: (citiesForVerify.features ?? []).map((feature) => {
        const lng = Number(feature.geometry.coordinates[0]);
        const lat = Number(feature.geometry.coordinates[1]);
        return {
          city: feature.properties.city, country: feature.properties.country ?? "", capital: feature.properties.capital === "primary",
          tier: feature.properties.tier, population: feature.properties.population, symbol: feature.properties.symbol ?? "",
          lng, lat, regionId: regionOfPoint(regionsForVerify, lng, lat),
        };
      }),
    },
    units: {
      total: bundleUnits.length,
      land: bundleUnits.filter((unit) => unit.type !== "naval").length,
      naval: bundleUnits.filter((unit) => unit.type === "naval").length,
      byOwner: Object.fromEntries(POLITY_ORDER.map((name) => [name, {
        land: bundleUnits.filter((unit) => unit.ownerCode === name && unit.type !== "naval").length,
        naval: bundleUnits.filter((unit) => unit.ownerCode === name && unit.type === "naval").length,
      }])),
      ids: bundleUnits.map((unit) => unit.id),
      names: bundleUnits.map((unit) => unit.name),
      uniqueIds: new Set(bundleUnits.map((unit) => unit.id)).size === bundleUnits.length,
      uniqueNames: new Set(bundleUnits.map((unit) => unit.name)).size === bundleUnits.length,
      authored: bundleUnits,
    },
    supply: {
      expected: EXPECTED_SUPPLY,
      expectedKeys: EXPECTED_KEYS,
      rules: worldForVerify.supplyRules ?? null,
      keySettlements: worldForVerify.keySettlements ?? null,
      keys: flattenKeySettlements(worldForVerify),
      bundle: bundleSupply,
      served: null,
      normalized: null,
    },
    isolated: {},
    checks: [],
    passed: false,
    limitations: [
      "Verification is API-level plus the client's own normalizeWorldState/MapFacts on the served data; no headless-browser/UI probe was run. The scenario is centred on (0,0) for the default camera (longitude 0, latitude 0, zoom 3.5): the 60 x 30 unit range (600 x 300 km nominal) spans x -30..30 and y -15..15, so the island (x -23..23, y ~-2.9..2.9), the border at x = 0 and the inshore ships sit in the opening view, and zooming out one step shows the whole range. The flat-sheet measure stretches y by latToY, so the measured world height is ~303.5 km, the island measures ~460 x 57 km and ~18,760 km², and the world rectangle ~182,092 km².",
      "The build is done against src/Editor/exportPreset.js buildUnitsForGame and src/runtime/gameState.js normalizeUnitEntry as extended by naval-echelon (task-27). If those changes are reverted, the build fails explicitly and the bundle's optional unit fields would be dropped by the server read path.",
      "The isolated server and its temp data dir (analysis/test-range-verify-data under the workspace root, port 3031) are stopped and removed by this script; port 3022 and analysis/emutopia-data are never touched.",
      "No live server, live save or scenario outside scenarios/tiny-planet-test-range is modified. Importing into a live server is a separate manual step: POST the bundle JSON to /api/scenarios/import, or use the library's Import Scenario control.",
      "world.worldRules carries economy mode 'off' exactly as specified. The engine's normalizeWorldRules (src/engine/economy/schema.js) knows the inactive mode as 'narrative' and coerces an unknown 'off' to its default 'constrained' on read; because the scenario also ships no economyDefinition and no runtime economy state, the ledger still never runs. The raw served world keeps mode 'off'.",
      "Stage 2 supply registry: all 4 cities are key settlements (one per region, key-<cityId>, ownerCode from the region owner, administrative flag on Redport and Bluehaven), and world.supplyRules is { version: 1, flatCityYield: 120, startingStockOverrides: { Redland: 720, Blueland: 720 }, startingManpowerOverrides: { Redland: 8500, Blueland: 7500 } }. Yields (240 each: 2 cities x 120, no facilities because the scenario has no economyDefinition), upkeep (240 each: 10 x echelon weight x class upkeep for the 16 land formations; 24 ships at 0), manpower (8,500 / 7,500 from population/100) and starting stock (720 override, also 3 x 240) are recomputed independently by the build script and checked against the contract figures in verification.json under supply; the served game world and the client's normalizeWorldState are checked to carry the same registry.",
    ],
  };

  // ---- isolated server: import bundle, create game, read runtime -------------
  const dataPrep = prepareIsolatedDataDir();
  verification.isolated = { dataDir: DATA_DIR, port: PORT, copiedFrom: dataPrep.copiedFrom, skipped: dataPrep.skipped };
  const server = await startServer();
  try {
    const importResponse = await api("POST", "/api/scenarios/import", bundle);
    if (!importResponse.ok) throw new Error(`scenario import failed (${importResponse.status}): ${importResponse.text.slice(0, 800)}`);
    const importedScenario = importResponse.json.scenario;
    const scenarioId = importedScenario.id;
    verification.isolated.import = {
      httpStatus: importResponse.status,
      scenarioId,
      name: importedScenario.name,
      subtitle: importedScenario.subtitle,
      eyebrow: importedScenario.eyebrow,
      heroTitle: importedScenario.heroTitle,
      heroSubtitle: importedScenario.heroSubtitle,
      accentColor: importedScenario.accentColor,
      features: importedScenario.features,
      assetStatus: importResponse.json.assetStatus,
    };

    const listResponse = await api("GET", "/api/scenarios");
    const listed = (listResponse.json?.scenarios ?? []).find((entry) => entry.id === scenarioId);
    verification.isolated.library = {
      httpStatus: listResponse.status,
      listed: Boolean(listed),
      listedName: listed?.name ?? "",
      listedFeatures: listed?.features ?? null,
      listedFrontsFeature: listed?.features?.fronts ?? null,
      listedEconomyFeature: listed?.features?.economy ?? null,
    };

    const createResponse = await api("POST", "/api/games", {
      id: "tiny-planet-session",
      scenarioId,
      name: "Tiny Planet Test Range Session",
      setActive: true,
    });
    if (!createResponse.ok) throw new Error(`game create failed (${createResponse.status}): ${createResponse.text.slice(0, 800)}`);
    const gameId = createResponse.json.game.id;
    const gamesListResponse = await api("GET", "/api/games");
    verification.isolated.game = {
      httpStatus: createResponse.status,
      gameId,
      scenarioId: createResponse.json.game.scenarioId,
      name: createResponse.json.game.name,
      features: createResponse.json.game.features ?? {},
      active: gamesListResponse.json?.activeGameId === gameId,
      activeGameId: gamesListResponse.json?.activeGameId ?? "",
    };

    const gameResponse = await api("GET", `/api/games/${gameId}`);
    if (!gameResponse.ok) throw new Error(`GET game failed (${gameResponse.status})`);
    const gameData = gameResponse.json.data;
    const gameWorld = gameData.world;
    const gameFile = gameData.game;

    const servedRegionsResponse = await api("GET", `/api/scenarios/${scenarioId}/assets/regionsGeojson`);
    const servedCitiesResponse = await api("GET", `/api/scenarios/${scenarioId}/assets/citiesGeojson`);
    const servedColorsResponse = await api("GET", `/api/scenarios/${scenarioId}/assets/colors`);
    const servedRegions = servedRegionsResponse.json;
    const servedCities = servedCitiesResponse.json;
    const servedColors = servedColorsResponse.json;
    const servedFacts = buildMapFacts({ regions: servedRegions, world: gameWorld });
    const normalizedWorld = normalizeWorldState(gameWorld);
    verification.supply.served = {
      keySettlements: gameWorld.keySettlements ?? null,
      supplyRules: gameWorld.supplyRules ?? null,
      report: supplyReportFor(gameWorld),
    };
    verification.supply.normalized = {
      keySettlements: normalizedWorld.keySettlements ?? null,
      supplyRules: normalizedWorld.supplyRules ?? null,
      report: supplyReportFor(normalizedWorld),
    };

    const regionSummary = (facts) => Object.fromEntries(facts.regionIds.map((id) => [id, {
      name: facts.regions[id].name, owner: facts.regions[id].owner, typeId: facts.regions[id].typeId, isWater: facts.regions[id].isWater,
      coastal: facts.regions[id].coastal, areaKm2: facts.regions[id].areaKm2, neighbours: facts.regions[id].neighbours,
      seaNeighbours: facts.regions[id].seaNeighbours, hasPort: facts.regions[id].hasPort,
    }]));

    verification.isolated.runtime = {
      gameGetStatus: gameResponse.status,
      gameFile,
      worldRules: gameWorld.worldRules,
      projection: gameWorld.projection,
      background: gameWorld.background,
      customRegions: gameWorld.customRegions,
      customCities: gameWorld.customCities,
      ownerCodes: gameWorld.ownerCodes ?? null,
      hasEconomyDefinition: Boolean(gameWorld.economyDefinition),
      runtimeEconomyPresent: Object.hasOwn(gameWorld, "economy"),
      regionsServed: Array.isArray(servedRegions?.features) ? servedRegions.features.length : 0,
      citiesServed: Array.isArray(servedCities?.features) ? servedCities.features.length : 0,
      colorsServed: servedColors,
      markersServed: (gameWorld.markers ?? []).map((marker) => ({
        id: marker.id, name: marker.name, kind: marker.kind, regionId: marker.regionId ?? null, ownerCode: marker.ownerCode ?? null,
        lng: marker.lng, lat: marker.lat, note: marker.note ?? "", status: marker.status ?? null,
      })),
      servedUnits: (gameWorld.units ?? []).map(trimUnit),
      normalizedUnits: (normalizedWorld.units ?? []).map(trimUnit),
      normalizedWorld: {
        wars: (normalizedWorld.wars ?? []).length,
        battlefields: (normalizedWorld.battlefields ?? []).length,
        markers: (normalizedWorld.markers ?? []).length,
        units: (normalizedWorld.units ?? []).length,
        pendingUnitOrders: (normalizedWorld.pendingUnitOrders ?? []).length,
        projection: normalizedWorld.projection ?? null,
        worldRules: normalizedWorld.worldRules ?? null,
      },
      raw: {
        wars: gameWorld.wars ?? null,
        battlefields: gameWorld.battlefields ?? null,
        pendingUnitOrders: Array.isArray(gameWorld.pendingUnitOrders) ? gameWorld.pendingUnitOrders.length : 0,
        scenarioFronts: gameWorld.scenarioFronts ?? null,
      },
      recomputedFingerprint: servedFacts.fingerprint,
      fingerprintMatches: servedFacts.fingerprint === buildFacts.fingerprint,
      servedMapMatchesBundle: servedFacts.fingerprint === buildFacts.fingerprint && sameJson(regionSummary(servedFacts), regionSummary(buildFacts)),
      servedMap: {
        regions: servedFacts.stats.regionCount,
        landRegions: servedFacts.stats.landCount,
        seaRegions: servedFacts.stats.waterCount,
        landAdjacencyPairs: servedFacts.stats.landAdjacencyPairs,
        adjacency: Object.fromEntries(servedFacts.regionIds.map((id) => [id, servedFacts.regions[id].neighbours])),
        seaNeighbours: Object.fromEntries(servedFacts.regionIds.map((id) => [id, servedFacts.regions[id].seaNeighbours])),
        areasKm2: Object.fromEntries(servedFacts.regionIds.map((id) => [id, servedFacts.regions[id].areaKm2])),
      },
    };

    verification.checks = runChecks(verification, buildFacts, servedFacts, servedRegions, servedCities, servedColors);

    // ---- Stage 3: captures, region control and supply (offline, pure modules) --
    try {
      const stage3 = await stage3Checks(gameWorld);
      verification.stage3 = stage3.report;
      verification.checks.push(...stage3.checks);
    } catch (error) {
      verification.stage3 = { error: String(error?.message || error) };
      verification.checks.push({
        name: "Stage 3: capture, region-control and supply checks ran on the served Tiny Planet world",
        pass: false,
        detail: String(error?.stack || error).slice(0, 1200),
      });
    }
    // ---- Stage 4: AI command, self-acting nations and engine-first skips -----
    try {
      const stage4 = await stage4Checks(gameWorld);
      verification.stage4 = stage4.report;
      verification.checks.push(...stage4.checks);
    } catch (error) {
      verification.stage4 = { error: String(error?.message || error) };
      verification.checks.push({
        name: "Stage 4: forecast/staff, AI wars and calls-to-arms, Actions plan execution, spawn restriction and save round-trip checks ran on the served Tiny Planet world",
        pass: false,
        detail: String(error?.stack || error).slice(0, 1200),
      });
    }
  } finally {
    await stopServer(server);
    const removed = await removeIsolatedDataDir();
    verification.isolated.serverStopped = true;
    verification.isolated.dataDirRemoved = removed;
    verification.isolated.cleanup = { serverStopped: true, dataDirRemoved: removed, dataDir: DATA_DIR };
  }

  verification.checks.push({
    name: "isolated verification used only port 3031 and the workspace temp data dir analysis/test-range-verify-data, then stopped the server and removed the temp dir (port 3022 and analysis/emutopia-data untouched)",
    pass: verification.isolated.serverStopped === true && verification.isolated.dataDirRemoved === true && verification.isolated.port === 3031 && verification.isolated.dataDir === DATA_DIR,
    detail: JSON.stringify({ port: verification.isolated.port, dataDir: verification.isolated.dataDir, serverStopped: verification.isolated.serverStopped, dataDirRemoved: verification.isolated.dataDirRemoved }),
  });
  verification.passed = verification.checks.every((check) => check.pass);
  return verification;
};

// ---------------------------------------------------------------------------
// Stage 3 checks (captures, key settlements, region control, supply): offline
// pure-module checks on a clone of the served Tiny Planet world. Capturing a
// key flips its controller and region control without changing sovereignty;
// supply yields and manpower follow; a port capture is an enclave; recapture
// restores the baseline. The real-UI capture flow is exercised separately by
// analysis/stage3-capture-ui-shot.mjs against the built app.
// ---------------------------------------------------------------------------
const stage3Checks = async (servedWorld) => {
  const { applyCaptureControl, regionControlMap, capturableSites, keySettlementList } = await load("src/runtime/regionControl.js");
  const { controlledSources, advanceSupply, ensureSupplyState } = await load("src/runtime/supply.js");
  const { reconcileControlRights } = await load("src/engine/economy/controlRights.js");
  const { normalizeWorldState } = await load("src/runtime/gameState.js");
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const checks = [];
  const add = (name, pass, detail = "") => checks.push({ name, pass: Boolean(pass), ...(detail ? { detail: String(detail) } : {}) });
  const report = {};
  const POLITIES = ["Redland", "Blueland"];
  const sourceRow = (world, polity) => {
    const sources = controlledSources(world, polity);
    return {
      cities: sources.cities.map((city) => city.id), cityCount: sources.cities.length, cityYield: sources.cityYield,
      facilityCount: sources.facilities.length, facilityYield: sources.facilityYield, dailyYield: sources.dailyYield,
      manpower: sources.manpowerContribution,
    };
  };
  const regionRow = (world, regionId) => {
    const entry = regionControlMap(world)[regionId];
    return entry ? { controller: entry.controller, administeringPolity: entry.administeringPolity, contested: entry.contested, holders: entry.holders, keyHolders: entry.keyHolders, sovereignty: entry.sovereignty } : null;
  };
  const supplyRow = (world, polity) => {
    const state = world.supply?.[polity];
    return state ? { stock: state.stock, cap: state.cap, dailyYield: state.dailyYield, dailyUpkeep: state.dailyUpkeep, manpowerPool: state.manpowerPool, manpowerBase: state.manpowerBase, shortfall: state.shortfall } : null;
  };
  const keyRow = (world, id) => {
    const key = keySettlementList(world).find((entry) => entry.id === id);
    return key ? { controller: key.controller, ownerCode: key.ownerCode, controllerSince: key.controllerSince, capturedBy: key.capturedBy } : null;
  };

  // --- 1. Initial control: 4 regions, 4 keys, 2 non-key ports -----------------
  const control0 = regionControlMap(servedWorld);
  const keys0 = keySettlementList(servedWorld);
  const sites0 = capturableSites(servedWorld);
  const regionIds0 = Object.keys(control0).sort();
  const owners = { "RED-W": "Redland", "RED-E": "Redland", "BLU-W": "Blueland", "BLU-E": "Blueland" };
  const initialRegionsOk = regionIds0.join(",") === "BLU-E,BLU-W,RED-E,RED-W" && regionIds0.every((id) => {
    const entry = control0[id];
    return entry.contested === false && entry.controller === owners[id] && entry.sovereignty === owners[id]
      && entry.administeringPolity === owners[id] && entry.holders.length === 1 && entry.holders[0] === owners[id];
  });
  const initialKeysOk = keys0.length === 4 && same(keys0.map((key) => [key.id, key.controller, key.ownerCode]), [
    ["key-redport", "Redland", "Redland"], ["key-redford", "Redland", "Redland"],
    ["key-bluehaven", "Blueland", "Blueland"], ["key-bluestone", "Blueland", "Blueland"],
  ]) && keys0.every((key) => key.capturedBy === "" && key.controllerSince === "");
  const initialSitesOk = sites0.length === 6 && sites0.filter((site) => site.targetKind === "key").length === 4
    && sites0.filter((site) => site.siteKind === "port").length === 2 && sites0.filter((site) => site.siteKind === "economy").length === 0
    && sites0.filter((site) => site.targetKind === "site").map((site) => site.targetId).sort().join(",") === "bluehaven-harbour,redport-harbour"
    && sites0.every((site) => site.controller === site.ownerCode);
  report.initial = {
    regions: Object.fromEntries(regionIds0.map((id) => [id, { controller: control0[id].controller, sovereignty: control0[id].sovereignty, contested: control0[id].contested }])),
    keys: keys0.map((key) => [key.id, key.controller, key.ownerCode, key.population]),
    sites: sites0.map((site) => [site.targetId, site.targetKind, site.siteKind, site.controller]),
  };
  add("Stage 3: initial control on the served Tiny Planet world — the 4 regions are controlled by their owners (Redland RED-W/RED-E, Blueland BLU-W/BLU-E, none contested), the 4 keys have controller = sovereign = ownerCode (Redport, Redford, Bluehaven, Bluestone) and there are 6 capturable sites (4 keys + 2 non-key ports: Bluehaven Harbour, Redport Harbour)",
    initialRegionsOk && initialKeysOk && initialSitesOk, JSON.stringify(report.initial));

  // --- 2. No-capture supply baseline ------------------------------------------
  const rawSources = { Redland: sourceRow(servedWorld, "Redland"), Blueland: sourceRow(servedWorld, "Blueland") };
  const base = ensureSupplyState(clone(servedWorld));
  const baseSourcesOk = rawSources.Redland.dailyYield === 240 && rawSources.Redland.cityYield === 240 && rawSources.Redland.cities.length === 2 && rawSources.Redland.manpower === 8500 && rawSources.Redland.facilityCount === 0
    && rawSources.Blueland.dailyYield === 240 && rawSources.Blueland.cities.length === 2 && rawSources.Blueland.manpower === 7500;
  const baseStateOk = supplyRow(base, "Redland").stock === 720 && supplyRow(base, "Redland").cap === 720 && supplyRow(base, "Redland").dailyYield === 240 && supplyRow(base, "Redland").dailyUpkeep === 240 && supplyRow(base, "Redland").manpowerPool === 8500 && supplyRow(base, "Redland").manpowerBase === 8500
    && supplyRow(base, "Blueland").stock === 720 && supplyRow(base, "Blueland").cap === 720 && supplyRow(base, "Blueland").dailyYield === 240 && supplyRow(base, "Blueland").dailyUpkeep === 240 && supplyRow(base, "Blueland").manpowerPool === 7500 && supplyRow(base, "Blueland").manpowerBase === 7500;
  const baseTick = advanceSupply(clone(base), { elapsedDays: 1, fromDate: "2026-01-04", toDate: "2026-01-05", date: "2026-01-05", round: 2 });
  const baseTickOk = supplyRow(baseTick.world, "Redland").stock === 720 && supplyRow(baseTick.world, "Redland").manpowerPool === 8500 && supplyRow(baseTick.world, "Blueland").stock === 720 && supplyRow(baseTick.world, "Blueland").manpowerPool === 7500 && baseTick.events.length === 0;
  add("Stage 3: no capture keeps the Tiny Planet supply baseline — Redland and Blueland each 240 yield (2 cities x 120, no facilities), 8,500 / 7,500 manpower, stock 720, upkeep 240; one tick keeps stock 720 and pools 8,500 / 7,500 with no events",
    baseSourcesOk && baseStateOk && baseTickOk, JSON.stringify({ sources: rawSources, state: { Redland: supplyRow(base, "Redland"), Blueland: supplyRow(base, "Blueland") }, tick: { Redland: supplyRow(baseTick.world, "Redland"), Blueland: supplyRow(baseTick.world, "Blueland") }, events: baseTick.events.length }));

  // --- 3. Redland captures Bluehaven: controller flips, sovereignty stays ------
  const bluehavenKeyBefore = keyRow(base, "key-bluehaven");
  const cap = applyCaptureControl(base, { targetId: "key-bluehaven", captor: "Redland", byUnitId: "qa-red-1", date: "2026-01-05", round: 2 });
  const capped = cap.world;
  const capChange = cap.change?.regionChange ?? null;
  const capControlOk = Boolean(cap.change) && same(capChange, {
    regionId: "BLU-W", fromController: "Blueland", fromContested: false, toController: "Redland", toContested: false,
    administeringPolity: "Redland", sovereignty: "Blueland", keyHolders: { "key-bluehaven": "Redland" }, date: "2026-01-05",
  })
    && keyRow(capped, "key-bluehaven").controller === "Redland" && keyRow(capped, "key-bluehaven").ownerCode === "Blueland"
    && keyRow(capped, "key-bluehaven").capturedBy === "qa-red-1" && keyRow(capped, "key-bluehaven").controllerSince === "2026-01-05"
    && bluehavenKeyBefore.controller === "Blueland" && bluehavenKeyBefore.ownerCode === "Blueland"
    && regionRow(capped, "BLU-W").controller === "Redland" && regionRow(capped, "BLU-W").administeringPolity === "Redland" && regionRow(capped, "BLU-W").contested === false
    && regionRow(capped, "BLU-W").sovereignty === "Blueland" && regionRow(capped, "BLU-W").keyHolders["key-bluehaven"] === "Redland"
    && capped.regionOwnershipOverrides["BLU-W"] === "Redland" && capped.regionSovereigntyOverrides["BLU-W"] === "Blueland"
    && same(regionRow(capped, "BLU-E"), regionRow(base, "BLU-E")) && regionRow(capped, "BLU-E").controller === "Blueland"
    && regionRow(capped, "RED-W").controller === "Redland" && regionRow(capped, "RED-E").controller === "Redland"
    && keyRow(capped, "key-bluestone").controller === "Blueland" && keyRow(capped, "key-bluestone").ownerCode === "Blueland"
    && keyRow(capped, "key-redport").controller === "Redland" && keyRow(capped, "key-redford").controller === "Redland";
  report.capture = {
    change: capChange, key: keyRow(capped, "key-bluehaven"), region: regionRow(capped, "BLU-W"),
    ownershipOverride: capped.regionOwnershipOverrides["BLU-W"], sovereigntyOverride: capped.regionSovereigntyOverrides["BLU-W"],
    otherRegions: { "BLU-E": regionRow(capped, "BLU-E").controller, "RED-W": regionRow(capped, "RED-W").controller, "RED-E": regionRow(capped, "RED-E").controller },
  };
  add("Stage 3: Redland captures Bluehaven — key-bluehaven controller Redland (since 2026-01-05, capturedBy qa-red-1) while ownerCode/sovereign stays Blueland; BLU-W controller/administering Redland, contested false, sovereignty Blueland, ownership override Redland, sovereignty override Blueland; BLU-E stays Blueland and the Redland regions/keys are unchanged",
    capControlOk, JSON.stringify(report.capture));

  // --- 4. Supply follows the captured key in the same tick --------------------
  const cappedSources = { Redland: sourceRow(capped, "Redland"), Blueland: sourceRow(capped, "Blueland") };
  const cappedSourcesOk = cappedSources.Redland.dailyYield === 360 && cappedSources.Redland.cityYield === 360 && cappedSources.Redland.manpower === 13200
    && cappedSources.Redland.cities.join(",") === "key-redport,key-redford,key-bluehaven"
    && cappedSources.Blueland.dailyYield === 120 && cappedSources.Blueland.cityYield === 120 && cappedSources.Blueland.manpower === 2800
    && cappedSources.Blueland.cities.join(",") === "key-bluestone";
  const capTick = advanceSupply(clone(capped), { elapsedDays: 1, fromDate: "2026-01-04", toDate: "2026-01-05", date: "2026-01-05", round: 2 });
  const capState = { Redland: supplyRow(capTick.world, "Redland"), Blueland: supplyRow(capTick.world, "Blueland") };
  const capTickOk = capState.Redland.dailyYield === 360 && capState.Redland.stock === 840 && capState.Redland.cap === 1080 && capState.Redland.dailyUpkeep === 240
    && capState.Redland.shortfall === 0 && capState.Redland.manpowerBase === 13200 && capState.Redland.manpowerPool === 13200
    && capState.Blueland.dailyYield === 120 && capState.Blueland.stock === 600 && capState.Blueland.cap === 720 && capState.Blueland.dailyUpkeep === 240
    && capState.Blueland.shortfall === 0 && capState.Blueland.manpowerBase === 2800 && capState.Blueland.manpowerPool === 2800
    && capTick.events.length === 0;
  report.captureSupply = { sources: cappedSources, tick: capState, events: capTick.events.length };
  add("Stage 3: Tiny Planet supply follows the capture in the same tick — Redland 360 yield (240 + Bluehaven's 120; 3 cities) and 13,200 manpower; Blueland 120 yield (Bluestone only; 1 city) and 2,800 manpower; after one tick Redland stock 840 / cap 1,080, Blueland stock 600 / cap 720, pools 13,200 / 2,800 and no shortfall or events",
    cappedSourcesOk && capTickOk, JSON.stringify(report.captureSupply));

  // --- 5. Economy-off world: control rights record state and normalize keeps it -
  const control = reconcileControlRights(clone(capped), { date: "2026-01-05", round: 2 });
  const controlAgain = reconcileControlRights(control, { date: "2026-01-05", round: 3 });
  const normalized = normalizeWorldState(clone(capped));
  const noEconomyOk = control.controlRights.keys["key-bluehaven"] === "Redland" && control.controlRights.keys["key-bluestone"] === "Blueland"
    && control.controlRights.keys["key-redport"] === "Redland" && control.controlRights.keys["key-redford"] === "Redland"
    && control.controlRights.regions["BLU-W"] === "Redland" && control.controlRights.regions["BLU-E"] === "Blueland"
    && control.controlRights.regions["RED-W"] === "Redland" && control.controlRights.regions["RED-E"] === "Redland"
    // Both ports are in fully controlled regions after the key capture, and all
    // sites in a controlled region follow its controller: BLU-W is Redland's now.
    && control.controlRights.sites["bluehaven-harbour"] === "Redland" && control.controlRights.sites["redport-harbour"] === "Redland"
    && !Object.prototype.hasOwnProperty.call(control, "economy") && control.economy === undefined
    && same(controlAgain, control)
    && keyRow(normalized, "key-bluehaven").controller === "Redland" && keyRow(normalized, "key-bluehaven").ownerCode === "Blueland"
    && normalized.regionControl?.["BLU-W"]?.controller === "Redland" && normalized.regionControl?.["BLU-W"]?.contested === false
    && normalized.regionOwnershipOverrides?.["BLU-W"] === "Redland";
  report.noEconomy = {
    controlRights: control.controlRights, economyInvented: Object.prototype.hasOwnProperty.call(control, "economy"), idempotent: same(controlAgain, control),
    normalizedKey: keyRow(normalized, "key-bluehaven"), normalizedRegion: normalized.regionControl?.["BLU-W"] ?? null,
  };
  add("Stage 3: the economy-off world never crashes — reconcileControlRights records 4 keys, 4 regions and 2 port sites (both Redland: Redport Harbour's RED-W and Bluehaven Harbour following full control of BLU-W) without inventing an economy, is idempotent, and normalizeWorldState keeps key-bluehaven controller Redland / ownerCode Blueland and BLU-W controlled by Redland",
    noEconomyOk, JSON.stringify(report.noEconomy));

  // --- 6. Port enclave: marker flips, keys/region/supply stay; recapture ------
  const port = applyCaptureControl(clone(base), { targetId: "bluehaven-harbour", captor: "Redland", byUnitId: "qa-red-2", date: "2026-01-05", round: 2 });
  const portMarker = port.world.markers.find((marker) => marker.id === "bluehaven-harbour");
  const portSources = { Redland: sourceRow(port.world, "Redland"), Blueland: sourceRow(port.world, "Blueland") };
  const portOk = Boolean(port.change) && port.change.targetKind === "site" && port.change.siteKind === "port" && port.change.regionChange === null && port.change.keyChanged === false && port.change.markerChanged === true
    && portMarker.controller === "Redland" && portMarker.capturedBy === "qa-red-2" && portMarker.ownerCode === "Blueland" && portMarker.sovereignOwner === "Blueland"
    && keyRow(port.world, "key-bluehaven").controller === "Blueland" && keyRow(port.world, "key-bluehaven").ownerCode === "Blueland"
    && keyRow(port.world, "key-bluestone").controller === "Blueland"
    && regionRow(port.world, "BLU-W").controller === "Blueland" && regionRow(port.world, "BLU-W").contested === false && regionRow(port.world, "BLU-W").sovereignty === "Blueland"
    && port.world.regionOwnershipOverrides["BLU-W"] === "Blueland"
    && portSources.Redland.dailyYield === 240 && portSources.Redland.manpower === 8500
    && portSources.Blueland.dailyYield === 240 && portSources.Blueland.manpower === 7500
    && capturableSites(port.world).find((site) => site.targetId === "bluehaven-harbour").controller === "Redland";
  const portBack = applyCaptureControl(port.world, { targetId: "bluehaven-harbour", captor: "Blueland", byUnitId: "qa-blue-1", date: "2026-01-06", round: 3 });
  const portBackMarker = portBack.world.markers.find((marker) => marker.id === "bluehaven-harbour");
  const portBackOk = Boolean(portBack.change) && portBack.change.regionChange === null && portBackMarker.controller === "Blueland" && portBackMarker.capturedBy === "qa-blue-1"
    && keyRow(portBack.world, "key-bluehaven").controller === "Blueland" && regionRow(portBack.world, "BLU-W").controller === "Blueland";
  report.portEnclave = {
    change: { targetKind: port.change?.targetKind, siteKind: port.change?.siteKind, keyChanged: port.change?.keyChanged, markerChanged: port.change?.markerChanged, regionChange: port.change?.regionChange },
    marker: { controller: portMarker.controller, capturedBy: portMarker.capturedBy, ownerCode: portMarker.ownerCode, sovereignOwner: portMarker.sovereignOwner },
    region: regionRow(port.world, "BLU-W"), supply: { Redland: portSources.Redland.dailyYield, Blueland: portSources.Blueland.dailyYield },
    recaptured: { marker: portBackMarker.controller, capturedBy: portBackMarker.capturedBy, region: regionRow(portBack.world, "BLU-W").controller },
  };
  add("Stage 3 port enclave: Redland captures Bluehaven Harbour (bluehaven-harbour) — the port marker flips to Redland (capturedBy qa-red-2, ownerCode/sovereignOwner Blueland) while key-bluehaven, BLU-W control and both sides' supply (240 / 240, 8,500 / 7,500) are unchanged; Blueland recaptures the port and the marker returns",
    portOk && portBackOk, JSON.stringify(report.portEnclave));

  // --- 7. Recapture Bluehaven: control and supply return to the baseline ------
  const back = applyCaptureControl(capped, { targetId: "key-bluehaven", captor: "Blueland", byUnitId: "qa-blue-2", date: "2026-01-06", round: 3 });
  const backWorld = back.world;
  const backSources = { Redland: sourceRow(backWorld, "Redland"), Blueland: sourceRow(backWorld, "Blueland") };
  const backState = ensureSupplyState(clone(backWorld));
  const backOk = Boolean(back.change) && keyRow(backWorld, "key-bluehaven").controller === "Blueland" && keyRow(backWorld, "key-bluehaven").ownerCode === "Blueland"
    && keyRow(backWorld, "key-bluehaven").capturedBy === "qa-blue-2" && keyRow(backWorld, "key-bluestone").controller === "Blueland"
    && regionRow(backWorld, "BLU-W").controller === "Blueland" && regionRow(backWorld, "BLU-W").contested === false && regionRow(backWorld, "BLU-W").sovereignty === "Blueland"
    && backWorld.regionOwnershipOverrides["BLU-W"] === "Blueland"
    && !Object.prototype.hasOwnProperty.call(backWorld.regionSovereigntyOverrides ?? {}, "BLU-W")
    && backSources.Redland.dailyYield === 240 && backSources.Redland.manpower === 8500 && backSources.Redland.cities.join(",") === "key-redport,key-redford"
    && backSources.Blueland.dailyYield === 240 && backSources.Blueland.manpower === 7500 && backSources.Blueland.cities.join(",") === "key-bluehaven,key-bluestone"
    && supplyRow(backState, "Redland").dailyYield === 240 && supplyRow(backState, "Redland").cap === 720 && supplyRow(backState, "Redland").manpowerBase === 8500 && supplyRow(backState, "Redland").manpowerPool === 8500
    && supplyRow(backState, "Blueland").dailyYield === 240 && supplyRow(backState, "Blueland").cap === 720 && supplyRow(backState, "Blueland").manpowerBase === 7500 && supplyRow(backState, "Blueland").manpowerPool === 7500;
  report.recapture = {
    key: keyRow(backWorld, "key-bluehaven"), region: regionRow(backWorld, "BLU-W"), ownershipOverride: backWorld.regionOwnershipOverrides["BLU-W"],
    sovereigntyOverridePresent: Object.prototype.hasOwnProperty.call(backWorld.regionSovereigntyOverrides ?? {}, "BLU-W"),
    sources: backSources, state: { Redland: supplyRow(backState, "Redland"), Blueland: supplyRow(backState, "Blueland") },
  };
  add("Stage 3: Blueland recaptures Bluehaven — key and region controller Blueland, ownerCode Blueland, ownership override Blueland, BLU-W sovereignty override removed; supply returns to the baseline (Redland 240 / 8,500 in 2 cities, Blueland 240 / 7,500 in 2 cities; cap 720, pools 8,500 / 7,500)",
    backOk, JSON.stringify(report.recapture));

  return { checks, report };
};

// ---------------------------------------------------------------------------
// Stage 4 checks (Tiny Planet): AI command, self-acting nations and
// engine-first skips. Offline, on clones of the served Tiny Planet world (the
// verification server's files are never written):
//   1. forecast determinism/parity and the AI staff at war on a seeded
//      Blueland-Redland war: Blueland orders/attacks, raises a battalion
//      (1,000 manpower), and Redland's formations are never ordered;
//   2. undefended-key capture: with Redland's land formations absent,
//      Blueland's staff takes Redford inside 10 days (key + region control);
//   3. the sandbox rules: no war without relation data, no round-1 war, quiet
//      at peace;
//   4. manual precedence, plan execution (capture at peace opens the war,
//      raise pays manpower), origins and the story spawn restriction;
//   5. engine-opened war calls: a player Capture at peace with a seeded pacts
//      calls Blueland's AI ally Cisland once (joins side B, no duplicates);
//   6. the save round-trip.
// The real-browser AI Command flow is exercised separately by
// analysis/stage4-command-ui-shot.mjs.
// ---------------------------------------------------------------------------
const stage4Checks = async (servedWorld) => {
  const { planOperationalForecast } = await load("src/Game/AI/operationalForecast.js");
  const { planOperationalStaff } = await load("src/runtime/operationalStaff.js");
  const { applyOperationalOrderRequests, applyStrategicPlan, describeStrategicPlan, validateStrategicPlan } = await load("src/runtime/strategicCommand.js");
  const { normalizeWorldState, normalizePendingUnitOrders } = await load("src/runtime/gameState.js");
  const { normalizeKeySettlements, normalizeSupplyRules, ensureSupplyState } = await load("src/runtime/supply.js");
  const { applyUnitCaptureOrder, applyUnitMoveOrder } = await load("src/runtime/unitMapOrders.js");
  const { decodeOperationalOrders } = await load("src/Game/AI/operationalOrderLines.js");
  const { splitStoryUnitOps, sanitizeOperationalStoryOps, gmOperationalStoryOps } = await load("src/Game/AI/operationalUnitOps.js");
  const { turnWarAndPeace } = await load("src/Game/AI/warAndPeace.js");
  const { resolveOperationalTurn } = await load("src/runtime/operationalTurn.js");
  const { regionControlMap } = await load("src/runtime/regionControl.js");
  const { withPlayerCommand, normalizePlayerCommand } = await load("src/runtime/playerCommand.js");
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const r4 = (value) => Math.round(Number(value) * 1e4) / 1e4;
  const checks = [];
  const add = (name, pass, detail = "") => checks.push({ name, pass: Boolean(pass), ...(detail ? { detail: String(detail) } : {}) });
  const report = {};
  const STAMP = "2026-01-01T00:00:00.000Z";
  const warOf = (a, b) => ({ id: `qa-war-${a}-${b}`.toLowerCase(), title: `${a}-${b} War`, status: "active", sideA: [a], sideB: [b], startedDate: "2026-01-01", lastUpdatedDate: "2026-01-01" });
  const pact = (id, parties) => ({ id, title: "QA Pact", type: "mutual_defense", status: "active", parties, startedDate: "2010-01-01", lastUpdatedDate: "2010-01-01", terms: "Each defends the other." });
  const rel = (a, b, score) => ({ id: `qa-rel-${a}-${b}`.toLowerCase(), a, b, score, status: "neutral", summary: "", lastUpdatedDate: "2026-01-01" });
  const span = (over = {}) => ({ game: { country: "Redland", gameId: "stage4-tiny-verify" }, campaignId: "stage4-tiny-verify", fromDate: "2026-01-01", toDate: "2026-01-31", date: "2026-01-31", elapsedDays: 30, round: 3, ...over });
  const outcome = (world) => ({
    units: (world.units ?? []).map((unit) => [unit.id, unit.ownerCode, r4(unit.lng), r4(unit.lat), r4(unit.strength), r4(unit.readiness ?? 100)]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    keys: Object.values(world.keySettlements ?? {}).flat().map((key) => [key.id, key.controller || "", key.ownerCode, key.capturedBy || ""]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    wars: (world.wars ?? []).map((entry) => [entry.id, entry.status, entry.sideA, entry.sideB]).sort(),
    supply: ["Redland", "Blueland"].map((name) => [name, world.supply?.[name]?.manpowerPool ?? null]),
  });
  // Production-shaped clones: strip any legacy polity code defensively, stamp
  // units so the forecast is a pure function of the world, reset the queues.
  const prepared = (mutate) => {
    const raw = clone(servedWorld);
    for (const override of Object.values(raw.polityOverrides ?? {})) if (override && typeof override === "object") delete override.code;
    raw.ownerCodes = ["Redland", "Blueland"];
    raw.units = (raw.units ?? []).map((unit) => ({ ...unit, createdAt: unit.createdAt || STAMP, updatedAt: unit.updatedAt || STAMP }));
    raw.keySettlements = normalizeKeySettlements(raw.keySettlements ?? {});
    raw.supplyRules = normalizeSupplyRules(raw.supplyRules ?? {});
    Object.assign(raw, { pendingUnitOrders: [], wars: [], warOpenings: [], engagements: [], agreements: [], relations: [], supply: {}, institutions: { byId: {} } });
    delete raw.economy;
    if (mutate) mutate(raw);
    return ensureSupplyState(normalizeWorldState(raw));
  };
  const redIds = new Set((servedWorld.units ?? []).filter((unit) => unit.ownerCode === "Redland").map((unit) => unit.id));
  const isLand = (unit) => unit && !["naval", "air"].includes(String(unit.maneuverClass || unit.type || "").toLowerCase());
  const makePlan = (over = {}) => ({ summary: "Test plan", command: "Test command", troopOrders: [], raises: [], construction: [], wars: [], notes: [], ...over });
  const planOpts = { player: "Redland", gameDate: "2026-01-05", round: 2 };

  // ---- 1. Forecast determinism/parity + AI staff at war ---------------------
  const warBase = prepared((raw) => { raw.wars = [warOf("Blueland", "Redland")]; });
  const engine = planOperationalForecast({ world: warBase, ...span() });
  const engineAgain = planOperationalForecast({ world: warBase, ...span() });
  const decoded = decodeOperationalOrders([
    'ORDER owner="Blueland" unit="blue-1st-infantry" kind="move" toLng="-5" toLat="0" reason="Fall back"',
    'ORDER owner="Blueland" unit="blue-frontier-irregulars" kind="move" toLng="12" toLat="4" targetLabel="Eastern Hills"',
  ].join("\n"));
  const next = applyOperationalOrderRequests(engine.world, decoded.requests, { player: "Redland", allowedOwners: ["Blueland"], warOwners: [], raiseOwners: [], replaceManualOwners: [], gameDate: "2026-01-31", round: 4, origin: "model" });
  const staffPlan = planOperationalStaff(warBase, { player: "Redland", gameDate: "2026-01-01", round: 3, elapsedDays: 30 });
  const nextPending = next.world?.pendingUnitOrders ?? [];
  const redManpowerBefore = warBase.supply?.Redland?.manpowerPool ?? null;
  const raise = (staffPlan.raises ?? []).find((entry) => entry.owner === "Blueland" && entry.ok);
  const raisedKey = raise ? Object.values(staffPlan.world.keySettlements ?? {}).flat().find((key) => key.id === raise.cityId) : null;
  const raisedUnit = raise ? (staffPlan.world.units ?? []).find((unit) => unit.id === raise.unitId) : null;
  const firstPeriodOk = same(engine, engineAgain)
    && same(outcome(next.world), outcome(engine.world))
    && next.ok === true && next.applied.length === 2 && nextPending.length === 2
    && nextPending.every((order) => order.origin === "model" && order.kind === "move")
    && (engine.world.pendingUnitOrders ?? []).length === 0;
  const staffOk = (engine.staff.orders ?? []).length > 0
    && engine.staff.orders.every((entry) => entry.owner === "Blueland" && !redIds.has(entry.unitId))
    && engine.staff.orders.some((entry) => entry.ok && (entry.kind === "attack" || entry.kind === "capture"))
    && (engine.staff.raises ?? []).some((entry) => entry.owner === "Blueland" && entry.ok && entry.cost === 1000)
    && !(engine.staff.raises ?? []).some((entry) => entry.owner === "Redland")
    && (staffPlan.world.pendingUnitOrders ?? []).length > 0
    && staffPlan.world.pendingUnitOrders.every((order) => order.origin === "staff" && !redIds.has(order.unitId))
    && (staffPlan.world.units ?? []).every((unit) => !redIds.has(unit.id) || !(staffPlan.world.pendingUnitOrders ?? []).some((order) => order.unitId === unit.id))
    && Boolean(raise) && raise.cost === 1000 && redManpowerBefore === 8500
    && staffPlan.world.supply?.Blueland?.manpowerPool === 6500
    && Boolean(raisedUnit) && raisedUnit.ownerCode === "Blueland" && Boolean(raisedKey) && raisedKey.ownerCode === "Blueland" && raisedUnit.lng === raisedKey.lng && raisedUnit.lat === raisedKey.lat
    && (engine.events ?? []).some((event) => event.code === "OP_CONTACT")
    && (engine.events ?? []).some((event) => event.code === "OP_PUSHBACK")
    && (staffPlan.wars ?? []).length === 0 && (staffPlan.world.wars ?? []).length === 1;
  const landChanged = (world, owner) => (world.units ?? []).filter((unit) => isLand(unit) && unit.ownerCode === owner).filter((unit) => {
    const before = (warBase.units ?? []).find((entry) => entry.id === unit.id);
    return before && (Math.abs(Number(before.lng) - Number(unit.lng)) > 0.02 || Math.abs(Number(before.lat) - Number(unit.lat)) > 0.02 || Number(before.strength) - Number(unit.strength) > 0.05);
  }).map((unit) => `${unit.id}:${r4(unit.strength)}`);
  report.forecastStaff = {
    forecastKey: engine.key, staffOrders: (engine.staff.orders ?? []).map((entry) => `${entry.unitId}:${entry.kind}:${entry.targetId || ""}:${entry.ok}`),
    events: (engine.events ?? []).map((event) => `${event.code}:${event.title}`), staffPlanOrders: (staffPlan.orders ?? []).map((entry) => `${entry.unitId}:${entry.kind}:${entry.reason || ""}`),
    raises: (staffPlan.raises ?? []).map((entry) => `${entry.owner}:${entry.kind}:${entry.ok}:${entry.cost}:${entry.unitId || ""}`), raisedAt: raisedUnit && raisedKey ? [raisedKey.id, raisedUnit.lng, raisedUnit.lat] : null,
    manpower: { redBefore: redManpowerBefore, bluelandAfterStaffPlan: staffPlan.world.supply?.Blueland?.manpowerPool, redAfterForecast: engine.world.supply?.Redland?.manpowerPool, bluelandAfterForecast: engine.world.supply?.Blueland?.manpowerPool },
    nextPending: nextPending.map((order) => [order.unitId, order.kind, order.origin]), bluelandChanged: landChanged(engine.world, "Blueland"), redlandChanged: landChanged(engine.world, "Redland"),
  };
  add("Stage 4 forecast/staff (Tiny Planet): seeded Blueland-Redland war - the forecast is deterministic and engine-only vs AI-style next-period orders resolve the same first period (events, units, keys, wars, supply); the decoded model orders queue origin model; Blueland's staff orders/attacks, raises a battalion at a Blueland key (1,000 manpower: 7,500 -> 6,500), and never orders or raises for Redland's formations",
    firstPeriodOk && staffOk, JSON.stringify(report.forecastStaff));

  // ---- 2. Undefended-key capture --------------------------------------------
  const undefended = prepared((raw) => {
    raw.wars = [warOf("Blueland", "Redland")];
    raw.units = (raw.units ?? []).filter((unit) => ["naval", "air"].includes(unit.maneuverClass) || unit.ownerCode === "Blueland");
  });
  const tenDays = span({ toDate: "2026-01-11", date: "2026-01-11", elapsedDays: 10 });
  const captureForecast = planOperationalForecast({ world: undefended, ...tenDays });
  const captureOrders = (captureForecast.staff.orders ?? []).filter((entry) => entry.kind === "capture" && entry.ok);
  const redford = (captureForecast.world.keySettlements?.["RED-E"] ?? []).find((key) => key.id === "key-redford");
  const redEast = regionControlMap(captureForecast.world)["RED-E"] ?? {};
  const marchers = (captureForecast.world.units ?? []).filter((unit) => isLand(unit) && unit.ownerCode === "Blueland").filter((unit) => {
    const before = (undefended.units ?? []).find((entry) => entry.id === unit.id);
    return before && Math.abs(Number(before.lng) - Number(unit.lng)) > 0.5;
  });
  const redLandAfter = (captureForecast.world.units ?? []).filter((unit) => isLand(unit) && unit.ownerCode === "Redland");
  const captureRaise = (captureForecast.staff.raises ?? []).find((entry) => entry.owner === "Blueland" && entry.ok);
  const captureOk = captureOrders.length > 0 && captureOrders.every((entry) => entry.owner === "Blueland" && entry.targetId === "key-redford")
    && (captureForecast.staff.orders ?? []).every((entry) => entry.owner === "Blueland")
    && Boolean(redford) && redford.controller === "Blueland" && Boolean(redford.capturedBy) && redford.ownerCode === "Redland"
    && redEast.controller === "Blueland"
    && (captureForecast.events ?? []).some((event) => event.code === "OP_CAPTURE_COMPLETE" && /Redford/.test(`${event.title} ${event.description ?? ""}`))
    && (captureForecast.events ?? []).some((event) => event.code === "OP_CAPTURE_START")
    && (captureForecast.events ?? []).some((event) => event.code === "OP_CONTROL_CHANGED")
    && marchers.length > 0 && redLandAfter.length === 0
    && Boolean(captureRaise) && captureRaise.cost === 1000
    && captureForecast.world.supply?.Blueland?.manpowerPool === 9600 && captureForecast.world.supply?.Redland?.manpowerPool === 5400
    && (captureForecast.world.pendingUnitOrders ?? []).length === 0;
  report.capture = {
    orders: (captureForecast.staff.orders ?? []).map((entry) => `${entry.unitId}:${entry.kind}:${entry.targetId || ""}:${entry.ok}`),
    redford: redford ? { controller: redford.controller, capturedBy: redford.capturedBy, ownerCode: redford.ownerCode } : null, redEast, marchers: marchers.map((unit) => unit.id),
    events: (captureForecast.events ?? []).map((event) => `${event.code}:${event.title}`),
    manpower: { blueland: captureForecast.world.supply?.Blueland?.manpowerPool, redland: captureForecast.world.supply?.Redland?.manpowerPool }, raises: (captureForecast.staff.raises ?? []).map((entry) => `${entry.owner}:${entry.ok}:${entry.cost}`),
  };
  add("Stage 4 AI staff capture (Tiny Planet): with Redland's land formations absent (undefended keys), Blueland's staff captures Redford inside 10 days - key-redford controller and RED-E region control flip to Blueland (sovereignty stays Redland), OP_CAPTURE_START/OP_CAPTURE_COMPLETE/OP_CONTROL_CHANGED events are written, Blueland formations march on Redford, and the raise + capture move 1,000 / 3,100 manpower (Blueland 7,500 -> 9,600, Redland 8,500 -> 5,400)",
    captureOk, JSON.stringify(report.capture));

  // ---- 3. Sandbox: no relation data -> no war; no round-1 war; quiet at peace
  const tinyStaff = planOperationalStaff(warBase, { player: "Redland", gameDate: "2026-01-01", round: 3, elapsedDays: 30 });
  const peace = prepared();
  const peaceFrozen = JSON.stringify(peace);
  const staffPeace = planOperationalStaff(peace, { player: "Redland", gameDate: "2026-01-01", round: 3, elapsedDays: 30 });
  const forecastPeace = planOperationalForecast({ world: peace, ...span() });
  const movedAtPeace = (forecastPeace.world.units ?? []).filter((unit) => {
    const before = (peace.units ?? []).find((entry) => entry.id === unit.id);
    return before && (Math.abs(Number(before.lng) - Number(unit.lng)) > 0.01 || Math.abs(Number(before.lat) - Number(unit.lat)) > 0.01);
  });
  const related = prepared((raw) => {
    raw.relations = [rel("Redland", "Blueland", -80), rel("Cisland", "Blueland", 60), rel("Redland", "Cisland", 20)];
    raw.agreements = [pact("qa-pact", ["Blueland", "Cisland"])];
  });
  const round1 = planOperationalStaff(related, { player: "Redland", gameDate: "2026-01-10", round: 1, elapsedDays: 30 });
  const sandboxOk = (tinyStaff.wars ?? []).length === 0 && (tinyStaff.world.wars ?? []).length === 1 && (tinyStaff.world.warOpenings ?? []).length === 0
    && (staffPeace.orders ?? []).length === 0 && (staffPeace.raises ?? []).length === 0 && (staffPeace.wars ?? []).length === 0
    && (staffPeace.world.pendingUnitOrders ?? []).length === 0 && same(staffPeace.world.units, peace.units) && JSON.stringify(peace) === peaceFrozen
    && (forecastPeace.staff.orders ?? []).length === 0 && (forecastPeace.staff.wars ?? []).length === 0 && (forecastPeace.events ?? []).length === 0 && movedAtPeace.length === 0
    && (round1.wars ?? []).length === 0 && (round1.world.wars ?? []).length === 0 && (round1.world.warOpenings ?? []).length === 0;
  report.sandbox = {
    noRelations: { wars: (tinyStaff.wars ?? []).length, worldWars: (tinyStaff.world.wars ?? []).length },
    peace: { orders: (staffPeace.orders ?? []).length, raises: (staffPeace.raises ?? []).length, forecastEvents: (forecastPeace.events ?? []).length, moved: movedAtPeace.length },
    round1: { wars: (round1.wars ?? []).length, worldWars: (round1.world.wars ?? []).length, hasRelationData: (related.relations ?? []).length },
  };
  add("Stage 4 sandbox rules (Tiny Planet): without relation data the staff declares no war; at peace there are no orders, raises, movements or OP_* events; a world that does have relation data still declares no war in round 1",
    sandboxOk, JSON.stringify(report.sandbox));

  // ---- 4. Manual precedence, plan execution, origins and spawn restriction --
  const base = prepared();
  const manualWorld = { ...base, pendingUnitOrders: [{ id: "manual-1", unitId: "red-1st-rifles", kind: "move", toLng: 8, toLat: 1, targetLabel: "Hills" }] };
  const moveOrder = { unitId: "red-1st-rifles", kind: "move", toLng: 12, toLat: 4, targetLabel: "Eastern Hills" };
  const movePlan = makePlan({ troopOrders: [moveOrder] });
  const manualRefused = applyStrategicPlan(manualWorld, movePlan, planOpts);
  const manualReplaced = applyStrategicPlan(manualWorld, movePlan, { ...planOpts, replaceManual: true });
  const requestRefused = applyOperationalOrderRequests(manualWorld, [{ type: "order", owner: "Redland", unitId: "red-1st-rifles", kind: "move", toLng: 12, toLat: 4 }], { player: "Redland", allowedOwners: ["Redland"], gameDate: "2026-01-05", round: 2, origin: "model" });
  const requestReplaced = applyOperationalOrderRequests(manualWorld, [{ type: "order", owner: "Redland", unitId: "red-1st-rifles", kind: "move", toLng: 12, toLat: 4 }], { player: "Redland", allowedOwners: ["Redland"], replaceManualOwners: ["Redland"], gameDate: "2026-01-05", round: 2, origin: "model" });
  const capturePlan = makePlan({ troopOrders: [{ unitId: "red-1st-rifles", kind: "capture", targetId: "key-bluehaven" }] });
  const captureApplied = applyStrategicPlan(base, capturePlan, planOpts);
  const captureWar = (captureApplied.world?.wars ?? []).find((war) => war.sideA?.includes("Redland") && war.sideB?.includes("Blueland"));
  const captureOpening = (captureApplied.world?.warOpenings ?? []).find((opening) => opening.warId === captureWar?.id);
  const capturePending = (captureApplied.world?.pendingUnitOrders ?? []).find((order) => order.unitId === "red-1st-rifles" && order.kind === "capture");
  const captureNoWar = applyStrategicPlan(base, capturePlan, { ...planOpts, permissions: { war: false } });
  const warPlan = makePlan({ wars: [{ target: "Blueland", reason: "Open the front" }], troopOrders: [{ unitId: "red-1st-rifles", kind: "capture", targetId: "key-bluehaven" }], raises: [{ kind: "raise", cityId: "key-redport", echelon: "battalion", maneuverClass: "infantry", name: "Plan Guards" }] });
  const warDescribed = describeStrategicPlan(warPlan);
  const warApplied = applyStrategicPlan(base, warPlan, planOpts);
  const warOpening = (warApplied.world?.warOpenings ?? []).find((opening) => opening.cause === "declare");
  const warRaised = (warApplied.world?.units ?? []).find((unit) => unit.name === "Plan Guards");
  const warCaptureOrder = (warApplied.world?.pendingUnitOrders ?? []).find((order) => order.unitId === "red-1st-rifles");
  const warRaise = (warApplied.world?.supply?.Redland?.manpowerPool ?? null);
  const spawnOps = [
    { op: "move", unitId: "blue-1st-infantry", toLng: -5, toLat: 0, targetLabel: "Redford" },
    { op: "attack", unitId: "blue-frontier-irregulars", targetUnitId: "red-1st-rifles" },
    { op: "capture", unitId: "blue-1st-armoured", targetId: "key-redford" },
    { op: "spawn", unit: { name: "2nd Blueland Guards", type: "infantry", ownerCode: "Blueland", strength: 100, lng: 5, lat: 0.5 } },
    { op: "strength", unitId: "blue-1st-infantry", strength: 40 },
    { op: "remove", unitId: "blue-frontier-irregulars" },
    { op: "move", unitId: "red-carrier", toLng: -15, toLat: -6, targetLabel: "West Sea" },
  ];
  const split = splitStoryUnitOps(spawnOps, base);
  const gmSplit = splitStoryUnitOps(spawnOps, base, { allowSpawn: true });
  const planOk = manualRefused.ok === false && manualRefused.world === manualWorld && /manual order takes precedence/.test(manualRefused.refused?.[0]?.reason || "")
    && manualReplaced.ok === true && (manualReplaced.world.pendingUnitOrders ?? []).length === 1 && manualReplaced.world.pendingUnitOrders[0].toLng === 12 && manualReplaced.world.pendingUnitOrders[0].origin === "ai-command" && /Replaces your manual order/.test(manualReplaced.applied?.[0]?.detail || "")
    && requestRefused.ok === false && requestRefused.world === manualWorld && /manual order takes precedence/.test(requestRefused.refused?.[0]?.reason || "")
    && requestReplaced.ok === true && (requestReplaced.world.pendingUnitOrders ?? []).length === 1 && requestReplaced.world.pendingUnitOrders[0].origin === "model"
    && captureApplied.ok === true && Boolean(captureWar) && /capture/i.test(captureWar.cause || "") && Boolean(captureOpening) && captureOpening.cause === "capture" && captureOpening.targetId === "key-bluehaven" && capturePending?.origin === "ai-command" && capturePending?.targetId === "key-bluehaven"
    && captureNoWar.ok === false && captureNoWar.world === base && /would open war with Blueland/.test(captureNoWar.refused?.[0]?.reason || "")
    && warDescribed.lines.includes("Will open war with: Blueland") && warDescribed.warTargets.includes("Blueland")
    && warApplied.ok === true && warApplied.refused.length === 0 && warApplied.applied.length === 3 && Boolean(warOpening) && warOpening.target === "Blueland"
    && warCaptureOrder?.kind === "capture" && warCaptureOrder?.origin === "ai-command" && Boolean(warRaised) && warRaised.ownerCode === "Redland" && warRaise === 7500
    && split.requests.length === 3
    && same(split.requests.map((request) => [request.kind, request.unitId, request.owner, request.targetId || request.targetUnitId || ""]), [["move", "blue-1st-infantry", "Blueland", ""], ["attack", "blue-frontier-irregulars", "Blueland", "red-1st-rifles"], ["capture", "blue-1st-armoured", "Blueland", "key-redford"]])
    && split.apply.length === 1 && split.apply[0] === spawnOps[6] && split.dropped.length === 3 && same(split.dropped.map((entry) => entry.op.op), ["spawn", "strength", "remove"])
    && same(sanitizeOperationalStoryOps(spawnOps, base), [spawnOps[6]]) && gmOperationalStoryOps(spawnOps).length === spawnOps.length
    && gmSplit.apply.length === 2 && same(gmSplit.apply.map((op) => op.op), ["spawn", "move"]) && gmSplit.requests.length === 3 && same(gmSplit.dropped.map((entry) => entry.op.op), ["strength", "remove"]);
  report.planManualSpawn = {
    manual: { refused: manualRefused.refused?.[0]?.reason ?? "", replaced: (manualReplaced.world.pendingUnitOrders ?? []).map((order) => [order.unitId, order.toLng, order.origin ?? "manual"]), requestRefused: requestRefused.refused?.[0]?.reason ?? "", requestReplaced: (requestReplaced.world.pendingUnitOrders ?? []).map((order) => [order.unitId, order.kind, order.origin ?? "manual"]) },
    capture: { ok: captureApplied.ok, applied: captureApplied.applied?.map((entry) => entry.label) ?? [], war: captureWar ? [captureWar.sideA, captureWar.sideB, captureWar.cause] : null, opening: captureOpening ? [captureOpening.cause, captureOpening.targetId] : null, pending: capturePending ? [capturePending.unitId, capturePending.kind, capturePending.origin] : null, noWar: { ok: captureNoWar.ok, worldUnchanged: captureNoWar.world === base, reason: captureNoWar.refused?.[0]?.reason ?? "" } },
    warPlan: { lines: warDescribed.lines, applied: warApplied.applied?.map((entry) => entry.label) ?? [], opening: warOpening ? [warOpening.cause, warOpening.target] : null, raise: warRaised ? [warRaised.id, warRaised.ownerCode, warRaised.lng, warRaised.lat] : null, manpower: warRaise, capture: warCaptureOrder ? [warCaptureOrder.kind, warCaptureOrder.targetId, warCaptureOrder.origin] : null },
    spawn: { requests: split.requests.map((request) => [request.kind, request.unitId, request.owner]), apply: split.apply.map((op) => `${op.op}:${op.unitId || op.unit?.name || ""}`), dropped: split.dropped.map((entry) => [entry.op.op, entry.reason.slice(0, 80)]), allowSpawnApply: gmSplit.apply.map((op) => op.op) },
  };
  add("Stage 4 manual precedence, plan execution and spawn restriction (Tiny Planet): a manual pending order beats a plan Move and a model request unless replaceManual / replaceManualOwners allows (then origin ai-command / model); a Capture plan at peace opens the war with cause capture + warOpenings and queues the capture, refused with 'would open war' when war is off; a war entry stamps 'Will open war with: Blueland' and lets the capture need no second war; a raise pays 1,000 manpower (8,500 -> 7,500); splitStoryUnitOps converts land move/attack/capture to requests, drops spawn/strength/remove, passes the naval move through, and only allowSpawn keeps the land spawn",
    planOk, JSON.stringify(report.planManualSpawn));

  // ---- 5. Engine-opened war calls-to-arms on Tiny ---------------------------
  const pactWorld = prepared((raw) => { raw.agreements = [pact("pact-tiny", ["Blueland", "Cisland"])]; raw.relations = [rel("Cisland", "Blueland", 60)]; });
  const ordered = applyUnitCaptureOrder(pactWorld, { unitId: "red-1st-rifles", targetId: "key-bluehaven", player: "Redland", gameDate: "2026-01-02", round: 2, confirmWar: true });
  const warT = (ordered.world?.wars ?? []).find((war) => war.sideA?.includes("Redland") && war.sideB?.includes("Blueland"));
  const openingT = (ordered.world?.warOpenings ?? []).find((opening) => opening.warId === warT?.id);
  const baseWorldT = normalizeWorldState(clone(ordered.world));
  const resolvedT = resolveOperationalTurn(ordered.world, { elapsedDays: 0.25, fromDate: "2026-01-02", toDate: "2026-01-02", date: "2026-01-02", round: 2, seed: "stage4-tiny-calls" });
  const worldT = normalizeWorldState(clone(resolvedT.world));
  const calledT = turnWarAndPeace({ world: worldT, baseWorld: baseWorldT, days: 1, date: "2026-01-03", round: 2, players: ["Redland"] });
  const warTAfter = (calledT.wars ?? []).find((war) => war.id === warT?.id);
  const callT = (calledT.callsToArms ?? []).find((call) => call.ally === "Cisland" && call.defender === "Blueland");
  const retryT = turnWarAndPeace({ world: worldT, baseWorld: baseWorldT, days: 1, date: "2026-01-03", round: 2, players: ["Redland"] });
  const laterT = turnWarAndPeace({ world: calledT, baseWorld: calledT, days: 1, date: "2026-01-04", round: 3, players: ["Redland"] });
  const callsOk = ordered.ok === true && Boolean(warT) && /capture/i.test(warT.cause || "") && Boolean(openingT) && openingT.cause === "capture"
    && resolvedT.events.some((event) => event.code === "OP_WAR_OPEN") && (resolvedT.world.warOpenings ?? []).length === 0
    && callT?.status === "honoured" && (warTAfter?.sideB ?? []).includes("Blueland") && (warTAfter?.sideB ?? []).includes("Cisland")
    && (calledT.callsToArms ?? []).length === 1 && same(retryT.callsToArms, calledT.callsToArms)
    && (laterT.callsToArms ?? []).length === 1 && (laterT.wars.find((war) => war.id === warT.id)?.sideB ?? []).includes("Cisland");
  report.calls = {
    captureOrder: ordered.ok === true, war: warT ? [warT.sideA, warT.sideB, warT.cause] : null, opening: openingT ? [openingT.cause, openingT.target] : null,
    events: resolvedT.events.map((event) => event.code), call: callT ? [callT.ally, callT.defender, callT.attackers, callT.status, callT.date] : null,
    sideB: warTAfter?.sideB ?? null, retrySame: same(retryT.callsToArms, calledT.callsToArms), laterCalls: (laterT.callsToArms ?? []).map((call) => [call.ally, call.status]),
  };
  add("Stage 4 engine-opened war calls-to-arms (Tiny Planet): a player Capture at peace (Redland takes Bluehaven with Blueland bound to Cisland by a seeded pact) opens the war with cause capture + opening; the resolver emits OP_WAR_OPEN; turnWarAndPeace calls Cisland exactly once (honoured, joins side B) with no duplicate on retry or the next turn",
    callsOk, JSON.stringify(report.calls));

  // ---- 6. Save round-trip ---------------------------------------------------
  const savedBase = prepared();
  const savedPlan = makePlan({ wars: [{ target: "Blueland" }], troopOrders: [{ unitId: "red-1st-rifles", kind: "capture", targetId: "key-bluehaven" }], raises: [{ kind: "raise", cityId: "key-redport", echelon: "battalion", maneuverClass: "infantry", name: "Plan Guards" }] });
  const savedApplied = applyStrategicPlan(savedBase, savedPlan, planOpts);
  const withModel = applyUnitMoveOrder(savedApplied.world, { unitId: "blue-1st-infantry", toLng: 12, toLat: 4, targetLabel: "Eastern Hills", player: "Blueland", gameDate: "2026-01-05", round: 2, origin: "model" });
  const withStaff = applyUnitMoveOrder(withModel.world, { unitId: "blue-frontier-irregulars", toLng: 10, toLat: 3, targetLabel: "Hills", player: "Blueland", gameDate: "2026-01-05", round: 2, origin: "staff" });
  const withCommand = withPlayerCommand(withStaff.world, { directive: "Take Bluehaven and hold the coast", delegation: { troops: true, replaceManual: true, raising: true, war: true } }, { date: "2026-01-06", round: 4 });
  const roundTripped = normalizeWorldState(JSON.parse(JSON.stringify(withCommand)));
  const ordersByUnit = new Map((roundTripped.pendingUnitOrders ?? []).map((order) => [order.unitId, order]));
  const savedWar = (roundTripped.wars ?? []).find((war) => war.sideA?.includes("Redland") && war.sideB?.includes("Blueland"));
  const savedOpening = (roundTripped.warOpenings ?? []).find((opening) => opening.warId === savedWar?.id);
  const roundTripOk = savedApplied.ok === true && withModel.ok === true && withStaff.ok === true
    && ordersByUnit.get("red-1st-rifles")?.origin === "ai-command" && ordersByUnit.get("red-1st-rifles")?.kind === "capture"
    && ordersByUnit.get("blue-1st-infantry")?.origin === "model" && ordersByUnit.get("blue-frontier-irregulars")?.origin === "staff"
    && roundTripped.playerCommand?.directive === "Take Bluehaven and hold the coast"
    && same(roundTripped.playerCommand?.delegation, { troops: true, replaceManual: true, raising: true, war: true, construction: false })
    && roundTripped.playerCommand?.updatedAt === "2026-01-06" && roundTripped.playerCommand?.updatedRound === 4
    && Boolean(savedWar) && savedWar.status === "active" && Boolean(savedOpening) && savedOpening.cause === "declare"
    && same(normalizePendingUnitOrders(roundTripped.pendingUnitOrders).map((order) => [order.unitId, order.origin ?? "manual"]).sort(), [["blue-1st-infantry", "model"], ["blue-frontier-irregulars", "staff"], ["red-1st-rifles", "ai-command"]])
    && (roundTripped.units ?? []).some((unit) => unit.name === "Plan Guards" && unit.ownerCode === "Redland")
    && normalizePlayerCommand(undefined).directive === "" && normalizePlayerCommand(undefined).delegation.troops === false;
  report.saveRoundTrip = {
    playerCommand: roundTripped.playerCommand,
    pendingOrders: (roundTripped.pendingUnitOrders ?? []).map((order) => [order.unitId, order.kind, order.origin ?? "manual"]),
    wars: (roundTripped.wars ?? []).map((war) => [war.id, war.sideA, war.sideB]), openings: (roundTripped.warOpenings ?? []).map((opening) => [opening.warId, opening.cause]),
  };
  add("Stage 4 save round-trip (Tiny Planet): JSON + normalizeWorldState keeps world.playerCommand (directive, delegation, stamps), AI-origin pending orders (capture ai-command, model and staff moves), the war and its warOpenings and the raised formation; normalizePendingUnitOrders keeps AI origins and an older save without playerCommand reads as defaults",
    roundTripOk, JSON.stringify(report.saveRoundTrip));

  return { checks, report };
};

// ---------------------------------------------------------------------------
// Checks. Every expectation here is written out independently of the authoring
// tables, so a typo in one side fails the build or the verification.
// ---------------------------------------------------------------------------
const runChecks = (verification, buildFacts, servedFacts, servedRegions, servedCities, servedColors) => {
  const checks = [];
  const add = (name, pass, detail = "") => checks.push({ name, pass: Boolean(pass), ...(detail ? { detail: String(detail) } : {}) });
  const scn = verification.scenario;
  const map = verification.map;
  const runtime = verification.isolated.runtime;
  const served = runtime.servedUnits;
  const normalized = runtime.normalizedUnits;
  const authored = verification.units.authored;
  const markerRows = verification.markers.details;
  const cityRows = verification.cities.details;
  const servedById = Object.fromEntries(served.map((unit) => [unit.id, unit]));
  const normalizedById = Object.fromEntries(normalized.map((unit) => [unit.id, unit]));
  const authoredById = Object.fromEntries(authored.map((unit) => [unit.id, unit]));
  const land = served.filter((unit) => unit.type !== "naval");
  const ships = served.filter((unit) => unit.type === "naval");
  const worldFlagsOff = runtime.projection?.type === "freeform";

  // ---- bundle / scenario metadata -------------------------------------------
  add("bundle is open-historia-scenario-bundle/2, full mode, version 2, with embedded regions/cities/colors assets and default cover/flags/basemaps",
    verification.bundle.schema === "open-historia-scenario-bundle/2" && verification.bundle.version === 2 && verification.bundle.mode === "full"
      && verification.bundle.assets.regionsGeojson?.mode === "embedded" && verification.bundle.assets.regionsGeojson?.dataKind === "FeatureCollection"
      && verification.bundle.assets.citiesGeojson?.mode === "embedded" && verification.bundle.assets.citiesGeojson?.dataKind === "FeatureCollection"
      && verification.bundle.assets.colors?.mode === "embedded"
      && ["cover", "flags", "countries", "regions", "backgroundData", "ownBasemapsData"].every((key) => verification.bundle.assets[key]?.mode === "default"),
    JSON.stringify({ schema: verification.bundle.schema, version: verification.bundle.version, mode: verification.bundle.mode, assets: Object.keys(verification.bundle.assets).length }));

  add("scenario metadata, hero copy, description, accent colour and player country as specified",
    scn.name === "Tiny Planet Test Range" && scn.subtitle === "Operational warfare proving ground" && scn.eyebrow === "Scenario"
      && scn.heroTitle === "Tiny Planet Test Range" && scn.heroSubtitle === "An island, two coasts, twelve hulls apiece."
      && /pure test and tuning world/i.test(scn.description) && /fronts are off/i.test(scn.description) && scn.accentColor === "#c56a4a"
      && scn.playerCountry === "Redland" && scn.startDate === "2026-01-01" && scn.gameDate === "2026-01-01" && scn.difficulty === "standard" && scn.language === "English",
    JSON.stringify({ name: scn.name, subtitle: scn.subtitle, eyebrow: scn.eyebrow, heroTitle: scn.heroTitle, heroSubtitle: scn.heroSubtitle, accentColor: scn.accentColor, playerCountry: scn.playerCountry }));

  add("features: economy off with the engine-only plan, fronts off (battlefields false), air and navies left on; worldRules economy off",
    sameJson(scn.features, { economy: { mode: "off", plan: "engine-only" }, fronts: { battlefields: false } })
      && scn.features?.economy?.mode === "off" && scn.features?.economy?.plan === "engine-only"
      && scn.features?.fronts?.battlefields === false && scn.features?.fronts?.air !== false && scn.features?.fronts?.navies !== false
      && sameJson(scn.worldRules, { schemaVersion: 1, economy: { mode: "off", plan: "engine-only" } }),
    JSON.stringify({ features: scn.features, worldRules: scn.worldRules }));

  add("scenario carries no economy definition and no runtime economy state; isolated game creation succeeds without one",
    runtime.hasEconomyDefinition === false && runtime.runtimeEconomyPresent === false && verification.isolated.game.httpStatus === 201 && verification.isolated.runtime.gameGetStatus === 200,
    JSON.stringify({ hasEconomyDefinition: runtime.hasEconomyDefinition, runtimeEconomyPresent: runtime.runtimeEconomyPresent }));

  add("freeform ultra-small planet centred on the origin: projection freeform/aspect 2/laidOut/scale line 10 km per unit, world rectangle -30..30 x -15..15 (600 x 300 km nominal; flat measure 600 x ~303.5 km), plain-sea background, customRegions and customCities on",
    sameJson(runtime.projection, { type: "freeform", aspect: 2, laidOut: true, scale: { from: [0, 0], to: [1, 0], km: 10 } })
      && sameJson(runtime.background, { kind: "plain" }) && runtime.customRegions === true && runtime.customCities === true
      && map.measure.flat === true && map.measure.scaleKmPerDegree === 10 && map.measure.worldWidthKm === 600 && map.measure.worldHeightKm === 300,
    JSON.stringify({ projection: runtime.projection, background: runtime.background, customRegions: runtime.customRegions, customCities: runtime.customCities, measure: map.measure }));

  add("polities: Redland and Blueland only in the new-game country picker (#c94f4f / #4f7fc9, aliases and notes); no stock countries",
    sameJson(runtime.ownerCodes, ["Blueland", "Redland"]) && sameJson(scn.ownerCodes, ["Blueland", "Redland"])
      && sameJson(servedColors, { Redland: [201, 79, 79], Blueland: [79, 127, 201] })
      && map.polityColorHex.Redland === "#c94f4f" && map.polityColorHex.Blueland === "#4f7fc9"
      && POLITY_ORDER.every((name) => verification.map.polityColors[name] !== null)
      && verification.isolated.library.listed === true && verification.isolated.library.listedName === "Tiny Planet Test Range",
    JSON.stringify({ ownerCodes: runtime.ownerCodes, colors: servedColors, polityColorHex: map.polityColorHex }));

  add("polity records keep names, aliases, notes, status active and colours",
    POLITY_ORDER.every((name) => {
      const expected = name === "Redland"
        ? { code: "RED", hex: "#c94f4f", aliases: ["Redland", "Redland Republic"] }
        : { code: "BLU", hex: "#4f7fc9", aliases: ["Blueland", "Blueland Federation"] };
      const record = verification.bundle.polityOverrides?.[name];
      return record && record.code === expected.code && record.name === name && record.color === expected.hex
        && record.status === "active" && sameJson(record.aliases, expected.aliases) && typeof record.note === "string" && record.note.length > 20;
    })
      && sameJson(verification.bundle.regionOwnershipOverrides, { "RED-W": "Redland", "RED-E": "Redland", "BLU-W": "Blueland", "BLU-E": "Blueland" }),
    JSON.stringify({ polityOverrides: verification.bundle.polityOverrides, regionOwnershipOverrides: verification.bundle.regionOwnershipOverrides }));

  // ---- map facts (bundle and served) ----------------------------------------
  add("MapFacts on the served map: 5 regions = 4 land + 1 sea, 3 land borders, 4 coastal land regions",
    servedFacts.stats.regionCount === 5 && servedFacts.stats.landCount === 4 && servedFacts.stats.waterCount === 1
      && servedFacts.stats.coastalLandCount === 4 && servedFacts.stats.landAdjacencyPairs === 3
      && sameJson(servedFacts.regionIds, ["BLU-E", "BLU-W", "OCEAN", "RED-E", "RED-W"]),
    JSON.stringify(servedFacts.stats));

  add("land adjacency is the chain RED-W–RED-E–BLU-W–BLU-E; OCEAN touches all four land regions and has no land neighbours; all land regions coastal",
    sameJson(servedFacts.regions["RED-W"].neighbours, ["RED-E"]) && sameJson(servedFacts.regions["RED-E"].neighbours, ["BLU-W", "RED-W"])
      && sameJson(servedFacts.regions["BLU-W"].neighbours, ["BLU-E", "RED-E"]) && sameJson(servedFacts.regions["BLU-E"].neighbours, ["BLU-W"])
      && servedFacts.regions.OCEAN.neighbours.length === 0
      && ["RED-W", "RED-E", "BLU-W", "BLU-E"].every((id) => sameJson(servedFacts.regions[id].seaNeighbours, ["OCEAN"]) && servedFacts.regions[id].coastal === true)
      && servedFacts.regions.OCEAN.seaNeighbours.length === 0 && servedFacts.regions.OCEAN.coastal === false,
    JSON.stringify({ landAdjacency: Object.fromEntries(["RED-W", "RED-E", "BLU-W", "BLU-E"].map((id) => [id, servedFacts.regions[id].neighbours])), seaNeighbours: Object.fromEntries(["RED-W", "RED-E", "BLU-W", "BLU-E"].map((id) => [id, servedFacts.regions[id].seaNeighbours])) }));

  add("region names, owners and types: Redland owns RED-W/RED-E, Blueland owns BLU-W/BLU-E, OCEAN is unowned sea; gid0 empty everywhere",
    sameJson(servedFacts.regions["RED-W"].name, "Redland West") && servedFacts.regions["RED-W"].owner === "Redland" && servedFacts.regions["RED-W"].typeId === "land"
      && servedFacts.regions["RED-E"].name === "Redland East" && servedFacts.regions["RED-E"].owner === "Redland"
      && servedFacts.regions["BLU-W"].name === "Blueland West" && servedFacts.regions["BLU-W"].owner === "Blueland"
      && servedFacts.regions["BLU-E"].name === "Blueland East" && servedFacts.regions["BLU-E"].owner === "Blueland"
      && servedFacts.regions.OCEAN.name === "Open Ocean" && servedFacts.regions.OCEAN.owner === "" && servedFacts.regions.OCEAN.typeId === "sea" && servedFacts.regions.OCEAN.isWater === true
      && servedRegions.features.every((feature) => (feature.properties.gid0 ?? "") === ""),
    JSON.stringify(Object.fromEntries(servedFacts.regionIds.map((id) => [id, { name: servedFacts.regions[id].name, owner: servedFacts.regions[id].owner, typeId: servedFacts.regions[id].typeId }]))));

  add("island area is sane and the four land regions plus the ocean hole tile the 600 x 300 km world rectangle exactly (flat-sheet measure: world rectangle 182,092 km², island 18,760 km², ocean 163,332 km²)",
    ["RED-W", "RED-E", "BLU-W", "BLU-E"].every((id) => servedFacts.regions[id].areaKm2 > 2500 && servedFacts.regions[id].areaKm2 < 9000)
      && map.totalLandAreaKm2 > 16000 && map.totalLandAreaKm2 < 28000 && map.oceanAreaKm2 > 140000
      && Math.abs(servedFacts.regions.OCEAN.areaKm2 + map.totalLandAreaKm2 - map.worldRectAreaKm2) < 1
      && sameJson(servedFacts.regions.OCEAN.bounds, { west: -30, south: -15, east: 30, north: 15 })
      && map.placement.maxGameMeasureDeltaKm === 0,
    JSON.stringify({ areasKm2: map.areasKm2, totalLandAreaKm2: map.totalLandAreaKm2, oceanAreaKm2: map.oceanAreaKm2, areaSumKm2: map.areaSumKm2, worldRectAreaKm2: map.worldRectAreaKm2 }));

  add("the only cross-country land border is RED-E–BLU-W; the served map matches the bundle MapFacts (fingerprint, adjacency, sea links, areas, ports)",
    sameJson(map.crossCountryLandBorders, ["BLU-W|RED-E"]) && runtime.servedMapMatchesBundle === true && runtime.fingerprintMatches === true
      && sameJson(runtime.servedMap.adjacency, map.adjacency) && sameJson(runtime.servedMap.seaNeighbours, map.seaNeighbours) && sameJson(runtime.servedMap.areasKm2, map.areasKm2),
    JSON.stringify({ crossCountryLandBorders: map.crossCountryLandBorders, fingerprint: buildFacts.fingerprint, servedFingerprint: runtime.recomputedFingerprint }));

  // ---- cities and ports ------------------------------------------------------
  add("4 cities: Redport and Redford (Redland, RED-W/RED-E), Bluehaven and Bluestone (Blueland, BLU-W/BLU-E); Redport and Bluehaven capitals; tier 2; 250k–600k people; all inside the island",
    cityRows.length === 4 && sameJson(cityRows.map((row) => row.city).sort(), ["Bluehaven", "Bluestone", "Redford", "Redport"])
      && sameJson(cityRows.filter((row) => row.capital).map((row) => row.city).sort(), ["Bluehaven", "Redport"])
      && ["Redport", "Redford"].every((name) => cityRow(name)?.country === "Redland") && ["Bluehaven", "Bluestone"].every((name) => cityRow(name)?.country === "Blueland")
      && ["Redport", "Redford"].every((name) => cityRow(name)?.regionId === (name === "Redport" ? "RED-W" : "RED-E"))
      && ["Bluehaven", "Bluestone"].every((name) => cityRow(name)?.regionId === (name === "Bluehaven" ? "BLU-W" : "BLU-E"))
      && cityRows.every((row) => row.tier === 2 && row.population >= 250000 && row.population <= 600000 && row.regionId && row.regionId !== "OCEAN")
      && cityRows.every((row) => row.symbol === (row.capital ? "star" : ""))
      && CITY_DEFS.every((def) => sameJson([cityRow(def.name)?.lng, cityRow(def.name)?.lat], def.coord) && cityRow(def.name)?.population === def.population && cityRow(def.name)?.tier === def.tier)
      && servedCities.features.length === 4,
    JSON.stringify(cityRows));

  add("2 port markers: redport-harbour (RED-W) and bluehaven-harbour (BLU-W), kind port, inside the coast, within 35 km of their city; MapFacts detects hasPort on RED-W and BLU-W only",
    markerRows.length === 2 && markerRows.every((row) => row.kind === "port" && row.status === "active" && row.note.length > 10)
      && markerRow("redport-harbour")?.regionId === "RED-W" && markerRow("redport-harbour")?.name === "Redport Harbour" && markerRow("redport-harbour")?.ownerCode === "Redland"
      && markerRow("bluehaven-harbour")?.regionId === "BLU-W" && markerRow("bluehaven-harbour")?.name === "Bluehaven Harbour" && markerRow("bluehaven-harbour")?.ownerCode === "Blueland"
      && markerRows.every((row) => row.inRegion === true && row.distanceToRegionBoundaryKm > 0 && row.distanceToRegionBoundaryKm <= 6)
      && kmBetween([markerRow("redport-harbour")?.lng ?? 0, markerRow("redport-harbour")?.lat ?? 0], [cityRow("Redport")?.lng ?? 9e9, cityRow("Redport")?.lat ?? 9e9]) <= 35
      && kmBetween([markerRow("bluehaven-harbour")?.lng ?? 0, markerRow("bluehaven-harbour")?.lat ?? 0], [cityRow("Bluehaven")?.lng ?? 9e9, cityRow("Bluehaven")?.lat ?? 9e9]) <= 35
      && sameJson(map.portRegions, ["BLU-W", "RED-W"]) && servedFacts.regions["RED-W"].hasPort === true && servedFacts.regions["BLU-W"].hasPort === true
      && servedFacts.regions["RED-E"].hasPort === false && servedFacts.regions["BLU-E"].hasPort === false,
    JSON.stringify({ markers: markerRows, portRegions: map.portRegions }));

  add("all 46 placed points (2 ports, 4 cities, 40 units) have distinct coordinates and are at least 1.5 km apart; distances agree with the game's own freeform measure",
    map.placement.placedFeatures === 46 && map.placement.markers === 2 && map.placement.cities === 4 && map.placement.units === 40
      && map.placement.duplicateCoordinates === 0 && map.placement.minSeparationKm >= 1.5 && map.placement.maxGameMeasureDeltaKm === 0,
    JSON.stringify(map.placement));

  // ---- unit roster -----------------------------------------------------------
  add("40 units = 16 land + 24 naval; 8 land + 12 ships per side; Redland and Blueland only; unique ids and names",
    served.length === 40 && land.length === 16 && ships.length === 24
      && POLITY_ORDER.every((name) => land.filter((unit) => unit.ownerCode === name).length === 8 && ships.filter((unit) => unit.ownerCode === name).length === 12)
      && served.every((unit) => POLITY_ORDER.includes(unit.ownerCode))
      && new Set(served.map((unit) => unit.id)).size === 40 && new Set(served.map((unit) => unit.name)).size === 40
      && sameJson([...new Set(served.map((unit) => unit.id))].sort(), [...Object.keys(EXPECTED_LAND), ...Object.keys(EXPECTED_SHIPS)].sort()),
    JSON.stringify({ total: served.length, land: land.length, ships: ships.length, byOwner: verification.units.byOwner }));

  add("every unit is idle at strength 100 with a note and composition, source scenario, its own regionId, and no committedTo / pending orders; the served units equal the authored bundle units",
    served.every((unit) => unit.status === "idle" && unit.strength === 100 && unit.source === "scenario" && unit.composition.length > 0 && unit.note.length > 0)
      && served.every((unit) => !unit.hasCommittedTo) && !served.some((unit) => Object.hasOwn(unit, "committedTo"))
      && served.every((unit) => unit.regionId === (EXPECTED_LAND[unit.id]?.[4] ?? "OCEAN"))
      && runtime.raw.pendingUnitOrders === 0 && runtime.normalizedWorld.pendingUnitOrders === 0
      && sameJson([...served].sort((a, b) => a.id.localeCompare(b.id)), [...authored].sort((a, b) => a.id.localeCompare(b.id))),
    JSON.stringify({ statuses: [...new Set(served.map((unit) => unit.status))], strengths: [...new Set(served.map((unit) => unit.strength))], committedToCount: served.filter((unit) => unit.hasCommittedTo).length }));

  // ---- land order of battle ---------------------------------------------------
  const landRows = land.map((unit) => {
    const expected = EXPECTED_LAND[unit.id];
    return { id: unit.id, owner: unit.ownerCode, type: unit.type, echelon: unit.echelon, maneuverClass: unit.maneuverClass, regionId: unit.regionId, ok: Boolean(expected) && unit.ownerCode === expected[0] && unit.type === expected[1] && unit.echelon === expected[2] && unit.maneuverClass === expected[3] && unit.regionId === expected[4] && unit.shipClass === null && unit.hitPoints === null && unit.payload === null && unit.hasPayload === false };
  });
  add("all 16 land units carry the exact echelon and maneuverClass contract (battalions incl. irregular, armour, mechanised and artillery; one infantry brigade, one armoured division, one capital garrison per side) and no naval fields",
    landRows.length === 16 && landRows.every((row) => row.ok)
      && POLITY_ORDER.every((name) => {
        const rows = landRows.filter((row) => row.owner === name);
        const count = (echelon) => rows.filter((row) => row.echelon === echelon).length;
        return count("battalion") === 6 && count("brigade") === 1 && count("division") === 1
          && sameJson([...new Set(rows.map((row) => row.maneuverClass))].sort(), ["armour", "artillery", "garrison", "infantry", "irregular", "mechanized"]);
      }),
    JSON.stringify(landRows));

  add("land units stand inside their own land regions: Redland 7 in RED-E near the border + 1 garrison in RED-W near Redport; Blueland 7 in BLU-W near the border + 1 garrison in BLU-E near Bluestone; all ≥ 1.5 km from every city and marker",
    land.every((unit) => pointInRegion(servedRegions, unit.regionId, unit.lng, unit.lat))
      && land.filter((unit) => unit.ownerCode === "Redland" && unit.regionId === "RED-E").length === 7
      && land.filter((unit) => unit.ownerCode === "Redland" && unit.regionId === "RED-W").length === 1
      && land.filter((unit) => unit.ownerCode === "Blueland" && unit.regionId === "BLU-W").length === 7
      && land.filter((unit) => unit.ownerCode === "Blueland" && unit.regionId === "BLU-E").length === 1
      && kmBetween([servedById["red-capital-garrison"].lng, servedById["red-capital-garrison"].lat], [cityRow("Redport").lng, cityRow("Redport").lat]) <= 35
      && kmBetween([servedById["blue-capital-garrison"].lng, servedById["blue-capital-garrison"].lat], [cityRow("Bluestone").lng, cityRow("Bluestone").lat]) <= 35
      && ["Redland", "Blueland"].every((name) => {
        const border = land.filter((unit) => unit.ownerCode === name && (unit.regionId === (name === "Redland" ? "RED-E" : "BLU-W")));
        return border.length === 7 && border.every((unit) => Math.abs(unit.lng) * 10 <= 50) && Math.min(...border.map((unit) => Math.abs(unit.lng) * 10)) <= 15;
      })
      && land.every((unit) => cityRows.every((city) => kmBetween([unit.lng, unit.lat], [city.lng, city.lat]) >= 1.5))
      && land.every((unit) => markerRows.every((marker) => kmBetween([unit.lng, unit.lat], [marker.lng, marker.lat]) >= 1.5)),
    JSON.stringify({
      regionCounts: Object.fromEntries(["Redland", "Blueland"].flatMap((name) => ["RED-W", "RED-E", "BLU-W", "BLU-E"].map((regionId) => [`${name}|${regionId}`, land.filter((unit) => unit.ownerCode === name && unit.regionId === regionId).length]))),
      nearestToBorderKm: Object.fromEntries(["Redland", "Blueland"].map((name) => [name, Number(Math.min(...land.filter((unit) => unit.ownerCode === name && unit.regionId === (name === "Redland" ? "RED-E" : "BLU-W")).map((unit) => Math.abs(unit.lng) * 10)).toFixed(2))])),
      garrisons: {
        red: servedById["red-capital-garrison"] ? { kmToRedport: Number(kmBetween([servedById["red-capital-garrison"].lng, servedById["red-capital-garrison"].lat], [cityRow("Redport").lng, cityRow("Redport").lat]).toFixed(1)) } : null,
        blue: servedById["blue-capital-garrison"] ? { kmToBluestone: Number(kmBetween([servedById["blue-capital-garrison"].lng, servedById["blue-capital-garrison"].lat], [cityRow("Bluestone").lng, cityRow("Bluestone").lat]).toFixed(1)) } : null,
      },
    }));

  // ---- fleets -----------------------------------------------------------------
  const shipRows = ships.map((unit) => ({
    id: unit.id, owner: unit.ownerCode, type: unit.type, shipClass: unit.shipClass, maneuverClass: unit.maneuverClass, echelon: unit.echelon,
    regionId: unit.regionId, lng: unit.lng, lat: unit.lat, hitPoints: unit.hitPoints, maxHitPoints: unit.maxHitPoints, payload: unit.payload,
  }));
  const classesByOwner = Object.fromEntries(POLITY_ORDER.map((name) => [name, ships.filter((unit) => unit.ownerCode === name).map((unit) => unit.shipClass).sort()]));
  add("24 ships: all 12 classes exactly once per side (carrier, arsenal-cruiser, cruiser, destroyer, frigate, attack-submarine, cruise-submarine, ballistic-submarine, replenishment-ship, uav-carrier, helicopter-carrier, lst), type naval, maneuverClass naval, no echelon",
    ships.length === 24
      && POLITY_ORDER.every((name) => sameJson(classesByOwner[name], [...SHIP_CLASS_ORDER].sort()))
      && ships.every((unit) => unit.type === "naval" && unit.maneuverClass === "naval" && unit.echelon === null && unit.regionId === "OCEAN"),
    JSON.stringify({ classesByOwner, type: [...new Set(ships.map((unit) => unit.type))], maneuverClass: [...new Set(ships.map((unit) => unit.maneuverClass))] }));

  add("all 24 ships are in open water: regionId OCEAN, inside the OCEAN polygon, outside the island and outside every land region, within world -30..30 x -15..15; Redland mostly south (10) / west (3), Blueland mostly north (10) / east (3)",
    ships.every((unit) => unit.regionId === "OCEAN" && pointInRegion(servedRegions, "OCEAN", unit.lng, unit.lat) && !pointInAnyLand(servedRegions, unit.lng, unit.lat)
      && unit.lng >= -30 && unit.lng <= 30 && unit.lat >= -15 && unit.lat <= 15)
      && ships.filter((unit) => unit.ownerCode === "Redland").every((unit) => unit.lat < -3 || unit.lng < -23)
      && ships.filter((unit) => unit.ownerCode === "Blueland").every((unit) => unit.lat > 3 || unit.lng > 23)
      && ships.filter((unit) => unit.ownerCode === "Redland" && unit.lat < -3).length === 10
      && ships.filter((unit) => unit.ownerCode === "Redland" && unit.lng < -23).length === 3
      && ships.filter((unit) => unit.ownerCode === "Blueland" && unit.lat > 3).length === 10
      && ships.filter((unit) => unit.ownerCode === "Blueland" && unit.lng > 23).length === 3,
    JSON.stringify({ red: { south: ships.filter((unit) => unit.ownerCode === "Redland" && unit.lat < -3).length, west: ships.filter((unit) => unit.ownerCode === "Redland" && unit.lng < -23).length }, blue: { north: ships.filter((unit) => unit.ownerCode === "Blueland" && unit.lat > 3).length, east: ships.filter((unit) => unit.ownerCode === "Blueland" && unit.lng > 23).length }, positions: Object.fromEntries(ships.map((unit) => [unit.id, [unit.lng, unit.lat]])) }));

  add("every ship carries its class max hit points (hitPoints = maxHitPoints) and the exact expected payload, respecting class capacity and ballistic-OR-cruise exclusivity",
    ships.every((unit) => {
      const expected = EXPECTED_SHIPS[unit.id];
      return expected && unit.shipClass === expected[1] && unit.hitPoints === expected[2] && unit.maxHitPoints === expected[2]
        && sameJson(payloadTuple(unit.payload), expected[3]) && sameJson(Object.keys(unit.payload ?? {}).sort(), [...PAYLOAD_KEYS].sort())
        && payloadError(unit.shipClass, unit.payload) === null;
    }),
    JSON.stringify(shipRows.map((row) => ({ id: row.id, cls: row.shipClass, hp: `${row.hitPoints}/${row.maxHitPoints}`, payload: row.payload }))));

  add("payload design is demonstrated: Redland carrier air 4 + cruise 72 vs Blueland air 6 + cruise 36; Redland arsenal/ cruiser carry ballistic missiles (36/18) while Blueland's carry cruise (72/36); destroyer 2 and frigate 0.5 interceptors; submarines 18; uav-carrier 2/36; helicopter-carrier 2; attack-submarine/replenishment/lst all zero",
    sameJson(payloadTuple(servedById["red-carrier"].payload), [4, 0, 72, 0]) && sameJson(payloadTuple(servedById["blue-carrier"].payload), [6, 0, 36, 0])
      && sameJson(payloadTuple(servedById["red-arsenal-cruiser"].payload), [0, 36, 0, 4]) && sameJson(payloadTuple(servedById["blue-arsenal-cruiser"].payload), [0, 0, 72, 4])
      && sameJson(payloadTuple(servedById["red-cruiser"].payload), [0, 18, 0, 3]) && sameJson(payloadTuple(servedById["blue-cruiser"].payload), [0, 0, 36, 3])
      && ["red-destroyer", "blue-destroyer"].every((id) => sameJson(payloadTuple(servedById[id].payload), [0, 0, 0, 2]))
      && ["red-frigate", "blue-frigate"].every((id) => sameJson(payloadTuple(servedById[id].payload), [0, 0, 0, 0.5]))
      && ["red-cruise-submarine", "blue-cruise-submarine"].every((id) => sameJson(payloadTuple(servedById[id].payload), [0, 0, 18, 0]))
      && ["red-ballistic-submarine", "blue-ballistic-submarine"].every((id) => sameJson(payloadTuple(servedById[id].payload), [0, 18, 0, 0]))
      && ["red-uav-carrier", "blue-uav-carrier"].every((id) => sameJson(payloadTuple(servedById[id].payload), [2, 0, 36, 0]))
      && ["red-helicopter-carrier", "blue-helicopter-carrier"].every((id) => sameJson(payloadTuple(servedById[id].payload), [2, 0, 0, 0]))
      && ["red-attack-submarine", "blue-attack-submarine", "red-replenishment-ship", "blue-replenishment-ship", "red-lst", "blue-lst"].every((id) => sameJson(payloadTuple(servedById[id].payload), [0, 0, 0, 0])),
    JSON.stringify({ redCarrier: servedById["red-carrier"]?.payload, blueCarrier: servedById["blue-carrier"]?.payload, redArsenal: servedById["red-arsenal-cruiser"]?.payload, blueArsenal: servedById["blue-arsenal-cruiser"]?.payload }));

  // ---- schema survival through the server read path ---------------------------
  const fields = ["echelon", "maneuverClass", "shipClass", "hitPoints", "maxHitPoints", "payload", "regionId", "ownerCode", "type"];
  const normalizationDiff = served.filter((unit) => {
    const next = normalizedById[unit.id];
    if (!next) return true;
    return fields.some((key) => !sameJson(unit[key], next[key])) || unit.hasPayload !== next.hasPayload || next.hasCommittedTo !== false;
  });
  add("all optional unit fields survive the server read and the client's normalizeWorldState: echelon, maneuverClass, shipClass, hitPoints, maxHitPoints and the full payload on the served game world match the authored expectation",
    normalized.length === 40 && normalizationDiff.length === 0
      && POLITY_ORDER.every((name) => {
        const landRowsNorm = normalized.filter((unit) => unit.ownerCode === name && unit.type !== "naval");
        const shipRowsNorm = normalized.filter((unit) => unit.ownerCode === name && unit.type === "naval");
        return landRowsNorm.every((unit) => {
          const expected = EXPECTED_LAND[unit.id];
          return expected && unit.echelon === expected[2] && unit.maneuverClass === expected[3] && unit.regionId === expected[4] && unit.shipClass === null && unit.hitPoints === null && unit.payload === null && unit.hasPayload === false;
        }) && shipRowsNorm.every((unit) => {
          const expected = EXPECTED_SHIPS[unit.id];
          return expected && unit.shipClass === expected[1] && unit.maneuverClass === "naval" && unit.echelon === null && unit.hitPoints === expected[2] && unit.maxHitPoints === expected[2] && sameJson(payloadTuple(unit.payload), expected[3]) && unit.hasPayload === true && unit.regionId === "OCEAN";
        });
      })
      && normalized.filter((unit) => unit.type === "naval" && unit.shipClass).length === 24
      && normalized.filter((unit) => unit.type !== "naval" && unit.echelon).length === 16,
    JSON.stringify({ servedUnits: served.length, normalizedUnits: normalized.length, normalizationDiff: normalizationDiff.map((unit) => unit.id), sampleShip: normalizedById["blue-arsenal-cruiser"] ?? null, sampleLand: normalizedById["red-1st-armoured-division"] ?? null }));

  // ---- no war ----------------------------------------------------------------
  add("no starting war: zero wars, zero battlefields, zero pending unit orders, no scenario fronts and no unit committedTo; normalized world also has zero wars and battlefields",
    sameJson(runtime.raw.wars ?? [], []) && sameJson(runtime.raw.battlefields ?? [], [])
      && runtime.normalizedWorld.wars === 0 && runtime.normalizedWorld.battlefields === 0 && runtime.raw.pendingUnitOrders === 0
      && runtime.raw.scenarioFronts === null && !served.some((unit) => unit.hasCommittedTo),
    JSON.stringify({ wars: runtime.raw.wars, battlefields: runtime.raw.battlefields, normalizedWars: runtime.normalizedWorld.wars, normalizedBattlefields: runtime.normalizedWorld.battlefields, scenarioFronts: runtime.raw.scenarioFronts }));

  // ---- server features -------------------------------------------------------
  add("isolated import and library listing serve the scenario features: fronts off (battlefields false, air and navies not disabled) and economy mode off with engine-only plan",
    verification.isolated.import.httpStatus === 201 && verification.isolated.import.scenarioId === "tiny-planet-test-range"
      && verification.isolated.library.listed === true
      && verification.isolated.import.features?.fronts?.battlefields === false
      && verification.isolated.library.listedFrontsFeature?.battlefields === false
      && verification.isolated.library.listedFrontsFeature?.air !== false && verification.isolated.library.listedFrontsFeature?.navies !== false
      && verification.isolated.import.features?.economy?.mode === "off" && verification.isolated.import.features?.economy?.plan === "engine-only"
      && verification.isolated.library.listedEconomyFeature?.mode === "off" && verification.isolated.library.listedEconomyFeature?.plan === "engine-only",
    JSON.stringify({ importFeatures: verification.isolated.import.features, listedFeatures: verification.isolated.library.listedFeatures }));

  add("new game tiny-planet-session is created from the scenario, active on the isolated server, loads with GET 200, and serves 5 regions, 4 cities, 2 markers, 40 units and both polity colours",
    verification.isolated.game.gameId === "tiny-planet-session" && verification.isolated.game.scenarioId === "tiny-planet-test-range"
      && verification.isolated.game.active === true && runtime.gameGetStatus === 200
      && runtime.regionsServed === 5 && runtime.citiesServed === 4 && runtime.markersServed.length === 2 && runtime.servedUnits.length === 40
      && sameJson(servedColors, { Redland: [201, 79, 79], Blueland: [79, 127, 201] })
      && sameJson(runtime.markersServed.map((marker) => marker.id).sort(), ["bluehaven-harbour", "redport-harbour"]),
    JSON.stringify({ game: verification.isolated.game, regionsServed: runtime.regionsServed, citiesServed: runtime.citiesServed, markersServed: runtime.markersServed.length, unitsServed: runtime.servedUnits.length }));

  add("served world rules and flags match the bundle: worldRules economy off/engine-only, plain background, freeform projection, customRegions/customCities true, ownerCodes Redland + Blueland, no economy definition or runtime economy",
    sameJson(runtime.worldRules, { schemaVersion: 1, economy: { mode: "off", plan: "engine-only" } })
      && runtime.normalizedWorld.worldRules?.schemaVersion === 1 && runtime.normalizedWorld.worldRules?.economy?.plan === "engine-only"
      && sameJson(runtime.projection, { type: "freeform", aspect: 2, laidOut: true, scale: { from: [0, 0], to: [1, 0], km: 10 } })
      && sameJson(runtime.background, { kind: "plain" }) && runtime.customRegions === true && runtime.customCities === true
      && sameJson(runtime.ownerCodes, ["Blueland", "Redland"]) && runtime.hasEconomyDefinition === false && runtime.runtimeEconomyPresent === false,
    JSON.stringify({ worldRules: runtime.worldRules, normalizedWorldRules: runtime.normalizedWorld.worldRules, projection: runtime.projection, background: runtime.background, ownerCodes: runtime.ownerCodes }));

  // ---- Stage 2 supply registry: key settlements, rules, yields, upkeep -------
  const supply = verification.supply;
  const expectedRules = { version: 1, flatCityYield: 120, startingStockOverrides: { Redland: 720, Blueland: 720 }, startingManpowerOverrides: { Redland: 8500, Blueland: 7500 } };
  const servedSupply = supply.served ?? {};
  const normalizedSupply = supply.normalized ?? {};
  const bundleKeys = supply.keys;
  const servedKeys = flattenKeySettlements({ keySettlements: servedSupply.keySettlements ?? {} });
  const normalizedKeys = flattenKeySettlements({ keySettlements: normalizedSupply.keySettlements ?? {} });
  const bundleKeyMap = supply.keySettlements ?? {};
  const servedKeyMap = servedSupply.keySettlements ?? {};
  const keyMapShapeOk = (keyMap) => Object.keys(keyMap).length === 4
    && Object.entries(keyMap).every(([regionId, rows]) => Array.isArray(rows) && rows.length === 1 && rows.every((row) => row.regionId === regionId && row.kind === "city" && row.city === row.name));
  const coordsById = (rows) => Object.fromEntries(rows.map((row) => [row.id, [row.lng, row.lat]]));
  const keyCoordsMatchCities = bundleKeys.every((row) => {
    const city = cityRows.find((entry) => entry.city === row.city);
    return Boolean(city) && city.lng === row.lng && city.lat === row.lat && city.regionId === row.regionId;
  });
  const keyOwnerMatchesRegion = bundleKeys.every((row) => servedFacts.regions[row.regionId]?.owner === row.ownerCode);

  add("key settlements: all 4 cities as one key per region — Redport (RED-W, admin, 540,000), Redford (RED-E, 310,000), Bluehaven (BLU-W, admin, 470,000), Bluestone (BLU-E, 280,000); ids key-<cityId>, ownerCode Redland/Blueland, city coordinates; identical in bundle, served game world and normalizeWorldState",
    bundleKeys.length === 4 && EXPECTED_KEYS.length === 4
      && keySignature(bundleKeys) === expectedKeySignature
      && keySignature(servedKeys) === expectedKeySignature
      && keySignature(normalizedKeys) === expectedKeySignature
      && keyMapShapeOk(bundleKeyMap) && keyMapShapeOk(servedKeyMap)
      && keyCoordsMatchCities && keyOwnerMatchesRegion
      && sameJson(coordsById(servedKeys), coordsById(bundleKeys))
      && sameJson(coordsById(normalizedKeys), coordsById(bundleKeys))
      && bundleKeys.filter((row) => row.administrative).length === 2
      && POLITY_ORDER.every((name) => bundleKeys.filter((row) => row.ownerCode === name).length === 2),
    JSON.stringify({
      count: bundleKeys.length,
      regions: Object.keys(bundleKeyMap).length,
      keys: bundleKeys.map((row) => `${row.id}:${row.name}@${row.regionId}${row.administrative ? "*" : ""}(${row.population},${row.ownerCode})`),
      servedMatchesBundle: keySignature(servedKeys) === keySignature(bundleKeys),
      normalizedMatchesBundle: keySignature(normalizedKeys) === keySignature(bundleKeys),
      coordsMatchCities: keyCoordsMatchCities,
      ownerMatchesRegion: keyOwnerMatchesRegion,
      adminCount: bundleKeys.filter((row) => row.administrative).length,
    }));

  const rulesExact = (rules) => sameJson(rules, expectedRules);
  // normalizeWorldState merges the rules onto canonical defaults, so the
  // normalized world is checked for meaning rather than for the raw shape.
  const sameMap = (a, b) => sameJson(
    Object.entries(a ?? {}).sort(([left], [right]) => left.localeCompare(right)),
    Object.entries(b ?? {}).sort(([left], [right]) => left.localeCompare(right)),
  );
  const rulesSemantic = (rules) => Boolean(rules) && typeof rules === "object"
    && Number(rules.version ?? 1) === 1 && Number(rules.flatCityYield) === 120
    && sameMap(rules.startingStockOverrides, { Redland: 720, Blueland: 720 })
    && sameMap(rules.startingManpowerOverrides, { Redland: 8500, Blueland: 7500 });
  const stockMatches = (report) => POLITY_ORDER.every((name) => {
    const actual = report?.polities?.[name];
    const expected = EXPECTED_SUPPLY[name];
    return Boolean(actual) && actual.stock === expected.stock && actual.cap === expected.cap
      && actual.stockDerived === Math.round(expected.dailyYield * 3) && actual.stockOverride === 720
      && actual.stock === 720 && actual.manpowerOverride === expected.manpower
      && actual.manpower === expected.manpower;
  });
  add("supply rules: world.supplyRules is exactly { version: 1, flatCityYield: 120, startingStockOverrides: { Redland: 720, Blueland: 720 }, startingManpowerOverrides: { Redland: 8500, Blueland: 7500 } } in the bundle and served world (the normalized world keeps flat yield 120 and both overrides); starting stock 720 each (override, also 3 x 240), cap 720, manpower pools 8,500 / 7,500",
    rulesExact(supply.rules) && rulesExact(servedSupply.supplyRules) && rulesSemantic(normalizedSupply.supplyRules)
      && stockMatches(supply.bundle) && stockMatches(servedSupply.report) && stockMatches(normalizedSupply.report),
    JSON.stringify({
      bundle: supply.rules,
      served: servedSupply.supplyRules,
      normalized: normalizedSupply.supplyRules,
      stock: Object.fromEntries(POLITY_ORDER.map((name) => [name, { yield: supply.bundle.polities[name]?.dailyYield, stockDerived: supply.bundle.polities[name]?.stockDerived, stockOverride: supply.bundle.polities[name]?.stockOverride, stock: supply.bundle.polities[name]?.stock, cap: supply.bundle.polities[name]?.cap, manpower: supply.bundle.polities[name]?.manpower }])),
    }));

  const supplyNumbersMatch = (report) => POLITY_ORDER.every((name) => {
    const actual = report?.polities?.[name];
    const expected = EXPECTED_SUPPLY[name];
    if (!actual) return false;
    return actual.cityCount === expected.cityCount && actual.cityYield === expected.cityYield
      && actual.facilityCount === expected.facilityCount && actual.facilityYield === expected.facilityYield
      && actual.dailyYield === expected.dailyYield && actual.dailyYield === actual.cityYield + actual.facilityYield
      && actual.manpower === expected.manpower && actual.manpowerContribution === expected.manpower;
  });
  add("computed daily yield and manpower match the contract on the bundle, served and normalized worlds: 240 each side (2 cities x flat 120, no facilities, no economy definition) against upkeep 240; manpower 8,500 (Redland, pop 850,000) and 7,500 (Blueland, pop 750,000)",
    supplyNumbersMatch(supply.bundle) && supplyNumbersMatch(servedSupply.report) && supplyNumbersMatch(normalizedSupply.report),
    JSON.stringify(Object.fromEntries(POLITY_ORDER.map((name) => {
      const actual = supply.bundle.polities[name];
      return [name, {
        cities: actual?.cityCount,
        cityYield: actual?.cityYield,
        facilityYield: actual?.facilityYield,
        facilityByType: actual?.facilityByType,
        dailyYield: actual?.dailyYield,
        upkeep: actual?.upkeep,
        net: actual?.net,
        population: actual?.population,
        manpower: actual?.manpower,
        expected: EXPECTED_SUPPLY[name],
        servedEqual: servedSupply.report?.polities?.[name]?.dailyYield === actual?.dailyYield && servedSupply.report?.polities?.[name]?.manpower === actual?.manpower,
        normalizedEqual: normalizedSupply.report?.polities?.[name]?.dailyYield === actual?.dailyYield && normalizedSupply.report?.polities?.[name]?.manpower === actual?.manpower,
      }];
    }))));

  const upkeepMatches = (report) => {
    if (!report) return false;
    const expectedUnitUpkeep = {
      "red-1st-rifles": 10, "red-border-irregulars": 8, "red-1st-armoured": 16, "red-2nd-mechanised": 15,
      "red-3rd-brigade": 30, "red-1st-armoured-division": 144, "red-7th-artillery": 12, "red-capital-garrison": 5,
    };
    return POLITY_ORDER.every((name) => {
      const polity = report.polities?.[name];
      if (!polity || polity.upkeep !== 240) return false;
      const landUnits = polity.units.filter((unit) => unit.type !== "naval");
      const navalUnits = polity.units.filter((unit) => unit.type === "naval");
      if (landUnits.length !== 8 || navalUnits.length !== 12) return false;
      if (!landUnits.every((unit) => unit.upkeep > 0) || !navalUnits.every((unit) => unit.upkeep === 0)) return false;
      if (name === "Redland") {
        return Object.entries(expectedUnitUpkeep).every(([id, upkeep]) => polity.units.find((unit) => unit.id === id)?.upkeep === upkeep);
      }
      return true;
    });
  };
  add("computed daily upkeep matches the contract on the bundle, served and normalized worlds: 240 per side (battalions 10/8/16/15, brigade 30, armoured division 144, artillery 12, garrison 5 = 240; all 12 ships per side cost 0); net 0",
    upkeepMatches(supply.bundle) && upkeepMatches(servedSupply.report) && upkeepMatches(normalizedSupply.report),
    JSON.stringify(Object.fromEntries(POLITY_ORDER.map((name) => {
      const actual = supply.bundle.polities[name];
      return [name, { upkeep: actual?.upkeep, net: actual?.net, expected: EXPECTED_SUPPLY[name].upkeep, units: actual?.units.filter((unit) => unit.type !== "naval").map((unit) => `${unit.id}:${unit.upkeep}`), navalUpkeep: actual?.units.filter((unit) => unit.type === "naval").reduce((sum, unit) => sum + unit.upkeep, 0) }];
    }))));

  function cityRow(name) {
    return cityRows.find((row) => row.city === name) ?? null;
  }
  function markerRow(id) {
    return markerRows.find((row) => row.id === id) ?? null;
  }

  return checks;
};

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
const built = await buildScenario();
let written = null;
if (!VERIFY_ONLY) {
  written = writeBuild(built);
  console.log(`[build] bundle ${BUNDLE_PATH} (${written.bundleBytes} bytes)`);
  console.log(`[build] map ${built.facts.fingerprint}: ${built.facts.stats.regionCount} regions (${built.facts.stats.landCount} land, ${built.facts.stats.waterCount} sea, ${built.facts.stats.landAdjacencyPairs} land borders), ${built.facts.regionIds.filter((id) => built.facts.regions[id].hasPort).length} port regions, ${built.seed.world.markers.length} markers, ${built.citiesFC.features.length} cities, ${built.seed.world.units.length} units (${built.seed.world.units.filter((unit) => unit.type === "naval").length} ships)`);
  console.log(`[build] source files in ${path.join(OUT_DIR, "source")}`);
}
if (BUILD_ONLY && !VERIFY_ONLY) process.exit(0);

const verification = await verifyIsolated(built);
if (!written) verification.bundle.bytes = fs.statSync(BUNDLE_PATH).size;
fs.writeFileSync(VERIFICATION_PATH, `${JSON.stringify(verification, null, 2)}\n`, "utf8");
console.log(`[verify] ${verification.passed ? "PASS" : "FAIL"} — ${verification.checks.filter((check) => check.pass).length}/${verification.checks.length} checks`);
for (const check of verification.checks) {
  console.log(`${check.pass ? "  ok  " : "  FAIL"} ${check.name}${check.pass ? "" : ` :: ${check.detail ?? ""}`}`);
}
console.log(`[verify] report ${VERIFICATION_PATH}`);
if (!verification.passed) process.exitCode = 1;
