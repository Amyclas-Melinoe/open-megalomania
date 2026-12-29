/*! Open Megalomania — fork engine: small deterministic formula evaluator, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// The ledger's formula language, bounded and deterministic: numbers, flat
// references (`stocks.<resourceId>`, `treasury`, a custom variable id), parentheses,
// + - * /, unary minus and a small whitelist of functions. No JavaScript eval,
// no property access into objects, no network, no clock, no randomness.
//
// Formula ids are authored or AI-drafted data. Every formula is compiled and
// checked before a definition can activate; a runtime failure is reported as
// a bottleneck, never as a silent zero.
import { EconomyDefinitionError, LIMITS, roundTo } from "./schema.js";

const MAX_CHARS = LIMITS.formulaChars;
const MAX_TOKENS = LIMITS.formulaTokens;
const MAX_DEPTH = LIMITS.formulaDepth;

const NUMBER_SOURCE = "\\d+(?:\\.\\d+)?|\\.\\d+";
const IDENT_SOURCE = "[A-Za-z_][A-Za-z0-9_]*(?:\\.[A-Za-z0-9_]+)*";
const NUMBER_RE = new RegExp(`^(?:${NUMBER_SOURCE})`);
const IDENT_RE = new RegExp(`^(?:${IDENT_SOURCE})`);

const FUNCTIONS = Object.freeze({
  min: { min: 1, max: 32 },
  max: { min: 1, max: 32 },
  clamp: { min: 3, max: 3 },
  round: { min: 1, max: 2 },
  floor: { min: 1, max: 1 },
  ceil: { min: 1, max: 1 },
  abs: { min: 1, max: 1 },
});

export class FormulaError extends Error {
  constructor(message, source = "") {
    super(source ? `${message} (formula: ${source})` : message);
    this.name = "FormulaError";
    this.source = source;
  }
}

export const formulaError = (message, source = "") => new FormulaError(message, source);

const tokenize = (source) => {
  const tokens = [];
  let index = 0;
  const text = String(source ?? "");
  while (index < text.length) {
    const rest = text.slice(index);
    const whitespace = /^\s+/.exec(rest);
    if (whitespace) {
      index += whitespace[0].length;
      continue;
    }
    if (tokens.length >= MAX_TOKENS) {
      throw formulaError(`Formula has more than ${MAX_TOKENS} tokens`, source);
    }
    const number = NUMBER_RE.exec(rest);
    if (number) {
      tokens.push({ type: "number", value: Number(number[0]) });
      index += number[0].length;
      continue;
    }
    const ident = IDENT_RE.exec(rest);
    if (ident) {
      tokens.push({ type: "ident", value: ident[0] });
      index += ident[0].length;
      continue;
    }
    const char = rest[0];
    if ("+-*/(),".includes(char)) {
      tokens.push({ type: "op", value: char });
      index += 1;
      continue;
    }
    throw formulaError(`Unexpected character "${char}"`, source);
  }
  return tokens;
};

const parseTokens = (tokens, source) => {
  let at = 0;
  const peek = () => tokens[at] ?? null;
  const take = () => tokens[at++] ?? null;
  const expectOp = (value) => {
    const token = take();
    if (!token || token.type !== "op" || token.value !== value) {
      throw formulaError(`Expected "${value}"`, source);
    }
  };
  const isOp = (token, value) => Boolean(token && token.type === "op" && token.value === value);

  const parseExpression = (depth) => {
    if (depth > MAX_DEPTH) throw formulaError(`Formula nests deeper than ${MAX_DEPTH}`, source);
    let left = parseTerm(depth + 1);
    while (isOp(peek(), "+") || isOp(peek(), "-")) {
      const op = take().value;
      const right = parseTerm(depth + 1);
      left = { type: "binary", op, left, right };
    }
    return left;
  };
  const parseTerm = (depth) => {
    let left = parseUnary(depth + 1);
    while (isOp(peek(), "*") || isOp(peek(), "/")) {
      const op = take().value;
      const right = parseUnary(depth + 1);
      left = { type: "binary", op, left, right };
    }
    return left;
  };
  const parseUnary = (depth) => {
    if (depth > MAX_DEPTH) throw formulaError(`Formula nests deeper than ${MAX_DEPTH}`, source);
    if (isOp(peek(), "+") || isOp(peek(), "-")) {
      const op = take().value;
      return { type: "unary", op, operand: parseUnary(depth + 1) };
    }
    return parsePrimary(depth + 1);
  };
  const parsePrimary = (depth) => {
    if (depth > MAX_DEPTH) throw formulaError(`Formula nests deeper than ${MAX_DEPTH}`, source);
    const token = take();
    if (!token) throw formulaError("Unexpected end of formula", source);
    if (token.type === "number") return { type: "number", value: token.value };
    if (token.type === "ident") {
      if (isOp(peek(), "(")) {
        const spec = FUNCTIONS[token.value];
        if (!spec) throw formulaError(`Unknown function "${token.value}"`, source);
        take();
        const args = [];
        if (!isOp(peek(), ")")) {
          args.push(parseExpression(depth + 1));
          while (isOp(peek(), ",")) {
            take();
            args.push(parseExpression(depth + 1));
          }
        }
        expectOp(")");
        if (args.length < spec.min || args.length > spec.max) {
          const range = spec.min === spec.max ? `${spec.min}` : `${spec.min}–${spec.max}`;
          throw formulaError(`Function ${token.value} takes ${range} argument(s)`, source);
        }
        return { type: "call", name: token.value, args };
      }
      return { type: "ref", name: token.value };
    }
    if (isOp(token, "(")) {
      const expr = parseExpression(depth + 1);
      expectOp(")");
      return expr;
    }
    throw formulaError(`Unexpected token "${token.value}"`, source);
  };

  const ast = parseExpression(0);
  if (at !== tokens.length) throw formulaError(`Unexpected token "${tokens[at].value}"`, source);
  return ast;
};

const collectReferences = (node, out = new Set()) => {
  if (!node) return out;
  if (node.type === "ref") out.add(node.name);
  else if (node.type === "unary") collectReferences(node.operand, out);
  else if (node.type === "binary") {
    collectReferences(node.left, out);
    collectReferences(node.right, out);
  } else if (node.type === "call") {
    for (const arg of node.args) collectReferences(arg, out);
  }
  return out;
};

const evaluateNode = (node, context, source) => {
  switch (node.type) {
    case "number":
      return node.value;
    case "ref": {
      if (!context || !Object.prototype.hasOwnProperty.call(context, node.name)) {
        throw formulaError(`Unknown value "${node.name}"`, source);
      }
      const value = context[node.name];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw formulaError(`Value "${node.name}" is not a finite number`, source);
      }
      return value;
    }
    case "unary": {
      const value = evaluateNode(node.operand, context, source);
      return node.op === "-" ? -value : value;
    }
    case "binary": {
      const left = evaluateNode(node.left, context, source);
      const right = evaluateNode(node.right, context, source);
      if (node.op === "+") return left + right;
      if (node.op === "-") return left - right;
      if (node.op === "*") return left * right;
      if (right === 0) throw formulaError("Division by zero", source);
      return left / right;
    }
    case "call": {
      const args = node.args.map((arg) => evaluateNode(arg, context, source));
      switch (node.name) {
        case "min":
          return Math.min(...args);
        case "max":
          return Math.max(...args);
        case "clamp":
          return Math.min(args[2], Math.max(args[1], args[0]));
        case "floor":
          return Math.floor(args[0]);
        case "ceil":
          return Math.ceil(args[0]);
        case "abs":
          return Math.abs(args[0]);
        case "round": {
          const places = Math.min(6, Math.max(0, Math.trunc(args[1] ?? 0)));
          return roundTo(args[0], places);
        }
        default:
          throw formulaError(`Unknown function "${node.name}"`, source);
      }
    }
    default:
      throw formulaError("Malformed formula", source);
  }
};

// Compile once; evaluate many times. `references` are the identifiers the
// formula reads, so definition validation can reject dependency cycles and
// unknown variable references before a tick ever runs.
export const compileFormula = (input, { label = "formula" } = {}) => {
  const source = String(input ?? "").trim();
  if (!source) {
    throw new EconomyDefinitionError(`${label} must not be empty.`);
  }
  if (source.length > MAX_CHARS) {
    throw new EconomyDefinitionError(`${label} is longer than ${MAX_CHARS} characters.`);
  }
  let ast;
  try {
    const tokens = tokenize(source);
    if (!tokens.length) throw formulaError("Formula is empty", source);
    ast = parseTokens(tokens, source);
  } catch (error) {
    throw new EconomyDefinitionError(`${label} is not valid: ${error instanceof Error ? error.message : String(error)}`);
  }
  const references = [...collectReferences(ast)].sort();
  const compiled = {
    source,
    references,
    evaluate(context) {
      try {
        const value = evaluateNode(ast, context, source);
        if (typeof value !== "number" || !Number.isFinite(value)) {
          throw formulaError("Result is not a finite number", source);
        }
        return value;
      } catch (error) {
        if (error instanceof FormulaError) throw error;
        throw formulaError(error instanceof Error ? error.message : String(error), source);
      }
    },
  };
  return compiled;
};

export const evaluateFormula = (source, context, options = {}) => compileFormula(source, options).evaluate(context);

// Test helper: a formula context with every built-in key present as a finite
// number. Domain tests can use it to prove a definition compiles before it is
// allowed to bind; missing context keys are a definition error, not zero.
export const builtInFormulaContext = (definition, { value = 0 } = {}) => {
  const context = {
    treasury: 0,
    debt: 0,
    population: 1,
    value,
    tick: 0,
  };
  for (const resource of definition.resources) {
    context[`stocks.${resource.id}`] = 0;
    context[`flows.output.${resource.id}`] = 0;
    context[`flows.consumed.${resource.id}`] = 0;
    context[`flows.demand.${resource.id}`] = 0;
    context[`flows.supplied.${resource.id}`] = 0;
    context[`flows.unmet.${resource.id}`] = 0;
    context[`flows.import.${resource.id}`] = 0;
    context[`flows.export.${resource.id}`] = 0;
  }
  for (const sector of definition.sectors) {
    context[`sectors.${sector.id}.capacity`] = 0;
    context[`sectors.${sector.id}.output`] = 0;
  }
  return context;
};
