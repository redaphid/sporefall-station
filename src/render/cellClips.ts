/**
 * What burns or drifts on a cell of floor (phosphorFire.ts, sporeCloud.ts), drawn
 * by code on the hi-res pack's pixel grid: looping clips, baked a frame at a time,
 * and the sprites that play them among the actors.
 *
 * Which clip a cell plays, and where in it, comes from its id and the tick, never
 * Math.random: every phone in the room sees the same one.
 */

import { BufferImageSource, Rectangle, Sprite, Texture, type Container } from 'pixi.js'
import type { Entity } from '../game/entity'
import { TILE_PX } from './art'

/** Which half of a cell: what lies `behind` a body standing in it, or what laps in
 * `front`, over its boots. Fighting blind is for the things that are in it, not
 * for whoever is holding the phone. */
export type Half = 'behind' | 'front'
const HALVES: readonly Half[] = ['behind', 'front']

/** One frame: `w` x `h` indices into a table of tones, 0 for no pixel; the cell's
 * centre is at (`midX`, `midY`). */
export interface ClipFrame {
  w: number
  h: number
  midX: number
  midY: number
  tones: Uint8Array
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
/** The dither screen, 0 to 1. */
export const screenAt = (x: number, y: number): number => (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16

/** murmur3's finalizer over (a, k): well-mixed and deterministic. */
export const hash = (a: number, k: number): number => {
  let x = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(k * 0x27d4eb2f + 0x165667b1, 0xc2b2ae35)
  x ^= x >>> 13
  x = Math.imul(x, 0xc2b2ae35)
  x ^= x >>> 16
  return (x >>> 0) / 0x100000000
}

/** A frame as a texture: only the drawn part is kept (a third of the memory), and
 * it still anchors and scales as the whole frame. `alphas`: the tones that are not
 * solid. */
export const bakeClip = ({ w, h, tones }: ClipFrame, table: readonly number[], label: string, alphas: Readonly<Record<number, number>> = {}): Texture => {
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
    if (tone === 0) continue
    const [c, a] = [table[tone], alphas[tone] ?? 1]
    rgba.set([(c >> 16) * a, ((c >> 8) & 255) * a, (c & 255) * a, 255 * a], i * 4)
  }
  return new Texture({
    source: new BufferImageSource({
      resource: rgba,
      width: cw,
      height: ch,
      format: 'rgba8unorm',
      alphaMode: 'premultiplied-alpha',
      magFilter: 'nearest',
      // Drawn smaller than its own pixels (a plain screen with the shaders off),
      // nearest would keep every second one and lose the dither: slabs, not smoke.
      minFilter: 'linear',
    }),
    orig: new Rectangle(0, 0, w, h),
    trim: new Rectangle(x0, y0, cw, ch),
    label,
  })
}

/** A cell on screen, at `t`. */
export interface CellNow {
  id: number
  /** The last that was seen of it. */
  e: Entity
  tick: number
  /** Ticks since it was first seen. */
  age: number
  /** How far it is through going out: 0 while it is there. */
  gone: number
}

/** One sort of hazard, as the layer below needs to know it. */
export interface CellKind {
  holds: (e: Entity) => boolean
  /** How long one has been going when you walk in on it, in ticks. */
  headStart: number
  /** Ticks it takes to go out once it is spent. */
  lingers: number
  /** Where its centre is in a frame, 0 to 1. */
  anchor: { x: number; y: number }
  /** How far it hangs off the middle of its tile, in world pixels. */
  drift?: (id: number) => { x: number; y: number }
  /** How many tiles up the screen from its middle the half `behind` stands. Whoever
   * is within that of a cell in front of them is drawn over it: nobody is lost
   * behind something they are not even in. Left out: the cell hides who it hides. */
  tall?: number
  look: (cell: CellNow, half: Half) => { texture: Texture; alpha: number; scale: number; mirror?: boolean }
}

/** How far to the side of a cell's middle its clip may still cover a body's. */
const ABREAST = 0.85

interface Cell {
  e: Entity
  halves: Record<Half, Sprite>
  /** Tick it was first seen, and the one it was last. */
  born: number
  seen: number
}

/** One sort of hazard on the ground, as sprites in `root` among the actors, sorted
 * at the back and front edges of their cell: whoever stands in one stands in it. */
export class CellLayer {
  private cells = new Map<number, Cell>()

  constructor(
    private readonly root: Container,
    private readonly kind: CellKind,
  ) {}

  /** `cut`: another world, floor or an earlier tick. What was in the air stays
   * there, and what is in the air here has been for a while. */
  update(entities: readonly Entity[], tick: number, alpha: number, cut: boolean): void {
    if (cut) this.clear()
    for (const e of entities) {
      if (e.dead || !this.kind.holds(e)) continue
      const cell = this.cells.get(e.id)
      if (cell) Object.assign(cell, { e, seen: tick })
      else this.cells.set(e.id, { e, halves: this.hang(e), born: cut ? tick - this.kind.headStart : tick, seen: tick })
    }
    const bodies = this.kind.tall === undefined ? [] : entities.filter((e) => !e.dead && (e.kind === 'player' || e.kind === 'npc'))
    const t = tick + alpha
    for (const c of this.cells.values()) {
      const gone = Math.max(0, t - c.seen - 1) / this.kind.lingers
      if (gone >= 1) {
        this.drop(c)
        continue
      }
      const now: CellNow = { id: c.e.id, e: c.e, tick, age: t - c.born, gone }
      for (const half of HALVES) {
        const s = c.halves[half]
        const { texture, alpha: a, scale, mirror } = this.kind.look(now, half)
        s.texture = texture
        s.alpha = a
        s.scale.set(mirror ? -scale : scale, scale)
      }
      c.halves.behind.zIndex = this.depthOf(c.e, bodies)
    }
  }

  /** The back edge of the cell, or further back if somebody is standing there. */
  private depthOf({ pos }: Entity, bodies: readonly Entity[]): number {
    const edge = pos.y - 0.5
    let z = edge
    for (const b of bodies) {
      const y = Math.min(b.pos.y, b.prevPos.y)
      if (y > edge || y < pos.y - this.kind.tall!) continue
      if (Math.min(Math.abs(b.pos.x - pos.x), Math.abs(b.prevPos.x - pos.x)) < ABREAST + b.radius) z = Math.min(z, y - 0.01)
    }
    return z
  }

  private hang(e: Entity): Record<Half, Sprite> {
    const drift = this.kind.drift?.(e.id) ?? { x: 0, y: 0 }
    const one = (edge: number): Sprite => {
      const s = new Sprite()
      s.anchor.set(this.kind.anchor.x, this.kind.anchor.y)
      s.position.set(Math.round(e.pos.x * TILE_PX) + drift.x, Math.round(e.pos.y * TILE_PX) + drift.y)
      s.zIndex = e.pos.y + edge
      return this.root.addChild(s)
    }
    return { behind: one(-0.5), front: one(0.5) }
  }

  private drop(c: Cell): void {
    this.cells.delete(c.e.id)
    for (const half of HALVES) {
      this.root.removeChild(c.halves[half])
      c.halves[half].destroy()
    }
  }

  private clear(): void {
    for (const c of [...this.cells.values()]) this.drop(c)
  }
}
