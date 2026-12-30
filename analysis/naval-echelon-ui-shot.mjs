// Real-browser evidence for the fronts-off / naval classes / echelons / Tiny Planet slice.
// Runs against an ISOLATED evidence server on http://127.0.0.1:3023 with its own
// data directory (workspace analysis/naval-echelon-data), which is deleted at the end.
// The live playtest instance on port 3022 and its saves are never touched.
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SCRIPT_DIR, "..");
const WORKSPACE = path.dirname(REPO);
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 3023;
const APP = `http://127.0.0.1:${PORT}`;
const DATA = path.join(WORKSPACE, "analysis", "naval-echelon-data");
const OUT = path.join(SCRIPT_DIR, "naval-echelon-ui");
const EMU_GAME = "Emutopia vs Kiwiland - Fronts Off";
const TR_GAME = "Tiny Planet Test Range - Tuning Session";
const NOTICE_ID = "2026-12-fronts-off-and-fleets";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
fs.mkdirSync(OUT, { recursive: true });

const report = {
  ok: false,
  error: null,
  steps: [],
  consoleErrors: [],
  consoleWarnings: [],
  aiRequests: [],
  assertions: [],
  setup: {},
  frontsOff: {},
  emutopia: {},
  forces: {},
  notice: {},
  testRange: {},
  cleanup: {},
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
    cwd: REPO,
    env: { ...process.env, PORT: String(PORT), OH_DATA_DIR: DATA, OH_HOST: "127.0.0.1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const push = (chunk) => { log.push(String(chunk)); if (log.length > 200) log.splice(0, log.length - 200); };
  child.stdout.on("data", push);
  child.stderr.on("data", push);
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try {
      const res = await fetch(`${APP}/api/scenarios`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return { child, log };
    } catch { /* not ready */ }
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
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${route} -> ${res.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
};

let ws = null;
let child = null;
let profile = null;

const run = async () => {
  prepareDataDir();
  server = await startServer();

  const emuBundle = JSON.parse(fs.readFileSync(path.join(REPO, "scenarios/emutopia-kiwiland/emutopia-kiwiland.bundle.json"), "utf8"));
  const trBundle = JSON.parse(fs.readFileSync(path.join(REPO, "scenarios/tiny-planet-test-range/tiny-planet-test-range.bundle.json"), "utf8"));
  await api("POST", "/api/scenarios/import", emuBundle);
  const emuCreate = await api("POST", "/api/games", { id: "naval-echelon-emutopia", scenarioId: "emutopia-kiwiland", name: EMU_GAME, setActive: true });
  requireTrue("isolated server imported the Emutopia bundle and created the evidence game", emuCreate.game?.id === "naval-echelon-emutopia", emuCreate.game?.id);
  await api("POST", "/api/scenarios/import", trBundle);
  const trCreate = await api("POST", "/api/games", { id: "naval-echelon-test-range", scenarioId: "tiny-planet-test-range", name: TR_GAME, setActive: false });
  requireTrue("isolated server imported the test-range bundle and created its game", trCreate.game?.id === "naval-echelon-test-range", trCreate.game?.id);

  const scenarios = await api("GET", "/api/scenarios");
  const emuScenario = scenarios.scenarios.find((s) => s.id === "emutopia-kiwiland");
  const trScenario = scenarios.scenarios.find((s) => s.id === "tiny-planet-test-range");
  report.frontsOff = { emutopiaFeatures: emuScenario?.features?.fronts ?? null, testRangeFeatures: trScenario?.features?.fronts ?? null };
  requireTrue("Emutopia scenario serves fronts off (battlefields false) with air and navies on",
    emuScenario?.features?.fronts?.battlefields === false && emuScenario?.features?.fronts?.air === true && emuScenario?.features?.fronts?.navies === true,
    report.frontsOff.emutopiaFeatures);
  requireTrue("Tiny Planet scenario also serves fronts off with air and navies on",
    trScenario?.features?.fronts?.battlefields === false && trScenario?.features?.fronts?.air === true && trScenario?.features?.fronts?.navies === true,
    report.frontsOff.testRangeFeatures);

  const emuWorld = await api("GET", "/api/runtime/json/world");
  const emuGame = await api("GET", "/api/runtime/json/game");
  report.setup.emutopia = { gameId: emuGame?.gameDate, date: emuGame?.gameDate, units: emuWorld?.units?.length, battlefields: emuWorld?.battlefields?.length ?? 0, wars: emuWorld?.wars?.length ?? 0 };
  requireTrue("Emutopia evidence game opens at 2016-01-01 with 11 formations, no wars and no battlefields",
    emuGame?.gameDate === "2016-01-01" && emuWorld?.units?.length === 11 && (emuWorld?.battlefields?.length ?? 0) === 0 && (emuWorld?.wars?.length ?? 0) === 0,
    report.setup.emutopia);

  // ---- Chrome/CDP ------------------------------------------------------------
  const freePort = () => new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
  const devtoolsPort = await freePort();
  profile = fs.mkdtempSync(path.join(os.tmpdir(), "oh-naval-evidence-"));
  child = spawn(CHROME, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${devtoolsPort}`, `--user-data-dir=${profile}`, "--window-size=1440,1000", `${APP}/?mapFillProbe=1`,
  ], { stdio: "ignore" });
  let targets = [];
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/list`)).json();
      if (targets.some((t) => t.type === "page")) break;
    } catch { /* not ready */ }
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
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(JSON.stringify(message.error))); else resolve(message.result);
      return;
    }
    if (message.method === "Network.requestWillBeSent") {
      const req = message.params?.request ?? {};
      if ((req.method || "") === "POST" && /\/api\/ai\/(relay|generate)|generativelanguage|api\.openai\.com|api\.anthropic\.com|openrouter\.ai|commandcode/i.test(req.url || "")) {
        report.aiRequests.push({ method: req.method, url: (req.url || "").replace(APP, "").slice(0, 200) });
      }
    }
    if (message.method === "Runtime.exceptionThrown") {
      report.consoleErrors.push((message.params?.exceptionDetails?.exception?.description || message.params?.exceptionDetails?.text || "").slice(0, 400));
    }
    if (message.method === "Runtime.consoleAPICalled") {
      const type = message.params?.type || "";
      const text = (message.params?.args || []).map((arg) => arg.value ?? arg.description ?? "").join(" ").slice(0, 500);
      if (type === "error") report.consoleErrors.push(text);
      if (type === "warning") report.consoleWarnings.push(text);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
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
    if (!b) return false;
    b.scrollIntoView({ block: "center" });
    b.click();
    return true;
  })()`);
  const clickButtonContains = async (text) => evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
    const b = [...document.querySelectorAll("button")].find((el) => norm(el.textContent).includes(${JSON.stringify(text)}));
    if (!b) return false;
    b.scrollIntoView({ block: "center" });
    b.click();
    return true;
  })()`);
  const clickAria = async (label) => evaluate(`(() => {
    const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
    const b = [...document.querySelectorAll("button")].find((el) => el.getAttribute("aria-label") === ${JSON.stringify(label)} && onScreen(el));
    if (!b) return false;
    b.click();
    return true;
  })()`);
  const clickPoint = async (x, y) => {
    const px = Math.round(x), py = Math.round(y);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: px, y: py, button: "none", pointerType: "mouse" });
    await sleep(80);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: px, y: py, button: "left", buttons: 1, clickCount: 1, pointerType: "mouse" });
    await sleep(70);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: px, y: py, button: "left", buttons: 0, clickCount: 1, pointerType: "mouse" });
    await sleep(350);
  };
  const dismissAiPrompt = async ({ quietTarget = 8, maxAttempts = 80 } = {}) => {
    let quiet = 0;
    for (let attempt = 0; attempt < maxAttempts && quiet < quietTarget; attempt += 1) {
      const clicked = await evaluate(`(() => {
        const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
        const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
        const b = [...document.querySelectorAll("button")].find((el) => onScreen(el) && norm(el.textContent) === "Not now");
        if (!b) return false;
        b.click();
        return true;
      })()`);
      if (clicked) { quiet = 0; await sleep(650); } else { quiet += 1; await sleep(300); }
    }
  };
  const vaultDoor = async () => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const state = await evaluate(`(() => {
        const door = document.querySelector("[data-oh-vault]");
        if (!door) return "absent";
        const knob = document.querySelector('button[aria-label="Open"]');
        if (!knob) return "no-knob";
        const r = knob.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return "hidden";
        if (knob.disabled) return "disabled";
        knob.click();
        return "clicked";
      })()`);
      if (state !== "clicked") return state;
      await sleep(2600);
    }
    return "exhausted";
  };
  // Notice dialogs (first-open notices, or ?updateNotice): page through and close.
  const closeAnyNotice = async (max = 14) => {
    for (let i = 0; i < max; i += 1) {
      const state = await evaluate(`(() => {
        const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
        const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
        const d = [...document.querySelectorAll('[role="dialog"]')].find(onScreen);
        if (!d) return { open: false };
        const bs = [...d.querySelectorAll("button")].filter(onScreen);
        const noThanks = bs.find((b) => /^No, thanks$/i.test(norm(b.textContent)));
        if (noThanks) { noThanks.click(); return { open: true, clicked: "No, thanks", aria: d.getAttribute("aria-label") || "" }; }
        const pref = bs.find((b) => /^(Continue|Close|Done|Skip|Got it|Start|Let's go)$/i.test(norm(b.textContent)))
          || bs.find((b) => /Continue|Close|Done|Skip|Got it/i.test(norm(b.textContent)));
        if (pref) { pref.click(); return { open: true, clicked: norm(pref.textContent), aria: d.getAttribute("aria-label") || "" }; }
        return { open: true, clicked: null, aria: d.getAttribute("aria-label") || "", buttons: bs.map((b) => norm(b.textContent)) };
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
    // First-run setup (language + theme) sits over the menu on a fresh profile.
    if (await evaluate("Boolean(document.querySelector('.oh-setup'))")) {
      await evaluate(`(() => { const b = [...document.querySelectorAll('button.oh-setup-language')].find((el) => /English/.test(el.textContent)); if (b) b.click(); return Boolean(b); })()`);
      await waitFor("Boolean(document.querySelector('.oh-setup-continue'))", 15000, "theme setup page");
      await sleep(400);
      await evaluate(`document.querySelector('.oh-setup-continue').click()`);
      await waitFor("!document.querySelector('.oh-setup')", 15000, "setup finished");
      await sleep(900);
    }
    await sleep(500);
    await dismissAiPrompt({ quietTarget: 5, maxAttempts: 20 });
    await vaultDoor();
    await closeAnyNotice();
    await clickButtonText("Games");
    await sleep(1000);
    await waitFor(`document.body.innerText.includes(${JSON.stringify(name)})`, 30000, "game card");
    await sleep(600);
    await vaultDoor();
    await closeAnyNotice();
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
    await waitFor("document.body.innerText.includes('Exit Game') || Boolean(document.querySelector('button[aria-label=\"Exit to the main menu\"]'))", 40000, "game screen");
    await sleep(1500);
    await dismissAiPrompt({ quietTarget: 8, maxAttempts: 50 });
    await closeAnyNotice();
    await sleep(600);
    try {
      await waitFor("Boolean(window.__OH_MAP__)", 40000, "map handle");
    } catch (error) {
      report.debugAfterPlay = await evaluate(`(() => ({ text: document.body.innerText.slice(0, 1500), dialogs: [...document.querySelectorAll('[role=\"dialog\"]')].map((d) => ({ aria: d.getAttribute("aria-label") || "", text: String(d.innerText || "").replace(/\\s+/g, " ").slice(0, 300) })), buttons: [...document.querySelectorAll("button")].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map((b) => String(b.innerText || b.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim()).filter(Boolean).slice(0, 40) }))()`);
      await screenshot("debug-after-play.png");
      throw error;
    }
    await waitFor("!document.body.innerText.includes('DRAWING BORDERS') && !document.body.innerText.includes('SETTLING THE MAP') && !document.body.innerText.includes('Loading tiles')", 180000, "map loaded");
    await waitFor("Boolean(document.querySelector('button[aria-label=\"Open game menu\"]'))", 40000, "HUD");
    await dismissAiPrompt({ quietTarget: 8, maxAttempts: 50 });
    await closeAnyNotice();
    await sleep(900);
  };
  const jumpMap = async (center, zoom) => {
    await evaluate(`(() => { const map = window.__OH_MAP__; if (map) map.jumpTo({ center: ${JSON.stringify(center)}, zoom: ${zoom}, bearing: 0, pitch: 0 }); })()`);
    await sleep(1700);
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const moving = await evaluate(`(() => { const m = window.__OH_MAP__; return Boolean(m && (m.isMoving?.() || m.isZooming?.() || m.isRotating?.())); })()`);
      if (!moving) break;
      await sleep(220);
    }
    await sleep(500);
  };
  const project = async (lng, lat) => evaluate(`(() => { const map = window.__OH_MAP__; const p = map.project([${lng}, ${lat}]); return { x: p.x, y: p.y }; })()`);
  const unitCardState = () => evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const close = document.querySelector('button[aria-label="Close unit card"]');
    if (!close) return null;
    let root = close;
    while (root && root !== document.body && getComputedStyle(root).position !== "fixed") root = root.parentElement;
    const role = root?.querySelector("[data-unit-role]");
    const ship = root?.querySelector("[data-unit-ship]");
    return {
      text: norm(root?.innerText || "").slice(0, 1200),
      role: role ? norm(role.textContent) : null,
      shipId: ship?.getAttribute("data-unit-ship") || null,
      shipText: ship ? norm(ship.innerText || "") : null,
    };
  })()`);
  const closeUnitCard = async () => {
    await evaluate(`(() => { const b = document.querySelector('button[aria-label="Close unit card"]'); if (b) b.click(); })()`);
    await sleep(450);
  };
  const selectUnit = async (unit, zoom, center = null) => {
    await jumpMap(center ?? [unit.lng, unit.lat], zoom);
    const hit = await evaluate(`(() => {
      const map = window.__OH_MAP__;
      const p = map.project([${unit.lng}, ${unit.lat}]);
      const layers = ["units-fill", "units-name"].filter((name) => map.getLayer(name));
      for (let r = 0; r <= 30; r += 3) {
        for (let a = 0; a < (r === 0 ? 1 : 12); a += 1) {
          const x = Math.round(p.x + r * Math.cos((a / 12) * Math.PI * 2));
          const y = Math.round(p.y + r * Math.sin((a / 12) * Math.PI * 2));
          const hits = layers.length ? map.queryRenderedFeatures([x, y], { layers }) : [];
          if (hits.some((f) => f?.properties?.id === ${JSON.stringify(unit.id)})) return { x, y, r };
        }
      }
      return { x: Math.round(p.x), y: Math.round(p.y), r: -1 };
    })()`);
    await closeUnitCard();
    await clickPoint(hit.x, hit.y);
    await sleep(950);
    return { hit, card: await unitCardState() };
  };
  const warRoomButtons = () => evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    return [...document.querySelectorAll("button")].filter((b) => /war room|warroom/i.test((b.getAttribute("aria-label") || "") + " " + (b.getAttribute("title") || "") + " " + norm(b.textContent))).map((b) => ({ label: b.getAttribute("aria-label") || "", title: b.getAttribute("title") || "", text: norm(b.textContent) }));
  })()`);

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");

  // =========================================================================
  // A. Emutopia vs Kiwiland: fronts off, echelon card, deploy form
  // =========================================================================
  await enterGame(EMU_GAME);
  report.emutopia.warRoomButtons = await warRoomButtons();
  requireTrue("Emutopia game shows no War Room button while fronts are off", report.emutopia.warRoomButtons.length === 0, report.emutopia.warRoomButtons);
  await screenshot("emutopia-fronts-off-map.png");

  const emuUnits = emuWorld.units;
  const brigade = emuUnits.find((u) => u.id === "emu-1st-cassowary-guards");
  requireTrue("Emutopia world carries the 1st Cassowary Guards as a brigade", brigade?.echelon === "brigade" && brigade?.maneuverClass === "infantry", { echelon: brigade?.echelon, maneuverClass: brigade?.maneuverClass });
  const selBrigade = await selectUnit(brigade, 6.0);
  report.emutopia.brigadeCard = selBrigade.card;
  await screenshot("emutopia-brigade-role-card.png");
  requireTrue("own brigade's unit card shows its echelon and role (Brigade · Infantry)", Boolean(selBrigade.card) && selBrigade.card.text.includes("1st Cassowary Guards") && selBrigade.card.role === "Brigade · Infantry", selBrigade.card);
  await closeUnitCard();

  // Forces panel via Game menu -> Cheats -> Force Manager.
  const openedMenu = await clickAria("Open game menu");
  requireTrue("game menu opens", openedMenu === true);
  await sleep(1100);
  await waitFor("document.body.innerText.includes('Cheats')", 12000, "Cheats quick action");
  const clickedCheats = await clickButtonContains("Cheats");
  requireTrue("Cheats tool opens", clickedCheats === true);
  await sleep(1400);
  await waitFor("document.body.innerText.includes('Force Manager')", 14000, "Force Manager tool");
  const clickedForces = await clickButtonContains("Force Manager");
  requireTrue("Force Manager opens the Forces panel", clickedForces === true);
  await waitFor("Boolean(document.querySelector('select[aria-label=\"Echelon\"]'))", 10000, "deploy echelon select");
  await sleep(500);
  report.forces.echelonOptions = await evaluate(`[...document.querySelectorAll('select[aria-label="Echelon"] option')].map((o) => o.textContent.trim())`);
  report.forces.roleOptions = await evaluate(`[...document.querySelectorAll('select[aria-label="Formation role"] option')].map((o) => o.textContent.trim())`);
  requireTrue("land deploy form offers Battalion/Brigade/Division echelons and Infantry/Irregular/Mechanized roles",
    JSON.stringify(report.forces.echelonOptions) === JSON.stringify(["Battalion", "Brigade", "Division"])
      && JSON.stringify(report.forces.roleOptions) === JSON.stringify(["Infantry", "Irregular", "Mechanized"]),
    { echelon: report.forces.echelonOptions, role: report.forces.roleOptions });
  await evaluate(`(() => {
    const set = (selector, value) => {
      const el = document.querySelector(selector);
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
      setter.call(el, value);
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    set('select[aria-label="Echelon"]', "division");
    set('select[aria-label="Formation role"]', "irregular");
  })()`);
  await sleep(500);
  report.forces.land = await evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    return { echelon: document.querySelector('select[aria-label="Echelon"]')?.value || "", role: document.querySelector('select[aria-label="Formation role"]')?.value || "", panel: norm([...document.querySelectorAll("strong")].find((el) => norm(el.textContent) === "Forces")?.closest("div")?.parentElement?.innerText || "").slice(0, 500) };
  })()`);
  await screenshot("forces-echelon-and-role.png");
  requireTrue("deploy form selects Division and Irregular", report.forces.land.echelon === "division" && report.forces.land.role === "irregular", report.forces.land);
  // Switch the deploy type to Naval
  await evaluate(`(() => {
    const select = [...document.querySelectorAll("select")].find((el) => [...el.options].some((o) => o.value === "naval") && [...el.options].some((o) => o.value === "infantry"));
    if (!select) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
    setter.call(select, "naval");
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  await waitFor("Boolean(document.querySelector('select[aria-label=\"Ship class\"]'))", 10000, "ship class select");
  await sleep(500);
  report.forces.shipOptions = await evaluate(`[...document.querySelectorAll('select[aria-label="Ship class"] option')].map((o) => ({ value: o.value, label: o.textContent.trim() }))`);
  requireTrue("naval deploy form offers Unclassified + all twelve ship classes", report.forces.shipOptions.length === 13 && report.forces.shipOptions[0].value === "" && ["carrier", "arsenal-cruiser", "cruiser", "destroyer", "frigate", "attack-submarine", "cruise-submarine", "ballistic-submarine", "replenishment-ship", "uav-carrier", "helicopter-carrier", "lst"].every((id) => report.forces.shipOptions.some((o) => o.value === id)), report.forces.shipOptions.map((o) => o.value));
  await evaluate(`(() => {
    const el = document.querySelector('select[aria-label="Ship class"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
    setter.call(el, "arsenal-cruiser");
    el.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await waitFor("Boolean(document.querySelector('[data-ship-info=\"arsenal-cruiser\"]'))", 8000, "arsenal ship info");
  await sleep(450);
  report.forces.shipInfo = await evaluate(`(() => { const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim(); const el = document.querySelector('[data-ship-info="arsenal-cruiser"]'); return norm(el?.innerText || ""); })()`);
  await screenshot("forces-ship-class-arsenal.png");
  requireTrue("choosing Arsenal Cruiser shows HP 90, ratings and its default loadout (72 cruise · 4 interceptors)",
    /Arsenal Cruiser/.test(report.forces.shipInfo) && /HP 90/.test(report.forces.shipInfo)
      && /Air defence Good/.test(report.forces.shipInfo) && /Missile defence Excellent/.test(report.forces.shipInfo)
      && /Anti-ship Good/.test(report.forces.shipInfo) && /Anti-submarine Meh/.test(report.forces.shipInfo)
      && /Default loadout: 72 cruise missiles · 4 interceptors/.test(report.forces.shipInfo),
    report.forces.shipInfo);
  // Carrier: 72 Shahed drones, no air squadrons until embarked.
  await evaluate(`(() => {
    const el = document.querySelector('select[aria-label="Ship class"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
    setter.call(el, "carrier");
    el.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await waitFor("Boolean(document.querySelector('[data-ship-info=\"carrier\"]'))", 8000, "carrier ship info");
  await sleep(400);
  report.forces.carrierInfo = await evaluate(`(() => { const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim(); return norm(document.querySelector('[data-ship-info="carrier"]')?.innerText || ""); })()`);
  requireTrue("choosing the carrier shows HP 120, Excellent air defence and the 72 Shahed drones, no squadrons embarked by default",
    /Aircraft Carrier/.test(report.forces.carrierInfo) && /HP 120/.test(report.forces.carrierInfo) && /Air defence Excellent/.test(report.forces.carrierInfo) && /Default loadout: 72 Shahed drones/.test(report.forces.carrierInfo) && !/air squadron/.test(report.forces.carrierInfo),
    report.forces.carrierInfo);
  await screenshot("forces-ship-class-carrier.png");
  await clickAria("Close forces");
  await sleep(500);

  // =========================================================================
  // B. Update notice preview (desktop + phone)
  // =========================================================================
  const noticeState = () => evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    if (!d) return null;
    const text = norm(d.innerText || "");
    return {
      ariaLabel: d.getAttribute("aria-label") || "",
      text: text.slice(0, 1200),
      lines: [...d.querySelectorAll("li")].map((el) => norm(el.innerText || el.textContent)),
      buttons: [...d.querySelectorAll("button")].map((b) => norm(b.textContent)).filter(Boolean),
      innerWidth,
      horizontalOverflow: d.scrollWidth > d.clientWidth + 2,
      docOverflow: document.documentElement.scrollWidth > innerWidth + 1,
    };
  })()`);
  await evaluate(`location.href = ${JSON.stringify(`${APP}/?updateNotice=${NOTICE_ID}&mapFillProbe=1`)}`);
  await sleep(2500);
  await waitFor(`(() => { const d = document.querySelector('[role="dialog"]'); return Boolean(d && (d.getAttribute("aria-label") || "").includes("The front line goes quiet")); })()`, 35000, "fronts-off notice page 1");
  const notice1 = await noticeState();
  report.notice.desktopPage1 = notice1;
  await screenshot("notice-fronts-off-page1.png");
  requireTrue("notice page 1 is 'The front line goes quiet' and says fronts, call-ups and War Room controls are off, with warring engine still being built",
    notice1?.ariaLabel?.includes("The front line goes quiet") === true && /old battlefield front lines, automatic call-ups and War Room front controls are switched off/.test(notice1.text) && /fighting engine is still being built/.test(notice1.text),
    notice1?.text?.slice(0, 500));
  // Page to the second banner.
  const paged = await evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    if (!d) return false;
    const b = [...d.querySelectorAll("button")].find((el) => /^(Next|Next page|Continue|→)$/i.test(norm(el.textContent)) || /next/i.test(el.getAttribute("aria-label") || ""));
    if (!b) return false;
    b.click();
    return true;
  })()`);
  if (paged) {
    await sleep(900);
    const notice2 = await noticeState();
    report.notice.desktopPage2 = notice2;
    await screenshot("notice-fronts-off-page2.png");
    requireTrue("notice page 2 is 'Twelve hulls, three echelons, a tiny planet' and names the ship classes, payloads, echelons and Tiny Planet Test Range",
      /Twelve hulls, three echelons, a tiny planet/.test(notice2?.ariaLabel || "") && /aircraft carriers, arsenal cruisers, cruisers, air-defence destroyers, ASW frigates/.test(notice2?.text || "") && /Tiny Planet Test Range/.test(notice2?.text || ""),
      notice2?.text?.slice(0, 600));
  } else {
    report.notice.desktopPage2 = null;
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await evaluate(`location.href = ${JSON.stringify(`${APP}/?updateNotice=${NOTICE_ID}&mapFillProbe=1`)}`);
  await sleep(2500);
  await waitFor(`(() => { const d = document.querySelector('[role="dialog"]'); return Boolean(d && (d.getAttribute("aria-label") || "").includes("The front line goes quiet")); })()`, 35000, "phone notice");
  const noticePhone = await noticeState();
  report.notice.phone = noticePhone;
  await screenshot("notice-fronts-off-phone.png");
  requireTrue("phone notice shows the title with no horizontal overflow", noticePhone?.ariaLabel?.includes("The front line goes quiet") === true && noticePhone.horizontalOverflow === false && noticePhone.docOverflow === false, noticePhone ? { aria: noticePhone.ariaLabel, overflow: noticePhone.horizontalOverflow, doc: noticePhone.docOverflow } : null);
  await send("Emulation.clearDeviceMetricsOverride");
  await evaluate(`location.href = ${JSON.stringify(`${APP}/?mapFillProbe=1`)}`);
  await sleep(2200);

  // =========================================================================
  // C. Tiny Planet Test Range: camera, carrier card, arsenal card, division card
  // =========================================================================
  await api("POST", "/api/games", { id: "naval-echelon-test-range", scenarioId: "tiny-planet-test-range", name: TR_GAME, setActive: true });
  await enterGame(TR_GAME);
  const trWorld = await api("GET", "/api/runtime/json/world");
  const trGame = await api("GET", "/api/runtime/json/game");
  report.testRange.world = {
    gameDate: trGame?.gameDate,
    units: trWorld?.units?.length,
    land: (trWorld?.units ?? []).filter((u) => u.echelon).length,
    ships: (trWorld?.units ?? []).filter((u) => u.shipClass).length,
    shipClasses: [...new Set((trWorld?.units ?? []).filter((u) => u.shipClass).map((u) => u.shipClass))].sort(),
    wars: trWorld?.wars?.length ?? 0,
    battlefields: trWorld?.battlefields?.length ?? 0,
    ownerCodes: trWorld?.ownerCodes ?? [],
    projection: trWorld?.projection ?? null,
    background: trWorld?.background ?? null,
  };
  requireTrue("Tiny Planet game serves 40 units (16 land echelons + 24 ships of all 12 classes), no wars, no battlefields, Redland & Blueland, freeform plain-sea map",
    trWorld?.units?.length === 40 && report.testRange.world.land === 16 && report.testRange.world.ships === 24 && report.testRange.world.shipClasses.length === 12
      && report.testRange.world.wars === 0 && report.testRange.world.battlefields === 0
      && JSON.stringify(report.testRange.world.ownerCodes) === JSON.stringify(["Blueland", "Redland"])
      && report.testRange.world.projection?.type === "freeform" && report.testRange.world.background?.kind === "plain",
    report.testRange.world);
  report.testRange.warRoomButtons = await warRoomButtons();
  requireTrue("Tiny Planet game shows no War Room button while fronts are off", report.testRange.warRoomButtons.length === 0, report.testRange.warRoomButtons);
  const camera = await evaluate(`(() => { const m = window.__OH_MAP__; const c = m.getCenter(); return { lng: Math.round(c.lng * 100) / 100, lat: Math.round(c.lat * 100) / 100, zoom: Math.round(m.getZoom() * 10) / 10 }; })()`);
  report.testRange.camera = camera;
  await screenshot("test-range-default-view.png");

  const units = trWorld.units;
  const carrier = units.find((u) => u.id === "red-carrier");
  // Centre the camera a little north of the carrier so its tall card has room
  // above the token and the full header is in the screenshot.
  const selCarrier = await selectUnit(carrier, 5.2, [carrier.lng, carrier.lat + 2.1]);
  report.testRange.carrierCard = selCarrier.card;
  await screenshot("test-range-carrier-card.png");
  requireTrue("carrier card shows RNS Redoubt, the Queen Elizabeth class, HP 120/120, ratings and payload (air squadrons 4/6, Shahed drones 72/72)",
    Boolean(selCarrier.card) && selCarrier.card.text.includes("RNS Redoubt") && selCarrier.card.shipId === "carrier"
      && /HP 120\/120/.test(selCarrier.card.shipText || "") && /Air defence Excellent/.test(selCarrier.card.shipText || "")
      && /Missile defence None/.test(selCarrier.card.shipText || "") && /Anti-ship Excellent/.test(selCarrier.card.shipText || "")
      && /Anti-submarine Good/.test(selCarrier.card.shipText || "") && /Air squadrons 4\/6/.test(selCarrier.card.shipText || "")
      && /Shahed drones 72\/72/.test(selCarrier.card.shipText || ""),
    selCarrier.card);
  await closeUnitCard();

  const arsenal = units.find((u) => u.id === "blue-arsenal-cruiser");
  const selArsenal = await selectUnit(arsenal, 5.6);
  report.testRange.arsenalCard = selArsenal.card;
  await screenshot("test-range-arsenal-card.png");
  requireTrue("arsenal cruiser card shows BNS Hammer, HP 90/90, ballistic 0/36, cruise 72/72 and 4/4 Any interceptors",
    Boolean(selArsenal.card) && selArsenal.card.text.includes("BNS Hammer") && selArsenal.card.shipId === "arsenal-cruiser"
      && /HP 90\/90/.test(selArsenal.card.shipText || "") && /Ballistic missiles 0\/36/.test(selArsenal.card.shipText || "")
      && /Cruise missiles 72\/72/.test(selArsenal.card.shipText || "") && /Interceptors 4\/4/.test(selArsenal.card.shipText || "") && /4 Any/.test(selArsenal.card.shipText || ""),
    selArsenal.card);
  await closeUnitCard();

  const division = units.find((u) => u.id === "red-1st-armoured-division");
  const selDivision = await selectUnit(division, 6.6);
  report.testRange.divisionCard = selDivision.card;
  await screenshot("test-range-division-card.png");
  requireTrue("armoured division card shows 'Division · Armour'", Boolean(selDivision.card) && selDivision.card.text.includes("1st Redland Armoured Division") && selDivision.card.role === "Division · Armour", selDivision.card);
  await closeUnitCard();

  // A second ship: frigate fractional interceptors (0.5 SAM only) in the card.
  const frigate = units.find((u) => u.id === "red-frigate");
  const selFrigate = await selectUnit(frigate, 5.8);
  report.testRange.frigateCard = selFrigate.card;
  await screenshot("test-range-frigate-card.png");
  requireTrue("frigate card shows HP 32/32 and 0.5/0.5 interceptors (0.5 SAM only)",
    Boolean(selFrigate.card) && selFrigate.card.shipId === "frigate" && /HP 32\/32/.test(selFrigate.card.shipText || "") && /Interceptors 0\.5\/0\.5/.test(selFrigate.card.shipText || "") && /0\.5 SAM only/.test(selFrigate.card.shipText || ""),
    selFrigate.card);
  await closeUnitCard();

  await jumpMap([0, 0], 4.2);
  await screenshot("test-range-overview.png");

  requireTrue("no AI provider requests were made during capture", report.aiRequests.length === 0, report.aiRequests);
  requireTrue("no browser console errors were recorded", report.consoleErrors.length === 0, report.consoleErrors);
  report.ok = true;
};

try {
  await run();
} catch (error) {
  report.error = String(error?.stack || error);
} finally {
  try { report.cleanup.liveServer = await (await fetch("http://127.0.0.1:3022/api/games", { signal: AbortSignal.timeout(5000) })).json().then((d) => ({ activeGameId: d.activeGameId, games: d.games.map((g) => g.id) })); } catch (error) { report.cleanup.liveServerError = String(error?.message || error); }
  try { ws?.close(); } catch { /* ignore */ }
  try { if (child) child.kill(); } catch { /* ignore */ }
  await stopServer();
  await sleep(500);
  try {
    if (profile && fs.existsSync(profile)) fs.rmSync(profile, { recursive: true, force: true });
    if (fs.existsSync(DATA)) fs.rmSync(DATA, { recursive: true, force: true });
    report.cleanup.dataDirRemoved = !fs.existsSync(DATA);
  } catch (error) { report.cleanup.removeError = String(error?.message || error); }
  fs.writeFileSync(path.join(OUT, "naval-echelon-ui-report.json"), JSON.stringify(report, null, 2));
  const passed = report.assertions.filter((a) => a.ok).length;
  console.log(`[ui] ${report.ok ? "PASS" : "FAIL"} — ${passed}/${report.assertions.length} assertions, ${report.steps.length} screenshots, consoleErrors=${report.consoleErrors.length}, aiRequests=${report.aiRequests.length}`);
  if (!report.ok) { console.log(report.error); process.exitCode = 1; }
}
