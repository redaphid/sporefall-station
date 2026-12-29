// The line of the Tether card (game/systems/tether.ts): a violet cord that hangs from one
// body to the other, and a loop round the feet of one who waits for company. The sim says
// 'tether' once, when it is made; from then on the screen follows the two bodies itself,
// by the sim's own rule for when it is over.
//
// It is drawn in blocks of a sprite pixel, with a dark edge below: the cord has to read on
// a bright floor, on a dark one, and across a crowd. It hangs slack when they stand close
// and pulls straight before it snaps, so its end does not come as a surprise.

import { Container, Graphics } from 'pixi.js'
import type { RenderView } from '../app/session'
import { createEventReader } from '../app/eventLog'
import type { Entity } from '../game/entity'
import { tetherNow, TETHER_REACH, type TetherLine } from '../game/systems/tether'
import type { EntityId } from '../game/types'
import { beltY, charFootPx } from './anim'
import { TILE_PX } from './art'

const EDGE = 0x1c0d38
const CORD = 0x8a4dff
const LIT = 0xdcc4ff
/** A block of the cord, in world px. */
const BLOCK = 2
/** How deep the cord hangs between two who touch, in world px. */
const SLACK = 14
/** The last ticks of a line flicker. */
const FADE_TICKS = 20

export interface Block { x: number; y: number; w: number; h: number; color: number }

const snap = (v: number): number => Math.round(v / BLOCK) * BLOCK

/** The cord from (x0, y0) to (x1, y1), world px. `hurt`: something is going over. */
export const cordBlocks = (x0: number, y0: number, x1: number, y1: number, tick: number, hurt: boolean, still = false): Block[] => {
  const len = Math.sqrt((x1 - x0) ** 2 + (y1 - y0) ** 2)
  const taut = Math.min(1, len / (TETHER_REACH * TILE_PX))
  const sag = SLACK * (1 - taut * taut) + (still ? 0 : Math.sin(tick / 5) * 2 * (1 - taut))
  const n = Math.max(1, Math.ceil((Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) + 4 * sag) / BLOCK))
  // A bead runs along it, there and on: whoever looks sees that the two are one thing.
  const bead = still ? 0.5 : (tick % 24) / 24
  const edge: Block[] = []
  const cord: Block[] = []
  const seen = new Set<string>()
  for (let i = 0; i <= n; i++) {
    const u = i / n
    const x = snap(x0 + (x1 - x0) * u)
    const y = snap(y0 + (y1 - y0) * u + sag * 4 * u * (1 - u))
    const key = `${x},${y}`
    if (seen.has(key)) continue
    seen.add(key)
    const lit = hurt || Math.abs(u - bead) * len < 5
    edge.push({ x: x - 1, y: y - 1, w: BLOCK + 2, h: BLOCK + 3, color: EDGE })
    cord.push({ x, y, w: BLOCK, h: BLOCK, color: lit ? LIT : CORD })
  }
  return [...edge, ...cord]
}

/** The loop round the feet of a marked body, with its loose end. */
export const loopBlocks = (x: number, y: number, tick: number, still = false): Block[] => {
  const edge: Block[] = []
  const cord: Block[] = []
  const at = still ? 0 : tick / 9
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2
    const bx = snap(x + Math.cos(a) * 15)
    const by = snap(y - 2 + Math.sin(a) * 6)
    const lit = Math.cos(a - at) > 0.85
    edge.push({ x: bx - 1, y: by - 1, w: BLOCK + 2, h: BLOCK + 3, color: EDGE })
    cord.push({ x: bx, y: by, w: BLOCK, h: BLOCK, color: lit ? LIT : CORD })
  }
  return [...edge, ...cord]
}

/** A friend's phone has the living only, and the Alpha without a count of its health until
 * somebody has set eyes on it. */
const alive = (e: Entity | undefined): Entity | undefined => (e && !e.health ? { ...e, health: { hp: 1, max: 1, iframes: 0 } } : e)

type LineView = Pick<RenderView, 'events' | 'eventLog' | 'tick' | 'runEpoch'>

/** Every line there is, by the player whose it is. */
export const createTethers = (): ((view: LineView, bodies: readonly Entity[]) => TetherLine[]) => {
  const lines = new Map<EntityId, TetherLine>()
  const read = createEventReader()
  /** `id` is dead: whoever was on a line with it is marked for the next. */
  const falls = (id: EntityId): void => {
    for (const [by, { a, b, until }] of lines) {
      const left = a === id ? b : b === id ? a : undefined
      if (left !== undefined) lines.set(by, { a: left, until })
      else if (a === id) lines.delete(by)
    }
  }
  return (view, bodies) => {
    for (const ev of read(view)) {
      if (ev.type === 'tether') lines.set(ev.by, { a: ev.a, ...(ev.b !== undefined && { b: ev.b }), until: view.tick + ev.ticks })
      else if (ev.type === 'death') falls(ev.entityId)
      else if (ev.type === 'floorChange') lines.clear()
    }
    // Whoever runs the sim has it from the player: a save begins in the middle of a line.
    for (const e of bodies) if (e.playerCtl?.tether) lines.set(e.id, e.playerCtl.tether)
    const byId = new Map(bodies.map((e) => [e.id, e]))
    const up: TetherLine[] = []
    for (const [by, line] of lines) {
      const over = view.tick >= line.until
      // A friend's phone is not told of everybody all the time. Who is out of its sight is not
      // dead for that, and may be back in a moment: the line waits, and nothing is drawn.
      if (!over && [line.a, line.b].some((id) => id !== undefined && !byId.has(id))) continue
      const now = tetherNow(line, view.tick, (id) => alive(byId.get(id)))
      // The clock went back: this line is of a time that has not come yet.
      if (now && now.until - view.tick <= 600) {
        lines.set(by, now)
        up.push(now)
      } else lines.delete(by)
    }
    return up
  }
}

export class TetherLayer {
  readonly root = new Container()
  private readonly g = new Graphics()
  private readonly lines = createTethers()

  constructor() {
    this.root.eventMode = 'none'
    this.root.zIndex = 8e6
    this.root.addChild(this.g)
  }

  /** `shown`: the bodies on the storey on screen. */
  update(view: LineView & Pick<RenderView, 'entities'>, shown: readonly Entity[], alpha: number, still = false): void {
    const lines = this.lines(view, view.entities)
    const g = this.g
    g.clear()
    if (lines.length === 0) return
    const byId = new Map(shown.map((e) => [e.id, e]))
    const at = (e: Entity): { x: number; y: number } => ({
      x: e.prevPos.x + (e.pos.x - e.prevPos.x) * alpha,
      y: e.prevPos.y + (e.pos.y - e.prevPos.y) * alpha,
    })
    for (const { a, b, until } of lines) {
      if (!still && until - view.tick < FADE_TICKS && view.tick % 4 < 2) continue
      const one = byId.get(a)
      if (!one) continue
      const p = at(one)
      const two = b === undefined ? undefined : byId.get(b)
      if (b !== undefined && !two) continue
      let blocks: Block[]
      if (two) {
        const q = at(two)
        const hurt = [one, two].some((e) => (e.status?.hitFlashUntil ?? 0) > view.tick)
        blocks = cordBlocks(p.x * TILE_PX, beltY(p.y) * TILE_PX, q.x * TILE_PX, beltY(q.y) * TILE_PX, view.tick, hurt, still)
      } else blocks = loopBlocks(p.x * TILE_PX, charFootPx(p.y, TILE_PX), view.tick, still)
      for (const k of blocks) g.rect(k.x, k.y, k.w, k.h).fill(k.color)
    }
  }
}
