// A courier who knocks once and reports nobody lives here is not to be trusted
// with the post.

import { describe, expect, it } from 'vitest'
import { readBack, WAITS } from './read-back.mjs'

/** A shelf that shows each of `answers` in turn, then the last one for good. */
const shelf = (...answers) => {
  const waits = []
  let reads = 0
  return {
    waits,
    reads: () => reads,
    read: () => answers[Math.min(reads++, answers.length - 1)],
    wait: async (s) => void waits.push(s),
  }
}
const isNew = (v) => v === 'new'

describe('reading back what was just written', () => {
  it('there at once: one read, no waiting', async () => {
    const s = shelf('new')
    expect(await readBack(s.read, isNew, s.wait)).toBe(1)
    expect([s.reads(), s.waits]).toEqual([1, []])
  })

  it('not there yet, then there', async () => {
    const s = shelf(undefined, undefined, 'new')
    expect(await readBack(s.read, isNew, s.wait)).toBe(3)
    expect(s.waits).toEqual([2, 4])
  })

  it('still the old one, then the new', async () => {
    const s = shelf('old', 'new')
    expect(await readBack(s.read, isNew, s.wait)).toBe(2)
  })

  it('there on the very last look', async () => {
    const s = shelf(...WAITS.map(() => undefined), 'new')
    expect(await readBack(s.read, isNew, s.wait)).toBe(WAITS.length + 1)
  })

  it('ADVERSARIAL: never the right bytes is still a failure, and it ends', async () => {
    for (const forever of [undefined, 'old', '']) {
      const s = shelf(forever)
      expect(await readBack(s.read, isNew, s.wait)).toBeUndefined()
      expect([s.reads(), s.waits]).toEqual([WAITS.length + 1, WAITS])
    }
  })

  it('ADVERSARIAL: an empty answer is an answer, not an absence', async () => {
    const s = shelf('')
    expect(await readBack(s.read, (v) => v === '', s.wait)).toBe(1)
  })

  it('waits longer than KV says it may need', () => {
    expect(WAITS.reduce((a, b) => a + b)).toBeGreaterThan(60)
  })
})
