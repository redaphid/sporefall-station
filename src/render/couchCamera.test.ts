// The sofa: two controllers, one TV, and a picture that only ever followed one of them.

import { describe, expect, it } from 'vitest'
import type { Watched } from '../app/session'
import type { Entity } from '../game/entity'
import { createWorld } from '../game/world'
import { spawnPlayer } from '../game/player'
import { STOREY_STRIDE } from '../game/levelgen/level'
import { createCouchCamera, crowd, farthest, type CouchCamera, type Crowd, type Glass, type Look, type Spot } from './couchCamera'
import { TILE_PX } from './art'

const TV: Glass = { w: 1280, h: 720, zoom: 1 }
const PHONE: Glass = { w: 740, h: 360, zoom: 1 }
const FRAME = 1 / 60
const spot = (id: number, x: number, y = 20): Spot => ({ id, x, y })

/** Hold these for so many seconds, and say where it looks at the end. */
const hold = (cam: CouchCamera, [lead, ...others]: [Spot, ...Spot[]], seconds: number, glass = TV): Look => {
  let look: Look = { x: NaN, y: NaN }
  for (let t = 0; t < seconds * 60; t++) look = cam.look(lead, others, glass, FRAME)
  return look
}
/** Where on the glass a spot is, 0 to 1 each way. */
const seen = (look: Look, s: Spot, g = TV) => {
  const T = TILE_PX * (look.zoom ?? g.zoom)
  return { x: 0.5 + ((s.x - look.x) * T) / g.w, y: 0.5 + ((s.y - look.y) * T) / g.h }
}
const inside = (look: Look, s: Spot, g = TV): boolean => {
  const { x, y } = seen(look, s, g)
  return x > 0.03 && x < 0.97 && y > 0.05 && y < 0.95
}

describe('one player on a screen', () => {
  it('is looked at exactly where they are, on every frame, and nothing steps back', () => {
    const cam = createCouchCamera()
    let x = 3.3
    for (let i = 0; i < 500; i++) {
      x += i % 90 === 0 ? 40 : 0.1 // a step, or the next floor
      expect(cam.look(spot(1, x, x / 7), [], TV, FRAME)).toEqual({ x, y: x / 7 })
    }
  })

  it('and on a glass too small to keep anything free round them', () => {
    expect(hold(createCouchCamera(), [spot(1, 3, 4)], 2, { w: 100, h: 90, zoom: 1 })).toEqual({ x: 3, y: 4 })
  })
})

describe('a big screen that starts closer', () => {
  it.each([[1280, 720, 4 / 3], [1920, 1080, 2]])('%i x %i: two who part are held as far as before it did', (w, h, zoom) => {
    const [before, now] = [{ w, h, zoom: 1 }, { w, h, zoom, usual: 1 }]
    expect(farthest(now)).toBe(farthest(before))
    const reach = (w - 144) / (TILE_PX * farthest(now)) - 1
    const pair: [Spot, Spot] = [spot(1, 0), spot(2, reach)]
    const cam = createCouchCamera()
    for (let x = 5; x < reach; x += 0.1) cam.look(pair[0], [spot(2, x)], now, FRAME) // at a run
    const look = hold(cam, pair, 1, now)
    expect(pair.map((s) => inside(look, s, now))).toEqual([true, true])
  })
  it.each([[2560, 1440, 8 / 3], [3840, 2160, 4]])('%i x %i: sixty tiles across, and no more of the deck than that', (w, h, zoom) => {
    expect(w / (TILE_PX * farthest({ w, h, zoom, usual: 1 }))).toBeCloseTo(60, 8)
  })
  it('side by side they are as large as one alone', () => {
    expect(hold(createCouchCamera(), [spot(1, 10), spot(2, 14)], 3, { w: 1920, h: 1080, zoom: 2, usual: 1 }).zoom).toBeUndefined()
  })
  it('who chose a zoom gets no smaller than two thirds of it, as ever', () => {
    expect(farthest({ w: 1280, h: 720, zoom: 3 })).toBe(2)
  })
})

describe('two on one screen', () => {
  it('are both in the picture, and it looks between them', () => {
    const look = hold(createCouchCamera(), [spot(1, 10), spot(2, 20, 24)], 3)
    expect(look).toEqual({ x: 15, y: 22 })
  })

  it('it steps back for them as they part, and only as far as they need', () => {
    const cam = createCouchCamera()
    const zooms: number[] = []
    for (const gap of [10, 30, 40, 48]) {
      const pair: [Spot, Spot] = [spot(1, 10), spot(2, 10 + gap)]
      const look = hold(cam, pair, 3)
      expect([gap, ...pair.map((s) => inside(look, s))]).toEqual([gap, true, true])
      zooms.push(look.zoom ?? 1)
    }
    expect(zooms[0]).toBe(1)
    expect(zooms[1]).toBe(1)
    expect(zooms[2]!).toBeLessThan(1)
    expect(zooms[3]!).toBeLessThan(zooms[2]!)
    expect(zooms[3]!).toBeGreaterThanOrEqual(farthest(TV))
  })

  it.each([['a TV', TV], ['a phone', PHONE]] as const)('running apart, on %s, neither leaves the picture before it lets go of one', (_, glass) => {
    const cam = createCouchCamera()
    let let_go = 0
    for (let i = 0; i < 60 * 12; i++) {
      const pair: [Spot, Spot] = [spot(1, 100 - i * 0.08), spot(2, 100 + i * 0.08)] // both flat out
      const look = cam.look(pair[0], [pair[1]], glass, FRAME)
      const both = pair.every((s) => inside(look, s, glass))
      if (!both && !let_go) let_go = pair[1].x - pair[0].x
    }
    const widest = (glass.w - 144) / (TILE_PX * farthest(glass))
    expect(let_go).toBeGreaterThan(widest * 0.95)
  })

  it('past that it goes back to the first, at the size they chose, and gently', () => {
    const cam = createCouchCamera()
    hold(cam, [spot(1, 10), spot(2, 50)], 3)
    let look = hold(cam, [spot(1, 10), spot(2, 60)], 3)
    expect(look.x).toBe(35)
    let widest = 0
    for (let i = 0; i < 60 * 6; i++) {
      const next = cam.look(spot(1, 10), [spot(2, 90)], TV, FRAME)
      widest = Math.max(widest, Math.abs(next.x - look.x))
      look = next
    }
    expect(look).toEqual({ x: 10, y: 20 })
    // Half the picture away, and never more than about a tile a frame.
    expect(widest).toBeLessThan(1.3)
  })

  it('up and down counts too: the glass is wider than high', () => {
    const pair: [Spot, Spot] = [spot(1, 10, 10), spot(2, 10, 30)]
    const look = hold(createCouchCamera(), pair, 3)
    expect(look.zoom).toBeLessThan(1)
    expect(pair.map((s) => inside(look, s))).toEqual([true, true])
  })
})

describe('it never pumps', () => {
  /** Two people, one of them pacing back and forth about a gap, for half a minute. */
  const pace = (gap: number, swing: number, period: number): number[] => {
    const cam = createCouchCamera()
    hold(cam, [spot(1, 10), spot(2, 10 + gap)], 4)
    const zooms: number[] = []
    for (let i = 0; i < 60 * 30; i++) zooms.push(cam.look(spot(1, 10), [spot(2, 10 + gap + swing * Math.sin((i / 60 / period) * 2 * Math.PI))], TV, FRAME).zoom ?? 1)
    return zooms
  }
  const turns = (zooms: readonly number[]): number => {
    let [n, way] = [0, 0]
    zooms.forEach((z, i) => {
      const d = Math.sign(z - (zooms[i - 1] ?? z))
      if (d && d !== way) [n, way] = [n + (way ? 1 : 0), d]
    })
    return n
  }

  it.each([
    [35.5, 1, 2], [36, 2, 3], [40, 2, 1], [40, 2.5, 6], [44, 3, 4], [50, 2, 3],
  ])('a gap of %s, pacing %s tiles every %s seconds: it settles', (gap, swing, period) => {
    const zooms = pace(gap, swing, period)
    expect(turns(zooms)).toBeLessThanOrEqual(1)
    const late = zooms.slice(60 * 10)
    expect(Math.max(...late) - Math.min(...late)).toBeLessThan(0.01)
  })

  it('at the very end of its reach it lets go once, and does not grab them again at the next step', () => {
    const cam = createCouchCamera()
    const reach = (TV.w - 144) / (TILE_PX * farthest(TV))
    hold(cam, [spot(1, 10), spot(2, 10 + reach - 1)], 4)
    let [changes, was] = [0, true]
    for (let i = 0; i < 60 * 30; i++) {
      const look = cam.look(spot(1, 10), [spot(2, 10 + reach + 2 * Math.sin(i / 20))], TV, FRAME)
      const between = look.x > 20
      if (between !== was) changes++
      was = between
    }
    expect(changes).toBe(1)
  })

  it('somebody who comes well back is taken in again', () => {
    const cam = createCouchCamera()
    hold(cam, [spot(1, 10), spot(2, 90)], 3)
    expect(hold(cam, [spot(1, 10), spot(2, 40)], 4).x).toBe(25)
  })

  it('comes close again once they have been together for a while, not the moment they are', () => {
    const cam = createCouchCamera()
    const back = hold(cam, [spot(1, 10), spot(2, 55)], 4).zoom!
    expect(hold(cam, [spot(1, 10), spot(2, 14)], 0.9).zoom).toBe(back)
    const look = hold(cam, [spot(1, 10), spot(2, 14)], 8)
    expect(look).toEqual({ x: 12, y: 20 }) // and says nothing more of a zoom
  })
})

describe('who is left out', () => {
  it('the farthest first: three on a screen, one of them a deck away', () => {
    const look = hold(createCouchCamera(), [spot(1, 10), spot(2, 200), spot(3, 20)], 4)
    expect(look).toEqual({ x: 15, y: 20 })
  })

  it('of two who will not both fit, the nearer one is held, in whatever order they come', () => {
    const [a, b] = [spot(2, 10), spot(3, 80)] // forty tiles one way, thirty the other
    expect(hold(createCouchCamera(), [spot(1, 50), a, b], 4).x).toBe(65)
    expect(hold(createCouchCamera(), [spot(1, 50), b, a], 4).x).toBe(65)
  })

  it('four in a crowd are all held', () => {
    const four: [Spot, ...Spot[]] = [spot(1, 10, 10), spot(2, 40, 12), spot(3, 25, 22), spot(4, 12, 20)]
    const look = hold(createCouchCamera(), four, 4)
    expect(four.map((s) => inside(look, s))).toEqual([true, true, true, true])
  })
})

describe('jumps and odd frames', () => {
  it('the next floor: it is with them at once, not on its way', () => {
    const cam = createCouchCamera()
    hold(cam, [spot(1, 10), spot(2, 30)], 4)
    expect(cam.look(spot(1, 70), [spot(2, 74)], TV, FRAME).x).toBe(72)
  })

  it('somebody else leads: it looks where it looked, and glides', () => {
    const cam = createCouchCamera()
    const before = hold(cam, [spot(1, 10), spot(2, 30)], 3)
    const after = cam.look(spot(2, 30), [], TV, FRAME)
    expect(Math.abs(after.x - before.x)).toBeLessThan(0.6)
    expect(hold(cam, [spot(2, 30)], 5)).toEqual({ x: 30, y: 20 })
  })

  it.each([0, NaN, -1, Infinity])('a frame of %s seconds moves nothing and breaks nothing', (dt) => {
    const cam = createCouchCamera()
    const before = hold(cam, [spot(1, 10), spot(2, 55)], 3)
    const look = cam.look(spot(1, 10), [spot(2, 55)], TV, dt)
    expect(look).toEqual(before)
  })

  it('a glass with no room on it at all gives numbers all the same', () => {
    for (const glass of [{ w: 0, h: 0, zoom: 1 }, { w: 100, h: 100, zoom: 0.5 }]) {
      const look = hold(createCouchCamera(), [spot(1, 10), spot(2, 12)], 2, glass)
      expect([look.x, look.y, look.zoom ?? 1].every(Number.isFinite)).toBe(true)
    }
  })
})

describe('how far back', () => {
  it('is measured from the size they chose, and stops where a diver would be lost', () => {
    const at = (w: number, zoom: number): number => farthest({ w, h: 500, zoom })
    expect(at(1280, 1)).toBeCloseTo(2 / 3)
    expect(at(1280, 3)).toBeCloseTo(2)
    expect(at(1280, 0.5)).toBe(0.5) // as far out as there is: it stays
    expect(at(1920, 1)).toBe(1) // sixty tiles across already
    expect(at(2560, 1)).toBe(1)
    expect(at(1920, 2)).toBeCloseTo(4 / 3)
    expect(at(568, 0.6)).toBe(0.5) // no farther than the zoom buttons go
  })

  it('a zoom changed while it has stepped back is obeyed', () => {
    const cam = createCouchCamera()
    const pair: [Spot, Spot] = [spot(1, 10), spot(2, 50)]
    const back = hold(cam, pair, 3).zoom!
    expect(back).toBeLessThan(1)
    expect(hold(cam, pair, 3, { ...TV, zoom: 0.6 }).zoom ?? 0.6).toBe(0.6)
    expect(hold(cam, pair, 6, { ...TV, zoom: 1.2 }).zoom).toBeGreaterThan(0.6)
  })
})

describe('whom it follows', () => {
  const four = (): Entity[] => {
    const w = createWorld(7, 1)
    return [0, 1, 2, 3].map((i) => spawnPlayer(w, i, 10 + i, 10))
  }
  const here = new Set([0, 1, 2])
  const ids = ({ lead, others }: Crowd) => [lead, ...others].map((e) => (e as Entity).playerCtl?.playerId ?? `the place of ${e.id}`)
  /** Dead for good, and looking over the shoulder of this one. */
  const watching = (e: Entity): Watched => ({ slot: e.playerCtl!.playerId, pos: { ...e.pos }, prevPos: { ...e.pos } })

  it('everybody who plays on this screen, and nobody who plays elsewhere', () => {
    const p = four()
    expect(ids(crowd(p, here, p[0]!))).toEqual([0, 1, 2])
    expect(ids(crowd(p, new Set([0]), p[0]!))).toEqual([0])
  })

  it('somebody down is still held, somebody dead for good is not', () => {
    const p = four()
    p[1]!.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    p[2]!.dead = true
    expect(ids(crowd(p, here, p[0]!))).toEqual([0, 1])
  })

  it('the first of the living leads when the one it followed is dead', () => {
    const p = four()
    p[0]!.dead = true
    expect(ids(crowd([...p].reverse(), here, p[0]!))).toEqual([1, 2])
    p[1]!.dead = p[2]!.dead = true
    const { lead, others } = crowd(p, here, p[0]!) // nobody left here: it stays
    expect([lead.pos, others]).toEqual([p[0]!.pos, []])
  })

  it('the dead watch one of these: that one leads, the others stay beside them, and the lights stay on', () => {
    const p = four()
    p[0]!.dead = true
    expect(ids(crowd(p, here, p[0]!, watching(p[2]!)))).toEqual([2, 1])
    expect(crowd(p, here, p[0]!, watching(p[2]!)).here).toBe(true)
    expect(crowd(p, here, p[0]!).here).toBe(true) // before they have sat down, too
    expect(crowd([...four()], here, four()[0]!).here).toBe(true) // and with nobody dead
  })

  it('the dead watch a friend who plays elsewhere: it looks where that friend is, by itself, after a blink', () => {
    const p = four()
    p[0]!.dead = p[1]!.dead = p[2]!.dead = true
    const seat = watching(p[3]!)
    expect(crowd(p, here, p[0]!, seat)).toEqual({ lead: { id: p[0]!.id, pos: seat.pos, prevPos: seat.prevPos }, others: [], here: false })
  })

  it('the living have their own eyes, whatever a seat says', () => {
    const p = four()
    p[3]!.pos.x += STOREY_STRIDE
    expect(ids(crowd(p, here, p[0]!, watching(p[3]!)))).toEqual([0, 1, 2])
  })

  it('the first is down and somebody here is not: that one leads, and whoever lies there is held like the rest', () => {
    const p = four()
    p[0]!.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    expect(ids(crowd(p, here, p[0]!, undefined, p[1]!))).toEqual([1, 0, 2])
    expect(crowd(p, here, p[0]!, undefined, p[1]!).here).toBe(true)
  })

  it('and runs too far for both: it goes with the one who is running', () => {
    const [p0, p1] = four() as [Entity, Entity]
    const cam = createCouchCamera()
    const frame = (standIn?: Entity): Look => {
      const { lead, others } = crowd([p0, p1], here, p0, undefined, standIn)
      const at = (e: { id: number; pos: { x: number; y: number } }): Spot => spot(e.id, e.pos.x, e.pos.y)
      return cam.look(at(lead), others.map(at), TV, FRAME)
    }
    for (let i = 0; i < 300; i++) frame()
    p0.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    let was = frame()
    for (; p1.pos.x < 100; p1.pos.x += 0.12) {
      const look = frame(p1)
      expect(Math.abs(look.x - was.x), `at ${p1.pos.x}`).toBeLessThan(2) // it glides there
      expect(inside(look, spot(p1.id, p1.pos.x, p1.pos.y)), `at ${p1.pos.x}`).toBe(true)
      was = look
    }
  })

  it('they are up the stairs: the eyes are with them, and only whoever is there too is held', () => {
    const p = four()
    p[0]!.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    p[2]!.pos.x += STOREY_STRIDE
    const up = crowd(p, here, p[0]!, undefined, p[2]!)
    expect([ids(up), up.here]).toEqual([[2], true])
  })

  it('dead for good: the friend beside them until they have sat down, and then whom they watch', () => {
    const p = four()
    p[0]!.dead = true
    p[1]!.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    expect(ids(crowd(p, here, p[0]!, undefined, p[2]!))).toEqual([2, 1])
    expect(ids(crowd(p, here, p[0]!, watching(p[1]!), p[2]!))).toEqual([1, 2])
  })

  it('the friend here is on another storey: the eyes go there after a blink, and hold whoever is there too', () => {
    const p = four()
    p[0]!.dead = true
    for (const e of [p[1]!, p[2]!]) e.pos.x += STOREY_STRIDE
    expect(crowd(p, here, p[0]!)).toMatchObject({ lead: { id: p[0]!.id, pos: p[0]!.pos }, others: [], here: false })
    const seated = crowd(p, here, p[0]!, watching(p[2]!))
    expect(ids(seated)).toEqual([2, 1])
    expect(seated.here).toBe(false)
  })

  it('sitting down beside somebody it already follows does not move it at all', () => {
    const p = four()
    p[0]!.dead = true
    const cam = createCouchCamera()
    const look = (seat?: Watched): Look => {
      const { lead, others } = crowd(p, here, p[0]!, seat)
      const at = (e: { id: number; pos: { x: number; y: number } }): Spot => spot(e.id, e.pos.x, e.pos.y)
      return cam.look(at(lead), others.map(at), TV, FRAME)
    }
    for (let i = 0; i < 300; i++) look()
    const before = look()
    expect(look(watching(p[1]!))).toEqual(before)
  })

  it('up the stairs there is no gliding: it is there at once', () => {
    const cam = createCouchCamera()
    hold(cam, [spot(1, 10), spot(2, 14)], 3)
    const up = STOREY_STRIDE + 12
    expect(cam.look(spot(2, up), [], TV, FRAME)).toEqual({ x: up, y: 20 })
    // And with somebody taken in on the way, no more than that: it glides from the one who leads.
    hold(cam, [spot(1, 10), spot(2, 14)], 3)
    expect(cam.look(spot(1, up), [spot(3, up + 4)], TV, FRAME).x).toBeGreaterThanOrEqual(up)
  })

  it('nobody on another storey', () => {
    const p = four()
    p[1]!.pos.x += STOREY_STRIDE
    expect(ids(crowd(p, here, p[0]!))).toEqual([0, 2])
  })
})

describe('another floor, or another run', () => {
  it('is looked at as if this were the first of all, wherever the last one ended', () => {
    const [cam, first] = [createCouchCamera(), createCouchCamera()]
    expect(hold(cam, [spot(1, 60), spot(2, 105)], 3).zoom).toBeLessThan(1)
    cam.arrive()
    // New Seed: other bodies, by other numbers.
    for (let i = 0; i < 90; i++) {
      const crew = [spot(301, 12 + i / 9), [spot(302, 14)], TV, FRAME] as const
      const look = cam.look(...crew)
      expect(look).toEqual(first.look(...crew))
      expect(Math.abs(look.x - 13)).toBeLessThan(6)
      expect(look.zoom).toBeUndefined()
    }
  })
})

describe('a steady picture', () => {
  /** P2 walks off the TV: P1 is looked at alone, the next frame. Then P2 leads. */
  const run = (steady?: boolean) => {
    const cam = createCouchCamera()
    const [one, two, gone] = [spot(1, 10), spot(2, 26), spot(2, 70)]
    for (let i = 0; i < 200; i++) cam.look(one, [two], TV, FRAME, steady)
    const let_go = cam.look(one, [gone], TV, FRAME, steady)
    for (let i = 0; i < 400; i++) cam.look(one, [gone], TV, FRAME, steady)
    return { let_go: let_go.x, led: cam.look(gone, [one], TV, FRAME, steady).x }
  }

  it('is with whoever it follows at once, and does not travel there', () => {
    expect(run(true)).toEqual({ let_go: 10, led: 70 })
  })

  it('for everybody else it travels as it always did', () => {
    const got = run()
    expect(got).toEqual(run(false))
    expect(got.let_go).toBeCloseTo(10 + 8 * Math.exp(-3 / 60), 6)
    expect(got.led).toBeCloseTo(70 - 60 * Math.exp(-3 / 60), 6)
  })
})
