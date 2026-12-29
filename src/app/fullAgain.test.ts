// @vitest-environment happy-dom
//
// Emil's mother rang. When Emil came back the station had an address bar.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fullAgain } from './fullAgain'

let up: [EventTarget, string, EventListenerOrEventListenerObject, unknown][] = []
beforeEach(() => {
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
  fills(false, false)
})

const fills = (yes: boolean, tell = true): void => {
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => (yes ? document.documentElement : null) })
  if (tell) document.dispatchEvent(new Event('fullscreenchange'))
}
/** A run with nothing before it. */
const run = (ask: () => void): ((clear: boolean) => void) => {
  const may = fullAgain(ask)
  may(true)
  return may
}
const lift = (still = 0, on: EventTarget = document.body): void => {
  on.dispatchEvent(Object.assign(new Event('touchend', { bubbles: true, cancelable: true }), { touches: Array.from({ length: still }) }))
}

describe('a run that filled the screen', () => {
  it('fills it again when a finger lifts, once for each loss', () => {
    const ask = vi.fn(() => fills(true))
    run(ask)
    fills(true)
    lift()
    expect(ask).not.toHaveBeenCalled()
    for (let round = 1; round <= 9; round++) {
      fills(false)
      expect(ask).toHaveBeenCalledTimes(round - 1)
      lift()
      lift()
      expect(ask).toHaveBeenCalledTimes(round)
    }
  })

  it('waits while another finger is on the glass', () => {
    const ask = vi.fn()
    run(ask)
    fills(true)
    fills(false)
    lift(1)
    lift(3)
    expect(ask).not.toHaveBeenCalled()
    lift(0)
    expect(ask).toHaveBeenCalledOnce()
  })

  it('takes a no for a no at the third time, and asks again after the next loss', () => {
    const ask = vi.fn()
    run(ask)
    fills(true)
    fills(false)
    for (let i = 0; i < 20; i++) lift()
    expect(ask).toHaveBeenCalledTimes(3)
    fills(true)
    lift()
    expect(ask).toHaveBeenCalledTimes(3)
    fills(false)
    lift()
    expect(ask).toHaveBeenCalledTimes(4)
  })

  it('hears a finger that a button keeps to itself', () => {
    const ask = vi.fn()
    run(ask)
    fills(true)
    fills(false)
    const button = document.body.appendChild(document.createElement('button'))
    button.addEventListener('touchend', (ev) => ev.stopImmediatePropagation())
    lift(0, button)
    expect(ask).toHaveBeenCalledOnce()
    button.remove()
  })

  it('a loss in the lobby is made good once the run is on', () => {
    const ask = vi.fn()
    const may = fullAgain(ask)
    fills(true)
    fills(false)
    lift()
    expect(ask).not.toHaveBeenCalled()
    may(true)
    lift()
    expect(ask).toHaveBeenCalledOnce()
  })

  it('the tap that puts a card away is not the one', () => {
    const ask = vi.fn()
    const may = run(ask)
    fills(true)
    fills(false)
    may(false)
    for (let i = 0; i < 5; i++) lift()
    expect(ask).not.toHaveBeenCalled()
    may(true)
    lift()
    expect(ask).toHaveBeenCalledOnce()
  })
})

describe('nobody is asked', () => {
  it('in a run that never filled it', () => {
    const ask = vi.fn()
    run(ask)
    for (let i = 0; i < 5; i++) lift()
    expect(ask).not.toHaveBeenCalled()
  })

  it('by a mouse or a key: there it was Esc', () => {
    const ask = vi.fn()
    run(ask)
    fills(true)
    fills(false)
    for (const type of ['click', 'pointerup', 'mouseup', 'keydown', 'keyup', 'touchstart', 'touchmove', 'touchcancel']) document.body.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { touches: [] }))
    expect(ask).not.toHaveBeenCalled()
  })
})
