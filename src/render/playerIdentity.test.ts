import { describe, expect, it } from 'vitest'
import { MAX_PLAYERS } from '../net/types'
import { apart, EYES, FLOORS, GOAL, seen } from './eyesTestkit'
import { DOWNED_COLOR_INT, playerColorInt, SLOT_COLORS } from './playerIdentity'

/**
 * Four medics hold the same eight uniforms up to the light. One of them sees
 * what most people see. The others miss red, or green, or blue, and nobody on
 * the station thought to ask them until the night two gold arrows pointed at
 * two different places.
 */
const pairs = (n: number): [number, number][] => Array.from({ length: n }, (_, b) => Array.from({ length: b }, (_, a) => [a, b] as [number, number])).flat()

/** The goal's arrow in its last ten seconds. */
const GOAL_LATE = 0xff6b5e
const YOU = 0xffffff

describe('the ruler', () => {
  it('knows black from white, a colour from itself, and red from green only with the cones for it', () => {
    expect(apart(0, YOU, 'most')).toBeCloseTo(100, 0)
    expect(apart(GOAL, GOAL, 'no red')).toBe(0)
    const [red, green] = [0xc86450, 0x7d8c50]
    expect(apart(red, green, 'most')).toBeGreaterThan(2 * apart(red, green, 'no green'))
  })

  it('would have caught the old list', () => {
    const old = [0x5aa9ff, 0x7fd17f, 0xffd76a, 0xd17fd1]
    expect(apart(old[2], GOAL, 'most')).toBe(0)
    expect(apart(old[1], old[2], 'no red')).toBeLessThan(8)
    expect(apart(old[0], old[3], 'no green')).toBeLessThan(9)
  })
})

describe.each(Object.keys(EYES))('the crew, to somebody who sees %s', (eye) => {
  it('of four: no two are alike', () => {
    for (const [a, b] of pairs(4)) expect(apart(SLOT_COLORS[a], SLOT_COLORS[b], eye), `P${a + 1} and P${b + 1}`).toBeGreaterThan(9)
  })

  it('of eight: still no two', () => {
    for (const [a, b] of pairs(8)) expect(apart(SLOT_COLORS[a], SLOT_COLORS[b], eye), `P${a + 1} and P${b + 1}`).toBeGreaterThan(eye === 'most' ? 9 : 5)
  })

  it.each([
    ['the goal', GOAL, 9],
    ['the goal running out', GOAL_LATE, 7.5],
    ['the fallen', DOWNED_COLOR_INT, 10],
    ['you', YOU, 8],
  ])('nobody passes for %s', (_, colour, least) => {
    for (const [slot, c] of SLOT_COLORS.entries()) expect(apart(c, colour, eye), `P${slot + 1}`).toBeGreaterThan(least)
  })
})

describe('the floor', () => {
  // A ring at your feet has to stand out from it.
  it.each(FLOORS)('%s: nobody is lost in it, whoever is looking', (_, floor) => {
    for (const eye of Object.keys(EYES)) for (const [slot, c] of SLOT_COLORS.entries()) expect(apart(c, floor, eye), `P${slot + 1}, ${eye}`).toBeGreaterThan(13)
  })
})

describe('the list', () => {
  it('has a colour for every seat there is, and none twice', () => {
    expect(new Set(Array.from({ length: MAX_PLAYERS }, (_, slot) => playerColorInt(slot))).size).toBe(MAX_PLAYERS)
  })

  it('is not one lightness: in a grey world the four still make three steps', () => {
    const grey = SLOT_COLORS.slice(0, 4).map((c) => seen(c, 'most')[0] * 100).sort((a, b) => a - b)
    expect(grey[3] - grey[0]).toBeGreaterThan(18)
    expect(grey.slice(1).filter((l, i) => l - grey[i] > 3).length).toBeGreaterThanOrEqual(2)
  })
})
