// Run: node --test src/Game/AI/secretStore.test.js
//
// Browser side of the local secret broker: keys are written once, never read
// back, and only an opaque ohref reference plus a persisted flag are returned.
// The server is faked through a temporary globalThis.fetch; every test restores
// the real fetch in finally.
import test from "node:test";
import assert from "node:assert/strict";

import {
  saveConnectionSecret,
  deleteConnectionSecret,
  listConnectionSecrets,
  isSecretRef,
  secretRefFor,
  secretRefId,
} from "./secretStore.js";

const NOT_REACHABLE = "Secure key storage is not reachable. Start the local server and try again.";
const NO_FETCH = "Secure key storage needs the local Open Megalomania server.";
const REFUSED = "The local key store refused the request.";

const jsonResponse = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

const brokenJsonResponse = (status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => {
    throw new SyntaxError("not JSON");
  },
});

const withFetch = async (fakeFetch, run) => {
  const hadOwnFetch = Object.prototype.hasOwnProperty.call(globalThis, "fetch");
  const previousFetch = globalThis.fetch;
  if (fakeFetch === undefined) delete globalThis.fetch;
  else globalThis.fetch = fakeFetch;
  try {
    return await run();
  } finally {
    if (hadOwnFetch) globalThis.fetch = previousFetch;
    else delete globalThis.fetch;
  }
};

test("secretStore re-exports the opaque reference helpers from server/aiEndpoint.js", () => {
  assert.equal(secretRefFor("conn-1"), "ohref-v1-conn-1");
  assert.equal(secretRefFor("  conn-1  "), "ohref-v1-conn-1");
  assert.equal(secretRefId("ohref-v1-conn-1"), "conn-1");
  assert.equal(secretRefId("not-a-ref"), "");
  assert.equal(isSecretRef("ohref-v1-conn-1"), true);
  assert.equal(isSecretRef("sk-live-key"), false);
  assert.equal(isSecretRef(""), false);
});

test("saveConnectionSecret sends PUT to the secret route and returns only ref and persisted", async () => {
  const calls = [];
  const result = await withFetch(async (url, init) => {
    calls.push({ url, init });
    // Extra server fields (including anything that looks like key material or
    // the reference) must not leak into what the browser keeps.
    return jsonResponse({
      configured: true,
      persisted: true,
      ref: "ohref-v1-server-supplied",
      apiKey: "sk-should-never-come-back",
    });
  }, () => saveConnectionSecret("conn-1", "  sk-test-secret  ", {
    provider: "openai-compatible",
    endpoint: "http://localhost:11434/v1",
  }));

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/ai/secrets/conn-1");
  assert.equal(calls[0].init.method, "PUT");
  assert.equal(calls[0].init.cache, "no-store");
  assert.deepEqual(calls[0].init.headers, { "Content-Type": "application/json" });
  assert.equal(calls[0].init.body, JSON.stringify({
    apiKey: "sk-test-secret",
    provider: "openai-compatible",
    endpoint: "http://localhost:11434/v1",
  }));

  assert.deepEqual(result, { ref: "ohref-v1-conn-1", persisted: true });
  assert.deepEqual(Object.keys(result).sort(), ["persisted", "ref"]);
  assert.equal(result.ref, secretRefFor("conn-1"));
  assert.equal(isSecretRef(result.ref), true);
  assert.ok(!JSON.stringify(result).includes("sk-test-secret"));
  assert.ok(!JSON.stringify(result).includes("sk-should-never-come-back"));
  assert.ok(!JSON.stringify(result).includes("server-supplied"));
});

test("saveConnectionSecret trims the id and defaults endpoint to an empty string", async () => {
  const calls = [];
  const result = await withFetch(async (url, init) => {
    calls.push({ url, init });
    return jsonResponse({ persisted: true });
  }, () => saveConnectionSecret("  conn-2  ", "sk-2", { provider: "gemini" }));

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/ai/secrets/conn-2");
  assert.equal(calls[0].init.body, JSON.stringify({ apiKey: "sk-2", provider: "gemini", endpoint: "" }));
  assert.deepEqual(result, { ref: "ohref-v1-conn-2", persisted: true });
});

test("saveConnectionSecret and deleteConnectionSecret encode the connection id", async () => {
  const id = "conn /?#&é_1";
  const encoded = encodeURIComponent(id);
  assert.notEqual(encoded, id);

  const calls = [];
  await withFetch(async (url, init) => {
    calls.push({ url, init });
    return jsonResponse(init.method === "PUT" ? { persisted: true } : { removed: true });
  }, async () => {
    const saved = await saveConnectionSecret(id, "sk-1", { provider: "openai", endpoint: "" });
    assert.equal(saved.ref, secretRefFor(id));
    assert.equal(await deleteConnectionSecret(id), true);
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, `/api/ai/secrets/${encoded}`);
  assert.equal(calls[1].url, `/api/ai/secrets/${encoded}`);
  assert.ok(!calls[0].url.includes(" "));
  assert.ok(!calls[0].url.includes("?"));
  assert.ok(!calls[0].url.includes("#"));
});

test("saveConnectionSecret reports persisted:false and defaults to true when the server omits it", async () => {
  const responses = [
    jsonResponse({ configured: true, persisted: false }),
    jsonResponse({ configured: true }),
    brokenJsonResponse(200),
  ];
  let index = 0;
  const results = [];
  await withFetch(async () => responses[index++], async () => {
    results.push(await saveConnectionSecret("a", "sk-a", { provider: "openai-compatible", endpoint: "http://localhost:1" }));
    results.push(await saveConnectionSecret("b", "sk-b", { provider: "openai-compatible", endpoint: "http://localhost:1" }));
    results.push(await saveConnectionSecret("c", "sk-c", { provider: "openai-compatible", endpoint: "http://localhost:1" }));
  });
  assert.deepEqual(results, [
    { ref: "ohref-v1-a", persisted: false },
    { ref: "ohref-v1-b", persisted: true },
    { ref: "ohref-v1-c", persisted: true },
  ]);
});

test("saveConnectionSecret surfaces the server's error message on a refused request", async () => {
  const serverError = "That connection id is not valid for a stored key.";
  await withFetch(
    async () => jsonResponse({ error: serverError, message: "generic message" }, 400),
    async () => {
      await assert.rejects(
        saveConnectionSecret("conn-1", "sk-1", { provider: "openai", endpoint: "" }),
        (error) => error instanceof Error && error.message === serverError,
      );
    },
  );
  // `message` is used when the server sends no `error` field.
  await withFetch(
    async () => jsonResponse({ message: "The saved key could not be stored." }, 400),
    async () => {
      await assert.rejects(
        saveConnectionSecret("conn-1", "sk-1", { provider: "openai", endpoint: "" }),
        { message: "The saved key could not be stored." },
      );
    },
  );
  // Missing fields and non-JSON error bodies fall back to a readable message.
  for (const response of [jsonResponse({}, 500), jsonResponse({ error: "" }, 503), brokenJsonResponse(403)]) {
    await withFetch(async () => response, async () => {
      await assert.rejects(
        saveConnectionSecret("conn-1", "sk-1", { provider: "openai", endpoint: "" }),
        { message: REFUSED },
      );
    });
  }
});

test("secretStore turns a network failure into a friendly message for every operation", async () => {
  const failure = async () => {
    throw new TypeError("Failed to fetch");
  };
  await withFetch(failure, async () => {
    await assert.rejects(
      saveConnectionSecret("conn-1", "sk-1", { provider: "openai", endpoint: "" }),
      { message: NOT_REACHABLE },
    );
    await assert.rejects(deleteConnectionSecret("conn-1"), { message: NOT_REACHABLE });
    await assert.rejects(listConnectionSecrets(), { message: NOT_REACHABLE });
  });
});

test("secretStore says the local server is needed when fetch is unavailable", async () => {
  await withFetch(undefined, async () => {
    await assert.rejects(
      saveConnectionSecret("conn-1", "sk-1", { provider: "openai", endpoint: "" }),
      { message: NO_FETCH },
    );
    await assert.rejects(deleteConnectionSecret("conn-1"), { message: NO_FETCH });
    await assert.rejects(listConnectionSecrets(), { message: NO_FETCH });
  });
});

test("saveConnectionSecret rejects empty ids and keys without calling fetch", async () => {
  let calls = 0;
  await withFetch(async () => {
    calls += 1;
    return jsonResponse({});
  }, async () => {
    for (const id of ["", "   ", null, undefined]) {
      await assert.rejects(
        saveConnectionSecret(id, "sk-1", { provider: "openai", endpoint: "" }),
        { message: "Save the connection before adding its key." },
        `id ${String(id)}`,
      );
    }
    for (const key of ["", "   ", null, undefined]) {
      await assert.rejects(
        saveConnectionSecret("conn-1", key, { provider: "openai", endpoint: "" }),
        { message: "Paste an API key first." },
        `key ${String(key)}`,
      );
    }
    // An empty id is reported before an empty key.
    await assert.rejects(
      saveConnectionSecret("", "", { provider: "openai", endpoint: "" }),
      { message: "Save the connection before adding its key." },
    );
  });
  assert.equal(calls, 0);
});

test("deleteConnectionSecret sends DELETE and returns whether a key was removed", async () => {
  const calls = [];
  const responses = [jsonResponse({ configured: false, removed: true }), jsonResponse({ removed: false }), jsonResponse({})];
  await withFetch(async (url, init) => {
    calls.push({ url, init });
    return responses[calls.length - 1];
  }, async () => {
    assert.equal(await deleteConnectionSecret("conn-1"), true);
    assert.equal(await deleteConnectionSecret("  conn-2  "), false);
    assert.equal(await deleteConnectionSecret("conn-3"), true);
  });

  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map((call) => call.url), [
    "/api/ai/secrets/conn-1",
    "/api/ai/secrets/conn-2",
    "/api/ai/secrets/conn-3",
  ]);
  for (const call of calls) {
    assert.equal(call.init.method, "DELETE");
    assert.equal(call.init.cache, "no-store");
    assert.equal(call.init.body, undefined);
    assert.equal(call.init.headers, undefined);
  }
});

test("deleteConnectionSecret returns false for an empty id without calling fetch", async () => {
  let calls = 0;
  await withFetch(async () => {
    calls += 1;
    return jsonResponse({ removed: true });
  }, async () => {
    for (const id of ["", "   ", null, undefined]) {
      assert.equal(await deleteConnectionSecret(id), false, String(id));
    }
  });
  assert.equal(calls, 0);
});

test("deleteConnectionSecret surfaces the server's error message", async () => {
  const serverError = "Stored AI keys can only be added, tested, or removed from the computer running the server.";
  await withFetch(async () => jsonResponse({ error: serverError }, 403), async () => {
    await assert.rejects(deleteConnectionSecret("conn-1"), { message: serverError });
  });
});

test("listConnectionSecrets returns the metadata rows from GET /api/ai/secrets", async () => {
  const metadata = [
    { id: "conn-a", persisted: true, updatedAt: "2026-12-29T00:00:00.000Z" },
    { id: "conn-b", persisted: false },
  ];
  const calls = [];
  let result;
  await withFetch(async (url, init) => {
    calls.push({ url, init });
    // Only the `secrets` metadata array is returned, never other envelope fields.
    return jsonResponse({ secrets: metadata, apiKey: "ignored", ref: "ignored" });
  }, async () => {
    result = await listConnectionSecrets();
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/ai/secrets");
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].init.cache, "no-store");
  assert.equal(calls[0].init.body, undefined);
  assert.equal(calls[0].init.headers, undefined);
  assert.deepEqual(result, metadata);
  assert.deepEqual(result.map((row) => Object.keys(row).sort()), [
    ["id", "persisted", "updatedAt"],
    ["id", "persisted"],
  ]);
  assert.ok(!JSON.stringify(result).includes("apiKey"));
  assert.ok(!result.some((row) => "apiKey" in row || "secret" in row || "ref" in row));
});

test("listConnectionSecrets returns [] when the server sends no secrets array or non-JSON", async () => {
  const responses = [
    jsonResponse({}),
    jsonResponse({ secrets: null }),
    jsonResponse({ secrets: "not-an-array" }),
    jsonResponse({ secrets: { id: "conn-a" } }),
    brokenJsonResponse(200),
  ];
  let index = 0;
  await withFetch(async () => responses[index++], async () => {
    for (let attempt = 0; attempt < responses.length; attempt += 1) {
      assert.deepEqual(await listConnectionSecrets(), []);
    }
  });
});

test("listConnectionSecrets surfaces the server's error message", async () => {
  await withFetch(async () => jsonResponse({ error: "Stored AI keys cannot be listed from this device." }, 403), async () => {
    await assert.rejects(listConnectionSecrets(), { message: "Stored AI keys cannot be listed from this device." });
  });
});
