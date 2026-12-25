// Quarantine drill, second row back. The card says a shot bursts into shards on a
// hit, and for a long time that was true and no use to anyone: the shards were born
// inside whoever was hit, and stayed there. These stand somebody behind him.

import { describe, expect, it } from 'vitest'
import { WEAPONS } from '../data/items'
import { modMaxStacks } from '../data/mods'
import { makeEntity, type Entity, type WeaponMod } from '../entity'
import { spawnPlayer } from '../player'
import { mulberry32 } from '../rng'
import { deserializeWorld, serializeWorld } from '../serialize'
import { arm, expectWorldEqual, walledRoom, worldFromRows } from '../testkit'
import { emptyInput } from '../types'
import { addEntity, tickWorld, type World } from '../world'

const LANE = 6.5
/** The one in front, and the row behind him: far enough apart that a round fired
 * down the middle has to go through him to reach them. */
const FRONT = 6
const ROW = [-1.2, -0.8, 0.8, 1.2]

const body = (w: World, x: number, y: number, hp = 1000): Entity => {
  const e = addEntity(w, makeEntity('npc', 'crew', x, y))
  e.health = { hp, max: hp, iframes: 0 }
  return e
}
const hurt = (e: Entity): number => e.health!.max - e.health!.hp

interface Drill { w: World; me: Entity; front: Entity; row: Entity[] }
const drill = (weapon: string, mods: WeaponMod[], rows = walledRoom(20, 13), hp = 1000): Drill => {
  const w = worldFromRows(rows)
  const me = spawnPlayer(w, 0, 4, LANE)
  arm(me, weapon).mods = mods
  return { w, me, front: body(w, FRONT, LANE, hp), row: ROW.map((dy) => body(w, FRONT + 2, LANE + dy)) }
}
/** One pull of the trigger, straight at the one in front, and time for it to land. */
const oneShot = ({ w }: Drill, ticks = 24): void => {
  for (let t = 0; t < ticks; t++) tickWorld(w, new Map([[0, { ...emptyInput(), attack: t === 0, aimX: 1 }]]))
}
const split = (stacks = 1): WeaponMod[] => [{ id: 'split', stacks }]

// A pellet gun's fan reaches the row by itself, so only guns that fire one round can
// show whose shards these are. The Scatter Funnel gets its own count below.
const oneRound = Object.values(WEAPONS).filter((d) => d.kind === 'ranged' && (d.pellets ?? 1) === 1)

describe('Splinter: the shards reach the second row', () => {
  it.each(oneRound.map((d) => d.id))('%s: nobody behind is touched without it, somebody is with it', (weapon) => {
    let plain = 0
    let shards = 0
    for (let roll = 1; roll <= 12; roll++) {
      for (const mods of [[], split()]) {
        const d = drill(weapon, mods)
        d.w.rng = mulberry32(roll * 7919)
        oneShot(d)
        const reached = d.row.some((e) => hurt(e) > 0)
        if (mods.length) shards += Number(reached)
        else plain += Number(reached)
      }
    }
    expect(oneRound.length).toBeGreaterThan(4)
    expect(plain).toBe(0)
    expect(shards).toBeGreaterThanOrEqual(10)
  })

  it('the Scatter Funnel hurts the second row more with it than without', () => {
    const total = (mods: WeaponMod[]): number => {
      let sum = 0
      for (let roll = 1; roll <= 12; roll++) {
        const d = drill('scatterFunnel', mods)
        d.w.rng = mulberry32(roll * 7919)
        oneShot(d)
        sum += d.row.reduce((n, e) => n + hurt(e), 0)
      }
      return sum
    }
    expect(total(split())).toBeGreaterThan(total([]))
  })

  it('the one in front takes the round and not one shard, whatever the stack', () => {
    for (let stacks = 0; stacks <= modMaxStacks('split'); stacks++) {
      const d = drill('rivetDriver', stacks ? split(stacks) : [])
      oneShot(d)
      expect(hurt(d.front), `${stacks} stacks`).toBe(WEAPONS.rivetDriver.damage)
    }
  })

  it('a round that kills the one in front still sends its shards on', () => {
    const d = drill('rivetDriver', split(), undefined, 1)
    oneShot(d)
    expect(d.front.dead).toBe(true)
    expect(d.row.filter((e) => hurt(e) > 0).length).toBeGreaterThan(0)
  })

  it('ADVERSARIAL: a wall behind him keeps the shards out', () => {
    const rows = walledRoom(20, 13).map((r) => `${r.slice(0, FRONT + 1)}#${r.slice(FRONT + 2)}`)
    const d = drill('rivetDriver', split(3), rows)
    oneShot(d)
    expect(hurt(d.front)).toBe(WEAPONS.rivetDriver.damage)
    expect(d.row.map(hurt)).toEqual(ROW.map(() => 0))
  })

  it('ADVERSARIAL: nobody is born out of a shard: the count in the air never passes the card', () => {
    const d = drill('rivetDriver', split(3))
    let most = 0
    for (let t = 0; t < 40; t++) {
      tickWorld(d.w, new Map([[0, { ...emptyInput(), attack: t === 0, aimX: 1 }]]))
      most = Math.max(most, d.w.entities.filter((e) => e.projectile && !e.dead).length)
    }
    expect(most).toBe(6)
    expect(d.w.entities.some((e) => e.projectile && !e.dead)).toBe(false)
  })

  it('saved with the shards in the air, the night ends the same way', () => {
    const d = drill('rivetDriver', split(3))
    let t = 0
    while (d.w.entities.filter((e) => e.projectile).length < 2 && t < 40) tickWorld(d.w, new Map([[0, { ...emptyInput(), attack: t++ === 0, aimX: 1 }]]))
    const back = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(d.w))))
    for (let i = 0; i < 20; i++) for (const w of [d.w, back]) tickWorld(w, new Map())
    expectWorldEqual(back, d.w)
    expect(d.row.some((e) => hurt(e) > 0)).toBe(true)
  })
})

describe('Splinter Shot: the ring leaves whoever it burst on', () => {
  it('shrapnel off one body reaches those standing round him', () => {
    const near = (mods: WeaponMod[]): number => {
      let reached = 0
      for (let roll = 1; roll <= 12; roll++) {
        const d = drill('rivetDriver', mods)
        d.w.rng = mulberry32(roll * 7919)
        const round = [[1, 0], [0.5, 0.9], [0.5, -0.9], [-0.4, 1.1], [-0.4, -1.1]].map(([dx, dy]) => body(d.w, FRONT + dx, LANE + dy))
        oneShot(d)
        reached += round.filter((e) => hurt(e) > 0).length
      }
      return reached
    }
    expect(near([])).toBe(0)
    expect(near([{ id: 'splinterShot', stacks: 1 }])).toBeGreaterThan(12)
  })
})
