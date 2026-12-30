/*! Open Historia — AI Command: its banners behind the vault door © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The update that let computer nations give their own orders and gave the
// player an AI Command desk is drawn as a plotting table in a signals room:
// deep navy under a fine chart grid, brass instruments and rangefinder rings,
// cream order chits pinned to the board with brass pins, signal red for wars
// and lamps, sky blue for staff orders and mint for confirmed ones. Three
// scenes, one a banner (notes.js `scene`):
//
//   staff     the table comes alive: one computer nation marches a counter to a
//             key settlement and its capture ring fills under a planted
//             pennant, another attacks and pushes an enemy counter back, a new
//             counter is raised at its post with a tick, and the war signal
//             mast raises a red pennant, calling two allied tokens in
//   command   the AI Command console: a pinned directive chit, the typed ask
//             and reply, a four-row plan (troops, raising, construction, war)
//             whose boxes tick in turn — construction left off with its lever
//             — three permission levers switched on and the red Execute
//             plunger pressed, ticked and ringed
//   engine    orders first: a pinned manual order sits over two dim staff draft
//             slips, the brass gear turns and a check stamps the period
//             resolved, then the telegraph tape types out the story; beneath
//             it a new counter rises from its key settlement (ticked) while a
//             dashed, conjured counter is struck through
//
// With Reduce motion nothing moves: each page is drawn where it ends.

import React from "react";

import { Brackets, FeatureCards, Plate, Reveal, Rule, forever, motion, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { CMD_BRASS, CMD_BRASS_DARK, CMD_BRASS_LINE, CMD_CREAM, CMD_CREAM_DIM, CMD_DEEP, CMD_FACE, CMD_FAINT, CMD_GRID, CMD_GROUND, CMD_MINT, CMD_MONO, CMD_PANEL, CMD_RED, CMD_SCENE, CMD_SKY, CMD_SOFT } from "./commandTableChrome.js";

// The theme's own motions, beside the kit's: a counter sliding in, a counter
// giving ground, a line of type filling from the left, a capture arc drawing
// round, a lever throwing, the Execute plunger pressing.
const STYLE_ID = "oh-update-command-table-styles";
if (typeof document !== "undefined" && !document.getElementById(STYLE_ID)) {
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
  @keyframes ohCmdSlide { from { transform: translateX(var(--oh-cmd-from, -60px)); } to { transform: translateX(0); } }
  @keyframes ohCmdGive { from { transform: translateX(0); } to { transform: translateX(var(--oh-cmd-give, 16px)); } }
  @keyframes ohCmdRise { from { opacity: 0; transform: translateY(var(--oh-cmd-rise, 14px)); } to { opacity: 1; transform: translateY(0); } }
  @keyframes ohCmdFill { from { transform: scaleX(0); } to { transform: scaleX(var(--oh-cmd-to, 1)); } }
  @keyframes ohCmdArc { from { stroke-dashoffset: var(--oh-cmd-circ, 239); } to { stroke-dashoffset: var(--oh-cmd-to, 0); } }
  @keyframes ohCmdPress { 0% { transform: scale(1); } 35% { transform: scale(0.84); } 100% { transform: scale(1); } }
  `;
  document.head.appendChild(style);
}

// A repeating motion of the theme's own, its timing given in full.
const loop = (still, name, ms, delay = 0, timing = "cubic-bezier(0.4, 0, 0.2, 1)") => (still ? {} : { animation: [name, `${ms}ms`, timing, `${delay}ms`, "infinite", "both"].join(" ") });

// A line drawn along itself: `length` at least as long as the line.
const drawn = (still, length, duration, delay) => (still
  ? {}
  : { strokeDasharray: length, "--oh-upd-length": length, ...motion(still, "ohUpdDraw", duration, delay, "cubic-bezier(0.45, 0, 0.2, 1)") });

// Behind the whole page: the table's chart grid, two brass plotting dials and the corner rivets.
const TableTop = () => (
  <svg aria-hidden="true" preserveAspectRatio="xMidYMid slice" style={{ height: "100%", inset: 0, pointerEvents: "none", position: "absolute", width: "100%" }} viewBox="0 0 800 640">
    <rect fill={CMD_GROUND} height="640" width="800" />
    {Array.from({ length: 20 }, (_, at) => <line key={`v${at}`} stroke={CMD_GRID} x1={at * 42 + 4} x2={at * 42 + 4} y1="0" y2="640" />)}
    {Array.from({ length: 16 }, (_, at) => <line key={`h${at}`} stroke={CMD_GRID} x1="0" x2="800" y1={at * 42 + 4} y2={at * 42 + 4} />)}
    <g opacity="0.62" transform="translate(668 84)">
      <circle fill="none" r="104" stroke={CMD_BRASS_LINE} strokeWidth="1" />
      <circle fill="none" r="78" stroke={CMD_BRASS_LINE} strokeDasharray="2 6" strokeWidth="1" />
      <circle fill="none" r="46" stroke="rgba(223,178,92,0.2)" strokeWidth="1" />
      {Array.from({ length: 36 }, (_, at) => {
        const turn = (at * Math.PI) / 18;
        const long = at % 3 === 0;
        return <line key={at} stroke={CMD_BRASS_LINE} strokeWidth={long ? 1.3 : 0.9} x1={Math.sin(turn) * 100} x2={Math.sin(turn) * (long ? 110 : 106)} y1={-Math.cos(turn) * 100} y2={-Math.cos(turn) * (long ? 110 : 106)} />;
      })}
      <path d="M0 -72 L9 -9 L72 0 L9 9 L0 72 L-9 9 L-72 0 L-9 -9 Z" fill="rgba(223,178,92,0.06)" stroke={CMD_BRASS_LINE} strokeWidth="1" />
      <circle cx="0" cy="0" fill={CMD_BRASS} r="2.4" />
    </g>
    <g opacity="0.5" transform="translate(92 588)">
      <circle fill="none" r="98" stroke={CMD_BRASS_LINE} strokeWidth="1" />
      <circle fill="none" r="68" stroke={CMD_BRASS_LINE} strokeDasharray="2 6" strokeWidth="1" />
      <circle fill="none" r="38" stroke="rgba(223,178,92,0.2)" strokeWidth="1" />
      {Array.from({ length: 24 }, (_, at) => {
        const turn = (at * Math.PI) / 12;
        return <line key={at} stroke={CMD_BRASS_LINE} strokeWidth="1" x1={Math.sin(turn) * 92} x2={Math.sin(turn) * 98} y1={-Math.cos(turn) * 92} y2={-Math.cos(turn) * 98} />;
      })}
    </g>
    {[[26, 26], [774, 26], [26, 614], [774, 614]].map(([cx, cy]) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} fill={CMD_BRASS} opacity="0.55" r="3" />)}
  </svg>
);

// The brass plotting dial beside the title.
const PlotDial = ({ size = 60 }) => (
  <svg aria-hidden="true" height={size} viewBox="0 0 64 64" width={size} style={{ display: "block" }}>
    <circle cx="32" cy="32" fill={CMD_PANEL} r="29" stroke={CMD_BRASS} strokeWidth="2.4" />
    <circle cx="32" cy="32" fill="none" r="23.5" stroke={CMD_BRASS_LINE} strokeDasharray="2 3" strokeWidth="1.4" />
    {Array.from({ length: 16 }, (_, at) => {
      const turn = (at * Math.PI) / 8;
      const long = at % 4 === 0;
      return <line key={at} stroke={CMD_BRASS} strokeWidth={long ? 2 : 1.1} x1={32 + Math.sin(turn) * 20} x2={32 + Math.sin(turn) * (long ? 24 : 22)} y1={32 - Math.cos(turn) * 20} y2={32 - Math.cos(turn) * (long ? 24 : 22)} />;
    })}
    <path d="M32 12 L35.6 32 L32 52 L28.4 32 Z" fill={CMD_RED} />
    <path d="M32 52 L35.6 32 L28.4 32 Z" fill={CMD_CREAM} />
    <circle cx="32" cy="32" fill={CMD_BRASS} r="3.6" stroke={CMD_DEEP} strokeWidth="1.2" />
    <circle cx="32" cy="32" fill={CMD_DEEP} r="1.2" />
  </svg>
);

// A brass lamp board in the header's corner: four signal lamps, the red one lit.
const SignalLamps = () => (
  <svg aria-hidden="true" height="30" viewBox="0 0 100 32" width="100" style={{ display: "block" }}>
    <rect fill={CMD_PANEL} height="26" rx="4" stroke={CMD_BRASS_LINE} strokeWidth="1.2" width="97" x="1.5" y="3" />
    {[[16, CMD_RED], [38, CMD_BRASS], [60, CMD_MINT], [82, "rgba(240,244,242,0.18)"]].map(([cx, colour], at) => (
      <g key={cx}>
        <circle cx={cx} cy="16" fill={CMD_DEEP} r="7" stroke={CMD_BRASS_LINE} strokeWidth="1.2" />
        <circle cx={cx} cy="16" fill={colour} r={at === 3 ? 3.4 : 4.4} />
        {at === 0 && <circle cx={cx} cy="16" fill="none" r="4.4" stroke={CMD_RED} strokeWidth="1.6" />}
      </g>
    ))}
    <circle cx="16" cy="16" fill="none" r="9" stroke={CMD_RED} strokeWidth="1.2" opacity="0.5" />
  </svg>
);

// The table's chart inside every scene: grid, a coastline and its shelf, edge ticks and rivets.
const Scene = ({ children }) => (
  <svg aria-hidden="true" className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" style={{ display: "block", height: "100%", width: "100%" }} viewBox="0 0 800 210">
    <rect fill={CMD_SCENE} height="210" width="800" />
    <path d="M0 34 C84 22 150 46 228 40 S388 14 468 28 S612 62 700 46 S780 26 800 34 V210 H0 Z" fill="#0e2433" stroke="rgba(118,185,224,0.18)" strokeWidth="1.3" />
    <path d="M0 46 C90 36 154 58 232 52 S386 28 464 40 S610 74 702 58 S784 40 800 46" fill="none" stroke="rgba(118,185,224,0.1)" strokeDasharray="3 5" strokeWidth="1.1" />
    {Array.from({ length: 21 }, (_, at) => <line key={`gv${at}`} stroke={CMD_GRID} x1={at * 40} x2={at * 40} y1="0" y2="210" />)}
    {Array.from({ length: 6 }, (_, at) => <line key={`gh${at}`} stroke={CMD_GRID} x1="0" x2="800" y1={at * 40} y2={at * 40} />)}
    {Array.from({ length: 33 }, (_, at) => <line key={`tk${at}`} stroke={at % 4 === 0 ? "rgba(223,178,92,0.4)" : "rgba(223,178,92,0.16)"} x1={at * 25} x2={at * 25} y1="210" y2={at % 4 === 0 ? 200 : 205} />)}
    {[[18, 18], [782, 18], [18, 192], [782, 192]].map(([cx, cy]) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} fill={CMD_BRASS} opacity="0.5" r="2.6" />)}
    {children}
  </svg>
);

// A formation counter on the table: a small block in its side's colour with the role's mark.
const Counter = ({ x, y, fill = CMD_SKY, kind = "infantry" }) => (
  <g>
    <rect fill={fill} height="23" rx="2" stroke={CMD_CREAM} strokeWidth="1.3" width="36" x={x} y={y} />
    {kind === "infantry" && <path d={`M${x + 7} ${y + 5} L${x + 29} ${y + 18} M${x + 29} ${y + 5} L${x + 7} ${y + 18}`} fill="none" stroke={CMD_DEEP} strokeWidth="1.5" />}
    {kind === "armour" && <ellipse cx={x + 18} cy={y + 11.5} fill="none" rx="9" ry="5.6" stroke={CMD_DEEP} strokeWidth="1.5" />}
  </g>
);

// A key settlement: a brass diamond on the table. The rotation is a CSS transform about the
// rect's own middle (the kit makes every part of a theme's SVG turn about its own centre).
const KeyNode = ({ cx, cy, r = 8 }) => (
  <g>
    <rect fill={CMD_PANEL} height={r * 2} stroke={CMD_BRASS} strokeWidth="2" style={{ transform: "rotate(45deg)" }} width={r * 2} x={cx - r} y={cy - r} />
    <rect fill={CMD_BRASS} height={r * 0.84} style={{ transform: "rotate(45deg)" }} width={r * 0.84} x={cx - r * 0.42} y={cy - r * 0.42} />
  </g>
);

// A mint tick: an order confirmed, a call answered, a period resolved.
const TickBadge = ({ cx, cy, r = 8, style = null }) => (
  <g style={style}>
    <circle cx={cx} cy={cy} fill={CMD_MINT} r={r} stroke={CMD_SCENE} strokeWidth="1.6" />
    <path d={`M${cx - r * 0.42} ${cy} l${r * 0.32} ${r * 0.34} ${r * 0.6} -${r * 0.68}`} fill="none" stroke={CMD_DEEP} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
  </g>
);

// Two counters clashing: a small star of impact.
const Burst = ({ cx, cy, r = 12, style = null }) => (
  <g style={style}>
    {Array.from({ length: 8 }, (_, at) => {
      const turn = (at * Math.PI) / 4;
      return <line key={at} stroke={CMD_RED} strokeLinecap="round" strokeWidth="2" x1={cx + Math.cos(turn) * r * 0.45} x2={cx + Math.cos(turn) * r} y1={cy + Math.sin(turn) * r * 0.45} y2={cy + Math.sin(turn) * r} />;
    })}
    <circle cx={cx} cy={cy} fill={CMD_BRASS} r={r * 0.32} />
  </g>
);

// An ally answering the call: a small pennant token with its tick.
const AllyToken = ({ x, y, fill, still, delay }) => (
  <g>
    <g style={motion(still, "ohCmdRise", 620, delay, "cubic-bezier(0.2, 0.7, 0.2, 1)")}>
      <rect fill={fill} height="22" rx="3" stroke={CMD_CREAM} strokeWidth="1.2" width="30" x={x} y={y} />
      <path d={`M${x + 8} ${y + 16} V${y + 6} M${x + 8} ${y + 7} h8 l-2.5 2.5 2.5 2.5 h-8`} fill="none" stroke={CMD_DEEP} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" />
    </g>
    <TickBadge cx={x + 27} cy={y + 19} r={7.5} style={motion(still, "ohUpdStamp", 460, delay + 380)} />
  </g>
);

// Staff: the table's nations move themselves — march, capture, attack, raise, declare war and call allies.
const StaffScene = ({ still }) => (
  <Scene>
    {/* rangefinder rings around the key settlement */}
    <circle cx="510" cy="92" fill="none" r="62" stroke={CMD_BRASS_LINE} strokeDasharray="2 6" strokeWidth="1.1" style={loop(still, "ohUpdPulse", 3400, 0, "cubic-bezier(0.4, 0, 0.6, 1)")} />
    <circle cx="510" cy="92" fill="none" r="46" stroke="rgba(223,178,92,0.22)" strokeWidth="1" />
    <circle cx="510" cy="92" fill="none" r="30" stroke="rgba(223,178,92,0.16)" strokeWidth="1" />

    {/* a computer nation marches on the key: route, sliding counter, capture arc and planted pennant */}
    <path d="M292 84 C334 88 378 92 422 92" fill="none" stroke={CMD_BRASS} strokeDasharray="2 6" strokeLinecap="round" strokeWidth="2.2" style={motion(still, "ohUpdFade", 500, 250)} />
    <path d="M424 92 l-10 -5 M424 92 l-10 5" fill="none" stroke={CMD_BRASS} strokeLinecap="round" strokeWidth="2.2" style={motion(still, "ohUpdFade", 300, 620)} />
    <g style={still ? null : { "--oh-cmd-from": "-176px", ...motion(still, "ohCmdSlide", 1700, 320, "cubic-bezier(0.25, 0.7, 0.2, 1)") }}>
      <Counter fill={CMD_SKY} x={424} y={64} />
    </g>
    <circle cx="510" cy="92" fill="none" r="38" stroke="rgba(240,244,242,0.14)" strokeWidth="4.5" />
    <circle
      cx="510" cy="92" fill="none" r="38" stroke={CMD_SKY} strokeLinecap="round" strokeWidth="4.5" transform="rotate(-90 510 92)"
      style={still ? { strokeDasharray: 239, strokeDashoffset: 76 } : { strokeDasharray: 239, "--oh-cmd-circ": 239, "--oh-cmd-to": 76, ...motion(still, "ohCmdArc", 2000, 1050, "cubic-bezier(0.3, 0, 0.2, 1)") }}
    />
    <KeyNode cx={510} cy={92} r={10} />
    <g style={motion(still, "ohUpdStamp", 560, 2850)}>
      <path d="M510 82 V54" stroke={CMD_CREAM} strokeLinecap="round" strokeWidth="2" />
      <path d="M510 55 L533 62 L510 69 Z" fill={CMD_SKY} stroke={CMD_CREAM} strokeWidth="1.2" />
    </g>

    {/* another attacks and pushes an enemy counter back */}
    <path d="M302 158 C326 160 350 160 372 158" fill="none" stroke={CMD_BRASS} strokeDasharray="2 6" strokeLinecap="round" strokeWidth="2.2" style={motion(still, "ohUpdFade", 500, 900)} />
    <path d="M372 158 l-9 -4.5 M372 158 l-9 4.5" fill="none" stroke={CMD_BRASS} strokeLinecap="round" strokeWidth="2.2" style={motion(still, "ohUpdFade", 300, 1200)} />
    <g style={still ? null : { "--oh-cmd-from": "-54px", ...motion(still, "ohCmdSlide", 1300, 980, "cubic-bezier(0.25, 0.7, 0.2, 1)") }}>
      <Counter fill={CMD_MINT} x={322} y={146} />
    </g>
    <g style={still ? { transform: "translateX(16px)" } : { "--oh-cmd-give": "16px", ...motion(still, "ohCmdGive", 900, 2250, "cubic-bezier(0.3, 0, 0.2, 1)") }}>
      <Counter fill={CMD_RED} x={400} y={146} />
    </g>
    <Burst cx={389} cy={157} r={12} style={loop(still, "ohUpdTwinkle", 1300, 1900, "cubic-bezier(0.4, 0, 0.6, 1)")} />

    {/* raising at a key settlement: a new counter rises from its post and is ticked */}
    <circle cx="228" cy="171" fill="none" r="15" stroke={CMD_BRASS_LINE} strokeDasharray="2 4" strokeWidth="1.2" />
    <path d="M228 172 V158" fill="none" stroke={CMD_BRASS_LINE} strokeDasharray="2 3" strokeWidth="1.6" />
    <KeyNode cx={228} cy={171} r={6} />
    <g style={motion(still, "ohCmdRise", 900, 2450, "cubic-bezier(0.2, 0.7, 0.2, 1)")}>
      <Counter fill={CMD_SKY} x={214} y={124} />
      <path d="M262 128 V142 M255 135 H269" fill="none" stroke={CMD_BRASS} strokeLinecap="round" strokeWidth="2.6" />
    </g>
    <TickBadge cx={270} cy={156} r={8} style={motion(still, "ohUpdStamp", 480, 3050)} />

    {/* a war declared: the signal mast raises the red pennant and its lamp rings */}
    <g style={motion(still, "ohCmdRise", 900, 1500, "cubic-bezier(0.2, 0.7, 0.2, 1)")}>
      <path d="M574 108 V38" stroke={CMD_BRASS} strokeLinecap="round" strokeWidth="2.4" />
      <path d="M574 40 L596 46 L574 52 Z" fill={CMD_RED} stroke={CMD_CREAM} strokeWidth="1" />
      <circle cx="574" cy="108" fill={CMD_BRASS} r="4" />
    </g>
    <circle cx="582" cy="46" fill="none" r="13" stroke={CMD_RED} strokeWidth="1.8" style={loop(still, "ohUpdRing", 2400, 1750, "cubic-bezier(0.2, 0.7, 0.2, 1)")} />

    {/* defensive allies are called in and answer */}
    <path d="M568 112 C554 124 544 132 538 144" fill="none" stroke={CMD_BRASS} strokeDasharray="2 4" strokeLinecap="round" strokeWidth="1.8" style={drawn(still, 40, 480, 2400)} />
    <path d="M580 112 C590 126 588 140 582 152" fill="none" stroke={CMD_BRASS} strokeDasharray="2 4" strokeLinecap="round" strokeWidth="1.8" style={drawn(still, 46, 480, 2550)} />
    <AllyToken delay={2850} fill={CMD_MINT} still={still} x={522} y={144} />
    <AllyToken delay={3020} fill={CMD_CREAM} still={still} x={566} y={154} />
  </Scene>
);

// One row of the plan in the console: checkbox, icon, text bar and, after Execute, a tick (or an off dash).
const PlanRow = ({ y, kind, width, tick = "mint", still, delay }) => (
  <g style={motion(still, "ohCmdRise", 520, delay, "cubic-bezier(0.2, 0.7, 0.2, 1)")}>
    <rect fill={CMD_DEEP} height="14" rx="2" stroke={tick === "off" ? "rgba(223,178,92,0.45)" : CMD_BRASS_LINE} strokeWidth="1.1" width="14" x="248" y={y - 7} />
    <g transform={`translate(270 ${y - 8})`}>
      {kind === "troops" && (
        <g fill="none" stroke={CMD_MINT} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8">
          <rect height="10" rx="1.5" width="16" x="0" y="3" />
          <path d="M3 6 L13 10 M13 6 L3 10" />
        </g>
      )}
      {kind === "raise" && (
        <g fill="none" strokeLinecap="round" strokeWidth="1.9">
          <path d="M2 11 L8 5 L14 11 M8 5 V15" stroke={CMD_MINT} />
          <path d="M13 3 H19 M16 0 V6" stroke={CMD_BRASS} />
        </g>
      )}
      {kind === "build" && (
        <g fill="none" stroke={tick === "off" ? CMD_BRASS : CMD_MINT} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8">
          <path d="M0 15 V8 L5 11 V8 L10 11 V6 H15 V15 Z" />
          <path d="M12 6 V2 H16 V6" />
        </g>
      )}
      {kind === "war" && (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8">
          <path d="M3 16 V2" stroke={CMD_RED} />
          <path d="M3 3 H14 L11 6.5 L14 10 H3 Z" fill={CMD_RED} stroke={CMD_RED} />
        </g>
      )}
    </g>
    <rect fill={tick === "off" ? "rgba(240,244,242,0.28)" : "rgba(240,244,242,0.62)"} height="6" rx="3" width={width} x="294" y={y - 3} />
    {tick === "mint" && <TickBadge cx={255} cy={y} r={8.5} style={motion(still, "ohUpdStamp", 460, delay + 780)} />}
    {tick === "off" && (
      <g style={motion(still, "ohUpdFade", 320, delay + 700)}>
        <line stroke={CMD_BRASS} strokeLinecap="round" strokeWidth="2.4" x1="251" x2="259" y1={y} y2={y} />
      </g>
    )}
  </g>
);

// Command: the AI Command console — ask, reply, four-item plan, permission levers, Execute.
const CommandScene = ({ still }) => (
  <Scene>
    {/* the plan console: typed ask, reply and the four-item plan */}
    <rect fill={CMD_PANEL} height="154" rx="6" stroke={CMD_BRASS} strokeWidth="1.6" width="274" x="234" y="32" />
    <rect fill="none" height="144" rx="4" stroke={CMD_BRASS_LINE} strokeDasharray="3 4" strokeWidth="1" width="264" x="239" y="37" />
    {[[300, 43], [380, 43], [460, 43]].map(([cx, cy]) => <circle key={cx} cx={cx} cy={cy} fill={CMD_BRASS} r="1.8" />)}
    <circle cx="487" cy="43" fill={CMD_RED} r="3.4" style={loop(still, "ohUpdPulse", 1800, 0, "cubic-bezier(0.4, 0, 0.6, 1)")} />
    {/* the ask */}
    <path d="M252 63 L260 69 L252 75" fill="none" stroke={CMD_BRASS} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
    <rect fill={CMD_CREAM} height="7" rx="3.5" width="160" x="268" y="66" style={still ? {} : { transformOrigin: "0% 50%", "--oh-cmd-to": 1, ...motion(still, "ohCmdFill", 700, 480, "cubic-bezier(0.2, 0.7, 0.2, 1)") }} />
    {/* the reply */}
    <rect fill="rgba(240,244,242,0.5)" height="6" rx="3" width="204" x="268" y="82" style={still ? {} : { transformOrigin: "0% 50%", "--oh-cmd-to": 1, ...motion(still, "ohCmdFill", 760, 900, "cubic-bezier(0.2, 0.7, 0.2, 1)") }} />
    <rect fill="rgba(240,244,242,0.36)" height="6" rx="3" width="150" x="268" y="94" style={still ? {} : { transformOrigin: "0% 50%", "--oh-cmd-to": 1, ...motion(still, "ohCmdFill", 760, 1100, "cubic-bezier(0.2, 0.7, 0.2, 1)") }} />
    <line stroke={CMD_BRASS_LINE} x1="248" x2="494" y1="106" y2="106" />
    <PlanRow delay={1300} kind="troops" still={still} tick="mint" width={130} y={119} />
    <PlanRow delay={1440} kind="raise" still={still} tick="mint" width={112} y={136} />
    <PlanRow delay={1580} kind="build" still={still} tick="off" width={136} y={153} />
    <PlanRow delay={1720} kind="war" still={still} tick="mint" width={96} y={170} />

    {/* the pinned directive chit over the console's corner */}
    <g style={{ transform: "rotate(-5deg)", ...motion(still, "ohUpdStamp", 640, 200) }}>
      <rect fill={CMD_DEEP} height="50" opacity="0.5" rx="2" width="82" x="200" y="10" />
      <rect fill={CMD_CREAM} height="50" rx="2" stroke="#c9bda1" strokeWidth="1" width="82" x="196" y="6" />
      <rect fill={CMD_RED} height="9" rx="1" width="82" x="196" y="6" />
      <path d="M206 26 H262 M206 34 H252 M206 42 H244" stroke="rgba(22,36,46,0.55)" strokeLinecap="round" strokeWidth="3" />
      <circle cx="237" cy="22" fill={CMD_BRASS} r="5" stroke={CMD_DEEP} strokeWidth="1.2" />
    </g>

    {/* permission levers: troops, raising, war on; construction left off */}
    <rect fill={CMD_PANEL} height="96" rx="6" stroke={CMD_BRASS_LINE} strokeWidth="1.5" width="64" x="520" y="34" />
    {[54, 72, 90, 108].map((cy) => <rect key={cy} fill={CMD_DEEP} height="9" rx="4.5" stroke="rgba(223,178,92,0.25)" strokeWidth="1" width="34" x="533" y={cy - 4.5} />)}
    {[[54, true, 1900], [72, true, 2050], [90, false, 0], [108, true, 2350]].map(([cy, on, delay]) => (
      on
        ? (
          <g key={cy} style={still ? null : { "--oh-cmd-from": "-13px", ...motion(still, "ohCmdSlide", 420, delay, "cubic-bezier(0.2, 0.7, 0.2, 1)") }}>
            <circle cx="562" cy={cy} fill={CMD_BRASS} r="6" stroke={CMD_DEEP} strokeWidth="1.2" />
            <circle cx="562" cy={cy} fill={CMD_DEEP} opacity="0.45" r="2" />
          </g>
        )
        : <circle key={cy} cx="548" cy={cy} fill="#5d6c74" r="6" stroke={CMD_DEEP} strokeWidth="1.2" />
    ))}

    {/* the Execute plunger: pressed, ticked, ringed */}
    <path d="M508 160 C518 160 522 160 530 160" fill="none" stroke={CMD_BRASS} strokeDasharray="2 4" strokeLinecap="round" strokeWidth="1.8" style={drawn(still, 26, 320, 2650)} />
    <g style={motion(still, "ohCmdPress", 700, 2850, "cubic-bezier(0.3, 0, 0.2, 1)")}>
      <circle cx="558" cy="160" fill={CMD_PANEL} r="24" stroke={CMD_BRASS} strokeWidth="2.2" />
      <circle cx="558" cy="160" fill={CMD_RED} r="17" stroke={CMD_CREAM} strokeWidth="1.2" />
    </g>
    <path d="M549 160 l6 7 12 -14" fill="none" stroke={CMD_CREAM} strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" style={motion(still, "ohUpdFade", 240, 3320)} />
    <circle cx="558" cy="160" fill="none" r="26" stroke={CMD_RED} strokeWidth="1.8" style={loop(still, "ohUpdRing", 2200, 3500, "cubic-bezier(0.2, 0.7, 0.2, 1)")} />
  </Scene>
);

// Engine: a manual order sits on top of the draft slips, the gear resolves the period, then the tape types the story.
const EngineScene = ({ still }) => (
  <Scene>
    {/* two dim staff draft slips under a pinned manual order */}
    <g style={{ transform: "rotate(8deg)", ...motion(still, "ohUpdFade", 500, 250) }}>
      <rect fill="#143547" height="72" rx="2" stroke="rgba(118,185,224,0.5)" strokeWidth="1.2" width="86" x="222" y="36" />
      <path d="M234 58 H286 M234 68 H276 M234 78 H280" stroke="rgba(240,244,242,0.3)" strokeLinecap="round" strokeWidth="3" />
    </g>
    <g style={{ transform: "rotate(4deg)", ...motion(still, "ohUpdFade", 500, 420) }}>
      <rect fill="#173c51" height="72" rx="2" stroke="rgba(118,185,224,0.6)" strokeWidth="1.2" width="86" x="216" y="34" />
      <path d="M228 56 H280 M228 66 H270 M228 76 H274" stroke="rgba(240,244,242,0.36)" strokeLinecap="round" strokeWidth="3" />
    </g>
    <g style={{ transform: "rotate(-4deg)", ...motion(still, "ohUpdStamp", 640, 620) }}>
      <rect fill={CMD_DEEP} height="76" opacity="0.45" rx="2" width="98" x="212" y="40" />
      <rect fill={CMD_CREAM} height="76" rx="2" stroke="#c9bda1" strokeWidth="1" width="98" x="208" y="36" />
      <rect fill={CMD_RED} height="12" rx="1" width="98" x="208" y="36" />
      <path d="M220 62 H292 M220 72 H280 M220 82 H286" stroke="rgba(22,36,46,0.55)" strokeLinecap="round" strokeWidth="3.2" />
      <path d="M288 42 l2 4 4.4 .5 -3.2 3 .9 4.4 -4.1 -2.3 -4.1 2.3 .9 -4.4 -3.2 -3 4.4 -.5 z" fill={CMD_CREAM} />
      <circle cx="257" cy="42" fill={CMD_BRASS} r="5" stroke={CMD_DEEP} strokeWidth="1.2" />
    </g>

    {/* route from the order stack to the resolver */}
    <path d="M310 96 C326 96 336 100 350 100" fill="none" stroke={CMD_BRASS} strokeDasharray="2 5" strokeLinecap="round" strokeWidth="2.2" style={drawn(still, 42, 500, 900)} />
    <path d="M352 100 l-9 -4.5 M352 100 l-9 4.5" fill="none" stroke={CMD_BRASS} strokeLinecap="round" strokeWidth="2.2" style={motion(still, "ohUpdFade", 260, 1350)} />

    {/* the brass gear turns and a mint check stamps the period resolved */}
    <circle cx="400" cy="100" fill="none" r="44" stroke={CMD_BRASS_LINE} strokeDasharray="2 7" strokeWidth="1.1" style={loop(still, "ohUpdPulse", 3600, 0, "cubic-bezier(0.4, 0, 0.6, 1)")} />
    <g style={forever(still, "ohUpdSpin", 18000, 0, "linear")}>
      {Array.from({ length: 10 }, (_, at) => {
        const turn = (at * Math.PI) / 5;
        const cos = Math.cos(turn);
        const sin = Math.sin(turn);
        const corners = [[-4, -38], [4, -38], [4, -26], [-4, -26]]
          .map(([x, y]) => `${(400 + x * cos - y * sin).toFixed(2)},${(100 + x * sin + y * cos).toFixed(2)}`);
        return <path key={at} d={`M${corners.join(" L")} Z`} fill="#122b3c" stroke={CMD_BRASS} strokeLinejoin="round" strokeWidth="1.4" />;
      })}
      <circle cx="400" cy="100" fill="#122b3c" r="28" stroke={CMD_BRASS} strokeWidth="2" />
      <circle cx="400" cy="100" fill="none" r="20" stroke={CMD_BRASS_LINE} strokeDasharray="3 4" strokeWidth="1.2" />
    </g>
    <g style={motion(still, "ohUpdStamp", 420, 2150)}>
      <circle cx="400" cy="100" fill={CMD_DEEP} r="13" stroke={CMD_BRASS_LINE} strokeWidth="1.2" />
      <TickBadge cx={400} cy={100} r={11} />
    </g>

    {/* the resolved period is handed to the tape */}
    <path d="M444 98 C452 98 456 86 466 82" fill="none" stroke={CMD_BRASS} strokeDasharray="2 5" strokeLinecap="round" strokeWidth="2.2" style={drawn(still, 28, 480, 1750)} />
    <path d="M466 82 l-8 -5 M466 82 l-10 1" fill="none" stroke={CMD_BRASS} strokeLinecap="round" strokeWidth="2.2" style={motion(still, "ohUpdFade", 240, 2150)} />

    {/* the telegraph tape: the story is typed after the fact */}
    <g style={motion(still, "ohCmdRise", 520, 2200, "cubic-bezier(0.2, 0.7, 0.2, 1)")}>
      <rect fill={CMD_DEEP} height="56" opacity="0.45" rx="2" width="138" x="472" y="42" />
      <rect fill={CMD_CREAM} height="56" rx="2" stroke="#c9bda1" strokeWidth="1" width="138" x="468" y="38" />
      <rect fill={CMD_RED} height="8" rx="1" width="138" x="468" y="38" />
      {[0, 1, 2].map((at) => (
        <rect
          key={at}
          fill={at === 0 ? "#16242e" : "rgba(22,36,46,0.55)"}
          height="6" rx="3"
          style={still ? {} : { transformOrigin: "0% 50%", "--oh-cmd-to": 1, ...motion(still, "ohCmdFill", 520, 2600 + at * 240, "cubic-bezier(0.2, 0.7, 0.2, 1)") }}
          width={[118, 96, 74][at]} x="480" y={56 + at * 12}
        />
      ))}
    </g>
    {/* the feed strip and teleprinter */}
    <rect fill={CMD_CREAM_DIM} height="48" width="18" x="548" y="94" />
    <line stroke="rgba(22,36,46,0.25)" strokeWidth="1" x1="552" x2="552" y1="94" y2="142" />
    <line stroke="rgba(22,36,46,0.25)" strokeWidth="1" x1="562" x2="562" y1="94" y2="142" />
    <g style={motion(still, "ohUpdFade", 500, 2450)}>
      <rect fill={CMD_PANEL} height="36" rx="5" stroke={CMD_BRASS} strokeWidth="1.8" x="496" y="140" />
      <circle cx="514" cy="158" fill={CMD_CREAM} r="9" stroke={CMD_BRASS} strokeWidth="1.6" />
      <circle cx="514" cy="158" fill="none" r="3" stroke={CMD_BRASS_DARK} strokeWidth="1.2" />
      <rect fill={CMD_DEEP} height="8" rx="2" stroke={CMD_BRASS_LINE} strokeWidth="1" width="44" x="530" y="148" />
      {[536, 548, 560].map((x) => <rect key={x} fill={CMD_BRASS} height="9" rx="1.6" width="8" x={x} y="162" />)}
      <circle cx="586" cy="150" fill={CMD_RED} r="3.4" style={loop(still, "ohUpdPulse", 1600, 2600, "cubic-bezier(0.4, 0, 0.6, 1)")} />
    </g>

    {/* raised through the normal system at a key settlement, ticked */}
    <circle cx="228" cy="173" fill="none" r="15" stroke={CMD_BRASS_LINE} strokeDasharray="2 4" strokeWidth="1.2" />
    <KeyNode cx={228} cy={173} r={6} />
    <g style={motion(still, "ohCmdRise", 900, 3450, "cubic-bezier(0.2, 0.7, 0.2, 1)")}>
      <Counter fill={CMD_MINT} x={214} y={132} />
      <path d="M262 136 V150 M255 143 H269" fill="none" stroke={CMD_BRASS} strokeLinecap="round" strokeWidth="2.6" />
    </g>
    <TickBadge cx={270} cy={164} r={8} style={motion(still, "ohUpdStamp", 480, 4050)} />

    {/* a conjured formation: dashed and struck through */}
    <g style={motion(still, "ohUpdFade", 420, 3700)}>
      <rect fill="none" height="23" rx="2" stroke={CMD_FAINT} strokeDasharray="3 3" strokeWidth="1.4" width="36" x="314" y="146" />
      <circle cx="332" cy="157.5" fill={CMD_SCENE} fillOpacity="0.5" r="16" stroke={CMD_RED} strokeWidth="2" />
      <line stroke={CMD_RED} strokeLinecap="round" strokeWidth="2.2" x1="321" x2="343" y1="146.5" y2="168.5" />
    </g>
  </Scene>
);

const SCENES = Object.freeze({ staff: StaffScene, command: CommandScene, engine: EngineScene });

const CommandTable = ({ banner, update }) => {
  const still = useStill();
  const narrow = useNarrow();
  const Scene = SCENES[banner.scene] ?? StaffScene;
  const sections = banner.sections ?? [];
  return (
    <Plate surface={{ background: CMD_GROUND, border: "1px solid rgba(223,178,92,0.36)", borderRadius: "8px" }}>
      <TableTop />
      <div aria-hidden="true" style={{ border: "1px solid rgba(223,178,92,0.22)", borderRadius: "5px", inset: "0.48rem", pointerEvents: "none", position: "absolute" }} />
      <Brackets colour={CMD_BRASS} inset="0.8rem" length="1.4rem" thickness={1.5} />
      <div style={{ fontFamily: CMD_FACE, padding: narrow ? "1.55rem 1.15rem 1.3rem" : "1.85rem 2rem 1.65rem", position: "relative" }}>
        <Reveal delay={120} style={{ alignItems: "center", display: "flex", gap: narrow ? "0.7rem" : "0.95rem" }}>
          <span style={{ flex: "0 0 auto", ...motion(still, "ohUpdTurn", 900, 160) }}>
            <PlotDial size={narrow ? 48 : 60} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: CMD_BRASS, fontFamily: CMD_MONO, fontSize: narrow ? "0.62rem" : "0.72rem", fontWeight: 700, letterSpacing: narrow ? "0.1em" : "0.2em", textTransform: "uppercase" }}>
              Major update{update.date ? <> · {noticeDate(update.date)}</> : null}
            </div>
            <div style={{ color: CMD_CREAM, fontFamily: CMD_FACE, fontSize: narrow ? "1.5rem" : "clamp(1.8rem, 4.4vw, 2.45rem)", fontWeight: 800, letterSpacing: "0.015em", lineHeight: 1.04, marginTop: "0.14rem", textTransform: "uppercase" }}>{banner.title}</div>
            {banner.subtitle && <div style={{ color: CMD_SOFT, fontFamily: CMD_MONO, fontSize: narrow ? "0.68rem" : "0.78rem", letterSpacing: "0.01em", lineHeight: 1.4, marginTop: "0.34rem" }}>{banner.subtitle}</div>}
          </div>
          {!narrow && <span style={{ marginLeft: "auto", ...motion(still, "ohUpdFade", 700, 950) }}><SignalLamps /></span>}
        </Reveal>
        <Reveal delay={260} style={{ background: CMD_SCENE, border: `1px solid ${CMD_BRASS_LINE}`, borderRadius: "5px", boxShadow: "inset 0 0 0 1px rgba(10,23,35,0.8)", height: narrow ? "9.4rem" : "clamp(10.4rem, 21vw, 13.2rem)", marginTop: narrow ? "0.9rem" : "1.05rem", overflow: "hidden", position: "relative" }}>
          <Scene still={still} />
        </Reveal>
        {banner.lead && (
          <Reveal delay={420} style={{ marginTop: "0.95rem" }}>
            <p style={{ background: CMD_CREAM, border: "1px solid #c9bda1", borderLeft: `5px solid ${CMD_RED}`, borderRadius: "2px", boxShadow: "0 2px 0 rgba(0,0,0,0.35)", color: "#16242e", fontFamily: CMD_MONO, fontSize: narrow ? "0.78rem" : "0.83rem", lineHeight: 1.6, margin: 0, padding: narrow ? "0.65rem 0.75rem" : "0.72rem 0.95rem" }}>{banner.lead}</p>
          </Reveal>
        )}
        <Rule colour={CMD_BRASS_LINE} margin="0.95rem 0">
          <span style={{ alignItems: "center", background: CMD_PANEL, border: `1px solid ${CMD_BRASS_LINE}`, borderRadius: "999px", display: "inline-flex", height: "1.1rem", justifyContent: "center", width: "1.1rem" }}>
            <span style={{ background: CMD_RED, borderRadius: "999px", display: "block", height: "0.42rem", width: "0.42rem" }} />
          </span>
        </Rule>
        <FeatureCards
          accent={CMD_BRASS}
          caps={false}
          card={{ background: CMD_PANEL, border: `1px solid ${CMD_BRASS_LINE}`, borderRadius: "5px", boxShadow: "0 2px 0 rgba(0,0,0,0.3)" }}
          columns={narrow ? "1fr" : "repeat(auto-fit, minmax(15.5rem, 1fr))"}
          delay={520}
          font={CMD_MONO}
          sections={sections}
          soft={CMD_SOFT}
        />
      </div>
    </Plate>
  );
};

export default CommandTable;
