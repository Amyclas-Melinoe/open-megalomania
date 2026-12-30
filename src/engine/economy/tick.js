/*! Open Megalomania — fork engine: deterministic whole-month ledger tick, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// One whole-month tick over a copy of the ledger state. Pure: no DOM, no fetch,
// no AI, no clock, no randomness. The order is fixed and documented:
//
//   1. apply validated policy commands
//   2. produce: region endowments -> sector capacity; labour by sector priority;
//      scarce inputs by sector priority; output joins stock
//   3. household demand: draw from stock; unmet demand is recorded, never negative
//   4. minimal land-neighbour trade over MapFacts land borders: a deficit polity
//      may buy from an adjacent polity's exportable surplus; then remaining
//      shortages are recorded
//   5. fiscal: tax, interest, planned spending; constrained/shadow borrow up to
//      the configured cap and record any financing gap; abundant covers a
//      shortfall with a visible sandbox subsidy
//   6. non-storable resources are cleared (recorded as discarded flow)
//   7. runtime variables update (stock updates then derived formulas)
//   8. emit a report, native engine events (never in shadow mode), and a compact
//      history sample
//
// The definition decides every resource, sector, polity and region; no name is
// hard-coded here. Mode differences are data (schema.js MODE_PROFILE_DEFAULTS
// and definition.profiles). Shadow computes the same invariant-safe ledger as
// constrained but marks its shortages/gaps advisory and emits no binding event;
// abundant runs explicit multipliers, subsidy and shortage immunity.
import {
  LIMITS,
  cleanText,
  isRecord,
  profileSummary,
  resolveLedgerProfile,
  roundMoney,
  roundQty,
} from "./schema.js";
import { assertEconomyDefinitionMatchesMap, normalizeEconomyDefinition } from "./definitions.js";
import { emptyFlows, emptyTokenFlows, normalizeEconomyState } from "./state.js";
import { applyLedgerCommands, validateLedgerCommands } from "./commands.js";
import { computePolityVariables, computeTokenVariables } from "./context.js";
import { tickModernEconomy } from "./modernTick.js";

const clampMoney = (value) => roundMoney(Math.max(0, Math.min(LIMITS.maxMoney, value)));
const clampQty = (value) => roundQty(Math.max(0, Math.min(LIMITS.maxAmount, value)));

const eventTitle = (code) => {
  switch (code) {
    case "shortage": return "Ledger shortage";
    case "financing_gap": return "Ledger financing gap";
    case "input_shortage": return "Ledger input shortage";
    case "labor_shortage": return "Ledger labour shortage";
    case "command_rejected": return "Ledger order rejected";
    case "variable_error": return "Ledger variable error";
    default: return "Ledger notice";
  }
};

const buildNeighbourMap = (definition, mapFacts) => {
  const active = new Set(definition.polities.map((polity) => polity.polity));
  const out = new Map([...active].map((name) => [name, new Set()]));
  for (const region of Object.values(mapFacts.regions ?? {})) {
    if (!region || region.isWater || !active.has(region.owner)) continue;
    for (const neighbourId of region.neighbours ?? []) {
      const other = mapFacts.regions?.[neighbourId];
      if (!other || other.isWater || !active.has(other.owner) || other.owner === region.owner) continue;
      out.get(region.owner).add(other.owner);
      out.get(other.owner).add(region.owner);
    }
  }
  return out;
};

export const tickEconomy = ({
  definition: definitionInput,
  state: stateInput,
  mapFacts,
  mode = "constrained",
  date = "",
  commands = [],
  round = null,
} = {}) => {
  const definition = normalizeEconomyDefinition(definitionInput);
  assertEconomyDefinitionMatchesMap(definition, mapFacts);
  // Modern industrial definitions run the modern tick; definitions without a
  // `modern` block keep the legacy path below byte-for-byte.
  if (definition.modern) {
    return tickModernEconomy({ definition, state: stateInput, mapFacts, mode, date, commands, round });
  }
  const state = normalizeEconomyState(stateInput, definition);
  const profile = resolveLedgerProfile(mode, definition);
  const tickDate = cleanText(date) || state.lastTickDate || state.startedAt;
  const tickNumber = state.ticks + 1;
  const polityNames = definition.polities.map((polity) => polity.polity);
  const polityBy = new Map(definition.polities.map((polity) => [polity.polity, polity]));

  // Reset per-tick outputs on the working copy.
  for (const name of polityNames) {
    state.polities[name].flows = emptyFlows(definition);
    state.polities[name].bottlenecks = [];
  }
  const addBottleneck = (polityName, entry) => {
    const polity = state.polities[polityName];
    if (!polity || polity.bottlenecks.length >= LIMITS.bottlenecksPerPolity) return;
    polity.bottlenecks.push({ advisory: profile.advisory, ...entry, polity: polityName });
  };

  // 1. Commands -----------------------------------------------------------
  const { commands: acceptedCommands, rejected: rejectedCommands } = validateLedgerCommands(commands, definition, { state, mapFacts });
  applyLedgerCommands(state, acceptedCommands, { definition });
  for (const rejection of rejectedCommands) {
    const raw = Array.isArray(commands) ? commands[rejection.index] : null;
    const polityName = isRecord(raw) ? cleanText(raw.polity) : "";
    if (state.polities[polityName]) {
      addBottleneck(polityName, {
        code: "command_rejected",
        message: `Order rejected: ${rejection.reason}.`,
      });
    }
  }

  // 2. Produce ------------------------------------------------------------
  // Production units are the legacy sector aggregates (capacity from region
  // endowments) and map-bound token instances: resource nodes and buildings.
  // All units draw from the same polity labour pool in priority order. A token
  // with an explicit owner stays with that polity; otherwise its owner follows
  // the MapFacts owner of the region it sits on, so conquest moves it.
  const capacities = Object.fromEntries(polityNames.map((name) => [name, Object.fromEntries(definition.sectors.map((sector) => [sector.id, 0]))]));
  for (const [regionId, entry] of Object.entries(definition.regions ?? {})) {
    const region = mapFacts.regions?.[regionId];
    if (!region || region.isWater) continue;
    const owner = region.owner;
    if (!capacities[owner]) continue;
    for (const [sectorId, amount] of Object.entries(entry.endowments ?? {})) {
      if (capacities[owner][sectorId] === undefined) continue;
      capacities[owner][sectorId] += amount;
    }
  }
  const resourceById = new Map(definition.resources.map((resource) => [resource.id, resource]));
  const unitSymbol = definition.unit.symbol || definition.unit.label;
  const tokenTypes = new Map((definition.tokens?.types ?? []).map((type) => [type.id, type]));
  for (const tokenState of Object.values(state.tokens ?? {})) {
    const type = tokenTypes.get(tokenState.type);
    if (!type || !tokenState) continue;
    tokenState.flows = emptyTokenFlows(type);
    tokenState.owner = tokenState.explicitOwner === true ? tokenState.owner : (mapFacts.regions?.[tokenState.region]?.owner || "");
  }
  const unitsByPolity = Object.fromEntries(polityNames.map((name) => [name, []]));
  for (const polity of definition.polities) {
    const name = polity.polity;
    for (const [index, sector] of definition.sectors.entries()) {
      unitsByPolity[name].push({
        kind: "sector",
        order: index,
        priority: sector.priority,
        recipe: sector,
        label: sector.label,
        tokenId: "",
        capacity: capacities[name][sector.id],
        row: state.polities[name].flows.production[sector.id],
        tokenState: null,
      });
    }
    let tokenIndex = 0;
    for (const [tokenId, tokenState] of Object.entries(state.tokens ?? {})) {
      const type = tokenTypes.get(tokenState.type);
      const currentIndex = tokenIndex;
      tokenIndex += 1;
      if (!type || tokenState.owner !== name) continue;
      // A site being built or retooled produces nothing; an expanding site
      // keeps its current capacity running while the new capacity is built.
      if (tokenState.construction && tokenState.construction.kind !== "expand") continue;
      unitsByPolity[name].push({
        kind: "token",
        order: definition.sectors.length + currentIndex,
        priority: type.priority,
        recipe: type,
        label: tokenState.label || type.label,
        tokenId,
        capacity: tokenState.capacity,
        row: tokenState.flows,
        tokenState,
      });
    }
    unitsByPolity[name].sort((left, right) => left.priority - right.priority || left.order - right.order);
  }
  for (const polity of definition.polities) {
    const name = polity.polity;
    const current = state.polities[name];
    const flows = current.flows;
    const availableLabor = clampQty(current.population * definition.labor.participation);
    let remainingLabor = availableLabor;
    flows.labor.available = availableLabor;
    for (const unit of unitsByPolity[name]) {
      const { recipe, row, kind, tokenState } = unit;
      const tokenMeta = kind === "token" ? { sector: recipe.id, token: unit.tokenId } : { sector: recipe.id };
      let capacity = clampQty(unit.capacity);
      row.capacity = capacity;
      if (capacity <= 0) continue;
      const reserveLimited = kind === "token" && recipe.role === "source" && tokenState?.reserve !== undefined;
      const yieldPerCapacity = recipe.outputPerCapacity * profile.outputMultiplier;
      if (reserveLimited && yieldPerCapacity > 0) {
        const maxByReserve = tokenState.reserve / yieldPerCapacity;
        if (maxByReserve < capacity) {
          row.lostToReserve = clampQty(capacity - maxByReserve);
          capacity = maxByReserve;
        }
      }
      // Labour is allocated by priority (higher priority first).
      const laborPerCapacity = recipe.laborPerCapacity * profile.laborRequirementMultiplier;
      let usedCapacity = capacity;
      if (laborPerCapacity > 0) {
        const maxByLabor = remainingLabor / laborPerCapacity;
        if (maxByLabor < usedCapacity) {
          const lost = usedCapacity - maxByLabor;
          row.lostToLabor = clampQty(lost);
          usedCapacity = maxByLabor;
        }
        const laborUsed = usedCapacity * laborPerCapacity;
        remainingLabor = Math.max(0, remainingLabor - laborUsed);
        row.laborUsed = clampQty(laborUsed);
      }
      if (row.lostToLabor > 0) {
        addBottleneck(name, {
          code: "labor_shortage",
          ...tokenMeta,
          amount: row.lostToLabor,
          message: `${name}: ${unit.label} lost ${row.lostToLabor} capacity for want of labour.`,
        });
      }
      // Scarce inputs, in the order the recipe declares them.
      for (const input of recipe.inputs) {
        const needPerCapacity = input.perCapacity * profile.inputRequirementMultiplier;
        if (needPerCapacity <= 0) continue;
        const available = current.stocks[input.resource] ?? 0;
        const maxByInput = available / needPerCapacity;
        if (maxByInput < usedCapacity) {
          const lost = usedCapacity - maxByInput;
          row.lostToInputs[input.resource] = clampQty(lost);
          usedCapacity = maxByInput;
          const resource = resourceById.get(input.resource);
          addBottleneck(name, {
            code: "input_shortage",
            resource: input.resource,
            ...tokenMeta,
            amount: row.lostToInputs[input.resource],
            message: `${name}: ${unit.label} lost ${row.lostToInputs[input.resource]} capacity for want of ${resource?.label ?? input.resource}.`,
          });
        }
      }
      usedCapacity = clampQty(Math.max(0, usedCapacity));
      row.capacityUsed = usedCapacity;
      // Consume inputs and add output.
      for (const input of recipe.inputs) {
        if (usedCapacity <= 0) break;
        const needPerCapacity = input.perCapacity * profile.inputRequirementMultiplier;
        const consumed = clampQty(usedCapacity * needPerCapacity);
        if (consumed <= 0) continue;
        current.stocks[input.resource] = clampQty((current.stocks[input.resource] ?? 0) - consumed);
        row.inputs[input.resource] = consumed;
        flows.consumed[input.resource] = clampQty((flows.consumed[input.resource] ?? 0) + consumed);
      }
      const produced = clampQty(usedCapacity * recipe.outputPerCapacity * profile.outputMultiplier);
      row.output = produced;
      if (produced > 0) {
        current.stocks[recipe.output] = clampQty((current.stocks[recipe.output] ?? 0) + produced);
        flows.output[recipe.output] = clampQty((flows.output[recipe.output] ?? 0) + produced);
        if (reserveLimited) tokenState.reserve = clampQty(Math.max(0, tokenState.reserve - produced));
      }
    }
    flows.labor.used = clampQty(availableLabor - remainingLabor);
  }

  // 3. Household demand ---------------------------------------------------
  for (const polity of definition.polities) {
    const name = polity.polity;
    const current = state.polities[name];
    const flows = current.flows;
    for (const resource of definition.resources) {
      const demand = clampQty(current.population * (definition.demand.perCapita[resource.id] ?? 0));
      if (demand <= 0) continue;
      const available = current.stocks[resource.id] ?? 0;
      const taken = clampQty(Math.min(available, demand));
      current.stocks[resource.id] = clampQty(available - taken);
      const topUp = profile.shortageImmunity ? clampQty(demand - taken) : 0;
      const supplied = clampQty(taken + topUp);
      const unmet = clampQty(Math.max(0, demand - supplied));
      flows.demand[resource.id] = clampQty((flows.demand[resource.id] ?? 0) + demand);
      flows.supplied[resource.id] = clampQty((flows.supplied[resource.id] ?? 0) + supplied);
      flows.unmet[resource.id] = clampQty((flows.unmet[resource.id] ?? 0) + unmet);
      if (topUp > 0) flows.sandboxTopUp[resource.id] = clampQty((flows.sandboxTopUp[resource.id] ?? 0) + topUp);
    }
  }

  // 4. Minimal land-neighbour trade --------------------------------------
  // Only direct land neighbours (MapFacts exact shared borders) may trade.
  // An island with no land neighbour cannot cover a shortfall this way; sea
  // access/ports and routes are later milestones. Sellers keep the remainder
  // above the declared max export share of their post-demand stock.
  if (definition.trade.enabled) {
    const neighbours = buildNeighbourMap(definition, mapFacts);
    for (const resource of definition.resources) {
      const price = definition.trade.prices[resource.id] ?? 1;
      const exportRemaining = new Map(polityNames.map((name) => [name, clampQty((state.polities[name].stocks[resource.id] ?? 0) * definition.trade.maxExportShare)]));
      for (const buyerName of polityNames) {
        const buyer = state.polities[buyerName];
        let unmet = buyer.flows.unmet[resource.id] ?? 0;
        if (unmet <= 0) continue;
        const adjacent = polityNames.filter((name) => name !== buyerName && neighbours.get(buyerName)?.has(name));
        for (const sellerName of adjacent) {
          if (unmet <= 0) break;
          if (price > 0 && buyer.treasury <= 0) break;
          const seller = state.polities[sellerName];
          const exportable = Math.min(exportRemaining.get(sellerName) ?? 0, seller.stocks[resource.id] ?? 0);
          if (exportable <= 0) continue;
          const affordable = price > 0 ? buyer.treasury / price : exportable;
          const amount = clampQty(Math.min(unmet, exportable, affordable));
          if (amount <= 0) continue;
          const cost = roundMoney(amount * price);
          if (cost > buyer.treasury) continue;
          // The import is consumed immediately against the unmet demand.
          buyer.stocks[resource.id] = clampQty((buyer.stocks[resource.id] ?? 0) - amount);
          buyer.treasury = clampMoney(buyer.treasury - cost);
          seller.treasury = clampMoney(seller.treasury + cost);
          seller.stocks[resource.id] = clampQty((seller.stocks[resource.id] ?? 0) - amount);
          exportRemaining.set(sellerName, clampQty((exportRemaining.get(sellerName) ?? 0) - amount));
          buyer.flows.import[resource.id] = clampQty((buyer.flows.import[resource.id] ?? 0) + amount);
          seller.flows.export[resource.id] = clampQty((seller.flows.export[resource.id] ?? 0) + amount);
          buyer.flows.supplied[resource.id] = clampQty((buyer.flows.supplied[resource.id] ?? 0) + amount);
          unmet = clampQty(Math.max(0, unmet - amount));
          buyer.flows.unmet[resource.id] = unmet;
          buyer.flows.trade.spend = roundMoney((buyer.flows.trade.spend ?? 0) + cost);
          seller.flows.trade.income = roundMoney((seller.flows.trade.income ?? 0) + cost);
        }
      }
    }
  }
  // Remaining household shortages are recorded once, after any trade.
  for (const name of polityNames) {
    const current = state.polities[name];
    for (const resource of definition.resources) {
      const unmet = current.flows.unmet[resource.id] ?? 0;
      if (unmet <= 0) continue;
      addBottleneck(name, {
        code: "shortage",
        resource: resource.id,
        amount: unmet,
        message: `${name} is short ${unmet} ${resource.unit} of ${resource.label}: ${current.flows.supplied[resource.id] ?? 0} of ${current.flows.demand[resource.id] ?? 0} supplied.`,
      });
    }
  }

  // 5. Fiscal -------------------------------------------------------------
  for (const polity of definition.polities) {
    const name = polity.polity;
    const current = state.polities[name];
    const fiscal = current.flows.fiscal;
    const treasuryBefore = clampMoney(current.treasury);
    const debtBefore = clampMoney(current.debt);
    const taxBase = roundMoney(current.population * definition.fiscal.taxBasePerCapita);
    const taxRate = current.policies.taxRate;
    const revenue = roundMoney(taxBase * taxRate);
    const available = roundMoney(treasuryBefore + revenue);
    const interestRate = definition.fiscal.monthlyInterestRate;
    const interestDue = roundMoney(debtBefore * interestRate);
    const plannedSpending = roundMoney(current.population * current.policies.spendingPerCapita);
    const totalNeed = roundMoney(interestDue + plannedSpending);
    let interestPaid = 0;
    let actualSpending = 0;
    let borrowing = 0;
    let subsidy = 0;
    let financingGap = 0;
    let treasuryAfter = 0;
    let debtAfter = debtBefore;
    if (available >= totalNeed) {
      interestPaid = interestDue;
      actualSpending = plannedSpending;
      treasuryAfter = roundMoney(available - totalNeed);
    } else {
      let shortfall = roundMoney(totalNeed - available);
      if (profile.treasurySubsidy) {
        // Abundant: the sandbox covers the shortfall instead of borrowing.
        subsidy = shortfall;
        shortfall = 0;
      } else {
        const debtLimit = roundMoney(current.population * definition.fiscal.maxDebtPerCapita);
        const headroom = Math.max(0, roundMoney(debtLimit - debtBefore));
        borrowing = Math.min(shortfall, headroom);
        borrowing = roundMoney(borrowing);
        shortfall = roundMoney(shortfall - borrowing);
      }
      let funds = roundMoney(available + borrowing + subsidy);
      interestPaid = roundMoney(Math.min(interestDue, funds));
      funds = roundMoney(funds - interestPaid);
      actualSpending = roundMoney(Math.min(plannedSpending, funds));
      funds = roundMoney(funds - actualSpending);
      treasuryAfter = clampMoney(funds);
      financingGap = roundMoney(Math.max(0, totalNeed - interestPaid - actualSpending));
      debtAfter = clampMoney(debtBefore + borrowing);
    }
    current.treasury = treasuryAfter;
    current.debt = debtAfter;
    Object.assign(fiscal, {
      taxBase,
      taxRate,
      revenue,
      interestRate,
      interestDue,
      interestPaid,
      plannedSpending,
      actualSpending,
      borrowing,
      financingGap,
      sandboxSubsidy: subsidy,
      debtBefore,
      debtAfter,
      treasuryBefore,
      treasuryAfter,
    });
    if (financingGap > 0) {
      addBottleneck(name, {
        code: "financing_gap",
        amount: financingGap,
        message: `${name} could not fund ${financingGap} ${unitSymbol} of interest and spending.`,
      });
    }
  }

  // 6. Flowing resources have no carried stock -----------------------------
  for (const name of polityNames) {
    const current = state.polities[name];
    for (const resource of definition.resources) {
      if (resource.storable) continue;
      const leftover = clampQty(current.stocks[resource.id] ?? 0);
      if (leftover > 0) {
        current.flows.discarded[resource.id] = clampQty((current.flows.discarded[resource.id] ?? 0) + leftover);
        current.stocks[resource.id] = 0;
      }
    }
  }

  // 7. Runtime variables ---------------------------------------------------
  for (const name of polityNames) {
    const current = state.polities[name];
    const computed = computePolityVariables({ definition, polityState: current, tick: tickNumber, applyStockUpdates: true, strict: false });
    current.variables = computed.values;
    for (const error of computed.errors) {
      addBottleneck(name, {
        code: "variable_error",
        message: `Tracked value "${error.variableId}" could not be computed: ${error.message}`,
      });
    }
  }
  // Construction advances after this tick's production (a site being built
  // first produces on the following tick; an expansion keeps its old capacity
  // running until it completes).
  for (const tokenState of Object.values(state.tokens ?? {})) {
    const construction = tokenState.construction;
    if (!construction) continue;
    construction.ticksRemaining = Math.max(0, Math.trunc(construction.ticksRemaining) - 1);
    if (construction.ticksRemaining > 0) continue;
    if (construction.kind === "expand") tokenState.capacity = clampQty(tokenState.capacity + (construction.amount ?? 0));
    else tokenState.capacity = clampQty(construction.targetCapacity ?? tokenState.capacity);
    tokenState.construction = null;
  }
  for (const [tokenId, tokenState] of Object.entries(state.tokens ?? {})) {
    const type = tokenTypes.get(tokenState.type);
    if (!type || !tokenState) continue;
    const computed = computeTokenVariables({ type, tokenState, tick: tickNumber, applyStockUpdates: true, strict: false });
    tokenState.variables = computed.values;
    if (state.polities[tokenState.owner]) {
      for (const error of computed.errors) {
        addBottleneck(tokenState.owner, {
          code: "variable_error",
          token: tokenId,
          message: `Tracked value "${error.variableId}" on ${tokenState.label || type.label} could not be computed: ${error.message}`,
        });
      }
    }
  }

  // 8. Report, events, history --------------------------------------------
  state.ticks = tickNumber;
  state.lastTickDate = tickDate;
  state.lastTick = { date: tickDate, mode: profile.mode, tick: tickNumber, advisory: profile.advisory, enforced: profile.enforced };
  const events = [];
  if (!profile.advisory) {
    outer: for (const name of polityNames) {
      for (const entry of state.polities[name].bottlenecks) {
        if (entry.advisory) continue;
        if (events.length >= LIMITS.eventsPerTick) break outer;
        const index = events.length + 1;
        events.push({
          id: `engine-econ-${tickDate.replace(/-/g, "")}-${String(index).padStart(2, "0")}`,
          date: tickDate,
          round: round === null || round === undefined ? null : round,
          source: "economy",
          kind: "engine",
          category: "economy",
          title: eventTitle(entry.code),
          description: entry.message,
          polity: entry.polity,
          code: entry.code,
          ...(entry.resource ? { resource: entry.resource } : {}),
          ...(entry.sector ? { sector: entry.sector } : {}),
          ...(entry.amount === undefined ? {} : { amount: entry.amount }),
        });
      }
    }
  }
  const snapshot = {
    date: tickDate,
    tick: tickNumber,
    mode: profile.mode,
    polities: Object.fromEntries(polityNames.map((name) => {
      const current = state.polities[name];
      return [name, {
        stocks: { ...current.stocks },
        treasury: current.treasury,
        debt: current.debt,
        variables: { ...current.variables },
      }];
    })),
  };
  state.history = [...state.history, snapshot].slice(-LIMITS.history);
  const report = {
    date: tickDate,
    tick: tickNumber,
    mode: profile.mode,
    advisory: profile.advisory,
    enforced: profile.enforced,
    profile: profileSummary(profile),
    unit: definition.unit,
    rejectedCommands,
    polities: Object.fromEntries(polityNames.map((name) => {
      const current = state.polities[name];
      return [name, {
        population: current.population,
        stocks: { ...current.stocks },
        treasury: current.treasury,
        debt: current.debt,
        variables: { ...current.variables },
        flows: JSON.parse(JSON.stringify(current.flows)),
        bottlenecks: current.bottlenecks.map((entry) => ({ ...entry })),
      }];
    })),
    events,
    tokens: JSON.parse(JSON.stringify(state.tokens ?? {})),
  };
  return { state, report, events };
};
