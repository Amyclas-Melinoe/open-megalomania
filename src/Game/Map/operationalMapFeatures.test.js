/*! Open Megalomania — fork: operational map overlay features (ZoC, engagements, key settlements) tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/Map/operationalMapFeatures.test.js
//
// The operational overlay is pure geometry out of the world's own records
// (operationalMapFeatures.js); OperationalLayers.jsx only draws it. These
// tests pin:
//   - Tiny Planet's freeform measure: 10 km per sheet degree, so a 40 km ZoC
//     ring is 4 sheet degrees across (and 60 km is 6) — not Earth kilometres;
//   - which formations hold ground (only the four land manoeuvre classes, and
//     never a defeated one);
//   - the real Tiny Planet scenario's 12 land manoeuvre formations;
//   - engagement zones and contact markers for ACTIVE engagements only;
//   - key settlements: points coloured by their resolved controller;
//   - the overlay call, its showSettlements switch, determinism and that no
//     input is mutated;
//   - empty/missing worlds never throw.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { mapKm, mapMeasureOf, worldMeasureOf } from "../../../server/mapDistance.js";
import {
  ENGAGEMENT_RING_POINTS,
  ESCALATION_LABELS,
  LAND_MANEUVER_CLASSES,
  ZOC_RING_POINTS,
  engagementFeatures,
  isLandManeuverUnit,
  keySettlementFeatures,
  operationalOverlayFeatures,
  zocFeatures,
} from "./operationalMapFeatures.js";

const bundlePath = new URL("../../../scenarios/tiny-planet-test-range/tiny-planet-test-range.bundle.json", import.meta.url);
const readBundle = () => JSON.parse(fs.readFileSync(bundlePath, "utf8"));

// The Tiny Planet test range's map: a flat 600 × 300 km freeform sheet at
// 10 km per sheet degree (analysis/test-range-scenario-build.mjs).
const TINY_PLANET = {
  type: "freeform",
  aspect: 2,
  scale: { from: [0, 0], to: [1, 0], km: 10 },
  laidOut: true,
};

const unit = (overrides) => ({
  id: "u",
  name: "Unit",
  type: "infantry",
  ownerCode: "Redland",
  strength: 100,
  lng: 0,
  lat: 0,
  status: "idle",
  ...overrides,
});

const tinyPlanetWorld = (overrides = {}) => ({
  projection: TINY_PLANET,
  units: [],
  engagements: [],
  keySettlements: {},
  ...overrides,
});

// The angular distance of every ring point from the centre, in km, by the
// map's own measure.
const ringDistances = (measure, ring, lng, lat) => ring.map(([x, y]) => mapKm(measure, lng, lat, x, y));

const RING_TOLERANCE_KM = 1e-6;

test("Tiny Planet measure: a 40 km ZoC ring is 4 sheet degrees across, a 60 km ring is 6", () => {
  const world = tinyPlanetWorld({
    units: [
      unit({ id: "inf", name: "1st Infantry", maneuverClass: "infantry", lng: -10, lat: -2 }),
      unit({ id: "arm", name: "1st Armour", type: "armor", maneuverClass: "armour", ownerCode: "Blueland", lng: 8, lat: 3 }),
    ],
  });
  const measure = worldMeasureOf(world);
  assert.equal(measure.flat, true);
  assert.equal(measure.scale, 10, "Tiny Planet is 10 km per sheet degree");

  const features = zocFeatures(world).features;
  assert.equal(features.length, 2);
  const infantry = features.find((feature) => feature.properties.id === "inf");
  const armour = features.find((feature) => feature.properties.id === "arm");
  assert.equal(infantry.properties.radiusKm, 40);
  assert.equal(armour.properties.radiusKm, 60);
  assert.equal(infantry.geometry.type, "Polygon");
  assert.equal(infantry.geometry.coordinates.length, 1);

  // 40 km / 10 km-per-degree = 4 degrees; the ring reaches 4° east and west
  // of the unit and is 8° wide. The 60 km ring is 6° and 12° wide.
  const xs = (feature) => feature.geometry.coordinates[0].map(([x]) => x);
  assert.equal(infantry.properties.lng, undefined); // no invented coordinate fields on properties
  const infLngs = xs(infantry);
  const armLngs = xs(armour);
  const infCentre = -10;
  const armCentre = 8;
  assert.ok(Math.abs(Math.min(...infLngs) - (infCentre - 4)) < 1e-9, `infantry west edge ${Math.min(...infLngs)}`);
  assert.ok(Math.abs(Math.max(...infLngs) - (infCentre + 4)) < 1e-9, `infantry east edge ${Math.max(...infLngs)}`);
  assert.ok(Math.abs(Math.max(...infLngs) - Math.min(...infLngs) - 8) < 1e-9);
  assert.ok(Math.abs(Math.min(...armLngs) - (armCentre - 6)) < 1e-9, `armour west edge ${Math.min(...armLngs)}`);
  assert.ok(Math.abs(Math.max(...armLngs) - (armCentre + 6)) < 1e-9, `armour east edge ${Math.max(...armLngs)}`);
  assert.ok(Math.abs(Math.max(...armLngs) - Math.min(...armLngs) - 12) < 1e-9);

  // The ring is closed (first point repeated) and every point is exactly the
  // unit's ZoC radius away by the world's own measure.
  for (const [feature, at] of [[infantry, [-10, -2]], [armour, [8, 3]]]) {
    const ring = feature.geometry.coordinates[0];
    assert.equal(ring.length, ZOC_RING_POINTS + 1);
    assert.deepEqual(ring[0], ring[ring.length - 1]);
    for (const km of ringDistances(measure, ring, at[0], at[1])) {
      assert.ok(Math.abs(km - feature.properties.radiusKm) < RING_TOLERANCE_KM, `ring point at ${km} km`);
    }
  }
});

test("zocFeatures draws only land manoeuvre formations, never artillery, garrisons, air, naval or the defeated", () => {
  const world = tinyPlanetWorld({
    units: [
      unit({ id: "inf", maneuverClass: "infantry", ownerCode: "Redland" }),
      unit({ id: "irr", type: "infantry", maneuverClass: "irregular", ownerCode: "Redland" }),
      unit({ id: "arm", type: "armor", maneuverClass: "armour", ownerCode: "Blueland", status: "engaged", committedTo: "eng-1" }),
      unit({ id: "mech", type: "armor", maneuverClass: "mechanized", ownerCode: "Blueland", status: "withdrawing", committedTo: "eng-1" }),
      unit({ id: "art", type: "artillery", maneuverClass: "artillery", ownerCode: "Redland" }),
      unit({ id: "gar", type: "garrison", maneuverClass: "garrison", ownerCode: "Redland" }),
      unit({ id: "air", type: "air", maneuverClass: "air", ownerCode: "Redland", lat: 5 }),
      unit({ id: "nav", type: "naval", maneuverClass: "naval", ownerCode: "Blueland", lat: 8 }),
      unit({ id: "dead", maneuverClass: "infantry", status: "defeated", ownerCode: "Redland", lng: 4 }),
      unit({ id: "nowhere", maneuverClass: "infantry", lng: null, lat: undefined }),
    ],
  });
  const features = zocFeatures(world).features;
  assert.deepEqual(
    features.map((feature) => feature.properties.id),
    ["arm", "inf", "irr", "mech"],
    "only the four ground-holding classes, in id order",
  );
  assert.deepEqual(
    features.map((feature) => feature.properties.radiusKm),
    [60, 40, 40, 60],
  );
  assert.deepEqual(
    features.map((feature) => feature.properties.maneuverClass),
    ["armour", "infantry", "irregular", "mechanized"],
  );
  const armour = features.find((feature) => feature.properties.id === "arm");
  assert.equal(armour.properties.owner, "Blueland");
  assert.equal(armour.properties.ownerCode, "Blueland");
  assert.equal(armour.properties.status, "engaged");
  assert.equal(armour.properties.committedTo, "eng-1");
  assert.equal(armour.properties.inContact, true);
  const infantry = features.find((feature) => feature.properties.id === "inf");
  assert.equal(infantry.properties.inContact, false);
  assert.equal(infantry.properties.status, "idle");
  // Every one of the four classes is listed as land manoeuvre, and none of the
  // other classes is.
  for (const name of ["infantry", "irregular", "armour", "mechanized"]) {
    assert.ok(LAND_MANEUVER_CLASSES.includes(name));
    assert.equal(isLandManeuverUnit({ maneuverClass: name }), true);
  }
  for (const name of ["artillery", "garrison", "air", "naval"]) {
    assert.equal(LAND_MANEUVER_CLASSES.includes(name), false);
    assert.equal(isLandManeuverUnit({ maneuverClass: name }), false);
  }
  // A legacy unit with no maneuverClass field still derives its class from its type.
  assert.equal(isLandManeuverUnit({ type: "infantry" }), true);
  assert.equal(isLandManeuverUnit({ type: "armor" }), true);
  assert.equal(isLandManeuverUnit({ type: "garrison" }), false);
});

test("the built Tiny Planet test-range world draws one ring per land manoeuvre formation at its class radius", () => {
  const bundle = readBundle();
  const world = bundle.data.world;
  const measure = mapMeasureOf(world.projection);
  assert.equal(measure.flat, true);
  assert.equal(measure.scale, 10);

  const expected = world.units.filter((entry) => isLandManeuverUnit(entry) && entry.status !== "defeated");
  assert.equal(expected.length, 12, "Tiny Planet ships 12 land manoeuvre formations (4 infantry, 2 irregular, 4 armour, 2 mechanized)");
  assert.equal(world.units.filter((entry) => entry.type === "naval").length, 24);

  const features = zocFeatures(world).features;
  assert.equal(features.length, 12);
  const byId = new Map(world.units.map((entry) => [entry.id, entry]));
  const radii = new Set();
  for (const feature of features) {
    const source = byId.get(feature.properties.id);
    assert.ok(source, `ring ${feature.properties.id} belongs to a real unit`);
    const expectedRadius = feature.properties.maneuverClass === "infantry" || feature.properties.maneuverClass === "irregular" ? 40 : 60;
    assert.equal(feature.properties.radiusKm, expectedRadius);
    assert.equal(feature.properties.owner, source.ownerCode);
    radii.add(expectedRadius);
    const ring = feature.geometry.coordinates[0];
    for (const km of ringDistances(measure, ring, source.lng, source.lat)) {
      assert.ok(Math.abs(km - expectedRadius) < 0.01, `${feature.properties.id}: ring point at ${km} km, expected ${expectedRadius}`);
    }
  }
  assert.deepEqual([...radii].sort((a, b) => a - b), [40, 60], "both 40 km and 60 km rings are drawn");
});

test("the built Tiny Planet test-range world draws its four key settlements, two per power", () => {
  const bundle = readBundle();
  const world = bundle.data.world;
  assert.ok(world.keySettlements && typeof world.keySettlements === "object", "the scenario ships keySettlements");
  const settlements = keySettlementFeatures(world).features;
  assert.equal(settlements.length, 4);
  assert.deepEqual(settlements.map((feature) => feature.id).sort(), ["key-bluehaven", "key-bluestone", "key-redford", "key-redport"]);
  const byId = new Map(settlements.map((feature) => [feature.properties.id, feature]));
  // Each point sits where the scenario put it, and its controller is the
  // power that owns the region (Redland west, Blueland east).
  assert.deepEqual(byId.get("key-redport").geometry.coordinates, [-17.5, 0]);
  assert.equal(byId.get("key-redport").properties.controller, "Redland");
  assert.equal(byId.get("key-redport").properties.administrative, true);
  assert.equal(byId.get("key-redport").properties.population, 540000);
  assert.equal(byId.get("key-redford").properties.controller, "Redland");
  assert.equal(byId.get("key-redford").properties.administrative, false);
  assert.deepEqual(byId.get("key-bluehaven").geometry.coordinates, [5, 0.25]);
  assert.equal(byId.get("key-bluehaven").properties.controller, "Blueland");
  assert.equal(byId.get("key-bluestone").properties.controller, "Blueland");
  // The whole overlay in one call: 12 ZoC rings, 0 engagements at peace, 4 key settlements.
  const overlay = operationalOverlayFeatures(world);
  assert.equal(overlay.zoc.features.length, 12);
  assert.equal(overlay.engagements.features.length, 0);
  assert.equal(overlay.settlements.features.length, 4);
});

const engagement = (overrides = {}) => ({
  id: "eng-1",
  warId: "war-red-blue",
  status: "active",
  contact: { lng: -2, lat: 1 },
  zoneRadiusKm: 60,
  escalation: "battle",
  members: [
    { unitId: "red-1", owner: "Redland", side: 0, role: "engaged" },
    { unitId: "blue-1", owner: "Blueland", side: 1, role: "engaged" },
  ],
  sides: [{ owners: ["Redland"] }, { owners: ["Blueland"] }],
  ...overrides,
});

test("engagementFeatures: active engagements only, a zone ring round the contact and a contact marker with sides, members and escalation", () => {
  const world = tinyPlanetWorld({
    engagements: [
      engagement(),
      engagement({
        id: "eng-2",
        warId: "war-red-blue",
        contact: { lng: 12, lat: -4 },
        zoneRadiusKm: 40,
        escalation: "skirmish",
        members: [{ unitId: "red-2", owner: "Redland", side: 0 }],
        sides: [{ owners: ["Redland"] }, { owners: ["Blueland"] }],
      }),
      engagement({ id: "eng-ended", status: "ended", contact: { lng: 20, lat: 4 } }),
      engagement({ id: "eng-no-contact", contact: null }),
      null,
    ],
  });
  const measure = worldMeasureOf(world);
  const features = engagementFeatures(world).features;
  // Two active engagements → two zones + two contacts. The ended engagement
  // and the one without a contact point are not drawn.
  assert.equal(features.length, 4);
  assert.deepEqual(features.map((feature) => feature.id), ["eng-1:zone", "eng-1:contact", "eng-2:zone", "eng-2:contact"]);
  assert.deepEqual(features.map((feature) => feature.properties.kind), ["zone", "contact", "zone", "contact"]);
  assert.ok(features.every((feature) => feature.properties.id !== "eng-ended"));

  const zone = features.find((feature) => feature.id === "eng-1:zone");
  assert.equal(zone.geometry.type, "Polygon");
  const ring = zone.geometry.coordinates[0];
  assert.equal(ring.length, ENGAGEMENT_RING_POINTS + 1);
  assert.deepEqual(ring[0], ring[ring.length - 1]);
  // 60 km at 10 km per degree: a 6° ring; every point 60 km from the contact.
  const zoneLngs = ring.map(([lng]) => lng);
  assert.ok(Math.abs(Math.min(...zoneLngs) - (-2 - 6)) < 1e-9);
  assert.ok(Math.abs(Math.max(...zoneLngs) - (-2 + 6)) < 1e-9);
  for (const km of ringDistances(measure, ring, -2, 1)) {
    assert.ok(Math.abs(km - 60) < RING_TOLERANCE_KM, `zone point at ${km} km`);
  }
  assert.equal(zone.properties.id, "eng-1");
  assert.equal(zone.properties.engagementId, "eng-1");
  assert.equal(zone.properties.warId, "war-red-blue");
  assert.equal(zone.properties.escalation, "battle");
  assert.equal(zone.properties.zoneRadiusKm, 60);
  assert.deepEqual(zone.properties.members, ["red-1", "blue-1"]);
  assert.equal(zone.properties.memberCount, 2);
  assert.deepEqual(zone.properties.sides, [["Redland"], ["Blueland"]]);
  assert.deepEqual(zone.properties.owners, ["Redland", "Blueland"]);
  assert.equal(zone.properties.label, "Battle");

  const contact = features.find((feature) => feature.id === "eng-1:contact");
  assert.deepEqual(contact.geometry, { type: "Point", coordinates: [-2, 1] });
  assert.equal(contact.properties.id, "eng-1");
  assert.equal(contact.properties.warId, "war-red-blue");
  assert.equal(contact.properties.escalation, "battle");
  assert.deepEqual(contact.properties.members, ["red-1", "blue-1"]);
  assert.deepEqual(contact.properties.sides, [["Redland"], ["Blueland"]]);
  assert.equal(contact.properties.label, "Battle");
  assert.equal(contact.properties.contactLng, -2);
  assert.equal(contact.properties.contactLat, 1);

  const skirmish = features.find((feature) => feature.id === "eng-2:contact");
  assert.equal(skirmish.properties.label, "Skirmish");
  assert.deepEqual(skirmish.geometry.coordinates, [12, -4]);
  assert.deepEqual(ESCALATION_LABELS, { contact: "Engaged", skirmish: "Skirmish", battle: "Battle", major: "Major battle" });
});

test("engagementFeatures: a zero zone radius draws only the contact marker; fixtures with plain owners still read", () => {
  const world = tinyPlanetWorld({
    engagements: [
      engagement({ id: "eng-contact", zoneRadiusKm: 0, escalation: "contact", sides: ["Redland", "Blueland"], members: ["red-1", "blue-1"] }),
      engagement({ id: "eng-major", zoneRadiusKm: undefined, escalation: "major", members: [{ unitId: "red-1" }], sides: [{ owners: "Redland" }, { owners: "Blueland" }] }),
    ],
  });
  const features = engagementFeatures(world).features;
  assert.equal(features.length, 2, "no zone ring when zoneRadiusKm is 0/absent");
  assert.ok(features.every((feature) => feature.properties.kind === "contact"));
  const contact = features.find((feature) => feature.id === "eng-contact:contact");
  assert.equal(contact.properties.label, "Engaged");
  assert.deepEqual(contact.properties.sides, [["Redland"], ["Blueland"]]);
  assert.deepEqual(contact.properties.members, ["red-1", "blue-1"]);
  const major = features.find((feature) => feature.id === "eng-major:contact");
  assert.equal(major.properties.label, "Major battle");
  assert.deepEqual(major.properties.sides, [["Redland"], ["Blueland"]], "a single owner string still reads as one side");
  assert.equal(major.properties.zoneRadiusKm, 0);
});

test("keySettlementFeatures: one point per settlement with its resolved controller and population/administrative data", () => {
  const world = tinyPlanetWorld({
    regionOwnershipOverrides: { "RED-W": "Redland", "BLU-W": "Blueland", "RED-E": "Blueland" },
    keySettlements: {
      "BLU-W": [
        { id: "key-bluehaven", name: "Bluehaven", regionId: "BLU-W", kind: "city", city: "Bluehaven", lng: 14, lat: 2, population: 470000, administrative: true, ownerCode: "Blueland" },
      ],
      "RED-E": [
        // No explicit controller: the region's ownership override wins over the
        // settlement's ownerCode (the same resolution supply.js uses).
        { id: "key-redford", name: "Redford", regionId: "RED-E", kind: "city", city: "Redford", lng: 8, lat: -3, population: 310000, administrative: false, ownerCode: "Redland" },
      ],
      "RED-W": [
        // An explicit controller wins over everything.
        { id: "key-redport", name: "Redport", regionId: "RED-W", kind: "city", city: "Redport", lng: -8, lat: -2, population: 540000, administrative: true, ownerCode: "Redland", controller: "Kiwiland" },
        // No coordinates: not drawable, so not a feature.
        { id: "key-nowhere", name: "Nowhere", regionId: "RED-W", population: 10 },
      ],
    },
  });
  const features = keySettlementFeatures(world).features;
  assert.deepEqual(features.map((feature) => feature.id), ["key-bluehaven", "key-redford", "key-redport"]);
  const byId = new Map(features.map((feature) => [feature.properties.id, feature]));

  const bluehaven = byId.get("key-bluehaven");
  assert.deepEqual(bluehaven.geometry, { type: "Point", coordinates: [14, 2] });
  assert.equal(bluehaven.properties.name, "Bluehaven");
  assert.equal(bluehaven.properties.controller, "Blueland");
  assert.equal(bluehaven.properties.regionId, "BLU-W");
  assert.equal(bluehaven.properties.population, 470000);
  assert.equal(bluehaven.properties.administrative, true);
  assert.equal(bluehaven.properties.ownerCode, "Blueland");
  assert.equal(bluehaven.properties.kind, "city");
  assert.equal(bluehaven.properties.city, "Bluehaven");

  const redford = byId.get("key-redford");
  assert.equal(redford.properties.controller, "Blueland", "the region override resolves the controller");
  assert.equal(redford.properties.ownerCode, "Redland");
  assert.equal(redford.properties.administrative, false);
  assert.equal(redford.properties.population, 310000);

  const redport = byId.get("key-redport");
  assert.equal(redport.properties.controller, "Kiwiland", "an explicit controller wins");
  assert.deepEqual(redport.geometry.coordinates, [-8, -2]);

  // No coordinate is invented on a feature's properties.
  assert.equal(redport.properties.lng, undefined);
  assert.equal(redport.properties.lat, undefined);
});

test("keySettlementFeatures: an array-form keySettlements list is accepted, and missing registry is empty", () => {
  const world = tinyPlanetWorld({
    keySettlements: [
      { id: "key-a", name: "A", regionId: "R1", lng: 1, lat: 2, population: 100, ownerCode: "Redland" },
      { id: "key-b", name: "B", regionId: "R2", lng: 3, lat: 4, population: 200, ownerCode: "Blueland", administrative: true },
    ],
  });
  const features = keySettlementFeatures(world).features;
  assert.equal(features.length, 2);
  assert.equal(features.find((feature) => feature.id === "key-a").properties.controller, "Redland");
  assert.equal(features.find((feature) => feature.id === "key-b").properties.controller, "Blueland");

  for (const empty of [tinyPlanetWorld({ keySettlements: undefined }), tinyPlanetWorld({ keySettlements: [] }), null, undefined, {}]) {
    assert.deepEqual(keySettlementFeatures(empty), { type: "FeatureCollection", features: [] });
  }
});

test("operationalOverlayFeatures returns the three collections, honours showSettlements, and leaves the world untouched", () => {
  const world = tinyPlanetWorld({
    units: [
      unit({ id: "red-inf", maneuverClass: "infantry", lng: -4, lat: -1 }),
      unit({ id: "blue-arm", type: "armor", maneuverClass: "armour", ownerCode: "Blueland", lng: 4, lat: 1 }),
      unit({ id: "red-navy", type: "naval", maneuverClass: "naval", lng: 0, lat: 9 }),
    ],
    engagements: [engagement({ id: "eng-1", contact: { lng: 0, lat: 0 }, zoneRadiusKm: 60 })],
    keySettlements: {
      "RED-W": [{ id: "key-redport", name: "Redport", regionId: "RED-W", lng: -8, lat: -2, population: 540000, administrative: true, ownerCode: "Redland" }],
    },
  });
  const before = JSON.stringify(world);
  const overlay = operationalOverlayFeatures(world);
  assert.deepEqual(Object.keys(overlay), ["zoc", "engagements", "settlements"]);
  assert.equal(overlay.zoc.type, "FeatureCollection");
  assert.equal(overlay.engagements.type, "FeatureCollection");
  assert.equal(overlay.settlements.type, "FeatureCollection");
  assert.equal(overlay.zoc.features.length, 2, "the naval unit holds no ground");
  assert.equal(overlay.engagements.features.length, 2, "one zone and one contact");
  assert.equal(overlay.settlements.features.length, 1);
  assert.equal(overlay.settlements.features[0].properties.controller, "Redland");

  const hidden = operationalOverlayFeatures(world, { showSettlements: false });
  assert.deepEqual(hidden.settlements, { type: "FeatureCollection", features: [] });
  assert.equal(hidden.zoc.features.length, 2, "hiding settlements leaves ZoC rings showing");
  assert.equal(hidden.engagements.features.length, 2, "hiding settlements leaves engagements showing");

  // Deterministic: same input, byte-identical output; the world is unchanged.
  assert.deepEqual(operationalOverlayFeatures(world), overlay);
  assert.equal(JSON.stringify(world), before, "the input world is not mutated");

  // The rings still follow the world's own measure when called through the overlay.
  const measure = worldMeasureOf(world);
  const red = overlay.zoc.features.find((feature) => feature.properties.id === "red-inf");
  for (const km of ringDistances(measure, red.geometry.coordinates[0], -4, -1)) {
    assert.ok(Math.abs(km - 40) < RING_TOLERANCE_KM);
  }
  // An explicit measure wins over the world's.
  const explicit = zocFeatures(world, { measure: mapMeasureOf(null) });
  assert.equal(explicit.features.length, 2);
  const ringOnEarth = explicit.features.find((feature) => feature.properties.id === "red-inf").geometry.coordinates[0];
  assert.notDeepEqual(ringOnEarth, red.geometry.coordinates[0], "an explicit measure changes the ring geometry");
});

test("every feature builder tolerates an empty or missing world without throwing", () => {
  const empty = { type: "FeatureCollection", features: [] };
  for (const world of [null, undefined, {}, tinyPlanetWorld()]) {
    assert.deepEqual(zocFeatures(world), empty);
    assert.deepEqual(engagementFeatures(world), empty);
    assert.deepEqual(zocFeatures(world, { measure: mapMeasureOf(null) }), empty);
    assert.deepEqual(engagementFeatures(world, { measure: mapMeasureOf(null) }), empty);
  }
  assert.deepEqual(
    operationalOverlayFeatures(null),
    { zoc: empty, engagements: empty, settlements: empty },
  );
});
