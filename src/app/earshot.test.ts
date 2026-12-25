// @vitest-environment happy-dom
//
// Who hears the station. The host rings a bell once; this counts how often each
// reader on a co-op guest's phone hears it. Once is right. Never is a friend who
// walks into the alarm, and twice is a friend who runs from last night's.

import { describe, expect, it } from 'vitest'
import { walledRoom, worldFromRows } from '../game/testkit'
import type { SimEvent } from '../game/types'
import type { InputSource } from '../input/input'
import { createKeyboard } from '../input/keyboard'
import { coopRig, createLedger, tally } from './earshotTestkit'
import { createEventReader } from './eventLog'
import type { NetClientSession } from './netClient'

const FRAME = 1 / 60
const bell = (wing: string): SimEvent => ({ type: 'powerCut', wing, byId: 1 })
const room = (seed: number) => worldFromRows(walledRoom(30, 12), { seed, hostile: false })

/** main.ts's keyboard: every sample asks the view where `self` stands, to aim
 * the gun at the mouse. */
const mouseAim = (session: () => NetClientSession): InputSource =>
  createKeyboard(() => (session().renderView().self ? { x: 1, y: 0 } : null))

describe('renderView callers that run before the drawn frame', () => {
  it('main.ts:301 readPointerAim: aiming with a mouse must not eat the alarm', async () => {
    const rig = await coopRig({ makeWorld: room, guestInput: mouseAim })
    const ears = createLedger()
    const read = createEventReader()
    rig.guest.readers.push((view) => ears.hear(read(view)))
    for (let t = 0; t < 10; t++) {
      rig.ring(bell(`wing ${t}`))
      rig.host.frame(2 * FRAME)
      await rig.deliver()
      rig.guest.frame(FRAME)
      rig.guest.frame(FRAME)
    }
    expect(tally(rig.sent, ears)).toMatchObject({ lost: [], doubled: [] })
  })

  it('main.ts:1309 currentLevel: a bell already queued when the loop starts is still heard', async () => {
    const rig = await coopRig({ makeWorld: room })
    const ears = createLedger()
    const read = createEventReader()
    rig.guest.readers.push((view) => ears.hear(read(view)))
    rig.ring(bell('the wing you spawn in'))
    rig.host.frame(2 * FRAME)
    await rig.deliver()
    rig.guestSession.renderView() // runLoop reads the level before its first frame
    rig.guest.frame(2 * FRAME)
    expect(tally(rig.sent, ears)).toMatchObject({ lost: [], doubled: [] })
  })

  it('main.ts:1093, 1191, 1277: a tap or Escape between two frames takes nothing', async () => {
    const rig = await coopRig({ makeWorld: room })
    const ears = createLedger()
    const read = createEventReader()
    rig.guest.readers.push((view) => ears.hear(read(view)))
    for (let t = 0; t < 10; t++) {
      rig.ring(bell(`wing ${t}`))
      rig.host.frame(2 * FRAME)
      rig.guest.frame(FRAME)
      await rig.deliver()
      rig.guestSession.renderView()
      rig.guest.frame(FRAME)
      rig.guestSession.renderView()
    }
    rig.guest.frame(2 * FRAME)
    expect(tally(rig.sent, ears)).toMatchObject({ lost: [], doubled: [] })
  })
})

describe('a new run', () => {
  it('does not replay the last run`s bells to the guest', async () => {
    const rig = await coopRig({ makeWorld: room })
    const ears = createLedger()
    const read = createEventReader()
    rig.guest.readers.push((view) => ears.hear(read(view)))
    const step = async (): Promise<void> => {
      rig.host.frame(2 * FRAME)
      await rig.deliver()
      rig.guest.frame(2 * FRAME)
    }
    rig.ring(bell('last night'))
    for (let i = 0; i < 5; i++) await step()
    rig.hostSession.restart()
    await step()
    rig.ring(bell('tonight'))
    for (let i = 0; i < 5; i++) await step()
    expect(tally(rig.sent, ears)).toMatchObject({ lost: [], doubled: [] })
  })
})
