// Run: node --test src/Game/AI/connectionTest.test.js
//
// Connection testing sends one small non-game request through POST /api/ai/relay.
// The relay is faked here: every test captures the relayed { url, method,
// headers, payload } bodies and answers with fake Response objects. The module
// must never throw; a failed test is always an { ok: false, message, latencyMs }
// result. globalThis.fetch is restored in finally.
import test from "node:test";
import assert from "node:assert/strict";

import { testAiConnection } from "./connectionTest.js";

const OPENAI_KEY = "ohref-v1-openai_conn";
const COMPAT_KEY = "ohref-v1-compat_conn";
const ANTHROPIC_KEY = "ohref-v1-anthropic_conn";
const ANTHROPIC_COMPAT_KEY = "ohref-v1-anthropic_compat_conn";
const GEMINI_KEY = "ohref-v1-gemini_conn";
const RELAY_NOT_REACHED = "The local relay could not be reached. Start the local server and try again.";
const RELAY_UNAVAILABLE = "The local relay is not available here.";

const fakeResponse = (status, body) => {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
  };
};

const relaySequence = (...replies) => (call, index) => {
  if (index >= replies.length) {
    throw new Error(`unexpected extra relay call to ${call.body?.url ?? call.url}`);
  }
  const reply = replies[index];
  return typeof reply === "function" ? reply(call, index) : reply;
};

const withRelay = async (handler, run) => {
  const hadOwnFetch = Object.prototype.hasOwnProperty.call(globalThis, "fetch");
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    const call = {
      url,
      method: init.method,
      headers: init.headers,
      body,
      signal: init.signal,
    };
    calls.push(call);
    if (typeof handler !== "function") throw new TypeError("unexpected relay call");
    return handler(call, calls.length - 1);
  };
  try {
    const value = await run(calls);
    return { calls, value };
  } finally {
    if (hadOwnFetch) globalThis.fetch = previousFetch;
    else delete globalThis.fetch;
  }
};

const withoutFetch = async (run) => {
  const hadOwnFetch = Object.prototype.hasOwnProperty.call(globalThis, "fetch");
  const previousFetch = globalThis.fetch;
  delete globalThis.fetch;
  try {
    return await run();
  } finally {
    if (hadOwnFetch) globalThis.fetch = previousFetch;
    else delete globalThis.fetch;
  }
};

const assertResultShape = (result) => {
  assert.deepEqual(Object.keys(result).sort(), ["latencyMs", "message", "ok"]);
  assert.equal(typeof result.message, "string");
  assert.ok(Number.isFinite(result.latencyMs) && result.latencyMs >= 0, "latencyMs is a non-negative number");
};

const assertFailure = (result, message) => {
  assertResultShape(result);
  assert.equal(result.ok, false);
  assert.equal(result.message, message);
};

const assertSuccess = (result, message) => {
  assertResultShape(result);
  assert.equal(result.ok, true);
  assert.equal(result.message, message);
};

test("openai-compatible: lists models, chats with the first model, and reports the reply, model count and latency", async () => {
  const connection = {
    provider: "openai-compatible",
    endpoint: "https://gateway.example.test/v1/",
    apiKey: COMPAT_KEY,
    authStyle: "bearer",
    extraHeaders: '{"X-Title":"Open Megalomania","X-Key":"{{API_KEY}}"}',
  };
  const { calls, value: result } = await withRelay(relaySequence(
    fakeResponse(200, { data: [{ id: "first-model" }, { id: "second-model" }] }),
    fakeResponse(200, { choices: [{ message: { content: "OK" } }] }),
  ), () => testAiConnection(connection));

  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.url, "/api/ai/relay");
    assert.equal(call.method, "POST");
    assert.deepEqual(call.headers, { "Content-Type": "application/json" });
    assert.ok(call.signal instanceof AbortSignal);
    assert.equal(call.signal.aborted, false);
  }

  const expectedHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${COMPAT_KEY}`,
    "X-Title": "Open Megalomania",
    "X-Key": COMPAT_KEY,
  };
  assert.deepEqual(calls[0].body, {
    url: "https://gateway.example.test/v1/models",
    method: "GET",
    headers: expectedHeaders,
  });
  assert.equal(calls[0].body.payload, undefined);
  assert.deepEqual(calls[1].body, {
    url: "https://gateway.example.test/v1/chat/completions",
    method: "POST",
    headers: expectedHeaders,
    payload: {
      model: "first-model",
      messages: [{ role: "user", content: "Reply with OK." }],
      max_tokens: 128,
      temperature: 0,
      stream: false,
    },
  });
  assertSuccess(result, "Connection works (first-model). 2 models visible; reply: “OK”.");
});

test("openai-compatible: an explicit model wins over the suggested model and the /models list", async () => {
  const connection = {
    provider: "openai-compatible",
    endpoint: "https://gateway.example.test/v1",
    apiKey: COMPAT_KEY,
    suggestedModel: "suggested-model",
  };
  const { calls, value: result } = await withRelay(relaySequence(
    fakeResponse(200, { data: [{ id: "listed-model" }] }),
    fakeResponse(200, { choices: [{ message: { content: "OK" } }] }),
  ), () => testAiConnection(connection, "explicit-model"));

  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.url, "https://gateway.example.test/v1/models");
  assert.equal(calls[1].body.payload.model, "explicit-model");
  assertSuccess(result, "Connection works (explicit-model). 1 model visible; reply: “OK”.");
});

test("openai-compatible: the suggested model is used before the /models list", async () => {
  const connection = {
    provider: "openai-compatible",
    endpoint: "https://gateway.example.test/v1",
    apiKey: COMPAT_KEY,
    suggestedModel: "suggested-model",
  };
  const { calls, value: result } = await withRelay(relaySequence(
    fakeResponse(200, { data: [{ id: "listed-model" }] }),
    fakeResponse(200, { choices: [{ message: { content: "OK" } }] }),
  ), () => testAiConnection(connection));

  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.payload.model, "suggested-model");
  assertSuccess(result, "Connection works (suggested-model). 1 model visible; reply: “OK”.");
});

test("openai-compatible: discovers a model from a `models` array and reads choices[0].text as the reply", async () => {
  const connection = {
    provider: "openai-compatible",
    endpoint: "https://gateway.example.test/v1",
    apiKey: COMPAT_KEY,
  };
  const { calls, value: result } = await withRelay(relaySequence(
    fakeResponse(200, { models: ["listed-model", { name: "second-model" }] }),
    fakeResponse(200, { choices: [{ text: "OK" }] }),
  ), () => testAiConnection(connection));

  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.payload.model, "listed-model");
  assertSuccess(result, "Connection works (listed-model). 2 models visible; reply: “OK”.");
});

test("openai-compatible: a successful /models with no models asks for a manual model without calling chat", async () => {
  const connection = {
    provider: "openai-compatible",
    endpoint: "https://gateway.example.test/v1",
    apiKey: COMPAT_KEY,
  };
  const { calls, value: result } = await withRelay(
    relaySequence(fakeResponse(200, { data: [] })),
    () => testAiConnection(connection),
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.url, "https://gateway.example.test/v1/models");
  assertFailure(result, "The endpoint answered but offered no model. Enter a model and try again.");
});

test("openai-compatible: a self-hosted endpoint with no key is allowed and sends no auth header", async () => {
  const connection = { provider: "openai-compatible", endpoint: "http://localhost:11434", apiKey: "" };
  const { calls, value: result } = await withRelay(relaySequence(
    fakeResponse(200, { data: [{ id: "llama3" }] }),
    fakeResponse(200, { choices: [{ message: { content: "OK" } }] }),
  ), () => testAiConnection(connection));

  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.url, "http://localhost:11434/v1/models");
  assert.equal(calls[1].body.url, "http://localhost:11434/v1/chat/completions");
  assert.deepEqual(calls[0].body.headers, { "Content-Type": "application/json" });
  assert.deepEqual(calls[1].body.headers, { "Content-Type": "application/json" });
  assertSuccess(result, "Connection works (llama3). 1 model visible; reply: “OK”.");
});

test("openai-compatible: a plaintext key is refused locally instead of being relayed", async () => {
  let relayCalls = 0;
  const connection = {
    provider: "openai-compatible",
    endpoint: "https://gateway.example.test/v1",
    apiKey: "sk-plaintext-do-not-send",
    suggestedModel: "some-model",
  };
  const { calls, value: result } = await withRelay(async () => {
    relayCalls += 1;
    return fakeResponse(200, {});
  }, () => testAiConnection(connection));

  assert.equal(relayCalls, 0);
  assert.equal(calls.length, 0);
  assertFailure(result, "Save an API key first, then test the connection.");
  assert.ok(!result.message.includes("sk-plaintext"));
});

test("openai-compatible and anthropic-compatible: an invalid endpoint fails locally without a relay call", async () => {
  const connections = [
    { provider: "openai-compatible", endpoint: "not a url", apiKey: "" },
    { provider: "openai-compatible", endpoint: "ftp://files.example.test", apiKey: "" },
    { provider: "openai-compatible", endpoint: "", apiKey: "" },
    { provider: "anthropic-compatible", endpoint: "not a url", apiKey: ANTHROPIC_COMPAT_KEY },
    { provider: "anthropic-compatible", endpoint: "ftp://files.example.test", apiKey: ANTHROPIC_COMPAT_KEY },
    { provider: "anthropic-compatible", endpoint: "", apiKey: ANTHROPIC_COMPAT_KEY },
  ];
  for (const connection of connections) {
    const label = `${connection.provider} ${JSON.stringify(connection.endpoint)}`;
    const { calls, value: result } = await withRelay(async () => {
      throw new Error("relay must not be called");
    }, () => testAiConnection(connection, "some-model"));
    assert.equal(calls.length, 0, label);
    assertFailure(result, "Enter a valid API base URL first.");
  }
});

test("openai-compatible: a manual model still works when /models fails (listing is optional)", async () => {
  const connection = {
    provider: "openai-compatible",
    endpoint: "https://gateway.example.test/v1",
    apiKey: COMPAT_KEY,
  };
  const { calls, value: result } = await withRelay(relaySequence(
    fakeResponse(404, { error: { message: "Not found" } }),
    fakeResponse(200, { choices: [{ message: { content: "OK" } }] }),
  ), () => testAiConnection(connection, "manual-model"));

  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.url, "https://gateway.example.test/v1/models");
  assert.equal(calls[1].body.url, "https://gateway.example.test/v1/chat/completions");
  assert.equal(calls[1].body.payload.model, "manual-model");
  assertSuccess(result, "Connection works (manual-model). reply: “OK”.");
});

test("openai-compatible: without a model, a refused /models reports the real error instead of offering no model", async () => {
  const cases = [
    { status: 401, body: { error: { message: "Incorrect API key provided." } }, expected: "Endpoint answered 401: Incorrect API key provided." },
    { status: 403, body: { error: "Forbidden" }, expected: "Endpoint answered 403: Forbidden" },
    { status: 500, body: { message: "upstream exploded" }, expected: "Endpoint answered 500: upstream exploded" },
    { status: 404, body: { error: "Not found" }, expected: "The endpoint does not list its models. Enter a model and try again." },
    { status: 405, body: "", expected: "The endpoint does not list its models. Enter a model and try again." },
  ];
  for (const shape of cases) {
    const connection = {
      provider: "openai-compatible",
      endpoint: "https://gateway.example.test/v1",
      apiKey: COMPAT_KEY,
    };
    const { calls, value: result } = await withRelay(
      relaySequence(fakeResponse(shape.status, shape.body)),
      () => testAiConnection(connection),
    );
    assert.equal(calls.length, 1, `${shape.status} does not go on to chat without a model`);
    assert.equal(calls[0].body.url, "https://gateway.example.test/v1/models");
    assertFailure(result, shape.expected);
  }
});

test("openai-compatible: custom headers merge after the default Content-Type and keep the auth header", async () => {
  const connection = {
    provider: "openai-compatible",
    endpoint: "https://gateway.example.test/v1",
    apiKey: COMPAT_KEY,
    authStyle: "api-key",
    extraHeaders: '{"Content-Type":"application/json; charset=utf-8","X-Custom":"v"}',
  };
  const { calls, value: result } = await withRelay(relaySequence(
    fakeResponse(200, { data: [{ id: "m" }] }),
    fakeResponse(200, { choices: [{ message: { content: "OK" } }] }),
  ), () => testAiConnection(connection));

  const expected = {
    "Content-Type": "application/json; charset=utf-8",
    "api-key": COMPAT_KEY,
    "X-Custom": "v",
  };
  assert.deepEqual(calls[0].body.headers, expected);
  assert.deepEqual(calls[1].body.headers, expected);
  assertSuccess(result, "Connection works (m). 1 model visible; reply: “OK”.");
});

test("bad custom headers fail locally before any relay call and without echoing the value", async () => {
  const secretValue = "sk-secret-in-header";
  const cases = [
    {
      connection: {
        provider: "openai-compatible",
        endpoint: "https://gateway.example.test/v1",
        apiKey: COMPAT_KEY,
        extraHeaders: `{"Authorization":"Bearer ${secretValue}"}`,
      },
      expected: "Use the auth style for Authorization; custom headers cannot carry Authorization or API-key headers.",
    },
    {
      connection: {
        provider: "openai-compatible",
        endpoint: "https://gateway.example.test/v1",
        apiKey: COMPAT_KEY,
        extraHeaders: `{"X-Api-Key":"${secretValue}"}`,
      },
      expected: "Use the auth style for X-Api-Key; custom headers cannot carry Authorization or API-key headers.",
    },
    {
      connection: {
        provider: "anthropic-compatible",
        endpoint: "https://proxy.example.test/v1",
        apiKey: ANTHROPIC_COMPAT_KEY,
        extraHeaders: `{"x-api-key":"${secretValue}"}`,
      },
      expected: "Use the auth style for x-api-key; custom headers cannot carry Authorization or API-key headers.",
    },
    {
      connection: {
        provider: "anthropic-compatible",
        endpoint: "https://proxy.example.test/v1",
        apiKey: ANTHROPIC_COMPAT_KEY,
        extraHeaders: `{"Authorization":"Bearer ${secretValue}"}`,
      },
      expected: "Use the auth style for Authorization; custom headers cannot carry Authorization or API-key headers.",
    },
    {
      connection: {
        provider: "openai-compatible",
        endpoint: "https://gateway.example.test/v1",
        apiKey: COMPAT_KEY,
        extraHeaders: '{"X-Test":"a\\r\\nInjected: yes"}',
      },
      expected: "The X-Test header contains a line break.",
    },
    {
      connection: {
        provider: "openai-compatible",
        endpoint: "https://gateway.example.test/v1",
        apiKey: COMPAT_KEY,
        extraHeaders: "{not json",
      },
      expected: 'Custom headers must be a JSON object, for example {"X-Title":"Open Megalomania"}.',
    },
    {
      connection: {
        provider: "openai-compatible",
        endpoint: "https://gateway.example.test/v1",
        apiKey: COMPAT_KEY,
        extraHeaders: '["X-Test"]',
      },
      expected: "Custom headers must be a JSON object.",
    },
    {
      connection: {
        provider: "openai-compatible",
        endpoint: "https://gateway.example.test/v1",
        apiKey: COMPAT_KEY,
        extraHeaders: '{"Bad Name":"x"}',
      },
      expected: '"Bad Name" is not a valid header name.',
    },
    {
      connection: {
        provider: "anthropic-compatible",
        endpoint: "https://proxy.example.test/v1",
        apiKey: ANTHROPIC_COMPAT_KEY,
        extraHeaders: '{"X-Test":"ok" "broken":1}',
      },
      expected: 'Custom headers must be a JSON object, for example {"X-Title":"Open Megalomania"}.',
    },
  ];

  for (const { connection, expected } of cases) {
    const { calls, value: result } = await withRelay(async () => {
      throw new Error("relay must not be called");
    }, () => testAiConnection(connection, "some-model"));
    assert.equal(calls.length, 0, `${connection.provider} ${connection.extraHeaders}`);
    assertFailure(result, expected);
    assert.ok(!result.message.includes(secretValue));
  }
});

test("openai-compatible: a 401 from chat is reported as a failed test, not thrown", async () => {
  const connection = {
    provider: "openai-compatible",
    endpoint: "https://gateway.example.test/v1",
    apiKey: COMPAT_KEY,
  };
  const { calls, value: result } = await withRelay(relaySequence(
    fakeResponse(200, { data: [{ id: "m" }] }),
    fakeResponse(401, { error: { message: "Incorrect API key provided." } }),
  ), () => testAiConnection(connection));

  assert.equal(calls.length, 2);
  assertFailure(result, "Endpoint answered 401: Incorrect API key provided.");
});

test("openai-compatible: a 400 from chat is reported as a failed test with the provider's message", async () => {
  const connection = {
    provider: "openai-compatible",
    endpoint: "https://gateway.example.test/v1",
    apiKey: COMPAT_KEY,
  };
  const { calls, value: result } = await withRelay(relaySequence(
    fakeResponse(200, { data: [{ id: "m" }] }),
    fakeResponse(400, { error: { message: "Unknown model: m" } }),
  ), () => testAiConnection(connection));

  assert.equal(calls.length, 2);
  assertFailure(result, "Endpoint answered 400: Unknown model: m");
});

test("openai-compatible: a 400 naming max_tokens gets one retry without the cap", async () => {
  const connection = {
    provider: "openai-compatible",
    endpoint: "https://gateway.example.test/v1",
    apiKey: COMPAT_KEY,
  };
  const { calls, value: result } = await withRelay(relaySequence(
    fakeResponse(200, { data: [{ id: "reasoning-model" }] }),
    fakeResponse(400, {
      error: {
        message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
      },
    }),
    fakeResponse(200, { choices: [{ message: { content: "OK" } }] }),
  ), () => testAiConnection(connection));

  assert.equal(calls.length, 3);
  assert.equal(calls[1].body.url, "https://gateway.example.test/v1/chat/completions");
  assert.equal(calls[1].body.payload.max_tokens, 128);
  assert.equal(calls[2].body.url, "https://gateway.example.test/v1/chat/completions");
  assert.deepEqual(calls[2].body.payload, {
    model: "reasoning-model",
    messages: [{ role: "user", content: "Reply with OK." }],
    temperature: 0,
    stream: false,
  });
  assertSuccess(result, "Connection works (reasoning-model). 1 model visible; reply: “OK”.");
});

test("provider error bodies are read from error strings, error.message, message, or raw text", async () => {
  const shapes = [
    { status: 401, body: { error: "bad key string" }, expected: "Endpoint answered 401: bad key string" },
    { status: 400, body: { error: { message: "bad request detail" } }, expected: "Endpoint answered 400: bad request detail" },
    { status: 429, body: { message: "slow down" }, expected: "Endpoint answered 429: slow down" },
    { status: 502, body: "upstream gateway exploded", expected: "Endpoint answered 502: upstream gateway exploded" },
    { status: 500, body: "", expected: "Endpoint answered 500: request failed" },
  ];
  for (const shape of shapes) {
    const connection = {
      provider: "openai-compatible",
      endpoint: "https://gateway.example.test/v1",
      apiKey: COMPAT_KEY,
    };
    const { value: result } = await withRelay(relaySequence(
      fakeResponse(200, { data: [{ id: "m" }] }),
      fakeResponse(shape.status, shape.body),
    ), () => testAiConnection(connection));
    assertFailure(result, shape.expected);
  }
});

test("provider errors are clipped and whitespace-collapsed to a readable length", async () => {
  const long = `${"word ".repeat(100)}\n\ntrailing`;
  const connection = {
    provider: "openai-compatible",
    endpoint: "https://gateway.example.test/v1",
    apiKey: COMPAT_KEY,
  };
  const { value: result } = await withRelay(relaySequence(
    fakeResponse(200, { data: [{ id: "m" }] }),
    fakeResponse(500, { error: { message: long } }),
  ), () => testAiConnection(connection));

  const clean = long.replace(/\s+/g, " ").trim();
  const clipped = clean.length > 320 ? `${clean.slice(0, 320)}…` : clean;
  assertFailure(result, `Endpoint answered 500: ${clipped}`);
  assert.equal(result.message.length, "Endpoint answered 500: ".length + 321);
  assert.ok(!result.message.includes("\n"));
});

test("openai: a stored-key reference is sent through the relay to the fixed OpenAI API", async () => {
  const connection = { provider: "openai", apiKey: OPENAI_KEY };
  const { calls, value: result } = await withRelay(relaySequence(
    fakeResponse(200, { data: [{ id: "gpt-5-mini" }, { id: "gpt-5" }] }),
    fakeResponse(200, { choices: [{ message: { content: "OK" } }] }),
  ), () => testAiConnection(connection));

  assert.equal(calls.length, 2);
  const expectedHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${OPENAI_KEY}`,
  };
  assert.deepEqual(calls[0].body, {
    url: "https://api.openai.com/v1/models",
    method: "GET",
    headers: expectedHeaders,
  });
  assert.deepEqual(calls[1].body, {
    url: "https://api.openai.com/v1/chat/completions",
    method: "POST",
    headers: expectedHeaders,
    payload: {
      model: "gpt-5-mini",
      messages: [{ role: "user", content: "Reply with OK." }],
      max_tokens: 128,
      temperature: 0,
      stream: false,
    },
  });
  assertSuccess(result, "Connection works (gpt-5-mini). 2 models visible; reply: “OK”.");
});

test("openai: a missing or plaintext key is refused locally without a relay call", async () => {
  for (const apiKey of ["", "   ", "sk-plaintext", "ohref-v1-", null, undefined]) {
    const { calls, value: result } = await withRelay(async () => {
      throw new Error("relay must not be called");
    }, () => testAiConnection({ provider: "openai", apiKey, suggestedModel: "gpt-5-mini" }));
    assert.equal(calls.length, 0, String(apiKey));
    assertFailure(result, "Save an API key first, then test the connection.");
  }
});

test("anthropic: a stored-key reference is sent as x-api-key through the relay to the fixed Anthropic API", async () => {
  const connection = { provider: "anthropic", apiKey: ANTHROPIC_KEY };
  const { calls, value: result } = await withRelay(
    relaySequence(fakeResponse(200, { content: [{ type: "text", text: "OK" }] })),
    () => testAiConnection(connection, "claude-sonnet-4-5"),
  );

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body, {
    url: "https://api.anthropic.com/v1/messages",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "anthropic-version": "2023-06-01",
      "x-api-key": ANTHROPIC_KEY,
    },
    payload: {
      model: "claude-sonnet-4-5",
      max_tokens: 128,
      messages: [{ role: "user", content: "Reply with OK." }],
    },
  });
  assertSuccess(result, "Connection works (claude-sonnet-4-5). reply: “OK”");
});

test("anthropic: a missing or plaintext key is refused locally without a relay call", async () => {
  for (const apiKey of ["", "   ", "sk-plaintext", null, undefined]) {
    const { calls, value: result } = await withRelay(async () => {
      throw new Error("relay must not be called");
    }, () => testAiConnection({ provider: "anthropic", apiKey }, "claude-sonnet-4-5"));
    assert.equal(calls.length, 0, String(apiKey));
    assertFailure(result, "Save an API key first, then test the connection.");
  }
});

test("anthropic-compatible: posts to /messages with x-api-key by default and reports the text reply", async () => {
  const connection = {
    provider: "anthropic-compatible",
    endpoint: "https://proxy.example.test/v1",
    apiKey: ANTHROPIC_COMPAT_KEY,
    extraHeaders: '{"X-Trace":"trace-1","X-Key":"{{API_KEY}}"}',
  };
  const { calls, value: result } = await withRelay(relaySequence(
    fakeResponse(200, {
      content: [
        { type: "thinking", thinking: "hidden" },
        { type: "text", text: "OK" },
        { type: "tool_use", id: "t" },
        { type: "text", text: "there" },
      ],
    }),
  ), () => testAiConnection(connection, "claude-sonnet-4-5"));

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body, {
    url: "https://proxy.example.test/v1/messages",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "anthropic-version": "2023-06-01",
      "x-api-key": ANTHROPIC_COMPAT_KEY,
      "X-Trace": "trace-1",
      "X-Key": ANTHROPIC_COMPAT_KEY,
    },
    payload: {
      model: "claude-sonnet-4-5",
      max_tokens: 128,
      messages: [{ role: "user", content: "Reply with OK." }],
    },
  });
  assertSuccess(result, "Connection works (claude-sonnet-4-5). reply: “OK there”");
});

test("anthropic-compatible: bearer, api-key and none auth styles reach the relayed headers", async () => {
  const cases = [
    { authStyle: "bearer", expected: { Authorization: `Bearer ${ANTHROPIC_COMPAT_KEY}` } },
    { authStyle: "x-api-key", expected: { "x-api-key": ANTHROPIC_COMPAT_KEY } },
    { authStyle: "api-key", expected: { "api-key": ANTHROPIC_COMPAT_KEY } },
    { authStyle: "none", expected: {} },
  ];
  const results = [];
  const relayedHeaders = [];
  const { calls } = await withRelay(async (call) => {
    relayedHeaders.push(call.body.headers);
    return fakeResponse(200, { content: [{ type: "text", text: "OK" }] });
  }, async () => {
    for (const { authStyle } of cases) {
      results.push(await testAiConnection({
        provider: "anthropic-compatible",
        endpoint: "https://proxy.example.test/v1",
        apiKey: ANTHROPIC_COMPAT_KEY,
        authStyle,
        extraHeaders: '{"X-Custom":"v"}',
      }, "claude-x"));
    }
  });

  assert.equal(calls.length, cases.length);
  for (let index = 0; index < cases.length; index += 1) {
    const { authStyle, expected } = cases[index];
    assert.equal(calls[index].body.url, "https://proxy.example.test/v1/messages");
    assert.deepEqual(relayedHeaders[index], {
      "Content-Type": "application/json",
      "anthropic-version": "2023-06-01",
      ...expected,
      "X-Custom": "v",
    }, authStyle);
    assertSuccess(results[index], "Connection works (claude-x). reply: “OK”");
  }
});

test("anthropic-compatible: a plaintext key is refused locally instead of being relayed", async () => {
  const { calls, value: result } = await withRelay(async () => {
    throw new Error("relay must not be called");
  }, () => testAiConnection({
    provider: "anthropic-compatible",
    endpoint: "https://proxy.example.test/v1",
    apiKey: "sk-plaintext-do-not-send",
  }, "claude-x"));
  assert.equal(calls.length, 0);
  assertFailure(result, "Save an API key first, then test the connection.");
  assert.ok(!result.message.includes("sk-plaintext"));
});

test("anthropic-compatible: no text blocks still reports the request was accepted", async () => {
  const connection = {
    provider: "anthropic-compatible",
    endpoint: "https://proxy.example.test/v1",
    apiKey: ANTHROPIC_COMPAT_KEY,
  };
  const { value: result } = await withRelay(relaySequence(
    fakeResponse(200, { content: [{ type: "thinking", thinking: "hidden" }] }),
  ), () => testAiConnection(connection, "claude-x"));

  assertSuccess(result, "Connection works (claude-x). request accepted.");
});

test("anthropic-compatible: 401 and 400 answers are reported as failed tests without throwing", async () => {
  const cases = [
    {
      status: 401,
      body: { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } },
      expected: "Endpoint answered 401: invalid x-api-key",
    },
    {
      status: 400,
      body: { type: "error", error: { type: "invalid_request_error", message: "max_tokens: 128 > 64" } },
      expected: "Endpoint answered 400: max_tokens: 128 > 64",
    },
  ];
  for (const { status, body, expected } of cases) {
    const connection = {
      provider: "anthropic-compatible",
      endpoint: "https://proxy.example.test/v1",
      apiKey: ANTHROPIC_COMPAT_KEY,
    };
    const { calls, value: result } = await withRelay(
      relaySequence(fakeResponse(status, body)),
      () => testAiConnection(connection, "claude-x"),
    );
    assert.equal(calls.length, 1);
    assertFailure(result, expected);
  }
});

test("gemini: sends generateContent via the relay with the stored-key reference in the URL", async () => {
  const connection = { provider: "gemini", apiKey: GEMINI_KEY };
  const { calls, value: result } = await withRelay(relaySequence(
    fakeResponse(200, { candidates: [{ content: { parts: [{ text: "OK" }, { text: "!" }] } }] }),
  ), () => testAiConnection(connection, "gemini-2.5-pro"));

  const expectedUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent?key=${GEMINI_KEY}`;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/ai/relay");
  assert.equal(calls[0].method, "POST");
  assert.deepEqual(calls[0].body, {
    url: expectedUrl,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    payload: {
      contents: [{ role: "user", parts: [{ text: "Reply with OK." }] }],
      generationConfig: { maxOutputTokens: 128, temperature: 0 },
    },
  });
  assert.ok(calls[0].body.url.includes(`key=${GEMINI_KEY}`));
  assert.equal(new URL(calls[0].body.url).searchParams.get("key"), GEMINI_KEY);
  assertSuccess(result, "Connection works (gemini-2.5-pro). reply: “OK !”");
});

test("gemini: a 400 from generateContent is reported as a failed test with the provider message", async () => {
  const connection = { provider: "gemini", apiKey: GEMINI_KEY };
  const { calls, value: result } = await withRelay(relaySequence(
    fakeResponse(400, { error: { message: "API key not valid. Please pass a valid API key." } }),
  ), () => testAiConnection(connection, "gemini-2.5-flash"));

  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].body.url,
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_KEY}`,
  );
  assertFailure(result, "Gemini answered 400: API key not valid. Please pass a valid API key.");
});

test("gemini: a missing or plaintext key is refused locally without a relay call", async () => {
  for (const apiKey of ["", "   ", "sk-plaintext", "ohref-v1-", "https://example.test/?key=abc", null, undefined]) {
    const { calls, value: result } = await withRelay(async () => {
      throw new Error("relay must not be called");
    }, () => testAiConnection({ provider: "gemini", apiKey }, "gemini-2.5-pro"));
    assert.equal(calls.length, 0, String(apiKey));
    assertFailure(result, "Save a Gemini API key first, then test the connection.");
  }
});

test("a rejected relay fetch becomes a friendly failure for every provider family", async () => {
  const connections = [
    { provider: "openai-compatible", endpoint: "http://localhost:11434", apiKey: "" },
    {
      provider: "openai-compatible",
      endpoint: "https://gateway.example.test/v1",
      apiKey: COMPAT_KEY,
      suggestedModel: "m",
    },
    { provider: "openai", apiKey: OPENAI_KEY, suggestedModel: "gpt-5-mini" },
    {
      provider: "anthropic-compatible",
      endpoint: "https://proxy.example.test/v1",
      apiKey: ANTHROPIC_COMPAT_KEY,
    },
    { provider: "anthropic", apiKey: ANTHROPIC_KEY },
    { provider: "gemini", apiKey: GEMINI_KEY },
  ];
  for (const connection of connections) {
    const { calls, value: result } = await withRelay(async () => {
      throw new TypeError("Failed to fetch");
    }, () => testAiConnection(connection));
    assert.ok(calls.length >= 1, connection.provider);
    assertFailure(result, RELAY_NOT_REACHED);
  }
});

test("when fetch is unavailable the connection test reports that the local relay is not available", async () => {
  await withoutFetch(async () => {
    const connections = [
      { provider: "openai-compatible", endpoint: "http://localhost:11434", apiKey: "" },
      {
        provider: "anthropic-compatible",
        endpoint: "https://proxy.example.test/v1",
        apiKey: ANTHROPIC_COMPAT_KEY,
      },
      { provider: "gemini", apiKey: GEMINI_KEY },
    ];
    for (const connection of connections) {
      const result = await testAiConnection(connection);
      assertFailure(result, RELAY_UNAVAILABLE);
    }
  });
});

test("agent: the connection test explains an Agent connection is tested by answering a request", async () => {
  for (const provider of ["agent", "  agent  "]) {
    const { calls, value: result } = await withRelay(async () => {
      throw new Error("relay must not be called");
    }, () => testAiConnection({ provider, apiKey: "", endpoint: "https://example.test" }));
    assert.equal(calls.length, 0);
    assertFailure(result, "Agent connections are tested by answering a request, not with this button.");
  }
});

test("unknown or missing providers report that there is no connection test yet", async () => {
  const connections = [{ provider: "koboldcpp" }, { provider: "" }, { provider: "   " }, {}, null, undefined];
  for (const connection of connections) {
    const { calls, value: result } = await withRelay(async () => {
      throw new Error("relay must not be called");
    }, () => testAiConnection(connection));
    assert.equal(calls.length, 0);
    assertFailure(result, "This provider has no connection test yet.");
  }
});
