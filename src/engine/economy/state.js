/*! Open Megalomania — fork engine: world.economy state, invariants and runtime variables, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// Mutable ledger state: stocks, treasury, debt, policies, last flows,
// bottlenecks, runtime variable values and compact bounded history. State is
// plain JSON, deterministic and self-describing (`definitionId`). No timestamps
// or random ids are minted here; the caller supplies the game date.
import {
  ECONOMY_STATE_VERSION,
  EconomyDefinitionError,
  ID_PATTERN,
  LIMITS,
  MONEY_DECIMALS,
  QUANTITY_DECIMALS,
  clamp,
  cleanText,
  isFiniteNumber,
  isRecord,
  roundMoney,
  roundQty,
} from "./schema.js";
import { normalizeEconomyDefinition } from "./definitions.js";
import { computePolityVariables, computeTokenVariables } from "./context.js";
import { createModernState, normalizeModernState } from "./modernState.js";

const emptyFlowMap = (resources) => Object.fromEntries(resources.map((resource) => [resource.id, 0]));

export const emptyFlows = (definition) => ({
  production: Object.fromEntries((definition.sectors ?? []).map((sector) => [sector.id, {
    capacity: 0,
    capacityUsed: 0,
    output: 0,
    inputs: Object.fromEntries((sector.inputs ?? []).map((input) => [input.resource, 0])),
    laborUsed: 0,
    lostToLabor: 0,
    lostToInputs: Object.fromEntries((sector.inputs ?? []).map((input) => [input.resource, 0])),
  }])),
  output: emptyFlowMap(definition.resources ?? []),
  consumed: emptyFlowMap(definition.resources ?? []),
  demand: emptyFlowMap(definition.resources ?? []),
  supplied: emptyFlowMap(definition.resources ?? []),
  unmet: emptyFlowMap(definition.resources ?? []),
  import: emptyFlowMap(definition.resources ?? []),
  export: emptyFlowMap(definition.resources ?? []),
  discarded: emptyFlowMap(definition.resources ?? []),
  sandboxTopUp: emptyFlowMap(definition.resources ?? []),
  labor: { available: 0, used: 0 },
  fiscal: {
    taxBase: 0,
    taxRate: 0,
    revenue: 0,
    interestRate: 0,
    interestDue: 0,
    interestPaid: 0,
    plannedSpending: 0,
    actualSpending: 0,
    borrowing: 0,
    financingGap: 0,
    sandboxSubsidy: 0,
    debtBefore: 0,
    debtAfter: 0,
    treasuryBefore: 0,
    treasuryAfter: 0,
  },
  trade: { spend: 0, income: 0 },
});

// A map-bound token's per-tick flows, mirroring a sector production row plus a
// reserve-limited field for extractive sources.
export const emptyTokenFlows = (type) => ({
  capacity: 0,
  capacityUsed: 0,
  output: 0,
  inputs: Object.fromEntries((type?.inputs ?? []).map((input) => [input.resource, 0])),
  laborUsed: 0,
  lostToLabor: 0,
  lostToInputs: Object.fromEntries((type?.inputs ?? []).map((input) => [input.resource, 0])),
  lostToReserve: 0,
});

const tokenTypeById = (definition) => new Map((definition.tokens?.types ?? []).map((type) => [type.id, type]));

const emptyTokenState = (definition, instance) => {
  const types = tokenTypeById(definition);
  const type = types.get(instance.type);
  const tokenState = {
    owner: instance.owner || "",
    explicitOwner: Boolean(instance.owner),
    type: instance.type,
    label: instance.label || type?.label || instance.type,
    region: instance.region,
    links: [...(instance.links ?? [])],
    capacity: roundQty(instance.capacity ?? 0),
    ...(instance.reserve === undefined ? {} : { reserve: roundQty(instance.reserve) }),
    construction: null,
    variables: {},
    flows: emptyTokenFlows(type),
  };
  for (const variable of type?.variables ?? []) {
    if (variable.kind === "stock") {
      tokenState.variables[variable.id] = instance.variables?.[variable.id] ?? variable.initial ?? 0;
    }
  }
  const computed = computeTokenVariables({ type, tokenState, tick: 0, applyStockUpdates: false, strict: false });
  for (const variable of type?.variables ?? []) {
    if (tokenState.variables[variable.id] === undefined) tokenState.variables[variable.id] = computed.values[variable.id] ?? variable.initial ?? 0;
  }
  return tokenState;
};

const normalizeConstruction = (raw, types, currentTypeId) => {
  if (!isRecord(raw)) return null;
  const kind = cleanText(raw.kind);
  if (kind !== "build" && kind !== "expand" && kind !== "retool") return null;
  const totalTicks = Math.trunc(numberIn(raw.totalTicks, 0, 120));
  const ticksRemaining = Math.trunc(numberIn(raw.ticksRemaining, 0, 120, totalTicks));
  const construction = {
    kind,
    totalTicks,
    ticksRemaining,
    cost: roundMoney(numberIn(raw.cost, 0, LIMITS.maxMoney)),
  };
  if (kind === "expand") {
    construction.amount = roundQty(numberIn(raw.amount, 0, LIMITS.maxAmount));
  } else {
    const targetType = cleanText(raw.targetType) || currentTypeId;
    if (!types.has(targetType)) return null;
    construction.targetType = targetType;
    construction.targetCapacity = roundQty(numberIn(raw.targetCapacity, 0, LIMITS.maxAmount));
  }
  return construction;
};

const initialPolityState = (definition, polity) => {
  const state = {
    population: polity.population,
    stocks: Object.fromEntries(definition.resources.map((resource) => [resource.id, roundQty(polity.stocks[resource.id] ?? 0)])),
    treasury: roundMoney(polity.treasury ?? 0),
    debt: roundMoney(polity.debt ?? 0),
    policies: {
      taxRate: polity.policies.taxRate,
      spendingPerCapita: polity.policies.spendingPerCapita,
    },
    variables: {},
    flows: emptyFlows(definition),
    bottlenecks: [],
  };
  state.variables = computePolityVariables({ definition, polityState: state, tick: 0, applyStockUpdates: false, strict: true }).values;
  return state;
};

export const createEconomyState = (definitionInput, { startDate = "" } = {}) => {
  const definition = normalizeEconomyDefinition(definitionInput);
  const state = {
    version: ECONOMY_STATE_VERSION,
    definitionId: definition.id,
    definitionVersion: definition.version,
    startedAt: cleanText(startDate),
    lastTickDate: "",
    carryDays: 0,
    ticks: 0,
    lastCommittedKey: "",
    polities: {},
    lastTick: null,
    history: [],
  };
  for (const polity of definition.polities) state.polities[polity.polity] = initialPolityState(definition, polity);
  state.tokens = {};
  for (const instance of definition.tokens?.instances ?? []) state.tokens[instance.id] = emptyTokenState(definition, instance);
  if (definition.modern) state.modern = createModernState(definition);
  return state;
};

const finiteOr = (value, fallback = 0) => (isFiniteNumber(Number(value)) ? Number(value) : fallback);
const numberIn = (value, min, max, fallback = 0) => clamp(finiteOr(value, fallback), min, max);

const normalizeFlowMap = (raw, resources, { max = LIMITS.maxAmount } = {}) => {
  const source = isRecord(raw) ? raw : {};
  return Object.fromEntries(resources.map((resource) => [resource.id, numberIn(source[resource.id], 0, max, 0)]));
};

const normalizeTokenFlows = (raw, type) => {
  const base = emptyTokenFlows(type);
  if (!isRecord(raw)) return base;
  return {
    capacity: numberIn(raw.capacity, 0, LIMITS.maxAmount),
    capacityUsed: numberIn(raw.capacityUsed, 0, LIMITS.maxAmount),
    output: numberIn(raw.output, 0, LIMITS.maxAmount),
    inputs: Object.fromEntries((type?.inputs ?? []).map((input) => [input.resource, numberIn(raw.inputs?.[input.resource], 0, LIMITS.maxAmount)])),
    laborUsed: numberIn(raw.laborUsed, 0, LIMITS.maxAmount),
    lostToLabor: numberIn(raw.lostToLabor, 0, LIMITS.maxAmount),
    lostToInputs: Object.fromEntries((type?.inputs ?? []).map((input) => [input.resource, numberIn(raw.lostToInputs?.[input.resource], 0, LIMITS.maxAmount)])),
    lostToReserve: numberIn(raw.lostToReserve, 0, LIMITS.maxAmount),
  };
};

const normalizeFlows = (raw, definition) => {
  const base = emptyFlows(definition);
  if (!isRecord(raw)) return base;
  const production = isRecord(raw.production) ? raw.production : {};
  for (const sector of definition.sectors) {
    const row = isRecord(production[sector.id]) ? production[sector.id] : {};
    base.production[sector.id] = {
      capacity: numberIn(row.capacity, 0, LIMITS.maxAmount),
      capacityUsed: numberIn(row.capacityUsed, 0, LIMITS.maxAmount),
      output: numberIn(row.output, 0, LIMITS.maxAmount),
      inputs: Object.fromEntries(sector.inputs.map((input) => [input.resource, numberIn(row.inputs?.[input.resource], 0, LIMITS.maxAmount)])),
      laborUsed: numberIn(row.laborUsed, 0, LIMITS.maxAmount),
      lostToLabor: numberIn(row.lostToLabor, 0, LIMITS.maxAmount),
      lostToInputs: Object.fromEntries(sector.inputs.map((input) => [input.resource, numberIn(row.lostToInputs?.[input.resource], 0, LIMITS.maxAmount)])),
    };
  }
  for (const key of ["output", "consumed", "demand", "supplied", "unmet", "import", "export", "discarded", "sandboxTopUp"]) {
    base[key] = normalizeFlowMap(raw[key], definition.resources);
  }
  base.labor = {
    available: numberIn(raw.labor?.available, 0, LIMITS.maxAmount),
    used: numberIn(raw.labor?.used, 0, LIMITS.maxAmount),
  };
  const fiscal = isRecord(raw.fiscal) ? raw.fiscal : {};
  const fiscalKeys = [
    "taxBase", "taxRate", "revenue", "interestRate", "interestDue", "interestPaid",
    "plannedSpending", "actualSpending", "borrowing", "financingGap", "sandboxSubsidy",
    "debtBefore", "debtAfter", "treasuryBefore", "treasuryAfter",
  ];
  for (const key of fiscalKeys) base.fiscal[key] = numberIn(fiscal[key], 0, LIMITS.maxAmount);
  base.trade = {
    spend: numberIn(raw.trade?.spend, 0, LIMITS.maxAmount),
    income: numberIn(raw.trade?.income, 0, LIMITS.maxAmount),
  };
  return base;
};

const normalizeBottlenecks = (raw) => {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, LIMITS.bottlenecksPerPolity).map((entry) => {
    const item = isRecord(entry) ? entry : {};
    return {
      code: cleanText(item.code).slice(0, 48) || "note",
      message: cleanText(item.message).slice(0, 360),
      polity: cleanText(item.polity).slice(0, LIMITS.polityChars),
      advisory: item.advisory === true,
      ...(Number.isFinite(Number(item.amount)) ? { amount: numberIn(item.amount, 0, LIMITS.maxAmount) } : {}),
      ...(item.resource ? { resource: cleanText(item.resource).slice(0, 48) } : {}),
      ...(item.sector ? { sector: cleanText(item.sector).slice(0, 48) } : {}),
      ...(item.token ? { token: cleanText(item.token).slice(0, 48) } : {}),
      ...(item.line ? { line: cleanText(item.line).slice(0, 48) } : {}),
      ...(item.construction ? { construction: cleanText(item.construction).slice(0, 48) } : {}),
    };
  });
};

const normalizeHistory = (raw, definition) => {
  if (!Array.isArray(raw)) return [];
  const kept = raw.slice(-LIMITS.history);
  return kept.filter((entry) => isRecord(entry)).map((entry) => {
    const polities = {};
    for (const polity of definition.polities) {
      const row = isRecord(entry.polities?.[polity.polity]) ? entry.polities[polity.polity] : {};
      polities[polity.polity] = {
        stocks: Object.fromEntries(definition.resources.map((resource) => [resource.id, numberIn(row.stocks?.[resource.id], 0, LIMITS.maxAmount)])),
        treasury: roundMoney(numberIn(row.treasury, 0, LIMITS.maxMoney)),
        debt: roundMoney(numberIn(row.debt, 0, LIMITS.maxMoney)),
        variables: Object.fromEntries(definition.variables.filter((variable) => isFiniteNumber(Number(row.variables?.[variable.id]))).map((variable) => [variable.id, numberIn(row.variables[variable.id], -LIMITS.maxAmount, LIMITS.maxAmount)])),
        // Modern welfare growth changes population; keep it in the history
        // sample when present so legacy snapshots stay byte-compatible.
        ...(isFiniteNumber(Number(row.population)) ? { population: roundQty(numberIn(row.population, 0, LIMITS.maxPopulation)) } : {}),
      };
    }
    return {
      date: cleanText(entry.date).slice(0, 10),
      tick: Math.trunc(numberIn(entry.tick, 0, 1e9)),
      mode: cleanText(entry.mode).slice(0, 20),
      polities,
    };
  });
};

export const normalizeEconomyState = (raw, definitionInput, { startDate = "" } = {}) => {
  const definition = normalizeEconomyDefinition(definitionInput);
  if (raw === undefined || raw === null) return createEconomyState(definition, { startDate });
  if (!isRecord(raw)) throw new EconomyDefinitionError("world.economy must be an object.");
  if (Number(raw.version) !== ECONOMY_STATE_VERSION) {
    throw new EconomyDefinitionError(`Unsupported economy state version "${raw.version}".`);
  }
  if (cleanText(raw.definitionId) !== definition.id) {
    throw new EconomyDefinitionError(`world.economy belongs to definition "${raw.definitionId}", not "${definition.id}".`);
  }
  const state = {
    version: ECONOMY_STATE_VERSION,
    definitionId: definition.id,
    definitionVersion: definition.version,
    startedAt: cleanText(raw.startedAt || startDate),
    lastTickDate: cleanText(raw.lastTickDate).slice(0, 10),
    carryDays: Math.trunc(numberIn(raw.carryDays, 0, 29)),
    ticks: Math.trunc(numberIn(raw.ticks, 0, 1e9)),
    lastCommittedKey: cleanText(raw.lastCommittedKey).slice(0, 240),
    polities: {},
    tokens: {},
    lastTick: isRecord(raw.lastTick) ? {
      date: cleanText(raw.lastTick.date).slice(0, 10),
      mode: cleanText(raw.lastTick.mode).slice(0, 20),
      tick: Math.trunc(numberIn(raw.lastTick.tick, 0, 1e9)),
      advisory: raw.lastTick.advisory === true,
      enforced: raw.lastTick.enforced !== false,
    } : null,
    history: normalizeHistory(raw.history, definition),
  };
  for (const polity of definition.polities) {
    const rawPolity = isRecord(raw.polities?.[polity.polity]) ? raw.polities[polity.polity] : {};
    const initial = initialPolityState(definition, polity);
    const merged = {
      // The modern economy grows population through welfare coverage, so the
      // saved value wins (clamped); legacy states keep the definition value.
      population: definition.modern
        ? roundQty(numberIn(rawPolity.population, 1, LIMITS.maxPopulation, polity.population))
        : polity.population,
      stocks: {},
      treasury: roundMoney(numberIn(rawPolity.treasury, 0, LIMITS.maxMoney, initial.treasury)),
      debt: roundMoney(numberIn(rawPolity.debt, 0, LIMITS.maxMoney, initial.debt)),
      policies: {
        taxRate: numberIn(rawPolity.policies?.taxRate, 0, 1, initial.policies.taxRate),
        spendingPerCapita: numberIn(rawPolity.policies?.spendingPerCapita, 0, LIMITS.maxAmount, initial.policies.spendingPerCapita),
      },
      variables: {},
      flows: normalizeFlows(rawPolity.flows, definition),
      bottlenecks: normalizeBottlenecks(rawPolity.bottlenecks),
    };
    for (const resource of definition.resources) {
      const saved = rawPolity.stocks?.[resource.id];
      merged.stocks[resource.id] = roundQty(numberIn(saved, 0, LIMITS.maxAmount, initial.stocks[resource.id] ?? 0));
    }
    // Runtime variables: keep saved finite values (clamped); a stock the save
    // does not know yet starts at its declared initial; derived companions are
    // recomputed only when missing.
    const savedVariables = isRecord(rawPolity.variables) ? rawPolity.variables : {};
    for (const variable of definition.variables) {
      const min = Number.isFinite(variable.min) ? variable.min : -LIMITS.maxAmount;
      const max = Number.isFinite(variable.max) ? variable.max : LIMITS.maxAmount;
      if (isFiniteNumber(Number(savedVariables[variable.id]))) {
        merged.variables[variable.id] = numberIn(savedVariables[variable.id], min, max, 0);
      }
    }
    const computed = computePolityVariables({ definition, polityState: merged, tick: state.ticks, applyStockUpdates: false, strict: false });
    for (const variable of definition.variables) {
      if (merged.variables[variable.id] === undefined) merged.variables[variable.id] = computed.values[variable.id] ?? variable.initial ?? 0;
    }
    state.polities[polity.polity] = merged;
  }
  const types = tokenTypeById(definition);
  const definitionInstances = new Map((definition.tokens?.instances ?? []).map((instance) => [instance.id, instance]));
  const hasTokenRecord = isRecord(raw.tokens);
  const rawTokens = hasTokenRecord ? raw.tokens : {};
  // Once a state carries a `tokens` record it is authoritative: a token absent
  // from it was removed (demolition, capture destruction, combat) and must not
  // be re-created from the definition's starting instances. Only a pre-token
  // save (no `tokens` key at all) is seeded from `definition.tokens.instances`.
  const tokenIds = (hasTokenRecord ? Object.keys(rawTokens) : [...definitionInstances.keys()]).slice(0, LIMITS.tokens);
  for (const tokenId of tokenIds) {
    const instance = definitionInstances.get(tokenId) || null;
    if (!instance && !ID_PATTERN.test(tokenId)) continue;
    const rawToken = isRecord(rawTokens[tokenId]) ? rawTokens[tokenId] : {};
    const hasRaw = isRecord(rawTokens[tokenId]);
    const typeId = cleanText(rawToken.type) || instance?.type || "";
    const type = types.get(typeId);
    if (!type) continue;
    let region;
    let label;
    let explicitOwner;
    let seedOwner;
    let initialCapacity;
    let initialReserve;
    let links;
    if (instance) {
      region = instance.region;
      label = instance.label || type.label;
      // An instance with an owner is explicitly owned; a capture (or any
      // earlier explicit ownership recorded on the saved token) stays explicit
      // even when the starting instance itself omitted `owner`.
      explicitOwner = Boolean(instance.owner) || rawToken.explicitOwner === true;
      seedOwner = instance.owner || "";
      initialCapacity = instance.capacity ?? 0;
      initialReserve = instance.reserve;
      links = instance.links ?? [];
    } else {
      region = cleanText(rawToken.region);
      if (!region || region.length > LIMITS.regionIdChars) continue;
      label = cleanText(rawToken.label).slice(0, LIMITS.labelChars) || type.label;
      explicitOwner = rawToken.explicitOwner === true;
      seedOwner = explicitOwner ? cleanText(rawToken.owner).slice(0, LIMITS.polityChars) : "";
      if (seedOwner && !definition.polities.some((polity) => polity.polity === seedOwner)) continue;
      initialCapacity = 0;
      initialReserve = undefined;
      links = Array.isArray(rawToken.links) ? rawToken.links.filter((link) => typeof link === "string" && ID_PATTERN.test(link)).slice(0, LIMITS.tokenLinks) : [];
    }
    const initial = emptyTokenState(definition, {
      type: type.id, label, region, owner: seedOwner, capacity: initialCapacity,
      ...(initialReserve === undefined ? {} : { reserve: initialReserve }), links,
    });
    const hasReserve = type.role === "source" && (hasRaw ? rawToken.reserve !== undefined : instance?.reserve !== undefined);
    // War rules: an occupied building stays with its owner and records the
    // foreign controller holding the region. Omitted when empty.
    const occupiedBy = cleanText(rawToken.occupiedBy).slice(0, LIMITS.polityChars);
    // Stage 3 control rights: a captured/explicitly controlled token records its
    // controller (and who captured it). Preserved across saves, forecast
    // normalization and the next tick, so an enclave token whose owner is the
    // captor still operates for the captor while the region controller is the
    // defender. Omitted when empty.
    const controller = cleanText(rawToken.controller).slice(0, LIMITS.polityChars);
    const capturedBy = cleanText(rawToken.capturedBy).slice(0, LIMITS.polityChars);
    const merged = {
      owner: cleanText(rawToken.owner).slice(0, LIMITS.polityChars) || initial.owner,
      explicitOwner,
      type: type.id,
      label,
      region,
      links: [...links],
      capacity: roundQty(numberIn(rawToken.capacity, 0, LIMITS.maxAmount, initial.capacity)),
      ...(hasReserve ? { reserve: roundQty(numberIn(rawToken.reserve, 0, LIMITS.maxAmount, initial.reserve ?? 0)) } : {}),
      ...(occupiedBy ? { occupiedBy } : {}),
      ...(controller ? { controller } : {}),
      ...(capturedBy ? { capturedBy } : {}),
      construction: normalizeConstruction(rawToken.construction, types, type.id),
      variables: {},
      flows: normalizeTokenFlows(rawToken.flows, type),
    };
    const savedVariables = isRecord(rawToken.variables) ? rawToken.variables : {};
    for (const variable of type.variables ?? []) {
      const min = Number.isFinite(variable.min) ? variable.min : -LIMITS.maxAmount;
      const max = Number.isFinite(variable.max) ? variable.max : LIMITS.maxAmount;
      if (isFiniteNumber(Number(savedVariables[variable.id]))) {
        merged.variables[variable.id] = numberIn(savedVariables[variable.id], min, max, 0);
      }
    }
    const computed = computeTokenVariables({ type, tokenState: merged, tick: state.ticks, applyStockUpdates: false, strict: false });
    for (const variable of type.variables ?? []) {
      if (merged.variables[variable.id] === undefined) merged.variables[variable.id] = computed.values[variable.id] ?? variable.initial ?? 0;
    }
    state.tokens[tokenId] = merged;
  }
  if (definition.modern) state.modern = normalizeModernState(raw.modern, definition, { tokenIds: new Set(Object.keys(state.tokens)) });
  return state;
};

// Add a runtime variable after the game has started (section 4.7). The new
// stock starts at the current date with its declared initial value; a derived
// companion computes immediately from the current ledger state. Earlier
// history stays untouched; values are recorded from this date onward.
export const addRuntimeVariable = (definitionInput, stateInput, variableInput, { date = "", round = null, mapFacts = null } = {}) => {
  const definition = normalizeEconomyDefinition(definitionInput, { mapFacts });
  const state = normalizeEconomyState(stateInput, definition);
  const addedDate = cleanText(date || state.lastTickDate || state.startedAt);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(addedDate)) {
    throw new EconomyDefinitionError("Adding a runtime variable needs a current game date (YYYY-MM-DD).");
  }
  const raw = isRecord(variableInput) ? { ...variableInput } : {};
  if (raw.id && definition.variables.some((variable) => variable.id === raw.id)) {
    throw new EconomyDefinitionError(`Runtime variable "${raw.id}" already exists.`);
  }
  const nextDefinitionRaw = {
    ...definition,
    profiles: definition.profiles,
    variables: [
      ...definition.variables.map((variable) => ({
        id: variable.id,
        label: variable.label,
        kind: variable.kind,
        unit: variable.unit,
        ...(variable.kind === "stock" ? { initial: variable.initial, ...(variable.update ? { update: variable.update } : {}) } : { formula: variable.formula }),
        ...(variable.min === undefined ? {} : { bounds: { ...(variable.min === undefined ? {} : { min: variable.min }), ...(variable.max === undefined ? {} : { max: variable.max }) } }),
        ...(variable.addedDate ? { addedDate: variable.addedDate } : {}),
        ...(variable.addedRound === undefined ? {} : { addedRound: variable.addedRound }),
        provenance: variable.provenance,
      })),
      { ...raw, addedDate, ...(round === null || round === undefined ? {} : { addedRound: round }), provenance: raw.provenance ?? "runtime" },
    ],
  };
  const nextDefinition = normalizeEconomyDefinition(nextDefinitionRaw, { mapFacts });
  const nextState = {
    ...state,
    polities: Object.fromEntries(Object.entries(state.polities).map(([name, polity]) => [name, { ...polity }])),
    tokens: Object.fromEntries(Object.entries(state.tokens ?? {}).map(([id, token]) => [id, { ...token, variables: { ...token.variables }, flows: { ...token.flows } }])),
  };
  for (const polity of nextDefinition.polities) {
    const polityState = nextState.polities[polity.polity];
    const computed = computePolityVariables({
      definition: nextDefinition,
      polityState: { ...polityState, variables: { ...polityState.variables } },
      tick: state.ticks,
      applyStockUpdates: false,
      strict: true,
    });
    polityState.variables = { ...polityState.variables, [raw.id]: computed.values[raw.id] };
    // A derived companion added after the stock computes immediately; any
    // derived variable depending on the new one updates in the same pass.
    for (const variable of nextDefinition.variables) {
      if (variable.kind === "derived" && computed.values[variable.id] !== undefined) {
        polityState.variables[variable.id] = computed.values[variable.id];
      }
    }
  }
  return { definition: nextDefinition, state: nextState };
};

export const cloneEconomyState = (state) => JSON.parse(JSON.stringify(state));

export const deriveMoney = (value) => roundMoney(value);
export const deriveQty = (value) => roundQty(value);
export { MONEY_DECIMALS, QUANTITY_DECIMALS };
