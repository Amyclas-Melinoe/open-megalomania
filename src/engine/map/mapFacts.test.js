/*! Open Megalomania — fork engine: MapFacts v1 tests, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { latToY } from "../../../server/mapDistance.js";
import { buildMapFacts, neighbouringPolities, regionDistanceKm, withMapOwners } from "./mapFacts.js";
import { SYNTHETIC_WORLD, syntheticRegionsFeatureCollection } from "./syntheticMap.js";

const loadJson = (relative) => JSON.parse(fs.readFileSync(new URL(relative, import.meta.url), "utf8"));
const MODERN_REGIONS = loadJson("../../../server/seed/default/regions.geojson");
const MODERN_WORLD = loadJson("../../../server/seed/default/world.json");

test("synthetic non-Earth map: exact shared-border land adjacency, sea links and coasts, never bounding boxes", () => {
  const facts = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });
  assert.equal(facts.version, 1);
  assert.match(facts.fingerprint, /^mf1-[a-z0-9]+$/);
  assert.equal(facts.projection.type, "freeform");
  assert.equal(facts.measure.flat, true);
  assert.equal(facts.measure.scale, 10, "the freeform scale line is 10 km per degree");

  assert.deepEqual(facts.regions["reg-ali-1"].neighbours, ["reg-ali-2", "reg-ali-3"]);
  assert.deepEqual(facts.regions["reg-ali-4"].neighbours, ["reg-ali-2", "reg-ali-3", "reg-bor-2", "reg-bor-4"]);
  assert.deepEqual(facts.regions["reg-ali-2"].neighbours, ["reg-ali-1", "reg-ali-4", "reg-bor-1"]);
  assert.deepEqual(facts.regions["reg-isl-1"].neighbours, [], "an island has no land border");
  assert.deepEqual(facts.regions["reg-isl-1"].seaNeighbours, ["reg-sea-1"]);
  assert.equal(facts.regions["reg-cor-1"].neighbours.includes("reg-ali-1"), false, "a corner-only touch is not a shared border");

  assert.equal(facts.regions["reg-ali-4"].coastal, false, "the interior region is landlocked");
  assert.equal(facts.regions["reg-ali-1"].coastal, true);
  assert.equal(facts.regions["reg-isl-1"].coastal, true, "open edges make an island coastal");
  assert.equal(facts.regions["reg-sea-1"].isWater, true);
  assert.equal(facts.regions["reg-sea-1"].coastal, false);
  assert.equal(facts.regions["reg-sea-1"].neighbours.length, 0, "water is never a land neighbour");

  assert.deepEqual(
    { regionCount: facts.stats.regionCount, landCount: facts.stats.landCount, waterCount: facts.stats.waterCount, coastalLandCount: facts.stats.coastalLandCount, landAdjacencyPairs: facts.stats.landAdjacencyPairs },
    { regionCount: 12, landCount: 11, waterCount: 1, coastalLandCount: 10, landAdjacencyPairs: 12 },
  );
  assert.equal(facts.regions["reg-ali-1"].name, "Alder Plain");
  assert.equal(facts.regions["reg-ali-1"].owner, "Aland");
  assert.equal(facts.regions["reg-bor-1"].owner, "Borland");
  assert.equal(facts.regions["reg-isl-1"].owner, "Cisland");
});

test("MapFacts distances and areas use the map's projection and scale, not Earth assumptions", () => {
  const facts = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });
  const expectedArea = 10 * (latToY(10) - latToY(0)) * 10 * 10;
  assert.ok(Math.abs(facts.regions["reg-ali-1"].areaKm2 - expectedArea) < 0.01, "flat-sheet area honours the 10 km scale line");
  assert.equal(regionDistanceKm(facts, "reg-ali-1", "reg-ali-2"), 100, "one degree on the sheet is 10 km");
  assert.equal(regionDistanceKm(facts, "reg-ali-1", "reg-isl-1"), 500);
  assert.equal(regionDistanceKm(facts, "missing", "reg-ali-1"), null);
  const neighbours = neighbouringPolities(facts);
  assert.deepEqual(neighbours.get("Aland"), ["Borland"]);
  assert.deepEqual(neighbours.get("Borland"), ["Aland"]);
  assert.equal(neighbours.has("Cisland"), false, "the island has no land neighbour");
});

test("MapFacts fingerprint is deterministic, owner-independent and changes when geometry changes", () => {
  const first = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });
  const second = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });
  assert.deepEqual(second, first);
  assert.equal(second.fingerprint, first.fingerprint);

  const moved = withMapOwners(first, { regionOwnershipOverrides: { "reg-ali-2": "Borland" } });
  assert.equal(moved.fingerprint, first.fingerprint, "a border changing hands does not change the map");
  assert.equal(moved.regions["reg-ali-2"].owner, "Borland");
  assert.equal(first.regions["reg-ali-2"].owner, "Aland", "the original facts are not mutated");
  assert.deepEqual(neighbouringPolities(moved).get("Cisland"), undefined);

  const edited = syntheticRegionsFeatureCollection();
  edited.features[0].geometry.coordinates[0][1][0] += 0.5;
  const changed = buildMapFacts({ regions: edited, world: SYNTHETIC_WORLD });
  assert.notEqual(changed.fingerprint, first.fingerprint);
});

test("the stock Modern Day map derives real shared borders, coasts, areas and polity neighbours", () => {
  const facts = buildMapFacts({ regions: MODERN_REGIONS, world: MODERN_WORLD });
  assert.equal(facts.stats.regionCount, 3662);
  assert.equal(facts.stats.landCount, 3662);
  assert.equal(facts.stats.waterCount, 0);
  assert.ok(facts.stats.coastalLandCount > 3000, "islands and coastal regions are detected from open edges");
  assert.ok(facts.stats.landAdjacencyPairs > 8000);
  assert.equal(facts.measure.flat, false);
  assert.equal(facts.projection.type, "mercator");

  // Malaysia's Selangor (MYS.7_1) borders other Malaysian regions; Singapore
  // is an island group whose regions border each other, not Malaysia by land.
  assert.ok(facts.regions["MYS.7_1"].neighbours.includes("MYS.6_1"));
  assert.equal(facts.regions["SGP.1_1"].coastal, true);
  assert.ok(facts.regions["SGP.1_1"].neighbours.every((id) => facts.regions[id].owner === "Singapore"));
  assert.ok(facts.regions["SGP.1_1"].areaKm2 > 0);
  assert.ok(regionDistanceKm(facts, "SGP.1_1", "MYS.7_1") > 100, "projection-aware distance across the Johor Strait area");
  const neighbours = neighbouringPolities(facts);
  for (const expected of ["France", "Germany", "Luxembourg", "Netherlands"]) {
    assert.ok(neighbours.get("Belgium")?.includes(expected), `Belgium shares a land border with ${expected}`);
  }
  assert.equal(neighbours.get("Singapore")?.includes("Malaysia"), undefined, "Singapore and Malaysia share no land border in the geometry");
  assert.ok(facts.fingerprint.length > 8);
});

test("a subset of the Modern Day map keeps cross-border adjacency and its own fingerprint", () => {
  const owners = new Set(["Belgium", "Netherlands"]);
  const subset = {
    type: "FeatureCollection",
    features: MODERN_REGIONS.features.filter((feature) => owners.has(feature.properties.owner)),
  };
  const facts = buildMapFacts({ regions: subset, world: MODERN_WORLD });
  const full = buildMapFacts({ regions: MODERN_REGIONS, world: MODERN_WORLD });
  assert.equal(facts.stats.regionCount, 20);
  assert.notEqual(facts.fingerprint, full.fingerprint);
  assert.deepEqual(neighbouringPolities(facts).get("Belgium"), ["Netherlands"]);
  const crossBorder = facts.regionIds.flatMap((id) => facts.regions[id].neighbours
    .filter((other) => facts.regions[other].owner !== facts.regions[id].owner)
    .map((other) => [id, other]));
  assert.ok(crossBorder.length > 0, "the subset keeps real Belgium–Netherlands border segments");
  for (const [left, right] of crossBorder) {
    assert.ok(facts.regions[left].areaKm2 > 0 && facts.regions[right].areaKm2 > 0);
  }
});

test("sovereigns map carries legal sovereignty: the controller by default, regionSovereigntyOverrides when set", () => {
  const base = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });
  assert.equal(base.sovereigns["reg-ali-1"], "Aland");
  assert.equal(base.sovereigns["reg-bor-1"], "Borland");
  assert.equal(base.sovereigns["reg-isl-1"], "Cisland");
  assert.equal(base.sovereigns["reg-cor-1"], "", "an unowned region has no sovereign");
  assert.equal(Object.keys(base.sovereigns).length, base.regionIds.length, "every region has a sovereign entry");
  assert.equal(Object.prototype.hasOwnProperty.call(base.regions["reg-ali-1"], "sovereign"), false, "region objects keep their shape");
  assert.equal(base.regions["reg-ali-1"].owner, "Aland", "the controller is unchanged");

  // An occupation: Borland holds the region but Aland is still its legal sovereign.
  const occupiedWorld = {
    ...SYNTHETIC_WORLD,
    regionOwnershipOverrides: { "reg-ali-1": "Borland" },
    regionSovereigntyOverrides: { "reg-ali-1": "Aland" },
  };
  const occupied = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: occupiedWorld });
  assert.equal(occupied.regions["reg-ali-1"].owner, "Borland", "controller is the occupier");
  assert.equal(occupied.sovereigns["reg-ali-1"], "Aland", "sovereign stays the lawful owner");
  assert.equal(occupied.sovereigns["reg-ali-2"], "Aland", "other regions keep their owner as sovereign");
  assert.equal(occupied.fingerprint, base.fingerprint, "sovereignty is not part of the map fingerprint");

  // A sparse sovereignty override alone: the controller stays the base owner.
  const ceded = buildMapFacts({
    regions: syntheticRegionsFeatureCollection(),
    world: { ...SYNTHETIC_WORLD, regionSovereigntyOverrides: { "reg-bor-1": "Cisland" } },
  });
  assert.equal(ceded.regions["reg-bor-1"].owner, "Borland");
  assert.equal(ceded.sovereigns["reg-bor-1"], "Cisland");
});

test("withMapOwners recomputes controllers and sovereigns: a plain transfer moves both, an override pins the sovereign", () => {
  const base = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });
  const moved = withMapOwners(base, { regionOwnershipOverrides: { "reg-ali-2": "Borland" } });
  assert.equal(moved.regions["reg-ali-2"].owner, "Borland");
  assert.equal(moved.sovereigns["reg-ali-2"], "Borland", "a plain ownership change is a legal transfer");
  assert.equal(moved.fingerprint, base.fingerprint);
  assert.equal(base.regions["reg-ali-2"].owner, "Aland", "the original facts are not mutated");
  assert.equal(base.sovereigns["reg-ali-2"], "Aland");

  // Occupation: controller moves to Borland, the sovereignty override keeps Aland.
  const occupied = withMapOwners(base, {
    regionOwnershipOverrides: { "reg-ali-2": "Borland" },
    regionSovereigntyOverrides: { "reg-ali-2": "Aland" },
  });
  assert.equal(occupied.regions["reg-ali-2"].owner, "Borland");
  assert.equal(occupied.sovereigns["reg-ali-2"], "Aland");
  assert.equal(occupied.sovereigns["reg-ali-1"], "Aland");

  // A sovereignty override alone pins the sovereign while the controller stays put.
  const ceded = withMapOwners(base, {
    regionOwnershipOverrides: { "reg-ali-2": "Aland" },
    regionSovereigntyOverrides: { "reg-ali-2": "Borland" },
  });
  assert.equal(ceded.regions["reg-ali-2"].owner, "Aland");
  assert.equal(ceded.sovereigns["reg-ali-2"], "Borland");

  // An empty override entry falls back to the new controller.
  const cleared = withMapOwners(base, {
    regionOwnershipOverrides: { "reg-ali-2": "Borland" },
    regionSovereigntyOverrides: { "reg-ali-2": "" },
  });
  assert.equal(cleared.sovereigns["reg-ali-2"], "Borland");

  // Bare ownerOf overrides (no world) mean sovereign = controller.
  const bare = withMapOwners(base, null, (id) => (id === "reg-bor-2" ? "Aland" : undefined));
  assert.equal(bare.regions["reg-bor-2"].owner, "Aland");
  assert.equal(bare.sovereigns["reg-bor-2"], "Aland");
  assert.equal(bare.sovereigns["reg-bor-1"], "Borland");
});
