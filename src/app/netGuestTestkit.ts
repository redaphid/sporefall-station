// Test harness: a co-op guest's real session, driven by the bytes a host sends.

import { emptyInput, type SimEvent } from '../game/types'
import type { InputSource } from '../input/input'
import { encodeJson } from '../net/framing/codec'
import { frameMessage } from '../net/framing/chunkedStream'
import { encodeSnapshot, type StateMsg, type WireEntity } from '../net/protocol/messages'
import { MsgType, type Transport, type TransportEvent } from '../net/types'
import { NetClientSession } from './netClient'

/** The entity the guest controls. */
export const SELF = 7

export const wire = (id: number, archetype: string, hpPct = 1): WireEntity => ({ id, archetype, x: 5, y: 5, facing: 0, hpPct, flags: 0 })

/** A real NetClientSession, admitted to a run and fed framed host messages. */
export const netGuest = async (input: InputSource = { sample: () => emptyInput() }) => {
  let handler: ((e: TransportEvent) => void) | null = null
  const transport: Transport = {
    role: 'client',
    medium: 'local',
    maxPacket: 180,
    start: async () => {},
    stop: async () => {},
    sendPacket: () => Promise.resolve(),
    on: (h) => {
      handler = h
      return () => {}
    },
    peers: () => ['host'],
    reconnect: async () => {},
  }
  const session = new NetClientSession('Friend', input, transport)
  const deliver = (msg: Uint8Array): void => {
    for (const bytes of frameMessage(msg, 180)) handler?.({ type: 'data', peer: 'host', bytes })
  }
  await session.start()
  handler!({ type: 'peerConnected', peer: 'host' })
  let tick = 900
  let epoch = 0
  let floor = 1
  const g = {
    session,
    /** One whole message, as the host's queue would frame it. */
    deliver,
    /** The next snapshot. Bodies outside the guest's interest radius are absent. */
    snap: (...bodies: WireEntity[]) =>
      deliver(encodeSnapshot({ tick: (tick += 3), floor, alarm: 0, epoch, lastInputSeq: 0, entities: [wire(SELF, 'player'), ...bodies] })),
    events: (...events: SimEvent[]) => deliver(encodeJson(MsgType.Events, { tick, events })),
    /** The host's 2 Hz state message; anything not given is a quiet floor. */
    state: (over: Partial<StateMsg>) =>
      deliver(encodeJson(MsgType.State, { floor, missionText: '', missionComplete: false, gameOver: false, alarm: 0, huds: {}, ...over })),
    startRun: (nextEpoch: number) => {
      epoch = nextEpoch
      floor = 1
      deliver(encodeJson(MsgType.GameStart, { epoch, seed: 1, players: [{ slot: 1, name: 'Friend' }], floor }))
      deliver(encodeJson(MsgType.Go, { startTick: 0, entityIds: { 1: SELF } }))
    },
    goDown: () => g.events({ type: 'floorChange', floor: ++floor }),
  }
  deliver(encodeJson(MsgType.Welcome, { slot: 1, token: 'tok' }))
  g.startRun(0)
  if (session.phase !== 'playing') throw new Error(`guest not admitted: ${session.phase}`)
  return g
}

export type NetGuest = Awaited<ReturnType<typeof netGuest>>
