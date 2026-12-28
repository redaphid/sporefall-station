import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { FakeRtcNet } from '../net/transport/fakeRtc'
import { RtcTransport } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

// Bram stands at the hatch of a station that is open, and knocks. Twice tonight the
// knock went nowhere: once the wire it ran along was cut in that very second, and once
// the wire was gone before anybody had told Bram that there was somebody in there.

const still = { sample: () => emptyInput() }
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const hatch = async () => {
  const hub = new Hub(20)
  const net = new FakeRtcNet()
  const dial = (role: 'host' | 'client') => new RtcTransport(new WsTransport(role, 'DAKY', 'ws://relay/ws', hub.connect), { makePeerConnection: net.makePeerConnection })
  const host = new NetHostSession(3, 'Odile', still, dial('host'), 'casual', undefined, (seed, mode) => worldFromRows(walledRoom(40, 12), { seed, mode, hostile: false }))
  await host.start()
  const line = dial('client')
  const bram = new NetClientSession('Bram', still, line)
  const read: string[] = []
  bram.onPhaseChange = (p) => read.push(p)
  const sail = async (ms: number) => {
    for (let t = 0; t < ms; t += 1000 / 30) {
      host.tick()
      bram.tick()
      await vi.advanceTimersByTimeAsync(1000 / 30)
    }
  }
  return {
    hub,
    net,
    host,
    line,
    bram,
    read,
    sail,
    /** The next direct link opens, and carries nothing for as long as it lives. */
    stillborn: () => {
      const connect = net.connect.bind(net)
      net.connect = (a, b) => {
        net.connect = connect
        net.silent = true
        setTimeout(() => (net.silent = false), 2_500)
        connect(a, b)
      }
    },
    /** Bram walks from one wifi into the next. */
    newNetwork: () => {
      net.kill()
      hub.breakLines('client')
    },
    bodies: () => host.world.entities.filter((e) => e.playerCtl).length,
  }
}

describe('the direct link dies as it opens, with the knock on it', () => {
  it('for somebody who comes back to the run: they knock again by the relay, and are in', async () => {
    const f = await hatch()
    await f.bram.start()
    await f.sail(1_000)
    f.host.beginGame()
    await f.sail(6_000)
    const own = f.bram.renderView().self!.id
    f.stillborn()
    f.newNetwork()
    await f.sail(8_000)
    expect(f.read).toEqual(['lobby', 'starting', 'playing', 'reconnecting', 'playing'])
    expect([f.bram.renderView().self!.id, f.bodies(), f.host.peersBySlot.size]).toEqual([own, 2, 1])
    await f.sail(60_000)
    expect(f.host.world.tick - f.bram.renderView().snapshot!.tick).toBeLessThan(10)
    expect(f.line.pathOf('host')).toBe('p2p')
  })

  it('for somebody who comes back to the lobby', async () => {
    const f = await hatch()
    await f.bram.start()
    await f.sail(1_000)
    f.stillborn()
    f.newNetwork()
    await f.sail(8_000)
    expect([f.bram.phase, f.host.peersBySlot.size]).toEqual(['lobby', 1])
    f.host.beginGame()
    await f.sail(1_000)
    expect([f.bram.phase, f.bodies()]).toEqual(['playing', 2])
  })

  it.each([false, true])('for somebody new (the run going already: %s)', async (going) => {
    const f = await hatch()
    if (going) f.host.beginGame()
    f.stillborn()
    await f.bram.start()
    await f.sail(6_000)
    expect([f.bram.phase, f.host.peersBySlot.size]).toEqual([going ? 'playing' : 'lobby', 1])
    if (going) expect(f.bodies()).toBe(2)
  })
})

describe('the line breaks while the phones still look for a way to each other', () => {
  it.each([
    ['for a moment', 0],
    ['for seven seconds', 7_000],
  ])('%s: nobody has to press anything, and the host sees one friend and not two', async (_, dead) => {
    const f = await hatch()
    f.net.blocked = true
    await f.bram.start()
    await f.sail(1_500)
    expect(f.read).toEqual([])
    f.hub.down = dead > 0 && 'client'
    f.hub.breakLines('client')
    await f.sail(dead)
    f.hub.down = false
    await f.sail(9_000)
    expect([f.read, f.host.peersBySlot.size, f.hub.count('client')]).toEqual([['lobby'], 1, 1])
    f.host.beginGame()
    await f.sail(1_000)
    expect([f.bram.phase, f.bodies()]).toEqual(['playing', 2])
  })
})
