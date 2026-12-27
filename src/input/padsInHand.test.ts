// Three controllers, two mugs, one table. Who is holding what.

import { describe, expect, it, vi } from 'vitest'
import { createGamepadCoop, type CoopDebugPad } from './gamepadCoop'
import { createInHand, PUT_DOWN } from './padsInHand'

const motor = () => ({ playEffect: vi.fn(), reset: vi.fn() })
const seated = (padIndex: number, slot: number | null, rest = 0): CoopDebugPad => ({ padIndex, id: 'pad', slot, state: {} as never, rest })
const NOBODY = { slot: undefined, busy: false }
const at = (...pads: [index: number, m: object | null | undefined][]) => {
  const list: never[] = []
  for (const [i, m] of pads) list[i] = { vibrationActuator: m } as never
  return Array.from(list, (p) => p ?? null)
}

describe('in hand', () => {
  it('is every seated controller with a motor, whatever place the browser gave it', () => {
    const [a, b] = [motor(), motor()]
    expect(createInHand()([seated(2, 0), seated(5, 1)], at([2, a], [5, b]), NOBODY)).toEqual([
      { pad: 2, slot: 0, motor: a },
      { pad: 5, slot: 1, motor: b },
    ])
  })

  it('is not the one on the table that never sat down', () => {
    expect(createInHand()([seated(0, null)], at([0, motor()]), NOBODY)).toEqual([])
  })

  it.each<[string, object | null | undefined]>([
    ['none', undefined],
    ['null, as Chromium says it', null],
    ['one of another kind, as Firefox has', { pulse: () => {} }],
  ])('has a motor: %s is silent', (_, m) => {
    expect(createInHand()([seated(0, 0)], at([0, m]), NOBODY)).toEqual([])
  })

  it('one the browser no longer shows is silent', () => {
    expect(createInHand()([seated(0, 0), seated(3, 1)], [null], NOBODY)).toEqual([])
    expect(createInHand()([seated(0, 0)], [], NOBODY)).toEqual([])
  })

  it('put down for half a minute is put down, and one touch picks it up again', () => {
    const inHand = createInHand()
    const m = at([0, motor()])
    expect(inHand([seated(0, 1, PUT_DOWN - 1)], m, NOBODY)).toHaveLength(1)
    expect(inHand([seated(0, 1, PUT_DOWN)], m, NOBODY)).toHaveLength(0)
    expect(inHand([seated(0, 1, 0)], m, NOBODY)).toHaveLength(1)
  })
})

describe('somebody who has the glass or the keys as well', () => {
  const m = at([0, motor()], [1, motor()])
  const both = (rest: number): CoopDebugPad[] => [seated(0, 0, rest), seated(1, 1, 5)]

  it('plays on with a thumb: theirs goes quiet at once, and stays so between two presses', () => {
    const inHand = createInHand()
    expect(inHand(both(5), m, { slot: 0, busy: false }).map((p) => p.slot)).toEqual([0, 1])
    expect(inHand(both(6), m, { slot: 0, busy: true }).map((p) => p.slot)).toEqual([1])
    expect(inHand(both(7), m, { slot: 0, busy: false }).map((p) => p.slot)).toEqual([1])
  })

  it('takes the controller up again: theirs hums again, whatever the thumb still does', () => {
    const inHand = createInHand()
    inHand(both(6), m, { slot: 0, busy: true })
    expect(inHand(both(0), m, { slot: 0, busy: true }).map((p) => p.slot)).toEqual([0, 1])
    expect(inHand(both(1), m, { slot: 0, busy: false }).map((p) => p.slot)).toEqual([0, 1])
  })

  it('and the friend’s hammering does not wake it', () => {
    const inHand = createInHand()
    inHand([seated(0, 0, 6), seated(1, 1, 0)], m, { slot: 0, busy: true })
    expect(inHand([seated(0, 0, 7), seated(1, 1, 0)], m, { slot: 0, busy: false }).map((p) => p.slot)).toEqual([1])
  })

  it('is no reason for the friend’s to go quiet', () => {
    expect(createInHand()([seated(1, 1, 3)], m, { slot: 0, busy: true }).map((p) => p.slot)).toEqual([1])
  })

  it('and somebody with no body yet quiets nobody', () => {
    expect(createInHand()(both(3), m, { slot: undefined, busy: true })).toHaveLength(2)
  })
})

describe('the real controller layer', () => {
  const pad = (index: number, down = false): Gamepad =>
    ({
      index,
      id: 'Wireless Controller',
      connected: true,
      mapping: 'standard',
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down && i === 0, touched: down && i === 0, value: down && i === 0 ? 1 : 0 })),
    }) as unknown as Gamepad

  it('counts how long each has lain, and only of those that sit', () => {
    let down = false
    const coop = createGamepadCoop(() => [pad(0, down), pad(1)])
    const look = (press: boolean, times = 1): void => {
      down = press
      for (let i = 0; i < times; i++) coop.sample()
    }
    look(false)
    look(true)
    look(false, 4)
    const [a, b] = coop.debug()
    expect([a.slot, a.rest]).toEqual([0, 4])
    expect([b.slot, b.rest]).toEqual([null, undefined])
    look(true)
    expect(coop.debug()[0].rest).toBe(0)
  })
})
