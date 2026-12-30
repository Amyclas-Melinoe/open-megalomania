/*!
 * Open Historia Map Editor
 * Copyright (c) 2026 Nicholas Krol - AGPL-3.0-or-later (see LICENSE).
 */

// Inline editor for a map feature that is not a city (mapFeatures.js): what it
// is, who holds it, its state, and a note the AI reads. Anchored where the map
// was clicked, like the city popup beside it.

import { useEffect, useRef, useState } from "react";
import { panelSurface, inputStyle, pillButton } from "./editorStyles.js";
import { MAP_FEATURE_KINDS, MAP_FEATURE_STATUSES } from "./mapFeatures.js";
import { defaultEconomySiteForType, markerKindForTokenType, normalizeEconomySiteInput } from "./economySites.js";

const STATUS_LABELS = {
  planned: "Planned",
  under_construction: "Under construction",
  active: "Active",
  damaged: "Damaged",
  inactive: "Inactive",
  abandoned: "Abandoned",
  destroyed: "Destroyed",
};

const MarkerPopup = ({
  feature,
  x,
  y,
  isNew,
  polities = [],
  onChange,
  onDelete,
  onClose,
  tokenTypes = [],
  hasEconomyDefinition = false,
  regionLabel = "",
  regions = [],
}) => {
  const nameRef = useRef(null);
  const kind = String(feature?.kind || "landmark");
  const listed = MAP_FEATURE_KINDS.some((entry) => entry.id === kind);
  const [customKind, setCustomKind] = useState(!listed);

  useEffect(() => {
    if (!nameRef.current) return;
    nameRef.current.focus();
    if (isNew) nameRef.current.select();
  }, [isNew]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!feature) return null;
  const left = Math.max(8, Math.min(x - 20, (window.innerWidth || 1200) - 298));
  // The Economy site section makes this popup taller than the 360px the old
  // clamp assumed; keep it on screen and let it scroll when the viewport is short.
  const top = Math.max(8, Math.min(y + 14, (window.innerHeight || 800) - 500));
  const owner = feature.owner || "";
  const site = feature.economySite && typeof feature.economySite === "object" && !Array.isArray(feature.economySite)
    ? feature.economySite
    : null;
  const siteType = site ? tokenTypes.find((entry) => entry.id === site.type) || null : null;
  const siteIsSource = String(siteType?.role || "").toLowerCase() === "source";
  const regionId = String(feature.regionId || "");
  const regionName = regionLabel || regions.find((entry) => entry.id === regionId)?.name || "";

  // Store a site binding cleaned against the selected token type. A bare
  // landmark takes the type's marker kind so the map icon matches what the
  // site does; a kind the author chose (or one this site set before) follows
  // the new type instead.
  const setEconomySite = (next) => {
    if (!next) {
      onChange({ economySite: undefined });
      return;
    }
    const type = tokenTypes.find((entry) => entry.id === next.type) || null;
    if (!type) return;
    const normalized = normalizeEconomySiteInput(next, { type });
    if (!normalized) return;
    const patch = { economySite: normalized };
    const previousKind = siteType ? markerKindForTokenType(siteType) : null;
    if (!kind || kind === "landmark" || (previousKind && kind === previousKind)) {
      patch.kind = markerKindForTokenType(type);
    }
    onChange(patch);
  };
  const pickSiteType = (typeId) => {
    if (!typeId) {
      setEconomySite(null);
      return;
    }
    const type = tokenTypes.find((entry) => entry.id === typeId) || null;
    if (!type) return;
    const next = site ? { ...site, type: type.id } : defaultEconomySiteForType(type);
    if (!next) return;
    // Changing type keeps capacity and an existing reserve; a source picked
    // fresh (or from a building) starts with the usual 100.
    if (String(type.role).toLowerCase() === "source" && next.reserve === undefined) next.reserve = 100;
    setEconomySite(next);
  };
  const changeSiteNumber = (field, raw, min) => {
    if (raw === "") return;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < min) return;
    setEconomySite({ ...site, [field]: value });
  };

  return (
    <div
      style={{
        ...panelSurface,
        position: "fixed",
        left,
        top,
        zIndex: 45,
        width: 280,
        maxHeight: `calc(100vh - ${top}px - 8px)`,
        overflowY: "auto",
        padding: 10,
        display: "flex",
        flexDirection: "column",
        gap: 8,
        fontSize: 12,
      }}
    >
      <input
        ref={nameRef}
        value={feature.name || ""}
        onChange={(e) => onChange({ name: e.target.value })}
        onKeyDown={(e) => { if (e.key === "Enter") onClose(); }}
        placeholder="Feature name"
        style={{ ...inputStyle, padding: "6px 8px", fontSize: 13, fontWeight: 600 }}
      />

      <label style={{ display: "grid", gap: 4, color: "rgba(255,255,255,0.7)" }}>
        <span style={{ fontSize: 10.5, fontWeight: 700 }}>Type</span>
        <select
          value={customKind ? "__other" : kind}
          onChange={(e) => {
            if (e.target.value === "__other") {
              setCustomKind(true);
              return;
            }
            setCustomKind(false);
            onChange({ kind: e.target.value });
          }}
          style={{ ...inputStyle, padding: "5px 6px" }}
        >
          {MAP_FEATURE_KINDS.map((entry) => (
            <option key={entry.id} value={entry.id}>{entry.label}</option>
          ))}
          <option value="__other">Other…</option>
        </select>
        {customKind && (
          <input
            value={listed ? "" : kind}
            onChange={(e) => onChange({ kind: e.target.value.toLowerCase() })}
            placeholder="shipyard, missile silo, monastery…"
            style={{ ...inputStyle, padding: "5px 7px" }}
          />
        )}
      </label>

      <label style={{ display: "grid", gap: 4, color: "rgba(255,255,255,0.7)" }}>
        <span style={{ fontSize: 10.5, fontWeight: 700 }}>Held by</span>
        <select
          value={owner}
          onChange={(e) => onChange({ owner: e.target.value || null })}
          style={{ ...inputStyle, padding: "5px 6px" }}
        >
          <option value="">No one</option>
          {[...new Set([...polities.map((row) => row.key), ...(owner ? [owner] : [])])].map((key) => (
            <option key={key} value={key}>{polities.find((row) => row.key === key)?.name || key}</option>
          ))}
        </select>
      </label>

      <label style={{ display: "grid", gap: 4, color: "rgba(255,255,255,0.7)" }}>
        <span style={{ fontSize: 10.5, fontWeight: 700 }}>State</span>
        <select
          value={feature.status || "active"}
          onChange={(e) => onChange({ status: e.target.value })}
          style={{ ...inputStyle, padding: "5px 6px" }}
        >
          {MAP_FEATURE_STATUSES.map((status) => (
            <option key={status} value={status}>{STATUS_LABELS[status] || status}</option>
          ))}
        </select>
      </label>

      <label style={{ display: "grid", gap: 4, color: "rgba(255,255,255,0.7)" }}>
        <span style={{ fontSize: 10.5, fontWeight: 700 }}>Note (the AI reads it)</span>
        <textarea
          value={feature.note || ""}
          onChange={(e) => onChange({ note: e.target.value })}
          rows={3}
          placeholder="The fleet's northern anchorage; nuclear submarines."
          style={{ ...inputStyle, padding: "5px 7px", resize: "vertical", fontFamily: "inherit", fontSize: 12 }}
        />
      </label>

      <div style={{ display: "grid", gap: 6, paddingTop: 8, borderTop: "1px solid rgba(255,255,255,0.08)" }}>
        <span style={{ fontSize: 10.5, fontWeight: 700, color: "rgba(255,255,255,0.7)" }}>Economy site</span>
        {!hasEconomyDefinition ? (
          <div style={{ fontSize: 11, lineHeight: 1.4, color: "rgba(255,255,255,0.55)" }}>
            This scenario has no economy definition. Attach one in the Economy panel to bind this place as a site.
          </div>
        ) : (
          <>
            <select
              value={site?.type || ""}
              onChange={(e) => pickSiteType(e.target.value)}
              style={{ ...inputStyle, padding: "5px 6px" }}
            >
              <option value="">No economy site</option>
              {tokenTypes.map((entry) => (
                <option key={entry.id} value={entry.id} data-no-translate>{entry.label || entry.id}</option>
              ))}
              {site && !siteType && <option value={site.type} data-no-translate>{site.type}</option>}
            </select>
            {site && (
              <>
                {!siteType && (
                  <div style={{ fontSize: 11, lineHeight: 1.4, color: "#f87171" }}>
                    This site's token type is not in the scenario's economy definition. Pick a type that is, or attach the definition it came from.
                  </div>
                )}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                  <label style={{ display: "grid", gap: 3, color: "rgba(255,255,255,0.7)" }}>
                    <span style={{ fontSize: 10.5, fontWeight: 700 }}>Capacity</span>
                    <input
                      type="number"
                      min="0.1"
                      step="1"
                      value={site.capacity ?? ""}
                      onChange={(e) => changeSiteNumber("capacity", e.target.value, 0.1)}
                      style={{ ...inputStyle, padding: "5px 6px" }}
                    />
                  </label>
                  {siteIsSource && (
                    <label style={{ display: "grid", gap: 3, color: "rgba(255,255,255,0.7)" }}>
                      <span style={{ fontSize: 10.5, fontWeight: 700 }}>Reserve</span>
                      <input
                        type="number"
                        min="0"
                        step="10"
                        value={site.reserve ?? ""}
                        onChange={(e) => changeSiteNumber("reserve", e.target.value, 0)}
                        style={{ ...inputStyle, padding: "5px 6px" }}
                      />
                    </label>
                  )}
                </div>
                <label style={{ display: "grid", gap: 3, color: "rgba(255,255,255,0.7)" }}>
                  <span style={{ fontSize: 10.5, fontWeight: 700 }}>Region</span>
                  {regions.length > 0 ? (
                    <>
                      <input
                        list="marker-region-options"
                        value={regionId}
                        onChange={(e) => onChange({ regionId: e.target.value || null })}
                        placeholder="Region id"
                        style={{ ...inputStyle, padding: "5px 6px" }}
                      />
                      <datalist id="marker-region-options">
                        {regions.map((entry) => (
                          <option key={entry.id} value={entry.id}>{entry.name || entry.id}</option>
                        ))}
                      </datalist>
                    </>
                  ) : (
                    <div style={{ fontSize: 11, color: regionId ? "rgba(255,255,255,0.75)" : "rgba(255,255,255,0.45)" }}>
                      {regionId ? <span data-no-translate>{regionName || regionId}</span> : "No region"}
                    </div>
                  )}
                  {!regionId && (
                    <span style={{ fontSize: 10.5, lineHeight: 1.35, color: "#f87171" }}>
                      No region yet: place this feature on a region so its site can be exported.
                    </span>
                  )}
                </label>
                <div style={{ fontSize: 10.5, lineHeight: 1.35, color: "rgba(255,255,255,0.5)" }}>
                  Resource nodes follow the land; buildings stay with the holder.
                </div>
              </>
            )}
          </>
        )}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
        <button onClick={onDelete} style={{ ...pillButton(false), color: "#f87171" }}>
          Delete
        </button>
        <button onClick={onClose} style={{ ...pillButton(true) }}>
          Done
        </button>
      </div>
    </div>
  );
};

export default MarkerPopup;
