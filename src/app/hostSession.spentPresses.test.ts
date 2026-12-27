// Three cards face up, and Bram has stopped the station because the pizza is here. One
// slice later he presses A on Resume, with his thumb, which is a little greasy, and
// takes Splinter. Nobody at the table wanted Splinter. Odile has not forgotten it.
//
// The real controllers, the real session and the real cards; the pause is closed the way
// the menu closes it, before the tick that hears the button or after it.

import { describe, expect, it } from 'vitest'
import { emptyInput, type InputCmd } from '../game/types'
import { createGamepadCoop } from '../input/gamepadCoop'
import type { InputSource } from '../input/input'
import { HostSession } from './hostSession'

const [A, B, X, LB, RT, BACK] = [0, 1, 2, 4, 7, 8]

const table = (local: InputSource = { sample: () => ({ ...emptyInput(), aimX: 0 }) }, opening = true) => {
  const pads: Gamepad[] = []
  const s = new HostSession(7, local, createGamepadCoop(() => pads), 'normal', opening)
  const tape: InputCmd[][] = []
  s.onTickInputs = (inputs) => void tape.push([...inputs.values()].map((c) => ({ ...c })))
  const press = (i: number, button: number, on: boolean): void => {
    ;(pads[i].buttons as unknown as { pressed: boolean; value: number }[])[button] = { pressed: on, value: on ? 1 : 0 }
  }
  const lean = (i: number, x: number): void => void ((pads[i].axes as unknown as number[])[0] = x)
  const ticks = (n: number): void => {
    for (let i = 0; i < n; i++) s.tick()
  }
  for (const i of [0, 1]) {
    pads[i] = { index: i, id: `pad ${i}`, mapping: 'standard', connected: true, timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) } as unknown as Gamepad
    ticks(1)
    press(i, A, true)
    ticks(2)
    press(i, A, false)
    ticks(2)
  }
  const body = (slot: number) => s.world.entities.find((e) => e.playerCtl?.playerId === slot)!
  tape.length = 0
  return {
    s, press, lean, ticks, tape,
    hands: () => [0, 1].map((slot) => body(slot).playerCtl!.draft?.offer.length ?? 0),
    /** Stops the station, and starts it with `button` on the menu: `first` when the menu sees it before the next tick does. */
    closeWith: (i: number, button: number, first: boolean): void => {
      s.isPaused = true
      ticks(20)
      press(i, button, true)
      if (!first) ticks(1)
      s.isPaused = false
    },
    told: (key: 'attack' | 'interact' | 'special' | 'throwItem' | 'roll') => tape.some((cmds) => cmds.some((c) => c[key])),
  }
}

describe('the button that closes the pause', () => {
  describe.each([
    ['before the tick hears it', true],
    ['after the tick heard it', false],
  ])('seen by the menu %s', (_, first) => {
    it.each([
      ['A', A],
      ['B', B],
      ['a trigger', RT],
    ])('%s takes no card, however long it is held', (_, button) => {
      const t = table()
      expect(t.hands()).toEqual([3, 3])
      t.closeWith(1, button, first)
      t.ticks(40)
      expect(t.hands()).toEqual([3, 3])
      t.press(1, button, false)
      t.ticks(3)
      expect(t.hands()).toEqual([3, 3])
      // And pressed again it is a choice, for the one who presses it.
      t.press(1, button, true)
      t.ticks(2)
      expect(t.hands()).toEqual([3, 0])
    })

    it('nor does it fire, buy, throw or roll', () => {
      for (const [button, key] of [[A, 'attack'], [B, 'interact'], [X, 'special'], [BACK, 'throwItem'], [LB, 'roll']] as const) {
        const t = table(undefined, false)
        t.closeWith(0, button, first)
        t.ticks(10)
        expect([key, t.told(key)]).toEqual([key, false])
        t.press(0, button, false)
        t.ticks(1)
        t.press(0, button, true)
        t.ticks(1)
        expect([key, t.told(key)]).toEqual([key, true])
      }
    })
  })

  it('player one is one player, with the keys and with a controller', () => {
    let space = false
    const t = table({ sample: () => ({ ...emptyInput(), aimX: 0, attack: space }) })
    t.s.isPaused = true
    t.ticks(5)
    space = true
    t.s.isPaused = false
    t.ticks(40) // long past the rest a new hand asks for (handRest.ts)
    expect(t.hands()).toEqual([3, 3])
    space = false
    t.ticks(1)
    space = true
    t.ticks(1)
    expect(t.hands()).toEqual([0, 3])
  })
})

describe('the button that starts the next run', () => {
  const wipe = (t: ReturnType<typeof table>): void => {
    t.s.world.revivesLeft = 0
    for (const e of t.s.world.entities) if (e.playerCtl) Object.assign(e, { dead: true, health: { ...e.health!, hp: 0 } })
    t.ticks(1)
    expect(t.s.world.gameOver).toBe(true)
  }
  it.each([
    ['"Run it back" on the last screen', wipe, true],
    ['"Run it back" on the last screen', wipe, false],
    ['"Run it back" in the menu', (t: ReturnType<typeof table>) => void (t.s.isPaused = true), true],
    ['"Run it back" in the menu', (t: ReturnType<typeof table>) => void (t.s.isPaused = true), false],
  ])('%s: no card and no shot, with it held for two seconds (seen first by the menu: %s)', (_, lid, first) => {
    for (const opening of [true, false]) {
      const t = table(undefined, opening)
      lid(t)
      t.ticks(10)
      t.press(0, A, true)
      if (!first) t.ticks(1)
      t.s.restart()
      t.tape.length = 0
      t.ticks(60)
      expect(t.told('attack')).toBe(false)
      expect(t.hands()).toEqual(opening ? [3, 3] : [0, 0])
      t.press(0, A, false)
      t.ticks(40)
      t.press(0, A, true)
      t.ticks(2)
      expect(t.told('attack')).toBe(true)
      expect(t.hands()).toEqual(opening ? [0, 3] : [0, 0])
    }
  })
})

describe('everybody else', () => {
  it('a trigger held since before the pause goes on firing after it', () => {
    const t = table(undefined, false)
    t.press(1, RT, true)
    t.ticks(5)
    t.tape.length = 0
    t.closeWith(0, A, true)
    t.ticks(1)
    expect(t.tape.at(-1)!.map((c) => c.attack)).toEqual([false, true])
  })

  it('one that is let go while it stands, and pulled again, was meant for the pause', () => {
    const t = table(undefined, false)
    t.press(1, RT, true)
    t.ticks(5)
    t.s.isPaused = true
    t.ticks(2)
    t.press(1, RT, false)
    t.ticks(2)
    t.press(1, RT, true)
    t.ticks(2)
    t.s.isPaused = false
    t.tape.length = 0
    t.ticks(5)
    expect(t.told('attack')).toBe(false)
  })

  it('a stick is not a button: whoever leaned on it in the pause walks at once', () => {
    const t = table(undefined, false)
    t.s.isPaused = true
    t.lean(1, 1)
    t.ticks(5)
    t.s.isPaused = false
    t.ticks(1)
    expect(t.tape.at(-1)![1].moveX).toBe(1)
  })

  it('a run nobody stops hears every button as it was pressed', () => {
    const t = table(undefined, false)
    for (const button of [A, B, X, LB, BACK]) {
      t.tape.length = 0
      t.press(1, button, true)
      t.ticks(1)
      expect(t.tape.at(-1)![1]).toMatchObject({ attack: button === A, interact: button === B, special: button === X, roll: button === LB, throwItem: button === BACK })
      t.press(1, button, false)
      t.ticks(1)
    }
  })

  it('it leaves the commands it was given alone: a script reads its own again', () => {
    const mine = Object.freeze({ ...emptyInput(), attack: true })
    const t = table({ sample: () => mine }, false)
    t.s.isPaused = true
    t.press(0, A, true)
    expect(() => t.ticks(3)).not.toThrow()
    expect(mine.attack).toBe(true)
  })
})
