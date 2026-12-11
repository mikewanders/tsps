/**
 * Mounts: a player rides a flying creature, flying at a fixed height over everything (custom
 * content: OSRS has no mounts). The server turns on noclip and a sitting pose; the client's Mount
 * plugin (client/game/plugins/mount) draws the creature under the rider, hovering or flying with
 * its own animations, lifts both off the ground and raises the camera. Players who see a rider
 * hear what they ride (mounts/Riders.Mounts.js), so their clients draw it too, and two riders
 * fight in the air: what's launched at a rider flies up to them.
 *
 *   ::mount green dragon   ride a creature (its name; part of one works when only one matches)
 *   ::mount                get off ( ::dismount too)
 *   ::mounts               the Mounts panel in the Magic tab (also the Magic tab's "Mounts" option)
 *
 * A player rides a creature once they have killed one (only the kill's credit, the player the
 * drop goes to, counts): until then "You must conquer the beast before riding it." The Mounts
 * panel lists every creature they could unlock, green once unlocked and red until then, and
 * right-click "Mount" rides one. Admins ride everything without kills.
 *
 * A creature can be ridden when the cache gives it flight: an idle or walk animation named for
 * flying or hovering (birds, bats, gargoyles, Galvek in flight ...), or the dragon skeleton,
 * which flies with dragon_flight_idle (mounts/Catalog.Mounts.js). A few named creatures that
 * can't fly ride anyway, hovering with their idle and walking in the air.
 *
 * Mounted, the rider always runs, costs no run energy, and covers more tiles a tick the higher
 * the creature's combat level: a green dragon runs at two, Vorkath at five.
 *
 * Landing (::mount, ::dismount, the panel's Land, logging out) puts the rider on the nearest tile
 * they may stand on (mounts/Landing.Mounts.js): never shut in, in water, on members' land on a
 * free world, in an instance or in an area that refuses teleports, such as a boss lair or a
 * minigame. Landing in a PvP area asks first; logging out lands outside one when there's a spot
 * near enough; a server shutdown lands every rider the same way before it saves. Riding isn't
 * saved: a new login starts on foot. Unlocks are.
 *
 * Fighting (mounts/Attacks.Mounts.js): a dragon's rider attacks with its breath, picked in the
 * combat tab, which shows the dragon's attacks while riding (mounts/AttackPanel.Mounts.js). Melee
 * can't reach a rider, and a rider can't melee. Up there the rider can't touch the ground either:
 * objects, NPCs other than to attack them, ground items and shops are out of reach until they land.
 */
const Attacks = require("./mounts/Attacks.Mounts");
const AttackPanel = require("./mounts/AttackPanel.Mounts");
const Catalog = require("./mounts/Catalog.Mounts");
const Landing = require("./mounts/Landing.Mounts");
const Panel = require("./mounts/Panel.Mounts");
const Riders = require("./mounts/Riders.Mounts");

const MOUNT_ATTRIBUTE = "mounts:npc";
/** The creatures (normalised names) the player has killed and so may ride. */
const UNLOCKED_ATTRIBUTE = "mounts:unlocked";
/** The ::noclip flag (game/model/movement/Noclip.ts NOCLIP_ATTRIBUTE): collision is ignored while it is set. */
const NOCLIP_ATTRIBUTE = "admin:noclip";
/**
 * The client dataset the Mount plugin reads: [npc id, hover animation, flying animation, tiles a
 * tick], or [-1]. Sent at login too, which tells the client this world has mounts (its Magic tab
 * button's "Mounts" option).
 */
const MOUNT_DATASET = "mount";
/** The client dataset that plays one of the creature's attack animations: [sequence id]. */
const MOUNT_ATTACK_DATASET = "mount-attack";
/** WeaponInterfaceManager.assign's event: the weapon's panel just went into the combat tab. */
const COMBAT_TAB_EVENT = "combat:tab-assigned";
/** The rider's pose for standing, turning, walking and running: sitting, as in the games room. */
const RIDING_SEQUENCE = "human_sittingdown_ready";
const RENDER_ANIMATION_SLOTS = 7;
/** Logging out can't ask the rider to fly on: it looks this far, then lands them at the world spawn. */
const LOGOUT_LANDING_RADIUS = 128;
const USAGE = "Usage: ::mount <creature> to fly, ::mount to land, ::mounts to see your mounts.";
const LOCKED = "You must conquer the beast before riding it.";
/** How often (ticks) the players in view of a rider are told of it. */
const RIDER_SYNC_TICKS = 1;

let core;
let pluginApi;
/** AreaManager, to keep landings out of instances and areas that refuse teleports. */
let areas;
/** What mounting replaced, put back on dismount. */
const before = new WeakMap();
/** The rider's picks in the attack panel: { style, armed } (armed: a special's index, or -1). */
const picks = new WeakMap();

function isAdmin(player) {
  return core.PlayerRights.hasAdminRights(player);
}

function unlockedKeys(player) {
  return player.getAttribute(UNLOCKED_ATTRIBUTE) ?? [];
}

function hasUnlocked(player, creature) {
  return isAdmin(player) || unlockedKeys(player).includes(creature.key);
}

/** The creatures the player sees: those they could unlock by a kill, or all of them for an admin. */
function available(player) {
  const all = [...Catalog.entries(core).values()];
  return isAdmin(player) ? all : all.filter((creature) => creature.killable);
}

function refreshPanel(player) {
  Panel.refresh(player, available(player), (creature) => hasUnlocked(player, creature));
}

function findLanding(player, options) {
  return Landing.findLanding(core, areas, player, options);
}

function setRunning(player, running) {
  if (player.isRunningReturn() === running) return;
  player.setRunning(running);
  player.getPacketSender().sendRunStatus();
}

/** Flying costs the rider no run energy. */
function freeFlight(entity, amount) {
  return entity?.isPlayer?.() && riding(entity.getAsPlayer()) ? 0 : amount;
}

function sendMount(player, rows) {
  player.getPacketSender().sendContentData("server", [{ key: MOUNT_DATASET, rows }]);
}

function riding(player) {
  return player.getAttribute(MOUNT_ATTRIBUTE) != null;
}

function ridingPlayer(entity) {
  const player = entity?.isPlayer?.() ? entity.getAsPlayer?.() ?? entity : null;
  return player && riding(player) ? player : null;
}

function creatureOf(player) {
  const npcId = player.getAttribute(MOUNT_ATTRIBUTE);
  return npcId == null ? undefined : Catalog.byId(core, npcId);
}

function picksOf(player) {
  let chosen = picks.get(player);
  if (!chosen) picks.set(player, chosen = { style: 0, armed: -1 });
  return chosen;
}

/** The attack panel's view of the rider's creature, or null when it has no breath. */
function attackView(player) {
  const creature = creatureOf(player);
  const kit = Attacks.kitFor(creature);
  if (!kit) return null;
  const attacks = Attacks.attacksOf(kit);
  const { style, armed } = picksOf(player);
  return {
    title: `${creature.display}'s attacks`, attacks, style, armed, energy: player.getSpecialPercentage(),
    hasSpecials: attacks.some((attack) => attack.cost), range: Attacks.ATTACK_RANGE,
    maxHit: Attacks.maxHitOf(creature, attacks[style] ?? attacks[0]),
  };
}

/** The combat tab shows the creature's attacks while it has breath, else the weapon's. */
function showAttacks(player) {
  const view = attackView(player);
  if (view) {
    AttackPanel.open(player, view);
    return;
  }
  hideAttacks(player);
}

function hideAttacks(player, { quiet = false } = {}) {
  if (!AttackPanel.isShowing(player)) return;
  AttackPanel.close(player);
  if (!quiet) core.WeaponInterfaceManager.assign(player);
}

function refreshAttacks(player) {
  const view = attackView(player);
  if (view) AttackPanel.refresh(player, view);
}

/**
 * The attack the rider's next swing breathes: an armed special the energy pays for, else the
 * chosen style. `peek` looks without spending the special.
 */
function swing(player, { peek = false } = {}) {
  const creature = creatureOf(player);
  const kit = Attacks.kitFor(creature);
  if (!kit) return null;
  const attacks = Attacks.attacksOf(kit);
  const chosen = picksOf(player);
  let attack = attacks[chosen.style] ?? attacks[0];
  const special = attacks[chosen.armed];
  if (special && player.getSpecialPercentage() >= special.cost) {
    attack = special;
    if (!peek) {
      chosen.armed = -1;
      player.decrementSpecialPercentage(special.cost);
      core.CombatSpecial.updateBar(player);
      refreshAttacks(player);
    }
  }
  return { creature, attack, seq: Attacks.animationOf(kit, attack) };
}

function playMountAnimation(player, seq) {
  if (Number.isInteger(seq) && seq >= 0) {
    player.getPacketSender().sendContentData("server", [{ key: MOUNT_ATTACK_DATASET, rows: [seq] }]);
    Riders.playAttack(player, seq);
  }
}

/** A rider on a creature with breath attacks with it, whatever they hold. */
function resolveMountAttack(attacker) {
  const player = ridingPlayer(attacker);
  return player && Attacks.kitFor(creatureOf(player)) ? Attacks.method() : null;
}

/** Melee can't reach a rider, and a rider can't melee. */
function refuseMelee(event) {
  if (!Attacks.isMelee(event.method)) return;
  if (ridingPlayer(event.target)) {
    event.allow = false;
    event.message = Attacks.CANT_REACH_RIDER;
  } else if (ridingPlayer(event.attacker)) {
    event.allow = false;
    event.message = Attacks.CANT_REACH_FROM_MOUNT;
  }
}

/** A creature's own melee (a dragon's bite) misses a rider even when its attack also breathes. */
function missRiderWithMelee(event) {
  if (!ridingPlayer(event.target) || event.combatType !== core.CombatType.MELEE) return;
  event.damage.setDamage(0);
  event.accurate = false;
}

/** Up there the ground is out of reach: objects, NPCs (other than attacking them), items, shops. */
function outOfReach(event) {
  if (event.handled || !ridingPlayer(event.player)) return;
  event.handled = true;
  event.player.sendMessage(Attacks.CANT_REACH_FROM_MOUNT);
}

function noShopFromMount(event) {
  if (!ridingPlayer(event.player)) return;
  event.allow = false;
  event.player.sendMessage(Attacks.CANT_REACH_FROM_MOUNT);
}

/** A style picks the breath; a special arms (or disarms) the next attack. */
function clickAttack({ player, buttonId }) {
  if (!AttackPanel.isShowing(player)) return false;
  const slot = AttackPanel.slotOf(buttonId);
  const view = attackView(player);
  const attack = view?.attacks[slot];
  if (!attack) return true;
  const chosen = picksOf(player);
  if (!attack.cost) {
    chosen.style = slot;
  } else if (chosen.armed === slot) {
    chosen.armed = -1;
  } else if (player.getSpecialPercentage() < attack.cost) {
    player.sendMessage("You don't have enough special attack energy left.");
  } else {
    chosen.armed = slot;
  }
  refreshAttacks(player);
  return true;
}

function clickAttackLand({ player }) {
  land(player);
  return true;
}

/** Equipping, levelling or a bank deposit put the weapon's panel back: riding, the creature's goes over it. */
function keepAttacksShowing({ player }) {
  if (!player || !AttackPanel.isShowing(player)) return;
  const view = attackView(player);
  if (view) AttackPanel.open(player, view);
}

function mount(player, creature) {
  if (!hasUnlocked(player, creature)) {
    player.sendMessage(LOCKED);
    return;
  }
  if (!before.has(player)) {
    before.set(player, { noclip: player.getAttribute(NOCLIP_ATTRIBUTE), render: player.getRenderAnimations(),
      running: player.isRunningReturn() });
  }
  const pose = core.CacheDefinitions.getSeqId(RIDING_SEQUENCE);
  player.setAttribute(MOUNT_ATTRIBUTE, creature.npcId);
  player.setAttribute(NOCLIP_ATTRIBUTE, true);
  if (Number.isInteger(pose) && pose >= 0) player.setRenderAnimations(new Array(RENDER_ANIMATION_SLOTS).fill(pose));
  player.getUpdateFlag().flag(core.Flag.APPEARANCE);
  player.getMovementQueue().setRunStepsPerTick(creature.speed);
  setRunning(player, true);
  sendMount(player, [creature.npcId, creature.hover, creature.fly, creature.speed]);
  Riders.startRiding(player, creature);
  picks.set(player, { style: 0, armed: -1 });
  if (player.isSpecialActivated()) {
    player.setSpecialActivated(false);
    player.getPacketSender().sendSpecialAttackState(false);
  }
  showAttacks(player);
  player.sendMessage(`You climb onto the ${creature.display} and take off at ${creature.speed} tiles a tick. ::mount again to land.`);
}

/** ::mount / ::dismount / the panel's Land: land on the nearest safe tile, asking first when it's in a PvP area. */
function land(player) {
  if (!riding(player)) {
    player.sendMessage(USAGE);
    return;
  }
  const landing = findLanding(player);
  if (!landing) {
    player.sendMessage("There's nowhere safe to land near here. Fly a little further and try again.");
    return;
  }
  if (!Landing.inPvp(core, landing)) {
    dismount(player, landing);
    return;
  }
  const safer = findLanding(player, { outsidePvp: true });
  const options = ["Yes, land here.", () => landIfRiding(player, landing)];
  if (safer) options.push("Land at the nearest spot outside it.", () => landIfRiding(player, safer));
  options.push("No, stay in the air.", () => player.sendMessage("You stay in the air."));
  player.sendMessage("<col=ef1020>Warning: you would land in a PvP area, where other players can attack you.</col>");
  pluginApi.sendMultiChatboxPrompt(player, "Land in a PvP area?", ...options);
}

/** The PvP prompt's answer: the rider may have landed or remounted while it was open. */
function landIfRiding(player, landing) {
  if (riding(player)) dismount(player, landing);
}

/**
 * Logging out lands the rider: outside PvP when there's a spot near enough, else the nearest
 * safe tile, and over open sea the world spawn, so they never log in stuck or in water.
 */
function landOnLogout({ player }) {
  if (!riding(player)) return;
  const landing = findLanding(player, { outsidePvp: true }) ?? findLanding(player) ??
    findLanding(player, { radius: LOGOUT_LANDING_RADIUS }) ?? core.WorldDefinition.WORLD_SPAWN.clone();
  dismount(player, landing, { quiet: true });
}

/** After landing a leaving rider: they're no longer anyone's rider or viewer. */
function forgetRider({ player }) {
  Riders.forget(player);
}

/** A shutdown (a restart, the world config page's Apply) saves everyone without logging them out: land riders first. */
function landEveryone() {
  for (const player of core.World.getPlayers()) {
    if (player) landOnLogout({ player });
  }
}

function dismount(player, landing, { quiet = false } = {}) {
  const prior = before.get(player);
  before.delete(player);
  hideAttacks(player, { quiet });
  picks.delete(player);
  player.setAttribute(MOUNT_ATTRIBUTE, null);
  Riders.stopRiding(player);
  player.setAttribute(NOCLIP_ATTRIBUTE, prior?.noclip === true);
  player.setRenderAnimations(prior?.render ?? null);
  player.getUpdateFlag().flag(core.Flag.APPEARANCE);
  player.getMovementQueue().setRunStepsPerTick(null);
  // Logging out saves the run setting the rider had before mounting, without telling a closing client.
  const running = prior?.running ?? player.isRunningReturn();
  if (quiet) player.setRunning(running);
  else setRunning(player, running);
  const at = player.getLocation();
  if (landing && (landing.getX() !== at.getX() || landing.getY() !== at.getY() || landing.getZ() !== at.getZ())) {
    player.moveTo(landing);
  }
  if (quiet) return;
  sendMount(player, [-1]);
  player.sendMessage("You land and climb off.");
}

function mountCommand({ player, raw, parts }) {
  const name = raw.substring(parts[0].length).trim();
  if (!name || parts[0].toLowerCase() === "dismount") {
    land(player);
    return true;
  }
  const mounts = Catalog.find(core, name, available(player));
  if (mounts.length !== 1) {
    player.sendMessage(mounts.length === 0
      ? `You can't ride anything called "${name}". ::mounts shows what you can.`
      : `"${name}" matches ${mounts.length}: ${mounts.slice(0, 6).map((m) => m.display).join(", ")}${mounts.length > 6 ? ", ..." : ""}.`);
    return true;
  }
  mount(player, mounts[0]);
  return true;
}

function openPanel({ player }) {
  Panel.open(player, available(player), (creature) => hasUnlocked(player, creature));
  return true;
}

/** A row's "Mount" (its only op): ride that creature, or hear it's still locked. */
function clickRow({ player, slot }) {
  if (!Panel.isShowing(player)) return false;
  const creature = Catalog.byId(core, slot);
  if (!creature) return true;
  mount(player, creature);
  return true;
}

function clickBack({ player }) {
  Panel.close(player);
  return true;
}

function clickLand({ player }) {
  land(player);
  return true;
}

function syncRiders() {
  Riders.sync(core.World.getPlayers());
}

function startRiderSync() {
  const task = new core.Task(RIDER_SYNC_TICKS, "mounts-riders", false);
  task.execute = syncRiders;
  core.TaskManager.submit(task);
}

/** Tells the client this world has mounts, and that the player starts on foot. */
function announceMounts({ player }) {
  sendMount(player, [-1]);
}

/** A kill by the player with the credit (the drop's owner) unlocks riding that creature. */
function unlockOnKill({ killer, npc }) {
  const player = killer?.isPlayer?.() ? killer.getAsPlayer?.() ?? killer : null;
  if (!player || player.isPlayerBot?.()) return;
  // The form it died in (a transformed NPC's current one).
  const name = npc?.getCurrentDefinition?.()?.getName?.() ?? npc?.getDefinition?.()?.getName?.();
  const creature = Catalog.byName(core, name);
  if (!creature) return;
  const keys = unlockedKeys(player);
  if (keys.includes(creature.key)) return;
  player.setAttribute(UNLOCKED_ATTRIBUTE, [...keys, creature.key]);
  player.sendMessage(`<col=0dc10d>You have conquered the ${creature.display}. You can now ride one: ::mount ${creature.display.toLowerCase()}, or Mounts on the Magic tab.</col>`);
  refreshPanel(player);
}

function useApi(api) {
  pluginApi = api;
  core = api.core;
  areas = api.getAreaManager();
  Attacks.attach(core, { swing, playMountAnimation });
}

module.exports = {
  name: "Mounts",
  description: "Lets players ride a flying creature they have killed (admins any), from ::mount or the Mounts panel on the Magic tab, and fight with a dragon's breath from the combat tab; the client's Mount plugin draws it.",
  register(api) {
    useApi(api);
    api.persistAttribute(UNLOCKED_ATTRIBUTE, []);
    api.registerCustomInterface(Panel.buildInterface());
    api.registerCustomInterface(AttackPanel.buildInterface());
    api.registerCommand("mount", mountCommand, core.PlayerRights.NONE, "Fly on a creature you have killed (::mount <name>), or land (::mount)");
    api.registerCommand("dismount", mountCommand, core.PlayerRights.NONE, "Land and get off your mount");
    api.registerCommand("mounts", openPanel, core.PlayerRights.NONE, "Show your mounts in the Magic tab");
    api.onInterfaceActionButton(Panel.ROW_UIDS, clickRow);
    api.onInterfaceActionButton(Panel.BACK_UIDS, clickBack);
    api.onInterfaceActionButton(Panel.LAND_UIDS, clickLand);
    api.onInterfaceActionButton(AttackPanel.ROW_UIDS, clickAttack);
    api.onInterfaceActionButton(AttackPanel.LAND_UIDS, clickAttackLand);
    api.registerCombatMethodResolver({ resolve: resolveMountAttack, overridesWeapon: true });
    api.onCanAttack(refuseMelee);
    api.onCombatHitDamage(missRiderWithMelee);
    api.onBeforeObjectInteraction(outOfReach);
    api.onBeforeNpcInteraction(outOfReach);
    api.onGroundItemPickup(outOfReach);
    api.onItemOnObject(outOfReach, { before: true });
    api.onItemOnNpc(outOfReach);
    api.onCanShop(noShopFromMount);
    api.onCustomEvent(COMBAT_TAB_EVENT, keepAttacksShowing);
    api.onNpcDeath(unlockOnKill);
    api.onPlayerLogin(announceMounts);
    api.onPlayerLogout(landOnLogout);
    api.onPlayerLogout(forgetRider);
    api.onServerStartup(startRiderSync);
    api.onServerShutdown(landEveryone);
    api.registerRunEnergyDrainModifier(freeFlight);
  },
  _test: {
    findMounts: (text) => Catalog.find(core, text), mountCommand, normalise: Catalog.normalise, flightOf: Catalog.flightOf,
    findLanding, landOnLogout, landEveryone, speedOf: Catalog.speedOf, unlockOnKill, clickRow, UNLOCKED_ATTRIBUTE,
    swing, clickAttack, resolveMountAttack, refuseMelee, missRiderWithMelee, outOfReach, syncRiders, forgetRider,
  },
};
