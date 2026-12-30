/*! Open Megalomania — fork: Allied access panel inside the Supply drawer, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// The player-facing half of allied logistics access (spec §10.5, contract §5):
//   - lists the active grants the player's country has extended to allies and
//     the grants it has received, with who, which scopes, the supply allowance
//     and the targets ("All ports and depots" by default);
//   - a Grant access form: an ally picker (friendly polities only — active-war
//     co-belligerents and active alliance / military-access partners), scope
//     checkboxes (Ports, Airfields, Depots, Supply), a SP/day supply allowance
//     when Supply is ticked, All ports and depots as the default targets, and
//     a Grant button;
//   - Revoke on each grant the player extended, with a plain confirmation or
//     error message under the form.
//
// It never computes the rules: the candidates, the summary and every write go
// through alliedAccessController.js (which calls runtime/logisticsAccess.js and
// the canonical world writer) and runtime/logisticsAccess.js. Scopes and
// grants only ever benefit the chosen ally; control and ownership never move.
//
// Flat neutral surfaces like the Supply drawer, and every row, field and
// checkbox reflows to fit a 390 px phone.

import React, { useRef, useState } from "react";
import { LOGISTICS_ACCESS_MESSAGES, LOGISTICS_ACCESS_SCOPES, describeAccessScopes } from "../../runtime/logisticsAccess.js";
import { accessErrorMessage, getAccessSnapshot, grantAccess, revokeAccess } from "./alliedAccessController.js";

const SCOPE_LABELS = Object.freeze({ ports: "Ports", airfields: "Airfields", depots: "Depots", supply: "Supply" });
const ALL_TARGETS_LABEL = "All ports and depots";

const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const formatNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? numberFormat.format(n) : "—";
};
const fold = (value) => String(value ?? "").trim().toLowerCase();

// "All ports and depots" for the default target, else a plain line naming the
// chosen places (secondary text, never the main label).
export const targetsLabel = (targets) => {
  if (targets === "all" || !Array.isArray(targets) || targets.length === 0) return ALL_TARGETS_LABEL;
  return targets.map((target) => String(target ?? "").trim()).filter(Boolean).join(", ");
};

// ---- flat styles (same palette as supply.jsx) --------------------------------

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
const subheadStyle = { margin: 0, fontSize: ".7rem", fontWeight: 800, color: "var(--oh-grey-text, #e7e7ea)" };
const proseStyle = { margin: 0, fontSize: ".66rem", lineHeight: 1.5, color: "var(--oh-grey-muted, rgba(231,231,234,.62))", overflowWrap: "anywhere" };
const rowStyle = { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: ".5rem", padding: ".4rem 0", borderTop: "1px solid var(--oh-grey-border, rgba(255,255,255,.08))", minWidth: 0 };
const rowNameStyle = { display: "flex", alignItems: "center", gap: ".32rem", flexWrap: "wrap", fontSize: ".74rem", fontWeight: 800, color: "var(--oh-grey-text, #e7e7ea)", minWidth: 0, overflowWrap: "anywhere" };
const rowMetaStyle = { fontSize: ".62rem", lineHeight: 1.45, color: "var(--oh-grey-muted, rgba(231,231,234,.64))", overflowWrap: "anywhere" };
const chipStyle = { display: "inline-flex", alignItems: "center", border: "1px solid var(--oh-grey-border, rgba(255,255,255,.12))", borderRadius: "999px", padding: ".06rem .4rem", fontSize: ".56rem", fontWeight: 700, color: "var(--oh-grey-muted, rgba(231,231,234,.72))", whiteSpace: "nowrap" };
const fieldStyle = { display: "flex", flexDirection: "column", gap: ".16rem", minWidth: 0 };
const fieldLabelStyle = { fontSize: ".6rem", fontWeight: 750, letterSpacing: ".02em", color: "var(--oh-grey-muted, rgba(231,231,234,.62))" };
const fieldHintStyle = { fontSize: ".58rem", lineHeight: 1.4, color: "var(--oh-grey-faint, rgba(231,231,234,.5))", overflowWrap: "anywhere" };
const fieldControlStyle = { width: "100%", boxSizing: "border-box", minHeight: "2rem", borderRadius: "8px", border: "1px solid var(--oh-grey-border, rgba(255,255,255,.12))", background: "rgba(255,255,255,.04)", color: "var(--oh-grey-text, #e7e7ea)", fontSize: ".72rem", padding: ".36rem .42rem", fontFamily: "inherit" };
const fieldsetStyle = { border: "none", margin: 0, padding: 0, minWidth: 0, display: "flex", flexDirection: "column", gap: ".22rem" };
const scopeGridStyle = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(6.2rem, 1fr))", gap: ".28rem .5rem" };
const scopeLabelStyle = { display: "flex", alignItems: "center", gap: ".36rem", fontSize: ".7rem", lineHeight: 1.35, color: "var(--oh-grey-text, #e7e7ea)", cursor: "pointer", minWidth: 0 };
const checkboxStyle = { width: "1rem", height: "1rem", accentColor: "#8ecbe8", flex: "0 0 auto", margin: 0 };
const primaryButtonStyle = { border: "1px solid rgba(142,203,232,.5)", borderRadius: "9px", background: "rgba(142,203,232,.14)", color: "#dff3fc", fontSize: ".74rem", fontWeight: 850, letterSpacing: ".01em", padding: ".52rem .7rem", cursor: "pointer", fontFamily: "inherit", minHeight: "2.2rem", width: "100%" };
const revokeButtonStyle = { flex: "0 0 auto", border: "1px solid rgba(248,113,113,.42)", borderRadius: "8px", background: "rgba(248,113,113,.1)", color: "#fca5a5", fontSize: ".66rem", fontWeight: 800, padding: ".34rem .56rem", minHeight: "1.9rem", cursor: "pointer", fontFamily: "inherit" };
const chipRowStyle = { display: "flex", flexWrap: "wrap", gap: ".24rem", marginTop: ".2rem" };

const statusStyle = (tone) => ({
  borderRadius: "8px",
  padding: ".4rem .5rem",
  fontSize: ".66rem",
  lineHeight: 1.45,
  overflowWrap: "anywhere",
  border: `1px solid ${tone === "ok" ? "rgba(74,222,128,.45)" : "rgba(248,113,113,.5)"}`,
  background: tone === "ok" ? "rgba(74,222,128,.09)" : "rgba(248,113,113,.1)",
  color: tone === "ok" ? "#bbf7d0" : "#fecaca",
});

// ---- the panel ---------------------------------------------------------------

const AlliedAccessPanel = ({ world = null, player = "" }) => {
  // Every render re-derives candidates, active grants and the summary from the
  // world the Supply drawer is showing; a save makes the drawer re-read the
  // units controller snapshot, so the lists follow immediately.
  const snapshot = getAccessSnapshot(world, player);
  const { ready, summary, candidates } = snapshot;
  const granted = Array.isArray(summary?.granted) ? summary.granted : [];
  const received = Array.isArray(summary?.received) ? summary.received : [];

  const [grantee, setGrantee] = useState("");
  const [scopes, setScopes] = useState({ ports: true, airfields: true, depots: true, supply: true });
  const [supplyShare, setSupplyShare] = useState("10");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const busyRef = useRef(false);

  const effectiveGrantee = candidates.find((name) => fold(name) === fold(grantee)) ?? candidates[0] ?? "";
  const chosenScopes = LOGISTICS_ACCESS_SCOPES.filter((scope) => scopes[scope] === true);
  const supplyOn = scopes.supply === true;
  const canGrant = ready && candidates.length > 0 && chosenScopes.length > 0 && !busy;

  const toggleScope = (scope) => {
    setScopes((current) => ({ ...current, [scope]: !current[scope] }));
  };

  const handleGrant = async (event) => {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    if (busyRef.current) return;
    if (!ready || !snapshot.player) {
      setStatus({ tone: "error", text: LOGISTICS_ACCESS_MESSAGES.noGrantor });
      return;
    }
    if (!effectiveGrantee) {
      setStatus({ tone: "error", text: LOGISTICS_ACCESS_MESSAGES.noGrantee });
      return;
    }
    if (chosenScopes.length === 0) {
      setStatus({ tone: "error", text: LOGISTICS_ACCESS_MESSAGES.noScopes });
      return;
    }
    let share = 0;
    if (supplyOn) {
      const parsed = Number(supplyShare);
      if (supplyShare === "" || !Number.isFinite(parsed) || parsed < 0 || parsed > 500) {
        setStatus({ tone: "error", text: LOGISTICS_ACCESS_MESSAGES.badShare });
        return;
      }
      share = parsed;
    }
    busyRef.current = true;
    setBusy(true);
    setStatus(null);
    try {
      const result = await grantAccess({
        grantee: effectiveGrantee,
        scopes: chosenScopes,
        targets: "all",
        supplyShare: share,
        actor: snapshot.player,
      });
      if (result?.ok) {
        const scopeText = describeAccessScopes(result.grant?.scopes ?? chosenScopes);
        const shareValue = Number(result.grant?.supplyShare ?? share);
        setStatus({
          tone: "ok",
          text: shareValue > 0
            ? `Access granted to ${effectiveGrantee} — ${scopeText}, up to ${formatNumber(shareValue)} SP/day.`
            : `Access granted to ${effectiveGrantee} — ${scopeText}.`,
        });
      } else {
        setStatus({ tone: "error", text: accessErrorMessage(result) });
      }
    } catch (error) {
      setStatus({
        tone: "error",
        text: (error && typeof error.message === "string" && error.message) || LOGISTICS_ACCESS_MESSAGES.grantFailed,
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleRevoke = async (grant) => {
    if (busyRef.current || !grant?.id) return;
    busyRef.current = true;
    setBusy(true);
    setStatus(null);
    try {
      const result = await revokeAccess({ grantId: grant.id, actor: snapshot.player });
      if (result?.ok) {
        setStatus({ tone: "ok", text: `Access for ${grant.grantee} revoked.` });
      } else {
        setStatus({ tone: "error", text: accessErrorMessage(result) });
      }
    } catch (error) {
      setStatus({
        tone: "error",
        text: (error && typeof error.message === "string" && error.message) || LOGISTICS_ACCESS_MESSAGES.grantFailed,
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <section style={sectionStyle} data-allied-access="" data-allied-access-player={snapshot.player || ""} data-allied-access-ready={ready ? "true" : "false"}>
      <div style={sectionHeadStyle}>
        <h3 style={sectionTitleStyle}>Allied access</h3>
        <span style={sectionNoteStyle}>Ports, airfields, depots and supply for friends</span>
      </div>

      {!ready ? (
        <div style={cardStyle} data-allied-access-empty="loading">
          <p style={proseStyle}>Allied access can be arranged once this game&apos;s world has loaded.</p>
        </div>
      ) : (
        <>
          <div style={cardStyle}>
            <p style={proseStyle}>
              Let an ally use your ports, airfields, depots and supply network without giving up control. Only the ally you choose benefits, and you can revoke access at any time. Allied supply is drawn from your stock when time skips.
            </p>
          </div>

          <div style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".42rem" }} data-access-list="granted">
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: ".5rem", flexWrap: "wrap" }}>
              <h4 style={subheadStyle}>Granted to allies</h4>
              <span style={sectionNoteStyle}>{granted.length} Active</span>
            </div>
            {granted.length === 0 ? (
              <p style={proseStyle} data-access-empty="granted">You have not granted logistics access to any ally.</p>
            ) : granted.map((grant, index) => (
              <div
                key={grant.id}
                data-access-grant-row={grant.id}
                data-access-grant-grantee={grant.grantee}
                style={{ ...rowStyle, ...(index === 0 ? { borderTop: "none" } : null) }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={rowNameStyle}>
                    <span data-no-translate>{grant.grantee}</span>
                  </div>
                  <div style={rowMetaStyle}>
                    <span>{describeAccessScopes(grant.scopes)}</span>
                    {grant.scopes.includes("supply") ? <span> · Up to {formatNumber(grant.supplyShare)} SP/day</span> : null}
                    <span> · {targetsLabel(grant.targets)}</span>
                  </div>
                  {grant.since ? <div style={rowMetaStyle}>Since <span data-no-translate>{grant.since}</span></div> : null}
                </div>
                <button
                  type="button"
                  className="oh-tap"
                  data-access-revoke={grant.id}
                  disabled={busy}
                  onClick={() => handleRevoke(grant)}
                  style={{ ...revokeButtonStyle, opacity: busy ? 0.55 : 1, cursor: busy ? "not-allowed" : "pointer" }}
                >
                  Revoke
                </button>
              </div>
            ))}
          </div>

          <div style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".42rem" }} data-access-list="received">
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: ".5rem", flexWrap: "wrap" }}>
              <h4 style={subheadStyle}>Received from allies</h4>
              <span style={sectionNoteStyle}>{received.length} Active</span>
            </div>
            {received.length === 0 ? (
              <p style={proseStyle} data-access-empty="received">No ally has granted you logistics access.</p>
            ) : received.map((grant, index) => (
              <div
                key={grant.id}
                data-access-received-row={grant.id}
                data-access-received-grantor={grant.grantor}
                style={{ ...rowStyle, ...(index === 0 ? { borderTop: "none" } : null) }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={rowNameStyle}>
                    <span data-no-translate>{grant.grantor}</span>
                    {grant.scopes.map((scope) => (
                      <span key={scope} data-access-indicator={scope} style={chipStyle}>{SCOPE_LABELS[scope] || scope}</span>
                    ))}
                  </div>
                  <div style={rowMetaStyle}>
                    <span>{describeAccessScopes(grant.scopes)}</span>
                    {grant.scopes.includes("supply") ? <span> · Up to {formatNumber(grant.supplyShare)} SP/day</span> : null}
                    <span> · {targetsLabel(grant.targets)}</span>
                  </div>
                  {grant.since ? <div style={rowMetaStyle}>Since <span data-no-translate>{grant.since}</span></div> : null}
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={handleGrant} noValidate data-access-form="" style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: ".46rem" }}>
            <h4 style={subheadStyle}>Grant access</h4>
            {candidates.length === 0 ? (
              <p style={proseStyle} data-access-no-allies="">
                No allied or friendly country can receive access right now. Access can only be granted to a power fighting on your side or bound to you by an active alliance or military-access agreement.
              </p>
            ) : (
              <>
                <label style={fieldStyle}>
                  <span style={fieldLabelStyle}>Ally</span>
                  <select
                    data-access-grantee=""
                    value={effectiveGrantee}
                    onChange={(event) => setGrantee(event.target.value)}
                    disabled={busy}
                    style={fieldControlStyle}
                  >
                    {candidates.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </label>
                <fieldset style={fieldsetStyle}>
                  <legend style={{ ...fieldLabelStyle, padding: 0 }}>What they may use</legend>
                  <div style={scopeGridStyle}>
                    {LOGISTICS_ACCESS_SCOPES.map((scope) => (
                      <label key={scope} style={scopeLabelStyle}>
                        <input
                          type="checkbox"
                          data-access-scope={scope}
                          checked={scopes[scope] === true}
                          onChange={() => toggleScope(scope)}
                          disabled={busy}
                          style={checkboxStyle}
                        />
                        <span>{SCOPE_LABELS[scope]}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                {supplyOn && (
                  <label style={fieldStyle}>
                    <span style={fieldLabelStyle}>Supply allowance (SP/day)</span>
                    <input
                      type="number"
                      data-access-share=""
                      min="0"
                      max="500"
                      step="1"
                      inputMode="decimal"
                      value={supplyShare}
                      onChange={(event) => setSupplyShare(event.target.value)}
                      disabled={busy}
                      style={fieldControlStyle}
                    />
                    <span style={fieldHintStyle}>The most supply an ally may draw from your stock each day (0–500). Leave at 0 to share ports, airfields and depots without sharing supply.</span>
                  </label>
                )}
                <label style={fieldStyle}>
                  <span style={fieldLabelStyle}>Targets</span>
                  <select data-access-targets="" value="all" onChange={() => {}} disabled={busy} style={fieldControlStyle}>
                    <option value="all">{ALL_TARGETS_LABEL}</option>
                  </select>
                  <span style={fieldHintStyle}>This grant covers every place the chosen kinds apply to, and only this ally may use it.</span>
                </label>
                <button
                  type="submit"
                  className="oh-tap"
                  data-access-grant=""
                  disabled={!canGrant}
                  style={{ ...primaryButtonStyle, opacity: canGrant ? 1 : 0.55, cursor: canGrant ? "pointer" : "not-allowed" }}
                >
                  {busy ? "Saving…" : "Grant access"}
                </button>
                {chosenScopes.length === 0 && (
                  <p style={{ ...proseStyle, color: "#fcd34d" }} data-access-scope-note="">Choose at least one kind of access to grant.</p>
                )}
              </>
            )}
            {status && (
              <div role="status" data-access-status={status.tone} style={statusStyle(status.tone)}>
                {status.text}
              </div>
            )}
          </form>
        </>
      )}
    </section>
  );
};

export { AlliedAccessPanel, SCOPE_LABELS, ALL_TARGETS_LABEL };
export default AlliedAccessPanel;
