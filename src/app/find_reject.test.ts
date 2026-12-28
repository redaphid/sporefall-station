import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyInput } from '../game/types'
import { encodeJson } from '../net/framing/codec'
import { FakeRtcNet } from '../net/transport/fakeRtc'
import { RtcTransport } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { MsgType, PROTOCOL_VERSION } from '../net/types'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

const still = { sample: () => emptyInput() }
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it.each([
  ['the direct road is the quicker one', 15],
  ['the direct road is 10 ms longer than the one by the relay', 30],
  ['the word is lost once and sent again', 420],
])('a friend with an older game, on a direct link, %s: reads that the game wants updating', async (_, ms) => {
  const hub = new Hub(20) // 20 ms from the host to a friend, by way of the relay
  const net = new FakeRtcNet()
  net.up.ms = ms // and so many over the direct link
  const dial = (role: 'host' | 'client') => new RtcTransport(new WsTransport(role, 'R', 'ws://relay/ws', hub.connect), { makePeerConnection: net.makePeerConnection })
  const door = dial('host')
  // The stand-in relay hangs up on a friend in no time at all. Give its close the 20 ms that its words take.
  const drop = door.drop.bind(door)
  door.drop = async (peer) => void setTimeout(() => void drop(peer), 20)
  const host = new NetHostSession(3, 'Odile', still, door)
  await host.start()
  const line = dial('client')
  const bram = new NetClientSession('Bram', still, line)
  // Bram's phone has last month's game on it: the same session, one number behind.
  const sendPacket = line.sendPacket.bind(line)
  const now = encodeJson(MsgType.Hello, { v: PROTOCOL_VERSION, name: 'Bram' })
  const then = encodeJson(MsgType.Hello, { v: PROTOCOL_VERSION - 1, name: 'Bram' })
  line.sendPacket = (peer, bytes) => sendPacket(peer, bytes.length === now.length + 2 ? Uint8Array.from([...bytes.subarray(0, 2), ...then]) : bytes)
  const phases: string[] = []
  bram.onPhaseChange = (p) => phases.push(p)
  await bram.start()
  await vi.advanceTimersByTimeAsync(4_000)
  process.stderr.write(JSON.stringify({ ms, phases, reason: bram.rejectReason, title: bram.menuTitle() }) + '\n')
  expect([bram.phase, bram.rejectReason]).toEqual(['rejected', 'version mismatch — update the game'])
})
