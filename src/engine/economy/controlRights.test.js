/*! Open Megalomania — fork: economy control-rights reconciliation tests (Stage 3), 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// Synthetic Emutopia-shaped world (keys, polities, economy tokens, economy-site
// markers, a non-key port) driven through the lead's `applyCaptureControl` so
// the tests exercise the real capture → reconciliation pipeline:
//   - first run initializes without transfer;
//   - capturing one key of a multi-key region contests it: that key's bound
//     tokens and proportional population move, the defender keeps its sites;
//   - completing the key set sweeps the remaining tokens in the region;
//   - recapture returns tokens and population through the same comparisons;
//   - an ordinary site / port enclave moves only its bound token (no population);
//   - missing/null economy is a no-op that still records applied state;
//   - the second call is idempotent; save round-trips and state normalization
//     keep `controlRights` and the tokens' controller/capturedBy metadata.
import test from "node:test";
import assert from "node:assert/strict";
import {
  CONTROL_RIGHTS_LIMITS,
  controlRightsSummary,
  normalizeControlRights,
  reconcileControlRights,
} from "./controlRights.js";
import { applyCaptureControl, recomputeRegionControl } from "../../runtime/regionControl.js";
import { buildMapFacts } from "../map/mapFacts.js";
import { SYNTHETIC_WORLD, syntheticRegionsFeatureCollection, buildSyntheticEconomyDefinition } from "../map/syntheticMap.js";
import { normalizeEconomyDefinition } from "./definitions.js";
import { createEconomyState, normalizeEconomyState } from "./state.js";

const makeWorld = () => {
  const raw = {
    keySettlements: {
      "EMU-NSW": [
        { id: "key-canberra", name: "Canberra", regionId: "EMU-NSW", kind: "city", city: "Canberra", lng: 149.13, lat: -35.28, population: 100000, administrative: true, ownerCode: "Emutopia" },
        { id: "key-sydney", name: "Sydney", regionId: "EMU-NSW", kind: "city", city: "Sydney", lng: 151.2, lat: -33.87, population: 200000, administrative: false, ownerCode: "Emutopia" },
      ],
      "EMU-WA": [
        { id: "key-perth", name: "Perth", regionId: "EMU-WA", kind: "city", city: "Perth", lng: 115.86, lat: -31.95, population: 300000, administrative: true, ownerCode: "Emutopia" },
      ],
      "KIW-WB": [
        { id: "key-hamilton", name: "Hamilton", regionId: "KIW-WB", kind: "city", city: "Hamilton", lng: 175.28, lat: -37.79, population: 150000, administrative: true, ownerCode: "Kiwiland" },
        { id: "key-tauranga", name: "Tauranga", regionId: "KIW-WB", kind: "city", city: "Tauranga", lng: 176.17, lat: -37.69, population: 50000, administrative: false, ownerCode: "Kiwiland" },
      ],
    },
    regionOwnershipOverrides: {
      "EMU-NSW": "Emutopia",
      "EMU-WA": "Emutopia",
      "KIW-WB": "Kiwiland",
      "EMU-NT": "Emutopia",
    },
    markers: [
      { id: "marker-office-canberra", name: "Canberra Office", kind: "office district", ownerCode: "Emutopia", status: "active", regionId: "EMU-NSW", lng: 149.13, lat: -35.28, economySite: { tokenId: "tok-canberra-office" } },
      { id: "marker-office-sydney", name: "Sydney Office", kind: "office district", ownerCode: "Emutopia", status: "active", regionId: "EMU-NSW", lng: 151.2, lat: -33.87, economySite: { tokenId: "tok-sydney-office" } },
      { id: "marker-plant-sydney", name: "Sydney Plant", kind: "factory", ownerCode: "Emutopia", status: "active", regionId: "EMU-NSW", lng: 151.15, lat: -33.9, economySite: { tokenId: "tok-sydney-plant" } },
      { id: "marker-site-wa-plant", name: "Perth Plant", kind: "factory", ownerCode: "Emutopia", status: "active", regionId: "EMU-WA", lng: 116.0, lat: -31.8, economySite: { tokenId: "tok-wa-plant" } },
      { id: "marker-port-darwin", name: "Port of Darwin", kind: "port", ownerCode: "Emutopia", status: "active", regionId: "EMU-NT", lng: 130.86, lat: -12.44 },
      { id: "marker-office-hamilton", name: "Hamilton Office", kind: "office district", ownerCode: "Kiwiland", status: "active", regionId: "KIW-WB", lng: 175.28, lat: -37.79, economySite: { tokenId: "tok-hamilton-office" } },
    ],
    economy: {
      tokens: {
        "tok-canberra-office": { type: "office", label: "Canberra Office", owner: "Emutopia", explicitOwner: true, region: "EMU-NSW", capacity: 10, links: ["link-a"] },
        "tok-sydney-office": { type: "office", label: "Sydney Office", owner: "Emutopia", explicitOwner: true, region: "EMU-NSW", capacity: 20, links: [] },
        "tok-sydney-plant": { type: "factory", label: "Sydney Plant", owner: "Emutopia", explicitOwner: true, region: "EMU-NSW", capacity: 5, links: [] },
        "tok-wa-plant": { type: "factory", label: "Perth Plant", owner: "Emutopia", explicitOwner: true, region: "EMU-WA", capacity: 7, links: ["link-wa"] },
        "tok-hamilton-office": { type: "office", label: "Hamilton Office", owner: "Kiwiland", explicitOwner: true, region: "KIW-WB", capacity: 15, links: [] },
        // Third-party facility with no marker: its nearest key is the regional
        // administrative key (Canberra) and it is not on either belligerent's
        // side, so only a full region-control sweep moves it.
        "tok-nsw-depot": { type: "factory", label: "NSW Depot", owner: "Kaguland", explicitOwner: true, region: "EMU-NSW", capacity: 2, links: [] },
      },
      polities: {
        Emutopia: { population: 900000, stocks: { metals: 10 }, treasury: 100 },
        Kiwiland: { population: 250000, stocks: { metals: 5 }, treasury: 50 },
        Kaguland: { population: 40000, stocks: {}, treasury: 10 },
        "Cassowary Rebels": { population: 5000, stocks: {}, treasury: 0 },
      },
    },
  };
  // The lead's normalizer/recompute supplies regionControl, ownership and
  // sovereignty overrides for the authored world.
  return recomputeRegionControl(raw).world;
};

const capture = (world, targetId, captor) => {
  const result = applyCaptureControl(world, {
    targetId,
    captor,
    byUnitId: `unit-${captor}`,
    date: "2031-01-05",
    round: 2,
  });
  assert.ok(result.change, `capture of ${targetId} by ${captor} must produce a change`);
  return result.world;
};

const expectTokenMoved = (world, tokenId, controller) => {
  const token = world.economy.tokens[tokenId];
  assert.equal(token.owner, controller, `${tokenId} owner`);
  assert.equal(token.explicitOwner, true, `${tokenId} explicitOwner`);
  assert.equal(token.controller, controller, `${tokenId} controller`);
  assert.equal(token.capturedBy, controller, `${tokenId} capturedBy`);
  return token;
};

// ---------------------------------------------------------------------------
// First run / initialization
// ---------------------------------------------------------------------------

test("first run initializes controlRights from the current controllers with no transfer and never mutates the input", () => {
  const world = makeWorld();
  const snapshot = JSON.stringify(world);
  const out = reconcileControlRights(world, { date: "2031-01-01", round: 1 });
  assert.equal(JSON.stringify(world), snapshot, "the input world is untouched");
  assert.deepEqual(out.controlRights, {
    version: 1,
    keys: { "key-canberra": "Emutopia", "key-hamilton": "Kiwiland", "key-perth": "Emutopia", "key-sydney": "Emutopia", "key-tauranga": "Kiwiland" },
    sites: {
      "marker-office-canberra": "Emutopia",
      "marker-office-hamilton": "Kiwiland",
      "marker-office-sydney": "Emutopia",
      "marker-port-darwin": "Emutopia",
      "marker-plant-sydney": "Emutopia",
      "marker-site-wa-plant": "Emutopia",
    },
    regions: { "EMU-NSW": "Emutopia", "EMU-NT": "Emutopia", "EMU-WA": "Emutopia", "KIW-WB": "Kiwiland" },
  });
  assert.deepEqual(out.economy, world.economy, "no token or population moves on first run");
  assert.deepEqual(normalizeControlRights(world), out.controlRights, "normalize derives the same baseline from the current controllers");
  assert.deepEqual(out.controlRights, reconcileControlRights(world).controlRights, "deterministic");
});

test("a capture before the first ever reconciliation initializes without transfer (first run never moves rights)", () => {
  const captured = capture(makeWorld(), "key-sydney", "Kiwiland");
  const first = reconcileControlRights(captured);
  assert.deepEqual(first.economy, captured.economy, "no transfer on the initializing run");
  assert.equal(first.controlRights.keys["key-sydney"], "Kiwiland");
  assert.equal(first.controlRights.regions["EMU-NSW"], "contested");
  assert.equal(first.controlRights.sites["marker-office-sydney"], "Kiwiland");
});

// ---------------------------------------------------------------------------
// Key capture: contested region, proportional population, bound tokens
// ---------------------------------------------------------------------------

test("capturing one key of a multi-key region contests it: moves that key's bound tokens and population share, defender keeps its sites", () => {
  const initial = reconcileControlRights(makeWorld());
  const captured = capture(initial, "key-sydney", "Kiwiland");
  assert.equal(captured.regionControl["EMU-NSW"].contested, true, "Sydney fell while Canberra still holds for Emutopia");
  const out = reconcileControlRights(captured, { date: "2031-01-05", round: 2 });
  assert.notEqual(out, captured, "returns a new world");
  assert.equal(captured.economy.tokens["tok-sydney-office"].owner, "Emutopia", "input tokens are not mutated");

  // Population: Emutopia held Canberra 100k + Sydney 200k + Perth 300k = 600k
  // before the change; Sydney's share is 200k/600k = 1/3 → round(900,000 × 1/3).
  assert.equal(out.economy.polities.Emutopia.population, 600000);
  assert.equal(out.economy.polities.Kiwiland.population, 550000);
  assert.equal(out.economy.polities.Kaguland.population, 40000);
  assert.equal(out.economy.polities["Cassowary Rebels"].population, 5000);

  // Both tokens bound to the captured key (nearest key = Sydney) move.
  const office = expectTokenMoved(out, "tok-sydney-office", "Kiwiland");
  assert.equal(office.capacity, 20, "other token fields are kept");
  assert.equal(office.type, "office");
  expectTokenMoved(out, "tok-sydney-plant", "Kiwiland");

  // Defender's site near Canberra and the third-party depot stay put while contested.
  assert.equal(out.economy.tokens["tok-canberra-office"].owner, "Emutopia");
  assert.equal(out.economy.tokens["tok-canberra-office"].controller, undefined);
  assert.equal(out.economy.tokens["tok-canberra-office"].capturedBy, undefined);
  assert.equal(out.economy.tokens["tok-nsw-depot"].owner, "Kaguland");
  assert.equal(out.economy.tokens["tok-nsw-depot"].controller, undefined);
  // Other regions are untouched.
  assert.equal(out.economy.tokens["tok-wa-plant"].owner, "Emutopia");
  assert.equal(out.economy.tokens["tok-hamilton-office"].owner, "Kiwiland");

  // Applied state records the split.
  assert.equal(out.controlRights.keys["key-sydney"], "Kiwiland");
  assert.equal(out.controlRights.keys["key-canberra"], "Emutopia");
  assert.equal(out.controlRights.regions["EMU-NSW"], "contested");
  assert.equal(out.controlRights.sites["marker-office-sydney"], "Kiwiland");
  assert.equal(out.controlRights.sites["marker-plant-sydney"], "Kiwiland");
  assert.equal(out.controlRights.sites["marker-office-canberra"], "Emutopia");
});

// ---------------------------------------------------------------------------
// Full region control: sweep remaining tokens (and remaining key populations)
// ---------------------------------------------------------------------------

test("completing the key set moves the region to the captor and sweeps remaining tokens in the region", () => {
  const initial = reconcileControlRights(makeWorld());
  const contested = reconcileControlRights(capture(initial, "key-sydney", "Kiwiland"), { round: 2 });
  const captured = capture(contested, "key-canberra", "Kiwiland");
  assert.equal(captured.regionControl["EMU-NSW"].contested, false);
  assert.equal(captured.regionControl["EMU-NSW"].controller, "Kiwiland");
  const out = reconcileControlRights(captured, { date: "2031-01-10", round: 3 });

  // Before this change Emutopia held Canberra 100k + Perth 300k = 400k;
  // Canberra's share is 100k/400k = 1/4 → round(600,000 × 1/4) = 150,000.
  assert.equal(out.economy.polities.Emutopia.population, 450000);
  assert.equal(out.economy.polities.Kiwiland.population, 700000);

  // The newly captured key's site moves individually.
  expectTokenMoved(out, "tok-canberra-office", "Kiwiland");
  assert.equal(out.economy.tokens["tok-canberra-office"].links[0], "link-a", "links survive the move");
  // Tokens bound to the earlier key stay with the captor.
  expectTokenMoved(out, "tok-sydney-office", "Kiwiland");
  expectTokenMoved(out, "tok-sydney-plant", "Kiwiland");
  // The third-party depot was not moved by the key rule (not on Emutopia's
  // side) — full region control sweeps it to the controlling polity.
  const depot = expectTokenMoved(out, "tok-nsw-depot", "Kiwiland");
  assert.equal(depot.capacity, 2);

  // Every ordinary site in the region is now recorded for Kiwiland; other
  // regions keep their controllers.
  for (const id of ["marker-office-canberra", "marker-office-sydney", "marker-plant-sydney"]) {
    assert.equal(out.controlRights.sites[id], "Kiwiland", `site ${id}`);
  }
  assert.equal(out.controlRights.regions["EMU-NSW"], "Kiwiland");
  assert.equal(out.controlRights.regions["EMU-WA"], "Emutopia");
  assert.equal(out.controlRights.regions["KIW-WB"], "Kiwiland");
  assert.equal(out.economy.tokens["tok-wa-plant"].owner, "Emutopia");
});

// ---------------------------------------------------------------------------
// Recapture reverses through the same comparisons
// ---------------------------------------------------------------------------

test("recapturing the key reverses the transfer and restores the region to the defender", () => {
  const initial = reconcileControlRights(makeWorld());
  const contested = reconcileControlRights(capture(initial, "key-sydney", "Kiwiland"), { round: 2 });
  const recapturedWorld = capture(contested, "key-sydney", "Emutopia");
  assert.equal(recapturedWorld.regionControl["EMU-NSW"].contested, false);
  assert.equal(recapturedWorld.regionControl["EMU-NSW"].controller, "Emutopia");
  const out = reconcileControlRights(recapturedWorld, { date: "2031-01-08", round: 3 });

  // Kiwiland held Sydney 200k + Hamilton 150k + Tauranga 50k = 400k before the
  // recapture; Sydney's share is 1/2 → round(550,000 × 1/2) = 275,000 back.
  assert.equal(out.economy.polities.Kiwiland.population, 275000);
  assert.equal(out.economy.polities.Emutopia.population, 875000);

  expectTokenMoved(out, "tok-sydney-office", "Emutopia");
  expectTokenMoved(out, "tok-sydney-plant", "Emutopia");
  // The defender's never-lost site is untouched; the swept depot follows the
  // region controller back to Emutopia (full control sweep).
  assert.equal(out.economy.tokens["tok-canberra-office"].owner, "Emutopia");
  assert.equal(out.economy.tokens["tok-canberra-office"].controller, undefined);
  expectTokenMoved(out, "tok-nsw-depot", "Emutopia");

  for (const id of ["marker-office-canberra", "marker-office-sydney", "marker-plant-sydney"]) {
    assert.equal(out.controlRights.sites[id], "Emutopia", `site ${id}`);
  }
  assert.equal(out.controlRights.keys["key-sydney"], "Emutopia");
  assert.equal(out.controlRights.regions["EMU-NSW"], "Emutopia");
  // The nominal sovereign of the region never changed.
  assert.equal(out.keySettlements["EMU-NSW"][1].ownerCode, "Emutopia");
});

// ---------------------------------------------------------------------------
// Ordinary site and port enclave captures
// ---------------------------------------------------------------------------

test("an ordinary site enclave moves only its bound token and never moves population", () => {
  const initial = reconcileControlRights(makeWorld());
  const captured = capture(initial, "marker-site-wa-plant", "Kiwiland");
  assert.equal(captured.regionControl["EMU-WA"].controller, "Emutopia", "region control is unchanged by a site capture");
  const out = reconcileControlRights(captured, { date: "2031-01-06", round: 2 });

  assert.deepEqual(out.economy.polities, initial.economy.polities, "no population moves for an ordinary site");
  const token = expectTokenMoved(out, "tok-wa-plant", "Kiwiland");
  assert.equal(token.capacity, 7, "other fields kept");
  assert.equal(token.region, "EMU-WA", "the token stays in its region");
  assert.deepEqual(token.links, ["link-wa"]);
  // Everything else is untouched.
  assert.equal(out.economy.tokens["tok-canberra-office"].owner, "Emutopia");
  assert.equal(out.economy.tokens["tok-sydney-office"].owner, "Emutopia");
  assert.equal(out.controlRights.keys["key-perth"], "Emutopia");
  assert.equal(out.controlRights.regions["EMU-WA"], "Emutopia");
  assert.equal(out.controlRights.sites["marker-site-wa-plant"], "Kiwiland");
});

test("a captured non-key port is recorded in the applied state and has no token or population effect", () => {
  const initial = reconcileControlRights(makeWorld());
  const captured = capture(initial, "marker-port-darwin", "Kiwiland");
  assert.equal(captured.markers.find((marker) => marker.id === "marker-port-darwin").controller, "Kiwiland");
  const out = reconcileControlRights(captured, { date: "2031-01-06", round: 2 });
  assert.deepEqual(out.economy, initial.economy, "a port has no bound token and moves no people");
  assert.equal(out.controlRights.sites["marker-port-darwin"], "Kiwiland");
  assert.equal(out.controlRights.regions["EMU-NT"], "Emutopia", "a no-key region cannot change control");
});

// ---------------------------------------------------------------------------
// Idempotency, missing economy, summary, save round-trip
// ---------------------------------------------------------------------------

test("the second call is idempotent and does not clone the economy again", () => {
  const initial = reconcileControlRights(makeWorld());
  const out = reconcileControlRights(capture(initial, "key-sydney", "Kiwiland"), { round: 2 });
  const snapshot = JSON.stringify(out);
  const again = reconcileControlRights(out, { round: 2 });
  assert.deepEqual(again, out);
  assert.equal(JSON.stringify(again), snapshot);
  assert.equal(again.economy, out.economy, "no transfer means the economy reference is shared, not rewritten");
  assert.equal(again.controlRights.version, 1);
  // A third call with a different date/round is still the same state.
  const third = reconcileControlRights(again, { date: "2031-02-01", round: 9 });
  assert.deepEqual(third, out);
});

test("a world with no economy (Tiny Planet, before the first ledger tick) is a no-op that still records applied state", () => {
  const initialized = reconcileControlRights(makeWorld());
  const captured = capture(initialized, "key-perth", "Kiwiland");
  assert.equal(captured.regionControl["EMU-WA"].controller, "Kiwiland");

  const nullEconomy = { ...captured, economy: null };
  const outNull = reconcileControlRights(nullEconomy, { date: "2031-01-05", round: 2 });
  assert.equal(outNull.economy, null, "economy stays null");
  assert.equal(outNull.controlRights.keys["key-perth"], "Kiwiland");
  assert.equal(outNull.controlRights.regions["EMU-WA"], "Kiwiland");

  const absentEconomy = { ...captured };
  delete absentEconomy.economy;
  const outAbsent = reconcileControlRights(absentEconomy);
  assert.equal("economy" in outAbsent, false, "an absent economy stays absent");
  assert.equal(outAbsent.controlRights.keys["key-perth"], "Kiwiland");

  // Economy with tokens but no polities: tokens move, the population step is 0.
  const tokensOnly = { ...captured, economy: { tokens: captured.economy.tokens } };
  const outTokens = reconcileControlRights(tokensOnly, { round: 2 });
  expectTokenMoved(outTokens, "tok-wa-plant", "Kiwiland");
  assert.equal(outTokens.economy.polities, undefined);
});

test("controlRightsSummary reports controlled/contested regions and captured keys and sites", () => {
  const initial = reconcileControlRights(makeWorld());
  const quiet = controlRightsSummary(initial);
  assert.equal(quiet.summaryText, "", "nothing to say before any capture");
  assert.deepEqual(quiet.counts, {
    regions: 4, controlled: 4, contested: 0, capturedRegions: 0,
    keys: 5, capturedKeys: 0, sites: 6, capturedSites: 0,
  });
  assert.equal(quiet.capturedKeys.length, 0);
  assert.equal(quiet.capturedSites.length, 0);

  const contested = reconcileControlRights(capture(initial, "key-sydney", "Kiwiland"), { round: 2 });
  const summary = controlRightsSummary(contested);
  assert.equal(summary.counts.contested, 1);
  assert.equal(summary.counts.capturedRegions, 1);
  assert.equal(summary.counts.capturedKeys, 1);
  assert.equal(summary.counts.capturedSites, 2);
  const nsw = summary.regions.find((row) => row.regionId === "EMU-NSW");
  assert.equal(nsw.state, "contested");
  assert.equal(nsw.contested, true);
  assert.equal(nsw.controller, "");
  assert.equal(nsw.captured, true);
  assert.equal(nsw.sovereignty, "Emutopia");
  assert.deepEqual(nsw.keyHolders, { "key-canberra": "Emutopia", "key-sydney": "Kiwiland" });
  assert.deepEqual(nsw.keys.map((key) => [key.id, key.controller, key.captured]), [
    ["key-canberra", "Emutopia", false],
    ["key-sydney", "Kiwiland", true],
  ]);
  assert.deepEqual(summary.capturedKeys.map((key) => [key.id, key.controller]), [["key-sydney", "Kiwiland"]]);
  assert.deepEqual(summary.capturedSites.map((site) => [site.markerId, site.controller, site.siteKind]), [
    ["marker-office-sydney", "Kiwiland", "economy"],
    ["marker-plant-sydney", "Kiwiland", "economy"],
  ]);
  assert.match(summary.summaryText, /Contested: EMU-NSW/);
  assert.match(summary.summaryText, /Captured keys: Sydney: Kiwiland/);
  assert.match(summary.summaryText, /Captured sites: Sydney Office: Kiwiland/);

  // Full control: the region is captured (controller != sovereign) and every
  // site in it is recorded for the captor.
  const full = reconcileControlRights(capture(contested, "key-canberra", "Kiwiland"), { round: 3 });
  const fullSummary = controlRightsSummary(full);
  const nswFull = fullSummary.regions.find((row) => row.regionId === "EMU-NSW");
  assert.equal(nswFull.state, "controlled");
  assert.equal(nswFull.controller, "Kiwiland");
  assert.equal(nswFull.administeringPolity, "Kiwiland");
  assert.equal(nswFull.sovereignty, "Emutopia");
  assert.equal(nswFull.captured, true);
  assert.deepEqual(fullSummary.capturedSites.map((site) => site.markerId), ["marker-office-canberra", "marker-office-sydney", "marker-plant-sydney"]);
  assert.equal(fullSummary.counts.capturedKeys, 2);
  assert.equal(fullSummary.counts.capturedRegions, 1);
  assert.equal(fullSummary.contestedRegions.length, 0);
  assert.match(fullSummary.summaryText, /Controlled: EMU-NSW: Kiwiland \(sovereign Emutopia\)/);

  // A port capture is listed as a captured site too.
  const port = reconcileControlRights(capture(initial, "marker-port-darwin", "Kiwiland"), { round: 2 });
  const portSummary = controlRightsSummary(port);
  assert.deepEqual(portSummary.capturedSites.map((site) => [site.markerId, site.controller, site.siteKind]), [["marker-port-darwin", "Kiwiland", "port"]]);
});

test("save round-trip: JSON, normalizeControlRights and replay are stable; token controller metadata survives state normalization", () => {
  const initial = reconcileControlRights(makeWorld());
  const out = reconcileControlRights(capture(initial, "key-sydney", "Kiwiland"), { round: 2 });
  const saved = JSON.parse(JSON.stringify(out));
  assert.deepEqual(saved.controlRights, out.controlRights, "controlRights is plain JSON");
  assert.deepEqual(normalizeControlRights(saved), out.controlRights);
  assert.equal(saved.economy.tokens["tok-sydney-office"].controller, "Kiwiland");
  assert.equal(saved.economy.tokens["tok-sydney-office"].capturedBy, "Kiwiland");
  const replayed = reconcileControlRights(saved, { round: 2 });
  assert.deepEqual(replayed, out, "reconciling a saved world is a no-op");
  assert.deepEqual(replayed.controlRights, out.controlRights);

  // The economy state normalizer (save/reload, forecast commit, next tick)
  // must keep the control metadata so an enclave keeps operating for its captor.
  const facts = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });
  const definition = normalizeEconomyDefinition(buildSyntheticEconomyDefinition(facts, {
    sectors: [],
    regions: {},
    trade: { enabled: false, maxExportShare: 0.25, prices: { grain: 2, fuel: 3 } },
    tokens: {
      types: [{ id: "mill", label: "Mill", role: "transform", output: "grain", outputPerCapacity: 6, inputs: [{ resource: "fuel", perCapacity: 1 }], laborPerCapacity: 1, priority: 30 }],
      instances: [{ id: "ali-mill-1", type: "mill", label: "Alder Mill", region: "reg-ali-4", capacity: 2 }],
    },
  }), { mapFacts: facts });
  const state = JSON.parse(JSON.stringify(createEconomyState(definition, { startDate: "2016-01-01" })));
  const tokenId = "ali-mill-1";
  state.tokens[tokenId] = {
    ...state.tokens[tokenId],
    owner: "Borland",
    explicitOwner: true,
    controller: "Borland",
    capturedBy: "Borland",
  };
  const normalized = normalizeEconomyState(state, definition);
  assert.equal(normalized.tokens[tokenId].owner, "Borland");
  assert.equal(normalized.tokens[tokenId].explicitOwner, true);
  assert.equal(normalized.tokens[tokenId].controller, "Borland");
  assert.equal(normalized.tokens[tokenId].capturedBy, "Borland");
});

test("normalizeControlRights sanitizes and bounds malformed applied state", () => {
  const normalized = normalizeControlRights({
    controlRights: {
      version: 99,
      keys: { " key-canberra ": " Emutopia ", "": "x", "key-bad": 12, "key-sydney": "Kiwiland" },
      sites: null,
      regions: { "EMU-NSW": "contested" },
    },
  });
  assert.deepEqual(normalized.keys, { "key-canberra": "Emutopia", "key-sydney": "Kiwiland" });
  assert.deepEqual(normalized.regions, { "EMU-NSW": "contested" });
  assert.equal(normalized.version, 1);
  // A map that is missing/empty initializes from the world's controllers; a
  // world with nothing at all yields empty maps.
  assert.deepEqual(normalizeControlRights(null), { version: 1, keys: {}, sites: {}, regions: {} });
  assert.deepEqual(normalizeControlRights({ controlRights: { keys: [], sites: "no" } }), { version: 1, keys: {}, sites: {}, regions: {} });
  assert.ok(CONTROL_RIGHTS_LIMITS.keys >= 100);
});

test("controllers named by map owner code fold to the economy's polity names (normalized Emutopia-shaped save)", () => {
  const world = makeWorld();
  // A normalized save can carry map owner codes in region overrides while the
  // economy's polities/tokens use full names, and keySettlementList resolves
  // its controllers through those overrides.
  world.economyDefinition = {
    polities: [{ polity: "Emutopia" }, { polity: "Kiwiland" }, { polity: "Kaguland" }, { polity: "Cassowary Rebels" }],
  };
  world.polityOverrides = {
    Emutopia: { code: "EMU", name: "Emutopia", aliases: ["Emutopia"] },
    Kiwiland: { code: "KIW", name: "Kiwiland", aliases: ["Kiwiland"] },
    Kaguland: { code: "KAG", name: "Kaguland", aliases: ["Kaguland"] },
    "Cassowary Rebels": { code: "CSW", name: "Cassowary Rebels", aliases: ["Cassowary Rebels"] },
  };
  world.regionOwnershipOverrides = { "EMU-NSW": "EMU", "EMU-WA": "EMU", "KIW-WB": "KIW", "EMU-NT": "EMU" };
  world.regionControl = recomputeRegionControl(world).world.regionControl;

  const before = reconcileControlRights(world, { date: "2031-01-01", round: 1 });
  // First run canonicalizes to polity names and moves nothing even though the
  // raw controllers are codes.
  assert.equal(before.controlRights.keys["key-sydney"], "Emutopia");
  assert.equal(before.controlRights.keys["key-hamilton"], "Kiwiland");
  assert.equal(before.controlRights.regions["EMU-NSW"], "Emutopia");
  assert.equal(before.controlRights.sites["marker-office-sydney"], "Emutopia");
  assert.deepEqual(before.economy, world.economy, "no transfer on first run");
  assert.deepEqual(normalizeControlRights(before), before.controlRights, "the canonical state normalizes to itself");
  assert.equal(controlRightsSummary(before).summaryText, "", "no false 'captured' from a name/code mismatch");

  // Capture Sydney with the captor named by its map code "KIW": rights move to
  // the economy's named polity, population moves and token owners stay names.
  const captured = applyCaptureControl(before, { targetId: "key-sydney", captor: "KIW", byUnitId: "unit-1", date: "2031-01-05", round: 2 }).world;
  const out = reconcileControlRights(captured, { date: "2031-01-05", round: 2 });
  expectTokenMoved(out, "tok-sydney-office", "Kiwiland");
  expectTokenMoved(out, "tok-sydney-plant", "Kiwiland");
  assert.equal(out.economy.polities.Emutopia.population, 600000);
  assert.equal(out.economy.polities.Kiwiland.population, 550000);
  assert.equal(out.economy.tokens["tok-canberra-office"].owner, "Emutopia");
  assert.equal(out.controlRights.keys["key-sydney"], "Kiwiland");
  assert.equal(out.controlRights.keys["key-canberra"], "Emutopia");
  assert.equal(out.controlRights.sites["marker-office-sydney"], "Kiwiland");
  assert.equal(out.controlRights.regions["EMU-NSW"], "contested");
  const summary = controlRightsSummary(out);
  assert.deepEqual(summary.capturedKeys.map((key) => [key.id, key.controller]), [["key-sydney", "Kiwiland"]]);
  assert.deepEqual(summary.capturedSites.map((site) => [site.markerId, site.controller]), [
    ["marker-office-sydney", "Kiwiland"],
    ["marker-plant-sydney", "Kiwiland"],
  ]);
  assert.match(summary.summaryText, /Captured keys: Sydney: Kiwiland/);
});
