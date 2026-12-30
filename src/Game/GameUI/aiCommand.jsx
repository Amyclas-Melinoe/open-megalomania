/*! Open Megalomania — Actions panel AI Command section © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The player's command surface for AI-assisted play (Stage 4, contract §6):
//   - a standing directive saved on world.playerCommand.directive;
//   - Ask or direct: requestStrategicCommand({ message }) -> reply, or a plan;
//   - a plan preview (grouped lines via the bridge's describeStrategicPlan, with
//     an explicit "Will open war with: X" warning), permission toggles and an
//     Execute button that calls executeStrategicCommandPlan({ plan, permissions,
//     replaceManual }), then shows what applied and what was refused;
//   - standing delegation switches saved on world.playerCommand.delegation,
//     which steer the time skip (manual orders always win).
//
// Writes go through mutateWorldState (gameState.js), the canonical read-modify-
// write queue, and the handlers write the plan outcomes themselves: this
// component only writes the directive and the delegation switches. Runtime
// state is refreshed after execution so the map, unit cards and drawers show
// the new orders, wars and queues.

import React from "react";
import { mutateWorldState } from "../../runtime/gameState.js";
import { PLAYER_COMMAND_MAX_CHARS, delegationOf, playerCommandOf, withPlayerCommand } from "../../runtime/playerCommand.js";
import { refreshRuntimeState } from "../../runtime/runtimeStore.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { uiString } from "../../runtime/translator.js";
import { logDebugEvent } from "../../runtime/debugLog.js";
import { isComposerSendKey } from "../../runtime/composerKeys.js";
import { useTouchPrimary } from "../../runtime/mobileUi.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { executeStrategicCommandPlan, requestStrategicCommand } from "../AI/gameplayLazy.js";
import { describeStrategicPlan } from "../../runtime/strategicCommand.js";
import { useTurnRunning } from "./useTurnRunning.js";
import {
    DELEGATION_CONSTRUCTION_NOTE,
    DELEGATION_OPTIONS,
    MANUAL_PRECEDENCE_NOTE,
    PLAN_PERMISSION_OPTIONS,
    PLAN_REPLACE_MANUAL_OPTION,
    buildPlanPreview,
    initialPlanToggles,
    normalizeCommandAnswer,
    normalizeExecutionResult,
    normalizePlanToggles,
    planPermissionsOf,
    replaceManualOf,
} from "./aiCommandModel.js";

const AI_COMMAND_STYLE_ID = "ai-command-style";
const ensureAiCommandStyles = () => {
    if (typeof document === "undefined" || document.getElementById(AI_COMMAND_STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = AI_COMMAND_STYLE_ID;
    style.textContent = `
    @keyframes ai-command-spin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
    }
    .ai-command-input::-webkit-scrollbar { display: none; }
    `;
    document.head.appendChild(style);
};

const Spinner = ({ size = 13 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ animation: "ai-command-spin 0.7s linear infinite", flexShrink: 0 }}>
        <circle cx="12" cy="12" r="8" stroke="rgba(255,255,255,0.2)" strokeWidth="2.2" />
        <path d="M12 4a8 8 0 0 1 8 8" stroke="rgba(255,255,255,0.88)" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
);

const Caret = ({ open }) => (
    <span aria-hidden="true" style={{ color: "rgba(255,255,255,0.5)", display: "inline-block", flexShrink: 0, fontSize: "0.7rem", transform: open ? "rotate(90deg)" : "none", transition: "transform 0.15s" }}>{"\u25B6"}</span>
);

const TITLE_STYLE = { color: "rgba(255,255,255,0.9)", fontSize: "0.72rem", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" };
const SMALL_HEADING_STYLE = { color: "rgba(255,255,255,0.52)", fontSize: "0.66rem", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" };
const MUTED_STYLE = { color: "rgba(255,255,255,0.55)", fontSize: "0.72rem", lineHeight: 1.45 };
const ERROR_STYLE = { color: "rgba(253,186,116,0.9)", fontSize: "0.72rem", lineHeight: 1.45 };
const CARD_STYLE = {
    background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.08))",
    border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))",
    borderRadius: "10px",
    display: "flex",
    flexDirection: "column",
    flexShrink: 0,
    gap: "0.35rem",
    padding: "0.55rem 0.75rem",
};

const buttonStyle = (enabled, tone = "neutral") => ({
    alignItems: "center",
    background: tone === "primary" ? (enabled ? "var(--oh-ui-active, #3b82f6)" : "var(--oh-ui-overlay-card, rgba(59,130,246,0.3))") : "none",
    border: tone === "primary" ? "none" : "1px solid rgba(255,255,255,0.14)",
    borderRadius: "8px",
    color: enabled ? "rgba(255,255,255,0.92)" : "rgba(255,255,255,0.4)",
    cursor: enabled ? "pointer" : "not-allowed",
    display: "inline-flex",
    fontFamily: "sans-serif",
    fontSize: "0.74rem",
    fontWeight: 600,
    gap: "0.35rem",
    justifyContent: "center",
    padding: "0.32rem 0.72rem",
});

const fieldStyle = {
    background: "var(--oh-ui-bg, rgba(0,0,0,0.25))",
    border: "1px solid rgba(255,255,255,0.15)",
    borderRadius: "8px",
    boxSizing: "border-box",
    color: "white",
    fontFamily: "sans-serif",
    fontSize: "0.8rem",
    lineHeight: "1.45",
    outline: "none",
    padding: "0.45rem 0.6rem",
    width: "100%",
};

const selectUnitNames = (world) => {
    const names = {};
    for (const unit of Array.isArray(world?.units) ? world.units : []) {
        if (unit && unit.id) names[unit.id] = String(unit.name || unit.id);
    }
    return names;
};

const Toggle = ({ testId, checked, disabled = false, onChange, label, title, warning = "", muted = false }) => (
    <label
        title={title || undefined}
        style={{ alignItems: "flex-start", color: muted ? "rgba(255,255,255,0.5)" : "rgba(255,255,255,0.84)", cursor: disabled ? "not-allowed" : "pointer", display: "flex", fontSize: "0.74rem", gap: "0.42rem", lineHeight: 1.35 }}
    >
        <input
            type="checkbox"
            data-testid={testId}
            checked={checked}
            disabled={disabled}
            onChange={(event) => onChange(event.target.checked)}
            style={{ accentColor: "var(--oh-ui-accent, #60a5fa)", flexShrink: 0, height: "0.95rem", margin: "0.12rem 0 0", width: "0.95rem" }}
        />
        <span style={{ minWidth: 0 }}>
            <span>{label}</span>
            {warning && (
                <span style={{ color: "rgba(253,186,116,0.88)", display: "block", fontSize: "0.68rem", lineHeight: 1.4, marginTop: "0.1rem" }}>{warning}</span>
            )}
        </span>
    </label>
);

const PlanPreview = ({ preview, planToggles, onToggle, disabled }) => (
    <div data-testid="ai-command-plan" data-ai-command-plan-source={preview.source} style={{ background: "rgba(0,0,0,0.18)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "8px", display: "flex", flexDirection: "column", gap: "0.45rem", padding: "0.5rem 0.6rem" }}>
        <div>
            <div style={SMALL_HEADING_STYLE}>Plan</div>
            <div data-no-translate style={{ color: "rgba(255,255,255,0.94)", fontSize: "0.8rem", fontWeight: 700, lineHeight: 1.4, marginTop: "0.12rem", overflowWrap: "anywhere" }}>{preview.title}</div>
        </div>

        {preview.warTargets.length > 0 && (
            <div data-testid="ai-command-war-warning" role="alert" style={{ background: "rgba(239,68,68,0.12)", border: "1px solid rgba(248,113,113,0.45)", borderRadius: "8px", color: "#fecaca", fontSize: "0.76rem", fontWeight: 700, lineHeight: 1.4, overflowWrap: "anywhere", padding: "0.38rem 0.52rem" }}>
                {uiString("Will open war with: {{targets}}", { targets: preview.warTargets.join(", ") })}
            </div>
        )}

        {preview.empty && (
            <div style={{ ...MUTED_STYLE, fontStyle: "italic" }}>This plan has no actions to apply.</div>
        )}

        {preview.groups.map((group) => (
            <div key={group.key} data-ai-command-group={group.key}>
                {group.heading && <div style={SMALL_HEADING_STYLE}>{group.heading}</div>}
                <ul style={{ color: "rgba(255,255,255,0.84)", display: "flex", flexDirection: "column", gap: "0.16rem", fontSize: "0.75rem", lineHeight: 1.45, listStyle: "none", margin: "0.12rem 0 0", padding: 0 }}>
                    {group.lines.map((line, index) => (
                        <li key={`${group.key}:${index}`} data-no-translate style={{ display: "flex", gap: "0.35rem", overflowWrap: "anywhere" }}>
                            <span aria-hidden="true" style={{ color: "rgba(255,255,255,0.35)", flexShrink: 0 }}>{"\u2022"}</span>
                            <span style={{ minWidth: 0 }}>{line}</span>
                        </li>
                    ))}
                </ul>
            </div>
        ))}

        <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", display: "flex", flexDirection: "column", gap: "0.3rem", paddingTop: "0.42rem" }}>
            <div style={SMALL_HEADING_STYLE}>Allow this plan to</div>
            {PLAN_PERMISSION_OPTIONS.map((option) => (
                <Toggle
                    key={option.key}
                    testId={`ai-command-toggle-${option.key}`}
                    checked={planToggles[option.key]}
                    disabled={disabled}
                    onChange={(next) => onToggle(option.key, next)}
                    label={option.label}
                    title={option.hint}
                    warning={option.warning ? "Real cost: treasury, materials and IC are spent at the next tick." : ""}
                />
            ))}
            <Toggle
                testId={`ai-command-toggle-${PLAN_REPLACE_MANUAL_OPTION.key}`}
                checked={planToggles.replaceManual}
                disabled={disabled || !planToggles.troops}
                onChange={(next) => onToggle(PLAN_REPLACE_MANUAL_OPTION.key, next)}
                label={PLAN_REPLACE_MANUAL_OPTION.label}
                title={PLAN_REPLACE_MANUAL_OPTION.hint}
                muted={!planToggles.troops}
            />
        </div>
    </div>
);

const ResultBox = ({ result }) => (
    <div
        data-testid="ai-command-result"
        data-ai-command-result={result.ok ? "applied" : "refused"}
        role={result.ok ? "status" : "alert"}
        style={{
            background: result.ok ? "rgba(34,197,94,0.08)" : "rgba(245,158,11,0.08)",
            border: result.ok ? "1px solid rgba(74,222,128,0.3)" : "1px solid rgba(251,191,36,0.32)",
            borderRadius: "8px",
            color: "rgba(255,255,255,0.86)",
            display: "flex",
            flexDirection: "column",
            gap: "0.3rem",
            padding: "0.45rem 0.55rem",
        }}
    >
        <div style={{ color: result.ok ? "#86efac" : "#fde68a", fontSize: "0.76rem", fontWeight: 700 }}>{result.ok ? "Plan applied" : "Plan not applied"}</div>
        {!result.ok && result.error && <div style={{ fontSize: "0.72rem", lineHeight: 1.45, overflowWrap: "anywhere" }}>{result.error}</div>}
        {result.applied.length > 0 && (
            <div>
                <div style={SMALL_HEADING_STYLE}>Applied</div>
                <ul style={{ display: "flex", flexDirection: "column", gap: "0.14rem", fontSize: "0.74rem", lineHeight: 1.45, listStyle: "none", margin: "0.1rem 0 0", padding: 0 }}>
                    {result.applied.map((entry, index) => (
                        <li key={`applied:${entry.domain}:${index}`} style={{ overflowWrap: "anywhere" }}>
                            <span data-no-translate>{entry.label}</span>
                            {entry.detail ? <span style={{ color: "rgba(255,255,255,0.6)" }}>{` — ${entry.detail}`}</span> : null}
                        </li>
                    ))}
                </ul>
            </div>
        )}
        {result.refused.length > 0 && (
            <div>
                <div style={SMALL_HEADING_STYLE}>Refused</div>
                <ul style={{ display: "flex", flexDirection: "column", gap: "0.14rem", fontSize: "0.74rem", lineHeight: 1.45, listStyle: "none", margin: "0.1rem 0 0", padding: 0 }}>
                    {result.refused.map((entry, index) => (
                        <li key={`refused:${entry.domain}:${index}`} style={{ overflowWrap: "anywhere" }}>
                            <span data-no-translate>{entry.label}</span>
                            <span style={{ color: "rgba(253,186,116,0.9)" }}>{` — ${entry.reason}`}</span>
                        </li>
                    ))}
                </ul>
            </div>
        )}
    </div>
);

// `scrollAsOne`: the Actions panel scrolls as one column (actions.jsx now does
// this on every screen), so the section takes its natural height. A caller
// using the old fixed layout passes false and the section caps and scrolls its
// own body instead so the orders lists below keep their room.
const AiCommand = ({ country, round, gameDate, isOpen, scrollAsOne = false }) => {
    React.useEffect(() => {
        ensureAiCommandStyles();
    }, []);

    const directive = useRuntimeState("world", (world) => playerCommandOf(world).directive, country);
    const delegation = useRuntimeState("world", (world) => delegationOf(world), country);
    const unitNames = useRuntimeState("world", selectUnitNames, country);
    const turnRunning = useTurnRunning(isOpen);
    const isTouch = useTouchPrimary();

    const [open, setOpen] = React.useState(true);
    const [draft, setDraft] = React.useState("");
    const [draftTouched, setDraftTouched] = React.useState(false);
    const [savingDirective, setSavingDirective] = React.useState(false);
    const [directiveError, setDirectiveError] = React.useState("");
    const [delegationBusy, setDelegationBusy] = React.useState(false);
    const [delegationError, setDelegationError] = React.useState("");
    const [message, setMessage] = React.useState("");
    const [asking, setAsking] = React.useState(false);
    const [askError, setAskError] = React.useState("");
    const [answer, setAnswer] = React.useState(null);
    const [planToggles, setPlanToggles] = React.useState(() => initialPlanToggles());
    const [executing, setExecuting] = React.useState(false);
    const [executeError, setExecuteError] = React.useState("");
    const [result, setResult] = React.useState(null);

    const delegationRef = React.useRef(delegation);
    delegationRef.current = delegation;
    const sendAbortRef = React.useRef(null);
    const executeAbortRef = React.useRef(null);
    const sendLockRef = React.useRef(false);
    const executeLockRef = React.useRef(false);

    const lockedNote = "A turn is running. AI Command can be changed once it ends.";

    // The directive textarea follows the saved value until the player types.
    React.useEffect(() => {
        if (!draftTouched) setDraft(directive);
    }, [directive, draftTouched]);

    // While no plan is open, the construction plan permission follows the
    // saved world delegation (the only place it is remembered across sessions).
    React.useEffect(() => {
        if (answer?.plan) return;
        setPlanToggles((current) => {
            const next = normalizePlanToggles({ ...current, construction: Boolean(delegation.construction) });
            return next.construction === current.construction ? current : next;
        });
    }, [delegation.construction, answer?.plan]);

    // A switch to another campaign (or country) clears the last answer/plan.
    React.useEffect(() => {
        setAnswer(null);
        setResult(null);
        setAskError("");
        setExecuteError("");
        setMessage("");
        setDraftTouched(false);
        setDirectiveError("");
        setDelegationError("");
    }, [country]);

    // Leaving the panel while a request is in flight must not update a dead
    // section; the handler's own cancellation is up to its caller, so we keep
    // the request result when it arrives but stop showing a spinner forever.
    React.useEffect(() => {
        if (isOpen) return undefined;
        return () => {
            sendAbortRef.current?.abort?.();
            executeAbortRef.current?.abort?.();
        };
    }, [isOpen]);

    const canSaveDirective = !savingDirective && !turnRunning && !isSimulationBusy() && draft.trim() !== directive;
    const canClearDirective = !savingDirective && !turnRunning && !isSimulationBusy() && (directive !== "" || draft.trim() !== "");
    const canSend = !asking && !executing && !turnRunning && !isSimulationBusy() && message.trim() !== "";
    const canExecute = !executing && !asking && !turnRunning && !isSimulationBusy() && Boolean(answer?.plan);

    const saveDirective = async (text) => {
        if (savingDirective || turnRunning || isSimulationBusy()) {
            if (turnRunning || isSimulationBusy()) setDirectiveError(lockedNote);
            return;
        }
        setSavingDirective(true);
        setDirectiveError("");
        try {
            await mutateWorldState((world) => withPlayerCommand(world, { directive: text }, { date: gameDate, round }));
            const wording = String(text || "").trim();
            logDebugEvent("action", wording ? `AI command directive set: ${wording}` : "AI command directive cleared");
            setDraftTouched(false);
            setDraft(wording);
        } catch (saveError) {
            console.error("Failed to save the AI Command directive:", saveError);
            setDirectiveError("The directive could not be saved. Try again.");
        } finally {
            setSavingDirective(false);
        }
    };

    const updateDelegation = async (key, next) => {
        if (delegationBusy) return;
        if (turnRunning || isSimulationBusy()) {
            setDelegationError(lockedNote);
            return;
        }
        setDelegationBusy(true);
        setDelegationError("");
        try {
            await mutateWorldState((world) => withPlayerCommand(world, { delegation: { [key]: next } }, { date: gameDate, round }));
            logDebugEvent("action", `AI command delegation ${key}: ${next ? "on" : "off"}`);
        } catch (saveError) {
            console.error("Failed to save the AI Command delegation:", saveError);
            setDelegationError("The AI Command settings could not be saved. Try again.");
        } finally {
            setDelegationBusy(false);
        }
    };

    const persistConstructionPermission = async (next) => {
        if (next === Boolean(delegationRef.current?.construction)) return;
        if (turnRunning || isSimulationBusy()) return;
        try {
            await mutateWorldState((world) => withPlayerCommand(world, { delegation: { construction: next } }, { date: gameDate, round }));
        } catch (saveError) {
            console.error("Failed to save the AI Command construction permission:", saveError);
            setDelegationError("The AI Command settings could not be saved. Try again.");
        }
    };

    const updatePlanToggle = (key, next) => {
        if (executing) return;
        setPlanToggles((current) => {
            const updated = { ...current, [key]: next };
            if (key === "troops" && !next) updated.replaceManual = false;
            return normalizePlanToggles(updated);
        });
        if (key === "construction") void persistConstructionPermission(next);
    };

    const sendCommand = async () => {
        const trimmed = message.trim();
        if (!trimmed || asking || executing || sendLockRef.current || executeLockRef.current || turnRunning || isSimulationBusy()) {
            if ((turnRunning || isSimulationBusy()) && trimmed) setAskError(lockedNote);
            return;
        }
        sendLockRef.current = true;
        setAsking(true);
        setAskError("");
        setExecuteError("");
        setResult(null);
        setAnswer(null);
        const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        sendAbortRef.current = controller;
        try {
            const response = await requestStrategicCommand({ message: trimmed, ...(controller ? { signal: controller.signal } : {}) });
            const normalized = normalizeCommandAnswer(response);
            setAnswer(normalized);
            setPlanToggles(initialPlanToggles(delegationRef.current));
            if (normalized.reply) setMessage("");
            logDebugEvent("action", `AI Command ${normalized.mode === "plan" ? "plan" : "advice"} received: ${normalized.source || "unknown"}`);
        } catch (error) {
            if (error?.name !== "AbortError") {
                console.error("Failed to request the strategic command:", error);
                setAskError(error?.message || "The AI Command request failed. Try again.");
            }
        } finally {
            sendLockRef.current = false;
            sendAbortRef.current = null;
            setAsking(false);
        }
    };

    const executePlan = async () => {
        if (!answer?.plan || !canExecute || executeLockRef.current || sendLockRef.current) return;
        executeLockRef.current = true;
        setExecuting(true);
        setExecuteError("");
        setResult(null);
        const permissions = planPermissionsOf(planToggles);
        const replaceManual = replaceManualOf(planToggles);
        const plan = answer.plan;
        const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        executeAbortRef.current = controller;
        try {
            const response = await executeStrategicCommandPlan({ plan, permissions, replaceManual, ...(controller ? { signal: controller.signal } : {}) });
            const outcome = normalizeExecutionResult(response);
            setResult(outcome);
            // The plan has been acted on: keep the reply and the outcome, drop
            // the preview so the same plan cannot be executed twice by accident.
            setAnswer((current) => (current ? { ...current, plan: null, mode: "advice" } : current));
            logDebugEvent("action", `AI Command plan executed: ${outcome.applied.length} applied, ${outcome.refused.length} refused`);
            try {
                await refreshRuntimeState(["world", "game"]);
            } catch (refreshError) {
                console.warn("[ai-command] could not refresh runtime state after executing the plan:", refreshError);
            }
        } catch (error) {
            if (error?.name !== "AbortError") {
                console.error("Failed to execute the strategic command plan:", error);
                setExecuteError(error?.message || "The plan could not be executed. Try again.");
            }
        } finally {
            executeLockRef.current = false;
            executeAbortRef.current = null;
            setExecuting(false);
        }
    };

    const dismiss = () => {
        sendAbortRef.current?.abort?.();
        executeAbortRef.current?.abort?.();
        setAnswer(null);
        setResult(null);
        setAskError("");
        setExecuteError("");
    };

    const handleMessageKeyDown = (event) => {
        const native = event.nativeEvent ?? event;
        const composing = Boolean(native.isComposing || event.isComposing || native.keyCode === 229 || event.keyCode === 229);
        if (event.key === "Enter" && !event.shiftKey && !composing) {
            event.preventDefault();
            void sendCommand();
        } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setMessage("");
        }
    };

    const handleDirectiveKeyDown = (event) => {
        if (isComposerSendKey(event, { touch: isTouch })) {
            event.preventDefault();
            if (canSaveDirective) void saveDirective(draft);
        } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setDraft(directive);
            setDraftTouched(false);
            setDirectiveError("");
        }
    };

    const planPreview = answer?.plan ? buildPlanPreview(answer.plan, { describe: describeStrategicPlan, unitNames }) : null;

    return (
        <section
            data-testid="ai-command"
            aria-label="AI Command"
            style={{
                ...CARD_STYLE,
                // On a phone/touch screen the whole Actions panel scrolls, so the
                // section keeps its natural height. On desktop it may shrink
                // (down to a usable floor) so the orders lists below keep room:
                // its body then scrolls inside the card.
                ...(scrollAsOne ? { flexShrink: 0 } : { flexShrink: 1, maxHeight: "min(26rem, 50vh)", minHeight: "9rem" }),
            }}
        >
            <div style={{ alignItems: "center", display: "flex", gap: "0.5rem" }}>
                <button
                    type="button"
                    className="oh-tap-row"
                    aria-expanded={open}
                    onClick={() => setOpen((value) => !value)}
                    title={open ? "Minimize AI Command" : "Open AI Command"}
                    style={{ alignItems: "center", background: "none", border: "none", color: "rgba(255,255,255,0.9)", cursor: "pointer", display: "flex", flex: 1, fontFamily: "sans-serif", gap: "0.5rem", minWidth: 0, padding: "0.15rem 0", textAlign: "left" }}
                >
                    <Caret open={open} />
                    <span style={{ ...TITLE_STYLE, flexShrink: 0 }}>AI Command</span>
                    {open ? (
                        <span style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.7rem", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Ask, plan, confirm</span>
                    ) : (
                        <span style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.7rem", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{MANUAL_PRECEDENCE_NOTE}</span>
                    )}
                </button>
            </div>

            {open && (
                <div
                    style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.5rem",
                        ...(scrollAsOne ? null : { flex: "1 1 auto", minHeight: 0, overflowY: "auto", paddingRight: "0.15rem", scrollbarWidth: "thin" }),
                    }}
                >
                    <div style={MUTED_STYLE}>
                        Ask a question for advice, or give a direction to get a plan you confirm before anything happens.
                    </div>
                    <div style={{ ...MUTED_STYLE, color: "rgba(255,255,255,0.5)" }}>
                        {MANUAL_PRECEDENCE_NOTE}
                    </div>

                    {/* Standing directive */}
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                        <label htmlFor="ai-command-directive" style={SMALL_HEADING_STYLE}>Standing directive</label>
                        <textarea
                            id="ai-command-directive"
                            data-testid="ai-command-directive"
                            className="actions-composer ai-command-input"
                            aria-label="Standing directive"
                            maxLength={PLAYER_COMMAND_MAX_CHARS}
                            placeholder="General direction for your forces and economy, e.g. 'Take Wellington and hold the coast; build up the economy'"
                            rows={2}
                            value={draft}
                            enterKeyHint="enter"
                            onChange={(event) => {
                                setDraft(event.target.value);
                                setDraftTouched(true);
                                if (directiveError) setDirectiveError("");
                            }}
                            onKeyDown={handleDirectiveKeyDown}
                            style={{ ...fieldStyle, resize: "vertical" }}
                        />
                        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
                            <span style={{ ...MUTED_STYLE, flex: "1 1 10rem", minWidth: 0 }}>
                                A standing direction for delegated skips and plans. It steers the AI; it is not itself an order.
                            </span>
                            {canClearDirective && (
                                <button type="button" className="oh-tap-row" data-testid="ai-command-directive-clear" disabled={!canClearDirective} onClick={() => void saveDirective("")} style={buttonStyle(canClearDirective)}>
                                    Clear
                                </button>
                            )}
                            <button type="button" className="oh-tap-row" data-testid="ai-command-directive-save" disabled={!canSaveDirective} onClick={() => void saveDirective(draft)} style={buttonStyle(canSaveDirective, "primary")}>
                                {savingDirective ? "Saving…" : "Save directive"}
                            </button>
                        </div>
                        {directiveError && <div role="alert" data-testid="ai-command-error" style={ERROR_STYLE}>{directiveError}</div>}
                    </div>

                    {/* Ask or direct */}
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem", borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: "0.45rem" }}>
                        <label htmlFor="ai-command-input" style={SMALL_HEADING_STYLE}>Ask or direct</label>
                        <div style={{ alignItems: "stretch", display: "flex", gap: "0.4rem" }}>
                            <input
                                id="ai-command-input"
                                data-testid="ai-command-input"
                                type="text"
                                aria-label="Ask or direct the AI"
                                placeholder={'Ask or direct, e.g. "What should we build?" or "Build up the economy"'}
                                maxLength={PLAYER_COMMAND_MAX_CHARS}
                                value={message}
                                enterKeyHint="send"
                                onChange={(event) => {
                                    setMessage(event.target.value);
                                    if (askError) setAskError("");
                                }}
                                onKeyDown={handleMessageKeyDown}
                                style={{ ...fieldStyle, flex: 1, minWidth: 0, padding: "0.45rem 0.6rem" }}
                            />
                            <button type="button" className="oh-tap-row" data-testid="ai-command-send" disabled={!canSend} onClick={() => void sendCommand()} style={{ ...buttonStyle(canSend, "primary"), flexShrink: 0 }}>
                                {asking && <Spinner size={13} />}
                                <span>{asking ? "Asking…" : "Send"}</span>
                            </button>
                        </div>
                        {(askError || (turnRunning && message.trim())) && (
                            <div role="alert" data-testid="ai-command-error" style={ERROR_STYLE}>{askError || lockedNote}</div>
                        )}
                    </div>

                    {/* Reply + plan + dismiss */}
                    {answer && (
                        <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem", borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: "0.45rem" }}>
                            <div>
                                <div style={SMALL_HEADING_STYLE}>Reply</div>
                                {answer.reply ? (
                                    <div data-testid="ai-command-reply" data-no-translate style={{ color: "rgba(255,255,255,0.9)", fontSize: "0.8rem", lineHeight: 1.5, marginTop: "0.15rem", overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>
                                        {answer.reply}
                                    </div>
                                ) : (
                                    <div data-testid="ai-command-reply" style={{ ...MUTED_STYLE, fontStyle: "italic", marginTop: "0.15rem" }}>
                                        The AI returned no reply.
                                    </div>
                                )}
                                {answer.source === "fallback" && (
                                    <div role="status" style={{ ...MUTED_STYLE, color: "rgba(253,186,116,0.9)", marginTop: "0.25rem" }}>
                                        {answer.fallbackReason
                                            ? uiString("The AI could not be reached, so this is a ready-made answer: {{reason}}", { reason: answer.fallbackReason })
                                            : "The AI could not be reached, so this is a ready-made answer."}
                                    </div>
                                )}
                            </div>

                            {planPreview && (
                                <PlanPreview preview={planPreview} planToggles={planToggles} onToggle={updatePlanToggle} disabled={executing || turnRunning} />
                            )}

                            {executeError && <div role="alert" data-testid="ai-command-error" style={ERROR_STYLE}>{executeError}</div>}

                            <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.4rem", justifyContent: "flex-end" }}>
                                {answer.plan && (
                                    <button
                                        type="button"
                                        className="oh-tap-row"
                                        data-testid="ai-command-execute"
                                        disabled={!canExecute || (planPreview ? planPreview.empty : false)}
                                        onClick={() => void executePlan()}
                                        title={planPreview?.empty ? "This plan has no actions to apply." : "Apply the checked parts of this plan to the world"}
                                        style={{ ...buttonStyle(canExecute && !(planPreview ? planPreview.empty : false), "primary"), marginRight: "auto" }}
                                    >
                                        {executing && <Spinner size={13} />}
                                        <span>{executing ? "Executing…" : "Execute plan"}</span>
                                    </button>
                                )}
                                <button type="button" className="oh-tap-row" data-testid="ai-command-dismiss" onClick={dismiss} style={buttonStyle(true)}>
                                    Dismiss
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Applied / refused outcome */}
                    {result && <ResultBox result={result} />}

                    {/* Standing delegation */}
                    <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", display: "flex", flexDirection: "column", gap: "0.3rem", paddingTop: "0.45rem" }}>
                        <div style={SMALL_HEADING_STYLE}>Standing delegation on time skips</div>
                        {DELEGATION_OPTIONS.map((option) => {
                            const locked = option.requires === "troops" && !delegation.troops;
                            return (
                                <Toggle
                                    key={option.key}
                                    testId={`ai-command-delegate-${option.key}`}
                                    checked={Boolean(delegation[option.key])}
                                    disabled={delegationBusy || turnRunning || locked}
                                    onChange={(next) => void updateDelegation(option.key, next)}
                                    label={option.label}
                                    title={locked ? "Turn on 'Let AI order my un-ordered formations on skips' first." : undefined}
                                    muted={locked}
                                />
                            );
                        })}
                        <div style={{ ...MUTED_STYLE, color: "rgba(255,255,255,0.48)" }}>
                            {DELEGATION_CONSTRUCTION_NOTE}
                        </div>
                        {delegationError && <div role="alert" data-testid="ai-command-error" style={ERROR_STYLE}>{delegationError}</div>}
                        {turnRunning && <div style={MUTED_STYLE}>{lockedNote}</div>}
                    </div>
                </div>
            )}
        </section>
    );
};

export { AiCommand };
export default AiCommand;
