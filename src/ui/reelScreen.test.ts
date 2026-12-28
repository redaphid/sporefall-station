// @vitest-environment happy-dom
// The house lights. While the film runs, only it is on the glass; the first press of
// anything ends it, and that press goes no further than that.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PadLike } from './gamepadMenu'
import { createReelScreen, REEL_SHOWS, type ReelScreen } from './reelScreen'

const pad = (...down: number[]): PadLike => ({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i) })), axes: [0, 0] })

const screens: ReelScreen[] = []
const stage = () => {
  const mount = document.body.appendChild(document.createElement('div'))
  const card = mount.appendChild(document.createElement('button'))
  const hud = mount.appendChild(document.createElement('div'))
  hud.setAttribute(REEL_SHOWS, '')
  const s = { pads: [] as (PadLike | null)[] }
  const screen = createReelScreen(mount, () => s.pads)
  screens.push(screen)
  const stop = vi.fn(() => screen.end())
  const $ = (part: string): HTMLElement | null => mount.querySelector(`[data-role=reel${part}]`)
  return { mount, card, hud, s, screen, stop, $ }
}
const key = (type: string, init: KeyboardEventInit = {}): KeyboardEvent => {
  const ev = new KeyboardEvent(type, { code: 'KeyD', bubbles: true, cancelable: true, ...init })
  document.body.dispatchEvent(ev)
  return ev
}
afterEach(() => {
  for (const screen of screens.splice(0)) screen.end()
  document.body.innerHTML = ''
})

describe('the reel on the glass', () => {
  it('everything but the picture and the bars steps aside, and comes back as it stood', () => {
    const { mount, card, hud, screen, stop, $ } = stage()
    card.style.display = 'flex'
    const was = mount.innerHTML
    expect(screen.running).toBe(false)
    screen.start('Lurker: 34', stop)
    expect(screen.running).toBe(true)
    expect(getComputedStyle(card).display).toBe('none')
    expect(getComputedStyle(hud).display).not.toBe('none')
    expect(getComputedStyle($('')!).display).not.toBe('none')
    screen.end()
    expect(screen.running).toBe(false)
    expect(getComputedStyle(card).display).toBe('flex')
    expect(mount.innerHTML).toBe(was)
    expect(mount.attributes.length).toBe(0)
  })

  it('counts down in whole seconds, and never says there is none left while there is', () => {
    const { screen, stop, $ } = stage()
    screen.start('Lurker: 34', stop)
    const said = [8, 7.98, 7.01, 7, 0.4, 0.001, 0].map((left) => {
      screen.frame({ left })
      return $('-strip')!.firstChild!.textContent
    })
    expect(said).toEqual(['▶ 8 s to the end', '▶ 8 s to the end', '▶ 8 s to the end', '▶ 7 s to the end', '▶ 1 s to the end', '▶ 1 s to the end', '■ That was it'])
    expect($('-strip')!.textContent).toContain('Press anything to go back')
  })

  it('says whose end it is, when there was more than one of you, and not the next time', () => {
    const { screen, stop, $ } = stage()
    screen.start('Lurker: 34', stop, 'P3')
    screen.frame({ left: 2 })
    expect($('-strip')!.firstChild!.textContent).toBe('▶ 2 s to the end of P3')
    screen.end()
    screen.start('Lurker: 34', stop)
    screen.frame({ left: 2 })
    expect($('-strip')!.firstChild!.textContent).toBe('▶ 2 s to the end')
  })

  it('points when there is somebody to point at, and says a host`s words as words', () => {
    const { screen, stop, $ } = stage()
    screen.start('<img src=x>: 34', stop)
    screen.frame({ left: 3 })
    expect([$('-ring')!.style.display, $('-name')!.style.display]).toEqual(['none', 'none'])
    screen.frame({ left: 0.5, culprit: { x: 100, y: 80, size: 30 } })
    expect([$('-ring')!.style.display, $('-name')!.style.display]).toEqual(['', ''])
    expect($('-ring')!.style).toMatchObject({ width: '60px', height: '60px', transform: 'translate(70px, 50px)' })
    expect($('-name')!.textContent).toBe('<img src=x>: 34')
    expect($('-name')!.children).toHaveLength(0)
    screen.frame({ left: 0 })
    expect($('-ring')!.style.display).toBe('none')
  })

  it.each([
    [{ x: 5, y: 200 }, 6, 148],
    [{ x: 795, y: 200 }, 694, 148],
    [{ x: 400, y: 10 }, 350, 46],
    [{ x: 400, y: 200 }, 350, 148],
  ])('the name at %o stays on the glass', (at, x, y) => {
    const { mount, screen, stop, $ } = stage()
    screen.start('Lurker: 34', stop)
    const size = (el: HTMLElement, sizes: object): void => void Object.defineProperties(el, Object.fromEntries(Object.entries(sizes).map(([k, value]) => [k, { value, configurable: true }])))
    size(mount, { clientWidth: 800, clientHeight: 360 })
    size($('-strip')!, { offsetHeight: 46 })
    size($('-name')!, { offsetWidth: 100, offsetHeight: 16 })
    screen.frame({ left: 0, culprit: { ...at, size: 30 } })
    expect($('-name')!.style.transform).toBe(`translate(${x}px, ${y}px)`)
  })
})

describe('any press ends it', () => {
  it('a finger or the mouse, anywhere on it, and nothing behind it hears of it', () => {
    const { mount, screen, stop, $ } = stage()
    const behind = vi.fn()
    for (const type of ['pointerdown', 'touchstart', 'mousedown']) mount.addEventListener(type, behind)
    screen.start('', stop)
    for (const type of ['pointerdown', 'touchstart', 'mousedown']) $('')!.dispatchEvent(new Event(type, { bubbles: true }))
    expect(stop).not.toHaveBeenCalled()
    $('-strip')!.click()
    $('')?.click()
    expect(stop).toHaveBeenCalledTimes(1)
    expect(behind).not.toHaveBeenCalled()
  })

  describe('with something that has fingers', () => {
    beforeEach(() => void vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] }))
    afterEach(() => void vi.useRealTimers())
    const hands = () => {
      const all = stage()
      // The page has been open for a good while.
      vi.advanceTimersByTime(60_000)
      all.screen.start('', all.stop)
      const el = all.$('')!
      const fire = (type: string, init: PointerEventInit = {}): boolean => el.dispatchEvent(new PointerEvent(type, { pointerId: 1, bubbles: true, cancelable: true, ...init }))
      /** After `ms` on the film: down, held for `held`, up; and half a second goes by. */
      const press = (ms: number, held: number, up: string[] = ['pointerup']): number => {
        vi.advanceTimersByTime(ms)
        fire('pointerdown')
        vi.advanceTimersByTime(held)
        for (const type of up) fire(type, { detail: 1 })
        vi.advanceTimersByTime(500)
        return all.stop.mock.calls.length
      }
      return { ...all, fire, press }
    }

    it.each([
      ['a tap', 60, ['pointerup', 'click']],
      ['a finger that rests on it, or slides', 900, ['pointerup']],
      ['the right button, or the wheel', 60, ['pointerup', 'auxclick']],
    ])('%s: once', (_, held, up) => {
      expect(hands().press(1000, held, up)).toBe(1)
    })

    it('and it stays until the click has come down on it, not on a button of the card', () => {
      const { fire, stop, screen } = hands()
      vi.advanceTimersByTime(1000)
      fire('pointerdown')
      fire('pointerup')
      expect(stop).not.toHaveBeenCalled()
      expect(screen.running).toBe(true)
      fire('click', { detail: 1 })
      expect(screen.running).toBe(true)
      vi.advanceTimersByTime(100)
      expect(stop).toHaveBeenCalledTimes(1)
      expect(screen.running).toBe(false)
    })

    it('somebody who taps the button twice sees the film', () => {
      const { press } = hands()
      expect(press(120, 70, ['pointerup', 'click'])).toBe(0)
      expect(press(0, 70, ['pointerup', 'click'])).toBe(1)
    })

    // The projector is slow to thread. Mara's second tap has been waiting on the glass.
    it('and on a slow phone, that hears of the second tap long after it came down', () => {
      const { fire, press, stop, $ } = hands()
      vi.advanceTimersByTime(120)
      const late = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1 })
      vi.advanceTimersByTime(600)
      $('')!.dispatchEvent(late)
      fire('pointerup')
      fire('click', { detail: 1 })
      vi.advanceTimersByTime(500)
      expect(stop).not.toHaveBeenCalled()
      expect(press(0, 70, ['pointerup', 'click'])).toBe(1)
    })

    it('a thumb that was there before, and one that the phone takes for itself, are none', () => {
      const { fire, press, stop } = hands()
      vi.advanceTimersByTime(1000)
      fire('pointerup', { pointerId: 7 })
      expect(press(0, 60, ['pointercancel'])).toBe(0)
      fire('pointerup')
      vi.advanceTimersByTime(500)
      expect(stop).not.toHaveBeenCalled()
      expect(press(0, 60)).toBe(1)
    })

    it('the browser puts up no menu of its own', () => {
      expect(hands().fire('contextmenu', { button: 2 })).toBe(false)
    })

    it('two thumbs in its last moment, and one still down, do not end the next one', () => {
      const { fire, screen, stop } = hands()
      vi.advanceTimersByTime(1000)
      for (const pointerId of [1, 2, 3]) fire('pointerdown', { pointerId })
      for (const pointerId of [1, 2]) fire('pointerup', { pointerId })
      screen.end()
      screen.start('', stop)
      vi.advanceTimersByTime(1000)
      fire('pointerup', { pointerId: 3 })
      vi.advanceTimersByTime(500)
      expect(stop).not.toHaveBeenCalled()
      expect(screen.running).toBe(true)
    })

    it('the second film as well', () => {
      const { press, screen, stop } = hands()
      expect(press(1000, 60)).toBe(1)
      screen.start('', stop)
      expect(press(1000, 60)).toBe(2)
      expect(screen.running).toBe(false)
    })
  })

  it.each(['Escape', 'Space', 'Enter', 'KeyD', 'F13'])('%s, which does nothing else', (code) => {
    const { screen, stop } = stage()
    const heard = vi.fn()
    window.addEventListener('keydown', heard)
    screen.start('', stop)
    expect(key('keydown', { code }).defaultPrevented).toBe(true)
    expect(stop).toHaveBeenCalledTimes(1)
    expect(heard).not.toHaveBeenCalled()
    // And the next one is the game's again.
    expect(key('keydown', { code }).defaultPrevented).toBe(false)
    expect(heard).toHaveBeenCalledTimes(1)
    window.removeEventListener('keydown', heard)
  })

  it('a key that was down before it began is no press, and the game hears it let go', () => {
    const { screen, stop } = stage()
    const up = vi.fn()
    window.addEventListener('keyup', up)
    screen.start('', stop)
    expect(key('keydown', { repeat: true }).defaultPrevented).toBe(true)
    key('keyup')
    expect(stop).not.toHaveBeenCalled()
    expect(up).toHaveBeenCalledTimes(1)
    window.removeEventListener('keyup', up)
  })

  it('any button of any controller, but not the one that started it', () => {
    const { s, screen, stop } = stage()
    s.pads = [null, pad(0)]
    screen.start('', stop)
    for (const pads of [[null, pad(0)], [null, pad()], [pad(), pad()], [], [null, pad()]]) {
      s.pads = pads
      screen.frame({ left: 1 })
      expect(stop).not.toHaveBeenCalled()
    }
    s.pads = [null, pad(0)]
    screen.frame({ left: 1 })
    expect(stop).toHaveBeenCalledTimes(1)
    expect(screen.running).toBe(false)
  })

  it('one is let go of in the moment in which another goes down', () => {
    const { s, screen, stop } = stage()
    s.pads = [pad(0, 1)]
    screen.start('', stop)
    s.pads = [pad(9)]
    screen.frame({ left: 1 })
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('a second one joining in while the first is held', () => {
    const { s, screen, stop } = stage()
    s.pads = [pad(0), null]
    screen.start('', stop)
    screen.frame({ left: 1 })
    s.pads = [pad(0), pad(9)]
    screen.frame({ left: 1 })
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('ended by itself, it asks nobody, and a second film works like the first', () => {
    const { screen, stop } = stage()
    screen.start('', stop)
    screen.end()
    key('keydown')
    expect(stop).not.toHaveBeenCalled()
    screen.start('', stop)
    key('keydown')
    expect(stop).toHaveBeenCalledTimes(1)
  })
})
