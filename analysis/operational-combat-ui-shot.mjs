// Real-browser evidence for Stage 1+2: land contact/engagements, Attack + war
// confirmation, Withdraw + cooldown, Supply panel/overlays, oversize shortfall
// and combat-ineffective card, Emutopia supply figures, phone unit card.
// Runs against an ISOLATED server on 127.0.0.1:3039 with its own temporary data
// directory (analysis/operational-combat-data), removed at the end. Live port
// 3022 / analysis/emutopia-data are never touched.
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = fs.existsSync(path.join(SCRIPT_DIR, "..", "src", "runtime", "unitCombat.js"))
  ? path.resolve(SCRIPT_DIR, "..")
  : path.join(path.dirname(SCRIPT_DIR), "open-megalomania");
const WORKSPACE = path.dirname(REPO);
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 3039;
const APP = `http://127.0.0.1:${PORT}`;
const DATA = path.join(WORKSPACE, "analysis", "operational-combat-data");
const OUT = path.join(SCRIPT_DIR, "operational-combat-ui");
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const COMBAT_GAME = "Tiny Planet Combat Check";
const SUPPLY_GAME = "Tiny Planet Supply Check";
const EMU_GAME = "Emutopia Operations Check";

const report = {
  ok: false, error: null, steps: [], consoleErrors: [], consoleWarnings: [], aiRequests: [], assertions: [],
  combat: {}, withdraw: {}, supply: {}, emutopia: {}, phone: {}, cleanup: {},
};
const requireTrue = (name, ok, detail) => {
  report.assertions.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) });
  if (!ok) throw new Error(`assertion failed: ${name} — ${JSON.stringify(detail)}`);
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
  await api("POST", "/api/games", { id: "op-combat-tiny", scenarioId: "tiny-planet-test-range", name: COMBAT_GAME, setActive: true });
  await api("POST", "/api/games", { id: "op-supply-tiny", scenarioId: "tiny-planet-test-range", name: SUPPLY_GAME, setActive: false });
  await api("POST", "/api/games", { id: "op-emutopia", scenarioId: "emutopia-kiwiland", name: EMU_GAME, setActive: false });

  const freePort = () => new Promise((resolve, reject) => {
    const s = net.createServer(); s.once("error", reject);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
  const devtoolsPort = await freePort();
  profile = fs.mkdtempSync(path.join(os.tmpdir(), "oh-operational-evidence-"));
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
        const pref = bs.find((b) => /^(Continue|Close|Done|Skip|Got it|Start|Let's go|Take command)$/i.test(norm(b.textContent))) || bs.find((b) => /Continue|Close|Done|Skip|Got it|Take command/i.test(norm(b.textContent)));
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
  const unitCardState = () => evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const card = document.querySelector("[data-unit-card]");
    if (!card) return null;
    const r = card.getBoundingClientRect();
    const q = (sel) => card.querySelector(sel);
    return {
      id: card.getAttribute("data-unit-card"),
      text: norm(card.innerText || "").slice(0, 1400),
      readiness: q("[data-unit-readiness]")?.getAttribute("data-unit-readiness") || null,
      strength: q("[data-unit-strength]")?.getAttribute("data-unit-strength") || null,
      supply: q("[data-unit-supply]")?.getAttribute("data-unit-supply") || null,
      upkeep: q("[data-unit-upkeep]")?.getAttribute("data-unit-upkeep") || null,
      badges: [...card.querySelectorAll("[data-unit-badge]")].map((el) => el.getAttribute("data-unit-badge")),
      actions: [...card.querySelectorAll("[data-unit-action]")].map((el) => ({ action: el.getAttribute("data-unit-action"), disabled: el.disabled, label: norm(el.textContent) })),
      rect: { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) },
      onscreen: r.width > 0 && r.height > 0 && r.left >= -2 && r.right <= window.innerWidth + 2 && r.top >= -2 && r.bottom <= window.innerHeight + 2,
      dialog: Boolean(document.querySelector("[data-war-confirm]")),
    };
  })()`);
  const clickUnitOnMap = async (unit, zoom = 7.5, center = [unit.lng, unit.lat]) => {
    await jumpMap(center, zoom);
    const hit = await evaluate(`(() => {
      const map = window.__OH_MAP__;
      const p = map.project([${unit.lng}, ${unit.lat}]);
      const layers = ["units-fill", "units-icons", "units-name"].filter((name) => map.getLayer(name));
      for (let r = 0; r <= 36; r += 3) {
        for (let a = 0; a < (r === 0 ? 1 : 16); a += 1) {
          const x = Math.round(p.x + r * Math.cos((a / 16) * Math.PI * 2));
          const y = Math.round(p.y + r * Math.sin((a / 16) * Math.PI * 2));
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
  const mapLayerState = () => evaluate(`(() => {
    const map = window.__OH_MAP__;
    if (!map || !map.getStyle) return null;
    const order = (map.getStyle().layers || []).map((layer) => layer.id);
    const has = (id) => order.includes(id);
    const positions = {};
    for (const id of ["operational-zoc-line","operational-engagement-zone","operational-contact-points","operational-settlements","units-station","units-fill","country-curved-labels"]) positions[id] = order.indexOf(id);
    const count = (layer) => { try { const fs = map.queryRenderedFeatures({ layers: [layer] }); return new Set(fs.map((f, i) => String(f?.properties?.id ?? f?.id ?? i))).size; } catch { return -1; } };
    return {
      layers: Object.fromEntries(["operational-zoc-fill","operational-zoc-line","operational-engagement-fill","operational-engagement-zone","operational-contact-points","operational-settlements"].map((id) => [id, has(id)])),
      positions,
      rendered: { zocLine: count("operational-zoc-line"), engagementZone: count("operational-engagement-zone"), engagementFill: count("operational-engagement-fill"), contacts: count("operational-contact-points"), settlements: count("operational-settlements") },
      labels: count("operational-contact-labels"),
    };
  })()`);
  const closePanel = async () => {
    await evaluate(`(() => { const b = document.querySelector('button[aria-label="Close panel"]'); if (b) b.click(); })()`);
    await sleep(900);
    await dismissAiPrompt({ quietTarget: 3, maxAttempts: 10 });
    await closeAnyNotice();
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
    await sleep(1600);
    await closePanel();
    await sleep(1100);
    return game;
  };

  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");

  // =========================================================================
  // A. Tiny Planet: map, attack, war confirmation, contact, card, withdraw
  // =========================================================================
  await enterGame(COMBAT_GAME);
  const startWorld = await api("GET", "/api/runtime/json/world");
  report.combat.start = { units: startWorld.units.length, keys: Object.values(startWorld.keySettlements || {}).flat().length, wars: startWorld.wars?.length ?? 0, engagements: startWorld.engagements?.length ?? 0, fronts: startWorld.battlefields?.length ?? 0 };
  requireTrue("Tiny Planet combat game starts with 40 units, 4 keys, no wars, no engagements and fronts off",
    startWorld.units.length === 40 && report.combat.start.keys === 4 && report.combat.start.wars === 0 && report.combat.start.engagements === 0 && report.combat.start.fronts === 0, report.combat.start);
  await waitFor("Boolean(window.__OH_MAP__) && Boolean(window.__OH_MAP__.getLayer('operational-engagement-zone'))", 60000, "operational layers");
  await jumpMap([0, 0], 4.2); await sleep(900);
  report.combat.initialLayers = await mapLayerState();
  requireTrue("operational layers are present, 12 ZoC rings and 4 key settlements render at peace, and layers sit above standing orders and below labels/counters",
    Object.values(report.combat.initialLayers.layers).every(Boolean)
      && report.combat.initialLayers.rendered.zocLine === 12 && report.combat.initialLayers.rendered.settlements === 4
      && report.combat.initialLayers.rendered.engagementZone === 0 && report.combat.initialLayers.rendered.contacts === 0
      && report.combat.initialLayers.positions["operational-zoc-line"] > report.combat.initialLayers.positions["units-station"]
      && report.combat.initialLayers.positions["operational-zoc-line"] < report.combat.initialLayers.positions["units-fill"]
      && (report.combat.initialLayers.positions["country-curved-labels"] === -1 || report.combat.initialLayers.positions["operational-zoc-line"] < report.combat.initialLayers.positions["country-curved-labels"]),
    report.combat.initialLayers);
  await screenshot("tiny-planet-operational-map-peace.png");

  const red = startWorld.units.find((unit) => unit.id === "red-1st-rifles");
  const blue = startWorld.units.find((unit) => unit.id === "blue-1st-infantry");
  const selected = await clickUnitOnMap(red, 7.2);
  report.combat.card = selected.card;
  requireTrue("Redland 1st Rifles card shows readiness 100, upkeep 10/day, Supplied, and Move/Attack actions",
    selected.card?.id === "red-1st-rifles" && selected.card.readiness === "100" && selected.card.upkeep === "10" && selected.card.supply === "supplied"
      && selected.card.actions.some((a) => a.action === "move") && selected.card.actions.some((a) => a.action === "attack" && !a.disabled),
    selected.card);
  await screenshot("unit-card-red-1st-rifles-ready.png");

  await evaluate(`document.querySelector('[data-unit-action="attack"]').click()`);
  await waitFor("Boolean(document.querySelector('[data-unit-mode-banner=\"unit-attack\"]'))", 8000, "unit-attack mode banner");
  report.combat.attackMode = await evaluate(`(() => { const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim(); const el = document.querySelector('[data-unit-mode-banner="unit-attack"]'); return { text: norm(el.innerText || ""), cardClosed: !document.querySelector("[data-unit-card]") }; })()`);
  await screenshot("attack-mode-banner.png");
  const targetClick = await clickUnitOnMap(blue, 7.6, [0.6, -0.5]);
  await waitFor("Boolean(document.querySelector('[data-war-confirm]'))", 10000, "war confirmation dialog");
  report.combat.warDialog = await evaluate(`(() => { const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim(); const d = document.querySelector("[data-war-confirm]"); return { text: norm(d.innerText || "").slice(0, 700), target: d.querySelector("[data-war-confirm-yes]")?.textContent || "", hasNo: Boolean(d.querySelector("[data-war-confirm-no]")) }; })()`);
  requireTrue("clicking the enemy formation opens the war-confirmation dialog: 'Declare war?', 'This will open war with Blueland.', target named",
    /Declare war\?/.test(report.combat.warDialog.text) && /This will open war with Blueland\./.test(report.combat.warDialog.text) && /1st Blueland Infantry/.test(report.combat.warDialog.text)
      && /Open war and attack/.test(report.combat.warDialog.target) && report.combat.warDialog.hasNo,
    report.combat.warDialog);
  await screenshot("declare-war-confirm-dialog.png");
  const worldBeforeConfirm = await api("GET", "/api/runtime/json/world");
  requireTrue("opening the dialog has not opened a war or written an order yet",
    (worldBeforeConfirm.wars?.length ?? 0) === 0 && !(worldBeforeConfirm.pendingUnitOrders ?? []).some((order) => order.unitId === "red-1st-rifles"), { wars: worldBeforeConfirm.wars?.length ?? 0 });
  await evaluate(`document.querySelector('[data-war-confirm-yes]').click()`);
  await waitFor("!document.querySelector('[data-war-confirm]')", 10000, "war dialog closes");
  await sleep(1200);
  report.combat.postConfirmProbe = {
    card: await unitCardState(),
    warConfirm: await evaluate("Boolean(document.querySelector('[data-war-confirm]'))"),
    mode: await evaluate(`(() => { try { return document.querySelector('[data-unit-mode-banner]')?.getAttribute('data-unit-mode-banner') || null; } catch { return null; } })()`),
    alerts: await evaluate(`[...document.querySelectorAll('[role="alert"]')].map((el) => String(el.innerText || '').replace(/\\s+/g, ' ').trim()).slice(0, 6)`),
    world: await api("GET", "/api/runtime/json/world").then((w) => ({ wars: w.wars?.length ?? 0, warOpenings: w.warOpenings?.length ?? 0, orders: (w.pendingUnitOrders ?? []).filter((order) => order.unitId === "red-1st-rifles") })),
  };
  await waitFor("Boolean(document.querySelector('[data-unit-card=\"red-1st-rifles\"]'))", 10000, "attacker card reopens");
  await sleep(700);
  const afterConfirmWorld = await api("GET", "/api/runtime/json/world");
  const attackOrder = (afterConfirmWorld.pendingUnitOrders ?? []).find((order) => order.unitId === "red-1st-rifles");
  report.combat.afterConfirm = { wars: afterConfirmWorld.wars, warOpenings: afterConfirmWorld.warOpenings, order: attackOrder, card: await unitCardState() };
  requireTrue("confirming opens exactly one war (Redland vs Blueland), queues one Attack order, and reopens the attacker's card",
    afterConfirmWorld.wars?.length === 1 && afterConfirmWorld.wars[0].sideA?.[0] === "Redland" && afterConfirmWorld.wars[0].sideB?.[0] === "Blueland"
      && afterConfirmWorld.warOpenings?.length === 1 && attackOrder?.kind === "attack" && attackOrder.targetUnitId === "blue-1st-infantry",
    { wars: afterConfirmWorld.wars, order: attackOrder });
  await screenshot("attack-order-card-after-confirm.png");
  await closeUnitCard();

  await skipTime("6 hours");
  const contactWorld = await api("GET", "/api/runtime/json/world");
  const contactGame = await api("GET", "/api/runtime/json/game");
  const eventsAfter = await api("GET", "/api/runtime/json/events");
  const r1 = contactWorld.units.find((unit) => unit.id === "red-1st-rifles");
  const b1 = contactWorld.units.find((unit) => unit.id === "blue-1st-infantry");
  const engagement = (contactWorld.engagements ?? [])[0] || null;
  const km = Math.hypot(Number(r1.lng) - Number(b1.lng), Number(r1.lat) - Number(b1.lat)) * 10;
  report.combat.afterContact = {
    game: { date: contactGame.gameDate, round: contactGame.round },
    red: { status: r1.status, committedTo: r1.committedTo, lng: r1.lng, lat: r1.lat, strength: r1.strength, readiness: r1.readiness, supplyState: r1.supplyState },
    blue: { status: b1.status, committedTo: b1.committedTo, lng: b1.lng, lat: b1.lat, strength: b1.strength, readiness: b1.readiness },
    engagement: engagement ? { id: engagement.id, warId: engagement.warId, status: engagement.status, escalation: engagement.escalation, members: engagement.members.length, contact: engagement.contact, zoneRadiusKm: engagement.zoneRadiusKm } : null,
    distanceKm: Math.round(km * 10) / 10,
    wars: contactWorld.wars?.length ?? 0,
    warOpenings: contactWorld.warOpenings?.length ?? 0,
    redOrders: (contactWorld.pendingUnitOrders ?? []).filter((order) => order.unitId === "red-1st-rifles"),
    supply: { red: contactWorld.supply?.Redland, blue: contactWorld.supply?.Blueland },
    eventTitles: eventsAfter.map((event) => event.title),
  };
  // The border is crowded: at war opening, several Redland and Blueland
  // formations already sit inside each other's zones, so the first 6 h skip
  // turns the attack into a multi-formation engagement. The two named
  // formations must both be in it, the Attack order is consumed, war opening is
  // consumed, and the two sides never cross each other's line.
  requireTrue("the 6-hour engine-only skip opens an engagement: both named formations engaged, Attack order consumed, war opening consumed, no crossing of the enemy line",
    contactGame.round === 2 && contactGame.gameDate === "2026-01-01"
      && r1.status === "engaged" && b1.status === "engaged" && r1.committedTo && r1.committedTo === b1.committedTo
      && engagement?.status === "active" && engagement.members.length >= 2 && engagement.warId === contactWorld.wars?.[0]?.id
      && km >= 39.5 && r1.lng < b1.lng && report.combat.afterContact.redOrders.length === 0
      && contactWorld.warOpenings?.length === 0,
    report.combat.afterContact);
  requireTrue("timeline gained the engine events 'War begins: Redland attacks Blueland' and a contact event; supply stayed 720 with readiness 100",
    eventsAfter.some((event) => event.source === "engine" && /^War begins: Redland attacks Blueland/.test(event.title))
      && eventsAfter.some((event) => event.source === "engine" && /^Contact near/.test(event.title))
      && contactWorld.supply.Redland.stock === 720 && r1.readiness === 100 && b1.readiness === 100,
    report.combat.afterContact.eventTitles);
  await jumpMap([0, 0], 4.2); await sleep(1100);
  report.combat.contactLayers = await mapLayerState();
  requireTrue("the map now renders the engagement zone and contact marker while the 12 ZoC rings remain",
    report.combat.contactLayers.rendered.engagementZone >= 1 && report.combat.contactLayers.rendered.contacts >= 1 && report.combat.contactLayers.rendered.zocLine >= 12,
    report.combat.contactLayers.rendered);
  await screenshot("tiny-planet-engagement-map.png");
  const contactCard = await clickUnitOnMap(r1, 7.2);
  report.combat.engagedCard = contactCard.card;
  requireTrue("the engaged formation's card shows Engaged, readiness, and Withdraw/Hold actions",
    contactCard.card?.id === "red-1st-rifles" && /Engaged/.test(contactCard.card.text) && Boolean(contactCard.card.readiness)
      && contactCard.card.actions.some((a) => a.action === "withdraw") && contactCard.card.actions.some((a) => a.action === "hold"),
    contactCard.card);
  await screenshot("unit-card-engaged-withdraw.png");

  await evaluate(`document.querySelector('[data-unit-action="withdraw"]').click()`);
  await sleep(1100);
  const withdrawingWorld = await api("GET", "/api/runtime/json/world");
  const rWithdraw = withdrawingWorld.units.find((unit) => unit.id === "red-1st-rifles");
  report.withdraw.afterOrder = { status: rWithdraw.status, posture: rWithdraw.posture, order: (withdrawingWorld.pendingUnitOrders ?? []).find((order) => order.unitId === "red-1st-rifles") };
  requireTrue("Withdraw writes a withdraw order and sets status withdrawing",
    rWithdraw.status === "withdrawing" && report.withdraw.afterOrder.order?.kind === "withdraw", report.withdraw.afterOrder);
  await closeUnitCard();
  await skipTime("6 hours");
  const afterWithdrawWorld = await api("GET", "/api/runtime/json/world");
  const rAfter = afterWithdrawWorld.units.find((unit) => unit.id === "red-1st-rifles");
  const bAfter = afterWithdrawWorld.units.find((unit) => unit.id === "blue-1st-infantry");
  const afterKm = Math.hypot(Number(rAfter.lng) - Number(bAfter.lng), Number(rAfter.lat) - Number(bAfter.lat)) * 10;
  report.withdraw.afterSkip = {
    game: await api("GET", "/api/runtime/json/game"),
    red: { status: rAfter.status, posture: rAfter.posture, lng: rAfter.lng, lat: rAfter.lat, cooldown: rAfter.withdrawCooldownHours, strength: rAfter.strength, committedTo: rAfter.committedTo },
    blue: { status: bAfter.status, committedTo: bAfter.committedTo, strength: bAfter.strength },
    engagementCount: afterWithdrawWorld.engagements?.length ?? 0,
    distanceKm: Math.round(afterKm * 10) / 10,
    redOrders: (afterWithdrawWorld.pendingUnitOrders ?? []).filter((order) => order.unitId === "red-1st-rifles"),
  };
  const nearestEnemyKm = Math.min(...afterWithdrawWorld.units
    .filter((unit) => unit.ownerCode === "Blueland" && unit.status !== "defeated" && !["naval", "air", "garrison"].includes(unit.type))
    .map((unit) => Math.hypot(Number(rAfter.lng) - Number(unit.lng), Number(rAfter.lat) - Number(unit.lat)) * 10));
  requireTrue("Withdraw completes in the next 6h: the formation is idle and clear of every enemy zone, has a 12h cooldown, and left its engagement",
    rAfter.status === "idle" && rAfter.withdrawCooldownHours === 12 && nearestEnemyKm > 55
      && !(afterWithdrawWorld.engagements ?? []).some((rec) => (rec.members ?? []).some((member) => member.unitId === "red-1st-rifles"))
      && report.withdraw.afterSkip.redOrders.length === 0 && rAfter.lng < r1.lng - 0.5,
    report.withdraw.afterSkip);
  await jumpMap([0, 0], 4.2); await sleep(1000);
  report.withdraw.layers = await mapLayerState();
  await screenshot("tiny-planet-after-withdraw.png");
  const afterCard = await clickUnitOnMap(rAfter, 7.0, [rAfter.lng, rAfter.lat]);
  report.withdraw.card = afterCard.card;
  requireTrue("the withdrawn formation's card reports its withdrawal cooldown and no longer offers Withdraw",
    afterCard.card?.id === "red-1st-rifles" && /Withdrawal cooldown/.test(afterCard.card.text) && !afterCard.card.actions.some((a) => a.action === "withdraw"),
    afterCard.card);
  await screenshot("unit-card-withdraw-cooldown.png");
  await closeUnitCard();

  // =========================================================================
  // B. Tiny Planet supply oversize: raise 4 battalions, 1 month, shortfall
  // =========================================================================
  await api("POST", "/api/games", { id: "op-supply-tiny", scenarioId: "tiny-planet-test-range", name: SUPPLY_GAME, setActive: true });
  await evaluate(`location.href = ${JSON.stringify(`${APP}/?mapFillProbe=1`)}`); await sleep(2500);
  await enterGame(SUPPLY_GAME);
  await waitFor("Boolean(window.__OH_MAP__) && Boolean(window.__OH_MAP__.getLayer('operational-zoc-line'))", 60000, "supply game layers");
  await evaluate(`document.querySelector('[data-oh-supply-button]').click()`);
  await waitFor("Boolean(document.querySelector('[data-supply-panel]'))", 10000, "supply panel");
  await sleep(900);
  const preSupply = await evaluate(`(() => { const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim(); const q = (s) => norm(document.querySelector(s)?.textContent || ""); return { view: document.querySelector("[data-supply-panel]").getAttribute("data-supply-view"), stock: q("[data-supply-stock]"), yield: q("[data-supply-yield]"), upkeep: q("[data-supply-upkeep]"), net: q("[data-supply-net]"), manpower: q("[data-supply-manpower]"), shortfall: document.querySelector("[data-supply-shortfall]")?.getAttribute("data-supply-shortfall") }; })()`);
  report.supply.before = preSupply;
  requireTrue("supply panel starts at 720 / 720, yield 240, upkeep 240, net 0, manpower 8,500, holding",
    preSupply.view === "supply" && preSupply.stock === "720 / 720" && preSupply.yield === "240" && preSupply.upkeep === "240" && preSupply.net === "0" && preSupply.manpower === "8,500" && preSupply.shortfall === "ok", preSupply);
  await screenshot("supply-panel-before-oversize.png");
  const manpowerSteps = ["7,500", "6,500", "5,500", "4,500"];
  for (let i = 0; i < 4; i += 1) {
    await evaluate(`document.querySelector('[data-supply-raise]').click()`);
    const expected = manpowerSteps[i];
    await waitFor(`document.querySelector('[data-supply-manpower]')?.textContent.replace(/\\s+/g, " ").trim() === ${JSON.stringify(expected)}`, 15000, `manpower ${expected}`);
    await sleep(500);
  }
  const raisedWorld = await api("GET", "/api/runtime/json/world");
  report.supply.raised = { units: raisedWorld.units.length, redUnits: raisedWorld.units.filter((unit) => unit.ownerCode === "Redland").length, pool: raisedWorld.supply?.Redland?.manpowerPool, upkeep: raisedWorld.supply?.Redland?.dailyUpkeep };
  requireTrue("four raised battalions bring Redland to 44 units (24 Redland formations), manpower 4,500 and daily upkeep 280/day",
    raisedWorld.units.length === 44 && report.supply.raised.redUnits === 24 && Number(raisedWorld.supply?.Redland?.manpowerPool) === 4500 && Number(raisedWorld.supply?.Redland?.dailyUpkeep) === 280,
    report.supply.raised);
  await screenshot("supply-panel-four-battalions-raised.png");
  await evaluate(`(() => { const b = document.querySelector('button[aria-label="Close supply & manpower"]'); if (b) b.click(); })()`);
  await sleep(800);
  await skipTime("1 month");
  const shortageWorld = await api("GET", "/api/runtime/json/world");
  const shortageEvents = await api("GET", "/api/runtime/json/events");
  const redSupply = shortageWorld.supply.Redland;
  const ineffective = shortageWorld.units.filter((unit) => unit.ownerCode === "Redland" && unit.readiness <= 60);
  report.supply.afterMonth = {
    game: await api("GET", "/api/runtime/json/game"),
    supply: { stock: redSupply.stock, cap: redSupply.cap, yield: redSupply.dailyYield, upkeep: redSupply.dailyUpkeep, shortfall: redSupply.shortfall, shortfallDays: redSupply.shortfallDays, manpower: redSupply.manpowerPool },
    redUnitStates: shortageWorld.units.filter((unit) => unit.ownerCode === "Redland").slice(0, 6).map((unit) => ({ id: unit.id, strength: unit.strength, readiness: unit.readiness, supplyState: unit.supplyState, status: unit.status })),
    ineffectiveRed: ineffective.length,
    eventTitles: shortageEvents.map((event) => event.title),
  };
  requireTrue("after a month the reserve is drained (stock 0, shortfall > 0), Redland formations are combat ineffective (readiness <=60), and the timeline reports shortfall + ineffective",
    redSupply.stock === 0 && Number(redSupply.shortfall) > 0 && ineffective.length >= 20
      && shortageEvents.some((event) => event.title === "Supply shortfall for Redland")
      && shortageEvents.some((event) => /combat ineffective/.test(event.title)),
    report.supply.afterMonth);
  await evaluate(`document.querySelector('[data-oh-supply-button]').click()`);
  await waitFor("Boolean(document.querySelector('[data-supply-panel]'))", 10000, "supply panel after month");
  await sleep(900);
  const shortagePanel = await evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const q = (s) => norm(document.querySelector(s)?.textContent || "");
    const row = document.querySelector('[data-supply-unit="red-1st-rifles"]');
    return {
      view: document.querySelector("[data-supply-panel]").getAttribute("data-supply-view"),
      stock: q("[data-supply-stock]"), yield: q("[data-supply-yield]"), upkeep: q("[data-supply-upkeep]"), net: q("[data-supply-net]"), manpower: q("[data-supply-manpower]"),
      shortfallAttr: document.querySelector("[data-supply-shortfall]")?.getAttribute("data-supply-shortfall"),
      shortfallText: q("[data-supply-shortfall]"),
      rowIneffective: row?.getAttribute("data-supply-ineffective"),
      rowText: norm(row?.innerText || "").slice(0, 240),
      ineffectiveRows: document.querySelectorAll('[data-supply-unit][data-supply-ineffective="true"]').length,
      text: norm(document.querySelector("[data-supply-panel]").innerText || "").slice(0, 2500),
    };
  })()`);
  report.supply.panel = shortagePanel;
  requireTrue("Supply panel shows 0 / 720, shortfall, and the 1st Rifles row marked combat ineffective",
    /^0 \/ 720/.test(shortagePanel.stock) && shortagePanel.shortfallAttr === "shortfall" && /shortfall/i.test(shortagePanel.text)
      && shortagePanel.rowIneffective === "true" && /Combat ineffective/.test(shortagePanel.rowText) && shortagePanel.ineffectiveRows >= 20,
    shortagePanel);
  await screenshot("supply-panel-shortfall-combat-ineffective.png");
  await evaluate(`(() => { const b = document.querySelector('button[aria-label="Close supply & manpower"]'); if (b) b.click(); })()`); await sleep(800);
  const weak = shortageWorld.units.find((unit) => unit.id === "red-1st-rifles");
  const weakCard = await clickUnitOnMap(weak, 7.0, [weak.lng, weak.lat]);
  report.supply.weakCard = weakCard.card;
  requireTrue("a combat-ineffective formation's card shows the Combat ineffective badge, readiness at or below 60%, and a disabled Attack",
    weakCard.card?.id === "red-1st-rifles" && weakCard.card.badges.includes("combat-ineffective") && Number(weakCard.card.readiness) <= 60
      && /Combat ineffective/.test(weakCard.card.text) && weakCard.card.actions.some((a) => a.action === "attack" && a.disabled),
    weakCard.card);
  await screenshot("unit-card-combat-ineffective.png");
  await closeUnitCard();

  // =========================================================================
  // C. Emutopia: starting supply figures, overlay and facilities
  // =========================================================================
  await api("POST", "/api/games", { id: "op-emutopia", scenarioId: "emutopia-kiwiland", name: EMU_GAME, setActive: true });
  await evaluate(`location.href = ${JSON.stringify(`${APP}/?mapFillProbe=1`)}`); await sleep(2500);
  await enterGame(EMU_GAME);
  const emuWorld = await api("GET", "/api/runtime/json/world");
  await waitFor("Boolean(window.__OH_MAP__) && Boolean(window.__OH_MAP__.getLayer('operational-zoc-line'))", 60000, "Emutopia layers");
  await evaluate(`document.querySelector('[data-oh-supply-button]').click()`);
  await waitFor("Boolean(document.querySelector('[data-supply-panel]'))", 10000, "Emutopia supply panel"); await sleep(900);
  const emuPanel = await evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const q = (s) => norm(document.querySelector(s)?.textContent || "");
    return {
      view: document.querySelector("[data-supply-panel]").getAttribute("data-supply-view"),
      stock: q("[data-supply-stock]"), yield: q("[data-supply-yield]"), upkeep: q("[data-supply-upkeep]"), net: q("[data-supply-net]"), manpower: q("[data-supply-manpower]"), shortfall: q("[data-supply-shortfall]"),
      cities: document.querySelectorAll('[data-supply-source^="city:"]').length,
      facilities: document.querySelectorAll('[data-supply-source^="facility:"]').length,
      units: document.querySelectorAll("[data-supply-unit]").length,
      text: norm(document.querySelector("[data-supply-panel]").innerText || "").slice(0, 3000),
    };
  })()`);
  report.emutopia.panel = emuPanel;
  requireTrue("Emutopia starts at stock 2,256 / 2,256, yield 752 (cities 542 + facilities 210), upkeep 88, net +664, manpower 171,000, 8 own cities, 19 facilities and 4 formations",
    emuWorld.keySettlements && Object.values(emuWorld.keySettlements).flat().length === 19
      && emuPanel.view === "supply" && emuPanel.stock === "2,256 / 2,256" && emuPanel.yield === "752" && emuPanel.upkeep === "88" && emuPanel.net === "+664" && emuPanel.manpower === "171,000"
      && emuPanel.cities === 8 && emuPanel.facilities >= 19 && emuPanel.units === 4 && /Supplies are holding/.test(emuPanel.shortfall),
    emuPanel);
  await screenshot("supply-panel-emutopia.png");
  await evaluate(`(() => { const b = document.querySelector('button[aria-label="Close supply & manpower"]'); if (b) b.click(); })()`); await sleep(800);
  await jumpMap([134, -28], 3.2); await sleep(1000);
  report.emutopia.layers = await mapLayerState();
  requireTrue("Emutopia map renders operational ZoC rings (7 land manoeuvre formations across the four powers) and all 19 key settlements",
    report.emutopia.layers.rendered.zocLine === 7 && report.emutopia.layers.rendered.settlements === 19,
    report.emutopia.layers.rendered);
  await screenshot("emutopia-operational-overlay.png");

  // =========================================================================
  // D. Phone width: unit card and its new action row fit at 390px
  // =========================================================================
  await api("POST", "/api/games", { id: "op-combat-tiny", scenarioId: "tiny-planet-test-range", name: COMBAT_GAME, setActive: true });
  await evaluate(`location.href = ${JSON.stringify(`${APP}/?mapFillProbe=1`)}`); await sleep(2500);
  await enterGame(COMBAT_GAME);
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(1500);
  const phoneUnit = await api("GET", "/api/runtime/json/world").then((w) => w.units.find((unit) => unit.id === "red-1st-rifles"));
  const phoneCard = await clickUnitOnMap(phoneUnit, 6.8, [phoneUnit.lng, phoneUnit.lat]); await sleep(700);
  const phoneOverflow = await evaluate(`(() => {
    const card = document.querySelector("[data-unit-card]");
    if (!card) return null;
    const r = card.getBoundingClientRect();
    const actions = card.querySelector("[data-unit-map-actions]");
    const ar = actions?.getBoundingClientRect();
    return { width: window.innerWidth, card: { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) }, actions: ar ? { left: Math.round(ar.left), right: Math.round(ar.right), width: Math.round(ar.width) } : null, docOverflow: document.documentElement.scrollWidth - window.innerWidth, actionsCount: card.querySelectorAll("[data-unit-action]").length };
  })()`);
  report.phone = { card: phoneCard.card, geometry: phoneOverflow };
  requireTrue("at 390px the unit card stays on screen and its action row fits with no horizontal document overflow",
    Boolean(phoneCard.card) && phoneOverflow && phoneOverflow.card.left >= -2 && phoneOverflow.card.right <= 392 && phoneOverflow.docOverflow <= 1 && phoneOverflow.actionsCount >= 2,
    { card: phoneCard.card, geometry: phoneOverflow });
  await screenshot("unit-card-phone-390.png");
  await send("Emulation.clearDeviceMetricsOverride"); await sleep(800);

  requireTrue("no AI provider requests were made during capture", report.aiRequests.length === 0, report.aiRequests);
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
  console.log(`[operational-combat-ui] ${report.ok ? "PASS" : "FAIL"} — ${passed}/${report.assertions.length} assertions, ${report.steps.length} screenshots, consoleErrors=${report.consoleErrors.length}, aiRequests=${report.aiRequests.length}`);
  if (!report.ok) { console.log(report.error?.slice(0, 2000)); process.exitCode = 1; }
}
