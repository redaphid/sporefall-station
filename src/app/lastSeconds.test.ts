// "It was the Lurker." "It was not the Lurker, I was looking at the Lurker." There is
// one way to settle that, and it is to look again. So the film has to be right: the same
// hands, the same station, the same last blow; and nothing at all rather than nearly.

import { describe, expect, it } from 'vitest'
import { StateRing } from '../debug/stateLink'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { serializeWorld } from '../game/serialize'
import { spawnProjectile } from '../game/systems/combat'
import { addStatus } from '../game/systems/statusFx'
import { createCityWorld, walledRoom, worldFromRows } from '../game/testkit'
import { spawnObject } from '../game/systems/objects'
import { emptyInput, SIM_DT, type EntityId, type InputCmd } from '../game/types'
import { tickWorld, type World } from '../game/world'
import { develop, filmOf, project, REEL_TICKS, type Ending, type Film } from './lastSeconds'

const walk = (moveX: number): InputCmd => ({ ...emptyInput(), moveX })

/** A room with nobody else in it, no way back up, and a player with `hp` left. */
const deck = (hp = 20, friend = false): { w: World; me: Entity; mate?: Entity } => {
  const w = worldFromRows(walledRoom(24, 14), { seed: 1228 })
  w.revivesLeft = 0
  const me = spawnPlayer(w, 0, 8, 7)
  me.health = { hp, max: 120, iframes: 0 }
  const mate = friend ? spawnPlayer(w, 1, 14, 7) : undefined
  return { w, me, ...(mate && { mate }) }
}

interface Shot {
  w: World
  ring: StateRing
  film: Film | undefined
  ticks: number
}
/** Play on until the run is over, as the main loop does, with something to happen on the way. */
const shoot = (w: World, { every = 30, hands = () => emptyInput(), then = () => {} }: { every?: number; hands?: (tick: number) => InputCmd; then?: (tick: number) => unknown } = {}): Shot => {
  const ring = new StateRing(w, every, REEL_TICKS)
  for (let i = 0; i < 2000 && !w.gameOver; i++) {
    then(i)
    const inputs = new Map(w.entities.flatMap((e): [number, InputCmd][] => (e.playerCtl ? [[e.playerCtl.playerId, hands(i)]] : [])))
    tickWorld(w, inputs)
    ring.observe(w, inputs)
  }
  expect(w.gameOver).toBe(true)
  return { w, ring, film: filmOf(ring, w), ticks: w.tick }
}
const developed = (film: Film | undefined): Ending | null => {
  const bath = develop(film!)
  for (let i = 0; i < 1000; i++) {
    const out = bath()
    if (out !== undefined) return out
  }
  throw new Error('it never came out')
}
/** Blows that are dealt between two ticks are not in the film. These are set up long
 * before it: whoever holds them stands ready, and lets go at the right moment. */
const angry = (w: World, kind: string, x: number, y: number, at: EntityId): Entity => {
  const e = spawnNpc(w, kind, x, y)
  e.ai!.mode = 'aggro'
  e.ai!.targetId = at
  return e
}

describe('who it was', () => {
  it('a brute, and which one of the three', () => {
    const { w, me } = deck()
    const asleep = [spawnNpc(w, 'brute', 8, 5.6), spawnNpc(w, 'brute', 8, 8.4)]
    for (const e of asleep) e.ai = undefined
    const brute = angry(w, 'brute', 15, 7, me.id)
    const { film } = shoot(w)
    const last = film!.end.events.find((e) => e.type === 'hit' && e.targetId === me.id)
    expect(last).toMatchObject({ took: expect.any(Number) })
    const hp = last?.type === 'hit' ? last.took : undefined
    expect(developed(film)).toEqual({ star: me.id, blow: { by: 'brute', byPlayer: undefined, dealer: brute.id, tick: w.tick, hp } })
  })

  it('the near one of two in a row, whoever was on the station first', () => {
    const { w, me } = deck()
    const back = spawnNpc(w, 'brute', 21, 7)
    back.ai = undefined
    const front = angry(w, 'brute', 15, 7, me.id)
    expect(developed(shoot(w).film)).toMatchObject({ star: me.id, blow: { by: 'brute', dealer: front.id } })
  })

  it('the fire, not the shot that had its share a moment before', () => {
    // The fire bites now and then, and the shot takes its time. `off` is how far away it
    // was let go; `damage` leaves next to nothing, or nearly everything.
    const set = (off: number, damage: number): { w: World; me: Entity } => {
      const { w, me } = deck(120)
      const far = spawnNpc(w, 'warden', 15 + off, 7)
      far.ai = undefined
      far.facing = Math.PI
      spawnProjectile(w, far, damage, 1.2, 40)
      addStatus(w, me, 'burning', 5000)
      return { w, me }
    }
    const blows = (w: World, me: Entity): string[] => w.events.flatMap((e) => (e.type === 'hit' && e.targetId === me.id ? [String(e.by)] : []))
    /** What is left of you in the tick in which both land, if there is one. */
    const left = (off: number): number | undefined => {
      const { w, me } = set(off, 1)
      for (let i = 0; i < 400; i++) {
        const { hp } = me.health!
        tickWorld(w, new Map())
        if (blows(w, me).length > 1) return hp
      }
      return undefined
    }
    const off = Array.from({ length: 40 }, (_, i) => i * 0.05).find((o) => left(o) !== undefined)!
    const { w, me } = set(off, left(off)! - 1)
    const { film } = shoot(w)
    expect(blows(w, me)).toEqual(['warden', 'burning'])
    const ending = developed(film)
    expect(ending).toMatchObject({ star: me.id, blow: { by: 'burning', hp: 1 } })
    expect(ending!.blow.dealer).toBeUndefined()
  })

  it('the one who shot, from behind the one who stood nearer', () => {
    const { w, me } = deck(120)
    const nearer = spawnNpc(w, 'warden', 8, 9.5)
    nearer.ai = undefined
    const far = spawnNpc(w, 'warden', 18, 7)
    far.ai = undefined
    far.facing = Math.PI
    // A slow one: it is in the air before the film begins, and all through it.
    spawnProjectile(w, far, 400, 0.6, 40)
    const { film } = shoot(w)
    expect(developed(film)).toMatchObject({ star: me.id, blow: { by: 'warden', dealer: far.id, hp: 120 } })
  })

  it.each(['burning', 'poisoned'])('%s, with nobody at the other end of it', (status) => {
    const { w, me } = deck(60)
    const gone = spawnNpc(w, 'cinder', 20, 12)
    gone.ai = undefined
    addStatus(w, me, status, 5000, gone.id)
    // Standing still would heal it off.
    const { film } = shoot(w, { hands: (t) => walk(t % 60 < 30 ? 1 : -1) })
    const ending = developed(film)!
    expect(ending).toMatchObject({ star: me.id, blow: { by: status } })
    expect(ending.blow.dealer).toBeUndefined()
    // So the ring goes round whoever it was on.
    const reel = project(film!, ending, -1)
    while (!reel.culprit && !reel.over) reel.advance(SIM_DT)
    expect(reel.culprit).toMatchObject({ id: me.id })
  })

  it('yourself, off the wall in front of you', () => {
    const { w, me } = deck(120)
    me.pos.x = me.prevPos.x = 20
    // And whoever stood beside you: they fall after you, and it is not their film.
    const beside = spawnNpc(w, 'warden', 20, 8)
    beside.ai = undefined
    spawnProjectile(w, me, 0, 0.6, 40, 0, undefined, { explodeRadius: 4, explodeDamage: 400 })
    const { film } = shoot(w)
    expect(film!.end.events.flatMap((e) => (e.type === 'death' ? [e.entityId] : []))).toEqual([me.id, beside.id])
    expect(developed(film)).toMatchObject({ star: me.id, blow: { by: 'player', byPlayer: me.id, dealer: me.id } })
  })

  it('a friend, who fell first', () => {
    const { w, me, mate } = deck(120, true)
    w.revivesLeft = 2
    mate!.facing = Math.PI
    spawnProjectile(w, mate!, 400, 0.6, 40)
    mate!.health!.hp = 2
    addStatus(w, mate!, 'burning', 300)
    const { film } = shoot(w)
    expect(mate!.playerCtl!.downed).toBeDefined()
    expect(developed(film)).toMatchObject({ star: me.id, blow: { by: 'player', byPlayer: mate!.id, dealer: mate!.id } })
  })

  it('somebody who has left since: the blow is told, and nobody is pointed at in their place', () => {
    const { w, me } = deck(120)
    const far = spawnNpc(w, 'warden', 14, 7)
    far.facing = Math.PI
    spawnProjectile(w, far, 400, 0.6, 40)
    far.dead = true
    const other = spawnNpc(w, 'warden', 20, 10)
    other.ai = undefined
    spawnObject(w, 'barrel', 21, 3) // which is no kind of anybody
    const ending = developed(shoot(w).film)!
    expect(ending).toMatchObject({ star: me.id, blow: { hp: 120 } })
    expect(ending.blow.by).toBeUndefined()
    expect(ending.blow.dealer).toBeUndefined()
  })

  it('a barrel that is not there any more', () => {
    const { w, me } = deck(20)
    me.health!.max = 20
    const barrel = spawnObject(w, 'barrel', 9, 7)
    const far = spawnNpc(w, 'warden', 20, 7)
    far.ai = undefined
    far.facing = Math.PI
    spawnProjectile(w, far, 400, 1.2, 40)
    const { film } = shoot(w)
    const ending = developed(film)!
    expect(w.byId.has(barrel.id)).toBe(false)
    expect(ending.star).toBe(me.id)
    // Whatever the station calls it, something is there to be pointed at up to the end.
    const reel = project(film!, ending, -1)
    let seen
    while (!reel.over) {
      reel.advance(SIM_DT)
      seen = reel.culprit ?? seen
      if (reel.world.tick >= ending.blow.tick) expect(reel.culprit).toBeDefined()
    }
    expect(Math.abs(seen!.y - 7)).toBeLessThan(1)
  })

  it('somebody who went with you: the ring stays where they stood', () => {
    const { w, me } = deck(20)
    me.health!.max = 20
    spawnObject(w, 'barrel', 9, 7)
    const near = spawnNpc(w, 'warden', 10.6, 7)
    near.ai = undefined
    near.health!.hp = 1
    near.facing = Math.PI
    spawnProjectile(w, near, 400, 0.3, 40)
    const { film } = shoot(w)
    const ending = developed(film)!
    expect(ending).toMatchObject({ star: me.id, blow: { by: 'warden', dealer: near.id } })
    expect(w.byId.has(near.id)).toBe(false)
    const reel = project(film!, ending, -1)
    let after = 0
    while (!reel.over) {
      reel.advance(SIM_DT)
      if (reel.world.byId.has(near.id)) continue
      after++
      expect(reel.culprit).toMatchObject({ id: near.id, y: expect.closeTo(7, 0) })
    }
    expect(after).toBeGreaterThan(10)
  })
})

describe('nothing, rather than nearly', () => {
  const bout = (): { w: World; me: Entity; brute: Entity } => {
    const { w, me } = deck(60)
    return { w, me, brute: angry(w, 'brute', 14, 7, me.id) }
  }

  it.each([
    [400, 'spoils it, however light'],
    [5, 'is no matter, if it was before the film begins'],
  ])('a hand on the scales between two ticks (%i) %s', (at) => {
    const { w, me } = deck(120)
    const far = spawnNpc(w, 'warden', 18, 7)
    far.ai = undefined
    far.facing = Math.PI
    spawnProjectile(w, far, 400, 0.6, 40)
    const { film } = shoot(w, { then: (t) => t === at && (me.pos.x += 1e-9) })
    expect(film!.run.world.tick).toBeGreaterThan(5)
    expect(film!.run.world.tick).toBeLessThan(400)
    expect(developed(film) === null).toBe(at === 400)
  })

  it.each([
    ['another end', (f: Film) => ({ ...f, end: { ...f.end, revivesLeft: 1 } })],
    ['another last blow', (f: Film) => ({ ...f, end: { ...f.end, events: f.end.events.map((e) => (e.type === 'hit' ? { ...e, by: 'lurker' } : e)) } })],
    ['a tick short', (f: Film) => ({ ...f, run: { ...f.run, frames: f.run.frames.slice(0, -1) } })],
    ['a tick from the middle gone', (f: Film) => ({ ...f, run: { ...f.run, frames: f.run.frames.filter((_, i) => i !== 9) } })],
    ['one press of a button too many', (f: Film) => ({ ...f, run: { ...f.run, frames: f.run.frames.map((fr, i) => (i === 9 ? { ...fr, inputs: [[0, walk(1)] as [number, InputCmd]] } : fr)) } })],
    ['no world at all', (f: Film) => ({ ...f, run: { ...f.run, world: {} as never } })],
  ])('%s: no film', (_, spoil) => {
    const { film } = shoot(bout().w)
    expect(developed(film)).not.toBeNull()
    expect(developed(spoil(film!))).toBeNull()
  })

  it('nobody falls in it: the run ended some other way, and there is nobody to show', () => {
    const { w, me } = deck(120)
    addStatus(w, me, 'burning', 60)
    const ring = new StateRing(w, 30, REEL_TICKS)
    for (let i = 0; i < 90; i++) {
      tickWorld(w, new Map())
      ring.observe(w, new Map())
    }
    expect(developed(filmOf(ring, w))).toBeNull()
  })

  it('less than two seconds of it is none', () => {
    const { w, me } = deck(5)
    addStatus(w, me, 'burning', 300)
    const { film, ticks } = shoot(w)
    expect(ticks).toBeLessThan(60)
    expect(film).toBeUndefined()
  })
})

describe('how much of it', () => {
  const idle = (n: number, floorAt = -1): StateRing => {
    const w = worldFromRows(walledRoom(24, 14), { seed: 1 })
    spawnPlayer(w, 0, 8, 7)
    const ring = new StateRing(w, 30, REEL_TICKS)
    for (let i = 0; i < n; i++) {
      if (i === floorAt) w.floor++
      tickWorld(w, new Map())
      ring.observe(w, new Map())
    }
    return ring
  }

  it.each([[0], [1], [29], [30], [31], [100], [239], [240], [241], [299], [1000], [1015]])('after %i ticks: the last eight seconds, or all there is', (n) => {
    const { world, frames } = idle(n).lastTicks(REEL_TICKS)
    expect(frames.length).toBeGreaterThanOrEqual(Math.min(n, REEL_TICKS))
    expect(frames.length).toBeLessThan(REEL_TICKS + 30)
    expect(frames.map((f) => f.tick)).toEqual(Array.from({ length: frames.length }, (_, i) => n - frames.length + 1 + i))
    expect(world.tick).toBe(n - frames.length)
  })

  it('and it does not hoard: after an hour it holds no more than it needs', () => {
    expect(idle(3000).lastTicks(1e9).frames.length).toBeLessThan(REEL_TICKS + 30)
  })

  it('a link still gets its one to two seconds, and not a tick more', () => {
    for (let n = 0; n < 400; n += 7) {
      const { world, frames } = idle(n).rewind()
      expect(world.tick + frames.length).toBe(n)
      expect(frames.length).toBeLessThan(60)
      expect(frames.length).toBeGreaterThanOrEqual(Math.min(n, 30))
    }
  })

  it('never from the floor before: it stands on another map', () => {
    const { world, frames } = idle(400, 300).lastTicks(REEL_TICKS)
    expect(world.floor).toBe(2)
    expect(world.tick + frames.length).toBe(400)
    expect(world.tick).toBeGreaterThanOrEqual(300)
  })
})

describe('the run stays over', () => {
  it('looked at twice, in the dark and in the light, not a byte of it has moved', () => {
    const { w, me } = deck(60)
    angry(w, 'brute', 14, 7, me.id)
    const { film } = shoot(w)
    const { solid, tiles } = w.level
    const was = JSON.stringify([serializeWorld(w), film, [...solid], [...tiles]])
    for (let i = 0; i < 2; i++) {
      const reel = project(film!, developed(film)!, -1)
      expect(reel.world).not.toBe(w)
      while (!reel.over) {
        reel.advance(1 / 60)
        reel.view()
      }
    }
    expect(JSON.stringify([serializeWorld(w), film, [...w.level.solid], [...w.level.tiles]])).toBe(was)
    expect(w.level.solid).toBe(solid)
  })

  it('and the copy stands on the same deck, which nobody has to build again', () => {
    const w = createCityWorld(7, 3)
    w.revivesLeft = 0
    const me = w.entities.find((e) => e.playerCtl) ?? spawnPlayer(w, 0, w.level.spawn.x, w.level.spawn.y)
    for (const e of w.entities) if (e.ai) e.dead = true
    me.health = { hp: 30, max: 120, iframes: 0 }
    addStatus(w, me, 'burning', 2000)
    const { film } = shoot(w, { hands: (t) => walk(t % 60 < 30 ? 1 : -1) })
    const ending = developed(film)
    expect(ending).not.toBeNull()
    expect(project(film!, ending!, -1).world.level).toBe(w.level)
  })
})

describe('how it is shown', () => {
  const reel = (steady = false) => {
    const { w, me } = deck(60)
    const brute = angry(w, 'brute', 14, 7, me.id)
    const { film } = shoot(w)
    return { w, me, brute, film: film!, reel: project(film!, developed(film)!, -7, steady) }
  }
  /** Seconds on the wall until the last blow lands, and from there to the end. */
  const time = (r: ReturnType<typeof reel>['reel'], end: number): [number, number] => {
    const [before, after] = [0, 0]
    const t = [before, after]
    for (let i = 0; !r.over && i < 5000; i++) {
      r.advance(1 / 60)
      t[Number(r.world.tick >= end)] += 1 / 60
    }
    return t as [number, number]
  }

  it('every tick of it once, with what happened in it, and then a little more', () => {
    const { w, film, reel: r } = reel()
    const ticks: number[] = []
    const hits: number[] = []
    r.onTick = () => {
      ticks.push(r.world.tick)
      hits.push(...r.world.events.flatMap((e) => (e.type === 'hit' && e.targetId === r.star!.id ? [r.world.tick] : [])))
    }
    while (!r.over) r.advance(1 / 60)
    expect(ticks.slice(0, film.run.frames.length)).toEqual(film.run.frames.map((f) => f.tick))
    expect(ticks).toEqual(Array.from(ticks, (_, i) => film.run.world.tick + 1 + i))
    expect(ticks.at(-1)! - w.tick).toBeGreaterThan(10)
    expect(hits.at(-1)).toBe(w.tick)
  })

  it('slowly at the end; and at one pace for a steady picture', () => {
    const { w, film, reel: quick } = reel()
    const seconds = film.run.frames.length / 30
    const [to, from] = time(quick, w.tick)
    expect(to).toBeGreaterThan(seconds + 1)
    expect(to).toBeLessThan(seconds + 2)
    expect(from).toBeCloseTo(1.6, 0)
    const calm = reel(true)
    expect(time(calm.reel, calm.w.tick)[0]).toBeCloseTo(seconds, 0)
  })

  it('says nothing of the end of a run, which has been told', () => {
    const { reel: r } = reel()
    while (!r.over) {
      r.advance(1 / 60)
      expect(r.view()).toMatchObject({ gameOver: false, runEpoch: -7, self: { id: r.star!.id } })
    }
    expect(r.world.gameOver).toBe(true)
  })

  it('counts down to the blow, and points only when it is near', () => {
    const { reel: r, film, brute, me } = reel()
    expect(r.left).toBeCloseTo(film.run.frames.length / 30, 5)
    expect(r.culprit).toBeUndefined()
    let last = r.left
    while (!r.over) {
      r.advance(1 / 60)
      expect(r.left).toBeLessThanOrEqual(last)
      last = r.left
      expect(!!r.culprit).toBe(r.left <= 0.8 + 1e-9)
      if (r.culprit) expect(r.culprit.id).toBe(brute.id)
      expect(r.alpha).toBeGreaterThanOrEqual(0)
      expect(r.alpha).toBeLessThan(1)
    }
    expect(last).toBe(0)
    expect(r.star!.id).toBe(me.id)
  })

  it('a page that slept through half of it runs no faster for it', () => {
    const { w, reel: r } = reel()
    r.advance(0.25)
    expect(r.world.tick).toBeLessThan(w.tick)
    for (let i = 0; i < 100 && !r.over; i++) r.advance(0.25)
    expect(r.over).toBe(true)
  })
})
