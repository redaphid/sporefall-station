// @vitest-environment happy-dom
//
// It is said once. She heard it on the third floor of her second night down here, and
// she has carried something that burns ever since. She does not remember being told.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AFTER, createPlatesWord, platesTold, platesWords, READ_TICKS, savePlatesTold, STAY_TICKS, WITHIN_TICKS, type PlatesMoment } from './platesModel'
import { createTrickLine, type TrickLineFrame } from './tricks'

const WORDS = 'Bullets skid off its plates. Fire bites'

/** Somebody at the gun: `skids(n, apart)` lands n shots, `wait` lets time go by. */
const fight = (told = false) => {
  const save = vi.fn()
  const word = createPlatesWord(told, save)
  const m: PlatesMoment = { tick: 1000, times: 0, archetype: 'brute', free: true, shown: false }
  let says: string | undefined
  const look = (over: Partial<PlatesMoment> = {}): string | undefined => {
    Object.assign(m, { tick: m.tick + 1, shown: says !== undefined }, over)
    return (says = word({ ...m }))
  }
  const wait = (ticks: number, over: Partial<PlatesMoment> = {}): (string | undefined)[] => Array.from({ length: ticks }, () => look(over))
  const skids = (n: number, apart = 18): (string | undefined)[] => Array.from({ length: n }, () => [look({ times: m.times + 1 }), ...wait(apart - 1)]).flat()
  look()
  return { save, look, wait, skids, m }
}

describe('when it is said', () => {
  it('not for the first few, then with the fourth, while they are still at it', () => {
    const { skids, look, m } = fight()
    expect(skids(AFTER - 1).filter(Boolean)).toEqual([])
    expect(look({ times: m.times + 1 })).toBe(WORDS)
  })

  it('four in one night are not four in one fight', () => {
    const { skids } = fight()
    expect(skids(12, WITHIN_TICKS / 3 + 1).filter(Boolean)).toEqual([])
  })

  it('stays for as long as it takes to read, and then it goes, and is never said again', () => {
    const { skids, save, wait } = fight()
    skids(AFTER - 1)
    const up = [...skids(1, 1), ...wait(STAY_TICKS + 20)]
    expect(up.filter(Boolean)).toHaveLength(STAY_TICKS)
    expect(save).toHaveBeenCalledTimes(1)
    expect([...skids(20), ...wait(900), ...skids(20)].filter(Boolean)).toEqual([])
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('somebody who has been told on this device hears nothing', () => {
    expect(fight(true).skids(30).filter(Boolean)).toEqual([])
  })

  it('cut short before it could be read, it has not been told', () => {
    const { skids, wait, save } = fight()
    skids(AFTER)
    expect(wait(1, { free: false })).toEqual([undefined])
    expect(save).not.toHaveBeenCalled()
    expect(wait(1, { free: true })).toEqual([WORDS]) // back to it
    wait(READ_TICKS + 1)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('no room for it on the screen: not told either, and it says so again at the next one', () => {
    const { skids, wait, save, look } = fight()
    skids(AFTER)
    for (let i = 0; i < STAY_TICKS + 5; i++) look({ shown: false })
    expect(save).not.toHaveBeenCalled()
    wait(400)
    expect(skids(AFTER).filter(Boolean).length).toBeGreaterThan(0)
  })

  it('a hand of cards comes up in the middle: it waits, and after the fight it is too late', () => {
    const { skids, wait } = fight()
    skids(AFTER - 1)
    skids(1, 1).length
    wait(200, { free: false })
    expect(wait(100, { free: true }).filter(Boolean)).toEqual([])
  })

  it('a new run, a clock turned back, a count that starts again: nothing of before counts', () => {
    const { skids, look, wait, m } = fight()
    skids(AFTER - 1)
    expect(look({ tick: 5, times: 0 })).toBeUndefined()
    m.tick = 5
    expect(skids(AFTER - 1).filter(Boolean)).toEqual([])
    expect(wait(400).filter(Boolean)).toEqual([])
  })

  it('the shots of a run that was up before it was asked do not count', () => {
    const word = createPlatesWord(false, () => {})
    expect(word({ tick: 1, times: 40, archetype: 'brute', free: true, shown: false })).toBeUndefined()
    expect(word({ tick: 2, times: 41, archetype: 'brute', free: true, shown: false })).toBeUndefined()
  })
})

describe('what it says', () => {
  it('is true of whom it is said of', () => {
    expect(platesWords('brute')).toBe(WORDS)
    expect(platesWords('robot')).toBe(WORDS)
    expect(platesWords('cinder')).toBe('Bullets skid off its plates.') // no word of fire where fire does nothing
    expect(platesWords(undefined)).toBe('Bullets skid off its plates.')
  })
})

describe('remembered on this device', () => {
  const kept = new Map<string, string>()
  beforeEach(() => {
    kept.clear()
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('told is told, and nothing else is', () => {
    expect(platesTold()).toBe(false)
    savePlatesTold()
    expect(platesTold()).toBe(true)
    for (const odd of ['', '0', 'yes', '{"v":1}']) {
      kept.set('sporefall.plates', odd)
      expect(platesTold(), odd).toBe(false)
    }
  })
  it('a browser that keeps nothing: said again next time, and no harm done', () => {
    const no = (): never => {
      throw new Error('quota')
    }
    vi.stubGlobal('localStorage', { getItem: no, setItem: no })
    expect(platesTold()).toBe(false)
    expect(savePlatesTold).not.toThrow()
  })
})

describe('on the line at the foot', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.dataset.role === 'trick-room') return new DOMRect(0, 0, 800, 400)
      return this.dataset.role === 'trick' && this.style.display !== 'none' ? new DOMRect(250, 344, 300, 30) : new DOMRect()
    })
  })
  afterEach(() => vi.restoreAllMocks())
  const cam = { x: 0, y: 0, zoom: 1, w: 800, h: 400 } as unknown as TrickLineFrame['cam']
  const frame = (over: Partial<TrickLineFrame>): TrickLineFrame => ({ say: undefined, hands: undefined, bodies: [], cam, ...over })
  const line = () => {
    document.body.innerHTML = ''
    const show = createTrickLine(document.body)
    const el = document.querySelector<HTMLElement>('[data-role="trick"]')!
    return { show, el }
  }

  it('stands there without a key, for thumbs as for anybody', () => {
    const { show, el } = line()
    show(frame({ words: WORDS }))
    expect(el.style.display).toBe('flex')
    expect(el.textContent).toBe(WORDS)
    show(frame({}))
    expect(el.style.display).toBe('none')
  })

  it('a button worth naming goes first, and each has its own look afterwards', () => {
    const { show, el } = line()
    show(frame({ say: 'roll', hands: 'keys', words: WORDS }))
    expect(el.textContent).toBe('Froll through it')
    show(frame({ words: WORDS }))
    expect(el.textContent).toBe(WORDS)
    show(frame({ say: 'roll', hands: 'keys' }))
    expect(el.textContent).toBe('Froll through it')
  })
})
