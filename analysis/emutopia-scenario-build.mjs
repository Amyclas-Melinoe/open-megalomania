#!/usr/bin/env node
// Emutopia vs Kiwiland — compact fictional modern-economy scenario.
//
// Builds, from code, a self-contained Open Historia scenario bundle
// (schema open-historia-scenario-bundle/2) for the modern industrial economy,
// then verifies it in an isolated data directory (analysis/emutopia-data,
// own server on :3022). Never touches the live save, port 3000 or port 3021.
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
const DATA_DIR = path.join(WORKSPACE, "analysis", "emutopia-data");
const UI_SHOTS_DIR = path.join(OUT_DIR, "ui");
const PORT = 3022;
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
const round2 = (value) => Math.round(Number(value) * 100) / 100;
const nearly = (actual, expected, tolerance = 0.01) => Math.abs(Number(actual) - Number(expected)) <= tolerance;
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
    "Five years. Two rivals. One contested archipelago. Emutopia fields a $2,099B economy and a $167B military against Kiwiland's $312B economy and $31B military, while a Cassowary insurgency simmers at home. Run your factories, set your tax rate, build and expand sites, and see who can out-produce the other over Kaguland.",
  accentColor: "#3f9e8c",
  features: { economy: { mode: "constrained", plan: "engine-only" } },
  countryNameOverrides: {},
  playerCountry: "Emutopia",
});
const FEATURES = { economy: { mode: "constrained", plan: "engine-only" } };
const WORLD_RULES = { schemaVersion: 1, economy: { mode: "constrained", plan: "engine-only" } };

// ---------------------------------------------------------------------------
// Polities (flat colours, no Earth names)
// ---------------------------------------------------------------------------
const POLITIES = Object.freeze({
  Emutopia: {
    code: "EMU",
    name: "Emutopia",
    color: [86, 156, 110],
    hex: "#569c6e",
    note: "The larger island continent. 27,801,023 Emus, a $2,099B economy and a $167B military; a Cassowary insurgency simmers in the Ember Highlands.",
    aliases: ["Emutopia", "Emu Republic"],
  },
  Kiwiland: {
    code: "KIW",
    name: "Kiwiland",
    color: [72, 124, 190],
    hex: "#487cbe",
    note: "The smaller island group. 5,358,100 Kiwis, a $312B economy and a $31B military; five years into an arms race over Kaguland.",
    aliases: ["Kiwiland", "Kiwiland Commonwealth"],
  },
  Kaguland: {
    code: "KAG",
    name: "Kaguland",
    color: [214, 132, 70],
    hex: "#d68446",
    note: "The contested archipelago between the two rivals: three islands, a small open economy and a strategic anchorage both neighbours covet.",
    aliases: ["Kaguland", "Kaguland Islands"],
  },
});
const POLITY_ORDER = ["Emutopia", "Kiwiland", "Kaguland"];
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
// Custom map: 14 fictional land regions, built from shared lattice vertices so
// every border between neighbours is vertex-exact. All regions are coastal
// (single-region outer edges), like the stock Modern Day map where every
// region is "land" and coasts are derived from geometry.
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

// Each nodes[col][row] is [lon, lat]; row 0 is south. A region is one cell
// (col..col+1, row..row+1). Shared borders run along the same lattice edges.
const EMU_NODES = [
  [[10, 8], [8, 18], [11, 29]],
  [[19, 9], [20, 19], [18, 30]],
  [[31, 8], [33, 20], [32, 29]],
  [[45, 10], [47, 19], [46, 31]],
];
const KIW_NORTH_NODES = [
  [[62, 4], [63, 11], [61, 17]],
  [[72, 5], [73, 12], [74, 18]],
  [[84, 4], [85, 10], [83, 17]],
];
const KIW_SOUTH_NODES = [
  [[64, -9], [63, -2], [65, 1]],
  [[76, -10], [75, -3], [77, 0]],
  [[87, -9], [88, -2], [86, 1]],
];
const KAG_NODES = [
  [[95, -8], [96, -1], [94, 5]],
  [[103, -9], [104, 0], [102, 6]],
  [[113, -8], [112, -1], [111, 4]],
];

const REGION_DEFS = [
  { id: "EMU-01", name: "Cassowary Coast", owner: "Emutopia", nodes: EMU_NODES, cell: [0, 1] },
  { id: "EMU-02", name: "Coral Vale", owner: "Emutopia", nodes: EMU_NODES, cell: [1, 1] },
  { id: "EMU-03", name: "Verdant Bay", owner: "Emutopia", nodes: EMU_NODES, cell: [2, 1] },
  { id: "EMU-04", name: "Ember Highlands", owner: "Emutopia", nodes: EMU_NODES, cell: [0, 0] },
  { id: "EMU-05", name: "Sunward Plains", owner: "Emutopia", nodes: EMU_NODES, cell: [1, 0] },
  { id: "EMU-06", name: "Tidewater Reach", owner: "Emutopia", nodes: EMU_NODES, cell: [2, 0] },
  { id: "KIW-01", name: "Kauri Sound", owner: "Kiwiland", nodes: KIW_NORTH_NODES, cell: [0, 1] },
  { id: "KIW-02", name: "Fernmark", owner: "Kiwiland", nodes: KIW_NORTH_NODES, cell: [1, 1] },
  { id: "KIW-03", name: "Harbour Fern", owner: "Kiwiland", nodes: KIW_NORTH_NODES, cell: [0, 0] },
  { id: "KIW-04", name: "Mount Kettle", owner: "Kiwiland", nodes: KIW_SOUTH_NODES, cell: [0, 0] },
  { id: "KIW-05", name: "Willowmere", owner: "Kiwiland", nodes: KIW_SOUTH_NODES, cell: [1, 0] },
  { id: "KAG-01", name: "Driftwood Landing", owner: "Kaguland", nodes: KAG_NODES, cell: [0, 1] },
  { id: "KAG-02", name: "Mango Cay", owner: "Kaguland", nodes: KAG_NODES, cell: [1, 1] },
  { id: "KAG-03", name: "Reefwatch", owner: "Kaguland", nodes: KAG_NODES, cell: [0, 0] },
];
const REGION_BY_ID = Object.fromEntries(REGION_DEFS.map((region) => [region.id, region]));

const nodeKey = (point) => `${point[0]},${point[1]}`;

// The interior points of the shared border from `a` to `b` (both are lattice
// vertices). Canonical ordering + a deterministic bow from the endpoints makes
// both neighbouring cells compute the exact same points, so shared borders are
// vertex-exact. `reverse` puts them in the a->b direction.
const edgeInterior = (a, b) => {
  const aKey = nodeKey(a);
  const bKey = nodeKey(b);
  const reversed = aKey > bKey;
  const from = reversed ? b : a;
  const to = reversed ? a : b;
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const length = Math.hypot(dx, dy);
  const nx = -dy / length;
  const ny = dx / length;
  const seed = Math.sin(from[0] * 12.9898 + from[1] * 78.233 + to[0] * 37.719 + to[1] * 11.135) * 43758.5453;
  const frac = seed - Math.floor(seed);
  const bow = (frac * 2 - 1) * 0.62;
  const points = [0.2, 0.4, 0.6, 0.8].map((t) => {
    const offset = Math.sin(Math.PI * t) * bow;
    return [round6(from[0] + dx * t + nx * offset), round6(from[1] + dy * t + ny * offset)];
  });
  return reversed ? points.reverse() : points;
};

const cellRing = (nodes, col, row) => {
  const corners = [[col, row], [col + 1, row], [col + 1, row + 1], [col, row + 1]]
    .map(([c, r]) => [round6(nodes[c][r][0]), round6(nodes[c][r][1])]);
  const ring = [];
  for (let index = 0; index < corners.length; index += 1) {
    const a = corners[index];
    const b = corners[(index + 1) % corners.length];
    ring.push(a);
    for (const point of edgeInterior(a, b)) ring.push(point);
  }
  ring.push([ring[0][0], ring[0][1]]);
  return ring;
};

const buildRegionsFC = () => ({
  type: "FeatureCollection",
  features: REGION_DEFS.map((region) => ({
    type: "Feature",
    geometry: { type: "Polygon", coordinates: [cellRing(region.nodes, region.cell[0], region.cell[1])] },
    properties: { id: region.id, name: region.name, owner: region.owner, gid0: "", typeId: "coastal" },
  })),
});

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
const pointInRegion = (regionsFC, regionId, lng, lat) => {
  const feature = regionsFC.features.find((entry) => entry.properties.id === regionId);
  const rings = feature?.geometry?.coordinates ?? [];
  if (!rings.length || !pointInRing(lng, lat, rings[0])) return false;
  for (let index = 1; index < rings.length; index += 1) {
    if (pointInRing(lng, lat, rings[index])) return false;
  }
  return true;
};
const placeInRegion = (regionsFC, regionId, centroid, offset) => {
  for (const scale of [1, 0.85, 0.7, 0.55, 0.4, 0.25, 0]) {
    const lng = round6(centroid.lng + offset[0] * scale);
    const lat = round6(centroid.lat + offset[1] * scale);
    if (pointInRegion(regionsFC, regionId, lng, lat)) return [lng, lat];
  }
  throw new Error(`could not place a point inside region ${regionId}`);
};

// Distinct coordinates per site inside its region, then separate slots for
// landmarks and cities so none of them covers an economy-site marker.
const SITE_OFFSETS = [
  [-2.0, -1.2], [-0.6, -1.2], [0.8, -1.2],
  [-2.0, 0.1], [-0.6, 0.1], [0.8, 0.1],
];
const LANDMARK_OFFSETS = [[2.3, -1.5], [2.3, -0.3], [2.3, 0.9], [0.9, 1.7]];
const CITY_OFFSETS = [[-1.6, 1.5], [0.2, 1.6], [-2.6, 1.2]];

// ---------------------------------------------------------------------------
// Economy: polities + sites (per §5 of analysis/playable-modern-followups.md)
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
  oilfield: "Oil / Gas Field",
};

const SITE_DEFS = [
  // ---- Emutopia (27 sites) -------------------------------------------------
  // EMU-01 Cassowary Coast — capital region
  { id: "emu-office-cassowary", type: "office", region: "EMU-01", capacity: 170, owner: "Emutopia", label: "Cassowary Capital District" },
  { id: "emu-welfare-cassowary", type: "welfare", region: "EMU-01", capacity: 34, owner: "Emutopia", label: "Cassowary Coast Welfare" },
  { id: "emu-power-cassowary", type: "power", region: "EMU-01", capacity: 4, owner: "Emutopia", label: "Cassowary Sound Power" },
  { id: "emu-factory-cassowary", type: "factory", region: "EMU-01", capacity: 10, owner: "Emutopia", label: "Cassowary Shipyard & Works" },
  { id: "emu-oil-cassowary", type: "oilfield", region: "EMU-01", capacity: 1, reserve: 300000, label: "Cassowary Shelf Gas" },
  // EMU-02 Coral Vale
  { id: "emu-office-coral", type: "office", region: "EMU-02", capacity: 110, owner: "Emutopia", label: "Coral Vale Office District" },
  { id: "emu-welfare-coral", type: "welfare", region: "EMU-02", capacity: 22, owner: "Emutopia", label: "Coral Vale Welfare" },
  { id: "emu-power-coral", type: "power", region: "EMU-02", capacity: 2, owner: "Emutopia", label: "Coral Vale Power" },
  { id: "emu-metal-coral", type: "metal_mine", region: "EMU-02", capacity: 2, reserve: 600000, label: "Coral Vale Iron Mine" },
  { id: "emu-factory-coral", type: "factory", region: "EMU-02", capacity: 6, owner: "Emutopia", label: "Coral Vale Works" },
  // EMU-03 Verdant Bay
  { id: "emu-office-verdant", type: "office", region: "EMU-03", capacity: 90, owner: "Emutopia", label: "Verdant Bay Office District" },
  { id: "emu-welfare-verdant", type: "welfare", region: "EMU-03", capacity: 18, owner: "Emutopia", label: "Verdant Bay Welfare" },
  { id: "emu-power-verdant", type: "power", region: "EMU-03", capacity: 2, owner: "Emutopia", label: "Verdant Bay Power" },
  { id: "emu-factory-verdant", type: "factory", region: "EMU-03", capacity: 6, owner: "Emutopia", label: "Verdant Bay Munitions" },
  { id: "emu-oil-verdant", type: "oilfield", region: "EMU-03", capacity: 1, reserve: 300000, label: "Verdant Bay Gas" },
  // EMU-04 Ember Highlands
  { id: "emu-office-ember", type: "office", region: "EMU-04", capacity: 80, owner: "Emutopia", label: "Ember Highlands Office District" },
  { id: "emu-welfare-ember", type: "welfare", region: "EMU-04", capacity: 16, owner: "Emutopia", label: "Ember Highlands Welfare" },
  { id: "emu-power-ember", type: "power", region: "EMU-04", capacity: 2, owner: "Emutopia", label: "Ember Highlands Power" },
  { id: "emu-metal-ember", type: "metal_mine", region: "EMU-04", capacity: 2, reserve: 600000, label: "Ember Highlands Mine" },
  { id: "emu-rare-ember", type: "rare_mine", region: "EMU-04", capacity: 1, reserve: 60000, label: "Ember Rare-earth Mine" },
  // EMU-05 Sunward Plains
  { id: "emu-office-sunward", type: "office", region: "EMU-05", capacity: 70, owner: "Emutopia", label: "Sunward Plains Office District" },
  { id: "emu-welfare-sunward", type: "welfare", region: "EMU-05", capacity: 12, owner: "Emutopia", label: "Sunward Plains Welfare" },
  { id: "emu-power-sunward", type: "power", region: "EMU-05", capacity: 1, owner: "Emutopia", label: "Sunward Plains Peaker" },
  { id: "emu-metal-sunward", type: "metal_mine", region: "EMU-05", capacity: 1, reserve: 300000, label: "Sunward Plains Mine" },
  { id: "emu-oil-sunward", type: "oilfield", region: "EMU-05", capacity: 1, reserve: 300000, label: "Sunward Plains Oil" },
  // EMU-06 Tidewater Reach
  { id: "emu-office-tidewater", type: "office", region: "EMU-06", capacity: 50, owner: "Emutopia", label: "Tidewater Office District" },
  { id: "emu-welfare-tidewater", type: "welfare", region: "EMU-06", capacity: 10, owner: "Emutopia", label: "Tidewater Welfare" },

  // ---- Kiwiland (17 sites) -------------------------------------------------
  // KIW-01 Kauri Sound — capital region
  { id: "kiw-office-kauri", type: "office", region: "KIW-01", capacity: 40, owner: "Kiwiland", label: "Kauri Sound Office District" },
  { id: "kiw-welfare-kauri", type: "welfare", region: "KIW-01", capacity: 8, owner: "Kiwiland", label: "Kauri Sound Welfare" },
  { id: "kiw-power-kauri", type: "power", region: "KIW-01", capacity: 2, owner: "Kiwiland", label: "Kauri Sound Power" },
  { id: "kiw-factory-kauri", type: "factory", region: "KIW-01", capacity: 4, owner: "Kiwiland", label: "Kauri Sound Dockyard" },
  // KIW-02 Fernmark
  { id: "kiw-office-fern", type: "office", region: "KIW-02", capacity: 28, owner: "Kiwiland", label: "Fernmark Office District" },
  { id: "kiw-welfare-fern", type: "welfare", region: "KIW-02", capacity: 6, owner: "Kiwiland", label: "Fernmark Welfare" },
  { id: "kiw-metal-fern", type: "metal_mine", region: "KIW-02", capacity: 1, reserve: 300000, label: "Fernmark Iron Mine" },
  // KIW-03 Harbour Fern
  { id: "kiw-office-harbour", type: "office", region: "KIW-03", capacity: 20, owner: "Kiwiland", label: "Harbour Fern Office District" },
  { id: "kiw-welfare-harbour", type: "welfare", region: "KIW-03", capacity: 4, owner: "Kiwiland", label: "Harbour Fern Welfare" },
  { id: "kiw-power-harbour", type: "power", region: "KIW-03", capacity: 1, owner: "Kiwiland", label: "Harbour Fern Power" },
  { id: "kiw-factory-harbour", type: "factory", region: "KIW-03", capacity: 2, owner: "Kiwiland", label: "Harbour Fern Works" },
  // KIW-04 Mount Kettle
  { id: "kiw-office-kettle", type: "office", region: "KIW-04", capacity: 14, owner: "Kiwiland", label: "Mount Kettle Office District" },
  { id: "kiw-welfare-kettle", type: "welfare", region: "KIW-04", capacity: 2, owner: "Kiwiland", label: "Mount Kettle Welfare" },
  { id: "kiw-rare-kettle", type: "rare_mine", region: "KIW-04", capacity: 1, reserve: 30000, label: "Mount Kettle Rare-materials Mine" },
  // KIW-05 Willowmere
  { id: "kiw-office-willow", type: "office", region: "KIW-05", capacity: 10, owner: "Kiwiland", label: "Willowmere Office District" },
  { id: "kiw-welfare-willow", type: "welfare", region: "KIW-05", capacity: 2, owner: "Kiwiland", label: "Willowmere Welfare" },
  { id: "kiw-oil-willow", type: "oilfield", region: "KIW-05", capacity: 1, reserve: 300000, label: "Willowmere Gas Field" },

  // ---- Kaguland (8 sites) --------------------------------------------------
  // KAG-01 Driftwood Landing — capital island
  { id: "kag-office-driftwood", type: "office", region: "KAG-01", capacity: 1, owner: "Kaguland", label: "Driftwood Landing Office" },
  { id: "kag-welfare-driftwood", type: "welfare", region: "KAG-01", capacity: 1, owner: "Kaguland", label: "Driftwood Landing Welfare" },
  { id: "kag-power-driftwood", type: "power", region: "KAG-01", capacity: 1, owner: "Kaguland", label: "Driftwood Landing Power" },
  { id: "kag-factory-driftwood", type: "factory", region: "KAG-01", capacity: 1, owner: "Kaguland", label: "Driftwood Landing Works" },
  // KAG-02 Mango Cay
  { id: "kag-office-mango", type: "office", region: "KAG-02", capacity: 1, owner: "Kaguland", label: "Mango Cay Office" },
  { id: "kag-welfare-mango", type: "welfare", region: "KAG-02", capacity: 1, owner: "Kaguland", label: "Mango Cay Welfare" },
  // KAG-03 Reefwatch
  { id: "kag-welfare-reefwatch", type: "welfare", region: "KAG-03", capacity: 1, owner: "Kaguland", label: "Reefwatch Welfare" },
  { id: "kag-oil-reefwatch", type: "oilfield", region: "KAG-03", capacity: 0.5, reserve: 15000, label: "Reefwatch Oil Seep" },
];

// Authored cities (cities.geojson). Capitals are tagged capital and drawn with a star.
const CITY_DEFS = [
  { id: "cassowary-city", name: "Cassowary City", region: "EMU-01", population: 6800000, tier: 3, capital: true },
  { id: "coral-vale", name: "Coral Vale", region: "EMU-02", population: 2400000, tier: 3 },
  { id: "verdant-bay", name: "Verdant Bay", region: "EMU-03", population: 1900000, tier: 3 },
  { id: "ember-falls", name: "Ember Falls", region: "EMU-04", population: 1200000, tier: 3 },
  { id: "sunward", name: "Sunward", region: "EMU-05", population: 1500000, tier: 3 },
  { id: "tidewater", name: "Tidewater", region: "EMU-06", population: 900000, tier: 2 },
  { id: "kauri-haven", name: "Kauri Haven", region: "KIW-01", population: 1600000, tier: 3, capital: true },
  { id: "fernmark", name: "Fernmark", region: "KIW-02", population: 420000, tier: 2 },
  { id: "harbour-fern", name: "Harbour Fern", region: "KIW-03", population: 380000, tier: 2 },
  { id: "kettle-downs", name: "Kettle Downs", region: "KIW-04", population: 160000, tier: 2 },
  { id: "willowmere", name: "Willowmere", region: "KIW-05", population: 120000, tier: 2 },
  { id: "driftwood-landing", name: "Driftwood Landing", region: "KAG-01", population: 180000, tier: 2, capital: true },
  { id: "mango-cay", name: "Mango Cay", region: "KAG-02", population: 65000, tier: 1 },
  { id: "reefwatch", name: "Reefwatch", region: "KAG-03", population: 40000, tier: 1 },
];

// Authored landmarks / features (world.markers without economySite), including
// ports (MapFacts hasPort), military sites, an airfield and the two named
// flavour locations from the ruleset: Camp Cassowary and the Kiwiland High Commission.
const LANDMARK_DEFS = [
  { id: "camp-cassowary", name: "Camp Cassowary", kind: "military base", region: "EMU-01", note: "Home base of the Cassowary Guards; the insurgency took its name from this camp." },
  { id: "kiwiland-high-commission", name: "Kiwiland High Commission", kind: "embassy", region: "EMU-01", note: "Kiwiland's diplomatic mission in the Emutopian capital." },
  { id: "coral-vale-shipyard", name: "Coral Vale Shipyard", kind: "shipyard", region: "EMU-02", note: "Emutopia's naval yard on the Coral Vale sound." },
  { id: "port-ember", name: "Port Ember", kind: "port", region: "EMU-04", note: "Ember Highlands' deepwater port." },
  { id: "cassowary-free-front-camp", name: "Cassowary Free Front Camp", kind: "landmark", region: "EMU-04", note: "Highland redoubt of the Cassowary insurgency." },
  { id: "cassowary-airfield", name: "Cassowary Airfield", kind: "airfield", region: "EMU-05", note: "Main operating base of the Emutopian Air Force." },
  { id: "port-sunward", name: "Port Sunward", kind: "port", region: "EMU-05", note: "Sunward Plains' grain and ore port." },
  { id: "kiwiland-defence-hq", name: "Kiwiland Defence HQ", kind: "military hq", region: "KIW-01", note: "Kiwiland's joint command in Kauri Haven." },
  { id: "kauri-haven-port", name: "Kauri Haven Port", kind: "port", region: "KIW-01", note: "Kiwiland's principal port and naval anchorage." },
  { id: "fernmark-airfield", name: "Fernmark Airfield", kind: "airfield", region: "KIW-02", note: "Kiwiland's northern fighter strip." },
  { id: "mount-kettle-radar", name: "Mount Kettle Radar", kind: "landmark", region: "KIW-04", note: "Early-warning radar over the southern approaches." },
  { id: "driftwood-landing-port", name: "Driftwood Landing Port", kind: "port", region: "KAG-01", note: "Kaguland's main anchorage, watched by both rivals." },
  { id: "mango-cay-jetty", name: "Mango Cay Jetty", kind: "port", region: "KAG-02", note: "A wooden jetty that unloads most of Mango Cay's fuel." },
  { id: "reefwatch-lookout", name: "Reefwatch Lookout", kind: "landmark", region: "KAG-03", note: "A cliff-top lookout over the contested reef passage." },
];

// A few named starting formations from the ruleset (flavour; they do not touch
// the ledger). Real UNIT_TYPES: infantry, armor, air, naval, artillery, garrison.
const UNIT_DEFS = [
  { id: "emu-1st-cassowary-guards", name: "1st Cassowary Guards", type: "infantry", owner: "Emutopia", at: "Cassowary City", composition: "3 light infantry battalions", note: "Capital garrison; keeps an eye on the Cassowary insurgency." },
  { id: "emu-sunward-armoured", name: "Sunward Armoured Group", type: "armor", owner: "Emutopia", at: "Sunward", composition: "2 MBT battalions", note: "Emutopia's mobile reserve on the Sunward Plains." },
  { id: "emu-port-ember-garrison", name: "Port Ember Garrison", type: "garrison", owner: "Emutopia", at: "Ember Falls", composition: "1 light infantry battalion, 12,000 shells", note: "Watches the Ember Highlands coast and the Free Front camps." },
  { id: "kiw-kauri-rifles", name: "Kauri Sound Rifles", type: "infantry", owner: "Kiwiland", at: "Kauri Haven", composition: "2 light infantry battalions", note: "Kiwiland's capital division." },
  { id: "kiw-fernmark-watch", name: "Fernmark Border Watch", type: "garrison", owner: "Kiwiland", at: "Fernmark", composition: "1 light infantry battalion, 4,000 shells", note: "Northern approaches watch." },
  { id: "kiw-kettle-air-wing", name: "Kettle Air Wing", type: "air", owner: "Kiwiland", at: "Kettle Downs", composition: "Air defence squadron", note: "Covers the southern island and the Kaguland passage." },
  { id: "kag-driftwood-volunteers", name: "Driftwood Volunteers", type: "infantry", owner: "Kaguland", at: "Driftwood Landing", composition: "1 light infantry battalion", note: "Kaguland's small home force." },
  { id: "kag-mango-home-guard", name: "Mango Cay Home Guard", type: "garrison", owner: "Kaguland", at: "Mango Cay", composition: "500 artillery shells", note: "A token garrison on the cay." },
];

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

  const regionsFC = buildRegionsFC();
  // Preliminary facts (geometry + region types) give centroids and adjacency
  // before any marker exists; the fingerprint ignores markers, so it is stable.
  const preFacts = buildMapFacts({ regions: regionsFC, world: { regionTypes: REGION_TYPES } });

  // Place every feature. Counters are per region so two sites on the same
  // region get distinct, non-overlapping coordinates.
  const counters = { site: new Map(), landmark: new Map(), city: new Map() };
  const nextOffset = (kind, regionId, offsets) => {
    const map = counters[kind];
    const index = map.get(regionId) || 0;
    map.set(regionId, index + 1);
    return offsets[index % offsets.length];
  };
  const centroidOf = (regionId) => {
    const centroid = preFacts.regions[regionId]?.centroid;
    if (!centroid) throw new Error(`region ${regionId} has no centroid`);
    return centroid;
  };
  const ownerOf = (regionId) => REGION_BY_ID[regionId].owner;

  const features = [];
  const siteCoords = {};
  for (const site of SITE_DEFS) {
    const owner = ownerOf(site.region);
    const index = counters.site.get(site.region) || 0;
    counters.site.set(site.region, index + 1);
    if (index >= SITE_OFFSETS.length) throw new Error(`too many sites on ${site.region}`);
    const coord = placeInRegion(regionsFC, site.region, centroidOf(site.region), SITE_OFFSETS[index]);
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
      kind: site.type === "office" ? "office district"
        : site.type === "welfare" ? "welfare site"
          : site.type === "factory" ? "factory"
            : site.type === "power" ? "power plant"
              : site.type === "metal_mine" || site.type === "rare_mine" ? "mine"
                : site.type === "oilfield" ? "oil field" : "landmark",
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
  const landmarkCoords = {};
  for (const landmark of LANDMARK_DEFS) {
    const owner = ownerOf(landmark.region);
    const coord = placeInRegion(regionsFC, landmark.region, centroidOf(landmark.region), nextOffset("landmark", landmark.region, LANDMARK_OFFSETS));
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
  const cityCoords = {};
  for (const city of CITY_DEFS) {
    const owner = ownerOf(city.region);
    const coord = placeInRegion(regionsFC, city.region, centroidOf(city.region), nextOffset("city", city.region, CITY_OFFSETS));
    cityCoords[city.name] = coord;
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
  for (const unit of UNIT_DEFS) {
    if (!cityCoords[unit.at]) throw new Error(`unit ${unit.id}: no city named ${unit.at}`);
  }
  const units = UNIT_DEFS.map((unit) => {
    const [lng, lat] = cityCoords[unit.at];
    return {
      id: unit.id,
      name: unit.name,
      type: unit.type,
      ownerCode: unit.owner,
      strength: 100,
      lng: round6(lng + 0.18),
      lat: round6(lat - 0.12),
      composition: unit.composition,
      note: unit.note,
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
        "Fictional 2016 setting. Five-year arms race between Emutopia and Kiwiland over Kaguland, with a Cassowary insurgency in the Ember Highlands. The modern industrial ledger runs constrained with the engine-only plan: no AI provider is needed to skip time.",
      startingTimelineText:
        "January 2016. Emutopia and Kiwiland enter the fifth year of their arms race over the Kaguland islands. Emutopia's factories stand idle and its treasury is full; Kiwiland's smaller works wait for orders; Kaguland watches from Driftwood Landing.",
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

  // Normalize the definition buildGameSeed merged from the feature bindings and
  // confirm it is exactly the scenario definition (all 52 sites, same order).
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
  const countryRegions = Object.fromEntries(POLITY_ORDER.map((name) => [name, regionIds.filter((id) => facts.regions[id].owner === name)]));
  const ports = seed.world.markers.filter((marker) => marker.kind === "port");
  const portRegions = [...new Set(ports.map((marker) => marker.regionId))].sort();
  for (const name of POLITY_ORDER) {
    if (!countryRegions[name].length) throw new Error(`polity ${name} owns no regions`);
    for (const id of countryRegions[name]) {
      if (facts.regions[id].isWater) throw new Error(`${id} is water`);
      if (!facts.regions[id].coastal) throw new Error(`${id} is not coastal`);
    }
    if (!portRegions.some((id) => countryRegions[name].includes(id))) throw new Error(`${name} has no port region`);
  }
  for (const id of regionIds) {
    if (!REGION_DEFS.some((region) => region.id === id)) throw new Error(`unexpected region ${id}`);
    if (facts.regions[id].neighbours.some((other) => facts.regions[other].owner !== facts.regions[id].owner)) {
      throw new Error(`cross-country land adjacency involving ${id}`);
    }
  }
  for (const marker of seed.world.markers) {
    if (!marker.regionId) throw new Error(`marker ${marker.id} has no regionId`);
    if (!pointInRegion(seed.regions, marker.regionId, marker.lng, marker.lat)) {
      throw new Error(`marker ${marker.id} (${marker.lng},${marker.lat}) is outside ${marker.regionId}`);
    }
    if (marker.economySite) {
      const token = mergedDefinition.tokens.instances.find((entry) => entry.id === marker.economySite.tokenId);
      if (!token) throw new Error(`marker ${marker.id} points at unknown token ${marker.economySite.tokenId}`);
      if (token.region !== marker.regionId) throw new Error(`marker ${marker.id} region disagrees with token region`);
    }
  }
  const markersByToken = new Map(seed.world.markers.filter((m) => m.economySite).map((m) => [m.economySite.tokenId, m]));
  for (const instance of mergedDefinition.tokens.instances) {
    const marker = markersByToken.get(instance.id);
    if (!marker) throw new Error(`no marker for token ${instance.id}`);
    if (marker.economySite.type !== instance.type || marker.economySite.capacity !== instance.capacity) {
      throw new Error(`marker binding mismatch for ${instance.id}`);
    }
    if ((marker.economySite.reserve ?? null) !== (instance.reserve ?? null)) throw new Error(`reserve mismatch for ${instance.id}`);
  }
  for (const id of portRegions) {
    if (!facts.regions[id].hasPort) throw new Error(`port region ${id} not detected as hasPort`);
  }
  for (const city of CITY_DEFS) {
    if (!pointInRegion(seed.regions, city.region, cityCoords[city.name][0], cityCoords[city.name][1])) {
      throw new Error(`city ${city.name} outside ${city.region}`);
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
    scenarioFile, gameFile, citiesFC, colors, doc, siteCoords, landmarkCoords, cityCoords,
    countryRegions, portRegions,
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
// Verification (isolated data dir + server :3022)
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

const verifyIsolated = async (built, { runUi = false } = {}) => {
  const { buildMapFacts } = await load("src/engine/map/mapFacts.js");
  const { advanceWorldLedger } = await load("src/engine/economy/integrate.js");
  const { projectLedger } = await load("src/engine/economy/summary.js");

  const bundleBytes = fs.statSync(BUNDLE_PATH).size;
  const bundle = VERIFY_ONLY ? JSON.parse(fs.readFileSync(BUNDLE_PATH, "utf8")) : built.bundle;
  const regionsForVerify = bundle.assets.regionsGeojson.data;
  const buildFacts = buildMapFacts({ regions: regionsForVerify, world: bundle.data.world });
  const definition = bundle.data.world.economyDefinition;

  const verification = {
    schema: "open-megalomania-emutopia-kiwiland-verification/1",
    generatedAt: new Date().toISOString(),
    scenario: {
      id: SCENARIO.id,
      name: SCENARIO.name,
      subtitle: SCENARIO.subtitle,
      description: SCENARIO.description,
      accentColor: SCENARIO.accentColor,
      features: bundle.scenario.features,
      worldRules: bundle.data.world.worldRules,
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
    map: {
      regions: buildFacts.stats.regionCount,
      landRegions: buildFacts.stats.landCount,
      coastalLandRegions: buildFacts.stats.coastalLandCount,
      landAdjacencyPairs: buildFacts.stats.landAdjacencyPairs,
      fingerprint: buildFacts.fingerprint,
      projection: buildFacts.projection,
      regionIds: buildFacts.regionIds,
      countries: Object.fromEntries(POLITY_ORDER.map((name) => [name, {
        regions: buildFacts.regionIds.filter((id) => buildFacts.regions[id].owner === name),
        regionNames: buildFacts.regionIds.filter((id) => buildFacts.regions[id].owner === name).map((id) => buildFacts.regions[id].name),
        coastal: buildFacts.regionIds.filter((id) => buildFacts.regions[id].owner === name && buildFacts.regions[id].coastal).length,
        portRegions: buildFacts.regionIds.filter((id) => buildFacts.regions[id].owner === name && buildFacts.regions[id].hasPort),
      }])),
      adjacency: Object.fromEntries(buildFacts.regionIds.map((id) => [id, buildFacts.regions[id].neighbours])),
      noCrossCountryLandBorders: buildFacts.regionIds.every((id) => buildFacts.regions[id].neighbours.every((other) => buildFacts.regions[other].owner === buildFacts.regions[id].owner)),
      allRegionsCoastal: buildFacts.regionIds.every((id) => buildFacts.regions[id].coastal),
    },
    definition: {
      id: definition.id,
      label: definition.label,
      mapFingerprint: definition.mapFingerprint,
      fingerprintMatches: definition.mapFingerprint === buildFacts.fingerprint,
      tokenTypes: definition.tokens.types.map((type) => type.id),
      tokenInstances: definition.tokens.instances.length,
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
        const rows = definition.tokens.instances.filter((site) => (site.owner || buildFacts.regions[site.region].owner) === name);
        return [name, {
          total: rows.length,
          byType: rows.reduce((acc, row) => { acc[row.type] = (acc[row.type] ?? 0) + row.capacity; return acc; }, {}),
          sites: rows.map((row) => ({ id: row.id, type: row.type, region: row.region, capacity: row.capacity, ...(row.reserve === undefined ? {} : { reserve: row.reserve }), owner: row.owner || buildFacts.regions[row.region].owner, ownerMode: row.owner ? "explicit" : "follows land" })),
        }];
      })),
      powerBalance: Object.fromEntries(POLITY_ORDER.map((name) => {
        const rows = definition.tokens.instances.filter((site) => runtimeOwner(site, buildFacts) === name);
        const capacity = (type) => rows.filter((row) => row.type === type).reduce((sum, row) => sum + row.capacity, 0);
        const powerCapacity = capacity("power");
        const demand = capacity("office") * 10 + capacity("welfare") * 30 + capacity("factory") * 25
          + capacity("metal_mine") * 50 + capacity("rare_mine") * 60 + capacity("oilfield") * 30;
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
        }];
      })),
    },
    markers: {
      total: bundle.data.world.markers.length,
      economySites: bundle.data.world.markers.filter((marker) => marker.economySite).length,
      landmarks: bundle.data.world.markers.filter((marker) => !marker.economySite).length,
      ports: bundle.data.world.markers.filter((marker) => marker.kind === "port").length,
      cities: bundle.assets.citiesGeojson.data.features.length,
      sample: bundle.data.world.markers.slice(0, 3).map((marker) => ({ id: marker.id, name: marker.name, kind: marker.kind, regionId: marker.regionId, ownerCode: marker.ownerCode, lng: marker.lng, lat: marker.lat })),
      allSitesBound: definition.tokens.instances.every((site) => {
        const marker = bundle.data.world.markers.find((entry) => entry.economySite?.tokenId === site.id);
        return Boolean(marker && marker.regionId === site.region && marker.economySite.type === site.type && marker.economySite.capacity === site.capacity);
      }),
      noMarkerIdDuplicates: new Set(bundle.data.world.markers.map((marker) => marker.id)).size === bundle.data.world.markers.length,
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

    // ---- optional headless UI probe -------------------------------------------
    if (runUi) {
      try {
        verification.ui = await runUiProbe({ scenarioId, gameId, bundle, servedFacts });
      } catch (error) {
        verification.ui = { ok: false, error: String(error?.message || error), consoleErrors: [] };
      }
      const ui = verification.ui;
      const uiCore = Boolean(ui?.ok
        && ui.library?.hasScenarioCard
        && ui.map?.customRegionLayers?.length > 0
        && ui.map?.sources?.includes("custom-regions-source")
        && ui.engineOnlySkip?.completed
        && ui.engineOnlySkip?.ticks === 1
        && ui.engineOnlySkip?.gameDate === "2016-01-31"
        && (ui.consoleErrors?.length ?? 0) === 0);
      verification.checks.push({
        name: "headless UI: Scenarios lists the scenario, game opens, custom-regions map renders, real engine-only 1-month skip completes (2016-01-31, ticks=1, zero console errors)",
        pass: uiCore,
        detail: JSON.stringify({
          ok: ui?.ok,
          scenarioCard: ui?.library?.hasScenarioCard,
          mapHandle: ui?.map?.hasMapHandle,
          customRegionLayers: ui?.map?.customRegionLayers,
          skip: ui?.engineOnlySkip ? { attempted: ui.engineOnlySkip.attempted, completed: ui.engineOnlySkip.completed, gameDate: ui.engineOnlySkip.gameDate, ticks: ui.engineOnlySkip.ticks } : null,
          consoleErrors: ui?.consoleErrors?.length ?? 0,
        }),
      });
      verification.checks.push({
        name: "headless UI: Ledger shows the tick-1 ledger after the skip (Ticks 1, last tick 2016-01-31, GDP figure, no bottlenecks)",
        pass: Boolean(ui?.ledger?.ranAtLeastOneTick && ui?.ledger?.ticksOne && ui?.ledger?.lastTickShowsJan31 && ui?.ledger?.hasGdpFigure && /No bottlenecks are recorded/.test(ui?.ledger?.excerpt ?? "")),
        detail: JSON.stringify({ ranAtLeastOneTick: ui?.ledger?.ranAtLeastOneTick, ticksOne: ui?.ledger?.ticksOne, lastTickShowsJan31: ui?.ledger?.lastTickShowsJan31, hasGdpFigure: ui?.ledger?.hasGdpFigure }),
      });
      verification.passed = verification.checks.every((check) => check.pass);
    }
    verification.limitations = [
      "The modern factory pool starts idle by design: no production lines or construction projects are pre-seeded, so the first tick uses 0 of 22 IC/day (Emutopia), 0 of 6 (Kiwiland) and 0 of 1 (Kaguland). Full-load electricity is checked statically against the installed sites (Emutopia 11,000 MWh vs 10,010 MWh demand; Kiwiland 3,000 vs 2,070; Kaguland 1,000 vs 150).",
      "Kaguland is deliberately a minor economy: 2 office capacity houses 100,000 people, so its first tick employs 100,000 of 1,200,000 people, generates $33.33M monthly GDP, covers 750,000 people with welfare (62.5%) and does not grow until more offices are built. No bottleneck is recorded because its welfare sites run at full capacity.",
      "The custom landmasses sit on the built-in unlabelled ocean-relief basemap (world.basemap = 'ocean', world.background = null): no Earth labels or stock cities are shown (customRegions and customCities are both true), but Earth's coastlines remain visible under the fictional regions. Set a plain or vector background if a pure fictional sea is wanted.",
      "UI evidence was captured against the dist/ build present at verification time. The Industry drawer and the Construction expand/retool section were still being built in source by other agents and were not in that build; the scenario carries everything those controls need (90-item equipment catalog, 52 owned sites, factory capacity, construction recipes). Re-run `node analysis/emutopia-scenario-build.mjs --ui` after the final UI build to refresh the UI evidence.",
      "The isolated verification starts from a fresh data dir copied from server/data minus ai-secrets.json, logs, agent and games; it never touches the live save or ports 3000/3021. The offline first-tick check and the headless UI skip are independent: the offline check runs on a copy of the game world, while the UI skip commits to the isolated game (games/emutopia-session) through the real runtime APIs.",
    ];
  } finally {
    if (!KEEP_SERVER) await stopServer(server);
    else verification.isolated.serverKeptRunningOnPort = PORT;
  }
  verification.isolated.serverStopped = !KEEP_SERVER;
  return verification;
};

const runtimeOwner = (site, facts) => site.owner || facts.regions[site.region]?.owner || "";

// Exact first-tick expectations, derived from the preset rules. Every figure
// below is checked against the actual tick output; any drift fails verification.
const runChecks = (verification, buildFacts, definition) => {
  const checks = [];
  const add = (name, pass, detail = "") => checks.push({ name, pass: Boolean(pass), ...(detail ? { detail: String(detail) } : {}) });
  const map = verification.map;
  const def = verification.definition;
  const tick = verification.tick;
  const runtime = verification.isolated.runtime;
  add("map has 14 land regions (6 Emutopia, 5 Kiwiland, 3 Kaguland)", map.regions === 14 && map.landRegions === 14
    && map.countries.Emutopia?.regions.length === 6
    && map.countries.Kiwiland?.regions.length === 5
    && map.countries.Kaguland?.regions.length === 3
    && Object.keys(map.countries).length === 3,
  JSON.stringify({ regions: map.regions, byCountry: Object.fromEntries(POLITY_ORDER.map((name) => [name, map.countries[name].regions.length])) }));
  add("all 14 land regions are coastal; every country has port regions", map.allRegionsCoastal
    && POLITY_ORDER.every((name) => map.countries[name]?.portRegions?.length > 0),
  JSON.stringify(Object.fromEntries(POLITY_ORDER.map((name) => [name, map.countries[name].portRegions]))));
  add("no cross-country land borders (three separate landmasses)", map.noCrossCountryLandBorders === true);
  add("expected adjacency (Emutopia 7 pairs, Kiwiland 3, Kaguland 2, 12 total)", map.landAdjacencyPairs === 12,
  `pairs=${map.landAdjacencyPairs}`);
  add("definition mapFingerprint matches bundle MapFacts", def.fingerprintMatches === true, def.mapFingerprint);
  add("served scenario fingerprint matches runtime world + definition", runtime.fingerprintMatches === true, runtime.recomputedFingerprint);
  add("economy catalog has 90 equipment items and 52 token instances", def.equipment === 90 && def.tokenInstances === 52,
  `equipment=${def.equipment} tokens=${def.tokenInstances}`);
  add("scenario world has no runtime economy and no pre-seeded lines/constructions", def.runtimeEconomyInScenarioWorld === false && def.productionLinesPreSeeded === 0 && runtime.runtimeEconomyPresent === false && runtime.initialLines === 0 && runtime.initialConstructions === 0);
  add("all 52 economy sites have markers with regionId + economySite bindings", verification.markers.allSitesBound === true && verification.markers.economySites === 52 && verification.markers.noMarkerIdDuplicates === true,
  `${verification.markers.economySites}/${verification.markers.total} markers, ${verification.markers.cities} cities`);
  add("every port marker region detected as hasPort", POLITY_ORDER.every((name) => map.countries[name].portRegions.every((id) => buildFacts.regions[id].hasPort)));
  add("scenario metadata / features / worldRules as specified", verification.scenario.name === "Emutopia vs Kiwiland"
    && verification.scenario.features?.economy?.mode === "constrained"
    && verification.scenario.features?.economy?.plan === "engine-only"
    && verification.scenario.worldRules?.economy?.mode === "constrained"
    && verification.scenario.worldRules?.economy?.plan === "engine-only"
    && verification.scenario.playerCountry === "Emutopia"
    && verification.scenario.startDate === "2016-01-01"
    && verification.scenario.gameDate === "2016-01-01");
  add("scenario library lists the imported scenario with the economy feature on", verification.isolated.library.listed === true && verification.isolated.library.listedEconomyEnabled === true);
  add("new game created from the scenario is active and loads", verification.isolated.game.gameId === "emutopia-session" && verification.isolated.game.active === true && verification.isolated.runtime.gameGetStatus === 200);

  const power = def.powerBalance;
  add("Emutopia full-load electricity covered (offices 570, welfare 112, factories 22, mines 5/1/3)", power.Emutopia.powerCapacity === 11 && power.Emutopia.powerMWh === 11000 && power.Emutopia.fullLoadCovered === true && power.Emutopia.officeCapacity === 570 && power.Emutopia.welfareCapacity === 112 && power.Emutopia.factoryICPerDay === 22 && power.Emutopia.housingCapacity === 28500000 && power.Emutopia.housingCapacity > 27801023,
  JSON.stringify(power.Emutopia));
  add("Kiwiland full-load electricity covered (offices 112, welfare 22, factories 6, mines 1/1/1)", power.Kiwiland.powerCapacity === 3 && power.Kiwiland.powerMWh === 3000 && power.Kiwiland.fullLoadCovered === true && power.Kiwiland.officeCapacity === 112 && power.Kiwiland.welfareCapacity === 22 && power.Kiwiland.factoryICPerDay === 6 && power.Kiwiland.housingCapacity === 5600000 && power.Kiwiland.housingCapacity > 5358100,
  JSON.stringify(power.Kiwiland));
  add("Kaguland full-load electricity covered (offices 2, welfare 3, factory 1, oil 0.5)", power.Kaguland.powerCapacity === 1 && power.Kaguland.fullLoadCovered === true && power.Kaguland.officeCapacity === 2 && power.Kaguland.welfareCapacity === 3 && power.Kaguland.factoryICPerDay === 1,
  JSON.stringify(power.Kaguland));

  const sites = def.sitesByPolity;
  add("Emutopia site distribution per §5", sites.Emutopia.total === 27 && sites.Emutopia.byType.office === 570 && sites.Emutopia.byType.welfare === 112 && sites.Emutopia.byType.power === 11 && sites.Emutopia.byType.factory === 22 && sites.Emutopia.byType.metal_mine === 5 && sites.Emutopia.byType.rare_mine === 1 && sites.Emutopia.byType.oilfield === 3,
  JSON.stringify({ total: sites.Emutopia.total, byType: sites.Emutopia.byType }));
  add("Kiwiland site distribution per §5", sites.Kiwiland.total === 17 && sites.Kiwiland.byType.office === 112 && sites.Kiwiland.byType.welfare === 22 && sites.Kiwiland.byType.power === 3 && sites.Kiwiland.byType.factory === 6 && sites.Kiwiland.byType.metal_mine === 1 && sites.Kiwiland.byType.rare_mine === 1 && sites.Kiwiland.byType.oilfield === 1,
  JSON.stringify({ total: sites.Kiwiland.total, byType: sites.Kiwiland.byType }));
  add("Kaguland site distribution per §5", sites.Kaguland.total === 8 && sites.Kaguland.byType.office === 2 && sites.Kaguland.byType.welfare === 3 && sites.Kaguland.byType.power === 1 && sites.Kaguland.byType.factory === 1 && sites.Kaguland.byType.oilfield === 0.5,
  JSON.stringify({ total: sites.Kaguland.total, byType: sites.Kaguland.byType }));

  add("first skip is one engine-only month (2016-01-01 -> 2016-01-31)", tick.mode === "constrained" && tick.plan === "engine-only" && tick.ticks === 1 && tick.tickDates.length === 1 && tick.tickDates[0] === FIRST_TICK_DATE,
  JSON.stringify({ mode: tick.mode, plan: tick.plan, ticks: tick.ticks, tickDates: tick.tickDates }));
  add("first tick creates runtime ledger state, no rejected orders, no pre-seeded lines/constructions", tick.runtimeEconomyPresentBefore === false && tick.runtimeEconomyPresentAfter === true && tick.rejectedCommands === 0 && tick.linesAfter === 0 && tick.constructionsAfter === 0 && tick.pendingOrdersAfter === 0);

  // Expected first-tick numbers from the engine formulas.
  const EMU = POLITY_OPTIONS.find((entry) => entry.polity === "Emutopia");
  const KIW = POLITY_OPTIONS.find((entry) => entry.polity === "Kiwiland");
  const KAG = POLITY_OPTIONS.find((entry) => entry.polity === "Kaguland");
  const expected = (option, { costCentreWorkers, powerOutputMWh, expectedStocks }) => {
    const gdpPerPerson = option.gdpPerPerson;
    const monthlyWage = (0.55 * gdpPerPerson) / 12;
    const housing = option.polity === "Emutopia" ? 28500000 : option.polity === "Kiwiland" ? 5600000 : 100000;
    const officeWorkers = Math.min(option.population - costCentreWorkers, housing);
    const gdpMonthly = Math.round(officeWorkers * gdpPerPerson / 12 * 100) / 100;
    const taxRevenue = Math.round(gdpMonthly * option.taxRate * 100) / 100;
    const payroll = Math.round(costCentreWorkers * monthlyWage * 100) / 100;
    const treasuryAfter = option.treasury + taxRevenue - payroll;
    return { officeWorkers, gdpMonthly, taxRevenue, payroll, treasuryAfter, monthlyWage };
  };
  const expectedEmu = expected(EMU, { costCentreWorkers: 59300 });
  const expectedKiw = expected(KIW, { costCentreWorkers: 12000 });
  const expectedKag = expected(KAG, { costCentreWorkers: 1725 });
  const emu = tick.polities.Emutopia;
  const kiw = tick.polities.Kiwiland;
  const kag = tick.polities.Kaguland;
  add("Emutopia first tick: GDP, tax, payroll, treasury, population", nearly(emu.officeWorkers, expectedEmu.officeWorkers, 0.01) && nearly(emu.gdpMonthly, expectedEmu.gdpMonthly, 0.05) && nearly(emu.taxRevenue, expectedEmu.taxRevenue, 0.05) && nearly(emu.payroll, expectedEmu.payroll, 0.05) && nearly(emu.treasuryAfter, expectedEmu.treasuryAfter, 0.05) && nearly(emu.populationAfter, 27801023 * 1.0015, 0.5) && nearly(emu.welfare.coverage, 1, 1e-9),
  JSON.stringify({ officeWorkers: emu.officeWorkers, gdpMonthly: emu.gdpMonthly, taxRevenue: emu.taxRevenue, payroll: emu.payroll, treasuryAfter: emu.treasuryAfter, populationAfter: emu.populationAfter, expected: expectedEmu }));
  add("Kiwiland first tick: GDP, tax, payroll, treasury, population", nearly(kiw.officeWorkers, expectedKiw.officeWorkers, 0.01) && nearly(kiw.gdpMonthly, expectedKiw.gdpMonthly, 0.05) && nearly(kiw.taxRevenue, expectedKiw.taxRevenue, 0.05) && nearly(kiw.payroll, expectedKiw.payroll, 0.05) && nearly(kiw.treasuryAfter, expectedKiw.treasuryAfter, 0.05) && nearly(kiw.populationAfter, 5358100 * 1.0015, 0.5) && nearly(kiw.welfare.coverage, 1, 1e-9),
  JSON.stringify({ officeWorkers: kiw.officeWorkers, gdpMonthly: kiw.gdpMonthly, taxRevenue: kiw.taxRevenue, payroll: kiw.payroll, treasuryAfter: kiw.treasuryAfter, populationAfter: kiw.populationAfter, expected: expectedKiw }));
  add("Kaguland first tick: small open economy runs (housing-capped GDP, welfare 62.5%, no growth past 100k housing)", nearly(kag.officeWorkers, 100000, 0.01) && nearly(kag.gdpMonthly, 33333333.33, 0.05) && nearly(kag.taxRevenue, 5000000, 0.05) && nearly(kag.payroll, 316250, 0.05) && nearly(kag.treasuryAfter, 400000000 + 5000000 - 316250, 0.05) && nearly(kag.welfare.coverage, 0.625, 1e-9) && nearly(kag.populationAfter, 1200000, 0.01),
  JSON.stringify({ officeWorkers: kag.officeWorkers, gdpMonthly: kag.gdpMonthly, taxRevenue: kag.taxRevenue, payroll: kag.payroll, treasuryAfter: kag.treasuryAfter, welfare: kag.welfare, expected: expectedKag }));

  add("first tick has no bottlenecks and no ledger events for any polity", POLITY_ORDER.every((name) => tick.polities[name].bottlenecks.length === 0) && tick.eventCount === 0,
  JSON.stringify({ bottlenecks: Object.fromEntries(POLITY_ORDER.map((name) => [name, tick.polities[name].bottlenecks])), events: tick.eventCount }));
  add("electricity balances: produced = consumed + discarded, power runs offices/welfare/mines in the first tick", POLITY_ORDER.every((name) => tick.polities[name].powerBalanced === true && nearly(tick.polities[name].powerProducedMWh, definition.tokens.instances.filter((site) => site.type === "power" && runtimeOwner(site, buildFacts) === name).reduce((sum, site) => sum + site.capacity, 0) * 1000, 0.01))
    && nearly(emu.powerProducedMWh, 11000, 0.01) && nearly(emu.powerConsumedMWh, 9460, 0.01) && nearly(emu.powerDiscardedMWh, 1540, 0.01)
    && nearly(kiw.powerProducedMWh, 3000, 0.01) && nearly(kiw.powerConsumedMWh, 1920, 0.01) && nearly(kiw.powerDiscardedMWh, 1080, 0.01)
    && nearly(kag.powerProducedMWh, 1000, 0.01) && nearly(kag.powerConsumedMWh, 125, 0.01) && nearly(kag.powerDiscardedMWh, 875, 0.01),
  JSON.stringify(Object.fromEntries(POLITY_ORDER.map((name) => [name, { produced: tick.polities[name].powerProducedMWh, consumed: tick.polities[name].powerConsumedMWh, discarded: tick.polities[name].powerDiscardedMWh }]))));
  add("office / welfare run at full capacity (Emutopia offices 570, welfare 112; Kiwiland 112 / 22); factories idle at 0 used IC",
    emu.factory.usedIC === 0 && kiw.factory.usedIC === 0 && kag.factory.usedIC === 0
    && nearly(emu.welfare.coveredPeople, 28000000, 0.01) && nearly(emu.welfare.coverage, 1, 1e-9) && nearly(emu.welfare.housingCapacity, 28500000, 0.01)
    && nearly(kiw.welfare.coveredPeople, 5500000, 0.01) && nearly(kiw.welfare.coverage, 1, 1e-9) && nearly(kiw.welfare.housingCapacity, 5600000, 0.01)
    && nearly(kag.welfare.coveredPeople, 750000, 0.01) && nearly(kag.welfare.coverage, 0.625, 1e-9) && nearly(kag.welfare.housingCapacity, 100000, 0.01),
  JSON.stringify({ emuWelfare: emu.welfare, kiwWelfare: kiw.welfare, kagWelfare: kag.welfare, factories: { Emutopia: emu.factory, Kiwiland: kiw.factory, Kaguland: kag.factory } }));
  add("stocks: Emutopia 425k metals / 40.5k rare / 60k parts / 114,780 fuel; Kiwiland 125k / 12.5k / 20k / 34,940; Kaguland 5k / 500 / 1k / 5,480",
    nearly(emu.stocks.metals, 425000, 0.01) && nearly(emu.stocks.rare_materials, 40500, 0.01) && nearly(emu.stocks.parts, 60000, 0.01) && nearly(emu.stocks.fuel, 114780, 0.01)
    && nearly(kiw.stocks.metals, 125000, 0.01) && nearly(kiw.stocks.rare_materials, 12500, 0.01) && nearly(kiw.stocks.parts, 20000, 0.01) && nearly(kiw.stocks.fuel, 34940, 0.01)
    && nearly(kag.stocks.metals, 5000, 0.01) && nearly(kag.stocks.rare_materials, 500, 0.01) && nearly(kag.stocks.parts, 1000, 0.01) && nearly(kag.stocks.fuel, 5480, 0.01),
  JSON.stringify(Object.fromEntries(POLITY_ORDER.map((name) => [name, tick.polities[name].stocks]))));
  const stockCounts = (rows) => Object.fromEntries(rows.map((row) => [row.equipmentId, row.count]));
  const emuStock = stockCounts(emu.stockpile);
  const kiwStock = stockCounts(kiw.stockpile);
  const kagStock = stockCounts(kag.stockpile);
  add("starting equipment stockpiles preserved after the tick",
    emuStock["light-infantry-battalion"] === 3 && emuStock["mbt-battalion"] === 2 && emuStock["shell-155"] === 12000 && emuStock["cruise-2"] === 18
    && kiwStock["light-infantry-battalion"] === 2 && kiwStock["shell-155"] === 4000
    && kagStock["light-infantry-battalion"] === 1 && kagStock["shell-155"] === 500,
  JSON.stringify({ Emutopia: emuStock, Kiwiland: kiwStock, Kaguland: kagStock }));
  add("ending stocks/demand flows are shortage-free (unmet=0 for every polity/resource)", POLITY_ORDER.every((name) => Object.values(tick.polities[name].flowsUnmet).every((amount) => Number(amount) === 0)));
  return checks;
};

// ---------------------------------------------------------------------------
// Optional headless Chrome probe: opens the isolated app, checks the scenario
// library card, enters the new game, checks the custom map + drawers. Temporary
// profile; never touches the user's Chrome profile.
// ---------------------------------------------------------------------------
const runUiProbe = async ({ scenarioId, gameId, bundle, servedFacts }) => {
  const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
  if (!fs.existsSync(CHROME)) return { ok: false, skipped: true, reason: "Chrome not installed at the expected path", consoleErrors: [] };
  fs.mkdirSync(UI_SHOTS_DIR, { recursive: true });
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
    const screenshot = async (name) => {
      await sleep(500);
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
      localStorage.setItem("oh-update-note-seen", "2026-12-modern-industry");
      localStorage.setItem("ai_gemini_default_chain_v3", "1");
      location.reload();
    })()`);
    await sleep(1600);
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
    report.library = await evaluate(`(() => {
      const text = document.body.innerText;
      return {
        tabClicked: ${JSON.stringify(tabClicked)},
        hasScenarioCard: /Emutopia vs Kiwiland/.test(text),
        hasSubtitle: /Kaguland/.test(text),
        excerpt: (text.match(/Emutopia vs Kiwiland[\\s\\S]{0,220}/) || [""])[0],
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
    // Dismiss the update notice ("Continue") and the first-run AI setup prompt
    // ("Not now"): no provider is configured, so the ledger runs engine-only.
    let quiet = 0;
    for (let attempt = 0; attempt < 40 && quiet < 3; attempt += 1) {
      const clicked = await evaluate(`(() => {
        const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
        const visible = (el) => Boolean(el && el.getClientRects().length && el.getBoundingClientRect().width > 0);
        for (const label of ["Continue", "Not now"]) {
          const b = [...document.querySelectorAll("button")].find((x) => visible(x) && norm(x.textContent) === label);
          if (b) { b.click(); return label; }
        }
        return "";
      })()`);
      if (clicked) { quiet = 0; await sleep(800); } else { quiet += 1; await sleep(450); }
    }
    await waitFor("Boolean(window.__OH_MAP__)", 25000, "map handle");
    await waitFor("!document.body.innerText.includes('DRAWING BORDERS') && !document.body.innerText.includes('SETTLING THE MAP') && !document.body.innerText.includes('Loading tiles')", 120000, "map loaded");
    await sleep(2400);
    report.map = await evaluate(`(() => {
      const text = document.body.innerText;
      const map = window.__OH_MAP__ || null;
      const style = map && typeof map.getStyle === "function" ? map.getStyle() : null;
      const layers = style?.layers ? style.layers.map((layer) => layer.id) : [];
      const sources = style?.sources ? Object.keys(style.sources) : [];
      const center = map && typeof map.getCenter === "function" ? map.getCenter() : null;
      const bounds = map && typeof map.getBounds === "function" ? map.getBounds() : null;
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
        title: document.title,
      };
    })()`);
    await screenshot("map-custom-regions.png");
    const jumpTo = async (center, zoom, name) => {
      await evaluate(`(() => { const map = window.__OH_MAP__; if (map) map.jumpTo({ center: ${JSON.stringify(center)}, zoom: ${zoom}, bearing: 0, pitch: 0 }); })()`);
      await sleep(2400);
      await screenshot(name);
    };
    // Frame the whole fictional world (lon 8..113, lat -22..31), then the two fronts.
    await jumpTo([60, 4], 2.05, "map-world-view.png");
    await jumpTo([27.5, 19], 3.85, "map-emutopia.png");
    await jumpTo([15, 23], 5.6, "map-emutopia-capital.png");
    await jumpTo([84, 1], 3.3, "map-kiwiland-kaguland.png");
    await jumpTo([74, 12], 5.6, "map-kiwiland-north.png");
    await jumpTo([60, 4], 2.05, "map-world-view-2.png");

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
            hasGdp: /GDP/i.test(text),
            hasWorkforce: /Workforce/i.test(text),
            hasWelfare: /Welfare/i.test(text),
            hasBottlenecks: /Bottleneck/i.test(text),
            hasUnemployed: /unemployed/i.test(text),
            ranAtLeastOneTick: !/Not yet run/i.test(text),
            ticksOne: /Ticks\\s*1\\b/.test(text),
            lastTickShowsJan31: /2016-01-31|1\\/31\\/2016|Jan 31/.test(text),
            hasGdpFigure: /174[,.]?541|174\\.5B|174,541,673,875/.test(text),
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
          hasExpand: /Expand|expand/.test(text),
          hasRetool: /Retool|retool/.test(text),
          hasOrderControls: /IC\\/day|Construction/i.test(text),
          excerpt: text.slice(0, 800),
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
  console.log(`[build] map ${built.facts.fingerprint}: ${built.facts.stats.regionCount} land regions (${built.facts.stats.coastalLandCount} coastal, ${built.facts.stats.landAdjacencyPairs} land borders), ${built.definition.tokens.instances.length} economy sites, ${built.seed.world.markers.length} markers, ${built.citiesFC.features.length} cities`);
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
