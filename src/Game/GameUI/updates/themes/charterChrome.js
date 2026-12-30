/*! Open Historia — Captures and Control: the way between its banners © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The update that let land formations take sites and key settlements, and let
// allies share their ports and supply, is drawn as a land-registry deed on a
// survey office's desk: warm parchment, sepia ink, oxblood wax seals, ink-blue
// for the captor and forest green for an ally. Letterpress monospaced labels,
// a serif hand for the titles, ruled ledger lines. Square wax-stamped keys and
// markers. Kept apart from the banners themselves (Charter.jsx), which load
// later: the way between them is drawn at once.

export const CHARTER_GROUND = "#f2e6c9";
export const CHARTER_PANEL = "#f8efd9";
export const CHARTER_SCENE = "#eadcba";
export const CHARTER_INK = "#2a2118";
export const CHARTER_SOFT = "rgba(42,33,24,0.78)";
export const CHARTER_FAINT = "rgba(42,33,24,0.22)";
export const CHARTER_LINE = "rgba(42,33,24,0.34)";
export const CHARTER_RULE = "rgba(42,33,24,0.15)";
export const CHARTER_GRID = "rgba(42,33,24,0.07)";
export const CHARTER_WAX = "#9b2d24";
export const CHARTER_WAX_DARK = "#6b1c16";
export const CHARTER_WAX_LIGHT = "#c4553f";
export const CHARTER_SEAL = "#1f3d52";
export const CHARTER_SEAL_LIGHT = "#3c647e";
export const CHARTER_ALLY = "#3f6b4a";
export const CHARTER_OCHRE = "#b17c2b";
export const CHARTER_FACE = "\"Segoe UI\", \"Helvetica Neue\", Arial, system-ui, sans-serif";
export const CHARTER_MONO = "\"Cascadia Mono\", \"SFMono-Regular\", Consolas, \"Liberation Mono\", monospace";
export const CHARTER_SERIF = "Georgia, \"Times New Roman\", serif";

export const CHARTER_CHROME = Object.freeze({
  button: {
    background: CHARTER_WAX,
    border: `1px solid ${CHARTER_WAX_DARK}`,
    borderRadius: "3px",
    boxShadow: "0 2px 0 rgba(42,33,24,0.4)",
    color: "#fbf3e2",
    fontFamily: CHARTER_MONO,
    fontWeight: 800,
    letterSpacing: "0.1em",
    textTransform: "uppercase",
  },
  arrow: {
    background: CHARTER_PANEL,
    border: `1px solid ${CHARTER_LINE}`,
    borderRadius: "3px",
    color: CHARTER_WAX,
  },
  // The markers and Skip sit on the notice's dark backdrop, not on the parchment, so they take light colours.
  dot: { on: "#d0604a", off: "rgba(242,230,201,0.34)", radius: "1px" },
  skip: { color: "#ead9b4", fontFamily: CHARTER_MONO, letterSpacing: "0.08em", textTransform: "uppercase" },
});
