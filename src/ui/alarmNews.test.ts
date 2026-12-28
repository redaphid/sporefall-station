// @vitest-environment happy-dom
//
// "I never saw anybody!" No. But somebody saw Ansel, from the end of the passage, and
// for a year the only answer the station gave them was a lamp.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { coopRig } from '../app/earshotTestkit'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { walledRoom, worldFromRows } from '../game/testkit'
import type { SimEvent } from '../game/types'
import { addEntity, type World } from '../game/world'
import { alarmNews } from './alarmNews'
import { createScreens } from './screens'

const body = (id: number, slot?: number): Entity => {
  const e = makeEntity(slot === undefined ? 'npc' : 'player', slot === undefined ? 'lobber' : 'player', 10, 10)
  e.id = id
  e.health = { hp: 100, max: 100, iframes: 0 }
  if (slot !== undefined) e.playerCtl = { playerId: slot, cash: 0 } as Entity['playerCtl']
  return e
}
const [ansel, odile, cleo, lobber] = [body(1, 0), body(2, 1), body(3, 2), body(9)]
const room = (self: Entity | undefined, sofa: number[] = []) => ({ self, sofa, entities: [ansel, odile, cleo, lobber] })
const saw = (byId: number, level = 1, wardens = 1, sight = true): SimEvent => ({ type: 'alarmBlame', level, cause: 'warden', byId, wardens, sight })
const hatch = (byId: number, level = 1): SimEvent => ({ type: 'alarmBlame', level, cause: 'hatch', byId })
const LOCK: SimEvent = { type: 'lockdown' }

describe('the line', () => {
  it.each([
    ['your own doing', saw(1), room(ansel), 'ALARM 1/3 — A WARDEN SAW WHAT YOU DID'],
    ['two of them, two lamps', saw(1, 2, 2), room(ansel), 'ALARM 2/3 — 2 WARDENS SAW WHAT YOU DID'],
    ['a friend`s, on your phone', saw(2, 2), room(ansel), 'ALARM 2/3 — A WARDEN SAW WHAT P2 DID'],
    ['the same, on theirs', saw(2, 2), room(odile), 'ALARM 2/3 — A WARDEN SAW WHAT YOU DID'],
    ['one sofa: "you" is nobody there', saw(1), room(ansel, [0, 1]), 'ALARM 1/3 — A WARDEN SAW WHAT P1 DID'],
    ['and the one beside', saw(2), room(ansel, [0, 1]), 'ALARM 1/3 — A WARDEN SAW WHAT P2 DID'],
    ['on the sofa, somebody who is not', saw(3), room(ansel, [0, 1]), 'ALARM 1/3 — A WARDEN SAW WHAT P3 DID'],
    ['whoever it was has left', saw(77), room(ansel), 'ALARM 1/3 — A WARDEN SAW IT ALL'],
    ['through a wall', saw(1, 1, 1, false), room(ansel), 'ALARM 1/3 — A WARDEN HEARD WHAT YOU DID'],
    ['two of them behind it', saw(77, 2, 2, false), room(ansel), 'ALARM 2/3 — 2 WARDENS HEARD IT ALL'],
    ['your hatch', hatch(1), room(ansel), 'ALARM 1/3 — YOU FORCED A HATCH'],
    ['a friend`s hatch', hatch(2, 3), room(ansel), 'ALARM 3/3 — P2 FORCED A HATCH'],
    ['a barrel`s', hatch(0), room(ansel), 'ALARM 1/3 — A HATCH WAS FORCED'],
    ['a creature`s', hatch(9), room(ansel), 'ALARM 1/3 — A HATCH WAS FORCED'],
    ['nobody at this screen has a body yet', saw(1), room(undefined), 'ALARM 1/3 — A WARDEN SAW WHAT P1 DID'],
    ['what was heard, as before', { type: 'alarmRaised', level: 2, cause: 'gunfire' } as SimEvent, room(ansel), 'ALARM 2/3 — THE CREW HEARD GUNFIRE'],
    ['what the crew saw, as before', { type: 'alarmRaised', level: 2, cause: 'attack' } as SimEvent, room(ansel), 'ALARM 2/3 — THE CREW SAW THE ATTACK'],
  ])('%s', (_, ev, view, words) => {
    expect(alarmNews(ev, view)).toBe(words)
  })

  it('nothing for any other news, nor for a cause that only a newer host knows', () => {
    expect(alarmNews(LOCK, room(ansel))).toBeUndefined()
    expect(alarmNews({ type: 'powerCut', wing: 'a', byId: 1 }, room(ansel))).toBeUndefined()
    expect(alarmNews({ ...saw(1), cause: 'a parrot' } as unknown as SimEvent, room(ansel))).toBeUndefined()
  })

  it('a host that counts wrong is not repeated', () => {
    expect(alarmNews(saw(1, 9), room(ansel))).toBe('ALARM 3/3 — A WARDEN SAW WHAT YOU DID')
    expect(alarmNews({ ...saw(1), level: '<b>', wardens: '<b>' } as unknown as SimEvent, room(ansel))).toBe('ALARM 0/3 — A WARDEN SAW WHAT YOU DID')
  })
})

const stage = () => {
  const mount = document.createElement('div')
  document.body.replaceChildren(mount)
  const screens = createScreens(mount, () => {})
  let tick = 0
  const frame = (events: SimEvent[] = [], over: Partial<RenderView> = {}): void => {
    screens.update({ ...room(ansel), events, tick: ++tick, runEpoch: 1, level: { w: 40, h: 40, exit: { x: 5, y: 5 } }, floor: 3, missionText: '', gameOver: false, ...over } as unknown as RenderView)
    vi.advanceTimersByTime(33)
  }
  const up = (name: string): string | undefined => {
    const el = mount.querySelector<HTMLElement>(`[data-role="${name}"]`)!
    return el.style.opacity === '1' ? el.textContent! : undefined
  }
  frame()
  return { frame, up, said: () => [up('banner'), up('toast')] }
}
const SEALED = 'LOCKDOWN — THE LAUNCH BAY IS SEALED'
const MINE = 'ALARM 3/3 — A WARDEN SAW WHAT YOU DID'

describe('on the screen', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    document.body.replaceChildren()
  })

  it('one lamp, one banner, in the middle; the next lamp takes its place', () => {
    const { frame, said } = stage()
    frame([saw(1)])
    expect(said()).toEqual(['ALARM 1/3 — A WARDEN SAW WHAT YOU DID', undefined])
    for (let i = 0; i < 17; i++) frame()
    frame([saw(1, 2)])
    expect(said()).toEqual(['ALARM 2/3 — A WARDEN SAW WHAT YOU DID', undefined])
    vi.advanceTimersByTime(2300)
    expect(said()).toEqual([undefined, undefined])
  })

  it.each([
    ['as the sim tells it', [saw(1, 3), LOCK]],
    ['as a guest may catch up on it', [LOCK, saw(1, 3)]],
  ])('the third lamp is the lock: the lock in the middle, and why below it (%s)', (_, events) => {
    const { frame, said } = stage()
    frame(events)
    expect(said()).toEqual([SEALED, MINE])
    vi.advanceTimersByTime(2100)
    expect(said()).toEqual([SEALED, MINE]) // time to read both
    vi.advanceTimersByTime(200)
    expect(said()).toEqual([undefined, undefined])
  })

  it('gunfire that brings the lock down is named too', () => {
    const { frame, said } = stage()
    frame([{ type: 'alarmRaised', level: 3, cause: 'gunfire' }, LOCK])
    expect(said()).toEqual([SEALED, 'ALARM 3/3 — THE CREW HEARD GUNFIRE'])
  })

  it('there is one line below: you are down, or the boss has the middle. Then it is the lock`s', () => {
    const down = stage()
    ansel.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    try {
      down.frame([saw(1, 3), LOCK])
      expect(down.said()).toEqual([undefined, SEALED])
    } finally {
      delete ansel.playerCtl!.downed
    }
    const his = stage()
    his.frame([{ type: 'bossReveal', entityId: 9, x: 1, y: 1, maxHp: 320 }])
    his.frame([saw(1, 3), LOCK])
    expect(his.said()).toEqual([undefined, SEALED])
  })

  it('two rises on one tick: the higher one', () => {
    const { frame, said } = stage()
    frame([hatch(1, 1), hatch(1, 2)])
    expect(said()).toEqual(['ALARM 2/3 — YOU FORCED A HATCH', undefined])
  })

  it('the finale rings over it: you won is said last', () => {
    const { frame, said } = stage()
    frame([saw(1, 2), { type: 'stationAlert', focusId: 1, doorsOpened: 9, hunters: 3 }])
    expect(said()).toEqual(['STATION ALERT — GET TO THE LAUNCH BAY', undefined])
  })

  it('an older host says nothing of it, and nothing is made up', () => {
    const { frame, said } = stage()
    frame([], { alarm: 1 })
    expect(said()).toEqual([undefined, undefined])
  })
})

describe('between two phones', () => {
  /** A rivet of `by`'s, on its way into the settler. */
  const rivet = (w: World, by: Entity): void => {
    const shot = addEntity(w, makeEntity('projectile', 'bullet', 8, 2.5, 0.1))
    shot.vel = { x: 14, y: 0 }
    shot.projectile = { ownerId: by.id, damage: 5, ttl: 30 }
  }

  it('each reads who it was, once: "you" on the one, a name on the other', async () => {
    const rig = await coopRig({
      makeWorld: () => {
        const w = worldFromRows(walledRoom(24, 9), { seed: 5 })
        const ines = spawnNpc(w, 'civilian', 9.5, 2.5)
        ines.health = { hp: 500, max: 500, iframes: 0 }
        ines.speed = 0
        spawnNpc(w, 'warden', 14.5, 2.5).speed = 0
        return w
      },
    })
    const w = rig.hostSession.world
    const [host, guest] = w.entities.filter((e) => e.playerCtl)
    const read: Record<'host' | 'guest', string[]> = { host: [], guest: [] }
    for (const who of ['host', 'guest'] as const) {
      const seen = new Set<object>()
      rig[who].readers.push((v) => {
        for (const t of v.eventLog!) if (!seen.has(t)) read[who].push(...(seen.add(t), t.events).flatMap((e) => alarmNews(e, v) ?? []))
      })
    }
    await rig.play({ frames: 20 })
    rivet(w, host)
    await rig.play({ frames: 60 })
    rivet(w, guest)
    await rig.play({ frames: 60 })
    expect(w.alarm).toBe(2)
    expect(read).toEqual({
      host: ['ALARM 1/3 — A WARDEN SAW WHAT YOU DID', 'ALARM 2/3 — A WARDEN SAW WHAT P2 DID'],
      guest: ['ALARM 1/3 — A WARDEN SAW WHAT P1 DID', 'ALARM 2/3 — A WARDEN SAW WHAT YOU DID'],
    })
  })
})
