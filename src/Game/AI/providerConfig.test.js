// Run: node --test src/Game/AI/providerConfig.test.js
//
// Connections, the Fallback list, per-task picks and recent models
// (providerConfig.js; docs/world-state.md "AI access"; ADR 0002). The module
// reads browser localStorage, so a Map-backed stand-in is installed before it is
// imported.
import test from "node:test";
import assert from "node:assert/strict";

const store = new Map();
globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => { store.set(key, String(value)); },
  removeItem: (key) => { store.delete(key); },
  clear: () => { store.clear(); },
  key: (index) => [...store.keys()][index] ?? null,
  get length() { return store.size; },
};

const config = await import("./providerConfig.js");
const { clearDebugLog, getDebugLogEntries } = await import("../../runtime/debugLog.js");
const { secretRefFor } = await import("../../../server/aiEndpoint.js");

// The local secret broker as the browser sees it. It remembers which
// connections have a key but never hands one back; the tests only ever see
// opaque ohref references and the broker's own call log.
const broker = { secrets: new Set(), fail: "", calls: [] };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const path = String(url);
  const method = String(init.method || "GET").toUpperCase();
  broker.calls.push({ path, method, body: init.body ? JSON.parse(init.body) : null });
  if (!path.startsWith("/api/ai/secrets")) throw new Error(`unexpected fetch in providerConfig test: ${method} ${path}`);
  if (broker.fail) {
    return new Response(JSON.stringify({ error: broker.fail }), { status: 500, headers: { "content-type": "application/json" } });
  }
  const id = decodeURIComponent(path.slice("/api/ai/secrets/".length));
  if (method === "PUT") {
    broker.secrets.add(id);
    return new Response(JSON.stringify({ configured: true, persisted: true }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (method === "DELETE") {
    return new Response(JSON.stringify({ configured: false, removed: broker.secrets.delete(id) }), { status: 200, headers: { "content-type": "application/json" } });
  }
  return new Response(JSON.stringify({ secrets: [...broker.secrets].sort().map((secretId) => ({ id: secretId, persisted: true })) }), { status: 200, headers: { "content-type": "application/json" } });
};
test.after(() => { globalThis.fetch = realFetch; });

// Every test starts AFTER the one-time switch to the default Gemini list has
// run (resetToGeminiDefaultChain), the way an installed game has once it has
// been opened once on this update; the tests of the switch itself clear the
// marker to see it fire.
test.beforeEach(() => {
  store.clear();
  store.set("ai_gemini_default_chain_v3", "1");
  broker.secrets.clear();
  broker.fail = "";
  broker.calls.length = 0;
});

// A one-entry list to start from, for the tests about how the list is worked:
// a model the player chose is theirs alone. (With none — or with the old
// default, gemini-3.5-flash-lite — Gemini starts on its default list, tested
// below.)
const startWithOneEntry = () => store.set("gemini_model", "gemini-3.5-flash");

// What a row of the list resolves to, minus the ids, which are generated.
const resolved = () => config.getResolvedFallbackList().map(({ id, connectionId, ...rest }) => {
  assert.ok(id && connectionId);
  return rest;
});

// open-historia-harness writes exactly these into a fresh storage every run,
// then imports the engine without any UI. Nothing but the first read of the
// list can migrate them.
test("the harness's old-style settings become one Connection and one entry on first read", () => {
  store.set("api_provider", "gemini");
  store.set("gemini_api_key", "AIzaHARNESSKEY1234567890");
  store.set("gemini_model", "gemini-3.5-flash");

  assert.deepEqual(resolved(), [{
    provider: "gemini",
    connectionName: "Gemini",
    apiKey: "",
    endpoint: "",
    model: "gemini-3.5-flash",
    customParams: "",
    structuredMode: "auto",
    toolStrict: false,
    label: "gemini-3.5-flash (Gemini)",
  }]);
  assert.equal(config.isFallbackListConfigured(), false, "the old browser-stored key is dropped, never carried into a connection");
});

test("a player with several providers, profiles and per-task models keeps all of them", () => {
  store.set("api_provider", "openai-compatible");
  store.set("openai_compatible_endpoint", "http://localhost:1234/v1");
  store.set("openai_compatible_model", "qwen3");
  store.set("openai_compatible_custom_params", '{"max_tokens":4096}');
  store.set("openai_compatible_structured_mode", "json_object");
  store.set("openai_compatible_tool_strict", "1");
  // A key for a provider they are not using right now.
  store.set("gemini_api_key", "AIzaSPAREKEY1234567890");
  store.set("gemini_model", "gemini-3.5-pro");
  // One stock profile nobody touched, and one of their own.
  store.set("ai_provider_presets", JSON.stringify([
    { id: "default_groq", provider: "openai-compatible", name: "Groq", settings: { endpoint: "https://api.groq.com/openai/v1", apiKey: "", model: "llama-3.3-70b-versatile", customParams: "" } },
    { id: "preset_1", provider: "openai-compatible", name: "OpenRouter", settings: { endpoint: "https://openrouter.ai/api/v1", apiKey: "sk-or-v1-OWNKEY", model: "deepseek/deepseek-v4", customParams: "" } },
  ]));
  // Per-task models: two tasks on one bigger model, one on the default, and
  // one belonging to a provider that is not active (never in effect, so not
  // migrated). Note the provider is spelled with its hyphen in these keys.
  store.set("openai-compatible_model_jumpForward", "qwen3-big");
  store.set("openai-compatible_model_actions", "qwen3-big");
  store.set("openai-compatible_model_descriptionToAction", "qwen3");
  store.set("gemini_model_advisor", "gemini-3.5-flash");

  const connections = config.getConnections().map(({ id, ...rest }) => rest);
  assert.deepEqual(connections, [
    { provider: "gemini", name: "Gemini", apiKey: "", endpoint: "", customParams: "", toolStrict: false, suggestedModel: "" },
    { provider: "openai-compatible", name: "OpenAI Compatible", apiKey: "", endpoint: "http://localhost:1234/v1", customParams: '{"max_tokens":4096}', toolStrict: true, suggestedModel: "" },
    { provider: "openai-compatible", name: "OpenRouter", apiKey: "", endpoint: "https://openrouter.ai/api/v1", customParams: "", toolStrict: false, suggestedModel: "deepseek/deepseek-v4" },
  ]);

  const list = config.getResolvedFallbackList();
  assert.deepEqual(list.map(({ label, structuredMode }) => [label, structuredMode]), [
    ["qwen3 (OpenAI Compatible)", "json_object"],
    ["qwen3-big (OpenAI Compatible)", "auto"],
  ]);
  assert.equal(config.getTaskPick("jumpForward"), list[1].id);
  assert.equal(config.getTaskPick("actions"), list[1].id);
  assert.equal(config.getTaskPick("descriptionToAction"), list[0].id);
  assert.equal(config.getTaskPick("advisor"), "");

  // Once only: the old settings are never read again.
  store.set("openai_compatible_model", "something-else");
  assert.deepEqual(config.getResolvedFallbackList().map(({ id }) => id), list.map(({ id }) => id));
  assert.equal(config.getResolvedFallbackList()[0].model, "qwen3");
  assert.equal(store.get("gemini_api_key"), "AIzaSPAREKEY1234567890", "left in storage, untouched");
});

test("a fresh install starts with a blank OpenAI Compatible connection and asks for an endpoint", () => {
  const list = resolved();
  assert.deepEqual(list.map(({ provider, endpoint, model }) => [provider, endpoint, model]), [
    ["openai-compatible", "", ""],
  ], "the open protocol is the default; no endpoint is assumed, so the first-run setup still asks for one");
  assert.deepEqual(list[0], {
    provider: "openai-compatible",
    connectionName: "OpenAI Compatible",
    apiKey: "",
    endpoint: "",
    model: "",
    customParams: "",
    structuredMode: "auto",
    toolStrict: false,
    label: "default model (OpenAI Compatible)",
  });
  assert.equal(config.getConnections().length, 1);
  assert.equal(config.isFallbackListConfigured(), false, "so the start-of-game prompt asks for a server endpoint");
  assert.equal(config.DEFAULT_PROVIDER, "openai-compatible");
});

test("an untouched Gemini install still starts on the default Gemini list", () => {
  store.set("api_provider", "gemini");
  const list = resolved();
  assert.deepEqual(list.map(({ model }) => model), [...config.GEMINI_DEFAULT_CHAIN]);
  assert.equal(list[0].provider, "gemini");
  assert.equal(config.isFallbackListConfigured(), false, "a key-less Gemini connection is still not configured");
});

// OpenAI serves dozens of models and used to be asked which one to use. The
// game names one instead: it is what a blank OpenAI model means, and what a
// player who was on OpenAI carries over.
test("OpenAI has a default model of its own", () => {
  assert.equal(config.OPENAI_DEFAULT_MODEL, "gpt-6-luna");
  store.set("api_provider", "openai");
  store.set("openai_api_key", "sk-oldsettings");
  assert.deepEqual(resolved().map(({ provider, model }) => [provider, model]), [["openai", "gpt-6-luna"]]);
});

// A list as a first launch set it up before the default list existed: one
// Gemini entry on the old default model, or on a blank one, which meant it.
const storeFormerDefault = (model) => {
  store.set("ai_connections", JSON.stringify([{ id: "conn_g", provider: "gemini", name: "Gemini", apiKey: "AIzaOLDDEFAULT" }]));
  store.set("ai_fallback_list", JSON.stringify([{ id: "entry_old", connectionId: "conn_g", model, structuredMode: "auto" }]));
  store.set("ai_task_picks", JSON.stringify({ actions: "entry_old" }));
};

test("an untouched default list becomes the default Gemini list once, keeping its entry, pick and mark", () => {
  storeFormerDefault("gemini-3.5-flash-lite");
  store.set("ai_fallback_states", JSON.stringify({ entry_old: { spentUntil: 9e15 } }));
  const list = config.getFallbackList();
  assert.deepEqual(list.map(({ model }) => model), [...config.GEMINI_DEFAULT_CHAIN]);
  const kept = list.find(({ model }) => model === "gemini-3.5-flash-lite");
  assert.equal(kept.id, "entry_old", "the old entry keeps its place in the list and its id");
  assert.equal(config.getTaskPick("actions"), "entry_old", "so a task's pick still points at it");
  assert.equal(config.fallbackStateStore.get("entry_old").spentUntil, 9e15, "and its mark stays with it");
  assert.ok(list.every(({ connectionId }) => connectionId === "conn_g"));

  // Once only: a list the player cuts back to one entry stays as they left it.
  config.clearFallbackList();
  config.addEntry({ connectionId: "conn_g", model: "gemini-3.5-flash-lite" });
  assert.equal(config.getFallbackList().length, 1);
});

test("an untouched default with a blank model becomes the list too, its model written out", () => {
  storeFormerDefault("");
  const list = config.getFallbackList();
  assert.deepEqual(list.map(({ model }) => model), [...config.GEMINI_DEFAULT_CHAIN]);
  assert.equal(list.find(({ id }) => id === "entry_old").model, "gemini-3.5-flash-lite", "blank meant the old default, and still means it for this entry");
});

// This update switches every Gemini player's list to the Flash-Lite default —
// the owner's call, the Flash models being the ones most often busy. Once; the
// old list and picks are kept, and other providers keep their places.
const storeList = ({ connections, list, picks = {} }) => {
  store.delete("ai_gemini_default_chain_v3");
  store.set("ai_connections", JSON.stringify(connections));
  store.set("ai_fallback_list", JSON.stringify(list));
  store.set("ai_task_picks", JSON.stringify(picks));
};

test("with this update every Gemini model in the list becomes the default list once, keeping what it can", () => {
  storeList({
    connections: [{ id: "conn_g", provider: "gemini", name: "Gemini", apiKey: "ohref-v1-conn_g" }],
    list: [
      { id: "e38", connectionId: "conn_g", model: "gemini-3.8-flash" },
      { id: "e36", connectionId: "conn_g", model: "gemini-3.6-flash" },
      { id: "e35l", connectionId: "conn_g", model: "gemini-3.5-flash-lite" },
      { id: "e31l", connectionId: "conn_g", model: "gemini-3.1-flash-lite" },
    ],
    picks: { actions: "e36" },
  });
  store.set("ai_fallback_states", JSON.stringify({ e35l: { spentUntil: 9e15 } }));
  const list = config.getFallbackList();
  assert.deepEqual(list.map(({ model }) => model), ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"], "no Flash model is left");
  assert.deepEqual(list.map(({ id }) => id), ["e35l", "e31l"], "an entry already on a default model keeps its id");
  assert.equal(config.fallbackStateStore.get("e35l").spentUntil, 9e15, "and its mark stays with it");
  assert.equal(config.getTaskPick("actions"), "", "a pick on a Gemini entry is cleared: the task starts at the top");
  assert.deepEqual(JSON.parse(store.get("ai_fallback_list_before_gemini_lite_reset")).map(({ id }) => id), ["e38", "e36", "e35l", "e31l"], "the old list is kept");
  assert.deepEqual(JSON.parse(store.get("ai_task_picks_before_gemini_lite_reset")), { actions: "e36" }, "and so are the old picks");

  // Once only: a Flash model the player puts back afterwards stays.
  config.addEntry({ connectionId: "conn_g", model: "gemini-3.8-flash" });
  assert.equal(config.getFallbackList().length, 3);
});

test("the six-model Flash list the last update put in becomes the default pair on the same Connection", () => {
  // What the _v2 reset left: the whole old default on one Gemini Connection.
  const flash = ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
  storeList({
    connections: [{ id: "conn_g", provider: "gemini", name: "Gemini", apiKey: "ohref-v1-conn_g" }],
    list: flash.map((model, index) => ({ id: `e${index}`, connectionId: "conn_g", model })),
  });
  const list = config.getResolvedFallbackList();
  assert.deepEqual(list.map(({ label }) => label), ["gemini-3.5-flash-lite (Gemini)", "gemini-3.1-flash-lite (Gemini)"]);
  assert.deepEqual(list.map(({ id }) => id), ["e4", "e5"]);
  assert.ok(list.every(({ apiKey }) => apiKey === "ohref-v1-conn_g"), "on the key the player already had");
});

test("a player whose calls go to another provider first keeps it first; only their Gemini entries change", () => {
  // The start-of-game prompt for OpenAI puts its entry above the key-less Gemini
  // Connection a first launch made, and leaves that Connection's list below it.
  storeList({
    connections: [
      { id: "conn_blank", provider: "gemini", name: "Gemini", apiKey: "" },
      { id: "conn_o", provider: "openai", name: "OpenAI", apiKey: "sk-PLAYER" },
      { id: "conn_local", provider: "openai-compatible", name: "Local", endpoint: "http://localhost:1234/v1" },
    ],
    list: [
      { id: "o1", connectionId: "conn_o", model: "gpt-6-luna" },
      { id: "g1", connectionId: "conn_blank", model: "gemini-3.8-flash" },
      { id: "g2", connectionId: "conn_blank", model: "gemini-3.7-flash" },
      { id: "local1", connectionId: "conn_local", model: "qwen3" },
      { id: "g3", connectionId: "conn_blank", model: "gemini-3.1-flash-lite" },
    ],
    picks: { advisor: "o1", actions: "g2" },
  });
  const list = config.getResolvedFallbackList();
  assert.deepEqual(list.map(({ provider, model }) => `${provider}:${model}`), [
    "openai:gpt-6-luna",
    "gemini:gemini-3.5-flash-lite",
    "gemini:gemini-3.1-flash-lite",
    "openai-compatible:qwen3",
  ], "OpenAI still answers first, the default pair takes the Gemini entries' place, the local model stays");
  assert.equal(list[0].id, "o1");
  assert.equal(list[2].id, "g3", "the key-less Connection's Flash-Lite entry keeps its id");
  assert.equal(list[3].id, "local1");
  assert.equal(config.getTaskPick("advisor"), "o1", "a pick on another provider's entry stays");
  assert.equal(config.getTaskPick("actions"), "", "a pick on a Gemini entry goes");
});

test("two keyed Gemini Connections both keep answering, model first; a key-less one gives way to them", () => {
  storeList({
    connections: [
      { id: "conn_blank", provider: "gemini", name: "Gemini", apiKey: "" },
      { id: "conn_free", provider: "gemini", name: "Free Google", apiKey: "ohref-v1-conn_free" },
      { id: "conn_paid", provider: "gemini", name: "Paid Google", apiKey: "ohref-v1-conn_paid" },
      { id: "conn_or", provider: "openai-compatible", name: "OpenRouter", apiKey: "ohref-v1-conn_or", endpoint: "https://openrouter.ai/api/v1" },
    ],
    list: [
      { id: "b1", connectionId: "conn_blank", model: "gemini-3.8-flash" },
      { id: "f1", connectionId: "conn_free", model: "gemini-3.8-flash" },
      { id: "p1", connectionId: "conn_paid", model: "gemini-3.8-flash" },
      { id: "f2", connectionId: "conn_free", model: "gemini-3.7-flash" },
      { id: "p2", connectionId: "conn_paid", model: "gemini-3.5-flash-lite" },
      { id: "x1", connectionId: "conn_or", model: "deepseek/deepseek-v4" },
    ],
  });
  const list = config.getResolvedFallbackList();
  assert.deepEqual(list.map(({ label }) => label), [
    "gemini-3.5-flash-lite (Free Google)",
    "gemini-3.5-flash-lite (Paid Google)",
    "gemini-3.1-flash-lite (Free Google)",
    "gemini-3.1-flash-lite (Paid Google)",
    "deepseek/deepseek-v4 (OpenRouter)",
  ]);
  assert.equal(list[1].id, "p2", "the paid key's Flash-Lite entry keeps its id");
  assert.equal(list[4].id, "x1");
});

test("the switch leaves a list with no Gemini entry alone, a list already on the default untouched, and gives an empty one the default", () => {
  storeList({
    connections: [
      { id: "conn_blank", provider: "gemini", name: "Gemini", apiKey: "" },
      { id: "conn_o", provider: "openai-compatible", name: "Local", endpoint: "http://localhost:1234/v1" },
    ],
    list: [{ id: "entry_local", connectionId: "conn_o", model: "" }],
  });
  assert.deepEqual(config.getFallbackList().map(({ id }) => id), ["entry_local"], "another provider, and a Gemini Connection it never uses");
  assert.equal(store.get("ai_fallback_list_before_gemini_lite_reset"), undefined, "nothing was backed up because nothing was changed");

  store.clear();
  storeList({
    connections: [{ id: "conn_g", provider: "gemini", name: "Gemini", apiKey: "AIzaKEY" }],
    list: [{ id: "a", connectionId: "conn_g", model: "gemini-3.5-flash-lite" }, { id: "b", connectionId: "conn_g", model: "gemini-3.1-flash-lite" }],
    picks: { actions: "b" },
  });
  config.getFallbackList();
  assert.equal(config.getTaskPick("actions"), "b", "a list already on the default keeps its picks");
  assert.equal(store.get("ai_fallback_list_before_gemini_lite_reset"), undefined);

  store.clear();
  storeList({ connections: [{ id: "conn_g", provider: "gemini", name: "Gemini", apiKey: "AIzaKEY" }], list: [] });
  assert.deepEqual(config.getFallbackList().map(({ model, connectionId }) => `${model}@${connectionId}`), ["gemini-3.5-flash-lite@conn_g", "gemini-3.1-flash-lite@conn_g"], "an empty list gets the default");
});

test("a list migrated in the same read is this version's own: the harness keeps the model it was given", () => {
  // open-historia-harness writes old-style settings into a fresh storage and
  // never sets the marker. The earlier reset replaced its model with the Flash
  // list on the first read.
  store.clear();
  store.set("api_provider", "gemini");
  store.set("gemini_api_key", "AIzaHARNESSKEY1234567890");
  store.set("gemini_model", "gemini-3.5-flash");
  assert.deepEqual(config.getFallbackList().map(({ model }) => model), ["gemini-3.5-flash"]);
  assert.equal(store.get("ai_gemini_default_chain_v3"), "1", "the switch is marked done, not run");
  assert.equal(store.get("ai_fallback_list_before_gemini_lite_reset"), undefined);

  // And a Gemini first launch with nothing stored starts on the default pair.
  store.clear();
  store.set("api_provider", "gemini");
  assert.deepEqual(config.getFallbackList().map(({ model }) => model), [...config.GEMINI_DEFAULT_CHAIN]);
});

test("Fill goes model first across the ticked Connections, appends, and never duplicates", () => {
  store.set("api_provider", "gemini");
  store.set("gemini_api_key", "AIzaFIRSTKEY1234567890");
  store.set("gemini_model", "gemini-3.7-flash");
  const [first] = config.getConnections();
  // A free key and a paid one on the same provider: ADR 0001's ordinary case.
  const second = config.addConnection({ provider: "gemini", name: "Paid Gemini", apiKey: "AIzaPAIDKEY1234567890" });

  const added = config.fillFallbackList([first.id, second], ["gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"]);
  assert.equal(added, 5, "the first key's 3.7 Flash was already entry #1");
  assert.deepEqual(config.getResolvedFallbackList().map(({ label }) => label), [
    "gemini-3.7-flash (Gemini)",
    "gemini-3.7-flash (Paid Gemini)",
    "gemini-3.6-flash (Gemini)",
    "gemini-3.6-flash (Paid Gemini)",
    "gemini-3.5-flash-lite (Gemini)",
    "gemini-3.5-flash-lite (Paid Gemini)",
  ]);

  assert.equal(config.fillFallbackList([first.id, second], ["gemini-3.7-flash", " gemini-3.6-flash ", ""]), 0, "pressing it twice adds nothing");
  assert.equal(config.getFallbackList().length, 6);
});

test("entry states are kept apart from the settings, and survive a reload", () => {
  const [entry] = config.getFallbackList();
  config.fallbackStateStore.set(entry.id, { spentUntil: 5000 });
  assert.deepEqual(config.fallbackStateStore.get(entry.id), { spentUntil: 5000 });
  assert.deepEqual(JSON.parse(store.get("ai_fallback_states")), { [entry.id]: { spentUntil: 5000 } });
  assert.equal(store.get("ai_fallback_list").includes("spentUntil"), false, "marking never rewrites what the player typed");

  config.resetEntryState(entry.id);
  assert.equal(config.fallbackStateStore.get(entry.id), undefined, "the reset button");
});

test("browser settings never accept a raw key, and changing a Connection's provider or endpoint drops its stored key", () => {
  store.set("ai_connections", JSON.stringify([
    { id: "conn_g", provider: "gemini", name: "Gemini", apiKey: "ohref-v1-conn_g" },
    { id: "conn_local", provider: "openai-compatible", name: "Local", endpoint: "http://192.168.1.5:4000/v1", apiKey: "ohref-v1-conn_local" },
  ]));
  store.set("ai_fallback_list", JSON.stringify([]));
  broker.secrets.add("conn_g");
  broker.secrets.add("conn_local");

  // A raw key passed to any browser-side connection writer is dropped, never
  // written to localStorage. Saving keys goes through the broker only.
  const added = config.addConnection({ provider: "gemini", apiKey: "AIzaSECRETSECRETSECRET1234" });
  assert.equal(config.getConnections().find((candidate) => candidate.id === added).apiKey, "", "addConnection keeps no raw key");
  assert.throws(() => config.updateConnection("conn_g", { apiKey: "AIzaSECRETSECRETSECRET1234" }), /secret broker/i);
  assert.throws(() => config.updateConnection("conn_g", { apiKey: "ohref-v1-conn_other" }), /secret broker/i, "a reference for another connection is refused");

  config.updateConnection("conn_g", { provider: "openai-compatible" });
  assert.equal(config.getConnections().find((candidate) => candidate.id === "conn_g").apiKey, "", "a key never follows a provider switch");
  assert.equal(broker.secrets.has("conn_g"), false, "and the old secret is deleted from the broker");

  // A new provider and endpoint with no replacement key leaves the connection keyless.
  config.updateConnection("conn_local", { endpoint: "http://192.168.1.5:4000/v2" });
  assert.equal(config.getConnections().find((candidate) => candidate.id === "conn_local").apiKey, "", "moving the endpoint drops the reference");
  assert.equal(broker.secrets.has("conn_local"), false);

  // A replacement reference for the same binding replaces the key without deleting it.
  broker.secrets.add("conn_local");
  config.updateConnection("conn_local", { apiKey: "ohref-v1-conn_local" });
  assert.equal(config.getConnections().find((candidate) => candidate.id === "conn_local").apiKey, "ohref-v1-conn_local");
  config.updateConnection("conn_local", { name: "Work" });
  assert.equal(config.getConnections().find((candidate) => candidate.id === "conn_local").apiKey, "ohref-v1-conn_local", "a name edit keeps the reference");
  config.updateConnection("conn_local", { apiKey: "ohref-v1-conn_local" });
  assert.equal(broker.secrets.has("conn_local"), true, "replacing the key with its own new reference keeps it");
  assert.equal(broker.calls.filter((call) => call.method === "DELETE").length, 2, "one delete per binding change, none for the replacement");
});

test("legacy browser-stored keys and presets are purged, never migrated into browser storage", () => {
  store.set("ai_connections", JSON.stringify([
    { id: "conn_plain", provider: "gemini", name: "Gemini", apiKey: "AIzaLEGACYSECRET" },
    { id: "conn_ref", provider: "gemini", name: "Saved", apiKey: "ohref-v1-conn_ref" },
  ]));
  store.set("gemini_api_key", "AIzaOLDLEGACY");
  store.set("openai_api_key", "sk-old-legacy");
  store.set("ai_provider_presets", JSON.stringify([{ id: "preset_1", settings: { apiKey: "sk-preset-secret" } }]));

  const result = config.purgeLegacyBrowserSecrets();
  assert.equal(result.changed, true);
  assert.equal(result.removed, 3);
  const stored = store.get("ai_connections");
  assert.equal(stored.includes("AIzaLEGACYSECRET"), false, "raw connection key is gone");
  assert.equal(stored.includes("ohref-v1-conn_ref"), true, "an opaque reference is not a secret and stays");
  assert.equal(store.has("gemini_api_key"), false);
  assert.equal(store.has("openai_api_key"), false);
  assert.equal(store.has("ai_provider_presets"), false);
  assert.equal([...store.values()].join("\n").includes("AIzaLEGACYSECRET"), false);
});

test("syncConnectionSecrets becomes the reference for a vault key and clears a stale one", async () => {
  store.set("ai_connections", JSON.stringify([
    { id: "conn_has", provider: "gemini", name: "Gemini", apiKey: "" },
    { id: "conn_stale", provider: "openai", name: "OpenAI", apiKey: "ohref-v1-conn_stale" },
  ]));
  store.set("ai_fallback_list", JSON.stringify([]));
  broker.secrets.add("conn_has");
  assert.equal(await config.syncConnectionSecrets(), true);
  const connections = config.getConnections();
  assert.equal(connections.find((connection) => connection.id === "conn_has").apiKey, "ohref-v1-conn_has");
  assert.equal(connections.find((connection) => connection.id === "conn_stale").apiKey, "", "a reference with no broker secret is dropped");
  assert.equal(await config.syncConnectionSecrets(), true, "the second sync is a no-op but still succeeds");
});

test("editing an Unusable entry or its Connection clears the mark, so the fix is tried at once", () => {
  store.set("gemini_api_key", "AIzaBADKEY12345678901234");
  const [entry] = config.getFallbackList();

  config.fallbackStateStore.set(entry.id, { unusable: "key rejected (401)", lastAnsweredAt: 10 });
  config.updateConnection(entry.connectionId, { apiKey: secretRefFor(entry.connectionId) });
  assert.deepEqual(config.fallbackStateStore.get(entry.id), { lastAnsweredAt: 10 });

  config.fallbackStateStore.set(entry.id, { unusable: "model not found (404)", spentUntil: 99 });
  config.updateEntry(entry.id, { model: "gemini-3.6-flash" });
  assert.equal(config.fallbackStateStore.get(entry.id), undefined);
});

// Accepting a structured-output suggestion edits the entry. It must not bring a
// Spent model back, or the next call wastes a request finding out again.
test("an edit that is not a new model or Connection keeps a Spent mark", () => {
  const [entry] = config.getFallbackList();
  config.fallbackStateStore.set(entry.id, { spentUntil: 99_000, unusable: "key rejected (401)" });
  config.updateEntry(entry.id, { structuredMode: "json_object" });
  assert.deepEqual(config.fallbackStateStore.get(entry.id), { spentUntil: 99_000 }, "Unusable goes, Spent stays");

  config.updateEntry(entry.id, { model: "a-different-model" });
  assert.equal(config.fallbackStateStore.get(entry.id), undefined, "a new model has an allowance of its own");
});

test("a new model starts its entry's structured-output mode at auto; other edits leave it", () => {
  const [entry] = config.getFallbackList();
  config.updateEntry(entry.id, { structuredMode: "json_object" });
  config.updateEntry(entry.id, { customParamsOverride: '{"max_tokens":20480}' });
  assert.equal(config.getFallbackList()[0].structuredMode, "json_object");
  config.updateEntry(entry.id, { model: "another-model" });
  assert.equal(config.getFallbackList()[0].structuredMode, "auto");
});

test("an entry's own custom parameters override its Connection's (issue #718)", () => {
  startWithOneEntry();
  const [entry] = config.getFallbackList();
  config.updateConnection(entry.connectionId, { customParams: '{"max_tokens":4096}' });
  const timeSkips = config.addEntry({ connectionId: entry.connectionId, model: entry.model, customParamsOverride: '{"max_tokens":20480}' });
  const [ordinary, big] = config.getResolvedFallbackList();
  assert.equal(ordinary.customParams, '{"max_tokens":4096}');
  assert.equal(big.id, timeSkips);
  assert.equal(big.customParams, '{"max_tokens":20480}');
});

test("removing a Connection says which entries use it, then removes them and their task picks", () => {
  startWithOneEntry();
  const [entry] = config.getFallbackList();
  const other = config.addConnection({ provider: "openai", name: "Paid", apiKey: "sk-PAIDKEY" });
  const paidEntry = config.addEntry({ connectionId: other, model: "gpt-5-mini" });
  config.setTaskPick("jumpForward", paidEntry);

  assert.deepEqual(config.entriesUsingConnection(other).map(({ id }) => id), [paidEntry]);
  config.removeConnection(other);
  assert.deepEqual(config.getFallbackList().map(({ id }) => id), [entry.id]);
  assert.equal(config.getConnections().some(({ id }) => id === other), false);
  assert.equal(config.getTaskPick("jumpForward"), "");
});

// The interactive-event tasks had other keys before (formerTaskKeys.js); a
// player's picks for them, and an old per-provider model for one, carry over.
test("a renamed task keeps the pick and the old model made under its former key", () => {
  store.set("api_provider", "gemini");
  store.set("gemini_model", "gemini-3.5-flash");
  store.set("gemini_model_catalystExecutor", "gemini-3.5-pro");
  const list = config.getResolvedFallbackList();
  assert.equal(config.getTaskPick("interactiveExecutor"), list[1].id, "the old per-provider model became an entry the task points at");
  assert.equal(list[1].model, "gemini-3.5-pro");

  store.set("ai_task_picks", JSON.stringify({ catalystSummary: list[1].id }));
  assert.equal(config.getTaskPick("interactiveSummary"), list[1].id, "a pick stored before the rename");
  config.setTaskPick("interactiveSummary", "");
  assert.equal(config.getTaskPick("interactiveSummary"), "", "clearing it clears the old key too");
  assert.deepEqual(JSON.parse(store.get("ai_task_picks")), {});
});

test("entries can be reordered and removed", () => {
  startWithOneEntry();
  const [a] = config.getFallbackList();
  const b = config.addEntry({ connectionId: a.connectionId, model: "b" });
  const c = config.addEntry({ connectionId: a.connectionId, model: "c" });
  config.moveEntry(c, 0);
  assert.deepEqual(config.getFallbackList().map(({ id }) => id), [c, a.id, b]);
  config.fallbackStateStore.set(b, { spentUntil: 1 });
  config.setTaskPick("actions", b);
  config.removeEntry(b);
  assert.deepEqual(config.getFallbackList().map(({ id }) => id), [c, a.id]);
  assert.equal(config.fallbackStateStore.get(b), undefined);
  assert.equal(config.getTaskPick("actions"), "");
});

// For undoing a Fill that went wrong: every entry goes, with its marks and the
// task picks that pointed at it, and the Connections — the keys — stay.
test("Clear list removes every entry and keeps every Connection", () => {
  startWithOneEntry();
  const [first] = config.getFallbackList();
  const paid = config.addConnection({ provider: "openai", name: "Paid", apiKey: "sk-PAIDKEY" });
  config.fillFallbackList([first.connectionId, paid], ["model-a", "model-b"]);
  const [, second] = config.getFallbackList();
  config.fallbackStateStore.set(second.id, { spentUntil: 5 });
  config.setTaskPick("jumpForward", second.id);

  assert.equal(config.clearFallbackList(), 5);
  assert.deepEqual(config.getFallbackList(), []);
  assert.equal(config.getConnections().length, 2, "the keys stay");
  assert.equal(config.fallbackStateStore.get(second.id), undefined);
  assert.equal(config.getTaskPick("jumpForward"), "");
  assert.equal(config.getFallbackList().length, 0, "an empty list stays empty rather than migrating again");
});

test("the rate-limit setting is one choice for the whole list, defaulting to the next model", () => {
  assert.equal(config.getRateLimitPolicy(), "next");
  config.setRateLimitPolicy("wait");
  assert.equal(config.getRateLimitPolicy(), "wait");
  config.setRateLimitPolicy("anything else");
  assert.equal(config.getRateLimitPolicy(), "next");
});

// Settings changes reach the Diagnostics log once each typed value settles,
// and a key never does.
test("a Connection edit is logged once it settles, and its key only as set or cleared", () => {
  store.set("api_provider", "gemini");
  const [entry] = config.getFallbackList();
  clearDebugLog({ silent: true });
  test.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    assert.throws(() => config.updateConnection(entry.connectionId, { apiKey: "AIzaSECRET" }), /secret broker/i);
    config.updateConnection(entry.connectionId, { apiKey: secretRefFor(entry.connectionId) });
    const local = config.addConnection({ provider: "openai-compatible", name: "Home", endpoint: "http://user:pw@gateway.local:8080/v1?token=abc" });
    config.updateConnection(local, { customParams: "{\"headers\":{\"x-api-key\":\"zzzzzzzz\"}}" });
    config.updateConnection(local, { extraHeaders: '{"X-Title":"zzzzzzzz"}' });
    for (const typed of ["gemini-3", "gemini-3.6-flash"]) config.updateEntry(entry.id, { model: typed });
    test.mock.timers.tick(5000);
  } finally {
    test.mock.timers.reset();
  }
  const messages = getDebugLogEntries().map((logged) => logged.message);
  assert.equal(messages.filter((message) => message === 'AI connection "Gemini": key set.').length, 1, messages.join(" | "));
  assert.ok(messages.includes('AI connection "Home" (OpenAI Compatible) added.'));
  assert.ok(messages.includes('AI connection "Home": custom parameters set (36 characters).'), "never their contents");
  assert.ok(messages.includes('AI connection "Home": custom headers set.'), "never their contents");
  assert.ok(messages.includes("Fallback list: entry 1 is now gemini-3.6-flash (Gemini)."));
  const all = JSON.stringify(getDebugLogEntries());
  for (const secret of ["AIzaSECRET", "pw@", "token=abc", "zzzzzzzz", "ohref-v1-"]) assert.equal(all.includes(secret), false, secret);
  assert.ok(all.includes("gateway.local:8080"), "the endpoint by its host");
});

test("recent models: newest first, no duplicates, capped at ten", () => {
  config.saveRecentModel("openai", "a");
  config.saveRecentModel("openai", "b");
  config.saveRecentModel("openai", "a");
  assert.deepEqual(config.getRecentModels("openai"), ["a", "b"]);
  config.saveRecentModel("openai", "  ");
  assert.deepEqual(config.getRecentModels("openai"), ["a", "b"]);
  for (let index = 0; index < 12; index += 1) config.saveRecentModel("openai", `model-${index}`);
  const recent = config.getRecentModels("openai");
  assert.equal(recent.length, 10);
  assert.equal(recent[0], "model-11");
  assert.deepEqual(config.getRecentModels("gemini"), []);
});

// ---- the start-of-game prompt's one-step setup (applyQuickAiSetup) ----------

test("quick setup completes the migrated key-less connection and its entry answers first", async () => {
  store.set("api_provider", "gemini"); // migrated: one Gemini connection, no key, the default list
  assert.equal(config.getResolvedFallbackList().length, config.GEMINI_DEFAULT_CHAIN.length);
  assert.equal(config.isFallbackListConfigured(), false);

  const { connectionId, entryId } = await config.applyQuickAiSetup({ provider: "gemini", apiKey: " AIzaQUICK123 ", model: " gemini-3.5-flash " });

  assert.equal(config.getConnections().length, 1, "completed, not duplicated");
  assert.equal(config.getConnections()[0].id, connectionId);
  const ref = secretRefFor(connectionId);
  assert.equal(config.getConnections()[0].apiKey, ref, "the connection carries only the broker's reference");
  assert.equal(JSON.stringify([...store.entries()]).includes("AIzaQUICK123"), false, "the raw key is nowhere in browser storage");
  assert.deepEqual(broker.calls.map((call) => [call.method, call.path, call.body.apiKey]), [["PUT", `/api/ai/secrets/${connectionId}`, "AIzaQUICK123"]]);
  const list = config.getResolvedFallbackList();
  assert.equal(list[0].id, entryId);
  assert.ok(list.every(({ apiKey }) => apiKey === ref), "the reference reaches every entry of the Connection");
  assert.deepEqual(list.map(({ model }) => model), [
    "gemini-3.5-flash",
    "gemini-3.1-flash-lite",
  ], "the typed model takes the first entry, and the backup stays behind it");
  assert.equal(config.isFallbackListConfigured(), true);
});

test("quick setup with the backup's model typed does not ask it twice", async () => {
  store.set("api_provider", "gemini");
  await config.applyQuickAiSetup({ provider: "gemini", apiKey: "AIzaTWICE", model: "gemini-3.1-flash-lite" });
  assert.deepEqual(config.getResolvedFallbackList().map(({ model }) => model), ["gemini-3.1-flash-lite"]);
});

test("quick setup with no model keeps the whole default list, the key on all of it", async () => {
  store.set("api_provider", "gemini");
  const { connectionId } = await config.applyQuickAiSetup({ provider: "gemini", apiKey: "AIzaBLANK" });
  const list = config.getResolvedFallbackList();
  assert.deepEqual(list.map(({ model }) => model), [...config.GEMINI_DEFAULT_CHAIN]);
  assert.ok(list.every(({ apiKey }) => apiKey === secretRefFor(connectionId)));
});

test("quick setup that adds a new Gemini connection gives it the default list, at the top", async () => {
  store.set("ai_connections", JSON.stringify([{ id: "conn_old", provider: "gemini", name: "Gemini", apiKey: "ohref-v1-conn_old" }]));
  store.set("ai_fallback_list", JSON.stringify([{ id: "entry_old", connectionId: "conn_old", model: "gemini-3.5-flash", structuredMode: "auto" }]));
  const { connectionId, entryId } = await config.applyQuickAiSetup({ provider: "gemini", apiKey: "AIzaSECONDKEY" });
  const list = config.getResolvedFallbackList();
  assert.equal(config.getConnections().length, 2, "a second Gemini connection");
  assert.equal(list[0].id, entryId);
  const size = config.GEMINI_DEFAULT_CHAIN.length;
  assert.deepEqual(list.slice(0, size).map(({ model, connectionId: id }) => `${model}@${id === connectionId ? "new" : "old"}`), config.GEMINI_DEFAULT_CHAIN.map((model) => `${model}@new`));
  assert.equal(list[size].id, "entry_old", "the old entry follows the new list");
  assert.equal(list[size].apiKey, "ohref-v1-conn_old", "and keeps the old connection's reference");
});

test("quick setup with no model keeps the entry's model", async () => {
  store.set("api_provider", "gemini");
  store.set("gemini_model", "gemini-3.7-flash");
  await config.applyQuickAiSetup({ provider: "gemini", apiKey: "AIzaKEEP" });
  assert.equal(config.getResolvedFallbackList()[0].model, "gemini-3.7-flash");
});

test("quick setup for another provider adds a connection whose entry goes to the top", async () => {
  store.set("api_provider", "gemini"); // a key-less Gemini entry sits at the top
  const { entryId } = await config.applyQuickAiSetup({ provider: "anthropic", apiKey: "sk-ant-quick" });
  const list = config.getResolvedFallbackList();
  assert.equal(list.length, 1 + config.GEMINI_DEFAULT_CHAIN.length);
  assert.equal(list[0].id, entryId);
  assert.equal(list[0].provider, "anthropic");
  assert.equal(list[0].apiKey, secretRefFor(list[0].connectionId));
  assert.equal(JSON.stringify([...store.entries()]).includes("sk-ant-quick"), false, "the raw key never enters browser storage");
  assert.equal(list[1].provider, "gemini");
  assert.equal(config.getConnections().length, 2);
  assert.equal(config.isFallbackListConfigured(), true);
});

test("quick setup needs the provider's requirement, and a self-hosted one needs only its endpoint", async () => {
  await assert.rejects(config.applyQuickAiSetup({ provider: "gemini", apiKey: "   " }), /API key/);
  await assert.rejects(config.applyQuickAiSetup({ provider: "openai-compatible", endpoint: "" }), /endpoint/);
  const { entryId } = await config.applyQuickAiSetup({ provider: "openai-compatible", endpoint: "http://localhost:11434/v1" });
  const [top] = config.getResolvedFallbackList();
  assert.equal(top.id, entryId);
  assert.equal(top.endpoint, "http://localhost:11434/v1");
  assert.equal(config.isFallbackListConfigured(), true);
  assert.equal(broker.calls.length, 0, "no key was pasted, so the broker was not contacted");
});

test("quick setup that fails to store its key leaves no half-made connection or entry", async () => {
  store.set("api_provider", "gemini"); // one key-less Gemini connection and its default list
  broker.fail = "The operating-system credential store could not encrypt or unlock the saved key.";
  await assert.rejects(config.applyQuickAiSetup({ provider: "gemini", apiKey: "AIzaFAIL" }), /credential store/);
  assert.equal(config.getConnections().length, 1, "the existing key-less connection stays");
  assert.equal(config.getConnections()[0].apiKey, "");
  assert.equal(config.getResolvedFallbackList().every(({ apiKey }) => apiKey === ""), true, "no entry claims a key");
  assert.equal(config.isFallbackListConfigured(), false);

  await assert.rejects(config.applyQuickAiSetup({ provider: "anthropic", apiKey: "sk-ant-fail" }), /credential store/);
  assert.equal(config.getConnections().length, 1, "a connection created only for the failed setup is removed");
  assert.equal(config.getResolvedFallbackList().some(({ provider }) => provider === "anthropic"), false, "and so is its entry");
});

test("intelligence assessment is available for per-task model routing", () => {
  assert.ok(config.AI_TASK_ROUTING.some((entry) => entry.key === "intelligenceAssessment"));
});

test("Political World claim repair is available for per-task model routing", () => {
  assert.ok(config.AI_TASK_ROUTING.some((entry) => entry.key === "politicalClaimRepair"));
});

test("Political World generation and verification keep independent/inherited task routing", () => {
  assert.ok(config.AI_TASK_ROUTING.some((entry) => entry.key === "politicalWorldGeneration"));
  assert.ok(config.AI_TASK_ROUTING.some((entry) => entry.key === "politicalWorldVerification"));

  const [top] = config.getResolvedFallbackList();
  const politics = config.addEntry({ connectionId: top.connectionId, model: "politics-model" });
  const verification = config.addEntry({ connectionId: top.connectionId, model: "verification-model" });

  config.setTaskPick("politicalWorldGeneration", politics);
  let plan = config.resolveTaskFallbackEntries("politicalWorldGeneration");
  assert.equal(plan.preferredEntryId, politics);
  assert.equal(plan.implicit, false);

  plan = config.resolveTaskFallbackEntries("politicalWorldVerification");
  assert.equal(plan.preferredEntryId, politics, "verification inherits generation quality when it has no own pick");
  assert.equal(plan.implicit, true);

  config.setTaskPick("politicalWorldVerification", verification);
  plan = config.resolveTaskFallbackEntries("politicalWorldVerification");
  assert.equal(plan.preferredEntryId, verification);
  assert.equal(plan.implicit, false);
});

test("group chats, intelligence, demand checks and translation can have a model of their own", () => {
  // Translation is an AI task only with Translate with my AI on (runtime/aiTranslation.js).
  for (const key of ["chatActions", "intelligenceAssessment", "demandCheck", "translation"]) {
    assert.ok(config.AI_TASK_ROUTING.some((entry) => entry.key === key), key);
  }
  const [top] = config.getResolvedFallbackList();
  const small = config.addEntry({ connectionId: top.connectionId, model: "small-model" });
  for (const key of ["demandCheck", "translation"]) {
    config.setTaskPick(key, small);
    assert.equal(config.resolveTaskFallbackEntries(key).preferredEntryId, small);
    config.setTaskPick(key, "");
    assert.equal(config.resolveTaskFallbackEntries(key).preferredEntryId, "");
  }
});

test("a group chat starts on the Leader chat model until it is given its own", () => {
  const [top] = config.getResolvedFallbackList();
  const leaders = config.addEntry({ connectionId: top.connectionId, model: "leader-model" });
  const councils = config.addEntry({ connectionId: top.connectionId, model: "council-model" });

  assert.equal(config.resolveTaskFallbackEntries("chatActions").preferredEntryId, "", "no picks: the top of the list");

  config.setTaskPick("diplomacy", leaders);
  let plan = config.resolveTaskFallbackEntries("chatActions");
  assert.equal(plan.preferredEntryId, leaders);
  assert.equal(plan.implicit, true);

  config.setTaskPick("chatActions", councils);
  plan = config.resolveTaskFallbackEntries("chatActions");
  assert.equal(plan.preferredEntryId, councils);
  assert.equal(plan.implicit, false);
  assert.equal(config.resolveTaskFallbackEntries("diplomacy").preferredEntryId, leaders, "and the leaders keep theirs");

  config.setTaskPick("chatActions", "");
  config.setTaskPick("diplomacy", "");
});

test("the Advisor Report has its own routing row and starts on the stat-sheet pick until it has one", () => {
  assert.ok(config.AI_TASK_ROUTING.some((entry) => entry.key === "countryBriefing"));

  const [top] = config.getResolvedFallbackList();
  const statSheet = config.addEntry({ connectionId: top.connectionId, model: "stat-sheet-model" });
  const briefing = config.addEntry({ connectionId: top.connectionId, model: "briefing-model" });

  config.setTaskPick("countryStatSheet", statSheet);
  let plan = config.resolveTaskFallbackEntries("countryBriefing");
  assert.equal(plan.preferredEntryId, statSheet, "an old stat-sheet pick still covers the briefing");
  assert.equal(plan.implicit, true);

  config.setTaskPick("countryBriefing", briefing);
  plan = config.resolveTaskFallbackEntries("countryBriefing");
  assert.equal(plan.preferredEntryId, briefing);
  assert.equal(plan.implicit, false);
  assert.equal(config.resolveTaskFallbackEntries("countryStatSheet").preferredEntryId, statSheet, "the stat sheet never inherits back");
});

// --- an Agent Connection (docs/adr/0008-subscription-agents-answer-through-the-game.md) ---

test("an Agent Connection needs no key, endpoint or model, and starts with every kind ticked and not paused", () => {
  const connectionId = config.addConnection({ provider: "agent", name: "My Claude" });
  config.clearFallbackList();
  config.addEntry({ connectionId });
  const [row] = resolved();
  assert.equal(row.provider, "agent");
  assert.equal(row.connectionName, "My Claude");
  assert.deepEqual(row.kinds, ["skip", "advisor", "diplomacy", "gameMaster", "interactive"]);
  assert.equal(row.paused, false);
  assert.equal(config.isFallbackListConfigured(), true, "the start-of-game prompt must not ask for a key");
  assert.equal(config.providerSetupRequirement("agent"), "none");
});

test("an Agent Connection saved before the kinds existed answers every kind", () => {
  store.set("ai_connections", JSON.stringify([{ id: "c1", provider: "agent", name: "Old", tasks: ["jump", "review"] }]));
  store.set("ai_fallback_list", JSON.stringify([{ id: "e1", connectionId: "c1" }]));
  const [row] = resolved();
  assert.deepEqual(row.kinds, ["skip", "advisor", "diplomacy", "gameMaster", "interactive"]);
});

test("unticking a kind and pausing are kept", () => {
  const connectionId = config.addConnection({ provider: "agent" });
  config.updateConnection(connectionId, { kinds: ["skip", "advisor"], paused: true });
  const connection = config.getConnections().find((candidate) => candidate.id === connectionId);
  assert.deepEqual(connection.kinds, ["skip", "advisor"]);
  assert.equal(connection.paused, true);
});

test("an Agent entry serves what the player started, of the kinds it ticks, and nothing while paused", () => {
  const agent = { provider: "agent", kinds: ["skip", "advisor", "diplomacy", "gameMaster", "interactive"], paused: false };
  const serves = (call, entry = agent) => config.entryServesCall(entry, call);
  assert.equal(serves({ spender: "jump" }), true, "a time-skip call is the skip kind");
  assert.equal(serves({ spender: "jumpRetry" }), true);
  assert.equal(serves({ agentKind: "skip", spender: "stats" }), true, "a skip's follow-up");
  assert.equal(serves({ agentKind: "advisor" }), true);
  assert.equal(serves({ agentKind: "diplomacy" }), true);
  assert.equal(serves({ agentKind: "gameMaster" }), true);
  assert.equal(serves({ agentKind: "interactive" }), true);
  assert.equal(serves({}), false, "a call that does not say the player started it never goes to the Agent");
  assert.equal(serves({ agentKind: "advisor", requestKind: "background" }), false, "nobody is at the terminal for background AI");
  assert.equal(serves({ agentKind: "skip", requestKind: "background" }), true, "a skip's own follow-up is the player's skip, though the game asks it");
  assert.equal(serves({ agentKind: "diplomacy" }, { ...agent, kinds: ["skip"] }), false, "an unticked kind goes to the entry below");
  assert.equal(serves({ spender: "jump" }, { ...agent, paused: true }), false, "paused, it serves nothing");
  assert.equal(serves({ spender: "review", skipPassedOn: true }), false, "the rest of a skip the player sent to their key");
  assert.equal(serves({ agentKind: "skip", spender: "stats", skipPassedOn: true }), false);
  assert.equal(serves({ agentKind: "advisor", skipPassedOn: true }), true, "a chat is not the skip");
  assert.equal(config.entryServesCall({ provider: "gemini" }, {}), true, "every other Connection serves every call");
});

test("the Agent Connection kind is offered only where a local server runs", () => {
  assert.equal(config.providerOptionsFor({ localServer: true }).some((option) => option.value === "agent"), true);
  assert.equal(config.providerOptionsFor({ localServer: false }).some((option) => option.value === "agent"), false);
});

test("provider choices put open and self-hosted gateways first, with OpenAI Compatible at the top", () => {
  const local = config.providerOptionsFor({ localServer: true });
  assert.deepEqual(local.map((option) => option.value), [
    "openai-compatible",
    "anthropic-compatible",
    "gemini",
    "openai",
    "anthropic",
    "agent",
  ]);
  assert.deepEqual([...new Set(local.map((option) => option.group))], [
    "Gateways and self-hosted",
    "Native APIs",
    "Your subscription",
  ]);
  const web = config.providerOptionsFor({ localServer: false });
  assert.equal(web[0].value, "openai-compatible", "the open gateway still leads on the website");
  assert.equal(web.some((option) => option.value === "agent"), false);
});
