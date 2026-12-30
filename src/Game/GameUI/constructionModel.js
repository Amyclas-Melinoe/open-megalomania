/*! Open Megalomania — fork: pure helpers behind the Construction drawer, 2026-12-30. AGPL-3.0-or-later; see LICENSE. */
// Everything the Construction panel computes that can be tested without React:
// costs, reserve, efficiency-ramp ETA, region ownership filtering, plain-word
// order descriptions, form validation and the pure world transforms used to
// queue and withdraw orders. No React, no runtime store, no fetch, no AI.
// construction.jsx re-exports these and is the only file that writes (through
// the runtime's world write queue).
import { createEconomyState } from "../../engine/economy/state.js";
import { createModernState } from "../../engine/economy/modernState.js";
import { formatLedgerNumber } from "../../engine/economy/summary.js";

// Pending orders the engine accepts in `state.modern.pendingOrders` before it
// refuses more (spec §4/§5: bounded at 32).
export const MAX_PENDING_ORDERS = 32;

// Player-facing messages the panel shows when a write or the form is refused.
// Kept in a display constant so the English catalog extracts them with the rest
// of the Construction panel's strings.
export const CONSTRUCTION_MESSAGES = Object.freeze({
  queueFull: "The order queue is full. Withdraw an order before adding another.",
  noEconomy: "This scenario does not define a buildable economy.",
  noModern: "This economy does not support construction orders.",
  orderFailed: "The order could not be queued. Try again.",
  withdrawFailed: "The order could not be withdrawn. Try again.",
  badCapacity: "Capacity must be at least 0.1.",
  badIc: "IC/day must be a number of 0 or more.",
  regionRequired: "Choose a region for this site.",
  typeRequired: "Choose a site type to build.",
  playerRequired: "No country is set for this game, so construction orders cannot be placed.",
  siteRequired: "Choose an existing site to work on.",
  siteUnavailable: "That site is no longer available to work on.",
  actionRequired: "Choose Expand, Retool or Demolish.",
  retoolTypeRequired: "Choose a new site type to retool to.",
  sameType: "Choose a site type different from the site's current type.",
  coastalRequired: "Offshore oil rigs need a coastal region.",
  noCoastalRegion: "You do not own a coastal region where an offshore oil rig can be built.",
  inlandRegion: "This region is not coastal. Offshore oil rigs need a coastal region.",
  retoolCoastalRequired: "This site is not in a coastal region, so it cannot be retooled to an offshore oil rig.",
  demolishWarning: "Demolition removes the site on the next tick. No refund.",
});

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const cleanText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// Pending-order types the Construction drawer owns. The Industry drawer owns
// production-line and tax orders, so the two lists never show each other's.
// Withdraw still uses each order's original `index` in the full pending list.
export const CONSTRUCTION_ORDER_TYPES = Object.freeze([
  "orderConstruction",
  "setConstructionAllocation",
  "cancelConstruction",
  "orderExpansion",
  "orderRetool",
  "orderDemolition",
]);
const CONSTRUCTION_ORDER_TYPE_SET = new Set(CONSTRUCTION_ORDER_TYPES);

export const isConstructionOrderType = (type) => CONSTRUCTION_ORDER_TYPE_SET.has(cleanText(type));

// The construction-domain slice of `row.modern.pendingOrders`, keeping each
// order object (and its original `index`) untouched.
export const filterConstructionOrders = (orders) => (
  Array.isArray(orders)
    ? orders.filter((order) => isRecord(order) && isConstructionOrderType(order.type))
    : []
);

// A finite number from an input string/number, or null when blank or not one.
export const finiteNumber = (value) => {
  if (typeof value === "string" && value.trim() === "") return null;
  if (value === null || value === undefined || typeof value === "boolean") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const nonNegative = (value) => {
  const number = finiteNumber(value);
  return number !== null && number > 0 ? number : 0;
};

// A plain number the way an input box holds it: at most three decimals and no
// trailing zeros, so a 0.5 IC/day spare reads "0.5" and never "0.5000000001".
export const formatConstructionNumber = (value) => {
  const number = finiteNumber(value);
  if (number === null) return "";
  return String(Math.round(number * 1000) / 1000);
};

// The kind of an existing construction project: `build` (the default for old
// saves and projections that predate the field), `expand` or `retool`. Unknown
// values fall back to `build` so a malformed row never breaks the list.
export const projectKindOf = (project) => {
  const kind = cleanText(project?.kind).toLowerCase();
  return kind === "expand" || kind === "retool" ? kind : "build";
};

// The one-line, plain-words label for a project row: "Build Factory",
// "Expand Darwin Office District by 1 capacity", "Retool Darwin Office District
// to Factory". Dynamic values make the line data-no-translate in the card.
export const describeProjectKind = (project) => {
  if (!isRecord(project)) return "";
  const kind = projectKindOf(project);
  const typeLabel = cleanText(project.tokenTypeLabel) || cleanText(project.tokenType) || "site";
  const name = cleanText(project.label) || typeLabel || cleanText(project.id) || "project";
  if (kind === "expand") {
    return `Expand ${name} by ${formatConstructionNumber(nonNegative(project.capacity))} capacity`;
  }
  if (kind === "retool") {
    return `Retool ${name} to ${typeLabel}`;
  }
  return `Build ${typeLabel}`;
};

// The target IC-days a project card shows: the projection's `targetICDays`
// when present and positive (the summary computes it for build, expand and
// retool), otherwise the site type's recipe × capacity as a safe fallback.
export const projectTargetICDays = (project, buildable) => {
  const direct = finiteNumber(project?.targetICDays);
  if (direct !== null && direct > 0) return direct;
  const tokenType = cleanText(project?.tokenType);
  const recipe = (Array.isArray(buildable) ? buildable : []).find((type) => isRecord(type) && cleanText(type.id) === tokenType);
  const icDaysPerCapacity = finiteNumber(recipe?.icDaysPerCapacity);
  const capacity = finiteNumber(project?.capacity);
  if (icDaysPerCapacity === null || capacity === null) return 0;
  return Math.max(0, icDaysPerCapacity) * Math.max(0, capacity);
};

// What one construction project of `capacity` costs (spec §3/§8): IC-days,
// materials (perCapacity × capacity) and, for sources with a finite reserve
// recipe, the derived reserve (capacity × reservePerCapacity).
export const constructionCost = (buildable, capacity) => {
  const cap = nonNegative(capacity);
  const icDaysPerCapacity = nonNegative(buildable?.icDaysPerCapacity);
  const targetICDays = icDaysPerCapacity * cap;
  const rawInputs = Array.isArray(buildable?.inputs) ? buildable.inputs : [];
  const materials = [];
  for (const input of rawInputs) {
    if (!isRecord(input)) continue;
    const resourceId = cleanText(input.resourceId ?? input.resource);
    if (!resourceId) continue;
    const perCapacity = nonNegative(input.perCapacity);
    if (perCapacity <= 0) continue;
    materials.push({
      resourceId,
      label: cleanText(input.label) || resourceId,
      unit: cleanText(input.unit),
      perCapacity,
      amount: perCapacity * cap,
    });
  }
  // `reservePerCapacity` only counts on a source: the built site holds that
  // reserve per capacity unit. Anything else has no derived reserve.
  const rawReserve = finiteNumber(buildable?.reservePerCapacity);
  const reservePerCapacity = buildable?.role === "source" && rawReserve !== null && rawReserve >= 0 ? rawReserve : null;
  const reserve = reservePerCapacity !== null ? reservePerCapacity * cap : null;
  return { capacity: cap, targetICDays, materials, reserve, reservePerCapacity };
};

// How the built token's owner is decided (spec §4): sources follow the land
// they sit on; every other role stays with the polity that built it.
export const ownerRuleOf = (buildable) => {
  const role = cleanText(buildable?.role);
  return role === "source" ? "land" : "country";
};

// Expand keeps the site's existing ownership semantics ("keep"); retooling to a
// source makes the site follow the land while any other retool stays with the
// country that owns it.
export const ownerRuleForExpansion = () => "keep";
export const ownerRuleForRetool = (buildable) => ownerRuleOf(buildable);

// Simulate the efficiency ramp tick by tick: each tick does
// icPerDay × efficiency × workDaysPerTick IC-days and then raises efficiency
// by efficiencyGainPerTick (capped at 1). Returns { ticks, days, months }, or
// null when the work can never finish (no allocation, no work days, or zero
// efficiency with no gain). It is an estimate only: materials, power and
// shared factory capacity can pause or slow the work.
export const estimateConstructionTicks = ({
  remainingICDays,
  icPerDay,
  efficiency,
  efficiencyGainPerTick = 0,
  workDaysPerTick = 30,
  maxTicks = 100000,
} = {}) => {
  const remaining = Math.max(0, finiteNumber(remainingICDays) ?? 0);
  const rate = Math.max(0, finiteNumber(icPerDay) ?? 0);
  const workDays = Math.max(0, finiteNumber(workDaysPerTick) ?? 0);
  const gain = Math.max(0, finiteNumber(efficiencyGainPerTick) ?? 0);
  if (remaining <= 0) return { ticks: 0, days: 0, months: 0 };
  if (!(rate > 0) || !(workDays > 0)) return null;
  let currentEfficiency = Math.max(0, Math.min(1, finiteNumber(efficiency) ?? 0));
  if (currentEfficiency <= 0 && gain <= 0) return null;
  const limit = Math.max(1, Math.floor(Number(maxTicks) || 100000));
  let left = remaining;
  let ticks = 0;
  while (left > 1e-9 && ticks < limit) {
    const work = rate * currentEfficiency * workDays;
    left -= work;
    currentEfficiency = Math.min(1, currentEfficiency + gain);
    ticks += 1;
  }
  if (left > 1e-9) return null;
  const days = ticks * workDays;
  const rawMonths = days / 30;
  const months = rawMonths >= 1 ? Math.round(rawMonths * 10) / 10 : Math.round(rawMonths * 100) / 100;
  return { ticks, days, months };
};

// The IC/day a requested allocation actually gets from the shared factory pool
// once every request is scaled down to the factories' capacity. `existing`
// is what production lines and other projects already ask for.
export const effectiveConstructionIC = ({ requestedIC, existingAllocatedIC = 0, capacityIC = 0 } = {}) => {
  const requested = nonNegative(requestedIC);
  const existing = nonNegative(existingAllocatedIC);
  const capacity = nonNegative(capacityIC);
  if (requested <= 0 || capacity <= 0) return 0;
  const total = existing + requested;
  return total > capacity + 1e-9 ? (requested * capacity) / total : requested;
};

// ---------------------------------------------------------------------------
// Occupied sites: a building whose region is controlled by someone other than
// its owner stays owned by that owner but stops working until it is liberated.
// The projection exposes `occupied`, `occupiedBy` and `status: "occupied"` on
// tokens, and `occupied` on projects; the helpers also read `occupiedBy` and
// `status` so older or partial rows still count as occupied.

export const isOccupiedToken = (token) => {
  if (!isRecord(token)) return false;
  if (token.occupied === true) return true;
  if (cleanText(token.occupiedBy)) return true;
  return cleanText(token.status).toLowerCase() === "occupied";
};

const tokenRows = (tokens) => {
  if (Array.isArray(tokens)) return tokens.filter(isRecord);
  if (isRecord(tokens)) {
    return Object.entries(tokens)
      .filter(([, token]) => isRecord(token))
      .map(([id, token]) => ({ id: cleanText(token.id) || id, ...token }));
  }
  return [];
};

// The token a project targets is occupied (or the project itself is flagged
// occupied), so the card shows "Under occupation — work paused". Build
// projects have no target token and are never occupied this way.
export const isOccupiedProject = (project, tokens = []) => {
  if (!isRecord(project)) return false;
  if (project.occupied === true) return true;
  const targetId = cleanText(project.targetTokenId || project.tokenId);
  if (!targetId) return false;
  const target = tokenRows(tokens).find((token) => cleanText(token.id) === targetId);
  return isOccupiedToken(target);
};

// The player's owned sites that are under enemy occupation right now, sorted
// like the site picker. An optional `role` filter keeps only sites of one role
// (the Industry drawer counts occupied factories with it).
export const occupiedOwnedSites = ({ tokens = [], owner = "", role = "" } = {}) => {
  const ownerName = cleanText(owner).toLowerCase();
  const roleName = cleanText(role).toLowerCase();
  const rows = [];
  for (const token of tokenRows(tokens)) {
    if (!isOccupiedToken(token)) continue;
    const tokenOwner = cleanText(token.owner);
    if (ownerName && tokenOwner && tokenOwner.toLowerCase() !== ownerName) continue;
    if (roleName && cleanText(token.role).toLowerCase() !== roleName) continue;
    const id = cleanText(token.id);
    if (!id) continue;
    const typeId = cleanText(token.typeId ?? token.type);
    rows.push({
      id,
      label: cleanText(token.label) || cleanText(token.typeLabel) || id,
      typeId,
      typeLabel: cleanText(token.typeLabel) || typeId,
      role: cleanText(token.role),
      region: cleanText(token.region),
      capacity: Math.max(0, finiteNumber(token.capacity) ?? 0),
      owner: tokenOwner,
      occupiedBy: cleanText(token.occupiedBy),
    });
  }
  rows.sort((left, right) => left.label.localeCompare(right.label) || left.id.localeCompare(right.id));
  return rows;
};

// The note the Construction drawer shows when owned sites are occupied. Empty
// when none are. Both wordings are in the English catalog.
export const occupiedSitesNote = (count) => {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (!n) return "";
  return n === 1
    ? "1 owned site is under enemy occupation and cannot be worked."
    : `${n} owned sites are under enemy occupation and cannot be worked.`;
};

// ---------------------------------------------------------------------------
// Expanding, retooling or demolishing an existing site.

// The player's own existing sites that can be expanded or retooled right now:
// active tokens whose type has a construction recipe and that are not already
// targeted by a construction project or queued expansion/retool order. Returns
// sorted rows carrying exactly what the picker and live previews read.
export const eligibleExpansionSites = ({ tokens = [], buildable = [], owner = "", targetedTokenIds = [] } = {}) => {
  const buildableIds = new Set(
    (Array.isArray(buildable) ? buildable : [])
      .map((type) => cleanText(type?.id))
      .filter(Boolean),
  );
  const ownerName = cleanText(owner).toLowerCase();
  // The drawer keeps its targeted sites in a Set; direct callers and tests
  // pass an array. Accept either, or the exclusion silently does nothing.
  const targetedIds = targetedTokenIds instanceof Set
    ? [...targetedTokenIds]
    : Array.isArray(targetedTokenIds) ? targetedTokenIds : [];
  const targeted = new Set(
    targetedIds
      .map((id) => cleanText(id))
      .filter(Boolean),
  );
  const rows = [];
  for (const token of Array.isArray(tokens) ? tokens : []) {
    if (!isRecord(token)) continue;
    const id = cleanText(token.id);
    const typeId = cleanText(token.typeId ?? token.type);
    if (!id || !typeId || !buildableIds.has(typeId)) continue;
    const tokenOwner = cleanText(token.owner);
    if (ownerName && tokenOwner && tokenOwner.toLowerCase() !== ownerName) continue;
    // Occupied sites stay owned by the player but cannot be worked.
    if (isOccupiedToken(token)) continue;
    const status = cleanText(token.status).toLowerCase() || "active";
    if (status !== "active") continue;
    if (targeted.has(id)) continue;
    const rawReserve = finiteNumber(token.reserve);
    rows.push({
      id,
      label: cleanText(token.label) || cleanText(token.typeLabel) || id,
      typeId,
      typeLabel: cleanText(token.typeLabel) || typeId,
      role: cleanText(token.role),
      region: cleanText(token.region),
      capacity: Math.max(0, finiteNumber(token.capacity) ?? 0),
      reserve: rawReserve !== null && rawReserve >= 0 ? rawReserve : null,
      status,
    });
  }
  rows.sort((left, right) => left.label.localeCompare(right.label) || left.id.localeCompare(right.id));
  return rows;
};

// Why the picker is empty: "" when at least one site is eligible, otherwise
// "no-sites" (owns no sites), "no-buildable-sites" (owns sites, but their types
// have no construction recipe), "sites-occupied" (every buildable site is under
// enemy occupation) or "sites-busy" (every buildable site is under construction
// or has a change or demolition already queued).
export const siteChangeUnavailableReason = ({ tokens = [], buildable = [], owner = "", targetedTokenIds = [] } = {}) => {
  const ownerName = cleanText(owner).toLowerCase();
  const buildableIds = new Set(
    (Array.isArray(buildable) ? buildable : [])
      .map((type) => cleanText(type?.id))
      .filter(Boolean),
  );
  const owned = (Array.isArray(tokens) ? tokens : []).filter((token) => {
    if (!isRecord(token)) return false;
    const tokenOwner = cleanText(token.owner);
    return !ownerName || !tokenOwner || tokenOwner.toLowerCase() === ownerName;
  });
  if (owned.length === 0) return "no-sites";
  const buildableOwned = owned.filter((token) => buildableIds.has(cleanText(token.typeId ?? token.type)));
  if (buildableOwned.length === 0) return "no-buildable-sites";
  if (eligibleExpansionSites({ tokens, buildable, owner, targetedTokenIds }).length > 0) return "";
  const occupiedBuildable = buildableOwned.filter(isOccupiedToken);
  return occupiedBuildable.length === buildableOwned.length ? "sites-occupied" : "sites-busy";
};

// The buildable types a site can be retooled to: every buildable type except
// the site's current one, in definition order.
export const retoolTypeOptions = (site, buildable) => {
  const currentTypeId = cleanText(site?.typeId ?? site?.type);
  return (Array.isArray(buildable) ? buildable : []).filter((type) => {
    if (!isRecord(type)) return false;
    const id = cleanText(type.id);
    return Boolean(id) && id !== currentTypeId;
  });
};

// What adding `addedCapacity` to an existing site costs: IC-days and materials
// as for a build, but no derived reserve — expanding keeps the target's own
// reserve and ownership.
export const expansionCost = (buildable, addedCapacity) => {
  const cost = constructionCost(buildable, addedCapacity);
  return { ...cost, reserve: null, reservePerCapacity: null };
};

// What retooling a site to `targetCapacity` of `buildable` costs: IC-days,
// materials, and the derived reserve (capacity × reservePerCapacity) when the
// new type is a source. Non-sources derive no reserve.
export const retoolCost = (buildable, targetCapacity) => constructionCost(buildable, targetCapacity);

// One live estimate for the expand/retool form: the cost above, the spare-aware
// effective IC/day the request gets from the shared factory pool, and the
// efficiency-ramp ETA for that work.
export const estimateSiteChange = ({
  action = "expand",
  recipe,
  capacity,
  requestedIC,
  existingAllocatedIC = 0,
  capacityIC = 0,
  efficiency = 0,
  efficiencyGainPerTick = 0,
  workDaysPerTick = 30,
} = {}) => {
  const retool = cleanText(action).toLowerCase() === "retool";
  const cost = retool ? retoolCost(recipe, capacity) : expansionCost(recipe, capacity);
  const requested = finiteNumber(requestedIC);
  const effectiveIC = effectiveConstructionIC({ requestedIC: requested ?? 0, existingAllocatedIC, capacityIC });
  const eta = requested !== null && cost.targetICDays > 0
    ? estimateConstructionTicks({
      remainingICDays: cost.targetICDays,
      icPerDay: effectiveIC,
      efficiency,
      efficiencyGainPerTick,
      workDaysPerTick,
    })
    : null;
  return { cost, requestedIC: requested, effectiveIC, eta };
};

// A region is coastal when the catalog row says typeId "coastal" or its region
// or type label mentions a coast ("Coast", "West Coast", ...). Used to keep
// coastal-only site types (the offshore oil rig) out of inland regions.
export const isCoastalRegion = (row) => {
  if (!isRecord(row)) return false;
  if (cleanText(row.typeId).toLowerCase() === "coastal") return true;
  const label = [row.typeLabel, row.type, row.regionType, row.terrain, row.label, row.name]
    .map(cleanText)
    .filter(Boolean)
    .join(" ");
  return /coast/i.test(label);
};

// Whether a region id is coastal according to the catalog: "coastal",
// "inland", "unknown" (the catalog does not list that region) or "missing"
// (no region id at all). Unknown keeps the plain region-id fallback usable and
// lets the engine's own coastal check have the final word.
export const regionCoastalStatus = ({ catalog, regionId } = {}) => {
  const id = cleanText(regionId);
  if (!id) return "missing";
  const row = (Array.isArray(catalog) ? catalog : []).find((entry) => isRecord(entry) && cleanText(entry.id) === id);
  if (!row) return "unknown";
  return isCoastalRegion(row) ? "coastal" : "inland";
};

// Which polity owns a region: `world.regionOwnershipOverrides` wins over the
// map's own baked owner/country on the catalog row. An explicit empty override
// means the region has no owner (it does not fall back to the baked country).
export const regionOwnerOf = (row, ownership) => {
  if (!isRecord(row)) return "";
  const id = cleanText(row.id);
  const overrides = isRecord(ownership) ? ownership : {};
  if (id && Object.prototype.hasOwnProperty.call(overrides, id)) {
    return cleanText(overrides[id]);
  }
  return cleanText(row.owner) || cleanText(row.country);
};

// The regions the player may build in, as sorted { id, name } options. When
// the map says who owns its regions, only the player's land is offered (a
// region with an empty override is nobody's); when no ownership is known at
// all (an old or custom catalog), every catalog region is offered, and the
// panel falls back to a plain region-id box when this list comes back empty.
// `coastalOnly` keeps only coastal regions for a coastal-only site type.
export const buildRegionOptions = ({ catalog, ownership = {}, player = "", coastalOnly = false } = {}) => {
  const overrides = isRecord(ownership) ? ownership : {};
  const rows = [];
  const seen = new Set();
  for (const row of Array.isArray(catalog) ? catalog : []) {
    if (!isRecord(row)) continue;
    const id = cleanText(row.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    rows.push({ id, name: cleanText(row.name) || id, owner: regionOwnerOf(row, overrides), coastal: isCoastalRegion(row) });
  }
  const playerName = cleanText(player).toLowerCase();
  const ownershipKnown = Object.keys(overrides).length > 0 || rows.some((row) => row.owner !== "");
  const kept = ownershipKnown && playerName
    ? rows.filter((row) => row.owner.toLowerCase() === playerName)
    : rows;
  const chosen = coastalOnly ? kept.filter((row) => row.coastal) : kept;
  chosen.sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
  return chosen.map(({ id, name }) => ({ id, name }));
};

// ---------------------------------------------------------------------------
// The existing-site picker: search by site, type or region, and group the
// options by region. The picker used to be one flat list of every owned site,
// which was hard to scan once a country had a few dozen of them.

const pickerRegionLabel = (regionNames, regionId, fallback = "") => {
  if (typeof regionNames === "function") return cleanText(regionNames(regionId)) || cleanText(fallback) || regionId;
  const fromMap = isRecord(regionNames) ? cleanText(regionNames[regionId]) : "";
  return fromMap || cleanText(fallback) || regionId;
};

const pickerSearchText = (site, regionLabel) => cleanText([
  site?.label,
  site?.typeLabel,
  site?.id,
  site?.region,
  regionLabel,
].filter(Boolean).join(" ")).toLocaleLowerCase();

// The sites matching a search across name, type, id and region name. Every
// whitespace-separated word must match, so "queensland power" narrows to the
// power sites in Queensland; a blank search returns every site, in order.
export const filterSitePickerSites = (sites = [], query = "", regionNames = {}) => {
  const rows = (Array.isArray(sites) ? sites : []).filter(isRecord);
  const words = cleanText(query).toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return rows;
  return rows.filter((site) => {
    const regionId = cleanText(site.region);
    const regionLabel = pickerRegionLabel(regionNames, regionId, cleanText(site.regionName));
    const haystack = pickerSearchText(site, regionLabel);
    return words.every((word) => haystack.includes(word));
  });
};

// Sites grouped by region for the picker's optgroups, in region-name order
// (sites keep the order they came in, alphabetical within a region). Sites with
// no region stay together under "No region".
export const groupSitesByRegion = (sites = [], regionNames = {}) => {
  const groups = new Map();
  for (const site of (Array.isArray(sites) ? sites : []).filter(isRecord)) {
    const regionId = cleanText(site.region);
    const label = pickerRegionLabel(regionNames, regionId, cleanText(site.regionName));
    const key = regionId || `region:${label}`;
    if (!groups.has(key)) groups.set(key, { regionId, label: label || "No region", sites: [] });
    groups.get(key).sites.push(site);
  }
  return [...groups.values()].sort((left, right) => (
    left.label.localeCompare(right.label) || left.regionId.localeCompare(right.regionId)
  ));
};

// The player's short name for a project in a queued-order line.
const projectNameOf = (order, projectNames) => {
  const id = cleanText(order?.id);
  return cleanText(projectNames?.[id]) || id || "project";
};

// The player's short name for a target token in a queued-order line.
const tokenNameOf = (order, tokenNames) => {
  const id = cleanText(order?.tokenId);
  return cleanText(tokenNames?.[id]) || id || "site";
};

// A plain-words description of one raw pending order for the Queued orders
// list. Names come from the catalog/buildable/projects/tokens when available
// and fall back to the raw id; the whole line is rendered data-no-translate.
export const describePendingOrder = (order, { regionNames = {}, typeLabels = {}, projectNames = {}, tokenNames = {} } = {}) => {
  if (!isRecord(order)) return "";
  const type = cleanText(order.type);
  if (type === "orderConstruction") {
    const tokenType = cleanText(order.tokenType);
    const typeLabel = cleanText(typeLabels?.[tokenType]) || tokenType || "site";
    const regionId = cleanText(order.region);
    const regionLabel = cleanText(regionNames?.[regionId]) || regionId || "region";
    const capacity = formatLedgerNumber(nonNegative(order.capacity));
    const ic = formatLedgerNumber(nonNegative(order.ic));
    const label = cleanText(order.label);
    const labelPart = label && label !== typeLabel ? ` as “${label}”` : "";
    return `Start ${typeLabel}${labelPart} @ ${regionLabel} (capacity ${capacity}, ${ic} IC/day)`;
  }
  if (type === "setConstructionAllocation") {
    const ic = formatLedgerNumber(nonNegative(order.ic));
    return `Change IC/day on ${projectNameOf(order, projectNames)} to ${ic} IC/day`;
  }
  if (type === "cancelConstruction") {
    return `Cancel ${projectNameOf(order, projectNames)}`;
  }
  if (type === "orderExpansion") {
    const siteName = tokenNameOf(order, tokenNames);
    const capacity = formatLedgerNumber(nonNegative(order.capacity));
    const ic = formatLedgerNumber(nonNegative(order.ic));
    return `Expand ${siteName} by ${capacity} capacity (${ic} IC/day)`;
  }
  if (type === "orderRetool") {
    const siteName = tokenNameOf(order, tokenNames);
    const tokenType = cleanText(order.tokenType);
    const typeLabel = cleanText(typeLabels?.[tokenType]) || tokenType || "site";
    const capacity = formatLedgerNumber(nonNegative(order.capacity));
    const ic = formatLedgerNumber(nonNegative(order.ic));
    const label = cleanText(order.label);
    const labelPart = label && label !== siteName && label !== typeLabel ? ` as “${label}”` : "";
    return `Retool ${siteName} to ${typeLabel}${labelPart} (capacity ${capacity}, ${ic} IC/day)`;
  }
  if (type === "orderDemolition") {
    return `Demolish ${tokenNameOf(order, tokenNames)} — removes the site next tick, no refund`;
  }
  return `Queued order: ${type || "unknown"}`;
};

// Validate the Start construction form. Capacity must be at least 0.1 and
// IC/day a finite number of 0 or more (0 is allowed: the project is queued
// paused until its IC/day is raised).
export const parseConstructionForm = ({ siteType, capacity, region, ic } = {}) => {
  const errors = {};
  const capacityValue = finiteNumber(capacity);
  const icValue = finiteNumber(ic);
  const siteTypeId = cleanText(siteType);
  const regionId = cleanText(region);
  if (!siteTypeId) errors.siteType = CONSTRUCTION_MESSAGES.typeRequired;
  if (capacityValue === null || capacityValue < 0.1) errors.capacity = CONSTRUCTION_MESSAGES.badCapacity;
  if (!regionId) errors.region = CONSTRUCTION_MESSAGES.regionRequired;
  if (icValue === null || icValue < 0) errors.ic = CONSTRUCTION_MESSAGES.badIc;
  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: { siteType: siteTypeId, region: regionId, capacity: capacityValue, ic: icValue },
  };
};

// Validate the Expand/Retool/Demolish form. Capacity (added or target) must be
// at least 0.1 and IC/day a finite number of 0 or more; a retool must name a
// new buildable type different from the site's current one. The optional label
// only applies to a retool. Demolition needs only an owned, occupied-free
// site: it has no capacity, IC/day or type to validate.
export const parseSiteChangeForm = ({ action, siteId, capacity, ic, tokenType, label, site } = {}) => {
  const errors = {};
  const rawAction = cleanText(action).toLowerCase();
  const actionValue = rawAction === "retool"
    ? "retool"
    : rawAction === "expand"
      ? "expand"
      : rawAction === "demolish"
        ? "demolish"
        : "";
  const isDemolish = actionValue === "demolish";
  const siteIdValue = cleanText(siteId);
  const capacityValue = finiteNumber(capacity);
  const icValue = finiteNumber(ic);
  const tokenTypeId = cleanText(tokenType);
  const labelValue = cleanText(label);
  const currentTypeId = cleanText(site?.typeId ?? site?.type);
  if (!actionValue) errors.action = CONSTRUCTION_MESSAGES.actionRequired;
  if (!siteIdValue) errors.site = CONSTRUCTION_MESSAGES.siteRequired;
  else if (!isRecord(site) || isOccupiedToken(site)) errors.site = CONSTRUCTION_MESSAGES.siteUnavailable;
  if (!isDemolish) {
    if (capacityValue === null || capacityValue < 0.1) errors.capacity = CONSTRUCTION_MESSAGES.badCapacity;
    if (icValue === null || icValue < 0) errors.ic = CONSTRUCTION_MESSAGES.badIc;
    if (actionValue === "retool") {
      if (!tokenTypeId) errors.tokenType = CONSTRUCTION_MESSAGES.retoolTypeRequired;
      else if (currentTypeId && tokenTypeId === currentTypeId) errors.tokenType = CONSTRUCTION_MESSAGES.sameType;
    }
  }
  return {
    ok: Object.keys(errors).length === 0,
    errors,
    values: {
      action: actionValue,
      siteId: siteIdValue,
      tokenType: actionValue === "retool" ? tokenTypeId : currentTypeId,
      capacity: isDemolish ? null : capacityValue,
      ic: isDemolish ? null : icValue,
      label: actionValue === "retool" ? labelValue : "",
    },
  };
};

// The three ledger commands the panel queues (spec §5). Fields are exactly the
// command contract; `label` is omitted when blank so the engine defaults it to
// the token type's label.
export const buildConstructionOrder = ({ polity, siteType, region, capacity, ic, label } = {}) => {
  const order = {
    type: "orderConstruction",
    polity: cleanText(polity),
    tokenType: cleanText(siteType),
    region: cleanText(region),
    capacity: finiteNumber(capacity) ?? 0,
    ic: finiteNumber(ic) ?? 0,
  };
  const cleanLabel = cleanText(label);
  if (cleanLabel) order.label = cleanLabel;
  return order;
};

export const buildAllocationOrder = ({ polity, id, ic } = {}) => ({
  type: "setConstructionAllocation",
  polity: cleanText(polity),
  id: cleanText(id),
  ic: nonNegative(ic),
});

export const buildCancelOrder = ({ polity, id } = {}) => ({
  type: "cancelConstruction",
  polity: cleanText(polity),
  id: cleanText(id),
});

// The two existing-site ledger commands (follow-up contract §1.2): expansion
// adds capacity to the target token; retool changes its type/capacity (and
// optionally its label). `label` is omitted when blank so the engine keeps the
// target's label.
export const buildExpansionOrder = ({ polity, tokenId, capacity, ic } = {}) => ({
  type: "orderExpansion",
  polity: cleanText(polity),
  tokenId: cleanText(tokenId),
  capacity: finiteNumber(capacity) ?? 0,
  ic: finiteNumber(ic) ?? 0,
});

export const buildRetoolOrder = ({ polity, tokenId, tokenType, capacity, ic, label } = {}) => {
  const order = {
    type: "orderRetool",
    polity: cleanText(polity),
    tokenId: cleanText(tokenId),
    tokenType: cleanText(tokenType),
    capacity: finiteNumber(capacity) ?? 0,
    ic: finiteNumber(ic) ?? 0,
  };
  const cleanLabel = cleanText(label);
  if (cleanLabel) order.label = cleanLabel;
  return order;
};

// Player demolition (war rules §3.3): removes the owned site at the next tick
// and refunds nothing. The command carries only the polity and the target.
export const buildDemolitionOrder = ({ polity, tokenId } = {}) => ({
  type: "orderDemolition",
  polity: cleanText(polity),
  tokenId: cleanText(tokenId),
});

// Pure transform behind "Start construction" / Update / Pause / Resume /
// Cancel: returns a NEW world whose `economy.modern.pendingOrders` ends with
// `order`, never mutating the world, state or orders array passed in. If the
// world has no economy yet, one is created from `world.economyDefinition`
// with the game's current date as its start date; a modern state with no
// pendingOrders array (or no modern block) gains one. The queue is capped at
// MAX_PENDING_ORDERS; a full queue (or a world with no modern economy) returns
// `{ ok: false, error }` so the panel can show the reason as text.
export const preparePendingOrderWrite = (world, order, { startDate = "", max = MAX_PENDING_ORDERS } = {}) => {
  if (!isRecord(world) || !isRecord(order)) return { ok: false, error: CONSTRUCTION_MESSAGES.orderFailed };
  const definition = isRecord(world.economyDefinition) ? world.economyDefinition : null;
  let baseState;
  const hadEconomy = isRecord(world.economy);
  if (hadEconomy) {
    baseState = world.economy;
  } else if (definition) {
    try {
      baseState = createEconomyState(definition, { startDate: cleanText(startDate) });
    } catch {
      return { ok: false, error: CONSTRUCTION_MESSAGES.noEconomy };
    }
  } else {
    return { ok: false, error: CONSTRUCTION_MESSAGES.noEconomy };
  }
  let modern = isRecord(baseState.modern) ? baseState.modern : null;
  if (!modern) {
    if (!definition) return { ok: false, error: CONSTRUCTION_MESSAGES.noEconomy };
    if (!isRecord(definition.modern)) return { ok: false, error: CONSTRUCTION_MESSAGES.noModern };
    try {
      modern = createModernState(definition);
    } catch {
      return { ok: false, error: CONSTRUCTION_MESSAGES.noModern };
    }
    if (!isRecord(modern)) return { ok: false, error: CONSTRUCTION_MESSAGES.noModern };
  }
  const existingOrders = Array.isArray(modern.pendingOrders) ? modern.pendingOrders : [];
  const cap = Math.max(1, Math.floor(Number(max) || MAX_PENDING_ORDERS));
  if (existingOrders.length >= cap) return { ok: false, error: CONSTRUCTION_MESSAGES.queueFull };
  const nextOrders = [...existingOrders, { ...order }];
  const nextModern = {
    ...modern,
    constructions: isRecord(modern.constructions) ? modern.constructions : {},
    pendingOrders: nextOrders,
  };
  return { ok: true, world: { ...world, economy: { ...baseState, modern: nextModern } }, orders: nextOrders };
};

// Pure transform behind Withdraw: remove the order at its position in
// `state.modern.pendingOrders` (the projection's `index`), returning a new
// world and leaving the old orders array untouched. Returns null when there is
// nothing to remove at that position.
export const withdrawPendingOrderFromWorld = (world, index) => {
  if (!isRecord(world) || !isRecord(world.economy)) return null;
  const state = world.economy;
  if (!isRecord(state.modern)) return null;
  const orders = Array.isArray(state.modern.pendingOrders) ? state.modern.pendingOrders : null;
  if (!orders) return null;
  const at = finiteNumber(index);
  if (at === null || !Number.isInteger(at) || at < 0 || at >= orders.length) return null;
  const nextOrders = orders.filter((_, position) => position !== at);
  return {
    ...world,
    economy: { ...state, modern: { ...state.modern, pendingOrders: nextOrders } },
  };
};
