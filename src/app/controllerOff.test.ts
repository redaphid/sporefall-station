// Whose controller it was, and whether to stop the clock for it.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DarkSeat } from '../input/lostSeats'
import { controllerLine, FORGOTTEN, watchControllers, type ControllerWatch } from './controllerOff'

const BOTH = new Set([0, 1])
const dark = (slot: number, loss: number, idle = 0): DarkSeat => ({ slot, loss, idle })
let pads: string
let pause: ReturnType<typeof vi.fn<() => void>>
let w: ControllerWatch
beforeEach(() => {
  pads = 'odile|bram'
  pause = vi.fn<() => void>()
  w = watchControllers(() => pads, pause)
})

describe('a controller goes dark', () => {
  it('stops the clock once, and says whose', () => {
    w.frame([], BOTH, false)
    expect(pause).not.toHaveBeenCalled()
    for (let i = 0; i < 50; i++) w.frame([dark(1, 1)], BOTH, i > 0)
    expect(pause).toHaveBeenCalledTimes(1)
    expect(w.words).toEqual([{ slot: 1, off: true }])
  })

  it('whoever goes on without it is not asked again for the same one', () => {
    w.frame([dark(1, 1)], BOTH, false)
    w.frame([dark(1, 1)], BOTH, true)
    for (let i = 0; i < 500; i++) w.frame([dark(1, 1)], BOTH, false)
    expect(pause).toHaveBeenCalledTimes(1)
    expect(w.words).toEqual([])
    w.frame([dark(1, 1)], BOTH, true) // the card, for a reason of their own
    expect(w.words).toEqual([])
    expect(w.visit()).toBe(0)
  })

  it('but for the next one they are, and for the other one', () => {
    w.frame([dark(1, 1)], BOTH, false)
    w.frame([dark(1, 1)], BOTH, true)
    w.frame([], BOTH, false)
    w.frame([dark(1, 2)], BOTH, false)
    expect(pause).toHaveBeenCalledTimes(2)
    w.frame([dark(1, 2)], BOTH, false)
    w.frame([dark(0, 3), dark(1, 2)], BOTH, false)
    expect(pause).toHaveBeenCalledTimes(3)
    expect(w.words).toEqual([{ slot: 0, off: true }])
  })

  it('two at once are both named; a second one joins the first on the card', () => {
    w.frame([dark(0, 1), dark(1, 2)], BOTH, false)
    expect(pause).toHaveBeenCalledTimes(1)
    expect(w.words.map((s) => s.slot)).toEqual([0, 1])
    w = watchControllers(() => pads, pause)
    w.frame([dark(1, 1)], BOTH, false)
    w.frame([dark(1, 1)], BOTH, true)
    w.frame([dark(0, 2), dark(1, 1)], BOTH, true)
    expect(w.words.map((s) => s.slot)).toEqual([0, 1])
    expect(pause).toHaveBeenCalledTimes(2)
  })

  it('one that fell asleep on the table stops nobody, unless they are at the card already', () => {
    w.frame([dark(1, 1, FORGOTTEN)], BOTH, false)
    expect(pause).not.toHaveBeenCalled()
    expect(w.words).toEqual([])
    w.frame([], BOTH, true)
    w.frame([dark(1, 2, FORGOTTEN * 9)], BOTH, true)
    expect(w.words).toEqual([{ slot: 1, off: true }])
    expect(pause).not.toHaveBeenCalled()
  })

  it('one tick less, and somebody was still holding it', () => {
    w.frame([dark(1, 1, FORGOTTEN - 1)], BOTH, false)
    expect(pause).toHaveBeenCalledTimes(1)
  })

  it('whoever is out of the run for good may put it away', () => {
    w.frame([dark(1, 1)], new Set([0]), false)
    expect(pause).not.toHaveBeenCalled()
    w.frame([dark(1, 1)], BOTH, false)
    expect(pause, 'nor is it held against them later').not.toHaveBeenCalled()
  })

  it('no card came up, over the last screen: there is nothing to say on the next one', () => {
    w.frame([dark(1, 1)], BOTH, false)
    w.frame([dark(1, 1)], BOTH, false)
    w.frame([dark(1, 1)], BOTH, true)
    expect(w.words).toEqual([])
  })
})

describe('the card, while they look for batteries', () => {
  it('says when it is back, and when it goes again', () => {
    w.frame([dark(1, 1)], BOTH, false)
    w.frame([], BOTH, true)
    expect(w.words).toEqual([{ slot: 1, off: false }])
    w.frame([dark(1, 2)], BOTH, true)
    expect(w.words).toEqual([{ slot: 1, off: true }])
  })

  it('is seen anew for each that goes and each that comes, before the button of that one is looked at', () => {
    expect(w.visit()).toBe(0)
    w.frame([dark(1, 1)], BOTH, false)
    pads = 'odile|'
    const seen = [w.visit()]
    expect(seen[0]).toBeGreaterThan(0)
    expect(w.visit(), 'and only then').toBe(seen[0])
    pads = 'odile|bram' // awake, its button still down, and no tick has been to look
    seen.push(w.visit())
    expect(w.visit()).toBe(seen[1])
    w.frame([dark(0, 2)], BOTH, true)
    seen.push(w.visit())
    expect(new Set(seen).size).toBe(3)
    w.frame([], BOTH, false)
    expect(w.visit()).toBe(0)
  })
})

describe('the line', () => {
  const line = (words: [number, boolean][], alone = false): string | null => {
    const l = controllerLine(words.map(([slot, off]) => ({ slot, off })), alone)
    return l && `${l.who.map((s) => `P${s + 1}`).join('+')}|${l.text}|${l.hint}`
  }
  it.each<[string, [number, boolean][], boolean, string | null]>([
    ['nothing', [], false, null],
    ['one of two', [[1, true]], false, 'P2|controller off|Press any button on it'],
    ['both', [[0, true], [1, true]], false, 'P1+P2|controllers off|Press any button on them'],
    ['one is back, one is not', [[0, false], [1, true]], false, 'P2|controller off|Press any button on it'],
    ['the last is back', [[1, false]], false, 'P2|controller back|Ready when you are'],
    ['both are back', [[0, false], [1, false]], false, 'P1+P2|controllers back|Ready when you are'],
    ['somebody by themselves', [[0, true]], true, '|Controller off|Press any button on it'],
    ['and back', [[0, false]], true, '|Controller back|Ready when you are'],
    ['three of them', [[0, true], [2, true], [3, true]], false, 'P1+P3+P4|controllers off|Press any button on them'],
  ])('%s', (_, words, alone, said) => {
    expect(line(words, alone)).toBe(said)
  })
})
