// "P2 · Sealed, and its keycard is gone." It said so right across P2's health, just when
// P2 wanted to know how much of it there was.
import { describe, expect, it } from 'vitest'
import { meets, type Box } from './locatorModel'
import { APART, gapIn, MARGIN, middleIn, NARROWEST, upBy } from './toastSpot'

const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom })
/** The smallest phone, and the plates as they were measured on it. */
const W = 568
const WORDS = box(109, 232, 459, 276)
const PLATE = box(388, 256, 556, 308)
const FULL = box(388, 216, 556, 308)
const FEET = 176

describe('up, out of the way', () => {
  it('nothing there: not a pixel', () => {
    expect(upBy(WORDS, [], FEET)).toBe(0)
    expect(upBy(WORDS, [box(459, 200, 560, 300)], FEET), 'touching is not lying on').toBe(0)
    expect(upBy(WORDS, [box(0, 276, 568, 320)], FEET)).toBe(0)
  })

  it('a plate under one end: up until they are clear of it', () => {
    expect(upBy(WORDS, [PLATE], FEET)).toBe(WORDS.bottom - (PLATE.top - APART))
  })

  it('clear of the first and on to the next: up again, and past what it never touched', () => {
    const second = box(12, 200, 180, 212)
    const up = upBy(WORDS, [PLATE, second], 100)!
    const at = box(WORDS.left, WORDS.top - up, WORDS.right, WORDS.bottom - up)
    expect([PLATE, second].filter((t) => meets(t, at))).toEqual([])
    expect(at.bottom).toBe(second.top - APART)
    expect(upBy(WORDS, [second, PLATE], 100), 'whoever is named first').toBe(up)
  })

  it('never onto the feet of whoever plays, and the last px still counts', () => {
    expect(upBy(WORDS, [FULL], FEET)).toBeUndefined()
    const just = FULL.top - APART - (WORDS.bottom - WORDS.top)
    expect(upBy(WORDS, [FULL], just)).toBe(WORDS.bottom - (FULL.top - APART))
    expect(upBy(WORDS, [FULL], just + 1)).toBeUndefined()
  })

  it('a glass full of plates: it gives up, it does not go round for ever', () => {
    const wall = Array.from({ length: 40 }, (_, i) => box(0, i * 8, W, i * 8 + 8))
    expect(upBy(WORDS, wall, FEET)).toBeUndefined()
    expect(upBy(WORDS, wall, -Infinity), 'not even with all the sky to go to').toBe(WORDS.bottom + APART)
  })
})

describe('beside it', () => {
  it('nobody there: from edge to edge', () => {
    expect(gapIn(W, 200, 276, [])).toEqual({ left: MARGIN, right: W - MARGIN })
    expect(gapIn(W, 200, 276, [box(100, 0, 200, 200), box(100, 276, 200, 320)]), 'over and under the band do not count').toEqual({ left: MARGIN, right: W - MARGIN })
  })

  it('left of player two’s', () => {
    expect(gapIn(W, 200, 276, [FULL])).toEqual({ left: MARGIN, right: FULL.left - APART })
  })

  it('between two, whoever is named first; two that overlap are one', () => {
    const [a, b, c] = [box(12, 220, 180, 300), box(150, 220, 200, 300), box(600, 220, 768, 300)]
    for (const all of [[a, b, c], [c, b, a], [b, c, a]]) expect(gapIn(780, 200, 276, all)).toEqual({ left: 200 + APART, right: 600 - APART })
    // A small one that lies inside a big one does not open a gap in it.
    expect(gapIn(780, 200, 276, [box(12, 220, 400, 300), box(40, 220, 60, 300)])).toEqual({ left: 400 + APART, right: 780 - MARGIN })
  })

  it('one that reaches over the edge of the glass, or stands off it', () => {
    expect(gapIn(W, 200, 276, [box(-50, 220, 100, 300), box(560, 220, 700, 300)])).toEqual({ left: 100 + APART, right: 560 - APART })
    expect(gapIn(W, 200, 276, [box(900, 220, 1000, 300)])).toEqual({ left: MARGIN, right: W - MARGIN })
  })

  it('too narrow for a sentence is no room', () => {
    const plates = (gap: number): Box[] => [box(0, 220, 100, 300), box(100 + gap + 2 * APART, 220, W, 300)]
    expect(gapIn(W, 200, 276, plates(NARROWEST))).toEqual({ left: 100 + APART, right: 100 + APART + NARROWEST })
    expect(gapIn(W, 200, 276, plates(NARROWEST - 1))).toBeUndefined()
    expect(gapIn(W, 200, 276, [box(0, 0, W, 320)])).toBeUndefined()
  })

  it('stays as near the middle as it can', () => {
    const gap = { left: 12, right: 382 }
    expect(middleIn(gap, 350, W)).toBe(382 - 175)
    expect(middleIn(gap, 100, W)).toBe(W / 2)
    expect(middleIn({ left: 186, right: 556 }, 350, W)).toBe(186 + 175)
  })
})
