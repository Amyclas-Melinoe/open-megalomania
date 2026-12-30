/*! Open Megalomania — fork: opening the engine Ledger from the Country panel, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// In ledger-mode games the Country panel's economy entry opens the real engine
// Ledger instead of the legacy AI-assessed Economy sheet. A window event keeps
// the StatsPane and the HUD's drawer state apart, the same seam as
// OPEN_COUNTRY_STATS_EVENT (main.jsx listens for both).
export const OPEN_LEDGER_EVENT = "oh:open-ledger";

// Ask main.jsx to close the Country drawer and open the Ledger. Returns false
// when there is no window to dispatch on (server-side/unit contexts).
export const requestLedgerOpen = () => {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return false;
  window.dispatchEvent(new CustomEvent(OPEN_LEDGER_EVENT));
  return true;
};
