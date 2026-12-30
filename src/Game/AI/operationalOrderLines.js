/*! Open Megalomania — fork: Stage 4 operationalOrders text lines (decode + format), 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// The model's next-period land orders travel as compact text lines on the skip
// answer's `operationalOrders` field (analysis/stage4-contracts.md §3.3), the
// same transport the front orders and war ledgers use: a small, provider-safe
// string instead of a nested object.
//
// Line grammar (one per line, verb first, key="value" pairs):
//   ORDER owner="Kiwiland" unit="unit-..." kind="attack" target="unit-..." reason="..."
//   ORDER owner="Kiwiland" unit="unit-..." kind="move" toLng="147.2" toLat="-37.8" reason="..."
//   ORDER owner="Kiwiland" unit="unit-..." kind="capture" target="site-..." reason="..."
//   ORDER owner="Kiwiland" unit="unit-..." kind="hold"|"withdraw"
//   RAISE owner="Kiwiland" city="key-..." echelon="battalion" class="infantry" [unit="unit-..."] [name="..."]
//   WAR owner="Kiwiland" target="Emutopia" reason="..."
//
// `owner` and `unit` may be human names or ids; the bridge resolves names
// against the world. `owner` may be omitted on ORDER (the bridge takes it from
// the unit), and is required on RAISE and WAR.
//
// Pure and import-free: bare-node testable, never throws, bounded. Decoding
// returns `{ requests, rejected }`; `rejected` rows are
// `{ index: <1-based line number>, line: <raw line, trimmed>, reason }`.
// Requests are what the bridge (runtime/strategicCommand.js
// applyOperationalOrderRequests) takes, plus the empty-string fields the
// contract shapes name. Bad lines are reported, never silently dropped.

export const MAX_OPERATIONAL_ORDER_REQUESTS = 32;
export const MAX_OPERATIONAL_ORDER_LINE_CHARS = 600;

const MAX_VALUE_CHARS = 240;
const ORDER_KINDS = Object.freeze(["move", "attack", "capture", "hold", "withdraw"]);
const ORDER_KIND_SET = new Set(ORDER_KINDS);

// The keys each verb knows. A key the verb does not know rejects the line with a
// reason naming the key ("unknown keys are reported and skipped"): the bridge
// never reads a guessed field, and the model is told what to fix.
const VERB_KEYS = Object.freeze({
  ORDER: new Set(["owner", "unit", "unitId", "kind", "target", "targetId", "targetLabel", "label", "toLng", "toLat", "reason"]),
  RAISE: new Set(["owner", "city", "cityId", "echelon", "class", "maneuverClass", "unit", "unitId", "name", "reason"]),
  WAR: new Set(["owner", "target", "targetId", "reason"]),
});

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();

const unescapeValue = (value) => String(value ?? "")
  // One pass so an escaped backslash before an "n" (\\n) stays a backslash and
  // an "n", while a typed \n, \r or \t inside a line is whitespace.
  .replace(/\\(["'\\nrt])/g, (_match, ch) => (ch === "n" || ch === "r" || ch === "t" ? " " : ch))
  .replace(/\s+/g, " ")
  .trim();

const escapeValue = (value) => clean(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');

const finiteNumber = (value) => {
  const text = clean(value);
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
};

// Parse the `key="value"` (or `key='value'`, or bare `key=value`) pairs after
// the verb. Returns `{ attrs }` or `{ error }`. A key may appear once; quoted
// values take escapes; anything trailing that is not a pair is an error.
const parseAttributes = (source) => {
  const attrs = {};
  const pattern = /([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^\s"']+))/y;
  let cursor = 0;
  const text = String(source ?? "");
  while (cursor < text.length) {
    while (cursor < text.length && /\s/.test(text[cursor])) cursor += 1;
    if (cursor >= text.length) break;
    pattern.lastIndex = cursor;
    const match = pattern.exec(text);
    if (!match) {
      return { error: `could not parse near "${text.slice(cursor, cursor + 32).trim()}" (expected key="value")` };
    }
    const key = match[1];
    const rawValue = match[2] ?? match[3] ?? match[4] ?? "";
    const value = unescapeValue(rawValue);
    if (value.length > MAX_VALUE_CHARS) {
      return { error: `value for "${key}" is too long (max ${MAX_VALUE_CHARS} characters)` };
    }
    if (Object.prototype.hasOwnProperty.call(attrs, key)) {
      return { error: `key "${key}" appears twice on one line` };
    }
    attrs[key] = value;
    cursor = pattern.lastIndex;
  }
  return { attrs };
};

const coordinateOf = (attrs, key, min, max, reject) => {
  if (attrs[key] === undefined || attrs[key] === "") return null;
  const value = finiteNumber(attrs[key]);
  if (value === null || value < min || value > max) {
    reject(`${key} must be a number between ${min} and ${max}`);
    return undefined;
  }
  return value;
};

// One ORDER line -> request, or { error }.
const decodeOrder = (attrs) => {
  const owner = clean(attrs.owner);
  const unitId = clean(attrs.unit ?? attrs.unitId);
  const kind = fold(attrs.kind);
  let targetLabel = clean(attrs.targetLabel ?? attrs.label);
  let targetId = clean(attrs.target ?? attrs.targetId);
  // For attack/capture, a target written as a name is still a usable target
  // id: the bridge resolves names against the world either way. A move keeps
  // its coordinates and label apart (a target is only a destination hint).
  if (!targetId && targetLabel && (kind === "attack" || kind === "capture")) targetId = targetLabel;
  const reason = clean(attrs.reason);

  if (!unitId) return { error: "ORDER needs unit" };
  if (!kind) return { error: `ORDER needs kind (one of ${ORDER_KINDS.join(", ")})` };
  if (!ORDER_KIND_SET.has(kind)) return { error: `ORDER kind "${kind}" is not one of ${ORDER_KINDS.join(", ")}` };

  let error = "";
  const reject = (message) => { if (!error) error = message; };
  const toLng = coordinateOf(attrs, "toLng", -180, 180, reject);
  const toLat = coordinateOf(attrs, "toLat", -90, 90, reject);
  if (error) return { error };
  if ((toLng === null) !== (toLat === null)) return { error: "ORDER move needs both toLng and toLat" };

  if (kind === "move") {
    if (toLng === null && !targetId && !targetLabel) {
      return { error: "ORDER move needs toLng and toLat, or a target/targetLabel" };
    }
  } else if (kind === "attack") {
    if (!targetId && !targetLabel) return { error: "ORDER attack needs target (the enemy formation's id or name)" };
  } else if (kind === "capture") {
    if (!targetId && !targetLabel) return { error: "ORDER capture needs target (the site or key settlement's id or name)" };
  }

  const request = { type: "order", owner, unitId, kind };
  // Hold/Withdraw ignore target fields: there is nothing to point at.
  if (kind !== "hold" && kind !== "withdraw") {
    if (targetId) request.targetId = targetId;
    // Attack names an enemy formation; the bridge reads either spelling.
    if (kind === "attack" && targetId) request.targetUnitId = targetId;
    if (toLng !== null && toLat !== null) {
      request.toLng = toLng;
      request.toLat = toLat;
    }
    if (targetLabel) request.targetLabel = targetLabel;
  }
  request.reason = reason;
  return { request };
};

// One RAISE line -> request, or { error }. `unit=` means reinforce that
// existing formation; `echelon`/`class` default to a battalion of infantry.
const decodeRaise = (attrs) => {
  const owner = clean(attrs.owner);
  const cityId = clean(attrs.city ?? attrs.cityId);
  if (!owner) return { error: "RAISE needs owner" };
  if (!cityId) return { error: "RAISE needs city (a controlled key settlement's id or name)" };
  const echelon = fold(attrs.echelon) || "battalion";
  let maneuverClass = fold(attrs.class ?? attrs.maneuverClass) || "infantry";
  // supply.js spells the class "armour"; take the American spelling too.
  if (maneuverClass === "armor") maneuverClass = "armour";
  const unitId = clean(attrs.unit ?? attrs.unitId);
  const name = clean(attrs.name);
  return {
    request: {
      type: "raise",
      owner,
      cityId,
      echelon,
      maneuverClass,
      unitId,
      name,
    },
  };
};

// One WAR line -> request, or { error }.
const decodeWar = (attrs) => {
  const owner = clean(attrs.owner);
  const target = clean(attrs.target ?? attrs.targetId);
  if (!owner) return { error: "WAR needs owner" };
  if (!target) return { error: "WAR needs target" };
  return { request: { type: "war", owner, target, reason: clean(attrs.reason) } };
};

const DECODERS = Object.freeze({ ORDER: decodeOrder, RAISE: decodeRaise, WAR: decodeWar });

const asTextLines = (value) => {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .filter((entry) => typeof entry === "string" || typeof entry === "number")
      .map((entry) => String(entry))
      .join("\n");
  }
  return "";
};

// Decode the answer's `operationalOrders` text into bridge requests.
// Never throws. Returns `{ requests, rejected }`; `rejected` rows carry the
// 1-based line number, the trimmed line and why it was skipped.
export const decodeOperationalOrders = (value, { maxRequests = MAX_OPERATIONAL_ORDER_REQUESTS } = {}) => {
  const requests = [];
  const rejected = [];
  const limit = Math.max(1, Math.min(MAX_OPERATIONAL_ORDER_REQUESTS * 4, Math.trunc(Number(maxRequests) || MAX_OPERATIONAL_ORDER_REQUESTS)));
  const text = asTextLines(value).replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "");
  if (!text.trim()) return { requests, rejected };
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const lineNumber = index + 1;
    let line = lines[index].trim();
    if (!line) continue;
    // Tolerate markdown fences and list bullets a model sometimes adds.
    if (/^```/.test(line)) continue;
    if (line.startsWith("- ") || line.startsWith("* ")) line = line.slice(2).trim();
    if (!line) continue;
    if (line.startsWith("#") || line.startsWith("//")) continue;
    if (line.length > MAX_OPERATIONAL_ORDER_LINE_CHARS) {
      rejected.push({ index: lineNumber, line: line.slice(0, MAX_OPERATIONAL_ORDER_LINE_CHARS), reason: `line is too long (max ${MAX_OPERATIONAL_ORDER_LINE_CHARS} characters)` });
      continue;
    }
    const verbMatch = /^([A-Za-z]+)/.exec(line);
    const verb = verbMatch ? verbMatch[1].toUpperCase() : "";
    const decoder = DECODERS[verb];
    if (!decoder) {
      rejected.push({ index: lineNumber, line, reason: verb ? `unknown line type "${verb}" (expected ORDER, RAISE or WAR)` : "missing line type (expected ORDER, RAISE or WAR)" });
      continue;
    }
    const rest = line.slice(verbMatch[0].length).trim();
    const parsed = parseAttributes(rest);
    if (parsed.error) {
      rejected.push({ index: lineNumber, line, reason: parsed.error });
      continue;
    }
    const unknown = Object.keys(parsed.attrs).find((key) => !VERB_KEYS[verb].has(key));
    if (unknown) {
      rejected.push({ index: lineNumber, line, reason: `unknown key "${unknown}" for ${verb}` });
      continue;
    }
    let decoded;
    try {
      decoded = decoder(parsed.attrs);
    } catch {
      decoded = { error: `${verb} line could not be read` };
    }
    if (decoded.error) {
      rejected.push({ index: lineNumber, line, reason: decoded.error });
      continue;
    }
    if (requests.length >= limit) {
      rejected.push({ index: lineNumber, line, reason: `too many requests (max ${limit} per answer)` });
      continue;
    }
    requests.push(decoded.request);
  }
  return { requests, rejected };
};

// Format one bridge request back into its canonical line (used by the prompt
// block, tests and receipts). Anything not a known request formats as "".
export const formatOperationalOrderLine = (request) => {
  if (!request || typeof request !== "object" || Array.isArray(request)) return "";
  const type = fold(request.type);
  if (type === "order") {
    const unitId = clean(request.unitId ?? request.unit);
    const kind = fold(request.kind);
    if (!unitId || !ORDER_KIND_SET.has(kind)) return "";
    const parts = [`ORDER`];
    const owner = clean(request.owner);
    if (owner) parts.push(`owner="${escapeValue(owner)}"`);
    parts.push(`unit="${escapeValue(unitId)}"`);
    parts.push(`kind="${kind}"`);
    const targetId = clean(request.targetId ?? request.targetUnitId ?? request.target);
    if (kind !== "hold" && kind !== "withdraw") {
      if (targetId) parts.push(`target="${escapeValue(targetId)}"`);
      const toLng = finiteNumber(request.toLng);
      const toLat = finiteNumber(request.toLat);
      if (toLng !== null && toLat !== null) {
        parts.push(`toLng="${toLng}"`, `toLat="${toLat}"`);
      }
      const targetLabel = clean(request.targetLabel);
      if (targetLabel) parts.push(`targetLabel="${escapeValue(targetLabel)}"`);
    }
    const reason = clean(request.reason);
    if (reason) parts.push(`reason="${escapeValue(reason)}"`);
    return parts.join(" ");
  }
  if (type === "raise") {
    const owner = clean(request.owner);
    const cityId = clean(request.cityId ?? request.city);
    if (!owner || !cityId) return "";
    const echelon = fold(request.echelon) || "battalion";
    const maneuverClass = fold(request.maneuverClass ?? request.class) || "infantry";
    const parts = [`RAISE`, `owner="${escapeValue(owner)}"`, `city="${escapeValue(cityId)}"`, `echelon="${escapeValue(echelon)}"`, `class="${escapeValue(maneuverClass)}"`];
    const unitId = clean(request.unitId ?? request.unit);
    if (unitId) parts.push(`unit="${escapeValue(unitId)}"`);
    const name = clean(request.name);
    if (name) parts.push(`name="${escapeValue(name)}"`);
    return parts.join(" ");
  }
  if (type === "war") {
    const owner = clean(request.owner);
    const target = clean(request.target ?? request.targetId);
    if (!owner || !target) return "";
    const parts = [`WAR`, `owner="${escapeValue(owner)}"`, `target="${escapeValue(target)}"`];
    const reason = clean(request.reason);
    if (reason) parts.push(`reason="${escapeValue(reason)}"`);
    return parts.join(" ");
  }
  return "";
};
