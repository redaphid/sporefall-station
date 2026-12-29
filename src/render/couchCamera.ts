// One screen, several players: two controllers and a TV. The camera looks at the
// middle of them and steps back until they are all in the picture. When that would
// make everybody too small it stays with whoever it follows, and the edge arrows
// point at the rest.
//
// It must never pump. People step back and forth over any line you draw, so it
// steps back at once, comes closer only when there has been room to spare for a
// while, and takes somebody back in only when they are well inside again.
//
// Pure, and view only: the sim never sees the camera. One player on a screen gets
// their own position back, exactly.

import type { Watched } from '../app/session'
import type { Entity } from '../game/entity'
import { sameStorey } from '../game/stairs'
import { TILE_PX } from './art'
import { ZOOM_MIN } from './zoomModel'

export interface Spot {
  id: number
  x: number
  y: number
}

/** The screen, and the zoom its players chose. */
export interface Glass {
  w: number
  h: number
  zoom: number
  /** The size to measure how small they may get from, where it is not `zoom`: a big screen
   * that started closer still steps back as far as it did before it was. */
  usual?: number
}

export interface Look {
  x: number
  y: number
  /** No closer than this, whatever they chose. Absent: as they chose. */
  zoom?: number
}

export interface CouchCamera {
  /** `steady`: it cuts from one group of people to another. */
  look(lead: Spot, others: readonly Spot[], glass: Glass, dt: number, steady?: boolean): Look
  /** Another floor, or another run: there is no way there from where it looked before. */
  arrive(): void
}

/** Screen px kept free round them: a body is 48 high, and the HUD lies along the top. */
const EDGE = { x: 72, y: 84 }
/** Nobody gets smaller than this part of the size they chose... */
const SMALLEST = 2 / 3
/** ...nor is more of the deck shown than this many tiles across. */
const WIDEST = 60
/** How much more room there must be than they need, before it comes closer or takes
 * somebody back in. */
const SLACK = 1.15
/** And for how long, in seconds, before it comes closer. */
const CALM = 1
/** How fast it goes from one group of people to another and how fast it comes closer,
 * as shares of what is left, a second. */
const [PAN, IN] = [3, 1.2]
/** The most it steps back in a second, as a part of the size they chose. Two people
 * running apart need a third of this, so they are never ahead of it. */
const OUT = 0.9

const ease = (from: number, to: number, rate: number, dt: number): number => {
  const next = from + (to - from) * (1 - Math.exp(-rate * dt))
  return Math.abs(to - next) < 1e-3 ? to : next
}

const box = (spots: readonly Spot[]) => {
  const [xs, ys] = [spots.map((s) => s.x), spots.map((s) => s.y)]
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 }
}

/** The closest zoom at which all of these are in the picture. */
const fitting = (spots: readonly Spot[], { w, h }: Glass): number => {
  const b = box(spots)
  const across = (tiles: number, px: number): number => (tiles > 0 ? px / (tiles * TILE_PX) : Infinity)
  return Math.min(across(b.w, w - 2 * EDGE.x), across(b.h, h - 2 * EDGE.y))
}

/** The farthest back it steps for them. */
export const farthest = ({ w, zoom, usual = zoom }: Glass): number =>
  Math.min(zoom, Math.max(ZOOM_MIN, usual * SMALLEST, w / (WIDEST * TILE_PX)))

export const createCouchCamera = (): CouchCamera => {
  let last: Spot | undefined
  /** The middle of them, seen from whoever it follows. */
  let middle = { x: 0, y: 0 }
  /** What is left of the way there from where it looked before: somebody was let go,
   * taken in, or leads now. With the same people it stays on the middle, never behind. */
  let rest = { x: 0, y: 0 }
  let held: ReadonlySet<number> = new Set()
  /** How close it is, once it has stepped back. */
  let near: number | undefined
  let calm = 0

  return {
    look(lead, others, glass, dt, steady = false) {
      const step = Number.isFinite(dt) && dt > 0 ? dt : 0
      const limit = farthest(glass)
      const far = (s: Spot): number => Math.hypot(s.x - lead.x, s.y - lead.y)
      const group = [lead]
      for (const s of [...others].sort((a, b) => far(a) - far(b) || a.id - b.id))
        if (fitting([...group, s], glass) >= limit * (held.has(s.id) ? 1 : SLACK)) group.push(s)
      const now = new Set(group.slice(1).map((s) => s.id))
      const mid = box(group)
      const goal = { x: mid.x - lead.x, y: mid.y - lead.y }
      if (last && !sameStorey(last.x, lead.x)) rest = { x: 0, y: 0 }
      else if (last && last.id !== lead.id) rest = { x: last.x + middle.x + rest.x - mid.x, y: last.y + middle.y + rest.y - mid.y }
      else if (now.size !== held.size || [...now].some((id) => !held.has(id)))
        rest = { x: middle.x + rest.x - goal.x, y: middle.y + rest.y - goal.y }
      rest = steady ? { x: 0, y: 0 } : { x: ease(rest.x, 0, PAN, step), y: ease(rest.y, 0, PAN, step) }
      ;[held, middle, last] = [now, goal, { ...lead }]

      const fit = fitting(group, glass)
      const from = near ?? glass.zoom
      const out = Math.max(limit, Math.min(glass.zoom, fit))
      const back = Math.max(limit, Math.min(glass.zoom, fit / SLACK))
      if (out < from) near = Math.max(out, from - OUT * glass.zoom * step)
      else if (near !== undefined) {
        calm = back > near ? calm + step : 0
        if (calm >= CALM) near = ease(near, back, IN, step)
        if (near >= glass.zoom) near = undefined
      }
      return { x: lead.x + middle.x + rest.x, y: lead.y + middle.y + rest.y, ...(near !== undefined && { zoom: near }) }
    },
    arrive() {
      last = near = undefined
      held = new Set()
      middle = rest = { x: 0, y: 0 }
    },
  }
}

/** Who plays on this screen and has not left the run for good. Somebody down is
 * still in it: they are waiting to be got up. */
const playing = (entities: Iterable<Entity>, here: ReadonlySet<number>): Entity[] =>
  [...entities].filter((e) => e.playerCtl && !e.dead && here.has(e.playerCtl.playerId))

/** Somebody the camera can look at. */
export type Seen = Pick<Entity, 'id' | 'pos' | 'prevPos'>

export interface Crowd {
  lead: Seen
  others: Seen[]
  /** The eyes are on somebody who plays on this screen, near enough to go there with
   * the lights on: they are in the middle of a fight. */
  here: boolean
}

/** Whom the camera follows and whom it keeps beside them. `self` leads until they are
 * down with somebody here still up, who leads then (app/sofa.ts); or dead for good:
 * then whoever they watch does (app/seat.ts), and until they watch somebody, the first
 * of the others here. */
export const crowd = (entities: Iterable<Entity>, ids: ReadonlySet<number>, self: Entity, watched?: Watched, standIn?: Entity): Crowd => {
  if (standIn && !watched) {
    const others = playing(entities, ids).filter((e) => e.id !== standIn.id && sameStorey(e.pos.x, standIn.pos.x))
    return { lead: standIn, others, here: true }
  }
  const eyes = self.dead ? (watched ?? self) : self
  const near = playing(entities, ids).filter((e) => e.id !== self.id && sameStorey(e.pos.x, eyes.pos.x))
  if (!self.dead) return { lead: self, others: near, here: true }
  const lead = near.find((e) => e.playerCtl!.playerId === watched?.slot) ?? near.sort((a, b) => a.playerCtl!.playerId - b.playerCtl!.playerId)[0]
  if (!lead) return { lead: { id: self.id, pos: eyes.pos, prevPos: eyes.prevPos }, others: [], here: false }
  return { lead, others: near.filter((e) => e !== lead), here: sameStorey(lead.pos.x, self.pos.x) }
}
