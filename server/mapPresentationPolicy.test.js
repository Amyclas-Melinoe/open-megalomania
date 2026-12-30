import assert from "node:assert/strict";
import test from "node:test";

import {
  MARKER_FAMILY,
  MARKER_VISIBILITY_TIER,
  getMarkerPresentation,
} from "../src/Game/Map/vnext/presentationPolicy.js";

test("Map vNext classifies resource areas independently from cities", () => {
  const presentation = getMarkerPresentation({
    name: "Dobele Lithium Basin",
    kind: "resource basin",
    status: "active",
  });

  assert.equal(presentation.family, MARKER_FAMILY.resource);
  assert.equal(presentation.glyph, "◆");
  assert.equal(presentation.visibilityTier, MARKER_VISIBILITY_TIER.regional);
});

test("Map vNext gives military sites a distinct strategic marker family", () => {
  const presentation = getMarkerPresentation({
    name: "National Air Defence Command",
    kind: "military hq",
    status: "active",
  });

  assert.equal(presentation.family, MARKER_FAMILY.military);
  assert.equal(presentation.glyph, "▲");
  assert.equal(presentation.visibilityTier, MARKER_VISIBILITY_TIER.strategic);
});

test("Map vNext demotes destroyed features without changing their identity", () => {
  const active = getMarkerPresentation({ name: "Coastal Fortress", kind: "fortress", status: "active" });
  const destroyed = getMarkerPresentation({ name: "Coastal Fortress", kind: "fortress", status: "destroyed" });

  assert.equal(active.family, destroyed.family);
  assert.ok(destroyed.priority < active.priority);
  assert.equal(destroyed.visibilityTier, MARKER_VISIBILITY_TIER.local);
});

test("Map vNext keeps unknown authored kinds available as local landmarks", () => {
  const presentation = getMarkerPresentation({ name: "Founders Memorial", kind: "other" });

  assert.equal(presentation.family, MARKER_FAMILY.landmark);
  assert.equal(presentation.visibilityTier, MARKER_VISIBILITY_TIER.local);
});

test("Map vNext draws the economy site kinds with their family glyphs", () => {
  const expected = [
    // Workshop / economy kinds the modern industry branch adds.
    ["office district", MARKER_FAMILY.settlement, "●"],
    ["welfare site", MARKER_FAMILY.diplomatic, "◇"],
    ["factory", MARKER_FAMILY.industryScience, "✦"],
    ["shipyard", MARKER_FAMILY.industryScience, "✦"],
    ["warehouse", MARKER_FAMILY.infrastructure, "■"],
    ["depot", MARKER_FAMILY.infrastructure, "■"],
    ["hospital", MARKER_FAMILY.diplomatic, "◇"],
    ["clinic", MARKER_FAMILY.diplomatic, "◇"],
    ["school", MARKER_FAMILY.diplomatic, "◇"],
    // Existing kinds keep the family the Workshop already promised them.
    ["landmark", MARKER_FAMILY.landmark, "•"],
    ["port", MARKER_FAMILY.infrastructure, "■"],
    ["mine", MARKER_FAMILY.resource, "◆"],
    ["oil field", MARKER_FAMILY.resource, "◆"],
    ["power plant", MARKER_FAMILY.industryScience, "✦"],
    ["embassy", MARKER_FAMILY.diplomatic, "◇"],
  ];
  for (const [kind, family, glyph] of expected) {
    const presentation = getMarkerPresentation({ kind, name: "Site", status: "active" });
    assert.equal(presentation.family, family, kind);
    assert.equal(presentation.glyph, glyph, kind);
  }
});

test("an office district reads as a settlement even when its name sounds industrial", () => {
  // Family priority is unchanged: settlement still wins over the name's words.
  const presentation = getMarkerPresentation({
    kind: "office district",
    name: "Ministry of Port Works",
    status: "active",
  });
  assert.equal(presentation.family, MARKER_FAMILY.settlement);
  assert.equal(presentation.glyph, "●");
});
