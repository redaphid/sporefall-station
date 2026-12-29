// @vitest-environment happy-dom
// "FLOOR 4" used to be said while four hands of cards lay over it. Now the lift
// attendant waits until somebody looks up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { createDepthLog } from './deepest'
import { createScreens } from './screens'

const stage = (mark = 0) => {
  const mount = document.createElement('div')
  document.body.replaceChildren(mount)
  const depth = createDepthLog(mark, () => {})
  const screens = createScreens(mount, () => {}, undefined, undefined, undefined, undefined, undefined, undefined, depth)
  const role = (name: string) => mount.querySelector<HTMLElement>(`[data-role="${name}"]`)!
  const me = makeEntity('player', 'player', 10, 10)
  me.id = 1
  me.health = { hp: 100, max: 100, iframes: 0 }
  me.playerCtl = { playerId: 0, cash: 40 } as Entity['playerCtl']
  let tick = 0
  let floor = 1
  const say: string[] = []
  const frame = ({ cards = false, covered = false, over = {}, events = [] as SimEvent[] } = {}): void => {
    for (const ev of events) if (ev.type === 'floorChange') floor = ev.floor
    screens.update(
      { entities: [me], events, tick: ++tick, runEpoch: 1, level: { w: 40, h: 40, exit: { x: 5, y: 5 } }, floor, missionText: '', gameOver: false, self: me, ...over } as unknown as RenderView,
      covered,
      cards,
    )
    vi.advanceTimersByTime(33)
    const now = up()
    if (now !== say.at(-1)) say.push(now ?? '')
  }
  const up = (name = 'banner'): string | undefined => (role(name).style.opacity === '1' ? role(name).textContent! : undefined)
  const run = (ticks: number, opts: Parameters<typeof frame>[0] = {}): void => {
    for (let i = 0; i < ticks; i++) frame(opts)
  }
  frame()
  return { mount, frame, run, up, say, me }
}
const to = (floor: number) => ({ type: 'floorChange', floor }) as SimEvent
const DOORS = { type: 'doorsReleased', count: 4, x: 1, y: 1 } as SimEvent
const BOSS = { type: 'bossReveal', entityId: 9, x: 1, y: 1, maxHp: 320 } as SimEvent
const S = 30

describe('the name of the floor', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    document.body.replaceChildren()
  })

  it('with no cards dealt it is said at once, for as long as it always was', () => {
    const { frame, run, up } = stage()
    frame({ events: [to(2)] })
    expect(up()).toBe('FLOOR 2')
    run(2 * S)
    expect(up()).toBe('FLOOR 2')
    run(S / 2)
    expect(up()).toBeUndefined()
  })

  it('not under the cards, however long they are read; and then once', () => {
    const { frame, run, up, say } = stage()
    frame({ events: [to(4)], cards: true })
    run(40 * S, { cards: true })
    expect(say.filter(Boolean)).toEqual([])
    frame()
    expect(up()).toBe('FLOOR 4')
    run(20 * S)
    expect(say.filter(Boolean)).toEqual(['FLOOR 4'])
  })

  it('a guest hears of the floor a moment before the cards come: said again after them, in the same words', () => {
    const { frame, run, up } = stage(3)
    frame({ events: [to(4)] })
    expect(up()).toBe('FLOOR 4 — DEEPEST YET')
    frame({ cards: true })
    expect(up()).toBeUndefined()
    run(5 * S, { cards: true })
    frame()
    expect(up()).toBe('FLOOR 4 — DEEPEST YET')
  })

  it('a menu opened over the cards does not swallow it', () => {
    const { frame, run, up, say } = stage()
    frame({ events: [to(2)], cards: true })
    run(S, { cards: true, covered: true })
    run(20 * S, { covered: true })
    expect(say.filter(Boolean)).toEqual([])
    frame()
    expect(up()).toBe('FLOOR 2')
  })

  it('lets the news that is up be read, and comes after', () => {
    const { frame, run, up } = stage()
    frame({ events: [to(2)], cards: true })
    frame({ events: [DOORS] })
    expect(up()).toContain('DOORS')
    run(2 * S)
    expect(up()).toContain('DOORS')
    run(S / 2)
    expect(up()).toBe('FLOOR 2')
  })

  it('and the boss his entrance', () => {
    const { frame, run, up } = stage()
    frame({ events: [to(3)], cards: true })
    frame({ events: [BOSS] })
    expect([up('boss-card') !== undefined, up()]).toEqual([true, undefined])
    run(4 * S)
    expect([up('boss-card'), up()]).toEqual([undefined, 'FLOOR 3'])
  })

  it('kept waiting for five seconds, it is no news any more', () => {
    const { frame, run, say } = stage()
    frame({ events: [to(2)], cards: true })
    for (let i = 0; i < 6; i++) {
      frame({ events: [DOORS] })
      run(S)
    }
    run(10 * S)
    expect(say.some((s) => s.startsWith('FLOOR'))).toBe(false)
  })

  it('it does not wait behind the sign that says why nothing moves', () => {
    const { frame, up } = stage()
    const over = { waiting: 'The host went quiet…' }
    frame({ events: [to(2)], cards: true, over })
    frame({ over })
    expect(up()).toBe('FLOOR 2')
  })

  it('two floors in one breath: only the last', () => {
    const { frame, run, say } = stage()
    frame({ events: [to(2)], cards: true })
    frame({ events: [to(3)], cards: true })
    run(5 * S)
    expect(say.filter(Boolean)).toEqual(['FLOOR 3'])
  })

  it('"Run it back" with the cards still up: the old floor is not announced in the new run', () => {
    const { frame, run, say } = stage()
    frame({ events: [to(5)], cards: true })
    run(10 * S, { over: { runEpoch: 2, floor: 1 } })
    expect(say.filter(Boolean)).toEqual([])
  })

  describe('a friend`s phone, where the lift is down before the picture is', () => {
    const dark = { self: undefined, entities: [] }

    it('waits for the picture, and then says how deep it is', () => {
      const { frame, run, say } = stage(1)
      frame({ events: [to(2)], over: dark })
      run(4, { over: dark })
      expect(say.filter(Boolean)).toEqual([])
      frame()
      expect(say.at(-1)).toBe('FLOOR 2 — DEEPEST YET')
      run(20 * S)
      expect(say.filter(Boolean)).toHaveLength(1)
    })

    it.each([2, 3, 9])('and for the number, which comes last of all: a picture of deck %i with the old floor on it', (floor) => {
      const { frame, run, up, say } = stage(1)
      frame({ events: [to(floor)], over: dark })
      run(15, { over: { floor: floor - 1 } })
      expect(up()).toBeUndefined()
      frame()
      expect(up()).toBe(`FLOOR ${floor} — DEEPEST YET`)
      run(5 * S)
      expect(say.filter(Boolean)).toEqual([`FLOOR ${floor} — DEEPEST YET`])
    })

    it('also when their cards come up in between', () => {
      const { frame, run, say } = stage(1)
      frame({ events: [to(2)], over: dark })
      run(4, { over: { floor: 1 } })
      run(4, { over: { floor: 1 }, cards: true })
      run(4, { over: { floor: 1 } })
      run(5 * S)
      expect(say.filter(Boolean)).toEqual(['FLOOR 2 — DEEPEST YET'])
    })

    it('however long that is: ten seconds of a bad line are not old news', () => {
      const { frame, run, up } = stage(1)
      frame({ events: [to(2)], over: dark })
      run(10 * S, { over: dark })
      frame()
      expect(up()).toBe('FLOOR 2 — DEEPEST YET')
    })

    it('over what the last floor was still saying, as everywhere else', () => {
      const { frame, up } = stage(1)
      frame({ events: [DOORS] })
      const old = up()
      expect(old).toBeTruthy()
      frame({ events: [to(2)], over: dark })
      expect(up()).toBe(old)
      frame()
      expect(up()).toBe('FLOOR 2 — DEEPEST YET')
    })

    it('and with cards in the way it waits like any other', () => {
      const { frame, run, up, say } = stage(1)
      frame({ events: [to(2)], over: dark })
      run(60, { cards: true })
      frame({ events: [DOORS] })
      const news = up()
      frame()
      expect(up()).toBe(news) // let it be read
      run(5 * S)
      expect(say.filter(Boolean)).toEqual([news, 'FLOOR 2 — DEEPEST YET'])
    })

    it('they did not come down alive: nobody tells them it is a record', () => {
      const { frame, run, say, me } = stage(1)
      frame({ events: [to(2)], over: dark })
      me.dead = true
      run(5 * S)
      expect(say.join()).not.toContain('DEEPEST')
    })

    it('two floors in the dark: the last, and a new run: none', () => {
      const { frame, up, say } = stage(1)
      frame({ events: [to(2)], over: dark })
      frame({ events: [to(3)], over: dark })
      frame()
      expect(up()).toBe('FLOOR 3 — DEEPEST YET')
      const other = stage(1)
      other.frame({ events: [to(2)], over: dark })
      other.run(S, { over: { runEpoch: 2, floor: 1 } })
      expect(other.say.filter(Boolean)).toEqual([])
      expect(say.filter(Boolean)).toHaveLength(1)
    })
  })

  it('the last screen says how far, and how far ever', () => {
    const { mount, frame, me } = stage(6)
    frame({ events: [to(2)] })
    me.dead = true
    frame({ over: { gameOver: true } })
    expect(mount.querySelector('#stats')!.textContent).toBe('Made it to floor 2 · 40 scrip unspent · your deepest is floor 6')
  })

  it('and in the first run of all, what it always said', () => {
    const { mount, frame, me } = stage()
    frame({ events: [to(2)] })
    me.dead = true
    frame({ over: { gameOver: true } })
    expect(mount.querySelector('#stats')!.textContent).toBe('Made it to floor 2 · 40 scrip unspent')
  })

  describe('for somebody who was not on the stairs', () => {
    // A guest's view carries the newest letter from the host (session.ts); a host's does not.
    const letter = { tick: 900, at: () => undefined }
    const guest = (floor: number, more = {}) => ({ snapshot: letter, floor, ...more })

    const said = (say: string[]): string[] => say.filter(Boolean)

    it('joining on the third floor, they read where they are, once', () => {
      const { run, up, say } = stage(9)
      run(1, { over: guest(3, { runEpoch: 2 }) })
      expect(up()).toBe('FLOOR 3')
      run(20 * S, { over: guest(3, { runEpoch: 2 }) })
      expect(said(say)).toEqual(['FLOOR 3'])
    })

    it('joining on the first, with everybody else, they read nothing', () => {
      const { run, say } = stage(9)
      run(5 * S, { over: guest(1, { runEpoch: 2 }) })
      expect(said(say)).toEqual([])
    })

    it('asleep in a pocket while the others went down two decks: the one they wake on, and not the one between', () => {
      const { run, say } = stage(9)
      run(S, { over: guest(1) })
      run(20 * S, { over: guest(3) })
      expect(said(say)).toEqual(['FLOOR 3'])
    })

    it('the letter overtakes the news of the stairs, and the news comes twice: it is said once', () => {
      const { frame, run, say } = stage(9)
      run(S, { over: guest(1) })
      run(2, { over: guest(2) })
      frame({ events: [to(2)], over: guest(2) })
      run(6 * S, { over: guest(2) })
      frame({ events: [to(2)], over: guest(2) })
      run(6 * S, { over: guest(2) })
      expect(said(say)).toEqual(['FLOOR 2'])
    })

    it('the news of the stairs overtakes the letter: once as well, and when they are there', () => {
      const { frame, run, say, up } = stage(9)
      run(S, { over: guest(1) })
      frame({ events: [to(2)], over: guest(1) })
      run(10, { over: guest(1) })
      expect(up()).toBeUndefined()
      run(10 * S, { over: guest(2) })
      expect(said(say)).toEqual(['FLOOR 2'])
    })

    it('an old story about a deck they have left is not where they are', () => {
      const { frame, run, say } = stage(9)
      run(10 * S, { over: guest(3) })
      frame({ events: [to(2)], over: guest(3) })
      run(6 * S, { over: guest(3) })
      expect(said(say)).toEqual(['FLOOR 3'])
    })

    it('waits for the menu and the cards, like every other', () => {
      const { run, up } = stage(9)
      run(10 * S, { over: guest(3), cards: true })
      expect(up()).toBeUndefined()
      run(3, { over: guest(3) })
      expect(up()).toBe('FLOOR 3')
    })

    it('the run after it begins at the top, and its second floor is news again', () => {
      const { frame, run, say } = stage(9)
      run(10 * S, { over: guest(3) })
      run(S, { over: guest(1, { runEpoch: 2 }) })
      frame({ events: [to(2)], over: guest(2, { runEpoch: 2 }) })
      run(6 * S, { over: guest(2, { runEpoch: 2 }) })
      expect(said(say)).toEqual(['FLOOR 3', 'FLOOR 2'])
    })

    it('says how deep that is, for a phone that has not been there', () => {
      const { run, up } = stage(2)
      run(1, { over: guest(3) })
      expect(up()).toMatch(/^FLOOR 3 .*DEEPEST/i)
    })

    it('a host who picks their run up again has read it in the menu', () => {
      const { run, say } = stage(9)
      run(6 * S, { over: { floor: 3, runEpoch: 2 } })
      expect(said(say)).toEqual([])
    })
  })
})
