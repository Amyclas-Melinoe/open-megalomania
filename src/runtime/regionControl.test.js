/*! Open Megalomania — fork: region control, capturable sites and capture control tests, 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/regionControl.test.js
//
// The Stage 3 control model (spec revision 5 §10.1): key settlement
// controllers, controlled / contested regions, sovereignty preserved, ordinary
// site enclaves, coalition administration, nearest-key binding and external
// control/transfer reconciliation.

import test from "node:test";
import assert from "node:assert/strict";

import {
  applyCaptureControl,
  areFriendlyOwners,
  areHostileOwners,
  capturableSites,
  findCapturableSite,
  keySettlementById,
  keySettlementList,
  markerKeyBinding,
  normalizeKeySettlements,
  recomputeRegionControl,
  regionControlLabel,
  regionControlMap,
  regionControlOf,
  regionSovereign,
  siteController,
  siteOwner,
  syncOperationalControlFromRegionOwnership,
  syncRegionKeysSovereignty,
  syncRegionKeysToController,
  tokenKeyBinding,
} from "./regionControl.js";

const PROJ = { type: "freeform", aspect: 2, scale: { from: [0, 0], to: [1, 0], km: 10 } };
const WAR = { id: "war-test", title: "Kiwiland–Emutopia War", status: "active", sideA: ["Kiwiland"], sideB: ["Emutopia"] };

const key = (id, name, regionId, lng, lat, over = {}) => ({
  id,
  name,
  regionId,
  kind: "city",
  city: name,
  lng,
  lat,
  population: 500000,
  administrative: false,
  ownerCode: "Emutopia",
  ...over,
});

const marker = (id, name, regionId, lng, lat, over = {}) => ({
  id,
  name,
  kind: "office district",
  ownerCode: "Emutopia",
  regionId,
  lng,
  lat,
  status: "active",
  ...over,
});

// Two-key New South Wales (Canberra administrative, Sydney), a single-key
// Victoria, and a no-key sea region. Every ordinary site sits near the key it
// belongs to.
const keys = {
  "EMU-NSW": [
    key("key-sydney", "Sydney", "EMU-NSW", 0, 0, { population: 5300000 }),
    key("key-canberra", "Canberra", "EMU-NSW", 4, 0, { population: 450000, administrative: true }),
  ],
  "EMU-VIC": [key("key-melbourne", "Melbourne", "EMU-VIC", 0, -8, { population: 5000000, administrative: true })],
};
const markers = [
  marker("marker-site-emu-office-sydney", "Sydney Harbour Office", "EMU-NSW", 0.2, 0.1, { economySite: { tokenId: "emu-office-sydney", type: "office" } }),
  marker("marker-site-emu-office-canberra", "Canberra Federal Offices", "EMU-NSW", 4.1, 0.1, { economySite: { tokenId: "emu-office-canberra", type: "office" } }),
  marker("marker-site-emu-office-melbourne", "Melbourne Office", "EMU-VIC", 0.1, -7.9, { economySite: { tokenId: "emu-office-melbourne", type: "office" } }),
  marker("marker-port-jackson", "Port Jackson", "EMU-NSW", 0.1, 0.2, { kind: "port" }),
  marker("marker-port-melbourne", "Port of Melbourne", "EMU-VIC", 0.1, -8.1, { kind: "port" }),
  marker("marker-cassowary-airfield", "Cassowary Airfield", "EMU-NSW", 3.5, 0.5, { kind: "airfield" }),
  marker("marker-landmark-opera", "Opera House", "EMU-NSW", 0.3, 0.2, { kind: "landmark" }),
];

const world = (over = {}) => ({
  projection: PROJ,
  wars: [WAR],
  agreements: [],
  keySettlements: keys,
  markers,
  units: [],
  ...over,
});

test("normalizeKeySettlements keeps the Stage 3 controller fields and accepts a flat array", () => {
  const flat = normalizeKeySettlements([
    { id: "key-a", name: "Alpha", regionId: "R-1", ownerCode: "Aland", controller: "Borland", controllerSince: "2026-01-05", capturedBy: "u-1", lng: 1, lat: 2 },
    null,
    { name: "Beta", regionId: "R-1", ownerCode: "Aland" },
  ]);
  assert.equal(flat["R-1"].length, 2);
  assert.deepEqual(
    { controller: flat["R-1"][0].controller, since: flat["R-1"][0].controllerSince, by: flat["R-1"][0].capturedBy, owner: flat["R-1"][0].ownerCode },
    { controller: "Borland", since: "2026-01-05", by: "u-1", owner: "Aland" },
  );
  assert.equal(flat["R-1"][1].controller, "");
  assert.equal(flat["R-1"][1].ownerCode, "Aland");
});

test("capturableSites lists key settlements, economy sites and ports — never airfields, landmarks or destroyed markers", () => {
  const sites = capturableSites(world());
  const ids = sites.map((site) => site.targetId).sort();
  assert.deepEqual(ids, [
    "key-canberra",
    "key-melbourne",
    "key-sydney",
    "marker-port-jackson",
    "marker-port-melbourne",
    "marker-site-emu-office-canberra",
    "marker-site-emu-office-melbourne",
    "marker-site-emu-office-sydney",
  ]);
  const canberra = findCapturableSite(world(), "key-canberra");
  assert.equal(canberra.targetKind, "key");
  assert.equal(canberra.siteKind, "city");
  assert.equal(canberra.controller, "Emutopia");
  assert.equal(canberra.ownerCode, "Emutopia");
  assert.equal(canberra.administrative, true);
  const port = findCapturableSite(world(), "marker-port-jackson");
  assert.equal(port.targetKind, "site");
  assert.equal(port.siteKind, "port");
  assert.equal(port.ownerCode, "Emutopia");
  const destroyed = capturableSites(world({ markers: [{ ...markers[3], status: "destroyed" }] }));
  assert.equal(destroyed.some((site) => site.targetId === "marker-port-jackson"), false);
  // Case-insensitive lookup, and unknown ids find nothing.
  assert.equal(findCapturableSite(world(), "KEY-CANBERRA")?.targetId, "key-canberra");
  assert.equal(findCapturableSite(world(), "nowhere"), null);
});

test("regionControlMap: all keys held means controlled; sovereignty is the nominal owner; a no-key region is unchanged", () => {
  const control = regionControlMap(world());
  assert.deepEqual(control["EMU-NSW"], {
    controller: "Emutopia",
    administeringPolity: "Emutopia",
    contested: false,
    holders: ["Emutopia"],
    keyHolders: { "key-sydney": "Emutopia", "key-canberra": "Emutopia" },
    sovereignty: "Emutopia",
  });
  assert.equal(control["EMU-VIC"].controller, "Emutopia");
  assert.equal(control["SEA-1"], undefined, "no keys, no override: nothing to say");
  const withOverride = regionControlMap(world({ regionOwnershipOverrides: { "SEA-1": "Emutopia", "EMU-VIC": "Kiwiland" } }));
  assert.equal(withOverride["SEA-1"].controller, "Emutopia");
  assert.equal(withOverride["SEA-1"].contested, false);
  // Victoria has keys: the override is its controller, its keys follow it.
  assert.equal(withOverride["EMU-VIC"].controller, "Kiwiland");
  assert.equal(withOverride["EMU-VIC"].sovereignty, "Emutopia");
});

test("capturing a single-key key settlement gives control to the captor and never changes sovereignty", () => {
  const before = world();
  const out = applyCaptureControl(before, { targetId: "key-melbourne", captor: "Kiwiland", byUnitId: "kiw-1", date: "2026-01-05", round: 3 });
  assert.ok(out.change, "a change is returned");
  assert.equal(out.change.previousController, "Emutopia");
  assert.equal(out.change.captor, "Kiwiland");
  assert.equal(out.change.regionId, "EMU-VIC");
  assert.deepEqual(
    { from: out.change.regionChange.fromController, to: out.change.regionChange.toController, contested: out.change.regionChange.toContested, sovereign: out.change.regionChange.sovereignty },
    { from: "Emutopia", to: "Kiwiland", contested: false, sovereign: "Emutopia" },
  );
  const next = out.world;
  // Registry: controller and capture metadata change; nominal owner does not.
  const melbourne = next.keySettlements["EMU-VIC"][0];
  assert.equal(melbourne.controller, "Kiwiland");
  assert.equal(melbourne.controllerSince, "2026-01-05");
  assert.equal(melbourne.capturedBy, "kiw-1");
  assert.equal(melbourne.ownerCode, "Emutopia");
  // Region: controlled by Kiwiland, sovereign still Emutopia.
  assert.deepEqual(regionControlOf(next, "EMU-VIC"), {
    controller: "Kiwiland",
    administeringPolity: "Kiwiland",
    contested: false,
    holders: ["Kiwiland"],
    keyHolders: { "key-melbourne": "Kiwiland" },
    sovereignty: "Emutopia",
  });
  assert.equal(next.regionOwnershipOverrides["EMU-VIC"], "Kiwiland");
  assert.equal(next.regionSovereigntyOverrides["EMU-VIC"], "Emutopia");
  // Every capturable marker in the region follows the controller; nominal owner
  // is kept in sovereignOwner, ownerCode is not rewritten by this pure step.
  for (const id of ["marker-site-emu-office-melbourne", "marker-port-melbourne"]) {
    const after = next.markers.find((entry) => entry.id === id);
    assert.equal(after.controller, "Kiwiland", `${id} follows control`);
    assert.equal(after.sovereignOwner, "Emutopia");
    assert.equal(after.capturedBy, "kiw-1");
    assert.equal(after.capturedAt, "2026-01-05");
  }
  // Other regions are untouched; the input is untouched.
  assert.equal(next.keySettlements["EMU-NSW"][0].controller ?? "", "");
  assert.equal(before.keySettlements["EMU-VIC"][0].controller ?? "", "");
  assert.equal(before.keySettlements["EMU-VIC"][0].controller ?? "", "");
  assert.equal(before.markers.find((entry) => entry.id === "marker-port-melbourne").controller, undefined);
  // capturableSites reflects the new controller and keeps the nominal owner.
  const site = findCapturableSite(next, "key-melbourne");
  assert.equal(site.controller, "Kiwiland");
  assert.equal(site.ownerCode, "Emutopia");
  assert.equal(siteController(next, "marker-port-melbourne"), "Kiwiland");
  assert.equal(siteOwner(next, "marker-port-melbourne"), "Emutopia");
});

test("split keys make a region contested; capturing the rest makes it controlled; recapture reverses it", () => {
  // Kiwiland takes Canberra only: New South Wales is contested.
  const first = applyCaptureControl(world(), { targetId: "key-canberra", captor: "Kiwiland", byUnitId: "kiw-1", date: "2026-01-05", round: 2 });
  assert.equal(first.change.regionChange.toContested, true);
  assert.equal(first.change.regionChange.toController, "");
  const contested = first.world;
  assert.deepEqual(regionControlOf(contested, "EMU-NSW"), {
    controller: "",
    administeringPolity: "",
    contested: true,
    holders: ["Emutopia", "Kiwiland"],
    keyHolders: { "key-sydney": "Emutopia", "key-canberra": "Kiwiland" },
    sovereignty: "Emutopia",
  });
  // The defender's capital is not overwritten: ownership override stays absent
  // (nominal owner), sovereignty is anchored to Emutopia, and only Canberra's
  // sites changed hands. Sydney's sites stay with Emutopia.
  assert.equal(contested.regionOwnershipOverrides?.["EMU-NSW"], undefined);
  assert.equal(contested.regionSovereigntyOverrides["EMU-NSW"], "Emutopia");
  assert.equal(contested.markers.find((m) => m.id === "marker-site-emu-office-canberra").controller, "Kiwiland");
  assert.equal(contested.markers.find((m) => m.id === "marker-site-emu-office-sydney").controller, undefined);
  assert.equal(findCapturableSite(contested, "marker-site-emu-office-sydney").controller, "Emutopia");
  assert.equal(findCapturableSite(contested, "marker-site-emu-office-canberra").controller, "Kiwiland");
  // Key settlements keep their holders; each side keeps what it holds.
  assert.equal(keySettlementById(contested, "key-sydney").controller, "Emutopia");
  assert.equal(keySettlementById(contested, "key-canberra").controller, "Kiwiland");

  // Taking Sydney completes the set: Kiwiland controls New South Wales, all
  // sites follow, sovereignty remains Emutopia.
  const second = applyCaptureControl(contested, { targetId: "key-sydney", captor: "Kiwiland", byUnitId: "kiw-1", date: "2026-01-07", round: 3 });
  assert.equal(second.change.regionChange.toContested, false);
  assert.equal(second.change.regionChange.toController, "Kiwiland");
  assert.equal(second.change.regionChange.sovereignty, "Emutopia");
  const held = second.world;
  assert.equal(regionControlOf(held, "EMU-NSW").contested, false);
  assert.equal(regionControlOf(held, "EMU-NSW").controller, "Kiwiland");
  assert.equal(regionControlOf(held, "EMU-NSW").sovereignty, "Emutopia");
  assert.equal(held.regionOwnershipOverrides["EMU-NSW"], "Kiwiland");
  assert.equal(held.regionSovereigntyOverrides["EMU-NSW"], "Emutopia");
  for (const id of ["marker-site-emu-office-sydney", "marker-site-emu-office-canberra", "marker-port-jackson"]) {
    assert.equal(held.markers.find((m) => m.id === id).controller, "Kiwiland", `${id} follows full control`);
  }

  // Emutopia takes Canberra back: contested again, the defender's sites return.
  const back1 = applyCaptureControl(held, { targetId: "key-canberra", captor: "Emutopia", byUnitId: "emu-1", date: "2026-01-09", round: 4 });
  assert.equal(back1.change.regionChange.toContested, true);
  assert.equal(back1.world.regionOwnershipOverrides["EMU-NSW"], "Kiwiland", "previous controller stays on the map while contested");
  assert.equal(back1.world.markers.find((m) => m.id === "marker-site-emu-office-canberra").controller, "Emutopia");
  assert.equal(back1.world.markers.find((m) => m.id === "marker-site-emu-office-sydney").controller, "Kiwiland");
  // Sydney back too: Emutopia controls its region again and the sovereignty
  // override is no longer needed.
  const back2 = applyCaptureControl(back1.world, { targetId: "key-sydney", captor: "Emutopia", byUnitId: "emu-1", date: "2026-01-10", round: 5 });
  assert.equal(back2.change.regionChange.toController, "Emutopia");
  assert.equal(back2.change.regionChange.fromContested, true);
  assert.equal(regionControlOf(back2.world, "EMU-NSW").controller, "Emutopia");
  assert.equal(regionControlOf(back2.world, "EMU-NSW").sovereignty, "Emutopia");
  assert.equal(back2.world.regionOwnershipOverrides["EMU-NSW"], "Emutopia");
  assert.equal(back2.world.regionSovereigntyOverrides?.["EMU-NSW"], undefined);
  assert.equal(back2.world.markers.find((m) => m.id === "marker-site-emu-office-sydney").controller, "Emutopia");
});

test("an ordinary site capture is an enclave: only that site changes hands; region control and keys are untouched", () => {
  const before = world();
  const out = applyCaptureControl(before, { targetId: "marker-port-jackson", captor: "Kiwiland", byUnitId: "kiw-1", date: "2026-01-05", round: 2 });
  assert.equal(out.change.targetKind, "site");
  assert.equal(out.change.siteKind, "port");
  assert.equal(out.change.regionChange, null);
  const jackson = out.world.markers.find((m) => m.id === "marker-port-jackson");
  assert.equal(jackson.controller, "Kiwiland");
  assert.equal(jackson.ownerCode, "Emutopia");
  assert.equal(jackson.sovereignOwner, "Emutopia");
  assert.equal(jackson.capturedBy, "kiw-1");
  assert.equal(findCapturableSite(out.world, "marker-port-jackson").controller, "Kiwiland");
  // The region and its keys are exactly as before.
  assert.equal(out.world.keySettlements["EMU-NSW"][0].controller ?? "", "");
  assert.equal(out.world.keySettlements["EMU-NSW"][1].controller ?? "", "");
  assert.equal(regionControlOf(out.world, "EMU-NSW").controller, "Emutopia");
  assert.equal(regionControlOf(out.world, "EMU-NSW").contested, false);
  assert.equal(out.world.markers.find((m) => m.id === "marker-site-emu-office-sydney").controller, undefined);
  // Recapture returns it to Emutopia.
  const back = applyCaptureControl(out.world, { targetId: "marker-port-jackson", captor: "Emutopia", byUnitId: "emu-1", date: "2026-01-07", round: 3 });
  assert.equal(back.change.previousController, "Kiwiland");
  assert.equal(back.world.markers.find((m) => m.id === "marker-port-jackson").controller, "Emutopia");
  assert.equal(back.world.markers.find((m) => m.id === "marker-port-jackson").capturedBy, "emu-1");
});

test("a coalition on one side controls a region: the administrative key's captor administers it", () => {
  const coalition = world({
    wars: [{ id: "war-coalition", status: "active", sideA: ["Kiwiland", "Allyland"], sideB: ["Emutopia"] }],
  });
  assert.equal(areFriendlyOwners(coalition, "Kiwiland", "Allyland"), true);
  assert.equal(areHostileOwners(coalition, "Kiwiland", "Emutopia"), true);
  assert.equal(areHostileOwners(coalition, "Kiwiland", "Allyland"), false, "allies are never hostile");
  // Kiwiland takes Sydney (non-administrative), Allyland takes Canberra (administrative).
  const one = applyCaptureControl(coalition, { targetId: "key-sydney", captor: "Kiwiland", byUnitId: "kiw-1", date: "2026-01-05", round: 2 });
  assert.equal(one.change.regionChange.toContested, true);
  const two = applyCaptureControl(one.world, { targetId: "key-canberra", captor: "Allyland", byUnitId: "ally-1", date: "2026-01-06", round: 3 });
  assert.equal(two.change.regionChange.toContested, false);
  const control = regionControlOf(two.world, "EMU-NSW");
  assert.equal(control.contested, false);
  assert.equal(control.controller, "Allyland", "the administrative key's captor administers the region");
  assert.equal(control.administeringPolity, "Allyland");
  assert.deepEqual(control.holders, ["Allyland", "Kiwiland"]);
  assert.equal(control.keyHolders["key-sydney"], "Kiwiland");
  assert.equal(control.keyHolders["key-canberra"], "Allyland");
  assert.equal(control.sovereignty, "Emutopia");
  // Each ally's captured key keeps its sites; unbound region-wide sites follow
  // the administering polity.
  assert.equal(two.world.markers.find((m) => m.id === "marker-site-emu-office-sydney").controller, "Kiwiland");
  assert.equal(two.world.markers.find((m) => m.id === "marker-site-emu-office-canberra").controller, "Allyland");
  assert.equal(two.world.regionOwnershipOverrides["EMU-NSW"], "Allyland");
  assert.equal(two.world.regionSovereigntyOverrides["EMU-NSW"], "Emutopia");
  // Taking Canberra alone (no admin key) gives the side control administered
  // by the last completer when the administrative seat is not held... here it
  // is held, so verify a non-admin-only case on Victoria's single admin key.
  const vic = applyCaptureControl(coalition, { targetId: "key-melbourne", captor: "Kiwiland", byUnitId: "kiw-2", date: "2026-01-05", round: 2 });
  assert.equal(regionControlOf(vic.world, "EMU-VIC").controller, "Kiwiland");
});

test("nearest-key binding follows marker coordinates, with an administrative fallback", () => {
  const base = world();
  assert.equal(markerKeyBinding(base, "marker-site-emu-office-canberra"), "key-canberra");
  assert.equal(markerKeyBinding(base, "marker-site-emu-office-sydney"), "key-sydney");
  assert.equal(markerKeyBinding(base, "marker-port-melbourne"), "key-melbourne");
  assert.equal(tokenKeyBinding(base, "emu-office-canberra"), "key-canberra");
  assert.equal(tokenKeyBinding(base, "emu-office-sydney"), "key-sydney");
  // A token with no marker falls back to its region's administrative key.
  assert.equal(tokenKeyBinding({ ...base, economyDefinition: { tokens: { instances: [{ id: "ghost", region: "EMU-NSW" }] } } }, "ghost"), "key-canberra");
  // A region with no keys binds nothing.
  const seaMarker = marker("sea-port", "Sea Port", "SEA-1", 10, 10);
  assert.equal(markerKeyBinding({ ...base, markers: [...base.markers, seaMarker] }, "sea-port"), "");
  assert.equal(tokenKeyBinding(base, "unknown-token"), "");
});

test("an event's direct control op resets the keys; a legal transfer re-titles them and keeps control", () => {
  // Event control op: Kiwiland takes Melbourne through regionControlOps.
  const taken = syncRegionKeysToController(world(), "EMU-VIC", "Kiwiland", { date: "2026-01-05" });
  assert.equal(taken.changed, true);
  assert.equal(keySettlementById(taken.world, "key-melbourne").controller, "Kiwiland");
  assert.equal(keySettlementById(taken.world, "key-melbourne").ownerCode, "Emutopia");
  assert.equal(regionControlOf(taken.world, "EMU-VIC").controller, "Kiwiland");
  assert.equal(regionControlOf(taken.world, "EMU-VIC").sovereignty, "Emutopia");
  assert.equal(taken.world.regionSovereigntyOverrides["EMU-VIC"], "Emutopia");
  assert.equal(taken.world.markers.find((m) => m.id === "marker-port-melbourne").controller, "Kiwiland");
  // The event only changed keys in this region.
  assert.equal(keySettlementById(taken.world, "key-sydney").controller, "Emutopia");

  // Legal transfer: Emutopia cedes Victoria to Kiwiland. Owner override and
  // sovereignty become Kiwiland; keys are re-titled; no occupation remains.
  const ceded = {
    ...world(),
    regionOwnershipOverrides: { "EMU-VIC": "Kiwiland" },
    regionSovereigntyOverrides: { "EMU-VIC": "Kiwiland" },
    regionControl: regionControlMap(world()),
  };
  const moved = syncRegionKeysSovereignty(ceded, "EMU-VIC", "Kiwiland", { date: "2026-02-01" });
  assert.equal(moved.changed, true);
  const melbourne = keySettlementById(moved.world, "key-melbourne");
  assert.equal(melbourne.ownerCode, "Kiwiland");
  assert.equal(melbourne.controller, "Kiwiland");
  const control = regionControlOf(moved.world, "EMU-VIC");
  assert.equal(control.controller, "Kiwiland");
  assert.equal(control.sovereignty, "Kiwiland");
  assert.equal(moved.world.regionOwnershipOverrides["EMU-VIC"], "Kiwiland");
  assert.equal(regionSovereign(moved.world, "EMU-VIC"), "Kiwiland");
  // NSW's keys and sovereign are untouched by Victoria's transfer.
  assert.equal(keySettlementById(moved.world, "key-sydney").ownerCode, "Emutopia");
  assert.equal(regionSovereign(moved.world, "EMU-NSW"), "Emutopia");
});

test("a region with no key settlements cannot change control operationally and reads its owner", () => {
  const before = world({ regionOwnershipOverrides: { "SEA-1": "Emutopia" } });
  const recomputed = recomputeRegionControl(before);
  assert.equal(recomputed.regionChanges.length, 0);
  assert.equal(recomputed.world.regionControl["SEA-1"].controller, "Emutopia");
  assert.equal(recomputed.world.regionControl["SEA-1"].contested, false);
  assert.equal(applyCaptureControl(before, { targetId: "sea-port", captor: "Kiwiland" }).change, null);
});

test("regionControlLabel and regionSovereign read the control entry and the nominal owner", () => {
  const contested = applyCaptureControl(world(), { targetId: "key-canberra", captor: "Kiwiland", date: "2026-01-05" }).world;
  assert.equal(regionControlLabel(regionControlOf(contested, "EMU-NSW")), "contested");
  assert.equal(regionControlLabel(regionControlOf(contested, "EMU-VIC")), "controlled by Emutopia");
  assert.equal(regionSovereign(contested, "EMU-NSW"), "Emutopia");
  assert.equal(regionSovereign(contested, "EMU-VIC"), "Emutopia");
});

test("applyCaptureControl is pure and deterministic; an unknown target is a no-op", () => {
  const before = world();
  const snapshot = JSON.stringify(before);
  const first = applyCaptureControl(before, { targetId: "key-canberra", captor: "Kiwiland", byUnitId: "kiw-1", date: "2026-01-05", round: 2 });
  const second = applyCaptureControl(before, { targetId: "key-canberra", captor: "Kiwiland", byUnitId: "kiw-1", date: "2026-01-05", round: 2 });
  assert.equal(JSON.stringify(before), snapshot, "input world is never mutated");
  assert.deepEqual(first.world, second.world);
  assert.deepEqual(first.change, second.change);
  const none = applyCaptureControl(before, { targetId: "missing", captor: "Kiwiland" });
  assert.equal(none.change, null);
  assert.equal(none.world, before);
  // Key list order is stable and controllers resolve explicit first.
  assert.equal(keySettlementList(first.world).find((entry) => entry.id === "key-canberra").controller, "Kiwiland");
});

test("applyCaptureControl keeps every neutralised garrison id, including the first", () => {
  const out = applyCaptureControl(world(), {
    targetId: "key-melbourne",
    captor: "Kiwiland",
    byUnitId: "kiw-1",
    date: "2026-01-05",
    neutraliseGarrisonIds: ["blue-garr"],
  });
  assert.deepEqual(out.change.neutralisedGarrisonIds, ["blue-garr"]);
  const many = applyCaptureControl(world(), {
    targetId: "key-melbourne",
    captor: "Kiwiland",
    byUnitId: "kiw-1",
    date: "2026-01-05",
    neutraliseGarrisonIds: ["a", "b", "c", "a"],
  });
  assert.deepEqual(many.change.neutralisedGarrisonIds, ["a", "b", "c"]);
});

test("a legal cession of a foreign-controlled region replaces the stale sovereignty override", () => {
  // W starts as Aland's. Borland takes control: controller Borland, sovereign Aland.
  const taken = syncRegionKeysToController(world(), "EMU-NSW", "Kiwiland", { date: "2026-01-05" }).world;
  assert.equal(regionSovereign(taken, "EMU-NSW"), "Emutopia");
  assert.equal(taken.regionSovereigntyOverrides["EMU-NSW"], "Emutopia");
  // Emutopia cedes New South Wales to Kiwiland: title and control both become
  // Kiwiland and the old sovereignty override must not linger.
  const ceded = {
    ...taken,
    regionOwnershipOverrides: { ...taken.regionOwnershipOverrides, "EMU-NSW": "Kiwiland" },
    regionSovereigntyOverrides: { ...taken.regionSovereigntyOverrides, "EMU-NSW": "Kiwiland" },
  };
  const moved = syncRegionKeysSovereignty(ceded, "EMU-NSW", "Kiwiland", { date: "2026-02-01" });
  const control = regionControlOf(moved.world, "EMU-NSW");
  assert.equal(control.controller, "Kiwiland");
  assert.equal(control.sovereignty, "Kiwiland");
  assert.equal(moved.world.regionOwnershipOverrides["EMU-NSW"], "Kiwiland");
  assert.equal(moved.world.regionSovereigntyOverrides?.["EMU-NSW"], undefined);
  for (const entry of keySettlementList(moved.world).filter((k) => k.regionId === "EMU-NSW")) {
    assert.equal(entry.ownerCode, "Kiwiland");
    assert.equal(entry.controller, "Kiwiland");
  }
  // A cession while a third party still occupies: title becomes Kiwiland while
  // controller stays the occupier, so the operational split is recorded.
  const occupied = syncRegionKeysToController(world(), "EMU-VIC", "Kiwiland", { date: "2026-01-05" }).world;
  const cededToEmutopia = {
    ...occupied,
    regionOwnershipOverrides: { ...occupied.regionOwnershipOverrides, "EMU-VIC": "Kiwiland" },
    regionSovereigntyOverrides: { ...occupied.regionSovereigntyOverrides, "EMU-VIC": "Emutopia" },
  };
  const retitled = syncRegionKeysSovereignty(cededToEmutopia, "EMU-VIC", "Emutopia", { date: "2026-02-01" });
  const vic = regionControlOf(retitled.world, "EMU-VIC");
  assert.equal(vic.controller, "Kiwiland", "the occupier still controls the ground");
  assert.equal(vic.sovereignty, "Emutopia", "title has moved");
  assert.equal(retitled.world.regionSovereigntyOverrides["EMU-VIC"], "Emutopia");
  assert.equal(keySettlementById(retitled.world, "key-melbourne").ownerCode, "Emutopia");
  assert.equal(keySettlementById(retitled.world, "key-melbourne").controller, "Kiwiland");
});

test("syncOperationalControlFromRegionOwnership follows the owner on the regions an event changed", () => {
  const before = world({
    regionOwnershipOverrides: { "EMU-NSW": "Kiwiland", "EMU-VIC": "Emutopia" },
    regionControl: undefined,
  });
  const out = syncOperationalControlFromRegionOwnership(before, { regionIds: ["EMU-NSW"], date: "2026-01-05" });
  assert.equal(out.changed, true);
  assert.equal(regionControlOf(out.world, "EMU-NSW").controller, "Kiwiland");
  assert.equal(keySettlementById(out.world, "key-sydney").controller, "Kiwiland");
  assert.equal(keySettlementById(out.world, "key-canberra").controller, "Kiwiland");
  assert.equal(regionControlOf(out.world, "EMU-NSW").sovereignty, "Emutopia");
  // Victoria was not named: it keeps its own controller (the owner override it
  // already had), and is not swept into Kiwiland's change.
  assert.equal(keySettlementById(out.world, "key-melbourne").controller, "Emutopia");
  assert.equal(regionControlOf(out.world, "EMU-VIC").controller, "Emutopia");
});
