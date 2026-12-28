// @vitest-environment happy-dom
// Mara goes to the door. The sand waits for her.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHourglass, FIND_AGAIN_MS } from './hourglass'

let hidden = false
beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
})
afterEach(() => {
  hidden = false
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** Words that go up now, for `ms`; and how long they have been up when they go. */
const words = (ms: number, glass = createHourglass()) => {
  const from = performance.now()
  const went: number[] = []
  const off = glass.after(ms, () => went.push(performance.now() - from))
  const pass = (time: number, covered = false): void => {
    for (let t = 0; t < time; t += 100) {
      glass.frame(covered)
      vi.advanceTimersByTime(100)
    }
  }
  return { glass, went, off, pass }
}

describe('how long words stay up', () => {
  it('as long as they were given, and once', () => {
    const { went, pass } = words(2200)
    pass(10_000)
    expect(went).toEqual([2200])
  })

  it('so they do where no frame is drawn at all', () => {
    const { went } = words(2200)
    vi.advanceTimersByTime(10_000)
    expect(went).toEqual([2200])
  })

  it('called off, they are nobody`s any more, covered or not', () => {
    const { went, off, pass } = words(2200)
    pass(1000)
    pass(5000, true)
    off()
    pass(10_000)
    expect(went).toEqual([])
    off()
  })

  it('for good, if so it was said', () => {
    const { went, pass, off } = words(Infinity)
    pass(1000)
    pass(1000, true)
    pass(60_000)
    expect(went).toEqual([])
    off()
  })

  it.each([
    ['a moment', 300],
    ['an hour', 3_600_000],
  ])('under a menu they do not run out, and can be found again after it (%s)', (_, long) => {
    const { went, pass } = words(400)
    pass(200)
    pass(long, true)
    expect(went).toEqual([])
    expect(vi.getTimerCount()).toBe(0) // it lies on its side: no clock wakes a phone for it
    pass(5000)
    expect(went).toEqual([200 + long + FIND_AGAIN_MS])
  })

  it('a menu that was up and gone in no time takes nothing from them and gives nothing', () => {
    const { went, pass } = words(5000)
    pass(1000)
    pass(200, true)
    pass(10_000)
    expect(went).toEqual([5000])
  })

  it('open and shut, and open and shut: each time long enough to be found', () => {
    const { went, pass } = words(400)
    for (let i = 0; i < 5; i++) {
      pass(300, true)
      pass(300)
    }
    expect(went).toEqual([])
    pass(5000)
    expect(went).toEqual([5 * 600 - 300 + FIND_AGAIN_MS])
  })

  it('somebody else in front of the page, whose clock runs on', () => {
    const { went, pass } = words(2200)
    pass(500)
    hidden = true
    vi.advanceTimersByTime(60_000)
    expect(went).toEqual([])
    hidden = false
    pass(5000)
    expect(went).toEqual([60_500 + FIND_AGAIN_MS])
  })

  it('back from the call, and first there is the menu', () => {
    const { went, pass } = words(2200)
    pass(500)
    hidden = true
    vi.advanceTimersByTime(60_000)
    hidden = false
    pass(3000, true)
    expect(went).toEqual([])
    pass(5000)
    expect(went).toEqual([63_500 + FIND_AGAIN_MS])
  })

  it('a phone that stops the page altogether, clocks and all, and sets them all off when it is back', () => {
    const { went, pass } = words(2200)
    pass(500)
    const { now } = performance
    vi.spyOn(performance, 'now').mockImplementation(() => now.call(performance) + 600_000)
    vi.advanceTimersByTime(1700) // rings, ten minutes late, before any picture
    expect(went).toEqual([])
    pass(5000)
    expect(went).toEqual([602_200 + FIND_AGAIN_MS])
  })

  it('a phone that only stutters is not away', () => {
    const { went, pass } = words(2200)
    pass(500)
    const { now } = performance
    vi.spyOn(performance, 'now').mockImplementation(() => now.call(performance) + 700)
    pass(5000)
    expect(went).toEqual([2900])
  })

  it('two things said, one after the other, each for its own time', () => {
    const glass = createHourglass()
    const [one, two] = [words(1000, glass), words(5000, glass)]
    one.pass(500)
    one.pass(600, true)
    one.pass(10_000)
    expect([one.went, two.went]).toEqual([[1100 + FIND_AGAIN_MS], [5000]])
  })

  it('what goes makes room for the next, on the spot', () => {
    const glass = createHourglass()
    const next = vi.fn()
    glass.after(1000, () => glass.after(1000, next))
    vi.advanceTimersByTime(1900)
    expect(next).not.toHaveBeenCalled()
    vi.advanceTimersByTime(100)
    expect(next).toHaveBeenCalledTimes(1)
  })
})
