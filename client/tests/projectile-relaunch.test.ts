import assert from "node:assert/strict";

import { Projectile } from "../render/projectiles/Projectile";

// A mount's breath (client/game/plugins/mount) leaves the ridden creature's mouth, up where it
// flies, and goes in a straight line to the target instead of the launch angle's arc.
const projectile = new Projectile({
    projectileId: 393, sourceX: 0, sourceY: 0, sourceZ: -43, targetX: 1280, targetY: 0, targetGroundZ: 0,
    startCycle: 100, endCycle: 160, startPos: 0, sourceHeight: 43, endHeight: 31, slope: 16, plane: 0,
});
projectile.relaunchFrom(256, 0, 1100, { straight: true });
assert.deepEqual(projectile.getSource(), { x: 256, y: 0, z: -1100 });

projectile.trackTarget(100);
const points: { x: number; z: number }[] = [];
for (let cycle = 0; cycle < 50; cycle += 10) {
    projectile.advance(10);
    const { x, z } = projectile.getPosition();
    points.push({ x, z });
}
// Equal steps across drop equal heights: no rise first, no dive at the end.
const dropPerUnit = (points[1].z - points[0].z) / (points[1].x - points[0].x);
for (let i = 2; i < points.length; i++) {
    const step = (points[i].z - points[i - 1].z) / (points[i].x - points[i - 1].x);
    assert.ok(Math.abs(step - dropPerUnit) < 1e-6, `flies straight (step ${i}: ${step} vs ${dropPerUnit})`);
}
assert.ok(dropPerUnit > 0, "falls toward the target");

// Once it flies, nothing moves where it left from.
projectile.relaunchFrom(0, 0, 43);
assert.equal(projectile.getSource().x, 256);

console.log("Projectile relaunch test passed");
