/*! Open Megalomania — the player's AI command settings tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/playerCommand.test.js
//
// Runs without node_modules: playerCommand.js imports nothing.
//
// The invariant: older saves with no playerCommand read as defaults; the
// directive is bounded and a direction, not an order; the delegation switches
// are opt-in booleans, "replace my manual orders" only works with `troops`;
// every write is stamped and never mutates the world it came from.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import {
  DEFAULT_PLAYER_COMMAND,
  PLAYER_COMMAND_MAX_CHARS,
  delegationOf,
  normalizeDelegation,
  normalizePlayerCommand,
  playerCommandOf,
  withPlayerCommand,
} from "./playerCommand.js";

test("playerCommand.js is import-free so gameState.js can import it without a cycle", () => {
  const source = fs.readFileSync(new URL("./playerCommand.js", import.meta.url), "utf8");
  assert.equal(/^\s*import\s/m.test(source), false, "no static imports");
  assert.equal(/import\s*\(/.test(source), false, "no dynamic imports");
  assert.equal(/require\s*\(/.test(source), false, "no require");
});

test("defaults: no directive, every delegation off, round 0", () => {
  assert.deepEqual(DEFAULT_PLAYER_COMMAND, {
    directive: "",
    delegation: { troops: false, replaceManual: false, raising: false, war: false, construction: false },
    updatedAt: "",
    updatedRound: 0,
  });
  assert.ok(Object.isFrozen(DEFAULT_PLAYER_COMMAND));
  assert.ok(Object.isFrozen(DEFAULT_PLAYER_COMMAND.delegation));
  assert.deepEqual(normalizePlayerCommand(undefined), DEFAULT_PLAYER_COMMAND);
  assert.deepEqual(normalizePlayerCommand(null), DEFAULT_PLAYER_COMMAND);
  assert.deepEqual(normalizePlayerCommand("garbage"), DEFAULT_PLAYER_COMMAND);
  assert.deepEqual(normalizePlayerCommand([]), DEFAULT_PLAYER_COMMAND);
  // An older save with no playerCommand reads as defaults, and does not write one.
  assert.deepEqual(playerCommandOf({}), DEFAULT_PLAYER_COMMAND);
  assert.deepEqual(playerCommandOf(null), DEFAULT_PLAYER_COMMAND);
  assert.equal("playerCommand" in { playerGoals: {} }, false);
});

test("normalize: directive is trimmed, whitespace-collapsed and capped; switches are real booleans", () => {
  const long = normalizePlayerCommand({ directive: `  ${"x".repeat(900)}  ` });
  assert.equal(long.directive.length, PLAYER_COMMAND_MAX_CHARS);
  assert.equal(normalizePlayerCommand({ directive: "Take   Wellington\nand hold  the coast" }).directive, "Take Wellington and hold the coast");
  assert.equal(normalizePlayerCommand({ directive: 42 }).directive, "42");
  const normalized = normalizePlayerCommand({
    delegation: { troops: 1, replaceManual: "yes", raising: true, war: "true", construction: 0, bogus: true },
    updatedAt: "  1864-02-01  ",
    updatedRound: "7",
  });
  assert.deepEqual(normalized.delegation, {
    troops: false,
    replaceManual: false,
    raising: true,
    war: false,
    construction: false,
  });
  assert.equal(normalized.updatedAt, "1864-02-01");
  assert.equal(normalized.updatedRound, 7);
  assert.equal(normalizePlayerCommand({ updatedRound: -3 }).updatedRound, 0);
  assert.equal(normalizePlayerCommand({ updatedRound: "abc" }).updatedRound, 0);
});

test("replace my manual orders only means anything while the AI may order my formations", () => {
  assert.equal(normalizeDelegation({ replaceManual: true }).replaceManual, false);
  assert.equal(normalizeDelegation({ troops: true, replaceManual: true }).replaceManual, true);
  assert.equal(normalizeDelegation({ troops: true }).replaceManual, false);
  assert.equal(normalizeDelegation(null).troops, false);
});

test("withPlayerCommand sets and clears the directive, stamps the date and round, and never mutates the world", () => {
  const before = { country: "Kiwiland", playerGoals: { Kiwiland: { text: "Hold the coast" } } };
  const frozen = JSON.parse(JSON.stringify(before));
  const set = withPlayerCommand(before, { directive: "  Build up the economy " }, { date: "1864-03-01", round: 4 });
  assert.deepEqual(before, frozen, "the input world is untouched");
  assert.notEqual(set, before);
  assert.deepEqual(set.playerCommand, {
    directive: "Build up the economy",
    delegation: { troops: false, replaceManual: false, raising: false, war: false, construction: false },
    updatedAt: "1864-03-01",
    updatedRound: 4,
  });
  assert.equal(set.country, "Kiwiland", "the rest of the world is carried over");
  assert.deepEqual(set.playerGoals, before.playerGoals, "the standing goal is untouched");
  assert.equal(playerCommandOf(set).directive, "Build up the economy");

  // Clearing the directive keeps the delegation and stamps the change.
  const cleared = withPlayerCommand(set, { directive: "   " }, { date: "1864-04-01", round: 5 });
  assert.equal(cleared.playerCommand.directive, "");
  assert.equal(cleared.playerCommand.updatedAt, "1864-04-01");
  assert.equal(cleared.playerCommand.updatedRound, 5);
  assert.deepEqual(cleared.playerCommand.delegation, set.playerCommand.delegation);
  assert.equal(set.playerCommand.directive, "Build up the economy", "the earlier world is untouched");

  // An overlong directive is cut on the way in.
  assert.equal(withPlayerCommand({}, { directive: "y".repeat(900) }).playerCommand.directive.length, PLAYER_COMMAND_MAX_CHARS);
});

test("withPlayerCommand merges partial delegation patches and gates replaceManual on troops", () => {
  let world = withPlayerCommand({}, { delegation: { troops: true } }, { date: "1864-03-01", round: 4 });
  assert.deepEqual(delegationOf(world), { troops: true, replaceManual: false, raising: false, war: false, construction: false });

  world = withPlayerCommand(world, { delegation: { raising: true, war: true } }, { date: "1864-03-01", round: 4 });
  assert.deepEqual(delegationOf(world), { troops: true, replaceManual: false, raising: true, war: true, construction: false });

  world = withPlayerCommand(world, { delegation: { replaceManual: true } }, { date: "1864-03-02", round: 5 });
  assert.deepEqual(delegationOf(world), { troops: true, replaceManual: true, raising: true, war: true, construction: false });

  // Turning troops off turns replaceManual off with it, and leaves the rest.
  world = withPlayerCommand(world, { delegation: { troops: false } }, { date: "1864-03-03", round: 6 });
  assert.deepEqual(delegationOf(world), { troops: false, replaceManual: false, raising: true, war: true, construction: false });

  // Asking for replaceManual alone while troops is off does not arm it.
  world = withPlayerCommand(world, { delegation: { replaceManual: true } });
  assert.equal(delegationOf(world).replaceManual, false);
  assert.equal(delegationOf(world).raising, true, "the other switches are kept");

  // Toggling on replaceManual together with troops in one patch works.
  world = withPlayerCommand(world, { delegation: { troops: true, replaceManual: true } });
  assert.deepEqual(delegationOf(world), { troops: true, replaceManual: true, raising: true, war: true, construction: false });

  // The construction permission is a plan permission; it persists too.
  world = withPlayerCommand(world, { delegation: { construction: true } });
  assert.equal(delegationOf(world).construction, true);
});

test("withPlayerCommand keeps the old stamp when no date or round is given and copes with junk input", () => {
  const stamped = withPlayerCommand({}, { directive: "Hold the coast", delegation: { war: true } }, { date: "1864-03-01", round: 4 });
  const patched = withPlayerCommand(stamped, { delegation: { war: false } });
  assert.equal(patched.playerCommand.updatedAt, "1864-03-01", "the old stamp is kept");
  assert.equal(patched.playerCommand.updatedRound, 4);
  assert.equal(playerCommandOf(patched).directive, "Hold the coast");

  const fromJunk = withPlayerCommand(null, { directive: "Build", delegation: "nope" }, { date: 0, round: -2 });
  assert.equal(playerCommandOf(fromJunk).directive, "Build");
  assert.deepEqual(delegationOf(fromJunk), { troops: false, replaceManual: false, raising: false, war: false, construction: false });
  assert.equal(playerCommandOf(fromJunk).updatedRound, 0);

  // Delegation patches cannot smuggle extra keys, and a fresh reading is returned.
  const unknown = withPlayerCommand({}, { delegation: { nukes: true, troops: true } });
  assert.deepEqual(delegationOf(unknown), { troops: true, replaceManual: false, raising: false, war: false, construction: false });
  const delegation = delegationOf(unknown);
  delegation.troops = false;
  assert.equal(delegationOf(unknown).troops, true, "editing the returned object does not change the world's copy");
});

test("a saved playerCommand survives a JSON round-trip and normalizes back to the same reading", () => {
  const world = withPlayerCommand({}, { directive: "Take Wellington and hold the coast; build up the economy", delegation: { troops: true, raising: true, construction: true, war: true, replaceManual: true } }, { date: "1879-06-01", round: 9 });
  const restored = JSON.parse(JSON.stringify(world));
  assert.deepEqual(playerCommandOf(restored), playerCommandOf(world));
  assert.deepEqual(normalizePlayerCommand(restored.playerCommand), world.playerCommand);
});
