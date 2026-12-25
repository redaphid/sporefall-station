// @vitest-environment happy-dom
//
// Who hears the station. The host rings a bell once; this counts how often the
// co-op guest's phone hears it. Once is right. Never is a friend who walks into
// the alarm, and twice is a friend who runs from last night's.

import { describe, expect, it } from 'vitest'
import { walledRoom, worldFromRows } from '../game/testkit'
import type { SimEvent } from '../game/types'
import type { InputSource } from '../input/input'
import { createKeyboard } from '../input/keyboard'
import { coopRig, createLedger, FRAME, ONCE_EACH, tally, type CoopRig, type CoopRigOptions } from './earshotTestkit'
import { createEventReader } from './eventLog'
import type { NetClientSession } from './netClient'

const TICK = 2 * FRAME
const bell = (wing: string): SimEvent => ({ type: 'powerCut', wing, byId: 1 })
const room = (seed: number) => worldFromRows(walledRoom(30, 12), { seed, hostile: false })

/** The rig, and what one HUD reader on the guest's phone hears. */
const listening = async (opts: CoopRigOptions = {}) => {
  const rig = await coopRig({ makeWorld: room, ...opts })
  const ears = createLedger()
  const read = createEventReader()
  rig.guest.readers.push((view) => ears.hear(read(view)))
  return { ...rig, ears, tally: () => tally(rig.sent, ears) }
}

/** One tick on both phones, the packet between them on time. */
const step = async (rig: CoopRig): Promise<void> => {
  rig.host.frame(TICK)
  await rig.deliver()
  rig.guest.frame(TICK)
}

describe('reading the session between frames', () => {
  /** main.ts's mouse: every sample asks where the player stands, to aim at the
   * pointer from there. */
  const mouse = (session: () => NetClientSession): InputSource => createKeyboard(() => (session().peekView().self ? { x: 1, y: 0 } : null))

  it('aiming with a mouse does not eat the alarm', async () => {
    const rig = await listening({ guestInput: mouse })
    await rig.play({ frames: 60, before: (i) => i % 4 === 0 && rig.ring(bell(`wing ${i}`)) })
    expect(rig.sent).toHaveLength(15)
    expect(rig.tally()).toEqual(ONCE_EACH)
  })

  it('looking at the level before the first frame leaves the opening bell to ring', async () => {
    const rig = await listening()
    rig.ring(bell('the wing you spawn in'))
    rig.host.frame(TICK)
    await rig.deliver()
    rig.guestSession.peekView()
    rig.guest.frame(TICK)
    expect(rig.tally()).toEqual(ONCE_EACH)
  })

  it('a card tapped or Escape pressed between two frames takes nothing', async () => {
    const rig = await listening()
    for (let t = 0; t < 10; t++) {
      rig.ring(bell(`wing ${t}`))
      rig.host.frame(TICK)
      rig.guest.frame(FRAME)
      await rig.deliver()
      rig.guestSession.peekView()
      rig.guest.frame(FRAME)
      rig.guestSession.peekView()
    }
    rig.guest.frame(TICK)
    expect(rig.tally()).toEqual(ONCE_EACH)
  })
})

describe('a new run', () => {
  it.each([
    ['played again', undefined],
    ['on a new seed', 77],
  ])('%s, rings none of the last run`s bells', async (_name, seed) => {
    const rig = await listening()
    rig.ring(bell('last night'))
    for (let i = 0; i < 5; i++) await step(rig)
    rig.hostSession.restart(seed)
    await step(rig)
    rig.ring(bell('tonight'))
    for (let i = 0; i < 5; i++) await step(rig)
    expect(rig.sent).toHaveLength(2)
    expect(rig.tally()).toEqual(ONCE_EACH)
  })
})

describe('a friend who was not there', () => {
  it('and joins late hears what rings from then on, and nothing that rang before', async () => {
    const rig = await listening({ late: true })
    rig.ring(bell('an hour ago'), bell('a minute ago'))
    rig.host.frame(TICK)
    const before = [...rig.sent]
    expect(before).toHaveLength(2)
    await rig.join()
    expect(rig.guestSession.phase).toBe('playing')
    for (let i = 0; i < 3; i++) await step(rig)
    expect(rig.ears.heard).toEqual([])
    rig.ring(bell('now'))
    for (let i = 0; i < 3; i++) await step(rig)
    expect(rig.tally()).toEqual({ lost: before, doubled: [] })
  })

  it('and walks back into range hears no old bell twice, and every new one', async () => {
    const rig = await listening()
    rig.ring(bell('in range'))
    for (let i = 0; i < 3; i++) await step(rig)
    await rig.drop()
    rig.ring(bell('out on the hull'))
    rig.host.frame(TICK)
    rig.guest.frame(TICK)
    const missed = rig.sent.slice(1)
    await rig.join()
    expect(rig.guestSession.phase).toBe('playing')
    rig.ring(bell('home'))
    for (let i = 0; i < 3; i++) await step(rig)
    expect(rig.sent).toHaveLength(3)
    expect(rig.tally()).toEqual({ lost: missed, doubled: [] })
  })
})
