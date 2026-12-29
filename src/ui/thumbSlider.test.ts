// @vitest-environment happy-dom
//
// Teo holds the phone upright, the way he holds it for everything else. The buzz was too
// much for him, so he put a thumb on the slider and pulled it down. It stayed where it was.
// He gave up and scrolled on, and that turned the buzz up.

import { afterEach, beforeEach, expect, describe, it } from 'vitest'
import { installStage, type Stage } from './orientation'
import { thumbSlider } from './thumbSlider'

let stage: Stage
let slider: HTMLInputElement
let heard: string[]
const cover = () => slider.parentElement!

/** The slider lies at x 100..316, y 200..244 of the stage: 200 px for the middle of the
 * thumb to go, 20 to a step. */
const BOX = { left: 100, right: 316, top: 200, bottom: 244 }

const lay = (vw: number, vh: number): void => {
  stage = installStage(document.createElement('div'), { coarsePrimary: true }, Object.assign(new EventTarget(), { innerWidth: vw, innerHeight: vh }) as unknown as Window)
  const upright = vh > vw
  /** A point of the stage, on the glass. */
  onGlass = (x, y) => (upright ? [vw - y, x] : [x, y])
  slider.getBoundingClientRect = () => {
    const [[x0, y0], [x1, y1]] = [onGlass(BOX.left, BOX.top), onGlass(BOX.right, BOX.bottom)]
    return new DOMRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0))
  }
}
let onGlass: (x: number, y: number) => [number, number]
const at = (type: string, x: number, y = 222, more: PointerEventInit = {}): void => {
  const [clientX, clientY] = onGlass(x, y)
  cover().dispatchEvent(new PointerEvent(type, { clientX, clientY, pointerId: 1, isPrimary: true, pointerType: 'touch', bubbles: true, cancelable: true, ...more }))
}
/** Where on the stage the thumb of the slider stands for a value. */
const spot = (value: number): number => 108 + 200 * value

beforeEach(() => {
  document.body.innerHTML = '<label>Strength <input type="range" min="0" max="1" step="0.1"></label>'
  slider = document.querySelector('input')!
  slider.value = '0.6'
  heard = []
  thumbSlider(slider)
  slider.addEventListener('input', () => heard.push(slider.value))
})
afterEach(() => stage.dispose())

describe.each([
  ['on its side', 740, 360],
  ['upright', 360, 740],
])('a phone held %s', (_, vw, vh) => {
  beforeEach(() => lay(vw, vh))

  it('the slider goes where the finger goes', () => {
    at('pointerdown', spot(0.6))
    at('pointermove', spot(0.4))
    expect(slider.value).toBe('0.4')
    at('pointermove', spot(0.1))
    at('pointerup', spot(0.1))
    expect(slider.value).toBe('0.1')
    expect(heard).toEqual(['0.4', '0.1'])
  })

  it('and no further than its ends', () => {
    at('pointerdown', spot(0.6))
    at('pointermove', -500)
    expect(slider.value).toBe('0')
    at('pointermove', 5000)
    expect(slider.value).toBe('1')
  })

  it('a tap puts it there, once the finger is up', () => {
    at('pointerdown', spot(0.2))
    expect(slider.value).toBe('0.6')
    at('pointerup', spot(0.2))
    expect(slider.value).toBe('0.2')
    expect(heard).toEqual(['0.2'])
  })

  it('a finger that only scrolls past leaves it alone', () => {
    at('pointerdown', spot(0.2))
    at('pointermove', spot(0.2) + 2, 214)
    at('pointercancel', spot(0.2) + 2, 214) // the browser has taken it for a scroll
    at('pointermove', spot(0.9), 120)
    at('pointerup', spot(0.9), 120)
    expect(slider.value).toBe('0.6')
    expect(heard).toEqual([])
  })

  it('nor does one that goes up before the browser has made up its mind', () => {
    at('pointerdown', spot(0.2))
    at('pointermove', spot(0.2) + 1, 200)
    at('pointerup', spot(0.2) + 1, 200)
    expect(heard).toEqual([])
  })

  it('a second finger changes nothing', () => {
    at('pointerdown', spot(0.6))
    at('pointerdown', spot(0), 222, { pointerId: 2, isPrimary: false })
    at('pointermove', spot(0), 222, { pointerId: 2, isPrimary: false })
    at('pointerup', spot(0), 222, { pointerId: 2, isPrimary: false })
    expect(heard).toEqual([])
    at('pointermove', spot(0.8))
    expect(slider.value).toBe('0.8')
  })

  it('a mouse has it at once, and with its left button only', () => {
    at('pointerdown', spot(0.3), 222, { pointerType: 'mouse', button: 2 })
    expect(heard).toEqual([])
    at('pointerdown', spot(0.3), 222, { pointerType: 'mouse' })
    expect(slider.value).toBe('0.3')
    at('pointermove', spot(0.5), 222, { pointerType: 'mouse' })
    at('pointerup', spot(0.5), 222, { pointerType: 'mouse' })
    at('pointermove', spot(0.9), 222, { pointerType: 'mouse' }) // no button down any more
    expect(heard).toEqual(['0.3', '0.5'])
  })
})

it('the keys still reach it, for nobody took it out of the page', () => {
  lay(740, 360)
  expect(slider.isConnected).toBe(true)
  expect(slider.tabIndex).not.toBe(-1)
  at('pointerdown', spot(0.6))
  at('pointerup', spot(0.6))
  expect(document.activeElement).toBe(slider)
})

it('the browser scrolls the way the stage does, and leaves the other way to the slider', () => {
  const el = document.createElement('div')
  const win = Object.assign(new EventTarget(), { innerWidth: 740, innerHeight: 360 })
  stage = installStage(el, { coarsePrimary: true }, win as unknown as Window)
  expect(el.style.getPropertyValue('--sf-scroll')).toBe('pan-y')
  Object.assign(win, { innerWidth: 360, innerHeight: 740 })
  win.dispatchEvent(new Event('resize'))
  expect(el.style.getPropertyValue('--sf-scroll')).toBe('pan-x')
  expect(cover().style.cssText).toContain('--sf-scroll')
})
