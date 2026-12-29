// Run: node --test src/Game/AI/compatibleRequest.test.js
//
// Non-secret request settings for OpenAI/Anthropic-compatible connections:
// auth styles, custom-header validation, opaque key-reference substitution and
// the order in which the two sets of headers merge. No network is involved.
import test from "node:test";
import assert from "node:assert/strict";

import {
  AUTH_STYLE_OPTIONS,
  defaultAuthStyle,
  normalizeAuthStyle,
  parseExtraHeaders,
  connectionRequestHeaders,
} from "./compatibleRequest.js";

const REF = "ohref-v1-connection_1";
const MALFORMED = 'Custom headers must be a JSON object, for example {"X-Title":"Open Megalomania"}.';

test("AUTH_STYLE_OPTIONS lists the four auth styles in order and is frozen", () => {
  assert.deepEqual(AUTH_STYLE_OPTIONS, [
    { value: "bearer", label: "Authorization: Bearer" },
    { value: "x-api-key", label: "x-api-key header" },
    { value: "api-key", label: "api-key header" },
    { value: "none", label: "No auth header" },
  ]);
  assert.ok(Object.isFrozen(AUTH_STYLE_OPTIONS));
  assert.ok(AUTH_STYLE_OPTIONS.every((option) => Object.isFrozen(option)));
});

test("defaultAuthStyle gives Anthropic-compatible x-api-key and everything else bearer", () => {
  assert.equal(defaultAuthStyle("anthropic-compatible"), "x-api-key");
  for (const provider of ["openai-compatible", "openai", "anthropic", "gemini", "agent", "", undefined, null]) {
    assert.equal(defaultAuthStyle(provider), "bearer", `provider ${String(provider)}`);
  }
});

test("normalizeAuthStyle keeps valid values, trims them, and falls back by provider", () => {
  for (const value of ["bearer", "x-api-key", "api-key", "none"]) {
    assert.equal(normalizeAuthStyle(value, "openai-compatible"), value);
    assert.equal(normalizeAuthStyle(value, "anthropic-compatible"), value);
    assert.equal(normalizeAuthStyle(`  ${value}\n`, "anthropic-compatible"), value);
  }
  assert.equal(normalizeAuthStyle("", "anthropic-compatible"), "x-api-key");
  assert.equal(normalizeAuthStyle(null, "anthropic-compatible"), "x-api-key");
  assert.equal(normalizeAuthStyle(undefined, "anthropic-compatible"), "x-api-key");
  // Values are matched case-sensitively; anything unknown falls back.
  assert.equal(normalizeAuthStyle("Bearer", "anthropic-compatible"), "x-api-key");
  assert.equal(normalizeAuthStyle("basic", "openai-compatible"), "bearer");
  assert.equal(normalizeAuthStyle("", "openai-compatible"), "bearer");
  assert.equal(normalizeAuthStyle("unknown"), "bearer");
  assert.equal(normalizeAuthStyle(0, "anthropic-compatible"), "x-api-key");
  assert.equal(normalizeAuthStyle({}, "openai-compatible"), "bearer");
});

test("connectionRequestHeaders writes the chosen auth header style", () => {
  assert.deepEqual(
    connectionRequestHeaders({ provider: "openai-compatible", apiKey: REF, authStyle: "bearer" }),
    { Authorization: `Bearer ${REF}` },
  );
  assert.deepEqual(
    connectionRequestHeaders({ provider: "openai-compatible", apiKey: REF, authStyle: "x-api-key" }),
    { "x-api-key": REF },
  );
  assert.deepEqual(
    connectionRequestHeaders({ provider: "openai-compatible", apiKey: REF, authStyle: "api-key" }),
    { "api-key": REF },
  );
  assert.deepEqual(
    connectionRequestHeaders({ provider: "openai-compatible", apiKey: REF, authStyle: "none" }),
    {},
  );
});

test("connectionRequestHeaders falls back to the provider's default auth style", () => {
  assert.deepEqual(
    connectionRequestHeaders({ provider: "openai-compatible", apiKey: REF }),
    { Authorization: `Bearer ${REF}` },
  );
  assert.deepEqual(
    connectionRequestHeaders({ provider: "openai-compatible", apiKey: REF, authStyle: "Basic" }),
    { Authorization: `Bearer ${REF}` },
  );
  assert.deepEqual(
    connectionRequestHeaders({ provider: "anthropic-compatible", apiKey: REF }),
    { "x-api-key": REF },
  );
  assert.deepEqual(
    connectionRequestHeaders({ provider: "anthropic-compatible", apiKey: REF, authStyle: "" }),
    { "x-api-key": REF },
  );
  assert.deepEqual(
    connectionRequestHeaders({ provider: "anthropic-compatible", apiKey: REF, authStyle: "bogus" }),
    { "x-api-key": REF },
  );
  assert.deepEqual(connectionRequestHeaders(), {});
  assert.deepEqual(connectionRequestHeaders({ provider: "openai-compatible" }), {});
});

test("connectionRequestHeaders omits auth headers when the key is empty or blank", () => {
  for (const authStyle of ["bearer", "x-api-key", "api-key", "none"]) {
    for (const apiKey of ["", "   ", null, undefined]) {
      assert.deepEqual(
        connectionRequestHeaders({ provider: "openai-compatible", apiKey, authStyle }),
        {},
        `openai-compatible ${authStyle} ${String(apiKey)}`,
      );
      assert.deepEqual(
        connectionRequestHeaders({ provider: "anthropic-compatible", apiKey, authStyle }),
        {},
        `anthropic-compatible ${authStyle} ${String(apiKey)}`,
      );
    }
  }
});

test("connectionRequestHeaders trims the key reference before writing it", () => {
  assert.deepEqual(
    connectionRequestHeaders({ provider: "openai-compatible", apiKey: `  ${REF}\n`, authStyle: "bearer" }),
    { Authorization: `Bearer ${REF}` },
  );
  assert.deepEqual(
    connectionRequestHeaders({ provider: "openai-compatible", apiKey: `  ${REF}  `, authStyle: "x-api-key" }),
    { "x-api-key": REF },
  );
});

test("parseExtraHeaders accepts a JSON object or a plain object", () => {
  assert.deepEqual(
    parseExtraHeaders('{"X-Title":"Open Megalomania","HTTP-Referer":"https://example.test"}'),
    { headers: { "X-Title": "Open Megalomania", "HTTP-Referer": "https://example.test" }, error: "" },
  );
  assert.deepEqual(
    parseExtraHeaders({ "X-Custom": "value" }),
    { headers: { "X-Custom": "value" }, error: "" },
  );
  // Non-string values become strings; null and undefined become empty strings.
  assert.deepEqual(
    parseExtraHeaders(' { "X-Number": 42, "X-Null": null, "X-Bool": false, "X-Undefined": null } '),
    { headers: { "X-Number": "42", "X-Null": "", "X-Bool": "false", "X-Undefined": "" }, error: "" },
  );
  // Header names are trimmed.
  assert.deepEqual(
    parseExtraHeaders('{" X-Padded ":"v"}'),
    { headers: { "X-Padded": "v" }, error: "" },
  );
  assert.deepEqual(parseExtraHeaders("{}"), { headers: {}, error: "" });
});

test("parseExtraHeaders treats blank or missing input as no custom headers", () => {
  for (const value of ["", "   \n\t", null, undefined]) {
    assert.deepEqual(parseExtraHeaders(value), { headers: {}, error: "" }, String(value));
  }
});

test("parseExtraHeaders rejects malformed JSON with a helpful example", () => {
  for (const value of ["{bad json", '{"X-Test": }', "{X-Test: 1}", "{", "X-Test: 1"]) {
    assert.deepEqual(parseExtraHeaders(value), { headers: {}, error: MALFORMED }, value);
  }
});

test("parseExtraHeaders rejects JSON values that are not objects", () => {
  for (const value of ["[]", "[1,2]", "null", '"text"', "42", "true", "false"]) {
    assert.deepEqual(
      parseExtraHeaders(value),
      { headers: {}, error: "Custom headers must be a JSON object." },
      value,
    );
  }
});

test("parseExtraHeaders rejects invalid header names and returns no partial headers", () => {
  assert.deepEqual(parseExtraHeaders('{"Bad Name":"x"}'), {
    headers: {},
    error: '"Bad Name" is not a valid header name.',
  });
  assert.deepEqual(parseExtraHeaders('{"X-Good":"ok","Bad:Name":"x"}'), {
    headers: {},
    error: '"Bad:Name" is not a valid header name.',
  });
  assert.deepEqual(parseExtraHeaders('{"":"x"}'), {
    headers: {},
    error: '"" is not a valid header name.',
  });
  assert.deepEqual(parseExtraHeaders('{"X-Bad\\nName":"x"}'), {
    headers: {},
    error: '"X-Bad\nName" is not a valid header name.',
  });
  assert.deepEqual(parseExtraHeaders('{"X-Café":"x"}'), {
    headers: {},
    error: '"X-Café" is not a valid header name.',
  });
  assert.deepEqual(parseExtraHeaders({ "X-Test": "ok", "X-With Space": "x" }), {
    headers: {},
    error: '"X-With Space" is not a valid header name.',
  });
});

test("parseExtraHeaders accepts token characters permitted in header names", () => {
  const headers = {
    "X-Weird_Header.1!#$%&'*+^`|~": "ok",
    "X-Normal-Header": "ok",
  };
  assert.deepEqual(parseExtraHeaders(headers), { headers, error: "" });
});

test("parseExtraHeaders rejects carriage returns and line breaks in values", () => {
  for (const value of ["line1\r\nInjected: yes", "line1\nInjected: yes", "line1\rInjected: yes"]) {
    assert.deepEqual(parseExtraHeaders({ "X-Test": value }), {
      headers: {},
      error: "The X-Test header contains a line break.",
    });
  }
  assert.deepEqual(
    parseExtraHeaders('{"X-Test":"line1\\r\\nInjected: yes"}'),
    { headers: {}, error: "The X-Test header contains a line break." },
  );
  // One bad entry rejects the whole set, including headers that came before it.
  assert.deepEqual(
    parseExtraHeaders({ "X-Fine": "ok", "X-Test": "a\r\nb" }),
    { headers: {}, error: "The X-Test header contains a line break." },
  );
});

test("parseExtraHeaders rejects sensitive headers case-insensitively", () => {
  const names = [
    "Authorization",
    "authorization",
    "AUTHORIZATION",
    "X-Api-Key",
    "x-api-key",
    "api-key",
    "API-KEY",
    "Cookie",
    "cookie",
    "Proxy-Authorization",
    "proxy-authorization",
  ];
  for (const name of names) {
    assert.deepEqual(
      parseExtraHeaders({ [name]: "secret" }),
      {
        headers: {},
        error: `Use the auth style for ${name}; custom headers cannot carry Authorization or API-key headers.`,
      },
      name,
    );
  }
  // Padding is trimmed before the sensitivity check, which uses the trimmed name.
  assert.deepEqual(parseExtraHeaders({ "  Authorization  ": "Bearer x" }), {
    headers: {},
    error: "Use the auth style for Authorization; custom headers cannot carry Authorization or API-key headers.",
  });
  // A sensitive entry rejects the whole set, including headers that came before it.
  assert.deepEqual(parseExtraHeaders({ "X-Fine": "ok", Cookie: "a=b" }), {
    headers: {},
    error: "Use the auth style for Cookie; custom headers cannot carry Authorization or API-key headers.",
  });
});

test("connectionRequestHeaders replaces {{API_KEY}} in custom header values with the opaque reference", () => {
  const headers = connectionRequestHeaders({
    provider: "openai-compatible",
    apiKey: REF,
    authStyle: "bearer",
    extraHeaders: JSON.stringify({
      "X-Key": "{{API_KEY}}",
      "X-Wrapped": "Bearer {{API_KEY}}",
      "X-Twice": "{{API_KEY}}/{{API_KEY}}",
      "X-Other": "keep me",
    }),
  });
  assert.deepEqual(headers, {
    Authorization: `Bearer ${REF}`,
    "X-Key": REF,
    "X-Wrapped": `Bearer ${REF}`,
    "X-Twice": `${REF}/${REF}`,
    "X-Other": "keep me",
  });
  assert.ok(Object.values(headers).every((value) => !String(value).includes("{{API_KEY}}")));
  assert.ok(Object.entries(headers).filter(([name]) => name !== "X-Other").every(([, value]) => String(value).includes(REF)));

  // A plain object works the same way, and the Anthropic-compatible default
  // auth header is included alongside the substituted custom header.
  assert.deepEqual(
    connectionRequestHeaders({
      provider: "anthropic-compatible",
      apiKey: REF,
      extraHeaders: { "X-Key": "{{API_KEY}}" },
    }),
    { "x-api-key": REF, "X-Key": REF },
  );
});

test("connectionRequestHeaders substitutes an empty string for {{API_KEY}} when no key is present", () => {
  assert.deepEqual(
    connectionRequestHeaders({
      provider: "openai-compatible",
      apiKey: "   ",
      authStyle: "bearer",
      extraHeaders: '{"X-Key":"pre-{{API_KEY}}-post"}',
    }),
    { "X-Key": "pre--post" },
  );
});

test("connectionRequestHeaders adds custom headers after the auth headers and lets them replace non-auth defaults", () => {
  const headers = connectionRequestHeaders({
    provider: "openai-compatible",
    apiKey: REF,
    authStyle: "x-api-key",
    extraHeaders: '{"Content-Type":"application/json; charset=utf-8","X-Custom":"1","Accept":"application/json"}',
  });
  assert.deepEqual(headers, {
    "x-api-key": REF,
    "Content-Type": "application/json; charset=utf-8",
    "X-Custom": "1",
    Accept: "application/json",
  });

  // This is the merge the request paths use: defaults first, then the
  // connection headers, so a custom Content-Type replaces the default.
  const merged = {
    "Content-Type": "application/json",
    ...connectionRequestHeaders({
      provider: "openai-compatible",
      apiKey: REF,
      authStyle: "bearer",
      extraHeaders: '{"Content-Type":"application/json; charset=utf-8"}',
    }),
  };
  assert.deepEqual(merged, {
    "Content-Type": "application/json; charset=utf-8",
    Authorization: `Bearer ${REF}`,
  });

  // The auth header names are reserved: with authStyle none, a custom
  // Authorization header is still refused instead of becoming an override.
  for (const name of ["Authorization", "authorization", "x-api-key", "api-key", "Cookie"]) {
    assert.throws(
      () => connectionRequestHeaders({
        provider: "openai-compatible",
        apiKey: REF,
        authStyle: "none",
        extraHeaders: JSON.stringify({ [name]: "attacker value" }),
      }),
      new RegExp(`Use the auth style for ${name}; custom headers cannot carry Authorization or API-key headers\\.`),
      name,
    );
  }
});

test("connectionRequestHeaders throws the parse error for bad custom headers without echoing the value", () => {
  assert.throws(
    () => connectionRequestHeaders({ provider: "openai-compatible", apiKey: REF, extraHeaders: "{not json" }),
    (error) => error instanceof Error && error.message === MALFORMED,
  );
  assert.throws(
    () => connectionRequestHeaders({ provider: "openai-compatible", apiKey: REF, extraHeaders: '["X-Test"]' }),
    /Custom headers must be a JSON object\./,
  );
  assert.throws(
    () => connectionRequestHeaders({ provider: "anthropic-compatible", apiKey: REF, extraHeaders: '{"X-Test":"a\\r\\nb"}' }),
    /The X-Test header contains a line break\./,
  );
  assert.throws(
    () => connectionRequestHeaders({ provider: "openai-compatible", apiKey: REF, extraHeaders: '{"Bad Name":"x"}' }),
    /"Bad Name" is not a valid header name\./,
  );
  try {
    connectionRequestHeaders({
      provider: "openai-compatible",
      apiKey: REF,
      extraHeaders: '{"Authorization":"Bearer sk-do-not-echo"}',
    });
    assert.fail("expected connectionRequestHeaders to throw");
  } catch (error) {
    assert.match(error.message, /Use the auth style for Authorization/);
    assert.ok(!error.message.includes("sk-do-not-echo"));
  }
});
