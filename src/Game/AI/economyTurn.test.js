/*! Open Megalomania — fork: time-skip ledger integration tests, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/AI/economyTurn.test.js
//
// The engine ledger on the time skip: MapFacts/forecast/brief before the prompt
// (zero AI, never mutating the world), canonical engine events that survive
// normalizeEvents with their receipt fields, commit-once state with rollback /
// retry idempotence and early-stop (auto-jump / Intervene) re-forecasting, and
// the engine-only zero-AI skip reachable when no provider can answer.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { buildM1Fixture } from "../../engine/economy/m1Fixture.js";
import { normalizeEconomyDefinition } from "../../engine/economy/definitions.js";
import { createEconomyState } from "../../engine/economy/state.js";
import { SYNTHETIC_WORLD, syntheticRegionsFeatureCollection } from "../../engine/map/syntheticMap.js";
import { LEDGER_ENGINE_PHRASE } from "../../engine/economy/schema.js";
import { getActiveEconomy } from "../../runtime/gameFeatures.js";
import { applyEventImpactsToWorld, normalizeEvents, normalizeWorldState } from "../../runtime/gameState.js";
import { reconcileCommittedEconomySites, syncEconomySiteMarkers } from "../../runtime/economySiteSync.js";
import { withAirStrikes } from "./frontApply.js";
import {
  buildLedgerPromptBlock,
  buildTurnMapFacts,
  commitLedgerForTurn,
  engineEventsForTimeline,
  forecastLedgerForSkip,
  isEngineEconomyEvent,
  ledgerForecastForTurn,
  ledgerTurnMode,
  ledgerTurnSettings,
  prepareEngineOnlyTurn,
  reconcileControlRightsForTurn,
} from "./economyTurn.js";
import { applyCaptureControl } from "../../runtime/regionControl.js";

const gameplaySource = fs.readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
const lazySource = fs.readFileSync(new URL("./gameplayLazy.js", import.meta.url), "utf8");
const timeSource = fs.readFileSync(new URL("../GameUI/time.jsx", import.meta.url), "utf8");
const mainSource = fs.readFileSync(new URL("./main.jsx", import.meta.url), "utf8");

const sliceFrom = (source, start, end) => {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `${start} not found`);
  const to = source.indexOf(end, from + start.length);
  assert.ok(to > from, `${end} not found after ${start}`);
  return source.slice(from, to);
};

const fixtureWorld = () => {
  const fixture = buildM1Fixture();
  return {
    fixture,
    world: {
      ...SYNTHETIC_WORLD,
      worldRules: { schemaVersion: 1, economy: { mode: "constrained", plan: "engine-only" } },
      economyDefinition: fixture.definition,
      economy: fixture.state,
      polityOverrides: { Aland: { code: "Aland", name: "Aland", aliases: [], color: "", note: "" } },
      countryStats: { Aland: { indices: { internationalReputation: 10 } } },
    },
  };
};

const game = { country: "Aland", gameDate: "2016-01-01", round: 4 };

test("buildTurnMapFacts reads the rendered map once per world, matches the fixture, and never mutates the world", async () => {
  const { fixture, world } = fixtureWorld();
  const before = JSON.stringify(world);
  let loads = 0;
  const result = await buildTurnMapFacts(world, async () => {
    loads += 1;
    return syntheticRegionsFeatureCollection();
  });
  assert.equal(loads, 1);
  assert.equal(result.mapFacts.fingerprint, fixture.facts.fingerprint);
  assert.deepEqual(result.mapFacts.regionIds, fixture.facts.regionIds);
  assert.equal(result.regions.features.length, fixture.facts.stats.regionCount);
  assert.equal(JSON.stringify(world), before, "MapFacts building leaves the world untouched");

  // A second build for the same world is served from the per-world cache.
  const again = await buildTurnMapFacts(world, async () => {
    loads += 1;
    return syntheticRegionsFeatureCollection();
  });
  assert.equal(loads, 1);
  assert.equal(again.mapFacts, result.mapFacts);

  // A FeatureCollection object is accepted too.
  const direct = await buildTurnMapFacts({ ...world }, syntheticRegionsFeatureCollection());
  assert.equal(direct.mapFacts.fingerprint, fixture.facts.fingerprint);

  // Failure / empty map / abort return null rather than throwing.
  assert.equal(await buildTurnMapFacts({ ...world }, () => { throw new Error("no map"); }), null);
  assert.equal(await buildTurnMapFacts({ ...world }, { type: "FeatureCollection", features: [] }), null);
  assert.equal(await buildTurnMapFacts(null, syntheticRegionsFeatureCollection()), null);
  const controller = new AbortController();
  controller.abort();
  assert.equal(await buildTurnMapFacts({ ...world }, syntheticRegionsFeatureCollection(), { signal: controller.signal }), null);
});

test("the forecast and its Ledger Brief are narrative-gated, native, bounded and read-only", async () => {
  const { world } = fixtureWorld();
  const built = await buildTurnMapFacts(world, syntheticRegionsFeatureCollection());
  const before = JSON.stringify(world);

  // Feature off (the default active features are narrative) or explicit
  // narrative/off -> no forecast at all.
  assert.equal(getActiveEconomy().enabled, false);
  assert.equal(ledgerTurnMode(), "narrative");
  assert.deepEqual(ledgerTurnSettings({ mode: "off" }), { mode: "narrative", plan: "engine-only", enabled: false });
  assert.equal(forecastLedgerForSkip({ world, game, fromDate: "2016-01-01", toDate: "2016-03-31", mode: "narrative", mapFacts: built.mapFacts }), null);
  assert.equal(forecastLedgerForSkip({ world, game, fromDate: "2016-01-01", toDate: "2016-03-31", mode: "off", plan: "engine-only", mapFacts: built.mapFacts }), null);

  // A world with no definition has no ledger, whatever the mode.
  assert.equal(forecastLedgerForSkip({ world: { ...world, economyDefinition: null }, game, fromDate: "2016-01-01", toDate: "2016-03-31", mode: "constrained", mapFacts: built.mapFacts }), null);
  // MapFacts are required.
  assert.equal(forecastLedgerForSkip({ world, game, fromDate: "2016-01-01", toDate: "2016-03-31", mode: "constrained" }), null);

  const prepared = forecastLedgerForSkip({
    world,
    game,
    fromDate: "2016-01-01",
    toDate: "2016-03-31",
    mode: "constrained",
    plan: "engine-only",
    mapFacts: built.mapFacts,
    round: 4,
  });
  assert.equal(prepared.mode, "constrained");
  assert.equal(prepared.forecast.plan, "engine-only");
  assert.equal(prepared.forecast.ticks, 3);
  assert.equal(prepared.events.length, 6);
  assert.equal(prepared.forecast.round, 4);
  assert.ok(prepared.brief.startsWith("[Ledger Brief — engine-owned; mode: constrained; plan: engine-only]"));
  assert.ok(prepared.brief.includes(LEDGER_ENGINE_PHRASE));
  assert.match(prepared.brief, /Aland \(player\)/);
  assert.equal(JSON.stringify(world), before, "forecasting never mutates the world");

  // Shadow mode is advisory: the clock advances and the brief says so, but no
  // binding engine events are emitted; commit stamps the mode actually used.
  const shadow = forecastLedgerForSkip({ world, game, fromDate: "2016-01-01", toDate: "2016-03-31", mode: "shadow", mapFacts: built.mapFacts, round: 4 });
  assert.equal(shadow.mode, "shadow");
  assert.equal(shadow.forecast.ticks, 3);
  assert.equal(shadow.events.length, 0);
  assert.match(shadow.brief, /Mode note: advisory only/);
  const shadowCommitted = commitLedgerForTurn(world, shadow.forecast);
  assert.deepEqual(shadowCommitted.world.worldRules.economy, { mode: "shadow", plan: "engine-only" });
  assert.equal(shadowCommitted.world.economy.ticks, 3);
  assert.deepEqual(shadowCommitted.events, []);

  // The prompt block keeps the engine brief whole and is bounded.
  assert.equal(buildLedgerPromptBlock(""), "");
  assert.equal(buildLedgerPromptBlock(prepared.brief), prepared.brief);
  assert.equal(buildLedgerPromptBlock("plain brief"), "[Ledger Brief]\nplain brief");
  const long = Array.from({ length: 200 }, (_, index) => `line ${index} of the ledger brief`).join("\n");
  const capped = buildLedgerPromptBlock(long);
  assert.ok(capped.length <= 2400, `${capped.length} characters`);
  assert.ok(capped.endsWith("…"));
  assert.ok(prepared.brief.length <= 2400);
});

test("engine events map to canonical timeline events and keep their receipt fields through normalizeEvents", async () => {
  const { world } = fixtureWorld();
  const built = await buildTurnMapFacts(world, syntheticRegionsFeatureCollection());
  const prepared = forecastLedgerForSkip({ world, game, fromDate: "2016-01-01", toDate: "2016-03-31", mode: "constrained", mapFacts: built.mapFacts, round: 7 });
  const mapped = engineEventsForTimeline(prepared.events, { round: 7 });
  assert.equal(mapped.length, 6);
  for (const event of mapped) {
    assert.equal(event.source, "economy");
    assert.equal(event.kind, "engine");
    assert.deepEqual(event.tags, ["Economy"]);
    assert.match(event.id, /^engine-econ-\d{8}-\d{2}$/);
    assert.equal(event.round, 7);
    assert.ok(event.date && event.title && event.description);
    assert.equal(event.playerRelated, false);
    assert.ok(event.impacts && Array.isArray(event.impacts.regionTransfers));
  }
  const shortage = mapped.find((event) => event.code === "shortage" && event.polity === "Cisland");
  assert.ok(shortage, "the fixture's Cisland fuel shortage is on the timeline");
  assert.equal(shortage.resource, "fuel");
  assert.ok(Number.isFinite(shortage.amount) && shortage.amount > 0);
  assert.match(shortage.description, /Cisland is short/);
  assert.equal(isEngineEconomyEvent(shortage), true);
  assert.equal(isEngineEconomyEvent({ id: "event-ai-r0004-20160120-001", source: "ai", kind: "world" }), false);

  // The save normalizer keeps the engine identity and receipt fields: a stored
  // timeline still says what ran short, where and how much.
  const normalized = normalizeEvents(mapped);
  assert.equal(normalized.length, 6);
  const stored = normalized.find((event) => event.id === shortage.id);
  assert.equal(stored.source, "economy");
  assert.equal(stored.kind, "engine");
  assert.equal(stored.code, "shortage");
  assert.equal(stored.polity, "Cisland");
  assert.equal(stored.resource, "fuel");
  assert.equal(stored.amount, shortage.amount);
  assert.equal(stored.round, 7);
  assert.equal(stored.title, shortage.title);
  assert.equal(stored.description, shortage.description);
  assert.ok(stored.date);
  assert.deepEqual(stored.tags, ["Economy"]);

  // Malformed entries and duplicate ids are dropped; order is by date then input.
  const weird = engineEventsForTimeline([
    { id: "engine-econ-20160301-02", date: "2016-03-01", title: "Later", description: "Later event", code: "financing_gap", amount: 12, polity: "Borland", round: 3 },
    { id: "engine-econ-20160131-01", date: "2016-01-31", title: "Earlier", description: "Earlier event", code: "shortage", amount: 2, polity: "Cisland", resource: "fuel", round: 3 },
    { id: "engine-econ-20160131-01", date: "2016-01-31", title: "Duplicate", description: "Same id" },
    { date: "", title: "" },
    { date: "2016-02-01", description: "A description is enough" },
    "not an event",
  ]);
  assert.deepEqual(weird.map((event) => event.title), ["Earlier", "Ledger event", "Later"]);
  assert.equal(weird[1].description, "A description is enough");
  assert.equal(weird[0].source, "economy");
  assert.equal(weird[2].amount, 12);
  // No round passed -> the event's own round survives; no round at all -> none.
  assert.equal(normalizeEvents([{ id: "engine-econ-20160131-01", date: "2016-01-31", title: "No round", description: "x", source: "economy", kind: "engine" }])[0].round, undefined);
});

test("commitLedgerForTurn commits absolute state once, is idempotent on retry, and refuses a stale base", async () => {
  const { fixture, world } = fixtureWorld();
  const built = await buildTurnMapFacts(world, syntheticRegionsFeatureCollection());
  const before = JSON.stringify(world);
  const prepared = forecastLedgerForSkip({ world, game, fromDate: "2016-01-01", toDate: "2016-03-31", mode: "constrained", mapFacts: built.mapFacts, round: 4 });

  const committed = commitLedgerForTurn(world, prepared.forecast);
  assert.equal(committed.committed, true);
  assert.equal(committed.alreadyCommitted, false);
  assert.equal(committed.events.length, 6);
  assert.equal(JSON.stringify(world), before, "commit returns a new world and never mutates the base");
  assert.equal(committed.world.economy.ticks, 3);
  assert.equal(committed.world.economy.lastTickDate, "2016-03-31");
  assert.equal(committed.world.economy.lastCommittedKey, prepared.forecast.key);
  assert.deepEqual(committed.world.worldRules.economy, { mode: "constrained", plan: "engine-only" });
  assert.equal(committed.world.economyDefinition.id, fixture.definition.id);

  // Persisted through the canonical normalizer: the ledger survives a save.
  const normalized = normalizeWorldState(committed.world);
  assert.equal(normalized.economy.ticks, 3);
  assert.equal(normalized.economy.lastCommittedKey, prepared.forecast.key);
  assert.deepEqual(normalized.worldRules.economy, { mode: "constrained", plan: "engine-only" });

  // Retry / held turn / kept turn re-applying the same forecast is a no-op.
  const again = commitLedgerForTurn(committed.world, prepared.forecast);
  assert.equal(again.committed, false);
  assert.equal(again.alreadyCommitted, true);
  assert.deepEqual(again.events, []);
  assert.deepEqual(again.world.economy, committed.world.economy);
  assert.deepEqual(again.world.worldRules, committed.world.worldRules);
  assert.equal(JSON.stringify(committed.world.economy), JSON.stringify(again.world.economy));

  // Rollback: restoring the pre-turn world and committing the same forecast
  // replays the identical ledger and events.
  const restored = JSON.parse(before);
  const replayed = commitLedgerForTurn(restored, prepared.forecast);
  assert.equal(replayed.committed, true);
  assert.deepEqual(replayed.world.economy, committed.world.economy);
  assert.deepEqual(replayed.events, committed.events);

  // A later span advances the ledger; the old forecast is then stale.
  const nextForecast = forecastLedgerForSkip({ world: committed.world, game, fromDate: "2016-03-31", toDate: "2016-04-30", mode: "constrained", mapFacts: built.mapFacts, round: 5 });
  const next = commitLedgerForTurn(committed.world, nextForecast.forecast);
  assert.equal(next.world.economy.ticks, 4);
  assert.throws(() => commitLedgerForTurn(next.world, prepared.forecast), /stale/);
});

test("a world with a definition but no ledger state yet starts from the initial state and commits", async () => {
  const { world } = fixtureWorld();
  const initial = { ...world };
  delete initial.economy;
  const built = await buildTurnMapFacts(initial, syntheticRegionsFeatureCollection());
  const prepared = forecastLedgerForSkip({ world: initial, game, fromDate: "2016-01-01", toDate: "2016-01-31", mode: "constrained", mapFacts: built.mapFacts, round: 1 });
  assert.ok(prepared);
  assert.equal(prepared.forecast.ticks, 1);
  const committed = commitLedgerForTurn(initial, prepared.forecast);
  assert.equal(committed.committed, true);
  assert.equal(committed.world.economy.ticks, 1);
  assert.equal(committed.events.length, 1);
});

const economySiteWorld = async () => {
  const fixture = buildM1Fixture();
  const definition = normalizeEconomyDefinition({
    ...fixture.definition,
    tokens: {
      types: [{ id: "factory", label: "Factory", role: "factory", inputs: [], laborPerCapacity: 1, priority: 60 }],
      instances: [
        { id: "site-alpha", type: "factory", label: "Alpha Works", owner: "Aland", region: "reg-ali-1", capacity: 2 },
        { id: "site-beta", type: "factory", label: "Beta Works", owner: "Borland", region: "reg-bor-1", capacity: 1 },
      ],
    },
  });
  const world = {
    ...SYNTHETIC_WORLD,
    worldRules: { schemaVersion: 1, economy: { mode: "constrained", plan: "engine-only" } },
    economyDefinition: definition,
    economy: createEconomyState(definition, { startDate: "2016-01-01" }),
    polityOverrides: {
      Aland: { code: "Aland", name: "Aland", aliases: [], color: "", note: "" },
      Borland: { code: "Borland", name: "Borland", aliases: [], color: "", note: "" },
    },
    countryStats: { Aland: { indices: { internationalReputation: 10 } } },
    markers: [
      { id: "m-alpha", name: "Alpha Works", kind: "factory", ownerCode: "Aland", status: "active", lng: 2, lat: 2, economySite: { tokenId: "site-alpha", type: "factory" } },
      { id: "m-beta", name: "Beta Works", kind: "factory", ownerCode: "Borland", status: "active", lng: 22, lat: 2, economySite: { tokenId: "site-beta", type: "factory" } },
      { id: "m-ghost", name: "Ghost Works", kind: "factory", ownerCode: "Cisland", status: "active", lng: 52, lat: 2, economySite: { tokenId: "site-ghost", type: "factory" } },
      { id: "m-fort", name: "Fort", kind: "fort", ownerCode: "Aland", status: "active", lng: 5, lat: 5 },
    ],
  };
  const built = await buildTurnMapFacts(world, syntheticRegionsFeatureCollection());
  const prepared = forecastLedgerForSkip({ world, game, fromDate: "2016-01-01", toDate: "2016-01-31", mode: "constrained", mapFacts: built.mapFacts, round: 4 });
  assert.ok(prepared);
  return { world, built, prepared };
};

test("commitLedgerForTurn syncs economy-bound markers with the committed ledger after a capture", async () => {
  const { world, built, prepared } = await economySiteWorld();

  // Synthetic capture inside the forecast's absolute state: site-alpha belongs
  // to Borland while the map marker still says Aland.
  const captured = {
    ...prepared.forecast,
    state: {
      ...prepared.forecast.state,
      tokens: {
        ...prepared.forecast.state.tokens,
        "site-alpha": { ...prepared.forecast.state.tokens["site-alpha"], owner: "Borland" },
      },
    },
  };
  const before = JSON.stringify(world);
  const committed = commitLedgerForTurn(world, captured);
  assert.equal(committed.committed, true);
  assert.equal(JSON.stringify(world), before, "sync never mutates the base world");
  assert.equal(committed.world.economy.tokens["site-alpha"].owner, "Borland");
  const marker = (id) => committed.world.markers.find((entry) => entry.id === id);
  assert.equal(marker("m-alpha").ownerCode, "Borland", "marker ownership follows the committed token");
  assert.equal(marker("m-alpha").status, "active");
  assert.equal(marker("m-beta").ownerCode, "Borland");
  assert.equal(marker("m-ghost").status, "destroyed", "bound marker with no token reads as destroyed");
  assert.equal(marker("m-ghost").ownerCode, "Cisland");
  assert.equal(marker("m-fort").status, "active");
  assert.equal(marker("m-fort").ownerCode, "Aland");

  // With no bound markers the committed world is not given an extra rewrite.
  const plain = { ...world, markers: [] };
  const plainPrepared = forecastLedgerForSkip({ world: plain, game, fromDate: "2016-01-01", toDate: "2016-01-31", mode: "constrained", mapFacts: built.mapFacts, round: 4 });
  const plainCommitted = commitLedgerForTurn(plain, plainPrepared.forecast);
  assert.equal(plainCommitted.world.markers.length, 0);
  assert.equal(syncEconomySiteMarkers(plainCommitted.world), plainCommitted.world);
});

test("a site destroyed by an air strike before the commit is not restored by the forecast, while ledger-built tokens stay", async () => {
  const { world, prepared } = await economySiteWorld();
  const struck = withAirStrikes(world, {
    airStrikes: [{
      id: "air:s-site-alpha", owner: "Aland", kind: "structure", outcome: "unopposed",
      lng: 2, lat: 2, marker: "m-alpha", target: "Alpha Works", status: "destroyed",
    }],
  }, { round: 4, date: "2016-01-05" });
  assert.equal(struck.markers.find((entry) => entry.id === "m-alpha").status, "destroyed");
  assert.equal("site-alpha" in struck.economy.tokens, false, "the air strike removed the bound token");

  // The ledger also completes a new build this tick: a token that exists only
  // in the forecast's absolute state, never in the pre-turn base.
  const builtToken = { owner: "Aland", type: "factory", label: "New Works", region: "reg-ali-2", capacity: 1 };
  const forecast = {
    ...prepared.forecast,
    state: {
      ...prepared.forecast.state,
      tokens: { ...prepared.forecast.state.tokens, "site-new": builtToken },
    },
  };
  const committed = commitLedgerForTurn(struck, forecast);
  const reconciled = reconcileCommittedEconomySites(committed.world, world, struck);
  assert.equal("site-alpha" in reconciled.economy.tokens, false, "the struck site stays destroyed after the commit");
  assert.equal(reconciled.economy.tokens["site-beta"].owner, "Borland", "other ledger tokens remain");
  assert.equal(reconciled.economy.tokens["site-new"]?.owner, "Aland", "a token built by the ledger is kept");
  const marker = (id) => reconciled.markers.find((entry) => entry.id === id);
  assert.equal(marker("m-alpha").status, "destroyed");
  assert.equal(marker("m-beta").ownerCode, "Borland");
  assert.equal(marker("m-fort").status, "active");
  // The reconciled ledger survives the canonical save normalizer: the struck
  // token stays gone and the ledger-built token stays present.
  const persisted = normalizeWorldState(reconciled);
  assert.equal("site-alpha" in persisted.economy.tokens, false);
  assert.equal(persisted.economy.tokens["site-beta"].owner, "Borland");
  assert.equal(persisted.economy.tokens["site-new"]?.owner, "Aland");

  // Nothing removed before the commit: the committed world is returned as-is.
  const untouched = commitLedgerForTurn(world, prepared.forecast);
  assert.equal(reconcileCommittedEconomySites(untouched.world, world, world), untouched.world);
});
test("an early stop or Intervene re-forecasts the span actually applied (and only that span) from the same base", async () => {
  const { world } = fixtureWorld();
  const built = await buildTurnMapFacts(world, syntheticRegionsFeatureCollection());
  const full = forecastLedgerForSkip({ world, game, fromDate: "2016-01-01", toDate: "2016-03-31", mode: "constrained", mapFacts: built.mapFacts, round: 4 });
  assert.equal(full.forecast.ticks, 3);

  // The skip's own forecast is reused only when the span is exactly the one applied.
  const same = ledgerForecastForTurn({ world, game, fromDate: "2016-01-01", toDate: "2016-03-31", forecast: full.forecast, mode: "constrained", round: 4 });
  assert.equal(same.reused, true);
  assert.equal(same.forecast.key, full.forecast.key);
  assert.equal(same.events.length, 6);

  // Auto-jump stopped on 2016-02-15: bounded re-forecast for the actual span.
  const short = ledgerForecastForTurn({ world, game, fromDate: "2016-01-01", toDate: "2016-02-15", forecast: full.forecast, mode: "constrained", mapFacts: built.mapFacts, round: 4 });
  assert.equal(short.reused, false);
  assert.equal(short.forecast.toDate, "2016-02-15");
  assert.equal(short.forecast.ticks, 1);
  assert.equal(short.forecast.carryDaysAfter, 15);
  assert.equal(short.events.length, 1);
  assert.equal(short.events[0].date, "2016-01-31");
  const committedShort = commitLedgerForTurn(world, short.forecast);
  assert.equal(committedShort.committed, true);
  assert.equal(committedShort.world.economy.ticks, 1);
  assert.equal(committedShort.world.economy.carryDays, 15);
  assert.equal(committedShort.events.length, 1);
  // The full-period forecast no longer matches the committed base.
  assert.throws(() => commitLedgerForTurn(committedShort.world, full.forecast), /stale/);

  // Intervene: the journal carries no forecast; with MapFacts the actual span is
  // forecast deterministically (no AI call in this adapter).
  const closingDate = "2016-02-15";
  assert.equal(ledgerForecastForTurn({ world, game, fromDate: "2016-01-01", toDate: closingDate, forecast: null, mode: "constrained" }), null, "no MapFacts -> cannot re-forecast");
  const intervened = ledgerForecastForTurn({ world, game, fromDate: "2016-01-01", toDate: closingDate, forecast: null, mode: "constrained", mapFacts: built.mapFacts, round: 4 });
  assert.equal(intervened.reused, false);
  assert.equal(intervened.forecast.toDate, closingDate);
  assert.equal(intervened.events.length, 1);
  assert.equal(commitLedgerForTurn(world, intervened.forecast).world.economy.ticks, 1);

  // Mode gating holds on the turn path too.
  assert.equal(ledgerForecastForTurn({ world, game, fromDate: "2016-01-01", toDate: "2016-01-31", forecast: full.forecast, mode: "narrative", mapFacts: built.mapFacts }), null);
});

test("prepareEngineOnlyTurn builds a native result payload with engine events and zero AI", async () => {
  const { world } = fixtureWorld();
  const built = await buildTurnMapFacts(world, syntheticRegionsFeatureCollection());
  const before = JSON.stringify(world);
  const prepared = prepareEngineOnlyTurn({
    world,
    game,
    fromDate: "2016-01-01",
    toDate: "2016-01-31",
    turnMode: "jump",
    economyMode: "constrained",
    mapFacts: built.mapFacts,
    round: 4,
    requestedDays: 30,
  });
  assert.ok(prepared);
  assert.equal(JSON.stringify(world), before);
  assert.equal(prepared.mode, "constrained");
  assert.equal(prepared.forecast.ticks, 1);
  assert.equal(prepared.timelineEvents.length, 1);
  assert.equal(prepared.timelineEvents[0].source, "economy");
  assert.equal(prepared.result.generation.source, "engine");
  assert.equal(prepared.result.mode, "jump");
  assert.equal(prepared.result.stopDate, "2016-01-31");
  assert.equal(prepared.result.requestedDays, 30);
  assert.equal(prepared.result.clearActions, false);
  assert.equal(prepared.result.holdOnPlayerFailures, false);
  assert.equal(prepared.result.economyForecast, prepared.forecast);
  assert.equal(prepared.result.economyMode, "constrained");
  assert.deepEqual(prepared.result.events.map((event) => event.id), prepared.timelineEvents.map((event) => event.id));
  assert.match(prepared.result.summary, /1 ledger tick \(constrained\)/);

  // Committing the result's forecast and normalizing keeps the engine events and state.
  const committed = commitLedgerForTurn(world, prepared.result.economyForecast);
  assert.equal(committed.committed, true);
  assert.equal(committed.world.economy.ticks, 1);
  assert.deepEqual(normalizeEvents(prepared.result.events).map((event) => event.id), prepared.result.events.map((event) => event.id));
  assert.equal(normalizeWorldState(committed.world).economy.ticks, 1);

  // Narrative/no map/no definition -> no engine-only turn.
  assert.equal(prepareEngineOnlyTurn({ world, game, fromDate: "2016-01-01", toDate: "2016-01-31", turnMode: "jump", economyMode: "narrative", mapFacts: built.mapFacts, round: 4 }), null);
  assert.equal(prepareEngineOnlyTurn({ world, game, fromDate: "2016-01-01", toDate: "2016-01-31", economyMode: "constrained", round: 4 }), null);
  assert.equal(prepareEngineOnlyTurn({ world: { ...world, economyDefinition: null }, game, fromDate: "2016-01-01", toDate: "2016-01-31", economyMode: "constrained", mapFacts: built.mapFacts, round: 4 }), null);
});

test("an AI polityChanges stats patch writes the country sheet only, never the engine ledger fields", () => {
  const { world } = fixtureWorld();
  const before = JSON.parse(JSON.stringify(world));
  const events = normalizeEvents([{
    id: "event-stats-1",
    date: "2016-02-01",
    kind: "politics",
    title: "A government reshuffle",
    description: "The government recalculates its figures.",
    source: "ai",
    impacts: {
      polityChanges: [{
        code: "Aland",
        stats: {
          indices: { internationalReputation: 55 },
          economy: { ticks: 99 },
          worldRules: { economy: { mode: "abundant" } },
          economyDefinition: { id: "not-the-engine" },
        },
      }],
    },
  }]);
  assert.equal(events[0].impacts.polityChanges.length, 1, "the fixture's stats patch is a valid polity change");
  const applied = applyEventImpactsToWorld({ colors: {}, events, world: JSON.parse(JSON.stringify(before)) });
  assert.deepEqual(applied.world.economy, before.economy, "stats patch cannot advance or alter the ledger state");
  assert.deepEqual(applied.world.worldRules, before.worldRules, "stats patch cannot change the ledger rules");
  assert.deepEqual(applied.world.economyDefinition, before.economyDefinition, "stats patch cannot change the economy definition");
  // The legacy sheet still takes the patch it always did, under countryStats only.
  assert.equal(applied.world.countryStats.Aland.indices.internationalReputation, 55);
  assert.equal(applied.world.countryStats.Aland.economy?.ticks, undefined);
});

// ---- Architecture: the hooks are where the pipeline needs them ----------------

test("the skip forecasts the ledger before any model request and puts its brief on the live prompt", () => {
  const skip = sliceFrom(gameplaySource, "export const simulateTimelineJump = async", "\n// ---- Engine-only time skip");
  assert.match(skip, /const renderedRegionsForForecast = createRenderedRegionsReader\(\);/);
  assert.match(skip, /const mapResult = await buildTurnMapFacts\(bundle\.world, renderedRegionsForForecast, \{ signal \}\);/);
  assert.match(skip, /loadRegions: renderedRegionsForForecast,\s*\n\s*signal,/);
  assert.ok(skip.indexOf("const renderedRegionsForForecast = createRenderedRegionsReader();") < skip.indexOf("await forecastTurnFronts("), "one map read shared by the war forecast and the ledger's MapFacts");
  assert.match(skip, /economyTurn = forecastLedgerForSkip\(\{/);
  assert.match(skip, /fromDate: originDate,\s*\n\s*toDate: targetDate,/);
  assert.match(skip, /round: bundle\.game\?\.round,/);
  assert.match(skip, /const economySettings = ledgerTurnSettings\(\);/);
  assert.ok(skip.indexOf("forecastLedgerForSkip({") < skip.indexOf("const jumpContext = {"), "forecast before the jump context is built");
  assert.ok(skip.indexOf("forecastLedgerForSkip({") < skip.indexOf("await runJumpSegments("), "forecast before the first request segment");
  assert.equal(/runJsonTask\(/.test(skip), false, "the skip's own function asks no model before the forecast");
  assert.match(skip, /if \(economyTurn\?\.brief\) jumpContext\.variables = \{ \.\.\.jumpContext\.variables, economyBrief: economyTurn\.brief \};/);
  // The brief reaches the prompt as a live block (not a static rule), after the fronts block.
  const live = sliceFrom(gameplaySource, "const buildJumpLiveState = async", "\n// The tasks that speak for, to or about");
  assert.match(live, /const ledgerBrief = buildLedgerPromptBlock\(variables\.economyBrief\);\s*\n\s*if \(ledgerBrief\) blocks\.push\(ledgerBrief\);/);
  assert.ok(live.indexOf("const fronts = frontsLiveBlock(") < live.indexOf("const ledgerBrief = buildLedgerPromptBlock"), "after the fronts live block");
  // MapFacts are not put on the jump context (a failed segment holds it).
  const contextBlock = skip.slice(skip.indexOf("economyForecast: economyTurn ? {"), skip.indexOf("economySettings,"));
  assert.equal(/mapFacts/.test(contextBlock), false, "MapFacts stay out of held jump state");
});

test("the finish merges native engine events into the timeline, after the review, and carries the forecast on the result", () => {
  const finish = sliceFrom(gameplaySource, "const finishTimelineJump = async", "\nexport const simulateTimelineJump = async");
  const reviewAt = finish.indexOf("const review = folded");
  const mergeAt = finish.indexOf("merged.events = [...normalizeArray(merged.events), ...economyTimelineEvents];");
  const consequencesAt = finish.indexOf("await applyMapConsequences({");
  assert.ok(reviewAt > -1 && reviewAt < mergeAt, "engine events merge after the review numbered the model's candidates");
  assert.ok(mergeAt < consequencesAt, "engine events merge before the map consequences read the events");
  assert.match(finish, /const economyTimelineEvents = economyForecast \? engineEventsForTimeline\(economyEventInput, \{ round: bundle\.game\?\.round \}\) : \[\];/);
  assert.match(finish, /\bengineEventsForTimeline\(/);
  assert.match(finish, /\beconomyForecast,\s*\n\s*economyMode,/);
  // Early stop: an auto-jump that stopped short re-forecasts the actual span.
  assert.match(finish, /const actualStopDate = normalizeString\(merged\.stopDate\) \|\| targetDate;/);
  assert.match(finish, /forecastLedgerForSkip\(\{\s*\n\s*world: bundle\.world,\s*\n\s*game: bundle\.game,\s*\n\s*fromDate: jumpOriginDate,\s*\n\s*toDate: actualStopDate,/);
  // The result handed to the apply carries no MapFacts (it is parked/stored).
  const resultBlock = finish.slice(finish.indexOf("const result = {"), finish.indexOf("const applyArgs = {"));
  assert.equal(/mapFacts/.test(resultBlock), false);
});

test("the apply keeps engine events out of the model pipeline and appends them once with their engine ids", () => {
  const apply = sliceFrom(gameplaySource, "const applySimulationResult = async ({", "\nconst readSeenGameStateBundle");
  assert.match(apply, /const resultEvents = normalizeArray\(result\.events\);\s*\n\s*const generatedEvents = resultEvents\s*\n\s*\.filter\(\(entry\) => !isEngineEconomyEvent\(entry\)\)/);
  const tallyAt = apply.indexOf("tallyAppliedEvents(receipt, freshEvents);");
  const appendAt = apply.indexOf("freshEvents.push(...engineEntries);");
  const historyAt = apply.indexOf("simulationHistory: [");
  const frontsAt = apply.indexOf("const turnFronts = await applyTurnFronts({");
  assert.ok(tallyAt > -1 && appendAt > tallyAt, "engine events append after the receipt tallied the answer");
  assert.ok(appendAt < frontsAt && appendAt < historyAt, "engine events are on the timeline before impacts and simulationHistory");
  assert.match(apply, /const engineEntries = engineEventsForTimeline\(ledgerPlan\.events \?\? ledgerPlan\.forecast\.events \?\? \[\], \{ round: baseGame\?\.round \}\)\s*\n\s*\.filter\(\(entry\) => !onRecord\.has\(entry\.id\)\);/);
  assert.match(apply, /ledgerEventIds\.push\(\.\.\.engineEntries\.map\(\(entry\) => entry\.id\)\);/);
  assert.match(apply, /excludeEventIds: \[\.\.\.espionageEventIds, \.\.\.lifecycleEventIds, \.\.\.ledgerEventIds, \.\.\.operationalEvents\.map\(\(event\) => event\.id\)\],/);
});

test("the ledger is committed once, after the world impacts and before the restore point and canonical write", () => {
  const apply = sliceFrom(gameplaySource, "const applySimulationResult = async ({", "\nconst readSeenGameStateBundle");
  const commitAt = apply.indexOf("committedLedger = commitLedgerForTurn(nextWorld, ledgerPlan.forecast);");
  const snapshotAt = apply.indexOf("const restorePointSaved = await captureRollbackSnapshot({");
  const writeAt = apply.indexOf("await writeCanonicalTurnState({");
  const politicalAt = apply.indexOf("advancePoliticalBackgroundSimulation({");
  const nextWorldAt = apply.indexOf("let nextWorld = worldWithImpacts;");
  const airAt = apply.indexOf("withAirStrikes(impactedWorld");
  assert.ok(commitAt > -1, "the commit is in the apply");
  assert.ok(nextWorldAt > -1 && nextWorldAt < commitAt, "after nextWorld exists");
  assert.ok(airAt > -1 && airAt < commitAt, "after the turn's world impacts");
  assert.ok(politicalAt > -1 && politicalAt < commitAt, "after the native political background");
  assert.ok(commitAt < snapshotAt, "before the restore point is captured");
  assert.ok(snapshotAt < writeAt, "the restore point precedes the canonical write");
  assert.equal(apply.split("commitLedgerForTurn(").length - 1, 1, "the forecast is committed exactly once per apply");
  assert.equal(/advanceWorldLedger|forecastEconomy\(/.test(apply), false, "the apply never advances a ledger delta or double-ticks");
  // The apply decides the span from the base world and the round's actual stop date.
  assert.match(apply, /const ledgerOriginDate = normalizeString\(baseGame\?\.gameDate\);/);
  assert.match(apply, /const ledgerToDate = normalizeString\(nextGame\?\.gameDate\);/);
  // Only a time skip moves the ledger clock: a Scene (mode "interactive") never ticks it.
  assert.match(apply, /const ledgerTimePasses = result\.mode === "jump" \|\| result\.mode === "auto";/);
  assert.match(apply, /if \(ledgerTimePasses && appliedLedgerSettings\.enabled && baseWorld\?\.economyDefinition && ledgerOriginDate && ledgerToDate\) \{/);
  assert.match(apply, /ledgerPlan = ledgerForecastForTurn\(\{/);
  assert.match(apply, /const mapResult = await buildTurnMapFacts\(baseWorld, createRenderedRegionsReader\(\), \{ signal: projects\?\.signal \}\);/);
  // A base that cannot be committed withdraws the native events rather than leaving half a ledger.
  // A re-apply on an already-committed base is a no-op (alreadyCommitted).
  assert.match(apply, /if \(committedLedger\) \{\s*\n\s*nextWorld = committedLedger\.world;\s*\n\s*if \(committedLedger\.alreadyCommitted\) \{/);
  assert.match(apply, /if \(committedLedger\) \{[\s\S]*?\} else if \(ledgerEventIds\.length\) \{/);
  assert.match(apply, /nextWorld = withLatestTurnEventIds\(nextWorld, \(ids\) => ids\.filter\(\(id\) => !lost\.has\(id\)\)\);/);
});

test("the engine-only skip makes no AI call anywhere on its path and is reachable when nothing can answer", () => {
  const engineOnly = sliceFrom(gameplaySource, "export const simulateEngineOnlyJump = async", "\n// Finish a held jump by running ONLY");
  for (const forbidden of [/runJsonTask\(/, /callAI\(/, /providerFetch/, /afterJumpWritten\(/, /runPostTurnInstitutionBallots/, /requestConflictSheets\(/, /ensureConflictBackends/, /ensureMilitaryFigures\(/]) {
    assert.equal(forbidden.test(engineOnly), false, `engine-only skip must not contain ${forbidden}`);
  }
  assert.match(engineOnly, /prepareEngineOnlyTurn\(\{/);
  assert.match(engineOnly, /const mapResult = ledgerReady \? await buildTurnMapFacts\(bundle\.world, createRenderedRegionsReader\(\), \{ signal \}\) : null;/);
  assert.match(engineOnly, /const operationalOnly = !frontsOn\(\) && operationalSkipAvailable\(bundle\.world\);/);
  assert.match(engineOnly, /await applySimulationResult\(applyArgs\)/);
  assert.match(engineOnly, /engineOnly: true,/);
  assert.match(engineOnly, /review: \{ asked: false, folded: true, parts: \{\}, reasons: \[\], boardShownEvents: \[\], agentReports: \[\], actionOutcomePlan: null \},/);
  assert.match(engineOnly, /throwIfAborted\(signal, "Timeline jump cancelled\."\)/);
  assert.match(engineOnly, /hasSceneInProgress\(bundle\.world\)/);
  // The shared apply reaches no model under engineOnly: background conflict
  // sheets are the one indirect provider request in the apply, and are gated.
  const apply = sliceFrom(gameplaySource, "const applySimulationResult = async ({", "\nconst readSeenGameStateBundle");
  assert.match(apply, /engineOnly = false,/);
  // The call is wrapped in a block so the existing shared backend test (which
  // pins the indented call line) keeps seeing it; the guard is the same.
  assert.match(apply, /if \(!engineOnly\) \{\s*requestConflictSheets\(nextWorld, nextGame\);\s*\}/);
  // Lazy wrapper and the timeline's no-provider fallback.
  assert.match(lazySource, /export const simulateEngineOnlyJump = async \(\.\.\.args\) => \(await gameplay\(\)\)\.simulateEngineOnlyJump\(\.\.\.args\);/);
  assert.match(timeSource, /import \{[^}]*simulateEngineOnlyJump[^}]*\} from "\.\.\/AI\/gameplayLazy\.js";/);
  assert.match(timeSource, /import \{[^}]*getActiveEconomy[^}]*\} from "\.\.\/\.\.\/runtime\/gameFeatures\.js";/);
  assert.match(timeSource, /const noModelCanAnswer = !fallbackEntries\.length \|\| !availability\.canAnswer \|\| !isFallbackListConfigured\(\);/);
  assert.match(timeSource, /import \{[^}]*isFallbackListConfigured[^}]*\} from "\.\.\/AI\/providerConfig\.js";/);
  assert.match(timeSource, /const engineOnlyAvailable = Boolean\(getActiveEconomy\(\)\?\.enabled && worldState\?\.economyDefinition\);/);
  assert.match(timeSource, /const operationalEngineOnlyAvailable = !frontsOn\(\) && operationalSkipAvailable\(worldState\);/);
  assert.match(timeSource, /const useEngineOnly = noModelCanAnswer && \(engineOnlyAvailable \|\| operationalEngineOnlyAvailable\);/);
  assert.match(timeSource, /if \(fallbackEntries\.length && !availability\.canAnswer && !useEngineOnly\) \{/);
  assert.match(timeSource, /\? await simulateEngineOnlyJump\(\{\s*\n\s*days,\s*\n\s*mode,/);
  // A model that IS available still gets the normal AI skip (the branch order).
  assert.ok(timeSource.indexOf("? await simulateEngineOnlyJump({") < timeSource.indexOf(": mode === \"auto\""), "engine-only only on the no-model branch");
});

test("the advisor reads the same ledger brief as the skip and the workspace", () => {
  assert.match(mainSource, /import \{ getActiveEconomy, isActiveFeatureEnabled \} from "\.\.\/\.\.\/runtime\/gameFeatures\.js";/);
  assert.match(mainSource, /import \{ ledgerBriefForWorld \} from "\.\.\/\.\.\/engine\/economy\/integrate\.js";/);
  const advisor = sliceFrom(mainSource, "async function buildAdvisorSystemPrompt", "\n// `speakingAs` names");
  assert.match(advisor, /const advisorEconomy = getActiveEconomy\(\);/);
  assert.match(advisor, /const advisorLedgerBrief = advisorEconomy\?\.enabled && worldData\?\.economyDefinition\s*\n\s*\? ledgerBriefForWorld\(\{\s*\n\s*\.\.\.worldData,/);
  assert.match(advisor, /worldRules: \{ schemaVersion: 1, economy: \{ mode: advisorEconomy\.mode, plan: advisorEconomy\.plan \} \},/);
  assert.match(advisor, /describeWorldLedgersForAdvisor\(worldData, chatData, gameData\?\.country \|\| ""\),\s*\n\s*advisorLedgerBrief,/);
});

// ---------------------------------------------------------------------------
// Stage 3: control-rights reconciliation in the turn commit
// ---------------------------------------------------------------------------

const controlRightsWorld = async () => {
  const fixture = buildM1Fixture();
  const definition = normalizeEconomyDefinition({
    ...fixture.definition,
    // Modern economy so a transferred population persists through the forecast
    // commit/retry normalization (legacy definitions keep their static
    // definition population by design).
    modern: {},
    tokens: {
      types: [{ id: "factory", label: "Factory", role: "factory", inputs: [], laborPerCapacity: 1, priority: 60 }],
      instances: [
        { id: "site-coral", type: "factory", label: "Coral Works", owner: "Aland", region: "reg-ali-2", capacity: 2 },
        { id: "site-coral-depot", type: "factory", label: "Coral Depot", owner: "Aland", region: "reg-ali-2", capacity: 1 },
      ],
    },
  });
  const world = {
    ...SYNTHETIC_WORLD,
    worldRules: { schemaVersion: 1, economy: { mode: "constrained", plan: "engine-only" } },
    economyDefinition: definition,
    economy: createEconomyState(definition, { startDate: "2016-01-01" }),
    keySettlements: {
      "reg-ali-2": [{ id: "key-coral", name: "Coral City", regionId: "reg-ali-2", kind: "city", city: "Coral City", lng: 20, lat: 2, population: 1000, administrative: true, ownerCode: "Aland" }],
      "reg-ali-1": [{ id: "key-west", name: "West City", regionId: "reg-ali-1", kind: "city", city: "West City", lng: 2, lat: 2, population: 9000, administrative: true, ownerCode: "Aland" }],
    },
    markers: [
      { id: "m-coral", name: "Coral Works", kind: "factory", ownerCode: "Aland", status: "active", lng: 20, lat: 2, regionId: "reg-ali-2", economySite: { tokenId: "site-coral", type: "factory" } },
    ],
    polityOverrides: {
      Aland: { code: "Aland", name: "Aland", aliases: [], color: "", note: "" },
      Borland: { code: "Borland", name: "Borland", aliases: [], color: "", note: "" },
    },
    countryStats: { Aland: { indices: { internationalReputation: 10 } } },
  };
  const built = await buildTurnMapFacts(world, syntheticRegionsFeatureCollection());
  return { world, built };
};

test("reconcileControlRightsForTurn moves captured tokens and population and syncs bound markers; it is idempotent", async () => {
  const { world, built } = await controlRightsWorld();
  // Baseline: no capture yet — the first call records the applied state and
  // moves nothing.
  const baseline = reconcileControlRightsForTurn(world, { date: "2016-01-01", round: 1 });
  assert.equal(baseline.controlRights.keys["key-coral"], "Aland");
  assert.equal(baseline.economy.tokens["site-coral"].owner, "Aland");
  assert.equal(baseline.economy.tokens["site-coral"].controller, undefined);
  assert.deepEqual(baseline.economy.polities.Aland.population, world.economy.polities.Aland.population);

  // Borland captures Coral City (key-coral): full control of reg-ali-2. The
  // lead's applyCaptureControl updates keys/markers/regionControl only.
  const captured = applyCaptureControl(baseline, { targetId: "key-coral", captor: "Borland", byUnitId: "unit-1", date: "2016-01-05", round: 2 }).world;
  assert.equal(captured.regionControl["reg-ali-2"].controller, "Borland");
  assert.equal(captured.economy.tokens["site-coral"].owner, "Aland", "capture does not touch the economy");
  const alandBefore = baseline.economy.polities.Aland.population;
  const borlandBefore = baseline.economy.polities.Borland.population;
  // Aland held key-coral 1000 + key-west 9000 = 10000; Coral City's share is 0.1.
  const expectedMoved = Math.round(alandBefore * 0.1);

  const reconciled = reconcileControlRightsForTurn(captured, { date: "2016-01-05", round: 2 });
  for (const tokenId of ["site-coral", "site-coral-depot"]) {
    const token = reconciled.economy.tokens[tokenId];
    assert.equal(token.owner, "Borland", `${tokenId} owner follows control`);
    assert.equal(token.explicitOwner, true);
    assert.equal(token.controller, "Borland");
    assert.equal(token.capturedBy, "Borland");
  }
  assert.equal(reconciled.economy.polities.Aland.population, alandBefore - expectedMoved);
  assert.equal(reconciled.economy.polities.Borland.population, borlandBefore + expectedMoved);
  assert.equal(reconciled.economy.polities.Aland.population + reconciled.economy.polities.Borland.population, alandBefore + borlandBefore, "population is conserved");
  // Bound marker follows the token owner and controller.
  const marker = reconciled.markers.find((entry) => entry.id === "m-coral");
  assert.equal(marker.ownerCode, "Borland");
  assert.equal(marker.controller, "Borland");
  assert.equal(marker.status, "active");
  assert.equal(reconciled.controlRights.keys["key-coral"], "Borland");
  assert.equal(reconciled.controlRights.regions["reg-ali-2"], "Borland");
  assert.equal(reconciled.controlRights.sites["m-coral"], "Borland");
  // Never mutates its input.
  assert.equal(captured.economy.tokens["site-coral"].owner, "Aland");
  assert.equal(captured.controlRights.keys["key-coral"], "Aland");

  // A second call (the gameplay hook after reconcileCommittedEconomySites) is a no-op.
  const again = reconcileControlRightsForTurn(reconciled, { date: "2016-01-05", round: 2 });
  assert.deepEqual(again, reconciled);
  assert.equal(again.economy, reconciled.economy);
  assert.equal(again.markers, reconciled.markers);
  // Save round-trip through the canonical world normalizer keeps the applied
  // control-rights state, the moved population and the token metadata, and a
  // replay on the normalized world moves nothing further.
  const normalized = normalizeWorldState(reconciled);
  assert.deepEqual(normalized.controlRights, reconciled.controlRights);
  assert.equal(normalized.economy.tokens["site-coral"].owner, "Borland");
  assert.equal(normalized.economy.tokens["site-coral"].controller, "Borland");
  assert.equal(normalized.economy.tokens["site-coral"].capturedBy, "Borland");
  assert.equal(normalized.economy.polities.Aland.population, alandBefore - expectedMoved);
  assert.equal(normalized.economy.polities.Borland.population, borlandBefore + expectedMoved);
  const replayed = reconcileControlRightsForTurn(normalized, { date: "2016-01-05", round: 2 });
  assert.deepEqual(replayed.economy, normalized.economy);
  assert.deepEqual(replayed.controlRights, normalized.controlRights);
  // The brief gained the control line; the no-capture baseline brief did not.
  const capturedBrief = forecastLedgerForSkip({ world: reconciled, game, fromDate: "2016-01-05", toDate: "2016-02-05", mode: "constrained", mapFacts: built.mapFacts, round: 2 });
  assert.match(capturedBrief.brief, /Control: .*Controlled: reg-ali-2: Borland/);
  const quietBrief = forecastLedgerForSkip({ world: baseline, game, fromDate: "2016-01-01", toDate: "2016-01-31", mode: "constrained", mapFacts: built.mapFacts, round: 1 });
  assert.doesNotMatch(quietBrief.brief, /Control: /, "a no-capture brief keeps its old shape");
});

test("commitLedgerForTurn reconciles control rights after the forecast commit so the forecast does not overwrite transfers", async () => {
  const { world, built } = await controlRightsWorld();
  const baseline = reconcileControlRightsForTurn(world, { date: "2016-01-01", round: 1 });
  const prepared = forecastLedgerForSkip({ world: baseline, game, fromDate: "2016-01-01", toDate: "2016-01-31", mode: "constrained", mapFacts: built.mapFacts, round: 1 });
  assert.ok(prepared);
  const captured = applyCaptureControl(baseline, { targetId: "key-coral", captor: "Borland", byUnitId: "unit-1", date: "2016-01-20", round: 2 }).world;
  const alandBefore = baseline.economy.polities.Aland.population;
  const borlandBefore = baseline.economy.polities.Borland.population;
  const committed = commitLedgerForTurn(captured, prepared.forecast, { date: "2016-01-31", round: 2 });
  assert.equal(committed.committed, true);
  // The forecast state was computed from the pre-capture base; the commit's
  // post-commit reconciliation moves the tokens and population to Borland.
  assert.equal(committed.world.economy.tokens["site-coral"].owner, "Borland");
  assert.equal(committed.world.economy.tokens["site-coral"].controller, "Borland");
  assert.equal(committed.world.economy.tokens["site-coral-depot"].owner, "Borland");
  assert.equal(committed.world.economy.polities.Aland.population, alandBefore - Math.round(alandBefore * 0.1));
  assert.equal(committed.world.economy.polities.Borland.population, borlandBefore + Math.round(alandBefore * 0.1));
  const marker = committed.world.markers.find((entry) => entry.id === "m-coral");
  assert.equal(marker.ownerCode, "Borland");
  assert.equal(marker.controller, "Borland");
  assert.equal(committed.world.controlRights.keys["key-coral"], "Borland");
  // A retry on the committed world is a no-op with no new events.
  const retried = commitLedgerForTurn(committed.world, prepared.forecast, { date: "2016-01-31", round: 2 });
  assert.equal(retried.alreadyCommitted, true);
  assert.deepEqual(retried.world.economy, committed.world.economy);
  assert.deepEqual(retried.world.controlRights, committed.world.controlRights);
});
