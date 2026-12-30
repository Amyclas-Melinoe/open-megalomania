/*! Open Megalomania — fork: Stage 4 Actions-panel Strategic Command state block and fallback reply, 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// The user message the `strategicCommand` task receives: the player's real
// state (economy ledger, sites, production lines, pending orders, supply and
// manpower, land formations with their real ids, wars, relations, allies,
// control, standing goal, directive and delegation) plus the rules that keep
// the model honest: advice is not a plan, a plan is only a proposal the player
// confirms, ids are real, construction only when asked and affordable, wars are
// listed as war entries.
//
// Static system prompt: defaultPrompts.json `tasks.strategicCommand` (no
// placeholders). This block is the whole user message: it carries the state,
// the rules and the player's message. Pure and bounded; imports only pure
// engine/runtime helpers (no React, no DOM, no store), never throws.

import { formatLedgerNumber, projectLedger } from "../../engine/economy/summary.js";
import { describePendingOrder } from "../GameUI/constructionModel.js";
import { playerCommandOf } from "../../runtime/playerCommand.js";
import { playerGoalOf } from "../../runtime/playerGoal.js";
import { readinessOf } from "../../runtime/supply.js";
import { maneuverClassOf } from "../../runtime/unitEchelons.js";
import { defendersOf } from "../../runtime/alliances.js";
import { evaluateWarDeclaration } from "../../runtime/coalitionPolicy.js";
import { buildOperationalReport } from "./operationalPrompt.js";

export const STRATEGIC_COMMAND_HEADING = "[Strategic Command — state]";
export const STRATEGIC_COMMAND_MAX_CHARS = 8400;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const asList = (value) => (Array.isArray(value) ? value : []);

const shortText = (value, limit = 160) => {
  const text = clean(value);
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
};

const fmt = (value, decimals = 2) => {
  try {
    return formatLedgerNumber(Number(value) || 0, decimals);
  } catch {
    return String(Math.round((Number(value) || 0) * 100) / 100);
  }
};

const onOff = (value) => (value ? "on" : "off");

const ORIGIN_LABEL = (origin) => {
  const value = fold(origin);
  return !value || value === "player" ? "manual" : "AI order";
};

const MANOEUVRE_CLASSES = new Set(["infantry", "irregular", "armour", "mechanized"]);
const LAND_CLASSES = new Set([...MANOEUVRE_CLASSES, "artillery", "garrison"]);

const landClassOf = (unit) => {
  if (!isRecord(unit)) return "";
  const klass = maneuverClassOf(unit);
  if (klass && LAND_CLASSES.has(klass)) return klass;
  // A formation with no known manoeuvre class but a land type still counts.
  const type = fold(unit.type);
  if (type && !["naval", "air", "navy", "fleet"].includes(type)) return type;
  return "";
};

const pendingOrderMap = (world) => {
  const map = new Map();
  for (const order of asList(world?.pendingUnitOrders)) {
    if (!isRecord(order)) continue;
    const unitId = clean(order.unitId);
    if (unitId && !map.has(unitId)) map.set(unitId, order);
  }
  return map;
};

const orderTextOf = (order) => {
  if (!isRecord(order)) return "none";
  const kind = clean(order.kind) || "order";
  const label = clean(order.targetLabel) || clean(order.targetId);
  const place = label && kind !== "hold" && kind !== "withdraw" ? ` ${label}` : "";
  return `${kind}${place} (${ORIGIN_LABEL(order.origin)})`;
};

// Every polity the world knows by name, the way units, keys, economy, wars and
// relations spell it (candidates for "war targets" and relation listings).
const knownPolities = (world) => {
  const names = [];
  const seen = new Set();
  const add = (value) => {
    const name = clean(value);
    const key = fold(name);
    if (!name || !key || seen.has(key)) return;
    seen.add(key);
    names.push(name);
  };
  for (const unit of asList(world?.units)) if (isRecord(unit)) add(unit.ownerCode || unit.owner);
  for (const key of asList(world?.keySettlements)) if (isRecord(key)) add(key.controller || key.ownerCode || key.owner);
  if (isRecord(world?.keySettlements)) {
    for (const rows of Object.values(world.keySettlements)) {
      for (const key of asList(rows)) if (isRecord(key)) add(key.controller || key.ownerCode || key.owner);
    }
  }
  for (const entry of asList(world?.economyDefinition?.polities)) add(isRecord(entry) ? entry.polity : entry);
  for (const policy of asList(world?.economyDefinition?.polities)) add(isRecord(policy) ? policy.polity : policy);
  for (const war of asList(world?.wars)) {
    if (!isRecord(war)) continue;
    for (const side of [war.sideA, war.sideB]) for (const name of asList(side)) add(name);
  }
  for (const relation of asList(world?.relations)) {
    if (!isRecord(relation)) continue;
    add(relation.a);
    add(relation.b);
  }
  for (const agreement of asList(world?.agreements)) {
    if (!isRecord(agreement)) continue;
    for (const name of asList(agreement.parties)) add(name);
  }
  if (isRecord(world?.economy?.polities)) for (const key of Object.keys(world.economy.polities)) add(key);
  add(world?.playerCode);
  add(world?.playerPolity);
  return names;
};

const activeWarRows = (world) => asList(world?.wars).filter((war) => isRecord(war) && ["active", "ceasefire"].includes(fold(war.status || "active")));
const warSides = (war) => [asList(war?.sideA).map(clean).filter(Boolean), asList(war?.sideB).map(clean).filter(Boolean)];

const relationRowsFor = (world, player) => {
  const own = fold(player);
  const rows = [];
  for (const relation of asList(world?.relations)) {
    if (!isRecord(relation)) continue;
    const a = clean(relation.a);
    const b = clean(relation.b);
    if (fold(a) === own && b) rows.push({ other: b, score: Number(relation.score) || 0 });
    else if (fold(b) === own && a) rows.push({ other: a, score: Number(relation.score) || 0 });
  }
  return rows.sort((left, right) => left.score - right.score || left.other.localeCompare(right.other));
};

const economySection = (world, player) => {
  const lines = [];
  let projection = null;
  try {
    projection = projectLedger({
      definition: isRecord(world?.economyDefinition) ? world.economyDefinition : null,
      state: isRecord(world?.economy) ? world.economy : null,
      player,
      focusPolity: player,
    });
  } catch {
    projection = null;
  }
  if (!projection || projection.installed !== true) {
    const reason = projection?.error ? ` (${shortText(projection.error, 120)})` : "";
    lines.push("Economy: no buildable economy ledger in this scenario — construction and industry plan entries cannot be used; do not invent any.");
    return { lines, projection: null, row: null };
  }
  const own = fold(player);
  const row = asList(projection.polities).find((entry) => fold(entry.polity) === own) || null;
  const unitObject = projection.unit;
  const unit = clean(unitObject?.symbol) || clean(unitObject?.label) || (typeof unitObject === "string" ? clean(unitObject) : "") || "credits";
  if (!row) {
    lines.push(`Economy: the ledger is installed but has no entry for ${player || "the player"}; construction and industry plan entries cannot be used.`);
    return { lines, projection, row: null };
  }
  lines.push(
    `Treasury: ${fmt(row.treasury)} ${unit}, debt ${fmt(row.debt)} ${unit}, population ${fmt(row.population, 0)}${projection.pending ? " (no ledger tick has run yet; starting position)" : ""}.`,
  );
  const materials = asList(row.resources).filter((resource) => resource.storable !== false).slice(0, 8).map((resource) => {
    const shortage = resource.shortage ? `, SHORT ${fmt(resource.unmet)}` : "";
    return `${resource.label} ${fmt(resource.stock)} ${resource.unit || ""}${shortage}`.replace(/\s+/g, " ").trim();
  });
  lines.push(`Materials (stock): ${materials.length ? materials.join("; ") : "none tracked"}.`);

  const modern = isRecord(row.modern) ? row.modern : null;
  if (!modern) {
    lines.push("Industry: this ledger has no modern factory/production state — construction and industry plan entries cannot be used.");
  } else {
    const factory = isRecord(modern.factory) ? modern.factory : {};
    lines.push(
      `Industry: GDP ${fmt(modern.gdpMonthly)} ${unit}/mo, tax ${fmt(modern.taxRevenue)}, payroll ${fmt(modern.payroll)}; factory IC capacity ${fmt(factory.capacityIC)}/day, used ${fmt(factory.usedIC)}, production ${fmt(factory.productionAllocatedIC)}, construction ${fmt(factory.constructionAllocatedIC)}, spare ${fmt(factory.spareIC)} IC/day; office workers ${fmt(modern.officeWorkers, 0)}, unemployed ${fmt(modern.unemployed, 0)}.`,
    );
    const linesRows = asList(modern.lines).map((line) => {
      const label = clean(line.productLabel) || clean(line.product) || "line";
      const status = clean(line.status) || "active";
      return `${clean(line.id) ? `[${clean(line.id)}] ` : ""}${label} — ${status}, IC ${fmt(line.icAllocated)}/day, eff ${fmt((Number(line.efficiency) || 0) * 100, 0)}%`;
    });
    lines.push(`Production lines (${linesRows.length}): ${linesRows.length ? linesRows.join("; ") : "none"}.`);
    const projects = asList(modern.constructions).map((project) => {
      const kind = clean(project.kind) || "build";
      const label = clean(project.label) || clean(project.tokenTypeLabel) || clean(project.tokenType) || clean(project.id);
      const progress = Number(project.targetICDays) > 0
        ? `${fmt(project.progressICDays)}/${fmt(project.targetICDays)} IC-days`
        : `${fmt(project.progressICDays)} IC-days`;
      return `${kind} ${label} [${clean(project.id)}] — ${clean(project.status) || "active"}${project.occupied ? " (occupied, paused)" : ""}, IC ${fmt(project.icAllocated)}/day, ${progress}${clean(project.region) ? `, region ${clean(project.region)}` : ""}`;
    });
    lines.push(`Active constructions (${projects.length}): ${projects.length ? projects.join("; ") : "none"}.`);

    // Pending orders: described with constructionModel's own plain-words helper
    // so the model sees exactly what the Construction/Industry drawer queued.
    const typeLabels = {};
    const tokenNames = {};
    const regionNames = {};
    for (const type of asList(projection.definition?.tokens?.types)) if (isRecord(type)) typeLabels[type.id] = type.label;
    for (const token of asList(row.tokens)) if (isRecord(token)) tokenNames[token.id] = token.label;
    for (const region of asList(row.regions)) if (isRecord(region)) regionNames[region.id] = region.label;
    const pendingRows = asList(modern.pendingOrders).map((order) => {
      let text = "";
      const type = clean(order.type);
      if (type === "setLine") {
        text = `Set production line ${clean(order.id) || "new"} to ${clean(order.product) || "a product"}${order.ic !== undefined ? ` at ${fmt(order.ic)} IC/day` : ""}`;
      } else if (type === "setPolicy") {
        const bits = [];
        if (order.taxRate !== undefined) bits.push(`tax rate ${fmt(Number(order.taxRate) * 100, 1)}%`);
        if (order.spendingPerCapita !== undefined) bits.push(`spending ${fmt(order.spendingPerCapita)} per person`);
        text = `Set policy${bits.length ? `: ${bits.join(", ")}` : ""}`;
      } else {
        try {
          text = describePendingOrder(order, { regionNames, typeLabels, tokenNames });
        } catch {
          text = "";
        }
      }
      if (!text) text = `${clean(order.type) || "order"} ${clean(order.id) || ""}`.trim();
      return `#${Number(order.index) || 0} ${text}${fold(order.origin) === "ai-command" ? " (AI order)" : ""}`;
    });
    lines.push(`Pending orders queued for the next tick (${pendingRows.length}): ${pendingRows.length ? pendingRows.join("; ") : "none"}.`);
    const stockpile = asList(modern.stockpile).slice(0, 8).map((item) => `${clean(item.label) || clean(item.id)} ×${fmt(item.count, 0)}`);
    lines.push(`Equipment stockpile: ${stockpile.length ? stockpile.join(", ") : "none"}.`);
  }
  return { lines, projection, row };
};

const constructionOptionsLines = (world, projection, row, player) => {
  const types = asList(projection?.definition?.tokens?.types);
  if (!types.length) return [];
  const options = types.slice(0, 10).map((type) => {
    const definitionType = asList(world?.economyDefinition?.tokens?.types).find((entry) => entry?.id === type.id) || {};
    const inputs = asList(definitionType?.construction?.inputs)
      .map((input) => `${clean(input.resource)} ${fmt(Number(input.perCapacity) || 0, 0)}/cap`);
    const icDays = Number(definitionType?.construction?.icDaysPerCapacity) || 0;
    const bits = [icDays > 0 ? `${fmt(icDays, 0)} IC-days/cap` : "", inputs.length ? inputs.join(", ") : ""].filter(Boolean);
    return `${type.id} (${clean(type.label) || type.id}; ${clean(type.role) || "site"}${bits.length ? `; ${bits.join("; ")}` : ""})`;
  });
  return [`Buildable site types (tokenType id — label; role; IC-days per capacity; materials per capacity): ${options.join(" | ")}.`];
};

const ownedRegionsOf = (world, player, report) => {
  const own = fold(player);
  const regions = [];
  const seen = new Set();
  const add = (id) => {
    const value = clean(id);
    if (!value || seen.has(value)) return;
    seen.add(value);
    regions.push(value);
  };
  for (const [regionId, owner] of Object.entries(isRecord(world?.regionOwnershipOverrides) ? world.regionOwnershipOverrides : {})) {
    if (fold(owner) === own) add(regionId);
  }
  for (const regionId of asList(report?.control?.own?.controlledRegions)) add(regionId);
  return regions;
};

const ownSites = (row) => asList(row?.tokens).map((token) => {
  if (!isRecord(token)) return "";
  const status = clean(token.status) || "active";
  const occupied = token.occupied ? `, occupied by ${clean(token.occupiedBy) || "a foreign power"}` : "";
  return `${clean(token.id)} — ${clean(token.label) || clean(token.id)} (${clean(token.typeLabel) || clean(token.typeId) || "site"}, ${clean(token.region) || "?"}, ${status}${occupied}, cap ${fmt(token.capacity)})`;
}).filter(Boolean);

const formationLines = (world, player, report, limit) => {
  const own = fold(player);
  const orders = pendingOrderMap(world);
  const rows = asList(world?.units).filter((unit) => isRecord(unit) && fold(unit.ownerCode || unit.owner) === own).map((unit) => {
    const klass = landClassOf(unit);
    if (!klass) return "";
    const echelon = clean(unit.echelon) || "formation";
    const strength = Math.round(Number(unit.strength) || 0);
    const readiness = Math.round((readinessOf(unit) || 0) * 10) / 10;
    const supply = clean(unit.supplyState) || (unit.status === "defeated" ? "defeated" : "supplied");
    const lng = Number(unit.lng);
    const lat = Number(unit.lat);
    const where = Number.isFinite(lng) && Number.isFinite(lat) ? `at ${Math.round(lat * 100) / 100},${Math.round(lng * 100) / 100}` : "location unknown";
    const region = clean(unit.regionId) ? `, region ${clean(unit.regionId)}` : "";
    const support = MANOEUVRE_CLASSES.has(klass) ? "" : " [support arm — cannot be given troopOrders]";
    return `${clean(unit.name) || clean(unit.id)} [${clean(unit.id)}] — ${klass} ${echelon}, str ${strength}%, readiness ${readiness}%, supply ${supply}, ${where}${region}; order: ${orderTextOf(orders.get(clean(unit.id)))}${support}`;
  }).filter(Boolean);
  if (!rows.length) return ["Land formations: none of yours are on the map."];
  if (limit <= 0) return [`Land formations (${rows.length}): not listed within the prompt budget; use the ids the map shows.`];
  const shown = rows.slice(0, limit);
  return [`Land formations (${rows.length}) — real ids; only land manoeuvre formations (infantry, irregular, armour, mechanized) can be given troopOrders:\n${shown.map((line) => `  - ${line}`).join("\n")}${rows.length > shown.length ? `\n  (+${rows.length - shown.length} more not listed)` : ""}`];
};

const warSectionLines = (world, player, date, round, limits) => {
  const own = fold(player);
  const lines = [];
  const wars = activeWarRows(world);
  const ownWars = wars.filter((war) => warSides(war).some((side) => side.some((name) => fold(name) === own)));
  if (!ownWars.length) {
    lines.push("Wars: you are not at war with anyone.");
  } else {
    const rows = ownWars.slice(0, 4).map((war) => {
      const sides = warSides(war);
      const mine = sides.findIndex((side) => side.some((name) => fold(name) === own));
      const ours = sides[mine] || [];
      const theirs = sides[1 - mine] || [];
      return `${clean(war.id) || "war"}: ${clean(war.name) || clean(war.title) || "war"} — at war with ${theirs.join(", ") || "unknown"}; your side: ${ours.join(", ") || player}`;
    });
    lines.push(`Wars you are in (${ownWars.length}): ${rows.join("; ")}${ownWars.length > 4 ? `; +${ownWars.length - 4} more` : ""}.`);
  }
  const others = wars.filter((war) => !ownWars.includes(war));
  if (others.length) {
    const rows = others.slice(0, 4).map((war) => {
      const [a, b] = warSides(war);
      return `${a.join(" + ") || "?"} vs ${b.join(" + ") || "?"}`;
    });
    lines.push(`Other wars in progress (${others.length}): ${rows.join("; ")}${others.length > 4 ? `; +${others.length - 4} more` : ""}.`);
  }

  const relations = relationRowsFor(world, player);
  if (!relations.length) {
    lines.push("Relations: none recorded for you — this world has no relation data, so it is a sandbox: nobody may declare formal war here (attacks and captures at peace still open war) and a war entry against anyone would have no policy case.");
  } else {
    const shown = relations.slice(0, limits.relationCount);
    lines.push(`Relations (score -100..100): ${shown.map((row) => `${row.other} ${row.score}`).join(", ")}${relations.length > shown.length ? ` (+${relations.length - shown.length} more; worst shown first)` : ""}.`);
  }

  let allies = [];
  try {
    allies = defendersOf(world, player).map((entry) => clean(entry.ally)).filter(Boolean);
  } catch {
    allies = [];
  }
  lines.push(`Defensive allies bound to come to your aid: ${allies.length ? allies.join(", ") : "none"}.`);

  // War options: real targets only, each with the bridge's own policy reading.
  if (relations.length) {
    const ownSet = new Set(relations.map((row) => fold(row.other)));
    const candidates = relations.map((row) => row.other).filter((name) => ownSet.has(fold(name)) && fold(name) !== own);
    const evaluations = [];
    for (const target of candidates.slice(0, 8)) {
      try {
        evaluations.push(evaluateWarDeclaration(world, { aggressor: player, target, date, round }));
      } catch {
        /* a malformed pair is simply not offered */
      }
    }
    if (evaluations.length && limits.warOptionCount > 0) {
      const shown = evaluations.slice(0, limits.warOptionCount);
      lines.push(
        `War options as the engine's policy reads them (declare = a real case exists; a plan's war entry is still yours to propose, and the player confirms it):\n${shown.map((entry) => `  - ${entry.target}: ${entry.declare ? "declare" : "no"} — ${shortText(entry.reason, 130)}`).join("\n")}`,
      );
    }
  }
  return lines;
};

const controlSectionLines = (report, player) => {
  if (!report) return ["Control and supply: no operational report is available for this world."];
  const lines = [];
  const own = report.control?.own;
  if (own) {
    const held = asList(own.heldKeys);
    lines.push(`Key settlement control: you hold ${own.heldKeyCount ?? held.length} of ${own.totalKeys ?? 0}${held.length ? ` (${held.slice(0, 10).join(", ")}${held.length > 10 ? ` +${held.length - 10} more` : ""})` : ""}; controlled regions ${asList(own.controlledRegions).length ? asList(own.controlledRegions).join(", ") : "none"}; contested regions ${asList(own.contestedRegions).length ? asList(own.contestedRegions).join(", ") : "none"}.`);
  }
  const capturedKeys = asList(report.control?.capturedKeys);
  if (capturedKeys.length) {
    const rows = capturedKeys.slice(0, 8).map((key) => `${clean(key.name) || clean(key.id)} held by ${clean(key.controller)} (sovereign ${clean(key.sovereign)})`);
    lines.push(`Captured key settlements (${capturedKeys.length}): ${rows.join("; ")}${capturedKeys.length > 8 ? `; +${capturedKeys.length - 8} more` : ""}.`);
  }
  const captures = asList(report.captures);
  const captureOrders = asList(report.captureOrders);
  const ownCaptures = captures.filter((row) => row.own);
  const ownOrders = captureOrders.filter((row) => row.own);
  const captureBits = [];
  for (const row of ownCaptures.slice(0, 4)) captureBits.push(`capturing ${row.siteName || row.targetId} (${fmt(row.progressHours, 1)}/${row.requiredHours} h${row.paused ? `, paused: ${row.paused}` : ""})`);
  for (const row of ownOrders.slice(0, 4)) captureBits.push(`capture order on the way to ${row.siteName || row.targetLabel || row.targetId}`);
  for (const row of captures.filter((entry) => !entry.own).slice(0, 4)) captureBits.push(`${row.captor} capturing ${row.siteName || row.targetId} (${fmt(row.progressHours, 1)}/${row.requiredHours} h)`);
  lines.push(`Capture status: ${captureBits.length ? captureBits.join("; ") : "no active captures"}.`);
  const supply = report.supply;
  if (supply) {
    lines.push(`Supply: stock ${fmt(supply.stock, 1)}/${fmt(supply.cap, 1)} SP, daily yield ${fmt(supply.dailyYield, 1)}, daily upkeep ${fmt(supply.dailyUpkeep, 1)}, net ${Number(supply.net) >= 0 ? "+" : ""}${fmt(supply.net, 1)} SP/day, shortfall ${fmt(supply.shortfall, 1)}%, manpower pool ${fmt(supply.manpowerPool, 0)}; combat-ineffective formations ${Number(supply.ineffectiveCount) || 0}.`);
  } else {
    lines.push("Supply: not simulated for this world (no key-settlement supply registry); manpower may be unavailable.");
  }
  const engagements = asList(report.engagements);
  lines.push(`Active land engagements: ${engagements.length}.`);
  return lines;
};

// The buildable-economy state, the rules and the player's message. Always
// returns a string; bounded by maxChars; never throws.
export const buildStrategicCommandPromptBlock = ({
  world = {},
  game = {},
  player = "",
  message = "",
  command = null,
  maxChars = STRATEGIC_COMMAND_MAX_CHARS,
} = {}) => {
  const safeWorld = isRecord(world) ? world : {};
  const safeGame = isRecord(game) ? game : {};
  const playerName = clean(player) || clean(safeGame.country) || "the player";
  const playerCommand = isRecord(command) && (typeof command.directive === "string" || isRecord(command.delegation))
    ? { ...playerCommandOf(safeWorld), ...command }
    : playerCommandOf(safeWorld);
  const delegation = playerCommandOf({ playerCommand }).delegation;
  const directive = shortText(playerCommand.directive, 400);
  const date = clean(safeGame.gameDate) || clean(safeWorld.gameDate) || clean(safeWorld.date) || "unknown date";
  const round = Number(safeGame.round ?? safeWorld.round) || 0;
  const request = shortText(message, 900);
  const budget = Math.max(600, Math.min(14000, Math.trunc(Number(maxChars) || STRATEGIC_COMMAND_MAX_CHARS)));

  // Safe state gathers: a malformed piece never costs the whole block.
  let goal = "";
  try {
    goal = playerGoalOf(safeWorld, playerName);
  } catch {
    goal = "";
  }
  let report = null;
  try {
    report = buildOperationalReport(safeWorld, { player: playerName });
  } catch {
    report = null;
  }
  let economy = { lines: ["Economy: state could not be read."], projection: null, row: null };
  try {
    economy = economySection(safeWorld, playerName);
  } catch {
    economy = { lines: ["Economy: state could not be read."], projection: null, row: null };
  }

  const header = [
    STRATEGIC_COMMAND_HEADING,
    `Date: ${date}${round > 0 ? ` | Round: ${round}` : ""} | Player: ${playerName}`,
    `Standing goal: ${goal ? `"${shortText(goal, 400)}"` : "(none set)"}`,
    `Player's directive: ${directive ? `"${directive}"` : "(none set)"}`,
    `Standing delegation switches: troops=${onOff(delegation.troops)}, replaceManual=${onOff(delegation.replaceManual)}, raising=${onOff(delegation.raising)}, war=${onOff(delegation.war)}, construction=${onOff(delegation.construction)}.`,
    "Standing delegation is for AI-assisted skips; a plan you propose is shown to the player, who confirms it with their own permission toggles (construction off by default).",
  ];

  let regions = [];
  try {
    regions = ownedRegionsOf(safeWorld, playerName, report);
  } catch {
    regions = [];
  }

  const rules = [
    "Rules for your answer:",
    "- Output: reply (string), mode \"advice\" or \"plan\"; plan ONLY when mode is \"plan\". A question or a request for advice/options gets mode \"advice\" and NO plan — put the recommendation in reply, grounded in the state above. A direction to act (\"build up the economy\", \"take Wellington\", \"raise two brigades and attack Kiwiland\") gets mode \"plan\": reply is a short confirmation, and plan carries summary, command (the player's command, copied from their message) and ALL of troopOrders, raises, construction, wars, notes as arrays (empty where nothing of that kind is proposed).",
    "- Real ids and exact names only, copied from the state above: never invent a formation, target, site, token, production line, product, region, site type, polity or war. With no economy ledger or no modern state, say so in reply and propose no construction entries.",
    "- Troops first: prefer troop orders, raises/reinforcements and war entries. Propose construction/industry only when the player asks for economy, building, industry, production lines or tax, and only what treasury, materials and free IC above can afford; say what it costs and what is short.",
    "- troopOrders { unitId, kind: move|attack|capture|hold|withdraw, targetId?, toLng?, toLat?, targetLabel?, reason? }: your own land manoeuvre formations only (infantry, irregular, armour, mechanized; never naval, air, artillery or garrison). attack targets an enemy formation, capture a capturable site/key settlement, move needs toLng and toLat or targetLabel.",
    "- raises { kind: \"raise\"|\"reinforce\", cityId?, echelon?, maneuverClass?, unitId?, name?, reason? }: raise needs a controlled cityId, echelon battalion|brigade|division, maneuverClass infantry|irregular|armour|mechanized|artillery|garrison, and costs manpower (battalion 1,000, brigade 3,000, division 9,000); reinforce needs unitId.",
    "- construction (flat ledger commands, only fields the type needs): orderConstruction { type, tokenType, region, capacity, ic, label? }; orderExpansion { type, tokenId, capacity, ic }; orderRetool { type, tokenId, tokenType, capacity, ic, label? }; orderDemolition { type, tokenId }; setLine { type, product, ic, id? }; setPolicy { type, taxRate (0..1) }. Never cancelConstruction, cancelLine or setConstructionAllocation. Use tokenId, region and tokenType ids from the state above.",
    "- wars { target, reason? }: opens war with a real polity from the state, not yourself, not an ally/friend, not already at war. Every war entry is shown to the player as \"Will open war with: <target>\" before they confirm — list every war you propose and warn of it in reply; never hint at one you did not put in plan.wars.",
    "- Manual orders always win; a manual order is replaced only when the player allows it on confirm. Troop orders and war entries need the player's permission toggles; construction needs its own toggle (off by default) and its real costs (treasury, materials, IC) are charged at the next ledger tick.",
    "- Never claim anything has been executed, ordered, built, raised or declared: nothing is applied until the player confirms the plan. Write reply as a proposal (\"Here is the plan...\") — no \"done\" or past-tense claims. Answer in the player's language.",
  ];

  const limitSets = [
    { relationCount: 10, warOptionCount: 6, formationCount: 16, siteCount: 12, optionCount: 8 },
    { relationCount: 8, warOptionCount: 5, formationCount: 12, siteCount: 10, optionCount: 8 },
    { relationCount: 6, warOptionCount: 4, formationCount: 8, siteCount: 8, optionCount: 6 },
    { relationCount: 5, warOptionCount: 3, formationCount: 6, siteCount: 5, optionCount: 4 },
    { relationCount: 4, warOptionCount: 2, formationCount: 4, siteCount: 3, optionCount: 3 },
    { relationCount: 3, warOptionCount: 0, formationCount: 3, siteCount: 2, optionCount: 0 },
    { relationCount: 0, warOptionCount: 0, formationCount: 0, siteCount: 0, optionCount: 0 },
  ];

  const compose = (limits) => {
    const lines = [...header];
    lines.push(...economy.lines);
    try {
      const options = constructionOptionsLines(safeWorld, economy.projection, economy.row, playerName);
      if (options.length && limits.optionCount > 0) lines.push(...options);
    } catch {
      /* options are optional detail */
    }
    lines.push(`Owned regions (region ids for orderConstruction): ${regions.length ? regions.slice(0, 14).join(", ") + (regions.length > 14 ? ` +${regions.length - 14} more` : "") : "none found"}.`);
    try {
      const sites = ownSites(economy.row);
      if (sites.length) {
        if (limits.siteCount <= 0) lines.push(`Existing sites (${sites.length}): not listed within the prompt budget; use the site ids on the map.`);
        else {
          const shown = sites.slice(0, limits.siteCount);
          lines.push(`Existing sites (tokenId — label, type, region, status, capacity) for orderExpansion/orderRetool/orderDemolition:\n${shown.map((site) => `  - ${site}`).join("\n")}${sites.length > shown.length ? `\n  (+${sites.length - shown.length} more not listed)` : ""}`);
        }
      }
    } catch {
      /* sites are optional detail */
    }
    try {
      lines.push(...formationLines(safeWorld, playerName, report, limits.formationCount));
    } catch {
      lines.push("Land formations: state could not be read.");
    }
    try {
      lines.push(...controlSectionLines(report, playerName));
    } catch {
      lines.push("Control and supply: state could not be read.");
    }
    try {
      lines.push(...warSectionLines(safeWorld, playerName, date, round, limits));
    } catch {
      lines.push("Wars and relations: state could not be read.");
    }
    lines.push("", ...rules, "", `Player's message: ${request || "(empty)"}`);
    return lines.join("\n");
  };

  let text = compose(limitSets[0]);
  for (let index = 1; index < limitSets.length && text.length > budget; index += 1) {
    text = compose(limitSets[index]);
  }
  if (text.length <= budget) return text;
  // Last resort for a tight budget: keep the player's message and the essential
  // rules, trimming the state prose around them.
  const messageLine = `Player's message: ${request || "(empty)"}`;
  const minimalRules = [
    "Rules: reply + mode (\"advice\" = no plan; \"plan\" = plan with summary, command, and all of troopOrders, raises, construction, wars, notes arrays). Real ids and names from the state only; never invent. Troops first; construction only when asked and affordable. A war entry opens war and must be listed. Manual orders win. Never claim anything is executed before the player confirms.",
  ];
  const core = [...header.slice(0, 2), ...economy.lines.slice(0, 2), ...minimalRules, messageLine].join("\n");
  if (core.length <= budget) return core;
  return `${core.slice(0, Math.max(1, budget - 1)).trimEnd()}…`;
};

// What the Actions panel shows when the model cannot be reached: advice only,
// no plan, and plainly nothing was ordered. A plain string, bounded.
export const fallbackStrategicCommandReply = (message = "") => {
  const request = shortText(message, 160);
  if (request) {
    return `The command staff could not be reached, so no plan was drawn up and nothing has been ordered, built, raised or declared. Your request — "${request}" — has not been acted on; try again when a model connection is available.`;
  }
  return "The command staff could not be reached, so no plan was drawn up and nothing has been ordered, built, raised or declared. Try again when a model connection is available.";
};
