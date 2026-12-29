// @vitest-environment happy-dom
//
// The first thing Odile taps is the wrong one, so the words get long and red. The
// second is the one beside it, and a tap is a focus and then a click: whatever moves
// in between is gone from under the thumb. e2e/ws-leaving.mjs does it with a real one.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTwoPressGroup } from './twoPress'

const stage = () => {
  const [quit, other] = ['Main menu', 'Run it back'].map((label) => {
    const b = document.createElement('button')
    b.textContent = label
    document.body.append(b)
    // As wide as its words, or as it is told to be.
    Object.defineProperty(b, 'offsetWidth', { get: () => Math.max(b.textContent!.length * 10, parseFloat(b.style.minWidth) || 0) })
    return b
  })
  const ran: string[] = []
  const group = createTwoPressGroup()
  return { quit, other, ran, group }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

/** A button in a browser with a ruler: a letter is 0.55 of its size wide and 1.2 high,
 * and a line holds what goes into it. happy-dom measures nothing. */
const measured = (label: string, [wide, high]: [number, number], font = 16) => {
  const b = document.createElement('button')
  b.textContent = label
  b.style.cssText = `font-size:${font}px;padding:10px 24px;height:auto`
  document.body.append(b)
  const px = (v: string, or: number): number => (v.endsWith('px') ? parseFloat(v) : or)
  const size = () => ({ w: px(b.style.width, 0), h: px(b.style.height, 0), pad: px(b.style.padding.split(' ').at(-1)!, 0), font: px(b.style.fontSize, font) })
  const lines = () => {
    const { w, pad, font } = size()
    const room = Math.floor(((w || wide) - 2 * pad) / (0.55 * font))
    const parts = b.children.length ? [...b.children].map((c) => c.textContent!) : [b.textContent!]
    return parts.reduce((n, part) => n + Math.ceil(part.length / Math.max(1, room)), 0)
  }
  const inside = () => Math.ceil(lines() * size().font * 1.2)
  const outside = () => size().h || Math.max(high, inside())
  for (const [name, get] of Object.entries({
    offsetWidth: () => size().w || wide,
    offsetHeight: outside,
    clientWidth: () => size().w || wide,
    clientHeight: outside,
    scrollWidth: () => size().w || wide,
    scrollHeight: inside,
  }))
    Object.defineProperty(b, name, { get })
  return b
}

describe('the question stands where the name stood', () => {
  const QUIT = 'Quit to the menu? Press again'
  const pressed = (size: [number, number], font?: number) => {
    const b = measured('Main menu', size, font)
    const before = b.style.cssText
    createTwoPressGroup().wire(b, QUIT, () => {})
    b.click()
    return { b, before }
  }

  it('no wider and no higher, the words smaller, and as it was before once it is let go', () => {
    const { b, before } = pressed([128, 44])
    expect(b.textContent).toBe(QUIT)
    expect([b.offsetWidth, b.offsetHeight]).toEqual([128, 44])
    expect(b.scrollHeight).toBeLessThanOrEqual(44)
    const px = parseFloat(b.style.fontSize)
    expect(px).toBeGreaterThanOrEqual(11)
    expect(px).toBeLessThan(16)
    expect([b.style.width, b.style.height], 'told so, whatever the row would give it').toEqual(['128px', '44px'])
    b.style.fontSize = `${px + 1}px`
    expect(b.scrollHeight, 'and not a pixel smaller than it must be').toBeGreaterThan(44)
    b.focus()
    b.blur()
    vi.advanceTimersByTime(500)
    expect(b.textContent).toBe('Main menu')
    expect(b.style.cssText).toBe(before)
  })

  it('no smaller than it takes: with room to spare the letters stay as they are', () => {
    const { b } = pressed([320, 60])
    expect(b.style.fontSize).toBe('16px')
    expect([b.offsetWidth, b.offsetHeight]).toEqual([320, 60])
  })

  it('breaks between the question and what to do about it', () => {
    const { b } = pressed([128, 44])
    expect([...b.children].map((c) => c.textContent)).toEqual(['Quit to the menu?', 'Press again'])
    expect([...b.children].map((c) => (c as HTMLElement).style.display)).toEqual(['inline-block', 'inline-block'])
  })

  it('ADVERSARIAL: a button too small for any words anybody can read grows, as it always did', () => {
    const b = measured('Back', [70, 40])
    const before = b.style.cssText
    createTwoPressGroup().wire(b, 'Stop hosting? Press again', () => {})
    b.click()
    expect(b.style.cssText.replace(/(background|color):[^;]*;?\s*/g, '').trim()).toBe(before)
    expect(b.offsetHeight).toBeGreaterThan(40)
    expect(b.textContent).toBe('Stop hosting? Press again')
  })

  it('ADVERSARIAL: a button nobody has laid out yet (0 by 0) is not made to be 0 by 0', () => {
    const b = document.createElement('button') // happy-dom gives everything no size at all
    b.textContent = 'Main menu'
    document.body.append(b)
    createTwoPressGroup().wire(b, QUIT, () => {})
    b.click()
    expect([b.textContent, b.style.width, b.style.height, b.style.padding]).toEqual([QUIT, '', '', ''])
  })

  it('ADVERSARIAL: armed, closed and armed again, ten times: the same letters each time', () => {
    const b = measured('Main menu', [128, 44])
    const group = createTwoPressGroup()
    group.wire(b, QUIT, () => {})
    const seen = Array.from({ length: 10 }, () => {
      b.click()
      const px = b.style.fontSize
      group.disarmAll()
      return `${px} ${b.style.fontSize}`
    })
    expect(new Set(seen).size).toBe(1)
    expect(seen[0]).toMatch(/^1[1-5]px 16px$/)
  })

  it('a second press acts, with the button as it was', () => {
    const b = measured('Main menu', [128, 44])
    const before = b.style.cssText
    let at = ''
    createTwoPressGroup().wire(b, QUIT, () => (at = `${b.textContent}|${b.style.cssText}`))
    b.click()
    b.click()
    expect(at).toBe(`Main menu|${before}`)
  })
})

describe('a button that takes two presses', () => {
  it('left while armed: says its own name again at once, and keeps its size until the tap has landed', () => {
    const { quit, other, ran, group } = stage()
    group.wire(quit, 'Quit to the menu? Press again', () => ran.push('quit'))
    quit.focus()
    quit.click()
    const wide = quit.offsetWidth
    other.focus()
    expect(quit.textContent).toBe('Main menu')
    expect(quit.dataset.armed).toBeUndefined()
    expect(quit.offsetWidth).toBe(wide)
    vi.advanceTimersByTime(300)
    expect(quit.offsetWidth, 'a slow finger').toBe(wide)
    vi.advanceTimersByTime(200)
    expect(quit.offsetWidth).toBe('Main menu'.length * 10)
    expect(quit.style.minHeight).toBe('')
    quit.click()
    expect(ran).toEqual([])
  })

  it('left while not armed: nothing is held', () => {
    const { quit, other, group } = stage()
    group.wire(quit, 'Sure?', () => {})
    quit.focus()
    other.focus()
    expect(quit.style.minWidth).toBe('')
  })

  it('`instead` hears every press first; one it takes neither arms nor acts', () => {
    const { quit, ran, group } = stage()
    let takes = true
    group.wire(quit, 'Sure?', () => ran.push('quit'), () => (ran.push('asked'), takes))
    quit.click()
    quit.click()
    expect(ran).toEqual(['asked', 'asked'])
    expect(quit.textContent).toBe('Main menu')
    takes = false
    quit.click()
    expect(quit.textContent).toBe('Sure?')
    takes = true // somebody turned up between the two presses
    quit.click()
    expect(ran).toEqual(['asked', 'asked', 'asked', 'asked'])
    takes = false
    quit.click()
    expect(ran.at(-1)).toBe('quit')
  })
})
