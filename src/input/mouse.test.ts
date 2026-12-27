// @vitest-environment happy-dom
//
// Eight clicks on a mutant, and eight times its file was opened. By the fifth it
// had read them too.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { markUiChrome } from '../ui/chrome'
import { installStage } from '../ui/orientation'
import { createKeyboard } from './keyboard'
import { createMouse } from './mouse'

const [LEFT, RIGHT] = [1, 2]
const hear = (type: string, init: PointerEventInit = {}, target: EventTarget = document.body): boolean =>
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'mouse', pointerId: 1, clientX: 300, clientY: 120, ...init }))
const down = (init: PointerEventInit = {}, target?: EventTarget) => hear('pointerdown', { buttons: LEFT, ...init }, target)
const up = (init: PointerEventInit = {}, target?: EventTarget) => hear('pointerup', { buttons: 0, ...init }, target)
const move = (init: PointerEventInit = {}, target?: EventTarget) => hear('pointermove', init, target)

/** Somebody in a fight, with a hand on the mouse. */
const playing = (mac = false) => {
  const mouse = createMouse(mac)
  mouse.frame(true, false)
  return mouse
}
const button = (): HTMLElement => {
  const el = document.createElement('button')
  markUiChrome(el)
  return document.body.appendChild(el)
}

afterEach(() => {
  up()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('the trigger', () => {
  it('is one shot for a click too quick to be seen held', () => {
    const mouse = playing()
    expect(mouse.trigger()).toBe(false)
    down()
    up()
    expect([mouse.trigger(), mouse.trigger()]).toEqual([true, false])
  })

  it('goes on for as long as it is held, wherever the pointer goes', () => {
    const mouse = playing()
    down()
    move({ buttons: LEFT, clientX: 10 }, button())
    expect([mouse.trigger(), mouse.trigger(), mouse.trigger()]).toEqual([true, true, true])
    up()
    expect(mouse.trigger()).toBe(false)
  })

  it('is not pulled by a press on something to press, nor by sliding off it', () => {
    const mouse = playing()
    const card = button()
    down({}, card)
    move({ buttons: LEFT })
    expect(mouse.trigger()).toBe(false)
    up()
    down()
    expect(mouse.trigger()).toBe(true)
  })

  it('leaves no shot behind when the last card is clicked and the fight comes back', () => {
    const mouse = createMouse(false)
    mouse.frame(false, false) // a hand of cards is up
    down() // beside the cards
    mouse.frame(true, false)
    move({ buttons: LEFT })
    expect(mouse.trigger()).toBe(false)
    up()
    expect(mouse.trigger()).toBe(false)
  })

  it.each([
    ['a menu opens, or they go down', (m: ReturnType<typeof createMouse>) => (m.frame(false, false), m.frame(true, false))],
    ['the window goes to the back', () => window.dispatchEvent(new Event('blur'))],
    ['the press is taken from it', () => hear('pointercancel')],
    ['a finger comes down', () => hear('pointerdown', { pointerType: 'touch', pointerId: 2 })],
    [
      'the page is put away',
      () => {
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
        document.dispatchEvent(new Event('visibilitychange'))
      },
    ],
  ])('is let go when %s, and has to be pulled again', (_, happen) => {
    const mouse = playing()
    down()
    expect(mouse.trigger()).toBe(true)
    down() // and pulled once more, unseen
    happen(mouse)
    expect(mouse.trigger()).toBe(false)
    move({ buttons: LEFT }) // the finger never left the button
    expect(mouse.trigger()).toBe(false)
    up()
    down()
    expect(mouse.trigger()).toBe(true)
  })

  it('is let go when the release was never heard', () => {
    const mouse = playing()
    down()
    move({ buttons: 0 })
    mouse.trigger()
    expect(mouse.trigger()).toBe(false)
  })

  it('hears the release over a button that keeps its clicks to itself', () => {
    const mouse = playing()
    const gear = button()
    gear.addEventListener('pointerup', (ev) => ev.stopPropagation())
    down()
    up({}, gear)
    expect([mouse.trigger(), mouse.trigger()]).toEqual([true, false])
  })

  it('is the left button alone', () => {
    const mouse = playing()
    down({ button: 2, buttons: RIGHT })
    down({ button: 1, buttons: 4 })
    expect(mouse.trigger()).toBe(false)
  })

  it('can be pulled and let go while the right button is down, when the browser only says "move"', () => {
    const mouse = playing()
    down({ button: 2, buttons: RIGHT })
    move({ button: 0, buttons: LEFT | RIGHT })
    expect([mouse.trigger(), mouse.trigger()]).toEqual([true, true])
    move({ button: 0, buttons: RIGHT })
    expect(mouse.trigger()).toBe(false)
  })

  it('stays silent under Ctrl on a Mac, where that is the right button, and fires elsewhere', () => {
    const [mac, pc] = [playing(true), playing(false)]
    down({ ctrlKey: true })
    move({ buttons: LEFT }) // Ctrl is up again, the button is not
    expect([mac.trigger(), pc.trigger()]).toEqual([false, true])
  })
})

describe('the aim', () => {
  it('is nowhere until the mouse has moved', () => {
    const mouse = playing()
    expect([mouse.at(), mouse.sight(), mouse.stirred()]).toEqual([undefined, undefined, false])
    move()
    expect([mouse.at(), mouse.sight()]).toEqual([{ x: 300, y: 120 }, { x: 300, y: 120 }])
    expect([mouse.stirred(), mouse.stirred()]).toEqual([true, false])
  })

  it('goes to a finger or a pen, and comes back with the next nudge', () => {
    const mouse = playing()
    for (const takeOver of [
      () => hear('pointerdown', { pointerType: 'touch', pointerId: 2 }),
      () => hear('pointerdown', { pointerType: 'pen', pointerId: 3 }),
    ]) {
      move()
      expect(mouse.at()).toEqual({ x: 300, y: 120 })
      takeOver()
      expect([mouse.at(), mouse.sight()]).toEqual([undefined, undefined])
    }
  })

  it('is their controller’s for as long as that is joined, however the mouse is shaken', () => {
    const mouse = playing()
    move()
    mouse.frame(true, true)
    for (let i = 0; i < 3; i++) {
      expect([mouse.at(), mouse.sight(), mouse.stirred(), mouse.trigger()]).toEqual([undefined, undefined, false, false])
      move({ clientX: 40 + i })
      down()
      expect([mouse.at(), mouse.sight(), mouse.stirred(), mouse.trigger()]).toEqual([undefined, undefined, false, false])
      if (i) up() // the first press is still down for the next round
      mouse.frame(true, true)
    }
    // Unplugged: nothing until a hand is on it again, then all of it.
    mouse.frame(true, false)
    expect([mouse.at(), mouse.sight(), mouse.stirred(), mouse.trigger()]).toEqual([undefined, undefined, false, false])
    move({ clientX: 70 })
    down({ clientX: 70 })
    expect([mouse.at(), mouse.sight(), mouse.stirred(), mouse.trigger()]).toEqual([{ x: 70, y: 120 }, { x: 70, y: 120 }, true, true])
  })

  it('shows the browser’s arrow for a moment when it is moved, while their controller has the gun and only then', () => {
    vi.useFakeTimers()
    const mouse = playing()
    move()
    expect(mouse.arrow()).toBe(false) // it has its ring
    mouse.frame(true, true)
    vi.advanceTimersByTime(5000)
    expect(mouse.arrow()).toBe(false)
    move()
    expect(mouse.arrow()).toBe(true)
    vi.advanceTimersByTime(1900)
    expect(mouse.arrow()).toBe(true)
    vi.advanceTimersByTime(200)
    expect(mouse.arrow()).toBe(false)
    move()
    hear('pointerdown', { pointerType: 'touch', pointerId: 2 })
    expect(mouse.arrow()).toBe(true) // a finger is no reason
    mouse.frame(true, false)
    expect(mouse.arrow()).toBe(false)
    vi.useRealTimers()
  })

  it('a trigger held while the controller joins is let go, and has to be pulled again when it has gone', () => {
    const mouse = playing()
    down()
    expect(mouse.trigger()).toBe(true)
    mouse.frame(true, true)
    expect(mouse.trigger()).toBe(false)
    mouse.frame(true, false)
    move({ buttons: LEFT })
    expect(mouse.trigger()).toBe(false)
    up()
    down()
    expect(mouse.trigger()).toBe(true)
  })

  it('does not follow a pen or a finger about', () => {
    const mouse = playing()
    move()
    move({ pointerType: 'pen', clientX: 5 })
    move({ pointerType: 'touch', clientX: 6 })
    expect(mouse.at()).toEqual({ x: 300, y: 120 })
    expect(mouse.trigger()).toBe(false)
  })

  it('holds over a button and off the edge of the window, but shows no ring there', () => {
    const mouse = playing()
    move({ clientX: 40 }, button())
    expect([mouse.at(), mouse.sight()]).toEqual([{ x: 40, y: 120 }, undefined])
    move({ clientX: 50 })
    expect(mouse.sight()).toEqual({ x: 50, y: 120 })
    hear('pointerout', { clientX: 50, relatedTarget: document.body }) // only from one thing to the next
    expect(mouse.sight()).toEqual({ x: 50, y: 120 })
    hear('pointerout', { clientX: 0, relatedTarget: null })
    expect([mouse.at(), mouse.sight()]).toEqual([{ x: 50, y: 120 }, undefined])
    move({ clientX: 2 }) // and back in
    expect(mouse.sight()).toEqual({ x: 2, y: 120 })
  })

  it('is where the picture says it is, on a page stood on end', () => {
    const stage = document.createElement('div')
    const page = { innerWidth: 400, innerHeight: 800, addEventListener: () => {}, removeEventListener: () => {} }
    installStage(stage, { coarsePrimary: true }, page as unknown as Window)
    const mouse = playing()
    move({ clientX: 300, clientY: 120 })
    expect(mouse.at()).toEqual({ x: 120, y: 100 })
    ;[page.innerWidth, page.innerHeight] = [800, 400]
    installStage(stage, { coarsePrimary: true }, page as unknown as Window)
    move()
    expect(mouse.at()).toEqual({ x: 300, y: 120 })
  })
})

describe('a card clicked away', () => {
  it('has the ring back at once, under a hand that has not moved, unless something else lies there', () => {
    const mouse = createMouse(false)
    const [card, gear] = [button(), button()]
    const under = vi.spyOn(document, 'elementFromPoint')
    for (const [left, ring] of [[document.body, { x: 40, y: 50 }], [gear, undefined], [null, { x: 40, y: 50 }]] as const) {
      mouse.frame(false, false)
      down({ clientX: 40, clientY: 50 }, card)
      up({ clientX: 40, clientY: 50 }, card)
      under.mockReturnValue(left)
      mouse.frame(true, false)
      expect(mouse.sight()).toEqual(ring)
      expect(under).toHaveBeenLastCalledWith(40, 50)
    }
    mouse.frame(false, false)
    hear('pointerout', { relatedTarget: null })
    under.mockReturnValue(document.body)
    mouse.frame(true, false)
    expect(mouse.sight()).toBeUndefined() // it is off the window
  })
})

describe('beside the keyboard', () => {
  it('either one shoots', () => {
    const mouse = playing()
    const kb = createKeyboard(undefined, mouse.trigger)
    expect(kb.sample().attack).toBe(false)
    down()
    expect(kb.sample().attack).toBe(true)
    up()
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }))
    expect(kb.sample().attack).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }))
    expect(kb.sample().attack).toBe(false)
  })

  it('a click made while SPACE is held is not kept for later', () => {
    const mouse = playing()
    const kb = createKeyboard(undefined, mouse.trigger)
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }))
    down()
    up()
    expect(kb.sample().attack).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }))
    expect(kb.sample().attack).toBe(false)
  })
})
