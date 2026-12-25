import { describe, expect, it } from 'vitest'
import { spawnNpc } from '../game/populate'
import { igniteCell } from '../game/systems/fire'
import { wet } from '../game/systems/interactions'
import { addStatus, applyStatus, isWet, removeStatus } from '../game/systems/statusFx'
import { emptyInput, type SimEvent } from '../game/types'
import type { InputSource } from '../input/input'
import { encodeJson } from '../net/framing/codec'
import { toWireEntity } from '../net/protocol/messages'
import { MsgType, type PeerId, type Transport, type TransportEvent } from '../net/types'
import { composeStatus } from '../render/statusUniforms'
import { steamPuffs } from '../render/steamPuff'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

/**
 * Element statuses (Entity.fx: frozen/burning/wet/...) are what the renderer
 * reads to tint a body and clad it in a status shader (sprites.ts elementTint,
 * statusShaders.ts composeStatus). On a co-op client the only source of an
 * entity is the host snapshot, so if fx is not on the wire the joiner sees
 * every frozen or burning enemy as untouched.
 *
 * Drives the real NetHostSession -> encodeSnapshot -> loopback -> decodeSnapshot
 * -> NetClientSession path, then asks the renderer's own composer what it draws.
 */

class Hub {
  hostTransport: Transport
  private hostHandler: ((e: TransportEvent) => void) | null = null
  private centrals = new Map<PeerId, (bytes: Uint8Array) => void>()

  constructor() {
    this.hostTransport = {
      role: 'host',
      medium: 'local',
      maxPacket: 180,
      start: async () => {},
      stop: async () => {},
      sendPacket: (peer: PeerId, bytes: Uint8Array) => Promise.resolve().then(() => this.centrals.get(peer)?.(bytes)),
      on: (h) => {
        this.hostHandler = h
        return () => {}
      },
      peers: () => [...this.centrals.keys()],
    }
  }

  addClient(name: string, input: InputSource): { session: NetClientSession; connect: () => void } {
    const peer: PeerId = `central-${this.centrals.size + 1}`
    let clientHandler: ((e: TransportEvent) => void) | null = null
    this.centrals.set(peer, (bytes) => void Promise.resolve().then(() => clientHandler?.({ type: 'data', peer: 'host', bytes })))
    const clientTransport: Transport = {
      role: 'client',
      maxPacket: 180,
      medium: 'local',
      start: async () => {},
      stop: async () => {},
      sendPacket: (_p: PeerId, bytes: Uint8Array) => Promise.resolve().then(() => this.hostHandler?.({ type: 'data', peer, bytes })),
      on: (h) => {
        clientHandler = h
        return () => {}
      },
      peers: () => ['host'],
    }
    const session = new NetClientSession(name, input, clientTransport)
    return {
      session,
      connect: () => {
        void Promise.resolve().then(() => this.hostHandler?.({ type: 'peerConnected', peer }))
        void Promise.resolve().then(() => clientHandler?.({ type: 'peerConnected', peer: 'host' }))
      },
    }
  }
}

const stubInput = (): InputSource => ({ sample: () => emptyInput() })

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0))
}

const coop = async (): Promise<{ host: NetHostSession; bob: NetClientSession; step: (n: number) => Promise<void>; near: () => { x: number; y: number } }> => {
  const hub = new Hub()
  const host = new NetHostSession(4242, 'Alice', stubInput(), hub.hostTransport)
  const bob = hub.addClient('Bob', stubInput())
  await host.start()
  await bob.session.start()
  bob.connect()
  await flush()
  host.beginGame()
  await flush()
  const avatar = host.world.byId.get(host.peersBySlot.get(1)!.entityId!)!
  return {
    host,
    bob: bob.session,
    near: () => ({ x: avatar.pos.x + 2, y: avatar.pos.y }),
    step: async (n) => {
      for (let i = 0; i < n; i++) {
        host.tick()
        bob.session.tick()
        await flush()
      }
    },
  }
}

const drawnStatuses = (bob: NetClientSession, id: number): string[] => {
  const e = bob.renderView().entities.find((x) => x.id === id)
  expect(e, `client never received entity ${id}`).toBeDefined()
  return composeStatus(e!.fx, () => undefined).quads.map((q) => q.statusId)
}

describe('element statuses reach a co-op client', () => {
  it('a frozen, burning enemy on the host is drawn frozen and burning on the client', async () => {
    const { host, bob, step, near } = await coop()
    const p = near()
    const npc = spawnNpc(host.world, 'mutant', p.x, p.y)
    addStatus(host.world, npc, 'frozen', 300)
    addStatus(host.world, npc, 'burning', 300)
    await step(6)
    expect(Object.keys(host.world.byId.get(npc.id)!.fx ?? {}).sort()).toEqual(['burning', 'frozen'])
    expect(drawnStatuses(bob, npc.id)).toEqual(['burning', 'frozen'])
  })

  it('every element kind survives the trip, and an unstatused bystander draws none', async () => {
    const { host, bob, step, near } = await coop()
    const p = near()
    // One body per kind: #87 makes elements interact on one body (wet douses
    // burning, a panic blocks a freeze), and this test is about the wire.
    const kinds = ['burning', 'electrified', 'frozen', 'poisoned', 'spore', 'wet']
    const hits = kinds.map((_, i) => spawnNpc(host.world, 'mutant', p.x + (i % 3) - 1, p.y - 1 - Math.floor(i / 3)))
    const bystander = spawnNpc(host.world, 'mutant', p.x, p.y + 1)
    await step(1)
    kinds.forEach((k, i) => addStatus(host.world, hits[i], k, 300))
    await step(6)
    for (const [i, k] of kinds.entries()) {
      expect(Object.keys(host.world.byId.get(hits[i].id)!.fx!), k).toEqual([k])
      expect(drawnStatuses(bob, hits[i].id), k).toEqual([k])
    }
    expect(drawnStatuses(bob, bystander.id)).toEqual([])
  })

  it('a status that ends on the host stops drawing on the client (no phantom)', async () => {
    const { host, bob, step, near } = await coop()
    const p = near()
    const npc = spawnNpc(host.world, 'mutant', p.x, p.y)
    addStatus(host.world, npc, 'wet', 300)
    addStatus(host.world, npc, 'poisoned', 300)
    await step(6)
    expect(drawnStatuses(bob, npc.id)).toEqual(['poisoned', 'wet'])
    removeStatus(npc, 'wet')
    await step(6)
    expect(drawnStatuses(bob, npc.id)).toEqual(['poisoned'])
    removeStatus(npc, 'poisoned')
    await step(6)
    expect(drawnStatuses(bob, npc.id)).toEqual([])
  })
})

/**
 * Steam (#147) is a sim event, not entity state, so it rides the reliable Events
 * message like every other cosmetic event and adds nothing to a snapshot. If it
 * did not cross, the joiner would be the one player who still sees fire do nothing.
 */
describe('steam reaches a co-op client', () => {
  type Steam = Extract<SimEvent, { type: 'steam' }>
  const steams = (evs: readonly SimEvent[]): Steam[] => evs.filter((e): e is Steam => e.type === 'steam')

  it('fire drying a wet enemy puffs once on the joiner, at the spot the host saw it', async () => {
    const { host, bob, step, near } = await coop()
    const p = near()
    const npc = spawnNpc(host.world, 'mutant', p.x, p.y)
    npc.speed = 0
    npc.health = { hp: 5000, max: 5000, iframes: 0 }
    wet(host.world, npc)
    await step(4)
    bob.renderView() // drain whatever the floor's opening said
    igniteCell(host.world, Math.floor(npc.pos.x), Math.floor(npc.pos.y))
    await step(1)
    const sent = steams(host.world.events)
    expect(sent).toEqual([{ type: 'steam', x: npc.pos.x, y: npc.pos.y, entityId: npc.id }])
    const view = bob.renderView()
    expect(steams(view.events)).toEqual(sent)
    expect(steamPuffs([{ tick: view.tick, events: view.events }], view.tick)).toHaveLength(1)
    await step(6) // the fire has him now: burning, and no second puff
    expect(steams(bob.renderView().events)).toEqual([])
    expect(drawnStatuses(bob, npc.id)).toEqual(['burning'])
  })

  it('costs a snapshot nothing, and one reliable message under a single BLE packet', async () => {
    const { host, near } = await coop()
    const p = near()
    const npc = spawnNpc(host.world, 'mutant', p.x + 1 / 3, p.y + 1 / 7) // long floats: the dear case
    npc.id = 65535
    host.world.events.length = 0
    wet(host.world, npc)
    applyStatus(host.world, npc, 'burning', 240)
    expect(isWet(npc)).toBe(false)
    expect(npc.lockout?.steam).toBeDefined() // the host's own clock for the gap...
    expect(toWireEntity(npc, 0)).toEqual(toWireEntity({ ...npc, lockout: undefined }, 0)) // ...stays on the host
    const alone = encodeJson(MsgType.Events, { tick: 99999, events: host.world.events })
    expect(host.world.events).toHaveLength(1)
    expect(JSON.stringify(host.world.events[0]).length).toBeLessThanOrEqual(80)
    expect(alone.length).toBeLessThan(180)
  })
})
