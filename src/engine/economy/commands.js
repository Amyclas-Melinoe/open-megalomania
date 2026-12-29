/*! Open Megalomania — fork engine: validated native ledger commands, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// The only native policy commands M1 supports are tax and spending rates:
// bounded, typed and validated before a tick sees them. Unknown or malformed
// commands are rejected with a reason (a receipt), never half-applied. The
// model has no write path into ledger quantities.
import { LIMITS, cleanText, isFiniteNumber, isRecord } from "./schema.js";

export const LEDGER_COMMAND_TYPES = Object.freeze(["setPolicy"]);

const reject = (index, command, reason) => {
  const type = isRecord(command) ? cleanText(command.type) || "unknown" : "unknown";
  return { index, type, reason };
};

export const validateLedgerCommands = (commandsInput, definition) => {
  if (commandsInput === undefined || commandsInput === null) return { commands: [], rejected: [] };
  if (!Array.isArray(commandsInput)) return { commands: [], rejected: [reject(0, commandsInput, "commands must be an array")] };
  const accepted = [];
  const rejected = [];
  for (const [index, raw] of commandsInput.slice(0, LIMITS.commands).entries()) {
    if (!isRecord(raw)) {
      rejected.push(reject(index, raw, "command must be an object"));
      continue;
    }
    const type = cleanText(raw.type);
    if (type !== "setPolicy") {
      rejected.push(reject(index, raw, `unknown command type "${type || "(empty)"}"`));
      continue;
    }
    const polity = cleanText(raw.polity);
    if (!definition.polities.some((entry) => entry.polity === polity)) {
      rejected.push(reject(index, raw, `unknown polity "${polity}"`));
      continue;
    }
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
  }
  if (Array.isArray(commandsInput) && commandsInput.length > LIMITS.commands) {
    rejected.push({ index: LIMITS.commands, type: "overflow", reason: `more than ${LIMITS.commands} commands` });
  }
  return { commands: accepted, rejected };
};

// Applies accepted commands to a state that the caller owns (the tick's copy).
export const applyLedgerCommands = (state, commands) => {
  for (const command of commands) {
    const polity = state.polities[command.polity];
    if (!polity) continue;
    if (command.taxRate !== undefined) polity.policies.taxRate = command.taxRate;
    if (command.spendingPerCapita !== undefined) polity.policies.spendingPerCapita = command.spendingPerCapita;
  }
  return state;
};
