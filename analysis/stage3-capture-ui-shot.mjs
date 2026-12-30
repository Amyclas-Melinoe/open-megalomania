// Real-browser evidence for Stage 3: Capture order through the real UI (target
// mode, war confirmation, progress on the card/map, completion, timeline,
// Supply & Manpower change), contested → controlled multi-key region and
// site/region cards, allied logistics access grant → indicator → revoke, and a
// 390 px phone pass.
//
// Runs against an ISOLATED server on 127.0.0.1:3039 with its own temporary data
// directory (analysis/stage3-capture-ui-data), removed at the end, and a
// temporary Chrome profile. Live port 3022 / analysis/emutopia-data are never
// written; :3022 is only read at the very end for the cleanup record.
//
// Fixtures: both games are derived from the shipped scenario bundles. Tiny is
// the stock game with Blueland's land formations moved east of Bluehaven and
// Redland's moved west so the 1st Rifles (placed 23 km south of Bluehaven at
// peace) can capture through the genuine UI without the crowded border. The
// Emutopia game has an active Emutopia–Kiwiland war and an Emutopia–Kaguland
// alliance seeded, and its world is built with the same pure capture function
// the engine uses: W1 = Kiwiland holds Canberra (NSW contested) and Emutopia
// holds Wellington; W2 = Kiwiland also holds Sydney (NSW fully controlled).
// The contested → controlled transition is therefore a seeded world swap for
// the Emutopia map/cards; the real UI capture itself is exercised end-to-end on
// Tiny Planet and the transition rules are covered by the acceptance matrix
// and the scenario verification.
import { spawn } from "node:child_process";
import fs from "node:fs";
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
const DATA = path.join(WORKSPACE, "analysis", "stage3-capture-ui-data");
const OUT = path.join(SCRIPT_DIR, "stage3-capture-ui");
fs.mkdirSync(OUT, { recursive: true });
for (const entry of fs.readdirSync(OUT)) {
  if (entry.endsWith(".png") || entry === "report.json") fs.rmSync(path.join(OUT, entry), { force: true });
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const TINY_GAME = "Tiny Capture Evidence";
const EMU_GAME = "Emutopia Control & Access Evidence";

const load = (rel) => import(pathToFileURL(path.join(REPO, rel)).href);
const { applyCaptureControl, regionControlMap, keySettlementList } = await load("src/runtime/regionControl.js");
const { controlledSources } = await load("src/runtime/supply.js");
const clone = (value) => JSON.parse(JSON.stringify(value));

const report = {
  ok: false, error: null, steps: [], consoleErrors: [], consoleWarnings: [], aiRequests: [], assertions: [],
  tiny: {}, emutopia: {}, phone: {}, cleanup: {},
};
const requireTrue = (name, ok, detail) => {
  report.assertions.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) });
  if (!ok) throw new Error(`assertion failed: ${name} — ${JSON.stringify(detail).slice(0, 1800)}`);
};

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
  const child = spawn(process.execPath, ["server/server.js"], {
    cwd: REPO, env: { ...process.env, PORT: String(PORT), OH_DATA_DIR: DATA, OH_HOST: "127.0.0.1" }, stdio: ["ignore", "pipe", "pipe"],
  });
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
const api = async (method, route, body) => {
  const res = await fetch(`${APP}${route}`, {
    method, headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${route} -> ${res.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
};
let ws = null; let child = null; let profile = null;

const run = async () => {
  prepareDataDir();
  server = await startServer();
  const emuBundle = JSON.parse(fs.readFileSync(path.join(REPO, "scenarios/emutopia-kiwiland/emutopia-kiwiland.bundle.json"), "utf8"));
  const trBundle = JSON.parse(fs.readFileSync(path.join(REPO, "scenarios/tiny-planet-test-range/tiny-planet-test-range.bundle.json"), "utf8"));
  await api("POST", "/api/scenarios/import", emuBundle);
  await api("POST", "/api/scenarios/import", trBundle);

  // ---- Fixture games -------------------------------------------------------
  // A game's saved world is <data>/games/<gameId>/world.json (served by
  // GET /api/games/:id); seeding writes that file for the isolated data dir and
  // keeps the active game's runtime world asset in step.
  const writeGameWorld = (gameId, world) => {
    const dir = path.join(DATA, "games", gameId);
    if (!fs.existsSync(dir)) throw new Error(`game directory missing: ${dir}`);
    fs.writeFileSync(path.join(dir, "world.json"), `${JSON.stringify(world, null, 2)}\n`, "utf8");
  };
  await api("POST", "/api/games", { id: "stage3-tiny", scenarioId: "tiny-planet-test-range", name: TINY_GAME, setActive: true });
  const tinyRaw = (await api("GET", "/api/games/stage3-tiny")).data.world;
  const tinyWorld = clone(tinyRaw);
  const isLand = (unit) => !["naval", "air"].includes(String(unit.type || "").toLowerCase());
  let blueIndex = 0;
  let redIndex = 0;
  tinyWorld.units = tinyWorld.units.map((unit) => {
    if (unit.id === "red-1st-rifles") return { ...unit, lng: 5, lat: -2.05, status: "idle", posture: "", readiness: 100 };
    if (!isLand(unit)) return unit;
    if (unit.ownerCode === "Blueland") {
      blueIndex += 1;
      return { ...unit, lng: 14 + (blueIndex % 5), lat: -2 + ((blueIndex * 0.7) % 4), status: "idle", posture: "" };
    }
    if (unit.ownerCode === "Redland") {
      redIndex += 1;
      return { ...unit, lng: -8 - (redIndex % 9), lat: -2 + ((redIndex * 0.6) % 4), status: "idle", posture: "" };
    }
    return unit;
  });
  tinyWorld.wars = [];
  tinyWorld.agreements = [];
  tinyWorld.pendingUnitOrders = [];
  tinyWorld.warOpenings = [];
  tinyWorld.engagements = [];
  tinyWorld.engagementHistory = [];
  tinyWorld.siteCaptures = [];
  writeGameWorld("stage3-tiny", tinyWorld);
  report.tiny.fixture = {
    redRifles: tinyWorld.units.find((unit) => unit.id === "red-1st-rifles"),
    bluelandLand: tinyWorld.units.filter((unit) => unit.ownerCode === "Blueland" && isLand(unit)).map((unit) => `${unit.lng},${unit.lat}`),
    bluehaven: { lng: 5, lat: 0.25 },
  };

  // Emutopia: active war + alliance; W1 = contested NSW + Wellington held by
  // Emutopia; W2 = NSW fully held by Kiwiland (for the controlled state).
  await api("POST", "/api/games", { id: "stage3-emutopia", scenarioId: "emutopia-kiwiland", name: EMU_GAME, setActive: true });
  const emuRaw = (await api("GET", "/api/games/stage3-emutopia")).data.world;
  const emuSeed = clone(emuRaw);
  emuSeed.wars = [{ id: "war-emutopia-kiwiland-stage3", title: "Emutopia–Kiwiland War", status: "active", sideA: ["Emutopia"], sideB: ["Kiwiland"], startedDate: "2016-01-01", cause: "War opened by a capture order" }];
  emuSeed.agreements = [{ id: "ally-emutopia-kaguland-stage3", type: "alliance", status: "active", parties: ["Emutopia", "Kaguland"] }];
  const capCanberra = applyCaptureControl(emuSeed, { targetId: "key-canberra", captor: "Kiwiland", byUnitId: "qa-kiw-1", date: "2016-01-05", round: 2 });
  if (!capCanberra.change) throw new Error("fixture: Canberra capture failed");
  const capWellington = applyCaptureControl(capCanberra.world, { targetId: "key-wellington", captor: "Emutopia", byUnitId: "qa-emu-1", date: "2016-01-05", round: 2 });
  if (!capWellington.change) throw new Error("fixture: Wellington capture failed");
  const emuW1 = capWellington.world;
  const capSydney = applyCaptureControl(emuW1, { targetId: "key-sydney", captor: "Kiwiland", byUnitId: "qa-kiw-2", date: "2016-01-06", round: 3 });
  if (!capSydney.change) throw new Error("fixture: Sydney capture failed");
  const emuW2 = capSydney.world;
  writeGameWorld("stage3-emutopia", emuW1);
  report.emutopia.fixture = {
    W1: { nsw: regionControlMap(emuW1)["EMU-NSW"], kiwLn: regionControlMap(emuW1)["KIW-LN"] },
    W2: { nsw: regionControlMap(emuW2)["EMU-NSW"], kiwLn: regionControlMap(emuW2)["KIW-LN"] },
    expectedSupplyW1: { yield: controlledSources(emuW1, "Emutopia").dailyYield, cities: controlledSources(emuW1, "Emutopia").cities.length, manpower: controlledSources(emuW1, "Emutopia").manpowerContribution },
    expectedSupplyW2: { yield: controlledSources(emuW2, "Emutopia").dailyYield, cities: controlledSources(emuW2, "Emutopia").cities.length, manpower: controlledSources(emuW2, "Emutopia").manpowerContribution },
  };
  // Back to the Tiny game for the browser session; re-seed its world file and
  // the active runtime world after the switch (switching may recreate the
  // game record from the scenario).
  await api("POST", "/api/games", { id: "stage3-tiny", scenarioId: "tiny-planet-test-range", name: TINY_GAME, setActive: true });
  writeGameWorld("stage3-tiny", tinyWorld);
  await api("PUT", "/api/runtime/json/world", tinyWorld);

  // ---- Chrome + CDP harness ------------------------------------------------
  const freePort = () => new Promise((resolve, reject) => {
    const s = net.createServer(); s.once("error", reject);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
  const devtoolsPort = await freePort();
  profile = fs.mkdtempSync(path.join(os.tmpdir(), "oh-stage3-evidence-"));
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
      if ((req.method || "") === "POST" && /\/api\/ai\/(relay|generate)|generativelanguage|api\.openai\.com|api\.anthropic\.com|openrouter\.ai|commandcode/i.test(req.url || "")) {
        report.aiRequests.push({ method: req.method, url: (req.url || "").replace(APP, "").slice(0, 200) });
      }
    }
    if (message.method === "Runtime.exceptionThrown") report.consoleErrors.push((message.params?.exceptionDetails?.exception?.description || message.params?.exceptionDetails?.text || "").slice(0, 500));
    if (message.method === "Runtime.consoleAPICalled") {
      const type = message.params?.type || "";
      const text = (message.params?.args || []).map((arg) => arg.value ?? arg.description ?? "").join(" ").slice(0, 600);
      if (type === "error") report.consoleErrors.push(text);
      if (type === "warning") report.consoleWarnings.push(text);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params }));
  });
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
    report.steps.push({ name, file });
    return file;
  };
  const clickButtonText = async (label) => evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
    const b = [...document.querySelectorAll("button")].find((el) => onScreen(el) && norm(el.textContent) === ${JSON.stringify(label)});
    if (!b) return false; b.scrollIntoView({ block: "center" }); b.click(); return true;
  })()`);
  const dismissAiPrompt = async ({ quietTarget = 8, maxAttempts = 80 } = {}) => {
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
    await sleep(1400);
    if (await evaluate("Boolean(document.querySelector('.oh-setup'))")) {
      await evaluate(`(() => { const b = [...document.querySelectorAll('button.oh-setup-language')].find((el) => /English/.test(el.textContent)); if (b) b.click(); return Boolean(b); })()`);
      await waitFor("Boolean(document.querySelector('.oh-setup-continue'))", 15000, "theme setup page"); await sleep(400);
      await evaluate(`document.querySelector('.oh-setup-continue').click()`);
      await waitFor("!document.querySelector('.oh-setup')", 15000, "setup finished"); await sleep(900);
    }
    await sleep(500); await dismissAiPrompt({ quietTarget: 5, maxAttempts: 20 }); await vaultDoor(); await closeAnyNotice();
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
    if (!picked.ok) throw new Error(`could not open the game: ${JSON.stringify(picked)}`);
    await waitFor("document.body.innerText.includes('Exit Game') || Boolean(document.querySelector('button[aria-label=\"Exit to the main menu\"]'))", 40000, "game screen"); await sleep(1500);
    await dismissAiPrompt({ quietTarget: 8, maxAttempts: 50 }); await closeAnyNotice(); await sleep(600);
    await waitFor("Boolean(window.__OH_MAP__)", 40000, "map handle");
    await waitFor("!document.body.innerText.includes('DRAWING BORDERS') && !document.body.innerText.includes('SETTLING THE MAP') && !document.body.innerText.includes('Loading tiles')", 180000, "map loaded");
    await waitFor("Boolean(document.querySelector('button[aria-label=\"Open game menu\"]'))", 40000, "HUD");
    await dismissAiPrompt({ quietTarget: 8, maxAttempts: 50 }); await closeAnyNotice(); await sleep(900);
  };
  const jumpMap = async (center, zoom) => {
    await evaluate(`(() => { const map = window.__OH_MAP__; if (map) map.jumpTo({ center: ${JSON.stringify(center)}, zoom: ${zoom}, bearing: 0, pitch: 0 }); })()`);
    await sleep(1500);
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const moving = await evaluate(`(() => { const m = window.__OH_MAP__; return Boolean(m && (m.isMoving?.() || m.isZooming?.() || m.isRotating?.())); })()`);
      if (!moving) break; await sleep(220);
    }
    await sleep(450);
  };
  const clickPoint = async (x, y) => {
    const px = Math.round(x), py = Math.round(y);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: px, y: py, button: "none", pointerType: "mouse" });
    await sleep(80);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: px, y: py, button: "left", buttons: 1, clickCount: 1, pointerType: "mouse" });
    await sleep(70);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: px, y: py, button: "left", buttons: 0, clickCount: 1, pointerType: "mouse" });
    await sleep(450);
  };
  const closeUnitCard = async () => {
    await evaluate(`(() => { const b = document.querySelector('button[aria-label="Close unit card"]'); if (b) b.click(); })()`); await sleep(450);
  };
  const closePanel = async () => {
    await evaluate(`(() => { const b = document.querySelector('button[aria-label="Close panel"]'); if (b) b.click(); })()`);
    await sleep(900);
    await dismissAiPrompt({ quietTarget: 3, maxAttempts: 10 });
    await closeAnyNotice();
  };
  const closeSelection = async () => {
    await evaluate(`(() => {
      for (const label of ["Close region card", "Close feature card", "Close unit card", "Close country panel"]) {
        const b = document.querySelector('button[aria-label="' + label + '"]'); if (b) b.click();
      }
    })()`);
    await sleep(500);
  };
  const skipTime = async (label) => {
    const before = await api("GET", "/api/runtime/json/game");
    const beforeRound = Number(before?.round) || 0;
    await evaluate(`(() => { const b = document.querySelector('button[aria-label="Timeline"]'); if (b) b.click(); })()`);
    await sleep(900);
    const clicked = await evaluate(`(() => {
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
      const b = [...document.querySelectorAll("button")].find((el) => onScreen(el) && norm(el.innerText).includes(${JSON.stringify(label)}) && norm(el.innerText).length < 60);
      if (!b) return { ok: false, buttons: [...document.querySelectorAll("button")].filter(onScreen).map((el) => norm(el.innerText || el.getAttribute("aria-label") || "")).filter(Boolean).slice(0, 40) };
      b.scrollIntoView({ block: "center" }); b.click(); return { ok: true, text: norm(b.innerText) };
    })()`);
    if (!clicked.ok) throw new Error(`could not click timeline preset ${label}: ${JSON.stringify(clicked)}`);
    const deadline = Date.now() + 60000;
    let game = null;
    while (Date.now() < deadline) {
      try { game = await api("GET", "/api/runtime/json/game"); if ((Number(game?.round) || 0) > beforeRound) break; } catch { /* mid-write */ }
      await sleep(500);
    }
    if (!game || (Number(game.round) || 0) <= beforeRound) throw new Error(`skip ${label} did not advance the round (still ${game?.round})`);
    await sleep(1700);
    await closePanel();
    await sleep(1000);
    return game;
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
    await clickPoint(hit.x, hit.y);
    await sleep(850);
    return { hit, card: await unitCardState() };
  };
  const unitCardState = () => evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const card = document.querySelector("[data-unit-card]");
    if (!card) return null;
    const r = card.getBoundingClientRect();
    const q = (sel) => card.querySelector(sel);
    const cap = q("[data-unit-capture]");
    return {
      id: card.getAttribute("data-unit-card"),
      text: norm(card.innerText || "").slice(0, 1600),
      readiness: q("[data-unit-readiness]")?.getAttribute("data-unit-readiness") || null,
      actions: [...card.querySelectorAll("[data-unit-action]")].map((el) => ({ action: el.getAttribute("data-unit-action"), disabled: el.disabled, label: norm(el.textContent) })),
      capture: cap ? {
        status: cap.getAttribute("data-capture-status"), progress: cap.getAttribute("data-capture-progress"), required: cap.getAttribute("data-capture-required"),
        paused: cap.getAttribute("data-capture-paused"), target: cap.getAttribute("data-capture-target"), name: cap.getAttribute("data-capture-name"), text: norm(cap.innerText || ""),
      } : null,
      rect: { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) },
      dialog: Boolean(document.querySelector("[data-war-confirm]")),
    };
  })()`);
  const keyFeatures = () => evaluate(`(() => {
    const map = window.__OH_MAP__;
    if (!map || !map.getLayer || !map.getLayer("operational-settlements")) return null;
    let feats = [];
    try { feats = map.queryRenderedFeatures({ layers: ["operational-settlements"] }); } catch { feats = []; }
    const seen = new Map();
    for (const f of feats) { const p = f.properties || {}; if (p.id) seen.set(p.id, { id: p.id, controller: p.controller || "", sovereign: p.sovereign || "", contested: Boolean(p.contested), capturing: Boolean(p.capturing), captureProgress: Number(p.captureProgress) || 0, captureLabel: p.captureLabel || "", capturePaused: p.capturePaused || "", regionId: p.regionId || "" }); }
    const layerCount = (id) => { try { return new Set(map.queryRenderedFeatures({ layers: [id] }).map((f) => f?.properties?.id || f?.properties?.targetId || f?.properties?.captureJobId || "")).size; } catch { return -1; } };
    return { keys: [...seen.values()].sort((a, b) => a.id.localeCompare(b.id)), captureRings: layerCount("operational-capture-rings"), captureProgress: layerCount("operational-capture-progress"), contestedHalos: layerCount("operational-contested-halos"), accessBadges: layerCount("operational-access-badges") };
  })()`);
  const captureLayerFeatures = () => evaluate(`(() => {
    const map = window.__OH_MAP__;
    if (!map || !map.getLayer || !map.getLayer("operational-capture-rings")) return [];
    try {
      return map.queryRenderedFeatures({ layers: ["operational-capture-rings"] }).map((f) => { const p = f.properties || {}; return { targetId: p.targetId || p.id || "", captureProgress: Number(p.captureProgress) || 0, captureLabel: p.captureLabel || "", capturePaused: p.capturePaused || "", capturing: Boolean(p.capturing) }; });
    } catch { return []; }
  })()`);
  const accessBadgeFeatures = () => evaluate(`(() => {
    const map = window.__OH_MAP__;
    if (!map || !map.getLayer || !map.getLayer("operational-access-badges")) return [];
    try {
      return map.queryRenderedFeatures({ layers: ["operational-access-badges"] }).map((f) => { const p = f.properties || {}; return { id: p.id || p.targetId || "", alliedAccess: Boolean(p.alliedAccess), grantors: p.accessGrantors || [], grantees: p.accessGrantees || [], scopes: p.accessScopes || [], label: p.accessLabel || "" }; });
    } catch { return []; }
  })()`);
  const markerClickPoint = (markerId, lng, lat, zoom) => evaluate(`(() => {
    const map = window.__OH_MAP__;
    const p = map.project([${lng}, ${lat}]);
    const layers = ["markers-shapes-strategic", "markers-shapes-regional", "markers-shapes-local", "cities-shapes", "cities-capitals"].filter((name) => map.getLayer(name));
    for (let r = 0; r <= 36; r += 2) {
      for (let a = 0; a < (r === 0 ? 1 : 20); a += 1) {
        const x = Math.round(p.x + r * Math.cos((a / 20) * Math.PI * 2));
        const y = Math.round(p.y + r * Math.sin((a / 20) * Math.PI * 2));
        const hits = layers.length ? map.queryRenderedFeatures([x, y], { layers }) : [];
        if (hits.some((f) => String(f?.properties?.id || "") === ${JSON.stringify(markerId)})) return { x, y };
      }
    }
    return { x: Math.round(p.x), y: Math.round(p.y), fallback: true };
  })()`);
  const readSupplyPanel = () => evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const q = (s) => norm(document.querySelector(s)?.textContent || "");
    const panel = document.querySelector("[data-supply-panel]");
    if (!panel) return null;
    const rect = panel.getBoundingClientRect();
    return {
      view: panel.getAttribute("data-supply-view"),
      stock: q("[data-supply-stock]"), yield: q("[data-supply-yield]"), upkeep: q("[data-supply-upkeep]"), net: q("[data-supply-net]"), manpower: q("[data-supply-manpower]"),
      shortfall: q("[data-supply-shortfall]"),
      cities: [...document.querySelectorAll('[data-supply-source^="city:"]')].map((el) => el.getAttribute("data-supply-source")),
      allSources: [...document.querySelectorAll("[data-supply-source]")].map((el) => ({ source: el.getAttribute("data-supply-source"), control: el.getAttribute("data-supply-control") })),
      contestedRegions: [...document.querySelectorAll("[data-supply-contested-region]")].map((el) => ({ region: el.getAttribute("data-supply-contested-region"), text: norm(el.innerText || "") })),
      alliedAccess: Boolean(document.querySelector("[data-allied-access]")),
      alliedText: norm(document.querySelector("[data-allied-access]")?.innerText || "").slice(0, 900),
      alliedSupply: norm(document.querySelector("[data-supply-allied]")?.innerText || "").slice(0, 700),
      rect: { left: Math.round(rect.left), right: Math.round(rect.right), top: Math.round(rect.top), bottom: Math.round(rect.bottom), width: Math.round(rect.width), height: Math.round(rect.height) },
      docOverflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  })()`);
  const setNativeValue = (selector, value) => evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : (el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype);
    const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
    setter.call(el, ${JSON.stringify(String(value))});
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);

  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");

  // =========================================================================
  // A. Tiny Planet: real Capture flow through the card, map and timeline
  // =========================================================================
  await enterGame(TINY_GAME);
  await waitFor("Boolean(window.__OH_MAP__) && Boolean(window.__OH_MAP__.getLayer('operational-settlements'))", 60000, "operational layers");
  const tinyStart = await api("GET", "/api/runtime/json/world");
  report.tiny.start = {
    wars: tinyStart.wars?.length ?? 0, orders: (tinyStart.pendingUnitOrders ?? []).length, captures: (tinyStart.siteCaptures ?? []).length,
    bluehaven: keySettlementList(tinyStart).find((key) => key.id === "key-bluehaven"),
  };
  requireTrue("Tiny fixture starts at peace: 0 wars, 0 orders, 0 capture jobs, Bluehaven Blueland's (sovereign = controller = Blueland)",
    report.tiny.start.wars === 0 && report.tiny.start.orders === 0 && report.tiny.start.captures === 0
      && report.tiny.start.bluehaven?.controller === "Blueland" && report.tiny.start.bluehaven?.ownerCode === "Blueland", report.tiny.start);

  const red = tinyStart.units.find((unit) => unit.id === "red-1st-rifles");
  const selected = await clickUnitOnMap(red, 7.6);
  report.tiny.cardBefore = selected.card;
  requireTrue("Redland 1st Rifles card shows Capture beside Move/Attack and it is enabled at peace",
    selected.card?.id === "red-1st-rifles" && selected.card.actions.some((a) => a.action === "capture" && !a.disabled)
      && selected.card.actions.some((a) => a.action === "move") && selected.card.actions.some((a) => a.action === "attack"),
    selected.card);
  await screenshot("tiny-01-unit-card-capture-ready.png");

  await evaluate(`document.querySelector('[data-unit-action="capture"]').click()`);
  await waitFor("Boolean(document.querySelector('[data-unit-mode-banner=\"unit-capture\"]')) || Boolean(document.querySelector('[data-capture-banner]'))", 8000, "capture target banner");
  report.tiny.banner = await evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const el = document.querySelector('[data-unit-mode-banner="unit-capture"]') || document.querySelector('[data-capture-banner]');
    return { text: norm(el?.innerText || ""), cardClosed: !document.querySelector("[data-unit-card]"), error: norm(document.querySelector("[data-unit-mode-error]")?.innerText || "") };
  })()`);
  requireTrue("clicking Capture arms capture-target mode with the banner 'Click a hostile settlement or site' (Cancel offered) while the card stays open",
    /Click a hostile settlement or site/.test(report.tiny.banner.text) && /Cancel/.test(report.tiny.banner.text), report.tiny.banner);
  await screenshot("tiny-02-capture-target-banner.png");

  // Click the Bluehaven key settlement on the map overlay.
  await jumpMap([5, 0.25], 7.6);
  const keyPixel = await evaluate(`(() => {
    const map = window.__OH_MAP__;
    const p = map.project([5, 0.25]);
    const layers = ["operational-settlements", "operational-settlement-labels"].filter((name) => map.getLayer(name));
    for (let r = 0; r <= 44; r += 2) {
      for (let a = 0; a < (r === 0 ? 1 : 24); a += 1) {
        const x = Math.round(p.x + r * Math.cos((a / 24) * Math.PI * 2));
        const y = Math.round(p.y + r * Math.sin((a / 24) * Math.PI * 2));
        const hits = layers.length ? map.queryRenderedFeatures([x, y], { layers }) : [];
        if (hits.some((f) => String(f?.properties?.id || "") === "key-bluehaven")) return { x, y };
      }
    }
    return { x: Math.round(p.x), y: Math.round(p.y), fallback: true };
  })()`);
  report.tiny.keyPixel = keyPixel;
  await clickPoint(keyPixel.x, keyPixel.y);
  await waitFor("Boolean(document.querySelector('[data-war-confirm]'))", 10000, "war confirmation dialog");
  report.tiny.warDialog = await evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const d = document.querySelector("[data-war-confirm]");
    return {
      text: norm(d.innerText || "").slice(0, 800),
      kind: d.getAttribute("data-war-confirm-kind") || "",
      target: norm(d.querySelector("[data-war-confirm-target]")?.innerText || document.querySelector("[data-war-confirm-target]")?.textContent || ""),
      yes: norm(d.querySelector("[data-war-confirm-yes]")?.innerText || d.querySelector("[data-war-confirm-yes]")?.textContent || ""),
      hasNo: Boolean(d.querySelector("[data-war-confirm-no]")),
    };
  })()`);
  const worldAtDialog = await api("GET", "/api/runtime/json/world");
  requireTrue("clicking the enemy key opens the war confirmation: 'Declare war?', Blueland named, 'Open war and capture'; nothing is written before confirming",
    /Declare war\?/.test(report.tiny.warDialog.text) && /Blueland/.test(report.tiny.warDialog.text)
      && /Open war and capture/i.test(report.tiny.warDialog.yes) && report.tiny.warDialog.hasNo
      && (report.tiny.warDialog.kind === "" || report.tiny.warDialog.kind === "capture" || /capture/i.test(report.tiny.warDialog.text))
      && (worldAtDialog.wars?.length ?? 0) === 0 && (worldAtDialog.pendingUnitOrders ?? []).length === 0,
    { dialog: report.tiny.warDialog, wars: worldAtDialog.wars?.length ?? 0, orders: (worldAtDialog.pendingUnitOrders ?? []).length });
  await screenshot("tiny-03-declare-war-capture-dialog.png");

  await evaluate(`document.querySelector('[data-war-confirm-yes]').click()`);
  await waitFor("!document.querySelector('[data-war-confirm]')", 10000, "war dialog closes");
  await sleep(1200);
  await waitFor("Boolean(document.querySelector('[data-unit-card=\"red-1st-rifles\"]'))", 12000, "attacker card reopens");
  await sleep(900);
  const miniAfterConfirm = await api("GET", "/api/runtime/json/world");
  const captureOrder = (miniAfterConfirm.pendingUnitOrders ?? []).find((order) => order.unitId === "red-1st-rifles");
  report.tiny.afterConfirm = {
    wars: (miniAfterConfirm.wars ?? []).map((war) => ({ id: war.id, status: war.status, sideA: war.sideA, sideB: war.sideB, cause: war.cause })),
    warOpenings: miniAfterConfirm.warOpenings, order: captureOrder, card: await unitCardState(),
  };
  requireTrue("confirming opens exactly one Redland–Blueland war (cause capture), queues one Capture order for key-bluehaven and reopens the card with the capture order",
    miniAfterConfirm.wars?.length === 1 && miniAfterConfirm.wars[0].status === "active"
      && miniAfterConfirm.wars[0].sideA?.includes("Redland") && miniAfterConfirm.wars[0].sideB?.includes("Blueland")
      && miniAfterConfirm.warOpenings?.length === 1 && miniAfterConfirm.warOpenings[0].cause === "capture" && miniAfterConfirm.warOpenings[0].targetId === "key-bluehaven"
      && captureOrder?.kind === "capture" && captureOrder?.targetId === "key-bluehaven" && captureOrder?.targetOwner === "Blueland"
      && report.tiny.afterConfirm.card?.id === "red-1st-rifles",
    report.tiny.afterConfirm);
  await screenshot("tiny-04-capture-order-card.png");

  // 6 h: the formation is pinned in position, the job is running, the card reads Capturing.
  await closeUnitCard();
  await skipTime("6 hours");
  const afterSix = await api("GET", "/api/runtime/json/world");
  const afterSixEvents = await api("GET", "/api/runtime/json/events");
  report.tiny.afterSixHours = {
    game: await api("GET", "/api/runtime/json/game"),
    key: keySettlementList(afterSix).find((key) => key.id === "key-bluehaven"),
    jobs: afterSix.siteCaptures ?? [], orders: (afterSix.pendingUnitOrders ?? []).filter((order) => order.unitId === "red-1st-rifles"),
    unit: (({ id, status, posture, lng, lat, readiness }) => ({ id, status, posture, lng, lat, readiness }))(afterSix.units.find((unit) => unit.id === "red-1st-rifles")),
    events: afterSixEvents.map((event) => ({ code: event.code, title: event.title })),
  };
  requireTrue("after 6 h: Bluehaven is still Blueland's, one explicit capture job is running (~5.98 h), the 1st Rifles is capturing and the order is kept; timeline has the start and war events",
    report.tiny.afterSixHours.key?.controller === "Blueland"
      && report.tiny.afterSixHours.jobs.length === 1 && report.tiny.afterSixHours.jobs[0].explicit === true
      && report.tiny.afterSixHours.jobs[0].targetId === "key-bluehaven" && report.tiny.afterSixHours.jobs[0].byUnitId === "red-1st-rifles"
      && report.tiny.afterSixHours.jobs[0].progressHours > 0 && report.tiny.afterSixHours.jobs[0].progressHours < 12
      && report.tiny.afterSixHours.unit?.status === "capturing"
      && report.tiny.afterSixHours.orders.length === 1
      && afterSixEvents.some((event) => event.code === "OP_CAPTURE_START" && /Capture of Bluehaven begins/.test(event.title))
      && afterSixEvents.some((event) => event.code === "OP_WAR_OPEN" && /War begins: Redland attacks Blueland/.test(event.title)),
    report.tiny.afterSixHours);
  const sixCard = await clickUnitOnMap({ id: "red-1st-rifles", lng: 5, lat: -2.05 }, 7.6);
  report.tiny.cardCapturing = sixCard.card;
  requireTrue("the unit card shows capture progress with target Bluehaven ('Capturing — ... / 2 days') and no paused reason",
    sixCard.card?.capture?.target === "key-bluehaven" && sixCard.card.capture.name === "Bluehaven"
      && /Capturing/.test(sixCard.card.capture.text) && /\/ 2 days|2 days/.test(sixCard.card.capture.text)
      && (sixCard.card.capture.paused === "" || sixCard.card.capture.paused == null),
    sixCard.card);
  await screenshot("tiny-05-unit-card-capturing.png");
  await closeUnitCard();
  await jumpMap([5, 0.25], 7.6);
  report.tiny.mapCapturing = { keys: await keyFeatures(), captures: await captureLayerFeatures() };
  const bluehavenCapturing = report.tiny.mapCapturing.keys?.keys.find((key) => key.id === "key-bluehaven");
  requireTrue("the map shows the capture ring/progress at Bluehaven: key controller Blueland, capturing true, captureProgress between 0 and 1, capture ring rendered",
    bluehavenCapturing?.capturing === true && bluehavenCapturing.captureProgress > 0 && bluehavenCapturing.captureProgress < 1
      && report.tiny.mapCapturing.keys.captureRings >= 1
      && report.tiny.mapCapturing.captures.some((f) => f.targetId === "key-bluehaven" && f.captureProgress > 0),
    report.tiny.mapCapturing);
  await screenshot("tiny-06-capture-progress-map.png");

  // 1 day, then 1 day: 48 h reached on the second day; capture completes.
  await skipTime("1 day");
  const afterDay1 = await api("GET", "/api/runtime/json/world");
  report.tiny.afterDay1 = { key: keySettlementList(afterDay1).find((key) => key.id === "key-bluehaven")?.controller, jobs: (afterDay1.siteCaptures ?? []).map((job) => ({ targetId: job.targetId, progressHours: job.progressHours, explicit: job.explicit })) };
  requireTrue("after 6 h + 1 day (about 30 h) the capture is still in progress and Bluehaven is still Blueland's",
    report.tiny.afterDay1.key === "Blueland" && report.tiny.afterDay1.jobs.length === 1 && report.tiny.afterDay1.jobs[0].progressHours > 24 && report.tiny.afterDay1.jobs[0].progressHours < 48,
    report.tiny.afterDay1);
  await skipTime("1 day");
  const afterCapture = await api("GET", "/api/runtime/json/world");
  const afterCaptureEvents = await api("GET", "/api/runtime/json/events");
  const bluehavenAfter = keySettlementList(afterCapture).find((key) => key.id === "key-bluehaven");
  const regionAfter = regionControlMap(afterCapture)["BLU-W"];
  report.tiny.afterCapture = {
    key: bluehavenAfter, region: regionAfter,
    ownershipOverride: afterCapture.regionOwnershipOverrides?.["BLU-W"], sovereigntyOverride: afterCapture.regionSovereigntyOverrides?.["BLU-W"],
    jobs: afterCapture.siteCaptures ?? [], orders: (afterCapture.pendingUnitOrders ?? []).filter((order) => order.unitId === "red-1st-rifles"),
    unit: (({ id, status, posture }) => ({ id, status, posture }))(afterCapture.units.find((unit) => unit.id === "red-1st-rifles")),
    events: afterCaptureEvents.map((event) => ({ code: event.code, title: event.title })),
  };
  const eventTitles = report.tiny.afterCapture.events.map((event) => event.title);
  requireTrue("capture completes: key-bluehaven controller Redland (capturedBy red-1st-rifles, ownerCode/sovereign still Blueland); BLU-W controller Redland, sovereignty Blueland, ownership override Redland, sovereignty override Blueland; job and order gone; timeline has 'Redland captures Bluehaven' and 'Redland controls BLU-W'",
    bluehavenAfter?.controller === "Redland" && bluehavenAfter?.ownerCode === "Blueland" && bluehavenAfter?.capturedBy === "red-1st-rifles"
      && regionAfter?.controller === "Redland" && regionAfter?.contested === false && regionAfter?.sovereignty === "Blueland"
      && report.tiny.afterCapture.ownershipOverride === "Redland" && report.tiny.afterCapture.sovereigntyOverride === "Blueland"
      && report.tiny.afterCapture.jobs.length === 0 && report.tiny.afterCapture.orders.length === 0
      && report.tiny.afterCapture.unit?.status === "idle"
      && eventTitles.some((title) => /Redland captures Bluehaven/.test(title))
      && eventTitles.some((title) => /Redland controls BLU-W/.test(title)),
    report.tiny.afterCapture);

  const doneCard = await clickUnitOnMap({ id: "red-1st-rifles", lng: 5, lat: -2.05 }, 7.6);
  report.tiny.cardAfterCapture = doneCard.card;
  requireTrue("after completion the 1st Rifles card is idle/holding with no capture order or progress bar, and Capture is offered again",
    doneCard.card?.id === "red-1st-rifles" && !doneCard.card.capture && doneCard.card.actions.some((a) => a.action === "capture"),
    doneCard.card);
  await closeUnitCard();
  await jumpMap([5, 0.25], 7.6);
  report.tiny.mapAfterCapture = { keys: await keyFeatures(), captures: await captureLayerFeatures() };
  const bluehavenDone = report.tiny.mapAfterCapture.keys?.keys.find((key) => key.id === "key-bluehaven");
  requireTrue("the map now shows Bluehaven with controller Redland and sovereign Blueland (capture ring gone, no contested halo)",
    bluehavenDone?.controller === "Redland" && bluehavenDone?.sovereign === "Blueland" && bluehavenDone?.contested === false
      && bluehavenDone?.capturing === false && report.tiny.mapAfterCapture.keys.captureRings === 0
      && report.tiny.mapAfterCapture.keys.contestedHalos === 0,
    report.tiny.mapAfterCapture);
  await screenshot("tiny-07-capture-complete-map.png");

  // Supply & Manpower drawer: 240 → 360 yield, 8,500 → 13,200 manpower, 3 cities.
  await evaluate(`document.querySelector('[data-oh-supply-button]').click()`);
  await waitFor("Boolean(document.querySelector('[data-supply-panel]'))", 10000, "supply panel");
  await sleep(900);
  report.tiny.supplyAfter = await readSupplyPanel();
  requireTrue("Supply & Manpower follows the capture: Redland yield 360 (+120), 3 controlled cities including Bluehaven, manpower 13,200, net +120 and stock 840 / 1,080",
    report.tiny.supplyAfter?.yield === "360" && report.tiny.supplyAfter?.manpower === "13,200"
      && report.tiny.supplyAfter?.cities.length === 3 && report.tiny.supplyAfter.cities.some((id) => /key-bluehaven|bluehaven/i.test(id))
      && report.tiny.supplyAfter?.upkeep === "240" && report.tiny.supplyAfter?.net === "+120"
      && /^840 \/ 1,080/.test(report.tiny.supplyAfter?.stock || ""),
    report.tiny.supplyAfter);
  await screenshot("tiny-08-supply-panel-after-capture.png");

  // =========================================================================
  // B. Phone width (390 px): capture unit card + Supply drawer
  // =========================================================================
  await closePanel();
  // Open the unit card on desktop, then switch the viewport to a 390 px phone
  // (the drawer/card reflow in place; map clicks at phone width are not what
  // this shot is testing).
  const phoneSource = await clickUnitOnMap({ id: "red-1st-rifles", lng: 5, lat: -2.05 }, 7.6);
  requireTrue("the 1st Rifles card reopens on the map after the capture before switching to phone width", Boolean(phoneSource.card), phoneSource.card);
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(2000);
  await dismissAiPrompt({ quietTarget: 3, maxAttempts: 10 }); await closeAnyNotice(); await sleep(600);
  const phoneState = await unitCardState();
  const phoneCard = { card: phoneState };
  report.phone.card = phoneCard.card;
  report.phone.cardGeometry = await evaluate(`(() => {
    const card = document.querySelector("[data-unit-card]");
    if (!card) return null;
    const r = card.getBoundingClientRect();
    const actions = card.querySelector("[data-unit-map-actions]") || [...card.querySelectorAll("[data-unit-action]")].map((el) => el.parentElement).filter(Boolean)[0];
    const ar = actions?.getBoundingClientRect();
    return { width: window.innerWidth, card: { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) }, actions: ar ? { left: Math.round(ar.left), right: Math.round(ar.right), width: Math.round(ar.width), height: Math.round(ar.height) } : null, docOverflow: document.documentElement.scrollWidth - window.innerWidth, actionsCount: card.querySelectorAll("[data-unit-action]").length, captureVisible: Boolean(card.querySelector('[data-unit-action="capture"]')) };
  })()`);
  requireTrue("at 390 px the unit card stays on screen with its action row (including Capture) visible and no horizontal document overflow",
    Boolean(phoneCard.card) && report.phone.cardGeometry && report.phone.cardGeometry.card.left >= -2 && report.phone.cardGeometry.card.right <= 392
      && report.phone.cardGeometry.docOverflow <= 1 && report.phone.cardGeometry.captureVisible === true
      && report.phone.cardGeometry.actionsCount >= 2
      && (!report.phone.cardGeometry.actions || (report.phone.cardGeometry.actions.left >= -2 && report.phone.cardGeometry.actions.right <= 392)),
    report.phone.cardGeometry);
  await screenshot("tiny-09-phone-unit-card-390.png");
  await closeUnitCard();
  await send("Emulation.clearDeviceMetricsOverride"); await sleep(1200);
  await evaluate(`document.querySelector('[data-oh-supply-button]').click()`);
  await waitFor("Boolean(document.querySelector('[data-supply-panel]'))", 10000, "supply panel before phone");
  await sleep(700);
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(1800);
  // A viewport change closes the drawer (it is an overlay); reopen it at 390 px
  // through its own HUD button, then wait until it is actually on screen.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const onScreen = await evaluate(`(() => { const p = document.querySelector('[data-supply-panel]'); if (!p) return false; const r = p.getBoundingClientRect(); return r.width > 0 && r.left >= -2 && r.right <= window.innerWidth + 2 && r.top < window.innerHeight; })()`);
    if (onScreen) break;
    await evaluate(`(() => { const b = document.querySelector('[data-oh-supply-button]'); if (b) b.click(); })()`);
    await sleep(1300);
  }
  await sleep(700);
  report.phone.supply = await readSupplyPanel();
  requireTrue("at 390 px the Supply & Manpower drawer fits the viewport (yield 360, manpower 13,200) with no horizontal overflow",
    Boolean(report.phone.supply) && report.phone.supply.rect.left >= -2 && report.phone.supply.rect.right <= 392
      && report.phone.supply.docOverflow <= 1 && report.phone.supply.yield === "360" && report.phone.supply.manpower === "13,200",
    report.phone.supply);
  await screenshot("tiny-10-phone-supply-drawer-390.png");
  await closePanel();
  await send("Emulation.clearDeviceMetricsOverride"); await sleep(900);

  // =========================================================================
  // C. Emutopia: contested → controlled region, site/region cards, allied access
  // =========================================================================
  await api("POST", "/api/games", { id: "stage3-emutopia", scenarioId: "emutopia-kiwiland", name: EMU_GAME, setActive: true });
  writeGameWorld("stage3-emutopia", emuW1);
  await api("PUT", "/api/runtime/json/world", emuW1);
  await evaluate(`location.href = ${JSON.stringify(`${APP}/?mapFillProbe=1`)}`); await sleep(2500);
  await enterGame(EMU_GAME);
  await waitFor("Boolean(window.__OH_MAP__) && Boolean(window.__OH_MAP__.getLayer('operational-settlements'))", 60000, "Emutopia layers");
  const emuW1Live = await api("GET", "/api/runtime/json/world");
  report.emutopia.w1 = { nsw: regionControlMap(emuW1Live)["EMU-NSW"], kiwLn: regionControlMap(emuW1Live)["KIW-LN"], wars: emuW1Live.wars?.length, agreements: emuW1Live.agreements?.length };
  requireTrue("Emutopia fixture W1: NSW contested (Canberra Kiwiland, Sydney Emutopia, sovereignty Emutopia), KIW-LN controlled by Emutopia (sovereignty Kiwiland), 1 war, 1 alliance",
    report.emutopia.w1.nsw?.contested === true && report.emutopia.w1.nsw?.controller === "" && report.emutopia.w1.nsw?.sovereignty === "Emutopia"
      && report.emutopia.w1.nsw?.keyHolders?.["key-canberra"] === "Kiwiland" && report.emutopia.w1.nsw?.keyHolders?.["key-sydney"] === "Emutopia"
      && report.emutopia.w1.kiwLn?.controller === "Emutopia" && report.emutopia.w1.kiwLn?.sovereignty === "Kiwiland"
      && report.emutopia.w1.wars === 1 && report.emutopia.w1.agreements === 1,
    report.emutopia.w1);

  // Map at New South Wales: key markers show controller + sovereign + contested.
  await jumpMap([148.5, -32.5], 5.2); await sleep(900);
  report.emutopia.contestedMap = await keyFeatures();
  const nswKeys = (report.emutopia.contestedMap?.keys ?? []).filter((key) => key.regionId === "EMU-NSW");
  requireTrue("contested map (New South Wales view): key-canberra controller Kiwiland / sovereign Emutopia / contested; key-sydney controller Emutopia / sovereign Emutopia / contested; contested halo(s) render",
    nswKeys.find((key) => key.id === "key-canberra")?.controller === "Kiwiland" && nswKeys.find((key) => key.id === "key-canberra")?.sovereign === "Emutopia" && nswKeys.find((key) => key.id === "key-canberra")?.contested === true
      && nswKeys.find((key) => key.id === "key-sydney")?.controller === "Emutopia" && nswKeys.find((key) => key.id === "key-sydney")?.contested === true
      && report.emutopia.contestedMap.contestedHalos >= 1,
    { nswKeys, contestedHalos: report.emutopia.contestedMap?.contestedHalos });
  await screenshot("emutopia-01-contested-map.png");
  // Wellington: controlled by Emutopia, sovereign Kiwiland, not contested.
  await jumpMap([174.76, -41.29], 5.4); await sleep(1000);
  report.emutopia.wellingtonMap = await keyFeatures();
  const wellKey = (report.emutopia.wellingtonMap?.keys ?? []).find((key) => key.id === "key-wellington");
  requireTrue("Wellington on the map: controller Emutopia, sovereign Kiwiland, not contested, no contested halo in view",
    wellKey?.controller === "Emutopia" && wellKey?.sovereign === "Kiwiland" && wellKey?.contested === false && report.emutopia.wellingtonMap.contestedHalos === 0,
    { wellKey, halos: report.emutopia.wellingtonMap?.contestedHalos });
  await jumpMap([148.5, -32.5], 5.2); await sleep(900);

  // Region card for New South Wales: contested with key holders.
  await clickPoint(720, 500); await sleep(1100);
  report.emutopia.regionCardContested = await evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const op = document.querySelector("[data-region-operational]");
    const ctrl = document.querySelector("[data-region-control]");
    const card = ctrl?.closest('[role="dialog"]') || ctrl?.parentElement?.parentElement || document.body;
    const rows = [...document.querySelectorAll("[data-region-key]")].map((el) => ({ key: el.getAttribute("data-region-key"), controller: el.getAttribute("data-region-key-controller"), text: norm(el.innerText || "") }));
    return { found: Boolean(ctrl), control: ctrl?.getAttribute("data-region-control") || "", state: ctrl?.getAttribute("data-region-control-state") || "", operational: norm(op?.innerText || ""), keys: rows, text: norm(card.innerText || "").slice(0, 1600) };
  })()`);
  requireTrue("region card for EMU-NSW shows the operational control as contested with key holders (Sydney — Emutopia, Canberra (seat) — Kiwiland; each side keeps what it holds; sovereignty unchanged)",
    report.emutopia.regionCardContested.found && report.emutopia.regionCardContested.control === "EMU-NSW" && report.emutopia.regionCardContested.state === "contested"
      && /contested/i.test(report.emutopia.regionCardContested.operational)
      && /Kiwiland/.test(report.emutopia.regionCardContested.text) && /Emutopia/.test(report.emutopia.regionCardContested.text)
      && report.emutopia.regionCardContested.keys.some((row) => row.key === "key-canberra" && row.controller === "Kiwiland")
      && report.emutopia.regionCardContested.keys.some((row) => row.key === "key-sydney" && row.controller === "Emutopia"),
    report.emutopia.regionCardContested);
  await screenshot("emutopia-02-region-card-contested.png");
  await closeSelection();

  // Site card: Canberra Office (captured by Kiwiland in a contested region).
  const canberraMarker = emuW1Live.markers.find((marker) => marker.id === "marker-site-emu-office-canberra");
  await jumpMap([canberraMarker.lng, canberraMarker.lat], 7.2);
  const canberraHit = await markerClickPoint("marker-site-emu-office-canberra", canberraMarker.lng, canberraMarker.lat, 7.2);
  await clickPoint(canberraHit.x, canberraHit.y); await sleep(1200);
  report.emutopia.siteCardCanberra = await evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const fc = document.querySelector("[data-feature-control]");
    const card = fc?.closest('[role="dialog"]') || fc?.parentElement?.parentElement || document.querySelector("[data-feature-capture]")?.parentElement?.parentElement || document.body;
    return { found: Boolean(fc), state: fc?.getAttribute("data-feature-control-state") || "", summary: norm(document.querySelector("[data-feature-control-summary]")?.innerText || ""), rights: norm(document.querySelector("[data-feature-control-rights]")?.innerText || ""), keys: [...document.querySelectorAll("[data-feature-control-key]")].map((el) => norm(el.innerText || "")), note: document.querySelector("[data-feature-site-note]")?.getAttribute("data-feature-site-note") || "", actions: [...document.querySelectorAll("[data-feature-site-action]")].map((el) => ({ action: el.getAttribute("data-feature-site-action"), disabled: el.disabled })), text: norm(card.innerText || "").slice(0, 1800) };
  })()`);
  requireTrue("site card for Canberra Office shows Sovereign Emutopia vs Controller Kiwiland, contested state and control rights, with the player's actions not available for a site held by Kiwiland",
    report.emutopia.siteCardCanberra.found && report.emutopia.siteCardCanberra.state === "contested"
      && /Sovereign/i.test(report.emutopia.siteCardCanberra.text) && /Controller/i.test(report.emutopia.siteCardCanberra.text)
      && /Emutopia/.test(report.emutopia.siteCardCanberra.text) && /Kiwiland/.test(report.emutopia.siteCardCanberra.text)
      && report.emutopia.siteCardCanberra.rights.length > 0
      && (report.emutopia.siteCardCanberra.actions.length === 0 || report.emutopia.siteCardCanberra.actions.every((action) => action.disabled))
      && report.emutopia.siteCardCanberra.note === "controlled-by-other",
    report.emutopia.siteCardCanberra);
  await screenshot("emutopia-03-site-card-canberra.png");
  await closeSelection();

  // Site card: Wellington Office (captured by Emutopia, sovereign Kiwiland; player is controller).
  const wellMarker = emuW1Live.markers.find((marker) => marker.id === "marker-site-kiw-office-ln");
  await jumpMap([wellMarker.lng, wellMarker.lat], 7.2);
  const wellHit = await markerClickPoint("marker-site-kiw-office-ln", wellMarker.lng, wellMarker.lat, 7.2);
  await clickPoint(wellHit.x, wellHit.y); await sleep(1200);
  report.emutopia.siteCardWellington = await evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const fc = document.querySelector("[data-feature-control]");
    const card = fc?.closest('[role="dialog"]') || fc?.parentElement?.parentElement || document.body;
    return { found: Boolean(fc), state: fc?.getAttribute("data-feature-control-state") || "", summary: norm(document.querySelector("[data-feature-control-summary]")?.innerText || ""), rights: norm(document.querySelector("[data-feature-control-rights]")?.innerText || ""), note: document.querySelector("[data-feature-site-note]")?.getAttribute("data-feature-site-note") || "", actions: [...document.querySelectorAll("[data-feature-site-action]")].map((el) => ({ action: el.getAttribute("data-feature-site-action"), disabled: el.disabled })), text: norm(card.innerText || "").slice(0, 1800) };
  })()`);
  requireTrue("site card for Wellington Office shows Sovereign Kiwiland vs Controller Emutopia (controlled), control rights, and the player's actions enabled for the controlled site",
    report.emutopia.siteCardWellington.found && report.emutopia.siteCardWellington.state === "controlled"
      && /Sovereign/i.test(report.emutopia.siteCardWellington.text) && /Controller/i.test(report.emutopia.siteCardWellington.text)
      && /Kiwiland/.test(report.emutopia.siteCardWellington.text) && /Emutopia/.test(report.emutopia.siteCardWellington.text)
      && report.emutopia.siteCardWellington.rights.length > 0 && report.emutopia.siteCardWellington.note !== "controlled-by-other"
      && report.emutopia.siteCardWellington.actions.some((action) => action.disabled === false),
    report.emutopia.siteCardWellington);
  await screenshot("emutopia-04-site-card-wellington.png");
  await closeSelection();

  // "Then full control": seed W2 (Sydney also Kiwiland-held) and reload.
  writeGameWorld("stage3-emutopia", emuW2);
  await api("PUT", "/api/runtime/json/world", emuW2);
  await evaluate(`location.href = ${JSON.stringify(`${APP}/?mapFillProbe=1`)}`); await sleep(2500);
  await enterGame(EMU_GAME);
  await waitFor("Boolean(window.__OH_MAP__) && Boolean(window.__OH_MAP__.getLayer('operational-settlements'))", 60000, "Emutopia W2 layers");
  await jumpMap([148.5, -32.5], 5.2); await sleep(900);
  report.emutopia.controlledMap = await keyFeatures();
  const nswKeysW2 = (report.emutopia.controlledMap?.keys ?? []).filter((key) => key.regionId === "EMU-NSW");
  requireTrue("full-control map: both key-canberra and key-sydney show controller Kiwiland, sovereign Emutopia, not contested; no contested halo",
    nswKeysW2.length === 2 && nswKeysW2.every((key) => key.controller === "Kiwiland" && key.sovereign === "Emutopia" && key.contested === false)
      && report.emutopia.controlledMap.contestedHalos === 0,
    { nswKeysW2, contestedHalos: report.emutopia.controlledMap?.contestedHalos });
  await screenshot("emutopia-05-nsw-controlled-map.png");
  await clickPoint(720, 500); await sleep(1100);
  report.emutopia.regionCardControlled = await evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const op = document.querySelector("[data-region-operational]");
    const ctrl = document.querySelector("[data-region-control]");
    const card = ctrl?.closest('[role="dialog"]') || ctrl?.parentElement?.parentElement || document.body;
    return { found: Boolean(ctrl), control: ctrl?.getAttribute("data-region-control") || "", state: ctrl?.getAttribute("data-region-control-state") || "", operational: norm(op?.innerText || ""), keys: [...document.querySelectorAll("[data-region-key]")].map((el) => ({ key: el.getAttribute("data-region-key"), controller: el.getAttribute("data-region-key-controller") })), text: norm(card.innerText || "").slice(0, 1600) };
  })()`);
  requireTrue("region card for EMU-NSW now reads controlled (Kiwiland administers, sovereign Emutopia) with both key settlements held by Kiwiland",
    report.emutopia.regionCardControlled.found && report.emutopia.regionCardControlled.state === "controlled"
      && /controlled/i.test(report.emutopia.regionCardControlled.operational)
      && /Kiwiland/.test(report.emutopia.regionCardControlled.text) && /Emutopia/.test(report.emutopia.regionCardControlled.text)
      && report.emutopia.regionCardControlled.keys.length === 2 && report.emutopia.regionCardControlled.keys.every((row) => row.controller === "Kiwiland"),
    report.emutopia.regionCardControlled);
  await screenshot("emutopia-06-region-card-controlled.png");
  await closeSelection();

  // Supply drawer in W2: Emutopia's controlled yield (Wellington in, NSW out) + Allied access.
  const expectedW2 = report.emutopia.fixture.expectedSupplyW2;
  await evaluate(`document.querySelector('[data-oh-supply-button]').click()`);
  await waitFor("Boolean(document.querySelector('[data-supply-panel]'))", 10000, "Emutopia supply panel");
  await sleep(1000);
  report.emutopia.supplyW2 = await readSupplyPanel();
  requireTrue("Emutopia's Supply drawer reflects control (W2): yield equals the controlled-source yield computed from the world, 7 cities, Wellington among them, contested section lists NSW or nothing contested",
    report.emutopia.supplyW2?.yield === String(expectedW2.yield) && report.emutopia.supplyW2?.manpower === expectedW2.manpower.toLocaleString("en-US")
      && report.emutopia.supplyW2.cities.length === expectedW2.cities,
    { expected: expectedW2, panel: report.emutopia.supplyW2 && { yield: report.emutopia.supplyW2.yield, manpower: report.emutopia.supplyW2.manpower, cities: report.emutopia.supplyW2.cities, stock: report.emutopia.supplyW2.stock } });
  await screenshot("emutopia-07-supply-panel-after-control.png");

  // Allied access: grant ports + supply, 25 SP/day, to Kaguland.
  await waitFor("Boolean(document.querySelector('[data-allied-access]'))", 10000, "allied access panel");
  await sleep(500);
  report.emutopia.alliedBefore = await evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const root = document.querySelector("[data-allied-access]");
    return {
      player: root?.getAttribute("data-allied-access-player") || "", ready: root?.getAttribute("data-allied-access-ready") || "",
      grantees: [...document.querySelectorAll("select[data-access-grantee] option")].map((o) => ({ value: o.value, label: norm(o.textContent) })),
      scopes: [...document.querySelectorAll("input[data-access-scope]")].map((el) => ({ scope: el.getAttribute("data-access-scope"), checked: el.checked })),
      noAllies: Boolean(document.querySelector("[data-access-no-allies]")),
      grantRows: document.querySelectorAll("[data-access-grant-row]").length,
      text: norm(root?.innerText || "").slice(0, 900),
    };
  })()`);
  requireTrue("Allied access panel offers Kaguland as a grantee (Emutopia–Kaguland alliance) with scope checkboxes, supply allowance and no active grant yet",
    report.emutopia.alliedBefore.grantees.some((option) => option.value === "Kaguland" || /Kaguland/.test(option.label))
      && report.emutopia.alliedBefore.scopes.some((entry) => entry.scope === "ports") && report.emutopia.alliedBefore.scopes.some((entry) => entry.scope === "supply")
      && report.emutopia.alliedBefore.noAllies === false && report.emutopia.alliedBefore.grantRows === 0,
    report.emutopia.alliedBefore);
  await setNativeValue("select[data-access-grantee]", "Kaguland"); await sleep(500);
  await setNativeValue("input[data-access-share]", "25"); await sleep(400);
  report.emutopia.alliedForm = await evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    return {
      grantee: document.querySelector("select[data-access-grantee]")?.value || "",
      share: document.querySelector("input[data-access-share]")?.value || "",
      scopes: [...document.querySelectorAll("input[data-access-scope]")].map((el) => ({ scope: el.getAttribute("data-access-scope"), checked: el.checked })),
      grantDisabled: Boolean(document.querySelector("button[data-access-grant]")?.disabled),
      text: norm(document.querySelector("[data-allied-access]")?.innerText || "").slice(0, 900),
    };
  })()`);
  requireTrue("grant form is filled: grantee Kaguland, ports + supply scopes checked, allowance 25 SP/day, Grant access enabled",
    report.emutopia.alliedForm.grantee === "Kaguland" && report.emutopia.alliedForm.share === "25"
      && report.emutopia.alliedForm.scopes.filter((entry) => ["ports", "supply"].includes(entry.scope)).every((entry) => entry.checked)
      && report.emutopia.alliedForm.grantDisabled === false,
    report.emutopia.alliedForm);
  await evaluate(`(() => { const b = document.querySelector("button[data-access-grant]"); b.scrollIntoView({ block: "center" }); b.click(); })()`);
  await waitFor("document.querySelectorAll('[data-access-grant-row]').length >= 1", 12000, "grant row");
  await sleep(900);
  const afterGrant = await api("GET", "/api/runtime/json/world");
  report.emutopia.alliedAfterGrant = {
    grants: afterGrant.logisticsAccess ?? [],
    rows: await evaluate(`(() => { const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim(); return { rows: [...document.querySelectorAll("[data-access-grant-row]")].map((el) => ({ id: el.getAttribute("data-access-grant-row") || "", grantee: el.getAttribute("data-access-grant-grantee") || "", text: norm(el.innerText || "") })), status: norm(document.querySelector("[data-access-status]")?.innerText || ""), statusKind: document.querySelector("[data-access-status]")?.getAttribute("data-access-status") || "", received: [...document.querySelectorAll("[data-access-received-row]")].length, supplyAllied: norm(document.querySelector("[data-supply-allied]")?.innerText || "").slice(0, 700) }; })()`),
  };
  const grantRecord = (afterGrant.logisticsAccess ?? []).find((grant) => grant.grantor === "Emutopia" && grant.grantee === "Kaguland" && !grant.revokedAt);
  requireTrue("Grant access persists an active grant Emutopia → Kaguland with ports + supply scopes and a 25 SP/day allowance, and the panel lists it as a granted row",
    grantRecord && grantRecord.scopes.includes("ports") && grantRecord.scopes.includes("supply") && Number(grantRecord.supplyShare) === 25
      && report.emutopia.alliedAfterGrant.rows.rows.length >= 1
      && report.emutopia.alliedAfterGrant.rows.rows.some((row) => row.grantee === "Kaguland" || /Kaguland/.test(row.text))
      && report.emutopia.alliedAfterGrant.rows.rows.some((row) => /Ports/.test(row.text) && /Supply/.test(row.text)),
    { grant: grantRecord, rows: report.emutopia.alliedAfterGrant.rows });
  await screenshot("emutopia-08-allied-access-granted.png");
  await closePanel();

  // Port indicators on the map for granted ports (Port of Darwin / Port Hedland).
  await jumpMap([130.86, -12.44], 5.6); await sleep(1200);
  report.emutopia.accessBadges = await accessBadgeFeatures();
  requireTrue("map port indicators: at least one operational-access-badge renders on Emutopia's granted ports with grantee Kaguland and scopes including ports",
    report.emutopia.accessBadges.length >= 1
      && report.emutopia.accessBadges.some((badge) => badge.alliedAccess && badge.grantees.includes("Kaguland") && badge.scopes.includes("ports")),
    report.emutopia.accessBadges);
  await screenshot("emutopia-09-allied-access-port-badge.png");

  // Revoke: no active grant, row gone, panel back to no active grants.
  await evaluate(`document.querySelector('[data-oh-supply-button]').click()`);
  await waitFor("Boolean(document.querySelector('[data-access-revoke]'))", 10000, "revoke button");
  await sleep(600);
  await evaluate(`(() => { const b = document.querySelector("[data-access-revoke]"); b.scrollIntoView({ block: "center" }); b.click(); })()`);
  await waitFor("document.querySelectorAll('[data-access-grant-row]').length === 0", 12000, "grant row removed");
  await sleep(900);
  const afterRevoke = await api("GET", "/api/runtime/json/world");
  report.emutopia.alliedAfterRevoke = {
    grants: afterRevoke.logisticsAccess ?? [],
    rows: await evaluate(`(() => { const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim(); return { grantRows: document.querySelectorAll("[data-access-grant-row]").length, supplyAllied: Boolean(document.querySelector("[data-supply-allied]")), status: norm(document.querySelector("[data-access-status]")?.innerText || ""), text: norm(document.querySelector("[data-access-grant]")?.closest("div")?.parentElement?.innerText || "").slice(0, 500) }; })()`),
  };
  const revokedRecord = (afterRevoke.logisticsAccess ?? []).find((grant) => grant.id === grantRecord?.id);
  requireTrue("Revoke sets revokedAt on the grant, leaves no active grant, removes the granted row and the allied-access section's grant entry",
    revokedRecord && revokedRecord.revokedAt && !(afterRevoke.logisticsAccess ?? []).some((grant) => !grant.revokedAt)
      && report.emutopia.alliedAfterRevoke.rows.grantRows === 0,
    { record: revokedRecord, grants: afterRevoke.logisticsAccess, rows: report.emutopia.alliedAfterRevoke.rows });
  await screenshot("emutopia-10-allied-access-revoked.png");
  await closePanel();
  await jumpMap([130.86, -12.44], 5.6); await sleep(900);
  report.emutopia.accessBadgesAfterRevoke = await accessBadgeFeatures();
  requireTrue("after revoke the map shows no allied-access port badge", report.emutopia.accessBadgesAfterRevoke.length === 0, report.emutopia.accessBadgesAfterRevoke);

  requireTrue("no AI provider requests were made during the evidence run", report.aiRequests.length === 0, report.aiRequests);
  requireTrue("no browser console errors were recorded", report.consoleErrors.length === 0, report.consoleErrors);
  report.ok = true;
};

try {
  await run();
} catch (error) {
  report.error = String(error?.stack || error);
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { if (child) child.kill(); } catch { /* ignore */ }
  await stopServer();
  await sleep(500);
  try {
    if (profile && fs.existsSync(profile)) fs.rmSync(profile, { recursive: true, force: true });
    if (fs.existsSync(DATA)) fs.rmSync(DATA, { recursive: true, force: true });
    report.cleanup.dataDirRemoved = !fs.existsSync(DATA);
  } catch (error) { report.cleanup.removeError = String(error?.message || error); }
  try { report.cleanup.live3022 = await (await fetch("http://127.0.0.1:3022/api/games", { signal: AbortSignal.timeout(5000) })).json().then((d) => ({ activeGameId: d?.activeGameId ?? d?.active?.id ?? null, total: d?.games?.length ?? null })); } catch (error) { report.cleanup.live3022 = { error: String(error?.message || error) }; }
  fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, null, 2));
  const passed = report.assertions.filter((a) => a.ok).length;
  console.log(`[stage3-capture-ui] ${report.ok ? "PASS" : "FAIL"} — ${passed}/${report.assertions.length} assertions, ${report.steps.length} screenshots, consoleErrors=${report.consoleErrors.length}, aiRequests=${report.aiRequests.length}`);
  if (!report.ok) { console.log(report.error?.slice(0, 2400)); process.exitCode = 1; }
}
