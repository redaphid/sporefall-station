// @vitest-environment happy-dom
//
// Some news is told once: the Alpha has shown itself, the lights in this wing
// are out. Whoever was on the stairs at the time still has to be told, or they
// walk into a lit room, look for a monster with no name, and wonder why the
// others are whispering.
//
// A real host, real friends, and what is on the friends' screens.

import { describe, expect, it } from 'vitest'
import { spawnNpc } from '../game/populate'
import { spawnObject } from '../game/systems/objects'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type SimEvent } from '../game/types'
import { createWorld, type World } from '../game/world'
import { updateDarkWing, type DarkWing } from '../render/complexLook'
import { createScreens } from '../ui/screens'
import type { Transport, TransportEvent } from '../net/types'
import { NetClientSession } from './netClient'
import { NetHostSession, SNAPSHOT_ENTITY_CAP } from './netHost'

const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r))
}
const input = { sample: emptyInput }

/** The Alpha's den, small enough that whoever comes in sees it. */
const den = (): World => {
  const w = worldFromRows(walledRoom(12, 10), { seed: 5 })
  const boss = spawnNpc(w, 'boss', 7.5, 5.5)
  boss.speed = 0
  boss.health = { hp: 150_000, max: 200_000, iframes: 0 }
  return w
}

/** An indoor floor whose lights are about to fail. */
const wards = (): World => {
  const w = createWorld(11, 3)
  w.level.complex!.vents = []
  return w
}

/** A host, and a door that friends come and go by. */
const party = async (make: () => World) => {
  let toHost: (e: TransportEvent) => void = () => {}
  const ears = new Map<string, (e: TransportEvent) => void>()
  const transport: Transport = {
    role: 'host',
    medium: 'online',
    maxPacket: 65536,
    start: async () => {},
    stop: async () => {},
    sendPacket: async (peer, bytes) => ears.get(peer)?.({ type: 'data', peer: 'host', bytes: bytes.slice() }),
    on: (h) => ((toHost = h), () => {}),
    peers: () => [...ears.keys()],
  }
  const host = new NetHostSession(1, 'Host', input, transport, 'casual', undefined, make)
  await host.start()

  const friend = async () => {
    let hear: (e: TransportEvent) => void = () => {}
    let peer = ''
    const session = new NetClientSession('Friend', input, {
      role: 'client',
      medium: 'online',
      maxPacket: 65536,
      start: async () => {},
      stop: async () => {},
      reconnect: async () => {},
      sendPacket: async (_p, bytes) => {
        if (ears.has(peer)) toHost({ type: 'data', peer, bytes: bytes.slice() })
      },
      on: (h) => ((hear = h), () => {}),
      peers: () => ['host'],
    } satisfies Transport)
    await session.start()
    const mount = document.createElement('div')
    const screens = createScreens(mount)
    const heard: SimEvent[] = []
    let dark: DarkWing | null = null
    const f = {
      session,
      heard,
      come: async (as: string) => {
        ears.set((peer = as), (e) => hear(e))
        toHost({ type: 'peerConnected', peer })
        hear({ type: 'peerConnected', peer: 'host' })
        await settle()
      },
      drop: async () => {
        ears.delete(peer)
        toHost({ type: 'peerDisconnected', peer, reason: 'error' })
        hear({ type: 'peerDisconnected', peer: 'host', reason: 'error' })
        await settle()
      },
      relay: async () => {
        toHost({ type: 'pathChanged', peer, path: 'relay' })
        await settle()
      },
      frame: () => {
        session.tick()
        const view = session.renderView()
        heard.push(...view.events)
        dark = updateDarkWing(dark, view.events, view.simTick ?? view.tick)
        screens.update(view)
      },
      bar: () => mount.querySelector<HTMLElement>('[data-role="boss-bar"]')!.style.display !== 'none',
      dark: () => dark,
      told: (type: SimEvent['type']) => heard.filter((e) => e.type === type).length,
    }
    friends.push(f)
    return f
  }
  const friends: { frame: () => void }[] = []
  const play = async (ticks: number): Promise<void> => {
    for (let i = 0; i < ticks; i++) {
      host.tick()
      await settle()
      for (const f of friends) f.frame()
    }
  }
  return { host, friend, play }
}

/** The den, seen into by everyone already there. */
const inTheDen = async () => {
  const p = await party(den)
  p.host.beginGame()
  await p.play(5)
  expect(p.host.world.mission.bossRevealed).toBe(true)
  return p
}
/** The wards, one wing of them dark. */
const inTheDark = async () => {
  const p = await party(wards)
  p.host.beginGame()
  await p.play(2)
  const d = p.host.world.director!
  d.nextLightsAt = 0
  await p.play(1)
  expect(d.dark).toBeDefined()
  return { ...p, d }
}

describe('news told once, to whoever was not there', () => {
  it('a latecomer sees the health bar of an Alpha that has already shown itself', async () => {
    const { friend, play } = await inTheDen()
    const late = await friend()
    await late.come('late')
    await play(6)
    expect(late.session.phase).toBe('playing')
    expect(late.bar()).toBe(true)
    const boss = late.session.renderView().entities.find((e) => e.archetype === 'boss')!
    expect(boss.health!.max).toBe(200_000)
    expect(boss.health!.hp / boss.health!.max).toBeCloseTo(0.75, 1)
  })

  it('a friend who was off the air for the entrance finds the bar up on coming back', async () => {
    const { host, friend, play } = await party(() => worldFromRows(walledRoom(12, 10), { seed: 5 }))
    const f = await friend()
    await f.come('a')
    host.beginGame()
    await play(4)
    await f.drop()
    spawnNpc(host.world, 'boss', 7.5, 5.5).speed = 0
    await play(4)
    expect(host.world.mission.bossRevealed).toBe(true)
    expect(f.told('bossReveal')).toBe(0)
    await f.come('b')
    await play(6)
    expect(f.bar()).toBe(true)
  })

  /** A hall long enough to back away in: the friend stands `far` tiles off. */
  const hall = async (far: number, more: (w: World) => void = () => {}) => {
    const p = await party(() => {
      const w = worldFromRows(walledRoom(44, 10), { seed: 5 })
      spawnNpc(w, 'boss', 7.5, 5.5).speed = 0
      more(w)
      return w
    })
    const f = await p.friend()
    await f.come('a')
    const alpha = () => f.session.renderView().entities.find((e) => e.archetype === 'boss')
    const stand = () => {
      const { world } = p.host
      for (const e of world.entities) if (e.playerCtl) e.health!.hp = e.health!.max
      const body = world.entities.find((e) => e.playerCtl?.playerId === 1)!
      Object.assign(body.pos, { x: 7.5 + far, y: 5.5 })
      return world.entities.find((e) => e.archetype === 'boss')!
    }
    /** So many ticks out there, and on how many of them the bar was up. */
    const wait = async (ticks: number): Promise<number> => {
      let up = 0
      for (let i = 0; i < ticks; i++) {
        stand()
        await p.play(1)
        if (f.bar()) up++
      }
      return up
    }
    return { ...p, f, alpha, stand, wait }
  }

  it.each([13, 15, 34])('backing away %i tiles does not take his bar down, and it still tells the truth', async (far) => {
    const { host, f, alpha, stand, wait, play } = await hall(far)
    host.beginGame()
    await play(6)
    expect(f.bar()).toBe(true)
    expect(await wait(40)).toBe(40)
    stand().health!.hp *= 0.5
    await wait(8)
    expect(alpha()!.health!.hp / alpha()!.health!.max).toBeCloseTo(0.5, 1)
    stand().dead = true
    await wait(8)
    expect(f.bar()).toBe(false)
    expect(alpha()).toBeUndefined()
  })

  it('a stockroom of crates does not crowd him out', async () => {
    const { host, f, wait, play } = await hall(30, (w) => {
      for (let i = 0; i < 90; i++) spawnObject(w, 'crate', 32.5 + (i % 10), 1.5 + (i % 7))
    })
    host.beginGame()
    await play(6)
    expect(await wait(30)).toBe(30)
    const seen = f.session.renderView().entities
    expect(seen.length).toBeGreaterThan(40)
    expect(seen.length).toBeLessThanOrEqual(SNAPSHOT_ENTITY_CAP)
  })

  it('ADVERSARIAL: before he shows himself, nobody far away is told that he is there', async () => {
    const { host, alpha, stand, wait } = await hall(30, (w) => {
      for (let y = 1; y < 9; y++) w.level.solid[y * w.level.w + 12] = 1
      for (let x = 1; x < 12; x++) w.level.solid[2 * w.level.w + x] = 1
    })
    host.beginGame()
    for (const e of host.world.entities) if (e.playerCtl) Object.assign(e.pos, { x: 38.5, y: 5.5 })
    await wait(20)
    expect(stand().dead).toBeFalsy()
    expect(host.world.mission.bossRevealed).toBeFalsy()
    expect(alpha()).toBeUndefined()
  })

  it('a wing gone dark is dark for a latecomer, until the lights come back for everyone', async () => {
    const { host, friend, play, d } = await inTheDark()
    const { wing, until } = d.dark!
    const late = await friend()
    await late.come('late')
    await play(6)
    expect(late.dark()).toEqual({ wing, until, rect: host.world.level.complex!.wings[wing].rect })
    host.world.tick = until - 2
    await play(6)
    expect(host.world.director!.dark).toBeUndefined()
    expect(late.dark()).toBeNull()
  })

  it('is not told twice to a friend who saw it, dropped or not', async () => {
    const { host, friend, play } = await party(den)
    const f = await friend()
    await f.come('a')
    host.beginGame()
    await play(6)
    expect(f.told('bossReveal')).toBe(1)
    await f.relay()
    await play(6)
    await f.drop()
    await play(3)
    await f.come('b')
    await play(6)
    expect(f.session.phase).toBe('playing')
    expect(f.bar()).toBe(true)
    expect(f.told('bossReveal'), 'the entrance card is for an entrance').toBe(1)
  })

  it('ADVERSARIAL: says nothing of an Alpha nobody has met, one that is dead, or lights that are on', async () => {
    const quiet = await party(() => {
      const w = den()
      for (const y of [1, 2, 3, 4, 5, 6, 7, 8]) w.level.solid[y * w.level.w + 6] = 1
      return w
    })
    quiet.host.beginGame()
    await quiet.play(3)
    expect(quiet.host.world.mission.bossRevealed).toBeFalsy()
    const a = await quiet.friend()
    await a.come('a')
    await quiet.play(1)
    expect(a.told('bossReveal')).toBe(0)

    const over = await inTheDen()
    over.host.world.entities.find((e) => e.archetype === 'boss')!.dead = true
    await over.play(2)
    const b = await over.friend()
    await b.come('b')
    await over.play(4)
    expect(b.told('bossReveal')).toBe(0)
    expect(b.bar()).toBe(false)

    const lit = await inTheDark()
    lit.host.world.tick = lit.d.dark!.until - 1
    await lit.play(3)
    const c = await lit.friend()
    await c.come('c')
    await lit.play(4)
    expect(c.told('lightsOut')).toBe(0)
  })

  it('ADVERSARIAL: telling a latecomer changes nothing in the world, nor what the others are told', async () => {
    const { host, friend, play } = await party(den)
    const early = await friend()
    await early.come('early')
    host.beginGame()
    await play(6)
    const late = await friend()
    const rng = host.world.rng.state()
    const events = host.world.events.length
    await late.come('late')
    expect(host.world.rng.state()).toBe(rng)
    expect(host.world.events.length).toBe(events)
    await play(6)
    expect(early.told('bossReveal')).toBe(1)
    expect(late.told('bossReveal')).toBe(1)
  })
})
