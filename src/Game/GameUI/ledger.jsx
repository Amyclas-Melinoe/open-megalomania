/*! Open Megalomania — fork: read-only Ledger overview workspace, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// The player's window onto the engine-owned ledger: treasury, stocks against
// demand, production, bottlenecks and tracked values, plus a compact look at
// the other polities. Everything shown comes from `projectLedger` — the same
// pure projection the model's Ledger Brief is built from, so what the player
// reads and what the model is told can never disagree. The panel reads the
// runtime documents; it never writes the world and never asks the AI anything.
import React, { useCallback, useMemo, useState } from "react";
import { ADVISOR_SLIDE } from "./advisorSlide.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP } from "../../runtime/mobileUi.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { economyOf, useActiveFeatures } from "../../runtime/gameFeatures.js";
import { formatLedgerNumber, projectLedger } from "../../engine/economy/summary.js";

const LEDGER_PANEL_WIDTH = "min(24rem, calc(100vw - 1rem))";

// Who the player is: all this panel reads of game.json.
const selectGameIdentity = (game) => ({ country: game?.country || "" });

// Engine bottleneck codes → the words a player reads. The codes themselves are
// the engine's; the labels are interface text and go through the catalog.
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

// A number with the ledger's unit after it, e.g. "2,812 Credits". The unit is
// definition data, so it is rendered inside `data-no-translate` at the call site.
const amountText = (value, unitLabel) => `${formatLedgerNumber(value)}${unitLabel ? ` ${unitLabel}` : ""}`;

// Flat neutral surfaces and text: the shared grey tokens first, the UI theme's
// overlay cards where one is set.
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
};
const bigNumberStyle = {
  marginTop: ".12rem",
  fontSize: "1.15rem",
  fontWeight: 850,
  lineHeight: 1.2,
  fontVariantNumeric: "tabular-nums",
  color: "var(--oh-grey-text, #e7e7ea)",
  overflowWrap: "anywhere",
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
};
const linkButtonStyle = {
  border: "1px solid var(--oh-grey-border, rgba(255,255,255,.1))",
  borderRadius: "999px",
  background: "var(--oh-ui-overlay-card, rgba(255,255,255,.05))",
  color: "var(--oh-grey-text, #e7e7ea)",
  cursor: "pointer",
  fontFamily: "inherit",
  fontSize: ".64rem",
  fontWeight: 700,
  lineHeight: 1.2,
  padding: ".2rem .55rem",
};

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
    }}>{children}</span>
  );
};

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

const ResourceRow = ({ resource }) => {
  const covered = resource.demand > 0 ? resource.supplied / resource.demand : 0;
  const barTone = resource.unmet > 0 ? (resource.advisory ? "warn" : "bad") : "good";
  return (
    <div style={cardStyle} data-ledger-resource={resource.id}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".35rem .5rem", flexWrap: "wrap" }}>
        <span data-no-translate style={{ display: "inline-flex", alignItems: "baseline", gap: ".32rem", minWidth: 0, overflowWrap: "anywhere" }}>
          <span style={{ fontSize: ".8rem", fontWeight: 760, color: "var(--oh-grey-text, #e7e7ea)" }}>{resource.label}</span>
          <span style={{ fontSize: ".62rem", color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>{resource.unit}</span>
        </span>
          {resource.shortage && <Pill tone={resource.advisory ? "warn" : "bad"}>{resource.advisory ? "Short supply (advisory)" : "Short supply"}</Pill>}
      </div>
      <div style={{ display: "flex", alignItems: "baseline", gap: ".32rem", flexWrap: "wrap", marginTop: ".28rem" }}>
        <span style={{ fontSize: ".62rem", color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>Stock</span>
        <span data-no-translate style={{ fontSize: ".9rem", fontWeight: 820, fontVariantNumeric: "tabular-nums", color: "var(--oh-grey-text, #e7e7ea)" }}>{num(resource.stock)}</span>
        <span data-no-translate style={{ fontSize: ".62rem", color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>{resource.unit}</span>
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".3rem .6rem", flexWrap: "wrap", marginTop: ".26rem", fontSize: ".66rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>
        <span style={{ display: "inline-flex", flexWrap: "wrap", gap: ".1rem .6rem" }}>
          <span>Demand <strong data-no-translate style={inlineValueStyle}>{num(resource.demand)}</strong></span>
          <span>Supplied <strong data-no-translate style={inlineValueStyle}>{num(resource.supplied)}</strong></span>
        </span>
        {resource.unmet > 0 && (
          <span style={{ color: resource.advisory ? "#fde68a" : "#fca5a5", fontWeight: 700 }}>
            Unmet <strong data-no-translate style={{ fontVariantNumeric: "tabular-nums" }}>{num(resource.unmet)}</strong>
          </span>
        )}
      </div>
      {resource.demand > 0 && <div style={{ marginTop: ".32rem" }}><Bar value={covered} tone={barTone} /></div>}
      {(resource.import > 0 || resource.export > 0 || resource.discarded > 0 || resource.sandboxTopUp > 0) && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: ".15rem .65rem", marginTop: ".3rem", fontSize: ".64rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>
          {resource.import > 0 && <span>Imported <strong data-no-translate style={inlineValueStyle}>{num(resource.import)}</strong></span>}
          {resource.export > 0 && <span>Exported <strong data-no-translate style={inlineValueStyle}>{num(resource.export)}</strong></span>}
          {resource.discarded > 0 && <span>Discarded <strong data-no-translate style={inlineValueStyle}>{num(resource.discarded)}</strong></span>}
          {resource.sandboxTopUp > 0 && <span>Sandbox top-up <strong data-no-translate style={inlineValueStyle}>{num(resource.sandboxTopUp)}</strong></span>}
        </div>
      )}
    </div>
  );
};

const SectorRow = ({ sector }) => {
  const pct = `${Math.round(Math.max(0, Math.min(1, Number(sector.utilisation) || 0)) * 100)}%`;
  const tone = sector.utilisation >= 0.999 ? "good" : sector.utilisation > 0 ? "warn" : "neutral";
  return (
    <div style={cardStyle} data-ledger-sector={sector.id}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".35rem .5rem", flexWrap: "wrap" }}>
        <span data-no-translate style={{ fontSize: ".8rem", fontWeight: 760, color: "var(--oh-grey-text, #e7e7ea)", minWidth: 0, overflowWrap: "anywhere" }}>{sector.label}</span>
        <Pill tone={tone}><span data-no-translate style={{ fontVariantNumeric: "tabular-nums" }}>{pct}</span><span> utilised</span></Pill>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: ".1rem .7rem", marginTop: ".28rem", fontSize: ".66rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>
        <span>
          Capacity used <strong data-no-translate style={inlineValueStyle}>{num(sector.capacityUsed)}</strong>
          {" / "}
          <strong data-no-translate style={inlineValueStyle}>{num(sector.capacity)}</strong>
        </span>
        <span>
          Output <strong data-no-translate style={inlineValueStyle}>{num(sector.output)}</strong>{" "}
          <span data-no-translate>{sector.outputLabel}</span>
        </span>
      </div>
      <div style={{ marginTop: ".32rem" }}><Bar value={sector.utilisation} tone={tone === "good" ? "good" : tone === "warn" ? "warn" : "neutral"} /></div>
      {sector.inputs.length > 0 && (
        <div style={{ marginTop: ".3rem", fontSize: ".64rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))", overflowWrap: "anywhere" }}>
          Inputs used{" "}
          <span data-no-translate style={{ color: "var(--oh-grey-text, #e7e7ea)" }}>{sector.inputs.map((input) => `${num(input.amount)} ${input.unit} ${input.label}`).join(", ")}</span>
        </div>
      )}
      {sector.lostToLabor > 0 && (
        <div style={warnNoteStyle}>{`Lost ${num(sector.lostToLabor)} capacity for want of labour.`}</div>
      )}
      {sector.lostToInputs.map((lost) => (
        <div key={lost.resourceId} style={warnNoteStyle}>{`Lost ${num(lost.amount)} capacity for want of ${lost.label}.`}</div>
      ))}
    </div>
  );
};

const BottleneckRow = ({ entry }) => (
  <div style={cardStyle} data-ledger-bottleneck={entry.code}>
    <div style={{ display: "flex", alignItems: "center", gap: ".3rem", flexWrap: "wrap" }}>
      <span data-no-translate style={{ fontSize: ".7rem", fontWeight: 760, color: "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>{entry.polity}</span>
      <Pill tone={entry.advisory ? "warn" : "bad"}>{entry.advisory ? "Advisory" : bottleneckLabel(entry.code)}</Pill>
      {entry.advisory && <Pill tone="neutral">{bottleneckLabel(entry.code)}</Pill>}
    </div>
    <div data-no-translate style={{ marginTop: ".24rem", fontSize: ".68rem", lineHeight: 1.45, color: "var(--oh-grey-muted, rgba(231,231,234,.6))", overflowWrap: "anywhere" }}>{entry.message}</div>
  </div>
);

const SITE_STATUS_LABELS = {
  active: "Active",
  under_construction: "Under construction",
  retooling: "Retooling",
  expanding: "Expanding",
  occupied: "Occupied",
};

const SiteRow = ({ site }) => {
  const construction = site.construction;
  // A building whose region is controlled by someone else stays owned by its
  // owner but is idle: the projection flags it occupied with the occupier's
  // name and status "occupied". Read all three defensively.
  const occupied = site.occupied === true || site.status === "occupied";
  const occupier = String(site.occupiedBy ?? "").trim();
  const statusLabel = occupied ? SITE_STATUS_LABELS.occupied : (SITE_STATUS_LABELS[site.status] || SITE_STATUS_LABELS.active);
  const active = site.status === "active" && !occupied;
  const ticksLabel = construction && construction.ticksRemaining === 1 ? "tick left" : "ticks left";
  return (
    <div style={cardStyle} data-ledger-site={site.id} data-ledger-site-occupied={occupied ? "true" : "false"}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".35rem .5rem", flexWrap: "wrap" }}>
        <span style={{ display: "inline-flex", alignItems: "baseline", gap: ".35rem", minWidth: 0, flexWrap: "wrap" }}>
          <span data-no-translate style={{ fontSize: ".8rem", fontWeight: 760, color: "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>{site.label}</span>
          <span data-no-translate style={{ fontSize: ".6rem", color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>{site.typeLabel}</span>
        </span>
        <Pill tone={occupied ? "warn" : active ? "good" : "warn"}><span>{statusLabel}</span></Pill>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: ".15rem .6rem", marginTop: ".28rem", fontSize: ".64rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>
        <span data-no-translate>{site.region}</span>
        {site.owner && <span>Owner <strong data-no-translate style={inlineValueStyle}>{site.owner}</strong></span>}
        <span>Capacity used <strong data-no-translate style={inlineValueStyle}>{`${num(site.capacityUsed)} / ${num(site.capacity)}`}</strong></span>
        {site.reserve !== null && (
          <span>Reserve <strong data-no-translate style={inlineValueStyle}>{num(site.reserve)}</strong></span>
        )}
      </div>
      {occupied && (
        <div data-ledger-site-occupied-note="" style={{ ...sublineStyle, color: "#fde68a", fontWeight: 700 }}>
          {occupier ? `Occupied by ${occupier} — idle` : "Occupied — idle"}
        </div>
      )}
      {construction ? (
        <div style={{ ...sublineStyle, color: "#fde68a" }}>
          {construction.kind === "build" && (
            <>Building to capacity <strong data-no-translate style={inlineValueStyle}>{num(construction.targetCapacity)}</strong> · </>
          )}
          {construction.kind === "expand" && (
            <>Adding <strong data-no-translate style={inlineValueStyle}>{num(construction.amount)}</strong> capacity · </>
          )}
          {construction.kind === "retool" && (
            <>Retooling to <strong data-no-translate style={inlineValueStyle}>{construction.targetType}</strong> · </>
          )}
          <strong data-no-translate style={inlineValueStyle}>{num(construction.ticksRemaining)}</strong> {ticksLabel}
        </div>
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: ".15rem .65rem", marginTop: ".3rem", fontSize: ".64rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>
          <span>Output <strong data-no-translate style={inlineValueStyle}>{num(site.output)}</strong> <span data-no-translate>{`${site.outputUnit} ${site.outputLabel}`}</span></span>
          {site.inputs.length > 0 && (
            <span>Inputs used <strong data-no-translate style={inlineValueStyle}>{site.inputs.map((input) => `${num(input.amount)} ${input.unit} ${input.label}`).join(", ")}</strong></span>
          )}
        </div>
      )}
      {site.capacity > 0 && (
        <div style={{ marginTop: ".32rem" }}>
          <Bar value={site.utilisation} tone={site.lostToLabor > 0 || site.lostToInputs.length > 0 ? "warn" : "good"} />
        </div>
      )}
      {site.lostToLabor > 0 && (
        <div style={warnNoteStyle}>Lost <strong data-no-translate style={inlineValueStyle}>{num(site.lostToLabor)}</strong> capacity for want of labour.</div>
      )}
      {site.lostToInputs.map((lost) => (
        <div key={lost.resourceId} style={warnNoteStyle}>
          Lost <strong data-no-translate style={inlineValueStyle}>{num(lost.amount)}</strong> capacity for want of <span data-no-translate>{lost.label}</span>.
        </div>
      ))}
      {site.variablesList.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: ".15rem .65rem", marginTop: ".28rem", fontSize: ".62rem", color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>
          {site.variablesList.map((variable) => (
            <span key={variable.id}><span data-no-translate>{variable.label}</span> <strong data-no-translate style={inlineValueStyle}>{num(variable.value)}</strong> <span data-no-translate>{variable.unit}</span></span>
          ))}
        </div>
      )}
    </div>
  );
};

// A label/value line inside a modern-economy card. The label is fixed
// interface text; the value is engine data and is always rendered inside
// data-no-translate. `tone` only colours the value, never the surface.
const MetricLine = ({ label, value, metric, tone }) => (
  <div data-ledger-metric={metric} style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: ".25rem .6rem", flexWrap: "wrap", fontSize: ".66rem", lineHeight: 1.5 }}>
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

// A 0..1 ratio as a percentage, e.g. 0.85 → "85%". Growth rates keep decimals.
const ratioPercent = (value, decimals = 0) => `${formatLedgerNumber((Number(value) || 0) * 100, decimals)}%`;
const clampRatio = (value) => Math.max(0, Math.min(1, Number(value) || 0));

const LINE_STATUS_LABELS = {
  active: "Active",
  retooling: "Retooling",
  paused: "Paused",
};
const LINE_STATUS_TONES = {
  active: "good",
  retooling: "warn",
  paused: "neutral",
};

// One production line: the product it makes today, its status, allocated
// factory capacity, progress and efficiency, and what the last tick did.
const LineRow = ({ line, unitLabel, notes = [] }) => {
  const status = Object.hasOwn(LINE_STATUS_LABELS, line.status) ? line.status : "paused";
  const last = line.last ?? {};
  const inputs = Array.isArray(last.inputs) ? last.inputs : [];
  const icDays = Number(line.icDays) || 0;
  const progress = Number(line.progressICDays) || 0;
  const progressRatio = icDays > 0 ? clampRatio(progress / icDays) : 0;
  const efficiency = clampRatio(line.efficiency);
  const queuedUnits = Number(line.queuedUnits) || 0;
  const retoolTicks = Number(line.retoolTicksRemaining) || 0;
  const pendingLabel = line.pendingProductLabel || line.pendingProduct || "";
  const retooling = status === "retooling" || retoolTicks > 0 || Boolean(line.pendingProduct);
  const outputUnits = Number(last.outputUnits) || 0;
  const outputLabel = last.outputLabel || line.productLabel || line.product || "";
  return (
    <div style={cardStyle} data-ledger-line={line.id} data-ledger-line-status={status}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".35rem .5rem", flexWrap: "wrap" }}>
        <span style={{ display: "inline-flex", alignItems: "baseline", gap: ".35rem", minWidth: 0, flexWrap: "wrap" }}>
          <span data-no-translate style={{ fontSize: ".8rem", fontWeight: 760, color: "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>{line.productLabel || line.product}</span>
          {line.issue && <span data-no-translate style={{ fontSize: ".6rem", color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>{line.issue}</span>}
        </span>
        <Pill tone={LINE_STATUS_TONES[status]}>{LINE_STATUS_LABELS[status]}</Pill>
      </div>
      {retooling && (
        <>
          <MetricLine label="Retooling to" value={pendingLabel || "—"} metric="retooling-to" tone="warn" />
          <MetricLine label="Retool ticks left" value={num(retoolTicks)} metric="retool-ticks" tone={retoolTicks > 0 ? "warn" : undefined} />
        </>
      )}
      <div style={{ marginTop: ".26rem" }}>
        <MetricLine label="Allocated capacity" value={`${num(line.icAllocated)} IC/day`} metric="allocated" />
        <MetricLine label="Progress" value={`${num(progress)} / ${num(icDays)} IC-days · ${ratioPercent(progressRatio)}`} metric="progress" />
        <div style={{ marginTop: ".24rem" }}><Bar value={progressRatio} tone={status === "paused" ? "warn" : "good"} /></div>
        <div style={{ marginTop: ".18rem" }}>
          <MetricLine label="Efficiency" value={ratioPercent(efficiency)} metric="efficiency" />
          {queuedUnits > 0 && <MetricLine label="Queued units" value={num(queuedUnits)} metric="queued-units" />}
          <MetricLine label="Workers last tick" value={num(last.workers)} metric="workers" />
          <MetricLine label="Payroll last tick" value={amountText(last.payroll, unitLabel)} metric="payroll" />
          <MetricLine label="Output last tick" value={`${num(outputUnits)}${outputLabel ? ` ${outputLabel}` : ""}`} metric="output" />
          <MetricLine label="Inputs used last tick" value={inputs.length > 0 ? inputs.map((input) => `${num(input.amount)} ${input.unit} ${input.label}`).join(", ") : "—"} metric="inputs" />
        </div>
      </div>
      {notes.map((entry, index) => (
        <div key={`${entry.code}:${entry.line ?? ""}:${index}`} style={{ display: "flex", alignItems: "center", gap: ".3rem", flexWrap: "wrap", marginTop: ".3rem" }}>
          <Pill tone={entry.advisory ? "warn" : "bad"}>{bottleneckLabel(entry.code)}</Pill>
          <span data-no-translate style={{ fontSize: ".64rem", lineHeight: 1.45, color: "var(--oh-grey-muted, rgba(231,231,234,.6))", overflowWrap: "anywhere" }}>{entry.message}</span>
        </div>
      ))}
    </div>
  );
};

const VariableRow = ({ variable }) => {
  const runtime = Boolean(variable.provenance && variable.provenance !== "scenario");
  return (
    <div style={{ ...cardStyle, display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".35rem .6rem", flexWrap: "wrap" }} data-ledger-variable={variable.id}>
      <div style={{ minWidth: 0, flex: "1 1 8rem" }}>
        <div data-no-translate style={{ fontSize: ".76rem", fontWeight: 720, color: "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>{variable.label}</div>
        {runtime && variable.addedDate && (
          <div style={{ marginTop: ".1rem", fontSize: ".62rem", color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>
            Since <span data-no-translate>{variable.addedDate}</span>
          </div>
        )}
      </div>
      <div style={{ display: "inline-flex", alignItems: "baseline", gap: ".25rem", minWidth: 0 }}>
        <span data-no-translate style={{ fontSize: ".84rem", fontWeight: 800, fontVariantNumeric: "tabular-nums", color: "var(--oh-grey-text, #e7e7ea)" }}>{num(variable.value)}</span>
        <span data-no-translate style={{ fontSize: ".62rem", color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>{variable.unit}</span>
      </div>
    </div>
  );
};

const PolityCard = ({ row, unitLabel, onSelect }) => {
  const shortages = row.resources.filter((resource) => resource.shortage);
  return (
    <button
      type="button"
      className="oh-tap-row"
      onClick={() => onSelect(row)}
      style={{
        ...cardStyle,
        display: "flex",
        flexDirection: "column",
        gap: ".26rem",
        width: "100%",
        textAlign: "left",
        color: "inherit",
        cursor: "pointer",
        fontFamily: "inherit",
        appearance: "none",
      }}
    >
      <span style={{ display: "flex", alignItems: "center", gap: ".35rem", flexWrap: "wrap", width: "100%" }}>
        <span data-no-translate style={{ fontSize: ".78rem", fontWeight: 760, color: "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>{row.polity}</span>
        {row.isPlayer && <Pill tone="info">You</Pill>}
        <span style={{ flex: 1 }} />
        <span aria-hidden="true" style={{ color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>›</span>
      </span>
      <span style={{ display: "flex", flexWrap: "wrap", gap: ".15rem .7rem", fontSize: ".66rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>
        <span>Treasury <strong data-no-translate style={inlineValueStyle}>{amountText(row.treasury, unitLabel)}</strong></span>
        {row.debt > 0 && <span>Debt <strong data-no-translate style={inlineValueStyle}>{amountText(row.debt, unitLabel)}</strong></span>}
      </span>
      <span style={{ display: "flex", flexWrap: "wrap", gap: ".22rem", alignItems: "center" }}>
        {shortages.length === 0 ? (
          <span style={{ fontSize: ".62rem", color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>No shortages</span>
        ) : shortages.map((resource) => (
        <Pill key={resource.id} tone={resource.advisory ? "warn" : "bad"}><span>{resource.advisory ? "Short supply (advisory)" : "Short supply"}</span> <span data-no-translate>{resource.label}</span></Pill>
        ))}
      </span>
    </button>
  );
};

// Small ledger mark for the drawer header (the HUD button draws its own).
const LedgerMark = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 5.5c2.6-.9 5.2-.9 8 0 2.8-.9 5.4-.9 8 0v13c-2.6-.9-5.2-.9-8 0-2.8-.9-5.4-.9-8 0Z" />
    <path d="M12 5.5v13" />
    <path d="M7 9.5h2.2M7 12.5h2.2M14.8 9.5H17M14.8 12.5H17" />
  </svg>
);

const LedgerPanel = ({ open, onClose, width, onResize, onResizeEnd }) => {
  const isMobile = useIsMobile();
  const [isResizing, setIsResizing] = useState(false);
  const [handleHover, setHandleHover] = useState(false);
  // Which polity's books the main section shows. Empty means the player's own
  // country (the projection focuses it first); picking another card only moves
  // this local view, never the world.
  const [selectedPolity, setSelectedPolity] = useState("");

  const world = useRuntimeState("world");
  const identity = useRuntimeState("game", selectGameIdentity);
  const features = useActiveFeatures();
  const economy = economyOf(features);
  const country = identity?.country || "";
  const definition = world?.economyDefinition ?? null;
  const ledgerState = world?.economy ?? null;
  // The feature's mode drives the view even when the saved ledger state still
  // carries the last tick's mode: the rows keep their actual values.
  const activeMode = economy.enabled ? economy.mode : "narrative";
  const projection = useMemo(
    () => projectLedger({ definition, state: ledgerState, mode: activeMode, player: country, focusPolity: selectedPolity || country }),
    [definition, ledgerState, activeMode, country, selectedPolity],
  );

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
  const showLedger = installed && projection.mode !== "narrative";
  const view = !worldReady ? "loading" : !installed ? (projection.error ? "error" : "none") : projection.mode === "narrative" ? "off" : "ledger";
  const unitLabel = projection.unit?.label || projection.unit?.symbol || "";

  const focusName = selectedPolity || country;
  const focusedRow = projection.polities.find((row) => row.polity === focusName) || projection.polities[0] || null;
  const otherPolities = focusedRow ? projection.polities.filter((row) => row !== focusedRow) : [];
  const playerExists = projection.polities.some((row) => row.isPlayer);
  // Modern-economy rows only exist when the projection attaches them; legacy
  // definitions keep the exact sections they had before.
  const modern = focusedRow?.modern ?? null;
  const modernFactory = modern?.factory ?? {};
  const modernWelfare = modern?.welfare ?? {};
  const modernLines = Array.isArray(modern?.lines) ? modern.lines : [];
  const modernStockpile = (Array.isArray(modern?.stockpile) ? modern.stockpile : []).filter((item) => Number(item.count) > 0);
  const modernFundedRatio = clampRatio(modern?.fundedRatio ?? 1);
  // A polity with no cost-centre workers has no payroll to fund (the engine
  // reports a funded ratio of 1 there); only warn when there is a payroll at
  // stake and the estimate falls short of it.
  const modernUnderfunded = Boolean(modern) && Number(modern.costCentreWorkers) > 0 && modernFundedRatio < 1;

  // Bottleneck codes with how many of each, in the engine's own severity order.
  const bottleneckCounts = [];
  {
    const counts = new Map();
    for (const entry of projection.topBottlenecks) counts.set(entry.code, (counts.get(entry.code) || 0) + 1);
    for (const [code, count] of counts) bottleneckCounts.push({ code, count });
  }

  const selectPolity = (row) => setSelectedPolity(row.isPlayer ? "" : row.polity);

  return (
    <div
      className="oh-ledger-drawer"
      data-oh-ledger=""
      data-ledger-view={view}
      style={{
        // Pinned to the top and the bottom, as the advisor and country drawers
        // are: a phone's address bar never takes the header or the ✕ away.
        position: "fixed",
        top: 0,
        bottom: 0,
        right: 0,
        transform: open ? "translateX(0)" : "translateX(100%)",
        // A phone: the whole screen, clear of the notch and the home indicator.
        // Otherwise a drawer grown by a right-hand notch and padded clear of it.
        ...(isMobile
          ? { left: 0, paddingTop: SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingLeft: SAFE_LEFT, paddingRight: SAFE_RIGHT, boxSizing: "border-box" }
          : { width: `calc(${width || LEDGER_PANEL_WIDTH} + ${SAFE_RIGHT})`, paddingTop: SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingRight: SAFE_RIGHT, boxSizing: "border-box", borderLeft: "1px solid var(--oh-grey-border, rgba(255,255,255,0.1))" }),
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
          <span aria-hidden="true" style={{ color: "var(--oh-ui-accent, #8ecbe8)", display: "inline-flex", alignItems: "center", flex: "0 0 auto" }}><LedgerMark /></span>
          <span style={{ color: "var(--oh-grey-text, #e7e7ea)", fontSize: ".86rem", fontWeight: 850, letterSpacing: ".02em" }}>Ledger</span>
          <div style={{ flex: 1 }} />
          <button
            type="button"
            className="oh-tap"
            onClick={onClose}
            title="Close ledger"
            aria-label="Close ledger"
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
          }}>Engine-computed · read only</span>
          {installed && (
            <Pill tone={showLedger ? (projection.advisory ? "warn" : "info") : "neutral"}>
              {showLedger ? <span data-no-translate>{projection.modeLabel}</span> : "Ledger off"}
            </Pill>
          )}
          {showLedger && projection.advisory && <Pill tone="warn">Advisory only</Pill>}
          {showLedger && projection.pending && !projection.error && <Pill tone="neutral">Not yet run</Pill>}
        </div>
        {installed && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: ".1rem .7rem", fontSize: ".62rem", lineHeight: 1.45, color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>
            {unitLabel && <span>Unit <strong data-no-translate style={inlineValueStyle}>{unitLabel}</strong></span>}
            {showLedger && <span>Ticks <strong data-no-translate style={inlineValueStyle}>{num(projection.ticks)}</strong></span>}
            {showLedger && (
              <span>
                Last tick{" "}
                {projection.lastTickDate
                  ? <strong data-no-translate style={inlineValueStyle}>{projection.lastTickDate}</strong>
                  : <span>None yet</span>}
              </span>
            )}
            {showLedger && <span>Carry (days) <strong data-no-translate style={inlineValueStyle}>{num(projection.carryDays)}</strong></span>}
          </div>
        )}
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden", padding: "0.75rem 0.75rem 1.25rem", display: "flex", flexDirection: "column", gap: "0.7rem" }}>
        {view === "loading" && (
          <div style={{ ...cardStyle, padding: "1rem .9rem" }}>
            <div style={{ fontSize: ".82rem", fontWeight: 800 }}>Opening the ledger</div>
            <p style={{ margin: ".3rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>Reading this game's economy from the game state.</p>
          </div>
        )}

        {view === "none" && (
          <div style={{ ...cardStyle, padding: "1rem .9rem" }}>
            <div style={{ fontSize: ".82rem", fontWeight: 800 }}>No economic ledger in this game</div>
            <p style={{ margin: ".3rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>The scenario this game was started from does not define an economy, so there are no engine books to show.</p>
          </div>
        )}

        {view === "error" && (
          <div role="alert" style={{ ...cardStyle, padding: "1rem .9rem", borderColor: "rgba(239,68,68,.28)" }}>
            <div style={{ fontSize: ".82rem", fontWeight: 800 }}>The ledger could not be read</div>
            <p style={{ margin: ".3rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>The economy definition in this game is not valid, so the engine cannot keep its books.</p>
            <div data-no-translate style={{ marginTop: ".5rem", fontSize: ".64rem", lineHeight: 1.45, color: "#fca5a5", background: "rgba(239,68,68,.08)", border: "1px solid rgba(239,68,68,.2)", borderRadius: "8px", padding: ".42rem .52rem", overflowWrap: "anywhere" }}>{projection.error}</div>
          </div>
        )}

        {view === "off" && (
          <div style={{ ...cardStyle, padding: "1rem .9rem" }}>
            <div style={{ fontSize: ".82rem", fontWeight: 800 }}>The economy ledger is off</div>
            <p style={{ margin: ".3rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>The Economy ledger feature is off for this game, so the engine is not keeping its books; the story and the AI describe its economy instead.</p>
            <p style={{ margin: ".34rem 0 0", fontSize: ".7rem", lineHeight: 1.55, color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>When it is on, this panel shows treasury, stocks and demand, production, bottlenecks and tracked values.</p>
          </div>
        )}

        {view === "ledger" && projection.error && (
          <div role="alert" style={{ ...cardStyle, padding: ".7rem .75rem", borderColor: "rgba(239,68,68,.28)" }}>
            <div style={{ fontSize: ".78rem", fontWeight: 800 }}>The ledger state could not be read</div>
            <p style={{ margin: ".26rem 0 0", fontSize: ".68rem", lineHeight: 1.5, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>The engine reported a problem with this game's saved ledger state, so the rows below show the scenario's starting values instead.</p>
            <div data-no-translate style={{ marginTop: ".45rem", fontSize: ".62rem", lineHeight: 1.45, color: "#fca5a5", background: "rgba(239,68,68,.08)", border: "1px solid rgba(239,68,68,.2)", borderRadius: "8px", padding: ".4rem .5rem", overflowWrap: "anywhere" }}>{projection.error}</div>
          </div>
        )}

        {view === "ledger" && projection.pending && !projection.error && (
          <div style={{ ...cardStyle, padding: ".7rem .75rem", borderColor: "var(--oh-grey-border-strong, rgba(255,255,255,.22))" }}>
            <div style={{ fontSize: ".78rem", fontWeight: 800 }}>The ledger has not run yet — these are starting values</div>
            <p style={{ margin: ".26rem 0 0", fontSize: ".68rem", lineHeight: 1.5, color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>The rows below come from the scenario's opening position. Once the engine runs its first ledger tick, they show what was produced, used and left short.</p>
          </div>
        )}

        {view === "ledger" && focusedRow && (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: ".4rem", flexWrap: "wrap", padding: "0 .1rem" }}>
              <span style={{ fontSize: ".6rem", fontWeight: 850, letterSpacing: ".09em", textTransform: "uppercase", color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>{focusedRow.isPlayer ? "Your country" : "Focused polity"}</span>
              <span data-no-translate style={{ fontSize: ".8rem", fontWeight: 780, color: "var(--oh-grey-text, #e7e7ea)", overflowWrap: "anywhere" }}>{focusedRow.polity}</span>
              {playerExists && !focusedRow.isPlayer && (
                <button type="button" className="oh-tap-row" onClick={() => setSelectedPolity("")} style={linkButtonStyle}>Back to your country</button>
              )}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(9.5rem, 1fr))", gap: ".45rem" }}>
              <div style={cardStyle}>
                <div style={cardLabelStyle}>Treasury</div>
                <div data-no-translate style={bigNumberStyle}>{amountText(focusedRow.treasury, unitLabel)}</div>
                {focusedRow.debt > 0 && (
                  <div style={sublineStyle}>Debt <strong data-no-translate style={inlineValueStyle}>{amountText(focusedRow.debt, unitLabel)}</strong></div>
                )}
                <div style={sublineStyle}>Revenue <strong data-no-translate style={inlineValueStyle}>{amountText(focusedRow.fiscal.revenue, unitLabel)}</strong></div>
                <div style={sublineStyle}>
                  Spending <strong data-no-translate style={inlineValueStyle}>{amountText(focusedRow.fiscal.actualSpending, unitLabel)}</strong>{" "}
                  of <strong data-no-translate style={inlineValueStyle}>{amountText(focusedRow.fiscal.plannedSpending, unitLabel)}</strong> planned
                </div>
                {focusedRow.fiscal.borrowing > 0 && (
                  <div style={sublineStyle}>Borrowing <strong data-no-translate style={inlineValueStyle}>{amountText(focusedRow.fiscal.borrowing, unitLabel)}</strong></div>
                )}
                {focusedRow.fiscal.financingGap > 0 && (
                  <div style={{ ...sublineStyle, color: "#fca5a5", fontWeight: 700 }}>Financing gap <strong data-no-translate style={{ fontVariantNumeric: "tabular-nums" }}>{amountText(focusedRow.fiscal.financingGap, unitLabel)}</strong></div>
                )}
                {focusedRow.fiscal.sandboxSubsidy > 0 && (
                  <div style={sublineStyle}>Sandbox subsidy <strong data-no-translate style={inlineValueStyle}>{amountText(focusedRow.fiscal.sandboxSubsidy, unitLabel)}</strong></div>
                )}
              </div>
              <div style={cardStyle}>
                <div style={cardLabelStyle}>Top bottlenecks</div>
                <div data-no-translate style={bigNumberStyle}>{num(projection.topBottlenecks.length)}</div>
                {bottleneckCounts.length > 0 ? (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: ".25rem", marginTop: ".24rem" }}>
                    {bottleneckCounts.map(({ code, count }) => (
                      <Pill key={code} tone={projection.advisory ? "warn" : "bad"}>
                        <span>{bottleneckLabel(code)}</span>
                        <span data-no-translate style={{ fontVariantNumeric: "tabular-nums" }}>{num(count)}</span>
                      </Pill>
                    ))}
                  </div>
                ) : (
                  <div style={sublineStyle}>No bottlenecks are recorded.</div>
                )}
              </div>
            </div>

            {modern && (
              <>
                <Section title="Workforce & payroll">
                  <div style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".08rem" }} data-ledger-modern="workforce">
                    <MetricLine label="GDP (monthly)" value={amountText(modern.gdpMonthly, unitLabel)} metric="gdp" />
                    <MetricLine label="Tax revenue" value={amountText(modern.taxRevenue, unitLabel)} metric="tax" />
                    <MetricLine label="Payroll" value={amountText(modern.payroll, unitLabel)} metric="payroll" />
                    <MetricLine label="Interest" value={amountText(modern.interest, unitLabel)} metric="interest" />
                    {modern.borrowing > 0 && <MetricLine label="Borrowing" value={amountText(modern.borrowing, unitLabel)} metric="borrowing" />}
                    {modern.financingGap > 0 && <MetricLine label="Financing gap" value={amountText(modern.financingGap, unitLabel)} metric="financing-gap" tone="bad" />}
                    {modernUnderfunded && <MetricLine label="Funded ratio" value={ratioPercent(modernFundedRatio)} metric="funded-ratio" tone="warn" />}
                    {modernUnderfunded && <div style={{ marginTop: ".2rem", marginBottom: ".18rem" }}><Bar value={modernFundedRatio} tone="warn" /></div>}
                    <MetricLine label="Office workers" value={num(modern.officeWorkers)} metric="office-workers" />
                    <MetricLine label="Cost-centre workers" value={num(modern.costCentreWorkers)} metric="cost-centre-workers" />
                    <MetricLine label="Unemployed" value={num(modern.unemployed)} metric="unemployed" />
                    <MetricLine label="Factory capacity" value={`${num(modernFactory.capacityIC)} IC/day`} metric="factory-capacity" />
                    <MetricLine label="Factory allocated" value={`${num(modernFactory.allocatedIC)} IC/day`} metric="factory-allocated" />
                    <MetricLine label="Factory used" value={`${num(modernFactory.usedIC)} IC/day`} metric="factory-used" />
                    <MetricLine label="Factory workers" value={num(modernFactory.workers)} metric="factory-workers" />
                  </div>
                </Section>

                <Section title="Welfare">
                  <div style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".08rem" }} data-ledger-modern="welfare">
                    <MetricLine label="Coverage" value={ratioPercent(modernWelfare.coverage)} metric="coverage" />
                    <div style={{ marginTop: ".2rem" }}><Bar value={clampRatio(modernWelfare.coverage)} tone={modernWelfare.coverage >= 1 ? "good" : modernWelfare.coverage > 0 ? "warn" : "neutral"} /></div>
                    <div style={{ height: ".16rem" }} />
                    <MetricLine label="Covered people" value={`${num(modernWelfare.coveredPeople)} / ${num(focusedRow.population)}`} metric="covered-people" />
                    <MetricLine label="Housing capacity" value={num(modernWelfare.housingCapacity)} metric="housing-capacity" />
                    <MetricLine label="Growth rate" value={ratioPercent(modernWelfare.growthRate, 3)} metric="growth-rate" />
                    <MetricLine label="Population" value={`${num(modernWelfare.populationBefore)} → ${num(modernWelfare.populationAfter)}`} metric="population" />
                  </div>
                </Section>

                <Section title="Production lines" meta={<span style={sectionMetaStyle}>{num(modernLines.length)}</span>}>
                  {modernLines.length === 0 ? (
                    <div style={{ ...cardStyle, fontSize: ".68rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }} data-ledger-modern="lines-empty">No production lines are set for this economy.</div>
                  ) : modernLines.map((line) => (
                    <LineRow
                      key={line.id}
                      line={line}
                      unitLabel={unitLabel}
                      notes={projection.topBottlenecks.filter((entry) => entry.line === line.id && (!entry.polity || entry.polity === focusedRow.polity))}
                    />
                  ))}
                </Section>

                <Section title="Equipment stock" meta={<span style={sectionMetaStyle}>{num(modernStockpile.length)}</span>}>
                  {modernStockpile.length === 0 ? (
                    <div style={{ ...cardStyle, fontSize: ".68rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }} data-ledger-modern="stockpile-empty">No equipment is in stock for this economy.</div>
                  ) : (
                    <div style={{ ...cardStyle, display: "flex", flexWrap: "wrap", gap: ".25rem .4rem" }} data-ledger-modern="stockpile">
                      {modernStockpile.map((item) => (
                        <span key={item.equipmentId} data-ledger-stock={item.equipmentId} style={{ display: "inline-flex", alignItems: "baseline", gap: ".22rem", border: "1px solid var(--oh-grey-border, rgba(255,255,255,.1))", borderRadius: "8px", padding: ".16rem .44rem", fontSize: ".64rem", lineHeight: 1.35, color: "var(--oh-grey-muted, rgba(231,231,234,.6))", minWidth: 0, maxWidth: "100%" }}>
                          <span data-no-translate style={{ color: "var(--oh-grey-text, #e7e7ea)", fontWeight: 760, overflowWrap: "anywhere" }}>{item.label}</span>
                          <strong data-no-translate style={{ color: "var(--oh-grey-text, #e7e7ea)", fontWeight: 820, fontVariantNumeric: "tabular-nums" }}>{num(item.count)}</strong>
                          {item.issue && <span data-no-translate style={{ color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>{item.issue}</span>}
                        </span>
                      ))}
                    </div>
                  )}
                </Section>
              </>
            )}

            <Section title="Stocks & demand">
              {focusedRow.resources.length === 0 ? (
                <div style={{ ...cardStyle, fontSize: ".68rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>No resources are defined for this economy.</div>
              ) : focusedRow.resources.map((resource) => <ResourceRow key={resource.id} resource={resource} />)}
            </Section>

            {(!focusedRow.modern || focusedRow.sectors.length > 0) && (
              <Section
                title="Production"
                meta={<span style={sectionMetaStyle}>Labour <strong data-no-translate style={inlineValueStyle}>{`${num(focusedRow.labor.used)} / ${num(focusedRow.labor.available)}`}</strong></span>}
              >
                {focusedRow.sectors.length === 0 ? (
                  <div style={{ ...cardStyle, fontSize: ".68rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>No production sectors are defined for this economy.</div>
                ) : focusedRow.sectors.map((sector) => <SectorRow key={sector.id} sector={sector} />)}
              </Section>
            )}

            {(focusedRow.tokens ?? []).length > 0 && (
              <Section title="Sites" meta={<span style={sectionMetaStyle}>{num(focusedRow.tokens.length)}</span>}>
                {focusedRow.tokens.map((site) => <SiteRow key={site.id} site={site} />)}
              </Section>
            )}

            <Section title="Bottlenecks" meta={<span style={sectionMetaStyle}>{num(projection.topBottlenecks.length)}</span>}>
              {projection.topBottlenecks.length === 0 ? (
                <div style={{ ...cardStyle, fontSize: ".68rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>No bottlenecks are reported.</div>
              ) : projection.topBottlenecks.map((entry, index) => (
                <BottleneckRow key={`${entry.polity}:${entry.code}:${entry.resource || entry.sector || index}`} entry={entry} />
              ))}
            </Section>

            {focusedRow.variablesList.length > 0 && (
              <Section title="Tracked values">
                {focusedRow.variablesList.map((variable) => <VariableRow key={variable.id} variable={variable} />)}
              </Section>
            )}

            {otherPolities.length > 0 && (
              <Section title="Other polities" meta={<span style={sectionMetaStyle}>Select one to view its books</span>}>
                {otherPolities.map((row) => (
                  <PolityCard key={row.polity} row={row} unitLabel={unitLabel} onSelect={selectPolity} />
                ))}
              </Section>
            )}

            <div style={{ paddingTop: ".1rem", textAlign: "center", fontSize: ".6rem", lineHeight: 1.45, color: "var(--oh-grey-faint, rgba(231,231,234,.38))" }}>Read-only overview. These books are kept by the game engine, not the AI.</div>
          </>
        )}

        {view === "ledger" && !focusedRow && (
          <div style={{ ...cardStyle, padding: "1rem .9rem", fontSize: ".7rem", color: "var(--oh-grey-muted, rgba(231,231,234,.6))" }}>This ledger has no polities to show.</div>
        )}
      </div>
    </div>
  );
};

export { LedgerPanel };
