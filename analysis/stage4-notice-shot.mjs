// Real-browser evidence for the Stage 4 update notice and its command-table
// theme (`2026-12-ai-command` / `commandTable`).
//
// Two modes:
//   node analysis/stage4-notice-shot.mjs           full app: an ISOLATED server on
//                                                  http://127.0.0.1:3037 with its own data
//                                                  dir (workspace analysis/stage4-notice-data,
//                                                  removed at the end); needs a built dist/
//                                                  (npm run build). Never touches the live
//                                                  playtest server on 3022 or
//                                                  analysis/emutopia-data.
//   node analysis/stage4-notice-shot.mjs --vite    standalone preview: Vite dev serves
//                                                  analysis/stage4-notice-preview/, which
//                                                  renders the real UpdateNotice + CommandTable
//                                                  for this update only (no game data, no
//                                                  server). Use while the full client cannot
//                                                  build yet. Needs `--port` or the default
//                                                  5202 (or pass --url=http://127.0.0.1:<port>).
//
// Covers desktop 1440x1000 and phone 375x812 + 390x844 for all three banners,
// paging, the last banner's "Take command" close, Reduce motion (nothing
// animates; the capture arc, the Execute tick and the typed tape are drawn at
// their end states), the themed chrome (paper-chit button, brass round arrows,
// signal-red markers, nothing of the game's default blue) and the rendered
// palette (0 gradients, 0 SVG gradients, 0 purple, 0 console errors).
// Writes PNGs + report.json into analysis/stage4-ui/.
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
const EXTERNAL_URL = process.argv.find((arg) => arg.startsWith("--url="))?.slice(6) || "";
const VITE_MODE = process.argv.includes("--vite") || Boolean(EXTERNAL_URL);
const PORT = VITE_MODE ? Number(process.argv.find((arg) => arg.startsWith("--port="))?.slice(7) || 5202) : 3037;
const APP = EXTERNAL_URL || `http://127.0.0.1:${PORT}`;
const DATA = path.join(WORKSPACE, "analysis", "stage4-notice-data");
const OUT = path.join(SCRIPT_DIR, "stage4-ui");
const NOTICE_ID = "2026-12-ai-command";
const PREVIEW_URL = `${APP}/analysis/stage4-notice-preview/index.html?id=${NOTICE_ID}`;
const TITLES = ["The Nations Move Themselves", "Your Command Post", "Orders First, the Story After"];
const LAST_BUTTON = "Take command";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
fs.mkdirSync(OUT, { recursive: true });

const report = { ok: false, error: null, noticeId: NOTICE_ID, theme: "commandTable", steps: [], consoleErrors: [], desktop: [], phone: [], phone390: [], reducedMotion: null, palette: {}, chrome: {} };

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
let chrome = null;
let profile = null;
let ws = null;

const startServer = async () => {
  if (EXTERNAL_URL) {
    // A Vite dev server already running elsewhere (started as a managed background job): just wait for it.
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try { const res = await fetch(PREVIEW_URL, { signal: AbortSignal.timeout(1500) }); if (res.ok) return null; } catch { /* not ready */ }
      await sleep(250);
    }
    throw new Error(`external preview server not reachable at ${APP}`);
  }
  const log = [];
  const child = VITE_MODE
    ? spawn(process.execPath, [path.join(REPO, "node_modules", "vite", "bin", "vite.js"), "--config", path.join(REPO, "analysis", "stage4-notice-preview", "vite.config.mjs"), "--port", String(PORT), "--strictPort", "--host", "127.0.0.1"], {
      cwd: REPO, env: { ...process.env }, stdio: ["ignore", "pipe", "pipe"],
    })
    : spawn(process.execPath, ["server/server.js"], {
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
      const res = await fetch(VITE_MODE ? PREVIEW_URL : `${APP}/api/scenarios`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return child;
    } catch { /* not ready */ }
    await sleep(250);
  }
  try { child.kill(); } catch { /* ignore */ }
  throw new Error(`${VITE_MODE ? "Vite preview" : "isolated server"} did not start on :${PORT}\n${log.join("").slice(-1500)}`);
};

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once("error", reject);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

const connectChrome = async () => {
  const devtoolsPort = await freePort();
  profile = fs.mkdtempSync(path.join(os.tmpdir(), "oh-stage4-notice-"));
  chrome = spawn(CHROME, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${devtoolsPort}`, `--user-data-dir=${profile}`, "--window-size=1440,1000", "about:blank",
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
    if (message.method === "Runtime.exceptionThrown") {
      report.consoleErrors.push((message.params?.exceptionDetails?.exception?.description || message.params?.exceptionDetails?.text || "").slice(0, 400));
    }
    if (message.method === "Runtime.consoleAPICalled") {
      const type = message.params?.type || "";
      const text = (message.params?.args || []).map((arg) => arg.value ?? arg.description ?? "").join(" ").slice(0, 500);
      if (type === "error") report.consoleErrors.push(text);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send("Runtime.enable");
  await send("Page.enable");
  return send;
};

const noticeStateExpression = `(() => {
  const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
  const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
  if (!d) return null;
  const plate = d.querySelector(".oh-upd-scroll > *");
  const svg = d.querySelector("svg.oh-upd-svg");
  const rect = plate ? plate.getBoundingClientRect() : null;
  const svgRect = svg ? svg.getBoundingClientRect() : null;
  const buttons = [...d.querySelectorAll("button")].map((b) => ({ text: norm(b.textContent), aria: b.getAttribute("aria-label") || "", disabled: b.disabled }));
  const headings = [...d.querySelectorAll("h1,h2,h3,h4,[data-section-heading]")].map((el) => norm(el.textContent));
  return {
    ariaLabel: d.getAttribute("aria-label") || "",
    text: norm(d.innerText || d.textContent || "").slice(0, 3600),
    lines: [...d.querySelectorAll("li")].map((el) => norm(el.innerText || el.textContent)),
    headings,
    buttons,
    plate: rect ? { width: Math.round(rect.width), height: Math.round(rect.height), left: Math.round(rect.left), right: Math.round(rect.right), top: Math.round(rect.top), bottom: Math.round(rect.bottom) } : null,
    scene: svgRect ? { width: Math.round(svgRect.width), height: Math.round(svgRect.height) } : null,
    innerWidth,
    innerHeight,
    horizontalOverflow: d.scrollWidth > d.clientWidth + 2,
    docOverflow: document.documentElement.scrollWidth > innerWidth + 1,
    pageScrollHeight: document.querySelector(".oh-upd-scroll")?.scrollHeight ?? 0,
    pageClientHeight: document.querySelector(".oh-upd-scroll")?.clientHeight ?? 0,
  };
})()`;

const chromeStateExpression = `(() => {
  const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
  const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
  if (!d) return null;
  const buttons = [...d.querySelectorAll("button")];
  const byAria = (aria) => buttons.find((b) => b.getAttribute("aria-label") === aria);
  const byText = (text) => buttons.find((b) => norm(b.textContent) === text);
  const pick = (el, keys) => { if (!el) return null; const s = getComputedStyle(el); const out = {}; for (const key of keys) out[key] = s[key]; return out; };
  const plate = d.querySelector(".oh-upd-scroll > *");
  const titleEl = plate ? [...plate.querySelectorAll("div")].find((el) => norm(el.textContent) === ${JSON.stringify("TITLE_PLACEHOLDER")}) : null;
  const all = [...d.querySelectorAll("*")];
  const defaultBlue = all.filter((el) => { const s = getComputedStyle(el); return s.backgroundColor === "rgb(43, 193, 243)" || s.color === "rgb(43, 193, 243)" || s.borderTopColor === "rgb(43, 193, 243)"; }).length;
  return {
    next: pick(byAria("Next"), ["backgroundColor", "color", "borderTopColor", "borderRadius"]),
    prev: pick(byAria("Previous"), ["backgroundColor", "color", "borderTopColor", "borderRadius"]),
    skip: pick(byText("Skip"), ["color", "fontFamily", "letterSpacing", "textTransform"]),
    primary: pick(byText(${JSON.stringify(LAST_BUTTON)}) || byText("Next"), ["backgroundColor", "color", "borderTopColor", "fontFamily", "letterSpacing", "textTransform"]),
    dots: buttons.filter((b) => ${JSON.stringify(TITLES)}.includes(b.getAttribute("aria-label") || "")).map((b) => ({ on: getComputedStyle(b).backgroundColor, radius: getComputedStyle(b).borderRadius })),
    titleFont: titleEl ? getComputedStyle(titleEl).fontFamily : "",
    defaultBlue,
  };
})()`;

const run = async () => {
  if (!VITE_MODE) prepareDataDir();
  server = await startServer();
  const send = await connectChrome();
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const waitFor = async (expression, timeoutMs = 45000, label = expression) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try { if (await evaluate(expression)) return true; } catch { /* page changing */ }
      await sleep(300);
    }
    throw new Error(`timed out waiting for ${label}`);
  };
  const screenshot = async (name) => {
    await sleep(700);
    const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(shot.data, "base64"));
    report.steps.push({ name, file: path.join("analysis", "stage4-ui", name) });
  };
  const openNotice = async (waitTitle) => {
    const url = VITE_MODE ? PREVIEW_URL : `${APP}/?updateNotice=${NOTICE_ID}`;
    const declineConsent = async () => {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const clicked = await evaluate(`(() => { const b = [...document.querySelectorAll("button")].find((el) => /^No, thanks$/i.test((el.textContent || "").trim())); if (b) { b.click(); return true; } return false; })()`);
        if (clicked) return true;
        await sleep(300);
      }
      return false;
    };
    const openDoor = async () => {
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
    await evaluate(`location.href = ${JSON.stringify(url)}`);
    await sleep(1800);
    // A fresh profile asks about visit counting first; decline it so the notice (behind the menu) is shown.
    if (!VITE_MODE) {
      await declineConsent();
      // A brand-new profile also owes the first-time setup (language + theme); mark it done and reload so the
      // notice preview (which sits behind the menu, not the setup) is shown.
      const setup = await evaluate(`(() => { if (!document.querySelector('[aria-label="First-time setup"]')) return false; try { localStorage.setItem("oh-first-setup", "1"); } catch { /* ignore */ } return true; })()`);
      if (setup) {
        await evaluate(`location.href = ${JSON.stringify(url)}`);
        await sleep(1800);
        await declineConsent();
      }
      await openDoor();
      await sleep(700);
    }
    await waitFor(`(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }); return Boolean(d && (d.getAttribute("aria-label") || "").includes(${JSON.stringify(waitTitle)}) && d.querySelector(".oh-upd-scroll > *") && d.querySelector("svg.oh-upd-svg")); })()`, 45000, `notice "${waitTitle}"`);
  };
  const clickNext = async () => evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    if (!d) return false;
    const b = [...d.querySelectorAll("button")].find((el) => ["Next", ${JSON.stringify(LAST_BUTTON)}].includes(norm(el.textContent)));
    if (!b) return false;
    b.click();
    return true;
  })()`);
  const readChrome = () => evaluate(chromeStateExpression.replace("TITLE_PLACEHOLDER", TITLES[0]));

  // ---- Desktop 1440x1000: all three banners ----
  try {
    await openNotice(TITLES[0]);
  } catch (error) {
    try {
      report.debug = await evaluate(`({
        href: location.href,
        title: document.title,
        text: (document.body.innerText || "").slice(0, 800),
        html: (document.body.innerHTML || "").slice(0, 700),
        preview: window.__NOTICE_PREVIEW__ ?? null,
        overlay: document.querySelector("vite-error-overlay")?.shadowRoot?.textContent?.slice(0, 900) ?? "",
        dialogs: [...document.querySelectorAll('[role="dialog"]')].map((el) => ({ aria: el.getAttribute("aria-label"), text: (el.innerText || "").slice(0, 300) })),
        rootChildren: document.getElementById("root")?.children.length ?? -1,
      })`);
    } catch (debugError) {
      report.debug = { debugError: String(debugError) };
    }
    await screenshot("debug-open-fail.png");
    throw error;
  }
  report.chrome.firstPage = await readChrome();
  for (let at = 0; at < TITLES.length; at += 1) {
    if (at > 0) {
      const ok = await clickNext();
      if (!ok) throw new Error(`could not page to banner ${at + 1}`);
      await sleep(1000);
      await waitFor(`(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }); return Boolean(d && (d.getAttribute("aria-label") || "").includes(${JSON.stringify(TITLES[at])}) && d.querySelector("svg.oh-upd-svg")); })()`, 15000, `banner ${at + 1}`);
    }
    const state = await evaluate(noticeStateExpression);
    state.banner = at + 1;
    state.expectedTitle = TITLES[at];
    state.titleOk = state.ariaLabel.includes(TITLES[at]);
    state.sections = state.lines.length;
    report.desktop.push(state);
    await screenshot(`notice-desktop-${at + 1}.png`);
  }
  report.chrome.lastPage = await readChrome();
  // The last page's button closes the notice.
  const closes = await clickNext();
  await sleep(900);
  const dialogGone = await evaluate(VITE_MODE ? `window.__NOTICE_CLOSED__ === true` : `!document.querySelector('[role="dialog"]')`);
  report.desktopClose = { clicked: closes, dialogGone };

  // ---- Phone 375x812: all three banners, no horizontal overflow ----
  await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  try {
    await openNotice(TITLES[0]);
  } catch (error) {
    try {
      report.debugPhone = await evaluate(`({
        href: location.href,
        preview: window.__NOTICE_PREVIEW__ ?? null,
        closed: window.__NOTICE_CLOSED__ === true,
        dialogs: [...document.querySelectorAll('[role="dialog"]')].map((el) => ({ aria: el.getAttribute("aria-label"), svg: Boolean(el.querySelector("svg.oh-upd-svg")), text: (el.innerText || "").slice(0, 160) })),
        body: (document.body.innerText || "").slice(0, 300),
        overlay: document.querySelector("vite-error-overlay")?.shadowRoot?.textContent?.slice(0, 600) ?? "",
      })`);
      await screenshot("debug-phone-fail.png");
    } catch (debugError) {
      report.debugPhone = { debugError: String(debugError) };
    }
    throw error;
  }
  for (let at = 0; at < TITLES.length; at += 1) {
    if (at > 0) {
      const ok = await clickNext();
      if (!ok) throw new Error(`phone: could not page to banner ${at + 1}`);
      await sleep(1000);
      await waitFor(`(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }); return Boolean(d && (d.getAttribute("aria-label") || "").includes(${JSON.stringify(TITLES[at])}) && d.querySelector("svg.oh-upd-svg")); })()`, 15000, `phone banner ${at + 1}`);
    }
    const state = await evaluate(noticeStateExpression);
    state.banner = at + 1;
    state.expectedTitle = TITLES[at];
    state.titleOk = state.ariaLabel.includes(TITLES[at]);
    report.phone.push(state);
    await screenshot(`notice-phone-${at + 1}.png`);
  }

  // ---- Phone 390x844: all three banners again at the wider phone width ----
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await openNotice(TITLES[0]);
  for (let at = 0; at < TITLES.length; at += 1) {
    if (at > 0) {
      const ok = await clickNext();
      if (!ok) throw new Error(`phone 390: could not page to banner ${at + 1}`);
      await sleep(1000);
      await waitFor(`(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }); return Boolean(d && (d.getAttribute("aria-label") || "").includes(${JSON.stringify(TITLES[at])}) && d.querySelector("svg.oh-upd-svg")); })()`, 15000, `phone 390 banner ${at + 1}`);
    }
    const state = await evaluate(noticeStateExpression);
    state.banner = at + 1;
    state.expectedTitle = TITLES[at];
    state.titleOk = state.ariaLabel.includes(TITLES[at]);
    report.phone390.push(state);
    await screenshot(`notice-phone-390-${at + 1}.png`);
  }

  // ---- Reduce motion (system setting emulated, phone width): nothing animates on any of the three scenes,
  // and the drawn art is at its end state: the capture arc is filled to its 239 - 76 dash, the Execute check is
  // shown, the three plan ticks are stamped and the tape's three typed bars are full. ----
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  await openNotice(TITLES[0]);
  await sleep(900);
  const stillScenes = [];
  for (let at = 0; at < TITLES.length; at += 1) {
    if (at > 0) {
      await clickNext();
      await sleep(800);
      await waitFor(`(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }); return Boolean(d && (d.getAttribute("aria-label") || "").includes(${JSON.stringify(TITLES[at])}) && d.querySelector("svg.oh-upd-svg")); })()`, 15000, `reduced-motion banner ${at + 1}`);
    }
    stillScenes.push(await evaluate(`(() => {
      const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
      const svg = d?.querySelector("svg.oh-upd-svg");
      const animated = svg ? [...svg.querySelectorAll("*")].filter((el) => { const s = getComputedStyle(el); return s.animationName && s.animationName !== "none"; }) : null;
      const arc = svg ? [...svg.querySelectorAll("circle")].find((el) => el.getAttribute("stroke") === "#76b9e0" && el.getAttribute("r") === "38") : null;
      const redCounter = svg ? svg.querySelector('rect[fill="#e2553d"][width="36"]') : null;
      const executeTick = svg ? svg.querySelector('path[stroke="#f3ead6"][d^="M549 160"]') : null;
      const mintTicks = svg ? svg.querySelectorAll('circle[fill="#7fd6c2"]').length : 0;
      const tapeBars = svg ? [...svg.querySelectorAll('rect[x="480"][height="6"]')] : [];
      return {
        title: d?.getAttribute("aria-label") || "",
        animatedCount: animated ? animated.length : -1,
        animationNames: animated ? [...new Set(animated.map((el) => getComputedStyle(el).animationName))] : [],
        svgShapes: svg ? svg.querySelectorAll("path,rect,circle,ellipse,line").length : 0,
        arcDash: arc ? getComputedStyle(arc).strokeDasharray : "",
        arcOffset: arc ? getComputedStyle(arc).strokeDashoffset : null,
        redCounterTransform: redCounter?.parentElement?.parentElement ? getComputedStyle(redCounter.parentElement.parentElement).transform : null,
        executeTickOpacity: executeTick ? getComputedStyle(executeTick).opacity : null,
        mintTicks,
        tapeBars: tapeBars.map((bar) => { const r = bar.getBoundingClientRect(); return { transform: getComputedStyle(bar).transform, width: Math.round(r.width), attrWidth: bar.width.baseVal.value, ratio: Number((r.width / bar.width.baseVal.value).toFixed(3)) }; }),
      };
    })()`));
    await screenshot(`notice-phone-reduced-motion-${at + 1}.png`);
  }
  report.reducedMotion = { matches: await evaluate(`window.matchMedia("(prefers-reduced-motion: reduce)").matches`), scenes: stillScenes };
  await send("Emulation.setEmulatedMedia", { features: [] });
  await send("Emulation.clearDeviceMetricsOverride");

  // ---- Palette audit on the rendered DOM: no gradients, no purple, no console errors ----
  report.palette = await evaluate(`(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    const all = d ? [...d.querySelectorAll("*")] : [];
    const badGradients = all.filter((el) => /gradient\\(/i.test(getComputedStyle(el).backgroundImage || "")).length;
    const svgGradients = d ? d.querySelectorAll("linearGradient,radialGradient").length : -1;
    const colours = [];
    for (const el of all) {
      const s = getComputedStyle(el);
      colours.push(s.backgroundColor, s.color, s.borderTopColor);
      if (el instanceof SVGElement) colours.push(s.fill, s.stroke, el.getAttribute("fill") || "", el.getAttribute("stroke") || "");
    }
    const toRgb = (value) => { const m = String(value || "").match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/); if (m) return [Number(m[1]), Number(m[2]), Number(m[3])]; const h = String(value || "").trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i); if (!h) return null; const x = h[1].length === 3 ? h[1].split("").map((c) => c + c).join("") : h[1]; return [parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16)]; };
    const purple = [];
    for (const c of colours) {
      const rgb = toRgb(c); if (!rgb) continue;
      const [r, g, b] = rgb.map((v) => v / 255);
      const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
      if (max === min) continue;
      const delta = max - min;
      const sat = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
      let hue = max === r ? ((g - b) / delta + (g < b ? 6 : 0)) : max === g ? ((b - r) / delta + 2) : ((r - g) / delta + 4);
      hue *= 60;
      if (hue >= 255 && hue <= 320 && sat > 0.22 && l > 0.12 && l < 0.86) purple.push(c);
    }
    return { badGradients, svgGradients, purpleCount: purple.length, purpleSample: [...new Set(purple)].slice(0, 5), elementsWithSvg: d ? d.querySelectorAll("svg").length : 0 };
  })()`);

  // ---- Summary assertions ----
  const bannerOk = (pages) => pages.length === 3 && pages.every((p, at) => p.titleOk && p.lines.length >= 6 && p.scene && p.scene.width > 0 && p.scene.height > 0 && !p.horizontalOverflow && !p.docOverflow);
  const desktopOk = bannerOk(report.desktop);
  const phoneOk = bannerOk(report.phone);
  const phone390Ok = bannerOk(report.phone390);
  const still = report.reducedMotion;
  const motionOk = Boolean(still && still.matches && still.scenes.length === 3
    && still.scenes.every((scene, at) => scene.title.includes(TITLES[at]) && scene.animatedCount === 0 && scene.svgShapes > 30)
    && still.scenes[0].arcDash === "239px" && still.scenes[0].arcOffset === "76px"
    && still.scenes[0].redCounterTransform === "matrix(1, 0, 0, 1, 16, 0)"
    && still.scenes[1].executeTickOpacity === "1" && still.scenes[1].mintTicks === 3
    && still.scenes[2].mintTicks === 2
    && still.scenes[2].tapeBars.length === 3
    && still.scenes[2].tapeBars.every((bar) => bar.width > 0 && Math.abs(bar.ratio - still.scenes[2].tapeBars[0].ratio) < 0.02 && (bar.transform === "none" || bar.transform === "matrix(1, 0, 0, 1, 0, 0)")));
  const chrome = report.chrome;
  const chromeOk = Boolean(chrome.firstPage && chrome.lastPage
    && chrome.firstPage.next?.color === "rgb(223, 178, 92)" && chrome.firstPage.next?.borderRadius === "999px"
    && chrome.firstPage.next?.backgroundColor === "rgb(15, 34, 48)"
    && chrome.firstPage.skip?.color === "rgb(201, 211, 214)"
    && chrome.firstPage.dots.some((dot) => dot.on === "rgb(226, 85, 61)" && dot.radius === "999px")
    && chrome.lastPage.primary?.backgroundColor === "rgb(243, 234, 214)" && chrome.lastPage.primary?.color === "rgb(122, 36, 23)"
    && chrome.lastPage.primary?.borderTopColor === "rgb(226, 85, 61)"
    && chrome.firstPage.titleFont.includes("Bahnschrift")
    && chrome.firstPage.defaultBlue === 0 && chrome.lastPage.defaultBlue === 0);
  const paletteOk = report.palette.badGradients === 0 && report.palette.svgGradients === 0 && report.palette.purpleCount === 0;
  const noErrors = report.consoleErrors.length === 0;
  report.ok = Boolean(desktopOk && phoneOk && phone390Ok && motionOk && chromeOk && paletteOk && noErrors && report.desktopClose?.dialogGone);
  report.summary = { desktopOk, phoneOk, phone390Ok, motionOk, chromeOk, paletteOk, noErrors, closedByLastButton: report.desktopClose?.dialogGone };
  return report;
};

try {
  const result = await run();
  fs.writeFileSync(path.join(OUT, "report.json"), `${JSON.stringify(result, null, 2)}\n`, "utf8");
  console.log(`[notice-ui] ${result.ok ? "PASS" : "FAIL"} — desktop=${result.summary.desktopOk} phone375=${result.summary.phoneOk} phone390=${result.summary.phone390Ok} reducedMotion=${result.summary.motionOk} chrome=${result.summary.chromeOk} palette=${result.summary.paletteOk} consoleErrors=${result.consoleErrors.length} screenshots=${result.steps.length}`);
  if (!result.ok) console.log(JSON.stringify({ summary: result.summary, chrome: result.chrome, still: result.reducedMotion?.scenes?.map((s) => ({ title: s.title, animatedCount: s.animatedCount, svgShapes: s.svgShapes, arcDash: s.arcDash, arcOffset: s.arcOffset, redCounterTransform: s.redCounterTransform, executeTickOpacity: s.executeTickOpacity, mintTicks: s.mintTicks, tapeBars: s.tapeBars })), palette: result.palette, errors: result.consoleErrors }));
  process.exitCode = result.ok ? 0 : 1;
} catch (error) {
  report.error = String(error?.stack || error);
  fs.writeFileSync(path.join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.error(`[notice-ui] FAIL — ${report.error}`);
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome?.kill(); } catch { /* ignore */ }
  try { server?.kill(); } catch { /* ignore */ }
  await sleep(700);
  try { if (profile) fs.rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
  try { if (!VITE_MODE) fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* ignore */ }
}
