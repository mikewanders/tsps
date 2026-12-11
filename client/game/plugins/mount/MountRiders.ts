/** Another player in view who rides (the server's Mounts plugin, mounts/Riders.Mounts.js). */
export type MountRider = {
    npcId: number;
    /** Its animations while still and while moving (-1: the NPC's own idle and walk). */
    hover: number;
    fly: number;
    /** The attack its creature plays once, from when (performance.now()). */
    attack?: { seqId: number; startedAt: number };
};

/**
 * The "mount-riders" dataset: [server id, npc, hover, fly] per rider, flattened; all the riders
 * in view, so anyone missing has landed or gone. An attack a rider was playing carries over.
 */
export function readMountRiders(rows: readonly unknown[], previous: ReadonlyMap<number, MountRider>): Map<number, MountRider> {
    const riders = new Map<number, MountRider>();
    const values = rows.map(Number);
    for (let i = 0; i + 3 < values.length; i += 4) {
        const [serverId, npcId, hover, fly] = values.slice(i, i + 4);
        if (!Number.isInteger(serverId) || serverId < 0 || !Number.isInteger(npcId) || npcId < 0) continue;
        const known = previous.get(serverId);
        riders.set(serverId, {
            npcId,
            hover: Number.isInteger(hover) ? hover : -1,
            fly: Number.isInteger(fly) ? fly : -1,
            attack: known?.npcId === npcId ? known.attack : undefined,
        });
    }
    return riders;
}

/** The "mount-rider-attack" dataset: [server id, animation], played once on that rider's creature. */
export function readMountRiderAttack(rows: readonly unknown[], riders: Map<number, MountRider>, now: number): void {
    const [serverId, seqId] = rows.map(Number);
    const rider = riders.get(serverId);
    if (rider && Number.isInteger(seqId) && seqId >= 0) rider.attack = { seqId, startedAt: now };
}
