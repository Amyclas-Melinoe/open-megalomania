/*! Open Megalomania — fork engine: Ledger Brief and read-only UI projection, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// One projection feeds both the compact prompt brief and the read-only Ledger
// workspace, so the numbers a model is told and the numbers a player sees can
// never disagree. Everything here is derived from `world.economyDefinition` and
// `world.economy`; no hard-coded resource, sector or country names.
import {
  LEDGER_ENGINE_PHRASE,
  LIMITS,
  cleanText,
  isRecord,
  profileSummary,
  resolveLedgerProfile,
  roundTo,
} from "./schema.js";
import { normalizeEconomyDefinition } from "./definitions.js";
import { createEconomyState, normalizeEconomyState } from "./state.js";

export const LEDGER_MODE_LABELS = Object.freeze({
  narrative: "Narrative",
  shadow: "Shadow ledger",
  constrained: "Constrained ledger",
  abundant: "Abundant ledger",
});

export const formatLedgerNumber = (value, maxDecimals = 2) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return "0";
  const rounded = roundTo(number, maxDecimals);
  const negative = rounded < 0;
  const [whole, rawFraction = ""] = Math.abs(rounded).toFixed(maxDecimals).split(".");
  const fraction = rawFraction.replace(/0+$/, "");
  const withCommas = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${withCommas}${fraction ? `.${fraction}` : ""}`;
};

const BOTTLENECK_ORDER = Object.freeze({
  shortage: 0,
  financing_gap: 1,
  input_shortage: 2,
  labor_shortage: 3,
  variable_error: 4,
  command_rejected: 5,
});
const bottleneckRank = (entry) => BOTTLENECK_ORDER[entry?.code] ?? 9;

const emptyFlowsFor = (definition) => ({
  production: {},
  output: {}, consumed: {}, demand: {}, supplied: {}, unmet: {}, import: {}, export: {}, discarded: {}, sandboxTopUp: {},
  labor: { available: 0, used: 0 },
  fiscal: { taxBase: 0, taxRate: 0, revenue: 0, interestRate: 0, interestDue: 0, interestPaid: 0, plannedSpending: 0, actualSpending: 0, borrowing: 0, financingGap: 0, sandboxSubsidy: 0, debtBefore: 0, debtAfter: 0, treasuryBefore: 0, treasuryAfter: 0 },
  trade: { spend: 0, income: 0 },
});

const initialPolityFor = (definition, polity) => ({
  population: polity.population,
  stocks: { ...polity.stocks },
  treasury: polity.treasury,
  debt: polity.debt,
  policies: { ...polity.policies },
  variables: Object.fromEntries((definition.variables ?? []).filter((variable) => variable.kind === "stock").map((variable) => [variable.id, variable.initial])),
  flows: emptyFlowsFor(definition),
  bottlenecks: [],
});

const flattenBottlenecks = (polities) => {
  const rows = [];
  for (const polity of polities) {
    for (const entry of polity.bottlenecks) rows.push({ ...entry, polity: polity.polity, advisory: entry.advisory === true });
  }
  return rows.sort((left, right) => bottleneckRank(left) - bottleneckRank(right));
};

// Read-only view model for the Ledger workspace and any inspector. Never
// throws on malformed game data: returns an installed/pending/error shape the
// UI can explain instead of breaking the game screen.
export const projectLedger = ({ definition: definitionInput = null, state = null, mode = null, player = "", focusPolity = "" } = {}) => {
  if (!definitionInput || !isRecord(definitionInput)) {
    return {
      installed: false, pending: true, error: "", definition: null, mode: "narrative", modeLabel: LEDGER_MODE_LABELS.narrative,
      advisory: false, enforced: false, profile: null, polities: [], topBottlenecks: [], unit: null,
      lastTickDate: "", startedAt: "", ticks: 0, pendingReason: "no-definition",
    };
  }
  let definition;
  try {
    definition = normalizeEconomyDefinition(definitionInput);
  } catch (error) {
    return {
      installed: false, pending: false, error: error instanceof Error ? error.message : String(error), definition: null,
      mode: "narrative", modeLabel: LEDGER_MODE_LABELS.narrative, advisory: false, enforced: false, profile: null,
      polities: [], topBottlenecks: [], unit: null, lastTickDate: "", startedAt: "", ticks: 0, pendingReason: "",
    };
  }
  let ledger = null;
  let stateError = "";
  if (state !== null && state !== undefined) {
    try {
      ledger = normalizeEconomyState(state, definition);
    } catch (error) {
      stateError = error instanceof Error ? error.message : String(error);
    }
  }
  const hasLedgerState = ledger !== null;
  if (!hasLedgerState && !stateError) {
    // A definition without a tick yet still has starting values (and initial
    // derived companions) to show; the workspace marks it as not run.
    try {
      ledger = createEconomyState(definition);
    } catch {
      ledger = null;
    }
  }
  const modeName = cleanText(mode || ledger?.lastTick?.mode || "constrained").toLowerCase();
  const narrative = modeName === "narrative";
  const activeMode = ["shadow", "constrained", "abundant"].includes(modeName) ? modeName : "constrained";
  const profile = resolveLedgerProfile(activeMode, definition);
  const focus = cleanText(focusPolity || player);
  const ordered = definition.polities.map((polity) => polity.polity);
  if (focus && ordered.includes(focus)) {
    ordered.splice(ordered.indexOf(focus), 1);
    ordered.unshift(focus);
  }
  const tokenTypes = new Map((definition.tokens?.types ?? []).map((type) => [type.id, type]));
  const polities = ordered.map((name) => {
    const initial = initialPolityFor(definition, definition.polities.find((polity) => polity.polity === name));
    const current = ledger?.polities?.[name] ?? initial;
    const flows = current.flows ?? emptyFlowsFor(definition);
    const resources = definition.resources.map((resource) => {
      const stock = current.stocks?.[resource.id] ?? 0;
      const demand = flows.demand?.[resource.id] ?? 0;
      const supplied = flows.supplied?.[resource.id] ?? 0;
      const unmet = flows.unmet?.[resource.id] ?? 0;
      return {
        id: resource.id,
        label: resource.label,
        unit: resource.unit,
        category: resource.category,
        storable: resource.storable !== false,
        stock,
        output: flows.output?.[resource.id] ?? 0,
        consumed: flows.consumed?.[resource.id] ?? 0,
        demand,
        supplied,
        unmet,
        import: flows.import?.[resource.id] ?? 0,
        export: flows.export?.[resource.id] ?? 0,
        discarded: flows.discarded?.[resource.id] ?? 0,
        sandboxTopUp: flows.sandboxTopUp?.[resource.id] ?? 0,
        shortage: unmet > 0,
        advisory: unmet > 0 && profile.advisory,
      };
    });
    const sectors = definition.sectors.map((sector) => {
      const row = flows.production?.[sector.id] ?? {};
      const capacity = row.capacity ?? 0;
      const capacityUsed = row.capacityUsed ?? 0;
      return {
        id: sector.id,
        label: sector.label,
        outputResource: sector.output,
        outputLabel: definition.resources.find((resource) => resource.id === sector.output)?.label ?? sector.output,
        priority: sector.priority,
        capacity,
        capacityUsed,
        utilisation: capacity > 0 ? capacityUsed / capacity : 0,
        output: row.output ?? 0,
        inputs: (sector.inputs ?? []).map((input) => ({
          resourceId: input.resource,
          label: definition.resources.find((resource) => resource.id === input.resource)?.label ?? input.resource,
          unit: definition.resources.find((resource) => resource.id === input.resource)?.unit ?? "units",
          amount: row.inputs?.[input.resource] ?? 0,
        })),
        laborUsed: row.laborUsed ?? 0,
        lostToLabor: row.lostToLabor ?? 0,
        lostToInputs: (sector.inputs ?? []).map((input) => ({
          resourceId: input.resource,
          label: definition.resources.find((resource) => resource.id === input.resource)?.label ?? input.resource,
          amount: row.lostToInputs?.[input.resource] ?? 0,
        })).filter((entry) => entry.amount > 0),
      };
    });
    const tokens = Object.entries(ledger?.tokens ?? {}).filter(([, tokenState]) => tokenState.owner === name).map(([tokenId, tokenState]) => {
      const type = tokenTypes.get(tokenState.type);
      const row = tokenState.flows ?? {};
      const capacity = tokenState.capacity ?? 0;
      const capacityUsed = row.capacityUsed ?? 0;
      const outputResource = type?.output ?? "";
      const outputMeta = definition.resources.find((resource) => resource.id === outputResource);
      const building = tokenState.construction ?? null;
      const construction = building ? {
        kind: building.kind,
        ticksRemaining: building.ticksRemaining ?? 0,
        totalTicks: building.totalTicks ?? 0,
        ...(building.amount === undefined ? {} : { amount: building.amount }),
        ...(building.targetType === undefined ? {} : { targetType: building.targetType }),
        ...(building.targetCapacity === undefined ? {} : { targetCapacity: building.targetCapacity }),
        cost: building.cost ?? 0,
      } : null;
      return {
        id: tokenId,
        label: tokenState.label || type?.label || tokenId,
        typeId: tokenState.type,
        typeLabel: type?.label ?? tokenState.type,
        role: type?.role ?? "transform",
        region: tokenState.region,
        owner: tokenState.owner,
        links: [...(tokenState.links ?? [])],
        capacity,
        capacityUsed,
        utilisation: capacity > 0 ? capacityUsed / capacity : 0,
        output: row.output ?? 0,
        outputResource,
        outputLabel: outputMeta?.label ?? outputResource,
        outputUnit: outputMeta?.unit ?? "units",
        inputs: (type?.inputs ?? []).map((input) => {
          const meta = definition.resources.find((resource) => resource.id === input.resource);
          return {
            resourceId: input.resource,
            label: meta?.label ?? input.resource,
            unit: meta?.unit ?? "units",
            amount: row.inputs?.[input.resource] ?? 0,
          };
        }),
        laborUsed: row.laborUsed ?? 0,
        lostToLabor: row.lostToLabor ?? 0,
        lostToInputs: (type?.inputs ?? []).map((input) => ({
          resourceId: input.resource,
          label: definition.resources.find((resource) => resource.id === input.resource)?.label ?? input.resource,
          amount: row.lostToInputs?.[input.resource] ?? 0,
        })).filter((entry) => entry.amount > 0),
        lostToReserve: row.lostToReserve ?? 0,
        reserve: tokenState.reserve ?? null,
        status: construction ? (construction.kind === "build" ? "under_construction" : construction.kind === "retool" ? "retooling" : "expanding") : "active",
        construction,
        variablesList: (type?.variables ?? []).map((variable) => ({
          id: variable.id,
          label: variable.label,
          kind: variable.kind,
          unit: variable.unit,
          value: tokenState.variables?.[variable.id] ?? (variable.kind === "stock" ? variable.initial : 0),
        })),
      };
    });
    return {
      polity: name,
      isPlayer: Boolean(player && name === player),
      population: current.population ?? 0,
      treasury: current.treasury ?? 0,
      debt: current.debt ?? 0,
      policies: { taxRate: current.policies?.taxRate ?? 0, spendingPerCapita: current.policies?.spendingPerCapita ?? 0 },
      stocks: current.stocks ?? {},
      variables: current.variables ?? {},
      resources,
      sectors,
      tokens,
      fiscal: flows.fiscal ?? emptyFlowsFor(definition).fiscal,
      trade: flows.trade ?? { spend: 0, income: 0 },
      labor: flows.labor ?? { available: 0, used: 0 },
      variablesList: (definition.variables ?? []).map((variable) => ({
        id: variable.id,
        label: variable.label,
        kind: variable.kind,
        unit: variable.unit,
        value: current.variables?.[variable.id] ?? (variable.kind === "stock" ? variable.initial : 0),
        addedDate: variable.addedDate ?? "",
        addedRound: variable.addedRound ?? null,
        provenance: variable.provenance ?? "scenario",
      })),
      bottlenecks: (current.bottlenecks ?? []).map((entry) => ({ ...entry, advisory: profile.advisory || entry.advisory === true })),
    };
  });
  const topBottlenecks = flattenBottlenecks(polities);
  const lastTickDate = ledger?.lastTickDate ?? "";
  return {
    installed: true,
    pending: !hasLedgerState,
    error: stateError,
    definition: {
      id: definition.id,
      label: definition.label,
      mapFingerprint: definition.mapFingerprint,
      unit: definition.unit,
      resources: definition.resources.map((resource) => ({ id: resource.id, label: resource.label, unit: resource.unit, category: resource.category, storable: resource.storable !== false })),
      sectors: definition.sectors.map((sector) => ({ id: sector.id, label: sector.label, output: sector.output, priority: sector.priority })),
      tokens: {
        types: (definition.tokens?.types ?? []).map((type) => ({ id: type.id, label: type.label, role: type.role, output: type.output, priority: type.priority })),
        instanceCount: definition.tokens?.instances?.length ?? 0,
      },
      variables: (definition.variables ?? []).map((variable) => ({ id: variable.id, label: variable.label, kind: variable.kind, unit: variable.unit })),
    },
    mode: narrative ? "narrative" : profile.mode,
    modeLabel: LEDGER_MODE_LABELS[narrative ? "narrative" : profile.mode] ?? profile.mode,
    advisory: narrative ? false : profile.advisory,
    enforced: narrative ? false : profile.enforced,
    profile: profileSummary(profile),
    unit: definition.unit,
    focusPolity: focus,
    lastTickDate,
    startedAt: ledger?.startedAt ?? "",
    ticks: ledger?.ticks ?? 0,
    carryDays: ledger?.carryDays ?? 0,
    polities,
    topBottlenecks,
    pendingReason: stateError ? "state-error" : narrative ? "narrative" : !hasLedgerState ? "not-run" : "",
  };
};

// Compact prompt block. `focusPolity` gets the detailed lines; other polities
// are one summary line each. Without a focus, every polity is detailed until
// the character cap is reached. The engine-authority sentence is always first.
export const buildLedgerBrief = ({
  definition: definitionInput = null,
  state = null,
  mode = null,
  focusPolity = "",
  player = "",
  maxChars = LIMITS.briefChars,
} = {}) => {
  const projection = projectLedger({ definition: definitionInput, state, mode, focusPolity, player });
  if (!projection.installed || projection.mode === "narrative") return "";
  const cap = Math.max(240, Math.min(LIMITS.briefChars, Number(maxChars) || LIMITS.briefChars));
  const unit = projection.unit?.symbol || projection.unit?.label || "";
  const focus = cleanText(focusPolity || player);
  const lines = [];
  let used = 0;
  const omitted = [];
  const add = (line, { optional = false } = {}) => {
    const text = String(line);
    // Leave room for the truncation note when appending optional detail lines.
    const limit = optional ? cap - 48 : cap - 1;
    if (used + text.length + 1 <= limit) {
      lines.push(text);
      used += text.length + 1;
      return true;
    }
    if (optional) omitted.push(text);
    return false;
  };
  add(`[Ledger Brief — engine-owned; mode: ${projection.mode}; plan: engine-only]`);
  add(LEDGER_ENGINE_PHRASE);
  add(`Ledger clock: tick ${projection.ticks}${projection.lastTickDate ? `, last tick ${projection.lastTickDate}` : ", no tick yet"}, carry ${projection.carryDays} day(s). Unit: ${projection.unit?.label ?? "Credits"} (${unit}).`);
  if (projection.advisory) add("Mode note: advisory only — shortages and gaps are reported, not binding, and no binding ledger event is emitted.");
  if (projection.pending) add("No ledger tick has run yet; the numbers below are the starting position.");
  if (projection.error) add(`Ledger state warning: ${projection.error}`);

  const polityLine = (polity, detailed) => {
    const stockText = polity.resources.map((resource) => {
      const details = [];
      if (resource.demand > 0) details.push(`demand ${formatLedgerNumber(resource.demand)}`, `supplied ${formatLedgerNumber(resource.supplied)}`);
      if (resource.unmet > 0) details.push(`unmet ${formatLedgerNumber(resource.unmet)}`);
      if (resource.import > 0) details.push(`imported ${formatLedgerNumber(resource.import)}`);
      if (resource.export > 0) details.push(`exported ${formatLedgerNumber(resource.export)}`);
      return `${resource.label} ${formatLedgerNumber(resource.stock)} ${resource.unit}${details.length ? ` (${details.join(", ")})` : ""}`;
    }).join("; ");
    if (!detailed) {
      const shortageCount = polity.resources.filter((resource) => resource.shortage).length;
      return `${polity.polity}${polity.isPlayer ? " (player)" : ""}: treasury ${formatLedgerNumber(polity.treasury)} ${unit}, debt ${formatLedgerNumber(polity.debt)} ${unit}${shortageCount ? `, ${shortageCount} shortage(s)` : ""}.`;
    }
    const out = [];
    out.push(`${polity.polity}${polity.isPlayer ? " (player)" : ""}: treasury ${formatLedgerNumber(polity.treasury)} ${unit}, debt ${formatLedgerNumber(polity.debt)} ${unit}, population ${formatLedgerNumber(polity.population, 0)}.`);
    out.push(`  Stocks: ${stockText || "none"}.`);
    const production = polity.sectors.map((sector) => {
      const inputText = sector.inputs.length ? ` using ${sector.inputs.map((input) => `${formatLedgerNumber(input.amount)} ${input.label}`).join(", ")}` : "";
      return `${sector.label} ${formatLedgerNumber(sector.capacityUsed)}/${formatLedgerNumber(sector.capacity)} capacity → ${formatLedgerNumber(sector.output)} ${sector.outputLabel}${inputText}`;
    }).join("; ");
    out.push(`  Production: ${production || "none"}.`);
    const fiscal = polity.fiscal;
    const fiscalBits = [
      `revenue ${formatLedgerNumber(fiscal.revenue)} ${unit}`,
      `spending ${formatLedgerNumber(fiscal.actualSpending)} of ${formatLedgerNumber(fiscal.plannedSpending)} planned`,
      `borrowing ${formatLedgerNumber(fiscal.borrowing)} ${unit}`,
      `financing gap ${formatLedgerNumber(fiscal.financingGap)} ${unit}`,
    ];
    if (fiscal.sandboxSubsidy > 0) fiscalBits.push(`sandbox subsidy ${formatLedgerNumber(fiscal.sandboxSubsidy)} ${unit}`);
    if (polity.debt > 0) fiscalBits.push(`debt ${formatLedgerNumber(polity.debt)} ${unit}`);
    out.push(`  Fiscal: ${fiscalBits.join(", ")}.`);
    if (polity.variablesList.length) {
      out.push(`  Tracked: ${polity.variablesList.map((variable) => `${variable.label} ${formatLedgerNumber(variable.value)} ${variable.unit}`).join("; ")}.`);
    }
    if (polity.bottlenecks.length) {
      out.push(`  Bottlenecks: ${polity.bottlenecks.slice(0, 4).map((entry) => entry.message).join(" ")}${polity.bottlenecks.length > 4 ? ` (+${polity.bottlenecks.length - 4} more)` : ""}`);
    } else {
      out.push("  Bottlenecks: none.");
    }
    return out;
  };

  if (focus && projection.polities.some((polity) => polity.polity === focus)) {
    const focusPolityRow = projection.polities.find((polity) => polity.polity === focus);
    for (const line of polityLine(focusPolityRow, true)) add(line, { optional: true });
    const others = projection.polities.filter((polity) => polity.polity !== focus);
    for (const polity of others) add(polityLine(polity, false), { optional: true });
  } else {
    for (const polity of projection.polities) {
      for (const line of polityLine(polity, true)) add(line, { optional: true });
    }
  }
  if (projection.topBottlenecks.length) {
    add(`Top bottlenecks: ${projection.topBottlenecks.slice(0, 3).map((entry) => `${entry.polity}: ${entry.message}${entry.advisory ? " (advisory)" : ""}`).join(" | ")}`, { optional: true });
  }
  if (omitted.length) {
    const note = `… (${omitted.length} more ledger line(s) omitted)`;
    if (used + note.length + 1 <= cap) add(note);
  }
  return lines.join("\n").slice(0, cap);
};

// One-line summary for the turn receipt / timeline description.
export const summarizeLedgerForecast = (forecast) => {
  if (!isRecord(forecast)) return "";
  const ticks = Number(forecast.ticks) || 0;
  const events = Array.isArray(forecast.events) ? forecast.events.length : 0;
  return `${ticks} ledger tick${ticks === 1 ? "" : "s"} (${forecast.mode}${forecast.advisory ? ", advisory" : ""}), ${events} engine event${events === 1 ? "" : "s"}`;
};
