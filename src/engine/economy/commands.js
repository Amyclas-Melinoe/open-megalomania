/*! Open Megalomania — fork engine: validated native ledger commands, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// Native policy and site commands: tax/spending rates, and building, expanding
// or retooling map-bound tokens. Commands are bounded, typed and validated
// before a tick sees them; unknown or malformed commands are rejected with a
// reason (a receipt), never half-applied. The model has no write path into
// ledger quantities.
import { ID_PATTERN, LIMITS, clamp, cleanText, isFiniteNumber, isRecord, roundMoney, roundQty } from "./schema.js";
import { emptyTokenFlows } from "./state.js";
import { createModernConstruction, createModernLine, emptyLineLast, seedTokenVariables } from "./modernState.js";

export const LEDGER_COMMAND_TYPES = Object.freeze([
  "setPolicy", "buildToken", "expandToken", "retoolToken", "setLine", "cancelLine",
  "orderConstruction", "orderExpansion", "orderRetool", "orderDemolition", "setConstructionAllocation", "cancelConstruction",
]);

const reject = (index, command, reason) => {
  const type = isRecord(command) ? cleanText(command.type) || "unknown" : "unknown";
  return { index, type, reason };
};

// `context` carries the ledger state and MapFacts for site commands. It is
// optional for the M1 setPolicy commands, which keep their original signature.
export const validateLedgerCommands = (commandsInput, definition, { state = null, mapFacts = null } = {}) => {
  if (commandsInput === undefined || commandsInput === null) return { commands: [], rejected: [] };
  if (!Array.isArray(commandsInput)) return { commands: [], rejected: [reject(0, commandsInput, "commands must be an array")] };
  const accepted = [];
  const rejected = [];
  const types = new Map((definition.tokens?.types ?? []).map((type) => [type.id, type]));
  const modern = isRecord(definition.modern) ? definition.modern : null;
  const equipmentById = new Map((modern?.equipment ?? []).map((item) => [item.id, item]));
  const stateTokens = state?.tokens ?? {};
  const existingIds = new Set([...Object.keys(stateTokens), ...(definition.tokens?.instances ?? []).map((instance) => instance.id)]);
  const batchIds = new Set();
  const batchTokens = new Set();
  // Shadow of production-line changes made earlier in the same batch, so a
  // second command can target a line the first one created or cancelled.
  const batchLines = new Map();
  // Same shadow for construction projects: id -> project snapshot, or null
  // when an earlier command in the batch cancelled the project.
  const batchConstructions = new Map();
  // Tokens already targeted by an orderDemolition earlier in the same batch, so
  // a duplicate demolition or a conflicting expand/retool is rejected.
  const batchDemolitions = new Set();
  let demolitionReceiptCount = 0;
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
    if (type === "setLine" || type === "cancelLine") {
      if (!modern) {
        rejected.push(reject(index, raw, `${type} needs a modern economy definition`));
        continue;
      }
      if (!state || !isRecord(state.modern)) {
        rejected.push(reject(index, raw, "line commands need ledger state"));
        continue;
      }
      const lines = isRecord(state.modern.lines) ? state.modern.lines : {};
      const knownLine = (id) => (batchLines.has(id) ? batchLines.get(id) : (isRecord(lines[id]) ? lines[id] : null));
      if (type === "cancelLine") {
        const id = cleanText(raw.id);
        const line = id ? knownLine(id) : null;
        if (!line) {
          rejected.push(reject(index, raw, `unknown line "${id || "(empty)"}"`));
          continue;
        }
        if (line.polity !== polity) {
          rejected.push(reject(index, raw, `line "${id}" is not owned by "${polity}"`));
          continue;
        }
        batchLines.delete(id);
        accepted.push({ type, polity, id });
        continue;
      }
      const product = cleanText(raw.product);
      if (!equipmentById.has(product)) {
        rejected.push(reject(index, raw, `unknown product "${product || "(empty)"}"`));
        continue;
      }
      const ic = Number(raw.ic);
      if (raw.ic === undefined || raw.ic === null || raw.ic === "" || typeof raw.ic === "boolean" || !isFiniteNumber(ic) || ic < 0 || ic > LIMITS.maxAmount) {
        rejected.push(reject(index, raw, "ic must be a non-negative finite number"));
        continue;
      }
      const requestedId = cleanText(raw.id);
      let id;
      if (requestedId) {
        if (!ID_PATTERN.test(requestedId)) {
          rejected.push(reject(index, raw, "line id must start with a letter and use only letters, digits, \"_\" or \"-\" (at most 48 characters)"));
          continue;
        }
        const existing = knownLine(requestedId);
        if (existing && existing.polity !== polity) {
          rejected.push(reject(index, raw, `line "${requestedId}" is not owned by "${polity}"`));
          continue;
        }
        id = requestedId;
      } else {
        id = "";
        for (let n = 1; n < 100000; n += 1) {
          const candidate = `line-${product.slice(0, 38)}-${n}`.slice(0, 48);
          if (!batchLines.has(candidate) && !isRecord(lines[candidate])) { id = candidate; break; }
        }
        if (!id) {
          rejected.push(reject(index, raw, "could not allocate a line id"));
          continue;
        }
      }
      const existing = knownLine(id);
      if (existing) {
        batchLines.set(id, {
          polity,
          product: existing.product,
          pendingProduct: existing.product !== product ? product : (existing.pendingProduct ?? ""),
        });
      } else {
        batchLines.set(id, { polity, product, pendingProduct: "" });
      }
      accepted.push({ type, polity, id, product, ic: roundQty(ic) });
      continue;
    }
    if (type === "orderConstruction" || type === "orderExpansion" || type === "orderRetool" || type === "orderDemolition" || type === "setConstructionAllocation" || type === "cancelConstruction") {
      if (!modern) {
        rejected.push(reject(index, raw, `${type} needs a modern economy definition`));
        continue;
      }
      if (!state || !isRecord(state.modern)) {
        rejected.push(reject(index, raw, "construction commands need ledger state"));
        continue;
      }
      const constructions = isRecord(state.modern.constructions) ? state.modern.constructions : {};
      const knownConstruction = (id) => {
        if (batchConstructions.has(id)) return batchConstructions.get(id);
        return isRecord(constructions[id]) ? constructions[id] : null;
      };
      if (type === "setConstructionAllocation") {
        const id = cleanText(raw.id);
        const project = id ? knownConstruction(id) : null;
        if (!project) {
          rejected.push(reject(index, raw, `unknown construction "${id || "(empty)"}"`));
          continue;
        }
        if (project.polity !== polity) {
          rejected.push(reject(index, raw, `construction "${id}" is not owned by "${polity}"`));
          continue;
        }
        const ic = Number(raw.ic);
        if (raw.ic === undefined || raw.ic === null || raw.ic === "" || typeof raw.ic === "boolean" || !isFiniteNumber(ic) || ic < 0 || ic > LIMITS.maxAmount) {
          rejected.push(reject(index, raw, "ic must be a non-negative finite number"));
          continue;
        }
        batchConstructions.set(id, { ...project, icAllocated: roundQty(ic), status: ic > 0 ? "active" : "paused" });
        accepted.push({ type, polity, id, ic: roundQty(ic) });
        continue;
      }
      if (type === "cancelConstruction") {
        const id = cleanText(raw.id);
        const project = id ? knownConstruction(id) : null;
        if (!project) {
          rejected.push(reject(index, raw, `unknown construction "${id || "(empty)"}"`));
          continue;
        }
        if (project.polity !== polity) {
          rejected.push(reject(index, raw, `construction "${id}" is not owned by "${polity}"`));
          continue;
        }
        // null marks the project as cancelled for later commands in this batch.
        batchConstructions.set(id, null);
        accepted.push({ type, polity, id });
        continue;
      }
      if (type === "orderDemolition") {
        // Player demolition (war rules §3.3): a one-shot pending order that
        // removes an owned site at the start of the next tick with no refund.
        const targetTokenId = cleanText(raw.tokenId);
        const targetToken = stateTokens[targetTokenId];
        if (!targetToken) {
          rejected.push(reject(index, raw, `unknown token "${targetTokenId || "(empty)"}"`));
          continue;
        }
        if (tokenOwner(targetToken) !== polity) {
          rejected.push(reject(index, raw, `token "${targetTokenId}" is not owned by "${polity}"`));
          continue;
        }
        if (cleanText(targetToken.occupiedBy)) {
          rejected.push(reject(index, raw, `token "${targetTokenId}" is occupied and cannot be demolished`));
          continue;
        }
        if (targetToken.construction || batchTokens.has(targetTokenId)) {
          rejected.push(reject(index, raw, `token "${targetTokenId}" already has construction in progress`));
          continue;
        }
        // Not already targeted by an existing or in-batch expand/retool project.
        let blockingProjectId = "";
        for (const [projectId, project] of Object.entries(constructions)) {
          if (batchConstructions.has(projectId)) continue;
          if (isRecord(project) && cleanText(project.tokenId) === targetTokenId) {
            blockingProjectId = projectId;
            break;
          }
        }
        if (!blockingProjectId) {
          for (const [projectId, project] of batchConstructions.entries()) {
            if (isRecord(project) && cleanText(project.tokenId) === targetTokenId) {
              blockingProjectId = projectId;
              break;
            }
          }
        }
        if (blockingProjectId) {
          rejected.push(reject(index, raw, `token "${targetTokenId}" is already targeted by construction "${blockingProjectId}"`));
          continue;
        }
        if (batchDemolitions.has(targetTokenId)) {
          rejected.push(reject(index, raw, `token "${targetTokenId}" already has a demolition order in this batch`));
          continue;
        }
        batchDemolitions.add(targetTokenId);
        demolitionReceiptCount += 1;
        // Receipt-only deterministic id; it is never used as a project id.
        const suffix = `-${demolitionReceiptCount}`;
        const receiptId = `demolish-${targetTokenId}`.slice(0, 48 - suffix.length) + suffix;
        accepted.push({ type, polity, tokenId: targetTokenId, id: receiptId });
        continue;
      }
      if (type === "orderExpansion" || type === "orderRetool") {
        const targetTokenId = cleanText(raw.tokenId);
        const targetToken = stateTokens[targetTokenId];
        if (!targetToken) {
          rejected.push(reject(index, raw, `unknown token "${targetTokenId || "(empty)"}"`));
          continue;
        }
        if (tokenOwner(targetToken) !== polity) {
          rejected.push(reject(index, raw, `token "${targetTokenId}" is not owned by "${polity}"`));
          continue;
        }
        if (cleanText(targetToken.occupiedBy)) {
          rejected.push(reject(index, raw, `token "${targetTokenId}" is occupied and cannot be worked`));
          continue;
        }
        if (batchDemolitions.has(targetTokenId)) {
          rejected.push(reject(index, raw, `token "${targetTokenId}" is already targeted by demolition in this batch`));
          continue;
        }
        if (targetToken.construction || batchTokens.has(targetTokenId)) {
          rejected.push(reject(index, raw, `token "${targetTokenId}" already has construction in progress`));
          continue;
        }
        // A target may carry only one construction project at a time, counting
        // saved projects (unless changed/cancelled earlier in this batch) and
        // projects ordered earlier in the same batch.
        let blockingProjectId = "";
        for (const [projectId, project] of Object.entries(constructions)) {
          if (batchConstructions.has(projectId)) continue;
          if (isRecord(project) && cleanText(project.tokenId) === targetTokenId) {
            blockingProjectId = projectId;
            break;
          }
        }
        if (!blockingProjectId) {
          for (const [projectId, project] of batchConstructions.entries()) {
            if (isRecord(project) && cleanText(project.tokenId) === targetTokenId) {
              blockingProjectId = projectId;
              break;
            }
          }
        }
        if (blockingProjectId) {
          rejected.push(reject(index, raw, `token "${targetTokenId}" is already targeted by construction "${blockingProjectId}"`));
          continue;
        }
        const region = cleanText(targetToken.region);
        if (!region) {
          rejected.push(reject(index, raw, "region must not be empty"));
          continue;
        }
        if (region.length > LIMITS.regionIdChars) {
          rejected.push(reject(index, raw, "region id is too long"));
          continue;
        }
        let recipe;
        let roundedCapacity;
        let label;
        let reserve;
        let commandLabel = "";
        if (type === "orderExpansion") {
          recipe = types.get(targetToken.type);
          if (!recipe) {
            rejected.push(reject(index, raw, `token "${targetTokenId}" has an unknown type`));
            continue;
          }
          if (!isRecord(recipe.construction)) {
            rejected.push(reject(index, raw, `token type "${recipe.id}" has no construction recipe`));
            continue;
          }
          const capacity = Number(raw.capacity);
          if (raw.capacity === undefined || raw.capacity === null || raw.capacity === "" || typeof raw.capacity === "boolean" || !isFiniteNumber(capacity) || !(capacity > 0) || capacity > LIMITS.maxAmount) {
            rejected.push(reject(index, raw, "capacity must be a positive finite number"));
            continue;
          }
          roundedCapacity = roundQty(capacity);
          const targetICDays = recipe.construction.icDaysPerCapacity * roundedCapacity;
          if (!isFiniteNumber(targetICDays) || targetICDays > LIMITS.maxAmount) {
            rejected.push(reject(index, raw, "capacity is too large for this construction recipe"));
            continue;
          }
          label = cleanText(targetToken.label).slice(0, LIMITS.labelChars) || recipe.label;
          if (recipe.role === "source" && targetToken.reserve !== undefined && targetToken.reserve !== null && targetToken.reserve !== "" && isFiniteNumber(Number(targetToken.reserve))) {
            reserve = roundQty(Math.max(0, Number(targetToken.reserve)));
          }
        } else {
          const targetTypeId = cleanText(raw.tokenType);
          recipe = types.get(targetTypeId);
          if (!recipe) {
            rejected.push(reject(index, raw, `unknown token type "${targetTypeId || "(empty)"}"`));
            continue;
          }
          if (!isRecord(recipe.construction)) {
            rejected.push(reject(index, raw, `token type "${recipe.id}" has no construction recipe`));
            continue;
          }
          if (targetToken.type === recipe.id) {
            rejected.push(reject(index, raw, `token "${targetTokenId}" is already of type "${recipe.id}"`));
            continue;
          }
          const capacityProvided = raw.capacity !== undefined && raw.capacity !== null && raw.capacity !== "";
          const capacity = Number(capacityProvided ? raw.capacity : Number(targetToken.capacity ?? 0));
          if ((capacityProvided && typeof raw.capacity === "boolean") || !isFiniteNumber(capacity) || !(capacity > 0) || capacity > LIMITS.maxAmount) {
            rejected.push(reject(index, raw, "capacity must be a positive finite number"));
            continue;
          }
          roundedCapacity = roundQty(capacity);
          const targetICDays = recipe.construction.icDaysPerCapacity * roundedCapacity;
          if (!isFiniteNumber(targetICDays) || targetICDays > LIMITS.maxAmount) {
            rejected.push(reject(index, raw, "capacity is too large for this construction recipe"));
            continue;
          }
          if (recipe.role === "source" && recipe.construction.reservePerCapacity !== undefined) {
            const derivedReserve = roundedCapacity * recipe.construction.reservePerCapacity;
            if (!isFiniteNumber(derivedReserve) || derivedReserve > LIMITS.maxAmount) {
              rejected.push(reject(index, raw, "capacity is too large for this construction recipe"));
              continue;
            }
          }
          commandLabel = cleanText(raw.label).slice(0, LIMITS.labelChars);
          const targetLabel = cleanText(targetToken.label).slice(0, LIMITS.labelChars) || recipe.label;
          label = commandLabel || targetLabel;
        }
        // Coastal rule (§2): retooling to a coastalOnly type requires the
        // target's region to be coastal.
        if (type === "orderRetool" && recipe.coastalOnly === true && mapFacts?.regions?.[region]?.coastal !== true) {
          rejected.push(reject(index, raw, `region "${region}" is not coastal; "${recipe.id}" can only be built in a coastal region`));
          continue;
        }
        const ic = Number(raw.ic);
        if (raw.ic === undefined || raw.ic === null || raw.ic === "" || typeof raw.ic === "boolean" || !isFiniteNumber(ic) || ic < 0 || ic > LIMITS.maxAmount) {
          rejected.push(reject(index, raw, "ic must be a non-negative finite number"));
          continue;
        }
        const requestedId = cleanText(raw.id);
        let id;
        if (requestedId) {
          if (!ID_PATTERN.test(requestedId)) {
            rejected.push(reject(index, raw, "construction id must start with a letter and use only letters, digits, \"_\" or \"-\" (at most 48 characters)"));
            continue;
          }
          if (knownConstruction(requestedId)) {
            rejected.push(reject(index, raw, `construction "${requestedId}" already exists`));
            continue;
          }
          id = requestedId;
        } else {
          const prefix = `${type === "orderExpansion" ? "expand" : "retool"}-${targetTokenId}`;
          id = "";
          for (let n = 1; n < 100000; n += 1) {
            const suffix = `-${n}`;
            const candidate = `${prefix.slice(0, 48 - suffix.length)}${suffix}`;
            if (ID_PATTERN.test(candidate) && !batchConstructions.has(candidate) && !isRecord(constructions[candidate])) { id = candidate; break; }
          }
          if (!id) {
            rejected.push(reject(index, raw, "could not allocate a construction id"));
            continue;
          }
        }
        const kind = type === "orderExpansion" ? "expand" : "retool";
        batchConstructions.set(id, {
          id, kind, polity, tokenType: recipe.id, tokenId: targetTokenId, region,
          capacity: roundedCapacity, label, icAllocated: roundQty(ic), status: ic > 0 ? "active" : "paused",
        });
        if (type === "orderExpansion") {
          accepted.push({ type, polity, id, tokenId: targetTokenId, capacity: roundedCapacity, ic: roundQty(ic) });
        } else {
          accepted.push({
            type, polity, id, tokenId: targetTokenId, tokenType: recipe.id, capacity: roundedCapacity, ic: roundQty(ic),
            ...(commandLabel ? { label: commandLabel } : {}),
          });
        }
        continue;
      }
      // orderConstruction
      const tokenType = cleanText(raw.tokenType);
      const recipe = types.get(tokenType);
      if (!recipe) {
        rejected.push(reject(index, raw, `unknown token type "${tokenType || "(empty)"}"`));
        continue;
      }
      if (!isRecord(recipe.construction)) {
        rejected.push(reject(index, raw, `token type "${recipe.id}" has no construction recipe`));
        continue;
      }
      const region = cleanText(raw.region);
      if (!region) {
        rejected.push(reject(index, raw, "region must not be empty"));
        continue;
      }
      if (region.length > LIMITS.regionIdChars) {
        rejected.push(reject(index, raw, "region id is too long"));
        continue;
      }
      if (mapFacts && isRecord(mapFacts.regions)) {
        const facts = Object.prototype.hasOwnProperty.call(mapFacts.regions, region) ? mapFacts.regions[region] : null;
        if (!facts) {
          rejected.push(reject(index, raw, `unknown region "${region}"`));
          continue;
        }
        if (facts.isWater === true) {
          rejected.push(reject(index, raw, `region "${region}" is water, not land`));
          continue;
        }
        if (cleanText(facts.owner) !== polity) {
          rejected.push(reject(index, raw, `region "${region}" is not owned by "${polity}"`));
          continue;
        }
      }
      // Coastal rule (§2): a coastalOnly type may only be built in a coastal
      // region according to MapFacts.
      if (recipe.coastalOnly === true && mapFacts?.regions?.[region]?.coastal !== true) {
        rejected.push(reject(index, raw, `region "${region}" is not coastal; "${recipe.id}" can only be built in a coastal region`));
        continue;
      }
      const capacity = Number(raw.capacity);
      if (raw.capacity === undefined || raw.capacity === null || raw.capacity === "" || typeof raw.capacity === "boolean" || !isFiniteNumber(capacity) || !(capacity > 0) || capacity > LIMITS.maxAmount) {
        rejected.push(reject(index, raw, "capacity must be a positive finite number"));
        continue;
      }
      const roundedCapacity = roundQty(capacity);
      const targetICDays = recipe.construction.icDaysPerCapacity * roundedCapacity;
      if (!isFiniteNumber(targetICDays) || targetICDays > LIMITS.maxAmount) {
        rejected.push(reject(index, raw, "capacity is too large for this construction recipe"));
        continue;
      }
      if (recipe.role === "source" && recipe.construction.reservePerCapacity !== undefined) {
        const derivedReserve = roundedCapacity * recipe.construction.reservePerCapacity;
        if (!isFiniteNumber(derivedReserve) || derivedReserve > LIMITS.maxAmount) {
          rejected.push(reject(index, raw, "capacity is too large for this construction recipe"));
          continue;
        }
      }
      const ic = Number(raw.ic);
      if (raw.ic === undefined || raw.ic === null || raw.ic === "" || typeof raw.ic === "boolean" || !isFiniteNumber(ic) || ic < 0 || ic > LIMITS.maxAmount) {
        rejected.push(reject(index, raw, "ic must be a non-negative finite number"));
        continue;
      }
      const requestedId = cleanText(raw.id);
      let id;
      if (requestedId) {
        if (!ID_PATTERN.test(requestedId)) {
          rejected.push(reject(index, raw, "construction id must start with a letter and use only letters, digits, \"_\" or \"-\" (at most 48 characters)"));
          continue;
        }
        if (knownConstruction(requestedId)) {
          rejected.push(reject(index, raw, `construction "${requestedId}" already exists`));
          continue;
        }
        id = requestedId;
      } else {
        id = "";
        for (let n = 1; n < 100000; n += 1) {
          const candidate = `build-${tokenType.slice(0, 38)}-${n}`.slice(0, 48);
          if (!batchConstructions.has(candidate) && !isRecord(constructions[candidate])) { id = candidate; break; }
        }
        if (!id) {
          rejected.push(reject(index, raw, "could not allocate a construction id"));
          continue;
        }
      }
      // Token ids are unique against existing tokens/instances, saved projects
      // (unless cancelled earlier in this batch) and projects in this batch.
      const usedTokenIds = new Set(existingIds);
      for (const [projectId, project] of Object.entries(constructions)) {
        if (batchConstructions.has(projectId)) continue;
        if (isRecord(project) && cleanText(project.tokenId)) usedTokenIds.add(cleanText(project.tokenId));
      }
      for (const project of batchConstructions.values()) {
        if (isRecord(project) && cleanText(project.tokenId)) usedTokenIds.add(cleanText(project.tokenId));
      }
      const requestedTokenId = cleanText(raw.tokenId);
      let tokenId;
      if (requestedTokenId) {
        if (!ID_PATTERN.test(requestedTokenId)) {
          rejected.push(reject(index, raw, "token id must start with a letter and use only letters, digits, \"_\" or \"-\" (at most 48 characters)"));
          continue;
        }
        if (usedTokenIds.has(requestedTokenId)) {
          rejected.push(reject(index, raw, `token id "${requestedTokenId}" already exists`));
          continue;
        }
        tokenId = requestedTokenId;
      } else {
        tokenId = "";
        for (let n = 1; n < 100000; n += 1) {
          const candidate = `site-${tokenType.slice(0, 26)}-${n}`.slice(0, 48);
          if (!usedTokenIds.has(candidate)) { tokenId = candidate; break; }
        }
        if (!tokenId) {
          rejected.push(reject(index, raw, "could not allocate a token id"));
          continue;
        }
      }
      const label = cleanText(raw.label).slice(0, LIMITS.labelChars);
      batchConstructions.set(id, {
        id,
        polity,
        tokenType: recipe.id,
        tokenId,
        region,
        capacity: roundedCapacity,
        label: label || recipe.label,
        icAllocated: roundQty(ic),
        status: ic > 0 ? "active" : "paused",
      });
      accepted.push({
        type, polity, id, tokenId, tokenType: recipe.id, region, capacity: roundedCapacity, ic: roundQty(ic),
        ...(label ? { label } : {}),
      });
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
      if (cleanText(token.occupiedBy)) {
        rejected.push(reject(index, raw, `token "${tokenId}" is occupied and cannot be worked`));
        continue;
      }
      if (batchDemolitions.has(tokenId)) {
        rejected.push(reject(index, raw, `token "${tokenId}" is already targeted by demolition in this batch`));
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
    if (cleanText(token.occupiedBy)) {
      rejected.push(reject(index, raw, `token "${tokenId}" is occupied and cannot be worked`));
      continue;
    }
    if (batchDemolitions.has(tokenId)) {
      rejected.push(reject(index, raw, `token "${tokenId}" is already targeted by demolition in this batch`));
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
  const modern = isRecord(definition?.modern) ? definition.modern : null;
  const equipmentById = new Map((modern?.equipment ?? []).map((item) => [item.id, item]));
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
    if (command.type === "setLine") {
      if (!modern || !state.modern || !isRecord(state.modern.lines)) continue;
      const equipment = equipmentById.get(command.product);
      if (!equipment) continue;
      const lines = state.modern.lines;
      const existing = lines[command.id];
      if (existing && existing.polity !== command.polity) continue;
      const efficiencyStart = clamp(modern.efficiencyStart, 0, 10);
      if (!existing) {
        lines[command.id] = createModernLine(definition, {
          id: command.id,
          polity: command.polity,
          product: command.product,
          ic: command.ic,
        });
        continue;
      }
      if (existing.product === command.product) {
        existing.icAllocated = roundQty(command.ic);
        continue;
      }
      // Product switch: retool delay first, new product starts at the initial
      // efficiency with fresh progress. A zero-tick retool switches at once.
      existing.pendingProduct = command.product;
      existing.icAllocated = roundQty(command.ic);
      existing.progressICDays = 0;
      existing.efficiency = efficiencyStart;
      existing.retoolTicksRemaining = Math.trunc(modern.retoolTicks);
      if (existing.retoolTicksRemaining <= 0) {
        existing.product = command.product;
        existing.pendingProduct = "";
        existing.retoolTicksRemaining = 0;
        existing.status = "active";
        existing.last = emptyLineLast(equipment);
      } else {
        existing.status = "retooling";
      }
      continue;
    }
    if (command.type === "cancelLine") {
      if (!state.modern || !isRecord(state.modern.lines)) continue;
      const existing = state.modern.lines[command.id];
      if (existing && existing.polity !== command.polity) continue;
      delete state.modern.lines[command.id];
      continue;
    }
    if (command.type === "orderDemolition") {
      // The token is removed outright; nothing is refunded and no project is
      // created. Validation already guaranteed ownership/occupation/project
      // rules for this command.
      if (!state.tokens || !isRecord(state.tokens)) continue;
      const tokenId = cleanText(command.tokenId);
      if (!isRecord(state.tokens[tokenId])) continue;
      delete state.tokens[tokenId];
      continue;
    }
    if (command.type === "orderConstruction") {
      if (!state.modern || !isRecord(state.modern)) continue;
      const recipe = types.get(command.tokenType);
      if (!recipe || !isRecord(recipe.construction)) continue;
      if (!isRecord(state.modern.constructions)) state.modern.constructions = {};
      if (isRecord(state.modern.constructions[command.id])) continue;
      state.modern.constructions[command.id] = createModernConstruction(definition, {
        id: command.id,
        polity: command.polity,
        tokenType: recipe.id,
        tokenId: command.tokenId,
        region: command.region,
        capacity: command.capacity,
        ic: command.ic,
        label: command.label || recipe.label,
      });
      continue;
    }
    if (command.type === "orderExpansion" || command.type === "orderRetool") {
      if (!state.modern || !isRecord(state.modern)) continue;
      if (!isRecord(state.modern.constructions)) state.modern.constructions = {};
      if (isRecord(state.modern.constructions[command.id])) continue;
      const targetToken = state.tokens?.[command.tokenId];
      if (!targetToken) continue;
      const kind = command.type === "orderExpansion" ? "expand" : "retool";
      const targetType = types.get(targetToken.type);
      // An expansion receipt omits tokenType (it is the target's current type);
      // a retool receipt carries the new type to build.
      const recipe = kind === "expand" ? targetType : types.get(command.tokenType);
      if (!recipe || !isRecord(recipe.construction)) continue;
      const targetLabel = cleanText(targetToken.label).slice(0, LIMITS.labelChars) || targetType?.label || targetToken.type;
      let reserve;
      if (kind === "expand" && targetType?.role === "source" && targetToken.reserve !== undefined && targetToken.reserve !== null && targetToken.reserve !== "" && isFiniteNumber(Number(targetToken.reserve))) {
        reserve = roundQty(Math.max(0, Number(targetToken.reserve)));
      }
      const commandLabel = cleanText(command.label).slice(0, LIMITS.labelChars);
      state.modern.constructions[command.id] = createModernConstruction(definition, {
        id: command.id,
        kind,
        polity: command.polity,
        tokenType: recipe.id,
        tokenId: command.tokenId,
        region: cleanText(targetToken.region),
        capacity: command.capacity,
        ic: command.ic,
        label: kind === "expand" ? targetLabel : (commandLabel || targetLabel),
        reserve,
      });
      continue;
    }
    if (command.type === "setConstructionAllocation") {
      const existing = state.modern && isRecord(state.modern.constructions) ? state.modern.constructions[command.id] : null;
      if (!existing || existing.polity !== command.polity) continue;
      existing.icAllocated = roundQty(command.ic);
      existing.status = command.ic > 0 ? "active" : "paused";
      continue;
    }
    if (command.type === "cancelConstruction") {
      const existing = state.modern && isRecord(state.modern.constructions) ? state.modern.constructions[command.id] : null;
      if (!existing || existing.polity !== command.polity) continue;
      delete state.modern.constructions[command.id];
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
