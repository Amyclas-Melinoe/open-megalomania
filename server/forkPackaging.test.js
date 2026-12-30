/*! Open Megalomania — fork Windows desktop packaging consistency tests. */
// Run: node --test server/forkPackaging.test.js
//
// The fork's Windows installer is described in four places that have to agree:
//
//   electron-builder.fork.yml   what is installed, under which identity
//   electron/channel.cjs        the fork's own app name (a separate save library)
//   electron/main.cjs           no upstream update feed, no upstream install count
//   package.json + stamp script how a release is built (`dist:win:fork`)
//
// A disagreement is silent on a player's machine: an installer that upgrades
// over an upstream app, saves shared with another application, or a fork build
// that offers (or installs) an upstream release as its own update. These tests
// keep them honest without requiring a build.

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (relative) => fs.readFileSync(new URL(`../${relative}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const forkYml = read("electron-builder.fork.yml");
const betaYml = read("electron-builder.beta.yml");
const mainCjs = read("electron/main.cjs");
const bootstrap = read("electron/bootstrap.cjs");
const channelCjs = read("electron/channel.cjs");
const setupHtml = read("electron/setup.html");
const packageJson = JSON.parse(read("package.json"));

const block = (source, name) => {
  const lines = source.split(/\r?\n/);
  const at = lines.indexOf(`${name}:`);
  assert.notEqual(at, -1, `no ${name}: block in the config`);
  const out = [];
  for (let index = at + 1; index < lines.length; index += 1) {
    if (/^[A-Za-z#]/.test(lines[index])) break;
    out.push(lines[index]);
  }
  return out.join("\n");
};
const value = (source, key) => {
  const match = source.match(new RegExp(`^\\s*${key}:\\s*(.+?)\\s*$`, "m"));
  assert.ok(match, `no ${key}: in the given block`);
  return match[1].replace(/^["']|["']$/g, "");
};
const list = (source, name) => {
  const lines = block(source, name).split("\n");
  return lines.map((line) => line.replace(/^\s*-\s*/, "").replace(/^["']|["']$/g, "")).filter(Boolean);
};

test("the fork's Windows build is its own application, separate from upstream stable and beta", () => {
  const appId = value(forkYml, "appId");
  const productName = value(forkYml, "productName");
  const stable = packageJson.build;
  const betaAppId = value(betaYml, "appId");
  const betaProductName = value(betaYml, "productName");
  assert.notEqual(appId, stable.appId, "same appId as upstream stable: the fork would upgrade over it");
  assert.notEqual(appId, betaAppId, "same appId as the upstream beta: the fork would upgrade over it");
  assert.equal(productName, "Open Megalomania");
  assert.notEqual(productName, stable.productName);
  assert.notEqual(productName, betaProductName);
  // The install folder/name comes from productName only while it matches the allow-list.
  assert.match(productName, /^[-_+0-9a-zA-Z .]+$/);
  // The running app renames itself to the same name, which gives it its own
  // Chromium profile and its own save library (electron/channel.cjs).
  assert.match(channelCjs, /const FORK_APP_NAME = "Open Megalomania";/);
  assert.equal(productName, channelCjs.match(/const FORK_APP_NAME = "([^"]+)";/)?.[1]);
  assert.match(channelCjs, /module\.exports = \{ BETA_APP_NAME, FORK_APP_NAME, readChannel \};/);
  assert.match(bootstrap, /if \(readChannel\(__dirname\) === "fork"\) app\.setName\(FORK_APP_NAME\);/);
  assert.match(mainCjs, /const \{ BETA_APP_NAME, FORK_APP_NAME, readChannel \} = require\("\.\/channel\.cjs"\);/);
  assert.match(mainCjs, /const IS_FORK = CHANNEL === "fork";/);
  assert.match(mainCjs, /if \(IS_BETA \|\| IS_FORK\) app\.setName\(APP_NAME\);/);
  assert.match(mainCjs, /const APP_NAME = IS_BETA \? BETA_APP_NAME : IS_FORK \? FORK_APP_NAME : "Open Historia";/);
  // The fork keeps its own map assets folder, never upstream's shared beta folder.
  assert.match(mainCjs, /const ASSETS_DIR = IS_BETA && app\.isPackaged/);
  // The first-run setup window says the fork's name.
  assert.match(mainCjs, /await setupWindow\.loadFile\(path\.join\(__dirname, "setup\.html"\), \{ query: \{ app: APP_NAME \} \}\);/);
  assert.match(setupHtml, /const APP_NAME = new URLSearchParams\(location\.search\)\.get\("app"\) \|\| "Open Historia";/);
  assert.match(setupHtml, /document\.title = `Setting up \$\{APP_NAME\}`;/);
});

test("a fork build never reads or installs from upstream's update feeds", () => {
  // Its banner feed is its own repository, never upstream's.
  const forkManifest = mainCjs.match(/const FORK_UPDATE_MANIFEST =\s*\n?\s*"([^"]+)";/)?.[1] ?? "";
  assert.match(forkManifest, /^https:\/\/github\.com\/Amyclas-Melinoe\/open-megalomania\/releases\//);
  assert.doesNotMatch(forkManifest, /Open-Historia/);
  assert.match(mainCjs, /if \(IS_FORK\) process\.env\.OH_DESKTOP_UPDATE_URL = FORK_UPDATE_MANIFEST;/);
  // Neither updater runs for the fork: no chunk feed (upstream's default) and
  // no installer update over itself.
  assert.match(mainCjs, /if \(IS_FORK \|\| !AUTO_UPDATE_SUPPORTED \|\| !app\.isPackaged\) return null;/);
  assert.match(mainCjs, /if \(IS_FORK \|\| !app\.isPackaged \|\| !PAYLOAD_PLATFORM \|\| !build\) return null;/);
  // The fork never offers upstream's beta/native downloads on the update screen
  // and never counts itself in upstream's install counter.
  assert.match(mainCjs, /betaOffer: !IS_BETA && !IS_FORK/);
  assert.match(mainCjs, /if \(!IS_FORK\) void fetchAppFileOnce\(\{/);
  // Nor does it load the visit counters or ask for consent to count them.
  assert.match(mainCjs, /if \(IS_FORK\) process\.env\.OH_VISIT_COUNT = "0";/);
  // No installer update feed is packed into the fork build: publish is
  // explicitly null (an omitted block would be inferred from the git remote).
  assert.match(forkYml, /^publish:\s*null\s*$/m, "the fork config explicitly disables publishing (no app-update.yml, no latest.yml)");
  // The upstream beta's own feed is untouched.
  assert.match(mainCjs, /const BETA_UPDATE_MANIFEST =\n\s*"https:\/\/github\.com\/Open-Historia\/open-historia\/releases\/download\/desktop-beta\/latest\.json";/);
});

test("the fork's NSIS installer is named and configured for Open Megalomania", () => {
  const win = block(forkYml, "win");
  const nsis = block(forkYml, "nsis");
  assert.equal(value(win, "icon"), "public/icon-512.png");
  assert.ok(fs.existsSync(new URL("../public/icon-512.png", import.meta.url)), "the installer icon exists");
  assert.match(win, /target:\s*\n\s*- target: nsis\s*\n\s*arch:\s*\n\s*- x64/);
  assert.equal(value(nsis, "artifactName"), "Open-Megalomania-Setup.${ext}");
  assert.equal(value(win, "artifactName"), "Open-Megalomania-Setup.${ext}");
  assert.equal(value(nsis, "shortcutName"), "Open Megalomania");
  assert.equal(value(nsis, "uninstallDisplayName"), "Open Megalomania");
  assert.equal(value(nsis, "oneClick"), "false");
  assert.equal(value(nsis, "perMachine"), "false");
  assert.equal(value(nsis, "allowToChangeInstallationDirectory"), "true");
  assert.equal(value(nsis, "differentialPackage"), "false");
  assert.equal(value(nsis, "deleteAppDataOnUninstall"), "false");
  // The installer packs the same files as the upstream app (dist, server, electron, fmg).
  assert.deepEqual(list(forkYml, "files"), packageJson.build.files);
  assert.deepEqual(list(forkYml, "asarUnpack"), packageJson.build.asarUnpack);
});

test("dist:win:fork stamps the fork channel, packs through package-desktop and clears the stamp", () => {
  const script = packageJson.scripts["dist:win:fork"];
  assert.ok(script, "npm run dist:win:fork exists");
  assert.match(script, /node scripts\/stamp-channel\.mjs fork/);
  assert.match(script, /node scripts\/package-desktop\.mjs --win --config electron-builder\.fork\.yml --publish never/);
  assert.match(script, /&& node scripts\/stamp-channel\.mjs stable$/, "the generated channel stamp is cleared after the build");
  assert.match(script, /scripts\/fetch-fmg\.mjs --required/);
  const stamp = read("scripts/stamp-channel.mjs");
  assert.match(stamp, /requested === "fork" \? "fork" : "stable"/);
  // The fork config sets the same differential-off switch the app requires.
  assert.match(forkYml, /^nsis:\n(?: {2}.*\n)*? {2}differentialPackage: false$/m);
  // Every dist:* script goes through the packing step (desktopPackaging.test.js
  // holds this too; restated here for the fork's own script).
  assert.doesNotMatch(script, /&& electron-builder/);
});
