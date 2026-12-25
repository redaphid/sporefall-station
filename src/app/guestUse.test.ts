// A guest presses Use once, and the host counts once, whichever of the guest's
// ticks the press falls on. A guest samples its thumbs every tick but writes home
// every other one, so half of all presses used to land in the letter that the host
// reads on two ticks running: the door opened, and shut in the caller's face.

import { describe, expect, it } from 'vitest'
import { makeEntity } from '../game/entity'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import { addEntity, type World } from '../game/world'
import { coopRig, FRAME } from './earshotTestkit'

const TICK = 2 * FRAME

/** An empty room, and one door standing in the middle of it. */
const room = (door: (w: World) => void) => (seed: number): World => {
  const w = worldFromRows(walledRoom(20, 12), { seed, hostile: false })
  door(w)
  return w
}
const hatch = (w: World): void => {
  const d = makeEntity('door', 'door', 9.5, 5.5, 0.5)
  d.door = { open: false, locked: false, lockLevel: 0 }
  d.interact = { verb: 'open', range: 1.3 }
  addEntity(w, d)
}

/** The guest stands at the door and presses Use on the ticks named, from the
 * moment both ends have settled. Returns what the door did. */
const press = async (on: readonly number[], lost: (i: number) => boolean = () => false): Promise<boolean[]> => {
  let i = -Infinity
  const rig = await coopRig({
    makeWorld: room(hatch),
    guestInput: () => ({ sample: (): InputCmd => ({ ...emptyInput(), interact: on.includes(i) }) }),
  })
  const step = async (): Promise<void> => {
    if (!lost(i)) rig.guest.frame(TICK)
    rig.host.frame(TICK)
    await rig.deliver()
  }
  const { world } = rig.hostSession
  for (let n = 0; n < 6; n++) await step()
  const avatar = world.entities.find((e) => e.playerCtl?.playerId === 1)!
  Object.assign(avatar.pos, { x: 9.5, y: 6.6 })
  Object.assign(avatar.prevPos, avatar.pos)
  for (let n = 0; n < 6; n++) await step()
  const did: boolean[] = []
  for (i = 0; i < Math.max(...on) + 12; i++) {
    await step()
    for (const ev of world.events) if (ev.type === 'doorToggle') did.push(ev.open)
  }
  return did
}

describe('a guest\'s Use', () => {
  for (const at of [0, 1, 2, 3]) {
    it(`pressed once, ${at} ticks in: the door opens, and stays open`, async () => {
      expect(await press([at])).toEqual([true])
    })
  }

  it('pressed twice opens it and shuts it, on any two ticks far enough apart to be two letters', async () => {
    for (const gap of [2, 3, 4, 5]) for (const at of [0, 1]) expect(await press([at, at + gap]), `${at}, then ${gap} later`).toEqual([true, false])
  })

  it('pressed once just before the line goes quiet: still once, however long the host waits for the next letter', async () => {
    for (const at of [0, 1]) expect(await press([at], (i) => i > at + 1 && i < at + 9), `tick ${at}`).toEqual([true])
  })
})
