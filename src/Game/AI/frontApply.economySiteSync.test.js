/*! Open Megalomania — fork: air strikes vs bound economy sites, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/AI/frontApply.economySiteSync.test.js
//
// A structure strike in a turn (frontApply.js withAirStrikes) maps onto the
// world's markers: damaged hurts the marker only (the bound economy token
// stays), destroyed removes both the token and marks the site destroyed.
// Bound markers follow their token's owner on every applied structure strike.
import test from "node:test";
import assert from "node:assert/strict";
import { withAirStrikes } from "./frontApply.js";

const economyWorld = () => ({
  airStrikeOrders: [],
  airStrikes: [],
  countryStats: {},
  markers: [
    // Bound economy sites; m-fort's map owner is stale so the sync is visible.
    { id: "m-fort", name: "Fort Brod", kind: "fort", ownerCode: "Aland", status: "active", lng: 26.5, lat: 51, economySite: { tokenId: "site-fort", type: "fort" } },
    { id: "m-mill", name: "Brod Mill", kind: "factory", ownerCode: "Aland", status: "active", lng: 26.6, lat: 51, economySite: { tokenId: "site-mill", type: "factory" } },
    { id: "m-port", name: "Port Brod", kind: "port", ownerCode: "Borduria", status: "active", lng: 26.7, lat: 51 },
  ],
  economy: {
    tokens: {
      "site-fort": { owner: "Borduria", label: "Fort Brod", region: "reg-bor-1", type: "fort" },
      "site-mill": { owner: "Borduria", label: "Brod Mill", region: "reg-bor-1", type: "factory" },
    },
  },
});

const structureStrike = (status) => ({
  id: `air:s-${status}`,
  owner: "Aland",
  kind: "structure",
  outcome: "unopposed",
  lng: 26.5,
  lat: 51,
  marker: "m-fort",
  target: "Fort Brod",
  status,
});

const tokenIds = (world) => Object.keys(world.economy.tokens).sort();
const markerById = (world, id) => world.markers.find((marker) => marker.id === id);

test("a damaged structure strike keeps the bound economy token and syncs the marker's owner", () => {
  const before = economyWorld();
  const after = withAirStrikes(before, { airStrikes: [structureStrike("damaged")] }, { round: 3, date: "2024-03-01" });

  assert.equal(after.markers.find((marker) => marker.id === "m-fort").status, "damaged");
  assert.deepEqual(tokenIds(after), ["site-fort", "site-mill"], "the damaged site's token stays in the ledger");
  assert.equal(after.economy.tokens["site-fort"].owner, "Borduria");
  // Marker ownership/status sync: the stale ownerCode is corrected from the token,
  // the damaged status is not overwritten while the token exists, and every
  // bound marker follows its own token's owner.
  assert.equal(markerById(after, "m-fort").ownerCode, "Borduria");
  assert.equal(markerById(after, "m-mill").ownerCode, "Borduria");
  assert.equal(markerById(after, "m-mill").status, "active");
  // Unbound marker untouched; input world never mutated.
  assert.equal(markerById(after, "m-port"), markerById(before, "m-port"));
  assert.deepEqual(tokenIds(before), ["site-fort", "site-mill"], "input tokens unchanged");
  assert.equal(markerById(before, "m-fort").status, "active");
  assert.equal(markerById(before, "m-fort").ownerCode, "Aland");
});

test("a later destroying structure strike removes the damaged site's token and marks its marker destroyed", () => {
  const before = economyWorld();
  const damaged = withAirStrikes(before, { airStrikes: [structureStrike("damaged")] }, { round: 3, date: "2024-03-01" });
  assert.deepEqual(tokenIds(damaged), ["site-fort", "site-mill"]);

  const after = withAirStrikes(damaged, { airStrikes: [structureStrike("destroyed")] }, { round: 4, date: "2024-04-01" });
  assert.equal(markerById(after, "m-fort").status, "destroyed");
  assert.equal(markerById(after, "m-fort").ownerCode, "Borduria", "owner is preserved on the destroyed marker");
  assert.deepEqual(tokenIds(after), ["site-mill"], "only the bound token of the destroyed site is removed");
  assert.equal(after.economy.tokens["site-fort"], undefined);
  assert.equal(after.economy.tokens["site-mill"].owner, "Borduria", "other economy sites are untouched");
  assert.equal(markerById(after, "m-mill").status, "active");
  assert.equal(markerById(after, "m-port"), before.markers.find((marker) => marker.id === "m-port"));
  // The damaged world passed in is not mutated by the second strike.
  assert.equal(markerById(damaged, "m-fort").status, "damaged");
  assert.deepEqual(tokenIds(damaged), ["site-fort", "site-mill"]);
});

test("a destroying strike on an economy-bound marker without prior damage removes the token in one pass", () => {
  const before = economyWorld();
  const after = withAirStrikes(before, { airStrikes: [structureStrike("destroyed")] }, { round: 3, date: "2024-03-01" });
  assert.equal(markerById(after, "m-fort").status, "destroyed");
  assert.deepEqual(tokenIds(after), ["site-mill"]);
  // No prior strike synced the map: the destroyed marker keeps the owner the
  // map last showed (sync only assigns ownerCode while the token exists),
  // while the surviving bound marker still picks up its token's owner.
  assert.equal(markerById(after, "m-fort").ownerCode, "Aland");
  assert.equal(markerById(after, "m-mill").ownerCode, "Borduria");
});

test("a destroying strike on an ordinary structure leaves every economy token alone", () => {
  const before = economyWorld();
  const after = withAirStrikes(before, {
    airStrikes: [{ ...structureStrike("destroyed"), id: "air:s-port", marker: "m-port", target: "Port Brod", lng: 26.7 }],
  }, { round: 3, date: "2024-03-01" });
  assert.equal(markerById(after, "m-port").status, "destroyed");
  assert.deepEqual(tokenIds(after), ["site-fort", "site-mill"]);
  // Bound markers still sync ownership from their tokens.
  assert.equal(markerById(after, "m-fort").ownerCode, "Borduria");
});
