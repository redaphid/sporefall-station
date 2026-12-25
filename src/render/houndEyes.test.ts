import { describe, expect, it } from 'vitest'
import { type DrawnBody, houndEyes } from './houndEyes'

const E = 0
const W = Math.PI
const hound = (id: number, x: number, y: number, facing = W): DrawnBody => ({ id, archetype: 'gloamhound', facing, x, y })
const player = (id: number, x: number, y: number): DrawnBody => ({ id, archetype: 'player', facing: E, x, y })

describe('where a raging hound’s eyes are drawn', () => {
  it('at the end it faces, over the shoulder line, in all eight facings', () => {
    for (let i = 0; i < 8; i++) {
      const facing = (i * Math.PI) / 4
      const eyes = houndEyes(hound(1, 100, 100, facing), [])!
      expect(eyes.y).toBeLessThan(100)
      // Its one picture is mirrored for the west half only: due south and north
      // it is drawn heading right, and its eyes go where its head is.
      expect(Math.sign(eyes.x - 100)).toBe(Math.cos(facing) < -0.01 ? -1 : 1)
    }
  })

  it('mirrors exactly, so the eyes never slide off the head as it turns', () => {
    const [east, west] = [E, W].map((f) => houndEyes(hound(1, 0, 0, f), [])!)
    expect(west).toEqual({ x: -east.x, y: east.y })
  })

  it('go dark behind a nearer packmate or the player, and come back when it steps clear', () => {
    const back = hound(1, 100, 100)
    const { x } = houndEyes(back, [back])!
    for (const near of [hound(2, x, 104), player(2, x, 104)]) {
      expect(houndEyes(back, [back, near])).toBeUndefined()
      expect(houndEyes(back, [back, { ...near, x: x - 40 }])).toBeDefined() // to one side
      expect(houndEyes(back, [back, { ...near, y: 140 }])).toBeDefined() // well below: its head is lower than these eyes
      expect(houndEyes(back, [back, { ...near, y: 92 }])).toBeDefined() // behind it
    }
  })

  it('a pack piled on one spot still shows exactly one pair', () => {
    const pile = [1, 2, 3, 4].map((id) => hound(id, 50, 50))
    expect(pile.filter((h) => houndEyes(h, pile))).toEqual([pile[3]])
    expect([...pile].reverse().filter((h) => houndEyes(h, pile))).toEqual([pile[3]]) // whatever the order
  })

  it('the nearest hound of any pack is never the one left dark', () => {
    for (let seed = 1; seed <= 200; seed++) {
      let n = seed
      const roll = (span: number): number => ((n = (n * 1103515245 + 12345) % 2147483648) / 2147483648) * span
      const pack = Array.from({ length: 8 }, (_, id) => hound(id, roll(90), roll(60), roll(Math.PI * 2)))
      const front = pack.reduce((a, b) => (b.y > a.y ? b : a))
      expect(houndEyes(front, pack)).toBeDefined()
    }
  })
})
