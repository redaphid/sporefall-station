/**
 * A cell of floor that is on fire. Phosphor: it burns green out here. It used to
 * be three nested diamonds, painted over whoever was standing in it.
 *
 * Tongues lick up behind a body and short ones lap at its shins, so you can see who
 * is in there. Under them the floor itself is alight, to the edge of the cell and no
 * further: that is where it hurts, however high the flames are. How high they are
 * says how long it has left.
 *
 * Procedural, like the cloud it must never be taken for (sporeCloud.ts): upright,
 * pointed, white-hot and quick, where that is low, round and slow.
 */

import type { Container, Texture } from 'pixi.js'
import type { Entity } from '../game/entity'
import { FIRE_FUEL } from '../game/systems/fire'
import { TILE_PX } from './art'
import { bakeClip, CellLayer, ClipBook, hash, screenAt, type CellKind, type ClipFrame, type Half } from './cellClips'

/** The one line to change to have the pack's drawn flame back ('diamonds'). */
export const FIRE_LOOK = 'licks' as 'licks' | 'diamonds'

/** A row of tongues: where they have their feet (world pixels below the middle of
 * the cell), how tall and how wide they grow, and how hot their hearts are. */
interface Row {
  half: Half
  tongues: number
  foot: readonly [number, number]
  tall: readonly [number, number]
  wide: readonly [number, number]
  heat: number
}
const ROWS: readonly Row[] = [
  { half: 'behind', tongues: 3, foot: [-12, -8], tall: [30, 42], wide: [5, 7.5], heat: 0.92 },
  { half: 'behind', tongues: 3, foot: [-3, 2], tall: [22, 32], wide: [4.5, 6.5], heat: 1 },
  { half: 'front', tongues: 4, foot: [9, 14], tall: [11, 19], wide: [2.8, 4.2], heat: 0.96 },
]

/** THE tunable table, in world pixels and sim ticks. */
export const FLAME = {
  /** One clip per seed, picked by eye off a contact sheet of thirty. */
  seeds: [8, 11, 17, 26],
  frames: 16,
  ticksPerFrame: 2,
  /** Side of one flame pixel: the hi-res pack's character pixel. */
  px: 0.5,
  /** Index 0 is no pixel; then cold to white-hot; the last two are the floor,
   * scorched and alight. */
  tones: [0, 0x1d4a4f, 0x1f9a66, 0x43e07a, 0xa6ffbe, 0xf3f7ea, 0x10201a, 0x0f5a45],
  /** The heat at which each tone gives way to the next. */
  heat: [0.08, 0.22, 0.4, 0.66, 0.86],
  bedAlpha: 0.55,
  /** How far the bed's edge is eaten into, and how wide the scorched rim is. */
  bedRag: 2.5,
  rim: 3,
  /** The heights it burns at: nearly out, on its way, and full. */
  levels: [0.42, 0.7, 1],
  /** At the lowest, the share of its tongues that are out. */
  dead: 0.35,
  /** Ticks it takes to flare up. It starts on its way, never low: low means that it
   * is nearly out, and people walk on the strength of it. */
  catches: 3,
  /** Ticks left when it starts to sink, and when it is nearly out. */
  sinks: [90, 40],
  /** Ticks the last of it takes to go. */
  out: 6,
  /** Sparks climbing off a cell. */
  sparks: 4,
} as const

const FULL = FLAME.levels.length - 1
const BED = FLAME.tones.length - 1
const CHAR = BED - 1
const [SPARK, SPARK_COLD] = [4, 3]

const G = 1 / FLAME.px
const TAU = Math.PI * 2
const HALF_W = Math.ceil(26 * G)
const UP = Math.ceil(76 * G)
const DOWN = Math.ceil((TILE_PX / 2 + 2) * G)
const W = HALF_W * 2 + 1
const H = UP + DOWN

const between = ([lo, hi]: readonly [number, number], u: number): number => lo + (hi - lo) * u

/** Half-width of a tongue `v` of the way up it, of 1: a rounded foot, a belly a
 * fifth of the way up, and a point. */
const girthAt = (v: number): number => {
  if (v < 0) return 0.7 * Math.sqrt(Math.max(0, 1 - (v / FOOT) ** 2))
  if (v < 0.2) return 0.7 + 0.3 * Math.sin((v / 0.2) * (Math.PI / 2))
  return ((1 - v) / 0.8) ** 0.95
}
/** How far below its foot a tongue rounds off, of its height. */
const FOOT = 0.07

const REACH = (TILE_PX / 2) * G
/** How far each pixel of the bed lies in from its nibbled edge, by seed: the edge
 * does not move, and it is most of the work. */
const rims = new Map<number, Float64Array>()
const rimOf = (seed: number): Float64Array => {
  const known = rims.get(seed)
  if (known) return known
  // A bite is a few pixels long: some take two world pixels off the edge, some none.
  const bite = (side: number, along: number, long: number): number => hash(seed, 2000 + side * 100 + Math.floor((along + REACH) / long) + long * 1000)
  const eaten = (side: number, along: number): number => FLAME.bedRag * bite(side, along, 5) * bite(side + 2, along, 2)
  const along = Array.from({ length: REACH * 2 }, (_, i) => i - REACH)
  const [left, right, top, bottom] = [0, 1, 4, 5].map((side) => along.map((at) => eaten(side, at)))
  const rim = new Float64Array((REACH * 2) ** 2)
  along.forEach((y, j) =>
    along.forEach((x, i) => {
      const inX = (REACH - Math.abs(x + 0.5)) * FLAME.px - (x < 0 ? left : right)[j]
      const inY = (REACH - Math.abs(y + 0.5)) * FLAME.px - (y < 0 ? top : bottom)[i]
      rim[j * REACH * 2 + i] = Math.min(inX, inY)
    }),
  )
  rims.set(seed, rim)
  return rim
}

/** The floor that is alight: all of the cell and never past it, scorched and nibbled
 * at the rim, glowing in patches that crawl towards the middle. */
const layBed = (tones: Uint8Array, seed: number, at: number): void => {
  const rim = rimOf(seed)
  const phase = TAU * (at + hash(seed, 3000))
  for (let y = -REACH, i = 0; y < REACH; y++) {
    const wave = 2 * Math.sin(y * 0.19)
    for (let x = -REACH; x < REACH; x++, i++) {
      const inside = rim[i]
      if (inside <= 0) continue
      const glow = Math.sin(phase + x * 0.23 + wave) * 0.25 + (inside - FLAME.rim) / 3
      tones[(UP + y) * W + HALF_W + x] = glow > screenAt(x + REACH, y + REACH) ? BED : CHAR
    }
  }
}

/** Rasterize frame `f` of one half of the clip grown from `seed`, at one of
 * FLAME.levels. The clip loops: frame `frames` would be frame 0 again. */
export const flameFrame = (seed: number, f: number, half: Half, level = FULL): ClipFrame => {
  const at = (((f % FLAME.frames) + FLAME.frames) % FLAME.frames) / FLAME.frames
  const size = FLAME.levels[level]
  const tones = new Uint8Array(W * H)
  if (half === 'behind') layBed(tones, seed, at)

  // What each pixel is short of white heat. Tongues that cross multiply it, so they
  // burn through each other instead of lying in a pile.
  const cold = new Float32Array(W * H).fill(1)
  const warm = (x: number, y: number, heat: number): void => {
    cold[y * W + x] *= 1 - Math.min(0.97, heat)
  }
  ROWS.forEach((row, r) => {
    if (row.half !== half) return
    for (let k = 0; k < row.tongues; k++) {
      const h = (i: number): number => hash(seed, 1000 * r + k * 16 + i)
      if (level === 0 && h(11) < FLAME.dead) continue
      const beat = 1 + Math.floor(h(2) * 2) // whole beats a clip, or it would not loop
      // In the back row the middle one stands tallest: a crown, not a pair of horns.
      const crown = r > 0 ? 1 : k === 1 ? 1.12 : 0.86
      const wide = between(row.wide, h(5)) * (0.6 + 0.4 * size)
      const tall = between(row.tall, h(3)) * crown * size * (0.8 + 0.2 * Math.sin(TAU * (at * beat + h(4)))) * G
      const footX = HALF_W + (((k + 0.5) / row.tongues - 0.5) * TILE_PX * 0.92 + (h(0) - 0.5) * 5) * G
      const footY = UP + between(row.foot, h(1)) * G
      for (let y = Math.max(0, Math.floor(footY - tall)); y < Math.min(H, footY + tall * FOOT); y++) {
        const v = (footY - y) / tall
        const up = Math.max(0, v)
        // Two waves run up it: one it leans with, and one that pinches it.
        const middle = footX + wide * 0.9 * up ** 1.3 * Math.sin(TAU * (at * beat - v * 0.7 + h(6))) * G
        const halfWide = wide * G * girthAt(v) * (1 + 0.25 * Math.sin(TAU * (at * beat * 2 - v * 1.6 + h(7))) * up)
        if (halfWide <= 0.4) continue
        // Hottest a little above the foot, where the phosphor lets go of the floor.
        const heart = row.heat * (1 - 0.75 * up) * (v < 0.1 ? 0.86 + v * 1.4 : 1)
        for (let x = Math.max(0, Math.ceil(middle - halfWide)); x <= Math.min(W - 1, middle + halfWide); x++) {
          warm(x, y, (1 - (Math.abs(x - middle) / halfWide) ** 1.8) * heart)
        }
      }
      // Off some of the tall ones a lick comes loose, rises and shrinks: a drop
      // standing on its round end.
      if (half === 'front' || h(10) > 0.55) continue
      const u = (at * beat + h(8)) % 1
      const round = wide * G * 0.42 * (1 - u) ** 0.7
      const [lickX, lickY] = [footX + wide * 0.9 * Math.sin(TAU * (u * 0.8 + h(9))) * G, footY - tall * (0.92 + 0.42 * u)]
      for (let y = Math.max(0, Math.ceil(lickY - round * 2.4)); y < Math.min(H, lickY + round); y++) {
        const dy = (y - lickY) / (y < lickY ? round * 2.4 : round)
        const taper = Math.max(0.05, 1 + Math.min(0, dy))
        for (let x = Math.max(0, Math.ceil(lickX - round)); x < Math.min(W, lickX + round); x++) {
          const d = ((x - lickX) / round) ** 2 / taper + dy * dy
          if (d < 1) warm(x, y, 0.62 * (1 - d) * (1 - u * 0.6))
        }
      }
    }
  })
  for (let y = 0, i = 0; y < H; y++) {
    for (let x = 0; x < W; x++, i++) {
      if (cold[i] === 1) continue
      const heat = 1 - cold[i] + (screenAt(x, y) - 0.5) * 0.07
      let tone = 0
      while (tone < FLAME.heat.length && heat > FLAME.heat[tone]) tone++
      if (tone > 0) tones[i] = tone
    }
  }

  for (let k = 0; half === 'behind' && k < FLAME.sparks; k++) {
    const h = (i: number): number => hash(seed, 5000 + k * 4 + i)
    const u = (at + h(0)) % 1
    if (u > 0.85) continue // it has gone out
    const x = Math.round(HALF_W + ((h(1) - 0.5) * TILE_PX * 0.8 + Math.sin(TAU * (at + h(2))) * 2) * G)
    const y = Math.round(UP - (14 + u * 34) * size * G)
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) tones[(y + dy) * W + x + dx] = u < 0.5 ? SPARK : SPARK_COLD
  }
  return { w: W, h: H, midX: HALF_W, midY: UP, tones }
}

const FIRE_BOOK = new ClipBook({
  variants: FIRE_LOOK === 'licks' ? FLAME.seeds.length : 0,
  frames: FLAME.frames,
  levels: FLAME.levels.length,
  bake: (variant, f, half, level) => bakeClip(flameFrame(FLAME.seeds[variant], f, half, level), FLAME.tones, 'phosphor-fire', { [BED]: FLAME.bedAlpha, [CHAR]: FLAME.bedAlpha }),
})
/** One half of clip `variant` at frame `f`, drawn now if it has not been yet. */
export const fireTexture = (variant: number, f: number, half: Half, level: number = FULL): Texture => FIRE_BOOK.exact(variant, f, half, level)

/** Which clip cell `id` plays at `tick`, which way round, and the frame of it. A
 * room is lit a row at a time, so ids in order must not make a pattern. */
export const fireClip = (id: number, tick: number): { variant: number; frame: number; mirror: boolean } => ({
  variant: Math.floor(hash(id, 1) * FLAME.seeds.length),
  frame: (Math.floor(tick / FLAME.ticksPerFrame) + Math.floor(hash(id, 2) * FLAME.frames)) % FLAME.frames,
  mirror: hash(id, 3) < 0.5,
})

/** How high it burns, as an index into FLAME.levels. */
export const fireLevel = (age: number, left: number): number =>
  Math.min(age < FLAME.catches ? 1 : FULL, left < FLAME.sinks[1] ? 0 : left < FLAME.sinks[0] ? 1 : FULL)

/** Ticks a fire has left. A friend's phone is not told its fuel and counts from when
 * it first saw it: come late, and it looks bigger than it is, never smaller. That
 * holds because every fire is lit with the same fuel and none is ever fed. */
export const fuelLeft = (e: Pick<Entity, 'fire'>, age: number): number => e.fire?.fuel ?? FIRE_FUEL - age

const FIRES: CellKind = {
  book: FIRE_BOOK,
  holds: (e) => FIRE_LOOK === 'licks' && e.archetype === 'fire',
  headStart: FLAME.catches,
  lingers: FLAME.out,
  tall: (UP * FLAME.px) / TILE_PX,
  anchor: { x: (HALF_W + 0.5) / W, y: (UP + 0.5) / H },
  look: ({ id, e, tick, age, gone }, half) => {
    const { variant, frame, mirror } = fireClip(id, tick)
    return {
      texture: FIRE_BOOK.lend(variant, frame, half, gone > 0 ? 0 : fireLevel(age, fuelLeft(e, age))),
      alpha: 1 - gone,
      scale: FLAME.px,
      mirror,
    }
  },
}

/** The fires on the ground. */
export class FireLayer extends CellLayer {
  constructor(root: Container) {
    super(root, FIRES)
  }
}
