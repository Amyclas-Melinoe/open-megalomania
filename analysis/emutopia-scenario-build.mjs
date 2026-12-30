#!/usr/bin/env node
// Emutopia vs Kiwiland — real-geography modern-economy scenario.
//
// Builds, from code, a self-contained Open Historia scenario bundle
// (schema open-historia-scenario-bundle/2) for the modern industrial economy,
// then verifies it in an isolated data directory (analysis/emutopia-verify-data,
// own server on :3030). Never touches the live save, port 3000, port 3021, the
// live server on :3022 or its data directory analysis/emutopia-data.
//
// The map is real Australia (Emutopia), New Zealand (Kiwiland) and New
// Caledonia (Kaguland): 15 regions are unions of the stock region polygons in
// server/data/scenarios/default/regions.geojson (owner/gid0 AUS, NZL, NCL),
// merged with polygon-clipping. All 15 regions are "coastal".
//
//   node analysis/emutopia-scenario-build.mjs                build + verify
//   node analysis/emutopia-scenario-build.mjs --build-only   build files only
//   node analysis/emutopia-scenario-build.mjs --verify-only  verify existing bundle
//   node analysis/emutopia-scenario-build.mjs --ui           also run the headless UI probe
//   node analysis/emutopia-scenario-build.mjs --no-verify    alias for --build-only
//
// No live-save dependency: the isolated data dir is copied from
// open-megalomania/server/data minus ai-secrets.json, logs, agent and games.
//
// The script may be run from the workspace copy (C:/Python/Open Megalomania/
// analysis/) or from an identical copy in the repo's analysis/ directory.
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
const OUT_DIR = path.join(REPO, "scenarios", "emutopia-kiwiland");
const BUNDLE_PATH = path.join(OUT_DIR, "emutopia-kiwiland.bundle.json");
const VERIFICATION_PATH = path.join(OUT_DIR, "verification.json");
const DATA_DIR = path.join(WORKSPACE, "analysis", "emutopia-verify-data");
const UI_SHOTS_DIR = path.join(OUT_DIR, "ui");
const STOCK_REGIONS_CANDIDATES = [
  path.join(REPO, "server", "data", "scenarios", "default", "regions.geojson"),
  path.join(REPO, "server", "seed", "default", "regions.geojson"),
];
const PORT = 3030;
const BASE = `http://127.0.0.1:${PORT}`;
const ARGS = new Set(process.argv.slice(2));
const BUILD_ONLY = ARGS.has("--build-only") || ARGS.has("--no-verify");
const VERIFY_ONLY = ARGS.has("--verify-only");
const RUN_UI = ARGS.has("--ui");
const KEEP_SERVER = ARGS.has("--keep-server");

const load = (rel) => import(pathToFileURL(path.join(REPO, rel)).href);
const round6 = (value) => {
  const n = Number(value);
  return Math.round((n + Math.sign(n) * Number.EPSILON) * 1e6) / 1e6;
};
const round4 = (value) => Math.round(Number(value) * 1e4) / 1e4;
const nearly = (actual, expected, tolerance = 0.01) => Math.abs(Number(actual) - Number(expected)) <= tolerance;
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const START_DATE = "2016-01-01";
const FIRST_TICK_DATE = "2016-01-31";
const START_ISO = "2016-01-01T00:00:00.000Z";

// ---------------------------------------------------------------------------
// Scenario metadata
// ---------------------------------------------------------------------------
const SCENARIO = Object.freeze({
  id: "emutopia-kiwiland",
  name: "Emutopia vs Kiwiland",
  subtitle: "The Kaguland arms race",
  eyebrow: "Scenario",
  heroTitle: "Emutopia vs Kiwiland",
  heroSubtitle: "27,801,023 Emus. 5,358,100 Kiwis. Five years to decide who holds Kaguland.",
  description:
    "Five years. Two rivals. One contested archipelago. Emutopia fields a $2,099B economy and a $167B military against Kiwiland's $312B economy and $31B military, while the Cassowary Rebels have declared a breakaway state in North-East Australia. Run your factories, set your tax rate, build and expand sites, and see who can out-produce the other over Kaguland.",
  accentColor: "#3f9e8c",
  // Fronts are off for this scenario: land war is fought by the operational
  // formations (contact, engagements, site capture), never by the front
  // engine. Air and navies stay on so aircraft and fleets can still be raised.
  features: { economy: { mode: "constrained", plan: "engine-only" }, fronts: { battlefields: false } },
  countryNameOverrides: {},
  playerCountry: "Emutopia",
});
const FEATURES = { economy: { mode: "constrained", plan: "engine-only" }, fronts: { battlefields: false } };
const WORLD_RULES = { schemaVersion: 1, economy: { mode: "constrained", plan: "engine-only" } };

// ---------------------------------------------------------------------------
// Polities (flat colours)
// ---------------------------------------------------------------------------
const POLITIES = Object.freeze({
  Emutopia: {
    code: "EMU",
    name: "Emutopia",
    color: [86, 156, 110],
    hex: "#569c6e",
    note: "The Australian continent. 27,801,023 Emus, a $2,099B economy and a $167B military; the Cassowary Rebels have broken away with North-East Australia.",
    aliases: ["Emutopia", "Emu Republic"],
  },
  Kiwiland: {
    code: "KIW",
    name: "Kiwiland",
    color: [72, 124, 190],
    hex: "#487cbe",
    note: "The New Zealand islands. 5,358,100 Kiwis, a $312B economy and a $31B military; five years into an arms race over Kaguland.",
    aliases: ["Kiwiland", "Kiwiland Commonwealth"],
  },
  Kaguland: {
    code: "KAG",
    name: "Kaguland",
    color: [214, 132, 70],
    hex: "#d68446",
    note: "The contested New Caledonian archipelago between the two rivals: three provinces, a small open economy and a strategic anchorage both neighbours covet.",
    aliases: ["Kaguland", "Kaguland Islands"],
  },
  "Cassowary Rebels": {
    code: "CSW",
    name: "Cassowary Rebels",
    color: [232, 198, 42],
    hex: "#e8c62a",
    note: "The Cassowary Free Front's breakaway state in north-east Australia: the rainforest and reef coast around Cairns and Townsville, in open rebellion against Emutopia.",
    aliases: ["Cassowary Rebels", "Cassowary Free Front", "Cassowary Republic"],
  },
});
const POLITY_ORDER = ["Emutopia", "Kiwiland", "Kaguland", "Cassowary Rebels"];
const COLOR_OVERRIDES = Object.fromEntries(POLITY_ORDER.map((name) => [name, [...POLITIES[name].color]]));
const PALETTE = Object.fromEntries(POLITY_ORDER.map((name) => [name, [...POLITIES[name].color]]));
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
// Real map: 15 regions built by unioning stock region polygons from the
// default regions GeoJSON (AUS, NZL, NCL). Every region is "coastal".
// ---------------------------------------------------------------------------
const REGION_TYPES = [
  {
    id: "land", name: "Land", opacity: 0.55, unownedOpacity: 0.25, zIndex: 1,
    strokeWidth: 1.5, strokeColor: [0, 0, 0], strokeOpacity: 1, overrideColor: null,
    pathfindingSpeed: 1, interactable: true, showToDefaultPrompt: true, passable: true,
    includedInLabels: true, zoomSettings: [{ minZoom: 0, maxZoom: 24 }], water: false,
  },
  {
    id: "coastal", name: "Coastal", opacity: 0.55, unownedOpacity: 0.25, zIndex: 2,
    strokeWidth: 1.5, strokeColor: [0, 0, 0], strokeOpacity: 1, overrideColor: null,
    pathfindingSpeed: 1, interactable: true, showToDefaultPrompt: true, passable: true,
    includedInLabels: true, zoomSettings: [{ minZoom: 0, maxZoom: 24 }], water: false,
  },
];

// `stockIds` are ids in server/data/scenarios/default/regions.geojson.
// Dropped stock areas: AUS.1_1 (Ashmore and Cartier), AUS.3_1 (Coral Sea
// Islands), NZL.4_1 (Chatham Islands), NZL.10_1 (Northern Islands) and
// NZL.13_1 (Southern Islands).
const REGION_DEFS = [
  { id: "EMU-WA", name: "Western Australia", owner: "Emutopia", stockIds: ["AUS.11_1"] },
  { id: "EMU-NT", name: "Northern Territory", owner: "Emutopia", stockIds: ["AUS.6_1"] },
  { id: "EMU-SA", name: "South Australia", owner: "Emutopia", stockIds: ["AUS.8_1"] },
  { id: "EMU-QLD", name: "Queensland", owner: "Emutopia", stockIds: ["AUS.7_1"], split: "south" },
  { id: "CSW-NE", name: "North-East Australia", owner: "Cassowary Rebels", stockIds: ["AUS.7_1"], split: "north" },
  { id: "EMU-NSW", name: "New South Wales", owner: "Emutopia", stockIds: ["AUS.5_1", "AUS.2_1", "AUS.4_1"] },
  { id: "EMU-VIC", name: "Victoria", owner: "Emutopia", stockIds: ["AUS.10_1"] },
  { id: "EMU-TAS", name: "Tasmania", owner: "Emutopia", stockIds: ["AUS.9_1"] },
  { id: "KIW-NA", name: "Northland – Auckland", owner: "Kiwiland", stockIds: ["NZL.11_1", "NZL.1_1"] },
  { id: "KIW-WB", name: "Waikato – Bay of Plenty", owner: "Kiwiland", stockIds: ["NZL.17_1", "NZL.2_1", "NZL.5_1"] },
  { id: "KIW-LN", name: "Taranaki – Wellington", owner: "Kiwiland", stockIds: ["NZL.15_1", "NZL.7_1", "NZL.6_1", "NZL.18_1"] },
  { id: "KIW-CS", name: "Canterbury – West Coast", owner: "Kiwiland", stockIds: ["NZL.16_1", "NZL.9_1", "NZL.8_1", "NZL.19_1", "NZL.3_1"] },
  { id: "KIW-SL", name: "Otago – Southland", owner: "Kiwiland", stockIds: ["NZL.12_1", "NZL.14_1"] },
  { id: "KAG-N", name: "Nord (Driftwood Landing)", owner: "Kaguland", stockIds: ["NCL.2_1"] },
  { id: "KAG-S", name: "Sud (Reefwatch)", owner: "Kaguland", stockIds: ["NCL.3_1"] },
  { id: "KAG-I", name: "Kagu Isles", owner: "Kaguland", stockIds: ["NCL.1_1"] },
];
const REGION_BY_ID = Object.fromEntries(REGION_DEFS.map((region) => [region.id, region]));
const REGION_IDS = REGION_DEFS.map((region) => region.id).sort();
const EXPECTED_FINGERPRINT = "mf1-1x1kghu1p8jiqa";
// Northern Queensland above this latitude is the Cassowary Rebels' North-East
// Australia; everything south of it stays Emutopia's Queensland.
const NORTH_EAST_CUT_LAT = -20.5;

// Exact expected land adjacency after the unions (derived from the stock
// geometry: Australia's state borders, the North/South Island groups, and
// Grande Terre's Nord/Sud border).
const EXPECTED_NEIGHBOURS = {
  "EMU-WA": ["EMU-NT", "EMU-SA"],
  "EMU-NT": ["CSW-NE", "EMU-QLD", "EMU-SA", "EMU-WA"],
  "EMU-SA": ["EMU-NSW", "EMU-NT", "EMU-QLD", "EMU-VIC", "EMU-WA"],
  "EMU-QLD": ["CSW-NE", "EMU-NSW", "EMU-NT", "EMU-SA"],
  "CSW-NE": ["EMU-NT", "EMU-QLD"],
  "EMU-NSW": ["EMU-QLD", "EMU-SA", "EMU-VIC"],
  "EMU-VIC": ["EMU-NSW", "EMU-SA"],
  "EMU-TAS": [],
  "KIW-NA": ["KIW-WB"],
  "KIW-WB": ["KIW-LN", "KIW-NA"],
  "KIW-LN": ["KIW-WB"],
  "KIW-CS": ["KIW-SL"],
  "KIW-SL": ["KIW-CS"],
  "KAG-N": ["KAG-S"],
  "KAG-S": ["KAG-N"],
  "KAG-I": [],
};
const EXPECTED_ADJACENCY_PAIRS = Object.values(EXPECTED_NEIGHBOURS).reduce((sum, list) => sum + list.length, 0) / 2;

// Economy site capacities per region, exactly per §1 of
// analysis/war-economy-followups.md. Types not listed have zero capacity.
const EXPECTED_REGION_SITES = {
  "EMU-WA": { office: 70, welfare: 14, power: 2, metal_mine: 2, onshore_rig: 1 },
  "EMU-NT": { office: 55, welfare: 12, power: 2, rare_mine: 1 },
  "EMU-SA": { office: 55, welfare: 10, power: 1, metal_mine: 1, onshore_rig: 1 },
  "EMU-QLD": { office: 120, welfare: 24, power: 2, factory: 10, metal_mine: 1, offshore_rig: 1 },
  "EMU-NSW": { office: 130, welfare: 26, power: 2, factory: 6 },
  "EMU-VIC": { office: 100, welfare: 18, power: 1, factory: 6 },
  "EMU-TAS": { office: 40, welfare: 8, power: 1, metal_mine: 1 },
  "KIW-NA": { office: 38, welfare: 8, power: 1, factory: 4 },
  "KIW-WB": { office: 24, welfare: 5, power: 1, metal_mine: 1 },
  "KIW-LN": { office: 22, welfare: 4, onshore_rig: 1 },
  "KIW-CS": { office: 18, welfare: 3, power: 1, factory: 2 },
  "KIW-SL": { office: 10, welfare: 2, rare_mine: 1 },
  "KAG-N": { office: 1, welfare: 1, factory: 1 },
  "KAG-S": { office: 1, welfare: 1, power: 1 },
  "KAG-I": { welfare: 1, offshore_rig: 0.5 },
  "CSW-NE": { office: 10, welfare: 2, power: 1, factory: 1 },
};
// Number of authored sites per region. Most regions have one site per type;
// NSW (7: Sydney plus Canberra's office/welfare/power) and CSW-NE (6: Cairns
// and Townsville) carry multiple sites of the same type.
const EXPECTED_REGION_SITE_COUNTS = {
  "EMU-WA": 5, "EMU-NT": 4, "EMU-SA": 5, "EMU-QLD": 6, "CSW-NE": 6, "EMU-NSW": 7, "EMU-VIC": 4, "EMU-TAS": 4,
  "KIW-NA": 4, "KIW-WB": 4, "KIW-LN": 3, "KIW-CS": 4, "KIW-SL": 3,
  "KAG-N": 3, "KAG-S": 3, "KAG-I": 2,
};
const SITE_TYPE_ORDER = ["office", "welfare", "power", "factory", "metal_mine", "rare_mine", "onshore_rig", "offshore_rig"];

const polygonsOf = (geometry) => {
  if (geometry?.type === "Polygon") return [geometry.coordinates];
  if (geometry?.type === "MultiPolygon") return geometry.coordinates;
  return [];
};

const stockRegionsPath = () => {
  const found = STOCK_REGIONS_CANDIDATES.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error(`stock regions GeoJSON not found at ${STOCK_REGIONS_CANDIDATES.join(" or ")}`);
  return found;
};

// polygon-clipping lives in the repo's node_modules; resolve it from there so
// the workspace copy of this script resolves it too.
const loadPolygonClipping = async () => {
  const requireFromRepo = createRequire(path.join(REPO, "package.json"));
  const module = await import(pathToFileURL(requireFromRepo.resolve("polygon-clipping")).href);
  const clipping = module.default ?? module;
  if (typeof clipping.union !== "function") throw new Error("polygon-clipping did not expose union()");
  return clipping;
};

const cleanRing = (ring) => {
  const out = [];
  for (const point of ring) {
    const next = [round6(point[0]), round6(point[1])];
    const last = out[out.length - 1];
    if (!last || last[0] !== next[0] || last[1] !== next[1]) out.push(next);
  }
  if (out.length && (out[0][0] !== out[out.length - 1][0] || out[0][1] !== out[out.length - 1][1])) {
    out.push([out[0][0], out[0][1]]);
  }
  return out;
};

const validateGeometry = (geometry, label) => {
  const polygons = polygonsOf(geometry);
  if (!polygons.length) throw new Error(`${label}: geometry has no polygons`);
  for (const polygon of polygons) {
    if (!Array.isArray(polygon) || !polygon.length) throw new Error(`${label}: empty polygon`);
    for (const ring of polygon) {
      if (!Array.isArray(ring) || ring.length < 4) throw new Error(`${label}: ring with fewer than 4 points`);
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) throw new Error(`${label}: unclosed ring`);
      for (const point of ring) {
        if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) throw new Error(`${label}: non-finite coordinate`);
      }
    }
  }
};

const geometryFromPolygons = (rawPolygons, regionId) => {
  const polygons = rawPolygons
    .map((polygon) => polygon.map(cleanRing))
    .filter((polygon) => polygon.length && polygon[0].length >= 4);
  if (!polygons.length) throw new Error(`region ${regionId}: geometry produced no polygons`);
  const geometry = polygons.length === 1
    ? { type: "Polygon", coordinates: polygons[0] }
    : { type: "MultiPolygon", coordinates: polygons };
  validateGeometry(geometry, `region ${regionId}`);
  return geometry;
};

const unionGeometry = async (clipping, stockById, stockIds, regionId) => {
  const parts = [];
  for (const stockId of stockIds) {
    const feature = stockById.get(stockId);
    if (!feature) throw new Error(`region ${regionId}: stock feature ${stockId} not found`);
    const polygons = polygonsOf(feature.geometry);
    if (!polygons.length) throw new Error(`region ${regionId}: stock feature ${stockId} has no polygon geometry`);
    parts.push(...polygons);
  }
  const merged = parts.length === 1 ? [parts[0]] : clipping.union(parts[0], ...parts.slice(1));
  return geometryFromPolygons(merged, regionId);
};

const buildRegionsFC = async () => {
  const clipping = await loadPolygonClipping();
  const stockPath = stockRegionsPath();
  const stock = JSON.parse(fs.readFileSync(stockPath, "utf8"));
  const stockById = new Map((stock.features ?? []).map((feature) => [String(feature.properties?.id), feature]));
  // North-East Australia is the part of stock Queensland north of
  // NORTH_EAST_CUT_LAT; the rest stays Emutopia's Queensland. The rectangle's
  // east/west/north edges sit well outside the stock feature so only the
  // latitude line actually cuts it.
  let queenslandSplit = null;
  const splitQueensland = () => {
    if (queenslandSplit) return queenslandSplit;
    const feature = stockById.get("AUS.7_1");
    if (!feature) throw new Error("region EMU-QLD/CSW-NE: stock feature AUS.7_1 not found");
    const qld = polygonsOf(feature.geometry);
    if (!qld.length) throw new Error("region EMU-QLD/CSW-NE: stock Queensland has no polygons");
    const cut = [[[[100, NORTH_EAST_CUT_LAT], [160, NORTH_EAST_CUT_LAT], [160, -5], [100, -5], [100, NORTH_EAST_CUT_LAT]]]];
    queenslandSplit = {
      north: geometryFromPolygons(clipping.intersection(qld, cut), "CSW-NE"),
      south: geometryFromPolygons(clipping.difference(qld, cut), "EMU-QLD"),
    };
    return queenslandSplit;
  };
  const features = [];
  for (const region of REGION_DEFS) {
    const geometry = region.split
      ? splitQueensland()[region.split]
      : await unionGeometry(clipping, stockById, region.stockIds, region.id);
    features.push({
      type: "Feature",
      geometry,
      properties: { id: region.id, name: region.name, owner: region.owner, gid0: "", typeId: "coastal" },
    });
  }
  return { regionsFC: { type: "FeatureCollection", features }, stockPath };
};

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
const featureOfRegion = (regionsFC, regionId) => regionsFC.features.find((entry) => entry.properties.id === regionId);
const pointInRegion = (regionsFC, regionId, lng, lat) => {
  const feature = featureOfRegion(regionsFC, regionId);
  return feature ? pointInGeometry(lng, lat, feature.geometry) : false;
};
const pointInAnyRegion = (regionsFC, lng, lat) => regionsFC.features.some((feature) => pointInGeometry(lng, lat, feature.geometry));
const kmBetween = (a, b, c, d) => Math.hypot((c - a) * Math.cos(((b + d) / 2) * Math.PI / 180), d - b) * 111.32;
// Shortest distance from a point to any outer ring of a region, in km.
const distanceToRegionKm = (regionsFC, regionId, lng, lat) => {
  const feature = featureOfRegion(regionsFC, regionId);
  let best = Infinity;
  for (const polygon of polygonsOf(feature?.geometry)) {
    const ring = polygon[0];
    for (let index = 0; index < ring.length - 1; index += 1) {
      const [x1, y1] = ring[index];
      const [x2, y2] = ring[index + 1];
      const dx = x2 - x1;
      const dy = y2 - y1;
      const length2 = dx * dx + dy * dy;
      let t = length2 > 0 ? ((lng - x1) * dx + (lat - y1) * dy) / length2 : 0;
      t = Math.max(0, Math.min(1, t));
      const closest = [x1 + dx * t, y1 + dy * t];
      best = Math.min(best, kmBetween(lng, lat, closest[0], closest[1]));
    }
  }
  return best;
};
const nearestRegionDistanceKm = (regionsFC, lng, lat) => {
  let best = Infinity;
  for (const feature of regionsFC.features) {
    best = Math.min(best, distanceToRegionKm(regionsFC, feature.properties.id, lng, lat));
  }
  return best;
};

// ---------------------------------------------------------------------------
// Coordinate placement. Every site, landmark/city uses an authored preferred
// coordinate (real city locations, plausible site spots, offshore rig spots);
// if a coarse stock polygon puts a coastal city just in the water, the nearest
// interior point within a few kilometres is used. All final coordinates are
// distinct and at least ~1.5 km apart.
// ---------------------------------------------------------------------------
const usedCoords = [];
const MIN_SEPARATION_KM = 1.5;
const tooCloseToUsed = (lng, lat, separationKm = MIN_SEPARATION_KM) => usedCoords.find((entry) => kmBetween(lng, lat, entry.lng, entry.lat) < separationKm);
const candidateCoords = (preferred) => {
  const base = [round4(preferred[0]), round4(preferred[1])];
  const candidates = [base];
  const directions = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [0.7, -0.7], [-0.7, 0.7], [-0.7, -0.7], [1, 0.5], [-1, 0.5], [1, -0.5], [-1, -0.5], [0.5, 1], [-0.5, 1], [0.5, -1], [-0.5, -1]];
  for (const radius of [0.03, 0.06, 0.09, 0.12, 0.16, 0.2, 0.25, 0.3, 0.4, 0.5]) {
    for (const [dx, dy] of directions) candidates.push([round4(preferred[0] + dx * radius), round4(preferred[1] + dy * radius)]);
  }
  return candidates;
};
const placeCoord = ({ regionsFC, regionId, preferred, label, offshore = false }) => {
  const ok = (lng, lat) => {
    if (offshore) {
      if (pointInAnyRegion(regionsFC, lng, lat)) return false;
      const km = distanceToRegionKm(regionsFC, regionId, lng, lat);
      return km > 0 && km <= 45;
    }
    return pointInRegion(regionsFC, regionId, lng, lat);
  };
  const candidates = candidateCoords(preferred);
  for (const [lng, lat] of candidates) {
    if (!ok(lng, lat)) continue;
    if (tooCloseToUsed(lng, lat)) continue;
    usedCoords.push({ label, lng, lat });
    return [lng, lat];
  }
  throw new Error(`could not place ${label} in/off ${regionId}`);
};

// ---------------------------------------------------------------------------
// Economy: polities + sites (per §1 of analysis/war-economy-followups.md)
// ---------------------------------------------------------------------------
const POLITY_OPTIONS = [
  {
    polity: "Emutopia",
    population: 27801023,
    gdpPerPerson: 75500,
    treasury: 60000000000,
    taxRate: 0.28,
    stocks: { metals: 400000, rare_materials: 40000, parts: 60000, fuel: 100000 },
    equipmentStock: { "light-infantry-battalion": 3, "mbt-battalion": 2, "shell-155": 12000, "cruise-2": 18 },
  },
  {
    polity: "Kiwiland",
    population: 5358100,
    gdpPerPerson: 58200,
    treasury: 12000000000,
    taxRate: 0.28,
    stocks: { metals: 120000, rare_materials: 12000, parts: 20000, fuel: 30000 },
    equipmentStock: { "light-infantry-battalion": 2, "shell-155": 4000 },
  },
  {
    polity: "Kaguland",
    population: 1200000,
    gdpPerPerson: 4000,
    treasury: 400000000,
    taxRate: 0.15,
    stocks: { metals: 5000, rare_materials: 500, parts: 1000, fuel: 3000 },
    equipmentStock: { "light-infantry-battalion": 1, "shell-155": 500 },
  },
  {
    polity: "Cassowary Rebels",
    population: 480000,
    gdpPerPerson: 4500,
    treasury: 180000000,
    taxRate: 0.12,
    stocks: { metals: 2000, rare_materials: 200, parts: 500, fuel: 1500 },
    equipmentStock: { "light-infantry-battalion": 1, "shell-155": 250 },
  },
];

// Buildings carry an explicit owner (stay with their polity); sources omit it
// and follow the land. `label` is what the player sees on the map and Ledger.
const TOKEN_TYPE_LABELS = {
  office: "Office / City",
  welfare: "Welfare / Services",
  factory: "Factory",
  power: "Power Plant",
  metal_mine: "Metal Mine",
  rare_mine: "Rare-materials Mine",
  onshore_rig: "Onshore Oil Rig",
  offshore_rig: "Offshore Oil Rig",
};
const SITE_KIND = {
  office: "office district",
  welfare: "welfare site",
  factory: "factory",
  power: "power plant",
  metal_mine: "mine",
  rare_mine: "mine",
  onshore_rig: "oil field",
  offshore_rig: "oil field",
};
const SOURCE_TYPES = new Set(["metal_mine", "rare_mine", "onshore_rig", "offshore_rig"]);

// 67 economy sites: 35 Emutopia + 18 Kiwiland + 8 Kaguland + 6 Cassowary
// Rebels, including 5 rigs (WA onshore, SA onshore, QLD offshore; Taranaki
// onshore; KAG-I offshore 0.5). The Australian city clusters are split so every
// Australian city has starting buildings of its own: the NSW office/welfare/
// power capacity is divided between Sydney and Canberra (same regional totals),
// and Cairns and Townsville carry the rebel sites.
// Reserves: metal/rare mines keep their old per-capacity reserves; rigs use the
// modern construction reservePerCapacity (onshore 250,000; offshore 500,000).
const SITE_DEFS = [
  // ---- Emutopia (35 sites) -------------------------------------------------
  // EMU-WA Western Australia
  { id: "emu-office-wa", type: "office", region: "EMU-WA", capacity: 70, owner: "Emutopia", label: "Swan River Office District", coord: [115.98, -31.75] },
  { id: "emu-welfare-wa", type: "welfare", region: "EMU-WA", capacity: 14, owner: "Emutopia", label: "Western Australia Welfare", coord: [116.20, -32.10] },
  { id: "emu-power-wa", type: "power", region: "EMU-WA", capacity: 2, owner: "Emutopia", label: "Pilbara Power Grid", coord: [116.55, -31.55] },
  { id: "emu-metal-wa", type: "metal_mine", region: "EMU-WA", capacity: 2, reserve: 600000, label: "Pilbara Iron Mine", coord: [118.60, -22.30] },
  { id: "emu-rig-wa", type: "onshore_rig", region: "EMU-WA", capacity: 1, reserve: 250000, label: "Pilbara Onshore Oil", coord: [119.20, -21.20] },
  // EMU-NT Northern Territory (Cassowary insurgency / Ember Highlands)
  { id: "emu-office-nt", type: "office", region: "EMU-NT", capacity: 55, owner: "Emutopia", label: "Top End Office District", coord: [130.95, -12.55] },
  { id: "emu-welfare-nt", type: "welfare", region: "EMU-NT", capacity: 12, owner: "Emutopia", label: "Top End Welfare", coord: [131.20, -12.80] },
  { id: "emu-power-nt", type: "power", region: "EMU-NT", capacity: 2, owner: "Emutopia", label: "Top End Power", coord: [131.40, -13.10] },
  { id: "emu-rare-nt", type: "rare_mine", region: "EMU-NT", capacity: 1, reserve: 60000, label: "Ember Rare-earth Mine", coord: [133.10, -14.20] },
  // EMU-SA South Australia
  { id: "emu-office-sa", type: "office", region: "EMU-SA", capacity: 55, owner: "Emutopia", label: "Sunward Plains Office District", coord: [138.75, -34.80] },
  { id: "emu-welfare-sa", type: "welfare", region: "EMU-SA", capacity: 10, owner: "Emutopia", label: "Sunward Plains Welfare", coord: [139.00, -35.10] },
  { id: "emu-power-sa", type: "power", region: "EMU-SA", capacity: 1, owner: "Emutopia", label: "Sunward Plains Peaker", coord: [138.40, -34.50] },
  { id: "emu-metal-sa", type: "metal_mine", region: "EMU-SA", capacity: 1, reserve: 300000, label: "Sunward Plains Mine", coord: [139.10, -34.30] },
  { id: "emu-rig-sa", type: "onshore_rig", region: "EMU-SA", capacity: 1, reserve: 250000, label: "Sunward Plains Oil", coord: [138.30, -33.90] },
  // EMU-QLD Queensland
  { id: "emu-office-qld", type: "office", region: "EMU-QLD", capacity: 120, owner: "Emutopia", label: "Cassowary Office District", coord: [153.10, -27.60] },
  { id: "emu-welfare-qld", type: "welfare", region: "EMU-QLD", capacity: 24, owner: "Emutopia", label: "Cassowary Welfare", coord: [152.90, -27.80] },
  { id: "emu-power-qld", type: "power", region: "EMU-QLD", capacity: 2, owner: "Emutopia", label: "Cassowary Power", coord: [152.60, -27.40] },
  { id: "emu-factory-qld", type: "factory", region: "EMU-QLD", capacity: 10, owner: "Emutopia", label: "Cassowary Shipyard & Works", coord: [153.10, -27.25] },
  { id: "emu-metal-qld", type: "metal_mine", region: "EMU-QLD", capacity: 1, reserve: 300000, label: "Coral Vale Iron Mine", coord: [148.20, -23.40] },
  { id: "emu-offshore-rig-qld", type: "offshore_rig", region: "EMU-QLD", capacity: 1, reserve: 500000, label: "Cassowary Shelf Gas", coord: [153.80, -27.40], offshore: true },
  // EMU-NSW New South Wales (includes Canberra and Jervis Bay)
  { id: "emu-office-nsw", type: "office", region: "EMU-NSW", capacity: 96, owner: "Emutopia", label: "Coral Vale Office District", coord: [151.30, -33.70] },
  { id: "emu-office-canberra", type: "office", region: "EMU-NSW", capacity: 34, owner: "Emutopia", label: "Canberra Federal Offices", coord: [149.02, -35.34] },
  { id: "emu-welfare-nsw", type: "welfare", region: "EMU-NSW", capacity: 21, owner: "Emutopia", label: "Coral Vale Welfare", coord: [151.10, -33.60] },
  { id: "emu-welfare-canberra", type: "welfare", region: "EMU-NSW", capacity: 5, owner: "Emutopia", label: "Canberra Welfare", coord: [149.26, -35.34] },
  { id: "emu-power-nsw", type: "power", region: "EMU-NSW", capacity: 1, owner: "Emutopia", label: "Coral Vale Power", coord: [150.90, -33.80] },
  { id: "emu-power-canberra", type: "power", region: "EMU-NSW", capacity: 1, owner: "Emutopia", label: "Canberra Power Station", coord: [148.98, -35.16] },
  { id: "emu-factory-nsw", type: "factory", region: "EMU-NSW", capacity: 6, owner: "Emutopia", label: "Coral Vale Works", coord: [151.15, -33.45] },
  // EMU-VIC Victoria
  { id: "emu-office-vic", type: "office", region: "EMU-VIC", capacity: 100, owner: "Emutopia", label: "Verdant Bay Office District", coord: [145.10, -37.90] },
  { id: "emu-welfare-vic", type: "welfare", region: "EMU-VIC", capacity: 18, owner: "Emutopia", label: "Verdant Bay Welfare", coord: [145.30, -38.00] },
  { id: "emu-power-vic", type: "power", region: "EMU-VIC", capacity: 1, owner: "Emutopia", label: "Verdant Bay Power", coord: [144.70, -37.60] },
  { id: "emu-factory-vic", type: "factory", region: "EMU-VIC", capacity: 6, owner: "Emutopia", label: "Verdant Bay Munitions", coord: [145.45, -37.50] },
  // EMU-TAS Tasmania
  { id: "emu-office-tas", type: "office", region: "EMU-TAS", capacity: 40, owner: "Emutopia", label: "Tasmanian Office District", coord: [147.40, -42.85] },
  { id: "emu-welfare-tas", type: "welfare", region: "EMU-TAS", capacity: 8, owner: "Emutopia", label: "Tasmanian Welfare", coord: [147.65, -43.05] },
  { id: "emu-power-tas", type: "power", region: "EMU-TAS", capacity: 1, owner: "Emutopia", label: "Tasmanian Power", coord: [147.10, -42.60] },
  { id: "emu-metal-tas", type: "metal_mine", region: "EMU-TAS", capacity: 1, reserve: 300000, label: "Tasmanian West Coast Mine", coord: [145.60, -41.90] },

  // ---- Kiwiland (18 sites) -------------------------------------------------
  // KIW-NA Northland – Auckland
  { id: "kiw-office-na", type: "office", region: "KIW-NA", capacity: 38, owner: "Kiwiland", label: "Kauri Sound Office District", coord: [174.85, -36.95] },
  { id: "kiw-welfare-na", type: "welfare", region: "KIW-NA", capacity: 8, owner: "Kiwiland", label: "Kauri Sound Welfare", coord: [174.85, -36.70] },
  { id: "kiw-power-na", type: "power", region: "KIW-NA", capacity: 1, owner: "Kiwiland", label: "Kauri Sound Power", coord: [174.60, -36.75] },
  { id: "kiw-factory-na", type: "factory", region: "KIW-NA", capacity: 4, owner: "Kiwiland", label: "Kauri Sound Dockyard", coord: [174.55, -36.95] },
  // KIW-WB Waikato – Bay of Plenty
  { id: "kiw-office-wb", type: "office", region: "KIW-WB", capacity: 24, owner: "Kiwiland", label: "Fernmark Office District", coord: [175.40, -37.90] },
  { id: "kiw-welfare-wb", type: "welfare", region: "KIW-WB", capacity: 5, owner: "Kiwiland", label: "Fernmark Welfare", coord: [175.60, -38.00] },
  { id: "kiw-power-wb", type: "power", region: "KIW-WB", capacity: 1, owner: "Kiwiland", label: "Fernmark Power", coord: [175.10, -37.70] },
  { id: "kiw-metal-wb", type: "metal_mine", region: "KIW-WB", capacity: 1, reserve: 300000, label: "Fernmark Iron Mine", coord: [175.80, -38.20] },
  // KIW-LN Taranaki – Wellington
  { id: "kiw-office-ln", type: "office", region: "KIW-LN", capacity: 22, owner: "Kiwiland", label: "Taranaki–Wellington Office District", coord: [174.90, -41.20] },
  { id: "kiw-welfare-ln", type: "welfare", region: "KIW-LN", capacity: 4, owner: "Kiwiland", label: "Taranaki–Wellington Welfare", coord: [175.10, -41.10] },
  { id: "kiw-rig-ln", type: "onshore_rig", region: "KIW-LN", capacity: 1, reserve: 250000, label: "Taranaki Oil", coord: [174.20, -39.30] },
  // KIW-CS Canterbury – West Coast
  { id: "kiw-office-cs", type: "office", region: "KIW-CS", capacity: 18, owner: "Kiwiland", label: "Harbour Fern Office District", coord: [172.75, -43.65] },
  { id: "kiw-welfare-cs", type: "welfare", region: "KIW-CS", capacity: 3, owner: "Kiwiland", label: "Harbour Fern Welfare", coord: [172.55, -43.80] },
  { id: "kiw-power-cs", type: "power", region: "KIW-CS", capacity: 1, owner: "Kiwiland", label: "Harbour Fern Power", coord: [172.30, -43.40] },
  { id: "kiw-factory-cs", type: "factory", region: "KIW-CS", capacity: 2, owner: "Kiwiland", label: "Harbour Fern Works", coord: [172.75, -43.35] },
  // KIW-SL Otago – Southland
  { id: "kiw-office-sl", type: "office", region: "KIW-SL", capacity: 10, owner: "Kiwiland", label: "Mount Kettle Office District", coord: [170.60, -45.80] },
  { id: "kiw-welfare-sl", type: "welfare", region: "KIW-SL", capacity: 2, owner: "Kiwiland", label: "Mount Kettle Welfare", coord: [170.30, -45.60] },
  { id: "kiw-rare-sl", type: "rare_mine", region: "KIW-SL", capacity: 1, reserve: 30000, label: "Mount Kettle Rare-materials Mine", coord: [169.20, -45.20] },

  // ---- Kaguland (8 sites) --------------------------------------------------
  // KAG-N Nord (Driftwood Landing)
  { id: "kag-office-n", type: "office", region: "KAG-N", capacity: 1, owner: "Kaguland", label: "Driftwood Landing Office", coord: [164.70, -20.55] },
  { id: "kag-welfare-n", type: "welfare", region: "KAG-N", capacity: 1, owner: "Kaguland", label: "Driftwood Landing Welfare", coord: [164.95, -20.75] },
  { id: "kag-factory-n", type: "factory", region: "KAG-N", capacity: 1, owner: "Kaguland", label: "Driftwood Landing Works", coord: [164.75, -20.85] },
  // KAG-S Sud (Reefwatch)
  { id: "kag-office-s", type: "office", region: "KAG-S", capacity: 1, owner: "Kaguland", label: "Reefwatch Office", coord: [166.30, -21.95] },
  { id: "kag-welfare-s", type: "welfare", region: "KAG-S", capacity: 1, owner: "Kaguland", label: "Reefwatch Welfare", coord: [165.95, -22.00] },
  { id: "kag-power-s", type: "power", region: "KAG-S", capacity: 1, owner: "Kaguland", label: "Reefwatch Power", coord: [166.20, -21.70] },
  // KAG-I Kagu Isles
  { id: "kag-welfare-i", type: "welfare", region: "KAG-I", capacity: 1, owner: "Kaguland", label: "Kagu Isles Welfare", coord: [167.25, -20.95] },
  { id: "kag-offshore-rig-i", type: "offshore_rig", region: "KAG-I", capacity: 0.5, reserve: 250000, label: "Reefwatch Offshore Rig", coord: [167.55, -21.05], offshore: true },

  // ---- Cassowary Rebels (6 sites) ------------------------------------------
  // CSW-NE North-East Australia
  { id: "csw-office-cairns", type: "office", region: "CSW-NE", capacity: 6, owner: "Cassowary Rebels", label: "Cairns People's Offices", coord: [145.70, -16.96] },
  { id: "csw-welfare-cairns", type: "welfare", region: "CSW-NE", capacity: 1, owner: "Cassowary Rebels", label: "Cairns People's Welfare", coord: [145.64, -16.86] },
  { id: "csw-power-cairns", type: "power", region: "CSW-NE", capacity: 1, owner: "Cassowary Rebels", label: "Cairns Power Station", coord: [145.74, -17.02] },
  { id: "csw-office-townsville", type: "office", region: "CSW-NE", capacity: 4, owner: "Cassowary Rebels", label: "Townsville People's Offices", coord: [146.90, -19.32] },
  { id: "csw-welfare-townsville", type: "welfare", region: "CSW-NE", capacity: 1, owner: "Cassowary Rebels", label: "Townsville People's Welfare", coord: [146.72, -19.18] },
  { id: "csw-factory-townsville", type: "factory", region: "CSW-NE", capacity: 1, owner: "Cassowary Rebels", label: "Townsville People's Works", coord: [146.70, -19.36] },
];

// Authored cities (cities.geojson): real locations (coastal cities nudged a few
// km inland where the coarse stock coastline puts the centre in water).
// Capitals are tagged capital and drawn with a star: Canberra, Wellington,
// Driftwood Landing and Cairns (capital of the Cassowary Rebels).
const CITY_DEFS = [
  { id: "perth", name: "Perth", region: "EMU-WA", population: 2100000, tier: 3, administrative: true, coord: [115.86, -31.95] },
  { id: "darwin", name: "Darwin", region: "EMU-NT", population: 150000, tier: 2, administrative: true, coord: [130.84, -12.46] },
  { id: "adelaide", name: "Adelaide", region: "EMU-SA", population: 1350000, tier: 3, administrative: true, coord: [138.60, -34.93] },
  { id: "brisbane", name: "Brisbane", region: "EMU-QLD", population: 2500000, tier: 3, administrative: true, coord: [153.03, -27.47] },
  { id: "cairns", name: "Cairns", region: "CSW-NE", population: 170000, tier: 2, capital: true, administrative: true, coord: [145.77, -16.92] },
  { id: "townsville", name: "Townsville", region: "CSW-NE", population: 195000, tier: 2, coord: [146.82, -19.26] },
  { id: "sydney", name: "Sydney", region: "EMU-NSW", population: 5300000, tier: 3, coord: [151.21, -33.87] },
  { id: "canberra", name: "Canberra", region: "EMU-NSW", population: 450000, tier: 3, capital: true, administrative: true, coord: [149.13, -35.28] },
  { id: "melbourne", name: "Melbourne", region: "EMU-VIC", population: 5000000, tier: 3, coord: [144.96, -37.81] },
  { id: "hobart", name: "Hobart", region: "EMU-TAS", population: 250000, tier: 2, coord: [147.33, -42.88] },
  { id: "auckland", name: "Auckland", region: "KIW-NA", population: 1650000, tier: 3, administrative: true, coord: [174.76, -36.85] },
  { id: "hamilton", name: "Hamilton", region: "KIW-WB", population: 180000, tier: 2, administrative: true, coord: [175.28, -37.79] },
  { id: "tauranga", name: "Tauranga", region: "KIW-WB", population: 160000, tier: 2, coord: [176.17, -37.69] },
  { id: "wellington", name: "Wellington", region: "KIW-LN", population: 420000, tier: 3, capital: true, administrative: true, coord: [174.78, -41.29] },
  { id: "christchurch", name: "Christchurch", region: "KIW-CS", population: 400000, tier: 3, administrative: true, coord: [172.64, -43.53] },
  { id: "dunedin", name: "Dunedin", region: "KIW-SL", population: 130000, tier: 2, coord: [170.50, -45.87] },
  { id: "driftwood-landing", name: "Driftwood Landing", region: "KAG-N", population: 160000, tier: 2, capital: true, administrative: true, coord: [164.60, -20.70] },
  { id: "reefwatch", name: "Reefwatch", region: "KAG-S", population: 60000, tier: 1, administrative: true, coord: [166.10, -21.85] },
  { id: "port-kagu", name: "Port Kagu", region: "KAG-I", population: 40000, tier: 1, administrative: true, coord: [167.15, -20.85] },
];

// Authored landmarks / features (world.markers without economySite): ports
// (MapFacts hasPort), military sites, airfields, radar and lookouts. Camp
// Cassowary sits in northern Emutopia (Northern Territory); the Cassowary Free
// Front camp and the rebel HQ sit in North-East Australia. 8 ports, 16
// landmarks in total, so the world carries 67 + 16 = 83 markers.
const LANDMARK_DEFS = [
  { id: "camp-cassowary", name: "Camp Cassowary", kind: "military base", region: "EMU-NT", coord: [132.30, -13.80], note: "Home base of the Cassowary Guards in northern Emutopia; the insurgency took its name from this camp." },
  { id: "cassowary-free-front-camp", name: "Cassowary Free Front Camp", kind: "landmark", region: "CSW-NE", coord: [145.32, -17.20], note: "Training camp of the Cassowary Free Front in the North-East Australian rainforest." },
  { id: "cassowary-rebel-hq", name: "Cassowary Rebel HQ", kind: "military hq", region: "CSW-NE", coord: [145.45, -16.80], note: "Headquarters of the Cassowary Rebels in the hills behind Cairns." },
  { id: "cassowary-airfield", name: "Cassowary Airfield", kind: "airfield", region: "EMU-NT", coord: [131.00, -12.40], note: "Main operating base of the Emutopian Air Force, south-east of Darwin." },
  { id: "port-darwin", name: "Port of Darwin", kind: "port", region: "EMU-NT", coord: [130.86, -12.44], note: "The Northern Territory's deepwater port and the gateway to the Ember Highlands." },
  { id: "port-hedland", name: "Port Hedland", kind: "port", region: "EMU-WA", coord: [118.62, -20.35], note: "Western Australia's Pilbara iron-ore port." },
  { id: "port-jackson", name: "Port Jackson", kind: "port", region: "EMU-NSW", coord: [151.25, -33.80], note: "Emutopia's principal naval anchorage and container port." },
  { id: "port-cairns", name: "Port of Cairns", kind: "port", region: "CSW-NE", coord: [145.86, -16.86], note: "The Cassowary Rebels' harbour in the Wet Tropics, facing the Coral Sea." },
  { id: "kiwiland-defence-hq", name: "Kiwiland Defence HQ", kind: "military hq", region: "KIW-LN", coord: [174.85, -41.25], note: "Kiwiland's joint command in Wellington." },
  { id: "port-auckland", name: "Port of Auckland", kind: "port", region: "KIW-NA", coord: [174.84, -36.82], note: "Kiwiland's largest port, on the Hauraki Gulf." },
  { id: "port-wellington", name: "Port of Wellington", kind: "port", region: "KIW-LN", coord: [174.82, -41.25], note: "Kiwiland's capital port and naval anchorage on Cook Strait." },
  { id: "canterbury-airfield", name: "Canterbury Airfield", kind: "airfield", region: "KIW-CS", coord: [172.45, -43.55], note: "Kiwiland's South Island fighter strip near Christchurch." },
  { id: "mount-kettle-radar", name: "Mount Kettle Radar", kind: "landmark", region: "KIW-SL", coord: [169.80, -45.50], note: "Early-warning radar over the southern approaches." },
  { id: "driftwood-landing-port", name: "Driftwood Landing Port", kind: "port", region: "KAG-N", coord: [164.90, -20.65], note: "Kaguland's main northern anchorage, watched by both rivals." },
  { id: "kagu-anchorage", name: "Kagu Anchorage", kind: "port", region: "KAG-I", coord: [167.35, -21.05], note: "A sheltered anchorage in the Kagu Isles, opposite the Reefwatch offshore rig." },
  { id: "reefwatch-lookout", name: "Reefwatch Lookout", kind: "landmark", region: "KAG-S", coord: [166.70, -22.10], note: "A cliff-top lookout over the contested reef passage." },
];

// 11 named starting formations (flavour; they do not touch the ledger). Real
// UNIT_TYPES: infantry, armor, air, naval, artillery, garrison. Coordinates
// are placed near the anchor city, inside its region and clear of every site.
const UNIT_DEFS = [
  { id: "emu-1st-cassowary-guards", name: "1st Cassowary Guards", type: "infantry", owner: "Emutopia", at: "Darwin", offset: [0.25, 0.10], echelon: "brigade", maneuverClass: "infantry", composition: "3 light infantry battalions", note: "Northern brigade near Darwin and Katherine; keeps an eye on the Cassowary insurgency." },
  { id: "emu-canberra-capital-guards", name: "Canberra Capital Guards", type: "infantry", owner: "Emutopia", at: "Canberra", offset: [0.08, 0.12], echelon: "battalion", maneuverClass: "infantry", composition: "1 light infantry battalion", note: "Emutopia's capital infantry battalion, on station at Canberra." },
  { id: "emu-sunward-armoured", name: "Sunward Armoured Group", type: "armor", owner: "Emutopia", at: "Adelaide", offset: [0.40, 0.10], echelon: "brigade", maneuverClass: "armour", composition: "3 armoured battalions", note: "Emutopia's mobile reserve on the Sunward Plains." },
  { id: "emu-coral-sea-fleet", name: "Coral Sea Fleet", type: "naval", owner: "Emutopia", at: "Sydney", offset: [-0.55, 0.25], composition: "Surface task group", note: "Emutopia's principal fleet, based at Port Jackson." },
  { id: "kiw-auckland-rifles", name: "Auckland Rifles", type: "infantry", owner: "Kiwiland", at: "Auckland", offset: [0.20, 0.15], echelon: "brigade", maneuverClass: "infantry", composition: "3 light infantry battalions", note: "Kiwiland's northern brigade." },
  { id: "kiw-wellington-city-rifles", name: "Wellington City Rifles", type: "infantry", owner: "Kiwiland", at: "Wellington", offset: [-0.08, 0.14], echelon: "battalion", maneuverClass: "infantry", composition: "1 light infantry battalion", note: "Kiwiland's capital infantry battalion, on station at Wellington." },
  { id: "kiw-wellington-guards", name: "Wellington Guards", type: "garrison", owner: "Kiwiland", at: "Wellington", offset: [0.25, 0.10], echelon: "battalion", maneuverClass: "garrison", composition: "1 light infantry battalion, 4,000 shells", note: "Capital garrison at the Cook Strait approaches." },
  { id: "kiw-southern-air-wing", name: "Southern Air Wing", type: "air", owner: "Kiwiland", at: "Christchurch", offset: [-0.30, 0.20], maneuverClass: "air", composition: "Air defence squadron", note: "Covers the South Island and the Kaguland passage." },
  { id: "csw-cairns-guards", name: "Cairns People's Guards", type: "infantry", owner: "Cassowary Rebels", at: "Cairns", offset: [0.14, 0.10], echelon: "battalion", maneuverClass: "irregular", composition: "1 light infantry battalion", note: "The Cassowary Rebels' capital infantry battalion, mustered at Cairns." },
  { id: "kag-driftwood-volunteers", name: "Driftwood Volunteers", type: "infantry", owner: "Kaguland", at: "Driftwood Landing", offset: [0.05, -0.12], echelon: "battalion", maneuverClass: "infantry", composition: "1 light infantry battalion", note: "Kaguland's small home force." },
  { id: "kag-kagu-home-guard", name: "Kagu Home Guard", type: "garrison", owner: "Kaguland", at: "Port Kagu", offset: [-0.10, 0.10], echelon: "battalion", maneuverClass: "garrison", composition: "500 artillery shells", note: "A token garrison in the Kagu Isles." },
];

// ---------------------------------------------------------------------------
// Stage 2 supply registry: key settlements + supply rules
// (analysis/stage12-contracts.md, "Scenario data schema").
//
// Every authored city is a key settlement in its region. The expected tables
// below are written out independently of CITY_DEFS, SITE_DEFS and UNIT_DEFS so
// build assertions and verification compare two derivations: the contract
// figures (yields 752/304/125/87, upkeep 88/55/15/8, manpower
// 171,000/29,400/2,600/3,650, starting stocks 3x) against numbers recomputed
// from the generated bundle world.
// ---------------------------------------------------------------------------
const SUPPLY_RULES = Object.freeze({ version: 1, startingStockMultiplier: 3 });
const EXPECTED_KEYS = [
  { id: "key-perth", name: "Perth", regionId: "EMU-WA", kind: "city", city: "Perth", population: 2100000, administrative: true, ownerCode: "Emutopia" },
  { id: "key-darwin", name: "Darwin", regionId: "EMU-NT", kind: "city", city: "Darwin", population: 150000, administrative: true, ownerCode: "Emutopia" },
  { id: "key-adelaide", name: "Adelaide", regionId: "EMU-SA", kind: "city", city: "Adelaide", population: 1350000, administrative: true, ownerCode: "Emutopia" },
  { id: "key-brisbane", name: "Brisbane", regionId: "EMU-QLD", kind: "city", city: "Brisbane", population: 2500000, administrative: true, ownerCode: "Emutopia" },
  { id: "key-sydney", name: "Sydney", regionId: "EMU-NSW", kind: "city", city: "Sydney", population: 5300000, administrative: false, ownerCode: "Emutopia" },
  { id: "key-canberra", name: "Canberra", regionId: "EMU-NSW", kind: "city", city: "Canberra", population: 450000, administrative: true, ownerCode: "Emutopia" },
  { id: "key-melbourne", name: "Melbourne", regionId: "EMU-VIC", kind: "city", city: "Melbourne", population: 5000000, administrative: false, ownerCode: "Emutopia" },
  { id: "key-hobart", name: "Hobart", regionId: "EMU-TAS", kind: "city", city: "Hobart", population: 250000, administrative: false, ownerCode: "Emutopia" },
  { id: "key-auckland", name: "Auckland", regionId: "KIW-NA", kind: "city", city: "Auckland", population: 1650000, administrative: true, ownerCode: "Kiwiland" },
  { id: "key-hamilton", name: "Hamilton", regionId: "KIW-WB", kind: "city", city: "Hamilton", population: 180000, administrative: true, ownerCode: "Kiwiland" },
  { id: "key-tauranga", name: "Tauranga", regionId: "KIW-WB", kind: "city", city: "Tauranga", population: 160000, administrative: false, ownerCode: "Kiwiland" },
  { id: "key-wellington", name: "Wellington", regionId: "KIW-LN", kind: "city", city: "Wellington", population: 420000, administrative: true, ownerCode: "Kiwiland" },
  { id: "key-christchurch", name: "Christchurch", regionId: "KIW-CS", kind: "city", city: "Christchurch", population: 400000, administrative: true, ownerCode: "Kiwiland" },
  { id: "key-dunedin", name: "Dunedin", regionId: "KIW-SL", kind: "city", city: "Dunedin", population: 130000, administrative: false, ownerCode: "Kiwiland" },
  { id: "key-driftwood-landing", name: "Driftwood Landing", regionId: "KAG-N", kind: "city", city: "Driftwood Landing", population: 160000, administrative: true, ownerCode: "Kaguland" },
  { id: "key-reefwatch", name: "Reefwatch", regionId: "KAG-S", kind: "city", city: "Reefwatch", population: 60000, administrative: true, ownerCode: "Kaguland" },
  { id: "key-port-kagu", name: "Port Kagu", regionId: "KAG-I", kind: "city", city: "Port Kagu", population: 40000, administrative: true, ownerCode: "Kaguland" },
  { id: "key-cairns", name: "Cairns", regionId: "CSW-NE", kind: "city", city: "Cairns", population: 170000, administrative: true, ownerCode: "Cassowary Rebels" },
  { id: "key-townsville", name: "Townsville", regionId: "CSW-NE", kind: "city", city: "Townsville", population: 195000, administrative: false, ownerCode: "Cassowary Rebels" },
];
const EXPECTED_SUPPLY = Object.freeze({
  Emutopia: { cityCount: 8, cityYield: 542, facilityCount: 19, facilityYield: 210, dailyYield: 752, upkeep: 88, manpower: 171000, stock: 2256, cap: 2256 },
  Kiwiland: { cityCount: 6, cityYield: 209, facilityCount: 8, facilityYield: 95, dailyYield: 304, upkeep: 55, manpower: 29400, stock: 912, cap: 912 },
  Kaguland: { cityCount: 3, cityYield: 80, facilityCount: 3, facilityYield: 45, dailyYield: 125, upkeep: 15, manpower: 2600, stock: 375, cap: 375 },
  "Cassowary Rebels": { cityCount: 2, cityYield: 57, facilityCount: 2, facilityYield: 30, dailyYield: 87, upkeep: 8, manpower: 3650, stock: 261, cap: 261 },
});
const SUPPLY_FACILITY_YIELD = Object.freeze({ factory: 20, power: 10, onshore_rig: 15, offshore_rig: 15, metal_mine: 5, rare_mine: 5 });
const ECHELON_WEIGHT = Object.freeze({ battalion: 1, brigade: 3, division: 9 });
const CLASS_UPKEEP = Object.freeze({ infantry: 1.0, irregular: 0.8, armour: 1.6, mechanized: 1.5, artillery: 1.2, garrison: 0.5 });
const sameOwner = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

const buildKeySettlements = (cities, coords, regions) => {
  const out = {};
  for (const region of regions) {
    const rows = cities.filter((city) => city.region === region.id).map((city) => ({
      id: `key-${city.id}`,
      name: city.name,
      regionId: city.region,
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

// Independent implementation of the contract's Stage 2 numbers: 25 + pop/50,000
// per city (or flatCityYield), +20 factory / +10 power / +15 rig / +5 mine per
// token instance in a controlled region, manpower pop/100, starting stock
// override ?? round(yield x multiplier), cap max(round(yield x multiplier),
// override) and upkeep naval 0 / air 10 / 10 x echelon x class-upkeep x strength.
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

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------
const buildScenario = async () => {
  const { buildGameSeed } = await load("src/Editor/exportPreset.js");
  const { buildModernEconomyDefinition } = await load("src/engine/economy/modernPreset.js");
  const { normalizeEconomyDefinition } = await load("src/engine/economy/definitions.js");
  const { applyEconomySitesToDefinition } = await load("src/Editor/economySites.js");
  const { buildMapFacts } = await load("src/engine/map/mapFacts.js");
  const { normalizeWorldRules } = await load("src/engine/economy/integrate.js");

  const { regionsFC, stockPath } = await buildRegionsFC();
  // Preliminary facts (geometry + region types) give centroids and adjacency
  // before any marker exists; the fingerprint ignores markers, so it is stable.
  const preFacts = buildMapFacts({ regions: regionsFC, world: { regionTypes: REGION_TYPES } });
  if (preFacts.fingerprint !== EXPECTED_FINGERPRINT) {
    throw new Error(`unexpected map fingerprint ${preFacts.fingerprint} (expected ${EXPECTED_FINGERPRINT})`);
  }

  const ownerOf = (regionId) => {
    const region = REGION_BY_ID[regionId];
    if (!region) throw new Error(`unknown region ${regionId}`);
    return region.owner;
  };

  usedCoords.length = 0;
  const features = [];
  const siteCoords = {};
  for (const site of SITE_DEFS) {
    const owner = ownerOf(site.region);
    const coord = placeCoord({
      regionsFC,
      regionId: site.region,
      preferred: site.coord,
      label: `site ${site.id}`,
      offshore: site.offshore === true,
    });
    siteCoords[site.id] = coord;
    features.push({
      id: `feat_site_${site.id}`,
      name: site.label,
      type: "Coordinate",
      symbol: "diamond",
      coord,
      country: owner,
      owner,
      regionId: site.region,
      tags: ["feature"],
      kind: SITE_KIND[site.type] ?? "landmark",
      status: "active",
      note: `Economy site · ${TOKEN_TYPE_LABELS[site.type] ?? site.type}`,
      createdAt: START_ISO,
      markerId: `marker-site-${site.id}`,
      economySite: {
        tokenId: site.id,
        type: site.type,
        capacity: site.capacity,
        ...(site.reserve === undefined ? {} : { reserve: site.reserve }),
        label: site.label,
      },
    });
  }
  const cityCoords = {};
  const cityRegion = {};
  for (const city of CITY_DEFS) {
    const owner = ownerOf(city.region);
    const coord = placeCoord({ regionsFC, regionId: city.region, preferred: city.coord, label: `city ${city.name}` });
    cityCoords[city.name] = coord;
    cityRegion[city.name] = city.region;
    features.push({
      id: `feat_city_${city.id}`,
      name: city.name,
      type: "Coordinate",
      symbol: city.capital ? "star" : "square",
      coord,
      country: owner,
      owner: null,
      regionId: null,
      population: city.population,
      tier: city.tier,
      tags: city.capital ? ["city", "capital"] : ["city"],
    });
  }
  const landmarkCoords = {};
  for (const landmark of LANDMARK_DEFS) {
    const owner = ownerOf(landmark.region);
    const coord = placeCoord({ regionsFC, regionId: landmark.region, preferred: landmark.coord, label: `landmark ${landmark.id}` });
    landmarkCoords[landmark.id] = coord;
    features.push({
      id: `feat_lm_${landmark.id}`,
      name: landmark.name,
      type: "Coordinate",
      symbol: "diamond",
      coord,
      country: owner,
      owner,
      regionId: landmark.region,
      tags: ["feature"],
      kind: landmark.kind,
      status: "active",
      note: landmark.note,
      createdAt: START_ISO,
      markerId: `marker-${landmark.id}`,
    });
  }
  const unitCoords = {};
  const units = UNIT_DEFS.map((unit) => {
    if (!cityCoords[unit.at]) throw new Error(`unit ${unit.id}: no city named ${unit.at}`);
    const regionId = cityRegion[unit.at];
    const [baseLng, baseLat] = cityCoords[unit.at];
    const coord = placeCoord({
      regionsFC,
      regionId,
      preferred: [baseLng + unit.offset[0], baseLat + unit.offset[1]],
      label: `unit ${unit.id}`,
    });
    unitCoords[unit.id] = coord;
    return {
      id: unit.id,
      name: unit.name,
      type: unit.type,
      ownerCode: unit.owner,
      strength: 100,
      lng: coord[0],
      lat: coord[1],
      composition: unit.composition,
      note: unit.note,
      ...(unit.echelon ? { echelon: unit.echelon } : {}),
      ...(unit.maneuverClass ? { maneuverClass: unit.maneuverClass } : {}),
    };
  });

  // Economy definition against this scenario's own MapFacts. Sites are passed
  // here AND bound to features below; buildGameSeed folds the feature bindings
  // back into the definition, which must produce the same token instances.
  const rawDefinition = buildModernEconomyDefinition(preFacts, {
    id: "emutopia-kiwiland-modern",
    label: "Emutopia–Kiwiland industrial economy",
    polities: POLITY_OPTIONS,
    sites: SITE_DEFS.map((site) => ({
      id: site.id,
      type: site.type,
      region: site.region,
      capacity: site.capacity,
      ...(site.reserve === undefined ? {} : { reserve: site.reserve }),
      ...(site.owner ? { owner: site.owner } : {}),
      label: site.label,
    })),
  });
  const definition = normalizeEconomyDefinition(rawDefinition, { mapFacts: preFacts });
  if (definition.mapFingerprint !== preFacts.fingerprint) {
    throw new Error(`definition fingerprint ${definition.mapFingerprint} != map ${preFacts.fingerprint}`);
  }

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
      customBackground: null,
      simulationRules:
        "Fictional 2016 setting on real Australia, New Zealand and New Caledonia geography. Five-year arms race between Emutopia and Kiwiland over Kaguland, while the Cassowary Rebels hold North-East Australia (northern Queensland and Cape York, around Cairns and Townsville). Onshore and offshore oil rigs feed an Oil/Gas stockpile. The modern industrial ledger runs constrained with the engine-only plan: no AI provider is needed to skip time.",
      startingTimelineText:
        "January 2016. Emutopia and Kiwiland enter the fifth year of their arms race over the Kaguland islands. In North-East Australia the Cassowary Free Front has raised its flag over Cairns and Townsville; Emutopia's 1st Cassowary Guards keep watch from Darwin. Emutopia's factories stand idle and its treasury is full; Kiwiland's smaller works wait for orders; Kaguland watches from Driftwood Landing.",
    },
    types: REGION_TYPES,
    features,
    polities: POLITY_DOCS,
    colorOverrides: COLOR_OVERRIDES,
    groups: {},
    puppets: {},
    units,
    flags: {},
    tags: {},
    economyDefinition: definition,
  };

  const seed = buildGameSeed(doc, regionsFC, PALETTE, { playerCountry: SCENARIO.playerCountry });
  // Playable nations for the new-game country picker: the scenario's owners.
  // buildGameSeed does not emit ownerCodes itself (the Workshop's save path
  // adds it), so a bundle built from code would otherwise fall back to every
  // stock country in the picker.
  seed.world.ownerCodes = [...new Set(Object.values(seed.world.regionOwnershipOverrides ?? {}))].sort();
  // Stage 2 supply registry: all 19 cities as key settlements (one array per
  // region, in REGION_DEFS order) and the shared supply rules.
  seed.world.keySettlements = buildKeySettlements(CITY_DEFS, cityCoords, REGION_DEFS);
  seed.world.supplyRules = JSON.parse(JSON.stringify(SUPPLY_RULES));

  // Normalize the definition buildGameSeed merged from the feature bindings and
  // confirm it is exactly the scenario definition (all sites, same order).
  const mergedRaw = applyEconomySitesToDefinition(definition, features);
  const mergedDefinition = normalizeEconomyDefinition(mergedRaw, { mapFacts: preFacts });
  const instanceKey = (entry) => JSON.stringify([entry.id, entry.type, entry.region, entry.capacity, entry.reserve ?? null, entry.owner ?? ""]);
  const builtKeys = definition.tokens.instances.map(instanceKey).sort();
  const mergedKeys = mergedDefinition.tokens.instances.map(instanceKey).sort();
  if (JSON.stringify(builtKeys) !== JSON.stringify(mergedKeys)) {
    throw new Error("feature economySite bindings do not reproduce the definition's token instances");
  }
  if (mergedDefinition.tokens.instances.length !== SITE_DEFS.length) {
    throw new Error(`expected ${SITE_DEFS.length} token instances, got ${mergedDefinition.tokens.instances.length}`);
  }
  seed.world.economyDefinition = mergedDefinition;
  seed.world.worldRules = normalizeWorldRules(WORLD_RULES);
  if ("economy" in seed.world) throw new Error("scenario world must not carry runtime economy state");
  if ("economy" in doc) throw new Error("scenario document must not carry runtime economy state");

  // Final MapFacts from the actual exported region FC + world (markers/types).
  const facts = buildMapFacts({ regions: seed.regions, world: seed.world });
  if (facts.fingerprint !== preFacts.fingerprint || mergedDefinition.mapFingerprint !== facts.fingerprint) {
    throw new Error(`fingerprint mismatch: map=${facts.fingerprint} definition=${mergedDefinition.mapFingerprint} pre=${preFacts.fingerprint}`);
  }

  // ---- structural assertions ------------------------------------------------
  const regionIds = facts.regionIds;
  if (regionIds.length !== 16 || regionIds.some((id) => !REGION_BY_ID[id])) {
    throw new Error(`expected the 16 scenario regions, got ${regionIds.join(", ")}`);
  }
  const countryRegions = Object.fromEntries(POLITY_ORDER.map((name) => [name, regionIds.filter((id) => facts.regions[id].owner === name)]));
  if (countryRegions.Emutopia.length !== 7 || countryRegions.Kiwiland.length !== 5 || countryRegions.Kaguland.length !== 3 || countryRegions["Cassowary Rebels"].length !== 1) {
    throw new Error(`unexpected region counts per country: ${JSON.stringify(Object.fromEntries(POLITY_ORDER.map((name) => [name, countryRegions[name].length])))}`);
  }
  for (const id of regionIds) {
    const region = facts.regions[id];
    if (region.name !== REGION_BY_ID[id].name) throw new Error(`${id} name mismatch: ${region.name}`);
    if (region.typeId !== "coastal") throw new Error(`${id} is not typed coastal`);
    if (region.isWater) throw new Error(`${id} is water`);
    if (!region.coastal) throw new Error(`${id} is not coastal`);
    const neighbours = [...region.neighbours].sort();
    if (JSON.stringify(neighbours) !== JSON.stringify(EXPECTED_NEIGHBOURS[id])) {
      throw new Error(`${id} neighbours ${neighbours.join(",")} != expected ${EXPECTED_NEIGHBOURS[id].join(",")}`);
    }
  }
  // The only cross-country land borders are the rebels' front with Emutopia:
  // North-East Australia against the Northern Territory and Queensland.
  const crossCountryPairs = [];
  for (const id of regionIds) {
    for (const other of facts.regions[id].neighbours) {
      if (id < other && facts.regions[id].owner !== facts.regions[other].owner) crossCountryPairs.push([id, other].sort().join("|"));
    }
  }
  crossCountryPairs.sort();
  if (JSON.stringify(crossCountryPairs) !== JSON.stringify(["CSW-NE|EMU-NT", "CSW-NE|EMU-QLD"])) {
    throw new Error(`unexpected cross-country land borders: ${crossCountryPairs.join(", ")}`);
  }
  if (facts.stats.landAdjacencyPairs !== EXPECTED_ADJACENCY_PAIRS) {
    throw new Error(`expected ${EXPECTED_ADJACENCY_PAIRS} land adjacency pairs, got ${facts.stats.landAdjacencyPairs}`);
  }
  const ports = seed.world.markers.filter((marker) => marker.kind === "port");
  const portRegions = [...new Set(ports.map((marker) => marker.regionId))].sort();
  for (const name of POLITY_ORDER) {
    if (!portRegions.some((id) => countryRegions[name].includes(id))) throw new Error(`${name} has no port region`);
  }
  for (const marker of seed.world.markers) {
    if (!marker.regionId) throw new Error(`marker ${marker.id} has no regionId`);
    const offshoreRig = marker.economySite?.type === "offshore_rig";
    if (offshoreRig) {
      if (pointInAnyRegion(seed.regions, marker.lng, marker.lat)) throw new Error(`offshore rig marker ${marker.id} is on land`);
      const km = distanceToRegionKm(seed.regions, marker.regionId, marker.lng, marker.lat);
      if (!(km > 0 && km <= 45)) throw new Error(`offshore rig marker ${marker.id} is ${km.toFixed(1)} km from ${marker.regionId}`);
    } else if (!pointInRegion(seed.regions, marker.regionId, marker.lng, marker.lat)) {
      throw new Error(`marker ${marker.id} (${marker.lng},${marker.lat}) is outside ${marker.regionId}`);
    }
    if (marker.economySite) {
      const token = mergedDefinition.tokens.instances.find((entry) => entry.id === marker.economySite.tokenId);
      if (!token) throw new Error(`marker ${marker.id} points at unknown token ${marker.economySite.tokenId}`);
      if (token.region !== marker.regionId) throw new Error(`marker ${marker.id} region disagrees with token region`);
      if (token.type !== marker.economySite.type || token.capacity !== marker.economySite.capacity) throw new Error(`marker binding type/capacity mismatch for ${token.id}`);
      if ((marker.economySite.reserve ?? null) !== (token.reserve ?? null)) throw new Error(`reserve mismatch for ${token.id}`);
    }
  }
  const markersByToken = new Map(seed.world.markers.filter((m) => m.economySite).map((m) => [m.economySite.tokenId, m]));
  for (const instance of mergedDefinition.tokens.instances) {
    const marker = markersByToken.get(instance.id);
    if (!marker) throw new Error(`no marker for token ${instance.id}`);
    if (marker.regionId !== instance.region) throw new Error(`marker region mismatch for ${instance.id}`);
  }
  for (const id of portRegions) {
    if (!facts.regions[id].hasPort) throw new Error(`port region ${id} not detected as hasPort`);
  }
  for (const city of CITY_DEFS) {
    if (!pointInRegion(seed.regions, city.region, cityCoords[city.name][0], cityCoords[city.name][1])) {
      throw new Error(`city ${city.name} outside ${city.region}`);
    }
  }
  for (const unit of UNIT_DEFS) {
    const coord = unitCoords[unit.id];
    if (!pointInRegion(seed.regions, cityRegion[unit.at], coord[0], coord[1])) throw new Error(`unit ${unit.id} outside its region`);
  }
  // Every site, landmark, city and unit coordinate is distinct (and >= 1.5 km apart).
  const allPlaced = [
    ...seed.world.markers.map((m) => ({ label: m.id, lng: m.lng, lat: m.lat })),
    ...seed.cities.features.map((f) => ({ label: f.properties.city, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] })),
    ...seed.world.units.map((u) => ({ label: u.id, lng: u.lng, lat: u.lat })),
  ];
  for (let i = 0; i < allPlaced.length; i += 1) {
    for (let j = i + 1; j < allPlaced.length; j += 1) {
      const km = kmBetween(allPlaced[i].lng, allPlaced[i].lat, allPlaced[j].lng, allPlaced[j].lat);
      if (km < MIN_SEPARATION_KM) throw new Error(`${allPlaced[i].label} and ${allPlaced[j].label} are only ${km.toFixed(2)} km apart`);
    }
  }
  // ---- Stage 2 supply registry assertions -----------------------------------
  const keyRowsBuilt = flattenKeySettlements(seed.world);
  if (keyRowsBuilt.length !== 19) throw new Error(`expected 19 key settlements, got ${keyRowsBuilt.length}`);
  if (keySignature(keyRowsBuilt) !== expectedKeySignature) {
    throw new Error(`key settlements differ from the contract table: ${keySignature(keyRowsBuilt)}`);
  }
  for (const city of CITY_DEFS) {
    const key = keyRowsBuilt.find((row) => row.id === `key-${city.id}`);
    if (!key) throw new Error(`missing key settlement for ${city.id}`);
    if (key.ownerCode !== REGION_BY_ID[city.region].owner) throw new Error(`key ${key.id} owner ${key.ownerCode} != ${REGION_BY_ID[city.region].owner}`);
    if (key.lng !== cityCoords[city.name][0] || key.lat !== cityCoords[city.name][1]) throw new Error(`key ${key.id} coordinates do not match its city feature`);
  }
  if (!sameJson(seed.world.supplyRules, SUPPLY_RULES)) throw new Error(`world.supplyRules ${JSON.stringify(seed.world.supplyRules)} != ${JSON.stringify(SUPPLY_RULES)}`);
  const builtSupply = supplyReportFor(seed.world);
  for (const polity of POLITY_ORDER) {
    const expected = EXPECTED_SUPPLY[polity];
    const actual = builtSupply.polities[polity];
    for (const field of ["cityCount", "cityYield", "facilityCount", "facilityYield", "dailyYield", "upkeep", "manpower", "stock", "cap"]) {
      if (actual[field] !== expected[field]) throw new Error(`supply ${polity}.${field} = ${actual[field]} != expected ${expected[field]}`);
    }
  }
  // Per-region site capacities must match the §1 table exactly.
  for (const id of regionIds) {
    const rows = mergedDefinition.tokens.instances.filter((row) => row.region === id);
    const actual = {};
    for (const row of rows) actual[row.type] = (actual[row.type] ?? 0) + row.capacity;
    const expected = EXPECTED_REGION_SITES[id];
    const expectedKey = SITE_TYPE_ORDER.filter((type) => (expected[type] ?? 0) > 0).map((type) => `${type}:${expected[type]}`).join(",");
    const actualKey = SITE_TYPE_ORDER.filter((type) => (actual[type] ?? 0) > 0).map((type) => `${type}:${actual[type]}`).join(",");
    if (expectedKey !== actualKey) throw new Error(`region ${id} sites ${actualKey} != expected ${expectedKey}`);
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
  const citiesFC = seed.cities;
  const colors = seed.colors;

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
    colors: { data: colors, fileName: "colors.json", mode: "embedded" },
    flags: { fileName: "flags.json", mode: "default" },
    institutionLogos: { fileName: "institution-logos.json", mode: "default" },
    tags: { fileName: "tags.json", mode: "default" },
    stats: { fileName: "stats.json", mode: "default" },
    countries: { fileName: "countries.pmtiles", mode: "default" },
    regions: { fileName: "regions.pmtiles", mode: "default" },
    regionsGeojson: { contentType: "application/json", data: seed.regions, fileName: "regions.geojson", mode: "embedded" },
    citiesGeojson: { contentType: "application/json", data: citiesFC, fileName: "cities.geojson", mode: "embedded" },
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

  return {
    bundle, seed, regionsFC, facts, preFacts, definition: mergedDefinition, builtDefinition: definition,
    scenarioFile, gameFile, citiesFC, colors, doc, siteCoords, landmarkCoords, cityCoords, unitCoords,
    countryRegions, portRegions, stockPath,
  };
};

const writeBuild = async (built) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const sourceDir = path.join(OUT_DIR, "source");
  fs.mkdirSync(sourceDir, { recursive: true });
  fs.writeFileSync(BUNDLE_PATH, `${JSON.stringify(built.bundle, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(sourceDir, "scenario.json"), `${JSON.stringify(built.scenarioFile, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(sourceDir, "game.json"), `${JSON.stringify(built.gameFile, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(sourceDir, "colors.json"), `${JSON.stringify(built.colors, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(sourceDir, "regions.geojson"), JSON.stringify(built.seed.regions), "utf8");
  fs.writeFileSync(path.join(sourceDir, "cities.geojson"), JSON.stringify(built.citiesFC), "utf8");
  fs.writeFileSync(path.join(sourceDir, "world.json"), JSON.stringify(built.seed.world), "utf8");
  return { bundlePath: BUNDLE_PATH, bundleBytes: fs.statSync(BUNDLE_PATH).size, sourceDir };
};

// ---------------------------------------------------------------------------
// Verification (isolated data dir analysis/emutopia-verify-data + server :3030)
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
  try { server.child.kill(); } catch { /* ignore */ }
  await sleep(600);
  if (server.child.exitCode === null) {
    try { server.child.kill("SIGKILL"); } catch { /* ignore */ }
    await sleep(300);
  }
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

const runtimeOwner = (site, facts) => site.owner || facts.regions[site.region]?.owner || "";

// §2 electricity draw per capacity, used for the static full-load balance.
const POWER_DRAW = { office: 10, welfare: 30, factory: 25, metal_mine: 50, rare_mine: 60, onshore_rig: 30, offshore_rig: 40 };

// Approved engine-derived first-tick figures (analysis/war-economy-followups.md §1,
// corrected for the §2 rig parameters: offshore_rig labour 200/capacity and
// electricity 40/capacity).
const EXPECTED_TICK = {
  Emutopia: {
    costCentreWorkers: 59350,
    officeWorkers: 27741673,
    gdpMonthly: 174541359291.67,
    taxRevenue: 48871580601.67,
    payroll: 205375729.17,
    treasuryAfter: 108666204872.5,
    populationAfter: 27842724.5345,
    powerProducedMWh: 11000,
    powerConsumedMWh: 9470,
    powerDiscardedMWh: 1530,
    stocks: { metals: 425000, rare_materials: 40500, parts: 60000, fuel: 118780 },
  },
  Kiwiland: {
    costCentreWorkers: 12000,
    officeWorkers: 5346100,
    gdpMonthly: 25928585000,
    taxRevenue: 7260003800,
    payroll: 32010000,
    treasuryAfter: 19227993800,
    populationAfter: 5366137.15,
    powerProducedMWh: 3000,
    powerConsumedMWh: 1920,
    powerDiscardedMWh: 1080,
    stocks: { metals: 125000, rare_materials: 12500, parts: 20000, fuel: 34940 },
  },
  Kaguland: {
    costCentreWorkers: 1750,
    officeWorkers: 100000,
    gdpMonthly: 33333333.33,
    taxRevenue: 5000000,
    payroll: 320833.33,
    treasuryAfter: 404679166.67,
    populationAfter: 1200000,
    powerProducedMWh: 1000,
    powerConsumedMWh: 130,
    powerDiscardedMWh: 870,
    stocks: { metals: 5000, rare_materials: 500, parts: 1000, fuel: 7480 },
  },
  "Cassowary Rebels": {
    costCentreWorkers: 1150,
    officeWorkers: 478850,
    gdpMonthly: 179568750,
    taxRevenue: 21548250,
    payroll: 237187.5,
    treasuryAfter: 201311062.5,
    populationAfter: 480720,
    powerProducedMWh: 1000,
    powerConsumedMWh: 160,
    powerDiscardedMWh: 840,
    stocks: { metals: 2000, rare_materials: 200, parts: 500, fuel: 1480 },
  },
};
const FULL_LOAD_DEMAND_MWH = { Emutopia: 10020, Kiwiland: 2070, Kaguland: 155, "Cassowary Rebels": 185 };

const verifyIsolated = async (built, { runUi = false } = {}) => {
  const { buildMapFacts } = await load("src/engine/map/mapFacts.js");
  const { advanceWorldLedger } = await load("src/engine/economy/integrate.js");
  const { projectLedger } = await load("src/engine/economy/summary.js");
  const { normalizeWorldState } = await load("src/runtime/gameState.js");

  const bundleBytes = fs.statSync(BUNDLE_PATH).size;
  const bundle = VERIFY_ONLY ? JSON.parse(fs.readFileSync(BUNDLE_PATH, "utf8")) : built.bundle;
  const regionsForVerify = bundle.assets.regionsGeojson.data;
  const buildFacts = buildMapFacts({ regions: regionsForVerify, world: bundle.data.world });
  const definition = bundle.data.world.economyDefinition;
  const worldMarkers = bundle.data.world.markers ?? [];
  const worldUnits = bundle.data.world.units ?? [];
  const cityFeatures = bundle.assets.citiesGeojson.data.features ?? [];
  const bundleSupply = supplyReportFor(bundle.data.world);

  const placedCoords = [
    ...worldMarkers.map((marker) => ({ label: `marker:${marker.id}`, lng: Number(marker.lng), lat: Number(marker.lat) })),
    ...cityFeatures.map((feature) => ({ label: `city:${feature.properties.city}`, lng: Number(feature.geometry.coordinates[0]), lat: Number(feature.geometry.coordinates[1]) })),
    ...worldUnits.map((unit) => ({ label: `unit:${unit.id}`, lng: Number(unit.lng), lat: Number(unit.lat) })),
  ];
  let minSeparationKm = Infinity;
  let duplicateCoords = 0;
  for (let i = 0; i < placedCoords.length; i += 1) {
    for (let j = i + 1; j < placedCoords.length; j += 1) {
      const km = kmBetween(placedCoords[i].lng, placedCoords[i].lat, placedCoords[j].lng, placedCoords[j].lat);
      minSeparationKm = Math.min(minSeparationKm, km);
      if (km === 0) duplicateCoords += 1;
    }
  }

  const offshoreRigMarkers = worldMarkers.filter((marker) => marker.economySite?.type === "offshore_rig").map((marker) => ({
    id: marker.id,
    name: marker.name,
    regionId: marker.regionId,
    lng: marker.lng,
    lat: marker.lat,
    tokenId: marker.economySite.tokenId,
    outsideAllLand: !regionsForVerify.features.some((feature) => pointInGeometry(marker.lng, marker.lat, feature.geometry)),
    distanceToBoundRegionKm: Number(distanceToRegionKm(regionsForVerify, marker.regionId, marker.lng, marker.lat).toFixed(2)),
    distanceToNearestLandKm: Number(nearestRegionDistanceKm(regionsForVerify, marker.lng, marker.lat).toFixed(2)),
  }));

  const verification = {
    schema: "open-megalomania-emutopia-kiwiland-verification/2",
    generatedAt: new Date().toISOString(),
    scenario: {
      id: SCENARIO.id,
      name: SCENARIO.name,
      subtitle: SCENARIO.subtitle,
      description: SCENARIO.description,
      accentColor: SCENARIO.accentColor,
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
      assets: Object.fromEntries(Object.entries(bundle.assets).map(([key, value]) => [key, {
        mode: value.mode,
        fileName: value.fileName,
        ...(value.mode === "embedded" && key !== "cover" ? { dataKind: Array.isArray(value.data?.features) ? "FeatureCollection" : typeof value.data } : {}),
      }])),
    },
    geography: {
      source: built.stockPath ?? stockRegionsPath(),
      method: "polygon-clipping union of stock AUS/NZL/NCL region polygons; rings rounded to 6 decimals; holes and islands preserved",
      sourceRegions: Object.fromEntries(REGION_DEFS.map((region) => [region.id, region.stockIds])),
      droppedStockRegions: ["AUS.1_1", "AUS.3_1", "NZL.4_1", "NZL.10_1", "NZL.13_1"],
    },
    map: {
      regions: buildFacts.stats.regionCount,
      landRegions: buildFacts.stats.landCount,
      coastalLandRegions: buildFacts.stats.coastalLandCount,
      landAdjacencyPairs: buildFacts.stats.landAdjacencyPairs,
      fingerprint: buildFacts.fingerprint,
      expectedFingerprint: EXPECTED_FINGERPRINT,
      fingerprintMatchesExpected: buildFacts.fingerprint === EXPECTED_FINGERPRINT,
      projection: buildFacts.projection,
      regionIds: buildFacts.regionIds,
      regionNames: Object.fromEntries(buildFacts.regionIds.map((id) => [id, buildFacts.regions[id].name])),
      countries: Object.fromEntries(POLITY_ORDER.map((name) => [name, {
        regions: buildFacts.regionIds.filter((id) => buildFacts.regions[id].owner === name),
        regionNames: buildFacts.regionIds.filter((id) => buildFacts.regions[id].owner === name).map((id) => buildFacts.regions[id].name),
        coastal: buildFacts.regionIds.filter((id) => buildFacts.regions[id].owner === name && buildFacts.regions[id].coastal).length,
        portRegions: buildFacts.regionIds.filter((id) => buildFacts.regions[id].owner === name && buildFacts.regions[id].hasPort),
        areaKm2: Number(buildFacts.regionIds.filter((id) => buildFacts.regions[id].owner === name).reduce((sum, id) => sum + buildFacts.regions[id].areaKm2, 0).toFixed(3)),
      }])),
      adjacency: Object.fromEntries(buildFacts.regionIds.map((id) => [id, buildFacts.regions[id].neighbours])),
      expectedAdjacency: EXPECTED_NEIGHBOURS,
      adjacencyMatches: buildFacts.regionIds.every((id) => JSON.stringify([...buildFacts.regions[id].neighbours].sort()) === JSON.stringify(EXPECTED_NEIGHBOURS[id])),
      crossCountryLandBorders: [...new Set(buildFacts.regionIds.flatMap((id) => buildFacts.regions[id].neighbours
        .filter((other) => buildFacts.regions[other].owner !== buildFacts.regions[id].owner)
        .map((other) => [id, other].sort().join("|"))))].sort(),
      polityColors: Object.fromEntries(POLITY_ORDER.map((name) => [name, bundle.assets.colors.data?.[name] ?? null])),
      polityColorHex: Object.fromEntries(POLITY_ORDER.map((name) => [name, bundle.data.world.polityOverrides?.[name]?.color ?? ""])),
      allRegionsCoastal: buildFacts.regionIds.every((id) => buildFacts.regions[id].coastal && buildFacts.regions[id].typeId === "coastal"),
      gid0AllEmpty: regionsForVerify.features.every((feature) => (feature.properties.gid0 ?? "") === ""),
      allNamesMatchContract: buildFacts.regionIds.every((id) => buildFacts.regions[id].name === REGION_BY_ID[id]?.name),
      offshoreRigMarkers,
    },
    definition: {
      id: definition.id,
      label: definition.label,
      mapFingerprint: definition.mapFingerprint,
      fingerprintMatches: definition.mapFingerprint === buildFacts.fingerprint,
      tokenTypes: definition.tokens.types.map((type) => type.id),
      rigTypesPresent: ["onshore_rig", "offshore_rig"].every((type) => definition.tokens.types.some((entry) => entry.id === type)),
      oilfieldTypeAbsent: !definition.tokens.types.some((entry) => entry.id === "oilfield"),
      captureDestructionChance: definition.modern.captureDestructionChance,
      coastalOnlyTypes: definition.tokens.types.filter((type) => type.coastalOnly === true).map((type) => type.id),
      fuelLabel: definition.resources.find((resource) => resource.id === "fuel")?.label ?? "",
      tokenInstances: definition.tokens.instances.length,
      rigInstances: definition.tokens.instances.filter((row) => row.type === "onshore_rig" || row.type === "offshore_rig").map((row) => ({ id: row.id, type: row.type, region: row.region, capacity: row.capacity, reserve: row.reserve ?? null, label: row.label })),
      equipment: definition.modern.equipment.length,
      productionLinesPreSeeded: Object.keys(bundle.data.world.economy?.modern?.lines ?? {}).length,
      runtimeEconomyInScenarioWorld: Object.hasOwn(bundle.data.world, "economy"),
      polities: definition.polities.map((polity) => ({
        polity: polity.polity,
        population: polity.population,
        gdpPerPerson: definition.modern.gdpPerPersonByPolity[polity.polity],
        treasury: polity.treasury,
        taxRate: polity.policies.taxRate,
        stocks: polity.stocks,
        equipmentStock: definition.modern.initialStockpileByPolity[polity.polity] ?? {},
      })),
      sitesByPolity: Object.fromEntries(POLITY_ORDER.map((name) => {
        const rows = definition.tokens.instances.filter((site) => runtimeOwner(site, buildFacts) === name);
        return [name, {
          total: rows.length,
          byType: rows.reduce((acc, row) => { acc[row.type] = (acc[row.type] ?? 0) + row.capacity; return acc; }, {}),
          rigs: rows.filter((row) => row.type === "onshore_rig" || row.type === "offshore_rig").length,
          sites: rows.map((row) => ({ id: row.id, type: row.type, region: row.region, capacity: row.capacity, ...(row.reserve === undefined ? {} : { reserve: row.reserve }), owner: row.owner || buildFacts.regions[row.region].owner, ownerMode: row.owner ? "explicit" : "follows land" })),
        }];
      })),
      sitesByRegion: Object.fromEntries(buildFacts.regionIds.map((id) => {
        const rows = definition.tokens.instances.filter((row) => row.region === id);
        return [id, {
          total: rows.length,
          byType: rows.reduce((acc, row) => { acc[row.type] = (acc[row.type] ?? 0) + row.capacity; return acc; }, {}),
          sites: rows.map((row) => ({ id: row.id, type: row.type, capacity: row.capacity, label: row.label })),
        }];
      })),
      powerBalance: Object.fromEntries(POLITY_ORDER.map((name) => {
        const rows = definition.tokens.instances.filter((site) => runtimeOwner(site, buildFacts) === name);
        const capacity = (type) => rows.filter((row) => row.type === type).reduce((sum, row) => sum + row.capacity, 0);
        const powerCapacity = capacity("power");
        const demand = SITE_TYPE_ORDER.reduce((sum, type) => sum + capacity(type) * (POWER_DRAW[type] ?? 0), 0);
        return [name, {
          powerCapacity,
          powerMWh: powerCapacity * 1000,
          fullLoadDemandMWh: demand,
          fullLoadCovered: powerCapacity * 1000 >= demand,
          spareMWh: powerCapacity * 1000 - demand,
          officeCapacity: capacity("office"),
          housingCapacity: capacity("office") * 50000,
          welfareCapacity: capacity("welfare"),
          welfareCoveragePeople: capacity("welfare") * 250000,
          factoryICPerDay: capacity("factory"),
          onshoreRigCapacity: capacity("onshore_rig"),
          offshoreRigCapacity: capacity("offshore_rig"),
          rigElectricityMWh: capacity("onshore_rig") * POWER_DRAW.onshore_rig + capacity("offshore_rig") * POWER_DRAW.offshore_rig,
        }];
      })),
    },
    markers: {
      total: worldMarkers.length,
      economySites: worldMarkers.filter((marker) => marker.economySite).length,
      landmarks: worldMarkers.filter((marker) => !marker.economySite).length,
      ports: worldMarkers.filter((marker) => marker.kind === "port").length,
      portRegions: worldMarkers.filter((marker) => marker.kind === "port").map((marker) => ({ id: marker.id, name: marker.name, regionId: marker.regionId, hasPort: buildFacts.regions[marker.regionId]?.hasPort === true })).sort((a, b) => a.id.localeCompare(b.id)),
      landmarkPlacements: worldMarkers.filter((marker) => !marker.economySite).map((marker) => ({ id: marker.id, name: marker.name, kind: marker.kind, regionId: marker.regionId })),
      cities: cityFeatures.length,
      cityNames: cityFeatures.map((feature) => feature.properties.city),
      capitals: cityFeatures.filter((feature) => feature.properties.capital === "primary").map((feature) => feature.properties.city),
      capitalDetails: cityFeatures.filter((feature) => feature.properties.capital === "primary").map((feature) => ({ city: feature.properties.city, lng: feature.geometry.coordinates[0], lat: feature.geometry.coordinates[1] })),
      cityDetails: cityFeatures.map((feature) => ({
        city: feature.properties.city,
        country: feature.properties.country ?? "",
        capital: feature.properties.capital === "primary",
        lng: feature.geometry.coordinates[0],
        lat: feature.geometry.coordinates[1],
      })),
      siteDetails: worldMarkers.filter((marker) => marker.economySite).map((marker) => ({
        id: marker.id,
        label: marker.name,
        type: marker.economySite.type,
        regionId: marker.regionId,
        ownerCode: marker.ownerCode,
        lng: marker.lng,
        lat: marker.lat,
      })),
      units: worldUnits.length,
      unitNames: worldUnits.map((unit) => unit.name),
      unitDetails: worldUnits.map((unit) => ({ id: unit.id, name: unit.name, type: unit.type, ownerCode: unit.ownerCode, lng: unit.lng, lat: unit.lat, echelon: unit.echelon ?? null, maneuverClass: unit.maneuverClass ?? null })),
      placedFeatures: placedCoords.length,
      distinctCoordinatePairs: duplicateCoords === 0,
      minSeparationKm: Number(minSeparationKm.toFixed(3)),
      allSitesBound: definition.tokens.instances.every((site) => {
        const marker = worldMarkers.find((entry) => entry.economySite?.tokenId === site.id);
        return Boolean(marker && marker.regionId === site.region && marker.economySite.type === site.type && marker.economySite.capacity === site.capacity && (marker.economySite.reserve ?? null) === (site.reserve ?? null));
      }),
      noMarkerIdDuplicates: new Set(worldMarkers.map((marker) => marker.id)).size === worldMarkers.length,
      sample: worldMarkers.slice(0, 3).map((marker) => ({ id: marker.id, name: marker.name, kind: marker.kind, regionId: marker.regionId, ownerCode: marker.ownerCode, lng: marker.lng, lat: marker.lat })),
    },
    supply: {
      expected: EXPECTED_SUPPLY,
      expectedKeys: EXPECTED_KEYS,
      rules: bundle.data.world.supplyRules ?? null,
      keySettlements: bundle.data.world.keySettlements ?? null,
      keys: flattenKeySettlements(bundle.data.world),
      bundle: bundleSupply,
      served: null,
      normalized: null,
    },
    isolated: {},
    tick: {},
    ui: null,
    limitations: [],
  };

  // ---- isolated server: import bundle, create game, read runtime -------------
  const dataPrep = prepareIsolatedDataDir();
  verification.isolated = { dataDir: DATA_DIR, port: PORT, copiedFrom: dataPrep.copiedFrom, skipped: dataPrep.skipped };
  const server = await startServer();
  try {
    const importResponse = await api("POST", "/api/scenarios/import", bundle);
    if (!importResponse.ok) throw new Error(`scenario import failed (${importResponse.status}): ${importResponse.text.slice(0, 500)}`);
    const importedScenario = importResponse.json.scenario;
    const scenarioId = importedScenario.id;
    verification.isolated.import = {
      httpStatus: importResponse.status,
      scenarioId,
      name: importedScenario.name,
      subtitle: importedScenario.subtitle,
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
      listedEconomyFeature: listed?.features?.economy ?? null,
      listedEconomyEnabled: Boolean(listed?.features?.economy && listed.features.economy.enabled !== false && ["constrained", "shadow", "abundant"].includes(listed.features.economy.mode)),
      listedFrontsFeature: listed?.features?.fronts ?? null,
    };

    const createResponse = await api("POST", "/api/games", {
      id: "emutopia-session",
      scenarioId,
      name: "Emutopia vs Kiwiland Session",
      setActive: true,
    });
    if (!createResponse.ok) throw new Error(`game create failed (${createResponse.status}): ${createResponse.text.slice(0, 500)}`);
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
      gamesListed: Array.isArray(gamesListResponse.json?.games) ? gamesListResponse.json.games.map((entry) => entry.id) : [],
    };

    const gameResponse = await api("GET", `/api/games/${gameId}`);
    if (!gameResponse.ok) throw new Error(`GET game failed (${gameResponse.status})`);
    const gameData = gameResponse.json.data;
    const gameWorld = gameData.world;
    const gameFile = gameData.game;
    const normalizedGameWorld = normalizeWorldState(gameWorld);
    verification.supply.served = {
      keySettlements: gameWorld.keySettlements ?? null,
      supplyRules: gameWorld.supplyRules ?? null,
      report: supplyReportFor(gameWorld),
    };
    verification.supply.normalized = {
      keySettlements: normalizedGameWorld.keySettlements ?? null,
      supplyRules: normalizedGameWorld.supplyRules ?? null,
      report: supplyReportFor(normalizedGameWorld),
    };

    // The served scenario assets, as the game would read them from the API.
    const servedRegionsResponse = await api("GET", `/api/scenarios/${scenarioId}/assets/regionsGeojson`);
    const servedCitiesResponse = await api("GET", `/api/scenarios/${scenarioId}/assets/citiesGeojson`);
    const servedColorsResponse = await api("GET", `/api/scenarios/${scenarioId}/assets/colors`);
    const servedRegions = servedRegionsResponse.json;
    const servedFacts = buildMapFacts({ regions: servedRegions, world: gameWorld });

    verification.isolated.runtime = {
      gameGetStatus: gameResponse.status,
      gameFile,
      worldRules: gameWorld.worldRules,
      hasEconomyDefinition: Boolean(gameWorld.economyDefinition),
      definitionId: gameWorld.economyDefinition?.id,
      definitionFingerprint: gameWorld.economyDefinition?.mapFingerprint,
      runtimeEconomyPresent: Object.hasOwn(gameWorld, "economy"),
      customRegions: gameWorld.customRegions,
      customCities: gameWorld.customCities,
      regionsServed: Array.isArray(servedRegions?.features) ? servedRegions.features.length : 0,
      citiesServed: Array.isArray(servedCitiesResponse.json?.features) ? servedCitiesResponse.json.features.length : 0,
      colorsServed: servedColorsResponse.json,
      markers: Array.isArray(gameWorld.markers) ? gameWorld.markers.length : 0,
      units: Array.isArray(gameWorld.units) ? gameWorld.units.length : 0,
      formationDetails: (gameWorld.units ?? []).map((unit) => ({
        id: unit.id,
        echelon: unit.echelon ?? null,
        maneuverClass: unit.maneuverClass ?? null,
        shipClass: unit.shipClass ?? null,
      })),
      recomputedFingerprint: servedFacts.fingerprint,
      fingerprintMatches: gameWorld.economyDefinition?.mapFingerprint === servedFacts.fingerprint && servedFacts.fingerprint === buildFacts.fingerprint,
      servedTokenInstances: gameWorld.economyDefinition?.tokens?.instances?.length,
      servedSitesMatchBundle: JSON.stringify((gameWorld.economyDefinition?.tokens?.instances ?? []).map((site) => [site.id, site.type, site.region, site.capacity, site.owner ?? ""]).sort())
        === JSON.stringify((definition.tokens.instances ?? []).map((site) => [site.id, site.type, site.region, site.capacity, site.owner ?? ""]).sort()),
      initialLines: Object.keys(gameWorld.economy?.modern?.lines ?? {}).length,
      initialConstructions: Object.keys(gameWorld.economy?.modern?.constructions ?? {}).length,
    };
    if (!verification.isolated.runtime.fingerprintMatches) {
      throw new Error(`runtime fingerprint mismatch: served=${servedFacts.fingerprint} definition=${gameWorld.economyDefinition?.mapFingerprint}`);
    }
    if (verification.isolated.runtime.runtimeEconomyPresent) throw new Error("fresh game world unexpectedly carries runtime economy state");

    // ---- first engine-only month: 2016-01-01 -> 2016-01-31 (30 days = 1 tick) --
    const before = JSON.parse(JSON.stringify(gameWorld));
    const advanced = advanceWorldLedger(gameWorld, {
      mapFacts: servedFacts,
      fromDate: gameFile.gameDate || START_DATE,
      toDate: FIRST_TICK_DATE,
      round: gameFile.round ?? 1,
      mode: "constrained",
      plan: "engine-only",
    });
    if (!advanced.active) throw new Error("engine ledger did not activate for the first tick");
    const economy = advanced.world.economy;
    const economyAfterFile = advanced.world.economyDefinition;
    const projection = projectLedger({
      definition: economyAfterFile,
      state: economy,
      mode: "constrained",
      player: SCENARIO.playerCountry,
      focusPolity: SCENARIO.playerCountry,
    });
    const projectionFor = (name) => projection.polities.find((row) => row.polity === name) ?? null;

    const tickPolities = {};
    for (const name of POLITY_ORDER) {
      const state = economy.polities[name];
      const modern = economy.modern.polities[name];
      const projected = projectionFor(name);
      const tokens = Object.values(economy.tokens).filter((token) => token.owner === name);
      const tokenTypeOf = (type) => tokens.filter((token) => token.type === type);
      const powerProduced = Number(state.flows?.output?.electricity ?? 0);
      const powerConsumed = Number(state.flows?.consumed?.electricity ?? 0);
      const powerDiscarded = Number(state.flows?.discarded?.electricity ?? 0);
      const officeCapacity = tokenTypeOf("office").reduce((sum, token) => sum + token.capacity, 0);
      const welfareCapacity = tokenTypeOf("welfare").reduce((sum, token) => sum + token.capacity, 0);
      const factoryCapacity = tokenTypeOf("factory").reduce((sum, token) => sum + token.capacity, 0);
      tickPolities[name] = {
        populationBefore: modern.welfare.populationBefore,
        populationAfter: modern.welfare.populationAfter,
        officeWorkers: modern.officeWorkers,
        costCentreWorkers: modern.costCentreWorkers,
        unemployed: modern.unemployed,
        gdpMonthly: modern.gdpMonthly,
        annualisedGdp: modern.gdpMonthly * 12,
        taxRevenue: modern.taxRevenue,
        payroll: modern.payroll,
        interest: modern.interest,
        borrowing: modern.borrowing,
        financingGap: modern.financingGap,
        fundedRatio: modern.fundedRatio,
        welfare: modern.welfare,
        factory: modern.factory,
        officeCapacity,
        welfareCapacity,
        factoryCapacity,
        onshoreRigCapacity: tokenTypeOf("onshore_rig").reduce((sum, token) => sum + token.capacity, 0),
        offshoreRigCapacity: tokenTypeOf("offshore_rig").reduce((sum, token) => sum + token.capacity, 0),
        powerProducedMWh: powerProduced,
        powerConsumedMWh: powerConsumed,
        powerDiscardedMWh: powerDiscarded,
        powerBalanced: nearly(powerProduced - powerConsumed - powerDiscarded, 0, 0.01),
        treasuryBefore: POLITY_OPTIONS.find((entry) => entry.polity === name).treasury,
        treasuryAfter: state.treasury,
        debt: state.debt,
        stocks: state.stocks,
        stockpile: projected?.modern?.stockpile ?? [],
        tokensOwned: tokens.length,
        lines: Object.keys(economy.modern.lines).filter((lineId) => economy.modern.lines[lineId].polity === name).length,
        constructions: Object.keys(economy.modern.constructions).filter((id) => economy.modern.constructions[id].polity === name).length,
        bottlenecks: state.bottlenecks.map((entry) => ({ code: entry.code, message: entry.message })),
        flowsUnmet: state.flows?.unmet ?? {},
      };
    }
    verification.tick = {
      mode: advanced.forecast?.mode ?? economy.lastTick?.mode,
      plan: advanced.forecast?.plan ?? "engine-only",
      fromDate: advanced.forecast?.fromDate,
      toDate: advanced.forecast?.toDate,
      ticks: economy.ticks,
      tickDates: economy.history.map((entry) => entry.date),
      lastTickDate: economy.lastTickDate,
      events: advanced.events.map((event) => ({ id: event.id, date: event.date, title: event.title, description: event.description, code: event.code })),
      eventCount: advanced.events.length,
      rejectedCommands: (advanced.reports?.[0]?.rejectedCommands ?? []).length,
      runtimeEconomyPresentBefore: Object.hasOwn(before, "economy"),
      runtimeEconomyPresentAfter: Object.hasOwn(advanced.world, "economy"),
      linesAfter: Object.keys(economy.modern.lines).length,
      constructionsAfter: Object.keys(economy.modern.constructions).length,
      pendingOrdersAfter: economy.modern.pendingOrders.length,
      polities: tickPolities,
    };
    verification.checks = runChecks(verification, buildFacts, definition);
    verification.passed = verification.checks.every((check) => check.pass);

    // ---- Stage 3: captures, region control, control rights and supply --------
    // Offline, on clones: raw served world for control/supply, the already-ticked
    // ledger world for control-rights transfers and the next modern tick.
    try {
      const stage3 = await stage3Checks({
        servedWorld: gameWorld,
        tickedWorld: advanced.world,
        mapFacts: servedFacts,
      });
      verification.stage3 = stage3.report;
      verification.checks.push(...stage3.checks);
    } catch (error) {
      verification.stage3 = { error: String(error?.message || error) };
      verification.checks.push({
        name: "Stage 3: capture, region-control, supply and control-rights checks ran on the served world and the ticked ledger world",
        pass: false,
        detail: String(error?.stack || error).slice(0, 1200),
      });
    }
    verification.passed = verification.checks.every((check) => check.pass);

    // ---- Stage 4: AI command, self-acting nations, engine-first skips --------
    // Offline, on clones of the served world: forecast/staff parity, staff
    // captures/raises, a staff war declaration with calls-to-arms, an
    // engine-opened war by a player Capture at peace, Actions plan execution
    // against a real modern economy state, manual precedence, the story spawn
    // restriction and the save round-trip.
    try {
      const stage4 = await stage4Checks({ servedWorld: gameWorld });
      verification.stage4 = stage4.report;
      verification.checks.push(...stage4.checks);
    } catch (error) {
      verification.stage4 = { error: String(error?.message || error) };
      verification.checks.push({
        name: "Stage 4: forecast/staff, AI wars and calls-to-arms, Actions plan execution, spawn restriction and save round-trip checks ran on the served world",
        pass: false,
        detail: String(error?.stack || error).slice(0, 1200),
      });
    }
    verification.passed = verification.checks.every((check) => check.pass);

    // ---- optional headless UI probe -------------------------------------------
    if (runUi) {
      try {
        verification.ui = await runUiProbe({ scenarioId, gameId, bundle, servedFacts });
      } catch (error) {
        verification.ui = { ok: false, error: String(error?.message || error), consoleErrors: [] };
      }
      const ui = verification.ui;
      const expectedRegionNames = [...new Set(REGION_DEFS.map((region) => region.name))].sort();
      const uiMapReal = Array.isArray(ui?.map?.regionIds)
        && JSON.stringify(ui.map.regionIds) === JSON.stringify(REGION_IDS)
        && JSON.stringify(ui.map.regionNames ?? []) === JSON.stringify(expectedRegionNames);
      const uiCore = Boolean(ui?.ok
        && ui.library?.hasScenarioCard
        && ui.map?.customRegionLayers?.length > 0
        && ui.map?.sources?.includes("custom-regions-source")
        && uiMapReal
        && ui.engineOnlySkip?.completed
        && ui.engineOnlySkip?.ticks === 1
        && ui.engineOnlySkip?.gameDate === "2016-01-31"
        && (ui.consoleErrors?.length ?? 0) === 0);
      verification.checks.push({
        name: "headless UI: Scenarios lists the scenario, game opens, custom-regions map renders the 16 real Australia/NZ/Kaguland/North-East Australia regions, engine-only 1-month skip completes (2016-01-31, ticks=1, zero console errors)",
        pass: uiCore,
        detail: JSON.stringify({
          ok: ui?.ok,
          scenarioCard: ui?.library?.hasScenarioCard,
          mapHandle: ui?.map?.hasMapHandle,
          customRegionLayers: ui?.map?.customRegionLayers,
          mapRegionIds: ui?.map?.regionIds ?? null,
          mapRegionNames: ui?.map?.regionNames ?? null,
          mapRealRegionIdsAndNames: uiMapReal,
          skip: ui?.engineOnlySkip ? { attempted: ui?.engineOnlySkip.attempted, completed: ui?.engineOnlySkip.completed, gameDate: ui?.engineOnlySkip.gameDate, ticks: ui?.engineOnlySkip.ticks } : null,
          consoleErrors: ui?.consoleErrors?.length ?? 0,
        }),
      });
      verification.checks.push({
        name: "headless UI: Ledger shows the tick-1 ledger after the skip (Ticks 1, last tick 2016-01-31, GDP figure, Oil / Gas stockpile, no bottlenecks)",
        pass: Boolean(ui?.ledger?.ranAtLeastOneTick && ui?.ledger?.ticksOne && ui?.ledger?.lastTickShowsJan31 && ui?.ledger?.hasGdpFigure && ui?.ledger?.hasOilGas && /No bottlenecks are recorded/.test(ui?.ledger?.excerpt ?? "")),
        detail: JSON.stringify({ ranAtLeastOneTick: ui?.ledger?.ranAtLeastOneTick, ticksOne: ui?.ledger?.ticksOne, lastTickShowsJan31: ui?.ledger?.lastTickShowsJan31, hasGdpFigure: ui?.ledger?.hasGdpFigure, hasOilGas: ui?.ledger?.hasOilGas, hasCassowaryRebels: ui?.ledger?.hasCassowaryRebels }),
      });
      verification.checks.push({
        name: "headless UI: Construction drawer offers Onshore Oil Rig and Offshore Oil Rig",
        pass: Boolean(ui?.construction?.panelFound && ui?.construction?.hasOnshoreRig && ui?.construction?.hasOffshoreRig),
        detail: JSON.stringify({ panelFound: ui?.construction?.panelFound, hasOnshoreRig: ui?.construction?.hasOnshoreRig, hasOffshoreRig: ui?.construction?.hasOffshoreRig, hasDemolish: ui?.construction?.hasDemolish }),
      });
      verification.passed = verification.checks.every((check) => check.pass);
    }
    verification.limitations = [
      "The modern factory pool starts idle by design: no production lines or construction projects are pre-seeded, so the first tick uses 0 of 22 IC/day (Emutopia), 0 of 6 (Kiwiland), 0 of 1 (Kaguland) and 0 of 1 (Cassowary Rebels). Full-load electricity is checked statically against the installed sites (Emutopia 11,000 MWh vs 10,020 MWh demand; Kiwiland 3,000 vs 2,070; Kaguland 1,000 vs 155; Cassowary Rebels 1,000 vs 185).",
      "First-tick figures follow the §2 rig parameters: offshore rigs use 200 workers and 40 MWh of electricity per capacity. That makes Emutopia's cost-centre workforce 59,350 (one QLD offshore rig at 200 workers replaces the old oilfield's 150) and Kaguland's power draw 130 MWh (offshore rig 0.5 capacity × 40). §1 of analysis/war-economy-followups.md was corrected by the lead to match: Emutopia GDP $174,541,359,291.67, tax $48,871,580,601.67, payroll $205,375,729.17, treasury $108,666,204,872.50; Kaguland power 1,000 / 130 / 870.",
      "Kaguland is deliberately a minor economy: 2 office capacity houses 100,000 people, so its first tick employs 100,000 of 1,200,000 people, generates $33.33M monthly GDP, covers 750,000 people with welfare (62.5%) and does not grow until more offices are built. No bottleneck is recorded because its welfare sites run at full capacity.",
      "The Cassowary Rebels are deliberately a small breakaway economy: 480,000 people, 10 office capacity, welfare for 500,000 and one power plant; its first tick employs 478,850 office workers and 1,150 cost-centre workers, generates $179.57M monthly GDP, covers its population with welfare (100%) and grows by 0.15% like the other full-welfare polities. Its one factory sits idle until the player or AI starts a line.",
      "The map is real Australia / New Zealand / New Caledonia geometry extracted from the stock regions (owner/gid0 AUS, NZL, NCL) and drawn on the built-in unlabelled ocean-relief basemap (world.basemap = 'ocean', world.background = null): no stock labels or stock cities are shown (customRegions and customCities are both true), but Earth's coastlines remain visible under the regions, now matching the real landmasses. North-East Australia is the part of stock Queensland north of latitude -20.5 (Cape York, Cairns and Townsville); the rest stays Emutopia's Queensland. Tiny external AU territories (Ashmore and Cartier, Coral Sea Islands) and NZ outlying islands (Chatham, Northern, Southern) are dropped from the regions.",
      "Coastal cities whose exact centre falls in the water of the coarse stock polygons (Darwin, Port Kagu, Cairns) and a few coastal ports were moved a few kilometres inland to the nearest interior point; all other cities use their real coordinates. Every site, landmark, city and unit coordinate is distinct and at least 1.5 km apart. The two offshore rigs (QLD Cassowary Shelf Gas, KAG-I Reefwatch Offshore Rig) sit just offshore (about 27 km and 9 km from their bound coast) but are bound to their coastal region id on the marker and token. Every Australian city has at least one starting building within 150 km; the NSW office/welfare/power capacities are split between Sydney and Canberra so the regional totals and first-tick figures stay unchanged.",
      "The two offshore rig markers are intentionally outside all region polygons (just offshore) while carrying regionId EMU-QLD / KAG-I; every other marker, city and unit is inside its region. Port markers (8) all sit inside their regions so MapFacts detects those regions as hasPort. The only cross-country land border is the Cassowary Rebels' front with Emutopia along the North-East Australia–Northern Territory and North-East Australia–Queensland borders.",
      "UI evidence was captured against the dist/ build present at verification time. Re-run `node analysis/emutopia-scenario-build.mjs --ui` after the final UI build to refresh the UI evidence.",
      "The isolated verification starts from a fresh data dir copied from server/data minus ai-secrets.json, logs, agent and games; it never touches the live save, the live server on port 3022, analysis/emutopia-data or ports 3000/3021. The offline first-tick check and the headless UI skip are independent: the offline check runs on a copy of the game world, while the UI skip commits to the isolated game (games/emutopia-session) through the real runtime APIs.",
      "Stage 2 supply registry: all 19 cities are key settlements (one array per region, key-<cityId>, ownerCode from the region owner, administrative flag only for the cities the contract marks admin), and world.supplyRules is { version: 1, startingStockMultiplier: 3 }. Yields (cities 25 + pop/50,000; factory +20, power +10, rig +15, metal/rare mine +5 per controlled token instance), upkeep (naval 0, air 10, land 10 x echelon weight x class upkeep), manpower (pop/100) and starting stock (round(yield x 3)) are recomputed independently by the build script and checked against the contract figures in verification.json under supply; the served game world and the client's normalizeWorldState are checked to carry the same registry.",
    ];
  } finally {
    if (!KEEP_SERVER) await stopServer(server);
    else verification.isolated.serverKeptRunningOnPort = PORT;
  }
  verification.isolated.serverStopped = !KEEP_SERVER;
  return verification;
};

// Exact first-tick expectations, derived from the preset rules and the §1 site
// table. Every figure below is checked against the actual tick output; any
// drift fails verification.
const runChecks = (verification, buildFacts, definition) => {
  const checks = [];
  const add = (name, pass, detail = "") => checks.push({ name, pass: Boolean(pass), ...(detail ? { detail: String(detail) } : {}) });
  const map = verification.map;
  const def = verification.definition;
  const tick = verification.tick;
  const runtime = verification.isolated.runtime;
  const markers = verification.markers;
  const mapRegionKey = (ids) => JSON.stringify([...ids].sort());

  add("map has 16 regions: 7 Emutopia, 5 Kiwiland, 3 Kaguland, 1 Cassowary Rebels (exact ids and names)",
    map.regions === 16 && map.landRegions === 16 && map.coastalLandRegions === 16
      && map.countries.Emutopia?.regions.length === 7
      && map.countries.Kiwiland?.regions.length === 5
      && map.countries.Kaguland?.regions.length === 3
      && map.countries["Cassowary Rebels"]?.regions.length === 1
      && map.countries["Cassowary Rebels"].regions[0] === "CSW-NE"
      && mapRegionKey(map.regionIds) === mapRegionKey(REGION_IDS)
      && map.allNamesMatchContract === true && map.gid0AllEmpty === true,
    JSON.stringify({ regions: map.regions, byCountry: Object.fromEntries(POLITY_ORDER.map((name) => [name, map.countries[name].regions])), names: map.regionNames }));
  add("all 16 regions are coastal (typeId coastal); every country has port regions detected as hasPort",
    map.allRegionsCoastal === true
      && POLITY_ORDER.every((name) => map.countries[name]?.portRegions?.length > 0)
      && markers.portRegions.every((port) => port.hasPort === true),
    JSON.stringify({ coastal: Object.fromEntries(POLITY_ORDER.map((name) => [name, map.countries[name].coastal])), portRegions: Object.fromEntries(POLITY_ORDER.map((name) => [name, map.countries[name].portRegions])) }));
  add("the only cross-country land border is the Cassowary Rebels' front with Emutopia (North-East Australia against the Northern Territory and Queensland)",
    JSON.stringify(map.crossCountryLandBorders) === JSON.stringify(["CSW-NE|EMU-NT", "CSW-NE|EMU-QLD"]) && map.adjacencyMatches === true,
    JSON.stringify(map.crossCountryLandBorders));
  add("expected land adjacency: Emutopia 9 internal pairs, Kiwiland 3, Kaguland 1, Cassowary Rebels 0 internal; 2 cross-country pairs (15 total)",
    map.landAdjacencyPairs === 15 && map.adjacencyMatches === true
      && map.adjacency["EMU-WA"].join(",") === "EMU-NT,EMU-SA"
      && map.adjacency["EMU-NT"].join(",") === "CSW-NE,EMU-QLD,EMU-SA,EMU-WA"
      && map.adjacency["EMU-SA"].join(",") === "EMU-NSW,EMU-NT,EMU-QLD,EMU-VIC,EMU-WA"
      && map.adjacency["EMU-QLD"].join(",") === "CSW-NE,EMU-NSW,EMU-NT,EMU-SA"
      && map.adjacency["CSW-NE"].join(",") === "EMU-NT,EMU-QLD"
      && map.adjacency["EMU-NSW"].join(",") === "EMU-QLD,EMU-SA,EMU-VIC"
      && map.adjacency["EMU-VIC"].join(",") === "EMU-NSW,EMU-SA"
      && map.adjacency["EMU-TAS"].length === 0
      && map.adjacency["KIW-NA"].join(",") === "KIW-WB"
      && map.adjacency["KIW-WB"].join(",") === "KIW-LN,KIW-NA"
      && map.adjacency["KIW-LN"].join(",") === "KIW-WB"
      && map.adjacency["KIW-CS"].join(",") === "KIW-SL"
      && map.adjacency["KIW-SL"].join(",") === "KIW-CS"
      && map.adjacency["KAG-N"].join(",") === "KAG-S"
      && map.adjacency["KAG-S"].join(",") === "KAG-N"
      && map.adjacency["KAG-I"].length === 0,
    `pairs=${map.landAdjacencyPairs} adjacency=${JSON.stringify(map.adjacency)}`);
  add("Cassowary Rebels hold North-East Australia as a yellow nation (CSW-NE, color #e8c62a), with Cairns as their capital",
    map.countries["Cassowary Rebels"]?.regions.join(",") === "CSW-NE"
      && JSON.stringify(map.polityColors["Cassowary Rebels"]) === JSON.stringify([232, 198, 42])
      && map.polityColorHex["Cassowary Rebels"] === "#e8c62a"
      && markers.capitals.includes("Cairns")
      && markers.cityDetails.some((city) => city.city === "Cairns" && city.country === "Cassowary Rebels" && city.capital === true),
    JSON.stringify({ regions: map.countries["Cassowary Rebels"]?.regions, color: map.polityColors["Cassowary Rebels"], hex: map.polityColorHex["Cassowary Rebels"], capitals: markers.capitals }));
  add("definition mapFingerprint matches bundle MapFacts and the expected real-geography fingerprint",
    def.fingerprintMatches === true && map.fingerprintMatchesExpected === true && map.fingerprint === EXPECTED_FINGERPRINT,
    `${def.mapFingerprint} / map ${map.fingerprint} / expected ${EXPECTED_FINGERPRINT}`);
  add("served scenario fingerprint matches runtime world + definition",
    runtime.fingerprintMatches === true && runtime.recomputedFingerprint === EXPECTED_FINGERPRINT,
    runtime.recomputedFingerprint);
  add("economy catalog has 90 equipment items and 67 token instances",
    def.equipment === 90 && def.tokenInstances === 67,
    `equipment=${def.equipment} tokens=${def.tokenInstances}`);
  add("buildable token types are the 8 modern types with onshore_rig + offshore_rig (no oilfield); 5 rig instances (3 onshore, 2 offshore)",
    def.rigTypesPresent === true && def.oilfieldTypeAbsent === true
      && def.tokenTypes.length === 8 && def.tokenTypes.includes("onshore_rig") && def.tokenTypes.includes("offshore_rig")
      && def.rigInstances.length === 5
      && def.rigInstances.filter((rig) => rig.type === "onshore_rig").length === 3
      && def.rigInstances.filter((rig) => rig.type === "offshore_rig").length === 2
      && def.coastalOnlyTypes.join(",") === "offshore_rig"
      && def.fuelLabel === "Oil / Gas" && def.captureDestructionChance === 0.25,
    JSON.stringify({ tokenTypes: def.tokenTypes, rigs: def.rigInstances, coastalOnlyTypes: def.coastalOnlyTypes, fuelLabel: def.fuelLabel }));
  add("scenario world has no runtime economy and no pre-seeded lines/constructions",
    def.runtimeEconomyInScenarioWorld === false && def.productionLinesPreSeeded === 0 && runtime.runtimeEconomyPresent === false && runtime.initialLines === 0 && runtime.initialConstructions === 0);
  add("all 67 economy sites have markers with regionId + economySite bindings; 83 markers = 67 sites + 16 landmarks; 8 ports; 19 cities; 11 units",
    markers.allSitesBound === true && markers.economySites === 67 && markers.landmarks === 16 && markers.total === 83 && markers.ports === 8
      && markers.cities === 19 && markers.units === 11 && markers.noMarkerIdDuplicates === true
      && runtime.markers === 83 && runtime.units === 11 && runtime.citiesServed === 19,
    JSON.stringify({ economySites: markers.economySites, landmarks: markers.landmarks, total: markers.total, ports: markers.ports, cities: markers.cities, units: markers.units, capitals: markers.capitals }));
  add("every site, landmark, city and unit coordinate is distinct (min separation >= 1.5 km)",
    markers.distinctCoordinatePairs === true && markers.minSeparationKm >= 1.5 && markers.placedFeatures === 113,
    JSON.stringify({ placedFeatures: markers.placedFeatures, distinct: markers.distinctCoordinatePairs, minSeparationKm: markers.minSeparationKm }));
  const unitById = Object.fromEntries((markers.unitDetails ?? []).map((unit) => [unit.id, unit]));
  const capitalByName = Object.fromEntries((markers.capitalDetails ?? []).map((capital) => [capital.city, capital]));
  const kmFromCapital = (unit, city) => {
    const capital = capitalByName[city];
    if (!unit || !capital) return Infinity;
    const meanLat = ((unit.lat + capital.lat) / 2) * Math.PI / 180;
    return Math.hypot((unit.lng - capital.lng) * Math.cos(meanLat), unit.lat - capital.lat) * 111.32;
  };
  const emuCapitalUnit = unitById["emu-canberra-capital-guards"];
  const kiwCapitalUnit = unitById["kiw-wellington-city-rifles"];
  const cswCapitalUnit = unitById["csw-cairns-guards"];
  add("Emutopia, Kiwiland and the Cassowary Rebels each start with an infantry battalion at their capital (Canberra, Wellington, Cairns)",
    emuCapitalUnit?.type === "infantry" && emuCapitalUnit?.ownerCode === "Emutopia" && emuCapitalUnit?.name === "Canberra Capital Guards"
      && kiwCapitalUnit?.type === "infantry" && kiwCapitalUnit?.ownerCode === "Kiwiland" && kiwCapitalUnit?.name === "Wellington City Rifles"
      && cswCapitalUnit?.type === "infantry" && cswCapitalUnit?.ownerCode === "Cassowary Rebels" && cswCapitalUnit?.name === "Cairns People's Guards"
      && emuCapitalUnit?.echelon === "battalion" && emuCapitalUnit?.maneuverClass === "infantry"
      && kiwCapitalUnit?.echelon === "battalion" && kiwCapitalUnit?.maneuverClass === "infantry"
      && cswCapitalUnit?.echelon === "battalion" && cswCapitalUnit?.maneuverClass === "irregular"
      && kmFromCapital(emuCapitalUnit, "Canberra") <= 75 && kmFromCapital(kiwCapitalUnit, "Wellington") <= 75 && kmFromCapital(cswCapitalUnit, "Cairns") <= 75,
    JSON.stringify({
      emutopia: emuCapitalUnit ? { name: emuCapitalUnit.name, type: emuCapitalUnit.type, kmFromCanberra: Number(kmFromCapital(emuCapitalUnit, "Canberra").toFixed(1)) } : null,
      kiwiland: kiwCapitalUnit ? { name: kiwCapitalUnit.name, type: kiwCapitalUnit.type, kmFromWellington: Number(kmFromCapital(kiwCapitalUnit, "Wellington").toFixed(1)) } : null,
      cassowaryRebels: cswCapitalUnit ? { name: cswCapitalUnit.name, type: cswCapitalUnit.type, kmFromCairns: Number(kmFromCapital(cswCapitalUnit, "Cairns").toFixed(1)) } : null,
    }));
  const runtimeFormations = verification.isolated.runtime.formationDetails ?? [];
  const formationById = Object.fromEntries(runtimeFormations.map((unit) => [unit.id, unit]));
  const expectedFormations = {
    "emu-1st-cassowary-guards": ["brigade", "infantry"],
    "emu-canberra-capital-guards": ["battalion", "infantry"],
    "emu-sunward-armoured": ["brigade", "armour"],
    "kiw-auckland-rifles": ["brigade", "infantry"],
    "kiw-wellington-city-rifles": ["battalion", "infantry"],
    "kiw-wellington-guards": ["battalion", "garrison"],
    "kiw-southern-air-wing": [null, "air"],
    "csw-cairns-guards": ["battalion", "irregular"],
    "kag-driftwood-volunteers": ["battalion", "infantry"],
    "kag-kagu-home-guard": ["battalion", "garrison"],
  };
  add("starting formations carry echelons and roles through the server (brigades 3 battalions, Cassowary guards irregular, garrisons and air wing marked)",
    Object.entries(expectedFormations).every(([id, [echelon, maneuverClass]]) =>
      formationById[id]?.echelon === echelon && formationById[id]?.maneuverClass === maneuverClass)
      && formationById["emu-coral-sea-fleet"]?.echelon === null,
    JSON.stringify(runtimeFormations.filter((unit) => unit.echelon || unit.maneuverClass)));
  // Every Australian city has at least one starting building within 150 km, so
  // no city marker (Canberra included) stands bare on the map.
  const kmBetweenLngLat = (a, b) => {
    const meanLat = ((Number(a.lat) + Number(b.lat)) / 2) * Math.PI / 180;
    return Math.hypot((Number(a.lng) - Number(b.lng)) * Math.cos(meanLat), Number(a.lat) - Number(b.lat)) * 111.32;
  };
  const australianCities = (markers.cityDetails ?? []).filter((city) => city.country === "Emutopia" || city.country === "Cassowary Rebels");
  const cityBuildings = australianCities.map((city) => {
    const nearest = (markers.siteDetails ?? []).map((site) => ({ ...site, km: kmBetweenLngLat(city, site) })).sort((a, b) => a.km - b.km)[0] ?? null;
    return { city: city.city, country: city.country, nearest: nearest?.label ?? "", nearestType: nearest?.type ?? "", km: nearest ? Number(nearest.km.toFixed(1)) : Infinity };
  });
  add("every Australian city starts with at least one building nearby (within 150 km): Perth, Darwin, Adelaide, Brisbane, Cairns, Townsville, Sydney, Canberra, Melbourne, Hobart",
    australianCities.length === 10 && cityBuildings.every((row) => row.km <= 150),
    JSON.stringify(cityBuildings));
  add("offshore rig markers sit just offshore (outside all land, within 45 km of their bound coastal region) and are bound to EMU-QLD / KAG-I",
    markers.economySites === 67 && map.offshoreRigMarkers.length === 2
      && map.offshoreRigMarkers.every((marker) => marker.outsideAllLand === true && marker.distanceToBoundRegionKm > 0 && marker.distanceToBoundRegionKm <= 45 && marker.distanceToNearestLandKm > 0)
      && map.offshoreRigMarkers.some((marker) => marker.regionId === "EMU-QLD" && marker.tokenId === "emu-offshore-rig-qld")
      && map.offshoreRigMarkers.some((marker) => marker.regionId === "KAG-I" && marker.tokenId === "kag-offshore-rig-i"),
    JSON.stringify(map.offshoreRigMarkers));
  add("every port marker region is detected as hasPort; Camp Cassowary is in EMU-NT, Port of Cairns in CSW-NE (rebel-held) and Kagu Anchorage in KAG-I",
    markers.portRegions.every((port) => port.hasPort === true)
      && markers.portRegions.map((port) => port.regionId).sort().join(",") === ["EMU-NSW", "EMU-NT", "EMU-WA", "KIW-LN", "KIW-NA", "KAG-I", "KAG-N", "CSW-NE"].sort().join(",")
      && markers.landmarkPlacements.some((landmark) => landmark.id === "marker-camp-cassowary" && landmark.regionId === "EMU-NT")
      && markers.landmarkPlacements.some((landmark) => landmark.id === "marker-kagu-anchorage" && landmark.regionId === "KAG-I" && landmark.kind === "port")
      && markers.landmarkPlacements.some((landmark) => landmark.id === "marker-port-cairns" && landmark.regionId === "CSW-NE" && landmark.kind === "port")
      && markers.landmarkPlacements.some((landmark) => landmark.id === "marker-cassowary-free-front-camp" && landmark.regionId === "CSW-NE")
      && markers.landmarkPlacements.some((landmark) => landmark.id === "marker-cassowary-rebel-hq" && landmark.regionId === "CSW-NE")
      && markers.landmarkPlacements.length === 16,
    JSON.stringify({ ports: markers.portRegions, campCassowary: markers.landmarkPlacements.find((landmark) => landmark.id === "marker-camp-cassowary"), kaguAnchorage: markers.landmarkPlacements.find((landmark) => landmark.id === "marker-kagu-anchorage"), portCairns: markers.landmarkPlacements.find((landmark) => landmark.id === "marker-port-cairns") }));
  add("scenario metadata / features / worldRules as specified",
    verification.scenario.name === "Emutopia vs Kiwiland"
      && verification.scenario.features?.economy?.mode === "constrained"
      && verification.scenario.features?.economy?.plan === "engine-only"
      && verification.scenario.features?.fronts?.battlefields === false
      && verification.scenario.worldRules?.economy?.mode === "constrained"
      && verification.scenario.worldRules?.economy?.plan === "engine-only"
      && verification.scenario.playerCountry === "Emutopia"
      && verification.scenario.startDate === "2016-01-01"
      && verification.scenario.gameDate === "2016-01-01");
  add("new-game country picker offers only the scenario's four playable nations (Emutopia, Kiwiland, Kaguland, Cassowary Rebels)",
    Array.isArray(verification.scenario.ownerCodes)
      && JSON.stringify([...verification.scenario.ownerCodes].sort()) === JSON.stringify([...POLITY_ORDER].sort()),
    JSON.stringify(verification.scenario.ownerCodes));
  add("scenario library lists the imported scenario with the economy feature on",
    verification.isolated.library.listed === true && verification.isolated.library.listedEconomyEnabled === true);
  add("scenario library serves fronts off (battlefields false) and keeps air/navies on",
    verification.isolated.import.features?.fronts?.battlefields === false
      && verification.isolated.library.listedFrontsFeature?.battlefields === false
      && verification.isolated.library.listedFrontsFeature?.air !== false
      && verification.isolated.library.listedFrontsFeature?.navies !== false,
    JSON.stringify(verification.isolated.library.listedFrontsFeature));
  add("new game created from the scenario is active and loads",
    verification.isolated.game.gameId === "emutopia-session" && verification.isolated.game.active === true && verification.isolated.runtime.gameGetStatus === 200);

  const power = def.powerBalance;
  add("Emutopia full-load electricity covered: power 11 (11,000 MWh) vs 10,020 MWh demand (offices 570, welfare 112, factories 22, mines 5 metal + 1 rare, rigs 2 onshore + 1 offshore)",
    power.Emutopia.powerCapacity === 11 && power.Emutopia.powerMWh === 11000 && power.Emutopia.fullLoadDemandMWh === 10020
      && power.Emutopia.fullLoadCovered === true && power.Emutopia.spareMWh === 980
      && power.Emutopia.officeCapacity === 570 && power.Emutopia.welfareCapacity === 112 && power.Emutopia.factoryICPerDay === 22
      && power.Emutopia.onshoreRigCapacity === 2 && power.Emutopia.offshoreRigCapacity === 1 && power.Emutopia.rigElectricityMWh === 100
      && power.Emutopia.housingCapacity === 28500000 && power.Emutopia.housingCapacity > 27801023,
    JSON.stringify(power.Emutopia));
  add("Kiwiland full-load electricity covered: power 3 (3,000 MWh) vs 2,070 MWh demand (offices 112, welfare 22, factories 6, mines 1 metal + 1 rare, rig 1 onshore)",
    power.Kiwiland.powerCapacity === 3 && power.Kiwiland.powerMWh === 3000 && power.Kiwiland.fullLoadDemandMWh === 2070
      && power.Kiwiland.fullLoadCovered === true && power.Kiwiland.spareMWh === 930
      && power.Kiwiland.officeCapacity === 112 && power.Kiwiland.welfareCapacity === 22 && power.Kiwiland.factoryICPerDay === 6
      && power.Kiwiland.onshoreRigCapacity === 1 && power.Kiwiland.offshoreRigCapacity === 0 && power.Kiwiland.rigElectricityMWh === 30
      && power.Kiwiland.housingCapacity === 5600000 && power.Kiwiland.housingCapacity > 5358100,
    JSON.stringify(power.Kiwiland));
  add("Kaguland full-load electricity covered: power 1 (1,000 MWh) vs 155 MWh demand (offices 2, welfare 3, factory 1, rig 0.5 offshore)",
    power.Kaguland.powerCapacity === 1 && power.Kaguland.fullLoadDemandMWh === 155 && power.Kaguland.fullLoadCovered === true
      && power.Kaguland.officeCapacity === 2 && power.Kaguland.welfareCapacity === 3 && power.Kaguland.factoryICPerDay === 1
      && power.Kaguland.onshoreRigCapacity === 0 && power.Kaguland.offshoreRigCapacity === 0.5 && power.Kaguland.rigElectricityMWh === 20,
    JSON.stringify(power.Kaguland));
  add("Cassowary Rebels full-load electricity covered: power 1 (1,000 MWh) vs 185 MWh demand (offices 10, welfare 2, factory 1)",
    power["Cassowary Rebels"].powerCapacity === 1 && power["Cassowary Rebels"].powerMWh === 1000 && power["Cassowary Rebels"].fullLoadDemandMWh === 185
      && power["Cassowary Rebels"].fullLoadCovered === true && power["Cassowary Rebels"].spareMWh === 815
      && power["Cassowary Rebels"].officeCapacity === 10 && power["Cassowary Rebels"].welfareCapacity === 2 && power["Cassowary Rebels"].factoryICPerDay === 1
      && power["Cassowary Rebels"].housingCapacity === 500000 && power["Cassowary Rebels"].housingCapacity > 480000,
    JSON.stringify(power["Cassowary Rebels"]));

  const sites = def.sitesByPolity;
  add("Emutopia site distribution: 35 sites (office 570, welfare 112, power 11, factory 22, metal 5, rare 1, onshore_rig 2, offshore_rig 1)",
    sites.Emutopia.total === 35 && sites.Emutopia.byType.office === 570 && sites.Emutopia.byType.welfare === 112 && sites.Emutopia.byType.power === 11
      && sites.Emutopia.byType.factory === 22 && sites.Emutopia.byType.metal_mine === 5 && sites.Emutopia.byType.rare_mine === 1
      && sites.Emutopia.byType.onshore_rig === 2 && sites.Emutopia.byType.offshore_rig === 1 && sites.Emutopia.rigs === 3,
    JSON.stringify({ total: sites.Emutopia.total, byType: sites.Emutopia.byType, rigs: sites.Emutopia.rigs }));
  add("Kiwiland site distribution per §1: 18 sites (office 112, welfare 22, power 3, factory 6, metal 1, rare 1, onshore_rig 1)",
    sites.Kiwiland.total === 18 && sites.Kiwiland.byType.office === 112 && sites.Kiwiland.byType.welfare === 22 && sites.Kiwiland.byType.power === 3
      && sites.Kiwiland.byType.factory === 6 && sites.Kiwiland.byType.metal_mine === 1 && sites.Kiwiland.byType.rare_mine === 1
      && sites.Kiwiland.byType.onshore_rig === 1 && (sites.Kiwiland.byType.offshore_rig ?? 0) === 0 && sites.Kiwiland.rigs === 1,
    JSON.stringify({ total: sites.Kiwiland.total, byType: sites.Kiwiland.byType, rigs: sites.Kiwiland.rigs }));
  add("Kaguland site distribution per §1: 8 sites (office 2, welfare 3, power 1, factory 1, offshore_rig 0.5)",
    sites.Kaguland.total === 8 && sites.Kaguland.byType.office === 2 && sites.Kaguland.byType.welfare === 3 && sites.Kaguland.byType.power === 1
      && sites.Kaguland.byType.factory === 1 && (sites.Kaguland.byType.metal_mine ?? 0) === 0 && (sites.Kaguland.byType.rare_mine ?? 0) === 0
      && sites.Kaguland.byType.offshore_rig === 0.5 && sites.Kaguland.rigs === 1,
    JSON.stringify({ total: sites.Kaguland.total, byType: sites.Kaguland.byType, rigs: sites.Kaguland.rigs }));
  add("Cassowary Rebels site distribution: 6 sites (office 10, welfare 2, power 1, factory 1)",
    sites["Cassowary Rebels"].total === 6 && sites["Cassowary Rebels"].byType.office === 10 && sites["Cassowary Rebels"].byType.welfare === 2
      && sites["Cassowary Rebels"].byType.power === 1 && sites["Cassowary Rebels"].byType.factory === 1
      && (sites["Cassowary Rebels"].byType.metal_mine ?? 0) === 0 && (sites["Cassowary Rebels"].byType.rare_mine ?? 0) === 0
      && (sites["Cassowary Rebels"].byType.onshore_rig ?? 0) === 0 && (sites["Cassowary Rebels"].byType.offshore_rig ?? 0) === 0 && sites["Cassowary Rebels"].rigs === 0,
    JSON.stringify({ total: sites["Cassowary Rebels"].total, byType: sites["Cassowary Rebels"].byType, rigs: sites["Cassowary Rebels"].rigs }));
  const byRegionOk = Object.entries(EXPECTED_REGION_SITES).every(([regionId, expected]) => {
    const actual = def.sitesByRegion[regionId];
    if (!actual) return false;
    const key = (obj) => SITE_TYPE_ORDER.filter((type) => (obj[type] ?? 0) > 0).map((type) => `${type}:${obj[type]}`).join(",");
    return key(actual.byType) === key(expected) && actual.total === EXPECTED_REGION_SITE_COUNTS[regionId];
  }) && Object.keys(def.sitesByRegion).length === 16;
  add("every region's site capacities match the table exactly (16 regions, 67 sites)",
    byRegionOk,
    JSON.stringify(Object.fromEntries(Object.entries(def.sitesByRegion).map(([id, row]) => [id, `${row.total}:${SITE_TYPE_ORDER.filter((type) => (row.byType[type] ?? 0) > 0).map((type) => `${type}=${row.byType[type]}`).join(" ")}`]))));

  add("first skip is one engine-only month (2016-01-01 -> 2016-01-31)",
    tick.mode === "constrained" && tick.plan === "engine-only" && tick.ticks === 1 && tick.tickDates.length === 1 && tick.tickDates[0] === FIRST_TICK_DATE,
    JSON.stringify({ mode: tick.mode, plan: tick.plan, ticks: tick.ticks, tickDates: tick.tickDates }));
  add("first tick creates runtime ledger state, no rejected orders, no pre-seeded lines/constructions",
    tick.runtimeEconomyPresentBefore === false && tick.runtimeEconomyPresentAfter === true && tick.rejectedCommands === 0 && tick.linesAfter === 0 && tick.constructionsAfter === 0 && tick.pendingOrdersAfter === 0);

  const emu = tick.polities.Emutopia;
  const kiw = tick.polities.Kiwiland;
  const kag = tick.polities.Kaguland;
  const csw = tick.polities["Cassowary Rebels"];
  const E = EXPECTED_TICK.Emutopia;
  const K = EXPECTED_TICK.Kiwiland;
  const G = EXPECTED_TICK.Kaguland;
  const C = EXPECTED_TICK["Cassowary Rebels"];
  add("Emutopia first tick: cost-centre 59,350, GDP $174,541,359,291.67, tax $48,871,580,601.67, payroll $205,375,729.17, treasury $108,666,204,872.50, population 27,842,724.53",
    nearly(emu.costCentreWorkers, E.costCentreWorkers, 0.01) && nearly(emu.officeWorkers, E.officeWorkers, 0.01)
      && nearly(emu.gdpMonthly, E.gdpMonthly, 0.05) && nearly(emu.taxRevenue, E.taxRevenue, 0.05)
      && nearly(emu.payroll, E.payroll, 0.05) && nearly(emu.treasuryAfter, E.treasuryAfter, 0.05)
      && nearly(emu.populationAfter, E.populationAfter, 0.5) && nearly(emu.welfare.coverage, 1, 1e-9),
    JSON.stringify({ costCentreWorkers: emu.costCentreWorkers, officeWorkers: emu.officeWorkers, gdpMonthly: emu.gdpMonthly, taxRevenue: emu.taxRevenue, payroll: emu.payroll, treasuryAfter: emu.treasuryAfter, populationAfter: emu.populationAfter }));
  add("Kiwiland first tick: cost-centre 12,000, GDP $25,928,585,000, tax $7,260,003,800, payroll $32,010,000, treasury $19,227,993,800, population 5,366,137.15",
    nearly(kiw.costCentreWorkers, K.costCentreWorkers, 0.01) && nearly(kiw.officeWorkers, K.officeWorkers, 0.01)
      && nearly(kiw.gdpMonthly, K.gdpMonthly, 0.05) && nearly(kiw.taxRevenue, K.taxRevenue, 0.05)
      && nearly(kiw.payroll, K.payroll, 0.05) && nearly(kiw.treasuryAfter, K.treasuryAfter, 0.05)
      && nearly(kiw.populationAfter, K.populationAfter, 0.5) && nearly(kiw.welfare.coverage, 1, 1e-9),
    JSON.stringify({ costCentreWorkers: kiw.costCentreWorkers, officeWorkers: kiw.officeWorkers, gdpMonthly: kiw.gdpMonthly, taxRevenue: kiw.taxRevenue, payroll: kiw.payroll, treasuryAfter: kiw.treasuryAfter, populationAfter: kiw.populationAfter }));
  add("Kaguland first tick: housing-capped GDP $33,333,333.33, tax $5,000,000, payroll $320,833.33, treasury $404,679,166.67, cost-centre 1,750, welfare 62.5%, population 1,200,000",
    nearly(kag.costCentreWorkers, G.costCentreWorkers, 0.01) && nearly(kag.officeWorkers, 100000, 0.01)
      && nearly(kag.gdpMonthly, G.gdpMonthly, 0.05) && nearly(kag.taxRevenue, G.taxRevenue, 0.05)
      && nearly(kag.payroll, G.payroll, 0.05) && nearly(kag.treasuryAfter, G.treasuryAfter, 0.05)
      && nearly(kag.welfare.coverage, 0.625, 1e-9) && nearly(kag.populationAfter, 1200000, 0.01),
    JSON.stringify({ costCentreWorkers: kag.costCentreWorkers, officeWorkers: kag.officeWorkers, gdpMonthly: kag.gdpMonthly, taxRevenue: kag.taxRevenue, payroll: kag.payroll, treasuryAfter: kag.treasuryAfter, welfare: kag.welfare, populationAfter: kag.populationAfter }));
  add("Cassowary Rebels first tick: cost-centre 1,150, GDP $179,568,750, tax $21,548,250, payroll $237,187.50, treasury $201,311,062.50, population 480,720, welfare 100%",
    nearly(csw.costCentreWorkers, C.costCentreWorkers, 0.01) && nearly(csw.officeWorkers, C.officeWorkers, 0.01)
      && nearly(csw.gdpMonthly, C.gdpMonthly, 0.05) && nearly(csw.taxRevenue, C.taxRevenue, 0.05)
      && nearly(csw.payroll, C.payroll, 0.05) && nearly(csw.treasuryAfter, C.treasuryAfter, 0.05)
      && nearly(csw.populationAfter, C.populationAfter, 0.5) && nearly(csw.welfare.coverage, 1, 1e-9),
    JSON.stringify({ costCentreWorkers: csw.costCentreWorkers, officeWorkers: csw.officeWorkers, gdpMonthly: csw.gdpMonthly, taxRevenue: csw.taxRevenue, payroll: csw.payroll, treasuryAfter: csw.treasuryAfter, populationAfter: csw.populationAfter, welfare: csw.welfare }));

  add("first tick has no bottlenecks and no ledger events for any polity",
    POLITY_ORDER.every((name) => tick.polities[name].bottlenecks.length === 0) && tick.eventCount === 0,
    JSON.stringify({ bottlenecks: Object.fromEntries(POLITY_ORDER.map((name) => [name, tick.polities[name].bottlenecks])), events: tick.eventCount }));
  add("electricity balances with rigs: produced = consumed + discarded; Emutopia 11,000 / 9,470 / 1,530; Kiwiland 3,000 / 1,920 / 1,080; Kaguland 1,000 / 130 / 870; Cassowary Rebels 1,000 / 160 / 840",
    POLITY_ORDER.every((name) => tick.polities[name].powerBalanced === true
      && nearly(tick.polities[name].powerProducedMWh, definition.tokens.instances.filter((site) => site.type === "power" && runtimeOwner(site, buildFacts) === name).reduce((sum, site) => sum + site.capacity, 0) * 1000, 0.01))
      && nearly(emu.powerProducedMWh, E.powerProducedMWh, 0.01) && nearly(emu.powerConsumedMWh, E.powerConsumedMWh, 0.01) && nearly(emu.powerDiscardedMWh, E.powerDiscardedMWh, 0.01)
      && nearly(kiw.powerProducedMWh, K.powerProducedMWh, 0.01) && nearly(kiw.powerConsumedMWh, K.powerConsumedMWh, 0.01) && nearly(kiw.powerDiscardedMWh, K.powerDiscardedMWh, 0.01)
      && nearly(kag.powerProducedMWh, G.powerProducedMWh, 0.01) && nearly(kag.powerConsumedMWh, G.powerConsumedMWh, 0.01) && nearly(kag.powerDiscardedMWh, G.powerDiscardedMWh, 0.01)
      && nearly(csw.powerProducedMWh, C.powerProducedMWh, 0.01) && nearly(csw.powerConsumedMWh, C.powerConsumedMWh, 0.01) && nearly(csw.powerDiscardedMWh, C.powerDiscardedMWh, 0.01)
      && nearly(emu.powerConsumedMWh - (570 * 10 + 112 * 30 + 5 * 50 + 1 * 60 + 2 * 30 + 1 * 40), 0, 0.01)
      && nearly(kiw.powerConsumedMWh - (112 * 10 + 22 * 30 + 1 * 50 + 1 * 60 + 1 * 30), 0, 0.01)
      && nearly(kag.powerConsumedMWh - (2 * 10 + 3 * 30 + 0.5 * 40), 0, 0.01)
      && nearly(csw.powerConsumedMWh - (10 * 10 + 2 * 30), 0, 0.01),
    JSON.stringify(Object.fromEntries(POLITY_ORDER.map((name) => [name, { produced: tick.polities[name].powerProducedMWh, consumed: tick.polities[name].powerConsumedMWh, discarded: tick.polities[name].powerDiscardedMWh }]))));
  add("office / welfare run at full capacity (Emutopia offices 570, welfare 112; Kiwiland 112 / 22; Cassowary Rebels offices 10, welfare 2); factories idle at 0 used IC",
    emu.factory.usedIC === 0 && kiw.factory.usedIC === 0 && kag.factory.usedIC === 0 && csw.factory.usedIC === 0
      && nearly(emu.welfare.coveredPeople, 28000000, 0.01) && nearly(emu.welfare.coverage, 1, 1e-9) && nearly(emu.welfare.housingCapacity, 28500000, 0.01)
      && nearly(kiw.welfare.coveredPeople, 5500000, 0.01) && nearly(kiw.welfare.coverage, 1, 1e-9) && nearly(kiw.welfare.housingCapacity, 5600000, 0.01)
      && nearly(kag.welfare.coveredPeople, 750000, 0.01) && nearly(kag.welfare.coverage, 0.625, 1e-9) && nearly(kag.welfare.housingCapacity, 100000, 0.01)
      && nearly(csw.welfare.coveredPeople, 500000, 0.01) && nearly(csw.welfare.coverage, 1, 1e-9) && nearly(csw.welfare.housingCapacity, 500000, 0.01),
    JSON.stringify({ emuWelfare: emu.welfare, kiwWelfare: kiw.welfare, kagWelfare: kag.welfare, cswWelfare: csw.welfare, factories: { Emutopia: emu.factory, Kiwiland: kiw.factory, Kaguland: kag.factory, CassowaryRebels: csw.factory } }));
  add("Oil / Gas stock rises to 118,780 (Emutopia), 34,940 (Kiwiland), 7,480 (Kaguland), 1,480 (Cassowary Rebels): start + rig output - power-plant fuel",
    nearly(emu.stocks.fuel, 118780, 0.01) && nearly(kiw.stocks.fuel, 34940, 0.01) && nearly(kag.stocks.fuel, 7480, 0.01)
      && nearly(csw.stocks.fuel, 1480, 0.01)
      && nearly(emu.stocks.fuel, 100000 + (2 * 5000 + 1 * 9000) - 11 * 20, 0.01)
      && nearly(kiw.stocks.fuel, 30000 + 5000 - 3 * 20, 0.01)
      && nearly(kag.stocks.fuel, 3000 + 0.5 * 9000 - 1 * 20, 0.01)
      && nearly(csw.stocks.fuel, 1500 - 1 * 20, 0.01),
    JSON.stringify({ Emutopia: emu.stocks.fuel, Kiwiland: kiw.stocks.fuel, Kaguland: kag.stocks.fuel, CassowaryRebels: csw.stocks.fuel }));
  add("stocks: Emutopia 425k metals / 40.5k rare / 60k parts / 118,780 Oil-Gas; Kiwiland 125k / 12.5k / 20k / 34,940; Kaguland 5k / 500 / 1k / 7,480; Cassowary Rebels 2k / 200 / 500 / 1,480",
    nearly(emu.stocks.metals, 425000, 0.01) && nearly(emu.stocks.rare_materials, 40500, 0.01) && nearly(emu.stocks.parts, 60000, 0.01) && nearly(emu.stocks.fuel, 118780, 0.01)
      && nearly(kiw.stocks.metals, 125000, 0.01) && nearly(kiw.stocks.rare_materials, 12500, 0.01) && nearly(kiw.stocks.parts, 20000, 0.01) && nearly(kiw.stocks.fuel, 34940, 0.01)
      && nearly(kag.stocks.metals, 5000, 0.01) && nearly(kag.stocks.rare_materials, 500, 0.01) && nearly(kag.stocks.parts, 1000, 0.01) && nearly(kag.stocks.fuel, 7480, 0.01)
      && nearly(csw.stocks.metals, 2000, 0.01) && nearly(csw.stocks.rare_materials, 200, 0.01) && nearly(csw.stocks.parts, 500, 0.01) && nearly(csw.stocks.fuel, 1480, 0.01),
    JSON.stringify(Object.fromEntries(POLITY_ORDER.map((name) => [name, tick.polities[name].stocks]))));
  const stockCounts = (rows) => Object.fromEntries(rows.map((row) => [row.equipmentId, row.count]));
  const emuStock = stockCounts(emu.stockpile);
  const kiwStock = stockCounts(kiw.stockpile);
  const kagStock = stockCounts(kag.stockpile);
  const cswStock = stockCounts(csw.stockpile);
  add("starting equipment stockpiles preserved after the tick",
    emuStock["light-infantry-battalion"] === 3 && emuStock["mbt-battalion"] === 2 && emuStock["shell-155"] === 12000 && emuStock["cruise-2"] === 18
      && kiwStock["light-infantry-battalion"] === 2 && kiwStock["shell-155"] === 4000
      && kagStock["light-infantry-battalion"] === 1 && kagStock["shell-155"] === 500
      && cswStock["light-infantry-battalion"] === 1 && cswStock["shell-155"] === 250,
    JSON.stringify({ Emutopia: emuStock, Kiwiland: kiwStock, Kaguland: kagStock, CassowaryRebels: cswStock }));
  add("ending stocks/demand flows are shortage-free (unmet=0 for every polity/resource)",
    POLITY_ORDER.every((name) => Object.values(tick.polities[name].flowsUnmet).every((amount) => Number(amount) === 0)));

  // ---- Stage 2 supply registry: key settlements, rules, yields, upkeep -------
  const supply = verification.supply;
  const expectedRules = { version: 1, startingStockMultiplier: 3 };
  const servedSupply = supply.served ?? {};
  const normalizedSupply = supply.normalized ?? {};
  const bundleKeys = supply.keys;
  const servedKeys = flattenKeySettlements({ keySettlements: servedSupply.keySettlements ?? {} });
  const normalizedKeys = flattenKeySettlements({ keySettlements: normalizedSupply.keySettlements ?? {} });
  const bundleKeyMap = supply.keySettlements ?? {};
  const servedKeyMap = servedSupply.keySettlements ?? {};
  const keyMapShapeOk = (keyMap) => Object.keys(keyMap).length === 16
    && Object.entries(keyMap).every(([regionId, rows]) => Array.isArray(rows) && rows.length > 0 && rows.every((row) => row.regionId === regionId && row.kind === "city" && row.city === row.name));
  const coordsById = (rows) => Object.fromEntries(rows.map((row) => [row.id, [row.lng, row.lat]]));
  const keyCoordsMatchCities = bundleKeys.every((row) => {
    const city = markers.cityDetails.find((entry) => entry.city === row.city);
    return Boolean(city) && city.lng === row.lng && city.lat === row.lat;
  });
  const keyOwnerMatchesRegion = bundleKeys.every((row) => buildFacts.regions[row.regionId]?.owner === row.ownerCode);

  add("key settlements: all 19 cities (8 Emutopia, 6 Kiwiland, 3 Kaguland, 2 Cassowary Rebels) in 16 region arrays; exact ids key-<cityId>, names, populations, regions, ownerCodes, admin flags (13 admin) and city coordinates; identical in bundle, served game world and normalizeWorldState",
    bundleKeys.length === 19 && EXPECTED_KEYS.length === 19
      && keySignature(bundleKeys) === expectedKeySignature
      && keySignature(servedKeys) === expectedKeySignature
      && keySignature(normalizedKeys) === expectedKeySignature
      && keyMapShapeOk(bundleKeyMap) && keyMapShapeOk(servedKeyMap)
      && keyCoordsMatchCities && keyOwnerMatchesRegion
      && sameJson(coordsById(servedKeys), coordsById(bundleKeys))
      && sameJson(coordsById(normalizedKeys), coordsById(bundleKeys))
      && bundleKeys.filter((row) => row.administrative).length === 13
      && POLITY_ORDER.every((name) => bundleKeys.filter((row) => row.ownerCode === name).length === EXPECTED_SUPPLY[name].cityCount),
    JSON.stringify({
      count: bundleKeys.length,
      regions: Object.keys(bundleKeyMap).length,
      perPolity: Object.fromEntries(POLITY_ORDER.map((name) => [name, bundleKeys.filter((row) => row.ownerCode === name).map((row) => `${row.id}@${row.regionId}${row.administrative ? "*" : ""}(${row.population})`)])),
      servedMatchesBundle: keySignature(servedKeys) === keySignature(bundleKeys),
      normalizedMatchesBundle: keySignature(normalizedKeys) === keySignature(bundleKeys),
      coordsMatchCityFeatures: keyCoordsMatchCities,
      ownerMatchesRegion: keyOwnerMatchesRegion,
      adminCount: bundleKeys.filter((row) => row.administrative).length,
    }));

  const rulesExact = (rules) => sameJson(rules, expectedRules) && sameJson(Object.keys(rules ?? {}), ["version", "startingStockMultiplier"]);
  // normalizeWorldState merges the rules onto canonical defaults (flatCityYield
  // null, empty overrides, facility defaults), so the normalized world is
  // checked for meaning rather than for the raw two-key shape.
  const rulesSemantic = (rules) => Boolean(rules) && typeof rules === "object"
    && Number(rules.version ?? 1) === 1 && Number(rules.startingStockMultiplier ?? 3) === 3
    && (rules.flatCityYield === null || rules.flatCityYield === undefined)
    && Object.keys(rules.startingStockOverrides ?? {}).length === 0
    && Object.keys(rules.startingManpowerOverrides ?? {}).length === 0
    && Object.entries(rules.facilityYields ?? {}).every(([type, value]) => SUPPLY_FACILITY_YIELD[type] === undefined || Number(value) === SUPPLY_FACILITY_YIELD[type]);
  const stockMatches = (report) => POLITY_ORDER.every((name) => {
    const actual = report?.polities?.[name];
    const expected = EXPECTED_SUPPLY[name];
    return Boolean(actual) && actual.stock === expected.stock && actual.cap === expected.cap
      && actual.stockDerived === Math.round(expected.dailyYield * 3) && actual.stockOverride === null
      && actual.stock === expected.dailyYield * 3;
  });
  add("supply rules: world.supplyRules is exactly { version: 1, startingStockMultiplier: 3 } in the bundle and the served game world (the normalized world keeps version 1, multiplier 3, no flat yield and no overrides); starting stocks are 3x daily yield (Emutopia 2256, Kiwiland 912, Kaguland 375, Cassowary Rebels 261), caps equal stocks",
    rulesExact(supply.rules) && rulesExact(servedSupply.supplyRules) && rulesSemantic(normalizedSupply.supplyRules)
      && stockMatches(supply.bundle) && stockMatches(servedSupply.report) && stockMatches(normalizedSupply.report),
    JSON.stringify({
      bundle: supply.rules,
      served: servedSupply.supplyRules,
      normalized: normalizedSupply.supplyRules,
      stock: Object.fromEntries(POLITY_ORDER.map((name) => [name, { yield: supply.bundle.polities[name]?.dailyYield, stock: supply.bundle.polities[name]?.stock, cap: supply.bundle.polities[name]?.cap, expectedStock: EXPECTED_SUPPLY[name].stock }])),
    }));

  const supplyNumbersMatch = (report) => POLITY_ORDER.every((name) => {
    const actual = report?.polities?.[name];
    const expected = EXPECTED_SUPPLY[name];
    if (!actual) return false;
    return actual.cityCount === expected.cityCount && actual.cityYield === expected.cityYield
      && actual.facilityCount === expected.facilityCount && actual.facilityYield === expected.facilityYield
      && actual.dailyYield === expected.dailyYield && actual.dailyYield === actual.cityYield + actual.facilityYield
      && actual.manpower === expected.manpower && actual.manpowerContribution === expected.manpower
      && actual.manpowerOverride === null;
  });
  add("computed daily yields and manpower match the contract from the registry and economy definition (and identically on the served + normalized worlds): Emutopia 752 = 542 cities + 210 facilities, Kiwiland 304 = 209 + 95, Kaguland 125 = 80 + 45, Cassowary Rebels 87 = 57 + 30; manpower 171,000 / 29,400 / 2,600 / 3,650",
    supplyNumbersMatch(supply.bundle) && supplyNumbersMatch(servedSupply.report) && supplyNumbersMatch(normalizedSupply.report),
    JSON.stringify(Object.fromEntries(POLITY_ORDER.map((name) => {
      const actual = supply.bundle.polities[name];
      return [name, {
        cities: actual?.cityCount,
        cityYield: actual?.cityYield,
        facilities: actual?.facilityCount,
        facilityByType: actual?.facilityByType,
        facilityYield: actual?.facilityYield,
        dailyYield: actual?.dailyYield,
        upkeep: actual?.upkeep,
        manpower: actual?.manpower,
        expected: EXPECTED_SUPPLY[name],
        servedYieldsEqual: servedSupply.report?.polities?.[name]?.dailyYield === actual?.dailyYield && servedSupply.report?.polities?.[name]?.manpower === actual?.manpower,
        normalizedYieldsEqual: normalizedSupply.report?.polities?.[name]?.dailyYield === actual?.dailyYield && normalizedSupply.report?.polities?.[name]?.manpower === actual?.manpower,
      }];
    }))));

  const upkeepMatches = (report) => {
    if (!report) return false;
    const byPolity = POLITY_ORDER.every((name) => report.polities?.[name]?.upkeep === EXPECTED_SUPPLY[name].upkeep);
    const airWing = report.polities?.Kiwiland?.units?.find((unit) => unit.id === "kiw-southern-air-wing")?.upkeep === 10;
    const fleetFree = report.polities?.Emutopia?.units?.find((unit) => unit.id === "emu-coral-sea-fleet")?.upkeep === 0;
    const garrisons = [report.polities?.Kiwiland, report.polities?.Kaguland].every((polity) => polity?.units?.some((unit) => unit.maneuverClass === "garrison" && unit.upkeep === 5));
    return byPolity && airWing && fleetFree && garrisons;
  };
  add("computed daily upkeep matches the contract on the bundle, served and normalized worlds: Emutopia 88, Kiwiland 55 (incl. air wing 10, city rifles 10, Auckland brigade 30, garrison 5), Kaguland 15, Cassowary Rebels 8 (irregular battalion); naval fleets cost 0",
    upkeepMatches(supply.bundle) && upkeepMatches(servedSupply.report) && upkeepMatches(normalizedSupply.report),
    JSON.stringify(Object.fromEntries(POLITY_ORDER.map((name) => {
      const actual = supply.bundle.polities[name];
      return [name, { upkeep: actual?.upkeep, expected: EXPECTED_SUPPLY[name].upkeep, units: actual?.units.map((unit) => `${unit.id}:${unit.upkeep}`) }];
    }))));
  return checks;
};

// ---------------------------------------------------------------------------
// Stage 3 checks: captures, key settlements, region control, supply and the
// economy control rights, run offline on clones of the served game world and of
// the already-ticked ledger world (the real-UI capture flow is exercised
// separately by analysis/stage3-capture-ui-shot.mjs). Pure modules only; the
// verification server is not written to by these checks.
// ---------------------------------------------------------------------------
const stage3Checks = async ({ servedWorld, tickedWorld, mapFacts }) => {
  const {
    applyCaptureControl, regionControlMap, capturableSites, keySettlementList,
  } = await load("src/runtime/regionControl.js");
  const { controlledSources, advanceSupply, ensureSupplyState } = await load("src/runtime/supply.js");
  const { reconcileControlRights, normalizeControlRights } = await load("src/engine/economy/controlRights.js");
  const { advanceWorldLedger } = await load("src/engine/economy/integrate.js");
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const near = (actual, expected, tolerance = 0.01) => Math.abs(Number(actual) - Number(expected)) <= tolerance;
  const checks = [];
  const add = (name, pass, detail = "") => checks.push({ name, pass: Boolean(pass), ...(detail ? { detail: String(detail) } : {}) });
  const report = {};
  const POLITIES = ["Emutopia", "Kiwiland", "Kaguland", "Cassowary Rebels"];
  const sourceRow = (world, polity) => {
    const sources = controlledSources(world, polity);
    return {
      cities: sources.cities.map((city) => city.id), cityCount: sources.cities.length, cityYield: sources.cityYield,
      facilityCount: sources.facilities.length, facilityYield: sources.facilityYield, dailyYield: sources.dailyYield,
      manpower: sources.manpowerContribution,
      facilities: sources.facilities.map((facility) => `${facility.tokenId}:${facility.yield}`).sort(),
    };
  };
  const regionRow = (world, regionId) => {
    const entry = regionControlMap(world)[regionId];
    return entry ? { controller: entry.controller, administeringPolity: entry.administeringPolity, contested: entry.contested, holders: entry.holders, keyHolders: entry.keyHolders, sovereignty: entry.sovereignty } : null;
  };

  // --- 1. Initial control: 16 regions, 19 keys, 94 capturable sites ----------
  const control0 = regionControlMap(servedWorld);
  const keys0 = keySettlementList(servedWorld);
  const sites0 = capturableSites(servedWorld);
  const regionIds0 = Object.keys(control0).sort();
  const ownerCounts = Object.fromEntries(POLITIES.map((name) => [name, keys0.filter((key) => key.ownerCode === name).length]));
  const initialRegionsOk = regionIds0.length === 16 && regionIds0.every((id) => {
    const entry = control0[id];
    const owner = mapFacts.regions[id]?.owner;
    const override = servedWorld.regionOwnershipOverrides?.[id];
    return entry.contested === false && entry.controller === owner && entry.sovereignty === owner
      && entry.administeringPolity === owner && entry.holders.length === 1 && entry.holders[0] === owner
      && (override === undefined || override === owner);
  });
  const initialKeysOk = keys0.length === 19 && keys0.every((key) => key.controller === key.ownerCode && key.capturedBy === "" && key.controllerSince === "")
    && same(ownerCounts, { Emutopia: 8, Kiwiland: 6, Kaguland: 3, "Cassowary Rebels": 2 });
  const sitesByKind = sites0.reduce((acc, site) => { acc[site.siteKind] = (acc[site.siteKind] ?? 0) + 1; return acc; }, {});
  report.initial = {
    regions: regionIds0.length, keys: keys0.length, keyOwners: ownerCounts, sites: sites0.length, sitesByKind,
    controlled: regionIds0.reduce((acc, id) => { acc[control0[id].controller] = (acc[control0[id].controller] ?? 0) + 1; return acc; }, {}),
    debug: {
      regionsOk: initialRegionsOk, keysOk: initialKeysOk,
      regionFailures: regionIds0.filter((id) => {
        const entry = control0[id]; const owner = mapFacts.regions[id]?.owner; const override = servedWorld.regionOwnershipOverrides?.[id];
        return !(entry.contested === false && entry.controller === owner && entry.sovereignty === owner && entry.administeringPolity === owner && entry.holders.length === 1 && entry.holders[0] === owner && (override === undefined || override === owner));
      }).map((id) => ({ id, owner: mapFacts.regions[id]?.owner, entry: control0[id], override: servedWorld.regionOwnershipOverrides?.[id] })),
      keyFailures: keys0.filter((key) => !(key.controller === key.ownerCode && key.capturedBy === "" && key.controllerSince === "")).map((key) => ({ id: key.id, controller: key.controller, ownerCode: key.ownerCode, capturedBy: key.capturedBy, controllerSince: key.controllerSince })),
    },
  };
  add("Stage 3: initial control on the served world — the 16 regions are controlled by their owners (none contested), the 19 keys have controller = sovereign = ownerCode (Emutopia 8, Kiwiland 6, Kaguland 3, Cassowary Rebels 2), and there are 94 capturable sites (19 keys + 67 economy sites + 8 ports)",
    initialRegionsOk && initialKeysOk && sites0.length === 94 && sitesByKind.city === 19 && sitesByKind.economy === 67 && sitesByKind.port === 8,
    JSON.stringify({ ...report.initial, regionControl: Object.fromEntries(regionIds0.map((id) => [id, `${control0[id].controller}/${control0[id].sovereignty}`])) }));

  // --- 2. No-capture supply baseline (the old Stage 2 figures) ---------------
  const baseSources = Object.fromEntries(POLITIES.map((name) => [name, sourceRow(servedWorld, name)]));
  const baseTick = advanceSupply(clone(servedWorld), { elapsedDays: 1, fromDate: "2016-01-31", toDate: "2016-02-01", date: "2016-02-01", round: 2 });
  const baseState = (polity) => ({ stock: baseTick.world.supply[polity].stock, cap: baseTick.world.supply[polity].cap, dailyYield: baseTick.world.supply[polity].dailyYield, dailyUpkeep: baseTick.world.supply[polity].dailyUpkeep, manpowerPool: baseTick.world.supply[polity].manpowerPool, manpowerBase: baseTick.world.supply[polity].manpowerBase, shortfall: baseTick.world.supply[polity].shortfall });
  const baseSupplyOk = baseSources.Emutopia.cityYield === 542 && baseSources.Emutopia.facilityYield === 210 && baseSources.Emutopia.dailyYield === 752
    && baseSources.Emutopia.cities.length === 8 && baseSources.Emutopia.facilityCount === 19 && baseSources.Emutopia.manpower === 171000
    && baseSources.Kiwiland.cityYield === 209 && baseSources.Kiwiland.facilityYield === 95 && baseSources.Kiwiland.dailyYield === 304
    && baseSources.Kiwiland.cities.length === 6 && baseSources.Kiwiland.facilityCount === 8 && baseSources.Kiwiland.manpower === 29400
    && baseSources.Kaguland.dailyYield === 125 && baseSources.Kaguland.manpower === 2600
    && baseSources["Cassowary Rebels"].dailyYield === 87 && baseSources["Cassowary Rebels"].manpower === 3650;
  const baseTickOk = POLITIES.every((name) => baseTick.world.supply[name].shortfall === 0 && baseTick.world.supply[name].manpowerPool === baseSources[name].manpower && baseTick.world.supply[name].manpowerBase === baseSources[name].manpower)
    && baseState("Emutopia").stock === 2256 && baseState("Emutopia").cap === 2256 && baseState("Emutopia").dailyUpkeep === 88
    && baseState("Kiwiland").stock === 912 && baseState("Kiwiland").dailyUpkeep === 55
    && baseState("Kaguland").stock === 375 && baseState("Cassowary Rebels").stock === 261;
  add("Stage 3: no capture leaves the old supply figures untouched — Emutopia 752 = 542 + 210 (8 cities, 19 facilities, 171,000 manpower), Kiwiland 304 = 209 + 95 (6, 8, 29,400), Kaguland 125, Cassowary Rebels 87; one tick keeps stocks 2,256 / 912 / 375 / 261, upkeep 88 / 55, pools 171,000 / 29,400 / 2,600 / 3,650 and no shortfall",
    baseSupplyOk && baseTickOk,
    JSON.stringify({ sources: baseSources, state: Object.fromEntries(POLITIES.map((name) => [name, baseState(name)])) }));

  // --- 3. Emutopia captures Wellington (single-key region, sovereignty kept) --
  const wCapture = applyCaptureControl(servedWorld, { targetId: "key-wellington", captor: "Emutopia", byUnitId: "qa-emu-1", date: "2016-02-01", round: 2 });
  const wWorld = wCapture.world;
  const wKey = keySettlementList(wWorld).find((key) => key.id === "key-wellington");
  const wSites = capturableSites(wWorld).filter((site) => site.regionId === "KIW-LN");
  const otherRegionsOk = regionIds0.filter((id) => id !== "KIW-LN").every((id) => same(regionRow(wWorld, id), regionRow(servedWorld, id)));
  const otherKeysOk = keySettlementList(wWorld).filter((key) => key.id !== "key-wellington")
    .every((key) => { const before = keys0.find((entry) => entry.id === key.id); return key.controller === before.controller && key.ownerCode === before.ownerCode; });
  const wControlOk = Boolean(wCapture.change) && wKey?.controller === "Emutopia" && wKey?.ownerCode === "Kiwiland" && wKey?.capturedBy === "qa-emu-1" && wKey?.controllerSince === "2016-02-01"
    && regionRow(wWorld, "KIW-LN").controller === "Emutopia" && regionRow(wWorld, "KIW-LN").contested === false && regionRow(wWorld, "KIW-LN").sovereignty === "Kiwiland"
    && same(regionRow(wWorld, "KIW-LN").keyHolders, { "key-wellington": "Emutopia" })
    && wWorld.regionOwnershipOverrides["KIW-LN"] === "Emutopia" && wWorld.regionSovereigntyOverrides["KIW-LN"] === "Kiwiland"
    && otherRegionsOk && otherKeysOk
    && wSites.length > 0 && wSites.every((site) => site.controller === "Emutopia" && site.ownerCode === "Kiwiland");
  report.wellingtonCapture = {
    region: wCapture.change?.regionChange ?? null, key: wKey ? { id: wKey.id, controller: wKey.controller, ownerCode: wKey.ownerCode, capturedBy: wKey.capturedBy, controllerSince: wKey.controllerSince } : null,
    sitesFollow: wSites.map((site) => site.targetId), markerChanges: wCapture.change?.markerChanges?.length ?? 0,
    ownershipOverride: wWorld.regionOwnershipOverrides["KIW-LN"], sovereigntyOverride: wWorld.regionSovereigntyOverrides["KIW-LN"], otherRegionsUnchanged: otherRegionsOk, otherKeysUnchanged: otherKeysOk,
  };
  add("Stage 3: Emutopia captures Wellington on the served world — key-wellington controller Emutopia (since 2016-02-01, capturedBy qa-emu-1) with ownerCode (sovereign) still Kiwiland; KIW-LN controller/administering Emutopia, contested false, sovereignty Kiwiland, keyHolders {key-wellington: Emutopia}; ownership override Emutopia, sovereignty override Kiwiland; every KIW-LN site follows Emutopia; the other 15 regions and 18 keys are unchanged",
    wControlOk, JSON.stringify(report.wellingtonCapture));

  // --- 4. Supply follows the captured key in the same tick --------------------
  const wSources = { Emutopia: sourceRow(wWorld, "Emutopia"), Kiwiland: sourceRow(wWorld, "Kiwiland"), Kaguland: sourceRow(wWorld, "Kaguland"), "Cassowary Rebels": sourceRow(wWorld, "Cassowary Rebels") };
  const wPrepared = { ...clone(wWorld), supply: ensureSupplyState(clone(servedWorld)).supply };
  const wTick = advanceSupply(wPrepared, { elapsedDays: 1, fromDate: "2016-01-31", toDate: "2016-02-01", date: "2016-02-01", round: 2 });
  const wState = (polity) => ({ stock: wTick.world.supply[polity].stock, cap: wTick.world.supply[polity].cap, dailyYield: wTick.world.supply[polity].dailyYield, dailyUpkeep: wTick.world.supply[polity].dailyUpkeep, manpowerPool: wTick.world.supply[polity].manpowerPool, manpowerBase: wTick.world.supply[polity].manpowerBase, shortfall: wTick.world.supply[polity].shortfall });
  const wSupplyOk = wSources.Emutopia.dailyYield === 800 && wSources.Emutopia.cityYield === 575 && wSources.Emutopia.facilityYield === 225
    && wSources.Emutopia.cities.length === 9 && wSources.Emutopia.facilityCount === 20 && wSources.Emutopia.manpower === 175200
    && wSources.Emutopia.cities.includes("key-wellington") && wSources.Emutopia.facilities.includes("kiw-rig-ln:15")
    && wSources.Kiwiland.dailyYield === 256 && wSources.Kiwiland.cityYield === 176 && wSources.Kiwiland.facilityYield === 80
    && wSources.Kiwiland.cities.length === 5 && wSources.Kiwiland.facilityCount === 7 && wSources.Kiwiland.manpower === 25200
    && !wSources.Kiwiland.cities.includes("key-wellington") && !wSources.Kiwiland.facilities.includes("kiw-rig-ln:15")
    && wSources.Kaguland.dailyYield === 125 && wSources["Cassowary Rebels"].dailyYield === 87;
  const wTickOk = wState("Emutopia").stock === 2400 && wState("Emutopia").cap === 2400 && wState("Emutopia").dailyYield === 800 && wState("Emutopia").dailyUpkeep === 88
    && wState("Emutopia").manpowerPool === 175200 && wState("Emutopia").manpowerBase === 175200 && wState("Emutopia").shortfall === 0
    && wState("Kiwiland").stock === 768 && wState("Kiwiland").cap === 768 && wState("Kiwiland").dailyYield === 256 && wState("Kiwiland").dailyUpkeep === 55
    && wState("Kiwiland").manpowerPool === 25200 && wState("Kiwiland").manpowerBase === 25200 && wState("Kiwiland").shortfall === 0;
  add("Stage 3: supply follows the captured key in the same tick — Emutopia 800 = 575 cities + 225 facilities (9 cities, 20 facilities incl. kiw-rig-ln +15, 175,200 manpower); Kiwiland 256 = 176 + 80 (5 cities, 7 facilities, 25,200); after one tick Emutopia stock 2,400 / cap 2,400 and Kiwiland 768 / 768, pools 175,200 / 25,200, no shortfall; Kaguland 125 and Cassowary Rebels 87 unchanged",
    wSupplyOk && wTickOk,
    JSON.stringify({ sources: wSources, state: { Emutopia: wState("Emutopia"), Kiwiland: wState("Kiwiland") } }));

  // --- 5. Recapture restores the region and the baseline supply --------------
  const wBack = applyCaptureControl(wWorld, { targetId: "key-wellington", captor: "Kiwiland", byUnitId: "qa-kiw-1", date: "2016-02-02", round: 3 }).world;
  const wBackKey = keySettlementList(wBack).find((key) => key.id === "key-wellington");
  const wBackSupply = { Emutopia: sourceRow(wBack, "Emutopia"), Kiwiland: sourceRow(wBack, "Kiwiland") };
  const wBackState = ensureSupplyState(clone(wBack));
  const wRecaptureOk = wBackKey.controller === "Kiwiland" && wBackKey.ownerCode === "Kiwiland" && wBackKey.capturedBy === "qa-kiw-1"
    && regionRow(wBack, "KIW-LN").controller === "Kiwiland" && regionRow(wBack, "KIW-LN").contested === false && regionRow(wBack, "KIW-LN").sovereignty === "Kiwiland"
    && wBack.regionOwnershipOverrides["KIW-LN"] === "Kiwiland" && !Object.prototype.hasOwnProperty.call(wBack.regionSovereigntyOverrides ?? {}, "KIW-LN")
    && wBackSupply.Emutopia.dailyYield === 752 && wBackSupply.Emutopia.manpower === 171000 && wBackSupply.Kiwiland.dailyYield === 304 && wBackSupply.Kiwiland.manpower === 29400
    && wBackState.supply.Emutopia.dailyYield === 752 && wBackState.supply.Kiwiland.dailyYield === 304
    && wBackState.supply.Emutopia.manpowerBase === 171000 && wBackState.supply.Kiwiland.manpowerBase === 29400
    && wBackState.supply.Emutopia.manpowerPool === 171000 && wBackState.supply.Kiwiland.manpowerPool === 29400;
  report.wellingtonRecapture = { key: wBackKey ? { controller: wBackKey.controller, ownerCode: wBackKey.ownerCode, capturedBy: wBackKey.capturedBy } : null, region: regionRow(wBack, "KIW-LN"), ownershipOverride: wBack.regionOwnershipOverrides["KIW-LN"], sovereigntyOverride: wBack.regionSovereigntyOverrides?.["KIW-LN"] ?? null, supply: wBackSupply };
  add("Stage 3: Kiwiland recaptures Wellington — key and region controller Kiwiland, ownerCode Kiwiland, ownership override Kiwiland, KIW-LN sovereignty override removed; supply returns to the baseline 752 / 304 and 171,000 / 29,400 manpower (cap, yield and pools)",
    wRecaptureOk, JSON.stringify(report.wellingtonRecapture));

  // --- 6. Contested New South Wales: Kiwiland takes Canberra only ------------
  const nswBase = clone(servedWorld);
  const nsw1 = applyCaptureControl(nswBase, { targetId: "key-canberra", captor: "Kiwiland", byUnitId: "qa-kiw-2", date: "2016-02-01", round: 2 });
  const nsw1World = nsw1.world;
  const nsw1Keys = Object.fromEntries(keySettlementList(nsw1World).filter((key) => key.regionId === "EMU-NSW").map((key) => [key.id, key.controller]));
  const nsw1Markers = nsw1World.markers.filter((marker) => marker.regionId === "EMU-NSW" && marker.economySite?.tokenId);
  const nsw1ByController = nsw1Markers.reduce((acc, marker) => { const controller = marker.controller || marker.ownerCode; (acc[controller] ??= []).push(marker.id); return acc; }, {});
  const nsw1Sources = { Emutopia: sourceRow(nsw1World, "Emutopia"), Kiwiland: sourceRow(nsw1World, "Kiwiland"), Kaguland: sourceRow(nsw1World, "Kaguland"), "Cassowary Rebels": sourceRow(nsw1World, "Cassowary Rebels") };
  const nsw1Ok = nsw1Keys["key-canberra"] === "Kiwiland" && nsw1Keys["key-sydney"] === "Emutopia" && Object.keys(nsw1Keys).length === 2
    && regionRow(nsw1World, "EMU-NSW").contested === true && regionRow(nsw1World, "EMU-NSW").controller === "" && regionRow(nsw1World, "EMU-NSW").administeringPolity === ""
    && regionRow(nsw1World, "EMU-NSW").sovereignty === "Emutopia"
    && regionRow(nsw1World, "EMU-NSW").keyHolders["key-canberra"] === "Kiwiland" && regionRow(nsw1World, "EMU-NSW").keyHolders["key-sydney"] === "Emutopia"
    && regionRow(nsw1World, "EMU-NSW").holders.slice().sort().join(",") === "Emutopia,Kiwiland"
    && nsw1World.regionOwnershipOverrides["EMU-NSW"] === "Emutopia"
    && keySettlementList(nsw1World).find((key) => key.id === "key-sydney").ownerCode === "Emutopia"
    && keySettlementList(nsw1World).find((key) => key.id === "key-canberra").ownerCode === "Emutopia"
    && (nsw1ByController.Kiwiland ?? []).sort().join(",") === ["marker-site-emu-office-canberra", "marker-site-emu-power-canberra", "marker-site-emu-welfare-canberra"].sort().join(",")
    && (nsw1ByController.Emutopia ?? []).sort().join(",") === ["marker-site-emu-office-nsw", "marker-site-emu-welfare-nsw", "marker-site-emu-power-nsw", "marker-site-emu-factory-nsw"].sort().join(",")
    && nsw1Sources.Emutopia.dailyYield === 708 && nsw1Sources.Emutopia.cityYield === 508 && nsw1Sources.Emutopia.facilityYield === 200
    && nsw1Sources.Emutopia.cities.length === 7 && nsw1Sources.Emutopia.facilityCount === 18 && nsw1Sources.Emutopia.manpower === 166500
    && nsw1Sources.Kiwiland.dailyYield === 348 && nsw1Sources.Kiwiland.cityYield === 243 && nsw1Sources.Kiwiland.facilityYield === 105
    && nsw1Sources.Kiwiland.cities.length === 7 && nsw1Sources.Kiwiland.facilityCount === 9 && nsw1Sources.Kiwiland.manpower === 33900
    && nsw1Sources.Kiwiland.facilities.includes("emu-power-canberra:10") && !nsw1Sources.Emutopia.facilities.includes("emu-power-canberra:10")
    && nsw1Sources.Kaguland.dailyYield === 125 && nsw1Sources["Cassowary Rebels"].dailyYield === 87;
  report.nswContested = {
    debug: {
      keys: same(nsw1Keys, { "key-canberra": "Kiwiland", "key-sydney": "Emutopia" }),
      control: regionRow(nsw1World, "EMU-NSW").contested === true && regionRow(nsw1World, "EMU-NSW").controller === "" && regionRow(nsw1World, "EMU-NSW").administeringPolity === "" && regionRow(nsw1World, "EMU-NSW").sovereignty === "Emutopia",
      holders: same(regionRow(nsw1World, "EMU-NSW").keyHolders, { "key-canberra": "Kiwiland", "key-sydney": "Emutopia" }) && same(regionRow(nsw1World, "EMU-NSW").holders, ["Emutopia", "Kiwiland"]),
      override: nsw1World.regionOwnershipOverrides["EMU-NSW"] === "Emutopia",
      owners: keySettlementList(nsw1World).find((key) => key.id === "key-sydney").ownerCode === "Emutopia" && keySettlementList(nsw1World).find((key) => key.id === "key-canberra").ownerCode === "Emutopia",
      markers: (nsw1ByController.Kiwiland ?? []).sort().join(",") === ["marker-site-emu-office-canberra", "marker-site-emu-power-canberra", "marker-site-emu-welfare-canberra"].sort().join(",") && (nsw1ByController.Emutopia ?? []).sort().join(",") === ["marker-site-emu-office-nsw", "marker-site-emu-welfare-nsw", "marker-site-emu-power-nsw", "marker-site-emu-factory-nsw"].sort().join(","),
      emuSupply: nsw1Sources.Emutopia.dailyYield === 708 && nsw1Sources.Emutopia.cityYield === 508 && nsw1Sources.Emutopia.facilityYield === 200 && nsw1Sources.Emutopia.cities.length === 7 && nsw1Sources.Emutopia.facilityCount === 18 && nsw1Sources.Emutopia.manpower === 166500,
      kiwSupply: nsw1Sources.Kiwiland.dailyYield === 348 && nsw1Sources.Kiwiland.cityYield === 243 && nsw1Sources.Kiwiland.facilityYield === 105 && nsw1Sources.Kiwiland.cities.length === 7 && nsw1Sources.Kiwiland.facilityCount === 9 && nsw1Sources.Kiwiland.manpower === 33900,
      kiwFacility: nsw1Sources.Kiwiland.facilities.includes("emu-power-canberra:10") && !nsw1Sources.Emutopia.facilities.includes("emu-power-canberra:10"),
      others: nsw1Sources.Kaguland.dailyYield === 125 && nsw1Sources["Cassowary Rebels"].dailyYield === 87,
      facilityIds: { kiw: nsw1Sources.Kiwiland.facilities, emu: nsw1Sources.Emutopia.facilities, emuCount: nsw1Sources.Emutopia.facilityCount, kiwCount: nsw1Sources.Kiwiland.facilityCount },
    },
    region: regionRow(nsw1World, "EMU-NSW"), ownershipOverride: nsw1World.regionOwnershipOverrides["EMU-NSW"], sovereigntyOverride: nsw1World.regionSovereigntyOverrides?.["EMU-NSW"] ?? null,
    keys: nsw1Keys, markersByController: nsw1ByController, sources: { Emutopia: { cities: nsw1Sources.Emutopia.cityCount, facilityYield: nsw1Sources.Emutopia.facilityYield, dailyYield: nsw1Sources.Emutopia.dailyYield, manpower: nsw1Sources.Emutopia.manpower }, Kiwiland: { cities: nsw1Sources.Kiwiland.cityCount, facilityYield: nsw1Sources.Kiwiland.facilityYield, dailyYield: nsw1Sources.Kiwiland.dailyYield, manpower: nsw1Sources.Kiwiland.manpower } },
  };
  add("Stage 3 contested New South Wales: Kiwiland captures Canberra only — EMU-NSW is contested (controller '', administeringPolity '', holders Emutopia + Kiwiland, keyHolders Canberra→Kiwiland / Sydney→Emutopia), sovereignty Emutopia, ownership override stays Emutopia; the defender keeps key-sydney (ownerCode Emutopia) and its 4 Sydney-bound sites; Canberra's 3 economy sites (office, welfare, power) follow Kiwiland; supply splits Emutopia 708 = 508 + 200 (7 cities, 18 facilities, 166,500) and Kiwiland 348 = 243 + 105 (7 cities, 9 facilities incl. emu-power-canberra +10, 33,900); Kaguland 125 and Cassowary Rebels 87 unchanged",
    nsw1Ok, JSON.stringify(report.nswContested));

  // --- 7. Completing the key set: Kiwiland also takes Sydney ------------------
  const nsw2 = applyCaptureControl(nsw1World, { targetId: "key-sydney", captor: "Kiwiland", byUnitId: "qa-kiw-3", date: "2016-02-02", round: 3 });
  const nsw2World = nsw2.world;
  const nsw2Keys = Object.fromEntries(keySettlementList(nsw2World).filter((key) => key.regionId === "EMU-NSW").map((key) => [key.id, key.controller]));
  const nsw2Markers = nsw2World.markers.filter((marker) => marker.regionId === "EMU-NSW" && marker.economySite?.tokenId);
  const nsw2Sources = { Emutopia: sourceRow(nsw2World, "Emutopia"), Kiwiland: sourceRow(nsw2World, "Kiwiland"), Kaguland: sourceRow(nsw2World, "Kaguland"), "Cassowary Rebels": sourceRow(nsw2World, "Cassowary Rebels") };
  const nsw2Ok = nsw2Keys["key-canberra"] === "Kiwiland" && nsw2Keys["key-sydney"] === "Kiwiland" && Object.keys(nsw2Keys).length === 2
    && regionRow(nsw2World, "EMU-NSW").contested === false && regionRow(nsw2World, "EMU-NSW").controller === "Kiwiland" && regionRow(nsw2World, "EMU-NSW").administeringPolity === "Kiwiland"
    && regionRow(nsw2World, "EMU-NSW").sovereignty === "Emutopia"
    && nsw2World.regionOwnershipOverrides["EMU-NSW"] === "Kiwiland" && nsw2World.regionSovereigntyOverrides["EMU-NSW"] === "Emutopia"
    && nsw2Markers.length === 7 && nsw2Markers.every((marker) => marker.controller === "Kiwiland" && marker.sovereignOwner === "Emutopia")
    && keySettlementList(nsw2World).filter((key) => key.regionId === "EMU-NSW").every((key) => key.ownerCode === "Emutopia")
    && nsw2Sources.Emutopia.dailyYield === 547 && nsw2Sources.Emutopia.cityYield === 377 && nsw2Sources.Emutopia.facilityYield === 170
    && nsw2Sources.Emutopia.cities.length === 6 && nsw2Sources.Emutopia.facilityCount === 16 && nsw2Sources.Emutopia.manpower === 113500
    && nsw2Sources.Kiwiland.dailyYield === 509 && nsw2Sources.Kiwiland.cityYield === 374 && nsw2Sources.Kiwiland.facilityYield === 135
    && nsw2Sources.Kiwiland.cities.length === 8 && nsw2Sources.Kiwiland.facilityCount === 11 && nsw2Sources.Kiwiland.manpower === 86900
    && nsw2Sources.Kaguland.dailyYield === 125 && nsw2Sources["Cassowary Rebels"].dailyYield === 87;
  report.nswControlled = {
    region: regionRow(nsw2World, "EMU-NSW"), ownershipOverride: nsw2World.regionOwnershipOverrides["EMU-NSW"], sovereigntyOverride: nsw2World.regionSovereigntyOverrides["EMU-NSW"],
    keys: nsw2Keys, sitesFollowing: nsw2Markers.map((marker) => marker.id),
    sources: { Emutopia: { cities: nsw2Sources.Emutopia.cityCount, cityYield: nsw2Sources.Emutopia.cityYield, facilityYield: nsw2Sources.Emutopia.facilityYield, dailyYield: nsw2Sources.Emutopia.dailyYield, manpower: nsw2Sources.Emutopia.manpower }, Kiwiland: { cities: nsw2Sources.Kiwiland.cityCount, cityYield: nsw2Sources.Kiwiland.cityYield, facilityYield: nsw2Sources.Kiwiland.facilityYield, dailyYield: nsw2Sources.Kiwiland.dailyYield, manpower: nsw2Sources.Kiwiland.manpower } },
  };
  add("Stage 3 complete key set: Kiwiland also captures Sydney — EMU-NSW is controlled by Kiwiland (administering Kiwiland), sovereignty Emutopia, ownership override Kiwiland, sovereignty override Emutopia; all 7 economy sites in the region follow Kiwiland (capturedBy/sovereignOwner recorded); supply Emutopia 547 = 377 + 170 (6 cities, 16 facilities, 113,500) and Kiwiland 509 = 374 + 135 (8 cities, 11 facilities, 86,900); Kaguland 125 and Cassowary Rebels 87 unchanged",
    nsw2Ok, JSON.stringify(report.nswControlled));

  // --- 8. Control rights on the ticked ledger world ---------------------------
  const controlInit = reconcileControlRights(tickedWorld, { date: "2016-01-31", round: 1 });
  const controlInitAgain = reconcileControlRights(controlInit, { date: "2016-01-31", round: 2 });
  const controlInitOk = Object.keys(controlInit.controlRights.keys).length === 19
    && Object.keys(controlInit.controlRights.sites).length === 75
    && Object.keys(controlInit.controlRights.regions).length === 16
    && Object.values(controlInit.controlRights.regions).filter((value) => value === "contested").length === 0
    && controlInit.controlRights.keys["key-wellington"] === "Kiwiland" && controlInit.controlRights.regions["KIW-LN"] === "Kiwiland" && controlInit.controlRights.regions["EMU-NSW"] === "Emutopia"
    && controlInit.controlRights.sites["marker-site-emu-factory-nsw"] === "Emutopia"
    && same(controlInit.economy, tickedWorld.economy)
    && same(controlInitAgain, controlInit)
    && same(normalizeControlRights(tickedWorld), controlInit.controlRights);
  report.controlRightsInit = { keys: Object.keys(controlInit.controlRights.keys).length, sites: Object.keys(controlInit.controlRights.sites).length, regions: Object.keys(controlInit.controlRights.regions).length, noTransfer: same(controlInit.economy, tickedWorld.economy), idempotent: same(controlInitAgain, controlInit) };
  add("Stage 3 control rights (initialise): reconcileControlRights on the ticked Emutopia ledger world records 19 keys, 75 ordinary sites and 16 regions from the current controllers with NO transfer (the economy is unchanged), the second call is idempotent and normalizeControlRights derives the same baseline",
    controlInitOk, JSON.stringify(report.controlRightsInit));

  // --- 9. Wellington transfer + next ledger tick attributes it to Emutopia ----
  const wControl = applyCaptureControl(controlInit, { targetId: "key-wellington", captor: "Emutopia", byUnitId: "qa-emu-1", date: "2016-02-01", round: 2 });
  const wReconciled = reconcileControlRights(wControl.world, { date: "2016-02-01", round: 2 });
  const wReconciledAgain = reconcileControlRights(wReconciled, { date: "2016-02-01", round: 3 });
  const popBefore = { Emutopia: controlInit.economy.polities.Emutopia.population, Kiwiland: controlInit.economy.polities.Kiwiland.population };
  const popAfter = { Emutopia: wReconciled.economy.polities.Emutopia.population, Kiwiland: wReconciled.economy.polities.Kiwiland.population };
  const kiwKeyPopTotal = keys0.filter((key) => key.ownerCode === "Kiwiland").reduce((sum, key) => sum + key.population, 0);
  const wellingtonPop = keys0.find((key) => key.id === "key-wellington").population;
  const expectedMoved = Math.round(popBefore.Kiwiland * wellingtonPop / kiwKeyPopTotal);
  const movedTokens = Object.entries(wReconciled.economy.tokens).filter(([, token]) => token.region === "KIW-LN").map(([id, token]) => ({ id, owner: token.owner, controller: token.controller, capturedBy: token.capturedBy })).sort((a, b) => a.id.localeCompare(b.id));
  const nextSpan = { fromDate: "2016-01-31", toDate: "2016-03-02", round: 2, mode: "constrained", plan: "engine-only" };
  const noCapNext = advanceWorldLedger(controlInit, { ...nextSpan, mapFacts });
  const rawNext = advanceWorldLedger(tickedWorld, { ...nextSpan, mapFacts });
  const capNext = advanceWorldLedger(wReconciled, { ...nextSpan, mapFacts });
  const figures = (world) => Object.fromEntries(POLITIES.map((name) => {
    const modern = world.economy.modern.polities[name];
    return [name, { population: modern.welfare.populationAfter, gdpMonthly: modern.gdpMonthly, taxRevenue: modern.taxRevenue, officeWorkers: modern.officeWorkers, costCentreWorkers: modern.costCentreWorkers }];
  }));
  const figNoCap = figures(noCapNext.world);
  const figCap = figures(capNext.world);
  const figRaw = figures(rawNext.world);
  const movedOk = popBefore.Emutopia === 27842724.5345 && popBefore.Kiwiland === 5366137.15
    && near(popAfter.Emutopia, popBefore.Emutopia + expectedMoved, 0.01) && near(popAfter.Kiwiland, popBefore.Kiwiland - expectedMoved, 0.01)
    && expectedMoved === 766591
    && near(popAfter.Emutopia, 28609315.5345, 0.01) && near(popAfter.Kiwiland, 4599546.15, 0.01);
  const tokensOk = movedTokens.length === 3 && movedTokens.every((token) => token.owner === "Emutopia" && token.controller === "Emutopia" && token.capturedBy === "Emutopia")
    && same(movedTokens.map((token) => token.id), ["kiw-office-ln", "kiw-rig-ln", "kiw-welfare-ln"])
    && wReconciled.regionControl["KIW-LN"].controller === "Emutopia" && wReconciled.regionControl["KIW-LN"].sovereignty === "Kiwiland"
    && wReconciled.controlRights.keys["key-wellington"] === "Emutopia" && wReconciled.controlRights.regions["KIW-LN"] === "Emutopia"
    && wReconciled.controlRights.sites["marker-site-kiw-office-ln"] === "Emutopia"
    && same(wReconciledAgain, wReconciled);
  const noCapUnchanged = same(figNoCap, figRaw) && same(figNoCap, figures(noCapNext.world));
  const capTickOk = near(figNoCap.Emutopia.gdpMonthly, 174803731446.23, 0.05) && near(figNoCap.Emutopia.taxRevenue, 48945044804.94, 0.05)
    && near(figNoCap.Kiwiland.gdpMonthly, 25967565177.5, 0.05) && near(figNoCap.Kiwiland.taxRevenue, 7270918249.7, 0.05)
    && near(figCap.Emutopia.gdpMonthly, 179613339404.56, 0.05) && near(figCap.Emutopia.taxRevenue, 50291735033.28, 0.05)
    && near(figCap.Emutopia.population, 28652229.507802, 0.01) && near(figCap.Emutopia.officeWorkers, 28547815.5345, 0.01) && near(figCap.Emutopia.costCentreWorkers, 61500, 0.01)
    && near(figCap.Kiwiland.gdpMonthly, 21825000000, 0.05) && near(figCap.Kiwiland.taxRevenue, 6111000000, 0.05)
    && near(figCap.Kiwiland.population, 4599546.15, 0.01) && near(figCap.Kiwiland.officeWorkers, 4500000, 0.01) && near(figCap.Kiwiland.costCentreWorkers, 9850, 0.01)
    && near(figNoCap.Emutopia.officeWorkers, 27783374.5345, 0.01) && near(figNoCap.Emutopia.costCentreWorkers, 59350, 0.01)
    && near(figNoCap.Kiwiland.officeWorkers, 5354137.15, 0.01) && near(figNoCap.Kiwiland.costCentreWorkers, 12000, 0.01)
    && capNext.events.length === 0;
  report.controlRightsWellington = {
    populationBefore: popBefore, populationAfter: popAfter, expectedMoved, movedTokens, region: regionRow(wReconciled, "KIW-LN"),
    idempotent: same(wReconciledAgain, wReconciled), noCaptureNextTickEqualsNoControlRights: noCapUnchanged,
    nextTickNoCapture: { Emutopia: figNoCap.Emutopia, Kiwiland: figNoCap.Kiwiland }, nextTickCaptured: { Emutopia: figCap.Emutopia, Kiwiland: figCap.Kiwiland },
  };
  add("Stage 3 control rights (Wellington): after Emutopia captures Wellington on the ticked ledger world, reconcileControlRights moves 766,591 people (Emutopia 27,842,724.53 → 28,609,315.53; Kiwiland 5,366,137.15 → 4,599,546.15; round(5,366,137.15 × 420,000 / 2,940,000)) and all 3 KIW-LN tokens (kiw-office-ln, kiw-rig-ln, kiw-welfare-ln) to Emutopia; region KIW-LN controller Emutopia / sovereignty Kiwiland; the second call changes nothing",
    movedOk && tokensOk, JSON.stringify({ populationBefore: popBefore, populationAfter: popAfter, expectedMoved, movedTokens }));
  add("Stage 3 ledger tick after capture: the next 30-day tick operates Wellington's sites for Emutopia — Emutopia GDP 179,613,339,404.56 vs 174,803,731,446.23 without the capture, tax 50,291,735,033.28 vs 48,945,044,804.94, office workers 28,547,815.53 vs 27,783,374.53, cost-centre 61,500 vs 59,350, population 28,652,229.51 vs 27,884,488.62; Kiwiland GDP 21,825,000,000 vs 25,967,565,177.50, tax 6,111,000,000 vs 7,270,918,249.70, office workers 4,500,000 vs 5,354,137.15, cost-centre 9,850 vs 12,000 — while the no-capture next tick is identical to the same tick run on the ticked world without any controlRights state (old figures unchanged)",
    capTickOk && noCapUnchanged, JSON.stringify({ noCapture: { Emutopia: figNoCap.Emutopia, Kiwiland: figNoCap.Kiwiland }, captured: { Emutopia: figCap.Emutopia, Kiwiland: figCap.Kiwiland } }));

  // --- 10. Contested NSW through the ledger: population and tokens -------------
  const nswC1 = reconcileControlRights(applyCaptureControl(controlInit, { targetId: "key-canberra", captor: "Kiwiland", byUnitId: "qa-kiw-2", date: "2016-02-01", round: 2 }).world, { date: "2016-02-01", round: 2 });
  const nswC1Moved = Object.entries(nswC1.economy.tokens).filter(([, token]) => token.capturedBy === "Kiwiland").map(([id, token]) => `${id}:${token.region}:${token.owner}`).sort();
  const nswC1Ok = near(nswC1.economy.polities.Emutopia.population, 27110021.5345, 0.01) && near(nswC1.economy.polities.Kiwiland.population, 6098840.15, 0.01)
    && same(nswC1Moved, ["emu-office-canberra:EMU-NSW:Kiwiland", "emu-power-canberra:EMU-NSW:Kiwiland", "emu-welfare-canberra:EMU-NSW:Kiwiland"])
    && nswC1.regionControl["EMU-NSW"].contested === true && nswC1.controlRights.regions["EMU-NSW"] === "contested"
    && nswC1.economy.tokens["emu-factory-nsw"].owner === "Emutopia" && nswC1.economy.tokens["emu-office-nsw"].owner === "Emutopia"
    && nswC1.regionOwnershipOverrides["EMU-NSW"] === "Emutopia";
  const nswC2 = reconcileControlRights(applyCaptureControl(nswC1, { targetId: "key-sydney", captor: "Kiwiland", byUnitId: "qa-kiw-3", date: "2016-02-02", round: 3 }).world, { date: "2016-02-02", round: 3 });
  const nswC2Moved = Object.entries(nswC2.economy.tokens).filter(([, token]) => token.capturedBy === "Kiwiland").map(([id]) => id).sort();
  const nswC2Ok = near(nswC2.economy.polities.Emutopia.population, 18480405.5345, 0.01) && near(nswC2.economy.polities.Kiwiland.population, 14728456.15, 0.01)
    && nswC2Moved.length === 7 && same(nswC2Moved, ["emu-factory-nsw", "emu-office-canberra", "emu-office-nsw", "emu-power-canberra", "emu-power-nsw", "emu-welfare-canberra", "emu-welfare-nsw"])
    && nswC2.regionControl["EMU-NSW"].controller === "Kiwiland" && nswC2.regionControl["EMU-NSW"].contested === false && nswC2.regionControl["EMU-NSW"].sovereignty === "Emutopia"
    && nswC2.regionOwnershipOverrides["EMU-NSW"] === "Kiwiland" && nswC2.regionSovereigntyOverrides["EMU-NSW"] === "Emutopia"
    && nswC2.controlRights.regions["EMU-NSW"] === "Kiwiland"
    && same(reconcileControlRights(nswC2, { date: "2016-02-03" }), nswC2);
  report.controlRightsNsw = {
    contested: { population: { Emutopia: nswC1.economy.polities.Emutopia.population, Kiwiland: nswC1.economy.polities.Kiwiland.population }, movedTokens: nswC1Moved },
    full: { population: { Emutopia: nswC2.economy.polities.Emutopia.population, Kiwiland: nswC2.economy.polities.Kiwiland.population }, movedTokens: nswC2Moved, region: regionRow(nswC2, "EMU-NSW") },
  };
  add("Stage 3 control rights (contested NSW): Kiwiland takes Canberra only → reconcile moves 732,704 people (Emutopia 27,842,724.53 → 27,110,021.53; Kiwiland 5,366,137.15 → 6,098,840.15) and the 3 Canberra-bound tokens (emu-office-canberra, emu-power-canberra, emu-welfare-canberra), while Sydney's 4 tokens stay with Emutopia; completing the set with Sydney moves 8,629,616 more (Emutopia → 18,480,405.53, Kiwiland → 14,728,456.15) and the remaining 4 NSW tokens (7 moved in total), region controlled by Kiwiland, sovereignty Emutopia, ownership override Kiwiland, sovereignty override Emutopia; idempotent",
    nswC1Ok && nswC2Ok, JSON.stringify(report.controlRightsNsw));

  report.sources = { baseline: baseSources };
  return { checks, report };
};

// ---------------------------------------------------------------------------
// Stage 4 checks: AI command, self-acting nations and engine-first skips.
// Offline, on clones of the served Emutopia world (the verification server's
// files are never written): forecast/staff parity on a seeded Kiwiland-Emutopia
// war, the staff's capture and raise, a staff war declaration with calls-to-arms
// (AI ally joins / breaks), an engine-opened war from a player Capture at peace,
// Actions plan execution against a real modern economy state, manual precedence,
// the story spawn restriction and the save round-trip. The real-browser AI
// Command flow is exercised separately by analysis/stage4-command-ui-shot.mjs.
// ---------------------------------------------------------------------------
const stage4Checks = async ({ servedWorld }) => {
  const { planOperationalForecast } = await load("src/Game/AI/operationalForecast.js");
  const { planOperationalStaff } = await load("src/runtime/operationalStaff.js");
  const { evaluateWarDeclaration } = await load("src/runtime/coalitionPolicy.js");
  const { applyOperationalOrderRequests, applyStrategicPlan, describeStrategicPlan, validateStrategicPlan } = await load("src/runtime/strategicCommand.js");
  const { normalizeWorldState, normalizePendingUnitOrders } = await load("src/runtime/gameState.js");
  const { normalizeKeySettlements, normalizeSupplyRules, ensureSupplyState } = await load("src/runtime/supply.js");
  const { normalizeEconomyDefinition } = await load("src/engine/economy/definitions.js");
  const { createEconomyState } = await load("src/engine/economy/state.js");
  const { applyUnitCaptureOrder, applyUnitMoveOrder } = await load("src/runtime/unitMapOrders.js");
  const { decodeOperationalOrders } = await load("src/Game/AI/operationalOrderLines.js");
  const { splitStoryUnitOps, sanitizeOperationalStoryOps, gmOperationalStoryOps } = await load("src/Game/AI/operationalUnitOps.js");
  const { turnWarAndPeace } = await load("src/Game/AI/warAndPeace.js");
  const { resolveOperationalTurn } = await load("src/runtime/operationalTurn.js");
  const { withPlayerCommand, normalizePlayerCommand } = await load("src/runtime/playerCommand.js");
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const checks = [];
  const add = (name, pass, detail = "") => checks.push({ name, pass: Boolean(pass), ...(detail ? { detail: String(detail) } : {}) });
  const report = {};
  const STAMP = "2016-01-01T00:00:00.000Z";
  const POLITIES = ["Emutopia", "Kiwiland", "Kaguland", "Cassowary Rebels"];
  const warOf = (a, b) => ({ id: `qa-war-${a}-${b}`.toLowerCase().replace(/[^a-z0-9-]/g, "-"), title: `${a}-${b} War`, status: "active", sideA: [a], sideB: [b], startedDate: "2016-01-01", lastUpdatedDate: "2016-01-01" });
  const pact = (id, parties) => ({ id, title: "QA Pact", type: "mutual_defense", status: "active", parties, startedDate: "2010-01-01", lastUpdatedDate: "2010-01-01", terms: "Each defends the other." });
  const rel = (a, b, score) => ({ id: `qa-rel-${a}-${b}`.toLowerCase(), a, b, score, status: "neutral", summary: "", lastUpdatedDate: "2016-01-01" });
  const span = (over = {}) => ({ game: { country: "Emutopia", gameId: "stage4-emu-verify" }, campaignId: "stage4-emu-verify", fromDate: "2016-01-01", toDate: "2016-01-31", date: "2016-01-31", elapsedDays: 30, round: 3, ...over });
  const outcome = (world) => ({
    units: (world.units ?? []).map((unit) => [unit.id, unit.ownerCode, round4(unit.lng), round4(unit.lat), round4(unit.strength), round4(unit.readiness ?? 100)]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    keys: Object.values(world.keySettlements ?? {}).flat().map((key) => [key.id, key.controller || "", key.ownerCode, key.capturedBy || ""]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    wars: (world.wars ?? []).map((entry) => [entry.id, entry.status, entry.sideA, entry.sideB]).sort(),
    supply: POLITIES.map((name) => [name, world.supply?.[name]?.manpowerPool ?? null]),
  });
  // Production-shaped clones: strip any legacy polity code defensively, stamp
  // units so the forecast is a pure function of the world, reset the queues.
  const prepared = (mutate) => {
    const raw = clone(servedWorld);
    for (const override of Object.values(raw.polityOverrides ?? {})) if (override && typeof override === "object") delete override.code;
    raw.ownerCodes = POLITIES.slice();
    raw.units = (raw.units ?? []).map((unit) => ({ ...unit, createdAt: unit.createdAt || STAMP, updatedAt: unit.updatedAt || STAMP }));
    raw.keySettlements = normalizeKeySettlements(raw.keySettlements ?? {});
    raw.supplyRules = normalizeSupplyRules(raw.supplyRules ?? {});
    Object.assign(raw, { pendingUnitOrders: [], wars: [], warOpenings: [], engagements: [], agreements: [], relations: [], supply: {}, institutions: { byId: {} } });
    delete raw.economy;
    if (mutate) mutate(raw);
    return ensureSupplyState(normalizeWorldState(raw));
  };
  const withEconomy = (world) => {
    const definition = normalizeEconomyDefinition(clone(servedWorld.economyDefinition));
    return { ...world, economyDefinition: definition, economy: createEconomyState(definition, { startDate: "2016-01-01" }) };
  };
  const unitIds = new Map(POLITIES.map((name) => [name, new Set((servedWorld.units ?? []).filter((unit) => unit.ownerCode === name).map((unit) => unit.id))]));
  const makePlan = (over = {}) => ({ summary: "Test plan", command: "Test command", troopOrders: [], raises: [], construction: [], wars: [], notes: [], ...over });

  // ---- 1. Forecast determinism/parity + AI staff on a seeded war ------------
  const warBase = prepared((raw) => { raw.wars = [warOf("Kiwiland", "Emutopia")]; });
  const engine = planOperationalForecast({ world: warBase, ...span() });
  const engineAgain = planOperationalForecast({ world: warBase, ...span() });
  const decoded = decodeOperationalOrders('ORDER owner="Kiwiland" unit="kiw-auckland-rifles" kind="move" toLng="160" toLat="-30" targetLabel="Coral Sea" reason="next period"');
  const next = applyOperationalOrderRequests(engine.world, decoded.requests, { player: "Emutopia", allowedOwners: ["Kiwiland"], warOwners: [], raiseOwners: [], replaceManualOwners: [], gameDate: "2016-01-31", round: 4, origin: "model" });
  const staffPlan = planOperationalStaff(warBase, { player: "Emutopia", gameDate: "2016-01-01", round: 3, elapsedDays: 30 });
  const kiwManpowerBefore = warBase.supply?.Kiwiland?.manpowerPool ?? null;
  const kiwRaise = (staffPlan.raises ?? []).find((entry) => entry.owner === "Kiwiland" && entry.ok);
  const kiwStaffOrders = staffPlan.world.pendingUnitOrders ?? [];
  const kiwCapture = (engine.staff.orders ?? []).find((entry) => entry.ok && entry.kind === "capture" && entry.unitId === "kiw-auckland-rifles");
  const sydney = (engine.world.keySettlements?.["EMU-NSW"] ?? []).find((key) => key.id === "key-sydney");
  const nextPending = next.world?.pendingUnitOrders ?? [];
  const firstPeriodOk = same(engine, engineAgain)
    && same(outcome(next.world), outcome(engine.world))
    && next.ok === true && next.applied.length === 1 && nextPending.length === 1
    && nextPending[0].unitId === "kiw-auckland-rifles" && nextPending[0].kind === "move" && nextPending[0].origin === "model"
    && (engine.world.pendingUnitOrders ?? []).length === 0;
  const staffOk = (engine.staff.orders ?? []).length > 0
    && engine.staff.orders.every((entry) => entry.owner !== "Emutopia" && !unitIds.get("Emutopia").has(entry.unitId))
    && kiwStaffOrders.length > 0 && kiwStaffOrders.every((order) => order.origin === "staff" && unitIds.get("Kiwiland").has(order.unitId))
    && Boolean(kiwCapture) && Boolean(sydney) && sydney.controller === "Kiwiland" && Boolean(sydney.capturedBy)
    && (engine.events ?? []).some((event) => event.code === "OP_CAPTURE_COMPLETE" && /Kiwiland captures Sydney/.test(`${event.title} ${event.description ?? ""}`))
    && Boolean(kiwRaise) && kiwRaise.cost === 1000
    && typeof kiwManpowerBefore === "number" && staffPlan.world.supply?.Kiwiland?.manpowerPool === kiwManpowerBefore - 1000
    && staffPlan.world.units.some((unit) => unit.id === kiwRaise.unitId && unit.ownerCode === "Kiwiland")
    && !(staffPlan.world.pendingUnitOrders ?? []).some((order) => unitIds.get("Emutopia").has(order.unitId))
    && (staffPlan.wars ?? []).length === 0;
  report.forecastStaff = { forecastKey: engine.key, staffOrders: (engine.staff.orders ?? []).map((entry) => `${entry.owner}:${entry.unitId}:${entry.kind}:${entry.targetId || ""}`), events: (engine.events ?? []).map((event) => event.code), sydney: sydney ? { controller: sydney.controller, capturedBy: sydney.capturedBy } : null, raises: (engine.staff.raises ?? []).map((entry) => `${entry.owner}:${entry.kind}:${entry.ok}:${entry.cost}`), kiwilandManpower: { before: kiwManpowerBefore, afterStaffPlan: staffPlan.world.supply?.Kiwiland?.manpowerPool, afterForecast: engine.world.supply?.Kiwiland?.manpowerPool }, nextPending: nextPending.map((order) => [order.unitId, order.kind, order.origin]) };
  add("Stage 4 forecast/staff (Emutopia): seeded Kiwiland-Emutopia war - planOperationalForecast is deterministic and engine-only vs AI-style next-period orders resolve the same first period (events, units, keys, wars, supply); the decoded model order queues origin model; Kiwiland's staff captures Sydney and raises a battalion (1,000 manpower); no Emutopia formation is ever ordered",
    firstPeriodOk && staffOk, JSON.stringify(report.forecastStaff));

  // ---- 2. Staff war declaration + calls-to-arms (AI ally joins / breaks) ----
  const diplo = prepared((raw) => {
    raw.relations = [rel("Kiwiland", "Cassowary Rebels", -80), rel("Kaguland", "Cassowary Rebels", 60), rel("Kiwiland", "Kaguland", 20), rel("Emutopia", "Cassowary Rebels", 60)];
    raw.agreements = [pact("qa-pact", ["Cassowary Rebels", "Kaguland"])];
  });
  const verdict = evaluateWarDeclaration(diplo, { aggressor: "Kiwiland", target: "Cassowary Rebels", player: "Emutopia" });
  const staffB = planOperationalStaff(diplo, { player: "Emutopia", gameDate: "2016-01-10", round: 3, elapsedDays: 30 });
  const warB = (staffB.world.wars ?? []).find((w) => w.sideA?.includes("Kiwiland") && w.sideB?.includes("Cassowary Rebels"));
  const openingB = (staffB.world.warOpenings ?? []).find((o) => o.warId === warB?.id);
  const resolvedB = resolveOperationalTurn(staffB.world, { elapsedDays: 30, fromDate: "2016-01-10", toDate: "2016-02-09", date: "2016-02-09", round: 3, seed: "stage4-emu" });
  const warEventB = resolvedB.events.find((e) => e.code === "OP_WAR_OPEN" && /Kiwiland attacks Cassowary Rebels/.test(`${e.title} ${e.description ?? ""}`));
  const calledB = turnWarAndPeace({ world: resolvedB.world, baseWorld: diplo, days: 30, date: "2016-02-09", round: 3, players: ["Emutopia"] });
  const callB = (calledB.callsToArms ?? []).find((c) => c.ally === "Kaguland" && c.defender === "Cassowary Rebels");
  const joinedB = (calledB.wars ?? []).find((w) => w.id === warB?.id);
  const retryB = turnWarAndPeace({ world: resolvedB.world, baseWorld: diplo, days: 30, date: "2016-02-09", round: 3, players: ["Emutopia"] });
  const laterB = turnWarAndPeace({ world: calledB, baseWorld: calledB, days: 30, date: "2016-03-11", round: 4, players: ["Emutopia"] });
  const callCountB = (list, id) => (list.callsToArms ?? []).filter((c) => c.warId === id).length;
  const joinOk = verdict.eligible === true && verdict.declare === true && verdict.score >= 8 && (staffB.wars ?? []).length === 1 && staffB.wars[0].ok === true
    && Boolean(warB) && Boolean(openingB) && openingB.aggressor === "Kiwiland" && openingB.target === "Cassowary Rebels"
    && (resolvedB.world.warOpenings ?? []).length === 0 && Boolean(warEventB)
    && callB?.status === "honoured" && (joinedB?.sideB ?? []).includes("Kaguland")
    && callCountB(calledB, warB.id) === 1 && same(retryB.callsToArms, calledB.callsToArms) && callCountB(laterB, warB.id) === 1
    && (laterB.wars.find((w) => w.id === warB.id)?.sideB ?? []).includes("Kaguland");
  const sour = prepared((raw) => {
    raw.relations = [rel("Kiwiland", "Cassowary Rebels", -80), rel("Kaguland", "Cassowary Rebels", -60), rel("Kiwiland", "Kaguland", 20), rel("Emutopia", "Cassowary Rebels", 60)];
    raw.agreements = [pact("qa-pact-sour", ["Cassowary Rebels", "Kaguland"])];
  });
  const staffS = planOperationalStaff(sour, { player: "Emutopia", gameDate: "2016-01-10", round: 3, elapsedDays: 30 });
  const warS = (staffS.world.wars ?? []).find((w) => w.sideA?.includes("Kiwiland") && w.sideB?.includes("Cassowary Rebels"));
  const resS = resolveOperationalTurn(staffS.world, { elapsedDays: 30, fromDate: "2016-01-10", toDate: "2016-02-09", date: "2016-02-09", round: 3, seed: "stage4-emu" });
  const brokeS = turnWarAndPeace({ world: resS.world, baseWorld: sour, days: 30, date: "2016-02-09", round: 3, players: ["Emutopia"] });
  const callS = (brokeS.callsToArms ?? []).find((c) => c.ally === "Kaguland" && c.defender === "Cassowary Rebels");
  const breakOk = Boolean(warS) && callS?.status === "refused" && !(brokeS.wars.find((w) => w.id === warS.id)?.sideB ?? []).includes("Kaguland")
    && brokeS.agreements.find((a) => a.id === "qa-pact-sour")?.status === "ended"
    && same(turnWarAndPeace({ world: resS.world, baseWorld: sour, days: 30, date: "2016-02-09", round: 3, players: ["Emutopia"] }).callsToArms, brokeS.callsToArms);
  report.staffWar = {
    verdict: { eligible: verdict.eligible, declare: verdict.declare, score: verdict.score, relation: verdict.relation, attackerStrength: verdict.attackerStrength, defenderStrength: verdict.defenderStrength, coalitionRisk: verdict.coalitionRisk },
    staffWars: (staffB.wars ?? []).map((entry) => [entry.aggressor, entry.target, entry.ok, entry.score]),
    join: { call: callB ? [callB.ally, callB.defender, callB.attackers, callB.status] : null, sideB: joinedB?.sideB ?? null },
    break: { call: callS ? [callS.ally, callS.defender, callS.status] : null, sideB: brokeS.wars.find((w) => w.id === warS?.id)?.sideB ?? null, pact: brokeS.agreements.find((a) => a.id === "qa-pact-sour")?.status ?? null },
  };
  add("Stage 4 AI war declaration + calls-to-arms (Emutopia): seeded low relations (Kiwiland-Cassowary Rebels -80) and a weaker target with Kaguland bound by pact (4.5 vs 2.4, risk 33.3, score 18) - the staff declares, its opening becomes OP_WAR_OPEN, Kaguland is called once and joins side B (honoured; no duplicate on retry or next turn); on sour terms (-60) Kaguland refuses and the pact ends",
    joinOk && breakOk, JSON.stringify(report.staffWar));

  // ---- 3. Engine-opened war from a player Capture at peace ----------------
  const pactWorld = prepared((raw) => {
    raw.agreements = [pact("qa-pact-kag-kiw", ["Kiwiland", "Kaguland"])];
    raw.relations = [rel("Kaguland", "Kiwiland", 60), rel("Kiwiland", "Emutopia", -40)];
  });
  const ordered = applyUnitCaptureOrder(pactWorld, { unitId: "emu-sunward-armoured", targetId: "key-auckland", player: "Emutopia", gameDate: "2016-01-05", round: 2, confirmWar: true });
  const warC = (ordered.world?.wars ?? []).find((w) => w.sideA?.includes("Emutopia") && w.sideB?.includes("Kiwiland"));
  const openingC = (ordered.world?.warOpenings ?? []).find((o) => o.warId === warC?.id);
  const baseWorldC = normalizeWorldState(clone(ordered.world));
  const resolvedC = resolveOperationalTurn(ordered.world, { elapsedDays: 0.25, fromDate: "2016-01-05", toDate: "2016-01-05", date: "2016-01-05", round: 2, seed: "stage4-emu-c" });
  const worldC = normalizeWorldState(clone(resolvedC.world));
  const calledC = turnWarAndPeace({ world: worldC, baseWorld: baseWorldC, days: 1, date: "2016-01-06", round: 2, players: ["Emutopia"] });
  const warCAfter = (calledC.wars ?? []).find((w) => w.id === warC?.id);
  const callC = (calledC.callsToArms ?? []).find((c) => c.ally === "Kaguland" && c.defender === "Kiwiland");
  const retryC = turnWarAndPeace({ world: worldC, baseWorld: baseWorldC, days: 1, date: "2016-01-06", round: 2, players: ["Emutopia"] });
  const laterC = turnWarAndPeace({ world: calledC, baseWorld: calledC, days: 1, date: "2016-01-07", round: 3, players: ["Emutopia"] });
  const captureCallsOk = ordered.ok === true && Boolean(warC) && /capture/i.test(warC.cause || "") && Boolean(openingC) && openingC.cause === "capture"
    && resolvedC.events.some((event) => event.code === "OP_WAR_OPEN") && (resolvedC.world.warOpenings ?? []).length === 0
    && callC?.status === "honoured" && (warCAfter?.sideB ?? []).includes("Kiwiland") && (warCAfter?.sideB ?? []).includes("Kaguland")
    && (calledC.callsToArms ?? []).length === 1 && same(retryC.callsToArms, calledC.callsToArms) && (laterC.callsToArms ?? []).length === 1
    && (laterC.wars.find((w) => w.id === warC.id)?.sideB ?? []).includes("Kaguland");
  report.captureCalls = {
    captureOrder: ordered.ok === true, war: warC ? [warC.sideA, warC.sideB, warC.cause] : null, opening: openingC ? [openingC.cause, openingC.target] : null,
    events: resolvedC.events.map((event) => event.code), call: callC ? [callC.ally, callC.defender, callC.attackers, callC.status] : null, sideB: warCAfter?.sideB ?? null,
  };
  add("Stage 4 engine-opened war calls (Emutopia): a player Capture order at peace (Emutopia takes Auckland; Kiwiland bound to Kaguland, on good terms) opens the war with cause capture and a queued opening; the resolver emits OP_WAR_OPEN, turnWarAndPeace calls Kaguland exactly once (honoured, joins side B) with no duplicate on retry or next turn",
    captureCallsOk, JSON.stringify(report.captureCalls));

  // ---- 4. Actions plan execution against the real modern economy -----------
  const planWorld = withEconomy(prepared());
  const buildPlan = makePlan({
    summary: "Build up the economy and open the front",
    command: "Build up the economy, raise a battalion at Canberra and open a front against Kiwiland",
    troopOrders: [{ unitId: "emu-canberra-capital-guards", kind: "move", toLng: 140, toLat: -34, targetLabel: "Mildura" }],
    raises: [{ kind: "raise", cityId: "key-canberra", echelon: "battalion", maneuverClass: "infantry", name: "Plan Guards" }],
    construction: [{ type: "orderConstruction", tokenType: "factory", region: "EMU-NSW", capacity: 1, ic: 2, label: "Plan Works" }],
    wars: [{ target: "Kiwiland", reason: "Open the front" }],
  });
  const planOpts = { player: "Emutopia", gameDate: "2016-01-05", round: 2 };
  const constructionOnly = makePlan({ construction: [{ type: "orderConstruction", tokenType: "factory", region: "EMU-NSW", capacity: 1, ic: 2 }] });
  const defaultOff = applyStrategicPlan(planWorld, constructionOnly, planOpts);
  const previewPlan = validateStrategicPlan(planWorld, buildPlan, { ...planOpts, permissions: { construction: true } });
  const described = describeStrategicPlan(buildPlan);
  const treasuryBefore = planWorld.economy.polities.Emutopia.treasury;
  const manpowerBeforePlan = planWorld.supply?.Emutopia?.manpowerPool;
  const applied = applyStrategicPlan(planWorld, buildPlan, { ...planOpts, permissions: { construction: true } });
  const pendingUnitP = (applied.world?.pendingUnitOrders ?? []).find((order) => order.unitId === "emu-canberra-capital-guards");
  const warP = (applied.world?.wars ?? []).find((w) => w.sideA?.includes("Emutopia") && w.sideB?.includes("Kiwiland"));
  const openingP = (applied.world?.warOpenings ?? []).find((o) => o.warId === warP?.id);
  const ledgerP = (applied.world?.economy?.modern?.pendingOrders ?? []).find((order) => order.type === "orderConstruction");
  const raisedP = (applied.world?.units ?? []).find((unit) => unit.name === "Plan Guards");
  const planOk = defaultOff.ok === false && defaultOff.world === planWorld && /Construction and industry orders are turned off/.test(defaultOff.refused?.[0]?.reason || "")
    && previewPlan.ok === true && previewPlan.ready === true && previewPlan.entries.length === 4
    && described.lines.includes("Will open war with: Kiwiland") && described.warTargets.includes("Kiwiland")
    && applied.ok === true && applied.refused.length === 0 && applied.applied.length === 4
    && pendingUnitP?.kind === "move" && pendingUnitP?.origin === "ai-command" && pendingUnitP?.toLng === 140
    && Boolean(warP) && warP.status === "active" && Boolean(openingP) && openingP.cause === "declare"
    && ledgerP?.origin === "ai-command" && ledgerP?.polity === "Emutopia" && ledgerP?.tokenType === "factory" && ledgerP?.region === "EMU-NSW" && ledgerP?.capacity === 1 && ledgerP?.ic === 2 && ledgerP?.label === "Plan Works"
    && Boolean(raisedP) && raisedP.ownerCode === "Emutopia" && raisedP.lng === 149.13 && raisedP.lat === -35.28
    && manpowerBeforePlan === 171000 && applied.world.supply?.Emutopia?.manpowerPool === 170000
    && planWorld.economy.polities.Emutopia.treasury === treasuryBefore && applied.world.economy.polities.Emutopia.treasury === treasuryBefore
    && (planWorld.pendingUnitOrders ?? []).length === 0 && (planWorld.economy.modern.pendingOrders ?? []).length === 0
    && Object.keys(applied.world.economy.modern.constructions ?? {}).length === 0;
  report.planExecution = {
    defaultOff: { ok: defaultOff.ok, worldUnchanged: defaultOff.world === planWorld, reason: defaultOff.refused?.[0]?.reason ?? "" },
    preview: { ok: previewPlan.ok, ready: previewPlan.ready, entries: previewPlan.entries.map((entry) => `${entry.domain}:${entry.ok}:${entry.label}`), lines: described.lines, warTargets: described.warTargets },
    applied: applied.applied?.map((entry) => entry.label) ?? [], refused: applied.refused ?? [],
    pendingOrders: (applied.world?.pendingUnitOrders ?? []).map((order) => [order.unitId, order.kind, order.origin]), ledgerPending: applied.world?.economy?.modern?.pendingOrders ?? [],
    wars: (applied.world?.wars ?? []).map((w) => [w.id, w.sideA, w.sideB, w.cause]), openings: (applied.world?.warOpenings ?? []).map((o) => [o.warId, o.cause, o.target]),
    manpower: { before: manpowerBeforePlan, after: applied.world.supply?.Emutopia?.manpowerPool }, treasury: { before: treasuryBefore, after: applied.world.economy.polities.Emutopia.treasury },
    raised: raisedP ? [raisedP.id, raisedP.ownerCode, raisedP.lng, raisedP.lat] : null,
  };
  add("Stage 4 Actions plan execution (Emutopia): construction is refused by default (toggle off, world returned unchanged); with the permission on a confirmed plan's preview (war warning 'Will open war with: Kiwiland') applies 4 entries: Move Canberra's guards (origin ai-command), raise 'Plan Guards' at Canberra (manpower 171,000 -> 170,000), build a factory in EMU-NSW queued in economy.modern.pendingOrders with origin ai-command, and declare war on Kiwiland (war + warOpenings cause declare); treasury is untouched until the next tick",
    planOk, JSON.stringify(report.planExecution));

  // ---- 5. Manual precedence + manual ledger orders win ---------------------
  const manualWorld = { ...planWorld, pendingUnitOrders: [{ id: "manual-move-1", unitId: "emu-canberra-capital-guards", kind: "move", toLng: 145, toLat: -37, targetLabel: "Manual Hills" }] };
  const movePlan = makePlan({ troopOrders: [{ unitId: "emu-canberra-capital-guards", kind: "move", toLng: 140, toLat: -34, targetLabel: "Mildura" }] });
  const manualRefused = applyStrategicPlan(manualWorld, movePlan, planOpts);
  const manualReplaced = applyStrategicPlan(manualWorld, movePlan, { ...planOpts, replaceManual: true });
  const manualPending = (manualReplaced.world?.pendingUnitOrders ?? []).filter((order) => order.unitId === "emu-canberra-capital-guards");
  const manualLedgerWorld = { ...planWorld, economy: { ...planWorld.economy, modern: { ...planWorld.economy.modern, pendingOrders: [{ type: "orderConstruction", polity: "Emutopia", tokenType: "factory", region: "EMU-NSW", capacity: 1, ic: 2, id: "manual-build", tokenId: "site-manual" }] } } };
  const conflict = applyStrategicPlan(manualLedgerWorld, makePlan({ construction: [{ type: "orderConstruction", tokenType: "factory", region: "EMU-NSW", capacity: 1, ic: 2, id: "manual-build", tokenId: "site-plan" }] }), { ...planOpts, permissions: { construction: true } });
  const added = applyStrategicPlan(manualLedgerWorld, makePlan({ construction: [{ type: "orderConstruction", tokenType: "factory", region: "EMU-NSW", capacity: 1, ic: 2, id: "plan-ok", tokenId: "site-plan-ok", label: "Plan Works" }] }), { ...planOpts, permissions: { construction: true } });
  const forbiddenResults = [{ type: "cancelConstruction", tokenId: "x" }, { type: "cancelLine", id: "line-1" }, { type: "setConstructionAllocation", tokenId: "x" }]
    .map((command) => applyStrategicPlan(planWorld, makePlan({ construction: [command] }), { ...planOpts, permissions: { construction: true } }));
  const pendingOf = (world) => world.economy?.modern?.pendingOrders ?? [];
  const manualOk = manualRefused.ok === false && manualRefused.world === manualWorld && /manual order takes precedence/.test(manualRefused.refused?.[0]?.reason || "")
    && manualReplaced.ok === true && manualPending.length === 1 && manualPending[0].toLng === 140 && manualPending[0].origin === "ai-command"
    && conflict.ok === false && conflict.world === manualLedgerWorld && /already exists/.test(conflict.refused?.[0]?.reason || "") && pendingOf(conflict.world).map((order) => order.id).join(",") === "manual-build"
    && added.ok === true && pendingOf(added.world).map((order) => `${order.id}:${order.origin ?? "manual"}`).join(",") === "manual-build:manual,plan-ok:ai-command"
    && forbiddenResults.every((result) => result.ok === false && result.world === planWorld && /may not cancel or reallocate/.test(result.refused?.[0]?.reason || ""));
  report.manualPrecedence = {
    refused: { ok: manualRefused.ok, reason: manualRefused.refused?.[0]?.reason ?? "" },
    replaced: manualPending.map((order) => [order.unitId, order.toLng, order.toLat, order.origin]),
    ledgerConflict: conflict.refused?.[0]?.reason ?? "", manualLedger: pendingOf(conflict.world).map((order) => [order.id, order.origin ?? "manual"]),
    appended: pendingOf(added.world).map((order) => [order.id, order.tokenId, order.origin ?? "manual"]),
    forbidden: forbiddenResults.map((result) => [result.ok, result.refused?.[0]?.reason ?? ""]),
  };
  add("Stage 4 manual precedence (Emutopia): a manual pending order beats a plan order unless replaceManual is on (then origin ai-command replaces it); manual queued Construction orders win - a plan reusing a manual id is refused ('already exists') while a unique order is appended AFTER the manual one with origin ai-command; cancelConstruction/cancelLine/setConstructionAllocation are refused with 'may not cancel or reallocate' and nothing changes",
    manualOk, JSON.stringify(report.manualPrecedence));

  // ---- 6. Story spawn restriction -------------------------------------------
  const storyWorld = prepared();
  const storyOps = [
    { op: "move", unitId: "kiw-auckland-rifles", toLng: 170, toLat: -40, targetLabel: "South" },
    { op: "attack", unitId: "kiw-wellington-city-rifles", targetUnitId: "emu-1st-cassowary-guards" },
    { op: "capture", unitId: "kiw-wellington-city-rifles", targetId: "key-darwin" },
    { op: "spawn", unit: { name: "2nd Auckland Rifles", type: "infantry", ownerCode: "Kiwiland", strength: 100, lng: 174.9, lat: -37.1 } },
    { op: "strength", unitId: "kiw-auckland-rifles", strength: 35 },
    { op: "remove", unitId: "kiw-wellington-city-rifles" },
    { op: "move", unitId: "emu-coral-sea-fleet", toLng: 160, toLat: -30, targetLabel: "Coral Sea" },
  ];
  const split = splitStoryUnitOps(storyOps, storyWorld);
  const gmSplit = splitStoryUnitOps(storyOps, storyWorld, { allowSpawn: true });
  const spawnOk = split.requests.length === 3
    && same(split.requests.map((request) => [request.kind, request.unitId, request.owner, request.targetId || request.targetUnitId || ""]), [
      ["move", "kiw-auckland-rifles", "Kiwiland", ""],
      ["attack", "kiw-wellington-city-rifles", "Kiwiland", "emu-1st-cassowary-guards"],
      ["capture", "kiw-wellington-city-rifles", "Kiwiland", "key-darwin"],
    ])
    && split.apply.length === 1 && split.apply[0] === storyOps[6]
    && split.dropped.length === 3 && same(split.dropped.map((entry) => entry.op.op), ["spawn", "strength", "remove"])
    && same(sanitizeOperationalStoryOps(storyOps, storyWorld), [storyOps[6]])
    && gmOperationalStoryOps(storyOps).length === storyOps.length
    && gmSplit.apply.length === 2 && same(gmSplit.apply.map((op) => op.op), ["spawn", "move"]) && gmSplit.requests.length === 3 && same(gmSplit.dropped.map((entry) => entry.op.op), ["strength", "remove"]);
  report.spawnRestriction = {
    requests: split.requests.map((request) => [request.kind, request.unitId, request.owner, request.targetId || request.targetUnitId || ""]),
    apply: split.apply.map((op) => `${op.op}:${op.unitId || op.unit?.name || ""}`),
    dropped: split.dropped.map((entry) => [entry.op.op, entry.op.unitId || entry.op.unit?.name || "", entry.reason.slice(0, 90)]),
    allowSpawnApply: gmSplit.apply.map((op) => op.op), allowSpawnDropped: gmSplit.dropped.map((entry) => entry.op.op),
  };
  add("Stage 4 spawn restriction (Emutopia): in an operational world splitStoryUnitOps converts land move/attack/capture to next-skip requests for the bridge, drops land spawn/strength/remove with reasons, keeps the non-land naval move for direct application; only allowSpawn: true (GM/scenario path) keeps the land spawn; sanitizeOperationalStoryOps returns only the non-land op and gmOperationalStoryOps keeps all",
    spawnOk, JSON.stringify(report.spawnRestriction));

  // ---- 7. Save round-trip ---------------------------------------------------
  const savedWorld = withEconomy(prepared());
  const executedSaved = applyStrategicPlan(savedWorld, buildPlan, { ...planOpts, permissions: { construction: true } });
  const withModel = applyUnitMoveOrder(executedSaved.world, { unitId: "kag-driftwood-volunteers", toLng: 168, toLat: -24, targetLabel: "North", player: "Kaguland", gameDate: "2016-01-05", round: 2, origin: "model" });
  const withStaff = applyUnitMoveOrder(withModel.world, { unitId: "kiw-auckland-rifles", toLng: 170, toLat: -40, targetLabel: "South", player: "Kiwiland", gameDate: "2016-01-05", round: 2, origin: "staff" });
  const withCommand = withPlayerCommand(withStaff.world, { directive: "Hold the coast and build up the economy", delegation: { troops: true, replaceManual: true, raising: true, war: true } }, { date: "2016-01-06", round: 4 });
  const roundTripped = normalizeWorldState(JSON.parse(JSON.stringify(withCommand)));
  const ordersByUnit = new Map((roundTripped.pendingUnitOrders ?? []).map((order) => [order.unitId, order]));
  const ledgerAfter = roundTripped.economy?.modern?.pendingOrders ?? [];
  const savedWar = (roundTripped.wars ?? []).find((w) => w.sideA?.includes("Emutopia") && w.sideB?.includes("Kiwiland"));
  const savedOpening = (roundTripped.warOpenings ?? []).find((o) => o.warId === savedWar?.id);
  const roundTripOk = withModel.ok === true && withStaff.ok === true
    && ordersByUnit.get("emu-canberra-capital-guards")?.origin === "ai-command"
    && ordersByUnit.get("kag-driftwood-volunteers")?.origin === "model"
    && ordersByUnit.get("kiw-auckland-rifles")?.origin === "staff"
    && roundTripped.playerCommand?.directive === "Hold the coast and build up the economy"
    && same(roundTripped.playerCommand?.delegation, { troops: true, replaceManual: true, raising: true, war: true, construction: false })
    && roundTripped.playerCommand?.updatedAt === "2016-01-06" && roundTripped.playerCommand?.updatedRound === 4
    && ledgerAfter.length === 1 && ledgerAfter[0].type === "orderConstruction" && ledgerAfter[0].origin === "ai-command" && ledgerAfter[0].tokenType === "factory" && ledgerAfter[0].region === "EMU-NSW" && ledgerAfter[0].label === "Plan Works"
    && Boolean(savedWar) && savedWar.status === "active" && Boolean(savedOpening) && savedOpening.cause === "declare"
    && same(normalizePendingUnitOrders(roundTripped.pendingUnitOrders).map((order) => [order.unitId, order.origin ?? "manual"]).sort(), [["emu-canberra-capital-guards", "ai-command"], ["kag-driftwood-volunteers", "model"], ["kiw-auckland-rifles", "staff"]])
    && normalizePlayerCommand(undefined).directive === "" && normalizePlayerCommand(undefined).delegation.troops === false;
  report.saveRoundTrip = {
    playerCommand: roundTripped.playerCommand,
    pendingOrders: (roundTripped.pendingUnitOrders ?? []).map((order) => [order.unitId, order.kind, order.origin ?? "manual"]),
    ledgerPending: ledgerAfter.map((order) => [order.type, order.region, order.label, order.origin]),
    wars: (roundTripped.wars ?? []).map((w) => [w.id, w.sideA, w.sideB]), openings: (roundTripped.warOpenings ?? []).map((o) => [o.warId, o.cause]),
  };
  add("Stage 4 save round-trip (Emutopia): JSON + normalizeWorldState keeps world.playerCommand (directive, delegation, stamps), AI-origin pending unit orders (ai-command/model/staff), the AI-command ledger order, the war and its warOpenings; normalizePendingUnitOrders keeps AI origins and an older save without playerCommand reads as defaults",
    roundTripOk, JSON.stringify(report.saveRoundTrip));

  return { checks, report };
};

// ---------------------------------------------------------------------------
// Optional headless Chrome probe: opens the isolated app, checks the scenario
// library card, enters the new game, checks the real-geography map + drawers.
// Temporary profile; never touches the user's Chrome profile.
// ---------------------------------------------------------------------------
const runUiProbe = async ({ scenarioId, gameId, bundle, servedFacts }) => {
  const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
  if (!fs.existsSync(CHROME)) return { ok: false, skipped: true, reason: "Chrome not installed at the expected path", consoleErrors: [] };
  fs.mkdirSync(UI_SHOTS_DIR, { recursive: true });
  for (const entry of fs.readdirSync(UI_SHOTS_DIR)) {
    if (entry.endsWith(".png")) fs.rmSync(path.join(UI_SHOTS_DIR, entry), { force: true });
  }
  const net = await import("node:net");
  const os = await import("node:os");
  const freePort = () => new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
  });
  const devtoolsPort = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "oh-emutopia-ui-"));
  const child = spawn(CHROME, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${devtoolsPort}`, `--user-data-dir=${profile}`, "--window-size=1440,1000", `${BASE}/?mapFillProbe=1`,
  ], { stdio: "ignore" });
  let ws;
  const report = { ok: false, consoleErrors: [], steps: [], screenshots: [] };
  try {
    let targets = [];
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        targets = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/list`)).json();
        if (targets.some((target) => target.type === "page")) break;
      } catch { /* not ready */ }
      await sleep(200);
    }
    const page = targets.find((target) => target.type === "page");
    if (!page) throw new Error("no headless page");
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let nextId = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        const { resolve, reject } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) reject(new Error(JSON.stringify(message.error))); else resolve(message.result);
        return;
      }
      if (message.method === "Runtime.exceptionThrown") {
        report.consoleErrors.push((message.params?.exceptionDetails?.exception?.description || message.params?.exceptionDetails?.text || "").slice(0, 300));
      }
      if (message.method === "Runtime.consoleAPICalled" && message.params?.type === "error") {
        report.consoleErrors.push((message.params.args || []).map((arg) => arg.value || arg.description || "").join(" ").slice(0, 300));
      }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
      const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    const waitFor = async (expression, timeoutMs = 20000, label = expression) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        try { if (await evaluate(expression)) return true; } catch { /* page changing */ }
        await sleep(300);
      }
      throw new Error(`timed out waiting for ${label}`);
    };
    // Click away blocking overlays that are not part of the evidence: the
    // startup release/update notice ("Skip"/"Continue") and the first-run AI
    // provider prompt ("Not now"). Never touches the Ledger/Construction/
    // Industry drawers (they are not modal dialogs), so panels stay open.
    const dismissBlockingOverlays = async () => {
      let clicked = 0;
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const result = await evaluate(`(() => {
          const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
          const visible = (el) => Boolean(el && el.getClientRects().length && el.getBoundingClientRect().width > 0);
          const skip = document.querySelector("button.ohr-skip");
          if (skip && visible(skip)) { skip.click(); return "release-skip"; }
          const dialogs = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].filter(visible)
            .filter((dialog) => !dialog.closest("[data-oh-ledger],[data-oh-construction],[data-oh-industry]"));
          for (const dialog of dialogs) {
            const buttons = [...dialog.querySelectorAll("button")].filter(visible);
            for (const label of ["Skip", "Continue", "Not now", "Close notice"]) {
              const b = buttons.find((x) => norm(x.textContent) === label || x.getAttribute("aria-label") === label);
              if (b) { b.click(); return label; }
            }
          }
          return "";
        })()`);
        if (!result) break;
        clicked += 1;
        await sleep(700);
      }
      return clicked;
    };
    const screenshot = async (name) => {
      const dismissed = await dismissBlockingOverlays();
      if (dismissed) report.noticesDismissed = (report.noticesDismissed ?? 0) + dismissed;
      await sleep(600);
      const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      const file = path.join(UI_SHOTS_DIR, name);
      fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
      report.screenshots.push(file);
      return file;
    };
    await send("Page.enable");
    await send("Runtime.enable");
    await waitFor("document.body.innerText.includes('Games') && document.body.innerText.includes('Settings')", 30000, "menu");
    await evaluate(`(() => {
      localStorage.setItem("oh-first-setup", "1");
      localStorage.setItem("oh:analytics-consent", JSON.stringify({ choice: "no", at: new Date().toISOString() }));
      localStorage.setItem("oh-update-note-seen", "2026-12-war-economy");
      localStorage.setItem("ai_gemini_default_chain_v3", "1");
      location.reload();
    })()`);
    await sleep(1800);
    report.noticesDismissed = 0;
    // The startup release notice can appear several seconds after reload;
    // wait briefly for it (or any modal notice) and close it before going on.
    try {
      await waitFor("Boolean(document.querySelector('button.ohr-skip, .ohr-root, [role=\"dialog\"][aria-modal=\"true\"]'))", 9000, "startup notice");
    } catch { /* no notice on this build */ }
    report.noticesDismissed += await dismissBlockingOverlays();
    await sleep(500);
    // The Scenarios tab should list the imported scenario.
    await waitFor("document.body.innerText.includes('Scenarios')", 30000, "scenarios tab");
    const tabClicked = await evaluate(`(() => {
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const visible = (el) => Boolean(el && el.getClientRects().length && el.getBoundingClientRect().width > 0);
      const b = [...document.querySelectorAll("button")].find((x) => visible(x) && norm(x.textContent) === "Scenarios");
      if (b) { b.click(); return true; }
      return false;
    })()`);
    await sleep(1600);
    report.noticesDismissed += await dismissBlockingOverlays();
    report.library = await evaluate(`(() => {
      const text = document.body.innerText;
      return {
        tabClicked: ${JSON.stringify(tabClicked)},
        hasScenarioCard: /Emutopia vs Kiwiland/.test(text),
        hasSubtitle: /Kaguland/.test(text),
        excerpt: (text.match(/Emutopia vs Kiwiland[\\s\\S]{0,220}/) || [""])[0],
        overlay: (() => {
          const el = document.elementFromPoint(712, 450);
          const chain = [];
          let cur = el;
          for (let i = 0; i < 10 && cur; i += 1) { chain.push(cur.tagName + "." + String(cur.className || "").slice(0, 70)); cur = cur.parentElement; }
          return {
            chain,
            ohrRoot: Boolean(document.querySelector(".ohr-root")),
            ohrSkip: Boolean(document.querySelector("button.ohr-skip")),
            dialogs: [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].map((d) => ({ label: d.getAttribute("aria-label"), cls: String(d.className || "").slice(0, 60) })),
            skipButtons: [...document.querySelectorAll("button")].filter((b) => /skip/i.test(b.textContent || "")).map((b) => ({ text: b.textContent.trim().slice(0, 20), cls: String(b.className || "").slice(0, 50) })),
            textHead: text.slice(0, 140),
          };
        })(),
      };
    })()`);
    await screenshot("library-emutopia.png");
    // Enter the game shelf (Games tab), open the active game.
    await evaluate(`(() => {
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const visible = (el) => Boolean(el && el.getClientRects().length && el.getBoundingClientRect().width > 0);
      const b = [...document.querySelectorAll("button")].find((x) => visible(x) && norm(x.textContent) === "Games");
      if (b) b.click();
    })()`);
    await sleep(1500);
    await waitFor("document.body.innerText.includes('Emutopia vs Kiwiland Session')", 30000, "game card");
    await sleep(600);
    const door = await evaluate(`(() => { const b = document.querySelector('button[aria-label="Open"]'); if (b) { b.click(); return true; } return false; })()`);
    if (door) await sleep(2300);
    const entered = await evaluate(`(() => {
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const visible = (el) => Boolean(el && el.getClientRects().length && el.getBoundingClientRect().width > 0);
      const b = [...document.querySelectorAll("button")].find((x) => visible(x) && ["Current", "Play"].includes(norm(x.textContent)));
      if (!b) return false;
      b.click();
      return true;
    })()`);
    if (!entered) throw new Error("no Current/Play button");
    await waitFor("document.body.innerText.includes('Exit Game')", 30000, "game screen");
    await sleep(1600);
    // Dismiss notices and the first-run AI setup prompt: no provider is
    // configured, so the ledger runs engine-only.
    let quiet = 0;
    for (let attempt = 0; attempt < 30 && quiet < 4; attempt += 1) {
      const clicked = await dismissBlockingOverlays();
      report.noticesDismissed += clicked;
      if (clicked) { quiet = 0; await sleep(600); } else { quiet += 1; await sleep(500); }
    }
    await waitFor("Boolean(window.__OH_MAP__)", 25000, "map handle");
    await waitFor("!document.body.innerText.includes('DRAWING BORDERS') && !document.body.innerText.includes('SETTLING THE MAP') && !document.body.innerText.includes('Loading tiles')", 120000, "map loaded");
    await sleep(2400);
    report.noticesDismissed += await dismissBlockingOverlays();
    await sleep(600);
    report.map = await evaluate(`(() => {
      const text = document.body.innerText;
      const map = window.__OH_MAP__ || null;
      const style = map && typeof map.getStyle === "function" ? map.getStyle() : null;
      const layers = style?.layers ? style.layers.map((layer) => layer.id) : [];
      const sources = style?.sources ? Object.keys(style.sources) : [];
      const center = map && typeof map.getCenter === "function" ? map.getCenter() : null;
      const bounds = map && typeof map.getBounds === "function" ? map.getBounds() : null;
      let regionIds = [];
      let regionNames = [];
      try {
        const feats = map && typeof map.querySourceFeatures === "function" ? map.querySourceFeatures("custom-regions-source") : [];
        regionIds = [...new Set(feats.map((f) => f?.properties?.id).filter(Boolean))].sort();
        regionNames = [...new Set(feats.map((f) => f?.properties?.name).filter(Boolean))].sort();
      } catch { /* source may not have rendered features yet */ }
      return {
        hasBodyCountry: /Emutopia/.test(text),
        bodyExcerpt: text.slice(0, 240),
        hasMapHandle: Boolean(map),
        center: center ? { lng: center.lng, lat: center.lat } : null,
        zoom: map && typeof map.getZoom === "function" ? map.getZoom() : null,
        bounds: bounds ? { west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() } : null,
        sources,
        customRegionLayers: layers.filter((id) => /^custom-regions/.test(id)),
        markerLayers: layers.filter((id) => /marker|structure|economy|site/i.test(id)).slice(0, 20),
        allLayers: layers,
        markersInDom: document.querySelectorAll("[data-marker-id], .oh-marker, [class*='marker']").length,
        regionIds,
        regionNames,
        title: document.title,
      };
    })()`);
    await screenshot("map-custom-regions.png");
    const jumpTo = async (center, zoom, name) => {
      await evaluate(`(() => { const map = window.__OH_MAP__; if (map) map.jumpTo({ center: ${JSON.stringify(center)}, zoom: ${zoom}, bearing: 0, pitch: 0 }); })()`);
      await sleep(2400);
      await screenshot(name);
    };
    // Real geography views: whole region, Australia, North-East Australia
    // (Cassowary Rebels), Canberra/Sydney, the Northern Territory (Camp
    // Cassowary), New Zealand and Kaguland.
    await jumpTo([145, -30], 3.05, "map-world-view.png");
    await jumpTo([133.8, -27.8], 4.0, "map-australia.png");
    await jumpTo([146.0, -17.9], 5.0, "map-north-east-australia.png");
    await jumpTo([149.9, -34.6], 6.5, "map-emutopia-capital.png");
    await jumpTo([132.6, -13.6], 6.2, "map-northern-territory.png");
    await jumpTo([173.0, -41.3], 4.95, "map-new-zealand.png");
    await jumpTo([166.5, -21.4], 7.0, "map-kaguland.png");
    await jumpTo([145, -30], 3.05, "map-world-view-2.png");

    // ---- real engine-only time skip through the UI --------------------------
    report.engineOnlySkip = { attempted: false };
    const skipClicked = await evaluate(`(() => {
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const visible = (el) => Boolean(el && el.getClientRects().length && el.getBoundingClientRect().width > 0);
      const b = [...document.querySelectorAll("button")].find((x) => visible(x) && /^\\d{1,2}\\/\\d{1,2}\\/\\d{4}1 month$/.test(norm(x.textContent)));
      if (!b) return false;
      b.click();
      return true;
    })()`);
    report.engineOnlySkip.attempted = Boolean(skipClicked);
    if (skipClicked) {
      const startedAt = Date.now();
      let runtimeWorld = null;
      let runtimeGame = null;
      while (Date.now() - startedAt < 90000) {
        const worldResponse = await api("GET", "/api/runtime/json/world");
        const gameResponse = await api("GET", "/api/runtime/json/game");
        if (worldResponse.json?.economy && gameResponse.json?.gameDate && gameResponse.json.gameDate !== "2016-01-01") {
          runtimeWorld = worldResponse.json;
          runtimeGame = gameResponse.json;
          break;
        }
        await sleep(1000);
      }
      const elapsedMs = Date.now() - startedAt;
      let uiBody = "";
      try { uiBody = await evaluate("document.body.innerText.slice(0, 700)"); } catch { /* page may be busy */ }
      report.engineOnlySkip = {
        attempted: true,
        completed: Boolean(runtimeWorld?.economy),
        elapsedMs,
        gameDate: runtimeGame?.gameDate ?? "",
        startDate: runtimeGame?.startDate ?? "",
        round: runtimeGame?.round ?? null,
        runtimeEconomyPresent: Boolean(runtimeWorld?.economy),
        ticks: runtimeWorld?.economy?.ticks ?? 0,
        lastTickDate: runtimeWorld?.economy?.lastTickDate ?? "",
        worldRules: runtimeWorld?.worldRules ?? null,
        economyDefinitionId: runtimeWorld?.economyDefinition?.id ?? "",
        emutopia: runtimeWorld?.economy?.modern?.polities?.Emutopia ? {
          officeWorkers: runtimeWorld.economy.modern.polities.Emutopia.officeWorkers,
          gdpMonthly: runtimeWorld.economy.modern.polities.Emutopia.gdpMonthly,
          taxRevenue: runtimeWorld.economy.modern.polities.Emutopia.taxRevenue,
          payroll: runtimeWorld.economy.modern.polities.Emutopia.payroll,
          populationAfter: runtimeWorld.economy.modern.polities.Emutopia.welfare?.populationAfter,
          bottlenecks: runtimeWorld.economy.polities?.Emutopia?.bottlenecks?.length ?? null,
          fuelStock: runtimeWorld.economy.polities?.Emutopia?.stocks?.fuel ?? null,
        } : null,
        uiDateShowsJan31: /1\/31\/2016|2016-01-31|Jan 31, 2016/.test(uiBody),
        bodyExcerpt: uiBody.slice(0, 320),
      };
      await sleep(1500);
      await screenshot("after-engine-only-skip.png");
    }

    // Open the Ledger drawer and read the modern economy figures after the skip.
    const ledgerButton = await evaluate(`(() => { const b = document.querySelector('button[aria-label="Ledger"]'); if (b && b.getClientRects().length && b.getBoundingClientRect().width > 0) { b.click(); return true; } return false; })()`);
    let ledger = { buttonFound: Boolean(ledgerButton) };
    if (ledgerButton) {
      try {
        await waitFor("Boolean(document.querySelector('[data-oh-ledger]'))", 15000, "ledger panel");
        await sleep(900);
        ledger = await evaluate(`(() => {
          const panel = document.querySelector('[data-oh-ledger]');
          const text = panel ? panel.innerText : "";
          return {
            buttonFound: true,
            panelFound: Boolean(panel),
            view: panel?.dataset?.ledgerView || "",
            hasEmutopia: /Emutopia/.test(text),
            hasKiwiland: /Kiwiland/.test(text),
            hasKaguland: /Kaguland/.test(text),
            hasCassowaryRebels: /Cassowary Rebels/.test(text),
            hasGdp: /GDP/i.test(text),
            hasWorkforce: /Workforce/i.test(text),
            hasWelfare: /Welfare/i.test(text),
            hasBottlenecks: /Bottleneck/i.test(text),
            hasUnemployed: /unemployed/i.test(text),
            hasOilGas: /Oil\\s*\\/\\s*Gas/i.test(text),
            ranAtLeastOneTick: !/Not yet run/i.test(text),
            ticksOne: /Ticks\\s*1\\b/.test(text),
            lastTickShowsJan31: /2016-01-31|1\\/31\\/2016|Jan 31/.test(text),
            hasGdpFigure: /174[,.]?541|174\\.5B|174,541,359,292/.test(text),
            hasTreasury: /Treasury/i.test(text),
            excerpt: text.slice(0, 900),
          };
        })()`);
        await screenshot("ledger-emutopia.png");
      } catch (error) {
        ledger = { ...ledger, error: String(error?.message || error) };
      }
    }
    report.ledger = ledger;
    // Close Ledger; open Construction drawer to check buildable options.
    await evaluate(`(() => { const b = document.querySelector('button[aria-label="Ledger"]'); if (b) b.click(); })()`);
    await sleep(800);
    const constructionButton = await evaluate(`(() => { const b = document.querySelector('button[aria-label="Construction"]'); if (b && b.getClientRects().length && b.getBoundingClientRect().width > 0) { b.click(); return true; } return false; })()`);
    let construction = { buttonFound: Boolean(constructionButton) };
    if (constructionButton) {
      await sleep(1500);
      construction = await evaluate(`(() => {
        const panel = document.querySelector('[data-oh-construction]');
        const text = panel ? panel.innerText : "";
        return {
          buttonFound: true,
          panelFound: Boolean(panel),
          hasFactoryOption: /Factory|factory/.test(text),
          hasOnshoreRig: /Onshore Oil Rig/i.test(text),
          hasOffshoreRig: /Offshore Oil Rig/i.test(text),
          hasDemolish: /Demolish/i.test(text),
          hasExpand: /Expand|expand/.test(text),
          hasRetool: /Retool|retool/.test(text),
          hasOrderControls: /IC\\/day|Construction/i.test(text),
          excerpt: text.slice(0, 900),
        };
      })()`);
      await screenshot("construction-emutopia.png");
    }
    report.construction = construction;
    const industryButton = await evaluate(`(() => { const b = document.querySelector('button[aria-label="Industry"]'); return Boolean(b && b.getClientRects().length && b.getBoundingClientRect().width > 0); })()`);
    report.industry = { buttonPresent: Boolean(industryButton) };
    if (industryButton) {
      await evaluate(`(() => { const b = document.querySelector('button[aria-label="Industry"]'); if (b) b.click(); })()`);
      await sleep(1500);
      report.industry = await evaluate(`(() => {
        const panel = document.querySelector('[data-oh-industry]');
        const text = panel ? panel.innerText : "";
        return {
          buttonPresent: true,
          panelFound: Boolean(panel),
          hasTaxRate: /tax rate/i.test(text),
          hasFactoryPool: /IC\\/day|factory pool/i.test(text),
          hasStartLine: /Start a production line|New line|production line/i.test(text),
          excerpt: text.slice(0, 800),
        };
      })()`);
      await screenshot("industry-emutopia.png");
    }
    report.ok = true;
  } finally {
    try { ws?.close(); } catch { /* ignore */ }
    try { child.kill(); } catch { /* ignore */ }
    await sleep(600);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  return report;
};

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
const built = await buildScenario();
let written = null;
if (!VERIFY_ONLY) {
  written = await writeBuild(built);
  console.log(`[build] bundle ${BUNDLE_PATH} (${fs.statSync(BUNDLE_PATH).size} bytes)`);
  console.log(`[build] map ${built.facts.fingerprint}: ${built.facts.stats.regionCount} land regions (${built.facts.stats.coastalLandCount} coastal, ${built.facts.stats.landAdjacencyPairs} land borders), ${built.definition.tokens.instances.length} economy sites, ${built.seed.world.markers.length} markers, ${built.citiesFC.features.length} cities, ${built.seed.world.units.length} units`);
  console.log(`[build] source files in ${path.join(OUT_DIR, "source")}`);
}
if (BUILD_ONLY && !VERIFY_ONLY) {
  process.exit(0);
}
const verification = await verifyIsolated(built, { runUi: RUN_UI });
if (!written) {
  verification.bundle.bytes = fs.statSync(BUNDLE_PATH).size;
}
fs.writeFileSync(VERIFICATION_PATH, `${JSON.stringify(verification, null, 2)}\n`, "utf8");
console.log(`[verify] ${verification.passed ? "PASS" : "FAIL"} — ${verification.checks.filter((check) => check.pass).length}/${verification.checks.length} checks`);
for (const check of verification.checks) {
  console.log(`${check.pass ? "  ok  " : "  FAIL"} ${check.name}${check.pass ? "" : ` :: ${check.detail ?? ""}`}`);
}
if (verification.ui) {
  console.log(`[ui] ok=${verification.ui.ok} consoleErrors=${verification.ui.consoleErrors?.length ?? 0}`);
  if (verification.ui.error) console.log(`[ui] error: ${verification.ui.error}`);
}
console.log(`[verify] report ${VERIFICATION_PATH}`);
if (!verification.passed) process.exitCode = 1;
