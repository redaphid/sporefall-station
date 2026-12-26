// Test harness: a host and as many guests as the campfire holds, each on their
// own wire. Both ends are the real sessions; a packet spends `lag` ticks in the
// air, and every device draws once a sim tick.

import { NetClientSession } from '../app/netClient'
import { NetHostSession } from '../app/netHost'
import type { RenderView } from '../app/session'
import type { Entity } from '../game/entity'
import { applyDamage } from '../game/systems/combat'
import { emptyInput, type InputCmd } from '../game/types'
import type { RunMode } from '../game/world'
import type { InputSource } from '../input/input'
import type { Transport, TransportEvent } from '../net/types'
import { createReviveTracker, type ReviveRing, type ReviveUi } from './reviveRing'

type Handler = (e: TransportEvent) => void

const settle = async (): Promise<void> => {
  for (let i = 0; i < 2; i++) await new Promise((r) => setImmediate(r))
}

/** A player's thumbs: hold `cmd` until told otherwise. */
export interface Pad {
  cmd: Partial<InputCmd>
}
const padInput = (pad: Pad): InputSource => ({ sample: () => ({ ...emptyInput(), ...pad.cmd }) })

export interface Phone {
  readonly pad: Pad
  ui: ReviveUi
  view: RenderView
  ring(id: number): ReviveRing | undefined
  beats(): string[]
}

const phone = (pad: Pad, first: RenderView): Phone & { draw(view: RenderView): void } => {
  const tracker = createReviveTracker()
  const p = {
    pad,
    view: first,
    ui: tracker.update(first),
    draw(view: RenderView): void {
      p.view = view
      p.ui = tracker.update(view)
    },
    ring: (id: number) => p.ui.rings.find((r) => r.body.id === id),
    beats: () => p.ui.beats.map((b) => b.kind),
  }
  return p
}

export interface Guest extends Phone {
  readonly session: NetClientSession
  /** The guest's avatar, on the host. */
  readonly body: () => Entity
  /** Ticks a packet to this guest spends in the air. */
  lag: number
  /** While true nothing reaches this guest: it waits, or with `lossy` is gone. */
  cut: boolean
  lossy: boolean
  hangUp(): Promise<void>
}

export const campfire = async (guests: number, mode: RunMode = 'casual') => {
  let toHost: Handler | undefined
  let now = 0
  const wires = new Map<string, { bytes: Uint8Array; at: number }[]>()
  const all: (Guest & { draw(view: RenderView): void; peer: string; hear: () => Handler | undefined })[] = []
  const hostPad: Pad = { cmd: {} }

  const host = new NetHostSession(1, 'Host', padInput(hostPad), {
    role: 'host',
    medium: 'local',
    maxPacket: 180,
    start: async () => {},
    stop: async () => {},
    sendPacket: async (peer, bytes) => {
      const g = all.find((o) => o.peer === peer)
      if (!g || (g.cut && g.lossy)) return
      wires.get(peer)?.push({ bytes: bytes.slice(), at: now + g.lag })
    },
    on: (h) => ((toHost = h), () => {}),
    peers: () => [...wires.keys()],
  } satisfies Transport, mode)

  const deliver = async (): Promise<void> => {
    await settle()
    for (const g of all) {
      const wire = wires.get(g.peer) ?? []
      while (!g.cut && wire.length > 0 && wire[0].at <= now) g.hear()?.({ type: 'data', peer: 'host', bytes: wire.shift()!.bytes })
    }
    await settle()
  }

  /** Someone sits down at the fire, before the run or in the middle of it. */
  const sitDown = async (lag = 0): Promise<Guest> => {
    let toGuest: Handler | undefined
    const pad: Pad = { cmd: {} }
    const session: NetClientSession = new NetClientSession(`Guest ${all.length + 1}`, padInput(pad), {
      role: 'client',
      medium: 'local',
      maxPacket: 180,
      start: async () => {},
      stop: async () => {},
      sendPacket: async (_peer, bytes) => {
        if (!g.cut) toHost?.({ type: 'data', peer: g.peer, bytes: bytes.slice() })
      },
      on: (h) => ((toGuest = h), () => {}),
      peers: () => (g.cut ? [] : ['host']),
      reconnect: async () => {
        g.cut = false
        g.peer += '+'
        wires.set(g.peer, [])
        toHost?.({ type: 'peerConnected', peer: g.peer })
        toGuest?.({ type: 'peerConnected', peer: 'host' })
      },
    })
    const g = Object.assign(phone(pad, session.peekView()), {
      session,
      body: () => host.world.byId.get(host.peersBySlot.get(session.slot)!.entityId!)!,
      lag,
      cut: false,
      lossy: false,
      peer: `peer-${all.length + 1}`,
      hear: () => toGuest,
      hangUp: async () => {
        g.cut = true
        wires.set(g.peer, [])
        toHost?.({ type: 'peerDisconnected', peer: g.peer, reason: 'error' })
        toGuest?.({ type: 'peerDisconnected', peer: 'host', reason: 'error' })
        await settle()
      },
    })
    all.push(g)
    wires.set(g.peer, [])
    await session.start()
    toHost!({ type: 'peerConnected', peer: g.peer })
    toGuest!({ type: 'peerConnected', peer: 'host' })
    for (let i = 0; i < 3; i++) await deliver()
    return g
  }

  await host.start()
  const crew: Guest[] = []
  for (let i = 0; i < guests; i++) crew.push(await sitDown())

  /** An open patch of floor, and a floor with nobody else on it. */
  const clearing = (): { x: number; y: number } => {
    const { w, h, solid } = host.world.level
    host.world.entities = host.world.entities.filter((e) => e.playerCtl)
    host.world.byId = new Map(host.world.entities.map((e) => [e.id, e]))
    for (let y = 5; y < h - 5; y++)
      for (let x = 7; x < w - 7; x++) {
        let open = true
        for (let dy = -4; dy <= 4 && open; dy++) for (let dx = -6; dx <= 6 && open; dx++) open = solid[(y + dy) * w + x + dx] === 0
        if (open) return { x: x + 0.5, y: y + 0.5 }
      }
    throw new Error('no clearing on this floor')
  }

  host.beginGame()
  let c = clearing()
  await deliver()
  const hostPhone = phone(hostPad, host.renderView())

  const rig = {
    host,
    /** The host's phone is locked: its world stands still, and its radio goes on. */
    asleep: false,
    /** The host's own phone, which reads the truth. */
    truth: hostPhone as Phone,
    guests: crew,
    sitDown,
    /** Put a body this far from the middle of the clearing. */
    place: (e: Entity, dx: number, dy = 0): void => {
      e.pos.x = e.prevPos.x = c.x + dx
      e.pos.y = e.prevPos.y = c.y + dy
    },
    fell: (e: Entity): void => {
      e.health!.iframes = 0
      applyDamage(host.world, e, 10_000, e.pos.x, e.pos.y, 0, -1)
    },
    run: async (ticks: number, each?: (t: number) => void): Promise<void> => {
      for (let t = 0; t < ticks; t++) {
        now++
        if (!rig.asleep) {
          host.tick()
          hostPhone.draw(host.renderView())
        }
        await deliver()
        for (const g of all) {
          g.session.tick()
          g.draw(g.session.renderView())
        }
        each?.(t)
      }
    },
    /** The host's "play again". */
    again: async (): Promise<void> => {
      host.restart()
      c = clearing()
      await deliver()
    },
  }
  return rig
}

export type Campfire = Awaited<ReturnType<typeof campfire>>
