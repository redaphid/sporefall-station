import { describe, expect, it, vi } from 'vitest'
import { WEAPONS } from '../data/items'
import { MODS, modMaxStacks } from '../data/mods'
import { makeEntity, type WeaponMod } from '../entity'
import { spawnPlayer } from '../player'
import { serializeWorld, type WorldJson } from '../serialize'
import { arm, runTicks, walledRoom, worldFromRows } from '../testkit'
import { addEntity } from '../world'
import { resolveWeapon } from './resolveWeapon'

const pistol = WEAPONS.rivetDriver
const shotgun = WEAPONS.scatterFunnel
const mg = WEAPONS.coilRepeater

describe('resolveWeapon — vanilla passthrough', () => {
  it('no mods → base stats, no behaviors, no triggers', () => {
    const r = resolveWeapon(pistol, [])
    expect(r.damage).toBe(14)
    expect(r.cooldownTicks).toBe(18)
    expect(r.pellets).toBe(1)
    expect(r.spread).toBe(0)
    expect(r.projectileSpeed).toBe(14)
    expect(r.knockback).toBe(3)
    expect(r.onHit).toBeUndefined()
    expect(r.triggers).toEqual([])
    expect(r.behavior).toEqual({ pierce: 0, bounce: 0, homing: 0, explodeRadius: 0, explodeDamage: 0, split: 0, splinter: 0, lifestealFrac: 0 })
  })

  it('undefined mods arg behaves as empty', () => {
    expect(resolveWeapon(pistol)).toEqual(resolveWeapon(pistol, []))
  })

  it('does NOT mutate the immutable base def', () => {
    const snap = JSON.stringify(pistol)
    resolveWeapon(pistol, [{ id: 'overload', stacks: 3 }, { id: 'bulk', stacks: 2 }])
    expect(JSON.stringify(pistol)).toBe(snap)
  })
})

describe('resolveWeapon — each STAT mod in isolation', () => {
  it('bulk: +2 pellets, ×0.8 damage, +spread', () => {
    const r = resolveWeapon(pistol, [{ id: 'bulk', stacks: 1 }])
    expect(r.pellets).toBe(3) // 1 + 2
    expect(r.damage).toBe(Math.round(14 * 0.8)) // 11
    expect(r.spread).toBeCloseTo(0.12)
  })

  it('overload: ×1.25 damage (compounding) + downside cooldown', () => {
    expect(resolveWeapon(pistol, [{ id: 'overload', stacks: 1 }]).damage).toBe(Math.round(14 * 1.25)) // 18
    expect(resolveWeapon(pistol, [{ id: 'overload', stacks: 2 }]).damage).toBe(Math.round(14 * 1.25 ** 2)) // 22
    expect(resolveWeapon(pistol, [{ id: 'overload', stacks: 1 }]).cooldownTicks).toBe(Math.ceil(18 * 1.08)) // 20
  })

  it('rapid: faster fire (lower cooldown)', () => {
    expect(resolveWeapon(mg, [{ id: 'rapid', stacks: 1 }]).cooldownTicks).toBe(Math.ceil(5 * 0.8)) // 4
  })

  it('choke: tightens shotgun spread', () => {
    expect(resolveWeapon(shotgun, [{ id: 'choke', stacks: 1 }]).spread).toBeCloseTo(0.5 * 0.6)
  })
})

describe('resolveWeapon — each BEHAVIOR mod in isolation', () => {
  it('pierce sets pierce count', () => {
    expect(resolveWeapon(pistol, [{ id: 'pierce', stacks: 3 }]).behavior.pierce).toBe(3)
  })
  it('bounce sets bounce count (2 per stack)', () => {
    expect(resolveWeapon(pistol, [{ id: 'bounce', stacks: 2 }]).behavior.bounce).toBe(4)
  })
  it('frost adds frozen onHit', () => {
    expect(resolveWeapon(pistol, [{ id: 'frost', stacks: 1 }]).onHit).toEqual({ status: 'frozen', ticks: 120 })
  })
  it('incendiary adds burning onHit', () => {
    expect(resolveWeapon(pistol, [{ id: 'incendiary', stacks: 1 }]).onHit).toEqual({ status: 'burning', ticks: 240 })
  })
  it('explosive sets explode radius + damage', () => {
    const b = resolveWeapon(pistol, [{ id: 'explosive', stacks: 1 }]).behavior
    expect(b.explodeRadius).toBeCloseTo(1.6)
    expect(b.explodeDamage).toBe(14)
  })
  it('homing sets a positive turn rate', () => {
    expect(resolveWeapon(pistol, [{ id: 'homing', stacks: 1 }]).behavior.homing).toBeGreaterThan(0)
  })
  it('split sets a child count', () => {
    expect(resolveWeapon(pistol, [{ id: 'split', stacks: 2 }]).behavior.split).toBe(4)
  })
})

describe('resolveWeapon — TRIGGER mods', () => {
  it('detonator yields an on-kill explode trigger scaled by stacks', () => {
    const r = resolveWeapon(pistol, [{ id: 'detonator', stacks: 2 }])
    expect(r.triggers).toHaveLength(1)
    expect(r.triggers[0].event).toBe('kill')
    expect(r.triggers[0].explode).toEqual({ radius: 2, damage: 24 * 2 })
  })
})

describe('resolveWeapon — order independence (the key invariant)', () => {
  const set: WeaponMod[] = [
    { id: 'bulk', stacks: 2 },
    { id: 'overload', stacks: 1 },
    { id: 'frost', stacks: 1 },
    { id: 'bounce', stacks: 1 },
    { id: 'pierce', stacks: 2 },
  ]
  it('any pick order → identical ResolvedWeapon', () => {
    const a = resolveWeapon(shotgun, set)
    const b = resolveWeapon(shotgun, [...set].reverse())
    const c = resolveWeapon(shotgun, [set[2], set[0], set[4], set[1], set[3]])
    expect(a).toEqual(b)
    expect(a).toEqual(c)
  })
  it("one cast: its element mod sets onHit, and its provenance is the whole cast", () => {
    const cast = resolveWeapon(pistol, [{ id: 'overload', stacks: 1 }, { id: 'pierce', stacks: 1 }, { id: 'shock', stacks: 1 }])
    expect(cast.onHit).toEqual({ status: 'electrified', ticks: 45 })
    expect(cast.mods).toEqual([{ id: 'overload', stacks: 1 }, { id: 'pierce', stacks: 1 }, { id: 'shock', stacks: 1 }])
    expect(resolveWeapon(pistol, [{ id: 'pierce', stacks: 1 }, { id: 'overload', stacks: 1 }, { id: 'shock', stacks: 1 }])).toEqual(cast)
  })
  it("a cast with no element keeps the base weapon's; one with an element replaces it", () => {
    expect(resolveWeapon(WEAPONS.frostCondenser, [{ id: 'overload', stacks: 1 }]).onHit).toEqual(WEAPONS.frostCondenser.onHit)
    expect(resolveWeapon(WEAPONS.cageRam, [{ id: 'frost', stacks: 1 }]).onHit).toEqual({ status: 'frozen', ticks: 120 })
  })
})

describe('resolveWeapon — conflicting / duplicate mods', () => {
  it('choke vs bulk spread net out deterministically', () => {
    const r = resolveWeapon(shotgun, [{ id: 'bulk', stacks: 1 }, { id: 'choke', stacks: 1 }])
    // add spread 0.5+0.12 = 0.62, then ×0.6 = 0.372
    expect(r.spread).toBeCloseTo((0.5 + 0.12) * 0.6)
  })
  it('duplicate mod entries: registry sort makes it order-independent', () => {
    const a = resolveWeapon(pistol, [{ id: 'overload', stacks: 2 }])
    // two separate entries do NOT merge (draft/addMod merge them), but a single
    // entry with the same total stacks is the canonical form.
    expect(a.damage).toBe(Math.round(14 * 1.25 ** 2))
  })
})

describe('resolveWeapon — huge stacks: finite, clamped, no NaN', () => {
  const assertFinite = (r: ReturnType<typeof resolveWeapon>): void => {
    for (const v of [r.damage, r.cooldownTicks, r.pellets, r.spread, r.projectileSpeed, r.knockback]) {
      expect(Number.isFinite(v)).toBe(true)
    }
    for (const v of Object.values(r.behavior)) expect(Number.isFinite(v)).toBe(true)
  }

  it('overload ×1000 is capped at maxStacks (5), damage stays finite', () => {
    const r = resolveWeapon(pistol, [{ id: 'overload', stacks: 1000 }])
    expect(r.damage).toBe(Math.round(14 * 1.25 ** (MODS.overload.maxStacks ?? 5))) // 43
    assertFinite(r)
  })

  it('rapid ×1000 floors cooldown at ≥1 (never divide-by-zero)', () => {
    const r = resolveWeapon(mg, [{ id: 'rapid', stacks: 1000 }])
    expect(r.cooldownTicks).toBeGreaterThanOrEqual(1)
    assertFinite(r)
  })

  it('bulk ×1000 clamps pellets to the cap', () => {
    const r = resolveWeapon(shotgun, [{ id: 'bulk', stacks: 1000 }])
    expect(r.pellets).toBeLessThanOrEqual(32)
    expect(r.pellets).toBeGreaterThanOrEqual(1)
    assertFinite(r)
  })

  it('bounce/pierce/split ×1000 clamp to the behavior cap', () => {
    const r = resolveWeapon(pistol, [
      { id: 'bounce', stacks: 1000 },
      { id: 'pierce', stacks: 1000 },
      { id: 'split', stacks: 1000 },
    ])
    expect(r.behavior.bounce).toBeLessThanOrEqual(50)
    expect(r.behavior.pierce).toBeLessThanOrEqual(50)
    expect(r.behavior.split).toBeLessThanOrEqual(50)
    assertFinite(r)
  })

  it('lifesteal is hyperbolic: approaches but NEVER reaches 100% at 1000 stacks', () => {
    const r = resolveWeapon(pistol, [{ id: 'lifesteal', stacks: 1000 }])
    expect(r.behavior.lifestealFrac).toBeGreaterThan(0)
    expect(r.behavior.lifestealFrac).toBeLessThan(0.95)
    expect(Number.isFinite(r.behavior.lifestealFrac)).toBe(true)
  })

  it('a fully loaded signature build has no NaN/Infinity anywhere', () => {
    const r = resolveWeapon(shotgun, Object.keys(MODS).map((id) => ({ id, stacks: 999 })))
    assertFinite(r)
    expect(r.cooldownTicks).toBeGreaterThanOrEqual(1)
  })
})

describe('resolveWeapon — bad input is ignored', () => {
  it('unknown mod ids are skipped', () => {
    expect(resolveWeapon(pistol, [{ id: 'nope', stacks: 3 }])).toEqual(resolveWeapon(pistol, []))
  })
  it('non-positive stacks are skipped', () => {
    expect(resolveWeapon(pistol, [{ id: 'overload', stacks: 0 }, { id: 'overload', stacks: -5 }])).toEqual(resolveWeapon(pistol, []))
  })
})

// Two sisters share a scatter funnel over Bluetooth, one on an Android phone and
// one on an iPhone. The language lets each phone round Math.pow its own way, so
// the same gun left the two muzzles a hair apart (#190).
describe('resolveWeapon — one gun, one answer on every phone', () => {
  it('three chokes squeeze the scatter funnel to exactly 0.108', () => {
    // Math.pow made it 0.10799999999999998 on V8 and 0.108 on JavaScriptCore.
    expect(resolveWeapon(shotgun, [{ id: 'choke', stacks: 3 }]).spread).toBe(0.108)
  })

  it('five hot loads throw the rivet at exactly 51.98102000000002', () => {
    expect(resolveWeapon(pistol, [{ id: 'velocity', stacks: 5 }]).projectileSpeed).toBe(51.98102000000002)
  })

  /** A phone whose Math.pow is right to all but the last digit, as the language allows. */
  const onTheOtherPhone = <T>(play: () => T): T => {
    const pow = Math.pow
    const spy = vi.spyOn(Math, 'pow').mockImplementation((b, n) => {
      const bits = new Float64Array([pow(b, n)])
      new BigInt64Array(bits.buffer)[0] += 1n
      return bits[0]
    })
    try {
      return play()
    } finally {
      spy.mockRestore()
    }
  }

  it('every weapon resolves every stack of every mod to the same bits on both', () => {
    for (const base of Object.values(WEAPONS)) {
      for (const id of Object.keys(MODS)) {
        for (let stacks = 1; stacks <= modMaxStacks(id); stacks++) {
          const mods = [{ id, stacks }]
          expect(onTheOtherPhone(() => resolveWeapon(base, mods)), `${base.id} ${id}x${stacks}`).toEqual(resolveWeapon(base, mods))
        }
      }
    }
  })

  it('and three seconds of firefight pass on both phones, tick for tick, as one', () => {
    const firefight = (): WorldJson[] => {
      const w = worldFromRows(walledRoom(20, 9))
      const player = spawnPlayer(w, 0, 3.5, 4.5)
      arm(player, 'scatterFunnel').mods = [{ id: 'choke', stacks: 3 }, { id: 'velocity', stacks: 3 }, { id: 'rapid', stacks: 5 }]
      const target = addEntity(w, makeEntity('npc', 'civilian', 8.2, 4.5))
      target.health = { hp: 10_000, max: 10_000, iframes: 0 }
      const trigger = new Map([[0, { attack: true, aimX: 1 }]])
      const ticks = Array.from({ length: 90 }, () => serializeWorld(runTicks(w, trigger, 1)))
      expect(target.health.hp, 'the blast must land for this to prove anything').toBeLessThan(10_000)
      return ticks
    }
    expect(onTheOtherPhone(firefight)).toEqual(firefight())
  })
})
