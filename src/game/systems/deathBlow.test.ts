// The coroner's report. Every body that drops on the station leaves one line in
// the event log: where it fell, which way the blow was going, and how much of
// the body the blow was worth. These tests kill things in every way the station
// knows how, through the real systems, and read the line back.

import { describe, expect, it } from 'vitest'
import { OBJECTS } from '../data/objects'
import type { Entity } from '../entity'
import { spawnNpc } from '../populate'
import { deserializeWorld, serializeWorld } from '../serialize'
import { arm, loadFixture, runTicks, walledRoom, worldFromRows } from '../testkit'
import { emptyInput, type InputCmd, type SimEvent } from '../types'
import { tickWorld, type World } from '../world'
import { applyDamage, detonate, kill, spawnProjectile } from './combat'
import { BLOW_DIRS, BLOW_FULL } from './deathBlow'
import { addStatus } from './statusFx'
import { shock, wet } from './interactions'
import { spawnObject } from './objects'
import { spawnPlayer } from '../player'

type Death = Extract<SimEvent, { type: 'death' }>

const EAST = 0
const SOUTH = BLOW_DIRS / 4
const WEST = BLOW_DIRS / 2
const NORTH = (3 * BLOW_DIRS) / 4

const deck = (w = 24, h = 14): World => worldFromRows(walledRoom(w, h), { seed: 1225 })

/** A mutant that stands where it is put, with exactly this much life in it. */
const victim = (w: World, x: number, y: number, hp: number, max = 40): Entity => {
  const m = spawnNpc(w, 'mutant', x, y)
  m.speed = 0
  m.health = { hp, max, iframes: 0 }
  m.combat = undefined
  return m
}

const gunner = (w: World, x: number, y: number, facing = 0): Entity => {
  const p = spawnPlayer(w, 0, x, y)
  p.facing = facing
  return p
}

const isDeath = (e: SimEvent): e is Death => e.type === 'death'

/** Tick until `n` deaths are on record (or patience runs out). */
const deathsWithin = (w: World, ticks: number, inputs: Partial<InputCmd> = {}): (Death & { tick: number })[] => {
  const out: (Death & { tick: number })[] = []
  for (let i = 0; i < ticks; i++) {
    runTicks(w, new Map([[0, inputs]]), 1)
    out.push(...w.events.filter(isDeath).map((e) => ({ ...e, tick: w.tick })))
  }
  return out
}

/** The deaths a direct call left on this tick's log. */
const deathsNow = (w: World): Death[] => w.events.filter(isDeath)

describe('a rivet', () => {
  it('fired east puts the body down pointing east, worth 14 of its 40', () => {
    const w = deck()
    const p = gunner(w, 4.5, 6.5)
    arm(p, 'rivetDriver')
    const m = victim(w, 10.5, 6.5, 5)
    const [d, ...more] = deathsWithin(w, 30, { attack: true, aimX: 1 })
    expect(more).toEqual([])
    expect(d).toMatchObject({ entityId: m.id, dir: EAST, force: 35 })
  })

  it.each([
    ['east', 1, 0, EAST],
    ['south-east', 1, 1, BLOW_DIRS / 8],
    ['south', 0, 1, SOUTH],
    ['west', -1, 0, WEST],
    ['north-west', -1, -1, (5 * BLOW_DIRS) / 8],
    ['north', 0, -1, NORTH],
  ] as const)('fired %s says so', (_name, ax, ay, dir) => {
    const w = deck()
    const at = { x: 12.5, y: 7 }
    const p = gunner(w, at.x, at.y, Math.atan2(ay, ax))
    const m = victim(w, at.x + ax * 3, at.y + ay * 3, 5)
    spawnProjectile(w, p, 14, 14, 10)
    const [d] = deathsWithin(w, 20)
    expect(d).toMatchObject({ entityId: m.id, dir })
  })

  it('that only clips a shoulder still pushes along its flight, not off to the side', () => {
    const w = deck()
    const p = gunner(w, 5.5, 6.5)
    // 0.42 tiles off the line of fire: the round catches the rim of the body.
    const m = victim(w, 10.5, 6.92, 5)
    spawnProjectile(w, p, 14, 14, 10)
    const [d] = deathsWithin(w, 20)
    expect(d).toMatchObject({ entityId: m.id, dir: EAST })
  })
})

describe('a scatter of pellets is one blow', () => {
  const pull = (gap: number): Death => {
    const w = deck()
    const p = gunner(w, 6.5, 6.5)
    arm(p, 'scatterFunnel')
    const m = victim(w, 6.5 + gap, 6.5, 5)
    const [d] = deathsWithin(w, 30, { attack: true, aimX: 1 })
    expect(d.entityId).toBe(m.id)
    return d
  }

  it('point blank, all five of them count: 35 of 40, though i-frames let only one draw blood', () => {
    expect(pull(1.3)).toMatchObject({ dir: expect.any(Number), force: Math.round((35 / 40) * 100) })
  })

  it('across the room only the pellets that would have hit count', () => {
    const far = pull(4.5).force!
    expect(far).toBeGreaterThanOrEqual(Math.round((7 / 40) * 100))
    expect(far).toBeLessThan(Math.round((21 / 40) * 100))
  })

  it("somebody else's rounds, and rounds sailing overhead, are not in the volley", () => {
    const w = deck()
    const p = gunner(w, 6.5, 6.5)
    const q = spawnPlayer(w, 1, 9.5, 9.5)
    q.facing = -Math.PI / 2
    victim(w, 9.5, 6.5, 5)
    spawnProjectile(w, p, 14, 14, 10)
    spawnProjectile(w, q, 14, 14, 10)
    spawnProjectile(w, p, 14, 14, 10)
    w.entities.at(-1)!.projectile!.arc = true
    const [d] = deathsWithin(w, 20)
    expect(d.force).toBe(35)
  })
})

describe('a lance', () => {
  it('swung from the south sends the body north', () => {
    const w = deck()
    const p = gunner(w, 8.5, 8.5, -Math.PI / 2)
    arm(p, 'pressureLance')
    const m = victim(w, 8.5, 7.4, 3)
    const [d] = deathsWithin(w, 20, { attack: true, aimY: -1 })
    expect(d).toMatchObject({ entityId: m.id, dir: NORTH })
    expect(d.force).toBeGreaterThan(0)
  })

  it('swung while standing INSIDE the body follows the swing, since there is no line between them', () => {
    const w = deck()
    const p = gunner(w, 8.5, 8.5, Math.PI / 2)
    const m = victim(w, 8.5, 8.5, 3)
    expect(applyDamage(w, m, 16, p.pos.x, p.pos.y, 7, p.id)).toBe(16)
    expect(deathsNow(w)).toMatchObject([{ entityId: m.id, dir: SOUTH, force: 40 }])
  })
})

describe('a blast', () => {
  it('blows a ring of three outward on one tick, each its own way, the near one hardest', () => {
    const w = deck()
    const east = victim(w, 13, 7, 5)
    const north = victim(w, 12, 5.5, 5)
    const west = victim(w, 10, 7, 5)
    detonate(w, 12, 7, 2.2, 10, 0)
    const by = new Map(deathsNow(w).map((d) => [d.entityId, d]))
    expect(by.size).toBe(3)
    expect(by.get(east.id)!.dir).toBe(EAST)
    expect(by.get(north.id)!.dir).toBe(NORTH)
    expect(by.get(west.id)!.dir).toBe(WEST)
    expect(by.get(east.id)!.force!).toBeGreaterThan(by.get(north.id)!.force!)
    expect(by.get(north.id)!.force!).toBeGreaterThan(by.get(west.id)!.force!)
  })

  it('moves the whole body however little of it was left to kill', () => {
    const w = deck()
    victim(w, 13.9, 7, 1, 400) // a brute on its last hp at the very rim
    detonate(w, 12, 7, 2.2, 1, 0)
    expect(deathsNow(w)[0].force).toBeGreaterThanOrEqual(65)
  })

  it('dead centre under the body: no way is out, so it goes back the way it came', () => {
    const w = deck()
    const m = victim(w, 12, 7, 5)
    m.facing = 0
    detonate(w, 12, 7, 2.2, 10, 0)
    expect(deathsNow(w)).toMatchObject([{ dir: WEST, force: BLOW_FULL }])
  })

  it('a barrel shot from the west reports its own death, then its blast points everyone away from it', () => {
    const w = deck()
    const p = gunner(w, 4.5, 6.5)
    const barrel = spawnObject(w, 'barrel', 10, 6)
    barrel.health!.hp = OBJECTS.barrel.damageThreshold ?? 1
    const below = victim(w, 10.5, 7.8, 5)
    spawnProjectile(w, p, 30, 14, 12)
    const ds = deathsWithin(w, 30)
    expect(ds.map((d) => d.entityId)).toEqual([barrel.id, below.id])
    expect(ds[0]).toMatchObject({ dir: EAST })
    expect(ds[1]).toMatchObject({ dir: SOUTH })
    expect(ds[0].tick).toBe(ds[1].tick)
  })
})

describe('nobody shoved it', () => {
  const quiet = (d: Death): void => {
    expect(d.force).toBe(0)
    expect('dir' in d).toBe(false)
  }

  it('burned to death: it sinks where it stood', () => {
    const w = deck()
    const m = victim(w, 12.5, 7.5, 2)
    addStatus(w, m, 'burning', 300)
    const [d] = deathsWithin(w, 200)
    expect(d.entityId).toBe(m.id)
    quiet(d)
  })

  it('electrocuted in a puddle', () => {
    const w = deck()
    const m = victim(w, 12.5, 7.5, 1)
    wet(w, m)
    shock(w, m)
    const [d] = deathsNow(w)
    expect(d.entityId).toBe(m.id)
    quiet(d)
  })

  it('switched off from the debug console', () => {
    const w = deck()
    kill(w, victim(w, 12.5, 7.5, 40))
    quiet(deathsNow(w)[0])
  })
})

describe('the awkward ones', () => {
  it('a shooter who died before the round landed still gets the direction right', () => {
    const w = deck()
    const m = victim(w, 12.5, 7.5, 5)
    applyDamage(w, m, 20, 12.5, 9.5, 3, 987654)
    expect(deathsNow(w)).toMatchObject([{ dir: NORTH, force: 50 }])
  })

  it('no attacker, no line, no nothing: backwards from where it faced', () => {
    const w = deck()
    const m = victim(w, 12.5, 7.5, 5)
    m.facing = -Math.PI / 2
    applyDamage(w, m, 20, 12.5, 7.5, 0, 0)
    expect(deathsNow(w)).toMatchObject([{ dir: SOUTH, force: 50 }])
  })

  it('a body knocked clean out of the numbers still files whole, finite ones', () => {
    for (const bad of [Number.NaN, Infinity, -Infinity]) {
      const w = deck()
      const m = victim(w, 12.5, 7.5, 5)
      m.facing = Number.NaN
      applyDamage(w, m, 20, bad, bad, 3, 0)
      const [d] = deathsNow(w)
      expect(Number.isInteger(d.dir)).toBe(true)
      expect(d.dir).toBeGreaterThanOrEqual(0)
      expect(d.dir).toBeLessThan(BLOW_DIRS)
      expect(d.force).toBe(50)
    }
  })

  it('overkill is still only one whole body', () => {
    const w = deck()
    applyDamage(w, victim(w, 12.5, 7.5, 40), 1e9, 11, 7.5, 16, 0)
    expect(deathsNow(w)).toMatchObject([{ dir: EAST, force: BLOW_FULL }])
  })

  it('a negative blow on a body with nothing left files no shove at all', () => {
    const w = deck()
    applyDamage(w, victim(w, 12.5, 7.5, 0), -5, 11, 7.5, 16, 0)
    const [d] = deathsNow(w)
    expect(d.force).toBe(0)
    expect('dir' in d).toBe(false)
  })

  it('a body with no max hp to measure against files no shove, not a division by zero', () => {
    const w = deck()
    applyDamage(w, victim(w, 12.5, 7.5, 1, 0), 5, 11, 7.5, 16, 0)
    expect(deathsNow(w)[0].force).toBe(0)
  })

  it('a frozen body takes the blow five times over, and says so', () => {
    const w = deck()
    const m = victim(w, 12.5, 7.5, 40, 100)
    addStatus(w, m, 'frozen', 60)
    applyDamage(w, m, 10, 11, 7.5, 3, 0)
    expect(deathsNow(w)).toMatchObject([{ dir: EAST, force: 50 }])
  })

  it('a player goes down once: the second round finds nobody left to report', () => {
    const w = deck()
    const p = gunner(w, 8.5, 7.5)
    p.health = { hp: 5, max: 100, iframes: 0 }
    applyDamage(w, p, 14, 6, 7.5, 3, 0)
    p.health.iframes = 0
    expect(applyDamage(w, p, 14, 11, 7.5, 3, 0)).toBeNull()
    kill(w, p, { dir: WEST, force: 90 })
    expect(deathsNow(w)).toMatchObject([{ entityId: p.id, dir: EAST, force: 14 }])
    expect(deathsNow(w)).toHaveLength(1)
  })
})

describe('the report is evidence', () => {
  it('a siege files whole numbers in range for every death, and the same ones when played again', () => {
    const siege = (): (Death & { tick: number })[] => {
      const w = loadFixture('castle-siege')
      const out: (Death & { tick: number })[] = []
      for (let i = 0; i < 400; i++) {
        tickWorld(w, new Map([[0, { ...emptyInput(), moveY: -1, aimY: -1, attack: true, special: i % 90 === 0 }]]))
        out.push(...w.events.filter(isDeath).map((e) => ({ ...e, tick: w.tick })))
      }
      return out
    }
    const first = siege()
    expect(first.length).toBeGreaterThan(3)
    expect(first.some((d) => d.force! > 0)).toBe(true)
    for (const d of first) {
      expect(Number.isInteger(d.force)).toBe(true)
      expect(d.force).toBeGreaterThanOrEqual(0)
      expect(d.force).toBeLessThanOrEqual(BLOW_FULL)
      if (d.force === 0) expect('dir' in d).toBe(false)
      else expect(Number.isInteger(d.dir) && d.dir! >= 0 && d.dir! < BLOW_DIRS).toBe(true)
    }
    expect(siege()).toEqual(first)
  })

  it('survives a save made on the tick it was filed, and a save from before anyone filed it still loads', () => {
    const w = deck()
    applyDamage(w, victim(w, 12.5, 7.5, 5), 20, 11, 7.5, 3, 0)
    const saved = JSON.parse(JSON.stringify(serializeWorld(w)))
    expect(deserializeWorld(saved).events).toEqual(w.events)
    for (const e of saved.events) {
      delete e.dir
      delete e.force
    }
    const old = deserializeWorld(saved)
    expect(old.events.filter(isDeath)).toHaveLength(1)
    runTicks(old, new Map(), 5)
  })
})
