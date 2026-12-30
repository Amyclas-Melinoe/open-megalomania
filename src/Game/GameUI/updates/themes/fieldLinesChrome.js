/*! Open Historia — Operations and Supply: the way between its banners © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The update that put land fighting and supply on the map is drawn as a field
// dispatch laid on a survey map: deep olive ground, cream ink, amber pencil for
// orders and supply, teal for your formations and coral for the enemy. Square
// map-sheet keys and markers, with a monospaced hand for the read-outs.
// Kept apart from the banners themselves (FieldLines.jsx), which load later:
// the way between them is drawn at once.

export const FIELD_GROUND = "#101c17";
export const FIELD_PANEL = "#14261e";
export const FIELD_INK = "#f2e8cc";
export const FIELD_SOFT = "rgba(242,232,204,0.76)";
export const FIELD_FAINT = "rgba(242,232,204,0.24)";
export const FIELD_AMBER = "#e6b34d";
export const FIELD_AMBER_DIM = "rgba(230,179,77,0.32)";
export const FIELD_ALLY = "#5cc0ab";
export const FIELD_ENEMY = "#ff7d5c";
export const FIELD_OLIVE = "#93a86b";
export const FIELD_LINE = "rgba(230,179,77,0.26)";
export const FIELD_GRID = "rgba(242,232,204,0.055)";
export const FIELD_FACE = "\"Segoe UI\", \"Helvetica Neue\", Arial, system-ui, sans-serif";
export const FIELD_MONO = "\"Cascadia Mono\", \"SFMono-Regular\", Consolas, \"Liberation Mono\", monospace";
export const FIELD_SERIF = "Georgia, \"Times New Roman\", serif";

export const FIELD_LINES_CHROME = Object.freeze({
  button: {
    background: FIELD_AMBER,
    border: "1px solid #f3d489",
    borderRadius: "4px",
    boxShadow: "0 2px 0 rgba(0,0,0,0.5)",
    color: "#1a1405",
    fontFamily: FIELD_MONO,
    fontWeight: 800,
    letterSpacing: "0.1em",
    textTransform: "uppercase",
  },
  arrow: {
    background: FIELD_PANEL,
    border: `1px solid ${FIELD_AMBER_DIM}`,
    borderRadius: "4px",
    color: FIELD_AMBER,
  },
  dot: { on: FIELD_AMBER, off: "rgba(230,179,77,0.28)", radius: "1px" },
  skip: { color: FIELD_SOFT, fontFamily: FIELD_MONO, letterSpacing: "0.08em", textTransform: "uppercase" },
});
