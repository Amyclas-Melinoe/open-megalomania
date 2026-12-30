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
import { maneuverClassOf } from "../../runtime/unitEchelons.js";
import { playerCommandOf } from "../../runtime/playerCommand.js";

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

// ---- Stage 4: engine report, next-period orders ---------------------------------

const LAND_EXCLUDED_CLASSES = new Set(["air", "naval"]);
// The arms the map-order layer accepts orders for (runtime/strategicCommand.js
// isLandManoeuvre): artillery and garrisons hold their station and are not
// orderable, so they are never offered to the model as formations to order.
const ORDERABLE_LAND_CLASSES = new Set(["infantry", "irregular", "armour", "mechanized"]);

// A land formation: any unit belonging to a ground manoeuvre class (artillery
// and garrisons included; air and naval units excluded; an unknown type is not
// a land formation).
const landClassOf = (unit) => {
  if (!unit || typeof unit !== "object") return "";
  const klass = maneuverClassOf(unit);
  return klass && !LAND_EXCLUDED_CLASSES.has(klass) ? klass : "";
};

const orderableClassOf = (unit) => {
  if (!unit || typeof unit !== "object") return "";
  const type = fold(unit.type);
  if (type === "naval" || type === "air" || type === "garrison") return "";
  const klass = maneuverClassOf(unit);
  return ORDERABLE_LAND_CLASSES.has(klass) ? klass : "";
};

const shortText = (value, limit = 160) => {
  const text = clean(value);
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
};

const pendingOrderMap = (world) => {
  const map = new Map();
  const orders = Array.isArray(world?.pendingUnitOrders) ? world.pendingUnitOrders : [];
  for (const order of orders) {
    if (!order || typeof order !== "object") continue;
    const unitId = clean(order.unitId);
    if (!unitId || map.has(unitId)) continue;
    map.set(unitId, order);
  }
  return map;
};

const originLabelOf = (origin) => {
  const value = fold(origin);
  return !value || value === "player" ? "manual" : "AI order";
};

const pendingOrderText = (order) => {
  if (!order || typeof order !== "object") return "none";
  const kind = clean(order.kind) || "order";
  const label = clean(order.targetLabel) || clean(order.targetId);
  let place = "";
  if (kind === "move" && Number.isFinite(Number(order.toLng)) && Number.isFinite(Number(order.toLat))) {
    place = label ? ` to ${label}` : ` to ${round1(order.toLng)}, ${round1(order.toLat)}`;
  } else if (label && kind !== "hold" && kind !== "withdraw") {
    place = ` ${label}`;
  }
  return `${kind}${place} (${originLabelOf(order.origin)})`;
};

const forecastEventLine = (event) => {
  const date = clean(event?.date);
  const title = clean(event?.title || event?.headline) || "Engine event";
  const description = shortText(event?.description ?? event?.summary ?? "", 150);
  return `${date ? `${date}: ` : ""}${title}${description ? ` — ${description}` : ""}`;
};

// The AI staff's own actions that happened during the forecast period.
const forecastStaffLines = (staff, { orderCount = 10, warCount = 6, raiseCount = 8 } = {}) => {
  const source = staff && typeof staff === "object" ? staff : {};
  const orders = Array.isArray(source.orders) ? source.orders.filter((row) => row && typeof row === "object") : [];
  const wars = Array.isArray(source.wars) ? source.wars.filter((row) => row && typeof row === "object") : [];
  const raises = Array.isArray(source.raises) ? source.raises.filter((row) => row && typeof row === "object") : [];
  const okOrders = orders.filter((row) => row.ok !== false);
  const okWars = wars.filter((row) => row.ok !== false);
  const okRaises = raises.filter((row) => row.ok !== false);
  const refused = (orders.length - okOrders.length) + (wars.length - okWars.length) + (raises.length - okRaises.length);
  const lines = [];
  if (okWars.length) {
    const rows = okWars.slice(0, Math.max(0, warCount)).map((row) => {
      const aggressor = clean(row.aggressor ?? row.owner) || "an AI nation";
      const target = clean(row.target) || "its target";
      const reason = shortText(row.reason, 90);
      return `${aggressor} declared war on ${target}${reason ? ` — ${reason}` : ""}`;
    });
    lines.push(rows.length
      ? `Staff war declarations: ${rows.join("; ")}${okWars.length > rows.length ? `; +${okWars.length - rows.length} more` : ""}.`
      : `Staff war declarations: ${okWars.length} not listed within the prompt budget.`);
  }
  if (okOrders.length) {
    const rows = okOrders.slice(0, Math.max(0, orderCount)).map((row) => {
      const owner = clean(row.owner) || "an AI nation";
      const unit = clean(row.unitName) || clean(row.unitId) || "a formation";
      const kind = clean(row.kind) || "order";
      const target = clean(row.targetLabel) || clean(row.targetId);
      return `${owner}: ${unit} ${kind}${target ? ` ${target}` : ""}`;
    });
    lines.push(rows.length
      ? `Staff orders: ${rows.join("; ")}${okOrders.length > rows.length ? `; +${okOrders.length - rows.length} more` : ""}.`
      : `Staff orders: ${okOrders.length} not listed within the prompt budget.`);
  }
  if (okRaises.length) {
    const rows = okRaises.slice(0, Math.max(0, raiseCount)).map((row) => {
      const owner = clean(row.owner) || "an AI nation";
      const action = fold(row.kind) === "reinforce" ? "reinforced" : "raised";
      const unit = clean(row.unitName) || clean(row.unitId) || "a formation";
      const place = clean(row.cityName) || clean(row.cityId);
      const cost = Number(row.cost);
      return `${owner} ${action} ${unit}${place ? ` at ${place}` : ""}${Number.isFinite(cost) && cost > 0 ? ` (${Math.round(cost)} manpower)` : ""}`;
    });
    lines.push(rows.length
      ? `Staff raises: ${rows.join("; ")}${okRaises.length > rows.length ? `; +${okRaises.length - rows.length} more` : ""}.`
      : `Staff raises: ${okRaises.length} not listed within the prompt budget.`);
  }
  if (!lines.length) {
    lines.push("Staff actions: none this period (no AI staff orders, raises or war declarations).");
  } else if (refused > 0) {
    lines.push(`Staff actions not carried out: ${refused} (the engine refused them; they did not happen).`);
  }
  return lines;
};

// A compact digest of the post-operational report the engine produced. Accepts
// the structured buildOperationalReport shape or a plain report text passed in
// `forecast.report`.
const forecastReportLines = (report, { player = "", level = "full" } = {}) => {
  if (typeof report === "string") {
    const text = clean(report);
    return text ? [`Post-operational report: ${shortText(text, level === "minimal" ? 320 : 900)}`] : [];
  }
  if (!report || typeof report !== "object" || Array.isArray(report)) return [];
  const lines = [];
  const polity = clean(report.polity) || clean(player) || "the player";
  const s = report.supply && typeof report.supply === "object" ? report.supply : null;
  if (s) {
    const net = round1(s.net);
    lines.push(
      `Post-operational report (${polity}): stock ${round1(s.stock)}/${round1(s.cap)} SP, daily yield ${round1(s.dailyYield)} SP, daily upkeep ${round1(s.dailyUpkeep)} SP, `
      + `net ${net >= 0 ? "+" : ""}${net} SP/day, shortfall ${round1(s.shortfall)}%, manpower pool ${Math.round(Number(s.manpowerPool) || 0)}; combat-ineffective formations ${Number(s.ineffectiveCount) || 0}.`,
    );
  }
  if (level === "minimal") return lines;
  const control = report.control && typeof report.control === "object" ? report.control : null;
  const own = control?.own && typeof control.own === "object" ? control.own : null;
  if (own) {
    const regions = Array.isArray(own.controlledRegions) ? own.controlledRegions : [];
    const contested = Array.isArray(own.contestedRegions) ? own.contestedRegions : [];
    const held = Array.isArray(own.heldKeys) ? own.heldKeys : [];
    const heldText = held.length ? ` (${held.slice(0, 8).join(", ")}${held.length > 8 ? ` +${held.length - 8} more` : ""})` : "";
    const regionText = regions.length ? `${regions.slice(0, 10).join(", ")}${regions.length > 10 ? ` +${regions.length - 10} more` : ""}` : "none";
    const contestedText = contested.length ? contested.slice(0, 8).join(", ") : "none";
    lines.push(`Post-operational control (${polity}): key settlements held ${held.length}${heldText}; controlled regions ${regionText}; contested regions ${contestedText}.`);
  }
  const captures = Array.isArray(report.captures) ? report.captures : [];
  const captureOrders = Array.isArray(report.captureOrders) ? report.captureOrders : [];
  if (captures.length || captureOrders.length) {
    const ownCaptures = captures.filter((row) => row?.own).length;
    const ownOrders = captureOrders.filter((row) => row?.own).length;
    lines.push(
      `Post-operational captures: own active jobs ${ownCaptures}, other powers' active jobs ${captures.length - ownCaptures}, `
      + `own capture orders on the way ${ownOrders}, other capture orders on the way ${captureOrders.length - ownOrders}.`,
    );
  }
  if (level === "compact") {
    const formations = Array.isArray(report.formations) ? report.formations : [];
    const engagements = Array.isArray(report.engagements) ? report.engagements : [];
    if (formations.length || engagements.length) {
      const shown = formations.slice(0, 4).map((unit) => {
        const flags = [
          unit.combatIneffective ? "COMBAT INEFFECTIVE" : "",
          clean(unit.committedTo) ? `engaged ${clean(unit.committedTo)}` : "",
        ].filter(Boolean);
        return `${clean(unit.name) || clean(unit.id)} str ${Math.round(Number(unit.strength) || 0)}% readiness ${round1(unit.readiness)}%${flags.length ? ` (${flags.join(", ")})` : ""}`;
      });
      lines.push(`Post-operational own formations (${formations.length}): ${shown.length ? `${shown.join("; ")}${formations.length > shown.length ? ` (+${formations.length - shown.length} more)` : ""}` : "none"}. Active engagements: ${engagements.length}.`);
    }
    return lines;
  }
  const capturedKeys = Array.isArray(control?.capturedKeys) ? control.capturedKeys : [];
  if (capturedKeys.length) {
    const rows = capturedKeys.slice(0, 8).map((key) => `${clean(key.name) || clean(key.id)} (held by ${clean(key.controller)}, sovereign ${clean(key.sovereign)})`);
    lines.push(`Post-operational captured keys: ${rows.join("; ")}${capturedKeys.length > 8 ? `; +${capturedKeys.length - 8} more` : ""}.`);
  }
  const capturedSites = Array.isArray(control?.capturedSites) ? control.capturedSites : [];
  if (capturedSites.length) {
    const rows = capturedSites.slice(0, 6).map((site) => `${clean(site.name) || clean(site.targetId)} (held by ${clean(site.controller)}, sovereign ${clean(site.owner)})`);
    lines.push(`Post-operational captured sites: ${rows.join("; ")}${capturedSites.length > 6 ? `; +${capturedSites.length - 6} more` : ""}.`);
  }
  const formations = Array.isArray(report.formations) ? report.formations : [];
  const engagements = Array.isArray(report.engagements) ? report.engagements : [];
  if (formations.length || engagements.length) {
    const shown = formations.slice(0, 10).map((unit) => {
      const flags = [
        unit.combatIneffective ? "COMBAT INEFFECTIVE" : "",
        clean(unit.committedTo) ? `engaged ${clean(unit.committedTo)}` : "",
      ].filter(Boolean);
      return `${clean(unit.name) || clean(unit.id)} str ${Math.round(Number(unit.strength) || 0)}% readiness ${round1(unit.readiness)}%${flags.length ? ` (${flags.join(", ")})` : ""}`;
    });
    const more = formations.length > shown.length ? ` (+${formations.length - shown.length} more not listed)` : "";
    lines.push(`Post-operational own formations (${formations.length}): ${shown.length ? `${shown.join("; ")}${more}` : "none"}. Active engagements: ${engagements.length}.`);
  }
  return lines;
};

const composeForecastSection = (forecast, { player = "", eventCount = 12, staffLimits = {}, reportLevel = "full" } = {}) => {
  const source = forecast && typeof forecast === "object" ? forecast : {};
  const fromDate = clean(source.fromDate);
  const toDate = clean(source.toDate);
  const days = Number(source.elapsedDays);
  const span = (fromDate || toDate)
    ? `${fromDate || "?"} to ${toDate || "?"}${Number.isFinite(days) && days > 0 ? ` (${round1(days)} day${round1(days) === 1 ? "" : "s"})` : ""}`
    : "this period";
  const lines = [];
  lines.push("[Engine Report — Already Resolved]");
  lines.push(
    `The engine has already resolved the land operations of this period, ${span}: movement, contact, engagements, losses, capture jobs, key-settlement and region control, supply, and the AI staff's own orders, raises and war declarations are on the record. `
    + "The events and situation below are what the engine produced; they are part of this period's history.",
  );
  lines.push(
    "Rule: These outcomes are already on the record. Write reports and events consistent with them; do not move land formations or change control yourself; your orders apply to the NEXT period. "
    + "Do not reverse, re-fight or contradict them, and do not invent captures, control changes, losses, supply or readiness they do not show. "
    + "An engine-only skip resolves this same period identically from the same start state and orders; the narrative and any next-period orders are the only things this call adds.",
  );
  const events = Array.isArray(source.events) ? source.events.filter((event) => event && typeof event === "object") : [];
  if (events.length) {
    const shown = events.slice(0, eventCount).map(forecastEventLine);
    const more = events.length > shown.length ? ` (+${events.length - shown.length} more engine events not listed; they are still on the record)` : "";
    lines.push(`Engine events (${events.length}, already happened): ${shown.join("; ")}${more}.`);
  } else {
    lines.push("Engine events: none this period (no movement, contact, combat, capture, supply or war-opening events were produced).");
  }
  lines.push(...forecastStaffLines(source.staff, staffLimits));
  let report = source.report;
  if (!report && source.world && typeof source.world === "object") {
    try {
      report = buildOperationalReport(source.world, { player: clean(source.player) || clean(player) });
    } catch {
      report = null;
    }
  }
  lines.push(...forecastReportLines(report, { player, level: reportLevel }));
  return lines.join("\n");
};

const renderForecastSection = (forecast, { player = "", maxChars = 2400 } = {}) => {
  const budget = Math.trunc(Number(maxChars) || 2400);
  if (budget <= 0) return "";
  const eventTotal = Array.isArray(forecast?.events) ? forecast.events.filter((event) => event && typeof event === "object").length : 0;
  // Never trade the engine events (the thing the model has to report) away for
  // staff/report prose: keep up to 4 events in every reduction.
  const keepEvents = Math.min(eventTotal, 4);
  const attempts = [
    { eventCount: 12, staffLimits: { orderCount: 10, warCount: 6, raiseCount: 8 }, reportLevel: "full" },
    { eventCount: 8, staffLimits: { orderCount: 8, warCount: 6, raiseCount: 6 }, reportLevel: "full" },
    { eventCount: 8, staffLimits: { orderCount: 5, warCount: 4, raiseCount: 4 }, reportLevel: "compact" },
    { eventCount: 6, staffLimits: { orderCount: 4, warCount: 3, raiseCount: 3 }, reportLevel: "compact" },
    { eventCount: Math.max(keepEvents, 4), staffLimits: { orderCount: 3, warCount: 2, raiseCount: 2 }, reportLevel: "compact" },
    { eventCount: keepEvents, staffLimits: { orderCount: 2, warCount: 1, raiseCount: 1 }, reportLevel: "minimal" },
    { eventCount: keepEvents, staffLimits: { orderCount: 0, warCount: 0, raiseCount: 0 }, reportLevel: "minimal" },
  ];
  let text = composeForecastSection(forecast, { player, ...attempts[0] });
  for (let index = 1; index < attempts.length && text.length > budget; index += 1) {
    text = composeForecastSection(forecast, { player, ...attempts[index] });
  }
  if (text.length <= budget) return text;
  return `${text.slice(0, Math.max(1, budget - 1)).trimEnd()}…`;
};

// The delegation switches, from the caller's object or the world's
// playerCommand; every switch defaults to off and replaceManual only counts
// with troops.
const ordersDelegationOf = (delegation, world) => {
  const explicit = delegation && typeof delegation === "object" && !Array.isArray(delegation) ? delegation : null;
  const source = explicit ?? playerCommandOf(world).delegation;
  const troops = source.troops === true;
  return {
    troops,
    replaceManual: troops && source.replaceManual === true,
    raising: source.raising === true,
    war: source.war === true,
    construction: source.construction === true,
  };
};

const onOff = (value) => (value ? "on" : "off");

const ORDERS_LINE_FORMAT = [
  'ORDER owner="Kiwiland" unit="unit-..." kind="attack" target="unit-..." reason="..."',
  'ORDER owner="Kiwiland" unit="unit-..." kind="move" toLng="147.2" toLat="-37.8" reason="..."',
  'ORDER owner="Kiwiland" unit="unit-..." kind="capture" target="site-..." reason="..."',
  'ORDER owner="Kiwiland" unit="unit-..." kind="hold" reason="..."',
  'ORDER owner="Kiwiland" unit="unit-..." kind="withdraw" reason="..."',
  'RAISE owner="Kiwiland" city="key-..." echelon="battalion" class="infantry" name="..."',
  'RAISE owner="Kiwiland" city="key-..." unit="unit-..." echelon="brigade" class="infantry"',
  'WAR owner="Kiwiland" target="Emutopia" reason="..."',
];

const ordersFormationRow = (unit, order) => {
  const klass = orderableClassOf(unit);
  const echelon = clean(unit.echelon) || "formation";
  const strength = Math.round(Number(unit.strength) || 0);
  const readiness = round1(readinessOf(unit));
  const lng = Number(unit.lng);
  const lat = Number(unit.lat);
  const where = Number.isFinite(lng) && Number.isFinite(lat) ? `, at ${round1(lat)},${round1(lng)}` : "";
  const flags = [isCombatIneffective(unit) ? "COMBAT INEFFECTIVE" : ""].filter(Boolean);
  return `${clean(unit.name) || clean(unit.id)} [${clean(unit.id)}] — ${echelon}/${klass}, str ${strength}%, rdy ${readiness}%${where}${flags.length ? `, ${flags.join(", ")}` : ""}; order: ${pendingOrderText(order)}`;
};

// The next-period orders channel (`operationalOrders`) and the formations the
// model may give orders for. "" when the caller says this is not an operational
// world. Bounded by maxChars; rules and the line format are kept before lists.
export const buildOperationalOrdersPromptBlock = ({
  world = null,
  game = null,
  player = "",
  delegation = null,
  operational = true,
  maxChars = 4200,
} = {}) => {
  if (!operational) return "";
  if (!world || typeof world !== "object" || Array.isArray(world)) return "";
  const budget = Math.max(600, Math.min(12000, Math.trunc(Number(maxChars) || 4200)));
  const playerName = clean(player) || clean(game?.country);
  const own = fold(playerName);
  const command = playerCommandOf(world);
  const current = ordersDelegationOf(delegation, world);
  const directive = shortText(command.directive, 240);
  const units = (Array.isArray(world.units) ? world.units : []).filter((unit) => unit && typeof unit === "object");
  const orderByUnit = pendingOrderMap(world);
  const landUnits = units.filter((unit) => orderableClassOf(unit) && clean(unit.id));

  const byOwner = new Map();
  for (const unit of landUnits) {
    const owner = clean(unit.ownerCode);
    if (!owner) continue;
    if (!byOwner.has(owner)) byOwner.set(owner, []);
    byOwner.get(owner).push(unit);
  }
  const byId = (a, b) => clean(a.id).localeCompare(clean(b.id));
  const ownerNames = [...byOwner.keys()].sort((a, b) => a.localeCompare(b));
  const playerKey = ownerNames.find((name) => fold(name) === own) || "";
  const aiOwners = ownerNames.filter((name) => name !== playerKey);
  const playerUnits = (playerKey ? byOwner.get(playerKey) : []).slice().sort(byId);
  // Grouped by owner (each group header names the owner; rows carry the ids).
  const aiGroups = [];
  for (const owner of aiOwners) {
    const rows = byOwner.get(owner).slice().sort(byId).map((unit) => ordersFormationRow(unit, orderByUnit.get(clean(unit.id))));
    if (rows.length) aiGroups.push({ owner, rows });
  }
  const aiFlat = aiGroups.flatMap((group) => group.rows.map((row) => ({ owner: group.owner, row })));
  const playerRows = playerUnits.map((unit) => ordersFormationRow(unit, orderByUnit.get(clean(unit.id))));
  let keyRows = [];
  try {
    keyRows = keySettlementList(world)
      .filter((key) => clean(key.id))
      .map((key) => ({ id: clean(key.id), name: clean(key.name) || clean(key.id), controller: clean(key.controller) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    keyRows = [];
  }
  const keyText = (key) => `${key.name} [${key.id}] — ${key.controller || "uncontrolled"}`;

  const fixedPrefix = [];
  fixedPrefix.push("[Operational Orders — for the NEXT skip]");
  fixedPrefix.push(
    "The engine has already resolved this period (see [Engine Report — Already Resolved]). `operationalOrders` is for the NEXT skip only: accepted lines are queued after this period is recorded and resolved next time; they never change this period. Leave it empty when none. "
    + "Story unitOps on land become next-skip orders; land spawn/strength/remove are not applied — use RAISE.",
  );
  fixedPrefix.push(
    "One request per line, verb first, key=\"value\" pairs, no extra keys, at most 32 lines:\n"
    + ORDERS_LINE_FORMAT.join("\n"),
  );
  fixedPrefix.push(
    "- ORDER: owner may be omitted on ORDER (taken from the unit); unit = id or exact name; kind = move|attack|capture|hold|withdraw. attack target = an enemy land formation; capture target = a capturable site or key settlement; move needs toLng and toLat, or targetLabel.\n"
    + "- RAISE: without unit, raises a new formation at city, a key settlement the owner controls (echelon battalion|brigade|division; class infantry|irregular|armour|mechanized|artillery|garrison); with unit, reinforces that formation. Raising costs the owner's manpower (battalion 1,000, brigade 3,000, division 9,000) and must be affordable.\n"
    + "- WAR: declares war on target, a real polity's full name. Only land manoeuvre formations (infantry, irregular, armour, mechanized) can be given ORDER lines; artillery and garrisons hold their station.",
  );
  fixedPrefix.push(
    "Who you may order: AI nations (every non-player polity) may order their own land formations, raise/reinforce at their own controlled keys, and declare their own wars; never order another owner's formation. "
    + "Manual precedence: the player's manual orders always win — a formation marked (manual) is not yours to re-order; a manual order replaces an AI order. "
    + `Delegation: troops=${onOff(current.troops)}, replaceManual=${onOff(current.replaceManual)}, raising=${onOff(current.raising)}, war=${onOff(current.war)} (construction is not issued here). `
    + (current.troops
      ? `You may order ${playerName || "the player"}'s un-ordered land formations below${current.replaceManual ? "; replaceManual is on, so you may also replace a (manual) order" : "; replaceManual is off, so leave (manual) orders alone"}.`
      : `Do not write ORDER lines for ${playerName || "the player"}'s formations (troops is off; none are listed).`)
    + ` The player's directive: ${directive ? `"${directive}"` : "(none set)"}${current.troops ? "." : " — not permission to order them."}`
    + (current.raising ? "" : ` Do not write RAISE lines for ${playerName || "the player"} (raising is off).`)
    + (current.war ? "" : ` Do not write WAR lines for ${playerName || "the player"}, nor order their formations to attack or capture a polity at peace (war is off).`)
    + ((current.raising && current.war) ? "" : " AI nations may still raise and declare their own wars."),
  );
  // The war-policy prose comes in three lengths; when the budget is tight the
  // short forms give way first so the formations and key-settlement ids stay.
  const WAR_POLICY = {
    full: "Declare war only where it makes sense: the pair has relation data (none = sandbox at peace until attacked or dragged in by allies); relations are low; not allied, friendly or co-belligerent with the target; target not a defensive ally; aggressor has no active war; land strength enough after the target's likely defenders, other wars and weariness. "
      + "Never declare on an ally or friend; never duplicate a war; attack/capture at peace needs war permission.",
    short: "Declare war only where it makes sense: real relation data (none = sandbox at peace), low relations, not allied/friendly/co-belligerent, target not a defensive ally, no active war of your own, and land strength enough after the target's likely defenders, other wars and weariness. "
      + "Never declare on an ally or friend, never duplicate a war; attack/capture at peace needs war permission.",
    min: "War declarations: only where it makes sense; never on an ally or friend, never an existing war; attack/capture at peace needs war permission.",
  };
  const prefixText = fixedPrefix.join("\n");
  if (prefixText.length >= budget - 80) {
    return `${prefixText.slice(0, Math.max(1, budget - 1)).trimEnd()}…`;
  }

  const compose = ({ aiCount, playerCount, keyCount, warPolicy = "full" }) => {
    const headerText = [prefixText, WAR_POLICY[warPolicy] || WAR_POLICY.full].filter(Boolean).join("\n");
    const lines = [headerText];
    if (aiFlat.length) {
      if (aiCount <= 0) {
        lines.push(`AI land manoeuvre formations (${aiFlat.length}): not listed within the prompt budget; use the formations the events and the report name, or the unit ids on the map.`);
      } else {
        const shown = aiFlat.slice(0, aiCount);
        const more = aiFlat.length > shown.length ? `\n  (+${aiFlat.length - shown.length} more not listed)` : "";
        const body = [];
        let currentOwner = "";
        for (const entry of shown) {
          if (entry.owner !== currentOwner) {
            currentOwner = entry.owner;
            body.push(`  ${currentOwner}:`);
          }
          body.push(`    - ${entry.row}`);
        }
        lines.push(`AI land manoeuvre formations you may order (${aiFlat.length}):\n${body.join("\n")}${more}`);
      }
    } else {
      lines.push("AI land manoeuvre formations: none on the map this period.");
    }
    if (current.troops && playerRows.length) {
      const shown = playerRows.slice(0, Math.max(0, playerCount));
      if (playerCount <= 0) {
        lines.push(`Player land manoeuvre formations (${playerRows.length}): not listed within the prompt budget; a player formation with a manual order is not yours to re-order.`);
      } else {
        const more = playerRows.length > shown.length ? ` (+${playerRows.length - shown.length} more not listed)` : "";
        lines.push(`Player land manoeuvre formations you may order (${playerRows.length}):\n${shown.map((row) => `  - ${row}`).join("\n")}${more}`);
      }
    } else if (!current.troops) {
      lines.push(`Player land manoeuvre formations: not listed (${playerUnits.length} on the map) — delegation.troops is off.`);
    } else {
      lines.push("Player land manoeuvre formations: none on the map.");
    }
    if (keyRows.length) {
      if (keyCount <= 0) {
        lines.push(`Key settlements (${keyRows.length}): not listed within the prompt budget; use a key settlement's name from the report as city/target.`);
      } else {
        const shown = keyRows.slice(0, keyCount);
        const more = keyRows.length > shown.length ? ` (+${keyRows.length - shown.length} more not listed)` : "";
        lines.push(`Key settlements (name [id] — controller) for RAISE city and capture targets: ${shown.map(keyText).join("; ")}${more}.`);
      }
    }
    return lines.join("\n");
  };

  let text = compose({
    aiCount: Math.min(aiFlat.length, 24),
    playerCount: Math.min(playerRows.length, 24),
    keyCount: Math.min(keyRows.length, 24),
    warPolicy: "full",
  });
  // Try the shorter prose with every list before dropping any list row; then
  // keep AI formations and key settlements ahead of the player's rows.
  const attempts = [];
  for (const warPolicy of ["short", "min"]) {
    attempts.push(
      { aiCount: 24, playerCount: 24, keyCount: 24, warPolicy },
      { aiCount: 24, playerCount: 24, keyCount: 12, warPolicy },
      { aiCount: 24, playerCount: 24, keyCount: 8, warPolicy },
      // AI formations and key settlement ids are the critical lists: before
      // dropping either, give up the player's formation rows and the keys last.
      { aiCount: 24, playerCount: 0, keyCount: 24, warPolicy },
      { aiCount: 24, playerCount: 0, keyCount: 12, warPolicy },
      { aiCount: 24, playerCount: 24, keyCount: 4, warPolicy },
      { aiCount: 24, playerCount: 24, keyCount: 0, warPolicy },
      { aiCount: 24, playerCount: 3, keyCount: 6, warPolicy },
      { aiCount: 3, playerCount: 24, keyCount: 0, warPolicy },
      { aiCount: 2, playerCount: 24, keyCount: 0, warPolicy },
      { aiCount: 1, playerCount: 24, keyCount: 0, warPolicy },
      { aiCount: 2, playerCount: 2, keyCount: 0, warPolicy },
      { aiCount: 1, playerCount: 1, keyCount: 0, warPolicy },
      { aiCount: 0, playerCount: 0, keyCount: 0, warPolicy },
    );
  }
  if (text.length > budget) {
    for (const counts of attempts) {
      text = compose({
        aiCount: Math.min(aiFlat.length, counts.aiCount),
        playerCount: Math.min(playerRows.length, counts.playerCount),
        keyCount: Math.min(keyRows.length, counts.keyCount),
        warPolicy: counts.warPolicy,
      });
      if (text.length <= budget) break;
    }
  }
  if (text.length > budget) {
    // Last resort: the rules and line format win over the lists.
    const kept = [[prefixText, WAR_POLICY.min].filter(Boolean).join("\n")];
    const aiNote = aiFlat.length ? `AI land manoeuvre formations (${aiFlat.length}): not listed within the prompt budget.` : "AI land manoeuvre formations: none on the map this period.";
    kept.push(aiNote);
    text = kept.join("\n");
  }
  return text.length <= budget ? text : `${text.slice(0, Math.max(1, budget - 1)).trimEnd()}…`;
};

// The block appended to a skip's [Land Combat and Supply] section. "" when the
// caller says this is not a fronts-off operational world.
export const buildOperationalPromptBlock = (world, { player = "", operational = true, forecast = null, maxChars = null } = {}) => {
  if (!operational) return "";
  // Stage 3's budget (4200) when there is no forecast; a forecast adds the
  // already-resolved report and the state block after it, so the default grows
  // to hold both in full (a caller's explicit maxChars is always honoured).
  const budget = maxChars === null || maxChars === undefined || !Number.isFinite(Number(maxChars))
    ? (forecast ? 6400 : 4200)
    : Math.max(0, Math.trunc(Number(maxChars)));
  if (budget <= 0) return "";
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
    + "Do not invent, alter or narrate captures, control changes or region control the engine did not produce; do not write regionControlOps, transfer owners or change sovereignty, or move land formations directly with unitOps — the operational layer runs engine-owned and you narrate this report. "
    + "Do not write land battle results, casualty counts, supply/readiness numbers, push-backs or withdrawals as if you decided them; narrate only what the engine reports with this turn. "
    + "AI nations may order their own land formations (Move, Attack, Capture, Hold, Withdraw), raise or reinforce at a controlled key settlement, and declare war. "
    + "Next-period orders go in operationalOrders (story unitOps on land become orders) and never change this report; the player's formations are ordered only by the player or delegated AI Command. "
    + "Wars open only through an order at issue, an AI staff declaration or a war declaration; never start a war at first contact or duplicate a war the game already lists.",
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
  const tailOrders = "Orders for the player's formations are given on the map card (Move, Attack, Hold, Withdraw, Capture); the engine executes them on the next skip. AI formations follow their own orders; the model may give AI nations' land formations next-skip orders in operationalOrders (see [Operational Orders]), or through story unitOps on land.";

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

  const renderBase = (budgetRaw) => {
    const limit = Math.max(180, Math.trunc(Number(budgetRaw) || budget));
    let text = compose({
      formationCount: Math.min(formationRows.length, 24),
      engagementCount: Math.min(engagementRows.length, 12),
      keyCount: Math.min(keyRows.length, 24),
    });
    // If a large world overflows, give up formation rows first, then key rows,
    // then engagement rows; the engine rules, captures and control summary stay.
    if (text.length > limit) {
      for (const formationCount of [18, 12, 8, 5, 3, 0]) {
        text = compose({ formationCount, engagementCount: Math.min(engagementRows.length, 12), keyCount: Math.min(keyRows.length, 24) });
        if (text.length <= limit) break;
      }
    }
    if (text.length > limit) {
      for (const keyCount of [12, 8, 4, 0]) {
        text = compose({ formationCount: 0, engagementCount: Math.min(engagementRows.length, 12), keyCount });
        if (text.length <= limit) break;
      }
    }
    if (text.length > limit) {
      for (const engagementCount of [6, 3, 0]) {
        text = compose({ formationCount: 0, engagementCount, keyCount: 0 });
        if (text.length <= limit) break;
      }
    }
    return text.length <= limit ? text : `${text.slice(0, Math.max(1, limit - 1)).trimEnd()}…`;
  };

  const baseText = renderBase(budget);
  if (!forecast) return baseText;
  // Stage 4: the engine's already-resolved period comes first, then the
  // post-operational state block. Both together never exceed the budget.
  const forecastBudget = Math.min(2600, Math.max(700, budget - 1500));
  let forecastText = renderForecastSection(forecast, { player, maxChars: forecastBudget });
  if (!forecastText) return baseText;
  let baseBudget = budget - forecastText.length - 2;
  let combined = baseBudget >= 400 ? `${forecastText}\n\n${renderBase(baseBudget)}` : "";
  if (!combined || combined.length > budget) {
    const floor = Math.min(baseText.length, 900);
    forecastText = renderForecastSection(forecast, { player, maxChars: Math.max(320, budget - floor - 2) });
    baseBudget = budget - forecastText.length - 2;
    combined = baseBudget >= 180 ? `${forecastText}\n\n${renderBase(baseBudget)}` : forecastText.slice(0, Math.max(1, budget));
  }
  return combined.length <= budget ? combined : `${combined.slice(0, Math.max(1, budget - 1)).trimEnd()}…`;
};
