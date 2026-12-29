/*! Open Megalomania — fork engine: flat formula context for one polity, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// Builds the only context a ledger formula can see: engine-owned quantities for
// one polity, plus the current values of runtime variables. Nothing here reads
// the world, the model, the clock or the filesystem.
import { clamp, isRecord } from "./schema.js";
import { compileFormula } from "./formula.js";

const compiledCache = new Map();
const compiledFormula = (source, label) => {
  const key = `${label}:${source}`;
  const known = compiledCache.get(key);
  if (known) return known;
  const compiled = compileFormula(source, { label });
  if (compiledCache.size >= 256) compiledCache.clear();
  compiledCache.set(key, compiled);
  return compiled;
};

export const flowNumber = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

export const buildPolityFormulaContext = ({ definition, polityState, tick = 0, variableValues = null }) => {
  const context = {
    treasury: flowNumber(polityState?.treasury),
    debt: flowNumber(polityState?.debt),
    population: flowNumber(polityState?.population),
    value: 0,
    tick: flowNumber(tick),
  };
  const flows = isRecord(polityState?.flows) ? polityState.flows : {};
  const production = isRecord(flows.production) ? flows.production : {};
  const stocks = isRecord(polityState?.stocks) ? polityState.stocks : {};
  for (const resource of definition.resources) {
    const id = resource.id;
    context[`stocks.${id}`] = flowNumber(stocks[id]);
    context[`flows.output.${id}`] = flowNumber(flows.output?.[id]);
    context[`flows.consumed.${id}`] = flowNumber(flows.consumed?.[id]);
    context[`flows.demand.${id}`] = flowNumber(flows.demand?.[id]);
    context[`flows.supplied.${id}`] = flowNumber(flows.supplied?.[id]);
    context[`flows.unmet.${id}`] = flowNumber(flows.unmet?.[id]);
    context[`flows.import.${id}`] = flowNumber(flows.import?.[id]);
    context[`flows.export.${id}`] = flowNumber(flows.export?.[id]);
    context[`flows.discarded.${id}`] = flowNumber(flows.discarded?.[id]);
  }
  for (const sector of definition.sectors) {
    const row = production[sector.id];
    context[`sectors.${sector.id}.capacity`] = flowNumber(row?.capacity);
    context[`sectors.${sector.id}.output`] = flowNumber(row?.output);
  }
  const values = isRecord(variableValues) ? variableValues : (isRecord(polityState?.variables) ? polityState.variables : {});
  for (const variable of definition.variables) {
    if (Number.isFinite(Number(values[variable.id]))) context[variable.id] = Number(values[variable.id]);
  }
  return context;
};

// Evaluate every runtime variable for one polity in dependency order. At init
// (`applyStockUpdates:false`) stocks keep their initial values and derived
// companions compute immediately; on a tick stock updates run first in the
// same order. A runtime formula failure keeps the previous value and is
// returned in `errors`; `strict` turns it into a definition error.
export const computePolityVariables = ({
  definition,
  polityState,
  tick = 0,
  applyStockUpdates = false,
  strict = false,
}) => {
  const variables = Array.isArray(definition.variables) ? definition.variables : [];
  const previous = isRecord(polityState?.variables) ? polityState.variables : {};
  const values = {};
  const errors = [];
  const context = buildPolityFormulaContext({ definition, polityState, tick, variableValues: previous });
  for (const variable of variables) {
    const oldValue = Number.isFinite(Number(previous[variable.id])) ? Number(previous[variable.id]) : undefined;
    let value;
    try {
      if (variable.kind === "stock") {
        const base = oldValue ?? variable.initial ?? 0;
        context.value = base;
        context[variable.id] = base;
        if (applyStockUpdates && variable.update) {
          value = compiledFormula(variable.update, `variable ${variable.id} update`).evaluate(context);
        } else {
          value = base;
        }
      } else {
        context.value = oldValue ?? 0;
        value = compiledFormula(variable.formula, `variable ${variable.id} formula`).evaluate(context);
      }
      const min = Number.isFinite(variable.min) ? variable.min : -Infinity;
      const max = Number.isFinite(variable.max) ? variable.max : Infinity;
      value = clamp(value, min, max);
      context[variable.id] = value;
      values[variable.id] = value;
    } catch (error) {
      errors.push({ variableId: variable.id, message: error instanceof Error ? error.message : String(error) });
      if (strict) throw error;
      if (oldValue !== undefined) {
        values[variable.id] = oldValue;
        context[variable.id] = oldValue;
      }
    }
  }
  return { values, errors };
};

// A token's formula context is its own small world: the built-in stocks
// `capacity` and `reserve`, the output it made this tick, the tick number and
// its tracked variables. Token formulas never read another polity or token.
export const buildTokenFormulaContext = ({ tokenState, tick = 0, variableValues = null, output = null }) => {
  const context = {
    capacity: flowNumber(tokenState?.capacity),
    reserve: flowNumber(tokenState?.reserve),
    output: flowNumber(output ?? tokenState?.flows?.output),
    tick: flowNumber(tick),
    value: 0,
  };
  const values = isRecord(variableValues) ? variableValues : (isRecord(tokenState?.variables) ? tokenState.variables : {});
  for (const [id, value] of Object.entries(values)) {
    if (Number.isFinite(Number(value))) context[id] = Number(value);
  }
  return context;
};

export const computeTokenVariables = ({
  type,
  tokenState,
  tick = 0,
  applyStockUpdates = false,
  strict = false,
}) => {
  const variables = Array.isArray(type?.variables) ? type.variables : [];
  const previous = isRecord(tokenState?.variables) ? tokenState.variables : {};
  const values = {};
  const errors = [];
  const context = buildTokenFormulaContext({ tokenState, tick, variableValues: previous });
  for (const variable of variables) {
    const oldValue = Number.isFinite(Number(previous[variable.id])) ? Number(previous[variable.id]) : undefined;
    let value;
    try {
      if (variable.kind === "stock") {
        const base = oldValue ?? variable.initial ?? 0;
        context.value = base;
        context[variable.id] = base;
        if (applyStockUpdates && variable.update) {
          value = compiledFormula(variable.update, `token ${type.id} variable ${variable.id} update`).evaluate(context);
        } else {
          value = base;
        }
      } else {
        context.value = oldValue ?? 0;
        value = compiledFormula(variable.formula, `token ${type.id} variable ${variable.id} formula`).evaluate(context);
      }
      const min = Number.isFinite(variable.min) ? variable.min : -Infinity;
      const max = Number.isFinite(variable.max) ? variable.max : Infinity;
      value = clamp(value, min, max);
      context[variable.id] = value;
      values[variable.id] = value;
    } catch (error) {
      errors.push({ variableId: variable.id, message: error instanceof Error ? error.message : String(error) });
      if (strict) throw error;
      if (oldValue !== undefined) {
        values[variable.id] = oldValue;
        context[variable.id] = oldValue;
      }
    }
  }
  return { values, errors };
};
