/*! Open Megalomania — fork: Stage 4 strategic command bridge (plan validate/apply + next-skip order requests), 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// The pure, node-testable bridge behind the Actions panel's AI Command and the
// in-skip operational order channel (analysis/stage4-contracts.md §3.4, §3.5).
//
// One module, two callers:
//   - applyStrategicPlan / validateStrategicPlan: a confirmed plan for the human
//     player. Troop orders go through the same unitMapOrders.js builders the
//     unit card uses (origin "ai-command", `confirmed: true` for attack/capture
//     at peace), raises/reinforcements through supply.js (paying manpower at a
//     controlled key settlement), construction/industry through the engine's
//     validateLedgerCommands (appended to world.economy.modern.pendingOrders
//     with origin "ai-command"; real costs are charged at the next ledger
//     tick), and war declarations through openWarAtOrderIssue (the war ledger
//     plus the warOpenings queue turnWarAndPeace reads for calls-to-arms).
//   - applyOperationalOrderRequests: the model's operationalOrders / story
//     unitOps for the NEXT skip. Owner-scoped order/raise/war requests, with
//     manual precedence and replaceManualOwners exactly as the delegation
//     toggles specify.
//
// Everything is pure: functions never mutate the world they are given and
// return a new world (or the same reference when nothing was applied). They
// never throw on malformed input; refusals come back with plain-word reasons.
//
// Legend for the result flags (shared with gameplay.js / actions.jsx):
//   validateStrategicPlan -> `ok` = the plan is non-empty and every entry is
//     applicable (no refusals); `ready` = at least one entry is applicable and
//     would be applied (equivalently, applyStrategicPlan(...).ok).
//   applyStrategicPlan / applyOperationalOrderRequests -> `ok` = at least one
//     entry was applied. When a plan changes nothing, `world` is the input
//     world reference, untouched; otherwise it is the new world. Partial plans
//     apply what they can and report the rest in `refused` with reasons.
//   A war declaration against a target already at war is a no-op note, not an
//   error: its entry is ok/applied with the label "War with X is already
//   active" and the world is left unchanged.

import {
  applyUnitAttackOrder,
  applyUnitCaptureOrder,
  applyUnitHoldOrder,
  applyUnitMoveOrder,
  applyUnitWithdrawOrder,
  areFriendly,
  openWarAtOrderIssue,
  UNIT_MAP_ORDER_MESSAGES,
  warBetween,
} from "./unitMapOrders.js";
import { capturableSites, findCapturableSite, keySettlementList } from "./regionControl.js";
import { maneuverClassOf, normalizeEchelon, normalizeManeuverClass } from "./unitEchelons.js";
import {
  formationManpowerCost,
  raiseFormation,
  reinforceFormation,
  reinforceManpowerCost,
} from "./supply.js";
import { LEDGER_COMMAND_TYPES, validateLedgerCommands } from "../engine/economy/commands.js";
import { LIMITS as LEDGER_LIMITS } from "../engine/economy/schema.js";
import { CONSTRUCTION_MESSAGES, preparePendingOrderWrite } from "../Game/GameUI/constructionModel.js";

// ---- public constants --------------------------------------------------------

// The plan-level permission toggles the Actions panel shows. `construction` is
// off by default: executing construction/industry from a plan spends real
// treasury, materials and IC at the next ledger tick and appends orders to the
// player's own queue, so the player opts in explicitly.
export const STRATEGIC_PLAN_PERMISSIONS = Object.freeze(["troops", "raising", "construction", "war"]);
export const DEFAULT_PLAN_PERMISSIONS = Object.freeze({
  troops: true,
  raising: true,
  construction: false,
  war: true,
});

// Order origins the map-order builders store (a manual order carries none).
const AI_ORDER_ORIGINS = Object.freeze(["ai-command", "model", "staff"]);

// Construction/industry commands a plan may append (v1). Manual
// Construction/Industry orders always win: a plan may only ADD new orders, and
// they land after the player's own queued orders so the player's orders are
// validated and applied first on the next tick.
const PLAN_LEDGER_TYPES = Object.freeze([
  "orderConstruction",
  "orderExpansion",
  "orderRetool",
  "orderDemolition",
  "setLine",
  "setPolicy",
]);
const FORBIDDEN_LEDGER_TYPES = Object.freeze(["cancelConstruction", "cancelLine", "setConstructionAllocation"]);
const UNSUPPORTED_LEDGER_TYPES = Object.freeze(["buildToken", "expandToken", "retoolToken"]);
const LEDGER_FIELDS_PLAN = Object.freeze([
  "tokenType", "region", "capacity", "ic", "tokenId", "label", "id", "product", "taxRate", "spendingPerCapita",
]);
const LEDGER_NUMERIC_FIELDS = Object.freeze(["capacity", "ic", "taxRate", "spendingPerCapita"]);

// Bounds on a normalised plan (a model answer is sanitised before it is stored
// or shown; an oversized plan is truncated, never rejected outright).
export const STRATEGIC_PLAN_LIMITS = Object.freeze({
  summaryChars: 400,
  commandChars: 300,
  noteChars: 300,
  troopOrders: 24,
  raises: 16,
  construction: 16,
  wars: 8,
  notes: 12,
});

// Plain-word reasons the bridge returns. Exported so the UI/catalog can list
// them; dynamic sentences are built from the templates below in the same plain
// wording (see analysis/stage4-strings-bridge.json).
export const STRATEGIC_COMMAND_MESSAGES = Object.freeze({
  noPlayer: "No player country is set for this game.",
  troopsOff: "Troop orders are turned off for this plan.",
  raisingOff: "Raising and reinforcements are turned off for this plan.",
  constructionOff: "Construction and industry orders are turned off for this plan.",
  warOff: "War declarations are turned off for this plan.",
  unknownUnit: "That formation is no longer on the map.",
  missingUnitId: "This order is missing a formation id.",
  notMine: "You can only order your own formations.",
  manualPrecedence: "A manual order takes precedence over this plan; enable \"Replace my manual orders\" to replace it.",
  manualPrecedenceRequest: "A manual order takes precedence for this formation.",
  missingRaiseUnit: "Reinforcing needs a formation id.",
  missingRaiseOwner: "A raise request needs an owner.",
  notLandManoeuvre: "Only land manoeuvre formations (infantry, irregular, armour, mechanized) can be given orders.",
  cancelForbidden: "AI plans may not cancel or reallocate existing orders; use the Construction/Industry drawer.",
  noEconomy: "This scenario does not define a buildable economy.",
  noEconomyState: "This scenario has no economy state yet; construction and industry orders cannot be placed.",
  noModernState: "This economy has no modern state; construction and industry orders cannot be placed.",
  missingWarTarget: "A war declaration needs a target country.",
  missingWarOwner: "A war request needs an owner.",
  selfWar: "A country cannot declare war on itself.",
  orderFailed: "The order could not be applied.",
  requestNotObject: "Request must be an object.",
  worldUnavailable: "The world is not available.",
  replacesManual: "Replaces your manual order.",
  queuedForLedger: "Queued for the next ledger tick; its cost is charged then.",
});

// ---- small shared helpers ----------------------------------------------------

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const sameName = (a, b) => fold(a) !== "" && fold(a) === fold(b);
const round2 = (value) => Math.round(Number(value) * 100) / 100;

// A finite number from a number or numeric string; null for blank, booleans,
// objects and non-numbers. Zero is a real value (ic: 0 is a paused order).
const finiteField = (value) => {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  if (typeof value === "object") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const formatAmount = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  const rounded = Math.round(number * 100) / 100;
  const negative = rounded < 0;
  const [whole, fraction] = String(Math.abs(rounded)).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}${fraction ? `.${fraction}` : ""}`;
};

const coordText = (value) => {
  const number = finiteField(value);
  return number === null ? "" : String(Math.round(number * 10000) / 10000);
};

const listOf = (value, most) => (Array.isArray(value) ? value.slice(0, most) : []);

// ---- polity canonicalisation -------------------------------------------------

// Every polity name the world knows, the way units, key settlements and the
// economy spell it (so a plan's "EMU" / "Kiwiland Commonwealth" resolves to the
// same name the engine stores on orders and wars).
const polityNamesOf = (world) => {
  const names = [];
  const seen = new Set();
  const add = (value) => {
    if (typeof value !== "string" && typeof value !== "number") return;
    const name = clean(value, 120);
    const key = fold(name);
    if (!key || seen.has(key)) return;
    seen.add(key);
    names.push(name);
  };

  for (const unit of Array.isArray(world.units) ? world.units : []) {
    if (!isRecord(unit)) continue;
    add(unit.ownerCode);
    add(unit.owner);
  }
  for (const key of keySettlementList(world)) {
    add(key.controller);
    add(key.ownerCode);
  }
  for (const marker of Array.isArray(world.markers) ? world.markers : []) {
    if (!isRecord(marker)) continue;
    add(marker.ownerCode);
    add(marker.controller);
  }
  const definition = isRecord(world.economyDefinition) ? world.economyDefinition : null;
  for (const entry of Array.isArray(definition?.polities) ? definition.polities : []) {
    add(isRecord(entry) ? entry.polity : entry);
  }
  for (const source of [world.economy, isRecord(world.economy) ? world.economy.modern : null]) {
    if (!isRecord(source?.polities)) continue;
    for (const key of Object.keys(source.polities)) add(key);
  }
  const codes = world.ownerCodes;
  if (Array.isArray(codes)) {
    for (const code of codes) add(code);
  } else if (isRecord(codes)) {
    for (const value of Object.values(codes)) add(value);
  }
  const polities = world.polities;
  if (Array.isArray(polities)) {
    for (const entry of polities) {
      if (isRecord(entry)) {
        add(entry.name);
        add(entry.polity);
        add(entry.code);
      } else {
        add(entry);
      }
    }
  } else if (isRecord(polities)) {
    for (const [key, value] of Object.entries(polities)) {
      add(isRecord(value) ? (value.name || value.polity || key) : key);
      if (isRecord(value)) add(key);
    }
  }
  for (const war of Array.isArray(world.wars) ? world.wars : []) {
    if (!isRecord(war)) continue;
    for (const side of [war.sideA, war.sideB]) {
      if (Array.isArray(side)) for (const name of side) add(name);
    }
  }
  for (const agreement of Array.isArray(world.agreements) ? world.agreements : []) {
    if (isRecord(agreement) && Array.isArray(agreement.parties)) {
      for (const name of agreement.parties) add(name);
    }
  }
  for (const relation of Array.isArray(world.relations) ? world.relations : []) {
    if (!isRecord(relation)) continue;
    add(relation.a);
    add(relation.b);
  }
  for (const field of ["regionOwnershipOverrides", "regionSovereigntyOverrides"]) {
    if (!isRecord(world[field])) continue;
    for (const value of Object.values(world[field])) add(value);
  }
  if (isRecord(world.supply)) for (const key of Object.keys(world.supply)) add(key);
  add(world.playerCode);
  add(world.playerPolity);
  add(world.player);
  const overrides = isRecord(world.polityOverrides) ? world.polityOverrides : {};
  for (const [key, override] of Object.entries(overrides)) {
    if (!isRecord(override)) continue;
    add(key);
    add(override.name);
  }
  return names;
};

// { canonical: Map(folded -> canonical name), alias: Map(folded -> canonical) }.
// Canonical names are what the world's units/keys/economy use; a polity's
// override `code`, display name and aliases resolve onto them, and a name that
// is some polity's canonical name is never stolen by another polity's alias.
export const buildPolityIndex = (world) => {
  const canonical = new Map();
  for (const name of polityNamesOf(isRecord(world) ? world : {})) {
    const key = fold(name);
    if (key && !canonical.has(key)) canonical.set(key, name);
  }
  const aliasClaims = new Map();
  const overrides = isRecord(world?.polityOverrides) ? world.polityOverrides : {};
  for (const [key, override] of Object.entries(overrides)) {
    if (!isRecord(override)) continue;
    const candidates = [key, override.name, override.code].map((value) => clean(value, 120)).filter(Boolean);
    let target = "";
    for (const candidate of candidates) {
      const hit = canonical.get(fold(candidate));
      if (hit) {
        target = hit;
        break;
      }
    }
    if (!target && candidates.length) {
      target = candidates[0];
      if (!canonical.has(fold(target))) canonical.set(fold(target), target);
    }
    if (!target) continue;
    const names = [
      key,
      override.name,
      override.code,
      ...(Array.isArray(override.aliases) ? override.aliases : []),
      ...(Array.isArray(override.formerNames) ? override.formerNames : []),
    ];
    for (const rawName of names) {
      if (typeof rawName !== "string" && typeof rawName !== "number") continue;
      const folded = fold(rawName);
      if (!folded || folded === fold(target) || canonical.has(folded)) continue;
      const claimed = aliasClaims.get(folded);
      if (claimed === undefined) aliasClaims.set(folded, target);
      else if (claimed !== target) aliasClaims.set(folded, "");
    }
  }
  if (Array.isArray(world?.polities)) {
    for (const entry of world.polities) {
      if (!isRecord(entry)) continue;
      const target = canonical.get(fold(entry.name || entry.polity || entry.code || ""));
      if (!target) continue;
      for (const rawName of [entry.code, ...(Array.isArray(entry.aliases) ? entry.aliases : [])]) {
        const folded = fold(rawName);
        if (!folded || folded === fold(target) || canonical.has(folded) || aliasClaims.has(folded)) continue;
        aliasClaims.set(folded, target);
      }
    }
  }
  const alias = new Map();
  for (const [folded, target] of aliasClaims) {
    if (target) alias.set(folded, target);
  }
  return { canonical, alias };
};

// Resolve a name to the world's canonical spelling, or "" when nothing matches.
const resolvePolity = (index, raw) => {
  const name = clean(raw, 120);
  if (!name) return "";
  const folded = fold(name);
  return index.canonical.get(folded) || index.alias.get(folded) || "";
};

const samePolity = (a, b) => fold(a) !== "" && fold(a) === fold(b);

// The spelling the economy definition uses for a polity (validateLedgerCommands
// matches definition.polities exactly), or "" when the definition has none.
const definitionPolityName = (definition, polity) => {
  if (!isRecord(definition) || !Array.isArray(definition.polities)) return "";
  for (const entry of definition.polities) {
    const name = clean(isRecord(entry) ? entry.polity : entry, 120);
    if (name && samePolity(name, polity)) return name;
  }
  return "";
};

// ---- plan normalisation ------------------------------------------------------

const PLAN_KEYS = Object.freeze(["summary", "command", "troopOrders", "raises", "construction", "wars", "notes"]);

const canonicalLedgerType = (value) => {
  const raw = clean(value, 40);
  if (!raw) return "";
  const known = LEDGER_COMMAND_TYPES.find((entry) => fold(entry) === fold(raw));
  return known || raw;
};

const normalizeTroopOrder = (raw) => {
  if (!isRecord(raw)) return null;
  const order = {
    unitId: clean(raw.unitId ?? raw.unit ?? "", 80),
    kind: fold(raw.kind ?? raw.action ?? "").slice(0, 24),
  };
  const targetId = clean(raw.targetId ?? raw.target ?? raw.targetUnitId ?? "", 80);
  if (targetId) order.targetId = targetId;
  const toLng = finiteField(raw.toLng ?? raw.lng);
  const toLat = finiteField(raw.toLat ?? raw.lat);
  if (toLng !== null) order.toLng = toLng;
  if (toLat !== null) order.toLat = toLat;
  const targetLabel = clean(raw.targetLabel ?? "", 160);
  if (targetLabel) order.targetLabel = targetLabel;
  const reason = clean(raw.reason ?? "", 240);
  if (reason) order.reason = reason;
  return order;
};

const normalizeRaise = (raw) => {
  if (!isRecord(raw)) return null;
  const unitId = clean(raw.unitId ?? raw.unit ?? "", 80);
  let kind = fold(raw.kind ?? "").slice(0, 24);
  if (!kind) kind = unitId ? "reinforce" : "raise";
  const entry = { kind };
  const cityId = clean(raw.cityId ?? raw.city ?? "", 80);
  if (cityId) entry.cityId = cityId;
  const echelon = clean(raw.echelon ?? "", 24);
  if (echelon) entry.echelon = echelon;
  const maneuverClass = clean(raw.maneuverClass ?? raw.class ?? "", 24);
  if (maneuverClass) entry.maneuverClass = maneuverClass;
  if (unitId) entry.unitId = unitId;
  const name = clean(raw.name ?? "", 120);
  if (name) entry.name = name;
  const amount = finiteField(raw.amount);
  if (amount !== null && amount > 0) entry.amount = amount;
  const reason = clean(raw.reason ?? "", 240);
  if (reason) entry.reason = reason;
  return entry;
};

const normalizeConstructionEntry = (raw) => {
  if (!isRecord(raw)) return null;
  const entry = { type: canonicalLedgerType(raw.type ?? "") };
  const polity = clean(raw.polity ?? "", 120);
  if (polity) entry.polity = polity;
  const tokenType = clean(raw.tokenType ?? raw.siteType ?? "", 80);
  if (tokenType) entry.tokenType = tokenType;
  const region = clean(raw.region ?? "", 160);
  if (region) entry.region = region;
  const tokenId = clean(raw.tokenId ?? raw.siteId ?? "", 160);
  if (tokenId) entry.tokenId = tokenId;
  const product = clean(raw.product ?? "", 80);
  if (product) entry.product = product;
  const label = clean(raw.label ?? "", 120);
  if (label) entry.label = label;
  const id = clean(raw.id ?? "", 160);
  if (id) entry.id = id;
  for (const field of LEDGER_NUMERIC_FIELDS) {
    const value = finiteField(raw[field]);
    if (value !== null) entry[field] = value;
  }
  const reason = clean(raw.reason ?? "", 240);
  if (reason) entry.reason = reason;
  return entry;
};

const normalizeWar = (raw) => {
  if (typeof raw === "string" || typeof raw === "number") {
    const target = clean(raw, 120);
    return target ? { target } : null;
  }
  if (!isRecord(raw)) return null;
  const entry = { target: clean(raw.target ?? raw.country ?? raw.polity ?? "", 120) };
  const reason = clean(raw.reason ?? "", 300);
  if (reason) entry.reason = reason;
  return entry;
};

const normalizeNotes = (value) => {
  const list = typeof value === "string" ? [value] : listOf(value, STRATEGIC_PLAN_LIMITS.notes);
  const notes = [];
  for (const entry of list) {
    const text = clean(entry, STRATEGIC_PLAN_LIMITS.noteChars);
    if (text) notes.push(text);
  }
  return notes;
};

// Bounded, sanitised plan for the player's Actions panel. Accepts either a
// plan object or a full strategic-command answer carrying `.plan`; returns null
// for anything that is not a plan-shaped record. Never throws and never
// mutates its input.
export const normalizeStrategicPlan = (value) => {
  if (!isRecord(value)) return null;
  let source = value;
  if (!PLAN_KEYS.some((key) => key in value)) {
    // Not a plan object itself: accept a full strategic-command answer that
    // carries `.plan`; anything else (an advice answer, an empty record) is
    // not a plan.
    if (!isRecord(value.plan)) return null;
    source = value.plan;
  }
  return {
    summary: clean(source.summary, STRATEGIC_PLAN_LIMITS.summaryChars),
    command: clean(source.command, STRATEGIC_PLAN_LIMITS.commandChars),
    troopOrders: listOf(source.troopOrders, STRATEGIC_PLAN_LIMITS.troopOrders).map(normalizeTroopOrder).filter(Boolean),
    raises: listOf(source.raises, STRATEGIC_PLAN_LIMITS.raises).map(normalizeRaise).filter(Boolean),
    construction: listOf(source.construction, STRATEGIC_PLAN_LIMITS.construction).map(normalizeConstructionEntry).filter(Boolean),
    wars: listOf(source.wars, STRATEGIC_PLAN_LIMITS.wars).map(normalizeWar).filter(Boolean),
    notes: normalizeNotes(source.notes),
  };
};

// ---- plan description (pure display lines, no world) -------------------------

// One plain sentence for a troop order; `unitName` / `targetName` are the real
// names when the caller has a world (validate) and fall back to the plan's ids.
const troopOrderLine = (order, unitName = "", targetName = "") => {
  const unit = clean(unitName, 120) || clean(order.unitId, 80) || "formation";
  const target = clean(targetName, 160) || clean(order.targetLabel, 160) || clean(order.targetId, 80) || "";
  switch (order.kind) {
    case "move": {
      const coords = order.toLng !== undefined && order.toLat !== undefined
        ? `${coordText(order.toLng)}, ${coordText(order.toLat)}`
        : "";
      const destination = clean(order.targetLabel, 160) || coords;
      return destination ? `Move ${unit} to ${destination}` : `Move ${unit}`;
    }
    case "attack":
      return `Attack ${target || "target"} with ${unit}`;
    case "capture":
      return `Capture ${target || "target"} with ${unit}`;
    case "hold":
      return `Hold ${unit}`;
    case "withdraw":
      return `Withdraw ${unit}`;
    default:
      return order.kind ? `Order (${order.kind}) for ${unit}` : `Order for ${unit}`;
  }
};

const raiseLine = (entry, { cityName = "", unitName = "" } = {}) => {
  if (entry.kind === "reinforce") {
    return `Reinforce ${clean(unitName, 120) || clean(entry.unitId, 80) || "formation"}`;
  }
  if (entry.kind === "raise") {
    const klass = normalizeManeuverClass(entry.maneuverClass ?? "infantry") || fold(entry.maneuverClass) || "infantry";
    const echelon = normalizeEchelon(entry.echelon ?? "battalion") || fold(entry.echelon) || "battalion";
    const city = clean(cityName, 120) || clean(entry.cityId, 80) || "a key settlement";
    return `Raise ${klass} ${echelon} at ${city}`;
  }
  return entry.kind ? `Unknown raise (${entry.kind})` : "Raise or reinforce a formation";
};

const constructionLine = (entry) => {
  const type = entry.type;
  const polityName = clean(entry.polity, 120);
  const icText = entry.ic !== undefined ? `${formatAmount(entry.ic)} IC/day` : "";
  const capacityText = entry.capacity !== undefined ? `capacity ${formatAmount(entry.capacity)}` : "";
  const detailParts = [capacityText, icText].filter(Boolean).join(", ");
  if (type === "orderConstruction") {
    const tokenType = clean(entry.tokenType, 80) || "site";
    const region = clean(entry.region, 160) || "an unnamed region";
    const label = clean(entry.label, 120);
    const labelPart = label && label !== tokenType ? ` as "${label}"` : "";
    return `Build ${tokenType}${labelPart} in ${region}${detailParts ? ` (${detailParts})` : ""}`;
  }
  if (type === "orderExpansion") {
    return `Expand ${clean(entry.tokenId, 160) || "site"} by ${entry.capacity !== undefined ? `${formatAmount(entry.capacity)} capacity` : "more capacity"}${icText ? ` (${icText})` : ""}`;
  }
  if (type === "orderRetool") {
    const tokenType = clean(entry.tokenType, 80) || "a new type";
    return `Retool ${clean(entry.tokenId, 160) || "site"} to ${tokenType}${detailParts ? ` (${detailParts})` : ""}`;
  }
  if (type === "orderDemolition") {
    return `Demolish ${clean(entry.tokenId, 160) || "site"}`;
  }
  if (type === "setLine") {
    const id = clean(entry.id, 160) || "a new line";
    return `Set production line ${id} to ${clean(entry.product, 80) || "a product"}${icText ? ` at ${icText}` : ""}`;
  }
  if (type === "setPolicy") {
    const parts = [];
    if (entry.taxRate !== undefined) parts.push(`tax rate ${Math.round(Number(entry.taxRate) * 1000) / 10}%`);
    if (entry.spendingPerCapita !== undefined) parts.push(`spending ${formatAmount(entry.spendingPerCapita)} per person`);
    const forPolity = polityName ? ` for ${polityName}` : "";
    return `Set policy${forPolity}${parts.length ? `: ${parts.join(", ")}` : ""}`;
  }
  if (FORBIDDEN_LEDGER_TYPES.includes(type)) {
    return `Construction order ${type} (not allowed in a plan)`;
  }
  return type ? `Construction order ${type}` : "Construction order";
};

// Plain display summary of a plan for the Actions panel preview:
//   { title, lines: [string], warTargets: [string], empty }
// `lines` are ungrouped sentences in plan order: troops, raises, construction,
// war declarations ("Will open war with: X"), then notes ("Note: ...").
// `warTargets` repeats the war targets so the UI can add its own warning; the
// war lines are already in `lines`. Malformed/null plans yield
// { title: "Strategic plan", lines: [], warTargets: [], empty: true }.
export const describeStrategicPlan = (plan) => {
  const normalized = normalizeStrategicPlan(plan);
  if (!normalized) return { title: "Strategic plan", lines: [], warTargets: [], empty: true };
  const lines = [];
  for (const order of normalized.troopOrders) lines.push(troopOrderLine(order));
  for (const entry of normalized.raises) lines.push(raiseLine(entry));
  for (const entry of normalized.construction) lines.push(constructionLine(entry));
  const warTargets = [];
  for (const war of normalized.wars) {
    const target = clean(war.target, 120);
    if (target) warTargets.push(target);
    lines.push(target ? `Will open war with: ${target}` : "Declare war (no target named)");
  }
  for (const note of normalized.notes) lines.push(`Note: ${note}`);
  const empty = normalized.troopOrders.length === 0
    && normalized.raises.length === 0
    && normalized.construction.length === 0
    && normalized.wars.length === 0;
  return {
    title: normalized.summary || normalized.command || "Strategic plan",
    lines,
    warTargets,
    empty,
  };
};

// ---- shared world lookups ----------------------------------------------------

// Resolve a formation reference the model or a plan wrote: an id, or a human
// name matched against the world's formations (case-insensitively). With an
// owner hint (the acting owner), a name shared with another polity's formation
// resolves to the hinted owner's own; a name matching several formations
// without a clear winner is reported as ambiguous rather than guessed.
// Returns { unit, reason: "" | "missing" | "ambiguous" }.
const findUnitRef = (world, reference, ownerHint = "") => {
  const ref = clean(reference, 120);
  if (!ref || !Array.isArray(world?.units)) return { unit: null, reason: "missing" };
  const units = world.units.filter(isRecord);
  const exact = units.find((unit) => clean(unit.id) === ref);
  if (exact) return { unit: exact, reason: "" };
  const folded = fold(ref);
  const byId = units.find((unit) => fold(unit.id) === folded);
  if (byId) return { unit: byId, reason: "" };
  const byName = units.filter((unit) => fold(unit.name) === folded);
  if (byName.length === 1) return { unit: byName[0], reason: "" };
  if (byName.length > 1) {
    if (clean(ownerHint)) {
      const owned = byName.filter((unit) => samePolity(unitOwnerOf(unit), ownerHint));
      if (owned.length === 1) return { unit: owned[0], reason: "" };
    }
    return { unit: null, reason: "ambiguous" };
  }
  return { unit: null, reason: "missing" };
};

// Resolve a capture target reference: a key settlement / capturable site id,
// or a site name matched case-insensitively. Returns
// { site, reason: "" | "missing" | "ambiguous" }.
const findSiteRef = (world, reference) => {
  const ref = clean(reference, 120);
  if (!ref) return { site: null, reason: "missing" };
  const direct = findCapturableSite(world, ref);
  if (direct) return { site: direct, reason: "" };
  const folded = fold(ref);
  const byName = capturableSites(world).filter((site) => fold(site.name) === folded);
  if (byName.length === 1) return { site: byName[0], reason: "" };
  if (byName.length > 1) return { site: null, reason: "ambiguous" };
  return { site: null, reason: "missing" };
};

const pendingOrderOf = (world, unitId) => {
  const id = clean(unitId, 80);
  if (!id || !Array.isArray(world?.pendingUnitOrders)) return null;
  return world.pendingUnitOrders.find((order) => isRecord(order) && clean(order.unitId) === id) ?? null;
};

// An order with no origin (old saves and the unit card's own orders) or origin
// "player" is the player's manual order; the AI origins are what plans, model
// requests and the staff stamp. An unknown origin counts as manual, exactly as
// gameState.normalizePendingUnitOrders treats it.
const isManualOrder = (order) => !isRecord(order) || !AI_ORDER_ORIGINS.includes(fold(order.origin));

const unitNameOf = (unit, fallback = "") => clean(unit?.name, 120) || clean(unit?.id, 80) || clean(fallback, 80);

const unitOwnerOf = (unit) => clean(unit?.ownerCode, 120) || clean(unit?.owner, 120);

// Land manoeuvre formations — the only ones the map-order layer lets a plan or
// a model order around. Naval and air formations belong to their own systems;
// artillery and garrisons are support arms that hold their station (a plan
// cannot Move/Hold/Withdraw them either).
const LAND_MANOEUVRE_CLASSES = Object.freeze(["infantry", "irregular", "armour", "mechanized"]);
const isLandManoeuvre = (unit) => {
  if (!isRecord(unit)) return false;
  const type = fold(unit.type);
  if (type === "naval" || type === "air" || type === "garrison") return false;
  return LAND_MANOEUVRE_CLASSES.includes(maneuverClassOf(unit));
};

const findKeySettlement = (world, reference) => {
  const target = clean(reference, 120);
  if (!target) return null;
  const keys = keySettlementList(world);
  return keys.find((key) => clean(key.id) === target)
    || keys.find((key) => fold(key.id) === fold(target))
    || keys.find((key) => fold(key.name) === fold(target) || fold(key.city) === fold(target))
    || null;
};

const keyNameOf = (world, reference) => {
  const key = findKeySettlement(world, reference);
  return key ? (clean(key.name, 120) || clean(key.city, 120) || clean(key.id, 80)) : clean(reference, 80);
};

// ---- plan permissions --------------------------------------------------------

const normalizePlanPermissions = (permissions) => {
  const source = isRecord(permissions) ? permissions : {};
  const result = {};
  for (const key of STRATEGIC_PLAN_PERMISSIONS) {
    const explicit = source[key];
    result[key] = explicit === undefined || explicit === null ? DEFAULT_PLAN_PERMISSIONS[key] === true : Boolean(explicit);
  }
  return result;
};

// ---- plan execution core -----------------------------------------------------

// What the construction batch should check MapFacts against. The caller passes
// real MapFacts (region owner, isWater, coastal) when it has them. Without any,
// a conservative fallback derives region ownership from the world's own
// overrides and key settlements; `coastal` is then unknown, so a coastal-only
// type is refused rather than allowed blind.
const deriveMapFacts = (world) => {
  const regions = {};
  let any = false;
  const overrides = isRecord(world.regionOwnershipOverrides) ? world.regionOwnershipOverrides : {};
  const touch = (regionId, owner) => {
    const id = clean(regionId, 160);
    if (!id) return;
    const name = clean(owner, 120);
    if (!regions[id]) {
      regions[id] = { owner: name, isWater: false };
      any = true;
    } else if (!regions[id].owner && name) {
      regions[id].owner = name;
    }
  };
  for (const key of keySettlementList(world)) {
    const regionId = clean(key.regionId, 160);
    if (!regionId) continue;
    const override = overrides[regionId] ?? overrides[Object.keys(overrides).find((id) => fold(id) === fold(regionId)) ?? ""];
    touch(regionId, clean(override, 120) || clean(key.controller, 120) || clean(key.ownerCode, 120));
  }
  for (const [regionId, owner] of Object.entries(overrides)) touch(regionId, owner);
  return any ? { regions } : null;
};

const constructionLabelFor = (entry) => constructionLine(entry);

// Run every plan entry against a working world (the input is never mutated).
// War declarations run first so an attack/capture against the same target sees
// the war already open; then troops, raises and finally construction/industry
// (validated as one ledger batch and appended with origin "ai-command").
const runPlan = (world, plan, options) => {
  const opts = isRecord(options) ? options : {};
  const permissions = normalizePlanPermissions(opts.permissions);
  const replaceManual = opts.replaceManual === true;
  const gameDate = clean(opts.gameDate, 40);
  const round = Math.max(0, Math.trunc(Number(opts.round) || 0));
  const index = buildPolityIndex(world);
  const rawPlayer = clean(opts.player, 120)
    || clean(world.playerCode, 120)
    || clean(world.playerPolity, 120)
    || clean(world.player, 120);
  let player = resolvePolity(index, rawPlayer);
  if (!player && rawPlayer && index.canonical.size === 0) player = rawPlayer;
  const playerReason = !player
    ? (!rawPlayer ? STRATEGIC_COMMAND_MESSAGES.noPlayer : `Unknown country "${rawPlayer}".`)
    : "";

  const entries = [];
  const applied = [];
  const refused = [];
  const counts = {
    troops: plan.troopOrders.length,
    raising: plan.raises.length,
    construction: plan.construction.length,
    war: plan.wars.length,
  };
  let working = world;

  const record = (domain, entryIndex, fields) => {
    const entry = {
      domain,
      index: entryIndex,
      ok: fields.ok === true,
      label: clean(fields.label, 200) || "Order",
    };
    if (fields.detail) entry.detail = clean(fields.detail, 280);
    if (fields.reason) entry.reason = clean(fields.reason, 280);
    entries.push(entry);
    if (entry.ok) applied.push(entry);
    else refused.push(entry);
    return entry;
  };

  // ---- 1. war declarations ------------------------------------------------
  for (let i = 0; i < plan.wars.length; i += 1) {
    const war = plan.wars[i];
    const rawTarget = clean(war.target, 120);
    const target = resolvePolity(index, rawTarget);
    const shown = target || rawTarget;
    const label = shown ? `Declare war on ${shown}` : "Declare war";
    if (!player) {
      record("war", i, { ok: false, label, reason: playerReason });
      continue;
    }
    if (!permissions.war) {
      record("war", i, { ok: false, label, reason: STRATEGIC_COMMAND_MESSAGES.warOff });
      continue;
    }
    if (!rawTarget) {
      record("war", i, { ok: false, label, reason: STRATEGIC_COMMAND_MESSAGES.missingWarTarget });
      continue;
    }
    if (!target) {
      record("war", i, { ok: false, label, reason: `Unknown country "${rawTarget}".` });
      continue;
    }
    if (samePolity(target, player)) {
      record("war", i, { ok: false, label, reason: STRATEGIC_COMMAND_MESSAGES.selfWar });
      continue;
    }
    const existing = warBetween(working, player, target);
    if (existing) {
      record("war", i, {
        ok: true,
        label: `War with ${target} is already active`,
        detail: `Already at war with ${target}; no new war was opened.`,
      });
      continue;
    }
    if (areFriendly(working, player, target)) {
      record("war", i, { ok: false, label, reason: `You cannot declare war on a friendly or allied power (${target}).` });
      continue;
    }
    const opened = openWarAtOrderIssue(working, {
      aggressor: player,
      target,
      cause: "declare",
      date: gameDate,
      round,
    });
    if (!opened?.ok) {
      record("war", i, { ok: false, label, reason: opened?.error || "War could not be opened." });
      continue;
    }
    if (!opened.opened) {
      record("war", i, {
        ok: true,
        label: `War with ${target} is already active`,
        detail: `Already at war with ${target}; no new war was opened.`,
      });
      continue;
    }
    working = opened.world;
    record("war", i, {
      ok: true,
      label,
      detail: `Will open war with: ${target}. The target's defensive allies are called.`,
    });
  }

  // ---- 2. troop orders ----------------------------------------------------
  const TROOP_KINDS = ["move", "attack", "capture", "hold", "withdraw"];
  for (let i = 0; i < plan.troopOrders.length; i += 1) {
    const order = plan.troopOrders[i];
    const unitFound = order.unitId ? findUnitRef(working, order.unitId, player || "") : { unit: null, reason: "missing" };
    const unit = unitFound.unit;
    const unitName = unit ? unitNameOf(unit, order.unitId) : clean(order.unitId, 120);
    let targetName = "";
    let targetUnit = null;
    let captureSite = null;
    let targetReason = "missing";
    if (order.kind === "attack" && order.targetId) {
      const found = findUnitRef(working, order.targetId, "");
      targetUnit = found.unit;
      targetReason = found.reason;
      targetName = targetUnit ? unitNameOf(targetUnit, order.targetId) : (clean(order.targetLabel, 160) || clean(order.targetId, 120));
    } else if (order.kind === "capture" && order.targetId) {
      const found = findSiteRef(working, order.targetId);
      captureSite = found.site;
      targetReason = found.reason;
      targetName = captureSite ? (clean(captureSite.name, 120) || clean(order.targetId, 120)) : (clean(order.targetLabel, 160) || clean(order.targetId, 120));
    }
    const label = troopOrderLine(order, unitName, targetName);

    if (!player) {
      record("troops", i, { ok: false, label, reason: playerReason });
      continue;
    }
    if (!permissions.troops) {
      record("troops", i, { ok: false, label, reason: STRATEGIC_COMMAND_MESSAGES.troopsOff });
      continue;
    }
    if (!order.unitId) {
      record("troops", i, { ok: false, label, reason: STRATEGIC_COMMAND_MESSAGES.missingUnitId });
      continue;
    }
    if (!unit) {
      record("troops", i, {
        ok: false,
        label,
        reason: unitFound.reason === "ambiguous"
          ? `More than one formation is named "${clean(order.unitId, 120)}"; use its id.`
          : STRATEGIC_COMMAND_MESSAGES.unknownUnit,
      });
      continue;
    }
    if (!samePolity(unitOwnerOf(unit), player)) {
      record("troops", i, { ok: false, label, reason: STRATEGIC_COMMAND_MESSAGES.notMine });
      continue;
    }
    if (!isLandManoeuvre(unit)) {
      record("troops", i, { ok: false, label, reason: STRATEGIC_COMMAND_MESSAGES.notLandManoeuvre });
      continue;
    }
    if (!TROOP_KINDS.includes(order.kind)) {
      record("troops", i, {
        ok: false,
        label,
        reason: order.kind
          ? `Unknown order kind "${order.kind}"; use move, attack, capture, hold or withdraw.`
          : "This order has no kind; use move, attack, capture, hold or withdraw.",
      });
      continue;
    }
    // Manual precedence: the player's own pending order stands unless the
    // player explicitly enabled replaceManual for this plan. An AI-origin
    // order on the formation may always be replaced.
    const existing = pendingOrderOf(working, unit.id);
    const manualExisting = existing !== null && isManualOrder(existing);
    if (manualExisting && !replaceManual) {
      record("troops", i, { ok: false, label, reason: STRATEGIC_COMMAND_MESSAGES.manualPrecedence });
      continue;
    }
    if (order.kind === "attack" && targetReason === "ambiguous") {
      record("troops", i, { ok: false, label, reason: `More than one formation is named "${clean(order.targetId, 120)}"; use its id.` });
      continue;
    }
    if (order.kind === "capture" && targetReason === "ambiguous") {
      record("troops", i, { ok: false, label, reason: `More than one settlement or site is named "${clean(order.targetId, 120)}"; use its id.` });
      continue;
    }

    // At peace, an attack/capture opens war. It needs the war permission; the
    // confirmation dialog lists the war targets, and the order is issued as
    // already confirmed. A friendly target is left to the order builder, whose
    // plain "friendly" refusal comes before the war-confirmation check.
    let warTargetOwner = "";
    let confirmed = false;
    if (order.kind === "attack" || order.kind === "capture") {
      if (order.kind === "attack") {
        const rawOwner = targetUnit ? unitOwnerOf(targetUnit) : "";
        warTargetOwner = resolvePolity(index, rawOwner) || rawOwner;
      } else {
        const rawOwner = captureSite ? (clean(captureSite.controller, 120) || clean(captureSite.ownerCode, 120)) : "";
        warTargetOwner = resolvePolity(index, rawOwner) || rawOwner;
      }
      const atPeace = Boolean(warTargetOwner) && !warBetween(working, player, warTargetOwner);
      const friendly = Boolean(warTargetOwner) && areFriendly(working, player, warTargetOwner);
      if (atPeace && !friendly && !permissions.war) {
        record("troops", i, {
          ok: false,
          label,
          reason: `This ${order.kind} would open war with ${warTargetOwner}; war declarations are turned off for this plan.`,
        });
        continue;
      }
      confirmed = true;
    }

    let result;
    if (order.kind === "move") {
      result = applyUnitMoveOrder(working, {
        unitId: unit.id,
        toLng: order.toLng,
        toLat: order.toLat,
        targetLabel: order.targetLabel || "",
        player,
        gameDate,
        round,
        origin: "ai-command",
      });
    } else if (order.kind === "attack") {
      const attackTargetId = targetUnit ? targetUnit.id : (order.targetId || "");
      result = applyUnitAttackOrder(working, {
        unitId: unit.id,
        targetUnitId: attackTargetId,
        targetId: attackTargetId,
        player,
        gameDate,
        round,
        confirmed,
        origin: "ai-command",
      });
    } else if (order.kind === "capture") {
      result = applyUnitCaptureOrder(working, {
        unitId: unit.id,
        targetId: captureSite ? captureSite.targetId : (order.targetId || ""),
        player,
        gameDate,
        round,
        confirmed,
        origin: "ai-command",
      });
    } else if (order.kind === "withdraw") {
      result = applyUnitWithdrawOrder(working, {
        unitId: unit.id,
        player,
        gameDate,
        round,
        origin: "ai-command",
      });
    } else {
      result = applyUnitHoldOrder(working, {
        unitId: unit.id,
        player,
        gameDate,
        round,
      });
    }
    if (!result?.ok) {
      record("troops", i, { ok: false, label, reason: result?.error || STRATEGIC_COMMAND_MESSAGES.orderFailed });
      continue;
    }
    working = result.world;
    const notes = [];
    if (manualExisting) notes.push(STRATEGIC_COMMAND_MESSAGES.replacesManual);
    if (result.warOpened) {
      const openedWith = warTargetOwner || clean(result.warOpened.sideB?.[0], 120);
      if (openedWith) notes.push(`Will open war with: ${openedWith}.`);
    }
    if (order.kind === "move" && Number.isFinite(Number(result.distanceKm))) {
      notes.push(`March distance: ${Math.round(Number(result.distanceKm))} km.`);
    }
    record("troops", i, { ok: true, label, detail: notes.join(" ") });
  }

  // ---- 3. raises and reinforcements --------------------------------------
  for (let i = 0; i < plan.raises.length; i += 1) {
    const entry = plan.raises[i];
    const kind = entry.kind;
    const reinforceFound = kind === "reinforce" && entry.unitId
      ? findUnitRef(working, entry.unitId, player || "")
      : { unit: null, reason: "missing" };
    const reinforceUnit = reinforceFound.unit;
    const reinforceRef = reinforceUnit ? reinforceUnit.id : clean(entry.unitId, 120);
    let label;
    if (kind === "reinforce") {
      const unitName = reinforceUnit ? unitNameOf(reinforceUnit, entry.unitId) : clean(entry.unitId, 120);
      label = raiseLine(entry, { unitName });
    } else if (kind === "raise") {
      label = raiseLine(entry, { cityName: entry.cityId ? keyNameOf(working, entry.cityId) : "" });
    } else {
      label = raiseLine(entry);
    }

    if (!player) {
      record("raising", i, { ok: false, label, reason: playerReason });
      continue;
    }
    if (!permissions.raising) {
      record("raising", i, { ok: false, label, reason: STRATEGIC_COMMAND_MESSAGES.raisingOff });
      continue;
    }
    if (kind !== "raise" && kind !== "reinforce") {
      record("raising", i, {
        ok: false,
        label,
        reason: kind
          ? `Unknown raise kind "${kind}"; use raise or reinforce.`
          : "This raise has no kind; use raise or reinforce.",
      });
      continue;
    }

    if (kind === "reinforce") {
      if (!entry.unitId) {
        record("raising", i, { ok: false, label, reason: STRATEGIC_COMMAND_MESSAGES.missingRaiseUnit });
        continue;
      }
      if (!reinforceUnit && reinforceFound.reason === "ambiguous") {
        record("raising", i, { ok: false, label, reason: `More than one formation is named "${clean(entry.unitId, 120)}"; use its id.` });
        continue;
      }
      const unit = reinforceUnit;
      let costDetail = "";
      if (unit && finiteField(unit.strength) !== null) {
        const strength = Math.max(0, Math.min(100, Number(unit.strength)));
        const wanted = entry.amount !== undefined ? Number(entry.amount) : 100;
        const restored = round2(Math.min(100 - strength, Math.max(0, wanted)));
        if (restored > 0) {
          costDetail = `Costs ${formatAmount(reinforceManpowerCost(unit, restored))} manpower; restores ${formatAmount(restored)} strength.`;
        }
      }
      const options = { unitId: reinforceRef, player, round };
      if (entry.amount !== undefined) options.amount = entry.amount;
      const result = reinforceFormation(working, options);
      if (!result?.ok) {
        record("raising", i, { ok: false, label, detail: costDetail, reason: result?.error || "The formation could not be reinforced." });
        continue;
      }
      working = result.world;
      record("raising", i, {
        ok: true,
        label,
        detail: `Costs ${formatAmount(result.cost)} manpower; restores ${formatAmount(result.restored)} strength.`,
      });
      continue;
    }

    // raise
    const echelonNorm = normalizeEchelon(entry.echelon ?? "battalion");
    const classNorm = normalizeManeuverClass(entry.maneuverClass ?? "infantry");
    let costDetail = "";
    if (echelonNorm && classNorm) {
      const cost = formationManpowerCost(echelonNorm);
      costDetail = `Costs ${formatAmount(cost)} manpower at ${entry.cityId ? keyNameOf(working, entry.cityId) : "a key settlement"}.`;
    }
    const options = { owner: player, player, round };
    if (entry.cityId) options.cityId = entry.cityId;
    if (entry.echelon) options.echelon = entry.echelon;
    if (entry.maneuverClass) options.maneuverClass = entry.maneuverClass;
    if (entry.name) options.name = entry.name;
    const result = raiseFormation(working, options);
    if (!result?.ok) {
      record("raising", i, { ok: false, label, detail: costDetail, reason: result?.error || "The formation could not be raised." });
      continue;
    }
    working = result.world;
    record("raising", i, {
      ok: true,
      label,
      detail: `Costs ${formatAmount(result.cost)} manpower at ${entry.cityId ? keyNameOf(working, entry.cityId) : "a key settlement"}.`,
    });
  }

  // ---- 4. construction / industry ----------------------------------------
  if (plan.construction.length > 0) {
    const definition = isRecord(working.economyDefinition) ? working.economyDefinition : null;
    const economy = isRecord(working.economy) ? working.economy : null;
    const modern = isRecord(economy?.modern) ? economy.modern : null;
    const mapFacts = isRecord(opts.mapFacts) ? opts.mapFacts : deriveMapFacts(working);
    const ledgerPolity = definition ? (definitionPolityName(definition, player) || player) : player;

    const blockedReason = (entry) => {
      if (!player) return playerReason;
      if (!permissions.construction) return STRATEGIC_COMMAND_MESSAGES.constructionOff;
      if (FORBIDDEN_LEDGER_TYPES.includes(entry.type)) return STRATEGIC_COMMAND_MESSAGES.cancelForbidden;
      if (UNSUPPORTED_LEDGER_TYPES.includes(entry.type)) {
        return `AI plans may not use "${entry.type}"; use the Construction/Industry drawer.`;
      }
      if (!definition) return STRATEGIC_COMMAND_MESSAGES.noEconomy;
      if (!economy) return STRATEGIC_COMMAND_MESSAGES.noEconomyState;
      if (!modern) return STRATEGIC_COMMAND_MESSAGES.noModernState;
      if (entry.polity) {
        const requested = resolvePolity(index, entry.polity) || entry.polity;
        if (!samePolity(requested, player)) {
          return `This order is for ${clean(entry.polity, 120)}; a plan may only give orders for ${player}.`;
        }
      }
      return "";
    };

    // Pass 1: refuse the entries that fail a plan-level check and build the
    // ledger commands for the rest, in plan order.
    const candidates = [];
    const refusalByIndex = new Map();
    for (let i = 0; i < plan.construction.length; i += 1) {
      const entry = plan.construction[i];
      const reason = blockedReason(entry);
      if (reason) {
        refusalByIndex.set(i, reason);
        continue;
      }
      const command = { type: entry.type, polity: ledgerPolity };
      for (const field of LEDGER_FIELDS_PLAN) {
        if (entry[field] !== undefined) command[field] = entry[field];
      }
      candidates.push({ index: i, entry, command });
    }

    // Pass 2: one ledger batch — the player's already-queued orders first, then
    // the plan's commands — so the player's manual orders win and conflicts
    // inside the batch (ids, token ids, targets, treasury) are seen exactly as
    // the next tick will see them.
    const acceptedByIndex = new Map();
    if (candidates.length > 0) {
      const pending = Array.isArray(modern?.pendingOrders) ? modern.pendingOrders.filter(isRecord) : [];
      const batch = [...pending, ...candidates.map((candidate) => candidate.command)];
      const validation = validateLedgerCommands(batch, definition, { state: economy, mapFacts });
      const rejectedByIndex = new Map();
      for (const rejection of Array.isArray(validation?.rejected) ? validation.rejected : []) {
        const at = Number(rejection?.index);
        if (Number.isInteger(at) && at >= 0 && !rejectedByIndex.has(at)) rejectedByIndex.set(at, rejection.reason || "The order was refused.");
      }
      const acceptedPrefix = pending.filter((_, at) => at < LEDGER_LIMITS.commands && !rejectedByIndex.has(at)).length;
      let acceptedCursor = acceptedPrefix;
      for (const candidate of candidates) {
        const batchIndex = pending.length + candidate.index;
        if (batchIndex >= LEDGER_LIMITS.commands) {
          refusalByIndex.set(candidate.index, CONSTRUCTION_MESSAGES.queueFull);
          continue;
        }
        if (rejectedByIndex.has(batchIndex)) {
          refusalByIndex.set(candidate.index, rejectedByIndex.get(batchIndex));
          continue;
        }
        const accepted = Array.isArray(validation?.commands) ? validation.commands[acceptedCursor] : undefined;
        acceptedCursor += 1;
        if (!isRecord(accepted)) {
          refusalByIndex.set(candidate.index, CONSTRUCTION_MESSAGES.orderFailed);
          continue;
        }
        acceptedByIndex.set(candidate.index, accepted);
      }
    }

    // Pass 3: append each accepted command to the player's queue, in plan
    // order, marking it as an AI order. A full queue refuses later entries
    // with the Construction drawer's own message.
    for (let i = 0; i < plan.construction.length; i += 1) {
      const entry = plan.construction[i];
      const label = constructionLabelFor(entry);
      if (refusalByIndex.has(i)) {
        record("construction", i, { ok: false, label, reason: refusalByIndex.get(i) });
        continue;
      }
      const accepted = acceptedByIndex.get(i);
      if (!accepted) {
        record("construction", i, { ok: false, label, reason: CONSTRUCTION_MESSAGES.orderFailed });
        continue;
      }
      const write = preparePendingOrderWrite(working, { ...accepted, origin: "ai-command" }, { startDate: gameDate });
      if (!write?.ok) {
        record("construction", i, { ok: false, label, reason: write?.error || CONSTRUCTION_MESSAGES.orderFailed });
        continue;
      }
      working = write.world;
      record("construction", i, { ok: true, label, detail: STRATEGIC_COMMAND_MESSAGES.queuedForLedger });
    }
  }

  return { working, entries, applied, refused, counts };
};

const emptyCounts = () => ({ troops: 0, raising: 0, construction: 0, war: 0 });

// Preview a plan for the acting player without changing anything: one entry
// per plan action with its plain label (real formation / settlement / target
// names where the world knows them), an optional detail (manpower cost,
// "Will open war with: ..."), and a refusal reason. Entry order is execution
// order (war, troops, raising, construction).
//
// `ok`: every entry is applicable and the plan is not empty.
// `ready`: at least one entry is applicable (equivalently, applyStrategicPlan
//          would return ok true).
export const validateStrategicPlan = (world, plan, options = {}) => {
  const normalized = normalizeStrategicPlan(plan);
  if (!isRecord(world) || !normalized) {
    return { ok: false, ready: false, entries: [], counts: emptyCounts() };
  }
  const run = runPlan(world, normalized, options);
  return {
    ok: run.entries.length > 0 && run.refused.length === 0,
    ready: run.applied.length > 0,
    entries: run.entries,
    counts: run.counts,
  };
};

// Apply a plan for the acting player. Entries are applied in execution order;
// entries that cannot be applied are reported in `refused` with their reasons
// and do not stop the rest. Returns the new world (or the input world
// unchanged when nothing was applied, with ok false and applied empty). The
// input world is never mutated.
export const applyStrategicPlan = (world, plan, options = {}) => {
  const normalized = normalizeStrategicPlan(plan);
  if (!isRecord(world) || !normalized) {
    return { ok: false, world, applied: [], refused: [], entries: [] };
  }
  const run = runPlan(world, normalized, options);
  const changed = run.applied.length > 0;
  return {
    ok: changed,
    world: changed ? run.working : world,
    applied: run.applied,
    refused: run.refused,
    entries: run.entries,
  };
};

// ---- operational order requests (next-skip model/story orders) ---------------

const ownerSetOf = (index, value) => {
  const set = new Set();
  const add = (raw) => {
    if (typeof raw !== "string" && typeof raw !== "number") return;
    const name = clean(raw, 120);
    if (!name) return;
    set.add(fold(name));
    const resolved = resolvePolity(index, name);
    if (resolved) set.add(fold(resolved));
  };
  if (Array.isArray(value)) for (const entry of value) add(entry);
  else if (typeof value === "string" || typeof value === "number") add(value);
  return set;
};

const ownerInSet = (set, index, owner) => {
  const folded = fold(owner);
  if (!folded) return false;
  if (set.has(folded)) return true;
  const resolved = resolvePolity(index, owner);
  return Boolean(resolved) && set.has(fold(resolved));
};

const requestTroopLabel = (kind, unitName, targetName, order) => {
  const unit = clean(unitName, 120) || "formation";
  const target = clean(targetName, 160) || clean(order.targetId ?? order.targetUnitId ?? "", 80) || clean(order.targetLabel, 160) || "";
  if (kind === "move") {
    const coords = finiteField(order.toLng) !== null && finiteField(order.toLat) !== null
      ? `${coordText(order.toLng)}, ${coordText(order.toLat)}`
      : "";
    const destination = clean(order.targetLabel, 160) || coords;
    return destination ? `Move ${unit} to ${destination}` : `Move ${unit}`;
  }
  if (kind === "attack") return `Attack ${target || "target"} with ${unit}`;
  if (kind === "capture") return `Capture ${target || "target"} with ${unit}`;
  if (kind === "hold") return `Hold ${unit}`;
  if (kind === "withdraw") return `Withdraw ${unit}`;
  return kind ? `Order (${kind}) for ${unit}` : `Order for ${unit}`;
};

// Apply the NEXT skip's order requests (the model's decoded operationalOrders
// and the story's land unitOps), scoped by owner:
//   - `allowedOwners`: polities whose formations may be ordered;
//   - `warOwners`: polities that may declare war, and whose attack/capture
//     against a polity at peace may open war (attacks on an existing enemy
//     only need `allowedOwners`);
//   - `raiseOwners`: polities that may raise/reinforce;
//   - `replaceManualOwners`: only the player (when delegation.replaceManual is
//     on) may replace the player's own manual pending order. For AI-owned
//     formations a manual (player-origin) order is always refused; any
//     AI-origin order is replaced.
// Requests: { type: "order", owner?, unitId, kind, targetId?, toLng?, toLat?,
// targetLabel? }, { type: "raise", owner, cityId?, echelon?, maneuverClass?,
// name?, unitId? } (unitId => reinforce), { type: "war", owner, target }.
// Every order is stamped with `origin` ("model" for in-skip requests). War
// declarations run before the other requests (so an explicit WAR line opens
// the war and a following attack/capture needs no second opening); orders and
// raises keep their request order.
// Returns { ok, world, applied: [{ type, owner, unitId?, unitName?, label }],
// refused: [{ type, owner, unitId?, unitName?, label, reason }] }.
// `ok` is true when at least one request was applied; with nothing applied the
// input world is returned unchanged. Never throws on malformed input.
export const applyOperationalOrderRequests = (world, requests, options = {}) => {
  const opts = isRecord(options) ? options : {};
  const list = Array.isArray(requests) ? requests : [];
  const refuseAll = (reason) => {
    const refused = [];
    for (const raw of list) {
      const req = isRecord(raw) ? raw : null;
      refused.push({
        type: req ? (clean(req.type, 24) || "request") : "unknown",
        owner: req ? clean(req.owner, 120) : "",
        label: "Order request",
        reason,
      });
    }
    return { ok: false, world, applied: [], refused };
  };
  if (!isRecord(world)) return refuseAll(STRATEGIC_COMMAND_MESSAGES.worldUnavailable);
  if (list.length === 0) return { ok: false, world, applied: [], refused: [] };

  const origin = AI_ORDER_ORIGINS.includes(fold(opts.origin)) ? fold(opts.origin) : "model";
  const gameDate = clean(opts.gameDate, 40);
  const round = Math.max(0, Math.trunc(Number(opts.round) || 0));
  const index = buildPolityIndex(world);
  const rawPlayer = clean(opts.player, 120)
    || clean(world.playerCode, 120)
    || clean(world.playerPolity, 120)
    || clean(world.player, 120);
  const player = resolvePolity(index, rawPlayer) || rawPlayer;
  const allowedOwners = ownerSetOf(index, opts.allowedOwners);
  const warOwners = ownerSetOf(index, opts.warOwners);
  const raiseOwners = ownerSetOf(index, opts.raiseOwners);
  const replaceManualOwners = ownerSetOf(index, opts.replaceManualOwners);
  const playerMayReplaceManual = Boolean(player) && ownerInSet(replaceManualOwners, index, player);

  const applied = [];
  const refused = [];
  let working = world;

  // War declarations first, then the rest in request order: an explicit WAR
  // line beside an attack/capture opens the war once with cause "declare".
  const isWarRequest = (raw) => isRecord(raw) && fold(raw.type ?? "") === "war";
  const orderedRequests = [...list.filter(isWarRequest), ...list.filter((raw) => !isWarRequest(raw))];

  const refuse = (fields) => {
    const item = {
      type: clean(fields.type, 24) || "request",
      owner: clean(fields.owner, 120),
      label: clean(fields.label, 200) || "Order request",
      reason: clean(fields.reason, 280) || STRATEGIC_COMMAND_MESSAGES.orderFailed,
    };
    if (fields.unitId) item.unitId = clean(fields.unitId, 80);
    if (fields.unitName) item.unitName = clean(fields.unitName, 120);
    refused.push(item);
    return item;
  };
  const accept = (fields) => {
    const item = {
      type: clean(fields.type, 24) || "request",
      owner: clean(fields.owner, 120),
      label: clean(fields.label, 200) || "Order",
    };
    if (fields.unitId) item.unitId = clean(fields.unitId, 80);
    if (fields.unitName) item.unitName = clean(fields.unitName, 120);
    applied.push(item);
    return item;
  };

  for (const raw of orderedRequests) {
    if (!isRecord(raw)) {
      refuse({ type: "unknown", owner: "", label: "Order request", reason: STRATEGIC_COMMAND_MESSAGES.requestNotObject });
      continue;
    }
    const type = fold(raw.type ?? "");
    const ownerInput = clean(raw.owner, 120);

    // ---- order -----------------------------------------------------------
    if (type === "order") {
      const unitRef = clean(raw.unitId ?? raw.unit ?? "", 120);
      const kind = fold(raw.kind ?? "").slice(0, 24);
      const requestedOwner = resolvePolity(index, ownerInput) || ownerInput;
      const unitFound = unitRef ? findUnitRef(working, unitRef, requestedOwner || "") : { unit: null, reason: "missing" };
      const unit = unitFound.unit;
      const unitId = unit ? clean(unit.id, 80) : unitRef;
      const unitOwnerRaw = unit ? unitOwnerOf(unit) : "";
      const unitOwner = resolvePolity(index, unitOwnerRaw) || unitOwnerRaw;
      const unitName = unit ? unitNameOf(unit, unitRef) : unitRef;
      let targetName = "";
      let targetOwner = "";
      let targetUnit = null;
      let captureSite = null;
      let targetReason = "missing";
      if (kind === "attack" && (raw.targetId || raw.targetUnitId)) {
        const targetRef = clean(raw.targetId ?? raw.targetUnitId ?? "", 120);
        const found = findUnitRef(working, targetRef, "");
        targetUnit = found.unit;
        targetReason = found.reason;
        targetName = targetUnit ? unitNameOf(targetUnit, targetRef) : (clean(raw.targetLabel, 160) || targetRef);
        const rawOwner = targetUnit ? unitOwnerOf(targetUnit) : "";
        targetOwner = resolvePolity(index, rawOwner) || rawOwner;
      } else if (kind === "capture" && raw.targetId) {
        const targetRef = clean(raw.targetId, 120);
        const found = findSiteRef(working, targetRef);
        captureSite = found.site;
        targetReason = found.reason;
        targetName = captureSite ? (clean(captureSite.name, 120) || targetRef) : (clean(raw.targetLabel, 160) || targetRef);
        const rawOwner = captureSite ? (clean(captureSite.controller, 120) || clean(captureSite.ownerCode, 120)) : "";
        targetOwner = resolvePolity(index, rawOwner) || rawOwner;
      }
      const label = requestTroopLabel(kind, unitName, targetName, raw);
      const base = { type: "order", owner: unitOwner || requestedOwner, unitId, unitName, label };

      if (!unitRef) {
        refuse({ ...base, label: label || "Order", reason: STRATEGIC_COMMAND_MESSAGES.missingUnitId });
        continue;
      }
      if (!unit) {
        refuse({
          ...base,
          label: label || `Order for ${unitName}`,
          reason: unitFound.reason === "ambiguous"
            ? `More than one formation is named "${unitRef}"; use its id.`
            : STRATEGIC_COMMAND_MESSAGES.unknownUnit,
        });
        continue;
      }
      if (ownerInput && requestedOwner && !samePolity(requestedOwner, unitOwner)) {
        refuse({ ...base, reason: `That formation belongs to ${unitOwner}, not ${requestedOwner}.` });
        continue;
      }
      if (!ownerInSet(allowedOwners, index, unitOwner)) {
        refuse({ ...base, reason: `Ordering ${unitOwner}'s formations is not allowed in this request.` });
        continue;
      }
      if (!isLandManoeuvre(unit)) {
        refuse({ ...base, reason: STRATEGIC_COMMAND_MESSAGES.notLandManoeuvre });
        continue;
      }
      if (!["move", "attack", "capture", "hold", "withdraw"].includes(kind)) {
        refuse({
          ...base,
          reason: kind
            ? `Unknown order kind "${kind}"; use move, attack, capture, hold or withdraw.`
            : "This order has no kind; use move, attack, capture, hold or withdraw.",
        });
        continue;
      }
      // Manual precedence. A manual pending order (origin "player" or none) is
      // refused unless this is the player's own formation and replaceManual
      // was delegated for the player. An AI-origin order is always replaced.
      const existing = pendingOrderOf(working, unit.id);
      if (existing !== null && isManualOrder(existing)) {
        if (!(playerMayReplaceManual && samePolity(unitOwner, player))) {
          refuse({ ...base, reason: STRATEGIC_COMMAND_MESSAGES.manualPrecedenceRequest });
          continue;
        }
      }
      if (kind === "attack" && targetReason === "ambiguous") {
        refuse({ ...base, reason: `More than one formation is named "${clean(raw.targetId ?? raw.targetUnitId ?? "", 120)}"; use its id.` });
        continue;
      }
      if (kind === "capture" && targetReason === "ambiguous") {
        refuse({ ...base, reason: `More than one settlement or site is named "${clean(raw.targetId ?? "", 120)}"; use its id.` });
        continue;
      }
      // Attack/capture that would open war needs the owner in warOwners. A
      // friendly target is left to the builder's plain "friendly" refusal.
      if (kind === "attack" || kind === "capture") {
        const atPeace = Boolean(targetOwner) && !warBetween(working, unitOwner, targetOwner);
        const friendly = Boolean(targetOwner) && areFriendly(working, unitOwner, targetOwner);
        if (atPeace && !friendly && !ownerInSet(warOwners, index, unitOwner)) {
          refuse({
            ...base,
            reason: `This ${kind} would open war with ${targetOwner}, and ${unitOwner} may not declare war in this request.`,
          });
          continue;
        }
      }

      let result;
      if (kind === "move") {
        result = applyUnitMoveOrder(working, {
          unitId: unit.id,
          toLng: raw.toLng,
          toLat: raw.toLat,
          targetLabel: clean(raw.targetLabel, 160),
          player: unitOwner,
          gameDate,
          round,
          origin,
        });
      } else if (kind === "attack") {
        const targetId = targetUnit ? targetUnit.id : clean(raw.targetId ?? raw.targetUnitId ?? "", 120);
        result = applyUnitAttackOrder(working, {
          unitId: unit.id,
          targetUnitId: targetId,
          targetId,
          player: unitOwner,
          gameDate,
          round,
          confirmed: true,
          origin,
        });
      } else if (kind === "capture") {
        result = applyUnitCaptureOrder(working, {
          unitId: unit.id,
          targetId: captureSite ? captureSite.targetId : clean(raw.targetId ?? "", 120),
          player: unitOwner,
          gameDate,
          round,
          confirmed: true,
          origin,
        });
      } else if (kind === "withdraw") {
        result = applyUnitWithdrawOrder(working, {
          unitId: unit.id,
          player: unitOwner,
          gameDate,
          round,
          origin,
        });
      } else {
        result = applyUnitHoldOrder(working, {
          unitId: unit.id,
          player: unitOwner,
          gameDate,
          round,
        });
      }
      if (!result?.ok) {
        refuse({ ...base, reason: result?.error || STRATEGIC_COMMAND_MESSAGES.orderFailed });
        continue;
      }
      working = result.world;
      accept(base);
      continue;
    }

    // ---- raise / reinforce -------------------------------------------------
    if (type === "raise") {
      if (!ownerInput) {
        refuse({ type: "raise", owner: "", label: "Raise formation", reason: STRATEGIC_COMMAND_MESSAGES.missingRaiseOwner });
        continue;
      }
      const resolvedOwner = resolvePolity(index, ownerInput);
      if (!resolvedOwner && index.canonical.size > 0) {
        refuse({ type: "raise", owner: ownerInput, label: "Raise formation", reason: `Unknown country "${ownerInput}".` });
        continue;
      }
      const owner = resolvedOwner || ownerInput;
      const unitRef = clean(raw.unitId ?? raw.unit ?? "", 120);
      const cityRef = clean(raw.cityId ?? raw.city ?? "", 120);
      const klass = normalizeManeuverClass(raw.maneuverClass ?? raw.class ?? "infantry") || fold(raw.maneuverClass ?? raw.class) || "infantry";
      const echelon = normalizeEchelon(raw.echelon ?? "battalion") || fold(raw.echelon) || "battalion";
      const reinforceFound = unitRef ? findUnitRef(working, unitRef, owner) : { unit: null, reason: "missing" };
      const targetUnit = reinforceFound.unit;
      const unitId = targetUnit ? clean(targetUnit.id, 80) : unitRef;
      const label = unitRef
        ? `Reinforce ${targetUnit ? unitNameOf(targetUnit, unitRef) : unitRef}`
        : `Raise ${klass} ${echelon} at ${cityRef ? keyNameOf(working, cityRef) : "a key settlement"}`;
      if (!ownerInSet(raiseOwners, index, owner)) {
        refuse({ type: "raise", owner, unitId, label, reason: `Raising formations for ${owner} is not allowed in this request.` });
        continue;
      }
      if (unitRef && !targetUnit && reinforceFound.reason === "ambiguous") {
        refuse({ type: "raise", owner, unitId, label, reason: `More than one formation is named "${unitRef}"; use its id.` });
        continue;
      }
      let result;
      if (unitRef) {
        const options = { unitId, player: owner, round };
        const amount = finiteField(raw.amount);
        if (amount !== null && amount > 0) options.amount = amount;
        result = reinforceFormation(working, options);
      } else {
        const options = { owner, player: owner, round };
        if (cityRef) options.cityId = cityRef;
        if (clean(raw.echelon, 24)) options.echelon = clean(raw.echelon, 24);
        if (clean(raw.maneuverClass ?? raw.class, 24)) options.maneuverClass = clean(raw.maneuverClass ?? raw.class, 24);
        if (clean(raw.name, 120)) options.name = clean(raw.name, 120);
        result = raiseFormation(working, options);
      }
      if (!result?.ok) {
        refuse({ type: "raise", owner, unitId, label, reason: result?.error || "The formation could not be raised." });
        continue;
      }
      working = result.world;
      accept({ type: "raise", owner, unitId: result.unit?.id, unitName: unitNameOf(result.unit, ""), label });
      continue;
    }

    // ---- war ---------------------------------------------------------------
    if (type === "war") {
      const targetInput = clean(raw.target, 120);
      const target = resolvePolity(index, targetInput);
      const shownTarget = target || targetInput;
      const label = shownTarget ? `Declare war on ${shownTarget}` : "Declare war";
      if (!ownerInput) {
        refuse({ type: "war", owner: "", label, reason: STRATEGIC_COMMAND_MESSAGES.missingWarOwner });
        continue;
      }
      const resolvedOwner = resolvePolity(index, ownerInput);
      if (!resolvedOwner && index.canonical.size > 0) {
        refuse({ type: "war", owner: ownerInput, label, reason: `Unknown country "${ownerInput}".` });
        continue;
      }
      const owner = resolvedOwner || ownerInput;
      if (!ownerInSet(warOwners, index, owner)) {
        refuse({ type: "war", owner, label, reason: `War declarations for ${owner} are not allowed in this request.` });
        continue;
      }
      if (!targetInput) {
        refuse({ type: "war", owner, label, reason: STRATEGIC_COMMAND_MESSAGES.missingWarTarget });
        continue;
      }
      if (!target) {
        refuse({ type: "war", owner, label, reason: `Unknown country "${targetInput}".` });
        continue;
      }
      if (samePolity(target, owner)) {
        refuse({ type: "war", owner, label, reason: STRATEGIC_COMMAND_MESSAGES.selfWar });
        continue;
      }
      if (warBetween(working, owner, target)) {
        refuse({ type: "war", owner, label, reason: `Already at war with ${target}; no new war was opened.` });
        continue;
      }
      if (areFriendly(working, owner, target)) {
        refuse({ type: "war", owner, label, reason: `You cannot declare war on a friendly or allied power (${target}).` });
        continue;
      }
      const opened = openWarAtOrderIssue(working, {
        aggressor: owner,
        target,
        cause: "declare",
        date: gameDate,
        round,
      });
      if (!opened?.ok) {
        refuse({ type: "war", owner, label, reason: opened?.error || "War could not be opened." });
        continue;
      }
      if (!opened.opened) {
        refuse({ type: "war", owner, label, reason: `Already at war with ${target}; no new war was opened.` });
        continue;
      }
      working = opened.world;
      accept({ type: "war", owner, label });
      continue;
    }

    refuse({
      type: clean(raw.type, 24) || "unknown",
      owner: ownerInput,
      label: "Order request",
      reason: clean(raw.type, 24)
        ? `Unknown request type "${clean(raw.type, 24)}".`
        : "This request has no type.",
    });
  }

  const changed = applied.length > 0;
  return { ok: changed, world: changed ? working : world, applied, refused };
};

// ---- receipt text ------------------------------------------------------------

// One compact, bounded text summary of a validate/apply result for a receipt,
// log line or prompt block: counts plus the applied and refused labels and
// reasons. Accepts the result of validateStrategicPlan, applyStrategicPlan or
// applyOperationalOrderRequests (anything with entries / applied / refused);
// returns "" for malformed input.
export const planOutcomeForPrompt = (result) => {
  if (!isRecord(result)) return "";
  const applied = Array.isArray(result.applied) ? result.applied : [];
  const refused = Array.isArray(result.refused) ? result.refused : [];
  const entries = Array.isArray(result.entries) ? result.entries : [];
  let appliedList = applied;
  let refusedList = refused;
  if (appliedList.length === 0 && refusedList.length === 0 && entries.length > 0) {
    appliedList = entries.filter((entry) => isRecord(entry) && entry.ok === true);
    refusedList = entries.filter((entry) => isRecord(entry) && entry.ok === false);
  }
  const accepted = appliedList.filter(isRecord).map((entry) => clean(entry.label, 200)).filter(Boolean);
  const declined = refusedList.filter(isRecord).map((entry) => {
    const label = clean(entry.label, 160) || "Order";
    const reason = clean(entry.reason, 200);
    return reason ? `${label} (${reason})` : label;
  });
  if (accepted.length === 0 && declined.length === 0) return "No strategic actions were in the plan.";
  const parts = [`${accepted.length} applied, ${declined.length} refused.`];
  if (accepted.length > 0) parts.push(`Applied: ${accepted.join("; ")}.`);
  if (declined.length > 0) parts.push(`Refused: ${declined.join("; ")}.`);
  return clean(parts.join(" "), 1400);
};
