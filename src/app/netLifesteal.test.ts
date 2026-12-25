// Lifesteal's flash over the co-op link (issue #11). A joiner has no sim of its
// own: it learns of a heal from the host's event, and its bar must flash for its
// own blood and not for the host's.
//
// Host: Odile Marsh, dredge crew. Joiner: Bram, who swore he never felt a thing.

import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity } from '../game/entity'
import { PLAYER_HP } from '../game/player'
import { emptyInput } from '../game/types'
import { addEntity } from '../game/world'
import type { InputSource } from '../input/input'
import { encodeJson } from '../net/framing/codec'
import { MsgType, type PeerId, type Transport, type TransportEvent } from '../net/types'
import { createHealFlash, type HealFlashLook } from '../ui/healFlashModel'
import { createEventLog } from './eventLog'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'
import type { Session } from './session'

class MockHub {
  hostTransport: Transport
  private hostHandler: ((e: TransportEvent) => void) | null = null
  private centrals = new Map<PeerId, (bytes: Uint8Array) => void>()

  constructor() {
    const deliver = (fn: (() => void) | undefined): Promise<void> => Promise.resolve().then(() => fn?.())
    this.hostTransport = {
      role: 'host',
      medium: 'local',
      maxPacket: 180,
      start: async () => {},
      stop: async () => {},
      sendPacket: (peer: PeerId, bytes: Uint8Array) => deliver(() => this.centrals.get(peer)?.(bytes)),
      on: (h) => {
        this.hostHandler = h
        return () => {}
      },
      peers: () => [...this.centrals.keys()],
    }
  }

  private deliverToHost(peer: PeerId, bytes: Uint8Array): Promise<void> {
    return Promise.resolve().then(() => this.hostHandler?.({ type: 'data', peer, bytes }))
  }

  addClient(
    name: string,
    input: InputSource,
  ): { session: NetClientSession; connect: () => void; drop: () => void; peer: PeerId } {
    const peer: PeerId = `central-${this.centrals.size + 1}`
    let clientHandler: ((e: TransportEvent) => void) | null = null
    this.centrals.set(peer, (bytes) => void Promise.resolve().then(() => clientHandler?.({ type: 'data', peer: 'host', bytes })))
    const clientTransport: Transport = {
      role: 'client',
      maxPacket: 180,
      medium: 'local',
      start: async () => {},
      stop: async () => {},
      sendPacket: (_p: PeerId, bytes: Uint8Array) => this.deliverToHost(peer, bytes),
      on: (h) => {
        clientHandler = h
        return () => {}
      },
      peers: () => ['host'],
    }
    const session = new NetClientSession(name, input, clientTransport)
    const connect = (): void => {
      void Promise.resolve().then(() => this.hostHandler?.({ type: 'peerConnected', peer }))
      void Promise.resolve().then(() => clientHandler?.({ type: 'peerConnected', peer: 'host' }))
    }
    const drop = (): void => {
      this.centrals.delete(peer)
      void Promise.resolve().then(() => this.hostHandler?.({ type: 'peerDisconnected', peer, reason: 'remote' }))
      void Promise.resolve().then(() => clientHandler?.({ type: 'peerDisconnected', peer: 'host', reason: 'remote' }))
    }
    return { session, connect, drop, peer }
  }

}

const idle: InputSource = { sample: () => emptyInput() }

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0))
}

/** A phone's hp bar, fed the way main.ts feeds it. `drawn` frames per sim tick. */
const bar = (session: Session) => {
  const log = createEventLog()
  const flash = createHealFlash()
  return (): HealFlashLook & { ofBar: number } => {
    const view = session.renderView()
    if ('world' in session) log.afterTick(view.tick, view.events)
    else log.frame(view.tick, view.events)
    const look = flash.update({ ...view, eventLog: log.entries })
    return { ...look, ofBar: look.hp / (view.self?.health?.max ?? 1) }
  }
}

const crew = async () => {
  const hub = new MockHub()
  const host = new NetHostSession(303, 'Odile', idle, hub.hostTransport)
  const joiner = hub.addClient('Bram', idle)
  await host.start()
  await joiner.session.start()
  joiner.connect()
  await flush()
  host.beginGame()
  await flush()
  const w = host.world
  const odile = w.entities.find((e) => e.playerCtl?.playerId === 0)!
  const bram = w.byId.get(host.peersBySlot.get(1)!.entityId!)!
  for (const e of w.entities) if (e.ai) e.dead = true // nobody else in this fight
  for (const p of [odile, bram]) p.health = { hp: 60, max: PLAYER_HP, iframes: 99999 }
  const bars = { odile: bar(host), bram: bar(joiner.session) }
  const seen: { odile: HealFlashLook[]; bram: (HealFlashLook & { ofBar: number })[] } = { odile: [], bram: [] }
  /** `n` ticks at 60 fps: two drawn frames a tick, the link delivering between them. */
  const run = async (n: number): Promise<void> => {
    for (let i = 0; i < n; i++) {
      joiner.session.tick()
      seen.bram.push(bars.bram())
      host.tick()
      await flush()
      seen.odile.push(bars.odile())
      seen.bram.push(bars.bram())
    }
  }
  /** `owner` lands a Vampiric round worth `heal` hp on a fresh body beside them. */
  const bleed = (owner: Entity, heal: number): void => {
    const foe = addEntity(w, makeEntity('npc', 'civilian', owner.pos.x + 0.8, owner.pos.y))
    foe.health = { hp: 10000, max: 10000, iframes: 0 }
    const round = makeEntity('projectile', 'projectile', owner.pos.x + 0.5, owner.pos.y, 0.1)
    round.vel = { x: 3, y: 0 }
    round.projectile = { ownerId: owner.id, damage: heal * 4, ttl: 40, lifestealFrac: 0.25 }
    addEntity(w, round)
  }
  await run(6)
  return { w, odile, bram, run, bleed, seen }
}

const peak = (looks: HealFlashLook[]): number => Math.max(...looks.map((l) => l.glow))

describe('lifesteal on a joiner`s bar', () => {
  it('flashes the joiner for the joiner`s heal, and leaves the host dark', async () => {
    const { bram, run, bleed, seen } = await crew()
    bleed(bram, 6)
    await run(12)
    expect(bram.health!.hp).toBe(66)
    expect(Math.max(...seen.bram.map((l) => l.hp))).toBe(6)
    expect(peak(seen.bram)).toBeGreaterThan(0.5)
    expect(peak(seen.odile)).toBe(0)
  })

  it('leaves the joiner dark for the host`s heal', async () => {
    const { odile, run, bleed, seen } = await crew()
    bleed(odile, 6)
    await run(12)
    expect(odile.health!.hp).toBe(66)
    expect(peak(seen.odile)).toBeGreaterThan(0.5)
    expect(peak(seen.bram)).toBe(0)
  })

  it('shows the joiner the same flash the host would see for the same heal', async () => {
    const both = await crew()
    both.bleed(both.odile, 3)
    both.bleed(both.bram, 3)
    await both.run(12)
    expect(peak(both.seen.bram)).toBeCloseTo(peak(both.seen.odile), 5)
  })

  it('the joiner`s gold is as wide as the heal: the client knows a player`s max hp', async () => {
    const { bram, run, bleed, seen } = await crew()
    bleed(bram, 12)
    await run(12)
    expect(Math.max(...seen.bram.map((l) => l.ofBar))).toBeCloseTo(12 / PLAYER_HP, 5)
  })

  it('resting on the joiner`s phone is not a flash', async () => {
    const { bram, run, seen } = await crew()
    await run(100)
    expect(bram.health!.hp).toBeGreaterThan(60)
    expect(peak(seen.bram)).toBe(0)
  })
})

describe('what it costs the radio', () => {
  it('under 50 bytes, on a tick that healed, inside a message the hit already sends', async () => {
    const { w, bram, run, bleed } = await crew()
    bleed(bram, 3)
    let paidTick = w.events
    for (let i = 0; i < 6; i++) {
      await run(1)
      if (w.events.some((e) => e.type === 'lifesteal')) paidTick = [...w.events]
    }
    const rest = paidTick.filter((e) => e.type !== 'lifesteal')
    expect(rest.some((e) => e.type === 'hit')).toBe(true)
    const bytes = (events: unknown[]): number => encodeJson(MsgType.Events, { tick: w.tick, events }).length
    const cost = bytes(paidTick) - bytes(rest)
    expect(cost).toBeGreaterThan(0)
    expect(cost).toBeLessThan(50)
  })
})
