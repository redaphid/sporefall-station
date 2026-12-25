// The `lifesteal` event is the sim telling the HUD "this much blood really
// reached the bar" (issue #11). The HUD flashes on nothing else, so the event may
// never claim hp the shooter did not gain, and must never be the cause of any.
//
// The shift log's last page belongs to Odile Marsh, dredge crew, who swore her
// rivet driver was drinking.

import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity } from '../entity'
import { spawnPlayer } from '../player'
import { deserializeWorld, serializeWorld } from '../serialize'
import { arm, expectWorldEqual, runTicks, walledRoom, worldFromRows } from '../testkit'
import type { SimEvent } from '../types'
import { addEntity, type World } from '../world'
import { REGEN_CALM_TICKS } from './regen'
import { applyStatus } from './statusFx'

type Payout = Extract<SimEvent, { type: 'lifesteal' }>

const MAX = 120
const FRAC_2 = 0.3 / 1.3 // two Vampiric stacks

const foeAt = (w: World, x: number, y: number, physical?: number): Entity => {
  const foe = addEntity(w, makeEntity('npc', 'civilian', x, y))
  foe.health = { hp: 10000, max: 10000, iframes: 0 }
  if (physical !== undefined) foe.resist = { physical }
  return foe
}

/** Odile with a two-stack Vampiric rivet driver, and one foe four tiles off. */
const dredge = (hp: number, physical?: number): { w: World; odile: Entity; foe: Entity } => {
  const w = worldFromRows(walledRoom(24, 12), { seed: 11 })
  const odile = spawnPlayer(w, 0, 4.5, 5.5)
  odile.health = { hp, max: MAX, iframes: 0 }
  arm(odile, 'rivetDriver').mods = [{ id: 'lifesteal', stacks: 2 }]
  return { w, odile, foe: foeAt(w, 8.5, 5.5, physical) }
}

const payouts = (w: World): Payout[] => w.events.filter((e): e is Payout => e.type === 'lifesteal')

const FIRE = { attack: true, aimX: 1, aimY: 0 }

/** Shoot once and let the round land; every payout, and hp before and after. */
const shot = (w: World, p: Entity, during?: (t: number) => void): { paid: Payout[]; gained: number } => {
  const paid: Payout[] = []
  const before = p.health!.hp
  for (let t = 0; t < 20; t++) {
    runTicks(w, new Map([[0, t === 0 ? FIRE : {}]]), 1)
    during?.(t)
    paid.push(...payouts(w))
  }
  return { paid, gained: p.health!.hp - before }
}

/** A Vampiric round one tick short of `foe`, as if `owner` had just fired it. */
const roundInto = (w: World, owner: Entity, foe: Entity, damage = 14, lifestealFrac = FRAC_2): void => {
  const e = makeEntity('projectile', 'projectile', foe.pos.x - 0.3, foe.pos.y, 0.1)
  e.vel = { x: 3, y: 0 }
  e.projectile = { ownerId: owner.id, damage, ttl: 40, lifestealFrac }
  addEntity(w, e)
}

describe('the lifesteal event says what the bar gained', () => {
  it('a landed round emits one event for the shooter, for the hp it healed', () => {
    const { w, odile } = dredge(60)
    const { paid, gained } = shot(w, odile)
    expect(paid).toEqual([{ type: 'lifesteal', entityId: odile.id, amount: 3 }])
    expect(gained).toBe(3)
  })

  it('a frost crack pays more than a plain hit, and armour pays less', () => {
    const plate = dredge(40, 0.35)
    const plain = dredge(40)
    const ice = dredge(40)
    applyStatus(ice.w, ice.foe, 'frozen', 60)
    const [sulk, usual, crack] = [plate, plain, ice].map(({ w, odile }) => shot(w, odile))
    expect([sulk, usual, crack].map((s) => s.paid.map((p) => p.amount))).toEqual([[1], [3], [16]])
    expect([sulk.gained, usual.gained, crack.gained]).toEqual([1, 3, 16])
  })

  it('the clamp at max shortens the event, not just the heal', () => {
    const { w, odile } = dredge(MAX - 2)
    expect(shot(w, odile)).toEqual({ paid: [{ type: 'lifesteal', entityId: odile.id, amount: 2 }], gained: 2 })
  })

  it('two rounds landing on one tick are one event with the sum', () => {
    const { w, odile, foe } = dredge(60)
    const other = foeAt(w, 8.5, 8.5)
    roundInto(w, odile, foe)
    roundInto(w, odile, other)
    const before = odile.health!.hp
    runTicks(w, new Map(), 1)
    expect(w.events.filter((e) => e.type === 'hit')).toHaveLength(2)
    expect(payouts(w)).toEqual([{ type: 'lifesteal', entityId: odile.id, amount: 6 }])
    expect(odile.health!.hp - before).toBe(6)
  })

  it('two players bleeding two foes on one tick each get their own event', () => {
    const { w, odile, foe } = dredge(60)
    const bram = spawnPlayer(w, 1, 4.5, 8.5)
    bram.health = { hp: 60, max: MAX, iframes: 0 }
    const other = foeAt(w, 8.5, 8.5)
    roundInto(w, odile, foe)
    roundInto(w, bram, other, 40)
    runTicks(w, new Map(), 1)
    expect(payouts(w)).toEqual([
      { type: 'lifesteal', entityId: odile.id, amount: 3 },
      { type: 'lifesteal', entityId: bram.id, amount: 9 },
    ])
  })

  it('over a long brawl the events add up to every hp the bar rose by', () => {
    const { w, odile, foe } = dredge(20)
    foeAt(w, 10.5, 5.5)
    foe.resist = { physical: 0.35 } // 3 dealt, 0.69 owed: some hits pay nothing
    arm(odile, 'coilRepeater').mods = [
      { id: 'lifesteal', stacks: 2 },
      { id: 'pierce', stacks: 2 },
    ]
    let paid = 0
    let rose = 0
    let dry = 0
    for (let t = 0; t < 240; t++) {
      odile.playerCtl!.regenCalm = undefined
      const before = odile.health!.hp
      runTicks(w, new Map([[0, FIRE]]), 1)
      const now = payouts(w).reduce((n, p) => n + p.amount, 0)
      expect(now).toBe(odile.health!.hp - before)
      if (now === 0 && w.events.some((e) => e.type === 'hit')) dry++
      paid += now
      rose += odile.health!.hp - before
    }
    expect(paid).toBe(rose)
    expect(paid).toBeGreaterThan(20)
    expect(dry).toBeGreaterThan(0)
  })
})

describe('the lifesteal event stays silent when nothing was stolen', () => {
  it('at full health', () => {
    const { w, odile } = dredge(MAX)
    expect(shot(w, odile)).toEqual({ paid: [], gained: 0 })
  })

  it('for a heal that rounds to zero, until the carried fractions make a whole hp', () => {
    const { w, odile } = dredge(60, 0.05)
    const amounts = [1, 2, 3].map(() => shot(w, odile).paid.map((p) => p.amount))
    expect(amounts).toEqual([[], [], [1]])
  })

  it('for a round that lands and deals nothing', () => {
    const { w, odile } = dredge(60, 0)
    expect(shot(w, odile).paid).toEqual([])
  })

  it('for a round voided by the foe`s i-frames', () => {
    const { w, odile, foe } = dredge(60)
    foe.health!.iframes = 5
    roundInto(w, odile, foe)
    runTicks(w, new Map(), 1)
    expect(payouts(w)).toEqual([])
  })

  it('when the shooter is face down before the round lands', () => {
    const { w, odile } = dredge(60)
    const { paid } = shot(w, odile, (t) => {
      if (t > 0) return
      odile.health!.hp = 0
      odile.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    })
    expect(paid).toEqual([])
  })

  it('when the shooter is dead, or gone from the world', () => {
    const { w, odile, foe } = dredge(60)
    roundInto(w, odile, foe)
    odile.health!.hp = 0
    odile.dead = true
    runTicks(w, new Map(), 1)
    expect(payouts(w)).toEqual([])

    const ghost = makeEntity('player', 'player', 0, 0)
    ghost.id = 99999
    foe.health!.iframes = 0
    roundInto(w, ghost, foe)
    runTicks(w, new Map(), 1)
    expect(w.events.some((e) => e.type === 'hit')).toBe(true)
    expect(payouts(w)).toEqual([])
  })

  it('for a crew gun with the mod: only players have a bar to flash', () => {
    const { w, odile, foe } = dredge(60)
    const warden = foeAt(w, 12.5, 8.5)
    warden.health!.hp = 50
    odile.health!.iframes = 0
    roundInto(w, warden, foe)
    runTicks(w, new Map(), 1)
    expect(warden.health!.hp).toBe(53) // the rule still pays it
    expect(payouts(w)).toEqual([])
  })

  it('for resting: regen is a different thing', () => {
    const { w, odile, foe } = dredge(60)
    foe.dead = true
    let paid = 0
    for (let t = 0; t < REGEN_CALM_TICKS + 60; t++) {
      runTicks(w, new Map(), 1)
      paid += payouts(w).length
    }
    expect(odile.health!.hp).toBeGreaterThan(60)
    expect(paid).toBe(0)
  })
})

describe('the lifesteal event is only a report', () => {
  it('a save taken on the payout tick reloads with the event and plays on identically', () => {
    const { w, odile } = dredge(60)
    let t = 0
    while (payouts(w).length === 0 && t++ < 20) runTicks(w, new Map([[0, t === 1 ? FIRE : {}]]), 1)
    const loaded = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
    expect(payouts(loaded)).toEqual([{ type: 'lifesteal', entityId: odile.id, amount: 3 }])
    runTicks(w, new Map([[0, FIRE]]), 60)
    runTicks(loaded, new Map([[0, FIRE]]), 60)
    expectWorldEqual(loaded, w)
  })
})
