/*! Open Historia — AI Command: the way between its banners © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The update that let computer nations give their own orders and gave the
// player an AI Command desk is drawn as a plotting table in a signals room:
// deep navy under a fine chart grid, brass instruments and rangefinder rings,
// cream order chits pinned to the board, signal red for war and lamps, sky blue
// for staff orders and mint for confirmed ones. Round brass instrument keys for
// the arrows and markers, a paper-chit button with a red edge, a monospaced
// typewriter hand. Kept apart from the banners themselves (CommandTable.jsx),
// which load later: the way between them is drawn at once.

export const CMD_GROUND = "#0a1723";
export const CMD_PANEL = "#0f2230";
export const CMD_SCENE = "#0c1c29";
export const CMD_DEEP = "#07121b";
export const CMD_INK = "#f0f4f2";
export const CMD_CREAM = "#f3ead6";
export const CMD_CREAM_DIM = "#d9cfb8";
export const CMD_SOFT = "rgba(240,244,242,0.78)";
export const CMD_FAINT = "rgba(240,244,242,0.24)";
export const CMD_BRASS = "#dfb25c";
export const CMD_BRASS_DARK = "#8f6a2c";
export const CMD_BRASS_LINE = "rgba(223,178,92,0.34)";
export const CMD_RED = "#e2553d";
export const CMD_RED_DARK = "#8f2b1c";
export const CMD_SKY = "#76b9e0";
export const CMD_MINT = "#7fd6c2";
export const CMD_GRID = "rgba(118,185,224,0.065)";
export const CMD_FACE = "\"Bahnschrift\", \"DIN Alternate\", \"Segoe UI\", \"Helvetica Neue\", Arial, sans-serif";
export const CMD_MONO = "\"Cascadia Mono\", \"SFMono-Regular\", Consolas, \"Liberation Mono\", monospace";

export const COMMAND_TABLE_CHROME = Object.freeze({
  button: {
    background: CMD_CREAM,
    border: `1px solid ${CMD_RED}`,
    borderRadius: "3px",
    boxShadow: "0 2px 0 rgba(0,0,0,0.55)",
    color: "#7a2417",
    fontFamily: CMD_MONO,
    fontWeight: 800,
    letterSpacing: "0.1em",
    textTransform: "uppercase",
  },
  arrow: {
    background: CMD_PANEL,
    border: `1px solid ${CMD_BRASS_LINE}`,
    borderRadius: "999px",
    color: CMD_BRASS,
  },
  // The markers and Skip sit on the notice's dark backdrop, not on the table, so they take light colours.
  dot: { on: CMD_RED, off: "rgba(243,234,214,0.3)", radius: "999px" },
  skip: { color: "#c9d3d6", fontFamily: CMD_MONO, letterSpacing: "0.08em", textTransform: "uppercase" },
});
