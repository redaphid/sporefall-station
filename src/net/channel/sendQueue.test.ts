import { describe, expect, it } from 'vitest'
import { StreamReader } from '../framing/chunkedStream'
import type { Transport } from '../types'
import { JOINED_MAX, SendQueue, type Join } from './sendQueue'

/** A transport whose sends finish only when the test says so. */
const heldTransport = () => {
  const pending: (() => void)[] = []
  let sent = 0
  const transport: Transport = {
    role: 'host',
    medium: 'local',
    maxPacket: 180,
    start: async () => {},
    stop: async () => {},
    sendPacket: () =>
      new Promise<void>((resolve) =>
        pending.push(() => {
          sent++
          resolve()
        }),
      ),
    on: () => () => {},
    peers: () => ['p'],
  }
  return { transport, releaseOne: () => pending.shift()?.(), sent: () => sent }
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
const settled = async (p: Promise<void>): Promise<boolean> => {
  let done = false
  void p.then(() => (done = true))
  await tick()
  return done
}

describe('SendQueue.flushed', () => {
  it('resolves at once on an idle queue', async () => {
    const q = new SendQueue(heldTransport().transport, 'p', () => {})
    expect(await settled(q.flushed())).toBe(true)
  })

  it('resolves only once everything queued has gone to the transport', async () => {
    const t = heldTransport()
    const q = new SendQueue(t.transport, 'p', () => {})
    q.queueReliable(new Uint8Array([20, 1]))
    q.queueReliable(new Uint8Array([20, 2]))
    const flushed = q.flushed()
    expect(await settled(flushed)).toBe(false)
    t.releaseOne()
    expect(await settled(flushed)).toBe(false)
    t.releaseOne()
    expect(await settled(flushed)).toBe(true)
    expect(t.sent()).toBe(2)
  })

  it('resolves when the queue is stopped while a send hangs, so a leaving host is never stuck', async () => {
    const t = heldTransport() // the send below never completes
    const q = new SendQueue(t.transport, 'p', () => {})
    q.queueReliable(new Uint8Array([20, 1]))
    const flushed = q.flushed()
    expect(await settled(flushed)).toBe(false)
    q.stop()
    expect(await settled(flushed)).toBe(true)
  })
})

describe('SendQueue snapshots: the newest is the only one worth sending', () => {
  const snap = (n: number): Uint8Array => new Uint8Array([10, n])
  /** One packet held in the air, and a fast lane that is open when told. */
  const lanes = () => {
    const t = heldTransport()
    const slow: number[] = []
    const fast: number[] = []
    const lane = { open: false }
    const { sendPacket } = t.transport
    t.transport.sendPacket = (peer, bytes) => (slow.push(bytes[3]), sendPacket(peer, bytes))
    t.transport.sendDatagram = (_, msg) => (lane.open && fast.push(msg[1]), lane.open)
    return { ...t, q: new SendQueue(t.transport, 'p', () => {}), slow, fast, lane }
  }

  it('says whether the last one has yet to leave', async () => {
    const { q, releaseOne } = lanes()
    expect(q.snapshotWaiting).toBe(false)
    q.queueSnapshot(snap(1)) // straight into the air
    expect(q.snapshotWaiting).toBe(false)
    q.queueSnapshot(snap(2))
    expect(q.snapshotWaiting).toBe(true)
    q.queueSnapshot(snap(3))
    expect(q.snapshotWaiting).toBe(true)
    releaseOne()
    await tick()
    expect(q.snapshotWaiting).toBe(false)
  })

  it('one that left by the fast lane is not followed by the older one still waiting', async () => {
    const { q, releaseOne, slow, fast, lane } = lanes()
    q.queueSnapshot(snap(1))
    q.queueSnapshot(snap(2))
    lane.open = true
    q.queueSnapshot(snap(3))
    expect(q.snapshotWaiting).toBe(false)
    for (let i = 0; i < 3; i++) {
      releaseOne()
      await tick()
    }
    expect([slow, fast]).toEqual([[1], [3]])
  })

  it('a stopped queue has none waiting', () => {
    const { q } = lanes()
    q.queueSnapshot(snap(1))
    q.queueSnapshot(snap(2))
    q.stop()
    expect(q.snapshotWaiting).toBe(false)
  })
})

describe('SendQueue joining: a message rides in the one waiting ahead of it', () => {
  /** A type byte, then letters: `join` runs two of one type together. */
  const of = (type: number, letters: string): Uint8Array => new Uint8Array([type, ...new TextEncoder().encode(letters)])
  const text = (m: Uint8Array): string => `${m[0]}${new TextDecoder().decode(m.subarray(1))}`
  const join: Join = (a, b) => (a[0] === 17 && b[0] === 17 ? new Uint8Array([...a, ...b.subarray(1)]) : null)

  /** A queue on a held link, and every message it has put on the air. */
  const onAir = (maxPacket = 244) => {
    const t = heldTransport()
    const reader = new StreamReader()
    const aired: string[] = []
    const transport: Transport = {
      ...t.transport,
      maxPacket,
      sendPacket: (peer, bytes) => {
        reader.push(bytes, (m) => aired.push(text(m)))
        return t.transport.sendPacket(peer, bytes)
      },
    }
    const q = new SendQueue(transport, 'p', () => {})
    const drain = async (): Promise<string[]> => {
      const flushed = q.flushed()
      while (!(await settled(flushed))) t.releaseOne()
      return aired
    }
    return { q, aired, drain, releaseOne: t.releaseOne }
  }

  it('joins what waits, and leaves alone the one already on the air', async () => {
    const { q, aired, drain } = onAir()
    for (const l of 'abcd') q.queueReliable(of(17, l), join)
    expect(aired).toEqual(['17a'])
    expect(await drain()).toEqual(['17a', '17bcd'])
  })

  it('sends one message a tick while the link keeps up', async () => {
    const { q, aired, releaseOne } = onAir()
    for (const l of 'abc') {
      q.queueReliable(of(17, l), join)
      releaseOne()
      await tick()
    }
    expect(aired).toEqual(['17a', '17b', '17c'])
  })

  it('never reaches past a message of another kind', async () => {
    const { q, drain } = onAir()
    q.queueReliable(of(18, 'first'))
    q.queueReliable(of(17, 'a'), join)
    q.queueReliable(of(17, 'b'), join)
    q.queueReliable(of(18, 'state'))
    q.queueReliable(of(17, 'c'), join)
    q.queueReliable(of(17, 'd'), join)
    expect(await drain()).toEqual(['18first', '17ab', '18state', '17cd'])
  })

  it('joins nothing that did not ask, even when it could', async () => {
    const { q, drain } = onAir()
    for (const l of 'abc') q.queueReliable(of(17, l))
    expect(await drain()).toEqual(['17a', '17b', '17c'])
  })

  it('keeps a waiting snapshot`s turn', async () => {
    const { q, drain } = onAir()
    q.queueReliable(of(18, 'x'))
    q.queueSnapshot(of(3, 'snap'))
    for (const l of 'abcdefgh') {
      q.queueReliable(of(17, l), join)
      q.queueReliable(of(18, l))
    }
    const aired = await drain()
    expect(aired.indexOf('3snap')).toBeLessThanOrEqual(4)
    expect(aired.filter((m) => m !== '3snap')).toEqual(['18x', ...[...'abcdefgh'].flatMap((l) => [`17${l}`, `18${l}`])])
  })

  it.each([
    [244, JOINED_MAX],
    [180, 898],
    [65536, JOINED_MAX],
    [20, 98],
  ])('at %i bytes a packet a batch stops at %i bytes and the next one starts', async (maxPacket, max) => {
    const { q, drain } = onAir(maxPacket)
    q.queueReliable(of(18, 'x'))
    const letters = Array.from({ length: (max - 1) * 3 + 5 }, (_, i) => String.fromCharCode(97 + (i % 26)))
    for (const l of letters) q.queueReliable(of(17, l), join)
    const batches = (await drain()).slice(1).map((m) => m.slice(2))
    expect(batches.join('')).toBe(letters.join(''))
    expect(batches.map((b) => b.length + 1)).toEqual([max, max, max, 6])
  })

  it('a message longer than a batch goes alone, whole and in its place', async () => {
    const { q, drain } = onAir()
    const long = 'z'.repeat(2 * JOINED_MAX)
    q.queueReliable(of(18, 'x'))
    for (const l of ['a', 'b', long, 'c', 'd']) q.queueReliable(of(17, l), join)
    expect(await drain()).toEqual(['18x', '17ab', `17${long}`, '17cd'])
  })

  it('one slow friend changes nothing for a fast one', async () => {
    const slow = onAir()
    const fast = onAir()
    const sent = [...'abcdef'].map((l) => of(17, l))
    const before = sent.map(text)
    for (const m of sent) {
      slow.q.queueReliable(m, join)
      fast.q.queueReliable(m, join)
      fast.releaseOne()
      await tick()
    }
    expect(fast.aired).toEqual(before)
    expect(await slow.drain()).toEqual(['17a', '17bcdef'])
    expect(sent.map(text), 'the bytes both queues were handed').toEqual(before)
  })
})
