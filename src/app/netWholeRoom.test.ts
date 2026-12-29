// "Behind you." "There is nobody behind me." There was: ten tiles off, at the edge of
// Bram's glass, where Odile saw it plainly. But Bram stood in the canteen, and the canteen
// has sixty chairs. His phone had been told of every one of them, and then the list was full.
//
// Now a thing that bites is told before a thing you sit on, unless you are all but sitting
// on it. And a line over the internet, which can carry it, brings the whole screen.

import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity, type EntityKind } from '../game/entity'
import { populateWorld } from '../game/populate'
import { setupFloor } from '../game/systems/missions'
import { addEntity, createWorld } from '../game/world'
import { encodeSnapshot } from '../net/protocol/messages'
import { MAX_DATAGRAM } from '../net/transport/rtcTransport'
import type { LinkMedium } from '../net/types'
import { coopRig } from './earshotTestkit'
import { PHONE } from './lineUp'
import { ONLINE_ENTITY_CAP, SNAPSHOT_ENTITY_CAP } from './netHost'

const FRAME = 1 / 60
const LINES: LinkMedium[] = ['bluetooth', 'online']

/** An empty floor with Bram in the middle, and Odile a step beside him. */
const canteen = async (medium: LinkMedium, bookless = false) => {
  const rig = await coopRig({ medium, bookless })
  const { world } = rig.hostSession
  const crew = world.entities.filter((e) => e.playerCtl)
  world.entities.length = 0
  world.byId.clear()
  delete world.mission.targetEntityId
  crew.forEach((e, i) => {
    world.entities.push(e)
    world.byId.set(e.id, e)
    e.pos = { x: 40 - i, y: 30 }
    e.prevPos = { ...e.pos }
  })
  const [bram] = crew.filter((e) => e.playerCtl!.playerId === rig.guestSession.slot)
  const put = (kind: EntityKind, archetype: string, dx: number, dy: number): Entity => {
    const e = makeEntity(kind, archetype, bram.pos.x + dx, bram.pos.y + dy, 0.3)
    return addEntity(world, e)
  }
  return {
    rig,
    world,
    bram,
    put,
    /** `n` chairs round about, none nearer than `from` and none as far as `to`. */
    chairs: (n: number, from: number, to: number): Entity[] =>
      Array.from({ length: n }, (_, i) => {
        const [d, a] = [from + ((to - from) * i) / n, i * 2.4]
        // On the rim of a square, which is how the host measures.
        const m = Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)))
        return put('interactable', 'chair', (Math.cos(a) / m) * d, (Math.sin(a) / m) * d)
      }),
    /** Whom and what Bram's phone knows of, once the host has spoken again. */
    seen: async (): Promise<Set<number>> => {
      for (let i = 0; i < 4; i++) rig.host.frame(2 * FRAME)
      await rig.deliver()
      rig.guest.frame(2 * FRAME)
      return new Set(rig.guestSession.renderView().entities.map((e) => e.id))
    },
  }
}

describe.each(LINES)('in a room full of chairs, over %s', (medium) => {
  it('the brute at the edge of the glass is there', async () => {
    const c = await canteen(medium)
    c.chairs(60, 2, 9)
    const brute = c.put('npc', 'brute', 11, 0)
    expect(await c.seen()).toContain(brute.id)
  })

  it('and so are the fire and the bullet', async () => {
    const c = await canteen(medium)
    c.chairs(60, 2, 9)
    const hurts = [c.put('fire', 'fire', -10.5, 2), c.put('projectile', 'projectile', 8, 4)]
    hurts[1].projectile = undefined // hangs in the air for the picture
    const seen = await c.seen()
    expect(hurts.filter((e) => !seen.has(e.id)).map((e) => e.archetype)).toEqual([])
  })

  it('what is at your feet comes before anybody over there', async () => {
    const c = await canteen(medium)
    const near = c.chairs(30, 1, 3)
    for (let i = 0; i < 120; i++) c.put('npc', 'brute', 9 + (i % 5), (i % 20) - 10)
    const seen = await c.seen()
    expect(near.filter((e) => !seen.has(e.id))).toEqual([])
  })

  it('of the chairs, those on a phone, and of those the near ones', async () => {
    const c = await canteen(medium)
    const all = c.chairs(200, 1, 13)
    const seen = await c.seen()
    const onGlass = (e: Entity) => Math.abs(e.pos.y - c.bram.pos.y) < PHONE.y
    const [glass, upstairs] = [all.filter(onGlass), all.filter((e) => !onGlass(e))].map((l) => l.map((e) => seen.has(e.id)))
    expect(glass.lastIndexOf(true)).toBe(glass.indexOf(false) - 1)
    expect(upstairs).not.toContain(true)
    expect(seen.size).toBe(medium === 'online' ? ONLINE_ENTITY_CAP : SNAPSHOT_ENTITY_CAP)
  })

  it('the crew, however many brutes there are', async () => {
    const c = await canteen(medium)
    for (let i = 0; i < 300; i++) c.put('npc', 'brute', (i % 7) - 3, (i % 5) - 2)
    const crew = c.world.entities.filter((e) => e.playerCtl)
    crew.find((e) => e !== c.bram)!.pos.x = 5
    const seen = await c.seen()
    expect(crew.every((e) => seen.has(e.id))).toBe(true)
  })
})

// Ten times a second a phone without a book is given the list anew, and whoever is not on it
// is gone.
describe.each(LINES)('whoever is there stays there, over %s', (medium) => {
  const cap = medium === 'online' ? ONLINE_ENTITY_CAP : SNAPSHOT_ENTITY_CAP
  /** A list with room for one more, a chair eight tiles off, and somebody about as pressing. */
  const lastPlace = async () => {
    const c = await canteen(medium, true)
    const crew = c.world.entities.length
    c.chairs(cap - crew - 1, 1, 4)
    const chair = c.put('interactable', 'chair', 0, 5)
    const brute = c.put('npc', 'brute', 13.5, 0)
    /** Who has the last place, with the brute this far off. */
    const who = async (dx: number): Promise<string> => {
      brute.pos.x = brute.prevPos.x = c.bram.pos.x + dx
      const seen = await c.seen()
      return [chair, brute].filter((e) => seen.has(e.id)).map((e) => e.archetype).join()
    }
    return { ...c, chair, brute, who }
  }

  it('a chair does not come and go while a brute paces over there', async () => {
    const { who } = await lastPlace()
    const seen = [await who(13.5)]
    for (let i = 0; i < 8; i++) seen.push(await who(i % 2 ? 13 : 12))
    expect(new Set(seen)).toEqual(new Set(['chair']))
  })

  it('nor does the brute, once it has come nearer', async () => {
    const { who } = await lastPlace()
    const seen = [await who(9)]
    for (let i = 0; i < 8; i++) seen.push(await who(i % 2 ? 13 : 12))
    expect(new Set(seen)).toEqual(new Set(['brute']))
  })

  it('but a place is no home: whoever comes much nearer has it', async () => {
    const { who } = await lastPlace()
    expect([await who(13.5), await who(9), await who(13.9)]).toEqual(['chair', 'brute', 'brute'])
    const again = await lastPlace()
    expect(await again.who(9)).toBe('brute')
    again.chair.pos.y = again.bram.pos.y + 2
    expect(await again.who(13)).toBe('chair')
  })

  it('a friend who has just come in is not told by what another knows', async () => {
    const { who, chair, rig } = await lastPlace()
    await who(13.5)
    const [desk] = [...(rig.hostSession as unknown as { peers: Map<string, { told: ReadonlySet<number> }> }).peers.values()]
    expect(desk.told.has(chair.id)).toBe(true)
    desk.told = new Set()
    // Forgotten, it goes by distance alone, and there the brute is ahead.
    expect(await who(12)).toBe('brute')
  })
})

describe('how far', () => {
  const spots = [
    ['well inside', 12, 0],
    ['far to the side', 21, 0],
    ['far to the other side', -21, 3],
    ['a screen up', 3, -13],
    ['feet below the glass', -8, 15],
    ['two screens off', 26, 0],
    ['beyond the ceiling', 0, -17],
  ] as const
  it.each([
    ['online', [true, true, true, true, true, false, false]],
    ['bluetooth', [true, false, false, true, false, false, false]],
  ] as const)('over %s', async (medium, there) => {
    const c = await canteen(medium)
    const them = spots.map(([, x, y]) => c.put('npc', 'stalker', x, y))
    const seen = await c.seen()
    expect(them.map((e, i) => [spots[i][0], seen.has(e.id)])).toEqual(spots.map(([name], i) => [name, there[i]]))
  })
})

describe('a word that fits the envelope', () => {
  it('a full picture of a fight goes in one datagram', () => {
    const entities = Array.from({ length: ONLINE_ENTITY_CAP }, (_, i) => ({
      id: 60_000 + i,
      archetype: i % 10 === 0 ? 'projectile' : 'brute',
      x: i,
      y: i,
      facing: 1,
      hpPct: 1,
      flags: 255,
      ...(i % 10 === 0 ? { mods: [{ id: 'rapid', stacks: 3 }] } : {}),
      ...(i % 6 === 1 ? { statuses: ['burning'] } : {}),
      ...(i % 4 === 1 ? { aiming: true as const } : {}),
      ...(i % 8 === 1 ? { struck: true as const } : {}),
    }))
    const bytes = encodeSnapshot({ tick: 1e9, floor: 9, alarm: 3, epoch: 255, lastInputSeq: 65_535, entities })
    expect(bytes.length).toBeLessThanOrEqual(MAX_DATAGRAM)
  })
})

// The canteen burns. Everybody in it has drawn, and everybody has just fired.
describe('more to say than fits', () => {
  const inferno = async (medium: LinkMedium) => {
    const c = await canteen(medium)
    const letters: Uint8Array[] = []
    const { peers } = c.rig.hostSession as unknown as { peers: Map<string, { queue: { queueSnapshot(b: Uint8Array): void }; strikers: Set<Entity> }> }
    const [desk] = [...peers.values()]
    const post = desk.queue.queueSnapshot.bind(desk.queue)
    desk.queue.queueSnapshot = (b) => (letters.push(b), post(b))
    const mob = Array.from({ length: 140 }, (_, i) => {
      const e = c.put('npc', 'stalker', 2 + i * 0.09, (i % 11) - 5)
      return Object.assign(e, { aimShown: true, fx: { burning: { until: 1e9, stacks: 1 } } })
    })
    /** The hall's own Alpha, and it is nowhere near. */
    const alpha = c.put('npc', 'brute', 60, 20)
    c.world.mission.targetEntityId = alpha.id
    const step = c.rig.hostSession.tick.bind(c.rig.hostSession)
    c.rig.hostSession.tick = (...a) => {
      for (const e of mob) desk.strikers.add(e)
      step(...a)
    }
    const seen = await c.seen()
    return { ...c, letters: letters.map((l) => l.length), mob, alpha, seen }
  }

  it('online it is cut to one datagram, from the far end', async () => {
    const { letters, mob, alpha, world, seen } = await inferno('online')
    expect(letters.length).toBeGreaterThan(0)
    expect(Math.max(...letters)).toBeLessThanOrEqual(MAX_DATAGRAM)
    // And not to less than need be: one more of them would not have gone in.
    expect(Math.min(...letters)).toBeGreaterThan(MAX_DATAGRAM - 60)
    const told = mob.map((e) => seen.has(e.id))
    expect(told[0]).toBe(true)
    expect(told).toContain(false)
    // Us, the friend, and the one we came for are never what is cut.
    for (const e of [alpha, ...world.entities.filter((e) => e.playerCtl)]) expect(seen, e.archetype).toContain(e.id)
  })

  it('a radio takes it in pieces, as it always has', async () => {
    const { letters, seen, alpha } = await inferno('bluetooth')
    expect(seen.size).toBe(SNAPSHOT_ENTITY_CAP)
    expect(Math.max(...letters)).toBeGreaterThan(SNAPSHOT_ENTITY_CAP * 13)
    expect(seen).toContain(alpha.id)
  })
})

// Where creatures stand is where people walk. A phone at arm's length shows 11.6 tiles to
// each side and 5.6 up and down (740 x 360, 32 px to a tile).
//
// Then the furniture. On the same floors, one place in three wanted a door, a shelf, or
// something that somebody had dropped.
describe('on real floors, wherever Bram stands', () => {
  it.each([
    ['online', 0],
    ['bluetooth', 0.01],
  ] as const)('over %s, nobody on his screen is kept from him', { timeout: 60_000 }, async (medium, allowed) => {
    let on = 0
    const kept: string[] = []
    for (const [seed, floor] of [[1, 1], [2, 3], [5, 4], [3, 6], [8, 7]] as const) {
      const c = await canteen(medium)
      const from = createWorld(seed, floor)
      populateWorld(from)
      setupFloor(from)
      for (const e of from.entities) if (!e.playerCtl) addEntity(c.world, { ...e, ai: undefined, vel: { x: 0, y: 0 }, intent: { x: 0, y: 0 } })
      const folk = c.world.entities.filter((e) => e.kind === 'npc')
      for (const at of folk.filter((_, i) => i % 4 === 0)) {
        Object.assign(c.bram.pos, at.pos)
        c.bram.health!.hp = c.bram.health!.max
        const seen = await c.seen()
        for (const e of folk) {
          if (e.dead || Math.abs(e.pos.x - c.bram.pos.x) > 11.5 || Math.abs(e.pos.y - c.bram.pos.y) > 5.5) continue
          on++
          if (!seen.has(e.id)) kept.push(`seed ${seed} floor ${floor}: ${e.archetype}`)
        }
      }
    }
    expect(on).toBeGreaterThan(300)
    expect(kept.length / on, kept.slice(0, 5).join('; ')).toBeLessThanOrEqual(allowed)
  })

  it.each([
    ['a small phone', 11.6, 5.6, 0.05],
    ['a long one', 14.3, 6.4, 0.12],
  ])('online, on %s, hardly a place where a door or a crate is wanting', { timeout: 60_000 }, async (_, x, y, allowed) => {
    const wanting: string[] = []
    let places = 0
    for (const [seed, floor] of [[2, 3], [5, 4], [3, 6], [8, 7], [4, 9]] as const) {
      const c = await canteen('online')
      const from = createWorld(seed, floor)
      populateWorld(from)
      setupFloor(from)
      for (const e of from.entities) if (!e.playerCtl) addEntity(c.world, { ...e, ai: undefined, vel: { x: 0, y: 0 }, intent: { x: 0, y: 0 } })
      for (const at of c.world.entities.filter((e) => e.kind === 'npc' || e.kind === 'door').filter((_, i) => i % 5 === 0)) {
        Object.assign(c.bram.pos, at.pos)
        c.bram.health!.hp = c.bram.health!.max
        const seen = await c.seen()
        places++
        const gone = c.world.entities.filter((e) => !e.dead && !seen.has(e.id) && Math.abs(e.pos.x - c.bram.pos.x) < x && Math.abs(e.pos.y - c.bram.pos.y) < y)
        if (gone.length > 0) wanting.push(`seed ${seed} floor ${floor}: ${gone.map((e) => e.archetype).join()}`)
      }
    }
    expect(places).toBeGreaterThan(80)
    expect(wanting.length / places, wanting.slice(0, 5).join('; ')).toBeLessThanOrEqual(allowed)
  })
})
