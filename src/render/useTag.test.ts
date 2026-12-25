// Where the Use tag hangs. The phone here is a short one held sideways, 740 by
// 360, with a thumb on the Use button and the mission chip overhead: the tag has
// to find the gap that is left, and still touch the thing it names.

import { describe, expect, it } from 'vitest'
import type { Box } from '../ui/locatorModel'
import { TAG_MARGIN, tagScale, tagSize, tagSpot, type Side } from './useTag'

const PHONE = { w: 740, h: 360 }
const TILE = 32
const OPEN = tagSize('Open', undefined)
const LONG = tagSize('Needs power cut', undefined)

/** The action cluster of input/touch.ts, and the thumb that comes with it. */
const THUMB: Box = { left: 592, top: 140, right: 740, bottom: 360 }
const CHIP: Box = { left: 230, top: 8, right: 510, bottom: 44 }
const VITALS: Box = { left: 8, top: 8, right: 200, bottom: 70 }
const HOTBAR: Box = { left: 240, top: 316, right: 500, bottom: 352 }
const TOAST: Box = { left: 260, top: 288, right: 480, bottom: 310 }
const HUD = [THUMB, CHIP, VITALS, HOTBAR, TOAST]

const place = (at: { x: number; y: number }, size = OPEN, taken: readonly Box[] = HUD, prefer: Side = 'above', was?: Side) =>
  tagSpot({ at, tile: TILE, size, prefer, was, screen: PHONE, taken })

const boxOf = (s: { x: number; y: number }, size: { w: number; h: number }): Box => ({ left: s.x, top: s.y, right: s.x + size.w, bottom: s.y + size.h })
const meets = (a: Box, b: Box): boolean => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

describe('the tag on a short phone', () => {
  it('hangs above the thing in open floor, centred, just clear of it', () => {
    const s = place({ x: 370, y: 180 })!
    expect(s.side).toBe('above')
    expect(s.x + OPEN.w / 2).toBeCloseTo(370)
    expect(s.y + OPEN.h).toBeLessThan(180 - TILE / 2)
    expect(s.y + OPEN.h).toBeGreaterThan(180 - TILE * 1.4)
  })

  it.each([
    ['the left edge', 4, 200],
    ['the right edge', 736, 100],
    ['the top edge', 560, 6],
    ['the bottom edge', 150, 354],
    ['the top left, under the vitals', 100, 60],
    ['the top middle, under the mission chip', 370, 40],
    ['the bottom middle, by the hotbar', 370, 300],
    ['the bottom right, beside the thumb', 584, 250],
    ['the far bottom left', 3, 357],
  ])('at %s it stays whole, clear of the HUD and the thumb, and next to its thing', (_name, x, y) => {
    for (const size of [OPEN, LONG, tagSize('Take 10 scrip', 'E')]) {
      for (const prefer of ['above', 'below'] as const) {
        const s = place({ x, y }, size, HUD, prefer)!
        const box = boxOf(s, size)
        expect(box.left).toBeGreaterThanOrEqual(TAG_MARGIN)
        expect(box.top).toBeGreaterThanOrEqual(TAG_MARGIN)
        expect(box.right).toBeLessThanOrEqual(PHONE.w - TAG_MARGIN)
        expect(box.bottom).toBeLessThanOrEqual(PHONE.h - TAG_MARGIN)
        for (const h of HUD) expect(meets(box, h), `${JSON.stringify(box)} over ${JSON.stringify(h)}`).toBe(false)
        const gapX = Math.max(box.left - x, x - box.right, 0)
        const gapY = Math.max(box.top - y, y - box.bottom, 0)
        expect(Math.max(gapX, gapY)).toBeLessThan(TILE * 2)
      }
    }
  })

  it('from every spot on the glass where the thing itself can be seen, it finds room', () => {
    const standing = HUD.filter((h) => h !== TOAST) // a toast is gone in a moment
    const lost: string[] = []
    for (let x = 0; x <= PHONE.w; x += 10) {
      // The last strip holds a slot, between hotbar and thumb, narrower than the tag.
      for (let y = 0; y <= PHONE.h - 30; y += 10) {
        const thing: Box = { left: x - 12, top: y - 12, right: x + 12, bottom: y + 12 }
        if (standing.some((h) => meets(thing, h))) continue
        const box = boxOf(place({ x, y }, LONG, standing)!, LONG)
        if (standing.some((h) => meets(box, h))) lost.push(`${x},${y}`)
      }
    }
    expect(lost).toEqual([])
  })

  it('has nothing to point at once the thing is off the screen', () => {
    for (const at of [{ x: -20, y: 100 }, { x: 770, y: 100 }, { x: 300, y: -9 }, { x: 300, y: 380 }, { x: NaN, y: 1 }]) expect(place(at)).toBeUndefined()
  })

  it('keeps to the side it is on while the camera drifts across the line', () => {
    const under = place({ x: 370, y: CHIP.bottom + 20 })!
    expect(under.side).not.toBe('above')
    // Room above has just opened up: not worth a jump.
    const y = CHIP.bottom + TILE + OPEN.h + 4
    expect(place({ x: 370, y })!.side).toBe('above')
    expect(place({ x: 370, y }, OPEN, HUD, 'above', under.side)!.side).toBe(under.side)
    // Plenty of room, now that the camera has come to rest: go home.
    expect(place({ x: 370, y: y + 20 }, OPEN, HUD, 'above', under.side)!.side).toBe('above')
    // Its own side is taken: move.
    expect(place({ x: 370, y: 270 }, OPEN, HUD, 'above', 'below')!.side).toBe('above')
  })

  it('a HUD that covers everything still gets a tag on the glass, never a crash', () => {
    const wall: Box = { left: 0, top: 0, right: 740, bottom: 360 }
    const s = place({ x: 370, y: 180 }, OPEN, [wall])!
    expect(s.side).toBe('above')
    const junk: Box = { left: NaN, top: 0, right: 1, bottom: 1 }
    expect(place({ x: 370, y: 180 }, OPEN, [junk])).toEqual(place({ x: 370, y: 180 }, OPEN, []))
  })
})

describe('the size of the print', () => {
  it('never drops under full size when the camera pulls back, and never shouts when it closes in', () => {
    for (const zoom of [0.5, 0.75, 1]) expect(tagScale(zoom)).toBe(1)
    expect(tagScale(1.25)).toBe(1.25)
    for (const zoom of [1.5, 2, 4]) expect(tagScale(zoom)).toBe(1.5)
  })

  it('makes room for a key, however long its name', () => {
    expect(tagSize('Open', 'E').w).toBeGreaterThan(tagSize('Open', undefined).w)
    expect(tagSize('Open', 'Button 17').w).toBeGreaterThan(tagSize('Open', 'E').w)
    expect(tagSize('Open', 'E').h).toBe(tagSize('Open', undefined).h)
  })
})
