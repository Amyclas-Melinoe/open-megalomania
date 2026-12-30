/*! Open Megalomania — fork: opening the Construction drawer on a site or region, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// "Expand / Retool / Demolish" on a site's map card (Selection/Features.jsx)
// and "Construction" on a region's card (Selection/Regions.jsx) open the
// Construction drawer already pointed at that site or region. main.jsx owns
// the drawer, so it listens here; the drawer applies each request once (by
// `nonce`) when it opens, even when this is the first request and the lazy
// panel has not mounted yet.

export const SITE_CHANGE_ACTIONS = Object.freeze(["expand", "retool", "demolish"]);

const cleanText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

let nonce = 0;
const listeners = new Set();

const cleanRequest = (raw) => {
  const siteId = cleanText(raw?.siteId);
  const action = cleanText(raw?.action).toLowerCase();
  return {
    nonce: ++nonce,
    siteId,
    action: siteId && SITE_CHANGE_ACTIONS.includes(action) ? action : "",
    regionId: cleanText(raw?.regionId),
  };
};

// Ask for the Construction drawer, focused on a site (with an optional action
// `expand` / `retool` / `demolish`) or on a region for a new project. Returns
// the clean request handed to listeners, or null when neither target is named.
export const requestConstructionFocus = (raw) => {
  const request = cleanRequest(raw);
  if (!request.siteId && !request.regionId) return null;
  for (const listener of [...listeners]) listener(request);
  return request;
};

// Listen for requests; returns the unsubscribe function. main.jsx holds one
// for the life of the game UI.
export const onConstructionRequest = (listener) => {
  if (typeof listener !== "function") return () => {};
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
