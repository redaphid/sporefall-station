// Draws verbMarkers' output over each NPC's head: a shaking double "!" for
// burning PANIC, a slashed eye for spore BLINDNESS, and one big "!" for a body
// that just noticed you (alertSnap.ts). Shapes, not text, so they read with no
// colour vision and at any zoom. Mounted inside the y-sorted effects container
// (like groupFx) so no sprite paints over them.

import { Container, Graphics } from 'pixi.js'
import type { Entity } from '../game/entity'
import { createShouts, shoutPop, type Startled } from './alertSnap'
import { beltY } from './anim'
import { TILE_PX } from './art'
import type { Minds } from './minds'
import { verbMarks, type Verb } from './verbMarkers'

const PANIC = 0xff5a1f
const BLIND = 0x9cff6a
const NOTICED = 0xffd84a
const INK = { color: 0x000000, alpha: 0.7 } as const

/** Tiles above the entity's belt the mark is centred on (over the head). */
const HEAD_RISE = 1.15

export class VerbMarkerLayer {
  readonly root = new Container()
  private readonly g = new Graphics()
  private readonly shouts = createShouts()
  /** Whoever has a mark over the head in this picture. */
  readonly marked = new Set<number>()

  constructor() {
    this.root.eventMode = 'none'
    this.root.zIndex = 1e7
    this.root.addChild(this.g)
  }

  refresh(): void {
    this.g.clear()
  }

  /** `startled` are the bodies that just noticed somebody; `you` is where the
   * viewer stands, who sees the nearest of them marked. */
  update(
    entities: readonly Entity[],
    alpha: number,
    tick: number,
    minds: Minds,
    startled: readonly Startled[] = [],
    you?: { x: number; y: number },
  ): void {
    const g = this.g
    g.clear()
    const byId = new Map<number, Entity>()
    for (const e of entities) byId.set(e.id, e)
    const marks = verbMarks(entities, minds)
    this.marked.clear()
    // Two marks on one body sit side by side.
    const count = new Map<number, number>()
    for (const m of marks) count.set(m.id, (count.get(m.id) ?? 0) + 1)
    const drawn = new Map<number, number>()
    for (const m of marks) {
      const e = byId.get(m.id)!
      const n = count.get(m.id)!
      const i = drawn.get(m.id) ?? 0
      drawn.set(m.id, i + 1)
      const x = e.prevPos.x + (e.pos.x - e.prevPos.x) * alpha
      const y = e.prevPos.y + (e.pos.y - e.prevPos.y) * alpha
      const cx = (x + (i - (n - 1) / 2) * 0.5) * TILE_PX
      const cy = (beltY(y) - HEAD_RISE) * TILE_PX
      this.draw(m.verb, cx, cy, tick)
      this.marked.add(m.id)
    }
    for (const s of this.shouts.update(startled, tick, you)) {
      if (count.has(s.id)) continue // already wearing a verb
      const { scale, alpha: fade } = shoutPop(s.at, tick + alpha)
      this.marked.add(s.id)
      this.bang(s.head.x * TILE_PX, (s.head.y - 0.1) * TILE_PX, 1.6 * scale, NOTICED, fade)
    }
  }

  /** One "!", its dot resting on (x, y). */
  private bang(x: number, y: number, scale: number, color: number, alpha: number): void {
    if (scale <= 0) return
    const T = TILE_PX * scale
    const w = T * 0.12
    this.g
      .roundRect(x - w / 2, y - T * 0.54, w, T * 0.34, w / 2)
      .circle(x, y - T * 0.075, w * 0.6)
      .fill({ color, alpha })
      .stroke({ color: INK.color, alpha: INK.alpha * alpha, width: 1.5 })
  }

  private draw(verb: Verb, cx: number, cy: number, tick: number): void {
    const g = this.g
    const T = TILE_PX
    if (verb === 'panic') {
      // Two exclamation marks that shake: the body is running, not fighting.
      const jitter = ((tick * 7) % 3) - 1
      for (const dx of [-0.11, 0.11]) {
        const x = cx + dx * T + jitter
        const w = T * 0.09
        g.roundRect(x - w / 2, cy - T * 0.3, w, T * 0.34, w / 2).fill(PANIC).stroke({ ...INK, width: 1.5 })
        g.circle(x, cy + T * 0.16, w * 0.6).fill(PANIC).stroke({ ...INK, width: 1.5 })
      }
      return
    }
    // A slashed eye: it can't see you.
    const rx = T * 0.24
    const ry = T * 0.13
    g.ellipse(cx, cy, rx, ry).fill({ color: 0x0b1a08, alpha: 0.75 }).stroke({ color: BLIND, width: 2 })
    g.circle(cx, cy, ry * 0.55).fill(BLIND)
    g.moveTo(cx - rx, cy + ry * 1.3)
      .lineTo(cx + rx, cy - ry * 1.3)
      .stroke({ ...INK, width: 5 })
    g.moveTo(cx - rx, cy + ry * 1.3)
      .lineTo(cx + rx, cy - ry * 1.3)
      .stroke({ color: BLIND, width: 2.5 })
  }
}
