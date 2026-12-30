/*! Open Historia — unit orders reach the next jump, or say they did not: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/Map/unitsController.test.js
//
// Needs a full install: gameState.js -> assets.js -> maplibre-gl.
//
// A deploy, a disband and a request for orders each change what the next time
// skip is told (actions.json) and, for the first two, what is on the map
// (world.units). The card's Disband used to take the unit off the map without
// queueing any order, so the AI never heard of it; every write failure was
// swallowed, so the card said "Queued" for an order that was never saved, and a
// deploy whose unit could not be saved still queued its request.

import test from "node:test";
import assert from "node:assert/strict";
import { setRuntimeAssetEndpoints } from "../../runtime/assets.js";
import {
  ORDER_NOT_SAVED,
  deployUnit,
  disbandUnit,
  getUnitById,
  requestUnitOrders,
  revertUnitOrder,
  startUnitsSync,
  getPlayerCode,
  UNIT_TYPE_NOT_ALLOWED,
  getInteractionMode,
  setInteractionMode,
  placeUnitAdmin,
  updateUnitAdmin,
  isDeployableType,
  moveUnit,
  holdUnit,
  attackUnit,
  captureUnit,
  CAPTURE_TARGET_ERROR,
  withdrawUnit,
  reinforceUnit,
  raiseUnit,
  getWorldSnapshot,
  getUnitOrder,
} from "./unitsController.js";
import { UNIT_MAP_ORDER_MESSAGES } from "../../runtime/unitMapOrders.js";
import { SUPPLY_MESSAGES } from "../../runtime/supply.js";

// The local server's JSON routes, in memory, with a switch to fail a write.
const store = new Map();
const failing = new Set();
globalThis.fetch = async (url, init = {}) => {
  const match = /\/api\/runtime\/json\/(\w+)/.exec(String(url));
  if (!match) return new Response("not found", { status: 404 });
  const key = match[1];
  if (String(init.method || "GET").toUpperCase() === "PUT") {
    if (failing.has(key)) return new Response("disk full", { status: 500 });
    store.set(key, String(init.body));
    return new Response(String(init.body), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (!store.has(key)) return new Response("missing", { status: 404 });
  return new Response(store.get(key), { status: 200, headers: { "Content-Type": "application/json" } });
};

const fleet = {
  id: "fleet-1", name: "Home Fleet", type: "naval", ownerCode: "United Kingdom", strength: 90, lng: -3, lat: 56, status: "idle",
};
const read = (key) => JSON.parse(store.get(key) ?? "null");
const savedUnits = () => read("world")?.units ?? [];
const savedActions = () => read("actions") ?? [];

let started = false;
let stopSync = () => {};
const reset = async () => {
  failing.clear();
  store.set("game", JSON.stringify({ country: "United Kingdom", round: 3, gameDate: "1940-06-01" }));
  // A scenario with no air power: the list is read when the map starts.
  store.set("world", JSON.stringify({ units: [fleet], allowedUnitTypes: ["infantry", "armor", "naval", "artillery", "garrison"] }));
  store.set("actions", JSON.stringify([]));
  if (!started) {
    started = true;
    setRuntimeAssetEndpoints({ token: "units-controller" });
    stopSync = startUnitsSync();
    for (let tries = 0; tries < 100 && !(getPlayerCode() && getUnitById("fleet-1")); tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  // The controller's list follows each save; one round trip puts the fleet back.
  if (!getUnitById("fleet-1")) await revertUnitOrder({ unitId: "fleet-1", restore: fleet });
  store.set("world", JSON.stringify({ units: [fleet] }));
};

const deployment = { type: "infantry", strength: 80, name: "1st Division", composition: "", lng: 1, lat: 50 };

// ---- Stage 1+2 orders: Attack / Withdraw / Hold / Reinforce / Raise ----------
// The controller wraps the pure helpers in runtime/unitMapOrders.js and
// runtime/supply.js inside the canonical world write (mutateWorldState). These
// tests drive the real helpers through the same mock runtime JSON routes the
// other controller tests use, so a refusal that writes nothing and a war that
// opens exactly once are checked on the stored world, not just on the return.

const ownInfantry = {
  id: "uk-1",
  name: "1st Infantry",
  type: "infantry",
  ownerCode: "United Kingdom",
  strength: 100,
  lng: 0.1,
  lat: 51.5,
  status: "idle",
  echelon: "battalion",
  maneuverClass: "infantry",
  readiness: 100,
};
const enemyInfantry = {
  id: "fr-1",
  name: "1er Régiment",
  type: "infantry",
  ownerCode: "France",
  strength: 100,
  lng: 2.3,
  lat: 48.85,
  status: "idle",
  echelon: "battalion",
  maneuverClass: "infantry",
  readiness: 100,
};
const activeWar = { id: "war-uk-fr", title: "United Kingdom–France War", status: "active", sideA: ["United Kingdom"], sideB: ["France"] };
const savedWorld = () => read("world") ?? {};
const setStoredWorld = (world) => {
  store.set("world", JSON.stringify(world));
};
const supplyWorld = (overrides = {}) => ({
  units: [
    { ...ownInfantry, id: "uk-1", name: "1st Infantry", strength: 50, readiness: 90 },
    enemyInfantry,
  ],
  keySettlements: {
    "UK-LDN": [{
      id: "key-london",
      name: "London",
      regionId: "UK-LDN",
      kind: "city",
      city: "London",
      lng: -0.12,
      lat: 51.5,
      population: 500000,
      administrative: true,
      ownerCode: "United Kingdom",
      controller: "United Kingdom",
    }],
  },
  regionOwnershipOverrides: { "UK-LDN": "United Kingdom" },
  supplyRules: { version: 1 },
  wars: [],
  agreements: [],
  ...overrides,
});

test("attackUnit asks before opening war, writes nothing on the ask, and opens exactly one war when confirmed", async () => {
  await reset();
  setStoredWorld({ units: [ownInfantry, enemyInfantry], wars: [], agreements: [] });

  const ask = await attackUnit("uk-1", "fr-1");
  assert.equal(ask.ok, false);
  assert.equal(ask.needsWarConfirmation, true);
  assert.equal(ask.targetOwner, "France");
  assert.equal(ask.targetName, "1er Régiment");
  assert.equal(ask.targetUnitId, "fr-1");
  assert.equal(ask.error, UNIT_MAP_ORDER_MESSAGES.needsWar);
  assert.equal(savedWorld().wars.length, 0, "no war is written before the player confirms");
  assert.equal(savedWorld().pendingUnitOrders ?? undefined, undefined, "no attack order is written before the player confirms");
  assert.equal(savedWorld().units.find((unit) => unit.id === "uk-1").status, "idle", "the attacker is untouched");

  const confirmed = await attackUnit("uk-1", "fr-1", { confirm: true });
  assert.equal(confirmed.ok, true);
  assert.ok(confirmed.warOpened, "warOpened reports the war that was opened");
  assert.ok(confirmed.warOpened.id.startsWith("war-united-kingdom-france-"), `deterministic war id, got ${confirmed.warOpened.id}`);
  assert.equal(savedWorld().wars[0].id, confirmed.warOpened.id);
  assert.equal(confirmed.order.kind, "attack");
  assert.equal(confirmed.order.targetUnitId, "fr-1");
  assert.equal(confirmed.order.targetId, "fr-1");
  assert.equal(confirmed.order.targetLabel, "1er Régiment");
  assert.equal(confirmed.unit.id, "uk-1");
  const after = savedWorld();
  assert.equal(after.wars.length, 1, "exactly one war is recorded");
  assert.equal(after.wars[0].status, "active");
  assert.deepEqual(after.wars[0].sideA, ["United Kingdom"]);
  assert.deepEqual(after.wars[0].sideB, ["France"]);
  assert.equal(after.warOpenings.length, 1, "the engine is told to announce the war once");
  assert.equal(after.pendingUnitOrders.length, 1);
  assert.equal(after.pendingUnitOrders[0].kind, "attack");
  assert.equal(after.pendingUnitOrders[0].targetUnitId, "fr-1");

  // The controller adopts the whole returned world, not only units/orders.
  const snapshot = getWorldSnapshot();
  assert.equal(snapshot.wars.length, 1, "the snapshot carries the new war");
  assert.equal(snapshot.warOpenings.length, 1, "the snapshot carries the war opening");
  assert.equal(snapshot.pendingUnitOrders[0].kind, "attack");
  assert.equal(snapshot.units.find((unit) => unit.id === "fr-1").ownerCode, "France");
  assert.equal(snapshot.units.find((unit) => unit.id === "uk-1").id, "uk-1");

  // Attacking the same power again is already at war: no duplicate war, one order.
  const again = await attackUnit("uk-1", "fr-1", { confirm: true });
  assert.equal(again.ok, true);
  assert.equal(again.warOpened, null, "an existing war is reused");
  assert.equal(savedWorld().wars.length, 1, "still exactly one war");
  assert.equal(savedWorld().pendingUnitOrders.length, 1);
});

test("attackUnit refuses friendly, own, combat-ineffective and cooling-down attackers with plain messages and writes nothing", async () => {
  await reset();
  // Friendly power: an active alliance means the target can never be attacked,
  // and confirming must not open a war against an ally either.
  setStoredWorld({
    units: [ownInfantry, enemyInfantry],
    wars: [],
    agreements: [{ id: "ally-uk-fr", type: "alliance", status: "active", parties: ["United Kingdom", "France"] }],
  });
  const friendly = await attackUnit("uk-1", "fr-1", { confirm: true });
  assert.deepEqual(friendly, { ok: false, error: UNIT_MAP_ORDER_MESSAGES.friendly });
  assert.equal(savedWorld().wars.length, 0, "no war is opened against an ally");
  assert.equal(savedWorld().pendingUnitOrders ?? undefined, undefined);

  // A formation cannot attack itself.
  setStoredWorld({
    units: [ownInfantry, { ...ownInfantry, id: "uk-2", name: "2nd Infantry" }],
    wars: [],
    agreements: [],
  });
  const self = await attackUnit("uk-1", "uk-2", { confirm: true });
  assert.deepEqual(self, { ok: false, error: UNIT_MAP_ORDER_MESSAGES.self });

  // Readiness 60 or lower is combat ineffective: no attack even at war.
  setStoredWorld({ units: [{ ...ownInfantry, id: "uk-weak", readiness: 50 }, enemyInfantry], wars: [activeWar], agreements: [] });
  const weak = await attackUnit("uk-weak", "fr-1");
  assert.deepEqual(weak, { ok: false, error: UNIT_MAP_ORDER_MESSAGES.combatIneffective });
  assert.equal(savedWorld().pendingUnitOrders ?? undefined, undefined);

  // A formation cooling down after a withdrawal cannot re-enter contact yet.
  setStoredWorld({ units: [{ ...ownInfantry, id: "uk-cool", withdrawCooldownHours: 6 }, enemyInfantry], wars: [activeWar], agreements: [] });
  const cooling = await attackUnit("uk-cool", "fr-1");
  assert.deepEqual(cooling, { ok: false, error: UNIT_MAP_ORDER_MESSAGES.cooldown });

  // An engaged formation cannot be sent to attack a different battle.
  setStoredWorld({
    units: [
      { ...ownInfantry, id: "uk-1", status: "engaged", posture: "holding", committedTo: "eng-1", readiness: 85 },
      { ...enemyInfantry, status: "engaged", committedTo: "eng-1" },
      { ...enemyInfantry, id: "fr-2", name: "2e Régiment", ownerCode: "France" },
    ],
    wars: [activeWar],
    agreements: [],
  });
  const elsewhere = await attackUnit("uk-1", "fr-2", { confirm: true });
  assert.deepEqual(elsewhere, { ok: false, error: UNIT_MAP_ORDER_MESSAGES.engaged });
  assert.equal(savedWorld().pendingUnitOrders ?? undefined, undefined);
});

test("withdrawUnit breaks contact directly, holdUnit keeps an engaged formation in the line, and Move is refused while engaged", async () => {
  await reset();
  const engagedOwn = { ...ownInfantry, status: "engaged", posture: "holding", committedTo: "eng-1", readiness: 85, strength: 90 };
  const engagedEnemy = { ...enemyInfantry, status: "engaged", posture: "holding", committedTo: "eng-1", readiness: 85, strength: 90 };
  const idleOwn = { ...ownInfantry, id: "uk-idle", name: "2nd Infantry", posture: "", committedTo: "" };
  const attackOrder = {
    id: "player-attack-uk-1",
    unitId: "uk-1",
    kind: "attack",
    targetUnitId: "fr-1",
    targetId: "fr-1",
    targetLabel: "1er Régiment",
    toLng: 2.3,
    toLat: 48.85,
  };
  setStoredWorld({
    units: [engagedOwn, engagedEnemy, idleOwn],
    pendingUnitOrders: [attackOrder],
    wars: [activeWar],
    agreements: [],
    engagements: [{ id: "eng-1", warId: "war-uk-fr", status: "active", members: [] }],
  });

  // Not in contact: Withdraw is refused and says what to use instead.
  const notInContact = await withdrawUnit("uk-idle");
  assert.deepEqual(notInContact, { ok: false, error: UNIT_MAP_ORDER_MESSAGES.notInContact });
  assert.equal(savedWorld().pendingUnitOrders.length, 1, "the refused Withdraw replaced nothing");

  // Engaged: Withdraw replaces the attack order with a withdraw order and the
  // formation starts falling back, still committed to the engagement.
  const withdrawn = await withdrawUnit("uk-1");
  assert.equal(withdrawn.ok, true);
  assert.equal(withdrawn.unit.status, "withdrawing");
  assert.equal(withdrawn.unit.posture, "withdrawing");
  assert.equal(withdrawn.unit.committedTo, "eng-1");
  assert.equal(withdrawn.order.kind, "withdraw");
  assert.equal(withdrawn.order.unitId, "uk-1");
  assert.equal(getUnitOrder("uk-1")?.kind, "withdraw");
  const afterWithdraw = savedWorld();
  assert.equal(afterWithdraw.units.find((unit) => unit.id === "uk-1").status, "withdrawing");
  assert.equal(afterWithdraw.pendingUnitOrders.length, 1);
  assert.equal(afterWithdraw.pendingUnitOrders[0].kind, "withdraw");
  const withdrawSnapshot = getWorldSnapshot();
  assert.equal(withdrawSnapshot.engagements[0].id, "eng-1", "the snapshot keeps engagements");
  assert.equal(withdrawSnapshot.pendingUnitOrders.find((order) => order.unitId === "uk-1").kind, "withdraw");

  // Hold cancels the withdrawal and leaves the formation holding in the line.
  const held = await holdUnit("uk-1");
  assert.equal(held.ok, true);
  assert.equal(held.unit.status, "engaged");
  assert.equal(held.unit.posture, "holding");
  assert.equal(held.unit.committedTo, "eng-1");
  assert.equal(getUnitOrder("uk-1"), null, "the withdraw order is called off");
  assert.equal(savedWorld().pendingUnitOrders.some((order) => order.unitId === "uk-1"), false);

  // Engaged formations cannot be moved: the refusal points at Withdraw, and
  // nothing is written by the refused Move.
  const moved = await moveUnit("uk-1", { lng: 10, lat: 55 });
  assert.equal(moved.ok, false);
  assert.equal(moved.error, UNIT_MAP_ORDER_MESSAGES.committed);
  assert.equal(savedWorld().pendingUnitOrders.some((order) => order.unitId === "uk-1"), false);
});

test("reinforceUnit restores strength, charges manpower and adopts supply/key settlements into the snapshot", async () => {
  await reset();
  setStoredWorld(supplyWorld());

  const reinforced = await reinforceUnit("uk-1");
  assert.equal(reinforced.ok, true);
  assert.equal(reinforced.restored, 50, "a half-strength battalion is brought back to 100");
  assert.equal(reinforced.cost, 500, "50% of a battalion establishment (1000 manpower)");
  assert.equal(reinforced.unit.id, "uk-1");
  assert.equal(reinforced.unit.strength, 100);
  const saved = savedWorld();
  assert.equal(saved.units.find((unit) => unit.id === "uk-1").strength, 100);
  assert.equal(saved.supply["United Kingdom"].manpowerPool, 4500, "500 manpower left the pool");
  const snapshot = getWorldSnapshot();
  assert.equal(snapshot.supply["United Kingdom"].manpowerPool, 4500, "the snapshot carries supply");
  assert.equal(snapshot.keySettlements["UK-LDN"][0].name, "London", "the snapshot carries key settlements");
  assert.equal(snapshot.units.find((unit) => unit.id === "uk-1").strength, 100);

  // A full-strength formation has nothing to restore: plain refusal, no write.
  const full = await reinforceUnit("uk-1");
  assert.equal(full.ok, false);
  assert.equal(full.error, SUPPLY_MESSAGES.alreadyFull);
  assert.equal(savedWorld().supply["United Kingdom"].manpowerPool, 4500, "the refusal charged nothing");
});

test("raiseUnit creates a full-strength formation at an own key settlement, charges manpower and returns cost", async () => {
  await reset();
  setStoredWorld(supplyWorld());

  const raised = await raiseUnit({ cityId: "key-london", echelon: "battalion", maneuverClass: "infantry", name: "1st London Guards" });
  assert.equal(raised.ok, true);
  assert.equal(raised.cost, 1000, "a battalion costs 1000 manpower");
  assert.equal(raised.unit.ownerCode, "United Kingdom");
  assert.equal(raised.unit.name, "1st London Guards");
  assert.equal(raised.unit.strength, 100);
  assert.equal(raised.unit.readiness, 100);
  assert.equal(raised.unit.source, "player");
  assert.equal(raised.unit.status, "idle");
  assert.equal(raised.unit.posture, "holding");
  assert.equal(raised.unit.echelon, "battalion");
  assert.equal(raised.unit.maneuverClass, "infantry");
  assert.ok(raised.unit.id.startsWith("unit-united-kingdom-"), `deterministic id, got ${raised.unit.id}`);
  const saved = savedWorld();
  assert.ok(saved.units.some((unit) => unit.id === raised.unit.id), "the new formation is saved on the map");
  assert.equal(saved.supply["United Kingdom"].manpowerPool, 4000, "1000 manpower left the pool");
  assert.ok(getWorldSnapshot().units.some((unit) => unit.id === raised.unit.id), "the snapshot adopts the raised unit");

  // Nothing left in the pool: refused with a plain sentence and no unit added.
  setStoredWorld(supplyWorld({ supplyRules: { version: 1, startingManpowerOverrides: { "United Kingdom": 100 } } }));
  const poor = await raiseUnit({ cityId: "key-london", echelon: "battalion", maneuverClass: "infantry", name: "Too Many" });
  assert.equal(poor.ok, false);
  assert.equal(poor.error, SUPPLY_MESSAGES.insufficientManpower, "the refusal is a readable sentence, never a bare key");
  if (poor.code) assert.equal(poor.code, "insufficientManpower");
  assert.equal(savedUnits().some((unit) => unit.name === "Too Many"), false);

  // A settlement that is not there is refused too, again with a plain sentence.
  setStoredWorld(supplyWorld());
  const nowhere = await raiseUnit({ cityId: "nowhere", echelon: "battalion", maneuverClass: "infantry", name: "Ghost" });
  assert.equal(nowhere.ok, false);
  assert.equal(nowhere.error, SUPPLY_MESSAGES.noCity);
  assert.equal(savedUnits().some((unit) => unit.name === "Ghost"), false);
});

test("a deploy puts a pending unit on the map and its request in the queue", async () => {
  await reset();
  assert.deepEqual(await deployUnit(deployment), { ok: true });
  const unit = savedUnits().find((entry) => entry.name === "1st Division");
  assert.equal(unit?.status, "pending");
  const [request] = savedActions();
  assert.match(request.text, /^Deploy request: 1st Division/);
  assert.deepEqual(request.unitRevert, { unitId: unit.id, remove: true });
});

test("a deploy whose unit cannot be saved leaves no request behind", async () => {
  await reset();
  failing.add("world");
  assert.deepEqual(await deployUnit(deployment), { ok: false, error: ORDER_NOT_SAVED });
  assert.deepEqual(savedActions(), [], "the request was taken back");
  assert.equal(savedUnits().some((entry) => entry.name === "1st Division"), false);
});

test("a deploy whose request cannot be saved leaves no unit behind", async () => {
  await reset();
  failing.add("actions");
  assert.equal((await deployUnit(deployment)).ok, false);
  assert.equal(savedUnits().some((entry) => entry.name === "1st Division"), false);
});

test("disbanding a unit tells the next jump, and deleting that order brings the unit back", async () => {
  await reset();
  assert.deepEqual(await disbandUnit("fleet-1"), { ok: true });
  assert.equal(savedUnits().some((entry) => entry.id === "fleet-1"), false, "it leaves the map now");
  const [order] = savedActions();
  assert.match(order.text, /^Disband order: Home Fleet/);
  assert.equal(order.status, "planned");
  assert.equal(order.unitRevert.restore.name, "Home Fleet", "the order carries the unit as it was");

  assert.equal(await revertUnitOrder(order.unitRevert), true);
  const back = savedUnits().find((entry) => entry.id === "fleet-1");
  assert.equal(back?.name, "Home Fleet");
  assert.equal(back?.strength, 90);
  assert.deepEqual([back.lng, back.lat], [-3, 56]);
});

test("a unit brought back from a disband is not left marching under an order that went with it", async () => {
  await reset();
  const marching = { ...fleet, status: "moving", posture: "advancing", orderId: "order-1" };
  assert.deepEqual(await disbandUnit("fleet-1"), { ok: true });
  assert.equal(await revertUnitOrder({ unitId: "fleet-1", restore: marching }), true);
  const back = savedUnits().find((entry) => entry.id === "fleet-1");
  assert.equal(back?.status, "idle");
  assert.equal(back?.orderId, "");
  assert.equal(back?.posture, "");
});

test("a disband that cannot be saved keeps the unit and queues nothing", async () => {
  await reset();
  failing.add("world");
  assert.deepEqual(await disbandUnit("fleet-1"), { ok: false, error: ORDER_NOT_SAVED });
  assert.deepEqual(savedActions(), []);
  assert.ok(savedUnits().some((entry) => entry.id === "fleet-1"));
});

test("disbanding a unit not yet confirmed withdraws its deploy request instead", async () => {
  await reset();
  await deployUnit(deployment);
  const pending = savedUnits().find((entry) => entry.name === "1st Division");
  assert.deepEqual(await disbandUnit(pending.id), { ok: true });
  assert.equal(savedUnits().some((entry) => entry.id === pending.id), false);
  assert.deepEqual(savedActions(), [], "no request to raise it again, and no disband order for a unit never raised");
});

test("a request for orders says whether it was saved", async () => {
  await reset();
  assert.equal(await requestUnitOrders("fleet-1", "Shadow the enemy squadron"), true);
  assert.match(savedActions()[0].text, /^Orders requested for Home Fleet/);
  failing.add("actions");
  assert.equal(await requestUnitOrders("fleet-1", "Return to Scapa Flow"), false);
  assert.equal(savedActions().length, 1);
});

test("a deploy of a type the scenario does not allow is refused, whoever asks", async () => {
  await reset();
  assert.deepEqual(await deployUnit({ ...deployment, type: "air", name: "1st Air Wing" }), { ok: false, error: UNIT_TYPE_NOT_ALLOWED });
  assert.deepEqual(savedActions(), []);
  assert.equal(savedUnits().some((entry) => entry.name === "1st Air Wing"), false);
});

test("the Force Manager's edits and hand placements say whether they were saved", async () => {
  await reset();
  const edited = await updateUnitAdmin("fleet-1", { name: "Home Fleet (repaired)", strength: 100, status: "idle", note: "Refitted at Rosyth" });
  assert.equal(edited?.name, "Home Fleet (repaired)");
  assert.equal(savedUnits()[0].note, "Refitted at Rosyth");
  assert.deepEqual(savedActions(), [], "an edit is not an order");
  assert.deepEqual([(await placeUnitAdmin("fleet-1", -1.5, 55))?.lng, savedUnits()[0].lat], [-1.5, 55]);

  failing.add("world");
  assert.equal(await updateUnitAdmin("fleet-1", { name: "Lost" }), null);
  assert.equal(await placeUnitAdmin("fleet-1", 0, 50), null);
  assert.equal(savedUnits()[0].name, "Home Fleet (repaired)");
});

// deployUnit refuses a type the scenario does not allow, whoever calls it: the
// advisor's one-click deployments could place an air wing in a scenario that
// allows only infantry and garrison (B201).
test("a scenario's allowed troop types bind every deployment", () => {
  assert.equal(isDeployableType("air", ["infantry", "garrison"]), false);
  assert.equal(isDeployableType("infantry", ["infantry", "garrison"]), true);
  assert.equal(isDeployableType("Infantry", ["infantry", "garrison"]), true);
});

test("no list, or an empty one, allows every type", () => {
  assert.equal(isDeployableType("air", null), true);
  assert.equal(isDeployableType("air", []), true);
});

// ---- deploy form fields: echelons, maneuver roles and ship classes -----------
// The Forces panel arms a deploy with an echelon, a role or a ship class; the
// controller validates them through normalizeUnitEntry, so a bad value is
// dropped rather than stored, and a valid ship class carries its vessel state.

test("a deploy carries a valid echelon and maneuver class onto the new unit", async () => {
  await reset();
  assert.deepEqual(await deployUnit({ ...deployment, type: "infantry", name: "2nd Brigade", echelon: "brigade", maneuverClass: "irregular" }), { ok: true });
  const unit = savedUnits().find((entry) => entry.name === "2nd Brigade");
  assert.equal(unit?.echelon, "brigade");
  assert.equal(unit?.maneuverClass, "irregular");
  assert.equal(unit?.status, "pending");
  for (const key of ["shipClass", "hitPoints", "maxHitPoints", "payload"]) assert.equal(Object.hasOwn(unit, key), false);
  const [request] = savedActions();
  assert.match(request.text, /^Deploy request: 2nd Brigade \(infantry, strength 80% of establishment, brigade echelon, irregular/);

  // The armour spelling is normalised; a mechanized armour formation keeps its role.
  assert.deepEqual(await deployUnit({ ...deployment, type: "armor", name: "3rd Armoured", echelon: "division", maneuverClass: "armor" }), { ok: true });
  const armour = savedUnits().find((entry) => entry.name === "3rd Armoured");
  assert.equal(armour?.echelon, "division");
  assert.equal(armour?.maneuverClass, "armour");

  // A land deploy with no role fields is unchanged: no role keys at all.
  assert.deepEqual(await deployUnit({ ...deployment, name: "Plain Infantry" }), { ok: true });
  const plain = savedUnits().find((entry) => entry.name === "Plain Infantry");
  for (const key of ["echelon", "maneuverClass", "irregular", "mechanized", "shipClass", "hitPoints", "maxHitPoints", "payload"]) {
    assert.equal(Object.hasOwn(plain, key), false, `a plain deploy writes no ${key}`);
  }
  assert.doesNotMatch(savedActions()[2].text, /echelon|irregular|mechanized|ship|destroyer/i);
});

test("a naval deploy with a valid ship class gets its hit points and default loadout", async () => {
  await reset();
  assert.deepEqual(await deployUnit({ ...deployment, type: "naval", name: "HMS Test", shipClass: "destroyer" }), { ok: true });
  const destroyer = savedUnits().find((entry) => entry.name === "HMS Test");
  assert.equal(destroyer?.shipClass, "destroyer");
  assert.equal(destroyer?.hitPoints, 45, "a fresh ship starts at the class maximum");
  assert.equal(destroyer?.maxHitPoints, 45);
  assert.deepEqual(destroyer?.payload, { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 0, interceptors: 2 });
  const [request] = savedActions();
  assert.match(request.text, /^Deploy request: HMS Test \(naval, strength 80% of establishment, Air-defense \/ ASW Destroyer \(destroyer\)/);

  // An authored hit-point value and payload are kept within the class's limits:
  // arsenal-cruiser is exclusive, so giving both missile types keeps cruise.
  assert.deepEqual(await deployUnit({
    ...deployment,
    type: "naval",
    name: "HMS Magazine",
    shipClass: "arsenal-cruiser",
    hitPoints: 30,
    payload: { ballisticMissiles: 36, cruiseMissiles: 12, interceptors: 99 },
  }), { ok: true });
  const arsenal = savedUnits().find((entry) => entry.name === "HMS Magazine");
  assert.equal(arsenal?.shipClass, "arsenal-cruiser");
  assert.equal(arsenal?.hitPoints, 30);
  assert.equal(arsenal?.maxHitPoints, 90);
  assert.deepEqual(arsenal?.payload, { airSquadrons: 0, ballisticMissiles: 0, cruiseMissiles: 12, interceptors: 4 });

  // A naval deploy with no ship class is an ordinary, unclassified vessel.
  assert.deepEqual(await deployUnit({ ...deployment, type: "naval", name: "Unclassified Launch" }), { ok: true });
  const unclassified = savedUnits().find((entry) => entry.name === "Unclassified Launch");
  for (const key of ["shipClass", "hitPoints", "maxHitPoints", "payload"]) assert.equal(Object.hasOwn(unclassified, key), false);
  assert.equal(unclassified?.type, "naval");
});

test("invalid or unknown role and ship-class values on a deploy are dropped, never stored or fatal", async () => {
  await reset();
  assert.deepEqual(await deployUnit({
    ...deployment,
    type: "naval",
    name: "Mystery Ship",
    shipClass: "battleship",
    echelon: "corps",
    maneuverClass: "tank",
    hitPoints: 5,
    payload: { cruiseMissiles: 10 },
  }), { ok: true });
  const unit = savedUnits().find((entry) => entry.name === "Mystery Ship");
  assert.ok(unit, "the unit still deploys");
  assert.equal(unit.type, "naval");
  assert.equal(unit.status, "pending");
  for (const key of ["echelon", "maneuverClass", "shipClass", "hitPoints", "maxHitPoints", "payload"]) {
    assert.equal(Object.hasOwn(unit, key), false, `invalid ${key} is dropped, not stored`);
  }
  const [request] = savedActions();
  assert.match(request.text, /^Deploy request: Mystery Ship \(naval, strength 80% of establishment, owner United Kingdom\)/);
});

// ---- Stage 3: Capture orders -------------------------------------------------
// The controller wraps applyUnitCaptureOrder in the same canonical write as
// Attack/Move: a capture at peace asks for war confirmation first (writing
// nothing), confirming opens exactly one war at order issue and writes the
// capture order, refusals are plain sentences with nothing written, and a
// failed save is reported as ORDER_NOT_SAVED.

const parisKey = {
  id: "key-paris",
  name: "Paris",
  regionId: "FR-IF",
  kind: "city",
  city: "Paris",
  lng: 2.35,
  lat: 48.85,
  population: 2100000,
  administrative: true,
  ownerCode: "France",
};
const brestPort = {
  id: "marker-port-brest",
  name: "Port of Brest",
  kind: "port",
  ownerCode: "France",
  regionId: "FR-BR",
  lng: -4.48,
  lat: 48.39,
  status: "active",
};
const captureWorld = (overrides = {}) => ({
  units: [ownInfantry, enemyInfantry],
  keySettlements: { "FR-IF": [{ ...parisKey }] },
  markers: [{ ...brestPort }],
  regionOwnershipOverrides: { "FR-IF": "France", "FR-BR": "France" },
  wars: [],
  agreements: [],
  ...overrides,
});

test("captureUnit asks before opening war, writes nothing on the ask, and opens exactly one war with a capture order when confirmed", async () => {
  await reset();
  setStoredWorld(captureWorld());

  const ask = await captureUnit("uk-1", "key-paris");
  assert.equal(ask.ok, false);
  assert.equal(ask.needsWarConfirmation, true);
  assert.equal(ask.targetOwner, "France");
  assert.equal(ask.targetName, "Paris");
  assert.equal(ask.targetId, "key-paris");
  assert.equal(ask.error, UNIT_MAP_ORDER_MESSAGES.captureNeedsWar);
  assert.equal(savedWorld().wars.length, 0, "no war is written before the player confirms");
  assert.equal(savedWorld().pendingUnitOrders ?? undefined, undefined, "no capture order is written before the player confirms");
  assert.equal(savedWorld().units.find((unit) => unit.id === "uk-1").status, "idle", "the formation is untouched");

  const confirmed = await captureUnit("uk-1", "key-paris", { confirm: true });
  assert.equal(confirmed.ok, true);
  assert.ok(confirmed.warOpened, "warOpened reports the war that was opened");
  assert.equal(confirmed.warOpened.cause, "War opened by a capture order");
  assert.equal(confirmed.order.kind, "capture");
  assert.equal(confirmed.order.id, "player-capture-uk-1");
  assert.equal(confirmed.order.unitId, "uk-1");
  assert.equal(confirmed.order.targetId, "key-paris");
  assert.equal(confirmed.order.targetKind, "key");
  assert.equal(confirmed.order.targetOwner, "France");
  assert.equal(confirmed.order.targetLabel, "Paris");
  assert.equal(confirmed.order.toLng, 2.35);
  assert.equal(confirmed.order.toLat, 48.85);
  assert.equal(confirmed.order.issuedAt, "1940-06-01");
  assert.equal(confirmed.order.issuedRound, 3);
  assert.equal(confirmed.target.targetId, "key-paris");
  assert.equal(confirmed.target.targetKind, "key");
  assert.equal(confirmed.unit.id, "uk-1");
  assert.equal(confirmed.unit.status, "moving", "the formation marches to the site under its capture order");

  const after = savedWorld();
  assert.equal(after.wars.length, 1, "exactly one war is recorded");
  assert.equal(after.wars[0].status, "active");
  assert.deepEqual(after.wars[0].sideA, ["United Kingdom"]);
  assert.deepEqual(after.wars[0].sideB, ["France"]);
  assert.equal(after.warOpenings.length, 1, "the engine is told to announce the war once");
  assert.equal(after.warOpenings[0].cause, "capture");
  assert.equal(after.warOpenings[0].targetId, "key-paris");
  assert.equal(after.pendingUnitOrders.length, 1);
  assert.equal(after.pendingUnitOrders[0].kind, "capture");
  assert.equal(after.pendingUnitOrders[0].targetId, "key-paris");
  assert.equal(after.pendingUnitOrders[0].targetKind, "key");
  assert.equal(after.pendingUnitOrders[0].targetOwner, "France");
  assert.equal(after.pendingUnitOrders[0].targetLabel, "Paris");

  // The controller adopts the whole returned world and the snapshot carries
  // every slice the card and the overlay read (including the Stage 3 ones, as
  // empty containers on a world that has not ticked a capture yet).
  const snapshot = getWorldSnapshot();
  assert.equal(snapshot.wars.length, 1, "the snapshot carries the new war");
  assert.equal(snapshot.warOpenings.length, 1);
  assert.equal(snapshot.pendingUnitOrders[0].kind, "capture");
  assert.equal(getUnitOrder("uk-1").kind, "capture", "getUnitOrder reads the standing capture order");
  assert.ok(Array.isArray(snapshot.siteCaptures), "the snapshot has siteCaptures");
  assert.ok(snapshot.regionControl && typeof snapshot.regionControl === "object", "the snapshot has regionControl");
  assert.ok(Array.isArray(snapshot.logisticsAccess), "the snapshot has logisticsAccess");
  assert.ok(Array.isArray(snapshot.engagements), "the snapshot has engagements");
  assert.ok(snapshot.keySettlements["FR-IF"], "the snapshot keeps key settlements");
  assert.ok(Array.isArray(snapshot.units));
  assert.equal(snapshot.units.find((unit) => unit.id === "uk-1").status, "moving");

  // Capturing the same power again is already at war: no duplicate war, one order.
  const again = await captureUnit("uk-1", "key-paris", { confirm: true });
  assert.equal(again.ok, true);
  assert.equal(again.warOpened, null, "an existing war is reused");
  assert.equal(savedWorld().wars.length, 1, "still exactly one war");
  assert.equal(savedWorld().pendingUnitOrders.length, 1);
});

test("captureUnit refuses own/friendly sites, non-manoeuvre, ineffective and battlefield targets with plain messages and writes nothing", async () => {
  await reset();
  // An own key settlement: nothing is written and no war is considered.
  setStoredWorld(captureWorld({
    units: [ownInfantry],
    keySettlements: {
      "UK-LDN": [{ id: "key-london", name: "London", regionId: "UK-LDN", kind: "city", city: "London", lng: -0.12, lat: 51.5, population: 500000, administrative: true, ownerCode: "United Kingdom" }],
    },
    markers: [],
    regionOwnershipOverrides: { "UK-LDN": "United Kingdom" },
  }));
  const own = await captureUnit("uk-1", "key-london");
  assert.deepEqual(own, { ok: false, error: UNIT_MAP_ORDER_MESSAGES.ownSite });
  assert.equal(savedWorld().pendingUnitOrders ?? undefined, undefined);
  assert.equal(savedWorld().wars.length, 0);

  // A friendly power's site (an active alliance): no war may be opened against
  // an ally, even with confirm: true.
  setStoredWorld(captureWorld({
    agreements: [{ id: "ally-uk-fr", type: "alliance", status: "active", parties: ["United Kingdom", "France"] }],
  }));
  const friendly = await captureUnit("uk-1", "key-paris", { confirm: true });
  assert.deepEqual(friendly, { ok: false, error: UNIT_MAP_ORDER_MESSAGES.friendlySite });
  assert.equal(savedWorld().wars.length, 0, "no war is opened against an ally");
  assert.equal(savedWorld().pendingUnitOrders ?? undefined, undefined);

  // Combat ineffective (readiness 60 or lower): cannot capture even at war.
  setStoredWorld(captureWorld({
    units: [{ ...ownInfantry, id: "uk-weak", readiness: 50 }],
    wars: [activeWar],
  }));
  const weak = await captureUnit("uk-weak", "key-paris", { confirm: true });
  assert.deepEqual(weak, { ok: false, error: UNIT_MAP_ORDER_MESSAGES.combatIneffective });
  assert.equal(savedWorld().pendingUnitOrders ?? undefined, undefined);

  // Artillery is a support arm and cannot capture; a garrison cannot either
  // (the message names the classes that can).
  setStoredWorld(captureWorld({
    units: [{ ...ownInfantry, id: "uk-art", type: "artillery", maneuverClass: "artillery" }, ownInfantry],
    wars: [activeWar],
  }));
  const artillery = await captureUnit("uk-art", "key-paris", { confirm: true });
  assert.deepEqual(artillery, { ok: false, error: UNIT_MAP_ORDER_MESSAGES.notManeuver });
  const garrison = await captureUnit("uk-1", "key-paris", { confirm: true });
  assert.equal(garrison.ok, true, "the infantry formation can still capture");
  assert.equal(savedWorld().pendingUnitOrders.length, 1, "only the valid order was written");

  // A battlefield covering the target at issue: no capture order can start.
  setStoredWorld(captureWorld({
    wars: [activeWar],
    engagements: [{
      id: "eng-1",
      warId: "war-uk-fr",
      status: "active",
      contact: { lng: 2.35, lat: 48.85 },
      zoneRadiusKm: 60,
      sides: [{ owners: ["United Kingdom"] }, { owners: ["France"] }],
      members: [],
    }],
  }));
  const battlefield = await captureUnit("uk-1", "key-paris", { confirm: true });
  assert.deepEqual(battlefield, { ok: false, error: UNIT_MAP_ORDER_MESSAGES.battlefield });
  assert.equal(savedWorld().pendingUnitOrders ?? undefined, undefined, "the refused capture wrote nothing");

  // An uncapturable target (not a key settlement or capturable site).
  setStoredWorld(captureWorld({ wars: [activeWar] }));
  const unknown = await captureUnit("uk-1", "marker-nowhere", { confirm: true });
  assert.deepEqual(unknown, { ok: false, error: UNIT_MAP_ORDER_MESSAGES.notCapturable });
  assert.equal(savedWorld().pendingUnitOrders ?? undefined, undefined);

  // The card/banner hint is exported beside the controller actions.
  assert.equal(CAPTURE_TARGET_ERROR, "Click a hostile settlement or site");
  assert.equal(CAPTURE_TARGET_ERROR, UNIT_MAP_ORDER_MESSAGES.captureTargetError);
});

test("captureUnit writes an ordinary site's capture order at war and reports ORDER_NOT_SAVED when the world cannot be saved", async () => {
  await reset();
  setStoredWorld(captureWorld({ wars: [activeWar] }));

  // Already at war: an ordinary port is captured without a war dialog.
  const port = await captureUnit("uk-1", "marker-port-brest");
  assert.equal(port.ok, true);
  assert.equal(port.warOpened, null, "an existing war is reused");
  assert.equal(port.order.kind, "capture");
  assert.equal(port.order.id, "player-capture-uk-1");
  assert.equal(port.order.targetId, "marker-port-brest");
  assert.equal(port.order.targetKind, "site");
  assert.equal(port.order.targetOwner, "France");
  assert.equal(port.order.targetLabel, "Port of Brest");
  assert.equal(port.order.toLng, -4.48);
  assert.equal(port.order.toLat, 48.39);
  assert.equal(port.target.targetId, "marker-port-brest");
  assert.equal(port.target.targetKind, "site");
  assert.equal(port.target.siteKind, "port");
  assert.equal(port.unit.status, "moving");
  assert.equal(savedWorld().wars.length, 1, "no second war is opened");
  assert.equal(savedWorld().pendingUnitOrders.length, 1);
  assert.equal(savedWorld().pendingUnitOrders[0].kind, "capture");
  assert.equal(savedWorld().pendingUnitOrders[0].targetId, "marker-port-brest");
  assert.equal(getUnitOrder("uk-1").targetId, "marker-port-brest");
  assert.equal(getWorldSnapshot().pendingUnitOrders[0].targetId, "marker-port-brest");

  // A world write that fails is reported, and the controller keeps the last
  // good snapshot instead of pretending the new order was saved.
  failing.add("world");
  const failed = await captureUnit("uk-1", "key-paris", { confirm: true });
  assert.deepEqual(failed, { ok: false, error: ORDER_NOT_SAVED });
  assert.equal(getUnitOrder("uk-1").targetId, "marker-port-brest", "the adopted snapshot still holds the saved order");
  assert.equal(savedWorld().pendingUnitOrders[0].targetId, "marker-port-brest");
  failing.clear();

  // The refused save left nothing behind: the next save still works and is the
  // only order for the formation.
  const retried = await captureUnit("uk-1", "key-paris", { confirm: true });
  assert.equal(retried.ok, true);
  assert.equal(savedWorld().pendingUnitOrders.length, 1);
  assert.equal(savedWorld().pendingUnitOrders[0].targetId, "key-paris");
  assert.equal(retried.warOpened, null, "the war already active is reused");
});

// Last: it stops the controller's sync.
test("a placement left armed ends with the map", () => {
  setInteractionMode({ kind: "deploy", params: deployment });
  stopSync();
  assert.equal(getInteractionMode().kind, "idle");
});
