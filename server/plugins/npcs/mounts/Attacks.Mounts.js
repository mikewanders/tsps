/**
 * What a ridden dragon fights with. Custom content (OSRS has no mounts): the breaths, their
 * projectiles and animations are the creatures' own from the cache, the numbers are ours.
 *
 * A dragon's rider fights with its breath, whatever weapon they hold: a magic attack that reaches
 * 6 tiles (the rider flies closer to anything further away), rolls the rider's Magic against the
 * target's Magic defence and gives Magic and Hitpoints experience. Its max hit grows with the
 * dragon's combat level. Each dragon has the breaths of its kind: every one breathes fire, the
 * King Black Dragon his four, and Vorkath has special attacks paid for with special attack energy.
 *
 * Up there the rider is out of reach of melee: a melee attack on a rider is refused, and a
 * creature that also has breath or spells can still hit them with those, never with its melee.
 * A rider whose creature has no breath fights with their own ranged or magic, never melee.
 */
const ATTACK_RANGE = 6;
const ATTACK_SPEED = 5;
/** Max hit by the dragon's combat level: 8 + level / 10, at most 50 (a green dragon 16, Vorkath 50). */
const BASE_MAX_HIT = 8;
const LEVELS_PER_DAMAGE = 10;
const MAX_HIT_CAP = 50;
/** An anti-dragon shield or dragonfire shield on a player target cuts fire breaths to a third. */
const PROTECTED_SHARE = 1 / 3;
/** Experience per damage, as a combat spell gives Magic, and Hitpoints' third. */
const MAGIC_XP_PER_DAMAGE = 2;
const HITPOINTS_XP_PER_DAMAGE = 4 / 3;
/**
 * Sent as from the rider's hands to the target's chest, on the ground. Clients that draw the rider's
 * creature (theirs, and those in view, Riders.Mounts.js) move it to the creature's mouth, up where
 * it flies, and up to a target that also rides (client/game/plugins/mount/MountPlugin.ts).
 */
const BREATH_START_HEIGHT = 43;
const BREATH_END_HEIGHT = 31;
const BREATH_DELAY = 30;
const BREATH_CYCLES_PER_TILE = 8;
const FREEZE_TICKS = 8;
const POISON_SEVERITY = 40;
const VENOM_SEVERITY = 6;
const VENOM_ORB = 2;
const SHOCK_DRAIN = 2;
const CANT_REACH_RIDER = "They're flying too high for you to reach.";
const CANT_REACH_FROM_MOUNT = "You can't reach that from up here.";

/**
 * The breaths. `seq` is the animation the creature plays (by kind, below), `projectile` and
 * `impact` the cache's, `fire` whether a dragon shield blocks it, `effect` what else it does.
 */
const BREATHS = {
  dragonfire: { name: "Dragonfire", projectile: 393, impact: 1, fire: true },
  ice: { name: "Ice breath", projectile: 395, impact: 369, effect: "freeze" },
  poison: { name: "Poison breath", projectile: 394, effect: "poison" },
  shock: { name: "Shock breath", projectile: 396, effect: "shock" },
  venom: { name: "Venom breath", projectile: 1470, impact: 1472, effect: "venom" },
  firebomb: { name: "Firebomb", projectile: 1481, impact: 1466, fire: true, damage: 1.5, accuracy: 1.25 },
  frostbite: { name: "Frost breath", projectile: 395, impact: 369, fire: true, effect: "freeze" },
};

/**
 * Who breathes what. `styles` are picked like a weapon's attack styles; `specials` cost special
 * attack energy and go once. `seq`/`seqs` are the creature's own attack animations (cache names).
 */
const KITS = {
  vorkath: {
    styles: ["dragonfire", "venom"],
    specials: [{ breath: "ice", cost: 50 }, { breath: "firebomb", cost: 50 }],
    seqs: { firebomb: 7960 }, // ds2_vorkath high lob, the fireball
    seq: 7952, // ds2_vorkath breath
  },
  "king black dragon": { styles: ["dragonfire", "poison", "ice", "shock"], seq: "dragon_flight_firebreath" },
  "frost dragon": { styles: ["frostbite", "dragonfire"], seq: "dragon_flight_firebreath" },
  galvek: { styles: ["dragonfire"], seq: "galvek_flight_breath" },
};
/** Any other dragon that flies the dragons' way breathes fire. */
const DRAGON_KIT = { styles: ["dragonfire"], seq: "dragon_flight_firebreath" };
const WYVERN_KIT = { styles: ["frostbite"], seq: "fossil_npc_wyvern_flight_breath" };
const DRAGON_FLIGHT_SEQUENCE = "dragon_flight_idle";

let core;
let breathMethod;

function seqId(seq) {
  if (Number.isInteger(seq)) return seq;
  if (typeof seq !== "string") return -1;
  try { return core.CacheDefinitions.getSeqId(seq) ?? -1; } catch { return -1; }
}

/** The kit a creature fights with, or null: it fights as its rider does (never melee). */
function kitFor(creature) {
  if (!creature) return null;
  const kit = KITS[creature.key];
  if (kit) return kit;
  if (/wyvern/.test(creature.key)) return WYVERN_KIT;
  if (/dragon/.test(creature.key) || creature.fly === seqId(DRAGON_FLIGHT_SEQUENCE)) return DRAGON_KIT;
  return null;
}

/** The kit's attacks, as the panel lists them: styles first, then specials. */
function attacksOf(kit) {
  if (!kit) return [];
  return [
    ...kit.styles.map((breath) => ({ breath, ...BREATHS[breath], cost: 0 })),
    ...(kit.specials ?? []).map(({ breath, cost }) => ({ breath, ...BREATHS[breath], cost })),
  ];
}

function maxHitOf(creature, attack) {
  const base = Math.min(MAX_HIT_CAP, BASE_MAX_HIT + Math.floor(Math.max(0, creature.level ?? 0) / LEVELS_PER_DAMAGE));
  return Math.floor(base * (attack.damage ?? 1));
}

function animationOf(kit, attack) {
  return seqId(kit.seqs?.[attack.breath] ?? kit.seq);
}

/** Rider's Magic against the target's Magic defence (the Dragonfire shield's way of rolling). */
function accurate(player, target, attack) {
  const { AccuracyFormulasDpsCalc, Skill } = core;
  const attackRoll = Math.floor((player.getSkillManager().getCurrentLevel(Skill.MAGIC) + 9) * 64 * (attack.accuracy ?? 1));
  return Math.random() < AccuracyFormulasDpsCalc.hitChance(attackRoll, AccuracyFormulasDpsCalc.defenseMagicRoll(target));
}

function rollDamage(player, target, creature, attack) {
  let max = maxHitOf(creature, attack);
  if (attack.fire && target.isPlayer?.() && core.CombatEquipment.hasDragonProtectionGear(target.getAsPlayer())) {
    max = Math.floor(max * PROTECTED_SHARE);
  }
  return accurate(player, target, attack) ? Math.floor(Math.random() * (max + 1)) : 0;
}

function applyEffect(attack, target) {
  const { CombatFactory } = core;
  switch (attack.effect) {
    case "freeze":
      CombatFactory.freezeTicks(target, FREEZE_TICKS);
      break;
    case "poison":
      CombatFactory.poisonEntity(target, POISON_SEVERITY);
      break;
    case "venom":
      CombatFactory.poisonEntity(target, VENOM_SEVERITY, VENOM_ORB);
      break;
    case "shock":
      if (target.isPlayer?.()) {
        const skills = target.getAsPlayer().getSkillManager();
        for (const skill of [core.Skill.ATTACK, core.Skill.STRENGTH, core.Skill.DEFENCE, core.Skill.RANGED, core.Skill.MAGIC]) {
          skills.setCurrentLevel(skill, Math.max(0, skills.getCurrentLevel(skill) - SHOCK_DRAIN));
        }
      }
      break;
    default:
      break;
  }
}

/**
 * The breath. One instance: what it breathes comes from the rider at the swing (`state`, set by
 * the plugin), so start() and hits() agree on the attack it chose.
 */
function createBreathMethod(state) {
  const { Animation, CombatMethod, CombatType, Graphic, PendingHit, Projectile, Skill } = core;
  const swings = new WeakMap();
  const endCycle = (player, target) => Projectile.arrivalCycles(player, target, BREATH_DELAY, BREATH_CYCLES_PER_TILE);
  return new (class MountBreath extends CombatMethod {
    type() {
      return CombatType.MAGIC;
    }

    attackDistance() {
      return ATTACK_RANGE;
    }

    attackSpeed() {
      return ATTACK_SPEED;
    }

    playsOwnAttackSound() {
      return true;
    }

    canAttack(character) {
      const player = character.getAsPlayer?.();
      return !!(player && state.swing(player, { peek: true }));
    }

    start(character, target) {
      const player = character.getAsPlayer();
      const swing = state.swing(player);
      if (!swing) return;
      swings.set(player, swing);
      const end = endCycle(player, target);
      // Other players see the rider sitting: their own animation stays the riding pose.
      state.playMountAnimation(player, swing.seq);
      Projectile.createProjectile(player, target, swing.attack.projectile, BREATH_DELAY, end, BREATH_START_HEIGHT, BREATH_END_HEIGHT)
        .sendProjectile();
      if (swing.attack.impact) target.performGraphic(new Graphic(swing.attack.impact, end, 0));
    }

    hits(character, target) {
      const player = character.getAsPlayer();
      const swing = swings.get(player) ?? state.swing(player, { peek: true });
      swings.delete(player);
      if (!swing) return [];
      const damage = rollDamage(player, target, swing.creature, swing.attack);
      const dealt = Math.min(damage, Math.max(0, target.getHitpoints()));
      if (dealt > 0) {
        player.getSkillManager().addExperience(Skill.MAGIC, Math.round(dealt * MAGIC_XP_PER_DAMAGE));
        player.getSkillManager().addExperience(Skill.HITPOINTS, Math.round(dealt * HITPOINTS_XP_PER_DAMAGE));
      }
      const delay = Projectile.ticksToLand(endCycle(player, target));
      const hit = new PendingHit(character, target, this, { delay, damage, rollAccuracy: false, experience: false });
      if (swing.attack.effect) hit.mountAttack = swing.attack;
      return [hit];
    }

    handleAfterHitEffects(hit) {
      const attack = hit?.mountAttack;
      const target = hit?.getTarget?.();
      if (attack && target && target.getHitpoints() > 0) applyEffect(attack, target);
    }
  })();
}

function isMelee(method) {
  return !!method && method instanceof core.MeleeCombatMethod;
}

function attach(pluginCore, state) {
  core = pluginCore;
  breathMethod = createBreathMethod(state);
}

module.exports = {
  ATTACK_RANGE, BREATHS, KITS, CANT_REACH_RIDER, CANT_REACH_FROM_MOUNT,
  attach, kitFor, attacksOf, maxHitOf, animationOf, isMelee,
  method: () => breathMethod,
};
