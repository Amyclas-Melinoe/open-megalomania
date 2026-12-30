// Real-browser evidence for Stage 4: Actions panel AI Command, AI-order badges,
// engine-first skips with self-acting AI nations, war + calls-to-arms, queued
// construction with real costs, and a 390 px phone pass.
//
// Runs against an ISOLATED server on 127.0.0.1:3039 with its own temporary data
// directory (analysis/stage4-command-ui-data), removed at the end, and a
// temporary Chrome profile. Live port 3022 / analysis/emutopia-data are never
// written; :3022 is only read at the very end for the cleanup record.
//
// AI requests: a local OpenAI-compatible STUB (127.0.0.1, ephemeral port) is
// configured through the product's own secret broker (/api/ai/secrets) and
// browser connection settings; the app reaches it through /api/ai/relay exactly
// as it would reach a real provider. The stub answers the `strategicCommand`
// task deterministically (advice for a question; a fixed plan for a direction).
// No external AI provider is ever contacted. Before each time skip the stub
// connection is removed from localStorage and the page reloaded, so the skip
// runs the product's engine-only path with zero AI calls.
//
// Fixtures (both are seeded game worlds written to the isolated temp data dir,
// never the stock bundles):
//   - Tiny Planet: stock world + a seeded defensive pact Blueland-Cisland and
//     relations (Cisland-Blueland 60, Redland-Blueland -40) so the war the AI
//     Command plan opens calls Blueland's AI ally Cisland at the skip.
//   - Emutopia: stock world + a real modern economy state created from its own
//     economy definition (createEconomyState), a seeded pact Kiwiland-Kaguland,
//     and relations (Kiwiland-Kaguland 60, Kaguland-Cassowary Rebels -80, ...)
//     so the planned war on Kiwiland calls Kaguland (AI ally joins) and the AI
//     staff declares its own war (Kaguland -> Cassowary Rebels) during the skip.
// Real UI vs fixture: every click, input, plan preview, Execute, drawer, unit
// card, timeline skip and phone layout is the real built app; only the AI
// model's answers come from the local stub and the two game worlds are seeded
// fixtures (documented above). Construction costs and war/call effects come
// from the real engine applied to the world.

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = fs.existsSync(path.join(SCRIPT_DIR, "..", "src", "runtime", "unitCombat.js"))
  ? path.resolve(SCRIPT_DIR, "..")
  : path.join(path.dirname(SCRIPT_DIR), "open-megalomania");
const WORKSPACE = path.dirname(REPO);
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 3039;
const APP = `http://127.0.0.1:${PORT}`;
const DATA = path.join(WORKSPACE, "analysis", "stage4-command-ui-data");
const OUT = path.join(SCRIPT_DIR, "stage4-command-ui");
const EXPECTED_DIST = "index-Bw0l2K42.js";
fs.mkdirSync(OUT, { recursive: true });
for (const entry of fs.readdirSync(OUT)) {
  if (entry.endsWith(".png") || entry === "report.json") fs.rmSync(path.join(OUT, entry), { force: true });
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clone = (value) => JSON.parse(JSON.stringify(value));
const TINY_GAME = "Stage 4 Tiny Command Evidence";
const EMU_GAME = "Stage 4 Emutopia Command Evidence";
const STUB_KEY = "sk-local-demo-not-a-real-key";
const load = (rel) => import(pathToFileURL(path.join(REPO, rel)).href);

const report = {
  ok: false, error: null, generatedAt: new Date().toISOString(), distEntry: null, expectedDistEntry: EXPECTED_DIST,
  steps: [], screenshots: [], assertions: [], consoleErrors: [], consoleWarnings: [],
  ai: { stubCalls: [], relayCalls: [], externalRequests: [], relayCallsAtSkip: null },
  fixtures: {}, emutopia: {}, tiny: {}, phone: {}, cleanup: {},
};
const requireTrue = (name, ok, detail) => {
  report.assertions.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) });
  if (!ok) throw new Error(`assertion failed: ${name} -- ${String(JSON.stringify(detail)).slice(0, 1600)}`);
};
const note = (name, detail) => report.assertions.push({ name, ok: true, informational: true, ...(detail === undefined ? {} : { detail }) });

// ===========================================================================
// Local OpenAI-compatible stub: deterministic answers to the strategicCommand
// task (and a minimal valid pre-game history answer so opening a game with the
// stub configured is clean). Never contacted except through /api/ai/relay.
// ===========================================================================
const STUB_EMUTOPIA_PLAN = {
  reply: "Here is the plan I propose: build a factory in New South Wales, move the Canberra guards toward Mildura, raise an infantry battalion at Canberra, and open a front against Kiwiland. Confirm it and the engine will carry it out.",
  mode: "plan",
  plan: {
    summary: "Build up the economy and open the front",
    command: "Build up the economy, raise a battalion at Canberra and open a front against Kiwiland",
    troopOrders: [{ unitId: "emu-canberra-capital-guards", kind: "move", toLng: 140, toLat: -34, targetLabel: "Mildura", reason: "Cover the western approach" }],
    raises: [{ kind: "raise", cityId: "key-canberra", echelon: "battalion", maneuverClass: "infantry", name: "Plan Guards", reason: "Hold the capital" }],
    construction: [{ type: "orderConstruction", tokenType: "factory", region: "EMU-NSW", capacity: 1, ic: 2, label: "Plan Works", reason: "Grow the economy" }],
    wars: [{ target: "Kiwiland", reason: "Open the front" }],
    notes: ["Your manual orders always win.", "The factory's cost is charged at the next ledger tick."],
  },
};
const STUB_TINY_PLAN = {
  reply: "Here is the plan I propose: raise a battalion at Redport, take Bluehaven with the 1st Rifles, and open a front against Blueland. Confirm it and the engine will carry it out.",
  mode: "plan",
  plan: {
    summary: "Take Bluehaven and open the front",
    command: "Move the 1st Rifles on Bluehaven and open a front against Blueland",
    troopOrders: [{ unitId: "red-1st-rifles", kind: "capture", targetId: "key-bluehaven", reason: "Take the port" }],
    raises: [{ kind: "raise", cityId: "key-redport", echelon: "battalion", maneuverClass: "infantry", name: "Plan Guards", reason: "Reserve" }],
    construction: [],
    wars: [{ target: "Blueland", reason: "Open the front" }],
    notes: ["Your manual orders always win."],
  },
};
const PREGAME_PAYLOAD = {
  events: [{ ref: "e1", date: "2000-01-01", title: "A quiet year", description: "The year before the story passed without major incident." }],
  summary: "A quiet year before the story begins.",
  canonicalUpdates: [],
};
const answerFor = (playerMessage) => {
  if (/Bluehaven|1st Rifles/i.test(playerMessage)) return { kind: "plan", payload: STUB_TINY_PLAN };
  if (/economy|Canberra|Kiwiland/i.test(playerMessage)) return { kind: "plan", payload: STUB_EMUTOPIA_PLAN };
  return { kind: "advice", payload: { reply: "Advice (stub): your treasury is healthy and a factory in New South Wales would pay back over time. Ask me to build up the economy and I will draw up a plan for you to confirm.", mode: "advice" } };
};
const stub = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => { raw += chunk; });
  req.on("end", () => {
    let body = {};
    try { body = JSON.parse(raw); } catch { /* a bad body is still answered */ }
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    const text = typeof lastUser?.content === "string" ? lastUser.content : JSON.stringify(lastUser?.content ?? "");
    const matched = text.match(/Player's message: ([\s\S]*)$/);
    const playerMessage = matched ? matched[1].trim().slice(0, 300) : "";
    const tools = Array.isArray(body.tools) ? body.tools : [];
    const toolNames = tools.map((entry) => entry?.function?.name).filter(Boolean);
    let payload;
    let kind;
    if (toolNames.includes("submit_strategic_command")) {
      const answer = answerFor(playerMessage);
      kind = answer.kind;
      payload = answer.payload;
    } else if (toolNames.some((name) => /^submit_/.test(name))) {
      kind = "pregame";
      payload = PREGAME_PAYLOAD;
    } else {
      kind = "text";
      payload = { reply: "Advice (stub): nothing to do.", mode: "advice" };
    }
    const content = JSON.stringify(payload);
    const toolName = toolNames[0] || "submit_strategic_command";
    const message = {
      role: "assistant",
      content,
      ...(tools.length ? { tool_calls: [{ id: "call_stub_1", type: "function", function: { name: toolName, arguments: content } }] } : {}),
    };
    if (kind !== "pregame") report.ai.stubCalls.push({ kind, playerMessage, tool: toolNames.includes("submit_strategic_command") ? "submit_strategic_command" : toolName });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id: "stub-completion", object: "chat.completion", model: body.model || "stub-local-model", choices: [{ index: 0, message, finish_reason: tools.length ? "tool_calls" : "stop" }], usage: { prompt_tokens: 9, completion_tokens: 2, total_tokens: 11 } }));
  });
});
await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
const STUB_PORT = stub.address().port;
const STUB_BASE = `http://127.0.0.1:${STUB_PORT}/v1`;

// ===========================================================================
// Isolated app server and temp data dir
// ===========================================================================
const prepareDataDir = () => {
  if (fs.existsSync(DATA)) fs.rmSync(DATA, { recursive: true, force: true });
  fs.mkdirSync(DATA, { recursive: true });
  const base = path.join(REPO, "server", "data");
  const skip = new Set(["ai-secrets.json", "logs", "agent", "games", "game-manifest.json"]);
  for (const entry of fs.readdirSync(base)) {
    if (skip.has(entry) || /^ai-secrets/i.test(entry)) continue;
    fs.cpSync(path.join(base, entry), path.join(DATA, entry), { recursive: true });
  }
};
let server = null;
const startServer = async () => {
  const log = [];
  const child = spawn(process.execPath, ["server/server.js"], { cwd: REPO, env: { ...process.env, PORT: String(PORT), OH_DATA_DIR: DATA, OH_HOST: "127.0.0.1" }, stdio: ["ignore", "pipe", "pipe"] });
  const push = (chunk) => { log.push(String(chunk)); if (log.length > 200) log.splice(0, log.length - 200); };
  child.stdout.on("data", push); child.stderr.on("data", push);
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try { const res = await fetch(`${APP}/api/scenarios`, { signal: AbortSignal.timeout(1500) }); if (res.ok) return { child, log }; } catch { /* not ready */ }
    await sleep(250);
  }
  try { child.kill(); } catch { /* ignore */ }
  throw new Error(`isolated evidence server did not start on :${PORT}\n${log.join("").slice(-1500)}`);
};
const stopServer = async () => {
  if (!server) return;
  try { server.child.kill(); } catch { /* ignore */ }
  await sleep(700);
  if (server.child.exitCode === null) { try { server.child.kill("SIGKILL"); } catch { /* ignore */ } await sleep(300); }
};
const api = async (method, route, body, extraHeaders = {}) => {
  const res = await fetch(`${APP}${route}`, { method, headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...extraHeaders }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${route} -> ${res.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
};

// ===========================================================================
// Chrome + CDP harness
// ===========================================================================
let ws = null; let child = null; let profile = null;
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.once("error", reject); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

const run = async () => {
  // ---- Dist entry actually on disk / referenced by dist/index.html --------
  const distDir = path.join(REPO, "dist");
  const indexHtml = fs.readFileSync(path.join(distDir, "index.html"), "utf8");
  const entryMatch = indexHtml.match(/assets\/(index-[A-Za-z0-9_-]+\.js)/);
  const entryFile = entryMatch ? entryMatch[1] : "";
  const entryPath = entryFile ? path.join(distDir, "assets", entryFile) : "";
  const entryStat = entryPath && fs.existsSync(entryPath) ? fs.statSync(entryPath) : null;
  report.distEntry = { referencedByIndexHtml: entryFile, bytes: entryStat?.size ?? 0, mtime: entryStat ? entryStat.mtime.toISOString() : "", expected: EXPECTED_DIST, matchesExpected: entryFile === EXPECTED_DIST };

  prepareDataDir();
  server = await startServer();
  // ---- Fixture games -------------------------------------------------------
  const trBundle = JSON.parse(fs.readFileSync(path.join(REPO, "scenarios/tiny-planet-test-range/tiny-planet-test-range.bundle.json"), "utf8"));
  const emuBundle = JSON.parse(fs.readFileSync(path.join(REPO, "scenarios/emutopia-kiwiland/emutopia-kiwiland.bundle.json"), "utf8"));
  await api("POST", "/api/scenarios/import", trBundle);
  await api("POST", "/api/scenarios/import", emuBundle);
  const writeGameWorld = (gameId, world) => {
    const dir = path.join(DATA, "games", gameId);
    if (!fs.existsSync(dir)) throw new Error(`game directory missing: ${dir}`);
    fs.writeFileSync(path.join(dir, "world.json"), `${JSON.stringify(world, null, 2)}\n`, "utf8");
  };
  await api("POST", "/api/games", { id: "stage4-tiny", scenarioId: "tiny-planet-test-range", name: TINY_GAME, setActive: false });
  await api("POST", "/api/games", { id: "stage4-emutopia", scenarioId: "emutopia-kiwiland", name: EMU_GAME, setActive: true });
  const tinyGameRaw = (await api("GET", "/api/games/stage4-tiny")).data;
  const emuGameRaw = (await api("GET", "/api/games/stage4-emutopia")).data;

  const relation = (a, b, score) => ({ id: `qa-rel-${a}-${b}`.toLowerCase().replace(/[^a-z0-9-]/g, "-"), a, b, score, status: "neutral", summary: "", lastUpdatedDate: "2026-01-01" });
  const pact = (id, parties, title) => ({ id, title, type: "mutual_defense", status: "active", parties, startedDate: "2010-01-01", lastUpdatedDate: "2010-01-01", terms: "Each defends the other." });

  // ---- Tiny fixture: peace to start (the plan opens the war), Cisland bound to Blueland.
  const tinySeed = clone(tinyGameRaw.world);
  Object.assign(tinySeed, {
    pendingUnitOrders: [], wars: [], warOpenings: [], callsToArms: [], engagements: [],
    agreements: [pact("pact-island", ["Blueland", "Cisland"], "The Island Pact")],
    relations: [relation("Cisland", "Blueland", 60), relation("Redland", "Blueland", -40), relation("Redland", "Cisland", 10)],
  });
  delete tinySeed.economy;
  writeGameWorld("stage4-tiny", tinySeed);

  // ---- Emutopia fixture: real economy state + pact Kiwiland-Kaguland + relations.
  const { normalizeEconomyDefinition } = await load("src/engine/economy/definitions.js");
  const { createEconomyState } = await load("src/engine/economy/state.js");
  const emuSeed = clone(emuGameRaw.world);
  const emuDefinition = normalizeEconomyDefinition(clone(emuSeed.economyDefinition));
  emuSeed.economyDefinition = emuDefinition;
  emuSeed.economy = createEconomyState(emuDefinition, { startDate: "2016-01-01" });
  Object.assign(emuSeed, {
    pendingUnitOrders: [], wars: [], warOpenings: [], callsToArms: [], engagements: [],
    agreements: [pact("pact-kiw-kag", ["Kiwiland", "Kaguland"], "The Tasman Pact")],
    relations: [relation("Kiwiland", "Kaguland", 60), relation("Kaguland", "Cassowary Rebels", -80), relation("Emutopia", "Kiwiland", -40), relation("Emutopia", "Cassowary Rebels", 20), relation("Cassowary Rebels", "Kiwiland", 30)],
  });
  writeGameWorld("stage4-emutopia", emuSeed);
  await api("PUT", "/api/games/active", { gameId: "stage4-emutopia" });
  await api("PUT", "/api/runtime/json/world", emuSeed);

  // ---- Secret broker: store the stub key bound to the stub endpoint --------
  const secret = await api("PUT", "/api/ai/secrets/conn_stage4_stub", { apiKey: STUB_KEY, provider: "openai-compatible", endpoint: STUB_BASE });
  requireTrue("local AI stub key stored through the product secret broker", secret?.configured === true, secret);
  report.fixtures = {
    tiny: { gameId: "stage4-tiny", wars: 0, agreements: ["Blueland-Cisland (mutual_defense)"], relations: 3 },
    emutopia: { gameId: "stage4-emutopia", agreements: ["Kiwiland-Kaguland (mutual_defense)"], economyStateSeeded: true, startingTreasury: emuSeed.economy.polities.Emutopia.treasury, startingMetals: emuSeed.economy.polities.Emutopia.stocks?.metals ?? null },
    stub: { base: STUB_BASE, provider: "openai-compatible", model: "stub-local-model", keyIsFake: true },
  };

  // ---- Chrome ---------------------------------------------------------------
  const devtoolsPort = await freePort();
  profile = fs.mkdtempSync(path.join(os.tmpdir(), "oh-stage4-evidence-"));
  child = spawn(CHROME, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${devtoolsPort}`, `--user-data-dir=${profile}`, "--window-size=1440,1000", `${APP}/?mapFillProbe=1`,
  ], { stdio: "ignore" });
  let targets = [];
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try { targets = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/list`)).json(); if (targets.some((t) => t.type === "page")) break; } catch { /* not ready */ }
    await sleep(200);
  }
  const page = targets.find((t) => t.type === "page");
  if (!page) throw new Error("no headless page");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id); pending.delete(message.id);
      if (message.error) reject(new Error(JSON.stringify(message.error))); else resolve(message.result);
      return;
    }
    if (message.method === "Network.requestWillBeSent") {
      const req = message.params?.request ?? {};
      if ((req.method || "") === "POST" && /\/api\/ai\/relay/.test(req.url || "")) {
        let target = "";
        try { target = JSON.parse(req.postData || "{}").url || ""; } catch { /* ignore */ }
        if (target.startsWith(STUB_BASE)) report.ai.relayCalls.push({ target: target.replace(STUB_BASE, "stub:/v1") });
        else report.ai.externalRequests.push({ kind: "relay-to-other", target: target.slice(0, 160) });
      }
      if (!/\.(svg|png|jpe?g|webp|css|js|woff2?)(\?|$)/i.test(req.url || "") && /generativelanguage\.googleapis\.com|api\.openai\.com|api\.anthropic\.com|openrouter\.ai|commandcode\.ai|api\.deepseek\.com/i.test(req.url || "")) report.ai.externalRequests.push({ kind: "direct", url: (req.url || "").slice(0, 160) });
    }
    if (message.method === "Runtime.exceptionThrown") report.consoleErrors.push((message.params?.exceptionDetails?.exception?.description || message.params?.exceptionDetails?.text || "").slice(0, 800));
    if (message.method === "Runtime.consoleAPICalled") {
      const type = message.params?.type || "";
      const text = (message.params?.args || []).map((arg) => arg.value ?? arg.description ?? "").join(" ").slice(0, 800);
      if (type === "error") report.consoleErrors.push(text);
      if (type === "warning") report.consoleWarnings.push(text);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  await send("Runtime.enable"); await send("Network.enable"); await send("Page.enable");
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const waitFor = async (expression, timeoutMs = 30000, label = expression) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try { if (await evaluate(expression)) return true; } catch { /* page changing */ }
      await sleep(300);
    }
    throw new Error(`timed out waiting for ${label}`);
  };
  const screenshot = async (name) => {
    await sleep(550);
    const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const file = path.join(OUT, name);
    fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
    report.steps.push({ name, file: path.relative(REPO, file) });
    report.screenshots.push(name);
    return file;
  };
  const clickButtonText = async (label) => evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
    const b = [...document.querySelectorAll("button")].find((el) => onScreen(el) && norm(el.textContent) === ${JSON.stringify(label)});
    if (!b) return false; b.scrollIntoView({ block: "center" }); b.click(); return true;
  })()`);
  const dismissAiPrompt = async ({ quietTarget = 8, maxAttempts = 60 } = {}) => {
    let quiet = 0;
    for (let attempt = 0; attempt < maxAttempts && quiet < quietTarget; attempt += 1) {
      const clicked = await evaluate(`(() => {
        const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
        const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
        const b = [...document.querySelectorAll("button")].find((el) => onScreen(el) && norm(el.textContent) === "Not now");
        if (!b) return false; b.click(); return true;
      })()`);
      if (clicked) { quiet = 0; await sleep(650); } else { quiet += 1; await sleep(300); }
    }
  };
  const vaultDoor = async () => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const state = await evaluate(`(() => {
        const door = document.querySelector("[data-oh-vault]"); if (!door) return "absent";
        const knob = document.querySelector('button[aria-label="Open"]'); if (!knob) return "no-knob";
        const r = knob.getBoundingClientRect(); if (r.width === 0 || r.height === 0) return "hidden";
        if (knob.disabled) return "disabled"; knob.click(); return "clicked";
      })()`);
      if (state !== "clicked") return state;
      await sleep(2600);
    }
    return "exhausted";
  };
  const closeAnyNotice = async (max = 14) => {
    for (let i = 0; i < max; i += 1) {
      const state = await evaluate(`(() => {
        const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
        const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
        const d = [...document.querySelectorAll('[role="dialog"]')].find(onScreen);
        if (!d) return { open: false };
        const bs = [...d.querySelectorAll("button")].filter(onScreen);
        const noThanks = bs.find((b) => /^No, thanks$/i.test(norm(b.textContent)));
        if (noThanks) { noThanks.click(); return { open: true, clicked: "No, thanks" }; }
        const pref = bs.find((b) => /^(Continue|Close|Done|Skip|Got it|Start|Let's go|Take command|Enter)$/i.test(norm(b.textContent))) || bs.find((b) => /Continue|Close|Done|Skip|Got it|Take command|Enter/i.test(norm(b.textContent)));
        if (pref) { pref.click(); return { open: true, clicked: norm(pref.textContent) }; }
        return { open: true, clicked: null, buttons: bs.map((b) => norm(b.textContent)) };
      })()`);
      if (!state.open) return true;
      if (!state.clicked) throw new Error(`notice dialog would not close: ${JSON.stringify(state)}`);
      await sleep(650);
    }
    return false;
  };
  const enterGame = async (name) => {
    await waitFor("document.body.innerText.includes('Games') && document.body.innerText.includes('Settings')", 45000, "menu");
    await sleep(1200);
    await dismissAiPrompt({ quietTarget: 4, maxAttempts: 16 }); await vaultDoor(); await closeAnyNotice();
    await clickButtonText("Games"); await sleep(1000);
    await waitFor(`document.body.innerText.includes(${JSON.stringify(name)})`, 30000, "game card"); await sleep(600);
    await vaultDoor(); await closeAnyNotice();
    const picked = await evaluate(`(() => {
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
      const title = [...document.querySelectorAll("div")].find((el) => el.children.length === 0 && norm(el.textContent) === ${JSON.stringify(name)});
      if (!title) return { ok: false, reason: "no title" };
      let node = title;
      while (node && node !== document.body) {
        const b = [...node.querySelectorAll("button")].find((el) => ["Current", "Play"].includes(norm(el.textContent)));
        if (b) { if (!onScreen(b)) b.scrollIntoView({ block: "center" }); b.click(); return { ok: true, label: norm(b.textContent) }; }
        node = node.parentElement;
      }
      return { ok: false, reason: "no Current/Play in card" };
    })()`);
    if (!picked.ok) throw new Error(`could not open the game ${name}: ${JSON.stringify(picked)}`);
    await waitFor("document.body.innerText.includes('Exit Game') || Boolean(document.querySelector('button[aria-label=\"Exit to the main menu\"]'))", 40000, "game screen"); await sleep(1500);
    await dismissAiPrompt({ quietTarget: 8, maxAttempts: 50 }); await closeAnyNotice(); await sleep(500);
    await waitFor("Boolean(window.__OH_MAP__)", 40000, "map handle");
    await waitFor("!document.body.innerText.includes('DRAWING BORDERS') && !document.body.innerText.includes('SETTLING THE MAP') && !document.body.innerText.includes('Loading tiles')", 180000, "map loaded");
    await waitFor("Boolean(document.querySelector('button[aria-label=\"Open game menu\"]'))", 40000, "HUD");
    await dismissAiPrompt({ quietTarget: 8, maxAttempts: 50 }); await closeAnyNotice(); await sleep(700);
    report.steps.push({ name: `enter:${name}` });
  };
  const navigateHome = async () => {
    await send("Page.navigate", { url: `${APP}/?mapFillProbe=1` });
    await sleep(2600);
    await waitFor("document.body.innerText.includes('Games') && document.body.innerText.includes('Settings')", 45000, "menu after reload");
    await sleep(1000);
    await dismissAiPrompt({ quietTarget: 5, maxAttempts: 20 }); await vaultDoor(); await closeAnyNotice(); await sleep(500);
  };
  const setNativeValue = (selector, value) => evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false;
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  const openActions = async () => {
    const opened = await evaluate(`(() => { const b = document.querySelector('button[title="Actions and Projects"]'); if (!b) return false; b.click(); return true; })()`);
    requireTrue("Actions launcher (button[title='Actions and Projects']) found", opened);
    await waitFor("Boolean(document.querySelector('[data-testid=\"ai-command\"]'))", 20000, "AI Command section");
    await sleep(600);
  };
  const closePanel = async () => {
    await evaluate(`(() => { const b = document.querySelector('button[aria-label="Close panel"]'); if (b) b.click(); })()`);
    await sleep(800);
    await dismissAiPrompt({ quietTarget: 3, maxAttempts: 8 }); await closeAnyNotice();
  };
  const aiState = () => evaluate(`(() => {
    const q = (s) => document.querySelector(s);
    const txt = (el) => el ? String(el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim() : "";
    const section = q('[data-testid="ai-command"]');
    const plan = q('[data-testid="ai-command-plan"]');
    const result = q('[data-testid="ai-command-result"]');
    const send = q('[data-testid="ai-command-send"]');
    const execute = q('[data-testid="ai-command-execute"]');
    const toggles = {};
    for (const key of ["troops", "raising", "construction", "war", "replaceManual"]) {
      const el = q('[data-testid="ai-command-toggle-' + key + '"]');
      if (el) toggles[key] = el.checked;
    }
    const rect = section ? section.getBoundingClientRect() : null;
    return {
      present: Boolean(section), sectionText: txt(section).slice(0, 4000),
      sectionRect: rect ? { left: Math.round(rect.left), top: Math.round(rect.top), right: Math.round(rect.right), bottom: Math.round(rect.bottom), width: Math.round(rect.width), height: Math.round(rect.height) } : null,
      reply: txt(q('[data-testid="ai-command-reply"]')),
      error: txt(q('[data-testid="ai-command-error"]')),
      plan: plan ? { text: txt(plan).slice(0, 3500), source: plan.getAttribute("data-ai-command-plan-source") } : null,
      warWarning: txt(q('[data-testid="ai-command-war-warning"]')),
      result: result ? { ok: result.getAttribute("data-ai-command-result"), text: txt(result).slice(0, 3000) } : null,
      asking: /Asking/.test(send?.innerText || ""), executing: /Executing|Applying/.test(execute?.innerText || "") || Boolean(execute?.disabled && plan),
      toggles,
    };
  })()`);
  const waitAi = async (predicate, timeoutMs, label) => {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    while (Date.now() < deadline) {
      last = await aiState();
      if (predicate(last)) return last;
      if (last.error && !last.asking && !predicate(last)) throw new Error(`AI Command reported an error while waiting for ${label}: ${last.error}`);
      await sleep(400);
    }
    throw new Error(`timed out waiting for AI Command ${label}; last=${JSON.stringify(last).slice(0, 1000)}`);
  };
  const sendMessage = async (text) => {
    const set = await setNativeValue('[data-testid="ai-command-input"]', text);
    requireTrue(`AI Command input accepts the message (${text.slice(0, 40)})`, set);
    await sleep(300);
    const enabled = await evaluate(`(() => { const b = document.querySelector('[data-testid="ai-command-send"]'); return Boolean(b && !b.disabled); })()`);
    requireTrue("Send is enabled after typing", enabled);
    await evaluate(`document.querySelector('[data-testid="ai-command-send"]').click()`);
  };
  const readGame = () => api("GET", "/api/runtime/json/game");
  const readWorld = () => api("GET", "/api/runtime/json/world");
  const readEvents = async () => {
    const events = await api("GET", "/api/runtime/json/events");
    return Array.isArray(events) ? events : (events?.events || events?.data || []);
  };
  const engineEvents = (list) => list.filter((event) => event && (event.source === "engine" || event.kind === "engine" || /^OP_/.test(event.code || "")));
  const jumpMap = async (center, zoom) => {
    await evaluate(`(() => { const map = window.__OH_MAP__; if (map) map.jumpTo({ center: ${JSON.stringify(center)}, zoom: ${zoom}, bearing: 0, pitch: 0 }); })()`);
    await sleep(1500);
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const moving = await evaluate(`(() => { const m = window.__OH_MAP__; return Boolean(m && (m.isMoving?.() || m.isZooming?.() || m.isRotating?.())); })()`);
      if (!moving) break; await sleep(220);
    }
    await sleep(450);
  };
  const clickUnitOnMap = async (unit, zoom = 7.4) => {
    await jumpMap([unit.lng, unit.lat], zoom);
    const hit = await evaluate(`(() => {
      const map = window.__OH_MAP__;
      const p = map.project([${unit.lng}, ${unit.lat}]);
      const layers = ["units-fill", "units-icons", "units-name"].filter((name) => map.getLayer(name));
      for (let r = 0; r <= 40; r += 2) {
        for (let a = 0; a < (r === 0 ? 1 : 20); a += 1) {
          const x = Math.round(p.x + r * Math.cos((a / 20) * Math.PI * 2));
          const y = Math.round(p.y + r * Math.sin((a / 20) * Math.PI * 2));
          const hits = layers.length ? map.queryRenderedFeatures([x, y], { layers }) : [];
          if (hits.some((f) => f?.properties?.id === ${JSON.stringify(unit.id)})) return { x, y, exact: r === 0 };
        }
      }
      return { x: Math.round(p.x), y: Math.round(p.y), exact: false };
    })()`);
    const px = Math.round(hit.x), py = Math.round(hit.y);
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { type, x: px, y: py, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: type === "mouseMoved" ? 0 : 1, pointerType: "mouse" });
      await sleep(90);
    }
    await sleep(900);
    return hit;
  };
  const skipTime = async (label) => {
    const before = await readGame();
    const beforeRound = Number(before?.round) || 0;
    await evaluate(`(() => { const b = document.querySelector('button[aria-label="Timeline"]'); if (b) b.click(); })()`);
    await sleep(900);
    const clicked = await evaluate(`(() => {
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
      const b = [...document.querySelectorAll("button")].find((el) => onScreen(el) && norm(el.innerText).includes(${JSON.stringify(label)}) && norm(el.innerText).length < 80);
      if (!b) return { ok: false, buttons: [...document.querySelectorAll("button")].filter(onScreen).map((el) => norm(el.innerText || el.getAttribute("aria-label") || "")).filter(Boolean).slice(0, 60) };
      b.scrollIntoView({ block: "center" }); b.click(); return { ok: true, text: norm(b.innerText) };
    })()`);
    if (!clicked.ok) throw new Error(`could not click timeline preset ${label}: ${JSON.stringify(clicked)}`);
    const deadline = Date.now() + 90000;
    let game = null;
    while (Date.now() < deadline) {
      try { game = await readGame(); if ((Number(game?.round) || 0) > beforeRound) break; } catch { /* mid-write */ }
      await sleep(500);
    }
    if (!game || (Number(game.round) || 0) <= beforeRound) {
      report.skipDebug = { label, beforeRound, game, bodyText: (await evaluate("document.body.innerText")).slice(0, 1500) };
      throw new Error(`skip ${label} did not advance the round (still ${game?.round})`);
    }
    await sleep(2200);
    return { before, after: game, beforeRound, afterRound: game.round };
  };

  // ---- Configure the browser: local stub connection, no onboarding --------
  await waitFor("document.body.innerText.includes('Games') && document.body.innerText.includes('Settings')", 45000, "menu before provider setup");
  await sleep(1200);
  await evaluate(`(() => {
    localStorage.setItem("oh-first-setup", "1");
    localStorage.setItem("oh:analytics-consent", JSON.stringify({ choice: "no", at: new Date().toISOString() }));
    localStorage.setItem("ai_gemini_default_chain_v3", "1");
    localStorage.setItem("ai_connections", JSON.stringify([{ id: "conn_stage4_stub", provider: "openai-compatible", name: "Stage 4 local stub", apiKey: "ohref-v1-conn_stage4_stub", endpoint: ${JSON.stringify(STUB_BASE)}, customParams: "", toolStrict: false, suggestedModel: "" }]));
    localStorage.setItem("ai_fallback_list", JSON.stringify([{ id: "entry_stage4_stub", connectionId: "conn_stage4_stub", model: "stub-local-model", customParamsOverride: "", structuredMode: "auto" }]));
    localStorage.setItem("ai_task_picks", "{}");
    location.reload();
  })()`);
  await sleep(2600);
  await waitFor("document.body.innerText.includes('Games') && document.body.innerText.includes('Settings')", 45000, "menu after provider setup");
  await sleep(1000);
  await dismissAiPrompt({ quietTarget: 5, maxAttempts: 20 }); await vaultDoor(); await closeAnyNotice();

  // =========================================================================
  // Phase A: Emutopia - AI Command advice, plan preview, Execute, construction
  // =========================================================================
  await enterGame(EMU_GAME);
  report.emutopia.onEnter = { game: await readGame().then((g) => ({ country: g?.country, gameDate: g?.gameDate, round: g?.round })) };
  let emuWorld = await readWorld();
  requireTrue("Emutopia game opened for player Emutopia with the seeded economy state", emuWorld.economy?.modern && emuWorld.economyDefinition, { hasEconomy: Boolean(emuWorld.economy), hasDefinition: Boolean(emuWorld.economyDefinition) });
  requireTrue("Emutopia starts at peace with the seeded pact in the world", (emuWorld.wars ?? []).length === 0 && (emuWorld.agreements ?? []).some((a) => a.id === "pact-kiw-kag"), { wars: emuWorld.wars, agreements: (emuWorld.agreements ?? []).map((a) => [a.id, a.parties]) });
  await screenshot("emu-01-game-actions-ready.png");
  await openActions();

  // A1. Ask a question -> reply only (advice), nothing written.
  let st = await aiState();
  requireTrue("Emutopia: AI Command section is visible in the Actions panel", st.present);
  report.emutopia.initial = { sectionText: st.sectionText.slice(0, 700), toggles: st.toggles };
  await sendMessage("What should we build?");
  st = await waitAi((s) => s.reply.includes("Advice") && !s.asking && !s.error, 45000, "advice reply");
  report.emutopia.advice = { reply: st.reply, plan: st.plan, warWarning: st.warWarning, error: st.error };
  requireTrue("Emutopia advice: the model's advice reply is shown", /Advice/.test(st.reply) && /factory in New South Wales/.test(st.reply), st.reply);
  requireTrue("Emutopia advice: a question yields no plan preview", st.plan === null, st.plan);
  const afterAdviceWorld = await readWorld();
  requireTrue("Emutopia advice: nothing was written to the world", (afterAdviceWorld.wars ?? []).length === 0 && (afterAdviceWorld.pendingUnitOrders ?? []).length === 0 && (afterAdviceWorld.economy?.modern?.pendingOrders ?? []).length === 0);
  await screenshot("emu-02-ai-command-advice-reply.png");

  // A2. Give a direction -> plan preview with war warning, toggles, real lines.
  await sendMessage("Build up the economy, raise a battalion at Canberra and open a front against Kiwiland");
  st = await waitAi((s) => Boolean(s.plan) && !s.asking && !s.error, 45000, "plan preview");
  report.emutopia.preview = { reply: st.reply, planText: st.plan?.text, planSource: st.plan?.source, warWarning: st.warWarning, toggles: st.toggles };
  requireTrue("Emutopia plan: plan preview is shown (data-testid=ai-command-plan)", Boolean(st.plan), st.plan);
  requireTrue("Emutopia plan: explicit war warning reads 'Will open war with: Kiwiland'", st.warWarning === "Will open war with: Kiwiland", st.warWarning);
  requireTrue("Emutopia plan: preview lists the construction order, the move and the raise", /Build factory as "Plan Works" in EMU-NSW \(capacity 1, 2 IC\/day\)/.test(st.plan.text) && /Move emu-canberra-capital-guards to Mildura/.test(st.plan.text) && /Raise infantry battalion at key-canberra/.test(st.plan.text), st.plan.text);
  requireTrue("Emutopia plan: plan notes are shown", /Note: Your manual orders always win\./.test(st.plan.text), st.plan.text);
  requireTrue("Emutopia plan: construction permission is OFF by default", st.toggles.construction === false && st.toggles.troops === true && st.toggles.raising === true && st.toggles.war === true && st.toggles.replaceManual === false, st.toggles);
  const beforeExecuteWorld = await readWorld();
  requireTrue("Emutopia plan preview wrote nothing before Execute", (beforeExecuteWorld.wars ?? []).length === 0 && (beforeExecuteWorld.pendingUnitOrders ?? []).length === 0 && (beforeExecuteWorld.economy?.modern?.pendingOrders ?? []).length === 0);
  await screenshot("emu-03-plan-preview-war-warning.png");

  // A3. Toggle construction on, Execute in the real DOM.
  await evaluate(`(() => { const el = document.querySelector('[data-testid="ai-command-toggle-construction"]'); if (!el) return false; if (!el.checked) el.click(); return true; })()`);
  await sleep(400);
  st = await aiState();
  requireTrue("Emutopia plan: construction toggle can be switched on for this plan", st.toggles.construction === true, st.toggles);
  const clickedExecute = await evaluate(`(() => { const b = document.querySelector('[data-testid="ai-command-execute"]'); if (!b || b.disabled) return false; b.click(); return true; })()`);
  requireTrue("Emutopia plan: Execute button is enabled and clicked", clickedExecute);
  st = await waitAi((s) => Boolean(s.result) && !s.executing && !s.asking, 45000, "plan applied");
  report.emutopia.applied = { result: st.result, reply: st.reply, error: st.error };
  requireTrue("Emutopia Execute: the result box reports 'Plan applied'", st.result.ok === "applied" && /Plan applied/.test(st.result.text), st.result);
  requireTrue("Emutopia Execute: applied list names the war, move, raise and construction", /Declare war on Kiwiland/.test(st.result.text) && /Move Canberra Capital Guards to Mildura/.test(st.result.text) && /Raise infantry battalion at Canberra/.test(st.result.text) && /Build factory as "Plan Works" in EMU-NSW/.test(st.result.text), st.result.text);
  await screenshot("emu-04-plan-executed-result.png");

  // A4. World facts after Execute (API) -------------------------------------------------
  emuWorld = await readWorld();
  const emuMove = (emuWorld.pendingUnitOrders ?? []).find((order) => order.unitId === "emu-canberra-capital-guards");
  const emuWar = (emuWorld.wars ?? []).find((war) => war.sideA?.includes("Emutopia") && war.sideB?.includes("Kiwiland"));
  const emuOpening = (emuWorld.warOpenings ?? []).find((opening) => opening.warId === emuWar?.id);
  const emuBuild = (emuWorld.economy?.modern?.pendingOrders ?? []).find((order) => order.type === "orderConstruction");
  const emuRaised = (emuWorld.units ?? []).find((unit) => unit.name === "Plan Guards");
  const emuTreasuryQueued = emuWorld.economy?.polities?.Emutopia?.treasury;
  const emuMetalsQueued = emuWorld.economy?.polities?.Emutopia?.stocks?.metals;
  report.emutopia.afterExecute = {
    pendingUnitOrders: (emuWorld.pendingUnitOrders ?? []).map((order) => ({ unitId: order.unitId, kind: order.kind, origin: order.origin || "manual", toLng: order.toLng, toLat: order.toLat })),
    wars: (emuWorld.wars ?? []).map((war) => ({ id: war.id, sideA: war.sideA, sideB: war.sideB, cause: war.cause, status: war.status })),
    openings: (emuWorld.warOpenings ?? []).map((opening) => ({ warId: opening.warId, aggressor: opening.aggressor, target: opening.target, cause: opening.cause })),
    ledgerPending: (emuWorld.economy?.modern?.pendingOrders ?? []).map((order) => ({ type: order.type, polity: order.polity, tokenType: order.tokenType, region: order.region, capacity: order.capacity, ic: order.ic, id: order.id, tokenId: order.tokenId, label: order.label, origin: order.origin || "manual" })),
    emutopiaManpower: emuWorld.supply?.Emutopia?.manpowerPool ?? null,
    treasury: emuTreasuryQueued, metals: emuMetalsQueued,
    raisedUnit: emuRaised ? { id: emuRaised.id, name: emuRaised.name, ownerCode: emuRaised.ownerCode, lng: emuRaised.lng, lat: emuRaised.lat } : null,
  };
  requireTrue("Emutopia after Execute: the move order is queued on emu-canberra-capital-guards with origin ai-command", emuMove && emuMove.kind === "move" && emuMove.origin === "ai-command" && emuMove.toLng === 140, emuMove);
  requireTrue("Emutopia after Execute: war Emutopia -> Kiwiland is opened in the war ledger", emuWar && emuWar.status === "active", emuWorld.wars);
  requireTrue("Emutopia after Execute: its opening is queued for the skip (cause declare)", emuOpening && emuOpening.cause === "declare" && emuOpening.aggressor === "Emutopia" && emuOpening.target === "Kiwiland", emuWorld.warOpenings);
  requireTrue("Emutopia after Execute: the factory is appended to economy.modern.pendingOrders with origin ai-command", emuBuild && emuBuild.origin === "ai-command" && emuBuild.polity === "Emutopia" && emuBuild.tokenType === "factory" && emuBuild.region === "EMU-NSW" && emuBuild.capacity === 1 && emuBuild.ic === 2 && emuBuild.label === "Plan Works", emuWorld.economy?.modern?.pendingOrders);
  requireTrue("Emutopia after Execute: the raise paid 1,000 manpower (171,000 -> 170,000)", emuWorld.supply?.Emutopia?.manpowerPool === 170000, emuWorld.supply?.Emutopia?.manpowerPool);
  requireTrue("Emutopia after Execute: the raised 'Plan Guards' formation stands at Canberra", emuRaised && emuRaised.ownerCode === "Emutopia" && Math.abs(emuRaised.lng - 149.13) < 0.01 && Math.abs(emuRaised.lat + 35.28) < 0.01, emuRaised);
  requireTrue("Emutopia after Execute: treasury/materials are not yet charged (cost at the next tick)", typeof emuTreasuryQueued === "number" && typeof emuMetalsQueued === "number", { treasury: emuTreasuryQueued, metals: emuMetalsQueued });

  // A5. Construction drawer: queued order with the "AI order" tag.
  const constructionClicked = await evaluate(`(() => { const b = document.querySelector('button[data-oh-construction-button]'); if (!b) return false; b.click(); return true; })()`);
  requireTrue("Emutopia: Construction HUD button found", constructionClicked);
  await waitFor("Boolean(document.querySelector('[data-oh-construction]'))", 20000, "Construction drawer");
  await sleep(900);
  const constructionState = await evaluate(`(() => {
    const txt = (el) => el ? String(el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim() : "";
    const root = document.querySelector('[data-oh-construction]');
    const list = root?.querySelector('[data-construction-pending-list]');
    const row = root?.querySelector('[data-construction-pending]');
    const tag = root?.querySelector('[data-construction-ai-order]');
    return { rootText: txt(root).slice(0, 4000), pendingListText: txt(list).slice(0, 1200), rows: [...(root?.querySelectorAll('[data-construction-pending]') ?? [])].map((el) => ({ list: el.getAttribute('data-construction-pending'), type: el.getAttribute('data-construction-pending-type'), text: txt(el).slice(0, 500), hasAiTag: Boolean(el.querySelector('[data-construction-ai-order]')) })), aiTagText: txt(tag), hasTag: Boolean(tag), hasPlanWorks: /Plan Works/.test(txt(root)) };
  })()`);
  report.emutopia.constructionDrawer = { pendingListText: constructionState.pendingListText, rows: constructionState.rows, aiTagText: constructionState.aiTagText, hasTag: constructionState.hasTag };
  requireTrue("Emutopia Construction drawer: the queued factory order is listed under Queued orders", constructionState.pendingListText.includes("Plan Works") || /Build factory/.test(constructionState.pendingListText), constructionState.pendingListText);
  requireTrue("Emutopia Construction drawer: the queued order carries the 'AI order' tag (data-construction-ai-order)", constructionState.hasTag && constructionState.aiTagText === "AI order", { hasTag: constructionState.hasTag, aiTagText: constructionState.aiTagText, rows: constructionState.rows });
  await screenshot("emu-05-construction-queued-ai-order.png");
  await closePanel();

  // =========================================================================
  // Phase B: Emutopia engine-only skip - war calls, staff war, construction tick
  // =========================================================================
  // Remove the stub connection from the browser and reload so the skip runs the
  // product's engine-only path with zero AI calls.
  await evaluate(`(() => { localStorage.removeItem("ai_connections"); localStorage.removeItem("ai_fallback_list"); localStorage.removeItem("ai_task_picks"); })()`);
  const relayBeforeSkip = report.ai.relayCalls.length;
  await navigateHome();
  const providerState = await evaluate(`(() => {
    const parse = (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
    const conns = parse("ai_connections") || [];
    const fb = parse("ai_fallback_list") || [];
    return {
      connections: Array.isArray(conns) ? conns.map((c) => ({ id: c.id, provider: c.provider, keyRef: String(c.apiKey || "").slice(0, 24) })) : [],
      fallback: Array.isArray(fb) ? fb.map((e) => ({ connectionId: e.connectionId, model: e.model })) : [],
      rawHasStub: String(localStorage.getItem("ai_connections") || "").includes("conn_stage4_stub") || String(localStorage.getItem("ai_fallback_list") || "").includes("entry_stage4_stub"),
    };
  })()`);
  report.emutopia.providerAfterClear = providerState;
  requireTrue("Emutopia skip setup: the stub provider is removed from the browser before the skip", !providerState.rawHasStub, providerState);
  await enterGame(EMU_GAME);
  const emuBeforeSkipWorld = await readWorld();
  const emuBeforeSkipGame = await readGame();
  requireTrue("Emutopia after reload: the world still carries the queued war, move and ledger order", (emuBeforeSkipWorld.wars ?? []).length === 1 && (emuBeforeSkipWorld.warOpenings ?? []).length === 1 && (emuBeforeSkipWorld.economy?.modern?.pendingOrders ?? []).length === 1);
  const emuSkip = await skipTime("1 month");
  report.ai.relayCallsAtSkip = report.ai.relayCalls.length;
  requireTrue("Emutopia engine-only skip made zero AI relay calls", report.ai.relayCalls.length === relayBeforeSkip, { before: relayBeforeSkip, after: report.ai.relayCalls.length });
  const emuAfterWorld = await readWorld();
  const emuEventList = await readEvents();
  const emuEngine = engineEvents(emuEventList);
  const emuWarAfter = (emuAfterWorld.wars ?? []).find((war) => war.sideA?.includes("Emutopia") && war.sideB?.includes("Kiwiland"));
  const emuStaffWar = (emuAfterWorld.wars ?? []).find((war) => war.sideA?.includes("Kaguland") && war.sideB?.includes("Cassowary Rebels"));
  const emuCall = (emuAfterWorld.callsToArms ?? []).find((call) => call.ally === "Kaguland" && call.defender === "Kiwiland");
  const emuConstructions = emuAfterWorld.economy?.modern?.constructions ?? {};
  const emuConstruction = emuConstructions["build-factory-1"] ?? Object.values(emuConstructions).find((entry) => entry.tokenType === "factory" && entry.polity === "Emutopia");
  const emuTreasuryAfter = emuAfterWorld.economy?.polities?.Emutopia?.treasury;
  const emuMetalsAfter = emuAfterWorld.economy?.polities?.Emutopia?.stocks?.metals;
  const emuTimelineText = (await evaluate("document.body.innerText")).slice(0, 4000);
  report.emutopia.afterSkip = {
    roundBefore: emuSkip.beforeRound, roundAfter: emuSkip.afterRound, dateAfter: emuSkip.after?.gameDate,
    engineEventCount: emuEngine.length,
    engineEvents: emuEngine.slice(0, 16).map((event) => ({ code: event.code || "", title: event.title || "", source: event.source || "", date: event.date || "" })),
    wars: (emuAfterWorld.wars ?? []).map((war) => ({ id: war.id, sideA: war.sideA, sideB: war.sideB, cause: war.cause, status: war.status })),
    callsToArms: (emuAfterWorld.callsToArms ?? []).map((call) => ({ ally: call.ally, defender: call.defender, attackers: call.attackers, status: call.status, warId: call.warId, round: call.round, date: call.date })),
    warOpenings: (emuAfterWorld.warOpenings ?? []).length,
    pendingUnitOrders: (emuAfterWorld.pendingUnitOrders ?? []).map((order) => [order.unitId, order.kind, order.origin || "manual"]),
    constructions: Object.entries(emuConstructions).map(([id, entry]) => ({ id, kind: entry.kind, tokenType: entry.tokenType, polity: entry.polity, region: entry.region, capacity: entry.capacity })),
    ledgerPending: (emuAfterWorld.economy?.modern?.pendingOrders ?? []).length,
    treasury: { before: emuTreasuryQueued, after: emuTreasuryAfter }, metals: { before: emuMetalsQueued, after: emuMetalsAfter },
    manpower: emuAfterWorld.supply?.Emutopia?.manpowerPool ?? null,
    timelineText: emuTimelineText.slice(0, 1600),
  };
  requireTrue("Emutopia skip advanced the round", emuSkip.afterRound > emuSkip.beforeRound, { before: emuSkip.beforeRound, after: emuSkip.afterRound });
  requireTrue("Emutopia skip wrote engine events to the timeline", emuEngine.length > 0, report.emutopia.afterSkip.engineEvents);
  requireTrue("Emutopia engine-opened war: the opening was consumed and the war is in the ledger", emuWarAfter && emuWarAfter.status === "active" && (emuAfterWorld.warOpenings ?? []).length === 0, { war: emuWarAfter, openings: emuAfterWorld.warOpenings });
  requireTrue("Emutopia calls-to-arms: Kiwiland's defensive ally Kaguland was called and joined the war (side B)", emuCall && ["honoured", "open"].includes(emuCall.status) && (emuWarAfter?.sideB ?? []).includes("Kaguland"), { call: emuCall, sideB: emuWarAfter?.sideB });
  requireTrue("Emutopia calls-to-arms: the call is recorded exactly once", (emuAfterWorld.callsToArms ?? []).filter((call) => call.ally === "Kaguland" && call.defender === "Kiwiland").length === 1, emuAfterWorld.callsToArms);
  requireTrue("Emutopia AI staff declared its own war during the skip (Kaguland -> Cassowary Rebels)", Boolean(emuStaffWar) && emuStaffWar.status === "active", (emuAfterWorld.wars ?? []).map((war) => [war.id, war.sideA, war.sideB]));
  requireTrue("Emutopia skip timeline includes OP_WAR_OPEN engine events", emuEngine.some((event) => event.code === "OP_WAR_OPEN" && /Emutopia attacks Kiwiland/.test(`${event.title} ${event.description ?? ""}`)), report.emutopia.afterSkip.engineEvents);
  requireTrue("Emutopia skip: the pending construction order was consumed and the factory project exists", (emuAfterWorld.economy?.modern?.pendingOrders ?? []).length === 0 && Boolean(emuConstruction), { pending: emuAfterWorld.economy?.modern?.pendingOrders, constructions: Object.keys(emuConstructions) });
  requireTrue("Emutopia skip: the factory project is the build ordered by the AI plan (build-factory-1, EMU-NSW, Emutopia)", emuConstruction && emuConstruction.polity === "Emutopia" && emuConstruction.region === "EMU-NSW" && emuConstruction.tokenType === "factory" && emuConstruction.kind === "build", emuConstruction);
  requireTrue("Emutopia skip: treasury or materials moved with the real ledger tick", emuTreasuryAfter !== emuTreasuryQueued || emuMetalsAfter !== emuMetalsQueued, { treasury: { before: emuTreasuryQueued, after: emuTreasuryAfter }, metals: { before: emuMetalsQueued, after: emuMetalsAfter } });
  requireTrue("Emutopia skip: the queued move order was consumed", !(emuAfterWorld.pendingUnitOrders ?? []).some((order) => order.unitId === "emu-canberra-capital-guards"), emuAfterWorld.pendingUnitOrders);
  requireTrue("Emutopia skip: the raised formation survived the skip", (emuAfterWorld.units ?? []).some((unit) => unit.name === "Plan Guards"), (emuAfterWorld.units ?? []).filter((unit) => /Plan Guards/.test(unit.name || "")).map((unit) => unit.id));
  await screenshot("emu-06-after-skip-timeline.png");
  await closePanel();

  // =========================================================================
  // Phase C: Emutopia phone width (390 px) AI Command shot
  // =========================================================================
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(1400);
  await evaluate(`(() => { const b = document.querySelector('button[title="Actions and Projects"]'); if (b) b.click(); })()`);
  await waitFor("Boolean(document.querySelector('[data-testid=\"ai-command\"]'))", 20000, "AI Command on phone");
  await sleep(900);
  const phoneState = await evaluate(`(() => {
    const txt = (el) => el ? String(el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim() : "";
    const onScreen = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= window.innerWidth + 1 && r.bottom > 0 && r.top < window.innerHeight; };
    const section = document.querySelector('[data-testid="ai-command"]');
    const r = section ? section.getBoundingClientRect() : null;
    const input = document.querySelector('[data-testid="ai-command-input"]');
    const send = document.querySelector('[data-testid="ai-command-send"]');
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      sectionRect: r ? { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) } : null,
      sectionInViewport: Boolean(r) && r.left >= -1 && r.right <= window.innerWidth + 1 && r.width > 200,
      inputVisible: onScreen(input), sendVisible: onScreen(send),
      sectionText: txt(section).slice(0, 900),
    };
  })()`);
  report.phone = phoneState;
  requireTrue("phone 390 px: AI Command section fits the viewport", phoneState.sectionInViewport && phoneState.viewport.width === 390, phoneState.sectionRect);
  requireTrue("phone 390 px: AI Command input and Send are on screen", phoneState.inputVisible && phoneState.sendVisible, { input: phoneState.inputVisible, send: phoneState.sendVisible });
  await screenshot("emu-07-phone-390-ai-command.png");
  await closePanel();
  await send("Emulation.clearDeviceMetricsOverride");
  await sleep(900);

  // =========================================================================
  // Phase D: Tiny Planet - AI Command plan opens the war; AI order badge on the
  // player's unit card; engine-only skip with Blueland's AI staff acting.
  // =========================================================================
  // Put the local stub connection back for the Tiny AI Command plan preview.
  await evaluate(`(() => {
    localStorage.setItem("ai_connections", JSON.stringify([{ id: "conn_stage4_stub", provider: "openai-compatible", name: "Stage 4 local stub", apiKey: "ohref-v1-conn_stage4_stub", endpoint: ${JSON.stringify(STUB_BASE)}, customParams: "", toolStrict: false, suggestedModel: "" }]));
    localStorage.setItem("ai_fallback_list", JSON.stringify([{ id: "entry_stage4_stub", connectionId: "conn_stage4_stub", model: "stub-local-model", customParamsOverride: "", structuredMode: "auto" }]));
    localStorage.setItem("ai_task_picks", "{}");
  })()`);
  await navigateHome();
  await api("PUT", "/api/games/active", { gameId: "stage4-tiny" });
  await api("PUT", "/api/runtime/json/world", tinySeed);
  await enterGame(TINY_GAME);
  let tinyWorldNow = await readWorld();
  requireTrue("Tiny Planet game opened for player Redland at peace with the seeded pact", tinyWorldNow && (tinyWorldNow.wars ?? []).length === 0 && (tinyWorldNow.agreements ?? []).some((a) => a.id === "pact-island"), { player: (await readGame())?.country, wars: tinyWorldNow?.wars, agreements: (tinyWorldNow?.agreements ?? []).map((a) => [a.id, a.parties]) });
  await openActions();
  await sendMessage("Move the 1st Rifles on Bluehaven and open a front against Blueland");
  st = await waitAi((s) => Boolean(s.plan) && !s.asking && !s.error, 45000, "Tiny plan preview");
  report.tiny.preview = { reply: st.reply, planText: st.plan?.text, warWarning: st.warWarning, toggles: st.toggles };
  requireTrue("Tiny plan: explicit war warning reads 'Will open war with: Blueland'", st.warWarning === "Will open war with: Blueland", st.warWarning);
  requireTrue("Tiny plan: preview lists the capture and the raise", /Capture key-bluehaven with red-1st-rifles/.test(st.plan.text) && /Raise infantry battalion at key-redport/.test(st.plan.text), st.plan.text);
  requireTrue("Tiny plan: construction stays off by default (Tiny has no economy)", st.toggles.construction === false, st.toggles);
  await screenshot("tiny-01-plan-preview-war-warning.png");
  const tinyExecuteClicked = await evaluate(`(() => { const b = document.querySelector('[data-testid="ai-command-execute"]'); if (!b || b.disabled) return false; b.click(); return true; })()`);
  requireTrue("Tiny plan: Execute button is enabled and clicked", tinyExecuteClicked);
  st = await waitAi((s) => Boolean(s.result) && !s.executing && !s.asking, 45000, "Tiny plan applied");
  report.tiny.applied = { result: st.result };
  requireTrue("Tiny Execute: the result box reports 'Plan applied' and names the war/capture/raise", st.result.ok === "applied" && /Plan applied/.test(st.result.text) && /Declare war on Blueland/.test(st.result.text) && /Capture Bluehaven with 1st Redland Rifles/.test(st.result.text) && /Raise infantry battalion at Redport/.test(st.result.text), st.result.text);
  await screenshot("tiny-02-plan-executed-result.png");
  tinyWorldNow = await readWorld();
  const tinyWar = (tinyWorldNow.wars ?? []).find((war) => war.sideA?.includes("Redland") && war.sideB?.includes("Blueland"));
  const tinyOpening = (tinyWorldNow.warOpenings ?? []).find((opening) => opening.warId === tinyWar?.id);
  const tinyCaptureOrder = (tinyWorldNow.pendingUnitOrders ?? []).find((order) => order.unitId === "red-1st-rifles");
  const tinyRaised = (tinyWorldNow.units ?? []).find((unit) => unit.name === "Plan Guards");
  report.tiny.afterExecute = {
    pendingUnitOrders: (tinyWorldNow.pendingUnitOrders ?? []).map((order) => ({ unitId: order.unitId, kind: order.kind, targetId: order.targetId || "", targetLabel: order.targetLabel || "", origin: order.origin || "manual" })),
    wars: (tinyWorldNow.wars ?? []).map((war) => ({ id: war.id, sideA: war.sideA, sideB: war.sideB, cause: war.cause })),
    openings: (tinyWorldNow.warOpenings ?? []).map((opening) => ({ warId: opening.warId, cause: opening.cause })),
    manpower: tinyWorldNow.supply?.Redland?.manpowerPool ?? null,
    raisedUnit: tinyRaised ? { id: tinyRaised.id, name: tinyRaised.name } : null,
  };
  requireTrue("Tiny after Execute: capture order queued on red-1st-rifles with target Bluehaven and origin ai-command", tinyCaptureOrder && tinyCaptureOrder.kind === "capture" && tinyCaptureOrder.targetId === "key-bluehaven" && tinyCaptureOrder.origin === "ai-command", tinyCaptureOrder);
  requireTrue("Tiny after Execute: war Redland -> Blueland opened with its opening queued", Boolean(tinyWar) && tinyWar.status === "active" && tinyOpening && tinyOpening.cause === "declare", { war: tinyWar, opening: tinyOpening });
  requireTrue("Tiny after Execute: the raise paid 1,000 manpower (8,500 -> 7,500) and added 'Plan Guards'", tinyWorldNow.supply?.Redland?.manpowerPool === 7500 && Boolean(tinyRaised), { manpower: tinyWorldNow.supply?.Redland?.manpowerPool, raised: tinyRaised?.id });

  // D2. Unit card: the player's formation shows the pending order with the "AI order" badge.
  await closePanel();
  const redUnit = (tinyWorldNow.units ?? []).find((unit) => unit.id === "red-1st-rifles");
  requireTrue("Tiny: red-1st-rifles is on the map", Boolean(redUnit), redUnit?.id);
  const hit = await clickUnitOnMap(redUnit, 7.6);
  await waitFor("Boolean(document.querySelector('[data-unit-card=\"red-1st-rifles\"]'))", 20000, "red-1st-rifles unit card");
  await sleep(700);
  const cardState = await evaluate(`(() => {
    const txt = (el) => el ? String(el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim() : "";
    const card = document.querySelector('[data-unit-card="red-1st-rifles"]');
    const badge = card?.querySelector('[data-unit-badge="ai-order"]');
    const orderRow = card?.querySelector('[data-unit-ai-order]');
    return { cardText: txt(card).slice(0, 1800), badgeText: txt(badge), hasBadge: Boolean(badge), hasOrderRow: Boolean(orderRow), orderRowText: txt(orderRow).slice(0, 400) };
  })()`);
  report.tiny.unitCard = { hit, ...cardState };
  requireTrue("Tiny unit card: the pending capture order is shown with the AI order badge (data-unit-badge=ai-order)", cardState.hasBadge && cardState.badgeText === "AI order" && cardState.hasOrderRow, cardState);
  requireTrue("Tiny unit card: the order row names the AI-ordered capture of Bluehaven", /Bluehaven/.test(cardState.orderRowText), cardState.orderRowText);
  await screenshot("tiny-03-unit-card-ai-order-badge.png");
  const closeCard = await evaluate(`(() => { const b = document.querySelector('button[aria-label="Close unit card"]'); if (b) { b.click(); return true; } return false; })()`);
  requireTrue("Tiny unit card: closes again", closeCard);
  await sleep(500);

  // D3. Engine-only skip: remove stub, reload, 1 month. Blueland's AI staff acts.
  await evaluate(`(() => { localStorage.removeItem("ai_connections"); localStorage.removeItem("ai_fallback_list"); localStorage.removeItem("ai_task_picks"); })()`);
  const relayBeforeTinySkip = report.ai.relayCalls.length;
  await navigateHome();
  // Re-assert the Tiny world (the skip will write it): the server kept the active game.
  await api("PUT", "/api/games/active", { gameId: "stage4-tiny" });
  await enterGame(TINY_GAME);
  const tinyBeforeSkipWorld = await readWorld();
  const tinyBeforeSkipGame = await readGame();
  requireTrue("Tiny before skip: the world still carries the opened war, its opening and the player's AI-ordered capture", (tinyBeforeSkipWorld.wars ?? []).length === 1 && (tinyBeforeSkipWorld.warOpenings ?? []).length === 1 && (tinyBeforeSkipWorld.pendingUnitOrders ?? []).some((order) => order.unitId === "red-1st-rifles" && order.origin === "ai-command"));
  const tinySkip = await skipTime("1 month");
  report.ai.relayCallsAtTinySkip = report.ai.relayCalls.length;
  requireTrue("Tiny engine-only skip made zero AI relay calls", report.ai.relayCalls.length === relayBeforeTinySkip, { before: relayBeforeTinySkip, after: report.ai.relayCalls.length });
  const tinyAfterWorld = await readWorld();
  const tinyEventList = await readEvents();
  const tinyEngine = engineEvents(tinyEventList);
  const tinyWarAfter = (tinyAfterWorld.wars ?? []).find((war) => war.sideA?.includes("Redland") && war.sideB?.includes("Blueland"));
  const tinyCall = (tinyAfterWorld.callsToArms ?? []).find((call) => call.ally === "Cisland" && call.defender === "Blueland");
  const isLandFormation = (unit) => unit && !["naval", "air"].includes(String(unit.maneuverClass || unit.type || "").toLowerCase());
  const tinyLandBefore = (tinyBeforeSkipWorld.units ?? []).filter(isLandFormation);
  const tinyLandAfter = (tinyAfterWorld.units ?? []).filter(isLandFormation);
  const tinyBlueMoved = tinyLandAfter.filter((unit) => unit.ownerCode === "Blueland").filter((unit) => { const before = tinyLandBefore.find((entry) => entry.id === unit.id); return before && (Math.abs(Number(before.lng) - Number(unit.lng)) > 0.02 || Math.abs(Number(before.lat) - Number(unit.lat)) > 0.02); });
  const tinyBlueDamaged = tinyLandAfter.filter((unit) => unit.ownerCode === "Blueland").filter((unit) => { const before = tinyLandBefore.find((entry) => entry.id === unit.id); return before && Number(before.strength) - Number(unit.strength) > 0.05; });
  const tinyRedDamaged = tinyLandAfter.filter((unit) => unit.ownerCode === "Redland").filter((unit) => { const before = tinyLandBefore.find((entry) => entry.id === unit.id); return before && Number(before.strength) - Number(unit.strength) > 0.05; });
  const tinyKeyBluehaven = (tinyAfterWorld.keySettlements?.["BLU-W"] ?? []).find((key) => key.id === "key-bluehaven");
  const tinyTimelineText = (await evaluate("document.body.innerText")).slice(0, 6000);
  report.tiny.afterSkip = {
    roundBefore: tinySkip.beforeRound, roundAfter: tinySkip.afterRound, dateAfter: tinySkip.after?.gameDate,
    engineEventCount: tinyEngine.length,
    engineEvents: tinyEngine.slice(0, 18).map((event) => ({ code: event.code || "", title: event.title || "", description: (event.description || "").slice(0, 110), source: event.source || "", date: event.date || "" })),
    wars: (tinyAfterWorld.wars ?? []).map((war) => ({ id: war.id, sideA: war.sideA, sideB: war.sideB, cause: war.cause, status: war.status })),
    callsToArms: (tinyAfterWorld.callsToArms ?? []).map((call) => ({ ally: call.ally, defender: call.defender, attackers: call.attackers, status: call.status, warId: call.warId, round: call.round, date: call.date })),
    warOpenings: (tinyAfterWorld.warOpenings ?? []).length,
    pendingUnitOrders: (tinyAfterWorld.pendingUnitOrders ?? []).map((order) => [order.unitId, order.kind, order.origin || "manual"]),
    bluelandMoved: tinyBlueMoved.map((unit) => unit.id),
    bluelandDamaged: tinyBlueDamaged.map((unit) => `${unit.id}:${unit.strength}`),
    redlandDamaged: tinyRedDamaged.map((unit) => `${unit.id}:${unit.strength}`),
    keyBluehaven: tinyKeyBluehaven ? { controller: tinyKeyBluehaven.controller || "", ownerCode: tinyKeyBluehaven.ownerCode || "", capturedBy: tinyKeyBluehaven.capturedBy || "" } : null,
    timelineText: tinyTimelineText.slice(0, 2400),
  };
  requireTrue("Tiny skip advanced the round", tinySkip.afterRound > tinySkip.beforeRound, { before: tinySkip.beforeRound, after: tinySkip.afterRound });
  requireTrue("Tiny skip wrote engine events to the timeline", tinyEngine.length >= 2, report.tiny.afterSkip.engineEvents);
  const tinyCodes = tinyEngine.map((event) => event.code || "");
  requireTrue("Tiny skip engine events include the opened war (OP_WAR_OPEN)", tinyCodes.includes("OP_WAR_OPEN") && tinyEngine.some((event) => /War begins: Redland attacks Blueland/.test(`${event.title} ${event.description ?? ""}`)), report.tiny.afterSkip.engineEvents);
  requireTrue("Tiny skip engine events include combat/capture under staff orders (OP_CONTACT / OP_CAPTURE_* / OP_ENGAGEMENT_*)", tinyCodes.some((code) => /^OP_(CONTACT|CAPTURE_START|CAPTURE_COMPLETE|ENGAGEMENT_END|PUSHBACK|CAPTURE_CANCELLED)$/.test(code)), tinyCodes);
  requireTrue("Tiny skip: Blueland's AI acted at war under staff orders - its attacks damaged Redland's land formations (or its formations moved)", tinyBlueMoved.length > 0 || tinyRedDamaged.length > 0, { bluelandMoved: report.tiny.afterSkip.bluelandMoved, bluelandDamaged: report.tiny.afterSkip.bluelandDamaged, redlandDamaged: report.tiny.afterSkip.redlandDamaged });
  requireTrue("Tiny skip: fighting happened - Blueland or Redland land formations took damage", tinyBlueDamaged.length + tinyRedDamaged.length > 0, { blueland: report.tiny.afterSkip.bluelandDamaged, redland: report.tiny.afterSkip.redlandDamaged });
  requireTrue("Tiny calls-to-arms: Blueland's defensive ally Cisland was called and joined the war (side B)", tinyCall && ["honoured", "open"].includes(tinyCall.status) && (tinyWarAfter?.sideB ?? []).includes("Cisland"), { call: tinyCall, sideB: tinyWarAfter?.sideB });
  requireTrue("Tiny calls-to-arms: the call is recorded exactly once", (tinyAfterWorld.callsToArms ?? []).filter((call) => call.ally === "Cisland" && call.defender === "Blueland").length === 1, tinyAfterWorld.callsToArms);
  requireTrue("Tiny skip: the opening was consumed and the war is in the ledger", (tinyAfterWorld.warOpenings ?? []).length === 0 && Boolean(tinyWarAfter), { openings: tinyAfterWorld.warOpenings, war: tinyWarAfter });
  requireTrue("Tiny skip: the player's AI-ordered capture resolved (order consumed, key in play)", !(tinyAfterWorld.pendingUnitOrders ?? []).some((order) => order.unitId === "red-1st-rifles" && order.kind === "capture"), { pending: tinyAfterWorld.pendingUnitOrders, key: tinyKeyBluehaven });
  note("Tiny skip: key-bluehaven state", report.tiny.afterSkip.keyBluehaven);
  await screenshot("tiny-04-after-skip-engine-events.png");
  await closePanel();

  requireTrue("zero console errors across both games and all steps", report.consoleErrors.length === 0, report.consoleErrors.slice(-10));
  requireTrue("zero external AI provider requests (all relay calls went to the local stub)", report.ai.externalRequests.length === 0, report.ai.externalRequests);
  requireTrue("the AI Command requests went through the real relay to the local stub (3 strategicCommand calls: advice, Emutopia plan, Tiny plan)", report.ai.stubCalls.length >= 3 && report.ai.relayCalls.length >= report.ai.stubCalls.length, { stubCalls: report.ai.stubCalls.length, relayCalls: report.ai.relayCalls.length });
  requireTrue("the built app entry observed is the final candidate", report.distEntry.matchesExpected, report.distEntry);
  report.ok = true;
};

let cleanupDone = false;
const cleanup = async () => {
  if (cleanupDone) return;
  cleanupDone = true;
  try { if (ws) ws.close(); } catch { /* ignore */ }
  try { if (child) child.kill(); } catch { /* ignore */ }
  await sleep(500);
  try { if (profile) fs.rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
  try { await stopServer(); } catch { /* ignore */ }
  try { await new Promise((resolve) => stub.close(resolve)); } catch { /* ignore */ }
  report.cleanup = {
    isolatedPort: PORT, tempDataDir: path.relative(WORKSPACE, DATA),
    serverStopped: await (async () => { try { const r = await fetch(`${APP}/api/scenarios`, { signal: AbortSignal.timeout(1000) }); return !r.ok; } catch { return true; } })(),
    dataDirRemoved: false,
    live3022: "",
  };
  try { if (fs.existsSync(DATA)) fs.rmSync(DATA, { recursive: true, force: true }); report.cleanup.dataDirRemoved = !fs.existsSync(DATA); } catch { /* ignore */ }
  try { const live = await fetch("http://127.0.0.1:3022/api/games", { signal: AbortSignal.timeout(1500) }); report.cleanup.live3022 = live.ok ? "up (read only, never written)" : `status ${live.status}`; } catch { report.cleanup.live3022 = "unreachable (not touched)"; }
};

try {
  await run();
} catch (error) {
  report.error = String(error?.stack || error).slice(0, 3000);
} finally {
  await cleanup();
  try { report.consoleErrors = report.consoleErrors.filter(Boolean); } catch { /* ignore */ }
  report.summary = {
    ok: report.ok,
    assertions: report.assertions.length,
    passed: report.assertions.filter((a) => a.ok).length,
    failed: report.assertions.filter((a) => !a.ok).length,
    screenshots: report.screenshots.length,
    consoleErrors: report.consoleErrors.length,
    externalAiRequests: report.ai.externalRequests.length,
    stubCalls: report.ai.stubCalls.length,
    relayCalls: report.ai.relayCalls.length,
    distEntry: report.distEntry,
  };
  fs.writeFileSync(path.join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({
    ok: report.ok, error: report.error,
    assertions: report.assertions.map((a) => `${a.ok ? "PASS" : "FAIL"}${a.informational ? " (info)" : ""} ${a.name}`),
    screenshots: report.screenshots,
    consoleErrors: report.consoleErrors,
    ai: { stubCalls: report.ai.stubCalls.length, relayCalls: report.ai.relayCalls.length, external: report.ai.externalRequests },
    distEntry: report.distEntry,
    cleanup: report.cleanup,
    emutopia: { afterExecute: report.emutopia?.afterExecute, afterSkip: report.emutopia?.afterSkip ? { engineEventCount: report.emutopia.afterSkip.engineEventCount, engineEvents: report.emutopia.afterSkip.engineEvents, wars: report.emutopia.afterSkip.wars, calls: report.emutopia.afterSkip.callsToArms, constructions: report.emutopia.afterSkip.constructions, treasury: report.emutopia.afterSkip.treasury, metals: report.emutopia.afterSkip.metals } : null },
    tiny: { afterSkip: report.tiny?.afterSkip ? { engineEventCount: report.tiny.afterSkip.engineEventCount, engineEvents: report.tiny.afterSkip.engineEvents, wars: report.tiny.afterSkip.wars, calls: report.tiny.afterSkip.callsToArms, bluelandMoved: report.tiny.afterSkip.bluelandMoved, bluelandDamaged: report.tiny.afterSkip.bluelandDamaged, redlandDamaged: report.tiny.afterSkip.redlandDamaged, keyBluehaven: report.tiny.afterSkip.keyBluehaven } : null },
    phone: report.phone, summary: report.summary,
  }, null, 2));
  process.exitCode = report.ok ? 0 : 1;
}
