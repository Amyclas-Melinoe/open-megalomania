/*! Open Megalomania — fork engine: forecast, 30-day clock and commit-once tests, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
import test from "node:test";
import assert from "node:assert/strict";
import { buildM1Fixture } from "./m1Fixture.js";
import { advanceEconomy, commitEconomyForecast, forecastEconomy, monthTicksFor } from "./forecast.js";

const run = (fixture, fromDate, toDate, mode = "constrained", extra = {}) => forecastEconomy({
  definition: fixture.definition,
  state: fixture.state,
  mapFacts: fixture.facts,
  fromDate,
  toDate,
  mode,
  ...extra,
});

test("the 30-day ledger clock: whole-month ticks, carried days and completion-date labels", () => {
  assert.deepEqual(monthTicksFor({ fromDate: "2016-01-01", toDate: "2016-03-31", carryDays: 0 }), {
    elapsedDays: 90, carryDaysBefore: 0, carryDaysAfter: 0, ticks: 3,
    tickDates: ["2016-01-31", "2016-03-01", "2016-03-31"], nextTickDate: "2016-04-30",
  });
  assert.deepEqual(monthTicksFor({ fromDate: "2016-01-01", toDate: "2016-02-01", carryDays: 0 }), {
    elapsedDays: 31, carryDaysBefore: 0, carryDaysAfter: 1, ticks: 1,
    tickDates: ["2016-01-31"], nextTickDate: "2016-03-01",
  });
  // 29 days in February 2016 plus the 1 carried day completes a tick on 1 March.
  assert.deepEqual(monthTicksFor({ fromDate: "2016-02-01", toDate: "2016-03-01", carryDays: 1 }), {
    elapsedDays: 29, carryDaysBefore: 1, carryDaysAfter: 0, ticks: 1,
    tickDates: ["2016-03-01"], nextTickDate: "2016-03-31",
  });
  assert.equal(monthTicksFor({ fromDate: "2016-01-01", toDate: "2016-01-30", carryDays: 0 }).ticks, 0);
  assert.equal(monthTicksFor({ fromDate: "2016-01-01", toDate: "2016-01-30", carryDays: 0 }).carryDaysAfter, 29);
  assert.equal(monthTicksFor({ fromDate: "2016-01-01", toDate: "2016-01-01", carryDays: 17 }).ticks, 0);
  assert.equal(monthTicksFor({ fromDate: "2016-01-01", toDate: "2016-01-01", carryDays: 17 }).carryDaysAfter, 17);
  assert.throws(() => monthTicksFor({ fromDate: "2016-02-01", toDate: "2016-01-01" }), /backward/);
  assert.throws(() => monthTicksFor({ fromDate: "not-a-date", toDate: "2016-01-01" }), /Invalid game date/);
});

test("a three-month skip yields deterministic, hand-verifiable reports and engine events with zero AI calls", () => {
  const fixture = buildM1Fixture();
  const before = JSON.stringify(fixture.state);
  const first = run(fixture, "2016-01-01", "2016-03-31");
  const second = run(fixture, "2016-01-01", "2016-03-31");
  assert.equal(JSON.stringify(fixture.state), before, "forecast never mutates the base state");
  assert.deepEqual(first.state, second.state);
  assert.deepEqual(first.events, second.events);
  assert.deepEqual(first.reports, second.reports);
  assert.equal(first.forecast.plan, "engine-only");
  assert.equal(first.forecast.ticks, 3);
  assert.deepEqual(first.forecast.tickDates, ["2016-01-31", "2016-03-01", "2016-03-31"]);
  assert.equal(first.reports.length, 3);

  // Hand-checked end state after the three January–March ticks:
  //   Aland:  grain 310 t, fuel 50 t, treasury 6,436 cr, debt 0
  //   Borland: grain 0 t, fuel 2 t, treasury 7,014 cr, debt 0
  //   Cisland: grain 0 t, fuel 0 t, treasury 2,900 cr, debt 0
  assert.deepEqual(first.state.polities.Aland.stocks, { grain: 310, fuel: 50 });
  assert.equal(first.state.polities.Aland.treasury, 6436);
  assert.deepEqual(first.state.polities.Borland.stocks, { grain: 0, fuel: 2 });
  assert.equal(first.state.polities.Borland.treasury, 7014);
  assert.deepEqual(first.state.polities.Cisland.stocks, { grain: 0, fuel: 0 });
  assert.equal(first.state.polities.Cisland.treasury, 2900);
  assert.equal(first.state.ticks, 3);
  assert.equal(first.state.carryDays, 0);
  assert.deepEqual(first.state.history.map((entry) => entry.date), ["2016-01-31", "2016-03-01", "2016-03-31"]);
  assert.equal(first.state.lastCommittedKey, "", "forecast alone does not mark the state committed");

  assert.deepEqual(first.reports.map((report) => ({ date: report.date, tick: report.tick })), [
    { date: "2016-01-31", tick: 1 }, { date: "2016-03-01", tick: 2 }, { date: "2016-03-31", tick: 3 },
  ]);
  assert.deepEqual(first.reports[0].polities.Aland.stocks, { grain: 130, fuel: 30 });
  assert.deepEqual(first.reports[1].polities.Aland.stocks, { grain: 220, fuel: 40 });
  assert.deepEqual(first.reports[2].polities.Aland.stocks, { grain: 310, fuel: 50 });

  assert.equal(first.events.length, 6, "three shortages, two input shortages and one grain shortage reach the timeline");
  assert.deepEqual(first.events.map((event) => [event.date, event.code, event.polity]), [
    ["2016-01-31", "shortage", "Cisland"],
    ["2016-03-01", "input_shortage", "Cisland"],
    ["2016-03-01", "shortage", "Cisland"],
    ["2016-03-31", "input_shortage", "Cisland"],
    ["2016-03-31", "shortage", "Cisland"],
    ["2016-03-31", "shortage", "Cisland"],
  ]);
  assert.match(first.events[0].description, /Cisland is short 5 t of Fuel: 1 of 6 supplied/);
  assert.match(first.events[1].description, /Cisland: Farms lost 2 capacity for want of Fuel\./);
  assert.match(first.events[4].description, /Cisland is short 12 t of Grain: 0 of 12 supplied/);
  assert.ok(first.events.every((event) => event.source === "economy" && event.kind === "engine" && /^engine-econ-\d{8}-\d{2}$/.test(event.id)));
  assert.equal(new Set(first.events.map((event) => event.id)).size, first.events.length, "engine event ids are unique");
});

test("carried days and zero-tick spans work across consecutive forecasts and commits", () => {
  const fixture = buildM1Fixture();
  const one = run(fixture, "2016-01-01", "2016-02-01");
  assert.equal(one.forecast.ticks, 1);
  assert.equal(one.state.carryDays, 1);
  const committed = commitEconomyForecast({ state: fixture.state, definition: fixture.definition, forecast: one.forecast });
  assert.equal(committed.committed, true);
  const two = forecastEconomy({ definition: fixture.definition, state: committed.state, mapFacts: fixture.facts, fromDate: "2016-02-01", toDate: "2016-03-01", mode: "constrained" });
  assert.equal(two.forecast.ticks, 1);
  assert.deepEqual(two.forecast.tickDates, ["2016-03-01"]);
  assert.equal(two.state.carryDays, 0);
  const idle = forecastEconomy({ definition: fixture.definition, state: two.state, mapFacts: fixture.facts, fromDate: "2016-03-01", toDate: "2016-03-10", mode: "constrained" });
  assert.equal(idle.forecast.ticks, 0);
  assert.equal(idle.events.length, 0);
  assert.equal(idle.state.ticks, 2);
  assert.equal(idle.state.carryDays, 9);
  const committedIdle = commitEconomyForecast({ state: two.state, definition: fixture.definition, forecast: idle.forecast });
  assert.equal(committedIdle.state.ticks, 2);
  assert.equal(committedIdle.state.carryDays, 9);
});

test("commit-once: retries, rollbacks and replay never double-tick or duplicate engine events", () => {
  const fixture = buildM1Fixture();
  const forecastResult = run(fixture, "2016-01-01", "2016-03-31");
  const forecast = forecastResult.forecast;
  const first = commitEconomyForecast({ state: fixture.state, definition: fixture.definition, forecast });
  assert.equal(first.committed, true);
  assert.equal(first.alreadyCommitted, false);
  assert.equal(first.state.ticks, 3);
  assert.equal(first.state.lastCommittedKey, forecast.key);
  assert.deepEqual({ ...first.state, lastCommittedKey: "" }, forecastResult.state, "only the commit marker differs from the forecast state");
  assert.deepEqual(first.events, forecastResult.events);
  assert.equal(first.events.length, 6);

  // Committing the same forecast again on the committed state is a no-op with no new events.
  const second = commitEconomyForecast({ state: first.state, definition: fixture.definition, forecast });
  assert.equal(second.committed, false);
  assert.equal(second.alreadyCommitted, true);
  assert.deepEqual(second.state, first.state);
  assert.deepEqual(second.events, []);

  // Rollback restores the pre-commit world; re-applying the same forecast gives the same result once.
  const replay = commitEconomyForecast({ state: fixture.state, definition: fixture.definition, forecast });
  assert.equal(replay.committed, true);
  assert.deepEqual(replay.state, first.state);
  assert.deepEqual(replay.events, first.events);

  // A state that moved on makes the old forecast stale instead of silently double-applying it.
  const next = run({ ...fixture, state: first.state }, "2016-03-31", "2016-04-30");
  const moved = commitEconomyForecast({ state: first.state, definition: fixture.definition, forecast: next.forecast });
  assert.equal(moved.committed, true);
  assert.throws(() => commitEconomyForecast({ state: moved.state, definition: fixture.definition, forecast }), /stale/);
});

test("advanceEconomy is forecast + commit in one call and the plan refuses unsupported executors", () => {
  const fixture = buildM1Fixture();
  const result = advanceEconomy({ definition: fixture.definition, state: fixture.state, mapFacts: fixture.facts, fromDate: "2016-01-01", toDate: "2016-03-31", mode: "constrained" });
  assert.equal(result.committed, true);
  assert.equal(result.state.ticks, 3);
  assert.equal(result.events.length, 6);
  assert.equal(result.forecast.plan, "engine-only");
  assert.throws(() => forecastEconomy({ definition: fixture.definition, state: fixture.state, mapFacts: fixture.facts, fromDate: "2016-01-01", toDate: "2016-01-31", plan: "staged" }), /not supported/);
});
