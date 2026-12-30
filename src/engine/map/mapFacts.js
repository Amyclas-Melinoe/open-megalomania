/*! Open Megalomania — fork engine: MapFacts v1, projection-aware map contract, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
// The only map interface the hard-economy ledger understands. MapFacts is
// derived, versioned and map-agnostic: stable region ids, current owner,
// region type, exact shared-border land adjacency (not bounding boxes),
// sea neighbours and coasts, area in km², a representative point, and
// projection-aware distances via the game's one map measure.
//
// Works on the stock Modern Day GeoJSON, any scenario regions.geojson, and a
// synthetic non-Earth Freeform fixture. Ownership is passed through as data
// (world.regionOwnershipOverrides or a features' `owner`); the fingerprint
// deliberately excludes owners, because a border changing hands does not
// change the map, only who owns which endowment.
import { buildPoliticalBoundaryTopology } from "../../Game/Map/vnext/politicalBoundaryTopology.js";
import { isWaterType, waterTypeIds } from "../../runtime/regionTypes.js";
import { latToY, mapKm, mapMeasureOf, yToLat } from "../../../server/mapDistance.js";
import { DEFAULT_PROJECTION, FREEFORM, displayToGeo, normalizeProjection } from "../../../server/mapProjection.js";

export const MAP_FACTS_VERSION = 1;
export const MAP_FACTS_PREFIX = "mf1-";
const DEG = Math.PI / 180;
const EARTH_RADIUS_KM = 6371.0088;
const PRECISION = 2e5;

const round = (value, places = 6) => {
  const factor = 10 ** places;
  return Math.round((Number(value) + Math.sign(Number(value)) * Number.EPSILON) * factor) / factor;
};
const clean = (value) => String(value ?? "").trim();

// A small streaming 53-bit string hash (cyrb53-style), so even the 54 MB stock
// regions file can be fingerprinted without materialising one giant string.
const createHasher = (seed = 0) => {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  return {
    feed(text) {
      const value = String(text);
      for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);
        h1 = Math.imul(h1 ^ code, 2654435761);
        h2 = Math.imul(h2 ^ code, 1597334677);
      }
      h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
      h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    },
    digest() {
      const low = (h2 >>> 0).toString(36).padStart(7, "0");
      const high = (h1 >>> 0).toString(36).padStart(7, "0");
      return `${high}${low}`;
    },
  };
};

const polygonsOf = (geometry) => {
  if (geometry?.type === "Polygon") return [geometry.coordinates];
  if (geometry?.type === "MultiPolygon") return geometry.coordinates;
  return [];
};

const regionIdOf = (feature, index) => {
  const props = feature?.properties ?? {};
  return String(props.id ?? props.GID_1 ?? feature?.id ?? index);
};

const regionNameOf = (feature, id) => clean(feature?.properties?.name ?? feature?.properties?.NAME_1) || id;

const waterTypesOf = (world) => {
  const types = Array.isArray(world?.regionTypes) ? world.regionTypes : [];
  const ids = waterTypeIds(types);
  return {
    ids,
    isWater: (typeId) => {
      const id = clean(typeId) || "land";
      if (ids.has(id)) return true;
      if (types.some((type) => clean(type?.id) === id)) return false;
      return isWaterType({ id, name: id });
    },
  };
};

const effectiveOwnerOf = (feature, id, world) => {
  const override = world?.regionOwnershipOverrides && Object.prototype.hasOwnProperty.call(world.regionOwnershipOverrides, id)
    ? world.regionOwnershipOverrides[id]
    : undefined;
  if (override !== undefined && override !== null && clean(override) !== "") return clean(override);
  const props = feature?.properties ?? {};
  return clean(props.owner ?? props.COUNTRY ?? props.gid0 ?? props.GID_0 ?? "");
};

// Legal sovereign of a region: the explicit sparse `regionSovereigntyOverrides`
// entry when non-empty (an occupation or other legal-vs-effective split), else
// the region's controller. Region objects keep their shape; sovereigns live in
// the top-level `sovereigns` map (regionId -> sovereign) next to `regions`.
const sovereigntyOverrideOf = (world, id) => {
  const overrides = world?.regionSovereigntyOverrides;
  if (!overrides || typeof overrides !== "object" || !Object.prototype.hasOwnProperty.call(overrides, id)) return "";
  return clean(overrides[id]);
};

// Projection-aware ring area. Flat sheets use the drawn plane at the map's
// scale line; world projections convert displayed points back to true lon/lat
// and use the spherical excess, times any scale-line factor.
const ringAreaKm2 = (ring, projection, measure, flat) => {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  if (flat) {
    const points = ring.map((point) => [Number(point[0]) * DEG, latToY(Number(point[1])) * DEG]);
    let sum = 0;
    for (let index = 0; index < points.length; index += 1) {
      const [x1, y1] = points[index];
      const [x2, y2] = points[(index + 1) % points.length];
      sum += x1 * y2 - x2 * y1;
    }
    const degreesArea = Math.abs(sum) / 2 / (DEG * DEG);
    return degreesArea * measure.scale * measure.scale;
  }
  const truePoints = projection.type === DEFAULT_PROJECTION
    ? ring.map((point) => [Number(point[0]) * DEG, Number(point[1]) * DEG])
    : ring.map((point) => {
        const [lng, lat] = displayToGeo(projection, Number(point[0]), Number(point[1]));
        return [lng * DEG, lat * DEG];
      });
  let sum = 0;
  for (let index = 0; index < truePoints.length; index += 1) {
    const [lng1, lat1] = truePoints[index];
    const [lng2, lat2] = truePoints[(index + 1) % truePoints.length];
    sum += (lng2 - lng1) * (Math.sin(lat1) + Math.sin(lat2));
  }
  const area = Math.abs(sum) / 2 * EARTH_RADIUS_KM * EARTH_RADIUS_KM;
  return area * measure.factor * measure.factor;
};

const polygonAreaKm2 = (rings, projection, measure, flat) => {
  if (!Array.isArray(rings) || rings.length === 0) return 0;
  let area = ringAreaKm2(rings[0], projection, measure, flat);
  for (let index = 1; index < rings.length; index += 1) {
    area -= ringAreaKm2(rings[index], projection, measure, flat);
  }
  return Math.max(0, area);
};

// Representative point: area-weighted centroid in the map's own plane (drawn
// plane for freeform, stored lon/lat otherwise). For a multi-part region the
// parts are combined by their plane area, so an archipelago is not dragged
// into the sea between its islands.
const centroidOf = (feature, projection, flat) => {
  const polygons = polygonsOf(feature?.geometry);
  let totalArea = 0;
  let sumX = 0;
  let sumY = 0;
  let fallback = null;
  for (const polygon of polygons) {
    const ring = polygon?.[0];
    if (!Array.isArray(ring) || ring.length < 3) continue;
    const plane = ring.map((point) => {
      const lng = Number(point[0]);
      const lat = Number(point[1]);
      return flat ? [lng, latToY(lat)] : [lng, lat];
    });
    let area2 = 0;
    let cx = 0;
    let cy = 0;
    for (let index = 0; index < plane.length; index += 1) {
      const [x1, y1] = plane[index];
      const [x2, y2] = plane[(index + 1) % plane.length];
      const cross = x1 * y2 - x2 * y1;
      area2 += cross;
      cx += (x1 + x2) * cross;
      cy += (y1 + y2) * cross;
    }
    if (Math.abs(area2) > 1e-12) {
      const area = Math.abs(area2) / 2;
      const px = cx / (3 * area2);
      const py = cy / (3 * area2);
      totalArea += area;
      sumX += px * area;
      sumY += py * area;
    } else {
      const sum = plane.reduce((acc, [x, y]) => [acc[0] + x, acc[1] + y], [0, 0]);
      fallback = [sum[0] / plane.length, sum[1] / plane.length];
    }
  }
  let lng;
  let lat;
  if (totalArea > 0) {
    lng = sumX / totalArea;
    lat = sumY / totalArea;
    if (flat) lat = yToLat(lat);
  } else if (fallback) {
    [lng, lat] = fallback;
    if (flat) lat = yToLat(lat);
  } else {
    return null;
  }
  return { lng: round(lng, 6), lat: round(lat, 6) };
};

const boundsOf = (feature) => {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const polygon of polygonsOf(feature?.geometry)) {
    for (const ring of polygon ?? []) {
      for (const point of ring ?? []) {
        const lng = Number(point?.[0]);
        const lat = Number(point?.[1]);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        if (lng < west) west = lng;
        if (lng > east) east = lng;
        if (lat < south) south = lat;
        if (lat > north) north = lat;
      }
    }
  }
  return Number.isFinite(west) ? { west, south, east, north } : null;
};

const pointInRing = (lng, lat, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = Number(ring[i][0]);
    const yi = Number(ring[i][1]);
    const xj = Number(ring[j][0]);
    const yj = Number(ring[j][1]);
    if (![xi, yi, xj, yj].every(Number.isFinite)) continue;
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

const pointInGeometry = (lng, lat, geometry) => {
  for (const polygon of polygonsOf(geometry)) {
    if (!Array.isArray(polygon) || !polygon.length) continue;
    if (!pointInRing(lng, lat, polygon[0])) continue;
    let inHole = false;
    for (let index = 1; index < polygon.length; index += 1) {
      if (pointInRing(lng, lat, polygon[index])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
};

const vertexKey = (point) => `${round(Number(point[0]), 6)},${round(Number(point[1]), 6)}`;

const fingerprintOf = (projection, features, ids, types) => {
  const hasher = createHasher(0x0b1e);
  hasher.feed(`mapfacts-v${MAP_FACTS_VERSION}|${JSON.stringify(projection)}|${features.length}`);
  const order = features.map((feature, index) => ({ index, id: ids[index] })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const { index, id } of order) {
    const feature = features[index];
    hasher.feed(`|R:${id}|T:${types[index]}`);
    const polygons = polygonsOf(feature?.geometry);
    for (const polygon of polygons) {
      hasher.feed(`|P${polygon?.length ?? 0}`);
      for (const ring of polygon ?? []) {
        hasher.feed(`|G${ring?.length ?? 0}`);
        for (const point of ring ?? []) hasher.feed(`|${vertexKey(point)}`);
      }
    }
  }
  return `${MAP_FACTS_PREFIX}${hasher.digest()}`;
};

// Build MapFacts v1 from a FeatureCollection (or feature array).
//   regions  a GeoJSON FeatureCollection, or features[]
//   world    optional: projection, regionTypes, regionOwnershipOverrides,
//            markers (kind "port") and builtInMap id
//   ownerOf  optional (regionId, feature) => owner override
//   projection  optional explicit projection (overrides world.projection)
export const buildMapFacts = ({
  regions,
  world = null,
  ownerOf = null,
  projection: projectionInput = null,
  ports = null,
} = {}) => {
  const features = Array.isArray(regions) ? regions : Array.isArray(regions?.features) ? regions.features : [];
  if (!features.length) throw new Error("MapFacts needs at least one region feature.");
  const projection = normalizeProjection(projectionInput ?? world?.projection);
  const measure = mapMeasureOf(projection);
  const flat = measure.flat;
  const water = waterTypesOf(world);
  const ids = features.map((feature, index) => regionIdOf(feature, index));
  const idSet = new Set(ids);
  if (idSet.size !== ids.length) {
    const seen = new Set();
    const duplicate = ids.find((id) => (seen.has(id) ? true : (seen.add(id), false)));
    throw new Error(`MapFacts needs unique region ids; "${duplicate}" appears twice.`);
  }
  const types = features.map((feature) => clean(feature?.properties?.typeId ?? feature?.properties?.type) || "land");
  const isWater = types.map((typeId) => water.isWater(typeId));
  const topology = buildPoliticalBoundaryTopology({ type: "FeatureCollection", features }, { precision: PRECISION });
  const neighbours = new Map(ids.map((id) => [id, new Set()]));
  const seaNeighbours = new Map(ids.map((id) => [id, new Set()]));
  const coastLength = new Map(ids.map((id) => [id, 0]));
  const coastal = new Map(ids.map((id) => [id, false]));
  const addLandPair = (left, right) => {
    if (left === right || left < 0 || right < 0) return;
    if (isWater[left] || isWater[right]) return;
    neighbours.get(ids[left]).add(ids[right]);
    neighbours.get(ids[right]).add(ids[left]);
  };
  const addSeaPair = (land, waterRegion) => {
    if (land === waterRegion || land < 0 || waterRegion < 0) return;
    if (isWater[land] || !isWater[waterRegion]) return;
    seaNeighbours.get(ids[land]).add(ids[waterRegion]);
    coastal.set(ids[land], true);
  };
  const edgeRegions = (edge) => {
    const list = [topology.region1[edge]];
    if (topology.region2[edge] !== -1) list.push(topology.region2[edge]);
    const more = topology.extra?.get?.(edge);
    if (more) for (const region of more) list.push(region);
    return [...new Set(list.filter((region) => region >= 0))];
  };
  const atEdge = (edge) => {
    const precision = topology.precision ?? PRECISION;
    return {
      a: [topology.pointX[topology.a[edge]] / precision, topology.pointY[topology.a[edge]] / precision],
      b: [topology.pointX[topology.b[edge]] / precision, topology.pointY[topology.b[edge]] / precision],
    };
  };
  const pairLand = (a, b, regions) => {
    for (const region of regions) {
      if (isWater[region]) addSeaPair(a, region);
      if (isWater[region]) addSeaPair(b, region);
    }
    addLandPair(a, b);
  };
  let adjacencyPairs = 0;
  for (let edge = 0; edge < topology.a.length; edge += 1) {
    const regions = edgeRegions(edge);
    if (regions.length >= 2) {
      for (let i = 0; i < regions.length; i += 1) {
        for (let j = i + 1; j < regions.length; j += 1) {
          const left = regions[i];
          const right = regions[j];
          if (!isWater[left] && !isWater[right]) {
            neighbours.get(ids[left]).add(ids[right]);
            neighbours.get(ids[right]).add(ids[left]);
          } else if (isWater[left] !== isWater[right]) {
            const land = isWater[left] ? right : left;
            const sea = isWater[left] ? left : right;
            seaNeighbours.get(ids[land]).add(ids[sea]);
            coastal.set(ids[land], true);
          }
        }
      }
      continue;
    }
    if (regions.length === 1 && !isWater[regions[0]]) {
      const id = ids[regions[0]];
      coastal.set(id, true);
      const { a, b } = atEdge(edge);
      coastLength.set(id, (coastLength.get(id) ?? 0) + mapKm(measure, a[0], a[1], b[0], b[1]));
    }
  }
  for (let seam = 0; seam < topology.recoveredA.length; seam += 1) {
    const left = topology.recoveredRegion1[seam];
    const right = topology.recoveredRegion2[seam];
    if (!isWater[left] && !isWater[right]) {
      neighbours.get(ids[left]).add(ids[right]);
      neighbours.get(ids[right]).add(ids[left]);
      continue;
    }
    if (isWater[left] !== isWater[right]) {
      const land = isWater[left] ? right : left;
      const sea = isWater[left] ? left : right;
      seaNeighbours.get(ids[land]).add(ids[sea]);
      coastal.set(ids[land], true);
    }
  }
  const portMarkers = ports?.length ? ports : (Array.isArray(world?.markers) ? world.markers.filter((marker) => clean(marker?.kind).toLowerCase() === "port") : []);
  const hasPort = new Map(ids.map((id) => [id, false]));
  for (const marker of portMarkers) {
    const lng = Number(marker?.lng ?? marker?.lon ?? marker?.longitude);
    const lat = Number(marker?.lat ?? marker?.latitude);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    for (let index = 0; index < features.length; index += 1) {
      if (isWater[index]) continue;
      if (pointInGeometry(lng, lat, features[index]?.geometry)) {
        hasPort.set(ids[index], true);
        break;
      }
    }
  }
  const regionMap = {};
  const sovereigns = {};
  for (let index = 0; index < features.length; index += 1) {
    const feature = features[index];
    const id = ids[index];
    const polygons = polygonsOf(feature?.geometry);
    let area = 0;
    for (const polygon of polygons) area += polygonAreaKm2(polygon, projection, measure, flat);
    const centroid = centroidOf(feature, projection, flat);
    const bounds = boundsOf(feature);
    const owner = ownerOf ? clean(ownerOf(id, feature)) : effectiveOwnerOf(feature, id, world);
    sovereigns[id] = sovereigntyOverrideOf(world, id) || owner;
    regionMap[id] = {
      id,
      name: regionNameOf(feature, id),
      typeId: types[index],
      baseOwner: clean(feature?.properties?.owner ?? feature?.properties?.gid0 ?? ""),
      owner,
      isWater: isWater[index],
      coastal: isWater[index] ? false : Boolean(coastal.get(id)),
      areaKm2: round(area, 3),
      bounds,
      centroid,
      neighbours: [...neighbours.get(id)].sort(),
      seaNeighbours: [...seaNeighbours.get(id)].sort(),
      coastLengthKm: round(isWater[index] ? 0 : coastLength.get(id) ?? 0, 3),
      hasPort: hasPort.get(id) === true,
    };
  }
  const regionIds = Object.keys(regionMap).sort();
  const landCount = ids.filter((_, index) => !isWater[index]).length;
  return {
    version: MAP_FACTS_VERSION,
    fingerprint: fingerprintOf(projection, features, ids, types),
    projection,
    measure,
    builtInMap: clean(world?.builtInMap ?? ""),
    regions: regionMap,
    sovereigns,
    regionIds,
    stats: {
      regionCount: ids.length,
      landCount,
      waterCount: ids.length - landCount,
      coastalLandCount: regionIds.filter((id) => regionMap[id].coastal).length,
      landAdjacencyPairs: regionIds.reduce((sum, id) => sum + regionMap[id].neighbours.length, 0) / 2,
      recoveredSeams: topology.recoveredA.length,
    },
  };
};

// The same facts with live ownership replaced from a world's overrides, for a
// tick after territory changes hands. Geometry, topology and fingerprint are
// untouched.
export const withMapOwners = (facts, world = null, ownerOf = null) => {
  if (!world && !ownerOf) return facts;
  const regions = {};
  const sovereigns = {};
  for (const id of facts.regionIds) {
    const region = facts.regions[id];
    const override = ownerOf
      ? clean(ownerOf(id))
      : world?.regionOwnershipOverrides && Object.prototype.hasOwnProperty.call(world.regionOwnershipOverrides, id)
        ? clean(world.regionOwnershipOverrides[id])
        : undefined;
    const owner = override !== undefined && override !== "" ? override : region.baseOwner || region.owner;
    regions[id] = { ...region, owner };
    // A plain ownership change is a legal transfer, so the new controller is
    // also the legal sovereign unless a sparse sovereignty override remains.
    sovereigns[id] = (world ? sovereigntyOverrideOf(world, id) : "") || owner;
  }
  return { ...facts, regions, sovereigns };
};

export const regionDistanceKm = (facts, from, to) => {
  const pointOf = (value) => {
    if (typeof value === "string") {
      const region = facts?.regions?.[value];
      return region?.centroid ?? null;
    }
    if (value && Number.isFinite(Number(value.lng)) && Number.isFinite(Number(value.lat))) {
      return { lng: Number(value.lng), lat: Number(value.lat) };
    }
    return null;
  };
  const left = pointOf(from);
  const right = pointOf(to);
  if (!left || !right) return null;
  return round(mapKm(facts.measure, left.lng, left.lat, right.lng, right.lat), 3);
};

// Polities that share at least one land border through their regions. Used by
// the minimal M1 land-neighbour trade step; coasts are carried for later
// external trade / ports and are not a substitute for a land border here.
export const neighbouringPolities = (facts) => {
  const out = new Map();
  for (const id of facts.regionIds) {
    const region = facts.regions[id];
    if (!region || region.isWater || !region.owner) continue;
    for (const otherId of region.neighbours) {
      const other = facts.regions[otherId];
      if (!other || other.isWater || !other.owner || other.owner === region.owner) continue;
      if (!out.has(region.owner)) out.set(region.owner, new Set());
      out.get(region.owner).add(other.owner);
    }
  }
  return new Map([...out.entries()].map(([polity, set]) => [polity, [...set].sort()]));
};

export const mapFactsForWorld = (world, regions, options = {}) => buildMapFacts({
  regions,
  world,
  ...options,
});
