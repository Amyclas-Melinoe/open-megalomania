// Tests for the own-country guard on direct diplomatic chats. A chat's
// `countries` are the NON-player side of the table (AI/chatVisibility.js), so
// a direct thread that lists only the player's own polity can never be
// answered. Older builds created one when the chat button was used on the
// player's own country; these helpers keep new ones from opening and identify
// legacy ones so the panel can close them.
import test from "node:test";
import assert from "node:assert/strict";
import { isSelfOnlyDirectChat, targetsPlayerPolity } from "./gameState.js";

const PLAYER = "Singapore";
const SINGAPORE = { name: "Singapore", code: "SGP" };
const MALAYSIA = { name: "Malaysia", code: "MYS" };
const WORLD = {
  polityOverrides: {
    Singapore: { name: "Republic of Singapore", code: "SGP", aliases: ["Singapore"], status: "active" },
    Malaysia: { name: "Malaysia", code: "MYS", status: "active" },
  },
  regionOwnershipOverrides: { R1: "Singapore", R2: "Malaysia" },
};

test("recognises the player's own polity by name, code or resolved alias", () => {
  assert.equal(targetsPlayerPolity(SINGAPORE, PLAYER), true);
  assert.equal(targetsPlayerPolity({ name: "singapore" }, PLAYER), true);
  assert.equal(targetsPlayerPolity({ code: "SGP" }, "SGP"), true);
  assert.equal(targetsPlayerPolity("Singapore", PLAYER), true);
  assert.equal(targetsPlayerPolity({ name: "Republic of Singapore" }, PLAYER, WORLD), true, "renamed polity via its alias");
  assert.equal(targetsPlayerPolity({ code: "SGP" }, PLAYER, WORLD), true, "stock code resolves to the same polity");
  assert.equal(targetsPlayerPolity(MALAYSIA, PLAYER), false);
  assert.equal(targetsPlayerPolity(MALAYSIA, PLAYER, WORLD), false);
  assert.equal(targetsPlayerPolity(SINGAPORE, ""), false, "no player known yet never matches");
  assert.equal(targetsPlayerPolity(null, PLAYER), false);
});

test("a direct thread is self-only exactly when every participant is the player", () => {
  const saved = {
    id: "chat-self",
    countries: [{ code: "SGP", name: "Singapore" }],
    messages: [{ role: "user", speaker: "Singapore", text: "What variables are tracked?" }],
    status: "open",
    title: "",
  };
  assert.equal(isSelfOnlyDirectChat(saved, PLAYER), true, "the exact shape that failed in the running game");
  assert.equal(isSelfOnlyDirectChat({ countries: [SINGAPORE, { name: "Singapore" }] }, PLAYER), true);
  assert.equal(isSelfOnlyDirectChat({ countries: [SINGAPORE, MALAYSIA] }, PLAYER), false, "a group with another country still has counterparts");
  assert.equal(isSelfOnlyDirectChat({ countries: [MALAYSIA] }, PLAYER), false);
  assert.equal(isSelfOnlyDirectChat({ countries: [] }, PLAYER), false);
  assert.equal(isSelfOnlyDirectChat({ institutionId: "asean", countries: [SINGAPORE] }, PLAYER), false, "institution channels are not direct threads");
  assert.equal(isSelfOnlyDirectChat({ lifecycleInstitutionId: "asean", lifecycleCaseIds: ["case-1"], countries: [SINGAPORE] }, PLAYER), false);
  assert.equal(isSelfOnlyDirectChat({ source: "advisor", countries: [SINGAPORE] }, PLAYER), false);
  assert.equal(isSelfOnlyDirectChat({ player: "Malaysia", countries: [SINGAPORE] }, PLAYER), false, "another player's thread is not ours to close");
  assert.equal(isSelfOnlyDirectChat(saved, ""), false, "until the player is known, nothing is closed");
});
