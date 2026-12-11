import assert from "node:assert/strict";

import { readMountRiderAttack, readMountRiders } from "../game/plugins/mount/MountRiders";
import { Projectile } from "../render/projectiles/Projectile";

// The server's Mounts plugin sends the riders in view as [server id, npc, hover, fly] rows.
let riders = readMountRiders([7, 260, 100, 101, 9, 8031, -1, -1], new Map());
assert.deepEqual([...riders.keys()], [7, 9]);
assert.deepEqual(riders.get(7), { npcId: 260, hover: 100, fly: 101, attack: undefined });

// A rider's breath plays on their creature; it carries over a list that still has them on it.
readMountRiderAttack([7, 81], riders, 1000);
assert.deepEqual(riders.get(7)!.attack, { seqId: 81, startedAt: 1000 });
readMountRiderAttack([5, 81], riders, 1000);
riders = readMountRiders([7, 260, 100, 101], riders);
assert.deepEqual([...riders.keys()], [7], "a rider missing from the list has landed or gone");
assert.deepEqual(riders.get(7)!.attack, { seqId: 81, startedAt: 1000 });
riders = readMountRiders([7, 265, 100, 101], riders);
assert.equal(riders.get(7)!.attack, undefined, "a new mount starts still");
assert.equal(readMountRiders([-1, 260, 0, 0, 3, "x", 0, 0], new Map()).size, 0);

// What's launched at a rider lands up on them, and follows them as they rise and fall.
const projectile = new Projectile({
    projectileId: 393, sourceX: 0, sourceY: 0, sourceZ: -43, targetX: 1280, targetY: 0, targetGroundZ: 0,
    startCycle: 100, endCycle: 160, startPos: 0, sourceHeight: 43, endHeight: 31, slope: 16, plane: 0,
});
projectile.liftDestination(1000);
assert.equal(projectile.getTarget().z, -1031);
assert.equal(projectile.endHeight, 1031);
projectile.liftDestination(1000);
projectile.trackTarget(100);
projectile.advance(61);
assert.ok(Math.abs(projectile.getPosition().z - -1031) < 1e-6, `arrives up there (${projectile.getPosition().z})`);
projectile.liftDestination(1100);
assert.equal(projectile.getTarget().z, -1131, "from its launch height, not added up");
projectile.liftDestination(0);
assert.equal(projectile.getTarget().z, -31, "landed: back on the chest");

console.log("Mount riders and lifted projectiles passed");
