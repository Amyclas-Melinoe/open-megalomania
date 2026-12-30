/*! Open Megalomania — fork: player Industry drawer (production lines + tax policy), 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// A lazy right-hand drawer beside Construction and the Ledger: it reads the
// runtime world/game and the engine's ledger projection (`projectLedger`) and
// writes nothing but one-shot industry commands appended to
// `world.economy.modern.pendingOrders` through `mutateWorldState`. It never
// touches the AI and never edits the world directly: every order is applied by
// the engine at the start of the next tick. Pure helpers live in
// industryModel.js and are re-exported here.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ADVISOR_SLIDE } from "./advisorSlide.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP } from "../../runtime/mobileUi.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { economyOf, useActiveFeatures } from "../../runtime/gameFeatures.js";
import { mutateWorldState } from "../../runtime/gameState.js";
import { formatLedgerNumber, projectLedger } from "../../engine/economy/summary.js";
import { occupiedOwnedSites } from "./constructionModel.js";
import {
  INDUSTRY_MESSAGES,
  buildCancelLineOrder,
  buildSetLineOrder,
  buildSetPolicyOrder,
  categoryLabel,
  describeIndustryOrder,
  effectiveIndustryIC,
  equipmentGroups,
  equipmentInputsText,
  estimateFirstUnitTicks,
  filterEquipment,
  filterIndustryPendingOrders,
  finiteNumber,
  formatIndustryNumber,
  formatQty,
  occupiedFactoryNote,
  parseLineAllocation,
  parseStartLineForm,
  parseTaxForm,
  prepareIndustryPendingOrderWrite,
  productChangePreview,
  readEquipmentCatalog,
  readFactoryPool,
  readProductionLine,
  readTaxPolicy,
  withdrawPendingOrderFromWorld,
} from "./industryModel.js";

// Pure helpers, re-exported for tests and callers that import the panel module.
export {
  INDUSTRY_MESSAGES,
  INDUSTRY_ORDER_TYPES,
  LINE_STATUS_LABELS,
  MAX_PENDING_ORDERS,
  buildCancelLineOrder,
  buildSetLineOrder,
  buildSetPolicyOrder,
  categoryLabel,
  clampRatio,
  describeIndustryOrder,
  effectiveIC,
  effectiveIndustryIC,
  equipmentGroups,
  equipmentInputsText,
  estimateFirstUnitTicks,
  filterEquipment,
  filterIndustryPendingOrders,
  filterLineQueuedOrders,
  finiteNumber,
  formatIndustryNumber,
  formatInputsText,
  formatQty,
  formatRatePercent,
  formatTaxPercent,
  isIndustryOrder,
  lineLastTickOf,
  lineProgressOf,
  lineRetoolOf,
  lineStatusOf,
  normalizeEquipmentList,
  occupiedFactoryNote,
  parseLineAllocation,
  parseProductChange,
  parseStartLineForm,
  parseTaxForm,
  prepareIndustryPendingOrderWrite,
  productChangePreview,
  readEquipmentCatalog,
  readFactoryPool,
  readProductionLine,
  readTaxPolicy,
  retoolTicksOf,
  taxProjection,
  withdrawPendingOrderFromWorld,
} from "./industryModel.js";

const INDUSTRY_PANEL_WIDTH = "min(24rem, calc(100vw - 1rem))";

// Who the player is: all this panel reads of game.json.
const selectGameIdentity = (game) => ({ country: game?.country || "", gameDate: game?.gameDate || "" });

// Engine bottleneck codes → the words a player reads. Same labels as the
// Construction drawer and the Ledger, kept local so the drawers load
// independently.
const BOTTLENECK_LABELS = {
  shortage: "Shortage",
  financing_gap: "Financing gap",
  input_shortage: "Input shortage",
  labor_shortage: "Labour shortage",
  factory_capacity: "Factory capacity limit",
  payroll_shortage: "Payroll shortage",
  equipment_shortage: "Equipment shortage",
  welfare_shortfall: "Welfare shortfall",
  variable_error: "Tracked value error",
  command_rejected: "Command rejected",
  construction_shortage: "Construction material limit",
};
const bottleneckLabel = (code) => BOTTLENECK_LABELS[code] || "Bottleneck";

const num = (value) => formatLedgerNumber(value);
const ratioPercent = (value, decimals = 0) => `${formatLedgerNumber((Number(value) || 0) * 100, decimals)}%`;
const amountTicksMonths = (ticks, months) => `${num(ticks)} ${Number(ticks) === 1 ? "tick" : "ticks"} (${num(months)} ${Number(months) === 1 ? "month" : "months"})`;

// Flat neutral surfaces and text, like the Construction and Ledger drawers:
// shared grey tokens first, the UI theme's overlay cards where one is set. No
// gradients or retired colours.
const cardStyle = {
  border: "1px solid var(--oh-grey-border, rgba(255,255,255,.1))",
  borderRadius: "12px",
  background: "var(--oh-ui-overlay-card, rgba(255,255,255,.035))",
  padding: ".6rem .68rem",
  minWidth: 0,
  boxSizing: "border-box",
};
const cardLabelStyle = {
  fontSize: ".6rem",
  fontWeight: 850,
  letterSpacing: ".09em",
  textTransform: "uppercase",
  color: "var(--oh-grey-faint, rgba(231,231,234,.38))",
  fontVariantNumeric: "tabular-nums",
};
const sublineStyle = {
  marginTop: ".2rem",
  fontSize: ".66rem",
  lineHeight: 1.45,
  color: "var(--oh-grey-muted, rgba(231,231,234,.6))",
  overflowWrap: "anywhere",
};
const inlineValueStyle = {
  color: "var(--oh-grey-text, #e7e7ea)",
  fontWeight: 750,
  fontVariantNumeric: "tabular-nums",
};
const warnNoteStyle = {
  marginTop: ".28rem",
  fontSize: ".64rem",
  lineHeight: 1.45,
  color: "#fde68a",
  overflowWrap: "anywhere",
  fontVariantNumeric: "tabular-nums",
};
const errorNoteStyle = {
  marginTop: ".28rem",
  fontSize: ".64rem",
  lineHeight: 1.45,
  color: "#fca5a5",
  overflowWrap: "anywhere",
  fontVariantNumeric: "tabular-nums",
};
const fieldStyle = {
  display: "flex",
  flexDirection: "column",
  gap: ".22rem",
  minWidth: 0,
};
const fieldLabelStyle = {
  fontSize: ".64rem",
  fontWeight: 750,
  lineHeight: 1.35,
  color: "var(--oh-grey-muted, rgba(231,231,234,.6))",
};
const inputStyle = {
  width: "100%",
  minWidth: 0,
  minHeight: "40px",
  boxSizing: "border-box",
  border: "1px solid var(--oh-grey-border, rgba(255,255,255,.14))",
  borderRadius: "8px",
  background: "rgba(255,255,255,.04)",
  color: "var(--oh-grey-text, #e7e7ea)",
  fontFamily: "inherit",
  fontSize: ".72rem",
  lineHeight: 1.3,
  padding: ".42rem .55rem",
  fontVariantNumeric: "tabular-nums",
};
const baseButtonStyle = {
  border: "1px solid var(--oh-grey-border, rgba(255,255,255,.14))",
  borderRadius: "8px",
  background: "var(--oh-ui-overlay-card, rgba(255,255,255,.05))",
  color: "var(--oh-grey-text, #e7e7ea)",
  cursor: "pointer",
  fontFamily: "inherit",
  fontSize: ".68rem",
  fontWeight: 760,
  lineHeight: 1.2,
  minHeight: "40px",
  padding: ".42rem .72rem",
  boxSizing: "border-box",
};
const primaryButtonStyle = {
  ...baseButtonStyle,
  background: "var(--oh-ui-glass-active, rgba(255,255,255,0.1))",
  borderColor: "var(--oh-grey-border-strong, rgba(255,255,255,.24))",
};
const quietButtonStyle = {
  ...baseButtonStyle,
  background: "transparent",
};
const dangerButtonStyle = {
  ...baseButtonStyle,
  borderColor: "rgba(239,68,68,.34)",
  background: "rgba(239,68,68,.08)",
  color: "#fca5a5",
};
const buttonDisabledStyle = (disabled) => ({
  opacity: disabled ? 0.55 : 1,
  cursor: disabled ? "not-allowed" : "pointer",
});

const PILL_TONES = {
  neutral: ["rgba(255,255,255,.06)", "rgba(255,255,255,.12)", "rgba(255,255,255,.62)"],
  info: ["rgba(96,165,250,.12)", "rgba(96,165,250,.26)", "#bfdbfe"],
  good: ["rgba(34,197,94,.11)", "rgba(34,197,94,.24)", "#86efac"],
  warn: ["rgba(245,158,11,.12)", "rgba(245,158,11,.28)", "#fde68a"],
  bad: ["rgba(239,68,68,.1)", "rgba(239,68,68,.22)", "#fca5a5"],
};

const Pill = ({ children, tone = "neutral" }) => {
  const [background, border, color] = PILL_TONES[tone] || PILL_TONES.neutral;
  return (
    <span style={{
      display: "inline-flex",
      alignItems: "center",
      gap: ".2rem",
      border: `1px solid ${border}`,
      background,
      color,
      borderRadius: "999px",
      padding: ".14rem .46rem",
      fontSize: ".62rem",
      fontWeight: 750,
      lineHeight: 1.25,
      maxWidth: "100%",
      overflowWrap: "anywhere",
      fontVariantNumeric: "tabular-nums",
    }}>{children}</span>
  );
};

// Stage 4: a queued order that came from an AI Command plan the player
// confirmed in the Actions panel (world.economy.modern.pendingOrders entry with
// origin "ai-command"). Manual orders carry no origin and show no tag.
const AiOrderTag = () => (
  <span
    data-industry-ai-order=""
    title="Queued by the AI Command plan you confirmed in the Actions panel."
    style={{
      display: "inline-flex",
      alignItems: "center",
      flexShrink: 0,
      border: "1px solid rgba(96,165,250,.26)",
      background: "rgba(96,165,250,.12)",
      color: "#bfdbfe",
      borderRadius: "999px",
      padding: ".14rem .46rem",
      fontSize: ".62rem",
      fontWeight: 750,
      lineHeight: 1.25,
    }}
  >
    AI order
  </span>
);

// A flat meter: one grey track and one solid fill. No gradients, no animation.
const Bar = ({ value, tone = "good" }) => {
  const pct = Math.max(0, Math.min(100, Math.round((Number(value) || 0) * 100)));
  const fill = tone === "bad" ? "rgba(239,68,68,.82)" : tone === "warn" ? "rgba(245,158,11,.82)" : tone === "neutral" ? "rgba(148,163,184,.7)" : "rgba(148,163,184,.9)";
  return (
    <div aria-hidden="true" style={{ backgroundColor: "rgba(255,255,255,.08)", borderRadius: "999px", height: "5px", overflow: "hidden" }}>
      <div style={{ backgroundColor: fill, borderRadius: "999px", height: "100%", width: `${pct}%` }} />
    </div>
  );
};

const Section = ({ title, meta, children }) => (
  <section style={{ display: "flex", flexDirection: "column", gap: ".38rem", minWidth: 0 }}>
    <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: ".35rem .6rem", flexWrap: "wrap", padding: "0 .1rem" }}>
      <h3 style={{ margin: 0, fontSize: ".66rem", fontWeight: 850, letterSpacing: ".1em", textTransform: "uppercase", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>{title}</h3>
      {meta}
    </div>
    {children}
  </section>
);

const sectionMetaStyle = {
  fontSize: ".62rem",
  color: "var(--oh-grey-faint, rgba(231,231,234,.38))",
  fontVariantNumeric: "tabular-nums",
};

// A label/value line inside a card: fixed label, engine value wrapped in
// data-no-translate. `tone` colours the value only, never the surface.
const MetricLine = ({ label, value, metric, tone }) => (
  <div data-industry-metric={metric} style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: ".25rem .6rem", flexWrap: "wrap", fontSize: ".66rem", lineHeight: 1.5 }}>
    <span style={{ color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>{label}</span>
    <span
      data-no-translate
      style={{
        color: tone === "bad" ? "#fca5a5" : tone === "warn" ? "#fde68a" : "var(--oh-grey-text, #e7e7ea)",
        fontWeight: tone ? 760 : 700,
        fontVariantNumeric: "tabular-nums",
        textAlign: "right",
        overflowWrap: "anywhere",
      }}
    >{value}</span>
  </div>
);

const PoolStat = ({ label, value, metric, tone }) => (
  <div style={{ ...cardStyle, padding: ".48rem .55rem" }} data-industry-pool-metric={metric}>
    <div style={{ ...cardLabelStyle, fontSize: ".56rem", letterSpacing: ".06em" }}>{label}</div>
    <div data-no-translate style={{ marginTop: ".14rem", fontSize: ".82rem", fontWeight: 820, lineHeight: 1.2, fontVariantNumeric: "tabular-nums", color: tone === "warn" ? "#fde68a" : "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>{value}</div>
  </div>
);

// Small factory mark for the drawer header (the HUD button draws its own).
const IndustryMark = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 20V10l5 3V10l5 3V7l4 3V4h3v16Z" />
    <path d="M7 20v-3M11 20v-3M15 20v-3" />
  </svg>
);

// One production line: what it makes today, its status pill, allocated IC/day,
// progress and efficiency, the last tick's staff and output, any retool, the
// IC/day control, Change product with its retool note, Cancel line with an
// inline confirmation, its queued change and line-scoped bottleneck notes.
const LineCard = ({
  line,
  equipment,
  icText,
  onIcChange,
  onUpdate,
  retoolValue,
  onRetoolChange,
  retoolPreview,
  onChangeProduct,
  onAskCancel,
  onKeep,
  onConfirmCancel,
  confirming,
  orderContext,
  disabled,
}) => {
  const blocked = line.blocked || disabled;
  const draftValue = finiteNumber(icText);
  const draftValid = draftValue !== null && draftValue >= 0;
  const updateDisabled = blocked || !draftValid || Math.abs(draftValue - line.icAllocated) < 1e-9;
  const changeDisabled = blocked || !retoolPreview;
  const retoolGroups = equipmentGroups(equipment.filter((item) => item.id !== line.product));
  return (
    <div style={cardStyle} data-industry-line={line.id} data-industry-line-status={line.status}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".35rem .5rem", flexWrap: "wrap" }}>
        <span style={{ display: "inline-flex", alignItems: "baseline", gap: ".35rem", minWidth: 0, flexWrap: "wrap" }}>
          <span data-no-translate style={{ fontSize: ".8rem", fontWeight: 760, color: "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>{line.productLabel}</span>
          {line.issue && <span data-no-translate style={{ fontSize: ".6rem", color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>{line.issue}</span>}
        </span>
        <Pill tone={line.statusTone}>{line.statusLabel}</Pill>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: ".15rem .6rem", marginTop: ".26rem", fontSize: ".64rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>
        {line.category && <span data-no-translate>{categoryLabel(line.category)}</span>}
        <span>Line <strong data-no-translate style={inlineValueStyle}>{line.id}</strong></span>
      </div>

      <div style={{ marginTop: ".3rem" }}>
        <MetricLine label="IC/day allocated" value={`${num(line.icAllocated)} IC/day`} metric="allocated" />
        <MetricLine label="Progress" value={`${num(line.progressICDays)} / ${num(line.icDays)} IC-days · ${ratioPercent(line.progressRatio)}`} metric="progress" />
        <div style={{ marginTop: ".24rem" }}><Bar value={line.progressRatio} tone={line.status === "paused" ? "warn" : "good"} /></div>
        <div style={{ marginTop: ".18rem" }}>
          <MetricLine label="Efficiency" value={ratioPercent(line.efficiency)} metric="efficiency" />
          {line.retool.active && (
            <>
              <MetricLine label="Retooling to" value={line.retool.targetLabel || "—"} metric="retooling-to" tone="warn" />
              <MetricLine label="Retool ticks left" value={num(line.retool.ticks)} metric="retool-ticks" tone={line.retool.ticks > 0 ? "warn" : undefined} />
            </>
          )}
          <MetricLine label="Queued units" value={num(line.queuedUnits)} metric="queued-units" />
          <MetricLine label="Workers last tick" value={num(line.last.workers)} metric="workers" />
          <MetricLine label="Payroll last tick" value={line.last.payrollText} metric="payroll" />
          <MetricLine label="Output last tick" value={line.last.outputText} metric="output" />
          <MetricLine label="Inputs last tick" value={line.last.inputsText || "—"} metric="inputs" />
        </div>
      </div>

      <div style={{ marginTop: ".36rem", display: "flex", flexDirection: "column", gap: ".24rem" }}>
        <label htmlFor={`industry-ic-${line.id}`} style={fieldLabelStyle}>IC/day for this line</label>
        <div style={{ display: "flex", gap: ".32rem", flexWrap: "wrap", alignItems: "stretch" }}>
          <input
            id={`industry-ic-${line.id}`}
            type="number"
            min="0"
            step="0.5"
            inputMode="decimal"
            value={icText}
            onChange={(event) => onIcChange(event.target.value)}
            disabled={blocked}
            data-industry-ic-input={line.id}
            style={{ ...inputStyle, flex: "1 1 6rem", width: "auto" }}
          />
          <button
            type="button"
            className="oh-tap-row"
            onClick={onUpdate}
            disabled={updateDisabled}
            data-industry-update={line.id}
            style={{ ...primaryButtonStyle, ...buttonDisabledStyle(updateDisabled) }}
          >Update</button>
        </div>
        {!draftValid && <div role="alert" style={errorNoteStyle}>{INDUSTRY_MESSAGES.badIc}</div>}

        <div style={{ borderTop: "1px solid var(--oh-grey-border, rgba(255,255,255,.1))", paddingTop: ".3rem", display: "flex", flexDirection: "column", gap: ".24rem" }}>
          <label htmlFor={`industry-product-${line.id}`} style={fieldLabelStyle}>Change product</label>
          <select
            id={`industry-product-${line.id}`}
            value={retoolValue}
            onChange={(event) => onRetoolChange(event.target.value)}
            disabled={blocked}
            data-industry-product-select={line.id}
            style={inputStyle}
          >
            <option value="">Keep current product</option>
            {retoolGroups.map((group) => (
              <optgroup key={group.category} label={group.label} data-no-translate>
                {group.items.map((item) => (
                  <option key={item.id} value={item.id} data-no-translate>{`${item.label} — ${item.issue}`}</option>
                ))}
              </optgroup>
            ))}
          </select>
          {retoolPreview && (
            retoolPreview.pausesWork ? (
              <div data-industry-retool-note={line.id} style={warnNoteStyle}>
                {`Changing product retools this line: production pauses for ${num(retoolPreview.retoolTicks)} ${retoolPreview.retoolTicks === 1 ? "tick" : "ticks"}, progress restarts from zero and efficiency resets to ${ratioPercent(retoolPreview.efficiencyStart)}.`}
              </div>
            ) : (
              <div data-industry-retool-note={line.id} style={warnNoteStyle}>
                {`Changing product switches the line at the next tick: progress restarts from zero and efficiency resets to ${ratioPercent(retoolPreview.efficiencyStart)}.`}
              </div>
            )
          )}
          <button
            type="button"
            className="oh-tap-row"
            onClick={onChangeProduct}
            disabled={changeDisabled}
            data-industry-change-product={line.id}
            style={{ ...primaryButtonStyle, alignSelf: "flex-start", ...buttonDisabledStyle(changeDisabled) }}
          >Change product</button>
        </div>

        <div style={{ display: "flex", gap: ".32rem", flexWrap: "wrap" }}>
          {!confirming && (
            <button
              type="button"
              className="oh-tap-row"
              onClick={onAskCancel}
              disabled={blocked}
              data-industry-cancel={line.id}
              style={{ ...quietButtonStyle, ...buttonDisabledStyle(blocked) }}
            >Cancel line</button>
          )}
        </div>
      </div>

      {confirming && !line.queuedOrders.length && (
        <div data-industry-cancel-confirm={line.id} role="alert" style={{ marginTop: ".36rem", border: "1px solid rgba(239,68,68,.28)", background: "rgba(239,68,68,.07)", borderRadius: "8px", padding: ".5rem .55rem" }}>
          <div style={{ fontSize: ".68rem", lineHeight: 1.45, color: "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>Cancel this production line?</div>
          <div data-no-translate style={{ marginTop: ".12rem", fontSize: ".7rem", fontWeight: 760, lineHeight: 1.4, color: "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>{line.productLabel}</div>
          <div style={{ marginTop: ".12rem", fontSize: ".66rem", lineHeight: 1.45, color: "var(--oh-grey-muted, rgba(231,231,234,.6))", overflowWrap: "anywhere" }}>Its product and progress are removed, and the factory IC/day it uses is freed for other lines or construction. Nothing is refunded.</div>
          <div style={{ display: "flex", gap: ".32rem", flexWrap: "wrap", marginTop: ".32rem" }}>
            <button
              type="button"
              className="oh-tap-row"
              onClick={onConfirmCancel}
              disabled={disabled}
              data-industry-confirm-cancel={line.id}
              style={{ ...dangerButtonStyle, ...buttonDisabledStyle(disabled) }}
            >Cancel production line</button>
            <button
              type="button"
              className="oh-tap-row"
              onClick={onKeep}
              disabled={disabled}
              data-industry-keep={line.id}
              style={quietButtonStyle}
            >Keep line</button>
          </div>
        </div>
      )}

      {line.queuedOrders.map((order) => (
        <div key={order.index} data-industry-line-queued={order.index} style={{ marginTop: ".32rem", display: "flex", alignItems: "center", gap: ".3rem .45rem", flexWrap: "wrap", border: "1px solid var(--oh-grey-border, rgba(255,255,255,.1))", borderRadius: "8px", background: "rgba(255,255,255,.03)", padding: ".34rem .45rem" }}>
          <Pill tone="info">Queued</Pill>
          <span data-no-translate style={{ flex: "1 1 8rem", minWidth: 0, fontSize: ".64rem", lineHeight: 1.45, color: "var(--oh-grey-muted, rgba(231,231,234,.6))", overflowWrap: "anywhere" }}>{describeIndustryOrder(order, orderContext)}</span>
        </div>
      ))}
      {line.blocked && (
        <div data-industry-line-blocked={line.id} style={sublineStyle}>A change is queued for this line. Withdraw it under Queued industry orders to make another change.</div>
      )}

      {line.notes.map((entry, index) => (
        <div key={`${entry.code}:${entry.line || ""}:${index}`} data-industry-line-note={entry.code} style={{ display: "flex", alignItems: "center", gap: ".3rem", flexWrap: "wrap", marginTop: ".3rem" }}>
          <Pill tone={entry.advisory ? "warn" : "bad"}>{bottleneckLabel(entry.code)}</Pill>
          <span data-no-translate style={{ fontSize: ".64rem", lineHeight: 1.45, color: "var(--oh-grey-muted, rgba(231,231,234,.6))", overflowWrap: "anywhere" }}>{entry.message}</span>
        </div>
      ))}
    </div>
  );
};

const IndustryPanel = ({ open, onClose, width, onResize, onResizeEnd }) => {
  const isMobile = useIsMobile();
  const [isResizing, setIsResizing] = useState(false);
  const [handleHover, setHandleHover] = useState(false);

  const world = useRuntimeState("world");
  const identity = useRuntimeState("game", selectGameIdentity);
  const features = useActiveFeatures();
  const economy = economyOf(features);
  const country = identity?.country || "";
  const gameDate = identity?.gameDate || "";
  const definition = world?.economyDefinition ?? null;
  const ledgerState = world?.economy ?? null;
  const activeMode = economy.enabled ? economy.mode : "narrative";
  const projection = useMemo(
    () => projectLedger({ definition, state: ledgerState, mode: activeMode, player: country, focusPolity: country }),
    [definition, ledgerState, activeMode, country],
  );

  // Form and card state.
  const [productSearch, setProductSearch] = useState("");
  const [productDraft, setProductDraft] = useState("");
  const [icDraft, setIcDraft] = useState("");
  const icTouchedRef = useRef(false);
  const [taxDraft, setTaxDraft] = useState("");
  const taxTouchedRef = useRef(false);
  const [feedback, setFeedback] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [confirmingId, setConfirmingId] = useState("");
  const [drafts, setDrafts] = useState({});
  const [retoolDrafts, setRetoolDrafts] = useState({});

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

  const worldReady = world !== null && world !== undefined;
  const installed = projection.installed;
  const showIndustry = installed && projection.mode !== "narrative";
  const focusedRow = projection.polities.find((row) => row.isPlayer)
    || projection.polities.find((row) => row.polity === country)
    || projection.polities[0]
    || null;
  const modern = focusedRow?.modern ?? null;
  const modernRates = useMemo(() => projection.definition?.modern ?? {}, [projection.definition]);
  const equipment = useMemo(() => readEquipmentCatalog(world, projection), [world, projection]);
  const lines = useMemo(() => (Array.isArray(modern?.lines) ? modern.lines : []), [modern]);
  const rawPendingOrders = useMemo(() => (Array.isArray(modern?.pendingOrders) ? modern.pendingOrders : []), [modern]);
  const pendingOrders = useMemo(
    () => filterIndustryPendingOrders(rawPendingOrders, country),
    [rawPendingOrders, country],
  );
  // When a skip applies every queued order, the old "Order queued" banner is
  // no longer true; clear it as the queue drains.
  const pendingCountRef = useRef(0);
  useEffect(() => {
    if (pendingCountRef.current > 0 && pendingOrders.length === 0) setFeedback(null);
    pendingCountRef.current = pendingOrders.length;
  }, [pendingOrders.length]);
  const pool = useMemo(() => readFactoryPool(modern), [modern]);
  const ownedTokens = useMemo(
    () => (Array.isArray(focusedRow?.tokens)
      ? focusedRow.tokens
      : (Array.isArray(modern?.tokens) ? modern.tokens : [])),
    [focusedRow, modern],
  );
  // Occupied factory sites are already left out of the pool's live total; a
  // short note explains why the total is lower than the sites suggest.
  const occupiedFactories = useMemo(
    () => occupiedOwnedSites({ tokens: ownedTokens, owner: focusedRow?.polity || country, role: "factory" }),
    [ownedTokens, focusedRow, country],
  );
  const unitLabel = projection.unit?.label || projection.unit?.symbol || "";
  const moneyText = useCallback((value) => `${formatLedgerNumber(value)}${unitLabel ? ` ${unitLabel}` : ""}`, [unitLabel]);
  const rowBottlenecks = useMemo(
    () => (Array.isArray(focusedRow?.bottlenecks) ? focusedRow.bottlenecks : []),
    [focusedRow],
  );
  const lineViews = useMemo(
    () => lines.map((line) => readProductionLine(line, { pendingOrders, bottlenecks: rowBottlenecks, unitLabel })),
    [lines, pendingOrders, rowBottlenecks, unitLabel],
  );

  const view = !worldReady
    ? "loading"
    : !installed
      ? (projection.error ? "error" : "none")
      : projection.mode === "narrative"
        ? "off"
        : !focusedRow
          ? "nopolities"
          : (!modern || equipment.length === 0)
            ? "nobuild"
            : "industry";

  const rejectedNotices = rowBottlenecks.filter((entry) => entry.code === "command_rejected");
  const poolNotes = rowBottlenecks.filter((entry) => (entry.code === "factory_capacity" || entry.code === "payroll_shortage") && !entry.construction && !entry.line);

  const productLabels = useMemo(() => Object.fromEntries(equipment.map((item) => [item.id, item.label])), [equipment]);
  const lineNames = useMemo(() => Object.fromEntries(lines.map((line) => [line.id, line.productLabel || line.product || line.id])), [lines]);
  const orderContext = useMemo(() => ({ productLabels, lineNames, lines, rates: modernRates }), [productLabels, lineNames, lines, modernRates]);

  // The Start form's live figures: spare-aware effective IC/day, costs and the
  // first unit's ETA under the efficiency ramp.
  const efficiencyStart = Number(modernRates.efficiencyStart) || 0;
  const efficiencyGainPerTick = Number(modernRates.efficiencyGainPerTick) || 0;
  const workDaysPerTick = Number(modernRates.workDaysPerTick) || 30;
  const workersPerIC = Number(modernRates.workersPerIC) || 0;
  const defaultIc = pool.spareIC > 0 ? pool.spareIC : 1;
  const icText = icDraft === "" && !icTouchedRef.current ? formatIndustryNumber(defaultIc) : icDraft;
  const selectedEquipment = equipment.find((item) => item.id === productDraft) || null;
  const startParsed = parseStartLineForm({ product: selectedEquipment?.id || "", ic: icText, equipment });
  const requestedIC = startParsed.values.ic;
  const existingAllocatedIC = pool.productionAllocatedIC + pool.constructionAllocatedIC;
  const effectiveIC = effectiveIndustryIC({ requestedIC: requestedIC ?? 0, existingAllocatedIC, capacityIC: pool.capacityIC });
  const overSpare = requestedIC !== null && requestedIC > pool.spareIC + 1e-9;
  const eta = selectedEquipment && requestedIC !== null
    ? estimateFirstUnitTicks({
      icDaysPerUnit: selectedEquipment.icDays,
      icPerDay: effectiveIC,
      efficiency: efficiencyStart,
      efficiencyGainPerTick,
      workDaysPerTick,
    })
    : null;
  const estimatedWorkers = effectiveIC * workersPerIC;
  const submitDisabled = busy || !worldReady || !country || !modern || !selectedEquipment || !startParsed.ok;
  const pickerGroups = useMemo(() => equipmentGroups(equipment, productSearch), [equipment, productSearch]);

  // Tax policy: current rate, GDP, tax revenue and projected revenue at the
  // entered percentage.
  const tax = useMemo(() => readTaxPolicy(focusedRow), [focusedRow]);
  const taxDefaultText = formatIndustryNumber(tax.currentPercent);
  const taxText = taxDraft === "" && !taxTouchedRef.current ? taxDefaultText : taxDraft;
  const taxParsed = parseTaxForm({ percent: taxText, gdpMonthly: tax.gdpMonthly, currentRate: tax.currentRate });
  const taxApplyDisabled = busy || !worldReady || !country || !modern || !taxParsed.ok;

  const runWrite = useCallback(async (mutator, okFeedback, failText) => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setFeedback(null);
    setBusy(true);
    try {
      let problem = "";
      const result = await mutateWorldState((currentWorld) => {
        const prepared = mutator(currentWorld);
        if (!prepared || !prepared.ok || !prepared.world) {
          problem = prepared?.error || "";
          return null;
        }
        return prepared.world;
      });
      if (result === null) {
        setFeedback({ tone: "error", text: problem || failText, detail: "" });
        return false;
      }
      setFeedback(okFeedback);
      return true;
    } catch (error) {
      setFeedback({ tone: "error", text: (error && typeof error.message === "string" && error.message) || failText, detail: "" });
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const appendOrder = useCallback(async (order, detail) => {
    const queued = await runWrite(
      (currentWorld) => prepareIndustryPendingOrderWrite(currentWorld, order, { startDate: gameDate }),
      { tone: "ok", text: "Order queued. It takes effect on the next tick.", detail },
      INDUSTRY_MESSAGES.orderFailed,
    );
    return queued;
  }, [runWrite, gameDate]);

  const withdrawOrder = useCallback(async (order) => {
    if (!order || !Number.isInteger(Number(order.index))) return;
    const index = Number(order.index);
    await runWrite(
      (currentWorld) => {
        const next = withdrawPendingOrderFromWorld(currentWorld, index);
        return next
          ? { ok: true, world: next }
          : { ok: false, error: INDUSTRY_MESSAGES.withdrawFailed };
      },
      { tone: "ok", text: "Order withdrawn. It will not be applied on the next tick.", detail: "" },
      INDUSTRY_MESSAGES.withdrawFailed,
    );
  }, [runWrite]);

  const draftTextFor = (line) => {
    const current = Number(line.icAllocated) || 0;
    const entry = drafts[line.id];
    if (entry && entry.base === current) return entry.text;
    return formatIndustryNumber(current);
  };
  const setDraftText = (line, text) => {
    const current = Number(line.icAllocated) || 0;
    setDrafts((previous) => ({ ...previous, [line.id]: { text, base: current } }));
  };
  const retoolValueFor = (line) => {
    const draft = retoolDrafts[line.id];
    if (!draft || draft === line.product || !equipment.some((item) => item.id === draft)) return "";
    return draft;
  };
  const retoolPreviewFor = (line) => productChangePreview({
    line,
    product: retoolValueFor(line),
    rates: modernRates,
    equipment,
  });

  const handleUpdate = async (line) => {
    const parsed = parseLineAllocation({ ic: draftTextFor(line) });
    if (!parsed.ok) return;
    const order = buildSetLineOrder({ polity: country, id: line.id, product: line.product, ic: parsed.ic });
    await appendOrder(order, describeIndustryOrder(order, orderContext));
  };
  const handleChangeProduct = async (line) => {
    const preview = retoolPreviewFor(line);
    if (!preview) return;
    const order = buildSetLineOrder({ polity: country, id: line.id, product: preview.nextProduct, ic: line.icAllocated });
    const ok = await appendOrder(order, describeIndustryOrder(order, orderContext));
    if (ok) setRetoolDrafts((previous) => ({ ...previous, [line.id]: "" }));
  };
  const handleCancelLine = async (line) => {
    const order = buildCancelLineOrder({ polity: country, id: line.id });
    const ok = await appendOrder(order, describeIndustryOrder(order, orderContext));
    if (ok) {
      setConfirmingId("");
      setDrafts((previous) => {
        const next = { ...previous };
        delete next[line.id];
        return next;
      });
      setRetoolDrafts((previous) => ({ ...previous, [line.id]: "" }));
    }
  };
  const handleSearchChange = (value) => {
    setProductSearch(value);
    if (productDraft && !filterEquipment(equipment, value).some((item) => item.id === productDraft)) {
      setProductDraft("");
    }
  };
  const handleStart = async (event) => {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    if (submitDisabled || !selectedEquipment) return;
    const order = buildSetLineOrder({ polity: country, product: selectedEquipment.id, ic: startParsed.values.ic });
    const ok = await appendOrder(order, describeIndustryOrder(order, orderContext));
    if (ok) {
      setProductDraft("");
      setProductSearch("");
      setIcDraft("");
      icTouchedRef.current = false;
    }
  };
  const handleApplyTax = async (event) => {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    if (taxApplyDisabled) return;
    const order = buildSetPolicyOrder({ polity: country, taxRate: taxParsed.values.fraction });
    const ok = await appendOrder(order, describeIndustryOrder(order, orderContext));
    if (ok) {
      setTaxDraft("");
      taxTouchedRef.current = false;
    }
  };

  const projectedRevenueText = taxParsed.projection.projectedRevenue === null
    ? "—"
    : moneyText(taxParsed.projection.projectedRevenue);

  return (
    <div
      className="oh-industry-drawer"
      data-oh-industry=""
      data-industry-view={view}
      style={{
        // Pinned to the top and bottom as the Ledger, Construction and Advisor
        // drawers are: a phone's address bar never takes the header or the ✕.
        position: "fixed",
        top: 0,
        bottom: 0,
        right: 0,
        transform: open ? "translateX(0)" : "translateX(100%)",
        ...(isMobile
          ? { left: 0, paddingTop: SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingLeft: SAFE_LEFT, paddingRight: SAFE_RIGHT, boxSizing: "border-box" }
          : { width: `calc(${width || INDUSTRY_PANEL_WIDTH} + ${SAFE_RIGHT})`, paddingTop: SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingRight: SAFE_RIGHT, boxSizing: "border-box", borderLeft: "1px solid var(--oh-grey-border, rgba(255,255,255,0.1))" }),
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
          <span aria-hidden="true" style={{ color: "var(--oh-ui-accent, #8ecbe8)", display: "inline-flex", alignItems: "center", flex: "0 0 auto" }}><IndustryMark /></span>
          <span style={{ color: "var(--oh-grey-text, #e7e7ea)", fontSize: ".86rem", fontWeight: 850, letterSpacing: ".02em" }}>Industry</span>
          <div style={{ flex: 1 }} />
          <button
            type="button"
            className="oh-tap"
            onClick={onClose}
            title="Close industry"
            aria-label="Close industry"
            style={{ background: "none", border: "none", color: "var(--oh-grey-muted, rgba(255,255,255,0.55))", cursor: "pointer", fontSize: "1.35rem", lineHeight: 1, padding: "0 0 0 0.4rem", display: "flex", alignItems: "center" }}
          >✕</button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: ".3rem", flexWrap: "wrap" }}>
          <span style={{
            display: "inline-flex",
            alignItems: "center",
            border: "1px solid var(--oh-grey-border, rgba(255,255,255,.1))",
            borderRadius: "999px",
            background: "var(--oh-ui-overlay-card, rgba(255,255,255,.04))",
            color: "var(--oh-grey-muted, rgba(231,231,234,.6))",
            fontSize: ".58rem",
            fontWeight: 700,
            letterSpacing: ".02em",
            lineHeight: 1.25,
            padding: ".14rem .48rem",
          }}>Engine-computed · orders apply next tick</span>
          {installed && (
            <Pill tone={showIndustry ? (projection.advisory ? "warn" : "info") : "neutral"}>
              {showIndustry ? <span data-no-translate>{projection.modeLabel}</span> : "Ledger off"}
            </Pill>
          )}
          {showIndustry && projection.advisory && <Pill tone="warn">Advisory only</Pill>}
          {showIndustry && projection.pending && !projection.error && <Pill tone="neutral">Not yet run</Pill>}
        </div>
        {installed && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: ".1rem .7rem", fontSize: ".62rem", lineHeight: 1.45, color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>
            {country && <span>Country <strong data-no-translate style={inlineValueStyle}>{country}</strong></span>}
            {unitLabel && <span>Unit <strong data-no-translate style={inlineValueStyle}>{unitLabel}</strong></span>}
            {showIndustry && <span>Ticks <strong data-no-translate style={inlineValueStyle}>{num(projection.ticks)}</strong></span>}
            {showIndustry && (
              <span>
                Last tick{" "}
                {projection.lastTickDate
                  ? <strong data-no-translate style={inlineValueStyle}>{projection.lastTickDate}</strong>
                  : <span>None yet</span>}
              </span>
            )}
          </div>
        )}
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden", padding: "0.75rem 0.75rem 1.25rem", display: "flex", flexDirection: "column", gap: "0.7rem" }}>
        {view === "loading" && (
          <div style={{ ...cardStyle, padding: "1rem .9rem" }}>
            <div style={{ fontSize: ".82rem", fontWeight: 800 }}>Opening industry</div>
            <p style={{ margin: ".3rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>Reading this game&apos;s factories and tax policy from the game state.</p>
          </div>
        )}

        {view === "none" && (
          <div style={{ ...cardStyle, padding: "1rem .9rem" }} data-industry-empty="none">
            <div style={{ fontSize: ".82rem", fontWeight: 800 }}>This scenario does not define a productive economy</div>
            <p style={{ margin: ".3rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>The scenario this game was started from does not define an economy, so there are no production lines or tax policy to manage here.</p>
          </div>
        )}

        {view === "error" && (
          <div role="alert" style={{ ...cardStyle, padding: "1rem .9rem", borderColor: "rgba(239,68,68,.28)" }} data-industry-empty="error">
            <div style={{ fontSize: ".82rem", fontWeight: 800 }}>The industry ledger could not be read</div>
            <p style={{ margin: ".3rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>The economy definition in this game is not valid, so the engine cannot keep its books.</p>
            <div data-no-translate style={{ marginTop: ".5rem", fontSize: ".64rem", lineHeight: 1.45, color: "#fca5a5", background: "rgba(239,68,68,.08)", border: "1px solid rgba(239,68,68,.2)", borderRadius: "8px", padding: ".42rem .52rem", overflowWrap: "anywhere" }}>{projection.error}</div>
          </div>
        )}

        {view === "off" && (
          <div style={{ ...cardStyle, padding: "1rem .9rem" }} data-industry-empty="off">
            <div style={{ fontSize: ".82rem", fontWeight: 800 }}>The economy ledger is off</div>
            <p style={{ margin: ".3rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>The Economy ledger feature is off for this game, so industry is not running; the story and the AI describe its economy instead.</p>
            <p style={{ margin: ".34rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>When it is on, this panel runs production lines, sets the tax rate and follows what each factory makes.</p>
          </div>
        )}

        {view === "nobuild" && (
          <div style={{ ...cardStyle, padding: "1rem .9rem" }} data-industry-empty="nobuild">
            <div style={{ fontSize: ".82rem", fontWeight: 800 }}>No production lines can be run in this scenario</div>
            <p style={{ margin: ".3rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>This economy does not define equipment to make, so there is nothing to produce here.</p>
          </div>
        )}

        {view === "nopolities" && (
          <div style={{ ...cardStyle, padding: "1rem .9rem", fontSize: ".7rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }} data-industry-empty="nopolities">This ledger has no polities to show.</div>
        )}

        {view === "industry" && focusedRow && (
          <>
            {projection.error && (
              <div role="alert" style={{ ...cardStyle, padding: ".7rem .75rem", borderColor: "rgba(239,68,68,.28)" }}>
                <div style={{ fontSize: ".78rem", fontWeight: 800 }}>The ledger state could not be read</div>
                <p style={{ margin: ".26rem 0 0", fontSize: ".68rem", lineHeight: 1.5, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>The engine reported a problem with this game&apos;s saved ledger state, so the figures below show the scenario&apos;s starting values instead.</p>
                <div data-no-translate style={{ marginTop: ".45rem", fontSize: ".62rem", lineHeight: 1.45, color: "#fca5a5", background: "rgba(239,68,68,.08)", border: "1px solid rgba(239,68,68,.2)", borderRadius: "8px", padding: ".4rem .5rem", overflowWrap: "anywhere" }}>{projection.error}</div>
              </div>
            )}

            {projection.pending && !projection.error && (
              <div style={{ ...cardStyle, padding: ".7rem .75rem", borderColor: "var(--oh-grey-border-strong, rgba(255,255,255,.22))" }}>
                <div style={{ fontSize: ".78rem", fontWeight: 800 }}>The ledger has not run yet — these are starting values</div>
                <p style={{ margin: ".26rem 0 0", fontSize: ".68rem", lineHeight: 1.5, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>Orders you queue now will be applied when the engine runs its first ledger tick.</p>
              </div>
            )}

            {feedback && (
              <div
                role={feedback.tone === "error" ? "alert" : "status"}
                data-industry-feedback={feedback.tone}
                style={{
                  ...cardStyle,
                  padding: ".5rem .6rem",
                  borderColor: feedback.tone === "error" ? "rgba(239,68,68,.28)" : "rgba(148,163,184,.26)",
                  background: feedback.tone === "error" ? "rgba(239,68,68,.07)" : "rgba(148,163,184,.07)",
                }}
              >
                <div style={{ fontSize: ".68rem", lineHeight: 1.45, fontWeight: 700, color: feedback.tone === "error" ? "#fca5a5" : "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>{feedback.text}</div>
                {feedback.detail && <div data-no-translate style={{ marginTop: ".16rem", fontSize: ".64rem", lineHeight: 1.45, color: "var(--oh-grey-muted, rgba(231,231,234,.6))", overflowWrap: "anywhere" }}>{feedback.detail}</div>}
              </div>
            )}

            <div style={{ display: "flex", alignItems: "center", gap: ".4rem", flexWrap: "wrap", padding: "0 .1rem" }}>
              <span style={{ fontSize: ".6rem", fontWeight: 850, letterSpacing: ".09em", textTransform: "uppercase", color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>Your country</span>
              {country
                ? <span data-no-translate style={{ fontSize: ".8rem", fontWeight: 780, color: "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>{country}</span>
                : <span style={{ fontSize: ".68rem", color: "#fde68a" }}>No country is set for this game</span>}
            </div>

            {rejectedNotices.length > 0 && (
              <Section title="Order notices" meta={<span style={sectionMetaStyle}>{num(rejectedNotices.length)}</span>}>
                <div style={cardStyle} data-industry-notices="">
                  {rejectedNotices.map((entry, index) => (
                    <div key={`${entry.code}:${entry.line || ""}:${index}`} data-industry-notice={entry.code} style={{ display: "flex", alignItems: "center", gap: ".3rem", flexWrap: "wrap", marginTop: index === 0 ? 0 : ".3rem" }}>
                      <Pill tone={entry.advisory ? "warn" : "bad"}>{bottleneckLabel(entry.code)}</Pill>
                      <span data-no-translate style={{ fontSize: ".64rem", lineHeight: 1.45, color: "var(--oh-grey-muted, rgba(231,231,234,.6))", overflowWrap: "anywhere" }}>{entry.message}</span>
                    </div>
                  ))}
                </div>
              </Section>
            )}

            <Section title="Factory pool" meta={<span style={sectionMetaStyle}>Shared with construction</span>}>
              <div style={cardStyle} data-industry-pool="">
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(7rem, 1fr))", gap: ".4rem" }}>
                  <PoolStat label="Total IC/day" value={`${num(pool.capacityIC)} IC/day`} metric="capacity" />
                  <PoolStat label="Production lines" value={`${num(pool.productionAllocatedIC)} IC/day`} metric="production" />
                  <PoolStat label="Construction" value={`${num(pool.constructionAllocatedIC)} IC/day`} metric="construction" />
                  <PoolStat label="Spare IC/day" value={`${num(pool.spareIC)} IC/day`} metric="spare" tone={pool.spareIC <= 0 && pool.allocatedIC > 0 ? "warn" : undefined} />
                  <PoolStat label="Factory workers" value={num(pool.workers)} metric="workers" />
                  <PoolStat label="Used last tick" value={`${num(pool.usedIC)} IC/day`} metric="used" />
                </div>
                <p style={{ margin: ".4rem 0 0", fontSize: ".64rem", lineHeight: 1.5, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>Production lines and construction projects draw from the same factory pool. When together they ask for more than it can give, everything is scaled proportionally.</p>
                {occupiedFactories.length > 0 && (
                  <div data-industry-occupied-note="" style={warnNoteStyle}>{occupiedFactoryNote(occupiedFactories.length)}</div>
                )}
                {poolNotes.map((entry, index) => (
                  <div key={`${entry.code}:${index}`} data-industry-pool-note={entry.code} style={{ display: "flex", alignItems: "center", gap: ".3rem", flexWrap: "wrap", marginTop: ".3rem" }}>
                    <Pill tone={entry.advisory ? "warn" : "bad"}>{bottleneckLabel(entry.code)}</Pill>
                    <span data-no-translate style={{ fontSize: ".64rem", lineHeight: 1.45, color: "var(--oh-grey-muted, rgba(231,231,234,.6))", overflowWrap: "anywhere" }}>{entry.message}</span>
                  </div>
                ))}
              </div>
            </Section>

            <Section title="Production lines" meta={<span style={sectionMetaStyle}>{num(lineViews.length)}</span>}>
              {lineViews.length === 0 ? (
                <div style={{ ...cardStyle, fontSize: ".68rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }} data-industry-lines-empty="">No production lines are running. Start one below.</div>
              ) : lineViews.map((line) => (
                <LineCard
                  key={line.id}
                  line={line}
                  equipment={equipment}
                  icText={draftTextFor(line)}
                  onIcChange={(text) => setDraftText(line, text)}
                  onUpdate={() => handleUpdate(line)}
                  retoolValue={retoolValueFor(line)}
                  onRetoolChange={(value) => setRetoolDrafts((previous) => ({ ...previous, [line.id]: value }))}
                  retoolPreview={retoolPreviewFor(line)}
                  onChangeProduct={() => handleChangeProduct(line)}
                  onAskCancel={() => setConfirmingId(line.id)}
                  onKeep={() => setConfirmingId("")}
                  onConfirmCancel={() => handleCancelLine(line)}
                  confirming={confirmingId === line.id}
                  orderContext={orderContext}
                  disabled={busy}
                />
              ))}
            </Section>

            <Section title="Start a production line" meta={<span style={sectionMetaStyle}>Costs and time shown before you order</span>}>
              <form onSubmit={handleStart} style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".52rem" }} data-industry-form="" noValidate>
                <div style={fieldStyle}>
                  <label htmlFor="industry-product-search" style={fieldLabelStyle}>Search products</label>
                  <input
                    id="industry-product-search"
                    type="search"
                    value={productSearch}
                    onChange={(event) => handleSearchChange(event.target.value)}
                    disabled={busy}
                    placeholder="Search by name, category or issue"
                    autoComplete="off"
                    data-industry-product-search=""
                    style={inputStyle}
                  />
                </div>

                <div style={fieldStyle}>
                  <label htmlFor="industry-product" style={fieldLabelStyle}>Product</label>
                  <select
                    id="industry-product"
                    value={productDraft}
                    onChange={(event) => setProductDraft(event.target.value)}
                    disabled={busy}
                    data-industry-product=""
                    style={inputStyle}
                  >
                    <option value="">Choose a product</option>
                    {pickerGroups.map((group) => (
                      <optgroup key={group.category} label={group.label} data-no-translate>
                        {group.items.map((item) => (
                          <option key={item.id} value={item.id} data-no-translate>{`${item.label} — ${item.issue}`}</option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  {pickerGroups.length === 0 ? (
                    <div style={sublineStyle}>No products match your search.</div>
                  ) : !selectedEquipment ? (
                    <div style={sublineStyle}>{`Pick one of the ${num(equipment.length)} products your factories can make.`}</div>
                  ) : null}
                </div>

                {selectedEquipment ? (
                  <div style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".08rem", background: "rgba(255,255,255,.02)" }} data-industry-product-details="" data-industry-selected-product={selectedEquipment.id}>
                    <div style={cardLabelStyle}>What one unit costs</div>
                    <MetricLine label="Product" value={selectedEquipment.label} metric="product" />
                    <MetricLine label="Category" value={categoryLabel(selectedEquipment.category)} metric="category" />
                    <MetricLine label="Issue" value={selectedEquipment.issue} metric="issue" />
                    <MetricLine label="IC-days per unit" value={`${formatQty(selectedEquipment.icDays)} IC-days`} metric="ic-days" />
                    <MetricLine label="Inputs per unit" value={equipmentInputsText(selectedEquipment) || "—"} metric="inputs" />
                    <MetricLine label="Manpower per unit" value={num(selectedEquipment.manpower)} metric="manpower" />
                  </div>
                ) : (
                  <div style={{ ...cardStyle, background: "rgba(255,255,255,.02)", fontSize: ".68rem", lineHeight: 1.5, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }} data-industry-product-details="">Choose a product to see its cost per unit.</div>
                )}

                <div style={fieldStyle}>
                  <label htmlFor="industry-ic" style={fieldLabelStyle}>IC/day to allocate</label>
                  <input
                    id="industry-ic"
                    type="number"
                    min="0"
                    step="0.5"
                    inputMode="decimal"
                    value={icText}
                    onChange={(event) => {
                      icTouchedRef.current = true;
                      setIcDraft(event.target.value);
                    }}
                    disabled={busy}
                    data-industry-ic=""
                    style={inputStyle}
                  />
                  {requestedIC === null || requestedIC < 0
                    ? <div role="alert" style={errorNoteStyle}>{INDUSTRY_MESSAGES.badIc}</div>
                    : overSpare
                      ? <div style={warnNoteStyle}>This is more than the spare factory IC/day. Production lines and other projects share the pool, so everything will be scaled proportionally until capacity is freed or more factories are built.</div>
                      : <div style={sublineStyle}>Fits within the spare factory IC/day.</div>}
                </div>

                <div data-industry-eta="" style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".08rem", background: "rgba(255,255,255,.02)" }}>
                  <div style={cardLabelStyle}>First unit</div>
                  {!selectedEquipment ? (
                    <div style={sublineStyle}>Choose a product to see how long its first unit may take.</div>
                  ) : requestedIC === null || requestedIC < 0 ? (
                    <div style={sublineStyle}>Enter an IC/day amount to see how long the first unit may take.</div>
                  ) : requestedIC === 0 ? (
                    <div style={sublineStyle}>No work happens while IC/day is 0. Raise it before or after ordering to begin.</div>
                  ) : effectiveIC <= 0 ? (
                    <div style={warnNoteStyle}>There is no factory capacity to make anything yet. Build a factory or free some IC/day first.</div>
                  ) : eta ? (
                    <>
                      <div style={{ fontSize: ".68rem", lineHeight: 1.5, color: "var(--oh-grey-text, #e7e7ea)" }}>
                        {`About ${amountTicksMonths(eta.ticks, eta.months)} for the first unit at ${num(effectiveIC)} effective IC/day.`}
                        {estimatedWorkers > 0 && ` About ${num(estimatedWorkers)} workers are needed at that allocation.`}
                      </div>
                      <div style={sublineStyle}>A rough estimate only: missing materials, labour or shared factory capacity can pause or slow production.</div>
                    </>
                  ) : (
                    <div style={sublineStyle}>The first unit would not start at this allocation.</div>
                  )}
                  {selectedEquipment && requestedIC !== null && requestedIC > 0 && overSpare && effectiveIC > 0 && (
                    <div data-industry-effective-ic="" style={sublineStyle}>{`Shared with construction, this request works at ${num(effectiveIC)} effective IC/day.`}</div>
                  )}
                </div>

                {!country && (
                  <div role="alert" style={warnNoteStyle}>{INDUSTRY_MESSAGES.playerRequired}</div>
                )}
                <button
                  type="submit"
                  className="oh-tap-row"
                  data-industry-submit=""
                  disabled={submitDisabled}
                  style={{ ...primaryButtonStyle, width: "100%", ...buttonDisabledStyle(submitDisabled) }}
                >Start production line</button>
                <div style={sublineStyle}>Nothing is spent or started until the next tick. The order appears under Queued industry orders right away and can be withdrawn before time advances.</div>
              </form>
            </Section>

            <Section title="Tax rate" meta={<span style={sectionMetaStyle}>Funds payroll and public spending</span>}>
              <form onSubmit={handleApplyTax} style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".52rem" }} data-industry-tax="" noValidate>
                <div data-industry-tax-current="" style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".08rem", background: "rgba(255,255,255,.02)" }}>
                  <div style={cardLabelStyle}>Your country&apos;s books</div>
                  <MetricLine label="Current tax rate" value={tax.currentPercentText} metric="current-tax-rate" />
                  <MetricLine label="GDP (monthly)" value={moneyText(tax.gdpMonthly)} metric="gdp" />
                  <MetricLine label="Tax revenue" value={moneyText(tax.taxRevenue)} metric="tax-revenue" />
                  {!tax.hasGdp && (
                    <div style={sublineStyle}>This economy does not report monthly GDP yet, so projected revenue is shown as 0.</div>
                  )}
                </div>

                <div style={fieldStyle}>
                  <label htmlFor="industry-tax-rate" style={fieldLabelStyle}>Tax rate (%)</label>
                  <input
                    id="industry-tax-rate"
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    inputMode="decimal"
                    value={taxText}
                    onChange={(event) => {
                      taxTouchedRef.current = true;
                      setTaxDraft(event.target.value);
                    }}
                    disabled={busy}
                    data-industry-tax-input=""
                    style={inputStyle}
                  />
                  {taxParsed.errors.taxRate
                    ? <div role="alert" style={errorNoteStyle}>{taxParsed.errors.taxRate}</div>
                    : <div style={sublineStyle}>Enter a rate from 0% to 100%.</div>}
                </div>

                <div data-industry-tax-projection="" style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".08rem", background: "rgba(255,255,255,.02)" }}>
                  <div style={cardLabelStyle}>Projected revenue</div>
                  <MetricLine label="Projected monthly revenue" value={projectedRevenueText} metric="projected-revenue" tone={taxParsed.ok ? undefined : "warn"} />
                  <div style={sublineStyle}>Projected revenue is monthly GDP multiplied by the rate you enter. The engine counts each tax once: higher rates bring in more to fund factory and public payroll, while households and private spending keep less.</div>
                </div>

                {!country && (
                  <div role="alert" style={warnNoteStyle}>{INDUSTRY_MESSAGES.playerRequired}</div>
                )}
                <button
                  type="submit"
                  className="oh-tap-row"
                  data-industry-tax-apply=""
                  disabled={taxApplyDisabled}
                  style={{ ...primaryButtonStyle, width: "100%", ...buttonDisabledStyle(taxApplyDisabled) }}
                >Apply tax rate</button>
                <div style={sublineStyle}>The new rate takes effect on the next tick. The order appears under Queued industry orders right away and can be withdrawn before time advances.</div>
              </form>
            </Section>

            <Section title="Queued industry orders" meta={<span style={sectionMetaStyle}>{num(pendingOrders.length)}</span>}>
              <div style={cardStyle} data-industry-pending-list="">
                <p style={{ margin: "0 0 .34rem", fontSize: ".66rem", lineHeight: 1.5, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>Orders take effect on the next tick. Withdraw before time advances.</p>
                {pendingOrders.length === 0 ? (
                  <div style={{ fontSize: ".68rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }} data-industry-pending-empty="">No industry orders are waiting.</div>
                ) : (
                  <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: ".32rem" }}>
                    {pendingOrders.map((order) => (
                      <li
                        key={`${order.index}:${order.type}`}
                        data-industry-pending={order.index}
                        data-industry-pending-type={order.type}
                        style={{ display: "flex", alignItems: "center", gap: ".3rem .45rem", flexWrap: "wrap", border: "1px solid var(--oh-grey-border, rgba(255,255,255,.1))", borderRadius: "8px", background: "rgba(255,255,255,.03)", padding: ".38rem .45rem", minWidth: 0 }}
                      >
                        {order.origin === "ai-command" && <AiOrderTag />}
                        <span data-no-translate style={{ flex: "1 1 9rem", minWidth: 0, fontSize: ".66rem", lineHeight: 1.45, color: "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>{describeIndustryOrder(order, orderContext)}</span>
                        <button
                          type="button"
                          className="oh-tap-row"
                          onClick={() => withdrawOrder(order)}
                          disabled={busy}
                          data-industry-withdraw={order.index}
                          style={{ ...quietButtonStyle, ...buttonDisabledStyle(busy) }}
                        >Withdraw</button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Section>

            <div style={{ paddingTop: ".1rem", textAlign: "center", fontSize: ".6rem", lineHeight: 1.45, color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>Orders are queued for the game engine to apply at the next tick; the AI never runs your factories or sets your taxes for you. Estimates assume full materials, power and workers.</div>
          </>
        )}
      </div>
    </div>
  );
};

export { IndustryPanel };
export default IndustryPanel;
