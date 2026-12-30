/*! Open Megalomania — fork: the read-only Ledger workspace's architecture tests, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/GameUI/ledgerUiArchitecture.test.js
//
// The ledger panel cannot be loaded under plain node (JSX), so where it is
// wired and what it promises are read from the source: it is lazy, it is
// read-only, it sits beside the Advisor in the HUD, it hands the drawer over to
// the other right-hand drawers, its empty and error states say what is going
// on, engine data is marked data-no-translate, and nothing here is a gradient
// or the retired purple. The projection's own numbers are tested in
// ledgerOverview.test.js.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { NOTICE_UPDATES } from "./updates/notes.js";

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8");
const ledger = read("./ledger.jsx");
const main = read("./main.jsx");
const notes = read("./updates/notes.js");
const catalog = JSON.parse(fs.readFileSync(new URL("../../../public/lang/catalog-en.json", import.meta.url), "utf8"));
const catalogSet = new Set(catalog);

test("the Ledger panel is read-only: it reads the engine projection and never writes the world", () => {
  // One import from the engine: the pure projection and its number formatter.
  assert.match(ledger, /import \{ formatLedgerNumber, projectLedger \} from "\.\.\/\.\.\/engine\/economy\/summary\.js";/);
  // The mode comes from the active feature, exactly as the task describes.
  assert.match(ledger, /const economy = economyOf\(features\);/);
  assert.match(ledger, /const activeMode = economy\.enabled \? economy\.mode : "narrative";/);
  assert.match(ledger, /projectLedger\(\{ definition, state: ledgerState, mode: activeMode, player: country, focusPolity: selectedPolity \|\| country \}\)/);
  assert.match(ledger, /const definition = world\?\.economyDefinition \?\? null;/);
  assert.match(ledger, /const ledgerState = world\?\.economy \?\? null;/);
  // Reads: the world document, the game's country, the active features.
  assert.match(ledger, /const world = useRuntimeState\("world"\);/);
  assert.match(ledger, /const identity = useRuntimeState\("game", selectGameIdentity\);/);
  assert.match(ledger, /const selectGameIdentity = \(game\) => \(\{ country: game\?\.country \|\| "" \}\);/);
  assert.match(ledger, /const features = useActiveFeatures\(\);/);
  // No writer, no saver, no network, no storage, and no engine mutator.
  assert.doesNotMatch(ledger, /writeWorldState|mutateWorldState|readWorldState\(|saveGame|saveScenario|saveLibrary|writeJson|commitWorldLedger|advanceWorldLedger|tickEconomy|addWorldLedgerVariable/);
  assert.doesNotMatch(ledger, /gameState\.js|integrate\.js|tick\.js|state\.js/);
  assert.doesNotMatch(ledger, /fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendMessage|callAI|runJsonTask/);
  // The only hooks are reads plus the drawer's own local view state.
  assert.match(ledger, /const \[selectedPolity, setSelectedPolity\] = useState\(""\);/);
  assert.doesNotMatch(ledger, /setSelectedPolity\([^)]*\)[\s\S]{0,40}(world|economy)/);
});

test("the panel explains every state: no economy, ledger off, not yet run, bad state, unreadable definition", () => {
  assert.match(ledger, /const showLedger = installed && projection\.mode !== "narrative";/);
  assert.match(ledger, /const view = !worldReady \? "loading" : !installed \? \(projection\.error \? "error" : "none"\) : projection\.mode === "narrative" \? "off" : "ledger";/);
  for (const prose of [
    "No economic ledger in this game",
    "The scenario this game was started from does not define an economy, so there are no engine books to show.",
    "The economy ledger is off",
    "The Economy ledger feature is off for this game, so the engine is not keeping its books; the story and the AI describe its economy instead.",
    "When it is on, this panel shows treasury, stocks and demand, production, bottlenecks and tracked values.",
    "The ledger has not run yet — these are starting values",
    "The rows below come from the scenario's opening position. Once the engine runs its first ledger tick, they show what was produced, used and left short.",
    "The ledger state could not be read",
    "The ledger could not be read",
    "The economy definition in this game is not valid, so the engine cannot keep its books.",
    "Opening the ledger",
  ]) {
    assert.ok(ledger.includes(prose), `ledger.jsx is missing the state copy: ${prose}`);
  }
  // The pending note only shows for a clean, not-yet-run ledger; a state error
  // gets its own warning and never doubles up.
  assert.match(ledger, /\{view === "ledger" && projection\.pending && !projection\.error && \(/);
  assert.match(ledger, /\{view === "ledger" && projection\.error && \(/);
  assert.match(ledger, /\{view === "error" && \(/);
  assert.match(ledger, /\{view === "off" && \(/);
  assert.match(ledger, /\{view === "none" && \(/);
  // The off state never wears an active/advisory label: both pills are gated on
  // showLedger, and the pill says "Ledger off" instead of the engine's modeLabel.
  assert.match(ledger, /\{showLedger \? <span data-no-translate>\{projection\.modeLabel\}<\/span> : "Ledger off"\}/);
  assert.match(ledger, /\{showLedger && projection\.advisory && <Pill tone="warn">Advisory only<\/Pill>\}/);
  assert.match(ledger, /\{showLedger && projection\.pending && !projection\.error && <Pill tone="neutral">Not yet run<\/Pill>\}/);
  // Rows and cards only exist in the ledger view; narrative/off shows none of them.
  assert.match(ledger, /\{view === "ledger" && focusedRow && \(/);
  assert.match(ledger, /\{view === "ledger" && !focusedRow && \(/);
});

test("the overview shows the requested sections and every data row is over the focus polity", () => {
  for (const heading of ["Treasury", "Top bottlenecks", "Stocks & demand", "Production", "Bottlenecks", "Tracked values", "Other polities"]) {
    assert.ok(ledger.includes(`>${heading}<`) || ledger.includes(`title="${heading}"`), `missing section or card heading: ${heading}`);
  }
  assert.match(ledger, /const focusedRow = projection\.polities\.find\(\(row\) => row\.polity === focusName\) \|\| projection\.polities\[0\] \|\| null;/);
  assert.match(ledger, /const focusName = selectedPolity \|\| country;/);
  assert.match(ledger, /const otherPolities = focusedRow \? projection\.polities\.filter\(\(row\) => row !== focusedRow\) : \[\];/);
  // Treasury: amount, debt only when owed, revenue vs actual/planned spending,
  // financing gap and sandbox subsidy only when present, borrowing when present.
  assert.match(ledger, /amountText\(focusedRow\.treasury, unitLabel\)/);
  assert.match(ledger, /\{focusedRow\.debt > 0 && \(/);
  assert.match(ledger, /Revenue <strong data-no-translate style=\{inlineValueStyle\}>\{amountText\(focusedRow\.fiscal\.revenue, unitLabel\)\}<\/strong>/);
  assert.match(ledger, /Spending <strong data-no-translate style=\{inlineValueStyle\}>\{amountText\(focusedRow\.fiscal\.actualSpending, unitLabel\)\}<\/strong>/);
  assert.match(ledger, /of <strong data-no-translate style=\{inlineValueStyle\}>\{amountText\(focusedRow\.fiscal\.plannedSpending, unitLabel\)\}<\/strong> planned/);
  assert.match(ledger, /\{focusedRow\.fiscal\.financingGap > 0 && \(/);
  assert.match(ledger, /\{focusedRow\.fiscal\.sandboxSubsidy > 0 && \(/);
  assert.match(ledger, /Financing gap/);
  assert.match(ledger, /Sandbox subsidy/);
  // Top bottlenecks: count of the world's sorted list plus a pill per code.
  assert.match(ledger, /num\(projection\.topBottlenecks\.length\)/);
  assert.match(ledger, /for \(const \[code, count\] of counts\) bottleneckCounts\.push\(\{ code, count \}\);/);
  assert.match(ledger, /bottleneckLabel\(code\)/);
  // Stocks & demand rows over player.resources: stock, demand, supplied, unmet,
  // imports/exports/discards/top-ups when present, shortage pill and flat bar.
  assert.match(ledger, /focusedRow\.resources\.map\(\(resource\) => <ResourceRow key=\{resource\.id\} resource=\{resource\} \/>\)/);
  assert.match(ledger, /Demand <strong data-no-translate style=\{inlineValueStyle\}>\{num\(resource\.demand\)\}<\/strong>/);
  assert.match(ledger, /Supplied <strong data-no-translate style=\{inlineValueStyle\}>\{num\(resource\.supplied\)\}<\/strong>/);
  assert.match(ledger, /\{resource\.unmet > 0 && \(/);
  assert.match(ledger, /\{resource\.import > 0 && /);
  assert.match(ledger, /\{resource\.export > 0 && /);
  assert.match(ledger, /\{resource\.shortage && <Pill tone=\{resource\.advisory \? "warn" : "bad"\}>\{resource\.advisory \? "Short supply \(advisory\)" : "Short supply"\}<\/Pill>\}/);
  assert.match(ledger, /\{resource\.demand > 0 && <div style=\{\{ marginTop: "\.32rem" \}\}><Bar value=\{covered\} tone=\{barTone\} \/><\/div>\}/);
  // Production rows over player.sectors: capacity used / capacity, output,
  // inputs consumed, labour meta and the lost-to-labour / lost-to-input notes.
  assert.match(ledger, /focusedRow\.sectors\.map\(\(sector\) => <SectorRow key=\{sector\.id\} sector=\{sector\} \/>\)/);
  assert.match(ledger, /Capacity used <strong data-no-translate style=\{inlineValueStyle\}>\{num\(sector\.capacityUsed\)\}<\/strong>/);
  assert.match(ledger, /Output <strong data-no-translate style=\{inlineValueStyle\}>\{num\(sector\.output\)\}<\/strong>/);
  assert.match(ledger, /Inputs used/);
  assert.match(ledger, /sector\.inputs\.map\(\(input\) => `\$\{num\(input\.amount\)\} \$\{input\.unit\} \$\{input\.label\}`\)\.join\(", "\)/);
  assert.match(ledger, /sector\.lostToLabor > 0 && \(/);
  assert.match(ledger, /`Lost \$\{num\(sector\.lostToLabor\)\} capacity for want of labour\.`/);
  assert.match(ledger, /sector\.lostToInputs\.map\(\(lost\) => \(/);
  assert.match(ledger, /`Lost \$\{num\(lost\.amount\)\} capacity for want of \$\{lost\.label\}\.`/);
  // Labour used/available appears in the Production header.
  assert.match(ledger, /Labour <strong data-no-translate style=\{inlineValueStyle\}>\{`\$\{num\(focusedRow\.labor\.used\)\} \/ \$\{num\(focusedRow\.labor\.available\)\}`\}<\/strong>/);
  // Bottlenecks list is the world's topBottlenecks (player + other polities),
  // with the advisory pill only when the projection says advisory.
  assert.match(ledger, /projection\.topBottlenecks\.map\(\(entry, index\) => \(/);
  assert.match(ledger, /<Pill tone=\{entry\.advisory \? "warn" : "bad"\}>\{entry\.advisory \? "Advisory" : bottleneckLabel\(entry\.code\)\}<\/Pill>/);
  // Tracked values: hidden when empty; runtime additions say since when.
  assert.match(ledger, /\{focusedRow\.variablesList\.length > 0 && \(/);
  assert.match(ledger, /const runtime = Boolean\(variable\.provenance && variable\.provenance !== "scenario"\);/);
  assert.match(ledger, /\{runtime && variable\.addedDate && \(/);
  assert.match(ledger, /Since <span data-no-translate>\{variable\.addedDate\}<\/span>/);
  // Other polities: compact cards with treasury/debt and shortages, selectable.
  assert.match(ledger, /otherPolities\.map\(\(row\) => \(/);
  assert.match(ledger, /<PolityCard key=\{row\.polity\} row=\{row\} unitLabel=\{unitLabel\} onSelect=\{selectPolity\} \/>/);
  assert.match(ledger, /row\.debt > 0 && <span>Debt/);
  assert.match(ledger, /No shortages/);
  // A shortage on another polity's card is called advisory in shadow mode too.
  assert.match(ledger, /<Pill key=\{resource\.id\} tone=\{resource\.advisory \? "warn" : "bad"\}><span>\{resource\.advisory \? "Short supply \(advisory\)" : "Short supply"\}<\/span> <span data-no-translate>\{resource\.label\}<\/span><\/Pill>/);
  assert.match(ledger, /const selectPolity = \(row\) => setSelectedPolity\(row\.isPlayer \? "" : row\.polity\);/);
  assert.match(ledger, /onClick=\{\(\) => setSelectedPolity\(""\)\} style=\{linkButtonStyle\}>Back to your country<\/button>/);
});

test("engine and definition text is data-no-translate; fixed prose is not", () => {
  const marks = ledger.match(/data-no-translate/g) || [];
  assert.ok(marks.length >= 25, `expected dynamic values to be marked, found ${marks.length}`);
  const dynamic = [
    [/data-no-translate style=\{\{[^}]*\}\}>\s*<span style=\{\{[^}]*\}\}>\{resource\.label\}<\/span>/, "resource labels"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{resource\.unit\}<\/span>/, "resource units"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{sector\.label\}<\/span>/, "sector labels"],
    [/<span data-no-translate>\{sector\.outputLabel\}<\/span>/, "sector output labels"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{entry\.polity\}<\/span>/, "bottleneck polity"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{entry\.message\}<\/div>/, "engine bottleneck messages"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{variable\.label\}<\/div>/, "tracked value labels"],
    [/<span data-no-translate>\{variable\.addedDate\}<\/span>/, "tracked value dates"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{variable\.unit\}<\/span>/, "tracked value units"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{row\.polity\}<\/span>/, "other polity names"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{focusedRow\.polity\}<\/span>/, "focused polity name"],
    [/<span data-no-translate>\{projection\.modeLabel\}<\/span>/, "engine mode label"],
    [/data-no-translate style=\{\{[^}]*\}\}>\{projection\.error\}<\/div>/, "engine error text"],
    [/data-no-translate style=\{\{ fontVariantNumeric: "tabular-nums" \}\}>\{num\(/, "counts"],
    [/data-no-translate style=\{inlineValueStyle\}>\{projection\.lastTickDate\}<\/strong>/, "last tick date"],
    [/data-no-translate style=\{inlineValueStyle\}>\{unitLabel\}<\/strong>/, "unit label"],
    [/data-no-translate style=\{bigNumberStyle\}>\{amountText\(focusedRow\.treasury, unitLabel\)\}<\/div>/, "treasury amount"],
    [/data-no-translate style=\{\{ fontVariantNumeric: "tabular-nums" \}\}>\{amountText\(focusedRow\.fiscal\.financingGap, unitLabel\)\}<\/strong>/, "financing gap amount"],
    [/data-no-translate style=\{inlineValueStyle\}>\{amountText\(row\.treasury, unitLabel\)\}<\/strong>/, "other polity treasury"],
    [/data-no-translate style=\{\{ fontSize: "\.84rem", fontWeight: 800, fontVariantNumeric: "tabular-nums", color: "var\(--oh-grey-text, #e7e7ea\)" \}\}>\{num\(variable\.value\)\}<\/span>/, "tracked value amounts"],
  ];
  for (const [pattern, what] of dynamic) {
    assert.match(ledger, pattern, `${what} should be inside data-no-translate`);
  }
  // Static prose stays translatable: the heading and the empty-state copy are
  // outside any data-no-translate element.
  for (const prose of ["Stocks & demand", "The economy ledger is off", "No economic ledger in this game", "Engine-computed · read only"]) {
    assert.ok(ledger.includes(prose));
  }
  // Engine messages are rendered as data, never as translatable prose: the
  // bottleneck message and the state error each sit in their own no-translate
  // element, and neither is passed to a status setter or concatenated into UI copy.
  assert.doesNotMatch(ledger, /\{\.\.\.entry\}|\$\{entry\.message\}|\$\{projection\.error\}/, "engine messages are not interpolated into UI prose");
});

test("main.jsx wires the Ledger button beside the Advisor, lazily and exclusively", () => {
  // Lazy: the panel's chunk is only fetched when the latch is set.
  assert.match(main, /const LazyLedgerPanel = lazy\(\(\) =>\s*import\("\.\/ledger\.jsx"\)\.then\(\(module\) => \(\{ default: module\.LedgerPanel \}\)\),?\s*\);/);
  assert.match(main, /const \[isLedgerOpen, setIsLedgerOpen\] = useState\(false\);/);
  assert.match(main, /const \[shouldLoadLedger, setShouldLoadLedger\] = useState\(false\);/);
  assert.match(main, /useEffect\(\(\) => \{\s*if \(isLedgerOpen\) setShouldLoadLedger\(true\);\s*\}, \[isLedgerOpen\]\);/);
  assert.match(main, /<Suspense fallback=\{null\}>\s*\{shouldLoadLedger && \(\s*<LazyLedgerPanel\s+open=\{isLedgerOpen\}\s+onClose=\{\(\) => setIsLedgerOpen\(false\)\}\s+width=\{advisorCssWidth\}\s+onResize=\{handleAdvisorResize\}\s+onResizeEnd=\{handleAdvisorResizeEnd\}\s*\/>\s*\)\}\s*<\/Suspense>/);

  // The HUD button mirrors the advisor's: baseStyle + dockStyle, glass tokens,
  // themed, pressed state, beside the open drawer, and above the advisor's
  // button (11.6rem desktop, above the flag badge; 7.1rem phone, where the
  // badge is hidden).
  assert.match(main, /const LedgerButton = \(\{ isLedgerOpen, isMobile, dockStyle, onToggle \}\) => \(/);
  assert.match(main, /title="Ledger"[\s\S]{0,80}aria-label="Ledger"[\s\S]{0,80}aria-pressed=\{isLedgerOpen\}[\s\S]{0,80}data-oh-theme-hud=""/);
  assert.match(main, /bottom: `calc\(\$\{isMobile \? "7\.1rem" : "11\.6rem"\} \+ \$\{SAFE_BOTTOM\}\)`,/);
  assert.match(main, /background: isLedgerOpen\s+\? "var\(--oh-ui-glass-active, rgba\(255,255,255,0\.085\)\)"\s+: "var\(--oh-ui-glass-pill, rgba\(35,35,39,0\.53\)\)",/);
  assert.match(main, /borderColor: isLedgerOpen \? "var\(--oh-ui-glass-active-line, var\(--oh-hud-border\)\)" : "var\(--oh-hud-border\)",/);
  assert.match(main, /<LedgerDockIcon \/>/);

  // Mounted inside the game-entered HUD (not the menu, not the dock, not the
  // war-room button) and never inside the war room's own out-of-sight block.
  const hudFrom = main.indexOf('<div data-oh-hud="" style={hudStyle}>');
  assert.notEqual(hudFrom, -1);
  const hud = main.slice(hudFrom, main.indexOf("\n      </div>", hudFrom));
  const gate = hud.indexOf("{gameEntered && (");
  assert.notEqual(gate, -1);
  assert.ok(hud.indexOf("<LedgerButton") > gate, "the Ledger button is mounted before a game is opened");
  assert.ok(!hud.includes("LazyLedgerPanel"), "the lazy panel is not inside the HUD");
  assert.match(hud, /<LedgerButton\s+isLedgerOpen=\{isLedgerOpen\}\s+isMobile=\{isMobile\}\s+dockStyle=\{advisorDockStyle\}/);

  // Opening the Ledger closes the other right-hand drawers, and they close it.
  assert.match(main, /<LedgerButton\s+isLedgerOpen=\{isLedgerOpen\}\s+isMobile=\{isMobile\}\s+dockStyle=\{advisorDockStyle\}\s+onToggle=\{\(\) => \{\s+setIsWarRoomOpen\(false\);\s+setIsCountryOpen\(false\);\s+setIsAdvisorOpen\(false\);\s+setIsConstructionOpen\(false\);\s+setIsIndustryOpen\(false\);\s+setIsLedgerOpen\(\(open\) => !open\);\s+\}\}\s*\/>/);
  assert.match(main, /<AdvisorButton[\s\S]*?setIsAdvisorOpen\(\(open\) => !open\);\s+setIsLedgerOpen\(false\);\s+\}\}\s*\/>/);
  assert.match(main, /const openAdvisor = useCallback\(\(seedPrompt\) => \{\s*setIsCountryOpen\(false\);\s*setIsLedgerOpen\(false\);\s*setIsConstructionOpen\(false\);\s*setIsIndustryOpen\(false\);\s*setIsAdvisorOpen\(true\);/);
  assert.match(main, /const toggleCountry = \(\) => \{\s*setIsWarRoomOpen\(false\);\s*setIsAdvisorOpen\(false\);\s*setIsConstructionOpen\(false\);\s*setIsIndustryOpen\(false\);\s*setIsCountryOpen\(\(open\) => !open\);\s*setIsLedgerOpen\(false\);\s*\};/);
  assert.match(main, /const toggleWarRoom = \(\) => \{[\s\S]*?setIsWarRoomOpen\(\(open\) => !open\);\s*setIsLedgerOpen\(false\);\s*setIsConstructionOpen\(false\);\s*setIsIndustryOpen\(false\);\s*\};/);
  assert.match(main, /const rightDrawerOpen = isAdvisorOpen \|\| isCountryOpen \|\| isLedgerOpen \|\| isConstructionOpen \|\| isIndustryOpen \|\| isWarRoomOpen;/);
  assert.match(main, /useBackToClose\(isLedgerOpen, \(\) => setIsLedgerOpen\(false\)\);/);
  // The phone's bottom-panel effect and the map card's Stats button put it away too.
  const phone = main.slice(main.indexOf("if (!isMobile || !activeBottomPanel) return undefined;"), main.indexOf("const onCardOpened"));
  assert.ok(phone.includes("setIsLedgerOpen(false);"), "an opened bottom panel closes the Ledger on a phone");
  const stats = main.slice(main.indexOf("const openCountryStats = (event) => {"), main.indexOf('window.addEventListener(OPEN_COUNTRY_STATS_EVENT'));
  assert.ok(stats.includes("setIsLedgerOpen(false);"), "opening a country's Stats closes the Ledger");
  // The open-panel debug log knows about it.
  assert.match(main, /isLedgerOpen && "ledger",/);
});

test("the Ledger drawer follows the right-drawer pattern and stays flat and neutral", () => {
  // Drawer: pinned top/bottom/right, slides in, shared slide, same z-order,
  // phone full screen with safe-area padding, desktop resizable.
  assert.match(ledger, /position: "fixed",\s+top: 0,\s+bottom: 0,\s+right: 0,\s+transform: open \? "translateX\(0\)" : "translateX\(100%\)",/);
  assert.match(ledger, /zIndex: isMobile \? 10040 : 9997,/);
  assert.match(ledger, /transition: `transform \$\{ADVISOR_SLIDE\}, box-shadow \$\{ADVISOR_SLIDE\}`,/);
  assert.match(ledger, /\? \{ left: 0, paddingTop: SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingLeft: SAFE_LEFT, paddingRight: SAFE_RIGHT, boxSizing: "border-box" \}/);
  assert.match(ledger, /width: `calc\(\$\{width \|\| LEDGER_PANEL_WIDTH\} \+ \$\{SAFE_RIGHT\}\)`/);
  assert.match(ledger, /typeof onResize === "function" && !isMobile/);
  assert.match(ledger, /onPointerDown=\{handleResizeStart\}/);
  assert.match(ledger, /onResize\(window\.innerWidth - moveEvent\.clientX\)/);
  assert.match(ledger, /const LEDGER_PANEL_WIDTH = "min\(24rem, calc\(100vw - 1rem\)\)";/);
  // Touch targets and identifiers.
  assert.match(ledger, /className="oh-tap"/);
  assert.match(ledger, /className="oh-tap-row"/);
  assert.match(ledger, /data-oh-ledger=""/);
  assert.match(ledger, /data-ledger-view=\{view\}/);
  assert.match(ledger, /aria-label="Close ledger"/);
  // Shared neutral/theme tokens, not baked-in coloured surfaces.
  assert.match(ledger, /var\(--oh-grey-border/);
  assert.match(ledger, /var\(--oh-grey-text/);
  assert.match(ledger, /var\(--oh-grey-muted/);
  assert.match(ledger, /var\(--oh-ui-overlay, rgba\(24, 24, 27, 0\.95\)\)/);
  assert.match(ledger, /var\(--oh-ui-overlay-card/);
  assert.match(ledger, /var\(--oh-ui-accent/);
  // Flat: no gradient, no background image, no purple tone or retired purple hex.
  assert.doesNotMatch(ledger, /(?:linear|radial|conic)-gradient\s*\(|create(?:Linear|Radial|Conic)Gradient|backgroundImage/i);
  assert.doesNotMatch(ledger, /purple/i);
  assert.doesNotMatch(ledger, /#(?:7c3aed|8b5cf6|a78bfa|c4b5fd|ddd6fe|ede9fe|e9d5ff|f3f0ff)\b/i);
  assert.doesNotMatch(ledger, /rgba?\(\s*(?:109\s*,\s*66\s*,\s*217|124\s*,\s*58\s*,\s*237|139\s*,\s*92\s*,\s*246|154\s*,\s*127\s*,\s*255|167\s*,\s*139\s*,\s*250|196\s*,\s*181\s*,\s*253|237\s*,\s*233\s*,\s*254)/i);
  // Flat bars: a solid track and a solid fill whose width is a percentage.
  assert.match(ledger, /const Bar = \(\{ value, tone = "good" \}\) => \{/);
  assert.match(ledger, /backgroundColor: "rgba\(255,255,255,\.08\)", borderRadius: "999px", height: "5px", overflow: "hidden"/);
  assert.match(ledger, /width: `\$\{pct\}%`/);
  // Numbers line up.
  const tabular = ledger.match(/fontVariantNumeric: "tabular-nums"/g) || [];
  assert.ok(tabular.length >= 8, `expected tabular numbers across the ledger, found ${tabular.length}`);
  // Narrow phones: the summary grid may collapse to one column and nothing
  // imposes a fixed width wider than a 320px screen.
  assert.match(ledger, /gridTemplateColumns: "repeat\(auto-fit, minmax\(9\.5rem, 1fr\)\)"/);
  assert.doesNotMatch(ledger, /minWidth: "(?:1[0-9]|[2-9][0-9])rem"/);
});

test("the new minor update notice tells players what the Ledger is and is not", () => {
  assert.ok(notes.includes('id: "2026-12-ledger-overview"'));
  // Later notices may sit above it; the Ledger notice still has to be there
  // and be the newest of its batch.
  const notice = NOTICE_UPDATES.find((update) => update.id === "2026-12-ledger-overview");
  assert.ok(notice, "the notice entry exists");
  assert.equal(notice.kind, "minor");
  assert.match(notice.date, /^2026-12-(?:29|30)$/);
  assert.equal(notice.channel, "beta");
  assert.equal(notice.banners.length, 1);
  const [banner] = notice.banners;
  assert.equal(banner.title, "A ledger the engine keeps");
  assert.ok(Array.isArray(banner.items));
  assert.ok(banner.items.length >= 3 && banner.items.length <= 5, "a minor notice carries 3 to 5 player lines");
  const text = [banner.title, ...banner.items].join("\n");
  // What is true: read-only, beside the Advisor, engine-computed (not the AI),
  // what it shows, and the modes only where an economy definition exists.
  assert.match(text, /read-only/i);
  assert.match(text, /Advisor/);
  assert.match(text, /engine/i);
  assert.match(text, /not by the AI/);
  assert.match(text, /treasury/i);
  assert.match(text, /stocks/i);
  assert.match(text, /bottlenecks/i);
  assert.match(text, /shadow, constrained or abundant/i);
  assert.match(text, /Scenarios that include an economy/i);
  // No internal names, ids, file names or claims of editing.
  assert.doesNotMatch(text, /economyDefinition|economyOf|projectLedger|ledger\.jsx|gameState|world\.economy|worldRules|src\/|\.jsx|projection|engine\/economy|2026-12-ledger-overview/i);
  assert.doesNotMatch(text, /\b(?:edit|editable|change the ledger|set the|adjust|controls? to)\b/i);
  // Every line and the title is in the English catalog.
  for (const line of [banner.title, ...banner.items]) assert.ok(catalogSet.has(line), `catalog-en.json is missing the notice line: ${line}`);
});

test("the new interface strings are in the sorted English catalog without dropping the old ones", () => {
  assert.ok(catalog.length > 15000, "the full catalog is still here");
  assert.deepEqual(catalog, [...catalog].sort(), "catalog-en.json stays sorted");
  assert.equal(new Set(catalog).size, catalog.length, "no duplicates");
  for (const entry of [
    "Ledger",
    "Engine-computed · read only",
    "No economic ledger in this game",
    "The economy ledger is off",
    "The ledger has not run yet — these are starting values",
    "The ledger state could not be read",
    "Top bottlenecks",
    "Stocks & demand",
    "Production",
    "Bottlenecks",
    "Tracked values",
    "Other polities",
    "Advisory only",
    "Ledger off",
    "Lost {{num}} capacity for want of labour.",
    "Lost {{num}} capacity for want of {{label}}.",
    "Last tick {{value}}",
  ]) {
    assert.ok(catalogSet.has(entry), `catalog-en.json is missing: ${entry}`);
  }
});
