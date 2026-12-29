// A guest presses Use once, and the host counts once, whichever of the guest's
// ticks the press falls on. A guest samples its thumbs every tick but writes home
// every other one, so half of all presses used to land in the letter that the host
// reads on two ticks running: the door opened, and shut in the caller's face.

import { describe, expect, it } from 'vitest'
import { makeEntity } from '../game/entity'
import { dealFloorDraft } from '../game/systems/draft'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import { addEntity, type World } from '../game/world'
import { coopRig, FRAME } from './earshotTestkit'
import { FRIEND_REST_TICKS } from './handRest'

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

interface Outcome {
  door: boolean[]
  /** The cards taken, by who took them. */
  cards: { byId: number; timedOut: boolean }[]
  guest: number
}

/** The guest stands at the door and presses Use on the ticks named, from the
 * moment both ends have settled. `deal` puts a hand of cards in front of it, and
 * leaves it that many ticks to read them. */
const press = async (on: readonly number[], o: { lost?: (i: number) => boolean; deal?: number } = {}): Promise<Outcome> => {
  let i = -Infinity
  const rig = await coopRig({
    makeWorld: room(hatch),
    guestInput: () => ({ sample: (): InputCmd => ({ ...emptyInput(), interact: on.includes(i) }) }),
  })
  const step = async (): Promise<void> => {
    if (!o.lost?.(i)) rig.guest.frame(TICK)
    rig.host.frame(TICK)
    await rig.deliver()
  }
  const { world } = rig.hostSession
  for (let n = 0; n < 6; n++) await step()
  const avatar = world.entities.find((e) => e.playerCtl?.playerId === 1)!
  Object.assign(avatar.pos, { x: 9.5, y: 6.6 })
  Object.assign(avatar.prevPos, avatar.pos)
  if (o.deal) dealFloorDraft(world, 1)
  for (let n = 0; n < (o.deal ?? 6); n++) await step()
  const did: Outcome = { door: [], cards: [], guest: avatar.id }
  for (i = 0; i < Math.max(...on) + 12; i++) {
    await step()
    for (const ev of world.events) {
      if (ev.type === 'doorToggle') did.door.push(ev.open)
      if (ev.type === 'draftPick') did.cards.push({ byId: ev.byId, timedOut: ev.timedOut })
    }
  }
  return did
}

describe('a guest\'s Use', () => {
  for (const at of [0, 1, 2, 3]) {
    it(`pressed once, ${at} ticks in: the door opens, and stays open`, async () => {
      expect((await press([at])).door).toEqual([true])
    })
  }

  it('pressed twice opens it and shuts it, on any two ticks far enough apart to be two letters', async () => {
    for (const gap of [2, 3, 4, 5]) for (const at of [0, 1]) expect((await press([at, at + gap])).door, `${at}, then ${gap} later`).toEqual([true, false])
  })

  it('pressed once just before the line goes quiet: still once, however long the host waits for the next letter', async () => {
    for (const at of [0, 1]) expect((await press([at], { lost: (i) => i > at + 1 && i < at + 9 })).door, `tick ${at}`).toEqual([true])
  })

  it('takes the card it is pointing at, and leaves the door behind it alone', async () => {
    for (const at of [0, 1]) {
      const { door, cards, guest } = await press([at], { deal: FRIEND_REST_TICKS + 4 })
      expect(cards, `tick ${at}`).toEqual([{ byId: guest, timedOut: false }])
      expect(door, `tick ${at}`).toEqual([])
    }
  })

  it('pressed before anybody could have read the cards, takes none, and does not reach past them for the door', async () => {
    for (const at of [0, 1]) for (const deal of [1, 6]) expect(await press([at], { deal }), `${deal} and ${at}`).toMatchObject({ door: [], cards: [] })
  })
})
