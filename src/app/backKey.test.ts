// @vitest-environment happy-dom
//
// The browser's history, with chairs in it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isWayOut } from '../ui/wayOut'
import { holdBack, type BackKey } from './backKey'
import { closeTab, deafen, openTab, tab, tabHistory } from './tabTestkit'

let active: { hasBeenActive: boolean } | undefined
let sight: DocumentVisibilityState
let full: boolean
let coarse: boolean
beforeEach(() => {
  vi.useFakeTimers()
  ;[active, sight, full, coarse] = [{ hasBeenActive: false }, 'visible', false, true]
  openTab()
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(pointer: coarse)' && coarse }))
  Object.defineProperty(navigator, 'userActivation', { configurable: true, get: () => active })
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => sight })
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => (full ? document.body : null) })
  HTMLElement.prototype.getClientRects = function (this: HTMLElement) {
    return (this.closest('[hidden]') ? [] : [{}]) as never
  }
})
afterEach(() => {
  document.body.replaceChildren()
  delete (navigator as { standalone?: boolean }).standalone
  closeTab()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** The player presses something, and what it does is done. */
const press = (type = 'pointerup', on: EventTarget = document.body): void => {
  if (active) active.hasBeenActive = true
  on.dispatchEvent(new Event(type, { bubbles: true }))
  vi.advanceTimersByTime(60)
}
/** The browser's own Back. */
const back = (): void => {
  tab.go(-1)
  vi.advanceTimersByTime(5)
}
const deep = (): number => tab.pages.length

/** A run with a pause card, as main.ts has it. */
const run = (key: BackKey) => {
  const it = { card: false, over: false }
  key.inRun(() => (it.card || it.over ? undefined : () => void (it.card = true)))
  return it
}
const page = (close: () => void): HTMLElement => {
  const button = isWayOut(document.createElement('button'))
  button.addEventListener('click', close)
  document.body.append(button)
  return button
}

describe('Back in a run', () => {
  it('is the card, and once more is out', () => {
    const it = run(holdBack(() => undefined))
    press()
    back()
    expect([it.card, tab.out]).toEqual([true, false])
    back()
    expect(tab.out).toBe(true)
  })

  it('is the card again after every Resume, twenty times over, without a pile of pages', () => {
    const it = run(holdBack(() => undefined))
    press()
    for (let round = 0; round < 20; round++) {
      back()
      expect(it.card).toBe(true)
      it.card = false
      press('click')
    }
    expect([deep(), tab.out]).toEqual([2, false])
  })

  it('is what it always was until somebody presses something', () => {
    run(holdBack(() => undefined))
    vi.advanceTimersByTime(60_000)
    expect(tabHistory.pushState).not.toHaveBeenCalled()
    back()
    expect(tab.out).toBe(true)
  })

  it('is held at once by a run that a press began', () => {
    const key = holdBack(() => undefined)
    active = { hasBeenActive: true }
    const it = run(key)
    back()
    expect([it.card, tab.out]).toEqual([true, false])
  })

  it('is held again when a controller resumes, which no page hears as a press', () => {
    const key = holdBack(() => undefined)
    const it = run(key)
    press()
    back()
    it.card = false
    key.goesOn()
    back()
    expect([it.card, tab.out]).toEqual([true, false])
  })

  it('goes without a browser that knows whether anybody pressed: the first press says so', () => {
    active = undefined
    const key = holdBack(() => undefined)
    const it = run(key)
    key.goesOn()
    expect(deep()).toBe(1)
    press('keydown')
    back()
    expect([it.card, tab.out]).toEqual([true, false])
  })

  it('leaves at one stroke when the card came up otherwise', () => {
    const it = run(holdBack(() => undefined))
    press()
    it.card = true
    back()
    expect(tab.out).toBe(true)
  })

  it('leaves at one stroke from the last screen, and lays nothing under it', () => {
    const it = run(holdBack(() => undefined))
    it.over = true
    press()
    expect(deep()).toBe(1)
    back()
    expect(tab.out).toBe(true)
  })

  it('forward again changes nothing, one step at a time', () => {
    const it = run(holdBack(() => undefined))
    const list = page(() => list.remove())
    press()
    back()
    back()
    expect(it.card).toBe(true)
    it.card = false
    for (const step of [1, 2]) {
      tab.go(1)
      vi.advanceTimersByTime(1000)
      expect([it.card, tab.at, tab.out]).toEqual([false, step, false])
    }
  })

  it('is not every move there is: another name for the same page changes nothing', () => {
    const it = run(holdBack(() => undefined))
    press()
    window.dispatchEvent(new Event('popstate')) // as a #hash brings with it
    vi.advanceTimersByTime(1000)
    expect([it.card, tab.out]).toEqual([false, false])
  })

  it('forward again changes nothing', () => {
    const it = run(holdBack(() => undefined))
    press()
    back()
    it.card = false
    tab.go(1)
    vi.advanceTimersByTime(1000)
    expect([it.card, tab.at, tab.out]).toEqual([false, 1, false])
  })
})

describe('what lies open', () => {
  it('closes one at a time, the uppermost first, without a touch in between', () => {
    const closed: string[] = []
    let panel = false
    const key = holdBack(() => (panel ? () => ((panel = false), void closed.push('settings')) : undefined))
    const it = run(key)
    press()
    for (const name of ['list', 'film']) {
      const button = page(() => (closed.push(name), button.remove()))
      press()
    }
    panel = true
    press()
    expect(deep()).toBe(5)
    for (let n = 0; n < 4; n++) back()
    expect([closed, it.card, tab.out, key.leaving]).toEqual([['settings', 'film', 'list'], true, false, true])
    back()
    expect(tab.out).toBe(true)
  })

  it('all came up at one press: one Back each', () => {
    const key = holdBack(() => undefined)
    const it = run(key)
    const button = page(() => button.remove())
    press()
    back()
    expect([button.isConnected, it.card, key.leaving]).toEqual([false, false, false])
    back()
    expect([it.card, tab.out]).toEqual([true, false])
  })

  it('and its own button a hundred times over leaves no pile', () => {
    let panel = false
    const it = run(holdBack(() => (panel ? () => void (panel = false) : undefined)))
    for (let round = 0; round < 100; round++) {
      panel = !panel
      press('click')
    }
    expect(deep()).toBe(3)
    back()
    expect([it.card, tab.out]).toEqual([true, false])
    back()
    expect(tab.out).toBe(true)
  })

  it('asks "press again", and is not a press itself: the next Back is out', () => {
    const key = holdBack(() => undefined)
    const asked = vi.fn()
    page(asked)
    press()
    back()
    vi.advanceTimersByTime(1000)
    expect([asked.mock.calls.length, deep(), tab.at, key.leaving]).toEqual([1, 2, 0, true])
    back()
    expect([asked.mock.calls.length, tab.out]).toEqual([1, true])
  })

  it('counts only if it can be seen', () => {
    const shut = vi.fn()
    const hidden = page(shut)
    hidden.hidden = true
    const it = run(holdBack(() => undefined))
    press()
    back()
    expect([shut.mock.calls.length, it.card]).toEqual([0, true])
  })

  it('is held at the start menu too, but the menu itself is not', () => {
    holdBack(() => undefined)
    press()
    expect(deep()).toBe(1)
    const list = page(() => list.remove())
    press('click')
    expect(deep()).toBe(2)
    back()
    expect([list.isConnected, tab.out]).toEqual([false, false])
    back()
    expect(tab.out).toBe(true)
  })

  it('was closed by its own button: one Back is enough to be out', () => {
    holdBack(() => undefined)
    const list = page(() => list.remove())
    press()
    list.click()
    vi.advanceTimersByTime(60)
    back()
    expect(tab.out).toBe(true)
  })

  it('a page loaded anew two steps deep passes a Back on', () => {
    tab.pages = [{ state: null }, { state: { sporefallSteps: 1 } }, { state: { sporefallSteps: 2 } }]
    tab.at = 2
    holdBack(() => undefined)
    back()
    expect(tab.out).toBe(true)
  })
})

describe('a page the browser had put by', () => {
  /** They went to the chairs, and came back to this step. */
  const comesBackTo = (step: number): void => {
    tab.at = step
    tab.out = false
    window.dispatchEvent(new Event('pageshow'))
  }

  it('knows how deep it lies, wherever it is taken up', () => {
    for (const step of [0, 1]) {
      tab.pages = [{ state: null }]
      tab.at = 0
      const key = holdBack(() => undefined)
      const it = run(key)
      press()
      back()
      back()
      expect(tab.out).toBe(true)
      comesBackTo(step)
      expect(key.leaving).toBe(false)
      it.card = false
      press()
      expect(deep()).toBe(2)
      back()
      expect([it.card, tab.out]).toEqual([true, false])
      deafen()
    }
  })

  it('taken up on a step, with nobody touching it: Back is the card', () => {
    const it = run(holdBack(() => undefined))
    press()
    back()
    back()
    it.card = false
    comesBackTo(1)
    back()
    expect([it.card, tab.out]).toEqual([true, false])
  })
})

describe('leaving', () => {
  it('takes the steps along, and then goes, once', () => {
    const key = holdBack(() => undefined)
    const it = run(key)
    page(() => {})
    press()
    const go = vi.fn()
    key.leave(go)
    expect(go).not.toHaveBeenCalled()
    vi.advanceTimersByTime(5)
    expect(go).toHaveBeenCalledTimes(1) // as soon as the browser is there
    vi.advanceTimersByTime(5000)
    expect([go.mock.calls.length, tab.at, tab.out, it.card]).toEqual([1, 0, false, false])
  })

  it('does not wait for ever for a browser that says nothing', () => {
    const key = holdBack(() => undefined)
    run(key)
    press()
    tab.silent = true
    const go = vi.fn()
    key.leave(go)
    vi.advanceTimersByTime(499)
    expect(go).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(go).toHaveBeenCalledTimes(1)
  })

  it('goes at once when there is no step', () => {
    const go = vi.fn()
    holdBack(() => undefined).leave(go)
    expect([go.mock.calls.length, tabHistory.go.mock.calls.length]).toEqual([1, 0])
  })

  it('lays none meanwhile, whatever they press', () => {
    const key = holdBack(() => undefined)
    run(key)
    press()
    tab.silent = true
    key.leave(() => {})
    vi.advanceTimersByTime(5)
    press()
    key.goesOn()
    expect([tab.at, tabHistory.pushState.mock.calls.length]).toEqual([0, 1])
  })

  it('by Back is on purpose, by anything else is not', () => {
    const key = holdBack(() => undefined)
    run(key)
    press()
    expect(key.leaving).toBe(false)
    back()
    expect(key.leaving).toBe(true) // the next one is the browser's, and nobody asks the page
    press()
    expect(key.leaving).toBe(false) // they stayed
  })
})

describe('a run that fills the screen', () => {
  const loses = (): void => {
    full = false
    document.dispatchEvent(new Event('fullscreenchange'))
    vi.advanceTimersByTime(300)
  }
  const touch = (pointerType: string): void => void document.body.dispatchEvent(Object.assign(new Event('pointerdown', { bubbles: true }), { pointerType }))

  it('has the card up when Back lets go of the screen', () => {
    const it = run(holdBack(() => undefined))
    full = true
    loses()
    expect(it.card).toBe(true)
  })

  it('goes by the last hand on it, not by what the machine could do', () => {
    const it = run(holdBack(() => undefined))
    touch('mouse')
    loses()
    expect(it.card).toBe(false)
    touch('touch')
    loses()
    expect(it.card).toBe(true)
  })

  it('on a machine without a touch screen was let go of by Esc', () => {
    coarse = false
    const it = run(holdBack(() => undefined))
    loses()
    expect(it.card).toBe(false)
  })

  it('leaves it to the run itself when the page went out of sight', () => {
    const it = run(holdBack(() => undefined))
    sight = 'hidden'
    loses()
    expect(it.card).toBe(false)
  })

  it('does nothing when the screen is filled again at once', () => {
    const it = run(holdBack(() => undefined))
    document.dispatchEvent(new Event('fullscreenchange'))
    full = true
    vi.advanceTimersByTime(300)
    expect(it.card).toBe(false)
  })

  it('closes nothing: the switch for it is in the settings', () => {
    const close = vi.fn()
    let open = true
    const it = run(holdBack(() => (open ? close : undefined)))
    document.dispatchEvent(new Event('fullscreenchange'))
    open = false // and they are quick
    vi.advanceTimersByTime(300)
    expect([close.mock.calls.length, it.card]).toEqual([0, false])
  })
})

it('an iPhone page from the home screen is left alone', () => {
  Object.assign(navigator, { standalone: true })
  const key = holdBack(() => undefined)
  const it = run(key)
  active = { hasBeenActive: true }
  press()
  key.goesOn()
  document.dispatchEvent(new Event('fullscreenchange'))
  vi.advanceTimersByTime(1000)
  const go = vi.fn()
  key.leave(go)
  expect([deep(), it.card, go.mock.calls.length]).toEqual([1, false, 1])
})
