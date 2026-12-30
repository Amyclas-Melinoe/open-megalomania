/*! Open Megalomania — fork: operational story unitOps routing tests, 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/AI/operationalUnitOps.test.js
//
// Stage 4 (spec revision 5, §1.4, §2.2, §5): in fronts-off operational worlds
// story land unitOps become next-skip order requests for the strategic bridge,
// land spawn/strength/remove are dropped (spawn only for the GM/scenario path),
// non-land ops pass through unchanged, and malformed input never throws.

import test from "node:test";
import assert from "node:assert/strict";

import {
  STORY_UNIT_OP_REASONS,
  gmOperationalStoryOps,
  isOperationalLandUnit,
  sanitizeOperationalStoryOps,
  splitStoryUnitOps,
} from "./operationalUnitOps.js";

const PROJ = { type: "freeform", aspect: 2, scale: { from: [0, 0], to: [1, 0], km: 10 } };

const unit = (id, name, ownerCode, type, maneuverClass, lng, lat, extra = {}) => ({
  id, name, ownerCode, type, maneuverClass, strength: 100, lng, lat, status: "idle", posture: "", ...extra,
});

const world = (over = {}) => ({
  projection: PROJ,
  wars: [],
  agreements: [],
  keySettlements: {
    "EMU-NSW": [
      { id: "key-auckland", name: "Auckland", regionId: "EMU-NSW", kind: "city", city: "Auckland", lng: 174.76, lat: -36.85, population: 1500000, administrative: true, ownerCode: "Kiwiland" },
      { id: "key-wellington", name: "Wellington", regionId: "EMU-NSW", kind: "city", city: "Wellington", lng: 174.78, lat: -41.29, population: 400000, administrative: false, ownerCode: "Kiwiland" },
    ],
  },
  markers: [
    { id: "marker-port-cairns", name: "Port Cairns", kind: "port", ownerCode: "Emutopia", regionId: "EMU-NSW", lng: 145.77, lat: -16.92, status: "active" },
    { id: "marker-cassowary-airfield", name: "Cassowary Airfield", kind: "airfield", ownerCode: "Emutopia", regionId: "EMU-NSW", lng: 3.5, lat: 0.5, status: "active" },
  ],
  units: [
    unit("emu-inf", "1st Cassowary Guards", "Emutopia", "infantry", "infantry", 174.76, -36.85),
    unit("emu-armor", "Sunward Armoured Group", "Emutopia", "armor", "armour", 153.03, -27.47),
    unit("emu-garr", "Darwin Garrison", "Emutopia", "garrison", "garrison", 130.84, -12.46),
    unit("kiw-inf", "Auckland Rifles", "Kiwiland", "infantry", "infantry", 174.88, -36.86),
    unit("kiw-navy", "HMNZS Te Kaha", "Kiwiland", "naval", "naval", 175.0, -37.0),
    unit("kiw-air", "No. 5 Squadron", "Kiwiland", "air", "air", 174.8, -37.0),
  ],
  ...over,
});

const moveOp = (over = {}) => ({ op: "move", unitId: "emu-inf", toLng: 175.28, toLat: -37.79, ...over });
const landSpawn = (over = {}) => ({
  op: "spawn",
  unit: { name: "2nd Cassowary Guards", type: "infantry", ownerCode: "Emutopia", strength: 100, lng: 174.5, lat: -36.9 },
  ...over,
});

// ---- isOperationalLandUnit -----------------------------------------------------

test("isOperationalLandUnit: land formations are land; naval and air are not", () => {
  for (const type of ["infantry", "armor", "armour", "artillery", "garrison", "Infantry", "GARRISON"]) {
    assert.equal(isOperationalLandUnit({ type }), true, type);
  }
  assert.equal(isOperationalLandUnit({}), true, "a missing type reads as land, as unit normalization defaults it to infantry");
  for (const type of ["naval", "air", "Naval", "AIR"]) {
    assert.equal(isOperationalLandUnit({ type }), false, type);
  }
  for (const bad of [null, undefined, "infantry", 7, [], true]) {
    assert.equal(isOperationalLandUnit(bad), false, JSON.stringify(bad));
  }
});

// ---- move ----------------------------------------------------------------------

test("a land move becomes a next-skip move order request, not a direct op", () => {
  const ops = [moveOp({ targetLabel: "Hamilton", note: "Advance on Hamilton" })];
  const result = splitStoryUnitOps(ops, world());
  assert.deepEqual(result, {
    apply: [],
    requests: [{
      type: "order",
      owner: "Emutopia",
      unitId: "emu-inf",
      kind: "move",
      toLng: 175.28,
      toLat: -37.79,
      targetLabel: "Hamilton",
      reason: "Advance on Hamilton",
    }],
    dropped: [],
  });
});

test("a land move resolves the formation by name and handle, and its owner from the unit", () => {
  const byName = splitStoryUnitOps([{ op: "move", unitId: "Sunward Armoured Group", toLng: 147.2, toLat: -37.8 }], world());
  assert.deepEqual(byName.requests, [{
    type: "order", owner: "Emutopia", unitId: "emu-armor", kind: "move", toLng: 147.2, toLat: -37.8, targetLabel: "",
  }]);

  const shared = world();
  shared.units.push(unit("kiw-guards", "1st Guards", "Kiwiland", "infantry", "infantry", 175.1, -38.1));
  shared.units.push(unit("emu-guards", "1st Guards", "Emutopia", "infantry", "infantry", 145.0, -38.1));

  // The roster's handle "1st Guards (Kiwiland)" picks the Kiwiland formation.
  const handled = splitStoryUnitOps([{ op: "move", unitId: "1st Guards (Kiwiland)", toLng: 175, toLat: -38 }], shared);
  assert.equal(handled.requests[0]?.unitId, "kiw-guards");
  assert.equal(handled.requests[0]?.owner, "Kiwiland");

  // An owner on the op settles a shared name too.
  const owned = splitStoryUnitOps([{ op: "move", unitId: "1st Guards", owner: "Emutopia", toLng: 175, toLat: -38 }], shared);
  assert.equal(owned.requests[0]?.unitId, "emu-guards");
  assert.equal(owned.requests[0]?.owner, "Emutopia");

  // With two candidates and no owner, the name names no single formation.
  const ambiguous = splitStoryUnitOps([{ op: "move", unitId: "1st Guards", toLng: 175, toLat: -38 }], shared);
  assert.deepEqual(ambiguous.apply, []);
  assert.deepEqual(ambiguous.requests, []);
  assert.equal(ambiguous.dropped.length, 1);
  assert.equal(ambiguous.dropped[0].op.op, "move");
  assert.match(ambiguous.dropped[0].reason, /move names no single unit on the map \("1st Guards"\)/);
});

test("a move with no usable destination is dropped with a reason, never posted as an order", () => {
  for (const [op, pattern] of [
    [{ op: "move", unitId: "emu-inf", toLng: "east", toLat: "north" }, /move for "1st Cassowary Guards" has no usable destination/],
    [{ op: "move", unitId: "emu-inf" }, /has no usable destination/],
    [{ op: "move", unitId: "emu-inf", toLng: 0, toLat: 0 }, /is to 0,0 — a placeholder, not a real place/],
    [{ op: "move", unitId: "emu-inf", toLng: 200, toLat: 10 }, /has a destination out of range/],
  ]) {
    const result = splitStoryUnitOps([op], world());
    assert.deepEqual(result.apply, []);
    assert.deepEqual(result.requests, []);
    assert.equal(result.dropped.length, 1);
    assert.match(result.dropped[0].reason, pattern, JSON.stringify(op));
  }
});

// ---- attack --------------------------------------------------------------------

test("a land attack becomes an attack order request with the target formation resolved by id", () => {
  const result = splitStoryUnitOps([{ op: "attack", unitId: "emu-inf", targetUnitId: "kiw-inf", note: "Assault Auckland" }], world());
  assert.deepEqual(result, {
    apply: [],
    requests: [{
      type: "order",
      owner: "Emutopia",
      unitId: "emu-inf",
      kind: "attack",
      targetId: "kiw-inf",
      targetUnitId: "kiw-inf",
      targetLabel: "Auckland Rifles",
      reason: "Assault Auckland",
    }],
    dropped: [],
  });
});

test("an attack target resolves by formation name, by targetId, and by target label", () => {
  const byName = splitStoryUnitOps([{ op: "attack", unitId: "1st Cassowary Guards", targetUnitId: "Auckland Rifles" }], world());
  assert.deepEqual(byName.requests[0], {
    type: "order", owner: "Emutopia", unitId: "emu-inf", kind: "attack",
    targetId: "kiw-inf", targetUnitId: "kiw-inf", targetLabel: "Auckland Rifles",
  });
  const byTargetId = splitStoryUnitOps([{ op: "attack", unitId: "emu-armor", targetId: "kiw-inf" }], world());
  assert.equal(byTargetId.requests[0]?.targetUnitId, "kiw-inf");
  assert.equal(byTargetId.requests[0]?.targetLabel, "Auckland Rifles");
  const byLabel = splitStoryUnitOps([{ op: "attack", unitId: "emu-inf", targetLabel: "Auckland Rifles" }], world());
  assert.equal(byLabel.requests[0]?.targetUnitId, "kiw-inf");
});

test("an attack with a missing, unknown, own or self target is dropped with a reason", () => {
  const cases = [
    [{ op: "attack", unitId: "emu-inf" }, /attack by "1st Cassowary Guards" names no target unit/],
    [{ op: "attack", unitId: "emu-inf", targetUnitId: "ghost" }, /attack target "ghost" names no single unit on the map/],
    [{ op: "attack", unitId: "emu-inf", targetUnitId: "emu-inf" }, /attack by "1st Cassowary Guards" cannot target itself/],
    [{ op: "attack", unitId: "emu-inf", targetUnitId: "emu-armor" }, /attack target "Sunward Armoured Group" belongs to the same owner \(Emutopia\)/],
    // The acting formation itself must be on the map.
    [{ op: "attack", unitId: "ghost", targetUnitId: "kiw-inf" }, /attack names no single unit on the map \("ghost"\)/],
  ];
  for (const [op, pattern] of cases) {
    const result = splitStoryUnitOps([op], world());
    assert.deepEqual(result.apply, [], JSON.stringify(op));
    assert.deepEqual(result.requests, [], JSON.stringify(op));
    assert.equal(result.dropped.length, 1, JSON.stringify(op));
    assert.match(result.dropped[0].reason, pattern, JSON.stringify(op));
  }
});

// ---- capture -------------------------------------------------------------------

test("a land capture becomes a capture order request naming the key settlement by id", () => {
  const result = splitStoryUnitOps([{ op: "capture", unitId: "emu-inf", targetId: "key-auckland", note: "Take Auckland" }], world());
  assert.deepEqual(result, {
    apply: [],
    requests: [{
      type: "order",
      owner: "Emutopia",
      unitId: "emu-inf",
      kind: "capture",
      targetId: "key-auckland",
      targetLabel: "Auckland",
      reason: "Take Auckland",
    }],
    dropped: [],
  });
});

test("a capture target resolves by site/key id (any case), by name, and by label", () => {
  const expected = { targetId: "key-auckland", targetLabel: "Auckland" };
  for (const op of [
    { op: "capture", unitId: "emu-inf", targetId: "key-auckland" },
    { op: "capture", unitId: "emu-inf", targetId: "KEY-AUCKLAND" },
    { op: "capture", unitId: "emu-inf", targetId: "Auckland" },
    { op: "capture", unitId: "emu-inf", targetLabel: "Auckland" },
    { op: "capture", unitId: "emu-inf", targetLabel: "auckland" },
    // An empty string is absent: the label is read instead.
    { op: "capture", unitId: "emu-inf", targetId: "", targetLabel: "Auckland" },
  ]) {
    const result = splitStoryUnitOps([op], world());
    assert.deepEqual(result.requests.map(({ targetId, targetLabel }) => ({ targetId, targetLabel })), [expected], JSON.stringify(op));
    assert.equal(result.requests[0].owner, "Emutopia");
    assert.equal(result.requests[0].unitId, "emu-inf");
  }
  // An ordinary capturable marker (a port) resolves by its name to its marker id.
  const port = splitStoryUnitOps([{ op: "capture", unitId: "emu-armor", targetLabel: "Port Cairns" }], world());
  assert.equal(port.requests[0]?.targetId, "marker-port-cairns");
  assert.equal(port.requests[0]?.targetLabel, "Port Cairns");
  // A capture can target any land formation (including armour), not just infantry.
  const byName = splitStoryUnitOps([{ op: "capture", unitId: "Sunward Armoured Group", targetId: "key-wellington" }], world());
  assert.equal(byName.requests[0]?.unitId, "emu-armor");
  assert.equal(byName.requests[0]?.targetId, "key-wellington");
});

test("a capture with a missing, unknown, ambiguous or non-capturable target is dropped with a reason", () => {
  const cases = [
    [{ op: "capture", unitId: "emu-inf" }, /capture by "1st Cassowary Guards" names no target key settlement or site/],
    [{ op: "capture", unitId: "emu-inf", targetId: "key-atlantis" }, /capture target "key-atlantis" names no capturable key settlement or site/],
    // A formation is not a place, even when its id is a real unit id.
    [{ op: "capture", unitId: "emu-inf", targetId: "kiw-inf" }, /capture target "kiw-inf" names no capturable key settlement or site/],
    // An airfield is not capturable.
    [{ op: "capture", unitId: "emu-inf", targetLabel: "Cassowary Airfield" }, /capture target "Cassowary Airfield" names no capturable key settlement or site/],
    // A stale targetId is not silently redirected to the label.
    [{ op: "capture", unitId: "emu-inf", targetId: "key-atlantis", targetLabel: "Auckland" }, /capture target "key-atlantis" names no capturable/],
  ];
  for (const [op, pattern] of cases) {
    const result = splitStoryUnitOps([op], world());
    assert.deepEqual(result.apply, [], JSON.stringify(op));
    assert.deepEqual(result.requests, [], JSON.stringify(op));
    assert.equal(result.dropped.length, 1, JSON.stringify(op));
    assert.match(result.dropped[0].reason, pattern, JSON.stringify(op));
  }

  // Two capturable sites with the same name: no single target, so dropped.
  const twin = world();
  twin.markers.push({ id: "marker-port-north", name: "Port North", kind: "port", ownerCode: "Emutopia", regionId: "EMU-NSW", lng: 150, lat: -20, status: "active" });
  twin.markers.push({ id: "marker-port-south", name: "Port North", kind: "port", ownerCode: "Kiwiland", regionId: "EMU-NSW", lng: 151, lat: -21, status: "active" });
  const ambiguous = splitStoryUnitOps([{ op: "capture", unitId: "emu-inf", targetLabel: "Port North" }], twin);
  assert.deepEqual(ambiguous.requests, []);
  assert.match(ambiguous.dropped[0]?.reason, /capture target "Port North" names more than one capturable site; use its id/);
  // Its id still resolves.
  const byId = splitStoryUnitOps([{ op: "capture", unitId: "emu-inf", targetId: "marker-port-south" }], twin);
  assert.equal(byId.requests[0]?.targetId, "marker-port-south");
});

// ---- spawn / strength / remove ------------------------------------------------

test("a land spawn is dropped in an operational world unless allowSpawn: spawn is reserved for the GM console/scenario path", () => {
  const result = splitStoryUnitOps([landSpawn()], world());
  assert.deepEqual(result.apply, []);
  assert.deepEqual(result.requests, []);
  assert.equal(result.dropped.length, 1);
  assert.equal(result.dropped[0].reason, "spawn is reserved for the GM console/scenario commands; raise through raiseFormation");
  assert.equal(result.dropped[0].op.op, "spawn");

  // A garrison is a land formation too: its spawn is not a story op either.
  const garrison = splitStoryUnitOps([{ op: "spawn", unit: { name: "Stranraer Garrison", type: "garrison", ownerCode: "Emutopia", lng: -5.03, lat: 54.9 } }], world());
  assert.deepEqual(garrison.apply, []);
  assert.match(garrison.dropped[0]?.reason, /spawn is reserved for the GM console/);

  // A spawn with no type is land by default (unit normalization makes it infantry).
  const untyped = splitStoryUnitOps([{ op: "spawn", unit: { name: "Militia", ownerCode: "Emutopia", lng: 174.5, lat: -36.9 } }], world());
  assert.deepEqual(untyped.apply, []);
  assert.equal(untyped.dropped.length, 1);
});

test("allowSpawn keeps land spawns for the GM/scenario path but does not let land move/strength/remove through", () => {
  const ops = [landSpawn(), moveOp(), { op: "strength", unitId: "emu-inf", strength: 40 }, { op: "remove", unitId: "emu-inf" }];
  const result = splitStoryUnitOps(ops, world(), { allowSpawn: true });
  assert.deepEqual(result.apply, [ops[0]], "only the spawn applies directly");
  assert.deepEqual(result.requests.map((request) => request.kind), ["move"]);
  assert.deepEqual(result.dropped.map(({ reason }) => reason), [
    "the land engine owns losses and removals",
    "the land engine owns losses and removals",
  ]);
  // A non-object options argument is ignored (default: no spawns).
  const noOptions = splitStoryUnitOps([landSpawn()], world(), null);
  assert.equal(noOptions.apply.length, 0);
  assert.equal(noOptions.dropped.length, 1);
  assert.equal(splitStoryUnitOps([landSpawn()], world(), { allowSpawn: "yes" }).apply.length, 0, "only allowSpawn: true allows it");
});

test("land strength changes and removals are dropped: the land engine owns losses and removals", () => {
  for (const op of [
    { op: "strength", unitId: "emu-inf", strength: 40, note: "mauled" },
    { op: "strength", unitId: "1st Cassowary Guards", composition: "refitted" },
    { op: "remove", unitId: "emu-inf", note: "destroyed" },
    { op: "remove", unitId: "Sunward Armoured Group" },
  ]) {
    const result = splitStoryUnitOps([op], world());
    assert.deepEqual(result.apply, [], JSON.stringify(op));
    assert.deepEqual(result.requests, [], JSON.stringify(op));
    assert.equal(result.dropped.length, 1, JSON.stringify(op));
    assert.equal(result.dropped[0].reason, "the land engine owns losses and removals", JSON.stringify(op));
    assert.deepEqual(result.dropped[0].op, op, "the dropped op is returned as written");
  }
  assert.equal(STORY_UNIT_OP_REASONS.landEngineOwns, "the land engine owns losses and removals");
  assert.equal(STORY_UNIT_OP_REASONS.spawnRestricted, "spawn is reserved for the GM console/scenario commands; raise through raiseFormation");
});

// ---- non-land ops pass through unchanged --------------------------------------

test("naval and air ops pass through unchanged, keeping their existing direct application", () => {
  const ops = [
    { op: "move", unitId: "kiw-navy", toLng: 176.0, toLat: -38.0, posture: "patrol" },
    { op: "move", unitId: "No. 5 Squadron", toLng: 175.5, toLat: -38.5 },
    { op: "strength", unitId: "kiw-navy", strength: 55 },
    { op: "remove", unitId: "kiw-air" },
    { op: "attack", unitId: "kiw-navy", targetUnitId: "emu-inf" },
    { op: "capture", unitId: "kiw-air", targetId: "key-auckland" },
    { op: "spawn", unit: { name: "HMNZS Aotearoa", type: "naval", ownerCode: "Kiwiland", lng: 174, lat: -41 } },
    { op: "spawn", unit: { name: "No. 6 Squadron", type: "air", ownerCode: "Kiwiland", lng: 174, lat: -41 } },
    { op: "spawn", unit: { name: "Lantern Grace", ownerCode: "House Stark", storyVessel: true, lng: 10, lat: 20 } },
  ];
  const result = splitStoryUnitOps(ops, world());
  assert.equal(result.apply.length, ops.length);
  ops.forEach((op, index) => assert.equal(result.apply[index], op, `op ${index} is the same object, untouched`));
  assert.deepEqual(result.requests, []);
  assert.deepEqual(result.dropped, []);
});

test("ships and air wings keep their strength/remove/spawn even with allowSpawn off, while land is routed", () => {
  const result = splitStoryUnitOps([
    { op: "strength", unitId: "kiw-navy", strength: 70 },
    { op: "strength", unitId: "emu-inf", strength: 70 },
    { op: "remove", unitId: "kiw-air" },
    { op: "remove", unitId: "emu-inf" },
    { op: "spawn", unit: { name: "HMNZS Aotearoa", type: "naval", ownerCode: "Kiwiland", lng: 174, lat: -41 } },
    { op: "spawn", unit: { name: "3rd Militia", type: "infantry", ownerCode: "Emutopia", lng: 174.5, lat: -36.9 } },
  ], world());
  assert.deepEqual(result.apply.map((op) => `${op.op}:${op.unitId || op.unit?.name}`), ["strength:kiw-navy", "remove:kiw-air", "spawn:HMNZS Aotearoa"]);
  assert.deepEqual(result.requests, []);
  assert.deepEqual(result.dropped.map(({ reason }) => reason), [
    "the land engine owns losses and removals",
    "the land engine owns losses and removals",
    "spawn is reserved for the GM console/scenario commands; raise through raiseFormation",
  ]);
});

// ---- missing / unknown units, mixed batches, order -----------------------------

test("ops on a missing or unknown formation are dropped, whatever their kind", () => {
  for (const kind of ["move", "attack", "capture", "strength", "remove"]) {
    const op = kind === "move"
      ? { op: kind, unitId: "unit-gone", toLng: 175, toLat: -38 }
      : kind === "attack"
        ? { op: kind, unitId: "unit-gone", targetUnitId: "kiw-inf" }
        : kind === "capture"
          ? { op: kind, unitId: "unit-gone", targetId: "key-auckland" }
          : kind === "strength"
            ? { op: kind, unitId: "unit-gone", strength: 10 }
            : { op: kind, unitId: "unit-gone" };
    for (const ref of ["unit-gone", "", undefined]) {
      const candidate = { ...op };
      if (ref === undefined) delete candidate.unitId;
      else candidate.unitId = ref;
      const result = splitStoryUnitOps([candidate], world());
      assert.deepEqual(result.apply, [], `${kind} ${JSON.stringify(ref)}`);
      assert.deepEqual(result.requests, [], `${kind} ${JSON.stringify(ref)}`);
      assert.equal(result.dropped.length, 1, `${kind} ${JSON.stringify(ref)}`);
      assert.match(result.dropped[0].reason, new RegExp(`^${kind} names no`), `${kind} ${JSON.stringify(ref)}`);
    }
  }
});

test("a mixed batch keeps order within each bucket and returns dropped ops as written", () => {
  const ops = [
    moveOp(),
    { op: "move", unitId: "kiw-navy", toLng: 176, toLat: -38 },
    landSpawn(),
    { op: "capture", unitId: "emu-inf", targetId: "key-auckland" },
    { op: "strength", unitId: "emu-armor", strength: 20 },
    { op: "attack", unitId: "emu-inf", targetUnitId: "kiw-inf" },
    { op: "remove", unitId: "emu-garr" },
    { op: "strength", unitId: "kiw-navy", strength: 80 },
    { op: "teleport", unitId: "emu-inf" },
  ];
  const result = splitStoryUnitOps(ops, world());
  assert.deepEqual(result.apply, [ops[1], ops[7]]);
  assert.equal(result.apply[0], ops[1]);
  assert.equal(result.apply[1], ops[7]);
  assert.deepEqual(result.requests.map((request) => request.kind), ["move", "capture", "attack"]);
  assert.equal(result.requests[0].unitId, "emu-inf");
  assert.equal(result.requests[1].targetId, "key-auckland");
  assert.equal(result.requests[2].targetUnitId, "kiw-inf");
  assert.deepEqual(result.dropped.map(({ op }) => op), [ops[2], ops[4], ops[6], ops[8]]);
  assert.equal(result.dropped[0].reason, STORY_UNIT_OP_REASONS.spawnRestricted);
  assert.equal(result.dropped[1].reason, STORY_UNIT_OP_REASONS.landEngineOwns);
  assert.equal(result.dropped[2].reason, STORY_UNIT_OP_REASONS.landEngineOwns);
  assert.equal(result.dropped[3].reason, 'unsupported unit op "teleport"');
});

test("sanitizeOperationalStoryOps returns exactly the ops that keep direct application", () => {
  const ops = [
    moveOp(),
    { op: "move", unitId: "kiw-navy", toLng: 176, toLat: -38 },
    landSpawn(),
    { op: "spawn", unit: { name: "No. 6 Squadron", type: "air", ownerCode: "Kiwiland", lng: 174, lat: -41 } },
    { op: "strength", unitId: "emu-inf", strength: 10 },
    { op: "remove", unitId: "kiw-air" },
  ];
  const kept = sanitizeOperationalStoryOps(ops, world());
  assert.deepEqual(kept, [ops[1], ops[3], ops[5]]);
  assert.equal(kept[0], ops[1]);
  assert.equal(kept[1], ops[3]);
  assert.equal(kept[2], ops[5]);
  // allowSpawn reaches the sanitizer too.
  assert.deepEqual(sanitizeOperationalStoryOps([landSpawn()], world()).length, 0);
  assert.equal(sanitizeOperationalStoryOps([landSpawn()], world(), { allowSpawn: true }).length, 1);
});

// ---- GM/scenario pass-through --------------------------------------------------

test("gmOperationalStoryOps keeps every object op, spawns and land edits included, for the GM/scenario path", () => {
  const ops = [
    landSpawn(),
    moveOp(),
    { op: "strength", unitId: "emu-inf", strength: 50 },
    { op: "remove", unitId: "emu-inf" },
    { op: "spawn", unit: { name: "HMNZS Aotearoa", type: "naval", ownerCode: "Kiwiland", lng: 174, lat: -41 } },
  ];
  const kept = gmOperationalStoryOps(ops);
  assert.equal(kept.length, ops.length);
  ops.forEach((op, index) => assert.equal(kept[index], op));
  assert.notEqual(kept, ops, "a fresh array, so a caller can assign it without aliasing");
  // Malformed input is safe and non-object entries are ignored.
  for (const bad of [null, undefined, "spawn", 7, {}]) {
    assert.deepEqual(gmOperationalStoryOps(bad), [], JSON.stringify(bad));
  }
  assert.deepEqual(gmOperationalStoryOps([null, 7, "x", [], landSpawn()]), [ops[0]]);
});

// ---- malformed input never throws ----------------------------------------------

test("malformed ops, worlds and options are safe and produce a reason for everything dropped", () => {
  const calls = [
    () => splitStoryUnitOps(null, world()),
    () => splitStoryUnitOps(undefined, undefined),
    () => splitStoryUnitOps("oops", null),
    () => splitStoryUnitOps({ op: "move" }, world()),
    () => splitStoryUnitOps([null, undefined, 7, "spawn", [], {}, { op: "" }, { op: "teleport", unitId: "emu-inf" }], world()),
    () => splitStoryUnitOps([
      { op: "move" },
      { op: "move", unitId: "emu-inf", toLng: "east", toLat: "north" },
      { op: "move", unitId: "emu-inf", toLng: null, toLat: undefined },
      { op: "capture", unitId: "emu-inf", targetId: { weird: true } },
      { op: "attack", unitId: "emu-inf", target: { id: null, name: 42 } },
      { op: "spawn" },
      { op: "spawn", unit: null },
      { op: "strength" },
      { op: "remove", unitId: {} },
    ], { units: "not-an-array", markers: [null, "x"], keySettlements: 5 }),
    () => splitStoryUnitOps([moveOp()], world(), null),
    () => splitStoryUnitOps([moveOp()], world(), "allowSpawn"),
  ];
  for (const call of calls) {
    let result;
    assert.doesNotThrow(() => { result = call(); });
    for (const key of ["apply", "requests", "dropped"]) {
      assert.ok(Array.isArray(result[key]), key);
    }
    for (const entry of result.dropped) {
      assert.ok(entry && typeof entry === "object", "dropped entry is an object");
      assert.equal(typeof entry.reason, "string");
      assert.ok(entry.reason.length > 0, "every dropped op says why");
    }
  }
  assert.deepEqual(sanitizeOperationalStoryOps(null, null), []);
  assert.deepEqual(sanitizeOperationalStoryOps([moveOp()], world(), null), []);

  // The malformed-batch world has no readable units: everything is dropped, nothing posted.
  const malformedWorld = { units: "not-an-array", markers: [null, "x"], keySettlements: 5 };
  const result = splitStoryUnitOps([
    null, undefined, 7, "spawn", [], {}, { op: "" }, { op: "teleport", unitId: "emu-inf" },
    { op: "move" }, { op: "move", unitId: "emu-inf", toLng: "east", toLat: "north" },
    { op: "capture", unitId: "emu-inf", targetId: { weird: true } }, { op: "attack", unitId: "emu-inf", target: { id: null, name: 42 } },
    { op: "spawn" }, { op: "spawn", unit: null }, { op: "strength" }, { op: "remove", unitId: {} },
  ], malformedWorld);
  assert.deepEqual(result.apply, []);
  assert.deepEqual(result.requests, []);
  assert.equal(result.dropped.length, 16);
  assert.equal(result.dropped[0].reason, "not a unit operation");
  assert.equal(result.dropped[5].reason, 'unsupported unit op "(blank)"');
  assert.equal(result.dropped[6].reason, 'unsupported unit op "(blank)"');
  assert.equal(result.dropped[7].reason, 'unsupported unit op "teleport"');
  assert.equal(result.dropped[12].reason, "spawn is reserved for the GM console/scenario commands; raise through raiseFormation");
  assert.equal(result.dropped[13].reason, "spawn is reserved for the GM console/scenario commands; raise through raiseFormation");
});

test("the input ops and world are never mutated", () => {
  const ops = [
    moveOp({ targetLabel: "Hamilton", note: "Advance" }),
    { op: "attack", unitId: "emu-inf", targetUnitId: "kiw-inf" },
    { op: "capture", unitId: "emu-inf", targetId: "Auckland" },
    landSpawn(),
    { op: "strength", unitId: "emu-inf", strength: 10 },
    { op: "move", unitId: "kiw-navy", toLng: 176, toLat: -38 },
  ];
  const base = world();
  const opsBefore = JSON.stringify(ops);
  const worldBefore = JSON.stringify(base);
  splitStoryUnitOps(ops, base);
  splitStoryUnitOps(ops, base, { allowSpawn: true });
  sanitizeOperationalStoryOps(ops, base);
  assert.equal(JSON.stringify(ops), opsBefore);
  assert.equal(JSON.stringify(base), worldBefore);
});
