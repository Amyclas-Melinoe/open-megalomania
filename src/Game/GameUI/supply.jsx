/*! Open Megalomania — fork: player Supply & Manpower drawer, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// A lazy right-hand drawer beside the Ledger, Construction, Industry and the
// Advisor. It READS the live world the units controller has adopted (and
// re-reads it on every units-controller emit, so a time skip or an order shows
// up at once) and asks runtime/supply.js for the numbers; it never computes
// supply rules and never writes the world itself. The only write is raising a
// formation, which goes through the units controller's raiseUnit so it takes
// the same path as any other player order.
//
// What it shows:
//   - stock / cap, daily yield (cities + facilities), daily upkeep, net and
//     manpower, with a plain warning when the power is in shortfall;
//   - where supply comes from: controlled key settlements and facilities, and
//     the regions that are contested (and so pay nothing);
//   - every formation's strength, readiness bar, upkeep and state, with a
//     "Combat ineffective" badge at 60% readiness or less;
//   - a raise-formation form (echelon, class, own key settlement, optional
//     name, manpower cost preview);
//   - a switch for the key-settlement map overlay (localStorage "oh:supply-overlay"
//     plus the "oh:supply-overlay" window event that OperationalLayers.jsx
//     listens for; on by default);
//   - other powers' stock and shortfall at a glance.
//
// Flat neutral surfaces and text, like the Ledger/Construction/Industry
// drawers: shared grey tokens first, the theme's overlay cards where set.
// Phone width: the drawer is the whole screen, the summary cards reflow, and
// every row stacks instead of forming a wide table.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ADVISOR_SLIDE } from "./advisorSlide.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP } from "../../runtime/mobileUi.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { ECHELONS, ECHELON_IDS, MANEUVER_CLASSES, echelonLabel, maneuverClassLabel } from "../../runtime/unitEchelons.js";
import {
  getPlayerCode,
  getWorldSnapshot,
  raiseUnit,
  startUnitsSync,
  subscribeUnits,
} from "../Map/unitsController.js";
import AlliedAccessPanel from "./AlliedAccessPanel.jsx";
import { activeLogisticsGrants, describeAccessScopes } from "../../runtime/logisticsAccess.js";
import { keySettlementList } from "../../runtime/regionControl.js";
import {
  SUPPLY_MESSAGES,
  formationManpowerCost,
  regionControlMap,
  supplyOverview,
} from "../../runtime/supply.js";

const SUPPLY_PANEL_WIDTH = "min(25rem, calc(100vw - 1rem))";

// The map overlay switch writes this and announces it as a window event.
const OVERLAY_STORAGE_KEY = "oh:supply-overlay";
const OVERLAY_EVENT = "oh:supply-overlay";

// The classes a player may raise (raiseFormation's own list): ground and air
// defence formations, not air wings or fleets.
const RAISE_CLASSES = Object.freeze(["infantry", "irregular", "armour", "mechanized", "artillery", "garrison"]);
const DEFAULT_RAISE_ECHELON = "battalion";
const DEFAULT_RAISE_CLASS = "infantry";

// Facility type ids → the words a player reads. Same names as the Construction
// drawer and the Ledger; kept local so the drawers load independently.
const FACILITY_LABELS = Object.freeze({
  factory: "Factory",
  power: "Power station",
  onshore_rig: "Onshore oil rig",
  offshore_rig: "Offshore oil rig",
  metal_mine: "Metal mine",
  rare_mine: "Rare-earth mine",
});
const facilityLabel = (type) => {
  const key = String(type ?? "").trim();
  if (FACILITY_LABELS[key]) return FACILITY_LABELS[key];
  const plain = key.replace(/_/g, " ").trim();
  return plain ? plain.charAt(0).toUpperCase() + plain.slice(1) : "Facility";
};

// ---- formatting -------------------------------------------------------------

const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const formatNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? numberFormat.format(n) : "—";
};
const formatSigned = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || Math.abs(n) < 1e-9) return "0";
  const text = formatNumber(Math.abs(n));
  return n > 0 ? `+${text}` : `-${text}`;
};
const formatPercent = (value) => {
  const n = Number(value);
  return `${Math.round(Math.max(0, Math.min(100, Number.isFinite(n) ? n : 0)))}%`;
};
const clampPercent = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
};

// How short a power is, as a 0..1 share of the tick's upkeep. supplyOverview
// carries both `shortfall` and `shortfallRatio`; accept either, and a plain
// boolean/amount from a hand-written fixture still reads as "in shortfall".
const shortfallRatioOf = (row) => {
  const raw = row?.shortfallRatio !== undefined ? row.shortfallRatio : row?.shortfall;
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.max(0, Math.min(1, raw));
  return raw ? 1 : 0;
};
const inShortfallOf = (row) => shortfallRatioOf(row) > 0 || Boolean(row?.shortfall);

const readOverlayPref = () => {
  try {
    return localStorage.getItem(OVERLAY_STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
};

// Every formation's one-word state: combat ineffectiveness first (it is the
// thing that loses fights), then an engagement in progress, then whether the
// power is short, else supplied.
const supplyStateOf = (unit, inShortfall) => {
  if (unit?.combatIneffective === true) return { label: "Combat ineffective", tone: "bad" };
  const status = String(unit?.status ?? "").trim().toLowerCase();
  if (status === "engaged") return { label: "Engaged", tone: "info" };
  if (status === "withdrawing") return { label: "Withdrawing", tone: "info" };
  if (status === "routed") return { label: "Routed", tone: "warn" };
  if (inShortfall) return { label: "Short supply", tone: "warn" };
  return { label: "Supplied", tone: "ok" };
};

const readinessColorOf = (unit) => {
  if (unit?.combatIneffective === true) return "#f87171";
  const readiness = Number(unit?.readiness);
  const value = Number.isFinite(readiness) ? readiness : 100;
  if (value <= 60) return "#f87171";
  if (value < 80) return "#fbbf24";
  return "#4ade80";
};

const formationTypeLine = (unit) => {
  const echelon = echelonLabel(unit?.echelon);
  const klass = maneuverClassLabel(unit?.maneuverClass) || String(unit?.maneuverClass ?? "");
  return [echelon, klass].filter(Boolean).join(" · ");
};

const unitNameOf = (unit) => String(unit?.name || unit?.id || "Formation");

// ---- flat styles ------------------------------------------------------------

const cardStyle = {
  border: "1px solid var(--oh-grey-border, rgba(255,255,255,.1))",
  borderRadius: "12px",
  background: "var(--oh-ui-overlay-card, rgba(255,255,255,.035))",
  padding: ".6rem .68rem",
  minWidth: 0,
  boxSizing: "border-box",
};
const sectionStyle = { display: "flex", flexDirection: "column", gap: ".34rem", minWidth: 0 };
const sectionHeadStyle = { display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: ".5rem", flexWrap: "wrap", padding: "0 .1rem" };
const sectionTitleStyle = { margin: 0, fontSize: ".74rem", fontWeight: 850, letterSpacing: ".02em", color: "var(--oh-grey-text, #e7e7ea)" };
const sectionNoteStyle = { fontSize: ".58rem", lineHeight: 1.35, color: "var(--oh-grey-muted, rgba(231,231,234,.58))" };
const cardTitleStyle = { fontSize: ".82rem", fontWeight: 800, color: "var(--oh-grey-text, #e7e7ea)" };
const cardProseStyle = { margin: ".3rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-muted, rgba(231,231,234,.62))" };
const emptyProseStyle = { margin: 0, fontSize: ".68rem", lineHeight: 1.5, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" };
const inlineValueStyle = { color: "var(--oh-grey-text, #e7e7ea)", fontWeight: 800 };
const closeButtonStyle = { background: "none", border: "none", color: "var(--oh-grey-muted, rgba(255,255,255,0.55))", cursor: "pointer", fontSize: "1.35rem", lineHeight: 1, padding: "0 0 0 0.4rem", display: "flex", alignItems: "center" };
const engineBadgeStyle = { display: "inline-flex", alignItems: "center", border: "1px solid var(--oh-grey-border, rgba(255,255,255,.1))", borderRadius: "999px", background: "var(--oh-ui-overlay-card, rgba(255,255,255,.04))", color: "var(--oh-grey-muted, rgba(231,231,234,.6))", fontSize: ".58rem", fontWeight: 700, letterSpacing: ".02em", lineHeight: 1.25, padding: ".14rem .48rem" };
const metaRowStyle = { display: "flex", flexWrap: "wrap", gap: ".1rem .7rem", fontSize: ".62rem", lineHeight: 1.45, color: "var(--oh-grey-faint, rgba(231,231,234,.46))" };

const statCardStyle = { ...cardStyle, display: "flex", flexDirection: "column", gap: ".14rem", padding: ".5rem .55rem" };
const statLabelStyle = { fontSize: ".6rem", fontWeight: 750, letterSpacing: ".03em", textTransform: "uppercase", color: "var(--oh-grey-muted, rgba(231,231,234,.58))" };
const statValueStyle = { fontSize: ".98rem", fontWeight: 850, lineHeight: 1.2, color: "var(--oh-grey-text, #e7e7ea)", fontVariantNumeric: "tabular-nums", overflowWrap: "anywhere" };
const statHintStyle = { fontSize: ".58rem", lineHeight: 1.35, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" };

const bannerStyle = { display: "flex", alignItems: "flex-start", gap: ".42rem", borderRadius: "10px", border: "1px solid transparent", padding: ".48rem .58rem", fontSize: ".68rem", lineHeight: 1.45 };
const bannerDotStyle = { width: ".44rem", height: ".44rem", borderRadius: "999px", marginTop: ".22rem", flex: "0 0 auto" };

const breakdownRowStyle = { display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: ".6rem", fontSize: ".7rem", lineHeight: 1.5, padding: ".12rem 0" };
const breakdownValueStyle = { fontWeight: 800, color: "var(--oh-grey-text, #e7e7ea)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };

const sourceRowStyle = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".5rem", padding: ".32rem 0", borderTop: "1px solid var(--oh-grey-border, rgba(255,255,255,.08))" };
const sourceNameStyle = { display: "flex", alignItems: "center", gap: ".32rem", flexWrap: "wrap", fontSize: ".72rem", fontWeight: 800, color: "var(--oh-grey-text, #e7e7ea)", minWidth: 0 };
const sourceMetaStyle = { fontSize: ".6rem", lineHeight: 1.4, color: "var(--oh-grey-muted, rgba(231,231,234,.58))", overflowWrap: "anywhere" };
const sourceYieldStyle = { fontSize: ".68rem", fontWeight: 800, color: "#bae6fd", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" };
const controllerChipStyle = { display: "inline-flex", alignItems: "center", border: "1px solid var(--oh-grey-border, rgba(255,255,255,.12))", borderRadius: "999px", padding: ".06rem .34rem", fontSize: ".54rem", fontWeight: 700, color: "var(--oh-grey-muted, rgba(231,231,234,.66))", whiteSpace: "nowrap" };
const contestedChipStyle = { ...controllerChipStyle, borderColor: "rgba(251,191,36,.45)", color: "#fcd34d" };

// ---- allied supply / control helpers ----------------------------------------
const foldKey = (value) => String(value ?? "").trim().toLowerCase();
const toSpAmount = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
};
// Allied draw/given maps from the supply engine (`{ [polity]: sp }`), accepting
// an array of records too so a hand-written fixture or a newer shape still reads.
const readSpEntries = (raw, nameKeys = ["grantor", "grantee", "polity", "name"]) => {
  const rows = [];
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!entry || typeof entry !== "object") continue;
      const name = nameKeys.map((key) => entry?.[key]).find((value) => typeof value === "string" && value.trim());
      if (!name) continue;
      const amount = toSpAmount(entry.amount ?? entry.sp ?? entry.supply ?? entry.value ?? entry.share ?? entry.received ?? entry.given);
      if (amount > 0) rows.push({ name: String(name).trim(), amount });
    }
    return rows;
  }
  if (raw && typeof raw === "object") {
    for (const [name, value] of Object.entries(raw)) {
      const amount = value && typeof value === "object"
        ? toSpAmount(value.amount ?? value.sp ?? value.supply ?? value.value ?? value.share)
        : toSpAmount(value);
      if (amount > 0) rows.push({ name: String(name).trim(), amount });
    }
  }
  return rows;
};
const grantScopeLine = (grant) => {
  const text = describeAccessScopes(grant.scopes);
  if (!grant.scopes.includes("supply")) return text;
  return `${text} · up to ${formatNumber(grant.supplyShare)} SP/day`;
};

const fieldStyle = { display: "flex", flexDirection: "column", gap: ".16rem", minWidth: 0 };
const fieldLabelStyle = { fontSize: ".6rem", fontWeight: 750, letterSpacing: ".02em", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" };
const fieldControlStyle = { width: "100%", boxSizing: "border-box", minHeight: "2rem", borderRadius: "8px", border: "1px solid var(--oh-grey-border, rgba(255,255,255,.12))", background: "rgba(255,255,255,.04)", color: "var(--oh-grey-text, #e7e7ea)", fontSize: ".72rem", padding: ".36rem .42rem", fontFamily: "inherit" };
const primaryButtonStyle = { border: "1px solid rgba(142,203,232,.5)", borderRadius: "9px", background: "rgba(142,203,232,.14)", color: "#dff3fc", fontSize: ".74rem", fontWeight: 850, letterSpacing: ".01em", padding: ".52rem .7rem", cursor: "pointer", fontFamily: "inherit", minHeight: "2.2rem" };

const PILL_PALETTES = {
  ok: ["rgba(74,222,128,.12)", "rgba(74,222,128,.5)", "#86efac"],
  warn: ["rgba(251,191,36,.12)", "rgba(251,191,36,.5)", "#fcd34d"],
  bad: ["rgba(248,113,113,.12)", "rgba(248,113,113,.5)", "#fca5a5"],
  info: ["rgba(142,203,232,.12)", "rgba(142,203,232,.45)", "#bae6fd"],
  neutral: ["rgba(255,255,255,.05)", "rgba(255,255,255,.14)", "rgba(231,231,234,.72)"],
};

const Pill = ({ tone = "neutral", children, ...rest }) => {
  const palette = PILL_PALETTES[tone] || PILL_PALETTES.neutral;
  return (
    <span
      {...rest}
      style={{
        display: "inline-flex",
        alignItems: "center",
        border: `1px solid ${palette[1]}`,
        borderRadius: "999px",
        background: palette[0],
        color: palette[2],
        fontSize: ".58rem",
        fontWeight: 800,
        letterSpacing: ".01em",
        lineHeight: 1.25,
        padding: ".14rem .46rem",
        whiteSpace: "nowrap",
        flex: "0 0 auto",
      }}
    >
      {children}
    </span>
  );
};

const SupplyMark = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5Z" />
    <path d="M3.5 7.5 12 12l8.5-4.5M12 12v9" />
    <path d="M7.8 5.3 16.3 9.8" />
  </svg>
);

// One summary figure. `valueAttr` is the stable evidence hook
// (data-supply-stock, data-supply-yield, ...) on the value itself, so its text
// is the number only.
const StatCard = ({ label, value, hint, valueAttr, tone }) => {
  const toneColor = tone === "bad" ? "#fca5a5" : tone === "warn" ? "#fcd34d" : tone === "ok" ? "#86efac" : null;
  return (
    <div style={statCardStyle}>
      <span style={statLabelStyle}>{label}</span>
      <strong
        {...(valueAttr ? { [valueAttr]: "" } : {})}
        style={{ ...statValueStyle, ...(toneColor ? { color: toneColor } : null) }}
      >
        {value}
      </strong>
      {hint ? <span style={statHintStyle}>{hint}</span> : null}
    </div>
  );
};

// ---- the panel ---------------------------------------------------------------

const SupplyPanel = ({ open, onClose, width, onResize, onResizeEnd }) => {
  const isMobile = useIsMobile();
  const [isResizing, setIsResizing] = useState(false);
  const [handleHover, setHandleHover] = useState(false);

  // The world is the latest one the units controller adopted (bootstrap, a
  // time skip's oh:world-updated, or a player order's own commit). Null until
  // its first sync lands.
  const [world, setWorld] = useState(() => {
    try {
      return getWorldSnapshot() ?? null;
    } catch {
      return null;
    }
  });
  // A counter so a world updated in place still recomputes the overview.
  const [worldTick, setWorldTick] = useState(0);
  // The player's country normally comes from the units controller
  // (getPlayerCode); the game record is the fallback for a frame before the
  // controller has adopted it (and keeps the panel in step if it changes).
  const runtimeCountry = useRuntimeState("game", (game) => String(game?.country ?? "").trim());
  useEffect(() => {
    const sync = () => {
      try {
        setWorld(getWorldSnapshot() ?? null);
      } catch {
        setWorld(null);
      }
      setWorldTick((value) => value + 1);
    };
    const stop = startUnitsSync();
    const unsubscribe = subscribeUnits(sync);
    sync();
    return () => {
      unsubscribe();
      stop();
    };
  }, []);
  const player = String(getPlayerCode() || runtimeCountry || "").trim();

  // Raise-form state. The city select follows the first own city whenever the
  // saved choice is no longer among them.
  const [echelon, setEchelon] = useState(DEFAULT_RAISE_ECHELON);
  const [maneuverClass, setManeuverClass] = useState(DEFAULT_RAISE_CLASS);
  const [cityId, setCityId] = useState("");
  const [name, setName] = useState("");
  const [feedback, setFeedback] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // Map overlay switch (key settlements). On unless the player turned it off.
  const [overlayOn, setOverlayOn] = useState(readOverlayPref);

  // Escape closes the drawer on a desktop; back does the same on a phone
  // (useBackToClose in main.jsx). The ✕ closes it either way.
  useEffect(() => {
    if (!open || typeof onClose !== "function") return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const handleResizeStart = useCallback((event) => {
    if (typeof onResize !== "function") return;
    event.preventDefault();
    const target = event.currentTarget;
    try { target.setPointerCapture(event.pointerId); } catch { /* optional */ }
    setIsResizing(true);
    const onMove = (moveEvent) => onResize(window.innerWidth - moveEvent.clientX);
    const onUp = () => {
      setIsResizing(false);
      onResizeEnd?.();
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  }, [onResize, onResizeEnd]);

  // Ask the pure rules for the overview (it never mutates the world). Null
  // means supply is not configured for this game (old save / other scenario).
  const overviewState = useMemo(() => {
    if (!world) return { state: "loading", overview: null };
    try {
      const overview = supplyOverview(world);
      return overview ? { state: "ready", overview } : { state: "inactive", overview: null };
    } catch (error) {
      console.error("Failed to read the supply overview:", error);
      return { state: "error", overview: null };
    }
  }, [world, worldTick]);

  const overview = overviewState.overview;
  const polities = Array.isArray(overview?.polities) ? overview.polities : [];
  const ownRow = player
    ? polities.find((entry) => String(entry?.polity ?? "").toLowerCase() === player.toLowerCase()) ?? null
    : null;
  // If the player's power has no record (a renamed or newly founded polity),
  // fall back to the first power so the panel still says something useful; the
  // small note below says whose books are being shown.
  const row = ownRow ?? polities[0] ?? null;
  const showingOwn = Boolean(row && ownRow);

  const view = overviewState.state === "loading"
    ? "loading"
    : overviewState.state === "inactive"
      ? "inactive"
      : overviewState.state === "error"
        ? "error"
        : !row
          ? "empty"
          : "supply";

  const stock = Number(row?.stock) || 0;
  const cap = Number(row?.cap) || 0;
  const dailyYield = Number(row?.dailyYield) || 0;
  const dailyUpkeep = Number(row?.dailyUpkeep) || 0;
  const net = Number.isFinite(Number(row?.net)) ? Number(row.net) : dailyYield - dailyUpkeep;
  const cityYield = Number.isFinite(Number(row?.cityYield))
    ? Number(row.cityYield)
    : Number(row?.sources?.cityYield) || 0;
  const facilityYield = Number.isFinite(Number(row?.facilityYield))
    ? Number(row.facilityYield)
    : Number(row?.sources?.facilityYield) || 0;
  const manpowerPool = Number(row?.manpowerPool) || 0;
  const manpowerBase = Number(row?.manpowerBase) || 0;
  const shortfallRatio = shortfallRatioOf(row);
  const inShortfall = inShortfallOf(row);
  const units = Array.isArray(row?.units) ? row.units : [];
  const cities = Array.isArray(row?.sources?.cities) ? row.sources.cities : [];
  const facilities = Array.isArray(row?.sources?.facilities) ? row.sources.facilities : [];
  // Own-controlled key settlements the raise form can place a formation at.
  // sources.cities are exactly the controlled, paying ones; the polity's
  // keySettlements list is the fallback for a row built without sources.
  const raiseCities = useMemo(() => {
    if (cities.length > 0) {
      return cities
        .filter((city) => city && (city.id || city.name))
        .map((city) => ({ id: String(city.id || city.name), name: String(city.name || city.id || "") }));
    }
    const settlements = Array.isArray(row?.keySettlements) ? row.keySettlements : [];
    const owner = String(row?.polity ?? "").toLowerCase();
    return settlements
      .filter((entry) => entry && (entry.id || entry.name) && String(entry.controller ?? "").toLowerCase() === owner)
      .map((entry) => ({ id: String(entry.id || entry.name), name: String(entry.name || entry.id || "") }));
  }, [cities, row]);
  const effectiveCityId = raiseCities.some((city) => city.id === cityId)
    ? cityId
    : (raiseCities[0]?.id ?? "");
  const selectedCity = raiseCities.find((city) => city.id === effectiveCityId) ?? null;
  const otherRows = polities.filter((entry) => entry !== row);

  // Operational region control (Stage 3): contested state and key holders for
  // the source labels and the contested-regions card. Falls back silently on an
  // old save with no key settlement registry (regionControlMap returns {}).
  const regionControlIndex = useMemo(() => {
    if (!world) return {};
    try {
      const control = regionControlMap(world);
      return control && typeof control === "object" ? control : {};
    } catch {
      return {};
    }
  }, [world, worldTick]);
  const controlForRegion = (regionId) => {
    const wanted = foldKey(regionId);
    if (!wanted) return null;
    if (regionControlIndex[regionId] && typeof regionControlIndex[regionId] === "object") return regionControlIndex[regionId];
    const hit = Object.entries(regionControlIndex).find(([id]) => foldKey(id) === wanted);
    return hit && hit[1] && typeof hit[1] === "object" ? hit[1] : null;
  };
  const keyInfoById = useMemo(() => {
    const names = {};
    if (!world) return names;
    try {
      for (const key of keySettlementList(world)) {
        if (!key?.id) continue;
        names[foldKey(key.id)] = { name: String(key.name || key.id), controller: String(key.controller || "") };
      }
    } catch { /* old saves without keys have no names to show */ }
    return names;
  }, [world, worldTick]);

  // Allied supply draw and given (orders-supply): the overview row's fields
  // first, then the raw world.supply[polity] state. Object maps or arrays of
  // records are both accepted; nothing is guessed when the fields are absent.
  const rowSupplyEntry = (() => {
    const supplyState = world?.supply && typeof world.supply === "object" ? world.supply : null;
    const wanted = foldKey(row?.polity);
    if (!supplyState || !wanted) return {};
    const hit = Object.entries(supplyState).find(([name]) => foldKey(name) === wanted);
    return hit && hit[1] && typeof hit[1] === "object" ? hit[1] : {};
  })();
  const alliedDrawRows = readSpEntries(row?.alliedDraw ?? rowSupplyEntry.alliedDraw, ["grantor"]);
  const alliedGivenRows = readSpEntries(row?.alliedGiven ?? rowSupplyEntry.alliedGiven, ["grantee"]);
  const alliedReceivedTotal = toSpAmount(
    row?.alliedReceived ?? rowSupplyEntry.alliedReceived ?? alliedDrawRows.reduce((total, entry) => total + entry.amount, 0),
  );
  const alliedGivenTotal = toSpAmount(
    row?.alliedGivenTotal ?? rowSupplyEntry.alliedGivenTotal ?? alliedGivenRows.reduce((total, entry) => total + entry.amount, 0),
  );
  const allActiveGrants = useMemo(() => {
    if (!world) return [];
    try {
      return activeLogisticsGrants(world);
    } catch {
      return [];
    }
  }, [world, worldTick]);
  const ownGrants = allActiveGrants.filter((grant) => foldKey(grant.grantor) === foldKey(row?.polity));
  const receivedGrants = allActiveGrants.filter((grant) => foldKey(grant.grantee) === foldKey(row?.polity));

  // Contested regions: public knowledge, and the reason a key settlement the
  // player can see pays nothing yet.
  const contestedRegions = useMemo(() => {
    if (!world) return [];
    try {
      const control = regionControlMap(world);
      if (!control || typeof control !== "object") return [];
      return Object.entries(control)
        .filter(([, region]) => region && region.contested === true)
        .map(([regionId]) => String(regionId));
    } catch {
      return [];
    }
  }, [world, worldTick]);

  // Cost preview for the chosen echelon (battalion 1,000; brigade 3,000;
  // division 9,000). The rules module is the source; the weight is the fallback
  // if a build's helper cannot be called.
  const raiseCost = useMemo(() => {
    try {
      const cost = Number(formationManpowerCost({ echelon }));
      if (Number.isFinite(cost) && cost >= 0) return cost;
    } catch { /* fall through to the weight */ }
    return (ECHELONS[echelon]?.weight ?? 1) * 1000;
  }, [echelon]);
  const canRaise = Boolean(row && effectiveCityId && raiseCities.length > 0);
  const raiseDisabled = busy || !canRaise;

  const handleOverlayToggle = (event) => {
    const next = Boolean(event?.target?.checked);
    setOverlayOn(next);
    try { localStorage.setItem(OVERLAY_STORAGE_KEY, next ? "1" : "0"); } catch { /* private-mode storage */ }
    try {
      window.dispatchEvent(new CustomEvent(OVERLAY_EVENT, { detail: { visible: next } }));
    } catch { /* very old engines: the stored value still applies on next load */ }
  };

  const handleRaise = async (event) => {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    if (busyRef.current || !canRaise) return;
    busyRef.current = true;
    setBusy(true);
    setFeedback(null);
    const cityName = selectedCity?.name || effectiveCityId;
    const chosenName = String(name || "").trim();
    try {
      const result = await raiseUnit({ cityId: effectiveCityId, echelon, maneuverClass, name: chosenName });
      if (result?.ok) {
        const raisedName = String(result.unit?.name || chosenName || "New formation");
        const cost = Number.isFinite(Number(result.cost)) ? Number(result.cost) : raiseCost;
        setFeedback({
          tone: "ok",
          raised: true,
          unitId: String(result.unit?.id || ""),
          text: `${raisedName} raised at ${cityName} for ${formatNumber(cost)} manpower.`,
        });
        setName("");
      } else {
        const rawError = String(result?.error || "").trim();
        const code = String(result?.code || "").trim();
        const text = SUPPLY_MESSAGES?.[rawError] || rawError || SUPPLY_MESSAGES?.[code] || "The formation could not be raised. Try again.";
        setFeedback({ tone: "error", raised: false, text });
      }
    } catch (error) {
      setFeedback({
        tone: "error",
        raised: false,
        text: (error && typeof error.message === "string" && error.message) || "The formation could not be raised. Try again.",
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
      // refresh what we can right away; the controller also emits to the subscription above
      try { setWorld(getWorldSnapshot() ?? null); } catch { /* the next emit refreshes */ }
      setWorldTick((value) => value + 1);
    }
  };

  const overlayToggle = (
    <label
      style={{ ...cardStyle, display: "flex", alignItems: "flex-start", gap: ".55rem", cursor: "pointer" }}
      data-supply-overlay-row=""
    >
      <input
        type="checkbox"
        data-supply-overlay-toggle=""
        checked={overlayOn}
        onChange={handleOverlayToggle}
        style={{ marginTop: ".12rem", width: "1rem", height: "1rem", accentColor: "#8ecbe8", flex: "0 0 auto" }}
      />
      <span style={{ display: "flex", flexDirection: "column", gap: ".12rem", minWidth: 0 }}>
        <span style={{ fontSize: ".76rem", fontWeight: 800, color: "var(--oh-grey-text, #e7e7ea)" }}>Supply overlay</span>
        <span style={{ fontSize: ".62rem", lineHeight: 1.45, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>
          Key settlements on the map, coloured by the controlling power. Zones of control and ongoing engagements stay shown.
        </span>
      </span>
    </label>
  );

  return (
    <div
      className="oh-supply-drawer"
      data-oh-supply=""
      data-supply-panel=""
      data-supply-view={view}
      style={{
        // Pinned to the top and bottom as the Ledger, Construction, Industry and
        // Advisor drawers are: a phone's address bar never takes the header or ✕.
        position: "fixed",
        top: 0,
        bottom: 0,
        right: 0,
        transform: open ? "translateX(0)" : "translateX(100%)",
        ...(isMobile
          ? { left: 0, paddingTop: SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingLeft: SAFE_LEFT, paddingRight: SAFE_RIGHT, boxSizing: "border-box" }
          : { width: `calc(${width || SUPPLY_PANEL_WIDTH} + ${SAFE_RIGHT})`, paddingTop: SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingRight: SAFE_RIGHT, boxSizing: "border-box", borderLeft: "1px solid var(--oh-grey-border, rgba(255,255,255,0.1))" }),
        backgroundColor: "var(--oh-ui-overlay, rgba(24, 24, 27, 0.95))",
        backdropFilter: "blur(8px)",
        zIndex: isMobile ? 10040 : 9997,
        boxShadow: open ? "-4px 0 24px rgba(0,0,0,0.4)" : "none",
        transition: `transform ${ADVISOR_SLIDE}, box-shadow ${ADVISOR_SLIDE}`,
        display: "flex",
        flexDirection: "column",
        color: "var(--oh-grey-text, #e7e7ea)",
        fontFamily: "sans-serif",
        overflow: "hidden",
      }}
    >
      {/* Not on a phone, where it is the whole screen. */}
      {typeof onResize === "function" && !isMobile && (
        <div
          onPointerDown={handleResizeStart}
          onPointerEnter={() => setHandleHover(true)}
          onPointerLeave={() => setHandleHover(false)}
          title="Drag to resize"
          style={{
            position: "absolute", left: 0, top: 0, bottom: 0, width: "10px",
            cursor: "ew-resize", zIndex: 30, touchAction: "none",
            display: "flex", alignItems: "center", justifyContent: "center",
          }}
        >
          <div style={{
            width: "3px", height: "42px", borderRadius: "2px",
            backgroundColor: isResizing
              ? "rgba(96,165,250,0.95)"
              : handleHover ? "rgba(255,255,255,0.5)" : "rgba(255,255,255,0.22)",
            transition: "background-color 0.15s",
          }} />
        </div>
      )}

      <div style={{ borderBottom: "1px solid var(--oh-grey-border, rgba(255,255,255,0.1))", padding: "0.62rem 0.75rem 0.58rem", display: "flex", flexDirection: "column", gap: ".32rem", flex: "0 0 auto" }}>
        <div style={{ display: "flex", alignItems: "center", gap: ".45rem", minWidth: 0 }}>
          <span aria-hidden="true" style={{ color: "var(--oh-ui-accent, #8ecbe8)", display: "inline-flex", alignItems: "center", flex: "0 0 auto" }}><SupplyMark /></span>
          <span style={{ color: "var(--oh-grey-text, #e7e7ea)", fontSize: ".86rem", fontWeight: 850, letterSpacing: ".02em" }}>Supply &amp; Manpower</span>
          <div style={{ flex: 1 }} />
          <button
            type="button"
            className="oh-tap"
            onClick={onClose}
            title="Close supply & manpower"
            aria-label="Close supply & manpower"
            style={closeButtonStyle}
          >✕</button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: ".3rem", flexWrap: "wrap" }}>
          <span style={engineBadgeStyle}>Engine-computed · updates on each time skip</span>
          {view === "supply" && (
            <Pill tone={inShortfall ? "bad" : "ok"} data-supply-status={inShortfall ? "shortfall" : "supplied"}>
              {inShortfall ? "Shortfall" : "Supplied"}
            </Pill>
          )}
        </div>
        {(view === "supply" || view === "empty") && row && (
          <div style={metaRowStyle}>
            <span>Country <strong data-no-translate style={inlineValueStyle}>{row.polity}</strong></span>
            {view === "supply" && <span>Formations <strong style={inlineValueStyle}>{units.length}</strong></span>}
          </div>
        )}
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden", padding: "0.75rem 0.75rem 1.25rem", display: "flex", flexDirection: "column", gap: "0.7rem" }}>
        {view === "loading" && (
          <div style={{ ...cardStyle, padding: "1rem .9rem" }} data-supply-empty="loading">
            <div style={cardTitleStyle}>Opening supply</div>
            <p style={cardProseStyle}>Reading this game&apos;s stocks, formations and key settlements from the game state.</p>
          </div>
        )}

        {view === "inactive" && (
          <>
            <div style={{ ...cardStyle, padding: "1rem .9rem" }} data-supply-empty="inactive">
              <div style={cardTitleStyle}>Supply is not configured in this scenario</div>
              <p style={cardProseStyle}>
                This save has no key settlement registry. It was made before supply existed, or the scenario does not use it — nothing runs short and no formation loses readiness.
              </p>
              <p style={cardProseStyle}>
                Formations still move and fight on the map. There is simply no stock, yield or manpower to track here.
              </p>
            </div>
            <AlliedAccessPanel world={world} player={player} />
          </>
        )}

        {view === "error" && (
          <div style={{ ...cardStyle, padding: "1rem .9rem" }} data-supply-empty="error">
            <div style={cardTitleStyle}>Supply could not be read</div>
            <p style={cardProseStyle}>The supply records in this game could not be read. Try reopening the game; nothing in the save has been changed.</p>
          </div>
        )}

        {view === "empty" && (
          <>
            <div style={{ ...cardStyle, padding: "1rem .9rem" }} data-supply-empty="empty">
              <div style={cardTitleStyle}>No supply records yet</div>
              <p style={cardProseStyle}>Supply is active, but there are no powers with key settlements or formations to account for.</p>
            </div>
            {overlayToggle}
            <AlliedAccessPanel world={world} player={player} />
          </>
        )}

        {view === "supply" && row && (
          <>
            {!showingOwn && (
              <div style={{ ...cardStyle, padding: ".5rem .62rem" }} data-supply-note="no-own-record">
                <p style={{ ...emptyProseStyle, fontSize: ".66rem" }}>
                  {player ? `No supply record for ${player}; showing ${row.polity}.` : `No power selected; showing ${row.polity}.`}
                </p>
              </div>
            )}

            <div
              data-supply-shortfall={inShortfall ? "shortfall" : "ok"}
              role={inShortfall ? "alert" : undefined}
              style={{
                ...bannerStyle,
                borderColor: inShortfall ? "rgba(248,113,113,.5)" : "rgba(74,222,128,.35)",
                background: inShortfall ? "rgba(248,113,113,.1)" : "rgba(74,222,128,.07)",
                color: inShortfall ? "#fecaca" : "#bbf7d0",
              }}
            >
              <span aria-hidden="true" style={{ ...bannerDotStyle, background: inShortfall ? "#f87171" : "#4ade80" }} />
              <span style={{ minWidth: 0 }}>
                {inShortfall ? "Supply shortfall — formations are losing readiness." : "Supplies are holding — no shortfall."}
                {inShortfall && shortfallRatio > 0 && shortfallRatio < 1 && (
                  <span data-supply-shortfall-detail="" style={{ display: "block", marginTop: ".12rem", fontSize: ".62rem", color: "#fca5a5" }}>
                    {Math.round(shortfallRatio * 100)}% of this tick&apos;s upkeep went unmet.
                  </span>
                )}
              </span>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(7.2rem, 1fr))", gap: ".45rem" }}>
              <StatCard label="Stock" valueAttr="data-supply-stock" value={`${formatNumber(stock)} / ${formatNumber(cap)}`} hint="Current / cap" />
              <StatCard
                label="Daily yield"
                valueAttr="data-supply-yield"
                value={formatNumber(dailyYield)}
                hint={`Cities ${formatNumber(cityYield)} · Facilities ${formatNumber(facilityYield)}`}
              />
              <StatCard label="Daily upkeep" valueAttr="data-supply-upkeep" value={formatNumber(dailyUpkeep)} hint="Per day" />
              <StatCard
                label="Net per day"
                valueAttr="data-supply-net"
                value={formatSigned(net)}
                hint="Yield minus upkeep"
                tone={net < 0 ? "bad" : net > 0 ? "ok" : undefined}
              />
              <StatCard
                label="Manpower"
                valueAttr="data-supply-manpower"
                value={formatNumber(manpowerPool)}
                hint={`Base ${formatNumber(manpowerBase)}`}
              />
            </div>

            {overlayToggle}

            <section style={sectionStyle}>
              <div style={sectionHeadStyle}>
                <h3 style={sectionTitleStyle}>Daily yield breakdown</h3>
                <span style={sectionNoteStyle}>Per day</span>
              </div>
              <div style={cardStyle}>
                <div style={breakdownRowStyle}>
                  <span>Key settlements</span>
                  <span style={breakdownValueStyle}>+{formatNumber(cityYield)}</span>
                </div>
                <div style={breakdownRowStyle}>
                  <span>Facilities</span>
                  <span style={breakdownValueStyle}>+{formatNumber(facilityYield)}</span>
                </div>
                <div style={{ ...breakdownRowStyle, borderTop: "1px solid var(--oh-grey-border, rgba(255,255,255,.1))", marginTop: ".22rem", paddingTop: ".38rem" }}>
                  <strong>Total daily yield</strong>
                  <strong style={breakdownValueStyle}>{formatNumber(dailyYield)}</strong>
                </div>
              </div>
            </section>

            <section style={sectionStyle}>
              <div style={sectionHeadStyle}>
                <h3 style={sectionTitleStyle}>Key settlements</h3>
                <span style={sectionNoteStyle}>{cities.length} controlled</span>
              </div>
              <div style={cardStyle}>
                {cities.length === 0 ? (
                  <p style={emptyProseStyle}>No controlled key settlements are paying in.</p>
                ) : cities.map((city, index) => {
                  const cityControl = controlForRegion(city.regionId);
                  const cityContested = cityControl?.contested === true;
                  return (
                    <div
                      key={String(city.id || city.name || index)}
                      data-supply-source={`city:${city.id || city.name || index}`}
                      data-supply-control={cityContested ? "contested" : "controlled"}
                      style={{ ...sourceRowStyle, ...(index === 0 ? { borderTop: "none" } : null) }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={sourceNameStyle}>
                          <span data-no-translate>{city.name || city.id || "Key settlement"}</span>
                          <span style={controllerChipStyle} data-no-translate>{row.polity}</span>
                          {cityContested && (
                            <span data-supply-control-chip="contested" style={contestedChipStyle}>Contested</span>
                          )}
                        </div>
                        <div style={sourceMetaStyle}>
                          <span data-no-translate>{city.regionId || "—"}</span>
                          {Number(city.population) > 0 ? <> · <span data-no-translate>{formatNumber(city.population)}</span> people</> : null}
                          {cityContested ? <> · <span data-supply-control-note="contested">held in a contested region — it still pays the power that holds it</span></> : null}
                        </div>
                      </div>
                      <span data-no-translate style={sourceYieldStyle}>+{formatNumber(city.yield)} / day</span>
                    </div>
                  );
                })}
              </div>
            </section>

            <section style={sectionStyle}>
              <div style={sectionHeadStyle}>
                <h3 style={sectionTitleStyle}>Facilities</h3>
                <span style={sectionNoteStyle}>{facilities.length} controlled</span>
              </div>
              <div style={cardStyle}>
                {facilities.length === 0 ? (
                  <p style={emptyProseStyle}>No controlled facilities are paying in.</p>
                ) : facilities.map((facility, index) => {
                  const facilityControl = controlForRegion(facility.regionId);
                  const facilityContested = facilityControl?.contested === true;
                  return (
                    <div
                      key={String(facility.tokenId || `${facility.type}-${index}`)}
                      data-supply-source={`facility:${facility.tokenId || index}`}
                      data-supply-control={facilityContested ? "contested" : "controlled"}
                      style={{ ...sourceRowStyle, ...(index === 0 ? { borderTop: "none" } : null) }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={sourceNameStyle}>
                          <span>{facilityLabel(facility.type)}</span>
                          <span style={controllerChipStyle} data-no-translate>{facility.controller || row.polity}</span>
                          {facilityContested && (
                            <span data-supply-control-chip="contested" style={contestedChipStyle}>Contested</span>
                          )}
                        </div>
                        <div style={sourceMetaStyle}>
                          <span data-no-translate>{facility.regionId || "—"}</span>
                          {facilityContested ? <> · <span data-supply-control-note="contested">operating for the power that holds it in a contested region</span></> : null}
                        </div>
                      </div>
                      <span data-no-translate style={sourceYieldStyle}>+{formatNumber(facility.yield)} / day</span>
                    </div>
                  );
                })}
              </div>
            </section>

            {contestedRegions.length > 0 && (
              <div
                data-supply-contested=""
                style={{ ...cardStyle, borderColor: "rgba(251,191,36,.35)", background: "rgba(251,191,36,.07)" }}
              >
                <div style={{ fontSize: ".72rem", fontWeight: 800, color: "#fcd34d" }}>Contested regions</div>
                <p style={{ ...cardProseStyle, marginTop: ".2rem" }}>
                  No single power holds every key settlement in a contested region, so region-wide control waits until one side takes them all. Each side keeps the key settlements and facilities it holds — those still pay their holder:{" "}
                  <span data-no-translate style={inlineValueStyle}>{contestedRegions.join(", ")}</span>.
                </p>
                <div data-supply-contested-holders="" style={{ marginTop: ".34rem", display: "flex", flexDirection: "column", gap: ".18rem" }}>
                  {contestedRegions.map((regionId) => {
                    const control = controlForRegion(regionId);
                    const holders = control && control.keyHolders && typeof control.keyHolders === "object"
                      ? Object.entries(control.keyHolders)
                      : [];
                    if (holders.length === 0) return null;
                    return (
                      <div
                        key={regionId}
                        data-supply-contested-region={regionId}
                        style={{ fontSize: ".62rem", lineHeight: 1.45, color: "var(--oh-grey-muted, rgba(231,231,234,.7))", overflowWrap: "anywhere" }}
                      >
                        <span data-no-translate style={{ fontWeight: 800, color: "var(--oh-grey-text, #e7e7ea)" }}>{regionId}</span>
                        {" — "}
                        {holders.map(([keyId, holder], holderIndex) => (
                          <span key={keyId}>
                            {holderIndex > 0 ? "; " : ""}
                            <span>{keyInfoById[foldKey(keyId)]?.name || keyId}</span>
                            {" — "}
                            <span data-no-translate>{holder || "nobody"}</span>
                          </span>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {(allActiveGrants.length > 0 || alliedDrawRows.length > 0 || alliedGivenRows.length > 0) && (
              <section style={sectionStyle} data-supply-allied="">
                <div style={sectionHeadStyle}>
                  <h3 style={sectionTitleStyle}>Allied supply draw</h3>
                  <span style={sectionNoteStyle}>Last time skip</span>
                </div>
                <div style={cardStyle}>
                  {alliedDrawRows.length === 0 && alliedGivenRows.length === 0 && (
                    <p style={emptyProseStyle} data-supply-allied-none="">No allied supply was drawn or given on the last time skip.</p>
                  )}
                  {alliedDrawRows.map((entry, index) => (
                    <div
                      key={`draw-${entry.name}`}
                      data-supply-allied-draw={entry.name}
                      data-supply-allied-amount={String(entry.amount)}
                      style={{ ...sourceRowStyle, ...(index === 0 ? { borderTop: "none" } : null) }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={sourceNameStyle}>
                          <span data-no-translate>{entry.name}</span>
                          <span style={controllerChipStyle}>Supplied you</span>
                        </div>
                        <div style={sourceMetaStyle}>Allied supply drawn from this ally on the last skip</div>
                      </div>
                      <span data-no-translate style={sourceYieldStyle}>+{formatNumber(entry.amount)} SP</span>
                    </div>
                  ))}
                  {alliedGivenRows.map((entry, index) => (
                    <div
                      key={`given-${entry.name}`}
                      data-supply-allied-given={entry.name}
                      data-supply-allied-amount={String(entry.amount)}
                      style={{ ...sourceRowStyle, ...(index === 0 && alliedDrawRows.length === 0 ? { borderTop: "none" } : null) }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={sourceNameStyle}>
                          <span data-no-translate>{entry.name}</span>
                          <span style={controllerChipStyle}>You supplied them</span>
                        </div>
                        <div style={sourceMetaStyle}>Allied supply you gave this ally on the last skip</div>
                      </div>
                      <span data-no-translate style={sourceYieldStyle}>-{formatNumber(entry.amount)} SP</span>
                    </div>
                  ))}
                </div>
                {alliedDrawRows.length > 0 && (
                  <div style={metaRowStyle} data-supply-allied-received={String(alliedReceivedTotal)}>
                    <span>Received from allies <strong data-no-translate style={inlineValueStyle}>{formatNumber(alliedReceivedTotal)}</strong> SP on the last skip</span>
                  </div>
                )}
                {alliedGivenRows.length > 0 && (
                  <div style={metaRowStyle} data-supply-allied-giventotal={String(alliedGivenTotal)}>
                    <span>Given to allies <strong data-no-translate style={inlineValueStyle}>{formatNumber(alliedGivenTotal)}</strong> SP on the last skip</span>
                  </div>
                )}
                {(ownGrants.length > 0 || receivedGrants.length > 0) && (
                  <div style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".14rem" }} data-supply-allied-grants="">
                    <div style={{ fontSize: ".68rem", fontWeight: 800, color: "var(--oh-grey-text, #e7e7ea)" }}>Active access grants</div>
                    {ownGrants.map((grant) => (
                      <div key={grant.id} data-supply-allied-grant={grant.id} style={sourceMetaStyle}>
                        Granted to <span data-no-translate style={inlineValueStyle}>{grant.grantee}</span>: {grantScopeLine(grant)}
                      </div>
                    ))}
                    {receivedGrants.map((grant) => (
                      <div key={grant.id} data-supply-allied-grant={grant.id} style={sourceMetaStyle}>
                        Received from <span data-no-translate style={inlineValueStyle}>{grant.grantor}</span>: {grantScopeLine(grant)}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            <AlliedAccessPanel world={world} player={player} />

            <section style={sectionStyle}>
              <div style={sectionHeadStyle}>
                <h3 style={sectionTitleStyle}>Formations</h3>
                <span style={sectionNoteStyle}>{units.length} under supply · 60% readiness or less is combat ineffective</span>
              </div>
              {units.length === 0 ? (
                <div style={cardStyle}>
                  <p style={emptyProseStyle}>No formations are drawing supply yet. Raise one below.</p>
                </div>
              ) : (
                <div style={{ ...cardStyle, padding: ".22rem .5rem" }}>
                  {units.map((unit, index) => {
                    const state = supplyStateOf(unit, inShortfall);
                    const readiness = clampPercent(unit?.readiness ?? 100);
                    const ineffective = unit?.combatIneffective === true || (unit?.combatIneffective === undefined && readiness <= 60);
                    const typeLine = formationTypeLine(unit);
                    return (
                      <div
                        key={String(unit?.id ?? index)}
                        data-supply-unit={String(unit?.id ?? index)}
                        data-supply-ineffective={ineffective ? "true" : "false"}
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: ".2rem",
                          padding: ".4rem .1rem",
                          borderTop: index === 0 ? "none" : "1px solid var(--oh-grey-border, rgba(255,255,255,.08))",
                          minWidth: 0,
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: ".38rem", minWidth: 0 }}>
                          <span
                            data-no-translate
                            style={{ fontSize: ".74rem", fontWeight: 800, color: "var(--oh-grey-text, #e7e7ea)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                          >
                            {unitNameOf(unit)}
                          </span>
                          {typeLine && (
                            <span data-no-translate style={{ fontSize: ".56rem", color: "var(--oh-grey-muted, rgba(231,231,234,.56))", whiteSpace: "nowrap" }}>
                              {typeLine}
                            </span>
                          )}
                          <div style={{ flex: 1 }} />
                          <Pill tone={state.tone} data-supply-state={state.tone}>{state.label}</Pill>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: ".3rem .55rem", flexWrap: "wrap", fontSize: ".63rem", lineHeight: 1.4, color: "var(--oh-grey-muted, rgba(231,231,234,.62))" }}>
                          <span>Strength <strong data-no-translate style={inlineValueStyle}>{formatPercent(unit?.strength)}</strong></span>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: ".26rem" }}>
                            Readiness
                            <span aria-hidden="true" style={{ display: "inline-block", width: "2.5rem", height: ".32rem", borderRadius: "999px", background: "rgba(255,255,255,.12)", overflow: "hidden", verticalAlign: "middle" }}>
                              <span style={{ display: "block", height: "100%", width: `${readiness}%`, background: readinessColorOf(unit) }} />
                            </span>
                            <strong style={{ ...inlineValueStyle, color: readinessColorOf(unit), fontVariantNumeric: "tabular-nums" }}>{formatPercent(readiness)}</strong>
                          </span>
                          <span>Upkeep <strong data-no-translate style={inlineValueStyle}>{formatNumber(unit?.upkeepPerDay)}</strong>/day</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section style={sectionStyle}>
              <div style={sectionHeadStyle}>
                <h3 style={sectionTitleStyle}>Raise a formation</h3>
                <span style={sectionNoteStyle}>Spends manpower</span>
              </div>
              <form onSubmit={handleRaise} noValidate style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".48rem" }}>
                {raiseCities.length === 0 && (
                  <p style={emptyProseStyle}>No controlled key settlement to raise at. Win or hold one first.</p>
                )}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(7.4rem, 1fr))", gap: ".42rem" }}>
                  <label style={fieldStyle}>
                    <span style={fieldLabelStyle}>Echelon</span>
                    <select value={echelon} onChange={(event) => setEchelon(event.target.value)} style={fieldControlStyle}>
                      {ECHELON_IDS.map((id) => (
                        <option key={id} value={id}>{ECHELONS[id]?.label || id}</option>
                      ))}
                    </select>
                  </label>
                  <label style={fieldStyle}>
                    <span style={fieldLabelStyle}>Class</span>
                    <select value={maneuverClass} onChange={(event) => setManeuverClass(event.target.value)} style={fieldControlStyle}>
                      {RAISE_CLASSES.map((id) => (
                        <option key={id} value={id}>{MANEUVER_CLASSES[id]?.label || id}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <label style={fieldStyle}>
                  <span style={fieldLabelStyle}>Key settlement</span>
                  <select
                    value={effectiveCityId}
                    onChange={(event) => setCityId(event.target.value)}
                    disabled={raiseCities.length === 0}
                    style={fieldControlStyle}
                  >
                    {raiseCities.map((city) => (
                      <option key={city.id} value={city.id}>{city.name}</option>
                    ))}
                  </select>
                </label>
                <label style={fieldStyle}>
                  <span style={fieldLabelStyle}>Name (optional)</span>
                  <input
                    type="text"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Optional name"
                    maxLength={80}
                    style={fieldControlStyle}
                  />
                </label>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: ".24rem .7rem", fontSize: ".66rem", lineHeight: 1.45, color: "var(--oh-grey-muted, rgba(231,231,234,.66))" }}>
                  <span>Cost <strong data-supply-raise-cost={String(raiseCost)} style={inlineValueStyle}>{formatNumber(raiseCost)}</strong> manpower</span>
                  <span>You have <strong data-supply-manpower-available="" style={inlineValueStyle}>{formatNumber(manpowerPool)}</strong></span>
                  {manpowerPool < raiseCost && (
                    <span data-supply-raise-warning="" style={{ color: "#fcd34d" }}>Not enough manpower for this formation.</span>
                  )}
                </div>
                <button
                  type="submit"
                  className="oh-tap"
                  data-supply-raise=""
                  disabled={raiseDisabled}
                  style={{ ...primaryButtonStyle, opacity: raiseDisabled ? 0.55 : 1, cursor: raiseDisabled ? "not-allowed" : "pointer" }}
                >
                  {busy ? "Raising…" : "Raise formation"}
                </button>
                {feedback && (
                  <div
                    role="status"
                    data-supply-feedback={feedback.tone}
                    data-supply-raised={feedback.raised ? (feedback.unitId || "raised") : undefined}
                    style={{
                      borderRadius: "8px",
                      padding: ".4rem .5rem",
                      fontSize: ".68rem",
                      lineHeight: 1.45,
                      border: `1px solid ${feedback.tone === "ok" ? "rgba(74,222,128,.45)" : "rgba(248,113,113,.5)"}`,
                      background: feedback.tone === "ok" ? "rgba(74,222,128,.09)" : "rgba(248,113,113,.1)",
                      color: feedback.tone === "ok" ? "#bbf7d0" : "#fecaca",
                      overflowWrap: "anywhere",
                    }}
                  >
                    {feedback.text}
                  </div>
                )}
              </form>
            </section>

            {otherRows.length > 0 && (
              <section style={sectionStyle}>
                <div style={sectionHeadStyle}>
                  <h3 style={sectionTitleStyle}>Other powers</h3>
                  <span style={sectionNoteStyle}>{otherRows.length} tracked</span>
                </div>
                <div style={cardStyle}>
                  {otherRows.map((other, index) => {
                    const otherShortfall = inShortfallOf(other);
                    const otherNet = Number.isFinite(Number(other?.net))
                      ? Number(other.net)
                      : (Number(other?.dailyYield) || 0) - (Number(other?.dailyUpkeep) || 0);
                    return (
                      <div
                        key={String(other?.polity ?? index)}
                        data-supply-other={String(other?.polity ?? index)}
                        style={{ ...sourceRowStyle, ...(index === 0 ? { borderTop: "none" } : null) }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={sourceNameStyle}><span data-no-translate>{String(other?.polity ?? "Unknown power")}</span></div>
                          <div style={sourceMetaStyle}>
                            Stock <span data-no-translate style={inlineValueStyle}>{formatNumber(other?.stock)} / {formatNumber(other?.cap)}</span>
                            {" · "}Net <span data-no-translate style={inlineValueStyle}>{formatSigned(otherNet)}</span>/day
                          </div>
                        </div>
                        <Pill tone={otherShortfall ? "bad" : "ok"}>{otherShortfall ? "Shortfall" : "Holding"}</Pill>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export { SupplyPanel, supplyStateOf, shortfallRatioOf, readinessColorOf, facilityLabel, formatSigned };
export default SupplyPanel;
