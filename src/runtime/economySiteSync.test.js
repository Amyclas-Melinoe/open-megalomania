/*! Open Megalomania — fork: war-economy marker/token sync helper tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/economySiteSync.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { reconcileCommittedEconomySites, removeEconomySiteForMarker, syncEconomySiteMarkers } from "./economySiteSync.js";

const marker = (overrides = {}) => ({
  id: "m-alpha",
  name: "Alpha Works",
  kind: "factory",
  ownerCode: "Aland",
  status: "active",
  lng: 10,
  lat: 20,
  note: "Economy site",
  economySite: { tokenId: "site-alpha", type: "factory", capacity: 2 },
  ...overrides,
});

const world = () => ({
  markers: [
    marker(),
    marker({ id: "m-beta", name: "Beta Works", ownerCode: "Borland", economySite: { tokenId: "site-beta", type: "factory" } }),
    marker({ id: "m-fort", name: "Fort", kind: "fort", ownerCode: "Borland", economySite: undefined }),
  ],
  economy: {
    definitionId: "test-economy",
    ticks: 4,
    modern: {
      constructions: {
        "build-new": { id: "build-new", kind: "build", tokenId: "site-new" },
        "expand-alpha": { id: "expand-alpha", kind: "expand", tokenId: "site-alpha" },
      },
    },
    tokens: {
      "site-alpha": { owner: "Aland", label: "Alpha Works", region: "reg-ali-1", type: "factory", capacity: 2, flows: { output: 1 } },
      "site-beta": { owner: "Borland", label: "Beta Works", region: "reg-bor-1", type: "factory", capacity: 1 },
    },
  },
});

test("removeEconomySiteForMarker removes the bound token without mutating the input world", () => {
  const before = world();
  const snapshot = JSON.stringify(before);
  const after = removeEconomySiteForMarker(before, before.markers[0]);

  assert.notEqual(after, before);
  assert.notEqual(after.economy, before.economy);
  assert.notEqual(after.economy.tokens, before.economy.tokens);
  assert.deepEqual(Object.keys(after.economy.tokens), ["site-beta"]);
  assert.equal("site-alpha" in after.economy.tokens, false);
  assert.equal("site-alpha" in before.economy.tokens, true, "input tokens are untouched");
  assert.equal(JSON.stringify(before), snapshot, "nothing in the input world changed");
  // Everything else is copied through: other economy fields, other tokens, markers.
  assert.equal(after.economy.ticks, 4);
  assert.equal(after.economy.definitionId, "test-economy");
  assert.equal(after.markers, before.markers);
  // Modern constructions targeting the removed token are left to the engine's
  // lost-target path (normalizeEconomyState drops them; modernTick reports lost).
  assert.deepEqual(after.economy.modern, before.economy.modern);
  assert.deepEqual(after.economy.modern.constructions["expand-alpha"], before.economy.modern.constructions["expand-alpha"]);
});

test("removeEconomySiteForMarker is a no-op with no economy state, no binding, or a missing token", () => {
  const before = world();
  assert.equal(removeEconomySiteForMarker(before, before.markers[2]), before, "unbound marker");
  assert.equal(removeEconomySiteForMarker(before, { id: "x", economySite: { tokenId: "site-nope" } }), before, "unknown token");
  assert.equal(removeEconomySiteForMarker(before, { id: "x" }), before, "no economySite");
  assert.equal(removeEconomySiteForMarker(before, null), before);
  const noEconomy = { markers: [] };
  assert.equal(removeEconomySiteForMarker(noEconomy, before.markers[0]), noEconomy, "no economy state");
  const nullEconomy = { markers: [], economy: null };
  assert.equal(removeEconomySiteForMarker(nullEconomy, before.markers[0]), nullEconomy);
  assert.equal(removeEconomySiteForMarker(null, before.markers[0]), null);
  // Tokens absent from an economy state is still a no-op.
  const noTokens = { markers: before.markers, economy: { ticks: 1 } };
  assert.equal(removeEconomySiteForMarker(noTokens, before.markers[0]), noTokens);
  // Removing the final token leaves an empty tokens record, not a deleted block.
  const one = { markers: before.markers, economy: { tokens: { "site-alpha": before.economy.tokens["site-alpha"] } } };
  const emptied = removeEconomySiteForMarker(one, before.markers[0]);
  assert.deepEqual(emptied.economy.tokens, {});
  assert.equal(one.economy.tokens["site-alpha"] !== undefined, true);
});

test("syncEconomySiteMarkers mirrors token ownership onto bound markers after a capture and leaves the rest alone", () => {
  const before = world();
  const snapshot = JSON.stringify(before);
  // Synthetic capture: site-alpha now belongs to Borland while the marker still
  // says Aland; site-beta's marker already matches its token.
  const captured = {
    ...before,
    economy: {
      ...before.economy,
      tokens: {
        ...before.economy.tokens,
        "site-alpha": { ...before.economy.tokens["site-alpha"], owner: "Borland", occupiedBy: "Aland" },
      },
    },
  };
  const after = syncEconomySiteMarkers(captured);

  assert.notEqual(after, captured);
  assert.equal(after.markers.find((m) => m.id === "m-alpha").ownerCode, "Borland");
  assert.equal(after.markers.find((m) => m.id === "m-alpha").status, "active", "status stays unless the token is gone");
  assert.equal(after.markers.find((m) => m.id === "m-beta").ownerCode, "Borland");
  // Unchanged markers and every unrelated field keep their identity/values.
  assert.equal(after.markers.find((m) => m.id === "m-fort"), before.markers.find((m) => m.id === "m-fort"));
  assert.equal(after.markers.find((m) => m.id === "m-beta"), captured.markers.find((m) => m.id === "m-beta"), "an unchanged bound marker is not cloned");
  assert.deepEqual({ ...after.markers.find((m) => m.id === "m-alpha"), ownerCode: "Aland" }, before.markers.find((m) => m.id === "m-alpha"));
  const capturedSnapshot = JSON.stringify(captured);
  syncEconomySiteMarkers(captured);
  assert.equal(JSON.stringify(captured), capturedSnapshot, "input is not mutated");
  assert.equal(after.economy, captured.economy, "the ledger state is shared, never rewritten");
  assert.equal(snapshot, JSON.stringify(before));
});

test("syncEconomySiteMarkers marks bound markers destroyed when their token is missing, keeping damaged ones while it exists", () => {
  const base = world();
  const damaged = {
    ...base,
    markers: base.markers.map((m) => (m.id === "m-alpha" ? { ...m, status: "damaged" } : m)),
  };
  // Token exists: a damaged marker stays damaged (and its owner syncs).
  const kept = syncEconomySiteMarkers({
    ...damaged,
    economy: { ...damaged.economy, tokens: { ...damaged.economy.tokens, "site-alpha": { ...damaged.economy.tokens["site-alpha"], owner: "Borland" } } },
  });
  assert.equal(kept.markers.find((m) => m.id === "m-alpha").status, "damaged");
  assert.equal(kept.markers.find((m) => m.id === "m-alpha").ownerCode, "Borland");

  // Token removed: the bound marker becomes destroyed, preserving its owner and fields.
  const removed = removeEconomySiteForMarker(base, base.markers[0]);
  const after = syncEconomySiteMarkers(removed);
  const gone = after.markers.find((m) => m.id === "m-alpha");
  assert.equal(gone.status, "destroyed");
  assert.equal(gone.ownerCode, "Aland");
  assert.deepEqual(gone.economySite, base.markers[0].economySite);
  assert.equal(gone.name, "Alpha Works");
  assert.equal(after.markers.find((m) => m.id === "m-beta").status, "active");
  assert.equal(after.markers.find((m) => m.id === "m-fort"), base.markers.find((m) => m.id === "m-fort"));

  // Token missing while the marker was still active (hand-edited save / defeated site).
  const missing = syncEconomySiteMarkers({
    markers: base.markers,
    economy: { ...base.economy, tokens: { "site-beta": base.economy.tokens["site-beta"] } },
  });
  assert.equal(missing.markers.find((m) => m.id === "m-alpha").status, "destroyed");
  assert.equal(missing.markers.find((m) => m.id === "m-beta").status, "active");
});

test("syncEconomySiteMarkers is a no-op without economy state and when nothing changed; empty owner keeps ownerCode", () => {
  const base = world();
  const noEconomy = { markers: base.markers };
  assert.equal(syncEconomySiteMarkers(noEconomy), noEconomy);
  const emptyMarkers = { ...base, markers: [] };
  assert.equal(syncEconomySiteMarkers(emptyMarkers), emptyMarkers);

  const aligned = world();
  assert.equal(syncEconomySiteMarkers(aligned), aligned, "already in sync -> same world reference");

  const ownerless = {
    markers: base.markers,
    economy: { ...base.economy, tokens: { ...base.economy.tokens, "site-alpha": { ...base.economy.tokens["site-alpha"], owner: "" } } },
  };
  const after = syncEconomySiteMarkers(ownerless);
  assert.equal(after.markers.find((m) => m.id === "m-alpha").ownerCode, "Aland", "an ownerless token does not wipe the map owner");
  assert.equal(after, ownerless, "nothing changed -> same world reference");
});

test("the two helpers compose: strike-destroy -> remove -> sync leaves only the struck site destroyed", () => {
  const base = world();
  const struck = base.markers.find((m) => m.id === "m-alpha");
  const removed = removeEconomySiteForMarker(base, struck);
  const synced = syncEconomySiteMarkers({ ...removed, markers: removed.markers.map((m) => (m.id === "m-alpha" ? { ...m, status: "destroyed" } : m)) });
  assert.deepEqual(Object.keys(synced.economy.tokens), ["site-beta"]);
  assert.equal(synced.markers.find((m) => m.id === "m-alpha").status, "destroyed");
  assert.equal(synced.markers.find((m) => m.id === "m-beta").status, "active");
  assert.equal(synced.markers.find((m) => m.id === "m-fort").status, "active");
});

test("reconcileCommittedEconomySites keeps hook-removed tokens gone while preserving tokens the ledger built", () => {
  const base = world();
  const afterHooks = {
    ...removeEconomySiteForMarker(base, base.markers[0]),
    markers: base.markers.map((m) => (m.id === "m-alpha" ? { ...m, status: "destroyed" } : m)),
  };
  const committed = {
    ...base,
    economy: {
      ...base.economy,
      tokens: { ...base.economy.tokens, "site-new": { owner: "Aland", label: "New Works", region: "reg-ali-2" } },
    },
  };
  const reconciled = reconcileCommittedEconomySites(committed, base, afterHooks);
  assert.notEqual(reconciled, committed);
  assert.deepEqual(Object.keys(reconciled.economy.tokens).sort(), ["site-beta", "site-new"]);
  assert.equal("site-alpha" in reconciled.economy.tokens, false);
  assert.equal(reconciled.markers.find((m) => m.id === "m-alpha").status, "destroyed");
  assert.equal(reconciled.markers.find((m) => m.id === "m-beta").ownerCode, "Borland");
  assert.equal(reconciled.markers.find((m) => m.id === "m-fort"), base.markers.find((m) => m.id === "m-fort"));
  assert.equal("site-alpha" in committed.economy.tokens, true, "committed input is not mutated");

  // Nothing was removed before the commit -> the committed world is returned as-is.
  assert.equal(reconcileCommittedEconomySites(committed, base, base), committed);
  // Instances where the committed world has no economy state (or no tokens) are no-ops.
  const noEconomy = { markers: base.markers };
  assert.equal(reconcileCommittedEconomySites(noEconomy, base, afterHooks), noEconomy);
  const noTokens = { ...base, economy: { ticks: 2 } };
  assert.equal(reconcileCommittedEconomySites(noTokens, base, afterHooks), noTokens);
  // No hook-removed base tokens -> no-op even with a brand new token in the commit.
  const builtOnly = reconcileCommittedEconomySites({
    ...base,
    economy: { ...base.economy, tokens: { ...base.economy.tokens, "site-new": { owner: "Aland" } } },
  }, base, base);
  assert.equal("site-new" in builtOnly.economy.tokens, true);
});

test("syncEconomySiteMarkers follows token controller and capturedBy after a Stage 3 capture, without touching legacy markers", () => {
  const before = world();
  // site-alpha was captured by Borland (Stage 3: owner = controller = captor);
  // site-beta's token has no controller field (legacy path) and keeps the
  // marker's controller untouched.
  const captured = {
    ...before,
    markers: before.markers.map((m) => (m.id === "m-beta" ? { ...m, controller: "Borland", capturedBy: "Borland" } : m)),
    economy: {
      ...before.economy,
      tokens: {
        ...before.economy.tokens,
        "site-alpha": {
          ...before.economy.tokens["site-alpha"],
          owner: "Borland",
          explicitOwner: true,
          controller: "Borland",
          capturedBy: "Borland",
        },
      },
    },
  };
  const after = syncEconomySiteMarkers(captured);
  const alpha = after.markers.find((m) => m.id === "m-alpha");
  assert.equal(alpha.ownerCode, "Borland", "marker owner follows the token owner");
  assert.equal(alpha.controller, "Borland", "marker controller follows the token controller");
  assert.equal(alpha.status, "active");
  assert.equal(alpha.name, "Alpha Works");
  assert.deepEqual(alpha.economySite, before.markers[0].economySite);
  // site-beta's token has no controller field: its marker keeps the existing
  // controller and keeps the ownerCode that already matches the token owner.
  const beta = after.markers.find((m) => m.id === "m-beta");
  assert.equal(beta.ownerCode, "Borland");
  assert.equal(beta.controller, "Borland");
  // The marker with no controller token keeps no controller key added.
  const fort = after.markers.find((m) => m.id === "m-fort");
  assert.equal(fort, before.markers.find((m) => m.id === "m-fort"));
  // A token with no controller leaves an existing marker controller alone.
  const legacy = {
    ...before,
    markers: before.markers.map((m) => (m.id === "m-alpha" ? { ...m, controller: "Cisland" } : m)),
  };
  const legacyAfter = syncEconomySiteMarkers(legacy);
  assert.equal(legacyAfter.markers.find((m) => m.id === "m-alpha").controller, "Cisland");
  assert.equal(syncEconomySiteMarkers(after), after, "idempotent");
});
