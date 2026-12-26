// Somebody is hit. On the phone that runs the fight they go white and flinch, in
// the same breath as the spark. The friend across the room used to see one in
// three stand there and take it.
//
// A real host and a real friend, blow for blow. The last few tests are about
// phones that have not been updated yet, and will not say so.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { SnapFlags } from '../game/snapshot'
import { applyDamage, FLASH_TICKS } from '../game/systems/combat'
import { addStatus } from '../game/systems/statusFx'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type EntityId, type InputCmd, type SimEvent } from '../game/types'
import type { World } from '../game/world'
import type { InputSource } from '../input/input'
import { wireEvents, type HitNews } from '../net/protocol/messages'
import { coopRig, type CoopRig, type CoopRigOptions, type PlayOptions } from './earshotTestkit'
import { netGuest, SELF, wire } from './netGuestTestkit'

const immortal = (e: Entity): void => void (e.health!.hp = e.health!.max = 1e6)
const everyTick = { hostDraws: (i: number) => i % 2 === 0, guestDraws: (i: number) => i % 2 === 0 }

/** Two of each thing that hits back, and none of them can be put down. */
const brawl = (): World => {
  const w = worldFromRows(walledRoom(22, 14), { seed: 5 })
  for (const [i, who] of (['mutant', 'drowner', 'brute', 'gloamhound', 'acolyte', 'breacher'] as const).entries()) {
    immortal(spawnNpc(w, who, 11.5, 2.5 + i * 1.7))
    immortal(spawnNpc(w, who, 16.5, 2.5 + i * 1.7))
  }
  return w
}
/** The same room, and everyone in it asleep on their feet. */
const dormitory = (): World => {
  const w = brawl()
  for (const e of w.entities) if (e.ai) Object.assign(e, { speed: 0, status: { stun: 1e6, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 } })
  return w
}

/** Holds the trigger and sweeps the room. */
const gunner = (turn: number): InputSource => {
  let t = 0
  return { sample: (): InputCmd => ({ ...emptyInput(), attack: true, aimX: Math.cos((t++ * turn) / 40), aimY: Math.sin((t * turn) / 40) }) }
}

const rigOf = async (opts: CoopRigOptions): Promise<CoopRig> => {
  const rig = await coopRig({ makeWorld: brawl, ...opts })
  for (const [i, e] of rig.hostSession.world.entities.filter((q) => q.playerCtl).entries()) {
    immortal(e)
    arm(e, 'scatterFunnel')
    e.pos = { x: 5.5, y: 5.5 + i * 3 }
  }
  return rig
}

/** Strike a body on the host's next tick. The sim wipes its events as a tick
 * begins, so the news of the blow is rung in as the tick ends. */
const strike = (rig: CoopRig, e: Entity): void => {
  const { world } = rig.hostSession
  e.health!.iframes = 0
  world.events.length = 0
  expect(applyDamage(world, e, 5, 1, 1, 0, -1)).toBe(5)
  rig.ring(...world.events.splice(0))
}

/** Every time a body was struck, as each phone drew it, by the tick it did. A
 * slow phone may draw the flinch and miss the flash. */
interface Whites {
  host: Map<EntityId, number[]>
  friend: Map<EntityId, number[]>
}
const watch = (rig: CoopRig): Whites => {
  const out: Whites = { host: new Map(), friend: new Map() }
  const until = { host: new Map<EntityId, number>(), friend: new Map<EntityId, number>() }
  for (const who of ['host', 'friend'] as const) {
    const dev = who === 'host' ? rig.host : rig.guest
    dev.readers.push((view) => {
      for (const { id, status } of view.entities) {
        const flash = status?.hitFlashUntil ?? 0
        if (flash > 0 && flash !== until[who].get(id)) out[who].set(id, [...(out[who].get(id) ?? []), view.tick])
        until[who].set(id, flash)
      }
    })
  }
  return out
}
const counts = (m: Map<EntityId, number[]>): Record<string, number> => Object.fromEntries([...m].map(([id, at]) => [id, at.length]))

const jitter = (i: number): number => (i * 7919) % 5

describe('every blow the host sees land, the friend sees land', () => {
  it.each<[string, CoopRigOptions, Partial<PlayOptions>]>([
    ['side by side', {}, {}],
    ['a line that stutters', {}, { lag: jitter }],
    ['a quarter of a second behind', {}, { lag: () => 15 }],
    ['online, one snapshot in five lost', { loses: (n) => n % 5 === 2 }, { lag: jitter }],
    ['online, most snapshots lost', { loses: (n) => n % 6 !== 0 }, { lag: () => 6 }],
    ['the friend`s phone draws every third frame', {}, { guestDraws: (i) => i % 6 === 0 }],
    ['a radio, one packet at a time', { radio: 244 }, { lag: () => 2 }],
  ])('%s', async (_name, opts, line) => {
    const rig = await rigOf({ hostInput: gunner(1), guestInput: () => gunner(-1), ...opts })
    const whites = watch(rig)
    await rig.play({ frames: 60 * 12, ...everyTick, ...line })
    const total = [...whites.host.values()].flat().length
    expect(total).toBeGreaterThan(60)
    expect(whites.host.size).toBeGreaterThan(5) // the players too, not only what they shoot
    expect(counts(whites.friend)).toEqual(counts(whites.host))
  })

  it('on every beat between two snapshots, the friend`s own body and the host`s', async () => {
    const rig = await rigOf({ makeWorld: dormitory })
    const whites = watch(rig)
    const { world } = rig.hostSession
    const [host, friend] = world.entities.filter((e) => e.playerCtl)
    await rig.play({ frames: 30, ...everyTick })
    for (let n = 0; n < 9; n++) {
      strike(rig, host)
      strike(rig, friend)
      // 19 ticks: one further along between two snapshots each time.
      await rig.play({ frames: 38, ...everyTick })
    }
    for (const id of [host.id, friend.id]) {
      expect(whites.host.get(id)).toHaveLength(9)
      expect(whites.friend.get(id)).toHaveLength(9)
      expect(new Set(whites.host.get(id)!.map((t) => t % 3)).size).toBe(3)
    }
  })

  it('goes white in the very frame that brings the spark, whatever became of the snapshots', async () => {
    let cut = false
    const rig = await rigOf({ hostInput: gunner(1), guestInput: () => gunner(-1), loses: () => cut })
    await rig.play({ frames: 60, ...everyTick })
    cut = true // from here on the friend has nothing but the news
    let sparks = 0
    rig.guest.readers.push((view) => {
      for (const ev of view.events as readonly (SimEvent & HitNews)[]) {
        if (ev.type !== 'hit' || !ev.blow) continue
        const body = view.entities.find((e) => e.id === ev.targetId)
        if (!body) continue
        sparks++
        expect(body.status!.hitFlashUntil).toBeGreaterThan(view.tick)
      }
    })
    await rig.play({ frames: 60 * 6, ...everyTick, lag: jitter })
    expect(sparks).toBeGreaterThan(20)
  })
})

describe('a burn is not a blow', () => {
  it('a body on fire hurts, sparks, and never flinches, on either phone', async () => {
    const rig = await rigOf({ makeWorld: dormitory })
    const { world } = rig.hostSession
    const npc = world.entities.find((e) => e.archetype === 'mutant')!
    const whites = watch(rig)
    let burns = 0
    rig.guest.readers.push((view) => (burns += view.events.filter((e) => e.type === 'hit' && e.targetId === npc.id).length))
    addStatus(world, npc, 'burning', 120)
    await rig.play({ frames: 300, ...everyTick })
    expect(burns).toBeGreaterThan(3)
    expect(counts(whites.host)).toEqual({})
    expect(counts(whites.friend)).toEqual({})
  })

  it('and a burn on the heels of a blow does not make it two', async () => {
    const rig = await rigOf({ makeWorld: dormitory })
    const { world } = rig.hostSession
    const npc = world.entities.find((e) => e.archetype === 'mutant')!
    const whites = watch(rig)
    await rig.play({ frames: 10, ...everyTick })
    addStatus(world, npc, 'burning', 400)
    for (let n = 0; n < 12; n++) {
      strike(rig, npc)
      await rig.play({ frames: 34, ...everyTick })
    }
    expect(counts(whites.host)).toEqual({ [npc.id]: 12 })
    expect(counts(whites.friend)).toEqual({ [npc.id]: 12 })
  })
})

describe('phones that have not been updated', () => {
  const hit = (targetId: number, news: HitNews = {}): SimEvent => ({ type: 'hit', x: 5, y: 5, targetId, amount: 3, ...news }) as SimEvent
  const flashOf = (g: Awaited<ReturnType<typeof netGuest>>, id: number): number => {
    const view = g.session.peekView()
    return (view.entities.find((e) => e.id === id)?.status?.hitFlashUntil ?? 0) - view.tick
  }
  const white = (id: number, archetype = 'mutant') => ({ ...wire(id, archetype), flags: SnapFlags.HitFlash })

  it('an older host names no blows: its snapshots are believed, as they always were', async () => {
    const g = await netGuest()
    g.snap(wire(20, 'mutant'))
    g.events(hit(20))
    expect(flashOf(g, 20)).toBeLessThanOrEqual(0)
    g.snap(white(20))
    expect(flashOf(g, 20)).toBeGreaterThan(0)
  })

  it('a host that does name them is not asked twice', async () => {
    const g = await netGuest()
    g.snap(wire(20, 'mutant'))
    g.events(hit(20, { blow: true }))
    expect(flashOf(g, 20)).toBe(FLASH_TICKS)
    g.session.tick()
    g.session.tick()
    g.snap(white(20))
    expect(flashOf(g, 20)).toBe(FLASH_TICKS - 2)
  })

  it('an older friend still finds the mark in the snapshots', async () => {
    const rig = await rigOf({ makeWorld: dormitory })
    const { world } = rig.hostSession
    const npc = world.entities.find((e) => e.archetype === 'mutant')!
    const guest = rig.guestSession as unknown as { flash: () => void }
    guest.flash = () => {} // it has never heard of blows
    const whites = watch(rig)
    for (let n = 0; n < 9; n++) {
      strike(rig, npc)
      await rig.play({ frames: 38, ...everyTick })
    }
    expect(whites.friend.get(npc.id)?.length).toBeGreaterThanOrEqual(5)
  })

  it('ADVERSARIAL: blows on nobody, on a door, on a body long gone, and nonsense', async () => {
    const g = await netGuest()
    g.snap(wire(20, 'mutant'), wire(21, 'door'))
    g.events(hit(999, { blow: true }), hit(21, { blow: true }), hit(20, { blow: 'yes' as never }), hit(20, { blow: null as never }), hit(-1, { blow: true }))
    g.snap(wire(21, 'door'))
    g.events(hit(20, { blow: true }))
    const { entities } = g.session.renderView()
    expect(entities.map((e) => e.id).sort((a, b) => a - b)).toEqual([SELF, 21])
    g.goDown()
    g.events(hit(21, { blow: true }))
    expect(g.session.peekView().entities.some((e) => e.id === 21)).toBe(false)
  })

  it('costs a radio less than it did: a hit lands on the half-pixel, and that pays for the word', () => {
    const size = (evs: SimEvent[]): number => JSON.stringify(evs).length
    const raw: SimEvent = { type: 'hit', x: 14.283917465021, y: 9.7120034417762, targetId: 31, amount: 3 }
    const [told] = wireEvents([raw], { isBlow: () => true })
    expect(told).toMatchObject({ targetId: 31, amount: 3, blow: true })
    expect(size([told])).toBeLessThan(size([raw]))
    for (const axis of ['x', 'y'] as const) expect(Math.abs((told as typeof raw)[axis] - raw[axis])).toBeLessThanOrEqual(1 / 128)
  })

  it('leaves the host`s own events alone, and says nothing when not asked', () => {
    const events: SimEvent[] = [{ type: 'hit', x: 1, y: 1, targetId: 3, amount: 2 }, { type: 'explosion', x: 1, y: 1, radius: 2 }]
    const before = structuredClone(events)
    expect(wireEvents(events, { isBlow: (id) => id === 3 })).toEqual([{ ...events[0], blow: true }, events[1]])
    expect(wireEvents(events, { isBlow: (id) => id === 4 })).toEqual(before)
    expect(wireEvents(events)).toEqual(before)
    expect(events).toEqual(before)
  })
})
