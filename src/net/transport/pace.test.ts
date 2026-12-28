import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SendQueue } from '../channel/sendQueue'
import { StreamReader } from '../framing/chunkedStream'
import { ASK_MS, EARLY_MS, LATE_MS, NO_ECHO_MS, Pace, ROOM } from './pace'
import type { Transport } from '../types'
import { RtcTransport } from './rtcTransport'
import { Hub } from './testRelay'
import { MURMUR_MS, WsTransport } from './wsTransport'

// Odile hosts from a boat. The boat has one bar, and three friends ashore.

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
})
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)

const ROUND_MS = 100
const NEWS = 1
const PICTURE = 2

interface Seen {
  at: number
  madeAt: number
}

/** A host with a queue for each friend, as netHost has, and friends who write down when
 * each picture came and how old it was. */
const aboard = async ({ friends = 3, bytes = 1040, hub = new Hub(), rtc = false } = {}) => {
  const line = new WsTransport('host', 'BOAT', 'ws://relay/ws', hub.connect)
  // No direct line to be had here, as on a hotel's wifi: everybody stays on the relay.
  const outer = (inner: WsTransport): Transport => (rtc ? new RtcTransport(inner) : inner)
  const host = outer(line)
  const queues: SendQueue[] = []
  const lost: unknown[] = []
  host.on((e) => {
    if (e.type === 'peerConnected') queues.push(new SendQueue(host, e.peer, (err) => lost.push(err)))
  })
  const start = performance.now()
  void host.start()
  await wait(1000)
  const ashore = Array.from({ length: friends }, () => {
    const pictures: Seen[] = []
    const news: Seen[] = []
    const friend = outer(new WsTransport('client', 'BOAT', 'ws://relay/ws', hub.connect))
    const reader = new StreamReader()
    friend.on((e) => {
      if (e.type !== 'data') return
      reader.push(e.bytes, (m) => {
        const madeAt = new DataView(m.buffer, m.byteOffset).getFloat64(1)
        ;(m[0] === NEWS ? news : pictures).push({ at: performance.now(), madeAt })
      })
    })
    void friend.start()
    return { pictures, news }
  })
  await wait(1000)
  expect(queues).toHaveLength(friends)
  const word = (kind: number, size: number): Uint8Array => {
    const m = new Uint8Array(size)
    m[0] = kind
    new DataView(m.buffer).setFloat64(1, performance.now())
    return m
  }
  const show = (): void => queues.forEach((q) => q.queueSnapshot(word(PICTURE, bytes)))
  const tell = (): void => queues.forEach((q) => q.queueReliable(word(NEWS, 40)))
  const play = async (seconds: number, also?: () => void): Promise<void> => {
    for (let t = 0; t < seconds * 1000; t += ROUND_MS) {
      show()
      also?.()
      await wait(ROUND_MS)
    }
  }
  /** Over the last seconds: pictures a second, and the age of the oldest. */
  const lately = (seconds: number, list: (f: (typeof ashore)[number]) => Seen[] = (f) => f.pictures) =>
    ashore.map((f) => {
      const seen = list(f).filter((p) => p.at >= performance.now() - seconds * 1000)
      return { perSecond: seen.length / seconds, oldest: Math.max(...seen.map((p) => p.at - p.madeAt)) }
    })
  return { hub, line, host, queues, ashore, word, show, tell, play, lately, lost, start }
}

describe('a host whose line carries less than they have to show', () => {
  it.each([
    [50, 1.4, 1500],
    [100, 2.9, 900],
    [180, 6, 700],
    [245, 9, 600],
  ])('%i kbit/s, three friends: at least %d pictures a second, none over %i ms old', async (kbit, least, oldest) => {
    const boat = await aboard()
    boat.hub.up = { ...boat.hub.up, kbit, ms: 40, backMs: 40 }
    // The line was measured while the boat still lay in the harbour, or was it.
    await wait(MURMUR_MS)
    await boat.play(90)
    for (const seen of boat.lately(60)) {
      expect(seen.perSecond).toBeGreaterThan(least)
      expect(seen.oldest).toBeLessThan(oldest)
    }
  })

  it('all three friends get the same pictures, and none of them gets fewer', async () => {
    const boat = await aboard()
    boat.hub.up = { ...boat.hub.up, kbit: 100 }
    await boat.play(40)
    await wait(2000)
    const [a, b, c] = boat.ashore.map((f) => f.pictures.map((p) => p.madeAt))
    expect(a.length).toBeGreaterThan(80)
    expect(b).toEqual(a)
    expect(c).toEqual(a)
  })

  it('nor does a friend who hears more news than the others', async () => {
    const boat = await aboard()
    boat.hub.up = { ...boat.hub.up, kbit: 140, ms: 40, backMs: 40 }
    await boat.play(60, () => {
      for (let i = 0; i < 5; i++) boat.queues[1].queueReliable(boat.word(NEWS, 40))
    })
    const [a, b, c] = boat.lately(50)
    expect(a.perSecond).toBeGreaterThan(3)
    expect(Math.abs(b.perSecond - a.perSecond)).toBeLessThan(0.3)
    expect(Math.abs(c.perSecond - a.perSecond)).toBeLessThan(0.1)
  })

  it('every picture shown is newer than the one before it, and the last one always comes', async () => {
    const boat = await aboard()
    boat.hub.up = { ...boat.hub.up, kbit: 60 }
    await boat.play(20)
    const last = performance.now() - ROUND_MS
    await wait(5000)
    for (const { pictures } of boat.ashore) {
      const made = pictures.map((p) => p.madeAt)
      expect(made).toEqual([...new Set(made)].sort((x, y) => x - y))
      expect(made.at(-1)).toBe(last)
    }
  })

  it('news goes first, is never held back and never dropped', async () => {
    const boat = await aboard()
    boat.hub.up = { ...boat.hub.up, kbit: 100, ms: 40, backMs: 40 }
    let told = 0
    await boat.play(60, () => {
      boat.tell()
      told++
    })
    await wait(3000)
    for (const f of boat.ashore) expect(f.news).toHaveLength(told)
    // It waits behind what is already on the line. A round of pictures and a bit.
    for (const seen of boat.lately(50, (f) => f.news)) expect(seen.oldest).toBeLessThan(1000)
  })

  it('a flood of news does not freeze the pictures, nor the pictures the news', async () => {
    const boat = await aboard({ friends: 1 })
    boat.hub.up = { ...boat.hub.up, kbit: 100 }
    await boat.play(20, () => {
      for (let i = 0; i < 12; i++) boat.tell()
    })
    expect(boat.lately(10)[0].perSecond).toBeGreaterThan(2)
    expect(boat.ashore[0].news.length).toBeGreaterThan(2000)
  })

  it('the line gets better: ten a second again within seconds', async () => {
    const boat = await aboard()
    boat.hub.up = { ...boat.hub.up, kbit: 80 }
    await boat.play(20)
    boat.hub.up = { ...boat.hub.up, kbit: 5000 }
    await boat.play(3)
    await boat.play(10)
    for (const seen of boat.lately(9)) expect(seen).toEqual({ perSecond: 10, oldest: expect.closeTo(0, -2) })
  })
})

describe('a host whose line has room', () => {
  it.each([
    ['near', 5000, 20],
    ['far', 5000, 150],
    ['on the other side of the world', 5000, 300],
    ['far, and only just enough', 300, 150],
  ])('%s: every picture goes the moment it is made', async (_, kbit, ms) => {
    const hub = new Hub()
    hub.up = { ...hub.up, kbit, ms, backMs: ms }
    const boat = await aboard({ hub })
    await boat.play(30)
    await wait(1000)
    for (const f of boat.ashore) {
      expect(f.pictures).toHaveLength(300)
      for (const p of f.pictures) expect(p.at - p.madeAt).toBeLessThan(ms + ROUND_MS)
    }
  })

  it('the way grows longer in the middle of it: slower for some seconds, and then as before', async () => {
    const boat = await aboard()
    boat.hub.up = { ...boat.hub.up, kbit: 5000, ms: 250, backMs: 250 }
    await boat.play(ASK_MS / 1000 + 3)
    await boat.play(20)
    for (const seen of boat.lately(19)) expect(seen.perSecond).toBeGreaterThan(9.8)
  })

  it('somebody at home downloads, and only the echo is late: the same', async () => {
    const boat = await aboard()
    boat.hub.up = { ...boat.hub.up, kbit: 5000, ms: 20, backMs: 700 }
    await boat.play(ASK_MS / 1000 + 3)
    await boat.play(20)
    for (const seen of boat.lately(19)) expect(seen.perSecond).toBeGreaterThan(9.8)
  })
})

describe('a relay that does not echo', () => {
  it('one that never did: pictures go as they always have', async () => {
    const boat = await aboard({ hub: new Hub(0, true) })
    await boat.play(30)
    for (const f of boat.ashore) expect(f.pictures).toHaveLength(300)
  })

  it('one that stops: they stand still for a while, and then go as they always have', async () => {
    const boat = await aboard()
    await boat.play(5)
    boat.hub.old = true
    await boat.play(NO_ECHO_MS / 1000 + 1)
    await boat.play(10)
    for (const seen of boat.lately(9)) expect(seen.perSecond).toBe(10)
  })

  it('and one that starts again is listened to again', async () => {
    const boat = await aboard()
    await boat.play(2)
    boat.hub.old = true
    await boat.play(NO_ECHO_MS / 1000 + 2)
    boat.hub.old = false
    boat.hub.up = { ...boat.hub.up, kbit: 100, ms: 40, backMs: 40 }
    await boat.play(60)
    for (const seen of boat.lately(20)) expect(seen.oldest).toBeLessThan(1500)
  })
})

describe('the line breaks', () => {
  it('a new line starts clean: nothing waits for echoes of the old one', async () => {
    const boat = await aboard()
    boat.hub.up = { ...boat.hub.up, kbit: 40 }
    await boat.play(10)
    boat.hub.breakLines('host')
    boat.hub.up = { kbit: 5000, ms: 20, backMs: 20, stuckUntil: 0 }
    await wait(3000)
    const fresh = boat.queues.slice(-3)
    expect(fresh).toHaveLength(3)
    const before = boat.ashore.map((f) => f.pictures.length)
    for (let i = 0; i < 20; i++) {
      for (const q of fresh) q.queueSnapshot(new Uint8Array([PICTURE, ...new Uint8Array(1000)]))
      await wait(ROUND_MS)
    }
    await wait(500)
    expect(boat.ashore.map((f, i) => f.pictures.length - before[i])).toEqual([20, 20, 20])
  })

  it('twenty seconds of nothing, and what was made meanwhile is not all shown afterwards', async () => {
    const boat = await aboard()
    boat.hub.up = { ...boat.hub.up, kbit: 5000, ms: 20, backMs: 20 }
    await boat.play(5)
    boat.hub.up = { ...boat.hub.up, stuckUntil: performance.now() + 8000 }
    const before = boat.ashore.map((f) => f.pictures.length)
    await boat.play(8)
    await wait(200)
    for (const [i, f] of boat.ashore.entries()) expect(f.pictures.length - before[i]).toBeLessThan(6)
    await boat.play(10)
    for (const seen of boat.lately(9)) expect(seen.perSecond).toBeGreaterThan(9)
  })
})

describe('who else listens', () => {
  it('an echo is no news: nobody above the line hears of it', async () => {
    const boat = await aboard({ rtc: true })
    const heard: string[] = []
    boat.host.on((e) => heard.push(e.type))
    await boat.play(5)
    expect(heard).toEqual([])
    for (const f of boat.ashore) expect(f.pictures).toHaveLength(50)
  })

  it('a friend says nothing extra, and holds nothing back', async () => {
    const hub = new Hub()
    const boat = await aboard({ hub, friends: 1 })
    const said: unknown[] = []
    const friend = new WsTransport('client', 'BOAT', 'ws://relay/ws', (url) => {
      const sock = hub.connect(url)
      const send = sock.send.bind(sock)
      sock.send = (data) => (said.push(data), send(data))
      return sock
    })
    void friend.start()
    await wait(100)
    const q = new SendQueue(friend, 'host', () => {})
    for (let i = 0; i < 100; i++) {
      q.queueSnapshot(new Uint8Array(30))
      await wait(66)
    }
    expect(said).toHaveLength(100)
    expect(said.filter((s) => typeof s === 'string')).toEqual([])
    expect(boat.lost).toEqual([])
  })

  it('one murmur goes behind a round, however many friends it is for', async () => {
    const hub = new Hub()
    const boat = await aboard({ hub, friends: 5 })
    const said: unknown[] = []
    const { onSend } = hub
    hub.onSend = (sock, data) => (said.push(typeof data === 'string' ? data : 'picture'), onSend.call(hub, sock, data))
    boat.show()
    await wait(10)
    expect(said).toEqual(['picture', 'picture', 'picture', 'picture', 'picture', 'ping'])
  })

  it('a goodbye does not wait for a picture that nobody will look at', async () => {
    const boat = await aboard()
    boat.hub.up = { ...boat.hub.up, kbit: 20 }
    await boat.play(3)
    expect(boat.queues[0].snapshotWaiting).toBe(true)
    let out = false
    boat.queues[0].queueReliable(new Uint8Array(20))
    void boat.queues[0].flushed().then(() => (out = true))
    await wait(1)
    expect(out).toBe(true)
  })
})

describe('the rule by itself', () => {
  /** A pace, and the murmurs it has sent. */
  const rule = () => {
    const said: number[] = []
    let now = 0
    const pace = new Pace(() => said.push(now))
    const at = (t: number) => {
      now = t
      return { murmur: () => pace.murmur(t), echo: () => pace.echo(t), may: () => pace.mayGo(t) }
    }
    return { said, at }
  }
  /** The relay is 100 ms there and back. */
  const known = () => {
    const r = rule()
    r.at(0).murmur()
    r.at(100).echo()
    return r
  }

  it('knows nothing before the first echo, and lets everything go', () => {
    const { at } = rule()
    at(0).murmur()
    for (let t = 0; t < 60_000; t += 100) expect(at(t).may()).toBe(true)
  })

  it('so many rounds on their way and no more', () => {
    const { at } = known()
    for (let i = 0; i < ROOM; i++) {
      expect(at(200 + i).may()).toBe(true)
      at(200 + i).murmur()
    }
    expect(at(210).may()).toBe(false)
    at(300).echo()
    expect(at(300).may()).toBe(true)
  })

  it('and none behind one that should have been echoed by now', () => {
    const { at } = known()
    at(200).murmur()
    expect(at(200 + 100 + LATE_MS).may()).toBe(true)
    expect(at(200 + 100 + LATE_MS + 1).may()).toBe(false)
  })

  /** As many rounds as may go at once, and all their echoes after so long. */
  const fill = (at: ReturnType<typeof rule>['at'], t: number, way = 100): number => {
    let n = 0
    for (; at(t).may(); n++) at(t).murmur()
    for (let i = 0; i < n; i++) at(t + way).echo()
    return n
  }

  it('each late echo is one round fewer, down to one and never to none', () => {
    const { at } = known()
    expect(fill(at, 1000, 100 + LATE_MS)).toBe(ROOM)
    at(2000).murmur()
    at(2101 + LATE_MS).echo()
    expect(fill(at, 3000, 101 + LATE_MS)).toBe(ROOM - 1)
    expect(fill(at, 4000, 101 + LATE_MS)).toBe(1)
    expect(fill(at, 5000, 101 + LATE_MS)).toBe(1)
  })

  it('room grows only where pictures wait for it, only on a quick line, and not without end', () => {
    const { at } = known()
    fill(at, 1000, 101 + LATE_MS)
    at(2000).murmur()
    at(2100).echo()
    expect(fill(at, 2200, 101 + EARLY_MS)).toBe(1)
    expect(fill(at, 2600)).toBe(1)
    expect(fill(at, 2800)).toBe(2)
    expect(fill(at, 3000)).toBe(3)
    for (let t = 3200; t < 6000; t += 200) fill(at, t)
    expect(fill(at, 6000)).toBe(ROOM)
  })

  it('a way that has grown longer is found out: asked with nothing else on the line, and believed', () => {
    const { said, at } = known()
    at(ASK_MS).murmur()
    expect(at(ASK_MS + 600).may()).toBe(false)
    at(ASK_MS + 700).echo()
    const before = said.length
    expect(at(ASK_MS + 700).may()).toBe(false)
    expect(said).toHaveLength(before + 1)
    // Not once more for each friend who asks.
    expect(at(ASK_MS + 701).may()).toBe(false)
    expect(said).toHaveLength(before + 1)
    at(ASK_MS + 1400).echo()
    expect(at(ASK_MS + 1400).may()).toBe(false)
    at(ASK_MS + 2100).echo()
    at(ASK_MS + 2100).murmur()
    expect(at(ASK_MS + 2100 + 700 + LATE_MS).may()).toBe(true)
    expect(at(ASK_MS + 2100 + 701 + LATE_MS).may()).toBe(false)
  })

  it('a line that was still running empty is not taken for a long way', () => {
    const { said, at } = known()
    at(ASK_MS).murmur()
    expect(at(ASK_MS + 3000).may()).toBe(false)
    at(ASK_MS + 3000).echo()
    expect(at(ASK_MS + 3000).may()).toBe(false)
    at(ASK_MS + 5000).echo()
    at(ASK_MS + 5800).echo()
    at(ASK_MS + 5920).echo()
    expect(at(ASK_MS + 5920).may()).toBe(true)
    at(ASK_MS + 5920).murmur()
    expect(at(ASK_MS + 5920 + 100 + LATE_MS).may()).toBe(true)
    expect(at(ASK_MS + 5920 + 121 + LATE_MS).may()).toBe(false)
    expect(said).toHaveLength(6)
  })

  it('a line that only fills up while it is asked is not believed beyond a second', () => {
    const { at } = known()
    at(ASK_MS).murmur()
    expect(at(ASK_MS + 9000).may()).toBe(false)
    at(ASK_MS + 9000).echo()
    expect(at(ASK_MS + 9000).may()).toBe(false)
    at(ASK_MS + 18_000).echo()
    at(ASK_MS + 30_000).echo()
    at(50_000).murmur()
    expect(at(51_000 + LATE_MS).may()).toBe(true)
    expect(at(51_001 + LATE_MS).may()).toBe(false)
  })

  it('no echo for a while: everything goes', () => {
    const { at } = known()
    at(1000).murmur()
    expect(at(1000 + NO_ECHO_MS).may()).toBe(false)
    expect(at(1001 + NO_ECHO_MS).may()).toBe(true)
  })

  it('not even the echo to a question keeps them waiting for good', () => {
    const { at } = known()
    at(ASK_MS).murmur()
    at(ASK_MS + 700).may()
    at(ASK_MS + 700).echo()
    expect(at(ASK_MS + 700).may()).toBe(false)
    expect(at(ASK_MS + 700 + NO_ECHO_MS).may()).toBe(false)
    expect(at(ASK_MS + 701 + NO_ECHO_MS).may()).toBe(true)
  })

  it('an echo nobody called for changes nothing', () => {
    const { at } = rule()
    at(5).echo()
    at(6).murmur()
    expect(at(60_000).may()).toBe(true)
  })
})
