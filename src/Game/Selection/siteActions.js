/*! Open Megalomania — fork: map-card site actions (Expand / Retool / Demolish), 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Pure decisions behind the Expand / Retool / Demolish shortcuts on a site's
// map card (Selection/Features.jsx). The card asks whether the player may work
// on this bound economy site right now, and why not. Everything reads plain
// records — the live marker, the raw engine ledger (`world.economy`), the
// scenario definition and the map's world state — so node tests can cover turn
// zero, owned and foreign sites, occupation, busy/queued targets and destroyed
// sites without React or a browser.
//
// The rules mirror the Construction drawer's own list (constructionModel.js
// eligibleExpansionSites): an active, owned, buildable site that is not
// occupied and not already the target of a construction project or a queued
// expansion / retool / demolition order.

import { targetsPlayerPolity } from "../../runtime/gameState.js";

export const SITE_ACTION_IDS = Object.freeze(["expand", "retool", "demolish"]);

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const cleanText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => cleanText(value).toLocaleLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);

const SITE_CHANGE_ORDER_TYPES = new Set(["orderExpansion", "orderRetool", "orderDemolition"]);

// The buildable site types. The Construction drawer reads the ledger
// projection's `modern.buildable`, but a map card reads the raw
// world.economyDefinition, which carries no such list: there a token type is
// buildable when its construction recipe has a positive IC-days-per-capacity
// cost (the same rule as summary.js modernBuildableTypes). Both shapes are
// accepted so callers and tests can pass either.
const buildableTypesOf = (definition) => {
  if (!isRecord(definition)) return [];
  const projected = definition?.modern?.buildable;
  if (Array.isArray(projected) && projected.length > 0) {
    return projected.filter((type) => isRecord(type) && cleanText(type.id));
  }
  return list(definition?.tokens?.types).filter((type) => {
    if (!isRecord(type) || !cleanText(type.id)) return false;
    const construction = type.construction;
    return isRecord(construction) && Number(construction.icDaysPerCapacity) > 0;
  });
};

const tokenFor = (economy, tokenId) => {
  if (!isRecord(economy) || !isRecord(economy.tokens)) return null;
  const tokens = economy.tokens;
  if (Array.isArray(tokens)) {
    const hit = tokens.find((token) => isRecord(token)
      && (cleanText(token.id) === tokenId || cleanText(token.tokenId) === tokenId));
    return hit ? { ...hit, id: cleanText(hit.id) || tokenId } : null;
  }
  return isRecord(tokens[tokenId]) ? { ...tokens[tokenId], id: tokenId } : null;
};

// Does `owner` name the player's country? Uses the same polity matching as the
// region card (aliases, codes and scenario names via the world's registry), so
// "EMU" or an aliased name counts as the player just as "Emutopia" does.
export const playerOwnsSite = (owner, player, world = null) => {
  const ownerName = cleanText(owner);
  const playerName = cleanText(player);
  if (!ownerName || !playerName) return false;
  if (fold(ownerName) === fold(playerName)) return true;
  return targetsPlayerPolity({ name: ownerName, code: ownerName }, playerName, world);
};

// Is a queued change or a running project already aimed at this site? Mirrors
// the drawer's `targetedTokenIds`: an expand/retool project names its target
// token (a build project does not), and a queued change order names the token
// it will work on. A site's own `construction` marker also counts, so a site
// saved mid-change by an older build still reads as busy.
export const siteChangeInProgress = (siteId, { token = null, economy = null } = {}) => {
  const id = cleanText(siteId);
  if (!id) return false;
  if (isRecord(token) && isRecord(token.construction)) return true;
  const constructions = isRecord(economy?.modern?.constructions) ? economy.modern.constructions : {};
  for (const project of Object.values(constructions)) {
    if (!isRecord(project)) continue;
    const kind = fold(project.kind) || "build";
    if (kind === "build") continue;
    if (cleanText(project.tokenId) === id || cleanText(project.targetTokenId) === id) return true;
  }
  for (const order of list(economy?.modern?.pendingOrders)) {
    if (!isRecord(order)) continue;
    if (!SITE_CHANGE_ORDER_TYPES.has(cleanText(order.type))) continue;
    if (cleanText(order.tokenId) === id) return true;
  }
  return false;
};

// What the map card should offer for one bound economy site, or null when the
// feature is not an economy site at all.
//
// Returns {
//   siteId, label, typeId, owner, owned, occupied, occupiedBy, available,
//   reason, retoolable, actions
// }
// where `reason` is "" when the actions are available, else one of:
//   "no-player"     the game has no player country
//   "destroyed"     the marker is destroyed or its ledger token is gone
//   "foreign"       the site belongs to another country
//   "not-buildable" the site's type has no construction recipe
//   "occupied"      an enemy holds the region; the site is idle
//   "busy"          a project or a queued change already targets the site
export const resolveSiteActions = ({
  marker = null,
  economy = null,
  definition = null,
  player = "",
  world = null,
} = {}) => {
  const binding = isRecord(marker?.economySite) ? marker.economySite : null;
  const siteId = cleanText(binding?.tokenId);
  if (!siteId) return null;

  const economyKnown = isRecord(economy) && isRecord(economy.tokens);
  const token = tokenFor(economy, siteId);
  const markerStatus = fold(marker?.status);
  const destroyed = markerStatus === "destroyed" || fold(token?.status) === "destroyed" || (economyKnown && !token);
  const typeId = cleanText(binding?.type) || cleanText(token?.type) || "";
  const owner = cleanText(token?.owner) || cleanText(marker?.ownerCode);
  const occupiedBy = cleanText(token?.occupiedBy);
  const occupied = occupiedBy !== "";
  const buildable = buildableTypesOf(definition);
  const retoolable = buildable.some((type) => cleanText(type.id) !== typeId);
  const owned = playerOwnsSite(owner, player, world);

  let reason = "";
  if (!cleanText(player)) reason = "no-player";
  else if (destroyed) reason = "destroyed";
  else if (!owned) reason = "foreign";
  else if (!buildable.some((type) => cleanText(type.id) === typeId)) reason = "not-buildable";
  else if (occupied) reason = "occupied";
  else if (siteChangeInProgress(siteId, { token, economy })) reason = "busy";

  const available = reason === "";
  return {
    siteId,
    label: cleanText(marker?.name) || cleanText(token?.label) || siteId,
    typeId,
    owner,
    owned,
    occupied,
    occupiedBy,
    available,
    reason,
    retoolable,
    actions: available ? SITE_ACTION_IDS.filter((action) => action !== "retool" || retoolable) : [],
  };
};
