// Hot Loads at the range night. A round used to look at the world once a tick,
// wherever that tick happened to drop it, so past three stacks it stepped clean
// over the dummy it was fired at and, some nights, over the back wall. These
// pin the promise on the card: hotter never means blinder. Every world here is
// a bare lane with its rounds and bodies placed by hand, so each skip that used
// to happen is one line of arithmetic away.

import { describe, expect, it } from 'vitest'
import { WEAPONS } from '../data/items'
import { MODS, modMaxStacks } from '../data/mods'
import { makeEntity, type Entity, type WeaponMod } from '../entity'
import { deserializeWorld, serializeWorld } from '../serialize'
import { spawnPlayer } from '../player'
import { arm, expectWorldEqual, runTicks, walledRoom, worldFromRows } from '../testkit'
import { SIM_DT, type SimEvent } from '../types'
import { addEntity, isBlocked, tickWorld, type World } from '../world'
import { spawnProjectile } from './combat'
import { BLOW_DIRS } from './deathBlow'
import { projectileSystem } from './projectiles'
import { resolveWeapon } from './resolveWeapon'

const LANE = 6.5
/** The rivet driver at five Hot Loads: 1.73 tiles a tick, the case a real run reaches. */
const HOT = 14 * 1.3 ** 5
/** Ten tiles of deck, then a bulkhead one tile thick at x = 20, then more deck. */
const BULKHEAD = 20

const lane = (): World => worldFromRows(walledRoom(40, 13))

const bulkhead = (glyph = '#'): World =>
  worldFromRows(walledRoom(40, 13).map((row) => (row[1] === '#' ? row : row.slice(0, BULKHEAD) + glyph + row.slice(BULKHEAD + 1))))

const body = (w: World, x: number, y = LANE, hp = 1000): Entity => {
  const e = addEntity(w, makeEntity('npc', 'crew', x, y))
  e.health = { hp, max: hp, iframes: 0 }
  return e
}

/** Who fired: a body with no health of its own, so nothing here can hit it. */
const shooter = (w: World, x: number, y = LANE, facing = 0): Entity => {
  const e = addEntity(w, makeEntity('npc', 'crew', x, y))
  e.facing = facing
  return e
}

const round = (w: World, x: number, y: number, vx: number, vy: number, extra: Partial<NonNullable<Entity['projectile']>> = {}): Entity => {
  const e = makeEntity('projectile', 'projectile', x, y, 0.15)
  e.vel = { x: vx, y: vy }
  e.facing = Math.atan2(vy, vx)
  e.projectile = { ownerId: 0, damage: 10, ttl: 30, ...extra }
  return addEntity(w, e)
}

const hurt = (e: Entity): number => e.health!.max - e.health!.hp

/** Fire one round of `weapon` with `stacks` Hot Loads through the real spawn path. */
const fireOne = (w: World, from: Entity, weapon: string, stacks: number): Entity => {
  const def = WEAPONS[weapon]
  const rw = resolveWeapon(def, stacks > 0 ? [{ id: 'velocity', stacks }] : [])
  spawnProjectile(w, from, 10, rw.projectileSpeed, def.range)
  return w.entities[w.entities.length - 1]
}

const guns = Object.values(WEAPONS).filter((d) => d.kind === 'ranged')
const stacks = Array.from({ length: modMaxStacks('velocity') + 1 }, (_, i) => i)

describe('range night: every gun, every stack of Hot Loads', () => {
  /** Of the shots whose line crosses a body in range: how many missed it, and
   * how many of those went through the drawn body (within 0.35 of its centre)
   * rather than shaving the round's own width off its side. */
  const missed = (weapon: string, n: number): { grazes: number; centre: number } => {
    const w = lane()
    let shots = 0
    let misses = 0
    let centre = 0
    for (let d = 0.75; d <= WEAPONS[weapon].range; d += 0.137) {
      for (let lateral = -0.48; lateral <= 0.48; lateral += 0.06) {
        w.entities.length = 0
        const shot = fireOne(w, shooter(w, 3), weapon, n)
        const dummy = body(w, 3 + d, LANE + lateral)
        while (!shot.dead) projectileSystem(w)
        shots++
        if (hurt(dummy) > 0) continue
        misses++
        if (Math.abs(lateral) <= 0.35) centre++
      }
    }
    return { grazes: misses / shots, centre }
  }
  const worstCold = Math.max(...guns.map((d) => missed(d.id, 0).grazes))

  it.each(guns.map((d) => d.id))('%s never flies through a body it would have hit cold', (weapon) => {
    const cold = missed(weapon, 0)
    for (const n of stacks.slice(1)) {
      const hot = missed(weapon, n)
      expect(hot.centre, `${weapon} x${n}: shots through the body itself that missed`).toBe(0)
      // A slow gun on one stack is still no faster than the fastest cold gun, and
      // shaves past the edge of a body exactly as often as that gun always has.
      const warm = WEAPONS[weapon].projectileSpeed! * 1.3 ** n <= Math.max(...guns.map((d) => d.projectileSpeed!))
      expect(hot.grazes, `${weapon} x${n}: grazing shots that missed`).toBeLessThanOrEqual(warm ? worstCold : cold.grazes)
    }
  })

  it.each(guns.map((d) => d.id))('%s never comes out of the far side of a bulkhead', (weapon) => {
    const w = bulkhead()
    for (const n of stacks) {
      for (let d = 0.36; d <= WEAPONS[weapon].range; d += 0.137) {
        for (const deg of [0, 20, 40]) {
          w.entities.length = 0
          const shot = fireOne(w, shooter(w, BULKHEAD - d, LANE, (deg * Math.PI) / 180), weapon, n)
          while (!shot.dead) {
            projectileSystem(w)
            expect(shot.dead || shot.pos.x < BULKHEAD, `${weapon} x${n} from ${d.toFixed(2)} at ${deg} degrees`).toBe(true)
          }
        }
      }
    }
  })

  it('a cold round still takes its one step, to the last bit', () => {
    const w = lane()
    const fastestCold = Math.max(...guns.map((d) => d.projectileSpeed!))
    for (let deg = 0; deg < 360; deg += 7) {
      w.entities.length = 0
      const a = (deg * Math.PI) / 180
      const shot = round(w, 12.3, LANE, Math.cos(a) * fastestCold, Math.sin(a) * fastestCold)
      let { x, y } = shot.pos
      for (let t = 0; t < 4; t++) {
        projectileSystem(w)
        x += shot.vel.x * SIM_DT
        y += shot.vel.y * SIM_DT
        expect(shot.pos).toEqual({ x, y })
      }
    }
  })
})

describe('the crowd: more than one body in a single tick', () => {
  it('the front rank takes it, whichever of them joined first', () => {
    for (const rearFirst of [false, true]) {
      const w = lane()
      const xs = rearFirst ? [4.5, 3.75] : [3.75, 4.5]
      const [a, b] = xs.map((x) => body(w, x))
      const [front, rear] = rearFirst ? [b, a] : [a, b]
      const shot = round(w, 3, LANE, HOT, 0)
      projectileSystem(w)
      expect([hurt(front), hurt(rear)]).toEqual([10, 0])
      expect(shot.dead).toBe(true)
    }
  })

  it('piercing goes through both, once each, front to rear', () => {
    const w = lane()
    const rear = body(w, 4.5)
    const front = body(w, 3.75)
    const shot = round(w, 3, LANE, HOT, 0, { pierceLeft: 2 })
    projectileSystem(w)
    expect(shot.projectile!.hitIds).toEqual([front.id, rear.id])
    expect(shot.projectile!.pierceLeft).toBe(0)
    for (let t = 0; t < 10; t++) projectileSystem(w)
    expect([hurt(front), hurt(rear)]).toEqual([10, 10])
  })

  it('a vampiric round paid by two bodies in one tick heals for both', () => {
    const w = lane()
    const vampire = shooter(w, 3)
    vampire.health = { hp: 50, max: 100, iframes: 0 }
    body(w, 3.75)
    body(w, 4.5)
    round(w, 3, LANE, HOT, 0, { ownerId: vampire.id, pierceLeft: 1, lifestealFrac: 0.25 })
    projectileSystem(w)
    // 2.5 owed twice in the same tick: 5 paid, nothing carried.
    expect(vampire.health.hp).toBe(55)
    expect(vampire.health.lifestealCarry).toBe(0)
  })

  it('and the player who fired it is told once, for the lot', () => {
    const w = lane()
    const p = spawnPlayer(w, 0, 3, LANE)
    p.health = { hp: 40, max: 120, iframes: 0 }
    const pair = [body(w, 3.8), body(w, 4.5)]
    round(w, 3, LANE, HOT, 0, { ownerId: p.id, pierceLeft: 5, lifestealFrac: 0.5 })
    projectileSystem(w)
    expect(pair.map(hurt)).toEqual([10, 10])
    expect(p.health.hp).toBe(50)
    expect(w.events.filter((e) => e.type === 'lifesteal')).toEqual([{ type: 'lifesteal', entityId: p.id, amount: 10 }])
  })

  it('shards of a hot round fly on out of whoever they were born in', () => {
    const w = lane()
    const first = body(w, 4.2)
    const ranks = [-0.9, 0, 0.9].map((dy) => body(w, 6.2, LANE + dy))
    round(w, 3, LANE, HOT, 0, { split: { count: 3, damage: 5, speed: HOT, ttl: 6 } })
    for (let t = 0; t < 8; t++) projectileSystem(w)
    expect(hurt(first)).toBe(10)
    expect(ranks.map(hurt)).toEqual([5, 5, 5])
  })

  it('and shrapnel from a hot round clears the body it burst on, all the way round', () => {
    const w = lane()
    const first = body(w, 8)
    const ring = Array.from({ length: 12 }, (_, i) => body(w, 8 + 1.6 * Math.cos((i * Math.PI) / 6), LANE + 1.6 * Math.sin((i * Math.PI) / 6)))
    const gap = ring.splice(6, 1)[0] // the way in
    gap.dead = true
    round(w, 7, LANE, HOT, 0, { splinter: { count: 24, damage: 5, speed: HOT * 0.7, ttl: 6 } })
    for (let t = 0; t < 8; t++) projectileSystem(w)
    expect(hurt(first)).toBe(10)
    expect(ring.map(hurt)).toEqual(ring.map(() => 5))
  })

  it('cold shards leave him too: every one is born having already met the body it burst on', () => {
    const w = lane()
    const first = body(w, 3.8)
    round(w, 3, LANE, 14, 0, { split: { count: 3, damage: 5, speed: 14, ttl: 6 } })
    const shards = (): Entity[] => w.entities.filter((e) => e.projectile && e.radius === 0.12)
    for (let t = 0; t < 4 && shards().length === 0; t++) projectileSystem(w)
    expect(shards()).toHaveLength(3)
    for (const s of shards()) expect(s.projectile!.hitIds).toEqual([first.id])
  })

  it('a squad mate standing in the way is stepped past, the player behind him is not', () => {
    const w = lane()
    const gunner = shooter(w, 3)
    const mate = body(w, 3.75)
    for (const e of [gunner, mate]) e.ai = { group: { id: 7, role: 'line' } } as unknown as Entity['ai']
    const player = body(w, 4.5)
    round(w, 3, LANE, HOT, 0, { ownerId: gunner.id })
    projectileSystem(w)
    expect([hurt(mate), hurt(player)]).toEqual([0, 10])
  })

  it('someone nose to nose with the muzzle is hit on the first tick', () => {
    const w = lane()
    const p = spawnPlayer(w, 0, 3, LANE)
    arm(p, 'rivetDriver').mods = [{ id: 'velocity', stacks: 5 }]
    p.health!.iframes = 0
    const close = body(w, 3.7)
    runTicks(w, new Map([[0, { attack: true, aimX: 1, aimY: 0 }]]), 1)
    expect(hurt(close)).toBe(WEAPONS.rivetDriver.damage)
    expect(p.health!.hp).toBe(p.health!.max)
  })
})

describe('the bulkhead', () => {
  it('whoever hides right behind it stays unhurt, wherever the shot was taken from', () => {
    for (let d = 0.36; d < 6; d += 0.05) {
      const w = bulkhead()
      const hidden = body(w, BULKHEAD + 1.36)
      const shot = round(w, BULKHEAD - d, LANE, HOT, 0)
      for (let t = 0; t < 12 && !shot.dead; t++) projectileSystem(w)
      expect(hurt(hidden), `from ${d.toFixed(2)} tiles`).toBe(0)
      expect(shot.dead).toBe(true)
    }
  })

  it('a shut door stops it, the same door open lets it by', () => {
    for (const open of [false, true]) {
      const w = bulkhead('.')
      const door = addEntity(w, makeEntity('door', 'door', BULKHEAD + 0.5, LANE, 0.5))
      door.door = { open } as Entity['door']
      const beyond = body(w, BULKHEAD + 1.5)
      const shot = round(w, BULKHEAD - 0.6, LANE, HOT, 0)
      projectileSystem(w)
      projectileSystem(w)
      expect(hurt(beyond), `door ${open ? 'open' : 'shut'}`).toBe(open ? 10 : 0)
      expect(shot.dead).toBe(true)
    }
  })

  it('a charge bursts against the near face, not in the next room', () => {
    const w = bulkhead()
    // Its last tick of life would drop it a full room past the wall.
    round(w, BULKHEAD - 0.4, LANE, HOT * 1.15, 0, { ttl: 1, explode: { radius: 0.5, damage: 40 } })
    const beyond = body(w, BULKHEAD + 1.5)
    projectileSystem(w)
    const blast = w.events.find((e) => e.type === 'explosion')
    expect(blast && 'x' in blast && blast.x).toBeLessThan(BULKHEAD + 0.5)
    expect(hurt(beyond)).toBe(0)
  })

  it('a ricochet turns round inside one tick and can hit who stands behind the gun', () => {
    const w = bulkhead()
    const behind = body(w, BULKHEAD - 1.2)
    const shot = round(w, BULKHEAD - 0.3, LANE, HOT, 0, { bounceLeft: 1 })
    projectileSystem(w)
    expect(hurt(behind)).toBe(10)
    expect(shot.vel.x).toBe(-HOT)
    expect(shot.projectile!.bounceLeft).toBe(0)
  })

  it('a duct one tile wide spends a bounce at each wall it meets and never leaks', () => {
    const w = worldFromRows([
      '############',
      '#@.........#',
      '############',
      '#..........#',
      '############',
    ])
    const shot = round(w, 3.5, 3.5, HOT * 0.3, HOT, { bounceLeft: 6 })
    let left = 6
    for (let t = 0; t < 20 && !shot.dead; t++) {
      projectileSystem(w)
      if (!shot.dead) expect(isBlocked(w, Math.floor(shot.pos.x), Math.floor(shot.pos.y)), `tick ${t}`).toBe(false)
      expect(Math.floor(shot.pos.y)).toBeGreaterThanOrEqual(2)
      expect(shot.projectile!.bounceLeft!).toBeLessThanOrEqual(left)
      left = shot.projectile!.bounceLeft!
    }
    expect(left).toBe(0)
    expect(shot.dead).toBe(true)
  })

  it('driven into a corner it comes back out the way it went in', () => {
    const w = lane()
    const v = HOT * Math.SQRT1_2
    const shot = round(w, 1.4, 1.4, -v, -v, { bounceLeft: 1 })
    projectileSystem(w)
    expect(shot.vel).toEqual({ x: v, y: v })
    expect(shot.pos.x).toBeGreaterThan(1)
    expect(shot.pos.y).toBeGreaterThan(1)
  })

  it('two walls that only touch at a corner leak no more hot rounds than cold ones', () => {
    // The gap between (20, 6) and (21, 7) has no width at all.
    const rows = walledRoom(40, 13).map((r) => [...r])
    for (let y = 1; y <= 6; y++) rows[y][20] = '#'
    for (let y = 7; y <= 11; y++) rows[y][21] = '#'
    const map = rows.map((r) => r.join(''))
    const leaks = (speed: number): number => {
      const w = worldFromRows(map)
      let n = 0
      for (let off = -0.6; off <= 0.6; off += 0.01) {
        for (let back = 1; back < 2.5; back += 0.1) {
          w.entities.length = 0
          const v = speed * Math.SQRT1_2
          const shot = round(w, 21 - back + off, 7 + back + off, v, -v)
          for (let t = 0; t < 12 && !shot.dead; t++) projectileSystem(w)
          if (!shot.dead || (shot.pos.x > 21.5 && shot.pos.y < 6.5)) n++
        }
      }
      return n
    }
    expect(leaks(HOT)).toBeLessThanOrEqual(leaks(14))
  })
})

describe('what a tick still means', () => {
  it('a round on its last tick hits whoever it passes before it runs out', () => {
    const w = lane()
    const late = body(w, 3.8)
    const shot = round(w, 3, LANE, HOT, 0, { ttl: 1 })
    projectileSystem(w)
    expect(hurt(late)).toBe(10)
    expect(shot.dead).toBe(true)
  })

  it('life is spent by the tick, however many looks the tick takes', () => {
    const w = lane()
    const shot = round(w, 3, LANE, HOT, 0, { ttl: 5 })
    for (let t = 1; t <= 4; t++) {
      projectileSystem(w)
      expect(shot.projectile!.ttl).toBe(5 - t)
      expect(shot.pos.x).toBeCloseTo(3 + HOT * SIM_DT * t, 9)
      expect(shot.dead).toBeFalsy()
    }
    projectileSystem(w)
    expect(shot.dead).toBe(true)
  })

  it('a seeker steers once a tick, so heat does not sharpen its turn', () => {
    const w = lane()
    const p = spawnPlayer(w, 0, 3, LANE)
    const prey = body(w, 9, LANE + 3)
    prey.ai = { rel: { [p.id]: { hate: 100 } }, faction: 'raider' } as unknown as Entity['ai']
    const shot = round(w, 3, LANE, HOT, 0, { ownerId: p.id, homing: 0.1 })
    projectileSystem(w)
    expect(shot.facing).toBeCloseTo(0.1, 12)
  })

  it('a lobbed shell passes over heads and bulkhead alike, however hard it was thrown', () => {
    const w = bulkhead()
    const under = body(w, BULKHEAD - 0.5)
    const shell = round(w, BULKHEAD - 1.5, LANE, HOT, 0, { arc: true, ttl: 3 })
    const x = shell.pos.x
    projectileSystem(w)
    expect(shell.pos.x).toBe(x + HOT * SIM_DT)
    projectileSystem(w)
    expect([shell.dead, hurt(under)]).toEqual([undefined, 0])
  })

  it('rolls no dice of its own', () => {
    const w = lane()
    body(w, 5)
    const before = w.rng.state()
    round(w, 3, LANE, HOT, 0, { pierceLeft: 2, bounceLeft: 2 })
    for (let t = 0; t < 30; t++) projectileSystem(w)
    expect(w.rng.state()).toBe(before)
  })

  it.each([
    ['a dud that never left the barrel', 0, 0],
    ['no number at all', NaN, 0],
    ['an endless one', Infinity, 0],
    ['one past the end of arithmetic', 1e300, 1e300],
    ['one that crosses the station in a tick', 1e6, 3],
  ])('%s still ends', (_label, vx, vy) => {
    const w = lane()
    const shot = round(w, 3, LANE, vx, vy, { ttl: 4, bounceLeft: 3 })
    for (let t = 0; t < 5; t++) projectileSystem(w)
    expect(shot.dead).toBe(true)
  })
})

describe("the coroner's report on a hot round", () => {
  const COLD = 14
  type Death = Extract<SimEvent, { type: 'death' }>

  /** Fly every round in `w` until the air is clear, and collect who fell. */
  const deaths = (w: World): Death[] => {
    for (let t = 0; t < 30; t++) projectileSystem(w)
    return w.events.filter((e): e is Death => e.type === 'death')
  }

  /** One round along `angle` at someone nearly dead `gap` tiles off, standing
   * `side` tiles off its line. */
  const report = (speed: number, angle: number, gap: number, side: number): Death => {
    const w = lane()
    const [c, s] = [Math.cos(angle), Math.sin(angle)]
    const [x, y] = [20, LANE]
    const b = body(w, x + c * gap - s * side, y + s * gap + c * side, 40)
    b.health!.hp = 5
    round(w, x, y, c * speed, s * speed)
    const [d, ...more] = deaths(w)
    expect(more).toEqual([])
    expect(d, `speed ${speed}, ${gap} tiles off, ${side} aside`).toMatchObject({ entityId: b.id })
    return d
  }

  it.each([0, 30, 45, 90, 135, 180, 250, 315])('fired at %i degrees, it reads the same as a cold one down the same line', (deg) => {
    const angle = (deg * Math.PI) / 180
    const flight = Math.round((deg / 360) * BLOW_DIRS) % BLOW_DIRS
    // Every gap lands the kill on a different hop; every side swings the line
    // from the round to the body a different way.
    for (let gap = 0.9; gap <= 4.5; gap += 0.15) {
      for (const side of [-0.4, -0.2, 0, 0.2, 0.4]) {
        const hot = report(HOT, angle, gap, side)
        expect(hot, `${gap} tiles off, ${side} aside`).toEqual(report(COLD, angle, gap, side))
        expect(hot).toMatchObject({ dir: flight, force: 25 })
      }
    }
  })

  it('a kill off a ricochet points the way the round came back, not the way it was fired', () => {
    const w = bulkhead()
    const behind = body(w, BULKHEAD - 1.5, LANE, 40)
    behind.health!.hp = 5
    round(w, BULKHEAD - 0.6, LANE, HOT, 0, { bounceLeft: 1 })
    projectileSystem(w)
    expect(w.events.filter((e) => e.type === 'death')).toMatchObject([{ entityId: behind.id, dir: BLOW_DIRS / 2, force: 25 }])
  })

  it('shards leave the one they burst on with his last hit point, and take the row behind along their own flight', () => {
    const w = lane()
    const first = body(w, 4.2, LANE, 11)
    const ranks = [-0.9, 0, 0.9].map((dy) => body(w, 6.2, LANE + dy, 5))
    round(w, 3, LANE, HOT, 0, { split: { count: 3, damage: 5, speed: HOT, ttl: 6 } })
    const fell = deaths(w)
    expect(first.health!.hp).toBe(1)
    expect(fell.map((d) => d.entityId).sort()).toEqual(ranks.map((r) => r.id).sort())
    const dirOf = (e: Entity): number => fell.find((d) => d.entityId === e.id)!.dir!
    const [left, mid, right] = ranks.map(dirOf)
    expect(mid).toBe(0)
    expect(right).toBeGreaterThan(0)
    expect(right).toBeLessThan(BLOW_DIRS / 4)
    expect(left).toBe(BLOW_DIRS - right)
  })
})

describe('the whole deck of cards, maxed, on one gun', () => {
  const everything = (): WeaponMod[] => Object.values(MODS).map((m) => ({ id: m.id, stacks: modMaxStacks(m.id) }))
  // Hot Loads leads, so it is inside every gun's live window.
  const deck = (): WeaponMod[] => everything().sort((a, b) => Number(b.id === 'velocity') - Number(a.id === 'velocity'))

  const range = (weapon: string): World => {
    const w = bulkhead()
    const p = spawnPlayer(w, 0, 12, LANE)
    arm(p, weapon).mods = deck()
    for (let i = 0; i < 5; i++) body(w, 15 + i, LANE - 1 + (i % 3), 60)
    return w
  }
  const hold = new Map([[0, { attack: true, aimX: 1, aimY: 0.1 }]])

  it.each(guns.map((d) => d.id))('%s stays inside the walls and on the number line', (weapon) => {
    const w = range(weapon)
    for (let t = 0; t < 90; t++) {
      runTicks(w, hold, 1)
      for (const e of w.entities) {
        if (e.kind !== 'projectile') continue
        expect(Number.isFinite(e.pos.x) && Number.isFinite(e.pos.y)).toBe(true)
        expect(isBlocked(w, Math.floor(e.pos.x), Math.floor(e.pos.y)), `tick ${t}`).toBe(false)
        expect(e.pos.x, `tick ${t}`).toBeLessThan(BULKHEAD)
      }
    }
  })

  it('a save taken with rounds in the air plays on to the same world', () => {
    const w = range('scatterFunnel')
    let saves = 0
    for (let t = 0; t < 60; t++) {
      runTicks(w, hold, 1)
      if (!w.entities.some((e) => e.kind === 'projectile')) continue
      saves++
      const again = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
      const here = deserializeWorld(serializeWorld(w))
      runTicks(again, hold, 5)
      runTicks(here, hold, 5)
      expectWorldEqual(again, here)
    }
    expect(saves).toBeGreaterThan(0)
  })
})

describe('in a real run', () => {
  it('five Hot Loads on the starting gun still puts a man down in the shots it should', () => {
    const w = lane()
    const p = spawnPlayer(w, 0, 3, LANE)
    arm(p, 'rivetDriver').mods = [{ id: 'velocity', stacks: 5 }]
    const target = body(w, 8, LANE, 14 * 4)
    let pulls = 0
    for (let t = 0; t < 200 && !target.dead; t++) {
      target.pos.x = 8 + 0.4 * Math.sin(t) // shifting on his feet
      target.vel = { x: 0, y: 0 }
      const cooling = p.combat!.cooldown
      tickWorld(w, new Map([[0, { seq: t, moveX: 0, moveY: 0, aimX: 1, aimY: 0, attack: true, interact: false, special: false, roll: false, throwItem: false, hotbar: -1 }]]))
      if (p.combat!.cooldown > cooling) pulls++
    }
    expect(target.dead).toBe(true)
    expect(pulls).toBe(4)
  })
})
