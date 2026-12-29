// Test harness: a host and a guest in one room, and a ledger of who heard what.
//
// Both ends are the real sessions, joined by a wire that delivers when the test
// says so, and both run in the shape of main.ts's frame loop: whole sim ticks
// while the clock owes them, then one drawn frame. Every event is stamped as the
// sim makes it, before it is encoded, so the ledger can name the missing one.

import { emptyInput, SIM_DT, type InputCmd, type SimEvent } from '../game/types'
import type { World } from '../game/world'
import type { InputSource } from '../input/input'
import type { LinkMedium, Transport, TransportEvent } from '../net/types'
import { bookless } from './keptTestkit'
import { createEventLog, type EventLog } from './eventLog'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'
import type { RenderView, Session } from './session'
import type { StateReplay } from './stateReplay'

type Stamped = SimEvent & { stamp: number }

/** One 60th of a second, the unit `play` counts in. */
export const FRAME = 1 / 60

/** One phone (or laptop): a session, its event log, and main.ts's loop. */
export interface Device {
  readonly session: Session
  readonly log: EventLog
  /** Called with each drawn frame's view, as renderer.draw and the HUD are. */
  readonly readers: ((view: RenderView) => void)[]
  /** One requestAnimationFrame callback, `dt` seconds after the last. */
  frame(dt: number): void
}

/** main.ts's frame, less what does not touch events. Keep the two in step.
 * `made` hears of each event list the sim makes, before anything reads it. */
export const device = (
  session: Session & { world?: World },
  o: { replay?: StateReplay; made?: (events: readonly SimEvent[]) => void } = {},
): Device => {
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
        if (o.replay?.active) o.replay.step()
        else session.tick()
        if (session.world) {
          o.made?.(session.world.events)
          log.afterTick(session.world.tick, session.world.events)
        }
        acc -= SIM_DT
      }
      const drawn = session.renderView()
      if (!session.world) log.frame(drawn.tick, drawn.events)
      const view: RenderView = { ...drawn, eventLog: log.entries }
      for (const read of readers) read(view)
    },
  }
}

/** Numbers each new event, once, however often it is shown the same one. */
export const createStamper = (): { stamp: (events: readonly SimEvent[]) => void; readonly made: number[] } => {
  const made: number[] = []
  return {
    made,
    stamp: (events) => {
      for (const e of events as Stamped[]) {
        if (e.stamp !== undefined) continue
        e.stamp = made.length
        made.push(e.stamp)
      }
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
export const tally = (sent: readonly number[], ledger: Ledger): { lost: number[]; doubled: number[] } => {
  const times = new Map<number, number>()
  for (const s of ledger.heard) times.set(s, (times.get(s) ?? 0) + 1)
  return { lost: sent.filter((s) => !times.has(s)), doubled: [...times].filter(([, n]) => n > 1).map(([s]) => s) }
}

export const ONCE_EACH = { lost: [], doubled: [] }

/** Let the transports' promise chains run dry. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 2; i++) await new Promise((r) => setImmediate(r))
}

export interface PlayOptions {
  /** How long, in 60ths of a second. */
  frames: number
  /** Which 60ths each device draws a frame in; that frame owes the ones it
   * skipped. Default: every one. */
  hostDraws?: (i: number) => boolean
  guestDraws?: (i: number) => boolean
  /** 60ths a packet sent at `i` spends on the wire. Order is kept. */
  lag?: (i: number) => number
  before?: (i: number) => void
}

export interface CoopRigOptions {
  /** Default: the seed's own floor 1. */
  makeWorld?: (seed: number) => World
  hostInput?: InputSource
  /** Built with the guest's session in reach, as main.ts builds its keyboard. */
  guestInput?: (session: () => NetClientSession) => InputSource
  /** The guest is still on the shuttle: `join` admits it to the run later. */
  late?: boolean
  /** One packet of this many bytes in the air at a time, as on a radio: the
   * host's next one waits until `deliver` has landed the last. Give `play` a
   * `lag` to set the pace. */
  radio?: number
  /** A second lane for the snapshots, as online: it says which of them, by the
   * order they left in, are never heard of again. */
  loses?: (n: number) => boolean
  /** What the two are told carries them. Default: `local`. */
  medium?: LinkMedium
  /** One of the two is older than the book of what stands still (net/protocol/kept.ts). */
  bookless?: boolean
}

/** A host and one guest. Packets to the guest wait on the wire until `deliver`
 * lets them through; the guest's own go straight up. */
export const coopRig = async (opts: CoopRigOptions = {}) => {
  let toHost: ((e: TransportEvent) => void) | undefined
  let toGuest: ((e: TransportEvent) => void) | undefined
  let guestPeer = 'guest-1'
  let up = false
  const wire: { bytes: Uint8Array; datagram?: boolean }[] = []
  let datagrams = 0
  let landed: (() => void) | undefined
  const transport = (role: 'host' | 'client'): Transport => ({
    role,
    medium: opts.medium ?? 'local',
    maxPacket: opts.radio ?? 180,
    start: async () => {},
    stop: async () => {},
    sendPacket: async (_peer, bytes) => {
      if (!up) return
      if (role === 'host') {
        wire.push({ bytes: bytes.slice() })
        if (opts.radio) await new Promise<void>((r) => (landed = r))
      } else toHost?.({ type: 'data', peer: guestPeer, bytes: bytes.slice() })
    },
    sendDatagram: (_peer, bytes) => {
      if (!up || role !== 'host' || !opts.loses) return false
      if (!opts.loses(datagrams++)) wire.push({ bytes: bytes.slice(), datagram: true })
      return true
    },
    on: (h) => {
      if (role === 'host') toHost = h
      else toGuest = h
      return () => {}
    },
    peers: () => [role === 'host' ? guestPeer : 'host'],
    reconnect: async () => {},
  })
  const quiet: InputSource = { sample: (): InputCmd => emptyInput() }
  const hostSession = new NetHostSession(1, 'Host', opts.hostInput ?? quiet, transport('host'), 'casual', undefined, opts.makeWorld)
  if (opts.bookless) bookless(hostSession)
  const input = opts.guestInput?.(() => guestSession) ?? quiet
  /** The guest's own watch, in ms: it goes with what is played, and not with whoever asks
   * the browser for the time. */
  let watch = 0
  const guestSession: NetClientSession = new NetClientSession('Guest', input, transport('client'), () => watch)

  const { stamp, made: sent } = createStamper()
  /** Events to add to the host's next tick, for the ones play rarely makes. */
  const extra: SimEvent[] = []
  // `world.events` is wiped at the top of a tick, and the wire gets copies of
  // some of them, so an event is staged and stamped on the host's own list,
  // after the sim ran and before the host sends it.
  const inside = hostSession as unknown as { expireGhosts(): void }
  const expire = inside.expireGhosts.bind(hostSession)
  inside.expireGhosts = () => {
    expire()
    hostSession.world.events.push(...extra.splice(0))
    stamp(hostSession.world.events)
  }

  const deliver = async (packets = Infinity): Promise<void> => {
    await settle()
    for (let i = 0; i < packets && wire.length > 0; i++) {
      toGuest!({ type: 'data', peer: 'host', ...wire.shift()! })
      landed?.()
      if (opts.radio) await settle()
    }
    await settle()
  }

  /** A guest builds its rooms from the seed, and `makeWorld` may have drawn others.
   * It gets the plan of those: without it, it walks through their walls. */
  const handOverThePlan = (): void => {
    if (opts.makeWorld && hostSession.world) Object.assign(guestSession, { level: structuredClone(hostSession.world.level) })
  }

  /** Plug the wire in and say hello until the talking stops. */
  const join = async (): Promise<void> => {
    up = true
    toHost!({ type: 'peerConnected', peer: guestPeer })
    toGuest!({ type: 'peerConnected', peer: 'host' })
    for (let i = 0; i < 3; i++) await deliver()
    handOverThePlan()
  }

  /** The guest walks out of radio range, and what was in the air is gone. */
  const drop = async (): Promise<void> => {
    up = false
    wire.length = 0
    toHost!({ type: 'peerDisconnected', peer: guestPeer, reason: 'error' })
    toGuest!({ type: 'peerDisconnected', peer: 'host', reason: 'error' })
    await settle()
    guestPeer = 'guest-2'
  }

  await hostSession.start()
  await guestSession.start()
  if (!opts.late) await join()
  hostSession.beginGame()
  await deliver()
  handOverThePlan()

  const host = device(hostSession)
  const guest = device(guestSession)

  const play = async (o: PlayOptions): Promise<void> => {
    let hostOwed = 0
    let guestOwed = 0
    let due: number[] = []
    for (let i = 0; i < o.frames; i++) {
      o.before?.(i)
      watch += FRAME * 1000
      hostOwed += FRAME
      guestOwed += FRAME
      if (o.hostDraws?.(i) ?? true) {
        host.frame(hostOwed)
        hostOwed = 0
      }
      await settle()
      while (due.length < wire.length) due.push(Math.max(i + (o.lag?.(i) ?? 0), due.at(-1) ?? 0))
      const arrived = due.filter((at) => at <= i).length
      due = due.slice(arrived)
      if (arrived > 0) await deliver(arrived)
      if (o.guestDraws?.(i) ?? true) {
        guest.frame(guestOwed)
        guestOwed = 0
      }
    }
    // Both draw what they still owe, once the last packet has landed.
    host.frame(hostOwed)
    await deliver()
    guest.frame(guestOwed + 2 * FRAME)
  }

  return {
    host,
    guest,
    hostSession,
    guestSession,
    /** Every event the host has made, in order. */
    sent,
    /** Ring something on the host's next tick. */
    ring: (...events: SimEvent[]) => void extra.push(...events),
    deliver,
    play,
    join,
    drop,
  }
}

export type CoopRig = Awaited<ReturnType<typeof coopRig>>
