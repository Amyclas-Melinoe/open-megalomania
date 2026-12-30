/*! Open Historia — map world-store owner folding tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/Map/useWorldState.test.js

import test from "node:test";
import assert from "node:assert/strict";
import { deriveMapState, foldOwnerTokens, withSettledClaims } from "./useWorldState.js";

// The renderer keys surfaces, colours and labels by owner token. A save that
// holds a polity's regions under both its token and its display name must reach
// the map as one owner, exactly as gameState.normalizeWorldState reads it.

const RENAMED = { Russia: { code: "Russia", name: "Russian Federation", aliases: [] } };

test("regions stored under a polity's display name fold onto its token for the map", () => {
  const { overrides } = foldOwnerTokens({
    polityOverrides: RENAMED,
    regionOwnershipOverrides: { "RUS.1_1": "Russia", "RUS.2_1": "Russian Federation", "UKR.1_1": "Ukraine" },
  });
  assert.deepEqual(overrides, { "RUS.1_1": "Russia", "RUS.2_1": "Russia", "UKR.1_1": "Ukraine" });
});

test("claimants share the owner namespace and fold with it", () => {
  const { claimants } = foldOwnerTokens({
    polityOverrides: RENAMED,
    regionClaimants: { "UKR.5_1": ["Russian Federation", "Ukraine"] },
  });
  assert.deepEqual(claimants["UKR.5_1"], ["Russia", "Ukraine"]);
});

test("a world with nothing to fold keeps its own objects", () => {
  const state = {
    polityOverrides: RENAMED,
    regionOwnershipOverrides: { "RUS.1_1": "Russia" },
    regionClaimants: { "UKR.5_1": ["Ukraine"] },
  };
  const { overrides, claimants } = foldOwnerTokens(state);
  assert.equal(overrides, state.regionOwnershipOverrides, "same reference, so the store's change detection still holds");
  assert.equal(claimants, state.regionClaimants);
});

test("a genuinely separate polity is not folded into a namesake", () => {
  const { overrides } = foldOwnerTokens({
    polityOverrides: { ...RENAMED, "Free Siberia": { code: "Free Siberia", name: "Free Siberia", aliases: [] } },
    regionOwnershipOverrides: { "RUS.9_1": "Free Siberia" },
  });
  assert.equal(overrides["RUS.9_1"], "Free Siberia");
});

test("the map's view of claims: an ended dispute is present and empty, a live one wins, nothing settled is the same object", () => {
  const live = { a: ["X"] };
  assert.equal(withSettledClaims(live, []), live, "nothing settled: the same object, so the store's comparisons hold");
  assert.equal(withSettledClaims(live, undefined), live);
  const view = withSettledClaims(live, ["a", "b"]);
  assert.deepEqual(view, { a: ["X"], b: [] }, "the settled region is present with no claimants; the live one keeps its list");
  assert.equal(view.a, live.a);
  assert.deepEqual(live, { a: ["X"] }, "the world's own object is untouched");
});

test("the map-facing slice carries the ledger's economy and definition", () => {
  const economy = {
    tokens: { "site-1": { type: "mine", region: "RUS.1_1", capacity: 2 } },
    polities: { Russia: { treasury: 10 } },
  };
  const economyDefinition = {
    id: "modern",
    tokens: { types: [{ id: "mine", label: "Mine", role: "source", output: "metals" }], instances: [] },
  };
  const slice = deriveMapState({ markers: [], economy, economyDefinition });
  assert.equal(slice.economy, economy, "the live ledger state, same reference");
  assert.equal(slice.economyDefinition, economyDefinition, "the scenario definition, same reference");
});

test("a world without an economy exposes null for both, as before", () => {
  const slice = deriveMapState({});
  assert.equal(slice.economy, null);
  assert.equal(slice.economyDefinition, null);
  assert.equal(deriveMapState({ economy: "nope", economyDefinition: [] }).economy, null);
  assert.equal(deriveMapState({ economy: "nope", economyDefinition: [] }).economyDefinition, null);
  assert.deepEqual(deriveMapState({ economy: null, economyDefinition: null }).markers, []);
});
