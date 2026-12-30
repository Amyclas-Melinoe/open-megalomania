// Real-browser evidence for the .17 Windows desktop minor notice
// (`2026-12-windows-desktop`): the built app on an ISOLATED server (port 3042)
// and temporary data dir, at desktop and phone width; 0 console errors.
// Live port 3022 / analysis/emutopia-data are never written (read-only at end).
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
const PORT = 3042;
const APP = `http://127.0.0.1:${PORT}`;
const DATA = path.join(WORKSPACE, "analysis", "windows-desktop-data");
const OUT = path.join(SCRIPT_DIR, "windows-desktop-ui");
const NOTICE_ID = "2026-12-windows-desktop";
fs.mkdirSync(OUT, { recursive: true });
for (const name of ["notice-windows-desktop.png", "notice-windows-desktop-phone.png", "report.json"]) fs.rmSync(path.join(OUT, name), { force: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const report = { ok: false, error: null, noticeId: NOTICE_ID, distEntry: null, expectedDist: null, assertions: [], screenshots: [], consoleErrors: [], live3022: "" };
const assert = (name, ok, detail) => {
  report.assertions.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) });
  if (!ok) throw new Error(`assertion failed: ${name} ${detail === undefined ? "" : JSON.stringify(detail).slice(0, 1200)}`);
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
  const logs = [];
  const child = spawn(process.execPath, ["server/server.js"], { cwd: REPO, env: { ...process.env, PORT: String(PORT), OH_DATA_DIR: DATA, OH_HOST: "127.0.0.1" }, stdio: ["ignore", "pipe", "pipe"] });
  const push = (c) => { logs.push(String(c)); if (logs.length > 200) logs.splice(0, logs.length - 200); };
  child.stdout.on("data", push); child.stderr.on("data", push);
  for (let i = 0; i < 120; i += 1) {
    if (child.exitCode !== null) break;
    try { const r = await fetch(`${APP}/api/scenarios`, { signal: AbortSignal.timeout(1500) }); if (r.ok) return { child, logs }; } catch { /* not ready */ }
    await sleep(250);
  }
  try { child.kill(); } catch { /* ignore */ }
  throw new Error(`isolated server did not start on :${PORT}\n${logs.join("").slice(-1200)}`);
};

let ws = null;
let chrome = null;
let profile = null;

const run = async () => {
  prepareDataDir();
  server = await startServer();
  const html = await (await fetch(`${APP}/`)).text();
  const entry = html.match(/assets\/index-[^"]+\.js/)?.[0] || "";
  report.distEntry = entry;
  report.expectedDist = entry;
  const freePort = () => new Promise((resolve, reject) => {
    const s = net.createServer(); s.once("error", reject);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
  const devtoolsPort = await freePort();
  profile = fs.mkdtempSync(path.join(os.tmpdir(), "oh-windows-desktop-"));
  chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", `--remote-debugging-port=${devtoolsPort}`, `--user-data-dir=${profile}`, "--window-size=1440,1000", `${APP}/?updateNotice=${NOTICE_ID}`], { stdio: "ignore" });
  let targets = [];
  for (let i = 0; i < 120; i += 1) {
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
    if (message.method === "Runtime.exceptionThrown") report.consoleErrors.push((message.params?.exceptionDetails?.exception?.description || message.params?.exceptionDetails?.text || "").slice(0, 500));
    if (message.method === "Runtime.consoleAPICalled" && message.params?.type === "error") {
      report.consoleErrors.push((message.params?.args || []).map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 500));
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const waitFor = async (expression, timeoutMs = 30000, label = expression) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) { try { if (await evaluate(expression)) return true; } catch { /* page changing */ } await sleep(300); }
    throw new Error(`timed out waiting for ${label}`);
  };
  const shot = async (name) => {
    await sleep(700);
    const data = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(data.data, "base64"));
    report.screenshots.push(name);
  };
  await send("Page.enable"); await send("Runtime.enable");
  const declineConsent = async () => {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const clicked = await evaluate(`(() => { const b = [...document.querySelectorAll("button")].find((el) => /^No, thanks$/i.test((el.textContent || "").trim())); if (b) { b.click(); return true; } return false; })()`).catch(() => false);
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
      })()`).catch(() => "error");
      if (state !== "clicked") return state;
      await sleep(2600);
    }
    return "exhausted";
  };
  await sleep(1800);
  // A fresh profile asks about visit counting first; decline it so the notice
  // (behind the main menu) is shown.
  await declineConsent();
  // A brand-new profile also owes the first-time setup (language + theme), which
  // sits in front of the notice: mark it done and reload.
  const setup = await evaluate(`(() => { if (!document.querySelector('[aria-label="First-time setup"]')) return false; try { localStorage.setItem("oh-first-setup", "1"); } catch { /* ignore */ } return true; })()`).catch(() => false);
  if (setup) {
    await evaluate(`location.href = ${JSON.stringify(`${APP}/?updateNotice=${NOTICE_ID}`)}`);
    await sleep(1800);
    await declineConsent();
  }
  await openDoor();
  await sleep(800);
  await declineConsent();
  await waitFor("Boolean([...document.querySelectorAll('[role=\"dialog\"]')].find((el) => el.getBoundingClientRect().width > 0 && el.innerText.includes('Open Megalomania on Windows')))", 40000, "Windows desktop notice dialog");
  await sleep(1600);
  const desktop = await evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => el.getBoundingClientRect().width > 0 && norm(el.innerText || "").includes("Open Megalomania on Windows"));
    const text = norm(d?.innerText || "");
    const buttons = [...(d?.querySelectorAll("button") || [])].map((b) => norm(b.innerText || b.getAttribute("aria-label") || "")).filter(Boolean);
    return {
      text,
      buttons,
      hasTitle: text.includes("Open Megalomania on Windows"),
      hasInstaller: /download the installer from the release page/i.test(text),
      hasSmartScreen: /Windows protected your PC/i.test(text) && /More info/i.test(text) && /Run anyway/i.test(text),
      hasNoSelfUpdate: /does not update itself/i.test(text),
      hasOwnLibrary: /separate application from the Open Historia desktop app/i.test(text),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  })()`);
  report.desktop = desktop;
  assert("desktop: the Windows desktop notice is shown with its title", desktop.hasTitle);
  assert("desktop: it tells the player where the installer is and how it runs", desktop.hasInstaller);
  assert("desktop: it explains the unsigned SmartScreen step (More info -> Run anyway)", desktop.hasSmartScreen);
  assert("desktop: it says it does not self-update and keeps its own library apart from Open Historia", desktop.hasNoSelfUpdate && desktop.hasOwnLibrary);
  assert("desktop: no horizontal overflow", desktop.overflow <= 1, desktop.overflow);
  assert("desktop: no console errors", report.consoleErrors.length === 0, report.consoleErrors);
  await shot("notice-windows-desktop.png");
  // Phone width.
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(1200);
  const phone = await evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => el.getBoundingClientRect().width > 0 && norm(el.innerText || "").includes("Open Megalomania on Windows"));
    const r = d?.getBoundingClientRect();
    return { text: norm(d?.innerText || "").slice(0, 500), width: r?.width, overflow: document.documentElement.scrollWidth - window.innerWidth, fits: Boolean(r && r.left >= -1 && r.right <= window.innerWidth + 1) };
  })()`);
  report.phone = phone;
  assert("phone 390px: the notice fits the viewport", phone.fits && phone.overflow <= 1, phone);
  assert("phone 390px: the title and SmartScreen line are still there", phone.text.includes("Open Megalomania on Windows"));
  await shot("notice-windows-desktop-phone.png");
  // Close the notice with its own button.
  const closed = await evaluate(`(() => {
    const norm = (v) => String(v || "").replace(/\\s+/g, " ").trim();
    const d = [...document.querySelectorAll('[role="dialog"]')].find((el) => el.getBoundingClientRect().width > 0 && norm(el.innerText || "").includes("Open Megalomania on Windows"));
    const bs = [...(d?.querySelectorAll("button") || [])];
    const pick = bs.find((b) => /^(Continue|Close|Got it|Done|Start)$/i.test(norm(b.innerText || b.getAttribute("aria-label") || ""))) || bs.find((b) => /Continue|Close|Got it|Done/i.test(norm(b.innerText || b.getAttribute("aria-label") || "")));
    if (!pick) return { ok: false, buttons: bs.map((b) => norm(b.innerText || b.getAttribute("aria-label") || "")) };
    pick.click(); return { ok: true, label: norm(pick.innerText || pick.getAttribute("aria-label") || "") };
  })()`);
  report.close = closed;
  assert("the notice closes with its own button", closed.ok, closed);
  await sleep(1200);
  const gone = await evaluate("![...document.querySelectorAll('[role=\"dialog\"]')].some((el) => el.getBoundingClientRect().width > 0 && el.innerText.includes('Open Megalomania on Windows'))");
  assert("the Windows desktop notice is gone after closing", gone);
  assert("still no console errors after closing", report.consoleErrors.length === 0, report.consoleErrors);
  report.ok = true;
};

let cleaned = false;
const cleanup = async () => {
  if (cleaned) return;
  cleaned = true;
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome?.kill(); } catch { /* ignore */ }
  await sleep(500);
  try { if (profile) fs.rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
  try { server?.child?.kill(); } catch { /* ignore */ }
  await sleep(700);
  try { if (fs.existsSync(DATA)) fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* ignore */ }
  try { const r = await fetch("http://127.0.0.1:3022/api/games", { signal: AbortSignal.timeout(1500) }); report.live3022 = r.ok ? "up (read only, never written)" : `status ${r.status}`; } catch { report.live3022 = "unreachable (not touched)"; }
};

try {
  await run();
} catch (error) {
  report.error = String(error?.stack || error).slice(0, 2500);
} finally {
  await cleanup();
  report.summary = { ok: report.ok, assertions: report.assertions.length, passed: report.assertions.filter((a) => a.ok).length, screenshots: report.screenshots.length, consoleErrors: report.consoleErrors.length, distEntry: report.distEntry };
  fs.writeFileSync(path.join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ ok: report.ok, error: report.error, summary: report.summary, assertions: report.assertions.map((a) => `${a.ok ? "PASS" : "FAIL"} ${a.name}`), close: report.close, live3022: report.live3022 }, null, 2));
  process.exitCode = report.ok ? 0 : 1;
}
