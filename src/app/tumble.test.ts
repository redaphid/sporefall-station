// Two old friends clear a room. One goes over a desk, and the other sees it.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { SnapFlags } from '../game/snapshot'
import { isSolidTile } from '../game/levelgen/level'
import { ROLL_COOLDOWN, ROLL_TICKS } from '../game/systems/roll'
import { emptyInput, type InputCmd } from '../game/types'
import { coopRig } from './earshotTestkit'
import { tumble, type Tumble } from './tumble'

const FULL_ROUND = ROLL_TICKS

/** The rolls one phone shows, each as how many ticks into it every frame was. */
const rounds = () => {
  const all: { ages: number[]; way: number }[] = []
  let on = false
  return {
    all,
    see: (e: Entity | undefined, tick: number): void => {
      const roll = e?.playerCtl?.roll
      const now = roll !== undefined && tick < roll.untilTick
      if (now && !on) all.push({ ages: [], way: Math.sign(Math.round(roll.dirX * 1000)) })
      if (now) all[all.length - 1].ages.push(tick - (roll.untilTick - ROLL_TICKS))
      on = now
    },
  }
}

interface Line {
  lag?: (i: number) => number
  loses?: (n: number) => boolean
}

/** The host presses `keys`, by the tick; the friend watches down a `line`. */
const watch = async (line: Line, keys: (t: number) => Partial<InputCmd>, ticks: number, before?: (host: Entity, i: number) => void) => {
  let t = 0
  const rig = await coopRig({
    hostInput: { sample: () => ({ ...emptyInput(), aimX: 0, aimY: 0, ...keys(t++) }) },
    ...(line.loses ? { loses: line.loses } : {}),
  })
  const w = () => rig.hostSession.world
  const host = (es: readonly Entity[]) => es.find((e) => e.playerCtl?.playerId === 0)
  // The room, and nothing in it but the two of them, and seven tiles either way.
  w().entities = w().entities.filter((e) => e.playerCtl)
  w().byId = new Map(w().entities.map((e) => [e.id, e]))
  const { level } = w()
  const open = (x: number, y: number): boolean => Array.from({ length: 45 }, (_, i) => isSolidTile(level, x - 7 + (i % 15), y - 1 + Math.floor(i / 15))).every((s) => !s)
  const at = Array.from({ length: level.w * level.h }, (_, i) => [i % level.w, Math.floor(i / level.w)]).find(([x, y]) => open(x, y))!
  Object.assign(host(w().entities)!.pos, { x: at[0] + 0.5, y: at[1] + 0.5 })
  const [here, there] = [rounds(), rounds()]
  rig.host.readers.push(() => here.see(host(w().entities), w().tick))
  rig.guest.readers.push((v) => there.see(host(v.entities), v.tick))
  await rig.play({ frames: ticks * 2, ...(line.lag ? { lag: line.lag } : {}), before: (i) => before?.(host(w().entities)!, i) })
  return { here: here.all, there: there.all, seen: () => host(rig.guestSession.peekView().entities)! }
}

/** To and fro, a roll in the middle of every leg. */
const everyTwoSeconds = (t: number): Partial<InputCmd> => ({ moveX: Math.floor(t / 60) % 2 ? -0.5 : 0.5, roll: t % 60 === 30 })
const GOOD: Line = { lag: () => 1 }
const TABS: Line = { lag: (i) => 4 + ((i * 7919) % 7) }
const BAD: Line = { lag: (i) => 4 + ((i * 7919) % 17) }
const PATCHY: Line = { lag: (i) => 4 + ((i * 7919) % 7), loses: (n) => n % 3 === 0 }

describe('a teammate who rolls', () => {
  for (const [name, line] of Object.entries({ GOOD, TABS, BAD, PATCHY }))
    it(`goes round once, all the way, and never back, on a ${name.toLowerCase()} line`, async () => {
      const { here, there } = await watch(line, everyTwoSeconds, 300)
      expect(here.length).toBe(5)
      expect(there.length).toBe(here.length)
      for (const { ages } of there) {
        expect(ages[0]).toBeLessThanOrEqual(1)
        expect(ages.at(-1)).toBeGreaterThanOrEqual(FULL_ROUND - 1)
        expect(ages.every((a, i) => i === 0 || a - ages[i - 1] <= 1)).toBe(true)
        expect([...ages].sort((a, b) => a - b)).toEqual(ages)
      }
    })

  it('goes round again for each roll, as soon as they have the breath', async () => {
    const { here, there } = await watch(GOOD, () => ({ moveX: 1, roll: true }), 200)
    expect(here.length).toBeGreaterThan(3)
    expect(there.length).toBe(here.length)
  })

  it('turns the way they go, and not the way they look', async () => {
    for (const [x, aim] of [[1, -1], [-1, 1], [1, 1], [-1, -1]]) {
      const { here, there } = await watch(TABS, (t) => ({ moveX: x, aimX: aim, roll: t === 10 }), 40)
      expect(here.map((r) => r.way)).toEqual([x])
      expect(there.map((r) => r.way), `walking ${x}, aiming ${aim}`).toEqual([x])
    }
  })

  it('from standing still goes where they look', async () => {
    const { there } = await watch(GOOD, (t) => ({ aimX: -1, roll: t === 30 }), 60)
    expect(there.map((r) => r.way)).toEqual([-1])
  })

  it('and is knocked flat is flat, not still going round', async () => {
    let flat = -1
    const { there, seen } = await watch(GOOD, (t) => ({ moveX: 1, roll: t === 30 }), 60, (host, i) => {
      if (flat < 0 && host.playerCtl!.roll) flat = i + 14
      if (i !== flat) return
      host.playerCtl!.roll = undefined
      host.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    })
    expect(there).toHaveLength(1)
    expect(there[0].ages.at(-1)).toBeLessThan(FULL_ROUND - 1)
    expect(seen().playerCtl!.downed).toBeDefined()
    expect(seen().playerCtl!.roll).toBeUndefined()
  })

  it('and does not, does not', async () => {
    const { there } = await watch(BAD, () => ({ moveX: 1 }), 120)
    expect(there).toEqual([])
  })
})

describe('one word at a time', () => {
  const HERE = { x: 5, y: 5 }
  const word = (flags: number, x = 5, y = 5) => ({ x, y, facing: 0, flags })
  const ROLLING = word(SnapFlags.Rolling)
  const OVER = word(0)
  const begun = (tick: number): Tumble => tumble(undefined, ROLLING, HERE, tick)!

  it('starts the round on the first of them, and leaves the rest be', () => {
    const roll = begun(100)
    expect(roll).toEqual({ untilTick: 100 + ROLL_TICKS, cooldownUntilTick: 100 + ROLL_TICKS + ROLL_COOLDOWN, dirX: 1, dirY: 0 })
    for (let t = 100; t < 100 + ROLL_TICKS * 2; t++) expect(tumble(roll, ROLLING, HERE, t), `${t}`).toBe(roll)
  })

  it('takes one long after for the next roll', () => {
    // The first was heard of as it ended, and then the line went dead.
    expect(tumble(begun(100), ROLLING, HERE, 100 + ROLL_COOLDOWN + 1)!.untilTick).toBe(100 + ROLL_COOLDOWN + 1 + ROLL_TICKS)
  })

  it('"it is over" lets the round they are in finish', () => {
    const roll = begun(100)
    for (let age = 0; age < ROLL_TICKS * 3; age++) expect(tumble(roll, OVER, HERE, 100 + age), `${age} ticks in`).toBe(age < ROLL_TICKS ? roll : undefined)
    expect(tumble(undefined, OVER, HERE, 100)).toBeUndefined()
  })

  it('heads where they went since the last one, on the level or not', () => {
    const { dirX, dirY } = tumble(undefined, word(SnapFlags.Rolling, 2, 9), HERE, 0)!
    expect([dirX, dirY]).toEqual([-0.6, 0.8])
  })

  it('"down" is the last of it, whatever else it says', () => {
    for (const also of [0, SnapFlags.Rolling]) for (const age of [0, 5, 8, 11]) expect(tumble(begun(100), word(SnapFlags.Downed | also), HERE, 100 + age)).toBeUndefined()
  })
})
