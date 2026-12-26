// A door frame does not hold on to your sleeve. A round body pushed at the tip of a
// corner rolls round it; a flat wall and an inside corner still stop it dead.
//
// Every frame on the lower decks is worn smooth at shoulder height, on the same side.
// Whoever wore them was in a hurry, and was always going the same way.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../entity'
import { isSolidTile, Tile } from '../levelgen/level'
import { hasLineOfSight } from '../los'
import { spawnPlayer } from '../player'
import { populateWorld, spawnNpc } from '../populate'
import { mulberry32 } from '../rng'
import { deserializeWorld, serializeWorld } from '../serialize'
import { emptyInput, SIM_DT } from '../types'
import { createWorld, tickWorld, type World } from '../world'
import { setupFloor } from './missions'
import { circleFits, moveAndCollide } from './movement'

type Blocked = (tx: number, ty: number) => boolean

const STEP = 0.12
const body = (x: number, y: number, radius = 0.35): Entity => ({ pos: { x, y }, radius }) as Entity
const push = (e: Entity, angle: number, blocked: Blocked, step = STEP): number => {
  const { x, y } = e.pos
  moveAndCollide(e, Math.cos(angle) * step, Math.sin(angle) * step, blocked)
  return Math.hypot(e.pos.x - x, e.pos.y - y)
}
const deg = (d: number): number => (d * Math.PI) / 180

/** One solid tile, its near corner at (10, 10): the body comes from the lower right. */
const post: Blocked = (tx, ty) => tx === 9 && ty === 9

/** A wall across y 10 to 11 with one doorway in it, the tile at x 5. */
const doorway: Blocked = (tx, ty) => ty === 10 && tx !== 5

describe('a body on the tip of a corner', () => {
  it.each([200, 210, 220, 230, 240, 250])('pushed at %i degrees, comes round it', (angle) => {
    const e = body(10.6, 10.6)
    // Slide until something gives: from then on it must keep moving to the far side.
    let least = Infinity
    for (let t = 0; t < 60; t++) least = Math.min(least, push(e, deg(angle), post))
    expect(least).toBeGreaterThan(0.001)
    expect(Math.min(e.pos.x, e.pos.y)).toBeLessThan(9)
  })

  it.each([
    ['straight at the tip', 0],
    ['a hair to one side', 1e-7],
    ['a hair to the other', -1e-7],
    ['a touch to one side', 0.004],
  ])('pushed %s, does not stand there balancing', (_name, off) => {
    for (const angle of [206, 225, 244]) {
      const e = body(10 - Math.cos(deg(angle)) * 0.8, 10 - Math.sin(deg(angle)) * 0.8)
      let t = 0
      for (; t < 60 && Math.min(e.pos.x, e.pos.y) > 9.7; t++) push(e, deg(angle) + off, post)
      expect(t).toBeLessThan(22)
    }
  })

  it.each([
    ['the lower right', 1, 1],
    ['the lower left', -1, 1],
    ['the upper right', 1, -1],
    ['the upper left', -1, -1],
  ])('comes round from %s just the same', (_name, mx, my) => {
    // The same corner and the same push, mirrored about the corner point.
    const mirrored: Blocked = (tx, ty) => tx === (mx > 0 ? 9 : 10) && ty === (my > 0 ? 9 : 10)
    const a = body(10.5, 10.4)
    const b = body(10 + 0.5 * mx, 10 + 0.4 * my)
    for (let t = 0; t < 30; t++) {
      moveAndCollide(a, -0.09, -0.05, post)
      moveAndCollide(b, -0.09 * mx, -0.05 * my, mirrored)
      expect((b.pos.x - 10) * mx).toBeCloseTo(a.pos.x - 10, 9)
      expect((b.pos.y - 10) * my).toBeCloseTo(a.pos.y - 10, 9)
    }
    expect(a.pos.x).toBeLessThan(9.5)
  })

  it('walking square at the end of a wall slips off it, if its middle is clear of the wall', () => {
    const clear = body(5.05, 12)
    for (let t = 0; t < 40; t++) push(clear, deg(270), doorway)
    expect(clear.pos.y).toBeLessThan(10)
    const over = body(4.95, 12)
    for (let t = 0; t < 40; t++) push(over, deg(270), doorway)
    expect(over.pos.x).toBe(4.95)
    expect(over.pos.y).toBeCloseTo(11.35, 3)
  })
})

describe('what still holds', () => {
  it('a flat wall stops a body pushed square at it', () => {
    const e = body(20.5, 12)
    for (let t = 0; t < 40; t++) push(e, deg(270), doorway)
    expect(e.pos).toEqual({ x: 20.5, y: expect.closeTo(11.3501, 6) as number })
  })

  it('an inside corner stops one pushed into it', () => {
    const inside: Blocked = (tx, ty) => tx < 10 || ty < 10
    const e = body(11, 11)
    for (let t = 0; t < 40; t++) push(e, deg(222), inside)
    const { x, y } = e.pos
    for (let t = 0; t < 40; t++) push(e, deg(222), inside)
    expect(e.pos).toEqual({ x, y })
  })

  it('a gap too narrow for a body does not swallow it', () => {
    const e = body(5.5, 12, 0.6)
    for (let t = 0; t < 60; t++) push(e, deg(270), doorway)
    expect(e.pos.y).toBeGreaterThan(11)
    expect(circleFits(e.pos.x, e.pos.y, 0.6, doorway)).toBe(true)
  })

  it('two blocks that touch at a point let nobody through between them', () => {
    const pinch: Blocked = (tx, ty) => (tx === 9 && ty === 10) || (tx === 10 && ty === 9)
    for (let a = 180; a <= 270; a += 3) {
      const e = body(10.7, 10.7)
      for (let t = 0; t < 80; t++) push(e, deg(a), pinch)
      expect(Math.min(e.pos.x, e.pos.y)).toBeGreaterThan(10)
    }
  })

  it('somebody already stuck inside a wall is not thrown out of it', () => {
    const e = body(10.1, 10.05)
    push(e, deg(200), post)
    expect(Math.hypot(e.pos.x - 10.1, e.pos.y - 10.05)).toBeLessThanOrEqual(STEP + 2e-4)
  })
})

describe('on two thousand made-up decks', () => {
  it('nobody ends up in a wall, goes further than pushed, goes backwards, or hangs on a tip', () => {
    const rng = mulberry32(1226)
    let rolled = 0
    for (let n = 0; n < 2000; n++) {
      const walls = new Set<number>()
      for (let i = 0; i < 64; i++) if (rng.next() < 0.3) walls.add(i)
      const blocked: Blocked = (tx, ty) => tx < 0 || ty < 0 || tx > 7 || ty > 7 || walls.has(ty * 8 + tx)
      const r = 0.2 + rng.next() * 0.3
      const e = body(1 + rng.next() * 6, 1 + rng.next() * 6, r)
      if (!circleFits(e.pos.x, e.pos.y, r, blocked)) continue
      const step = 0.02 + rng.next() * 0.5
      const angle = rng.next() * Math.PI * 2
      for (let t = 0; t < 25; t++) {
        const { x, y } = e.pos
        const went = push(e, angle, blocked, step)
        expect(circleFits(e.pos.x, e.pos.y, r, blocked), `deck ${n}`).toBe(true)
        expect(went).toBeLessThanOrEqual(step + 1e-3)
        expect((e.pos.x - x) * Math.cos(angle) + (e.pos.y - y) * Math.sin(angle)).toBeGreaterThan(-1e-3)
        if (went < 1e-9) {
          // Stopped for good: then a flat face or a second tip is in the way, never one tip on its own.
          const tip = { x: Math.round(e.pos.x), y: Math.round(e.pos.y) }
          const ox = e.pos.x - tip.x
          const oy = e.pos.y - tip.y
          const around = [blocked(tip.x - 1, tip.y - 1), blocked(tip.x, tip.y - 1), blocked(tip.x - 1, tip.y), blocked(tip.x, tip.y)]
          const own = around[(oy < 0 ? 0 : 2) + (ox < 0 ? 0 : 1)]
          expect(own).toBe(false)
          const lone = around.filter(Boolean).length === 1 && around[(oy < 0 ? 2 : 0) + (ox < 0 ? 1 : 0)]
          const alone = Math.floor(e.pos.x + r + step) - Math.floor(e.pos.x - r - step) === 1 && Math.floor(e.pos.y + r + step) - Math.floor(e.pos.y - r - step) === 1
          expect(lone && alone, `deck ${n} hangs on a tip`).toBe(false)
          break
        }
        rolled++
      }
    }
    expect(rolled).toBeGreaterThan(10_000)
  })
})

const alone = (seed: number, floor: number): { w: World; p: Entity; doors: { x: number; y: number }[] } => {
  const w = createWorld(seed, floor)
  populateWorld(w)
  setupFloor(w)
  const doors = w.entities.filter((e) => e.door && !e.door.locked).map((e) => ({ x: Math.floor(e.pos.x), y: Math.floor(e.pos.y) }))
  const p = spawnPlayer(w, 0, w.level.spawn.x, w.level.spawn.y)
  w.entities = [p]
  w.byId = new Map([[p.id, p]])
  return { w, p, doors }
}

describe('on real floors', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('floor %i: hold the stick at any open doorway and you go through', (floor) => {
    const { w, p, doors } = alone(400 + floor, floor)
    const solid: Blocked = (tx, ty) => isSolidTile(w.level, tx, ty)
    let tries = 0
    const missed: string[] = []
    for (const d of doors) {
      const flat = solid(d.x - 1, d.y) || solid(d.x + 1, d.y) // the wall runs east and west
      for (const side of [-1, 1]) {
        for (const [lean, aim] of [[-0.9, 0.3], [-0.9, -0.3], [-0.4, -0.35], [0.4, 0.35], [0.9, 0.3], [0.9, -0.3]]) {
          const x = d.x + 0.5 + (flat ? lean : side * 1.5)
          const y = d.y + 0.5 + (flat ? side * 1.5 : lean)
          if (!circleFits(x, y, p.radius, solid)) continue
          p.pos = { x, y }
          p.prevPos = { x, y }
          p.vel = { x: 0, y: 0 }
          // Anywhere in the opening, as a thumb would: nobody aims for the dead middle.
          const a = Math.atan2(d.y + 0.5 + (flat ? 0 : aim) - y, d.x + 0.5 + (flat ? aim : 0) - x)
          const input = new Map([[0, { ...emptyInput(), moveX: Math.cos(a), moveY: Math.sin(a) }]])
          tries++
          let through = false
          for (let t = 0; t < 45 && !through; t++) {
            p.health!.hp = p.health!.max
            tickWorld(w, input)
            w.entities = [p] // whatever the deck sends for you may not stand in the door
            w.byId = new Map([[p.id, p]])
            through = Math.floor(p.pos.x) === d.x && Math.floor(p.pos.y) === d.y
          }
          if (!through) missed.push(`door ${d.x},${d.y} from ${x},${y}: ends at ${p.pos.x.toFixed(2)},${p.pos.y.toFixed(2)}`)
        }
      }
    }
    expect(tries).toBeGreaterThan(20)
    expect(missed).toEqual([])
  })
})

const set = (w: World, x: number, y: number, open: boolean): void => {
  w.level.tiles[y * w.level.w + x] = open ? Tile.Floor : Tile.Wall
  w.level.solid[y * w.level.w + x] = open ? 0 : 1
}

/** Two rooms side by side, one doorway between them at (20, 20). You are in the right one. */
const twoRooms = (): { w: World; p: Entity } => {
  const w = createWorld(7, 1, 'normal', false)
  w.level.tiles.fill(Tile.Wall)
  w.level.solid.fill(1)
  for (let y = 16; y <= 24; y++) for (let x = 14; x <= 26; x++) set(w, x, y, x !== 20 || y === 20)
  const p = spawnPlayer(w, 0, 22.5, 18.5)
  p.health!.hp = p.health!.max = 100_000
  return { w, p }
}

/** What came of a creature told where you are: how long it took to be at arm's length,
 * and the longest it pushed at something without moving at all. */
const hunt = (kind: string, x: number, y: number, px: number, py: number, reload = false): { ticks: number; hung: number } => {
  let { w, p } = twoRooms()
  p.pos = { x: px, y: py }
  p.prevPos = { x: px, y: py }
  let e = spawnNpc(w, kind, x, y)
  e.ai!.mode = 'aggro'
  e.ai!.targetId = p.id
  e.ai!.lastKnownTargetPos = { x: px, y: py }
  let run = 0
  let hung = 0
  for (let t = 0; t < 300; t++) {
    const from = { ...e.pos }
    tickWorld(w, new Map([[0, emptyInput()]]))
    const pushing = Math.hypot(e.intent.x, e.intent.y) > 0.3
    run = pushing && Math.hypot(e.pos.x - from.x, e.pos.y - from.y) < 0.002 ? run + 1 : 0
    hung = Math.max(hung, run)
    if (Math.hypot(e.pos.x - p.pos.x, e.pos.y - p.pos.y) < 2) return { ticks: t, hung }
    if (reload && t % 7 === 0) {
      w = deserializeWorld(structuredClone(serializeWorld(w)))
      p = w.byId.get(p.id)!
      e = w.byId.get(e.id)!
    }
  }
  return { ticks: Infinity, hung }
}

describe('a creature after you in the next room', () => {
  const YOU = [[22.5, 18.5], [22.5, 22.5], [24.5, 19.2], [21.6, 21.4], [25.2, 20.5]]
  const STARTS = [15.5, 17.2, 19.1].flatMap((x) => [17.5, 18.25, 19, 19.75, 20.5, 21.25, 22, 22.75, 23.5].map((y) => [x, y]))

  it.each(['sporeling', 'brute', 'warden', 'stalker'])('%s: never hangs on the door frame', (kind) => {
    const hung = YOU.flatMap(([px, py]) => STARTS.filter(([x, y]) => hunt(kind, x, y, px, py).hung > 4).map(([x, y]) => `from ${x},${y} to you at ${px},${py}`))
    expect(hung).toEqual([])
  })

  it.each(['sporeling', 'brute', 'warden', 'stalker'])('%s: if it sees you, it gets to you', (kind) => {
    const w = twoRooms().w
    const seen = YOU.flatMap(([px, py]) => STARTS.filter(([x, y]) => Math.hypot(px - x, py - y) < 7 && hasLineOfSight(w.level, x, y, px, py)).map(([x, y]) => ({ x, y, px, py })))
    expect(seen.length).toBeGreaterThan(12)
    expect(seen.filter((c) => hunt(kind, c.x, c.y, c.px, c.py).ticks > 150)).toEqual([])
  })

  it('and a save in the middle of it changes nothing', () => {
    expect(hunt('sporeling', 17.2, 21.25, 24.5, 19.2, true)).toEqual(hunt('sporeling', 17.2, 21.25, 24.5, 19.2))
  })
})

it('a step is still a step: nobody gets quicker by leaning on a corner', () => {
  const { w, p } = twoRooms()
  p.pos = { x: 21.6, y: 21.3 }
  p.prevPos = { ...p.pos }
  const input = new Map([[0, { ...emptyInput(), moveX: -0.8, moveY: -0.6 }]])
  for (let t = 0; t < 60; t++) {
    const { x, y } = p.pos
    tickWorld(w, input)
    expect(Math.hypot(p.pos.x - x, p.pos.y - y)).toBeLessThanOrEqual(p.speed * SIM_DT + 1e-3)
  }
  expect(p.pos.x).toBeLessThan(20)
})

/** A step as it was before anybody rolled round anything: along x, then along y, each
 * as far as the wall lets it. */
const squareStep = (x: number, y: number, r: number, dx: number, dy: number, blocked: Blocked): { x: number; y: number } => {
  const EPS = 1e-4
  const along = (p: number, d: number, fits: (v: number) => boolean): number => {
    if (d === 0 || fits(p + d)) return p + d
    const flush = d > 0 ? Math.ceil(p + r) - r - EPS : Math.floor(p - r) + r + EPS
    return (d > 0 ? flush > p && flush < p + d : flush < p && flush > p + d) && fits(flush) ? flush : p
  }
  const nx = along(x, dx, (v) => circleFits(v, y, r, blocked))
  return { x: nx, y: along(y, dy, (v) => circleFits(nx, v, r, blocked)) }
}

describe('away from a corner, nothing has changed', () => {
  // Walks, rolls, throws and shoves, from a mite to the biggest thing aboard.
  it.each([
    ['a crawl', 0.001, 0.02],
    ['a walk', 0.05, 0.14],
    ['a roll', 0.25, 0.4],
    ['a throw', 0.4, 1.6],
  ])('%s ends where it always did, to the last digit, unless the tip of a corner was in the way', (_name, least, most) => {
    let [steps, rolled] = [0, 0]
    for (let seed = 500; seed < 508; seed++) {
      const { w } = alone(seed, 1 + (seed % 8))
      const solid: Blocked = (tx, ty) => isSolidTile(w.level, tx, ty)
      const rng = mulberry32(seed)
      for (const r of [0.2, 0.35, 0.45, 0.6, 0.9]) {
        for (let n = 0; n < 12; n++) {
          const e = body(1 + rng.next() * (w.level.w - 2), 1 + rng.next() * (w.level.h - 2), r)
          if (!circleFits(e.pos.x, e.pos.y, r, solid)) continue
          let a = rng.next() * Math.PI * 2
          for (let t = 0; t < 40; t++) {
            if (rng.next() < 0.05) a = rng.next() * Math.PI * 2
            const size = least + rng.next() * (most - least)
            const [dx, dy] = [Math.cos(a) * size, Math.sin(a) * size]
            const hops = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 0.25))
            const from = { ...e.pos }
            let was = { ...e.pos }
            for (let i = 0; i < hops; i++) was = squareStep(was.x, was.y, r, dx / hops, dy / hops, solid)
            moveAndCollide(e, dx, dy, solid)
            steps++
            expect(circleFits(e.pos.x, e.pos.y, r, solid), 'in a wall').toBe(true)
            expect(Math.hypot(e.pos.x - from.x, e.pos.y - from.y)).toBeLessThan(size + 0.001)
            if (e.pos.x === was.x && e.pos.y === was.y) continue
            rolled++
            expect(tipNear(from, dx, dy, r, solid), `${from.x},${from.y} by ${dx},${dy}`).toBe(true)
          }
        }
      }
    }
    expect(steps).toBeGreaterThan(5000)
    expect(rolled).toBeGreaterThan(5)
    expect(rolled / steps).toBeLessThan(0.05)
  })
})

/** Does the way there pass within reach of a point where a wall turns outwards? */
const tipNear = (from: { x: number; y: number }, dx: number, dy: number, r: number, blocked: Blocked): boolean => {
  const [x0, x1, y0, y1] = [Math.min(0, dx), Math.max(0, dx), Math.min(0, dy), Math.max(0, dy)]
  const off = (c: number, p: number, lo: number, hi: number): number => Math.max(p + lo - c, 0, c - p - hi)
  for (let cy = Math.floor(from.y + y0 - r); cy <= Math.ceil(from.y + y1 + r); cy++) {
    for (let cx = Math.floor(from.x + x0 - r); cx <= Math.ceil(from.x + x1 + r); cx++) {
      const [nw, ne, sw, se] = [blocked(cx - 1, cy - 1), blocked(cx, cy - 1), blocked(cx - 1, cy), blocked(cx, cy)]
      const count = Number(nw) + Number(ne) + Number(sw) + Number(se)
      const turns = count === 1 || (count === 2 && nw === se)
      if (turns && Math.hypot(off(cx, from.x, x0, x1), off(cy, from.y, y0, y1)) < r + 0.001) return true
    }
  }
  return false
}
