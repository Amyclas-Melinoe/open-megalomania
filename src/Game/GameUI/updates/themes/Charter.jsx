/*! Open Historia — Captures and Control: its banners behind the vault door © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The update that let land formations take sites and key settlements, and let
// allies share ports and supply, has a land-registry look of its own: a warm
// parchment deed on the survey office's desk, sepia ink, oxblood wax seals,
// ink-blue for the captor and forest green for an ally. Flat colours only: no
// gradients, nothing purple. Three scenes, one a banner (notes.js `scene`):
//
//   capture   a formation marches into the ring of a settlement, its zone of
//             control closes around the site, the three-day progress ring fills
//             and a wax seal stamps the capture, while a garrison shield pulses
//             beside it
//   control   two regions side by side: every key in the same ink-blue hands
//             (controlled, sealed), and a region split between two colours
//             (contested, hatched and divided)
//   allies    a host's green key crest and an ally's blue crest tied by a wax
//             ribbon, with port, airfield, depot and supply tokens ticked in
//             and a daily supply allowance gauge filling beneath them
//
// With Reduce motion nothing moves: each page is drawn where it ends.

import React from "react";

import { Brackets, FeatureCards, Plate, Reveal, Rule, forever, motion, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { CHARTER_ALLY, CHARTER_FACE, CHARTER_GRID, CHARTER_GROUND, CHARTER_INK, CHARTER_LINE, CHARTER_MONO, CHARTER_OCHRE, CHARTER_PANEL, CHARTER_RULE, CHARTER_SCENE, CHARTER_SEAL, CHARTER_SERIF, CHARTER_SOFT, CHARTER_WAX, CHARTER_WAX_DARK } from "./charterChrome.js";

// The theme's own motions, beside the kit's: a progress arc drawing round, a
// bar filling from the left, and a counter marching into a site's ring.
const STYLE_ID = "oh-update-charter-styles";
if (typeof document !== "undefined" && !document.getElementById(STYLE_ID)) {
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
  @keyframes ohCharterArc { from { stroke-dashoffset: var(--oh-charter-circ, 277); } to { stroke-dashoffset: var(--oh-charter-to, 0); } }
  @keyframes ohCharterFill { from { transform: scaleX(0); } to { transform: scaleX(var(--oh-charter-to, 1)); } }
  @keyframes ohCharterSlide { from { transform: translateX(var(--oh-charter-from, -70px)); } to { transform: translateX(0); } }
  `;
  document.head.appendChild(style);
}

const loop = (still, name, ms, delay = 0, timing = "cubic-bezier(0.4, 0, 0.2, 1)") => (still ? {} : { animation: [name, `${ms}ms`, timing, `${delay}ms`, "infinite", "both"].join(" ") });

// A line drawn along itself: `length` at least as long as the line.
const drawn = (still, length, duration, delay) => (still
  ? {}
  : { strokeDasharray: length, "--oh-upd-length": length, ...motion(still, "ohUpdDraw", duration, delay, "cubic-bezier(0.45, 0, 0.2, 1)") });

// Behind the whole page: the deed's ruled ledger lines, the red margin rules, four survey crosses and paper grain.
const Deed = () => (
  <svg aria-hidden="true" preserveAspectRatio="xMidYMid slice" style={{ height: "100%", inset: 0, pointerEvents: "none", position: "absolute", width: "100%" }} viewBox="0 0 800 640">
    <rect fill={CHARTER_GROUND} height="640" width="800" />
    {Array.from({ length: 23 }, (_, at) => <line key={`l${at}`} stroke={CHARTER_RULE} x1="0" x2="800" y1={26 + at * 28} y2={26 + at * 28} />)}
    <line stroke="rgba(155,45,36,0.2)" x1="76" x2="76" y1="0" y2="640" />
    <line stroke="rgba(155,45,36,0.2)" x1="724" x2="724" y1="0" y2="640" />
    {[[40, 40], [760, 40], [40, 600], [760, 600]].map(([cx, cy]) => (
      <g key={`${cx}-${cy}`} opacity="0.5">
        <line stroke={CHARTER_INK} x1={cx - 9} x2={cx + 9} y1={cy} y2={cy} />
        <line stroke={CHARTER_INK} x1={cx} x2={cx} y1={cy - 9} y2={cy + 9} />
        <circle cx={cx} cy={cy} fill="none" r="4.5" stroke={CHARTER_WAX} strokeWidth="1.2" />
      </g>
    ))}
    {Array.from({ length: 30 }, (_, at) => (
      <circle key={`g${at}`} cx={(at * 127 + 37) % 800} cy={(at * 83 + 19) % 640} fill={CHARTER_INK} opacity="0.07" r={at % 6 === 0 ? 1.5 : 0.9} />
    ))}
  </svg>
);

// A wax seal with an embossed key, scalloped like a dropped blob of sealing wax.
const WaxSeal = ({ size = 60 }) => (
  <svg aria-hidden="true" height={size} viewBox="0 0 64 64" width={size} style={{ display: "block" }}>
    {Array.from({ length: 8 }, (_, at) => {
      const turn = (at * Math.PI) / 4;
      return <circle key={at} cx={32 + Math.cos(turn) * 23} cy={32 + Math.sin(turn) * 23} fill={CHARTER_WAX} r="6.5" />;
    })}
    <circle cx="32" cy="32" fill={CHARTER_WAX} r="24.5" stroke={CHARTER_WAX_DARK} strokeWidth="1.6" />
    <circle cx="32" cy="32" fill="none" r="19.5" stroke="#f7ecd2" strokeDasharray="2 3" strokeOpacity="0.55" strokeWidth="1.2" />
    <circle cx="32" cy="24.5" fill="none" r="5.4" stroke="#f7ecd2" strokeWidth="2.6" />
    <path d="M32 29.9 V44 M32 37.5 H39 M32 42.5 H38" fill="none" stroke="#f7ecd2" strokeLinecap="round" strokeWidth="2.6" />
  </svg>
);

// A filed-docket stamp in the corner: a wax-red ruled box with a key and four lines, no words.
const DocketStamp = () => (
  <svg aria-hidden="true" height="42" viewBox="0 0 92 44" width="88" style={{ display: "block" }}>
    <rect fill="none" height="38" rx="2" stroke={CHARTER_WAX} strokeWidth="2" width="86" x="3" y="3" />
    <rect fill="none" height="32" rx="1" stroke={CHARTER_WAX} strokeOpacity="0.55" strokeWidth="1" width="80" x="6" y="6" />
    <circle cx="18" cy="20" fill="none" r="4" stroke={CHARTER_WAX} strokeWidth="2.2" />
    <path d="M18 24 V35 M18 30.5 H22 M18 33.5 H21" fill="none" stroke={CHARTER_WAX} strokeLinecap="round" strokeWidth="2.2" />
    <path d="M30 16 H78 M30 22 H70 M30 28 H74 M30 34 H60" stroke={CHARTER_WAX} strokeLinecap="round" strokeWidth="2.4" />
  </svg>
);

// The deed sheet inside every scene: ruled lines, a faint red margin, grain and survey crosses.
const Ruled = () => (
  <g>
    {Array.from({ length: 7 }, (_, at) => <line key={`r${at}`} stroke={CHARTER_GRID} x1="0" x2="800" y1={22 + at * 28} y2={22 + at * 28} />)}
    <line stroke="rgba(155,45,36,0.16)" x1="60" x2="60" y1="0" y2="210" />
    <line stroke="rgba(155,45,36,0.16)" x1="740" x2="740" y1="0" y2="210" />
    {Array.from({ length: 34 }, (_, at) => (
      <circle key={`g${at}`} cx={(at * 97 + 23) % 800} cy={(at * 61 + 31) % 210} fill={CHARTER_INK} opacity="0.06" r={at % 5 === 0 ? 1.4 : 0.9} />
    ))}
  </g>
);

const Scene = ({ children }) => (
  <svg aria-hidden="true" className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" style={{ display: "block", height: "100%", width: "100%" }} viewBox="0 0 800 210">
    <rect fill={CHARTER_SCENE} height="210" width="800" />
    <Ruled />
    {children}
  </svg>
);

const Contours = ({ at = [] }) => (
  <g>
    {at.flatMap(([cx, cy, rx, ry]) => [0, 1, 2].map((ring) => (
      <ellipse key={`${cx}-${cy}-${ring}`} cx={cx} cy={cy} fill="none" rx={rx - ring * (rx * 0.26)} ry={ry - ring * (ry * 0.26)} stroke={CHARTER_INK} strokeOpacity={0.1 - ring * 0.025} strokeWidth="1.1" />
    )))}
  </g>
);

// A formation counter: a solid block in the captor's ink-blue with the role's mark in parchment.
const Counter = ({ x, y, fill = CHARTER_SEAL, kind = "infantry" }) => (
  <g>
    <rect fill={fill} height="25" stroke={CHARTER_PANEL} strokeWidth="1.3" width="39" x={x} y={y} />
    {kind === "infantry" && <path d={`M${x + 6} ${y + 5} L${x + 33} ${y + 20} M${x + 33} ${y + 5} L${x + 6} ${y + 20}`} stroke={CHARTER_PANEL} strokeWidth="1.5" />}
    {kind === "armour" && <ellipse cx={x + 19.5} cy={y + 12.5} fill="none" rx="10" ry="6.5" stroke={CHARTER_PANEL} strokeWidth="1.5" />}
  </g>
);

// A small wax seal with a star, used to stamp a completed capture or a sealed region.
const Wax = ({ cx, cy, r = 12, style = null }) => (
  <g style={style}>
    <circle cx={cx} cy={cy} fill={CHARTER_WAX} r={r} stroke={CHARTER_WAX_DARK} strokeWidth="1.5" />
    <circle cx={cx} cy={cy} fill="none" r={r - 4} stroke="#f7ecd2" strokeDasharray="2 2.5" strokeOpacity="0.7" strokeWidth="1" />
    <path d={`M${cx} ${cy - r * 0.42} l${r * 0.13} ${r * 0.27} ${r * 0.31} ${r * 0.04} -${r * 0.23} ${r * 0.22} ${r * 0.05} ${r * 0.31} -${r * 0.26} -${r * 0.15} -${r * 0.26} ${r * 0.15} ${r * 0.05} -${r * 0.31} -${r * 0.23} -${r * 0.22} ${r * 0.31} -${r * 0.04} z`} fill="#f7ecd2" />
  </g>
);

// A key settlement in ink-blue or wax-red: a ring bow, a stem and two teeth.
const KeyMark = ({ cx, cy, colour, style = null }) => (
  <g style={style}>
    <circle cx={cx} cy={cy - 5} fill="none" r="5" stroke={colour} strokeWidth="2.5" />
    <path d={`M${cx} ${cy} V${cy + 10} M${cx} ${cy + 5.5} H${cx + 5} M${cx} ${cy + 9.5} H${cx + 4}`} fill="none" stroke={colour} strokeLinecap="round" strokeWidth="2.5" />
  </g>
);

// A tick in an ally-green disc: a scope granted.
const CheckBadge = ({ cx, cy, r = 8, style = null }) => (
  <g style={style}>
    <circle cx={cx} cy={cy} fill={CHARTER_ALLY} r={r} stroke={CHARTER_PANEL} strokeWidth="1.6" />
    <path d={`M${cx - 3.4} ${cy} l2.6 2.7 4.8 -5.4`} fill="none" stroke={CHARTER_PANEL} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
  </g>
);

// Capture: the formation marches into the site's ring, the zone closes over it, the three-day ring fills and the seal lands.
const CaptureScene = ({ still }) => (
  <Scene>
    {/* Survey frame and contour line. */}
    <path d="M0 172 C120 158 220 174 330 164 S560 140 800 158" fill="none" stroke={CHARTER_INK} strokeOpacity="0.1" strokeWidth="8" />
    <Contours at={[[620, 52, 130, 40], [182, 166, 120, 38]]} />
    {/* The covering formation's zone of control, closing around the settlement. */}
    <circle cx="408" cy="97" fill="rgba(31,61,82,0.05)" r="86" stroke={CHARTER_SEAL} strokeDasharray="6 7" strokeOpacity="0.6" strokeWidth="1.6" style={forever(still, "ohUpdPulse", 3200, 0, "cubic-bezier(0.4, 0, 0.6, 1)")} />
    {/* The order slip and its dotted route. */}
    <g style={motion(still, "ohUpdFade", 500, 180)}>
      <rect fill={CHARTER_PANEL} height="36" stroke={CHARTER_INK} strokeWidth="1.6" width="50" x="210" y="58" />
      <path d="M218 68 H248 M218 75 H244 M218 82 H238" stroke={CHARTER_INK} strokeOpacity="0.55" strokeLinecap="round" strokeWidth="2" />
      <circle cx="252" cy="86" fill={CHARTER_WAX} r="4" />
    </g>
    <path d="M244 128 C300 144 352 128 386 111" fill="none" stroke={CHARTER_OCHRE} strokeDasharray="3 6" strokeLinecap="round" strokeWidth="2.4" style={motion(still, "ohUpdFade", 600, 350)} />
    {/* The formation marches to the ring. */}
    <g style={still ? null : { "--oh-charter-from": "-78px", ...motion(still, "ohCharterSlide", 1900, 350, "cubic-bezier(0.2, 0.7, 0.2, 1)") }}>
      <Counter fill={CHARTER_SEAL} kind="infantry" x={388} y={84} />
    </g>
    {/* The settlement: a plan of blocks on a round deed plate. */}
    <circle cx="488" cy="96" fill={CHARTER_PANEL} r="27" stroke={CHARTER_INK} strokeWidth="2.2" />
    <circle cx="488" cy="96" fill="none" r="20" stroke={CHARTER_INK} strokeDasharray="2 3" strokeOpacity="0.4" strokeWidth="1" />
    <path d="M473 106 V94 H479 V106 M481 106 V86 H489 V106 M491 106 V98 H498 V106 M469 106 H503" fill="none" stroke={CHARTER_INK} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
    {/* Three-day progress ring. */}
    <circle cx="488" cy="96" fill="none" r="44" stroke="rgba(42,33,24,0.16)" strokeWidth="5" />
    <circle
      cx="488"
      cy="96"
      fill="none"
      r="44"
      stroke={CHARTER_WAX}
      strokeLinecap="round"
      strokeWidth="5"
      transform="rotate(-90 488 96)"
      style={still ? {} : { strokeDasharray: 277, "--oh-charter-circ": 277, ...motion(still, "ohCharterArc", 2900, 850, "cubic-bezier(0.3, 0, 0.2, 1)") }}
    />
    {/* Day ticks: one, two, three. */}
    {[[488, 45, 1100], [532, 121, 1900], [444, 121, 2700]].map(([cx, cy, delay]) => (
      <circle key={cx} cx={cx} cy={cy} fill={CHARTER_INK} r="2.8" style={motion(still, "ohUpdFade", 260, delay)} />
    ))}
    {/* A garrison holding out beside the site, with pause bars. */}
    <g style={forever(still, "ohUpdPulse", 2600, 1300, "cubic-bezier(0.4, 0, 0.6, 1)")}>
      <path d="M550 138 H578 V154 C578 163 571 169 564 172 C557 169 550 163 550 154 Z" fill={CHARTER_WAX} stroke={CHARTER_WAX_DARK} strokeWidth="1.5" />
      <rect fill="#f7ecd2" height="11" width="4" x="559" y="147" />
      <rect fill="#f7ecd2" height="11" width="4" x="565" y="147" />
    </g>
    {/* The capture sealed. */}
    <circle cx="486" cy="46" fill="none" r="16" stroke={CHARTER_WAX} strokeOpacity="0.6" strokeWidth="2" style={forever(still, "ohUpdRing", 2600, 3400, "cubic-bezier(0.2, 0.7, 0.2, 1)")} />
    <Wax cx={486} cy={46} r={13} style={motion(still, "ohUpdStamp", 620, 3300)} />
  </Scene>
);

// Control: one region whose keys all answer to the captor (sealed), beside one whose keys are split (contested, hatched).
const ControlScene = ({ still }) => (
  <Scene>
    <Contours at={[[650, 150, 120, 36], [170, 44, 110, 34]]} />
    {/* Controlled region: three ink-blue keys and the seal. */}
    <polygon fill="rgba(31,61,82,0.1)" points="218,84 254,56 312,48 364,68 372,118 344,150 288,162 236,150 210,118" stroke={CHARTER_INK} strokeLinejoin="round" strokeWidth="1.8" />
    <path d="M252 112 L268 88 L316 76 L340 100 M286 128 L316 76" fill="none" stroke={CHARTER_INK} strokeDasharray="2 4" strokeOpacity="0.35" strokeWidth="1.4" />
    <KeyMark colour={CHARTER_SEAL} cx={268} cy={88} />
    <KeyMark colour={CHARTER_SEAL} cx={316} cy={76} />
    <KeyMark colour={CHARTER_SEAL} cx={286} cy={128} />
    <circle cx="342" cy="134" fill="none" r="21" stroke={CHARTER_WAX} strokeOpacity="0.55" strokeWidth="2" style={forever(still, "ohUpdRing", 2600, 1800, "cubic-bezier(0.2, 0.7, 0.2, 1)")} />
    <Wax cx={342} cy={134} r={14} style={motion(still, "ohUpdStamp", 640, 1700)} />
    {/* Contested region: keys split between the captor and the old holder, hatched and divided. */}
    <defs>
      <clipPath id="oh-charter-contested-clip">
        <polygon points="444,80 484,52 544,46 596,66 610,116 578,148 520,160 468,148 436,116" />
      </clipPath>
    </defs>
    <polygon fill="rgba(255,250,236,0.5)" points="444,80 484,52 544,46 596,66 610,116 578,148 520,160 468,148 436,116" stroke={CHARTER_INK} strokeLinejoin="round" strokeWidth="1.8" />
    <g clipPath="url(#oh-charter-contested-clip)" style={forever(still, "ohUpdPulse", 3000, 0, "cubic-bezier(0.4, 0, 0.6, 1)")}>
      {Array.from({ length: 14 }, (_, at) => <line key={`h${at}`} stroke={CHARTER_WAX} strokeOpacity="0.3" strokeWidth="1.6" x1={420 + at * 16} x2={462 + at * 16} y1="168" y2="40" />)}
    </g>
    <path d="M522 48 C514 80 530 112 520 158" fill="none" stroke={CHARTER_WAX} strokeDasharray="4 5" strokeLinecap="round" strokeWidth="2" style={motion(still, "ohUpdFade", 700, 1000)} />
    <KeyMark colour={CHARTER_SEAL} cx={480} cy={86} />
    <KeyMark colour={CHARTER_SEAL} cx={500} cy={132} />
    <KeyMark colour={CHARTER_WAX} cx={552} cy={76} style={motion(still, "ohUpdFade", 420, 650)} />
    <KeyMark colour={CHARTER_WAX} cx={566} cy={122} style={motion(still, "ohUpdFade", 420, 800)} />
  </Scene>
);

// One access token: port anchor, airfield plane, depot warehouse or supply drum, with its grant tick.
const AccessToken = ({ x, y, kind, tickDelay, still }) => {
  const cx = x + 18;
  const cy = y + 18;
  return (
    <g style={motion(still, "ohUpdFade", 420, 650)}>
      <rect fill={CHARTER_PANEL} height="36" rx="5" stroke={CHARTER_INK} strokeWidth="1.8" width="36" x={x} y={y} />
      <rect fill="none" height="30" rx="3" stroke={CHARTER_INK} strokeDasharray="2 3" strokeOpacity="0.35" strokeWidth="1" width="30" x={x + 3} y={y + 3} />
      {kind === "port" && (
        <g>
          <circle cx={cx} cy={cy - 7} fill="none" r="3" stroke={CHARTER_INK} strokeWidth="2" />
          <path d={`M${cx} ${cy - 4} V${cy + 9} M${cx - 6} ${cy - 2} H${cx + 6} M${cx - 9} ${cy + 3} C${cx - 9} ${cy + 10} ${cx + 9} ${cy + 10} ${cx + 9} ${cy + 3}`} fill="none" stroke={CHARTER_INK} strokeLinecap="round" strokeWidth="2" />
        </g>
      )}
      {kind === "airfield" && (
        <g transform={`translate(${cx - 12} ${cy - 12})`}>
          <path d="M2.5 13.5l8-1.5L14 4.5h2l-1.5 7.5 5.5-1 1.5-2h1.5l-1 3.5 1 3.5H21.5l-1.5-2-5.5-1L16 20.5h-2l-3.5-7.5-8 1.5z" fill={CHARTER_INK} />
        </g>
      )}
      {kind === "depot" && (
        <path d={`M${cx - 9} ${cy + 8} V${cy - 3} L${cx} ${cy - 9} L${cx + 9} ${cy - 3} V${cy + 8} Z M${cx - 4} ${cy + 8} V${cy + 2} H${cx + 4} V${cy + 8}`} fill="none" stroke={CHARTER_INK} strokeLinejoin="round" strokeWidth="2" />
      )}
      {kind === "supply" && (
        <path d={`M${cx - 6} ${cy - 8} H${cx + 6} V${cy + 8} H${cx - 6} Z M${cx - 6} ${cy - 3} H${cx + 6} M${cx - 6} ${cy + 3} H${cx + 6}`} fill="none" stroke={CHARTER_INK} strokeLinejoin="round" strokeWidth="2" />
      )}
      <CheckBadge cx={x + 32} cy={y + 32} r={8} style={motion(still, "ohUpdStamp", 480, tickDelay)} />
    </g>
  );
};

// Allies: a host's green key crest and an ally's blue star crest tied by a wax ribbon, four access tokens ticked in and the supply allowance filling.
const AlliesScene = ({ still }) => (
  <Scene>
    <Contours at={[[640, 60, 120, 38], [170, 158, 120, 36]]} />
    {/* The host keeps the key. */}
    <circle cx="252" cy="80" fill="none" r="34" stroke={CHARTER_ALLY} strokeDasharray="4 6" strokeOpacity="0.6" strokeWidth="1.6" style={forever(still, "ohUpdPulse", 3000, 0, "cubic-bezier(0.4, 0, 0.6, 1)")} />
    <circle cx="252" cy="80" fill={CHARTER_ALLY} r="24" stroke={CHARTER_INK} strokeWidth="1.8" />
    <circle cx="252" cy="80" fill="none" r="18" stroke="#f7ecd2" strokeDasharray="2 3" strokeOpacity="0.55" strokeWidth="1" />
    <KeyMark colour="#f7ecd2" cx={252} cy={81} />
    {/* The ally. */}
    <g style={motion(still, "ohUpdTurn", 800, 320)}>
      <circle cx="548" cy="80" fill={CHARTER_SEAL} r="24" stroke={CHARTER_INK} strokeWidth="1.8" />
      <circle cx="548" cy="80" fill="none" r="18" stroke="#f7ecd2" strokeDasharray="2 3" strokeOpacity="0.55" strokeWidth="1" />
      <path d="M548 68 l3.2 7.4 8 .9 -5.9 5.5 1.6 7.9 -6.9 -3.9 -6.9 3.9 1.6 -7.9 -5.9 -5.5 8 -.9 z" fill="#f7ecd2" />
    </g>
    {/* The treaty ribbon, tied with a wax seal. */}
    <path d="M278 92 C340 122 460 122 522 92" fill="none" stroke={CHARTER_WAX} strokeLinecap="round" strokeWidth="4" style={drawn(still, 270, 1100, 500)} />
    <path d="M400 115 L378 104 M400 115 L422 104" fill="none" stroke={CHARTER_WAX} strokeLinecap="round" strokeWidth="3.4" />
    <Wax cx={400} cy={115} r={13} style={motion(still, "ohUpdStamp", 640, 1400)} />
    {/* The four scopes a host can open: port, airfield, depot, supply. */}
    <AccessToken kind="port" still={still} tickDelay={1000} x={264} y={144} />
    <AccessToken kind="airfield" still={still} tickDelay={1180} x={352} y={144} />
    <AccessToken kind="depot" still={still} tickDelay={1360} x={440} y={144} />
    <AccessToken kind="supply" still={still} tickDelay={1540} x={528} y={144} />
    {/* The daily supply allowance: a gauge filling to its share, quarter marks along it. */}
    <rect fill="rgba(42,33,24,0.16)" height="6" rx="3" width="228" x="286" y="192" />
    <rect
      fill={CHARTER_OCHRE}
      height="6"
      rx="3"
      style={{ transformOrigin: "0% 50%", transform: still ? "scaleX(0.62)" : undefined, "--oh-charter-to": 0.62, ...motion(still, "ohCharterFill", 1400, 1750, "cubic-bezier(0.2, 0.7, 0.2, 1)") }}
      width="228"
      x="286"
      y="192"
    />
    {[343, 400, 457].map((x) => <line key={x} stroke={CHARTER_INK} strokeOpacity="0.4" strokeWidth="1.2" x1={x} x2={x} y1="188" y2="202" />)}
  </Scene>
);

const SCENES = Object.freeze({ capture: CaptureScene, control: ControlScene, allies: AlliesScene });

const Charter = ({ banner, update }) => {
  const still = useStill();
  const narrow = useNarrow();
  const Scene = SCENES[banner.scene] ?? CaptureScene;
  const sections = banner.sections ?? [];
  return (
    <Plate surface={{ background: CHARTER_GROUND, border: "1px solid rgba(42,33,24,0.45)", borderRadius: "4px" }}>
      <Deed />
      <div aria-hidden="true" style={{ border: "1px solid rgba(42,33,24,0.34)", inset: "0.48rem", pointerEvents: "none", position: "absolute" }} />
      <div aria-hidden="true" style={{ border: "1px solid rgba(42,33,24,0.16)", inset: "0.62rem", pointerEvents: "none", position: "absolute" }} />
      <Brackets colour={CHARTER_WAX} inset="0.8rem" length="1.4rem" thickness={1.5} />
      <div style={{ fontFamily: CHARTER_FACE, padding: narrow ? "1.55rem 1.15rem 1.3rem" : "1.85rem 2rem 1.65rem", position: "relative" }}>
        <Reveal delay={120} style={{ alignItems: "center", display: "flex", gap: narrow ? "0.7rem" : "0.95rem" }}>
          <span style={{ flex: "0 0 auto", ...motion(still, "ohUpdStamp", 760, 160) }}>
            <WaxSeal size={narrow ? 48 : 60} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: CHARTER_WAX, fontFamily: CHARTER_MONO, fontSize: narrow ? "0.62rem" : "0.72rem", fontWeight: 700, letterSpacing: narrow ? "0.1em" : "0.2em", textTransform: "uppercase" }}>
              Major update{update.date ? <> · {noticeDate(update.date)}</> : null}
            </div>
            <div style={{ color: CHARTER_INK, fontFamily: CHARTER_SERIF, fontSize: narrow ? "1.62rem" : "clamp(1.9rem, 4.6vw, 2.6rem)", fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.05, marginTop: "0.12rem" }}>{banner.title}</div>
            {banner.subtitle && <div style={{ color: CHARTER_SOFT, fontFamily: CHARTER_SERIF, fontSize: narrow ? "0.88rem" : "0.98rem", fontStyle: "italic", marginTop: "0.28rem" }}>{banner.subtitle}</div>}
          </div>
          {!narrow && <span style={{ marginLeft: "auto", ...motion(still, "ohUpdStamp", 700, 950) }}><DocketStamp /></span>}
        </Reveal>
        <Reveal delay={260} style={{ background: CHARTER_SCENE, border: `1px solid ${CHARTER_LINE}`, borderRadius: "3px", boxShadow: "0 1px 0 rgba(42,33,24,0.18)", height: narrow ? "9.4rem" : "clamp(10.4rem, 21vw, 13.2rem)", marginTop: narrow ? "0.9rem" : "1.05rem", overflow: "hidden", position: "relative" }}>
          <Scene still={still} />
        </Reveal>
        {banner.lead && (
          <Reveal delay={420} style={{ marginTop: "0.95rem" }}>
            <p style={{ background: "rgba(255,250,236,0.55)", border: `1px solid ${CHARTER_RULE}`, borderLeft: `4px solid ${CHARTER_WAX}`, color: CHARTER_INK, fontFamily: CHARTER_FACE, fontSize: narrow ? "0.92rem" : "0.97rem", lineHeight: 1.55, margin: 0, padding: narrow ? "0.65rem 0.75rem" : "0.7rem 0.95rem" }}>{banner.lead}</p>
          </Reveal>
        )}
        <Rule colour={CHARTER_LINE} margin="0.9rem 0">
          <span style={{ alignItems: "center", background: CHARTER_WAX, border: `1px solid ${CHARTER_WAX_DARK}`, borderRadius: "999px", display: "inline-flex", height: "0.66rem", justifyContent: "center", width: "0.66rem" }}>
            <span style={{ background: "#f7ecd2", borderRadius: "999px", display: "block", height: "0.2rem", width: "0.2rem" }} />
          </span>
        </Rule>
        <FeatureCards
          accent={CHARTER_WAX}
          caps={false}
          card={{ background: "rgba(255,250,236,0.6)", border: `1px solid ${CHARTER_RULE}`, borderRadius: "3px", boxShadow: "0 1px 0 rgba(42,33,24,0.14)" }}
          columns={narrow ? "1fr" : "repeat(auto-fit, minmax(15.5rem, 1fr))"}
          delay={520}
          font={CHARTER_SERIF}
          sections={sections}
          soft={CHARTER_SOFT}
        />
      </div>
    </Plate>
  );
};

export default Charter;
