// Where a controller sits when it comes back. Bram's is the old wireless one; Odile's
// has a cable, which the cat has views about.

import { beforeEach, describe, expect, it } from 'vitest'
import type { RenderView } from '../app/session'
import { createGamepadCoop } from './gamepadCoop'
import { BLINK } from './lostSeats'
import { setPadCapture } from './remap'

const A = 0
const START = 9
const RT = 7
const ODILE = 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)'
const BRAM = 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)'

interface Fake {
  id: string
  held: Set<number>
  axes: number[]
}
const fake = (id: string): Fake => ({ id, held: new Set(), axes: [0, 0, 0, 0] })

let list: (Fake | null)[]
let coop: ReturnType<typeof createGamepadCoop>
const shown = (): (Gamepad | null)[] =>
  list.map((f, index) =>
    f && ({
      index,
      id: f.id,
      connected: true,
      mapping: 'standard',
      axes: [...f.axes],
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: f.held.has(i), touched: f.held.has(i), value: f.held.has(i) ? 1 : 0 })),
    } as unknown as Gamepad),
  )
const seats = (): Record<string, number | null> => Object.fromEntries(coop.debug().map((p) => [`${p.padIndex}`, p.slot]))
const pass = (n: number): void => {
  for (let i = 0; i < n; i++) coop.sample()
}
/** Pressed, let go. What the game heard of it. */
const press = (f: Fake, button = A) => {
  f.held.add(button)
  const heard = coop.sample()
  f.held.delete(button)
  coop.sample()
  return heard
}
const unplug = (f: Fake): void => void (list[list.indexOf(f)] = null)
/** As a browser does it: the first place in the list that is open. */
const plug = (f: Fake): void => {
  const open = list.indexOf(null)
  if (open < 0) list.push(f)
  else list[open] = f
}

let odile: Fake
let bram: Fake
beforeEach(() => {
  setPadCapture(false)
  list = []
  coop = createGamepadCoop(shown)
  odile = fake(ODILE)
  bram = fake(BRAM)
  for (const f of [odile, bram]) {
    plug(f)
    press(f)
  }
})

describe('a controller that blinks', () => {
  it.each([1, 2, 7, BLINK])('gone for %i samples, it is back in its seat, with nothing pressed and nothing said', (n) => {
    unplug(bram)
    for (let i = 0; i < n; i++) {
      coop.sample()
      expect(coop.dark()).toEqual([])
    }
    plug(bram)
    bram.axes[0] = 1
    coop.sample()
    expect(seats()).toEqual({ 0: 0, 1: 1 })
    expect(coop.sample().inputs.get(1)!.moveX).toBe(1)
    pass(BLINK * 3)
    expect(coop.dark()).toEqual([])
  })

  it('one sample more, and its seat is empty: now it takes a press', () => {
    unplug(bram)
    pass(BLINK + 1)
    expect(coop.dark().map((s) => s.slot)).toEqual([1])
    plug(bram)
    pass(5)
    expect(seats()).toEqual({ 0: 0, 1: null })
    press(bram)
    expect(seats()).toEqual({ 0: 0, 1: 1 })
    expect(coop.dark()).toEqual([])
  })

  it('while it is out, nobody moves for it', () => {
    bram.axes[0] = 1
    expect(coop.sample().inputs.get(1)!.moveX).toBe(1)
    unplug(bram)
    expect(coop.sample().inputs.has(1)).toBe(false)
  })

  it('what was held all the while is no new press: Start does not pause, a roll is not rolled', () => {
    for (const b of [START, RT, 1]) bram.held.add(b)
    pass(3)
    unplug(bram)
    pass(4)
    plug(bram)
    for (let i = 0; i < 5; i++) {
      const { pauses, inputs } = coop.sample()
      expect(pauses).toEqual([])
      expect(inputs.get(1)).toMatchObject({ roll: false, interact: false, special: false })
    }
  })

  it('it comes back at another place in the list, and still sits where it sat', () => {
    unplug(odile)
    pass(BLINK + 5)
    unplug(bram)
    pass(3)
    plug(bram) // the first open place was Odile's
    coop.sample()
    expect(seats()).toEqual({ 0: 1 })
  })

  it('both at once, when the dongle hiccups, in either order', () => {
    for (const order of [[odile, bram], [bram, odile]]) {
      unplug(odile)
      unplug(bram)
      pass(6)
      for (const f of order) plug(f)
      coop.sample()
      expect(coop.debug().map((p) => [p.id, p.slot]).sort()).toEqual([[BRAM, 1], [ODILE, 0]].sort())
    }
  })

  it('the spare one on the table does not sit down for it', () => {
    const spare = fake(BRAM)
    plug(spare)
    pass(3)
    unplug(bram)
    pass(BLINK)
    expect(seats()).toEqual({ 0: 0, 2: null })
    pass(1)
    expect(coop.dark().map((s) => s.slot)).toEqual([1])
    press(spare)
    expect(seats()).toEqual({ 0: 0, 2: 1 })
  })

  it('nor is another one, put in the same place between two looks, the one that sat there', () => {
    const other = fake('Generic USB Joystick')
    list[1] = other
    coop.sample()
    expect(seats()).toEqual({ 0: 0, 1: null })
    pass(BLINK)
    expect(coop.dark().map((s) => s.slot)).toEqual([1])
    press(other)
    expect(seats()).toEqual({ 0: 0, 1: 1 })
  })

  it('also while somebody is choosing buttons in the settings', () => {
    setPadCapture(true)
    unplug(bram)
    pass(4)
    plug(bram)
    coop.sample()
    setPadCapture(false)
    expect(seats()).toEqual({ 0: 0, 1: 1 })
  })
})

describe('two empty seats', () => {
  const bothOut = (): void => {
    unplug(odile)
    unplug(bram)
    pass(BLINK * 10)
    expect(coop.dark().map((s) => s.slot)).toEqual([0, 1])
  }

  it.each([['Bram', 'Odile'], ['Odile', 'Bram']])('%s is back first, at the first place in the list: each sits where they sat', (first) => {
    bothOut()
    for (const f of first === 'Bram' ? [bram, odile] : [odile, bram]) {
      plug(f)
      pass(3)
      press(f)
    }
    expect(coop.debug().find((p) => p.id === BRAM)!.slot).toBe(1)
    expect(coop.debug().find((p) => p.id === ODILE)!.slot).toBe(0)
    expect(coop.dark()).toEqual([])
  })

  it('and the one who is not back yet is still missed', () => {
    bothOut()
    plug(bram)
    press(bram)
    expect(coop.dark().map((s) => s.slot)).toEqual([0])
  })

  it('two of the same make: back in the old places, both are right; else the first seat goes first', () => {
    const twins = [fake(ODILE), fake(ODILE)]
    list = []
    coop = createGamepadCoop(shown)
    for (const f of twins) {
      plug(f)
      press(f)
    }
    list = [null, null]
    pass(BLINK * 2)
    list = [null, twins[1]]
    press(twins[1])
    expect(seats()).toEqual({ 1: 1 })
    list = [null, null]
    pass(BLINK * 2)
    list = [null, null, null, twins[1]]
    press(twins[1])
    expect(seats()).toEqual({ 3: 0 })
    list = [null, null, twins[0], twins[1]]
    press(twins[0])
    expect(seats()).toEqual({ 2: 1, 3: 0 })
  })

  it('both press in the same moment, and no two share a seat', () => {
    const twins = [fake(ODILE), fake(ODILE)]
    list = []
    coop = createGamepadCoop(shown)
    for (const f of twins) {
      plug(f)
      press(f)
    }
    list = [null, null]
    pass(BLINK * 2)
    list = [null, null, ...twins]
    for (const f of twins) f.held.add(A)
    coop.sample()
    expect(Object.values(seats()).sort()).toEqual([0, 1])
  })

  it('one nobody has seen before takes the first empty seat, as ever', () => {
    bothOut()
    const cable = fake('Wireless Controller (054c-0ce6)')
    plug(cable)
    press(cable)
    expect(seats()).toEqual({ 0: 0 })
    expect(coop.dark().map((s) => s.slot)).toEqual([1])
  })
})

describe('whose loss it is', () => {
  it('one that never sat down is nobody: lying there, or gone', () => {
    const spare = fake('Generic USB Joystick')
    plug(spare)
    pass(3)
    unplug(spare)
    pass(BLINK * 4)
    expect(coop.dark()).toEqual([])
  })

  it('knows how long it had lain untouched, a stick held over counting as a hand on it', () => {
    pass(400)
    unplug(bram)
    pass(BLINK + 1)
    expect(coop.dark()[0].idle).toBeGreaterThanOrEqual(400)
    odile.axes[1] = -1
    pass(400)
    unplug(odile)
    pass(BLINK + 1)
    expect(coop.dark()[0]).toMatchObject({ slot: 0, idle: 0 })
  })

  it('each loss is another one, also of the same seat', () => {
    const lose = (): number => {
      unplug(bram)
      pass(BLINK + 1)
      const [{ loss }] = coop.dark()
      plug(bram)
      press(bram)
      return loss
    }
    expect(lose()).toBeLessThan(lose())
  })

  it('a run without them in it has no seat to keep: the next one to pick any up is player one', () => {
    unplug(bram)
    unplug(odile)
    pass(BLINK * 2)
    coop.update({ entities: [{ playerCtl: { playerId: 0 } }] } as unknown as RenderView)
    expect(coop.dark().map((s) => s.slot)).toEqual([0])
    plug(bram)
    press(bram)
    expect(seats()).toEqual({ 0: 0 })
  })
})
