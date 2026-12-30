/*! Open Megalomania — fork engine: validated native ledger commands, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// Native policy and site commands: tax/spending rates, and building, expanding
// or retooling map-bound tokens. Commands are bounded, typed and validated
// before a tick sees them; unknown or malformed commands are rejected with a
// reason (a receipt), never half-applied. The model has no write path into
// ledger quantities.
import { ID_PATTERN, LIMITS, cleanText, isFiniteNumber, isRecord, roundMoney, roundQty } from "./schema.js";
import { emptyTokenFlows } from "./state.js";
import { computeTokenVariables } from "./context.js";

export const LEDGER_COMMAND_TYPES = Object.freeze(["setPolicy", "buildToken", "expandToken", "retoolToken"]);

const reject = (index, command, reason) => {
  const type = isRecord(command) ? cleanText(command.type) || "unknown" : "unknown";
  return { index, type, reason };
};

const seedTokenVariables = (type, tokenState) => {
  tokenState.variables = {};
  for (const variable of type.variables ?? []) {
    if (variable.kind === "stock") tokenState.variables[variable.id] = variable.initial ?? 0;
  }
  const computed = computeTokenVariables({ type, tokenState, tick: 0, applyStockUpdates: false, strict: false });
  for (const variable of type.variables ?? []) {
    if (tokenState.variables[variable.id] === undefined) tokenState.variables[variable.id] = computed.values[variable.id] ?? variable.initial ?? 0;
  }
};

// `context` carries the ledger state and MapFacts for site commands. It is
// optional for the M1 setPolicy commands, which keep their original signature.
export const validateLedgerCommands = (commandsInput, definition, { state = null, mapFacts = null } = {}) => {
  if (commandsInput === undefined || commandsInput === null) return { commands: [], rejected: [] };
  if (!Array.isArray(commandsInput)) return { commands: [], rejected: [reject(0, commandsInput, "commands must be an array")] };
  const accepted = [];
  const rejected = [];
  const types = new Map((definition.tokens?.types ?? []).map((type) => [type.id, type]));
  const stateTokens = state?.tokens ?? {};
  const existingIds = new Set([...Object.keys(stateTokens), ...(definition.tokens?.instances ?? []).map((instance) => instance.id)]);
  const batchIds = new Set();
  const batchTokens = new Set();
  const spent = new Map();
  const polityOf = (name) => state?.polities?.[name] ?? null;
  const tokenOwner = (token) => (token?.explicitOwner === true ? token.owner : (mapFacts?.regions?.[token?.region]?.owner || token?.owner || ""));
  const charge = (polity, cost, label) => {
    const rounded = roundMoney(cost);
    if (rounded <= 0) return { ok: true, cost: 0 };
    const available = Number(polityOf(polity)?.treasury ?? 0) - (spent.get(polity) ?? 0);
    if (rounded > available + 1e-9) return { ok: false, cost: rounded, reason: `not enough treasury for ${label} (${rounded} needed, ${roundMoney(Math.max(0, available))} available)` };
    spent.set(polity, (spent.get(polity) ?? 0) + rounded);
    return { ok: true, cost: rounded };
  };
  for (const [index, raw] of commandsInput.slice(0, LIMITS.commands).entries()) {
    if (!isRecord(raw)) {
      rejected.push(reject(index, raw, "command must be an object"));
      continue;
    }
    const type = cleanText(raw.type);
    if (!LEDGER_COMMAND_TYPES.includes(type)) {
      rejected.push(reject(index, raw, `unknown command type "${type || "(empty)"}"`));
      continue;
    }
    const polity = cleanText(raw.polity);
    if (!definition.polities.some((entry) => entry.polity === polity)) {
      rejected.push(reject(index, raw, `unknown polity "${polity}"`));
      continue;
    }
    if (type === "setPolicy") {
      const next = { type, polity };
      if (raw.taxRate !== undefined) {
        if (!isFiniteNumber(Number(raw.taxRate)) || Number(raw.taxRate) < 0 || Number(raw.taxRate) > 1) {
          rejected.push(reject(index, raw, "taxRate must be between 0 and 1"));
          continue;
        }
        next.taxRate = Number(raw.taxRate);
      }
      if (raw.spendingPerCapita !== undefined) {
        if (!isFiniteNumber(Number(raw.spendingPerCapita)) || Number(raw.spendingPerCapita) < 0 || Number(raw.spendingPerCapita) > LIMITS.maxAmount) {
          rejected.push(reject(index, raw, "spendingPerCapita must be a non-negative number"));
          continue;
        }
        next.spendingPerCapita = Number(raw.spendingPerCapita);
      }
      if (next.taxRate === undefined && next.spendingPerCapita === undefined) {
        rejected.push(reject(index, raw, "setPolicy needs taxRate or spendingPerCapita"));
        continue;
      }
      accepted.push(next);
      continue;
    }
    if (!state || !stateTokens) {
      rejected.push(reject(index, raw, "site commands need ledger state"));
      continue;
    }
    if (type === "buildToken") {
      const tokenType = cleanText(raw.tokenType);
      const recipe = types.get(tokenType);
      if (!recipe) {
        rejected.push(reject(index, raw, `unknown token type "${tokenType || "(empty)"}"`));
        continue;
      }
      if (!mapFacts?.regions) {
        rejected.push(reject(index, raw, "site commands need MapFacts to place a token on the map"));
        continue;
      }
      const region = cleanText(raw.region);
      if (!region || !Object.prototype.hasOwnProperty.call(mapFacts.regions, region)) {
        rejected.push(reject(index, raw, `unknown region "${region || "(empty)"}"`));
        continue;
      }
      const capacity = Number(raw.capacity);
      if (!isFiniteNumber(capacity) || capacity <= 0 || capacity > LIMITS.maxAmount) {
        rejected.push(reject(index, raw, "capacity must be a positive finite number"));
        continue;
      }
      let reserve;
      if (raw.reserve !== undefined && raw.reserve !== null && raw.reserve !== "") {
        if (recipe.role !== "source") {
          rejected.push(reject(index, raw, `reserve is only allowed on source tokens; "${tokenType}" is not a source`));
          continue;
        }
        reserve = Number(raw.reserve);
        if (!isFiniteNumber(reserve) || reserve < 0 || reserve > LIMITS.maxAmount) {
          rejected.push(reject(index, raw, "reserve must be a non-negative finite number"));
          continue;
        }
      }
      let id = cleanText(raw.id);
      if (id) {
        if (!ID_PATTERN.test(id)) {
          rejected.push(reject(index, raw, "token id must start with a letter and use only letters, digits, \"_\" or \"-\" (at most 48 characters)"));
          continue;
        }
        if (existingIds.has(id) || batchIds.has(id)) {
          rejected.push(reject(index, raw, `token id "${id}" already exists`));
          continue;
        }
      } else {
        id = "";
        for (let n = 1; n < 100000; n += 1) {
          const candidate = `site-${tokenType.slice(0, 26)}-${n}`.slice(0, 48);
          if (!existingIds.has(candidate) && !batchIds.has(candidate)) { id = candidate; break; }
        }
        if (!id) {
          rejected.push(reject(index, raw, "could not allocate a token id"));
          continue;
        }
      }
      const paid = charge(polity, recipe.buildCost, `${recipe.label} at ${region}`);
      if (!paid.ok) {
        rejected.push(reject(index, raw, paid.reason));
        continue;
      }
      batchIds.add(id);
      const next = {
        type, polity, tokenId: id, tokenType: recipe.id, region, capacity, label: cleanText(raw.label).slice(0, LIMITS.labelChars) || recipe.label,
        buildTicks: recipe.buildTicks, cost: paid.cost, ...(reserve === undefined ? {} : { reserve }),
      };
      accepted.push(next);
      continue;
    }
    if (type === "expandToken") {
      const tokenId = cleanText(raw.tokenId);
      const token = stateTokens[tokenId];
      if (!token) {
        rejected.push(reject(index, raw, `unknown token "${tokenId || "(empty)"}"`));
        continue;
      }
      if (tokenOwner(token) !== polity) {
        rejected.push(reject(index, raw, `token "${tokenId}" is not owned by "${polity}"`));
        continue;
      }
      if (token.construction || batchTokens.has(tokenId)) {
        rejected.push(reject(index, raw, `token "${tokenId}" already has construction in progress`));
        continue;
      }
      const recipe = types.get(token.type);
      if (!recipe) {
        rejected.push(reject(index, raw, `token "${tokenId}" has an unknown type`));
        continue;
      }
      const amount = Number(raw.amount);
      if (!isFiniteNumber(amount) || amount <= 0 || amount > LIMITS.maxAmount) {
        rejected.push(reject(index, raw, "amount must be a positive finite number"));
        continue;
      }
      if ((token.capacity ?? 0) + amount > LIMITS.maxAmount) {
        rejected.push(reject(index, raw, "expansion would exceed the maximum capacity"));
        continue;
      }
      const paid = charge(polity, recipe.expandCostPerCapacity * amount, `expanding ${token.label || tokenId}`);
      if (!paid.ok) {
        rejected.push(reject(index, raw, paid.reason));
        continue;
      }
      accepted.push({ type, polity, tokenId, amount: roundQty(amount), cost: paid.cost, ticks: recipe.expandTicks });
      batchTokens.add(tokenId);
      continue;
    }
    // retoolToken
    const tokenId = cleanText(raw.tokenId);
    const token = stateTokens[tokenId];
    if (!token) {
      rejected.push(reject(index, raw, `unknown token "${tokenId || "(empty)"}"`));
      continue;
    }
    if (tokenOwner(token) !== polity) {
      rejected.push(reject(index, raw, `token "${tokenId}" is not owned by "${polity}"`));
      continue;
    }
    if (token.construction || batchTokens.has(tokenId)) {
      rejected.push(reject(index, raw, `token "${tokenId}" already has construction in progress`));
      continue;
    }
    const targetType = cleanText(raw.tokenType);
    const target = types.get(targetType);
    if (!target) {
      rejected.push(reject(index, raw, `unknown token type "${targetType || "(empty)"}"`));
      continue;
    }
    if (token.type === target.id) {
      rejected.push(reject(index, raw, `token "${tokenId}" is already of type "${target.id}"`));
      continue;
    }
    const capacity = raw.capacity === undefined || raw.capacity === null || raw.capacity === "" ? Number(token.capacity ?? 0) : Number(raw.capacity);
    if (!isFiniteNumber(capacity) || capacity <= 0 || capacity > LIMITS.maxAmount) {
      rejected.push(reject(index, raw, "capacity must be a positive finite number"));
      continue;
    }
    let reserve;
    if (raw.reserve !== undefined && raw.reserve !== null && raw.reserve !== "") {
      if (target.role !== "source") {
        rejected.push(reject(index, raw, `reserve is only allowed on source tokens; "${target.id}" is not a source`));
        continue;
      }
      reserve = Number(raw.reserve);
      if (!isFiniteNumber(reserve) || reserve < 0 || reserve > LIMITS.maxAmount) {
        rejected.push(reject(index, raw, "reserve must be a non-negative finite number"));
        continue;
      }
    }
    const paid = charge(polity, target.retoolCost, `retooling ${token.label || tokenId} to ${target.label}`);
    if (!paid.ok) {
      rejected.push(reject(index, raw, paid.reason));
      continue;
    }
    accepted.push({ type, polity, tokenId, tokenType: target.id, capacity: roundQty(capacity), cost: paid.cost, ticks: target.retoolTicks, ...(reserve === undefined ? {} : { reserve }), keepReserve: reserve === undefined && target.role === "source" });
    batchTokens.add(tokenId);
  }
  if (Array.isArray(commandsInput) && commandsInput.length > LIMITS.commands) {
    rejected.push({ index: LIMITS.commands, type: "overflow", reason: `more than ${LIMITS.commands} commands` });
  }
  return { commands: accepted, rejected };
};

// Applies accepted commands to a state that the caller owns (the tick's copy).
// `context.definition` is needed for site commands (token types and variables).
export const applyLedgerCommands = (state, commands, { definition = null } = {}) => {
  const types = new Map((definition?.tokens?.types ?? []).map((type) => [type.id, type]));
  const pay = (polityState, cost) => {
    if (cost > 0) polityState.treasury = roundMoney(Math.max(0, polityState.treasury - cost));
  };
  for (const command of commands) {
    const polity = state.polities[command.polity];
    if (!polity) continue;
    if (command.type === "setPolicy") {
      if (command.taxRate !== undefined) polity.policies.taxRate = command.taxRate;
      if (command.spendingPerCapita !== undefined) polity.policies.spendingPerCapita = command.spendingPerCapita;
      continue;
    }
    if (command.type === "buildToken") {
      const recipe = types.get(command.tokenType);
      if (!recipe || !state.tokens) continue;
      pay(polity, command.cost);
      const building = command.buildTicks > 0;
      const tokenState = {
        owner: command.polity,
        explicitOwner: true,
        type: recipe.id,
        label: command.label || recipe.label,
        region: command.region,
        links: [],
        capacity: building ? 0 : roundQty(command.capacity),
        ...(command.reserve === undefined ? {} : { reserve: roundQty(command.reserve) }),
        construction: building ? {
          kind: "build", totalTicks: command.buildTicks, ticksRemaining: command.buildTicks,
          targetType: recipe.id, targetCapacity: roundQty(command.capacity), cost: command.cost,
        } : null,
        variables: {},
        flows: emptyTokenFlows(recipe),
      };
      seedTokenVariables(recipe, tokenState);
      state.tokens[command.tokenId] = tokenState;
      continue;
    }
    if (command.type === "expandToken") {
      const tokenState = state.tokens?.[command.tokenId];
      if (!tokenState) continue;
      pay(polity, command.cost);
      if (command.ticks > 0) {
        tokenState.construction = { kind: "expand", totalTicks: command.ticks, ticksRemaining: command.ticks, amount: command.amount, cost: command.cost };
      } else {
        tokenState.capacity = roundQty(Math.min(LIMITS.maxAmount, (tokenState.capacity ?? 0) + command.amount));
      }
      continue;
    }
    if (command.type === "retoolToken") {
      const tokenState = state.tokens?.[command.tokenId];
      const target = types.get(command.tokenType);
      if (!tokenState || !target) continue;
      pay(polity, command.cost);
      tokenState.type = target.id;
      if (target.role === "source") {
        if (command.reserve !== undefined) tokenState.reserve = roundQty(command.reserve);
        else if (!command.keepReserve) tokenState.reserve = undefined;
      } else {
        delete tokenState.reserve;
      }
      seedTokenVariables(target, tokenState);
      tokenState.flows = emptyTokenFlows(target);
      if (command.ticks > 0) {
        tokenState.construction = { kind: "retool", totalTicks: command.ticks, ticksRemaining: command.ticks, targetType: target.id, targetCapacity: command.capacity, cost: command.cost };
      } else {
        tokenState.capacity = command.capacity;
        tokenState.construction = null;
      }
    }
  }
  return state;
};
