/*! Open Historia — Operations and Supply: its banners behind the vault door © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The update that brought land fighting and supply onto the map has a field
// map for its own look: a survey sheet in deep olive, cream ink, amber pencil,
// teal for your formations and coral for the enemy. All flat shapes, no
// gradients, nothing purple. Three scenes, one a banner (notes.js `scene`):
//
//   contact   two forces meet: control rings overlapping, the line of contact
//             drawn, your counters advance, the attack arrow lands, the enemy
//             gives ground
//   orders    a formation holding behind its shield, the attack arrow crossing
//             into the enemy's ring, the withdraw path back out and the move
//             arrow stopping short, and a seal of war stamped on the dispatch
//   supply    a key settlement's depot feeds crates along the road to the
//             formations at the front, with the stock, upkeep and readiness
//             bars filling beside it
//
// With Reduce motion nothing moves: each page is drawn where it ends.

import React from "react";

import { Brackets, Emblem, FeatureCards, Plate, Reveal, Rule, forever, motion, noticeDate, useNarrow, useStill } from "../updateKit.jsx";
import { FIELD_ALLY, FIELD_AMBER, FIELD_AMBER_DIM, FIELD_ENEMY, FIELD_FAINT, FIELD_FACE, FIELD_GRID, FIELD_GROUND, FIELD_INK, FIELD_LINE, FIELD_MONO, FIELD_OLIVE, FIELD_PANEL, FIELD_SERIF, FIELD_SOFT } from "./fieldLinesChrome.js";

// The theme's own motions, beside the kit's: a counter advancing, and a crate
// carried along the supply road.
const STYLE_ID = "oh-update-field-lines-styles";
if (typeof document !== "undefined" && !document.getElementById(STYLE_ID)) {
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
  @keyframes ohFieldAdvance { from { transform: translateX(var(--oh-field-from, -18px)); } to { transform: translateX(0); } }
  @keyframes ohFieldConvoy { 0% { opacity: 0; transform: translateX(0); } 10% { opacity: 1; } 90% { opacity: 1; } 100% { opacity: 0; transform: translateX(var(--oh-field-run, 220px)); } }
  @keyframes ohFieldFill { from { transform: scaleX(0); } to { transform: scaleX(var(--oh-field-to, 1)); } }
  `;
  document.head.appendChild(style);
}

// A repeating motion of the theme's own, its timing given in full.
const loop = (still, name, ms, delay = 0, timing = "cubic-bezier(0.4, 0, 0.2, 1)") => (still ? {} : { animation: [name, `${ms}ms`, timing, `${delay}ms`, "infinite", "both"].join(" ") });

// A line drawn along itself: `length` at least as long as the line.
const drawn = (still, length, duration, delay) => (still
  ? {}
  : { strokeDasharray: length, "--oh-upd-length": length, ...motion(still, "ohUpdDraw", duration, delay, "cubic-bezier(0.45, 0, 0.2, 1)") });

// Behind the whole page: the survey sheet's grid and contour rings, kept faint so the words stay clear.
const Sheet = () => (
  <svg aria-hidden="true" preserveAspectRatio="xMidYMid slice" style={{ height: "100%", inset: 0, pointerEvents: "none", position: "absolute", width: "100%" }} viewBox="0 0 800 640">
    <rect fill={FIELD_GROUND} height="640" width="800" />
    {Array.from({ length: 14 }, (_, at) => <line key={`sv${at}`} stroke={FIELD_GRID} x1={at * 62 + 10} x2={at * 62 + 10} y1="0" y2="640" />)}
    {Array.from({ length: 11 }, (_, at) => <line key={`sh${at}`} stroke={FIELD_GRID} x1="0" x2="800" y1={at * 62 + 10} y2={at * 62 + 10} />)}
    {[0, 1, 2, 3, 4].map((ring) => (
      <ellipse key={`c${ring}`} cx="660" cy="70" fill="none" rx={70 + ring * 46} ry={30 + ring * 22} stroke={FIELD_OLIVE} strokeOpacity={0.11 - ring * 0.015} strokeWidth="1.2" />
    ))}
    {[0, 1, 2, 3].map((ring) => (
      <ellipse key={`d${ring}`} cx="90" cy="620" fill="none" rx={60 + ring * 44} ry={26 + ring * 22} stroke={FIELD_OLIVE} strokeOpacity={0.1 - ring * 0.015} strokeWidth="1.2" />
    ))}
  </svg>
);

// A compass rose in the corner of the header on wide screens.
const Compass = () => (
  <svg aria-hidden="true" viewBox="0 0 48 48" style={{ display: "block", height: "2.7rem", width: "2.7rem" }}>
    <circle cx="24" cy="24" fill="none" r="21" stroke={FIELD_AMBER_DIM} strokeWidth="1" />
    <circle cx="24" cy="24" fill="none" r="16" stroke={FIELD_FAINT} strokeDasharray="2 4" strokeWidth="1" />
    <path d="M24 5 L28 24 L24 43 L20 24 Z" fill={FIELD_AMBER} />
    <path d="M24 43 L28 24 L20 24 Z" fill={FIELD_AMBER} opacity="0.4" />
    <path d="M5 24 L24 20 L43 24 L24 28 Z" fill="none" stroke={FIELD_AMBER} strokeOpacity="0.6" strokeWidth="1" />
    <circle cx="24" cy="24" fill={FIELD_GROUND} r="2.2" />
  </svg>
);

// The sheet inside every scene: grid, ruler ticks along the top and bottom, contour rings.
const Grid = () => (
  <g>
    {Array.from({ length: 17 }, (_, at) => <line key={`gv${at}`} stroke={FIELD_GRID} x1={at * 50} x2={at * 50} y1="0" y2="210" />)}
    {Array.from({ length: 6 }, (_, at) => <line key={`gh${at}`} stroke={FIELD_GRID} x1="0" x2="800" y1={at * 42} y2={at * 42} />)}
    {Array.from({ length: 33 }, (_, at) => (
      <line key={`gt${at}`} stroke={at % 4 === 0 ? FIELD_AMBER_DIM : FIELD_FAINT} strokeOpacity={at % 4 === 0 ? 0.9 : 0.5} x1={at * 25} x2={at * 25} y1="0" y2={at % 4 === 0 ? 8 : 5} />
    ))}
    {Array.from({ length: 33 }, (_, at) => (
      <line key={`gb${at}`} stroke={at % 4 === 0 ? FIELD_AMBER_DIM : FIELD_FAINT} strokeOpacity={at % 4 === 0 ? 0.9 : 0.5} x1={at * 25} x2={at * 25} y1="210" y2={at % 4 === 0 ? 202 : 205} />
    ))}
  </g>
);

const Contours = ({ at = [] }) => (
  <g>
    {at.flatMap(([cx, cy, rx, ry]) => [0, 1, 2].map((ring) => (
      <ellipse key={`${cx}-${cy}-${ring}`} cx={cx} cy={cy} fill="none" rx={rx - ring * (rx * 0.26)} ry={ry - ring * (ry * 0.26)} stroke={FIELD_OLIVE} strokeOpacity={0.14 - ring * 0.035} strokeWidth="1.1" />
    )))}
  </g>
);

const Scene = ({ children }) => (
  <svg aria-hidden="true" className="oh-upd-svg" preserveAspectRatio="xMidYMid slice" style={{ display: "block", height: "100%", width: "100%" }} viewBox="0 0 800 210">
    <rect fill={FIELD_GROUND} height="210" width="800" />
    <Grid />
    {children}
  </svg>
);

// A formation counter on the map: a box with the role's mark.
const Counter = ({ x, y, fill, kind = "infantry" }) => (
  <g>
    <rect fill={fill} height="22" stroke={FIELD_INK} strokeWidth="1.3" width="36" x={x} y={y} />
    {kind === "infantry" && <path d={`M${x + 5} ${y + 4} L${x + 31} ${y + 18} M${x + 31} ${y + 4} L${x + 5} ${y + 18}`} stroke={FIELD_INK} strokeOpacity="0.85" strokeWidth="1.2" />}
    {kind === "armour" && <ellipse cx={x + 18} cy={y + 11} fill="none" rx="10" ry="6" stroke={FIELD_INK} strokeOpacity="0.85" strokeWidth="1.3" />}
    {kind === "artillery" && <circle cx={x + 18} cy={y + 11} fill={FIELD_INK} r="3" />}
  </g>
);

// A supply crate on the road.
const Crate = ({ x, y }) => (
  <g>
    <rect fill={FIELD_AMBER} height="11" rx="1" width="14" x={x} y={y} />
    <path d={`M${x + 7} ${y} V${y + 11}`} stroke={FIELD_GROUND} strokeWidth="1.4" />
    <path d={`M${x} ${y + 5.5} H${x + 14}`} stroke={FIELD_GROUND} strokeOpacity="0.55" strokeWidth="1" />
  </g>
);

// A bar that fills from the left, once; drawn at its value with Reduce motion.
const Bar = ({ x, y, width, fill, value, delay = 0, still, height = 6 }) => (
  <g>
    <rect fill={FIELD_FAINT} height={height} rx={height / 2} width={width} x={x} y={y} />
    <rect
      fill={fill}
      height={height}
      rx={height / 2}
      style={{ transformOrigin: "0% 50%", transform: still ? `scaleX(${value})` : undefined, "--oh-field-to": value, ...motion(still, "ohFieldFill", 1300, delay, "cubic-bezier(0.2, 0.7, 0.2, 1)") }}
      width={width}
      x={x}
      y={y}
    />
  </g>
);

// Contact: your formations advance on the enemy, the control rings meet, the attack arrow lands and the enemy gives ground.
const ContactScene = ({ still }) => (
  <Scene>
    <Contours at={[[610, 54, 150, 48], [176, 168, 150, 46]]} />
    <path d="M0 178 C120 158 230 174 330 162 S560 136 800 156" fill="none" stroke="rgba(92,192,171,0.1)" strokeWidth="10" />
    {/* The rings each formation holds around it. */}
    <circle cx="304" cy="109" fill="rgba(92,192,171,0.05)" r="84" stroke={FIELD_ALLY} strokeDasharray="5 7" strokeOpacity="0.6" strokeWidth="1.4" style={forever(still, "ohUpdPulse", 3200, 0, "cubic-bezier(0.4, 0, 0.6, 1)")} />
    <circle cx="470" cy="97" fill="rgba(255,125,92,0.05)" r="84" stroke={FIELD_ENEMY} strokeDasharray="5 7" strokeOpacity="0.55" strokeWidth="1.4" style={forever(still, "ohUpdPulse", 3200, 900, "cubic-bezier(0.4, 0, 0.6, 1)")} />
    {/* The line of contact, drawn between them. */}
    <path d="M387 0 C379 28 395 48 385 74 S379 126 391 150 S379 188 387 210" fill="none" stroke={FIELD_ENEMY} strokeDasharray="5 6" strokeLinecap="round" strokeOpacity="0.55" strokeWidth="2" style={drawn(still, 240, 1400, 700)} />
    {/* Your formations advance to the line. */}
    <g style={still ? null : { "--oh-field-from": "-18px", ...motion(still, "ohFieldAdvance", 2600, 400, "cubic-bezier(0.2, 0.7, 0.2, 1)") }}>
      <Counter fill={FIELD_ALLY} kind="infantry" x={286} y={98} />
      <Counter fill={FIELD_ALLY} kind="armour" x={224} y={76} />
      <Counter fill={FIELD_ALLY} kind="infantry" x={216} y={132} />
      <Counter fill={FIELD_ALLY} kind="artillery" x={250} y={158} />
    </g>
    {/* The enemy holds its ground. */}
    <Counter fill={FIELD_ENEMY} kind="infantry" x={452} y={86} />
    <Counter fill={FIELD_ENEMY} kind="armour" x={520} y={64} />
    <Counter fill={FIELD_ENEMY} kind="infantry" x={506} y={134} />
    <Counter fill={FIELD_ENEMY} kind="artillery" x={540} y={154} />
    {/* The attack arrow. */}
    <path d="M196 148 C252 144 310 128 372 107" fill="none" stroke={FIELD_AMBER} strokeLinecap="round" strokeWidth="3" style={drawn(still, 220, 1200, 650)} />
    <path d="M382 104 L360 98 L364 114 Z" fill={FIELD_AMBER} style={motion(still, "ohUpdFade", 260, 1800)} />
    {/* Contact: the burst where the rings meet. */}
    <circle cx="387" cy="103" fill="none" r="11" stroke={FIELD_ENEMY} strokeWidth="2" style={forever(still, "ohUpdRing", 2400, 1800, "cubic-bezier(0.2, 0.7, 0.2, 1)")} />
    <g transform="translate(387 103)">
      <path d="M0 -10 L3 -3 L10 0 L3 3 L0 10 L-3 3 L-10 0 L-3 -3 Z" fill={FIELD_ENEMY} style={motion(still, "ohUpdStamp", 520, 1800)} />
    </g>
    {/* The enemy gives ground. */}
    <path d="M466 184 C510 194 548 186 570 166" fill="none" stroke={FIELD_ENEMY} strokeDasharray="4 5" strokeLinecap="round" strokeOpacity="0.75" strokeWidth="2" style={drawn(still, 120, 900, 2300)} />
    <path d="M576 160 L556 164 L566 178 Z" fill={FIELD_ENEMY} style={motion(still, "ohUpdFade", 260, 3100)} />
    {/* Spent rounds and dust. */}
    {[[330, 66], [348, 150], [432, 44], [446, 156], [306, 176]].map(([cx, cy], at) => (
      <circle cx={cx} cy={cy} fill={FIELD_ENEMY} key={`s${at}`} r={at % 2 ? 1.8 : 2.4} style={forever(still, "ohUpdTwinkle", 2800 + at * 260, 1800 + at * 150, "cubic-bezier(0.4, 0, 0.6, 1)")} />
    ))}
  </Scene>
);

// Orders: hold behind the shield, attack across the line, withdraw back out and move along the map, with the seal of war.
const OrdersScene = ({ still }) => (
  <Scene>
    <Contours at={[[590, 150, 150, 46], [190, 42, 130, 40]]} />
    {/* Your formation, holding. */}
    <circle cx="246" cy="104" fill="rgba(92,192,171,0.05)" r="64" stroke={FIELD_ALLY} strokeDasharray="5 7" strokeOpacity="0.55" strokeWidth="1.4" />
    <path d="M246 64 L278 82 V116 L246 136 L214 116 V82 Z" fill="none" stroke={FIELD_AMBER} strokeOpacity="0.85" strokeWidth="1.8" style={motion(still, "ohUpdFade", 500, 900)} />
    <Counter fill={FIELD_ALLY} kind="infantry" x={228} y={92} />
    {/* The enemy. */}
    <circle cx="524" cy="86" fill="rgba(255,125,92,0.05)" r="64" stroke={FIELD_ENEMY} strokeDasharray="5 7" strokeOpacity="0.55" strokeWidth="1.4" />
    <Counter fill={FIELD_ENEMY} kind="armour" x={506} y={74} />
    {/* Attack: the arrow crosses the line and lands. */}
    <path d="M270 100 C342 92 412 80 486 76" fill="none" stroke={FIELD_AMBER} strokeLinecap="round" strokeWidth="3" style={drawn(still, 230, 1100, 650)} />
    <path d="M498 76 L476 67 L479 84 Z" fill={FIELD_AMBER} style={motion(still, "ohUpdFade", 260, 1700)} />
    <circle cx="536" cy="84" fill="none" r="12" stroke={FIELD_ENEMY} strokeWidth="2" style={forever(still, "ohUpdRing", 2400, 1750, "cubic-bezier(0.2, 0.7, 0.2, 1)")} />
    {/* Withdraw: back out of the ring. */}
    <path d="M232 132 C222 150 212 160 204 164" fill="none" stroke={FIELD_ALLY} strokeDasharray="5 5" strokeLinecap="round" strokeOpacity="0.9" strokeWidth="2.2" style={drawn(still, 60, 700, 1800)} />
    <path d="M192 166 L214 157 L211 173 Z" fill={FIELD_ALLY} style={motion(still, "ohUpdFade", 260, 2400)} />
    {/* Move: along the map, stopping at the contact line. */}
    <path d="M316 172 C346 166 376 156 406 148" fill="none" stroke={FIELD_INK} strokeDasharray="3 5" strokeLinecap="round" strokeOpacity="0.7" strokeWidth="2" style={drawn(still, 100, 700, 2100)} />
    <path d="M418 144 L398 143 L404 158 Z" fill={FIELD_INK} style={motion(still, "ohUpdFade", 260, 2700)} />
    {/* The seal of war, stamped on the dispatch. */}
    <g transform="translate(588 58)">
      <circle cx="0" cy="0" fill={FIELD_PANEL} r="22" stroke={FIELD_AMBER} strokeWidth="2" />
      <circle cx="0" cy="0" fill="none" r="17" stroke={FIELD_AMBER} strokeDasharray="2 3" strokeOpacity="0.8" strokeWidth="1.2" />
      <g style={motion(still, "ohUpdStamp", 700, 1750)}>
        <path d="M-9 -9 L9 9 M9 -9 L-9 9" stroke={FIELD_AMBER} strokeLinecap="round" strokeWidth="2.4" />
        <path d="M-10 -12 L-12 -8 M10 -12 L12 -8" stroke={FIELD_AMBER} strokeLinecap="round" strokeWidth="2.4" />
      </g>
    </g>
  </Scene>
);

// Supply: the depot sends crates along the road to the front, while stock, upkeep and readiness fill beside it.
const SupplyScene = ({ still }) => (
  <Scene>
    <Contours at={[[600, 130, 150, 46], [186, 40, 130, 38]]} />
    {/* The key settlement's depot. */}
    <circle cx="240" cy="72" fill={FIELD_PANEL} r="25" stroke={FIELD_AMBER} strokeWidth="2" />
    <circle cx="240" cy="72" fill="none" r="33" stroke={FIELD_AMBER} strokeDasharray="3 5" strokeOpacity="0.65" strokeWidth="1.2" style={forever(still, "ohUpdPulse", 3000, 0, "cubic-bezier(0.4, 0, 0.6, 1)")} />
    <path d="M228 82 V70 H234 V82 M236 82 V64 H243 V82 M245 82 V72 H252 V82 M226 82 H254" fill="none" stroke={FIELD_AMBER} strokeLinecap="round" strokeWidth="1.8" />
    {/* The supply road to the front. */}
    <path d="M276 88 H468" fill="none" stroke={FIELD_AMBER_DIM} strokeDasharray="2 6" strokeLinecap="round" strokeWidth="2" />
    <path d="M482 88 L468 82 L468 94 Z" fill={FIELD_AMBER_DIM} />
    {/* Crates carried along the road. */}
    {[0, 1, 2].map((at) => (
      <g key={`crate${at}`} style={still ? { transform: `translateX(${24 + at * 54}px)` } : { "--oh-field-run": "180px", ...loop(still, "ohFieldConvoy", 4400, at * 1400, "linear") }}>
        <Crate x={286} y={82} />
      </g>
    ))}
    {/* Your formations at the front, and how ready each one is. */}
    <Counter fill={FIELD_ALLY} kind="infantry" x={504} y={62} />
    <Bar delay={900} fill={FIELD_ALLY} still={still} value={0.86} width={36} x={504} y={90} />
    <Counter fill={FIELD_ALLY} kind="armour" x={504} y={122} />
    <Bar delay={1050} fill={FIELD_AMBER} still={still} value={0.64} width={36} x={504} y={150} />
    {/* The ledger of the day: stock, upkeep and readiness, the last marked at the 60% line. */}
    <rect fill={FIELD_PANEL} height="70" rx="4" stroke={FIELD_LINE} width="176" x="194" y="124" />
    {[[FIELD_AMBER, 0.86, 142, 700], [FIELD_ENEMY, 0.62, 159, 900], [FIELD_ALLY, 0.84, 176, 1100]].map(([fill, value, y, delay]) => (
      <g key={`ledger${y}`}>
        <rect fill={fill} height="6" transform={`rotate(45 200 ${y + 3})`} width="6" x="197" y={y} />
        <Bar delay={delay} fill={fill} still={still} value={value} width={104} x={206} y={y} />
      </g>
    ))}
    {/* The 60% mark: at or below it, a formation is combat ineffective. */}
    <path d="M268 171 V191" stroke={FIELD_AMBER} strokeLinecap="round" strokeWidth="2" />
    <path d="M268 167 L273 173 H263 Z" fill={FIELD_AMBER} />
  </Scene>
);

const SCENES = Object.freeze({ contact: ContactScene, orders: OrdersScene, supply: SupplyScene });

const FieldLines = ({ banner, update }) => {
  const still = useStill();
  const narrow = useNarrow();
  const Scene = SCENES[banner.scene] ?? ContactScene;
  const sections = banner.sections ?? [];
  return (
    <Plate surface={{ background: FIELD_GROUND, border: `1px solid ${FIELD_AMBER_DIM}`, borderRadius: "6px" }}>
      <Sheet />
      <div aria-hidden="true" style={{ border: "1px solid rgba(230,179,77,0.16)", borderRadius: "3px", inset: "0.5rem", pointerEvents: "none", position: "absolute" }} />
      <Brackets colour={FIELD_AMBER} inset="0.85rem" length="1.6rem" thickness={1.5} />
      <div style={{ fontFamily: FIELD_FACE, padding: narrow ? "1.5rem 1.15rem 1.25rem" : "1.8rem 1.9rem 1.6rem", position: "relative" }}>
        <Reveal delay={120} style={{ alignItems: "center", display: "flex", gap: narrow ? "0.65rem" : "0.95rem" }}>
          <Emblem colour={FIELD_AMBER} delay={180} ink={FIELD_GROUND} size={narrow ? 44 : 60} />
          <div style={{ minWidth: 0 }}>
            <div style={{ color: FIELD_AMBER, fontFamily: FIELD_MONO, fontSize: narrow ? "0.62rem" : "0.72rem", fontWeight: 700, letterSpacing: narrow ? "0.1em" : "0.2em", textTransform: "uppercase" }}>
              Major update{update.date ? <> · {noticeDate(update.date)}</> : null}
            </div>
            <div style={{ color: FIELD_INK, fontFamily: FIELD_SERIF, fontSize: narrow ? "1.6rem" : "clamp(1.9rem, 4.6vw, 2.6rem)", fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.06, marginTop: "0.12rem" }}>{banner.title}</div>
            {banner.subtitle && <div style={{ color: FIELD_SOFT, fontFamily: FIELD_MONO, fontSize: narrow ? "0.68rem" : "0.74rem", letterSpacing: narrow ? "0.06em" : "0.12em", marginTop: "0.3rem", textTransform: "uppercase" }}>{banner.subtitle}</div>}
          </div>
          {!narrow && <span style={{ marginLeft: "auto" }}><Compass /></span>}
        </Reveal>
        <Reveal delay={260} style={{ border: `1px solid ${FIELD_LINE}`, borderRadius: "4px", height: narrow ? "9.4rem" : "clamp(10.4rem, 21vw, 13.2rem)", marginTop: narrow ? "0.9rem" : "1.1rem", overflow: "hidden", position: "relative" }}>
          <Scene still={still} />
        </Reveal>
        {banner.lead && (
          <Reveal delay={420}>
            <p style={{ borderLeft: `2px solid ${FIELD_AMBER_DIM}`, color: FIELD_SOFT, fontFamily: FIELD_SERIF, fontSize: narrow ? "0.92rem" : "0.98rem", fontStyle: "italic", lineHeight: 1.55, margin: "0.95rem 0 0", paddingLeft: "0.8rem" }}>{banner.lead}</p>
          </Reveal>
        )}
        <Rule colour={FIELD_AMBER} margin="0.85rem 0">
          <span style={{ alignItems: "center", background: FIELD_AMBER, display: "inline-flex", height: "0.62rem", justifyContent: "center", transform: "rotate(45deg)", width: "0.62rem" }}>
            <span style={{ background: FIELD_GROUND, display: "block", height: "0.24rem", width: "0.24rem" }} />
          </span>
        </Rule>
        <FeatureCards
          accent={FIELD_AMBER}
          card={{ background: "rgba(230,179,77,0.045)", border: "1px solid rgba(230,179,77,0.18)", borderRadius: "4px" }}
          columns={narrow ? "1fr" : "repeat(auto-fit, minmax(15.5rem, 1fr))"}
          delay={520}
          font={FIELD_MONO}
          sections={sections}
          soft={FIELD_SOFT}
        />
      </div>
    </Plate>
  );
};

export default FieldLines;
