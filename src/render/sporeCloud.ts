/**
 * What comes out of a hatch the bog had grown over. It is a cloud, so it is drawn
 * as one: low, round and rolling, where a fire is upright and pointed. It used to
 * borrow the fire's flame, and people ran from the wrong thing.
 *
 * Procedural, on the hi-res pack's pixel grid, like steamPuff.ts. Each cell the
 * spores hold plays a looping clip of billows that well up from the floor, swell
 * and thin out; neighbours overlap, so a flooded room reads as one cloud, and
 * every phone in it breathes the same air (cellClips.ts).
 */

import type { Container, Texture } from 'pixi.js'
import { TILE_PX } from './art'
import { bakeClip, CellLayer, ClipBook, hash, screenAt, type CellKind, type ClipFrame, type Half } from './cellClips'

/** THE tunable table, in world pixels and sim ticks. */
export const CLOUD = {
  /** One clip per seed, picked by eye off a contact sheet of many. */
  seeds: [3, 8, 14, 21],
  /** How big each of those grows: some cells bulge out of the cloud, some hang back. */
  girths: [0.9, 1.2, 0.96, 1.12],
  frames: 24,
  ticksPerFrame: 3,
  /** Side of one cloud pixel: the hi-res pack's character pixel. */
  px: 0.5,
  /** Billows a cell, on a grid of this many each way: edge to edge, so that
   * neighbouring cells melt into one cloud. */
  grid: 3,
  /** How far the grid's corners are drawn in, and how far it is turned. */
  round: 0.14,
  lean: 0.3,
  /** How far one strays from its place on the grid. */
  jitter: 4.5,
  /** How far it climbs over its life. */
  rise: 9,
  /** Radius as it wells up and at its fullest. */
  radius: [5.5, 13],
  /** Wider than tall: this one hugs the floor. */
  squash: 0.8,
  /** The haze they well up out of: its radius, how far its edge bulges and dips
   * from that, and how much of the floor it hides. */
  haze: 22,
  ragged: 0.34,
  veil: 0.62,
  /** How far a whole cell may hang off its tile. Tiles are in rows; clouds are not. */
  adrift: 5,
  /** The part of its life after which a billow thins out, dithered. */
  thins: 0.62,
  /** Spores adrift in it: bright specks that climb out of the top. */
  motes: 5,
  moteRise: 26,
  /** Index 0 is no pixel. */
  tones: [0, 0x4a3460, 0x9478b4, 0xdccbee, 0xffe9a0],
  alpha: 0.86,
  /** Ticks a cell takes to well up, and to thin out once its spores are spent. */
  grow: 12,
  fade: 24,
} as const

const SHADE = 1
const BODY = 2
const LIGHT = 3
const MOTE = 4

const G = 1 / CLOUD.px
const HALF_W = Math.ceil((TILE_PX / 2 + CLOUD.jitter + CLOUD.radius[1]) * G) + 1
const UP = Math.ceil((TILE_PX / 2 + CLOUD.jitter + CLOUD.rise + CLOUD.radius[1]) * G) + 1
const DOWN = Math.ceil((TILE_PX / 2 + CLOUD.jitter + CLOUD.radius[1]) * G) + 1
const W = HALF_W * 2 + 1
const H = UP + DOWN

/** Rasterize frame `f` of one half of the clip grown from `seed`. The clip loops:
 * frame `frames` would be frame 0 again. */
export const cloudFrame = (seed: number, f: number, half: Half): ClipFrame => {
  const at01 = (((f % CLOUD.frames) + CLOUD.frames) % CLOUD.frames) / CLOUD.frames
  const px = new Uint8Array(W * H)
  const n = CLOUD.grid
  const girth = CLOUD.girths[CLOUD.seeds.indexOf(seed as (typeof CLOUD.seeds)[number])] ?? 1
  const rows = half === 'front' ? [n - 1] : Array.from({ length: n - 1 }, (_, row) => row)
  const billows = rows.flatMap((row) => Array.from({ length: n }, (_, col) => row * n + col)).map((k) => {
    const h = (i: number): number => hash(seed, k * 8 + i)
    const u = (at01 + h(0)) % 1
    // The grid, its corners drawn in and the whole of it turned: nine in a square is a die.
    const [gx, gy] = [((k % n) + 0.5) / n - 0.5, (Math.floor(k / n) + 0.5) / n - 0.5]
    const pull = (1 - CLOUD.round * Math.min(Math.abs(gx), Math.abs(gy)) * n) * TILE_PX * girth
    const place = (at: number, j: number): number => at * pull + (h(j) * 2 - 1) * CLOUD.jitter
    return {
      u,
      x: HALF_W + (place(gx + gy * CLOUD.lean, 1) + Math.sin((at01 + h(3)) * Math.PI * 2) * 1.5) * G,
      foot: UP + place(gy - gx * CLOUD.lean, 2) * G,
      r: (CLOUD.radius[0] + (CLOUD.radius[1] - CLOUD.radius[0]) * Math.sin(Math.min(1, u * 1.6) * (Math.PI / 2)) * (0.5 + 0.5 * h(4))) * girth * G,
    }
  }).sort((a, b) => a.foot - b.foot)
  // The haze first, thickest over the middle of the cell and gone before its edge,
  // which bulges and dips: a round one on every tile adds up to a straight border.
  const [two, three, seven] = [0, 1, 2].map((i) => (hash(seed, 700 + i) + 0.1 * Math.sin((at01 + hash(seed, 710 + i)) * Math.PI * 2)) * Math.PI * 2)
  const size = CLOUD.haze * girth * G
  const [least, most] = [size * (1 - CLOUD.ragged), size * (1 + CLOUD.ragged)]
  for (let y = 0; half === 'behind' && y < H; y++) {
    const dy = (y - UP) / 0.92
    for (let x = 0; x < W; x++) {
      const dx = x - HALF_W
      const screen = screenAt(x, y)
      if (screen >= CLOUD.veil) continue
      // The part of the way out, squared, at which this pixel of the screen gives up.
      const ends = 1 - screen / (CLOUD.veil * 1.5)
      const far = dx * dx + dy * dy
      if (far >= ends * most * most) continue
      if (far >= ends * least * least) {
        // Only here does it matter how the edge bulges.
        const a = Math.atan2(dy, dx)
        const reach = size * (1 + CLOUD.ragged * (0.5 * Math.sin(two + 2 * a) + 0.3 * Math.sin(three + 3 * a) + 0.2 * Math.sin(seven + 7 * a)))
        if (far >= ends * reach * reach) continue
      }
      px[y * W + x] = SHADE
    }
  }
  // Back to front, each a ball with the light on its upper left: a heap of them
  // is a cloud, where one lit all over is a cushion.
  for (const { u, x: bx, foot, r } of billows) {
    const by = foot - CLOUD.rise * u * G
    const ry = r * CLOUD.squash
    const left = u < CLOUD.thins ? Math.min(1, u * 8) : (1 - u) / (1 - CLOUD.thins)
    for (let y = Math.max(0, Math.ceil(by - ry)); y < Math.min(H, by + ry); y++) {
      const ny = (y - by) / ry
      for (let x = Math.max(0, Math.ceil(bx - r)); x < Math.min(W, bx + r); x++) {
        const nx = (x - bx) / r
        const d = nx * nx + ny * ny
        if (d >= 1) continue
        const screen = screenAt(x, y)
        // Solid at the heart, dithered away at the rim and as it thins.
        if (screen > left * Math.min(1, (1 - d) * 1.7 + 0.05)) continue
        const bright = 0.5 - nx * 0.26 - ny * 0.4 + (screen - 0.5) * 0.42
        px[y * W + x] = bright > 0.76 ? LIGHT : bright > 0.26 ? BODY : SHADE
      }
    }
  }
  for (let k = 0; half === 'front' && k < CLOUD.motes; k++) {
    const h = (n: number): number => hash(seed, 500 + k * 4 + n)
    const u = (at01 + h(0)) % 1
    if (u > 0.9) continue // it has winked out
    const x = Math.round(HALF_W + ((h(1) - 0.5) * TILE_PX + Math.sin((at01 * 2 + h(2)) * Math.PI * 2) * 1.5) * G)
    const y = Math.round(UP + (4 - u * CLOUD.moteRise) * G)
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) if (y + dy >= 0 && y + dy < H) px[(y + dy) * W + x + dx] = MOTE
  }
  return { w: W, h: H, midX: HALF_W, midY: UP, tones: px }
}

const CLOUD_BOOK = new ClipBook({
  variants: CLOUD.seeds.length,
  frames: CLOUD.frames,
  levels: 1,
  bake: (variant, f, half) => bakeClip(cloudFrame(CLOUD.seeds[variant], f, half), CLOUD.tones, 'spore-cloud'),
})
/** One half of clip `variant` at frame `f`, drawn now if it has not been yet. */
export const cloudTexture = (variant: number, f: number, half: Half): Texture => CLOUD_BOOK.exact(variant, f, half, 0)

/** Which clip cell `id` plays at `tick`, and the frame of it. */
export const cloudClip = (id: number, tick: number): { variant: number; frame: number } => ({
  variant: (id >>> 0) % CLOUD.seeds.length,
  frame: ((Math.floor(tick / CLOUD.ticksPerFrame) + (id >>> 0) * 7) >>> 0) % CLOUD.frames,
})

/** Where cell `id`'s cloud hangs from the middle of its tile, in world pixels. */
export const cloudDrift = (id: number): { x: number; y: number } => ({
  x: Math.round((hash(id, 900) * 2 - 1) * CLOUD.adrift),
  y: Math.round((hash(id, 901) * 2 - 1) * CLOUD.adrift),
})

const SPORES: CellKind = {
  book: CLOUD_BOOK,
  holds: (e) => e.archetype === 'spore',
  headStart: CLOUD.grow,
  lingers: CLOUD.fade,
  anchor: { x: (HALF_W + 0.5) / W, y: (UP + 0.5) / H },
  drift: cloudDrift,
  look: ({ id, tick, age, gone }, half) => {
    const here = Math.min(1, Math.max(0, age / CLOUD.grow))
    const { variant, frame } = cloudClip(id, tick)
    return {
      texture: CLOUD_BOOK.lend(variant, frame, half, 0),
      alpha: CLOUD.alpha * here * (1 - gone),
      // It wells up from the floor, and spreads as it thins.
      scale: CLOUD.px * (0.55 + 0.45 * here + 0.25 * gone),
    }
  },
}

/** The spores on the ground: whoever stands in one is in it to the knee. */
export class SporeLayer extends CellLayer {
  constructor(root: Container) {
    super(root, SPORES)
  }
}
