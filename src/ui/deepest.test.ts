// @vitest-environment happy-dom
// Bram swears it was floor six. Odile says four. The wall of the lift knows.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity } from '../game/entity'
import { createDepthLog, deepestLine, loadDeepest, parseDeepest, saveDeepest } from './deepest'

const KEY = 'sporefall.deepest'
const bram = (dead = false) => Object.assign(makeEntity('player', 'player', 1, 1), { dead })
/** A lift, and who rides in it. */
const lift = (mark = 0) => {
  const kept: number[] = []
  const log = createDepthLog(mark, (floor) => kept.push(floor))
  const at = (floor: number, over: Partial<RenderView> = {}): void => log.see({ runEpoch: 1, floor, self: bram(), mode: 'normal', ...over })
  return { log, kept, at }
}

describe('what a phone remembers', () => {
  beforeEach(() => {
    localStorage.clear()
    refuse.mockClear()
  })
  afterEach(() => vi.unstubAllGlobals())
  const refuse = vi.fn(() => {
    throw new DOMException('no', 'QuotaExceededError')
  })

  it('comes back as it was written', () => {
    expect(loadDeepest()).toBe(0)
    saveDeepest(4)
    expect(loadDeepest()).toBe(4)
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ v: 1, floor: 4 })
  })

  it.each([
    ['not there', null],
    ['not a note', '{'],
    ['somebody else’s', '"six"'],
    ['a bare number', '6'],
    ['a list', '[1,6]'],
    ['from a build to come', '{"v":2,"floor":6}'],
    ['without a version', '{"floor":6}'],
    ['a word', '{"v":1,"floor":"6"}'],
    ['half a floor', '{"v":1,"floor":6.5}'],
    ['the causeway', '{"v":1,"floor":0}'],
    ['the roof', '{"v":1,"floor":-3}'],
    ['the centre of the earth', '{"v":1,"floor":1e300}'],
    ['past any lift', '{"v":1,"floor":1000}'],
    ['nothing at all', '{"v":1,"floor":null}'],
  ])('a note that is %s says nothing', (_, raw) => {
    if (raw !== null) localStorage.setItem(KEY, raw)
    expect(loadDeepest()).toBe(0)
  })

  it('and is written over by the next honest one', () => {
    localStorage.setItem(KEY, '{"v":1,"floor":1e300}')
    saveDeepest(2)
    expect(loadDeepest()).toBe(2)
  })

  it('no number is no note', () => {
    for (const floor of [NaN, Infinity, undefined]) expect(parseDeepest({ v: 1, floor })).toBe(0)
    expect(parseDeepest({ v: 1, floor: 999 })).toBe(999)
  })

  it('is never moved up: another tab was deeper', () => {
    saveDeepest(9)
    saveDeepest(5)
    expect(loadDeepest()).toBe(9)
  })

  it('no room to write the new number: the old one stands', () => {
    saveDeepest(3)
    const real = localStorage
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => real.getItem(key),
      setItem: refuse,
    })
    expect(() => saveDeepest(8)).not.toThrow()
    expect(refuse).toHaveBeenCalled()
    expect(loadDeepest()).toBe(3)
  })

  it('a phone that allows nothing: no word, and no fuss', () => {
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse })
    expect(loadDeepest()).toBe(0)
    expect(() => saveDeepest(4)).not.toThrow()
    expect(refuse).toHaveBeenCalledTimes(3)
  })

  it('a phone with no storage to ask: the same', () => {
    vi.stubGlobal('localStorage', undefined)
    expect(loadDeepest()).toBe(0)
    expect(() => saveDeepest(4)).not.toThrow()
  })

  it('the menu says it from the second floor on: everybody has been on the first', () => {
    expect([0, 1, 2, 12].map(deepestLine)).toEqual([undefined, undefined, 'Your deepest: floor 2', 'Your deepest: floor 12'])
  })
})

describe('the mark in the wall', () => {
  it('is made on arrival, once a floor', () => {
    const { kept, at } = lift()
    for (const floor of [1, 1, 1, 2, 2, 3]) at(floor)
    expect(kept).toEqual([1, 2, 3])
  })

  it('and not above an older one', () => {
    const { kept, at } = lift(3)
    for (const floor of [1, 2, 3, 4]) at(floor)
    expect(kept).toEqual([4])
  })

  it('not by the dead, not by nobody, and not where nobody can lose', () => {
    const { log, kept, at } = lift(1)
    at(2, { self: bram(true) })
    at(2, { self: undefined })
    at(2, { mode: 'casual' })
    expect(kept).toEqual([])
    expect(log.nameOf(2)).toBe('FLOOR 2')
    at(2, { mode: undefined }) // an older host does not say how hard it is
    expect(kept).toEqual([2])
  })

  it('by whoever is left at this screen: player one is out for good, and player two takes it on', () => {
    const { log, kept, at } = lift(1)
    at(2, { self: bram(true), standIn: bram() })
    expect(kept).toEqual([2])
    expect(log.nameOf(2)).toBe('FLOOR 2 — DEEPEST YET')
    at(3, { self: bram(true), standIn: bram(true) })
    expect(kept).toEqual([2])
  })

  it('somebody lying down has got there all the same', () => {
    const { kept, at } = lift()
    const self = bram()
    self.playerCtl = { playerId: 0, downed: { bleedTicks: 100, reviveProgress: 0 } } as never
    at(5, { self })
    expect(kept).toEqual([5])
  })
})

describe('the name of a floor', () => {
  it('is only its name in the first run of all', () => {
    const { log, at } = lift()
    at(1)
    for (const floor of [2, 3]) {
      at(floor)
      expect(log.nameOf(floor)).toBe(`FLOOR ${floor}`)
    }
  })

  it('one deck past the mark it says so, and only there', () => {
    const { log, at } = lift(3)
    const said = [1, 2, 3, 4, 5].map((floor) => (at(floor), log.nameOf(floor)))
    expect(said).toEqual(['FLOOR 1', 'FLOOR 2', 'FLOOR 3', 'FLOOR 4 — DEEPEST YET', 'FLOOR 5'])
  })

  it('the next run has a new mark to pass', () => {
    const { log, at } = lift(1)
    at(2)
    expect(log.nameOf(2)).toContain('DEEPEST')
    for (const floor of [1, 2]) at(floor, { runEpoch: 2 })
    expect(log.nameOf(2)).toBe('FLOOR 2')
    at(3, { runEpoch: 2 })
    expect(log.nameOf(3)).toContain('DEEPEST')
  })

  it('let into a run on floor eight: told at the next one', () => {
    const { log, at } = lift(3)
    at(8)
    at(9)
    expect(log.nameOf(9)).toContain('DEEPEST')
  })

  it('whoever is dead for good and rides along is told the number', () => {
    const { log, at } = lift(3)
    at(3)
    at(4, { self: bram(true) })
    expect(log.nameOf(4)).toBe('FLOOR 4')
  })
})

describe('the last screen', () => {
  it('is right this evening, also when nothing could be written down', () => {
    const log = createDepthLog(8, () => {}) // a phone that is full
    const at = (runEpoch: number, floor: number): void => log.see({ runEpoch, floor, self: bram(), mode: 'normal' })
    at(1, 9)
    expect(log.epitaph(9)).toBe('your deepest yet')
    at(2, 2)
    expect(log.epitaph(2)).toBe('your deepest is floor 9')
  })

  const ended = (mark: number, ...floors: number[]) => {
    const { log, at } = lift(mark)
    for (const floor of floors) at(floor)
    return log.epitaph(floors.at(-1)!)
  }
  it.each([
    ['the first run of all', 0, [1, 2, 3], undefined],
    ['a bad night', 6, [1, 2], 'your deepest is floor 6'],
    ['no further than the landing, again', 1, [1], undefined],
    ['no further than the landing, for once', 6, [1], 'your deepest is floor 6'],
    ['as far as last time', 3, [1, 2, 3], 'as deep as ever'],
    ['one further', 3, [1, 2, 3, 4], 'your deepest yet'],
    ['two further', 3, [1, 2, 3, 4, 5], 'your deepest yet'],
  ])('%s', (_, mark, floors, words) => {
    expect(ended(mark, ...floors)).toBe(words)
  })

  it('dead for good on four, and the others went on to six', () => {
    const { log, at } = lift(2)
    for (const floor of [1, 2, 3, 4]) at(floor)
    for (const floor of [5, 6]) at(floor, { self: bram(true) })
    expect(log.epitaph(6)).toBe('your deepest is floor 4')
  })
})
