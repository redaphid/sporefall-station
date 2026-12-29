import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PeerId, Transport, TransportEvent } from '../types'
import { FakeRtcNet } from './fakeRtc'
import { ROOM } from './pace'
import { CTL_FULL, MAX_DATAGRAM, RtcTransport, type RtcOptions } from './rtcTransport'
import { Hub } from './testRelay'
import { WsTransport } from './wsTransport'

// The radio room keeps its own clock. These waits are tight on purpose (a
// handshake needs about 50 ms of the 60 it gets), so on the wall clock one 40 ms
// hiccup of a busy machine was enough to miss the guest at the door.
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)

const FAST: RtcOptions = { iceTimeoutMs: 60, silenceMs: 120, heartbeatMs: 20 }

const setup = async (opts: { net?: FakeRtcNet; host?: RtcOptions; client?: RtcOptions; relayMs?: number; oldRelay?: boolean } = {}) => {
  const hub = new Hub(opts.relayMs, opts.oldRelay)
  const net = opts.net ?? new FakeRtcNet()
  const relayFrames = { count: 0 }
  const make = (role: 'host' | 'client', o: RtcOptions = {}) => {
    const ws = new WsTransport(role, 'room', 'ws://x/ws', hub.connect)
    const send = ws.sendPacket.bind(ws)
    ws.sendPacket = (peer, bytes) => {
      relayFrames.count++
      return send(peer, bytes)
    }
    return new RtcTransport(ws, { ...FAST, makePeerConnection: net.makePeerConnection, ...o })
  }
  const host = make('host', opts.host)
  const client = make('client', opts.client)
  const hostEvents: TransportEvent[] = []
  const clientEvents: TransportEvent[] = []
  host.on((e) => hostEvents.push(e))
  client.on((e) => clientEvents.push(e))
  await host.start()
  await client.start()
  const guest = (): PeerId => {
    const e = hostEvents.find((x) => x.type === 'peerConnected')
    if (e?.type !== 'peerConnected') throw new Error('the host never saw the guest')
    return e.peer
  }
  const stop = async () => {
    await client.stop()
    await host.stop()
  }
  return { hub, net, host, client, hostEvents, clientEvents, guest, relayFrames, stop }
}

const dataOf = (events: TransportEvent[]) =>
  events.flatMap((e) => (e.type === 'data' ? [{ bytes: [...e.bytes], datagram: e.datagram === true }] : []))

describe('RtcTransport', () => {
  it('opens a direct link and carries both lanes over it, not the relay', async () => {
    const t = await setup()
    await wait(10)
    expect(t.clientEvents).toContainEqual({ type: 'peerConnected', peer: 'host' })
    const guest = t.guest()
    expect(t.host.pathOf(guest)).toBe('p2p')
    expect(t.client.pathOf('host')).toBe('p2p')
    const relayBefore = t.relayFrames.count
    await t.client.sendPacket('host', new Uint8Array([1, 2, 3]))
    expect(t.host.sendDatagram(guest, new Uint8Array([9, 8]))).toBe(true)
    await wait(5)
    expect(dataOf(t.hostEvents)).toContainEqual({ bytes: [1, 2, 3], datagram: false })
    expect(dataOf(t.clientEvents)).toContainEqual({ bytes: [9, 8], datagram: true })
    expect(t.relayFrames.count).toBe(relayBefore)
    expect(t.host.pairs()[guest]).toEqual({ local: 'host', remote: 'host', rttMs: 2 })
    await t.stop()
  })

  it('plays over the relay when ICE never connects, after the deadline and not before', async () => {
    const net = new FakeRtcNet()
    net.blocked = true
    const t = await setup({ net })
    await wait(20)
    expect(t.clientEvents.filter((e) => e.type === 'peerConnected')).toHaveLength(0)
    await wait(80)
    const guest = t.guest()
    expect(t.host.pathOf(guest)).toBe('relay')
    expect(t.client.pathOf('host')).toBe('relay')
    expect(t.host.sendDatagram(guest, new Uint8Array([7]))).toBe(false)
    await t.host.sendPacket(guest, new Uint8Array([4, 5]))
    await wait(5)
    expect(dataOf(t.clientEvents)).toEqual([{ bytes: [4, 5], datagram: false }])
    await t.stop()
  })

  it('goes straight to the relay with p2p off, and tells the other side', async () => {
    const t = await setup({ host: { p2p: false, iceTimeoutMs: 10_000 }, client: { iceTimeoutMs: 10_000 } })
    await wait(10)
    expect(t.host.pathOf(t.guest())).toBe('relay')
    expect(t.client.pathOf('host')).toBe('relay')
    expect(t.net.pcs).toHaveLength(0)
    await t.stop()
  })

  it('a guest with p2p off stays on the relay, and the host stops offering it a link', async () => {
    const t = await setup({ host: { retryDelaysMs: [40] }, client: { p2p: false } })
    await wait(400)
    expect(t.host.pathOf(t.guest())).toBe('relay')
    expect(t.client.pathOf('host')).toBe('relay')
    // The host's first offer goes out before it hears the guest's answer; no retry follows.
    expect(t.net.pcs).toHaveLength(1)
    await t.stop()
  })

  it('switches a live peer to the relay when the channels die, without dropping it', async () => {
    const t = await setup()
    await wait(10)
    const guest = t.guest()
    t.net.kill()
    await wait(10)
    expect(t.hostEvents).toContainEqual({ type: 'pathChanged', peer: guest, path: 'relay' })
    expect(t.clientEvents).toContainEqual({ type: 'pathChanged', peer: 'host', path: 'relay' })
    expect([...t.hostEvents, ...t.clientEvents].some((e) => e.type === 'peerDisconnected')).toBe(false)
    await t.client.sendPacket('host', new Uint8Array([6]))
    await wait(5)
    expect(dataOf(t.hostEvents).at(-1)).toEqual({ bytes: [6], datagram: false })
    await t.stop()
  })

  it('switches to the relay when a link goes silent with its channels still open', async () => {
    const t = await setup()
    await wait(10)
    t.net.silent = true
    await wait(60)
    expect(t.client.pathOf('host')).toBe('p2p')
    await wait(150)
    expect(t.client.pathOf('host')).toBe('relay')
    expect(t.host.pathOf(t.guest())).toBe('relay')
    await t.stop()
  })

  it('a page too busy to listen reads what lay there before it calls the peer silent', async () => {
    // The guest's phone has been drawing for half a second, and its watch on the line
    // is the first thing to get a turn. What the host said is right behind it.
    let busy = 0
    const t = await setup({ client: { now: () => performance.now() + busy } })
    await wait(30)
    const watch = (t.client as unknown as { beat: () => void }).beat.bind(t.client)
    for (let i = 0; i < 5; i++) {
      busy += 500
      setTimeout(() => t.host.sendDatagram(t.guest(), new Uint8Array([7, i])))
      watch()
      watch()
      await wait(60)
      expect([t.client.pathOf('host'), t.host.pathOf(t.guest())]).toEqual(['p2p', 'p2p'])
    }
    expect(dataOf(t.clientEvents)).toHaveLength(5)
    // And with nothing behind it, the line is given up in that same moment.
    t.net.silent = true
    busy += 500
    watch()
    await wait(1)
    expect(t.client.pathOf('host')).toBe('relay')
    await t.stop()
  })

  it('keeps an idle link alive with heartbeats the session never sees', async () => {
    const t = await setup()
    await wait(300)
    expect(t.client.pathOf('host')).toBe('p2p')
    expect(dataOf(t.clientEvents)).toEqual([])
    expect(dataOf(t.hostEvents)).toEqual([])
    await t.stop()
  })

  it('never fragments a datagram: an oversized one is refused for the reliable lane', async () => {
    const t = await setup()
    await wait(10)
    expect(t.host.sendDatagram(t.guest(), new Uint8Array(MAX_DATAGRAM))).toBe(true)
    expect(t.host.sendDatagram(t.guest(), new Uint8Array(MAX_DATAGRAM + 1))).toBe(false)
    await t.stop()
  })

  it('reports a relay drop as the peer leaving, with the relay reason', async () => {
    const t = await setup()
    await wait(10)
    await t.host.stop()
    await wait(10)
    expect(t.clientEvents).toContainEqual({ type: 'peerDisconnected', peer: 'host', reason: 'left' })
    await t.client.stop()
  })

  it('ignores relay frames it does not understand', async () => {
    const t = await setup()
    await wait(10)
    const ws = (t.client as unknown as { relay: WsTransport }).relay
    await ws.sendPacket('host', new Uint8Array([1, 0x7b, 0x7d]))
    await ws.sendPacket('host', new Uint8Array([1, 0xff]))
    await ws.sendPacket('host', new Uint8Array([9, 9, 9]))
    await wait(10)
    expect(t.host.pathOf(t.guest())).toBe('p2p')
    expect(dataOf(t.hostEvents)).toEqual([])
    await t.stop()
  })

  it('goes back to a direct link after a blip, without dropping the peer', async () => {
    const t = await setup({ host: { retryDelaysMs: [300] } })
    await wait(10)
    const guest = t.guest()
    t.net.silent = true
    await wait(200)
    expect(t.host.pathOf(guest)).toBe('relay')
    expect(t.client.pathOf('host')).toBe('relay')
    t.net.silent = false
    await wait(400)
    expect(t.host.pathOf(guest)).toBe('p2p')
    expect(t.client.pathOf('host')).toBe('p2p')
    expect(t.hostEvents.filter((e) => e.type === 'pathChanged').map((e) => e.type === 'pathChanged' && e.path)).toEqual(['relay', 'p2p'])
    expect([...t.hostEvents, ...t.clientEvents].some((e) => e.type === 'peerDisconnected')).toBe(false)
    expect(t.host.sendDatagram(guest, new Uint8Array([3]))).toBe(true)
    await t.stop()
  })

  it('backs off between retries while the direct path stays blocked, then takes it when it clears', async () => {
    const t = await setup({ host: { retryDelaysMs: [50, 150, 400] } })
    await wait(10)
    const guest = t.guest()
    t.net.kill()
    t.net.blocked = true
    const pcsAt = (ms: number) => wait(ms).then(() => t.net.pcs.length)
    const before = t.net.pcs.length
    // Each attempt opens one pc per side; attempts land at about 50, 50+60+150, ...
    expect(await pcsAt(80)).toBe(before + 2)
    expect(await pcsAt(120)).toBe(before + 2)
    expect(await pcsAt(150)).toBe(before + 4)
    t.net.blocked = false
    await wait(700)
    expect(t.host.pathOf(guest)).toBe('p2p')
    expect(t.client.pathOf('host')).toBe('p2p')
    await t.stop()
  })

  it('keeps the reliable stream in order across a switch down to the relay and back up', async () => {
    const t = await setup({ relayMs: 15, host: { retryDelaysMs: [150] } })
    await wait(60)
    const guest = t.guest()
    expect(t.host.pathOf(guest)).toBe('p2p')
    let n = 0
    const pump = setInterval(() => {
      const v = n++
      void t.host.sendPacket(guest, new Uint8Array([v & 0xff, v >> 8])).catch(() => {})
    }, 2)
    await wait(30)
    t.net.silent = true
    await wait(180)
    expect(t.host.pathOf(guest)).toBe('relay')
    const sentOnRelayFrom = n
    t.net.silent = false
    await wait(300)
    expect(t.host.pathOf(guest)).toBe('p2p')
    await wait(40)
    clearInterval(pump)
    await wait(60)
    const got = dataOf(t.clientEvents).map((d) => d.bytes[0] | (d.bytes[1] << 8))
    // Messages sent into the silent link are lost. Everything sent from the
    // switch to the relay on arrives, once, and nothing is ever out of order.
    for (let i = 1; i < got.length; i++) expect(got[i], `message ${i}`).toBeGreaterThan(got[i - 1])
    const seen = new Set(got)
    for (let v = sentOnRelayFrom; v < n; v++) expect(seen.has(v), `message ${v}`).toBe(true)
    await t.stop()
  })

  it('a retry that dies half open, then one that works, still delivers the stream in order', async () => {
    const t = await setup({ relayMs: 15, host: { retryDelaysMs: [150, 150] } })
    await wait(60)
    const guest = t.guest()
    let n = 0
    const pump = setInterval(() => {
      const v = n++
      void t.host.sendPacket(guest, new Uint8Array([v & 0xff, v >> 8])).catch(() => {})
    }, 2)
    t.net.silent = true
    await wait(180)
    expect(t.host.pathOf(guest)).toBe('relay')
    const sentOnRelayFrom = n
    t.net.silent = false
    // The first retry opens on the host, but the guest's fast channel never
    // does in time: the guest holds the host's ctl messages, then gives up.
    t.net.slowChannel = { label: 'fast', ms: 10_000 }
    await wait(240)
    expect(t.client.pathOf('host')).toBe('relay')
    t.net.slowChannel = null
    await wait(300)
    expect(t.host.pathOf(guest)).toBe('p2p')
    expect(t.client.pathOf('host')).toBe('p2p')
    await wait(40)
    clearInterval(pump)
    await wait(60)
    const got = dataOf(t.clientEvents).map((d) => d.bytes[0] | (d.bytes[1] << 8))
    for (let i = 1; i < got.length; i++) expect(got[i], `message ${i}`).toBeGreaterThan(got[i - 1])
    const seen = new Set(got)
    for (let v = sentOnRelayFrom; v < n; v++) expect(seen.has(v), `message ${v}`).toBe(true)
    await t.stop()
  })

  it('a friend on a direct link waits for no echo of the relay', async () => {
    const t = await setup()
    await wait(10)
    const guest = t.guest()
    // The relay's line is stuck, with more behind it than it will ever take.
    t.hub.onSend = () => {}
    const relay = (t.host as unknown as { relay: Transport }).relay
    for (let i = 0; i < 40; i++) {
      relay.mayShow!('somebody else', () => {})
      await wait(1)
    }
    expect(relay.mayShow!('somebody else', () => {})).toBe(false)
    expect(t.host.pathOf(guest)).toBe('p2p')
    expect(t.host.mayShow(guest, () => {})).toBe(true)
    await t.stop()
  })
})

const ups = (events: TransportEvent[]) => events.filter((e) => e.type !== 'data' && e.type !== 'room').map((e) => (e.type === 'peerDisconnected' ? `gone: ${e.reason}` : e.type))
const paired = async (opts: Parameters<typeof setup>[0] = {}) => {
  const t = await setup(opts)
  await wait(opts.relayMs ? 400 : 20)
  const guest = t.guest()
  let n = 0
  /** One word each way on both lanes; true if all four landed. */
  const talk = async (): Promise<boolean> => {
    n++
    const before = [dataOf(t.hostEvents).length, dataOf(t.clientEvents).length]
    await t.host.sendPacket(guest, new Uint8Array([1, n])).catch(() => {})
    await t.client.sendPacket('host', new Uint8Array([2, n])).catch(() => {})
    const direct = t.host.sendDatagram(guest, new Uint8Array([3, n])) && t.client.sendDatagram('host', new Uint8Array([4, n]))
    await wait(5)
    return direct && dataOf(t.hostEvents).length === before[0] + 2 && dataOf(t.clientEvents).length === before[1] + 2
  }
  return { ...t, guest, talk }
}

describe('the relay goes away and the direct link does not', () => {
  // The switchboard on the mainland burns a fuse. Two phones on one ferry deck go on talking.
  type Pair = Awaited<ReturnType<typeof paired>>

  const outages: [string, (t: Pair) => void][] = [
    ["the host's line breaks", (t) => t.hub.breakLines('host')],
    ["the guest's line breaks", (t) => t.hub.breakLines('client')],
    ["the host's line breaks and the relay does not notice", (t) => t.hub.breakLines('host', { unseen: true })],
    ["the guest's line breaks and the relay does not notice", (t) => t.hub.breakLines('client', { unseen: true })],
    ['the relay starts again', (t) => t.hub.restart()],
  ]
  it.each(outages)('%s: neither session hears of it, and the relay is there again when it is needed', async (_, happen) => {
    const t = await paired()
    happen(t)
    for (let i = 0; i < 40; i++) {
      expect(await t.talk(), `word ${i}`).toBe(true)
      await wait(100)
    }
    expect(ups(t.hostEvents)).toEqual(['peerConnected'])
    expect(ups(t.clientEvents)).toEqual(['peerConnected'])
    // Now the direct link dies. What is left is the relay, with both of them on it.
    t.net.kill()
    t.net.blocked = true
    await wait(20)
    expect(ups(t.hostEvents)).toEqual(['peerConnected', 'pathChanged'])
    expect(ups(t.clientEvents)).toEqual(['peerConnected', 'pathChanged'])
    const heard = dataOf(t.hostEvents).length
    await t.client.sendPacket('host', new Uint8Array([7, 7]))
    await wait(5)
    expect(dataOf(t.hostEvents).slice(heard)).toEqual([{ bytes: [7, 7], datagram: false }])
    await t.stop()
  })

  it.each(outages)('%s, for a minute and a half: the talk goes on all the while', async (_, happen) => {
    const t = await paired()
    t.hub.down = true
    happen(t)
    for (let i = 0; i < 90; i++) {
      expect(await t.talk(), `second ${i}`).toBe(true)
      await wait(1000)
    }
    t.hub.down = false
    await wait(12_000)
    expect(ups(t.hostEvents)).toEqual(['peerConnected'])
    expect(ups(t.clientEvents)).toEqual(['peerConnected'])
    expect([t.hub.count('host'), t.hub.count('client')]).toEqual([1, 1])
    await t.stop()
  })

  it('over a relay half a second away, too', async () => {
    const t = await paired({ relayMs: 500, host: { iceTimeoutMs: 5_000 }, client: { iceTimeoutMs: 5_000 } }).catch(() => null)
    expect(t).toBeNull() // the far relay needs longer to introduce them
    const far = await setup({ relayMs: 500, host: { iceTimeoutMs: 5_000 }, client: { iceTimeoutMs: 5_000 } })
    await wait(4_000)
    expect(far.host.pathOf(far.guest())).toBe('p2p')
    for (let i = 0; i < 4; i++) {
      far.hub.breakLines(i % 2 ? 'client' : 'host')
      await wait(8_000)
    }
    expect(ups(far.hostEvents)).toEqual(['peerConnected'])
    expect(ups(far.clientEvents)).toEqual(['peerConnected'])
    await far.stop()
  })

  // The mainland answers the bell at once, and then takes its time to find the captain.
  // To hang up and ring again in the meantime is no goodbye.
  it.each([1_500, 3_000, 9_000, 20_000])("a relay whose first word takes %i ms: the host never thinks that the guest has left", async (wordMs) => {
    const t = await paired()
    Object.assign(t.hub.slow, { dialMs: 400, wordMs })
    t.hub.breakLines('client')
    for (let i = 0; i < 90; i++) {
      expect(await t.talk(), `second ${i}`).toBe(true)
      await wait(1000)
    }
    expect(ups(t.hostEvents)).toEqual(['peerConnected'])
    expect(ups(t.clientEvents)).toEqual(['peerConnected'])
    // And it is waited for, or there would be no relay to fall back on.
    const dials = t.hub.dials.length
    await wait(60_000)
    expect(t.hub.dials.length).toBe(dials)
    expect(t.hub.count('client')).toBe(1)
    await t.stop()
  })

  it('both ways go at once: each side is told, with what the relay knew', async () => {
    const t = await paired()
    t.hub.down = true
    t.hub.breakLines('host')
    await wait(50)
    expect(ups(t.clientEvents)).toEqual(['peerConnected'])
    t.net.silent = true
    await wait(FAST.silenceMs! + 60)
    expect(ups(t.hostEvents)).toEqual(['peerConnected', 'gone: error'])
    expect(ups(t.clientEvents)).toEqual(['peerConnected', 'gone: away'])
    // The network is back, and the relay introduces them as it did the first time.
    t.hub.down = t.net.silent = false
    await wait(6_000)
    expect(ups(t.hostEvents)).toEqual(['peerConnected', 'gone: error', 'peerConnected'])
    expect(ups(t.clientEvents)).toEqual(['peerConnected', 'gone: away', 'peerConnected'])
    await t.stop()
  })

  it('a host who closes the door has left, whatever still hangs between them', async () => {
    const t = await paired()
    t.net.silent = true // not even the direct link's own goodbye gets across
    await t.host.stop()
    await wait(5)
    expect(ups(t.clientEvents)).toEqual(['peerConnected', 'gone: left'])
    await t.client.stop()
  })

  it('a host who left while the guest was out: the guest hears it on its first try', async () => {
    const t = await paired()
    t.hub.breakLines('client')
    t.net.silent = true
    await t.host.stop()
    await wait(FAST.silenceMs! + 60)
    expect(ups(t.clientEvents)).toEqual(['peerConnected', 'gone: error'])
    await t.client.reconnect()
    await wait(5)
    expect(ups(t.clientEvents)).toEqual(['peerConnected', 'gone: error', 'gone: left'])
    // Somebody else opens a room under that code. They are not who we were waiting for.
    const other = new RtcTransport(new WsTransport('host', 'room', 'ws://x/ws', t.hub.connect), { ...FAST, makePeerConnection: t.net.makePeerConnection })
    await other.start()
    await wait(200)
    expect(ups(t.clientEvents)).toEqual(['peerConnected', 'gone: error', 'gone: left'])
    await other.stop()
    await t.client.stop()
  })

  it('a guest who has lost its end says so, and the host lets go of the other', async () => {
    const t = await paired()
    // The guest gives up while the host's half still looks well. Its close does not get across.
    t.net.silent = true
    t.hub.breakLines('client')
    await t.client.reconnect()
    t.net.silent = false
    await wait(60)
    expect(ups(t.hostEvents)).toEqual(['peerConnected', 'gone: error', 'peerConnected'])
    expect(ups(t.clientEvents)).toEqual(['peerConnected', 'peerConnected'])
    expect(await t.talk()).toBe(true)
    await t.stop()
  })

  it('a refused guest goes when the relay hangs up on them, direct link or not', async () => {
    const t = await paired()
    await t.host.drop(t.guest)
    await wait(50)
    expect(ups(t.hostEvents)).toEqual(['peerConnected', 'gone: remote'])
    expect(ups(t.clientEvents)).toEqual(['peerConnected', 'gone: remote'])
    await wait(20_000)
    expect(t.hub.count('client')).toBe(0)
    await t.stop()
  })

  it('and when there is no relay to do it, the host hangs up itself', async () => {
    const t = await paired()
    t.hub.down = true
    t.hub.breakLines('host')
    await wait(50)
    await t.host.drop(t.guest)
    await wait(50)
    expect(ups(t.hostEvents)).toEqual(['peerConnected', 'gone: error'])
    expect(ups(t.clientEvents)).toEqual(['peerConnected', 'gone: away'])
    await t.stop()
  })

  it.each(['host', 'client'] as const)("the %s's line breaks while the talk is moving over to the direct link: that link starts over", async (whose) => {
    // The marker that lets the stream through on the direct link is crossing the relay.
    // It will never land. Whoever went on waiting for it would hear nothing more, ever.
    const t = await setup({ relayMs: 30, host: { iceTimeoutMs: 400, retryDelaysMs: [200] }, client: { iceTimeoutMs: 400 } })
    await wait(300)
    t.net.kill()
    await wait(100)
    expect(t.host.pathOf(t.guest())).toBe('relay')
    let moved = false
    t.host.on((e) => {
      if (e.type !== 'pathChanged' || e.path !== 'p2p' || moved) return
      moved = true
      setTimeout(() => t.hub.breakLines(whose), 10)
    })
    await wait(8_000)
    if (whose === 'client') await t.client.reconnect()
    await wait(2_000)
    expect(moved).toBe(true)
    expect(t.host.pathOf(t.guest())).toBe('p2p')
    const [h, c] = [dataOf(t.hostEvents).length, dataOf(t.clientEvents).length]
    await t.client.sendPacket('host', new Uint8Array([5]))
    await t.host.sendPacket(t.guest(), new Uint8Array([6]))
    await wait(50)
    expect(dataOf(t.hostEvents).slice(h)).toEqual([{ bytes: [5], datagram: false }])
    expect(dataOf(t.clientEvents).slice(c)).toEqual([{ bytes: [6], datagram: false }])
    await t.stop()
  })

  describe('the last word', () => {
    /** Hangs up, and says how long that took. */
    const hangUp = async (who: RtcTransport): Promise<number> => {
      const t0 = Date.now()
      let took = -1
      void who.stop().then(() => (took = Date.now() - t0))
      for (let ms = 0; took < 0 && ms < 2_000; ms += 10) await wait(10)
      return took
    }

    it.each(['client', 'host'] as const)('of a %s that hangs up lands before the line goes', async (who) => {
      const t = await paired()
      const events = who === 'client' ? t.hostEvents : t.clientEvents
      const before = dataOf(events).length
      t.net.outMs = 40
      await (who === 'client' ? t.client.sendPacket('host', new Uint8Array([20])) : t.host.sendPacket(t.guest, new Uint8Array([20])))
      const took = await hangUp(t[who])
      expect(took).toBeGreaterThanOrEqual(40)
      expect(took).toBeLessThan(100)
      await wait(50)
      expect(dataOf(events).slice(before)).toEqual([{ bytes: [20], datagram: false }])
      const last = events.findIndex((e) => e.type === 'data' && e.bytes[0] === 20)
      const gone = events.findIndex((e) => e.type === 'peerDisconnected')
      expect(gone).toBeGreaterThan(last)
      t.net.outMs = 0
      await t.stop()
    })

    it('of a page that goes away does not hold up the relay: this may be its last breath', async () => {
      const t = await paired()
      t.net.outMs = 40
      const seen = t.hostEvents.length
      await t.client.sendPacket('host', new Uint8Array([20]))
      expect(t.hub.count('client')).toBe(1)
      void t.client.stop(true)
      expect(t.hub.count('client')).toBe(0)
      await wait(60)
      // And the host, who has "they left" from the relay first, reads on to the end.
      expect(t.hostEvents.slice(seen)).toEqual([
        { type: 'data', peer: t.guest, bytes: new Uint8Array([20]) },
        { type: 'peerDisconnected', peer: t.guest, reason: 'remote' },
      ])
      t.net.outMs = 0
      await t.stop()
    })

    it('of a host whose page is loaded again: the links go at once, and nobody is told goodbye', async () => {
      const patient = { silenceMs: 60_000 }
      const t = await paired({ host: patient, client: patient })
      const seen = t.clientEvents.length
      t.host.stepOut()
      expect(t.net.pcs.map((pc) => pc.connectionState)).toContain('closed')
      await wait(100)
      const news = t.clientEvents.slice(seen)
      expect(news.map((e) => (e.type === 'peerDisconnected' ? e.reason : e.type))).toEqual(['away'])
      expect(t.client.pathOf('host')).toBeUndefined()
      await t.stop()
    })

    it('may never come: the host waits a quarter of a second for it, and a friend who is back sooner is met anew', async () => {
      const patient = { silenceMs: 60_000 }
      const t = await paired({ host: patient, client: patient })
      const seen = t.hostEvents.length
      const news = () => t.hostEvents.slice(seen).map((e) => (e.type === 'peerDisconnected' ? `gone: ${e.reason}` : e.type))
      t.net.silent = true
      void t.client.stop(true)
      await wait(200)
      expect(news()).toEqual([])
      await wait(100)
      expect(news()).toEqual(['gone: remote'])
      expect(t.host.pathOf(t.guest)).toBeUndefined()
      t.net.silent = false
      await t.stop()

      const u = await paired({ host: patient, client: patient })
      const from = u.hostEvents.length
      u.net.silent = true
      void u.client.stop(true)
      await wait(100)
      u.net.silent = false
      await u.client.start()
      await wait(1_000)
      expect(u.hostEvents.slice(from).map((e) => e.type)).toEqual(['peerDisconnected', 'peerConnected'])
      expect(u.host.pathOf(u.guest)).toBe('p2p')
      await u.stop()
    })

    it('is not waited for longer than half a second, and never when nobody is there', async () => {
      const patient = { silenceMs: 60_000 }
      const t = await paired({ host: patient, client: patient })
      t.net.outMs = 60_000
      await t.client.sendPacket('host', new Uint8Array([20]))
      const took = await hangUp(t.client)
      expect(took).toBeGreaterThan(400)
      expect(took).toBeLessThanOrEqual(520)
      const alone = await setup({ net: Object.assign(new FakeRtcNet(), { blocked: true }) })
      expect(await hangUp(alone.client)).toBeLessThanOrEqual(10)
      expect(await hangUp(alone.host)).toBeLessThanOrEqual(10)
      t.net.outMs = 0
      await t.stop()
    })

    it('is the last: whoever hangs up does not start over when the channel closes under them', async () => {
      const t = await paired()
      t.net.outMs = 40
      await t.client.sendPacket('host', new Uint8Array([20]))
      const seen = t.clientEvents.length
      const pcs = t.net.pcs.length
      await hangUp(t.client)
      await wait(50)
      expect(t.clientEvents.slice(seen).filter((e) => e.type !== 'peerDisconnected')).toEqual([])
      expect(t.net.pcs.length).toBe(pcs)
      t.net.outMs = 0
      await t.stop()
    })
  })

  it('a refused guest whose line breaks before the relay can hang up is refused all the same', async () => {
    const t = await paired()
    void t.host.drop(t.guest)
    t.hub.breakLines('client')
    await wait(50)
    expect(ups(t.hostEvents)).toEqual(['peerConnected', 'gone: error'])
    await t.stop()
  })

  it('a line that breaks again and again has one keeper, not one for every break', async () => {
    const t = await paired()
    for (let i = 0; i < 30; i++) {
      t.hub.breakLines('client')
      await wait(100)
    }
    await wait(10_000)
    const before = t.hub.dials.length
    await wait(60_000)
    expect(t.hub.dials).toHaveLength(before)
    expect(ups(t.clientEvents)).toEqual(['peerConnected'])
    expect(t.hub.count('client')).toBe(1)
    await t.stop()
  })

  it('an older relay gives the guest a new name each time, and then it is as it was: gone, and back', async () => {
    const t = await paired({ oldRelay: true })
    t.hub.breakLines('client')
    await wait(3_000)
    expect(ups(t.clientEvents)).toEqual(['peerConnected', 'gone: error', 'peerConnected'])
    t.hub.breakLines('host')
    await wait(3_000)
    // The guest's own line held, and so did its name.
    expect(ups(t.clientEvents)).toEqual(['peerConnected', 'gone: error', 'peerConnected'])
    await t.stop()
  })

  it.each([
    ['for good', true],
    ['and the next one is not', false],
  ])('the direct link is dead, %s, and the host finds out just as the friend is back on a new line: each hears the other', async (_, forGood) => {
    // "I give up on the wire", says the mainland to a ferry that has just cast off, and the
    // next one in the berth takes it for its own.
    const lost: string[] = []
    for (let after = 0; after <= 400; after += 10) {
      const t = await setup({ relayMs: 40, host: { silenceMs: 300, iceTimeoutMs: 500, retryDelaysMs: [1_000] }, client: { silenceMs: 1_500, iceTimeoutMs: 500 } })
      await wait(200)
      expect(t.host.pathOf(t.guest())).toBe('p2p')
      let hellos = 0
      t.client.on((e) => e.type === 'peerConnected' && void t.client.sendPacket('host', new Uint8Array([++hellos])))
      t.net.silent = t.net.blocked = true
      await wait(after)
      await t.client.reconnect()
      await wait(100)
      t.net.silent = t.net.blocked = forGood
      await wait(4_000)
      if (dataOf(t.hostEvents).at(-1)?.bytes[0] !== hellos) lost.push(`the friend's hello, back after ${after} ms`)
      await t.host.sendPacket(t.host.peers()[0], new Uint8Array([77]))
      await wait(100)
      if (dataOf(t.clientEvents).at(-1)?.bytes[0] !== 77) lost.push(`the host's answer, back after ${after} ms`)
      const path = forGood ? 'relay' : 'p2p'
      expect([hellos > 0, t.client.pathOf('host'), t.host.pathOf(t.host.peers()[0])], `back after ${after} ms`).toEqual([true, path, path])
      await t.stop()
    }
    expect(lost).toEqual([])
  })

  it('whatever breaks in whatever order, they find each other, and neither is told a lie', async () => {
    for (let luck = 1; luck <= 30; luck++) {
      let r = luck * 0x9e3779b9
      const roll = (n: number): number => {
        r = Math.imul(r ^ (r >>> 15), 0x2c1b3c6d) + 0x6d2b79f5
        return ((r ^ (r >>> 13)) >>> 0) % n
      }
      const t = await setup({ relayMs: roll(3) * 15, host: { iceTimeoutMs: 250, retryDelaysMs: [200, 600] }, client: { iceTimeoutMs: 250 } })
      // What a guest's session does when it is told that the host is gone: ask, every so often.
      let there = false
      let asked = false
      t.client.on((e) => {
        if (e.type === 'peerConnected') there = true
        if (e.type === 'peerDisconnected') there = false
        if (e.type === 'peerDisconnected' && !asked) {
          asked = true
          void (async () => {
            while (!there) {
              await new Promise((done) => setTimeout(done, 2_000))
              if (!there) await t.client.reconnect().catch(() => {})
              await new Promise((done) => setTimeout(done, 1_000))
              if (t.client.peers().length > 0) await new Promise((done) => setTimeout(done, 500))
            }
            asked = false
          })()
        }
      })
      // Both talk all the while, and count their words.
      let word = 0
      const chatter = setInterval(() => {
        word++
        const say = new Uint8Array([word & 255, word >> 8])
        for (const p of t.host.peers()) t.host.sendPacket(p, say).catch(() => {})
        t.client.sendPacket('host', say).catch(() => {})
      }, 20)
      await wait([0, 25, 90, 200][luck % 4]) // some of it breaks before they have met
      const story: string[] = []
      for (let i = 0; i < 12; i++) {
        const what = roll(9)
        story.push(String(what))
        if (what === 0) t.hub.breakLines('host')
        else if (what === 1) t.hub.breakLines('client')
        else if (what === 2) t.hub.restart()
        else if (what === 3) t.net.kill()
        else if (what === 4) t.net.silent = !t.net.silent
        else if (what === 5) t.net.blocked = !t.net.blocked
        else if (what === 6) t.hub.down = !t.hub.down
        else if (what === 7) t.hub.breakLines('host', { unseen: true })
        else t.hub.breakLines('client', { unseen: true })
        await wait([1, 30, 140, 400, 2_300][roll(5)])
      }
      t.net.silent = t.net.blocked = t.hub.down = false
      await wait(25_000)
      const tale = `luck ${luck}: ${story.join(' ')}`
      expect(there, tale).toBe(true)
      expect(ups(t.clientEvents), tale).not.toContain('gone: left')
      // Comings and goings alternate, on both sides: nobody comes twice, or goes for good.
      // (Of one who is gone the guest may hear more: whose line it was, and is now.)
      for (const events of [t.hostEvents, t.clientEvents]) {
        const doors = ups(events).filter((e, i, all) => e !== 'pathChanged' && !(e.startsWith('gone') && all[i - 1]?.startsWith('gone')))
        doors.forEach((e, i) => expect(e.startsWith('gone'), `${tale}: ${doors.join(', ')}`).toBe(i % 2 === 1))
      }
      clearInterval(chatter)
      await wait(100)
      // Words are lost when a link dies. They never come twice, nor in the wrong order.
      for (const events of [t.hostEvents, t.clientEvents]) {
        const words = dataOf(events).map((d) => d.bytes[0] | (d.bytes[1] << 8))
        const wrong = words.findIndex((w, i) => i > 0 && w <= words[i - 1])
        expect(wrong, `${tale}: ${words.slice(Math.max(0, wrong - 3), wrong + 3).join(' ')}`).toBe(-1)
        expect(words.at(-1), tale).toBe(word)
      }
      const [guest] = t.host.peers()
      expect(t.host.peers(), tale).toHaveLength(1)
      expect([t.host.pathOf(guest), t.client.pathOf('host')], tale).toEqual(['p2p', 'p2p'])
      const heard = dataOf(t.hostEvents).length
      await t.client.sendPacket('host', new Uint8Array([9, 9]))
      await wait(40)
      expect(dataOf(t.hostEvents).slice(heard), tale).toEqual([{ bytes: [9, 9], datagram: false }])
      await t.stop()
    }
  }, 60_000)
})

describe('the line breaks before a guest has met their host', () => {
  /** Two walls between them: whether there is a direct link they learn by waiting for it. */
  const halfIn = async (host: RtcOptions = {}) => {
    const net = new FakeRtcNet()
    net.blocked = true
    const t = await setup({ net, host: { iceTimeoutMs: 3000, ...host }, client: { iceTimeoutMs: 3000 } })
    await wait(1000)
    expect(ups(t.clientEvents)).toEqual([])
    return t
  }

  it('and is dialled again, with nobody asking: the session has heard of no host it could miss', async () => {
    const t = await halfIn()
    t.hub.breakLines('client')
    await wait(4_000)
    expect(ups(t.clientEvents)).toEqual(['peerConnected'])
    expect([t.client.pathOf('host'), t.hub.count('client'), t.host.peers().length]).toEqual(['relay', 1, 1])
    await t.client.sendPacket('host', new Uint8Array([7]))
    await wait(10)
    expect(dataOf(t.hostEvents).at(-1)).toEqual({ bytes: [7], datagram: false })
    await t.stop()
  })

  it('and stays broken for a while: the first dial that comes through is the last', async () => {
    const t = await halfIn()
    t.hub.down = 'client'
    t.hub.breakLines('client')
    await wait(20_000)
    expect([t.client.peers(), ups(t.clientEvents)]).toEqual([['host'], []])
    t.hub.down = false
    await wait(10_000)
    expect(ups(t.clientEvents)).toEqual(['peerConnected'])
    const dials = t.hub.dials.length
    await wait(60_000)
    expect([t.hub.dials.length, t.hub.count('client')]).toEqual([dials, 1])
    await t.stop()
  })

  it('and nobody answers the old attempt any more: a direct link may still come of the next', async () => {
    const t = await halfIn()
    t.hub.breakLines('client')
    t.net.blocked = false
    await wait(1_000)
    expect(ups(t.clientEvents)).toEqual(['peerConnected'])
    expect([t.client.pathOf('host'), t.host.pathOf(t.host.peers()[0])]).toEqual(['p2p', 'p2p'])
    await t.stop()
  })

  it('before the relay has said who is there', async () => {
    const t = await setup({ relayMs: 40 })
    t.hub.breakLines('client')
    await wait(3_000)
    expect(ups(t.clientEvents)).toEqual(['peerConnected'])
    await t.stop()
  })

  it('with the word on it that the host has settled for the relay: they meet anew, and neither talks past the other', async () => {
    const net = new FakeRtcNet()
    net.blocked = true
    const t = await setup({ net, relayMs: 40, host: { iceTimeoutMs: 400, retryDelaysMs: [60_000] }, client: { iceTimeoutMs: 3000 } })
    while (!ups(t.hostEvents).length) await wait(5)
    t.hub.breakLines('client', { unseen: true })
    await wait(6_000)
    expect([ups(t.clientEvents), t.client.pathOf('host')]).toEqual([['peerConnected'], 'relay'])
    await t.host.sendPacket(t.host.peers()[0], new Uint8Array([5]))
    await t.client.sendPacket('host', new Uint8Array([6]))
    await wait(100)
    expect([dataOf(t.clientEvents), dataOf(t.hostEvents)].map((d) => d.at(-1)?.bytes)).toEqual([[5], [6]])
    await t.stop()
  })

  it('while the host was out themselves', async () => {
    const t = await halfIn()
    t.hub.down = 'host'
    t.hub.breakLines('host')
    await wait(500)
    t.hub.breakLines('client')
    await wait(500)
    t.hub.down = false
    await wait(12_000)
    expect(ups(t.clientEvents)).toEqual(['peerConnected'])
    await t.stop()
  })

  it('in the middle of a handshake, which then fails, as a browser\'s does: that is no reason to stop dialling', async () => {
    const net = new FakeRtcNet()
    const stuck = (config: RTCConfiguration): RTCPeerConnection => {
      const pc = net.makePeerConnection(config)
      const close = pc.close.bind(pc)
      let fail: (why: Error) => void = () => {}
      pc.setRemoteDescription = () => new Promise((_, no) => (fail = no))
      pc.close = () => (close(), fail(new Error('the connection was closed')))
      return pc
    }
    const t = await setup({ net, host: { iceTimeoutMs: 3000 }, client: { iceTimeoutMs: 3000, makePeerConnection: stuck } })
    await wait(1000)
    t.hub.breakLines('client')
    await wait(5_000)
    expect([ups(t.clientEvents), t.client.pathOf('host')]).toEqual([['peerConnected'], 'relay'])
    await t.stop()
  })

  it('and the host is gone when it is back: that is news, and it is told once their minute is over', async () => {
    const t = await halfIn()
    t.hub.breakLines('client')
    t.hub.breakLines('host')
    t.hub.down = 'host'
    await wait(30_000)
    expect(ups(t.clientEvents)).toEqual([])
    await wait(40_000)
    expect(ups(t.clientEvents)).toEqual(['gone: left'])
    await t.stop()
  })

  it.each([
    ['at the door', async () => halfIn()],
    ['on a direct link', async () => paired()],
  ])('and they go home, %s: nobody dials for them behind their back', async (_, begin) => {
    const t = await begin()
    t.hub.down = 'client'
    t.hub.breakLines('client')
    await wait(600)
    await t.client.stop()
    t.hub.down = false
    const dials = t.hub.dials.length
    await wait(60_000)
    expect([t.hub.dials.length, t.hub.count('client')]).toEqual([dials, 0])
    await t.host.stop()
  })
})

describe('pictures on a direct link: the friend says which have come', () => {
  const PICTURE = 10
  const picture = (tick: number, size = 700): Uint8Array => {
    const p = new Uint8Array(size)
    p[0] = PICTURE
    new DataView(p.buffer).setUint32(1, tick)
    return p
  }
  /** Long silences are allowed here: it is the pace that is looked at. */
  const CALM: RtcOptions = { iceTimeoutMs: 1000, silenceMs: 60_000, heartbeatMs: 20 }
  const far = async (ms = 50) => {
    const t = await setup({ host: CALM, client: CALM })
    await wait(10)
    const guest = t.guest()
    t.net.up.ms = ms
    let tick = 0
    const show = (again: () => void = () => {}) => t.host.sendDatagram(guest, picture(++tick), again)
    const shown = () => dataOf(t.clientEvents).filter((d) => d.bytes[0] === PICTURE).length
    return { ...t, guest, show, shown }
  }
  /** One has gone there and its receipt is back. */
  const met = async (ms = 50) => {
    const t = await far(ms)
    expect(t.show()).toBe(true)
    await wait(3 * ms)
    return t
  }

  it('ten may be on their way, the eleventh waits for a receipt', async () => {
    const t = await met()
    for (let i = 0; i < ROOM; i++) expect(t.show()).toBe(true)
    let calls = 0
    expect(t.show(() => calls++)).toBe('held')
    await wait(99)
    expect(calls).toBe(0)
    await wait(2)
    expect(calls).toBe(1)
    expect(t.show()).toBe(true)
    expect(t.shown()).toBe(1 + ROOM)
    await t.stop()
  })

  it('neither session hears of receipts', async () => {
    const t = await met()
    const before = [dataOf(t.hostEvents).length, dataOf(t.clientEvents).length]
    await wait(6000)
    expect(t.show()).toBe(true)
    await wait(150)
    expect([dataOf(t.hostEvents).length, dataOf(t.clientEvents).length]).toEqual([before[0], before[1] + 1])
    await t.stop()
  })

  it('a probe is never held, nor a message for the reliable lane', async () => {
    const t = await met()
    for (let i = 0; i < ROOM; i++) t.show()
    expect(t.show()).toBe('held')
    expect(t.host.sendDatagram(t.guest, new Uint8Array([3, 1]))).toBe(true)
    expect(t.host.sendDatagram(t.guest, new Uint8Array(MAX_DATAGRAM + 1), () => {})).toBe(false)
    await t.stop()
  })

  it('nor does it take a picture\'s place: the friend asks "are you there?" each second, and the line is two seconds long', async () => {
    const t = await met()
    t.net.up.ms = 1000
    const yes = (n: number): Uint8Array => new Uint8Array([3, ...new TextEncoder().encode(`{"yes":${n}}`)])
    const before = t.shown()
    for (let i = 0; i < 600; i++) {
      if (i % 10 === 0) t.host.sendDatagram(t.guest, yes(i))
      t.show()
      await wait(100)
    }
    // Down to one at a time, and that one goes as soon as the last has been answered.
    expect(t.shown() - before).toBeGreaterThan(25)
    await t.stop()
  })

  it('only the last that waits is called, and once', async () => {
    const t = await met()
    for (let i = 0; i < ROOM; i++) t.show()
    const calls: string[] = []
    expect(t.show(() => calls.push('first'))).toBe('held')
    expect(t.show(() => calls.push('second'))).toBe('held')
    await wait(500)
    expect(calls).toEqual(['second'])
    await t.stop()
  })

  it('two receipts in three are lost, and that is no queue: every picture goes at once', async () => {
    const t = await met()
    const link = [...(t.client as unknown as { links: Map<string, { fast: { send: (b: Uint8Array) => void } }> }).links.values()][0]
    const send = link.fast.send.bind(link.fast)
    let n = 0
    link.fast.send = (b) => (b.length > 1 && n++ % 3 ? undefined : send(b))
    for (let i = 0; i < 200; i++) {
      expect(t.show(), `picture ${i}`).toBe(true)
      await wait(100)
    }
    await t.stop()
  })

  it('what the browser has not sent yet is not queued behind: it calls when it has', async () => {
    const t = await met()
    const link = [...(t.host as unknown as { links: Map<string, { fast: { bufferedAmount: number; onbufferedamountlow: (e: unknown) => void } }> }).links.values()][0]
    link.fast.bufferedAmount = 900
    let calls = 0
    expect(t.show(() => calls++)).toBe('held')
    await wait(1000)
    expect(calls).toBe(0)
    link.fast.bufferedAmount = 0
    link.fast.onbufferedamountlow({})
    expect(calls).toBe(1)
    link.fast.onbufferedamountlow({})
    expect(calls).toBe(1)
    expect(t.show()).toBe(true)
    await t.stop()
  })

  it('a friend whose phone is older sends no receipts, and gets everything', async () => {
    const t = await far()
    ;(t.client as unknown as { receipt: () => void }).receipt = () => {}
    for (let i = 0; i < 100; i++) {
      expect(t.show()).toBe(true)
      await wait(100)
    }
    expect(t.shown()).toBe(100)
    await t.stop()
  })

  it('and a host whose phone is older makes nothing of a receipt', async () => {
    const t = await met()
    // What it gets is no message that anybody knows: a zero, and then a picture's name.
    const said: number[][] = []
    const { fast } = [...(t.client as unknown as { links: Map<string, { fast: { send: (b: Uint8Array) => void } }> }).links.values()][0]
    const send = fast.send.bind(fast)
    fast.send = (b) => (said.push([...b]), send(b))
    t.show()
    await wait(200)
    expect(said.filter((b) => b.length > 1)).toEqual([[0, ...picture(2).subarray(0, 8)]])
    await t.stop()
  })

  it('the line dies while one is held: the next goes over the relay, and asks nothing of the dead line', async () => {
    const t = await met()
    for (let i = 0; i < ROOM; i++) t.show()
    let calls = 0
    expect(t.show(() => calls++)).toBe('held')
    t.net.kill()
    await wait(5)
    expect(t.host.pathOf(t.guest)).toBe('relay')
    expect(t.show(() => calls++)).toBe(false)
    await wait(500)
    expect(calls).toBe(0)
    await t.stop()
  })

  it('each new link starts with a clean sheet', async () => {
    const t = await met()
    for (let i = 0; i < ROOM; i++) t.show()
    t.net.kill()
    for (let ms = 0; ms < 20_000 && t.host.pathOf(t.guest) !== 'p2p'; ms += 100) await wait(100)
    expect(t.host.pathOf(t.guest)).toBe('p2p')
    for (let i = 0; i < 3 * ROOM; i++) expect(t.show()).toBe(true)
    await t.stop()
  })
})

describe('the reliable lane on a thin direct link', () => {
  const quiet: RtcOptions = { iceTimeoutMs: 1000, silenceMs: 60_000, heartbeatMs: 10_000 }

  /** Whoever has news for the guest: as much as there is room for, then whenever called. */
  const teller = (t: Awaited<ReturnType<typeof setup>>, bytes: number, count: number) => {
    const guest = t.guest()
    const went: number[] = []
    let calls = 0
    const t0 = Date.now()
    const tell = (): void => {
      calls++
      while (went.length < count && t.host.hasRoom(guest, tell)) {
        void t.host.sendPacket(guest, new Uint8Array(bytes).fill(went.length + 1))
        went.push(Date.now() - t0)
      }
    }
    tell()
    return { went, tell, calls: () => calls }
  }

  it('takes about two packets, and calls for the next when they are out', async () => {
    const t = await setup({ host: quiet, client: quiet })
    await wait(10)
    t.net.up.kbit = 80 // ten bytes a millisecond
    const { went, tell, calls } = teller(t, 1000, 4)
    expect(went).toEqual([0, 0, 0])
    tell() // asking twice is no reason to be called twice
    await wait(100)
    expect(went).toHaveLength(3)
    await wait(20)
    expect(went).toHaveLength(4)
    expect(calls()).toBe(3)
    await wait(500)
    expect(dataOf(t.clientEvents).map((d) => d.bytes[0])).toEqual([1, 2, 3, 4])
    expect(t.host.hasRoom(t.guest(), () => {})).toBe(true)
    await t.stop()
  })

  it('whoever waits when the line dies is called, and goes by the relay', async () => {
    const t = await setup({ host: quiet, client: quiet })
    await wait(10)
    t.net.up.kbit = 1
    const { went } = teller(t, CTL_FULL + 1, 3)
    expect(went).toHaveLength(1)
    const post: string[] = []
    const { relay } = t.host as unknown as { relay: Transport }
    const send = relay.sendPacket.bind(relay)
    relay.sendPacket = (to, bytes) => {
      post.push(bytes.length > CTL_FULL ? 'news' : new TextDecoder().decode(bytes.subarray(1)))
      return send(to, bytes)
    }
    t.net.kill()
    await wait(20)
    expect(went).toHaveLength(3)
    await wait(200)
    expect(dataOf(t.clientEvents).map((d) => d.bytes[0])).toEqual([2, 3])
    // Or what is still on its way over the old line could come in behind it.
    expect(post.slice(0, 3)).toEqual([expect.stringContaining('relay'), 'news', 'news'])
    await t.stop()
  })

  it('on the relay, and for somebody nobody knows, there is always room', async () => {
    const t = await setup({ host: { ...quiet, p2p: false }, client: quiet })
    await wait(10)
    expect(t.host.pathOf(t.guest())).toBe('relay')
    expect(teller(t, 5000, 9).went).toHaveLength(9)
    expect(t.host.hasRoom('nobody', () => {})).toBe(true)
    await t.stop()
  })
})
