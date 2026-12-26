// A phone that was already late with a frame was handed two more pictures to draw
// before it could show it. Now they are drawn in the gaps, and where there are no
// gaps, one every now and then.

import { Texture } from 'pixi.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeArt, trace } from './animTestkit'
import { BAKE_MS, ClipBook, type ClipSet } from './cellClips'
import { spawnPlayer } from '../game/player'
import { walledRoom, worldFromRows } from '../game/testkit'
import { Kiln, KILN, type Idle } from './kiln'

const FRAME = 1000 / 60

/** A phone whose own work takes `busy` ms of every frame, and whose pages take
 * `cost` ms. The browser gives what is left of a frame, or nothing until it is
 * asked to by `timeout`, and then says so: as the real ones do. */
const phone = (busy: (frame: number) => number, cost: (nth: number) => number, size: Partial<ClipSet> = {}) => {
  const [time, baked] = [{ now: 1000 }, [] as string[]]
  const make = (name: string, more: Partial<ClipSet>): ClipBook =>
    new ClipBook({
      variants: 3,
      frames: 8,
      levels: 2,
      ...more,
      bake: (...page) => {
        time.now += cost(baked.length)
        baked.push(`${name} ${page.join(' ')}`)
        return new Texture()
      },
    })
  const book = make('page', size)
  const waiting: { go: Parameters<Idle['request']>[0]; by: number }[] = []
  let asked = 0
  const kiln = new Kiln({
    now: () => time.now,
    request: (go, { timeout }) => {
      asked++
      waiting.push({ go, by: time.now + timeout })
    },
  })
  let nth = 0
  /** One frame: what baking took in it, and by how much it made the next one late. */
  const frame = (books: ClipBook[] = [book]): { spent: number; late: number; pages: number } => {
    const [start, before] = [time.now, baked.length]
    const due = start + Math.ceil(Math.max(0.01, busy(nth)) / FRAME) * FRAME
    kiln.tend(books)
    time.now += busy(nth++)
    const from = time.now
    const [next] = waiting
    if (next && (due - from >= 1 || next.by <= from)) {
      waiting.shift()
      const didTimeout = next.by <= from && due - from < 1
      next.go({ didTimeout, timeRemaining: () => Math.max(0, due - time.now) })
    }
    const spent = time.now - from
    const late = Math.max(0, time.now - due)
    time.now = Math.max(time.now, due)
    return { spent, late, pages: baked.length - before }
  }
  return { frame, book, make, baked, waiting, asked: () => asked }
}
const ALL = 3 * 8 * 2 * 2
const until = (done: () => boolean, step: () => void, most = 5000): number => {
  let n = 0
  while (!done()) {
    if (n++ > most) throw new Error('it never got there')
    step()
  }
  return n
}

describe('the kiln burns what is left over', () => {
  it.each([0.3, 1, 3, 6])('pages of %f ms: every one of them once, and no frame late by one', (cost) => {
    const { frame, book, baked } = phone(() => 8, () => cost)
    const late: number[] = []
    until(() => book.done, () => late.push(frame().late))
    expect(baked).toHaveLength(ALL)
    expect(new Set(baked).size).toBe(ALL)
    expect(Math.max(...late)).toBe(0)
  })

  it('many a frame when the phone has nothing else to do, so they are sooner ready than two ms at a time', () => {
    const { frame, book } = phone(() => 2, () => 0.5)
    const frames = until(() => book.done, () => frame())
    expect(frames).toBeLessThan(ALL / (BAKE_MS / 0.5) / 3)
  })

  it('and none at all in a frame that is late as it is', () => {
    // Every other frame is a bad one.
    const { frame, book } = phone((n) => (n % 2 ? 16.6 : 6), () => 2)
    const bad: number[] = []
    let n = 0
    until(() => book.done, () => {
      const { pages } = frame()
      if (n++ % 2) bad.push(pages)
    })
    expect(bad.length).toBeGreaterThan(5)
    expect(Math.max(...bad)).toBe(0)
  })

  it('a phone that never rests gets there too: one page, and not more often than its patience', () => {
    const { frame, book, baked } = phone(() => 49.9, () => 3)
    const pages: number[] = []
    until(() => book.done, () => pages.push(frame().pages))
    expect(baked).toHaveLength(ALL)
    expect(Math.max(...pages)).toBe(1)
    const at = pages.flatMap((p, i) => (p ? [i] : []))
    expect(Math.min(...at.slice(1).map((i, k) => i - at[k]))).toBeGreaterThanOrEqual(Math.floor(KILN.patience / 50))
  })

  it('one dear page costs its own frame, and does not shut the kiln', () => {
    const { frame, book, baked } = phone(() => 8, (n) => (n === 10 ? 60 : 1))
    const late: number[] = []
    until(() => baked.length > 10, () => late.push(frame().late))
    const waited = until(() => baked.length > 11, () => late.push(frame().late))
    expect(waited).toBeGreaterThan(1)
    expect(waited * FRAME).toBeLessThan(300)
    until(() => book.done, () => late.push(frame().late))
    expect(late.filter((ms) => ms > 0)).toHaveLength(1)
  })

  it('pages that never fit are done all the same, and not in every frame', () => {
    const { frame, book } = phone(() => 8, () => 30, { variants: 1, frames: 4, levels: 1 })
    const pages: number[] = []
    until(() => book.done, () => pages.push(frame().pages))
    expect(Math.max(...pages)).toBe(1)
    expect(pages.filter((p) => p === 0).length).toBeGreaterThan(pages.length / 2)
  })

  it('a clock that stands still does not bake for ever', () => {
    const { frame, baked } = phone(() => 2, () => 0)
    frame()
    expect(baked).toHaveLength(ALL)
  })
})

describe('a phone that never rests, with a fire on screen', () => {
  /** Frames until a fire that is up from the start has every picture of its own. */
  const smooth = (watched: boolean): number => {
    const { frame, book } = phone(() => 16.6, () => 3)
    book.open()
    let [n, run] = [0, 0]
    until(() => run >= 8, () => {
      book.wanted = false
      if (watched || n > 2000) for (const half of ['behind', 'front'] as const) book.lend(1, n % 8, half, 1)
      run = watched && !book.wanted ? run + 1 : 0
      if (!watched && book.done) run = 8
      frame()
      n++
    })
    return n
  }

  it('does not leave it in borrowed pictures: they come sooner, and its own come first', () => {
    // Sixteen of them, out of the ninety-six there are.
    expect(smooth(true)).toBeLessThan(smooth(false) / 6)
  })

  it('but still not one a frame', () => {
    const { frame, book } = phone(() => 16.6, () => 3)
    book.open()
    const pages: number[] = []
    for (let n = 0; n < 20; n++) {
      book.lend(n % 3, (n * 5) % 8, 'front', n % 2) // another picture every time
      pages.push(frame().pages)
    }
    expect(pages.filter((p) => p > 0).length).toBeLessThanOrEqual(10)
    expect(pages.filter((p) => p > 0).length).toBeGreaterThan((20 * FRAME) / KILN.patience + 2)
  })
})

describe('asking for time', () => {
  it('once, however many frames go by before there is any', () => {
    const { book } = phone(() => 0, () => 1)
    const request = vi.fn()
    const kiln = new Kiln({ request, now: () => 0 })
    for (let i = 0; i < 20; i++) kiln.tend([book])
    expect(request).toHaveBeenCalledTimes(1)
    request.mock.calls[0][0]({ didTimeout: false, timeRemaining: () => 0 })
    kiln.tend([book])
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('not at all when there is nothing to bake', () => {
    const { frame, book, make, asked } = phone(() => 2, () => 0.1)
    until(() => book.done, () => frame())
    const before = asked()
    for (let i = 0; i < 5; i++) frame()
    frame([])
    frame([make('none', { variants: 0 })])
    expect(asked()).toBe(before)
  })

  it('and if somebody drew the last of them while it waited, it does nothing', () => {
    const { book } = phone(() => 0, () => 1, { variants: 1, frames: 1, levels: 1 })
    const request = vi.fn()
    new Kiln({ request, now: () => 0 }).tend([book])
    book.open()
    expect(book.done).toBe(true)
    expect(() => request.mock.calls[0][0]({ didTimeout: true, timeRemaining: () => 0 })).not.toThrow()
  })
})

describe('what goes in first', () => {
  it('what cannot be lent, then what is on screen now, then the rest', () => {
    const { frame, make, baked } = phone(() => 14, () => 0.9)
    const [fire, spore, blast] = [make('fire', {}), make('spore', {}), make('blast', { variants: 1, frames: 3, once: true })]
    fire.open()
    baked.length = 0
    const books = [fire, spore, blast]
    until(() => blast.done, () => frame(books))
    expect(baked.every((p) => p.startsWith('blast'))).toBe(true)
    baked.length = 0
    for (let i = 0; i < 12; i++) {
      fire.lend(i % 3, 7 - (i % 8), 'front', 0) // on screen in this frame, and not ready: lent
      frame(books)
    }
    expect(baked.length).toBeGreaterThan(5)
    expect(new Set(baked.map((p) => p.split(' ')[0]))).toEqual(new Set(['fire']))
    // Nobody on screen wants one any more.
    baked.length = 0
    until(() => baked.length > 8, () => frame(books))
    expect(baked.some((p) => p.startsWith('spore'))).toBe(true)
  })
})

describe('in the game', () => {
  afterEach(() => vi.unstubAllGlobals())
  const walk = (n: number): void => {
    const w = worldFromRows(walledRoom(12, 12), { seed: 4 })
    trace({ w, focus: [spawnPlayer(w, 0, 5.5, 5.5)], before: () => {}, n }, fakeArt())
  }

  it('it is the browser that says when, and a frame itself bakes nothing', () => {
    const waiting: IdleRequestCallback[] = []
    vi.stubGlobal('requestIdleCallback', (go: IdleRequestCallback) => waiting.push(go))
    const bake = vi.spyOn(ClipBook.prototype, 'bakeNext')
    walk(12)
    expect(bake).not.toHaveBeenCalled()
    expect(waiting).toHaveLength(1)
    waiting[0]({ didTimeout: true, timeRemaining: () => 0 })
    expect(bake).toHaveBeenCalledTimes(1)
    bake.mockRestore()
  })

  it('and a browser that cannot say (Safari) goes on as before, a little a frame', () => {
    expect(typeof requestIdleCallback).toBe('undefined')
    const bake = vi.spyOn(ClipBook.prototype, 'bakeNext')
    walk(6)
    expect(bake.mock.calls.length).toBeGreaterThanOrEqual(6)
    bake.mockRestore()
  })
})

describe('the blast, which is first in', () => {
  it('starts with its smallest, and is still played in order', () => {
    const drawn: number[][] = []
    const book = new ClipBook({ variants: 1, frames: 3, levels: 2, once: true, bake: (_, f, __, level) => (drawn.push([f, level]), new Texture()) })
    while (!book.done) book.bakeNext()
    expect(drawn).toEqual([0, 1, 2].flatMap((f) => [[f, 0], [f, 0], [f, 1], [f, 1]]))
  })
})
