// The buttons and guards that keep a direct diplomatic chat off the player's
// own country. The runtime rules live in runtime/gameState.chatCounterparts.test.js;
// these assertions make sure the map popup, the country panel and the chat
// opener actually use them.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (relative) => readFileSync(new URL(relative, import.meta.url), "utf8");

test("the player's own country offers no diplomatic chat button", () => {
  const regions = read("../Selection/Regions.jsx");
  const panel = read("../Selection/CountryPanel.jsx");

  assert.match(regions, /const isOwnCountry = !isUnclaimed && Boolean\(playerCountry\)\s*\n\s*&& targetsPlayerPolity\(/);
  assert.match(regions, /\{!isUnclaimed && !isOwnCountry && <IconBtn title="Open diplomatic chat"/);
  assert.match(regions, /if \(targetsPlayerPolity\(target, playerCountry \|\| _playerCountry, worldState\)\) return;/);

  assert.match(panel, /const isOwnCountry = Boolean\(playerCountry\)\s*\n\s*&& targetsPlayerPolity\(/);
  assert.match(panel, /\{!isOwnCountry && \(\s*<button type="button" className="oh-tap-row" onClick=\{openDiplomacy\}/);
  assert.match(panel, /const openDiplomacy = \(\) => \{\s*if \(isOwnCountry\) return;/);
});

test("the chat opener refuses the player's own polity and closes legacy self-chats", () => {
  const chat = read("./chat.jsx");

  assert.match(chat, /const directTarget = \{ name: country\.name, code, polityKey: request\?\.polityKey \|\| "" \};/);
  assert.match(chat, /if \(targetsPlayerPolity\(directTarget, identity\.country \|\| playerCountry, worldSnapshot\)\)/);
  assert.match(chat, /isSelfOnlyDirectChat\(chat, identity\.country, worldSnapshot\)/);
  assert.match(chat, /persistChats\(cleaned\)/);
  assert.match(chat, /filter\(country => !targetsPlayerPolity\(country, identity\.country \|\| playerCountry, worldSnapshot\)\)/);
});
