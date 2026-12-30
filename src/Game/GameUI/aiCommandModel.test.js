/*! Open Megalomania — AI Command display helpers tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/aiCommandModel.test.js
//
// Pure node test (no React, no DOM): the model has no imports at all, and when
// the bridge (src/runtime/strategicCommand.js) is present the last test runs
// its real describeStrategicPlan through the preview as well.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import {
    DEFAULT_PLAN_TOGGLES,
    DELEGATION_OPTIONS,
    DELEGATION_CONSTRUCTION_NOTE,
    MANUAL_PRECEDENCE_NOTE,
    PLAN_PERMISSION_DEFAULTS,
    PLAN_PERMISSION_OPTIONS,
    PLAN_REPLACE_MANUAL_OPTION,
    buildPlanPreview,
    describeConstructionCommand,
    describePlanLocally,
    describeRaise,
    describeTroopOrder,
    initialPlanToggles,
    normalizeCommandAnswer,
    normalizeExecutionResult,
    normalizePlanToggles,
    planPermissionsOf,
    raiseManpowerCost,
    replaceManualOf,
} from "./aiCommandModel.js";

const plan = {
    summary: "Take Wellington and hold the coast",
    command: "Take Wellington and hold the coast",
    troopOrders: [
        { unitId: "unit-1", kind: "attack", targetId: "unit-2", targetLabel: "1st Cassowary Guards", reason: "Break the garrison" },
        { unitId: "unit-2", kind: "move", toLng: 174.78, toLat: -41.29, targetLabel: "Wellington" },
        { unitId: "unit-3", kind: "hold" },
        { unitId: "unit-4", kind: "capture", targetId: "site-welly", targetLabel: "Wellington" },
        { unitId: "unit-5", kind: "withdraw" },
    ],
    raises: [
        { kind: "raise", cityId: "auckland", echelon: "battalion", maneuverClass: "infantry", reason: "Hold the north" },
        { kind: "reinforce", unitId: "unit-1", reason: "Refill the ranks" },
    ],
    construction: [
        { type: "orderConstruction", polity: "Kiwiland", tokenType: "factory", region: "AUK", capacity: 1, ic: 2 },
        { type: "setLine", id: "line-1", product: "rifles", ic: 3 },
    ],
    wars: [{ target: "Emutopia", reason: "Take Wellington" }],
    notes: ["Confirm the war before the orders apply."],
};

test("plan permission toggles: troops, raising and war on; construction and replace-manual off", () => {
    assert.deepEqual(PLAN_PERMISSION_DEFAULTS, { troops: true, raising: true, construction: false, war: true });
    assert.deepEqual(PLAN_PERMISSION_OPTIONS.map((option) => option.key), ["troops", "raising", "construction", "war"]);
    assert.equal(PLAN_PERMISSION_OPTIONS.find((option) => option.key === "construction").warning, true);
    assert.match(PLAN_PERMISSION_OPTIONS.find((option) => option.key === "construction").hint, /Real treasury, materials and IC are spent/);
    assert.equal(PLAN_REPLACE_MANUAL_OPTION.key, "replaceManual");
    assert.deepEqual(DEFAULT_PLAN_TOGGLES, { troops: true, raising: true, construction: false, replaceManual: false, war: true });
    assert.deepEqual(normalizePlanToggles(undefined), DEFAULT_PLAN_TOGGLES);
    assert.deepEqual(normalizePlanToggles({}), DEFAULT_PLAN_TOGGLES);
    assert.deepEqual(normalizePlanToggles("junk"), DEFAULT_PLAN_TOGGLES);
    // A partial object keeps the defaults for the keys it leaves out.
    assert.deepEqual(normalizePlanToggles({ construction: true }), { troops: true, raising: true, construction: true, replaceManual: false, war: true });
    assert.deepEqual(normalizePlanToggles({ war: false, troops: false }), { troops: false, raising: true, construction: false, replaceManual: false, war: false });
    // Only real booleans count.
    assert.equal(normalizePlanToggles({ war: "no", raising: 0 }).war, true);
    assert.equal(normalizePlanToggles({ war: "no", raising: 0 }).raising, true);
});

test("replace my manual orders is a plan toggle that only works while troops may be ordered", () => {
    assert.equal(replaceManualOf({ replaceManual: true }), true);
    assert.equal(replaceManualOf({ troops: false, replaceManual: true }), false, "no troops permission, no replacing");
    assert.equal(replaceManualOf(DEFAULT_PLAN_TOGGLES), false);
    assert.deepEqual(planPermissionsOf({ ...DEFAULT_PLAN_TOGGLES, construction: true, replaceManual: true }), {
        troops: true, raising: true, construction: true, war: true,
    });
    assert.equal("replaceManual" in planPermissionsOf(DEFAULT_PLAN_TOGGLES), false, "replaceManual is passed separately");
    assert.deepEqual(planPermissionsOf({ troops: false, raising: false, war: false, construction: false, replaceManual: true }), {
        troops: false, raising: false, construction: false, war: false,
    });
});

test("initial plan toggles: contract defaults, construction remembered from the saved delegation", () => {
    assert.deepEqual(initialPlanToggles(), DEFAULT_PLAN_TOGGLES);
    assert.deepEqual(initialPlanToggles({ troops: false, raising: false, war: false, construction: false }), DEFAULT_PLAN_TOGGLES);
    assert.deepEqual(initialPlanToggles({ construction: true }), { troops: true, raising: true, construction: true, replaceManual: false, war: true });
});

test("standing delegation switches list the four skip toggles and explain construction and manual precedence", () => {
    assert.deepEqual(DELEGATION_OPTIONS.map((option) => option.key), ["troops", "replaceManual", "raising", "war"]);
    assert.equal(DELEGATION_OPTIONS.find((option) => option.key === "replaceManual").requires, "troops");
    assert.equal(MANUAL_PRECEDENCE_NOTE, "Your manual orders always win.");
    assert.match(DELEGATION_CONSTRUCTION_NOTE, /only for a plan you confirm/);
    assert.match(DELEGATION_CONSTRUCTION_NOTE, /skips never place construction orders/);
});

test("local plan formatter groups troops, raises, construction, wars and notes, and warns about war", () => {
    const preview = describePlanLocally(plan, { unitNames: { "unit-1": "Auckland Rifles", "unit-2": "Wellington Guard" } });
    assert.equal(preview.title, "Take Wellington and hold the coast");
    assert.equal(preview.empty, false);
    assert.deepEqual(preview.counts, { troops: 5, raising: 2, construction: 2, war: 1 });
    assert.deepEqual(preview.warTargets, ["Emutopia"]);
    assert.equal(preview.warWarning, "Will open war with: Emutopia");
    assert.deepEqual(preview.groups.map((group) => group.key), ["troops", "raising", "construction", "war", "notes"]);
    const byKey = Object.fromEntries(preview.groups.map((group) => [group.key, group]));
    assert.deepEqual(byKey.troops.lines, [
        "Attack 1st Cassowary Guards",
        "Move Wellington Guard to Wellington",
        "Hold unit-3",
        "Capture Wellington",
        "Withdraw unit-5",
    ]);
    assert.deepEqual(byKey.raising.lines, [
        "Raise infantry battalion at auckland",
        "Reinforce Auckland Rifles",
    ]);
    assert.equal(byKey.construction.lines[0], "Start factory in AUK (capacity 1, 2 IC/day)");
    assert.equal(byKey.construction.lines[1], "Set production line line-1: rifles at 3 IC/day");
    assert.deepEqual(byKey.war.lines, ["Will open war with: Emutopia"]);
    assert.deepEqual(byKey.notes.lines, ["Note: Confirm the war before the orders apply."]);
    assert.ok(preview.lines.includes("Will open war with: Emutopia"));
    assert.equal(preview.source, "local");
});

test("raises show a manpower cost when the entry carries one, and nothing invented when it does not", () => {
    assert.equal(raiseManpowerCost({ kind: "raise" }), null);
    assert.equal(raiseManpowerCost({ kind: "raise", manpowerCost: 1200 }), 1200);
    assert.equal(raiseManpowerCost({ kind: "raise", cost: { manpower: 900 } }), 900);
    assert.equal(raiseManpowerCost({ kind: "raise", cost: 0 }), null);
    assert.equal(describeRaise({ kind: "raise", echelon: "battalion", maneuverClass: "infantry", cityId: "Auckland", manpowerCost: 1200 }), "Raise infantry battalion at Auckland (1200 manpower)");
    assert.equal(describeRaise({ kind: "reinforce", unitId: "unit-9", name: "North Company" }), "Reinforce North Company");
});

test("troop and construction sentences cover the plan schema", () => {
    assert.equal(describeTroopOrder({ unitId: "u1", kind: "move", toLng: 147.2, toLat: -37.8 }), "Move u1 to 147.2, -37.8");
    assert.equal(describeTroopOrder({ unitId: "u1", kind: "move", targetLabel: "Auckland" }), "Move u1 to Auckland");
    assert.equal(describeTroopOrder({ unitId: "u1", kind: "attack", targetId: "u2", targetLabel: "1st Guards" }), "Attack 1st Guards");
    assert.equal(describeTroopOrder({ unitId: "u1", kind: "capture", targetId: "site-1", targetLabel: "Port" }), "Capture Port");
    assert.equal(describeTroopOrder({ unitId: "u1", kind: "hold" }), "Hold u1");
    assert.equal(describeTroopOrder({ unitId: "u1", kind: "withdraw" }), "Withdraw u1");
    assert.equal(describeTroopOrder(null), "");
    assert.match(describeConstructionCommand({ type: "orderExpansion", tokenId: "tok-1", capacity: 1, ic: 2 }), /^Expand tok-1 by 1 capacity/);
    assert.match(describeConstructionCommand({ type: "orderRetool", tokenId: "tok-1", tokenType: "power", capacity: 2, ic: 2 }), /^Retool tok-1 to power/);
    assert.match(describeConstructionCommand({ type: "orderDemolition", tokenId: "tok-1" }), /^Demolish tok-1/);
    assert.match(describeConstructionCommand({ type: "setPolicy", polity: "Kiwiland", taxRate: 28 }), /tax rate 28%/);
    assert.equal(describeConstructionCommand({ type: "somethingElse" }), "Construction order");
    assert.equal(describeConstructionCommand(null), "");
});

test("malformed and empty plans never throw and read as empty", () => {
    for (const bad of [null, undefined, "x", [], 42, {}, { troopOrders: "nope", raises: [null, 3], wars: null, notes: 5 }]) {
        const preview = buildPlanPreview(bad);
        assert.equal(preview.empty, true);
        assert.deepEqual(preview.groups, []);
        assert.deepEqual(preview.warTargets, []);
        assert.equal(preview.warWarning, "");
    }
    const malformed = describePlanLocally({ troopOrders: [null, {}, { kind: "attack" }], raises: [{ kind: "raise" }], wars: [{}, { target: " " }] });
    assert.equal(malformed.empty, false, "an attack with no target is still a troop order");
    assert.deepEqual(malformed.warTargets, []);
    assert.equal(malformed.warWarning, "");
    // A plan with only notes has nothing to execute.
    const notesOnly = buildPlanPreview({ notes: ["Just thinking aloud."] });
    assert.equal(notesOnly.empty, true);
    assert.equal(notesOnly.groups.length, 1);
    assert.equal(notesOnly.groups[0].key, "notes");
});

test("the bridge's lines are grouped in plan order and the war warning is lifted out to its own line", () => {
    // Mirrors src/runtime/strategicCommand.js describeStrategicPlan's contract:
    // one flat sentence per entry, in order troops, raises, construction, wars, notes.
    const bridge = {
        title: "Take Wellington and hold the coast",
        lines: [
            "Attack 1st Cassowary Guards",
            "Move Wellington Guard to Wellington",
            "Hold a formation",
            "Capture Wellington",
            "Withdraw a formation",
            "Raise infantry battalion at Auckland",
            "Reinforce Auckland Rifles",
            "Start factory in AUK (capacity 1, 2 IC/day)",
            "Set production line line-1: rifles at 3 IC/day",
            "Will open war with: Emutopia",
            "Note: Confirm the war before the orders apply.",
        ],
        warTargets: ["Emutopia"],
        empty: false,
    };
    let seenPlan = null;
    const preview = buildPlanPreview(plan, { describe: (value) => { seenPlan = value; return bridge; } });
    assert.equal(seenPlan, plan, "the bridge receives the plan object itself");
    assert.equal(preview.source, "bridge");
    assert.equal(preview.title, "Take Wellington and hold the coast");
    assert.deepEqual(preview.warTargets, ["Emutopia"]);
    assert.equal(preview.warWarning, "Will open war with: Emutopia");
    assert.deepEqual(preview.groups.map((group) => group.key), ["troops", "raising", "construction", "notes"]);
    const byKey = Object.fromEntries(preview.groups.map((group) => [group.key, group]));
    assert.equal(byKey.troops.lines.length, 5);
    assert.equal(byKey.raising.lines.length, 2);
    assert.equal(byKey.construction.lines.length, 2);
    assert.ok(!byKey.war, "the warning line is not repeated inside the groups");
    assert.deepEqual(byKey.notes.lines, ["Note: Confirm the war before the orders apply."]);
    assert.equal(preview.empty, false);
    assert.equal(preview.ungrouped, false);
});

test("bridge lines that do not line up with the plan arrays are classified by sentence, not dropped", () => {
    const describe = () => ({
        title: "Plan",
        lines: ["Move Auckland Rifles to Wellington", "Will open war with: Kiwiland", "Note: Extra note"],
        warTargets: ["Kiwiland"],
        empty: false,
    });
    const preview = buildPlanPreview({ troopOrders: [{ unitId: "u1", kind: "move", targetLabel: "Wellington" }], wars: [{ target: "Kiwiland" }] }, { describe });
    assert.equal(preview.source, "bridge");
    assert.equal(preview.ungrouped, true);
    const byKey = Object.fromEntries(preview.groups.map((group) => [group.key, group]));
    assert.deepEqual(byKey.troops.lines, ["Move Auckland Rifles to Wellington"]);
    assert.deepEqual(byKey.notes.lines, ["Note: Extra note"]);
    assert.ok(!byKey.war, "the lifted warning is not shown twice");
    assert.equal(preview.warWarning, "Will open war with: Kiwiland");
    assert.deepEqual(preview.warTargets, ["Kiwiland"]);
});

test("a bridge that throws or returns nothing falls back to the local formatter", () => {
    const throwing = buildPlanPreview(plan, { describe: () => { throw new Error("bridge bug"); } });
    assert.equal(throwing.source, "local");
    assert.equal(throwing.groups[0].key, "troops");
    const emptyBridge = buildPlanPreview(plan, { describe: () => ({ title: "Something", lines: [], warTargets: [], empty: true }) });
    assert.equal(emptyBridge.source, "local");
    assert.equal(emptyBridge.empty, false, "the local plan has actions to execute");
    assert.equal(emptyBridge.groups.length, 4, "the war warning is lifted out of the groups");
    assert.ok(!emptyBridge.groups.some((group) => group.key === "war"));
    assert.equal(emptyBridge.warWarning, "Will open war with: Emutopia");
    const junk = buildPlanPreview(plan, { describe: () => "not an object" });
    assert.equal(junk.source, "local");
});

test("war targets come from the plan even when the bridge's warTargets is missing, and only real targets warn", () => {
    const describe = () => ({ title: "Plan", lines: ["Move u1 to Wellington"], warTargets: [], empty: false });
    const preview = buildPlanPreview({ troopOrders: [{ unitId: "u1", kind: "move", targetLabel: "Wellington" }], wars: [{ target: "Emutopia" }, { target: "Kaguland" }] }, { describe });
    assert.deepEqual(preview.warTargets, ["Emutopia", "Kaguland"]);
    assert.equal(preview.warWarning, "Will open war with: Emutopia, Kaguland");
    // An already-at-war no-op war entry with no target never warns.
    assert.equal(buildPlanPreview({ wars: [{ target: "" }] }).warWarning, "");
});

test("normalizeCommandAnswer: advice, plan, fallback and malformed results", () => {
    assert.deepEqual(normalizeCommandAnswer(undefined), { reply: "", mode: "advice", plan: null, source: "", fallbackReason: "" });
    assert.deepEqual(normalizeCommandAnswer({ reply: "  Build factories.  ", mode: "advice", plan: null, source: "ai", fallbackReason: "" }), {
        reply: "Build factories.", mode: "advice", plan: null, source: "ai", fallbackReason: "",
    });
    const withPlan = normalizeCommandAnswer({ reply: "Here is a plan.", mode: "plan", plan: { summary: "x" }, source: "ai" });
    assert.equal(withPlan.mode, "plan");
    assert.equal(withPlan.plan.summary, "x");
    const fallback = normalizeCommandAnswer({ reply: "The AI could not be reached, so here is the ready-made answer.", mode: "advice", plan: null, source: "fallback", fallbackReason: "no provider" });
    assert.equal(fallback.source, "fallback");
    assert.equal(fallback.fallbackReason, "no provider");
    assert.equal(fallback.mode, "advice");
    // A "plan" mode with no usable plan is only a reply.
    assert.equal(normalizeCommandAnswer({ reply: "Hm.", mode: "plan", plan: "nope" }).mode, "advice");
    assert.equal(normalizeCommandAnswer({ reply: "Hm.", mode: "plan", plan: "nope" }).plan, null);
    // Multi-line replies keep their line breaks.
    assert.equal(normalizeCommandAnswer({ reply: "First.\n\nSecond." }).reply, "First.\n\nSecond.");
});

test("normalizeExecutionResult: applied and refused entries, error and malformed results", () => {
    const result = normalizeExecutionResult({
        ok: true,
        applied: [
            { domain: "troops", index: 0, label: "Attack 1st Cassowary Guards", detail: "Order queued" },
            { domain: "war", index: 0, label: "Will open war with: Emutopia" },
        ],
        refused: [
            { domain: "construction", index: 0, label: "Start factory in AUK", reason: "Not enough treasury" },
            { domain: "troops", index: 1, label: "Attack the target" },
        ],
        entries: [],
    });
    assert.equal(result.ok, true);
    assert.equal(result.applied.length, 2);
    assert.deepEqual(result.applied[0], { domain: "troops", label: "Attack 1st Cassowary Guards", detail: "Order queued" });
    assert.deepEqual(result.applied[1], { domain: "war", label: "Will open war with: Emutopia" });
    assert.deepEqual(result.refused[0], { domain: "construction", label: "Start factory in AUK", reason: "Not enough treasury" });
    assert.equal(result.refused[1].reason, "Not applied.");

    const nothing = normalizeExecutionResult({ ok: false, applied: [], refused: [{ domain: "war", label: "War", reason: "No war permission" }], entries: [], error: "Nothing was applied: no war permission." });
    assert.equal(nothing.ok, false);
    assert.equal(nothing.applied.length, 0);
    assert.equal(nothing.refused.length, 1);
    assert.equal(nothing.error, "Nothing was applied: no war permission.");

    // Claimed ok with nothing applied never reads as a success.
    assert.equal(normalizeExecutionResult({ ok: true, applied: [], refused: [] }).ok, false);
    assert.deepEqual(normalizeExecutionResult(null), { ok: false, applied: [], refused: [], error: "" });
    assert.deepEqual(normalizeExecutionResult("garbage"), { ok: false, applied: [], refused: [], error: "" });
    assert.equal(normalizeExecutionResult({ ok: true, applied: [null, "x"] }).applied.length, 0);
});

// Integration with bridge's real describeStrategicPlan once it is on disk.
const bridgeUrl = new URL("../../runtime/strategicCommand.js", import.meta.url);
const bridgeExists = fs.existsSync(bridgeUrl);

test("the bridge's real describeStrategicPlan feeds the preview when it is on disk", { skip: bridgeExists ? false : "src/runtime/strategicCommand.js is not on disk yet" }, async () => {
    const bridge = await import(bridgeUrl.href);
    assert.equal(typeof bridge.describeStrategicPlan, "function");
    const preview = buildPlanPreview(plan, { describe: bridge.describeStrategicPlan, unitNames: { "unit-1": "Auckland Rifles" } });
    assert.equal(preview.source, "bridge");
    assert.equal(preview.empty, false);
    assert.deepEqual(preview.warTargets, ["Emutopia"]);
    assert.equal(preview.warWarning, "Will open war with: Emutopia");
    assert.match(preview.title, /Take Wellington/);
    const byKey = Object.fromEntries(preview.groups.map((group) => [group.key, group]));
    assert.equal(byKey.troops.lines.length, 5);
    assert.equal(byKey.raising.lines.length, 2);
    assert.equal(byKey.construction.lines.length, 2);
    assert.deepEqual(byKey.notes.lines, ["Note: Confirm the war before the orders apply."]);
    assert.ok(!byKey.war, "the war warning is shown once, separately");
    // Malformed plan through the real bridge never throws.
    const empty = buildPlanPreview(null, { describe: bridge.describeStrategicPlan });
    assert.equal(empty.empty, true);
    assert.deepEqual(empty.groups, []);
});

// --- Wiring: the Actions panel, the lazy wrappers and the origin badges ------
const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

test("the Actions panel mounts AiCommand and the section carries every stable QA selector", () => {
    const actions = read("./actions.jsx");
    assert.match(actions, /import \{ AiCommand \} from "\.\/aiCommand\.jsx";/);
    assert.ok(actions.includes('<AiCommand country={game.country} round={game.round} gameDate={game.gameDate} isOpen={isOpen} scrollAsOne={scrollAsOne} />'), "the section is rendered in the Actions tab");
    const component = read("./aiCommand.jsx");
    for (const id of ["ai-command", "ai-command-input", "ai-command-send", "ai-command-reply", "ai-command-plan", "ai-command-execute", "ai-command-dismiss", "ai-command-directive", "ai-command-directive-save", "ai-command-directive-clear", "ai-command-war-warning", "ai-command-result", "ai-command-error"]) {
        assert.ok(component.includes(`data-testid="${id}"`), `the section has data-testid="${id}"`);
    }
    assert.ok(component.includes("testId={`ai-command-toggle-${option.key}`}"), "the four plan permission toggles");
    assert.ok(component.includes("testId={`ai-command-toggle-${PLAN_REPLACE_MANUAL_OPTION.key}`}"), "the replace-my-manual-orders plan toggle");
    assert.ok(component.includes("testId={`ai-command-delegate-${option.key}`}"), "the standing delegation switches");
    assert.ok(component.includes("requestStrategicCommand({ message: trimmed"), "asks through the lazy wrapper with { message }");
    assert.ok(component.includes("executeStrategicCommandPlan({ plan, permissions, replaceManual"), "executes through the lazy wrapper with the toggles");
    assert.ok(component.includes("refreshRuntimeState([\"world\", \"game\"])"), "refreshes runtime state after execution");
    assert.ok(component.includes("mutateWorldState((world) => withPlayerCommand(world"), "writes the directive/delegation through the canonical queue");
    assert.ok(!/writeWorldState\s*\(/.test(component), "the section never writes the whole world document directly");
    assert.ok(component.includes('import { describeStrategicPlan } from "../../runtime/strategicCommand.js";'), "plan preview uses the bridge's describeStrategicPlan");
    assert.ok(component.includes("Will open war with: {{targets}}"), "the explicit war warning is rendered from warTargets");
    assert.ok(component.includes("MANUAL_PRECEDENCE_NOTE"), "the manual precedence note is always shown");
    assert.ok(component.includes("DELEGATION_CONSTRUCTION_NOTE"), "the in-skip construction limit is explained");
    // The directive textarea does not submit a manual action: it saves through
    // the player command writer, not the actions queue.
    assert.ok(component.includes("withPlayerCommand(world, { directive: text }"), "saves the directive");
    assert.ok(component.includes("withPlayerCommand(world, { delegation: { [key]: next } }"), "saves the delegation switches");
    assert.ok(component.includes("withPlayerCommand(world, { delegation: { construction: next } }"), "remembers the construction plan permission");
});

test("gameplayLazy exports the two AI Command wrappers", () => {
    const lazy = fs.readFileSync(new URL("../AI/gameplayLazy.js", import.meta.url), "utf8");
    assert.match(lazy, /export const requestStrategicCommand = async \(\.\.\.args\) => \(await gameplay\(\)\)\.requestStrategicCommand\(\.\.\.args\);/);
    assert.match(lazy, /export const executeStrategicCommandPlan = async \(\.\.\.args\) => \(await gameplay\(\)\)\.executeStrategicCommandPlan\(\.\.\.args\);/);
});

test("unit cards show an AI order badge for ai-command, model and staff origins and keep the request box", () => {
    const units = read("../Selection/Units.jsx");
    assert.match(units, /const AI_ORDER_ORIGINS = new Set\(\["ai-command", "model", "staff"\]\);/);
    assert.match(units, /const isAiOrder = \(order\) => AI_ORDER_ORIGINS\.has\(String\(order\?\.origin \?\? ""\)\.trim\(\)\.toLowerCase\(\)\);/);
    assert.match(units, /const aiOrder = isAiOrder\(order\);/);
    assert.ok(units.includes("AI order"), "the badge text");
    assert.ok(units.includes('data-unit-badge="ai-order"'), "a stable badge hook");
    assert.ok(units.includes('data-unit-ai-order={aiOrder ? "" : undefined}'), "the Orders row is marked");
    assert.ok(units.includes('<InfoRow label="Orders"'), "the existing Orders row stays");
    assert.ok(units.includes("Request orders"), "the Request orders box stays");
    assert.ok(units.includes("For real engine orders use AI Command in the Actions panel."), "the hint to AI Command is shown");
});

test("construction and industry queued rows tag ai-command orders with AI", () => {
    const construction = read("./construction.jsx");
    assert.match(construction, /\{order\.origin === "ai-command" && <AiOrderTag \/>\}/);
    assert.ok(construction.includes('data-construction-ai-order=""'));
    assert.ok(construction.includes("Queued by the AI Command plan you confirmed in the Actions panel."));
    const industry = read("./industry.jsx");
    assert.match(industry, /\{order\.origin === "ai-command" && <AiOrderTag \/>\}/);
    assert.ok(industry.includes('data-industry-ai-order=""'));
    assert.ok(industry.includes("Queued by the AI Command plan you confirmed in the Actions panel."));
});
