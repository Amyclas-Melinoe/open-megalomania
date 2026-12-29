/*! Open Megalomania — fork: the Ledger workspace's view-state and projection contract tests, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/GameUI/ledgerOverview.test.js
//
// The projection itself is tested in src/engine/economy/summary.test.js. This
// pins the exact contract the read-only Ledger panel relies on: which
// projection call each feature/world combination produces, which of the panel's
// five views that lands in, and that the active feature mode wins over the
// last tick's saved mode while the rows stay the actual ledger values. The
// panel's own source checks live in ledgerUiArchitecture.test.js.

import test from "node:test";
import assert from "node:assert/strict";
import { buildM1Fixture } from "../../engine/economy/m1Fixture.js";
import { addRuntimeVariable } from "../../engine/economy/state.js";
import { tickEconomy } from "../../engine/economy/tick.js";
import { projectLedger } from "../../engine/economy/summary.js";
import { economyOf, featureDefaults, resolveFeatures } from "../../../server/gameFeatures.js";

// The panel's own call: definition/state from the world, mode from the active
// feature, player and focus from the game's country (plus the local polity pick).
const project = ({ definition = null, state = null, features = featureDefaults(), player = "Aland", selectedPolity = "" } = {}) => {
  const economy = economyOf(features);
  const activeMode = economy.enabled ? economy.mode : "narrative";
  return projectLedger({ definition, state, mode: activeMode, player, focusPolity: selectedPolity || player });
};

// The panel's view selection, verbatim from ledger.jsx (and pinned there).
const viewOf = (projection, worldReady = true) => (
  !worldReady ? "loading"
    : !projection.installed ? (projection.error ? "error" : "none")
      : projection.mode === "narrative" ? "off" : "ledger"
);

const fixture = () => buildM1Fixture();
const tick = (base, mode = "constrained") => tickEconomy({
  definition: base.definition,
  state: base.state,
  mapFacts: base.facts,
  mode,
  date: "2016-01-31",
});

test("the active feature resolves to the ledger mode the panel asks for", () => {
  assert.deepEqual(economyOf(featureDefaults()), { mode: "narrative", plan: "engine-only", enabled: false }, "the default is off");
  assert.deepEqual(economyOf({ economy: { mode: "off", plan: "engine-only" } }), { mode: "narrative", plan: "engine-only", enabled: false });
  for (const mode of ["shadow", "constrained", "abundant"]) {
    assert.deepEqual(economyOf(resolveFeatures({ economy: { mode } }, {})), { mode, plan: "engine-only", enabled: true });
  }
  // A scenario mode can be overridden by the game; "off" is narrative again.
  assert.equal(economyOf(resolveFeatures({ economy: { mode: "shadow" } }, { economy: { mode: "off" } })).mode, "narrative");
  assert.equal(economyOf(resolveFeatures({ economy: { mode: "shadow" } }, { economy: { mode: "abundant" } })).mode, "abundant");
});

test("an empty world or a game without an economy is its own view, never a crash", () => {
  assert.equal(viewOf(projectLedger({}), false), "loading", "before the world document has loaded");
  const none = project({ features: featureDefaults() });
  assert.equal(none.installed, false);
  assert.equal(none.error, "");
  assert.equal(none.pending, true);
  assert.equal(none.pendingReason, "no-definition");
  assert.deepEqual(none.polities, []);
  assert.equal(viewOf(none), "none");

  // A malformed definition still cannot throw: the panel shows its error view.
  const broken = project({ definition: { id: "broken", resources: [] }, features: { economy: { mode: "constrained" } } });
  assert.equal(broken.installed, false);
  assert.equal(broken.pending, false);
  assert.match(broken.error, /resources must be a non-empty array/);
  assert.deepEqual(broken.polities, []);
  assert.equal(viewOf(broken), "error");
});

test("a scenario with an economy and the feature off is the 'ledger off' view, with no advisory labels", () => {
  const base = fixture();
  const ticked = tick(base);
  const projection = project({ definition: base.definition, state: ticked.state, features: featureDefaults() });
  assert.equal(projection.installed, true);
  assert.equal(projection.mode, "narrative");
  assert.equal(projection.modeLabel, "Narrative");
  assert.equal(projection.advisory, false);
  assert.equal(projection.enforced, false);
  assert.equal(projection.pendingReason, "narrative");
  assert.equal(projection.pending, false, "a saved state does not make a narrative ledger pending");
  assert.equal(viewOf(projection), "off");
  // The panel hides the rows and prints "Ledger off" in narrative; the data is
  // still projected so the summary never has to guess.
  assert.equal(projection.polities.length, 3);
});

test("a definition before the first tick is the pending view with starting values", () => {
  const base = fixture();
  const projection = project({ definition: base.definition, state: null, features: { economy: { mode: "constrained" } } });
  assert.equal(projection.installed, true);
  assert.equal(projection.pending, true);
  assert.equal(projection.pendingReason, "not-run");
  assert.equal(projection.error, "");
  assert.equal(projection.mode, "constrained");
  assert.equal(projection.modeLabel, "Constrained ledger");
  assert.equal(projection.advisory, false);
  assert.equal(projection.lastTickDate, "");
  assert.equal(projection.ticks, 0);
  assert.equal(projection.carryDays, 0);
  assert.equal(viewOf(projection), "ledger");

  const player = projection.polities[0];
  assert.equal(player.polity, "Aland");
  assert.equal(player.isPlayer, true);
  // Starting position: opening stocks and treasury, zero flows.
  assert.equal(player.treasury, 1000);
  assert.deepEqual(player.resources.map((resource) => [resource.label, resource.stock, resource.demand, resource.supplied]), [
    ["Grain", 40, 0, 0],
    ["Fuel", 20, 0, 0],
  ]);
  assert.equal(player.sectors.length, 2);
  assert.ok(player.sectors.every((sector) => sector.output === 0 && sector.capacityUsed === 0 && sector.utilisation === 0));
  assert.equal(player.fiscal.revenue, 0);
  assert.equal(player.fiscal.actualSpending, 0);
  assert.equal(player.fiscal.plannedSpending, 0);
  assert.equal(player.fiscal.financingGap, 0);
  assert.equal(player.fiscal.sandboxSubsidy, 0);
  assert.deepEqual(projection.topBottlenecks, []);
  assert.equal(player.variablesList.length, 0, "no tracked values section unless there are any");
});

test("a state that does not belong to the definition is the error view, with starting rows behind the warning", () => {
  const base = fixture();
  const projection = project({
    definition: base.definition,
    state: { version: 1, definitionId: "someone-else" },
    features: { economy: { mode: "constrained" } },
  });
  assert.equal(projection.installed, true);
  assert.equal(projection.pending, true);
  assert.equal(projection.pendingReason, "state-error");
  assert.match(projection.error, /belongs to definition/);
  assert.equal(viewOf(projection), "ledger", "the header and rows still render; the warning sits above them");
  // Starting values fill the rows instead of the broken state.
  assert.equal(projection.polities.length, 3);
  assert.equal(projection.polities[0].treasury, 1000);
  assert.deepEqual(projection.topBottlenecks, []);
});

test("after a tick the rows are the ticked ledger values, and shadow mode only softens the labels", () => {
  const base = fixture();
  const ticked = tick(base);
  const constrained = project({ definition: base.definition, state: ticked.state, features: { economy: { mode: "constrained" } } });
  assert.equal(constrained.pending, false);
  assert.equal(viewOf(constrained), "ledger");
  assert.equal(constrained.modeLabel, "Constrained ledger");
  assert.equal(constrained.advisory, false);
  assert.equal(constrained.enforced, true);
  assert.equal(constrained.lastTickDate, "2016-01-31");
  assert.equal(constrained.ticks, 1);
  const player = constrained.polities[0];
  assert.equal(player.treasury, 2812);
  assert.equal(player.resources.find((resource) => resource.id === "grain").stock, 130);
  const cisland = constrained.polities.find((polity) => polity.polity === "Cisland");
  const shortage = cisland.resources.find((resource) => resource.id === "fuel");
  assert.equal(shortage.shortage, true);
  assert.equal(shortage.advisory, false);
  assert.equal(constrained.topBottlenecks[0].code, "shortage");
  assert.equal(constrained.topBottlenecks[0].advisory, false);

  const shadow = project({ definition: base.definition, state: ticked.state, features: { economy: { mode: "shadow" } } });
  assert.equal(shadow.mode, "shadow");
  assert.equal(shadow.modeLabel, "Shadow ledger");
  assert.equal(shadow.advisory, true);
  assert.equal(shadow.enforced, false);
  assert.equal(shadow.profile.advisory, true);
  assert.equal(shadow.topBottlenecks.length, 1);
  assert.equal(shadow.topBottlenecks[0].advisory, true, "the panel's Advisory pill keys off this");
  const shadowCisland = shadow.polities.find((polity) => polity.polity === "Cisland");
  assert.equal(shadowCisland.resources.find((resource) => resource.id === "fuel").advisory, true);
  assert.equal(player.treasury, 2812, "shadow shows the same rows");
  assert.equal(viewOf(shadow), "ledger");
});

test("the active feature mode is displayed even when the saved state carries an older tick mode", () => {
  const base = fixture();
  const ticked = tick(base, "constrained");
  assert.equal(ticked.state.lastTick.mode, "constrained");
  // The feature has since been switched: the panel asks with the active mode.
  const abundant = project({ definition: base.definition, state: ticked.state, features: { economy: { mode: "abundant" } } });
  assert.equal(abundant.mode, "abundant");
  assert.equal(abundant.modeLabel, "Abundant ledger");
  assert.equal(abundant.advisory, false);
  assert.equal(abundant.enforced, true);
  assert.equal(abundant.profile.outputMultiplier, 1.25);
  assert.equal(abundant.profile.treasurySubsidy, true);
  // Rows still show what actually happened in the state, not a re-simulation.
  assert.equal(abundant.polities[0].treasury, 2812);
  assert.equal(abundant.polities[0].fiscal.revenue, 2400);
  assert.equal(abundant.ticks, 1);

  const shadow = project({ definition: base.definition, state: ticked.state, features: { economy: { mode: "shadow" } } });
  assert.equal(shadow.mode, "shadow");
  assert.equal(shadow.advisory, true);
  assert.equal(shadow.polities[0].treasury, 2812);
});

test("the focus polity is shown first; the player stays flagged, and every polity is in the bottleneck list", () => {
  const base = fixture();
  const ticked = tick(base);
  const focused = project({ definition: base.definition, state: ticked.state, features: { economy: { mode: "constrained" } }, player: "Aland", selectedPolity: "Cisland" });
  assert.equal(focused.polities[0].polity, "Cisland");
  assert.equal(focused.polities[0].isPlayer, false);
  const back = focused.polities.find((polity) => polity.polity === "Aland");
  assert.equal(back.isPlayer, true);
  assert.equal(back.treasury, 2812);
  // The panel's "other polities" list is everything but the focused row.
  assert.deepEqual(focused.polities.filter((polity) => polity !== focused.polities[0]).map((polity) => polity.polity).sort(), ["Aland", "Borland"]);
  // World bottlenecks come from all polities, not just the focused one.
  assert.equal(focused.topBottlenecks.length, 1);
  assert.equal(focused.topBottlenecks[0].polity, "Cisland");

  // With no pick, the player's own country is first.
  const own = project({ definition: base.definition, state: ticked.state, features: { economy: { mode: "constrained" } }, player: "Aland" });
  assert.equal(own.polities[0].polity, "Aland");
  assert.equal(own.polities[0].isPlayer, true);
  // A country that is not named in the definition leaves the order alone and flags nobody.
  const stranger = project({ definition: base.definition, state: ticked.state, features: { economy: { mode: "constrained" } }, player: "Atlantis" });
  assert.equal(stranger.polities.some((polity) => polity.isPlayer), false);
  assert.equal(stranger.polities[0].polity, "Aland");
});

test("runtime-added tracked values carry their date and are told apart from scenario variables", () => {
  const base = fixture();
  const added = addRuntimeVariable(base.definition, base.state, {
    id: "silver", label: "Silver reserve", kind: "stock", unit: "kg", initial: 10, update: "silver + 1",
  }, { date: "2016-01-01", round: 1 });
  const out = tickEconomy({ definition: added.definition, state: added.state, mapFacts: base.facts, mode: "constrained", date: "2016-01-31" });
  const projection = project({ definition: added.definition, state: out.state, features: { economy: { mode: "constrained" } } });
  const list = projection.polities[0].variablesList;
  assert.equal(list.length, 1);
  assert.deepEqual({
    id: list[0].id, label: list[0].label, kind: list[0].kind, unit: list[0].unit,
    value: list[0].value, addedDate: list[0].addedDate, provenance: list[0].provenance,
  }, {
    id: "silver", label: "Silver reserve", kind: "stock", unit: "kg",
    value: 11, addedDate: "2016-01-01", provenance: "runtime",
  });
  // This is the flag the panel uses for "Since <addedDate>".
  assert.equal(list[0].provenance !== "scenario", true);
  // A definition without variables shows no variables section.
  const plain = project({ definition: base.definition, state: out.state, features: { economy: { mode: "constrained" } } });
  assert.equal(plain.polities[0].variablesList.length, 0);
});
