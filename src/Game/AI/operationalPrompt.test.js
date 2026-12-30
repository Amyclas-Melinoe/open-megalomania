/*! Open Megalomania — fork: operational prompt/report tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/AI/operationalPrompt.test.js

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { buildOperationalPromptBlock, buildOperationalReport } from "./operationalPrompt.js";
import { normalizeKeySettlements, normalizeSupplyRules } from "../../runtime/supply.js";

const emu = JSON.parse(fs.readFileSync(new URL("../../../scenarios/emutopia-kiwiland/emutopia-kiwiland.bundle.json", import.meta.url), "utf8")).data.world;
const tiny = JSON.parse(fs.readFileSync(new URL("../../../scenarios/tiny-planet-test-range/tiny-planet-test-range.bundle.json", import.meta.url), "utf8")).data.world;
const prepared = (world) => ({
  ...structuredClone(world),
  keySettlements: normalizeKeySettlements(world.keySettlements),
  supplyRules: normalizeSupplyRules(world.supplyRules),
});

test("the Emutopia report carries the player's supply, upkeep, manpower and formations, and no enemy stock", () => {
  const world = prepared(emu);
  const report = buildOperationalReport(world, { player: "Emutopia" });
  assert.equal(report.active, true);
  assert.equal(report.supply.stock, 2256);
  assert.equal(report.supply.dailyYield, 752);
  assert.equal(report.supply.cityYield, 542);
  assert.equal(report.supply.facilityYield, 210);
  assert.equal(report.supply.dailyUpkeep, 88);
  assert.equal(report.supply.manpowerPool, 171000);
  assert.equal(report.formations.length, 4, "Emutopia's own formations only");
  assert.ok(report.formations.every((unit) => unit.id.startsWith("emu-")));
  assert.equal(report.keySettlements.length, 19);
  const block = buildOperationalPromptBlock(world, { player: "Emutopia", operational: true });
  assert.match(block, /^\[Land Combat and Supply — engine-owned\]/);
  assert.match(block, /engine resolves land movement, zone-of-control contact, engagements, losses, push-back, Withdraw/);
  assert.match(block, /Do not write land battle results/);
  assert.match(block, /Own supply \(Emutopia\): stock 2256\/2256 SP, daily yield 752 SP \(cities 542, facilities 210\), daily upkeep 88 SP/);
  assert.match(block, /manpower pool 171000/);
  assert.match(block, /1st Cassowary Guards/);
  assert.doesNotMatch(block, /Auckland Rifles/, "another power's formations are not listed");
  assert.doesNotMatch(block, /Kiwiland\): stock/);
});

test("Tiny Planet reports 240/240, stock 720 and 8,500 manpower; watchful of its own formations", () => {
  const world = prepared(tiny);
  const report = buildOperationalReport(world, { player: "Redland" });
  assert.equal(report.supply.stock, 720);
  assert.equal(report.supply.dailyYield, 240);
  assert.equal(report.supply.dailyUpkeep, 240);
  assert.equal(report.supply.manpowerPool, 8500);
  assert.equal(report.keySettlements.filter((entry) => entry.controller === "Redland").length, 2);
  assert.ok(report.formations.every((unit) => unit.id.startsWith("red-")));
  const block = buildOperationalPromptBlock(world, { player: "Redland", operational: true });
  assert.match(block, /Own supply \(Redland\): stock 720\/720 SP, daily yield 240 SP/);
  assert.match(block, /daily upkeep 240 SP/);
  assert.match(block, /manpower pool 8500/);
  assert.match(block, /Active engagements: none\./);
  // A fronts-on or non-operational game gets no operational block.
  assert.equal(buildOperationalPromptBlock(world, { player: "Redland", operational: false }), "");
  // A world without a supply registry still gets the engine-owned rule but says supply is not simulated.
  const bare = buildOperationalPromptBlock({ units: [] }, { player: "Nobody", operational: true });
  assert.match(bare, /no key-settlement supply registry/);
});

test("the block is bounded and deterministic", () => {
  const world = prepared(emu);
  const a = buildOperationalPromptBlock(world, { player: "Emutopia", operational: true });
  const b = buildOperationalPromptBlock(world, { player: "Emutopia", operational: true });
  assert.equal(a, b);
  assert.ok(a.length <= 3600, `length ${a.length}`);
});
