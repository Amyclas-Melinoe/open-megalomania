// Real-browser evidence for the Stage 1+2 update notice and its field-map theme
// (`2026-12-operations-and-supply` / `fieldLines`).
//
// Two modes:
//   node analysis/stage12-notice-shot.mjs           full app: an ISOLATED server on
//                                                   http://127.0.0.1:3029 with its own
//                                                   data dir (workspace
//                                                   analysis/stage12-notice-data, removed at
//                                                   the end); needs a built dist/
//                                                   (npm run build). Never touches the live
//                                                   playtest server on 3022 or
//                                                   analysis/emutopia-data.
//   node analysis/stage12-notice-shot.mjs --vite    standalone preview: Vite dev serves
//                                                   analysis/stage12-notice-preview/, which
//                                                   renders the real UpdateNotice +
//                                                   FieldLines for this update only (no game
//                                                   data, no server). Use while the full client
//                                                   cannot build yet.
//
// Writes PNGs + report.json into analysis/stage12-ui/.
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
const VITE_MODE = process.argv.includes("--vite");
const PORT = VITE_MODE ? 5199 : 3029;
const APP = `http://127.0.0.1:${PORT}`;
const DATA = path.join(WORKSPACE, "analysis", "stage12-notice-data");
const OUT = path.join(SCRIPT_DIR, "stage12-ui");
const NOTICE_ID = "2026-12-operations-and-supply";
const PREVIEW_URL = `${APP}/analysis/stage12-notice-preview/index.html?id=${NOTICE_ID}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
fs.mkdirSync(OUT, { recursive: true });

const report = { ok: false, error: null, noticeId: NOTICE_ID, steps: [], consoleErrors: [], desktop: [], phone: [], reducedMotion: null, palette: {} };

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
  const log = [];
  const child = VITE_MODE
    ? spawn(process.execPath, [path.join(REPO, "node_modules", "vite", "bin", "vite.js"), "--port", String(PORT), "--strictPort", "--host", "127.0.0.1"], {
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
  profile = fs.mkdtempSync(path.join(os.tmpdir(), "oh-stage12-notice-"));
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
  const overlay = document.createElement("div");
  return {
    ariaLabel: d.getAttribute("aria-label") || "",
    text: norm(d.innerText || d.textContent || "").slice(0, 3000),
    lines: [...d.querySelectorAll("li")].map((el) => norm(el.innerText || el.textContent)),
    buttons,
    plate: rect ? { width: Math.round(rect.width), height: Math.round(rect.height), left: Math.round(rect.left), right: Math.round(rect.right), top: Math.round(rect.top), bottom: Math.round(rect.bottom) } : null,
    scene: svgRect ? { width: Math.round(svgRect.width), height: Math.round(svgRect.height) } : null,
    titleFont: plate ? getComputedStyle(plate.querySelector("div[style*='Georgia'], div[style*='serif']") || plate).fontFamily : "",
    innerWidth,
    innerHeight,
    horizontalOverflow: d.scrollWidth > d.clientWidth + 2,
    docOverflow: document.documentElement.scrollWidth > innerWidth + 1,
    pageScrollHeight: document.querySelector(".oh-upd-scroll")?.scrollHeight ?? 0,
    pageClientHeight: document.querySelector(".oh-upd-scroll")?.clientHeight ?? 0,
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
    report.steps.push({ name, file: path.join("analysis", "stage12-ui", name) });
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
    const b = [...d.querySelectorAll("button")].find((el) => ["Next", "Take command"].includes(norm(el.textContent)));
    if (!b) return false;
    b.click();
    return true;
  })()`);

  // ---- Desktop 1440x1000: all three banners ----
  const TITLES = ["The Front Line Comes Alive", "A War You Choose to Start", "Supply Wins Wars"];
  try {
    await openNotice(TITLES[0]);
  } catch (error) {
    report.debug = await evaluate(`({
      href: location.href,
      title: document.title,
      text: (document.body.innerText || "").slice(0, 1200),
      dialogs: [...document.querySelectorAll('[role="dialog"]')].map((el) => ({ aria: el.getAttribute("aria-label"), text: (el.innerText || "").slice(0, 300) })),
      rootChildren: document.getElementById("root")?.children.length ?? -1,
      loading: [...document.querySelectorAll("[class*=loading],[id*=loading]")].map((el) => el.id || el.className).slice(0, 10),
    })`);
    await screenshot("debug-open-fail.png");
    throw error;
  }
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
  // The last page's button closes the notice.
  const closes = await clickNext();
  await sleep(900);
  const dialogGone = await evaluate(VITE_MODE ? `window.__NOTICE_CLOSED__ === true` : `!document.querySelector('[role="dialog"]')`);
  report.desktopClose = { clicked: closes, dialogGone };

  // ---- Phone 375x812: all three banners, no horizontal overflow ----
  await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  await openNotice(TITLES[0]);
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

  // ---- Reduced motion (phone + desktop media emulation): nothing animates, art still drawn ----
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  await openNotice(TITLES[0]);
  await sleep(900);
  const still = await evaluate(`(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    const svg = d?.querySelector("svg.oh-upd-svg");
    const animated = svg ? [...svg.querySelectorAll("*")].filter((el) => { const s = getComputedStyle(el); return s.animationName && s.animationName !== "none"; }) : null;
    const paths = svg ? svg.querySelectorAll("path,rect,circle,ellipse,line").length : 0;
    const crates = svg ? [...svg.querySelectorAll("rect")].filter((el) => el.getAttribute("fill") === "#e6b34d" && el.getAttribute("width") === "14").map((el) => { const r = el.getBoundingClientRect(); return Math.round(r.left); }) : [];
    return {
      reducedMotionMatches: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      dialogStill: Boolean(d),
      animatedCount: animated ? animated.length : -1,
      animationNames: animated ? [...new Set(animated.map((el) => getComputedStyle(el).animationName))] : [],
      svgShapes: paths,
      cratesLeft: crates,
      firstHoldText: (svg?.getAttribute("style") || "") + "|" + (d?.querySelector(".oh-upd-scroll")?.innerText || "").slice(0, 80),
    };
  })()`);
  report.reducedMotion = still;
  await screenshot("notice-phone-reduced-motion.png");
  // Page on to the supply scene with Reduce motion still on: the crates sit still on the road, nothing animates.
  for (let at = 1; at < TITLES.length; at += 1) {
    await clickNext();
    await sleep(800);
    await waitFor(`(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }); return Boolean(d && (d.getAttribute("aria-label") || "").includes(${JSON.stringify(TITLES[at])}) && d.querySelector("svg.oh-upd-svg")); })()`, 15000, `reduced-motion banner ${at + 1}`);
  }
  report.reducedMotionSupply = await evaluate(`(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    const svg = d?.querySelector("svg.oh-upd-svg");
    const animated = svg ? [...svg.querySelectorAll("*")].filter((el) => { const s = getComputedStyle(el); return s.animationName && s.animationName !== "none"; }) : null;
    const crates = svg ? [...svg.querySelectorAll("rect")].filter((el) => el.getAttribute("fill") === "#e6b34d" && el.getAttribute("width") === "14").map((el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width) }; }) : [];
    return { animatedCount: animated ? animated.length : -1, crates, svgShapes: svg ? svg.querySelectorAll("path,rect,circle,ellipse,line").length : 0 };
  })()`);
  await screenshot("notice-phone-reduced-motion-supply.png");
  await send("Emulation.setEmulatedMedia", { features: [] });
  await send("Emulation.clearDeviceMetricsOverride");

  // ---- Palette / structure audit from the rendered DOM ----
  report.palette = await evaluate(`(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    const all = d ? [...d.querySelectorAll("*")] : [];
    const badGradients = all.filter((el) => /gradient\\(/i.test(getComputedStyle(el).backgroundImage || "")).length;
    const svgGradients = d ? d.querySelectorAll("linearGradient,radialGradient").length : -1;
    return { badGradients, svgGradients, elementsWithSvg: d ? d.querySelectorAll("svg").length : 0 };
  })()`);

  // ---- Summary assertions ----
  const desktopOk = report.desktop.length === 3 && report.desktop.every((p) => p.titleOk && p.lines.length >= 6 && p.scene && p.scene.width > 0 && p.scene.height > 0 && !p.horizontalOverflow && !p.docOverflow);
  const phoneOk = report.phone.length === 3 && report.phone.every((p) => p.titleOk && p.lines.length >= 6 && p.scene && p.scene.width > 0 && p.scene.height > 0 && !p.horizontalOverflow && !p.docOverflow);
  const motionOk = report.reducedMotion && report.reducedMotion.reducedMotionMatches && report.reducedMotion.animatedCount === 0 && report.reducedMotion.svgShapes > 30
    && report.reducedMotionSupply && report.reducedMotionSupply.animatedCount === 0 && report.reducedMotionSupply.crates.length === 3;
  const paletteOk = report.palette.badGradients === 0 && report.palette.svgGradients === 0;
  const noErrors = report.consoleErrors.length === 0;
  report.ok = Boolean(desktopOk && phoneOk && motionOk && paletteOk && noErrors && report.desktopClose?.dialogGone);
  report.summary = { desktopOk, phoneOk, motionOk, paletteOk, noErrors, closedByLastButton: report.desktopClose?.dialogGone };
  return report;
};

try {
  const result = await run();
  fs.writeFileSync(path.join(OUT, "report.json"), `${JSON.stringify(result, null, 2)}\n`, "utf8");
  console.log(`[notice-ui] ${result.ok ? "PASS" : "FAIL"} — desktop=${result.summary.desktopOk} phone=${result.summary.phoneOk} reducedMotion=${result.summary.motionOk} palette=${result.summary.paletteOk} consoleErrors=${result.consoleErrors.length} screenshots=${result.steps.length}`);
  if (!result.ok) console.log(JSON.stringify(result.summary));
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
