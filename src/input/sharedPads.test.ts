// Two phones, two sofas, one station. A pad in a shared game plays the person
// holding that phone and nobody else, however many pads come out of the drawer.

import { beforeEach, describe, expect, it } from 'vitest'
import { coopRig } from '../app/earshotTestkit'
import type { RenderView } from '../app/session'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import { padAimReticles } from './aim'
import { createGamepadCoop } from './gamepadCoop'
import type { InputSource } from './input'
import { mergePads } from './mergeCmd'
import { withSharedPads } from './sharedPads'

const [A, X, L1, RT, START, R3, RIGHT] = [0, 2, 4, 7, 9, 11, 15]

/** A drawer of pads. `hold` sets everything a pad is doing; no pad until then. */
const drawer = () => {
  const pads: (Gamepad | null)[] = [null, null, null, null]
  return {
    get: () => pads,
    hold: (index: number, down: number[] = [], axes = [0, 0, 0, 0]): void => {
      const buttons = Array.from({ length: 17 }, (_, b) => ({ pressed: down.includes(b), touched: down.includes(b), value: down.includes(b) ? 1 : 0 }))
      pads[index] = { index, id: 'Sofa pad (STANDARD GAMEPAD)', mapping: 'standard', connected: true, buttons, axes } as unknown as Gamepad
    },
    unplug: (index: number): void => void (pads[index] = null),
  }
}

/** Nobody at the keyboard; the mouse was left pointing at the window's corner. */
const desk: InputSource = { sample: () => ({ ...emptyInput(), aimX: 0.6, aimY: -0.8 }) }
const player = (playerId: number, inventory: string[] = [], activeSlot = 0) => ({
  pos: { x: playerId * 10, y: 5 },
  playerCtl: { playerId },
  loadout: { inventory: inventory.map((itemId) => ({ itemId, qty: 1 })), activeSlot },
})
const viewOf = (self: ReturnType<typeof player> | undefined, ...others: ReturnType<typeof player>[]): RenderView =>
  ({ entities: self ? [...others, self] : others, self }) as unknown as RenderView

describe('pads in a shared game', () => {
  let box: ReturnType<typeof drawer>
  let coop: ReturnType<typeof createGamepadCoop>
  let starts: number
  let me: InputSource
  /** Plug pad `i` in, press A to join, and let go. */
  const join = (i: number): void => {
    for (const down of [[A], []]) {
      box.hold(i, down)
      me.sample()
    }
  }

  beforeEach(() => {
    box = drawer()
    coop = createGamepadCoop(box.get, true)
    starts = 0
    me = withSharedPads(desk, coop, () => starts++)
  })

  it('with no pad about, passes the keyboard and touch through untouched', () => {
    expect(me.sample()).toEqual(desk.sample())
    box.hold(0)
    expect(me.sample()).toEqual(desk.sample())
  })

  it('a pad drives this phone\'s own player and takes the aim off the mouse', () => {
    join(0)
    box.hold(0, [RIGHT, RT])
    expect(me.sample()).toMatchObject({ moveX: 1, moveY: 0, attack: true, aimX: 1, aimY: 0 })
    box.hold(0)
    expect(me.sample()).toMatchObject({ moveX: 0, attack: false, aimX: 0, aimY: 0 })
  })

  it('thumbs on the glass still count while a pad lies joined on the sofa', () => {
    const thumbs: InputSource = { sample: () => ({ ...emptyInput(), moveX: -1, roll: true, draftPick: 2 }) }
    me = withSharedPads(thumbs, coop, () => starts++)
    join(0)
    expect(me.sample()).toMatchObject({ moveX: -1, roll: true, draftPick: 2 })
  })

  it('the press that joins does nothing else, for as long as it is held', () => {
    for (const joining of [[A], [X], [START]]) {
      const index = [A, X, START].indexOf(joining[0])
      box.hold(index, joining)
      for (let i = 0; i < 5; i++) expect(me.sample()).toMatchObject({ attack: false, special: false })
      box.hold(index)
      me.sample()
    }
    expect(starts).toBe(0)
  })

  it('a second and third pad play the same player, and seat nobody', () => {
    for (const i of [0, 1, 2]) join(i)
    for (const i of [0, 1, 2]) {
      box.hold(i, [RIGHT, RT])
      expect(me.sample(), `pad ${i}`).toMatchObject({ moveX: 1, attack: true })
      box.hold(i)
      me.sample()
    }
    expect([...coop.sample().inputs.keys()]).toEqual([0])
  })

  it('ADVERSARIAL: a pad on the sofa does not wipe the aim of the one in hand, whichever joined first', () => {
    join(0)
    join(1)
    for (const held of [0, 1]) {
      box.hold(held, [], [0, 0, 0, 1])
      box.hold(1 - held)
      expect(me.sample(), `pad ${held} in hand`).toMatchObject({ aimX: 0, aimY: 1 })
    }
  })

  it('ADVERSARIAL: pad 1 plays on when pad 0 runs out of battery mid-stride', () => {
    join(0)
    join(1)
    box.hold(0, [RIGHT])
    me.sample()
    box.unplug(0)
    expect(me.sample().moveX).toBe(0)
    box.hold(1, [RIGHT])
    expect(me.sample().moveX).toBe(1)
  })

  it('Start asks for the menu once a press, from any pad', () => {
    join(0)
    join(1)
    for (const i of [0, 1]) {
      box.hold(i, [START])
      for (let n = 0; n < 4; n++) me.sample()
      box.hold(i)
      me.sample()
    }
    expect(starts).toBe(2)
  })

  it('taps stay taps: one roll a press', () => {
    join(0)
    box.hold(0, [L1])
    expect([me.sample().roll, me.sample().roll, me.sample().roll]).toEqual([true, false, false])
  })

  it('steps through its own pockets, never those of player 0', () => {
    join(0)
    coop.update(viewOf(player(2, ['rivetDriver', 'coilRepeater', 'grenade']), player(0, ['rivetDriver', 'grenade'])))
    box.hold(0, [R3])
    expect(me.sample().hotbar).toBe(2)
  })

  it('aims from its own player, not from the host', () => {
    join(0)
    coop.update(viewOf(player(2), player(0), player(1)))
    box.hold(0, [], [0, 0, 1, 0])
    me.sample()
    const seated = [0, 1, 2].map((playerId) => ({ playerId, pos: { x: playerId * 10, y: 5 }, dead: false }))
    const [mark, ...more] = padAimReticles(coop.debug(), seated)
    expect(more).toEqual([])
    expect(mark.x).toBeGreaterThan(20)
    expect(mark.y).toBe(5)
  })

  it('ADVERSARIAL: keeps its place while the phone is between bodies', () => {
    join(0)
    coop.update(viewOf(player(3)))
    coop.update(viewOf(undefined, player(0, ['rivetDriver', 'grenade'])))
    box.hold(0, [R3])
    expect(me.sample().hotbar).toBe(-1)
    expect(coop.debug()[0].slot).toBe(3)
  })

  it('on the couch nothing changes: a pad each, a player each', () => {
    const couch = createGamepadCoop(box.get)
    for (const down of [[A], []]) {
      for (const i of [0, 1]) box.hold(i, down)
      couch.sample()
    }
    box.hold(1, [RIGHT])
    const { inputs } = couch.sample()
    expect([...inputs].map(([slot, cmd]) => [slot, cmd.moveX])).toEqual([[0, 0], [1, 1]])
  })
})

describe('two pads, one player', () => {
  const cmd = (over: Partial<InputCmd>): InputCmd => ({ ...emptyInput(), aimX: 0, aimY: 0, ...over })
  it('takes the firmer stick, the firmer aim, and every button', () => {
    const a = cmd({ moveX: 0.4, aimY: 1, attack: true, hotbar: 2 })
    const b = cmd({ moveY: -1, aimX: 0.3, roll: true })
    for (const both of [mergePads(a, b), mergePads(b, a)])
      expect(both).toMatchObject({ moveX: 0, moveY: -1, aimX: 0, aimY: 1, attack: true, roll: true, hotbar: 2, special: false })
  })
})

describe('across the room', () => {
  const hall = () => worldFromRows(walledRoom(24, 12), { seed: 9 })

  it('each phone\'s pad walks and arms its own player, as both phones see it', async () => {
    const [hostBox, guestBox] = [drawer(), drawer()]
    const [hostPads, guestPads] = [hostBox, guestBox].map((b) => createGamepadCoop(b.get, true))
    const rig = await coopRig({
      makeWorld: hall,
      hostInput: withSharedPads(desk, hostPads, () => {}),
      guestInput: () => withSharedPads(desk, guestPads, () => {}),
    })
    const { world } = rig.hostSession
    const [host, guest] = [0, 1].map((id) => world.entities.find((e) => e.playerCtl?.playerId === id)!)
    for (const [i, e] of [host, guest].entries()) {
      e.pos = { x: 4.5, y: 3.5 + 4 * i }
      e.prevPos = { ...e.pos }
      arm(e, 'rivetDriver')
      e.loadout!.inventory = ['rivetDriver', ...(i ? ['coilRepeater'] : []), 'grenade'].map((itemId) => ({ itemId, qty: 1 }))
      e.loadout!.activeSlot = 0
    }
    rig.host.readers.push(hostPads.update)
    rig.guest.readers.push(guestPads.update)
    await rig.play({ frames: 40 })
    const press = async (box: ReturnType<typeof drawer>, down: number[], frames: number): Promise<void> => {
      box.hold(0, down)
      await rig.play({ frames })
      box.hold(0)
      await rig.play({ frames: 12 })
    }
    await press(guestBox, [A], 6)
    await press(hostBox, [A], 6)
    const was = [host.pos.x, guest.pos.x]

    await press(guestBox, [RIGHT], 60)
    expect(host.pos.x).toBe(was[0])
    expect(guest.pos.x).toBeGreaterThan(was[1] + 3)
    await press(hostBox, [RIGHT], 30)
    expect(host.pos.x).toBeGreaterThan(was[0] + 1.5)

    await press(guestBox, [R3], 6)
    expect([host, guest].map((e) => e.loadout!.activeSlot)).toEqual([0, 2])
    await press(hostBox, [R3], 6)
    expect([host, guest].map((e) => e.loadout!.activeSlot)).toEqual([1, 2])

    await rig.play({ frames: 60 })
    const seen = rig.guestSession.peekView().entities
    for (const e of [host, guest]) expect(seen.find((s) => s.id === e.id)!.pos.x).toBeCloseTo(e.pos.x, 1)
    expect(world.entities.filter((e) => e.playerCtl)).toHaveLength(2)
  })
})
