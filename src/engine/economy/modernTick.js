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
  LIMITS,
  cleanText,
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
import { emptyLineLast, emptyModernPolity } from "./modernState.js";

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
    const activeOfficeTokens = [];
    for (const [tokenId, tokenState] of Object.entries(state.tokens ?? {})) {
      const type = tokenTypes.get(tokenState.type);
      if (!type || tokenState.owner !== name) continue;
      if (!isActiveSite(tokenState)) continue;
      if (type.role === "source" || type.role === "transform" || type.role === "welfare") {
        tokenUnits.push({ tokenId, tokenState, type, label: tokenState.label || type.label });
      } else if (type.role === "factory") {
        activeFactoryTokens.push({ tokenId, tokenState, type });
      } else if (type.role === "office") {
        activeOfficeTokens.push({ tokenId, tokenState, type });
      }
    }
    // Higher priority first (descending), stable by token id.
    tokenUnits.sort((left, right) => (right.type.priority - left.type.priority) || byTokenId(left, right));
    activeFactoryTokens.sort(byTokenId);
    activeOfficeTokens.sort(byTokenId);

    // 2a. Resource, processing and welfare tokens: reserve labour in priority
    // order. Reserve caps source capacity; stocks are not touched in planning.
    let plannedTokenWorkers = 0;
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
      const laborPerCapacity = type.laborPerCapacity * profile.laborRequirementMultiplier;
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
      unit.plan = {
        plannedCapacity,
        plannedWorkers,
        lostToReserve: clampQty(lostToReserve),
        lostToLabor: clampQty(lostToLabor),
        reserveLimited,
        yieldPerCapacity,
      };
    }

    // 2b. Factory pool and production-line allocations.
    const factoryCapacityRaw = activeFactoryTokens.reduce((sum, unit) => sum + clampQty(unit.tokenState.capacity), 0);
    const factoryCapacity = clampQty(factoryCapacityRaw);
    const eligibleLineIds = Object.keys(modernState.lines).filter((lineId) => modernState.lines[lineId]?.polity === name).sort();
    const allocatedIC = eligibleLineIds.reduce((sum, lineId) => {
      const line = modernState.lines[lineId];
      return sum + (Number.isFinite(Number(line.icAllocated)) ? Math.max(0, Number(line.icAllocated)) : 0);
    }, 0);
    let capacityScale = 1;
    if (allocatedIC > factoryCapacity) {
      capacityScale = factoryCapacity > 0 ? factoryCapacity / allocatedIC : 0;
      const lostToCapacity = roundQty(allocatedIC - factoryCapacity);
      addBottleneck(name, {
        code: "factory_capacity",
        amount: lostToCapacity,
        message: `${name}: production lines asked for ${lostToCapacity} IC/day more than the ${factoryCapacity} IC/day factories provide.`,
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

    // 2c. Offices: housing, office jobs and GDP/tax.
    const officeCapacityRaw = activeOfficeTokens.reduce((sum, unit) => sum + clampQty(unit.tokenState.capacity), 0);
    const officeCapacity = clampQty(officeCapacityRaw);
    const housingCapacity = clampQty(officeCapacity * modern.peoplePerOfficeCapacity);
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

    // 3a. Source, transform and welfare tokens in priority order.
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

    // 3c. Offices record their assigned office-worker share; no inputs in v1.
    for (const unit of activeOfficeTokens) {
      const row = unit.tokenState.flows;
      const capacity = clampQty(unit.tokenState.capacity);
      row.capacity = capacity;
      row.capacityUsed = capacity;
      row.laborUsed = officeCapacity > 0 ? clampQty(officeWorkers * (capacity / officeCapacity)) : 0;
      row.output = 0;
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
