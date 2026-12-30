/*! Open Megalomania — fork: Supply & Manpower drawer + operational overlay architecture tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/GameUI/supplyUi.test.js
//
// The Supply panel and the operational map layers are JSX and only render in a
// browser, so this file pins the contract they rely on from the source, the
// way the other drawer architecture tests do:
//   1. supply.jsx reads the live world from the units controller (and
//      re-subscribes), asks runtime/supply.js for every number, never writes
//      the world, and raises formations only through raiseUnit;
//   2. every evidence selector is present: data-supply-panel/stock/yield/
//      upkeep/net/manpower/shortfall/raised/unit/raise/overlay-toggle;
//   3. the panel explains an old save with no supply registry, shows the
//      yield breakdown, sources, contested regions, the formations table with
//      the "Combat ineffective" badge, and the raise form with a cost preview;
//   4. the overlay switch writes localStorage "oh:supply-overlay" and emits the
//      "oh:supply-overlay" window event that OperationalLayers.jsx listens to
//      (on by default), and the layers hide key settlements when it is off;
//   5. OperationalLayers.jsx draws the stable layer ids, honours frontsOn
//      (nothing while battlefields are on), uses the country labels beforeId
//      pattern, and is mounted in MapScene before Units;
//   6. main.jsx wires the lazy SupplyPanel, the Supply button above Industry
//      (data-oh-supply-button, title/aria "Supply & manpower"), its exclusive
//      drawer state, back-to-close and phone handling — without disturbing the
//      pinned right-drawer/HUD lines;
//   7. nothing here uses gradients or purple, and phone layouts reflow.
//
// The pure geometry (ZoC rings, engagement zones/contact, key settlements) is
// tested in src/Game/Map/operationalMapFeatures.test.js.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8");
const supply = read("./supply.jsx");
const main = read("./main.jsx");
const layers = read("../Map/OperationalLayers.jsx");
const mapScene = read("../Map/MapScene.jsx");
const features = read("../Map/operationalMapFeatures.js");
const panel = read("./AlliedAccessPanel.jsx");
const accessController = read("./alliedAccessController.js");

const stripComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const supplyCode = stripComments(supply);
const layersCode = stripComments(layers);
const mainCode = stripComments(main);
const panelCode = stripComments(panel);

test("supply.jsx reads the world from the units controller and the numbers from runtime/supply.js", () => {
  // The controller: the snapshot + its pub/sub, the player, the sync starter and raiseUnit.
  assert.match(supplyCode, /import \{\s*getPlayerCode,\s*getWorldSnapshot,\s*raiseUnit,\s*startUnitsSync,\s*subscribeUnits,\s*\} from "\.\.\/Map\/unitsController\.js";/);
  assert.match(supplyCode, /const \[world, setWorld\] = useState\(\(\) => \{[\s\S]*?getWorldSnapshot\(\) \?\? null/);
  assert.match(supplyCode, /const stop = startUnitsSync\(\);\s*const unsubscribe = subscribeUnits\(sync\);/);
  assert.match(supplyCode, /setWorld\(getWorldSnapshot\(\) \?\? null\)/);
  assert.match(supplyCode, /return \(\) => \{\s*unsubscribe\(\);\s*stop\(\);\s*\};/);
  assert.match(supplyCode, /const player = String\(getPlayerCode\(\) \|\| runtimeCountry \|\| ""\)\.trim\(\);/);
  // The pure rules: overview, refusal messages, raise cost, contested regions.
  assert.match(supplyCode, /import \{\s*SUPPLY_MESSAGES,\s*formationManpowerCost,\s*regionControlMap,\s*supplyOverview,\s*\} from "\.\.\/\.\.\/runtime\/supply\.js";/);
  assert.match(supplyCode, /const overview = supplyOverview\(world\);/);
  assert.match(supplyCode, /const cost = Number\(formationManpowerCost\(\{ echelon \}\)\);/);
  assert.match(supplyCode, /regionControlMap\(world\)/);
  // It never computes supply rules or writes the world itself.
  assert.doesNotMatch(supplyCode, /writeWorldState|mutateWorldState|readWorldState\(|saveGame|writeJson|tickSupply|advanceSupply|ensureSupplyState|raiseFormation\(/);
  assert.doesNotMatch(supplyCode, /fetch\(|XMLHttpRequest|sendMessage|callAI|runJsonTask/);
  // The one write is the controller's raiseUnit with the form's fields.
  assert.match(supplyCode, /const result = await raiseUnit\(\{ cityId: effectiveCityId, echelon, maneuverClass, name: chosenName \}\);/);
  assert.equal((supplyCode.match(/await raiseUnit\(/g) || []).length, 1, "only one raiseUnit call");
});

test("every required evidence selector exists: panel, figures, shortfall, formations, raise, raised and overlay toggle", () => {
  for (const selector of [
    "data-supply-panel",
    "data-supply-stock",
    "data-supply-yield",
    "data-supply-upkeep",
    "data-supply-net",
    "data-supply-manpower",
    "data-supply-shortfall",
    "data-supply-raised",
    "data-supply-unit",
    "data-supply-raise",
    "data-supply-overlay-toggle",
  ]) {
    assert.ok(supplyCode.includes(selector), `supply.jsx is missing ${selector}`);
  }
  // The panel root carries data-supply-panel plus a view state and the
  // data-oh-supply hook the other drawers use.
  assert.match(supplyCode, /className="oh-supply-drawer"\s+data-oh-supply=""\s+data-supply-panel=""\s+data-supply-view=\{view\}/);
  // The five figures are StatCards with the evidence attribute on the value itself.
  for (const [label, attr] of [
    ["Stock", "data-supply-stock"],
    ["Daily yield", "data-supply-yield"],
    ["Daily upkeep", "data-supply-upkeep"],
    ["Net per day", "data-supply-net"],
    ["Manpower", "data-supply-manpower"],
  ]) {
    assert.match(supplyCode, new RegExp(`label="${label}"\\s+valueAttr="${attr}"`), `${label} should carry ${attr}`);
  }
  assert.match(supplyCode, /label="Stock" valueAttr="data-supply-stock" value=\{`\$\{formatNumber\(stock\)\} \/ \$\{formatNumber\(cap\)\}`\}/);
  assert.match(supplyCode, /data-supply-shortfall=\{inShortfall \? "shortfall" : "ok"\}/);
  // Every formation row is keyed and labelled by its unit id.
  assert.match(supplyCode, /data-supply-unit=\{String\(unit\?\.id \?\? index\)\}/);
  assert.match(supplyCode, /data-supply-ineffective=\{ineffective \? "true" : "false"\}/);
  // The raise button, its cost preview and the success banner.
  assert.match(supplyCode, /data-supply-raise=""\s+disabled=\{raiseDisabled\}/);
  assert.match(supplyCode, /data-supply-raised=\{feedback\.raised \? \(feedback\.unitId \|\| "raised"\) : undefined\}/);
  assert.match(supplyCode, /data-supply-raise-cost=\{String\(raiseCost\)\}/);
  assert.match(supplyCode, /data-supply-raise-warning=""/);
  assert.match(supplyCode, /data-supply-overlay-toggle=""/);
});

test("the panel covers stock, yield breakdown, upkeep, net, manpower, shortfall, sources, readback and other powers", () => {
  // Summary figures.
  assert.match(supplyCode, /const stock = Number\(row\?\.stock\) \|\| 0;/);
  assert.match(supplyCode, /const cap = Number\(row\?\.cap\) \|\| 0;/);
  assert.match(supplyCode, /const net = Number\.isFinite\(Number\(row\?\.net\)\) \? Number\(row\.net\) : dailyYield - dailyUpkeep;/);
  assert.match(supplyCode, /const cityYield = Number\.isFinite\(Number\(row\?\.cityYield\)\)/);
  assert.match(supplyCode, /const facilityYield = Number\.isFinite\(Number\(row\?\.facilityYield\)\)/);
  assert.match(supplyCode, /const manpowerPool = Number\(row\?\.manpowerPool\) \|\| 0;/);
  assert.match(supplyCode, /const manpowerBase = Number\(row\?\.manpowerBase\) \|\| 0;/);
  assert.match(supplyCode, /value=\{formatSigned\(net\)\}/);
  // Shortfall: ratio from either field, a plain warning and a "holding" line.
  assert.match(supplyCode, /const shortfallRatioOf = \(row\) => \{[\s\S]*?row\?\.shortfallRatio !== undefined \? row\.shortfallRatio : row\?\.shortfall;/);
  assert.match(supplyCode, /const inShortfall = inShortfallOf\(row\);/);
  assert.match(supplyCode, /"Supply shortfall — formations are losing readiness\." : "Supplies are holding — no shortfall\."/);
  // Yield breakdown: cities + facilities + total.
  assert.match(supplyCode, /Daily yield breakdown/);
  assert.match(supplyCode, />Key settlements<\/span>\s*<span style=\{breakdownValueStyle\}>\+/);
  assert.match(supplyCode, />Facilities<\/span>\s*<span style=\{breakdownValueStyle\}>\+/);
  assert.match(supplyCode, /Total daily yield/);
  // Sources: controlled key settlements and facilities with their yields and
  // the ruling power, plus a contested-regions warning and the other powers.
  assert.match(supplyCode, /const cities = Array\.isArray\(row\?\.sources\?\.cities\) \? row\.sources\.cities : \[\];/);
  assert.match(supplyCode, /const facilities = Array\.isArray\(row\?\.sources\?\.facilities\) \? row\.sources\.facilities : \[\];/);
  assert.match(supplyCode, /data-supply-source=\{`city:/);
  assert.match(supplyCode, /data-supply-source=\{`facility:/);
  assert.match(supplyCode, /No controlled key settlements are paying in\./);
  assert.match(supplyCode, /No controlled facilities are paying in\./);
  // Stage 3 (spec §10.1.1 / R5): a contested region no longer stops every
  // payment. Each side keeps the key settlements and facilities it holds and
  // those still pay their holder; only region-wide control waits for one power
  // to hold every key. The card was updated to say exactly that (the old
  // "Contested regions pay nothing" wording described Stage 2 and would now
  // contradict the supply engine, which yields held cities to their controller).
  assert.match(supplyCode, />Contested regions<\/div>/);
  assert.match(supplyCode, /No single power holds every key settlement in a contested region, so region-wide control waits until one side takes them all\. Each side keeps the key settlements and facilities it holds — those still pay their holder:/);
  assert.match(supplyCode, /data-supply-contested-holders=""/);
  assert.match(supplyCode, /data-supply-contested-region=\{regionId\}/);
  // Control-aware source labels: contested key settlements and facilities say so.
  assert.match(supplyCode, /data-supply-control=\{cityContested \? "contested" : "controlled"\}/);
  assert.match(supplyCode, /data-supply-control=\{facilityContested \? "contested" : "controlled"\}/);
  assert.match(supplyCode, /data-supply-control-chip="contested"/);
  assert.match(supplyCode, /const otherRows = polities\.filter\(\(entry\) => entry !== row\);/);
  assert.match(supplyCode, /data-supply-other=\{String\(other\?\.polity \?\? index\)\}/);
  assert.match(supplyCode, /"Shortfall" : "Holding"/);
});

test("old saves and edge states get plain explanations: inactive, loading, error, empty, no own record", () => {
  assert.match(supplyCode, /data-supply-empty="inactive"[\s\S]*?Supply is not configured in this scenario[\s\S]*?This save has no key settlement registry\. It was made before supply existed, or the scenario does not use it — nothing runs short and no formation loses readiness\./);
  assert.match(supplyCode, /Formations still move and fight on the map\. There is simply no stock, yield or manpower to track here\./);
  assert.match(supplyCode, /data-supply-empty="loading"[\s\S]*?Opening supply/);
  assert.match(supplyCode, /data-supply-empty="error"[\s\S]*?Supply could not be read/);
  assert.match(supplyCode, /data-supply-empty="empty"[\s\S]*?No supply records yet/);
  assert.match(supplyCode, /No supply record for \$\{player\}; showing \$\{row\.polity\}\./);
  // supplyOverview null → inactive; a thrown overview is caught rather than crashing the drawer.
  assert.match(supplyCode, /const overview = supplyOverview\(world\);\s*return overview \? \{ state: "ready", overview \} : \{ state: "inactive", overview: null \};/);
  assert.match(supplyCode, /catch \(error\) \{\s*console\.error\("Failed to read the supply overview:", error\);\s*return \{ state: "error", overview: null \};/);
  // The fallback when the player's own record is missing still names whose books are shown.
  assert.match(supplyCode, /const row = ownRow \?\? polities\[0\] \?\? null;/);
  assert.match(supplyCode, /const showingOwn = Boolean\(row && ownRow\);/);
});

test("the formations table shows strength, readiness bar/percent, upkeep and state with the Combat ineffective badge", () => {
  assert.match(supplyCode, /const supplyStateOf = \(unit, inShortfall\) => \{[\s\S]*?if \(unit\?\.combatIneffective === true\) return \{ label: "Combat ineffective", tone: "bad" \};/);
  assert.match(supplyCode, /const readinessColorOf = \(unit\) => \{[\s\S]*?if \(value <= 60\) return "#f87171";/);
  assert.match(supplyCode, /const ineffective = unit\?\.combatIneffective === true \|\| \(unit\?\.combatIneffective === undefined && readiness <= 60\);/);
  assert.match(supplyCode, /<Pill tone=\{state\.tone\} data-supply-state=\{state\.tone\}>\{state\.label\}<\/Pill>/);
  assert.match(supplyCode, /"Combat ineffective"/);
  assert.match(supplyCode, /"Short supply"/);
  assert.match(supplyCode, /"Supplied"/);
  // The four columns: strength %, a bar plus %, upkeep per day.
  assert.match(supplyCode, /Strength <strong data-no-translate style=\{inlineValueStyle\}>\{formatPercent\(unit\?\.strength\)\}<\/strong>/);
  assert.match(supplyCode, /Readiness[\s\S]{0,420}width: `\$\{readiness\}%`[\s\S]{0,240}\{formatPercent\(readiness\)\}/);
  assert.match(supplyCode, /Upkeep <strong data-no-translate style=\{inlineValueStyle\}>\{formatNumber\(unit\?\.upkeepPerDay\)\}<\/strong>\/day/);
  // Readiness ≤ 60 is called out in the section header too.
  assert.match(supplyCode, /60% readiness or less is combat ineffective/);
  assert.match(supplyCode, /No formations are drawing supply yet\. Raise one below\./);
  // Type line comes from the shared echelon/manoeuvre vocabulary.
  assert.match(supplyCode, /import \{ ECHELONS, ECHELON_IDS, MANEUVER_CLASSES, echelonLabel, maneuverClassLabel \} from "\.\.\/\.\.\/runtime\/unitEchelons\.js";/);
  assert.match(supplyCode, /const formationTypeLine = \(unit\) => \{[\s\S]*?echelonLabel\(unit\?\.echelon\)[\s\S]*?maneuverClassLabel\(unit\?\.maneuverClass\)/);
});

test("the raise form uses echelons/classes/own cities, previews cost, and surfaces both success and refusal", () => {
  // The class list is the six raiseable classes, in the shared labels.
  assert.match(supplyCode, /const RAISE_CLASSES = Object\.freeze\(\["infantry", "irregular", "armour", "mechanized", "artillery", "garrison"\]\);/);
  assert.match(supplyCode, /ECHELON_IDS\.map\(\(id\) => \(/);
  assert.match(supplyCode, /RAISE_CLASSES\.map\(\(id\) => \(/);
  // City select: controlled sources first, then own-controlled key settlements.
  assert.match(supplyCode, /const raiseCities = useMemo\(\(\) => \{[\s\S]*?cities\.length > 0[\s\S]*?row\?\.keySettlements[\s\S]*?String\(entry\.controller \?\? ""\)\.toLowerCase\(\) === owner/);
  assert.match(supplyCode, /<label style=\{fieldStyle\}>\s*<span style=\{fieldLabelStyle\}>Echelon<\/span>/);
  assert.match(supplyCode, /<span style=\{fieldLabelStyle\}>Class<\/span>/);
  assert.match(supplyCode, /<span style=\{fieldLabelStyle\}>Key settlement<\/span>/);
  assert.match(supplyCode, /<span style=\{fieldLabelStyle\}>Name \(optional\)<\/span>/);
  assert.match(supplyCode, /placeholder="Optional name"/);
  assert.match(supplyCode, /Cost <strong data-supply-raise-cost=\{String\(raiseCost\)\} style=\{inlineValueStyle\}>\{formatNumber\(raiseCost\)\}<\/strong> manpower/);
  assert.match(supplyCode, /You have <strong data-supply-manpower-available="" style=\{inlineValueStyle\}>\{formatNumber\(manpowerPool\)\}<\/strong>/);
  assert.match(supplyCode, /Not enough manpower for this formation\./);
  assert.match(supplyCode, /No controlled key settlement to raise at\. Win or hold one first\./);
  assert.match(supplyCode, /\{busy \? "Raising…" : "Raise formation"\}/);
  // Refusals: controller error sentence, raw SUPPLY_MESSAGES key, or code;
  // then a plain fallback. Success shows the raised formation banner.
  assert.match(supplyCode, /if \(result\?\.ok\) \{/);
  assert.match(supplyCode, /setFeedback\(\{\s*tone: "ok",\s*raised: true,\s*unitId: String\(result\.unit\?\.id \|\| ""\),\s*text: `\$\{raisedName\} raised at \$\{cityName\} for \$\{formatNumber\(cost\)\} manpower\.`,?\s*\}\);/);
  assert.match(supplyCode, /const text = SUPPLY_MESSAGES\?\.\[rawError\] \|\| rawError \|\| SUPPLY_MESSAGES\?\.\[code\] \|\| "The formation could not be raised\. Try again\.";/);
  assert.match(supplyCode, /catch \(error\) \{[\s\S]*?"The formation could not be raised\. Try again\."/);
  // Busy guard against a double submit, and state refresh after the write.
  assert.match(supplyCode, /if \(busyRef\.current \|\| !canRaise\) return;/);
  assert.match(supplyCode, /finally \{\s*busyRef\.current = false;\s*setBusy\(false\);/);
});

test("the overlay toggle drives localStorage oh:supply-overlay and the window event; on by default", () => {
  assert.match(supplyCode, /const OVERLAY_STORAGE_KEY = "oh:supply-overlay";/);
  assert.match(supplyCode, /const OVERLAY_EVENT = "oh:supply-overlay";/);
  assert.match(supplyCode, /const readOverlayPref = \(\) => \{\s*try \{\s*return localStorage\.getItem\(OVERLAY_STORAGE_KEY\) !== "0";\s*\} catch \{\s*return true;\s*\}\s*\};/);
  assert.match(supplyCode, /const \[overlayOn, setOverlayOn\] = useState\(readOverlayPref\);/);
  assert.match(supplyCode, /localStorage\.setItem\(OVERLAY_STORAGE_KEY, next \? "1" : "0"\)/);
  assert.match(supplyCode, /window\.dispatchEvent\(new CustomEvent\(OVERLAY_EVENT, \{ detail: \{ visible: next \} \}\)\)/);
  assert.match(supplyCode, /Key settlements on the map, coloured by the controlling power\. Zones of control and ongoing engagements stay shown\./);

  // The layers listen to the same key and event, default on, and pass
  // showSettlements to the pure helper (so "off" empties only settlements).
  assert.match(layersCode, /const OVERLAY_STORAGE_KEY = "oh:supply-overlay";/);
  assert.match(layersCode, /const OVERLAY_EVENT = "oh:supply-overlay";/);
  assert.match(layersCode, /const readOverlayVisible = \(\) => \{\s*try \{\s*return localStorage\.getItem\(OVERLAY_STORAGE_KEY\) !== "0";/);
  assert.match(layersCode, /const \[showSettlements, setShowSettlements\] = useState\(readOverlayVisible\);/);
  assert.match(layersCode, /window\.addEventListener\(OVERLAY_EVENT, onOverlay\)/);
  assert.match(layersCode, /detail\.visible/);
  // Stage 3: the overlay builds settlements, capturable sites, capture jobs and
  // allied-access badges in one call; civilians keeps the key-settlement switch
  // through showSettlements (forced on in Capture target mode) and always asks
  // for the capturable sites so the layer can filter them for the mode.
  assert.match(layersCode, /operationalOverlayFeatures\(world, \{\s*showSettlements: showSettlements \|\| captureMode,\s*showSites: true,\s*\}\)/);
  assert.match(layersCode, /window\.addEventListener\("storage", onStorage\)/);
});

test("OperationalLayers draws the stable layer/source ids, hides when fronts are on, and follows the labels/styledata pattern", () => {
  for (const source of ["operational-zoc-source", "operational-engage-source", "operational-settlement-source"]) {
    assert.ok(layersCode.includes(`id="${source}"`), `missing source ${source}`);
  }
  for (const layerId of [
    "operational-zoc-fill",
    "operational-zoc-line",
    "operational-engagement-fill",
    "operational-engagement-zone",
    "operational-contact-points",
    "operational-contact-labels",
    "operational-settlements",
    "operational-settlement-labels",
  ]) {
    assert.ok(layersCode.includes(`id="${layerId}"`), `missing layer ${layerId}`);
  }
  // The evidence ids from the contract are the layers themselves, not just filters.
  assert.match(layersCode, /id="operational-zoc-fill"[\s\S]{0,160}type="fill"/);
  assert.match(layersCode, /id="operational-zoc-line"[\s\S]{0,160}type="line"/);
  assert.match(layersCode, /id="operational-engagement-zone"[\s\S]{0,220}type="line"[\s\S]{0,160}filter=\{\["==", \["get", "kind"\], "zone"\]\}/);
  assert.match(layersCode, /id="operational-contact-points"[\s\S]{0,180}type="circle"[\s\S]{0,160}filter=\{\["==", \["get", "kind"\], "contact"\]\}/);
  assert.match(layersCode, /id="operational-settlements"[\s\S]{0,160}type="circle"/);
  // ZoC rings are owner-coloured, red in contact; settlements are coloured by controller.
  assert.match(layersCode, /const inContactColor = \["case", \["==", \["get", "inContact"\], true\], "#f87171", \["get", "rgb"\]\];/);
  assert.match(layersCode, /"circle-color": \["get", "rgb"\]/);
  assert.match(layersCode, /feature\.properties\.controller \|\| feature\.properties\.owner \|\| feature\.properties\.ownerCode/);

  // Hidden while battlefields are on, and reactive to feature changes.
  assert.match(layersCode, /import \{ frontsOn \} from "\.\.\/AI\/frontsGate\.js";/);
  assert.match(layersCode, /useActiveFeatures\(\);\s*const battlefieldsOn = frontsOn\(\);/);
  assert.match(layersCode, /if \(battlefieldsOn \|\| !world\) return null;/);
  // Only the key settlements switch off: the layer data are the three overlay collections.
  assert.match(layersCode, /data=\{overlay\.zoc\}/);
  assert.match(layersCode, /data=\{overlay\.engagements\}/);
  assert.match(layersCode, /data=\{overlay\.settlements\}/);

  // Labels: wait for country-curved-labels, then place every layer beneath it;
  // re-check on styledata (the Units.jsx pattern).
  assert.match(layersCode, /const \[labelsReady, setLabelsReady\] = useState\(false\);/);
  assert.match(layersCode, /mapInstance\.getLayer\?\.\("country-curved-labels"\)/);
  assert.match(layersCode, /mapInstance\.on\("styledata", check\)/);
  assert.match(layersCode, /const labelBeforeId = labelsReady \? "country-curved-labels" : undefined;/);
  const beforeIdCount = (layersCode.match(/beforeId=\{labelBeforeId\}/g) || []).length;
  assert.ok(beforeIdCount >= 8, `every layer should take beforeId={labelBeforeId}, found ${beforeIdCount}`);

  // Reads the controller's snapshot and never writes.
  assert.match(layersCode, /getWorldSnapshot, startUnitsSync, subscribeUnits/);
  assert.match(layersCode, /setWorld\(getWorldSnapshot\(\) \?\? null\)/);
  assert.doesNotMatch(layersCode, /writeWorldState|mutateWorldState|readWorldState\(|saveGame|writeJson/);
  assert.doesNotMatch(layersCode, /fetch\(|XMLHttpRequest/);
});

test("MapScene mounts OperationalLayers before Units, and the overlay mounts in the scene", () => {
  assert.match(mapScene, /import OperationalLayers from "\.\/OperationalLayers\.jsx";/);
  const sceneFrom = mapScene.indexOf("<FrontWeatherLayers />");
  const overlayAt = mapScene.indexOf("<OperationalLayers />");
  const unitsAt = mapScene.indexOf("<Units />");
  assert.ok(sceneFrom > 0 && overlayAt > sceneFrom, "OperationalLayers is in the scene after the weather/front layers");
  assert.ok(unitsAt > overlayAt, "OperationalLayers is mounted before Units");
  // The pure helper is the only source of geometry; the layer file does not
  // build rings itself.
  assert.doesNotMatch(layersCode, /mapRing\(|worldMeasureOf\(/);
  // Stage 3 signature: sites (capturable places) and access badges join the
  // Stage 1/2 collections; both switches default on.
  assert.match(features, /export const operationalOverlayFeatures = \(world, \{ measure, showSettlements = true, showSites = true \} = \{\}\) => \{/);
});

test("main.jsx wires the Supply panel lazily, the HUD button above Industry, and the exclusive drawer state", () => {
  // Lazy panel.
  assert.match(mainCode, /const LazySupplyPanel = lazy\(\(\) =>\s*import\("\.\/supply\.jsx"\)\.then\(\(module\) => \(\{ default: module\.SupplyPanel \}\)\),?\s*\);/);
  // State + load-on-first-open.
  assert.match(mainCode, /const \[isSupplyOpen, setIsSupplyOpen\] = useState\(false\);/);
  assert.match(mainCode, /const \[shouldLoadSupply, setShouldLoadSupply\] = useState\(false\);/);
  assert.match(mainCode, /useEffect\(\(\) => \{\s*if \(isSupplyOpen\) setShouldLoadSupply\(true\);\s*\}, \[isSupplyOpen\]\);/);
  // Rendered outside the HUD, with the drawer props the other right-hand panels take.
  const hudFrom = mainCode.indexOf('<div data-oh-hud="" style={hudStyle}>');
  assert.notEqual(hudFrom, -1);
  const hud = mainCode.slice(hudFrom, mainCode.indexOf("\n      </div>", hudFrom));
  assert.ok(!hud.includes("LazySupplyPanel"), "the lazy Supply panel is not inside the HUD");
  assert.match(mainCode, /<Suspense fallback=\{null\}>\s*\{shouldLoadSupply && \(\s*<LazySupplyPanel\s+open=\{supplyDrawerOpen\}\s+onClose=\{\(\) => setIsSupplyOpen\(false\)\}\s+width=\{advisorCssWidth\}\s+onResize=\{handleAdvisorResize\}\s+onResizeEnd=\{handleAdvisorResizeEnd\}\s*\/>\s*\)\}\s*<\/Suspense>/);

  // HUD button: title/aria "Supply & manpower", pressed state, themed, data hook.
  assert.match(mainCode, /const SupplyButton = \(\{ isSupplyOpen, isMobile, dockStyle, onToggle \}\) => \(/);
  assert.match(mainCode, /title="Supply & manpower"[\s\S]{0,120}aria-label="Supply & manpower"[\s\S]{0,120}aria-pressed=\{isSupplyOpen\}[\s\S]{0,160}data-oh-theme-hud=""[\s\S]{0,80}data-oh-supply-button=""/);
  // Above Industry: 24.8rem desktop (Industry's 20.4rem + 4rem) and 17.6rem
  // on a phone (Industry's 14.1rem + 3.2rem); pressed style like the others.
  assert.match(mainCode, /bottom: `calc\(\$\{isMobile \? "17\.6rem" : "24\.8rem"\} \+ \$\{SAFE_BOTTOM\}\)`,/);
  assert.match(mainCode, /aria-pressed=\{isSupplyOpen\}\s+data-oh-theme-hud=""\s+data-oh-supply-button=""/);
  assert.match(mainCode, /background: isSupplyOpen\s+\? "var\(--oh-ui-glass-active, rgba\(255,255,255,0\.085\)\)"\s+: "var\(--oh-ui-glass-pill, rgba\(35,35,39,0\.53\)\)",/);
  assert.match(mainCode, /const SupplyDockIcon = \(\) => \(/);
  assert.match(mainCode, /<SupplyDockIcon \/>/);
  assert.ok(hud.indexOf("<SupplyButton") > hud.indexOf("<IndustryButton"), "Supply sits above Industry in the HUD stack");
  assert.ok(hud.indexOf("<SupplyButton") > hud.indexOf("<ConstructionButton"), "Supply sits above Construction");
  assert.match(hud, /<SupplyButton\s+isSupplyOpen=\{supplyDrawerOpen\}\s+isMobile=\{isMobile\}\s+dockStyle=\{advisorDockStyle\}/);
  // Pressing Supply closes every other right-hand drawer and toggles its own state.
  assert.match(mainCode, /<SupplyButton\s+isSupplyOpen=\{supplyDrawerOpen\}\s+isMobile=\{isMobile\}\s+dockStyle=\{advisorDockStyle\}\s+onToggle=\{\(\) => \{\s+setIsWarRoomOpen\(false\);\s+setIsCountryOpen\(false\);\s+setIsAdvisorOpen\(false\);\s+setIsLedgerOpen\(false\);\s+setIsConstructionOpen\(false\);\s+setIsIndustryOpen\(false\);\s+setIsSupplyOpen\(\(open\) => !open\);\s+\}\}\s*\/>/);

  // Exclusivity the other way: the pinned rightDrawerOpen line is untouched,
  // supplyDrawerOpen yields to it, and its flag clears when another drawer opens.
  assert.match(mainCode, /const rightDrawerOpen = isAdvisorOpen \|\| isCountryOpen \|\| isLedgerOpen \|\| isConstructionOpen \|\| isIndustryOpen \|\| isWarRoomOpen;/);
  assert.match(mainCode, /const supplyDrawerOpen = isSupplyOpen && !rightDrawerOpen;/);
  assert.match(mainCode, /const anyRightDrawerOpen = rightDrawerOpen \|\| supplyDrawerOpen;/);
  assert.match(mainCode, /useEffect\(\(\) => \{\s*if \(isSupplyOpen && rightDrawerOpen\) setIsSupplyOpen\(false\);\s*\}, \[isSupplyOpen, rightDrawerOpen\]\);/);
  // The HUD beside the drawer and the diplomacy safe offset follow any right drawer.
  assert.match(mainCode, /transform: anyRightDrawerOpen \? "none" : `translateX\(\$\{advisorCssWidth\}\)`,/);
  assert.match(mainCode, /const rightDrawerSafeOffset = anyRightDrawerOpen && !isMobile/);
  // Back closes it on a phone; the other drawer openers/handlers still exist around it.
  assert.match(mainCode, /useBackToClose\(isSupplyOpen, \(\) => setIsSupplyOpen\(false\)\);/);
  // A phone's bottom panel closes the supply drawer too.
  const phone = mainCode.slice(mainCode.indexOf("if (!isMobile || !activeBottomPanel) return undefined;"), mainCode.indexOf("const onCardOpened"));
  assert.ok(phone.includes("setIsSupplyOpen(false);"), "an opened bottom panel closes Supply on a phone");
  // Opening the Advisor (the one pinned opener that has room for it) closes Supply.
  assert.match(mainCode, /const openAdvisor = useCallback\(\(seedPrompt\) => \{[\s\S]*?setIsIndustryOpen\(false\);\s*setIsAdvisorOpen\(true\);\s*setIsSupplyOpen\(false\);/);
  // Supply's own onToggle is the only place it is set from a button; the
  // pinned toggle handlers for the other drawers are left as they were.
  assert.match(mainCode, /const toggleCountry = \(\) => \{\s*setIsWarRoomOpen\(false\);\s*setIsAdvisorOpen\(false\);\s*setIsConstructionOpen\(false\);\s*setIsIndustryOpen\(false\);\s*setIsCountryOpen\(\(open\) => !open\);\s*setIsLedgerOpen\(false\);\s*\};/);
  assert.match(mainCode, /const toggleWarRoom = \(\) => \{[\s\S]*?setIsWarRoomOpen\(\(open\) => !open\);\s*setIsLedgerOpen\(false\);\s*setIsConstructionOpen\(false\);\s*setIsIndustryOpen\(false\);\s*\};/);
  // A construction request from a map card hands the edge over via rightDrawerOpen.
  assert.match(mainCode, /useEffect\(\(\) => onConstructionRequest\(\(request\) => \{\s*setConstructionRequest\(request\);\s*setShouldLoadConstruction\(true\);\s*setIsWarRoomOpen\(false\);\s*setIsCountryOpen\(false\);\s*setIsAdvisorOpen\(false\);\s*setIsLedgerOpen\(false\);\s*setIsIndustryOpen\(false\);\s*setIsConstructionOpen\(true\);\s*\}\), \[\]\);/);
});

test("phone layouts reflow: the drawer fills the screen, cards and fields wrap, safe areas respected", () => {
  assert.match(supplyCode, /import \{ useIsMobile \} from "\.\.\/\.\.\/runtime\/useIsMobile\.js";/);
  assert.match(supplyCode, /import \{ SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP \} from "\.\.\/\.\.\/runtime\/mobileUi\.js";/);
  assert.match(supplyCode, /\{ left: 0, paddingTop: SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingLeft: SAFE_LEFT, paddingRight: SAFE_RIGHT, boxSizing: "border-box" \}/);
  assert.match(supplyCode, /zIndex: isMobile \? 10040 : 9997,/);
  // Full-height fixed drawer with a scrollable body.
  assert.match(supplyCode, /position: "fixed",\s*top: 0,\s*bottom: 0,\s*right: 0,/);
  assert.match(supplyCode, /overflowY: "auto", overflowX: "hidden"/);
  // Summary cards and form fields reflow by auto-fit rather than fixed columns.
  assert.match(supplyCode, /gridTemplateColumns: "repeat\(auto-fit, minmax\(7\.2rem, 1fr\)\)"/);
  assert.match(supplyCode, /gridTemplateColumns: "repeat\(auto-fit, minmax\(7\.4rem, 1fr\)\)"/);
  // Formation rows wrap their stat line and never fix a wide min-width.
  assert.match(supplyCode, /flexWrap: "wrap"/);
  assert.doesNotMatch(supplyCode, /minWidth: "\d{3,}px"/);
  // Resize handle is desktop-only, as the other drawers'.
  assert.match(supplyCode, /\{typeof onResize === "function" && !isMobile && \(/);
});

test("no gradients and no purple anywhere in the new supply/overlay UI", () => {
  for (const [name, source] of [["supply.jsx", supply], ["AlliedAccessPanel.jsx", panel], ["alliedAccessController.js", accessController], ["OperationalLayers.jsx", layers], ["operationalMapFeatures.js", features], ["operationalMapFeatures.test.js", read("../Map/operationalMapFeatures.test.js")]]) {
    assert.doesNotMatch(source, /linear-gradient|radial-gradient|conic-gradient|repeating-linear-gradient|repeating-radial-gradient/i, `${name} uses a gradient`);
    assert.doesNotMatch(source, /\bpurple\b|\bviolet\b|\bmagenta\b|#(?:a855f7|8b5cf6|9333ea|7c3aed|6d28d9|c084fc|d8b4fe|e9d5ff)/i, `${name} uses purple`);
  }
});

// ---- Stage 3: allied logistics access and control-aware supply ---------------

test("the Allied access panel offers a friendly-only grant form, active grants and revoke with the evidence hooks", () => {
  // The panel reads the rules and the controller, never the world writer.
  assert.match(panelCode, /import \{ LOGISTICS_ACCESS_MESSAGES, LOGISTICS_ACCESS_SCOPES, describeAccessScopes \} from "\.\.\/\.\.\/runtime\/logisticsAccess\.js";/);
  assert.match(panelCode, /import \{ accessErrorMessage, getAccessSnapshot, grantAccess, revokeAccess \} from "\.\/alliedAccessController\.js";/);
  assert.doesNotMatch(panelCode, /writeWorldState|mutateWorldState|readWorldState\(|fetch\(|XMLHttpRequest|localStorage/);

  // Evidence hooks from the contract: root, form, grant, revoke and status.
  for (const hook of [
    "data-allied-access",
    "data-access-grant",
    "data-access-revoke",
    "data-access-status",
    "data-access-grantee",
    "data-access-scope",
    "data-access-share",
    "data-access-targets",
    "data-access-grant-row",
    "data-access-received-row",
  ]) {
    assert.ok(panelCode.includes(hook), `AlliedAccessPanel.jsx is missing ${hook}`);
  }
  assert.match(panelCode, /<section style=\{sectionStyle\} data-allied-access="" data-allied-access-player=\{snapshot\.player \|\| ""\} data-allied-access-ready=\{ready \? "true" : "false"\}>/);
  assert.match(panelCode, /data-access-grant-row=\{grant\.id\}/);
  assert.match(panelCode, /data-access-received-row=\{grant\.id\}/);
  assert.match(panelCode, /data-access-revoke=\{grant\.id\}/);
  assert.match(panelCode, /data-access-grant=""\s+disabled=\{!canGrant\}/);
  assert.match(panelCode, /data-access-status=\{status\.tone\}/);
  assert.match(panelCode, /data-access-grantee=""/);
  assert.match(panelCode, /data-access-scope=\{scope\}/);
  assert.match(panelCode, /data-access-share=""/);
  assert.match(panelCode, /data-access-targets=""/);

  // The four scopes with player words; Supply controls the SP/day allowance.
  assert.match(panelCode, /const SCOPE_LABELS = Object\.freeze\(\{ ports: "Ports", airfields: "Airfields", depots: "Depots", supply: "Supply" \}\);/);
  assert.match(panelCode, /const chosenScopes = LOGISTICS_ACCESS_SCOPES\.filter\(\(scope\) => scopes\[scope\] === true\);/);
  assert.match(panelCode, /const supplyOn = scopes\.supply === true;/);
  assert.match(panelCode, /\{supplyOn && \(\s*<label style=\{fieldStyle\}>\s*<span style=\{fieldLabelStyle\}>Supply allowance \(SP\/day\)<\/span>/);
  assert.match(panelCode, /data-access-share=""[\s\S]{0,220}min="0"[\s\S]{0,80}max="500"/);
  assert.match(panelCode, /The most supply an ally may draw from your stock each day \(0–500\)\./);
  // Targets default to "all" and read "All ports and depots", never raw ids.
  assert.match(panelCode, /const ALL_TARGETS_LABEL = "All ports and depots";/);
  assert.match(panelCode, /<select data-access-targets="" value="all" onChange=\{\(\) => \{\}\} disabled=\{busy\} style=\{fieldControlStyle\}>\s*<option value="all">\{ALL_TARGETS_LABEL\}<\/option>/);
  assert.match(panelCode, /targets: "all",/);
  assert.match(panelCode, /export const targetsLabel = \(targets\) => \{/);
  assert.match(panelCode, /if \(targets === "all" \|\| !Array\.isArray\(targets\) \|\| targets\.length === 0\) return ALL_TARGETS_LABEL;/);

  // The grantee list only offers friendly polities; when there are none the
  // panel says so instead of showing a dead form.
  assert.match(panelCode, /const \{ ready, summary, candidates \} = snapshot;/);
  assert.match(panelCode, /const effectiveGrantee = candidates\.find\(\(name\) => fold\(name\) === fold\(grantee\)\) \?\? candidates\[0\] \?\? "";/);
  assert.match(panelCode, /\{candidates\.length === 0 \? \(\s*<p style=\{proseStyle\} data-access-no-allies="">\s*No allied or friendly country can receive access right now\. Access can only be granted to a power fighting on your side or bound to you by an active alliance or military-access agreement\./);
  assert.match(panelCode, /candidates\.map\(\(name\) => \(\s*<option key=\{name\} value=\{name\}>\{name\}<\/option>/);
  assert.match(panelCode, /const canGrant = ready && candidates\.length > 0 && chosenScopes\.length > 0 && !busy;/);

  // Grant carries the chosen ally, scopes, "all" targets and allowance to the
  // controller; revoke names the grant and the player; refusals use the
  // runtime's player-word messages and the local form checks.
  assert.match(panelCode, /const result = await grantAccess\(\{\s*grantee: effectiveGrantee,\s*scopes: chosenScopes,\s*targets: "all",\s*supplyShare: share,\s*actor: snapshot\.player,\s*\}\);/);
  assert.match(panelCode, /const result = await revokeAccess\(\{ grantId: grant\.id, actor: snapshot\.player \}\);/);
  assert.match(panelCode, /setStatus\(\{ tone: "error", text: accessErrorMessage\(result\) \}\);/);
  assert.match(panelCode, /LOGISTICS_ACCESS_MESSAGES\.badShare/);
  assert.match(panelCode, /LOGISTICS_ACCESS_MESSAGES\.noScopes/);
  assert.match(panelCode, /LOGISTICS_ACCESS_MESSAGES\.noGrantee/);
  assert.match(panelCode, /if \(busyRef\.current\) return;/);
  assert.match(panelCode, /`Access granted to \$\{effectiveGrantee\} — \$\{scopeText\}, up to \$\{formatNumber\(shareValue\)\} SP\/day\.`/);
  assert.match(panelCode, /`Access granted to \$\{effectiveGrantee\} — \$\{scopeText\}\.`/);
  assert.match(panelCode, /`Access for \$\{grant\.grantee\} revoked\.`/);

  // Lists: granted (with Revoke) and received (with scope indicators), names,
  // scopes, allowance and targets; empty states explain themselves.
  assert.match(panelCode, />Granted to allies<\/h4>/);
  assert.match(panelCode, />Received from allies<\/h4>/);
  assert.match(panelCode, /You have not granted logistics access to any ally\./);
  assert.match(panelCode, /No ally has granted you logistics access\./);
  assert.match(panelCode, /\{grant\.scopes\.includes\("supply"\) \? <span> · Up to \{formatNumber\(grant\.supplyShare\)\} SP\/day<\/span> : null\}/);
  assert.match(panelCode, /<span> · \{targetsLabel\(grant\.targets\)\}<\/span>/);
  assert.match(panelCode, /data-access-indicator=\{scope\}/);
  assert.match(panelCode, />\s*Revoke\s*<\/button>/);
  assert.match(panelCode, /\{busy \? "Saving…" : "Grant access"\}/);
  assert.match(panelCode, /Let an ally use your ports, airfields, depots and supply network without giving up control\./);
  // No raw scope ids or world fields leak into the visible copy; no gradients.
  assert.doesNotMatch(panelCode, /gradient/i);
  assert.doesNotMatch(panelCode, /data-access-grant="">\s*\{busy \? "Saving…" : "Grant access"\}/);
});

test("alliedAccessController writes through the canonical world writer and the pure rules, never its own fetch", () => {
  assert.match(accessController, /import \{ getPlayerCode, getWorldSnapshot, unitsLocked \} from "\.\.\/Map\/unitsController\.js";/);
  assert.match(accessController, /import \{ TURN_RUNNING_NOTE \} from "\.\.\/AI\/simulationStatus\.js";/);
  assert.match(accessController, /import \{ mutateWorldState \} from "\.\.\/\.\.\/runtime\/gameState\.js";/);
  assert.match(accessController, /import \{\s*LOGISTICS_ACCESS_MESSAGES,\s*activeLogisticsGrants,\s*friendlyPolitiesFor,\s*grantLogisticsAccess,\s*logisticsAccessSummary,\s*revokeLogisticsAccess,\s*\} from "\.\.\/\.\.\/runtime\/logisticsAccess\.js";/);
  assert.match(accessController, /export const subscribeAccess = \(fn\) => \{/);
  assert.match(accessController, /export const getAccessSnapshot = \(world = null, player = ""\) => \{/);
  assert.match(accessController, /export const accessErrorMessage = \(result\) => \{/);
  assert.match(accessController, /export const grantAccess = async \(\{/);
  assert.match(accessController, /export const revokeAccess = async \(\{/);
  // Snapshot gives the panel summary, active grants and friendly candidates.
  assert.match(accessController, /summary: logisticsAccessSummary\(current, me\),\s*active: activeLogisticsGrants\(current\),\s*candidates: friendlyPolitiesFor\(current, me\),/);
  // Both writes go through mutateWorldState and refuse to write on a rule refusal.
  assert.equal((accessController.match(/await mutateWorldState\(\(world\) => \{/g) || []).length, 2, "grant and revoke are the only two writes");
  assert.match(accessController, /outcome = grantLogisticsAccess\(world, \{\s*grantor,\s*grantee: clean\(grantee\),\s*scopes: Array\.isArray\(scopes\) \? scopes : \[\],\s*targets,\s*supplyShare,\s*terms: clean\(terms, 400\),\s*date: clean\(world\?\.currentDate, 40\),/);
  assert.match(accessController, /outcome = revokeLogisticsAccess\(world, \{\s*grantId: clean\(grantId, 120\),\s*actor: actorName,\s*date: clean\(world\?\.currentDate, 40\),\s*\}\);/);
  assert.match(accessController, /return outcome\?\.ok \? outcome\.world : null;/);
  assert.equal((accessController.match(/return outcome\?\.ok \? outcome\.world : null;/g) || []).length, 2);
  assert.match(accessController, /if \(!outcome\?\.ok\) return failure\(outcome\?\.error \|\| "grantFailed"\);/);
  // Mid-turn changes are refused like raiseUnit, so a landing turn cannot erase them.
  assert.equal((accessController.match(/if \(unitsLocked\(\)\) return failure\("locked", TURN_RUNNING_NOTE\);/g) || []).length, 2);
  // No alternate persistence or network path.
  assert.doesNotMatch(stripComments(accessController), /fetch\(|XMLHttpRequest|writeWorldState|readWorldState\(|writeJson|localStorage|Math\.random|Date\.now/);
  // The player is always the grantor/actor; only friendly candidates are offered.
  assert.match(accessController, /const grantor = clean\(actor\) \|\| clean\(getPlayerCode\(\)\);/);
  assert.match(accessController, /const actorName = clean\(actor\) \|\| clean\(getPlayerCode\(\)\);/);
});

test("the Supply drawer adds control-aware source labels, contested holders and the allied supply draw section", () => {
  // Imports: the panel, the pure access query and the region-control key names.
  assert.match(supplyCode, /import AlliedAccessPanel from "\.\/AlliedAccessPanel\.jsx";/);
  assert.match(supplyCode, /import \{ activeLogisticsGrants, describeAccessScopes \} from "\.\.\/\.\.\/runtime\/logisticsAccess\.js";/);
  assert.match(supplyCode, /import \{ keySettlementList \} from "\.\.\/\.\.\/runtime\/regionControl\.js";/);
  // The panel is rendered in the drawer body for supply, empty and inactive views.
  assert.equal((supplyCode.match(/<AlliedAccessPanel world=\{world\} player=\{player\} \/>/g) || []).length, 3);
  // Region control index and key names for contested labels/holders.
  assert.match(supplyCode, /const regionControlIndex = useMemo\(\(\) => \{/);
  assert.match(supplyCode, /const controlForRegion = \(regionId\) => \{/);
  assert.match(supplyCode, /for \(const key of keySettlementList\(world\)\) \{/);
  // Source rows say when their region is contested (cities and facilities).
  assert.match(supplyCode, /const cityContested = cityControl\?\.contested === true;/);
  assert.match(supplyCode, /const facilityContested = facilityControl\?\.contested === true;/);
  assert.match(supplyCode, /data-supply-control=\{cityContested \? "contested" : "controlled"\}/);
  assert.match(supplyCode, /data-supply-control=\{facilityContested \? "contested" : "controlled"\}/);
  assert.match(supplyCode, /data-supply-control-chip="contested"/);
  assert.match(supplyCode, /held in a contested region — it still pays the power that holds it/);
  assert.match(supplyCode, /operating for the power that holds it in a contested region/);
  // Contested card names each key settlement and its holder.
  assert.match(supplyCode, /data-supply-contested-holders=""/);
  assert.match(supplyCode, /data-supply-contested-region=\{regionId\}/);
  // Stage 3 copy: holders read "Region — Holder" (an em dash), not "held by".
  assert.match(supplyCode, /" — "/);
  // Allied supply draw/given rows: overview row first, raw state fallback,
  // object-map or array shapes, per grantor/grantee, with totals.
  assert.match(supplyCode, /const readSpEntries = \(raw, nameKeys = \["grantor", "grantee", "polity", "name"\]\) => \{/);
  assert.match(supplyCode, /const alliedDrawRows = readSpEntries\(row\?\.alliedDraw \?\? rowSupplyEntry\.alliedDraw, \["grantor"\]\);/);
  assert.match(supplyCode, /const alliedGivenRows = readSpEntries\(row\?\.alliedGiven \?\? rowSupplyEntry\.alliedGiven, \["grantee"\]\);/);
  assert.match(supplyCode, /row\?\.alliedReceived \?\? rowSupplyEntry\.alliedReceived \?\? alliedDrawRows\.reduce/);
  assert.match(supplyCode, /data-supply-allied=""/);
  assert.match(supplyCode, />Allied supply draw<\/h3>/);
  assert.match(supplyCode, /data-supply-allied-draw=\{entry\.name\}/);
  assert.match(supplyCode, /data-supply-allied-given=\{entry\.name\}/);
  assert.match(supplyCode, /data-supply-allied-received=\{String\(alliedReceivedTotal\)\}/);
  assert.match(supplyCode, /data-supply-allied-giventotal=\{String\(alliedGivenTotal\)\}/);
  assert.match(supplyCode, /data-supply-allied-grant=\{grant\.id\}/);
  assert.match(supplyCode, /Supplied you/);
  assert.match(supplyCode, /You supplied them/);
  assert.match(supplyCode, /Allied supply drawn from this ally on the last skip/);
  assert.match(supplyCode, /Allied supply you gave this ally on the last skip/);
  assert.match(supplyCode, /No allied supply was drawn or given on the last time skip\./);
  // Active grants are listed with scopes and allowance.
  assert.match(supplyCode, /const allActiveGrants = useMemo\(\(\) => \{/);
  assert.match(supplyCode, /const grantScopeLine = \(grant\) => \{/);
  assert.match(supplyCode, /const ownGrants = allActiveGrants\.filter\(\(grant\) => foldKey\(grant\.grantor\) === foldKey\(row\?\.polity\)\);/);
  assert.match(supplyCode, /const receivedGrants = allActiveGrants\.filter\(\(grant\) => foldKey\(grant\.grantee\) === foldKey\(row\?\.polity\)\);/);
  assert.match(supplyCode, /Active access grants/);
  // The panel keeps phone reflow: auto-fit scope grid, wrapping rows, no fixed
  // wide min-widths, and the drawer still writes only through raiseUnit.
  assert.match(panelCode, /gridTemplateColumns: "repeat\(auto-fit, minmax\(6\.2rem, 1fr\)\)"/);
  assert.match(panelCode, /flexWrap: "wrap"/);
  assert.doesNotMatch(panelCode, /minWidth: "\d{3,}px"/);
  assert.equal((supplyCode.match(/await raiseUnit\(/g) || []).length, 1, "the panel's writes go through the controller, not the drawer");
});

test("the panel is lazy-loaded and never imported eagerly by main.jsx", () => {
  assert.doesNotMatch(mainCode, /^import .*supply\.jsx/m, "no static import of supply.jsx");
  assert.equal((mainCode.match(/import\("\.\/supply\.jsx"\)/g) || []).length, 1);
  // The button carries the stable HUD data hook and the game-opened gate keeps
  // it inside the game's own controls.
  assert.match(mainCode, /data-oh-supply-button=""/);
  const beforeGate = mainCode.slice(mainCode.indexOf("{gameEntered && ("), mainCode.indexOf("<AdvisorButton"));
  assert.ok(!beforeGate.includes("<SupplyButton"), "the Supply button only shows while a game is open");
  const afterGate = mainCode.slice(mainCode.indexOf("{gameEntered && ("), mainCode.indexOf("\n        )}", mainCode.indexOf("{gameEntered && (")));
  assert.ok(afterGate.includes("<SupplyButton"), "the Supply button is mounted with the game's controls");
  assert.ok(afterGate.includes("<IndustryButton"), "the Supply button sits in the same stack as Industry");
});
