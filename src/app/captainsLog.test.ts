import { beforeEach, describe, expect, it } from 'vitest'
import { createWorld } from '../game/world'
import { spawnPlayer } from '../game/player'
import { keepLog, LOG_EVERY_MS, LOG_KEEPS_MS, LOG_KEY, openLog, readLog, wayBackLine, type CaptainsLog, type HostedRun, type LogDeps, type Seat } from './captainsLog'
import type { RoomCode } from './roomCode'

// Odile's phone lies face down on the chart table. What stands in the log is what the
// ferry comes back to, so it had better be true.

const DAKY = 'DAKY' as RoomCode
const NAME = 'ab'.repeat(16)
const HOUR = 60 * 60_000

/** One phone: storage that outlives its pages, and a browser that knows which one holds the lock. */
const phone = () => {
  const kept = new Map<string, string>()
  let full = false
  const store = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new DOMException('full', 'QuotaExceededError')
      kept.set(k, v)
    },
    removeItem: (k: string) => void kept.delete(k),
  }
  const holders = new Map<string, symbol>()
  let clock = 1_000_000_000
  const page = (): LogDeps & { close(): void } => {
    const me = Symbol('page')
    return {
      store,
      now: () => clock,
      locks: {
        request: async (name: string, _: LockOptions, held: (lock: Lock | null) => unknown) => {
          if (holders.has(name)) return held(null)
          holders.set(name, me)
          await held({ name, mode: 'exclusive' })
          if (holders.get(name) === me) holders.delete(name)
        },
      } as unknown as LogDeps['locks'],
      close: () => {
        for (const [name, page] of holders) if (page === me) holders.delete(name)
      },
    }
  }
  return { kept, page, later: (ms: number) => void (clock += ms), fill: () => void (full = true) }
}

const seat = (slot: number, name: string, more: Partial<Seat> = {}): Seat => ({ slot, name, token: `t${slot}`, entityId: 900 + slot, ...more })
const run = (more: Partial<HostedRun> = {}): HostedRun => {
  const world = createWorld(7, 1)
  spawnPlayer(world, 0, 5, 5)
  return { world, seed: 7, epoch: 2, crew: [seat(1, 'Bram')], ...more }
}

const line = (r = run(), room = DAKY) => ({ room, caller: NAME, run: r })
const settle = () => new Promise((then) => setTimeout(then))

/** Written by a page that is gone by now. */
const written = async (p: ReturnType<typeof phone>, r = run()): Promise<void> => {
  const log = (await openLog(p.page()))!
  expect(log.write(line(r))).toBe(true)
  log.letGo()
  await settle()
}

describe("the captain's log", () => {
  it('gives back what was put in', async () => {
    const p = phone()
    expect(await readLog(p.page())).toBeUndefined()
    const r = run()
    await written(p, r)
    const entry = (await readLog(p.page()))!
    expect(entry).toMatchObject({ room: 'DAKY', caller: NAME, run: { seed: 7, epoch: 2, crew: [seat(1, 'Bram')] } })
    expect(entry.run.world.entities).toEqual(r.world.entities)
    expect(p.kept.size).toBe(1) // looked at, and not used up: they may choose another button first
  })

  it('is good for an hour, on a clock that may have been set back', async () => {
    for (const [ms, good] of [[LOG_KEEPS_MS, true], [LOG_KEEPS_MS + 1, false], [-HOUR, true], [-25 * HOUR, false]] as const) {
      const p = phone()
      await written(p)
      p.later(ms)
      expect(!!(await readLog(p.page())), `${ms} ms on`).toBe(good)
      expect(p.kept.size).toBe(good ? 1 : 0)
    }
  })

  /** The log as it lies there, open to any pencil. */
  type Page = Record<string, unknown> & { v: number; wire: number; crew: Partial<Seat>[]; world: { levelChecksum: number; gameOver: boolean; entities: { playerCtl?: unknown }[] } }
  const spoil = (change: (j: Page) => void) => async (): Promise<unknown> => {
    const p = phone()
    await written(p)
    const j = JSON.parse(p.kept.get(LOG_KEY)!) as Page
    change(j)
    p.kept.set(LOG_KEY, JSON.stringify(j))
    const entry = await readLog(p.page())
    expect(p.kept.size).toBe(entry ? 1 : 0)
    return entry
  }
  it('sanity: not spoiled, it is read', async () => expect(await spoil(() => {})()).toBeDefined())
  it.each<[string, (j: Page) => void]>([
    ['an older game wrote it', (j) => void (j.v -= 1)],
    ['a newer one did', (j) => void (j.v += 1)],
    ['its friends spoke another protocol', (j) => void (j.wire -= 1)],
    ['no word of when', (j) => void delete j.savedAt],
    ['a code nobody could type', (j) => void (j.room = 'DOOR')],
    ['no code', (j) => void delete j.room],
    ['a name that is none', (j) => void (j.caller = 'Odile')],
    ['a seed that is none', (j) => void (j.seed = '7')],
    ['a crew that is none', (j) => void Object.assign(j, { crew: 'Bram' })],
    ['a friend without a secret', (j) => void (j.crew[0]!.token = '')],
    ['a friend in the captain\'s seat', (j) => void (j.crew[0]!.slot = 0)],
    ['a friend beyond the last seat', (j) => void (j.crew[0]!.slot = 8)],
    ['two friends in one seat', (j) => void j.crew.push(j.crew[0]!)],
    ['nobody at all in the list', (j) => void Object.assign(j.crew, [null])],
    ['no world', (j) => void Object.assign(j, { world: undefined })],
    ['a station that this game would build otherwise', (j) => void (j.world.levelChecksum += 1)],
    ['no captain, dead or alive', (j) => void (j.world.entities = j.world.entities.filter((e) => !e.playerCtl))],
    ['a captain among the fallen who is somebody else', (j) => void Object.assign(j, { fallen: { id: 4, playerCtl: { playerId: 1 } } })],
    ['a run that is over', (j) => void (j.world.gameOver = true)],
  ])('%s: no way back, and the page is torn out', async (_, change) => {
    expect(await spoil(change)()).toBeUndefined()
  })

  it.each(['', 'null', '[]', '{', '"log"', '17'])('somebody else\'s scribble (%j) is no run', async (scribble) => {
    const p = phone()
    p.kept.set(LOG_KEY, scribble)
    expect(await readLog(p.page())).toBeUndefined()
  })

  it('while one page hosts, no other is offered the way back, writes over it or tears it out', async () => {
    const p = phone()
    const first = p.page()
    const log = (await openLog(first))!
    log.write(line())
    const beside = p.page()
    expect(await readLog(beside)).toBeUndefined()
    expect(await openLog(beside)).toBeUndefined()
    expect(p.kept.size).toBe(1)
    first.close()
    expect(await readLog(beside)).toBeDefined()
    expect(await openLog(beside)).toBeDefined() // reading let go of it
  })

  it('a beta keeps its own log: its rooms are not to be found from the game itself', async () => {
    const p = phone()
    await written(p)
    const beta = { ...p.page(), beta: 'pr-351' }
    expect(await readLog(beta)).toBeUndefined()
    const log = (await openLog(beta))!
    expect(log.write(line(run(), 'ZZZZ' as RoomCode))).toBe(true)
    log.close()
    expect((await readLog(p.page()))?.room).toBe('DAKY')
  })

  it('without storage, or a browser that knows its pages apart, there is none', async () => {
    const p = phone()
    const page = p.page()
    expect(await openLog({ ...page, locks: undefined })).toBeUndefined()
    expect(await openLog({ ...page, store: undefined })).toBeUndefined()
    await written(p)
    expect(await readLog({ ...page, locks: undefined })).toBeUndefined()
    expect(await readLog({ ...page, store: undefined })).toBeUndefined()
  })

  it('a full phone says so, and keeps no page that has gone stale', async () => {
    const p = phone()
    const log = (await openLog(p.page()))!
    expect(log.write(line())).toBe(true)
    p.fill()
    expect(log.write(line())).toBe(false)
    expect(p.kept.size).toBe(0)
  })

  it('once closed, nothing is written any more', async () => {
    const p = phone()
    const log = (await openLog(p.page()))!
    log.write(line())
    log.close()
    expect(log.write(line())).toBe(false)
    expect(p.kept.size).toBe(0)
    log.close()
    await settle()
    expect(await openLog(p.page())).toBeDefined()
  })

  it.each<[Seat[], string]>([
    [[], 'Room DAKY, floor 1'],
    [[seat(1, 'Bram')], 'Room DAKY, floor 1, with Bram'],
    [[seat(1, 'Bram'), seat(2, 'Cleo')], 'Room DAKY, floor 1, with Bram and Cleo'],
    [[seat(1, 'Bram'), seat(2, 'Cleo'), seat(3, 'Tam')], 'Room DAKY, floor 1, with Bram, Cleo and Tam'],
    [[seat(1, 'Bram', { left: true }), seat(2, 'Cleo')], 'Room DAKY, floor 1, with Cleo'],
  ])('says who is in it %#', (crew, words) => expect(wayBackLine({ ...line(run({ crew })), savedAt: 0 }, 60_000)).toBe(words))

  it.each([
    [119_999, ''],
    [120_000, ', 2 min ago'],
    [59.9 * 60_000, ', 59 min ago'],
    [-600_000, ''],
  ])('and says so if it is a while since (%i ms)', (ms, words) =>
    expect(wayBackLine({ ...line(), savedAt: 5_000 }, 5_000 + ms)).toBe(`Room DAKY, floor 1, with Bram${words}`))

  it('two tabs are both offered the way back: it is for the one who is quicker', async () => {
    const p = phone()
    await written(p)
    const [one, two] = [p.page(), p.page()]
    // Both menus are up, with the button on them.
    expect(await readLog(one)).toBeDefined()
    expect(await readLog(two)).toBeDefined()
    const taken = (await openLog(two))!
    expect(taken.read()?.room).toBe('DAKY')
    expect(await openLog(one)).toBeUndefined()
    // That run comes to its end, and the slower thumb comes down after all.
    taken.write(undefined)
    two.close()
    const late = (await openLog(one))!
    expect(late.read()).toBeUndefined()
  })
})

describe('when it is written', () => {
  const world = createWorld(7, 1)
  beforeEach(() => void Object.assign(world, { gameOver: false, floor: 1 }))
  const desk = () => {
    let clock = 0
    let news = 'a'
    const idle: (() => void)[] = []
    const lines: (HostedRun | undefined)[] = []
    let shut = false
    const log: CaptainsLog = {
      read: () => undefined,
      write: (page) => {
        if (shut) return false
        lines.push(page?.run)
        return page !== undefined
      },
      close: () => void (shut = true),
      letGo: () => {},
    }
    const r = run()
    const kept = keepLog(log, { room: DAKY, caller: NAME }, () => (world.gameOver ? undefined : r), { news: () => news, now: () => clock, whenIdle: (then) => void idle.push(then) })
    return {
      kept,
      lines,
      r,
      frame: (ms = 16) => {
        clock += ms
        kept.maybeSave(world)
      },
      idle: () => idle.splice(0).forEach((then) => then()),
      waiting: () => idle.length,
      tell: (s: string) => void (news = s),
    }
  }

  it('never inside a frame: asked for once, and done when there is time', () => {
    const d = desk()
    for (let i = 0; i < 100; i++) d.frame()
    expect([d.lines.length, d.waiting()]).toEqual([0, 1])
    d.idle()
    expect(d.lines).toEqual([d.r])
    for (let t = 0; t < LOG_EVERY_MS - 100; t += 16) d.frame()
    expect(d.waiting()).toBe(0)
    d.frame(100)
    d.idle()
    expect(d.lines).toHaveLength(2)
  })

  it('at once worth a line: a new friend', () => {
    const d = desk()
    d.frame()
    d.idle()
    d.tell('b')
    d.frame()
    expect(d.waiting()).toBe(1)
    d.idle()
    d.frame()
    expect([d.lines.length, d.waiting()]).toEqual([2, 0])
  })

  it('down the stairs: written in that very frame, once, whatever else was waiting', () => {
    const d = desk()
    d.frame()
    expect([d.lines.length, d.waiting()]).toEqual([0, 1])
    world.floor = 2
    d.tell('2')
    d.frame()
    expect(d.lines).toEqual([d.r])
    d.idle() // it has been said
    for (let i = 0; i < 100; i++) d.frame()
    expect([d.lines.length, d.waiting()]).toEqual([1, 0])
    world.floor = 3
    d.frame()
    expect(d.lines).toHaveLength(2)
  })

  it('the floor a page wakes up on is no news, however deep', () => {
    world.floor = 6
    const d = desk()
    d.frame()
    expect([d.lines.length, d.waiting()]).toEqual([0, 1])
  })

  it('the last line needs no waiting, and answers for the way back', () => {
    const d = desk()
    expect(d.kept.down).toBe(false)
    expect([d.kept.flush(), d.kept.down]).toEqual([true, true])
    expect(d.lines).toEqual([d.r])
    world.gameOver = true
    expect([d.kept.flush(), d.kept.down]).toEqual([false, false])
  })

  it('the run is lost: torn out in that very frame, once, and written again when the next one begins', () => {
    const d = desk()
    d.frame()
    d.idle()
    world.gameOver = true
    d.frame()
    expect(d.lines).toEqual([d.r, undefined])
    for (let i = 0; i < 1000; i++) d.frame(100)
    expect([d.lines.length, d.waiting()]).toEqual([2, 0])
    world.gameOver = false
    d.frame()
    expect(d.lines.at(-1)).toBe(d.r)
  })

  it('begun again: the next run is written as soon as there is time', () => {
    const d = desk()
    d.frame()
    d.idle()
    d.kept.clear()
    expect(d.lines).toEqual([d.r, undefined])
    d.frame()
    d.idle()
    expect(d.lines).toEqual([d.r, undefined, d.r])
  })

  it('thrown away: the page on its way out finds no log to write in, and says goodbye', () => {
    const d = desk()
    d.frame()
    d.kept.clear(true)
    d.idle()
    d.frame(LOG_EVERY_MS)
    d.idle()
    expect(d.kept.flush()).toBe(false)
    expect(d.lines).toEqual([])
  })

  it('lost while a line was still waiting for its moment: it is not written after the end', () => {
    const d = desk()
    d.frame()
    world.gameOver = true
    d.frame()
    d.idle()
    expect(d.lines.filter(Boolean)).toEqual([])
  })
})
