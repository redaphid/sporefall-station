import { describe, expect, it } from 'vitest'
import { MAX_PLAYERS } from '../net/types'
import { DOWNED_COLOR_INT, playerColorInt, SLOT_COLORS } from './playerIdentity'

/**
 * Four medics hold the same eight uniforms up to the light. One of them sees
 * what most people see. The others miss red, or green, or blue, and nobody on
 * the station thought to ask them until the night two gold arrows pointed at
 * two different places.
 *
 * Sight without one kind of cone: Machado, Oliveira & Fernandes (2009), severity
 * 1, on linear light. Distance: OKLab, times 100, so 2 is about the least anyone
 * can tell and 10 is plain at a glance.
 */
type Row = [number, number, number]
const EYES: Record<string, Row[]> = {
  most: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  'no red': [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  'no green': [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  'no blue': [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
}
const by = (m: readonly Row[], v: Row): Row => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]) as Row
const light = (c: number): Row =>
  [16, 8, 0].map((s) => ((c >> s) & 0xff) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Row
const seen = (c: number, eye: string): Row => {
  const l = by(EYES[eye], light(c)).map((v) => Math.min(1, Math.max(0, v))) as Row
  const lms = by([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]], l)
  return by([[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]], lms.map(Math.cbrt) as Row)
}
const apart = (a: number, b: number, eye: string): number => {
  const [p, q] = [seen(a, eye), seen(b, eye)]
  return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
}
const pairs = (n: number): [number, number][] => Array.from({ length: n }, (_, b) => Array.from({ length: b }, (_, a) => [a, b] as [number, number])).flat()

/** What is said in colour and is not a person: the goal's arrow, calm and in its last ten seconds. */
const GOAL = 0xffd76a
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
  // The plainest colour of each, off the art: a ring at your feet has to stand out from it.
  it.each([
    ['weeds', 0x6f7f2c],
    ['wood', 0x7c5d2f],
    ['stone', 0x7a7a72],
    ['black water', 0x2f5a4e],
  ])('%s: nobody is lost in it, whoever is looking', (_, floor) => {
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
