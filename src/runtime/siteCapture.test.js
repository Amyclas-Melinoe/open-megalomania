/*! Open Megalomania — fork: capture jobs, timers and control-change engine tests, 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/runtime/siteCapture.test.js
//
// Stage 3 acceptance for the capture engine (spec revision 5 §10.2–10.3):
// 2-day undefended / 3-day contested timers, the approach to the ring, auto
// coverage, garrison assault, denial and battlefield pauses, coverage loss,
// contested → controlled regions and recapture, ordinary site enclaves,
// combat-ineffective cancellation, sub-day consistency, determinism and supply
// following control.

import test from "node:test";
import assert from "node:assert/strict";

import { resolveOperationalLand } from "./unitCombat.js";
import { resolveOperationalTurn } from "./operationalTurn.js";
import { cancelIneffectiveCaptureJobs, CAPTURE_CONSTANTS, normalizeSiteCaptures } from "./siteCapture.js";
import { regionControlMap, regionControlOf } from "./regionControl.js";
import { controlledSources } from "./supply.js";

const PROJ = { type: "freeform", aspect: 2, scale: { from: [0, 0], to: [1, 0], km: 10 } };
const WAR = { id: "war-test", title: "Redland–Blueland War", status: "active", sideA: ["Redland"], sideB: ["Blueland"] };

const unit = (id, owner, lng, lat, over = {}) => ({
  id,
  name: id,
  type: "infantry",
  ownerCode: owner,
  strength: 100,
  lng,
  lat,
  status: "idle",
  posture: "",
  echelon: "battalion",
  maneuverClass: "infantry",
  ...over,
});

const key = (id, name, regionId, lng, lat, ownerCode, over = {}) => ({
  id,
  name,
  regionId,
  kind: "city",
  city: name,
  lng,
  lat,
  population: 470000,
  administrative: true,
  ownerCode,
  ...over,
});

const tinyKeys = () => ({
  "RED-W": [key("key-redport", "Redport", "RED-W", 0, -4, "Redland")],
  "BLU-W": [key("key-bluehaven", "Bluehaven", "BLU-W", 0, 4, "Blueland")],
});

const tinyMarkers = () => [
  { id: "bluehaven-harbour", name: "Bluehaven Harbour", kind: "port", ownerCode: "Blueland", regionId: "BLU-W", lng: 0, lat: 3.5, status: "active" },
];

const captureOrder = (unitId, targetId, { targetKind = "key", lng = 0, lat = 4, owner = "Blueland" } = {}) => ({
  id: `player-capture-${unitId}`,
  unitId,
  kind: "capture",
  targetId,
  targetKind,
  targetOwner: owner,
  targetLabel: targetId,
  toLng: lng,
  toLat: lat,
  issuedAt: "2026-01-01",
  issuedRound: 1,
});

const world = (over = {}) => {
  const base = {
    projection: PROJ,
    wars: [WAR],
    units: [],
    pendingUnitOrders: [],
    engagements: [],
    warOpenings: [],
    keySettlements: tinyKeys(),
    markers: [],
    ...over,
  };
  return { ...base, regionControl: regionControlMap(base) };
};

const run = (w, elapsedDays, date = "2026-01-02", round = 2) => resolveOperationalLand(w, {
  elapsedDays,
  fromDate: "2026-01-01",
  toDate: date,
  date,
  round,
  seed: "test",
});

const unitOf = (out, id) => out.world.units.find((entry) => entry.id === id);
const codes = (out) => out.events.map((entry) => entry.code || "");
const bluehaven = (out) => out.world.keySettlements["BLU-W"].find((entry) => entry.id === "key-bluehaven");

// ===========================================================================
// Explicit capture and timers
// ===========================================================================

test("explicit capture in the site's ring: undefended falls at 2 days, not before; control and sovereignty change as specified", () => {
  // Redland's battalion is 35 km from Bluehaven (inside its 40 km ring).
  const w = world({ units: [unit("red-1", "Redland", 0, 0.5)], pendingUnitOrders: [captureOrder("red-1", "key-bluehaven")] });
  const before = run(w, 1.9, "2026-01-02");
  const job = before.world.siteCaptures[0];
  assert.equal(before.world.siteCaptures.length, 1, "still capturing at 1.9 days");
  assert.equal(job.progressHours, 45.6);
  assert.equal(job.requiredHours, 48, "an undefended site shows the 2-day timer");
  assert.equal(job.paused, "");
  assert.equal(job.explicit, true);
  assert.equal(job.captor, "Redland");
  assert.equal(job.byUnitId, "red-1");
  assert.equal(job.targetId, "key-bluehaven");
  assert.equal(job.siteName, "Bluehaven");
  assert.equal(job.regionId, "BLU-W");
  assert.equal(unitOf(before, "red-1").status, "capturing");
  assert.equal(unitOf(before, "red-1").posture, "holding");
  assert.equal(before.world.pendingUnitOrders.length, 1, "the order stays while capturing");
  assert.equal(bluehaven(before).controller || "", "", "still Blueland's at 1.9 days");
  assert.deepEqual(codes(before), ["OP_CAPTURE_START"]);

  const done = run(before.world, 0.1, "2026-01-03", 3);
  assert.equal(done.world.siteCaptures.length, 0);
  assert.equal(bluehaven(done).controller, "Redland");
  assert.equal(bluehaven(done).controllerSince, "2026-01-03");
  assert.equal(bluehaven(done).capturedBy, "red-1");
  assert.equal(bluehaven(done).ownerCode, "Blueland", "nominal owner is untouched");
  assert.deepEqual(regionControlOf(done.world, "BLU-W"), {
    controller: "Redland",
    administeringPolity: "Redland",
    contested: false,
    holders: ["Redland"],
    keyHolders: { "key-bluehaven": "Redland" },
    sovereignty: "Blueland",
  });
  assert.equal(done.world.regionOwnershipOverrides["BLU-W"], "Redland");
  assert.equal(done.world.regionSovereigntyOverrides["BLU-W"], "Blueland");
  assert.equal(unitOf(done, "red-1").status, "idle");
  assert.equal(unitOf(done, "red-1").posture, "holding");
  assert.equal(done.world.pendingUnitOrders.length, 0, "the explicit order is consumed");
  assert.deepEqual(codes(done), ["OP_CAPTURE_COMPLETE", "OP_CONTROL_CHANGED"]);
  assert.equal(done.events.find((entry) => entry.code === "OP_CAPTURE_COMPLETE").title, "Redland captures Bluehaven");
  assert.match(done.events.find((entry) => entry.code === "OP_CONTROL_CHANGED").description, /Sovereignty remains with Blueland/);
  assert.equal(done.controlChanges.length, 1);
  assert.equal(done.controlChanges[0].regionChange.toController, "Redland");
  assert.equal(done.regionChanges.length, 1);
  const reports = done.reports.filter((entry) => entry.kind === "capture");
  assert.equal(reports.length, 1);
  assert.equal(reports[0].completed, true);
  assert.equal(reports[0].captor, "Redland");
  assert.equal(CAPTURE_CONSTANTS.UNDEFENDED_HOURS, 48);
  assert.equal(CAPTURE_CONSTANTS.NORMAL_HOURS, 72);
});

test("a capture order marches to the ring, stops there and captures with the rest of the skip", () => {
  // 80 km from Bluehaven: 40 km to the ring, then time on the timer.
  const w = world({ units: [unit("red-1", "Redland", 0, -4)], pendingUnitOrders: [captureOrder("red-1", "key-bluehaven")] });
  const out = run(w, 1, "2026-01-02");
  const red = unitOf(out, "red-1");
  assert.ok(red.lat < 1, `stops on the ring, never inside the site (lat ${red.lat})`);
  assert.ok(red.lat > -0.5, `marched most of the way (lat ${red.lat})`);
  assert.equal(red.status, "capturing");
  assert.equal(red.posture, "holding");
  assert.equal(out.world.pendingUnitOrders.length, 1, "order kept until completion");
  const job = out.world.siteCaptures[0];
  assert.ok(job.progressHours > 20 && job.progressHours < 24, `progress from arrival (${job.progressHours} h)`);
  assert.equal(job.paused, "");
  assert.equal(bluehaven(out).controller || "", "", "not yet captured");
});

test("automatic coverage: a stationary formation captures an undefended covered site in two days with no order", () => {
  const w = world({ units: [unit("red-1", "Redland", 0, 0.5)] });
  const half = run(w, 1, "2026-01-02");
  assert.equal(half.world.siteCaptures.length, 1);
  assert.equal(half.world.siteCaptures[0].explicit, false);
  assert.equal(half.world.siteCaptures[0].progressHours, 24);
  assert.equal(half.world.pendingUnitOrders.length, 0);
  assert.deepEqual(codes(half), ["OP_CAPTURE_START"]);
  const done = run(half.world, 1, "2026-01-03", 3);
  assert.equal(bluehaven(done).controller, "Redland");
  assert.equal(unitOf(done, "red-1").status, "idle");
  assert.equal(unitOf(done, "red-1").posture, "holding");
  assert.ok(codes(done).includes("OP_CAPTURE_COMPLETE"));
});

test("automatic coverage never starts against a garrison; an explicit Capture is a three-day assault that neutralises it", () => {
  const w = world({
    units: [unit("red-1", "Redland", 0, 0.5), unit("gar-1", "Blueland", 0, 3.6, { type: "garrison", maneuverClass: "garrison", name: "Bluehaven Garrison" })],
  });
  const auto = run(w, 2, "2026-01-03");
  assert.equal(auto.world.siteCaptures.length, 0, "no automatic job against a garrison");
  assert.equal(bluehaven(auto).controller || "", "");
  assert.equal(unitOf(auto, "red-1").status, "idle");

  const ordered = { ...w, pendingUnitOrders: [captureOrder("red-1", "key-bluehaven")] };
  const two = run(ordered, 2, "2026-01-03");
  const job = two.world.siteCaptures[0];
  assert.equal(job.progressHours, 48);
  assert.equal(job.requiredHours, 72, "a garrisoned site is a 3-day assault");
  assert.equal(job.paused, "");
  assert.equal(bluehaven(two).controller || "", "", "not taken at 2 days");
  assert.equal(unitOf(two, "gar-1").status, "idle", "the garrison is still holding at 2 days");

  const three = run(two.world, 1, "2026-01-04", 3);
  assert.equal(bluehaven(three).controller, "Redland");
  const garrison = unitOf(three, "gar-1");
  assert.equal(garrison.status, "defeated");
  assert.equal(garrison.strength, 0);
  assert.ok(codes(three).includes("OP_GARRISON_NEUTRALISED"));
  assert.ok(codes(three).includes("OP_CAPTURE_COMPLETE"));
  assert.equal(three.events.find((entry) => entry.code === "OP_GARRISON_NEUTRALISED").title, "Garrison neutralised at Bluehaven");
});

// ===========================================================================
// Contest and denial
// ===========================================================================

test("an enemy manoeuvre zone pauses a capture without losing progress, and it resumes when the zone clears", () => {
  const w = world({ units: [unit("red-1", "Redland", 0, 0.5)], pendingUnitOrders: [captureOrder("red-1", "key-bluehaven")] });
  const day1 = run(w, 1, "2026-01-02");
  assert.equal(day1.world.siteCaptures[0].progressHours, 24);

  // Blueland's battalion moves to 36 km from Bluehaven (zone covers the site)
  // while remaining well outside Redland's zone: progress pauses at 24 h.
  const deniedWorld = { ...day1.world, units: [...day1.world.units, unit("blue-1", "Blueland", 0, 7.6)] };
  const denied = run(deniedWorld, 1, "2026-01-03", 3);
  const paused = denied.world.siteCaptures[0];
  assert.equal(paused.paused, "denial");
  assert.equal(paused.progressHours, 24, "progress is kept, not reset");
  assert.deepEqual(paused.pausedBy, ["blue-1"]);
  assert.equal(paused.requiredHours, 72, "a defended site shows the 3-day timer");
  assert.ok(codes(denied).includes("OP_CAPTURE_PAUSED"));
  assert.equal(bluehaven(denied).controller || "", "");

  // The enemy leaves: the job resumes from 24 h and completes in another day.
  const clearedWorld = { ...denied.world, units: denied.world.units.map((entry) => (entry.id === "blue-1" ? { ...entry, lat: 12 } : entry)) };
  const resumed = run(clearedWorld, 1, "2026-01-04", 4);
  assert.ok(codes(resumed).includes("OP_CAPTURE_RESUMED"));
  assert.equal(bluehaven(resumed).controller, "Redland");
  assert.equal(resumed.world.siteCaptures.length, 0);
});

test("an active battle covering the site pauses capture and keeps progress; it resumes once the battle ends", () => {
  const w = world({ units: [unit("red-1", "Redland", 0, 4)], pendingUnitOrders: [captureOrder("red-1", "key-bluehaven", { lat: 4 })] });
  const day1 = run(w, 1, "2026-01-02");
  assert.equal(day1.world.siteCaptures[0].progressHours, 24);

  // Two other formations come into contact ~37 km from the site. Their
  // engagement's battle zone covers Bluehaven; neither enemy zone covers the
  // site itself (the enemy is 50 km away), so only the battlefield pause applies.
  const battleWorld = { ...day1.world, units: [...day1.world.units, unit("red-2", "Redland", 0, 6.5), unit("blue-1", "Blueland", 0, 9)] };
  const battle = run(battleWorld, 0.25, "2026-01-03", 3);
  assert.equal(battle.world.engagements.length, 1);
  const job = battle.world.siteCaptures[0];
  assert.equal(job.paused, "battlefield");
  assert.equal(job.progressHours, 24, "progress kept during the battle");
  assert.ok(job.pausedBy.some((id) => /^eng-/.test(id)), "pausedBy names the engagement");
  assert.equal(unitOf(battle, "red-1").status, "capturing", "the covering formation stays in place");

  // The battle ends and the other units leave: the job resumes and completes.
  const clearWorld = {
    ...battle.world,
    units: battle.world.units.filter((entry) => entry.id === "red-1").map((entry) => ({ ...entry, status: "idle", posture: "holding", committedTo: undefined })),
    engagements: [],
  };
  const done = run(clearWorld, 1, "2026-01-04", 4);
  assert.ok(codes(done).includes("OP_CAPTURE_COMPLETE"));
  assert.equal(bluehaven(done).controller, "Redland");
});

test("losing coverage cancels the capture and clears its order; a later order starts from zero", () => {
  const w = world({ units: [unit("red-1", "Redland", 0, 0.5)], pendingUnitOrders: [captureOrder("red-1", "key-bluehaven")] });
  const day1 = run(w, 1, "2026-01-02");
  assert.equal(day1.world.siteCaptures[0].progressHours, 24);

  // The player replaces Capture with Move away from the site.
  const movedAway = {
    ...day1.world,
    pendingUnitOrders: [{ id: "player-move-red-1", unitId: "red-1", kind: "move", toLng: 0, toLat: -10, issuedAt: "2026-01-02", issuedRound: 2 }],
  };
  const left = run(movedAway, 1, "2026-01-03", 3);
  assert.equal(left.world.siteCaptures.length, 0, "the job is gone");
  assert.equal(bluehaven(left).controller || "", "", "nothing was captured");
  assert.equal(left.world.regionOwnershipOverrides?.["BLU-W"], undefined);
  assert.ok(codes(left).includes("OP_CAPTURE_CANCELLED"));
  assert.equal(left.world.pendingUnitOrders.length, 0, "the Move order is advanced and finishes its march");
  assert.equal(unitOf(left, "red-1").status, "idle");
  assert.ok(unitOf(left, "red-1").lat < -9, "the formation marched away from the site");

  // A fresh Capture order on the next skip starts again at 0 h.
  const again = { ...left.world, units: left.world.units.map((entry) => ({ ...entry, status: "idle", posture: "holding", lng: 0, lat: 0.5 })), pendingUnitOrders: [captureOrder("red-1", "key-bluehaven")] };
  const restarted = run(again, 1, "2026-01-04", 4);
  assert.equal(restarted.world.siteCaptures.length, 1);
  assert.equal(restarted.world.siteCaptures[0].progressHours, 24, "started from zero, not from the lost 24 h");
  assert.equal(bluehaven(restarted).controller || "", "");
});

// ===========================================================================
// Contested regions, recapture and ordinary sites through the engine
// ===========================================================================

test("split keys: taking one key makes the region contested, taking the rest gives control", () => {
  const nswKeys = {
    "EMU-NSW": [
      key("key-sydney", "Sydney", "EMU-NSW", 0, 0, "Emutopia", { population: 5300000, administrative: false }),
      key("key-canberra", "Canberra", "EMU-NSW", 4, 0, "Emutopia", { population: 450000, administrative: true }),
    ],
  };
  const nswMarkers = [
    { id: "marker-site-emu-office-sydney", name: "Sydney Office", kind: "office district", ownerCode: "Emutopia", regionId: "EMU-NSW", lng: 0.2, lat: 0.1, status: "active", economySite: { tokenId: "emu-office-sydney", type: "office" } },
    { id: "marker-site-emu-office-canberra", name: "Canberra Office", kind: "office district", ownerCode: "Emutopia", regionId: "EMU-NSW", lng: 4.1, lat: 0.1, status: "active", economySite: { tokenId: "emu-office-canberra", type: "office" } },
  ];
  const war = { id: "war-kiw-emu", title: "Kiwiland–Emutopia War", status: "active", sideA: ["Kiwiland"], sideB: ["Emutopia"] };
  const kiw = unit("kiw-1", "Kiwiland", 4, 0);
  const w = world({
    wars: [war],
    units: [kiw],
    pendingUnitOrders: [captureOrder("kiw-1", "key-canberra", { lng: 4, lat: 0, owner: "Emutopia" })],
    keySettlements: nswKeys,
    markers: nswMarkers,
  });
  const contested = run(w, 2, "2026-01-03");
  const control = regionControlOf(contested.world, "EMU-NSW");
  assert.equal(control.contested, true);
  assert.equal(control.controller, "");
  assert.deepEqual(control.keyHolders, { "key-sydney": "Emutopia", "key-canberra": "Kiwiland" });
  assert.equal(control.sovereignty, "Emutopia");
  assert.equal(contested.world.regionSovereigntyOverrides["EMU-NSW"], "Emutopia");
  assert.equal(contested.world.markers.find((m) => m.id === "marker-site-emu-office-canberra").controller, "Kiwiland");
  assert.equal(contested.world.markers.find((m) => m.id === "marker-site-emu-office-sydney").controller ?? "Emutopia", "Emutopia");
  assert.ok(codes(contested).includes("OP_REGION_CONTESTED"));
  assert.equal(contested.world.units.find((u) => u.id === "kiw-1").status, "idle");

  // Next: Sydney (the unit is standing on it, so the timer starts at once).
  const w2 = {
    ...contested.world,
    units: contested.world.units.map((u) => ({ ...u, status: "idle", posture: "holding" })),
    pendingUnitOrders: [captureOrder("kiw-1", "key-sydney", { lng: 0, lat: 0, owner: "Emutopia" })],
  };
  const full = run(w2, 2, "2026-01-05", 3);
  assert.equal(regionControlOf(full.world, "EMU-NSW").contested, false);
  assert.equal(regionControlOf(full.world, "EMU-NSW").controller, "Kiwiland");
  assert.equal(regionControlOf(full.world, "EMU-NSW").sovereignty, "Emutopia");
  assert.equal(full.world.regionOwnershipOverrides["EMU-NSW"], "Kiwiland");
  assert.equal(full.world.regionSovereigntyOverrides["EMU-NSW"], "Emutopia");
  assert.equal(full.world.markers.find((m) => m.id === "marker-site-emu-office-sydney").controller, "Kiwiland");
  assert.ok(codes(full).includes("OP_CONTROL_CHANGED"));
  assert.equal(full.events.find((entry) => entry.code === "OP_CONTROL_CHANGED").title, "Kiwiland controls EMU-NSW");
});

test("recapture: the former owner takes a key back, restores its region and clears the sovereignty split", () => {
  const red = unit("red-1", "Redland", 0, 0.5);
  const order = captureOrder("red-1", "key-bluehaven");
  const first = run(world({ units: [red], pendingUnitOrders: [order] }), 2, "2026-01-03");
  assert.equal(bluehaven(first).controller, "Redland");
  assert.equal(regionControlOf(first.world, "BLU-W").controller, "Redland");

  // Redland's battalion withdraws, leaving Blueland's battalion to retake the city.
  const next = {
    ...first.world,
    units: [unit("blue-1", "Blueland", 0, 0.5), unit("red-1", "Redland", 0, -12)],
    pendingUnitOrders: [captureOrder("blue-1", "key-bluehaven", { owner: "Redland" })],
    engagements: [],
  };
  const back = run(next, 2, "2026-01-05", 3);
  assert.equal(bluehaven(back).controller, "Blueland");
  assert.equal(bluehaven(back).ownerCode, "Blueland");
  assert.equal(bluehaven(back).capturedBy, "blue-1");
  const control = regionControlOf(back.world, "BLU-W");
  assert.equal(control.controller, "Blueland");
  assert.equal(control.contested, false);
  assert.equal(control.sovereignty, "Blueland");
  assert.equal(back.world.regionOwnershipOverrides["BLU-W"], "Blueland");
  assert.equal(back.world.regionSovereigntyOverrides?.["BLU-W"], undefined, "no split to record once restored");
  assert.ok(codes(back).includes("OP_CAPTURE_COMPLETE"));
  assert.ok(codes(back).includes("OP_CONTROL_CHANGED"));
});

test("an ordinary port is captured as an enclave: its marker changes hands, the region and its key do not", () => {
  const w = world({
    units: [unit("red-1", "Redland", 0, 0.5)],
    pendingUnitOrders: [captureOrder("red-1", "bluehaven-harbour", { targetKind: "site", lng: 0, lat: 3.5 })],
    markers: tinyMarkers(),
  });
  const out = run(w, 2, "2026-01-03");
  const port = out.world.markers.find((marker) => marker.id === "bluehaven-harbour");
  assert.equal(port.controller, "Redland");
  assert.equal(port.ownerCode, "Blueland");
  assert.equal(port.sovereignOwner, "Blueland");
  assert.equal(port.capturedBy, "red-1");
  assert.equal(bluehaven(out).controller || "", "", "the key settlement did not change hands");
  assert.equal(regionControlOf(out.world, "BLU-W").controller, "Blueland");
  assert.equal(regionControlOf(out.world, "BLU-W").contested, false);
  assert.ok(codes(out).includes("OP_CAPTURE_COMPLETE"));
  assert.equal(codes(out).includes("OP_CONTROL_CHANGED"), false, "no region control change for an enclave");
  assert.equal(out.world.pendingUnitOrders.length, 0);
});

// ===========================================================================
// Combat-ineffective cancellation, sub-day consistency and determinism
// ===========================================================================

test("a combat-ineffective formation cannot capture; a job in progress is cancelled after the supply tick", () => {
  const ineffective = unit("red-1", "Redland", 0, 0.5, { readiness: 55, status: "capturing" });
  const w = world({ units: [ineffective], pendingUnitOrders: [captureOrder("red-1", "key-bluehaven")] });
  // At skip start the order is stale for an ineffective formation: no job, no capture.
  const stale = run(w, 2, "2026-01-03");
  assert.equal(stale.world.siteCaptures.length, 0);
  assert.equal(bluehaven(stale).controller || "", "");
  assert.equal(unitOf(stale, "red-1").status, "idle");
  assert.ok(codes(stale).includes("OP_CAPTURE_CANCELLED"));

  // A job that was already running when readiness fell is dropped by the
  // post-supply cleanup, with its order and one timeline event.
  const running = world({
    units: [unit("red-1", "Redland", 0, 0.5, { readiness: 50, status: "capturing" })],
    pendingUnitOrders: [captureOrder("red-1", "key-bluehaven")],
    siteCaptures: [{
      id: "cap-key-bluehaven-red-1", targetId: "key-bluehaven", targetKind: "key", siteKind: "city", siteName: "Bluehaven",
      regionId: "BLU-W", lng: 0, lat: 0.5, captor: "Redland", byUnitId: "red-1", explicit: true,
      startedAt: "2026-01-01", startedRound: 1, progressHours: 24, requiredHours: 48, paused: "", pausedBy: [],
      lastDate: "2026-01-02", lastRound: 2, lastEventDate: "2026-01-02",
    }],
  });
  const cleaned = cancelIneffectiveCaptureJobs(running, { date: "2026-01-03", round: 3 });
  assert.deepEqual(cleaned.cancelled, ["cap-key-bluehaven-red-1"]);
  assert.equal(cleaned.world.siteCaptures.length, 0);
  assert.equal(cleaned.world.pendingUnitOrders.length, 0);
  assert.equal(cleaned.world.units[0].status, "idle");
  assert.equal(cleaned.events.length, 1);
  assert.equal(cleaned.events[0].code, "OP_CAPTURE_CANCELLED");
  assert.match(cleaned.events[0].title, /combat ineffective/);
  // An effective formation's job is left alone.
  const healthy = { ...running, units: [{ ...running.units[0], readiness: 80 }] };
  assert.equal(cancelIneffectiveCaptureJobs(healthy, { date: "2026-01-03", round: 3 }).world.siteCaptures.length, 1);
});

test("four 6-hour skips match one 24-hour skip within tolerance, and the result is deterministic", () => {
  const w = world({ units: [unit("red-1", "Redland", 0, 0.5)], pendingUnitOrders: [captureOrder("red-1", "key-bluehaven")] });
  const day = run(w, 1, "2026-01-02");
  let six = w;
  for (let index = 0; index < 4; index += 1) six = run(six, 0.25, "2026-01-02").world;
  const dayHours = day.world.siteCaptures[0].progressHours;
  const sixHours = six.siteCaptures[0].progressHours;
  assert.ok(Math.abs(dayHours - 24) <= 0.05, `one-day progress ${dayHours}`);
  assert.ok(Math.abs(sixHours - dayHours) <= 0.25, `4×6 h (${sixHours}) ≈ 1 day (${dayHours})`);
  assert.equal(six.units[0].status, day.world.units[0].status);
  assert.equal(bluehaven({ world: six }).controller || "", "");

  // Determinism: the same world, order, elapsed time and seed give identical state.
  const a = run(w, 2, "2026-01-03");
  const b = run(w, 2, "2026-01-03");
  assert.deepEqual(a.world, b.world);
  assert.deepEqual(a.events, b.events);
  assert.deepEqual(a.controlChanges, b.controlChanges);
  assert.equal(a.world.siteCaptures.length, 0, "the deterministic run completed the capture");
});

// ===========================================================================
// Supply and events follow control
// ===========================================================================

test("supply and manpower follow control on the next tick: capturing Bluehaven adds 120 SP/day and 4,700 manpower to Redland", () => {
  const supplyRules = {
    version: 1,
    flatCityYield: 120,
    startingStockOverrides: { Redland: 720, Blueland: 720 },
    startingManpowerOverrides: { Redland: 8500, Blueland: 7500 },
  };
  const w = world({
    units: [unit("red-1", "Redland", 0, 0.5), unit("blue-1", "Blueland", 0, -12)],
    pendingUnitOrders: [captureOrder("red-1", "key-bluehaven")],
    supplyRules,
  });
  const beforeRed = controlledSources(w, "Redland");
  const beforeBlue = controlledSources(w, "Blueland");
  assert.equal(beforeRed.dailyYield, 120);
  assert.equal(beforeRed.manpowerContribution, 4700);
  assert.equal(beforeBlue.dailyYield, 120);

  const out = resolveOperationalTurn(w, { elapsedDays: 2, fromDate: "2026-01-01", toDate: "2026-01-03", date: "2026-01-03", round: 2, seed: "test" });
  assert.equal(bluehaven(out).controller, "Redland");
  const afterRed = controlledSources(out.world, "Redland");
  const afterBlue = controlledSources(out.world, "Blueland");
  assert.equal(afterRed.dailyYield, 240, "Redland now draws both cities' 120 SP/day");
  assert.equal(afterRed.cityYield, 240);
  assert.equal(afterRed.manpowerContribution, 9400, "Redland's pool base adds Bluehaven's 4,700");
  assert.equal(afterBlue.dailyYield, 0, "Blueland lost its only city");
  assert.equal(afterBlue.manpowerContribution, 0);
  assert.equal(out.world.supply?.Redland?.dailyYield, 240);
  assert.equal(out.world.supply?.Blueland?.dailyYield, 0);
  assert.ok(out.events.some((entry) => entry.code === "OP_CAPTURE_COMPLETE"));
});

test("a capture order is cancelled when its site is no longer hostile or the target disappears", () => {
  const w = world({ units: [unit("red-1", "Redland", 0, 0.5)], pendingUnitOrders: [captureOrder("red-1", "key-bluehaven")] });
  const day1 = run(w, 1, "2026-01-02");
  assert.equal(day1.world.siteCaptures.length, 1);
  // Peace is concluded before the next skip: the site is no longer hostile.
  const peace = { ...day1.world, wars: [], pendingUnitOrders: day1.world.pendingUnitOrders };
  const out = run(peace, 1, "2026-01-03", 3);
  assert.equal(out.world.siteCaptures.length, 0, "the job is cancelled");
  assert.equal(out.world.pendingUnitOrders.length, 0, "the Capture order is cleared");
  assert.equal(bluehaven(out).controller || "", "");
  assert.equal(unitOf(out, "red-1").status, "idle");
  assert.ok(codes(out).includes("OP_CAPTURE_CANCELLED"));
});

test("normalizeSiteCaptures keeps valid jobs, clamps defaults and drops malformed entries", () => {
  const jobs = normalizeSiteCaptures([
    { targetId: "key-a", byUnitId: "u1", captor: "A", progressHours: 10.123, paused: "battlefield", pausedBy: ["e1", "e1"], explicit: true },
    { targetId: "", byUnitId: "u2", captor: "A" },
    { targetId: "key-b", byUnitId: "u3", captor: "A", paused: "nonsense", progressHours: -5, requiredHours: 999 },
    "junk",
  ]);
  assert.equal(jobs.length, 2);
  const first = jobs.find((job) => job.targetId === "key-a");
  assert.equal(first.progressHours, 10.12);
  assert.equal(first.paused, "battlefield");
  assert.deepEqual(first.pausedBy, ["e1"]);
  assert.equal(first.requiredHours, 72);
  const second = jobs.find((job) => job.targetId === "key-b");
  assert.equal(second.paused, "");
  assert.equal(second.progressHours, 0);
  assert.equal(second.requiredHours, 48);
});
