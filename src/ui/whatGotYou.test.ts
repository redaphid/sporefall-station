// The inquest. You are flat on your back and there is one question; the answer
// has to hold up whether you stood your ground, bled for a minute, got up and
// went down again, or are hearing about it over a bad radio.

import { describe, expect, it } from 'vitest'
import { createEventLog } from '../app/eventLog'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import type { Blame, SimEvent } from '../game/types'
import { createFallReader, lastBar, type Culprit } from './whatGotYou'

const ME = 7
const MAX = 240

const hit = (hp: number, by?: string, more: Partial<Blame> & { on?: number } = {}): SimEvent => {
  const { on = ME, ...blame } = more
  return { type: 'hit', x: 0, y: 0, targetId: on, amount: hp, ...(by !== undefined && { by }), ...blame }
}
const fell = (id = ME): SimEvent => ({ type: 'death', x: 0, y: 0, entityId: id })
const tally = (fall: readonly Culprit[] | undefined): Record<string, number> | undefined => fall && Object.fromEntries(fall.map((c) => [c.by ?? '?', c.hp]))

/** One player's screen, frame by frame. */
const screen = () => {
  const read = createFallReader()
  const log = createEventLog()
  let tick = 0
  let epoch = 1
  let self: Entity | undefined
  const stand = (down = false, id = ME): void => {
    self = makeEntity('player', 'player', 1, 1)
    self.id = id
    self.health = { hp: 1, max: MAX, iframes: 0 }
    self.playerCtl = { playerId: 0, ...(down && { downed: { bleedTicks: 900, reviveProgress: 0 } }) } as Entity['playerCtl']
  }
  stand()
  const draw = () => read({ self, tick, runEpoch: epoch, events: log.entries.at(-1)?.events ?? [], eventLog: log.entries } as unknown as RenderView)
  const s = {
    /** The sim ticks once for each list, then a frame is drawn. */
    ticks(...lists: SimEvent[][]) {
      for (const events of lists) log.afterTick(++tick, events)
      return draw()
    },
    draw,
    down: () => stand(true),
    up: () => stand(false),
    die: () => ((self!.dead = true), undefined),
    vanish: () => ((self = undefined), undefined),
    become: (id: number) => stand(false, id),
    newRun: (at = 0) => ((epoch += 1), (tick = at), stand()),
  }
  return s
}

describe('the last bar', () => {
  it('counts back from the fall and stops at a full bar', () => {
    expect(lastBar([{ by: 'boss', hp: 200 }, { by: 'brute', hp: 110 }, { by: 'sporeling', hp: 90 }], MAX)).toEqual([
      { by: 'brute', byPlayer: undefined, hp: 110, last: false },
      { by: 'sporeling', byPlayer: undefined, hp: 90, last: true },
      { by: 'boss', byPlayer: undefined, hp: 40, last: false },
    ])
  })

  it('the last blow is the last one, not the worst, and stays marked when its dealer has others', () => {
    const bar = lastBar([{ by: 'sporeling', hp: 5 }, { by: 'brute', hp: 90 }, { by: 'sporeling', hp: 5 }], MAX)
    expect(bar.map((c) => [c.by, c.hp, c.last])).toEqual([['brute', 90, false], ['sporeling', 10, true]])
  })

  it('you, a friend and a stranger are three people, whatever they are made of', () => {
    const bar = lastBar([{ by: 'player', byPlayer: 7, hp: 30 }, { by: 'player', byPlayer: 8, hp: 20 }, { hp: 10 }], MAX)
    expect(bar.map((c) => [c.byPlayer, c.hp])).toEqual([[7, 30], [8, 20], [undefined, 10]])
  })

  it('no blows, no bar, and harmless blows count for nothing', () => {
    expect(lastBar([], MAX)).toEqual([])
    expect(lastBar([{ by: 'brute', hp: 0 }, { by: 'robot', hp: -4 }], MAX)).toEqual([])
    expect(lastBar([{ by: 'brute', hp: 9 }, { by: 'robot', hp: 0 }], MAX)).toMatchObject([{ by: 'brute', last: true }])
    expect(lastBar([{ by: 'brute', hp: 10 }], 0)).toEqual([])
  })
})

describe('reading the fight as it happens', () => {
  it('says nothing while you stand, and everything when you fall', () => {
    const s = screen()
    expect(s.ticks([hit(180, 'brute')])).toBeUndefined()
    s.down()
    expect(tally(s.ticks([hit(70, 'sporeling', { took: 60 }), fell()]))).toEqual({ brute: 180, sporeling: 60 })
  })

  it('counts each blow once, on a slow frame, a paused one and a hundred of them', () => {
    const s = screen()
    s.ticks([hit(10, 'robot')], [], [hit(10, 'robot')], [hit(10, 'robot')])
    for (let i = 0; i < 100; i++) s.draw()
    s.down()
    s.ticks([hit(5, 'robot'), fell()])
    for (let i = 0; i < 100; i++) s.draw()
    expect(tally(s.draw())).toEqual({ robot: 35 })
  })

  it('the water counts too', () => {
    const s = screen()
    s.down()
    const shocked: SimEvent = { type: 'shock', x: 0, y: 0, targetId: ME, amount: 25, by: 'electrified' }
    const leapt: SimEvent = { type: 'shock', x: 0, y: 0, targetId: ME }
    expect(tally(s.ticks([leapt, shocked, fell()]))).toEqual({ electrified: 25 })
  })

  it('nobody else`s troubles', () => {
    const s = screen()
    s.ticks([hit(100, 'brute', { on: 8 }), fell(8)])
    s.down()
    expect(tally(s.ticks([hit(3, 'robot'), hit(50, 'boss', { on: 9 }), fell()]))).toEqual({ robot: 3 })
  })

  it('getting up wipes the slate; the next fall is its own', () => {
    const s = screen()
    s.down()
    s.ticks([hit(240, 'boss'), fell()])
    s.up()
    expect(s.ticks([])).toBeUndefined()
    s.ticks([hit(40, 'robot')])
    s.down()
    expect(tally(s.ticks([hit(30, 'warden'), fell()]))).toEqual({ robot: 40, warden: 30 })
  })

  it('holds from down to dead to the end of the run, even once the body is gone', () => {
    const s = screen()
    s.down()
    s.ticks([hit(240, 'boss'), fell()])
    s.die()
    expect(tally(s.ticks([]))).toEqual({ boss: 240 })
    s.vanish()
    expect(tally(s.ticks([]))).toEqual({ boss: 240 })
  })

  it('a guest who hears of it before they see it still gets told', () => {
    const s = screen()
    expect(tally(s.ticks([hit(240, 'boss'), fell()]))).toEqual({ boss: 240 })
    s.ticks([])
    s.down()
    expect(tally(s.ticks([]))).toEqual({ boss: 240 })
  })

  it('counts the blows of the moment a guest has no body', () => {
    const s = screen()
    s.ticks([hit(100, 'brute')])
    s.vanish()
    s.ticks([hit(20, 'robot')])
    s.down()
    expect(tally(s.ticks([hit(30, 'warden'), fell()]))).toEqual({ brute: 100, warden: 30, robot: 20 })
  })

  it('a new run owes nothing to the old one, at any tick it starts from', () => {
    for (const at of [0, 5000]) {
      const s = screen()
      s.ticks([], [], [], [hit(200, 'boss')])
      s.newRun(at)
      expect(s.draw()).toBeUndefined()
      s.down()
      expect(tally(s.ticks([hit(9, 'robot'), fell()]))).toEqual({ robot: 9 })
    }
  })

  it('another body is another life', () => {
    const s = screen()
    s.ticks([hit(200, 'boss')])
    s.become(12)
    expect(tally(s.ticks([hit(9, 'robot', { on: 12 }), fell(12)]))).toEqual({ robot: 9 })
  })

  it('with no log to read, a frame drawn twice does not count twice', () => {
    const read = createFallReader()
    const self = Object.assign(makeEntity('player', 'player', 1, 1), { id: ME, health: { hp: 9, max: MAX, iframes: 0 } })
    const view = (tick: number, events: SimEvent[]) => ({ self, tick, runEpoch: 1, events }) as unknown as RenderView
    for (let i = 0; i < 5; i++) read(view(1, [hit(10, 'robot')]))
    for (let i = 0; i < 5; i++) read(view(2, [hit(10, 'robot'), fell()]))
    expect(tally(read(view(3, [])))).toEqual({ robot: 20 })
  })

  it('an hour of scratches is still only one bar', () => {
    const s = screen()
    for (let i = 0; i < 5000; i++) s.ticks([hit(1, 'sporeling')])
    s.down()
    expect(tally(s.ticks([hit(40, 'brute'), fell()]))).toEqual({ sporeling: 200, brute: 40 })
  })

  it('a host from before anybody asked: the hp, and no name', () => {
    const s = screen()
    s.down()
    expect(tally(s.ticks([hit(50), fell()]))).toEqual({ '?': 50 })
  })
})
