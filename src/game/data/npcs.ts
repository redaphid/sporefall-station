import type { Faction } from '../entity'

export interface NpcDef {
  archetype: string
  faction: Faction
  hp: number
  speed: number // tiles/sec
  weapon: string
  sightRange: number
  /** Innate temperament: aggro anyone on sight (mutants) vs only troublemakers (wardens)
   * vs never (civs).
   *
   * NB this is FLAVOUR, not the targeting rule — the only reader is the inspect
   * card (`ui/inspectModel.ts`). Actual fight/flee targeting is decided by
   * `behaviors.isHostileTarget`, which goes by the faction matrix, stored
   * disposition and `world.hostile`. Keep the two in step by hand; a value here
   * that contradicts an archetype's behaviour just mislabels it to the player. */
  hostility: 'always' | 'watchful' | 'never'
  fleesOnDamage: boolean
  /** Fights with its own BODY, never a carried weapon: a beast, or a drone
   * (the Spore Warden and Airlock Warden draw the spore-drone). Populate's
   * arsenal roll (populate.rollWeapon) is still drawn, so the weapon stream
   * stays put for everyone else, but discarded: the archetype keeps its
   * natural `weapon`. Without this a populated drone got handed a rolled
   * Rivet Driver or Siphon Spike and the renderer hung it off a claw. */
  bodyArmed?: true
  /** Peaceful until hit, then fights back (lockkeepers). */
  retaliates?: boolean
  /** Behavior registry id (systems/behaviors.ts) newly spawned NPCs of this
   * archetype think with. Absent → 'basic'. Populate may override per-spawn
   * (causeway wardens get a patrol beat, some civilians scavenge). */
  behavior?: string
  /** #78 — damage AFFINITY table copied to `Entity.resist` at spawn: incoming
   * damage multiplier keyed by `'physical'` (impact/explosion) or an element id
   * (`burning`/`spore`/`poisoned`/`electrified`). 1 neutral, <1 resist, 0 immune, >1 weak.
   * Absent → neutral to everything (the townsfolk baseline). This is what makes
   * a Sporefall enemy DEMAND a particular tool — no single weapon clears them all. */
  resist?: Record<string, number>
  /** #68 — spawns INERT until a stimulus wakes it (the spore pod, the lurker).
   * NOT the Derelict Unit: that one spawns awake and merely turns hostile on a
   * `wakeOn` power-cut, so it sets `wakeOn` WITHOUT `dormant`. */
  dormant?: boolean
  /** #68 — stimulus kinds that wake it (also the Derelict Unit's `'power-cut'`
   * rouse). Copied to `Entity.wakeOn` at spawn. */
  wakeOn?: string[]
  /** Engage wind-up: ticks between ENGAGING a target (`ai.mode` turning
   * `'aggro'`) and the first attack it may make — the time to draw the weapon.
   * The render's `draw` one-shot plays over exactly this window
   * (render/animTracker.ts), so 16 = an 8-frame draw at the default tpf 2.
   * Re-engaging waits again only after DRAW_REARM_TICKS out of aggro (the same
   * rule the render re-plays `draw` by). Absent = 0 = attacks the tick it
   * engages. Set on every ranged-weapon archetype (pinned by drawWindup.test). */
  drawTicks?: number
  /** Melee blows COMMIT (systems/attackPhases.ts): wind up in place with the
   * facing locked, surge down that line while the blow is live, then stand
   * spent. Absent = the swing lands the tick the weapon is off cooldown. */
  attack?: AttackPattern
}

/** One archetype's committed blow. Durations are ticks (30 = 1 s). */
export interface AttackPattern {
  /** The tell: planted, facing locked on where the target stood. */
  windup: number
  /** The blow is live, one chance to land per tick. It lands at most once, and
   * landing ends the phase. */
  active: number
  /** The punish window: cannot move, turn or attack. */
  recover: number
  /** Surge speed while the blow is live, tiles/s. */
  lunge: number
  /** Half-width of the lane the blow travels, tiles, measured to the target's
   * near edge. Step further than this off the line and it misses. */
  lane: number
  /** Multiplies the weapon's damage: a blow you are warned about hits harder. */
  damage: number
  /** Hp one blow must take, after resist, to break the wind-up. Smaller hits
   * land without interrupting it. */
  poise: number
  /** It runs its whole surge out and hits every body it passes, once each, its own
   * side too. Without it the first one in the lane takes the blow and ends it. */
  tramples?: boolean
}

/** Ticks a body must spend out of aggro before engaging again re-draws: it
 * re-waits its `drawTicks`, and the render re-plays `draw`. The AI drops in and
 * out of aggro at perception edges (a target stepping behind a pillar); a
 * weapon already out is not drawn twice in a second. */
export const DRAW_REARM_TICKS = 30

/** The wind-up of every Rivet Driver carrier: an 8-frame draw at tpf 2. */
const RIVET_DRIVER_DRAW_TICKS = 16

export const NPCS: Record<string, NpcDef> = {
  mutant: {
    archetype: 'mutant',
    faction: 'rootcult',
    hp: 40,
    speed: 3.4,
    weapon: 'pressureLance',
    sightRange: 7,
    hostility: 'always',
    fleesOnDamage: false,
  },
  boss: {
    // #69 Mireclaw Alpha: a phased apex predator, not a fat human brawler. Lives in
    // the spore (immune) and uses it as a lifeline in phase 2.
    //
    // BALANCE (was hp 80 / wrench / no physical resist — measured, not guessed;
    // see scripts/test/boss-ttk-probe.ts). At 80hp the "apex predator" died in
    // 1.9s of pistol fire while an ORDINARY brute took 4.2s, so the boss was a
    // QUARTER of the fight of a rank-and-file enemy. Worse, its own three-phase
    // brain was unobservable: 80hp is 5 pistol shots, which split 3/2/1 across
    // summon/regen/enrage — phase 1 lasted 1.4s against a 3.0s summon throttle,
    // so a player never saw it summon, regenerate or enrage even once.
    //
    // 320hp @ physical 0.75 = 427 effective HP = 24 pistol shots = ~10.7s of
    // perfect fire, 2.5x the brute, and it splits 12/7/5 shots so all three
    // phases are legible (phase 1 now outlasts the 3s summon throttle).
    // The resist is deliberately MILD (25% off, vs the brute's 45%):
    // feat/one-weapon RAISED resist multipliers because heavy ones read as
    // immunity in a pistol-only world, and this stays inside that budget. Fire
    // is the counterplay on both axes — 1.25x damage AND it denies the phase-2
    // cloud regen (systems/mireclaw.inSafeCloud).
    //
    // NB the ratio, not the absolute, is the invariant: populate.spawnNpc ramps
    // every archetype +15% hp per floor, so boss and brute stretch together.
    //
    // speed 3.6 -> 3.2 so the 1.4x enrage burst lands at 4.48, a hair under
    // PLAYER_SPEED (4.5): phase 3 is a chase you can barely win, not an
    // unavoidable one.
    archetype: 'boss',
    faction: 'rootcult',
    hp: 320,
    speed: 3.2,
    weapon: 'claws',
    sightRange: 10,
    hostility: 'always',
    fleesOnDamage: false,
    behavior: 'mireclaw',
    resist: { physical: 0.75, burning: 1.25, poisoned: 0.5, spore: 0 },
    // It used to hit the tick it arrived, so ducking only cost shots: whoever watched it
    // lost 565 hp by the time it fell, whoever stood and fired 352. Warned, 125 and 349
    // (scripts/test/windup-probe.ts, 24 duels each). It tramples because its brood is
    // always round your feet: stopped by the first body, 30 blows in 448 reached anyone.
    attack: { windup: 22, active: 6, recover: 32, lunge: 9, lane: 0.9, damage: 1.6, poise: 30, tramples: true },
  },
  warden: {
    archetype: 'warden',
    faction: 'warden',
    hp: 60,
    speed: 4.0,
    weapon: 'grappleArms',
    bodyArmed: true,
    sightRange: 8,
    hostility: 'watchful',
    fleesOnDamage: false,
  },
  acolyte: {
    archetype: 'acolyte',
    faction: 'rootcult',
    hp: 35,
    speed: 3.6,
    weapon: 'rivetDriver',
    drawTicks: RIVET_DRIVER_DRAW_TICKS,
    sightRange: 8,
    hostility: 'always',
    fleesOnDamage: false,
    behavior: 'hunter',
  },
  lockkeeper: {
    archetype: 'lockkeeper',
    faction: 'neutral',
    hp: 90,
    speed: 3.0,
    weapon: 'fists',
    bodyArmed: true,
    sightRange: 5,
    hostility: 'never',
    fleesOnDamage: false,
    retaliates: true,
  },
  civilian: {
    archetype: 'civilian',
    faction: 'civ',
    hp: 25,
    speed: 3.2,
    weapon: 'fists',
    sightRange: 6,
    hostility: 'never',
    fleesOnDamage: true,
    behavior: 'skittish',
  },
  shopkeeper: {
    archetype: 'shopkeeper',
    faction: 'civ',
    hp: 45,
    speed: 3.2,
    weapon: 'pressureLance',
    sightRange: 6,
    hostility: 'never',
    fleesOnDamage: false,
  },
  scientist: {
    archetype: 'scientist',
    faction: 'civ',
    hp: 30,
    speed: 3.0,
    weapon: 'fists',
    sightRange: 6,
    hostility: 'never',
    fleesOnDamage: true,
    behavior: 'skittish',
  },
  robot: {
    archetype: 'robot',
    faction: 'neutral',
    hp: 70,
    speed: 2.6,
    weapon: 'fists',
    sightRange: 7,
    hostility: 'always',
    fleesOnDamage: false,
    // Derelict Unit: armour-plated (bullets/melee ping off) and biologically
    // inert (spore/toxins do nothing) — but its servos cook, so FIRE is the key.
    resist: { physical: 0.4, burning: 1.5, poisoned: 0, spore: 0 },
    // #68: the power-cut rouse is now a data row, not an `archetype ===` branch.
    wakeOn: ['power-cut'],
  },

  // ── #78 Sporefall threat roster — each DEMANDS a different tool ──────────────
  // A rock-paper-scissors so no single weapon clears the deck: the brute laughs
  // off bullets (burn it), the cinder shrugs off fire (shoot it), the sporeling
  // ignores toxins (bullets or fire). Placement into encounters is a follow-up;
  // these are the tuned palette (spawnable by scenarios / the boss / debug).
  brute: {
    // Chitin-plated bruiser: soaks impact, slow, but flammable — bring fire.
    archetype: 'brute',
    faction: 'rootcult',
    hp: 95,
    speed: 2.5,
    weapon: 'horns',
    sightRange: 8,
    hostility: 'always',
    fleesOnDamage: false,
    behavior: 'hunter',
    resist: { physical: 0.35, burning: 1.5, poisoned: 1.0 },
    attack: { windup: 22, active: 6, recover: 26, lunge: 8, lane: 0.6, damage: 2.5, poise: 14 },
  },
  cinder: {
    // Ash-dweller: takes only 20% from fire (resistant, NOT immune), so a
    // flamethrower/molotov build stalls out on it — shoot it instead.
    archetype: 'cinder',
    faction: 'rootcult',
    hp: 45,
    speed: 3.4,
    weapon: 'fists',
    sightRange: 8,
    hostility: 'always',
    fleesOnDamage: false,
    behavior: 'hunter',
    resist: { physical: 1.1, burning: 0.2 },
  },
  sporeling: {
    // Fast, fragile swarm-thing: spore-immune and toxin-resistant, but flammable
    // and squishy to bullets — poison whiffs, crowd/AoE or fire shines.
    archetype: 'sporeling',
    faction: 'rootcult',
    hp: 22,
    speed: 4.4,
    weapon: 'fists',
    sightRange: 9,
    hostility: 'always',
    fleesOnDamage: false,
    behavior: 'vermin', // #66: a hive drawn to the loudest/brightest stimulus
    resist: { burning: 1.5, poisoned: 0.15, spore: 0 },
  },
  stalker: {
    // #67 Mireclaw brood scavenger: hunts the weakest, shies from a healthy pack.
    // Its own faction ('neutral') is its pack — it culls the wounded of every
    // OTHER side (crew, wardens, rootcults, players). Fast, fragile, opportunistic.
    archetype: 'stalker',
    faction: 'neutral',
    hp: 30,
    speed: 4.2,
    weapon: 'fangs',
    sightRange: 10,
    hostility: 'always',
    fleesOnDamage: false,
    behavior: 'predator',
    resist: { poisoned: 0.4, spore: 0 },
  },
  lurker: {
    // Corner ambusher: hides DORMANT against the back wall of a dark room
    // (populate.spawnLurkers picks stockrooms/guardposts/bathrooms) until a
    // body strays close, the room's door opens, or a hit lands — then BURSTS
    // at the intruder, fast and all-in (behaviors 'lurker' pounce). The
    // jump-scare. Fragile on purpose: it wins the ambush or dies in the open.
    archetype: 'lurker',
    faction: 'rootcult',
    hp: 28,
    speed: 4.6,
    weapon: 'mandibles',
    sightRange: 8,
    hostility: 'always',
    fleesOnDamage: false,
    behavior: 'lurker',
    dormant: true,
    wakeOn: ['proximity', 'damage', 'door'],
    resist: { spore: 0, poisoned: 0.5 },
  },
  pod: {
    // #68 Spore pod: a dormant egg-sac — inert until a nearby noise, a body that
    // strays too close, a hit, or FIRE trips it (see `wakeOn` below); then it
    // hatches into a hostile hive thing. A room of these is a stealth set-piece:
    // tiptoe through, or set it off — a stray molotov wakes the whole nest.
    archetype: 'pod',
    faction: 'neutral',
    hp: 26,
    speed: 3.0,
    weapon: 'fists',
    sightRange: 8,
    hostility: 'always',
    fleesOnDamage: false,
    behavior: 'vermin',
    dormant: true,
    wakeOn: ['noise', 'proximity', 'damage', 'fire'],
    resist: { spore: 0, poisoned: 0.3, burning: 1.4 },
  },

  // ── Tides: the group roster (docs/design/enemy-groups.md) ─────────────────────
  // These are the essence-echoes of the colony's WORK CREWS and its fauna — the
  // swamp redreaming a security detail, a demolition rootcult, a medic, a pack. They
  // are built to be met TOGETHER: each one is ordinary alone and changes what the
  // group does (systems/groups.ts runs the group layer, behaviors.ts the brains).
  // Numbers are floor-1 baselines; populate.spawnNpc ramps hp +15% per floor.
  drowner: {
    // Raid rank-and-file: a drowned security diver with a harpoon gun. The body
    // of every tide. Deliberately a pistol-grade threat so a raid's danger is
    // its NUMBERS and its orders, not any one member.
    archetype: 'drowner',
    faction: 'rootcult',
    hp: 38,
    speed: 3.4,
    weapon: 'rivetDriver',
    drawTicks: RIVET_DRIVER_DRAW_TICKS,
    sightRange: 9,
    hostility: 'always',
    fleesOnDamage: false,
    behavior: 'raider',
    resist: { poisoned: 0.7, spore: 0.5 },
  },
  bellwether: {
    // The overseer. Rings a bell for a head: every raid member within earshot is
    // RALLIED (faster, harder to hurt). Kill it and the raid's nerve breaks —
    // the whole tide routs. The priority target, and tanky enough to be a choice.
    archetype: 'bellwether',
    faction: 'rootcult',
    hp: 90,
    speed: 3.0,
    weapon: 'rivetDriver',
    drawTicks: RIVET_DRIVER_DRAW_TICKS,
    sightRange: 10,
    hostility: 'always',
    fleesOnDamage: false,
    behavior: 'raider',
    resist: { physical: 0.8, burning: 1.2 },
  },
  mender: {
    // The medic. Hangs behind the line and patches whoever is hurt; wounded
    // raiders RETREAT to it to be healed, then go back in. Fragile and unarmed,
    // so the answer is to reach it — or to deny the retreat.
    archetype: 'mender',
    faction: 'rootcult',
    hp: 44,
    speed: 3.3,
    weapon: 'fists',
    sightRange: 9,
    hostility: 'always',
    fleesOnDamage: false,
    behavior: 'mender',
    resist: { poisoned: 0.2, spore: 0 },
  },
  breacher: {
    // The sapper. Carries a caged bubble of distilled blast essence and walks
    // the raid THROUGH locked hatches instead of around them — plants a charge,
    // backs off, blows the door. Volatile: fire hurts it more.
    archetype: 'breacher',
    faction: 'rootcult',
    hp: 62,
    speed: 3.0,
    weapon: 'pressureLance',
    sightRange: 9,
    hostility: 'always',
    fleesOnDamage: false,
    behavior: 'raider',
    resist: { physical: 0.85, burning: 1.4 },
  },
  lobber: {
    // The siege gun. A living mortar that sets up at range and lobs arcing spore
    // shells OVER walls at wherever its raid last saw you. Slow, keeps its
    // distance, weak up close — the siege is broken by charging the battery.
    archetype: 'lobber',
    faction: 'rootcult',
    hp: 58,
    speed: 2.4,
    weapon: 'fists',
    sightRange: 11,
    hostility: 'always',
    fleesOnDamage: false,
    behavior: 'mortar',
    resist: { spore: 0, poisoned: 0.5, burning: 1.3 },
  },
  gloamhound: {
    // Pack fauna. Hounds don't charge — they ENCIRCLE, spreading to a ring around
    // the prey before closing together. Hurt one and the whole pack goes
    // manhunter (and howls up any pack in earshot). Speed sits under the
    // player's 4.5 so a pack is outrun only in a straight line.
    archetype: 'gloamhound',
    faction: 'neutral',
    hp: 32,
    speed: 4.2,
    weapon: 'fangs',
    sightRange: 10,
    hostility: 'always',
    fleesOnDamage: false,
    behavior: 'hound',
    resist: { spore: 0, poisoned: 0.6 },
  },
  hivespire: {
    // Infestation. A rooted spire that buds sporelings at anyone close and, left
    // alone, PLANTS NEW SPIRES nearby — an infestation that spreads until it is
    // burned out. Immobile (speed 0), soaks bullets, burns well.
    archetype: 'hivespire',
    faction: 'neutral',
    hp: 120,
    speed: 0,
    weapon: 'fists',
    sightRange: 9,
    hostility: 'always',
    fleesOnDamage: false,
    behavior: 'hive',
    resist: { physical: 0.7, burning: 1.6, spore: 0, poisoned: 0 },
  },
}

/** Full hp of one of these on this floor: +15% per floor past the first. The
 * wire says how hurt a body is and never out of what, so a guest asks this too. */
export const npcHp = (archetype: string, floor: number): number | undefined => {
  const def = NPCS[archetype]
  return def && Math.round(def.hp * (1 + 0.15 * (floor - 1)))
}
