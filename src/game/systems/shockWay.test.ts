// Two frogs, two tiles apart, and one of them was shot. Ask the other what happened and it
// will tell you: nothing, and then everything. So the shock says from whom it came.
import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity } from '../entity'
import { mulberry32 } from '../rng'
import { deserializeWorld, serializeWorld } from '../serialize'
import { arm, runTicks, walledRoom, worldFromRows } from '../testkit'
import type { SimEvent } from '../types'
import { addEntity, type World } from '../world'
import { spawnPlayer } from '../player'
import { ARC_JUMP_RADIUS, shock, wet } from './interactions'
import { hasStatus } from './statusFx'

type Shock = Extract<SimEvent, { type: 'shock' }>
const shocks = (w: World): Shock[] => w.events.filter((e): e is Shock => e.type === 'shock')
/** Who had it from whom, in the order it was told. */
const way = (w: World): [number, number][] => shocks(w).flatMap((e) => (e.fromId === undefined ? [] : [[e.fromId, e.targetId] as [number, number]]))

const pond = (): World => {
  const w = worldFromRows(walledRoom(24, 12), { seed: 7, hostile: true })
  w.events = []
  return w
}
const frog = (w: World, x: number, y: number, over: Partial<Entity> & { soaked?: boolean } = {}): Entity => {
  const { soaked, ...rest } = over
  const e = addEntity(w, makeEntity('npc', 'civilian', x, y))
  e.health = { hp: 400, max: 400, iframes: 0 }
  e.ai ??= { mode: 'idle' } as Entity['ai']
  Object.assign(e, rest)
  if (soaked) wet(w, e)
  return e
}

describe('on dry ground', () => {
  it('it leaps once, and says from whom', () => {
    const w = pond()
    const [a, b, c] = [frog(w, 5, 5), frog(w, 7, 5), frog(w, 9, 5)]
    shock(w, a)
    expect(shocks(w)).toEqual([{ type: 'shock', x: 7, y: 5, targetId: b.id, fromId: a.id }])
    expect(hasStatus(c, 'electrified')).toBe(false)
  })

  it('with nobody in reach there is no way to tell of', () => {
    const w = pond()
    const a = frog(w, 5, 5)
    frog(w, 5 + ARC_JUMP_RADIUS + 0.01, 5)
    shock(w, a)
    expect(shocks(w)).toEqual([])
  })

  it('a real round tells it too, right behind the blow', () => {
    const w = pond()
    const p = spawnPlayer(w, 0, 3, 5)
    arm(p, 'rivetDriver').mods = [{ id: 'shock', stacks: 1 }]
    const [a, b] = [frog(w, 6, 5), frog(w, 8, 5)]
    a.speed = b.speed = 0
    let told: SimEvent[] = []
    for (let t = 0; t < 40 && !told.length; t++) {
      runTicks(w, new Map([[0, { attack: true, aimX: 1, aimY: 0 }]]), 1)
      if (shocks(w).length) told = [...w.events]
    }
    const at = told.findIndex((e) => e.type === 'shock')
    expect(told[at]).toMatchObject({ targetId: b.id, fromId: a.id })
    expect(told.slice(0, at)).toContainEqual(expect.objectContaining({ type: 'hit', targetId: a.id }))
  })
})

describe('in the water', () => {
  it('who was struck has it from nobody, and everybody else from a neighbour', () => {
    const w = pond()
    const all = [0, 1, 2, 3].map((i) => frog(w, 5 + i * 1.5, 5, { soaked: true }))
    shock(w, all[0])
    // It leaps to the nearest first. That one is told once with its sender, and once with its harm.
    expect(way(w)).toEqual([[all[0].id, all[1].id], [all[1].id, all[2].id], [all[2].id, all[3].id]])
    expect(shocks(w).filter((e) => e.targetId === all[1].id)).toHaveLength(2)
    expect(shocks(w).find((e) => e.targetId === all[0].id)).not.toHaveProperty('fromId')
  })

  it('a friend in the same puddle has it from the frog, and still hears what it cost', () => {
    const w = pond()
    const p = spawnPlayer(w, 0, 6.4, 5)
    const a = frog(w, 5, 5, { soaked: true })
    wet(w, p)
    shock(w, a, undefined, p.id)
    expect(shocks(w).find((e) => e.targetId === p.id)).toMatchObject({ fromId: a.id, amount: 20, by: 'electrified' })
  })

  it('a player who is shot is the end of it: nothing leaps from a friend', () => {
    const w = pond()
    const p = spawnPlayer(w, 0, 5, 5)
    frog(w, 6, 5)
    shock(w, p)
    expect(shocks(w)).toEqual([])
  })

  it('whoever feels nothing hands it on, and is named for it', () => {
    const w = pond()
    const a = frog(w, 5, 5, { soaked: true })
    const eel = frog(w, 6.5, 5, { soaked: true, resist: { electrified: 0 } } as Partial<Entity> & { soaked: boolean })
    const b = frog(w, 8, 5, { soaked: true })
    shock(w, a)
    expect(way(w)).toEqual([[a.id, eel.id], [eel.id, b.id]])
    expect(eel.health!.hp).toBe(400)
    expect(b.health!.hp).toBeLessThan(400)
  })

  it('in any crowd: nobody has it twice, from nobody, from afar, or from somebody who had not got it yet', () => {
    const rng = mulberry32(1887)
    let longest = 0
    for (let run = 0; run < 300; run++) {
      const w = pond()
      const crowd = Array.from({ length: 2 + rng.int(0, 14) }, () => frog(w, 2 + rng.next() * 9, 2 + rng.next() * 7, { soaked: rng.next() < 0.8 }))
      const first = crowd[rng.int(0, crowd.length - 1)]
      const before = serializeWorld(w)
      shock(w, first)
      const had = new Set([first.id])
      for (const [from, to] of way(w)) {
        expect(had.has(from), `${from} had it before ${to}`).toBe(true)
        expect(had.has(to), `${to} has it once`).toBe(false)
        const [p, q] = [w.byId.get(from)!.pos, w.byId.get(to)!.pos]
        expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeLessThanOrEqual(ARC_JUMP_RADIUS)
        had.add(to)
      }
      // And nobody lights up without having had it from somebody.
      expect(new Set(crowd.filter((e) => hasStatus(e, 'electrified')).map((e) => e.id))).toEqual(had)
      longest = Math.max(longest, had.size)
      // Told twice, it goes the same way.
      const again = deserializeWorld(before)
      shock(again, again.byId.get(first.id)!)
      expect(again.events).toEqual(w.events)
    }
    expect(longest).toBeGreaterThan(8)
  })
})
