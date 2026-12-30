// Real-browser evidence for the ledger-mode Country panel change:
//   1. In the modern-ledger Emutopia game the Country panel shows
//      Politics / Diplomacy / Ledger / Ranking — the legacy AI-assessed Economy
//      tab is gone and can no longer render or compile;
//   2. the Ledger button opens the engine Ledger (the panel closes) showing the
//      real economy, while the legacy `countryStats.Emutopia` sheet is untouched;
//   3. the same tab row at phone width (390x844) fits with no horizontal overflow;
//   4. a narrative (default scenario) game still shows the legacy Economy tab;
//   5. the 2026-12-country-economy-ledger notice at desktop and phone width.
//
// Runs against the ISOLATED COPY server on http://127.0.0.1:3023
// (OH_DATA_DIR=analysis/legacy-stats-probe-data, a copy of the playtest data
// with Emutopia's queued order and legacy countryStats sheet). The real
// playtest instance on port 3022 and its data are never touched. The script
// creates a temporary narrative game for check 4 and deletes it afterwards,
// restoring the copy's active game to emutopia-playtest.
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = "http://127.0.0.1:3023";
const OUT = path.join(SCRIPT_DIR, "country-economy-tab-ui");
const NOTICE_ID = "2026-12-country-economy-ledger";
const NOTICE_TITLE = "The economy lives in the Ledger";
const EMUTOPIA_GAME_ID = "emutopia-playtest";
const EMUTOPIA_GAME_NAME = "Emutopia vs Kiwiland - Playtest";
const NARRATIVE_GAME_ID = "legacy-narrative-probe";
const NARRATIVE_GAME_NAME = "Legacy Narrative Probe";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
fs.mkdirSync(OUT, { recursive: true });

const report = {
  ok: false,
  error: null,
  steps: [],
  consoleErrors: [],
  consoleWarnings: [],
  aiRequests: [],
  postRequests: [],
  assertions: [],
  setup: {},
  emutopia: {},
  ledger: {},
  worldDiff: {},
  phone: {},
  narrative: {},
  notice: {},
  cleanup: {},
};
const requireTrue = (name, ok, detail) => {
  report.assertions.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) });
  if (!ok) throw new Error(`assertion failed: ${name} — ${JSON.stringify(detail)}`);
};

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
const readWorld = () => apiGet("/api/runtime/json/world");
const readGame = () => apiGet("/api/runtime/json/game");
const readGames = () => apiGet("/api/games");
const hash = (value) => JSON.stringify(value ?? null);

// ---- server / data preconditions -------------------------------------------
const beforeWorld = await readWorld();
const beforeGame = await readGame();
const beforeGames = await readGames();
const tokensBefore = Object.keys(beforeWorld?.economy?.tokens ?? {});
const legacySheet = beforeWorld?.countryStats?.Emutopia ?? null;
const legacySummary = legacySheet ? {
  gdp: legacySheet.economy?.gdp ?? null,
  gdpPerCapita: legacySheet.economy?.gdpPerCapita ?? null,
  currency: legacySheet.economy?.currency ?? "",
  leader: legacySheet.leader ?? "",
  government: legacySheet.government ?? "",
  population: legacySheet.population?.total ?? null,
} : null;
report.setup = {
  app: APP,
  activeGameIdBefore: beforeGames?.activeGameId ?? "",
  gameName: beforeGame?.country ? `Emutopia / ${beforeGame.gameDate}` : "",
  gameDate: beforeGame?.gameDate ?? "",
  country: beforeGame?.country ?? "",
  hasEconomy: Boolean(beforeWorld?.economy),
  ticks: beforeWorld?.economy?.ticks ?? null,
  tokens: tokensBefore.length,
  pendingOrders: Array.isArray(beforeWorld?.economy?.modern?.pendingOrders) ? beforeWorld.economy.modern.pendingOrders.length : 0,
  legacySheetPresent: Boolean(legacySheet),
  legacySummary,
  ledgerMode: "constrained (scenario feature)",
};
{
  requireTrue("copy server is up on 3023 with the active Emutopia playtest copy", beforeGames?.activeGameId === EMUTOPIA_GAME_ID, { active: beforeGames?.activeGameId });
  requireTrue("Emutopia copy has a live ledger economy with tokens", Boolean(beforeWorld?.economy?.tokens) && tokensBefore.length === 58, { tokens: tokensBefore.length, ticks: report.setup.ticks });
  requireTrue("Emutopia copy carries the legacy countryStats sheet that must stay hidden", Boolean(legacySheet) && Number(legacySheet?.economy?.gdp) > 0, legacySummary);
}

// ---- Chrome/CDP ------------------------------------------------------------
const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => { const { port } = server.address(); server.close(() => resolve(port)); });
});
const devtoolsPort = await freePort();
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "oh-country-economy-tab-"));
const child = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${devtoolsPort}`, `--user-data-dir=${profile}`, "--window-size=1440,1000", `${APP}/?mapFillProbe=1`,
], { stdio: "ignore" });

let ws = null;
try {
  let targets = [];
  for (let attempt = 0; attempt < 120; attempt += 1) {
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
  let captureNetwork = false;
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
      const url = req.url || "";
      const method = req.method || "";
      if (captureNetwork && method === "POST" && !/\/api\/runtime\/(json\/)?/.test(url)) {
        report.postRequests.push({ method, url: url.replace(APP, "").slice(0, 220) });
      }
      if (method === "POST" && /\/api\/ai\/(relay|generate)|generativelanguage|api\.openai\.com|api\.anthropic\.com|openrouter\.ai|commandcode/i.test(url)) {
        report.aiRequests.push({ method, url: url.replace(APP, "").slice(0, 220), duringCapture: captureNetwork });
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
    b.click();
    return true;
  })()`);
  const clickButtonAria = async (label) => evaluate(`(() => {
    const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
    const b = [...document.querySelectorAll("button")].find((el) => el.getAttribute("aria-label") === ${JSON.stringify(label)} && onScreen(el));
    if (!b) return false;
    b.click();
    return true;
  })()`);
  // Real mouse click at the centre of a selector's visible element.
  const clickSelector = async (selector) => {
    const pos = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (!pos) return false;
    const px = Math.round(pos.x);
    const py = Math.round(pos.y);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: px, y: py, button: "none", pointerType: "mouse" });
    await sleep(80);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: px, y: py, button: "left", buttons: 1, clickCount: 1, pointerType: "mouse" });
    await sleep(70);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: px, y: py, button: "left", buttons: 0, clickCount: 1, pointerType: "mouse" });
    await sleep(250);
    return true;
  };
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
  const enterGame = async (gameName) => {
    await waitFor("document.body.innerText.includes('Games') && document.body.innerText.includes('Settings')", 45000, "menu");
    await sleep(1100);
    await dismissAiPrompt({ quietTarget: 6, maxAttempts: 24 });
    await clickButtonText("Games");
    await sleep(1100);
    await waitFor(`document.body.innerText.includes(${JSON.stringify(gameName)})`, 30000, "game card");
    await sleep(700);
    await vaultDoor();
    await waitFor(`document.body.innerText.includes(${JSON.stringify(gameName)})`, 30000, "game card after door");
    await sleep(600);
    const picked = await evaluate(`(() => {
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
      const title = [...document.querySelectorAll("div")].find((el) => el.children.length === 0 && norm(el.textContent) === ${JSON.stringify(gameName)});
      if (!title) return { ok: false, reason: "no title" };
      let node = title;
      while (node && node !== document.body) {
        const b = [...node.querySelectorAll("button")].find((el) => ["Current", "Play"].includes(norm(el.textContent)));
        if (b) { if (!onScreen(b)) b.scrollIntoView({ block: "center" }); b.click(); return { ok: true, label: norm(b.textContent) }; }
        node = node.parentElement;
      }
      return { ok: false, reason: "no Current/Play button in card" };
    })()`);
    if (!picked.ok) throw new Error(`could not pick the game card ${gameName}: ${JSON.stringify(picked)}`);
    await waitFor("document.body.innerText.includes('Exit Game') || Boolean(document.querySelector('button[aria-label=\"Exit to the main menu\"]'))", 40000, "game screen");
    await sleep(1600);
    await waitFor("Boolean(window.__OH_MAP__)", 40000, "map handle");
    await waitFor("!document.body.innerText.includes('DRAWING BORDERS') && !document.body.innerText.includes('SETTLING THE MAP') && !document.body.innerText.includes('Loading tiles')", 180000, "map loaded");
    await waitFor(`Boolean(document.querySelector('button[aria-label="Construction"]') && document.querySelector('button[aria-label="Construction"]').getBoundingClientRect().width > 0)`, 40000, "Construction HUD button");
    await dismissAiPrompt({ quietTarget: 12, maxAttempts: 70 });
    await sleep(1000);
  };
  const openCountryPanel = async () => {
    const opened = await evaluate(`(() => {
      const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
      // Desktop: the HUD country badge. Phone: the badge is hidden and the
      // country name in the date widget opens the same drawer.
      let b = [...document.querySelectorAll("button")].find((el) => onScreen(el) && /Open .* country panel/i.test(el.getAttribute("aria-label") || ""));
      if (!b) b = [...document.querySelectorAll("button")].find((el) => onScreen(el) && /EMUTOPIA/i.test(el.textContent || "") && el.getBoundingClientRect().top < 140);
      if (!b) return { ok: false, buttons: [...document.querySelectorAll("button")].filter(onScreen).map((el) => (el.getAttribute("aria-label") || el.textContent || "").replace(/\\s+/g, " ").trim()).slice(0, 30) };
      b.click();
      return { ok: true };
    })()`);
    if (!opened?.ok) throw new Error(`no country panel opener: ${JSON.stringify(opened)}`);
    await waitFor(`Boolean(document.querySelector(".oh-country-dossier-tabs"))`, 20000, "country tabs");
    await sleep(1300);
  };
  const countryTabsState = () => evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const drawer = document.querySelector(".oh-country-dossier");
    const tabsEl = document.querySelector(".oh-country-dossier-tabs");
    const buttons = tabsEl ? [...tabsEl.querySelectorAll("button")] : [];
    const r = drawer?.getBoundingClientRect();
    const rect = tabsEl?.getBoundingClientRect();
    const view = document.querySelector(".oh-country-content");
    const bodyText = norm(document.body.innerText);
    return {
      drawerOpen: Boolean(drawer && r && r.left < innerWidth - 10 && r.width > 100),
      drawerRect: r ? { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) } : null,
      viewport: { w: innerWidth, h: innerHeight },
      tabTexts: buttons.map((b) => norm(b.textContent)),
      tabAria: buttons.map((b) => b.getAttribute("aria-label") || ""),
      economyTabPresent: Boolean(document.querySelector("[data-country-economy-tab]")),
      ledgerTabPresent: Boolean(document.querySelector("[data-country-ledger-tab]")),
      ledgerTabText: norm(document.querySelector("[data-country-ledger-tab]")?.textContent || ""),
      ledgerTabTitle: document.querySelector("[data-country-ledger-tab]")?.getAttribute("title") || "",
      contentView: view?.getAttribute("data-view") || "",
      contentText: norm(view?.innerText || "").slice(0, 700),
      compiling: /Compiling national statistics|Waiting for the world to finish updating, then compiling national statistics/.test(bodyText),
      tryAgain: /Try again/.test(norm(view?.innerText || "")),
      legacyStatsCards: /National stability|GDP breakdown|GDP per person|National statistics/.test(norm(view?.innerText || "")),
      tabsScrollWidth: tabsEl?.scrollWidth ?? 0,
      tabsClientWidth: tabsEl?.clientWidth ?? 0,
      tabsRect: rect ? { left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width) } : null,
      drawerScrollWidth: drawer?.scrollWidth ?? 0,
      drawerClientWidth: drawer?.clientWidth ?? 0,
      docOverflow: document.documentElement.scrollWidth > innerWidth + 1,
      docScrollWidth: document.documentElement.scrollWidth,
      aiToast: /can't be used: no endpoint set/i.test(bodyText),
    };
  })()`);
  const ledgerState = () => evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const drawer = document.querySelector("[data-oh-ledger]");
    const country = document.querySelector(".oh-country-dossier");
    const r = drawer?.getBoundingClientRect();
    const cr = country?.getBoundingClientRect();
    const text = norm(drawer?.innerText || "");
    return {
      ledgerVisible: Boolean(drawer && r && r.left < innerWidth - 20 && r.width > 100),
      ledgerRect: r ? { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) } : null,
      ledgerText: text.slice(0, 1800),
      ledgerTitle: /Ledger/i.test(text),
      hasEmutopia: /Emutopia/.test(text),
      hasTreasury: /Treasury/i.test(text),
      hasGdp: /GDP/i.test(text),
      treasurySnippet: (text.match(/Treasury.{0,90}/i) || [""])[0],
      gdpSnippet: (text.match(/GDP.{0,90}/i) || [""])[0],
      countryVisible: Boolean(country && cr && cr.left < innerWidth - 10 && cr.width > 100),
      countryTransform: country ? getComputedStyle(country).transform : "",
      legacyEconomyTab: Boolean(document.querySelector("[data-country-economy-tab]")),
      compiling: /Compiling national statistics/.test(norm(document.body.innerText)),
      viewport: { w: innerWidth, h: innerHeight },
      drawerScrollWidth: drawer?.scrollWidth ?? 0,
      drawerClientWidth: drawer?.clientWidth ?? 0,
      docOverflow: document.documentElement.scrollWidth > innerWidth + 1,
    };
  })()`);
  const resetLocalStorageAndReload = async (url = `${APP}/?mapFillProbe=1`) => {
    await evaluate(`(() => {
      localStorage.setItem("oh-first-setup", "1");
      localStorage.setItem("oh:analytics-consent", JSON.stringify({ choice: "no", at: new Date().toISOString() }));
      localStorage.setItem("oh-update-note-seen", ${JSON.stringify(NOTICE_ID)});
      localStorage.setItem("ai_gemini_default_chain_v3", "1");
    })()`);
    await evaluate(`location.href = ${JSON.stringify(url)}`);
    await sleep(2600);
  };

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");

  // ---- desktop: Emutopia ledger game ---------------------------------------
  await waitFor("document.body.innerText.includes('Games') && document.body.innerText.includes('Settings')", 45000, "menu");
  await sleep(900);
  await resetLocalStorageAndReload();
  await enterGame(EMUTOPIA_GAME_NAME);
  report.setup.activeAfterEnter = (await readGames())?.activeGameId ?? "";
  requireTrue("browser entered the Emutopia playtest copy", report.setup.activeAfterEnter === EMUTOPIA_GAME_ID, { active: report.setup.activeAfterEnter });
  await dismissAiPrompt({ quietTarget: 6, maxAttempts: 20 });

  captureNetwork = true;
  await openCountryPanel();
  await sleep(2600); // give any background work time to show itself or settle
  const emutopiaTabs = await countryTabsState();
  report.emutopia = emutopiaTabs;
  await screenshot("country-panel-ledger-tab.png");
  const emutopiaTexts = emutopiaTabs.tabTexts.join(" ");
  requireTrue("Emutopia Country panel is open with four tabs", emutopiaTabs.drawerOpen === true && emutopiaTabs.tabTexts.length === 4, { tabs: emutopiaTabs.tabTexts });
  requireTrue("legacy Economy/National tab is NOT offered in ledger mode", emutopiaTabs.economyTabPresent === false && !/Economy|National/.test(emutopiaTexts), { tabTexts: emutopiaTabs.tabTexts, economyTabPresent: emutopiaTabs.economyTabPresent });
  requireTrue("a Ledger shortcut takes its place in the same row", emutopiaTabs.ledgerTabPresent === true && emutopiaTabs.ledgerTabText === "📒 Ledger" && emutopiaTabs.ledgerTabTitle === "Open the Ledger", { text: emutopiaTabs.ledgerTabText, title: emutopiaTabs.ledgerTabTitle });
  requireTrue("politics, diplomacy and ranking remain around it", emutopiaTabs.tabTexts[0] === "🏛 Politics" && emutopiaTabs.tabTexts[1] === "🤝 Diplomacy" && emutopiaTabs.tabTexts[2] === "📒 Ledger" && emutopiaTabs.tabTexts[3] === "🏆 Ranking", { tabs: emutopiaTabs.tabTexts });
  requireTrue("the pane stays on Politics and never shows the legacy compiling/error state", emutopiaTabs.contentView === "politics" && emutopiaTabs.compiling === false && emutopiaTabs.tryAgain === false && emutopiaTabs.legacyStatsCards === false, { contentView: emutopiaTabs.contentView, compiling: emutopiaTabs.compiling, tryAgain: emutopiaTabs.tryAgain });
  requireTrue("desktop tabs fit the drawer with no horizontal overflow", emutopiaTabs.tabsScrollWidth <= emutopiaTabs.tabsClientWidth + 1 && emutopiaTabs.drawerScrollWidth <= emutopiaTabs.drawerClientWidth + 1 && emutopiaTabs.docOverflow === false, { tabsScrollWidth: emutopiaTabs.tabsScrollWidth, tabsClientWidth: emutopiaTabs.tabsClientWidth, drawerScrollWidth: emutopiaTabs.drawerScrollWidth, drawerClientWidth: emutopiaTabs.drawerClientWidth });

  // Click the Ledger shortcut with a real mouse click.
  const ledgerClicked = await clickSelector("[data-country-ledger-tab]");
  requireTrue("real mouse click on the Ledger shortcut", ledgerClicked === true);
  await waitFor(`(() => { const d = document.querySelector("[data-oh-ledger]"); if (!d) return false; const r = d.getBoundingClientRect(); return r.left < innerWidth - 20 && r.width > 100; })()`, 20000, "ledger drawer open");
  await sleep(1400);
  const ledger = await ledgerState();
  report.ledger = ledger;
  await screenshot("country-panel-ledger-opened.png");
  requireTrue("the engine Ledger opens from the Country panel", ledger.ledgerVisible === true && ledger.hasEmutopia === true && ledger.hasTreasury === true && ledger.hasGdp === true, { ledgerVisible: ledger.ledgerVisible, hasEmutopia: ledger.hasEmutopia, hasTreasury: ledger.hasTreasury, hasGdp: ledger.hasGdp, treasurySnippet: ledger.treasurySnippet, gdpSnippet: ledger.gdpSnippet });
  requireTrue("the Country panel closes when the Ledger opens", ledger.countryVisible === false, { countryVisible: ledger.countryVisible, countryTransform: ledger.countryTransform });
  requireTrue("the Ledger shows the real engine economy, not the legacy national statistics view", ledger.compiling === false && ledger.legacyEconomyTab === false && !/National stability|Compiling national statistics/.test(ledger.ledgerText), { compiling: ledger.compiling, legacyEconomyTab: ledger.legacyEconomyTab });
  captureNetwork = false;

  // World check: opening the panel and the Ledger must not touch the ledger or
  // the legacy countryStats sheet.
  const afterDesktopWorld = await readWorld();
  const afterDesktopGame = await readGame();
  report.worldDiff = {
    economySame: hash(beforeWorld?.economy) === hash(afterDesktopWorld?.economy),
    countryStatsSame: hash(beforeWorld?.countryStats) === hash(afterDesktopWorld?.countryStats),
    economyTicksBefore: beforeWorld?.economy?.ticks ?? null,
    economyTicksAfter: afterDesktopWorld?.economy?.ticks ?? null,
    pendingOrdersBefore: report.setup.pendingOrders,
    pendingOrdersAfter: Array.isArray(afterDesktopWorld?.economy?.modern?.pendingOrders) ? afterDesktopWorld.economy.modern.pendingOrders.length : 0,
    tokensBefore: tokensBefore.length,
    tokensAfter: Object.keys(afterDesktopWorld?.economy?.tokens ?? {}).length,
    gameDateBefore: beforeGame?.gameDate ?? "",
    gameDateAfter: afterDesktopGame?.gameDate ?? "",
  };
  requireTrue("opening the Country panel and the Ledger leaves the economy, legacy stats sheet and date untouched", report.worldDiff.economySame === true && report.worldDiff.countryStatsSame === true && report.worldDiff.gameDateBefore === report.worldDiff.gameDateAfter, report.worldDiff);

  // ---- desktop narrative check: the legacy Economy tab stays when no ledger runs
  {
    const stored = await readGames();
    if ((stored?.games ?? []).some((entry) => entry.id === NARRATIVE_GAME_ID)) {
      await apiSend("DELETE", `/api/games/${NARRATIVE_GAME_ID}`);
    }
    const created = await apiSend("POST", "/api/games", {
      id: NARRATIVE_GAME_ID, scenarioId: "default", name: NARRATIVE_GAME_NAME, setActive: false,
    });
    report.narrative.created = created?.game?.id === NARRATIVE_GAME_ID;
    await apiSend("PUT", "/api/games/active", { gameId: NARRATIVE_GAME_ID });
    await sleep(700);
    await resetLocalStorageAndReload();
    await enterGame(NARRATIVE_GAME_NAME);
    await dismissAiPrompt({ quietTarget: 6, maxAttempts: 20 });
    await openCountryPanel();
    await sleep(1600);
    const narrativeTabs = await countryTabsState();
    report.narrative.tabs = narrativeTabs;
    await screenshot("country-panel-narrative-economy-tab.png");
    requireTrue("narrative game keeps the legacy Economy tab (and no Ledger shortcut)", narrativeTabs.economyTabPresent === true && narrativeTabs.ledgerTabPresent === false && narrativeTabs.tabTexts.includes("📈 Economy") && narrativeTabs.contentView === "politics", { tabTexts: narrativeTabs.tabTexts, economyTabPresent: narrativeTabs.economyTabPresent, ledgerTabPresent: narrativeTabs.ledgerTabPresent });
    report.narrative.ok = true;
  }
  // Restore the copy's Emutopia game as the active one and remove the probe game.
  await apiSend("DELETE", `/api/games/${NARRATIVE_GAME_ID}`);
  await apiSend("PUT", "/api/games/active", { gameId: EMUTOPIA_GAME_ID });
  report.narrative.probeDeleted = !(await readGames())?.games?.some((entry) => entry.id === NARRATIVE_GAME_ID);
  report.narrative.activeRestored = (await readGames())?.activeGameId === EMUTOPIA_GAME_ID;

  // ---- phone: same Emutopia Country panel at 390x844 -----------------------
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await resetLocalStorageAndReload();
  await enterGame(EMUTOPIA_GAME_NAME);
  await dismissAiPrompt({ quietTarget: 6, maxAttempts: 20 });
  await openCountryPanel();
  await sleep(1600);
  const phoneTabs = await countryTabsState();
  report.phone.tabs = phoneTabs;
  await screenshot("country-panel-ledger-phone.png");
  requireTrue("phone 390: no legacy Economy tab, Ledger shortcut present in the row", phoneTabs.economyTabPresent === false && phoneTabs.ledgerTabPresent === true && phoneTabs.tabTexts.includes("📒 Ledger"), { tabs: phoneTabs.tabTexts, viewport: phoneTabs.viewport });
  requireTrue("phone 390: tabs and drawer do not overflow horizontally", phoneTabs.tabsScrollWidth <= phoneTabs.tabsClientWidth + 1 && phoneTabs.drawerScrollWidth <= phoneTabs.drawerClientWidth + 1 && phoneTabs.docOverflow === false, { tabsScrollWidth: phoneTabs.tabsScrollWidth, tabsClientWidth: phoneTabs.tabsClientWidth, drawerScrollWidth: phoneTabs.drawerScrollWidth, drawerClientWidth: phoneTabs.drawerClientWidth, docOverflow: phoneTabs.docOverflow, viewport: phoneTabs.viewport });
  const phoneLedgerClicked = await clickSelector("[data-country-ledger-tab]");
  requireTrue("phone 390: real click on the Ledger shortcut", phoneLedgerClicked === true);
  await waitFor(`(() => { const d = document.querySelector("[data-oh-ledger]"); if (!d) return false; const r = d.getBoundingClientRect(); return r.left < innerWidth - 20 && r.width > 100; })()`, 20000, "phone ledger drawer open");
  await sleep(1300);
  const phoneLedger = await ledgerState();
  report.phone.ledger = phoneLedger;
  await screenshot("country-panel-ledger-phone-opened.png");
  requireTrue("phone 390: Ledger opens from the Country panel and fits the screen", phoneLedger.ledgerVisible === true && phoneLedger.hasEmutopia === true && phoneLedger.hasTreasury === true && phoneLedger.docOverflow === false && phoneLedger.drawerScrollWidth <= phoneLedger.drawerClientWidth + 1, { ledgerVisible: phoneLedger.ledgerVisible, docOverflow: phoneLedger.docOverflow, drawerScrollWidth: phoneLedger.drawerScrollWidth, drawerClientWidth: phoneLedger.drawerClientWidth, viewport: phoneLedger.viewport });
  await send("Emulation.clearDeviceMetricsOverride");
  await sleep(500);

  // ---- notice: 2026-12-country-economy-ledger at desktop and phone ---------
  const noticeState = () => evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) return null;
    const text = norm(dialog.innerText || "");
    return {
      ariaLabel: dialog.getAttribute("aria-label") || "",
      titleSeen: text.includes(${JSON.stringify(NOTICE_TITLE)}) && (dialog.getAttribute("aria-label") || "").includes(${JSON.stringify(NOTICE_TITLE)}),
      lineCount: dialog.querySelectorAll("li").length,
      lines: [...dialog.querySelectorAll("li")].map((el) => norm(el.innerText || el.textContent)),
      text: text.slice(0, 900),
      innerWidth,
      dialogScrollWidth: dialog.scrollWidth,
      dialogClientWidth: dialog.clientWidth,
      horizontalOverflow: dialog.scrollWidth > dialog.clientWidth + 2,
      docOverflow: document.documentElement.scrollWidth > innerWidth + 1,
      hasContinueButton: [...dialog.querySelectorAll("button")].some((b) => /Continue|Close|Done/i.test(norm(b.innerText))),
    };
  })()`);
  await evaluate(`location.href = ${JSON.stringify(`${APP}/?updateNotice=${NOTICE_ID}`)}`);
  await sleep(2500);
  await waitFor(`(() => { const d = document.querySelector('[role="dialog"]'); return Boolean(d && (d.getAttribute("aria-label") || "").includes(${JSON.stringify(NOTICE_TITLE)})); })()`, 35000, "notice dialog");
  const noticeDesktop = await noticeState();
  await screenshot("update-notice-country-economy.png");
  requireTrue("desktop notice shows the title and 3 lines with no overflow", noticeDesktop?.titleSeen === true && noticeDesktop.lineCount === 3 && noticeDesktop.hasContinueButton === true && noticeDesktop.horizontalOverflow === false && noticeDesktop.docOverflow === false, noticeDesktop);
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await evaluate(`location.href = ${JSON.stringify(`${APP}/?updateNotice=${NOTICE_ID}`)}`);
  await sleep(2500);
  await waitFor(`(() => { const d = document.querySelector('[role="dialog"]'); return Boolean(d && (d.getAttribute("aria-label") || "").includes(${JSON.stringify(NOTICE_TITLE)})); })()`, 35000, "phone notice dialog");
  const noticePhone = await noticeState();
  await screenshot("update-notice-country-economy-phone.png");
  requireTrue("phone notice shows the title and 3 lines with no overflow", noticePhone?.titleSeen === true && noticePhone.lineCount === 3 && noticePhone.horizontalOverflow === false && noticePhone.docOverflow === false, noticePhone);
  await send("Emulation.clearDeviceMetricsOverride");
  report.notice = { desktop: noticeDesktop, phone: noticePhone, ok: noticeDesktop?.titleSeen === true && noticePhone?.titleSeen === true };

  // ---- final checks ---------------------------------------------------------
  requireTrue("no AI provider requests were made during capture", report.aiRequests.length === 0, report.aiRequests);
  requireTrue("no browser console errors were recorded", report.consoleErrors.length === 0, report.consoleErrors);
  report.ok = true;
} catch (error) {
  report.error = String(error?.stack || error);
} finally {
  // Always leave the copy server as it was: narrative probe deleted, Emutopia active.
  try {
    const games = await readGames();
    if ((games?.games ?? []).some((entry) => entry.id === NARRATIVE_GAME_ID)) {
      await apiSend("DELETE", `/api/games/${NARRATIVE_GAME_ID}`);
      report.cleanup.narrativeGameDeleted = true;
    }
    const now = await readGames();
    if (now?.activeGameId !== EMUTOPIA_GAME_ID) {
      await apiSend("PUT", "/api/games/active", { gameId: EMUTOPIA_GAME_ID });
      report.cleanup.activeRestored = true;
    }
    const finalGames = await readGames();
    const finalGame = await readGame();
    report.cleanup = {
      ...report.cleanup,
      activeGameId: finalGames?.activeGameId ?? "",
      games: (finalGames?.games ?? []).map((entry) => entry.id),
      gameDate: finalGame?.gameDate ?? "",
      economyTicks: (await readWorld())?.economy?.ticks ?? null,
      serverStillRunning: true,
    };
  } catch (error) {
    report.cleanup.error = String(error?.message || error);
  }
  try { ws?.close(); } catch { /* ignore */ }
  try { child.kill(); } catch { /* ignore */ }
}
fs.writeFileSync(path.join(OUT, "country-economy-tab-ui-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  ok: report.ok,
  error: report.error,
  assertions: report.assertions.length,
  failedAssertions: report.assertions.filter((entry) => !entry.ok),
  screenshots: report.steps.map((entry) => entry.name),
  consoleErrors: report.consoleErrors,
  consoleWarnings: report.consoleWarnings.slice(0, 8),
  aiRequests: report.aiRequests,
  aiRequestsSeen: report.aiRequests.length,
  emutopia: report.emutopia && { tabs: report.emutopia.tabTexts, economyTabPresent: report.emutopia.economyTabPresent, ledgerTabPresent: report.emutopia.ledgerTabPresent, contentView: report.emutopia.contentView, compiling: report.emutopia.compiling },
  ledger: report.ledger && { visible: report.ledger.ledgerVisible, hasEmutopia: report.ledger.hasEmutopia, hasTreasury: report.ledger.hasTreasury, treasurySnippet: report.ledger.treasurySnippet, gdpSnippet: report.ledger.gdpSnippet, countryVisible: report.ledger.countryVisible, compiling: report.ledger.compiling, legacyEconomyTab: report.ledger.legacyEconomyTab },
  worldDiff: report.worldDiff,
  phone: report.phone && { tabs: report.phone.tabs?.tabTexts, docOverflow: report.phone.tabs?.docOverflow, tabsScrollWidth: report.phone.tabs?.tabsScrollWidth, tabsClientWidth: report.phone.tabs?.tabsClientWidth, ledgerVisible: report.phone.ledger?.ledgerVisible, ledgerDocOverflow: report.phone.ledger?.docOverflow },
  narrative: report.narrative && { tabs: report.narrative.tabs?.tabTexts, economyTabPresent: report.narrative.tabs?.economyTabPresent, ledgerTabPresent: report.narrative.tabs?.ledgerTabPresent },
  notice: report.notice && { desktop: report.notice.desktop && { title: report.notice.desktop.titleSeen, lines: report.notice.desktop.lineCount, overflow: report.notice.desktop.horizontalOverflow }, phone: report.notice.phone && { title: report.notice.phone.titleSeen, lines: report.notice.phone.lineCount, overflow: report.notice.phone.horizontalOverflow } },
  cleanup: report.cleanup,
  legacySummary: report.setup.legacySummary,
}, null, 2));
