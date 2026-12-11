/**
 * Tells each player's client who rides what among the players it can see, so it draws their
 * creatures under them, flying at the same height, and aims at them up there. The rider's own
 * creature goes in Mounts.plugin.js's "mount" dataset instead.
 *
 * A viewer's list is sent only when it changes: someone in view mounts or lands, or a rider
 * comes into or goes out of view. With nobody riding, the tick costs nothing.
 */
const RIDERS_DATASET = "mount-riders";
/** One of a rider's creature's attacks, for the players who see them: [rider's index, animation]. */
const RIDER_ATTACK_DATASET = "mount-rider-attack";

/** Riding players: [npc id, hover animation, flying animation]. */
const riders = new Map();
/** What each viewer's client was last told ("" for nobody), for those told about anyone. */
const sent = new Map();

function startRiding(player, creature) {
  riders.set(player, [creature.npcId, creature.hover, creature.fly]);
}

function stopRiding(player) {
  riders.delete(player);
}

/** A player leaving the world: no longer a rider, nor a viewer to keep a list for. */
function forget(player) {
  riders.delete(player);
  sent.delete(player);
}

/** [index, npc, hover, fly] for each rider the viewer sees, flattened. */
function rowsFor(viewer) {
  const rows = [];
  for (const other of viewer.getLocalPlayers()) {
    const mount = riders.get(other);
    if (mount && other !== viewer) rows.push(other.getIndex(), ...mount);
  }
  return rows;
}

function send(viewer, key, rows) {
  try {
    viewer.getPacketSender().sendContentData("server", [{ key, rows }]);
  } catch {
    // A viewer disconnecting this tick.
  }
}

/** Each tick: the viewers whose riders in view changed hear the new list. */
function sync(players) {
  if (!riders.size && !sent.size) return;
  for (const viewer of players) {
    if (!viewer) continue;
    const rows = riders.size ? rowsFor(viewer) : [];
    const signature = rows.join(",");
    if (signature === (sent.get(viewer) ?? "")) continue;
    if (signature) sent.set(viewer, signature);
    else sent.delete(viewer);
    send(viewer, RIDERS_DATASET, rows);
  }
}

/** The rider's creature breathes on the screens of those who see it (the rider's own is told apart). */
function playAttack(player, seq) {
  for (const viewer of player.getLocalPlayers()) {
    if (viewer !== player && viewer.getLocalPlayers().includes(player)) {
      send(viewer, RIDER_ATTACK_DATASET, [player.getIndex(), seq]);
    }
  }
}

module.exports = { RIDERS_DATASET, RIDER_ATTACK_DATASET, startRiding, stopRiding, forget, sync, playAttack, _riders: riders, _sent: sent };
