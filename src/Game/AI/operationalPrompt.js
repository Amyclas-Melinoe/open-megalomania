/*! Open Megalomania — fork: what a time skip is told about the engine's land and supply state, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// The operational equivalent of the ledger brief: a compact, deterministic
// report of the player's supply, formations and active engagements, plus the
// rules that keep the model out of the engine's outcomes. Pure and import-free
// but for the supply/engagement rule modules, so it runs in bare Node tests.
//
// Under the full-observation Stage 1/2 build, only the player's own supply and
// readiness figures and public engagement facts are written; hidden enemy
// dispositions and stock will be filtered by perception when fog lands.

import { isCombatIneffective, readinessOf, supplyActive, supplyOverview, unitUpkeepPerDay } from "../../runtime/supply.js";
import { activeEngagements } from "../../runtime/unitEngagements.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const round1 = (value) => Math.round((Number(value) || 0) * 10) / 10;
const list = (items, limit = 16) => {
  const rows = Array.isArray(items) ? items.slice(0, limit) : [];
  return rows.length ? rows.join("; ") : "none";
};

export const buildOperationalReport = (world, { player = "" } = {}) => {
  if (!world || typeof world !== "object") return null;
  const own = fold(player);
  const overview = supplyOverview(world);
  const units = Array.isArray(world.units) ? world.units : [];
  const ownUnits = own ? units.filter((unit) => fold(unit.ownerCode) === own) : units;
  const engagements = activeEngagements(world).map((engagement) => ({
    id: clean(engagement.id),
    warId: clean(engagement.warId),
    contact: engagement.contact && typeof engagement.contact === "object" ? engagement.contact : null,
    escalation: clean(engagement.escalation) || "contact",
    zoneRadiusKm: Number(engagement.zoneRadiusKm) || 0,
    sides: (Array.isArray(engagement.sides) ? engagement.sides : []).map((side) => ({
      owners: Array.isArray(side?.owners) ? side.owners.map(clean).filter(Boolean) : [],
      effectivePower: round1(side?.effectivePower),
    })),
    members: (Array.isArray(engagement.members) ? engagement.members : []).map((member) => ({
      unitId: clean(member?.unitId),
      owner: clean(member?.owner),
      role: clean(member?.role),
    })),
    elapsedDays: round1(engagement.elapsedDays),
  }));
  const ownSupply = overview?.polities?.find((row) => fold(row.polity) === own) ?? null;
  return {
    active: supplyActive(world),
    polity: clean(player),
    supply: ownSupply ? {
      stock: round1(ownSupply.stock),
      cap: round1(ownSupply.cap),
      dailyYield: round1(ownSupply.dailyYield),
      dailyUpkeep: round1(ownSupply.dailyUpkeep),
      net: round1(ownSupply.net),
      shortfall: round1((ownSupply.shortfall || 0) * 100),
      manpowerPool: Math.round(ownSupply.manpowerPool || 0),
      cityYield: round1(ownSupply.cityYield),
      facilityYield: round1(ownSupply.facilityYield),
      ineffectiveCount: ownSupply.ineffectiveCount ?? 0,
    } : null,
    formations: ownUnits.map((unit) => ({
      id: clean(unit.id),
      name: clean(unit.name),
      type: clean(unit.type),
      echelon: clean(unit.echelon),
      maneuverClass: clean(unit.maneuverClass),
      strength: Math.round(Number(unit.strength) || 0),
      readiness: round1(readinessOf(unit)),
      upkeepPerDay: round1(unitUpkeepPerDay(unit)),
      combatIneffective: isCombatIneffective(unit),
      status: clean(unit.status),
      posture: clean(unit.posture),
      committedTo: clean(unit.committedTo),
      cooldownHours: round1(unit.withdrawCooldownHours),
    })),
    engagements,
    keySettlements: overview?.keySettlements?.map((entry) => ({
      id: clean(entry.id),
      name: clean(entry.name),
      regionId: clean(entry.regionId),
      controller: clean(entry.controller),
      population: Math.round(Number(entry.population) || 0),
    })) ?? [],
  };
};

// The block appended to a skip's [Land Combat and Supply] section. "" when the
// caller says this is not a fronts-off operational world.
export const buildOperationalPromptBlock = (world, { player = "", operational = true, maxChars = 3200 } = {}) => {
  if (!operational) return "";
  const report = buildOperationalReport(world, { player });
  if (!report) return "";
  const lines = [];
  lines.push("[Land Combat and Supply — engine-owned]");
  lines.push(
    "The game engine resolves land movement, zone-of-control contact, engagements, losses, push-back, Withdraw, supply stock, upkeep, readiness and combat-ineffectiveness from the formations on the map and the orders already issued. "
    + "You cannot change those outcomes, erase losses, restore readiness, move the supply stock, or hand over ground by writing events, unitOps, impacts or front orders. "
    + "Do not write land battle results, casualty counts, supply/readiness numbers, push-backs or withdrawals as if you decided them; narrate only what the engine reports with this turn. "
    + "Wars open only through an attack order at issue; never start a war at first contact or duplicate a war the game already lists.",
  );
  if (!report.active) {
    lines.push("This scenario has no key-settlement supply registry: supply is not simulated here.");
  } else if (report.supply) {
    const s = report.supply;
    lines.push(
      `Own supply (${report.polity}): stock ${s.stock}/${s.cap} SP, daily yield ${s.dailyYield} SP (cities ${s.cityYield}, facilities ${s.facilityYield}), `
      + `daily upkeep ${s.dailyUpkeep} SP, net ${s.net >= 0 ? "+" : ""}${s.net} SP/day, shortfall ${s.shortfall}% this tick; `
      + `manpower pool ${s.manpowerPool}; combat-ineffective formations ${s.ineffectiveCount}.`,
    );
  } else {
    lines.push(`No supply pool exists yet for ${report.polity || "the player"}.`);
  }
  if (report.formations.length) {
    const rows = report.formations.map((unit) => {
      const flags = [
        unit.combatIneffective ? "COMBAT INEFFECTIVE" : "",
        unit.committedTo ? `engaged ${unit.committedTo}` : "",
        unit.status === "withdrawing" ? "withdrawing" : "",
        unit.cooldownHours > 0 ? `cooldown ${unit.cooldownHours}h` : "",
      ].filter(Boolean).join(", ");
      return `${unit.name} [${unit.type}${unit.echelon ? ` ${unit.echelon}` : ""}${unit.maneuverClass ? `/${unit.maneuverClass}` : ""}] str ${unit.strength}% readiness ${unit.readiness}% upkeep ${unit.upkeepPerDay} SP/day${flags ? ` (${flags})` : ""}`;
    });
    lines.push(`Own formations (${report.formations.length}): ${list(rows, 24)}.`);
  } else {
    lines.push(`Own formations: none listed for ${report.polity || "the player"}.`);
  }
  if (report.engagements.length) {
    const rows = report.engagements.map((engagement) => {
      const sides = engagement.sides.map((side) => side.owners.join(" + ") || "unknown").join(" vs ");
      const at = engagement.contact ? ` near ${Number(engagement.contact.lat).toFixed(2)}, ${Number(engagement.contact.lng).toFixed(2)}` : "";
      return `${engagement.id} (${engagement.warId || "war"}): ${sides}${at}, ${engagement.escalation}, ${engagement.members.length} formation(s), ${engagement.elapsedDays} day(s)`;
    });
    lines.push(`Active engagements: ${list(rows, 12)}.`);
  } else {
    lines.push("Active engagements: none.");
  }
  if (report.keySettlements.length) {
    const rows = report.keySettlements.slice(0, 24).map((entry) => `${entry.name} (${entry.regionId}: ${entry.controller || "uncontrolled"})`);
    lines.push(`Key settlements: ${list(rows, 24)}.`);
  }
  lines.push("Orders for the player's formations are given on the map card (Move, Attack, Hold, Withdraw); the engine executes them on the next skip. AI formations defend themselves when contacted, but the model does not issue their Attack/Withdraw orders in this build.");
  const text = lines.join("\n");
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1).trimEnd()}…`;
};
