// What the alarm lamps say, and whether it is true. The first block pins the
// words; the rest runs the real systems on hand-laid decks and checks that each
// claim (and each silence) is what the station actually does.

import { describe, expect, it } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { LOCKDOWN_ALARM, LOCKDOWN_TICKS, exitSealed, lockdownView, seeAttackOnPlayer } from '../game/systems/alarm'
import { detonate } from '../game/systems/combat'
import { spawnObject, useObject } from '../game/systems/objects'
import { commitMisdeed } from '../game/systems/relationships'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { InputCmd } from '../game/types'
import { addEntity, type World } from '../game/world'
import { alarmLevel, alarmMark } from './alarmModel'

const said = (alarm: unknown) => alarmMark({ alarm: alarm as number })

describe('what the lamps say', () => {
  it('says nothing on a calm floor', () => {
    expect(said(0)).toBeUndefined()
    expect(said(undefined), 'before the host has said').toBeUndefined()
  })

  it('counts one lamp per level, and prices the only level that costs anything', () => {
    expect(said(1)).toEqual({ level: 1, cost: '2 more alarms seal\nthe Launch Bay' })
    expect(said(2)).toEqual({ level: 2, cost: '1 more alarm seals\nthe Launch Bay' })
    expect(said(3), 'nothing left to raise, and the mission line owns the lockdown').toEqual({ level: 3 })
  })

  it.each([
    [-1, 0],
    [-1e9, 0],
    [0.9, 0],
    [1.9, 1],
    [2.999, 2],
    [4, 3],
    [255, 3],
    [1e300, 3],
    [NaN, 0],
    [Infinity, 0],
    ['2', 0],
    [null, 0],
    [{}, 0],
    [[3], 0],
    [true, 0],
  ])('a peer that sends %j lights %i', (raw, lit) => {
    expect(alarmLevel(raw)).toBe(lit)
    expect(said(raw)?.level ?? 0).toBe(lit)
  })

  it('leaves the lockdown to the mission line and the toast', () => {
    for (let level = 0; level <= 3; level++) expect(said(level)?.cost ?? '').not.toMatch(/lockdown|sealed/i)
  })
})

const FIRE: Partial<InputCmd> = { attack: true, aimX: 1, aimY: 0 }
const IDLE: Partial<InputCmd> = {}
const act = (w: World, cmd: Partial<InputCmd>, n: number): World => runTicks(w, new Map([[0, cmd]]), n)
const reload = (w: World): World => deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
const diver = (w: World): Entity => w.entities.find((e) => e.playerCtl)!

/** Mess deck, third bell: one diver, and Auntie Brine mending nets where she can
 * hear a shot but never stops one. The canister is still in its cage. */
const messDeck = (alarm: number, over: { hostile?: boolean } = {}): World => {
  const w = worldFromRows(walledRoom(34, 9), { hostile: over.hostile ?? false })
  spawnPlayer(w, 0, 16.5, 3.5)
  spawnNpc(w, 'civilian', 10.5, 6.5).speed = 0
  w.mission = { template: 'steal', complete: false, exitUnlocked: false, description: 'Extract the canister' }
  w.alarm = alarm
  return reload(w)
}

/** Every way a crew can raise the alarm by one, driven the way the sim drives it.
 * Two of the five make no noise, and in one the crew is the victim. */
const WAYS_UP: [string, (w: World) => void][] = [
  ['gunfire someone hears', (w) => {
    const from = w.alarm
    for (let i = 0; i < 30 * 60 && w.alarm === from; i++) act(w, FIRE, 1)
  }],
  ['Auntie sees something bite you', (w) => {
    const beast = spawnNpc(w, 'brute', 17.5, 3.5)
    const from = w.alarm
    diver(w).pos = { x: 12.5, y: 6.5 } // where she can see it
    for (let i = 0; i < 20 && w.alarm === from; i++) seeAttackOnPlayer(w, diver(w), beast.id)
  }],
  ['a warden sees you hit her', (w) => {
    spawnNpc(w, 'warden', 13.5, 5.5)
    commitMisdeed(w, w.entities.find((e) => e.archetype === 'civilian')!, diver(w))
  }],
  ['a wing loses power', (w) => {
    const breaker = spawnObject(w, 'generator', 20.5, 3.5)
    breaker.wing = 'wing1'
    useObject(w, diver(w), breaker)
  }],
  ['a sealed hatch blown open', (w) => {
    const hatch = addEntity(w, makeEntity('door', 'door', 28.5, 3.5, 0.5))
    hatch.door = { open: false, locked: true, lockLevel: 2, sealKind: 'keycard', keyId: 'keycard.wing1', wing: 'wing1' }
    detonate(w, 28.5, 3.5, 1.8, 40, diver(w).id)
  }],
]

describe('"N more alarms seal the Launch Bay" is what the station does', () => {
  it('level 1 and level 2 cost nothing by themselves', () => {
    for (const alarm of [1, 2]) {
      const w = act(messDeck(alarm), IDLE, 60)
      expect(w.alarm).toBe(alarm)
      expect(exitSealed(w), `level ${alarm}`).toBe(false)
      expect(lockdownView(w)).toBeUndefined()
    }
  })

  it.each(WAYS_UP)('%s: two of them from level 1, one from level 2', (_name, raise) => {
    const w = messDeck(1)
    raise(w)
    act(w, IDLE, 1)
    expect([w.alarm, exitSealed(w)]).toEqual([2, false])

    const last = messDeck(2)
    raise(last)
    act(last, IDLE, 1)
    expect([last.alarm, exitSealed(last)]).toEqual([LOCKDOWN_ALARM, true])
  })

  it('the seal is the kind that bites: it holds the bay for the whole cycle once the prize is in hand', () => {
    const w = messDeck(LOCKDOWN_ALARM)
    act(w, IDLE, 1)
    diver(w).loadout!.inventory.push({ itemId: 'canister', qty: 1 })
    act(w, IDLE, 1)
    expect(w.mission.complete).toBe(true)
    expect(lockdownView(w)?.secondsLeft).toBe(LOCKDOWN_TICKS / 30)
  })

  it('the finale is the one way to 3 that seals nothing, and the mark then claims nothing', () => {
    const w = messDeck(2)
    diver(w).loadout!.inventory.push({ itemId: 'canister', qty: 1 })
    act(w, IDLE, 2)
    expect(w.alarm).toBe(3)
    expect(exitSealed(w)).toBe(false)
    expect(lockdownView(w)).toBeUndefined()
    expect(alarmMark(w)).toEqual({ level: 3 })
  })
})

// `behaviors.ts` reads alarm 2 as "wardens are hostile", but nothing comes of it.
// A real run is `hostile: true`, where a warden attacks on sight from the first
// tick; on a peaceful stage the warden holds no hate, so his battle score stays 0
// and he strolls on at any level. Selling the turn as a cost of level 2 would be a
// lie. If the sim ever makes it true, this fails and the words need a new line.
describe('why the lamps do not mention the wardens', () => {
  /** A warden six tiles down the passage from the diver, in plain sight. */
  const passage = (alarm: number, hostile: boolean): World => {
    const w = worldFromRows(walledRoom(24, 7), { hostile })
    spawnPlayer(w, 0, 5.5, 3.5)
    spawnNpc(w, 'warden', 11.5, 3.5)
    w.alarm = alarm
    return reload(w)
  }
  const hunts = (w: World): boolean => {
    act(w, IDLE, 90)
    return w.entities.find((e) => e.archetype === 'warden')!.ai!.targetId === diver(w).id
  }

  it.each([0, 1, 2, 3])('level %i: he hunts in a real run, and strolls on a peaceful stage', (alarm) => {
    expect(hunts(passage(alarm, true))).toBe(true)
    expect(hunts(passage(alarm, false))).toBe(false)
  })
})

it('one blow in front of two wardens jumps two levels with no toast, so the lamps are the only word of it', () => {
  const w = messDeck(0)
  spawnNpc(w, 'warden', 13.5, 5.5)
  spawnNpc(w, 'warden', 14.5, 6.5)
  w.events.length = 0
  commitMisdeed(w, w.entities.find((e) => e.archetype === 'civilian')!, diver(w))
  expect(w.events.filter((e) => e.type === 'alarmRaised')).toEqual([])
  expect(alarmMark(w)).toEqual({ level: 2, cost: '1 more alarm seals\nthe Launch Bay' })
})

it('a RenderView is all the mark needs', () => {
  const view = { alarm: 2 } as RenderView
  expect(alarmMark(view)?.level).toBe(2)
})
