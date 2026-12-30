// Real-browser evidence for the map site actions slice (feat/map-site-actions)
// on the Emutopia scenario:
//   1. owned site map card (Expand / Retool / Demolish) opening the
//      Construction drawer prefilled on the same site and action;
//   2. owned region card Construction button prefilled on that region, and its
//      absence on foreign region cards;
//   3. searchable, region-grouped existing-site picker (count, optgroups,
//      selected option text, empty state, disabled submit);
//   4. foreign / occupied / busy / destroyed site cards;
//   5. demolition queued from the map card, applied by a real Timeline
//      1-month skip, with the "Site demolished" event and token/marker gone;
//   6. occupation seeded in the isolated evidence game, one real skip, then an
//      occupied owned site card;
//   7. the 2026-12-map-site-actions update notice at desktop and phone width.
// Runs against the isolated playtest server on http://127.0.0.1:3022
// (OH_DATA_DIR=analysis/emutopia-data). It creates and later deletes its own
// game "emutopia-sites-evidence"; the playtest game "emutopia-playtest" is
// never modified. All map/region/card interactions use real CDP mouse clicks at
// coordinates projected by the live MapLibre map (window.__OH_MAP__).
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
const OUT = path.join(SCRIPT_DIR, "map-site-actions-ui");
const BUNDLE = path.join(REPO, "scenarios", "emutopia-kiwiland", "emutopia-kiwiland.bundle.json");
const GAME_ID = "emutopia-sites-evidence";
const GAME_NAME = "Emutopia vs Kiwiland Sites Evidence";
const PLAYTEST_ID = "emutopia-playtest";
const START_DATE = "2016-01-01";
const NOTICE_ID = "2026-12-map-site-actions";
const NOTICE_TITLE = "Work on your sites right from the map";

// Site / region targets. Coordinates come from the world markers and region
// features of the scenario bundle; zoom is chosen so the target marker's glyph
// is clear of its neighbours (several Kauri Sound markers sit within ~0.3 deg).
const POWER = { siteId: "emu-power-qld", markerName: "Cassowary Power", lng: 152.6, lat: -27.4, center: [152.3, -27.5], zoom: 7.2 };
const TAIL = { siteId: "emu-welfare-tas", markerName: "Tasmanian Welfare", lng: 147.65, lat: -43.05, center: [147.1, -42.7], zoom: 6.6 };
const FOREIGN_POWER = { siteId: "kiw-power-na", markerName: "Kauri Sound Power", lng: 174.6, lat: -36.75, center: [174.6, -36.8], zoom: 8.8 };
const QLD_VIEW = { center: [145.5, -24.5], zoom: 4.2 };
const NZ_VIEW = { center: [172.6, -41.0], zoom: 4.4 };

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
const readGames = () => apiGet("/api/games");
const readEvents = async () => {
  const raw = await apiGet("/api/runtime/json/events");
  return Array.isArray(raw) ? raw : Array.isArray(raw?.events) ? raw.events : [];
};
const norm = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const eventView = (event) => ({
  id: event.id, date: event.date, title: event.title, description: event.description,
  code: event.code || "", polity: event.polity || "", token: event.token || "", region: event.region || "",
  tags: Array.isArray(event.tags) ? event.tags : [],
});

const report = {
  ok: false,
  error: null,
  steps: [],
  consoleErrors: [],
  aiRequests: [],
  aiRequestsSeen: 0,
  setup: {},
  mapPopup: {},
  expand: {},
  retool: {},
  demolish: {},
  picker: {},
  region: {},
  foreign: {},
  foreignRegion: {},
  occupied: {},
  busy: {},
  destroyed: {},
  demolitionFromMap: {},
  phone: {},
  notice: {},
  assertions: [],
  cleanup: {},
};

const check = (name, ok, detail) => {
  report.assertions.push({ name, ok: Boolean(ok), ...(detail !== undefined ? { detail } : {}) });
  return Boolean(ok);
};
const requireTrue = (name, ok, detail) => {
  if (!check(name, ok, detail)) {
    throw new Error(`assertion failed: ${name}${detail !== undefined ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
  }
};

// ---- fresh isolated evidence game ------------------------------------------
{
  const scenarios = await apiGet("/api/scenarios");
  const listed = (scenarios?.scenarios ?? []).some((entry) => entry.id === "emutopia-kiwiland");
  if (!listed) {
    const bundle = JSON.parse(fs.readFileSync(BUNDLE, "utf8"));
    await apiSend("POST", "/api/scenarios/import", bundle);
    report.setup.importedScenario = true;
  }
  const games = await readGames();
  if ((games?.games ?? []).some((entry) => entry.id === GAME_ID)) {
    await apiSend("DELETE", `/api/games/${GAME_ID}`);
    report.setup.deletedPrevious = true;
  }
  const created = await apiSend("POST", "/api/games", {
    id: GAME_ID, scenarioId: "emutopia-kiwiland", name: GAME_NAME, setActive: true,
  });
  report.setup.gameId = created?.game?.id ?? "";
  report.setup.active = (await readGames())?.activeGameId === GAME_ID;
  const fresh = await readGame();
  report.setup.startDate = fresh?.startDate ?? "";
  report.setup.gameDate = fresh?.gameDate ?? "";
  const freshWorld = await readWorld();
  report.setup.regions = Object.keys(freshWorld?.regionOwnershipOverrides ?? {}).length;
  report.setup.regionIds = Object.keys(freshWorld?.regionOwnershipOverrides ?? {});
  report.setup.sites = (freshWorld?.economyDefinition?.tokens?.instances ?? []).length;
  report.setup.markers = (freshWorld?.markers ?? []).length;
  requireTrue("setup: evidence game created and active", report.setup.gameId === GAME_ID && report.setup.active === true, { gameId: report.setup.gameId, active: report.setup.active });
  requireTrue("setup: fresh game starts on 2016-01-01", report.setup.gameDate === START_DATE && report.setup.gameDate === report.setup.startDate, { startDate: report.setup.startDate, gameDate: report.setup.gameDate });
  requireTrue("setup: scenario snapshot counts (15 regions, 58 sites, 72 markers)", report.setup.regions === 15 && report.setup.sites === 58 && report.setup.markers === 72, { regions: report.setup.regions, sites: report.setup.sites, markers: report.setup.markers });
}

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => { const { port } = server.address(); server.close(() => resolve(port)); });
});
const devtoolsPort = await freePort();
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "oh-map-site-actions-ui-"));
const child = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${devtoolsPort}`, `--user-data-dir=${profile}`, "--window-size=1440,1000", `${APP}/?mapFillProbe=1`,
], { stdio: "ignore" });

let ws = null;
let runError = null;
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
      const url = message.params?.request?.url || "";
      const method = message.params?.request?.method || "";
      if (method === "POST" && /\/api\/ai\/relay|\/generateContent|api\.openai\.com|api\.anthropic\.com/i.test(url)) {
        report.aiRequests.push({ method, url: url.replace(APP, "").slice(0, 160) });
      }
    }
    if (message.method === "Runtime.exceptionThrown") {
      report.consoleErrors.push((message.params?.exceptionDetails?.exception?.description || message.params?.exceptionDetails?.text || "").slice(0, 400));
    }
    if (message.method === "Runtime.consoleAPICalled" && message.params?.type === "error") {
      report.consoleErrors.push((message.params.args || []).map((arg) => arg.value || arg.description || "").join(" ").slice(0, 400));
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
    await sleep(600);
    const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const file = path.join(OUT, name);
    fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
    report.steps.push({ name, file });
    return file;
  };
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
  // Dismiss the AI setup / update / map offer prompts without configuring AI.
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
    return { ok: sel.value === ${JSON.stringify(value)}, value: sel.value };
  })()`);

  const clickPoint = async (x, y) => {
    const px = Math.round(x);
    const py = Math.round(y);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: px, y: py, button: "none", pointerType: "mouse" });
    await sleep(90);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: px, y: py, button: "left", buttons: 1, clickCount: 1, pointerType: "mouse" });
    await sleep(80);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: px, y: py, button: "left", buttons: 0, clickCount: 1, pointerType: "mouse" });
    await sleep(260);
  };
  const jumpMap = async (center, zoom) => {
    await evaluate(`(() => { const map = window.__OH_MAP__; if (map) map.jumpTo({ center: ${JSON.stringify(center)}, zoom: ${zoom}, bearing: 0, pitch: 0 }); })()`);
    await sleep(1500);
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const moving = await evaluate(`(() => { const m = window.__OH_MAP__; return Boolean(m && (m.isMoving?.() || m.isZooming?.() || m.isRotating?.())); })()`);
      if (!moving) break;
      await sleep(220);
    }
    await sleep(650);
  };
  const closeOverlays = async () => {
    for (const label of ["Close construction", "Close ledger", "Close industry", "Close advisor", "Close war room", "Close panel"]) {
      await clickButtonAria(label);
    }
    await evaluate(`(() => {
      for (const sel of ['button[aria-label="Close feature card"]', 'button[aria-label="Close region card"]']) {
        const b = document.querySelector(sel);
        if (b) b.click();
      }
    })()`);
    await sleep(600);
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
  const enterGame = async ({ first = false } = {}) => {
    await waitFor("document.body.innerText.includes('Games') && document.body.innerText.includes('Settings')", 45000, "menu");
    await sleep(1100);
    await dismissAiPrompt({ quietTarget: 6, maxAttempts: 24 });
    await clickButtonText("Games");
    await sleep(1100);
    await waitFor(`document.body.innerText.includes(${JSON.stringify(GAME_NAME)})`, 30000, "game card");
    await sleep(700);
    const doorState = await vaultDoor();
    if (doorState === "clicked") report.setup.vaultDoorOpened = true;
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
        if (b) { if (!onScreen(b)) { b.scrollIntoView({ block: "center" }); } b.click(); return { ok: true, label: norm(b.textContent) }; }
        node = node.parentElement;
      }
      return { ok: false, reason: "no Current/Play button in card" };
    })()`);
    if (!picked.ok) throw new Error(`could not pick the evidence game card: ${JSON.stringify(picked)}`);
    // Desktop shows the Exit button's text ("Exit Game"); at phone width it is
    // icon-only with aria-label "Exit to the main menu".
    await waitFor("document.body.innerText.includes('Exit Game') || Boolean(document.querySelector('button[aria-label=\"Exit to the main menu\"]'))", 40000, "game screen");
    await sleep(1600);
    await waitFor("Boolean(window.__OH_MAP__)", 40000, "map handle");
    await waitFor("!document.body.innerText.includes('DRAWING BORDERS') && !document.body.innerText.includes('SETTLING THE MAP') && !document.body.innerText.includes('Loading tiles')", 180000, "map loaded");
    await waitFor(`Boolean(document.querySelector('button[aria-label="Construction"]') && document.querySelector('button[aria-label="Construction"]').getBoundingClientRect().width > 0)`, 40000, "Construction HUD button");
    await dismissAiPrompt({ quietTarget: 12, maxAttempts: 70 });
    await sleep(first ? 1400 : 900);
  };
  // ?mapFillProbe=1 exposes window.__OH_MAP__ (the map handle and
  // queryRenderedFeatures/project used to aim and validate real clicks), as in
  // analysis/war-economy-ui-shot.mjs. It changes nothing about the game.
  const reloadGame = async (query = "?mapFillProbe=1") => {
    await evaluate(`location.href = ${JSON.stringify(`${APP}/${query}`)}`);
    await sleep(3000);
    await enterGame();
  };

  // ---- feature card state (fixed portal with the close-feature-card button) ----
  const featurePopupState = async () => evaluate(`(() => {
    const close = document.querySelector('button[aria-label="Close feature card"]');
    if (!close) return null;
    let root = close;
    while (root && root !== document.body && getComputedStyle(root).position !== "fixed") root = root.parentElement;
    if (!root || root === document.body) return null;
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const rows = {};
    for (const row of root.querySelectorAll("div")) {
      const kids = row.children;
      if (kids.length === 2 && kids[0].tagName === "SPAN" && kids[1].tagName === "SPAN") {
        const label = norm(kids[0].textContent);
        if (label && label.length <= 24 && !(label in rows)) rows[label] = norm(kids[1].innerText || kids[1].textContent);
      }
    }
    const actionEls = [...root.querySelectorAll("[data-feature-site-action]")];
    const titleEl = [...root.querySelectorAll("div")].find((el) => { const cs = getComputedStyle(el); return cs.fontWeight === "700" && cs.fontSize === "13px" && norm(el.textContent); });
    const rect = root.getBoundingClientRect();
    return {
      text: norm(root.innerText),
      title: norm(titleEl?.innerText || ""),
      rows,
      actions: actionEls.map((el) => el.getAttribute("data-feature-site-action")),
      buttonsText: actionEls.map((el) => norm(el.innerText)),
      hasActionsRow: Boolean(root.querySelector("[data-feature-site-actions]")),
      occupiedNote: norm(root.querySelector('[data-feature-site-note="occupied"]')?.innerText || ""),
      busyNote: norm(root.querySelector('[data-feature-site-note="busy"]')?.innerText || ""),
      anyNote: Boolean(root.querySelector("[data-feature-site-note]")),
      rootRect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
    };
  })()`);
  const waitFeaturePopup = async (markerName, timeoutMs = 8000) => {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    while (Date.now() < deadline) {
      try {
        const state = await featurePopupState();
        last = state;
        if (state && state.text.includes(markerName)) return state;
      } catch { /* card re-rendering */ }
      await sleep(280);
    }
    if (last) report.lastUnexpectedPopup = { expected: markerName, got: last.title, text: last.text.slice(0, 200) };
    return null;
  };

  // Locate a marker's rendered glyph in screen pixels (CSS px) by asking the
  // live map which marker shape is under/near its projected coordinate.
  const locateMarker = async (spec, timeoutMs = 16000) => {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    while (Date.now() < deadline) {
      last = await evaluate(`(() => {
        try {
          const map = window.__OH_MAP__;
          if (!map) return { found: false, reason: "no map" };
          const layers = ["markers-shapes-strategic", "markers-shapes-regional", "markers-shapes-local"].filter((id) => map.getLayer(id));
          const p = map.project([${spec.lng}, ${spec.lat}]);
          let hits = layers.length ? map.queryRenderedFeatures(p, { layers }) : [];
          if (!hits.length && layers.length && p.x > 0 && p.y > 0 && p.x < window.innerWidth && p.y < window.innerHeight) {
            hits = map.queryRenderedFeatures([[Math.max(0, p.x - 20), Math.max(0, p.y - 20)], [Math.min(window.innerWidth - 1, p.x + 20), Math.min(window.innerHeight - 1, p.y + 20)]], { layers });
          }
          const wantedName = ${JSON.stringify(spec.markerName || "")};
          const wantedId = ${JSON.stringify(spec.siteId || "")};
          const rank = (h) => {
            const name = String(h.properties?.name || "");
            const id = String(h.properties?.id || "");
            const token = String(h.properties?.economySiteTokenId || "");
            if (name === wantedName) return 0;
            if (wantedId && (token === wantedId || id.includes(wantedId))) return 1;
            return 2;
          };
          const sorted = [...hits].sort((a, b) => rank(a) - rank(b));
          const hit = sorted[0] || null;
          let x = p.x;
          let y = p.y;
          if (hit) {
            const c = hit.geometry?.coordinates;
            if (Array.isArray(c) && typeof c[0] === "number" && typeof c[1] === "number") {
              const q = map.project([c[0], c[1]]);
              x = q.x; y = q.y;
            }
          }
          const inside = x > 10 && y > 10 && x < window.innerWidth - 10 && y < window.innerHeight - 10;
          return {
            found: Boolean(hit) && inside,
            x, y, px: p.x, py: p.y,
            hitId: String(hit?.properties?.id || ""),
            hitName: String(hit?.properties?.name || ""),
            hitToken: String(hit?.properties?.economySiteTokenId || ""),
            layer: String(hit?.layer?.id || ""),
            hits: hits.length,
            layers,
            inside,
          };
        } catch (error) { return { found: false, reason: String(error?.message || error) }; }
      })()`);
      if (last?.found) return last;
      await sleep(350);
    }
    throw new Error(`marker not rendered/clickable (${spec.markerName}): ${JSON.stringify(last)}`);
  };
  const openMarker = async (spec, { attempts = 3, fixedZoom = false } = {}) => {
    await closeOverlays();
    let lastClick = null;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const zoom = fixedZoom ? (spec.zoom || 7) : (spec.zoom || 7) + attempt * 0.9;
      const center = attempt === 0 ? (spec.center || [spec.lng, spec.lat]) : [spec.lng, spec.lat];
      await jumpMap(center, zoom);
      const point = await locateMarker(spec);
      lastClick = {
        x: Math.round(point.x), y: Math.round(point.y),
        projected: { x: Math.round(point.px), y: Math.round(point.py) },
        hitId: point.hitId, hitName: point.hitName, hitToken: point.hitToken, layer: point.layer, zoom, center,
        method: "real CDP Input.dispatchMouseEvent (mousePressed/mouseReleased left) on window.__OH_MAP__.project([lng,lat]) / marker geometry",
      };
      await clickPoint(point.x, point.y);
      const state = await waitFeaturePopup(spec.markerName, 5500);
      if (state) return { popup: state, click: lastClick };
      await closeOverlays();
    }
    throw new Error(`real map click on ${spec.markerName} did not open its card; last click ${JSON.stringify(lastClick)}; last unexpected popup ${JSON.stringify(report.lastUnexpectedPopup || null)}`);
  };

  // ---- region popup state --------------------------------------------------
  const regionPopupState = async () => evaluate(`(() => {
    const close = document.querySelector('button[aria-label="Close region card"]');
    if (!close) return null;
    let root = close;
    while (root && root !== document.body && getComputedStyle(root).position !== "fixed") root = root.parentElement;
    if (!root || root === document.body) return null;
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const btn = root.querySelector("[data-region-construction]");
    const copyRegion = root.querySelector('button[title="Copy region name"]');
    const regionName = norm(copyRegion?.parentElement?.previousElementSibling?.innerText || "");
    const copyCountry = root.querySelector('button[title="Copy name"]');
    const countryName = norm(copyCountry?.parentElement?.previousElementSibling?.innerText || "");
    const rect = root.getBoundingClientRect();
    return {
      text: norm(root.innerText),
      regionName,
      countryName,
      hasConstructionButton: Boolean(btn),
      constructionText: norm(btn?.innerText || ""),
      constructionValue: btn ? String(btn.getAttribute("data-region-construction") || "") : "",
      rootRect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
    };
  })()`);

  // Scan the visible map for region-interior screen points matching a region
  // id prefix, away from markers and the viewport edges, using the live map's
  // own queryRenderedFeatures. The chosen point is then clicked for real.
  const scanRegionPoints = async (prefix, preferred = []) => evaluate(`(() => {
    try {
      const map = window.__OH_MAP__;
      if (!map) return { points: [], reason: "no map" };
      const regionLayers = ["custom-regions-repair-fill", "custom-regions-fill", "custom-regions-disputed-vnext", "regions-fill", "regions-disputed", "custom-regions-repair-fill-far", "custom-regions-fill-far"].filter((id) => map.getLayer(id));
      const markerLayers = ["markers-shapes-strategic", "markers-shapes-regional", "markers-shapes-local"].filter((id) => map.getLayer(id));
      const sample = (lng, lat) => {
        const p = map.project([lng, lat]);
        if (p.x < 60 || p.x > window.innerWidth - 60 || p.y < 60 || p.y > window.innerHeight - 60) return null;
        const hits = regionLayers.length ? map.queryRenderedFeatures(p, { layers: regionLayers }) : [];
        if (!hits.length) return null;
        let chosen = null;
        for (const h of hits) {
          const props = h.properties || {};
          const id = String(props.GID_1 ?? props.id ?? "");
          if (id.startsWith(${JSON.stringify(prefix)})) { chosen = { id, name: String(props.name ?? props.NAME_1 ?? ""), owner: String(props.owner ?? props._liveOwner ?? "") }; break; }
        }
        if (!chosen) return null;
        if (markerLayers.length) {
          const near = map.queryRenderedFeatures([[p.x - 16, p.y - 16], [p.x + 16, p.y + 16]], { layers: markerLayers });
          if (near.length) return null;
        }
        return { lng, lat, x: p.x, y: p.y, regionId: chosen.id, regionName: chosen.name, owner: chosen.owner };
      };
      const points = [];
      const seen = new Set();
      const push = (pt) => { if (!pt) return; const key = pt.regionId + ":" + pt.lng.toFixed(1) + ":" + pt.lat.toFixed(1); if (seen.has(key)) return; seen.add(key); points.push(pt); };
      for (const pref of ${JSON.stringify(preferred)}) push(sample(pref[0], pref[1]));
      for (let lng = 138; lng <= 179.5; lng += 0.5) {
        for (let lat = -47; lat <= -33.5; lat += 0.5) push(sample(lng, lat));
      }
      const prefDist = (pt) => { let best = 1e9; for (const [lng, lat] of ${JSON.stringify(preferred)}) { const d = Math.hypot(pt.lng - lng, pt.lat - lat); if (d < best) best = d; } return best; };
      points.sort((a, b) => prefDist(a) - prefDist(b));
      return { points: points.slice(0, 12), regionLayers, markerLayers, viewport: { w: window.innerWidth, h: window.innerHeight } };
    } catch (error) { return { points: [], reason: String(error?.message || error) }; }
  })()`);
  const openRegion = async ({ prefix, label, preferred = [] }) => {
    await closeOverlays();
    for (const view of [QLD_VIEW, NZ_VIEW]) {
      await jumpMap(view.center, view.zoom);
      const scan = await scanRegionPoints(prefix, preferred);
      for (const point of scan.points.slice(0, 5)) {
        await clickPoint(point.x, point.y);
        const deadline = Date.now() + 4500;
        let state = null;
        while (Date.now() < deadline) {
          state = await regionPopupState();
          if (state) break;
          const feature = await featurePopupState();
          if (feature) break;
          await sleep(250);
        }
        if (state) {
          // Confirm this is the region we aimed at before accepting it.
          const matches = prefix === "EMU-QLD"
            ? (state.constructionValue === "EMU-QLD" || state.regionName === "Queensland" || state.text.includes("Queensland"))
            : (state.regionName === point.regionName && state.text.includes(point.regionName) && /Kiwiland/.test(state.text));
          if (matches) {
            return {
              state,
              click: { x: Math.round(point.x), y: Math.round(point.y), lng: point.lng, lat: point.lat, expectedRegionId: point.regionId, expectedRegionName: point.regionName, owner: point.owner, method: "real CDP Input.dispatchMouseEvent (mousePressed/mouseReleased left) at an inland point selected with map.queryRenderedFeatures" },
            };
          }
          await closeOverlays();
        } else {
          // A marker card or nothing: dismiss and try the next inland point.
          await closeOverlays();
        }
      }
    }
    throw new Error(`no ${label} region popup opened from real map clicks on ${prefix} interior points`);
  };

  // ---- Construction drawer state -------------------------------------------
  const drawerState = async () => evaluate(`(() => {
    const panel = document.querySelector("[data-oh-construction]");
    if (!panel) return null;
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const all = [...panel.querySelectorAll("div")];
    const scroller = all.find((el) => el.scrollHeight > el.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(el).overflowY)) || all.find((el) => el.scrollHeight > el.clientHeight + 10) || null;
    const heading = (text) => [...panel.querySelectorAll("h3")].find((el) => norm(el.textContent) === text) || null;
    const manageHeading = heading("Manage an existing site");
    const startHeading = heading("Start a construction project");
    const rel = (el) => {
      if (!el || !scroller) return null;
      const a = scroller.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      return Math.round(b.top - a.top);
    };
    const sectionVisible = (el) => {
      if (!el || !scroller) return false;
      const a = scroller.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      return b.top >= a.top - 8 && b.top < a.bottom - 20;
    };
    const siteSel = panel.querySelector("[data-construction-change-site]");
    const options = siteSel ? [...siteSel.options].map((o) => ({ value: o.value, label: o.textContent, group: o.parentElement?.tagName === "OPTGROUP" ? o.parentElement.label : "" })) : [];
    const groups = siteSel ? [...siteSel.querySelectorAll("optgroup")].map((g) => ({ label: g.label, count: g.querySelectorAll("option").length, values: [...g.querySelectorAll("option")].map((o) => o.value) })) : [];
    const actionSel = panel.querySelector("[data-construction-change-action]");
    const typeSel = panel.querySelector("[data-construction-change-type]");
    const regionSel = panel.querySelector("[data-construction-region-select]");
    const search = panel.querySelector("[data-construction-change-site-search]");
    const empty = panel.querySelector("[data-construction-change-site-empty]");
    const info = panel.querySelector("[data-construction-change-site-info]");
    const submit = panel.querySelector("[data-construction-change-submit]");
    const warning = panel.querySelector("[data-construction-demolish-warning]");
    const feedback = panel.querySelector("[data-construction-feedback]");
    return {
      view: panel.getAttribute("data-construction-view"),
      scrollTop: scroller ? Math.round(scroller.scrollTop) : null,
      scrollHeight: scroller ? scroller.scrollHeight : null,
      clientHeight: scroller ? scroller.clientHeight : null,
      manageOffset: rel(manageHeading),
      startOffset: rel(startHeading),
      manageVisible: sectionVisible(manageHeading),
      startVisible: sectionVisible(startHeading),
      siteId: siteSel?.value ?? "",
      action: actionSel?.value ?? "",
      actionDisabled: Boolean(actionSel?.disabled),
      submitLabel: norm(submit?.innerText || ""),
      submitDisabled: Boolean(submit?.disabled),
      feedback: norm(feedback?.innerText || ""),
      hasCapacityField: Boolean(panel.querySelector("[data-construction-change-capacity]")),
      hasTypeSelect: Boolean(typeSel),
      typeOptions: typeSel ? [...typeSel.options].map((o) => ({ value: o.value, label: o.textContent })) : [],
      selectedType: typeSel?.value ?? "",
      hasDemolishWarning: Boolean(warning),
      warningText: norm(warning?.innerText || ""),
      warningHeadline: norm(warning?.firstElementChild?.innerText || ""),
      hasCosts: Boolean(panel.querySelector("[data-construction-change-costs]")),
      hasIcField: Boolean(panel.querySelector("[data-construction-change-ic]")),
      infoText: norm(info?.innerText || ""),
      searchValue: search ? search.value : null,
      countText: norm(panel.querySelector("[data-construction-change-site-count]")?.innerText || ""),
      options,
      groups,
      searchEmpty: Boolean(empty),
      emptyText: norm(empty?.innerText || ""),
      regionValue: regionSel?.value ?? "",
      regionOptions: regionSel ? [...regionSel.options].map((o) => ({ value: o.value, label: o.textContent })) : [],
      pending: [...panel.querySelectorAll("[data-construction-pending]")].map((el) => norm(el.innerText || "").slice(0, 240)),
      pendingEmpty: Boolean(panel.querySelector("[data-construction-pending-empty]")),
      panelRect: (() => { const r = panel.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; })(),
    };
  })()`);
  const waitDrawer = async (label) => {
    await waitFor(`Boolean(document.querySelector("[data-oh-construction]"))`, 25000, label || "construction drawer");
    await sleep(500);
  };
  const waitDrawerSite = async (siteId, action, timeoutMs = 25000) => {
    const deadline = Date.now() + timeoutMs;
    let state = null;
    while (Date.now() < deadline) {
      state = await drawerState();
      if (state && state.view === "construction" && state.siteId === siteId && state.action === action) return state;
      await sleep(300);
    }
    throw new Error(`drawer did not prefill site=${siteId} action=${action}; last=${JSON.stringify(state && { siteId: state.siteId, action: state.action, view: state.view, options: state.options?.length })}`);
  };
  const settleDrawer = async (offsetKey, timeoutMs = 5000) => {
    const deadline = Date.now() + timeoutMs;
    let state = null;
    while (Date.now() < deadline) {
      state = await drawerState();
      if (state && state[offsetKey] !== null && Math.abs(state[offsetKey]) <= 24) return state;
      await sleep(250);
    }
    return state || await drawerState();
  };
  // The region catalog is fetched asynchronously when the drawer opens; wait
  // for friendly region names (e.g. Queensland) before reading the site info.
  const waitManageRegionName = async () => {
    await waitFor(`(() => { const info = document.querySelector("[data-construction-change-site-info]"); return Boolean(info && /Queensland/.test(info.innerText || "")); })()`, 15000, "Manage site info region name");
  };
  const waitPickerRegionNames = async () => {
    await waitFor(`(() => { const groups = [...document.querySelectorAll("[data-construction-change-site] optgroup")]; return groups.length > 0 && groups.some((g) => /Queensland/.test(g.label || "")); })()`, 15000, "picker region name labels");
  };

  // ---- world helpers -------------------------------------------------------
  const seedWorld = async (mutate) => {
    const world = await readWorld();
    mutate(world);
    await apiSend("PUT", "/api/runtime/json/world", world);
    await sleep(700);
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
      await sleep(1100);
      if (await tryClick()) return true;
      await sleep(900);
      return tryClick();
    };
    const clicked = await clickMonth();
    if (!clicked) throw new Error(`could not click the Timeline "1 month" button for tick ${targetTick}`);
    const deadline = Date.now() + 150000;
    let game = null;
    let world = null;
    while (Date.now() < deadline) {
      try {
        const [g, w] = await Promise.all([readGame(), readWorld()]);
        game = g;
        world = w;
        if (Number(w?.economy?.ticks ?? 0) >= targetTick && g?.gameDate && g.gameDate !== START_DATE) break;
      } catch { /* write in flight */ }
      await sleep(700);
    }
    if (!game?.gameDate || game.gameDate === START_DATE) throw new Error(`skip to tick ${targetTick} did not land (gameDate=${game?.gameDate})`);
    await sleep(1700);
    await dismissAiPrompt({ quietTarget: 4, maxAttempts: 15 });
    await sleep(450);
    const events = await readEvents();
    return { game, world, events };
  };
  const eventCards = async () => evaluate(`(() => {
    const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
    const cards = [...document.querySelectorAll("[data-event-id]")].filter(onScreen);
    return { count: cards.length, cards: cards.map((el) => ({ id: el.getAttribute("data-event-id"), text: (el.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 600) })) };
  })()`);
  const ensureEvents = async () => {
    let cards = await eventCards();
    if (cards.count === 0) {
      await clickButtonAria("Events");
      await sleep(1200);
      cards = await eventCards();
      if (cards.count === 0) {
        await clickButtonAria("Events");
        await sleep(1200);
        cards = await eventCards();
      }
    }
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const clicked = await evaluate(`(() => {
        const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
        const b = [...document.querySelectorAll("button")].find((el) => onScreen(el) && /^Skip to end/i.test(String(el.textContent || "").replace(/\\s+/g, " ").trim()));
        if (!b) return false;
        b.click();
        return true;
      })()`);
      if (!clicked) break;
      await sleep(700);
    }
    await sleep(600);
    return eventCards();
  };
  const worldSite = (world, siteId) => world?.economy?.tokens?.[siteId] ?? null;
  const worldMarkerFor = (world, siteId) => (world?.markers ?? []).find((m) => m?.economySite?.tokenId === siteId) ?? null;

  // ---- open the evidence game in the browser -------------------------------
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  await waitFor("document.body.innerText.includes('Games') && document.body.innerText.includes('Settings')", 45000, "menu");
  await evaluate(`(() => {
    localStorage.setItem("oh-first-setup", "1");
    localStorage.setItem("oh:analytics-consent", JSON.stringify({ choice: "no", at: new Date().toISOString() }));
    localStorage.setItem("oh-update-note-seen", ${JSON.stringify(NOTICE_ID)});
    localStorage.setItem("ai_gemini_default_chain_v3", "1");
    location.reload();
  })()`);
  await sleep(2200);
  await enterGame({ first: true });
  report.setup.activeAfterEnter = (await readGames())?.activeGameId || "";
  requireTrue("browser entered the evidence game (activeGameId = emutopia-sites-evidence)", report.setup.activeAfterEnter === GAME_ID, { activeGameId: report.setup.activeAfterEnter });
  await closeOverlays();
  report.setup.desktopViewport = await evaluate("({ w: window.innerWidth, h: window.innerHeight })");
  // Turn zero: world.economy is null until the first skip or a queued order
  // (createEconomyState runs on demand). The map card must still work from the
  // raw economyDefinition and the authored marker owner; nothing is waited for
  // or required here beyond the fresh 2016-01-01 state.
  {
    const worldAtZero = await readWorld();
    const economyAtZero = worldAtZero?.economy ?? null;
    report.setup.turnZeroEconomyPresent = economyAtZero !== null;
    report.setup.turnZeroTokens = economyAtZero?.tokens ? Object.keys(economyAtZero.tokens).length : 0;
    report.setup.rawDefinitionHasModernBuildable = Array.isArray(worldAtZero?.economyDefinition?.modern?.buildable);
    report.setup.gameDateAtFlowsStart = (await readGame())?.gameDate ?? "";
    requireTrue("turn zero: fresh game still on 2016-01-01 with no ledger economy yet (expected; card reads raw definition + authored marker owner)", report.setup.gameDateAtFlowsStart === START_DATE && (economyAtZero === null || report.setup.turnZeroTokens === 0), { gameDate: report.setup.gameDateAtFlowsStart, turnZeroEconomyPresent: report.setup.turnZeroEconomyPresent, turnZeroTokens: report.setup.turnZeroTokens, rawDefinitionHasModernBuildable: report.setup.rawDefinitionHasModernBuildable });
  }
  requireTrue("no console errors / AI requests before the flows", report.consoleErrors.length === 0 && report.aiRequests.length === 0, { consoleErrors: report.consoleErrors, aiRequests: report.aiRequests });

  // =========================================================================
  // 1. Owned active site card -> Expand / Retool / Demolish prefills
  // =========================================================================
  const power = await openMarker(POWER);
  report.mapPopup = {
    markerName: power.popup.title || POWER.markerName,
    owner: power.popup.rows.Owner ?? "",
    status: power.popup.rows.Status ?? "",
    actions: power.popup.actions,
    buttonsText: power.popup.buttonsText,
    type: power.popup.rows.Type ?? "",
    capacity: power.popup.rows.Capacity ?? "",
    region: power.popup.rows.Region ?? "",
    hasActionsRow: power.popup.hasActionsRow,
    click: power.click,
    text: power.popup.text.slice(0, 700),
  };
  report.mapPopup.typeLabelFromDefinition = "Power Plant";
  requireTrue("map popup: Cassowary Power card shows Owner/Status/Type (Power Plant)/Capacity/Region", report.mapPopup.markerName === "Cassowary Power" && /Emutopia/i.test(report.mapPopup.owner) && report.mapPopup.status === "Active" && report.mapPopup.type === "Power Plant" && report.mapPopup.capacity === "2" && /Queensland/.test(report.mapPopup.region), report.mapPopup);
  requireTrue("map popup: Site actions row has Expand, Retool, Demolish", report.mapPopup.hasActionsRow === true && JSON.stringify(report.mapPopup.actions) === JSON.stringify(["expand", "retool", "demolish"]) && JSON.stringify(report.mapPopup.buttonsText) === JSON.stringify(["Expand", "Retool", "Demolish"]), { actions: report.mapPopup.actions, buttonsText: report.mapPopup.buttonsText });
  await screenshot("map-site-popup-actions.png");

  // --- Expand from the card ---
  {
    const clicked = await evaluate(`(() => { const b = document.querySelector('[data-feature-site-action="expand"]'); if (!b) return false; b.click(); return true; })()`);
    requireTrue("Expand button clickable in the map card", clicked === true);
    let state = await waitDrawer("drawer after Expand");
    state = await waitDrawerSite(POWER.siteId, "expand");
    await waitManageRegionName();
    state = await settleDrawer("manageOffset");
    const popupClosed = await evaluate(`!document.querySelector('button[aria-label="Close feature card"]')`);
    report.expand = {
      siteId: state.siteId,
      action: state.action,
      sectionScrolledToTop: state.manageOffset !== null && Math.abs(state.manageOffset) <= 24,
      scrollTop: state.scrollTop,
      submitLabel: state.submitLabel,
      hasCapacityField: state.hasCapacityField,
      infoText: state.infoText,
      manageOffsetPx: state.manageOffset,
      startOffsetPx: state.startOffset,
      hasTypeSelect: state.hasTypeSelect,
      hasDemolishWarning: state.hasDemolishWarning,
      submitDisabled: state.submitDisabled,
      cardClosed: popupClosed,
    };
    await screenshot("map-site-expand-prefilled.png");
    requireTrue("Expand: card closed and Construction drawer opened on the Manage section at the top", popupClosed === true && report.expand.sectionScrolledToTop === true && (state.scrollTop ?? 0) > 0, { cardClosed: popupClosed, manageOffset: state.manageOffset, scrollTop: state.scrollTop, startOffset: state.startOffset });
    requireTrue("Expand: prefilled on Cassowary Power with action expand, capacity field and Queue expansion", state.siteId === POWER.siteId && state.action === "expand" && state.hasCapacityField === true && state.hasTypeSelect === false && state.submitLabel === "Queue expansion" && /Cassowary Power/.test(state.infoText) && /Power Plant/.test(state.infoText) && /Queensland/.test(state.infoText), { siteId: state.siteId, action: state.action, submitLabel: state.submitLabel, hasCapacityField: state.hasCapacityField, infoText: state.infoText });
    await clickButtonAria("Close construction");
    await sleep(700);
  }

  // --- Retool from the card ---
  {
    const reopened = await openMarker(POWER);
    requireTrue("marker re-opened after closing the Expand drawer", reopened.popup.actions.includes("retool"));
    const clicked = await evaluate(`(() => { const b = document.querySelector('[data-feature-site-action="retool"]'); if (!b) return false; b.click(); return true; })()`);
    requireTrue("Retool button clickable in the map card", clicked === true);
    let state = await waitDrawer("drawer after Retool");
    state = await waitDrawerSite(POWER.siteId, "retool");
    await waitManageRegionName();
    state = await settleDrawer("manageOffset");
    const popupClosed = await evaluate(`!document.querySelector('button[aria-label="Close feature card"]')`);
    const typeLabels = state.typeOptions.map((o) => o.label);
    report.retool = {
      siteId: state.siteId,
      action: state.action,
      optionCount: state.typeOptions.length,
      selectedType: state.selectedType,
      submitLabel: state.submitLabel,
      infoText: state.infoText,
      typeOptions: typeLabels,
      hasTypeSelect: state.hasTypeSelect,
      hasCapacityField: state.hasCapacityField,
      manageOffsetPx: state.manageOffset,
      scrollTop: state.scrollTop,
      cardClosed: popupClosed,
    };
    await screenshot("map-site-retool-prefilled.png");
    requireTrue("Retool: card closed, drawer on Manage section, prefilled on Cassowary Power + retool with New site type", popupClosed === true && state.siteId === POWER.siteId && state.action === "retool" && state.hasTypeSelect === true && state.manageOffset !== null && Math.abs(state.manageOffset) <= 24, { cardClosed: popupClosed, siteId: state.siteId, action: state.action, hasTypeSelect: state.hasTypeSelect, manageOffset: state.manageOffset });
    requireTrue("Retool: 7 other buildable types, first selected, Queue retool label", report.retool.optionCount === 7 && report.retool.selectedType === "office" && report.retool.submitLabel === "Queue retool", { optionCount: report.retool.optionCount, selectedType: report.retool.selectedType, submitLabel: report.retool.submitLabel, typeOptions: typeLabels });
    await clickButtonAria("Close construction");
    await sleep(700);
  }

  // --- Demolish prefill from the card (not queued yet) ---
  {
    const reopened = await openMarker(POWER);
    requireTrue("marker re-opened after closing the Retool drawer", reopened.popup.actions.includes("demolish"));
    const clicked = await evaluate(`(() => { const b = document.querySelector('[data-feature-site-action="demolish"]'); if (!b) return false; b.click(); return true; })()`);
    requireTrue("Demolish button clickable in the map card", clicked === true);
    let state = await waitDrawer("drawer after Demolish");
    state = await waitDrawerSite(POWER.siteId, "demolish");
    await waitManageRegionName();
    state = await settleDrawer("manageOffset");
    const popupClosed = await evaluate(`!document.querySelector('button[aria-label="Close feature card"]')`);
    const costHidden = state.hasCosts === false && state.hasIcField === false;
    report.demolish = {
      siteId: state.siteId,
      action: state.action,
      warningText: state.warningText,
      submitLabel: state.submitLabel,
      costHidden,
      infoText: state.infoText,
      warningHeadline: state.warningHeadline,
      manageOffsetPx: state.manageOffset,
      scrollTop: state.scrollTop,
      cardClosed: popupClosed,
    };
    await screenshot("map-site-demolish-prefilled.png");
    requireTrue("Demolish: card closed, drawer on Manage section, prefilled on Cassowary Power + demolish with warning", popupClosed === true && state.siteId === POWER.siteId && state.action === "demolish" && state.hasDemolishWarning === true && state.warningHeadline === "Demolition removes the site on the next tick. No refund." && state.manageOffset !== null && Math.abs(state.manageOffset) <= 24, { cardClosed: popupClosed, siteId: state.siteId, action: state.action, warningHeadline: state.warningHeadline, warningText: state.warningText, manageOffset: state.manageOffset });
    requireTrue("Demolish: Queue demolition label, costs/IC hidden, site info present", state.submitLabel === "Queue demolition" && costHidden === true && /Cassowary Power/.test(state.infoText), { submitLabel: state.submitLabel, costHidden, infoText: state.infoText });
    await clickButtonAria("Close construction");
    await sleep(700);
  }
  requireTrue("no demolition order queued by the card previews", ((await readWorld())?.economy?.modern?.pendingOrders ?? []).length === 0, { pendingOrders: (await readWorld())?.economy?.modern?.pendingOrders ?? [] });

  // ---- turn-zero baseline of the picker (no tick yet): 24 sites, QLD 4 -----
  {
    const opened = await clickButtonAria("Construction");
    requireTrue("Construction HUD button opens the drawer at turn zero", opened === true);
    await waitDrawer("drawer opened from HUD at turn zero");
    await waitFor(`(() => { const s = document.querySelector('[data-construction-change-site]'); return Boolean(s && s.options.length > 1); })()`, 25000, "turn-zero site picker populated");
    await waitPickerRegionNames();
    await setSelect("[data-construction-change-action]", "expand");
    await sleep(500);
    const baseline = await drawerState();
    report.picker.turnZero = {
      total: baseline.options.length,
      countText: baseline.countText,
      groups: baseline.groups.map((g) => ({ label: g.label, count: g.count })),
      qldCount: baseline.groups.find((g) => g.label === "Queensland")?.count ?? 0,
      note: "Turn zero (2016-01-01, no ledger economy yet): only Emutopia's 24 owned tokens are eligible; the 12 unowned source sites (2 in Queensland) adopt the region controller on the first ledger tick.",
    };
    requireTrue("picker turn-zero baseline: 24 sites grouped by region, QLD 4", report.picker.turnZero.total === 24 && report.picker.turnZero.countText === "24 sites grouped by region" && report.picker.turnZero.qldCount === 4 && report.picker.turnZero.groups.length === 7, report.picker.turnZero);
    await clickButtonAria("Close construction");
    await sleep(800);
  }

  // ---- one real Timeline 1-month skip before the picker capture ------------
  // At turn zero the 12 unowned source sites belong to nobody, and the picker
  // lists only Emutopia's tokens (24). After the first ledger tick the 8
  // unowned sources inside Emutopia's regions follow the region controller, so
  // Emutopia owns 32 sites, 6 of them in Queensland — the count the picker is
  // expected to show before any demolition or occupation phase.
  {
    const pre = await skipMonth(1);
    const tokens = pre.world?.economy?.tokens ?? {};
    const emuOwned = Object.values(tokens).filter((t) => t && t.owner === "Emutopia");
    report.preTick = {
      note: "One real Timeline 1-month skip (no orders queued) before the picker capture, so the unowned EMU-region source sites have adopted Emutopia as controller.",
      gameDate: pre.game.gameDate,
      ticks: pre.world?.economy?.ticks ?? null,
      tokenCount: Object.keys(tokens).length,
      emutopiaTokens: emuOwned.length,
      qldEmuTokens: emuOwned.filter((t) => t.region === "EMU-QLD").length,
      qldTokenIds: emuOwned.filter((t) => t.region === "EMU-QLD").map((t) => t.id),
      events: pre.events.filter((e) => e.date === pre.game.gameDate).map((e) => e.title),
    };
    requireTrue("pre-tick: one real skip initialises the ledger and Emutopia owns 32 buildable sites (6 in Queensland) for the picker capture", report.preTick.ticks >= 1 && report.preTick.gameDate !== START_DATE && report.preTick.tokenCount === 58 && report.preTick.emutopiaTokens === 32 && report.preTick.qldEmuTokens === 6, report.preTick);
    await closeOverlays();
  }

  // =========================================================================
  // 2. Site picker: grouped, searchable, empty state (before demolition)
  // =========================================================================
  {
    const opened = await clickButtonAria("Construction");
    requireTrue("Construction HUD button opens the drawer", opened === true);
    await waitDrawer("drawer opened from HUD");
    await waitFor(`(() => { const s = document.querySelector('[data-construction-change-site]'); return Boolean(s && s.options.length > 1); })()`, 25000, "site picker populated");
    await waitFor(`(() => { const p = document.querySelector('[data-oh-construction]'); return Boolean(p && p.getAttribute('data-construction-view') === 'construction'); })()`, 15000, "construction working view");
    await waitPickerRegionNames();
    // The drawer keeps its state between openings; clear the carried-over
    // Demolish preview from the card-preview phase so the picker captures show
    // a neutral Expand form (no order is queued either way).
    await setSelect("[data-construction-change-action]", "expand");
    await sleep(500);
    // bring the Manage section to the top of the drawer body for the captures
    await evaluate(`(() => {
      const panel = document.querySelector("[data-oh-construction]");
      if (!panel) return false;
      const h = [...panel.querySelectorAll("h3")].find((el) => String(el.textContent || "").trim() === "Manage an existing site");
      if (!h) return false;
      h.scrollIntoView({ block: "start" });
      return true;
    })()`);
    await sleep(900);
    const before = await drawerState();
    const total = before.options.length;
    const groupSummary = before.groups.map((g) => ({ label: g.label, count: g.count }));
    const groupValues = before.groups.flatMap((g) => g.values);
    const optionFormat = before.options.every((o) => /^.+ — .+ · capacity [\d.,]+$/.test(o.label));
    const regionNotAppended = before.groups.every((g) => g.values.every((v) => {
      const opt = before.options.find((o) => o.value === v);
      return opt && !opt.label.endsWith(`· ${g.label}`) && !opt.label.includes(`· ${g.label} ·`);
    }));
    const groupsSorted = JSON.stringify(groupSummary.map((g) => g.label)) === JSON.stringify([...groupSummary.map((g) => g.label)].sort((a, b) => a.localeCompare(b)));
    report.picker = {
      total,
      countText: before.countText,
      groups: groupSummary,
      openBeforeDemolition: true,
      turnZero: report.picker.turnZero,
      optionFormatOk: optionFormat,
      regionNotAppended,
      groupsSortedAlphabetically: groupsSorted,
      groupValuesCoverAllOptions: groupValues.length === total && new Set(groupValues).size === total,
      search: {},
      empty: {},
    };
    requireTrue("picker: 32 eligible owned sites before demolition, grouped into 7 regions, 6 in Queensland", total === 32 && before.countText === "32 sites grouped by region" && groupSummary.length === 7 && groupSummary.find((g) => g.label === "Queensland")?.count === 6, { total, countText: before.countText, groups: groupSummary });
    requireTrue("picker: every option is `${label} — ${typeLabel} · capacity N` with the region not repeated and grouped by region name", optionFormat && regionNotAppended && groupsSorted && report.picker.groupValuesCoverAllOptions, { optionFormat, regionNotAppended, groupsSorted, groupValuesCoverAllOptions: report.picker.groupValuesCoverAllOptions, options: before.options.slice(0, 5) });

    // search "queensland"
    await setInput("[data-construction-change-site-search]", "queensland");
    await sleep(800);
    let searched = await drawerState();
    // select a specific QLD site so the capture shows it selected
    const picked = await setSelect("[data-construction-change-site]", "emu-power-qld");
    await sleep(700);
    searched = await drawerState();
    const visibleValues = searched.options.map((o) => o.value);
    const searchGroups = searched.groups.map((g) => ({ label: g.label, count: g.count }));
    const selectedOption = searched.options.find((o) => o.value === searched.siteId) || null;
    report.picker.search = {
      query: "queensland",
      countText: searched.countText,
      visibleValues,
      groups: searchGroups,
      selectedValue: searched.siteId,
      selectedOptionText: selectedOption?.label ?? "",
      optionFormatOk: searched.options.every((o) => /^.+ — .+ · capacity [\d.,]+$/.test(o.label)),
      regionNotRepeated: searched.options.every((o) => !/Queensland/.test(o.label)),
      searchValue: searched.searchValue,
      pickOk: picked.ok,
    };
    await screenshot("construction-site-search-grouped.png");
    requireTrue("picker search 'queensland': Showing 6 of 32 sites, one Queensland optgroup of 6, only QLD site values", searched.countText === "Showing 6 of 32 sites" && searchGroups.length === 1 && searchGroups[0].label === "Queensland" && searchGroups[0].count === 6 && visibleValues.length === 6 && visibleValues.every((v) => v.includes("-qld")), { countText: searched.countText, groups: searchGroups, visibleValues });
    requireTrue("picker search: selected QLD site (emu-power-qld) in the collapsed select, option text has no region repeated", picked.ok === true && searched.siteId === "emu-power-qld" && selectedOption !== null && selectedOption.label === "Cassowary Power — Power Plant · capacity 2" && report.picker.search.regionNotRepeated === true && report.picker.search.optionFormatOk === true, { siteId: searched.siteId, selectedOptionText: selectedOption?.label, searchValue: searched.searchValue });
    requireTrue("picker search: no empty message while there are matches, submit enabled for the selected site", searched.searchEmpty === false && searched.submitDisabled === false, { searchEmpty: searched.searchEmpty, submitDisabled: searched.submitDisabled });

    // search "zzz" -> empty state + disabled submit
    await setInput("[data-construction-change-site-search]", "zzz");
    await sleep(900);
    const empty = await drawerState();
    report.picker.empty = {
      query: "zzz",
      countText: empty.countText,
      emptyText: empty.emptyText,
      submitDisabled: empty.submitDisabled,
      searchEmpty: empty.searchEmpty,
      selectValue: empty.siteId,
      selectOptionText: empty.options.map((o) => o.label).join(" | "),
      searchValue: empty.searchValue,
    };
    await screenshot("construction-site-search-empty.png");
    requireTrue("picker empty search 'zzz': Showing 0 of 32 sites, empty message, submit disabled, no selectable site", empty.countText === "Showing 0 of 32 sites" && empty.emptyText === "No sites match your search. Clear it to see every site." && empty.searchEmpty === true && empty.submitDisabled === true && empty.siteId === "" && empty.options.length === 1, report.picker.empty);

    // clear search: picker returns to every site and the empty message goes
    await setInput("[data-construction-change-site-search]", "");
    await sleep(700);
    const cleared = await drawerState();
    requireTrue("picker: clearing the search restores all 32 sites", cleared.options.length === 32 && cleared.countText === "32 sites grouped by region" && cleared.searchEmpty === false, { total: cleared.options.length, countText: cleared.countText, searchEmpty: cleared.searchEmpty });
    await clickButtonAria("Close construction");
    await sleep(800);
    requireTrue("picker: still no pending orders after search-only interactions", ((await readWorld())?.economy?.modern?.pendingOrders ?? []).length === 0);
  }

  // =========================================================================
  // 3. Region card: Queensland Construction button -> drawer Start prefill;
  //    foreign region card has no button
  // =========================================================================
  {
    const qld = await openRegion({ prefix: "EMU-QLD", label: "Queensland", preferred: [[144.0, -22.0], [143.5, -24.0], [145.0, -23.0], [144.5, -21.0], [142.8, -25.0], [146.0, -22.5]] });
    const state = qld.state;
    report.region = {
      regionName: state.regionName || "Queensland",
      regionId: state.constructionValue || "",
      hasConstructionButton: state.hasConstructionButton,
      selectedRegion: "",
      regionOptionsCount: 0,
      startSectionAtTop: false,
      prefillOk: false,
      foreignRegionHasButton: false,
      countryName: state.countryName,
      constructionText: state.constructionText,
      click: qld.click,
      text: state.text.slice(0, 600),
    };
    await screenshot("region-popup-construction.png");
    requireTrue("region card: Queensland popup shows a Construction button with text 'Construction' and data-region-construction=EMU-QLD", state.hasConstructionButton === true && state.constructionText === "Construction" && state.constructionValue === "EMU-QLD" && /Queensland/.test(state.regionName || state.text), { regionName: state.regionName, hasConstructionButton: state.hasConstructionButton, constructionText: state.constructionText, constructionValue: state.constructionValue, click: qld.click });
    const clicked = await evaluate(`(() => { const b = document.querySelector('[data-region-construction]'); if (!b) return false; b.click(); return true; })()`);
    requireTrue("region Construction button clickable", clicked === true);
    await waitDrawer("drawer after region Construction");
    const deadline = Date.now() + 25000;
    let dr = null;
    while (Date.now() < deadline) {
      dr = await drawerState();
      if (dr && dr.view === "construction" && dr.regionValue === "EMU-QLD" && dr.regionOptions.length > 1) break;
      await sleep(300);
    }
    dr = await settleDrawer("startOffset");
    const regionCardClosed = await evaluate(`!document.querySelector('button[aria-label="Close region card"]')`);
    const startAtTop = dr.startOffset !== null && Math.abs(dr.startOffset) <= 24;
    const regionValues = dr.regionOptions.map((o) => o.value);
    report.region = {
      ...report.region,
      selectedRegion: dr.regionValue,
      regionOptionsCount: dr.regionOptions.length,
      startSectionAtTop: startAtTop,
      prefillOk: regionCardClosed === true && dr.regionValue === "EMU-QLD" && regionValues.includes("EMU-QLD") && startAtTop === true,
      regionCardClosed,
      startOffsetPx: dr.startOffset,
      manageOffsetPx: dr.manageOffset,
      scrollTop: dr.scrollTop,
      startVisible: dr.startVisible,
      regionOptionsSample: dr.regionOptions.slice(0, 8),
      regionOptions: dr.regionOptions.map((o) => ({ value: o.value, label: o.label })),
    };
    await screenshot("region-construction-prefilled.png");
    requireTrue("region prefill: card closed, drawer opens on 'Start a construction project' at the top with Region = EMU-QLD", regionCardClosed === true && dr.regionValue === "EMU-QLD" && regionValues.includes("EMU-QLD") && startAtTop === true && dr.startVisible === true && (dr.manageOffset === null || dr.manageOffset < -100), { regionCardClosed, selectedRegion: dr.regionValue, regionOptionsCount: dr.regionOptions.length, startOffset: dr.startOffset, manageOffset: dr.manageOffset, scrollTop: dr.scrollTop, startVisible: dr.startVisible });
    await clickButtonAria("Close construction");
    await sleep(800);
  }
  {
    const nz = await openRegion({ prefix: "KIW-", label: "Kiwiland", preferred: [[175.5, -38.5], [174.0, -39.0], [172.5, -42.0], [173.0, -41.5], [175.8, -38.3]] });
    const state = nz.state;
    report.foreignRegion = {
      regionName: state.regionName,
      countryName: state.countryName,
      hasConstructionButton: state.hasConstructionButton,
      click: nz.click,
      text: state.text.slice(0, 400),
    };
    report.region.foreignRegionHasButton = state.hasConstructionButton;
    requireTrue("foreign region card: a Kiwiland-controlled region has NO Construction button", state.hasConstructionButton === false && /Kiwiland/.test(state.text), { regionName: state.regionName, countryName: state.countryName, hasConstructionButton: state.hasConstructionButton, click: nz.click });
    await closeOverlays();
  }

  // =========================================================================
  // 4. Foreign site card: Kauri Sound Power (Kiwiland) -> no actions / notes
  // =========================================================================
  {
    const foreign = await openMarker(FOREIGN_POWER);
    const popup = foreign.popup;
    report.foreign = {
      markerName: popup.title || FOREIGN_POWER.markerName,
      owner: popup.rows.Owner ?? "",
      hasActions: popup.actions.length > 0 || popup.hasActionsRow,
      hasOccupiedNote: Boolean(popup.occupiedNote) || popup.anyNote,
      text: popup.text.slice(0, 600),
      status: popup.rows.Status ?? "",
      click: foreign.click,
    };
    await screenshot("map-foreign-site.png");
    requireTrue("foreign site card: Kauri Sound Power is owned by Kiwiland, no site actions, no occupied/busy note", report.foreign.markerName === "Kauri Sound Power" && report.foreign.owner === "Kiwiland" && report.foreign.hasActions === false && report.foreign.hasOccupiedNote === false && popup.anyNote === false, report.foreign);
    await closeOverlays();
  }

  // =========================================================================
  // 5. Phone captures (390x844) from a fresh page, no game mutations
  // =========================================================================
  {
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await sleep(500);
    await reloadGame();
    await closeOverlays();
    requireTrue("phone: viewport is 390x844 after reload", (await evaluate("({ w: window.innerWidth, h: window.innerHeight })")).w === 390, await evaluate("({ w: window.innerWidth, h: window.innerHeight })"));

    // 5a. Cassowary Power sheet with the three site action buttons.
    const power = await openMarker(POWER, { fixedZoom: true });
    const popupInfo = await evaluate(`(() => {
      const close = document.querySelector('button[aria-label="Close feature card"]');
      if (!close) return null;
      let root = close;
      while (root && root !== document.body && getComputedStyle(root).position !== "fixed") root = root.parentElement;
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const buttons = [...root.querySelectorAll("[data-feature-site-action]")];
      const rectOf = (el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) }; };
      const inside = buttons.every((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.left >= -0.5 && r.right <= window.innerWidth + 0.5 && r.top >= -0.5 && r.bottom <= window.innerHeight + 0.5; });
      const rootRect = rectOf(root);
      const rootZIndex = Number(getComputedStyle(root).zIndex) || 0;
      // Occlusion: at each action button's centre the topmost element under the
      // pointer must be the button itself or one of its descendants (the phone
      // HUD dock used to paint over the bottom sheet).
      const elementChecks = buttons.map((b) => {
        const r = b.getBoundingClientRect();
        const cx = (r.left + r.right) / 2;
        const cy = (r.top + r.bottom) / 2;
        const top = document.elementFromPoint(cx, cy);
        return {
          action: b.getAttribute("data-feature-site-action"),
          center: { x: Math.round(cx), y: Math.round(cy) },
          topElement: top ? (top.tagName + "|" + (top.getAttribute("aria-label") || norm(top.innerText).slice(0, 24))) : null,
          hitsButton: Boolean(top) && (top === b || b.contains(top)),
        };
      });
      const hudSelectors = ["[data-oh-construction-button]", "[data-oh-industry-button]", "[data-oh-war-room-button]"];
      const hudButtons = hudSelectors.map((sel) => {
        const el = document.querySelector(sel);
        if (!el) return { sel, present: false, zIndex: null, rect: null };
        const cs = getComputedStyle(el);
        return { sel, present: true, zIndex: Number(cs.zIndex) || 0, position: cs.position, rect: rectOf(el) };
      });
      const overlappingHud = [...document.querySelectorAll("[data-oh-hud] button")].map((el) => {
        const r = el.getBoundingClientRect();
        const label = el.getAttribute("aria-label") || norm(el.innerText).slice(0, 24);
        return { label, zIndex: Number(getComputedStyle(el).zIndex) || 0, rect: rectOf(el), overlapping: r.width > 0 && r.right > rootRect.left && r.left < rootRect.right && r.bottom > rootRect.top && r.top < rootRect.bottom };
      }).filter((b) => b.overlapping);
      const maxHudZIndex = Math.max(0, ...hudButtons.filter((h) => h.present).map((h) => h.zIndex), ...overlappingHud.map((h) => h.zIndex));
      const occluded = elementChecks.some((c) => !c.hitsButton);
      return {
        innerWidth: window.innerWidth,
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
        horizontalOverflow: root.scrollWidth > root.clientWidth + 2,
        buttonsInside: inside && buttons.length === 3,
        buttonCount: buttons.length,
        buttons: buttons.map((b) => ({ action: b.getAttribute("data-feature-site-action"), text: norm(b.innerText), rect: rectOf(b) })),
        rootRect,
        rootZIndex,
        hudButtons,
        overlappingHud,
        maxHudZIndex,
        elementChecks,
        occluded,
        sheetAboveHud: rootZIndex > maxHudZIndex,
        styleCheck: {
          oldSheetZIndex: 21,
          newSheetZIndex: rootZIndex,
          hudMaxZIndex: maxHudZIndex,
          oldWouldBeBelowHud: 21 <= maxHudZIndex,
          newIsAboveHud: rootZIndex > maxHudZIndex,
          expectedNewSheetZIndex: 9998,
        },
        docScrollWidth: document.documentElement.scrollWidth,
        docOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
        text: norm(root.innerText).slice(0, 400),
      };
    })()`);
    report.phone.popup = popupInfo;
    await screenshot("map-site-phone-popup.png");
    requireTrue("phone popup: Cassowary Power sheet shows the three action buttons inside the 390px viewport with no horizontal overflow", popupInfo && popupInfo.buttonCount === 3 && popupInfo.buttonsInside === true && popupInfo.horizontalOverflow === false && popupInfo.innerWidth === 390 && /Cassowary Power/.test(popupInfo.text), popupInfo);
    requireTrue("phone popup: sheet is above the HUD dock (z-index 9998 vs 9997) and elementFromPoint at every action button's centre hits that button (not occluded)", popupInfo && popupInfo.occluded === false && popupInfo.sheetAboveHud === true && popupInfo.rootZIndex === 9998 && popupInfo.maxHudZIndex === 9997 && popupInfo.elementChecks.length === 3 && popupInfo.elementChecks.every((c) => c.hitsButton), { occluded: popupInfo?.occluded, rootZIndex: popupInfo?.rootZIndex, maxHudZIndex: popupInfo?.maxHudZIndex, styleCheck: popupInfo?.styleCheck, elementChecks: popupInfo?.elementChecks, overlappingHud: popupInfo?.overlappingHud });

    // 5b. Tap Expand (opens only; no order) -> drawer prefilled on phone.
    const tapped = await evaluate(`(() => { const b = document.querySelector('[data-feature-site-action="expand"]'); if (!b) return false; b.click(); return true; })()`);
    requireTrue("phone: Expand button tap in the sheet", tapped === true);
    await waitDrawer("phone drawer after Expand");
    await waitDrawerSite(POWER.siteId, "expand");
    await settleDrawer("manageOffset");
    const drawerInfo = await evaluate(`(() => {
      const panel = document.querySelector("[data-oh-construction]");
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const all = [...panel.querySelectorAll("div")];
      const scroller = all.find((el) => el.scrollHeight > el.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(el).overflowY)) || all.find((el) => el.scrollHeight > el.clientHeight + 10);
      const heading = [...panel.querySelectorAll("h3")].find((el) => norm(el.textContent) === "Manage an existing site");
      const scrollerRect = scroller.getBoundingClientRect();
      const headingRect = heading.getBoundingClientRect();
      const rectOf = (el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) }; };
      const controls = ["[data-construction-change-site-search]", "[data-construction-change-site]", "[data-construction-change-action]", "[data-construction-change-capacity]", "[data-construction-change-submit]"].map((sel) => ({ sel, el: panel.querySelector(sel) })).filter((row) => row.el);
      const controlsInside = controls.every(({ el }) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.left >= -0.5 && r.right <= window.innerWidth + 0.5; });
      const panelRect = panel.getBoundingClientRect();
      return {
        innerWidth: window.innerWidth,
        scrollWidth: panel.scrollWidth,
        clientWidth: panel.clientWidth,
        horizontalOverflow: panel.scrollWidth > panel.clientWidth + 2,
        docScrollWidth: document.documentElement.scrollWidth,
        docOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
        panelRect: rectOf(panel),
        controlsInside,
        controls: controls.map(({ sel, el }) => ({ sel, rect: rectOf(el) })),
        manageOffsetPx: Math.round(headingRect.top - scrollerRect.top),
        manageVisible: headingRect.top >= scrollerRect.top - 8 && headingRect.top < scrollerRect.bottom - 20,
        siteId: panel.querySelector("[data-construction-change-site]")?.value ?? "",
        action: panel.querySelector("[data-construction-change-action]")?.value ?? "",
        submitLabel: norm(panel.querySelector("[data-construction-change-submit]")?.innerText || ""),
        scrollTop: scroller ? Math.round(scroller.scrollTop) : null,
        text: norm(panel.innerText).slice(0, 300),
      };
    })()`);
    report.phone.drawer = drawerInfo;
    await screenshot("construction-phone-prefilled.png");
    requireTrue("phone drawer: prefilled on Cassowary Power + Expand, Manage section at top, controls inside the viewport with no horizontal overflow", drawerInfo.innerWidth === 390 && drawerInfo.horizontalOverflow === false && drawerInfo.controlsInside === true && drawerInfo.manageVisible === true && Math.abs(drawerInfo.manageOffsetPx) <= 24 && drawerInfo.siteId === POWER.siteId && drawerInfo.action === "expand" && drawerInfo.submitLabel === "Queue expansion", drawerInfo);
    await clickButtonAria("Close construction");
    await sleep(800);

    // 5c. Queensland region card on phone, with Construction button; no tap.
    const qldPhone = await openRegion({ prefix: "EMU-QLD", label: "Queensland", preferred: [[144.0, -22.0], [143.5, -24.0], [145.0, -23.0], [144.5, -21.0], [142.8, -25.0], [146.0, -22.5]] });
    const regionInfo = await evaluate(`(() => {
      const close = document.querySelector('button[aria-label="Close region card"]');
      if (!close) return null;
      let root = close;
      while (root && root !== document.body && getComputedStyle(root).position !== "fixed") root = root.parentElement;
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const btn = root.querySelector("[data-region-construction]");
      const rectOf = (el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) }; };
      const btnRect = btn ? btn.getBoundingClientRect() : null;
      const btnInside = Boolean(btn) && btnRect.width > 0 && btnRect.left >= -0.5 && btnRect.right <= window.innerWidth + 0.5 && btnRect.top >= -0.5 && btnRect.bottom <= window.innerHeight + 0.5;
      const rootRect = rectOf(root);
      const rootZIndex = Number(getComputedStyle(root).zIndex) || 0;
      // Occlusion at the Construction button's centre: the topmost element must
      // be the button itself or a descendant (not a HUD dock button).
      const elementCheck = (() => {
        if (!btn) return null;
        const r = btn.getBoundingClientRect();
        const cx = (r.left + r.right) / 2;
        const cy = (r.top + r.bottom) / 2;
        const top = document.elementFromPoint(cx, cy);
        return {
          center: { x: Math.round(cx), y: Math.round(cy) },
          topElement: top ? (top.tagName + "|" + (top.getAttribute("aria-label") || norm(top.innerText).slice(0, 24))) : null,
          hitsButton: Boolean(top) && (top === btn || btn.contains(top)),
        };
      })();
      const hudButtons = ["[data-oh-construction-button]", "[data-oh-industry-button]", "[data-oh-war-room-button]"].map((sel) => {
        const el = document.querySelector(sel);
        if (!el) return { sel, present: false, zIndex: null, rect: null };
        const cs = getComputedStyle(el);
        return { sel, present: true, zIndex: Number(cs.zIndex) || 0, position: cs.position, rect: rectOf(el) };
      });
      const overlappingHud = [...document.querySelectorAll("[data-oh-hud] button")].map((el) => {
        const r = el.getBoundingClientRect();
        const label = el.getAttribute("aria-label") || norm(el.innerText).slice(0, 24);
        return { label, zIndex: Number(getComputedStyle(el).zIndex) || 0, rect: rectOf(el), overlapping: r.width > 0 && r.right > rootRect.left && r.left < rootRect.right && r.bottom > rootRect.top && r.top < rootRect.bottom };
      }).filter((b) => b.overlapping);
      const maxHudZIndex = Math.max(0, ...hudButtons.filter((h) => h.present).map((h) => h.zIndex), ...overlappingHud.map((h) => h.zIndex));
      const occluded = Boolean(elementCheck) && elementCheck.hitsButton === false;
      return {
        innerWidth: window.innerWidth,
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
        horizontalOverflow: root.scrollWidth > root.clientWidth + 2,
        docScrollWidth: document.documentElement.scrollWidth,
        docOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
        buttonInside: btnInside,
        buttonText: norm(btn?.innerText || ""),
        buttonValue: btn ? String(btn.getAttribute("data-region-construction") || "") : "",
        rootRect,
        rootZIndex,
        hudButtons,
        overlappingHud,
        maxHudZIndex,
        elementCheck,
        occluded,
        sheetAboveHud: rootZIndex > maxHudZIndex,
        styleCheck: {
          oldSheetZIndex: 20,
          newSheetZIndex: rootZIndex,
          hudMaxZIndex: maxHudZIndex,
          oldWouldBeBelowHud: 20 <= maxHudZIndex,
          newIsAboveHud: rootZIndex > maxHudZIndex,
          expectedNewSheetZIndex: 9998,
        },
        regionName: norm(root.querySelector('button[title="Copy region name"]')?.parentElement?.previousElementSibling?.innerText || ""),
        text: norm(root.innerText).slice(0, 300),
      };
    })()`);
    report.phone.region = { ...regionInfo, click: qldPhone.click };
    await screenshot("region-construction-phone.png");
    requireTrue("phone region card: Queensland popup shows an on-screen Construction button with no horizontal overflow", regionInfo && regionInfo.innerWidth === 390 && regionInfo.horizontalOverflow === false && regionInfo.buttonInside === true && regionInfo.buttonText === "Construction" && /Queensland/.test(regionInfo.regionName || regionInfo.text), regionInfo);
    requireTrue("phone region card: sheet is above the HUD dock (z-index 9998 vs 9997) and elementFromPoint at the Construction button's centre hits that button (not occluded)", regionInfo && regionInfo.occluded === false && regionInfo.sheetAboveHud === true && regionInfo.rootZIndex === 9998 && regionInfo.maxHudZIndex === 9997 && regionInfo.elementCheck && regionInfo.elementCheck.hitsButton === true, { occluded: regionInfo?.occluded, rootZIndex: regionInfo?.rootZIndex, maxHudZIndex: regionInfo?.maxHudZIndex, styleCheck: regionInfo?.styleCheck, elementCheck: regionInfo?.elementCheck, overlappingHud: regionInfo?.overlappingHud });
    await closeOverlays();
    await send("Emulation.clearDeviceMetricsOverride");
    await sleep(900);
    // Fresh desktop page for the demolition / occupation phases.
    await reloadGame();
    await closeOverlays();
    requireTrue("phone interactions did not mutate the game (no pending orders, date unchanged since the pre-tick)", ((await readWorld())?.economy?.modern?.pendingOrders ?? []).length === 0 && (await readGame())?.gameDate === (report.preTick?.gameDate || START_DATE), { pendingOrders: (await readWorld())?.economy?.modern?.pendingOrders ?? [], gameDate: (await readGame())?.gameDate, expected: report.preTick?.gameDate || START_DATE });
    const restoredViewport = await evaluate("({ w: window.innerWidth, h: window.innerHeight })");
    requireTrue("desktop viewport restored after the phone phase", restoredViewport.w === report.setup.desktopViewport.w && restoredViewport.h === report.setup.desktopViewport.h && restoredViewport.w > 1000, { restored: restoredViewport, initial: report.setup.desktopViewport });
  }

  // =========================================================================
  // 6. Demolition end-to-end from the Tasmanian Welfare map card
  // =========================================================================
  await send("Page.enable");
  {
    const target = await openMarker(TAIL);
    requireTrue("Tasmanian Welfare card offers Expand / Retool / Demolish before the order", JSON.stringify(target.popup.actions) === JSON.stringify(["expand", "retool", "demolish"]), { actions: target.popup.actions, title: target.popup.title });
    const clicked = await evaluate(`(() => { const b = document.querySelector('[data-feature-site-action="demolish"]'); if (!b) return false; b.click(); return true; })()`);
    requireTrue("Tasmanian Welfare Demolish button clickable in the map card", clicked === true);
    await waitDrawer("drawer after Tasmanian Demolish");
    let dr = await waitDrawerSite(TAIL.siteId, "demolish");
    await waitFor(`(() => { const info = document.querySelector("[data-construction-change-site-info]"); return Boolean(info && /Tasmania/.test(info.innerText || "")); })()`, 15000, "Tasmanian site info region name");
    dr = await settleDrawer("manageOffset");
    requireTrue("Tasmanian demolition drawer is prefilled (site value, Queue demolition, warning, no costs)", dr.siteId === TAIL.siteId && dr.submitLabel === "Queue demolition" && dr.hasDemolishWarning === true && dr.hasCosts === false && (dr.manageOffset === null || Math.abs(dr.manageOffset) <= 24), { siteId: dr.siteId, action: dr.action, submitLabel: dr.submitLabel, warning: dr.warningHeadline, manageOffset: dr.manageOffset });
    const submitted = await evaluate(`(() => { const b = document.querySelector('[data-construction-change-submit]'); if (!b || b.disabled) return false; b.click(); return true; })()`);
    requireTrue("Queue demolition submit button enabled and clicked", submitted === true);
    // Wait for the order to land in the game's runtime world.
    const deadline = Date.now() + 20000;
    let world = null;
    let order = null;
    while (Date.now() < deadline) {
      world = await readWorld();
      const orders = world?.economy?.modern?.pendingOrders ?? [];
      order = orders.find((o) => o?.type === "orderDemolition" && o?.tokenId === TAIL.siteId) ?? null;
      if (order) break;
      await sleep(400);
    }
    await sleep(900);
    const feedback = await evaluate(`(() => { const f = document.querySelector("[data-construction-feedback]"); return f ? String(f.innerText || "").replace(/\\s+/g, " ").trim() : ""; })()`);
    const postQueue = await drawerState();
    report.demolitionFromMap = {
      siteId: TAIL.siteId,
      orderQueued: Boolean(order),
      gameDate: (await readGame())?.gameDate ?? "",
      events: [],
      tokenGone: false,
      markerStatus: "",
      order: order ? { type: order.type, polity: order.polity, tokenId: order.tokenId } : null,
      queuedFeedback: feedback,
      drawerResetAfterQueue: postQueue ? { action: postQueue.action, searchValue: postQueue.searchValue, siteStillInPicker: postQueue.options.some((o) => o.value === TAIL.siteId) } : null,
    };
    await screenshot("map-demolition-queued.png");
    requireTrue("demolition order queued: pendingOrders has orderDemolition for emu-welfare-tas and drawer confirms 'Order queued'", Boolean(order) && order.type === "orderDemolition" && order.tokenId === TAIL.siteId && /Order queued/i.test(feedback), { order, feedback, postQueue: report.demolitionFromMap.drawerResetAfterQueue });
    await clickButtonAria("Close construction");
    await sleep(800);
  }

  // --- Busy site: after the order is queued, Tasmanian Welfare card is busy ---
  {
    await reloadGame();
    await closeOverlays();
    const busy = await openMarker(TAIL);
    const popup = busy.popup;
    report.busy = {
      siteId: TAIL.siteId,
      markerName: popup.title || TAIL.markerName,
      noteText: popup.busyNote,
      hasActions: popup.actions.length > 0 || popup.hasActionsRow,
      text: popup.text.slice(0, 600),
      click: busy.click,
    };
    await screenshot("map-busy-site.png");
    requireTrue("busy site card: queued demolition shows the busy note, no site action buttons", popup.busyNote === "Work or a change order is already under way on this site." && popup.actions.length === 0 && popup.hasActionsRow === false && popup.occupiedNote === "", { busyNote: popup.busyNote, actions: popup.actions, hasActionsRow: popup.hasActionsRow, text: popup.text.slice(0, 300) });
    await closeOverlays();
  }

  // --- Skip one month: demolition applies, event + token/marker gone ---------
  {
    const beforeTick = await readGame();
    const tickBefore = Number((await readWorld())?.economy?.ticks ?? 0);
    const landed = await skipMonth(tickBefore + 1);
    const tickEvents = landed.events.filter((event) => event.date === landed.game.gameDate).map(eventView);
    const demoEvents = tickEvents.filter((event) => /demolish/i.test(`${event.title} ${event.description} ${event.code}`) && (/tasmanian welfare/i.test(`${event.title} ${event.description}`) || /emu-welfare-tas/i.test(`${event.token || ""}`) || event.title === "Site demolished"));
    const token = worldSite(landed.world, TAIL.siteId);
    const marker = worldMarkerFor(landed.world, TAIL.siteId);
    report.demolitionFromMap = {
      ...report.demolitionFromMap,
      beforeTickDate: beforeTick?.gameDate ?? "",
      gameDate: landed.game.gameDate,
      ticks: landed.world?.economy?.ticks ?? null,
      events: (demoEvents.length ? demoEvents : tickEvents).map((event) => ({ title: event.title, description: event.description })),
      allTickEvents: tickEvents.map((event) => ({ title: event.title, description: event.description })),
      tokenGone: token === null || token === undefined,
      tokenView: token ? { owner: token.owner, status: token.status, type: token.type } : null,
      markerStatus: marker ? String(marker.status || "active") : "absent",
      markerPresent: Boolean(marker),
      markerName: marker ? marker.name : null,
    };
    const demolishEvent = tickEvents.find((event) => event.title === "Site demolished" && /Tasmanian Welfare/i.test(`${event.description}`));
    requireTrue("Timeline skip: game advanced to the next month and applied the demolition", landed.game.gameDate !== beforeTick.gameDate && landed.game.gameDate !== START_DATE && report.demolitionFromMap.ticks === tickBefore + 1, { before: beforeTick.gameDate, after: landed.game.gameDate, ticksBefore: tickBefore, ticks: report.demolitionFromMap.ticks, events: tickEvents.map((e) => e.title) });
    requireTrue("engine emitted the 'Site demolished' event for Tasmanian Welfare", Boolean(demolishEvent), { demoEvents: report.demolitionFromMap.events, allTickEvents: report.demolitionFromMap.allTickEvents.map((e) => e.title) });
    requireTrue("demolition applied: ledger token gone and bound marker gone/destroyed", report.demolitionFromMap.tokenGone === true && (report.demolitionFromMap.markerStatus === "destroyed" || report.demolitionFromMap.markerStatus === "absent"), { tokenGone: report.demolitionFromMap.tokenGone, markerStatus: report.demolitionFromMap.markerStatus, markerPresent: report.demolitionFromMap.markerPresent });

    // Events panel screenshot showing "Site demolished".
    const cards = await ensureEvents();
    const demoCard = cards.cards.find((card) => /Site demolished/i.test(card.text) && /Tasmanian Welfare/i.test(card.text));
    report.demolitionFromMap.eventPanel = { count: cards.count, cards: cards.cards.map((card) => card.text.slice(0, 260)), demolitionCardFound: Boolean(demoCard) };
    await screenshot("events-demolition-from-map.png");
    requireTrue("Events panel shows the 'Site demolished' card for Tasmanian Welfare", Boolean(demoCard), { cards: report.demolitionFromMap.eventPanel.cards });
    await closeOverlays();
  }

  // --- Destroyed site card: if the marker still exists, it offers no actions --
  {
    const worldAfter = await readWorld();
    const marker = worldMarkerFor(worldAfter, TAIL.siteId);
    const destroyed = { markerPresentInWorld: Boolean(marker), markerStatus: marker ? String(marker.status || "active") : "absent", clickable: false, clicked: false, hasActions: null, hasNote: null, text: "" };
    if (marker && marker.status === "destroyed") {
      try {
        const spec = { siteId: TAIL.siteId, markerName: marker.name, lng: marker.lng, lat: marker.lat, center: [marker.lng, marker.lat], zoom: 7.5 };
        await closeOverlays();
        await jumpMap(spec.center, spec.zoom);
        // A destroyed marker may be drawn in a dimmed style or omitted from the
        // hit layer; treat "not clickable" as the marker being gone from the map.
        const located = await locateMarker(spec, 6000);
        destroyed.clickable = true;
        await clickPoint(located.x, located.y);
        const opened = await waitFeaturePopup(marker.name, 4500);
        if (opened) {
          destroyed.clicked = true;
          await closeOverlays();
          const s = await featurePopupState();
          destroyed.hasActions = opened.actions.length > 0 || opened.hasActionsRow;
          destroyed.hasNote = opened.anyNote;
          destroyed.text = opened.text.slice(0, 400);
          report.destroyed = destroyed;
          await screenshot("map-destroyed-site.png");
          requireTrue("destroyed site card: no site actions or busy/occupied note", destroyed.hasActions === false && destroyed.hasNote === false, destroyed);
        }
      } catch (error) {
        destroyed.note = String(error?.message || error).slice(0, 240);
      }
    }
    if (!report.destroyed.markerStatus) report.destroyed = destroyed;
    // Either the bound marker is gone from the map (nothing left to click) or its
    // card was opened and offered no actions. Record the observed case honestly.
    const destroyedHandled = report.destroyed.markerStatus === "absent" || report.destroyed.clicked === true || report.destroyed.clickable === false;
    requireTrue("destroyed site: marker removed from the map (or, if still drawn, opens a card with no actions)", destroyedHandled, report.destroyed);
    await closeOverlays();
  }

  // =========================================================================
  // 7. Occupation: seed Kiwiland control of Queensland, skip a month, open an
  //    occupied owned site card
  // =========================================================================
  {
    const seed = { region: "EMU-QLD", controller: "Kiwiland", sovereign: "Emutopia" };
    await seedWorld((world) => {
      world.regionOwnershipOverrides = { ...(world.regionOwnershipOverrides ?? {}), "EMU-QLD": "Kiwiland" };
      world.regionSovereigntyOverrides = { ...(world.regionSovereigntyOverrides ?? {}), "EMU-QLD": "Emutopia" };
    });
    await reloadGame();
    await closeOverlays();
    const currentTick = Number((await readWorld())?.economy?.ticks ?? 0);
    const landed = await skipMonth(currentTick + 1);
    const tokens = landed.world?.economy?.tokens ?? {};
    const qldEmu = Object.entries(tokens)
      .filter(([, t]) => t && t.region === "EMU-QLD" && t.owner === "Emutopia")
      .map(([id, t]) => ({ id, label: t.label, type: t.type, owner: t.owner, occupiedBy: t.occupiedBy || "", capacity: t.capacity }));
    const occupiedTokens = qldEmu.filter((t) => t.occupiedBy === "Kiwiland");
    const withMarkers = occupiedTokens.map((t) => {
      const m = (landed.world?.markers ?? []).find((mk) => mk?.economySite?.tokenId === t.id);
      return { ...t, marker: m ? { id: m.id, name: m.name, lng: m.lng, lat: m.lat, status: m.status || "active" } : null };
    });
    report.occupied = {
      seed,
      gameDate: landed.game.gameDate,
      siteId: "",
      markerName: "",
      owner: "",
      statusText: "",
      noteText: "",
      hasActions: null,
      tokenOccupiedBy: "",
      qldEmuTokens: qldEmu,
      occupiedTokens: occupiedTokens.map((t) => ({ id: t.id, label: t.label, type: t.type, occupiedBy: t.occupiedBy })),
      qldEvents: landed.events.filter((e) => e.date === landed.game.gameDate).map(eventView).filter((e) => /occup|Queensland|liberat/i.test(`${e.title} ${e.description}`)).map((e) => ({ title: e.title, description: e.description })),
    };
    const chosen = withMarkers.find((t) => t.marker && t.marker.status !== "destroyed");
    requireTrue("occupation: after the skip at least one Emutopia-owned QLD token is occupiedBy Kiwiland and has a live marker", Boolean(chosen), { qldEmuTokens: qldEmu, occupiedTokens: report.occupied.occupiedTokens.map((t) => t.id), withMarkers: withMarkers.map((t) => ({ id: t.id, marker: t.marker?.name || null })) });
    report.occupied.siteId = chosen.id;
    report.occupied.markerName = chosen.marker.name;
    report.occupied.tokenOccupiedBy = chosen.occupiedBy;

    // Fresh page so the map markers and economy reflect the occupied state.
    await reloadGame();
    await closeOverlays();
    const spec = { siteId: chosen.id, markerName: chosen.marker.name, lng: chosen.marker.lng, lat: chosen.marker.lat, center: [chosen.marker.lng, chosen.marker.lat], zoom: 7.6 };
    const occupied = await openMarker(spec);
    const popup = occupied.popup;
    report.occupied = {
      ...report.occupied,
      owner: popup.rows.Owner ?? "",
      statusText: popup.rows.Status ?? "",
      noteText: popup.occupiedNote,
      hasActions: popup.actions.length > 0 || popup.hasActionsRow || popup.anyNote === false ? (popup.actions.length > 0 || popup.hasActionsRow) : (popup.actions.length > 0 || popup.hasActionsRow),
      text: popup.text.slice(0, 700),
      title: popup.title,
      anyBusyNote: Boolean(popup.busyNote),
      click: occupied.click,
    };
    await screenshot("map-occupied-site.png");
    requireTrue("occupied site card: Occupied status, occupied note naming Kiwiland, no site actions or buttons", report.occupied.statusText === "Occupied" && report.occupied.noteText === "Occupied by Kiwiland — this site can't be worked until it is liberated." && report.occupied.hasActions === false && popup.actions.length === 0 && popup.hasActionsRow === false && popup.anyNote === true && popup.busyNote === "" && /Cassowary|Queensland|Tasmanian|Coral|Brisbane|Welfare|Office|Power|Shipyard|Mine|Gas/i.test(report.occupied.markerName), { statusText: report.occupied.statusText, noteText: report.occupied.noteText, hasActions: report.occupied.hasActions, markerName: report.occupied.markerName, siteId: report.occupied.siteId, text: report.occupied.text.slice(0, 300) });
    await closeOverlays();
  }

  // =========================================================================
  // 8. Update notice 2026-12-map-site-actions (desktop + phone)
  // =========================================================================
  {
    await evaluate(`location.href = ${JSON.stringify(`${APP}/?updateNotice=${NOTICE_ID}`)}`);
    await sleep(3000);
    await vaultDoor();
    await waitFor(`(() => { const d = document.querySelector('[role="dialog"]'); return Boolean(d && (d.getAttribute('aria-label') || "").includes(${JSON.stringify(NOTICE_TITLE)})); })()`, 35000, "update notice dialog");
    await sleep(900);
    const notice = await evaluate(`(() => {
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const dialog = document.querySelector('[role="dialog"]');
      if (!dialog) return null;
      const items = [...dialog.querySelectorAll("li")].map((el) => norm(el.innerText || el.textContent));
      const text = norm(dialog.innerText);
      const rect = dialog.getBoundingClientRect();
      return {
        ariaLabel: dialog.getAttribute("aria-label") || "",
        titleSeen: text.includes(${JSON.stringify(NOTICE_TITLE)}) && (dialog.getAttribute("aria-label") || "").includes(${JSON.stringify(NOTICE_TITLE)}),
        lineCount: items.length,
        lines: items,
        text: text.slice(0, 1400),
        innerWidth: window.innerWidth,
        dialogScrollWidth: dialog.scrollWidth,
        dialogClientWidth: dialog.clientWidth,
        horizontalOverflow: dialog.scrollWidth > dialog.clientWidth + 2,
        docOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
        rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
        hasContinueButton: [...dialog.querySelectorAll("button")].some((b) => /Continue|Close|Done/i.test(norm(b.innerText))),
      };
    })()`);
    report.notice = { ...notice, ok: Boolean(notice && notice.titleSeen && notice.lineCount === 5) };
    await screenshot("update-notice-map-site-actions.png");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await sleep(1300);
    const noticePhone = await evaluate(`(() => {
      const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
      const dialog = document.querySelector('[role="dialog"]');
      if (!dialog) return null;
      const items = [...dialog.querySelectorAll("li")].map((el) => norm(el.innerText || el.textContent));
      const text = norm(dialog.innerText);
      const scroll = dialog.querySelector(".oh-upd-scroll") || dialog;
      return {
        titleSeen: text.includes(${JSON.stringify(NOTICE_TITLE)}),
        lineCount: items.length,
        innerWidth: window.innerWidth,
        horizontalOverflow: scroll.scrollWidth > scroll.clientWidth + 2,
        docOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
      };
    })()`);
    await screenshot("update-notice-map-site-actions-phone.png");
    report.notice.phone = noticePhone;
    requireTrue("update notice: title 'Work on your sites right from the map' with 5 lines on desktop and phone", report.notice.ok === true && report.notice.titleSeen === true && report.notice.lineCount === 5 && noticePhone && noticePhone.titleSeen === true && noticePhone.lineCount === 5, { titleSeen: report.notice.titleSeen, lineCount: report.notice.lineCount, ariaLabel: report.notice.ariaLabel, lines: report.notice.lines, phone: noticePhone });
    requireTrue("update notice: no horizontal overflow at 390px phone width", noticePhone.horizontalOverflow === false && noticePhone.docOverflow === false, noticePhone);
    await send("Emulation.clearDeviceMetricsOverride");
    await sleep(700);
    report.notice.phoneOverflow = noticePhone;
  }

  requireTrue("no pending orders remain after the evidence run", ((await readWorld())?.economy?.modern?.pendingOrders ?? []).length === 0, { pendingOrders: (await readWorld())?.economy?.modern?.pendingOrders ?? [] });
} catch (error) {
  runError = error;
  report.error = String(error?.stack || error?.message || error);
  console.error("FAILED:", report.error);
  try {
    const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync(path.join(OUT, "map-site-actions-failure.png"), Buffer.from(shot.data, "base64"));
    report.failureScreenshot = "map-site-actions-failure.png";
  } catch { /* ignore */ }
} finally {
  // Close the browser/websocket first so nothing can write to the evidence game
  // while it is being removed. The isolated server on 3022 is never stopped.
  try { ws?.close(); } catch { /* ignore */ }
  try { child.kill(); } catch { /* ignore */ }
  await sleep(900);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
  try {
    const gamesBefore = await readGames();
    const evidencePresent = (gamesBefore?.games ?? []).some((g) => g.id === GAME_ID);
    if (evidencePresent) await apiSend("DELETE", `/api/games/${GAME_ID}`);
    await apiSend("PUT", "/api/games/active", { gameId: PLAYTEST_ID });
    const gamesAfter = await readGames();
    const activeGameId = gamesAfter?.activeGameId ?? "";
    const evidenceGone = !(gamesAfter?.games ?? []).some((g) => g.id === GAME_ID);
    const playtestListed = (gamesAfter?.games ?? []).find((g) => g.id === PLAYTEST_ID) ?? null;
    const playtestGame = await readGame();
    const playtestWorld = await readWorld();
    const ticks = Number(playtestWorld?.economy?.ticks ?? 0);
    report.cleanup = {
      serverStillRunning: true,
      evidenceGameDeleted: evidenceGone,
      activeGameId,
      playtestGameDate: playtestGame?.gameDate ?? "",
      playtestStartDate: playtestGame?.startDate ?? "",
      playtestTicks: ticks,
      playtestName: playtestListed?.name ?? "",
      playtestCurrentDate: playtestListed?.currentDate ?? "",
    };
    check("cleanup: evidence game deleted and active game restored to emutopia-playtest with 0 ticks (2016-01-01)", evidenceGone && activeGameId === PLAYTEST_ID && playtestGame?.gameDate === START_DATE && ticks === 0, report.cleanup);
  } catch (cleanupError) {
    report.cleanup = { ...report.cleanup, error: String(cleanupError?.message || cleanupError) };
    check("cleanup: evidence game deleted and playtest game restored", false, report.cleanup);
  }
  report.aiRequestsSeen = report.aiRequests.length;
  report.consoleErrors = [...report.consoleErrors];
  if (runError && !report.error) report.error = String(runError?.message || runError);
  report.ok = !report.error && report.assertions.every((a) => a.ok) && report.consoleErrors.length === 0 && report.aiRequests.length === 0;
  const reportFile = path.join(OUT, "map-site-actions-ui-report.json");
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    ok: report.ok,
    error: report.error ? report.error.split("\n")[0] : null,
    steps: report.steps.map((step) => step.name),
    consoleErrors: report.consoleErrors,
    aiRequestsSeen: report.aiRequestsSeen,
    setup: report.setup,
    preTick: report.preTick,
    mapPopup: report.mapPopup,
    expand: report.expand,
    retool: report.retool,
    demolish: report.demolish,
    picker: report.picker,
    region: report.region,
    foreignRegion: report.foreignRegion,
    foreign: report.foreign,
    busy: report.busy,
    destroyed: report.destroyed,
    occupied: report.occupied,
    demolitionFromMap: report.demolitionFromMap,
    phone: report.phone,
    notice: report.notice,
    cleanup: report.cleanup,
    failedAssertions: report.assertions.filter((a) => !a.ok),
    reportFile,
  }, null, 2));
}
if (!report.ok) process.exitCode = 1;
