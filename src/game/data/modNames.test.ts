// "I got Splinter!" "Which one?" There were two. Bram never did find out which of them
// had been so good on floor four.
import { describe, expect, it } from 'vitest'
import { MODS } from './mods'

const cards = Object.values(MODS)
const words = (s: string): string[] => s.toLowerCase().match(/[a-z]+/g) ?? []
/** What a word is there for, without its endings: "Bouncy" is what bounces. */
const same = (a: string, b: string): boolean => a.slice(0, 5) === b.slice(0, 5) && Math.min(a.length, b.length) >= 4
/** What half the pack shoots, so no name is told by it. */
const PLAIN = ['rounds', 'shot', 'shots', 'fire', 'loads']

describe('a card is called by its name across the room', () => {
  it('no two are told apart by a plain word alone', () => {
    for (const a of cards)
      for (const b of cards) {
        if (a.id >= b.id) continue
        const [x, y] = [a, b].map(({ name }) => words(name).filter((w) => !PLAIN.includes(w)))
        expect(x.some((w) => y.some((v) => same(w, v))), `${a.name} and ${b.name}`).toBe(false)
      }
  })

  it('and every one has a picture of its own', () => {
    expect(new Set(cards.map((m) => m.icon)).size).toBe(cards.length)
  })
})
