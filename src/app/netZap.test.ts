// Bram shoots a frog in the bog, on Odile's station. On his own phone, too, it has to be
// seen where the shock goes from there.
import { describe, expect, it } from 'vitest'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { spawnNpc } from '../game/populate'
import { emptyInput, type InputCmd, type SimEvent } from '../game/types'
import type { World } from '../game/world'
import { wet } from '../game/systems/interactions'
import { jumpsIn } from '../render/zapArcs'
import { coopRig, FRAME } from './earshotTestkit'

const TICK = 2 * FRAME
type Shock = Extract<SimEvent, { type: 'shock' }>

const bog = async (radio?: number) => {
  const thumbs: Partial<InputCmd> = {}
  const rig = await coopRig({
    makeWorld: (seed): World => worldFromRows(walledRoom(40, 12), { seed, hostile: false }),
    guestInput: () => ({ sample: () => ({ ...emptyInput(), aimX: 1, ...thumbs }) }),
    ...(radio && { radio }),
  })
  const w = rig.hostSession.world
  const bram = w.entities.find((e) => e.playerCtl?.playerId === 1)!
  Object.assign(bram.pos, { x: 5, y: 5 })
  arm(bram, 'rivetDriver').mods = [{ id: 'shock', stacks: 1 }]
  const frogs = [9, 10.5, 12, 13.5].map((x) => {
    const e = spawnNpc(w, 'civilian', x, 5)
    Object.assign(e, { speed: 0 })
    e.health = { hp: 400, max: 400, iframes: 0 }
    return e
  })
  const seen = { host: [] as Shock[], guest: [] as Shock[], lines: 0 }
  const only = (events: readonly SimEvent[]): Shock[] => events.filter((e): e is Shock => e.type === 'shock')
  let read = 0
  rig.guest.readers.push((view) => {
    for (const entry of view.eventLog ?? []) {
      if (entry.tick <= read) continue
      read = entry.tick
      seen.guest.push(...only(entry.events))
      seen.lines += jumpsIn(entry.events, (id) => view.entities.find((e) => e.id === id)?.pos).length
    }
  })
  const step = async (n: number): Promise<void> => {
    for (let i = 0; i < n; i++) {
      for (const f of frogs) wet(w, f)
      rig.host.frame(TICK)
      seen.host.push(...only(w.events))
      await rig.deliver()
      rig.guest.frame(TICK)
    }
  }
  await step(10)
  return { step, thumbs, seen, frogs }
}

describe('on a friend’s phone', () => {
  it('every stretch of the way is there, and a line for each', async () => {
    const { step, thumbs, seen, frogs } = await bog()
    thumbs.attack = true
    await step(60)
    thumbs.attack = false
    await step(20)
    const told = seen.host.filter((e) => e.fromId !== undefined)
    expect(told.length).toBeGreaterThanOrEqual(6)
    expect(new Set(told.map((e) => e.targetId))).toEqual(new Set(frogs.slice(1).map((f) => f.id)))
    expect(seen.guest.filter((e) => e.fromId !== undefined).map((e) => [e.fromId, e.targetId])).toEqual(told.map((e) => [e.fromId, e.targetId]))
    expect(seen.lines).toBe(told.length)
  })
})
