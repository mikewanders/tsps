/**
 * Where a rider lands (::mount, ::dismount, logging out): the nearest tile they may stand on,
 * walk away from and be in. Not blocked or water; not the members' map on a free world; not an
 * instance; not inside an area that refuses teleports (a boss lair, a minigame, a quest's locked
 * scene: the places a rider could only reach by flying in); and opening onto ROOM_TILES tiles on
 * foot, so never between trees, on a tiny island or in a sealed room. PvP ground is allowed: the
 * plugin asks the rider first.
 */
/** How far from the rider landing looks for a tile (tiles, each way). */
const LANDING_RADIUS = 32;
/** A landing tile must open onto at least this many tiles on foot, or the rider would be shut in. */
const ROOM_TILES = 150;
/** ...counted within this many tiles of it. */
const ROOM_RADIUS = 24;
/** The Wilderness level an ordinary teleport may reach, as a spell's (TeleportHandler.checkReqs). */
const TELEPORT_WILDERNESS_LEVEL = 20;

function tileKey(x, y) {
  return x * 16384 + y;
}

/** Ground where players can attack each other (the Wilderness, PvP worlds), safe spots aside. */
function inPvp(core, tile) {
  return core.Wilderness.isInLocation(tile);
}

/**
 * Whether an area keeps the rider out: it is an instance, or it refuses a teleport from inside it.
 * Areas tell a player why they refuse, so they are asked with messages muted, once each search.
 */
function areaRefuses(search, area, tile) {
  if (search.areas.has(area)) return search.areas.get(area);
  const { core, player } = search;
  let refuses = !!(core.PrivateArea && area instanceof core.PrivateArea);
  if (!refuses && typeof area.canTeleport === "function") {
    const muted = new Proxy(player, {
      get: (target, key) => (key === "sendMessage" ? () => {} : Reflect.get(target, key)),
    });
    try {
      refuses = area.canTeleport(muted, TELEPORT_WILDERNESS_LEVEL, tile) === false;
    } catch {
      refuses = true;
    }
  }
  search.areas.set(area, refuses);
  return refuses;
}

/** A tile the rider may stand on and be in. */
function standable(search, x, y, z) {
  const { core, areaManager } = search;
  const { RegionManager, Location, WorldDefinition } = core;
  if (!RegionManager.getRegion(x, y)) return false;
  const tile = new Location(x, y, z);
  if (RegionManager.blocked(tile, null) || RegionManager.isWater(tile)) return false;
  if (!WorldDefinition.isMembersWorld() && WorldDefinition.isMembersArea(x, y)) return false;
  const area = areaManager?.get(tile);
  // PvP ground's own rules (deep Wilderness refuses teleports) don't keep a rider out: they're warned instead.
  return !area || inPvp(core, tile) || !areaRefuses(search, area, tile);
}

/**
 * Whether the rider could walk away from a tile: on foot it reaches ROOM_TILES standable tiles.
 * Tiles found shut in are added to `search.shut`, so the search doesn't flood the same pocket twice.
 */
function roomy(search, x, y, z) {
  const seen = new Set([tileKey(x, y)]);
  const queue = [[x, y]];
  for (let i = 0; i < queue.length; i++) {
    const [cx, cy] = queue[i];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy, key = tileKey(nx, ny);
      if (seen.has(key) || Math.abs(nx - x) > ROOM_RADIUS || Math.abs(ny - y) > ROOM_RADIUS) continue;
      if (!search.core.RegionManager.canMove(cx, cy, nx, ny, z, 1, 1, null) || !standable(search, nx, ny, z)) continue;
      seen.add(key);
      if (seen.size >= ROOM_TILES) return true;
      queue.push([nx, ny]);
    }
  }
  for (const key of seen) search.shut.add(key);
  return false;
}

/**
 * The nearest tile to land on (a Location), or null: rings outwards from the rider, the closest
 * standable tile that isn't shut in. `outsidePvp` skips tiles where players can be attacked.
 */
function findLanding(core, areaManager, player, { outsidePvp = false, radius = LANDING_RADIUS } = {}) {
  const at = player.getLocation();
  const x0 = at.getX(), y0 = at.getY(), z = at.getZ();
  const search = { core, areaManager, player, shut: new Set(), areas: new Map() };
  for (let r = 0; r <= radius; r++) {
    const ring = [];
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) === r) ring.push([x0 + dx, y0 + dy]);
      }
    }
    ring.sort((a, b) => Math.hypot(a[0] - x0, a[1] - y0) - Math.hypot(b[0] - x0, b[1] - y0));
    for (const [x, y] of ring) {
      if (search.shut.has(tileKey(x, y)) || !standable(search, x, y, z)) continue;
      const tile = new core.Location(x, y, z);
      if (outsidePvp && inPvp(core, tile)) continue;
      if (roomy(search, x, y, z)) return tile;
    }
  }
  return null;
}

module.exports = { findLanding, inPvp };
