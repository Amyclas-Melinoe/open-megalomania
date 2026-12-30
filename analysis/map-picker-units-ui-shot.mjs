// Real-browser evidence for two playability fixes on the Emutopia scenario:
//   A. the new-game country picker offers only the scenario's nations
//      (Emutopia, Kaguland, Kiwiland — not all 242 stock countries);
//   B. military tokens: clicking a counter, its icon or its name label selects
//      it; an own formation's card offers Move (enter map mode, click a
//      destination, engine advances the standing move order on time skips) and
//      Hold position (cancel the order, stay put); enemy/garrison cards do not
//      offer Move; phone card stacks above the HUD dock.
//   C. the two new capital battalions (Canberra Capital Guards, Wellington
//      City Rifles) are on the map at their capitals and are movable infantry.
// Plus the 2026-12-map-orders-and-countries notice desktop + phone.
//
// Runs against the ISOLATED EVIDENCE server on http://127.0.0.1:3023
// (OH_DATA_DIR=analysis/map-evidence-data): a fresh data directory holding only
// the rebuilt scenario bundle and one new game created from it
// (emutopia-map-evidence, 1 January 2016, the full 10-unit order of battle).
// The real playtest instance on port 3022 and its data are never touched; the
// evidence data directory is deleted after the run. No game is created by the
// picker flow itself: it is cancelled.
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const APP = "http://127.0.0.1:3023";
const OUT = path.join(SCRIPT_DIR, "map-picker-units-ui");
const NOTICE_ID = "2026-12-map-orders-and-countries";
const NOTICE_TITLE = "Pick a side, move your forces";
const GAME_ID = "emutopia-map-evidence";
const GAME_NAME = "Emutopia vs Kiwiland - Map Evidence";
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
  picker: {},
  unitCard: {},
  labelClick: {},
  enemyCard: {},
  moveMode: {},
  cancel: {},
  orders: {},
  hold: {},
  skips: [],
  phone: {},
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
const sumDist = (a, b) => Math.round(Math.hypot((Number(a.lng) - Number(b.lng)) * 105, (Number(a.lat) - Number(b.lat)) * 111) * 10) / 10;

const world0 = await readWorld();
const game0 = await readGame();
const games0 = await readGames();
const ids0 = [
  "emu-1st-cassowary-guards",
  "emu-canberra-capital-guards",
  "emu-sunward-armoured",
  "emu-coral-sea-fleet",
  "kiw-auckland-rifles",
  "kiw-wellington-city-rifles",
  "kiw-wellington-guards",
  "kag-kagu-home-guard",
];
const posOf = (world, id) => {
  const unit = (world?.units ?? []).find((entry) => entry.id === id);
  return unit ? { lng: unit.lng, lat: unit.lat, status: unit.status, posture: unit.posture ?? "", order: (world?.pendingUnitOrders ?? []).find((o) => o.unitId === id) ?? null } : null;
};
report.setup = {
  gameId: games0?.activeGameId ?? "",
  games: (games0?.games ?? []).map((entry) => entry.id),
  gameDate: game0?.gameDate ?? "",
  startDate: game0?.startDate ?? "",
  country: game0?.country ?? "",
  units: (world0?.units ?? []).length,
  orders: (world0?.pendingUnitOrders ?? []).length,
  positions: Object.fromEntries(ids0.map((id) => [id, posOf(world0, id)])),
  unitDetails: (world0?.units ?? []).map((unit) => ({ id: unit.id, name: unit.name, type: unit.type, ownerCode: unit.ownerCode, lng: unit.lng, lat: unit.lat })),
};
requireTrue("evidence server on 3023 is running the fresh scenario game", report.setup.gameId === GAME_ID && report.setup.gameDate === "2016-01-01", report.setup);
requireTrue("the fresh game starts with ten formations and no standing orders", report.setup.units === 10 && report.setup.orders === 0, { units: report.setup.units, orders: report.setup.orders });
const emuCapital = report.setup.unitDetails.find((unit) => unit.id === "emu-canberra-capital-guards");
const kiwCapital = report.setup.unitDetails.find((unit) => unit.id === "kiw-wellington-city-rifles");
requireTrue("Emutopia and Kiwiland each start with an infantry battalion at their capital (Canberra, Wellington)",
  emuCapital?.name === "Canberra Capital Guards" && emuCapital?.type === "infantry" && emuCapital?.ownerCode === "Emutopia"
    && Math.abs(emuCapital.lng - 149.13) < 0.5 && Math.abs(emuCapital.lat + 35.28) < 0.5
    && kiwCapital?.name === "Wellington City Rifles" && kiwCapital?.type === "infantry" && kiwCapital?.ownerCode === "Kiwiland"
    && Math.abs(kiwCapital.lng - 174.78) < 0.5 && Math.abs(kiwCapital.lat + 41.29) < 0.5,
  { emuCapital, kiwCapital });

// ---- Chrome/CDP ------------------------------------------------------------
const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => { const { port } = server.address(); server.close(() => resolve(port)); });
});
const devtoolsPort = await freePort();
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "oh-map-picker-units-"));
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
      if (method === "POST" && /\/api\/ai\/(relay|generate)|generativelanguage|api\.openai\.com|api\.anthropic\.com|openrouter\.ai|commandcode/i.test(url)) {
        report.aiRequests.push({ method, url: url.replace(APP, "").slice(0, 220) });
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
  const clickPoint = async (x, y) => {
    const px = Math.round(x);
    const py = Math.round(y);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: px, y: py, button: "none", pointerType: "mouse" });
    await sleep(80);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: px, y: py, button: "left", buttons: 1, clickCount: 1, pointerType: "mouse" });
    await sleep(70);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: px, y: py, button: "left", buttons: 0, clickCount: 1, pointerType: "mouse" });
    await sleep(300);
  };
  const clickSelector = async (selector) => {
    const pos = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (!pos) return false;
    await clickPoint(pos.x, pos.y);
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
  const enterGame = async () => {
    await waitFor("document.body.innerText.includes('Games') && document.body.innerText.includes('Settings')", 45000, "menu");
    await sleep(1000);
    await dismissAiPrompt({ quietTarget: 5, maxAttempts: 20 });
    await clickButtonText("Games");
    await sleep(1000);
    await waitFor(`document.body.innerText.includes(${JSON.stringify(GAME_NAME)})`, 30000, "game card");
    await sleep(700);
    await vaultDoor();
    await waitFor(`document.body.innerText.includes(${JSON.stringify(GAME_NAME)})`, 30000, "game card after door");
    await sleep(600);
    const picked = await evaluate(`(() => {
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
      const title = [...document.querySelectorAll("div")].find((el) => el.children.length === 0 && norm(el.textContent) === ${JSON.stringify(GAME_NAME)});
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
    await sleep(1600);
    await waitFor("Boolean(window.__OH_MAP__)", 40000, "map handle");
    await waitFor("!document.body.innerText.includes('DRAWING BORDERS') && !document.body.innerText.includes('SETTLING THE MAP') && !document.body.innerText.includes('Loading tiles')", 180000, "map loaded");
    await waitFor(`Boolean(document.querySelector('button[aria-label="Construction"]') && document.querySelector('button[aria-label="Construction"]').getBoundingClientRect().width > 0)`, 40000, "HUD");
    await dismissAiPrompt({ quietTarget: 10, maxAttempts: 60 });
    await sleep(800);
  };
  const jumpMap = async (center, zoom) => {
    await evaluate(`(() => { const map = window.__OH_MAP__; if (map) map.jumpTo({ center: ${JSON.stringify(center)}, zoom: ${zoom}, bearing: 0, pitch: 0 }); })()`);
    await sleep(1700);
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const moving = await evaluate(`(() => { const m = window.__OH_MAP__; return Boolean(m && (m.isMoving?.() || m.isZooming?.() || m.isRotating?.())); })()`);
      if (!moving) break;
      await sleep(220);
    }
    await sleep(600);
  };
  const project = async (lng, lat) => evaluate(`(() => { const map = window.__OH_MAP__; const p = map.project([${lng}, ${lat}]); return { x: p.x, y: p.y }; })()`);
  const unitCardState = () => evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const close = document.querySelector('button[aria-label="Close unit card"]');
    if (!close) return null;
    let root = close;
    while (root && root !== document.body && getComputedStyle(root).position !== "fixed") root = root.parentElement;
    const rect = root?.getBoundingClientRect();
    const buttons = root ? [...root.querySelectorAll("button")].map((b) => ({ text: norm(b.textContent), action: b.getAttribute("data-unit-action") || "" })) : [];
    return {
      text: norm(root?.innerText || "").slice(0, 900),
      buttons,
      hasMove: buttons.some((b) => b.action === "move" && b.text === "Move"),
      hasHold: buttons.some((b) => b.action === "hold"),
      garrisonNote: Boolean(root?.querySelector('[data-unit-note="garrison"]')),
      mapActions: Boolean(root?.querySelector("[data-unit-map-actions]")),
      rootZIndex: root ? Number(getComputedStyle(root).zIndex) || 0 : 0,
      rect: rect ? { left: Math.round(rect.left), right: Math.round(rect.right), top: Math.round(rect.top), bottom: Math.round(rect.bottom), width: Math.round(rect.width) } : null,
      docOverflow: document.documentElement.scrollWidth > innerWidth + 1,
      viewport: { w: innerWidth, h: innerHeight },
    };
  })()`);
  const closeUnitCard = async () => {
    await evaluate(`(() => { const b = document.querySelector('button[aria-label="Close unit card"]'); if (b) b.click(); })()`);
    await sleep(450);
  };
  const selectUnitAt = async (lng, lat, center, zoom) => {
    await jumpMap(center, zoom);
    const pos = await project(lng, lat);
    await closeUnitCard();
    await clickPoint(pos.x, pos.y);
    await sleep(850);
    return { pos, card: await unitCardState() };
  };
  const bannerState = () => evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
    const cancel = [...document.querySelectorAll("button")].find((el) => onScreen(el) && norm(el.textContent) === "Cancel");
    let banner = cancel?.parentElement ?? null;
    return { present: Boolean(banner), text: banner ? norm(banner.innerText || "") : "", hasCancel: Boolean(cancel) };
  })()`);
  const skipByLabel = async (label, oldDate) => {
    const clickOnce = () => evaluate(`(() => {
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
      // Timeline jump nodes render the landing date above the label, so the
      // button's text is e.g. "8/1/2016 1 week".
      const b = [...document.querySelectorAll("button")].find((el) => onScreen(el) && norm(el.textContent).endsWith(${JSON.stringify(label)}));
      if (!b) return false;
      b.click();
      return true;
    })()`);
    let clicked = await clickOnce();
    if (!clicked) {
      await evaluate(`(() => {
        const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
        const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
        const b = [...document.querySelectorAll("button")].find((el) => onScreen(el) && /^Timeline$/i.test(el.getAttribute("aria-label") || ""))
          ?? [...document.querySelectorAll("button")].find((el) => onScreen(el) && /Timeline/i.test((el.getAttribute("aria-label") || "") + " " + norm(el.textContent)));
        if (b) b.click();
      })()`);
      await sleep(1100);
      clicked = await clickOnce();
    }
    if (!clicked) throw new Error(`could not find the ${label} skip button`);
    const deadline = Date.now() + 120000;
    let game = null;
    let world = null;
    while (Date.now() < deadline) {
      try {
        [game, world] = await Promise.all([readGame(), readWorld()]);
        if (game?.gameDate && game.gameDate !== oldDate) break;
      } catch { /* write in flight */ }
      await sleep(550);
    }
    if (!game?.gameDate || game.gameDate === oldDate) throw new Error(`skip ${label} did not advance the date from ${oldDate}`);
    await sleep(1800);
    await dismissAiPrompt({ quietTarget: 4, maxAttempts: 15 });
    await sleep(400);
    const worldAfter = await readWorld();
    return { gameDate: game.gameDate, game, world: worldAfter };
  };

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  await waitFor("document.body.innerText.includes('Games') && document.body.innerText.includes('Settings')", 45000, "menu");
  await sleep(900);
  await evaluate(`(() => {
    localStorage.setItem("oh-first-setup", "1");
    localStorage.setItem("oh:analytics-consent", JSON.stringify({ choice: "no", at: new Date().toISOString() }));
    localStorage.setItem("oh-update-note-seen", ${JSON.stringify(NOTICE_ID)});
    localStorage.setItem("ai_gemini_default_chain_v3", "1");
  })()`);
  await evaluate(`location.href = ${JSON.stringify(`${APP}/?mapFillProbe=1`)}`);
  await sleep(2600);
  await waitFor("document.body.innerText.includes('Games') && document.body.innerText.includes('Settings')", 45000, "menu after reload");
  await sleep(900);
  await vaultDoor();
  await sleep(1400);
  await dismissAiPrompt({ quietTarget: 4, maxAttempts: 15 });

  // =========================================================================
  // A. Scenario country picker
  // =========================================================================
  await clickButtonText("Scenarios");
  await sleep(1300);
  await waitFor(`document.body.innerText.includes("Emutopia vs Kiwiland")`, 30000, "scenario card");
  await sleep(700);
  const newGameClicked = await evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
    const candidates = [...document.querySelectorAll("button")].filter((el) => onScreen(el) && norm(el.textContent) === "New Game");
    const match = candidates.find((el) => {
      let node = el.parentElement;
      for (let i = 0; i < 10 && node; i += 1, node = node.parentElement) {
        const text = node.innerText || "";
        const count = [...node.querySelectorAll("button")].filter((x) => norm(x.textContent) === "New Game").length;
        if (count === 1 && /Emutopia vs Kiwiland/.test(text)) return true;
      }
      return false;
    });
    if (!match) return { ok: false, count: candidates.length };
    match.click();
    return { ok: true, count: candidates.length };
  })()`);
  requireTrue("the Emutopia scenario card's New Game opens the picker", newGameClicked?.ok === true, newGameClicked);
  await waitFor(`document.body.innerText.includes("Choose your country")`, 30000, "country picker dialog");
  await waitFor(`Boolean([...document.querySelectorAll("input")].find((input) => /Search countries/.test(input.placeholder || "")))`, 20000, "picker search");
  const pickerState = () => evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const input = [...document.querySelectorAll("input")].find((el) => /Search countries/.test(el.placeholder || ""));
    const parent = input?.parentElement ?? null;
    let list = null;
    for (let node = parent?.nextElementSibling; node; node = node.nextElementSibling) {
      if (node.tagName === "BUTTON") continue; // the Scenario default row, when shown
      list = node;
      break;
    }
    const rows = list ? [...list.querySelectorAll("button")].map((b) => norm(b.textContent)) : [];
    const bodyText = norm(document.body.innerText);
    const dialog = document.querySelector('[role="dialog"]') || input?.closest("div[style]")?.parentElement?.parentElement || null;
    return {
      dialogOpen: bodyText.includes("Choose your country"),
      rows,
      rowCount: rows.length,
      playableNationsText: (bodyText.match(/(\\d+)\\s+playable nations/) || [""])[0],
      hasScenarioDefault: /Scenario default/.test(bodyText),
      searchValue: input?.value ?? "",
      bodySnippet: bodyText.slice(0, 900),
      docOverflow: document.documentElement.scrollWidth > innerWidth + 1,
    };
  })()`);
  let picker = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    picker = await pickerState();
    if (picker.rows.length > 0 && picker.rows.length <= 6) break;
    await sleep(350);
  }
  report.picker = picker;
  await screenshot("scenario-country-picker.png");
  requireTrue("the Emutopia scenario picker lists only Emutopia, Kaguland and Kiwiland (not the 242 stock countries)", JSON.stringify(picker.rows) === JSON.stringify(["Emutopia", "Kaguland", "Kiwiland"]), { rows: picker.rows, playable: picker.playableNationsText });
  requireTrue("picker shows three playable nations and keeps the Scenario default row", picker.playableNationsText === "3 playable nations" && picker.hasScenarioDefault === true, { playable: picker.playableNationsText, hasScenarioDefault: picker.hasScenarioDefault });
  // Search narrows the list to Kiwiland and clearing restores all three.
  await evaluate(`(() => {
    const input = [...document.querySelectorAll("input")].find((el) => /Search countries/.test(el.placeholder || ""));
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(input, "kiw");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await sleep(900);
  const pickerSearch = await pickerState();
  report.picker.search = pickerSearch.rows;
  await screenshot("scenario-country-picker-search.png");
  requireTrue("searching the picker for 'kiw' leaves only Kiwiland", JSON.stringify(pickerSearch.rows) === JSON.stringify(["Kiwiland"]), { rows: pickerSearch.rows });
  await clickButtonText("Cancel");
  await sleep(700);
  requireTrue("cancelling the picker creates no game", (await readGames()).games.length === 1 && (await readGames()).activeGameId === GAME_ID, { games: (await readGames()).games.map((entry) => entry.id) });

  // =========================================================================
  // B. Military tokens: selection, Move, Hold, time skips
  // =========================================================================
  await enterGame();
  requireTrue("browser entered the fresh Emutopia evidence game", (await readGames()).activeGameId === GAME_ID);

  // B1. Click the token's counter (units-fill) -> unit card with Move.
  const darwin = report.setup.positions["emu-1st-cassowary-guards"];
  const sel1 = await selectUnitAt(darwin.lng, darwin.lat, [131.5, -12.4], 6.0);
  report.unitCard = { pos: sel1.pos, card: sel1.card };
  await screenshot("unit-card-move.png");
  requireTrue("clicking an own military token opens its unit card", Boolean(sel1.card) && sel1.card.text.includes("1st Cassowary Guards") && sel1.card.text.includes("Emutopia"), sel1.card?.text?.slice(0, 200));
  requireTrue("own movable formation offers Move (and no Hold before it has an order)", sel1.card?.hasMove === true && sel1.card?.hasHold === false && sel1.card?.mapActions === true, { move: sel1.card?.hasMove, hold: sel1.card?.hasHold, buttons: sel1.card?.buttons });
  requireTrue("own unit card has no garrison note", sel1.card?.garrisonNote === false);

  // B2. Clicking the formation's name label selects the same unit.
  await closeUnitCard();
  await jumpMap([131.5, -12.4], 6.0);
  const labelHit = await evaluate(`(() => {
    const map = window.__OH_MAP__;
    const p = map.project([${darwin.lng}, ${darwin.lat}]);
    for (let dy = 4; dy <= 40; dy += 2) {
      const x = Math.round(p.x);
      const y = Math.round(p.y + dy);
      const hits = map.getLayer("units-name") ? map.queryRenderedFeatures([x, y], { layers: ["units-name"] }) : [];
      const hit = hits.find((feature) => feature?.properties?.id === "emu-1st-cassowary-guards");
      if (hit) return { found: true, x, y, dy, name: hit.properties.name || "" };
    }
    return { found: false, x: Math.round(p.x), y: Math.round(p.y) };
  })()`);
  report.labelClick = { labelHit };
  if (labelHit.found) {
    await clickPoint(labelHit.x, labelHit.y);
    await sleep(900);
    const labelCard = await unitCardState();
    report.labelClick.card = labelCard;
    await screenshot("unit-selected-by-name.png");
    requireTrue("clicking the formation's name label also selects it", Boolean(labelCard) && labelCard.text.includes("1st Cassowary Guards"), { labelHit, card: labelCard?.text?.slice(0, 160) });
  } else {
    requireTrue("the formation's name label is rendered and hit-testable", false, { labelHit });
  }

  // B2b. Both new capital battalions are on the map at their capitals and movable.
  await closeUnitCard();
  const canberraUnit = report.setup.positions["emu-canberra-capital-guards"];
  const selCanberra = await selectUnitAt(canberraUnit.lng, canberraUnit.lat, [149.4, -35.1], 7.4);
  report.capitalUnits = { canberra: { pos: selCanberra.pos, card: selCanberra.card } };
  await screenshot("unit-card-canberra-capital-guards.png");
  requireTrue("the Canberra Capital Guards are selectable at Canberra and offer Move as Emutopia's infantry",
    Boolean(selCanberra.card) && /Canberra Capital Guards/.test(selCanberra.card.text) && /Infantry/.test(selCanberra.card.text) && /Emutopia/.test(selCanberra.card.text) && selCanberra.card.hasMove === true,
    selCanberra.card?.text?.slice(0, 220));
  await closeUnitCard();
  const wellingtonUnit = report.setup.positions["kiw-wellington-city-rifles"];
  const selWellington = await selectUnitAt(wellingtonUnit.lng, wellingtonUnit.lat, [174.95, -41.22], 7.8);
  report.capitalUnits.wellington = { pos: selWellington.pos, card: selWellington.card };
  await screenshot("unit-card-wellington-city-rifles.png");
  // Kiwiland is the foreign power in this Emutopia-led game: its capital
  // battalion can be inspected and is real infantry, but a player Move is
  // correctly refused on a foreign token (playing Kiwiland gives the same
  // Move button through the same ownership rule).
  requireTrue("the Wellington City Rifles are selectable at Wellington as Kiwiland's infantry (foreign token: inspection only)",
    Boolean(selWellington.card) && /Wellington City Rifles/.test(selWellington.card.text) && /Infantry/.test(selWellington.card.text) && /Kiwiland/.test(selWellington.card.text) && selWellington.card.hasMove === false,
    selWellington.card?.text?.slice(0, 220));
  await closeUnitCard();

  // B3. Enemy formation: selectable, inspection only (no Move / Hold).
  const auckland = report.setup.positions["kiw-auckland-rifles"];
  const selEnemy = await selectUnitAt(auckland.lng, auckland.lat, [174.88, -36.86], 7.0);
  report.enemyCard = { pos: selEnemy.pos, card: selEnemy.card };
  await screenshot("unit-card-enemy.png");
  requireTrue("an enemy military token is selectable but offers no Move / Hold", Boolean(selEnemy.card) && selEnemy.card.text.includes("Auckland Rifles") && selEnemy.card.text.includes("Kiwiland") && selEnemy.card.hasMove === false && selEnemy.card.hasHold === false && selEnemy.card.mapActions === false, { text: selEnemy.card?.text?.slice(0, 180), buttons: selEnemy.card?.buttons });
  await closeUnitCard();

  // B4. Move mode + Cancel leaves everything untouched.
  const selOwn = await selectUnitAt(darwin.lng, darwin.lat, [131.5, -12.4], 6.0);
  requireTrue("own unit card reopened before the Move flow", Boolean(selOwn.card) && selOwn.card.hasMove === true);
  await clickSelector('[data-unit-action="move"]');
  await waitFor("Boolean(document.querySelector('[data-unit-action=\"move\"]')) === false", 8000, "unit card closed on Move");
  await sleep(500);
  const modeBanner = await bannerState();
  report.moveMode = { banner: modeBanner };
  await screenshot("unit-move-mode.png");
  requireTrue("clicking Move closes the card and shows the map mode banner with Cancel", modeBanner.present === true && /Click the map to set the destination/.test(modeBanner.text) && modeBanner.hasCancel === true, modeBanner);
  await clickButtonText("Cancel");
  await sleep(700);
  const bannerAfterCancel = await bannerState();
  const worldAfterCancel = await readWorld();
  report.cancel = { bannerAfterCancel, orders: (worldAfterCancel.pendingUnitOrders ?? []).length, unit: posOf(worldAfterCancel, "emu-1st-cassowary-guards") };
  requireTrue("Cancel clears the mode with no order written and the unit unmoved", bannerAfterCancel.present === false && (worldAfterCancel.pendingUnitOrders ?? []).length === 0 && posOf(worldAfterCancel, "emu-1st-cassowary-guards").lng === darwin.lng, report.cancel);

  // B5. Move to inland Queensland: order saved, card reads En route.
  const selOwn2 = await selectUnitAt(darwin.lng, darwin.lat, [131.5, -12.4], 6.0);
  requireTrue("own unit card reopened for the Move order", Boolean(selOwn2.card) && selOwn2.card.hasMove === true);
  await clickSelector('[data-unit-action="move"]');
  await sleep(500);
  await jumpMap([146, -23], 4.2);
  const target1 = await project(145, -22);
  await clickPoint(target1.x, target1.y);
  await sleep(1400);
  let world1 = await readWorld();
  let order1 = (world1.pendingUnitOrders ?? []).find((o) => o.unitId === "emu-1st-cassowary-guards") ?? null;
  let cardAfterMove = await unitCardState();
  report.orders.first = { order: order1, unit: posOf(world1, "emu-1st-cassowary-guards"), card: cardAfterMove, banner: await bannerState() };
  await screenshot("unit-move-ordered.png");
  requireTrue("clicking the destination writes a standing move order and reopens the card reading 'En route to …'", order1?.kind === "move" && Math.abs(order1.toLng - 145) < 0.05 && Math.abs(order1.toLat + 22) < 0.05 && posOf(world1, "emu-1st-cassowary-guards").status === "moving" && /En route to/.test(cardAfterMove?.text || "") && cardAfterMove?.hasHold === true, { order: order1, status: posOf(world1, "emu-1st-cassowary-guards").status, card: cardAfterMove?.text?.slice(0, 200), banner: report.orders.first.banner });
  requireTrue("the destination's region label is used in the order", order1?.targetLabel === "Queensland" || /En route to Queensland/.test(cardAfterMove?.text || ""), { targetLabel: order1?.targetLabel, card: cardAfterMove?.text?.slice(0, 200) });

  // B6. Fleet: order a move, then Hold position cancels it and leaves it still.
  const fleet = report.setup.positions["emu-coral-sea-fleet"];
  await closeUnitCard();
  const selFleet = await selectUnitAt(fleet.lng, fleet.lat, [150.66, -33.62], 5.0);
  requireTrue("the naval formation's card opens with Move", Boolean(selFleet.card) && selFleet.card.text.includes("Coral Sea Fleet") && selFleet.card.hasMove === true, selFleet.card?.text?.slice(0, 160));
  await clickSelector('[data-unit-action="move"]');
  await sleep(500);
  await jumpMap([156, -35], 4.2);
  const targetFleet = await project(156, -35);
  await clickPoint(targetFleet.x, targetFleet.y);
  await sleep(1400);
  let worldFleetOrdered = await readWorld();
  let fleetOrder = (worldFleetOrdered.pendingUnitOrders ?? []).find((o) => o.unitId === "emu-coral-sea-fleet") ?? null;
  requireTrue("the fleet receives its own move order and the card offers Hold position", fleetOrder?.kind === "move" && (await unitCardState())?.hasHold === true, { order: fleetOrder, card: (await unitCardState())?.text?.slice(0, 180) });
  await clickSelector('[data-unit-action="hold"]');
  await sleep(1100);
  const worldHeld = await readWorld();
  const cardHeld = await unitCardState();
  report.hold = { orderBefore: fleetOrder, orderAfter: (worldHeld.pendingUnitOrders ?? []).find((o) => o.unitId === "emu-coral-sea-fleet") ?? null, unit: posOf(worldHeld, "emu-coral-sea-fleet"), card: cardHeld };
  await screenshot("unit-hold-position.png");
  requireTrue("Hold position clears the fleet's order and leaves it on station (Holding position, idle)", report.hold.orderAfter === null && report.hold.unit.posture === "holding" && report.hold.unit.status === "idle" && report.hold.unit.lng === fleet.lng && report.hold.unit.lat === fleet.lat && /Holding position/.test(cardHeld?.text || "") && cardHeld?.hasHold === false, report.hold);
  await closeUnitCard();

  // B7. A long march: re-order the guards far west; one week -> mid-way; one month -> arrived.
  const guardsNow = posOf(worldHeld, "emu-1st-cassowary-guards");
  const selGuards = await selectUnitAt(guardsNow.lng, guardsNow.lat, [131.5, -12.4], 6.0);
  requireTrue("the guards card reopens while en route (Move offered to re-target)", Boolean(selGuards.card) && selGuards.card.hasMove === true && selGuards.card.hasHold === true, { card: selGuards.card?.text?.slice(0, 180) });
  await clickSelector('[data-unit-action="move"]');
  await sleep(500);
  await jumpMap([80, -14], 3.2);
  const targetFar = await project(75, -15);
  await clickPoint(targetFar.x, targetFar.y);
  await sleep(1500);
  let world2 = await readWorld();
  let order2 = (world2.pendingUnitOrders ?? []).find((o) => o.unitId === "emu-1st-cassowary-guards") ?? null;
  report.orders.long = { order: order2, unit: posOf(world2, "emu-1st-cassowary-guards") };
  requireTrue("re-targeting replaces the earlier order with the far destination", order2?.kind === "move" && Math.abs(order2.toLng - 75) < 0.05 && Math.abs(order2.toLat + 15) < 0.05 && (world2.pendingUnitOrders ?? []).filter((o) => o.unitId === "emu-1st-cassowary-guards").length === 1, report.orders.long);

  const week = await skipByLabel("1 week", "2016-01-01");
  const guardsWeek = posOf(week.world, "emu-1st-cassowary-guards");
  const fleetWeek = posOf(week.world, "emu-coral-sea-fleet");
  const weekOrder = (week.world.pendingUnitOrders ?? []).find((o) => o.unitId === "emu-1st-cassowary-guards") ?? null;
  const guardsBefore = posOf(world2, "emu-1st-cassowary-guards");
  const movedKm = sumDist(guardsBefore, guardsWeek);
  report.skips.push({ label: "1 week", gameDate: week.gameDate, guards: guardsWeek, guardsOrder: weekOrder, fleet: fleetWeek, movedKm });
  await closeUnitCard();
  const selWeek = await selectUnitAt(guardsWeek.lng, guardsWeek.lat, [guardsWeek.lng, guardsWeek.lat], 4.0);
  await screenshot("unit-marching-after-week.png");
  requireTrue("after a one-week skip the formation is mid-way, still moving, its order still standing, and its card reads En route", week.gameDate === "2016-01-08" && guardsWeek.status === "moving" && weekOrder?.kind === "move" && movedKm > 1500 && Boolean(selWeek.card) && /En route to/.test(selWeek.card?.text || ""), { gameDate: week.gameDate, status: guardsWeek.status, movedKm, order: weekOrder, card: selWeek.card?.text?.slice(0, 200) });
  requireTrue("the held fleet did not move during the skip", fleetWeek.lng === fleet.lng && fleetWeek.lat === fleet.lat && fleetWeek.status === "idle", { fleet: fleetWeek, before: fleet });

  await closeUnitCard();
  const month = await skipByLabel("1 month", week.gameDate);
  const guardsMonth = posOf(month.world, "emu-1st-cassowary-guards");
  const fleetMonth = posOf(month.world, "emu-coral-sea-fleet");
  const monthOrder = (month.world.pendingUnitOrders ?? []).find((o) => o.unitId === "emu-1st-cassowary-guards") ?? null;
  const remainKm = sumDist(guardsMonth, { lng: 75, lat: -15 });
  report.skips.push({ label: "1 month", gameDate: month.gameDate, guards: guardsMonth, guardsOrder: monthOrder, fleet: fleetMonth, remainKm });
  const selMonth = await selectUnitAt(guardsMonth.lng, guardsMonth.lat, [75, -15], 3.8);
  await screenshot("unit-arrived-after-skip.png");
  requireTrue("after the month skip the formation has arrived: near its destination, idle, order cleared", remainKm <= 65 && guardsMonth.status === "idle" && monthOrder === null && Boolean(selMonth.card) && /1st Cassowary Guards/.test(selMonth.card?.text || ""), { gameDate: month.gameDate, guards: guardsMonth, remainKm, order: monthOrder, card: selMonth.card?.text?.slice(0, 220) });
  requireTrue("the held fleet still has not moved after the month skip", fleetMonth.lng === fleet.lng && fleetMonth.lat === fleet.lat && fleetMonth.posture === "holding", { fleet: fleetMonth });
  await closeUnitCard();

  // B8. Save persisted: reload and the formation is at its new position.
  await evaluate(`location.href = ${JSON.stringify(`${APP}/?mapFillProbe=1`)}`);
  await sleep(3000);
  await enterGame();
  await waitFor("Boolean(window.__OH_MAP__)", 40000, "map handle after reload");
  await jumpMap([75, -15], 3.8);
  const selReload = await selectUnitAt(guardsMonth.lng, guardsMonth.lat, [75, -15], 3.8);
  report.reload = { card: selReload.card?.text?.slice(0, 200), movedTo: { lng: guardsMonth.lng, lat: guardsMonth.lat } };
  requireTrue("after a page reload the formation's new position is still on the map and selectable", Boolean(selReload.card) && /1st Cassowary Guards/.test(selReload.card?.text || ""), report.reload);
  await closeUnitCard();

  // =========================================================================
  // C. Phone: unit card stacks above the HUD dock and fits
  // =========================================================================
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await evaluate(`location.href = ${JSON.stringify(`${APP}/?mapFillProbe=1`)}`);
  await sleep(3000);
  await enterGame();
  await jumpMap([75, -15], 3.8);
  const phonePos = await project(guardsMonth.lng, guardsMonth.lat);
  await clickPoint(phonePos.x, phonePos.y);
  await sleep(1300);
  const phoneCard = await unitCardState();
  const phoneHud = await evaluate(`(() => {
    const z = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return r.width > 0 ? Number(getComputedStyle(el).zIndex) || 0 : null; };
    return { construction: z('[data-oh-construction-button]'), industry: z('[data-oh-industry-button]'), ledger: z('[data-oh-ledger-button]') };
  })()`);
  report.phone = { card: phoneCard, hud: phoneHud };
  await screenshot("unit-card-phone.png");
  requireTrue("phone 390: the unit card fits, shows Move, and sits above the HUD dock", Boolean(phoneCard) && phoneCard.hasMove === true && phoneCard.docOverflow === false && phoneCard.rect?.left >= 0 && phoneCard.rect?.right <= 390 && phoneCard.rootZIndex > Math.max(phoneHud.construction ?? 0, phoneHud.industry ?? 0, phoneHud.ledger ?? 0), report.phone);
  await send("Emulation.clearDeviceMetricsOverride");
  await sleep(500);

  // =========================================================================
  // D. Notice desktop + phone
  // =========================================================================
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
      innerWidth,
      horizontalOverflow: dialog.scrollWidth > dialog.clientWidth + 2,
      docOverflow: document.documentElement.scrollWidth > innerWidth + 1,
      hasContinueButton: [...dialog.querySelectorAll("button")].some((b) => /Continue|Close|Done/i.test(norm(b.innerText))),
    };
  })()`);
  await evaluate(`location.href = ${JSON.stringify(`${APP}/?updateNotice=${NOTICE_ID}`)}`);
  await sleep(2500);
  await waitFor(`(() => { const d = document.querySelector('[role="dialog"]'); return Boolean(d && (d.getAttribute("aria-label") || "").includes(${JSON.stringify(NOTICE_TITLE)})); })()`, 35000, "notice dialog");
  const noticeDesktop = await noticeState();
  await screenshot("update-notice-map-orders.png");
  requireTrue("desktop notice shows the title and 5 lines with no overflow", noticeDesktop?.titleSeen === true && noticeDesktop.lineCount === 5 && noticeDesktop.hasContinueButton === true && noticeDesktop.horizontalOverflow === false && noticeDesktop.docOverflow === false, noticeDesktop);
  requireTrue("desktop notice announces the two capital battalions", /Canberra Capital Guards/.test((noticeDesktop?.lines ?? []).join(" ")) && /Wellington City Rifles/.test((noticeDesktop?.lines ?? []).join(" ")), noticeDesktop?.lines);
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await evaluate(`location.href = ${JSON.stringify(`${APP}/?updateNotice=${NOTICE_ID}`)}`);
  await sleep(2500);
  await waitFor(`(() => { const d = document.querySelector('[role="dialog"]'); return Boolean(d && (d.getAttribute("aria-label") || "").includes(${JSON.stringify(NOTICE_TITLE)})); })()`, 35000, "phone notice");
  const noticePhone = await noticeState();
  await screenshot("update-notice-map-orders-phone.png");
  requireTrue("phone notice shows the title and 5 lines with no overflow", noticePhone?.titleSeen === true && noticePhone.lineCount === 5 && noticePhone.horizontalOverflow === false && noticePhone.docOverflow === false, noticePhone);
  await send("Emulation.clearDeviceMetricsOverride");
  report.notice = { desktop: noticeDesktop, phone: noticePhone, ok: noticeDesktop?.titleSeen === true && noticePhone?.titleSeen === true };

  requireTrue("no AI provider requests were made during capture", report.aiRequests.length === 0, report.aiRequests);
  requireTrue("no browser console errors were recorded", report.consoleErrors.length === 0, report.consoleErrors);
  report.ok = true;
} catch (error) {
  report.error = String(error?.stack || error);
} finally {
  try {
    const games = await readGames();
    report.cleanup = { activeGameId: games?.activeGameId ?? "", games: (games?.games ?? []).map((entry) => entry.id), gameDate: (await readGame())?.gameDate ?? "", serverStillRunning: true };
  } catch (error) {
    report.cleanup = { error: String(error?.message || error) };
  }
  try { ws?.close(); } catch { /* ignore */ }
  try { child.kill(); } catch { /* ignore */ }
}
fs.writeFileSync(path.join(OUT, "map-picker-units-ui-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  ok: report.ok,
  error: report.error,
  assertions: report.assertions.length,
  failedAssertions: report.assertions.filter((entry) => !entry.ok),
  screenshots: report.steps.map((entry) => entry.name),
  consoleErrors: report.consoleErrors,
  aiRequestsSeen: report.aiRequests.length,
  picker: report.picker && { rows: report.picker.rows, playable: report.picker.playableNationsText, search: report.picker.search },
  unitCard: report.unitCard?.card && { text: report.unitCard.card.text.slice(0, 160), buttons: report.unitCard.card.buttons },
  labelClick: report.labelClick && { found: report.labelClick.labelHit?.found, dy: report.labelClick.labelHit?.dy, selected: Boolean(report.labelClick.card) },
  enemyCard: report.enemyCard?.card && { text: report.enemyCard.card.text.slice(0, 160), buttons: report.enemyCard.card.buttons },
  moveMode: report.moveMode,
  cancel: report.cancel,
  orders: report.orders && { first: report.orders.first?.order, long: report.orders.long?.order },
  hold: report.hold && { orderAfter: report.hold.orderAfter, unit: report.hold.unit, card: report.hold.card?.text?.slice(0, 160) },
  skips: report.skips,
  reload: report.reload,
  phone: report.phone && { hasMove: report.phone.card?.hasMove, z: report.phone.card?.rootZIndex, rect: report.phone.card?.rect, overflow: report.phone.card?.docOverflow, hud: report.phone.hud },
  notice: report.notice && { desktop: report.notice.desktop && { title: report.notice.desktop.titleSeen, lines: report.notice.desktop.lineCount, overflow: report.notice.desktop.horizontalOverflow }, phone: report.notice.phone && { title: report.notice.phone.titleSeen, lines: report.notice.phone.lineCount, overflow: report.notice.phone.horizontalOverflow } },
  cleanup: report.cleanup,
}, null, 2));
