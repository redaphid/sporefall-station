// Whoever the station had it from. The alarm rose just as high before it said so, so
// every test here asks two things: does the word match the lamp, and is there no word
// without one.

import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity } from '../entity'
import { spawnPlayer } from '../player'
import { spawnNpc } from '../populate'
import { deserializeWorld, serializeWorld } from '../serialize'
import { arm, runTicks, walledRoom, worldFromRows } from '../testkit'
import type { InputCmd, SimEvent } from '../types'
import { addEntity, type World } from '../world'
import { applyDamage, detonate } from './combat'
import { commitMisdeed } from './relationships'

type Blame = Extract<SimEvent, { type: 'alarmBlame' }>
const blames = (w: World): Blame[] => w.events.filter((e): e is Blame => e.type === 'alarmBlame')
const reload = (w: World): World => deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))

/** The mess: Ansel at one end, Ines the settler in the middle, `wardens` over there. */
const mess = (alarm: number, wardens: [x: number, y: number][] = [[13.5, 2.5]]): World => {
  const w = worldFromRows(walledRoom(30, 10), { seed: 5 })
  arm(spawnPlayer(w, 0, 5.5, 5.5), 'rivetDriver')
  spawnNpc(w, 'civilian', 9.5, 5.5).speed = 0
  for (const [x, y] of wardens) spawnNpc(w, 'warden', x, y).speed = 0
  w.alarm = alarm
  return reload(w)
}
const ansel = (w: World): Entity => w.entities.find((e) => e.playerCtl)!
const ines = (w: World): Entity => w.entities.find((e) => e.archetype === 'civilian')!
const guards = (w: World): Entity[] => w.entities.filter((e) => e.archetype === 'warden')

describe('a warden saw it', () => {
  it.each([
    [0, 1, 1],
    [0, 2, 2],
    [1, 1, 2],
    [2, 1, 3],
    [1, 3, 3],
    [2, 3, 3],
  ])('alarm %i, %i of them: one word, for the lamp it reached (%i)', (alarm, many, level) => {
    const w = mess(alarm, [[13.5, 2.5], [13.5, 7.5], [14.5, 5.5]].slice(0, many) as [number, number][])
    commitMisdeed(w, ines(w), ansel(w))
    expect(w.alarm).toBe(level)
    expect(blames(w)).toEqual([{ type: 'alarmBlame', level, cause: 'warden', byId: ansel(w).id, wardens: many, sight: true }])
    // A phone a version behind would read it as "the crew saw the attack".
    expect(w.events.some((e) => e.type === 'alarmRaised')).toBe(false)
  })

  it('other settlers saw it too: they hold it against you, and are not counted', () => {
    const w = mess(0)
    spawnNpc(w, 'civilian', 11.5, 2.5).speed = 0 // runs
    spawnNpc(w, 'shopkeeper', 11.5, 7.5).speed = 0 // does not
    commitMisdeed(w, ines(w), ansel(w))
    expect(blames(w)).toEqual([expect.objectContaining({ level: 1, wardens: 1 })])
    const quiet = mess(0, [])
    spawnNpc(quiet, 'shopkeeper', 11.5, 2.5)
    commitMisdeed(quiet, ines(quiet), ansel(quiet))
    expect([quiet.alarm, blames(quiet)]).toEqual([0, []])
  })

  it('all three lamps lit already: nothing rose, nothing is said', () => {
    const w = mess(3)
    commitMisdeed(w, ines(w), ansel(w))
    expect([w.alarm, blames(w)]).toEqual([3, []])
  })

  it('nobody saw: too far off, dead, or the only warden is the one you hit', () => {
    const far = mess(0, [[25.5, 5.5]])
    commitMisdeed(far, ines(far), ansel(far))
    expect([far.alarm, blames(far)]).toEqual([0, []])

    const dead = mess(0)
    guards(dead)[0].dead = true
    commitMisdeed(dead, ines(dead), ansel(dead))
    expect([dead.alarm, blames(dead)]).toEqual([0, []])

    const alone = mess(0)
    commitMisdeed(alone, guards(alone)[0], ansel(alone))
    expect([alone.alarm, blames(alone)]).toEqual([0, []])
  })

  it('a creature mauls the settler, or you maul a creature: not your doing, and nobody`s business', () => {
    const w = mess(0)
    const brute = spawnNpc(w, 'brute', 8.5, 4.5)
    commitMisdeed(w, ines(w), brute)
    commitMisdeed(w, ines(w), undefined)
    commitMisdeed(w, brute, ansel(w))
    expect([w.alarm, blames(w)]).toEqual([0, []])
  })

  it('with the trigger held in a real room: a word for each lamp, each on its own tick, and the lock on the last', () => {
    const w = mess(0)
    ines(w).health = { hp: 500, max: 500, iframes: 0 }
    const told: string[] = []
    const hold = new Map<number, Partial<InputCmd>>([[0, { attack: true, aimX: 1, aimY: 0 }]])
    let lamps = 0
    for (let i = 0; i < 300; i++) {
      runTicks(w, hold, 1)
      expect(blames(w).length).toBe(w.alarm > lamps ? 1 : 0)
      lamps = w.alarm
      for (const e of w.events) if (e.type === 'alarmBlame' || e.type === 'lockdown') told.push(e.type === 'lockdown' ? 'lock' : `${e.level} by ${(e as { wardens?: number }).wardens}`)
    }
    expect(told).toEqual(['1 by 1', '2 by 1', '3 by 1', 'lock'])
  })

  describe('a wall stops none of them, and then nobody "saw" it', () => {
    /** Ansel and Ines in the left half, a warden in the right; `gap` is what stands at
     * the middle of the wall between them. */
    const halves = (gap: '#' | '.', warden: [number, number]): World => {
      const w = worldFromRows(walledRoom(24, 9).map((row, y) => (y > 0 && y < 8 ? row.slice(0, 11) + (y === 4 ? gap : '#') + row.slice(12) : row)), { seed: 5 })
      spawnPlayer(w, 0, 5.5, 4.5)
      spawnNpc(w, 'civilian', 8.5, 4.5).speed = 0
      spawnNpc(w, 'warden', ...warden).speed = 0
      return w
    }
    const heard = (w: World): Blame[] => (commitMisdeed(w, ines(w), ansel(w)), blames(w))

    it('behind it: heard', () => {
      expect(heard(reload(halves('#', [14.5, 4.5])))).toEqual([expect.objectContaining({ level: 1, wardens: 1, sight: false })])
    })
    it('through the gap: seen', () => {
      expect(heard(reload(halves('.', [14.5, 4.5])))).toEqual([expect.objectContaining({ sight: true })])
    })
    it.each([[false, false], [true, true]])('a hatch in the gap, open: %s', (open, sight) => {
      const w = halves('.', [14.5, 4.5])
      addEntity(w, makeEntity('door', 'door', 11.5, 4.5, 0.5)).door = { open, locked: false, lockLevel: 0 }
      expect(heard(reload(w))).toEqual([expect.objectContaining({ sight })])
    })
    it('one of them with a clear view is enough, whichever comes first', () => {
      for (const flip of [false, true]) {
        const w = halves('#', flip ? [14.5, 4.5] : [3.5, 2.5])
        spawnNpc(w, 'warden', ...((flip ? [3.5, 2.5] : [14.5, 4.5]) as [number, number])).speed = 0
        expect(heard(reload(w))).toEqual([expect.objectContaining({ level: 2, wardens: 2, sight: true })])
      }
    })
    it('it is enough to see who did it: she lies round the corner', () => {
      const w = halves('.', [14.5, 4.5])
      ines(w).pos = { x: 8.5, y: 1.5 }
      expect(heard(reload(w))).toEqual([expect.objectContaining({ sight: true })])
    })
  })

  it('a friend`s doing carries the friend`s name', () => {
    const w = mess(0)
    const cleo = spawnPlayer(w, 1, 6.5, 6.5)
    applyDamage(w, ines(w), 5, 6.5, 6.5, 0, cleo.id)
    expect(blames(w)).toEqual([expect.objectContaining({ byId: cleo.id })])
  })
})

describe('a sealed hatch is forced', () => {
  /** A long room with `hatches` side by side in the middle of it. */
  const corridor = (alarm: number, hatches: Partial<NonNullable<Entity['door']>>[]): World => {
    const w = worldFromRows(walledRoom(30, 7), { seed: 5 })
    spawnPlayer(w, 0, 5.5, 3.5)
    hatches.forEach((hatch, i) => {
      const d = addEntity(w, makeEntity('door', 'door', 10.5 + i, 3.5, 0.5))
      d.door = { open: false, locked: true, lockLevel: 1, ...hatch }
    })
    w.alarm = alarm
    return reload(w)
  }
  const blast = (w: World, by: number, radius = 1.8): void => detonate(w, 11, 3.5, radius, 1, by)

  it.each([
    ['a biolock', { sealKind: 'keycard' as const }],
    ['a power lock', { sealKind: 'power' as const }],
    ['the growth', { overgrown: true, growthHp: 40 }],
  ])('%s: the lamp, and who blew it', (_, hatch) => {
    const w = corridor(1, [hatch])
    blast(w, ansel(w).id)
    expect(w.alarm).toBe(2)
    expect(blames(w)).toEqual([{ type: 'alarmBlame', level: 2, cause: 'hatch', byId: ansel(w).id }])
  })

  it('a plain lock is nobody`s seal: no lamp, no word', () => {
    const w = corridor(0, [{ locked: true }])
    blast(w, ansel(w).id)
    expect(w.entities.find((e) => e.door)!.door!.open).toBe(true)
    expect([w.alarm, blames(w)]).toEqual([0, []])
  })

  it('two at once light two lamps and say two things; at the top the second is not said', () => {
    const two = [{ sealKind: 'keycard' as const }, { sealKind: 'power' as const }]
    const w = corridor(0, two)
    blast(w, ansel(w).id)
    expect(blames(w).map((e) => e.level)).toEqual([1, 2])
    const loud = corridor(2, two)
    blast(loud, ansel(loud).id)
    expect([loud.alarm, blames(loud).map((e) => e.level)]).toEqual([3, [3]])
  })

  it('a barrel that nobody shot: the lamp, and nobody', () => {
    const w = corridor(0, [{ sealKind: 'keycard' }])
    blast(w, 0)
    expect(blames(w)).toEqual([{ type: 'alarmBlame', level: 1, cause: 'hatch', byId: 0 }])
  })
})
