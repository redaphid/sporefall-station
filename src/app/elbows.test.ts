// "After you." "No, after you." The crate said nothing, and went first.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { isSolidTile } from '../game/levelgen/level'
import { spawnNpc } from '../game/populate'
import { spawnPlayer } from '../game/player'
import { moveAndCollide } from '../game/systems/movement'
import { spawnObject } from '../game/systems/objects'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, SIM_DT, type InputCmd } from '../game/types'
import type { World } from '../game/world'
import { createElbows, type Seen } from './elbows'

const WALK = 4.5 * SIM_DT
const room = (): World => worldFromRows(walledRoom(12, 12))
const wallsOf = (w: World) => (tx: number, ty: number): boolean => isSolidTile(w.level, tx, ty)
const still = (e: Entity): Seen => ({ at: { ...e.pos }, going: { x: 0, y: 0 } })

/** The same steps, once on the host and once as a phone foresees them from the
 * first moment on. `ways` is where the stick points, tick by tick. */
const race = (w: World, me: Entity, ways: number[]) => {
  const elbows = createElbows(wallsOf(w))
  const mine: Entity = { ...me, pos: { ...me.pos } }
  const others = w.entities.filter((e) => e !== me).map((e): Entity => ({ ...e, pos: { ...e.pos }, radius: 0.35, hive: undefined, health: undefined }))
  const seen = new Map(others.map((e) => [e.id, still(e)]))
  elbows.rewind(mine)
  let worst = 0
  for (const a of ways) {
    const cmd: InputCmd = { ...emptyInput(), moveX: Math.cos(a), moveY: Math.sin(a) }
    runTicks(w, new Map([[0, cmd]]), 1)
    moveAndCollide(mine, cmd.moveX * WALK, cmd.moveY * WALK, wallsOf(w))
    elbows.step(mine, others, (id) => seen.get(id))
    worst = Math.max(worst, Math.hypot(mine.pos.x - me.pos.x, mine.pos.y - me.pos.y))
  }
  return { elbows, mine, others, seen, worst }
}

describe('leaning on things, foreseen', () => {
  it('is what the host does, to a hair: crates, corners, a crowd of furniture, whichever came first', () => {
    for (let trial = 0; trial < 40; trial++) {
      const w = room()
      const crates = (n: number): void => {
        for (let i = 0; i < n; i++) spawnObject(w, ['crate', 'chair', 'locker'][(trial + i) % 3], 3 + ((trial * 7 + i * 5) % 6), 3 + ((trial * 3 + i * 4) % 6))
      }
      if (trial % 2) crates(6)
      const me = spawnPlayer(w, 0, 2.5, 2.5)
      if (trial % 2 === 0) crates(6)
      const { worst } = race(w, me, Array.from({ length: 60 }, (_, t) => 0.8 + Math.sin(t / 9 + trial) * 1.4))
      expect(worst, `trial ${trial}`).toBeLessThan(1e-9)
    }
  })

  it('shoves a teammate who only stands there, and is stopped by one with their back to the wall', () => {
    for (const x of [6, 10.65]) {
      const w = room()
      const me = spawnPlayer(w, 0, x - 1.5, 6)
      const mate = spawnPlayer(w, 1, x, 6)
      const { worst } = race(w, me, Array.from({ length: 40 }, () => 0))
      expect(mate.pos.x > x + 0.5).toBe(x === 6)
      expect(worst).toBeLessThan(1e-9)
    }
  })

  it('does not budge what has roots', () => {
    const w = room()
    const me = spawnPlayer(w, 0, 4, 6)
    const spire = spawnNpc(w, 'hivespire', 6, 6)
    delete spire.ai
    spire.hive = { nextSpawnAt: Infinity, nextSpreadAt: Infinity, children: [] }
    const { worst } = race(w, me, Array.from({ length: 40 }, () => 0))
    expect(spire.pos.x).toBe(6)
    expect(me.pos.x).toBeLessThan(5.5)
    expect(worst).toBeLessThan(1e-9)
  })

  it('takes no notice of what nobody bumps into: the dead, loot, doors, fire', () => {
    const w = room()
    const me = spawnPlayer(w, 0, 6, 6)
    const elbows = createElbows(wallsOf(w))
    const near = { ...spawnObject(w, 'crate', 5.6, 5.5), id: 99 }
    const others = [{ ...near, dead: true }, { ...near, kind: 'pickup' as const }, { ...near, kind: 'door' as const }, { ...near, kind: 'fire' as const }, { ...near, kind: 'projectile' as const }, { ...near, archetype: 'exit' }]
    elbows.rewind(me)
    for (const e of others) {
      elbows.step(me, [e], () => still(e))
      expect(me.pos, `${e.kind} ${e.archetype}`).toEqual({ x: 6, y: 6 })
      expect(elbows.makeRoom(me, e, { at: e.pos, going: { x: 1, y: 0 } })).toEqual({ x: 0, y: 0 })
    }
    elbows.step(me, [near], () => still(near))
    expect(me.pos).not.toEqual({ x: 6, y: 6 })
  })

  it('knows its own shove from their legs: pushed for a while, then left alone, they stand', () => {
    const w = room()
    const me = spawnPlayer(w, 0, 4, 6)
    const mate = spawnPlayer(w, 1, 5, 6)
    const walk = new Map([[0, { ...emptyInput(), moveX: 1 }]])
    runTicks(w, walk, 20)
    const from = mate.pos.x
    runTicks(w, walk, 3)
    const seen: Seen = { at: { ...mate.pos }, going: { x: (mate.pos.x - from) / 3, y: 0 } }
    expect(seen.going.x).toBeGreaterThan(0.05)
    const elbows = createElbows(wallsOf(w))
    const mine: Entity = { ...me, pos: { ...me.pos } }
    elbows.rewind(mine)
    for (let t = 0; t < 12; t++) {
      runTicks(w, t < 6 ? walk : new Map(), 1)
      if (t < 6) moveAndCollide(mine, WALK, 0, wallsOf(w))
      elbows.step(mine, [{ ...mate, pos: { ...seen.at } }], () => seen)
      expect(Math.abs(mine.pos.x - me.pos.x), `tick ${t}`).toBeLessThan(0.02)
    }
  })

  it('leans on somebody pinned to a wall no harder for having been told of it halfway', () => {
    const w = room()
    const me = spawnPlayer(w, 0, 9.4, 6)
    const mate = spawnPlayer(w, 1, 10.65, 6)
    const walk = new Map([[0, { ...emptyInput(), moveX: 1 }]])
    runTicks(w, walk, 40)
    const elbows = createElbows(wallsOf(w))
    const mine: Entity = { ...me, pos: { ...me.pos } }
    const seen = still(mate)
    elbows.rewind(mine)
    for (let t = 0; t < 10; t++) {
      runTicks(w, walk, 1)
      moveAndCollide(mine, WALK, 0, wallsOf(w))
      elbows.step(mine, [mate], () => seen)
      expect(Math.abs(mine.pos.x - me.pos.x), `tick ${t}`).toBeLessThan(1e-6)
    }
  })

  it('counts a walker’s steps from the latest word, not from the first', () => {
    const w = room()
    const me = spawnPlayer(w, 0, 6, 6)
    const mate = spawnPlayer(w, 1, 7, 6)
    const elbows = createElbows(wallsOf(w))
    const seen: Seen = { at: { x: 7, y: 6 }, going: { x: -WALK, y: 0 } }
    for (let word = 0; word < 3; word++) {
      me.pos = { x: 6, y: 6 }
      elbows.rewind(me)
      elbows.step(me, [mate], () => seen)
      expect(me.pos.x, 'a stride nearer is not near enough').toBe(6)
      for (let t = 0; t < 4; t++) elbows.step(me, [mate], () => seen)
      expect(me.pos.x).toBeLessThan(6)
    }
  })
})

describe('room to be seen in', () => {
  const setup = (dx: number, going: number, waited: number) => {
    const w = room()
    const me = spawnPlayer(w, 0, 6, 6)
    const mate = spawnPlayer(w, 1, 6 + dx, 6)
    const elbows = createElbows(wallsOf(w))
    elbows.rewind({ ...me, pos: { x: 3, y: 6 } })
    const seen: Seen = { at: { ...mate.pos }, going: { x: going, y: 0 } }
    for (let t = 0; t < waited; t++) elbows.step({ ...me, pos: { x: 3, y: 9 } }, [mate], () => seen)
    /** Where they are drawn, `n` ticks running, the easing taking them `back` each time. */
    const drawn = (n: number, back = 0): number[] =>
      Array.from({ length: n }, () => {
        mate.prevPos = { ...mate.pos }
        mate.pos.x -= back
        const { x, y } = elbows.makeRoom(me, mate, seen)
        mate.pos = { x: mate.pos.x + x, y: mate.pos.y + y }
        return Math.round((mate.pos.x - me.pos.x) * 1000) / 1000
      })
    return { me, mate, elbows, seen, drawn }
  }
  it('is given to who walks ahead, two strides at a time, until they are clear of us', () => {
    expect(setup(0.2, WALK, 5).drawn(4)).toEqual([0.5, 0.7, 0.7, 0.7])
  })
  it('makes up for what the easing took back, and no more', () => {
    const { drawn } = setup(0.2, WALK, 5)
    drawn(4)
    expect(drawn(2, 0.4)).toEqual([0.7, 0.7])
    expect(drawn(2, 0.8), 'even from behind us').toEqual([0.7, 0.7])
    expect(setup(0.2, WALK, 5).drawn(1, -0.4), 'nor holds them up when they are in a hurry themselves').toEqual([0.6])
  })
  it('is never more than they will have walked by then', () => {
    expect(setup(0.2, WALK, 1).drawn(8)[7]).toBeCloseTo(0.2 + WALK)
    expect(setup(0.05, 0.02, 90).drawn(8)[7], 'nor half a second on, however long the silence').toBeCloseTo(0.35)
  })
  it('is not for who stands, comes at us, or is clear of us as it is', () => {
    expect(setup(0.2, 0, 5).drawn(3)).toEqual([0.2, 0.2, 0.2])
    expect(setup(0.5, -0.06, 5).drawn(3)).toEqual([0.5, 0.5, 0.5])
    expect(setup(0.8, WALK, 5).drawn(3)).toEqual([0.8, 0.8, 0.8])
  })
  it('is not for who is behind us and will be yet', () => {
    expect(setup(-0.4, 0.06, 5).drawn(3)).toEqual([-0.4, -0.4, -0.4])
    expect(setup(-0.9, WALK, 5).drawn(3), 'nor for who has yet to reach us').toEqual([-0.9, -0.9, -0.9])
  })
  it('takes who will have passed us by then past us, briskly', () => {
    expect(setup(-0.2, WALK * 1.2, 5).drawn(4)).toEqual([0.1, 0.4, 0.7, 0.7])
  })
  it('from any side, at any pace, clears them of us as far as they will be, and takes them nowhere beyond', () => {
    let dice = 11
    const luck = (n: number): number => ((dice = (dice * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 2 * n
    let moved = 0
    for (let i = 0; i < 4000; i++) {
      const w = room()
      const me = spawnPlayer(w, 0, 6, 6)
      const mate = spawnPlayer(w, 1, 6 + luck(0.9), 6 + luck(0.9))
      const elbows = createElbows(wallsOf(w))
      elbows.rewind({ ...me, pos: { x: 2, y: 2 } })
      const seen: Seen = { at: { x: mate.pos.x + luck(0.2), y: mate.pos.y + luck(0.2) }, going: { x: luck(WALK), y: luck(WALK) } }
      const on = i % 6
      for (let t = 0; t < on; t++) elbows.step({ ...me, pos: { x: 2, y: 2 } }, [mate], () => seen)
      const from = { ...mate.pos }
      const eased = i % 2 ? { x: luck(0.3), y: luck(0.3) } : { x: 0, y: 0 }
      for (let t = 0; t < 12; t++) {
        mate.prevPos = t ? { ...mate.pos } : { x: from.x + eased.x, y: from.y + eased.y }
        const { x, y } = elbows.makeRoom(me, mate, seen)
        expect(Math.hypot(x, y), `${i}`).toBeLessThan(0.3 + (t ? 0 : Math.hypot(eased.x, eased.y)) + 1e-9)
        mate.pos = { x: mate.pos.x + x, y: mate.pos.y + y }
      }
      const at = { x: mate.pos.x - from.x, y: mate.pos.y - from.y }
      const then = { x: seen.at.x + seen.going.x * on, y: seen.at.y + seen.going.y * on }
      const [far, will] = [Math.hypot(at.x, at.y), Math.hypot(then.x - from.x, then.y - from.y)]
      expect(far, `${i}`).toBeLessThan(will + 1e-9)
      if (far === 0) continue
      moved++
      expect(at.x * (then.y - from.y) - at.y * (then.x - from.x), `${i}: along their way`).toBeCloseTo(0, 9)
      expect(Math.hypot(mate.pos.x - 6, mate.pos.y - 6), `${i}`).toBeGreaterThan(Math.min(0.7, Math.hypot(then.x - 6, then.y - 6)) - 1e-3)
    }
    expect(moved).toBeGreaterThan(500)
  })
})
