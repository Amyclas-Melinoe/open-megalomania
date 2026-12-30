/*! Open Megalomania — fork: markerOps vs bound economy sites, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/gameState.economySiteSync.test.js
//
// Narrative markerOps (applyEventImpactsToWorld in gameState.js) applied to
// economy-bound markers: removing a marker or setting its status to "destroyed"
// destroys its ledger token; rename/update/population ops leave it alone; then
// bound markers sync ownerCode/status from the surviving tokens.
import test from "node:test";
import assert from "node:assert/strict";
import { applyEventImpactsToWorld, normalizeWorldState } from "./gameState.js";
import { buildM1Fixture } from "../engine/economy/m1Fixture.js";
import { normalizeEconomyDefinition } from "../engine/economy/definitions.js";
import { createEconomyState } from "../engine/economy/state.js";

// A real engine definition/state with two token-backed sites (so
// normalizeWorldState keeps `world.economy` through the apply), plus markers:
//   m-alpha -> site-alpha (Aland), m-beta -> site-beta (Borland),
//   m-ghost -> site-ghost (no token at all), m-fort (unbound landmark).
const baseEconomy = () => {
  const fixture = buildM1Fixture();
  const definition = normalizeEconomyDefinition({
    ...fixture.definition,
    tokens: {
      types: [{ id: "factory", label: "Factory", role: "factory", inputs: [], laborPerCapacity: 1, priority: 60 }],
      instances: [
        { id: "site-alpha", type: "factory", label: "Alpha Works", owner: "Aland", region: "reg-ali-1", capacity: 2 },
        { id: "site-beta", type: "factory", label: "Beta Works", owner: "Borland", region: "reg-bor-1", capacity: 1 },
      ],
    },
  });
  return { definition, state: createEconomyState(definition, { startDate: "2016-01-01" }) };
};

const fixtureWorld = () => {
  const { definition, state } = baseEconomy();
  return normalizeWorldState({
    economyDefinition: definition,
    economy: state,
    markers: [
      { id: "m-alpha", name: "Alpha Works", kind: "factory", ownerCode: "Aland", status: "active", lng: 2, lat: 2, economySite: { tokenId: "site-alpha", type: "factory" } },
      { id: "m-beta", name: "Beta Works", kind: "factory", ownerCode: "Borland", status: "active", lng: 22, lat: 2, economySite: { tokenId: "site-beta", type: "factory" } },
      { id: "m-ghost", name: "Ghost Works", kind: "factory", ownerCode: "Cisland", status: "active", lng: 52, lat: 2, economySite: { tokenId: "site-ghost", type: "factory" } },
      { id: "m-fort", name: "Fort", kind: "fort", ownerCode: "Aland", status: "active", lng: 5, lat: 5 },
    ],
  });
};

const applyMarkerOps = (world, markerOps) => applyEventImpactsToWorld({
  world,
  events: [{ id: "evt-markers", date: "2016-02-01", title: "Marker event", description: "test", impacts: { markerOps } }],
}).world;

const tokenIds = (world) => Object.keys(world.economy.tokens).sort();
const markerById = (world, id) => world.markers.find((marker) => marker.id === id);

test("removing an economy-bound marker destroys its token and leaves every other token alone", () => {
  const before = fixtureWorld();
  const after = applyMarkerOps(before, [{ op: "remove", markerId: "m-alpha" }]);

  assert.equal(markerById(after, "m-alpha"), undefined);
  assert.deepEqual(tokenIds(after), ["site-beta"], "site-alpha's token is gone; site-beta's stays");
  assert.equal(after.economy.tokens["site-alpha"], undefined);
  assert.equal(after.economy.tokens["site-beta"].owner, "Borland");
  assert.equal(markerById(after, "m-beta").status, "active");
  assert.equal(markerById(after, "m-fort").status, "active");
  // The input world is not mutated by the apply.
  assert.equal(markerById(before, "m-alpha").status, "active");
  assert.deepEqual(tokenIds(before).includes("site-alpha"), true);
  // Deletion durability (engine-war state.js): normalizing the returned world
  // keeps the removed definition-instance token gone rather than re-seeding it,
  // and the surviving bound markers still read from the remaining tokens.
  const roundTripped = normalizeWorldState(after);
  assert.deepEqual(tokenIds(roundTripped), ["site-beta"]);
  assert.equal(markerById(roundTripped, "m-alpha"), undefined);
  assert.equal(markerById(roundTripped, "m-ghost").status, "destroyed");
});

test("an update/destroy op that sets an economy-bound marker to destroyed destroys its token", () => {
  const before = fixtureWorld();
  const updated = applyMarkerOps(before, [{ op: "update", markerId: "m-beta", changes: { status: "destroyed" } }]);
  assert.equal(markerById(updated, "m-beta").status, "destroyed");
  assert.deepEqual(tokenIds(updated), ["site-alpha"]);

  const destroyed = applyMarkerOps(before, [{ op: "destroy", markerId: "m-alpha" }]);
  assert.equal(markerById(destroyed, "m-alpha").status, "destroyed");
  assert.deepEqual(tokenIds(destroyed), ["site-beta"]);
  assert.equal(markerById(destroyed, "m-alpha").ownerCode, "Aland");
});

test("rename, note updates, population ops and non-destroyed statuses never touch the token", () => {
  const before = fixtureWorld();
  const after = applyMarkerOps(before, [
    { op: "rename", markerId: "m-alpha", newName: "Alpha Works Renamed" },
    { op: "update", markerId: "m-alpha", changes: { note: "Still standing", status: "damaged" } },
    { op: "update", markerId: "m-beta", changes: { ownerCode: "Borland", note: "Unchanged site" } },
    { op: "population", name: "Alpha Works", population: 500 },
  ]);

  assert.deepEqual(tokenIds(after), ["site-alpha", "site-beta"]);
  assert.equal(markerById(after, "m-alpha").name, "Alpha Works Renamed");
  assert.equal(markerById(after, "m-alpha").status, "damaged");
  assert.equal(markerById(after, "m-alpha").ownerCode, "Aland");
  assert.equal(markerById(after, "m-beta").status, "active");
  assert.equal(markerById(after, "m-beta").ownerCode, "Borland");
  // The population op is still recorded for the map override as before.
  assert.equal(after.cityPopulations["alpha works"], 500);
});

test("bound markers sync ownerCode/status from their tokens after markerOps (synthetic capture, missing token)", () => {
  const before = fixtureWorld();
  // Synthetic capture: site-alpha now belongs to Borland; the map marker still says Aland.
  const captured = {
    ...before,
    economy: {
      ...before.economy,
      tokens: { ...before.economy.tokens, "site-alpha": { ...before.economy.tokens["site-alpha"], owner: "Borland" } },
    },
  };
  assert.equal(markerById(captured, "m-alpha").ownerCode, "Aland");
  assert.equal(markerById(captured, "m-ghost").status, "active");

  // Any markerOps event triggers the after-ops sync, here one touching the unbound fort.
  const after = applyMarkerOps(captured, [{ op: "update", markerId: "m-fort", changes: { note: "Held" } }]);

  assert.equal(markerById(after, "m-alpha").ownerCode, "Borland", "capture is reflected on the map");
  assert.equal(markerById(after, "m-alpha").status, "active");
  assert.equal(markerById(after, "m-beta").ownerCode, "Borland");
  assert.equal(markerById(after, "m-ghost").status, "destroyed", "bound marker with no token reads as destroyed");
  assert.equal(markerById(after, "m-ghost").ownerCode, "Cisland", "ownerCode is preserved on a missing-token marker");
  assert.equal(markerById(after, "m-fort").note, "Held");
  assert.deepEqual(tokenIds(after), ["site-alpha", "site-beta"]);
});

test("markerOps on a world without economy state still work and create no economy block", () => {
  const world = normalizeWorldState({
    markers: [
      { id: "m-only", name: "Only Marker", kind: "landmark", ownerCode: "Aland", status: "active", lng: 4, lat: 4 },
    ],
  });
  const after = applyMarkerOps(world, [{ op: "remove", markerId: "m-only" }]);
  assert.equal(after.economy, null);
  assert.deepEqual(after.markers, []);
});
