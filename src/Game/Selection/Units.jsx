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
import { UNIT_MAP_ORDER_MESSAGES, unitMapMoveBlockReason } from "../../runtime/unitMapOrders.js";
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
const InfoRow = ({ label, children }) => (
  <div
    style={{
      display: "flex",
      justifyContent: "space-between",
      gap: "10px",
      fontSize: "11px",
      color: "rgba(255,255,255,0.6)",
      marginTop: "4px",
    }}
  >
    <span style={{ flexShrink: 0 }}>{label}</span>
    <span style={{ color: "rgba(255,255,255,0.9)", textAlign: "right" }}>{children}</span>
  </div>
);

// Phrased the same way the AI's own prompt text describes standing orders
// (promptContext.js's buildPendingUnitOrdersText), so the UI and the model never
// tell the player two different stories about the same order.
const describeOrder = (unit, order) => {
  if (!order) return null;
  if (order.kind === "patrol") {
    return `Patrolling · ${Math.round(order.radiusKm)} km station`;
  }
  const remaining = Math.round(kmOnMap(unit.lat, unit.lng, order.toLat, order.toLng));
  const destination =
    order.targetLabel || `${order.toLat.toFixed(1)}, ${order.toLng.toFixed(1)}`;
  return `En route to ${destination} — about ${remaining} km to go`;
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
    setOrderError("");
    if (value !== null) setAnimKey((key) => key + 1);
  };

  _dismiss = () => setDismissing(true);

  // Keep the shown unit in sync with controller state; auto-dismiss if it dies.
  useEffect(() => {
    const unsubscribe = subscribeUnits(() => {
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

  // On a phone the card and a bottom panel would share one spot at the
  // bottom of the screen, the card underneath: it tells the HUD it opened,
  // and the HUD shuts the panel (GameUI/main.jsx).
  useEffect(() => {
    if (isMobile && selection) window.dispatchEvent(new CustomEvent(MAP_CARD_OPENED));
  }, [isMobile, selection]);

  // Back on a phone closes the card (runtime/backToClose.js).
  useBackToClose(Boolean(selection && unit) && !dismissing, () => setDismissing(true));

  if (!selection || !unit || (!asSheet && !screenPos)) return null;

  const POPUP_WIDTH = 240;
  const isOwn = unit.ownerCode === getPlayerCode();
  // What stops this formation being given a map Move (garrison, pending
  // confirmation, committed to a battle) — "" when it can be moved.
  const moveBlocked = isOwn ? unitMapMoveBlockReason(unit, getPlayerCode()) : "notMine";
  const canMove = isOwn && moveBlocked === "";
  // Strength is a percentage of established strength, so the bar is the value.
  const strengthPct = Math.max(2, Math.min(100, unit.strength));
  const orderText = describeOrder(unit, order);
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

  return createPortal(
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
        style={{
          backgroundColor: "rgba(24, 24, 27, 0.96)",
          backdropFilter: "blur(4px)",
          WebkitBackdropFilter: "blur(4px)",
          borderRadius: "12px",
          overflow: asSheet ? "auto" : "hidden",
          maxHeight: asSheet ? (isMobile ? SHEET_MAX_HEIGHT : SIDEWAYS_SHEET_MAX_HEIGHT) : undefined,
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

          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "11px", color: "rgba(255,255,255,0.7)", marginBottom: "3px" }}>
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

          {postureText && <InfoRow label="Posture">{postureText}</InfoRow>}
          {orderText && <InfoRow label="Orders">{orderText}</InfoRow>}
          {!postureText && <InfoRow label="Status">{unit.status}</InfoRow>}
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
              {(canMove || order) && (
                <div data-unit-map-actions="" style={{ display: "flex", gap: "5px", marginTop: "10px" }}>
                  {canMove && (
                    <ActionButton
                      label="Move"
                      action="move"
                      tone="primary"
                      disabled={turnRunning || holding}
                      onClick={beginMove}
                    />
                  )}
                  {order && (
                    <ActionButton
                      label={holding ? "Holding…" : "Hold position"}
                      action="hold"
                      tone="neutral"
                      disabled={turnRunning || holding || disbanding}
                      onClick={hold}
                    />
                  )}
                </div>
              )}
              {moveBlocked === "garrison" && (
                <div data-unit-note="garrison" style={{ marginTop: "10px", fontSize: "10.5px", lineHeight: 1.45, color: "rgba(255,255,255,0.55)" }}>
                  {UNIT_MAP_ORDER_MESSAGES.garrison}
                </div>
              )}
              {/* Intent, not control: this queues an action for the AI to weigh on
                  the next jump. Nothing on the map moves now. */}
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
                  marginTop: "10px",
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
  );
};

export default UnitPopup;
