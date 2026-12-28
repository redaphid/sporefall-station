// The same greasy thumb, on a station that does not stop for pizza: friends are in it,
// so the menu lies over a game that goes on. The A that says "Resume" must not also say
// "Splinter, please", nor open fire on whoever Odile was talking to.

import { describe, expect, it } from 'vitest'
import { emptyInput, type InputCmd } from '../game/types'
import { createGamepadCoop } from './gamepadCoop'
import type { InputSource } from './input'
import { withSharedPads } from './sharedPads'
import { createSpentPresses, createStartIsFree, withMenu } from './spentPresses'

const BUTTONS = ['attack', 'interact', 'special', 'throwItem', 'roll'] as const
const cmd = (over: Partial<InputCmd> = {}): InputCmd => ({ ...emptyInput(), ...over })

describe('a press meant for the menu', () => {
  it.each(BUTTONS)('%s: is spent until it is let go, and counts again after', (button) => {
    const spend = createSpentPresses()
    const say = (on: boolean, menu: boolean) => spend(0, cmd({ [button]: on }), menu)[button]
    expect([say(true, false), say(false, false)]).toEqual([true, false])
    expect([say(false, true), say(true, true), say(true, false), say(true, false)]).toEqual([false, false, false, false])
    expect([say(false, false), say(true, false)]).toEqual([false, true])
  })

  it('is spent when the menu closed on it a frame before anybody else heard it', () => {
    const spend = createSpentPresses()
    spend(0, cmd(), true)
    expect(spend(0, cmd({ attack: true }), false).attack).toBe(false)
    expect(spend(0, cmd(), false).attack).toBe(false)
    expect(spend(0, cmd({ attack: true }), false).attack).toBe(true)
  })

  it('is spent when it goes down in the very tick the menu comes up', () => {
    const spend = createSpentPresses()
    const say = (attack: boolean, menu: boolean) => spend(0, cmd({ attack }), menu).attack
    expect([say(false, false), say(true, true), say(true, false), say(false, false), say(true, false)]).toEqual([false, false, false, false, true])
  })

  it('takes nothing else with it: the other buttons, the sticks, a tapped card', () => {
    const spend = createSpentPresses()
    spend(0, cmd(), true)
    const busy = cmd({ seq: 41, attack: true, moveX: 1, moveY: -0.5, aimX: 0.6, aimY: 0.8, hotbar: 3, draftPick: 2, modSwap: [0, 1] as never })
    expect(spend(0, busy, false)).toEqual({ ...busy, attack: false })
    expect(busy.attack).toBe(true) // what was handed in is not touched
  })

  it('is one player\'s own: beside them a trigger held all along goes on', () => {
    const spend = createSpentPresses()
    spend(1, cmd({ attack: true }), false)
    for (const slot of [0, 1]) spend(slot, cmd({ attack: slot === 1 }), true)
    expect([0, 1].map((slot) => spend(slot, cmd({ attack: true }), false).attack)).toEqual([false, true])
  })

  it('hands back the very command when there is nothing to take out', () => {
    const spend = createSpentPresses()
    const mine = cmd({ attack: true, interact: true })
    expect(spend(0, mine, false)).toBe(mine)
  })
})

describe('the menu over a shared game, with a controller', () => {
  const phone = () => {
    let down: number[] = []
    let open = false
    const pad = () => ({ index: 0, id: 'Sofa pad', mapping: 'standard', connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, b) => ({ pressed: down.includes(b), touched: false, value: down.includes(b) ? 1 : 0 })) }) as unknown as Gamepad
    const keys: InputSource = { sample: () => cmd() }
    const me = withMenu(withSharedPads(keys, createGamepadCoop(() => [pad()], true), () => (open = !open)), () => open)
    const hold = (...b: number[]): InputCmd => ((down = b), me.sample())
    for (const b of [[], [0], []]) hold(...b)
    return { hold, menu: (up: boolean): void => void (open = up), isOpen: () => open }
  }

  it.each([
    ['A', 0, 'attack'],
    ['B', 1, 'interact'],
    ['X', 2, 'special'],
  ] as const)('%s closes it and does nothing else, held or let go', (_, button, key) => {
    const { hold, menu, isOpen } = phone()
    hold(9)
    hold()
    expect(isOpen()).toBe(true)
    expect(hold(button)[key]).toBe(false)
    menu(false) // the menu read the same press
    for (let i = 0; i < 30; i++) expect(hold(button)[key]).toBe(false)
    hold()
    expect(hold(button)[key]).toBe(true)
  })

  it('Start and A in one go: the A was for the menu', () => {
    const { hold, menu } = phone()
    hold(0, 9)
    hold(0)
    menu(false)
    expect(hold(0).attack).toBe(false)
  })

  it('Start opens it and closes it, and whoever has it open stands still', () => {
    const { hold, isOpen } = phone()
    expect(hold(7).attack).toBe(true)
    expect(hold(7, 9)).toEqual(emptyInput())
    expect(isOpen()).toBe(true)
    hold(7)
    expect(hold(7, 9).attack).toBe(true) // a trigger held all along goes on
    expect(isOpen()).toBe(false)
  })
})

describe('Start, which the last screen has a use for as well', () => {
  it.each([
    ['nobody has fallen', [false, false, false], [true, true, true]],
    ['the run ends', [false, true, true], [true, false, false]],
    ['and is run back', [true, false, false], [false, false, true]],
    ['twice', [true, false, true, false, false], [false, false, false, false, true]],
  ])('%s', (_, last, free) => {
    const startIsFree = createStartIsFree()
    expect(last.map(startIsFree)).toEqual(free)
  })
})
