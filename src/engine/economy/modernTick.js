/*! Open Megalomania — fork engine: deterministic modern industrial tick, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// One whole-month tick of the modern industrial economy. Pure: no DOM, no
// fetch, no AI, no clock, no randomness. The order is fixed (contract 1.4):
//
//   1. apply validated commands (policies, site construction, line commands)
//   2. plan the workforce: priority-staffed resource/welfare tokens, the
//      factory pool and production-line IC, offices / housing / GDP, payroll
//      need, interest, borrowing headroom and the funded ratio
//   3. execute tokens with the funded ratio: source/transform/welfare first,
//      then the factory pool (inputs such as electricity limit its capacity),
//      offices record their assigned worker share
//   4. execute production lines: retool countdown, input-limited work,
//      efficiency ramp, serial progress and stockpile/resource output
//   5. welfare coverage and population growth, capped by housing
//   6. fiscal reconciliation: interest, payroll, borrowing, financing gap
//   7. runtime variables, construction advancement, token variables
//   8. events, history and report (with report.modern = state.modern)
//
// Everything is data-driven: resources, equipment, token types, polities and
// constants come from the scenario definition; no name is hard-coded here.
import {
  ID_PATTERN,
  LIMITS,
  cleanText,
  isFiniteNumber,
  isRecord,
  profileSummary,
  resolveLedgerProfile,
  roundMoney,
  roundQty,
} from "./schema.js";
import { emptyFlows, emptyTokenFlows, normalizeEconomyState } from "./state.js";
import { applyLedgerCommands, validateLedgerCommands } from "./commands.js";
import { computePolityVariables, computeTokenVariables } from "./context.js";
import { gdpPerPersonFor } from "./modernDefinition.js";
import { constructionTargetICDays, emptyConstructionLast, emptyLineLast, emptyModernPolity, seedTokenVariables } from "./modernState.js";

const clampMoney = (value) => roundMoney(Math.max(0, Math.min(LIMITS.maxMoney, value)));
const clampQty = (value) => roundQty(Math.max(0, Math.min(LIMITS.maxAmount, value)));
const EPSILON = 1e-9;

// A single line cannot deliver more than this many units in one tick; the
// remainder of its progress stays banked for later ticks.
const MAX_LINE_UNITS_PER_TICK = 1000000;

const eventTitle = (code) => {
  switch (code) {
    case "shortage": return "Ledger shortage";
    case "financing_gap": return "Ledger financing gap";
    case "input_shortage": return "Ledger input shortage";
    case "labor_shortage": return "Ledger labour shortage";
    case "command_rejected": return "Ledger order rejected";
    case "variable_error": return "Ledger variable error";
    case "factory_capacity": return "Ledger factory limit";
    case "payroll_shortage": return "Ledger payroll shortfall";
    case "equipment_shortage": return "Ledger equipment limit";
    case "construction_shortage": return "Ledger construction limit";
    case "construction_complete": return "Construction complete";
    case "construction_lost": return "Ledger construction lost";
    case "welfare_shortfall": return "Ledger welfare shortfall";
    default: return "Ledger notice";
  }
};

// Tokens under build/retool construction produce nothing; an expanding site
// keeps its old capacity running until the new capacity completes.
const isActiveSite = (tokenState) => !tokenState.construction || tokenState.construction.kind === "expand";

const byTokenId = (left, right) => (left.tokenId < right.tokenId ? -1 : left.tokenId > right.tokenId ? 1 : 0);

export const tickModernEconomy = ({
  definition,
  state: stateInput,
  mapFacts,
  mode = "constrained",
  date = "",
  commands = [],
  round = null,
} = {}) => {
  const state = normalizeEconomyState(stateInput, definition);
  const profile = resolveLedgerProfile(mode, definition);
  const tickDate = cleanText(date) || state.lastTickDate || state.startedAt;
  const tickNumber = state.ticks + 1;
  const modern = definition.modern;
  const polityNames = definition.polities.map((polity) => polity.polity);
  const modernState = state.modern;
  const unitSymbol = definition.unit.symbol || definition.unit.label;
  const resourceById = new Map(definition.resources.map((resource) => [resource.id, resource]));
  const tokenTypes = new Map((definition.tokens?.types ?? []).map((type) => [type.id, type]));
  const equipmentById = new Map((modern.equipment ?? []).map((item) => [item.id, item]));
  const workDaysPerTick = modern.workDaysPerTick;
  const workersPerIC = modern.workersPerIC;
  const efficiencyStart = modern.efficiencyStart;
  const efficiencyGain = modern.efficiencyGainPerTick;
  // Completion records collected in construction order for the end-of-tick
  // native "Construction complete" events.
  const completions = [];
  // State normalization drops expand/retool projects whose target token no
  // longer exists (the target is required to be in state.tokens). Detect those
  // drops from the raw input so the tick can report them as lost jobs.
  const lostConstructions = [];
  if (isRecord(stateInput) && isRecord(stateInput.modern) && isRecord(stateInput.modern.constructions)) {
    for (const [projectId, rawProject] of Object.entries(stateInput.modern.constructions)) {
      if (!isRecord(rawProject)) continue;
      const kind = cleanText(rawProject.kind) || "build";
      if (kind !== "expand" && kind !== "retool") continue;
      if (isRecord(state.modern.constructions) && isRecord(state.modern.constructions[projectId])) continue;
      if (!ID_PATTERN.test(projectId)) continue;
      const polityName = cleanText(rawProject.polity);
      if (!definition.polities.some((entry) => entry.polity === polityName)) continue;
      const targetType = tokenTypes.get(cleanText(rawProject.tokenType));
      if (!targetType || !isRecord(targetType.construction)) continue;
      const targetTokenId = cleanText(rawProject.tokenId);
      if (!ID_PATTERN.test(targetTokenId)) continue;
      if (isRecord(state.tokens) && isRecord(state.tokens[targetTokenId])) continue;
      const region = cleanText(rawProject.region);
      if (!region || region.length > LIMITS.regionIdChars) continue;
      const rawCapacity = Number(rawProject.capacity);
      if (typeof rawProject.capacity === "boolean" || !isFiniteNumber(rawCapacity) || !(rawCapacity > 0)) continue;
      lostConstructions.push({ id: projectId, polity: polityName, tokenId: targetTokenId });
    }
  }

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
  // Player orders queued in state.modern.pendingOrders are one-shot commands
  // applied at the start of the next tick, ahead of explicit turn commands;
  // the queue is cleared in the resulting state once the tick has applied it.
  const pendingOrders = Array.isArray(modernState.pendingOrders) ? modernState.pendingOrders : [];
  const explicitCommands = Array.isArray(commands) ? commands : [];
  const effectiveCommands = [...pendingOrders, ...explicitCommands];
  const { commands: acceptedCommands, rejected: rejectedCommands } = validateLedgerCommands(effectiveCommands, definition, { state, mapFacts });
  applyLedgerCommands(state, acceptedCommands, { definition });
  modernState.pendingOrders = [];
  for (const rejection of rejectedCommands) {
    const raw = effectiveCommands[rejection.index] ?? null;
    const polityName = isRecord(raw) ? cleanText(raw.polity) : "";
    if (state.polities[polityName]) {
      addBottleneck(polityName, {
        code: "command_rejected",
        message: `Order rejected: ${rejection.reason}.`,
      });
    }
  }

  // Resolve ownership (following the land unless explicitly owned) and reset
  // per-token flows before planning.
  for (const tokenState of Object.values(state.tokens ?? {})) {
    const type = tokenTypes.get(tokenState.type);
    if (!type || !tokenState) continue;
    tokenState.flows = emptyTokenFlows(type);
    tokenState.owner = tokenState.explicitOwner === true ? tokenState.owner : (mapFacts.regions?.[tokenState.region]?.owner || "");
  }

  // Per-polity planning and execution. Polities do not trade in v1, so each
  // one runs the full plan -> execute -> welfare -> fiscal sequence in order.
  for (const polity of definition.polities) {
    const name = polity.polity;
    const current = state.polities[name];
    const flows = current.flows;
    const modernRow = emptyModernPolity(definition, name);
    // Equipment stockpiles persist across ticks; everything else is refreshed.
    modernRow.stockpile = { ...(modernState.polities[name]?.stockpile ?? modernRow.stockpile) };

    const gdpPerPerson = gdpPerPersonFor(modern, name);
    const monthlyWage = (modern.wageShare * gdpPerPerson) / 12;

    // 2. Workforce plan ----------------------------------------------------
    const workforce = clampQty(current.population * definition.labor.participation);
    flows.labor.available = workforce;
    let remainingLabor = workforce;

    const tokenUnits = [];
    const activeFactoryTokens = [];
    for (const [tokenId, tokenState] of Object.entries(state.tokens ?? {})) {
      const type = tokenTypes.get(tokenState.type);
      if (!type || tokenState.owner !== name) continue;
      if (!isActiveSite(tokenState)) continue;
      if (type.role === "factory") {
        activeFactoryTokens.push({ tokenId, tokenState, type });
      } else {
        // One consumer list for every non-factory role: source, transform,
        // welfare and office tokens consume inputs and produce outputs in
        // priority order.
        tokenUnits.push({ tokenId, tokenState, type, label: tokenState.label || type.label });
      }
    }
    // Higher priority first (descending), stable by token id.
    tokenUnits.sort((left, right) => (right.type.priority - left.type.priority) || byTokenId(left, right));
    activeFactoryTokens.sort(byTokenId);
    const officeUnits = tokenUnits.filter((unit) => unit.type.role === "office");

    // 2a. Token consumers (source, transform, welfare and office) in priority
    // order. Reserve caps source capacity; labour is reserved in the same
    // order. A virtual-stock pass then limits each consumer's *usable* capacity
    // by the inputs available to it, consumes those inputs and adds any output
    // (e.g. power -> electricity) for later consumers. Stocks are not touched.
    const virtualStocks = Object.fromEntries(definition.resources.map((resource) => [resource.id, Math.max(0, Number(current.stocks[resource.id] ?? 0))]));
    let plannedTokenWorkers = 0;
    let officeUsableCapacityRaw = 0;
    for (const unit of tokenUnits) {
      const { type, tokenState } = unit;
      const row = tokenState.flows;
      const capacity = clampQty(tokenState.capacity);
      row.capacity = capacity;
      const reserveLimited = type.role === "source" && tokenState.reserve !== undefined;
      const yieldPerCapacity = type.outputPerCapacity * profile.outputMultiplier;
      let capAfterReserve = capacity;
      let lostToReserve = 0;
      if (reserveLimited && yieldPerCapacity > 0) {
        const maxByReserve = Math.max(0, tokenState.reserve) / yieldPerCapacity;
        if (maxByReserve < capAfterReserve) {
          lostToReserve = capAfterReserve - maxByReserve;
          capAfterReserve = maxByReserve;
        }
      }
      capAfterReserve = clampQty(capAfterReserve);
      // Offices only join the generic input pass: their workers come from the
      // residual workforce after cost-centre staffing (office workers below),
      // never from a per-capacity labour reservation.
      const laborPerCapacity = type.role === "office" ? 0 : type.laborPerCapacity * profile.laborRequirementMultiplier;
      let plannedCapacity = capAfterReserve;
      let lostToLabor = 0;
      if (laborPerCapacity > 0) {
        const maxByLabor = remainingLabor / laborPerCapacity;
        if (maxByLabor < plannedCapacity) {
          lostToLabor = plannedCapacity - maxByLabor;
          plannedCapacity = maxByLabor;
        }
      }
      plannedCapacity = clampQty(Math.max(0, plannedCapacity));
      const plannedWorkers = clampQty(plannedCapacity * laborPerCapacity);
      remainingLabor = Math.max(0, remainingLabor - plannedWorkers);
      plannedTokenWorkers += plannedWorkers;
      row.lostToReserve = clampQty(lostToReserve);
      row.lostToLabor = clampQty(lostToLabor);
      // Generic inputs: capacity is input-limited by the virtual stock, in
      // declared input order.
      let usableCapacity = plannedCapacity;
      let bindingResource = "";
      let bindingRatio = Infinity;
      for (const input of type.inputs) {
        const needPerCapacity = input.perCapacity * profile.inputRequirementMultiplier;
        if (!(needPerCapacity > 0)) continue;
        const virtualStock = Math.max(0, virtualStocks[input.resource] ?? 0);
        const maxByInput = virtualStock / needPerCapacity;
        if (maxByInput < usableCapacity) {
          const ratio = plannedCapacity > 0 ? maxByInput / plannedCapacity : 0;
          if (ratio < bindingRatio) {
            bindingRatio = ratio;
            bindingResource = input.resource;
          }
          usableCapacity = maxByInput;
        }
      }
      usableCapacity = clampQty(Math.max(0, usableCapacity));
      for (const input of type.inputs) {
        const needPerCapacity = input.perCapacity * profile.inputRequirementMultiplier;
        if (!(needPerCapacity > 0) || usableCapacity <= 0) continue;
        const consumed = clampQty(usableCapacity * needPerCapacity);
        if (consumed <= 0) continue;
        virtualStocks[input.resource] = Math.max(0, (virtualStocks[input.resource] ?? 0) - consumed);
      }
      const virtualOutput = clampQty(usableCapacity * type.outputPerCapacity * profile.outputMultiplier);
      if (virtualOutput > 0 && type.output) {
        virtualStocks[type.output] = (virtualStocks[type.output] ?? 0) + virtualOutput;
      }
      if (type.role === "office") officeUsableCapacityRaw += usableCapacity;
      unit.plan = {
        plannedCapacity,
        usableCapacity,
        plannedWorkers,
        lostToReserve: clampQty(lostToReserve),
        lostToLabor: clampQty(lostToLabor),
        reserveLimited,
        yieldPerCapacity,
        bindingResource,
      };
    }

    // 2b. Factory pool and shared allocations: production lines and
    // construction projects compete for the same factories' IC/day.
    const factoryCapacityRaw = activeFactoryTokens.reduce((sum, unit) => sum + clampQty(unit.tokenState.capacity), 0);
    const factoryCapacity = clampQty(factoryCapacityRaw);
    const eligibleLineIds = Object.keys(modernState.lines).filter((lineId) => modernState.lines[lineId]?.polity === name).sort();
    const eligibleConstructionIds = Object.keys(modernState.constructions ?? {})
      .filter((projectId) => modernState.constructions[projectId]?.polity === name)
      .sort();
    const allocatedOf = (value) => (Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0);
    const lineAllocatedIC = eligibleLineIds.reduce((sum, lineId) => {
      const line = modernState.lines[lineId];
      return sum + allocatedOf(line.icAllocated);
    }, 0);
    const constructionAllocatedIC = eligibleConstructionIds.reduce((sum, projectId) => {
      const project = modernState.constructions[projectId];
      return sum + allocatedOf(project.icAllocated);
    }, 0);
    const allocatedIC = lineAllocatedIC + constructionAllocatedIC;
    let capacityScale = 1;
    if (allocatedIC > factoryCapacity) {
      capacityScale = factoryCapacity > 0 ? factoryCapacity / allocatedIC : 0;
      const lostToCapacity = roundQty(allocatedIC - factoryCapacity);
      addBottleneck(name, {
        code: "factory_capacity",
        amount: lostToCapacity,
        message: `${name}: production lines and construction asked for ${lostToCapacity} IC/day more than the ${factoryCapacity} IC/day factories provide.`,
      });
    }
    const plannedICBeforeLabor = allocatedIC * capacityScale;
    const factoryWorkersNeeded = plannedICBeforeLabor * workersPerIC;
    let laborScale = 1;
    if (factoryWorkersNeeded > remainingLabor) {
      laborScale = factoryWorkersNeeded > 0 ? remainingLabor / factoryWorkersNeeded : 1;
      const lostToLabor = roundQty(plannedICBeforeLabor * (1 - laborScale));
      addBottleneck(name, {
        code: "labor_shortage",
        amount: lostToLabor,
        message: `${name}: factories lost ${lostToLabor} IC/day for want of labour.`,
      });
    }
    const plannedICTotal = plannedICBeforeLabor * laborScale;
    const factoryWorkersPlanned = plannedICTotal * workersPerIC;
    remainingLabor = Math.max(0, remainingLabor - factoryWorkersPlanned);
    const factoryLostToLaborPool = Math.max(0, plannedICBeforeLabor - plannedICTotal);

    // Complete the plan with the factory pool's virtual input consumption
    // (pool-level inputs are consumed after the token pass at execution).
    const factoryThetaPlan = factoryCapacity > 0 ? Math.min(1, plannedICTotal / factoryCapacity) : 0;
    if (factoryThetaPlan > 0) {
      for (const unit of activeFactoryTokens) {
        const capacity = clampQty(unit.tokenState.capacity);
        for (const input of unit.type.inputs) {
          const needPerCapacity = input.perCapacity * profile.inputRequirementMultiplier;
          if (!(needPerCapacity > 0)) continue;
          const consumed = clampQty(needPerCapacity * capacity * factoryThetaPlan);
          if (consumed <= 0) continue;
          virtualStocks[input.resource] = Math.max(0, (virtualStocks[input.resource] ?? 0) - consumed);
        }
      }
    }

    // 2c. Offices: input-limited (usable) capacity gives housing, office jobs
    // and GDP/tax. A city whose power is cut cannot house or employ its full
    // capacity.
    const officeUsableCapacity = clampQty(officeUsableCapacityRaw);
    const housingCapacity = clampQty(officeUsableCapacity * modern.peoplePerOfficeCapacity);
    const officeWorkers = clampQty(Math.min(remainingLabor, housingCapacity));
    const plannedCostCentreWorkers = plannedTokenWorkers + factoryWorkersPlanned;

    const gdpMonthly = roundMoney((officeWorkers * gdpPerPerson) / 12);
    const taxRate = current.policies.taxRate;
    const taxRevenue = roundMoney(gdpMonthly * taxRate);
    const treasuryBefore = clampMoney(current.treasury);
    const debtBefore = clampMoney(current.debt);
    const available = roundMoney(treasuryBefore + taxRevenue);
    const interestRate = definition.fiscal.monthlyInterestRate;
    const interestDue = roundMoney(debtBefore * interestRate);
    const headroom = clampMoney(Math.max(0, definition.fiscal.maxDebtPerCapita * current.population - debtBefore));
    const payrollFull = roundMoney(plannedCostCentreWorkers * monthlyWage);

    // Funded ratio: how much of the full-staff payroll the treasury, this
    // month's tax revenue and borrowing headroom can cover after interest.
    let fundedRatio;
    if (payrollFull <= 0) {
      fundedRatio = 1;
    } else if (available >= roundMoney(payrollFull + interestDue)) {
      fundedRatio = 1;
    } else if (profile.treasurySubsidy) {
      fundedRatio = 1;
    } else {
      const shortfall = Math.max(0, roundMoney(payrollFull + interestDue - available));
      const borrowable = Math.min(headroom, shortfall);
      fundedRatio = Math.max(0, Math.min(1, (available + borrowable - interestDue) / payrollFull));
      if (fundedRatio > 1 - 1e-9) fundedRatio = 1;
    }

    // 3. Execute tokens ----------------------------------------------------
    let tokenActualWorkers = 0;
    let welfareCoveredRaw = 0;
    let welfareFullRaw = 0;

    // 3a. Token consumers (source, transform, welfare and office) in priority
    // order against real stocks.
    for (const unit of tokenUnits) {
      const { type, tokenState, tokenId, label } = unit;
      const row = tokenState.flows;
      const plan = unit.plan;
      row.capacity = clampQty(tokenState.capacity);
      row.lostToReserve = plan.lostToReserve;
      row.lostToLabor = plan.lostToLabor;
      if (row.lostToLabor > 0) {
        addBottleneck(name, {
          code: "labor_shortage",
          sector: type.id,
          token: tokenId,
          amount: row.lostToLabor,
          message: `${name}: ${label} lost ${row.lostToLabor} capacity for want of labour.`,
        });
      }
      if (type.role === "office") {
        // Offices are not scaled by the funded ratio: their usable capacity is
        // the plan's input-limited capacity, then real stocks may cap it (the
        // plan's tax/housing estimate does not move with a funding shortfall).
        const baseCapacity = clampQty(plan.plannedCapacity);
        let realUsable = baseCapacity;
        let realBinding = "";
        let realBindingRatio = Infinity;
        for (const input of type.inputs) {
          const needPerCapacity = input.perCapacity * profile.inputRequirementMultiplier;
          if (!(needPerCapacity > 0)) continue;
          const availableStock = Math.max(0, current.stocks[input.resource] ?? 0);
          const maxByInput = availableStock / needPerCapacity;
          if (maxByInput < baseCapacity) {
            const lost = clampQty(baseCapacity - maxByInput);
            if (lost > 0) row.lostToInputs[input.resource] = Math.max(row.lostToInputs[input.resource] ?? 0, lost);
            const ratio = baseCapacity > 0 ? maxByInput / baseCapacity : 0;
            if (ratio < realBindingRatio) {
              realBindingRatio = ratio;
              realBinding = input.resource;
            }
          }
          if (maxByInput < realUsable) realUsable = maxByInput;
        }
        realUsable = clampQty(Math.max(0, realUsable));
        const capacityUsed = clampQty(Math.min(realUsable, plan.usableCapacity));
        row.capacityUsed = capacityUsed;
        row.output = 0;
        if (capacityUsed + EPSILON < baseCapacity) {
          const totalLost = clampQty(baseCapacity - capacityUsed);
          const bindingResource = plan.usableCapacity + EPSILON < realUsable
            ? (plan.bindingResource || realBinding)
            : (realBinding || plan.bindingResource);
          if (bindingResource) {
            row.lostToInputs[bindingResource] = Math.max(row.lostToInputs[bindingResource] ?? 0, totalLost);
            const resource = resourceById.get(bindingResource);
            addBottleneck(name, {
              code: "input_shortage",
              resource: bindingResource,
              sector: type.id,
              token: tokenId,
              amount: totalLost,
              message: `${name}: ${label} lost ${totalLost} capacity for want of ${resource?.label ?? bindingResource}.`,
            });
          }
        }
        for (const input of type.inputs) {
          const needPerCapacity = input.perCapacity * profile.inputRequirementMultiplier;
          if (!(needPerCapacity > 0)) continue;
          const consumed = clampQty(capacityUsed * needPerCapacity);
          if (consumed <= 0) continue;
          current.stocks[input.resource] = clampQty((current.stocks[input.resource] ?? 0) - consumed);
          row.inputs[input.resource] = consumed;
          flows.consumed[input.resource] = clampQty((flows.consumed[input.resource] ?? 0) + consumed);
        }
        continue;
      }
      // Effective capacity: planned (reserve- and labour-limited) capacity
      // scaled by how much of the payroll the polity can actually fund.
      let effectiveCapacity = clampQty(plan.plannedCapacity * fundedRatio);
      if (plan.reserveLimited && plan.yieldPerCapacity > 0) {
        const maxByReserve = Math.max(0, tokenState.reserve) / plan.yieldPerCapacity;
        if (maxByReserve < effectiveCapacity) effectiveCapacity = clampQty(maxByReserve);
      }
      let usedCapacity = effectiveCapacity;
      for (const input of type.inputs) {
        const needPerCapacity = input.perCapacity * profile.inputRequirementMultiplier;
        if (needPerCapacity <= 0) continue;
        const availableStock = current.stocks[input.resource] ?? 0;
        const maxByInput = availableStock / needPerCapacity;
        if (maxByInput < usedCapacity) {
          const lost = clampQty(usedCapacity - maxByInput);
          row.lostToInputs[input.resource] = lost;
          usedCapacity = maxByInput;
          const resource = resourceById.get(input.resource);
          addBottleneck(name, {
            code: "input_shortage",
            resource: input.resource,
            sector: type.id,
            token: tokenId,
            amount: lost,
            message: `${name}: ${label} lost ${lost} capacity for want of ${resource?.label ?? input.resource}.`,
          });
        }
      }
      const capacityUsed = clampQty(Math.max(0, usedCapacity));
      row.capacityUsed = capacityUsed;
      for (const input of type.inputs) {
        const needPerCapacity = input.perCapacity * profile.inputRequirementMultiplier;
        if (needPerCapacity <= 0) continue;
        const consumed = clampQty(capacityUsed * needPerCapacity);
        if (consumed <= 0) continue;
        current.stocks[input.resource] = clampQty((current.stocks[input.resource] ?? 0) - consumed);
        row.inputs[input.resource] = consumed;
        flows.consumed[input.resource] = clampQty((flows.consumed[input.resource] ?? 0) + consumed);
      }
      const laborPerCapacity = type.laborPerCapacity * profile.laborRequirementMultiplier;
      const workersUsed = clampQty(capacityUsed * laborPerCapacity);
      row.laborUsed = workersUsed;
      tokenActualWorkers += workersUsed;
      const produced = clampQty(capacityUsed * type.outputPerCapacity * profile.outputMultiplier);
      row.output = produced;
      if (produced > 0 && type.output) {
        current.stocks[type.output] = clampQty((current.stocks[type.output] ?? 0) + produced);
        flows.output[type.output] = clampQty((flows.output[type.output] ?? 0) + produced);
        if (plan.reserveLimited) tokenState.reserve = clampQty(Math.max(0, tokenState.reserve - produced));
      }
      if (type.role === "welfare") {
        welfareCoveredRaw += capacityUsed * modern.welfareCoveragePerToken;
        welfareFullRaw += clampQty(tokenState.capacity) * modern.welfareCoveragePerToken;
      }
    }

    // 3b. Factory pool: capacity actually staffed and powered. Factory tokens
    // share the pool; each records its proportional capacity, power draw and
    // workers. Factory inputs (e.g. electricity) are drawn from polity stock.
    let factoryActualCapacity = 0;
    let factoryActualWorkers = 0;
    for (const unit of activeFactoryTokens) {
      const row = unit.tokenState.flows;
      const capacity = clampQty(unit.tokenState.capacity);
      const share = factoryCapacity > 0 ? capacity / factoryCapacity : 0;
      row.capacity = capacity;
      row.capacityUsed = 0;
      row.laborUsed = 0;
      row.output = 0;
      row.lostToLabor = clampQty(factoryLostToLaborPool * share);
    }
    if (activeFactoryTokens.length > 0 && factoryCapacity > 0) {
      const theta0 = plannedICTotal > 0 ? Math.min(1, (plannedICTotal * fundedRatio) / factoryCapacity) : 0;
      let theta = theta0;
      const needFull = {};
      const lostByResource = {};
      if (theta > 0) {
        for (const unit of activeFactoryTokens) {
          for (const input of unit.type.inputs) {
            const need = input.perCapacity * profile.inputRequirementMultiplier * clampQty(unit.tokenState.capacity);
            if (need <= 0) continue;
            needFull[input.resource] = (needFull[input.resource] ?? 0) + need;
          }
        }
        for (const [resourceId, fullNeed] of Object.entries(needFull)) {
          const need = fullNeed * theta;
          if (need <= 0) continue;
          const availableStock = current.stocks[resourceId] ?? 0;
          if (availableStock < need) {
            const ratioInput = Math.max(0, availableStock / need);
            lostByResource[resourceId] = factoryCapacity * theta * (1 - ratioInput);
            theta *= ratioInput;
          }
        }
      }
      factoryActualCapacity = clampQty(factoryCapacity * theta);
      factoryActualWorkers = clampQty(factoryActualCapacity * workersPerIC);
      for (const unit of activeFactoryTokens) {
        const row = unit.tokenState.flows;
        const capacity = clampQty(unit.tokenState.capacity);
        const share = capacity / factoryCapacity;
        row.capacityUsed = clampQty(factoryActualCapacity * share);
        row.laborUsed = clampQty(factoryActualWorkers * share);
        for (const [resourceId, lostPool] of Object.entries(lostByResource)) {
          const lostShare = clampQty(lostPool * share);
          if (lostShare <= 0) continue;
          row.lostToInputs[resourceId] = lostShare;
          const resource = resourceById.get(resourceId);
          addBottleneck(name, {
            code: "input_shortage",
            resource: resourceId,
            sector: unit.type.id,
            token: unit.tokenId,
            amount: lostShare,
            message: `${name}: ${unit.tokenState.label || unit.type.label} lost ${lostShare} capacity for want of ${resource?.label ?? resourceId}.`,
          });
        }
        for (const input of unit.type.inputs) {
          const needPerCapacity = input.perCapacity * profile.inputRequirementMultiplier;
          if (needPerCapacity <= 0 || theta <= 0) continue;
          const consumed = clampQty(needPerCapacity * capacity * theta);
          if (consumed > 0) row.inputs[input.resource] = consumed;
        }
      }
      if (theta > 0) {
        for (const [resourceId, fullNeed] of Object.entries(needFull)) {
          const consumed = clampQty(fullNeed * theta);
          if (consumed <= 0) continue;
          current.stocks[resourceId] = clampQty((current.stocks[resourceId] ?? 0) - consumed);
          flows.consumed[resourceId] = clampQty((flows.consumed[resourceId] ?? 0) + consumed);
        }
      }
    }

    // 3c. Offices record their assigned office-worker share, distributed over
    // their input-limited (usable) capacity.
    for (const unit of officeUnits) {
      const row = unit.tokenState.flows;
      row.laborUsed = officeUsableCapacity > 0
        ? clampQty(officeWorkers * (Math.min(unit.plan.usableCapacity, clampQty(unit.tokenState.capacity)) / officeUsableCapacity))
        : 0;
    }

    // 4. Production lines --------------------------------------------------
    for (const lineId of eligibleLineIds) {
      const line = modernState.lines[lineId];
      if (!line) continue;
      // Defensive: a pending product with no retool ticks left switches now.
      if (line.pendingProduct && line.retoolTicksRemaining <= 0) {
        line.product = line.pendingProduct;
        line.pendingProduct = "";
        line.efficiency = efficiencyStart;
        line.progressICDays = 0;
      }
      const equipment = equipmentById.get(line.product);
      if (!equipment) continue;
      const lineEffectiveIC = allocatedIC > 0 && factoryActualCapacity > 0
        ? factoryActualCapacity * (line.icAllocated / allocatedIC)
        : 0;
      const staffedWorkers = clampQty(lineEffectiveIC * workersPerIC);
      const last = emptyLineLast(equipment);
      // Factory staff are paid while the pool is staffed, even while a line
      // retools or pauses; `workers`/`payroll` is this line's staffed share.
      last.workers = staffedWorkers;
      last.payroll = roundMoney(staffedWorkers * monthlyWage);
      line.last = last;

      if (line.retoolTicksRemaining > 0) {
        line.retoolTicksRemaining = Math.max(0, Math.trunc(line.retoolTicksRemaining) - 1);
        if (line.retoolTicksRemaining === 0 && line.pendingProduct) {
          line.product = line.pendingProduct;
          line.pendingProduct = "";
          line.efficiency = efficiencyStart;
          line.progressICDays = 0;
        }
        line.status = line.retoolTicksRemaining > 0 ? "retooling" : "paused";
        continue;
      }

      const potentialICDays = Math.max(0, lineEffectiveIC * Math.min(1, Math.max(0, line.efficiency)) * workDaysPerTick);
      let workICDays = potentialICDays;
      let bindingResource = "";
      let bindingRatio = Infinity;
      for (const [resourceId, amount] of Object.entries(equipment.inputs)) {
        const rate = amount / equipment.icDays;
        if (!(rate > 0)) continue;
        const stock = current.stocks[resourceId] ?? 0;
        const maxByInput = stock / rate;
        if (maxByInput < workICDays) {
          const ratio = potentialICDays > 0 ? maxByInput / potentialICDays : 0;
          workICDays = maxByInput;
          if (ratio < bindingRatio) {
            bindingRatio = ratio;
            bindingResource = resourceId;
          }
        }
      }
      workICDays = clampQty(Math.max(0, workICDays));
      if (potentialICDays > 0 && workICDays + EPSILON < potentialICDays) {
        const lost = roundQty(Math.max(0, potentialICDays - workICDays));
        const resource = resourceById.get(bindingResource);
        addBottleneck(name, {
          code: "equipment_shortage",
          line: lineId,
          ...(bindingResource ? { resource: bindingResource } : {}),
          amount: lost,
          message: `${name}: line ${lineId} lost ${lost} IC-days for want of ${resource?.label ?? "inputs"}.`,
        });
      }
      for (const [resourceId, amount] of Object.entries(equipment.inputs)) {
        const rate = amount / equipment.icDays;
        if (!(rate > 0) || workICDays <= 0) continue;
        const consumed = clampQty(workICDays * rate);
        if (consumed <= 0) continue;
        current.stocks[resourceId] = clampQty((current.stocks[resourceId] ?? 0) - consumed);
        flows.consumed[resourceId] = clampQty((flows.consumed[resourceId] ?? 0) + consumed);
        last.inputs[resourceId] = consumed;
      }
      let units = 0;
      if (workICDays > 0) {
        line.progressICDays = clampQty(line.progressICDays + workICDays);
        units = Math.floor((line.progressICDays + EPSILON) / equipment.icDays);
        if (!Number.isFinite(units) || units < 0) units = 0;
        if (units > MAX_LINE_UNITS_PER_TICK) units = MAX_LINE_UNITS_PER_TICK;
        if (units > 0) {
          line.progressICDays = roundQty(Math.max(0, line.progressICDays - units * equipment.icDays));
          if (equipment.outputKind === "resource") {
            const outputResource = equipment.outputResource;
            current.stocks[outputResource] = clampQty((current.stocks[outputResource] ?? 0) + units);
            flows.output[outputResource] = clampQty((flows.output[outputResource] ?? 0) + units);
            last.outputResource = outputResource;
          } else {
            modernRow.stockpile[equipment.id] = clampQty((modernRow.stockpile[equipment.id] ?? 0) + units);
            last.outputResource = equipment.id;
          }
          last.outputUnits = units;
        }
      }
      last.workICDays = workICDays;
      line.last = last;
      line.status = workICDays > 0 ? "active" : "paused";
      // Ramp after work; round so 0.58 + 0.08 reads as 0.66 in state/reports.
      line.efficiency = Math.min(1, roundQty(line.efficiency + efficiencyGain));
    }

    // 4b. Construction projects: after production lines, in stable project-id
    // order, sharing the same factory actual capacity. Work is limited by the
    // construction recipe's materials; completion creates or modifies the token.
    for (const lost of lostConstructions) {
      if (lost.polity !== name) continue;
      addBottleneck(name, {
        code: "construction_lost",
        construction: lost.id,
        message: `${name}: construction ${lost.id} lost its target site ${lost.tokenId}, which no longer exists.`,
      });
    }
    const constructions = modernState.constructions;
    for (const projectId of eligibleConstructionIds) {
      const project = isRecord(constructions) ? constructions[projectId] : null;
      if (!project) continue;
      const type = tokenTypes.get(project.tokenType);
      const recipe = type?.construction;
      if (!type || !recipe) continue;
      const projectEffectiveIC = allocatedIC > 0 && factoryActualCapacity > 0
        ? factoryActualCapacity * (allocatedOf(project.icAllocated) / allocatedIC)
        : 0;
      const staffedWorkers = clampQty(projectEffectiveIC * workersPerIC);
      const last = emptyConstructionLast(type);
      last.workers = staffedWorkers;
      last.payroll = roundMoney(staffedWorkers * monthlyWage);
      project.last = last;
      const targetICDays = constructionTargetICDays(type, project.capacity);
      const remainingICDays = Math.max(0, targetICDays - project.progressICDays);
      const efficiency = Math.min(1, Math.max(0, Number(project.efficiency) || 0));
      const potentialICDays = clampQty(Math.max(0, Math.min(
        remainingICDays,
        projectEffectiveIC * efficiency * workDaysPerTick,
      )));
      let workICDays = potentialICDays;
      let bindingResource = "";
      let bindingRatio = Infinity;
      for (const input of recipe.inputs) {
        const rate = input.perCapacity / recipe.icDaysPerCapacity;
        if (!(rate > 0)) continue;
        const stock = Math.max(0, current.stocks[input.resource] ?? 0);
        const maxByInput = stock / rate;
        if (maxByInput < workICDays) {
          const ratio = potentialICDays > 0 ? maxByInput / potentialICDays : 0;
          workICDays = maxByInput;
          if (ratio < bindingRatio) {
            bindingRatio = ratio;
            bindingResource = input.resource;
          }
        }
      }
      workICDays = clampQty(Math.max(0, workICDays));
      if (potentialICDays > 0 && workICDays + EPSILON < potentialICDays) {
        const lost = roundQty(Math.max(0, potentialICDays - workICDays));
        const resource = resourceById.get(bindingResource);
        addBottleneck(name, {
          code: "construction_shortage",
          construction: projectId,
          ...(bindingResource ? { resource: bindingResource } : {}),
          amount: lost,
          message: `${name}: construction ${projectId} lost ${lost} IC-days for want of ${resource?.label ?? "inputs"}.`,
        });
      }
      for (const input of recipe.inputs) {
        const rate = input.perCapacity / recipe.icDaysPerCapacity;
        if (!(rate > 0) || workICDays <= 0) continue;
        const consumed = clampQty(workICDays * rate);
        if (consumed <= 0) continue;
        current.stocks[input.resource] = clampQty((current.stocks[input.resource] ?? 0) - consumed);
        flows.consumed[input.resource] = clampQty((flows.consumed[input.resource] ?? 0) + consumed);
        last.inputs[input.resource] = consumed;
      }
      last.workICDays = workICDays;
      project.last = last;
      if (workICDays > 0) {
        project.progressICDays = clampQty(Math.min(targetICDays, project.progressICDays + workICDays));
      }
      if (project.progressICDays + EPSILON >= targetICDays) {
        const projectKind = project.kind === "expand" || project.kind === "retool" ? project.kind : "build";
        const completionLabel = project.label || type.label || type.id;
        if (projectKind === "build") {
          // Complete: the built site appears at tokenId and produces from the
          // following tick. Sources follow the land they sit on; buildings stay
          // with the polity that built them.
          const owner = type.role === "source" ? "" : project.polity;
          const derivedReserve = type.role === "source"
            ? (recipe.reservePerCapacity !== undefined
              ? roundQty(clampQty(project.capacity * recipe.reservePerCapacity))
              : (project.reserve === undefined ? undefined : roundQty(project.reserve)))
            : undefined;
          const tokenState = {
            owner,
            explicitOwner: type.role !== "source",
            type: type.id,
            label: project.label || type.label,
            region: project.region,
            links: [],
            capacity: roundQty(project.capacity),
            ...(derivedReserve === undefined ? {} : { reserve: derivedReserve }),
            construction: null,
            variables: {},
            flows: emptyTokenFlows(type),
          };
          seedTokenVariables(type, tokenState);
          if (!isRecord(state.tokens)) state.tokens = {};
          state.tokens[project.tokenId] = tokenState;
          delete constructions[projectId];
          completions.push({ polity: name, projectId, label: tokenState.label, region: project.region });
          continue;
        }
        // Expand/retool: the target token must still exist and still belong to
        // the ordering polity; otherwise the job is lost with no effect.
        const targetToken = isRecord(state.tokens) ? state.tokens[project.tokenId] : null;
        if (!isRecord(targetToken) || targetToken.owner !== project.polity) {
          delete constructions[projectId];
          addBottleneck(name, {
            code: "construction_lost",
            construction: projectId,
            message: isRecord(targetToken)
              ? `${name}: construction ${projectId} lost its target site ${project.tokenId}, which is no longer owned by ${name}.`
              : `${name}: construction ${projectId} lost its target site ${project.tokenId}, which no longer exists.`,
          });
          continue;
        }
        if (projectKind === "expand") {
          // Same target id, type, label, region, reserve and ownership; only
          // capacity grows. The site keeps running at its old capacity until
          // the following tick.
          targetToken.capacity = clampQty((Number(targetToken.capacity) || 0) + project.capacity);
        } else {
          // Retool: switch type, capacity, label and reserve (derived for a
          // source, removed otherwise) and reset variables/flows to the new
          // type. Ownership, region and links are preserved.
          targetToken.type = type.id;
          targetToken.capacity = clampQty(project.capacity);
          targetToken.label = project.label || type.label;
          let nextReserve;
          if (type.role === "source") {
            const projectReserve = Number(project.reserve);
            if (project.reserve !== undefined && project.reserve !== null && project.reserve !== "" && isFiniteNumber(projectReserve)) {
              nextReserve = roundQty(clampQty(projectReserve));
            } else if (recipe.reservePerCapacity !== undefined) {
              nextReserve = roundQty(clampQty(project.capacity * recipe.reservePerCapacity));
            }
          }
          if (nextReserve !== undefined) targetToken.reserve = nextReserve;
          else delete targetToken.reserve;
          targetToken.variables = {};
          seedTokenVariables(type, targetToken);
          targetToken.flows = emptyTokenFlows(type);
          targetToken.construction = null;
        }
        delete constructions[projectId];
        completions.push({ polity: name, projectId, label: completionLabel, region: project.region });
        continue;
      }
      if (workICDays > 0) {
        project.efficiency = Math.min(1, roundQty(project.efficiency + efficiencyGain));
        project.status = "active";
      } else {
        // Zero allocation or exhausted materials: pause, consuming nothing and
        // keeping progress/efficiency for when the project can work again.
        project.status = "paused";
      }
    }

    // Cost-centre workers actually used and the payroll actually earned.
    const actualCostCentreWorkers = clampQty(tokenActualWorkers + factoryActualWorkers);
    const payrollPaid = roundMoney(actualCostCentreWorkers * monthlyWage);
    flows.labor.used = actualCostCentreWorkers;

    // Non-storable resources have no carried stock: after every token and
    // production line has consumed, clear any leftover and record it.
    for (const resource of definition.resources) {
      if (resource.storable) continue;
      const leftover = clampQty(current.stocks[resource.id] ?? 0);
      if (leftover > 0) {
        flows.discarded[resource.id] = clampQty((flows.discarded[resource.id] ?? 0) + leftover);
        current.stocks[resource.id] = 0;
      }
    }

    // 5. Welfare coverage and population growth ----------------------------
    const populationBefore = clampQty(current.population);
    const coveredPeople = clampQty(welfareCoveredRaw);
    const fullWelfarePeople = clampQty(welfareFullRaw);
    const coverage = populationBefore > 0 ? Math.min(1, coveredPeople / populationBefore) : 1;
    const growthRate = modern.baseGrowthRate + modern.welfareGrowthBonus * coverage;
    let populationAfter = populationBefore;
    if (populationBefore < housingCapacity) {
      populationAfter = clampQty(Math.min(housingCapacity, populationBefore * (1 + growthRate)));
    }
    current.population = populationAfter;
    modernRow.welfare = {
      coverage,
      coveredPeople,
      housingCapacity,
      growthRate,
      populationBefore,
      populationAfter,
    };
    if (fullWelfarePeople > 0 && coveredPeople + EPSILON < fullWelfarePeople) {
      const shortfall = roundQty(fullWelfarePeople - coveredPeople);
      addBottleneck(name, {
        code: "welfare_shortfall",
        amount: shortfall,
        message: `${name}: welfare covers ${coveredPeople} of the ${fullWelfarePeople} people its sites could serve.`,
      });
    }

    // 6. Fiscal reconciliation ---------------------------------------------
    const totalNeed = roundMoney(interestDue + payrollPaid);
    let interestPaid = 0;
    let borrowing = 0;
    let subsidy = 0;
    let financingGap = 0;
    let treasuryAfter = 0;
    let debtAfter = clampMoney(debtBefore);
    if (available >= totalNeed) {
      interestPaid = interestDue;
      treasuryAfter = roundMoney(available - totalNeed);
    } else {
      const shortfall = roundMoney(totalNeed - available);
      if (profile.treasurySubsidy) {
        subsidy = shortfall;
        interestPaid = interestDue;
        treasuryAfter = 0;
      } else {
        borrowing = roundMoney(Math.min(shortfall, headroom));
        interestPaid = roundMoney(Math.min(interestDue, available + borrowing));
        financingGap = roundMoney(Math.max(0, interestDue + payrollPaid - available - borrowing));
        treasuryAfter = clampMoney(Math.max(0, roundMoney(available + borrowing - interestPaid - payrollPaid)));
        debtAfter = clampMoney(debtBefore + borrowing);
      }
    }
    current.treasury = treasuryAfter;
    current.debt = debtAfter;
    Object.assign(flows.fiscal, {
      taxBase: gdpMonthly,
      taxRate,
      revenue: taxRevenue,
      interestRate,
      interestDue,
      interestPaid,
      plannedSpending: payrollFull,
      actualSpending: payrollPaid,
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
        message: `${name} could not fund ${financingGap} ${unitSymbol} of interest and payroll.`,
      });
    }
    if (fundedRatio < 1) {
      const shortAmount = roundMoney(Math.max(0, payrollFull - payrollPaid));
      addBottleneck(name, {
        code: "payroll_shortage",
        amount: shortAmount,
        message: `${name}: payroll covered ${roundMoney(payrollPaid)} of ${payrollFull} ${unitSymbol} planned (${Math.round(fundedRatio * 100)}% funded).`,
      });
    }

    // Modern metric row.
    modernRow.officeWorkers = officeWorkers;
    modernRow.costCentreWorkers = actualCostCentreWorkers;
    modernRow.unemployed = clampQty(Math.max(0, workforce - officeWorkers - actualCostCentreWorkers));
    modernRow.gdpMonthly = gdpMonthly;
    modernRow.taxRevenue = taxRevenue;
    modernRow.payroll = payrollPaid;
    modernRow.interest = interestPaid;
    modernRow.borrowing = borrowing;
    modernRow.financingGap = financingGap;
    modernRow.fundedRatio = fundedRatio;
    modernRow.factory = {
      capacityIC: factoryCapacity,
      allocatedIC: roundQty(allocatedIC),
      usedIC: factoryActualCapacity,
      workers: factoryActualWorkers,
    };
    modernState.polities[name] = modernRow;
  }

  // 7. Runtime variables and construction ---------------------------------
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
          ...(entry.line ? { line: entry.line } : {}),
          ...(entry.construction ? { construction: entry.construction } : {}),
          ...(entry.amount === undefined ? {} : { amount: entry.amount }),
        });
      }
    }
    // A completion is a success rather than a bottleneck, so its native events
    // follow the bottleneck-derived ones, in completion order, under the same
    // per-tick event cap. Advisory/shadow ticks emit neither.
    for (const completion of completions) {
      if (events.length >= LIMITS.eventsPerTick) break;
      const index = events.length + 1;
      events.push({
        id: `engine-econ-${tickDate.replace(/-/g, "")}-${String(index).padStart(2, "0")}`,
        date: tickDate,
        round: round === null || round === undefined ? null : round,
        source: "economy",
        kind: "engine",
        category: "economy",
        title: "Construction complete",
        description: `${completion.polity}: ${completion.label} complete${completion.region ? ` in ${completion.region}` : ""}.`,
        polity: completion.polity,
        code: "construction_complete",
        construction: completion.projectId,
      });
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
        population: current.population,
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
    modern: JSON.parse(JSON.stringify(state.modern)),
  };
  return { state, report, events };
};
