// Pure builder for the LOADOUT panel — the "detailed gun + mods" readout shown on
// the pause and death screens. Given a player entity it produces a DOM-free view
// model: the equipped weapon's name/kind/glyph, its BASE vs EXECUTED stats (so
// the player sees exactly what their build fires), one coloured chip per
// applied mod in firing order with its verdict (working, inert, stowed, or
// downside-only), and the bullet-behavior badges the fire path will run.
//
// It reuses the sim's single sources of truth — WEAPONS (data/items), MODS
// (data/mods), `weaponStack` (systems/inventory) for the equipped stack's mod
// list, `executedPull`/`modVerdict` (systems/modEffect) for what fires, and
// `modPickupColor` (render/modColors) for each mod's signature gem hue — so the
// panel never re-derives balance numbers or colours. Kept pure so it is unit-
// tested exhaustively and the panel just paints the result.

import type { Entity } from '../game/entity'
import { WEAPONS, type WeaponDef } from '../game/data/items'
import { MODS, modSays, type ModRarity } from '../game/data/mods'
import type { DraftLoadout } from '../game/systems/draft'
import { weaponStack } from '../game/systems/inventory'
import { executedCycle, executedPull, executedShot, modVerdict, STOWED_VERDICT, turnBehind, withPick, type ExecutedPull, type ExecutedShot, type ModVerdict, type Turn } from '../game/systems/modEffect'
import { cycleCasts, sequenceShape } from '../game/systems/modSequence'
import { modRimColor } from '../render/modColors'
import { SIM_RATE } from '../game/types'
import { stowedWords } from './swapWords'

/** A 0xRRGGBB number → a `#rrggbb` CSS string (single conversion point). */
export const toCssHex = (n: number): string => `#${(n & 0xffffff).toString(16).padStart(6, '0')}`

/** One stat, shown as base → resolved so a mod's effect on it is visible. */
export interface LoadoutStat {
  key: string
  label: string
  baseText: string
  resolvedText: string
  /** True when the mods moved this stat (drives the "changed" accent). */
  changed: boolean
  /** True when a higher number is better (arrow/colour direction). */
  higherBetter: boolean
  /** +1 improved, -1 worsened, 0 unchanged (relative to higherBetter). */
  direction: -1 | 0 | 1
}

/** One applied mod, as a coloured chip. */
export interface LoadoutMod {
  id: string
  name: string
  icon: string
  desc: string
  stacks: number
  rarity: ModRarity
  /** Its gem's colour as `#rrggbb`, light enough for a card (modRimColor). */
  color: string
  /** What the mod does on this weapon when it fires. */
  verdict: ModVerdict
}

/** A resolved bullet-behavior badge (pierce/bounce/explosive/element/…). */
export interface LoadoutBehavior {
  key: string
  icon: string
  label: string
}

export interface LoadoutModel {
  weaponId: string
  name: string
  kind: 'melee' | 'ranged'
  /** True for bare fists / a missing weapon — mods are empty, stats are innate. */
  unarmed: boolean
  glyph: string
  /** A wand of two or more casts: stats and effects describe the next shot
   * only, since each cast fires just its own mods. One cast: every shot. What is
   * swung is not shot. */
  statsScope: 'every shot' | 'next shot' | 'next swing'
  stats: LoadoutStat[]
  /** Everything one pull (or swing) sends out, in the order it leaves. */
  pull: PelletKind[]
  mods: LoadoutMod[]
  behaviors: LoadoutBehavior[]
}

const round = (n: number, dp = 0): number => {
  const f = 10 ** dp
  return Math.round(n * f) / f
}

/** Shots per second from a cooldown in ticks (SIM_RATE ticks/sec). */
const fireRate = (cooldownTicks: number): number => SIM_RATE / Math.max(1, cooldownTicks)
const degrees = (rad: number): number => (rad * 180) / Math.PI
const perSecond = (n: number): string => `${round(n, 1)}/s`
const inDegrees = (n: number): string => `${round(n)}°`
const tenths = (n: number): string => String(round(n, 1))

/** `resolved` may list one value per cast of a sequenced pull (they can differ,
 * e.g. one cast carrying Barrage): distinct values print as `a/b`, and the
 * arrow points one way only when every cast moved that way. */
const makeStat = (
  key: string,
  label: string,
  base: number,
  resolved: number | readonly number[],
  higherBetter: boolean,
  fmt: (n: number) => string,
): LoadoutStat => {
  const values = [...new Set((typeof resolved === 'number' ? [resolved] : resolved).map((n) => round(n, 3)))]
  const b = round(base, 3)
  const changed = values.some((v) => v !== b)
  const up = values.some((v) => v > b)
  const down = values.some((v) => v < b)
  const better = up && !down ? 1 : down && !up ? -1 : 0
  const direction = (higherBetter ? better : -better) as -1 | 0 | 1
  return { key, label, baseText: fmt(base), resolvedText: values.map(fmt).join('/'), changed, higherBetter, direction }
}

/** Pellets of one pull that hit equally hard. */
export interface PelletKind {
  pellets: number
  damage: number
}
/** What a pull throws, in words: "14", "5×7", "3×11 + 2×7". A Scatter Funnel deals its
 * five pellets out over two casts, and "11/7 ×5" was read as five of each. */
export const pullWords = (pull: readonly PelletKind[]): string => {
  const counted = pull.some((k) => k.pellets > 1)
  return pull.map((k) => (counted ? `${k.pellets}×${k.damage}` : String(k.damage))).join(' + ')
}
const kindsOf = (casts: readonly ExecutedShot[]): PelletKind[] => {
  const kinds = new Map<number, number>()
  for (const c of casts) kinds.set(round(c.damage), (kinds.get(round(c.damage)) ?? 0) + (c.pellets ?? 1))
  return [...kinds].map(([damage, pellets]) => ({ pellets, damage }))
}

/**
 * The verdict for mod `modId` on `self`'s weapon, or undefined when `self` holds
 * no real weapon. A mod `self` does not carry yet is judged as if picked up,
 * which is what the draft and a pickup's inspect card need.
 */
export const selfModVerdict = (self: Entity | undefined, modId: string): ModVerdict | undefined => {
  const def = self?.combat && WEAPONS[self.combat.weapon]
  if (!def || def.id === 'fists') return undefined
  return modVerdict(def, weaponStack(self!)?.mods ?? [], modId)
}

/** What walking over a mod got them, `but`: what is wrong with it, if anything is, and
 * `does`: what it did to their gun, where nothing is wrong. */
export interface Found {
  what: string
  but?: string
  does?: string
}
/** `gun`: theirs, as it was before (gunMemory.ts). */
export const foundWords = (finder: Entity, modId: string, maxed: boolean, gun?: DraftLoadout): Found => {
  const mod = MODS[modId]
  const name = `${mod?.icon ?? '🔧'} ${mod?.name ?? modId}`
  if (maxed) return { what: name, but: 'MAXED' }
  const verdict = selfModVerdict(finder, modId)
  if (verdict && verdict.kind !== 'live') return { what: `Got ${name}`, but: verdict.reason === STOWED_VERDICT.reason ? stowedWords() : verdict.reason }
  const does = gun && cardDoes(gun, modId)
  return { what: `Got ${name}`, ...(does && { does }) }
}

/** A shard, shrapnel or blast badge names the status its element applies. */
const carrying = (label: string, element: string | undefined): string => {
  const status = element ? MODS[element]?.onHit?.status : undefined
  return status ? `${label} · ${status}` : label
}

/** Bullet-behavior badges — only the effects the fire path executes, across
 * every cast of the pull (a two-cast shotgun pull can carry two elements). */
const buildBehaviors = (casts: readonly ExecutedShot[]): LoadoutBehavior[] => {
  const out: LoadoutBehavior[] = []
  const add = (x: LoadoutBehavior): void => {
    if (!out.some((o) => o.key === x.key && o.label === x.label)) out.push(x)
  }
  for (const r of casts) {
    const b = r.behavior
    if (b) {
      if (b.pierce > 0) add({ key: 'pierce', icon: '🏹', label: `Pierce ×${b.pierce}` })
      if (b.bounce > 0) add({ key: 'bounce', icon: '🪃', label: `Bounce ×${b.bounce}` })
      if (b.homing > 0) add({ key: 'homing', icon: '🧲', label: 'Homing' })
      const c = r.carries ?? {}
      if (b.explodeRadius > 0) add({ key: 'explosive', icon: '💣', label: carrying(`Explosive (${b.explodeDamage})`, c.explode) })
      if (b.split > 0) add({ key: 'split', icon: '✳️', label: carrying(`Split ×${b.split}`, c.split) })
      if (b.splinter > 0) add({ key: 'splinter', icon: '🔪', label: carrying(`Splinter ×${b.splinter}`, c.splinter) })
      if (b.lifestealFrac > 0) add({ key: 'lifesteal', icon: '🩸', label: `Lifesteal ${Math.round(b.lifestealFrac * 100)}%` })
    }
    if (r.onHit) add({ key: 'onhit', icon: '✨', label: `${r.onHit.status} on hit` })
    for (const t of r.triggers) add({ key: `trigger:${t.event}`, icon: '☠️', label: carrying(`On ${t.event}: blast`, t.explode?.element) })
  }
  return out
}

/** The same body with its gun as it will be once some moves are through. */
export const inOrder = (e: Entity, order: <T>(mods: readonly T[]) => T[]): Entity => {
  const stack = weaponStack(e)
  if (!stack?.mods) return e
  const inventory = e.loadout!.inventory.map((s) => (s === stack ? { ...s, mods: order(stack.mods!) } : s))
  return { ...e, loadout: { ...e.loadout!, inventory } }
}

/** The rows of one trigger pull, each beside what the bare weapon does. */
const statsOf = (def: WeaponDef, pull: ExecutedPull): LoadoutStat[] => {
  const base = executedShot(def, [])
  const casts = pull.casts
  const kinds = kindsOf(casts)
  const damage = makeStat('damage', 'Damage', base.damage, casts.map((c) => c.damage), true, (n) => String(round(n)))
  const stats: LoadoutStat[] = [
    { ...damage, resolvedText: kinds.length > 1 ? pullWords(kinds) : String(kinds[0].damage) },
    makeStat('fireRate', 'Fire rate', fireRate(base.cooldownTicks), fireRate(pull.cooldownTicks), true, perSecond),
  ]
  if (def.kind === 'ranged') {
    // No Knockback row: a bullet's shove is fixed, whatever the mods say.
    stats.push(makeStat('pellets', 'Pellets', base.pellets!, pull.pellets!, true, (n) => String(round(n))))
    // Spread is the width of the fan; a lone pellet always flies straight.
    if (pull.pellets! > 1) stats.push(makeStat('spread', 'Spread', degrees(base.spread ?? 0), degrees(pull.fan!), false, inDegrees))
    stats.push(makeStat('speed', 'Bullet speed', base.projectileSpeed!, casts.map((c) => c.projectileSpeed!), true, tenths))
    stats.push(makeStat('range', 'Range', def.range, def.range, true, (n) => `${round(n)}t`))
    // No 'Magazine' row: guns carry no ammo, so there is no round count to show.
  } else {
    stats.push(makeStat('knockback', 'Knockback', base.knockback!, casts[0].knockback!, true, tenths))
    stats.push(makeStat('range', 'Reach', def.range, def.range, true, (n) => `${round(n, 1)}t`))
    if (def.durability) stats.push(makeStat('dura', 'Durability', def.durability, def.durability, true, (n) => String(round(n))))
  }
  return stats
}

/** One number a card would move on somebody's gun: "14" to "28", in " dmg". */
export interface CardSum {
  key: string
  from: string
  to: string
  unit: string
  /** 1 is better for whoever holds it, whichever way the number goes. */
  direction: -1 | 0 | 1
}

const mean = (list: readonly number[]): number => list.reduce((sum, n) => sum + n, 0) / list.length

/** What a card can move, and one number for a whole cycle of pulls that are not all
 * the same. A row's words are the pause card's own. */
const SUMS: { key: string; unit: string; overall: (cycle: readonly ExecutedPull[]) => number; fmt: (n: number) => string; lower?: true }[] = [
  {
    key: 'damage',
    unit: ' dmg',
    overall: (cycle) => mean(cycle.map((p) => p.casts.reduce((sum, c) => sum + round(c.damage) * (c.pellets ?? 1), 0))),
    fmt: (n) => String(round(n)),
  },
  { key: 'fireRate', unit: '', overall: (cycle) => fireRate(mean(cycle.map((p) => p.cooldownTicks))), fmt: perSecond },
  { key: 'spread', unit: ' spread', overall: (cycle) => degrees(mean(cycle.map((p) => p.fan ?? 0))), fmt: inDegrees, lower: true },
  { key: 'speed', unit: ' shot speed', overall: (cycle) => mean(cycle.flatMap((p) => p.casts.map((c) => c.projectileSpeed ?? 0))), fmt: tenths },
  { key: 'knockback', unit: ' knockback', overall: (cycle) => mean(cycle.map((p) => p.casts[0].knockback ?? 0)), fmt: tenths },
]

/** What a second copy adds to the shot that carries the first. The first copy has none
 * of it to count from, and says in words what it does. */
const COPIES: { key: string; unit: string; of: (shot: ExecutedShot) => number; fmt: (n: number) => string }[] = [
  { key: 'pierce', unit: ' pierced', of: (s) => s.behavior?.pierce ?? 0, fmt: String },
  { key: 'bounce', unit: ' bounces', of: (s) => s.behavior?.bounce ?? 0, fmt: String },
  { key: 'homing', unit: '°/s turn', of: (s) => (s.behavior?.homing ?? 0) * SIM_RATE, fmt: (n) => String(Math.round((n * 180) / Math.PI)) },
  { key: 'explodeDamage', unit: ' blast dmg', of: (s) => s.behavior?.explodeDamage ?? 0, fmt: String },
  { key: 'explodeRadius', unit: ' tiles reach', of: (s) => s.behavior?.explodeRadius ?? 0, fmt: tenths },
  { key: 'split', unit: ' shards', of: (s) => s.behavior?.split ?? 0, fmt: String },
  { key: 'splinter', unit: ' shrapnel', of: (s) => s.behavior?.splinter ?? 0, fmt: String },
  { key: 'lifesteal', unit: '% healed', of: (s) => (s.behavior?.lifestealFrac ?? 0) * 100, fmt: (n) => String(Math.round(n)) },
  { key: 'killBlast', unit: ' blast dmg', of: (s) => Math.max(0, ...s.triggers.map((t) => t.explode?.damage ?? 0)), fmt: String },
]

/**
 * What taking `modId` would move on this gun, in the pause card's own words. A gun
 * whose shots are not all alike has no one number there ("next shot"), and a card
 * has to say what it is worth over all of them: that is the average, marked "~".
 * An element ends a shot, so whatever is taken after it starts another one, and the
 * gun has to recharge behind the last.
 */
export const cardSums = ({ weapon, mods }: DraftLoadout, modId: string): CardSum[] => {
  if (weapon.id === 'fists') return []
  const cycles = [mods, withPick(weapon, mods, modId)].map((list) => executedCycle(weapon, list))
  const added = COPIES.flatMap(({ key, unit, of, fmt }): CardSum[] => {
    const [was, is] = cycles.map((cycle) => Math.max(...cycle.flatMap((p) => p.casts.map(of))))
    const [from, to] = [fmt(was), fmt(is)]
    return was > 0 && from !== to ? [{ key, from, to, unit, direction: is > was ? 1 : -1 }] : []
  })
  const moved = SUMS.flatMap(({ key, unit, overall, fmt, lower }): CardSum[] => {
    const words = cycles.map((cycle) => {
      const said = cycle.map((pull) => (key === 'damage' ? pullWords(kindsOf(pull.casts)) : statsOf(weapon, pull).find((s) => s.key === key)?.resolvedText))
      return said.every((w) => w === said[0]) ? said[0] : null
    })
    // A lone pellet has no spread to widen, and a swing no shot to speed up.
    if (words.includes(undefined)) return []
    const [was, is] = cycles.map(overall)
    const averaged = words.includes(null)
    const [from, to] = [was, is].map((n, i) => (words[i] === null ? '~' : '') + (averaged ? fmt(n) : words[i]!))
    if (from === to || (averaged && fmt(was) === fmt(is))) return []
    const better = Math.sign(is - was) as -1 | 0 | 1
    return [{ key, from, to, unit, direction: (lower ? -better : better) as -1 | 0 | 1 }]
  })
  return [...added, ...moved]
}

/** Up or down, in every line that says what a card moves. */
export const arrow = (dir: -1 | 0 | 1): string => (dir > 0 ? '▲' : dir < 0 ? '▼' : '')
const nth = (n: number): string => (n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`)
/** "every 2nd shot": what a card behind an element rides. */
export const turnWords = ({ every }: Turn, { kind }: WeaponDef): string => `every ${nth(every)} ${kind === 'melee' ? 'swing' : 'shot'}`

/** The most numbers a line in the middle of a fight is asked to hold. */
const MOST_SUMS = 2
/** What a card does to a gun, in one line: "14 → 18 dmg ▲ 1.7 → 1.5/s ▼" in the words of
 * the dealt cards, or what it does to a shot where it moves no number. */
export const cardDoes = (gun: DraftLoadout, modId: string): string | undefined => {
  const brief = MODS[modId]?.brief
  const turn = brief ? turnBehind(gun.weapon, gun.mods, modId) : undefined
  // What it is for comes first. One line may be all there is room for.
  const sums = cardSums(gun, modId)
    .filter((s) => !brief || COPIES.some(({ key }) => key === s.key))
    .sort((a, b) => b.direction - a.direction)
    .slice(0, turn ? 1 : MOST_SUMS)
  const said = sums.map(({ from, to, unit, direction }) => `${to.endsWith('/s') ? from.replace(/\/s$/, '') : from} → ${to}${unit} ${arrow(direction)}`.trim())
  // A wide space between two of them, and where the line has to fold, it folds there.
  const does = said.map((s) => s.replaceAll(' ', '\u00a0')).join('\u2003') || brief
  return turn ? `${does}, ${turnWords(turn, gun.weapon)}` : does
}

/**
 * Build the loadout view model for a player entity, or `null` when it holds no
 * weapon component at all (nothing to show). Bare fists / an unknown weapon id
 * resolve as `unarmed` with innate stats and no mods — never a crash or a blank.
 */
export const buildLoadout = (e: Entity | undefined): LoadoutModel | null => {
  if (!e || !e.combat) return null
  const wid = e.combat.weapon
  const def = WEAPONS[wid] ?? WEAPONS.fists
  const unarmed = !wid || wid === 'fists' || !WEAPONS[wid]

  const stack = weaponStack(e)
  const mods = unarmed ? [] : (stack?.mods ?? [])
  // The whole next trigger pull: every cast in it, its pellet split and its
  // cooldown (the wrap recharge included), as the fire path runs it.
  const pull = executedPull(def, mods, stack?.castIndex ?? 0)

  // Chips in firing order: the list order, stowed mods last.
  const chips: LoadoutMod[] = mods
    .filter((m) => MODS[m.id] && m.stacks > 0)
    .map((m) => {
      const d = MODS[m.id]
      return {
        id: d.id,
        name: d.name,
        icon: d.icon,
        desc: modSays(d),
        stacks: m.stacks,
        rarity: d.rarity,
        color: toCssHex(modRimColor(d.id)),
        verdict: modVerdict(def, mods, d.id),
      }
    })

  return {
    weaponId: def.id,
    name: unarmed ? 'Unarmed' : def.name,
    kind: def.kind,
    unarmed,
    glyph: def.kind === 'ranged' ? '🔫' : unarmed ? '👊' : '🗡️',
    statsScope: cycleCasts(mods, sequenceShape(def)) <= 1 ? 'every shot' : def.kind === 'melee' ? 'next swing' : 'next shot',
    stats: statsOf(def, pull),
    pull: kindsOf(pull.casts),
    mods: chips,
    behaviors: buildBehaviors(pull.casts),
  }
}
