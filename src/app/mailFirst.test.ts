import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMailFirst, LOST_LETTER_MS, PATIENCE_MS, type Post } from './mailFirst'

// Deck Nine has one postman, and he also washes the windows. When the captain rings
// for clean windows after every button she presses, nobody on the deck gets any mail.

type Frame = (now: number) => void

/** A browser of our own: what has been asked for, and what lies in the box. */
const deck = () => {
  const asked: Frame[] = []
  const post: Post & { inTheBox: number } = {
    inTheBox: 0,
    send() {
      this.inTheBox++
    },
    onBack: () => {},
  }
  let clock = 0
  const next = createMailFirst((frame) => asked.push(frame), post, () => clock)
  return {
    asked,
    /** Time goes by, and nobody looks into the box. */
    pass: (ms: number) => void (clock += ms),
    post,
    next,
    /** The postman comes round. */
    deliver: () => {
      while (post.inTheBox > 0) {
        post.inTheBox--
        post.onBack()
        if (post.inTheBox > 0 && asked.length) return // a new one, for after the next picture
      }
    },
    /** The browser takes the picture that was asked for. */
    draw: () => {
      const frame = asked.shift()
      frame?.(0)
      return !!frame
    },
  }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('a phone that keeps up', () => {
  it('asks for each picture in the very moment it always did, and waits for nothing', () => {
    const { asked, next, deliver, draw } = deck()
    let drawn = 0
    const frame = (): void => {
      drawn++
      next(frame)
      // Asked for before this function is over: not one task later.
      expect(asked).toEqual([frame])
    }
    next(frame)
    for (let i = 0; i < 600; i++) {
      deliver()
      expect(draw()).toBe(true)
    }
    expect(drawn).toBe(600)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('has one letter out at a time, however long it plays', () => {
    const { post, next, deliver, draw } = deck()
    const frame = (): void => next(frame)
    next(frame)
    for (let i = 0; i < 50; i++) {
      expect(post.inTheBox).toBe(1)
      deliver()
      draw()
    }
  })
})

describe('a phone that is only just too slow', () => {
  it('has its pictures back to back, its post one picture later, and loses nothing by it', () => {
    const { asked, next, deliver, draw, pass } = deck()
    let drawn = 0
    const frame = (): void => {
      drawn++
      pass(18) // two milliseconds late, every time
      next(frame)
      expect(asked).toEqual([frame])
    }
    next(frame)
    for (let i = 0; i < 300; i++) {
      draw()
      draw()
      deliver()
    }
    expect(drawn).toBe(600)
  })
})

describe('a phone that does not get round to its post', () => {
  it('waits for the letter once it has lain too long, and no longer than it must', () => {
    const { asked, post, next, deliver, draw, pass } = deck()
    let drawn = 0
    const frame = (): void => {
      drawn++
      next(frame)
    }
    next(frame)
    pass(PATIENCE_MS - 1)
    draw()
    expect(asked).toEqual([frame])
    expect(post.inTheBox).toBe(1) // the same letter still: it is that one's age that counts
    pass(1)
    draw()
    expect(asked).toEqual([]) // nothing to put in front of the mail
    deliver()
    expect(asked).toEqual([frame])
    draw()
    expect(drawn).toBe(3)
  })

  // The worst browser there is: while a picture is wanted, it does nothing else.
  it.each([12, 30, 60, 100, 125, 300])('hears its friends again and again, with a picture taking %i ms', (ms) => {
    const { asked, next, deliver, draw, pass } = deck()
    let silent = 0
    let worst = 0
    let drawn = 0
    const frame = (): void => {
      drawn++
      pass(ms)
      silent += ms
      worst = Math.max(worst, silent)
      next(frame)
    }
    next(frame)
    for (let i = 0; i < 400; i++) {
      if (asked.length) draw()
      else {
        silent = 0
        deliver()
      }
    }
    expect(worst).toBeLessThan(PATIENCE_MS + ms)
    expect(drawn).toBeGreaterThanOrEqual(200)
  })
})

describe('a letter that does not come back', () => {
  it('does not hang the loop: it goes on without', () => {
    const { asked, next, draw, pass } = deck()
    let drawn = 0
    const frame = (): void => {
      drawn++
      pass(PATIENCE_MS)
      next(frame)
    }
    next(frame)
    for (let i = 0; i < 5; i++) {
      draw()
      expect(asked).toEqual([])
      vi.advanceTimersByTime(LOST_LETTER_MS)
      expect(asked).toEqual([frame])
    }
    expect(drawn).toBe(5)
  })

  it('and turning up after all, it asks for nothing twice', () => {
    const { asked, post, next, draw, pass } = deck()
    const frame = (): void => {
      pass(PATIENCE_MS)
      next(frame)
    }
    next(frame)
    draw()
    vi.advanceTimersByTime(LOST_LETTER_MS)
    expect(asked).toHaveLength(1)
    post.onBack()
    post.onBack()
    vi.advanceTimersByTime(10 * LOST_LETTER_MS)
    expect(asked).toHaveLength(1)
  })
})

describe('the real letterbox', () => {
  it('brings every letter back', async () => {
    vi.useRealTimers()
    let drawn = 0
    let clock = 0
    // A browser with no patience at all, on a day when everything takes too long.
    const next = createMailFirst((frame) => frame(0), undefined, () => (clock += PATIENCE_MS))
    const frame = (): void => {
      if (++drawn < 50) next(frame)
    }
    next(frame)
    expect(drawn).toBe(1)
    await vi.waitFor(() => expect(drawn).toBe(50))
  })
})
