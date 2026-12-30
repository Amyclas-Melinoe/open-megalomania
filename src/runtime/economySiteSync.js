/*! Open Megalomania — fork: war-economy runtime marker/token sync helpers, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Pure helpers that keep map markers (world.markers) and the engine-owned
// economy ledger (world.economy.tokens) in step after combat and narrative
// events. Nothing here imports gameState.js or the economy engine: the shapes
// are plain records, so the AI turn layer and unit tests can use them directly.
//
// A marker "binds" to an economy site through `marker.economySite.tokenId`
// (see Game/Map/economySites.js and scenarios' authored markers). The token
// itself lives at `world.economy.tokens[tokenId]` with at least
// `{ owner, label, region, ... }` plus whatever engine-war adds (type, status,
// occupiedBy, ...). Everything below reads only a few fields and copies
// everything else through untouched.
//
// Modern constructions targeting a removed token are deliberately LEFT ALONE
// here. The engine's own lost-target path handles them: on the next forecast or
// tick, normalizeEconomyState drops expand/retool projects whose target token no
// longer exists and modernTick reports them as construction_lost with the
// normal events. Dropping them here would bypass that report (and would make
// the removal order matter against a queued demolition, which the engine
// already records as site_demolished).

const cleanText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

const boundTokenId = (marker) => {
  if (!isRecord(marker) || !isRecord(marker.economySite)) return "";
  return cleanText(marker.economySite.tokenId);
};

const tokensOf = (economy) => (isRecord(economy?.tokens) ? economy.tokens : null);

// Remove the economy token a marker is bound to, when one exists.
//
// Returns a new world/economy/tokens object and never mutates the input. A
// no-op (no economy state, no binding, or a tokenId that names no existing
// token) returns the same world reference unchanged. Removing an economy state's
// last token leaves `tokens` as an empty record, not null: the ledger state
// still exists, it simply has no sites left.
export const removeEconomySiteForMarker = (world, marker) => {
  if (!isRecord(world) || !isRecord(world.economy)) return world;
  const tokenId = boundTokenId(marker);
  if (!tokenId) return world;
  const tokens = tokensOf(world.economy);
  if (!tokens || !Object.prototype.hasOwnProperty.call(tokens, tokenId)) return world;
  const nextTokens = { ...tokens };
  delete nextTokens[tokenId];
  return {
    ...world,
    economy: {
      ...world.economy,
      tokens: nextTokens,
    },
  };
};

// Reflect the ledger back onto the map's bound markers:
//   - token missing  -> marker.status = "destroyed"
//   - token present  -> marker.ownerCode = token.owner (capture/demolition sync)
//                       and marker.controller = token.controller when the token
//                       records an explicit controller (Stage 3 capture: owner
//                       and controller both follow the captor, even in an
//                       enclave whose region is still held by the defender).
// Only `status`, `ownerCode` and `controller` of markers carrying an
// `economySite` binding are touched; every other field and every other marker
// stays as it was. A token whose owner/controller is empty (no controller/polity
// yet) leaves the marker's existing values in place, and a marker already
// destroyed stays destroyed. Statuses such as "damaged" are never overwritten
// while the token still exists.
//
// Returns a new world only when something changed; otherwise the same world is
// returned. With no `world.economy` state this is a no-op.
export const syncEconomySiteMarkers = (world) => {
  if (!isRecord(world) || !isRecord(world.economy)) return world;
  const markers = Array.isArray(world.markers) ? world.markers : null;
  if (!markers || markers.length === 0) return world;
  const tokens = tokensOf(world.economy) ?? {};
  let changed = false;
  const nextMarkers = markers.map((marker) => {
    const tokenId = boundTokenId(marker);
    if (!tokenId) return marker;
    const token = isRecord(tokens[tokenId]) ? tokens[tokenId] : null;
    if (!token) {
      if (marker.status === "destroyed") return marker;
      changed = true;
      return { ...marker, status: "destroyed" };
    }
    const owner = cleanText(token.owner);
    const controller = cleanText(token.controller);
    const ownerChanged = Boolean(owner) && marker.ownerCode !== owner;
    const controllerChanged = Boolean(controller) && marker.controller !== controller;
    if (!ownerChanged && !controllerChanged) return marker;
    changed = true;
    return {
      ...marker,
      ...(ownerChanged ? { ownerCode: owner } : {}),
      ...(controllerChanged ? { controller } : {}),
    };
  });
  return changed ? { ...world, markers: nextMarkers } : world;
};

// A turn's combat/narrative hooks remove tokens from the world BEFORE the
// ledger commits, but the commit writes the forecast's absolute state — computed
// from the pre-turn base — so it still carries those tokens. Re-apply the hooks'
// removals onto the committed world so a struck or narratively destroyed site
// stays gone. Tokens the ledger itself builds during the commit are absent from
// the pre-turn base as well, so they are never mistaken for hook removals and
// are left in place.
//
//   committedWorld  the world returned by the ledger commit
//   baseWorld       the pre-turn world the forecast was computed from
//   afterWorld      the post-hooks, pre-commit world
// Returns the same world when there is nothing to reconcile; otherwise a new
// world with the hook-removed tokens gone and bound markers synced.
export const reconcileCommittedEconomySites = (committedWorld, baseWorld, afterWorld) => {
  if (!isRecord(committedWorld) || !isRecord(committedWorld.economy)) return committedWorld;
  if (!isRecord(baseWorld?.economy) || !isRecord(afterWorld?.economy)) return committedWorld;
  const baseTokens = tokensOf(baseWorld.economy);
  const afterTokens = tokensOf(afterWorld.economy);
  if (!baseTokens || !afterTokens) return committedWorld;
  const removedTokenIds = Object.keys(baseTokens)
    .filter((tokenId) => !Object.prototype.hasOwnProperty.call(afterTokens, tokenId));
  if (removedTokenIds.length === 0) return committedWorld;
  let world = committedWorld;
  for (const tokenId of removedTokenIds) {
    world = removeEconomySiteForMarker(world, { economySite: { tokenId } });
  }
  return world === committedWorld ? committedWorld : syncEconomySiteMarkers(world);
};
