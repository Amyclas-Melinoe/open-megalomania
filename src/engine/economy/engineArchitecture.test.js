/*! Open Megalomania — fork engine: architecture guards (pure, zero-AI, map-agnostic), 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (relative) => readFileSync(new URL(relative, import.meta.url), "utf8");
const ENGINE_FILES = [
  "./schema.js",
  "./formula.js",
  "./definitions.js",
  "./context.js",
  "./state.js",
  "./commands.js",
  "./tick.js",
  "./forecast.js",
  "./summary.js",
  "./integrate.js",
  "./m1Fixture.js",
  // Open Megalomania fork: modern industrial economy (2026-12-30). These stay
  // name-agnostic like the rest of the engine; the equipment catalog and the
  // modern scenario preset below carry scenario data (resource names).
  "./modernDefinition.js",
  "./modernState.js",
  "./modernTick.js",
  "../map/mapFacts.js",
  "../map/syntheticMap.js",
];
// Scenario data shipped with the engine: the modern equipment catalog and the
// preset builder legitimately name scenario resources. They are still held to
// the purity guard (no AI, network, storage, clock or randomness).
const SCENARIO_DATA_FILES = [
  "./modernEquipment.js",
  "./modernPreset.js",
];
// The fixture files are allowed to name the fictional polities/resources; the
// engine modules themselves must stay name-agnostic.
const NON_FIXTURE_FILES = ENGINE_FILES.filter((file) => !/m1Fixture|syntheticMap/.test(file));

test("the ledger engine is pure: no AI, network, browser storage, wall clock or randomness", () => {
  for (const file of [...ENGINE_FILES, ...SCENARIO_DATA_FILES]) {
    const source = read(file);
    const label = file;
    assert.doesNotMatch(source, /from\s+["'][^"']*(Game\/AI|main\.jsx|React|react|express|node:http|node:https)/, `${label} must not import AI/UI/server code`);
    assert.doesNotMatch(source, /\bfetch\s*\(|XMLHttpRequest|WebSocket\b/, `${label} must not call the network`);
    assert.doesNotMatch(source, /\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|\bdocument\.|\bwindow\./, `${label} must be browser-free`);
    assert.doesNotMatch(source, /\bMath\.random\s*\(|\bDate\.now\s*\(|\bperformance\.now\s*\(/, `${label} must be deterministic`);
    assert.doesNotMatch(source, /runJsonTask|providerFetch|sendMessage|sendDiplomaticMessage|startChat|startDiplomaticChat/, `${label} must not call the AI provider layer`);
  }
  // The forecast function returns engine-only events and no model-call surface.
  const forecast = read("./forecast.js");
  assert.match(forecast, /LEDGER_PLANS/);
  assert.match(forecast, /commitEconomyForecast/);
  assert.doesNotMatch(forecast, /runJsonTask|sendMessage|providerFetch/);
  const tick = read("./tick.js");
  assert.match(tick, /export const tickEconomy/);
  assert.doesNotMatch(tick, /runJsonTask|sendMessage|providerFetch/);
});

test("no fixture polity, region or resource name is hard-coded into the engine modules", () => {
  const forbidden = ["Aland", "Borland", "Cisland", "reg-ali-", "reg-bor-", "reg-isl-", "fuelworks", "grain", "fuel", "silver", "Riverlands"];
  for (const file of NON_FIXTURE_FILES) {
    const source = read(file);
    for (const word of forbidden) {
      assert.equal(source.includes(word), false, `${file} must not hard-code "${word}"`);
    }
  }
  // The stock Modern Day country names never appear either.
  for (const file of NON_FIXTURE_FILES) {
    const source = read(file);
    for (const word of ["Singapore", "Malaysia", "Belgium", "Netherlands", "MYS.", "SGP."]) {
      assert.equal(source.includes(word), false, `${file} must not hard-code Earth geography "${word}"`);
    }
  }
});
