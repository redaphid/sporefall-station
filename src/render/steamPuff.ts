/**
 * The puff of steam where fire meets water on a body: a flame that only dried a
 * soaked target (`steam`), or a burn put out by the tide or a dodge-roll
 * (`burnDoused`). One picture for all of them, because they say one thing: that
 * fire is spent. Procedural, on the hi-res pack's pixel grid, like skidDust.ts.
 *
 * The clip is a handful of variants, each a pure function of its seed and frame,
 * rasterized the first time it is needed and kept as textures. Which one a puff
 * plays comes from the entity and the tick, never Math.random, so every device
 * and replay boils the same cloud.
 *
 * Nothing here is remembered between frames: the layer shows whatever the
 * RenderView's event log still holds, so a slow frame that skips the event's own
 * tick cannot swallow the tell. (No last-tick cursor is needed: a puff's place in
 * its clip is just the view tick less the event's.)
 */

import { BufferImageSource, Container, Sprite, Texture } from 'pixi.js'
import type { TickEvents } from '../app/eventLog'
import type { Entity } from '../game/entity'
import { STEAM_GAP_TICKS } from '../game/systems/statusFx'
import { charFootPx } from './anim'
import { ARCHETYPE_SCALE, TILE_PX } from './art'

/** THE tunable table, in world pixels and sim ticks, for a 1x-scale body. */
export const STEAM = {
  /** One cloud per seed, picked by eye off a contact sheet of many. */
  seeds: [4, 9, 11, 16, 18, 19],
  /** Drawn on twos: a new frame every other tick. */
  frames: 13,
  ticksPerFrame: 2,
  /** Side of one steam pixel: the hi-res pack's character pixel, so the steam is
   * drawn at the same grain as the body it comes off. */
  px: 0.5,
  billows: 22,
  /** The last billow leaves the body this long after the first: a hiss, not a pop. */
  stagger: 10,
  /** Ticks one billow lives. */
  billowTicks: 20,
  /** They start up to this far either side of the body's centreline... */
  halfWidth: 10,
  /** ...between these heights above the feet (thigh to crown)... */
  from: [8, 34],
  /** ...and climb this much. */
  rise: [16, 40],
  /** Radius at birth and once spread. */
  radius: [3.4, 8],
  /** Taller than wide: vapour climbs in columns. */
  stretch: 1.3,
  /** Each pixel row slides sideways on a travelling wave, up to this far at the
   * top of the climb: the raster wobble of hot air. */
  wobble: 2.5,
  /** Water flung off the body: count, ticks aloft, sideways and upward speed. */
  drops: 8,
  dropTicks: 9,
  dropSide: [1.2, 2.6],
  dropUp: [1.4, 2.8],
  gravity: 0.3,
  /** Vapour density where the cloud begins and where it closes up. Between the two
   * it is dithered, so it thins the way a 16-bit one does. */
  wisp: 0.08,
  solid: 0.5,
  /** Index 0 is no pixel. */
  tones: [0, 0x86a2ad, 0xc4d8de, 0xf6fdff, 0x9fe8ff],
} as const

const SHADE = 1
const BODY = 2
const LIGHT = 3
const DROP = 4

/** Whole life of a puff, in ticks. Must stay under eventLog's EVENT_LOG_TICKS. */
export const STEAM_TICKS = STEAM.frames * STEAM.ticksPerFrame

/** One frame of a cloud: `w` x `h` indices into STEAM.tones, whose left column
 * and top row sit `left`, `top` steam pixels from the body's feet. */
export interface SteamFrame {
  w: number
  h: number
  left: number
  top: number
  tones: Uint8Array
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
const screenAt = (x: number, y: number): number => (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16

/** murmur3's finalizer over (a, b, k): well-mixed and deterministic. */
const hash = (a: number, b: number, k: number): number => {
  let x = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + k * 0x27d4eb2f, 0xc2b2ae35)
  x ^= x >>> 13
  x = Math.imul(x, 0xc2b2ae35)
  x ^= x >>> 16
  return (x >>> 0) / 0x100000000
}

const lerp = (range: readonly [number, number], t: number): number => range[0] + (range[1] - range[0]) * t

const G = 1 / STEAM.px // steam pixels per world pixel
const HALF_W = Math.ceil((10 + STEAM.dropSide[1] * STEAM.dropTicks) * G)
const TOP = Math.ceil((STEAM.from[1] + STEAM.rise[1] + STEAM.radius[1] * STEAM.stretch) * G)
const W = HALF_W * 2 + 1
/** Rows below the feet line: a landing drop is 4 steam pixels tall. */
const UNDER = 4
const H = TOP + UNDER

/** Rasterize frame `f` of the cloud grown from `seed`. */
export const steamFrame = (seed: number, f: number): SteamFrame => {
  const s = f * STEAM.ticksPerFrame
  const px = new Uint8Array(W * H)
  const put = (x: number, up: number, tone: number): void => {
    const i = (TOP - 1 - up) * W + x + HALF_W
    if (x >= -HALF_W && x <= HALF_W && up < TOP && up >= -UNDER) px[i] = tone
  }

  // Splat every billow into one density field, then read tones off the field: the
  // billows melt into a single cloud with a scalloped edge.
  const field = new Float32Array(W * TOP)
  for (let k = 0; k < STEAM.billows; k++) {
    const h = (n: number): number => hash(seed, 100, k * 8 + n)
    // Half of them burst off the body at once; the rest trail out.
    const born = Math.max(0, (k / STEAM.billows) * 2 - 1) * STEAM.stagger
    const u = (s + 1 - born) / STEAM.billowTicks
    if (u <= 0 || u >= 1) continue
    const ease = 1 - (1 - u) * (1 - u)
    // Alternate sides so the cloud wraps the body rather than leaning off it.
    const side = (k % 2 ? 1 : -1) * (0.15 + 0.85 * h(0)) * STEAM.halfWidth
    const bx = side * (1 + 0.5 * ease) * G
    const by = (lerp(STEAM.from, h(1)) + lerp(STEAM.rise, h(2)) * ease) * G
    const r = lerp(STEAM.radius, ease * (0.6 + 0.4 * h(3))) * G
    const dense = Math.min(1, 0.7 + u * 3) * (1 - u) * 0.95
    const ry = r * STEAM.stretch
    for (let y = Math.max(0, Math.ceil(by - ry)); y < Math.min(TOP, by + ry); y++) {
      for (let x = Math.ceil(bx - r); x <= bx + r; x++) {
        const q = 1 - ((x - bx) / r) ** 2 - ((y - by) / ry) ** 2
        if (q > 0) field[y * W + x + HALF_W] += dense * q * q
      }
    }
  }
  const at = (x: number, y: number): number => (x < 0 || x >= W || y < 0 || y >= TOP ? 0 : field[y * W + x])
  for (let y = 0; y < TOP; y++) {
    const slide = Math.round(Math.sin((y / G) * 0.32 - s * 0.55 + seed) * STEAM.wobble * G * (y / TOP))
    for (let c = 0; c < W; c++) {
      const v = field[y * W + c]
      if (v < STEAM.wisp) continue
      const x = c - HALF_W + slide
      const screen = screenAt(x, y)
      if (screen > (v - STEAM.wisp) / (STEAM.solid - STEAM.wisp)) continue
      // Lit from the upper left, like every sprite in the packs: a pixel whose
      // vapour thickens toward the lower right faces the light.
      const lit = at(c + 2, y - 2) - at(c - 2, y + 2)
      const bright = 0.5 + lit * 1.1 + Math.min(0.2, (v - 0.4) * 0.35) + (screen - 0.5) * 0.3
      put(x, y, bright > 0.7 ? LIGHT : bright > 0.3 ? BODY : SHADE)
    }
  }

  for (let k = 0; k < STEAM.drops && s <= STEAM.dropTicks; k++) {
    const h = (n: number): number => hash(seed, 100, 201 + k * 4 + n)
    const x = Math.round((k % 2 ? 1 : -1) * (3 + h(3) * 7 + lerp(STEAM.dropSide, h(0)) * s) * G)
    const up = Math.round((14 + h(2) * 14 + lerp(STEAM.dropUp, h(1)) * s - STEAM.gravity * s * s) * G)
    if (up < 0) continue // it has landed
    // 1 x 2 world px: a bead with a lit top.
    for (const dx of [0, 1]) for (let d = 0; d < 4; d++) put(x + dx, up - d, d === 0 ? LIGHT : DROP)
  }

  return { w: W, h: H, left: -HALF_W, top: -TOP + 1, tones: px }
}

/** One puff: where the body stood (tiles), whose it is, and when. */
export interface SteamPuff {
  x: number
  y: number
  id: number
  at: number
  /** Which cloud it plays, an index into STEAM.seeds. */
  variant: number
}

/** Newest puffs shown at once. A whole raid boiling in a burning flood still
 * costs a phone no more than this many sprites. */
export const MAX_PUFFS = 24

/** Every puff still in the air at view tick `t`, newest last. `log` is the
 * RenderView's event log, which keeps far more ticks than a puff lives. */
export const steamPuffs = (log: readonly TickEvents[], t: number, visible: (x: number) => boolean = () => true): SteamPuff[] => {
  const out: SteamPuff[] = []
  for (const { tick, events } of log) {
    if (!(t >= tick && t - tick < STEAM_TICKS)) continue
    for (const ev of events) {
      if ((ev.type !== 'steam' && ev.type !== 'burnDoused') || !visible(ev.x)) continue
      // Stepped, not hashed: ids run on through a crowd and a boiling body puffs
      // once per gap, so neither ever shows the same cloud twice running.
      const variant = ((ev.entityId + Math.floor(tick / STEAM_GAP_TICKS)) >>> 0) % STEAM.seeds.length
      out.push({ x: ev.x, y: ev.y, id: ev.entityId, at: tick, variant })
    }
  }
  return out.slice(-MAX_PUFFS)
}

/** Frame `f` as an RGBA texture. */
const bake = (frame: SteamFrame): Texture => {
  const rgba = new Uint8Array(frame.w * frame.h * 4)
  frame.tones.forEach((tone, i) => {
    if (tone === 0) return
    const c = STEAM.tones[tone]
    rgba.set([c >> 16, (c >> 8) & 255, c & 255, 255], i * 4)
  })
  return new Texture({
    source: new BufferImageSource({ resource: rgba, width: frame.w, height: frame.h, format: 'rgba8unorm', scaleMode: 'nearest' }),
  })
}

/** Shows the live puffs in world space, over the actors. Mounted inside the
 * y-sorted effects container, above its glows. */
export class SteamLayer {
  readonly root = new Container()
  private pool: Sprite[] = []
  private textures = new Map<number, { tex: Texture; left: number; top: number }>()

  constructor() {
    this.root.eventMode = 'none'
    this.root.zIndex = 9e6
  }

  private frame(variant: number, f: number): { tex: Texture; left: number; top: number } {
    const key = variant * STEAM.frames + f
    let hit = this.textures.get(key)
    if (!hit) {
      const drawn = steamFrame(STEAM.seeds[variant], f)
      this.textures.set(key, (hit = { tex: bake(drawn), left: drawn.left, top: drawn.top }))
    }
    return hit
  }

  update(log: readonly TickEvents[], entities: readonly Entity[], tick: number, visible?: (x: number) => boolean): void {
    const puffs = steamPuffs(log, tick, visible)
    puffs.forEach((p, i) => {
      let sprite = this.pool[i]
      if (!sprite) this.root.addChild((sprite = this.pool[i] = new Sprite()))
      const { tex, left, top } = this.frame(p.variant, Math.floor((tick - p.at) / STEAM.ticksPerFrame))
      // A boss boils off a bigger cloud: the same bulk its body is drawn at.
      const scale = STEAM.px * (ARCHETYPE_SCALE[entities.find((e) => e.id === p.id)?.archetype ?? ''] ?? 1)
      sprite.visible = true
      sprite.texture = tex
      sprite.scale.set(scale)
      sprite.position.set(Math.round(p.x * TILE_PX) + left * scale, Math.round(charFootPx(p.y, TILE_PX)) + top * scale)
    })
    for (let i = puffs.length; i < this.pool.length; i++) this.pool[i].visible = false
  }
}
