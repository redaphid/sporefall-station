// Test harness: a host and a guest in one room, and a ledger of who heard what.
//
// Both ends are the real sessions, joined by a wire that delivers when the test
// says so, and both run in the shape of main.ts's frame loop: whole sim ticks
// while the clock owes them, then one drawn frame. Every event the host sends is
// stamped before it is encoded, so the ledger can say which one went missing.

import { emptyInput, SIM_DT, type InputCmd, type SimEvent } from '../game/types'
import type { World } from '../game/world'
import type { InputSource } from '../input/input'
import { MsgType, type Transport, type TransportEvent } from '../net/types'
import { createEventLog, type EventLog } from './eventLog'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'
import type { RenderView, Session } from './session'

export type Stamped = SimEvent & { stamp: number }

/** One phone (or laptop): a session, its event log, and main.ts's loop. */
export interface Device {
  readonly session: Session
  readonly log: EventLog
  /** Called with each drawn frame's view, as renderer.draw and the HUD are. */
  readonly readers: ((view: RenderView) => void)[]
  /** One requestAnimationFrame callback, `dt` seconds after the last. */
  frame(dt: number): void
}

/** main.ts's frame, less what does not touch events. Keep the two in step. */
const device = (session: Session & { world?: World }): Device => {
  const log = createEventLog()
  const readers: Device['readers'] = []
  let acc = 0
  return {
    session,
    log,
    readers,
    frame(dt) {
      acc += Math.min(dt, 0.25)
      while (acc >= SIM_DT - 1e-9) {
        session.tick()
        if (session.world) log.afterTick(session.world.tick, session.world.events)
        acc -= SIM_DT
      }
      const drawn = session.renderView()
      if (!session.world) log.frame(drawn.tick, drawn.events)
      const view: RenderView = { ...drawn, eventLog: log.entries }
      for (const read of readers) read(view)
    },
  }
}

/** Counts, per event, how many times a reader took it. */
export interface Ledger {
  hear(events: readonly SimEvent[]): void
  /** The stamps heard, in the order they were heard. */
  readonly heard: number[]
}

export const createLedger = (): Ledger => {
  const heard: number[] = []
  return { heard, hear: (events) => void heard.push(...events.map((e) => (e as Stamped).stamp)) }
}

/** What went wrong between the bell and the ear. Empty lists are the goal. */
export const tally = (sent: readonly number[], ledger: Ledger): { sent: number; heard: number; lost: number[]; doubled: number[] } => {
  const times = new Map<number, number>()
  for (const s of ledger.heard) times.set(s, (times.get(s) ?? 0) + 1)
  return {
    sent: sent.length,
    heard: sent.filter((s) => times.has(s)).length,
    lost: sent.filter((s) => !times.has(s)),
    doubled: [...times].filter(([, n]) => n > 1).map(([s]) => s),
  }
}

/** Let the transports' promise chains run. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0))
}

export interface CoopRigOptions {
  makeWorld: (seed: number) => World
  hostInput?: InputSource
  /** Built with the guest's session in reach, as main.ts builds its keyboard. */
  guestInput?: (session: () => NetClientSession) => InputSource
}

/** A host and one admitted guest. Packets to the guest wait on the wire until
 * `deliver` lets them through; the guest's own go straight up. */
export const coopRig = async (opts: CoopRigOptions) => {
  let toHost: ((e: TransportEvent) => void) | undefined
  let toGuest: ((e: TransportEvent) => void) | undefined
  const wire: Uint8Array[] = []
  const transport = (role: 'host' | 'client'): Transport => ({
    role,
    medium: 'local',
    maxPacket: 180,
    start: async () => {},
    stop: async () => {},
    sendPacket: async (_peer, bytes) => {
      if (role === 'host') wire.push(bytes.slice())
      else toHost?.({ type: 'data', peer: 'guest', bytes: bytes.slice() })
    },
    on: (h) => {
      if (role === 'host') toHost = h
      else toGuest = h
      return () => {}
    },
    peers: () => [role === 'host' ? 'guest' : 'host'],
    reconnect: async () => {},
  })
  const quiet: InputSource = { sample: (): InputCmd => emptyInput() }
  const hostSession = new NetHostSession(1, 'Host', opts.hostInput ?? quiet, transport('host'), 'casual', undefined, opts.makeWorld)
  let guestSession: NetClientSession | undefined
  const input = opts.guestInput?.(() => guestSession!) ?? quiet
  guestSession = new NetClientSession('Guest', input, transport('client'))

  /** Every event the host has broadcast, in order. */
  const sent: number[] = []
  /** Events to add to the host's next broadcast, for the ones play rarely makes. */
  const extra: SimEvent[] = []
  let next = 0
  const h = hostSession as unknown as { broadcastJson(type: number, payload: unknown): void }
  const broadcast = h.broadcastJson.bind(hostSession)
  h.broadcastJson = (type, payload) => {
    if (type === MsgType.Events) {
      for (const e of (payload as { events: Stamped[] }).events) {
        e.stamp = next++
        sent.push(e.stamp)
      }
    }
    broadcast(type, payload)
  }
  // `world.events` is wiped at the top of a tick, so a staged event has to join
  // the list after the sim ran and before the host sends it.
  const g = hostSession as unknown as { expireGhosts(): void }
  const expire = g.expireGhosts.bind(hostSession)
  g.expireGhosts = () => {
    expire()
    hostSession.world.events.push(...extra.splice(0))
  }

  const deliver = async (packets = Infinity): Promise<void> => {
    await settle()
    for (let i = 0; i < packets && wire.length > 0; i++) toGuest!({ type: 'data', peer: 'host', bytes: wire.shift()! })
    await settle()
  }

  await hostSession.start()
  await guestSession.start()
  toHost!({ type: 'peerConnected', peer: 'guest' })
  toGuest!({ type: 'peerConnected', peer: 'host' })
  for (let i = 0; i < 3; i++) await deliver()
  hostSession.beginGame()
  await deliver()
  if (guestSession.phase !== 'playing') throw new Error(`guest not admitted: ${guestSession.phase}`)

  return {
    host: device(hostSession),
    guest: device(guestSession),
    hostSession,
    guestSession,
    sent,
    /** Ring something on the host's next tick. */
    ring: (...events: SimEvent[]) => void extra.push(...events),
    deliver,
  }
}
