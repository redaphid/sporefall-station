import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { loadFixture, loadFixtureJson } from '../game/fixtures'
import type { World } from '../game/world'
import { tickWorld } from '../game/world'
import { createScriptedInput, SCRIPTS, scriptTicks, type ScriptStep } from './scripted'

/** e2e/lockpick-progression.mjs without a browser: a mission behind three locks can be
 * finished. The film asks the same questions of the same run, and takes minutes. */

const OUTER = [21.5, 11.5]
const INNER = [19.5, 11.5]
const CHAMBER = [7.5, 13.5]

const doorAt = (w: World, [x, y]: number[]): Entity => w.entities.find((e) => e.door && e.pos.x === x && e.pos.y === y)!
const canister = (w: World): Entity | undefined => w.entities.find((e) => e.pickup?.itemId === 'canister' && !e.dead)

const play = (steps: ScriptStep[]) => {
  const w = loadFixture('bunker-salvage')
  const me = w.entities.find((e) => e.playerCtl)!
  const src = createScriptedInput(steps)
  const log: { tick: number; what: string; hp: number }[] = []
  for (let t = 0; t < scriptTicks(steps) + 5; t++) {
    tickWorld(w, new Map([[0, src.sample()]]))
    for (const e of w.events) if (['pickStart', 'pickCancel', 'doorToggle', 'doorBreach', 'missionComplete'].includes(e.type)) log.push({ tick: w.tick, what: e.type, hp: me.health!.hp })
  }
  return { w, me, log, carries: me.loadout!.inventory.some((i) => i.itemId === 'canister') }
}

/** Tiles somebody on foot can come to while these doors are open. */
const reach = (w: World, open: number[][]): Set<string> => {
  const { w: across, solid } = w.level
  const shut = new Set(w.entities.filter((e) => e.door && !open.some(([x, y]) => e.pos.x === x && e.pos.y === y)).map((e) => `${Math.floor(e.pos.x)},${Math.floor(e.pos.y)}`))
  const from = w.entities.find((e) => e.playerCtl)!.pos
  const seen = new Set([`${Math.floor(from.x)},${Math.floor(from.y)}`])
  for (const at of seen) {
    const [x, y] = at.split(',').map(Number)
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const next = `${x + dx},${y + dy}`
      if (!solid[(y + dy) * across + x + dx] && !shut.has(next)) seen.add(next)
    }
  }
  return seen
}

describe('the bunker save', () => {
  it('brings its own map, so that no generator can move the doors away from the script', () => {
    const { level } = loadFixtureJson('bunker-salvage')
    expect(level?.rows).toHaveLength(24)
    const w = loadFixture('bunker-salvage')
    for (const at of [OUTER, INNER, CHAMBER]) expect(doorAt(w, at)?.door, String(at)).toMatchObject({ open: false, locked: true, lockLevel: 2 })
  })

  it('has the canister behind all three: with any one of them shut there is no way in', () => {
    const w = loadFixture('bunker-salvage')
    const { x, y } = canister(w)!.pos
    const it = `${Math.floor(x)},${Math.floor(y)}`
    expect(reach(w, [OUTER, INNER, CHAMBER]).has(it)).toBe(true)
    for (const open of [[], [OUTER], [OUTER, INNER], [OUTER, CHAMBER], [INNER, CHAMBER]]) expect(reach(w, open).has(it), `open: ${JSON.stringify(open)}`).toBe(false)
  })
})

describe('the run of the film', () => {
  it('picks two locks, blows the third open and brings the canister out: the way off the floor opens', () => {
    const { w, me, log, carries } = play(SCRIPTS['bunker-salvage'])
    expect(log.map((e) => e.what)).toEqual(['pickStart', 'doorToggle', 'pickStart', 'doorToggle', 'doorBreach', 'missionComplete'])
    for (const at of [OUTER, INNER, CHAMBER]) expect(doorAt(w, at).door, String(at)).toMatchObject({ open: true, locked: false })
    expect(carries).toBe(true)
    expect(canister(w)).toBeUndefined()
    expect(w.mission).toMatchObject({ complete: true, exitUnlocked: true })
    expect(w.gameOver).toBe(false)
    expect(me.playerCtl!.downed).toBeUndefined()
  })

  it('costs three and a half seconds a lock, and some blood for the loud one', () => {
    const { log } = play(SCRIPTS['bunker-salvage'])
    const [first, opened, second, reopened, breach] = log
    expect(opened.tick - first.tick).toBe(105)
    expect(reopened.tick - second.tick).toBe(105)
    expect([first.hp, reopened.hp]).toEqual([120, 120])
    expect(breach.hp).toBeLessThan(120)
    expect(breach.hp).toBeGreaterThan(0)
  })

  it('each beat falls where the film takes its picture', () => {
    const { log } = play(SCRIPTS['bunker-salvage'])
    const [first, opened, second, reopened, breach, done] = log.map((e) => e.tick)
    // 03-picking-ring, 04-outer-open, 05-picking-inner, 07-grenade-breach, 09-mission-complete
    expect(first).toBeLessThan(190)
    expect([opened > 190, opened < 248]).toEqual([true, true])
    expect([second < 335, reopened > 335]).toEqual([true, true])
    expect([breach < 538, breach > 520]).toEqual([true, true])
    expect(done).toBeLessThan(690)
  })

  it.each([0, 1])('with one pick too few (press %i missing) the inner door stays shut, and the mission open', (which) => {
    let press = -1
    const { w, log, carries } = play(SCRIPTS['bunker-salvage'].map((s) => (s.interact && ++press === which ? { ...s, interact: false } : s)))
    expect(log.filter((e) => e.what === 'doorToggle')).toHaveLength(1)
    expect(doorAt(w, INNER).door).toMatchObject({ open: false, locked: true })
    expect(carries).toBe(false)
    expect(w.mission).toMatchObject({ complete: false, exitUnlocked: false })
  })

  it('without the grenade the chamber stays shut', () => {
    const { w, carries } = play(SCRIPTS['bunker-salvage'].map((s) => ({ ...s, special: false })))
    expect(doorAt(w, INNER).door!.open).toBe(true)
    expect(doorAt(w, CHAMBER).door).toMatchObject({ open: false, locked: true })
    expect(carries).toBe(false)
  })
})
