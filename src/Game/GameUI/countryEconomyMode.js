/*! Open Megalomania — fork: which economy entry the Country panel offers, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// The Country panel's economy entry depends on how this game runs its economy:
//   - a modern ledger game (the Economy ledger feature in shadow / constrained /
//     abundant) with the standard stats definition: the legacy AI-written
//     Economy tab is hidden and replaced with a shortcut to the engine Ledger,
//     so the panel never shows an AI guess beside the engine's real books;
//   - a narrative game (the ledger off): the legacy Economy tab stays;
//   - a scenario that authored its own National stat sheet (custom): that sheet
//     is scenario data, not an AI economy guess, so it stays available even
//     when a ledger runs alongside it.
export const COUNTRY_ECONOMY_TAB_MODES = Object.freeze(["legacy", "ledger"]);

export const countryEconomyTabMode = ({ economyEnabled = false, customSheet = false } = {}) =>
  (economyEnabled === true && customSheet !== true ? "ledger" : "legacy");
