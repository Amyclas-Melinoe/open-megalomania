/*!
 * Open Megalomania — Workshop Economy panel , 2026-12-30. AGPL-3.0-or-later; see LICENSE.
 */

// Attach, replace or remove the scenario's own economy definition (the
// `economyDefinition` a map carries into world.economyDefinition), and show the
// token types map features can bind to as economy sites (economySites.js).
// The definition is scenario data: it is validated with the engine's own
// normalizer before it is kept, so a bad paste fails here rather than in play.

import { useMemo, useState } from "react";
import Panel from "./Panel.jsx";
import { inputStyle, pillButton, sectionLabel } from "./editorStyles.js";
import { normalizeEconomyDefinition } from "../engine/economy/definitions.js";
import { normalizeEconomySiteInput, tokenTypesForEditor } from "./economySites.js";

const EconomyPanel = ({ economyDefinition = null, onEconomyDefinitionChange, features = [], onClose }) => {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const { types, error: definitionError } = useMemo(() => tokenTypesForEditor(economyDefinition), [economyDefinition]);
  const attached = Boolean(economyDefinition);

  // A site counts as bound when its feature names an existing type and sits on
  // a region; an unknown type or a feature in the sea never becomes a token.
  const siteCount = useMemo(() => {
    const byId = new Map(types.map((type) => [type.id, type]));
    return (Array.isArray(features) ? features : []).filter((feature) => {
      const site = feature?.economySite;
      if (!site || typeof site !== "object" || Array.isArray(site)) return false;
      const type = byId.get(String(site.type || ""));
      if (!type || !String(feature.regionId || "").trim()) return false;
      return Boolean(normalizeEconomySiteInput(site, { type }));
    }).length;
  }, [features, types]);

  const attach = () => {
    setError("");
    if (!text.trim()) {
      setError("Paste an economy definition as JSON first.");
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (parseError) {
      setError(`That is not valid JSON: ${parseError instanceof Error ? parseError.message : String(parseError)}`);
      return;
    }
    try {
      const normalized = normalizeEconomyDefinition(parsed);
      onEconomyDefinitionChange?.(normalized);
      setText("");
    } catch (validationError) {
      setError(validationError instanceof Error ? validationError.message : String(validationError));
    }
  };

  const remove = () => {
    setError("");
    onEconomyDefinitionChange?.(null);
  };

  return (
    <Panel
      title="Economy"
      icon="economy"
      onClose={onClose}
      width={340}
      footer={
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 12 }}>
          <span style={{ color: "rgba(255,255,255,0.5)" }}>
            {attached ? "Economy definition attached" : "No economy definition attached"}
          </span>
          {attached && (
            <button type="button" onClick={remove} style={{ ...pillButton(false), color: "#f87171" }}>
              Remove
            </button>
          )}
        </div>
      }
    >
      {attached ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ fontSize: 12.5, lineHeight: 1.4 }}>
            <strong data-no-translate>{economyDefinition.label || economyDefinition.id || "Economy"}</strong>
            {economyDefinition.id && (
              <span data-no-translate style={{ color: "rgba(255,255,255,0.55)" }}> · {economyDefinition.id}</span>
            )}
          </div>
          {definitionError ? (
            <div style={{ fontSize: 11.5, lineHeight: 1.45, color: "#f87171" }}>{definitionError}</div>
          ) : (
            <>
              <div style={{ fontSize: 11.5, color: "rgba(255,255,255,0.65)" }}>
                Bound economy sites: {siteCount}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={sectionLabel}>Token types</span>
                {types.length === 0 ? (
                  <div style={{ fontSize: 11.5, color: "rgba(255,255,255,0.5)" }}>
                    This economy definition declares no token types.
                  </div>
                ) : (
                  types.map((type) => (
                    <div
                      key={type.id}
                      style={{
                        padding: "6px 8px",
                        borderRadius: 8,
                        background: "rgba(255,255,255,0.04)",
                        border: "1px solid rgba(255,255,255,0.08)",
                        display: "grid",
                        gap: 2,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: 12.5, fontWeight: 700 }}>
                        <span data-no-translate>{type.label || type.id}</span>
                        <span data-no-translate style={{ fontSize: 10.5, fontWeight: 600, color: "rgba(255,255,255,0.55)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                          {type.role}
                        </span>
                      </div>
                      <div data-no-translate style={{ fontSize: 10.5, color: "rgba(255,255,255,0.55)" }}>
                        <span>{type.output ? `→ ${type.output}` : "—"}</span>
                        {Array.isArray(type.inputs) && type.inputs.length > 0 && (
                          <span>
                            {" · "}
                            {type.inputs.map((input) => `${input.resource} ${input.perCapacity}`).join(", ")}
                          </span>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      ) : (
        <div style={{ fontSize: 12, lineHeight: 1.45, color: "rgba(255,255,255,0.65)" }}>
          No economy definition attached yet. Paste one below so this map's features can bind to its token types.
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 6, paddingTop: 4 }}>
        <span style={sectionLabel}>{attached ? "Replace economy definition" : "Attach economy definition"}</span>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={9}
          spellCheck={false}
          placeholder="Paste an economy definition as JSON"
          style={{ ...inputStyle, padding: "7px 8px", resize: "vertical", fontFamily: "monospace", fontSize: 11.5, lineHeight: 1.4 }}
        />
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={attach}
            disabled={!text.trim()}
            style={{ ...pillButton(true), opacity: text.trim() ? 1 : 0.5 }}
          >
            Attach economy
          </button>
          <span style={{ fontSize: 11, lineHeight: 1.4, color: "rgba(255,255,255,0.5)" }}>
            Checked against the game's economy rules before it is kept on this map.
          </span>
        </div>
        {error && <div style={{ fontSize: 11.5, lineHeight: 1.45, color: "#f87171" }}>{error}</div>}
      </div>

      <div style={{ fontSize: 11, lineHeight: 1.45, color: "rgba(255,255,255,0.5)" }}>
        Economy definitions are scenario-specific: these token types are the ones this scenario's definition declares, and every map feature bound to a site becomes a token on export.
      </div>
    </Panel>
  );
};

export default EconomyPanel;
