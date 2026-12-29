// Everybody in the station who was badly hurt ran, and everybody was called back: by the
// speakers, by their squad, by a door that still wanted barring. They went as far as the
// corner, looked round it, and there you were. Seven ticks out, seven ticks back, for as
// long as they lived. Now a flight is a flight: the call is heard when it is over.

import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity } from '../entity'
import { spawnPlayer } from '../player'
import { populateWorld, spawnNpc } from '../populate'
import { deserializeWorld, serializeWorld } from '../serialize'
import { expectWorldEqual, walledRoom, worldFromRows } from '../testkit'
import { SIM_RATE, emptyInput } from '../types'
import { addEntity, createWorld, tickWorld, type World } from '../world'
import { spawnRaid } from './groups'

const [X, Y] = [60, 30]

/** Somebody who will not die of what follows. */
const player = (w: World, x: number, y: number): Entity => {
  const p = spawnPlayer(w, 0, x, y)
  p.health = { hp: 1e6, max: 1e6, iframes: 0 }
  return p
}

/** The job is done and the station is calling out where you stand (missions.raiseStationAlert). */
const alarm = (w: World, p: Entity): void =>
  void Object.assign(w.mission, { bossAggroTriggered: true, alertTick: w.tick, alertFocusId: p.id, alertMark: { ...p.pos } })

const brain = (w: World, who: string, behavior: string, more: object = {}): Entity => {
  const e = spawnNpc(w, who, X + 4, Y)
  Object.assign(e.ai!, { behavior, ...more })
  return e
}

/** Three who move as one, the hurt one nearest to you. The other two have left their guns
 * at home: with them, they shot it in the back on its way out. */
const squad = (role: 'lead' | 'flank' | 'rear') => (w: World): Entity => {
  const hurt = brain(w, 'acolyte', 'squad', { squad: { id: 7, role } })
  const others = (['lead', 'flank', 'rear'] as const).filter((r) => r !== role)
  others.forEach((r, i) => {
    const mate = spawnNpc(w, 'acolyte', X + 6, Y - 1 + 2 * i)
    Object.assign(mate.ai!, { behavior: 'squad', squad: { id: 7, role: r } })
    mate.combat = { weapon: 'fists', cooldown: 0 }
    delete mate.loadout
  })
  return hurt
}

const BRAINS: Record<string, (w: World, p: Entity) => Entity> = {
  'an ordinary warden': (w) => brain(w, 'warden', 'basic'),
  'a warden on its beat': (w) => brain(w, 'warden', 'patrol', { params: { waypoints: [{ x: X - 3, y: Y }, { x: X + 6, y: Y }] } }),
  'an acolyte on the hunt': (w) => brain(w, 'acolyte', 'hunter'),
  'one who bars doors': (w) => brain(w, 'acolyte', 'barricader'),
  'the lead of a squad': squad('lead'),
  'the flank of a squad': squad('flank'),
  'the rear of a squad': squad('rear'),
  'a raider with no medic': (w, p) => {
    spawnRaid(w, 'assault', { x: X + 6, y: Y }, p, ['grunt', 'grunt', 'grunt'])
    return w.entities.find((e) => e.ai?.group)!
  },
  'a hound': (w) => brain(w, 'gloamhound', 'hound'),
}

const scene = (who: string, alert: boolean, share = 0.12) => {
  const w = worldFromRows(walledRoom(2 * X, 2 * Y))
  w.hostile = true
  const p = player(w, X, Y)
  const e = BRAINS[who](w, p)
  e.health!.hp = Math.max(1, Math.round(e.health!.max * share))
  if (alert) alarm(w, p)
  return { w, p, e, far: () => Math.hypot(e.pos.x - p.pos.x, e.pos.y - p.pos.y), clear: 2 * e.ai!.sightRange }
}

const run = (w: World, seconds: number, each: () => boolean | void = () => {}): void => {
  for (let t = 0; t < seconds * SIM_RATE; t++) {
    tickWorld(w, new Map([[0, emptyInput()]]))
    if (each()) return
  }
}

const CASES = Object.keys(BRAINS).flatMap((who) => [
  [who, 'on a quiet floor', false] as const,
  [who, 'with the station calling', true] as const,
])

describe('whoever runs because they are badly hurt', () => {
  it.each(CASES)('%s, %s: runs until it is well clear, and hears nobody on the way', (who, _, alert) => {
    const { w, e, far, clear } = scene(who, alert)
    let fled = false
    let best = 0
    run(w, 12, () => {
      fled ||= e.ai!.goal === 'flee'
      if (!fled) return
      expect(far(), `tick ${w.tick}, once ${best.toFixed(1)} tiles away, now to ${e.ai!.goal}`).toBeGreaterThan(best - 0.5)
      best = Math.max(best, far())
      if (best < clear) expect(e.ai!.goal, `${best.toFixed(1)} of ${clear} tiles`).toBe('flee')
      return best > clear
    })
    expect(best).toBeGreaterThan(clear)
  })

  it.each(Object.keys(BRAINS))('%s: well clear of you, it hears the station again and comes back', (who) => {
    const { w, e, far, clear } = scene(who, true)
    let away = 0
    let back = Infinity
    run(w, 40, () => {
      if (away < clear - 1) away = Math.max(away, far())
      else back = Math.min(back, far())
    })
    expect(e.dead).toBeFalsy()
    expect(away).toBeGreaterThan(clear - 1)
    // Hounds answer no speakers. They go home, and home is where the den was.
    if (e.ai!.behavior !== 'hound') expect(back).toBeLessThan(e.ai!.sightRange + 1)
  })

  it.each(CASES)('%s, %s: a whole minute, and no flight that ends before it has begun', (who, _, alert) => {
    const { w, e } = scene(who, alert)
    let was = e.ai!.goal
    let since = 0
    const flights: number[] = []
    run(w, 60, () => {
      const now = e.ai!.goal
      if (now === 'flee' && was !== 'flee') since = w.tick
      if (now !== 'flee' && was === 'flee') flights.push(w.tick - since)
      was = now
    })
    expect(flights.filter((ticks) => ticks < SIM_RATE / 2)).toEqual([])
    // Out of your sight, a look back, and out again: four seconds of it at the least.
    expect(flights.length).toBeLessThanOrEqual(15)
  })

  /** The lead out of your sight, a shut door at its elbow, its squad still far behind. */
  const atTheDoor = (share: number, mind: object) => {
    const { w, p, e } = scene('the lead of a squad', false, share)
    const door = makeEntity('door', 'door', X + 11, Y, 0.5)
    door.door = { open: false, locked: false, lockLevel: 0 }
    addEntity(w, door)
    for (const m of w.entities.filter((m) => m.ai?.squad)) m.pos = m === e ? { x: X + 9.5, y: Y } : { x: X + 5, y: Y + 9 }
    Object.assign(e.ai!, { targetId: p.id, thinkAt: 0, ...mind })
    const goals = new Set<string | undefined>()
    run(w, 1, () => void goals.add(e.ai!.goal))
    return [...goals]
  }

  it('a shut door on the way out: the lead who runs does not stop to hold it for the others', () => {
    expect(atTheDoor(0.12, { mode: 'flee', goal: 'flee' })).toEqual(['flee'])
    expect(atTheDoor(1, { mode: 'aggro', goal: 'pursue', lastKnownTargetPos: { x: X + 16, y: Y } })).toContain('stack')
  })

  it.each(CASES)('%s, %s: nobody is left to run from, and it stops running', (who, _, alert) => {
    const { w, p, e, far, clear } = scene(who, alert)
    run(w, 12, () => far() > e.ai!.sightRange + 1.5)
    expect(e.ai!.goal).toBe('flee')
    expect(far()).toBeLessThan(clear)
    p.dead = true
    run(w, 1)
    expect(e.ai!.goal).not.toBe('flee')
  })

  it.each(CASES)('%s, %s: in good health it does not run at all', (who, _, alert) => {
    const { w, e, far } = scene(who, alert, 1)
    run(w, 6, () => expect(e.ai!.goal).not.toBe('flee'))
    expect(far()).toBeLessThan(e.ai!.sightRange)
  })

  it.each(CASES)('%s, %s: saved in the middle of the flight, it runs on to the same tile', (who, _, alert) => {
    const { w, e, far } = scene(who, alert)
    run(w, 12, () => far() > e.ai!.sightRange + 1)
    const other = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
    run(w, 8)
    run(other, 8)
    expectWorldEqual(other, w)
  })
})

/** Real floors, real company: you step up to somebody, everybody near you is suddenly in
 * a very bad way, and you walk a small square for ten seconds. */
const evening = (floor: number, seed: number, pick: number, alert: boolean): string[] => {
  const w = createWorld(seed, floor)
  const p = player(w, 2, 2)
  populateWorld(w)
  w.hostile = true
  const folk = w.entities.filter((e) => e.ai && !e.dead)
  const one = folk[Math.floor(folk.length * pick)]
  p.pos = { x: one.pos.x + 1, y: one.pos.y }
  p.prevPos = { ...p.pos }
  if (alert) alarm(w, p)
  run(w, 2)
  const near = w.entities.filter((e) => e.ai?.targetId === p.id && !e.dead && e.archetype !== 'boss' && Math.hypot(e.pos.x - p.pos.x, e.pos.y - p.pos.y) < 9)
  const book = new Map(near.map((e) => [e, { was: e.ai!.goal, since: 0, short: 0 }]))
  for (const e of near) e.health!.hp = Math.max(1, Math.round(e.health!.max * 0.15))
  for (let t = 0; t < 10 * SIM_RATE; t++) {
    const [moveX, moveY] = [[1, 0], [0, 1], [-1, 0], [0, -1]][Math.floor(t / 40) % 4]
    tickWorld(w, new Map([[0, { ...emptyInput(), moveX, moveY }]]))
    for (const [e, b] of book) {
      const now = e.ai!.goal
      if (now === 'flee' && b.was !== 'flee') b.since = t
      // Whoever breaks off to fetch a warden, or stalks, has somewhere else to be.
      if (now !== 'flee' && b.was === 'flee' && now !== 'alert' && t - b.since < SIM_RATE / 2) b.short++
      b.was = now
    }
  }
  return [...book].filter(([, b]) => b.short > 1).map(([e, b]) => `floor ${floor} seed ${seed}: ${e.ai!.behavior ?? 'basic'} ${e.archetype} ${e.id} shivered ${b.short} times`)
}

describe('on real floors', () => {
  it.each([
    ['quiet', false],
    ['on alert', true],
  ])('%s: nobody shivers at a corner', { timeout: 120_000 }, (_, alert) => {
    const all = [1, 3, 5].flatMap((floor) => [1, 2, 3].flatMap((seed) => [0.3, 0.7].flatMap((pick) => evening(floor, seed, pick, alert))))
    expect(all).toEqual([])
  })
})
