// @vitest-environment happy-dom
//
// The phone on the kitchen table. When Noor came back from the washing-up it was dark, and
// so was the station, and both were exactly where they had been.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CALM_S, createRest, LEFT_S, type Rest } from './atRest'

let up: [EventTarget, string, EventListenerOrEventListenerObject, unknown][] = []
let pads: unknown[] = []
beforeEach(() => {
  pads = []
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pads })
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target)
    vi.spyOn(target, 'addEventListener').mockImplementation(((type: string, on: EventListenerOrEventListenerObject, how?: unknown) => {
      up.push([target, type, on, how])
      add(type, on, how as AddEventListenerOptions)
    }) as never)
  }
})
afterEach(() => {
  for (const [target, type, on, how] of up) target.removeEventListener(type, on, how as AddEventListenerOptions)
  up = []
  vi.restoreAllMocks()
})

const table = () => {
  const seen = { lit: 0, taken: 0, calm: [] as boolean[] }
  const hold = () => {
    seen.lit++
    seen.taken++
    return { release: () => void seen.lit-- }
  }
  const rest: Rest = createRest((yes) => void seen.calm.push(yes), hold)
  const lies = (seconds: number, paused = true, over = false): void => {
    for (let i = 0; i < Math.round(seconds * 10); i++) rest(paused, over, 0.1)
  }
  return { seen, rest, lies }
}
const pad = (over: { pressed?: boolean; axis?: number } = {}) => ({ buttons: [{ pressed: false }, { pressed: over.pressed ?? false }], axes: [0, over.axis ?? 0] })

describe('the screen', () => {
  it('is lit for as long as somebody plays', () => {
    const { seen, lies } = table()
    lies(3600, false)
    expect(seen).toEqual({ lit: 1, taken: 1, calm: [] })
  })

  it.each([['paused', true, false], ['over', false, true]] as const)('is let go of two minutes after the last touch, when the run is %s', (_, paused, over) => {
    const { seen, lies } = table()
    lies(LEFT_S - 1, paused, over)
    expect(seen.lit).toBe(1)
    lies(2, paused, over)
    expect(seen.lit).toBe(0)
    lies(3600, paused, over)
    expect([seen.lit, seen.taken]).toEqual([0, 1])
  })

  it('is held again at the first touch, and for two minutes from there', () => {
    const { seen, lies } = table()
    lies(LEFT_S + 1)
    window.dispatchEvent(new Event('pointerdown'))
    lies(0.1)
    expect(seen.lit).toBe(1)
    lies(LEFT_S - 1)
    expect(seen.lit).toBe(1)
    lies(2)
    expect(seen.lit).toBe(0)
  })

  it('and as soon as they play on, whatever they pressed', () => {
    const { seen, lies } = table()
    lies(LEFT_S + 1)
    lies(0.1, false)
    expect([seen.lit, seen.taken]).toEqual([1, 2])
  })

  it('is held once, not once a frame', () => {
    const { seen, lies } = table()
    for (let round = 1; round <= 5; round++) {
      lies(LEFT_S + 5)
      lies(5, false)
      expect([seen.lit, seen.taken]).toEqual([1, round + 1])
    }
  })
})

describe('somebody is there', () => {
  it.each(['pointerdown', 'pointermove', 'touchstart', 'keydown', 'wheel'])('%s', (type) => {
    const { seen, lies } = table()
    const button = document.body.appendChild(document.createElement('button'))
    button.addEventListener(type, (ev) => ev.stopImmediatePropagation())
    for (let i = 0; i < 5; i++) {
      lies(LEFT_S - 1)
      button.dispatchEvent(new Event(type, { bubbles: true }))
    }
    expect([seen.lit, seen.taken]).toEqual([1, 1])
    button.remove()
  })

  it.each([['a button', { pressed: true }], ['a stick', { axis: -0.9 }]])('%s of a controller', (_, how) => {
    const { seen, lies } = table()
    for (let i = 0; i < 5; i++) {
      pads = [null, pad()]
      lies(LEFT_S - 1)
      pads = [null, pad(how)]
      lies(0.1)
    }
    expect([seen.lit, seen.taken]).toEqual([1, 1])
  })

  it('a stick that does not quite come back to the middle is nobody', () => {
    pads = [pad({ axis: 0.12 })]
    const { seen, lies } = table()
    lies(LEFT_S + 1)
    expect(seen.lit).toBe(0)
    expect(seen.calm).toEqual([true])
  })

  // Under a hand the picture stays quick; but no hand holds a stick for two minutes and
  // never moves it.
  it.each([['a worn stick, far off its middle', { axis: 0.6 }], ['and to the other side', { axis: -0.6 }], ['a cushion on a button', { pressed: true }]])('%s: quick, and dark in the end', (_, how) => {
    const { seen, lies } = table()
    pads = [pad(how)]
    lies(LEFT_S - 1)
    expect(seen).toEqual({ lit: 1, taken: 1, calm: [] })
    lies(2)
    expect(seen).toEqual({ lit: 0, taken: 1, calm: [] })
    lies(3600)
    expect(seen.taken).toBe(1)
    pads = [pad()]
    lies(0.1)
    expect(seen.lit).toBe(1)
  })

  it('a worn stick that trembles where it hangs is nobody either', () => {
    const { seen, rest } = table()
    for (let i = 0; i < (LEFT_S + 1) * 10; i++) {
      pads = [pad({ axis: 0.6 + (i % 3) * 0.05 })]
      rest(true, false, 0.1)
    }
    expect([seen.lit, seen.taken]).toEqual([0, 1])
  })

  it('a hand that stirs a stick slowly round', () => {
    const { seen, rest } = table()
    for (let i = 0; i < (LEFT_S + 60) * 10; i++) {
      pads = [pad({ axis: Math.sin(i / 200) })]
      rest(true, false, 0.1)
    }
    expect([seen.lit, seen.taken]).toEqual([1, 1])
  })

  it('a controller that is switched on, or taken away', () => {
    const { seen, lies } = table()
    lies(LEFT_S - 1)
    pads = [pad()]
    lies(LEFT_S - 1)
    pads = [null]
    lies(LEFT_S - 1)
    expect([seen.lit, seen.taken]).toEqual([1, 1])
  })

  it('a phone that is taken up again has two minutes, though it was not touched yet', () => {
    const { seen, lies } = table()
    lies(LEFT_S + 1)
    document.dispatchEvent(new Event('visibilitychange'))
    lies(1)
    expect(seen.lit).toBe(1)
  })

  it('a browser that knows no controllers', () => {
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: undefined })
    const { seen, lies } = table()
    lies(LEFT_S + 1)
    expect(seen.lit).toBe(0)
  })
})

describe('the picture', () => {
  it('is calm once nobody has stirred for a moment, and told so once', () => {
    const { seen, lies } = table()
    lies(CALM_S - 0.5)
    expect(seen.calm).toEqual([])
    lies(60)
    expect(seen.calm).toEqual([true])
  })

  it('is at full pace in the very frame they play on', () => {
    const { seen, lies, rest } = table()
    lies(10)
    rest(false, false, 0.016)
    expect(seen.calm).toEqual([true, false])
    lies(CALM_S - 0.5) // paused once more: the sparks of this time have to fall as well
    expect(seen.calm).toEqual([true, false])
  })

  it('is at full pace under a finger, for a slider or a theme', () => {
    const { seen, lies } = table()
    lies(10)
    window.dispatchEvent(new Event('pointermove'))
    lies(0.1)
    expect(seen.calm).toEqual([true, false])
    lies(10)
    expect(seen.calm).toEqual([true, false, true])
  })

  it('goes on behind the last card, where the fog drifts', () => {
    const { seen, lies } = table()
    lies(600, false, true)
    expect(seen.calm).toEqual([])
  })
})
