/*! Open Megalomania — fork: Capture orders in the standing-order prompt, force posture and unit director, 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/AI/operationalCapturePrompt.test.js
// Needs node_modules: promptContext.js reaches assets.js, which imports maplibre-gl.
//
// Stage 3 adds a standing land order, kind "capture": the formation marches to
// the site's zone of control and is then pinned there while the land engine runs
// the capture timer. The prompt readers must show it as its own standing order:
// never drop it and never mistake it for a move ("en route", "about N km still
// to go"). Stage 4: the native unit director may now issue Attack and Capture
// ops from the story (in operational worlds they become next-skip orders via
// operationalUnitOps.js), so it keeps a Capture op for a valid target and drops
// an Attack whose target formation is not on the map, with a reason.

import test from "node:test";
import assert from "node:assert/strict";

import { buildPendingUnitOrdersText } from "./promptContext.js";
import { buildForcePostureText } from "./forcePosture.js";
import { buildUnitDirectorInput, sanitizeDirectorOrders } from "./nativeUnitDirector.js";

const marching = {
  id: "emu-sunward-armoured",
  name: "Sunward Armoured Group",
  type: "armor",
  ownerCode: "Emutopia",
  strength: 100,
  lng: 153.03,
  lat: -27.47,
  status: "moving",
  posture: "holding",
};
const pinned = {
  id: "emu-1st-cassowary-guards",
  name: "1st Cassowary Guards",
  type: "infantry",
  ownerCode: "Emutopia",
  strength: 100,
  lng: 174.76,
  lat: -36.85,
  status: "capturing",
  posture: "holding",
};
const captureOrder = (unitId, overrides = {}) => ({
  id: `player-capture-${unitId}`,
  unitId,
  kind: "capture",
  targetId: "key-auckland",
  targetKind: "key",
  targetOwner: "Kiwiland",
  targetLabel: "Auckland",
  toLng: 174.76,
  toLat: -36.85,
  radiusKm: 0,
  untilRound: 0,
  issuedAt: "2026-12-31",
  issuedRound: 1,
  ...overrides,
});
const world = {
  units: [marching, pinned],
  pendingUnitOrders: [captureOrder(marching.id), captureOrder(pinned.id)],
};

test("a Capture order is listed once as its own standing land order, not dropped and not reported as a move", () => {
  const text = buildPendingUnitOrdersText(world);
  const rows = text.split("\n");
  assert.equal(rows.length, 2, "one row per standing order, no duplicates");
  assert.match(text, /Sunward Armoured Group \(armor, owner Emutopia\) has a Capture order for Auckland; the land engine marches it to the site and runs the capture timer once it is in position\./);
  assert.match(text, /1st Cassowary Guards \(infantry, owner Emutopia\) has a Capture order for Auckland; it is pinned at the site capturing it and the land engine runs the capture timer\./);
  assert.doesNotMatch(text, /is en route|still to go|lat |lng /, "a Capture order is never reported as a move");
  assert.doesNotMatch(text, /player-capture-|key-auckland/, "no internal order or target ids");
});

test("a Capture order without a label falls back to a plain description, and move orders still read as moves", () => {
  const bare = buildPendingUnitOrdersText({
    units: [{ ...marching, status: "idle" }],
    pendingUnitOrders: [{ id: "o1", unitId: marching.id, kind: "capture", targetId: "marker-port-cairns", targetKind: "site", toLng: 145.77, toLat: -16.92 }],
  });
  assert.match(bare, /has a Capture order for a hostile settlement or site; the land engine marches it to the site/);
  assert.doesNotMatch(bare, /marker-port-cairns/);
  const move = buildPendingUnitOrdersText({
    units: [{ ...marching, lng: 150, lat: -30 }],
    pendingUnitOrders: [{ id: "o2", unitId: marching.id, kind: "move", targetLabel: "Perth", toLng: 115.86, toLat: -31.95 }],
  });
  assert.match(move, /is en route to Perth — .* about \d+ km still to go\./);
});

test("force posture describes a capture as advancing to capture or holding and capturing, never as a move with a distance", () => {
  const text = buildForcePostureText(
    [marching, pinned],
    [captureOrder(marching.id, { toLng: 170, toLat: -38 }), captureOrder(pinned.id)],
    null,
    "Emutopia",
  );
  assert.match(text, /advancing to capture Auckland/);
  assert.match(text, /holding and capturing Auckland/);
  assert.doesNotMatch(text, /under orders to Auckland|still to go/);
  // No label: a plain phrase instead of a coordinate pair or an id.
  const bare = buildForcePostureText([marching], [{ unitId: marching.id, kind: "capture", toLng: 174.76, toLat: -36.85 }], null, "Emutopia");
  assert.match(bare, /advancing to capture a hostile settlement or site/);
  assert.doesNotMatch(bare, /under orders to lat|key-auckland/);
  // A pinned formation whose status is capturing is already at the site.
  const pinnedNoPosture = buildForcePostureText(
    [{ ...pinned, posture: "" }],
    [captureOrder(pinned.id)],
    null,
    "Emutopia",
  );
  assert.match(pinnedNoPosture, /holding and capturing Auckland/);
});

test("the native unit director sees a Capture order as a standing capture order and may issue Attack/Capture from the story", () => {
  const input = buildUnitDirectorInput({
    events: [{
      title: "The 1st Cassowary Guards capture Auckland",
      description: "The 1st Cassowary Guards assault and capture Auckland, the enemy falling back.",
      kind: "military",
      impacts: {},
    }],
    world,
  });
  assert.ok(input, "the military event reaches the unit director");
  const sunward = input.units.find((unit) => unit.id === marching.id);
  const guards = input.units.find((unit) => unit.id === pinned.id);
  assert.deepEqual(sunward.standingOrder, { kind: "capture", target: "Auckland" });
  assert.deepEqual(guards.standingOrder, { kind: "capture", target: "Auckland" });
  // Without a label the standing order still says what it is for, not "move".
  const bare = buildUnitDirectorInput({
    events: [{ title: "The guards advance on the port", description: "The formation marches toward the port.", kind: "military", impacts: {} }],
    world: { units: [marching], pendingUnitOrders: [{ unitId: marching.id, kind: "capture", targetId: "marker-port-cairns", toLng: 145.77, toLat: -16.92 }] },
  });
  assert.equal(bare.units.find((unit) => unit.id === marching.id).standingOrder.kind, "capture");
  assert.equal(bare.units.find((unit) => unit.id === marching.id).standingOrder.target, "a hostile settlement or site");

  // Stage 4: a story event can make the director write a Capture order for a
  // real target; an Attack naming a formation that is not on the map is dropped
  // with a reason that names it.
  const sanitized = sanitizeDirectorOrders({
    events: [{
      title: "The 1st Cassowary Guards capture Auckland",
      description: "The 1st Cassowary Guards assault and capture Auckland.",
      kind: "military",
      impacts: {},
    }],
    orders: [{
      eventIndex: 0,
      unitOps: [
        { op: "capture", unitId: pinned.id, targetId: "key-auckland", targetKind: "key" },
        { op: "attack", unitId: pinned.id, targetUnitId: "kiw-auckland-rifles" },
        { op: "move", unitId: pinned.id, toLng: 174.8, toLat: -36.9 },
      ],
    }],
    units: [marching, pinned],
    game: {},
  });
  const accepted = sanitized.acceptedByEvent.get(0) || [];
  assert.deepEqual(accepted.map((op) => op.op), ["capture", "move"], "the Capture and the move are kept; the unresolved Attack is not");
  const rejected = sanitized.diagnostics.filter((entry) => entry.action === "DROP").map((entry) => entry.op).sort();
  assert.deepEqual(rejected, ["attack"]);
  assert.match(
    sanitized.diagnostics.find((entry) => entry.op === "attack" && entry.action === "DROP").reason,
    /attack target kiw-auckland-rifles does not identify a current unit/,
  );
});
