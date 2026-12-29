/*! Open Megalomania — fork fixtures: M1 synthetic economy fixture assembly, 2026-12-29. AGPL-3.0-or-later; see LICENSE. */
import { buildMapFacts } from "../map/mapFacts.js";
import { SYNTHETIC_WORLD, syntheticRegionsFeatureCollection, buildSyntheticEconomyDefinition } from "../map/syntheticMap.js";
import { normalizeEconomyDefinition } from "./definitions.js";
import { createEconomyState } from "./state.js";

export const buildM1Fixture = ({ overrides = {}, startDate = "2016-01-01" } = {}) => {
  const facts = buildMapFacts({ regions: syntheticRegionsFeatureCollection(), world: SYNTHETIC_WORLD });
  const definition = normalizeEconomyDefinition(buildSyntheticEconomyDefinition(facts, overrides));
  const state = createEconomyState(definition, { startDate });
  return { facts, definition, state };
};
