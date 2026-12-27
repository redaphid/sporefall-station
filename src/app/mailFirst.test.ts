import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMailFirst, LONGEST_WAIT_MS, PATIENCE_MS } from './mailFirst'

// Deck Nine has one postman, and he also washes the windows. When the captain rings for
// clean windows after every button she presses, nobody on the deck gets any mail.

type Frame = (now: number) => void

/** A browser of our own. `turn` is one chance to draw, `deliver` one round of the postman. */
const deck = ({ pictureMs = 0 } = {}) => {
  let clock = 0
  let asked: Frame[] = []
  let box: (() => void)[] = []
  const log: ('picture' | 'post')[] = []
  const next = createMailFirst({ ask: (f) => asked.push(f), post: (back) => box.push(back), now: () => clock })
  const frame: Frame = () => {
    log.push('picture')
    clock += pictureMs
    next(frame)
  }
  next(frame)
  return {
    log,
    pictures: () => log.filter((l) => l === 'picture').length,
    letters: () => box.length,
    asks: () => asked.length,
    now: () => clock,
    turn: (ms = 0) => {
      clock += ms
      const turns = asked
      asked = []
      for (const f of turns) f(clock)
    },
    deliver: () => {
      log.push('post')
      const all = box
      box = []
      for (const back of all) back()
    },
  }
}

describe('a phone that keeps up', () => {
  it.each([8.3, 16.7, 33.3])('draws in every turn it gets, one every %f ms', (gap) => {
    const d = deck({ pictureMs: gap * 0.85 })
    for (let i = 1; i <= 600; i++) {
      d.deliver()
      d.turn(gap * 0.15)
      expect(d.pictures()).toBe(i)
      expect([d.asks(), d.letters()]).toEqual([1, 1])
    }
  })

  it('and one that is only just too slow, its post a few pictures late, loses none either', () => {
    const d = deck({ pictureMs: 18 })
    for (let i = 1; i <= 600; i++) {
      d.turn()
      if (i % 5 === 0) d.deliver()
      expect(d.pictures()).toBe(i)
    }
  })
})

describe('a phone that does not get round to its post', () => {
  it('lets a turn go by once the letter has lain too long, and draws in the first one after it', () => {
    const d = deck()
    d.turn(PATIENCE_MS - 1)
    expect(d.pictures()).toBe(1)
    expect(d.letters()).toBe(1) // the same letter still: it is that one's age that counts
    d.turn(1)
    d.turn(16)
    expect(d.pictures()).toBe(1)
    d.deliver()
    expect(d.pictures()).toBe(1) // not in the middle of nowhere: in a turn
    d.turn(16)
    expect(d.pictures()).toBe(2)
  })

  // The worst browser there is: the postman goes out only in a turn without a picture.
  it.each([12, 30, 60, 100, 125, 300])('hears its friends again and again, with a picture taking %i ms', (pictureMs) => {
    const d = deck({ pictureMs })
    let heard = 0
    let deaf = 0
    for (let i = 0; i < 1000; i++) {
      const before = d.pictures()
      d.turn(1)
      if (d.pictures() > before) continue
      deaf = Math.max(deaf, d.now() - heard)
      d.deliver()
      heard = d.now()
    }
    expect(deaf).toBeGreaterThan(0)
    expect(deaf).toBeLessThan(PATIENCE_MS + 2 * pictureMs + 5) // the one it fell due in, and the one before
    expect(d.log.join(' ')).not.toContain('post post') // one turn given away, never two running
  })
})

describe('a letter that does not come back', () => {
  it('holds a picture up for so long and no longer, and the loop beats on', () => {
    const d = deck({ pictureMs: 10 })
    d.turn(16)
    let last = d.now()
    for (let i = 0; i < 2000; i++) {
      const before = d.pictures()
      d.turn(16)
      expect(d.asks()).toBe(1)
      if (d.pictures() === before) continue
      expect(d.now() - last).toBeLessThanOrEqual(LONGEST_WAIT_MS + 16 + 10)
      last = d.now()
    }
    expect(d.pictures()).toBeGreaterThan(100)
  })

  it('and is forgiven when it turns up', () => {
    const d = deck({ pictureMs: 10 })
    for (let i = 0; i < 100; i++) d.turn(16)
    d.deliver()
    const before = d.pictures()
    for (let i = 0; i < 100; i++) {
      d.turn(6)
      d.deliver()
    }
    expect(d.pictures()).toBe(before + 100)
  })
})

describe('the real letterbox', () => {
  afterEach(() => void vi.unstubAllGlobals())

  it('hands our letter out after what was there before it', async () => {
    let clock = 0
    const turns: Frame[] = []
    vi.stubGlobal('performance', { now: () => clock })
    vi.stubGlobal('requestAnimationFrame', (f: Frame) => turns.push(f))
    const day: string[] = []
    setTimeout(() => day.push('left'))
    setTimeout(() => day.push('no, your other left'))
    createMailFirst()(() => day.push('picture'))
    clock = PATIENCE_MS
    turns.shift()!(0)
    expect(day).toEqual([])
    await vi.waitFor(() => expect(day).toHaveLength(2))
    await new Promise((r) => setTimeout(r))
    turns.shift()!(0)
    expect(day).toEqual(['left', 'no, your other left', 'picture'])
  })
})
