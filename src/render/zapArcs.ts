// A shock jumps: from the body it hit to the nearest other one, and through standing water
// to everybody in it (game/systems/interactions.ts). It is the whole point of it, and for
// a year nobody saw it happen: two frogs lit up, two tiles apart, and that was that.
//
// So there is a line, for a quarter of a second, from each body to the one it went on to.
// It is made of the same blocks as the Tether's cord (tetherLines.ts), and is told from it
// by its corners: a cord hangs, and this one could not be in more of a hurry.

import { Container, Graphics } from 'pixi.js'
import type { TickEvents } from '../app/eventLog'
import type { Entity } from '../game/entity'
import type { EntityId, SimEvent } from '../game/types'
import { beltY } from './anim'
import { TILE_PX } from './art'
import { hash } from './skidDust'
import type { Block } from './tetherLines'

/** One stretch of the way, in tiles. */
export interface Jump { x0: number; y0: number; x1: number; y1: number }

/** The way the shocks of one tick took. Where a body stood is in the same news: it was
 * struck, or shocked. Else `known` says where it is; and who is not known to this phone at
 * all gets no line, for a wrong one is worse than none. */
export const jumpsIn = (events: readonly SimEvent[], known: (id: EntityId) => { x: number; y: number } | undefined = () => undefined): Jump[] => {
  const stood = new Map<EntityId, { x: number; y: number }>()
  for (const ev of events) if (ev.type === 'hit' || ev.type === 'shock') stood.set(ev.targetId, ev)
  const jumps: Jump[] = []
  for (const ev of events) {
    if (ev.type !== 'shock' || ev.fromId === undefined) continue
    const from = stood.get(ev.fromId) ?? known(ev.fromId)
    if (from) jumps.push({ x0: from.x, y0: from.y, x1: ev.x, y1: ev.y })
  }
  return jumps
}

const EDGE = 0x0c1f5c
const GLOW = 0x5aa0ff
const CORE = 0xf4fbff
/** A block of it, in world px. */
const BLOCK = 2
/** How long it can be seen, and how long it keeps one shape. */
export const ZAP_TICKS = 9
const SHAPE_TICKS = 3
/** From corner to corner, and how far a corner lies off the straight way, in world px. */
const LEG = 11
const OFF = 6
/** Newest drawn at once, however many stand in the water. */
export const MAX_JUMPS = 16

const snap = (v: number): number => Math.round(v / BLOCK) * BLOCK

/** One jump from (x0, y0) to (x1, y1) in world px, `age` ticks after it was made. */
export const zapBlocks = (x0: number, y0: number, x1: number, y1: number, seed: number, age: number, still = false): Block[] => {
  if (age < 0 || age >= ZAP_TICKS) return []
  const len = Math.hypot(x1 - x0, y1 - y0)
  const legs = Math.max(2, Math.round(len / LEG))
  const shape = still ? 0 : Math.floor(age / SHAPE_TICKS)
  const [nx, ny] = len > 0 ? [-(y1 - y0) / len, (x1 - x0) / len] : [0, 0]
  const corner = (i: number): [number, number] => {
    // To one side and the other in turn, or it would be a rope again.
    const off = i === 0 || i === legs ? 0 : (i % 2 ? 1 : -1) * OFF * (0.35 + 0.65 * hash(seed, shape, i))
    return [x0 + ((x1 - x0) * i) / legs + nx * off, y0 + ((y1 - y0) * i) / legs + ny * off]
  }
  const edge: Block[] = []
  const line: Block[] = []
  const seen = new Set<string>()
  const last = age >= ZAP_TICKS - SHAPE_TICKS
  for (let i = 0; i < legs; i++) {
    const [ax, ay] = corner(i)
    const [bx, by] = corner(i + 1)
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) / BLOCK))
    for (let k = 0; k <= n; k++) {
      const x = snap(ax + ((bx - ax) * k) / n)
      const y = snap(ay + ((by - ay) * k) / n)
      if (seen.has(`${x},${y}`)) continue
      seen.add(`${x},${y}`)
      // Then it is thin and in pieces, and then it was never there.
      if (last && !still && hash(seed + i, SHAPE_TICKS, k) < 0.4) continue
      if (!last) edge.push({ x: x - 1, y: y - 1, w: BLOCK + 2, h: BLOCK + 2, color: age < SHAPE_TICKS ? GLOW : EDGE })
      line.push({ x, y, w: BLOCK, h: BLOCK, color: last ? GLOW : CORE })
    }
  }
  return [...edge, ...line]
}

/** The same picture in fewer pieces: what lies side by side in one colour is one. */
export const joined = (blocks: readonly Block[]): Block[] => {
  const out: Block[] = []
  let last: Block | undefined
  for (const b of blocks) {
    const near = last && last.color === b.color
    // Along a row, or down a column; whichever it began with it goes on with.
    if (near && b.y === last!.y && b.h === last!.h && b.x >= last!.x - BLOCK && b.x <= last!.x + last!.w) {
      const x = Math.min(last!.x, b.x)
      last!.w = Math.max(last!.x + last!.w, b.x + b.w) - x
      last!.x = x
    } else if (near && b.x === last!.x && b.w === last!.w && b.y >= last!.y - BLOCK && b.y <= last!.y + last!.h) {
      const y = Math.min(last!.y, b.y)
      last!.h = Math.max(last!.y + last!.h, b.y + b.h) - y
      last!.y = y
    } else out.push((last = { ...b }))
  }
  return out
}

/** Over the bodies, for they stand in the way of every line between them. */
export class ZapLayer {
  readonly root = new Container()
  private readonly known = new WeakMap<TickEvents, Jump[]>()
  /** Every line in the air, and the shape it is drawn in now: it has three in its life, and
   * a pen that draws only those keeps thirty frogs in a pond off a slow television's clock. */
  private readonly pens = new Map<Jump, { g: Graphics; shape: string }>()
  private readonly spare: Graphics[] = []

  constructor() {
    this.root.eventMode = 'none'
    this.root.zIndex = 8.5e6
  }

  /** Looked up once, when it is news: a body that falls to it is gone a moment later. */
  private jumpsOf(entry: TickEvents, bodies: readonly Entity[]): Jump[] {
    let jumps = this.known.get(entry)
    if (!jumps) this.known.set(entry, (jumps = jumpsIn(entry.events, (id) => bodies.find((e) => e.id === id)?.pos)))
    return jumps
  }

  update(log: readonly TickEvents[], bodies: readonly Entity[], tick: number, visible: (x: number) => boolean = () => true, still = false): void {
    const up = log
      .filter((t) => tick >= t.tick && tick - t.tick < ZAP_TICKS)
      .flatMap((t) => this.jumpsOf(t, bodies).map((jump, i) => ({ jump, age: tick - t.tick, seed: t.tick * 31 + i })))
      .filter(({ jump }) => visible(jump.x0) && visible(jump.x1))
      .slice(-MAX_JUMPS)
    const live = new Set(up.map(({ jump }) => jump))
    for (const [jump, { g }] of this.pens) {
      if (live.has(jump)) continue
      this.pens.delete(jump)
      this.spare.push(g.clear())
    }
    for (const { jump, age, seed } of up) {
      let pen = this.pens.get(jump)
      if (!pen) this.pens.set(jump, (pen = { g: this.spare.pop() ?? this.root.addChild(new Graphics()), shape: '' }))
      const shape = `${Math.floor(age / SHAPE_TICKS)} ${still}`
      if (pen.shape === shape) continue
      pen.shape = shape
      const g = pen.g.clear()
      const blocks = joined(zapBlocks(jump.x0 * TILE_PX, beltY(jump.y0) * TILE_PX, jump.x1 * TILE_PX, beltY(jump.y1) * TILE_PX, seed, age, still))
      blocks.forEach((b, i) => {
        g.rect(b.x, b.y, b.w, b.h)
        if (blocks[i + 1]?.color !== b.color) g.fill(b.color)
      })
    }
  }
}
