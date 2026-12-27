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
