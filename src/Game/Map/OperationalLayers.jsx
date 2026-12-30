/*! Open Megalomania — fork: operational map overlay layers (ZoC, engagements, key settlements), 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Draws the operational overlay the fronts-off land war needs to be readable:
// ground zones of control round each land manoeuvre formation, engagement
// zones and contact markers, and key settlements coloured by the power that
// controls them. Geometry comes from operationalMapFeatures.js; this file only
// adds ownership colours and MapLibre layers.
//
// It reads the world the units controller has adopted (getWorldSnapshot +
// subscribeUnits) so the rings follow a time skip, and it takes its
// key-settlement visibility from the Supply drawer's switch (localStorage
// "oh:supply-overlay" plus the "oh:supply-overlay" window event; on by
// default). Nothing here writes the world.
//
// When fronts (battlefields) are on for this game, none of this is drawn: the
// War Room shows that war instead.
//
// Stable layer ids (for tests and evidence):
//   operational-zoc-fill, operational-zoc-line,
//   operational-engagement-fill, operational-engagement-zone,
//   operational-contact-points, operational-contact-labels,
//   operational-settlements, operational-settlement-labels
// Source ids: operational-zoc-source, operational-engage-source,
//             operational-settlement-source.

import React, { useEffect, useMemo, useState } from "react";
import { Layer, Source, useMap } from "react-map-gl/maplibre";
import { getNationColors } from "../../runtime/assets.js";
import { useActiveFeatures } from "../../runtime/gameFeatures.js";
import { frontsOn } from "../AI/frontsGate.js";
import { getWorldSnapshot, startUnitsSync, subscribeUnits } from "./unitsController.js";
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
const CONTACT_RADIUS = ["interpolate", ["linear"], ["zoom"], 2, 4.5, 8, 8, 13, 11];

const inContactColor = ["case", ["==", ["get", "inContact"], true], "#f87171", ["get", "rgb"]];
const inContactFillOpacity = ["case", ["==", ["get", "inContact"], true], 0.08, 0.035];
const inContactLineOpacity = ["case", ["==", ["get", "inContact"], true], 0.85, 0.4];
const inContactLineWidth = ["case", ["==", ["get", "inContact"], true], 1.8, 1.1];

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
  // A counter so a world updated in place still refreshes the feature memo.
  const [worldTick, setWorldTick] = useState(0);
  const [showSettlements, setShowSettlements] = useState(readOverlayVisible);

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
  // every emit (bootstrap, oh:world-updated, a player order's commit).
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
    const base = operationalOverlayFeatures(world, { showSettlements });
    const colorByOwner = (collection) => ({
      ...collection,
      features: collection.features.map((feature) => ({
        ...feature,
        properties: {
          ...feature.properties,
          rgb: ownerDisplayCss(
            resolveOwnerRgb,
            feature.properties.controller || feature.properties.owner || feature.properties.ownerCode || "",
            UNOWNED_COLOR,
          ),
        },
      })),
    });
    return {
      zoc: colorByOwner(base.zoc),
      engagements: base.engagements ?? EMPTY_FEATURE_COLLECTION,
      settlements: colorByOwner(base.settlements),
    };
  }, [world, worldTick, showSettlements, resolveOwnerRgb]);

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

      {/* Key settlements, coloured by the power that controls them (the Supply
          drawer's overlay switch hides this source's markers and labels). */}
      <Source id="operational-settlement-source" type="geojson" data={overlay.settlements}>
        <Layer
          id="operational-settlements"
          beforeId={labelBeforeId}
          type="circle"
          paint={{
            "circle-radius": SETTLEMENT_RADIUS,
            "circle-color": ["get", "rgb"],
            "circle-opacity": 0.95,
            "circle-stroke-width": 1.6,
            "circle-stroke-color": "#ffffff",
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
    </>
  );
};

export default OperationalLayers;
