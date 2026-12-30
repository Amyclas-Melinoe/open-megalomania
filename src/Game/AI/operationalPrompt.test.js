/*! Open Megalomania — fork: operational prompt/report tests, 2026-12-30 (extended Stage 3 captures/control/logistics, 2026-12-31). AGPL-3.0-or-later; see LICENSE. */
// Run: node --test src/Game/AI/operationalPrompt.test.js

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { buildOperationalPromptBlock, buildOperationalReport } from "./operationalPrompt.js";
import { normalizeKeySettlements, normalizeSupplyRules } from "../../runtime/supply.js";

const emu = JSON.parse(fs.readFileSync(new URL("../../../scenarios/emutopia-kiwiland/emutopia-kiwiland.bundle.json", import.meta.url), "utf8")).data.world;
const tiny = JSON.parse(fs.readFileSync(new URL("../../../scenarios/tiny-planet-test-range/tiny-planet-test-range.bundle.json", import.meta.url), "utf8")).data.world;
const prepared = (world) => ({
  ...structuredClone(world),
  keySettlements: normalizeKeySettlements(world.keySettlements),
  supplyRules: normalizeSupplyRules(world.supplyRules),
});

const makeJob = (overrides = {}) => ({
  id: "cap-key-auckland-emu-1st-cassowary-guards",
  targetId: "key-auckland",
  targetKind: "key",
  siteKind: "city",
  siteName: "Auckland",
  regionId: "KIW-NA",
  captor: "Emutopia",
  byUnitId: "emu-1st-cassowary-guards",
  explicit: true,
  startedAt: "2026-12-31",
  startedRound: 1,
  progressHours: 30,
  paused: "",
  pausedBy: [],
  lastDate: "2026-12-31",
  lastRound: 1,
  ...overrides,
});

test("the Emutopia report carries the player's supply, upkeep, manpower and formations, and no enemy stock", () => {
  const world = prepared(emu);
  const report = buildOperationalReport(world, { player: "Emutopia" });
  assert.equal(report.active, true);
  assert.equal(report.supply.stock, 2256);
  assert.equal(report.supply.dailyYield, 752);
  assert.equal(report.supply.cityYield, 542);
  assert.equal(report.supply.facilityYield, 210);
  assert.equal(report.supply.dailyUpkeep, 88);
  assert.equal(report.supply.manpowerPool, 171000);
  assert.equal(report.formations.length, 4, "Emutopia's own formations only");
  assert.ok(report.formations.every((unit) => unit.id.startsWith("emu-")));
  assert.equal(report.keySettlements.length, 19);
  // Stage 3 additive fields exist and are empty on a world with no captures, grants or draw.
  assert.deepEqual(report.captures, []);
  assert.deepEqual(report.captureOrders, []);
  assert.equal(report.control.keySettlements.length, 19);
  assert.equal(report.control.regions.length, 16);
  assert.equal(report.control.own.controlledRegions.length, 7);
  assert.equal(report.control.own.heldKeyCount, 8);
  assert.equal(report.control.own.sources.cityYield, 542);
  assert.equal(report.control.own.sources.facilityYield, 210);
  assert.equal(report.control.own.sources.manpowerContribution, 171000);
  assert.equal(report.logistics.active, false);
  assert.deepEqual(report.logistics.granted, []);
  assert.deepEqual(report.logistics.received, []);
  const block = buildOperationalPromptBlock(world, { player: "Emutopia", operational: true });
  assert.match(block, /^\[Land Combat and Supply — engine-owned\]/);
  assert.match(block, /engine resolves land movement, zone-of-control contact, engagements, losses, push-back, Withdraw/);
  assert.match(block, /Do not write land battle results/);
  assert.match(block, /Own supply \(Emutopia\): stock 2256\/2256 SP, daily yield 752 SP \(cities 542, facilities 210\), daily upkeep 88 SP/);
  assert.match(block, /manpower pool 171000/);
  assert.match(block, /1st Cassowary Guards/);
  assert.match(block, /Captures and Control \(engine-owned — narrate only what this report states\):/);
  assert.match(block, /Own active captures: none\./);
  assert.match(block, /Your control \(Emutopia\): controlled regions EMU-WA, EMU-NT, EMU-SA, EMU-QLD, EMU-NSW, EMU-VIC, EMU-TAS/);
  assert.match(block, /Region control: controlled — Emutopia: EMU-WA/);
  assert.match(block, /contested — none\./);
  assert.match(block, /sovereignty never changes by capture/);
  assert.doesNotMatch(block, /Allied access/, "no grants, no allied access line");
  assert.doesNotMatch(block, /Other active captures/);
  assert.doesNotMatch(block, /Auckland Rifles/, "another power's formations are not listed");
  assert.doesNotMatch(block, /Kiwiland\): stock/);
});

test("Tiny Planet reports 240/240, stock 720 and 8,500 manpower; watchful of its own formations", () => {
  const world = prepared(tiny);
  const report = buildOperationalReport(world, { player: "Redland" });
  assert.equal(report.supply.stock, 720);
  assert.equal(report.supply.dailyYield, 240);
  assert.equal(report.supply.dailyUpkeep, 240);
  assert.equal(report.supply.manpowerPool, 8500);
  assert.equal(report.keySettlements.filter((entry) => entry.controller === "Redland").length, 2);
  assert.equal(report.control.own.heldKeyCount, 2);
  assert.ok(report.control.own.controlledRegions.includes("RED-W"));
  assert.ok(report.formations.every((unit) => unit.id.startsWith("red-")));
  const block = buildOperationalPromptBlock(world, { player: "Redland", operational: true });
  assert.match(block, /Own supply \(Redland\): stock 720\/720 SP, daily yield 240 SP/);
  assert.match(block, /daily upkeep 240 SP/);
  assert.match(block, /manpower pool 8500/);
  assert.match(block, /Active engagements: none\./);
  // A fronts-on or non-operational game gets no operational block.
  assert.equal(buildOperationalPromptBlock(world, { player: "Redland", operational: false }), "");
  // A world without a supply registry still gets the engine-owned rule but says supply is not simulated.
  const bare = buildOperationalPromptBlock({ units: [] }, { player: "Nobody", operational: true });
  assert.match(bare, /no key-settlement supply registry/);
});

test("the block is bounded and deterministic", () => {
  const world = prepared(emu);
  const a = buildOperationalPromptBlock(world, { player: "Emutopia", operational: true });
  const b = buildOperationalPromptBlock(world, { player: "Emutopia", operational: true });
  assert.equal(a, b);
  assert.ok(a.length <= 4200, `length ${a.length}`);
  // A caller can still ask for a smaller budget; the result never exceeds it.
  const tight = buildOperationalPromptBlock(world, { player: "Emutopia", operational: true, maxChars: 2600 });
  assert.ok(tight.length <= 2600, `tight length ${tight.length}`);
  assert.ok(tight.endsWith("…"));
});

test("an active capture appears with progress and pause reason; a marching Capture order reads on the way and is deduped against its job", () => {
  const world = prepared(emu);
  world.siteCaptures = [
    makeJob({ progressHours: 30, paused: "denial", pausedBy: ["kiw-auckland-rifles"], explicit: true }),
    // An unpaused job runs the 2-day / 48 h undefended timer and is automatic.
    makeJob({
      id: "cap-key-wellington-emu-canberra-capital-guards",
      targetId: "key-wellington",
      siteName: "Wellington",
      regionId: "KIW-LN",
      byUnitId: "emu-canberra-capital-guards",
      progressHours: 12,
      paused: "",
      pausedBy: [],
      explicit: false,
    }),
    // A public enemy job: Kiwiland capturing Perth, paused by a garrison.
    makeJob({
      id: "cap-key-perth-kiw-wellington-guards",
      targetId: "key-perth",
      targetKind: "key",
      siteKind: "city",
      siteName: "Perth",
      regionId: "EMU-WA",
      captor: "Kiwiland",
      byUnitId: "kiw-wellington-guards",
      progressHours: 6,
      paused: "garrison",
      pausedBy: [],
    }),
  ];
  world.pendingUnitOrders = [
    // On the way: no siteCaptures job exists for this formation yet.
    {
      id: "player-capture-emu-sunward-armoured",
      unitId: "emu-sunward-armoured",
      kind: "capture",
      targetId: "key-christchurch",
      targetKind: "key",
      targetOwner: "Kiwiland",
      targetLabel: "Christchurch",
      toLng: 172.63,
      toLat: -43.53,
      radiusKm: 0,
      untilRound: 0,
    },
    // Pinned and capturing: its job exists, so the same standing order is not
    // listed again as "on the way".
    {
      id: "player-capture-emu-1st-cassowary-guards",
      unitId: "emu-1st-cassowary-guards",
      kind: "capture",
      targetId: "key-auckland",
      targetKind: "key",
      targetOwner: "Kiwiland",
      targetLabel: "Auckland",
      toLng: 174.76,
      toLat: -36.85,
      radiusKm: 0,
      untilRound: 0,
    },
  ];

  const report = buildOperationalReport(world, { player: "Emutopia" });
  assert.equal(report.captures.length, 3);
  const auckland = report.captures.find((job) => job.targetId === "key-auckland");
  assert.equal(auckland.siteName, "Auckland");
  assert.equal(auckland.byUnitId, "emu-1st-cassowary-guards");
  assert.equal(auckland.progressHours, 30);
  assert.equal(auckland.requiredHours, 72, "a paused (defended) job runs the 72 h timer");
  assert.equal(auckland.paused, "denial");
  assert.deepEqual(auckland.pausedBy, ["kiw-auckland-rifles"]);
  assert.equal(auckland.explicit, true);
  assert.equal(auckland.own, true);
  const wellington = report.captures.find((job) => job.targetId === "key-wellington");
  assert.equal(wellington.requiredHours, 48, "an unpaused (undefended) job runs the 48 h timer");
  assert.equal(wellington.paused, "");
  assert.equal(wellington.explicit, false);
  const perth = report.captures.find((job) => job.targetId === "key-perth");
  assert.equal(perth.own, false, "public enemy jobs are reported too");
  assert.equal(perth.captor, "Kiwiland");
  // Only Christchurch is still marching; the pinned Auckland order is deduped by unitId.
  assert.equal(report.captureOrders.length, 1);
  assert.equal(report.captureOrders[0].targetId, "key-christchurch");
  assert.equal(report.captureOrders[0].onTheWay, true);
  assert.equal(report.captureOrders[0].siteName, "Christchurch");
  assert.equal(report.captureOrders[0].own, true);

  const block = buildOperationalPromptBlock(world, { player: "Emutopia", operational: true });
  assert.match(block, /Own active captures: Capturing Auckland \(Kiwiland\) — 30\.0 \/ 72 h, paused: enemy zone \(Auckland Rifles\); Capturing Wellington \(Kiwiland\) — 12\.0 \/ 48 h \(automatic\); Capturing Christchurch \(Kiwiland\) — on the way\./);
  assert.match(block, /Other active captures: Kiwiland capturing Perth \(Emutopia\) — 6\.0 \/ 72 h, paused: garrison\./);
  assert.doesNotMatch(block, /Capturing Auckland \(Kiwiland\) — on the way/, "a pinned job is not also listed as on the way");
  assert.doesNotMatch(block, /key-auckland|key-wellington|player-capture-|cap-key-|emu-sunward-armoured|kiw-auckland-rifles/);
});

test("a controlled region, a contested region and an enemy site's controller vs sovereign all appear", () => {
  const world = prepared(emu);
  // Emutopia has taken Auckland (Kiwiland's key) while the region stays sovereign Kiwiland;
  // New South Wales is split: Canberra held by Emutopia, Sydney held by Kiwiland.
  world.keySettlements["KIW-NA"].find((key) => key.id === "key-auckland").controller = "Emutopia";
  world.keySettlements["EMU-NSW"].find((key) => key.id === "key-sydney").controller = "Kiwiland";

  const report = buildOperationalReport(world, { player: "Emutopia" });
  const auckland = report.control.keySettlements.find((key) => key.id === "key-auckland");
  assert.equal(auckland.controller, "Emutopia");
  assert.equal(auckland.sovereign, "Kiwiland", "control changed, sovereignty did not");
  assert.equal(auckland.owner, "Kiwiland");
  assert.ok(report.control.capturedKeys.some((key) => key.id === "key-auckland" && key.controller === "Emutopia" && key.sovereign === "Kiwiland"));
  const nsw = report.control.regions.find((region) => region.regionId === "EMU-NSW");
  assert.equal(nsw.contested, true);
  assert.equal(nsw.controller, "");
  assert.deepEqual(nsw.keyHolders, { "key-sydney": "Kiwiland", "key-canberra": "Emutopia" });
  assert.deepEqual(nsw.holders, ["Emutopia", "Kiwiland"]);
  const kiwNa = report.control.regions.find((region) => region.regionId === "KIW-NA");
  assert.equal(kiwNa.contested, false);
  assert.equal(kiwNa.controller, "Emutopia");
  assert.equal(kiwNa.sovereignty, "Kiwiland");
  assert.deepEqual(report.control.controlledRegions.Emutopia.includes("KIW-NA"), true);
  assert.deepEqual(report.control.contestedRegions.map((region) => region.regionId), ["EMU-NSW"]);
  assert.deepEqual(report.control.contestedRegions[0].keyHolders, { "key-sydney": "Kiwiland", "key-canberra": "Emutopia" });
  assert.deepEqual(report.control.own.contestedRegions, ["EMU-NSW"]);
  assert.ok(report.control.own.controlledRegions.includes("KIW-NA"));

  const block = buildOperationalPromptBlock(world, { player: "Emutopia", operational: true });
  assert.match(block, /Region control: controlled — .*KIW-NA; Cassowary Rebels: CSW-NE; Kiwiland: KIW-WB, KIW-LN, KIW-CS, KIW-SL/);
  assert.match(block, /contested — EMU-NSW \(key holders: Sydney — Kiwiland; Canberra — Emutopia\)\./);
  assert.match(block, /Auckland \(KIW-NA: held by Emutopia, sovereign Kiwiland\)/);
  assert.match(block, /Sydney \(EMU-NSW: held by Kiwiland, sovereign Emutopia\)/);
  assert.match(block, /Canberra \(EMU-NSW: Emutopia\)/);
  // The sites in the fully controlled region follow its new controller (captured
  // sites are named, with controller vs sovereign, no internal ids).
  assert.equal(report.control.capturedSites.length, 5, "the 5 ordinary sites in KIW-NA follow its new controller");
  assert.ok(report.control.capturedSites.every((site) => site.controller === "Emutopia" && site.owner === "Kiwiland"));
  assert.match(block, /Captured sites: Port of Auckland \(KIW-NA: held by Emutopia, sovereign Kiwiland\)/);
  assert.doesNotMatch(block, /marker-|key-sydney|key-canberra|key-auckland/);
});

test("logistics grants and allied draw appear in the report and the Allied access line", () => {
  const world = prepared(emu);
  world.logisticsAccess = [
    { id: "la-emu-kiw-1", grantor: "Emutopia", grantee: "Kiwiland", scopes: ["ports", "supply"], targets: "all", supplyShare: 60, since: "2026-12-30" },
    { id: "la-kag-emu-1", grantor: "Kaguland", grantee: "Emutopia", scopes: ["depots", "supply"], targets: "all", supplyShare: 40, since: "2026-12-29" },
    { id: "la-emu-kiw-old", grantor: "Emutopia", grantee: "Kiwiland", scopes: ["airfields"], targets: "all", supplyShare: 0, since: "2026-12-01", revokedAt: "2026-12-20" },
  ];
  world.supply = {
    ...(world.supply || {}),
    Emutopia: {
      stock: 2256, cap: 2256, dailyYield: 752, dailyUpkeep: 88, manpowerPool: 171000, manpowerBase: 171000,
      shortfall: 0, shortfallDays: 0, lastTickDate: "2026-12-30", lastTickRound: 1,
      alliedReceived: 35.5, alliedDraw: { Kaguland: 35.5 }, alliedGiven: { Kiwiland: 12 },
    },
  };
  const report = buildOperationalReport(world, { player: "Emutopia" });
  assert.equal(report.logistics.active, true);
  assert.equal(report.logistics.granted.length, 1, "revoked grants are not listed");
  assert.equal(report.logistics.granted[0].grantee, "Kiwiland");
  assert.deepEqual(report.logistics.granted[0].scopes, ["ports", "supply"]);
  assert.equal(report.logistics.granted[0].supplyShare, 60);
  assert.equal(report.logistics.received.length, 1);
  assert.equal(report.logistics.received[0].grantor, "Kaguland");
  // ports/airfields/depots/supply describe what Emutopia RECEIVES: Kaguland granted depots + supply.
  assert.equal(report.logistics.ports, false);
  assert.equal(report.logistics.depots, true);
  assert.equal(report.logistics.airfields, false);
  assert.equal(report.logistics.supply, true);
  assert.equal(report.logistics.supplyShareGiven, 60);
  assert.equal(report.logistics.supplyShareReceived, 40);
  assert.equal(report.logistics.alliedReceived, 35.5);
  assert.deepEqual(report.logistics.alliedDraw, { Kaguland: 35.5 });
  assert.deepEqual(report.logistics.alliedGiven, { Kiwiland: 12 });
  assert.equal(report.logistics.alliedGivenTotal, 12);
  assert.deepEqual(report.logistics.grantedSupply, [{ id: "la-kag-emu-1", grantor: "Kaguland", supplyShare: 40, targets: "all" }]);

  const block = buildOperationalPromptBlock(world, { player: "Emutopia", operational: true });
  assert.match(block, /Allied access \(Emutopia\): you grant Kiwiland: Ports and Supply up to 60 SP\/day; you receive Kaguland: Depots and Supply up to 40 SP\/day; allied supply drawn this tick: 35\.5 SP from Kaguland; allied supply given this tick: 12 SP to Kiwiland\./);
  assert.doesNotMatch(block, /la-emu-kiw|la-kag-emu|airfields/);
});

test("no capture or control fields are emitted when the world has neither, and no internal ids leak", () => {
  const bare = buildOperationalReport({ units: [] }, { player: "Nobody" });
  assert.deepEqual(bare.captures, []);
  assert.deepEqual(bare.captureOrders, []);
  assert.deepEqual(bare.control.keySettlements, []);
  assert.deepEqual(bare.control.regions, []);
  assert.deepEqual(bare.control.controlledRegions, {});
  assert.deepEqual(bare.control.contestedRegions, []);
  assert.deepEqual(bare.control.capturedKeys, []);
  assert.deepEqual(bare.control.capturedSites, []);
  assert.deepEqual(bare.control.own.controlledRegions, []);
  assert.deepEqual(bare.control.own.heldKeys, []);
  assert.deepEqual(bare.control.own.sources.cities, []);
  assert.equal(bare.control.own.sources.dailyYield, 0);
  assert.equal(bare.control.own.manpowerPool, 0);
  assert.equal(bare.logistics.active, false);
  assert.deepEqual(bare.logistics.granted, []);
  assert.deepEqual(bare.logistics.received, []);
  assert.equal(bare.logistics.alliedReceived, 0);
  const bareBlock = buildOperationalPromptBlock({ units: [] }, { player: "Nobody", operational: true });
  assert.doesNotMatch(bareBlock, /Captures and Control|Allied access|Key settlements:|Region control:|Own active captures/);
  assert.match(bareBlock, /no key-settlement supply registry/);
  assert.match(bareBlock, /The engine also owns capture progress, key-settlement controllers, region control, supply, readiness and logistics\./);

  // A world with control but no captures / grants: the control section shows, the capture and access lines stay quiet.
  const world = prepared(tiny);
  const report = buildOperationalReport(world, { player: "Redland" });
  const block = buildOperationalPromptBlock(world, { player: "Redland", operational: true });
  assert.equal(report.captures.length, 0);
  assert.equal(report.logistics.active, false);
  assert.match(block, /Captures and Control/);
  assert.match(block, /Own active captures: none\./);
  assert.doesNotMatch(block, /Other active captures|Allied access/);
  assert.doesNotMatch(block, /key-redport|key-redford|red-1st-rifles|red-border-irregulars/);
});

test("the prompt states engine ownership of captures/control and the model's limits, and excludes raw internal ids", () => {
  const world = prepared(emu);
  world.siteCaptures = [makeJob({ progressHours: 30, paused: "", pausedBy: [] })];
  world.logisticsAccess = [
    { id: "la-kag-emu-1", grantor: "Kaguland", grantee: "Emutopia", scopes: ["supply"], targets: "all", supplyShare: 40, since: "2026-12-29" },
  ];
  world.supply = {
    ...(world.supply || {}),
    Emutopia: {
      stock: 2256, cap: 2256, dailyYield: 752, dailyUpkeep: 88, manpowerPool: 171000, manpowerBase: 171000,
      shortfall: 0, shortfallDays: 0, alliedReceived: 20, alliedDraw: { Kaguland: 20 },
    },
  };
  const block = buildOperationalPromptBlock(world, { player: "Emutopia", operational: true });
  assert.match(block, /The engine also owns capture progress, key-settlement controllers, region control, supply, readiness and logistics\./);
  assert.match(block, /Do not invent, alter or narrate captures, control changes or region control the engine did not produce/);
  assert.match(block, /do not write regionControlOps, transfer owners or change sovereignty, or move land formations directly with unitOps/);
  assert.match(block, /the operational layer runs engine-owned and you narrate this report/);
  assert.match(block, /Orders for the player's formations are given on the map card \(Move, Attack, Hold, Withdraw, Capture\)/);
  // Stage 4: AI nations may be given next-period orders; the story cannot move
  // land formations directly and the player's formations are only the player's
  // (or delegated AI Command's) to order.
  assert.match(block, /AI nations may order their own land formations \(Move, Attack, Capture, Hold, Withdraw\), raise or reinforce at a controlled key settlement, and declare war\./);
  assert.match(block, /Next-period orders go in operationalOrders \(story unitOps on land become orders\) and never change this report; the player's formations are ordered only by the player or delegated AI Command\./);
  assert.match(block, /the model may give AI nations' land formations next-skip orders in operationalOrders \(see \[Operational Orders\]\), or through story unitOps on land\./);
  assert.doesNotMatch(block, /key-auckland|key-perth|emu-1st-cassowary-guards|cap-key-|la-kag-emu|kiw-auckland-rifles/);
  assert.doesNotMatch(block, /unitOps for the player|write Capture orders yourself/i);
});

test("a large world (40 formations, 4 jobs, 19 keys, contested region, grants) stays within the prompt budget and keeps its capture/control summary", () => {
  const world = prepared(emu);
  for (let i = 5; i <= 40; i += 1) {
    world.units.push({
      id: `emu-extra-${i}`,
      name: `Extra Guards Battalion ${i}`,
      type: "infantry",
      echelon: "battalion",
      maneuverClass: "infantry",
      ownerCode: "Emutopia",
      strength: 100,
      readiness: 100,
      status: "idle",
      lng: 130 + (i % 8),
      lat: -25 + (i % 6),
    });
  }
  world.siteCaptures = [
    makeJob({ id: "cap-1", targetId: "key-auckland", siteName: "Auckland", regionId: "KIW-NA", byUnitId: "emu-1st-cassowary-guards", progressHours: 30, paused: "denial", pausedBy: ["kiw-auckland-rifles"] }),
    makeJob({ id: "cap-2", targetId: "key-hamilton", siteName: "Hamilton", regionId: "KIW-WB", byUnitId: "emu-canberra-capital-guards", progressHours: 12, paused: "", explicit: false }),
    makeJob({ id: "cap-3", targetId: "key-wellington", siteName: "Wellington", regionId: "KIW-LN", byUnitId: "emu-sunward-armoured", progressHours: 6, paused: "battlefield", pausedBy: ["eng-1"] }),
    makeJob({ id: "cap-4", targetId: "key-perth", siteName: "Perth", regionId: "EMU-WA", captor: "Kiwiland", byUnitId: "kiw-wellington-guards", progressHours: 24, paused: "garrison", pausedBy: [] }),
  ];
  world.keySettlements["EMU-NSW"].find((key) => key.id === "key-sydney").controller = "Kiwiland";
  world.logisticsAccess = [
    { id: "la-kag-emu-1", grantor: "Kaguland", grantee: "Emutopia", scopes: ["ports", "supply"], targets: "all", supplyShare: 40, since: "2026-12-29" },
  ];
  world.supply = {
    ...(world.supply || {}),
    Emutopia: {
      stock: 2256, cap: 2256, dailyYield: 752, dailyUpkeep: 88, manpowerPool: 171000, manpowerBase: 171000,
      shortfall: 0, shortfallDays: 0, alliedReceived: 20, alliedDraw: { Kaguland: 20 },
    },
  };
  const report = buildOperationalReport(world, { player: "Emutopia" });
  assert.equal(report.formations.length, 40);
  assert.equal(report.captures.length, 4);
  assert.equal(report.control.keySettlements.length, 19);
  const block = buildOperationalPromptBlock(world, { player: "Emutopia", operational: true });
  assert.ok(block.length <= 4200, `length ${block.length}`);
  assert.ok(block.length <= 4200, `default maxChars is 4200, got ${block.length}`);
  assert.match(block, /^\[Land Combat and Supply — engine-owned\]/);
  assert.match(block, /The engine also owns capture progress, key-settlement controllers, region control, supply, readiness and logistics\./);
  assert.match(block, /Captures and Control/);
  assert.match(block, /Own active captures: Capturing Auckland \(Kiwiland\) — 30\.0 \/ 72 h, paused: enemy zone \(Auckland Rifles\); Capturing Hamilton \(Kiwiland\) — 12\.0 \/ 48 h \(automatic\); Capturing Wellington \(Kiwiland\) — 6\.0 \/ 72 h, paused: battlefield \(1 engagement\)\./);
  assert.match(block, /Other active captures: Kiwiland capturing Perth \(Emutopia\) — 24\.0 \/ 72 h, paused: garrison\./);
  assert.match(block, /Your control \(Emutopia\): controlled regions /);
  assert.match(block, /Region control: .*contested — EMU-NSW \(key holders: Sydney — Kiwiland; Canberra — Emutopia\)\./);
  assert.match(block, /Allied access \(Emutopia\): you receive Kaguland: Ports and Supply up to 40 SP\/day; allied supply drawn this tick: 20 SP from Kaguland\./);
  assert.match(block, /Orders for the player's formations are given on the map card/);
  assert.doesNotMatch(block, /key-auckland|emu-extra-5|emu-1st-cassowary-guards|cap-1|la-kag-emu/);
  // Determinism holds for the large world too.
  assert.equal(block, buildOperationalPromptBlock(world, { player: "Emutopia", operational: true }));
});
