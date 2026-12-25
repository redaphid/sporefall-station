// What a creature does when the trouble is over: it goes on to where it was going.
//
// From the lamplighter's round, deck nine: "One of them stood at the pump for an hour
// with its hands up. I asked who it was waiting for. I do not think it knew."

import { describe, expect, it } from 'vitest'
import type { Entity } from '../entity'
import { spawnPlayer } from '../player'
import { populateWorld, spawnNpc } from '../populate'
import { deserializeWorld, serializeWorld } from '../serialize'
import { expectWorldEqual, runTicks, worldFromScene } from '../testkit'
import { createWorld, type World } from '../world'
import { setupFloor } from './missions'

const NOBODY = new Map([[0, {}]])
const HEATED = ['aggro', 'flee', 'seek'] as const

/** Is it still in a fight or a flight, with nobody to fight or run from? */
const lost = (e: Entity): boolean => {
  const ai = e.ai!
  if (e.dead || ai.dormant || ai.targetId !== undefined) return false
  if (ai.mode === 'flee') return !ai.fleeFrom
  if (ai.mode === 'aggro') return !ai.lastKnownTargetPos
  return ai.mode === 'seek'
}

/** You at `Y`, out of the way behind a wall, and one creature at `c` that was on its way
 * to `w` when the trouble began. */
const errand = (rows: string[], kind = 'civilian'): { w: World; e: Entity; at: { x: number; y: number } } => {
  let e!: Entity
  let at!: { x: number; y: number }
  const w = worldFromScene(
    rows,
    {
      Y: (w, x, y) => void spawnPlayer(w, 0, x + 0.5, y + 0.5),
      c: (w, x, y) => (e = spawnNpc(w, kind, x + 0.5, y + 0.5)),
      w: (_, x, y) => (at = { x: x + 0.5, y: y + 0.5 }),
    },
    { mode: 'casual' },
  )
  e.ai!.home = { ...e.pos }
  e.ai!.waypoint = { ...at }
  return { w, e, at }
}

const HALL = ['##############', '#c.........w.#', '#............#', '##############', '#...........Y#', '##############']

describe('when the trouble is over', () => {
  for (const mode of HEATED) {
    for (const kind of ['civilian', 'sporeling', 'brute', 'scientist'] as const) {
      it(`a ${kind} that was in ${mode} walks on to where it was going`, () => {
        const { w, e, at } = errand(HALL, kind)
        e.ai!.mode = mode
        e.ai!.targetId = 9999 // whoever that was, they are gone
        let near = Infinity
        let longest = 0
        let run = 0
        for (let t = 0; t < 600; t++) {
          runTicks(w, NOBODY, 1)
          near = Math.min(near, Math.hypot(e.pos.x - at.x, e.pos.y - at.y))
          run = lost(e) ? run + 1 : 0
          longest = Math.max(longest, run)
        }
        expect(longest).toBeLessThan(31)
        expect(near).toBeLessThan(0.6)
      })
    }
  }

  it('a guard goes on too, and does not stand there with its fists up', () => {
    const { w, e, at } = errand(HALL, 'warden')
    e.ai!.guard = true
    e.ai!.mode = 'aggro'
    e.ai!.targetId = 9999
    let near = Infinity
    for (let t = 0; t < 600; t++) {
      runTicks(w, NOBODY, 1)
      near = Math.min(near, Math.hypot(e.pos.x - at.x, e.pos.y - at.y))
    }
    expect(near).toBeLessThan(0.6)
  })

  it('with nowhere it was going, it calms down where it is', () => {
    for (const mode of HEATED) {
      const { w, e } = errand(HALL)
      e.ai!.waypoint = undefined
      e.ai!.mode = mode
      e.ai!.targetId = 9999
      runTicks(w, NOBODY, 60)
      expect(['idle', 'wander']).toContain(e.ai!.mode)
    }
  })

  it('a place it can no longer reach is given up, not marched at', () => {
    for (const mode of HEATED) {
      const { w, e } = errand(['##############', '#c.....#...w.#', '#......#.....#', '##############', '#...........Y#', '##############'])
      e.ai!.mode = mode
      e.ai!.targetId = 9999
      runTicks(w, NOBODY, 900)
      expect(lost(e)).toBe(false)
      expect(e.ai!.waypoint?.x === 11.5 && e.ai!.waypoint.y === 1.5).toBe(false)
    }
  })

  it('a fresh fright on the way still counts', () => {
    const { w, e } = errand(HALL)
    e.ai!.mode = 'aggro'
    e.ai!.targetId = 9999
    runTicks(w, NOBODY, 40)
    const p = w.entities.find((x) => x.playerCtl)!
    p.pos = { x: e.pos.x + 2, y: e.pos.y }
    e.health!.hp = 1
    e.ai!.mode = 'flee'
    e.ai!.targetId = p.id
    const x = e.pos.x
    runTicks(w, NOBODY, 12)
    expect(e.ai!.targetId).toBe(p.id)
    expect(e.pos.x).toBeLessThanOrEqual(x)
  })
})

describe('on real floors', () => {
  // The seeds a lamplighter would know: eight decks, and nobody left standing at a pump.
  for (let floor = 1; floor <= 8; floor++) {
    it(`nobody on deck ${floor} is left in a fight with no one`, () => {
      const w = createWorld(100 + floor, floor)
      populateWorld(w)
      setupFloor(w)
      const gs = w.entities.filter((e) => e.ai && !e.ai.dormant)
      const p = spawnPlayer(w, 0, gs[floor].pos.x, gs[floor].pos.y)
      p.health!.hp = p.health!.max = 1e9
      const run = new Map<number, number>()
      let longest = 0
      for (let t = 0; t < 900; t++) {
        // In among them, then gone.
        if (t === 200) p.pos = { x: w.level.spawn.x, y: w.level.spawn.y }
        p.health!.hp = 1e9
        runTicks(w, NOBODY, 1)
        for (const e of w.entities) {
          if (!e.ai) continue
          const n = lost(e) ? (run.get(e.id) ?? 0) + 1 : 0
          run.set(e.id, n)
          longest = Math.max(longest, n)
        }
      }
      expect(longest).toBeLessThan(45)
    })
  }

  it('and the calm is kept in the save', () => {
    const { w, e } = errand(HALL)
    e.ai!.mode = 'flee'
    e.ai!.targetId = 9999
    runTicks(w, NOBODY, 20)
    const twin = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
    runTicks(w, NOBODY, 200)
    runTicks(twin, NOBODY, 200)
    expectWorldEqual(twin, w)
  })
})
