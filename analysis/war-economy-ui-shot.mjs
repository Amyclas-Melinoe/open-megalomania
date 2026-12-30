// Real-UI evidence for the war-economy slice on the rebuilt Emutopia scenario:
// Australia / New Zealand / New Caledonia map, onshore + offshore oil rigs,
// Oil / Gas stockpile, player demolition, occupation, capture and capture
// destruction. Runs against the isolated scenario server on port 3022
// (OH_DATA_DIR=C:\Python\Open Megalomania\analysis\emutopia-data); never the
// live save or port 3000. The occupation and legal-transfer phases seed region
// control in the isolated game world (no AI provider is configured), then use
// the real Timeline 1-month engine-only skip and the real drawers/Ledger.
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = fs.existsSync(path.join(SCRIPT_DIR, "..", "src", "engine", "economy", "modernPreset.js"))
  ? path.resolve(SCRIPT_DIR, "..")
  : path.resolve(SCRIPT_DIR, "..", "open-megalomania");
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = "http://127.0.0.1:3022";
const OUT = path.join(SCRIPT_DIR, "war-economy-ui");
const BUNDLE = path.join(REPO, "scenarios", "emutopia-kiwiland", "emutopia-kiwiland.bundle.json");
const GAME_ID = "emutopia-session";
const GAME_NAME = "Emutopia vs Kiwiland Session";
const START_DATE = "2016-01-01";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
fs.mkdirSync(OUT, { recursive: true });

const apiGet = async (urlPath) => {
  const res = await fetch(`${APP}${urlPath}`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`GET ${urlPath} -> ${res.status}`);
  return res.json();
};
const apiSend = async (method, urlPath, body) => {
  const res = await fetch(`${APP}${urlPath}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${urlPath} -> ${res.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
};
const readGame = () => apiGet("/api/runtime/json/game");
const readWorld = () => apiGet("/api/runtime/json/world");
const readEvents = async () => {
  const raw = await apiGet("/api/runtime/json/events");
  return Array.isArray(raw) ? raw : Array.isArray(raw?.events) ? raw.events : [];
};
const eventSummary = (events) => events.map((event) => ({
  id: event.id, date: event.date, title: event.title, description: event.description,
  code: event.code || "", polity: event.polity || "", token: event.token || "", region: event.region || "",
  tags: Array.isArray(event.tags) ? event.tags : [],
}));

const report = {
  ok: false, steps: [], consoleErrors: [], aiRequests: [], setup: {}, skips: [], events: [],
  rigs: {}, demolition: {}, occupation: {}, capture: {}, ledger: {}, construction: {}, industry: {}, phone: {}, notice: {},
};

// ---- fresh isolated game ----------------------------------------------------
{
  const scenarios = await apiGet("/api/scenarios");
  const listed = (scenarios?.scenarios ?? []).some((entry) => entry.id === "emutopia-kiwiland");
  if (!listed) {
    const bundle = JSON.parse(fs.readFileSync(BUNDLE, "utf8"));
    await apiSend("POST", "/api/scenarios/import", bundle);
    report.setup.importedScenario = true;
  }
  const games = await apiGet("/api/games");
  if ((games?.games ?? []).some((entry) => entry.id === GAME_ID)) {
    await apiSend("DELETE", `/api/games/${GAME_ID}`);
    report.setup.deletedPrevious = true;
  }
  const created = await apiSend("POST", "/api/games", {
    id: GAME_ID, scenarioId: "emutopia-kiwiland", name: GAME_NAME, setActive: true,
  });
  report.setup.gameId = created?.game?.id ?? "";
  report.setup.active = (await apiGet("/api/games"))?.activeGameId === GAME_ID;
  const fresh = await readGame();
  report.setup.startDate = fresh?.startDate ?? "";
  report.setup.gameDate = fresh?.gameDate ?? "";
  const freshWorld = await readWorld();
  report.setup.regions = Object.keys(freshWorld?.regionOwnershipOverrides ?? {});
  report.setup.sites = (freshWorld?.economyDefinition?.tokens?.instances ?? []).length;
  report.setup.buildableTypes = (freshWorld?.economyDefinition?.tokens?.types ?? []).map((type) => ({ id: type.id, label: type.label, coastalOnly: type.coastalOnly === true }));
  report.setup.resources = (freshWorld?.economyDefinition?.resources ?? []).map((resource) => ({ id: resource.id, label: resource.label }));
  report.setup.markers = (freshWorld?.markers ?? []).length;
  report.setup.captureDestructionChance = freshWorld?.economyDefinition?.modern?.captureDestructionChance;
}

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => { const { port } = server.address(); server.close(() => resolve(port)); });
});
const devtoolsPort = await freePort();
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "oh-war-economy-ui-"));
const child = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${devtoolsPort}`, `--user-data-dir=${profile}`, "--window-size=1440,1000", `${APP}/?mapFillProbe=1`,
], { stdio: "ignore" });
let ws;
let debugScreenshot = null;
try {
  let targets = [];
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/list`)).json();
      if (targets.some((target) => target.type === "page")) break;
    } catch { /* not ready */ }
    await sleep(200);
  }
  const page = targets.find((target) => target.type === "page");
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
      const url = message.params?.request?.url || "";
      const method = message.params?.request?.method || "";
      if (method === "POST" && /\/api\/ai\/relay|\/generateContent|api\.openai\.com|api\.anthropic\.com/i.test(url)) {
        report.aiRequests.push({ method, url: url.replace(APP, "").slice(0, 160) });
      }
    }
    if (message.method === "Runtime.exceptionThrown") {
      report.consoleErrors.push((message.params?.exceptionDetails?.exception?.description || message.params?.exceptionDetails?.text || "").slice(0, 300));
    }
    if (message.method === "Runtime.consoleAPICalled" && message.params?.type === "error") {
      report.consoleErrors.push((message.params.args || []).map((arg) => arg.value || arg.description || "").join(" ").slice(0, 300));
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
    await sleep(500);
    const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const file = path.join(OUT, name);
    fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
    report.steps.push({ name, file });
    return file;
  };
  debugScreenshot = screenshot;
  const clickButtonAria = async (label) => evaluate(`(() => {
    const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
    const b = [...document.querySelectorAll("button")].find((el) => el.getAttribute("aria-label") === ${JSON.stringify(label)} && onScreen(el));
    if (!b) return false;
    b.click();
    return true;
  })()`);
  const clickButtonText = async (label) => evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
    const b = [...document.querySelectorAll("button")].find((el) => onScreen(el) && norm(el.textContent) === ${JSON.stringify(label)});
    if (!b) return false;
    b.click();
    return true;
  })()`);
  const dismissAiPrompt = async ({ quietTarget = 8, maxAttempts = 80 } = {}) => {
    let quiet = 0;
    let clicks = 0;
    for (let attempt = 0; attempt < maxAttempts && quiet < quietTarget; attempt += 1) {
      const clicked = await evaluate(`(() => {
        const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
        const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
        const b = [...document.querySelectorAll("button")].find((el) => onScreen(el) && norm(el.textContent) === "Not now");
        if (!b) return false;
        b.click();
        return true;
      })()`);
      if (clicked) { clicks += 1; quiet = 0; await sleep(650); } else { quiet += 1; await sleep(350); }
    }
    return clicks;
  };
  const setInput = async (selector, value) => evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  const setSelect = async (selector, value) => evaluate(`(() => {
    const sel = document.querySelector(${JSON.stringify(selector)});
    if (!sel) return { ok: false, reason: "no select" };
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value").set;
    setter.call(sel, ${JSON.stringify(value)});
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: sel.value === ${JSON.stringify(value)}, value: sel.value, options: [...sel.options].map((o) => ({ value: o.value, disabled: o.disabled, label: o.textContent })) };
  })()`);
  const scrollToHeading = async (panelSelector, heading) => evaluate(`(() => {
    const panel = document.querySelector(${JSON.stringify(panelSelector)});
    if (!panel) return false;
    const target = [...panel.querySelectorAll("*")].find((el) => el.children.length === 0 && String(el.textContent || "").trim() === ${JSON.stringify(heading)});
    if (!target) return false;
    const scroller = [...panel.querySelectorAll("div")].find((el) => el.scrollHeight > el.clientHeight + 10);
    if (!scroller) return false;
    scroller.scrollTop = Math.max(0, target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 8);
    return true;
  })()`);
  const scrollPanelTop = async (panelSelector) => evaluate(`(() => {
    const panel = document.querySelector(${JSON.stringify(panelSelector)});
    if (!panel) return false;
    const scroller = [...panel.querySelectorAll("div")].find((el) => el.scrollHeight > el.clientHeight + 10);
    if (scroller) scroller.scrollTop = 0;
    return Boolean(scroller);
  })()`);
  const scrollToSite = async (panelSelector, siteId) => evaluate(`(() => {
    const panel = document.querySelector(${JSON.stringify(panelSelector)});
    if (!panel) return false;
    const card = panel.querySelector('[data-ledger-site="' + ${JSON.stringify(siteId)} + '"]');
    if (!card) return false;
    const scroller = [...panel.querySelectorAll("div")].find((el) => el.scrollHeight > el.clientHeight + 10);
    if (!scroller) return false;
    scroller.scrollTop = Math.max(0, card.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 8);
    return true;
  })()`);
  const closePanel = async () => { await clickButtonAria("Close panel"); await sleep(650); };
  const enterGame = async ({ first = false } = {}) => {
    await waitFor("document.body.innerText.includes('Games') && document.body.innerText.includes('Settings')", 35000, "menu");
    await sleep(1100);
    await dismissAiPrompt({ quietTarget: 5, maxAttempts: 20 });
    await clickButtonText("Games");
    await sleep(1000);
    await waitFor(`document.body.innerText.includes(${JSON.stringify(GAME_NAME)})`, 30000, "game card");
    await sleep(700);
    await evaluate(`(() => { const b = document.querySelector('button[aria-label="Open"]'); if (b) b.click(); })()`);
    await sleep(2200);
    const entered = await evaluate(`(() => {
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight; };
      const b = [...document.querySelectorAll("button")].find((el) => onScreen(el) && ["Current", "Play"].includes(norm(el.textContent)));
      if (!b) return false;
      b.click();
      return true;
    })()`);
    if (!entered) throw new Error("no Current/Play button");
    await waitFor("document.body.innerText.includes('Exit Game')", 30000, "game screen");
    await sleep(1600);
    await waitFor("Boolean(window.__OH_MAP__)", 30000, "map handle");
    await waitFor("!document.body.innerText.includes('DRAWING BORDERS') && !document.body.innerText.includes('SETTLING THE MAP') && !document.body.innerText.includes('Loading tiles')", 150000, "map loaded");
    await waitFor(`Boolean(document.querySelector('button[aria-label="Construction"]') && document.querySelector('button[aria-label="Construction"]').getBoundingClientRect().width > 0)`, 30000, "Construction HUD button");
    await dismissAiPrompt({ quietTarget: 12, maxAttempts: 70 });
    try { await waitFor(`!document.body.innerText.includes("can't be used: no endpoint set")`, 15000, "AI toast clear"); } catch { /* harmless */ }
    await sleep(first ? 1200 : 900);
  };
  const jumpTo = async (center, zoom, name) => {
    await evaluate(`(() => { const map = window.__OH_MAP__; if (map) map.jumpTo({ center: ${JSON.stringify(center)}, zoom: ${zoom}, bearing: 0, pitch: 0 }); })()`);
    await sleep(2400);
    if (name) await screenshot(name);
  };
  const skipMonth = async (targetTick) => {
    const clickMonth = async () => {
      const tryClick = () => evaluate(`(() => {
        const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
        const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
        const b = [...document.querySelectorAll("button")].find((el) => onScreen(el) && /1 month$/i.test(norm(el.textContent)));
        if (!b) return false;
        b.click();
        return true;
      })()`);
      if (await tryClick()) return true;
      await clickButtonAria("Timeline");
      await sleep(1000);
      if (await tryClick()) return true;
      await sleep(900);
      return tryClick();
    };
    const clicked = await clickMonth();
    if (!clicked) throw new Error(`could not click 1 month for tick ${targetTick}`);
    const deadline = Date.now() + 120000;
    let game = null;
    let world = null;
    while (Date.now() < deadline) {
      try {
        const [g, w] = await Promise.all([readGame(), readWorld()]);
        game = g;
        world = w;
        if (Number(w?.economy?.ticks ?? 0) >= targetTick && g?.gameDate && g.gameDate !== START_DATE) break;
      } catch { /* write in flight */ }
      await sleep(650);
    }
    if (!game?.gameDate || game.gameDate === START_DATE) throw new Error(`skip to tick ${targetTick} did not land`);
    await sleep(1600);
    await dismissAiPrompt({ quietTarget: 4, maxAttempts: 15 });
    await sleep(450);
    const events = await readEvents();
    return { game, world, events };
  };
  const worldSnapshot = (world, game) => {
    const e = world?.economy ?? {};
    const tokens = e.tokens ?? {};
    const siteIds = [
      "emu-office-qld", "emu-welfare-qld", "emu-power-qld", "emu-factory-qld", "emu-metal-qld", "emu-offshore-rig-qld",
      "emu-welfare-tas", "emu-rig-wa", "emu-offshore-rig-qld",
    ];
    const tokenView = {};
    for (const id of siteIds) {
      const t = tokens[id];
      if (t) tokenView[id] = { owner: t.owner || "", type: t.type, label: t.label, capacity: t.capacity, occupiedBy: t.occupiedBy || "", reserve: t.reserve };
      else tokenView[id] = null;
    }
    return {
      gameDate: game?.gameDate ?? "",
      ticks: e.ticks ?? 0,
      stocks: e.polities?.Emutopia?.stocks ?? null,
      fuelFlow: {
        output: e.polities?.Emutopia?.flows?.output?.fuel ?? null,
        consumed: e.polities?.Emutopia?.flows?.consumed?.fuel ?? null,
      },
      factory: e.polities?.Emutopia?.factory ?? null,
      tokensCount: Object.keys(tokens).length,
      pendingOrders: Array.isArray(e.modern?.pendingOrders) ? e.modern.pendingOrders.length : null,
      constructions: Object.values(e.modern?.constructions ?? {}).map((p) => ({ id: p.id, kind: p.kind, label: p.label, tokenId: p.tokenId, tokenType: p.tokenType, progress: p.progressICDays, ic: p.icAllocated, status: p.status })),
      sites: tokenView,
      builtRigs: Object.entries(tokens).filter(([, t]) => ["onshore_rig", "offshore_rig"].includes(String(t.type))).map(([id, t]) => ({ id, label: t.label, type: t.type, owner: t.owner || "", region: t.region, capacity: t.capacity, reserve: t.reserve })),
      markers: (world?.markers ?? []).filter((m) => m?.economySite && ["emu-office-qld", "emu-welfare-qld", "emu-power-qld", "emu-factory-qld", "emu-welfare-tas"].includes(m.economySite.tokenId)).map((m) => ({ id: m.id, tokenId: m.economySite.tokenId, ownerCode: m.ownerCode || "", status: m.status || "active" })),
    };
  };
  const eventCards = async () => evaluate(`(() => {
    const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
    const cards = [...document.querySelectorAll("[data-event-id]")].filter(onScreen);
    return { count: cards.length, cards: cards.map((el) => ({ id: el.getAttribute("data-event-id"), text: el.innerText.replace(/\\s+/g, " ").trim().slice(0, 500) })) };
  })()`);
  const ensureEvents = async ({ reveal = true } = {}) => {
    let cards = await eventCards();
    if (cards.count === 0) {
      await clickButtonAria("Events");
      await sleep(1000);
      cards = await eventCards();
      if (cards.count === 0) {
        await clickButtonAria("Events");
        await sleep(1000);
        cards = await eventCards();
      }
    }
    if (reveal) {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const clicked = await evaluate(`(() => {
          const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
          const b = [...document.querySelectorAll("button")].find((el) => onScreen(el) && /^Skip to end/i.test(String(el.textContent || "").replace(/\\s+/g, " ").trim()));
          if (!b) return false;
          b.click();
          return true;
        })()`);
        if (!clicked) break;
        await sleep(650);
      }
      await sleep(500);
    }
    return eventCards();
  };
  const constructionState = async () => evaluate(`(() => {
    const panel = document.querySelector("[data-oh-construction]");
    if (!panel) return null;
    const text = panel.innerText || "";
    const pool = {};
    for (const el of panel.querySelectorAll("[data-construction-pool-metric]")) pool[el.getAttribute("data-construction-pool-metric")] = el.innerText.replace(/\\s+/g, " ").trim();
    return {
      view: panel.getAttribute("data-construction-view"),
      pool,
      projects: [...panel.querySelectorAll("[data-construction-project]")].map((el) => ({ id: el.getAttribute("data-construction-project"), kind: el.getAttribute("data-construction-project-kind"), status: el.getAttribute("data-construction-project-status"), text: el.innerText.replace(/\\s+/g, " ").trim().slice(0, 500) })),
      pending: [...panel.querySelectorAll("[data-construction-pending]")].map((el) => ({ index: el.getAttribute("data-construction-pending"), type: el.getAttribute("data-construction-pending-type"), text: el.innerText.replace(/\\s+/g, " ").trim().slice(0, 260) })),
      feedback: (panel.querySelector("[data-construction-feedback]")?.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 240),
      overflowX: panel.scrollWidth > panel.clientWidth + 2,
    };
  })()`);
  const industryState = async () => evaluate(`(() => {
    const panel = document.querySelector("[data-oh-industry]");
    if (!panel) return null;
    const pool = {};
    for (const el of panel.querySelectorAll("[data-industry-pool-metric]")) pool[el.getAttribute("data-industry-pool-metric")] = el.innerText.replace(/\\s+/g, " ").trim();
    return { view: panel.getAttribute("data-industry-view"), pool, text: (panel.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 900) };
  })()`);
  const ledgerState = async (siteIds = []) => evaluate(`(() => {
    const panel = document.querySelector("[data-oh-ledger]");
    if (!panel) return null;
    const sites = {};
    for (const id of ${JSON.stringify(siteIds)}) {
      const card = panel.querySelector('[data-ledger-site="' + id + '"]');
      sites[id] = card ? card.innerText.replace(/\\s+/g, " ").trim().slice(0, 520) : null;
    }
    const resources = {};
    for (const el of panel.querySelectorAll("[data-ledger-resource]")) resources[el.getAttribute("data-ledger-resource")] = el.innerText.replace(/\\s+/g, " ").trim().slice(0, 260);
    return { view: panel.getAttribute("data-ledger-view"), sites, resources, text: (panel.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 1200), overflowX: panel.scrollWidth > panel.clientWidth + 2 };
  })()`);
  const openConstruction = async () => {
    await closePanel();
    await clickButtonAria("Close ledger");
    await clickButtonAria("Close industry");
    if (!(await clickButtonAria("Construction"))) throw new Error("Construction HUD button not clickable");
    await waitFor(`Boolean(document.querySelector('[data-oh-construction]') && document.querySelector('[data-oh-construction]').getAttribute('data-construction-view') === 'construction')`, 20000, "Construction drawer");
    await sleep(1100);
  };
  const openLedger = async () => {
    await closePanel();
    await clickButtonAria("Close industry");
    await clickButtonAria("Close construction");
    if (!(await clickButtonAria("Ledger"))) throw new Error("Ledger HUD button not clickable");
    await waitFor("Boolean(document.querySelector('[data-oh-ledger]'))", 20000, "Ledger drawer");
    await sleep(1100);
  };
  const openIndustry = async () => {
    await closePanel();
    await clickButtonAria("Close ledger");
    await clickButtonAria("Close construction");
    if (!(await clickButtonAria("Industry"))) throw new Error("Industry HUD button not clickable");
    await waitFor(`Boolean(document.querySelector('[data-oh-industry]') && document.querySelector('[data-oh-industry]').getAttribute('data-industry-view') === 'industry')`, 20000, "Industry drawer");
    await sleep(1100);
  };
  const reloadGame = async () => {
    await evaluate(`location.href = ${JSON.stringify(`${APP}/?mapFillProbe=1`)}`);
    await sleep(2800);
    await enterGame();
  };
  const seedWorld = async (mutate) => {
    const world = await readWorld();
    mutate(world);
    await apiSend("PUT", "/api/runtime/json/world", world);
    await sleep(600);
  };
  const closeDrawers = async () => {
    await closePanel();
    await clickButtonAria("Close ledger");
    await clickButtonAria("Close construction");
    await clickButtonAria("Close industry");
    await sleep(700);
  };

  // ---- open the fresh game --------------------------------------------------
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  await waitFor("document.body.innerText.includes('Games') && document.body.innerText.includes('Settings')", 35000, "menu");
  await evaluate(`(() => {
    localStorage.setItem("oh-first-setup", "1");
    localStorage.setItem("oh:analytics-consent", JSON.stringify({ choice: "no", at: new Date().toISOString() }));
    localStorage.setItem("oh-update-note-seen", "2026-12-war-economy");
    localStorage.setItem("ai_gemini_default_chain_v3", "1");
    location.reload();
  })()`);
  await sleep(1800);
  await enterGame({ first: true });
  await closePanel();

  // ---- map evidence: real Australia / New Zealand / New Caledonia geography -
  await jumpTo([145, -30], 3.05, "map-australia-nz-kaguland.png");
  await jumpTo([133.8, -27.8], 4.0, "map-australia.png");
  await jumpTo([172, -33], 3.62, "map-new-zealand-kaguland.png");
  await closePanel();

  // ---- build offshore + onshore oil rigs through the real Construction form -
  await openConstruction();
  await scrollPanelTop("[data-oh-construction]");
  await sleep(500);
  report.construction.before = await constructionState();
  await scrollToHeading("[data-oh-construction]", "Manage an existing site");
  await sleep(600);
  await screenshot("construction-manage-existing.png");
  await scrollToHeading("[data-oh-construction]", "Start a construction project");
  await sleep(600);
  // wait for the region catalog so the picker has options
  await waitFor("(() => { const s = document.querySelector('[data-construction-region-select]'); return Boolean(s && !s.disabled && s.options.length > 1); })()", 20000, "region picker");
  await setSelect("[data-construction-site-type]", "offshore_rig");
  await sleep(900);
  const regionPick = await evaluate(`(() => { const s = document.querySelector('[data-construction-region-select]'); return s ? [...s.options].map((o) => ({ value: o.value, label: o.textContent })) : []; })()`);
  report.construction.offshoreRegions = regionPick;
  const offRegion = await setSelect("[data-construction-region-select]", "EMU-VIC");
  if (!offRegion.ok) throw new Error(`EMU-VIC not in offshore region picker: ${JSON.stringify(offRegion)}`);
  await sleep(500);
  await setInput("[data-construction-capacity]", "1");
  await setInput("[data-construction-label]", "Bass Strait Offshore Rig");
  await setInput("[data-construction-ic]", "10");
  await sleep(900);
  report.construction.offshoreForm = await evaluate(`(() => {
    const form = document.querySelector('[data-construction-form]');
    return { text: form ? form.innerText.replace(/\\s+/g, " ").trim().slice(0, 1300) : "", submitDisabled: Boolean(document.querySelector('[data-construction-submit]')?.disabled), region: document.querySelector('[data-construction-region-select]')?.value ?? "", type: document.querySelector('[data-construction-site-type]')?.value ?? "" };
  })()`);
  await screenshot("construction-offshore-rig-filled.png");
  // phone layout of the offshore rig form before submitting
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(1200);
  await scrollToHeading("[data-oh-construction]", "Start a construction project");
  await sleep(500);
  report.phone.offshoreForm = await evaluate(`(() => { const panel = document.querySelector('[data-oh-construction]'); const r = panel.getBoundingClientRect(); return { innerWidth: window.innerWidth, x: Math.round(r.x), width: Math.round(r.width), height: Math.round(r.height), scrollWidth: panel.scrollWidth, clientWidth: panel.clientWidth, horizontalOverflow: panel.scrollWidth > panel.clientWidth + 2, bodyOverflow: document.documentElement.scrollWidth > window.innerWidth + 2 }; })()`);
  await screenshot("construction-phone-offshore.png");
  await send("Emulation.clearDeviceMetricsOverride");
  await sleep(1000);
  await scrollToHeading("[data-oh-construction]", "Start a construction project");
  await sleep(500);
  await evaluate(`(() => { document.querySelector('[data-construction-submit]').click(); })()`);
  await sleep(1200);
  report.construction.afterOffshore = await constructionState();

  // Onshore rig in Western Australia.
  await setSelect("[data-construction-site-type]", "onshore_rig");
  await sleep(800);
  const onRegion = await setSelect("[data-construction-region-select]", "EMU-WA");
  if (!onRegion.ok) throw new Error(`EMU-WA not in onshore region picker: ${JSON.stringify(onRegion)}`);
  await sleep(400);
  await setInput("[data-construction-capacity]", "1");
  await setInput("[data-construction-label]", "Pilbara Onshore Rig");
  await setInput("[data-construction-ic]", "10");
  await sleep(900);
  report.construction.onshoreForm = await evaluate(`(() => { const form = document.querySelector('[data-construction-form]'); return { text: form ? form.innerText.replace(/\\s+/g, " ").trim().slice(0, 1100) : "", submitDisabled: Boolean(document.querySelector('[data-construction-submit]')?.disabled) }; })()`);
  await screenshot("construction-onshore-rig-filled.png");
  await evaluate(`(() => { document.querySelector('[data-construction-submit]').click(); })()`);
  await sleep(1200);
  await scrollToHeading("[data-oh-construction]", "Queued orders");
  await sleep(600);
  report.construction.rigsQueued = await constructionState();
  await screenshot("construction-rigs-queued.png");
  await closeDrawers();

  // ---- ticks 1-4: rigs are built, Oil / Gas stockpile grows -----------------
  for (let target = 1; target <= 4; target += 1) {
    const landed = await skipMonth(target);
    const snap = worldSnapshot(landed.world, landed.game);
    const tickEvents = landed.events.filter((event) => event.date === landed.game.gameDate).map((event) => ({ title: event.title, description: event.description, code: event.code || "" }));
    report.skips.push({ targetTick: target, gameDate: landed.game.gameDate, world: snap, events: tickEvents });
  }
  const lastRigEvents = await ensureEvents();
  report.rigs.eventsAfterTick4 = { panel: lastRigEvents, asset: report.skips.flatMap((entry) => entry.events) };
  await screenshot("events-rigs-complete.png");
  await closePanel();

  // Ledger: Oil / Gas stockpile and rig sites.
  await openLedger();
  await scrollToHeading("[data-oh-ledger]", "Stocks & demand");
  await sleep(700);
  report.ledger.afterRigs = await ledgerState(["emu-rig-wa", "emu-offshore-rig-qld"]);
  await screenshot("ledger-oil-gas-stockpile.png");
  await scrollToHeading("[data-oh-ledger]", "Sites");
  await sleep(700);
  report.ledger.sitesAfterRigs = await ledgerState(["emu-office-qld", "emu-welfare-tas"]);
  await screenshot("ledger-sites-after-rigs.png");
  await closeDrawers();

  // ---- demolish Tasmanian Welfare (no refund) -------------------------------
  await openConstruction();
  await scrollToHeading("[data-oh-construction]", "Manage an existing site");
  await sleep(700);
  const demolitionSite = await setSelect("[data-construction-change-site]", "emu-welfare-tas");
  if (!demolitionSite.ok) throw new Error(`Tasmanian Welfare not selectable: ${JSON.stringify(demolitionSite)}`);
  await sleep(700);
  const demolitionAction = await setSelect("[data-construction-change-action]", "demolish");
  if (!demolitionAction.ok) throw new Error(`Demolish action not selectable: ${JSON.stringify(demolitionAction)}`);
  await sleep(900);
  report.demolition.form = await evaluate(`(() => {
    const form = document.querySelector('[data-construction-change-form]');
    return {
      site: document.querySelector('[data-construction-change-site]')?.value ?? "",
      action: document.querySelector('[data-construction-change-action]')?.value ?? "",
      warning: (document.querySelector('[data-construction-demolish-warning]')?.innerText || '').replace(/\\s+/g, ' ').trim(),
      text: form ? form.innerText.replace(/\\s+/g, " ").trim().slice(0, 1000) : "",
      submitLabel: (document.querySelector('[data-construction-change-submit]')?.innerText || "").trim(),
      submitDisabled: Boolean(document.querySelector('[data-construction-change-submit]')?.disabled),
    };
  })()`);
  await screenshot("construction-demolish-filled.png");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(1200);
  await scrollToHeading("[data-oh-construction]", "Manage an existing site");
  await sleep(500);
  await screenshot("construction-phone-demolish.png");
  await send("Emulation.clearDeviceMetricsOverride");
  await sleep(1000);
  await scrollToHeading("[data-oh-construction]", "Manage an existing site");
  await sleep(500);
  await evaluate(`(() => { document.querySelector('[data-construction-change-submit]').click(); })()`);
  await sleep(1200);
  await scrollToHeading("[data-oh-construction]", "Queued orders");
  await sleep(600);
  report.demolition.queued = await constructionState();
  await screenshot("construction-demolition-queued.png");
  await closeDrawers();

  // ---- tick 5: demolition applied -------------------------------------------
  {
    const landed = await skipMonth(5);
    const snap = worldSnapshot(landed.world, landed.game);
    const tickEvents = landed.events.filter((event) => event.date === landed.game.gameDate).map((event) => ({ title: event.title, description: event.description, code: event.code || "" }));
    report.skips.push({ targetTick: 5, gameDate: landed.game.gameDate, world: snap, events: tickEvents });
    report.demolition.after = snap;
    report.demolition.events = tickEvents;
  }
  const demolishCards = await ensureEvents();
  report.demolition.panel = demolishCards;
  await screenshot("events-site-demolished.png");
  await closePanel();
  await openLedger();
  await scrollToHeading("[data-oh-ledger]", "Sites");
  await sleep(700);
  report.ledger.afterDemolition = await ledgerState(["emu-welfare-tas", "emu-office-tas"]);
  await screenshot("ledger-after-demolition.png");
  await closeDrawers();

  // ---- seed an occupation of Queensland, then a legal transfer --------------
  // Isolated evidence setup: Queensland's controller becomes Kiwiland while
  // Emutopia remains legal sovereign (regionControlOps "control" semantics).
  await seedWorld((world) => {
    world.regionOwnershipOverrides = { ...(world.regionOwnershipOverrides ?? {}), "EMU-QLD": "Kiwiland" };
    world.regionSovereigntyOverrides = { ...(world.regionSovereigntyOverrides ?? {}), "EMU-QLD": "Emutopia" };
  });
  report.occupation.seed = { region: "EMU-QLD", controller: "Kiwiland", sovereign: "Emutopia" };
  await reloadGame();

  // Tick 6: 2016-06-29 — occupation resolves; roll destroys office + power.
  {
    const landed = await skipMonth(6);
    const snap = worldSnapshot(landed.world, landed.game);
    const tickEvents = landed.events.filter((event) => event.date === landed.game.gameDate).map((event) => ({ title: event.title, description: event.description, code: event.code || "" }));
    report.skips.push({ targetTick: 6, gameDate: landed.game.gameDate, world: snap, events: tickEvents });
    report.occupation.after = snap;
    report.occupation.events = tickEvents;
  }
  const occupationCards = await ensureEvents();
  report.occupation.panel = occupationCards;
  await screenshot("events-occupation-destruction.png");
  await closePanel();

  await openLedger();
  await scrollToHeading("[data-oh-ledger]", "Sites");
  await sleep(700);
  await scrollToSite("[data-oh-ledger]", "emu-welfare-qld");
  await sleep(700);
  report.ledger.occupied = await ledgerState(["emu-office-qld", "emu-welfare-qld", "emu-power-qld", "emu-factory-qld"]);
  await screenshot("ledger-occupied-sites.png");
  await closeDrawers();

  await openConstruction();
  await scrollToHeading("[data-oh-construction]", "Manage an existing site");
  await sleep(700);
  report.construction.occupied = await evaluate(`(() => {
    const form = document.querySelector('[data-construction-change-form]');
    const select = document.querySelector('[data-construction-change-site]');
    const values = select ? [...select.options].map((o) => o.value) : [];
    return {
      text: form ? form.innerText.replace(/\\s+/g, " ").trim().slice(0, 650) : "",
      optionCount: values.length,
      qldOptions: values.filter((value) => value.includes('qld')),
      occupiedQldExcluded: !values.includes('emu-welfare-qld') && !values.includes('emu-factory-qld'),
      hasOccupiedNote: /occupation/i.test(form?.innerText || ""),
    };
  })()`);
  await screenshot("construction-occupied-note.png");
  await closeDrawers();

  await openIndustry();
  await scrollPanelTop("[data-oh-industry]");
  await sleep(600);
  report.industry.occupied = await industryState();
  report.industry.occupiedNote = (report.industry.occupied?.text.match(/[^.]*occup[^.]*\\./i) || [""])[0];
  await screenshot("industry-occupied-pool.png");
  await closeDrawers();

  // ---- legal transfer: sovereignty moves to the controller (Kiwiland) ------
  await seedWorld((world) => {
    world.regionOwnershipOverrides = { ...(world.regionOwnershipOverrides ?? {}), "EMU-QLD": "Kiwiland" };
    if (world.regionSovereigntyOverrides) delete world.regionSovereigntyOverrides["EMU-QLD"];
  });
  report.capture.seed = { region: "EMU-QLD", controller: "Kiwiland", sovereign: "Kiwiland" };
  await reloadGame();

  // Tick 7: 2016-07-29 — Cassowary Welfare captured by Kiwiland; Shipyard destroyed.
  {
    const landed = await skipMonth(6 + 1);
    const snap = worldSnapshot(landed.world, landed.game);
    const tickEvents = landed.events.filter((event) => event.date === landed.game.gameDate).map((event) => ({ title: event.title, description: event.description, code: event.code || "" }));
    report.skips.push({ targetTick: 7, gameDate: landed.game.gameDate, world: snap, events: tickEvents });
    report.capture.after = snap;
    report.capture.events = tickEvents;
  }
  const captureCards = await ensureEvents();
  report.capture.panel = captureCards;
  await screenshot("events-capture-and-destruction.png");
  await closePanel();

  await openLedger();
  await scrollToHeading("[data-oh-ledger]", "Sites");
  await sleep(700);
  await scrollToSite("[data-oh-ledger]", "emu-metal-sa");
  await sleep(700);
  report.ledger.afterCaptureEmutopia = await ledgerState(["emu-office-qld", "emu-welfare-qld", "emu-power-qld", "emu-factory-qld"]);
  await screenshot("ledger-after-capture-emutopia.png");
  // View Kiwiland's books: captured Cassowary Welfare is now theirs.
  const switched = await evaluate(`(() => {
    const panel = document.querySelector('[data-oh-ledger]');
    if (!panel) return false;
    const b = [...panel.querySelectorAll("button")].find((el) => /Kiwiland/.test(el.innerText || "") && !/Back to/i.test(el.innerText || ""));
    if (!b) return false;
    b.click();
    return true;
  })()`);
  report.ledger.switchedToKiwiland = switched;
  if (switched) {
    await sleep(1100);
    await scrollToHeading("[data-oh-ledger]", "Sites");
    await sleep(700);
    report.ledger.afterCaptureKiwiland = await ledgerState(["emu-office-qld", "emu-welfare-qld", "emu-power-qld", "emu-factory-qld", "emu-metal-qld", "emu-offshore-rig-qld"]);
    await screenshot("ledger-kiwiland-captured-sites.png");
  }
  await closeDrawers();

  // ---- final map view of Queensland after the capture -----------------------
  await jumpTo([145.5, -22.5], 5.2, "map-queensland-after-capture.png");

  // ---- update notice --------------------------------------------------------
  await evaluate(`location.href = ${JSON.stringify(`${APP}/?updateNotice=2026-12-war-economy`)}`);
  await sleep(2800);
  await waitFor("document.body.innerText.includes('Rigs, raids and real geography')", 25000, "war-economy notice");
  await sleep(900);
  report.notice = await evaluate(`({ titleSeen: document.body.innerText.includes("Rigs, raids and real geography"), excerpt: document.body.innerText.replace(/\\s+/g, " ").trim().slice(0, 900) })`);
  await screenshot("update-notice-war-economy.png");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(1200);
  await screenshot("update-notice-war-economy-phone.png");
  await send("Emulation.clearDeviceMetricsOverride");

  report.aiRequestsSeen = report.aiRequests.length;
  report.ok = true;
} catch (error) {
  report.error = String(error?.message || error);
  console.error("FAILED:", report.error);
  try {
    if (debugScreenshot) report.failureScreenshot = await debugScreenshot("war-economy-failure.png");
  } catch { /* ignore */ }
} finally {
  fs.writeFileSync(path.join(OUT, "war-economy-ui-report.json"), JSON.stringify(report, null, 2));
  try { ws?.close(); } catch { /* ignore */ }
  child.kill();
  await sleep(700);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
}
console.log(JSON.stringify({
  ok: report.ok,
  error: report.error,
  steps: report.steps.map((step) => step.name),
  consoleErrors: report.consoleErrors,
  aiRequestsSeen: report.aiRequestsSeen,
  setup: report.setup,
  skips: report.skips.map((entry) => ({ tick: entry.targetTick, date: entry.gameDate, events: entry.events.map((event) => event.description), oilGas: entry.world.stocks?.fuel, fuelFlow: entry.world.fuelFlow, constructions: entry.world.constructions.map((p) => `${p.label}:${p.progress}`), qld: entry.world.sites["emu-welfare-qld"], tasWelfare: entry.world.sites["emu-welfare-tas"] })),
  constructionOffshore: report.construction.offshoreForm,
  constructionQueued: report.construction.rigsQueued?.pending?.map((order) => order.text),
  demolition: report.demolition.form,
  occupation: report.occupation,
  capture: report.capture,
  ledgerOccupied: report.ledger.occupied,
  ledgerKiwiland: report.ledger.afterCaptureKiwiland,
  constructionOccupiedNote: report.construction.occupied,
  industryOccupied: report.industry.occupied?.pool,
  phone: report.phone,
  noticeTitle: report.notice?.titleSeen,
}, null, 2));
if (!report.ok) process.exitCode = 1;
