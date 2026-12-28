// "She called out," says the technician. "It is in the log. It just had no name on it."

import { describe, expect, it } from 'vitest'
import { coopRig } from '../app/earshotTestkit'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { walledRoom, worldFromRows } from '../game/testkit'
import type { SimEvent } from '../game/types'
import { hearingIn } from './hearing'
import { createWhoWas } from './whoWas'

const body = (id: number, slot?: number): Entity => {
  const e = makeEntity(slot === undefined ? 'npc' : 'player', slot === undefined ? 'mutant' : 'player', id, 5)
  e.id = id
  if (slot !== undefined) e.playerCtl = { playerId: slot } as Entity['playerCtl']
  return e
}
const [ada, bea, brute] = [body(1, 0), body(2, 1), body(3)]
const falls = (id: number): SimEvent => ({ type: 'death', x: 0, y: 0, entityId: id })
const frame = (entities: Entity[], events: SimEvent[] = [], runEpoch = 1): Pick<RenderView, 'entities' | 'events' | 'runEpoch'> => ({ entities, events, runEpoch })

describe('whom the news can speak of', () => {
  it('while nobody is missing it is the very list it was given', () => {
    const who = createWhoWas()
    const all = [ada, bea, brute]
    expect(who(frame(all))).toBe(all)
    expect(who(frame(all, [falls(2)]))).toBe(all) // only down: she is still there
  })

  it('a player swept off in the tick that says so is in it, for that one frame', () => {
    const who = createWhoWas()
    who(frame([ada, bea]))
    expect(who(frame([ada], [falls(2)]))).toEqual([ada, bea])
    expect(who(frame([ada], [falls(2)]))).toEqual([ada])
  })

  it('also when the picture lost her a while before the news came', () => {
    const who = createWhoWas()
    who(frame([ada, bea]))
    for (let i = 0; i < 5; i++) expect(who(frame([ada]))).toEqual([ada])
    expect(who(frame([ada], [falls(2)]))).toEqual([ada, bea])
  })

  it('both at once', () => {
    const who = createWhoWas()
    who(frame([ada, bea, brute]))
    expect(who(frame([brute], [falls(1), falls(2)]))).toEqual([brute, ada, bea])
  })

  it('creatures are not kept: there are hundreds', () => {
    const who = createWhoWas()
    who(frame([ada, brute]))
    expect(who(frame([ada], [falls(3)]))).toEqual([ada])
  })

  it('the next run has its own dead: an id may be somebody else by then', () => {
    const who = createWhoWas()
    who(frame([ada, bea], [], 1))
    expect(who(frame([ada], [falls(2)], 2))).toEqual([ada])
  })
})

describe('a friend far off falls, on both phones', () => {
  it.each([[2, 'to be helped up'], [0, 'for good']])('with %i to come (%s): the call is heard on each', async (left) => {
    const rig = await coopRig({ makeWorld: (seed) => worldFromRows(walledRoom(90, 12), { seed, hostile: true }) })
    const world = () => rig.hostSession.world
    /** Loudest that a fall of `id` got through to each of them, seen from the other end of the hall. */
    const heard = new Map<string, number>()
    for (const [name, phone] of [['host', rig.host], ['guest', rig.guest]] as const) {
      const who = createWhoWas()
      phone.readers.push((view) => {
        const told = { ...view, entities: who(view) }
        const at = view.self?.pos ?? { x: 0, y: 0 }
        const hear = hearingIn(told, { x: at.x * 32 - 200, y: at.y * 32 - 100, w: 400, h: 200 }, () => true)
        for (const ev of view.events) if (ev.type === 'death') heard.set(`${name} ${ev.entityId}`, Math.max(heard.get(`${name} ${ev.entityId}`) ?? 0, hear(ev).vol))
      })
    }
    const [host, guest] = [0, 1].map((slot) => world().entities.find((e) => e.playerCtl?.playerId === slot)!)
    for (const [e, x] of [[host, 5], [guest, 84]] as const) e.pos.x = e.prevPos.x = x
    await rig.play({ frames: 20 })
    world().revivesLeft = left
    // The guest is bitten, and the host hears of it; and the other way round.
    for (const [who, listener] of [[guest, 'host'], [host, 'guest']] as const) {
      const upright = who.health!.max
      who.health!.hp = 1
      const mutant = spawnNpc(world(), 'mutant', who.pos.x + (who.pos.x > 40 ? -1.2 : 1.2), who.pos.y)
      const fallen = () => who.dead || !!who.playerCtl!.downed
      for (let i = 0; i < 60 && !fallen(); i++) await rig.play({ frames: 5 })
      expect(fallen()).toBe(true)
      await rig.play({ frames: 20 })
      expect(heard.get(`${listener} ${who.id}`), `${listener} hears it`).toBe(0.35)
      mutant.dead = true
      if (left === 0) break // that was the end of one, and with the other it is the end of the run
      delete who.playerCtl!.downed
      who.health!.hp = upright
    }
  })
})
