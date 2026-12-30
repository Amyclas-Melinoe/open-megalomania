/*! Open Megalomania — map icons for economy sites, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// world.economy.tokens -> marker entries for MarkersLayer.jsx. A token bound to
// a map region becomes a pseudo-marker at that region's centroid unless a world
// marker (authored in the Workshop, or founded in play) already stands for it.
// Pure and import-light (no React, no MapLibre, no engine) so node --test runs
// it and the map never needs the engine's normalizer to draw a site.

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

const cleanText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

const finiteCoordinate = (value) => {
  const raw = typeof value === "string" ? value.trim() : value;
  if (raw === null || raw === undefined || raw === "") return null;
  const number = Number(raw);
  return Number.isFinite(number) ? number : null;
};

// The kind a token type draws as when the definition gives no markerKind hint.
// Mirrors the Workshop's markerKindForTokenType and the families
// vnext/presentationPolicy.js reads: office district -> settlement, welfare site
// -> diplomatic, factory -> industry-science, oil field / mine -> resource,
// power plant -> industry-science, anything else a landmark.
export const defaultKindForTokenType = (type) => {
  if (!isRecord(type)) return "landmark";
  const role = cleanText(type.role).toLowerCase();
  const output = cleanText(type.output).toLowerCase();
  if (role === "office") return "office district";
  if (role === "welfare") return "welfare site";
  if (role === "factory") return "factory";
  if (role === "source") return output === "fuel" ? "oil field" : "mine";
  if (role === "transform") return output === "electricity" ? "power plant" : "landmark";
  return "landmark";
};

// The icon hint a token type carries (definition tokens.types[].markerKind),
// falling back to its role and output. Same rule as the Workshop's helper.
export const markerKindForTokenType = (type) => {
  const hint = isRecord(type) ? cleanText(type.markerKind) : "";
  return hint || defaultKindForTokenType(type);
};

// Region catalog rows (loadScenarioRegionCatalog in runtime/assets.js) or a
// regionId -> { lng, lat, country?, name? } map, as one regionId -> centroid
// lookup. Rows without a usable coordinate pair are left out, so a token on
// them is skipped rather than drawn at 0,0.
export const indexRegionCentroids = (regionCentroids) => {
  const centroids = new Map();
  const add = (regionId, row) => {
    const id = cleanText(regionId);
    if (!id || !isRecord(row)) return;
    const lng = finiteCoordinate(row.lng);
    const lat = finiteCoordinate(row.lat);
    if (lng === null || lat === null) return;
    centroids.set(id, {
      lng,
      lat,
      // A drawn region's baked owner may sit in `owner` while `country` is
      // empty (runtime/assets.js catalog rows), so an empty string falls back.
      country: cleanText(row.country) || cleanText(row.owner),
      name: cleanText(row.name),
    });
  };
  if (regionCentroids instanceof Map) {
    for (const [regionId, row] of regionCentroids) add(regionId, row);
  } else if (Array.isArray(regionCentroids)) {
    for (const row of regionCentroids) {
      if (isRecord(row)) add(row.id ?? row.regionId, row);
    }
  } else if (isRecord(regionCentroids)) {
    for (const [regionId, row] of Object.entries(regionCentroids)) add(regionId, row);
  }
  return centroids;
};

// economy.tokens is the engine's tokenId -> token state map; a token state
// carries no id of its own, so the key is the id (an array of tokens, each with
// its own id, is accepted too).
const tokenEntries = (economy) => {
  const tokens = isRecord(economy) ? economy.tokens : null;
  const entries = [];
  if (Array.isArray(tokens)) {
    for (const token of tokens) {
      if (!isRecord(token)) continue;
      const id = cleanText(token.id ?? token.tokenId);
      if (id) entries.push({ id, token });
    }
  } else if (isRecord(tokens)) {
    for (const [key, token] of Object.entries(tokens)) {
      if (!isRecord(token)) continue;
      const id = cleanText(key) || cleanText(token.id);
      if (id) entries.push({ id, token });
    }
  }
  return entries;
};

// Every id an existing world marker claims: its own id, its binding's tokenId,
// and the Workshop's paired default (a feature's marker-<featureId> stands for
// its token site-<featureId>), so a feature that carries no explicit tokenId
// still suppresses the synthetic marker.
const representedTokenIds = (existingMarkers) => {
  const represented = new Set();
  const add = (value) => {
    const id = cleanText(value);
    if (id) represented.add(id);
  };
  for (const marker of Array.isArray(existingMarkers) ? existingMarkers : []) {
    if (!isRecord(marker)) continue;
    const markerId = cleanText(marker.id);
    add(markerId);
    const binding = isRecord(marker.economySite) ? marker.economySite : null;
    if (binding) add(binding.tokenId);
    if (markerId.startsWith("marker-")) add(`site-${markerId.slice("marker-".length)}`);
  }
  return represented;
};

const tokenCandidateIds = (id, token) => {
  const ids = new Set();
  const add = (value) => {
    const text = cleanText(value);
    if (text) ids.add(text);
  };
  add(id);
  add(token?.id);
  add(token?.tokenId);
  return ids;
};

const tokenNote = (typeLabel) => (typeLabel ? `Economy site · ${typeLabel}` : "Economy site");

// Pseudo-markers for the ledger's map-bound tokens that no world marker already
// represents, at the centroid of the region each token names. Tokens with no
// (or an unlocated) region are skipped; a malformed ledger or definition yields
// no markers rather than an error, so the map keeps drawing what it has.
export const buildEconomySiteMarkers = ({ economy, definition, regionCentroids, existingMarkers } = {}) => {
  const entries = tokenEntries(economy);
  if (!entries.length) return [];

  const types = new Map();
  for (const type of Array.isArray(definition?.tokens?.types) ? definition.tokens.types : []) {
    if (!isRecord(type)) continue;
    const id = cleanText(type.id);
    if (id && !types.has(id)) types.set(id, type);
  }
  const centroids = indexRegionCentroids(regionCentroids);
  if (!centroids.size) return [];
  const represented = representedTokenIds(existingMarkers);

  const markers = [];
  const seen = new Set();
  for (const { id, token } of entries) {
    let alreadyDrawn = false;
    for (const candidate of tokenCandidateIds(id, token)) {
      if (represented.has(candidate)) {
        alreadyDrawn = true;
        break;
      }
    }
    if (alreadyDrawn) continue;

    const regionId = cleanText(token.region);
    const centroid = regionId ? centroids.get(regionId) : null;
    if (!centroid) continue;

    const markerId = `economy-${id}`;
    if (seen.has(markerId)) continue;
    seen.add(markerId);

    const typeId = cleanText(token.type);
    const type = types.get(typeId) ?? null;
    const typeLabel = cleanText(type?.label) || typeId;
    const name = cleanText(token.label) || cleanText(type?.label) || typeId || id;
    const ownerCode = cleanText(token.owner) || centroid.country || "";
    markers.push({
      id: markerId,
      name,
      kind: markerKindForTokenType(type),
      ownerCode,
      lng: centroid.lng,
      lat: centroid.lat,
      status: token.construction ? "under_construction" : "active",
      note: tokenNote(typeLabel),
      economySite: { tokenId: id, type: typeId },
      synthetic: true,
    });
  }
  return markers;
};
