// Real-UI evidence for the playable modern economy on the shipped Emutopia
// scenario: start two production lines, change tax, queue an expansion and a
// retool through the real draws, advance real engine-only months, and confirm
// the completion notices, the Ledger and the phone layouts.
//
// Requires the isolated scenario server on http://127.0.0.1:3022 with
// OH_DATA_DIR=C:\Python\Open Megalomania\analysis\emutopia-data (never the
// live save or port 3000). The script imports the bundle if needed, replaces
// the isolated "emutopia-session" game with a fresh one, and opens a temporary
// headless Chrome profile.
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
const OUT = path.join(SCRIPT_DIR, "playable-modern-ui");
const BUNDLE = path.join(REPO, "scenarios", "emutopia-kiwiland", "emutopia-kiwiland.bundle.json");
const GAME_ID = "emutopia-session";
const GAME_NAME = "Emutopia vs Kiwiland Session";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
fs.mkdirSync(OUT, { recursive: true });

const apiGet = async (urlPath) => {
  const res = await fetch(`${APP}${urlPath}`, { signal: AbortSignal.timeout(15000) });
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
  if (!res.ok) throw new Error(`${method} ${urlPath} -> ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
};
const readGame = () => apiGet("/api/runtime/json/game");
const readWorld = () => apiGet("/api/runtime/json/world");
const readEvents = async () => {
  const raw = await apiGet("/api/runtime/json/events");
  return Array.isArray(raw) ? raw : Array.isArray(raw?.events) ? raw.events : [];
};
const eventSummary = (events) => events.map((event) => ({
  id: event.id,
  date: event.date,
  title: event.title,
  description: event.description,
  code: event.code || "",
  polity: event.polity || "",
  source: event.source || "",
  tags: Array.isArray(event.tags) ? event.tags : [],
}));

const report = { ok: false, steps: [], consoleErrors: [], aiRequests: [], setup: {}, map: {}, industry: {}, construction: {}, skips: [], events: {}, ledger: {}, phone: {}, notice: {} };

// ---- isolated fresh game ----------------------------------------------------
{
  const scenarios = await apiGet("/api/scenarios");
  const listed = (scenarios?.scenarios ?? []).some((entry) => entry.id === "emutopia-kiwiland");
  if (!listed) {
    const bundle = JSON.parse(fs.readFileSync(BUNDLE, "utf8"));
    const imported = await apiSend("POST", "/api/scenarios/import", bundle);
    report.setup.importedScenario = imported?.scenario?.id ?? "";
  }
  const games = await apiGet("/api/games");
  const existing = (games?.games ?? []).find((entry) => entry.id === GAME_ID);
  if (existing) {
    await apiSend("DELETE", `/api/games/${GAME_ID}`);
    report.setup.deletedPrevious = true;
  }
  const created = await apiSend("POST", "/api/games", {
    id: GAME_ID,
    scenarioId: "emutopia-kiwiland",
    name: GAME_NAME,
    setActive: true,
  });
  report.setup.gameId = created?.game?.id ?? "";
  report.setup.scenarioId = created?.game?.scenarioId ?? "";
  report.setup.name = created?.game?.name ?? "";
  report.setup.active = (await apiGet("/api/games"))?.activeGameId === GAME_ID;
  const fresh = await readGame();
  report.setup.startDate = fresh?.startDate ?? "";
  report.setup.gameDate = fresh?.gameDate ?? "";
  const freshWorld = await readWorld();
  report.setup.hasEconomyBeforeFirstTick = Object.hasOwn(freshWorld ?? {}, "economy");
  report.setup.economySites = (freshWorld?.economyDefinition?.tokens?.instances ?? []).length;
}

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => { const { port } = server.address(); server.close(() => resolve(port)); });
});
const devtoolsPort = await freePort();
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "oh-playable-modern-ui-"));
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
    const b = [...document.querySelectorAll('button')].find((el) => el.getAttribute('aria-label') === ${JSON.stringify(label)} && onScreen(el));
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
  // The first-run AI setup prompt can appear after the map settles or when a
  // skip notices no provider is configured. Dismiss it the way a player would
  // ("Not now") so the evidence shows the game, not the modal. The skip stays
  // engine-only: no provider is ever configured or called.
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
    return { ok: sel.value === ${JSON.stringify(value)}, value: sel.value, options: [...sel.options].map((o) => ({ value: o.value, disabled: o.disabled })) };
  })()`);
  const scrollToHeading = async (panelSelector, heading) => evaluate(`(() => {
    const panel = document.querySelector(${JSON.stringify(panelSelector)});
    if (!panel) return false;
    const target = [...panel.querySelectorAll("*")].find((el) => el.children.length === 0 && String(el.textContent || "").trim() === ${JSON.stringify(heading)});
    if (!target) return false;
    const scroller = [...panel.querySelectorAll("div")].find((el) => el.scrollHeight > el.clientHeight + 10);
    if (!scroller) return false;
    scroller.scrollTop = Math.max(0, target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 8);
    return { scrollTop: Math.round(scroller.scrollTop), scrollHeight: scroller.scrollHeight, clientHeight: scroller.clientHeight };
  })()`);
  const scrollPanelTop = async (panelSelector) => evaluate(`(() => {
    const panel = document.querySelector(${JSON.stringify(panelSelector)});
    if (!panel) return false;
    const scroller = [...panel.querySelectorAll("div")].find((el) => el.scrollHeight > el.clientHeight + 10);
    if (scroller) scroller.scrollTop = 0;
    return Boolean(scroller);
  })()`);

  // ---- open the fresh game --------------------------------------------------
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  await waitFor("document.body.innerText.includes('Games') && document.body.innerText.includes('Settings')", 30000, "menu");
  await evaluate(`(() => {
    localStorage.setItem("oh-first-setup", "1");
    localStorage.setItem("oh:analytics-consent", JSON.stringify({ choice: "no", at: new Date().toISOString() }));
    localStorage.setItem("oh-update-note-seen", "2026-12-industry-orders");
    localStorage.setItem("ai_gemini_default_chain_v3", "1");
    location.reload();
  })()`);
  await sleep(1800);
  await clickButtonText("Games");
  await waitFor(`document.body.innerText.includes(${JSON.stringify(GAME_NAME)})`, 30000, "game card");
  await sleep(700);
  const door = await evaluate(`(() => { const b = document.querySelector('button[aria-label="Open"]'); if (b) { b.click(); return true; } return false; })()`);
  if (door) await sleep(2300);
  const entered = await evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const visible = (el) => Boolean(el && el.getClientRects().length && el.getBoundingClientRect().width > 0);
    const b = [...document.querySelectorAll("button")].find((el) => visible(el) && ["Current", "Play"].includes(norm(el.textContent)));
    if (!b) return false;
    b.click();
    return true;
  })()`);
  if (!entered) throw new Error("no Current/Play button");
  await waitFor("document.body.innerText.includes('Exit Game')", 30000, "game screen");
  await sleep(1600);
  let quiet = 0;
  for (let attempt = 0; attempt < 50 && quiet < 3; attempt += 1) {
    const clicked = await evaluate(`(() => {
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const visible = (el) => Boolean(el && el.getClientRects().length && el.getBoundingClientRect().width > 0);
      for (const label of ["Continue", "Not now"]) {
        const b = [...document.querySelectorAll("button")].find((el) => visible(el) && norm(el.textContent) === label);
        if (b) { b.click(); return label; }
      }
      return "";
    })()`);
    if (clicked) { quiet = 0; await sleep(800); } else { quiet += 1; await sleep(450); }
  }
  await waitFor("Boolean(window.__OH_MAP__)", 25000, "map handle");
  await waitFor("!document.body.innerText.includes('DRAWING BORDERS') && !document.body.innerText.includes('SETTLING THE MAP') && !document.body.innerText.includes('Loading tiles')", 120000, "map loaded");
  await waitFor(`Boolean(document.querySelector('button[aria-label="Industry"]') && document.querySelector('button[aria-label="Industry"]').getBoundingClientRect().width > 0)`, 30000, "Industry HUD button");
  report.aiPromptDismissals = await dismissAiPrompt({ quietTarget: 14, maxAttempts: 90 });
  // Clicking "Not now" raises a brief "no endpoint set" toast; let it clear so
  // the map evidence shows the game, not the AI setup side effects.
  try {
    await waitFor(`!document.body.innerText.includes("can't be used: no endpoint set")`, 20000, "AI warning toast clear");
  } catch { /* the toast is harmless; keep going */ }
  await sleep(1600);

  report.map = await evaluate(`(() => {
    const map = window.__OH_MAP__ || null;
    const text = document.body.innerText;
    return {
      hasMapHandle: Boolean(map),
      hasEmutopia: /Emutopia/.test(text),
      hasIndustryButton: Boolean(document.querySelector('button[aria-label="Industry"]')),
      hasConstructionButton: Boolean(document.querySelector('button[aria-label="Construction"]')),
      hasLeaderboard: /Ledger/i.test(text),
      dateExcerpt: (text.match(/January \\d{1,2}(st|nd|rd|th), 2016|1\\/1\\/2016|2016-01-01/) || [""])[0],
      bodyExcerpt: text.slice(0, 260),
    };
  })()`);
  await evaluate(`(() => { const map = window.__OH_MAP__; if (map) map.jumpTo({ center: [27.5, 19], zoom: 3.85, bearing: 0, pitch: 0 }); })()`);
  await sleep(2400);
  await screenshot("emutopia-map.png");

  // ---- Industry drawer: production lines + tax ------------------------------
  const industryState = async () => evaluate(`(() => {
    const panel = document.querySelector("[data-oh-industry]");
    if (!panel) return null;
    const text = panel.innerText || "";
    const pool = {};
    for (const el of panel.querySelectorAll("[data-industry-pool-metric]")) {
      pool[el.getAttribute("data-industry-pool-metric")] = el.innerText.replace(/\\s+/g, " ").trim();
    }
    return {
      view: panel.getAttribute("data-industry-view"),
      lines: [...panel.querySelectorAll("[data-industry-line]")].map((el) => ({
        id: el.getAttribute("data-industry-line"),
        status: el.getAttribute("data-industry-line-status"),
        text: el.innerText.replace(/\\s+/g, " ").trim().slice(0, 700),
      })),
      pending: [...panel.querySelectorAll("[data-industry-pending]")].map((el) => ({
        index: el.getAttribute("data-industry-pending"),
        type: el.getAttribute("data-industry-pending-type"),
        text: el.innerText.replace(/\\s+/g, " ").trim().slice(0, 220),
      })),
      pool,
      taxText: (panel.querySelector("[data-industry-tax-current]")?.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 320),
      taxProjection: (panel.querySelector("[data-industry-tax-projection]")?.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 320),
      feedback: (panel.querySelector("[data-industry-feedback]")?.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 260),
      hasEmptyLines: Boolean(panel.querySelector("[data-industry-lines-empty]")),
      overflowX: panel.scrollWidth > panel.clientWidth + 2,
      excerpt: text.slice(0, 600).replace(/\\n+/g, " | "),
    };
  })()`);

  if (!(await clickButtonAria("Industry"))) throw new Error("Industry HUD button not clickable");
  await waitFor(`Boolean(document.querySelector('[data-oh-industry]') && document.querySelector('[data-oh-industry]').getAttribute('data-industry-view') === 'industry')`, 20000, "Industry drawer");
  await sleep(1100);
  report.industry.beforeSkip = await industryState();
  await screenshot("industry-top.png");
  await scrollToHeading("[data-oh-industry]", "Start a production line");
  await sleep(500);
  await screenshot("industry-form-empty.png");

  // Line 1: Parts, 4 IC/day.
  await setSelect("[data-industry-product]", "parts");
  await sleep(650);
  await setInput("[data-industry-ic]", "4");
  await sleep(800);
  report.industry.lineOneForm = await evaluate(`(() => {
    const form = document.querySelector("[data-industry-form]");
    return { text: form ? form.innerText.replace(/\\s+/g, " ").trim().slice(0, 900) : "", submitDisabled: Boolean(document.querySelector("[data-industry-submit]")?.disabled) };
  })()`);
  await screenshot("industry-form-filled.png");
  // Phone layout of the filled form before submitting.
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(1200);
  await scrollToHeading("[data-oh-industry]", "Start a production line");
  await sleep(500);
  report.phone.industryForm = await evaluate(`(() => {
    const panel = document.querySelector("[data-oh-industry]");
    const r = panel.getBoundingClientRect();
    return { innerWidth: window.innerWidth, x: Math.round(r.x), width: Math.round(r.width), height: Math.round(r.height), scrollWidth: panel.scrollWidth, clientWidth: panel.clientWidth, horizontalOverflow: panel.scrollWidth > panel.clientWidth + 2, bodyOverflow: document.documentElement.scrollWidth > window.innerWidth + 2 };
  })()`);
  await screenshot("industry-phone-form.png");
  await send("Emulation.clearDeviceMetricsOverride");
  await sleep(1000);
  await scrollToHeading("[data-oh-industry]", "Start a production line");
  await sleep(500);
  await evaluate(`(() => { document.querySelector("[data-industry-submit]").click(); })()`);
  await sleep(1100);
  report.industry.afterLineOne = await industryState();

  // Line 2: SAM Interceptor, 8 IC/day.
  await setSelect("[data-industry-product]", "sam-interceptor");
  await sleep(650);
  await setInput("[data-industry-ic]", "8");
  await sleep(800);
  report.industry.lineTwoForm = await evaluate(`(() => {
    const form = document.querySelector("[data-industry-form]");
    return { text: form ? form.innerText.replace(/\\s+/g, " ").trim().slice(0, 900) : "", submitDisabled: Boolean(document.querySelector("[data-industry-submit]")?.disabled) };
  })()`);
  await evaluate(`(() => { document.querySelector("[data-industry-submit]").click(); })()`);
  await sleep(1100);
  report.industry.afterLineTwo = await industryState();

  // Tax: 28% -> 32%.
  await scrollToHeading("[data-oh-industry]", "Tax rate");
  await sleep(500);
  await setInput("[data-industry-tax-input]", "32");
  await sleep(800);
  report.industry.taxForm = await evaluate(`(() => {
    const form = document.querySelector("[data-industry-tax]");
    return {
      text: form ? form.innerText.replace(/\\s+/g, " ").trim().slice(0, 700) : "",
      applyDisabled: Boolean(document.querySelector("[data-industry-tax-apply]")?.disabled),
      inputValue: document.querySelector("[data-industry-tax-input]")?.value ?? "",
    };
  })()`);
  await screenshot("industry-tax-filled.png");
  await evaluate(`(() => { document.querySelector("[data-industry-tax-apply]").click(); })()`);
  await sleep(1100);
  await scrollToHeading("[data-oh-industry]", "Queued industry orders");
  await sleep(500);
  report.industry.queued = await industryState();
  await screenshot("industry-queued.png");

  // Phone layout of the queue before the skip.
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(1200);
  await scrollToHeading("[data-oh-industry]", "Queued industry orders");
  await sleep(500);
  await screenshot("industry-phone-queued.png");
  await send("Emulation.clearDeviceMetricsOverride");
  await sleep(1000);

  // ---- Construction drawer: expand + retool --------------------------------
  await clickButtonAria("Close industry");
  await sleep(700);
  if (!(await clickButtonAria("Construction"))) throw new Error("Construction HUD button not clickable");
  await waitFor(`Boolean(document.querySelector('[data-oh-construction]') && document.querySelector('[data-oh-construction]').getAttribute('data-construction-view') === 'construction')`, 20000, "Construction drawer");
  await sleep(1100);

  const constructionState = async () => evaluate(`(() => {
    const panel = document.querySelector("[data-oh-construction]");
    if (!panel) return null;
    const text = panel.innerText || "";
    const pool = {};
    for (const el of panel.querySelectorAll("[data-construction-pool-metric]")) {
      pool[el.getAttribute("data-construction-pool-metric")] = el.innerText.replace(/\\s+/g, " ").trim();
    }
    return {
      view: panel.getAttribute("data-construction-view"),
      projects: [...panel.querySelectorAll("[data-construction-project]")].map((el) => ({
        id: el.getAttribute("data-construction-project"),
        status: el.getAttribute("data-construction-project-status"),
        kindText: (el.querySelector("[data-construction-project-kind]")?.innerText || "").replace(/\\s+/g, " ").trim(),
        text: el.innerText.replace(/\\s+/g, " ").trim().slice(0, 800),
      })),
      pending: [...panel.querySelectorAll("[data-construction-pending]")].map((el) => ({
        index: el.getAttribute("data-construction-pending"),
        type: el.getAttribute("data-construction-pending-type"),
        text: el.innerText.replace(/\\s+/g, " ").trim().slice(0, 240),
      })),
      pool,
      feedback: (panel.querySelector("[data-construction-feedback]")?.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 260),
      overflowX: panel.scrollWidth > panel.clientWidth + 2,
      excerpt: text.slice(0, 550).replace(/\\n+/g, " | "),
    };
  })()`);

  report.construction.beforeSkip = await constructionState();
  await screenshot("construction-top.png");
  await scrollToHeading("[data-oh-construction]", "Expand or retool an existing site");
  await sleep(600);
  report.construction.changeEmpty = await evaluate(`(() => {
    const form = document.querySelector("[data-construction-change-form]");
    const select = document.querySelector("[data-construction-change-site]");
    return {
      text: form ? form.innerText.replace(/\\s+/g, " ").trim().slice(0, 700) : "",
      sites: select ? [...select.options].map((o) => ({ value: o.value, label: o.textContent })) : [],
    };
  })()`);
  await screenshot("construction-change-empty.png");

  // Expand Cassowary Shipyard & Works by 1 capacity at 8 IC/day.
  const expandSite = await setSelect("[data-construction-change-site]", "emu-factory-cassowary");
  await sleep(800);
  await setInput("[data-construction-change-capacity]", "1");
  await sleep(300);
  await setInput("[data-construction-change-ic]", "8");
  await sleep(900);
  report.construction.expandForm = await evaluate(`(() => {
    const form = document.querySelector("[data-construction-change-form]");
    return {
      site: document.querySelector("[data-construction-change-site]")?.value ?? "",
      action: document.querySelector("[data-construction-change-action]")?.value ?? "",
      text: form ? form.innerText.replace(/\\s+/g, " ").trim().slice(0, 1100) : "",
      submitDisabled: Boolean(document.querySelector("[data-construction-change-submit]")?.disabled),
    };
  })()`);
  if (!expandSite.ok || report.construction.expandForm.site !== "emu-factory-cassowary") throw new Error(`expand site was not selected: ${JSON.stringify(expandSite)}`);
  await screenshot("construction-expand-filled.png");
  // Phone layout of the filled expansion form before submitting.
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(1200);
  await scrollToHeading("[data-oh-construction]", "Expand or retool an existing site");
  await sleep(500);
  report.phone.constructionExpand = await evaluate(`(() => {
    const panel = document.querySelector("[data-oh-construction]");
    const r = panel.getBoundingClientRect();
    return { innerWidth: window.innerWidth, x: Math.round(r.x), width: Math.round(r.width), height: Math.round(r.height), scrollWidth: panel.scrollWidth, clientWidth: panel.clientWidth, horizontalOverflow: panel.scrollWidth > panel.clientWidth + 2, bodyOverflow: document.documentElement.scrollWidth > window.innerWidth + 2 };
  })()`);
  await screenshot("construction-phone-expand.png");
  await send("Emulation.clearDeviceMetricsOverride");
  await sleep(1000);
  await scrollToHeading("[data-oh-construction]", "Expand or retool an existing site");
  await sleep(500);
  await evaluate(`(() => { document.querySelector("[data-construction-change-submit]").click(); })()`);
  await sleep(1100);
  await scrollToHeading("[data-oh-construction]", "Queued orders");
  await sleep(600);
  report.construction.queued = await constructionState();
  await screenshot("construction-queued.png");
  report.construction.expandSiteSelect = expandSite.value ?? "";

  // ---- first real engine-only month ----------------------------------------
  await clickButtonAria("Close construction");
  await sleep(700);
  const firstDate = (await readGame())?.gameDate ?? "";
  const clickMonthPreset = async () => {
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
  const waitForTicks = async (targetTicks, timeoutMs = 90000) => {
    const deadline = Date.now() + timeoutMs;
    let lastGame = null;
    let lastWorld = null;
    while (Date.now() < deadline) {
      try {
        const [game, world] = await Promise.all([readGame(), readWorld()]);
        lastGame = game;
        lastWorld = world;
        const ticks = Number(world?.economy?.ticks ?? 0);
        if (ticks >= targetTicks && game?.gameDate && game.gameDate !== firstDate) {
          return { game, world };
        }
      } catch { /* write in flight */ }
      await sleep(600);
    }
    throw new Error(`timed out waiting for tick ${targetTicks}; last gameDate=${lastGame?.gameDate} ticks=${lastWorld?.economy?.ticks}`);
  };
  const snapshotWorld = (world, game) => {
    const e = world?.economy ?? {};
    const modern = e.modern ?? {};
    const targetFactory = e.tokens?.["emu-factory-cassowary"] ?? null;
    const targetOil = e.tokens?.["emu-oil-cassowary"] ?? null;
    return {
      gameDate: game?.gameDate ?? "",
      round: game?.round ?? null,
      ticks: e.ticks ?? 0,
      lastTickDate: e.lastTickDate ?? "",
      pendingOrders: Array.isArray(modern.pendingOrders) ? modern.pendingOrders.length : null,
      lines: Object.values(modern.lines ?? {}).map((line) => ({
        id: line.id, product: line.product, ic: line.icAllocated, progress: line.progressICDays, efficiency: line.efficiency,
        status: line.status, last: line.last ?? null,
      })),
      constructions: Object.values(modern.constructions ?? {}).map((project) => ({
        id: project.id, kind: project.kind, tokenId: project.tokenId, tokenType: project.tokenType, capacity: project.capacity,
        ic: project.icAllocated, progress: project.progressICDays, efficiency: project.efficiency, status: project.status,
        label: project.label, last: project.last ?? null,
      })),
      factoryToken: targetFactory ? { type: targetFactory.type, capacity: targetFactory.capacity, label: targetFactory.label, region: targetFactory.region, owner: targetFactory.owner } : null,
      oilToken: targetOil ? { type: targetOil.type, capacity: targetOil.capacity, label: targetOil.label, region: targetOil.region, owner: targetOil.owner, reserve: targetOil.reserve } : null,
      emutopia: e.polities?.Emutopia ? {
        population: e.polities.Emutopia.population,
        stocks: e.polities.Emutopia.stocks,
        treasury: e.polities.Emutopia.treasury,
        taxRate: e.polities.Emutopia.policies?.taxRate,
        flows: e.polities.Emutopia.flows ? {
          output: e.polities.Emutopia.flows.output ?? null,
          consumed: e.polities.Emutopia.flows.consumed ?? null,
          fiscal: e.polities.Emutopia.flows.fiscal ?? null,
          labor: e.polities.Emutopia.flows.labor ?? null,
        } : null,
      } : null,
      bottlenecks: (e.polities?.Emutopia?.bottlenecks ?? []).map((b) => b.code ?? b),
    };
  };

  const monthClicked = await clickMonthPreset();
  report.skips.push({ targetTick: 1, monthClicked, dateBefore: firstDate });
  if (!monthClicked) throw new Error("could not click the 1 month preset");
  const tick1 = await waitForTicks(1);
  await sleep(1800);
  report.aiPromptDismissalsAfterTick1 = await dismissAiPrompt({ quietTarget: 6, maxAttempts: 40 });
  await sleep(700);
  let tick1Events = await readEvents();
  for (let attempt = 0; attempt < 15 && !tick1Events.some((event) => event.code === "construction_complete"); attempt += 1) {
    await sleep(500);
    tick1Events = await readEvents();
  }
  report.skips[0].landed = { gameDate: tick1.game.gameDate, ticks: tick1.world?.economy?.ticks ?? 0 };
  report.skips[0].world = snapshotWorld(tick1.world, tick1.game);
  report.skips[0].events = eventSummary(tick1Events);

  // ---- Events panel: expansion completion ---------------------------------
  const readEventCards = async () => evaluate(`(() => {
    const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
    const cards = [...document.querySelectorAll("[data-event-id]")].filter(onScreen);
    const skipToEnd = [...document.querySelectorAll("button")].some((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && /^Skip to end/i.test(String(b.textContent || "").replace(/\\s+/g, " ").trim()); });
    return {
      count: cards.length,
      cards: cards.map((el) => ({ id: el.getAttribute("data-event-id"), text: el.innerText.replace(/\\s+/g, " ").trim().slice(0, 500) })),
      skipToEnd,
    };
  })()`);
  const revealAllEvents = async () => {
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
  };
  const openEventsPanel = async () => {
    let cards = await readEventCards();
    if (cards.count === 0) {
      await clickButtonAria("Events");
      await sleep(1000);
      cards = await readEventCards();
      if (cards.count === 0) {
        await clickButtonAria("Events");
        await sleep(1000);
        cards = await readEventCards();
      }
    }
    await revealAllEvents();
    return readEventCards();
  };
  const eventsAfterTick1Panel = await openEventsPanel();
  report.events.afterTick1 = { panel: eventsAfterTick1Panel, asset: eventSummary(tick1Events) };
  await screenshot("events-expansion-complete.png");

  // ---- Ledger after tick 1 -------------------------------------------------
  await clickButtonAria("Close panel");
  await sleep(800);
  const readSites = async () => evaluate(`(() => {
    const panel = document.querySelector("[data-oh-ledger]");
    if (!panel) return {};
    const out = {};
    for (const id of ["emu-factory-cassowary", "emu-oil-cassowary", "emu-factory-coral"]) {
      const card = panel.querySelector('[data-ledger-site="' + id + '"]');
      if (card) out[id] = card.innerText.replace(/\\s+/g, " ").trim().slice(0, 480);
    }
    return out;
  })()`);
  if (!(await clickButtonAria("Ledger"))) throw new Error("Ledger HUD button not clickable");
  await waitFor("Boolean(document.querySelector('[data-oh-ledger]'))", 20000, "Ledger drawer");
  await sleep(1100);
  await scrollToHeading("[data-oh-ledger]", "Production lines");
  await sleep(600);
  await screenshot("ledger-production-lines-after-tick1.png");
  report.ledger.productionLinesText = await evaluate(`(() => {
    const panel = document.querySelector("[data-oh-ledger]");
    return panel ? panel.innerText.replace(/\\s+/g, " ").trim().slice(0, 1600) : "";
  })()`);
  await scrollToHeading("[data-oh-ledger]", "Sites");
  await sleep(600);
  report.ledger.sitesAfterTick1 = await readSites();
  await screenshot("ledger-sites-after-tick1.png");
  await clickButtonAria("Close ledger");
  await sleep(900);

  // ---- Industry after tick 1 ----------------------------------------------
  if (!(await clickButtonAria("Industry"))) throw new Error("Industry HUD button not clickable after skip");
  await waitFor(`Boolean(document.querySelector('[data-oh-industry]') && document.querySelector('[data-oh-industry]').getAttribute('data-industry-view') === 'industry')`, 20000, "Industry drawer after skip");
  await sleep(1200);
  await scrollPanelTop("[data-oh-industry]");
  await sleep(500);
  report.industry.afterTick1 = await industryState();
  await screenshot("industry-after-tick1-top.png");
  await scrollToHeading("[data-oh-industry]", "Production lines");
  await sleep(600);
  await screenshot("industry-lines-after-tick1.png");
  await scrollToHeading("[data-oh-industry]", "Tax rate");
  await sleep(600);
  report.industry.taxAfterTick1 = await evaluate(`(() => ({
    current: (document.querySelector("[data-industry-tax-current]")?.innerText || "").replace(/\\s+/g, " ").trim(),
    projection: (document.querySelector("[data-industry-tax-projection]")?.innerText || "").replace(/\\s+/g, " ").trim(),
    inputValue: document.querySelector("[data-industry-tax-input]")?.value ?? "",
  }))()`);
  await screenshot("industry-tax-after-tick1.png");
  await scrollToHeading("[data-oh-industry]", "Queued industry orders");
  await sleep(500);
  report.industry.pendingAfterTick1 = await industryState();
  // Phone after tick 1: the running production lines.
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(1200);
  await scrollToHeading("[data-oh-industry]", "Production lines");
  await sleep(500);
  report.phone.industryLines = await evaluate(`(() => {
    const panel = document.querySelector("[data-oh-industry]");
    const r = panel.getBoundingClientRect();
    return { innerWidth: window.innerWidth, x: Math.round(r.x), width: Math.round(r.width), height: Math.round(r.height), scrollWidth: panel.scrollWidth, clientWidth: panel.clientWidth, horizontalOverflow: panel.scrollWidth > panel.clientWidth + 2, bodyOverflow: document.documentElement.scrollWidth > window.innerWidth + 2 };
  })()`);
  await screenshot("industry-phone-lines.png");
  await send("Emulation.clearDeviceMetricsOverride");
  await sleep(1000);
  await clickButtonAria("Close industry");
  await sleep(800);

  // ---- Construction after tick 1: queue the retool now that the land-based
  // oilfield's ownership is resolved. Retool Cassowary Shelf Gas (oilfield,
  // capacity 1) into a metal mine, target capacity 1, at 2 IC/day. ----------
  if (!(await clickButtonAria("Construction"))) throw new Error("Construction HUD button not clickable after skip");
  await waitFor(`Boolean(document.querySelector('[data-oh-construction]') && document.querySelector('[data-oh-construction]').getAttribute('data-construction-view') === 'construction')`, 20000, "Construction drawer after tick 1");
  await sleep(1200);
  await scrollPanelTop("[data-oh-construction]");
  await sleep(500);
  report.construction.afterTick1 = await constructionState();
  await screenshot("construction-after-tick1-top.png");
  await scrollToHeading("[data-oh-construction]", "Expand or retool an existing site");
  await sleep(700);
  report.construction.changeAfterTick1 = await evaluate(`(() => {
    const form = document.querySelector("[data-construction-change-form]");
    const select = document.querySelector("[data-construction-change-site]");
    return {
      text: form ? form.innerText.replace(/\\s+/g, " ").trim().slice(0, 700) : "",
      sites: select ? [...select.options].map((o) => ({ value: o.value, label: o.textContent })) : [],
    };
  })()`);
  await screenshot("construction-site-picker-after-tick1.png");
  const retoolSite = await setSelect("[data-construction-change-site]", "emu-oil-cassowary");
  if (!retoolSite.ok) throw new Error(`oilfield not selectable after tick 1: ${JSON.stringify(retoolSite)}`);
  await sleep(800);
  const retoolAction = await setSelect("[data-construction-change-action]", "retool");
  await sleep(800);
  const retoolType = await setSelect("[data-construction-change-type]", "metal_mine");
  await sleep(500);
  await setInput("[data-construction-change-target-capacity]", "1");
  await sleep(300);
  await setInput("[data-construction-change-ic]", "2");
  await sleep(900);
  report.construction.retoolSiteSelect = retoolSite.value ?? "";
  report.construction.retoolActionSelect = retoolAction.value ?? "";
  report.construction.retoolType = retoolType;
  report.construction.retoolForm = await evaluate(`(() => {
    const form = document.querySelector("[data-construction-change-form]");
    return {
      site: document.querySelector("[data-construction-change-site]")?.value ?? "",
      action: document.querySelector("[data-construction-change-action]")?.value ?? "",
      type: document.querySelector("[data-construction-change-type]")?.value ?? "",
      text: form ? form.innerText.replace(/\\s+/g, " ").trim().slice(0, 1200) : "",
      submitDisabled: Boolean(document.querySelector("[data-construction-change-submit]")?.disabled),
      submitLabel: (document.querySelector("[data-construction-change-submit]")?.innerText || "").trim(),
    };
  })()`);
  if (report.construction.retoolForm.site !== "emu-oil-cassowary" || report.construction.retoolForm.type !== "metal_mine") {
    throw new Error(`retool form did not select Cassowary Shelf Gas -> metal_mine: ${JSON.stringify(report.construction.retoolForm)}`);
  }
  await screenshot("construction-retool-filled.png");
  // Phone layout of the retool form before submitting.
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(1200);
  await scrollToHeading("[data-oh-construction]", "Expand or retool an existing site");
  await sleep(500);
  report.phone.constructionRetool = await evaluate(`(() => {
    const panel = document.querySelector("[data-oh-construction]");
    const r = panel.getBoundingClientRect();
    return { innerWidth: window.innerWidth, x: Math.round(r.x), width: Math.round(r.width), height: Math.round(r.height), scrollWidth: panel.scrollWidth, clientWidth: panel.clientWidth, horizontalOverflow: panel.scrollWidth > panel.clientWidth + 2, bodyOverflow: document.documentElement.scrollWidth > window.innerWidth + 2 };
  })()`);
  await screenshot("construction-phone-retool.png");
  await send("Emulation.clearDeviceMetricsOverride");
  await sleep(1000);
  await scrollToHeading("[data-oh-construction]", "Expand or retool an existing site");
  await sleep(500);
  await evaluate(`(() => { document.querySelector("[data-construction-change-submit]").click(); })()`);
  await sleep(1100);
  await scrollToHeading("[data-oh-construction]", "Queued orders");
  await sleep(600);
  report.construction.retoolQueued = await constructionState();
  await screenshot("construction-retool-queued.png");
  await clickButtonAria("Close construction");
  await sleep(800);

  // ---- tick 2: the retool is active; raise its IC/day to 10 via the card --
  {
    const clicked = await clickMonthPreset();
    if (!clicked) throw new Error("could not click 1 month for tick 2");
    const landed = await waitForTicks(2);
    await sleep(1600);
    report.aiPromptDismissalsAfterTick2 = await dismissAiPrompt({ quietTarget: 4, maxAttempts: 20 });
    await sleep(700);
    const events = await readEvents();
    report.skips.push({
      targetTick: 2,
      monthClicked: clicked,
      landed: { gameDate: landed.game.gameDate, ticks: landed.world?.economy?.ticks ?? 0 },
      world: snapshotWorld(landed.world, landed.game),
      events: eventSummary(events),
    });
  }
  // Close the Events panel that a skip opens automatically so the drawer
  // evidence is not covered by it.
  await clickButtonAria("Close panel");
  await sleep(800);
  if (!(await clickButtonAria("Construction"))) throw new Error("Construction HUD button not clickable after tick 2");
  await waitFor(`Boolean(document.querySelector('[data-oh-construction]') && document.querySelector('[data-oh-construction]').getAttribute('data-construction-view') === 'construction')`, 20000, "Construction drawer after tick 2");
  await sleep(1200);
  await scrollToHeading("[data-oh-construction]", "Expand or retool an existing site");
  await sleep(600);
  report.construction.pickerAtTick2 = await evaluate(`(() => {
    const select = document.querySelector("[data-construction-change-site]");
    const info = document.querySelector("[data-construction-change-site-info]");
    return {
      selected: select ? select.value : "",
      options: select ? [...select.options].map((o) => o.value) : [],
      hasTargetedOilfield: select ? [...select.options].some((o) => o.value === "emu-oil-cassowary") : null,
      infoText: info ? info.innerText.replace(/\\s+/g, " ").trim() : "",
      activeProjectIds: [...document.querySelectorAll("[data-construction-project]")].map((el) => el.getAttribute("data-construction-project")),
    };
  })()`);
  await screenshot("construction-picker-at-tick2.png");
  await scrollToHeading("[data-oh-construction]", "Active construction projects");
  await sleep(600);
  report.construction.afterTick2 = await constructionState();
  await screenshot("construction-retool-active.png");
  const retoolProjectId = report.construction.afterTick2?.projects?.[0]?.id ?? "";
  report.construction.retoolProjectId = retoolProjectId;
  if (!retoolProjectId || !retoolProjectId.startsWith("retool-")) throw new Error(`retool project not found after tick 2: ${retoolProjectId}`);
  await setInput(`[data-construction-ic-input="${retoolProjectId}"]`, "10");
  await sleep(500);
  const updateClicked = await evaluate(`(() => { const b = document.querySelector('[data-construction-update="' + ${JSON.stringify(retoolProjectId)} + '"]'); if (!b) return false; b.click(); return true; })()`);
  await sleep(1200);
  report.construction.retoolUpdateClicked = updateClicked;
  await scrollToHeading("[data-oh-construction]", "Queued orders");
  await sleep(600);
  report.construction.afterRetoolUpdate = await constructionState();
  await screenshot("construction-retool-updated.png");
  await clickButtonAria("Close construction");
  await sleep(800);

  // ---- advance months until the retool completes --------------------------
  for (let targetTick = 3; targetTick <= 8; targetTick += 1) {
    const clicked = await clickMonthPreset();
    if (!clicked) throw new Error(`could not click 1 month for tick ${targetTick}`);
    const landed = await waitForTicks(targetTick);
    await sleep(1600);
    await dismissAiPrompt({ quietTarget: 3, maxAttempts: 12 });
    await sleep(500);
    const events = await readEvents();
    const entry = {
      targetTick,
      monthClicked: clicked,
      landed: { gameDate: landed.game.gameDate, ticks: landed.world?.economy?.ticks ?? 0 },
      world: snapshotWorld(landed.world, landed.game),
      events: eventSummary(events),
    };
    report.skips.push(entry);
    if (entry.world.oilToken?.type === "metal_mine") break;
  }
  await dismissAiPrompt({ quietTarget: 4, maxAttempts: 20 });
  const finalGame = await readGame();
  const finalWorld = await readWorld();
  const finalEvents = await readEvents();
  report.industry.finalWorld = snapshotWorld(finalWorld, finalGame);
  report.events.final = eventSummary(finalEvents);
  report.retoolCompleted = finalWorld?.economy?.tokens?.["emu-oil-cassowary"]?.type === "metal_mine";
  report.totalSkips = report.skips.filter((entry) => entry.monthClicked).length;
  await sleep(600);

  // ---- Events panel: retool completion ------------------------------------
  const eventsFinalPanel = await openEventsPanel();
  report.events.finalPanel = eventsFinalPanel;
  await screenshot("events-retool-complete.png");
  await clickButtonAria("Close panel");
  await sleep(800);

  // ---- Ledger after retool completion --------------------------------------
  if (!(await clickButtonAria("Ledger"))) throw new Error("Ledger HUD button not clickable at end");
  await waitFor("Boolean(document.querySelector('[data-oh-ledger]'))", 20000, "Ledger drawer at end");
  await sleep(1100);
  await scrollToHeading("[data-oh-ledger]", "Sites");
  await sleep(700);
  report.ledger.sitesFinal = await readSites();
  await screenshot("ledger-sites-after-retool.png");
  await clickButtonAria("Close ledger");
  await sleep(900);

  // ---- Final Construction state: no projects, factory pool grew -----------
  if (!(await clickButtonAria("Construction"))) throw new Error("Construction HUD button not clickable at end");
  await waitFor(`Boolean(document.querySelector('[data-oh-construction]') && document.querySelector('[data-oh-construction]').getAttribute('data-construction-view') === 'construction')`, 20000, "Construction drawer at end");
  await sleep(1200);
  await scrollPanelTop("[data-oh-construction]");
  await sleep(500);
  report.construction.final = await constructionState();
  await screenshot("construction-after-retool.png");
  await clickButtonAria("Close construction");
  await sleep(800);

  // ---- Final Industry state: running lines, higher tax, spare capacity ----
  if (!(await clickButtonAria("Industry"))) throw new Error("Industry HUD button not clickable at end");
  await waitFor(`Boolean(document.querySelector('[data-oh-industry]') && document.querySelector('[data-oh-industry]').getAttribute('data-industry-view') === 'industry')`, 20000, "Industry drawer at end");
  await sleep(1200);
  await scrollPanelTop("[data-oh-industry]");
  await sleep(500);
  report.industry.final = await industryState();
  await screenshot("industry-final-top.png");
  await scrollToHeading("[data-oh-industry]", "Production lines");
  await sleep(600);
  await screenshot("industry-final-lines.png");
  // Phone layout of the running lines at the end.
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(1200);
  await scrollToHeading("[data-oh-industry]", "Production lines");
  await sleep(500);
  await screenshot("industry-phone-final-lines.png");
  await send("Emulation.clearDeviceMetricsOverride");
  await sleep(1000);
  await clickButtonAria("Close industry");
  await sleep(800);

  // ---- Map after the story: Cassowary area --------------------------------
  await evaluate(`(() => { const map = window.__OH_MAP__; if (map) map.jumpTo({ center: [15, 23], zoom: 5.6, bearing: 0, pitch: 0 }); })()`);
  await sleep(2400);
  await screenshot("emutopia-cassowary-map.png");

  // ---- Update notice preview ----------------------------------------------
  await evaluate(`location.href = ${JSON.stringify(`${APP}/?updateNotice=2026-12-industry-orders`)}`);
  await sleep(2800);
  await waitFor("document.body.innerText.includes('Run your factories')", 25000, "update notice");
  await sleep(1000);
  report.notice = await evaluate(`({
    titleSeen: document.body.innerText.includes("Run your factories"),
    excerpt: document.body.innerText.replace(/\\s+/g, " ").trim().slice(0, 900),
  })`);
  await screenshot("update-notice-industry-orders.png");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(1200);
  await screenshot("update-notice-industry-orders-phone.png");
  await send("Emulation.clearDeviceMetricsOverride");

  report.aiRequestsSeen = report.aiRequests.length;
  report.ok = true;
} catch (error) {
  report.error = String(error?.message || error);
  console.error("FAILED:", report.error);
  try {
    if (debugScreenshot) report.failureScreenshot = await debugScreenshot("playable-modern-failure.png");
  } catch { /* ignore */ }
} finally {
  fs.writeFileSync(path.join(OUT, "playable-modern-ui-report.json"), JSON.stringify(report, null, 2));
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
  map: report.map,
  industryBeforeSkip: report.industry.beforeSkip && {
    lines: report.industry.beforeSkip.lines.length,
    pending: report.industry.beforeSkip.pending.map((order) => order.text),
    pool: report.industry.beforeSkip.pool,
  },
  industryForm: report.industry.lineOneForm,
  industryTaxForm: report.industry.taxForm,
  industryQueued: report.industry.queued && report.industry.queued.pending.map((order) => order.text),
  constructionBeforeSkip: report.construction.beforeSkip && {
    sites: report.construction.changeEmpty?.sites?.length,
    pool: report.construction.beforeSkip.pool,
  },
  constructionExpandForm: report.construction.expandForm,
  constructionRetoolForm: report.construction.retoolForm,
  constructionQueued: report.construction.queued && report.construction.queued.pending.map((order) => order.text),
  constructionRetoolQueued: report.construction.retoolQueued && report.construction.retoolQueued.pending.map((order) => order.text),
  sitesAfterTick1: report.construction.changeAfterTick1?.sites?.map((site) => site.value),
  skipSummary: report.skips.map((entry) => ({
    targetTick: entry.targetTick,
    landed: entry.landed,
    pendingOrders: entry.world?.pendingOrders,
    lines: entry.world?.lines?.map((line) => ({ id: line.id, product: line.product, progress: line.progress, efficiency: line.efficiency, last: line.last })),
    constructions: entry.world?.constructions?.map((project) => ({ id: project.id, kind: project.kind, tokenId: project.tokenId, progress: project.progress, status: project.status })),
    factoryToken: entry.world?.factoryToken,
    oilToken: entry.world?.oilToken,
    events: entry.events?.map((event) => ({ title: event.title, description: event.description, code: event.code })),
  })),
  retoolCompleted: report.retoolCompleted,
  events: report.events,
  ledgerSitesAfterTick1: report.ledger.sitesAfterTick1,
  ledgerSitesFinal: report.ledger.sitesFinal,
  industryAfterTick1: report.industry.afterTick1 && {
    lines: report.industry.afterTick1.lines,
    pending: report.industry.afterTick1.pending,
    pool: report.industry.afterTick1.pool,
    taxText: report.industry.afterTick1.taxText,
  },
  taxAfterTick1: report.industry.taxAfterTick1,
  constructionAfterTick1: report.construction.afterTick1 && {
    projects: report.construction.afterTick1.projects,
    pending: report.construction.afterTick1.pending,
    pool: report.construction.afterTick1.pool,
  },
  constructionAfterTick2: report.construction.afterTick2 && {
    projects: report.construction.afterTick2.projects,
    pending: report.construction.afterTick2.pending,
    pool: report.construction.afterTick2.pool,
  },
  pickerAtTick2: report.construction.pickerAtTick2,
  retoolUpdate: report.construction.afterRetoolUpdate?.pending,
  constructionFinal: report.construction.final && { projects: report.construction.final.projects, pending: report.construction.final.pending, pool: report.construction.final.pool },
  industryFinal: report.industry.final && { lines: report.industry.final.lines.map((line) => ({ id: line.id, status: line.status, text: line.text.slice(0, 380) })), pending: report.industry.final.pending, pool: report.industry.final.pool, taxText: report.industry.final.taxText },
  phone: report.phone,
  notice: report.notice,
}, null, 2));
if (!report.ok) process.exitCode = 1;
