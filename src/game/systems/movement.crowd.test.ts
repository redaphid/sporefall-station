// Forty people and thirty crates in a room for ten. Everybody gives way a little, to
// everybody they touch, in the order they came aboard. The sweep asks most pairs nothing;
// this test asks them all, one by one, and wants the same room afterwards to the last bit.

import { describe, expect, it } from 'vitest'
import { isSolidTile } from '../levelgen/level'
import { mulberry32 } from '../rng'
import { deserializeWorld, serializeWorld } from '../serialize'
import { walledRoom, worldFromRows } from '../testkit'
import type { Entity } from '../entity'
import type { World } from '../world'
import { spawnNpc } from '../populate'
import { spawnPlayer } from '../player'
import { moveAndCollide, movementSystem } from './movement'
import { spawnObject } from './objects'

type Blocked = (tx: number, ty: number) => boolean

/** The rule as it is told, for two. */
const giveWay = (a: Entity, b: Entity, blocked: Blocked): void => {
  const sits = (m: Entity, p: Entity): boolean => m.ai?.activity !== undefined && (m.ai.activity.seat === p.id || m.ai.activity.site === p.id)
  if (sits(a, b) || sits(b, a)) return
  const [dx, dy, rr] = [b.pos.x - a.pos.x, b.pos.y - a.pos.y, a.radius + b.radius]
  const d2 = dx * dx + dy * dy
  if (d2 >= rr * rr) return
  const atEase = (e: Entity): boolean => e.kind === 'interactable' || e.ai?.mode === 'idle' || e.ai?.mode === 'wander'
  if (d2 === 0 && ((atEase(a) && atEase(b)) || a.kind === 'interactable' || b.kind === 'interactable')) return
  const d = Math.sqrt(d2)
  const push = ((rr - d) / 2) * 0.5
  const side = a.id < b.id ? 1 : -1
  const [nx, ny] = d === 0 ? [0.8 * side, 0.6 * side] : [dx / d, dy / d]
  const [ra, rb] = [a.hive !== undefined, b.hive !== undefined]
  if (ra && rb) return
  if (!ra) moveAndCollide(a, -nx * push * (rb ? 2 : 1), -ny * push * (rb ? 2 : 1), blocked)
  if (!rb) moveAndCollide(b, nx * push * (ra ? 2 : 1), ny * push * (ra ? 2 : 1), blocked)
}

/** And for a room: each with each, but two things that cannot walk leave each other be. */
const everyPair = (w: World): number => {
  const shut = new Set(w.entities.filter((d) => d.door && !d.door.open && !d.dead).map((d) => `${Math.floor(d.pos.x)},${Math.floor(d.pos.y)}`))
  const blocked: Blocked = (tx, ty) => isSolidTile(w.level, tx, ty) || shut.has(`${tx},${ty}`)
  const bodies = w.entities.filter((e) => !e.dead && e.health && !e.projectile)
  const before = bodies.map((e) => e.pos.x + e.pos.y * 1e3)
  bodies.forEach((a, i) => bodies.slice(i + 1).forEach((b) => (a.kind === 'interactable' && b.kind === 'interactable') || giveWay(a, b, blocked)))
  return bodies.filter((e, i) => e.pos.x + e.pos.y * 1e3 !== before[i]).length
}

const where = (w: World): string => JSON.stringify(w.entities.map((e) => [e.id, e.pos.x, e.pos.y]))
const twin = (w: World): World => deserializeWorld(serializeWorld(w))

/** Everybody stands still of their own accord, so that all that moves them is each other. */
const crowd = (seed: number, people: number, crates: number, size = 8): World => {
  const rng = mulberry32(seed)
  const rnd = (): number => rng.next()
  const w = worldFromRows(walledRoom(size + 2, size + 2), { seed, hostile: false })
  const at = (): number => 1.4 + rnd() * (size - 0.8)
  const add = [...Array.from({ length: people }, () => 'person'), ...Array.from({ length: crates }, () => 'crate')].sort(() => rnd() - 0.5)
  for (const what of add) {
    if (what === 'crate') spawnObject(w, 'crate', at(), at())
    else if (rnd() < 0.1) spawnPlayer(w, w.entities.length, at(), at())
    else {
      const e = spawnNpc(w, ['civilian', 'brute', 'mutant', 'hivespire'][Math.floor(rnd() * 4)], at(), at())
      e.ai!.mode = (['idle', 'wander', 'aggro', 'seek'] as const)[Math.floor(rnd() * 4)]
    }
  }
  for (const e of w.entities) {
    const fate = rnd()
    const other = w.entities[Math.floor(rnd() * w.entities.length)]
    if (fate < 0.06) e.dead = true
    else if (fate < 0.2) Object.assign(e.pos, other.pos) // on the very same spot
    else if (fate < 0.35 && e.ai) e.ai.activity = { seat: other.id } as never
    else if (fate < 0.4 && e.kind !== 'interactable') e.radius *= 1.5 // a boss among them
    else if (fate < 0.45) delete e.health
    e.prevPos = { ...e.pos }
    e.vel = { x: 0, y: 0 }
    e.intent = { x: 0, y: 0 }
  }
  return w
}

describe('a crowd gives way', () => {
  it('as if each had asked each: forty rooms, thirty ticks, to the last bit', () => {
    let moved = 0
    for (let seed = 1; seed <= 40; seed++) {
      const w = crowd(seed, 10 + (seed % 5) * 8, (seed % 4) * 10)
      const plain = twin(w)
      for (let t = 0; t < 30; t++) {
        movementSystem(w, new Map())
        moved += everyPair(plain)
        expect(where(w), `room ${seed}, tick ${t}`).toBe(where(plain))
      }
    }
    expect(moved).toBeGreaterThan(10_000)
  })

  it('and the next room owes nothing to the last, larger or smaller', () => {
    const alone = where(((w) => (movementSystem(w, new Map()), w))(crowd(7, 12, 5)))
    for (const other of [crowd(8, 90, 60, 16), crowd(9, 1, 0), crowd(10, 0, 3)]) {
      movementSystem(other, new Map())
      const again = crowd(7, 12, 5)
      movementSystem(again, new Map())
      expect(where(again)).toBe(alone)
    }
  })

  it('a push that brings two together who were apart counts within the same tick', () => {
    // Three in a row: the first leans on the second, and so the second on the third.
    const w = worldFromRows(walledRoom(12, 6), { hostile: false })
    const three = [3, 3.5, 4.29].map((x) => spawnNpc(w, 'civilian', x, 3))
    for (const e of three) {
      e.radius = 0.4
      e.ai!.mode = 'aggro'
    }
    movementSystem(w, new Map())
    expect(three[1].pos.x).toBeGreaterThan(3.5)
    expect(three[2].pos.x).toBeGreaterThan(4.29)
  })
})
