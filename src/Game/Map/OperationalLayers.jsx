/*! Open Megalomania — fork: operational map overlay layers (ZoC, engagements, key settlements, capture targets), 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Draws the operational overlay the fronts-off land war needs to be readable:
// ground zones of control round each land manoeuvre formation, engagement
// zones and contact markers, key settlements (controller colour, sovereign pip,
// contested halo, capture progress) and — while a Capture order is being
// targeted — every capturable site (economy sites and ports). Ports and
// airfields covered by an allied logistics grant get an access ring and label.
// Geometry comes from operationalMapFeatures.js; this file only adds ownership
// colours and MapLibre layers.
//
// It reads the world the units controller has adopted (getWorldSnapshot +
// subscribeUnits) so the rings follow a time skip, and it takes its
// key-settlement visibility from the Supply drawer's switch (localStorage
// "oh:supply-overlay" plus the "oh:supply-overlay" window event; on by
// default). While the Capture target mode is armed (interaction mode
// "unit-capture") the key settlements and capturable sites are shown whatever
// the switch says, so there is always something to click. Nothing here writes
// the world.
//
// When fronts (battlefields) are on for this game, none of this is drawn: the
// War Room shows that war instead.
//
// Stable layer ids (for tests and evidence), bottom -> top:
//   operational-zoc-fill, operational-zoc-line,
//   operational-engagement-fill, operational-engagement-zone,
//   operational-contact-points, operational-contact-labels,
//   operational-settlements, operational-settlement-sovereign,
//   operational-contested-halos, operational-settlement-labels,
//   operational-capturable-sites, operational-capturable-labels,
//   operational-capture-rings, operational-capture-progress,
//   operational-capture-labels,
//   operational-access-badges, operational-access-labels
// Source ids: operational-zoc-source, operational-engage-source,
//             operational-settlement-source, operational-site-source,
//             operational-capture-source, operational-access-source.

import React, { useEffect, useMemo, useState } from "react";
import { Layer, Source, useMap } from "react-map-gl/maplibre";
import { getNationColors } from "../../runtime/assets.js";
import { useActiveFeatures } from "../../runtime/gameFeatures.js";
import { frontsOn } from "../AI/frontsGate.js";
import { getInteractionMode, getWorldSnapshot, startUnitsSync, subscribeUnits } from "./unitsController.js";
import { useWorldState } from "./useWorldState.js";
import { createOwnerRgbResolver, ownerDisplayCss } from "./ownerColors.js";
import { operationalOverlayFeatures } from "./operationalMapFeatures.js";

const OVERLAY_STORAGE_KEY = "oh:supply-overlay";
const OVERLAY_EVENT = "oh:supply-overlay";
const UNOWNED_COLOR = "rgb(148, 163, 184)";
const EMPTY_FEATURE_COLLECTION = { type: "FeatureCollection", features: [] };

// Key settlements are on unless the player switched the supply overlay off.
const readOverlayVisible = () => {
  try {
    return localStorage.getItem(OVERLAY_STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
};

// Zoom-dependent marker sizes. The zoom interpolation stays OUTERMOST: MapLibre
// rejects an interpolate nested inside a case and drops the whole layer.
const SETTLEMENT_RADIUS = [
  "interpolate", ["linear"], ["zoom"],
  2, ["case", ["==", ["get", "administrative"], true], 4.4, 3.2],
  8, ["case", ["==", ["get", "administrative"], true], 7, 5],
  12, ["case", ["==", ["get", "administrative"], true], 9.5, 6.8],
];
// The sovereign pip inside a key settlement held by someone else: a small dot
// in the nominal owner's colour, so controller and sovereign read at once.
const SOVEREIGN_PIP_RADIUS = ["interpolate", ["linear"], ["zoom"], 2, 1.5, 8, 2.6, 12, 3.4];
// A ring around a contested key settlement (its region's keys are split).
const CONTESTED_HALO_RADIUS = ["interpolate", ["linear"], ["zoom"], 2, 6.4, 8, 10.2, 12, 13.6];
// Ordinary capturable sites are a little smaller than key settlements.
const SITE_RADIUS = ["interpolate", ["linear"], ["zoom"], 2, 3.2, 7, 4.4, 12, 5.2];
// Capture progress: a ring round the site and a filled disc that grows with
// the job's fraction. Simple arithmetic (no nested interpolate) so MapLibre
// never drops the layer.
const CAPTURE_RING_RADIUS = ["interpolate", ["linear"], ["zoom"], 2, 8, 8, 12, 12, 16];
const CAPTURE_DISC_RADIUS = ["+", 2, ["*", 10, ["get", "captureProgress"]]];
const ACCESS_RING_RADIUS = ["interpolate", ["linear"], ["zoom"], 2, 6.4, 8, 9.4, 12, 11.4];
const CONTACT_RADIUS = ["interpolate", ["linear"], ["zoom"], 2, 4.5, 8, 8, 13, 11];

const inContactColor = ["case", ["==", ["get", "inContact"], true], "#f87171", ["get", "rgb"]];
const inContactFillOpacity = ["case", ["==", ["get", "inContact"], true], 0.08, 0.035];
const inContactLineOpacity = ["case", ["==", ["get", "inContact"], true], 0.85, 0.4];
const inContactLineWidth = ["case", ["==", ["get", "inContact"], true], 1.8, 1.1];

const settlementStrokeColor = [
  "case",
  ["==", ["get", "contested"], true], "#fbbf24",
  "#ffffff",
];
const settlementStrokeWidth = ["case", ["==", ["get", "contested"], true], 2.4, 1.6];

const OperationalLayers = () => {
  const { current: map } = useMap();
  const [colorMap, setColorMap] = useState({});
  const [world, setWorld] = useState(() => {
    try {
      return getWorldSnapshot() ?? null;
    } catch {
      return null;
    }
  });
  const [mode, setMode] = useState(() => {
    try {
      return getInteractionMode();
    } catch {
      return { kind: "idle" };
    }
  });
  // A counter so a world updated in place still refreshes the feature memo.
  const [worldTick, setWorldTick] = useState(0);
  const [showSettlements, setShowSettlements] = useState(readOverlayVisible);
  // While the Capture order is picking its target, every capturable site and
  // key settlement is drawn, whatever the Supply overlay switch says.
  const captureMode = mode?.kind === "unit-capture";

  // The polity label layer is added by the boundary worker once the map is up.
  // A layer declared before then must not name it as beforeId, or MapLibre
  // refuses the layer; once the labels exist the layers are moved under them
  // (the same pattern as Units.jsx).
  const [labelsReady, setLabelsReady] = useState(false);
  useEffect(() => {
    const mapInstance = map?.getMap?.() ?? map;
    if (!mapInstance?.on) return undefined;
    const check = () => {
      try {
        setLabelsReady(Boolean(mapInstance.style && mapInstance.getLayer?.("country-curved-labels")));
      } catch {
        setLabelsReady(false);
      }
    };
    check();
    mapInstance.on("styledata", check);
    return () => mapInstance.off?.("styledata", check);
  }, [map]);
  const labelBeforeId = labelsReady ? "country-curved-labels" : undefined;

  // Owner colours, resolved the way the map's territory and counters are.
  const { polityOverrides } = useWorldState();
  const resolveOwnerRgb = useMemo(
    () => createOwnerRgbResolver(colorMap, polityOverrides),
    [colorMap, polityOverrides],
  );
  useEffect(() => {
    let cancelled = false;
    let colorGeneration = 0;
    const refreshColors = () => {
      const generation = ++colorGeneration;
      getNationColors()
        .then((next) => {
          if (cancelled || generation !== colorGeneration) return;
          setColorMap(next || {});
        })
        .catch((error) => console.error("Failed to load colors for the operational overlay:", error));
    };
    refreshColors();
    const onColorsUpdated = () => refreshColors();
    const onActiveGameChanged = () => refreshColors();
    window.addEventListener("oh:colors-updated", onColorsUpdated);
    window.addEventListener("oh:active-game-changed", onActiveGameChanged);
    return () => {
      cancelled = true;
      window.removeEventListener("oh:colors-updated", onColorsUpdated);
      window.removeEventListener("oh:active-game-changed", onActiveGameChanged);
    };
  }, []);

  // The map's world: the units controller's adopted snapshot, refreshed on
  // every emit (bootstrap, oh:world-updated, a player order's commit, an
  // interaction-mode change such as arming Capture).
  useEffect(() => {
    const sync = () => {
      try {
        setWorld(getWorldSnapshot() ?? null);
        setMode(getInteractionMode());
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

  // The Supply drawer's overlay switch (and a storage change from another tab).
  useEffect(() => {
    const onOverlay = (event) => {
      const detail = event?.detail;
      if (detail && typeof detail.visible === "boolean") {
        setShowSettlements(detail.visible);
        return;
      }
      setShowSettlements(readOverlayVisible());
    };
    const onStorage = (event) => {
      if (event?.key === OVERLAY_STORAGE_KEY) setShowSettlements(readOverlayVisible());
    };
    window.addEventListener(OVERLAY_EVENT, onOverlay);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(OVERLAY_EVENT, onOverlay);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // Re-render when the game's features change, so switching battlefields on or
  // off adds or removes the overlay at once.
  useActiveFeatures();
  const battlefieldsOn = frontsOn();

  const overlay = useMemo(() => {
    const base = operationalOverlayFeatures(world, {
      showSettlements: showSettlements || captureMode,
      showSites: true,
    });
    // Outside the Capture target mode only sites with an active job are drawn
    // (so a capture in progress stays readable on the map); while targeting,
    // every capturable site is shown and clickable.
    const sites = {
      ...base.sites,
      features: captureMode
        ? base.sites.features
        : base.sites.features.filter((feature) => feature.properties.capturing === true),
    };
    const colorByOwner = (collection, ownerOfFeature, extra = null) => ({
      ...collection,
      features: collection.features.map((feature) => {
        const owner = ownerOfFeature(feature);
        return {
          ...feature,
          properties: {
            ...feature.properties,
            rgb: ownerDisplayCss(resolveOwnerRgb, owner, UNOWNED_COLOR),
            ...(extra ? extra(feature) : null),
          },
        };
      }),
    });
    return {
      zoc: colorByOwner(base.zoc, (feature) => feature.properties.controller || feature.properties.owner || feature.properties.ownerCode || ""),
      engagements: base.engagements ?? EMPTY_FEATURE_COLLECTION,
      settlements: colorByOwner(
        base.settlements,
        (feature) => feature.properties.controller || feature.properties.ownerCode || "",
        (feature) => ({
          sovereignRgb: ownerDisplayCss(resolveOwnerRgb, feature.properties.sovereign || "", UNOWNED_COLOR),
        }),
      ),
      sites: colorByOwner(sites, (feature) => feature.properties.controller || feature.properties.ownerCode || ""),
      captures: colorByOwner(base.captures, (feature) => feature.properties.captor || feature.properties.controller || ""),
      access: colorByOwner(base.access, (feature) => feature.properties.controller || feature.properties.ownerCode || ""),
    };
  }, [world, worldTick, showSettlements, captureMode, resolveOwnerRgb]);

  // Battlefields on: the War Room owns the war, nothing of this draws.
  if (battlefieldsOn || !world) return null;

  return (
    <>
      {/* Zones of control, under the counters themselves (MapScene mounts this
          before Units). Owner colours, red while the formation is in contact. */}
      <Source id="operational-zoc-source" type="geojson" data={overlay.zoc}>
        <Layer
          id="operational-zoc-fill"
          beforeId={labelBeforeId}
          type="fill"
          minzoom={2}
          paint={{
            "fill-color": inContactColor,
            "fill-opacity": inContactFillOpacity,
          }}
        />
        <Layer
          id="operational-zoc-line"
          beforeId={labelBeforeId}
          type="line"
          minzoom={2}
          layout={{ "line-join": "round", "line-cap": "round" }}
          paint={{
            "line-color": inContactColor,
            "line-opacity": inContactLineOpacity,
            "line-width": inContactLineWidth,
          }}
        />
      </Source>

      {/* Engagement zones (a filled, dashed ring round the contact) and the
          contact marker with its escalation label. */}
      <Source id="operational-engage-source" type="geojson" data={overlay.engagements}>
        <Layer
          id="operational-engagement-fill"
          beforeId={labelBeforeId}
          type="fill"
          filter={["==", ["get", "kind"], "zone"]}
          paint={{
            "fill-color": "#f87171",
            "fill-opacity": 0.055,
          }}
        />
        <Layer
          id="operational-engagement-zone"
          beforeId={labelBeforeId}
          type="line"
          filter={["==", ["get", "kind"], "zone"]}
          paint={{
            "line-color": "#f87171",
            "line-opacity": 0.7,
            "line-width": 1.5,
            "line-dasharray": [3, 2],
          }}
        />
        <Layer
          id="operational-contact-points"
          beforeId={labelBeforeId}
          type="circle"
          filter={["==", ["get", "kind"], "contact"]}
          paint={{
            "circle-radius": CONTACT_RADIUS,
            "circle-color": "#ef4444",
            "circle-opacity": 0.95,
            "circle-stroke-width": 2,
            "circle-stroke-color": "#ffffff",
            "circle-stroke-opacity": 0.95,
          }}
        />
        <Layer
          id="operational-contact-labels"
          beforeId={labelBeforeId}
          type="symbol"
          filter={["==", ["get", "kind"], "contact"]}
          layout={{
            "symbol-sort-key": ["get", "memberCount"],
            "text-field": ["get", "label"],
            "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 3, 9.5, 8, 11.5, 12, 13],
            "text-offset": [0, 1.25],
            "text-anchor": "top",
            "text-allow-overlap": true,
            "text-ignore-placement": true,
          }}
          paint={{
            "text-color": "#fecaca",
            "text-halo-color": "rgba(0,0,0,0.88)",
            "text-halo-width": 1.5,
          }}
        />
      </Source>

      {/* Key settlements, coloured by the power that controls them. A held
          settlement of a different sovereign carries a sovereign-coloured pip
          in its middle; a contested region's keys carry an amber halo. The
          Supply drawer's overlay switch hides markers and labels (unless the
          Capture target mode is armed). */}
      <Source id="operational-settlement-source" type="geojson" data={overlay.settlements}>
        <Layer
          id="operational-settlements"
          beforeId={labelBeforeId}
          type="circle"
          paint={{
            "circle-radius": SETTLEMENT_RADIUS,
            "circle-color": ["get", "rgb"],
            "circle-opacity": 0.95,
            "circle-stroke-width": settlementStrokeWidth,
            "circle-stroke-color": settlementStrokeColor,
            "circle-stroke-opacity": 0.9,
          }}
        />
        <Layer
          id="operational-settlement-sovereign"
          beforeId={labelBeforeId}
          type="circle"
          filter={["==", ["get", "foreignControl"], true]}
          paint={{
            "circle-radius": SOVEREIGN_PIP_RADIUS,
            "circle-color": ["get", "sovereignRgb"],
            "circle-opacity": 1,
            "circle-stroke-width": 1,
            "circle-stroke-color": "#ffffff",
            "circle-stroke-opacity": 0.9,
          }}
        />
        <Layer
          id="operational-contested-halos"
          beforeId={labelBeforeId}
          type="circle"
          filter={["==", ["get", "contested"], true]}
          paint={{
            "circle-radius": CONTESTED_HALO_RADIUS,
            "circle-color": "rgba(251,191,36,0.08)",
            "circle-opacity": 1,
            "circle-stroke-width": 1.4,
            "circle-stroke-color": "#fbbf24",
            "circle-stroke-opacity": 0.9,
          }}
        />
        <Layer
          id="operational-settlement-labels"
          beforeId={labelBeforeId}
          type="symbol"
          layout={{
            "symbol-sort-key": ["case", ["==", ["get", "administrative"], true], 0, 1],
            "text-field": ["get", "name"],
            "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 3, 9.5, 8, 11.5, 12, 13],
            "text-offset": [0, 1.1],
            "text-anchor": "top",
            "text-allow-overlap": false,
            "text-ignore-placement": false,
            "text-padding": 2,
            "text-max-width": 8,
          }}
          paint={{
            "text-color": "#ffffff",
            "text-halo-color": "rgba(0,0,0,0.88)",
            "text-halo-width": 1.3,
          }}
        />
      </Source>

      {/* Ordinary capturable sites (economy sites and ports). Outside the
          Capture target mode only sites with an active job are in the source;
          while targeting, every site is drawn and can be clicked. */}
      <Source id="operational-site-source" type="geojson" data={overlay.sites}>
        <Layer
          id="operational-capturable-sites"
          beforeId={labelBeforeId}
          type="circle"
          paint={{
            "circle-radius": SITE_RADIUS,
            "circle-color": ["get", "rgb"],
            "circle-opacity": 0.92,
            "circle-stroke-width": 1.2,
            "circle-stroke-color": ["case", ["==", ["get", "contested"], true], "#fbbf24", "#ffffff"],
            "circle-stroke-opacity": 0.9,
          }}
        />
        <Layer
          id="operational-capturable-labels"
          beforeId={labelBeforeId}
          type="symbol"
          layout={{
            "text-field": ["get", "name"],
            "text-font": ["Open Sans Semibold", "Arial Unicode MS Regular"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 3, 8.5, 8, 10, 12, 11.5],
            "text-offset": [0, 1.15],
            "text-anchor": "top",
            "text-allow-overlap": false,
            "text-ignore-placement": false,
            "text-padding": 2,
            "text-max-width": 8,
          }}
          paint={{
            "text-color": "#e2e8f0",
            "text-halo-color": "rgba(0,0,0,0.88)",
            "text-halo-width": 1.2,
          }}
        />
      </Source>

      {/* Capture progress at the site: a ring in the captor's colour (amber
          while paused), a disc growing with the fraction done, and a label
          ("Redport — Capturing — 1.5 / 3 days"). */}
      <Source id="operational-capture-source" type="geojson" data={overlay.captures}>
        <Layer
          id="operational-capture-rings"
          beforeId={labelBeforeId}
          type="circle"
          paint={{
            "circle-radius": CAPTURE_RING_RADIUS,
            "circle-color": "rgba(0,0,0,0)",
            "circle-stroke-width": 2,
            "circle-stroke-color": ["case", ["!=", ["get", "capturePaused"], ""], "#fbbf24", ["get", "rgb"]],
            "circle-stroke-opacity": 0.9,
          }}
        />
        <Layer
          id="operational-capture-progress"
          beforeId={labelBeforeId}
          type="circle"
          paint={{
            "circle-radius": CAPTURE_DISC_RADIUS,
            "circle-color": ["case", ["!=", ["get", "capturePaused"], ""], "#fbbf24", ["get", "rgb"]],
            "circle-opacity": 0.55,
          }}
        />
        <Layer
          id="operational-capture-labels"
          beforeId={labelBeforeId}
          type="symbol"
          layout={{
            "symbol-sort-key": ["get", "captureProgress"],
            "text-field": ["get", "mapLabel"],
            "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 2, 9, 8, 11, 12, 12.5],
            "text-offset": [0, 2.1],
            "text-anchor": "top",
            "text-allow-overlap": true,
            "text-ignore-placement": true,
            "text-max-width": 12,
          }}
          paint={{
            "text-color": ["case", ["!=", ["get", "capturePaused"], ""], "#fde68a", "#ffffff"],
            "text-halo-color": "rgba(0,0,0,0.9)",
            "text-halo-width": 1.5,
          }}
        />
      </Source>

      {/* Allied logistics access: a teal ring and "Allied access" label on each
          port/airfield covered by an active grant. */}
      <Source id="operational-access-source" type="geojson" data={overlay.access}>
        <Layer
          id="operational-access-badges"
          beforeId={labelBeforeId}
          type="circle"
          paint={{
            "circle-radius": ACCESS_RING_RADIUS,
            "circle-color": "rgba(0,0,0,0)",
            "circle-stroke-width": 2,
            "circle-stroke-color": "#5eead4",
            "circle-stroke-opacity": 0.9,
          }}
        />
        <Layer
          id="operational-access-labels"
          beforeId={labelBeforeId}
          type="symbol"
          layout={{
            "text-field": ["get", "accessLabel"],
            "text-font": ["Open Sans Semibold", "Arial Unicode MS Regular"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 3, 8, 8, 9.5, 12, 11],
            "text-offset": [0, -1.7],
            "text-anchor": "bottom",
            "text-allow-overlap": true,
            "text-ignore-placement": true,
          }}
          paint={{
            "text-color": "#99f6e4",
            "text-halo-color": "rgba(0,0,0,0.9)",
            "text-halo-width": 1.4,
          }}
        />
      </Source>
    </>
  );
};

export default OperationalLayers;
