/**
 * What comes out of a hatch the bog had grown over. It is a cloud, so it is drawn
 * as one: low, round and rolling, where a fire is upright and pointed. It used to
 * borrow the fire's flame, and people ran from the wrong thing.
 *
 * Procedural, on the hi-res pack's pixel grid, like steamPuff.ts. Each cell the
 * spores hold plays a looping clip of billows that well up from the floor, swell
 * and thin out; neighbours overlap, so a flooded room reads as one cloud. Which
 * clip a cell plays, and where in it, comes from its id and the tick, never
 * Math.random: every phone in the room breathes the same air.
 */

import { BufferImageSource, Rectangle, Sprite, Texture, type Container } from 'pixi.js'
import type { Entity } from '../game/entity'
import { TILE_PX } from './art'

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

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
const screenAt = (x: number, y: number): number => (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16

/** murmur3's finalizer over (a, k): well-mixed and deterministic. */
const hash = (a: number, k: number): number => {
  let x = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(k * 0x27d4eb2f + 0x165667b1, 0xc2b2ae35)
  x ^= x >>> 13
  x = Math.imul(x, 0xc2b2ae35)
  x ^= x >>> 16
  return (x >>> 0) / 0x100000000
}

const G = 1 / CLOUD.px
const HALF_W = Math.ceil((TILE_PX / 2 + CLOUD.jitter + CLOUD.radius[1]) * G) + 1
const UP = Math.ceil((TILE_PX / 2 + CLOUD.jitter + CLOUD.rise + CLOUD.radius[1]) * G) + 1
const DOWN = Math.ceil((TILE_PX / 2 + CLOUD.jitter + CLOUD.radius[1]) * G) + 1
const W = HALF_W * 2 + 1
const H = UP + DOWN

/** One frame: `w` x `h` indices into CLOUD.tones; the cell's centre is at
 * (`midX`, `midY`). */
export interface CloudFrame {
  w: number
  h: number
  midX: number
  midY: number
  tones: Uint8Array
}

/** Which half of a cell: what lies `behind` a body standing in it, or the row of
 * billows that rolls in `front`, over its boots. Fighting blind is for the
 * things that breathe it in, not for whoever is holding the phone. */
export type Half = 'behind' | 'front'

/** Rasterize frame `f` of one half of the clip grown from `seed`. The clip loops:
 * frame `frames` would be frame 0 again. */
export const cloudFrame = (seed: number, f: number, half: Half): CloudFrame => {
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
  const lobe = (turns: number, i: number): number =>
    Math.sin((hash(seed, 700 + i) + 0.1 * Math.sin((at01 + hash(seed, 710 + i)) * Math.PI * 2)) * Math.PI * 2 + turns)
  for (let y = 0; half === 'behind' && y < H; y++) {
    for (let x = 0; x < W; x++) {
      const [dx, dy] = [x - HALF_W, (y - UP) / 0.92]
      const a = Math.atan2(dy, dx)
      const reach = CLOUD.haze * girth * G * (1 + CLOUD.ragged * (0.5 * lobe(2 * a, 0) + 0.3 * lobe(3 * a, 1) + 0.2 * lobe(7 * a, 2)))
      const d = (dx * dx + dy * dy) / (reach * reach)
      if (d < 1 && screenAt(x, y) < CLOUD.veil * Math.min(1, (1 - d) * 1.5)) px[y * W + x] = SHADE
    }
  }
  // Back to front, each a ball with the light on its upper left: a heap of them
  // is a cloud, where one lit all over is a cushion.
  for (const { u, x: bx, foot, r } of billows) {
    const by = foot - CLOUD.rise * u * G
    const ry = r * CLOUD.squash
    const left = u < CLOUD.thins ? Math.min(1, u * 8) : (1 - u) / (1 - CLOUD.thins)
    for (let y = Math.max(0, Math.ceil(by - ry)); y < Math.min(H, by + ry); y++) {
      for (let x = Math.max(0, Math.ceil(bx - r)); x < Math.min(W, bx + r); x++) {
        const [nx, ny] = [(x - bx) / r, (y - by) / ry]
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

/** A frame as a texture: only the drawn part is kept (a third of the memory),
 * and it still anchors and scales as the whole frame. */
const bake = ({ w, h, tones }: CloudFrame): Texture => {
  let [x0, y0, x1, y1] = [w, h, 0, 0]
  tones.forEach((tone, i) => {
    if (tone === 0) return
    const [x, y] = [i % w, Math.floor(i / w)]
    ;[x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x + 1), Math.max(y1, y + 1)]
  })
  const [cw, ch] = [x1 - x0, y1 - y0]
  const rgba = new Uint8Array(cw * ch * 4)
  for (let i = 0; i < cw * ch; i++) {
    const tone = tones[(y0 + Math.floor(i / cw)) * w + x0 + (i % cw)]
    const c = CLOUD.tones[tone]
    if (tone > 0) rgba.set([c >> 16, (c >> 8) & 255, c & 255, 255], i * 4)
  }
  return new Texture({
    source: new BufferImageSource({
      resource: rgba,
      width: cw,
      height: ch,
      format: 'rgba8unorm',
      magFilter: 'nearest',
      // Drawn smaller than its own pixels (a plain screen with the shaders off),
      // nearest would keep every second one and lose the dither: slabs, not smoke.
      minFilter: 'linear',
    }),
    orig: new Rectangle(0, 0, w, h),
    trim: new Rectangle(x0, y0, cw, ch),
    label: 'spore-cloud',
  })
}

const baked = new Map<string, Texture>()
/** One half of clip `variant` at frame `f`, drawn the first time it is asked for. */
export const cloudTexture = (variant: number, f: number, half: Half): Texture => {
  const key = `${variant}:${f}:${half}`
  let tex = baked.get(key)
  if (!tex) baked.set(key, (tex = bake(cloudFrame(CLOUD.seeds[variant], f, half))))
  return tex
}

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

interface Cell {
  id: number
  halves: Record<Half, Sprite>
  /** Tick it was first seen, and the one it was last. */
  born: number
  seen: number
}

const HALVES: readonly Half[] = ['behind', 'front']

/** The spores on the ground, as sprites in `root` among the actors, sorted at the
 * back and front edges of their cell: whoever stands in one is in it to the knee. */
export class SporeLayer {
  private cells = new Map<number, Cell>()

  constructor(private readonly root: Container) {}

  /** `cut`: another world, floor or an earlier tick. What was in the air stays
   * there, and what is in the air here has been for a while. */
  update(entities: readonly Entity[], tick: number, alpha: number, cut: boolean): void {
    if (cut) this.clear()
    for (const e of entities) {
      if (e.archetype !== 'spore' || e.dead) continue
      const cell = this.cells.get(e.id)
      if (cell) cell.seen = tick
      else this.cells.set(e.id, { id: e.id, halves: this.hang(e), born: cut ? tick - CLOUD.grow : tick, seen: tick })
    }
    const t = tick + alpha
    for (const c of this.cells.values()) {
      const left = 1 - Math.max(0, t - c.seen - 1) / CLOUD.fade
      if (left <= 0) {
        this.drop(c)
        continue
      }
      const here = Math.min(1, Math.max(0, (t - c.born) / CLOUD.grow))
      const { variant, frame } = cloudClip(c.id, tick)
      for (const half of HALVES) {
        const s = c.halves[half]
        s.texture = cloudTexture(variant, frame, half)
        s.alpha = CLOUD.alpha * here * left
        // It wells up from the floor, and spreads as it thins.
        s.scale.set(CLOUD.px * (0.55 + 0.45 * here + 0.25 * (1 - left)))
      }
    }
  }

  private hang(e: Entity): Record<Half, Sprite> {
    const drift = cloudDrift(e.id)
    const one = (edge: number): Sprite => {
      const s = new Sprite()
      s.anchor.set((HALF_W + 0.5) / W, (UP + 0.5) / H)
      s.position.set(Math.round(e.pos.x * TILE_PX) + drift.x, Math.round(e.pos.y * TILE_PX) + drift.y)
      s.zIndex = e.pos.y + edge
      return this.root.addChild(s)
    }
    return { behind: one(-0.5), front: one(0.5) }
  }

  private drop(c: Cell): void {
    this.cells.delete(c.id)
    for (const half of HALVES) {
      this.root.removeChild(c.halves[half])
      c.halves[half].destroy()
    }
  }

  private clear(): void {
    for (const c of [...this.cells.values()]) this.drop(c)
  }
}
