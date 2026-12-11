// Run after `yarn build`: node --test tests/mounts.test.cjs
// ::mount <creature> finds a flying creature by name, turns on noclip and the riding pose, tells the client
// its flight, and ::mount puts it all back.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test, before } = require("node:test");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();

const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { CommandPacketListener } = require("../dist/net/packet/impl/CommandPacketListener");
const Mounts = require("../plugins/npcs/Mounts.plugin");

let Rights;

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  Rights = PluginManager.getCoreApi().PlayerRights;
  PluginManager.getCoreApi().RegionManager.init();
  Mounts.register(PluginManager.createApi("Mounts"));
});

function login(rights) {
  const player = new Player(null);
  player.setUsername("Rider");
  player.setRights(rights);
  const messages = [];
  const sent = [];
  const sender = new Proxy({}, {
    get: (_target, key) => (key === "sendContentData" ? (_source, datasets) => (sent.push(...datasets), sender) : () => sender),
  });
  player.getPacketSender = () => sender;
  player.sendMessage = (text) => messages.push(text);
  return Object.assign(player, { messages, sent });
}

const type = (player, text) => CommandPacketListener.execute(player, text);

test("::mount green dragon flies with the dragons' flight, noclip and the sitting pose, and ::mount lands", () => {
  const admin = login(Rights.ADMINISTRATOR);
  type(admin, "mount green dragon");
  assert.equal(admin.messages.at(-1), "You climb onto the Green dragon and take off at 2 tiles a tick. ::mount again to land.");
  const dragon = admin.getAttribute("mounts:npc");
  const C = PluginManager.getCoreApi().CacheDefinitions;
  const flight = C.getSeqId("dragon_flight_idle");
  assert.deepEqual(admin.sent.at(-1), { key: "mount", rows: [dragon, flight, flight, 2] });
  assert.equal(admin.getAttribute("admin:noclip"), true);
  assert.deepEqual(admin.getRenderAnimations(), new Array(7).fill(C.getSeqId("human_sittingdown_ready")));

  type(admin, "mount");
  assert.equal(admin.messages.at(-1), "You land and climb off.");
  assert.deepEqual(admin.sent.at(-1), { key: "mount", rows: [-1] });
  assert.equal(admin.getAttribute("admin:noclip"), false);
  assert.equal(admin.getRenderAnimations(), null);
});

test("birds hover with their own idle and fly with their walk; creatures that can't fly are refused", () => {
  const admin = login(Rights.ADMINISTRATOR);
  const C = PluginManager.getCoreApi().CacheDefinitions;
  type(admin, "mount gargoyle");
  const [, hover, fly] = admin.sent.at(-1).rows;
  assert.equal(C.getSeqName(fly), "gargoyle_fly");
  assert.equal(hover, fly, "a creature standing still on the ground hovers with its flight instead");
  type(admin, "mount cow");
  assert.equal(admin.messages.at(-1), 'You can\'t ride anything called "cow". ::mounts shows what you can.');
  type(admin, "mount dragon");
  assert.match(admin.messages.at(-1), /^"dragon" matches \d+: /);
});

test("a player rides only what they have killed; the kill's credit unlocks it, and admins need no kills", () => {
  const C = PluginManager.getCoreApi().CacheDefinitions;
  const player = login(Rights.NONE);
  placeAt(player, 3222, 3218);
  type(player, "mount green dragon");
  assert.equal(player.messages.at(-1), "You must conquer the beast before riding it.");
  assert.equal(player.getAttribute("mounts:npc") ?? null, null);

  const greenDragon = (id) => ({ getId: () => id, getCurrentDefinition: () => ({ getName: () => C.getNpc(id).name }) });
  const helper = login(Rights.NONE);
  Mounts._test.unlockOnKill({ killer: helper, npc: greenDragon(260), damagers: [helper, player] });
  assert.deepEqual(player.getAttribute(Mounts._test.UNLOCKED_ATTRIBUTE) ?? [], [], "helping isn't the kill");
  Mounts._test.unlockOnKill({ killer: player, npc: greenDragon(261) });
  assert.match(player.messages.at(-1), /You have conquered the Green dragon/);
  assert.deepEqual(player.getAttribute(Mounts._test.UNLOCKED_ATTRIBUTE), ["green dragon"]);
  Mounts._test.unlockOnKill({ killer: player, npc: greenDragon(262) });
  assert.deepEqual(player.getAttribute(Mounts._test.UNLOCKED_ATTRIBUTE), ["green dragon"], "a second kill adds nothing");

  type(player, "mount green dragon");
  assert.match(player.messages.at(-1), /^You climb onto the Green dragon/);
  type(player, "mount");
  type(player, "mount black dragon");
  assert.equal(player.messages.at(-1), "You must conquer the beast before riding it.");
  type(player, "mount vorki");
  assert.match(player.messages.at(-1), /can't ride anything called "vorki"/, "a pet can't be killed, so it isn't offered");

  const admin = login(Rights.ADMINISTRATOR);
  type(admin, "mount vorki");
  assert.match(admin.messages.at(-1), /^You climb onto the Vorki/);
});

test("the Mounts panel lists what the player could unlock, green when unlocked, and Mount rides one", () => {
  const player = login(Rights.NONE);
  player.setAttribute(Mounts._test.UNLOCKED_ATTRIBUTE, ["green dragon"]);
  const strings = [];
  const sender = player.getPacketSender();
  player.getPacketSender = () => new Proxy(sender, {
    get: (target, key) => key === "sendString" ? (text, id) => (strings.push([id, text]), target) : target[key],
  });
  player.getSpellbook = () => ({ getInterfaceId: () => 218 });
  type(player, "mounts");
  const data = strings.find(([, text]) => text.startsWith("["));
  const rows = JSON.parse(data[1]);
  const green = rows.find((row) => row.name === "Green dragon");
  const black = rows.find((row) => row.name === "Black dragon");
  assert.equal(green.panel.label, "<col=00ff00>Green dragon</col>");
  assert.equal(black.panel.label, "<col=ff0000>Black dragon</col>");
  assert.ok(!rows.some((row) => row.name === "Vorki"), "pets can't be unlocked, so a player isn't shown them");
  assert.ok(strings.some(([, text]) => /^Unlocked: 1 of \d+$/.test(text)));

  placeAt(player, 3222, 3218);
  Mounts._test.clickRow({ player, slot: black.id, opId: 1 });
  assert.equal(player.messages.at(-1), "You must conquer the beast before riding it.");
  Mounts._test.clickRow({ player, slot: green.id, opId: 1 });
  assert.match(player.messages.at(-1), /^You climb onto the Green dragon/);
});

test("Vorkath can't fly but is ridden anyway: it hovers with its idle and walks through the air", () => {
  const admin = login(Rights.ADMINISTRATOR);
  const C = PluginManager.getCoreApi().CacheDefinitions;
  type(admin, "mount vorkath");
  const [npcId, hover, fly] = admin.sent.at(-1).rows;
  assert.equal(C.getNpc(npcId).name, "Vorkath");
  assert.equal(C.getSeqName(hover), "ds2_vorkath_idle");
  assert.equal(C.getSeqName(fly), "ds2_vorkath_walk");
});

const { RegionManager, Location, Wilderness } = PluginManager.getCoreApi();

function placeAt(player, x, y, z = 0) {
  player.setLocation(new Location(x, y, z));
}

/** The first tile in a box that a test needs (water, open ground ...). */
function findTile(minX, minY, maxX, maxY, wanted) {
  for (let x = minX; x <= maxX; x++) for (let y = minY; y <= maxY; y++) if (wanted(new Location(x, y, 0))) return new Location(x, y, 0);
  throw new Error("no such tile in the box");
}

test("landing over the River Lum puts the rider on the nearest dry, open tile", () => {
  const admin = login(Rights.ADMINISTRATOR);
  const water = findTile(3236, 3220, 3250, 3260, (tile) => RegionManager.isWater(tile));
  placeAt(admin, water.getX(), water.getY());
  type(admin, "mount green dragon");
  type(admin, "mount");
  assert.equal(admin.messages.at(-1), "You land and climb off.");
  const landed = admin.getLocation();
  assert.ok(!RegionManager.isWater(landed) && !RegionManager.blocked(landed, null), `landed on ${landed}`);
  assert.ok(Math.max(Math.abs(landed.getX() - water.getX()), Math.abs(landed.getY() - water.getY())) <= 32);
  assert.equal(admin.getAttribute("mounts:npc"), null);
});

test("landing in the Wilderness warns and waits; logging out there lands outside it", () => {
  const admin = login(Rights.ADMINISTRATOR);
  const wild = findTile(3080, 3528, 3120, 3540, (tile) => Wilderness.isInLocation(tile) &&
    !RegionManager.blocked(tile, null) && !RegionManager.isWater(tile));
  placeAt(admin, wild.getX(), wild.getY());
  type(admin, "mount green dragon");
  type(admin, "mount");
  assert.match(admin.messages.at(-1), /Warning: you would land in a PvP area/);
  assert.notEqual(admin.getAttribute("mounts:npc"), null, "still flying until they answer");

  Mounts._test.landOnLogout({ player: admin });
  assert.equal(admin.getAttribute("mounts:npc"), null);
  assert.equal(Wilderness.isInLocation(admin.getLocation()), false, `landed on ${admin.getLocation()}`);
  assert.equal(admin.getAttribute("admin:noclip"), false);
});

test("higher-level creatures fly more tiles a tick; flying always runs and costs no run energy", () => {
  const C = PluginManager.getCoreApi().CacheDefinitions;
  const speed = (name) => Mounts._test.findMounts(name)[0].speed;
  assert.equal(speed("green dragon"), 2);
  assert.equal(speed("red dragon"), 3);
  assert.equal(speed("black dragon"), 4);
  assert.equal(speed("vorkath"), 5);

  const admin = login(Rights.ADMINISTRATOR);
  placeAt(admin, 3222, 3218);
  admin.setRunning(false);
  admin.setRunEnergyUnits(0);
  type(admin, "mount black dragon");
  assert.equal(admin.isRunningReturn(), true, "mounting starts the run");
  const queue = admin.getMovementQueue();
  assert.equal(queue.getRunStepsPerTick(), 4);
  queue.addSteps(new Location(3232, 3218, 0));
  queue.process();
  assert.equal(admin.getLocation().getX(), 3226, "a black dragon covers 4 tiles in one tick");
  assert.equal(admin.getRunEnergyUnits(), 0);
  assert.equal(admin.isRunningReturn(), true, "an empty run bar doesn't stop a free run");

  type(admin, "mount");
  assert.equal(queue.getRunStepsPerTick(), 2);
  assert.equal(admin.isRunningReturn(), false, "landing puts the run setting back");
  void C;
});

test("a rider never lands inside an area that refuses teleports (a boss lair, a minigame): they land outside it", () => {
  const { Area, Boundary } = PluginManager.getCoreApi();
  // A walled-off arena around Lumbridge's courtyard that, like a boss lair, refuses teleports.
  const arena = new (class extends Area {
    constructor() { super([new Boundary(3210, 3235, 3210, 3235, 0)]); }
    canTeleport(player) { player.sendMessage("You can't teleport from here."); return false; }
  })();
  const api = PluginManager.createApi("Mounts test arena");
  api.registerArea(arena);
  try {
    const admin = login(Rights.ADMINISTRATOR);
    placeAt(admin, 3222, 3222);
    type(admin, "mount green dragon");
    type(admin, "mount");
    assert.equal(admin.messages.at(-1), "You land and climb off.");
    assert.ok(!admin.messages.includes("You can't teleport from here."), "the area is asked quietly");
    const landed = admin.getLocation();
    const inside = landed.getX() >= 3210 && landed.getX() <= 3235 && landed.getY() >= 3210 && landed.getY() <= 3235;
    assert.ok(!inside, `landed outside the arena, at ${landed}`);
  } finally {
    const list = PluginManager.getCoreApi().AreaManager?.areas ?? require("../dist/game/model/areas/AreaManager").AreaManager.areas;
    list.splice(list.indexOf(arena), 1);
  }
});

test("a server shutdown lands every rider before it saves them", () => {
  const { World } = PluginManager.getCoreApi();
  const admin = login(Rights.ADMINISTRATOR);
  const water = findTile(3236, 3220, 3250, 3260, (tile) => RegionManager.isWater(tile));
  placeAt(admin, water.getX(), water.getY());
  type(admin, "mount green dragon");
  const players = World.getPlayers;
  World.getPlayers = () => [admin];
  try {
    Mounts._test.landEveryone();
  } finally {
    World.getPlayers = players;
  }
  assert.equal(admin.getAttribute("mounts:npc"), null);
  assert.ok(!RegionManager.isWater(admin.getLocation()), "saved on dry land");
});

// Fighting from the air (mounts/Attacks.Mounts.js, mounts/AttackPanel.Mounts.js).
function spyTabs(player) {
  const tabs = [];
  const strings = [];
  const sender = player.getPacketSender();
  player.getPacketSender = () => new Proxy(sender, {
    get: (target, key) => key === "sendTabInterface" ? (tab, group) => (tabs.push([tab, group]), target)
      : key === "sendSubInterface" ? (uid, group) => (tabs.push([uid, group]), target)
      : key === "sendString" ? (text, id) => (strings.push([id, text]), target) : target[key],
  });
  return { tabs, strings };
}

const AttackPanel = require("../plugins/npcs/mounts/AttackPanel.Mounts.js");
const rowButton = (slot) => AttackPanel.ROW_UIDS[slot];

/** The attack panel's row texts, as last sent: the label of each filled row. */
function panelRows(strings) {
  const latest = new Map(strings);
  const labels = [];
  for (let slot = 0; ; slot++) {
    const text = latest.get(AttackPanel.uid(AttackPanel.COMPONENT.ROW_TEXT_START + slot));
    if (!text) return labels;
    labels.push(text);
  }
}

test("a dragon's rider attacks with its breath from the combat tab; landing gives the weapon's tab back", () => {
  const admin = login(Rights.ADMINISTRATOR);
  const { tabs, strings } = spyTabs(admin);
  assert.equal(Mounts._test.resolveMountAttack(admin), null, "on foot the weapon decides");
  type(admin, "mount green dragon");
  assert.deepEqual(tabs.at(-1), [AttackPanel.COMBAT_TAB_UID, 30141], "mounted in the combat tab's pane, not via tab 0 (always 593)");
  const method = Mounts._test.resolveMountAttack(admin);
  assert.ok(method, "the breath replaces the weapon");
  assert.equal(method.attackDistance(admin), 6);
  assert.equal(method.type(), PluginManager.getCoreApi().CombatType.MAGIC);
  assert.deepEqual(panelRows(strings), ["<col=ffff00>> Dragonfire</col>"]);
  // Plain rows: the client's search runtime drives one list at a time, and that is the Mounts panel's.
  assert.equal(AttackPanel.buildInterface().list, undefined);
  assert.equal(AttackPanel.buildInterface().overlay, true);
  // 8 + a tenth of the highest green dragon's level (88).
  assert.ok(strings.some(([, text]) => text === "Max hit 16 - reach 6 tiles"));

  const C = PluginManager.getCoreApi().CacheDefinitions;
  const swing = Mounts._test.swing(admin);
  assert.equal(swing.attack.name, "Dragonfire");
  assert.equal(C.getSeqName(swing.seq), "dragon_flight_firebreath");

  type(admin, "mount");
  assert.notEqual(tabs.at(-1)[1], 30141, "the weapon's panel is back");
  assert.equal(Mounts._test.resolveMountAttack(admin), null);
});

test("Vorkath's specials arm the next breath for their energy and go once", () => {
  const admin = login(Rights.ADMINISTRATOR);
  const { strings } = spyTabs(admin);
  type(admin, "mount vorkath");
  assert.deepEqual(panelRows(strings), ["<col=ffff00>> Dragonfire</col>", "<col=ff981f>Venom breath</col>",
    "<col=00ffff>Ice breath (50%)</col>", "<col=00ffff>Firebomb (50%)</col>"]);

  Mounts._test.clickAttack({ player: admin, buttonId: rowButton(1) });
  assert.equal(Mounts._test.swing(admin, { peek: true }).attack.name, "Venom breath");

  admin.setSpecialPercentage(100);
  Mounts._test.clickAttack({ player: admin, buttonId: rowButton(3) });
  assert.equal(panelRows(strings)[3], "<col=00ff00>> Firebomb (50%)</col>");
  assert.equal(Mounts._test.swing(admin).attack.name, "Firebomb");
  assert.equal(admin.getSpecialPercentage(), 50);
  assert.equal(Mounts._test.swing(admin).attack.name, "Venom breath", "a special goes once");

  admin.setSpecialPercentage(20);
  Mounts._test.clickAttack({ player: admin, buttonId: rowButton(2) });
  assert.equal(admin.messages.at(-1), "You don't have enough special attack energy left.");
  assert.equal(Mounts._test.swing(admin).attack.name, "Venom breath");
});

test("melee can't reach a rider and a rider can't melee; a creature's bite misses them", () => {
  const { CombatFactory, CombatType } = PluginManager.getCoreApi();
  const rider = login(Rights.ADMINISTRATOR);
  const walker = login(Rights.ADMINISTRATOR);
  type(rider, "mount green dragon");

  const atRider = { attacker: walker, target: rider, method: CombatFactory.MELEE_COMBAT, allow: null };
  Mounts._test.refuseMelee(atRider);
  assert.equal(atRider.allow, false);
  assert.equal(atRider.message, "They're flying too high for you to reach.");

  const ranged = { attacker: walker, target: rider, method: CombatFactory.RANGED_COMBAT, allow: null };
  Mounts._test.refuseMelee(ranged);
  assert.equal(ranged.allow, null, "ranged and magic still reach");

  type(rider, "mount");
  type(rider, "mount crow");
  const fromBird = { attacker: rider, target: walker, method: CombatFactory.MELEE_COMBAT, allow: null };
  Mounts._test.refuseMelee(fromBird);
  assert.equal(fromBird.allow, false);
  assert.equal(fromBird.message, "You can't reach that from up here.");

  let damage = 12;
  const bite = { attacker: walker, target: rider, combatType: CombatType.MELEE, accurate: true,
    damage: { setDamage: (value) => { damage = value; } } };
  Mounts._test.missRiderWithMelee(bite);
  assert.equal(damage, 0);
  assert.equal(bite.accurate, false);
});

test("up there the ground is out of reach until the rider lands", () => {
  const rider = login(Rights.ADMINISTRATOR);
  const tree = { player: rider, handled: false };
  Mounts._test.outOfReach(tree);
  assert.equal(tree.handled, false, "on foot nothing changes");
  type(rider, "mount green dragon");
  Mounts._test.outOfReach(tree);
  assert.equal(tree.handled, true);
  assert.equal(rider.messages.at(-1), "You can't reach that from up here.");
});

test("players in view of a rider hear what they ride, once, and hear again when they land or leave view", () => {
  const Riders = require("../plugins/npcs/mounts/Riders.Mounts");
  const rider = login(Rights.ADMINISTRATOR);
  const watcher = login(Rights.NONE);
  const away = login(Rights.NONE);
  rider.getIndex = () => 7;
  watcher.getIndex = () => 8;
  away.getIndex = () => 9;
  const inView = { rider: [watcher], watcher: [rider], away: [] };
  rider.getLocalPlayers = () => inView.rider;
  watcher.getLocalPlayers = () => inView.watcher;
  away.getLocalPlayers = () => inView.away;
  const told = (player) => player.sent.filter((dataset) => dataset.key === Riders.RIDERS_DATASET);
  const everyone = [rider, watcher, away];

  type(rider, "mount green dragon");
  const [dragon, hover, fly] = rider.sent.findLast((dataset) => dataset.key === "mount").rows;
  Riders.sync(everyone);
  assert.deepEqual(told(watcher).at(-1).rows, [7, dragon, hover, fly]);
  assert.equal(told(rider).length, 0, "the rider's own creature comes in the mount dataset");
  assert.equal(told(away).length, 0);

  Riders.sync(everyone);
  assert.equal(told(watcher).length, 1, "nothing changed, nothing sent");

  Riders.playAttack(rider, 1234);
  assert.deepEqual(watcher.sent.at(-1), { key: Riders.RIDER_ATTACK_DATASET, rows: [7, 1234] });

  inView.watcher = [];
  inView.rider = [];
  Riders.sync(everyone);
  assert.deepEqual(told(watcher).at(-1).rows, [], "out of view: forgotten");

  inView.watcher = [rider];
  inView.rider = [watcher];
  Riders.sync(everyone);
  assert.equal(told(watcher).at(-1).rows.length, 4, "back in view");

  type(rider, "mount");
  Riders.sync(everyone);
  assert.deepEqual(told(watcher).at(-1).rows, [], "landed");

  type(rider, "mount green dragon");
  Riders.sync(everyone);
  Mounts._test.landOnLogout({ player: rider });
  Mounts._test.forgetRider({ player: rider });
  Mounts._test.forgetRider({ player: watcher });
  assert.equal(Riders._riders.has(rider), false);
  assert.equal(Riders._sent.has(watcher), false);
});
