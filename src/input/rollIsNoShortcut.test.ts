// @vitest-environment happy-dom
// Left Ctrl is the roll and W walks up. A browser reads the two together as "shut this
// tab", and it is very quick about it. Whoever first rolled away from a brute up a
// corridor here did get away from the brute.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createKeyboard } from './keyboard'

type Kb = ReturnType<typeof createKeyboard>
const key = (type: 'keydown' | 'keyup', code: string, more: KeyboardEventInit = {}): Event => {
  const ev = new KeyboardEvent(type, { code, bubbles: true, cancelable: true, ...more })
  window.dispatchEvent(ev)
  return ev
}
const ctrlDown = (code = 'ControlLeft'): Event => key('keydown', code, { ctrlKey: true })
const ctrlUp = (code = 'ControlLeft'): Event => key('keyup', code)
/** The page is about to go. True: the browser asks first. */
const asks = (): boolean => {
  const ev = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(ev)
  return ev.defaultPrevented
}

// Every keyboard made here stays on the window, as in life. One that is told `off` is as
// good as gone, so that a test hears its own and no other.
const off: (() => void)[] = []
const board = (inRun: () => boolean = () => true): Kb => {
  let on = true
  off.push(() => (on = false))
  return createKeyboard(undefined, undefined, () => on && inRun())
}
afterEach(() => {
  ctrlUp()
  window.dispatchEvent(new Event('blur'))
  for (const f of off.splice(0)) f()
  vi.restoreAllMocks()
})

const OURS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyF', 'KeyG', 'KeyJ', 'KeyK', 'KeyL', 'KeyQ']
const PLACES = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6']
const THEIRS = ['KeyC', 'KeyV', 'KeyX', 'KeyT', 'KeyR', 'KeyN', 'KeyP', 'KeyI', 'KeyU', 'KeyZ', 'Digit0', 'Digit7', 'Equal', 'Minus', 'Tab', 'F5', 'Escape']

describe('a browser that does not look at what others look at', () => {
  it('is told in the old way as well, and only when there is something to ask', () => {
    const told = vi.fn()
    const goes = (): void => {
      const ev = new Event('beforeunload', { cancelable: true })
      Object.defineProperty(ev, 'returnValue', { set: told })
      window.dispatchEvent(ev)
    }
    board()
    goes()
    expect(told).not.toHaveBeenCalled()
    ctrlDown()
    goes()
    expect(told.mock.calls).toEqual([[true]])
  })
})

describe('a key of ours with Ctrl held', () => {
  it.each([...OURS, ...PLACES])('%s stays ours in a run, however long it is held', (code) => {
    board()
    ctrlDown()
    expect(key('keydown', code, { ctrlKey: true }).defaultPrevented).toBe(true)
    expect(key('keydown', code, { ctrlKey: true, repeat: true }).defaultPrevented).toBe(true)
    // A grenade as well: Ctrl, Shift and W is the whole window.
    expect(key('keydown', code, { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true)
  })

  it.each([...OURS, ...PLACES, ...THEIRS])('%s is the browser`s again on a pause card', (code) => {
    board(() => false)
    ctrlDown()
    expect(key('keydown', code, { ctrlKey: true }).defaultPrevented).toBe(false)
  })

  it.each(THEIRS)('%s was never ours', (code) => {
    board()
    ctrlDown()
    expect(key('keydown', code, { ctrlKey: true }).defaultPrevented).toBe(false)
  })

  it.each([...OURS, ...PLACES, ...THEIRS])('%s with no Ctrl is left as it is', (code) => {
    board()
    expect(key('keydown', code).defaultPrevented).toBe(false)
    ctrlDown()
    ctrlUp()
    expect(key('keydown', code).defaultPrevented).toBe(false)
  })

  it('and what they did in the game they do still: up, and over', () => {
    const kb = board()
    ctrlDown()
    key('keydown', 'KeyW', { ctrlKey: true })
    expect(kb.sample()).toMatchObject({ moveX: 0, moveY: -1, roll: true })
    expect(kb.sample()).toMatchObject({ moveX: 0, moveY: -1, roll: false })
    key('keydown', 'Digit3', { ctrlKey: true })
    key('keydown', 'KeyE', { ctrlKey: true })
    expect(kb.sample()).toMatchObject({ moveY: -1, hotbar: 2, interact: true })
  })

  it('it is asked at the press, not when the keyboard was made', () => {
    let inRun = false
    board(() => inRun)
    ctrlDown()
    expect(key('keydown', 'KeyD', { ctrlKey: true }).defaultPrevented).toBe(false)
    inRun = true
    expect(key('keydown', 'KeyD', { ctrlKey: true }).defaultPrevented).toBe(true)
  })
})

describe('the page is about to go', () => {
  it('nobody is asked who holds no Ctrl', () => {
    board()
    expect(asks()).toBe(false)
    key('keydown', 'KeyW')
    expect(asks()).toBe(false)
  })

  it.each(['ControlLeft', 'ControlRight'])('with %s held, they are', (code) => {
    board()
    ctrlDown(code)
    expect(asks()).toBe(true)
  })

  it('not over a pause card, nor when the run is over', () => {
    let inRun = true
    board(() => inRun)
    ctrlDown()
    inRun = false
    expect(asks()).toBe(false)
  })

  it('let go of Ctrl, and it is as if it had never been held', () => {
    board()
    ctrlDown()
    key('keydown', 'KeyW', { ctrlKey: true })
    ctrlUp()
    expect(asks()).toBe(false)
  })

  it('one Ctrl of two let go: the other still counts', () => {
    board()
    ctrlDown('ControlLeft')
    ctrlDown('ControlRight')
    key('keyup', 'ControlLeft', { ctrlKey: true })
    expect(asks()).toBe(true)
  })

  // Nobody says so when a key comes up in another window.
  it.each([
    ['another window has the keys', () => window.dispatchEvent(new Event('blur'))],
    [
      'another tab is in front',
      () => {
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
        document.dispatchEvent(new Event('visibilitychange'))
      },
    ],
  ])('Ctrl was held when %s: nobody is asked after that', (_, go) => {
    const kb = board()
    ctrlDown()
    key('keydown', 'KeyW', { ctrlKey: true })
    go()
    expect(asks()).toBe(false)
    expect(kb.sample()).toMatchObject({ moveY: 0 })
  })

  it('back again with Ctrl still down, the first key tells', () => {
    board()
    ctrlDown()
    window.dispatchEvent(new Event('blur'))
    key('keydown', 'ControlLeft', { ctrlKey: true, repeat: true })
    expect(asks()).toBe(true)
  })

  it('they stay: they stand still, until they press something anew', () => {
    const kb = board()
    ctrlDown()
    key('keydown', 'KeyW', { ctrlKey: true })
    kb.sample()
    expect(asks()).toBe(true)
    // The keys came up while the question had them. Nothing was heard of it.
    expect(kb.sample()).toMatchObject({ moveX: 0, moveY: 0, roll: false, attack: false })
    // And the next to go is not asked again, unless they do it again.
    expect(asks()).toBe(false)
    ctrlDown()
    expect(kb.sample().roll).toBe(true)
    expect(asks()).toBe(true)
  })

  it('a tab that is shut by hand while they walk and shoot: not a word', () => {
    board()
    for (const code of ['KeyW', 'KeyA', 'Space', 'ShiftLeft']) key('keydown', code, { shiftKey: code === 'ShiftLeft' })
    expect(asks()).toBe(false)
    for (const code of ['KeyW', 'KeyA', 'Space', 'ShiftLeft']) key('keyup', code)
  })
})

describe('the game leaves by itself', () => {
  it('for the menu or a new build: nobody is asked, Ctrl or no Ctrl', async () => {
    vi.resetModules()
    const { goesOwnWay, goOwnWay } = await import('../app/ownWay')
    board(() => !goesOwnWay())
    ctrlDown()
    expect(asks()).toBe(true)
    ctrlDown()
    let gone = false
    goOwnWay(() => (gone = !asks()))
    expect(gone).toBe(true)
  })
})
