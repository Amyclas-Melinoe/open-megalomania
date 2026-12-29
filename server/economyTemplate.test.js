/*! Open Megalomania — fork: scenario economy keys in a fresh game's world, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// A fresh game inherits the scenario's economy definition and rules in force,
// but never the scenario's runtime ledger state (world.economy). This exercises
// the TEMPLATE_WORLD_OVERRIDE_KEYS path on a scenario that looks like a runtime
// snapshot (which routes creation through buildFreshWorldSeedFromScenario).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import { after, test } from "node:test";
import { OWNER_SCHEMA } from "./ownerMigration.js";

const SERVER_DIR = path.dirname(url.fileURLToPath(import.meta.url));
const STORE_URL = url.pathToFileURL(path.join(SERVER_DIR, "libraryStore.js")).href;
const roots = [];
const writeJson = (file, value) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value), "utf-8");
};
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

test("a fresh game inherits economyDefinition and worldRules from its scenario, not runtime economy state", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "oh-economy-template-"));
  roots.push(root);
  const scenarioDir = path.join(root, "scenarios", "hand-drawn");
  const definition = {
    version: 1,
    id: "template-demo",
    resources: [{ id: "grain" }],
    sectors: [{ id: "farms", output: "grain", outputPerCapacity: 1 }],
    polities: [{ polity: "Testland", population: 100 }],
  };
  writeJson(path.join(scenarioDir, "scenario.json"), { id: "hand-drawn", name: "Hand Drawn World", createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-01T00:00:00.000Z" });
  writeJson(path.join(scenarioDir, "world.json"), {
    ownerSchema: OWNER_SCHEMA,
    economyDefinition: definition,
    worldRules: { economy: { mode: "shadow", plan: "engine-only" } },
    economy: { version: 1, definitionId: "template-demo", sentinel: "runtime-state-must-not-seed-a-new-game" },
    // Looks like a runtime snapshot, so the fresh game is seeded from the clean
    // default plus TEMPLATE_WORLD_OVERRIDE_KEYS instead of copying verbatim.
    lastJumpMode: "jump",
  });
  writeJson(path.join(scenarioDir, "game.json"), { country: "Testland", gameDate: "2030-01-01" });
  for (const key of ["actions", "advisor", "chat", "events"]) writeJson(path.join(scenarioDir, "storage", `${key}.json`), []);
  writeJson(path.join(root, "scenario-manifest.json"), { order: ["hand-drawn"], selectedScenarioId: "hand-drawn", version: 2 });

  const script = `
    const store = await import(${JSON.stringify(STORE_URL)});
    const created = store.createGame({ name: "Fresh", scenarioId: "hand-drawn" });
    process.stdout.write("\\n@@" + JSON.stringify({ id: created.game.id }));
  `;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf-8",
    env: { ...process.env, OH_DATA_DIR: root },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const created = JSON.parse(out.slice(out.lastIndexOf("\n@@") + 3));
  const world = JSON.parse(readFileSync(path.join(root, "games", created.id, "world.json"), "utf8"));
  assert.equal(world.economyDefinition.id, "template-demo");
  assert.deepEqual(world.worldRules, { economy: { mode: "shadow", plan: "engine-only" } });
  assert.equal("economy" in world, false, "world.economy is runtime state and is never inherited from a scenario");
  assert.equal("lastJumpMode" in world, false, "runtime timeline state is likewise not inherited");
});
