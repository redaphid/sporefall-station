// THE HOLSTER, the poses: a twirl with the grip on the finger, then the hip.

import { describe, expect, it } from 'vitest'
import { facingDir } from './anim'
import { HOLSTER_TICKS, holsterPose, stowShift, tuckIn, TWIRL_TICKS, turned, UNHOLSTER_TICKS, unholsterPose, type StowPose } from './holster'
import { heldPose, RING } from './weaponPose'

const FACINGS = RING.map((name, i) => {
  const { dir, flip } = facingDir((i * Math.PI) / 4)
  return { name, flip, low: heldPose({ dir, flip, ranged: true, aiming: false }) }
})
const UP = RING.indexOf('n')
const DOWN = RING.indexOf('s')
const apart = (a: number, b: number): number => Math.min((a - b + 8) % 8, (b - a + 8) % 8)

/** The way the drawing really points on screen, from its art, mirror and turns. */
const points = (p: StowPose): number => {
  const [x, y] = p.view === 'e' ? [1, 0] : [1, 1]
  const [tx, ty] = turned(p.mirror ? -x : x, y, p.turns)
  return RING.indexOf(facingName(Math.atan2(ty, tx)))
}
const facingName = (a: number): (typeof RING)[number] => RING[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8]

describe('put away', () => {
  for (const { name, flip, low } of FACINGS) {
    it(`facing ${name}: one whirl, muzzle up and over, down to the floor, then behind the hip`, () => {
      const poses = Array.from({ length: HOLSTER_TICKS }, (_, t) => holsterPose(low, flip, t)!)
      expect(poses.every(Boolean)).toBe(true)
      expect(holsterPose(low, flip, HOLSTER_TICKS)).toBeUndefined()
      const twirl = poses.slice(0, TWIRL_TICKS)
      // An eighth of a turn a tick, never a jump, from where the hand held it.
      let last = low.sector
      for (const p of twirl) {
        expect(apart(p.sector, last)).toBeLessThanOrEqual(1)
        last = p.sector
      }
      expect(twirl.map((p) => p.sector)).toContain(UP)
      expect(twirl.at(-1)!.sector).toBe(DOWN)
      // The slide: muzzle down all the way, ending out of sight behind the body.
      const tuck = poses.slice(TWIRL_TICKS)
      for (const p of tuck) expect(p.sector).toBe(DOWN)
      expect(tuck.map((p) => p.tuck)).toEqual([...tuck.map((p) => p.tuck)].sort((a, b) => a - b))
      expect(tuck.at(-1)!.behind).toBe(true)
      for (const p of twirl) expect(p.behind).toBe(low.behind)
    })
  }

  it('the drawing points where the pose says: quarter turns of two drawings reach all eight ways', () => {
    for (const { name, flip, low } of FACINGS) {
      for (let t = 0; t < HOLSTER_TICKS; t++) {
        const p = holsterPose(low, flip, t)!
        expect([0, 1, 2, 3]).toContain(p.turns)
        expect(RING[points(p)], `${name} tick ${t}`).toBe(RING[p.sector])
      }
    }
  })

  it('the grip pixel stays on the finger through every quarter turn, mirrored or not', () => {
    for (const mirror of [false, true]) {
      for (const turns of [0, 1, 2, 3]) {
        const pose = { turns, mirror, tuck: 0 } as StowPose
        const [sx, sy] = stowShift(pose)
        const grip = mirror ? -0.5 : 0.5
        const [x, y] = turned(grip, 0.5, turns)
        expect([x + sx, y + sy]).toEqual([grip, 0.5])
      }
    }
  })
})

describe('the slide behind the hip', () => {
  const last = holsterPose(FACINGS[0].low, false, HOLSTER_TICKS - 1)!

  it('from the side it ends in the middle of the body, from anywhere else behind the near leg, not between the two', () => {
    for (const at of [-14, -9.5, -4, 4, 9.5, 14]) {
      expect(at - tuckIn('e', at)).toBe(0)
      for (const dir of ['s', 'se', 'ne', 'n'] as const) expect(at - tuckIn(dir, at)).toBe(3 * Math.sign(at))
    }
  })

  it('a barrel already behind the leg goes straight down', () => {
    for (const at of [-3, -1, 0, 2, 3]) expect(tuckIn('s', at)).toBe(0)
  })

  it('moves by whole art pixels at either art size, and twice as many of them on the finer one', () => {
    for (let t = TWIRL_TICKS; t < HOLSTER_TICKS; t++) {
      const pose = holsterPose(FACINGS[2].low, false, t)!
      for (const at of [7, 9.5, 12]) for (const v of stowShift(pose, tuckIn('s', at), 2)) expect(Number.isInteger(v)).toBe(true)
    }
    const [home] = stowShift({ ...last, tuck: 0 })
    expect(stowShift(last, 6, 1)[0] - home).toBe(-6)
    expect(stowShift(last, 6, 2)[0] - home).toBe(-12)
  })
})

describe('pulled', () => {
  it('comes up from the hip without the flourish and is in the hand in 3 ticks', () => {
    for (const { flip, low } of FACINGS) {
      expect(unholsterPose(low, flip, 0)?.sector).toBe(DOWN)
      expect(unholsterPose(low, flip, UNHOLSTER_TICKS - 1)).toBeUndefined()
    }
  })

  it('a weapon that needs no draw (a shot, a run just begun) is simply in the hand', () => {
    expect(unholsterPose(FACINGS[0].low, false, Infinity)).toBeUndefined()
  })
})
