// @vitest-environment happy-dom
//
// Ada was on it on the bus, Bram in bed, and at breakfast they had words about the
// second door on the left. It was the same door.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity } from '../game/entity'
import { startRun } from '../game/runStart'
import { serializeWorld } from '../game/serialize'
import { createDepthLog } from './deepest'
import { bestOn, dayOf, dayOfSeed, dayWords, keepBest, seedOfDay, stationWords, todayLine, withToday } from './today'

const KEY = 'sporefall.today'
const at = (s: string): number => Date.parse(s)
const NOON = at('2026-12-29T12:00:00Z')
beforeEach(() => localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('one station a day', () => {
  it('stays the station it was on the day this was written, on every phone and in every build', () => {
    expect(['2026-12-29', '2026-12-30', '2027-01-01', '2028-02-29'].map(seedOfDay)).toEqual([536471637, 1562126217, 3644640538, 2910641506])
  })

  it('a year of them: no two alike, and none a seed that is no seed', () => {
    const seeds = Array.from({ length: 366 }, (_, i) => seedOfDay(dayOf(NOON + i * 86_400_000)))
    expect(new Set(seeds).size).toBe(366)
    for (const s of seeds) expect(Number.isInteger(s) && s >= 0 && s < 2 ** 32).toBe(true)
  })

  it('two phones, one world, down to the last crate', () => {
    const [a, b] = [0, 1].map(() => JSON.stringify(serializeWorld(startRun(seedOfDay('2026-12-29'), 'normal').world)))
    expect(a).toBe(b)
    expect(JSON.stringify(serializeWorld(startRun(seedOfDay('2026-12-30'), 'normal').world))).not.toBe(a)
  })

  it('turns at midnight at Greenwich, wherever the phone is', () => {
    expect(dayOf(at('2026-12-29T23:59:59.999Z'))).toBe('2026-12-29')
    expect(dayOf(at('2026-12-30T00:00:00Z'))).toBe('2026-12-30')
    expect(dayOf(at('2026-12-29T23:30:00-08:00'))).toBe('2026-12-30')
  })

  it('knows its own by the seed: from the hour before to a week after, and no other run', () => {
    const seed = seedOfDay('2026-12-29')
    for (const now of ['2026-12-28T23:50:00Z', '2026-12-29T00:00:00Z', '2026-12-30T00:01:00Z', '2027-01-05T23:00:00Z']) expect(dayOfSeed(seed, at(now)), now).toBe('2026-12-29')
    expect(dayOfSeed(seed, at('2027-01-20T00:00:00Z'))).toBeUndefined()
    for (const other of [0, 1, seed + 1, 0xffffffff]) expect(dayOfSeed(other, NOON)).toBeUndefined()
  })

  it('says what it is', () => {
    expect([dayWords('2026-12-29'), dayWords('2027-01-01')]).toEqual(['29 December', '1 January'])
    expect([stationWords('2026-12-29', NOON), stationWords('2026-12-28', NOON)]).toEqual(["today's station", "28 December's station"])
  })
})

describe('the best floor on it', () => {
  it('is kept for the day, and gone with it', () => {
    expect(todayLine('2026-12-29')).toBe('29 December. One map for everybody')
    keepBest('2026-12-29', 3, NOON)
    expect(todayLine('2026-12-29')).toBe('29 December. Your best: floor 3')
    keepBest('2026-12-29', 2, NOON) // another tab, a worse try
    expect(bestOn('2026-12-29')).toBe(3)
    expect(todayLine('2026-12-30')).toBe('30 December. One map for everybody')
    expect(localStorage.length).toBe(1)
  })

  it('yesterday played on past midnight does not wipe the new day', () => {
    const later = at('2026-12-30T00:30:00Z')
    keepBest('2026-12-29', 4, later)
    expect(bestOn('2026-12-29')).toBe(4)
    keepBest('2026-12-30', 1, later)
    keepBest('2026-12-29', 9, later)
    expect([bestOn('2026-12-30'), bestOn('2026-12-29')]).toEqual([1, 0])
  })

  it('a phone that thought it was 2031 and then knew better starts again', () => {
    keepBest('2031-05-05', 8, at('2031-05-05T12:00:00Z'))
    expect(bestOn('2026-12-29')).toBe(0)
    keepBest('2026-12-29', 1, NOON)
    expect(bestOn('2026-12-29')).toBe(1)
  })

  it.each(['{', 'null', '6', '[]', '{"v":2,"day":"2026-12-29","floor":5}', '{"v":1,"day":"2026-12-29","floor":"5"}', '{"v":1,"day":"2026-12-29","floor":1.5}', '{"v":1,"day":"2026-12-29","floor":-1}', '{"v":1,"day":"2026-12-29","floor":1000}', '{"v":1,"floor":5}'])('a note that says %s says nothing', (raw) => {
    localStorage.setItem(KEY, raw)
    expect(bestOn('2026-12-29')).toBe(0)
    keepBest('2026-12-29', 2, NOON)
    expect(bestOn('2026-12-29')).toBe(2)
  })

  it('nowhere to keep it: nothing breaks, and nothing false is said', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new DOMException('no', 'QuotaExceededError') }, removeItem: () => {}, key: () => null, length: 0 })
    expect(() => keepBest('2026-12-29', 5, NOON)).not.toThrow()
    expect(todayLine('2026-12-29')).toBe('29 December. One map for everybody')
  })
})

/** A lift, whoever rides in it, and the clock over the door. */
const lift = () => {
  const phone = { seed: seedOfDay('2026-12-29'), now: NOON }
  const deepest: number[] = []
  const log = withToday(createDepthLog(2, (f) => deepest.push(f)), () => phone.seed, () => phone.now)
  const go = (floor: number, over: Partial<RenderView> = {}): void => log.see({ runEpoch: 1, floor, self: makeEntity('player', 'player', 1, 1), mode: 'normal', ...over })
  return { phone, deepest, log, go }
}

describe('while they are on it', () => {
  it('the first floor says so, the rest is as in any run, and the end says how far', () => {
    const r = lift()
    r.go(1)
    expect(r.log.nameOf(1)).toBe("FLOOR 1 — TODAY'S STATION")
    r.go(2)
    expect(r.log.nameOf(2)).toBe('FLOOR 2')
    r.go(3)
    expect(r.log.nameOf(3)).toBe('FLOOR 3 — DEEPEST YET')
    expect(r.log.epitaph(3)).toBe("today's station, your best: floor 3")
    expect([r.deepest, bestOn('2026-12-29')]).toEqual([[3], 3]) // and it counts as any run does
  })

  it('a second try, not so far down: the best of the day stands', () => {
    const r = lift()
    r.go(3)
    r.go(1, { runEpoch: 2 })
    expect(r.log.epitaph(1)).toBe("today's station, your best: floor 3")
  })

  it('midnight in the middle of it: the floors still count for the day it is of', () => {
    const r = lift()
    r.go(1)
    r.phone.now = at('2026-12-30T00:10:00Z')
    r.go(2)
    expect(bestOn('2026-12-29')).toBe(2)
    expect(r.log.epitaph(2)).toBe("29 December's station, your best: floor 2")
    r.go(1, { runEpoch: 2 }) // Run it back: the same map again
    expect(r.log.nameOf(1)).toBe("FLOOR 1 — 29 DECEMBER'S STATION")
  })

  it('New Seed leaves it, with nothing more said or kept', () => {
    const r = lift()
    r.go(1)
    r.phone.seed = 7
    r.go(5, { runEpoch: 2 })
    expect(r.log.nameOf(1)).toBe('FLOOR 1')
    expect(r.log.epitaph(5)).toBe('your deepest yet')
    expect(bestOn('2026-12-29')).toBe(1)
  })

  it('whoever only watches from the dark goes no deeper', () => {
    const r = lift()
    r.go(1)
    r.go(4, { self: Object.assign(makeEntity('player', 'player', 1, 1), { dead: true }) })
    r.go(4, { self: undefined })
    expect(bestOn('2026-12-29')).toBe(1)
  })
})
