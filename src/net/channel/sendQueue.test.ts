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

describe('SendQueue on a line that says when it has room', () => {
  const PICTURE = 10
  const NEWS = 20
  /** Sends at once, but for pictures, which go only while the line is `open`. */
  const line = () => {
    const went: number[][] = []
    const waiting: (() => void)[] = []
    const say = { open: false, asked: 0 }
    const reader = new StreamReader()
    const transport: Transport = {
      ...heldTransport().transport,
      sendPacket: async (_, bytes) => reader.push(bytes, (m) => went.push([...m])),
      mayShow: (_, again) => {
        say.asked++
        if (!say.open) waiting.push(again)
        return say.open
      },
    }
    const q = new SendQueue(transport, 'p', () => {})
    const clear = (): void => {
      say.open = true
      for (const again of waiting.splice(0)) again()
    }
    return { q, went, say, clear }
  }
  const msg = (kind: number, n: number) => new Uint8Array([kind, n])

  it('ten pictures made while it had none: the tenth goes, once', async () => {
    const { q, went, clear } = line()
    for (let n = 1; n <= 10; n++) {
      q.queueSnapshot(msg(PICTURE, n))
      await tick()
    }
    expect(went).toEqual([])
    expect(q.snapshotWaiting).toBe(true)
    clear()
    await tick()
    expect(went).toEqual([[PICTURE, 10]])
    expect(q.snapshotWaiting).toBe(false)
    clear()
    await tick()
    expect(went).toHaveLength(1)
  })

  it('news passes the picture that waits, all of it and in order', async () => {
    const { q, went, clear } = line()
    q.queueSnapshot(msg(PICTURE, 1))
    for (let n = 1; n <= 30; n++) q.queueReliable(msg(NEWS, n))
    await tick()
    expect(went).toEqual(Array.from({ length: 30 }, (_, i) => [NEWS, i + 1]))
    clear()
    await tick()
    expect(went.at(-1)).toEqual([PICTURE, 1])
  })

  it('news that comes later goes at once too, and does not wake the picture', async () => {
    const { q, went, say } = line()
    q.queueSnapshot(msg(PICTURE, 1))
    await tick()
    const { asked } = say
    q.queueReliable(msg(NEWS, 1))
    await tick()
    expect(went).toEqual([[NEWS, 1]])
    expect(say.asked).toBe(asked)
  })

  it('the line is asked when the picture is next, and not before', async () => {
    const { q, went, say } = line()
    say.open = true
    for (let n = 1; n <= 3; n++) q.queueReliable(msg(NEWS, n))
    q.queueSnapshot(msg(PICTURE, 1))
    await tick()
    expect(went).toHaveLength(4)
    expect(say.asked).toBe(1)
  })

  it('a new picture asks again, in case nobody called', async () => {
    const { q, went, say } = line()
    q.queueSnapshot(msg(PICTURE, 1))
    await tick()
    say.open = true
    q.queueSnapshot(msg(PICTURE, 2))
    await tick()
    expect(went).toEqual([[PICTURE, 2]])
  })

  it('a flood of news lets a picture through every few messages, once there is room', async () => {
    const { q, went, say } = line()
    say.open = true
    q.queueReliable(msg(NEWS, 0))
    q.queueSnapshot(msg(PICTURE, 1))
    for (let n = 1; n < 40; n++) q.queueReliable(msg(NEWS, n))
    await tick()
    expect(went.findIndex(([kind]) => kind === PICTURE)).toBeLessThan(12)
    expect(went.filter(([kind]) => kind === NEWS)).toHaveLength(40)
  })

  it('a goodbye has gone when the news has, whatever became of the picture', async () => {
    const { q, went } = line()
    q.queueSnapshot(msg(PICTURE, 1))
    q.queueReliable(msg(NEWS, 1))
    expect(await settled(q.flushed())).toBe(true)
    expect(went).toEqual([[NEWS, 1]])
    expect(await settled(q.flushed())).toBe(true)
  })

  it('a stopped queue sends nothing when the line calls', async () => {
    const { q, went, clear } = line()
    q.queueSnapshot(msg(PICTURE, 1))
    await tick()
    q.stop()
    clear()
    await tick()
    expect(went).toEqual([])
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

describe('SendQueue with a fast lane that says "not yet"', () => {
  const PICTURE = 10
  const PROBE = 3
  const NEWS = 20
  const msg = (kind: number, n: number) => new Uint8Array([kind, n])
  const setup = () => {
    const fast: number[][] = []
    const slow: number[][] = []
    const waiting: (() => void)[] = []
    const lane = { says: 'held' as boolean | 'held' }
    const reader = new StreamReader()
    const transport: Transport = {
      ...heldTransport().transport,
      sendPacket: async (_, bytes) => reader.push(bytes, (m) => slow.push([...m])),
      sendDatagram: (_, bytes, again) => {
        const went = lane.says === 'held' && !again ? true : lane.says
        if (went === 'held') waiting.push(again!)
        if (went === true) fast.push([...bytes])
        return went
      },
    }
    const q = new SendQueue(transport, 'p', () => {})
    const call = (says: boolean | 'held' = true): void => {
      lane.says = says
      for (const again of waiting.splice(0)) again()
    }
    return { q, fast, slow, call, lane, waiting }
  }

  it('the newest goes once there is room, by the fast lane, and none of the others', async () => {
    const { q, fast, slow, call } = setup()
    for (let n = 1; n <= 5; n++) q.queueSnapshot(msg(PICTURE, n))
    await tick()
    expect([fast, slow]).toEqual([[], []])
    expect(q.snapshotWaiting).toBe(true)
    expect(q.overwrites).toBe(4)
    call()
    call()
    await tick()
    expect([fast, slow]).toEqual([[[PICTURE, 5]], []])
    expect(q.snapshotWaiting).toBe(false)
  })

  it('called too early it waits on, and is called again', async () => {
    const { q, fast, slow, call, waiting } = setup()
    q.queueSnapshot(msg(PICTURE, 1))
    call('held')
    expect(waiting).toHaveLength(1)
    call()
    await tick()
    expect([fast, slow]).toEqual([[[PICTURE, 1]], []])
  })

  it('news and probes go past it', async () => {
    const { q, fast, slow } = setup()
    q.queueSnapshot(msg(PICTURE, 1))
    for (let n = 1; n <= 12; n++) q.queueReliable(msg(NEWS, n))
    q.queueProbe(msg(PROBE, 1))
    await tick()
    expect(slow).toEqual(Array.from({ length: 12 }, (_, i) => [NEWS, i + 1]))
    expect(fast).toEqual([[PROBE, 1]])
    expect(q.snapshotWaiting).toBe(true)
  })

  it('the fast lane is gone when it is called: then by the slow one', async () => {
    const { q, fast, slow, call } = setup()
    q.queueSnapshot(msg(PICTURE, 1))
    call(false)
    await tick()
    expect([fast, slow]).toEqual([[], [[PICTURE, 1]]])
  })

  it('gone without a call: the next picture finds the way', async () => {
    const { q, slow, lane } = setup()
    q.queueSnapshot(msg(PICTURE, 1))
    lane.says = false
    q.queueSnapshot(msg(PICTURE, 2))
    await tick()
    expect(slow).toEqual([[PICTURE, 2]])
  })

  it('a goodbye does not wait for it, and a stopped queue sends nothing when called', async () => {
    const { q, fast, slow, call } = setup()
    q.queueSnapshot(msg(PICTURE, 1))
    q.queueReliable(msg(NEWS, 1))
    await q.flushed()
    expect(slow).toEqual([[NEWS, 1]])
    q.stop()
    call()
    await tick()
    expect(fast).toEqual([])
  })
})

describe('SendQueue on a line that says when it is full', () => {
  const PICTURE = 10
  const NEWS = 20
  const BYE = 30
  const setup = () => {
    const sent: number[][] = []
    const reader = new StreamReader()
    const line = { room: 0, asked: 0, again: undefined as (() => void) | undefined }
    const transport: Transport = {
      ...heldTransport().transport,
      sendPacket: async (_, bytes) => {
        line.room--
        reader.push(bytes, (m) => sent.push([...m]))
      },
      hasRoom: (_, again) => {
        line.asked++
        if (line.room <= 0) line.again = again
        return line.room > 0
      },
    }
    const empties = async (room: number): Promise<void> => {
      line.room = room
      const { again } = line
      line.again = undefined
      again?.()
      await tick()
    }
    return { q: new SendQueue(transport, 'p', () => {}), sent, line, empties }
  }
  const news = (n: number) => new Uint8Array([NEWS, n])

  it('nothing goes until there is room, and then in the order it was said', async () => {
    const { q, sent, empties } = setup()
    for (let n = 1; n <= 5; n++) q.queueReliable(news(n))
    await tick()
    expect(sent).toEqual([])
    await empties(2)
    expect(sent).toEqual([[NEWS, 1], [NEWS, 2]])
    await empties(9)
    expect(sent.map((m) => m[1])).toEqual([1, 2, 3, 4, 5])
  })

  it('while it waits, small news joins and the newest picture takes the place of the last', async () => {
    const { q, sent, empties } = setup()
    const join = (a: Uint8Array, b: Uint8Array) => new Uint8Array([...a, ...b.slice(1)])
    for (let n = 1; n <= 3; n++) q.queueReliable(news(n), join)
    for (let n = 1; n <= 3; n++) q.queueSnapshot(new Uint8Array([PICTURE, n]))
    await empties(9)
    expect(sent).toEqual([[NEWS, 1, 2, 3], [PICTURE, 3]])
  })

  it('it asks once for each thing it is told, and does not go round and round', async () => {
    const { q, line } = setup()
    for (let n = 1; n <= 5; n++) q.queueReliable(news(n))
    await tick()
    expect(line.asked).toBe(5)
  })

  it('a queue that is stopped meanwhile sends nothing when it is called', async () => {
    const { q, sent, empties } = setup()
    q.queueReliable(news(1))
    const flushed = q.flushed()
    expect(await settled(flushed)).toBe(false)
    q.stop()
    expect(await settled(flushed)).toBe(true)
    await empties(9)
    expect(sent).toEqual([])
  })

  it('a goodbye goes past all of it, in the same breath, and is the last of it', async () => {
    const { q, sent, empties } = setup()
    for (let n = 1; n <= 5; n++) q.queueReliable(news(n))
    q.queueSnapshot(new Uint8Array([PICTURE, 1]))
    await tick()
    q.lastWord(new Uint8Array([BYE]))
    expect(sent, 'not a moment later').toEqual([[BYE]])
    expect(await settled(q.flushed())).toBe(true)
    await empties(9)
    expect(sent).toEqual([[BYE]])
  })

  it('a goodbye on a line that has just taken its fill, with nothing else to say', async () => {
    const { q, sent, line } = setup()
    line.room = 1
    q.queueReliable(news(1))
    await tick()
    q.lastWord(new Uint8Array([BYE]))
    await tick()
    expect(sent).toEqual([[NEWS, 1], [BYE]])
  })

  it('on a line that says nothing about room a goodbye keeps its place', async () => {
    const t = heldTransport()
    const q = new SendQueue(t.transport, 'p', () => {})
    for (let n = 1; n <= 3; n++) q.queueReliable(news(n))
    q.lastWord(new Uint8Array([BYE]))
    for (let n = 0; n < 4; n++) {
      expect(t.sent()).toBe(n)
      t.releaseOne()
      await tick()
    }
    expect(await settled(q.flushed())).toBe(true)
  })
})
