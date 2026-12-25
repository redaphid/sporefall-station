// A spore-drone does not fall over. It argues with the floor for most of a
// second, loses, and lies there with its feelers in the air until somebody
// sweeps up.

import { describe, expect, it } from 'vitest'
import { poseAt, type IsSolid, type OnWall } from './displayBody'
import { CRASH, crashEnd, crashFx, crashFromBlow, simulateCrash, wreckAlpha, type CrashThrow } from './droneCrash'

const open: IsSolid = () => false
/** Solid from column 11 east: the drone at x 9.5 has a tile and a half. */
const eastWall: IsSolid = (tx) => tx >= 11
const shot = (over: Partial<CrashThrow> = {}): CrashThrow => ({ x: 9.5, y: 5.5, dirX: 1, dirY: 0, force: 1, seed: 7, source: 'blow', ...over })

const upsideDown = (rot: number): number => Math.abs(Math.cos(rot) + 1)

describe('the way down', () => {
  it('starts where it was hit, hits the floor 0.8 s later, and ends on its head', () => {
    for (const force of [0, 0.14, 0.5, 1]) {
      const c = simulateCrash(shot({ force }), open)
      expect(c.poses[0]).toEqual({ x: 9.5, y: 5.5, z: 0, rot: 0 })
      expect(c.crash).toBe(24)
      expect(poseAt(c, c.crash).z).toBe(0)
      expect(Math.min(...c.poses.slice(1, c.crash).map((p) => p.z))).toBeGreaterThan(0)
      expect(poseAt(c, c.settle).z).toBe(0)
      expect(upsideDown(poseAt(c, c.settle).rot)).toBeLessThan(0.05)
    }
  })

  it('loses height faster and faster once the lift is gone, and spins faster as it goes', () => {
    const { poses, crash } = simulateCrash(shot(), open)
    const top = poses.findIndex((p) => p.z === Math.max(...poses.map((q) => q.z)))
    expect(top).toBeLessThan(crash / 2)
    for (let k = top + 2; k <= crash; k++) expect(poses[k - 1].z - poses[k].z).toBeGreaterThan(poses[k - 2].z - poses[k - 1].z)
    for (let k = 2; k <= crash; k++) {
      expect(Math.abs(poses[k].rot - poses[k - 1].rot)).toBeGreaterThan(Math.abs(poses[k - 1].rot - poses[k - 2].rot))
    }
  })

  it('winds in: each turn of the spiral is tighter than the last', () => {
    const { poses, crash } = simulateCrash(shot({ force: 0, dirX: 0 }), open)
    const reach = (from: number, to: number): number => Math.max(...poses.slice(from, to).map((p) => Math.hypot(p.x - 9.5, p.y - 5.5)))
    expect(reach(0, crash / 3)).toBeGreaterThan(reach(crash / 3, (2 * crash) / 3))
    expect(reach(crash / 3, (2 * crash) / 3)).toBeGreaterThan(reach(crash - 4, crash))
    expect(reach(0, crash)).toBeGreaterThan(0.25)
  })

  it('comes down away from the shot, further for a harder one, whichever way it came', () => {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2
      const [dirX, dirY] = [Math.cos(a), Math.sin(a)]
      const drift = (force: number): number => {
        const p = simulateCrash(shot({ dirX, dirY, force, seed: i }), open).poses.at(-1)!
        const [dx, dy] = [p.x - 9.5, p.y - 5.5]
        expect(Math.abs(dx * dirY - dy * dirX)).toBeLessThan(1e-9) // straight down the line of fire
        return dx * dirX + dy * dirY
      }
      expect(drift(0.2)).toBeGreaterThan(0.2)
      expect(drift(1)).toBeGreaterThan(drift(0.2) + 0.5)
    }
  })

  it('a drone nobody shoved comes down where it was', () => {
    const p = simulateCrash(shot({ dirX: 0, dirY: 0, force: 0 }), open).poses.at(-1)!
    expect(p.x).toBeCloseTo(9.5)
    expect(p.y).toBeCloseTo(5.5)
  })
})

describe('the walls', () => {
  it('the spiral never puts it in a wall, however hard it was hit into one', () => {
    for (let seed = 0; seed < 40; seed++) {
      const c = simulateCrash(shot({ x: 10.4, seed, dirY: 0.2 }), eastWall)
      for (const p of c.poses) expect(p.x).toBeLessThan(11)
      expect(c.contacts.length).toBeGreaterThan(0)
      expect(c.contacts[0]).toMatchObject({ nx: -1, ny: 0 })
      expect(upsideDown(c.poses.at(-1)!.rot)).toBeLessThan(0.05)
    }
  })

  it('asks the display body what a wall does, once per wall', () => {
    let asked = 0
    const bounce: OnWall = (c, v) => {
      asked++
      return { x: Math.abs(v.x) * c.nx, y: v.y }
    }
    const c = simulateCrash(shot(), eastWall, bounce)
    expect(asked).toBe(1)
    expect(c.poses.at(-1)!.x).toBeLessThan(simulateCrash(shot(), eastWall).poses.at(-1)!.x)
  })

  it('a drone that dies in a one-tile closet, or inside the masonry, falls straight down', () => {
    const closet: IsSolid = (tx, ty) => tx !== 9 || ty !== 5
    for (const p of simulateCrash(shot(), closet).poses) {
      expect(Math.floor(p.x)).toBe(9)
      expect(Math.floor(p.y)).toBe(5)
    }
    for (const p of simulateCrash(shot(), () => true).poses) expect([p.x, p.y]).toEqual([9.5, 5.5])
  })
})

describe('what the event says', () => {
  const at = { x: 9.5, y: 5.5 }

  it('a plink too light to throw a mutant still brings a drone down', () => {
    expect(crashFromBlow(3, { ...at, dir: 16, force: 12 })).toMatchObject({ force: 0.12, source: 'blow' })
    expect(crashFromBlow(3, { ...at, dir: 16, force: 12 }).dirY).toBeCloseTo(1)
  })

  it('a blow with no heading, or a silly one, does not send it to nowhere', () => {
    for (const d of [{ force: 0 }, { force: -4 }, { force: 0, dir: Number.NaN }]) {
      const c = simulateCrash(crashFromBlow(3, { ...at, ...d }), open)
      expect(c.poses.every((p) => Number.isFinite(p.x + p.y + p.z + p.rot))).toBe(true)
      expect(c.poses.at(-1)!.x).toBeCloseTo(9.5)
    }
    expect(crashFromBlow(3, { ...at, dir: 0, force: 9e9 }).force).toBe(1)
  })
})

describe('the smoke, the sparks and the bits', () => {
  const c = simulateCrash(shot(), open)

  it('trails smoke from the moment it is hit, and each puff hangs where the drone was', () => {
    expect(crashFx(c, 0).smoke).toEqual([])
    const early = crashFx(c, 6).smoke
    const late = crashFx(c, 20).smoke
    expect(early.length).toBeGreaterThan(1)
    expect(late.length).toBeGreaterThan(early.length)
    const now = poseAt(c, 20)
    // The oldest puff is left behind the drone, not dragged along with it.
    expect(late[0].x / 32).toBeLessThan(now.x - 0.4)
  })

  it('throws sparks when it lands, not before, and not for long', () => {
    expect(crashFx(c, c.crash - 0.01).sparks).toEqual([])
    expect(crashFx(c, c.crash + 2).sparks.length).toBeGreaterThanOrEqual(8)
    expect(crashFx(c, c.crash + CRASH.sparks.ticks).sparks).toEqual([])
  })

  it('the bits come off at the crash, land, and stay put until the wreck goes', () => {
    expect(crashFx(c, c.crash - 1).bits).toEqual([])
    const rest = crashFx(c, c.settle + 20).bits
    expect(rest.length).toBeGreaterThanOrEqual(4)
    expect(crashFx(c, crashEnd(c) - 1).bits).toEqual(rest)
  })

  it('no bit of it ends up inside a wall', () => {
    for (let seed = 0; seed < 40; seed++) {
      const by = simulateCrash(shot({ x: 10.4, seed }), eastWall)
      for (let t = by.crash; t < by.settle + 30; t++) for (const b of crashFx(by, t).bits) expect(b.x).toBeLessThanOrEqual(11 * 32)
    }
  })

  it('the shadow draws in and darkens as the floor comes up', () => {
    const top = c.poses.findIndex((p) => p.z === Math.max(...c.poses.map((q) => q.z)))
    const high = crashFx(c, top).shadow
    const low = crashFx(c, c.crash).shadow
    expect(low.scale).toBeLessThan(high.scale)
    expect(low.alpha).toBeGreaterThan(high.alpha)
  })

  it('is a function of the clock alone: asked twice, or out of order, it says the same', () => {
    const ask = (): unknown[] => [37.25, 3.5, 24.5, 90].map((t) => crashFx(c, t))
    expect(ask()).toEqual(ask())
    expect(crashFx(simulateCrash(shot(), open), 24.5)).toEqual(crashFx(c, 24.5))
    expect(crashFx(simulateCrash(shot({ seed: 8 }), open), 26)).not.toEqual(crashFx(c, 26))
  })
})

describe('the wreck', () => {
  it('lies there for two to three seconds, solid, then fades out', () => {
    const c = simulateCrash(shot(), open)
    const lies = CRASH.wreck / 30
    expect(lies).toBeGreaterThanOrEqual(2)
    expect(lies).toBeLessThanOrEqual(3)
    expect(wreckAlpha(c, c.settle + CRASH.wreck)).toBe(1)
    expect(wreckAlpha(c, (c.settle + CRASH.wreck + crashEnd(c)) / 2)).toBeCloseTo(0.5)
    expect(wreckAlpha(c, crashEnd(c))).toBe(0)
    expect(poseAt(c, crashEnd(c))).toEqual(poseAt(c, c.settle))
  })
})
