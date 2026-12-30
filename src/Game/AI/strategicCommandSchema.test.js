/*! Open Megalomania — fork: Stage 4 strategicCommand schema, task registrations and state prompt, 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/AI/strategicCommandSchema.test.js
//
// Covers:
//   - STRATEGIC_COMMAND_SCHEMA / STRATEGIC_COMMAND_TOOL and the
//     validateGameplayPayload / normalizeGameplayPayload contract;
//   - the jump answer's optional `operationalOrders` field and the unitOps
//     attack/capture branches;
//   - strategicCommand registered in every task table (schemas, tools, prompt
//     defaults, prompt sections, provider routing, context diagnostics);
//   - buildStrategicCommandPromptBlock state + rules and the fallback reply.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";

import defaultPrompts from "./defaultPrompts.json" with { type: "json" };
import {
  GAMEPLAY_SCHEMAS,
  GAMEPLAY_TOOLS,
  STRATEGIC_COMMAND_SCHEMA,
  STRATEGIC_COMMAND_TOOL,
  AUTO_JUMP_FORWARD_SCHEMA,
  JUMP_FORWARD_SCHEMA,
  JUMP_FORWARD_TOOL,
  AUTO_JUMP_FORWARD_TOOL,
  foldJumpTool,
  getGameplayTool,
  normalizeGameplayPayload,
  validateGameplayPayload,
} from "./gameplaySchemas.js";
import { AI_TASK_ROUTING } from "./providerConfig.js";
import { CONTEXT_PROFILE_KEYS, resolveContextProfileKey } from "./contextDiagnostics.js";
import { guidanceSegmentsFor, hasGuidance } from "./promptGuidance.js";
import {
  buildStrategicCommandPromptBlock,
  fallbackStrategicCommandReply,
  STRATEGIC_COMMAND_MAX_CHARS,
} from "./strategicCommandPrompt.js";
import { createEconomyState } from "../../engine/economy/state.js";

// gameplayPrompts.js imports defaultPrompts.json the way Vite does, without an
// import attribute; node needs one (the same hook promptLimit.test.js uses).
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith(".json")) return nextLoad(url, { ...context, importAttributes: { type: "json" } });
    return nextLoad(url, context);
  },
});
const gameplayPrompts = await import("./gameplayPrompts.js");

const bundle = JSON.parse(fs.readFileSync(new URL("../../../scenarios/emutopia-kiwiland/emutopia-kiwiland.bundle.json", import.meta.url), "utf8"));
const emuWorld = () => structuredClone(bundle.data.world);
const emuGame = () => structuredClone(bundle.data.game);

const planOf = (overrides = {}) => ({
  summary: "Build up the economy",
  command: "Build up the economy",
  troopOrders: [],
  raises: [],
  construction: [],
  wars: [],
  notes: [],
  ...overrides,
});
const answerOf = (overrides = {}) => ({ reply: "Here is the plan.", mode: "plan", plan: planOf(), ...overrides });

// ---- strategicCommand schema + validator -------------------------------------

test("strategicCommand is registered in the schemas, tools and validator map", () => {
  assert.equal(GAMEPLAY_SCHEMAS.strategicCommand, STRATEGIC_COMMAND_SCHEMA);
  assert.equal(GAMEPLAY_TOOLS.strategicCommand, STRATEGIC_COMMAND_TOOL);
  assert.equal(getGameplayTool("strategicCommand"), STRATEGIC_COMMAND_TOOL);
  assert.equal(STRATEGIC_COMMAND_TOOL.name, "submit_strategic_command");
  assert.equal(STRATEGIC_COMMAND_TOOL.schema, STRATEGIC_COMMAND_SCHEMA);
  // reply + mode are required; an advice answer needs no plan.
  assert.deepEqual(STRATEGIC_COMMAND_SCHEMA.required, ["reply", "mode"]);
  assert.deepEqual(STRATEGIC_COMMAND_SCHEMA.properties.mode.enum, ["advice", "plan"]);
  // Every plan array is required in the schema even when empty.
  assert.deepEqual(
    STRATEGIC_COMMAND_SCHEMA.properties.plan.required,
    ["summary", "command", "troopOrders", "raises", "construction", "wars", "notes"],
  );
  assert.equal(validateGameplayPayload("strategicCommand", { reply: "Build factories first.", mode: "advice" }).valid, true);
  assert.equal(validateGameplayPayload("strategicCommand", answerOf()).valid, true);
});

test("the validator checks reply, mode, and the plan shape when mode is plan", () => {
  const invalid = (value, pattern) => {
    const result = validateGameplayPayload("strategicCommand", value);
    assert.equal(result.valid, false, JSON.stringify(value).slice(0, 160));
    if (pattern) assert.match(result.error, pattern);
  };
  invalid({ reply: "   ", mode: "advice" }, /reply must not be empty/);
  invalid({ reply: "x", mode: "maybe" }, /mode/);
  invalid({ reply: "x", mode: "plan" }, /plan is required/);
  invalid({ reply: "x", mode: "advice", plan: planOf() }, /plan must be omitted/);
  invalid(answerOf({ plan: planOf({ summary: "  " }) }), /plan\.summary must not be empty/);
  invalid(answerOf({ plan: planOf({ command: "" }) }), /plan\.command/);
  invalid(answerOf({ plan: { summary: "s", command: "c" } }), /troopOrders/);
  invalid(answerOf({ plan: planOf({ troopOrders: [{ unitId: "u1", kind: "fly" }] }) }), /kind/);
  invalid(answerOf({ plan: planOf({ raises: [{ kind: "draft" }] }) }), /kind/);
  invalid(answerOf({ plan: planOf({ raises: [{ kind: "raise", echelon: "regiment" }] }) }), /echelon/);
  invalid(answerOf({ plan: planOf({ construction: [{ type: "cancelConstruction", id: "c1" }] }) }), /type/);
  invalid(answerOf({ plan: planOf({ construction: [{ type: "orderConstruction", tokenType: "factory", extra: 1 }] }) }), /additional|extra|Unexpected|allowed/i);
  invalid(answerOf({ plan: planOf({ wars: [{}] }) }), /target/);
  invalid(answerOf({ plan: planOf({ wars: [{ target: "" }] }) }), /target/);
  invalid(answerOf({ plan: planOf({ notes: "a note" }) }), /notes/);
  invalid({ reply: "x", mode: "plan", plan: planOf(), extra: true }, /additional|extra|Unexpected|allowed/i);
});

test("every plan entry shape the bridge accepts validates: troops, raises, construction, wars", () => {
  const plan = planOf({
    troopOrders: [
      { unitId: "emu-1st-cassowary-guards", kind: "attack", targetId: "kiw-auckland-rifles", reason: "break them" },
      { unitId: "emu-sunward-armoured", kind: "move", toLng: 174.8, toLat: -41.2, targetLabel: "Wellington" },
      { unitId: "emu-canberra-capital-guards", kind: "capture", targetId: "key-auckland" },
      { unitId: "emu-1st-cassowary-guards", kind: "hold" },
      { unitId: "emu-1st-cassowary-guards", kind: "withdraw" },
    ],
    raises: [
      { kind: "raise", cityId: "key-perth", echelon: "battalion", maneuverClass: "infantry", name: "New Guards", reason: "hold the coast" },
      { kind: "reinforce", unitId: "emu-1st-cassowary-guards", reason: "refill" },
    ],
    construction: [
      { type: "orderConstruction", polity: "Emutopia", tokenType: "factory", region: "EMU-WA", capacity: 1, ic: 4 },
      { type: "orderExpansion", tokenId: "emu-factory-qld", capacity: 1, ic: 2 },
      { type: "orderRetool", tokenId: "emu-office-wa", tokenType: "factory", capacity: 1, ic: 3, label: "Works" },
      { type: "orderDemolition", tokenId: "emu-welfare-wa", reason: "replace it" },
      { type: "setLine", id: "line-heavy", product: "heavy-brigade", ic: 5 },
      { type: "setPolicy", taxRate: 0.35 },
    ],
    wars: [{ target: "Kiwiland", reason: "claims ignored" }],
    notes: ["Construction costs are charged at the next ledger tick."],
  });
  const result = validateGameplayPayload("strategicCommand", { reply: "Here is the plan.", mode: "plan", plan });
  assert.equal(result.valid, true, result.error);
});

test("the normalizer infers the mode, fills missing plan arrays and drops an empty advice plan", () => {
  // No mode, a plan with content -> plan, arrays filled.
  const inferred = normalizeGameplayPayload("strategicCommand", {
    reply: "Here is the plan.",
    plan: { summary: "Strike north", command: "Take Auckland", troopOrders: [{ unitId: "u1", kind: "hold" }] },
  });
  assert.equal(inferred.mode, "plan");
  assert.deepEqual(inferred.plan.raises, []);
  assert.deepEqual(inferred.plan.construction, []);
  assert.deepEqual(inferred.plan.wars, []);
  assert.deepEqual(inferred.plan.notes, []);
  assert.equal(validateGameplayPayload("strategicCommand", inferred).valid, true);
  // A plan with only summary/command still gets every array.
  const bare = normalizeGameplayPayload("strategicCommand", { reply: "Plan.", mode: "PLAN", plan: { summary: "S", command: "C" } });
  assert.equal(bare.mode, "plan");
  assert.deepEqual(bare.plan.troopOrders, []);
  // Mode missing and no plan -> advice.
  assert.equal(normalizeGameplayPayload("strategicCommand", { reply: "Advice." }).mode, "advice");
  // An empty plan object in advice mode is dropped.
  const emptyAdvice = normalizeGameplayPayload("strategicCommand", { reply: "Advice.", mode: "advice", plan: {} });
  assert.equal("plan" in emptyAdvice, false);
  assert.equal(validateGameplayPayload("strategicCommand", emptyAdvice).valid, true);
  // A plan WITH content in advice mode is kept for the validator to refuse.
  const badAdvice = normalizeGameplayPayload("strategicCommand", { reply: "Advice.", mode: "advice", plan: { summary: "S", command: "C", wars: [{ target: "Kiwiland" }] } });
  assert.equal("plan" in badAdvice, true);
  assert.equal(validateGameplayPayload("strategicCommand", badAdvice).valid, false);
  // Missing plan in plan mode stays missing and is refused by the validator.
  const noPlan = normalizeGameplayPayload("strategicCommand", { reply: "Plan.", mode: "plan" });
  assert.equal(validateGameplayPayload("strategicCommand", noPlan).valid, false);
  // Non-records pass through untouched.
  for (const value of [null, undefined, "x", 5, []]) {
    assert.equal(normalizeGameplayPayload("strategicCommand", value), value);
  }
});

// ---- jump answer: operationalOrders + unitOps attack/capture -------------------

test("the jump answer schema carries optional operationalOrders and keeps it in every jump tool", () => {
  assert.equal(JUMP_FORWARD_SCHEMA.properties.operationalOrders.type, "string");
  assert.equal(JUMP_FORWARD_SCHEMA.required.includes("operationalOrders"), false, "optional for older callers");
  assert.equal(AUTO_JUMP_FORWARD_SCHEMA, JUMP_FORWARD_SCHEMA);
  assert.equal(GAMEPLAY_SCHEMAS.jumpForward, GAMEPLAY_SCHEMAS.autoJumpForward);
  assert.equal(GAMEPLAY_SCHEMAS.jumpForward.properties.operationalOrders.type, "string");
  assert.equal(JUMP_FORWARD_TOOL.schema.properties.operationalOrders.type, "string");
  assert.equal(AUTO_JUMP_FORWARD_TOOL.schema.properties.operationalOrders.type, "string");
  // Folding the tool for a lean skip keeps the field.
  const folded = foldJumpTool(JUMP_FORWARD_TOOL, { board: false, agentReports: true, history: true });
  assert.equal(folded.schema.properties.operationalOrders.type, "string");
  // A jump answer with and without it validates.
  const event = { date: "2026-01-02", title: "A quiet day", description: "Nothing much happened.", importance: "minor", kind: "world", impacts: {} };
  const base = { stopDate: "2026-01-03", summary: "Quiet.", events: [event] };
  assert.equal(validateGameplayPayload("jumpForward", base).valid, true);
  assert.equal(validateGameplayPayload("jumpForward", { ...base, operationalOrders: 'ORDER owner="Kiwiland" unit="kiw-auckland-rifles" kind="hold"' }).valid, true);
  assert.equal(validateGameplayPayload("jumpForward", { ...base, operationalOrders: 42 }).valid, false);
});

test("unitOps accept attack and capture beside spawn/move/strength/remove", () => {
  const eventWith = (unitOps) => ({
    stopDate: "2026-01-03",
    summary: "Fighting.",
    events: [{ date: "2026-01-02", title: "Fighting", description: "The guards attack.", importance: "minor", kind: "military", impacts: { unitOps } }],
  });
  const valid = [
    { op: "spawn", unit: { name: "New Guards", type: "infantry", ownerCode: "Emutopia", strength: 100, composition: "1 infantry battalion" } },
    { op: "move", unitId: "1st Cassowary Guards", toLng: 174.8, toLat: -41.2, note: "march" },
    { op: "strength", unitId: "1st Cassowary Guards", strength: 60 },
    { op: "remove", unitId: "1st Cassowary Guards" },
    { op: "attack", unitId: "1st Cassowary Guards", targetUnitId: "Auckland Rifles", note: "assault" },
    { op: "attack", unitId: "1st Cassowary Guards", targetId: "kiw-auckland-rifles" },
    { op: "capture", unitId: "1st Cassowary Guards", targetId: "key-auckland", targetKind: "key", targetLabel: "Auckland" },
    { op: "capture", unitId: "1st Cassowary Guards", targetId: "Auckland" },
  ];
  for (const op of valid) {
    const result = validateGameplayPayload("jumpForward", eventWith([op]));
    assert.equal(result.valid, true, `${op.op}: ${result.error}`);
  }
  // Target fields are optional at schema level; op + unitId are required.
  assert.equal(validateGameplayPayload("jumpForward", eventWith([{ op: "attack", unitId: "A" }])).valid, true);
  assert.equal(validateGameplayPayload("jumpForward", eventWith([{ op: "capture", unitId: "A" }])).valid, true);
  assert.equal(validateGameplayPayload("jumpForward", eventWith([{ op: "attack", targetUnitId: "B" }])).valid, false);
  assert.equal(validateGameplayPayload("jumpForward", eventWith([{ op: "capture", targetId: "key-x" }])).valid, false);
  // Unknown extra fields are still refused.
  assert.equal(validateGameplayPayload("jumpForward", eventWith([{ op: "attack", unitId: "A", bogus: 1 }])).valid, false);
  // The unit director's schema inherits the same attack/capture branches.
  const director = { eventOrders: [{ eventIndex: 0, unitOps: [{ op: "attack", unitId: "A", targetUnitId: "B" }, { op: "capture", unitId: "A", targetId: "key-x" }] }], summary: "Advanced." };
  assert.equal(validateGameplayPayload("unitDirector", director).valid, true);
});

// ---- task registration --------------------------------------------------------

test("strategicCommand is registered in every task table", () => {
  // defaultPrompts.json: static task with no custom variables (state arrives in the user message).
  assert.equal(typeof defaultPrompts.tasks.strategicCommand, "string");
  assert.ok(defaultPrompts.tasks.strategicCommand.length > 500);
  assert.equal(/\$\{[A-Za-z_]/.test(defaultPrompts.tasks.strategicCommand), false, "no template variables in strategicCommand");
  assert.match(defaultPrompts.tasks.strategicCommand, /Mode "advice" when the player asks a question/);
  assert.match(defaultPrompts.tasks.strategicCommand, /Mode "plan" when the player gives a direction to act/);
  assert.match(defaultPrompts.tasks.strategicCommand, /Never invent a place, unit, city, product or project/);
  assert.match(defaultPrompts.tasks.strategicCommand, /NEVER CLAIM EXECUTION/);
  // gameplayPrompts: task keys + Prompts tab section entry.
  assert.ok(gameplayPrompts.PROMPT_TASK_KEYS.includes("strategicCommand"));
  const section = gameplayPrompts.PROMPT_SECTION_DEFINITIONS.find((entry) => entry.key === "strategicCommand");
  assert.ok(section, "PROMPT_SECTION_DEFINITIONS entry");
  assert.equal(section.type, "task");
  assert.equal(section.label, "Strategic Command");
  assert.ok(section.description.length > 20);
  // No guidance segments: the prompt is technical end to end, so it adds no
  // prompt-catalog passage (the catalog's coverage stays where it is).
  assert.equal(hasGuidance("strategicCommand"), false);
  assert.deepEqual(guidanceSegmentsFor("strategicCommand"), []);
  // Provider routing: Player group, own pick.
  const route = AI_TASK_ROUTING.find((entry) => entry.key === "strategicCommand");
  assert.ok(route, "AI_TASK_ROUTING entry");
  assert.equal(route.group, "Player");
  assert.ok(route.label && route.hint);
  // Context diagnostics: its own non-General profile.
  assert.equal(resolveContextProfileKey("strategicCommand"), CONTEXT_PROFILE_KEYS.ADVISOR);
  assert.notEqual(resolveContextProfileKey("strategicCommand"), CONTEXT_PROFILE_KEYS.GENERAL);
});

test("jump prompts carry the Stage 4 operational rules outside every guidance anchor", async () => {
  const { PROMPT_GUIDANCE, locateSegment } = await import("./promptGuidance.js");
  for (const task of ["jumpForward", "autoJumpForward"]) {
    const text = defaultPrompts.tasks[task];
    assert.ok(text.includes("In a fronts-off operational world the land engine has already resolved the period before you are asked"), task);
    assert.ok(text.includes("do not move land formations or change control yourself"), task);
    assert.ok(text.includes("move, attack and capture become orders for the NEXT skip"), task);
    assert.ok(text.includes("spawn, strength and remove on land are dropped"), task);
    assert.ok(text.includes("spawn is reserved for the GM console and scenario commands"), task);
    assert.ok(text.includes("`operationalOrders` text field"), task);
    assert.ok(text.includes("queued for the NEXT skip and never change the period the report covers"), task);
    // The editable guidance passages are still exactly the ones the guidance
    // registry anchors, unchanged in order (no new catalog passages).
    let cursor = 0;
    for (const segment of PROMPT_GUIDANCE.tasks[task]) {
      const found = locateSegment(text, segment, cursor);
      assert.ok(found, `${task}.${segment.id} still locates`);
      cursor = found.end;
    }
  }
  // Both jump templates share their cacheable prefix byte for byte.
  const prefix = (task) => defaultPrompts.tasks[task].slice(0, defaultPrompts.tasks[task].indexOf("${CACHE_BREAK}"));
  assert.equal(prefix("jumpForward"), prefix("autoJumpForward"));
});

// ---- strategicCommandPrompt: state block + fallback ---------------------------

const stateWorld = () => {
  const world = emuWorld();
  const state = createEconomyState(world.economyDefinition);
  state.modern.pendingOrders.push(
    { type: "orderConstruction", polity: "Emutopia", tokenType: "factory", region: "EMU-WA", capacity: 1, ic: 4 },
    { type: "setLine", polity: "Emutopia", id: "line-heavy-1", product: "heavy-brigade", ic: 5, origin: "ai-command" },
  );
  state.modern.lines["line-heavy-1"] = { polity: "Emutopia", product: "heavy-brigade", icAllocated: 5, status: "active", efficiency: 0.5 };
  state.modern.constructions["build-factory-1"] = {
    id: "build-factory-1",
    polity: "Emutopia",
    kind: "build",
    tokenType: "factory",
    tokenId: "site-factory-new-1",
    region: "EMU-WA",
    capacity: 1,
    reserve: 0,
    icAllocated: 4,
    status: "active",
    progressICDays: 10,
    efficiency: 0.5,
    last: { workICDays: 1, inputs: { metals: 1, rare_materials: 1, parts: 1 }, workers: 1, payroll: 1 },
  };
  world.economy = state;
  world.playerGoals = { Emutopia: { text: "Build a self-sufficient industrial base and hold the eastern coast." } };
  world.playerCommand = { directive: "Hold the coast; build up the economy.", delegation: { troops: false, replaceManual: false, raising: false, war: false, construction: false } };
  world.pendingUnitOrders = [
    { id: "o1", unitId: "emu-1st-cassowary-guards", kind: "capture", targetId: "key-auckland", targetLabel: "Auckland", origin: "player" },
  ];
  world.relations = [
    { a: "Emutopia", b: "Kiwiland", score: -40 },
    { a: "Emutopia", b: "Kaguland", score: 30 },
  ];
  world.wars = [
    { id: "war-1", name: "The Auckland War", sideA: ["Emutopia", "Kaguland"], sideB: ["Kiwiland"], status: "active" },
    { id: "war-2", sideA: ["Redland"], sideB: ["Blueland"], status: "active" },
  ];
  world.agreements = [{ id: "ag-1", type: "alliance", status: "active", parties: ["Emutopia", "Kaguland"], title: "Southern Pact" }];
  return world;
};

const stateBlock = (overrides = {}) => buildStrategicCommandPromptBlock({
  world: stateWorld(),
  game: { ...emuGame(), gameDate: "2016-03-01", round: 4 },
  player: "Emutopia",
  message: "Build up the economy",
  command: { directive: "Hold the coast; build up the economy.", delegation: { troops: false, replaceManual: false, raising: false, war: false, construction: false } },
  ...overrides,
});

test("the state block carries the real economy, sites, formations, control, wars and the player's settings", () => {
  const block = stateBlock();
  // Header: date, player, standing goal, directive, delegation.
  assert.match(block, /^\[Strategic Command — state\]/);
  assert.match(block, /Date: 2016-03-01 \| Round: 4 \| Player: Emutopia/);
  assert.match(block, /Standing goal: "Build a self-sufficient industrial base and hold the eastern coast\."/);
  assert.match(block, /Player's directive: "Hold the coast; build up the economy\."/);
  assert.match(block, /Standing delegation switches: troops=off, replaceManual=off, raising=off, war=off, construction=off\./);
  // Treasury, materials, industry (real ledger state through projectLedger).
  assert.match(block, /Treasury: 60,000,000,000 \$, debt 0 \$, population 27,801,023/);
  assert.match(block, /Materials \(stock\): Metals 400,000 t; Rare materials 40,000 t; Parts 60,000 t; Oil \/ Gas 100,000 t/);
  assert.match(block, /Industry: GDP 0 \$\/mo, tax 0, payroll 0; factory IC capacity 22\/day, used 0, production 5, construction 4, spare 13 IC\/day/);
  assert.match(block, /Production lines \(1\): \[line-heavy-1\] Heavy \(tank\) Brigade — active, IC 5\/day, eff 50%\./);
  assert.match(block, /Active constructions \(1\): build Factory \[build-factory-1\] — active, IC 4\/day, 10\/100 IC-days, region EMU-WA\./);
  assert.match(block, /Pending orders queued for the next tick \(2\): #0 Start Factory @ EMU-WA \(capacity 1, 4 IC\/day\); #1 Set production line line-heavy-1 to heavy-brigade at 5 IC\/day \(AI order\)\./);
  // Buildable site types, owned regions, existing sites (real ids).
  assert.match(block, /Buildable site types \(tokenType id — label; role; IC-days per capacity; materials per capacity\): office \(Office \/ City; office; 1,000 IC-days\/cap; metals 30,000\/cap, rare_materials 400\/cap, parts 2,500\/cap\)/);
  assert.match(block, /factory \(Factory; factory; 100 IC-days\/cap; metals 1,200\/cap, rare_materials 40\/cap, parts 100\/cap\)/);
  assert.match(block, /Owned regions \(region ids for orderConstruction\): EMU-WA, EMU-NT, EMU-SA, EMU-QLD, EMU-NSW, EMU-VIC, EMU-TAS\./);
  assert.match(block, /Existing sites \(tokenId — label, type, region, status, capacity\)/);
  assert.match(block, /emu-office-wa — Swan River Office District \(Office \/ City, EMU-WA, active, cap 70\)/);
  // Land formations with real ids, strength/readiness, supply, location, order.
  assert.match(block, /Land formations \(3\) — real ids; only land manoeuvre formations \(infantry, irregular, armour, mechanized\) can be given troopOrders:/);
  assert.match(block, /1st Cassowary Guards \[emu-1st-cassowary-guards\] — infantry brigade, str 100%, readiness 100%, supply supplied, at -12\.36,131\.12; order: capture Auckland \(manual\)/);
  assert.match(block, /Sunward Armoured Group \[emu-sunward-armoured\]/);
  // Control, supply/manpower, capture status.
  assert.match(block, /Key settlement control: you hold 8 of 19 \(Perth, Darwin, Adelaide, Brisbane, Sydney, Canberra, Melbourne, Hobart\)/);
  assert.match(block, /Supply: stock 2,256\/2,256 SP, daily yield 752, daily upkeep 88, net \+664 SP\/day, shortfall 0%, manpower pool 171,000/);
  // Wars, relations, allies, war options (engine policy reading).
  assert.match(block, /Wars you are in \(1\): war-1: The Auckland War — at war with Kiwiland; your side: Emutopia, Kaguland\./);
  assert.match(block, /Other wars in progress \(1\): Redland vs Blueland\./);
  assert.match(block, /Relations \(score -100\.\.100\): Kiwiland -40, Kaguland 30\./);
  assert.match(block, /Defensive allies bound to come to your aid: Kaguland\./);
  assert.match(block, /War options as the engine's policy reads them[\s\S]*Kiwiland: (?:declare|no) — /);
  // Rules the lead's handlers rely on.
  assert.match(block, /A question or a request for advice\/options gets mode "advice" and NO plan/);
  assert.match(block, /Real ids and exact names only, copied from the state above: never invent a formation/);
  assert.match(block, /Troops first: prefer troop orders, raises\/reinforcements and war entries\. Propose construction\/industry only when the player asks/);
  assert.match(block, /your own land manoeuvre formations only \(infantry, irregular, armour, mechanized; never naval, air, artillery or garrison\)/i);
  assert.match(block, /Never cancelConstruction, cancelLine or setConstructionAllocation/);
  assert.match(block, /Every war entry is shown to the player as "Will open war with: <target>" before they confirm/);
  assert.match(block, /Never claim anything has been executed, ordered, built, raised or declared: nothing is applied until the player confirms the plan/);
  assert.match(block, /Manual orders always win/);
  // The player's message closes the block.
  assert.match(block, /Player's message: Build up the economy$/);
});

test("advice vs plan wording, delegation from playerCommand, and the goal/directive fallbacks", () => {
  const world = stateWorld();
  world.playerGoals = {};
  world.playerCommand = undefined;
  const block = buildStrategicCommandPromptBlock({
    world,
    game: emuGame(),
    player: "Emutopia",
    message: "What should we build?",
    command: null,
  });
  // No goal, no directive, defaults from playerCommandOf.
  assert.match(block, /Standing goal: \(none set\)/);
  assert.match(block, /Player's directive: \(none set\)/);
  assert.match(block, /Standing delegation switches: troops=off, replaceManual=off, raising=off, war=off, construction=off\./);
  assert.match(block, /Standing delegation is for AI-assisted skips; a plan you propose is shown to the player, who confirms it with their own permission toggles \(construction off by default\)\./);
  assert.match(block, /Player's message: What should we build\?$/);
  // A non-operational / sparse world renders without throwing and says what is missing.
  const bare = buildStrategicCommandPromptBlock({ world: { units: [] }, game: {}, player: "Nobody", message: "Help?" });
  assert.match(bare, /^\[Strategic Command — state\]/);
  assert.match(bare, /Economy: (no buildable economy ledger|state could not be read)/);
  assert.match(bare, /Land formations: none of yours are on the map\./);
  assert.match(bare, /Player's message: Help\?$/);
});

test("the state block is bounded by maxChars and survives malformed worlds and settings", () => {
  const world = stateWorld();
  for (const maxChars of [600, 1200, 2400, 4200, 7200]) {
    const block = buildStrategicCommandPromptBlock({ world, game: emuGame(), player: "Emutopia", message: "Build up the economy", maxChars });
    assert.ok(block.length <= maxChars, `maxChars ${maxChars}: got ${block.length}`);
    assert.ok(block.length > 0);
    assert.match(block, /^\[Strategic Command — state\]/);
  }
  // Default budget holds the whole state and the message.
  const full = stateBlock();
  assert.ok(full.length <= STRATEGIC_COMMAND_MAX_CHARS, `default length ${full.length}`);
  assert.ok(full.includes("Player's message: Build up the economy"));
  // Malformed inputs never throw.
  for (const bad of [null, undefined, 5, "x", [], { units: "nope", economy: 7, economyDefinition: "bad", relations: "x", wars: {}, keySettlements: 5 }]) {
    const block = buildStrategicCommandPromptBlock({ world: bad, game: "nope", player: "Emutopia", message: 42, command: "not a command" });
    assert.equal(typeof block, "string");
    assert.ok(block.length > 0);
  }
  assert.equal(typeof buildStrategicCommandPromptBlock(), "string");
  assert.match(buildStrategicCommandPromptBlock(), /^\[Strategic Command — state\]/);
});

test("fallbackStrategicCommandReply is advice only, bounded and never claims an order was placed", () => {
  const reply = fallbackStrategicCommandReply("What should we build?");
  assert.equal(typeof reply, "string");
  assert.match(reply, /no plan was drawn up and nothing has been ordered, built, raised or declared/);
  assert.match(reply, /What should we build\?/);
  assert.match(reply, /has not been acted on/);
  assert.ok(reply.length <= 400);
  const empty = fallbackStrategicCommandReply("");
  assert.equal(typeof empty, "string");
  assert.match(empty, /nothing has been ordered, built, raised or declared/);
  assert.doesNotMatch(empty, /has not been acted on/);
  for (const bad of [null, undefined, 5, {}, []]) {
    assert.equal(typeof fallbackStrategicCommandReply(bad), "string");
  }
  // Long messages are clipped and cannot blow up the fallback.
  const long = fallbackStrategicCommandReply("x".repeat(5000));
  assert.ok(long.length <= 400, `length ${long.length}`);
});
