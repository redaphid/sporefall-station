// @vitest-environment happy-dom
// Two controllers, one card. For a year only the left one worked, and nobody told Wren
// that hers was the right one.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installGamepadMenuNav, type GamepadMenuNavOptions, type PadLike } from './gamepadMenu'
import { REST_MS } from './restedHands'

const [A, B, DOWN, RIGHT] = [0, 1, 13, 15]
let pads: (PadLike | null)[]
let ms = 0
let due: (() => void) | null
let stop: () => void = () => {}
let clicked: string[]
let row: HTMLButtonElement[]

const frame = (by = 16): void => {
  ms += by
  const cb = due
  due = null
  cb?.()
}
/** Controller `who` holds `down` for a frame. */
const hold = (who: number, down: number[], axes: number[] = [0, 0]): void => {
  pads[who] = { buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i) })), axes }
  frame()
}
const tap = (who: number, button: number): void => {
  hold(who, [button])
  hold(who, [])
}
const rest = (total: number): void => {
  for (let t = 0; t < total; t += 20) frame(20)
}
const open = (options: GamepadMenuNavOptions = {}): void => {
  stop = installGamepadMenuNav(() => row, { schedule: (cb) => ((due = cb), 1), cancel: () => (due = null), now: () => ms, ...options })
  frame()
}

beforeEach(() => {
  ms = 1000
  clicked = []
  pads = []
  vi.stubGlobal('navigator', { getGamepads: () => pads })
  row = ['one', 'two', 'three'].map((name) => {
    const b = document.createElement('button')
    b.addEventListener('click', () => clicked.push(name))
    Object.defineProperty(b, 'offsetParent', { value: document.body })
    document.body.append(b)
    return b
  })
  hold(0, [])
  hold(1, [])
})
afterEach(() => {
  stop()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('a menu and everybody who holds a controller', () => {
  it('either of them moves the ring, and either of them presses', () => {
    open()
    tap(1, RIGHT)
    tap(0, RIGHT)
    tap(1, A)
    expect(clicked).toEqual(['three'])
    tap(1, RIGHT)
    tap(0, A)
    expect(clicked).toEqual(['three', 'one'])
  })

  it('the first one is not needed: gone, or never there, as the browser lists it', () => {
    pads = [null, null, null]
    open()
    hold(2, [])
    tap(2, A)
    expect(clicked).toEqual(['one'])
  })

  it('both at once is once', () => {
    open()
    for (const who of [0, 1]) pads[who] = { buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === RIGHT })), axes: [0, 0] }
    frame()
    hold(0, [])
    hold(1, [])
    tap(1, A)
    expect(clicked).toEqual(['two'])
  })

  it('a stick that does not come home walks nowhere, and holds nothing down for the others', () => {
    pads[0] = { buttons: [], axes: [0.8, 0.8] }
    open()
    for (let i = 0; i < 30; i++) frame()
    tap(1, A)
    tap(1, RIGHT)
    tap(1, A)
    tap(1, DOWN)
    tap(1, A)
    expect(clicked).toEqual(['one', 'two', 'three'])
  })

  it('a button held since before it opened does nothing, whoever holds it, and the friend can press', () => {
    hold(1, [A])
    open()
    for (let i = 0; i < 10; i++) frame()
    expect(clicked).toEqual([])
    tap(0, A)
    expect(clicked).toEqual(['one'])
    hold(1, [])
    expect(clicked).toEqual(['one'])
  })

  it('one whose battery goes with the button down has not pressed it again when it is back', () => {
    open()
    hold(1, [A])
    expect(clicked).toEqual(['one'])
    pads[1] = null
    frame()
    tap(0, RIGHT)
    hold(1, [A])
    expect(clicked).toEqual(['one'])
    tap(1, A)
    expect(clicked).toEqual(['one'])
    tap(1, A)
    expect(clicked).toEqual(['one', 'two'])
  })

  it('and not either when another menu had been open meanwhile', () => {
    let suppressed = false
    open({ suppress: () => suppressed })
    hold(1, [A])
    pads[1] = null
    suppressed = true
    frame()
    suppressed = false
    frame()
    hold(1, [A])
    expect(clicked).toEqual(['one'])
  })

  it('nobody has one: when the button under the ring goes, the keyboard is left where it is', () => {
    open()
    tap(0, RIGHT)
    tap(0, RIGHT)
    expect(document.activeElement).toBe(row[2])
    pads = []
    row.pop()!.remove()
    frame()
    frame()
    expect(document.activeElement).toBe(document.body)
    hold(0, [])
    frame()
    expect(document.activeElement).toBe(row[1])
  })

  it('back is for everybody too', () => {
    const run = vi.fn()
    open({ back: { buttons: [B], run }, confirmButtons: [A] })
    tap(1, B)
    expect(run).toHaveBeenCalledTimes(1)
    expect(clicked).toEqual([])
  })
})

describe('the card that came by itself', () => {
  let up: boolean
  const come = (after = 0): void => {
    up = false
    open({ uninvited: () => up })
    rest(after)
    up = true
    frame()
  }

  it('player one has read it long ago; player two fell just now and still hammers', () => {
    come()
    for (let t = 0; t < 2 * REST_MS; t += 100) {
      tap(1, A)
      rest(60)
    }
    expect(clicked).toEqual([])
    tap(0, A)
    expect(clicked).toEqual(['one'])
    tap(1, A)
    expect(clicked, 'and it is still not theirs').toEqual(['one'])
    rest(REST_MS + 40)
    tap(1, A)
    expect(clicked).toEqual(['one', 'one'])
  })

  it('one held down since the fight keeps nobody else waiting', () => {
    hold(1, [A])
    come()
    rest(REST_MS + 40)
    tap(0, A)
    expect(clicked).toEqual(['one'])
  })

  it('a controller nobody had seen yet has to wait like the others, from when the card came', () => {
    pads.length = 1
    come(3 * REST_MS)
    rest(REST_MS / 2)
    tap(1, A)
    expect(clicked).toEqual([])
    pads.length = 1
    rest(REST_MS)
    hold(2, [A])
    expect(clicked).toEqual(['one'])
  })

  it('each time it comes they all start over', () => {
    come()
    rest(REST_MS + 40)
    tap(0, A)
    tap(1, A)
    expect(clicked).toHaveLength(2)
    up = false
    frame()
    up = true
    frame()
    tap(0, A)
    tap(1, A)
    expect(clicked).toHaveLength(2)
  })
})
