/*! Open Historia — unit intel popup © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What the player sees when they click a formation.
//
// This used to be a command panel — Move, Attack, Disband. It is now an
// INTELLIGENCE card: what this formation is, what it is made of, what it is
// doing, and what put it there. The only things the player still does from here
// are disband one of their own units and ask, in words, for orders — which
// queues an action the AI weighs on the next jump rather than moving anything now.

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useMap } from "react-map-gl/maplibre";
import {
  subscribeUnits,
  getUnitById,
  getUnitOrder,
  getPlayerCode,
  disbandUnit,
  requestUnitOrders,
  ORDER_NOT_SAVED,
  setInteractionMode,
  holdUnit,
} from "../Map/unitsController.js";
import {
  getWorldSnapshot,
  getInteractionMode,
  clearInteractionMode,
  attackUnit,
  captureUnit,
  withdrawUnit,
  reinforceUnit,
} from "../Map/unitsController.js";
import { UNIT_MAP_ORDER_MESSAGES, unitMapMoveBlockReason } from "../../runtime/unitMapOrders.js";
import {
  unitMapAttackBlockReason,
  unitMapCaptureBlockReason,
  unitMapWithdrawBlockReason,
  unitCanHold,
} from "../../runtime/unitMapOrders.js";
import {
  CAPTURE_PAUSE_TEXT,
  captureDaysText,
  captureJobHours,
  capturePauseLabel,
  captureProgressOf,
  captureRequiredHours,
  captureStatusLabel,
} from "../Map/operationalMapFeatures.js";
import { reinforceManpowerCost, supplyActive, unitUpkeepPerDay } from "../../runtime/supply.js";
import { useEventsById } from "./eventLookup.js";
// One posture vocabulary and one set of strength bands for the popup and the
// Forces panel — duplicates of either would drift and describe the same formation
// two different ways on two screens.
import { POSTURE_LABEL, SHIP_RATING_ROWS, ratingColor, strengthColor } from "../GameUI/forces.jsx";
import { kmOnMap } from "../../runtime/unitMotion.js";
import { ECHELONS, MANEUVER_CLASSES, echelonOf, maneuverClassOf } from "../../runtime/unitEchelons.js";
import { navalClassOf, normalizePayload, ratingLabel } from "../../runtime/navalVessels.js";
import { useCountryDisplayName } from "../../runtime/polityNames.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { APP_HEIGHT, MAP_CARD_OPENED, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP, useCanHover, useShortTouchScreen, useTouchPrimary } from "../../runtime/mobileUi.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { TURN_RUNNING_NOTE } from "../AI/simulationStatus.js";
import { useTurnRunning } from "../GameUI/useTurnRunning.js";
import { useCardScreenPos } from "./mapCards.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";

let _setSelection = null;
let _currentSelection = null;
let _dismiss = null;

// Called by the map click dispatcher (Nations.jsx) when a unit is clicked.
export const onUnitSelected = ({ id, lngLat }) => {
  if (!_setSelection || !id) return;

  if (_currentSelection && _currentSelection.id === id) {
    _dismiss?.();
    return;
  }
  if (_currentSelection) _dismiss?.();
  _setSelection({ id, lngLat });
};

// Search opens a unit without a click's toggle, so landing on the one already open leaves it open.
export const focusUnit = ({ id, lngLat }) => {
  if (!_setSelection || !id) return;
  _setSelection({ id, lngLat });
};

// Called by the dispatcher when a region (or empty space) is selected, so the
// two popups never show at once.
export const dismissUnitPopup = () => {
  if (_currentSelection) _dismiss?.();
};

const TYPE_LABEL = {
  infantry: "Infantry",
  armor: "Armor",
  air: "Air",
  naval: "Naval",
  artillery: "Artillery",
  garrison: "Garrison",
};
const TYPE_GLYPH = {
  infantry: "🛡",
  armor: "⚙",
  air: "✈",
  naval: "⚓",
  artillery: "💥",
  garrison: "🏰",
};

// Lifecycle words for the card's Status row. The schema tokens are not player
// words ("routed" reads "Routing", "withdrawing" reads "Withdrawing").
const STATUS_LABEL = {
  idle: "Idle",
  moving: "Moving",
  capturing: "Capturing",
  engaged: "Engaged",
  withdrawing: "Withdrawing",
  routed: "Routing",
  defeated: "Defeated",
  pending: "Pending",
};

// What the supply engine's state token reads as on the card.
const SUPPLY_STATE_LABEL = {
  supplied: "Supplied",
  shortfall: "Short supply",
  ineffective: "Combat ineffective",
};

const ANIM_ID = "unit-popup-anims";
if (typeof document !== "undefined" && !document.getElementById(ANIM_ID)) {
  const style = document.createElement("style");
  style.id = ANIM_ID;
  style.textContent = `
  @keyframes unitPopupFadeIn {
    from { opacity: 0; transform: translateY(calc(-100% + 10px)); }
    to   { opacity: 1; transform: translateY(-100%); }
  }
  @keyframes unitPopupFadeOut {
    from { opacity: 1; transform: translateY(-100%); }
    to   { opacity: 0; transform: translateY(calc(-100% + 10px)); }
  }
  @keyframes unitSheetFadeIn {
    from { opacity: 0; transform: translateY(10px); }
    to   { opacity: 1; transform: none; }
  }
  @keyframes unitSheetFadeOut {
    from { opacity: 1; transform: none; }
    to   { opacity: 0; transform: translateY(10px); }
  }`;
  document.head.appendChild(style);
}

// On a phone the card is a sheet across the bottom of the screen: anchored at
// the formation, a 240 px card ran off the side of a 375 px screen whenever the
// formation was near an edge. It sits above the toolbar and the advisor button
// (4rem tall, 0.5rem up), stops 6rem short of the top for the date bar, and
// scrolls if it is taller than that leaves (the keyboard, while orders are typed).
const SHEET_PLACEMENT = {
  left: `calc(0.5rem + ${SAFE_LEFT})`,
  right: `calc(0.5rem + ${SAFE_RIGHT})`,
  bottom: `calc(5rem + ${SAFE_BOTTOM})`,
};
const SHEET_MAX_HEIGHT = `calc(${APP_HEIGHT} - 6rem - ${SAFE_TOP} - 5rem - ${SAFE_BOTTOM})`;
// Held sideways, a narrower sheet at the right, clear of the chat and other
// panels at the left: between the date bar (4.5rem down) and the flag badge
// over the advisor button (7.75rem up), and scrolling in what that leaves.
const SIDEWAYS_SHEET_PLACEMENT = {
  right: `calc(0.5rem + ${SAFE_RIGHT})`,
  bottom: `calc(7.75rem + ${SAFE_BOTTOM})`,
  width: `min(22rem, calc(100vw - 1rem - ${SAFE_LEFT} - ${SAFE_RIGHT}))`,
};
const SIDEWAYS_SHEET_MAX_HEIGHT = `calc(${APP_HEIGHT} - 4.5rem - ${SAFE_TOP} - 7.75rem - ${SAFE_BOTTOM})`;

const ActionButton = ({ label, onClick, tone = "neutral", disabled = false, action = "" }) => {
  const [hovered, setHovered] = useState(false);
  // A tap fires mouseenter, so on a touch screen the hover shade stuck until
  // the next tap elsewhere and hid the button's tone (the red "Disband?").
  const canHover = useCanHover();
  const tones = {
    neutral: "rgba(255,255,255,0.12)",
    danger: "rgba(220,70,70,0.25)",
    primary: "rgba(59,130,246,0.3)",
  };
  return (
    <button
      className="oh-tap-row"
      data-unit-action={action || undefined}
      onClick={onClick}
      disabled={disabled}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        flex: 1,
        minWidth: "58px",
        background: hovered && canHover && !disabled ? "rgba(255,255,255,0.18)" : tones[tone],
        border: "1px solid rgba(255,255,255,0.15)",
        borderRadius: "6px",
        color: disabled ? "rgba(255,255,255,0.4)" : "rgba(255,255,255,0.9)",
        cursor: disabled ? "default" : "pointer",
        fontSize: "11px",
        fontWeight: 600,
        padding: "5px 0",
        transition: "background 0.15s",
      }}
    >
      {label}
    </button>
  );
};

// One label/value row. Values wrap rather than truncate — "en route to ..., about
// 340 km to go" is the whole point of the row.
const InfoRow = ({ label, children, style, ...rest }) => (
  <div
    {...rest}
    style={{
      display: "flex",
      justifyContent: "space-between",
      gap: "10px",
      fontSize: "11px",
      color: "rgba(255,255,255,0.6)",
      marginTop: "4px",
      ...style,
    }}
  >
    <span style={{ flexShrink: 0 }}>{label}</span>
    <span style={{ color: "rgba(255,255,255,0.9)", textAlign: "right" }}>{children}</span>
  </div>
);

// Phrased the same way the AI's own prompt text describes standing orders
// (promptContext.js's buildPendingUnitOrdersText), so the UI and the model never
// tell the player two different stories about the same order.
const describeOrder = (unit, order, captureJob = null) => {
  if (!order) return null;
  if (order.kind === "patrol") {
    return `Patrolling · ${Math.round(order.radiusKm)} km station`;
  }
  if (order.kind === "withdraw") return "Withdrawing from contact";
  if (order.kind === "capture") {
    // A formation marching on the site reads "On the way to <site>"; once the
    // job has started the dedicated Capture block shows progress, and the
    // order line names the place being taken.
    const destination = order.targetLabel || captureJob?.siteName || "the site";
    return captureJob ? `Capturing ${destination}` : `On the way to ${destination}`;
  }
  if (order.kind === "attack") {
    const remaining = Math.round(kmOnMap(unit.lat, unit.lng, order.toLat, order.toLng));
    const destination = order.targetLabel || "the target";
    return `Advancing to attack ${destination} — about ${remaining} km to go`;
  }
  const remaining = Math.round(kmOnMap(unit.lat, unit.lng, order.toLat, order.toLng));
  const destination =
    order.targetLabel || `${order.toLat.toFixed(1)}, ${order.toLng.toFixed(1)}`;
  return `En route to ${destination} — about ${remaining} km to go`;
};

// Orders the AI placed on a formation (Stage 4): the Actions panel's plan, the
// skip model or the national staff. A manual order never carries any of these,
// and always replaces an AI pending order, so the card says plainly who ordered
// and lets the player tell the two apart.
const AI_ORDER_ORIGINS = new Set(["ai-command", "model", "staff"]);
const isAiOrder = (order) => AI_ORDER_ORIGINS.has(String(order?.origin ?? "").trim().toLowerCase());

// The war declaration dialog ("This will open war with <owner>."), shown when
// an Attack or a Capture click lands on a power the player is at peace with.
// It is a portal of its own because the card closes when Attack/Capture is
// armed and this dialog stands in its place. Yes opens the war and issues the
// order (Attack or Capture, per mode.orderKind); No cancels the armed mode.
const WarConfirmDialog = ({ mode, ownerName }) => {
  const [confirming, setConfirming] = useState(false);
  const { current: cardMap } = useMap();
  const owner = ownerName || mode.targetOwner || "";
  // Capture confirmation rides the same dialog: same title and declaration
  // sentence, a "Capture <site>." target line and an "Open war and capture"
  // primary button. Attack keeps its own wording.
  const isCapture = mode.orderKind === "capture";
  const captureTarget = mode.targetName || mode.targetLabel || "the site";

  const confirm = async () => {
    if (confirming) return;
    setConfirming(true);
    let result = null;
    try {
      result = isCapture
        ? await captureUnit(mode.unitId, mode.targetId, { confirm: true })
        : await attackUnit(mode.unitId, mode.targetUnitId, { confirm: true });
    } catch (error) {
      console.error(isCapture ? "Failed to confirm the capture:" : "Failed to confirm the attack:", error);
    }
    setConfirming(false);
    if (result?.ok) {
      clearInteractionMode();
      const attacker = getUnitById(mode.unitId);
      if (attacker) {
        // The player may have zoomed in on the target to click it; bring the
        // attacker back into view so its card has a screen position to open at.
        try { cardMap?.jumpTo?.({ center: [attacker.lng, attacker.lat] }); } catch { /* map is gone */ }
        focusUnit({ id: mode.unitId, lngLat: { lng: attacker.lng, lat: attacker.lat } });
      }
      return;
    }
    setInteractionMode({ ...mode, error: result?.error || ORDER_NOT_SAVED });
  };

  const cancel = () => {
    if (confirming) return;
    clearInteractionMode();
  };

  return createPortal(
    <div
      data-war-confirm=""
      data-war-confirm-kind={isCapture ? "capture" : "attack"}
      role="dialog"
      aria-modal="true"
      aria-label="Declare war?"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 10050,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(0,0,0,0.55)",
        padding: "16px",
        fontFamily: "sans-serif",
      }}
    >
      <div
        style={{
          width: "min(22rem, calc(100vw - 2rem))",
          boxSizing: "border-box",
          background: "rgba(24,24,27,0.98)",
          border: "1px solid rgba(255,255,255,0.16)",
          borderRadius: "12px",
          boxShadow: "0 12px 40px rgba(0,0,0,0.55)",
          color: "white",
          padding: "14px 16px",
        }}
      >
        <div style={{ fontSize: "14px", fontWeight: 700, marginBottom: "6px" }}>Declare war?</div>
        <div style={{ fontSize: "12px", lineHeight: 1.45, color: "rgba(255,255,255,0.85)" }}>
          {`This will open war with ${owner}.`}
        </div>
        {isCapture ? (
          <div
            data-war-confirm-target=""
            style={{ fontSize: "11px", lineHeight: 1.4, color: "rgba(255,255,255,0.55)", marginTop: "5px" }}
          >
            {`Capture ${captureTarget}.`}
          </div>
        ) : mode.targetLabel && (
          <div
            data-war-confirm-target=""
            style={{ fontSize: "11px", lineHeight: 1.4, color: "rgba(255,255,255,0.55)", marginTop: "5px" }}
          >
            {`Target: ${mode.targetLabel}`}
          </div>
        )}
        {mode.error && (
          <div
            data-war-confirm-error=""
            role="alert"
            style={{ marginTop: "8px", fontSize: "11px", lineHeight: 1.4, color: "#fca5a5" }}
          >
            {mode.error}
          </div>
        )}
        <div style={{ display: "flex", gap: "6px", marginTop: "12px" }}>
          <button
            className="oh-tap-row"
            data-war-confirm-yes=""
            disabled={confirming}
            onClick={confirm}
            style={{
              flex: 1,
              background: "rgba(220,70,70,0.35)",
              border: "1px solid rgba(255,255,255,0.18)",
              borderRadius: "6px",
              color: "white",
              cursor: confirming ? "default" : "pointer",
              fontSize: "12px",
              fontWeight: 600,
              padding: "7px 8px",
              opacity: confirming ? 0.6 : 1,
            }}
          >
            {confirming ? "Opening war…" : isCapture ? "Open war and capture" : "Open war and attack"}
          </button>
          <button
            className="oh-tap-row"
            data-war-confirm-no=""
            disabled={confirming}
            onClick={cancel}
            style={{
              flex: 1,
              background: "rgba(255,255,255,0.1)",
              border: "1px solid rgba(255,255,255,0.18)",
              borderRadius: "6px",
              color: "white",
              cursor: confirming ? "default" : "pointer",
              fontSize: "12px",
              fontWeight: 600,
              padding: "7px 8px",
              opacity: confirming ? 0.6 : 1,
            }}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

const UnitPopup = () => {
  const isMobile = useIsMobile();
  // A sheet on a phone, and on a phone held sideways (runtime/mobileUi.js).
  const shortTouch = useShortTouchScreen();
  const asSheet = isMobile || shortTouch;
  const [selection, setSelection] = useState(null);
  const [unit, setUnit] = useState(null);
  const [order, setOrder] = useState(null);
  const [animKey, setAnimKey] = useState(0);
  const [dismissing, setDismissing] = useState(false);
  const [request, setRequest] = useState("");
  const [requestState, setRequestState] = useState("idle"); // idle | sending | queued
  // Said when an order (a request or a disband) could not be saved.
  const [orderError, setOrderError] = useState("");
  const [disbanding, setDisbanding] = useState(false);
  const [holding, setHolding] = useState(false);
  // The armed map interaction (unit-move / unit-attack / unit-attack-confirm):
  // the card listens so the war dialog can appear even with the card closed.
  const [mode, setMode] = useState(getInteractionMode());
  // Bumped on every controller emit so the card re-renders when only the world
  // snapshot's capture jobs change: a pinned formation's own fields can stay
  // identical for days while siteCaptures' progressHours climbs.
  const [, setWorldTick] = useState(0);
  const [withdrawing, setWithdrawing] = useState(false);
  const [reinforcing, setReinforcing] = useState(false);
  // A short success line after reinforcing (the strength bar alone is easy to miss).
  const [orderNotice, setOrderNotice] = useState("");
  const { current: map } = useMap();
  // On a touch screen Disband sits a thumb's width from Request orders, and on
  // a phone just above the toolbar; one stray tap would stand the formation
  // down for good, so there the first tap only asks (as the advisor's clear
  // chat does). A mouse keeps the one click.
  const isTouch = useTouchPrimary();
  const [confirmingDisband, setConfirmingDisband] = useState(false);
  // A turn landing would bring a disbanded unit back (unitsController.js), so
  // Disband waits for it. Requesting orders does not: they join the queue.
  const turnRunning = useTurnRunning(Boolean(selection));
  useEffect(() => {
    if (!confirmingDisband) return undefined;
    const timer = setTimeout(() => setConfirmingDisband(false), 4000);
    return () => clearTimeout(timer);
  }, [confirmingDisband]);

  _setSelection = (value) => {
    _currentSelection = value;
    setDismissing(false);
    setSelection(value);
    setUnit(value ? getUnitById(value.id) : null);
    setOrder(value ? getUnitOrder(value.id) : null);
    setRequest("");
    setRequestState("idle");
    setConfirmingDisband(false);
    setHolding(false);
    setWithdrawing(false);
    setReinforcing(false);
    setOrderNotice("");
    setOrderError("");
    if (value !== null) setAnimKey((key) => key + 1);
  };

  _dismiss = () => setDismissing(true);

  // Keep the shown unit in sync with controller state; auto-dismiss if it dies.
  useEffect(() => {
    const unsubscribe = subscribeUnits(() => {
      setMode(getInteractionMode());
      setWorldTick((tick) => tick + 1);
      if (!_currentSelection) return;
      const fresh = getUnitById(_currentSelection.id);
      if (!fresh) {
        _dismiss?.();
      } else {
        setUnit(fresh);
        setOrder(getUnitOrder(_currentSelection.id));
      }
    });
    return unsubscribe;
  }, []);

  // Resolve "what put this formation here" from the event log, through the
  // cache the structure card shares (eventLookup.js): read at most once per id,
  // never on a render or a map move.
  //
  // The cache used to be the whole log, read ONCE. This popup is mounted for the
  // life of the map, so every unit spawned by an event after that first read
  // resolved to nothing and silently lost its "Detected" row — the card's main
  // reason for existing.
  const [originEvent = null] = useEventsById(unit?.eventId ? [unit.eventId] : []);

  const finishDismiss = () => {
    _currentSelection = null;
    setSelection(null);
    setUnit(null);
    setOrder(null);
    setDismissing(false);
  };

  const handleAnimationEnd = (e) => {
    if (e.animationName !== "unitPopupFadeOut" && e.animationName !== "unitSheetFadeOut") return;
    finishDismiss();
  };

  // A phone's sheet follows no point on the map, so nothing is tracked
  // (mapCards.js). The card follows the unit when it moves.
  const screenPos = useCardScreenPos(
    map,
    unit && Number.isFinite(unit.lng) ? { lng: unit.lng, lat: unit.lat } : selection?.lngLat,
    Boolean(selection) && !asSheet,
  );

  // A card that is not on screen has no fade-out to play, and the fade's end
  // is what clears the selection: without this a dismiss left it selected.
  useEffect(() => {
    if (dismissing && (!unit || (!asSheet && !screenPos))) finishDismiss();
  }, [dismissing, unit, asSheet, screenPos]);

  // Full owner name, never the code (called before the early return —
  // hook order must not depend on the selection).
  const ownerName = useCountryDisplayName(unit?.ownerCode || "");
  // The power the pending attack would open war with ("" when none is pending).
  const warTargetOwner = useCountryDisplayName(mode?.kind === "unit-attack-confirm" ? mode.targetOwner || "" : "");

  // On a phone the card and a bottom panel would share one spot at the
  // bottom of the screen, the card underneath: it tells the HUD it opened,
  // and the HUD shuts the panel (GameUI/main.jsx).
  useEffect(() => {
    if (isMobile && selection) window.dispatchEvent(new CustomEvent(MAP_CARD_OPENED));
  }, [isMobile, selection]);

  // Back on a phone closes the card (runtime/backToClose.js).
  useBackToClose(Boolean(selection && unit) && !dismissing, () => setDismissing(true));

  if (!selection || !unit || (!asSheet && !screenPos)) {
    return mode.kind === "unit-attack-confirm" ? <WarConfirmDialog mode={mode} ownerName={warTargetOwner} /> : null;
  }

  const POPUP_WIDTH = 240;
  const player = getPlayerCode();
  const isOwn = String(unit.ownerCode ?? "").toLowerCase() === String(player ?? "").toLowerCase() && Boolean(player);
  const world = getWorldSnapshot();
  // The capture job this formation is running right now (one job per
  // formation, world.siteCaptures is the engine's persisted list) and the
  // capture order that put it there.
  const captureJobs = Array.isArray(world?.siteCaptures) ? world.siteCaptures : [];
  const captureJob = captureJobs.find((job) => job && job.byUnitId === unit.id) || null;
  const captureOrder = order?.kind === "capture" ? order : null;
  const capturePaused = captureJob ? String(captureJob.paused || "") : "";
  const captureHours = captureJob ? captureJobHours(captureJob) : 0;
  const captureRequired = captureJob ? captureRequiredHours(captureJob) : 0;
  const captureStatusText = captureJob ? captureStatusLabel(captureJob) : "";
  const capturePausedText = capturePaused ? (CAPTURE_PAUSE_TEXT[capturePaused] || "") : "";
  const capturePct = captureJob ? Math.max(2, Math.round(captureProgressOf(captureJob) * 100)) : 0;
  // What stops this formation being given a map Move (garrison, artillery,
  // pending confirmation, engaged, withdrawing, routed, defeated) — "" when it
  // can be moved.
  const moveBlocked = isOwn ? unitMapMoveBlockReason(unit, getPlayerCode()) : "notMine";
  const canMove = isOwn && moveBlocked === "";
  // Attack: an own land manoeuvre formation that is ready, not withdrawing, not
  // cooling down and not below the combat-effective readiness line. With no
  // target yet the probe reports "targetUnknown" (there is no target to check);
  // the real target's friendliness/garrison/engagement checks happen in
  // unitMapAttackBlockReason via attackUnit when the enemy is clicked.
  const attackProbe = isOwn ? unitMapAttackBlockReason(unit, player, null, world) : "notMine";
  const attackBlocked = attackProbe === "targetUnknown" ? "" : attackProbe;
  const canAttack = isOwn && attackBlocked === "";
  const landType = unit.type !== "naval" && unit.type !== "air" && unit.type !== "garrison";
  const statusToken = String(unit.status ?? "").toLowerCase();
  const showAttack = isOwn && landType && attackBlocked !== "notManeuver" && !["defeated", "routed", "pending"].includes(statusToken);
  // Capture: the same own land manoeuvre formations that can attack (not
  // ineffective, withdrawing, routed, cooling down, engaged or pending). With
  // no target yet the probe reports "targetUnknown"; the target's
  // owned/friendly/battlefield checks happen in unitMapCaptureBlockReason via
  // captureUnit when the site is clicked.
  const captureProbe = isOwn ? unitMapCaptureBlockReason(unit, player, null, world) : "notMine";
  const captureBlocked = captureProbe === "targetUnknown" ? "" : captureProbe;
  const canCapture = isOwn && captureBlocked === "";
  const showCapture = isOwn && landType && captureBlocked !== "notManeuver" && !["defeated", "routed", "pending"].includes(statusToken);
  // Withdraw: an own land manoeuvre formation in contact (engaged/committed) or
  // already breaking away; artillery/garrison are refused with a note.
  const withdrawBlocked = isOwn ? unitMapWithdrawBlockReason(unit, player) : "notMine";
  const engaged = Boolean(unit.committedTo) || statusToken === "engaged";
  const withdrawingState = statusToken === "withdrawing" || String(unit.posture ?? "").toLowerCase() === "withdrawing";
  const inLine = engaged || withdrawingState || statusToken === "routed";
  const showWithdraw = isOwn && landType && inLine && !["pending", "defeated"].includes(statusToken);
  const canHold = isOwn && unitCanHold(unit, player);
  // Reinforce: an own land formation below establishment. Naval and air are not
  // in the supply rules; pending/defeated formations cannot be rebuilt.
  const strengthValue = Number.isFinite(Number(unit.strength)) ? Math.max(0, Math.min(100, Number(unit.strength))) : 0;
  const restoreAmount = Math.max(0, Math.round(100 - strengthValue));
  const showReinforce = isOwn && unit.type !== "naval" && unit.type !== "air" && restoreAmount > 0
    && !["pending", "defeated"].includes(statusToken);
  const reinforceCost = showReinforce ? reinforceManpowerCost(unit, restoreAmount) : 0;
  // Supply engine values: old saves without supply read as ready/supplied.
  const readinessRaw = Number(unit.readiness);
  const readinessValue = Number.isFinite(readinessRaw) ? Math.max(0, Math.min(100, readinessRaw)) : 100;
  const readinessPct = Math.max(2, readinessValue);
  const combatIneffective = readinessValue <= 60;
  const cooldownHours = Math.max(0, Number(unit.withdrawCooldownHours) || 0);
  // Before the first supply tick the formation has no stored upkeep yet; derive
  // it from the same rule the supply engine uses whenever this world runs
  // supply, so the card is informative from the moment the game opens.
  const supplyWorld = supplyActive(getWorldSnapshot()) ? getWorldSnapshot() : null;
  const upkeepValue = Number.isFinite(Number(unit.upkeepPerDay))
    ? Number(unit.upkeepPerDay)
    : (supplyWorld && isOwn ? unitUpkeepPerDay(unit) : null);
  const rawSupplyState = String(unit.supplyState || "").toLowerCase();
  const supplyState = SUPPLY_STATE_LABEL[rawSupplyState]
    ? rawSupplyState
    : (upkeepValue !== null ? (combatIneffective ? "ineffective" : "supplied") : "");
  const supplyStateLabel = SUPPLY_STATE_LABEL[supplyState] || "";
  // Attack/Withdraw/Move block notes, deduped by wording (a withdrawing unit
  // would otherwise be told twice).
  const blockerNotes = [];
  const seenNoteTexts = new Set();
  const addBlockerNote = (key) => {
    const text = UNIT_MAP_ORDER_MESSAGES[key];
    if (!text || seenNoteTexts.has(text)) return;
    seenNoteTexts.add(text);
    blockerNotes.push({ key, text });
  };
  if (isOwn) {
    if (moveBlocked && moveBlocked !== "notMine") addBlockerNote(moveBlocked);
    if (showAttack && attackBlocked) addBlockerNote(attackBlocked);
    if (showCapture && captureBlocked) addBlockerNote(captureBlocked);
    if (showWithdraw && withdrawBlocked && withdrawBlocked !== "alreadyWithdrawing") addBlockerNote(withdrawBlocked);
  }
  // Strength is a percentage of established strength, so the bar is the value.
  const strengthPct = Math.max(2, Math.min(100, unit.strength));
  const orderText = describeOrder(unit, order, captureJob);
  const aiOrder = isAiOrder(order);
  const postureText = POSTURE_LABEL[unit.posture] || "";

  // Formation role (runtime/unitEchelons.js): shown only when the record names
  // an echelon or a non-default role (irregular/mechanized) — older units without
  // them show nothing new. Air and naval formations are not land echelons.
  const echelon = echelonOf(unit);
  const maneuver = maneuverClassOf(unit);
  const showRole = Boolean(echelon || unit.maneuverClass || unit.irregular === true || unit.mechanized === true)
    && unit.type !== "naval" && unit.type !== "air";

  // Naval vessel state (runtime/navalVessels.js): the class table supplies the
  // label, ratings, capacities and note; the unit supplies current hit points
  // and payload. A record with no valid ship class shows no ship block.
  const shipClass = unit.type === "naval" ? navalClassOf(unit.shipClass) : null;
  const shipPayload = shipClass ? normalizePayload(unit.payload, shipClass) : null;
  const shipMaxHp = shipClass
    ? (Number.isFinite(unit.maxHitPoints) && unit.maxHitPoints > 0 ? Math.min(unit.maxHitPoints, shipClass.hitPoints) : shipClass.hitPoints)
    : 0;
  const shipHp = shipClass
    ? (Number.isFinite(unit.hitPoints) ? Math.max(0, Math.min(shipMaxHp, unit.hitPoints)) : shipMaxHp)
    : 0;
  const shipHpPct = shipMaxHp > 0 ? Math.max(2, Math.min(100, (shipHp / shipMaxHp) * 100)) : 0;
  const shipHpColor = strengthColor(shipMaxHp > 0 ? (shipHp / shipMaxHp) * 100 : 0);
  // One row per payload slot the class can carry, showing what this hull holds
  // now out of the class capacity. Aircraft are bought separately, so a fresh
  // carrier's air row reads 0/6 until squadrons are embarked.
  const shipPayloadRows = [];
  if (shipClass) {
    const cap = shipClass.capacity;
    if (cap.airSquadrons > 0) shipPayloadRows.push({ key: "air", label: "Air squadrons", value: `${shipPayload.airSquadrons}/${cap.airSquadrons}` });
    if (cap.ballisticMissiles > 0) shipPayloadRows.push({ key: "ballistic", label: "Ballistic missiles", value: `${shipPayload.ballisticMissiles}/${cap.ballisticMissiles}` });
    if (cap.cruiseMissiles > 0) {
      const drones = shipClass.id === "carrier" || shipClass.id === "uav-carrier";
      shipPayloadRows.push({ key: "cruise", label: drones ? "Shahed drones" : "Cruise missiles", value: `${shipPayload.cruiseMissiles}/${cap.cruiseMissiles}` });
    }
    if (cap.interceptors > 0) shipPayloadRows.push({ key: "interceptors", label: "Interceptors", value: `${shipPayload.interceptors}/${cap.interceptors}`, hint: shipClass.interceptorLabel });
  }

  // The unit leaves the map and a Disband order rides with the next jump, so
  // the AI narrates the stand-down (unitsController.js disbandUnit). The card
  // closes once both are saved; if they could not be, it stays and says so.
  const disband = async () => {
    if (turnRunning || disbanding) return;
    if (isTouch && !confirmingDisband) {
      setConfirmingDisband(true);
      return;
    }
    setConfirmingDisband(false);
    setOrderError("");
    setDisbanding(true);
    let result = null;
    try {
      result = await disbandUnit(unit.id);
    } catch (error) {
      console.error("Failed to disband unit:", error);
    }
    setDisbanding(false);
    if (result?.ok) _dismiss?.();
    else setOrderError(result?.error || ORDER_NOT_SAVED);
  };

  // Move: close the card and arm the map's mode banner; the next click on the
  // map becomes the destination (Nations.jsx → unitsController.moveUnit). The
  // formation marches at its own pace on the following time skips.
  const beginMove = () => {
    if (!canMove || turnRunning || holding) return;
    setInteractionMode({ kind: "unit-move", unitId: unit.id });
    _dismiss?.();
  };

  // Hold position: call off the formation's standing order (Nations.jsx's
  // engine standing orders), leaving it on station.
  const hold = async () => {
    if (turnRunning || holding) return;
    setOrderError("");
    setHolding(true);
    let result = null;
    try {
      result = await holdUnit(unit.id);
    } catch (error) {
      console.error("Failed to hold the unit's position:", error);
    }
    setHolding(false);
    if (!result?.ok) setOrderError(result?.error || ORDER_NOT_SAVED);
  };

  // Attack: close the card and arm the map's targeting banner; the next click
  // on an enemy land formation issues the attack order (Nations.jsx →
  // unitsController.attackUnit). If the two powers are at peace, that click
  // comes back needing confirmation and the war dialog asks first.
  const beginAttack = () => {
    if (!canAttack || turnRunning || holding) return;
    setOrderError("");
    setOrderNotice("");
    setInteractionMode({ kind: "unit-attack", unitId: unit.id });
    _dismiss?.();
  };

  // Capture: close the card and arm the map's capture-target banner; the next
  // click on a hostile key settlement or capturable site issues the capture
  // order (Nations.jsx → unitsController.captureUnit). If the two powers are at
  // peace, that click comes back needing confirmation and the war dialog asks
  // first ("Open war and capture").
  const beginCapture = () => {
    if (!canCapture || turnRunning || holding) return;
    setOrderError("");
    setOrderNotice("");
    setInteractionMode({ kind: "unit-capture", unitId: unit.id });
    _dismiss?.();
  };

  // Withdraw: direct — breaks contact on the following skips, at 1.5× losses
  // while falling back. No destination is clicked.
  const withdraw = async () => {
    if (turnRunning || withdrawing || withdrawBlocked !== "") return;
    setOrderError("");
    setOrderNotice("");
    setWithdrawing(true);
    let result = null;
    try {
      result = await withdrawUnit(unit.id);
    } catch (error) {
      console.error("Failed to withdraw the unit:", error);
    }
    setWithdrawing(false);
    if (!result?.ok) setOrderError(result?.error || ORDER_NOT_SAVED);
  };

  // Reinforce: restore strength from the player's manpower pool. The cost was
  // shown above the button; success updates the strength bar and says what it
  // cost, refusal (e.g. not enough manpower) is shown under the buttons.
  const reinforce = async () => {
    if (turnRunning || reinforcing) return;
    setOrderError("");
    setOrderNotice("");
    setReinforcing(true);
    let result = null;
    try {
      result = await reinforceUnit(unit.id);
    } catch (error) {
      console.error("Failed to reinforce the unit:", error);
    }
    setReinforcing(false);
    if (!result?.ok) {
      setOrderError(result?.error || ORDER_NOT_SAVED);
      return;
    }
    const restored = result.restored ?? restoreAmount;
    const cost = result.cost ?? 0;
    setOrderNotice(`Reinforced by ${restored}% for ${cost} manpower.`);
  };

  // A request that could not be saved keeps its text in the box, to try again.
  const sendRequest = async () => {
    if (!request.trim() || requestState === "sending") return;
    setOrderError("");
    setRequestState("sending");
    let queued = false;
    try {
      queued = await requestUnitOrders(unit.id, request);
    } catch (error) {
      console.error("Failed to request unit orders:", error);
    }
    setRequestState(queued ? "queued" : "idle");
    if (queued) setRequest("");
    else setOrderError(ORDER_NOT_SAVED);
  };

  // The card grew taller with readiness/upkeep/order rows. Keep its top on
  // screen when the formation is near the top edge: cap its height to the room
  // above the anchor and let the inside scroll instead of clipping the header.
  const cardMaxHeight = asSheet
    ? (isMobile ? SHEET_MAX_HEIGHT : SIDEWAYS_SHEET_MAX_HEIGHT)
    : Math.max(140, Math.min(760, screenPos.y - 24));

  return (
    <>
      {mode.kind === "unit-attack-confirm" && <WarConfirmDialog mode={mode} ownerName={warTargetOwner} />}
      {createPortal(
    <div
      key={animKey}
      onAnimationEnd={handleAnimationEnd}
      style={{
        position: "fixed",
        ...(asSheet ? (isMobile ? SHEET_PLACEMENT : SIDEWAYS_SHEET_PLACEMENT) : {
          left: screenPos.x - POPUP_WIDTH / 2,
          top: screenPos.y - 14,
          width: `${POPUP_WIDTH}px`,
        }),
        // Above the phone's HUD dock (9997) so a bottom sheet's Move / Hold
        // buttons are never drawn under the dock icons; below Search (9999)
        // and the full-screen drawers (10040). Desktop keeps 21.
        zIndex: asSheet ? 9998 : 21,
        pointerEvents: dismissing ? "none" : "auto",
        animation: dismissing
          ? `${asSheet ? "unitSheetFadeOut" : "unitPopupFadeOut"} 0.18s cubic-bezier(0.4, 0, 1, 1) both`
          : `${asSheet ? "unitSheetFadeIn" : "unitPopupFadeIn"} 0.22s cubic-bezier(0.22, 1, 0.36, 1) both`,
        fontFamily: "sans-serif",
      }}
    >
      <div
        data-unit-card={unit.id}
        style={{
          backgroundColor: "rgba(24, 24, 27, 0.96)",
          backdropFilter: "blur(4px)",
          WebkitBackdropFilter: "blur(4px)",
          borderRadius: "12px",
          overflowX: "hidden",
          overflowY: "auto",
          maxHeight: cardMaxHeight,
          boxShadow: "0 8px 32px rgba(0,0,0,0.5), 0 2px 8px rgba(0,0,0,0.3)",
          border: "1px solid rgba(255,255,255,0.12)",
          color: "white",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "9px", padding: "10px 12px 8px" }}>
          <span style={{ fontSize: "1.5rem", lineHeight: 1 }}>{TYPE_GLYPH[unit.type] ?? "🛡"}</span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 700, fontSize: "13px", wordBreak: "break-word" }}>{unit.name}</div>
            <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.6)" }}>
              {TYPE_LABEL[unit.type] ?? unit.type} · {ownerName}
            </div>
          </div>
          <button
            className="oh-tap"
            aria-label="Close unit card"
            onClick={() => _dismiss?.()}
            style={{
              background: "rgba(24,24,27,0.7)",
              border: "1px solid rgba(255,255,255,0.12)",
              borderRadius: "6px",
              width: "20px",
              height: "20px",
              cursor: "pointer",
              color: "rgba(255,255,255,0.5)",
              fontSize: "11px",
              padding: 0,
              flexShrink: 0,
            }}
          >
            {"✕"}
          </button>
        </div>

        <div style={{ padding: "0 12px 10px" }}>
          {/* Its own row rather than a header chip: squeezed in beside the name it
              broke long ones mid-word ("Unidentifie / d / submarine").
              From the player's side of the map a covert insertion and a force they
              have only just noticed look identical, and that ambiguity is the point. */}
          {unit.covert && (
            <div
              title="No confirmed line of support — assessed to have been operating in the area before it was detected."
              style={{
                display: "inline-block",
                background: "rgba(255,255,255,0.06)",
                border: "1px solid rgba(255,255,255,0.25)",
                borderRadius: "5px",
                color: "#f4f4f5",
                fontSize: "9px",
                fontWeight: 700,
                letterSpacing: "0.02em",
                padding: "2px 6px",
                marginBottom: "7px",
              }}
            >
              Unconfirmed contact
            </div>
          )}
          {/* Formation echelon and role, e.g. "Battalion · Infantry" or
              "Brigade · Irregular". Each word is its own span so it translates
              as the echelon/class name it is, not as an English phrase. */}
          {showRole && (
            <div
              data-unit-role=""
              title="Formation echelon and role"
              style={{
                display: "block",
                width: "fit-content",
                background: "rgba(255,255,255,0.08)",
                border: "1px solid rgba(255,255,255,0.2)",
                borderRadius: "5px",
                color: "#f4f4f5",
                fontSize: "9.5px",
                fontWeight: 700,
                letterSpacing: "0.02em",
                padding: "2px 6px",
                marginBottom: "7px",
              }}
            >
              {echelon && <span>{ECHELONS[echelon].label}</span>}
              {echelon && maneuver && <span> · </span>}
              {maneuver && <span>{MANEUVER_CLASSES[maneuver].label}</span>}
            </div>
          )}
          {/* What the supply and combat rules say about this formation right
              now. Each badge has its own data attribute so a player (and the
              browser checks) can find it without reading the wording. */}
          {(engaged || withdrawingState || combatIneffective) && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", marginBottom: "7px" }}>
              {engaged && (
                <span
                  data-unit-badge="engaged"
                  style={{
                    background: "rgba(220,70,70,0.25)",
                    border: "1px solid rgba(248,113,113,0.5)",
                    borderRadius: "5px",
                    color: "#fecaca",
                    fontSize: "9.5px",
                    fontWeight: 700,
                    letterSpacing: "0.02em",
                    padding: "2px 6px",
                  }}
                >
                  Engaged
                </span>
              )}
              {withdrawingState && (
                <span
                  data-unit-badge="withdrawing"
                  style={{
                    background: "rgba(251,191,36,0.16)",
                    border: "1px solid rgba(251,191,36,0.45)",
                    borderRadius: "5px",
                    color: "#fde68a",
                    fontSize: "9.5px",
                    fontWeight: 700,
                    letterSpacing: "0.02em",
                    padding: "2px 6px",
                  }}
                >
                  Withdrawing
                </span>
              )}
              {combatIneffective && (
                <span
                  data-unit-badge="combat-ineffective"
                  style={{
                    background: "rgba(220,70,70,0.2)",
                    border: "1px solid rgba(248,113,113,0.45)",
                    borderRadius: "5px",
                    color: "#fecaca",
                    fontSize: "9.5px",
                    fontWeight: 700,
                    letterSpacing: "0.02em",
                    padding: "2px 6px",
                  }}
                >
                  Combat ineffective
                </span>
              )}
            </div>
          )}
          {/* What it is doing, then what it is made of. A counter that says only
              "Naval · 78%" tells the player nothing they can act on. */}
          {unit.note && (
            <div style={{ fontSize: "11.5px", color: "rgba(255,255,255,0.85)", marginBottom: "3px" }}>
              {unit.note}
            </div>
          )}
          {unit.composition && (
            <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.55)", marginBottom: "7px" }}>
              {unit.composition}
            </div>
          )}

          {/* A naval vessel's class, hit points, four ratings and loadout. Same
              class table and labels as the deploy form (forces.jsx); the bar is
              current hit points out of the class maximum. */}
          {shipClass && (
            <div
              data-unit-ship={shipClass.id}
              style={{
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,255,255,0.1)",
                borderRadius: "8px",
                padding: "7px 8px",
                marginBottom: "8px",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "8px", marginBottom: "4px" }}>
                <span style={{ fontSize: "11px", fontWeight: 600, color: "rgba(255,255,255,0.9)", wordBreak: "break-word" }}>{shipClass.label}</span>
                <span style={{ fontSize: "10.5px", fontWeight: 700, color: shipHpColor, whiteSpace: "nowrap" }}>HP {shipHp}/{shipMaxHp}</span>
              </div>
              <div style={{ height: "5px", borderRadius: "3px", background: "rgba(255,255,255,0.12)", overflow: "hidden", marginBottom: "6px" }}>
                <div style={{ width: `${shipHpPct}%`, height: "100%", background: shipHpColor }} />
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 8px", fontSize: "10px", lineHeight: 1.5 }}>
                {SHIP_RATING_ROWS.map(([key, label]) => (
                  <span key={key} style={{ color: "rgba(255,255,255,0.55)" }}>
                    {label} <strong style={{ color: ratingColor(shipClass.ratings[key]), fontWeight: 600 }}>{ratingLabel(shipClass.ratings[key])}</strong>
                  </span>
                ))}
              </div>
              {shipPayloadRows.length > 0 && (
                <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "2px 8px", fontSize: "10.5px", marginTop: "6px", paddingTop: "6px", borderTop: "1px solid rgba(255,255,255,0.08)" }}>
                  {shipPayloadRows.map((row) => (
                    <React.Fragment key={row.key}>
                      <span style={{ color: "rgba(255,255,255,0.55)" }}>{row.label}</span>
                      <span style={{ color: "rgba(255,255,255,0.9)", textAlign: "right", fontWeight: 600 }}>{row.value}</span>
                      {row.hint && (
                        <span style={{ gridColumn: "1 / -1", fontSize: "9.5px", color: "rgba(255,255,255,0.45)" }}>{row.hint}</span>
                      )}
                    </React.Fragment>
                  ))}
                </div>
              )}
              <div style={{ fontSize: "10px", lineHeight: 1.45, color: "rgba(255,255,255,0.5)", marginTop: "6px" }}>
                {shipClass.note}
              </div>
            </div>
          )}

          <div
            data-unit-strength={unit.strength}
            style={{ display: "flex", justifyContent: "space-between", fontSize: "11px", color: "rgba(255,255,255,0.7)", marginBottom: "3px" }}
          >
            <span>Strength</span>
            <span style={{ fontWeight: 600, color: "white" }}>{unit.strength}%</span>
          </div>
          <div style={{ height: "6px", borderRadius: "3px", background: "rgba(255,255,255,0.12)", overflow: "hidden" }}>
            <div
              style={{
                width: `${strengthPct}%`,
                height: "100%",
                background: strengthColor(unit.strength),
              }}
            />
          </div>

          {/* Readiness: how hard this formation can still fight. At 60% or
              lower it is combat ineffective and cannot attack. */}
          <div data-unit-readiness={readinessValue} style={{ marginTop: "8px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "8px", fontSize: "11px", color: "rgba(255,255,255,0.7)", marginBottom: "3px" }}>
              <span>Readiness</span>
              <span style={{ fontWeight: 600, color: combatIneffective ? "#fca5a5" : "white" }}>{Math.round(readinessValue)}%</span>
            </div>
            <div style={{ height: "6px", borderRadius: "3px", background: "rgba(255,255,255,0.12)", overflow: "hidden" }}>
              <div
                style={{
                  width: `${readinessPct}%`,
                  height: "100%",
                  background: strengthColor(readinessValue),
                }}
              />
            </div>
          </div>

          {postureText && <InfoRow label="Posture">{postureText}</InfoRow>}
          {orderText && (
            <InfoRow label="Orders" data-unit-ai-order={aiOrder ? "" : undefined}>
              {aiOrder && (
                <span
                  data-unit-badge="ai-order"
                  title="This order came from the AI, not from you. A manual order replaces it."
                  style={{
                    background: "rgba(56,189,248,0.16)",
                    border: "1px solid rgba(56,189,248,0.4)",
                    borderRadius: "5px",
                    color: "#bae6fd",
                    fontSize: "9.5px",
                    fontWeight: 700,
                    letterSpacing: "0.02em",
                    padding: "2px 6px",
                  }}
                >
                  AI order
                </span>
              )}
              {aiOrder ? " · " : ""}
              {orderText}
            </InfoRow>
          )}
          {/* Capture job at this formation's target: progress in days out of
              the 2- or 3-day timer, or the pause reason while progress is kept.
              The site's name rides on the Capture row; the data-* hooks let the
              browser checks read progress and pause without parsing the text. */}
          {captureJob && (
            <div
              data-unit-capture=""
              data-capture-target={captureJob.targetId || ""}
              data-capture-name={captureJob.siteName || captureOrder?.targetLabel || ""}
              data-capture-progress={captureHours}
              data-capture-required={captureRequired}
              data-capture-paused={capturePaused}
              style={{ marginTop: "6px" }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "10px", fontSize: "11px" }}>
                <span style={{ flexShrink: 0, color: "rgba(255,255,255,0.6)" }}>Capture</span>
                <span
                  data-capture-status={capturePaused ? "paused" : "capturing"}
                  style={{ textAlign: "right", fontWeight: 600, color: capturePaused ? "#fcd34d" : "rgba(255,255,255,0.92)" }}
                >
                  {captureStatusText}
                </span>
              </div>
              {captureJob.siteName && (
                <div style={{ marginTop: "2px", fontSize: "10.5px", color: "rgba(255,255,255,0.6)", textAlign: "right" }}>
                  {captureJob.siteName}
                </div>
              )}
              {!capturePaused && (
                <div
                  data-capture-bar=""
                  style={{ height: "5px", borderRadius: "3px", background: "rgba(255,255,255,0.12)", overflow: "hidden", marginTop: "4px" }}
                >
                  <div style={{ width: `${capturePct}%`, height: "100%", background: "#fbbf24" }} />
                </div>
              )}
              {capturePaused && (
                <div
                  data-capture-paused-reason={capturePaused}
                  style={{ marginTop: "3px", fontSize: "10px", lineHeight: 1.4, color: "#fcd34d", textAlign: "right" }}
                >
                  {capturePausedText || `Progress kept — ${capturePauseLabel(capturePaused)}.`}
                </div>
              )}
            </div>
          )}
          {(postureText ? (engaged || withdrawingState) : true) && (
            <InfoRow label="Status">{STATUS_LABEL[statusToken] || unit.status}</InfoRow>
          )}
          {unit.committedTo && <InfoRow label="Engagement">In contact</InfoRow>}
          {upkeepValue !== null && (
            <InfoRow label="Upkeep/day" data-unit-upkeep={upkeepValue}>{`${upkeepValue} supply`}</InfoRow>
          )}
          {supplyStateLabel && (
            <InfoRow label="Supply state" data-unit-supply={supplyState}>
              <span style={{ color: supplyState === "supplied" ? "rgba(255,255,255,0.9)" : "#fcd34d" }}>
                {supplyStateLabel}
              </span>
            </InfoRow>
          )}
          <InfoRow label="Location">
            {unit.lat.toFixed(1)}, {unit.lng.toFixed(1)}
          </InfoRow>
          {originEvent && (
            <InfoRow label="Detected">
              {originEvent.date ? `${(formatGameDateReadable(originEvent.date) || originEvent.date)} — ` : ""}
              {originEvent.title}
            </InfoRow>
          )}

          {isOwn && (
            <>
              {(canMove || order || (canHold && inLine) || showAttack || showCapture || showWithdraw || showReinforce) && (
                <div data-unit-map-actions="" style={{ display: "flex", flexWrap: "wrap", gap: "5px", marginTop: "10px" }}>
                  {canMove && (
                    <ActionButton
                      label="Move"
                      action="move"
                      tone="primary"
                      disabled={turnRunning || holding}
                      onClick={beginMove}
                    />
                  )}
                  {(order || (canHold && inLine)) && (
                    <ActionButton
                      label={holding ? "Holding…" : "Hold position"}
                      action="hold"
                      tone="neutral"
                      disabled={turnRunning || holding || disbanding}
                      onClick={hold}
                    />
                  )}
                  {showAttack && (
                    <ActionButton
                      label="Attack"
                      action="attack"
                      tone="danger"
                      disabled={turnRunning || holding || !canAttack}
                      onClick={beginAttack}
                    />
                  )}
                  {showCapture && (
                    <ActionButton
                      label="Capture"
                      action="capture"
                      tone="danger"
                      disabled={turnRunning || holding || !canCapture}
                      onClick={beginCapture}
                    />
                  )}
                  {showWithdraw && (
                    <ActionButton
                      label="Withdraw"
                      action="withdraw"
                      tone="neutral"
                      disabled={turnRunning || withdrawing || withdrawBlocked !== ""}
                      onClick={withdraw}
                    />
                  )}
                  {showReinforce && (
                    <ActionButton
                      label="Reinforce"
                      action="reinforce"
                      tone="neutral"
                      disabled={turnRunning || reinforcing}
                      onClick={reinforce}
                    />
                  )}
                </div>
              )}
              {/* Why an order is not available: garrison/artillery cannot move,
                  a formation at 60% readiness or lower cannot attack, an
                  engaged one must withdraw before moving, a withdrawing one is
                  already leaving, and a cooling-down one cannot re-enter
                  contact yet. */}
              {blockerNotes.map(({ key, text }) => (
                <div key={key} data-unit-note={key} style={{ marginTop: "8px", fontSize: "10.5px", lineHeight: 1.45, color: "rgba(255,255,255,0.55)" }}>
                  {text}
                </div>
              ))}
              {cooldownHours > 0 && (
                <div data-unit-note="cooldown" style={{ marginTop: "8px", fontSize: "10.5px", lineHeight: 1.45, color: "#fcd34d" }}>
                  {`Withdrawal cooldown: ${Math.ceil(cooldownHours)}h`}
                </div>
              )}
              {showWithdraw && withdrawBlocked === "" && (
                <div data-unit-note="withdraw-warning" style={{ marginTop: "8px", fontSize: "10.5px", lineHeight: 1.45, color: "rgba(255,255,255,0.55)" }}>
                  Breaks contact; 1.5× losses; 12h cooldown.
                </div>
              )}
              {showReinforce && (
                <div data-unit-note="reinforce-cost" style={{ marginTop: "8px", fontSize: "10.5px", lineHeight: 1.45, color: "rgba(255,255,255,0.55)" }}>
                  {`Restores ${restoreAmount}% for ${reinforceCost} manpower.`}
                </div>
              )}
              {/* Intent, not control: this queues an action for the AI to weigh on
                  the next jump. Nothing on the map moves now. */}
              <div style={{ marginTop: "10px", fontSize: "10px", lineHeight: 1.4, color: "rgba(255,255,255,0.5)" }}>
                This box asks the AI for orders. For real engine orders use AI Command in the Actions panel.
              </div>
              <textarea
                value={request}
                onChange={(e) => {
                  setRequest(e.target.value);
                  if (requestState === "queued") setRequestState("idle");
                  if (orderError) setOrderError("");
                }}
                rows={2}
                placeholder="Request orders, e.g. move to the Med"
                style={{
                  width: "100%",
                  boxSizing: "border-box",
                  marginTop: "4px",
                  background: "rgba(0,0,0,0.3)",
                  border: "1px solid rgba(255,255,255,0.15)",
                  borderRadius: "6px",
                  color: "white",
                  fontFamily: "inherit",
                  fontSize: "11px",
                  padding: "5px 6px",
                  resize: "vertical",
                }}
              />
              <div style={{ display: "flex", gap: "5px", marginTop: "6px" }}>
                <ActionButton
                  label={requestState === "queued" ? "✓ Queued" : requestState === "sending" ? "Queueing…" : "Request orders"}
                  tone="primary"
                  disabled={requestState !== "idle" || !request.trim()}
                  onClick={sendRequest}
                />
                <ActionButton
                  label={confirmingDisband ? "Disband?" : "Disband"}
                  tone={confirmingDisband ? "danger" : "neutral"}
                  disabled={turnRunning || disbanding}
                  onClick={disband}
                />
              </div>
              {turnRunning && (
                <div style={{ marginTop: "5px", fontSize: "10px", color: "rgba(255,255,255,0.45)", textAlign: "center" }}>
                  {TURN_RUNNING_NOTE}
                </div>
              )}
              {orderError && (
                <div role="alert" style={{ marginTop: "5px", fontSize: "10px", lineHeight: 1.4, color: "#fca5a5", textAlign: "center" }}>
                  {orderError}
                </div>
              )}
              {orderNotice && (
                <div data-unit-feedback="reinforce" role="status" style={{ marginTop: "5px", fontSize: "10px", lineHeight: 1.4, color: "#86efac", textAlign: "center" }}>
                  {orderNotice}
                </div>
              )}
              {requestState === "queued" && (
                <div style={{ marginTop: "5px", fontSize: "10px", color: "rgba(255,255,255,0.45)", textAlign: "center" }}>
                  Added to your actions for this round.
                </div>
              )}
            </>
          )}

        </div>
      </div>
    </div>,
    document.body,
      )}
    </>
  );
};

export default UnitPopup;
