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
import { ONLINE_ENTITY_CAP, SNAPSHOT_ENTITY_CAP } from './netHost'

const FRAME = 1 / 60
const LINES: LinkMedium[] = ['bluetooth', 'online']

/** An empty floor with Bram in the middle, and Odile a step beside him. */
const canteen = async (medium: LinkMedium) => {
  const rig = await coopRig({ medium })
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

  it('of the chairs, the near ones', async () => {
    const c = await canteen(medium)
    const all = c.chairs(200, 1, 13)
    const seen = await c.seen()
    const told = all.map((e) => seen.has(e.id))
    expect(told.lastIndexOf(true)).toBe(told.indexOf(false) - 1)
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

// Where creatures stand is where people walk. A phone at arm's length shows 11.6 tiles to
// each side and 5.6 up and down (740 x 360, 32 px to a tile).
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
})
