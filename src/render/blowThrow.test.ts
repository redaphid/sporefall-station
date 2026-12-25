// What a death event tells the body to do, as a pure function: two whole
// numbers in, a throw out. And what it must do when the numbers are missing,
// or have been through a bad radio.

import { describe, expect, it } from 'vitest'
import { BLOW_DIRS } from '../game/systems/deathBlow'
import { tellsBlow, throwFromBlow, type DeathReport } from './blowThrow'
import { deriveThrow, poseAt, simulateBody, TUMBLE } from './displayBody'

const report = (over: Partial<DeathReport> = {}): DeathReport & { force: number } => ({ x: 10.5, y: 8.5, dir: 0, force: 60, ...over }) as DeathReport & { force: number }

describe('tellsBlow', () => {
  it('trusts a whole report, and one that says nobody shoved the body', () => {
    expect(tellsBlow(report())).toBe(true)
    expect(tellsBlow({ x: 1, y: 1, force: 0 })).toBe(true)
  })

  it.each([
    ['an old event', { dir: undefined, force: undefined }],
    ['a force with no way to go', { dir: undefined }],
    ['a way with no force', { force: undefined }],
    ['NaN force', { force: Number.NaN }],
    ['NaN dir', { dir: Number.NaN }],
    ['what JSON makes of NaN', { dir: null as never, force: null as never }],
    ['words', { dir: 'east' as never, force: 'lots' as never }],
    ['endless force', { force: Infinity }],
  ])('leaves %s to the renderer', (_name, over) => {
    expect(tellsBlow(report(over))).toBe(false)
  })
})

describe('throwFromBlow', () => {
  it('turns the heading into a unit vector, all the way round', () => {
    for (let dir = 0; dir < BLOW_DIRS; dir++) {
      const th = throwFromBlow(3, report({ dir }))!
      expect(Math.hypot(th.dirX, th.dirY)).toBeCloseTo(1, 12)
      expect(Math.atan2(th.dirY, th.dirX)).toBeCloseTo(Math.atan2(Math.sin((dir / BLOW_DIRS) * 2 * Math.PI), Math.cos((dir / BLOW_DIRS) * 2 * Math.PI)), 12)
    }
  })

  it('a plink topples, and the threshold is the one the worked-out throw uses', () => {
    const at = TUMBLE.threshold * 100
    expect(throwFromBlow(3, report({ force: 0, dir: undefined }))).toBeUndefined()
    expect(throwFromBlow(3, report({ force: at - 1 }))).toBeUndefined()
    expect(throwFromBlow(3, report({ force: at }))!.force).toBeCloseTo(0.25, 12)
    expect(throwFromBlow(3, report({ force: 100 }))!.force).toBe(1)
  })

  it('a host with delusions of grandeur cannot throw a body off the map', () => {
    const th = throwFromBlow(3, report({ force: 1e12, dir: 1e9 }))!
    expect(th.force).toBe(1)
    const far = simulateBody(th, () => false)
    const end = poseAt(far, 1e9)
    expect(Math.hypot(end.x - 10.5, end.y - 8.5)).toBeLessThan(4)
    expect(throwFromBlow(3, report({ force: -4 }))).toBeUndefined()
  })

  it('is the very throw the renderer would have worked out, had it seen everything', () => {
    const told = throwFromBlow(7, report({ force: 50, dir: BLOW_DIRS / 4 }))!
    const worked = deriveThrow({
      id: 7,
      x: 10.5,
      y: 8.5,
      facing: 0,
      maxHp: 28,
      killDamage: 14,
      explosions: [],
      projectiles: [{ x: 10.5, y: 6, vx: 0, vy: 14, ticksBefore: 4, ownerId: 1 }],
      hostiles: [],
    })!
    expect({ ...told, source: 0 }).toEqual({ ...worked, source: 0 })
  })
})
