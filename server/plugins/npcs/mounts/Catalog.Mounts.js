/**
 * The creatures ::mount can ride, built from the cache once: one per name, the first NPC of that
 * name the cache gives flight (Mounts.plugin.js says how), with its hover and flying animations,
 * its speed, and whether players can kill one to unlock it.
 */
/**
 * Dragons (dragon_ready) fly with dragon_flight_idle, the flight of the Dragon Slayer II dragons
 * that share their models (Green dragon 8073 ...). Elvarg's own flight is for her skeleton: on an
 * ordinary dragon its frames don't move the wings.
 */
const DRAGON_IDLE_SEQUENCE = "dragon_ready";
const DRAGON_FLIGHT_SEQUENCE = "dragon_flight_idle";
/** Creatures ridden though they can't fly: they hover with their idle animation and walk through the air. */
const RIDE_WITHOUT_FLIGHT = new Set(["vorkath", "vorki"]);
/** Animation names that mean the creature is in the air; ones that end or interrupt a flight don't. */
const FLYING_NAME = /fly|flying|flight|hover|glide|soar/i;
const NOT_FLYING_NAME = /death|attack|land|takeoff|launch|breath|crunch|disappear|reappear|lame/i;
/** The op a creature players can fight has; killing one unlocks riding it. */
const ATTACK_OP = "attack";
/**
 * Tiles a running tick covers by the creature's combat level (OSRS runs two): the first tier
 * whose minimum it reaches. Custom content: OSRS has no mounts.
 */
const SPEED_TIERS = [
  { minLevel: 300, tilesPerTick: 5 },  // Mithril, Rune, Adamant dragons, Galvek, Vorkath
  { minLevel: 200, tilesPerTick: 4 },  // Black, Steel dragons, the King Black Dragon
  { minLevel: 100, tilesPerTick: 3 },  // Blue, Red, Bronze, Iron dragons
  { minLevel: 0, tilesPerTick: 2 },    // baby and green dragons, birds, pets
];

/**
 * Name (normalised) -> { key, display, npcId, hover, fly, speed, level, killable }, built on first
 * use. `level` is the highest combat level any NPC of that name has (Vorkath's sleeping form is 0).
 */
let catalog = null;
/** The same entries by npcId (the panel's row ids). */
let byNpcId = null;

function normalise(text) {
  return String(text ?? "").toLowerCase().replace(/<[^>]*>/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

function flying(name) {
  return !!name && FLYING_NAME.test(name) && !NOT_FLYING_NAME.test(name);
}

/** How a creature flies, or null when the cache gives it no flight. */
function flightOf(type, seqName, dragonFlight) {
  if (RIDE_WITHOUT_FLIGHT.has(normalise(type.name))) {
    // Its walk must differ from its idle: Vorkath's sleeping form has one animation for both.
    if (type.idleSeqId < 0 || type.walkSeqId < 0 || type.walkSeqId === type.idleSeqId) return null;
    return { hover: type.idleSeqId, fly: type.walkSeqId };
  }
  const idle = type.idleSeqId >= 0 ? seqName(type.idleSeqId) : null;
  const walk = type.walkSeqId >= 0 ? seqName(type.walkSeqId) : null;
  if (idle === DRAGON_IDLE_SEQUENCE && dragonFlight >= 0) return { hover: dragonFlight, fly: dragonFlight };
  const fly = flying(walk) ? type.walkSeqId : flying(idle) ? type.idleSeqId : -1;
  if (fly < 0) return null;
  return { hover: flying(idle) ? type.idleSeqId : fly, fly };
}

/** Tiles a tick the creature flies, from its combat level. */
function speedOf(type) {
  const level = Math.max(0, type.combatLevel ?? 0);
  return SPEED_TIERS.find((tier) => level >= tier.minLevel).tilesPerTick;
}

function attackable(type) {
  return (type.actions ?? []).some((op) => normalise(op) === ATTACK_OP);
}

function build(core) {
  const { CacheDefinitions } = core;
  const seqName = (id) => { try { return CacheDefinitions.getSeqName(id); } catch { return null; } };
  const dragonFlight = CacheDefinitions.getSeqId(DRAGON_FLIGHT_SEQUENCE) ?? -1;
  const found = new Map();
  /** Names some NPC can be fought under: a creature is killable when any of its forms is. */
  const fought = new Set();
  const levels = new Map();
  const npcs = CacheDefinitions.getCounts().npcs;
  for (let npcId = 0; npcId < npcs; npcId++) {
    let type;
    try { type = CacheDefinitions.getNpc(npcId); } catch { continue; }
    const key = normalise(type?.name);
    if (!key || key === "null") continue;
    if (attackable(type)) fought.add(key);
    levels.set(key, Math.max(levels.get(key) ?? 0, type.combatLevel ?? 0));
    if (found.has(key) || !type.modelIds?.length) continue;
    const flight = flightOf(type, seqName, dragonFlight);
    if (flight) found.set(key, { key, display: type.name.replace(/<[^>]*>/g, ""), npcId, ...flight, speed: speedOf(type) });
  }
  for (const entry of found.values()) {
    entry.killable = fought.has(entry.key);
    entry.level = levels.get(entry.key) ?? 0;
  }
  return found;
}

function entries(core) {
  catalog ??= build(core);
  return catalog;
}

/** The creature with this name, or undefined. */
function byName(core, name) {
  return entries(core).get(normalise(name));
}

/** The creature whose panel row is this npc id, or undefined. */
function byId(core, npcId) {
  byNpcId ??= new Map([...entries(core).values()].map((entry) => [entry.npcId, entry]));
  return byNpcId.get(npcId);
}

/** The creatures a typed name means, among `candidates`: an exact name first, then names containing it. */
function find(core, text, candidates = [...entries(core).values()]) {
  const wanted = normalise(text);
  const exact = candidates.find((entry) => entry.key === wanted);
  return exact ? [exact] : candidates.filter((entry) => entry.key.includes(wanted));
}

module.exports = { normalise, flightOf, speedOf, entries, byName, byId, find, SPEED_TIERS };
