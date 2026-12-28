import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { FakeRtcNet } from '../net/transport/fakeRtc'
import { RtcTransport } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

const still = { sample: () => emptyInput() }
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it.each([['connecting', false], ['coming back', true]])('%s: the direct link opens and dies with the Hello on it; the relay is fine, and lets them in', async (_, back) => {
  const hub = new Hub(20)
  const net = new FakeRtcNet()
  const dial = (role: 'host' | 'client') => new RtcTransport(new WsTransport(role, 'R', 'ws://relay/ws', hub.connect), { makePeerConnection: net.makePeerConnection })
  const host = new NetHostSession(3, 'Odile', still, dial('host'), 'casual', undefined, (seed, mode) => worldFromRows(walledRoom(40, 12), { seed, mode, hostile: false }))
  await host.start()
  const line = dial('client')
  const bram = new NetClientSession('Bram', still, line)
  const phases: string[] = []
  const t0 = Date.now()
  bram.onPhaseChange = (p) => phases.push(`${((Date.now() - t0) / 1000).toFixed(1)} s ${p}`)
  const sail = async (ms: number) => {
    for (let t = 0; t < ms; t += 1000 / 30) {
      host.tick()
      bram.tick()
      await vi.advanceTimersByTimeAsync(1000 / 30)
    }
  }
  /** From the moment the next link is up, 2.5 s in which nothing gets through on it. */
  const holeAtTheOpening = () => {
    const connect = net.connect.bind(net)
    net.connect = (a, b) => {
      net.connect = connect
      net.silent = true
      setTimeout(() => (net.silent = false), 2_500)
      connect(a, b)
    }
  }
  if (!back) holeAtTheOpening()
  await bram.start()
  await sail(4_000)
  host.beginGame()
  await sail(6_000)
  if (back) {
    expect(bram.phase).toBe('playing')
    holeAtTheOpening()
    net.kill() // Bram's phone changes networks: both lines are gone
    hub.breakLines('client')
    await sail(12_000)
  }
  process.stderr.write(JSON.stringify({ phases, phase: bram.phase, path: line.pathOf('host'), hub: [hub.count('host'), hub.count('client')], words: bram.lineWords(), seats: host.peersBySlot.size }) + '\n')
  const inTime = bram.phase
  await sail(90_000)
  process.stderr.write(JSON.stringify({ phases, title: bram.menuTitle() }) + '\n')
  expect(inTime).toBe('playing')
}, 30_000)
