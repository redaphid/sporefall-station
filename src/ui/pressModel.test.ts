import { describe, expect, it } from 'vitest'
import { createPressTracker, LONG_PRESS_MS, PRESS_SLOP_PX } from './pressModel'

describe('pressModel — tap vs long-press discrimination', () => {
  it('clean quick release is a tap', () => {
    const p = createPressTracker()
    p.down(1, 100, 100, 1000)
    expect(p.up(1, 1000 + LONG_PRESS_MS - 1)).toBe('tap')
  })

  it('clean hold to the threshold fires longpress via poll, exactly once', () => {
    const p = createPressTracker()
    p.down(1, 100, 100, 0)
    expect(p.poll(LONG_PRESS_MS - 1)).toBeNull()
    expect(p.poll(LONG_PRESS_MS)).toBe('longpress')
    expect(p.poll(LONG_PRESS_MS + 100)).toBeNull() // fired once
    expect(p.up(1, LONG_PRESS_MS + 200)).toBeNull() // release after fire emits nothing more
  })

  it('exact-boundary release is deterministic: elapsed >= threshold is longpress, < is tap', () => {
    const a = createPressTracker()
    a.down(1, 0, 0, 0)
    expect(a.up(1, LONG_PRESS_MS)).toBe('longpress') // late timer: up() still classifies
    const b = createPressTracker()
    b.down(1, 0, 0, 0)
    expect(b.up(1, LONG_PRESS_MS - 0.001)).toBe('tap')
  })

  it('drift past the slop cancels — the press became a stick and never inspects', () => {
    const p = createPressTracker()
    p.down(1, 100, 100, 0)
    p.move(1, 100 + PRESS_SLOP_PX, 100) // exactly at slop → dead (>= rule)
    expect(p.poll(LONG_PRESS_MS)).toBeNull()
    expect(p.up(1, 50)).toBeNull()
  })

  it('sub-slop wiggle stays clean', () => {
    const p = createPressTracker()
    p.down(1, 100, 100, 0)
    p.move(1, 100 + PRESS_SLOP_PX - 1, 100)
    p.move(1, 100, 100 - PRESS_SLOP_PX + 1)
    expect(p.up(1, 100)).toBe('tap')
  })

  it('drift is measured from the ORIGIN, not step to step (slow creep still cancels)', () => {
    const p = createPressTracker()
    p.down(1, 0, 0, 0)
    for (let i = 1; i <= PRESS_SLOP_PX; i++) p.move(1, i, 0) // 1px steps
    expect(p.up(1, 50)).toBeNull()
  })

  it('a second finger disqualifies both presses (pinch/twin-stick forming)', () => {
    const p = createPressTracker()
    p.down(1, 100, 100, 0)
    p.down(2, 140, 100, 10)
    expect(p.poll(LONG_PRESS_MS + 10)).toBeNull()
    expect(p.up(1, 50)).toBeNull()
    expect(p.up(2, 60)).toBeNull()
  })

  it('tap-while-moving works: a new finger beside an ESTABLISHED stick is neutral', () => {
    const p = createPressTracker()
    p.down(1, 0, 0, 0)
    p.move(1, 60, 0) // left thumb is now the established move stick
    p.down(2, 300, 100, 100) // right thumb taps an NPC mid-run
    expect(p.up(2, 150)).toBe('tap')
    expect(p.up(1, 500)).toBeNull() // the stick press itself never inspects
  })

  it('at most one clean press exists: a third finger beside a clean one kills both, later solo presses recover', () => {
    const q = createPressTracker()
    q.down(1, 0, 0, 0)
    q.down(2, 50, 0, 5) // twin fresh plant — both dead
    q.up(1, 10)
    q.down(3, 80, 0, 20) // only DEAD finger 2 remains → 3 starts clean
    expect(q.up(3, 30)).toBe('tap')
    q.up(2, 40)
    q.down(4, 10, 10, 50) // all lifted → fresh solo press
    expect(q.up(4, 60)).toBe('tap')
  })

  it('cancel() (pinch consumed the touch) kills the press', () => {
    const p = createPressTracker()
    p.down(1, 100, 100, 0)
    p.cancel(1)
    expect(p.poll(LONG_PRESS_MS)).toBeNull()
    expect(p.up(1, 10)).toBeNull()
  })

  it('cancel of an unknown id is a no-op', () => {
    const p = createPressTracker()
    p.down(1, 100, 100, 0)
    p.cancel(99)
    expect(p.up(1, 10)).toBe('tap')
  })

  it('moves/ups from other pointer ids never affect the live press', () => {
    const p = createPressTracker()
    p.down(1, 100, 100, 0)
    p.move(99, 500, 500)
    expect(p.up(99, 10)).toBeNull()
    expect(p.up(1, 20)).toBe('tap')
  })

  it('origin() reports where the press started, for picking under the finger', () => {
    const p = createPressTracker()
    expect(p.origin()).toBeUndefined()
    p.down(1, 123, 456, 0)
    expect(p.origin()).toEqual({ x: 123, y: 456 })
    p.up(1, 10)
    expect(p.origin()).toBeUndefined()
  })

  describe('a thumb that only rested', () => {
    /** Down at a hundred, a hundred, and held until its card is up. */
    const rested = () => {
      const p = createPressTracker()
      p.down(1, 100, 100, 0)
      expect(p.poll(LONG_PRESS_MS)).toBe('longpress')
      return p
    }

    it('takes its question back when it goes on as a stick, and says so once', () => {
      const p = rested()
      expect(p.move(1, 100 + PRESS_SLOP_PX - 1, 100)).toBe(false)
      expect(p.move(1, 100 + PRESS_SLOP_PX, 100)).toBe(true)
      expect([p.move(1, 200, 100), p.move(1, 100, 100), p.move(1, 200, 100)]).toEqual([false, false, false])
      expect(p.up(1, 900)).toBeNull()
    })

    it('also after the other thumb has come down beside it', () => {
      const p = rested()
      p.down(2, 600, 300, 500)
      expect(p.move(2, 640, 300)).toBe(false) // this one never asked
      expect(p.move(1, 60, 100)).toBe(true)
    })

    it('leaves alone what another finger has asked about since', () => {
      for (const held of [50, LONG_PRESS_MS]) {
        const p = rested()
        p.down(2, 600, 300, 500) // beside it: neither tap nor card
        p.up(2, 550)
        p.down(3, 600, 300, 600)
        if (held < LONG_PRESS_MS) expect(p.up(3, 600 + held)).toBe('tap')
        else expect(p.poll(600 + held)).toBe('longpress')
        expect(p.move(1, 200, 100), `after a press of ${held} ms`).toBe(false)
      }
    })

    it('has nothing to take back when it never asked, was claimed, or has gone', () => {
      const walked = createPressTracker()
      walked.down(1, 100, 100, 0)
      expect(walked.move(1, 200, 100)).toBe(false)
      expect(walked.poll(LONG_PRESS_MS)).toBeNull()

      const lifted = rested()
      lifted.up(1, 500)
      expect(lifted.move(1, 200, 100)).toBe(false)

      const claimed = rested()
      claimed.cancel(1)
      expect(claimed.move(1, 200, 100)).toBe(false)
      expect(claimed.move(9, 500, 500)).toBe(false)
    })
  })

  it('tracker is reusable after each gesture', () => {
    const p = createPressTracker()
    p.down(1, 0, 0, 0)
    expect(p.up(1, 10)).toBe('tap')
    p.down(1, 0, 0, 100)
    p.move(1, 100, 100)
    expect(p.up(1, 110)).toBeNull()
    p.down(1, 0, 0, 200)
    expect(p.poll(200 + LONG_PRESS_MS)).toBe('longpress')
    expect(p.up(1, 200 + LONG_PRESS_MS + 1)).toBeNull()
  })
})
