// The weapon-modifier table — ROUNDS-style stackable "cards" for unique guns.
// A mod is PURE DATA (`add`/`mul`/`behavior`/`trigger`), exactly like WEAPONS /
// ELEMENTS / THROWABLES: adding a mod is a registry entry, never scattered
// special-casing. `resolveWeapon` (systems/resolveWeapon.ts) folds these over the
// immutable WeaponDef at the single fire site. Re-expressed from a study of
// ROUNDS (bundle-a-downside balance, rarity tiers) + Risk of Rain 2 (per-effect
// scaling curves) — authored fresh, not ported.

import { compareIds } from '../simMath'
import type { StatusApply } from './items'

/** The mutable stat surface a STAT mod tweaks (mirrors the fire-relevant fields
 * of WeaponDef). `cooldownTicks` IS fireRate — lower fires faster. */
export interface WeaponStats {
  damage: number
  cooldownTicks: number
  spread: number
  pellets: number
  projectileSpeed: number
  knockback: number
}

/** Numeric bullet-behavior spec a BEHAVIOR mod sets on the spawned projectile.
 * All additive-accumulating across mods (× stacks), then clamped in resolve. */
export interface BulletBehavior {
  pierce: number
  bounce: number
  homing: number
  explodeRadius: number
  explodeDamage: number
  split: number
  /** Fragment count for the on-termination radial shatter (splinterShot). */
  splinter: number
  lifestealFrac: number
}

/** A data-only trigger: an effect fired at a combat choke point. `on-reload` is
 * declared for completeness but not yet wired (no reload action exists — P4). */
export interface ModTrigger {
  event: 'hit' | 'kill' | 'reload'
  /** Chain explosion (detonator): a blast at the victim on the trigger event. */
  explode?: { radius: number; damage: number }
}

/** A trigger after stack-scaling, carried on the projectile and fired by the
 * projectile/melee hit path. Plain JSON → serializes with the world. */
export interface ResolvedTrigger {
  event: 'hit' | 'kill' | 'reload'
  /** `element`: the element mod id this blast applies (ResolvedWeapon.carries). */
  explode?: { radius: number; damage: number; element?: string }
}

export type ModCategory = 'stat' | 'behavior' | 'trigger'
export type ModRarity = 'common' | 'rare' | 'legendary'

export interface ModDef {
  id: string
  name: string
  /** Kid-readable one-liner shown on the draft card + tap-inspect (#41/#51). */
  blurb: string
  /** The same in as few words as fit over a friend's health, for a mod that moves no
   * number of the gun it goes on. */
  brief?: string
  /** How it can hurt the one holding it, in a few words. Every place that shows
   * the blurb shows this too (`modSays`), and ownHarm.test.ts asks the sim. */
  warn?: string
  /** The one thing that sank here and became this, in five words at most
   * (docs/LORE.md, the first tie). All of it went down on the same night. */
  essence: string
  /** Single-glyph badge for the hotbar + card. */
  icon: string
  category: ModCategory
  rarity: ModRarity
  /** Cap on stacks to keep huge stacks finite/non-degenerate. Default DEFAULT_MAX_STACKS. */
  maxStacks?: number
  /** Comes in a hand, never off the floor. A guest on an older build takes a gem it has
   * never heard of for a second diver. */
  handsOnly?: boolean
  /** Additive stat deltas, applied × stacks (linear pool, order-independent). */
  add?: Partial<WeaponStats>
  /** Multiplicative stat factors, applied ^ stacks (compounding — gate with a downside). */
  mul?: Partial<WeaponStats>
  /** Bullet-behavior contributions, accumulated × stacks then clamped. */
  behavior?: Partial<BulletBehavior>
  /** An element applied to whatever the bullet strikes (reuses the ELEMENTS table). */
  onHit?: StatusApply
  /** A trigger effect; its magnitude scales with stacks in resolveWeapon. */
  trigger?: ModTrigger
}

/** Default stack cap (ROUNDS lets you re-pick a card; we bound it). */
export const DEFAULT_MAX_STACKS = 5

/** The mod registry. A signature gun is a base weapon + a handful of these. */
export const MODS: Record<string, ModDef> = {
  // ---- STAT (P1) ------------------------------------------------------------
  overload: {
    id: 'overload', name: 'Overload', icon: '💥', category: 'stat', rarity: 'rare',
    essence: 'a wrench still gripped',
    blurb: 'Bigger boom — hits way harder, but fires a touch slower.',
    // +25% damage per stack (compounding), gated by ROUNDS-style downside: +8% cooldown.
    mul: { damage: 1.25, cooldownTicks: 1.08 },
  },
  bulk: {
    id: 'bulk', name: 'Barrage', icon: '🔱', category: 'stat', rarity: 'common',
    essence: 'keys to the empty cabins',
    blurb: 'Two extra shots per pull — but each one hits softer.',
    // ROUNDS "Barrage": more pellets, less damage each, wider.
    add: { pellets: 2, spread: 0.12 }, mul: { damage: 0.8 },
  },
  rapid: {
    id: 'rapid', name: 'Rapid Fire', icon: '⚡', category: 'stat', rarity: 'common',
    essence: 'a coat mended all night',
    // A bullet always shoves the same (projectiles.ts), so knockback is a swing's.
    blurb: 'Fires faster — melee hits shove a little less.',
    mul: { cooldownTicks: 0.8, knockback: 0.85 },
  },
  heavy: {
    id: 'heavy', name: 'Heavy Rounds', icon: '🪨', category: 'stat', rarity: 'common',
    essence: 'a thruster that fired late',
    blurb: 'Hits harder, a bit slower to fire — melee hits shove more.',
    add: { damage: 4, knockback: 3 }, mul: { cooldownTicks: 1.06 },
  },
  choke: {
    id: 'choke', name: 'Choke', icon: '🎯', category: 'stat', rarity: 'common',
    essence: 'a hand on the valve',
    blurb: 'Tightens the spread — pellets fly straight and true.',
    brief: 'tightens the spread',
    mul: { spread: 0.6 },
  },
  velocity: {
    id: 'velocity', name: 'Hot Loads', icon: '🚀', category: 'stat', rarity: 'common',
    essence: 'the last shuttle out',
    blurb: 'Shots scream downrange faster.',
    mul: { projectileSpeed: 1.3 },
  },
  glassCannon: {
    id: 'glassCannon', name: 'Glass Cannon', icon: '🔮', category: 'stat', rarity: 'legendary',
    essence: 'thirty seconds of real gravity',
    maxStacks: 2,
    blurb: 'Double damage — but you fire much slower to earn it.',
    mul: { damage: 2, cooldownTicks: 1.4 },
  },

  // ---- BEHAVIOR: elements (reuse ELEMENTS via onHit) ------------------------
  frost: {
    id: 'frost', name: 'Cryo Rounds', icon: '❄️', category: 'behavior', rarity: 'rare',
    essence: 'the cold store, door open',
    maxStacks: 1,
    blurb: 'Freezes what it hits — and a solid hit shatters the ice.',
    brief: 'freezes what it hits',
    onHit: { status: 'frozen', ticks: 120 },
  },
  incendiary: {
    id: 'incendiary', name: 'Incendiary', icon: '🔥', category: 'behavior', rarity: 'rare',
    essence: 'a stove nobody turned off',
    maxStacks: 1,
    blurb: 'Sets enemies on fire — a wet one steams dry first.',
    brief: 'sets enemies on fire',
    onHit: { status: 'burning', ticks: 240 },
  },
  shock: {
    id: 'shock', name: 'Tesla Rounds', icon: '🌩️', category: 'behavior', rarity: 'rare',
    essence: 'the last charged cell',
    maxStacks: 1,
    blurb: 'Zaps and stuns — arcs through anything wet.',
    brief: 'zaps and stuns',
    warn: 'If you are wet, it zaps you too',
    onHit: { status: 'electrified', ticks: 45 },
  },

  tether: {
    id: 'tether', name: 'Tether', icon: '🔗', category: 'behavior', rarity: 'rare',
    essence: 'the rope that held nine',
    maxStacks: 1, handsOnly: true,
    blurb: 'Ties what you hit to the next one you hit. Hurt one, hurt both.',
    brief: 'ties two together',
    onHit: { status: 'tethered', ticks: 120 },
  },

  // ---- BEHAVIOR: bullet mechanics ------------------------------------------
  bounce: {
    id: 'bounce', name: 'Bouncy', icon: '🪃', category: 'behavior', rarity: 'rare',
    essence: 'a rattle on the stairs',
    blurb: 'Shots ricochet off walls.',
    brief: 'bounces off walls',
    behavior: { bounce: 2 },
  },
  pierce: {
    id: 'pierce', name: 'Piercing', icon: '🏹', category: 'behavior', rarity: 'common',
    essence: 'a harpoon nobody came for',
    blurb: 'Shots punch clean through enemies.',
    brief: 'goes through enemies',
    behavior: { pierce: 1 },
  },
  homing: {
    id: 'homing', name: 'Homing', icon: '🧲', category: 'behavior', rarity: 'rare',
    essence: 'a nest in the vents',
    maxStacks: 3,
    // Reworked (playtest: "it mostly just curves bullets into walls"): a round
    // only chases enemies it can SEE, ahead of it — see projectiles.homeToward.
    // Stacks sharpen the turn AND widen the seek cone.
    blurb: 'Smart shots — they chase enemies they can see.',
    brief: 'chases what it can see',
    behavior: { homing: 0.10 },
  },
  explosive: {
    id: 'explosive', name: 'Explosive', icon: '💣', category: 'behavior', rarity: 'rare',
    essence: 'swamp gas and one match',
    maxStacks: 3,
    blurb: 'Shots blow up on impact.',
    brief: 'blows up on impact',
    warn: 'Up close it hurts you too',
    behavior: { explodeRadius: 1.6, explodeDamage: 14 },
  },
  split: {
    id: 'split', name: 'Fork', icon: '✳️', category: 'behavior', rarity: 'rare',
    essence: 'a mirror cracked that night',
    maxStacks: 3,
    blurb: 'Each hit forks the shot into shards that fly on.',
    brief: 'forks into shards',
    behavior: { split: 2 },
  },
  splinterShot: {
    id: 'splinterShot', name: 'Splinter Shot', icon: '🔪', category: 'behavior', rarity: 'rare',
    essence: 'a sample jar, never sent',
    maxStacks: 3,
    // DISTINCT from `split` (a forward FORK on the first body hit): splinterShot
    // makes the round SHATTER into a radial spray of short-range shrapnel wherever
    // it dies — a wall, ttl expiry, or an enemy. Great for corners and crowds.
    blurb: 'Shatters into a burst of shrapnel wherever it lands.',
    brief: 'shrapnel where it lands',
    behavior: { splinter: 4 },
  },
  lifesteal: {
    id: 'lifesteal', name: 'Vampiric', icon: '🩸', category: 'behavior', rarity: 'rare',
    essence: 'the medic’s leeches, still hungry',
    blurb: 'Heals you a little for every hit.',
    brief: 'heals you when it hits',
    // Hyperbolic accumulation in resolve keeps this below 100% at any stack.
    behavior: { lifestealFrac: 0.15 },
  },

  // ---- TRIGGER --------------------------------------------------------------
  detonator: {
    id: 'detonator', name: 'Detonator', icon: '☠️', category: 'trigger', rarity: 'legendary',
    essence: 'a door that never sealed',
    maxStacks: 3,
    blurb: 'Enemies explode when they die — chain the carnage.',
    brief: 'what it kills explodes',
    warn: 'Up close it hurts you too',
    trigger: { event: 'kill', explode: { radius: 2, damage: 24 } },
  },
}

/** The whole of what a mod says for itself, where there is room for one line. */
export const modSays = (mod: ModDef): string => (mod.warn ? `${mod.blurb} ${mod.warn}.` : mod.blurb)

/** A registry-checked mod id (used by the addMod verb + draft). */
export const isModId = (id: string): id is keyof typeof MODS => Object.prototype.hasOwnProperty.call(MODS, id)

/** The cap for a mod id (its own `maxStacks`, else the default). */
export const modMaxStacks = (id: string): number => MODS[id]?.maxStacks ?? DEFAULT_MAX_STACKS

/** Add `stacks` of `modId` to a weapon's mod list, capped. A mod already listed
 * (at any stack count) stacks in place; a new one joins the end. The list is the
 * weapon's firing order (systems/modSequence), and the end may be past its live
 * window, so a preview of a pick (modVerdict) must place it here too. Mutates
 * and returns `mods`. */
export const stackMod = (mods: { id: string; stacks: number }[], modId: string, stacks: number): { id: string; stacks: number }[] => {
  const cap = modMaxStacks(modId)
  const existing = mods.find((m) => m.id === modId)
  if (existing) existing.stacks = Math.min(cap, existing.stacks + stacks)
  else mods.push({ id: modId, stacks: Math.min(cap, stacks) })
  return mods
}

/** Canonicalize a mod list: drop unknown ids and non-positive stacks, floor and
 * cap stack counts, sort by id. The ONE normal form for mod provenance carried
 * on a projectile (entity + wire codec + renderer), so the same loadout is
 * byte-identical however it was accumulated. Returns undefined when nothing
 * survives, so callers can keep the field absent (snapshot-stable). */
export const normalizeMods = (
  mods: readonly { id: string; stacks: number }[] | undefined,
): { id: string; stacks: number }[] | undefined => {
  if (!mods || mods.length === 0) return undefined
  const byId = new Map<string, number>()
  for (const m of mods) {
    if (!MODS[m.id] || !(m.stacks > 0)) continue
    const stacks = Math.min(Math.floor(m.stacks), modMaxStacks(m.id))
    if (stacks <= 0) continue
    byId.set(m.id, Math.min((byId.get(m.id) ?? 0) + stacks, modMaxStacks(m.id)))
  }
  if (byId.size === 0) return undefined
  return [...byId.entries()]
    .sort(([a], [b]) => compareIds(a, b))
    .map(([id, stacks]) => ({ id, stacks }))
}
