// The item table. Behaviors are DECLARATIVE — a weapon carries an `onHit`
// status, a throwable an `onLand` area effect, a consumable an `onUse` effect —
// so the systems dispatch on data, never on item ids. Values re-expressed from
// the decompiled ItemFunctions/InvItem behavior (read to understand; authored
// fresh), not ported.

/** A status applied to a struck entity (freeze ray → frozen, tranq → sleep). */
export interface StatusApply {
  status: string
  ticks: number
}

/** What a thrown item does where it lands. */
export type AreaEffect =
  | { kind: 'fire' }
  /** `breach`: how near a hatch it has to go off to blow it open. A charge that
   * can do that is also heard. Without it: a blast that only hurts. */
  | { kind: 'explode'; radius: number; damage: number; breach?: number }
  | { kind: 'status'; status: string; ticks: number; radius: number }

export interface WeaponDef {
  id: string
  name: string
  kind: 'melee' | 'ranged'
  damage: number
  /** Attack reach in tiles (melee) or projectile lifetime range (ranged). */
  range: number
  cooldownTicks: number
  knockback: number
  /** Ranged only. */
  projectileSpeed?: number
  /** Melee: swings before it breaks — the slot's count doubles as durability.
   * Absent (natural armament) = innate, never consumed. */
  durability?: number
  /** NATURAL armament — grown, not carried (fists, claws, a hound's fangs). It
   * never drops as loot and draws no held sprite (render/weaponArt.hasHeldWeapon).
   * The one flag that distinguishes "this creature's body" from "a weapon it
   * picked up". Usually durability-free; the beast armaments below keep the
   * durability of the blade/wrench they replaced so a pack fights exactly as it
   * did (see BEAST ARMAMENT). */
  natural?: true
  /** Ranged: pellets fired per shot across `spread` radians (shotgun). */
  pellets?: number
  spread?: number
  /** Status inflicted on whatever the hit lands on (freeze ray, sledgehammer). */
  onHit?: StatusApply
  /** How many leading mods are live; later ones are stowed. Default 3
   * (systems/modSequence DEFAULT_SEQUENCE_SHAPE). */
  slots?: number
  /** Consecutive casts per trigger pull. Default 1; melee is always 1. A
   * multi-cast gun splits its pellets between the casts. */
  castsPerTrigger?: number
  /** Ticks the weapon is locked after a cycle of two or more casts wraps. */
  rechargeOnWrap?: number
}

// LORE WEAPONS. Canon tie 2 (docs/LORE.md): weapons are bubble-burst plumbing,
// not guns; LORE_CHARACTERS G2: "a weapon is a stolen section of an essence
// still". Every carried weapon is a colony still-section, and each kept the
// combat numbers of the mundane weapon it replaced byte for byte
// (loreWeapons.test.ts pins them), so balance did not move:
//   pistol -> rivetDriver        wrench -> pressureLance   knife -> siphonSpike
//   sledgehammer -> cageRam   shotgun -> scatterFunnel  machinegun -> coilRepeater
//   flamethrower -> phosphorHose   freezeRay -> frostCondenser
//   tranquilizer -> lullDarter     stunGun -> sparkCoil
// scripts/rename-weapon-ids.py converts other branches' uses of the old ids.
export const WEAPONS: Record<string, WeaponDef> = {
  fists: { id: 'fists', name: 'Fists', kind: 'melee', damage: 8, range: 1.1, cooldownTicks: 12, knockback: 4, natural: true },
  pressureLance: { id: 'pressureLance', name: 'Pressure Lance', kind: 'melee', damage: 16, range: 1.3, cooldownTicks: 15, knockback: 7, durability: 16 },
  siphonSpike: { id: 'siphonSpike', name: 'Siphon Spike', kind: 'melee', damage: 12, range: 1.1, cooldownTicks: 9, knockback: 2, durability: 20 },
  cageRam: {
    id: 'cageRam',
    name: 'Cage Ram',
    kind: 'melee',
    damage: 26,
    range: 1.4,
    cooldownTicks: 28,
    knockback: 16,
    durability: 12,
    onHit: { status: 'stun', ticks: 20 },
    // Sequenced shape: the long build. Many slots, one per swing, slow wrap.
    slots: 8,
    castsPerTrigger: 1,
    rechargeOnWrap: 75,
  },
  // The Mireclaw Alpha's natural armament. A baseball bat on an apex swamp
  // predator was the placeholder that made the boss read as a fat human brawler;
  // claws are innate, so they carry no durability and draw NO held sprite
  // (render/weaponArt treats them like fists). Roughly wrench DPS, but landed in
  // fewer, heavier, longer-reach blows — a hit you feel and roll away from
  // rather than a chip you tank.
  claws: { id: 'claws', name: 'Claws', kind: 'melee', damage: 22, range: 1.5, cooldownTicks: 20, knockback: 12, natural: true },
  // BEAST ARMAMENT. Hounds, stalkers, lurkers and the carapace brute used to be
  // armed with a `knife` or `wrench`, so the renderer hung a drawn blade or
  // wrench off a hound's "hand" — and dogs don't carry knives. These are the
  // same rows relabelled as the body's own weapon: every combat number
  // (damage, range, cooldown, knockback) AND the durability are the knife's or
  // wrench's, byte for byte, so a fight is the same fight (pinned by
  // beastArmament.test.ts, which replays one against the old label). Keeping
  // durability keeps the one quirk that came with it: after that many bites the
  // armament wears through and the beast swipes with its fists-grade baseline,
  // exactly as its knife used to break. Drop `durability` to change that — it is
  // a balance change, not a relabel.
  fangs: { id: 'fangs', name: 'Fangs', kind: 'melee', damage: 12, range: 1.1, cooldownTicks: 9, knockback: 2, durability: 20, natural: true },
  mandibles: { id: 'mandibles', name: 'Mandibles', kind: 'melee', damage: 12, range: 1.1, cooldownTicks: 9, knockback: 2, durability: 20, natural: true },
  // The Spore Warden is a drone (char.warden draws the spore-drone): machinery,
  // not a tool user, so a drawn tool in its "hand" read as wrong as a hound's
  // knife. Its grapple arms are its weapon, at the old wrench's numbers and
  // durability exactly (the same relabel as the beasts above).
  grappleArms: { id: 'grappleArms', name: 'Grapple Arms', kind: 'melee', damage: 16, range: 1.3, cooldownTicks: 15, knockback: 7, durability: 16, natural: true },
  horns: { id: 'horns', name: 'Horns', kind: 'melee', damage: 16, range: 1.3, cooldownTicks: 15, knockback: 7, durability: 16, natural: true },
  rivetDriver: {
    id: 'rivetDriver',
    name: 'Rivet Driver',
    kind: 'ranged',
    damage: 14,
    range: 10,
    cooldownTicks: 18,
    knockback: 3,
    projectileSpeed: 14,
    // Sequenced shape: short wand, one mod per shot, quick wrap.
    slots: 4,
    castsPerTrigger: 1,
    rechargeOnWrap: 20,
  },
  scatterFunnel: {
    id: 'scatterFunnel',
    name: 'Scatter Funnel',
    kind: 'ranged',
    damage: 7,
    range: 6,
    cooldownTicks: 26,
    knockback: 4,
    projectileSpeed: 16,
    pellets: 5,
    spread: 0.5,
    // Sequenced shape: two casts per trigger, each pellet group takes the next mod.
    slots: 4,
    castsPerTrigger: 2,
    rechargeOnWrap: 30,
  },
  coilRepeater: {
    id: 'coilRepeater',
    name: 'Coil Repeater',
    kind: 'ranged',
    damage: 8,
    range: 9,
    cooldownTicks: 5,
    knockback: 1,
    projectileSpeed: 16,
    // Sequenced shape: hoses through a long list, then a long cool-down.
    slots: 6,
    castsPerTrigger: 1,
    rechargeOnWrap: 45,
  },
  frostCondenser: {
    id: 'frostCondenser',
    name: 'Frost Condenser',
    kind: 'ranged',
    damage: 0,
    range: 8,
    cooldownTicks: 22,
    knockback: 0,
    projectileSpeed: 13,
    onHit: { status: 'frozen', ticks: 120 },
  },
  lullDarter: {
    id: 'lullDarter',
    name: 'Lull Darter',
    kind: 'ranged',
    damage: 0,
    range: 8,
    cooldownTicks: 20,
    knockback: 0,
    projectileSpeed: 13,
    onHit: { status: 'sleep', ticks: 150 },
  },
  phosphorHose: {
    id: 'phosphorHose',
    name: 'Phosphor Hose',
    kind: 'ranged',
    damage: 3,
    range: 5,
    cooldownTicks: 6,
    knockback: 0,
    projectileSpeed: 11,
    onHit: { status: 'burning', ticks: 240 },
  },
  sparkCoil: {
    id: 'sparkCoil',
    name: 'Spark Coil',
    kind: 'ranged',
    damage: 2,
    range: 5,
    cooldownTicks: 24,
    knockback: 1,
    projectileSpeed: 14,
    onHit: { status: 'electrified', ticks: 45 },
  },
}

/** Throwables: lobbed as a projectile that applies its `onLand` effect. */
export interface ThrowableDef {
  id: string
  name: string
  speed: number
  range: number
  damage: number
  onLand: AreaEffect
  cooldownTicks: number
}

// The element throwables (molotov / freezeGrenade / chloroform / banana /
// gasGrenade) were CULLED — the grenade is the one thing you throw now. The
// `AreaEffect` union deliberately keeps its `fire` and `status` arms: nothing
// in this table produces them today, but fire still arrives from barrels,
// `ignite` objects and the `incendiary` mod, and statuses still arrive from
// weapon `onHit`, so the throw pipeline stays general rather than being
// narrowed to `explode` and having to be widened again.
export const THROWABLES: Record<string, ThrowableDef> = {
  grenade: { id: 'grenade', name: 'Grenade', speed: 8, range: 6, damage: 0, onLand: { kind: 'explode', radius: 2.2, damage: 40, breach: 1.8 }, cooldownTicks: 25 },
}

export interface ConsumableDef {
  id: string
  name: string
  heal?: number
  /** A self status applied on use (e.g. a stimulant → `hasted`). */
  onUse?: StatusApply
}

/**
 * EMPTY BY DECISION, not by accident. bandage / medkit / burger / adrenaline
 * were culled, and they were the whole consumable class — so there is no
 * item-based healing or item-based self-buff in the game any more. Healing now
 * comes only from passive regen (systems/regen.ts) and the `lifesteal` weapon
 * mod.
 *
 * The table, the `ConsumableDef` shape and every consumer of them are kept: the
 * item pipeline dispatches on data (`itemClass` → 'consumable' → `consumeActive`
 * → heal/onUse), so a future consumable is one line here and nothing else. An
 * id that is NOT in this table classes as 'unknown' and is inert — it cannot be
 * used, and no code path indexes this table unguarded (see the `itemClass`
 * gate in systems/interaction.ts `collect` and the `if (!def) return false` in
 * systems/inventory.ts `consumeActive`). That is what makes an old save or an
 * older peer's snapshot carrying `medkit` harmless rather than a crash.
 */
export const CONSUMABLES: Record<string, ConsumableDef> = {}

export type ItemClass = 'melee' | 'ranged' | 'throwable' | 'consumable' | 'key' | 'cash' | 'unknown'

/** What kind of thing an item id is — the switch every use-rule dispatches on. */
export const itemClass = (itemId: string): ItemClass => {
  if (itemId === 'cash') return 'cash'
  if (itemId === 'canister') return 'key'
  // Wing keycards ('keycard' or 'keycard.<wing>[.<name>]'): a key-class item, so they
  // ignore slot limits, survive a down (recover keeps only 'key' items), and
  // stay behind at the exit (nextFloor drops every key item). See interaction.ts.
  if (itemId === 'keycard' || itemId.startsWith('keycard.')) return 'key'
  if (WEAPONS[itemId]) return WEAPONS[itemId].kind
  if (THROWABLES[itemId]) return 'throwable'
  if (CONSUMABLES[itemId]) return 'consumable'
  return 'unknown'
}

/** `east-annex` → "East Annex": every word of an id, capitalized. */
const titleCase = (id: string): string =>
  id
    .split(/[._-]/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')

/** A wing keycard's id: `keycard.<wing>.<name>`, the name being what the
 * objective banner calls the building it opens, spaces written as `_`. The id
 * carries the name so a joiner's hotbar, which sees only item ids, names it too.
 * Without a name the card falls back to its wing: `keycard.wing14`. */
export const keycardId = (wing: string, name?: string): string =>
  name ? `keycard.${wing}.${name.replace(/ /g, '_')}` : `keycard.${wing}`

/** `keycard.wing14.essence_lab` → "Essence lab keycard"; `keycard.wing14` →
 * "Wing 14 keycard"; any other suffix is title-cased; bare `keycard` → "Keycard". */
const keycardName = (itemId: string): string => {
  const [wingId, ...rest] = itemId.slice('keycard.'.length).split('.')
  const name = rest.join('.').replace(/_/g, ' ').trim()
  if (name) return `${name.charAt(0).toUpperCase()}${name.slice(1)} keycard`
  const wing = titleCase(wingId.replace(/^wing(\d+)$/, 'wing.$1'))
  return wing ? `${wing} keycard` : 'Keycard'
}

/** The player-facing name of any item id: the one source for every label the
 * HUD, hotbar, inspect card and seal toast show. An unregistered id (a retired
 * item from an old snapshot) is title-cased rather than shown raw. */
export const itemName = (itemId: string): string => {
  const c = itemClass(itemId)
  switch (c) {
    case 'melee':
    case 'ranged':
      return WEAPONS[itemId].name
    case 'throwable':
      return THROWABLES[itemId].name
    case 'consumable':
      return CONSUMABLES[itemId].name
    case 'cash':
      return 'Scrip'
    case 'key':
      return itemId === 'canister' ? 'Specimen Canister' : keycardName(itemId)
    case 'unknown':
      return titleCase(itemId)
  }
}
