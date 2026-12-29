// The first shot makes the winter, the second ends it. For most that is the end of them
// too, and the ice says so itself; the big ones only want to know who did that.
import { describe, expect, it } from 'vitest'
import type { Entity } from '../entity'
import { spawnNpc } from '../populate'
import { spawnPlayer } from '../player'
import { deserializeWorld, serializeWorld } from '../serialize'
import { arm, runTicks, walledRoom, worldFromRows } from '../testkit'
import type { InputCmd, SimEvent } from '../types'
import type { World } from '../world'
import { applyDamage } from './combat'
import { freeze } from './interactions'
import { isFrozen } from './statusFx'

type Hit = Extract<SimEvent, { type: 'hit' }>
const room = (): World => worldFromRows(walledRoom(24, 10), { seed: 5, hostile: false })
const tough = (w: World, kind = 'boss', hp = 900): Entity => {
  const e = spawnNpc(w, kind, 12, 5.5)
  return Object.assign(e, { speed: 0, health: { hp, max: hp, iframes: 0 } })
}
const hits = (w: World, e: Entity): Hit[] => w.events.filter((ev): ev is Hit => ev.type === 'hit' && ev.targetId === e.id)

describe('a blow that ends somebody’s winter', () => {
  it('says so once, and the next one does not', () => {
    const w = room()
    const e = tough(w)
    freeze(w, e)
    applyDamage(w, e, 10, 5, 5.5, 1, 0)
    e.health!.iframes = 0
    applyDamage(w, e, 10, 5, 5.5, 1, 0)
    expect(hits(w, e).map((h) => [h.amount, 'ice' in h && h.ice])).toEqual([
      [38, true], // ten, five times over, on that hide
      [8, false],
    ])
  })

  it('of one that dies of it the shatter tells, and the hit is as it always was', () => {
    const w = room()
    const e = tough(w, 'mutant', 50)
    freeze(w, e)
    applyDamage(w, e, 10, 5, 5.5, 1, 0)
    expect(hits(w, e)).toHaveLength(1)
    expect('ice' in hits(w, e)[0]).toBe(false)
    expect(w.events.some((ev) => ev.type === 'shatter' && ev.entityId === e.id)).toBe(true)
  })

  it('one hit point left is alive', () => {
    const w = room()
    const e = tough(w, 'mutant', 51)
    freeze(w, e)
    applyDamage(w, e, 10, 5, 5.5, 1, 0)
    expect(e.health!.hp).toBe(1)
    expect(hits(w, e)[0].ice).toBe(true)
  })

  it('a friend in the ice as well, and a blow of nothing', () => {
    const w = room()
    const p = spawnPlayer(w, 0, 6, 5.5)
    freeze(w, p)
    p.health!.iframes = 0
    applyDamage(w, p, 0, 5, 5.5, 1, 0)
    expect(isFrozen(p)).toBe(false)
    expect(hits(w, p).map((h) => h.ice)).toEqual([true])
  })

  it('what bounces off leaves the winter alone', () => {
    const w = room()
    const e = tough(w)
    freeze(w, e)
    e.health!.iframes = 5
    expect(applyDamage(w, e, 10, 5, 5.5, 1, 0)).toBeNull()
    expect(isFrozen(e)).toBe(true)
    expect(hits(w, e)).toEqual([])
  })

  it('with a real gun, from a saved world: the same news on the same tick, both times', () => {
    const w = room()
    const p = spawnPlayer(w, 0, 6, 5.5)
    p.health = { hp: 9000, max: 9000, iframes: 0 }
    arm(p, 'rivetDriver').mods = [{ id: 'frost', stacks: 1 }]
    tough(w, 'mutant')
    const saved = serializeWorld(w)
    const play = (): [number, boolean][] => {
      const at: [number, boolean][] = []
      const v = deserializeWorld(saved)
      const e = v.entities.find((x) => x.archetype === 'mutant')!
      for (let i = 0; i < 150; i++) {
        runTicks(v, new Map([[0, { attack: true, aimX: 1, aimY: 0 } as InputCmd]]), 1)
        for (const h of hits(v, e)) at.push([v.tick, h.ice === true])
      }
      return at
    }
    const one = play()
    expect(one.length).toBeGreaterThan(3)
    // The first freezes, the second breaks it, and no frost holds again so soon.
    expect(one.map(([, ice]) => ice).slice(0, 3)).toEqual([false, true, false])
    expect(play()).toEqual(one)
  })
})
