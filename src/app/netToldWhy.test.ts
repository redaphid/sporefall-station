import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyInput } from '../game/types'
import { encodeJson } from '../net/framing/codec'
import { FakeRtcNet } from '../net/transport/fakeRtc'
import { RtcTransport } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { MsgType, PROTOCOL_VERSION } from '../net/types'
import type { KeptPlace, Ticket } from './keptPlace'
import { NetClientSession } from './netClient'
import { ELSEWHERE, NetHostSession } from './netHost'

// Bram has not opened the game since the marsh had fewer teeth. Odile's phone says no and
// why, by the short way across the room. The relay hangs up, by the long way round. Now
// and then the long way is the quicker one, and all he read was CONNECTION LOST.

const still = { sample: () => emptyInput() }
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** Odile's door, 20 ms away by the relay and `ms` by a direct link, there. */
const door = async (ms = 5) => {
  const hub = new Hub(20)
  const net = new FakeRtcNet()
  net.up.ms = ms
  const dial = (role: 'host' | 'client') =>
    new RtcTransport(new WsTransport(role, 'DOOR', 'ws://relay/ws', hub.connect), { makePeerConnection: net.makePeerConnection })
  const host = new NetHostSession(3, 'Odile', still, dial('host'))
  await host.start()
  const knock = async (place?: KeptPlace, version = PROTOCOL_VERSION) => {
    const line = dial('client')
    const bram = new NetClientSession('Bram', still, line, undefined, place)
    const sendPacket = line.sendPacket.bind(line)
    line.sendPacket = (peer, bytes) => {
      if (bytes[2] !== MsgType.Hello || version === PROTOCOL_VERSION) return sendPacket(peer, bytes)
      const old = encodeJson(MsgType.Hello, { v: version, name: 'Bram' })
      return sendPacket(peer, Uint8Array.from([old.length, 0, ...old]))
    }
    const phases: string[] = []
    bram.onPhaseChange = (p) => phases.push(p)
    await bram.start()
    return { bram, line, phases }
  }
  return { host, net, knock }
}

describe('somebody is turned away at a direct link', () => {
  it.each([
    ['the short way is the quicker one', 5],
    ['it is ten milliseconds longer than the way by the relay', 30],
    ['the word is lost, and said again', 420],
    ['the short way is none', 60_000],
  ])('%s: they read why, once, and it stays', async (_, answers) => {
    const { host, knock } = await door(answers)
    const { bram, phases } = await knock(undefined, PROTOCOL_VERSION - 1)
    await vi.advanceTimersByTimeAsync(9_000)
    expect([bram.phase, bram.rejectReason]).toEqual(['rejected', 'version mismatch — update the game'])
    expect(phases.filter((p) => p === 'rejected').length).toBeLessThanOrEqual(2)
    expect(phases).not.toContain('ended')
    expect(host.peersBySlot.size).toBe(0)
  })

  it.each([
    ['in the lobby', 5, false],
    ['in the lobby', 30, false],
    ['in the run', 5, true],
    ['in the run', 30, true],
    ['in the run', 420, true],
  ])('they sit down at another screen %s, %i ms away by the short way: the first one reads why it is dark', async (_, answers, started) => {
    const { host, net, knock } = await door()
    let ticket: Ticket | undefined
    const pocket = (): KeptPlace => {
      const mine = ticket
      return { ticket: mine, keep: ({ slot, token }) => void (ticket = { slot, token }), forget: () => {} }
    }
    const { bram, phases } = await knock(pocket())
    await vi.advanceTimersByTimeAsync(500)
    if (started) host.beginGame()
    await vi.advanceTimersByTimeAsync(500)
    expect(bram.linkStatus().path).toBe('p2p')
    net.up.ms = answers
    await vi.advanceTimersByTimeAsync(3_000) // the first phone is put down, and says nothing more
    const second = await knock(pocket())
    await vi.advanceTimersByTimeAsync(9_000)
    expect([bram.phase, bram.rejectReason]).toEqual(['rejected', ELSEWHERE])
    expect(phases).not.toContain('ended')
    expect(second.phases).not.toContain('rejected')
    expect(second.bram.phase).toBe(started ? 'playing' : 'lobby')
    expect(host.lobbyPlayers().map((p) => p.name)).toEqual(['Odile', 'Bram'])
  })
})
