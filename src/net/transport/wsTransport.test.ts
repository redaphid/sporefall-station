import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TransportEvent } from '../types'
import { CLOSED, Hub } from './testRelay'
import { HOST_AWAY_MS, MURMUR_MS, ROOM_SHUT_MS, type WsLike, WsTransport } from './wsTransport'
import { CLOSE_BACK_SOON } from './wsWire'

/** Let all queued microtasks drain (open handshakes, control fan-out, delivery). */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

const collect = (t: WsTransport): TransportEvent[] => {
  const events: TransportEvent[] = []
  t.on((e) => events.push(e))
  return events
}

describe('WsTransport over the relay planner', () => {
  it('client-then-host: both sides see the connection and packets flow both ways', async () => {
    const hub = new Hub()
    const client = new WsTransport('client', 'room', 'ws://x/ws', hub.connect)
    const host = new WsTransport('host', 'room', 'ws://x/ws', hub.connect)
    const cEvents = collect(client)
    const hEvents = collect(host)

    await client.start()
    await flush()
    // A first-time joiner waits for the host: 'nohost' is not a departure.
    expect(cEvents).toEqual([])

    await host.start()
    await flush()

    // Both learn of each other.
    expect(cEvents).toContainEqual({ type: 'peerConnected', peer: 'host' })
    const joined = hEvents.find((e) => e.type === 'peerConnected')
    if (joined?.type !== 'peerConnected') throw new Error('host never saw the client connect')
    const clientPeerId = joined.peer
    expect(host.peers()).toEqual([clientPeerId])
    expect(client.peers()).toEqual(['host'])

    // client -> host
    await client.sendPacket('host', new Uint8Array([10, 20, 30]))
    await flush()
    const gotByHost = hEvents.find((e) => e.type === 'data')
    expect(gotByHost).toMatchObject({ type: 'data', peer: clientPeerId })
    expect(gotByHost?.type === 'data' && [...gotByHost.bytes]).toEqual([10, 20, 30])

    // host -> client
    await host.sendPacket(clientPeerId, new Uint8Array([1, 2]))
    await flush()
    const gotByClient = cEvents.find((e) => e.type === 'data')
    expect(gotByClient?.type === 'data' && [...gotByClient.bytes]).toEqual([1, 2])
  })

  it('host-then-client also connects', async () => {
    const hub = new Hub()
    const host = new WsTransport('host', 'r', 'ws://x/ws', hub.connect)
    const client = new WsTransport('client', 'r', 'ws://x/ws', hub.connect)
    const hEvents = collect(host)
    const cEvents = collect(client)
    await host.start()
    await client.start()
    await flush()
    expect(cEvents).toContainEqual({ type: 'peerConnected', peer: 'host' })
    expect(hEvents.some((e) => e.type === 'peerConnected')).toBe(true)
  })

  it('two clients are addressed independently — no cross-talk', async () => {
    const hub = new Hub()
    const host = new WsTransport('host', 'r', 'ws://x/ws', hub.connect)
    const a = new WsTransport('client', 'r', 'ws://x/ws', hub.connect)
    const b = new WsTransport('client', 'r', 'ws://x/ws', hub.connect)
    const hEvents = collect(host)
    const aEvents = collect(a)
    const bEvents = collect(b)
    await host.start()
    await a.start()
    await b.start()
    await flush()

    const ids = host.peers()
    expect(ids).toHaveLength(2)

    // Host sends only to the first client id.
    await host.sendPacket(ids[0], new Uint8Array([7]))
    await flush()
    const forA = aEvents.filter((e) => e.type === 'data').length
    const forB = bEvents.filter((e) => e.type === 'data').length
    // Exactly one of the two clients received it; the other got nothing.
    expect(forA + forB).toBe(1)

    // A client's packet reaches the host tagged with THAT client's id only.
    await a.sendPacket('host', new Uint8Array([9]))
    await flush()
    const fromClients = hEvents.filter((e) => e.type === 'data')
    expect(fromClients).toHaveLength(1)
    void ids
    void bEvents
  })

  it('a client dropping notifies the host with a remote reason', async () => {
    const hub = new Hub()
    const host = new WsTransport('host', 'r', 'ws://x/ws', hub.connect)
    const client = new WsTransport('client', 'r', 'ws://x/ws', hub.connect)
    const hEvents = collect(host)
    await host.start()
    await client.start()
    await flush()
    const peerId = host.peers()[0]

    await client.stop()
    await flush()
    expect(hEvents).toContainEqual({ type: 'peerDisconnected', peer: peerId, reason: 'remote' })
    expect(host.peers()).toEqual([])
  })

  it('the host dropping tells each client the host LEFT, not a link error', async () => {
    const hub = new Hub()
    const host = new WsTransport('host', 'r', 'ws://x/ws', hub.connect)
    const client = new WsTransport('client', 'r', 'ws://x/ws', hub.connect)
    const cEvents = collect(client)
    await host.start()
    await client.start()
    await flush()

    await host.stop()
    await flush()
    expect(cEvents).toContainEqual({ type: 'peerDisconnected', peer: 'host', reason: 'left' })
    expect(client.peers()).toEqual([])
  })

  it("the client's own socket dying is an error drop, never 'left'", async () => {
    const hub = new Hub()
    const sockets: WsLike[] = []
    const connect = (url: string): WsLike => {
      const s = hub.connect(url)
      sockets.push(s)
      return s
    }
    const host = new WsTransport('host', 'r', 'ws://x/ws', hub.connect)
    const client = new WsTransport('client', 'r', 'ws://x/ws', connect)
    const cEvents = collect(client)
    await host.start()
    await client.start()
    await flush()

    sockets[0].close(1006)
    await flush()
    expect(cEvents.filter((e) => e.type === 'peerDisconnected')).toEqual([
      { type: 'peerDisconnected', peer: 'host', reason: 'error' },
    ])
  })

  it("a replaced socket's late close cannot tear down the link that replaced it", async () => {
    const hub = new Hub()
    const sockets: WsLike[] = []
    const connect = (url: string): WsLike => {
      const s = hub.connect(url)
      sockets.push(s)
      return s
    }
    const host = new WsTransport('host', 'r', 'ws://x/ws', hub.connect)
    const client = new WsTransport('client', 'r', 'ws://x/ws', connect)
    const hEvents = collect(host)
    await host.start()
    await client.start()
    await flush()

    // A browser fires `close` some time after close() is called; by then the
    // reconnect has opened its successor.
    const old = sockets[0] as WsLike & { readyState: number }
    const lateClose: { fire?: () => void } = {}
    old.close = () => {
      old.readyState = CLOSED
      hub.onClose(old as never)
      lateClose.fire = () => old.onclose?.({ code: 1000 })
    }
    await client.reconnect()
    await flush()
    lateClose.fire!()
    await flush()

    expect(client.peers()).toEqual(['host'])
    await client.sendPacket('host', new Uint8Array([7, 7]))
    await flush()
    expect(hEvents.filter((e) => e.type === 'data').map((e) => (e.type === 'data' ? [...e.bytes] : []))).toEqual([[7, 7]])
  })

  it("a host's drop makes the relay hang up on that client, and only that client", async () => {
    const hub = new Hub()
    const host = new WsTransport('host', 'r', 'ws://x/ws', hub.connect)
    const refused = new WsTransport('client', 'r', 'ws://x/ws', hub.connect)
    const kept = new WsTransport('client', 'r', 'ws://x/ws', hub.connect)
    const refusedEvents = collect(refused)
    await host.start()
    await refused.start()
    await kept.start()
    await flush()
    const [refusedId] = host.peers()

    await host.drop(refusedId)
    await flush()
    expect(refusedEvents).toContainEqual({ type: 'peerDisconnected', peer: 'host', reason: 'remote' })
    expect(refused.peers()).toEqual([])
    expect(kept.peers()).toEqual(['host'])
    expect(host.peers()).toHaveLength(1)
  })

  it('a client transport cannot drop anyone', async () => {
    const hub = new Hub()
    const host = new WsTransport('host', 'r', 'ws://x/ws', hub.connect)
    const a = new WsTransport('client', 'r', 'ws://x/ws', hub.connect)
    const b = new WsTransport('client', 'r', 'ws://x/ws', hub.connect)
    await host.start()
    await a.start()
    await b.start()
    await flush()
    for (const id of host.peers()) await a.drop(id)
    await flush()
    expect(host.peers()).toHaveLength(2)
  })

  it("a client that comes back to a room its host has left hears it as 'left' at once", async () => {
    const hub = new Hub()
    const host = new WsTransport('host', 'r', 'ws://x/ws', hub.connect)
    const client = new WsTransport('client', 'r', 'ws://x/ws', hub.connect)
    const cEvents = collect(client)
    await host.start()
    await client.start()
    await flush()
    await host.stop()
    await flush()
    cEvents.length = 0

    await client.reconnect()
    await flush()
    expect(cEvents).toEqual([{ type: 'peerDisconnected', peer: 'host', reason: 'left' }])
  })

  it('sendPacket rejects before the socket is open', async () => {
    const hub = new Hub()
    const client = new WsTransport('client', 'r', 'ws://x/ws', hub.connect)
    await expect(client.sendPacket('host', new Uint8Array([1]))).rejects.toThrow(/not open/)
  })

  it('sendPacket rejects for a peer that is not connected', async () => {
    const hub = new Hub()
    const client = new WsTransport('client', 'r', 'ws://x/ws', hub.connect)
    await client.start()
    await flush()
    // Connected to the relay, but no host has joined → 'host' peer not present.
    await expect(client.sendPacket('host', new Uint8Array([1]))).rejects.toThrow(/not connected/)
  })

  it('a host transport refuses reconnect()', async () => {
    const hub = new Hub()
    const host = new WsTransport('host', 'r', 'ws://x/ws', hub.connect)
    await host.start()
    await flush()
    await expect(host.reconnect()).rejects.toThrow(/by themselves/)
  })

  it('client reconnect re-establishes the link (host sees the peer churn)', async () => {
    const hub = new Hub()
    const host = new WsTransport('host', 'r', 'ws://x/ws', hub.connect)
    const client = new WsTransport('client', 'r', 'ws://x/ws', hub.connect)
    const hEvents = collect(host)
    const cEvents = collect(client)
    await host.start()
    await client.start()
    await flush()

    await client.reconnect()
    await flush()

    // Client re-attached to the host.
    const clientConnects = cEvents.filter((e) => e.type === 'peerConnected').length
    expect(clientConnects).toBe(2)
    // Host saw the old peer leave and a new one join.
    expect(hEvents.some((e) => e.type === 'peerDisconnected')).toBe(true)
    expect(hEvents.filter((e) => e.type === 'peerConnected').length).toBe(2)
    expect(host.peers()).toHaveLength(1)
  })
})

describe('a line that breaks', () => {
  // Odile hosts from the ferry, where the network comes and goes. Tam is one of the guests.
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  const line = (role: 'host' | 'client', hub: Hub) => {
    const t = new WsTransport(role, 'r', 'ws://x/ws', hub.connect)
    return Object.assign(t, { heard: collect(t) })
  }
  const lost = (t: { heard: TransportEvent[] }) => t.heard.flatMap((e) => (e.type === 'peerDisconnected' ? [e.reason] : []))
  const met = (t: { heard: TransportEvent[] }) => t.heard.flatMap((e) => (e.type === 'peerConnected' ? [e.peer] : []))
  const ferry = async (hub = new Hub()) => {
    const odile = line('host', hub)
    const tam = line('client', hub)
    await odile.start()
    await tam.start()
    await wait(1)
    return { hub, odile, tam }
  }

  it('an empty lobby gets its room back without anybody asking', async () => {
    const hub = new Hub()
    const odile = line('host', hub)
    await odile.start()
    await wait(60_000)
    hub.breakLines('host')
    expect(hub.count('host')).toBe(0)
    await wait(300)
    expect(hub.count('host')).toBe(1)
    const tam = line('client', hub)
    await tam.start()
    await wait(1)
    expect(met(tam)).toEqual(['host'])
    expect(met(odile)).toHaveLength(1)
  })

  it('a host dials for as long as it hosts, never far apart, and not once longer', async () => {
    const { hub, odile } = await ferry()
    hub.down = true
    hub.breakLines('host')
    const before = hub.dials.length
    await wait(120_000)
    const tries = hub.dials.length - before
    expect(tries).toBeGreaterThan(20)
    expect(tries).toBeLessThan(35)
    hub.down = false
    await wait(5_000)
    expect(hub.count('host')).toBe(1)

    hub.down = true
    hub.breakLines('host')
    await wait(3_000)
    await odile.stop()
    const last = hub.dials.length
    hub.down = false
    await wait(120_000)
    expect(hub.dials).toHaveLength(last)
    expect(hub.count('host')).toBe(0)
  })

  it('a host is told that the code opens nothing when that lasts, and again when it does; a blink is not worth a word', async () => {
    const { hub, odile, tam } = await ferry()
    const word = (t: { heard: TransportEvent[] }) => t.heard.flatMap((e) => (e.type === 'room' ? [e.open] : []))
    for (let i = 0; i < 5; i++) {
      hub.breakLines('host')
      await wait(1_900)
    }
    expect(word(odile)).toEqual([])
    hub.down = true
    hub.breakLines('host')
    await wait(ROOM_SHUT_MS - 1)
    expect(word(odile)).toEqual([])
    await wait(1)
    expect(word(odile)).toEqual([false])
    await wait(60_000)
    expect(word(odile)).toEqual([false])
    hub.down = false
    await wait(5_000)
    expect(word(odile)).toEqual([false, true])
    hub.breakLines('host')
    await odile.stop() // nobody is told anything about a room that has closed
    await wait(10_000)
    expect(word(odile)).toEqual([false, true])
    expect(word(tam)).toEqual([])
  })

  it('a dial into nowhere is hung up and tried again', async () => {
    const hub = new Hub()
    let nowhere = false
    const calls: { closed: boolean }[] = []
    const odile = new WsTransport('host', 'r', 'ws://x/ws', (url) => {
      if (!nowhere) return hub.connect(url)
      const call = { closed: false }
      calls.push(call)
      const s: WsLike = {
        binaryType: '',
        readyState: 0,
        send: () => {},
        close: () => {
          call.closed = true
          queueMicrotask(() => s.onclose?.({ code: 1006 }))
        },
        onopen: null,
        onmessage: null,
        onclose: null,
        onerror: null,
      }
      return s
    })
    await odile.start()
    nowhere = true
    hub.breakLines('host')
    await wait(25_000)
    expect(calls.length).toBeGreaterThanOrEqual(2)
    expect(calls.slice(0, -1).every((c) => c.closed)).toBe(true)
    nowhere = false
    await wait(15_000)
    expect(hub.count('host')).toBe(1)
  })

  it('a relay that still counts the old line gives the room back to its host, and to nobody else', async () => {
    const { hub, odile, tam } = await ferry()
    hub.breakLines('host', { unseen: true })
    expect(hub.count('host')).toBe(1) // on paper
    const stranger = line('host', hub)
    await expect(stranger.start()).rejects.toThrow(/can't reach/)
    await wait(300)
    expect(hub.count('host')).toBe(1)
    expect(lost(tam)).toEqual(['away'])
    expect(met(tam)).toEqual(['host', 'host'])
    const got: number[][] = []
    tam.on((e) => e.type === 'data' && got.push([...e.bytes]))
    await odile.sendPacket(odile.peers()[0], new Uint8Array([4, 2]))
    await wait(1)
    expect(got).toEqual([[4, 2]])
  })

  it('a host who broke off is away, not gone, and is the same host when back', async () => {
    const { hub, odile, tam } = await ferry()
    const [id] = odile.peers()
    hub.breakLines('host')
    await wait(1)
    expect(lost(tam)).toEqual(['away'])
    expect(tam.peers()).toEqual([])
    await wait(300)
    expect(met(tam)).toEqual(['host', 'host'])
    expect(odile.peers()).toEqual([id])
    await wait(HOST_AWAY_MS * 2)
    expect(lost(tam)).toEqual(['away'])
  })

  it('a host who never comes back has left, a minute on, and is said to have once', async () => {
    const { hub, odile, tam } = await ferry()
    void odile.stop() // a phone switched off: nobody will dial, and no goodbye went out
    hub.restart()
    await tam.reconnect()
    await wait(HOST_AWAY_MS - 1_000)
    expect(lost(tam)).not.toContain('left')
    await wait(2_000)
    expect(lost(tam).filter((r) => r === 'left')).toHaveLength(1)
    await wait(HOST_AWAY_MS * 3)
    expect(lost(tam).filter((r) => r === 'left')).toHaveLength(1)
  })

  it('a guest whose own line comes and goes does not wait for the host any longer than that', async () => {
    const { hub, odile, tam } = await ferry()
    void odile.stop()
    hub.restart()
    for (let t = 0; t < HOST_AWAY_MS + 5_000; t += 5_000) {
      await tam.reconnect()
      await wait(4_000)
      hub.breakLines('client')
      await wait(1_000)
    }
    expect(lost(tam)).toContain('left')
  })

  it('while the host is away, asking again does not hang up a line that is well', async () => {
    const { hub, tam } = await ferry()
    hub.down = true // the host cannot get back in yet
    hub.breakLines('host')
    await wait(1)
    const before = hub.dials.filter((d) => d.includes('role=client')).length
    for (let i = 0; i < 5; i++) {
      await tam.reconnect()
      await wait(2_000)
    }
    expect(hub.dials.filter((d) => d.includes('role=client'))).toHaveLength(before)
    hub.down = false
    await wait(5_000)
    expect(met(tam)).toEqual(['host', 'host'])
  })

  it('a door closed behind them is a goodbye, also for a guest who was out at the time', async () => {
    const { hub, odile, tam } = await ferry()
    hub.breakLines('client')
    await odile.stop()
    await wait(2_000)
    await tam.reconnect()
    await wait(1)
    expect(lost(tam)).toEqual(['error', 'left'])
  })

  it('an older relay cannot say so, and then it takes the minute', async () => {
    const { hub, odile, tam } = await ferry(new Hub(0, true))
    hub.breakLines('client')
    await odile.stop()
    await wait(2_000)
    await tam.reconnect()
    await wait(1)
    expect(lost(tam)).toEqual(['error', 'away'])
    await wait(HOST_AWAY_MS)
    expect(lost(tam)).toEqual(['error', 'away', 'left'])
  })

  it('the room takes in its host again on an older relay too, once that has seen the old line go', async () => {
    const { hub, odile, tam } = await ferry(new Hub(0, true))
    hub.breakLines('host')
    await wait(300)
    expect(hub.count('host')).toBe(1)
    expect(met(tam)).toEqual(['host', 'host'])
    expect(odile.peers()).toHaveLength(1)
  })

  it('a guest keeps its name from line to line, unless it comes as somebody else', async () => {
    const { odile, tam } = await ferry()
    const [id] = odile.peers()
    await tam.reconnect()
    await wait(1)
    expect(odile.peers()).toEqual([id])
    await tam.reconnect(true)
    await wait(1)
    // Whoever Tam was is gone for good, and nobody keeps a direct link warm for them.
    expect(lost(odile)).toEqual(['error', 'remote'])
    expect(odile.peers()).toHaveLength(1)
    expect(odile.peers()).not.toEqual([id])
  })

  it('a page that steps out and comes back under its name: the guest waits, and is met again', async () => {
    const { hub, odile, tam } = await ferry()
    const name = new URL(hub.dials[0]!).searchParams.get('caller')!
    odile.stepOut()
    await wait(30_000)
    expect(lost(tam)).toEqual(['away'])
    expect(hub.dials.filter((d) => d.includes('role=host'))).toHaveLength(1) // that page is gone and dials no more
    const back = new WsTransport('host', 'r', 'ws://x/ws', hub.connect, name)
    await back.start()
    await wait(1)
    expect(new URL(hub.dials.at(-1)!).searchParams.get('caller')).toBe(name)
    expect(met(tam)).toEqual(['host', 'host'])
    expect(back.peers()).toHaveLength(1)
    await back.stop()
  })

  it('no two callers share a name', async () => {
    const hub = new Hub()
    for (let i = 0; i < 8; i++) await line('client', hub).start()
    expect(new Set(hub.dials.map((d) => new URL(d).searchParams.get('caller'))).size).toBe(8)
    expect(hub.count('client')).toBe(8)
  })

  it('a line that says nothing back is left for a new one, and that is no goodbye', async () => {
    const { hub, odile, tam } = await ferry()
    await wait(MURMUR_MS * 2)
    hub.deaf = true
    await wait(MURMUR_MS * 3 - 1_000)
    hub.deaf = false
    await wait(MURMUR_MS + 1_000)
    expect(hub.dials.filter((d) => d.includes('role=host')).length).toBeGreaterThan(1)
    expect(hub.count('host')).toBe(1)
    // Tam's own line was as dead as the host's. Somebody has to ask for a guest's.
    expect(lost(tam)).not.toContain('left')
    await tam.reconnect()
    await wait(1)
    expect(tam.peers()).toEqual(['host'])
    expect(odile.peers()).toHaveLength(1)
  })

  it('a phone in a pocket did not hear the answers, which is not to say that there were none', async () => {
    const { hub, odile, tam } = await ferry()
    await wait(MURMUR_MS * 2)
    // Every few minutes the phone wakes for as long as one timer takes. The answer to
    // that murmur is still in the post when it nods off again.
    const post = vi.spyOn(hub as unknown as { deliver: () => void }, 'deliver').mockImplementation(() => {})
    for (let nap = 0; nap < 12; nap++) {
      vi.setSystemTime(Date.now() + 7 * 60_000)
      await wait(MURMUR_MS)
    }
    post.mockRestore()
    await wait(MURMUR_MS * 2)
    expect(hub.dials).toHaveLength(2)
    expect([...lost(odile), ...lost(tam)]).toEqual([])
  })

  // Tam drops off on the ferry, phone in hand. A phone that wakes hears its alarms
  // before it opens its post, and in the post lies "the host is back".
  describe('a guest who slept through the host coming back', () => {
    const doze = async (hub: Hub) => {
      const post: (() => void)[] = []
      type Post = { deliver: (to: { url: string }, data: unknown) => void }
      const bring = (hub as unknown as Post).deliver.bind(hub)
      const spy = vi.spyOn(hub as unknown as Post, 'deliver').mockImplementation((to, data) => void (to.url.includes('role=client') ? post.push(() => bring(to, data)) : bring(to, data)))
      return async () => {
        spy.mockRestore()
        for (const letter of post.splice(0)) letter()
        await wait(1)
      }
    }

    // On a page that merely idles the murmurs go on, and their echoes lie in the post too:
    // before "the host is back", or behind it.
    it.each([1_000, 26_000, 51_000])('is not told that they left: the host was back after %i ms', async (gone) => {
      const { hub, tam } = await ferry()
      await wait(MURMUR_MS * 2)
      hub.down = 'host'
      hub.breakLines('host')
      await wait(1)
      const wake = await doze(hub)
      await wait(gone)
      hub.down = false
      await wait(HOST_AWAY_MS + 1_000 - gone)
      expect(hub.count('host')).toBe(1)
      expect(lost(tam)).toEqual(['away'])
      await wake()
      expect(lost(tam)).toEqual(['away'])
      expect(met(tam)).toEqual(['host', 'host'])
      await wait(HOST_AWAY_MS * 3)
      expect(lost(tam)).toEqual(['away'])
    })

    it('nor if the relay had gone down under all of them, and they nodded off on a line that was new', async () => {
      const { hub, odile, tam } = await ferry()
      hub.down = 'host'
      hub.restart()
      await tam.reconnect()
      await wait(1)
      expect(lost(tam)).toEqual(['error', 'away'])
      const wake = await doze(hub)
      hub.down = false
      await wait(HOST_AWAY_MS + 1_000)
      expect(odile.peers()).toHaveLength(1)
      await wake()
      expect(lost(tam)).toEqual(['error', 'away'])
      expect(tam.peers()).toEqual(['host'])
    })

    it('hears it at once if they did leave', async () => {
      const { hub, odile, tam } = await ferry()
      await wait(MURMUR_MS * 2)
      hub.down = 'host'
      hub.breakLines('host')
      await wait(1)
      const wake = await doze(hub)
      await wait(HOST_AWAY_MS + 1_000)
      expect(lost(tam)).toEqual(['away'])
      await wake()
      expect(lost(tam)).toEqual(['away', 'left'])
      await wait(HOST_AWAY_MS * 3)
      expect(lost(tam)).toEqual(['away', 'left'])
      void odile.stop()
    })

    it('whose own line went meanwhile knows only that, and asks again', async () => {
      const { hub, tam } = await ferry()
      await wait(MURMUR_MS * 2)
      hub.breakLines('host')
      await wait(1)
      const wake = await doze(hub)
      await wait(HOST_AWAY_MS + 1_000)
      hub.breakLines('client')
      expect(lost(tam)).toEqual(['away', 'error'])
      await tam.reconnect()
      await wake()
      expect(lost(tam)).toEqual(['away', 'error'])
      expect(tam.peers()).toEqual(['host'])
    })

    it('who hangs up while asking hears no more of it', async () => {
      const { hub, tam } = await ferry()
      await wait(MURMUR_MS * 2)
      hub.down = 'host'
      hub.breakLines('host')
      await wait(1)
      const wake = await doze(hub)
      await wait(HOST_AWAY_MS + 1_000)
      await tam.stop()
      await wake()
      await wait(HOST_AWAY_MS * 3)
      expect(lost(tam)).toEqual(['away'])
    })
  })

  it('a relay too busy to murmur, but talking, is there', async () => {
    const hub = new Hub()
    let odileHears: ((data: unknown) => void) | undefined
    const odile = new WsTransport('host', 'r', 'ws://x/ws', (url) => {
      const s = hub.connect(url)
      odileHears = (data) => s.onmessage?.({ data })
      return s
    })
    await odile.start()
    await wait(MURMUR_MS)
    hub.deaf = true
    for (let i = 0; i < 100; i++) {
      await wait(MURMUR_MS / 2)
      odileHears!('{"t":"some future word"}')
    }
    expect(hub.dials).toHaveLength(1)
  })

  it('what a line is known by to the relay is known to nobody else', async () => {
    const { hub, odile, tam } = await ferry()
    const names = hub.dials.map((d) => new URL(d).searchParams.get('caller')!)
    for (const name of names) expect(name).toMatch(/^[0-9a-f]{32}$/)
    const seen = JSON.stringify([odile.heard, tam.heard, odile.peers(), tam.peers()])
    for (const name of names) expect(seen).not.toContain(name)
  })

  it('a copied tab hosts nothing: the room stays with the page that opened it', async () => {
    const { hub, odile, tam } = await ferry()
    const copy = line('host', hub)
    for (let i = 0; i < 5; i++) await expect(copy.start()).rejects.toThrow(/can't reach/)
    hub.breakLines('host', { unseen: true })
    await expect(copy.start()).rejects.toThrow(/can't reach/)
    await wait(300)
    await expect(copy.start()).rejects.toThrow(/can't reach/)
    await wait(10_000)
    expect(hub.count('host')).toBe(1)
    expect(odile.peers()).toHaveLength(1)
    expect(tam.peers()).toEqual(['host'])
  })

  it('host and guest dial again in the same second, in every order', async () => {
    for (const [first, second] of [['host', 'client'], ['client', 'host']] as const)
      for (const gap of [0, 1, 40, 249, 250, 251, 600])
        for (const unseen of [false, true]) {
          const { hub, odile, tam } = await ferry(new Hub(40))
          await wait(200)
          const [id] = odile.peers()
          hub.breakLines(first, { unseen })
          await wait(gap)
          hub.breakLines(second, { unseen })
          await wait(250)
          await tam.reconnect()
          await wait(3_000)
          const tale = `${first} first, ${gap} ms, unseen ${unseen}`
          expect(odile.peers(), tale).toEqual([id])
          expect(tam.peers(), tale).toEqual(['host'])
          expect(lost(tam), tale).not.toContain('left')
          expect([hub.count('host'), hub.count('client')], tale).toEqual([1, 1])
        }
  })

  it('an older relay never murmurs back, and is not left for that', async () => {
    const { hub, odile, tam } = await ferry(new Hub(0, true))
    await wait(MURMUR_MS * 40)
    expect(hub.dials).toHaveLength(2)
    expect(lost(odile)).toEqual([])
    expect(lost(tam)).toEqual([])
  })

  it('murmurs often enough for a road that cuts a line after five silent minutes', async () => {
    const hub = new Hub()
    const said: number[] = []
    const odile = new WsTransport('host', 'r', 'ws://x/ws', (url) => {
      const s = hub.connect(url)
      const send = s.send.bind(s)
      s.send = (d) => (said.push(Date.now()), send(d))
      return s
    })
    const from = Date.now()
    await odile.start()
    await wait(20 * 60_000)
    const gaps = [from, ...said].map((t, i, all) => (all[i + 1] ?? Date.now()) - t)
    expect(Math.max(...gaps)).toBeLessThanOrEqual(60_000)
    await odile.stop()
    const count = said.length
    await wait(5 * 60_000)
    expect(said).toHaveLength(count)
  })

  it('hangs up a dead line with the word that says so', async () => {
    const hub = new Hub()
    const codes: (number | undefined)[] = []
    const odile = new WsTransport('host', 'r', 'ws://x/ws', (url) => {
      const s = hub.connect(url)
      const close = s.close.bind(s)
      s.close = (code, why) => (codes.push(code), close(code, why))
      return s
    })
    await odile.start()
    await wait(MURMUR_MS * 2)
    hub.deaf = true
    await wait(MURMUR_MS * 4)
    expect(codes).toContain(CLOSE_BACK_SOON)
  })
})

describe('resolveWsBaseUrl', () => {
  const SITE = 'https://sporefall.hypnodroid.com'
  it('prefers a ?ws= override, even inside the native shell', async () => {
    const { resolveWsBaseUrl } = await import('./wsTransport')
    expect(resolveWsBaseUrl('?ws=wss://relay.example/ws', 'https://localhost', SITE)).toBe('wss://relay.example/ws')
  })
  it('derives same-origin wss/ws from the page origin', async () => {
    const { resolveWsBaseUrl } = await import('./wsTransport')
    expect(resolveWsBaseUrl('', 'https://game.example', SITE)).toBe('wss://game.example/ws')
    expect(resolveWsBaseUrl('', 'http://localhost:8787', SITE)).toBe('ws://localhost:8787/ws')
  })
  it.each(['https://localhost', 'http://localhost', 'capacitor://localhost', 'null', ''])(
    'dials the deployed relay from the native shell origin %j, not the APK itself',
    async (origin) => {
      const { resolveWsBaseUrl } = await import('./wsTransport')
      expect(resolveWsBaseUrl('', origin, SITE)).toBe('wss://sporefall.hypnodroid.com/ws')
    },
  )
})
