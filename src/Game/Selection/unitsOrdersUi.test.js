/*! Open Megalomania — fork: Attack / Withdraw / Reinforce unit orders UI wiring tests, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/Selection/unitsOrdersUi.test.js
//
// Architecture tests for the Stage 1+2 orders UI (no jsdom in this repo; the
// UI tests read the JSX source the way mapOrdersUi.test.js does and the
// behaviour of the pure order helpers is covered by runtime tests and
// unitsController.test.js):
//   - unitsController exports getWorldSnapshot + attackUnit / withdrawUnit /
//     reinforceUnit / raiseUnit, adopts the whole world (supply / engagements /
//     keySettlements / wars), and passes a war confirmation back without writing;
//   - the unit card shows readiness + combat-ineffective badge, upkeep/day,
//     supply state, engaged/withdrawing badges, withdrawal cooldown and the
//     Move / Hold / Attack / Withdraw / Reinforce controls with data-unit-action;
//   - Attack arms the unit-attack mode; Nations.jsx turns the next click on a
//     formation into attackUnit and converts a needsWarConfirmation result into
//     the unit-attack-confirm mode;
//   - the war dialog carries data-war-confirm / data-war-confirm-yes /
//     data-war-confirm-no and says "This will open war with <owner>.";
//   - forces.jsx explains the unit-attack mode in its banner (desktop + touch).

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8");
const units = read("./Units.jsx");
const nations = read("../Map/Nations.jsx");
const forces = read("../GameUI/forces.jsx");
const controller = read("../Map/unitsController.js");

test("unitsController exposes the Stage 1+2 order actions and adopts the whole world snapshot", () => {
  // Controller signatures from the UI contract.
  assert.match(controller, /export const getWorldSnapshot = \(\) => worldSnapshot;/);
  assert.match(controller, /export const attackUnit = async \(unitId, targetUnitId, \{ confirm = false \} = \{\}\) => \{/);
  assert.match(controller, /export const withdrawUnit = async \(unitId\) => \{/);
  assert.match(controller, /export const reinforceUnit = async \(unitId, \{ amount = 100 \} = \{\}\) => \{/);
  assert.match(controller, /export const raiseUnit = async \(\{ cityId, echelon = "battalion", maneuverClass = "infantry", name = "" \} = \{\}\) => \{/);

  // Imported pure helpers (lead's unitMapOrders.js + supply-rules' supply.js).
  assert.match(controller, /import \{ applyUnitAttackOrder, applyUnitCaptureOrder, applyUnitWithdrawOrder \} from "\.\.\/\.\.\/runtime\/unitMapOrders\.js";/);
  assert.match(controller, /import \{ raiseFormation, reinforceFormation, SUPPLY_MESSAGES \} from "\.\.\/\.\.\/runtime\/supply\.js";/);

  // Every order goes through the canonical mutate write queue.
  assert.match(controller, /const saved = await mutateWorldState\(\(world\) => \{/);
  assert.match(controller, /if \(result\?\.needsWarConfirmation\) return result;/);
  assert.match(controller, /adoptWorldSnapshot\(saved\);/);
  assert.match(controller, /worldSnapshot = \{/);
  // The snapshot compares and keeps supply / engagements / keySettlements / wars
  // and the Stage 3 slices: capture jobs, region control, allied access grants
  // and the control-rights ledger. Old saves get empty containers.
  for (const slice of ["supply", "engagements", "keySettlements", "wars", "siteCaptures", "regionControl", "logisticsAccess", "controlRights"]) {
    assert.ok(controller.includes(`${slice}: sliceJson(`), `snapshot adoption compares ${slice}`);
  }
  for (const slice of ["siteCaptures", "regionControl", "logisticsAccess"]) {
    assert.ok(controller.includes(`${slice}:`), `the adopted snapshot carries ${slice}`);
  }
  // Attack passes confirm through to the pure helper; success reports warOpened.
  const attackBlock = controller.slice(controller.indexOf("export const attackUnit ="), controller.indexOf("// Break contact:"));
  assert.match(attackBlock, /applyUnitAttackOrder\(world, \{/);
  assert.match(attackBlock, /targetUnitId,/);
  assert.match(attackBlock, /player: playerCode,/);
  assert.match(attackBlock, /gameDate,/);
  assert.match(attackBlock, /round,/);
  assert.match(attackBlock, /confirmWar: Boolean\(confirm\),/);
  assert.match(controller, /\.\.\.\(result\.warOpened !== undefined \? \{ warOpened: result\.warOpened \} : \{\}\),/);
  // Capture mirrors Attack: pure applyUnitCaptureOrder, confirm passed through,
  // the target id and the same commit seam; success reports target/warOpened.
  const captureBlock = controller.slice(controller.indexOf("export const captureUnit ="), controller.indexOf("// Break contact:"));
  assert.match(captureBlock, /export const captureUnit = async \(unitId, targetId, \{ confirm = false \} = \{\}\) => \{/);
  assert.match(captureBlock, /if \(unitsLocked\(\)\) return \{ ok: false, error: TURN_RUNNING_NOTE \};/);
  assert.match(captureBlock, /return commitUnitOrder\(\(world\) => applyUnitCaptureOrder\(world, \{/);
  assert.match(captureBlock, /unitId,/);
  assert.match(captureBlock, /targetId,/);
  assert.match(captureBlock, /player: playerCode,/);
  assert.match(captureBlock, /gameDate,/);
  assert.match(captureBlock, /round,/);
  assert.match(captureBlock, /confirmWar: Boolean\(confirm\),/);
  assert.match(controller, /result = transform\(world\);/);
  assert.match(controller, /if \(result\?\.needsWarConfirmation\) return result;/);
  assert.match(controller, /\.\.\.\(result\.target !== undefined \? \{ target: result\.target \} : \{\}\),/);
  // Withdraw passes no destination and is direct.
  const withdrawBlock = controller.slice(controller.indexOf("export const withdrawUnit ="), controller.indexOf("// Bring a land formation back"));
  assert.match(withdrawBlock, /applyUnitWithdrawOrder\(world, \{/);
  assert.match(withdrawBlock, /unitId,\s*player: playerCode,\s*gameDate,\s*round,/);
  // Reinforce / raise sit on the canonical write and normalize supply refusals.
  const reinforceBlock = controller.slice(controller.indexOf("export const reinforceUnit ="), controller.indexOf("// Raise a new formation"));
  assert.match(reinforceBlock, /reinforceFormation\(world, \{\s*unitId,\s*player: playerCode,\s*amount,/);
  assert.match(reinforceBlock, /return normalizeSupplyFailure\(result\);/);
  const raiseBlock = controller.slice(controller.indexOf("export const raiseUnit ="));
  assert.match(raiseBlock, /raiseFormation\(world, \{\s*owner: playerCode,\s*player: playerCode,\s*cityId,\s*echelon,\s*maneuverClass,\s*name,\s*gameDate,\s*round,/);
  assert.match(raiseBlock, /return normalizeSupplyFailure\(result\);/);
  assert.match(controller, /const normalizeSupplyFailure = \(result\) => \{/);
  assert.match(controller, /SUPPLY_MESSAGES && Object\.prototype\.hasOwnProperty\.call\(SUPPLY_MESSAGES, raw\)/);
  // Existing Move / Hold flows still use the same commit seam.
  assert.match(controller, /export const moveUnit = async \(unitId, \{ lng, lat, targetLabel = "" \} = \{\}\) => \{\s*if \(unitsLocked\(\)\) return \{ ok: false, error: TURN_RUNNING_NOTE \};\s*return commitUnitOrder\(\(world\) => applyUnitMoveOrder\(world, \{/);
  assert.match(controller, /export const holdUnit = async \(unitId\) => \{\s*if \(unitsLocked\(\)\) return \{ ok: false, error: TURN_RUNNING_NOTE \};\s*return commitUnitOrder\(\(world\) => applyUnitHoldOrder\(world, \{ unitId, player: playerCode \}\)\);/);
  // Unit change detection covers the new supply/combat fields so the card and
  // overlays re-render after a readiness tick or cooldown decrement.
  for (const field of ["readiness", "supplyState", "upkeepPerDay", "withdrawCooldownHours", "posture", "committedTo"]) {
    assert.ok(controller.includes(`left.${field} !== right.${field}`), `sameUnits compares ${field}`);
  }
  // The empty-click hint lives beside the order messages so it is catalogued
  // with the rest of the player-facing order wording.
  assert.match(controller, /export const ATTACK_TARGET_ERROR = "Click an enemy land formation";/);
  assert.match(controller, /export const CAPTURE_TARGET_ERROR = "Click a hostile settlement or site";/);
  // Capture order fields survive change detection so the card re-renders.
  for (const field of ["targetKind", "targetOwner"]) {
    assert.ok(controller.includes(`left.${field} !== right.${field}`), `sameOrders compares ${field}`);
  }
});

test("the unit card shows readiness, upkeep, supply state, status badges and cooldown", () => {
  // Stable selectors for the card itself and its new readouts.
  assert.match(units, /data-unit-card=\{unit\.id\}/);
  // Readiness row: bar + NN%, badge at or below 60.
  assert.match(units, /const combatIneffective = readinessValue <= 60;/);
  assert.match(units, /data-unit-readiness=\{readinessValue\}/);
  assert.match(units, /<span>Readiness<\/span>/);
  assert.match(units, /\{Math\.round\(readinessValue\)\}%/);
  assert.match(units, /data-unit-badge="combat-ineffective"[\s\S]{0,900}?Combat ineffective/);
  // Engaged and withdrawing badges; Status row uses player words, not schema tokens.
  assert.match(units, /data-unit-badge="engaged"[\s\S]{0,900}?Engaged\s*<\/span>/);
  assert.match(units, /data-unit-badge="withdrawing"[\s\S]{0,900}?Withdrawing\s*<\/span>/);
  assert.match(units, /const STATUS_LABEL = \{[\s\S]{0,250}?engaged: "Engaged",[\s\S]{0,120}?withdrawing: "Withdrawing",[\s\S]{0,120}?routed: "Routing",/);
  assert.match(units, /<InfoRow label="Status">\{STATUS_LABEL\[statusToken\] \|\| unit\.status\}<\/InfoRow>/);
  assert.match(units, /const engaged = Boolean\(unit\.committedTo\) \|\| statusToken === "engaged";/);
  assert.match(units, /const withdrawingState = statusToken === "withdrawing" \|\| String\(unit\.posture \?\? ""\)\.toLowerCase\(\) === "withdrawing";/);
  // Engagement and the supply rows.
  assert.match(units, /\{unit\.committedTo && <InfoRow label="Engagement">In contact<\/InfoRow>\}/);
  assert.match(units, /<InfoRow label="Upkeep\/day" data-unit-upkeep=\{upkeepValue\}>\{`\$\{upkeepValue\} supply`\}<\/InfoRow>/);
  assert.match(units, /label="Supply state"\s+data-unit-supply=\{supplyState\}/);
  assert.match(units, /const SUPPLY_STATE_LABEL = \{\s*supplied: "Supplied",\s*shortfall: "Short supply",\s*ineffective: "Combat ineffective",\s*\};/);
  // Withdrawal cooldown note and the 1.5x-loss warning.
  assert.match(units, /const cooldownHours = Math\.max\(0, Number\(unit\.withdrawCooldownHours\) \|\| 0\);/);
  assert.match(units, /data-unit-note="cooldown"[\s\S]{0,200}?`Withdrawal cooldown: \$\{Math\.ceil\(cooldownHours\)\}h`/);
  assert.match(units, /data-unit-note="withdraw-warning"[\s\S]{0,200}?Breaks contact; 1\.5× losses; 12h cooldown\./);
  // Order wording for the new standing orders.
  assert.match(units, /if \(order\.kind === "withdraw"\) return "Withdrawing from contact";/);
  assert.match(units, /if \(order\.kind === "attack"\) \{[\s\S]{0,300}?return `Advancing to attack \$\{destination\} — about \$\{remaining\} km to go`;/);
});

test("the unit card offers Attack, Withdraw and Reinforce alongside Move and Hold, with block messages", () => {
  // All five controls are data-unit-action buttons inside the own-unit block.
  const ownStart = units.indexOf("{isOwn && (");
  const ownBlock = units.slice(ownStart, units.indexOf("document.body", ownStart));
  assert.ok(ownBlock.includes("data-unit-map-actions"));
  assert.match(ownBlock, /<ActionButton\s+label="Move"\s+action="move"\s+tone="primary"\s+disabled=\{turnRunning \|\| holding\}\s+onClick=\{beginMove\}\s*\/>/);
  assert.match(ownBlock, /<ActionButton\s+label=\{holding \? "Holding…" : "Hold position"\}\s+action="hold"\s+tone="neutral"\s+disabled=\{turnRunning \|\| holding \|\| disbanding\}\s+onClick=\{hold\}\s*\/>/);
  assert.match(ownBlock, /<ActionButton\s+label="Attack"\s+action="attack"\s+tone="danger"\s+disabled=\{turnRunning \|\| holding \|\| !canAttack\}\s+onClick=\{beginAttack\}\s*\/>/);
  assert.match(ownBlock, /<ActionButton\s+label="Withdraw"\s+action="withdraw"\s+tone="neutral"\s+disabled=\{turnRunning \|\| withdrawing \|\| withdrawBlocked !== ""\}\s+onClick=\{withdraw\}\s*\/>/);
  assert.match(ownBlock, /<ActionButton\s+label="Reinforce"\s+action="reinforce"\s+tone="neutral"\s+disabled=\{turnRunning \|\| reinforcing\}\s+onClick=\{reinforce\}\s*\/>/);
  assert.match(units, /data-unit-action=\{action \|\| undefined\}/);

  // Attack is offered only to land manoeuvre formations and blocked with a
  // reason: withdrawing, cooldown, combat ineffective, pending/defeated.
  assert.match(units, /const attackProbe = isOwn \? unitMapAttackBlockReason\(unit, player, null, world\) : "notMine";/);
  assert.match(units, /const attackBlocked = attackProbe === "targetUnknown" \? "" : attackProbe;/);
  assert.match(units, /const canAttack = isOwn && attackBlocked === "";/);
  assert.match(units, /const showAttack = isOwn && landType && attackBlocked !== "notManeuver" && !\["defeated", "routed", "pending"\]\.includes\(statusToken\);/);
  // Withdraw is offered to an engaged/in-contact land formation and refused
  // with a reason while already withdrawing / routed / not a manoeuvre unit.
  assert.match(units, /const withdrawBlocked = isOwn \? unitMapWithdrawBlockReason\(unit, player\) : "notMine";/);
  const withdrawStateBlock = units.slice(units.indexOf("const withdrawBlocked ="), units.indexOf("const canHold ="));
  assert.ok(withdrawStateBlock.includes("const showWithdraw = isOwn && landType && inLine"));
  // Reinforce: own land (not naval/air), below 100 strength, cost preview in manpower.
  assert.match(units, /const showReinforce = isOwn && unit\.type !== "naval" && unit\.type !== "air" && restoreAmount > 0/);
  assert.match(units, /import \{ reinforceManpowerCost, supplyActive, unitUpkeepPerDay \} from "\.\.\/\.\.\/runtime\/supply\.js";/);
  assert.match(units, /const reinforceCost = showReinforce \? reinforceManpowerCost\(unit, restoreAmount\) : 0;/);
  assert.match(units, /data-unit-note="reinforce-cost"[\s\S]{0,200}?`Restores \$\{restoreAmount\}% for \$\{reinforceCost\} manpower\.`/);
  // The blocker notes are rendered from the shared UNIT_MAP_ORDER_MESSAGES table
  // (garrison, artillery, engaged, withdrawing, routed, combat ineffective,
  // cooldown, friendly when the target click comes back refused).
  assert.match(units, /const blockerNotes = \[\];/);
  assert.match(units, /const addBlockerNote = \(key\) => \{\s*const text = UNIT_MAP_ORDER_MESSAGES\[key\];/);
  assert.match(units, /if \(moveBlocked && moveBlocked !== "notMine"\) addBlockerNote\(moveBlocked\);/);
  assert.match(units, /if \(showAttack && attackBlocked\) addBlockerNote\(attackBlocked\);/);
  assert.match(units, /if \(showWithdraw && withdrawBlocked && withdrawBlocked !== "alreadyWithdrawing"\) addBlockerNote\(withdrawBlocked\);/);
  assert.match(units, /\{blockerNotes\.map\(\(\{ key, text \}\) => \(\s*<div key=\{key\} data-unit-note=\{key\}/);

  // Handlers call the controller actions; errors land in the card's alert.
  const attackHandler = units.slice(units.indexOf("const beginAttack = () => {"), units.indexOf("// Withdraw: direct"));
  assert.match(attackHandler, /if \(!canAttack \|\| turnRunning \|\| holding\) return;/);
  assert.match(attackHandler, /setInteractionMode\(\{ kind: "unit-attack", unitId: unit\.id \}\);/);
  assert.match(attackHandler, /_dismiss\?\.\(\);/);
  const withdrawHandler = units.slice(units.indexOf("const withdraw = async () => {"), units.indexOf("// Reinforce: restore strength"));
  assert.match(withdrawHandler, /result = await withdrawUnit\(unit\.id\);/);
  assert.match(withdrawHandler, /if \(!result\?\.ok\) setOrderError\(result\?\.error \|\| ORDER_NOT_SAVED\);/);
  const reinforceHandler = units.slice(units.indexOf("const reinforce = async () => {"), units.indexOf("// A request that could not be saved"));
  assert.match(reinforceHandler, /result = await reinforceUnit\(unit\.id\);/);
  assert.match(reinforceHandler, /setOrderError\(result\?\.error \|\| ORDER_NOT_SAVED\);/);
  assert.match(reinforceHandler, /setOrderNotice\(`Reinforced by \$\{restored\}% for \$\{cost\} manpower\.`\);/);
  assert.match(units, /data-unit-feedback="reinforce" role="status"/);
  // No gradients in the new card/dialog styles.
  assert.doesNotMatch(ownBlock, /linear-gradient|radial-gradient|purple/i);
});

test("Attack arms the unit-attack map mode and Nations.jsx turns the next clicked formation into attackUnit", () => {
  // Imports and branch placement: unit-attack is handled before structure
  // placement, deploy and the normal unit-selection click.
  assert.match(nations, /import \{[\s\S]{0,300}?moveUnit,[\s\S]{0,120}?attackUnit,[\s\S]{0,120}?getUnitById,[\s\S]{0,120}?ORDER_NOT_SAVED,[\s\S]{0,120}?UNIT_NOT_SAVED,[\s\S]{0,120}?ATTACK_TARGET_ERROR,[\s\S]{0,40}?\} from "\.\/unitsController\.js";/);
  const branch = nations.indexOf('if (mode.kind === "unit-attack") {');
  assert.ok(branch > 0, "a unit-attack branch exists");
  assert.ok(branch > nations.indexOf('if (mode.kind === "unit-move") {'), "unit-attack is handled after unit-move");
  assert.ok(branch < nations.indexOf('if (mode.kind === "structure-place") {'), "unit-attack is handled before structure placement");
  assert.ok(branch < nations.indexOf("const unitHits = unitsAt();"), "unit-attack is handled before a token click selects a unit");
  const slice = nations.slice(branch, branch + 2400);
  // No formation under the click: stay armed, tell the player what to click.
  assert.match(slice, /const targetId = unitsAt\(\)\[0\]\?\.properties\?\.id \|\| "";/);
  assert.match(slice, /if \(!targetId\) \{\s*if \(getInteractionMode\(\)\.kind === "unit-attack"\) \{\s*setInteractionMode\(\{ \.\.\.mode, error: ATTACK_TARGET_ERROR \}\);\s*\}\s*return;\s*\}/);
  // A formation under the click: attackUnit; refusal keeps the mode armed with
  // the helper's sentence; success clears the mode and reopens the attacker.
  assert.match(slice, /void attackUnit\(mode\.unitId, targetId\)\.then\(\(result\) => \{/);
  assert.match(slice, /if \(getInteractionMode\(\)\.kind !== "unit-attack"\) return;/);
  assert.match(slice, /if \(result\?\.needsWarConfirmation\) \{[\s\S]{0,500}?kind: "unit-attack-confirm",\s*unitId: mode\.unitId,\s*targetUnitId: result\.targetUnitId \|\| targetId,\s*targetLabel: result\.targetName \|\| target\?\.name \|\| "",\s*targetOwner: result\.targetOwner \|\| target\?\.ownerCode \|\| "",/);
  assert.match(slice, /if \(!result\?\.ok\) \{\s*setInteractionMode\(\{ \.\.\.mode, error: result\?\.error \|\| ORDER_NOT_SAVED \}\);\s*return;\s*\}/);
  assert.match(slice, /clearInteractionMode\(\);\s*const attacker = getUnitById\(mode\.unitId\);\s*focusUnit\(\{\s*id: mode\.unitId,\s*lngLat: attacker \? \{ lng: attacker\.lng, lat: attacker\.lat \} : \{ lng: clicked\.lng, lat: clicked\.lat \},\s*\}\);/);
  assert.match(nations, /import \{ onUnitSelected, focusUnit, dismissUnitPopup \} from "\.\.\/Selection\/Units";/);
});

test("the war confirmation dialog asks 'This will open war with <owner>.' and only confirms on Yes", () => {
  const dialogStart = units.indexOf("const WarConfirmDialog = ({ mode, ownerName }) => {");
  assert.ok(dialogStart > 0, "WarConfirmDialog exists");
  const dialog = units.slice(dialogStart, units.indexOf("const UnitPopup = () => {", dialogStart));
  // Exact selectors and sentence.
  assert.match(dialog, /data-war-confirm=""/);
  assert.match(dialog, /data-war-confirm-yes=""/);
  assert.match(dialog, /data-war-confirm-no=""/);
  assert.match(dialog, /data-war-confirm-error=""/);
  assert.match(dialog, /\{`This will open war with \$\{owner\}\.`\}/);
  assert.match(dialog, /aria-label="Declare war\?"/);
  assert.match(dialog, />Declare war\?</);
  assert.match(dialog, /\{confirming \? "Opening war…" : isCapture \? "Open war and capture" : "Open war and attack"\}/);
  assert.match(dialog, /data-war-confirm-no=""[\s\S]{0,700}?>\s*Cancel\s*<\/button>/);
  // Yes confirms through attackUnit with confirm:true, then clears the mode and
  // reopens the attacker's card; a refusal stays in the dialog as an alert.
  assert.match(dialog, /const isCapture = mode\.orderKind === "capture";/);
  assert.match(dialog, /result = isCapture\s*\?\s*await captureUnit\(mode\.unitId, mode\.targetId, \{ confirm: true \}\)\s*:\s*await attackUnit\(mode\.unitId, mode\.targetUnitId, \{ confirm: true \}\);/);
  assert.match(dialog, /data-war-confirm-kind=\{isCapture \? "capture" : "attack"\}/);
  assert.match(dialog, /data-war-confirm-target=""/);
  assert.match(dialog, /\{`Capture \$\{captureTarget\}\.`\}/);
  assert.match(dialog, /\{`This will open war with \$\{owner\}\.`\}/);
  assert.match(dialog, /if \(result\?\.ok\) \{\s*clearInteractionMode\(\);\s*const attacker = getUnitById\(mode\.unitId\);\s*if \(attacker\) \{[\s\S]{0,500}?focusUnit\(\{ id: mode\.unitId, lngLat: \{ lng: attacker\.lng, lat: attacker\.lat \} \}\);\s*\}\s*return;\s*\}/);
  assert.match(dialog, /setInteractionMode\(\{ \.\.\.mode, error: result\?\.error \|\| ORDER_NOT_SAVED \}\);/);
  // No cancels without writing anything.
  assert.match(dialog, /const cancel = \(\) => \{\s*if \(confirming\) return;\s*clearInteractionMode\(\);\s*\};/);
  // The dialog is independent of the card selection: it renders when the card
  // is closed (Attack closes the card to arm the map), and alongside the card
  // when it is open.
  assert.match(units, /if \(!selection \|\| !unit \|\| \(!asSheet && !screenPos\)\) \{\s*return mode\.kind === "unit-attack-confirm" \? <WarConfirmDialog mode=\{mode\} ownerName=\{warTargetOwner\} \/> : null;\s*\}/);
  assert.match(units, /\{mode\.kind === "unit-attack-confirm" && <WarConfirmDialog mode=\{mode\} ownerName=\{warTargetOwner\} \/>\}/);
  // The card subscribes to the controller so the dialog opens even with the
  // card closed, and reads the owner's display name for the sentence.
  assert.match(units, /const \[mode, setMode\] = useState\(getInteractionMode\(\)\);/);
  assert.match(units, /const unsubscribe = subscribeUnits\(\(\) => \{\s*setMode\(getInteractionMode\(\)\);/);
  assert.match(units, /const warTargetOwner = useCountryDisplayName\(mode\?\.kind === "unit-attack-confirm" \? mode\.targetOwner \|\| "" : ""\);/);
  // No gradients or purple in the dialog chrome.
  assert.doesNotMatch(dialog, /linear-gradient|radial-gradient|purple/i);
});

test("the forces.jsx mode banner explains the unit-attack mode on desktop and touch and can cancel it", () => {
  assert.match(forces, /"unit-attack": "Click an enemy land formation to attack",/);
  assert.match(forces, /"unit-attack": "Tap an enemy land formation to attack",/);
  assert.match(forces, /"unit-attack-confirm": "Confirm or cancel the attack",/);
  // Capture target mode and capture confirmation have their own banner words.
  assert.match(forces, /"unit-capture": "Click a hostile settlement or site to capture",/);
  assert.match(forces, /"unit-capture": "Tap a hostile settlement or site to capture",/);
  assert.match(forces, /"Confirm or cancel the capture"/);
  // Stable banner selectors: kind on the banner, presence flag on the error.
  assert.match(forces, /data-unit-mode-banner=\{mode\.kind\}/);
  assert.match(forces, /data-capture-banner=\{mode\.kind === "unit-capture" \|\| \(mode\.kind === "unit-attack-confirm" && mode\.orderKind === "capture"\) \? "" : undefined\}/);
  assert.match(forces, /data-unit-mode-error=\{mode\.error \? "" : undefined\}/);
  // The banner shows the mode hint, swaps to the error when one is set (an
  // empty click or a refused target), and its Cancel clears the mode.
  assert.match(forces, /\{mode\.kind !== "idle" && \(/);
  assert.match(forces, /mode\.error \|\| \(mode\.kind === "unit-attack-confirm" && mode\.orderKind === "capture"\s*\?\s*"Confirm or cancel the capture"\s*:\s*\(\(isTouch \? TOUCH_MODE_HINT : MODE_HINT\)\[mode\.kind\] \?\? "Select a target"\)\)/);
  assert.match(forces, /useBackToClose\(mode\.kind !== "idle", clearInteractionMode\);/);
  // Status labels for the two new lifecycle states in the Force Manager.
  assert.match(forces, /withdrawing: "Withdrawing",\s*routed: "Routing",/);
});

test("Capture: the unit card offers Capture beside Attack, shows progress/paused status and arms the unit-capture mode", () => {
  // Controller wiring and the shared Capture order wording.
  assert.match(units, /attackUnit,\s*captureUnit,\s*withdrawUnit,/);
  assert.match(units, /unitMapAttackBlockReason,\s*unitMapCaptureBlockReason,\s*unitMapWithdrawBlockReason,\s*unitCanHold,/);
  assert.match(units, /CAPTURE_PAUSE_TEXT,\s*captureDaysText,\s*captureJobHours,\s*capturePauseLabel,\s*captureProgressOf,\s*captureRequiredHours,\s*captureStatusLabel,/);
  // Capture is offered to the same own land manoeuvre formations that can
  // attack (not ineffective, withdrawing, routed, cooling down, engaged or
  // pending), and is disabled with the shared blocker wording.
  assert.match(units, /const captureProbe = isOwn \? unitMapCaptureBlockReason\(unit, player, null, world\) : "notMine";/);
  assert.match(units, /const captureBlocked = captureProbe === "targetUnknown" \? "" : captureProbe;/);
  assert.match(units, /const canCapture = isOwn && captureBlocked === "";/);
  assert.match(units, /const showCapture = isOwn && landType && captureBlocked !== "notManeuver" && !\["defeated", "routed", "pending"\]\.includes\(statusToken\);/);
  assert.match(units, /if \(showCapture && captureBlocked\) addBlockerNote\(captureBlocked\);/);
  // The capture job is read from the world snapshot's siteCaptures by unit id.
  assert.match(units, /const captureJobs = Array\.isArray\(world\?\.siteCaptures\) \? world\.siteCaptures : \[\];/);
  assert.match(units, /const captureJob = captureJobs\.find\(\(job\) => job && job\.byUnitId === unit\.id\) \|\| null;/);
  assert.match(units, /const captureOrder = order\?\.kind === "capture" \? order : null;/);
  // The action button is data-unit-action="capture" inside the own-unit block.
  const ownStart = units.indexOf("{isOwn && (");
  const ownBlock = units.slice(ownStart, units.indexOf("document.body", ownStart));
  assert.match(ownBlock, /<ActionButton\s+label="Capture"\s+action="capture"\s+tone="danger"\s+disabled=\{turnRunning \|\| holding \|\| !canCapture\}\s+onClick=\{beginCapture\}\s*\/>/);
  assert.match(ownBlock, /\{showCapture && \(/);
  assert.match(ownBlock, /data-unit-map-actions=""/);
  assert.match(ownBlock, /\{\(canMove \|\| order \|\| \(canHold && inLine\) \|\| showAttack \|\| showCapture \|\| showWithdraw \|\| showReinforce\) &&/);

  // Clicking Capture closes the card and arms the capture-target map mode.
  const beginCapture = units.slice(units.indexOf("const beginCapture = () => {"), units.indexOf("// Withdraw: direct"));
  assert.match(beginCapture, /if \(!canCapture \|\| turnRunning \|\| holding\) return;/);
  assert.match(beginCapture, /setInteractionMode\(\{ kind: "unit-capture", unitId: unit\.id \}\);/);
  assert.match(beginCapture, /_dismiss\?\.\(\);/);

  // The card shows the job's progress ("Capturing — X / Y days") or pause
  // reason, with stable data-* hooks, and "On the way to <site>" while the
  // formation is still marching under the capture order.
  assert.match(units, /data-unit-capture=""/);
  assert.match(units, /data-capture-target=\{captureJob\.targetId \|\| ""\}/);
  assert.match(units, /data-capture-progress=\{captureHours\}/);
  assert.match(units, /data-capture-required=\{captureRequired\}/);
  assert.match(units, /data-capture-paused=\{capturePaused\}/);
  assert.match(units, /data-capture-status=\{capturePaused \? "paused" : "capturing"\}/);
  assert.match(units, /\{captureStatusText\}/);
  assert.match(units, /data-capture-paused-reason=\{capturePaused\}/);
  assert.match(units, /const captureStatusText = captureJob \? captureStatusLabel\(captureJob\) : "";/);
  assert.match(units, /const capturePausedText = capturePaused \? \(CAPTURE_PAUSE_TEXT\[capturePaused\] \|\| ""\) : "";/);
  assert.match(units, /if \(order\.kind === "capture"\) \{[\s\S]{0,400}?return captureJob \? `Capturing \$\{destination\}` : `On the way to \$\{destination\}`;/);
  assert.match(units, /const orderText = describeOrder\(unit, order, captureJob\);/);
  assert.match(units, /capturing: "Capturing",/);
  // No gradients in the capture status styles either.
  const captureBlock = units.slice(units.indexOf("data-unit-capture"), units.indexOf("data-capture-paused-reason"));
  assert.doesNotMatch(captureBlock, /linear-gradient|radial-gradient|purple/i);
});

test("Capture: Nations.jsx turns the next clicked capturable target into captureUnit, raises the war dialog at peace and reopens the card", () => {
  // Imports (captureUnit + the empty-click hint) and branch placement: capture
  // is handled after unit-move, before unit-attack, structure placement and the
  // normal unit-selection click; key settlements and capturable sites are only
  // queried in capture mode, so normal clicks keep their old priority.
  assert.match(nations, /import \{[\s\S]{0,300}?moveUnit,[\s\S]{0,120}?attackUnit,[\s\S]{0,120}?captureUnit,[\s\S]{0,120}?CAPTURE_TARGET_ERROR,[\s\S]{0,120}?getUnitById,[\s\S]{0,120}?ORDER_NOT_SAVED,[\s\S]{0,120}?UNIT_NOT_SAVED,[\s\S]{0,120}?ATTACK_TARGET_ERROR,[\s\S]{0,40}?\} from "\.\/unitsController\.js";/);
  assert.match(nations, /import \{ findCapturableSite \} from "\.\.\/\.\.\/runtime\/regionControl\.js";/);
  const branch = nations.indexOf('if (mode.kind === "unit-capture") {');
  assert.ok(branch > 0, "a unit-capture branch exists");
  assert.ok(branch > nations.indexOf('if (mode.kind === "unit-move") {'), "unit-capture is handled after unit-move");
  assert.ok(branch < nations.indexOf('if (mode.kind === "unit-attack") {'), "unit-capture is handled before unit-attack");
  assert.ok(branch < nations.indexOf('if (mode.kind === "structure-place") {'), "unit-capture is handled before structure placement");
  assert.ok(branch < nations.indexOf("const unitHits = unitsAt();"), "unit-capture is handled before a token click selects a unit");
  const slice = nations.slice(branch, branch + 2600);
  // No capturable target under the click: stay armed and say what to click.
  assert.match(slice, /const targetId = captureTargetAt\(\);/);
  assert.match(slice, /if \(!targetId\) \{\s*if \(getInteractionMode\(\)\.kind === "unit-capture"\) \{\s*setInteractionMode\(\{ \.\.\.mode, error: CAPTURE_TARGET_ERROR \}\);\s*\}\s*return;\s*\}/);
  // A target under the click: captureUnit; a war ask becomes unit-attack-confirm
  // with orderKind "capture" and no target unit; a refusal stays armed with the
  // helper's sentence; success clears the mode and reopens the formation.
  assert.match(slice, /void captureUnit\(mode\.unitId, targetId\)\.then\(\(result\) => \{/);
  assert.match(slice, /if \(getInteractionMode\(\)\.kind !== "unit-capture"\) return;/);
  assert.match(slice, /if \(result\?\.needsWarConfirmation\) \{\s*const targetName = result\.targetName \|\| result\.targetLabel \|\| "";\s*setInteractionMode\(\{\s*kind: "unit-attack-confirm",\s*unitId: mode\.unitId,\s*targetId: result\.targetId \|\| targetId,\s*targetUnitId: "",\s*targetLabel: targetName,\s*targetName,\s*targetOwner: result\.targetOwner \|\| "",\s*orderKind: "capture",\s*\}\);\s*return;\s*\}/);
  assert.match(slice, /if \(!result\?\.ok\) \{\s*setInteractionMode\(\{ \.\.\.mode, error: result\?\.error \|\| ORDER_NOT_SAVED \}\);\s*return;\s*\}/);
  assert.match(slice, /clearInteractionMode\(\);\s*const attacker = getUnitById\(mode\.unitId\);\s*focusUnit\(\{\s*id: mode\.unitId,\s*lngLat: attacker \? \{ lng: attacker\.lng, lat: attacker\.lat \} : \{ lng: clicked\.lng, lat: clicked\.lat \},\s*\}\);/);

  // The target resolver reads the overlay's key settlements/capturable sites
  // first and falls back to the ordinary marker glyphs, resolving through
  // findCapturableSite; the crosshair cursor is shown only in capture mode.
  const helper = nations.slice(nations.indexOf("const captureTargetAt = () => {"), branch);
  for (const layerId of ["operational-settlements", "operational-settlement-labels", "operational-capturable-sites", "operational-capturable-labels"]) {
    assert.ok(helper.includes(`"${layerId}"`), `captureTargetAt queries ${layerId}`);
  }
  assert.match(helper, /const overlayHits = overlayLayers\.length\s*\?\s*map\.queryRenderedFeatures\(event\.point, \{ layers: overlayLayers \}\)\s*:\s*\[\];/);
  assert.match(helper, /const world = getWorldSnapshot\(\);/);
  assert.match(helper, /const site = world \? findCapturableSite\(world, rawId\) : null;/);
  assert.match(helper, /if \(site\) return site\.targetId;/);
  assert.match(nations, /subscribeUnits\(apply\);/);
  assert.match(nations, /if \(active\) canvas\.style\.cursor = "crosshair";/);
  assert.match(nations, /const active = getInteractionMode\(\)\?\.kind === "unit-capture";/);

  // The overlay shows every capturable site and the key settlements in capture
  // mode, and draws the new Stage 3 layers.
  const layers = read("../Map/OperationalLayers.jsx");
  assert.match(layers, /import \{ getInteractionMode, getWorldSnapshot, startUnitsSync, subscribeUnits \} from "\.\/unitsController\.js";/);
  assert.match(layers, /const captureMode = mode\?\.kind === "unit-capture";/);
  assert.match(layers, /showSettlements: showSettlements \|\| captureMode,/);
  assert.match(layers, /captureMode\s*\?\s*base\.sites\.features\s*:\s*base\.sites\.features\.filter\(\(feature\) => feature\.properties\.capturing === true\)/);
  for (const layerId of [
    "operational-settlements",
    "operational-settlement-sovereign",
    "operational-contested-halos",
    "operational-settlement-labels",
    "operational-capturable-sites",
    "operational-capturable-labels",
    "operational-capture-rings",
    "operational-capture-progress",
    "operational-capture-labels",
    "operational-access-badges",
    "operational-access-labels",
  ]) {
    assert.ok(layers.includes(`id="${layerId}"`), `OperationalLayers renders ${layerId}`);
  }
  assert.match(layers, /"circle-color": \["get", "rgb"\]/);
  assert.match(layers, /"circle-color": \["get", "sovereignRgb"\]/);
  assert.match(layers, /filter=\{\["==", \["get", "contested"\], true\]\}/);
  assert.match(layers, /filter=\{\["==", \["get", "foreignControl"\], true\]\}/);
  assert.doesNotMatch(layers, /linear-gradient|radial-gradient|purple/i);
});
