/*! Open Megalomania — fork: player Construction drawer (orders, IC/day, progress), 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// A lazy right-hand drawer beside the Ledger: it reads the runtime world/game
// and the engine's ledger projection (`projectLedger`) and writes nothing but
// one-shot construction commands appended to `world.economy.modern.pendingOrders`
// through `mutateWorldState`. It never touches the AI and never edits the world
// directly: every order is applied by the engine at the start of the next tick.
// Pure helpers live in constructionModel.js and are re-exported here.
import React, { useCallback, useMemo, useRef, useState, useEffect } from "react";
import { ADVISOR_SLIDE } from "./advisorSlide.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP } from "../../runtime/mobileUi.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { economyOf, useActiveFeatures } from "../../runtime/gameFeatures.js";
import { mutateWorldState } from "../../runtime/gameState.js";
import { loadScenarioRegionCatalog } from "../../runtime/assets.js";
import { formatLedgerNumber, projectLedger } from "../../engine/economy/summary.js";
import {
  CONSTRUCTION_MESSAGES,
  buildAllocationOrder,
  buildCancelOrder,
  buildConstructionOrder,
  buildDemolitionOrder,
  buildExpansionOrder,
  buildRegionOptions,
  buildRetoolOrder,
  constructionCost,
  describePendingOrder,
  describeProjectKind,
  effectiveConstructionIC,
  eligibleExpansionSites,
  estimateSiteChange,
  estimateConstructionTicks,
  filterConstructionOrders,
  filterSitePickerSites,
  finiteNumber,
  formatConstructionNumber,
  groupSitesByRegion,
  isCoastalRegion,
  isOccupiedProject,
  isOccupiedToken,
  occupiedOwnedSites,
  occupiedSitesNote,
  ownerRuleForExpansion,
  ownerRuleForRetool,
  ownerRuleOf,
  parseConstructionForm,
  parseSiteChangeForm,
  preparePendingOrderWrite,
  projectKindOf,
  projectTargetICDays,
  regionCoastalStatus,
  retoolTypeOptions,
  siteChangeUnavailableReason,
  withdrawPendingOrderFromWorld,
} from "./constructionModel.js";

// Pure helpers, re-exported for tests and callers that import the panel module.
export {
  CONSTRUCTION_MESSAGES,
  CONSTRUCTION_ORDER_TYPES,
  MAX_PENDING_ORDERS,
  buildAllocationOrder,
  buildCancelOrder,
  buildConstructionOrder,
  buildDemolitionOrder,
  buildExpansionOrder,
  buildRegionOptions,
  buildRetoolOrder,
  constructionCost,
  describePendingOrder,
  describeProjectKind,
  effectiveConstructionIC,
  eligibleExpansionSites,
  estimateSiteChange,
  estimateConstructionTicks,
  expansionCost,
  filterConstructionOrders,
  filterSitePickerSites,
  finiteNumber,
  formatConstructionNumber,
  groupSitesByRegion,
  isCoastalRegion,
  isConstructionOrderType,
  isOccupiedProject,
  isOccupiedToken,
  occupiedOwnedSites,
  occupiedSitesNote,
  ownerRuleForExpansion,
  ownerRuleForRetool,
  ownerRuleOf,
  parseConstructionForm,
  parseSiteChangeForm,
  preparePendingOrderWrite,
  projectKindOf,
  projectTargetICDays,
  regionCoastalStatus,
  regionOwnerOf,
  retoolCost,
  retoolTypeOptions,
  siteChangeUnavailableReason,
  withdrawPendingOrderFromWorld,
} from "./constructionModel.js";

const CONSTRUCTION_PANEL_WIDTH = "min(24rem, calc(100vw - 1rem))";

// Who the player is: all this panel reads of game.json.
const selectGameIdentity = (game) => ({ country: game?.country || "", gameDate: game?.gameDate || "" });

// Engine bottleneck codes → the words a player reads. Same labels as the Ledger
// (and the new construction material limit), kept local so the two drawers can
// be loaded independently.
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

// Token roles in words a player reads, for the site-type picker and project
// cards. Engine data (role codes) is mapped here; the words are interface text.
const ROLE_LABELS = {
  source: "Resource role",
  transform: "Processing role",
  office: "Office role",
  welfare: "Welfare role",
  factory: "Factory role",
};
const roleLabel = (role) => ROLE_LABELS[role] || "";

const num = (value) => formatLedgerNumber(value);
const ratioPercent = (value, decimals = 0) => `${formatLedgerNumber((Number(value) || 0) * 100, decimals)}%`;
const clampRatio = (value) => Math.max(0, Math.min(1, Number(value) || 0));
const amountTicksMonths = (ticks, months) => `${num(ticks)} ${Number(ticks) === 1 ? "tick" : "ticks"} (${num(months)} ${Number(months) === 1 ? "month" : "months"})`;

// Flat neutral surfaces and text, like the Ledger drawer: shared grey tokens
// first, the UI theme's overlay cards where one is set. No gradients.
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
    data-construction-ai-order=""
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

const Section = ({ title, meta, children, sectionRef }) => (
  <section ref={sectionRef} style={{ display: "flex", flexDirection: "column", gap: ".38rem", minWidth: 0 }}>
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
  <div data-construction-metric={metric} style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: ".25rem .6rem", flexWrap: "wrap", fontSize: ".66rem", lineHeight: 1.5 }}>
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
  <div style={{ ...cardStyle, padding: ".48rem .55rem" }} data-construction-pool-metric={metric}>
    <div style={{ ...cardLabelStyle, fontSize: ".56rem", letterSpacing: ".06em" }}>{label}</div>
    <div data-no-translate style={{ marginTop: ".14rem", fontSize: ".82rem", fontWeight: 820, lineHeight: 1.2, fontVariantNumeric: "tabular-nums", color: tone === "warn" ? "#fde68a" : "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>{value}</div>
  </div>
);

// Small construction mark for the drawer header (the HUD button draws its own).
const ConstructionMark = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12.4 6.2 17.8 11.6" />
    <path d="M10.6 4.4 19.6 13.4 17 16 8 7Z" />
    <path d="M11.7 10.6 5.1 17.2a1.7 1.7 0 0 0 0 2.4l.3.3a1.7 1.7 0 0 0 2.4 0l6.6-6.6" />
  </svg>
);

// One active construction project: name, role, region, progress, efficiency,
// last tick's work, the IC/day control (Update / Pause / Resume), Cancel with
// an inline confirmation, any bottleneck scoped to it, and its queued change.
const ProjectCard = ({
  project,
  projectedTargetICDays,
  unitLabel,
  regionName,
  roleText,
  eta,
  draftText,
  onDraftChange,
  onUpdate,
  onPause,
  onResume,
  onAskCancel,
  onKeep,
  onConfirmCancel,
  confirming,
  queuedOrders,
  notes,
  orderContext,
  onWithdraw,
  disabled,
  occupied = false,
}) => {
  const workStatus = project.status === "active" ? "active" : "paused";
  const status = occupied ? "occupied" : workStatus;
  const kind = projectKindOf(project);
  const kindLabel = describeProjectKind(project);
  const kindPill = kind === "expand" ? "Expand" : kind === "retool" ? "Retool" : "Build";
  const name = project.label || project.tokenTypeLabel || project.tokenType || project.id;
  const progressICDays = Number(project.progressICDays) || 0;
  // Expand/retool targets come from the projection (`targetICDays` for the
  // added/new capacity); fall back to the recipe × capacity only if missing.
  const targetICDays = Math.max(0, Number(projectedTargetICDays ?? project.targetICDays) || 0);
  const progressRatio = targetICDays > 0 ? clampRatio(progressICDays / targetICDays) : clampRatio(project.progressRatio);
  const efficiency = clampRatio(project.efficiency);
  const allocated = Number(project.icAllocated) || 0;
  const last = project.last ?? {};
  const inputs = Array.isArray(last.inputs) ? last.inputs : [];
  const draftValue = finiteNumber(draftText);
  const draftValid = draftValue !== null && draftValue >= 0;
  const blocked = queuedOrders.length > 0 || disabled;
  const updateDisabled = blocked || !draftValid || Math.abs(draftValue - allocated) < 1e-9;
  const pauseDisabled = blocked || allocated <= 0;
  const resumeDisabled = blocked;
  const hasReserve = project.reserve !== null && project.reserve !== undefined;
  return (
    <div style={cardStyle} data-construction-project={project.id} data-construction-project-status={status}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".35rem .5rem", flexWrap: "wrap" }}>
        <span style={{ display: "inline-flex", alignItems: "baseline", gap: ".35rem", minWidth: 0, flexWrap: "wrap" }}>
          <span data-no-translate style={{ fontSize: ".8rem", fontWeight: 760, color: "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>{name}</span>
          <span data-no-translate style={{ fontSize: ".6rem", color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>{project.tokenTypeLabel}</span>
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: ".28rem", flexWrap: "wrap" }}>
          <Pill tone={kind === "build" ? "neutral" : "info"}>{kindPill}</Pill>
          <Pill tone={occupied ? "warn" : workStatus === "active" ? "good" : "neutral"}>
            {occupied ? "Occupied" : workStatus === "active" ? "Active" : "Paused"}
          </Pill>
        </span>
      </div>
      <div data-construction-project-kind={kind} style={{ marginTop: ".24rem", fontSize: ".68rem", fontWeight: 760, lineHeight: 1.4, color: "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>
        <span data-no-translate>{kindLabel}</span>
      </div>
      {occupied && (
        <div data-construction-project-occupied="" role="status" style={warnNoteStyle}>Under occupation — work paused</div>
      )}
      <div style={{ display: "flex", flexWrap: "wrap", gap: ".15rem .6rem", marginTop: ".26rem", fontSize: ".64rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>
        {roleText && <span>{roleText}</span>}
        <span>Region <strong data-no-translate style={inlineValueStyle}>{regionName}</strong></span>
        <span>Capacity <strong data-no-translate style={inlineValueStyle}>{num(project.capacity)}</strong></span>
        {hasReserve && <span>Reserve <strong data-no-translate style={inlineValueStyle}>{num(project.reserve)}</strong></span>}
      </div>

      <div style={{ marginTop: ".3rem" }}>
        <MetricLine label="IC/day allocated" value={`${num(allocated)} IC/day`} metric="allocated" />
        <MetricLine label="Progress" value={`${num(progressICDays)} / ${num(targetICDays)} IC-days · ${ratioPercent(progressRatio)}`} metric="progress" />
        <div style={{ marginTop: ".24rem" }}><Bar value={progressRatio} tone={workStatus === "paused" || occupied ? "warn" : "good"} /></div>
        <div style={{ marginTop: ".18rem" }}>
          <MetricLine label="Efficiency" value={ratioPercent(efficiency)} metric="efficiency" />
          <MetricLine label="Work last tick" value={`${num(last.workICDays)} IC-days`} metric="work-last" />
          <MetricLine label="Workers last tick" value={num(last.workers)} metric="workers" />
          <MetricLine label="Payroll last tick" value={`${num(last.payroll)}${unitLabel ? ` ${unitLabel}` : ""}`} metric="payroll" />
          <MetricLine label="Materials last tick" value={inputs.length > 0 ? inputs.map((input) => `${num(input.amount)} ${input.unit} ${input.label}`).join(", ") : "—"} metric="materials" />
        </div>
        {eta && (
          <div data-construction-project-eta="" style={sublineStyle}>
            {`Estimated time left: about ${amountTicksMonths(eta.ticks, eta.months)}.`}
          </div>
        )}
      </div>

      <div style={{ marginTop: ".36rem", display: "flex", flexDirection: "column", gap: ".24rem" }}>
        <label htmlFor={`construction-ic-${project.id}`} style={fieldLabelStyle}>IC/day for this project</label>
        <div style={{ display: "flex", gap: ".32rem", flexWrap: "wrap", alignItems: "stretch" }}>
          <input
            id={`construction-ic-${project.id}`}
            type="number"
            min="0"
            step="0.5"
            inputMode="decimal"
            value={draftText}
            onChange={(event) => onDraftChange(event.target.value)}
            disabled={blocked}
            data-construction-ic-input={project.id}
            style={{ ...inputStyle, flex: "1 1 6rem", width: "auto" }}
          />
          <button
            type="button"
            className="oh-tap-row"
            onClick={onUpdate}
            disabled={updateDisabled}
            data-construction-update={project.id}
            style={{ ...primaryButtonStyle, ...buttonDisabledStyle(updateDisabled) }}
          >Update</button>
        </div>
        <div style={{ display: "flex", gap: ".32rem", flexWrap: "wrap" }}>
          {allocated > 0 ? (
            <button
              type="button"
              className="oh-tap-row"
              onClick={onPause}
              disabled={pauseDisabled}
              data-construction-pause={project.id}
              style={{ ...quietButtonStyle, ...buttonDisabledStyle(pauseDisabled) }}
            >Pause</button>
          ) : (
            <button
              type="button"
              className="oh-tap-row"
              onClick={onResume}
              disabled={resumeDisabled}
              data-construction-resume={project.id}
              style={{ ...quietButtonStyle, ...buttonDisabledStyle(resumeDisabled) }}
            >Resume</button>
          )}
          {!confirming && (
            <button
              type="button"
              className="oh-tap-row"
              onClick={onAskCancel}
              disabled={blocked}
              data-construction-cancel={project.id}
              style={{ ...quietButtonStyle, ...buttonDisabledStyle(blocked) }}
            >Cancel</button>
          )}
        </div>
      </div>

      {confirming && !queuedOrders.length && (
        <div data-construction-cancel-confirm={project.id} role="alert" style={{ marginTop: ".36rem", border: "1px solid rgba(239,68,68,.28)", background: "rgba(239,68,68,.07)", borderRadius: "8px", padding: ".5rem .55rem" }}>
          <div style={{ fontSize: ".68rem", lineHeight: 1.45, color: "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>Cancel construction of this project?</div>
          <div data-no-translate style={{ marginTop: ".12rem", fontSize: ".7rem", fontWeight: 760, lineHeight: 1.4, color: "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>{name}</div>
          <div style={{ marginTop: ".12rem", fontSize: ".66rem", lineHeight: 1.45, color: "var(--oh-grey-muted, rgba(231,231,234,.6))", overflowWrap: "anywhere" }}>Materials and IC-days already spent are lost.</div>
          <div style={{ display: "flex", gap: ".32rem", flexWrap: "wrap", marginTop: ".32rem" }}>
            <button
              type="button"
              className="oh-tap-row"
              onClick={onConfirmCancel}
              disabled={disabled}
              data-construction-confirm-cancel={project.id}
              style={{ ...dangerButtonStyle, ...buttonDisabledStyle(disabled) }}
            >Cancel construction</button>
            <button
              type="button"
              className="oh-tap-row"
              onClick={onKeep}
              disabled={disabled}
              data-construction-keep={project.id}
              style={quietButtonStyle}
            >Keep building</button>
          </div>
        </div>
      )}

      {queuedOrders.map((order) => (
        <div key={order.index} data-construction-project-queued={order.index} style={{ marginTop: ".32rem", display: "flex", alignItems: "center", gap: ".3rem .45rem", flexWrap: "wrap", border: "1px solid var(--oh-grey-border, rgba(255,255,255,.1))", borderRadius: "8px", background: "rgba(255,255,255,.03)", padding: ".34rem .45rem" }}>
          {order.origin === "ai-command" && <AiOrderTag />}
          <Pill tone="info">Queued</Pill>
          <span data-no-translate style={{ flex: "1 1 8rem", minWidth: 0, fontSize: ".64rem", lineHeight: 1.45, color: "var(--oh-grey-muted, rgba(231,231,234,.6))", overflowWrap: "anywhere" }}>{describePendingOrder(order, orderContext)}</span>
          <button
            type="button"
            className="oh-tap-row"
            onClick={() => onWithdraw(order)}
            disabled={disabled}
            data-construction-withdraw={order.index}
            style={{ ...quietButtonStyle, ...buttonDisabledStyle(disabled) }}
          >Withdraw</button>
        </div>
      ))}

      {notes.map((entry, index) => (
        <div key={`${entry.code}:${entry.construction || ""}:${index}`} data-construction-project-note={entry.code} style={{ display: "flex", alignItems: "center", gap: ".3rem", flexWrap: "wrap", marginTop: ".3rem" }}>
          <Pill tone={entry.advisory ? "warn" : "bad"}>{bottleneckLabel(entry.code)}</Pill>
          <span data-no-translate style={{ fontSize: ".64rem", lineHeight: 1.45, color: "var(--oh-grey-muted, rgba(231,231,234,.6))", overflowWrap: "anywhere" }}>{entry.message}</span>
        </div>
      ))}
    </div>
  );
};

const ConstructionPanel = ({ open, onClose, width, onResize, onResizeEnd, request }) => {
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

  // Region catalog (async, never blocks rendering). A failure or an empty
  // catalog turns the region picker into a plain region-id box.
  const [regionCatalog, setRegionCatalog] = useState([]);
  const [regionStatus, setRegionStatus] = useState("loading");
  const [regionAttempt, setRegionAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setRegionStatus("loading");
    loadScenarioRegionCatalog({ force: false })
      .then((rows) => {
        if (cancelled) return;
        const list = Array.isArray(rows) ? rows : [];
        setRegionCatalog(list);
        setRegionStatus(list.length > 0 ? "ready" : "failed");
      })
      .catch(() => {
        if (cancelled) return;
        setRegionCatalog([]);
        setRegionStatus("failed");
      });
    return () => { cancelled = true; };
  }, [regionAttempt]);

  // Form fields. `siteType`/`icDraft` are empty until the user picks or types,
  // so their displayed defaults follow the first buildable type and the current
  // spare factory IC/day (or 1 when none is spare).
  const [siteType, setSiteType] = useState("");
  const [capacityDraft, setCapacityDraft] = useState("1");
  const [regionDraft, setRegionDraft] = useState("");
  const [labelDraft, setLabelDraft] = useState("");
  const [icDraft, setIcDraft] = useState("");
  const icTouchedRef = useRef(false);

  // Expand/retool form. Blank capacity/type/label drafts mean "use the
  // sensible default" for the selected site and action (1 for expansion, the
  // site's current capacity for retooling, the first other buildable type).
  const [changeSiteId, setChangeSiteId] = useState("");
  const [changeAction, setChangeAction] = useState("expand");
  // Search over the existing-site picker: matches site name, type, id or region.
  const [changeSiteSearch, setChangeSiteSearch] = useState("");
  const [changeCapacityDraft, setChangeCapacityDraft] = useState("");
  const [changeTypeDraft, setChangeTypeDraft] = useState("");
  const [changeLabelDraft, setChangeLabelDraft] = useState("");
  const [changeIcDraft, setChangeIcDraft] = useState("");
  const changeIcTouchedRef = useRef(false);
  // A map card's request (constructionOpen.js) is applied once per nonce; the
  // scroll waits until the working view (and with it the target section) is on
  // screen, so opening the lazy drawer for the first time still lands right.
  const changeSectionRef = useRef(null);
  const startSectionRef = useRef(null);
  const appliedRequestRef = useRef(0);
  const pendingScrollRef = useRef("");

  const [feedback, setFeedback] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [confirmingId, setConfirmingId] = useState("");
  const [drafts, setDrafts] = useState({});
  const [remembered, setRemembered] = useState({});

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
  const showConstruction = installed && projection.mode !== "narrative";
  const focusedRow = projection.polities.find((row) => row.isPlayer)
    || projection.polities.find((row) => row.polity === country)
    || projection.polities[0]
    || null;
  const modern = focusedRow?.modern ?? null;
  const modernRates = projection.definition?.modern ?? {};
  const buildable = useMemo(
    () => (Array.isArray(projection.definition?.modern?.buildable) ? projection.definition.modern.buildable : []),
    [projection.definition],
  );
  const constructions = useMemo(
    () => (Array.isArray(modern?.constructions) ? modern.constructions : []),
    [modern],
  );
  const rawPendingOrders = useMemo(
    () => (Array.isArray(modern?.pendingOrders) ? modern.pendingOrders : []),
    [modern],
  );
  // Construction lists only construction-domain orders; production-line and
  // tax orders belong to the Industry drawer. Withdraw keeps each order's
  // original `index` in the full pending list.
  const pendingOrders = useMemo(() => filterConstructionOrders(rawPendingOrders), [rawPendingOrders]);
  // When a skip applies every queued order, the old "Order queued" banner is
  // no longer true; clear it as the queue drains.
  const pendingCountRef = useRef(0);
  useEffect(() => {
    if (pendingCountRef.current > 0 && pendingOrders.length === 0) setFeedback(null);
    pendingCountRef.current = pendingOrders.length;
  }, [pendingOrders.length]);
  const factory = modern?.factory ?? {};
  const capacityIC = Number(factory.capacityIC) || 0;
  const allocatedIC = Number(factory.allocatedIC) || 0;
  const constructionAllocatedIC = Number.isFinite(Number(factory.constructionAllocatedIC))
    ? Number(factory.constructionAllocatedIC)
    : constructions.reduce((sum, project) => sum + (Number(project.icAllocated) || 0), 0);
  const productionAllocatedIC = Number.isFinite(Number(factory.productionAllocatedIC))
    ? Number(factory.productionAllocatedIC)
    : Math.max(0, allocatedIC - constructionAllocatedIC);
  const spareIC = Number.isFinite(Number(factory.spareIC))
    ? Number(factory.spareIC)
    : Math.max(0, capacityIC - allocatedIC);

  // Existing sites for the expand/retool picker. The projection's tokens are
  // already scoped to the focused polity; `owner` keeps the filter defensive.
  const tokens = useMemo(
    () => (Array.isArray(focusedRow?.tokens)
      ? focusedRow.tokens
      : (Array.isArray(modern?.tokens) ? modern.tokens : [])),
    [focusedRow, modern],
  );
  const ownerPolity = focusedRow?.polity || country;
  // Sites already being changed: an existing expand/retool project targets a
  // token (`targetTokenId`/`tokenId`) and a queued expansion/retool order
  // names `tokenId`; both are skipped so a duplicate target cannot be queued.
  const targetedTokenIds = useMemo(() => {
    const set = new Set();
    for (const project of constructions) {
      const id = projectKindOf(project) === "build" ? "" : String(project.targetTokenId || project.tokenId || "").trim();
      if (id) set.add(id);
    }
    for (const order of rawPendingOrders) {
      if (order?.type === "orderExpansion" || order?.type === "orderRetool" || order?.type === "orderDemolition") {
        const id = String(order.tokenId || "").trim();
        if (id) set.add(id);
      }
    }
    return set;
  }, [constructions, rawPendingOrders]);
  const eligibleSites = useMemo(
    () => eligibleExpansionSites({ tokens, buildable, owner: ownerPolity, targetedTokenIds }),
    [tokens, buildable, ownerPolity, targetedTokenIds],
  );
  const siteChangeReason = useMemo(
    () => siteChangeUnavailableReason({ tokens, buildable, owner: ownerPolity, targetedTokenIds }),
    [tokens, buildable, ownerPolity, targetedTokenIds],
  );
  const occupiedSites = useMemo(
    () => occupiedOwnedSites({ tokens, owner: ownerPolity }),
    [tokens, ownerPolity],
  );

  const view = !worldReady
    ? "loading"
    : !installed
      ? (projection.error ? "error" : "none")
      : projection.mode === "narrative"
        ? "off"
        : buildable.length === 0
          ? "nobuild"
          : "construction";

  const unitLabel = projection.unit?.label || projection.unit?.symbol || "";
  const rowBottlenecks = Array.isArray(focusedRow?.bottlenecks) ? focusedRow.bottlenecks : [];
  const projectIds = new Set(constructions.map((project) => project.id));
  const rejectedNotices = rowBottlenecks.filter((entry) => entry.code === "command_rejected");
  const unassignedShortages = rowBottlenecks.filter((entry) => entry.code === "construction_shortage" && !(entry.construction && projectIds.has(entry.construction)));
  const notices = [...rejectedNotices, ...unassignedShortages];
  const poolNotes = rowBottlenecks.filter((entry) => (entry.code === "factory_capacity" || entry.code === "payroll_shortage") && !entry.construction);

  // Region picker: the player's own land from the catalog, else a region-id box.
  const regionOptions = useMemo(
    () => buildRegionOptions({ catalog: regionCatalog, ownership: world?.regionOwnershipOverrides ?? {}, player: country }),
    [regionCatalog, world?.regionOwnershipOverrides, country],
  );
  // Coastal regions owned by the player, for coastal-only site types (the
  // offshore oil rig). The plain region-id fallback stays available when the
  // catalog cannot say which regions are coastal.
  const coastalRegionOptions = useMemo(
    () => buildRegionOptions({ catalog: regionCatalog, ownership: world?.regionOwnershipOverrides ?? {}, player: country, coastalOnly: true }),
    [regionCatalog, world?.regionOwnershipOverrides, country],
  );
  const regionNames = useMemo(() => {
    const map = {};
    for (const row of regionCatalog) {
      const id = String(row?.id ?? "").trim();
      if (id) map[id] = String(row?.name ?? "").trim() || id;
    }
    return map;
  }, [regionCatalog]);
  const usesRegionSelect = regionStatus === "ready" && regionOptions.length > 0;
  const regionNameOf = useCallback((regionId) => regionNames[String(regionId ?? "").trim()] || String(regionId ?? "").trim(), [regionNames]);

  // Searchable, region-grouped existing-site picker. The selected site is one
  // of the visible rows: a search that hides it moves the selection to the
  // first match, and a search with no matches selects nothing (submit off)
  // until it is cleared.
  const visibleSites = useMemo(
    () => filterSitePickerSites(eligibleSites, changeSiteSearch, regionNames),
    [eligibleSites, changeSiteSearch, regionNames],
  );
  const siteGroups = useMemo(
    () => groupSitesByRegion(visibleSites, regionNames),
    [visibleSites, regionNames],
  );
  const siteSearchEmpty = eligibleSites.length > 0 && visibleSites.length === 0;

  const typeLabels = useMemo(() => Object.fromEntries(buildable.map((type) => [type.id, type.label])), [buildable]);
  const projectNames = useMemo(() => Object.fromEntries(constructions.map((project) => [project.id, project.label || project.tokenTypeLabel || project.id])), [constructions]);
  const tokenNames = useMemo(
    () => Object.fromEntries(tokens.filter((token) => token && token.id).map((token) => [token.id, token.label || token.typeLabel || token.id])),
    [tokens],
  );
  const orderContext = useMemo(() => ({ regionNames, typeLabels, projectNames, tokenNames }), [regionNames, typeLabels, projectNames, tokenNames]);

  // The Start form's live figures.
  const selectedType = buildable.find((type) => type.id === siteType) || buildable[0] || null;
  const selectedTypeCoastalOnly = selectedType?.coastalOnly === true;
  const buildRegionChoices = selectedTypeCoastalOnly && usesRegionSelect ? coastalRegionOptions : regionOptions;
  const regionValue = usesRegionSelect
    ? (buildRegionChoices.some((option) => option.id === regionDraft) ? regionDraft : (buildRegionChoices[0]?.id || ""))
    : regionDraft;
  const regionCoast = regionCoastalStatus({ catalog: regionCatalog, regionId: regionValue });
  const coastalBlocked = selectedTypeCoastalOnly && (usesRegionSelect
    ? buildRegionChoices.length === 0
    : regionCoast === "inland");
  const efficiencyStart = Number(modernRates.efficiencyStart) || 0;
  const efficiencyGainPerTick = Number(modernRates.efficiencyGainPerTick) || 0;
  const workDaysPerTick = Number(modernRates.workDaysPerTick) || 30;
  const workersPerIC = Number(modernRates.workersPerIC) || 0;
  const defaultIc = spareIC > 0 ? spareIC : 1;
  const icText = icDraft === "" && !icTouchedRef.current ? formatConstructionNumber(defaultIc) : icDraft;
  const parsed = parseConstructionForm({
    siteType: selectedType?.id || "",
    capacity: capacityDraft,
    region: regionValue,
    ic: icText,
  });
  const capacityValue = parsed.values.capacity;
  const validCapacity = capacityValue !== null && capacityValue >= 0.1;
  const requestedIC = parsed.values.ic;
  const cost = constructionCost(selectedType, validCapacity ? capacityValue : 0);
  const effectiveIC = effectiveConstructionIC({ requestedIC: requestedIC ?? 0, existingAllocatedIC: allocatedIC, capacityIC });
  const overSpare = requestedIC !== null && requestedIC > spareIC + 1e-9;
  const eta = selectedType && validCapacity && requestedIC !== null
    ? estimateConstructionTicks({
      remainingICDays: cost.targetICDays,
      icPerDay: effectiveIC,
      efficiency: efficiencyStart,
      efficiencyGainPerTick,
      workDaysPerTick,
    })
    : null;
  const estimatedWorkers = effectiveIC * workersPerIC;
  const submitDisabled = busy || !worldReady || !country || !selectedType || !parsed.ok || !modern || coastalBlocked;

  // The Expand/Retool form's live figures. The selected site defaults to the
  // first eligible one; retooling hides itself (falls back to Expand) when the
  // site's current type is the only buildable type.
  const changeSite = visibleSites.find((site) => site.id === changeSiteId) || visibleSites[0] || null;
  const retoolTypes = retoolTypeOptions(changeSite, buildable);
  const changeActionValue = changeAction === "demolish"
    ? "demolish"
    : changeAction === "retool" && retoolTypes.length > 0
      ? "retool"
      : "expand";
  const changeIsDemolish = changeActionValue === "demolish";
  const changeIsRetool = changeActionValue === "retool";
  const changeType = changeIsRetool
    ? (retoolTypes.find((type) => type.id === changeTypeDraft) || retoolTypes[0] || null)
    : null;
  const changeRecipe = changeIsDemolish
    ? null
    : changeIsRetool
      ? changeType
      : (changeSite ? (buildable.find((type) => type.id === changeSite.typeId) || null) : null);
  // Retooling to a coastal-only type needs the site's own region to be coastal
  // according to the catalog; an unknown region lets the engine decide.
  const changeTypeCoastalOnly = changeIsRetool && changeType?.coastalOnly === true;
  const changeRegionCoast = changeTypeCoastalOnly
    ? regionCoastalStatus({ catalog: regionCatalog, regionId: changeSite?.region || "" })
    : "missing";
  const changeCoastalBlocked = changeTypeCoastalOnly && changeRegionCoast === "inland";
  const changeCapacityDefault = changeIsRetool ? (changeSite ? changeSite.capacity : 0) : 1;
  const changeCapacityText = changeCapacityDraft === "" ? formatConstructionNumber(changeCapacityDefault) : changeCapacityDraft;
  const changeIcText = changeIcDraft === "" && !changeIcTouchedRef.current ? formatConstructionNumber(defaultIc) : changeIcDraft;
  const changeParsed = parseSiteChangeForm({
    action: changeActionValue,
    siteId: changeSite?.id || "",
    capacity: changeCapacityText,
    ic: changeIcText,
    tokenType: changeType?.id || "",
    label: changeLabelDraft,
    site: changeSite,
  });
  const changeCapacityValue = changeParsed.values.capacity;
  const changeValidCapacity = changeCapacityValue !== null && changeCapacityValue >= 0.1;
  const changeRequestedIC = changeParsed.values.ic;
  const changeEstimate = !changeIsDemolish && changeSite && changeRecipe && changeValidCapacity
    ? estimateSiteChange({
      action: changeActionValue,
      recipe: changeRecipe,
      capacity: changeCapacityValue,
      requestedIC: changeRequestedIC,
      existingAllocatedIC: allocatedIC,
      capacityIC,
      efficiency: clampRatio(efficiencyStart),
      efficiencyGainPerTick,
      workDaysPerTick,
    })
    : null;
  const changeCost = changeEstimate?.cost ?? { capacity: 0, targetICDays: 0, materials: [], reserve: null, reservePerCapacity: null };
  const changeEffectiveIC = changeEstimate?.effectiveIC ?? 0;
  const changeEta = changeEstimate?.eta ?? null;
  const changeOverSpare = changeRequestedIC !== null && changeRequestedIC > spareIC + 1e-9;
  const changeEstimatedWorkers = changeEffectiveIC * workersPerIC;
  const changeOwnerRule = changeIsRetool ? ownerRuleForRetool(changeRecipe) : ownerRuleForExpansion();
  const changeControlsDisabled = busy || eligibleSites.length === 0;
  const changeSubmitDisabled = busy || !worldReady || !country || !modern || !changeSite || !changeParsed.ok || changeCoastalBlocked;
  const changeSubmitLabel = changeIsDemolish ? "Queue demolition" : changeIsRetool ? "Queue retool" : "Queue expansion";
  const siteChangeEmptyText = siteChangeReason === "no-sites"
    ? "You do not own any sites yet. Start a new site below."
    : siteChangeReason === "no-buildable-sites"
      ? "None of your existing sites is a buildable site type, so none can be expanded, retooled or demolished."
      : siteChangeReason === "sites-occupied"
        ? "Every site you own that could be worked is under enemy occupation. It cannot be worked until it is liberated."
        : siteChangeReason === "sites-busy"
          ? "Every site you can work on already has a change or demolition queued."
          : "";

  // Apply a map card's request once per nonce: a site with its action and a
  // clean change form, or a region for a new project. The request can arrive
  // while the drawer is mounting for the first time and the world is still
  // loading, so the state is set at once and the scroll waits for the view.
  useEffect(() => {
    if (!open || !request || !Number.isFinite(Number(request.nonce)) || !request.nonce) return;
    const nonce = Number(request.nonce);
    if (appliedRequestRef.current === nonce) return;
    appliedRequestRef.current = nonce;
    const siteId = String(request.siteId || "").trim();
    const regionId = String(request.regionId || "").trim();
    if (siteId) {
      pendingScrollRef.current = "change";
      setChangeSiteSearch("");
      setChangeSiteId(siteId);
      setChangeAction(request.action === "retool" || request.action === "demolish" ? request.action : "expand");
      setChangeCapacityDraft("");
      setChangeTypeDraft("");
      setChangeLabelDraft("");
      setChangeIcDraft("");
      changeIcTouchedRef.current = false;
    } else if (regionId) {
      pendingScrollRef.current = "start";
      setRegionDraft(regionId);
    }
  }, [open, request]);

  // Scroll the requested section into view once it is rendered (the drawer's
  // body is the scroll container). Cleared after one scroll so later state
  // changes do not jump the panel around.
  useEffect(() => {
    if (!open || view !== "construction" || !pendingScrollRef.current) return;
    const target = pendingScrollRef.current === "start" ? startSectionRef.current : changeSectionRef.current;
    pendingScrollRef.current = "";
    if (target && typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "start" });
  }, [open, view, request, regionValue, eligibleSites.length]);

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
      (currentWorld) => preparePendingOrderWrite(currentWorld, order, { startDate: gameDate }),
      { tone: "ok", text: "Order queued. It takes effect on the next tick.", detail },
      CONSTRUCTION_MESSAGES.orderFailed,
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
          : { ok: false, error: CONSTRUCTION_MESSAGES.withdrawFailed };
      },
      { tone: "ok", text: "Order withdrawn. It will not be applied on the next tick.", detail: "" },
      CONSTRUCTION_MESSAGES.withdrawFailed,
    );
  }, [runWrite]);

  // Keep the selected site one of the visible rows: a search that hides the
  // current selection moves it to the first match (resetting the per-site
  // drafts just as picking another site does), so clearing the search does not
  // jump back to a site the player had already filtered away from.
  const handleSiteSearchChange = (value) => {
    setChangeSiteSearch(value);
    const nextVisible = filterSitePickerSites(eligibleSites, value, regionNames);
    if (nextVisible.some((site) => site.id === changeSiteId)) return;
    setChangeSiteId(nextVisible[0]?.id || "");
    setChangeCapacityDraft("");
    setChangeTypeDraft("");
    setChangeLabelDraft("");
  };

  const handleSubmit = async (event) => {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    if (busy || !country || !selectedType || !parsed.ok || !worldReady || !modern) return;
    const order = buildConstructionOrder({
      polity: country,
      siteType: selectedType.id,
      region: parsed.values.region,
      capacity: parsed.values.capacity,
      ic: parsed.values.ic,
      label: labelDraft,
    });
    const detail = describePendingOrder(order, orderContext);
    const ok = await appendOrder(order, detail);
    if (ok) {
      setLabelDraft("");
      setCapacityDraft("1");
    }
  };

  const handleSiteChangeSubmit = async (event) => {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    if (busy || !country || !changeSite || !changeParsed.ok || !worldReady || !modern) return;
    if (changeCoastalBlocked) return;
    const order = changeIsDemolish
      ? buildDemolitionOrder({
        polity: country,
        tokenId: changeSite.id,
      })
      : changeIsRetool
        ? buildRetoolOrder({
          polity: country,
          tokenId: changeSite.id,
          tokenType: changeParsed.values.tokenType,
          capacity: changeParsed.values.capacity,
          ic: changeParsed.values.ic,
          label: changeParsed.values.label,
        })
        : buildExpansionOrder({
          polity: country,
          tokenId: changeSite.id,
          capacity: changeParsed.values.capacity,
          ic: changeParsed.values.ic,
        });
    const detail = describePendingOrder(order, orderContext);
    const ok = await appendOrder(order, detail);
    if (ok) {
      // Keep the site, action and IC/day; reset capacity/label/type to their
      // defaults for the next order.
      setChangeCapacityDraft("");
      setChangeTypeDraft("");
      setChangeLabelDraft("");
      // A queued demolition leaves the picker, so the selection falls to the
      // next site. Return to the safe default action and a clear search so a
      // second click cannot demolish that next site by accident.
      if (changeIsDemolish) {
        setChangeAction("expand");
        setChangeSiteSearch("");
      }
    }
  };

  const draftTextFor = (project) => {
    const current = Number(project.icAllocated) || 0;
    const entry = drafts[project.id];
    if (entry && entry.base === current) return entry.text;
    return formatConstructionNumber(current);
  };
  const setDraftText = (project, text) => {
    const current = Number(project.icAllocated) || 0;
    setDrafts((previous) => ({ ...previous, [project.id]: { text, base: current } }));
  };

  const queueAllocation = async (project, ic) => {
    const order = buildAllocationOrder({ polity: country, id: project.id, ic });
    const detail = describePendingOrder(order, orderContext);
    const ok = await appendOrder(order, detail);
    if (!ok) return;
    const current = Number(project.icAllocated) || 0;
    if (ic > 0) {
      setRemembered((previous) => ({ ...previous, [project.id]: ic }));
    } else if (current > 0) {
      setRemembered((previous) => ({ ...previous, [project.id]: current }));
    }
    setDrafts((previous) => ({ ...previous, [project.id]: { text: formatConstructionNumber(ic), base: current } }));
    setConfirmingId("");
  };

  const handleUpdate = async (project) => {
    const value = finiteNumber(draftTextFor(project));
    if (value === null || value < 0) return;
    await queueAllocation(project, value);
  };
  const handlePause = async (project) => {
    await queueAllocation(project, 0);
  };
  const handleResume = async (project) => {
    const restored = Number(remembered[project.id]) > 0 ? Number(remembered[project.id]) : 1;
    await queueAllocation(project, restored);
  };
  const handleCancel = async (project) => {
    const order = buildCancelOrder({ polity: country, id: project.id });
    const detail = describePendingOrder(order, orderContext);
    const ok = await appendOrder(order, detail);
    if (ok) setConfirmingId("");
  };

  return (
    <div
      className="oh-construction-drawer"
      data-oh-construction=""
      data-construction-view={view}
      style={{
        // Pinned to the top and bottom as the Ledger and Advisor drawers are: a
        // phone's address bar never takes the header or the ✕ away.
        position: "fixed",
        top: 0,
        bottom: 0,
        right: 0,
        transform: open ? "translateX(0)" : "translateX(100%)",
        ...(isMobile
          ? { left: 0, paddingTop: SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingLeft: SAFE_LEFT, paddingRight: SAFE_RIGHT, boxSizing: "border-box" }
          : { width: `calc(${width || CONSTRUCTION_PANEL_WIDTH} + ${SAFE_RIGHT})`, paddingTop: SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingRight: SAFE_RIGHT, boxSizing: "border-box", borderLeft: "1px solid var(--oh-grey-border, rgba(255,255,255,0.1))" }),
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
          <span aria-hidden="true" style={{ color: "var(--oh-ui-accent, #8ecbe8)", display: "inline-flex", alignItems: "center", flex: "0 0 auto" }}><ConstructionMark /></span>
          <span style={{ color: "var(--oh-grey-text, #e7e7ea)", fontSize: ".86rem", fontWeight: 850, letterSpacing: ".02em" }}>Construction</span>
          <div style={{ flex: 1 }} />
          <button
            type="button"
            className="oh-tap"
            onClick={onClose}
            title="Close construction"
            aria-label="Close construction"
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
            <Pill tone={showConstruction ? (projection.advisory ? "warn" : "info") : "neutral"}>
              {showConstruction ? <span data-no-translate>{projection.modeLabel}</span> : "Ledger off"}
            </Pill>
          )}
          {showConstruction && projection.advisory && <Pill tone="warn">Advisory only</Pill>}
          {showConstruction && projection.pending && !projection.error && <Pill tone="neutral">Not yet run</Pill>}
        </div>
        {installed && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: ".1rem .7rem", fontSize: ".62rem", lineHeight: 1.45, color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>
            {country && <span>Country <strong data-no-translate style={inlineValueStyle}>{country}</strong></span>}
            {unitLabel && <span>Unit <strong data-no-translate style={inlineValueStyle}>{unitLabel}</strong></span>}
            {showConstruction && <span>Ticks <strong data-no-translate style={inlineValueStyle}>{num(projection.ticks)}</strong></span>}
            {showConstruction && (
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
            <div style={{ fontSize: ".82rem", fontWeight: 800 }}>Opening construction</div>
            <p style={{ margin: ".3rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>Reading this game&apos;s economy from the game state.</p>
          </div>
        )}

        {view === "none" && (
          <div style={{ ...cardStyle, padding: "1rem .9rem" }} data-construction-empty="none">
            <div style={{ fontSize: ".82rem", fontWeight: 800 }}>This scenario does not define a buildable economy</div>
            <p style={{ margin: ".3rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>The scenario this game was started from does not define an economy, so there is nothing to build here.</p>
          </div>
        )}

        {view === "error" && (
          <div role="alert" style={{ ...cardStyle, padding: "1rem .9rem", borderColor: "rgba(239,68,68,.28)" }} data-construction-empty="error">
            <div style={{ fontSize: ".82rem", fontWeight: 800 }}>The construction ledger could not be read</div>
            <p style={{ margin: ".3rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>The economy definition in this game is not valid, so the engine cannot keep its books.</p>
            <div data-no-translate style={{ marginTop: ".5rem", fontSize: ".64rem", lineHeight: 1.45, color: "#fca5a5", background: "rgba(239,68,68,.08)", border: "1px solid rgba(239,68,68,.2)", borderRadius: "8px", padding: ".42rem .52rem", overflowWrap: "anywhere" }}>{projection.error}</div>
          </div>
        )}

        {view === "off" && (
          <div style={{ ...cardStyle, padding: "1rem .9rem" }} data-construction-empty="off">
            <div style={{ fontSize: ".82rem", fontWeight: 800 }}>The economy ledger is off</div>
            <p style={{ margin: ".3rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>The Economy ledger feature is off for this game, so construction is not running; the story and the AI describe its economy instead.</p>
            <p style={{ margin: ".34rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>When it is on, this panel orders sites, sets each project&apos;s IC/day and follows its progress.</p>
          </div>
        )}

        {view === "nobuild" && (
          <div style={{ ...cardStyle, padding: "1rem .9rem" }} data-construction-empty="nobuild">
            <div style={{ fontSize: ".82rem", fontWeight: 800 }}>No site types can be constructed in this scenario</div>
            <p style={{ margin: ".3rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>This economy&apos;s site types have no construction recipe, so construction orders cannot be placed here.</p>
          </div>
        )}

        {view === "construction" && !focusedRow && (
          <div style={{ ...cardStyle, padding: "1rem .9rem", fontSize: ".7rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>This ledger has no polities to show.</div>
        )}

        {view === "construction" && focusedRow && (
          <>
            {projection.error && (
              <div role="alert" style={{ ...cardStyle, padding: ".7rem .75rem", borderColor: "rgba(239,68,68,.28)" }}>
                <div style={{ fontSize: ".78rem", fontWeight: 800 }}>The ledger state could not be read</div>
                <p style={{ margin: ".26rem 0 0", fontSize: ".68rem", lineHeight: 1.5, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>The engine reported a problem with this game&apos;s saved ledger state, so the rows below show the scenario&apos;s starting values instead.</p>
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
                data-construction-feedback={feedback.tone}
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

            {notices.length > 0 && (
              <Section title="Order notices" meta={<span style={sectionMetaStyle}>{num(notices.length)}</span>}>
                <div style={cardStyle} data-construction-notices="">
                  {notices.map((entry, index) => (
                    <div key={`${entry.code}:${entry.construction || ""}:${index}`} data-construction-notice={entry.code} style={{ display: "flex", alignItems: "center", gap: ".3rem", flexWrap: "wrap", marginTop: index === 0 ? 0 : ".3rem" }}>
                      <Pill tone={entry.advisory ? "warn" : "bad"}>{bottleneckLabel(entry.code)}</Pill>
                      <span data-no-translate style={{ fontSize: ".64rem", lineHeight: 1.45, color: "var(--oh-grey-muted, rgba(231,231,234,.6))", overflowWrap: "anywhere" }}>{entry.message}</span>
                    </div>
                  ))}
                </div>
              </Section>
            )}

            <Section title="Factory pool" meta={<span style={sectionMetaStyle}>Shared with production lines</span>}>
              <div style={cardStyle} data-construction-pool="">
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(7rem, 1fr))", gap: ".4rem" }}>
                  <PoolStat label="Total IC/day" value={`${num(capacityIC)} IC/day`} metric="capacity" />
                  <PoolStat label="Production lines" value={`${num(productionAllocatedIC)} IC/day`} metric="production" />
                  <PoolStat label="Construction" value={`${num(constructionAllocatedIC)} IC/day`} metric="construction" />
                  <PoolStat label="Spare IC/day" value={`${num(spareIC)} IC/day`} metric="spare" tone={spareIC <= 0 && allocatedIC > 0 ? "warn" : undefined} />
                  <PoolStat label="Factory workers" value={num(factory.workers)} metric="workers" />
                  <PoolStat label="Used last tick" value={`${num(factory.usedIC)} IC/day`} metric="used" />
                </div>
                <p style={{ margin: ".4rem 0 0", fontSize: ".64rem", lineHeight: 1.5, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>Construction projects and production lines draw from the same factory pool. When together they ask for more than it can give, everything is scaled proportionally.</p>
                {poolNotes.map((entry, index) => (
                  <div key={`${entry.code}:${index}`} data-construction-pool-note={entry.code} style={{ display: "flex", alignItems: "center", gap: ".3rem", flexWrap: "wrap", marginTop: ".3rem" }}>
                    <Pill tone={entry.advisory ? "warn" : "bad"}>{bottleneckLabel(entry.code)}</Pill>
                    <span data-no-translate style={{ fontSize: ".64rem", lineHeight: 1.45, color: "var(--oh-grey-muted, rgba(231,231,234,.6))", overflowWrap: "anywhere" }}>{entry.message}</span>
                  </div>
                ))}
              </div>
            </Section>

            <Section title="Active construction projects" meta={<span style={sectionMetaStyle}>{num(constructions.length)}</span>}>
              {constructions.length === 0 ? (
                <div style={{ ...cardStyle, fontSize: ".68rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }} data-construction-projects-empty="">No construction projects are under way. Start one below.</div>
              ) : constructions.map((project) => {
                const queuedOrders = pendingOrders.filter((order) => (order.type === "setConstructionAllocation" || order.type === "cancelConstruction") && String(order.id) === String(project.id));
                const notes = rowBottlenecks.filter((entry) => entry.construction === project.id);
                const projectTargetDays = projectTargetICDays(project, buildable);
                const remaining = Math.max(0, projectTargetDays - (Number(project.progressICDays) || 0));
                const projectIC = Number(project.icAllocated) || 0;
                const projectEffectiveIC = effectiveConstructionIC({
                  requestedIC: projectIC,
                  existingAllocatedIC: Math.max(0, allocatedIC - projectIC),
                  capacityIC,
                });
                const projectEta = remaining > 0 && projectEffectiveIC > 0
                  ? estimateConstructionTicks({
                    remainingICDays: remaining,
                    icPerDay: projectEffectiveIC,
                    efficiency: clampRatio(project.efficiency),
                    efficiencyGainPerTick,
                    workDaysPerTick,
                  })
                  : null;
                return (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    projectedTargetICDays={projectTargetDays}
                    unitLabel={unitLabel}
                    regionName={regionNameOf(project.region)}
                    roleText={roleLabel(project.role)}
                    eta={projectEta}
                    draftText={draftTextFor(project)}
                    onDraftChange={(text) => setDraftText(project, text)}
                    onUpdate={() => handleUpdate(project)}
                    onPause={() => handlePause(project)}
                    onResume={() => handleResume(project)}
                    onAskCancel={() => setConfirmingId(project.id)}
                    onKeep={() => setConfirmingId("")}
                    onConfirmCancel={() => handleCancel(project)}
                    confirming={confirmingId === project.id}
                    queuedOrders={queuedOrders}
                    notes={notes}
                    orderContext={orderContext}
                    onWithdraw={withdrawOrder}
                    disabled={busy}
                    occupied={isOccupiedProject(project, tokens)}
                  />
                );
              })}
            </Section>

            <Section title="Manage an existing site" meta={<span style={sectionMetaStyle}>For sites you already own</span>} sectionRef={changeSectionRef}>
              <form onSubmit={handleSiteChangeSubmit} style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".52rem" }} data-construction-change-form="" noValidate>
                {eligibleSites.length === 0 && (
                  <div role="status" data-construction-change-empty="" style={{ border: "1px solid var(--oh-grey-border, rgba(255,255,255,.1))", borderRadius: "8px", background: "rgba(255,255,255,.03)", padding: ".52rem .58rem" }}>
                    <div style={{ fontSize: ".74rem", fontWeight: 800, lineHeight: 1.4 }}>No existing site can be worked right now</div>
                    <p style={{ margin: ".24rem 0 0", fontSize: ".68rem", lineHeight: 1.5, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>{siteChangeEmptyText}</p>
                  </div>
                )}
                {occupiedSites.length > 0 && (
                  <div role="status" data-construction-occupied-note="" style={warnNoteStyle}>
                    {occupiedSitesNote(occupiedSites.length)}
                  </div>
                )}

                {eligibleSites.length > 0 && (
                  <div style={fieldStyle}>
                    <label htmlFor="construction-change-site-search" style={fieldLabelStyle}>Search sites</label>
                    <input
                      id="construction-change-site-search"
                      type="search"
                      value={changeSiteSearch}
                      onChange={(event) => handleSiteSearchChange(event.target.value)}
                      disabled={changeControlsDisabled}
                      placeholder="Site, type or region"
                      autoComplete="off"
                      data-construction-change-site-search=""
                      style={inputStyle}
                    />
                    <div data-construction-change-site-count="" aria-live="polite" style={sublineStyle}>
                      {changeSiteSearch.trim()
                        ? `Showing ${num(visibleSites.length)} of ${num(eligibleSites.length)} sites`
                        : `${num(eligibleSites.length)} ${eligibleSites.length === 1 ? "site" : "sites"} grouped by region`}
                    </div>
                  </div>
                )}

                <div style={fieldStyle}>
                  <label htmlFor="construction-change-site" style={fieldLabelStyle}>Existing site</label>
                  <select
                    id="construction-change-site"
                    value={changeSite?.id || ""}
                    onChange={(event) => {
                      setChangeSiteId(event.target.value);
                      setChangeCapacityDraft("");
                      setChangeTypeDraft("");
                      setChangeLabelDraft("");
                    }}
                    disabled={changeControlsDisabled}
                    style={inputStyle}
                    data-construction-change-site=""
                  >
                    {eligibleSites.length === 0 ? (
                      <option value="">No selectable sites</option>
                    ) : siteSearchEmpty ? (
                      <option value="">No sites match your search</option>
                    ) : siteGroups.map((group) => (
                      <optgroup key={group.regionId || group.label} label={group.label} data-no-translate>
                        {group.sites.map((site) => (
                          <option key={site.id} value={site.id} data-no-translate>
                            {`${site.label} — ${site.typeLabel} · capacity ${num(site.capacity)}`}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  {siteSearchEmpty && (
                    <div role="status" data-construction-change-site-empty="" style={sublineStyle}>
                      No sites match your search. Clear it to see every site.
                    </div>
                  )}
                  {eligibleSites.length > 0 && changeParsed.errors.site && (
                    <div role="alert" style={errorNoteStyle}>{changeParsed.errors.site}</div>
                  )}
                </div>

                {changeSite && (
                  <div data-construction-change-site-info="" style={{ ...cardStyle, display: "flex", flexWrap: "wrap", gap: ".15rem .7rem", fontSize: ".64rem", lineHeight: 1.5, color: "var(--oh-grey-muted, rgba(231,231,234,.6))", background: "rgba(255,255,255,.02)" }}>
                    <span>Site <strong data-no-translate style={inlineValueStyle}>{changeSite.label}</strong></span>
                    <span>Site type <strong data-no-translate style={inlineValueStyle}>{changeSite.typeLabel}</strong></span>
                    <span>Capacity <strong data-no-translate style={inlineValueStyle}>{num(changeSite.capacity)}</strong></span>
                    <span>Region <strong data-no-translate style={inlineValueStyle}>{regionNameOf(changeSite.region)}</strong></span>
                    {changeSite.reserve !== null && <span>Reserve <strong data-no-translate style={inlineValueStyle}>{num(changeSite.reserve)}</strong></span>}
                  </div>
                )}

                <div style={fieldStyle}>
                  <label htmlFor="construction-change-action" style={fieldLabelStyle}>What to do</label>
                  <select
                    id="construction-change-action"
                    value={changeActionValue}
                    onChange={(event) => {
                      setChangeAction(event.target.value);
                      setChangeCapacityDraft("");
                      setChangeTypeDraft("");
                      setChangeLabelDraft("");
                    }}
                    disabled={changeControlsDisabled}
                    style={inputStyle}
                    data-construction-change-action=""
                  >
                    <option value="expand">Expand</option>
                    <option value="retool" disabled={retoolTypes.length === 0}>Retool</option>
                    <option value="demolish">Demolish</option>
                  </select>
                  {changeSite && retoolTypes.length === 0 && (
                    <div style={sublineStyle} data-construction-change-retool-unavailable="">No other buildable site type is available for this site.</div>
                  )}
                </div>

                {changeIsDemolish ? (
                  <div data-construction-demolish-warning="" role="note" style={{ ...cardStyle, border: "1px solid rgba(245,158,11,.28)", background: "rgba(245,158,11,.08)", display: "flex", flexDirection: "column", gap: ".18rem" }}>
                    <div style={{ fontSize: ".7rem", fontWeight: 800, lineHeight: 1.45, color: "#fde68a", overflowWrap: "anywhere" }}>{CONSTRUCTION_MESSAGES.demolishWarning}</div>
                    <div style={sublineStyle}>The site leaves your Ledger and the map when the order is applied. Materials, money and capacity already spent are lost.</div>
                  </div>
                ) : changeIsRetool ? (
                  <>
                    <div style={fieldStyle}>
                      <label htmlFor="construction-change-type" style={fieldLabelStyle}>New site type</label>
                      <select
                        id="construction-change-type"
                        value={changeType?.id || ""}
                        onChange={(event) => setChangeTypeDraft(event.target.value)}
                        disabled={changeControlsDisabled}
                        style={inputStyle}
                        data-construction-change-type=""
                      >
                        {retoolTypes.map((type) => (
                          <option key={type.id} value={type.id} data-no-translate>
                            {roleLabel(type.role) ? `${type.label} — ${roleLabel(type.role)}` : type.label}
                          </option>
                        ))}
                      </select>
                      <div style={sublineStyle}>Retooling resets the site&apos;s stock and flows when the work completes.</div>
                      {changeTypeCoastalOnly && (
                        <div data-construction-change-coastal-hint="" style={sublineStyle}>{CONSTRUCTION_MESSAGES.coastalRequired}</div>
                      )}
                      {changeCoastalBlocked && (
                        <div role="alert" data-construction-change-coastal-blocked="" style={errorNoteStyle}>{CONSTRUCTION_MESSAGES.retoolCoastalRequired}</div>
                      )}
                      {changeParsed.errors.tokenType && (
                        <div role="alert" style={errorNoteStyle}>{changeParsed.errors.tokenType}</div>
                      )}
                    </div>
                    <div style={fieldStyle}>
                      <label htmlFor="construction-change-target-capacity" style={fieldLabelStyle}>Target capacity</label>
                      <input
                        id="construction-change-target-capacity"
                        type="number"
                        min="0.1"
                        step="1"
                        inputMode="decimal"
                        value={changeCapacityText}
                        onChange={(event) => setChangeCapacityDraft(event.target.value)}
                        disabled={changeControlsDisabled}
                        data-construction-change-target-capacity=""
                        style={inputStyle}
                      />
                      {changeCapacityValue === null || changeCapacityValue < 0.1 ? (
                        <div role="alert" style={errorNoteStyle}>{CONSTRUCTION_MESSAGES.badCapacity}</div>
                      ) : (
                        <div style={sublineStyle}>
                          {changeSite
                            ? `The site will have ${num(changeCapacityValue)} capacity after retooling; it has ${num(changeSite.capacity)} now.`
                            : "Capacity of the site after retooling."}
                        </div>
                      )}
                    </div>
                    <div style={fieldStyle}>
                      <label htmlFor="construction-change-label" style={fieldLabelStyle}>Label (optional)</label>
                      <input
                        id="construction-change-label"
                        type="text"
                        value={changeLabelDraft}
                        onChange={(event) => setChangeLabelDraft(event.target.value)}
                        disabled={changeControlsDisabled}
                        placeholder={changeSite ? changeSite.label : "Defaults to the site's current name"}
                        autoComplete="off"
                        data-construction-change-label=""
                        style={inputStyle}
                      />
                      <div style={sublineStyle}>Leave blank to keep the site&apos;s current name.</div>
                    </div>
                  </>
                ) : (
                  <div style={fieldStyle}>
                    <label htmlFor="construction-change-capacity" style={fieldLabelStyle}>Capacity to add</label>
                    <input
                      id="construction-change-capacity"
                      type="number"
                      min="0.1"
                      step="1"
                      inputMode="decimal"
                      value={changeCapacityText}
                      onChange={(event) => setChangeCapacityDraft(event.target.value)}
                      disabled={changeControlsDisabled}
                      data-construction-change-capacity=""
                      style={inputStyle}
                    />
                    {changeCapacityValue === null || changeCapacityValue < 0.1 ? (
                      <div role="alert" style={errorNoteStyle}>{CONSTRUCTION_MESSAGES.badCapacity}</div>
                    ) : (
                      <div style={sublineStyle}>{`Each unit of added capacity costs ${num(changeRecipe?.icDaysPerCapacity)} IC-days.`}</div>
                    )}
                  </div>
                )}

                {!changeIsDemolish && (
                  <>
                <div style={fieldStyle}>
                  <label htmlFor="construction-change-ic" style={fieldLabelStyle}>IC/day to allocate</label>
                  <input
                    id="construction-change-ic"
                    type="number"
                    min="0"
                    step="0.5"
                    inputMode="decimal"
                    value={changeIcText}
                    onChange={(event) => {
                      changeIcTouchedRef.current = true;
                      setChangeIcDraft(event.target.value);
                    }}
                    disabled={changeControlsDisabled}
                    data-construction-change-ic=""
                    style={inputStyle}
                  />
                  {changeRequestedIC === null || changeRequestedIC < 0
                    ? <div role="alert" style={errorNoteStyle}>{CONSTRUCTION_MESSAGES.badIc}</div>
                    : changeOverSpare
                      ? <div style={warnNoteStyle}>This is more than the spare factory IC/day. Production lines and other projects share the pool, so everything will be scaled proportionally until capacity is freed or more factories are built.</div>
                      : <div style={sublineStyle}>Fits within the spare factory IC/day.</div>}
                </div>

                <div style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".08rem", background: "rgba(255,255,255,.02)" }} data-construction-change-costs="">
                  <div style={cardLabelStyle}>What this work costs</div>
                  {!changeSite ? (
                    <div style={sublineStyle}>Choose an existing site to see the work&apos;s cost.</div>
                  ) : !changeValidCapacity ? (
                    <div style={sublineStyle}>Enter a capacity of at least 0.1 to see its cost.</div>
                  ) : (
                    <>
                      <MetricLine label="IC-days to spend" value={`${num(changeCost.targetICDays)} IC-days`} metric="change-target-ic-days" />
                      {changeCost.materials.length === 0 ? (
                        <div style={sublineStyle}>No materials are needed for this work.</div>
                      ) : (
                        <div data-construction-change-materials="" style={sublineStyle}>
                          Materials needed:{" "}
                          <span data-no-translate style={inlineValueStyle}>{changeCost.materials.map((material) => `${num(material.amount)}${material.unit ? ` ${material.unit}` : ""} ${material.label}`).join(", ")}</span>
                        </div>
                      )}
                      {changeIsRetool && changeCost.reserve !== null && (
                        <div style={sublineStyle} data-construction-change-reserve="">
                          {`Reserve after retooling: ${num(changeCost.reserve)} (${num(changeCost.reservePerCapacity)} per unit of capacity).`}
                        </div>
                      )}
                      {!changeIsRetool && changeSite.reserve !== null && (
                        <div style={sublineStyle} data-construction-change-reserve="">
                          {`Reserve stays at ${num(changeSite.reserve)}: expansion adds capacity without changing the site's reserve.`}
                        </div>
                      )}
                      <div style={sublineStyle} data-construction-change-owner-rule={changeOwnerRule}>
                        {changeIsRetool
                          ? (changeOwnerRule === "land"
                            ? <>A resource site follows the land it sits on; buildings stay with the country that owns them.</>
                            : <>This building stays with the country that owns it even if the land changes hands.</>)
                          : <>Expanding keeps this site&apos;s existing ownership: a resource site follows the land, a building stays with its owner.</>}
                      </div>
                    </>
                  )}
                </div>

                <div data-construction-change-eta="" style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".08rem", background: "rgba(255,255,255,.02)" }}>
                  <div style={cardLabelStyle}>Estimated time</div>
                  {!changeSite ? (
                    <div style={sublineStyle}>Choose an existing site to see how long the work may take.</div>
                  ) : changeRequestedIC === null || changeRequestedIC < 0 ? (
                    <div style={sublineStyle}>Enter an IC/day amount to see how long the work may take.</div>
                  ) : changeRequestedIC === 0 ? (
                    <div style={sublineStyle}>No work happens while IC/day is 0. Raise it before or after ordering to begin.</div>
                  ) : changeEffectiveIC <= 0 ? (
                    <div style={warnNoteStyle}>There is no factory capacity to build with yet. Build a factory or free some IC/day first.</div>
                  ) : changeEta ? (
                    <div style={{ fontSize: ".68rem", lineHeight: 1.5, color: "var(--oh-grey-text, #e7e7ea)" }}>
                      {changeEstimatedWorkers > 0
                        ? `About ${amountTicksMonths(changeEta.ticks, changeEta.months)} at ${num(changeEffectiveIC)} effective IC/day and about ${num(changeEstimatedWorkers)} workers.`
                        : `About ${amountTicksMonths(changeEta.ticks, changeEta.months)} at ${num(changeEffectiveIC)} effective IC/day.`}
                    </div>
                  ) : (
                    <div style={sublineStyle}>The work would not start at this allocation.</div>
                  )}
                  {changeValidCapacity && changeRequestedIC !== null && changeRequestedIC > 0 && (
                    <div style={sublineStyle}>Materials needed are shown above. A rough estimate only: materials, power or factory capacity can pause or slow the work.</div>
                  )}
                </div>
                  </>
                )}

                {!country && (
                  <div role="alert" style={warnNoteStyle}>{CONSTRUCTION_MESSAGES.playerRequired}</div>
                )}
                <button
                  type="submit"
                  className="oh-tap-row"
                  data-construction-change-submit=""
                  disabled={changeSubmitDisabled}
                  style={{ ...primaryButtonStyle, width: "100%", ...buttonDisabledStyle(changeSubmitDisabled) }}
                >{changeSubmitLabel}</button>
                <div style={sublineStyle}>Nothing is spent, built or removed until the next tick. The order appears under Queued orders right away and can be withdrawn before time advances.</div>
              </form>
            </Section>

            <Section title="Start a construction project" meta={<span style={sectionMetaStyle}>Costs and time shown before you order</span>} sectionRef={startSectionRef}>
              <form onSubmit={handleSubmit} style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".52rem" }} data-construction-form="" noValidate>
                <div style={fieldStyle}>
                  <label htmlFor="construction-site-type" style={fieldLabelStyle}>Site type</label>
                  <select
                    id="construction-site-type"
                    value={selectedType?.id || ""}
                    onChange={(event) => setSiteType(event.target.value)}
                    disabled={busy}
                    style={inputStyle}
                    data-construction-site-type=""
                  >
                    {buildable.map((type) => (
                      <option key={type.id} value={type.id} data-no-translate>
                        {roleLabel(type.role) ? `${type.label} — ${roleLabel(type.role)}` : type.label}
                      </option>
                    ))}
                  </select>
                  {selectedType && (
                    <div style={sublineStyle} data-construction-role-hint={selectedType.role}>
                      {selectedType.role === "office" && (
                        <>{`Office sites house ${num(modernRates.peoplePerOfficeCapacity)} people per unit of capacity and employ office workers.`}</>
                      )}
                      {selectedType.role === "welfare" && (
                        <>{`Welfare sites cover ${num(modernRates.welfareCoveragePerToken)} people per unit of capacity.`}</>
                      )}
                      {selectedType.role === "factory" && (
                        <>Factories add IC/day to the shared factory pool and employ factory workers.</>
                      )}
                      {selectedType.role === "source" && (
                        <>Resource sites produce a resource and follow the land they sit on; the reserve comes with the site.</>
                      )}
                      {selectedType.role === "transform" && (
                        <>Processing sites turn materials into an output.</>
                      )}
                    </div>
                  )}
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: ".42rem" }}>
                  <div style={fieldStyle}>
                    <label htmlFor="construction-capacity" style={fieldLabelStyle}>Capacity</label>
                    <input
                      id="construction-capacity"
                      type="number"
                      min="0.1"
                      step="1"
                      inputMode="decimal"
                      value={capacityDraft}
                      onChange={(event) => setCapacityDraft(event.target.value)}
                      disabled={busy}
                      data-construction-capacity=""
                      style={inputStyle}
                    />
                    {capacityValue === null || capacityValue < 0.1
                      ? <div role="alert" style={errorNoteStyle}>{CONSTRUCTION_MESSAGES.badCapacity}</div>
                      : (
                        <div style={sublineStyle}>{`Units of capacity for this project. Each costs ${num(selectedType?.icDaysPerCapacity)} IC-days to build.`}</div>
                      )}
                  </div>

                  <div style={fieldStyle}>
                    <label htmlFor={usesRegionSelect || regionStatus === "loading" ? "construction-region-select" : "construction-region-text"} style={fieldLabelStyle}>
                      {usesRegionSelect || regionStatus === "loading" ? "Region" : "Region ID"}
                    </label>
                    {regionStatus === "loading" ? (
                      <select id="construction-region-select" disabled style={inputStyle} data-construction-region-loading="">
                        <option>Loading regions…</option>
                      </select>
                    ) : usesRegionSelect ? (
                      <select
                        id="construction-region-select"
                        value={regionValue}
                        onChange={(event) => setRegionDraft(event.target.value)}
                        disabled={busy}
                        style={inputStyle}
                        data-construction-region-select=""
                      >
                        {buildRegionChoices.map((option) => (
                          <option key={option.id} value={option.id} data-no-translate>{`${option.name} (${option.id})`}</option>
                        ))}
                        {buildRegionChoices.length === 0 && (
                          <option value="">No coastal regions owned</option>
                        )}
                      </select>
                    ) : (
                      <>
                        <input
                          id="construction-region-text"
                          type="text"
                          value={regionDraft}
                          onChange={(event) => setRegionDraft(event.target.value)}
                          disabled={busy}
                          placeholder="Region ID"
                          autoComplete="off"
                          data-construction-region-text=""
                          style={inputStyle}
                        />
                        {regionStatus === "failed" && regionCatalog.length === 0 ? (
                          <div style={sublineStyle}>
                            The region list could not be loaded. Enter the region ID the map uses instead.
                            <button
                              type="button"
                              className="oh-tap-row"
                              onClick={() => setRegionAttempt((attempt) => attempt + 1)}
                              style={{ ...quietButtonStyle, marginLeft: ".4rem" }}
                            >Try loading regions again</button>
                          </div>
                        ) : (
                          <div style={sublineStyle}>No regions your country owns were found in the map list. Enter the region ID instead.</div>
                        )}
                      </>
                    )}
                    {selectedTypeCoastalOnly && (
                      <div data-construction-coastal-hint="" style={sublineStyle}>{CONSTRUCTION_MESSAGES.coastalRequired}</div>
                    )}
                    {coastalBlocked && (
                      <div role="alert" data-construction-coastal-blocked="" style={errorNoteStyle}>
                        {usesRegionSelect ? CONSTRUCTION_MESSAGES.noCoastalRegion : CONSTRUCTION_MESSAGES.inlandRegion}
                      </div>
                    )}
                    {parsed.errors.region && regionStatus !== "loading" && !coastalBlocked && (
                      <div role="alert" style={errorNoteStyle}>{parsed.errors.region}</div>
                    )}
                  </div>
                </div>

                <div style={fieldStyle}>
                  <label htmlFor="construction-label" style={fieldLabelStyle}>Label (optional)</label>
                  <input
                    id="construction-label"
                    type="text"
                    value={labelDraft}
                    onChange={(event) => setLabelDraft(event.target.value)}
                    disabled={busy}
                    placeholder="Defaults to the site type's name"
                    autoComplete="off"
                    data-construction-label=""
                    style={inputStyle}
                  />
                </div>

                <div style={fieldStyle}>
                  <label htmlFor="construction-ic" style={fieldLabelStyle}>IC/day to allocate</label>
                  <input
                    id="construction-ic"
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
                    data-construction-ic=""
                    style={inputStyle}
                  />
                  {requestedIC === null || requestedIC < 0
                    ? <div role="alert" style={errorNoteStyle}>{CONSTRUCTION_MESSAGES.badIc}</div>
                    : overSpare
                      ? <div style={warnNoteStyle}>This is more than the spare factory IC/day. Production lines and other projects share the pool, so everything will be scaled proportionally until capacity is freed or more factories are built.</div>
                      : <div style={sublineStyle}>Fits within the spare factory IC/day.</div>}
                </div>

                <div style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".08rem", background: "rgba(255,255,255,.02)" }} data-construction-costs="">
                  <div style={cardLabelStyle}>What this project costs</div>
                  {!validCapacity ? (
                    <div style={sublineStyle}>Enter a capacity of at least 0.1 to see its cost.</div>
                  ) : (
                    <>
                      <MetricLine label="IC-days to build" value={`${num(cost.targetICDays)} IC-days`} metric="target-ic-days" />
                      {cost.materials.length === 0 ? (
                        <div style={sublineStyle}>No materials are needed for this site type.</div>
                      ) : (
                        <div data-construction-materials="" style={sublineStyle}>
                          Materials needed:{" "}
                          <span data-no-translate style={inlineValueStyle}>{cost.materials.map((material) => `${num(material.amount)}${material.unit ? ` ${material.unit}` : ""} ${material.label}`).join(", ")}</span>
                        </div>
                      )}
                      {cost.reserve !== null && (
                        <div style={sublineStyle} data-construction-reserve="">
                          {`Reserve when built: ${num(cost.reserve)} (${num(cost.reservePerCapacity)} per unit of capacity).`}
                        </div>
                      )}
                      <div style={sublineStyle} data-construction-owner-rule={ownerRuleOf(selectedType)}>
                        {selectedType?.role === "source"
                          ? <>Resource sites follow the land they sit on; buildings stay with the country that built them.</>
                          : <>This site stays with the country that built it even if the land changes hands.</>}
                      </div>
                    </>
                  )}
                </div>

                <div data-construction-eta="" style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".08rem", background: "rgba(255,255,255,.02)" }}>
                  <div style={cardLabelStyle}>Estimated time</div>
                  {requestedIC === null || requestedIC < 0 ? (
                    <div style={sublineStyle}>Enter an IC/day amount to see how long the work may take.</div>
                  ) : requestedIC === 0 ? (
                    <div style={sublineStyle}>No work happens while IC/day is 0. Raise it before or after ordering to begin.</div>
                  ) : effectiveIC <= 0 ? (
                    <div style={warnNoteStyle}>There is no factory capacity to build with yet. Build a factory or free some IC/day first.</div>
                  ) : eta ? (
                    <div style={{ fontSize: ".68rem", lineHeight: 1.5, color: "var(--oh-grey-text, #e7e7ea)" }}>
                      {estimatedWorkers > 0
                        ? `About ${amountTicksMonths(eta.ticks, eta.months)} at ${num(effectiveIC)} effective IC/day and about ${num(estimatedWorkers)} workers.`
                        : `About ${amountTicksMonths(eta.ticks, eta.months)} at ${num(effectiveIC)} effective IC/day.`}
                    </div>
                  ) : (
                    <div style={sublineStyle}>The work would not start at this allocation.</div>
                  )}
                  {validCapacity && requestedIC !== null && requestedIC > 0 && (
                    <div style={sublineStyle}>Materials needed are shown above. A rough estimate only: materials, power or factory capacity can pause or slow the work.</div>
                  )}
                </div>

                {!country && (
                  <div role="alert" style={warnNoteStyle}>{CONSTRUCTION_MESSAGES.playerRequired}</div>
                )}
                <button
                  type="submit"
                  className="oh-tap-row"
                  data-construction-submit=""
                  disabled={submitDisabled}
                  style={{ ...primaryButtonStyle, width: "100%", ...buttonDisabledStyle(submitDisabled) }}
                >Start construction</button>
                <div style={sublineStyle}>Nothing is spent or started until the next tick. The order appears under Queued orders right away and can be withdrawn before time advances.</div>
              </form>
            </Section>

            <Section title="Queued orders" meta={<span style={sectionMetaStyle}>{num(pendingOrders.length)}</span>}>
              <div style={cardStyle} data-construction-pending-list="">
                <p style={{ margin: "0 0 .34rem", fontSize: ".66rem", lineHeight: 1.5, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>Orders take effect on the next tick. Withdraw before time advances.</p>
                <p style={{ margin: "0 0 .34rem", fontSize: ".66rem", lineHeight: 1.5, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>This list shows construction orders only. Production line and tax policy orders are in the Industry drawer.</p>
                {pendingOrders.length === 0 ? (
                  <div style={{ fontSize: ".68rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }} data-construction-pending-empty="">No orders are waiting.</div>
                ) : (
                  <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: ".32rem" }}>
                    {pendingOrders.map((order) => (
                      <li
                        key={`${order.index}:${order.type}`}
                        data-construction-pending={order.index}
                        data-construction-pending-type={order.type}
                        style={{ display: "flex", alignItems: "center", gap: ".3rem .45rem", flexWrap: "wrap", border: "1px solid var(--oh-grey-border, rgba(255,255,255,.1))", borderRadius: "8px", background: "rgba(255,255,255,.03)", padding: ".38rem .45rem", minWidth: 0 }}
                      >
                        {order.origin === "ai-command" && <AiOrderTag />}
                        <span data-no-translate style={{ flex: "1 1 9rem", minWidth: 0, fontSize: ".66rem", lineHeight: 1.45, color: "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>{describePendingOrder(order, orderContext)}</span>
                        <button
                          type="button"
                          className="oh-tap-row"
                          onClick={() => withdrawOrder(order)}
                          disabled={busy}
                          data-construction-withdraw={order.index}
                          style={{ ...quietButtonStyle, ...buttonDisabledStyle(busy) }}
                        >Withdraw</button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Section>

            <div style={{ paddingTop: ".1rem", textAlign: "center", fontSize: ".6rem", lineHeight: 1.45, color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>Orders are queued for the game engine to apply at the next tick; the AI never builds or spends for you. Estimates assume full materials and power.</div>
          </>
        )}
      </div>
    </div>
  );
};

export { ConstructionPanel };
export default ConstructionPanel;
