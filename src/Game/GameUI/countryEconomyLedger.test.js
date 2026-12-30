/*! Open Megalomania — fork: ledger-mode Country panel hides the legacy Economy tab and links to the Ledger, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/GameUI/countryEconomyLedger.test.js
//
// In a modern-ledger game the engine is the only authority for the economy, so
// the Country panel's legacy AI-assessed Economy tab is hidden and a Ledger
// shortcut in the same tab row opens the engine Ledger. This file covers:
//   1. countryEconomyTabMode (countryEconomyMode.js): ledger modes hide the
//      legacy tab, narrative modes keep it, scenario-authored National sheets
//      stay available even with a ledger;
//   2. requestLedgerOpen (ledgerOpen.js): the window event main.jsx listens for;
//   3. the StatsPane source contract: the legacy tab is gated, the Ledger
//      shortcut replaces it, the hidden view can never render or generate the
//      legacy stat sheet (paneView), and the legacy tab stays for narrative games;
//   4. main.jsx wiring: the Ledger shortcut closes the other drawers and opens
//      the Ledger;
//   5. the 2026-12-country-economy-ledger notice and its catalog lines.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { COUNTRY_ECONOMY_TAB_MODES, countryEconomyTabMode } from "./countryEconomyMode.js";
import { OPEN_LEDGER_EVENT, requestLedgerOpen } from "./ledgerOpen.js";
import { economyOf } from "../../runtime/gameFeatures.js";
import { NOTICE_UPDATES } from "./updates/notes.js";

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8");
const stats = read("./stats.jsx");
const main = read("./main.jsx");
const ledgerOpen = read("./ledgerOpen.js");
const catalog = JSON.parse(read("../../../public/lang/catalog-en.json"));
const catalogSet = new Set(catalog);

test("countryEconomyTabMode offers the Ledger in ledger modes and the legacy Economy tab in narrative ones", () => {
  assert.deepEqual([...COUNTRY_ECONOMY_TAB_MODES], ["legacy", "ledger"]);
  // What the scenario feature resolves to: off/narrative is the legacy path.
  assert.equal(economyOf({ economy: { mode: "off" } }).enabled, false);
  assert.equal(economyOf({ economy: { mode: "narrative" } }).enabled, false);
  assert.equal(economyOf({}).enabled, false);
  assert.equal(countryEconomyTabMode({ economyEnabled: economyOf({}).enabled }), "legacy");
  // shadow / constrained / abundant are ledger modes: the engine owns the economy.
  for (const mode of ["shadow", "constrained", "abundant"]) {
    assert.equal(economyOf({ economy: { mode } }).enabled, true, `${mode} is a ledger mode`);
    assert.equal(countryEconomyTabMode({ economyEnabled: economyOf({ economy: { mode } }).enabled }), "ledger");
  }
  // A scenario-authored (custom) National stat sheet is scenario data, not an
  // AI economy guess, so it stays available even when a ledger runs alongside.
  assert.equal(countryEconomyTabMode({ economyEnabled: true, customSheet: true }), "legacy");
  assert.equal(countryEconomyTabMode({ economyEnabled: false, customSheet: true }), "legacy");
  assert.equal(countryEconomyTabMode(), "legacy");
});

test("requestLedgerOpen dispatches the Ledger event and reports when it cannot", () => {
  const previousWindow = globalThis.window;
  const seen = [];
  try {
    globalThis.window = { dispatchEvent: (event) => { seen.push(event); return true; } };
    assert.equal(requestLedgerOpen(), true);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].type, OPEN_LEDGER_EVENT);
    assert.equal(OPEN_LEDGER_EVENT, "oh:open-ledger");
    assert.match(ledgerOpen, /typeof window === "undefined"/);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
  // No window: a quiet false, never a throw.
  const restore = globalThis.window;
  try {
    delete globalThis.window;
    assert.equal(requestLedgerOpen(), false);
  } finally {
    if (restore !== undefined) globalThis.window = restore;
  }
});

test("the StatsPane hides the legacy Economy tab in ledger mode and offers the engine Ledger instead", () => {
  // Feature gate and mode: scenario economy feature (via the active features)
  // plus whether the stats definition is custom.
  assert.match(stats, /import \{ economyOf, useActiveFeatures \} from "\.\.\/\.\.\/runtime\/gameFeatures\.js";/);
  assert.match(stats, /import \{ countryEconomyTabMode \} from "\.\/countryEconomyMode\.js";/);
  assert.match(stats, /import \{ requestLedgerOpen \} from "\.\/ledgerOpen\.js";/);
  assert.match(stats, /const activeFeatures = useActiveFeatures\(\);/);
  assert.match(stats, /const ledgerOwnsEconomy = countryEconomyTabMode\(\{\s*economyEnabled: economyOf\(activeFeatures\)\.enabled,\s*customSheet: statSheetDefinition\.custom === true,\s*\}\) === "ledger";/);
  assert.match(stats, /const paneView = ledgerOwnsEconomy && statsView === "economy" \? "politics" : statsView;/);
  assert.match(stats, /useEffect\(\(\) => \{\s*if \(ledgerOwnsEconomy && statsView === "economy"\) setStatsView\("politics"\);\s*\}, \[ledgerOwnsEconomy, statsView\]\);/);
  // The legacy Economy/National tab stays for narrative and custom-sheet games...
  assert.match(stats, /\{!ledgerOwnsEconomy && \(\s*<button\s*type="button"\s*className="oh-country-economy-tab"\s*data-country-economy-tab=""\s*aria-pressed=\{statsView === "economy"\}\s*onClick=\{\(\) => setStatsView\("economy"\)\}\s*style=\{statsSubtabStyle\(statsView === "economy", touch\)\}\s*>\{statSheetDefinition\.custom \? "📊 National" : "📈 Economy"\}<\/button>\s*\)\}/);
  // ...and in ledger mode it is replaced, in the same tab row, by a Ledger shortcut.
  assert.match(stats, /\{ledgerOwnsEconomy && \(\s*<button\s*type="button"\s*className="oh-country-ledger-tab"\s*data-country-ledger-tab=""\s*title="Open the Ledger"\s*aria-label="Open the Ledger"\s*onClick=\{\(\) => requestLedgerOpen\(\)\}\s*style=\{statsSubtabStyle\(false, touch\)\}\s*>📒 Ledger<\/button>\s*\)\}/);
  // Politics, Diplomacy and Ranking remain in the tab row around the gate.
  const tabs = stats.slice(stats.indexOf('className="oh-country-dossier-tabs"'), stats.indexOf('className="oh-country-content"'));
  assert.ok(tabs.indexOf("🏛 Politics") < tabs.indexOf("🤝 Diplomacy"));
  assert.ok(tabs.indexOf("🤝 Diplomacy") < tabs.indexOf("!ledgerOwnsEconomy"));
  assert.ok(tabs.indexOf("!ledgerOwnsEconomy") < tabs.indexOf("ledgerOwnsEconomy && ("));
  assert.ok(tabs.indexOf("ledgerOwnsEconomy && (") < tabs.indexOf("🏆 Ranking"));
  // Nothing in ledger mode can render or generate the legacy economy view: the
  // content and the loadSheet decision both follow paneView, which falls back
  // to Politics, and the loadSheet effect depends on it.
  assert.match(stats, /<div className="oh-country-content" data-view=\{paneView\}>/);
  assert.match(stats, /if \(paneView === "economy"\) \{\s*loadSheet\(\)\.finally/);
  assert.match(stats, /\} else if \(paneView === "ranking"\) \{/);
  assert.match(stats, /\[active, targetCountry, loadSheet, statSheetDefinitionReady, paneView\]/);
  assert.equal((stats.match(/paneView === "economy"/g) || []).length >= 5, true, "every legacy economy render condition uses paneView");
  // The legacy view still works where it is offered (narrative and custom sheets).
  assert.match(stats, /Compiling national statistics…/);
  assert.match(stats, /Waiting for the world to finish updating, then compiling national statistics…/);
  assert.doesNotMatch(stats, /gradient/i);
});

test("main.jsx opens the Ledger from the Country panel shortcut and closes the other drawers", () => {
  assert.match(main, /import \{ OPEN_LEDGER_EVENT \} from "\.\/ledgerOpen\.js";/);
  assert.match(main, /useEffect\(\(\) => \{\s*const openLedger = \(\) => \{\s*setShouldLoadLedger\(true\);\s*setIsWarRoomOpen\(false\);\s*setIsCountryOpen\(false\);\s*setIsAdvisorOpen\(false\);\s*setIsConstructionOpen\(false\);\s*setIsIndustryOpen\(false\);\s*setIsLedgerOpen\(true\);\s*\};\s*window\.addEventListener\(OPEN_LEDGER_EVENT, openLedger\);\s*return \(\) => window\.removeEventListener\(OPEN_LEDGER_EVENT, openLedger\);\s*\}, \[\]\);/);
  // The existing HUD Ledger button and its state stay intact.
  assert.match(main, /const \[isLedgerOpen, setIsLedgerOpen\] = useState\(false\);/);
  assert.match(main, /const \[shouldLoadLedger, setShouldLoadLedger\] = useState\(false\);/);
});

test("the country-economy-ledger notice is the newest minor notice and tells players what changed", () => {
  const notice = NOTICE_UPDATES.find((update) => update.id === "2026-12-country-economy-ledger");
  assert.ok(notice, "the notice entry exists");
  assert.deepEqual(
    NOTICE_UPDATES.slice(0, NOTICE_UPDATES.indexOf(notice)).map((update) => update.id),
    ["2026-12-windows-desktop", "2026-12-ai-command", "2026-12-captures-and-control", "2026-12-operations-and-supply", "2026-12-fronts-off-and-fleets", "2026-12-cassowary-rebels", "2026-12-map-orders-and-countries"],
    "only the newer captures-and-control, fronts-off-and-fleets, Cassowary Rebels and map-orders-and-countries notices sit above it",
  );
  assert.equal(notice.kind, "minor");
  assert.equal(notice.date, "2026-12-30");
  assert.equal(notice.channel, "beta");
  assert.equal(notice.banners.length, 1);
  const [banner] = notice.banners;
  assert.equal(banner.title, "The economy lives in the Ledger");
  assert.equal(Object.hasOwn(banner, "theme"), false, "a minor update gets the plain card");
  assert.equal(Object.hasOwn(banner, "sections"), false, "a minor card has plain lines, not major sections");
  assert.ok(Array.isArray(banner.items));
  assert.ok(banner.items.length >= 3 && banner.items.length <= 6, "a minor notice carries 3 to 6 player lines");
  assert.equal(banner.items.length, 3);
  const text = [banner.title, ...banner.items].join("\n");
  // What is true: the old Economy tab is gone in modern-economy games; a Ledger
  // button in its place opens the real engine economy; other tabs stay.
  assert.match(text, /modern-economy games/i);
  assert.match(text, /Country panel no longer shows the old Economy tab/i);
  assert.match(text, /separately estimated national figures/i);
  assert.match(text, /Ledger button takes its place and opens the real economy/i);
  assert.match(text, /treasury, GDP, stocks, sites and production/i);
  assert.match(text, /worked out by the game itself/i);
  assert.match(text, /Politics, Diplomacy and Ranking tabs are unchanged/i);
  // No internal names, ids, file names or claims of editing.
  assert.doesNotMatch(text, /economyOf|statsView|StatsPane|countryStats|ledgerOpen|gameState|world\.economy|countryEconomyMode|src\/|\.jsx|\.js|2026-12-country-economy-ledger/i);
  for (const line of [banner.title, ...banner.items]) assert.ok(catalogSet.has(line), `catalog-en.json is missing the notice line: ${line}`);
  for (const line of ["📒 Ledger", "Open the Ledger"]) assert.ok(catalogSet.has(line), `catalog-en.json is missing the interface string: ${line}`);
});
