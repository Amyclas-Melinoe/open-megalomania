/*! Open Historia — map feature (city/structure) selection UI © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useMap } from "react-map-gl/maplibre";
import { getWorldStateSnapshot, useWorldState } from "../Map/useWorldState.js";
import { getPlayerCode, setInteractionMode } from "../Map/unitsController.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { approximateMark, canSettleStructure, saveSettledStructure } from "../../runtime/structurePlacement.js";
import { logDebugEvent } from "../../runtime/debugLog.js";
import { useCountryDisplayName } from "../../runtime/polityNames.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { APP_HEIGHT, MAP_CARD_OPENED, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP, useShortTouchScreen } from "../../runtime/mobileUi.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { dismissRegionPopup, onRegionSelected } from "./Regions.jsx";
import { dismissUnitPopup } from "./Units.jsx";
import { isSameFeatureSelection, useCardScreenPos } from "./mapCards.js";
import { useEventsById } from "./eventLookup.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { resolveSiteActions } from "./siteActions.js";
import { playerOwnsSite, resolveSiteControl, siteCaptureJobsFor } from "./siteActions.js";
import { findCapturableSite } from "../../runtime/regionControl.js";
import { CAPTURE_PAUSE_TEXT, captureStatusLabel } from "../Map/operationalMapFeatures.js";
import { requestConstructionFocus } from "../GameUI/constructionOpen.js";

let _setSelection = null;
let _currentSelection = null;
let _dismiss = null;

// Called by the map click dispatcher (Nations.jsx) when a city or a built
// structure (world.markers) is clicked. The payload is everything the popup
// shows — cities are stateless tile features, so it all rides the click:
// { source: "city"|"marker", id?, name, kind?, population?, capital?, tier?, lng, lat,
//   hostRegionName?, hostRegion? } — hostRegion is the region under it, as a
//   region click hands it to onRegionSelected.
export const onFeatureSelected = (payload) => {
  if (!_setSelection || !payload?.name) return;

  if (isSameFeatureSelection(_currentSelection, payload)) {
    _dismiss?.();
    return;
  }
  if (_currentSelection) _dismiss?.();
  _setSelection(payload);
};

// Search opens a feature without a click's toggle, so landing on the one already open leaves it open.
export const focusFeature = (payload) => {
  if (!_setSelection || !payload?.name) return;
  _setSelection(payload);
};

// Called when another selection (unit, region, empty space) takes over.
export const dismissFeaturePopup = () => {
  if (_currentSelection) _dismiss?.();
};

// DOM-side emoji per kind (the on-map glyphs are font-limited; the popup isn't).
const KIND_EMOJI = [
  [/city|town|settlement|metropolis|capital/, "🏙"],
  [/military base|army base|fort|fortress|barracks|garrison|outpost|citadel|castle/, "🏰"],
  [/bunker|shelter/, "🛡"],
  [/missile|silo|launch/, "🚀"],
  [/embassy|consulate/, "🏛"],
  [/port|harbor|harbour|naval/, "⚓"],
  [/airbase|airfield|airport|air base/, "✈"],
  [/nuclear|reactor|plant|power/, "⚡"],
  [/factory|industrial|refinery|mine/, "🏭"],
  [/radar|listening|intelligence|spy/, "📡"],
  [/monument|memorial|shrine|temple|cathedral|mosque/, "🗿"],
];

const emojiForKind = (kind) => {
  const normalized = String(kind || "").toLowerCase();
  for (const [pattern, emoji] of KIND_EMOJI) {
    if (pattern.test(normalized)) return emoji;
  }
  return "📍";
};

const titleCase = (value) =>
  String(value || "")
    .split(/\s+/)
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1) : word))
    .join(" ");

const finiteNumber = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const TIER_LABEL = { 1: "Town", 2: "City", 3: "Major city", 4: "Capital" };

const MARKER_STATUS_META = {
  planned: { label: "Planned", color: "#e4e4e7" },
  under_construction: { label: "Under construction", color: "#fcd34d" },
  active: { label: "Active", color: "#86efac" },
  damaged: { label: "Damaged", color: "#fca5a5" },
  inactive: { label: "Inactive", color: "#d1d1d5" },
  abandoned: { label: "Abandoned", color: "#fdba74" },
  destroyed: { label: "Destroyed", color: "#f87171" },
};

const markerStatusMeta = (status) =>
  MARKER_STATUS_META[String(status || "").trim().toLowerCase()] || MARKER_STATUS_META.active;


const ANIM_ID = "feature-popup-anims";
if (typeof document !== "undefined" && !document.getElementById(ANIM_ID)) {
  const style = document.createElement("style");
  style.id = ANIM_ID;
  style.textContent = `
  @keyframes featurePopupFadeIn {
    from { opacity: 0; transform: translateY(calc(-100% + 10px)); }
    to   { opacity: 1; transform: translateY(-100%); }
  }
  @keyframes featurePopupFadeOut {
    from { opacity: 1; transform: translateY(-100%); }
    to   { opacity: 0; transform: translateY(calc(-100% + 10px)); }
  }
  @keyframes featureSheetFadeIn {
    from { opacity: 0; transform: translateY(10px); }
    to   { opacity: 1; transform: none; }
  }
  @keyframes featureSheetFadeOut {
    from { opacity: 1; transform: none; }
    to   { opacity: 0; transform: translateY(10px); }
  }`;
  document.head.appendChild(style);
}

// On a phone the card is a sheet across the bottom of the screen: anchored at
// the place, a 220 px card ran off the side of a 375 px screen whenever the
// place was near an edge. It sits above the toolbar and the advisor button
// (4rem tall, 0.5rem up), stops 6rem short of the top for the date bar, and
// scrolls if it is taller than that leaves.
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

const settleButton = {
  flex: 1,
  background: "rgba(255,255,255,0.08)",
  border: "1px solid rgba(255,255,255,0.18)",
  borderRadius: "6px",
  color: "white",
  cursor: "pointer",
  fontSize: "11px",
  fontWeight: 700,
  padding: "5px 8px",
};

const DetailRow = ({ label, value }) => (
  <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", fontSize: "11px", color: "rgba(255,255,255,0.6)", marginTop: "3px" }}>
    <span style={{ flexShrink: 0 }}>{label}</span>
    <span style={{ color: "rgba(255,255,255,0.9)", textAlign: "right", wordBreak: "break-word" }}>{value}</span>
  </div>
);

const FeaturePopup = () => {
  const isMobile = useIsMobile();
  // A sheet on a phone, and on a phone held sideways (runtime/mobileUi.js).
  const shortTouch = useShortTouchScreen();
  const asSheet = isMobile || shortTouch;
  const [selection, setSelection] = useState(null);
  const [animKey, setAnimKey] = useState(0);
  const [dismissing, setDismissing] = useState(false);
  const { current: map } = useMap();
  const { markers, economy, economyDefinition } = useWorldState();
  // The player's country from the live game record, kept reactive so the site
  // buttons appear as soon as the game is read (and follow a change of player).
  const playerCountry = useRuntimeState("game", (game) => String(game?.country || ""));

  _setSelection = (value) => {
    _currentSelection = value;
    setDismissing(false);
    setSelection(value);
    if (value !== null) setAnimKey((key) => key + 1);
  };

  _dismiss = () => setDismissing(true);

  // A selected structure tracks live world state: identity-preserving updates
  // refresh the popup, while only true canonical removal closes it. Lifecycle
  // states such as damaged/abandoned/destroyed remain inspectable historical canon.
  // A ledger economy site (MarkersLayer's synthetic marker) is not in
  // world.markers, so its click payload stands in for the live record.
  const liveMarker = selection?.source === "marker"
    ? markers.find((marker) => marker.id === selection.id) ?? (selection.synthetic ? selection : null)
    : null;

  // Expand / Retool / Demolish for an owned, live economy site. Null for cities
  // and for landmarks, so those cards render unchanged.
  const siteActions = resolveSiteActions({
    marker: liveMarker,
    economy,
    definition: economyDefinition,
    player: playerCountry || getPlayerCode(),
    world: getWorldStateSnapshot(),
  });
  const siteOccupied = siteActions?.occupied === true;
  // Stage 3 control info: nominal sovereign vs the power that actually holds
  // the place, whether its region is contested and who holds each key
  // settlement, plus any running capture job for this marker / bound token.
  // Read from the map world snapshot, which follows oh:world-updated.
  const controlWorld = getWorldStateSnapshot() ?? null;
  const controlSite = liveMarker && controlWorld ? findCapturableSite(controlWorld, liveMarker.id) : null;
  const siteControl = resolveSiteControl({ world: controlWorld, marker: liveMarker, site: siteActions });
  const captureJob = liveMarker && controlWorld
    ? siteCaptureJobsFor(controlWorld, {
      markerId: liveMarker.id,
      tokenId: liveMarker.economySite?.tokenId || controlSite?.tokenId || "",
    })[0] ?? null
    : null;
  const playerCode = playerCountry || getPlayerCode();
  // The player still owns the ground but another power controls it: no site
  // actions until it is retaken, and the card says why.
  const lostControl = Boolean(siteActions && !siteActions.owned && siteActions.reason === "foreign"
    && siteActions.sovereign && siteActions.controller
    && playerOwnsSite(siteActions.sovereign, playerCode, controlWorld));

  useEffect(() => {
    if (selection?.source === "marker" && !liveMarker) _dismiss?.();
  }, [selection, liveMarker]);

  // On a phone every card is a sheet in the same place, so a place opened from
  // Search (focusFeature, which skips the map's click dispatcher) would land on
  // top of a region or unit card still open underneath. One card at a time, as
  // a click already gets.
  useEffect(() => {
    if (!asSheet || !selection) return;
    dismissRegionPopup();
    dismissUnitPopup();
  }, [asSheet, selection]);

  const finishDismiss = () => {
    _currentSelection = null;
    setSelection(null);
    setDismissing(false);
  };

  const handleAnimationEnd = (e) => {
    if (e.animationName !== "featurePopupFadeOut" && e.animationName !== "featureSheetFadeOut") return;
    finishDismiss();
  };

  // A phone's sheet follows no point on the map, so nothing is tracked
  // (mapCards.js).
  const screenPos = useCardScreenPos(
    map,
    selection ? { lng: selection.lng, lat: selection.lat } : null,
    Boolean(selection) && !asSheet,
  );

  // A card that is not on screen has no fade-out to play, and the fade's end
  // is what clears the selection: without this a dismiss left it selected.
  useEffect(() => {
    if (dismissing && !asSheet && !screenPos) finishDismiss();
  }, [dismissing, asSheet, screenPos]);

  // Hook order must not depend on the selection — called before any return.
  const ownerName = useCountryDisplayName(siteActions?.owner || liveMarker?.ownerCode || selection?.ownerCode || "");
  const sovereignName = useCountryDisplayName(siteControl.sovereign || siteActions?.owner || liveMarker?.ownerCode || selection?.ownerCode || "");
  const controllerName = useCountryDisplayName(siteControl.controller || siteActions?.owner || liveMarker?.ownerCode || selection?.ownerCode || "");
  // The last two events that built or changed a structure, newest first, read
  // through the cache the unit card shares (eventLookup.js).
  const sourceEvents = useEventsById(
    Array.isArray(liveMarker?.sourceEventIds) ? liveMarker.sourceEventIds.slice(-2).reverse() : [],
  );

  // On a phone the card and a bottom panel would share one spot at the
  // bottom of the screen, the card underneath: it tells the HUD it opened,
  // and the HUD shuts the panel (GameUI/main.jsx).
  useEffect(() => {
    if (isMobile && selection) window.dispatchEvent(new CustomEvent(MAP_CARD_OPENED));
  }, [isMobile, selection]);

  // Back on a phone closes the card (runtime/backToClose.js).
  useBackToClose(Boolean(selection) && !dismissing, () => setDismissing(true));

  if (!selection || (!asSheet && !screenPos)) return null;

  const feature = liveMarker
    ? { ...selection, ...liveMarker }
    : selection;

  const isCity = selection.source === "city";
  // A structure given an approximate placement because its town is not on the
  // map (AI/placement.js): everyone sees the note; the player settles their own,
  // or their puppets', with Accept or Move (runtime/structurePlacement.js).
  const approximate = isCity ? null : approximateMark(liveMarker);
  const settleable = Boolean(approximate)
    && canSettleStructure(liveMarker, { playerCountry: getPlayerCode(), world: getWorldStateSnapshot() ?? {} });
  const kind = isCity
    ? (feature.capital === "primary" ? "Capital city" : TIER_LABEL[feature.tier] || "City")
    : titleCase(feature.kind || "Landmark");
  const population = Number(feature.population);
  const statusMeta = markerStatusMeta(feature.status);
  // A bound site under enemy occupation stays Active in world.markers; the
  // ledger token knows better, so the card says Occupied until liberated.
  const statusLabel = siteOccupied ? "Occupied" : statusMeta.label;
  const statusColor = siteOccupied ? "#fbbf24" : statusMeta.color;

  // An economy site's binding: the type label comes from the scenario's
  // definition (or the binding's own label), and capacity/reserve from the live
  // ledger token for a runtime site, else from the authored Workshop binding.
  // Absent for every other feature, so those cards render unchanged.
  const economyBinding = feature.economySite && typeof feature.economySite === "object" ? feature.economySite : null;
  const economyTypes = Array.isArray(economyDefinition?.tokens?.types) ? economyDefinition.tokens.types : [];
  const economyType = economyBinding
    ? economyTypes.find((entry) => entry && entry.id === economyBinding.type) ?? null
    : null;
  const economyToken = economyBinding?.tokenId && economy?.tokens && typeof economy.tokens === "object"
    ? (Array.isArray(economy.tokens)
      ? economy.tokens.find((entry) => entry && (entry.id === economyBinding.tokenId || entry.tokenId === economyBinding.tokenId))
      : economy.tokens[economyBinding.tokenId])
    : null;
  const bindingType = economyBinding
    ? (economyType?.label || economyBinding.label || economyBinding.type || "")
    : "";
  const bindingCapacity = economyBinding
    ? finiteNumber(economyToken?.capacity ?? economyBinding.capacity)
    : null;
  const bindingReserve = economyBinding
    ? finiteNumber(economyToken?.reserve ?? economyBinding.reserve)
    : null;

  const POPUP_WIDTH = 220;

  // From a city or structure to the region under it, as a click on that
  // region would open it (Nations.jsx hands over the region's selection).
  const openHostRegion = () => {
    const hostRegion = feature.hostRegion;
    if (!hostRegion) return;
    _dismiss?.();
    onRegionSelected(hostRegion);
  };

  // A site shortcut closes the card and opens the Construction drawer on the
  // same site and action (GameUI/constructionOpen.js → main.jsx → drawer).
  const openSiteAction = (action) => {
    if (!siteActions?.available) return;
    const request = requestConstructionFocus({ siteId: siteActions.siteId, action });
    if (request) _dismiss?.();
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
        // Above the phone's HUD dock (9997) so a bottom sheet's action buttons
        // and details are never drawn under the dock icons; below Search (9999)
        // and the full-screen drawers (10040).
        zIndex: asSheet ? 9998 : 21,
        pointerEvents: dismissing ? "none" : "auto",
        animation: dismissing
          ? `${asSheet ? "featureSheetFadeOut" : "featurePopupFadeOut"} 0.18s cubic-bezier(0.4, 0, 1, 1) both`
          : `${asSheet ? "featureSheetFadeIn" : "featurePopupFadeIn"} 0.22s cubic-bezier(0.22, 1, 0.36, 1) both`,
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
          <span style={{ fontSize: "1.5rem", lineHeight: 1 }}>
            {isCity ? (feature.capital === "primary" ? "⭐" : "🏙") : emojiForKind(feature.kind)}
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 700, fontSize: "13px", wordBreak: "break-word" }}>{feature.name}</div>
            <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "5px", marginTop: "1px" }}>
              <span style={{ fontSize: "11px", color: "rgba(255,255,255,0.6)" }}>
                Map Feature · {kind}
              </span>
              {!isCity ? (
                <span style={{
                  border: `1px solid ${statusColor}55`,
                  borderRadius: "999px",
                  color: statusColor,
                  fontSize: "9px",
                  fontWeight: 800,
                  letterSpacing: "0.04em",
                  padding: "1px 5px",
                  textTransform: "uppercase",
                }}>
                  {statusLabel}
                </span>
              ) : null}
            </div>
          </div>
          <button
            className="oh-tap"
            aria-label="Close feature card"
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
          {/* Stage 3: markers and sites name the nominal sovereign and the power
              that actually controls them; a plain city with no control data
              keeps the old Owner row. */}
          {siteControl.hasControl && (siteControl.sovereign || siteControl.controller) ? (
            <>
              {siteControl.sovereign ? <DetailRow label="Sovereign" value={sovereignName || siteControl.sovereign} /> : null}
              {siteControl.controller ? <DetailRow label="Controller" value={controllerName || siteControl.controller} /> : null}
            </>
          ) : ownerName ? <DetailRow label="Owner" value={ownerName} /> : null}
          {Number.isFinite(population) && population > 0 ? (
            <DetailRow label="Population" value={population.toLocaleString()} />
          ) : null}
          {!isCity ? <DetailRow label="Status" value={statusLabel} /> : null}
          {economyBinding && bindingType ? <DetailRow label="Type" value={bindingType} /> : null}
          {bindingCapacity !== null ? <DetailRow label="Capacity" value={bindingCapacity.toLocaleString()} /> : null}
          {bindingReserve !== null ? <DetailRow label="Reserve" value={bindingReserve.toLocaleString()} /> : null}
          {feature.foundedAt ? <DetailRow label="Founded" value={feature.foundedAt} /> : null}
          {!isCity && feature.updatedDate && feature.updatedDate !== feature.foundedAt ? (
            <DetailRow label="Last changed" value={feature.updatedDate} />
          ) : null}
          {/* The names it had before the AI renamed it, which the AI is still told. */}
          {!isCity && Array.isArray(feature.aliases) && feature.aliases.length > 0 ? (
            <DetailRow label="Formerly" value={feature.aliases.join(", ")} />
          ) : null}
          {!isCity && sourceEvents.length > 0 ? (
            <DetailRow
              label="Events"
              value={sourceEvents.map((event) => (
                <span key={event.id} style={{ display: "block" }}>
                  {event.date ? `${(formatGameDateReadable(event.date) || event.date)} — ${event.title}` : event.title}
                </span>
              ))}
            />
          ) : null}
          {/* The region it stands in, which leads on to that region's card;
              coordinates only where there is none (a structure at sea). */}
          {feature.hostRegionName ? (
            <DetailRow
              label="Region"
              value={feature.hostRegion ? (
                <button
                  className="oh-tap-row"
                  onClick={openHostRegion}
                  title="Open the region's card"
                  style={{ background: "none", border: "none", padding: 0, color: "#2bc1f3", cursor: "pointer", font: "inherit", textAlign: "right", textDecoration: "underline", wordBreak: "break-word" }}
                >
                  {feature.hostRegionName}
                </button>
              ) : feature.hostRegionName}
            />
          ) : (
            <DetailRow label="Location" value={`${feature.lat.toFixed(2)}, ${feature.lng.toFixed(2)}`} />
          )}
          {feature.note ? (
            <div style={{ marginTop: "8px", fontSize: "11px", lineHeight: 1.45, color: "rgba(255,255,255,0.75)" }}>
              {feature.note}
            </div>
          ) : null}
          {/* Operational control in plain words: controlled by whom, or
              contested with every key settlement's holder named. */}
          {siteControl.hasControl && (
            <div
              data-feature-control=""
              data-feature-control-state={siteControl.contested ? "contested" : "controlled"}
              style={{ marginTop: "8px", paddingTop: "7px", borderTop: "1px solid rgba(255,255,255,0.12)" }}
            >
              <div style={{ fontSize: "9px", fontWeight: 800, letterSpacing: "0.07em", textTransform: "uppercase", color: "rgba(255,255,255,0.45)", marginBottom: "4px" }}>
                Control
              </div>
              <div data-feature-control-summary="" style={{ fontSize: "11px", lineHeight: 1.45, color: "rgba(255,255,255,0.82)", overflowWrap: "anywhere" }}>
                {siteControl.contested ? (
                  <>
                    <span style={{ color: "#fcd34d", fontWeight: 700 }}>Region contested</span>
                    {siteControl.keys.length > 0 ? (
                      <> — {siteControl.keys.map((key, index) => (
                        <span key={key.id || index} data-feature-control-key={key.id || ""}>
                          {index > 0 ? "; " : ""}
                          <span data-no-translate>{key.name}</span> Held by <span data-no-translate>{key.controller || "nobody"}</span>
                        </span>
                      ))}</>
                    ) : null}
                    .
                  </>
                ) : siteControl.keys.length > 0 && siteControl.controller ? (
                  <>
                    <span style={{ color: "#86efac", fontWeight: 700 }}>Region controlled</span>
                    {" — every key settlement here is held by "}
                    <span data-no-translate>{siteControl.regionController || siteControl.controller}</span>.
                  </>
                ) : siteControl.controller ? (
                  <>
                    <span style={{ color: "#86efac", fontWeight: 700 }}>Site held</span>
                    {" — "}
                    <span data-no-translate>{siteControl.controller}</span>
                    {" operates it."}
                  </>
                ) : null}
              </div>
              <div data-feature-control-rights="" style={{ marginTop: "3px", fontSize: "11px", lineHeight: 1.45, color: "rgba(255,255,255,0.64)", overflowWrap: "anywhere" }}>
                {siteControl.contested
                  ? "Each side keeps the key settlements, sites and facilities it holds; region-wide control waits until one side holds every key. "
                  : "Facilities, output, supply and manpower follow the controller. "}
                {siteControl.sovereign && siteControl.controller
                  && siteControl.sovereign.toLowerCase() !== siteControl.controller.toLowerCase()
                  ? <>Sovereignty stays with <span data-no-translate>{sovereignName || siteControl.sovereign}</span>.</>
                  : "Sovereignty is unchanged."}
              </div>
            </div>
          )}
          {/* A running capture job for this site or its bound economy site. */}
          {captureJob && (
            <div
              data-feature-capture={captureJob.paused ? "paused" : "capturing"}
              data-feature-capture-target={captureJob.targetId || ""}
              data-feature-capture-paused={captureJob.paused || ""}
              data-feature-capture-progress={String(captureJob.progressHours)}
              data-feature-capture-required={String(captureJob.requiredHours)}
              style={{ marginTop: "8px", paddingTop: "7px", borderTop: "1px solid rgba(255,255,255,0.12)" }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                <span data-feature-capture-status="" style={{ fontSize: "11px", fontWeight: 800, color: captureJob.paused ? "#fcd34d" : "#8ecbe8" }}>
                  {captureStatusLabel(captureJob)}
                </span>
              </div>
              <div style={{ marginTop: "2px", fontSize: "11px", lineHeight: 1.45, color: "rgba(255,255,255,0.68)", overflowWrap: "anywhere" }}>
                {captureJob.captor ? (
                  <>Capturing power: <span data-no-translate style={{ color: "rgba(255,255,255,0.9)", fontWeight: 700 }}>{captureJob.captor}</span>. </>
                ) : null}
                {captureJob.paused
                  ? (CAPTURE_PAUSE_TEXT[captureJob.paused] || "Progress is paused.")
                  : "The site changes hands when the timer finishes."}
                {" "}Progress <span data-no-translate>{captureJob.progressHours.toFixed(1)}</span> of <span data-no-translate>{captureJob.requiredHours}</span> hours.
              </div>
            </div>
          )}
          {siteActions && siteActions.available ? (
            <div data-feature-site-actions="" style={{ marginTop: "9px", paddingTop: "8px", borderTop: "1px solid rgba(255,255,255,0.12)" }}>
              <div style={{ fontSize: "9px", fontWeight: 800, letterSpacing: "0.07em", textTransform: "uppercase", color: "rgba(255,255,255,0.45)", marginBottom: "5px" }}>
                Site actions
              </div>
              <div style={{ display: "flex", gap: "5px" }}>
                {siteActions.actions.map((action) => (
                  <button
                    key={action}
                    type="button"
                    className="oh-tap"
                    data-feature-site-action={action}
                    onClick={() => openSiteAction(action)}
                    style={{
                      ...settleButton,
                      ...(action === "demolish" ? { borderColor: "rgba(248,113,113,0.42)", background: "rgba(239,68,68,0.12)", color: "#fca5a5" } : null),
                    }}
                  >
                    {action === "expand" ? "Expand" : action === "retool" ? "Retool" : "Demolish"}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {siteActions && siteActions.owned && siteActions.reason === "occupied" ? (
            <div data-feature-site-note="occupied" role="status" style={{ marginTop: "8px", fontSize: "11px", lineHeight: 1.45, color: "#fbbf24" }}>
              {`Occupied by ${siteActions.occupiedBy || "another power"} — this site can't be worked until it is liberated.`}
            </div>
          ) : null}
          {siteActions && siteActions.owned && siteActions.reason === "busy" ? (
            <div data-feature-site-note="busy" role="status" style={{ marginTop: "8px", fontSize: "11px", lineHeight: 1.45, color: "rgba(255,255,255,0.72)" }}>
              Work or a change order is already under way on this site.
            </div>
          ) : null}
          {lostControl ? (
            <div data-feature-site-note="controlled-by-other" role="status" style={{ marginTop: "8px", fontSize: "11px", lineHeight: 1.45, color: "#fbbf24" }}>
              {`Held by ${controllerName || siteActions.controller} — this site now works for whoever controls it. Take it back to use its facilities again.`}
            </div>
          ) : null}
          {!isCity && approximate ? (
            // Each case one whole sentence, so a language can reorder it (docs/i18n.md).
            <div style={{ marginTop: "8px", fontSize: "11px", lineHeight: 1.45, color: "rgba(255,210,120,0.9)" }}>
              {approximate.unnamed
                ? (approximate.near
                  ? `No place was given for this, so it was placed near ${approximate.near} in ${approximate.country}.`
                  : `No place was given for this, so it was placed in ${approximate.country}.`)
                : approximate.near
                  ? `${approximate.asked} isn't on this map, so this was placed near ${approximate.near} in ${approximate.country}.`
                  : `${approximate.asked} isn't on this map, so this was placed in ${approximate.country}.`}
            </div>
          ) : null}
          {!isCity && settleable ? (
            <div style={{ display: "flex", gap: "6px", marginTop: "8px" }}>
              <button
                className="oh-tap"
                onClick={() => {
                  void saveSettledStructure(feature.id)
                    .catch((error) => logDebugEvent("warn", "[map] Accepting the structure's place failed.", error));
                }}
                style={settleButton}
              >
                Accept
              </button>
              <button
                className="oh-tap"
                onClick={() => {
                  setInteractionMode({ kind: "structure-place", markerId: feature.id });
                  setDismissing(true);
                }}
                style={settleButton}
              >
                Move
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default FeaturePopup;
