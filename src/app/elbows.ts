import { OBJECTS } from '../game/data/objects'
import type { Entity } from '../game/entity'
import { resolvePair } from '../game/systems/movement'

interface Point {
  x: number
  y: number
}

/** Where the host last had somebody, and how far they had been going a tick. */
export interface Seen {
  at: Point
  going: Point
}

/** What the wire does not say, for it is the same for every one of them. */
const PROP_RADIUS = 0.4
const ROOTS = { nextSpawnAt: 0, nextSpreadAt: 0, children: [] }
/** The furthest a body drawn too close to us is moved in a tick: two strides. */
const HURRY = 0.3
/** For so many ticks anyone with legs is trusted to go on as they were: half a
 * second. Any less, and on a slow line a teammate who walks ahead of us stopped
 * dead in our reckoning, and we bumped into them. */
const TRUST = 15
/** Beyond this, in tiles, nobody could be in anybody's way before the next word. */
const REACH = 3
const NONE: Point = { x: 0, y: 0 }

const isProp = (e: Entity): boolean => e.kind === 'interactable' && OBJECTS[e.archetype] !== undefined
const inTheWay = (e: Entity): boolean => !e.dead && (isProp(e) || e.kind === 'npc' || e.playerCtl !== undefined)

const bodyAt = (e: Entity, pos: Point): Entity => ({
  ...e,
  pos: { x: pos.x, y: pos.y },
  radius: isProp(e) ? PROP_RADIUS : e.radius,
  ...(e.archetype === 'hivespire' ? { hive: ROOTS } : {}),
})
/** Near enough to be worth a thought. */
export const near = (a: Point, b: Point): boolean => Math.abs(a.x - b.x) < REACH && Math.abs(a.y - b.y) < REACH
const touch = (a: Entity, b: Entity): boolean => Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y) < a.radius + b.radius

/**
 * The bodies around our own avatar, as its walk should find them. The host lets
 * nobody walk through a crate or a friend: it eases the two apart, tick by tick,
 * by its `resolvePair`. A walk that did not reckon with it went straight in and
 * was hauled back out at every snapshot, so whoever leaned on something stood
 * inside it on their own phone.
 *
 * Here the same rule is run ahead with our steps. Furniture goes nowhere by
 * itself. Whoever has legs keeps on as they were, less what was our shoving:
 * that is done afresh.
 */
export const createElbows = (blocked: (tx: number, ty: number) => boolean) => {
  let ticks = 0
  let self0: Entity | undefined
  const shoved = new Map<number, Point>()

  /** What `e` does of its own accord. A shove leaves half the overlap it found
   * (each gives way by a quarter), so what is left tells how far we shoved. */
  const legs = (e: Entity, { at, going }: Seen): Point => {
    if (isProp(e)) return NONE
    const was = bodyAt(e, at)
    if (!self0 || !touch(self0, was)) return going
    resolvePair(bodyAt(self0, self0.pos), was, blocked)
    return { x: going.x - 2 * (was.pos.x - at.x), y: going.y - 2 * (was.pos.y - at.y) }
  }
  const now = (e: Entity, s: Seen): Point => {
    const own = legs(e, s)
    const push = shoved.get(e.id) ?? NONE
    const on = Math.min(ticks, TRUST)
    return { x: s.at.x + own.x * on + push.x, y: s.at.y + own.y * on + push.y }
  }

  return {
    /** A new word from the host: `self` and everything else is where it says. */
    rewind(self: Entity): void {
      ticks = 0
      self0 = bodyAt(self, self.pos)
      shoved.clear()
    },
    /** One tick on from the last, `self` having walked its step. */
    step(self: Entity, others: Iterable<Entity>, seen: (id: number) => Seen | undefined): void {
      ticks++
      for (const e of others) {
        const s = e.id !== self.id && seen(e.id)
        if (!s || !near(self.pos, s.at) || !inTheWay(e)) continue
        const { x, y } = now(e, s)
        const body = bodyAt(e, { x, y })
        if (!touch(self, body)) continue
        resolvePair(self, body, blocked)
        const push = shoved.get(e.id) ?? NONE
        shoved.set(e.id, { x: push.x + body.pos.x - x, y: push.y + body.pos.y - y })
      }
    },
    /**
     * How much further up to draw `e` this tick. We are drawn where we will be when
     * the host hears of it, and they where they were when it told us: at their
     * heels, or pushing them, we stood inside them. So whoever is ahead of us by
     * then is moved up, out of us, until they are as far off as they will be.
     */
    makeRoom(self: Entity, e: Entity, s: Seen): Point {
      if (!inTheWay(e) || !near(self.pos, s.at)) return NONE
      const then = now(e, s)
      const left = Math.hypot(then.x - e.pos.x, then.y - e.pos.y)
      if (left < 1e-3) return NONE
      const [ux, uy] = [(then.x - e.pos.x) / left, (then.y - e.pos.y) / left]
      const [dx, dy] = [e.pos.x - self.pos.x, e.pos.y - self.pos.y]
      const [along, aside] = [dx * ux + dy * uy, dx * uy - dy * ux]
      const apart = Math.min(self.radius + bodyAt(e, e.pos).radius, Math.hypot(then.x - self.pos.x, then.y - self.pos.y))
      if (Math.hypot(dx, dy) >= apart) return NONE
      const gone = (e.pos.x - e.prevPos.x) * ux + (e.pos.y - e.prevPos.y) * uy
      const go = Math.max(0, Math.min(Math.sqrt(apart * apart - aside * aside) - along, HURRY - gone))
      return { x: ux * go, y: uy * go }
    },
  }
}
