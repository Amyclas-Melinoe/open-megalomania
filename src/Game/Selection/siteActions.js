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
//
// Stage 3 (spec §10.1.1 / §10.3): "owned" means the player's country is the
// site's effective CONTROLLER, not merely its nominal sovereign. A captured
// site operates for whoever holds it: sovereignty stays with the old owner
// (shown separately as `sovereign`), while facilities and site actions follow
// `controller`. The legacy third-party occupancy state (`token.occupiedBy` set
// to someone other than the controller) still means the site is idle and cannot
// be worked; a token "occupied" by the site's own controller is just a
// captured site running for its captor and no longer blocks the actions.

import { targetsPlayerPolity } from "../../runtime/gameState.js";
import { keySettlementList, regionControlOf } from "../../runtime/regionControl.js";

export const SITE_ACTION_IDS = Object.freeze(["expand", "retool", "demolish"]);

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const cleanText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => cleanText(value).toLocaleLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const sameName = (left, right) => fold(left) !== "" && fold(left) === fold(right);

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
//   reason, retoolable, actions,
//   sovereign, controller, regionId, regionContested, regionController
// }
// where `reason` is "" when the actions are available, else one of:
//   "no-player"     the game has no player country
//   "destroyed"     the marker is destroyed or its ledger token is gone
//   "foreign"       another country controls the site (sovereign or captor)
//   "not-buildable" the site's type has no construction recipe
//   "occupied"      a third party (not the controller) occupies the site; it is idle
//   "busy"          a project or a queued change already targets the site
// `owner` keeps its historical meaning (the ledger token's owner, else the
// marker's author-time owner) for existing callers; `sovereign` is the nominal
// owner and `controller` the power the site actually works for.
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
  // Nominal sovereign vs effective controller. A marker update sets
  // `controller` (and keeps `ownerCode` / `sovereignOwner`); a ledger token may
  // carry its own `controller`; otherwise the region's operational control
  // decides while it is not contested, and the owner holds it as a last resort.
  const regionId = cleanText(marker?.regionId) || cleanText(token?.region);
  const regionControl = world && regionId ? regionControlOf(world, regionId) : null;
  const regionContested = regionControl?.contested === true;
  const regionController = cleanText(regionControl?.controller);
  const sovereign = cleanText(marker?.sovereignOwner)
    || cleanText(token?.sovereignOwner)
    || cleanText(marker?.ownerCode)
    || cleanText(token?.owner)
    || cleanText(regionControl?.sovereignty)
    || cleanText(regionController);
  const controller = cleanText(marker?.controller)
    || cleanText(token?.controller)
    || (regionContested ? "" : regionController)
    || cleanText(token?.owner)
    || cleanText(marker?.ownerCode)
    || sovereign;
  // Only an occupier other than the controller leaves the site idle; a site
  // "occupied" by the very power that holds it is a captured site at work.
  const occupiedByRaw = cleanText(token?.occupiedBy);
  const occupiedBy = sameName(occupiedByRaw, controller) ? "" : occupiedByRaw;
  const occupied = occupiedBy !== "";
  const buildable = buildableTypesOf(definition);
  const retoolable = buildable.some((type) => cleanText(type.id) !== typeId);
  const owned = playerOwnsSite(controller || owner, player, world);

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
    sovereign,
    controller,
    regionId,
    regionContested,
    regionController,
  };
};

// What the map card (Features.jsx) says about who owns and who holds a place,
// and which key settlements are held by whom in its region (Stage 3 §10.1).
// Works for any marker (economy site, port, landmark) with or without site
// actions; `site` may be the resolveSiteActions result so sovereign/controller
// are resolved exactly the same way as the action gating.
//
// Returns {
//   regionId, contested, controlled, hasControl, sovereign, controller,
//   regionController, sovereignty, keys: [{ id, name, controller, administrative }],
//   keyHolders
// }
export const resolveSiteControl = ({ world = null, marker = null, site = null } = {}) => {
  const regionId = cleanText(site?.regionId) || cleanText(marker?.regionId);
  const control = world && regionId ? regionControlOf(world, regionId) : null;
  const contested = control?.contested === true || site?.regionContested === true;
  const regionController = cleanText(control?.controller) || cleanText(site?.regionController);
  const keyHolders = control?.keyHolders && typeof control.keyHolders === "object" && !Array.isArray(control.keyHolders)
    ? control.keyHolders
    : {};
  const keys = world && regionId
    ? keySettlementList(world)
      .filter((key) => fold(key.regionId) === fold(regionId))
      .map((key) => {
        const holderKey = Object.keys(keyHolders).find((candidate) => fold(candidate) === fold(key.id));
        const holder = cleanText(holderKey ? keyHolders[holderKey] : "") || cleanText(key.controller);
        return {
          id: cleanText(key.id),
          name: cleanText(key.name) || cleanText(key.id),
          controller: holder,
          administrative: key.administrative === true,
        };
      })
    : [];
  const markerController = cleanText(marker?.controller);
  const markerSovereign = cleanText(marker?.sovereignOwner) || cleanText(marker?.ownerCode);
  const sovereign = cleanText(site?.sovereign)
    || markerSovereign
    || cleanText(control?.sovereignty)
    || regionController;
  const controller = cleanText(site?.controller)
    || markerController
    || (contested ? "" : regionController)
    || cleanText(marker?.ownerCode)
    || sovereign;
  const hasControl = Boolean(keys.length > 0 || markerController || regionController || cleanText(site?.controller) || contested);
  return {
    regionId,
    contested,
    controlled: !contested && Boolean(controller),
    hasControl,
    sovereign,
    controller,
    regionController,
    sovereignty: cleanText(control?.sovereignty) || sovereign,
    keys,
    keyHolders: { ...keyHolders },
  };
};

// Active capture jobs for one place (world.siteCaptures matching the marker id
// or the bound economy token id), read-only and normalised for a card:
//   [{ id, targetId, siteName, captor, byUnitId, explicit, progressHours,
//      requiredHours, paused, pausedBy, progressDays, requiredDays }]
// Prefers an explicit Capture job, then the one with the most progress. The
// paused reason is "" | "denial" | "garrison" | "battlefield".
export const siteCaptureJobsFor = (world = null, { markerId = "", tokenId = "" } = {}) => {
  const wanted = new Set([cleanText(markerId), cleanText(tokenId)].filter(Boolean).map(fold));
  if (wanted.size === 0) return [];
  const jobs = Array.isArray(world?.siteCaptures) ? world.siteCaptures : [];
  const toDays = (hours) => Math.round((Math.max(0, Number(hours) || 0) / 24) * 10) / 10;
  return jobs
    .filter((job) => job && typeof job === "object" && wanted.has(fold(job.targetId)))
    .map((job) => {
      const paused = cleanText(job.paused);
      const progressHours = Math.max(0, Number(job.progressHours) || 0);
      const requiredHours = Number(job.requiredHours) > 0
        ? Number(job.requiredHours)
        : (paused ? 72 : 48);
      return {
        id: cleanText(job.id),
        targetId: cleanText(job.targetId),
        siteName: cleanText(job.siteName) || cleanText(job.targetId),
        captor: cleanText(job.captor),
        byUnitId: cleanText(job.byUnitId),
        explicit: job.explicit === true,
        progressHours,
        requiredHours,
        paused,
        pausedBy: list(job.pausedBy).map(cleanText).filter(Boolean),
        progressDays: toDays(progressHours),
        requiredDays: toDays(requiredHours),
      };
    })
    .sort((left, right) => (Number(right.explicit) - Number(left.explicit))
      || (right.progressHours - left.progressHours)
      || left.id.localeCompare(right.id));
};
