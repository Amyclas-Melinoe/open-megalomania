/*! Open Megalomania — pure display helpers for the Actions panel's AI Command © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run the tests: node --test src/Game/GameUI/aiCommandModel.test.js
//
// Everything the AI Command section (aiCommand.jsx) decides without React
// lives here, so it can be tested under bare node:
//   - the plan permission toggles and their defaults (troops/raising/war on,
//     construction off, replace-my-manual-orders off) and the standing
//     delegation switches saved to world.playerCommand.delegation;
//   - the plan preview: the bridge's describeStrategicPlan lines grouped by
//     domain, with the explicit "Will open war with: X" warning; a local
//     formatter is the fallback when the bridge's describe function is absent
//     or returns nothing;
//   - sanitising the two gameplay.js handler results for the UI.
//
// Import-free on purpose: no React, no DOM, no runtime modules.

// The plan's permission toggles (contract 6): troops/raising/war on, and
// construction/industry off behind its own real-cost warning.
export const PLAN_PERMISSION_DEFAULTS = Object.freeze({
    troops: true,
    raising: true,
    construction: false,
    war: true,
});

export const PLAN_PERMISSION_OPTIONS = Object.freeze([
    Object.freeze({
        key: "troops",
        label: "Troops",
        hint: "Order my formations: move, attack, capture, hold or withdraw.",
    }),
    Object.freeze({
        key: "raising",
        label: "Raising",
        hint: "Raise or reinforce formations at my key settlements. Costs manpower.",
    }),
    Object.freeze({
        key: "construction",
        label: "Construction & industry",
        hint: "Queue construction and industry orders. Real treasury, materials and IC are spent at the next tick.",
        warning: true,
    }),
    Object.freeze({
        key: "war",
        label: "War declarations",
        hint: "Open war with the listed targets and allow attacks at peace.",
    }),
]);

// "Replace my manual orders" is a plan toggle too (default off), passed to
// executeStrategicCommandPlan separately as `replaceManual`.
export const PLAN_REPLACE_MANUAL_OPTION = Object.freeze({
    key: "replaceManual",
    label: "Replace my manual orders",
    hint: "Without this, a formation with one of my own pending orders is left alone.",
});

// Every plan toggle, including replaceManual: what the UI keeps in state.
export const DEFAULT_PLAN_TOGGLES = Object.freeze({
    troops: true,
    raising: true,
    construction: false,
    replaceManual: false,
    war: true,
});

const asText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const asReply = (value) => String(value ?? "").trim();
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const entriesOf = (value) => (Array.isArray(value) ? value.filter(isObject) : []);
const textsOf = (value) => (Array.isArray(value) ? value.map(asText).filter(Boolean) : []);

// The plan toggles from anything (partial, malformed, old): every key a
// boolean, missing keys read as the contract defaults. "Replace my manual
// orders" means nothing while the plan may not order formations, so it reads
// false whenever `troops` is off.
export const normalizePlanToggles = (value) => {
    const source = isObject(value) ? value : {};
    const troops = typeof source.troops === "boolean" ? source.troops : DEFAULT_PLAN_TOGGLES.troops;
    return {
        troops,
        raising: typeof source.raising === "boolean" ? source.raising : DEFAULT_PLAN_TOGGLES.raising,
        construction: typeof source.construction === "boolean" ? source.construction : DEFAULT_PLAN_TOGGLES.construction,
        replaceManual: troops && (typeof source.replaceManual === "boolean" ? source.replaceManual : DEFAULT_PLAN_TOGGLES.replaceManual),
        war: typeof source.war === "boolean" ? source.war : DEFAULT_PLAN_TOGGLES.war,
    };
};

// The toggles a freshly opened panel starts with. The three defaults are the
// plan's own (on even when the standing skip delegation is off: confirming a
// plan is explicit); the construction permission is the one saved on the world
// (off unless the player turned it on before).
export const initialPlanToggles = (delegation = {}) => normalizePlanToggles({
    troops: PLAN_PERMISSION_DEFAULTS.troops,
    raising: PLAN_PERMISSION_DEFAULTS.raising,
    construction: isObject(delegation) && delegation.construction === true,
    replaceManual: false,
    war: PLAN_PERMISSION_DEFAULTS.war,
});

// What executeStrategicCommandPlan({ permissions }) receives.
export const planPermissionsOf = (toggles) => {
    const normalized = normalizePlanToggles(toggles);
    return {
        troops: normalized.troops,
        raising: normalized.raising,
        construction: normalized.construction,
        war: normalized.war,
    };
};

// What executeStrategicCommandPlan({ replaceManual }) receives.
export const replaceManualOf = (toggles) => normalizePlanToggles(toggles).replaceManual;

// The standing delegation switches saved to world.playerCommand.delegation
// (contract 3.1/6). Construction is the plan toggle above; skips never place
// construction orders in this version.
export const DELEGATION_OPTIONS = Object.freeze([
    Object.freeze({ key: "troops", label: "Let AI order my un-ordered formations on skips" }),
    Object.freeze({ key: "replaceManual", label: "Let AI replace my manual orders", requires: "troops" }),
    Object.freeze({ key: "raising", label: "Let AI raise/reinforce for me" }),
    Object.freeze({ key: "war", label: "Let AI declare war for me" }),
]);

export const MANUAL_PRECEDENCE_NOTE = "Your manual orders always win.";
export const DELEGATION_CONSTRUCTION_NOTE = "Construction & industry is allowed only for a plan you confirm in AI Command; skips never place construction orders in this version.";

// --- Plan preview ------------------------------------------------------------

export const GROUP_HEADINGS = Object.freeze({
    troops: "Troop orders",
    raising: "Raising & reinforcements",
    construction: "Construction & industry",
    war: "War declarations",
  // "Plan notes", not the bare word "Notes": the catalog extractor treats a
  // bare "Notes" as fixed institution-UI text (it is a substring of the
  // institution screens' source), which the shipped language packs do not carry.
  notes: "Plan notes",
});

export const DEFAULT_CONSTRUCTION_LABEL = "Construction order";

const CONSTRUCTION_TYPE_LABELS = Object.freeze({
    orderConstruction: "Start construction",
    orderExpansion: "Expand site",
    orderRetool: "Retool site",
    orderDemolition: "Demolish site",
    setConstructionAllocation: "Change construction IC/day",
    cancelConstruction: "Cancel construction",
    setLine: "Set production line",
    cancelLine: "Cancel production line",
    setPolicy: "Set policy",
});

const KIND_LABELS = Object.freeze({
    move: "Move",
    attack: "Attack",
    capture: "Capture",
    hold: "Hold",
    withdraw: "Withdraw",
    patrol: "Patrol",
});

const fmtNumber = (value) => {
    const number = Number(value);
    if (!Number.isFinite(number)) return "";
    return String(Math.round(number * 1000) / 1000);
};

const targetTextOf = (order, unitNames) => {
    const label = asText(order?.targetLabel);
    if (label) return label;
    const byId = asText(unitNames?.[order?.targetId]);
    if (byId) return byId;
    return asText(order?.targetId);
};

const coordsOf = (order) => {
    const lng = Number(order?.toLng);
    const lat = Number(order?.toLat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return "";
    return `${fmtNumber(lng)}, ${fmtNumber(lat)}`;
};

const unitNameOf = (order, unitNames) =>
    asText(unitNames?.[order?.unitId]) || asText(order?.unitName) || asText(order?.unitId) || "a formation";

// One troop order as a plain sentence (the local fallback; the bridge's
// describeStrategicPlan produces the same sentences when it is available).
export const describeTroopOrder = (order, { unitNames = {} } = {}) => {
    if (!isObject(order)) return "";
    const kind = asText(order.kind).toLowerCase();
    const unit = unitNameOf(order, unitNames);
    const target = targetTextOf(order, unitNames);
    switch (kind) {
        case "move":
            return `Move ${unit} to ${asText(order.targetLabel) || coordsOf(order) || target || "the destination"}`;
        case "attack":
            return `Attack ${target || "the target"}`;
        case "capture":
            return `Capture ${target || "the site"}`;
        case "hold":
            return `Hold ${unit}`;
        case "withdraw":
            return `Withdraw ${unit}`;
        default:
            return `${KIND_LABELS[kind] || asText(order.kind) || "Order"} ${unit}${target ? `: ${target}` : ""}`;
    }
};

// The manpower cost a raise entry happens to carry (the schema does not
// require one, so it is shown only when known).
export const raiseManpowerCost = (entry) => {
    if (!isObject(entry)) return null;
    const candidates = [entry.manpowerCost, entry.manpower, entry.costManpower, entry.cost?.manpower, isObject(entry.cost) ? null : entry.cost];
    for (const candidate of candidates) {
        const number = Number(candidate);
        if (Number.isFinite(number) && number > 0) return number;
    }
    return null;
};

export const describeRaise = (entry, { unitNames = {} } = {}) => {
    if (!isObject(entry)) return "";
    const kind = asText(entry.kind).toLowerCase();
    const cost = raiseManpowerCost(entry);
    const costText = cost !== null ? ` (${fmtNumber(cost)} manpower)` : "";
    if (kind === "reinforce" || (entry.unitId && kind !== "raise")) {
        const unit = asText(unitNames?.[entry.unitId]) || asText(entry.name) || asText(entry.unitId) || "a formation";
        return `Reinforce ${unit}${costText}`;
    }
    const what = [asText(entry.maneuverClass), asText(entry.echelon)].filter(Boolean).join(" ") || "formation";
    const city = asText(entry.cityLabel) || asText(entry.cityName) || asText(entry.cityId) || asText(entry.city) || asText(entry.name);
    return `Raise ${what}${city ? ` at ${city}` : ""}${costText}`;
};

export const describeConstructionCommand = (entry) => {
    if (!isObject(entry)) return "";
    const type = asText(entry.type);
    const tokenType = asText(entry.tokenType);
    const region = asText(entry.region);
    const tokenId = asText(entry.tokenId) || asText(entry.id);
    const capacity = fmtNumber(entry.capacity);
    const ic = fmtNumber(entry.ic);
    const product = asText(entry.product);
    const label = asText(entry.label);
    const polity = asText(entry.polity);
    const taxRate = fmtNumber(entry.taxRate);
    const spending = fmtNumber(entry.spending);
    const suffix = (parts) => (parts.filter(Boolean).length ? ` (${parts.filter(Boolean).join(", ")})` : "");
    switch (type) {
        case "orderConstruction":
            return `Start ${tokenType || "site"}${label && label !== tokenType ? ` “${label}”` : ""}${region ? ` in ${region}` : ""}${suffix([capacity ? `capacity ${capacity}` : "", ic !== "" ? `${ic} IC/day` : ""])}`;
        case "orderExpansion":
            return `Expand ${tokenId || "site"}${capacity ? ` by ${capacity} capacity` : ""}${suffix([ic !== "" ? `${ic} IC/day` : ""])}`;
        case "orderRetool":
            return `Retool ${tokenId || "site"}${tokenType ? ` to ${tokenType}` : ""}${suffix([capacity ? `capacity ${capacity}` : "", ic !== "" ? `${ic} IC/day` : ""])}`;
        case "orderDemolition":
            return `Demolish ${tokenId || "site"}`;
        case "setConstructionAllocation":
            return `Change construction IC/day on ${tokenId || "project"}${ic !== "" ? ` to ${ic}` : ""}`;
        case "cancelConstruction":
            return `Cancel construction ${tokenId || ""}`.trim();
        case "setLine":
            return `Set production line ${tokenId || "line"}${product ? `: ${product}` : ""}${ic !== "" ? ` at ${ic} IC/day` : ""}`;
        case "cancelLine":
            return `Cancel production line ${tokenId || ""}`.trim();
        case "setPolicy":
            return `Set policy${polity ? ` for ${polity}` : ""}${taxRate !== "" ? `: tax rate ${taxRate}%` : spending !== "" ? `: spending ${spending}%` : ""}`;
        default:
            return `${CONSTRUCTION_TYPE_LABELS[type] || DEFAULT_CONSTRUCTION_LABEL}${polity ? ` for ${polity}` : ""}${tokenId ? ` (${tokenId})` : ""}`;
    }
};

export const describeWarEntry = (entry) => {
    const target = asText(isObject(entry) ? entry.target : entry);
    return target ? `Will open war with: ${target}` : "";
};

export const describeNote = (note) => {
    const text = asText(note);
    return text ? `Note: ${text}` : "";
};

// What the plan preview counts and warns about, straight from the plan object.
export const planActionCounts = (plan) => ({
    troops: entriesOf(plan?.troopOrders).length,
    raising: entriesOf(plan?.raises).length,
    construction: entriesOf(plan?.construction).length,
    war: entriesOf(plan?.wars).length,
});

const uniqueTexts = (values) => {
    const seen = new Set();
    const out = [];
    for (const value of values) {
        const text = asText(value);
        if (!text || seen.has(text)) continue;
        seen.add(text);
        out.push(text);
    }
    return out;
};

// The local preview: grouped lines built from the plan object itself. Used as
// the fallback when the bridge's describeStrategicPlan is not available, and
// for the shape of the groups the bridge's flat lines are slotted into.
export const describePlanLocally = (plan, { unitNames = {} } = {}) => {
    const source = isObject(plan) ? plan : {};
    const troops = entriesOf(source.troopOrders).map((order) => describeTroopOrder(order, { unitNames })).filter(Boolean);
    const raising = entriesOf(source.raises).map((entry) => describeRaise(entry, { unitNames })).filter(Boolean);
    const construction = entriesOf(source.construction).map((entry) => describeConstructionCommand(entry)).filter(Boolean);
    const war = entriesOf(source.wars).map((entry) => describeWarEntry(entry)).filter(Boolean);
    const notes = textsOf(source.notes).map((note) => `Note: ${note}`);
    const warTargets = uniqueTexts([
        ...entriesOf(source.wars).map((entry) => entry.target),
        ...war.map((line) => line.replace(/^Will open war with:\s*/i, "")),
    ]);
    const groups = [];
    if (troops.length) groups.push({ key: "troops", heading: GROUP_HEADINGS.troops, lines: troops });
    if (raising.length) groups.push({ key: "raising", heading: GROUP_HEADINGS.raising, lines: raising });
    if (construction.length) groups.push({ key: "construction", heading: GROUP_HEADINGS.construction, lines: construction });
    if (war.length) groups.push({ key: "war", heading: GROUP_HEADINGS.war, lines: war });
    if (notes.length) groups.push({ key: "notes", heading: GROUP_HEADINGS.notes, lines: notes });
    const empty = troops.length + raising.length + construction.length + war.length === 0;
    const summary = asText(source.summary);
    return {
        title: summary || "Strategic plan",
        summary,
        empty,
        warTargets,
        warWarning: warTargets.length ? `Will open war with: ${warTargets.join(", ")}` : "",
        groups,
        lines: groups.flatMap((group) => group.lines),
        counts: planActionCounts(source),
        source: "local",
    };
};

const STARTS_WITH_WAR_WARNING = /^Will open war with:\s*/i;
const NOTE_PREFIX = /^Note:\s*/i;

const groupOfLine = (line) => {
    if (STARTS_WITH_WAR_WARNING.test(line) || /^(war|declare war)\b/i.test(line)) return "war";
    if (NOTE_PREFIX.test(line)) return "notes";
    if (/^(Raise|Reinforce)\b/i.test(line)) return "raising";
    if (/^(Build|Start|Expand|Retool|Demolish|Construct|Construction order|Queue|Set production line|Set policy|Cancel construction|Cancel production line|Change construction)\b/i.test(line)) return "construction";
    if (/^(Move|Attack|Capture|Hold|Withdraw|Patrol|Station)\b/i.test(line)) return "troops";
    return "";
};

// The bridge's describeStrategicPlan returns one flat string per plan entry in
// a fixed order (troops, raises, construction, wars, notes). Slot them into
// the same groups the local formatter makes; if the counts do not line up
// (a plan the bridge filtered or extended), classify by sentence prefix and
// keep anything unrecognised in the previous group.
const groupBridgeLines = (lines, plan) => {
    const list = textsOf(lines);
    const counts = planActionCounts(plan);
    const notes = textsOf(plan?.notes).length;
    const expected = counts.troops + counts.raising + counts.construction + counts.war + notes;
    const buckets = { troops: [], raising: [], construction: [], war: [], notes: [], other: [] };
    if (list.length === expected) {
        let cursor = 0;
        for (const [key, count] of [["troops", counts.troops], ["raising", counts.raising], ["construction", counts.construction], ["war", counts.war], ["notes", notes]]) {
            buckets[key] = list.slice(cursor, cursor + count);
            cursor += count;
        }
    } else {
        let previous = "";
        for (const line of list) {
            const key = groupOfLine(line) || previous || "other";
            if (key === "war" && !STARTS_WITH_WAR_WARNING.test(line)) {
                // "War: ..." lines other than the warning are still war lines.
            }
            buckets[key] = buckets[key] || [];
            buckets[key].push(line);
            if (key !== "other") previous = key;
        }
    }
    const groups = [];
    for (const key of ["troops", "raising", "construction", "war", "notes", "other"]) {
        const bucket = (buckets[key] || []).filter(Boolean);
        if (!bucket.length) continue;
        groups.push({ key, heading: GROUP_HEADINGS[key] || "Plan", lines: bucket });
    }
    return groups;
};

// The full preview the section renders.
//
// `describe`: the bridge's describeStrategicPlan (or null when it has not
// loaded / is unavailable); when it returns lines they are grouped and shown,
// otherwise the local formatter's lines are used.
// `warTargets`: the bridge's list when present, else the plan's wars entries.
// War warning lines are lifted out of the groups into `warTargets`/`warWarning`
// so the detail component can draw one explicit warning instead of repeating it.
export const buildPlanPreview = (plan, { describe = null, unitNames = {} } = {}) => {
    const safePlan = isObject(plan) ? plan : null;
    const local = describePlanLocally(safePlan, { unitNames });
    let bridge = null;
    if (safePlan && typeof describe === "function") {
        try {
            const described = describe(safePlan);
            if (isObject(described)) bridge = described;
        } catch {
            bridge = null;
        }
    }
    const bridgeLines = textsOf(bridge?.lines);
    const counts = planActionCounts(safePlan);
    const notes = textsOf(safePlan?.notes).length;
    const expected = counts.troops + counts.raising + counts.construction + counts.war + notes;
    const warLines = bridgeLines.filter((line) => STARTS_WITH_WAR_WARNING.test(line));
    const bridgeTargetsFromLines = warLines.map((line) => line.replace(STARTS_WITH_WAR_WARNING, "").trim()).filter(Boolean);
    const warTargets = uniqueTexts([
        ...textsOf(bridge?.warTargets),
        ...(safePlan ? entriesOf(safePlan.wars).map((entry) => entry.target) : []),
        ...bridgeTargetsFromLines,
    ]);
    const warWarning = warTargets.length ? `Will open war with: ${warTargets.join(", ")}` : "";
    const usingBridge = bridgeLines.length > 0 && Boolean(bridge);
    const rawGroups = usingBridge
        ? groupBridgeLines(bridgeLines, safePlan)
        : local.groups;
    // The explicit warning is drawn on its own, so do not repeat those lines.
    const groups = rawGroups
        .map((group) => ({
            ...group,
            lines: group.key === "war"
                ? group.lines.filter((line) => !STARTS_WITH_WAR_WARNING.test(line))
                : group.lines,
        }))
        .filter((group) => group.lines.length > 0);
    const hasActions = counts.troops + counts.raising + counts.construction + counts.war > 0;
    const empty = typeof bridge?.empty === "boolean" ? bridge.empty && !hasActions : !hasActions;
    const title = asText(bridge?.title) || local.title;
    return {
        title,
        summary: local.summary,
        empty,
        warTargets,
        warWarning,
        groups,
        lines: usingBridge ? bridgeLines : local.lines,
        counts,
        source: usingBridge ? "bridge" : "local",
        // When the bridge's lines are shown but could not be slotted into the
        // plan's arrays, this says so (the "other" group holds them).
        ungrouped: usingBridge && bridgeLines.length !== expected,
    };
};

// --- Handler results ---------------------------------------------------------

// requestStrategicCommand resolves to
// { reply, mode, plan, source: "ai"|"fallback"|"engine", fallbackReason }.
// Tolerate anything else (an old shape, a partial result) without throwing.
export const normalizeCommandAnswer = (value) => {
    const source = isObject(value) ? value : {};
    const rawPlan = isObject(source.plan) ? source.plan : null;
    return {
        reply: asReply(source.reply),
        mode: rawPlan ? "plan" : "advice",
        plan: rawPlan,
        source: ["ai", "fallback", "engine"].includes(source.source) ? source.source : "",
        fallbackReason: asText(source.fallbackReason),
    };
};

const normalizeResultEntry = (entry, kind) => {
    const source = isObject(entry) ? entry : {};
    const domain = ["troops", "raising", "construction", "war"].includes(source.domain) ? source.domain : "";
    const label = asText(source.label) || asText(source.detail) || (domain ? GROUP_HEADINGS[domain] : "Action");
    return {
        domain: domain || "other",
        label,
        ...(kind === "applied"
            ? (asText(source.detail) ? { detail: asText(source.detail) } : {})
            : { reason: asText(source.reason) || "Not applied." }),
    };
};

// executeStrategicCommandPlan resolves to
// { ok, applied: [{ domain, index?, label, detail? }], refused: [{ domain, index?, label, reason }], entries, error? }.
// The section shows applied/refused results from this shape; a malformed
// result reads as "nothing applied" rather than crashing the panel.
export const normalizeExecutionResult = (value) => {
    const source = isObject(value) ? value : {};
    const applied = entriesOf(source.applied).map((entry) => normalizeResultEntry(entry, "applied"));
    const refused = entriesOf(source.refused).map((entry) => normalizeResultEntry(entry, "refused"));
    return {
        ok: source.ok === true && applied.length > 0,
        applied,
        refused,
        error: asText(source.error),
    };
};

// The heading shown above one plan group's lines (none when the bridge uses
// an ungrouped bucket).
export const groupHeadingOf = (group) => asText(group?.heading);
