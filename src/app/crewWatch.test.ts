// The night shift keeps a slate by the airlock: who has stopped answering, who has
// started again, who handed in the badge. These are the rules for writing on it.
import { describe, expect, it } from 'vitest'
import { AGAIN_TICKS, BACK_TICKS, createCrewWatch, crewNewsLine, NEWS_TICKS, QUIET_TICKS, READ_TICKS } from './crewWatch'

const S = 30
const HOST = 0
const [BRAM, ODILE, CLEO] = [1, 2, 3]

/** A slate and the phones it is about. A phone talks every other tick, or not. */
const shift = (...slots: number[]) => {
  const watch = createCrewWatch()
  const quiet = new Map(slots.map((s) => [s, 0]))
  const talking = new Map(slots.map((s) => [s, true]))
  const waved = new Set<number>()
  const said: string[] = []
  const at: number[] = []
  let tick = 1000
  let n = 0
  const run = (ticks: number): void => {
    for (let i = 0; i < ticks; i++) {
      tick++
      for (const slot of quiet.keys()) quiet.set(slot, talking.get(slot) && tick % 2 === 0 ? 0 : quiet.get(slot)! + 1)
      watch.look(tick, [...quiet].map(([slot, q]) => ({ slot, quiet: q, left: waved.has(slot) })))
      const line = crewNewsLine(watch.news, HOST)
      if (line && line.n !== n) {
        said.push(line.text)
        at.push(tick)
        n = line.n
      }
    }
  }
  return {
    watch,
    run,
    said,
    at,
    hush: (slot: number) => void talking.set(slot, false),
    talk: (slot: number) => void (talking.set(slot, true), waved.delete(slot)),
    /** Goodbye, and the line is down. The place is held for now. */
    wave: (slot: number) => void (talking.set(slot, false), waved.add(slot)),
    /** Nobody waits for them any more. */
    giveUp: (slot: number) => void (quiet.delete(slot), waved.delete(slot)),
    join: (slot: number) => void (quiet.set(slot, 0), talking.set(slot, true)),
    now: () => tick,
  }
}

describe('the slate by the airlock', () => {
  it('a quiet evening leaves it blank', () => {
    const s = shift(BRAM, ODILE, CLEO)
    s.run(10 * 60 * S)
    expect(s.said).toEqual([])
    expect(s.watch.news).toBeUndefined()
  })

  it.each([1, 2, 3, 3.9])('a gap of %s seconds is nobody\'s business', (seconds) => {
    const s = shift(BRAM)
    for (let i = 0; i < 40; i++) {
      s.hush(BRAM)
      s.run(Math.floor(seconds * S))
      s.talk(BRAM)
      s.run(3 * S)
    }
    expect(s.said).toEqual([])
  })

  it('quiet, then back, once each', () => {
    const s = shift(BRAM)
    s.run(10)
    s.hush(BRAM)
    const from = s.now()
    s.run(40 * S)
    expect(s.said).toEqual(["P2's phone went quiet"])
    expect(s.at[0] - from).toBeLessThanOrEqual(QUIET_TICKS + 1)
    s.talk(BRAM)
    const woke = s.now()
    s.run(40 * S)
    expect(s.said).toEqual(["P2's phone went quiet", 'P2 is back'])
    expect(s.at[1] - woke).toBeGreaterThanOrEqual(BACK_TICKS - 2)
    expect(s.at[1] - woke).toBeLessThanOrEqual(BACK_TICKS + 2)
  })

  it('one word through the static is not back', () => {
    const s = shift(BRAM)
    s.hush(BRAM)
    s.run(10 * S)
    for (let i = 0; i < 20; i++) {
      s.talk(BRAM)
      s.run(4)
      s.hush(BRAM)
      s.run(2 * S)
    }
    expect(s.said).toEqual(["P2's phone went quiet"])
  })

  it('gone for good', () => {
    const s = shift(BRAM)
    s.hush(BRAM)
    s.run(90 * S)
    s.giveUp(BRAM)
    s.run(60 * S)
    expect(s.said).toEqual(["P2's phone went quiet", 'P2 left the run'])
  })

  it('gone on purpose: said once, not as a silence, and not again when the place is given up', () => {
    const s = shift(BRAM)
    s.wave(BRAM)
    s.run(90 * S)
    s.giveUp(BRAM)
    s.run(60 * S)
    expect(s.said).toEqual(['P2 left the run'])
    expect(s.at[0]).toBe(1000 + QUIET_TICKS)
  })

  it('gone on purpose, and thought better of it', () => {
    const s = shift(BRAM)
    s.wave(BRAM)
    s.run(20 * S)
    s.talk(BRAM)
    s.run(20 * S)
    s.wave(BRAM)
    s.run(20 * S)
    expect(s.said).toEqual(['P2 left the run', 'P2 is back', 'P2 left the run'])
  })

  it('the page loaded anew, three seconds and in again: not a word', () => {
    const s = shift(BRAM)
    for (let i = 0; i < 10; i++) {
      s.wave(BRAM)
      s.run(3 * S)
      s.talk(BRAM)
      s.run(3 * S)
    }
    expect(s.said).toEqual([])
  })

  it('quiet, a word, and off: both are said', () => {
    const s = shift(BRAM)
    s.hush(BRAM)
    s.run(10 * S)
    s.talk(BRAM)
    s.run(S)
    s.wave(BRAM)
    s.run(10 * S)
    expect(s.said).toEqual(["P2's phone went quiet", 'P2 left the run'])
  })

  it('a seat that is handed on: the next one in it starts with a clean slate', () => {
    const s = shift(BRAM)
    s.hush(BRAM)
    s.run(20 * S)
    s.giveUp(BRAM)
    s.run(10)
    s.join(BRAM)
    s.run(20 * S)
    s.hush(BRAM)
    s.run(6 * S)
    expect(s.said).toEqual(["P2's phone went quiet", 'P2 left the run', "P2's phone went quiet"])
  })

  it('a line that comes and goes all evening is told of at most once a minute, and the last word is true', () => {
    const s = shift(BRAM)
    for (let i = 0; i < 40; i++) {
      s.hush(BRAM)
      s.run(6 * S)
      s.talk(BRAM)
      s.run(6 * S)
    }
    const minutes = (40 * 12) / 60
    expect(s.said.length).toBeLessThanOrEqual(2 * Math.ceil(minutes))
    expect(s.said.filter((w) => w.includes('quiet')).length).toBeGreaterThan(minutes / 2)
    for (let i = 1; i < s.said.length; i++) expect(s.said[i]).not.toBe(s.said[i - 1])
    s.run(5 * S)
    expect(s.said.at(-1)).toBe('P2 is back')
  })

  it('away again a moment after coming back, and staying away: said when the minute is up', () => {
    const s = shift(BRAM)
    s.hush(BRAM)
    s.run(6 * S)
    s.talk(BRAM)
    s.run(4 * S)
    s.hush(BRAM)
    s.run(20 * S)
    expect(s.said.at(-1)).toBe('P2 is back')
    s.run(AGAIN_TICKS)
    expect(s.said).toEqual(["P2's phone went quiet", 'P2 is back', "P2's phone went quiet"])
    expect(s.at[2] - s.at[0]).toBe(AGAIN_TICKS)
  })

  it('one lift, two phones: one line', () => {
    const s = shift(BRAM, ODILE, CLEO)
    s.hush(BRAM)
    s.hush(ODILE)
    s.run(20 * S)
    expect(s.said).toEqual(['P2 and P3 went quiet'])
    s.talk(BRAM)
    s.talk(ODILE)
    s.run(20 * S)
    expect(s.said).toEqual(['P2 and P3 went quiet', 'P2 and P3 are back'])
  })

  it('the second phone a second after the first joins its line', () => {
    const s = shift(BRAM, ODILE, CLEO)
    s.hush(ODILE)
    s.run(S)
    s.hush(BRAM)
    s.run(S)
    s.hush(CLEO)
    s.run(20 * S)
    expect(s.said).toEqual(["P3's phone went quiet", 'P2 and P3 went quiet', 'P2, P3 and P4 went quiet'])
  })

  it('different news at the same moment is read one after the other, none lost', () => {
    const s = shift(BRAM, ODILE, CLEO)
    s.hush(BRAM)
    s.hush(ODILE)
    s.run(20 * S)
    s.giveUp(BRAM)
    s.talk(ODILE)
    s.run(BACK_TICKS - QUIET_TICKS / 2)
    s.hush(CLEO)
    s.run(20 * S)
    expect(s.said).toEqual(['P2 and P3 went quiet', 'P2 left the run', 'P3 is back', "P4's phone went quiet"])
    for (let i = 1; i < s.at.length; i++) expect(s.at[i] - s.at[i - 1]).toBeGreaterThanOrEqual(READ_TICKS)
  })

  it('news that has gone stale while it waited is not told', () => {
    const s = shift(BRAM, ODILE)
    s.hush(ODILE)
    s.run(QUIET_TICKS - 5)
    s.hush(BRAM)
    s.run(10 * S)
    s.said.length = 0
    s.talk(ODILE)
    s.run(BACK_TICKS + 2)
    s.giveUp(BRAM)
    s.giveUp(ODILE)
    s.run(20 * S)
    expect(s.said).toEqual(['P3 is back', 'P2 and P3 left the run'])
  })

  it('stands for five seconds and is wiped', () => {
    const s = shift(BRAM)
    s.hush(BRAM)
    s.run(QUIET_TICKS + 1)
    const told = s.at[0]
    s.run(told + NEWS_TICKS - 1 - s.now())
    expect(s.watch.news).toMatchObject({ word: 'quiet', who: [BRAM] })
    s.run(1)
    expect(s.watch.news).toBeUndefined()
  })

  it('a new run starts with a clean slate, and numbers its lines on from the last', () => {
    const s = shift(BRAM)
    s.hush(BRAM)
    s.run(QUIET_TICKS + 1)
    const { n } = s.watch.news!
    s.watch.reset()
    expect(s.watch.news).toBeUndefined()
    s.run(10)
    expect(s.watch.news!.n).toBeGreaterThan(n)
  })
})

describe('after the shift, on the bench by the airlock', () => {
  const [BENCH, OUT]: { slot: number; quiet: number; waiting?: boolean }[][] = [[{ slot: BRAM, quiet: 0, waiting: true }], [{ slot: BRAM, quiet: 0 }]]
  /** What is written while `lines` hold for so many ticks each. */
  const story = (...parts: [typeof BENCH, number][]): string[] => {
    const watch = createCrewWatch()
    const said: string[] = []
    let [tick, n] = [0, 0]
    for (const [lines, ticks] of parts) {
      for (let i = 0; i < ticks; i++) {
        watch.look(++tick, lines)
        const line = crewNewsLine(watch.news, HOST)
        if (line && line.n !== n) said.push(line.text)
        n = line?.n ?? n
      }
    }
    return said
  }

  it('from the floor to the bench is not leaving; from the bench to the lift is', () => {
    expect(story([OUT, 10 * S], [BENCH, 600 * S])).toEqual([])
    expect(story([OUT, 10 * S], [BENCH, 10 * S], [[], 10 * S])).toEqual(['P2 left the run'])
  })

  it('somebody who only ever sat there comes and goes unwritten', () => {
    expect(story([BENCH, 10 * S], [[], 10 * S], [BENCH, 10 * S])).toEqual([])
  })

  it('gone, and then on the bench: back', () => {
    expect(story([OUT, 10 * S], [[], 1], [BENCH, 10 * S])).toEqual(['P2 left the run', 'P2 is back'])
  })
})

describe('a knock on the airlock, some floors down', () => {
  type Line = { slot: number; quiet: number; left?: boolean; waiting?: boolean }
  const here = (...slots: number[]): Line[] => slots.map((slot) => ({ slot, quiet: 0 }))
  const watch = (underWay = true) => {
    const slate = createCrewWatch()
    const said: string[] = []
    let [tick, n] = [0, 0]
    const until = (lines: Line[], ticks: number): void => {
      for (let i = 0; i < ticks; i++) {
        slate.look(++tick, lines, underWay)
        const line = crewNewsLine(slate.news, HOST)
        if (line && line.n !== n) said.push(line.text)
        n = line?.n ?? n
      }
    }
    return { slate, said, until }
  }

  it('is written at once, and once', () => {
    const { said, until } = watch()
    until([], 90 * S)
    until(here(BRAM), 1)
    expect(said).toEqual(['P2 joined the run'])
    until(here(BRAM), 600 * S)
    expect(said).toHaveLength(1)
  })

  it('on the first floor they all arrive together: not a word, nor on the next about the same people', () => {
    const { slate, said, until } = watch(false)
    until([], 5 * S)
    until(here(BRAM), 5 * S)
    until(here(BRAM, ODILE), 60 * S)
    for (let t = 0; t < 60 * S; t++) slate.look(1e5 + t, here(BRAM, ODILE), true)
    expect(said).toEqual([])
    expect(slate.news).toBeUndefined()
  })

  it('whoever is there at the first look was there before: a run picked up again counts nobody twice', () => {
    const { slate, said, until } = watch()
    until(here(BRAM, ODILE), 60 * S)
    expect(said).toEqual([])
    slate.reset()
    until(here(BRAM, ODILE, CLEO), 60 * S)
    expect(said).toEqual([])
    until(here(BRAM, ODILE, CLEO, 4), 60 * S)
    expect(said).toEqual(['P5 joined the run'])
  })

  it('two through the door share a line, also when one is a second behind', () => {
    const { said, until } = watch()
    until([], S)
    until(here(BRAM, CLEO), S)
    until(here(BRAM, ODILE, CLEO), 60 * S)
    expect(said).toEqual(['P2 and P4 joined the run', 'P2, P3 and P4 joined the run'])
  })

  it('after that they are a friend like any other: quiet, back, and never new again', () => {
    const { said, until } = watch()
    until([], S)
    until(here(BRAM), 10 * S)
    until([{ slot: BRAM, quiet: QUIET_TICKS }], 20 * S)
    until(here(BRAM), 20 * S)
    until([{ slot: BRAM, quiet: QUIET_TICKS, left: true }], 20 * S)
    until(here(BRAM), 20 * S)
    expect(said).toEqual(['P2 joined the run', "P2's phone went quiet", 'P2 is back', 'P2 left the run', 'P2 is back'])
  })

  it('somebody whose phone goes quiet in the lift is new first, and quiet after', () => {
    const { said, until } = watch()
    until([], S)
    until([{ slot: BRAM, quiet: QUIET_TICKS }], 60 * S)
    expect(said).toEqual(['P2 joined the run', "P2's phone went quiet"])
  })

  it('gone before there was room to write it: neither the coming nor the going', () => {
    const { said, until } = watch()
    until(here(ODILE), 10 * S)
    until([{ slot: ODILE, quiet: QUIET_TICKS }], 1) // the slate is taken
    until([{ slot: ODILE, quiet: QUIET_TICKS }, ...here(BRAM)], S)
    until([{ slot: ODILE, quiet: QUIET_TICKS }], 60 * S)
    expect(said).toEqual(["P3's phone went quiet"])
  })

  it('news of a friend who left is read first, then who came', () => {
    const { said, until } = watch()
    until(here(ODILE), 10 * S)
    until(here(BRAM), 60 * S)
    expect(said).toEqual(['P3 left the run', 'P2 joined the run'])
  })

  it('on the bench until the next run is not in this one; from the bench to the floor is', () => {
    const { said, until } = watch()
    until([], S)
    until([{ slot: BRAM, quiet: 0, waiting: true }], 60 * S)
    expect(said).toEqual([])
    until(here(BRAM), 60 * S)
    expect(said).toEqual(['P2 joined the run'])
  })

  // The words are chosen on each phone. One that has never heard of "joined" would read
  // any word it does not know as "left the run".
  it('goes out so that a phone with last week\'s game reads "is back"', () => {
    const { slate, until } = watch()
    until([], S)
    until(here(BRAM), 1)
    expect(slate.news).toEqual({ n: 1, word: 'back', came: true, who: [BRAM] })
    until([{ slot: BRAM, quiet: QUIET_TICKS }], 10 * S)
    until(here(BRAM), 3 * S)
    expect(slate.news).toEqual({ n: 3, word: 'back', who: [BRAM] })
  })
})

describe('the same slate, read by each', () => {
  const news = (word: 'quiet' | 'back' | 'left', ...who: number[]) => ({ n: 7, word, who })
  it.each([
    ['one', news('quiet', 1), 0, "P2's phone went quiet"],
    ['two', news('quiet', 1, 2), 0, 'P2 and P3 went quiet'],
    ['two, and I am one of them', news('quiet', 1, 2), 2, "P2's phone went quiet"],
    ['three', news('back', 1, 2, 3), 0, 'P2, P3 and P4 are back'],
    ['a full table', news('quiet', 1, 2, 3, 4, 5, 6, 7), 0, '7 friends went quiet'],
    ['back', news('back', 3), 1, 'P4 is back'],
    ['left', news('left', 3), 1, 'P4 left the run'],
    ['new here', { ...news('back', 3), came: true as const }, 1, 'P4 joined the run'],
    ['four at once', { ...news('back', 1, 2, 3, 4), came: true as const }, 0, '4 friends joined the run'],
  ])('%s', (_, told, reader, text) => {
    expect(crewNewsLine(told, reader)).toEqual({ n: 7, text })
  })

  it('nobody is told about their own phone, and no news is no line', () => {
    expect(crewNewsLine(news('back', 1), 1)).toBeUndefined()
    expect(crewNewsLine(news('back'), 1)).toBeUndefined()
    expect(crewNewsLine(undefined, 1)).toBeUndefined()
  })
})
