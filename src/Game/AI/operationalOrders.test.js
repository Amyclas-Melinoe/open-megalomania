/*! Open Megalomania — fork: Stage 4 operationalOrders decoder and next-skip prompt blocks, 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/AI/operationalOrders.test.js
//
// Covers the two new prompt surfaces of Stage 4:
//   - operationalOrderLines.js: decodeOperationalOrders / formatOperationalOrderLine
//     (the `operationalOrders` text transport for next-period orders);
//   - operationalPrompt.js: `[Engine Report — Already Resolved]` (forecast) and
//     `[Operational Orders — for the NEXT skip]` (formations, delegation, rules).

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import {
  MAX_OPERATIONAL_ORDER_REQUESTS,
  decodeOperationalOrders,
  formatOperationalOrderLine,
} from "./operationalOrderLines.js";
import {
  buildOperationalOrdersPromptBlock,
  buildOperationalPromptBlock,
  buildOperationalReport,
} from "./operationalPrompt.js";
import { normalizeKeySettlements, normalizeSupplyRules } from "../../runtime/supply.js";

const emu = JSON.parse(fs.readFileSync(new URL("../../../scenarios/emutopia-kiwiland/emutopia-kiwiland.bundle.json", import.meta.url), "utf8")).data.world;
const prepared = (world) => ({
  ...structuredClone(world),
  keySettlements: normalizeKeySettlements(world.keySettlements),
  supplyRules: normalizeSupplyRules(world.supplyRules),
});

// ---- decoder -----------------------------------------------------------------

test("decodes every line type into bridge requests", () => {
  const text = [
    'ORDER owner="Kiwiland" unit="kiw-auckland-rifles" kind="attack" target="emu-1st-cassowary-guards" reason="break the guards"',
    'ORDER owner="Kiwiland" unit="kiw-wellington-city-rifles" kind="move" toLng="147.2" toLat="-37.8" reason="march north"',
    'ORDER owner="Kiwiland" unit="kiw-wellington-guards" kind="capture" target="key-auckland" reason="take the port"',
    'ORDER owner="Kiwiland" unit="kiw-auckland-rifles" kind="hold"',
    'ORDER owner="Kiwiland" unit="kiw-auckland-rifles" kind="withdraw" reason="too strong"',
    'RAISE owner="Kiwiland" city="key-auckland" echelon="battalion" class="infantry" name="2nd Auckland Rifles"',
    'RAISE owner="Kiwiland" city="key-auckland" unit="kiw-auckland-rifles" echelon="brigade" class="infantry"',
    'WAR owner="Kiwiland" target="Emutopia" reason="claims ignored"',
  ].join("\n");
  const { requests, rejected } = decodeOperationalOrders(text);
  assert.deepEqual(rejected, []);
  assert.equal(requests.length, 8);
  assert.deepEqual(requests[0], {
    type: "order",
    owner: "Kiwiland",
    unitId: "kiw-auckland-rifles",
    kind: "attack",
    targetId: "emu-1st-cassowary-guards",
    targetUnitId: "emu-1st-cassowary-guards",
    reason: "break the guards",
  });
  assert.equal(requests[1].type, "order");
  assert.equal(requests[1].kind, "move");
  assert.equal(requests[1].targetId, undefined, "a move with coordinates has no target id");
  assert.equal(requests[1].toLng, 147.2);
  assert.equal(requests[1].toLat, -37.8);
  assert.equal(requests[1].reason, "march north");
  assert.deepEqual(requests[2], {
    type: "order",
    owner: "Kiwiland",
    unitId: "kiw-wellington-guards",
    kind: "capture",
    targetId: "key-auckland",
    reason: "take the port",
  });
  assert.deepEqual(requests[3], { type: "order", owner: "Kiwiland", unitId: "kiw-auckland-rifles", kind: "hold", reason: "" });
  assert.deepEqual(requests[4], { type: "order", owner: "Kiwiland", unitId: "kiw-auckland-rifles", kind: "withdraw", reason: "too strong" });
  assert.deepEqual(requests[5], {
    type: "raise",
    owner: "Kiwiland",
    cityId: "key-auckland",
    echelon: "battalion",
    maneuverClass: "infantry",
    unitId: "",
    name: "2nd Auckland Rifles",
  });
  assert.deepEqual(requests[6], {
    type: "raise",
    owner: "Kiwiland",
    cityId: "key-auckland",
    echelon: "brigade",
    maneuverClass: "infantry",
    unitId: "kiw-auckland-rifles",
    name: "",
  });
  assert.deepEqual(requests[7], { type: "war", owner: "Kiwiland", target: "Emutopia", reason: "claims ignored" });
});

test("tolerates omitted optional keys, human names, unquoted values, extra spaces, single quotes, bullets and fences", () => {
  const text = [
    "```",
    '- ORDER unit="Auckland Rifles" kind=attack target="1st Cassowary Guards"',
    "* ORDER owner='Kiwiland'   unit = 'Wellington City Rifles'   kind = move   toLng = 174.8   toLat = -41.2",
    'ORDER owner="Kiwiland" unit="Wellington Guards" kind="capture" target="Auckland"',
    'RAISE owner="Kiwiland" city="Auckland"',
    'RAISE owner="Kiwiland" city="key-auckland" class="armor"',
    'WAR owner="Kiwiland" target="Emutopia"',
    "```",
  ].join("\r\n");
  const { requests, rejected } = decodeOperationalOrders(text);
  assert.deepEqual(rejected, []);
  assert.equal(requests.length, 6);
  // owner omitted on ORDER: empty string, the bridge takes it from the unit.
  assert.equal(requests[0].owner, "");
  assert.equal(requests[0].unitId, "Auckland Rifles");
  assert.equal(requests[0].targetId, "1st Cassowary Guards");
  assert.equal(requests[0].targetUnitId, "1st Cassowary Guards");
  assert.equal(requests[1].toLng, 174.8);
  assert.equal(requests[1].toLat, -41.2);
  // A name written as the target is kept as the target id (the bridge resolves names).
  assert.equal(requests[2].targetId, "Auckland");
  // Defaults: battalion / infantry, and the American class spelling is canonicalised.
  assert.equal(requests[3].echelon, "battalion");
  assert.equal(requests[3].maneuverClass, "infantry");
  assert.equal(requests[4].maneuverClass, "armour");
  // WAR without a reason still carries an empty reason.
  assert.deepEqual(requests[5], { type: "war", owner: "Kiwiland", target: "Emutopia", reason: "" });
});

test("decodes a named move via target/targetLabel without coordinates, and keeps both spellings for an attack", () => {
  const { requests, rejected } = decodeOperationalOrders([
    'ORDER owner="Kiwiland" unit="kiw-auckland-rifles" kind="move" targetLabel="Auckland"',
    'ORDER owner="Kiwiland" unit="kiw-auckland-rifles" kind="move" target="key-auckland"',
    'ORDER owner="Kiwiland" unit="kiw-auckland-rifles" kind="attack" targetLabel="1st Cassowary Guards"',
  ].join("\n"));
  assert.deepEqual(rejected, []);
  assert.equal(requests[0].kind, "move");
  assert.equal(requests[0].targetLabel, "Auckland");
  assert.equal(requests[0].targetId, undefined);
  assert.equal(requests[1].targetId, "key-auckland");
  assert.equal(requests[2].targetId, "1st Cassowary Guards");
  assert.equal(requests[2].targetUnitId, "1st Cassowary Guards");
});

test("invalid lines are rejected with a reason, never silently dropped and never thrown", () => {
  const cases = [
    ['ORDER owner="Kiwiland" unit="u1" kind="fly"', /not one of move, attack, capture, hold, withdraw/],
    ['ORDER owner="Kiwiland" kind="hold"', /ORDER needs unit/],
    ['ORDER owner="Kiwiland" unit="u1"', /ORDER needs kind/],
    ['ORDER owner="Kiwiland" unit="u1" kind="move"', /move needs toLng and toLat, or a target/],
    ['ORDER owner="Kiwiland" unit="u1" kind="move" toLng="147.2"', /both toLng and toLat/],
    ['ORDER owner="Kiwiland" unit="u1" kind="move" toLng="999" toLat="0"', /toLng must be a number between -180 and 180/],
    ['ORDER owner="Kiwiland" unit="u1" kind="move" toLng="0" toLat="91"', /toLat must be a number between -90 and 90/],
    ['ORDER owner="Kiwiland" unit="u1" kind="move" toLng="abc" toLat="0"', /toLng must be a number/],
    ['ORDER owner="Kiwiland" unit="u1" kind="attack"', /attack needs target/],
    ['ORDER owner="Kiwiland" unit="u1" kind="capture"', /capture needs target/],
    ['ORDER owner="Kiwiland" unit="u1" kind="hold" bogus="x"', /unknown key "bogus" for ORDER/],
    ['ORDER owner="Kiwiland" unit="u1" kind="hold" owner="Kiwiland"', /key "owner" appears twice/],
    ['ORDER owner="Kiwiland" unit="u1" kind="hold" junk', /could not parse/],
    ["RAISE owner=\"Kiwiland\" echelon=\"battalion\" class=\"infantry\"", /RAISE needs city/],
    ['RAISE city="key-auckland"', /RAISE needs owner/],
    ['WAR owner="Kiwiland"', /WAR needs target/],
    ['WAR target="Emutopia"', /WAR needs owner/],
    ['MOVE owner="Kiwiland" unit="u1"', /unknown line type "MOVE"/],
    ['just some prose', /unknown line type "JUST"/],
    ['""', /missing line type/],
  ];
  for (const [line, pattern] of cases) {
    const { requests, rejected } = decodeOperationalOrders(line);
    assert.deepEqual(requests, [], `requests for: ${line}`);
    assert.equal(rejected.length, 1, `one rejection for: ${line}`);
    assert.match(rejected[0].reason, pattern, line);
    assert.equal(rejected[0].index, 1);
    assert.equal(rejected[0].line, line);
  }
  // A malformed line between valid ones is reported with its real line number.
  const mixed = decodeOperationalOrders([
    'ORDER owner="Kiwiland" unit="u1" kind="hold"',
    "",
    'ORDER owner="Kiwiland" unit="u2" kind="fly"',
    'WAR owner="Kiwiland" target="Emutopia"',
  ].join("\n"));
  assert.equal(mixed.requests.length, 2);
  assert.equal(mixed.rejected.length, 1);
  assert.equal(mixed.rejected[0].index, 3);
  // Comment lines and blank input are skipped quietly.
  assert.deepEqual(decodeOperationalOrders("# a comment\n\n  \n// another\n"), { requests: [], rejected: [] });
});

test("never throws on malformed input and bounds requests, values and line length", () => {
  for (const value of [null, undefined, 42, {}, { a: 1 }, [null, 5, {}, "ORDER owner=\"Kiwiland\" unit=\"u1\" kind=\"hold\""], () => {}]) {
    const out = decodeOperationalOrders(value);
    assert.ok(Array.isArray(out.requests) && Array.isArray(out.rejected));
  }
  assert.equal(decodeOperationalOrders('ORDER owner="Kiwiland" unit="u1" kind="hold"').requests[0].kind, "hold");
  assert.deepEqual(decodeOperationalOrders("").requests, []);
  assert.deepEqual(decodeOperationalOrders("   \n  ").requests, []);

  // At most 32 requests; the rest are rejected with a reason.
  const many = Array.from({ length: MAX_OPERATIONAL_ORDER_REQUESTS + 3 }, (_, index) => `ORDER owner="Kiwiland" unit="u${index + 1}" kind="hold"`).join("\n");
  const capped = decodeOperationalOrders(many);
  assert.equal(capped.requests.length, MAX_OPERATIONAL_ORDER_REQUESTS);
  assert.equal(capped.rejected.length, 3);
  assert.match(capped.rejected[0].reason, /too many requests/);
  // A caller can ask for a smaller cap.
  assert.equal(decodeOperationalOrders(many, { maxRequests: 2 }).requests.length, 2);

  // A very long line is rejected whole, not parsed halfway.
  const longReason = `ORDER owner="Kiwiland" unit="u1" kind="hold" reason="${"x".repeat(700)}"`;
  const tooLong = decodeOperationalOrders(longReason);
  assert.equal(tooLong.requests.length, 0);
  assert.match(tooLong.rejected[0].reason, /too long/);
  // A very long value on a normal-length line is rejected too.
  const longValue = `ORDER owner="${"y".repeat(300)}" unit="u1" kind="hold"`;
  const valueRejected = decodeOperationalOrders(longValue);
  assert.equal(valueRejected.requests.length, 0);
  assert.match(valueRejected.rejected[0].reason, /too long/);
});

test("formatOperationalOrderLine round-trips every request kind", () => {
  const requests = [
    { type: "order", owner: "Kiwiland", unitId: "u-1", kind: "attack", targetId: "emu-1", targetUnitId: "emu-1", reason: 'hit "hard"' },
    { type: "order", owner: "Kiwiland", unitId: "u-2", kind: "move", toLng: 147.2, toLat: -37.8, targetLabel: "North", reason: "march" },
    { type: "order", owner: "Kiwiland", unitId: "u-3", kind: "capture", targetId: "key-auckland", reason: "" },
    { type: "order", owner: "", unitId: "u-4", kind: "hold", reason: "" },
    { type: "order", owner: "Kiwiland", unitId: "u-5", kind: "withdraw", reason: "routed" },
    { type: "raise", owner: "Kiwiland", cityId: "key-auckland", echelon: "battalion", maneuverClass: "infantry", unitId: "", name: "2nd Auckland Rifles" },
    { type: "raise", owner: "Kiwiland", cityId: "key-auckland", echelon: "brigade", maneuverClass: "infantry", unitId: "u-1", name: "" },
    { type: "war", owner: "Kiwiland", target: "Emutopia", reason: "claims" },
  ];
  for (const request of requests) {
    const line = formatOperationalOrderLine(request);
    assert.ok(line.startsWith(request.type === "order" ? "ORDER " : request.type === "raise" ? "RAISE " : "WAR "), line);
    const back = decodeOperationalOrders(line);
    assert.deepEqual(back.rejected, [], `rejected: ${line}`);
    assert.equal(back.requests.length, 1, line);
    const decoded = back.requests[0];
    assert.equal(decoded.type, request.type);
    assert.equal(decoded.owner, request.owner);
    if (request.type === "order") {
      assert.equal(decoded.unitId, request.unitId);
      assert.equal(decoded.kind, request.kind);
      assert.equal(decoded.targetId, request.targetId);
      assert.equal(decoded.toLng, request.toLng);
      assert.equal(decoded.toLat, request.toLat);
      assert.equal(decoded.targetLabel, request.targetLabel);
      assert.equal(decoded.reason, request.reason);
    } else if (request.type === "raise") {
      assert.equal(decoded.cityId, request.cityId);
      assert.equal(decoded.echelon, request.echelon);
      assert.equal(decoded.maneuverClass, request.maneuverClass);
      assert.equal(decoded.unitId, request.unitId);
      assert.equal(decoded.name, request.name);
    } else {
      assert.equal(decoded.target, request.target);
      assert.equal(decoded.reason, request.reason);
    }
  }
  // A quoted reason with a quote and a backslash survives.
  const quoted = { type: "war", owner: "Kiwiland", target: "Emutopia", reason: 'a "just" war\\now' };
  const line = formatOperationalOrderLine(quoted);
  const decoded = decodeOperationalOrders(line).requests[0];
  assert.equal(decoded.reason, 'a "just" war\\now');
  // Junk formats as "" instead of throwing.
  for (const junk of [null, undefined, 7, "x", [], {}, { type: "order" }, { type: "war", owner: "Kiwiland" }, { type: "nope" }]) {
    assert.equal(formatOperationalOrderLine(junk), "");
  }
});

// ---- forecast engine report ---------------------------------------------------

const forecastWorld = () => prepared(emu);

const sampleForecast = (world, overrides = {}) => ({
  key: "campaign|2|2026-12-31|2027-01-30|30",
  fromDate: "2026-12-31",
  toDate: "2027-01-30",
  elapsedDays: 30,
  events: [
    { date: "2027-01-02", title: "Contact near Auckland", description: "Kiwiland and Emutopia formations make contact near Auckland and an engagement opens." },
    { date: "2027-01-05", title: "War begins between Kiwiland and Emutopia", description: "Kiwiland's attack opens a war." },
  ],
  staff: {
    orders: [
      { owner: "Kiwiland", unitId: "kiw-auckland-rifles", unitName: "Auckland Rifles", kind: "attack", targetId: "emu-1st-cassowary-guards", targetLabel: "1st Cassowary Guards", ok: true },
      { owner: "Kiwiland", unitId: "kiw-wellington-guards", kind: "move", ok: false, error: "no path" },
    ],
    wars: [{ aggressor: "Kiwiland", target: "Emutopia", warId: "war-1", ok: true, score: 12, reason: "relations low and the border is weak" }],
    raises: [{ owner: "Kiwiland", kind: "raise", unitName: "2nd Auckland Rifles", cityId: "key-auckland", cost: 1000, ok: true }],
    notes: [],
  },
  report: buildOperationalReport(world, { player: "Emutopia" }),
  ...overrides,
});

test("a forecast renders the already-resolved engine report before the state block", () => {
  const world = forecastWorld();
  const forecast = sampleForecast(world);
  const block = buildOperationalPromptBlock(world, { player: "Emutopia", operational: true, forecast });
  assert.ok(block.startsWith("[Engine Report — Already Resolved]"), block.slice(0, 120));
  assert.match(block, /has already resolved the land operations of this period, 2026-12-31 to 2027-01-30 \(30 days\)/);
  // The rule: write from the report; orders are for the NEXT period; engine-only parity.
  assert.match(block, /Rule: These outcomes are already on the record\. Write reports and events consistent with them; do not move land formations or change control yourself; your orders apply to the NEXT period\./);
  assert.match(block, /An engine-only skip resolves this same period identically from the same start state and orders/);
  // Engine events.
  assert.match(block, /Engine events \(2, already happened\): 2027-01-02: Contact near Auckland — Kiwiland and Emutopia formations make contact/);
  assert.match(block, /2027-01-05: War begins between Kiwiland and Emutopia/);
  // Staff actions that happened, plus the refusal note.
  assert.match(block, /Staff war declarations: Kiwiland declared war on Emutopia — relations low and the border is weak\./);
  assert.match(block, /Staff orders: Kiwiland: Auckland Rifles attack 1st Cassowary Guards\./);
  assert.match(block, /Staff raises: Kiwiland raised 2nd Auckland Rifles at key-auckland \(1000 manpower\)\./);
  assert.match(block, /Staff actions not carried out: 1 \(the engine refused them; they did not happen\)\./);
  // Post-operational report digest.
  assert.match(block, /Post-operational report \(Emutopia\): stock 2256\/2256 SP, daily yield 752 SP, daily upkeep 88 SP, net \+664 SP\/day, shortfall 0%, manpower pool 171000; combat-ineffective formations 0\./);
  assert.match(block, /Post-operational control \(Emutopia\): key settlements held 8 \(Perth, Darwin/);
  assert.match(block, /Post-operational own formations \(4\): 1st Cassowary Guards str 100% readiness 100%/);
  // And the post-operational state block follows, at the default forecast budget.
  const baseAt = block.indexOf("[Land Combat and Supply — engine-owned]");
  assert.ok(baseAt > 0, "the state block follows the engine report");
  assert.match(block.slice(baseAt), /Own supply \(Emutopia\): stock 2256\/2256 SP/);
  assert.match(block.slice(baseAt), /Orders for the player's formations are given on the map card \(Move, Attack, Hold, Withdraw, Capture\)/);
  assert.ok(block.length <= 6400, `default forecast budget, got ${block.length}`);
  // Deterministic.
  assert.equal(block, buildOperationalPromptBlock(world, { player: "Emutopia", operational: true, forecast }));
});

test("a forecast with report text, empty events and no staff still carries the rule; without forecast the old shape is kept", () => {
  const world = forecastWorld();
  const quiet = buildOperationalPromptBlock(world, {
    player: "Emutopia",
    operational: true,
    forecast: { fromDate: "2026-12-31", toDate: "2027-01-01", elapsedDays: 1, events: [], staff: { orders: [], wars: [], raises: [] }, report: "No land operations took place; supply was paid and the lines held." },
  });
  assert.match(quiet, /^\[Engine Report — Already Resolved\]/);
  assert.match(quiet, /\(1 day\)/);
  assert.match(quiet, /Engine events: none this period/);
  assert.match(quiet, /Staff actions: none this period/);
  assert.match(quiet, /Post-operational report: No land operations took place; supply was paid and the lines held\./);
  assert.match(quiet, /Write reports and events consistent with them; do not move land formations or change control yourself; your orders apply to the NEXT period\./);

  // `report` missing: built from forecast.world, the post-operational world.
  const derived = buildOperationalPromptBlock(world, {
    player: "Emutopia",
    operational: true,
    forecast: { fromDate: "2026-12-31", toDate: "2027-01-30", elapsedDays: 30, events: [], staff: {}, world: { ...world, units: world.units.filter((unit) => unit.id !== "emu-sunward-armoured") } },
  });
  assert.match(derived, /Post-operational own formations \(3\):/);
  assert.doesNotMatch(derived, /Post-operational own formations \(4\):/);

  // Without a forecast the block keeps the Stage 3 shape and report fields.
  const base = buildOperationalPromptBlock(world, { player: "Emutopia", operational: true });
  assert.match(base, /^\[Land Combat and Supply — engine-owned\]/);
  assert.doesNotMatch(base, /\[Engine Report — Already Resolved\]/);
  assert.ok(base.length <= 4200, `stage 3 budget, got ${base.length}`);
});

test("the forecast block stays bounded by an explicit maxChars and tolerates malformed forecasts", () => {
  const world = forecastWorld();
  const forecast = sampleForecast(world);
  for (const maxChars of [4200, 3200, 2400, 1500, 800, 300]) {
    const block = buildOperationalPromptBlock(world, { player: "Emutopia", operational: true, forecast, maxChars });
    assert.ok(block.length <= maxChars, `maxChars ${maxChars}: got ${block.length}`);
    assert.ok(block.length > 0);
  }
  for (const bad of [{}, null, "nope", [], { events: "x", staff: 5, report: 7, elapsedDays: "abc" }]) {
    const block = buildOperationalPromptBlock(world, { player: "Emutopia", operational: true, forecast: bad });
    assert.equal(typeof block, "string");
    assert.ok(block.length > 0);
    assert.ok(block.length <= 6400);
  }
  // Non-operational callers still get "".
  assert.equal(buildOperationalPromptBlock(world, { player: "Emutopia", operational: false, forecast }), "");
  assert.equal(buildOperationalPromptBlock(null, { player: "Emutopia", operational: true, forecast }), "");
});

// ---- operationalOrders prompt block --------------------------------------------

const ordersWorld = () => {
  const world = forecastWorld();
  world.pendingUnitOrders = [
    { id: "o1", unitId: "kiw-wellington-guards", kind: "hold", origin: "staff" },
    { id: "o2", unitId: "emu-1st-cassowary-guards", kind: "capture", targetId: "key-auckland", targetLabel: "Auckland", origin: "player" },
  ];
  return world;
};

const ordersBlock = (world, delegation, extra = {}) => buildOperationalOrdersPromptBlock({
  world,
  game: { country: "Emutopia" },
  player: "Emutopia",
  delegation,
  maxChars: 4200,
  ...extra,
});

test("the orders block explains next-period orders, the line format, AI formations and the rules", () => {
  const world = ordersWorld();
  const block = ordersBlock(world, { troops: false, replaceManual: false, raising: false, war: false, construction: false });
  assert.match(block, /^\[Operational Orders — for the NEXT skip\]/);
  assert.match(block, /`operationalOrders` is for the NEXT skip only: accepted lines are queued after this period is recorded and resolved next time; they never change this period\./);
  assert.match(block, /Story unitOps on land become next-skip orders; land spawn\/strength\/remove are not applied — use RAISE\./);
  // The exact line format reaches the prompt.
  for (const line of [
    'ORDER owner="Kiwiland" unit="unit-..." kind="attack" target="unit-..." reason="..."',
    'ORDER owner="Kiwiland" unit="unit-..." kind="move" toLng="147.2" toLat="-37.8" reason="..."',
    'ORDER owner="Kiwiland" unit="unit-..." kind="capture" target="site-..." reason="..."',
    'ORDER owner="Kiwiland" unit="unit-..." kind="hold" reason="..."',
    'ORDER owner="Kiwiland" unit="unit-..." kind="withdraw" reason="..."',
    'RAISE owner="Kiwiland" city="key-..." echelon="battalion" class="infantry" name="..."',
    'RAISE owner="Kiwiland" city="key-..." unit="unit-..." echelon="brigade" class="infantry"',
    'WAR owner="Kiwiland" target="Emutopia" reason="..."',
  ]) assert.ok(block.includes(line), line);
  // AI nations' land manoeuvre formations: id, name, owner (group header),
  // strength/readiness, current order. Artillery/garrison/naval/air are not
  // offered: the bridge only accepts orders for land manoeuvre formations.
  assert.match(block, /AI land manoeuvre formations you may order \(4\):/);
  assert.match(block, /Kiwiland:\n    - Auckland Rifles \[kiw-auckland-rifles\] — brigade\/infantry, str 100%, rdy 100%/);
  assert.match(block, /Wellington City Rifles \[kiw-wellington-city-rifles\] — battalion\/infantry, str 100%, rdy 100%, at -41\.2,174\.7; order: none/);
  assert.match(block, /Cassowary Rebels:/);
  assert.match(block, /Kaguland:/);
  assert.match(block, /Only land manoeuvre formations \(infantry, irregular, armour, mechanized\) can be given ORDER lines; artillery and garrisons hold their station\./);
  // Naval, air, artillery and garrison units are never listed.
  assert.doesNotMatch(block, /Coral Sea Fleet|Southern Air Wing|Wellington Guards|Kagu Home Guard/);
  // Player formations are NOT listed when troops are off.
  assert.doesNotMatch(block, /emu-1st-cassowary-guards|1st Cassowary Guards|Sunward Armoured/);
  assert.match(block, /Do not write ORDER lines for Emutopia's formations \(troops is off; none are listed\)\./);
  assert.match(block, /Do not write RAISE lines for Emutopia \(raising is off\)\./);
  assert.match(block, /Do not write WAR lines for Emutopia, nor order their formations to attack or capture a polity at peace \(war is off\)\./);
  // War and raise policy, manual precedence, bounded.
  assert.match(block, /Declare war only where it makes sense: (?:the pair has relation data \(none = sandbox at peace until attacked or dragged in by allies\); relations are low|real relation data \(none = sandbox at peace\), low relations)/);
  assert.match(block, /Never declare on an ally or friend[,;] never duplicate a war; attack\/capture at peace needs war permission\./);
  assert.match(block, /Manual precedence: the player's manual orders always win — a formation marked \(manual\) is not yours to re-order; a manual order replaces an AI order\./);
  assert.match(block, /Raising costs the owner's manpower \(battalion 1,000, brigade 3,000, division 9,000\) and must be affordable\./);
  assert.match(block, /construction is not issued here/);
  assert.ok(block.length <= 4200, `orders block length ${block.length}`);
  assert.equal(block, ordersBlock(world, { troops: false, replaceManual: false, raising: false, war: false, construction: false }));
});

test("delegation gates the player's formations: listed with the directive when troops is on, with replaceManual shown", () => {
  const world = ordersWorld();
  world.playerCommand = {
    directive: "Take Wellington and hold the coast; build up the economy.",
    delegation: { troops: true, replaceManual: true, raising: true, war: true, construction: false },
  };
  const block = ordersBlock(world, { troops: true, replaceManual: true, raising: true, war: true, construction: false });
  // Player land formations (not the naval fleet), with the manual order marked.
  assert.match(block, /Player land manoeuvre formations you may order \(3\):/);
  assert.match(block, /1st Cassowary Guards \[emu-1st-cassowary-guards\] — brigade\/infantry, str 100%, rdy 100%, at -12\.4,131\.1; order: capture Auckland \(manual\)/);
  assert.match(block, /Sunward Armoured Group \[emu-sunward-armoured\]/);
  assert.doesNotMatch(block, /Coral Sea Fleet/);
  assert.doesNotMatch(block, /Do not write ORDER lines for Emutopia/);
  assert.doesNotMatch(block, /Do not write RAISE lines for Emutopia/);
  assert.doesNotMatch(block, /Do not write WAR lines for Emutopia/);
  assert.match(block, /Delegation: troops=on, replaceManual=on, raising=on, war=on/);
  assert.match(block, /The player's directive: "Take Wellington and hold the coast; build up the economy\."\./);
  assert.match(block, /replaceManual is on, so you may also replace a \(manual\) order/);

  // replaceManual off: a manual order is off-limits, an AI-origin one is not.
  const noReplace = ordersBlock(world, { troops: true, replaceManual: false, raising: true, war: true, construction: false });
  assert.match(noReplace, /replaceManual is off, so leave \(manual\) orders alone/);
  assert.match(noReplace, /1st Cassowary Guards \[emu-1st-cassowary-guards\].*order: capture Auckland \(manual\)/);
  // No directive set: the block says so plainly.
  const noDirective = ordersBlock({ ...ordersWorld(), playerCommand: { delegation: { troops: true } } }, { troops: true, replaceManual: false, raising: false, war: false });
  assert.match(noDirective, /The player's directive: \(none set\)\./);
});

test("the orders block returns '' when not applicable and survives malformed worlds/delegations", () => {
  for (const world of [null, undefined, 5, "x", []]) {
    assert.equal(buildOperationalOrdersPromptBlock({ world, game: {}, player: "Emutopia" }), "");
  }
  // An empty object is still a readable world with no formations: the rules render.
  assert.match(buildOperationalOrdersPromptBlock({ world: {}, game: {}, player: "Emutopia" }), /^\[Operational Orders — for the NEXT skip\]/);
  assert.equal(buildOperationalOrdersPromptBlock({ world: ordersWorld(), operational: false }), "");
  assert.equal(buildOperationalOrdersPromptBlock({ world: null, game: {}, player: "Emutopia" }), "");
  // Malformed units, orders and delegation never throw and still render.
  const messy = {
    units: [null, 5, { id: "u1", name: "Odd Unit", ownerCode: "Kiwiland", type: "infantry", strength: "bad", lng: "x", lat: null }, { id: "", name: "no id", ownerCode: "Kiwiland" }],
    pendingUnitOrders: [null, { unitId: "u1", kind: "attack", origin: "model" }, "junk"],
    keySettlements: "not a map",
  };
  const block = buildOperationalOrdersPromptBlock({ world: messy, game: null, player: "", delegation: "nope", maxChars: 4200 });
  assert.equal(typeof block, "string");
  assert.ok(block.length > 0 && block.length <= 4200, `length ${block.length}`);
  assert.match(block, /Odd Unit \[u1\]/);
  assert.match(block, /order: attack \(AI order\)/);
  // A tiny budget still returns bounded text.
  for (const maxChars of [600, 900, 1500, 2500, 4200]) {
    const bounded = buildOperationalOrdersPromptBlock({ world: ordersWorld(), player: "Emutopia", delegation: { troops: true }, maxChars });
    assert.ok(bounded.length <= maxChars, `maxChars ${maxChars}: got ${bounded.length}`);
    assert.match(bounded, /^\[Operational Orders — for the NEXT skip\]/);
  }
  // The delegation falls back to world.playerCommand when the argument is absent.
  const world = ordersWorld();
  world.playerCommand = { directive: "Hold the line.", delegation: { troops: true, replaceManual: false, raising: false, war: true, construction: false } };
  const fallback = buildOperationalOrdersPromptBlock({ world, game: { country: "Emutopia" }, player: "Emutopia", maxChars: 4200 });
  assert.match(fallback, /Delegation: troops=on, replaceManual=off, raising=off, war=on/);
  assert.match(fallback, /The player's directive: "Hold the line\."\./);
  assert.match(fallback, /Player land manoeuvre formations you may order \(3\):/);
  assert.match(fallback, /Do not write RAISE lines for Emutopia \(raising is off\)\./);
  // replaceManual only counts with troops.
  const sneaky = buildOperationalOrdersPromptBlock({ world: ordersWorld(), player: "Emutopia", delegation: { troops: false, replaceManual: true }, maxChars: 4200 });
  assert.match(sneaky, /troops=off, replaceManual=off/);
});

test("a busy forecast keeps its engine events at a tight budget, and the orders block keeps AI formations and key ids at 8000", () => {
  // The observed Tiny Planet case: 1 day, five Blueland staff attacks, one war
  // and a raise plus the full report — the engine event must never be traded
  // away for staff/report prose.
  const tiny = prepared(JSON.parse(fs.readFileSync(new URL("../../../scenarios/tiny-planet-test-range/tiny-planet-test-range.bundle.json", import.meta.url), "utf8")).data.world);
  const world = { ...tiny, pendingUnitOrders: [] };
  const forecast = {
    fromDate: "2026-01-01",
    toDate: "2026-01-02",
    elapsedDays: 1,
    events: [
      { date: "2026-01-01", title: "Blueland attacks Redland's border", description: "Blueland's formations strike Redland's border posts in a coordinated assault." },
      { date: "2026-01-01", title: "A second day of fighting", description: "Skirmishes continue along the line." },
    ],
    staff: {
      orders: Array.from({ length: 5 }, (_, index) => ({
        owner: "Blueland",
        unitId: `blue-${index + 1}`,
        unitName: `${index + 1}th Blueland Infantry`,
        kind: "attack",
        targetId: "red-1st-rifles",
        targetLabel: "Redland 1st Rifles",
        ok: true,
        reason: "push the border",
      })),
      wars: [{ aggressor: "Blueland", target: "Redland", ok: true, reason: "relations low" }],
      raises: [{ owner: "Blueland", kind: "raise", unitName: "6th Blueland Infantry", cityId: "Bluehaven", cost: 1000, ok: true }],
    },
    report: buildOperationalReport(world, { player: "Redland" }),
  };
  for (const maxChars of [4200, 6400]) {
    const block = buildOperationalPromptBlock(world, { player: "Redland", operational: true, forecast, maxChars });
    assert.ok(block.length <= maxChars, `maxChars ${maxChars}: got ${block.length}`);
    assert.match(block, /Engine events \(2, already happened\): 2026-01-01: Blueland attacks Redland's border/);
    assert.match(block, /2026-01-01: A second day of fighting/);
    assert.match(block, /Rule: These outcomes are already on the record\./);
    assert.match(block, /Staff war declarations: Blueland declared war on Redland/);
    assert.match(block, /Staff orders: Blueland: 1th Blueland Infantry attack Redland 1st Rifles/);
    assert.match(block, /Staff raises: Blueland raised 6th Blueland Infantry at Bluehaven/);
    assert.ok(block.includes("[Land Combat and Supply — engine-owned]"), "the state block still follows");
  }

  // Emutopia at the lead's 8000 budget: every AI formation id and key id.
  const emu = ordersWorld();
  const wide = buildOperationalOrdersPromptBlock({
    world: emu,
    game: { country: "Emutopia" },
    player: "Emutopia",
    delegation: { troops: false, replaceManual: false, raising: false, war: false, construction: false },
    maxChars: 8000,
  });
  assert.ok(wide.length <= 8000, `8000 budget, got ${wide.length}`);
  for (const id of ["kiw-auckland-rifles", "kiw-wellington-city-rifles", "csw-cairns-guards", "kag-driftwood-volunteers"]) {
    assert.ok(wide.includes(`[${id}]`), `AI formation ${id}`);
  }
  for (const key of ["key-adelaide", "key-auckland", "key-wellington", "key-perth"]) {
    assert.ok(wide.includes(`[${key}]`), `key settlement ${key}`);
  }
  assert.match(wide, /Key settlements \(name \[id\] — controller\)/);
  // At 4200 with the player delegated: AI formations and some key ids survive
  // the tighter budget; optional prose and the player's rows give way first.
  const tight = buildOperationalOrdersPromptBlock({
    world: emu,
    game: { country: "Emutopia" },
    player: "Emutopia",
    delegation: { troops: true, replaceManual: false, raising: false, war: false, construction: false },
    maxChars: 4200,
  });
  assert.ok(tight.length <= 4200, `4200 budget, got ${tight.length}`);
  assert.match(tight, /Auckland Rifles \[kiw-auckland-rifles\]/);
  assert.match(tight, /Only land manoeuvre formations \(infantry, irregular, armour, mechanized\) can be given ORDER lines/);
});
