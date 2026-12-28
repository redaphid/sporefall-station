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
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (tones[i] === 0) continue
      if (x < x0) x0 = x
      if (x >= x1) x1 = x + 1
      if (y < y0) y0 = y
      y1 = y + 1
    }
  }
  if (x1 === 0) [x0, y0, x1, y1] = [0, 0, 1, 1] // an empty picture is still a picture
  const [cw, ch] = [x1 - x0, y1 - y0]
  const ink = table.map((c, tone) => [c >> 16, (c >> 8) & 255, c & 255, 255].map((v) => v * (alphas[tone] ?? 1)))
  const rgba = new Uint8Array(cw * ch * 4)
  for (let y = 0, o = 0; y < ch; y++) {
    for (let x = 0, i = (y0 + y) * w + x0; x < cw; x++, i++, o += 4) {
      if (tones[i] === 0) continue
      const c = ink[tones[i]]
      rgba[o] = c[0]
      rgba[o + 1] = c[1]
      rgba[o + 2] = c[2]
      rgba[o + 3] = c[3]
    }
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

/** How many of each there are to bake, and how to bake one. */
export interface ClipSet {
  variants: number
  frames: number
  /** Heights it comes in, the last of them the full one. */
  levels: number
  /** It plays through once instead of round and round, so there is never a page to
   * lend: whoever needs one waits for it. Baked before any that can be lent, and in
   * the order it is played. */
  once?: boolean
  bake: (variant: number, frame: number, half: Half, level: number) => Texture
}

/** Every frame of one sort of hazard. A floor catches fire all at once, and forty
 * cells asking for forty pictures in one tick is a phone that stops dead just when
 * you should be running: so they are baked ahead (bakeAhead), and whoever asks
 * early is lent the nearest there is. */
export class ClipBook {
  private readonly pages: (Texture | undefined)[] = []
  /** What is still to do, first things last: a few frames of everything before all
   * the frames of anything. */
  private readonly todo: number[] = []
  private readonly size: number
  /** Somebody was lent another page than the one they asked for. */
  wanted = false
  /** The one they asked for last. */
  private asked?: number

  constructor(private readonly set: ClipSet) {
    const frames: number[] = []
    if (set.once) for (let f = 0; f < set.frames; f++) frames.push(f)
    for (let stride = set.frames; stride >= 1; stride = Math.floor(stride / 2)) {
      for (let f = 0; f < set.frames; f += stride) if (!frames.includes(f)) frames.push(f)
    }
    // The smallest first of what plays once: a browser is slow at whatever it has not
    // done before, and it may as well learn on the little ones.
    const levels = Array.from({ length: set.levels }, (_, l) => (set.once ? l : set.levels - 1 - l))
    for (const f of frames) {
      for (const level of levels) {
        for (let v = 0; v < set.variants; v++) for (const half of HALVES) this.todo.push(this.at(v, f, half, level))
      }
    }
    this.todo.reverse()
    this.size = this.todo.length
  }

  /** The share of it that is still to do. */
  get left(): number {
    return this.done ? 0 : this.todo.length / this.size
  }

  private at(variant: number, frame: number, half: Half, level: number): number {
    return ((variant * this.set.frames + frame) * this.set.levels + level) * 2 + (half === 'front' ? 1 : 0)
  }

  /** Bake the first page of either half, while the floor is loading: from then on
   * there is always something to lend. */
  open(): void {
    if (this.set.variants === 0) return
    for (const half of HALVES) this.exact(0, 0, half, this.set.levels - 1)
  }

  /** There is no lending from it: see ClipSet. */
  get once(): boolean {
    return this.set.once === true
  }

  /** The very page, baked now if it has to be. */
  exact(variant: number, frame: number, half: Half, level: number): Texture {
    return (this.pages[this.at(variant, frame, half, level)] ??= this.set.bake(variant, frame, half, level))
  }

  /** The page, or the nearest that is baked. Never one of a lower level: low means
   * that it is nearly over, and people walk on the strength of it. */
  lend(variant: number, frame: number, half: Half, level: number): Texture {
    const at = this.at(variant, frame, half, level)
    const page = this.pages[at]
    if (page) return page
    this.wanted = true
    this.asked = at
    const { variants, frames, levels } = this.set
    for (let l = level; l < levels; l++) {
      for (let v = 0; v < variants; v++) {
        for (let d = 0; d <= frames / 2; d++) {
          for (const f of [frame + d, frame - d + frames]) {
            const near = this.pages[this.at((variant + v) % variants, f % frames, half, l)]
            if (near) return near
          }
        }
      }
    }
    return this.exact(variant, frame, half, level)
  }

  get done(): boolean {
    while (this.todo.length > 0 && this.pages[this.todo.at(-1)!]) this.todo.pop()
    return this.todo.length === 0
  }

  /** Bake a page: the one somebody on screen went without, or the next that nobody
   * has yet. */
  bakeNext(): void {
    if (this.done) return
    const page = this.asked !== undefined && !this.pages[this.asked] ? this.asked : this.todo.pop()!
    const [half, level, frame] = [page % 2, Math.floor(page / 2) % this.set.levels, Math.floor(page / 2 / this.set.levels) % this.set.frames]
    this.exact(Math.floor(page / 2 / this.set.levels / this.set.frames), frame, HALVES[half], level)
  }
}

/** Milliseconds of one drawn frame that go on baking, where the browser cannot say
 * when it has time to spare (see Kiln). */
export const BAKE_MS = 2

/** The next page to bake. First what cannot be lent, then what is on screen, and
 * otherwise whichever is furthest behind. Undefined when they are all done. */
export const nextOf = (books: readonly ClipBook[]): ClipBook | undefined => {
  const todo = books.filter((b) => !b.done)
  const first = [todo.filter((b) => b.once), todo.filter((b) => b.wanted), todo].find((some) => some.length > 0)
  return first?.reduce((a, b) => (b.left > a.left ? b : a))
}

/** Bake a little of what is not baked yet: one page, and as many more as fit in
 * `BAKE_MS`, going by what the last one cost. */
export const bakeAhead = (books: readonly ClipBook[], clock: () => number = () => performance.now()): void => {
  const start = clock()
  for (let now = start; ; ) {
    const next = nextOf(books)
    if (!next) break
    next.bakeNext()
    const cost = clock() - now
    now += cost
    if (now + cost - start > BAKE_MS) break
  }
  for (const b of books) b.wanted = false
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
  book: ClipBook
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
  ) {
    kind.book.open()
  }

  /** Its pictures, for whoever bakes them ahead. */
  get book(): ClipBook {
    return this.kind.book
  }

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
