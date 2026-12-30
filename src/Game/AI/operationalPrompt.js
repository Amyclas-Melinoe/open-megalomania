/*! Open Megalomania — fork: what a time skip is told about the engine's land, capture, control and logistics state, 2026-12-31. AGPL-3.0-or-later; see LICENSE. */
// The operational equivalent of the ledger brief: a compact, deterministic
// report of the player's supply, formations and active engagements, the active
// capture jobs and key-settlement / region control, the player's controlled
// sources and the allied logistics access in force, plus the rules that keep
// the model out of the engine's outcomes. Pure and import-free but for the
// runtime rule modules, so it runs in bare Node tests.
//
// Under the full-observation Stage 3 build, the player's own supply and
// readiness figures and public capture/control facts are written; hidden enemy
// dispositions and stock will be filtered by perception when fog lands.

import { controlledSources, isCombatIneffective, readinessOf, supplyActive, supplyOverview, unitUpkeepPerDay } from "../../runtime/supply.js";
import { activeEngagements } from "../../runtime/unitEngagements.js";
import { capturableSites, findCapturableSite, keySettlementList, keySovereignOf, regionControlMap } from "../../runtime/regionControl.js";
import { CAPTURE_CONSTANTS } from "../../runtime/siteCapture.js";
import { describeAccessScopes, grantedSupplyFor, logisticsAccessSummary } from "../../runtime/logisticsAccess.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();
const round1 = (value) => Math.round((Number(value) || 0) * 10) / 10;
const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;
const list = (items, limit = 16) => {
  const rows = Array.isArray(items) ? items.slice(0, limit) : [];
  return rows.length ? rows.join("; ") : "none";
};

// Pause reasons persisted on a capture job (siteCapture.js). Any pause means the
// site is defended at that moment (3-day / 72 h timer); an unpaused job is the
// 2-day / 48 h undefended timer. Progress is kept while paused and never reset.
const CAPTURE_PAUSES = new Set(["denial", "garrison", "battlefield"]);
const PAUSED_LABEL = Object.freeze({ denial: "enemy zone", garrison: "garrison", battlefield: "battlefield" });
const HOURS_NORMAL = Number(CAPTURE_CONSTANTS?.NORMAL_HOURS) || 72;
const HOURS_UNDEFENDED = Number(CAPTURE_CONSTANTS?.UNDEFENDED_HOURS) || 48;

// Active capture jobs (all public in this full-observation build): own jobs and
// the other powers' jobs alike. `persisted` fields are read as-is; the report
// adds the effective timer, a stable pause label, the owning flag and `own`.
const captureJobRows = (world, own) => {
  const jobs = Array.isArray(world?.siteCaptures) ? world.siteCaptures : [];
  const rows = [];
  for (const job of jobs) {
    if (!job || typeof job !== "object") continue;
    const rawPause = fold(job.paused);
    const paused = CAPTURE_PAUSES.has(rawPause) ? rawPause : "";
    const pausedBy = (Array.isArray(job.pausedBy) ? job.pausedBy : []).map(clean).filter(Boolean);
    const targetId = clean(job.targetId);
    rows.push({
      id: clean(job.id),
      siteName: clean(job.siteName) || targetId,
      targetId,
      targetKind: clean(job.targetKind) || "site",
      siteKind: clean(job.siteKind),
      regionId: clean(job.regionId),
      captor: clean(job.captor),
      byUnitId: clean(job.byUnitId),
      progressHours: Math.max(0, round2(job.progressHours)),
      requiredHours: paused ? HOURS_NORMAL : HOURS_UNDEFENDED,
      paused,
      pausedBy,
      explicit: job.explicit === true,
      own: Boolean(own) && fold(job.captor) === own,
      onTheWay: false,
    });
  }
  return rows;
};

// Explicit Capture orders still marching: the order lives in pendingUnitOrders
// until the formation reaches its own zone of control around the site, when a
// siteCaptures job with explicit: true appears and the order stays pending
// (pinned) beside it. Dedupe by unitId so a pinned unit is listed once, as its job.
const captureOrderRows = (world, jobUnitIds) => {
  const orders = Array.isArray(world?.pendingUnitOrders) ? world.pendingUnitOrders : [];
  const units = Array.isArray(world?.units) ? world.units : [];
  const unitById = new Map(units.filter((unit) => unit && typeof unit === "object").map((unit) => [clean(unit.id), unit]));
  const rows = [];
  for (const order of orders) {
    if (!order || typeof order !== "object" || fold(order.kind) !== "capture") continue;
    const unitId = clean(order.unitId);
    if (!unitId || jobUnitIds.has(unitId)) continue;
    const unit = unitById.get(unitId);
    if (!unit) continue;
    const targetId = clean(order.targetId);
    const site = targetId ? findCapturableSite(world, targetId) : null;
    const targetLabel = clean(order.targetLabel);
    const owner = clean(unit.ownerCode);
    rows.push({
      id: clean(order.id),
      unitId,
      unitName: clean(unit.name) || unitId,
      captor: owner,
      targetId,
      targetKind: clean(order.targetKind) || clean(site?.targetKind) || "site",
      targetLabel,
      siteName: targetLabel || clean(site?.name) || targetId,
      regionId: clean(site?.regionId),
      targetOwner: clean(order.targetOwner),
      own: false,
      onTheWay: true,
    });
  }
  return rows;
};

const regionEntries = (world) => {
  const map = regionControlMap(world);
  return Object.entries(map).map(([regionId, entry]) => ({
    regionId: clean(regionId),
    controller: clean(entry?.controller),
    contested: entry?.contested === true,
    holders: (Array.isArray(entry?.holders) ? entry.holders : []).map(clean).filter(Boolean),
    keyHolders: Object.fromEntries(
      Object.entries(entry?.keyHolders && typeof entry.keyHolders === "object" ? entry.keyHolders : {})
        .map(([keyId, holder]) => [clean(keyId), clean(holder)]),
    ),
    sovereignty: clean(entry?.sovereignty),
    administeringPolity: clean(entry?.administeringPolity),
  }));
};

const keyRowsOf = (world) => keySettlementList(world).map((key) => ({
  id: clean(key.id),
  name: clean(key.name),
  regionId: clean(key.regionId),
  kind: clean(key.kind) || "city",
  controller: clean(key.controller),
  owner: clean(key.ownerCode),
  sovereign: clean(keySovereignOf(key, world)) || clean(key.ownerCode),
  administrative: key.administrative === true,
  controllerSince: clean(key.controllerSince),
  capturedBy: clean(key.capturedBy),
  population: Math.round(Number(key.population) || 0),
}));

// Ordinary capturable sites whose effective controller differs from their
// nominal owner (captured ports and economy sites). Keys are covered above.
const capturedSiteRows = (world) => {
  let sites = [];
  try {
    sites = capturableSites(world);
  } catch {
    sites = [];
  }
  return sites
    .filter((site) => clean(site?.targetKind) !== "key")
    .filter((site) => clean(site?.controller) && clean(site?.ownerCode) && fold(site.controller) !== fold(site.ownerCode))
    .map((site) => ({
      targetId: clean(site.targetId),
      siteKind: clean(site.siteKind) || "economy",
      name: clean(site.name) || clean(site.targetId),
      regionId: clean(site.regionId),
      owner: clean(site.ownerCode),
      controller: clean(site.controller),
    }));
};

const supplyEntryFor = (world, polity) => {
  const wanted = fold(polity);
  if (!wanted || !world?.supply || typeof world.supply !== "object") return null;
  for (const [key, value] of Object.entries(world.supply)) {
    if (fold(key) === wanted && value && typeof value === "object" && !Array.isArray(value)) return value;
  }
  return null;
};

// Allied draw maps are `{ [polity]: SP }` objects on world.supply[polity]
// (`alliedDraw` / `alliedGiven`), absent when nothing moved this tick.
const amountMap = (value) => {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, raw] of Object.entries(value)) {
    const name = clean(key);
    const amount = round2(raw);
    if (name && amount > 0) out[name] = amount;
  }
  return out;
};
const sumAmounts = (value) => round2(Object.values(value).reduce((total, amount) => total + (Number(amount) || 0), 0));

const grantRow = (grant) => ({
  id: clean(grant?.id),
  grantor: clean(grant?.grantor),
  grantee: clean(grant?.grantee),
  scopes: (Array.isArray(grant?.scopes) ? grant.scopes : []).map(clean).filter(Boolean),
  targets: Array.isArray(grant?.targets) ? grant.targets.map(clean).filter(Boolean) : "all",
  supplyShare: round1(grant?.supplyShare),
  since: clean(grant?.since),
  ...(clean(grant?.terms) ? { terms: clean(grant.terms) } : {}),
});

export const buildOperationalReport = (world, { player = "" } = {}) => {
  if (!world || typeof world !== "object") return null;
  const own = fold(player);
  const overview = supplyOverview(world);
  const units = Array.isArray(world.units) ? world.units : [];
  const ownUnits = own ? units.filter((unit) => fold(unit.ownerCode) === own) : units;
  const engagements = activeEngagements(world).map((engagement) => ({
    id: clean(engagement.id),
    warId: clean(engagement.warId),
    contact: engagement.contact && typeof engagement.contact === "object" ? engagement.contact : null,
    escalation: clean(engagement.escalation) || "contact",
    zoneRadiusKm: Number(engagement.zoneRadiusKm) || 0,
    sides: (Array.isArray(engagement.sides) ? engagement.sides : []).map((side) => ({
      owners: Array.isArray(side?.owners) ? side.owners.map(clean).filter(Boolean) : [],
      effectivePower: round1(side?.effectivePower),
    })),
    members: (Array.isArray(engagement.members) ? engagement.members : []).map((member) => ({
      unitId: clean(member?.unitId),
      owner: clean(member?.owner),
      role: clean(member?.role),
    })),
    elapsedDays: round1(engagement.elapsedDays),
  }));
  const ownSupply = overview?.polities?.find((row) => fold(row.polity) === own) ?? null;

  // ---- captures: active jobs and explicit orders still on the way -----------
  const captures = captureJobRows(world, own);
  const jobUnitIds = new Set(captures.map((row) => row.byUnitId).filter(Boolean));
  const captureOrders = captureOrderRows(world, jobUnitIds).map((row) => ({ ...row, own: Boolean(own) && fold(row.captor) === own }));

  // ---- control: key settlements, regions, the player's own rights ------------
  const keys = keyRowsOf(world);
  const regions = regionEntries(world);
  const controlledRegions = {};
  for (const region of regions) {
    if (region.contested || !region.controller) continue;
    if (!controlledRegions[region.controller]) controlledRegions[region.controller] = [];
    controlledRegions[region.controller].push(region.regionId);
  }
  const contestedRegions = regions.filter((region) => region.contested).map((region) => ({
    regionId: region.regionId,
    holders: [...region.holders],
    keyHolders: { ...region.keyHolders },
    sovereignty: region.sovereignty,
  }));
  const sources = own ? controlledSources(world, player) : null;
  const ownControlledRegions = regions
    .filter((region) => !region.contested && fold(region.controller) === own)
    .map((region) => region.regionId);
  const ownContestedRegions = regions
    .filter((region) => region.contested && (region.holders.some((holder) => fold(holder) === own) || fold(region.sovereignty) === own))
    .map((region) => region.regionId);
  const heldKeys = keys.filter((key) => fold(key.controller) === own);
  const capturedKeys = keys
    .filter((key) => key.controller && key.sovereign && fold(key.controller) !== fold(key.sovereign))
    .map((key) => ({ id: key.id, name: key.name, regionId: key.regionId, controller: key.controller, sovereign: key.sovereign }));
  const capturedSites = capturedSiteRows(world);
  const control = {
    keySettlements: keys,
    regions,
    controlledRegions,
    contestedRegions,
    capturedKeys,
    capturedSites,
    own: {
      polity: clean(player),
      controlledRegions: ownControlledRegions,
      contestedRegions: ownContestedRegions,
      heldKeys: heldKeys.map((key) => key.name),
      heldKeyCount: heldKeys.length,
      totalKeys: keys.length,
      sources: sources ? {
        cities: (Array.isArray(sources.cities) ? sources.cities : []).map((city) => ({
          name: clean(city.name),
          regionId: clean(city.regionId),
          yield: round1(city.yield),
        })),
        facilities: (Array.isArray(sources.facilities) ? sources.facilities : []).map((facility) => ({
          type: clean(facility.type),
          regionId: clean(facility.regionId),
          yield: round1(facility.yield),
        })),
        cityYield: round1(sources.cityYield),
        facilityYield: round1(sources.facilityYield),
        dailyYield: round1(sources.dailyYield),
        manpowerContribution: round1(sources.manpowerContribution),
      } : null,
      yield: sources ? {
        cities: round1(sources.cityYield),
        facilities: round1(sources.facilityYield),
        total: round1(sources.dailyYield),
      } : null,
      manpowerPool: ownSupply ? Math.round(ownSupply.manpowerPool || 0) : 0,
    },
  };

  // ---- logistics: grants in force, allowed supply shares, allied draw --------
  const access = logisticsAccessSummary(world, player);
  const supplyState = supplyEntryFor(world, player);
  const alliedDraw = amountMap(supplyState?.alliedDraw);
  const alliedGiven = amountMap(supplyState?.alliedGiven);
  const receivedRaw = Number(supplyState?.alliedReceived);
  const alliedReceived = round2(Number.isFinite(receivedRaw) && receivedRaw > 0 ? receivedRaw : sumAmounts(alliedDraw));
  const alliedGivenTotal = sumAmounts(alliedGiven);
  const granted = (Array.isArray(access?.granted) ? access.granted : []).map(grantRow);
  const received = (Array.isArray(access?.received) ? access.received : []).map(grantRow);
  const grantedSupply = grantedSupplyFor(world, player).map((entry) => ({
    id: clean(entry.id),
    grantor: clean(entry.grantor),
    supplyShare: round1(entry.supplyShare),
    targets: entry.targets === "all" ? "all" : Array.isArray(entry.targets) ? entry.targets.map(clean).filter(Boolean) : "all",
  }));
  const logistics = {
    granted,
    received,
    grantedSupply,
    ports: access?.ports === true,
    airfields: access?.airfields === true,
    depots: access?.depots === true,
    supply: access?.supply === true,
    supplyShareGiven: round1(access?.supplyShareGiven),
    supplyShareReceived: round1(access?.supplyShareReceived),
    alliedReceived,
    alliedDraw,
    alliedGiven,
    alliedGivenTotal,
    active: granted.length > 0 || received.length > 0 || alliedReceived > 0 || alliedGivenTotal > 0,
  };

  return {
    active: supplyActive(world),
    polity: clean(player),
    supply: ownSupply ? {
      stock: round1(ownSupply.stock),
      cap: round1(ownSupply.cap),
      dailyYield: round1(ownSupply.dailyYield),
      dailyUpkeep: round1(ownSupply.dailyUpkeep),
      net: round1(ownSupply.net),
      shortfall: round1((ownSupply.shortfall || 0) * 100),
      manpowerPool: Math.round(ownSupply.manpowerPool || 0),
      cityYield: round1(ownSupply.cityYield),
      facilityYield: round1(ownSupply.facilityYield),
      ineffectiveCount: ownSupply.ineffectiveCount ?? 0,
    } : null,
    formations: ownUnits.map((unit) => ({
      id: clean(unit.id),
      name: clean(unit.name),
      type: clean(unit.type),
      echelon: clean(unit.echelon),
      maneuverClass: clean(unit.maneuverClass),
      strength: Math.round(Number(unit.strength) || 0),
      readiness: round1(readinessOf(unit)),
      upkeepPerDay: round1(unitUpkeepPerDay(unit)),
      combatIneffective: isCombatIneffective(unit),
      status: clean(unit.status),
      posture: clean(unit.posture),
      committedTo: clean(unit.committedTo),
      cooldownHours: round1(unit.withdrawCooldownHours),
    })),
    engagements,
    keySettlements: keys.map((key) => ({
      id: key.id,
      name: key.name,
      regionId: key.regionId,
      controller: key.controller,
      population: key.population,
      owner: key.owner,
      sovereign: key.sovereign,
      administrative: key.administrative,
    })),
    captures,
    captureOrders,
    control,
    logistics,
  };
};

// The block appended to a skip's [Land Combat and Supply] section. "" when the
// caller says this is not a fronts-off operational world.
export const buildOperationalPromptBlock = (world, { player = "", operational = true, maxChars = 4200 } = {}) => {
  if (!operational) return "";
  const report = buildOperationalReport(world, { player });
  if (!report) return "";
  const own = fold(player);
  const units = Array.isArray(world.units) ? world.units : [];
  const unitById = new Map(units.filter((unit) => unit && typeof unit === "object").map((unit) => [clean(unit.id), unit]));
  const keyById = new Map(report.control.keySettlements.map((key) => [key.id, key]));
  const regionById = new Map(report.control.regions.map((region) => [region.regionId, region]));

  const targetPower = (row) => {
    const key = keyById.get(row.targetId);
    if (key) return clean(key.sovereign) || clean(key.owner);
    return clean(regionById.get(row.regionId)?.sovereignty);
  };
  const capturePlace = (row) => {
    const name = row.siteName || keyById.get(row.targetId)?.name || "a site";
    const power = targetPower(row);
    return power ? `${name} (${power})` : name;
  };
  const pausedByText = (row) => {
    const ids = Array.isArray(row.pausedBy) ? row.pausedBy : [];
    if (!ids.length) return "";
    if (row.paused === "battlefield") {
      return ` (${ids.length} engagement${ids.length === 1 ? "" : "s"})`;
    }
    const names = ids.map((id) => clean(unitById.get(id)?.name)).filter(Boolean);
    if (!names.length) return "";
    return ` (${names.slice(0, 3).join(", ")}${names.length > 3 ? ` +${names.length - 3} more` : ""})`;
  };
  const captureText = (row, ownRow) => {
    const place = capturePlace(row);
    if (row.onTheWay) return ownRow ? `Capturing ${place} — on the way` : `${row.captor} capturing ${place} — on the way`;
    const paused = row.paused ? `, paused: ${PAUSED_LABEL[row.paused] || row.paused}${pausedByText(row)}` : "";
    const auto = row.explicit ? "" : " (automatic)";
    const body = `${Number(row.progressHours).toFixed(1)} / ${row.requiredHours} h${paused}${auto}`;
    return ownRow ? `Capturing ${place} — ${body}` : `${row.captor} capturing ${place} — ${body}`;
  };

  const ownCaptureRows = [
    ...report.captures.filter((row) => row.own),
    ...report.captureOrders.filter((row) => row.own),
  ];
  const otherCaptureRows = report.captures.filter((row) => !row.own);
  const hasCaptures = report.captures.length > 0 || report.captureOrders.length > 0;
  const hasControl = report.control.keySettlements.length > 0 || report.control.regions.length > 0;
  const hasControlSection = hasCaptures || hasControl;

  // ---- fixed lines ------------------------------------------------------------
  const linesTop = [];
  linesTop.push("[Land Combat and Supply — engine-owned]");
  linesTop.push(
    "The game engine resolves land movement, zone-of-control contact, engagements, losses, push-back, Withdraw, supply stock, upkeep, readiness and combat-ineffectiveness from the formations on the map and the orders already issued. "
    + "The engine also owns capture progress, key-settlement controllers, region control, supply, readiness and logistics. "
    + "You cannot change those outcomes, erase losses, restore readiness, move the supply stock, or hand over ground by writing events, unitOps, impacts or front orders. "
    + "Do not invent, alter or narrate captures, control changes or region control the engine did not produce; do not write regionControlOps, transfer owners or change sovereignty, move land formations under orders, or issue Capture or Attack orders in this build — the operational layer runs engine-owned and you narrate this report. "
    + "Do not write land battle results, casualty counts, supply/readiness numbers, push-backs or withdrawals as if you decided them; narrate only what the engine reports with this turn. "
    + "Wars open only through an attack order at issue; never start a war at first contact or duplicate a war the game already lists.",
  );
  if (!report.active) {
    linesTop.push("This scenario has no key-settlement supply registry: supply is not simulated here.");
  } else if (report.supply) {
    const s = report.supply;
    linesTop.push(
      `Own supply (${report.polity}): stock ${s.stock}/${s.cap} SP, daily yield ${s.dailyYield} SP (cities ${s.cityYield}, facilities ${s.facilityYield}), `
      + `daily upkeep ${s.dailyUpkeep} SP, net ${s.net >= 0 ? "+" : ""}${s.net} SP/day, shortfall ${s.shortfall}% this tick; `
      + `manpower pool ${s.manpowerPool}; combat-ineffective formations ${s.ineffectiveCount}.`,
    );
  } else {
    linesTop.push(`No supply pool exists yet for ${report.polity || "the player"}.`);
  }

  // ---- Captures and Control (engine-owned) -------------------------------------
  const sectionLines = [];
  if (hasControlSection) {
    sectionLines.push("Captures and Control (engine-owned — narrate only what this report states):");
    if (ownCaptureRows.length) {
      sectionLines.push(`Own active captures: ${list(ownCaptureRows.map((row) => captureText(row, true)), 8)}.`);
    } else {
      sectionLines.push("Own active captures: none.");
    }
    if (otherCaptureRows.length) {
      sectionLines.push(`Other active captures: ${list(otherCaptureRows.map((row) => captureText(row, false)), 8)}.`);
    }
    if (hasControl) {
      const ownControl = report.control.own;
      const ownParts = [];
      if (ownControl.controlledRegions.length) ownParts.push(`controlled regions ${ownControl.controlledRegions.join(", ")}`);
      else ownParts.push("controlled regions none");
      if (ownControl.contestedRegions.length) ownParts.push(`contested regions ${ownControl.contestedRegions.join(", ")}`);
      if (ownControl.heldKeys.length) ownParts.push(`key settlements held ${ownControl.heldKeys.join(", ")}`);
      if (ownControl.sources) {
        const fac = ownControl.sources.facilities.length;
        ownParts.push(
          `controlled sources ${ownControl.sources.cities.length} key settlement${ownControl.sources.cities.length === 1 ? "" : "s"}, ${fac} facilit${fac === 1 ? "y" : "ies"}, `
          + `yield ${ownControl.sources.dailyYield} SP/day (cities ${ownControl.sources.cityYield}, facilities ${ownControl.sources.facilityYield}), `
          + `manpower contribution ${ownControl.sources.manpowerContribution}`,
        );
      }
      if (report.polity) sectionLines.push(`Your control (${report.polity}): ${ownParts.join("; ")}.`);

      const controlledGroups = Object.entries(report.control.controlledRegions);
      const controlledText = controlledGroups
        .map(([controller, ids]) => `${controller}: ${ids.slice(0, 12).join(", ")}${ids.length > 12 ? ` +${ids.length - 12} more` : ""}`)
        .join("; ") || "none";
      const contestedText = report.control.contestedRegions
        .slice(0, 6)
        .map((region) => {
          const holders = Object.entries(region.keyHolders)
            .map(([keyId, holder]) => `${keyById.get(keyId)?.name || "a key settlement"} — ${holder || "unheld"}`)
            .slice(0, 6);
          const more = Object.keys(region.keyHolders).length > 6 ? `; +${Object.keys(region.keyHolders).length - 6} more` : "";
          return `${region.regionId} (key holders: ${holders.join("; ")}${more})`;
        })
        .join("; ") || "none";
      if (report.control.regions.length) {
        sectionLines.push(`Region control: controlled — ${controlledText}; contested — ${contestedText}.`);
      }
      if (report.control.capturedSites.length) {
        const rows = report.control.capturedSites.slice(0, 8).map((site) => `${site.name} (${site.regionId}: held by ${site.controller}, sovereign ${site.owner})`);
        const more = report.control.capturedSites.length > 8 ? `; +${report.control.capturedSites.length - 8} more` : "";
        sectionLines.push(`Captured sites: ${rows.join("; ")}${more}.`);
      }
      sectionLines.push(
        "Control rights: a controller uses the facilities, revenues, manpower and supply base of the key settlements and sites it holds (captured sites operate for their captor); "
        + "holding every key of a region passes its sites to that controller; sovereignty never changes by capture, and a contested region pays no region-wide yield.",
      );
    }
  }

  // ---- Allied access (only when grants or draw exist) --------------------------
  const accessParts = [];
  if (report.logistics.active) {
    const describeGrant = (grant, otherKey) => {
      const other = grant[otherKey];
      const scopes = describeAccessScopes(grant.scopes) || grant.scopes.join(", ");
      const allowance = grant.scopes.includes("supply") && grant.supplyShare > 0 ? ` up to ${grant.supplyShare} SP/day` : "";
      const targets = grant.targets === "all" ? "" : ` at ${grant.targets.length} named target${grant.targets.length === 1 ? "" : "s"}`;
      return `${other}: ${scopes}${allowance}${targets}`;
    };
    if (report.logistics.granted.length) {
      accessParts.push(`you grant ${report.logistics.granted.map((grant) => describeGrant(grant, "grantee")).join("; ")}`);
    }
    if (report.logistics.received.length) {
      accessParts.push(`you receive ${report.logistics.received.map((grant) => describeGrant(grant, "grantor")).join("; ")}`);
    }
    if (report.logistics.alliedReceived > 0) {
      const from = Object.entries(report.logistics.alliedDraw).map(([grantor, sp]) => `${sp} SP from ${grantor}`);
      accessParts.push(`allied supply drawn this tick: ${from.length ? from.join(", ") : `${report.logistics.alliedReceived} SP`}`);
    }
    if (report.logistics.alliedGivenTotal > 0) {
      const to = Object.entries(report.logistics.alliedGiven).map(([grantee, sp]) => `${sp} SP to ${grantee}`);
      accessParts.push(`allied supply given this tick: ${to.join(", ")}`);
    }
  }
  const alliedLine = accessParts.length
    ? `Allied access (${report.polity || "the player"}): ${accessParts.join("; ")}.`
    : "";

  // ---- variable rows: formations, engagements, key settlements ----------------
  const formationRows = report.formations.map((unit) => {
    const flags = [
      unit.combatIneffective ? "COMBAT INEFFECTIVE" : "",
      unit.committedTo ? `engaged ${unit.committedTo}` : "",
      unit.status === "withdrawing" ? "withdrawing" : "",
      unit.cooldownHours > 0 ? `cooldown ${unit.cooldownHours}h` : "",
    ].filter(Boolean).join(", ");
    return `${unit.name} [${unit.type}${unit.echelon ? ` ${unit.echelon}` : ""}${unit.maneuverClass ? `/${unit.maneuverClass}` : ""}] str ${unit.strength}% readiness ${unit.readiness}% upkeep ${unit.upkeepPerDay} SP/day${flags ? ` (${flags})` : ""}`;
  });
  const engagementRows = report.engagements.map((engagement) => {
    const sides = engagement.sides.map((side) => side.owners.join(" + ") || "unknown").join(" vs ");
    const at = engagement.contact ? ` near ${Number(engagement.contact.lat).toFixed(2)}, ${Number(engagement.contact.lng).toFixed(2)}` : "";
    return `${engagement.id} (${engagement.warId || "war"}): ${sides}${at}, ${engagement.escalation}, ${engagement.members.length} formation(s), ${engagement.elapsedDays} day(s)`;
  });
  const keyRows = report.control.keySettlements.map((key) => {
    const held = key.controller || "uncontrolled";
    const sovereign = key.sovereign || key.owner;
    if (sovereign && fold(held) !== fold(sovereign)) {
      return `${key.name} (${key.regionId}: held by ${held}, sovereign ${sovereign})`;
    }
    return `${key.name} (${key.regionId}: ${held})`;
  });
  const tailOrders = "Orders for the player's formations are given on the map card (Move, Attack, Hold, Withdraw, Capture); the engine executes them on the next skip. AI formations defend themselves when contacted, but the model does not issue their Attack/Withdraw/Capture orders in this build.";

  const compose = ({ formationCount, engagementCount, keyCount }) => {
    const lines = [...linesTop];
    if (hasControlSection) lines.push(...sectionLines);
    if (formationRows.length) {
      if (formationCount <= 0) {
        lines.push(`Own formations (${report.formations.length}): not listed within the prompt budget; see the map and unit cards.`);
      } else {
        const shown = formationRows.slice(0, formationCount);
        const more = report.formations.length > shown.length ? ` (+${report.formations.length - shown.length} more not listed)` : "";
        lines.push(`Own formations (${report.formations.length}): ${shown.join("; ")}${more}.`);
      }
    } else {
      lines.push(`Own formations: none listed for ${report.polity || "the player"}.`);
    }
    if (engagementRows.length) {
      if (engagementCount <= 0) {
        lines.push(`Active engagements (${report.engagements.length}): not listed within the prompt budget.`);
      } else {
        const shown = engagementRows.slice(0, engagementCount);
        const more = report.engagements.length > shown.length ? ` (+${report.engagements.length - shown.length} more not listed)` : "";
        lines.push(`Active engagements: ${shown.join("; ")}${more}.`);
      }
    } else {
      lines.push("Active engagements: none.");
    }
    if (keyRows.length) {
      if (keyCount <= 0) {
        lines.push(`Key settlements (${keyRows.length}): not listed within the prompt budget.`);
      } else {
        const shown = keyRows.slice(0, keyCount);
        const more = keyRows.length > shown.length ? ` (+${keyRows.length - shown.length} more not listed)` : "";
        lines.push(`Key settlements: ${shown.join("; ")}${more}.`);
      }
    }
    if (alliedLine) lines.push(alliedLine);
    lines.push(tailOrders);
    return lines.join("\n");
  };

  let text = compose({
    formationCount: Math.min(formationRows.length, 24),
    engagementCount: Math.min(engagementRows.length, 12),
    keyCount: Math.min(keyRows.length, 24),
  });
  // If a large world overflows, give up formation rows first, then key rows,
  // then engagement rows; the engine rules, captures and control summary stay.
  if (text.length > maxChars) {
    for (const formationCount of [18, 12, 8, 5, 3, 0]) {
      text = compose({ formationCount, engagementCount: Math.min(engagementRows.length, 12), keyCount: Math.min(keyRows.length, 24) });
      if (text.length <= maxChars) break;
    }
  }
  if (text.length > maxChars) {
    for (const keyCount of [12, 8, 4, 0]) {
      text = compose({ formationCount: 0, engagementCount: Math.min(engagementRows.length, 12), keyCount });
      if (text.length <= maxChars) break;
    }
  }
  if (text.length > maxChars) {
    for (const engagementCount of [6, 3, 0]) {
      text = compose({ formationCount: 0, engagementCount, keyCount: 0 });
      if (text.length <= maxChars) break;
    }
  }
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1).trimEnd()}…`;
};
