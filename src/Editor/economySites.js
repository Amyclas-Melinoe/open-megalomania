/*! Open Megalomania — editor economy sites: feature bindings and definition merging , 2026-12-30. AGPL-3.0-or-later; see LICENSE. */

// The Workshop's side of the map-bound economy tokens
// (src/engine/economy/definitions.js, contract §2.2). A map feature (a mine, an
// oil field, a power plant, an office district…) may carry an `economySite`
// binding in the document:
//
//   { type, capacity, reserve?, label?, tokenId?, ownerExplicit? }
//
// When the map is exported, buildTokenInstancesFromFeatures folds every valid
// binding into the scenario's economy definition as a `tokens.instances` row;
// hand-authored instances that do not belong to a feature are left alone.
// Pure (no React/DOM/storage), so the export, the panel and the tests share it.

import { ID_PATTERN } from "../engine/economy/schema.js";
import { normalizeEconomyDefinition } from "../engine/economy/definitions.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// Token instances whose id starts with this prefix are owned by the Workshop's
// feature bindings and rebuilt from the map on every export. Editor feature
// ids are `feat_…` (useMapDocument newId), so their default token id is
// `site-feat_…`; a feature deleted or unbound therefore leaves no stale token.
export const FEATURE_TOKEN_ID_PREFIX = "site-feat";

const TOKEN_ID_MAX = 48;
const SITE_LABEL_MAX = 80;

export const isFeatureManagedTokenId = (id) => clean(id).startsWith(FEATURE_TOKEN_ID_PREFIX);

// The scenario's own token types for the editor's pickers, or why the attached
// definition cannot be read. No definition is not an error: the panel and the
// marker popup both need to tell "nothing attached" from "attached but broken".
export const tokenTypesForEditor = (definition) => {
  if (!isRecord(definition)) return { types: [], error: "" };
  try {
    const normalized = normalizeEconomyDefinition(definition);
    return { types: Array.isArray(normalized.tokens?.types) ? normalized.tokens.types : [], error: "" };
  } catch (error) {
    return { types: [], error: error instanceof Error ? error.message : String(error) };
  }
};

const idPart = (value) => String(value ?? "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");

// The stable token id a feature's site gets when it names none: `site-` plus the
// feature's id, cleaned to the engine's ID pattern and clipped to 48 characters.
// The leading `site-` keeps the first character a letter, whatever the id was.
export const economySiteTokenId = (feature) => {
  const part = idPart(feature?.id) || "feature";
  return `site-${part}`.slice(0, TOKEN_ID_MAX);
};

// A caller-supplied token id, cleaned to ID_PATTERN; "" when nothing usable is
// left (the caller then falls back to economySiteTokenId).
export const normalizeTokenId = (value) => {
  const raw = clean(value);
  if (!raw) return "";
  if (ID_PATTERN.test(raw)) return raw;
  const cleaned = raw.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!cleaned) return "";
  const candidate = /^[A-Za-z]/.test(cleaned) ? cleaned : `site-${cleaned}`;
  const clipped = candidate.slice(0, TOKEN_ID_MAX).replace(/-+$/g, "");
  return ID_PATTERN.test(clipped) ? clipped : "";
};

// One binding cleaned for storage/export against the selected token type.
// Returns null when the binding is unusable (no type id, capacity not a finite
// number ≥ 0, a reserve that is not finite ≥ 0, or a type different from the
// one the caller asked to normalise against). `reserve` is kept only for a
// source type (or when the type is not known here); `ownerExplicit` is only
// meaningful when true.
export const normalizeEconomySiteInput = (raw, { type } = {}) => {
  if (!isRecord(raw)) return null;
  const typeRecord = isRecord(type) ? type : null;
  const rawType = clean(raw.type);
  if (typeRecord && rawType && rawType !== clean(typeRecord.id)) return null;
  const typeId = typeRecord ? clean(typeRecord.id) : rawType || (typeof type === "string" ? clean(type) : "");
  if (!typeId || !ID_PATTERN.test(typeId)) return null;
  const capacity = Number(raw.capacity);
  if (!Number.isFinite(capacity) || capacity < 0) return null;
  const role = clean(typeRecord?.role).toLowerCase();
  let reserve;
  if (raw.reserve !== undefined && raw.reserve !== null && raw.reserve !== "") {
    const value = Number(raw.reserve);
    if (!Number.isFinite(value) || value < 0) return null;
    if (!role || role === "source") reserve = value;
  }
  const label = clean(raw.label).slice(0, SITE_LABEL_MAX);
  const tokenId = normalizeTokenId(raw.tokenId);
  return {
    type: typeId,
    capacity,
    ...(reserve !== undefined ? { reserve } : {}),
    ...(label ? { label } : {}),
    ...(tokenId ? { tokenId } : {}),
    ...(raw.ownerExplicit === true ? { ownerExplicit: true } : {}),
  };
};

// What selecting a type in the marker popup starts from: one unit of capacity,
// and a source's typical reserve (a source with no reserve is unbounded, which
// is rarely what an author means when they pick a mine).
export const defaultEconomySiteForType = (type) => {
  const typeId = clean(type?.id);
  if (!typeId) return null;
  return {
    type: typeId,
    capacity: 1,
    ...(clean(type?.role).toLowerCase() === "source" ? { reserve: 100 } : {}),
  };
};

// The map glyph/kind a token type should use when the feature has no kind of
// its own yet: its declared markerKind first, then the modern preset's roles,
// then the legacy resource/output pairs. Anything else is a landmark.
export const markerKindForTokenType = (type) => {
  if (!isRecord(type)) return "landmark";
  const explicit = clean(type.markerKind);
  if (explicit) return explicit;
  const role = clean(type.role).toLowerCase() || "transform";
  const output = clean(type.output).toLowerCase();
  if (role === "office") return "office district";
  if (role === "welfare") return "welfare site";
  if (role === "factory") return "factory";
  if (role === "source") {
    if (output === "metals" || output === "rare_materials") return "mine";
    if (output === "fuel") return "oil field";
    return "landmark";
  }
  if (role === "transform" && output === "electricity") return "power plant";
  return "landmark";
};

// A cloned definition whose `tokens.instances` are the hand-authored rows plus
// every valid feature binding. Hand-authored rows whose id starts with `site-feat`
// are treated as feature-managed and rebuilt from the features, so deleting or
// unbinding a feature removes its token; rows with other ids are kept unless a
// feature currently claims that id.
//
// Owner semantics (contract §2.2): resource nodes (`source`) follow the land, so
// their owner is omitted; buildings (`transform`/`office`/`welfare`/`factory`)
// stay with the feature's holder when one is set; `ownerExplicit` on the binding
// forces the holder even for a source. A binding with no region, an unknown type
// or an unusable capacity is skipped and its stale feature-managed token dropped.
// Raw JSON in, raw JSON out: the merged definition is normalised by the game.
export const buildTokenInstancesFromFeatures = (features, definition) => {
  if (!isRecord(definition)) return null;
  const cloned = JSON.parse(JSON.stringify(definition));
  const rawTokens = isRecord(cloned.tokens) ? cloned.tokens : {};
  const rawTypes = Array.isArray(rawTokens.types) ? rawTokens.types : [];
  const typesById = new Map();
  for (const type of rawTypes) {
    if (!isRecord(type)) continue;
    const id = clean(type.id);
    if (id && !typesById.has(id)) typesById.set(id, type);
  }
  const list = Array.isArray(features) ? features : [];

  // Feature-managed ids include custom tokenId overrides; the prefix convention
  // covers features that were deleted or unbound before this export.
  const managedIds = new Set();
  for (const feature of list) {
    const site = isRecord(feature?.economySite) ? feature.economySite : null;
    if (!site) continue;
    managedIds.add(normalizeTokenId(site.tokenId) || economySiteTokenId(feature));
  }

  const existing = Array.isArray(rawTokens.instances) ? rawTokens.instances : [];
  const instances = existing.filter((instance) => {
    const id = clean(instance?.id);
    return !isFeatureManagedTokenId(id) && !managedIds.has(id);
  });
  const usedIds = new Set(instances.map((instance) => clean(instance?.id).toLowerCase()).filter(Boolean));

  for (const feature of list) {
    if (!isRecord(feature)) continue;
    const site = isRecord(feature.economySite) ? feature.economySite : null;
    if (!site) continue;
    const regionId = clean(feature.regionId);
    if (!regionId) continue;
    const typeId = clean(site.type);
    const typeDef = typesById.get(typeId);
    if (!typeDef) continue;
    const binding = normalizeEconomySiteInput(site, { type: typeDef });
    if (!binding) continue;
    const id = binding.tokenId || economySiteTokenId(feature);
    const key = id.toLowerCase();
    if (!ID_PATTERN.test(id) || usedIds.has(key)) continue;
    usedIds.add(key);
    const role = clean(typeDef.role).toLowerCase() || "transform";
    const holder = clean(feature.owner);
    const owner = binding.ownerExplicit ? (holder || undefined) : role === "source" ? undefined : (holder || undefined);
    instances.push({
      id,
      type: typeId,
      label: clean(binding.label) || clean(feature.name) || clean(typeDef.label) || id,
      region: regionId,
      capacity: binding.capacity,
      ...(role === "source" && binding.reserve !== undefined ? { reserve: binding.reserve } : {}),
      ...(owner ? { owner } : {}),
    });
  }

  cloned.tokens = { ...rawTokens, instances };
  return cloned;
};

// The export entry point: the scenario's definition with its feature bindings
// merged, or null when the scenario has no economy definition.
export const applyEconomySitesToDefinition = (definition, features) => {
  if (!isRecord(definition)) return null;
  return buildTokenInstancesFromFeatures(features, definition);
};
