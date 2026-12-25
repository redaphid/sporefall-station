import { describe, expect, it } from 'vitest'
import { mulberry32 } from '../../game/rng'
import type { SimEvent } from '../../game/types'
import { JOINED_MAX, SendQueue } from '../channel/sendQueue'
import { StreamReader } from '../framing/chunkedStream'
import { decodeJson, encodeJson } from '../framing/codec'
import { MsgType, type Transport } from '../types'
import { joinEvents, type EventsMsg } from './messages'

const bell = (wing: string): SimEvent => ({ type: 'powerCut', wing, byId: 1 })
const events = (tick: number, ...evs: SimEvent[]): Uint8Array => encodeJson(MsgType.Events, { tick, events: evs })

describe('joinEvents: two ticks in one envelope', () => {
  it('keeps the order they were made in', () => {
    const joined = joinEvents(events(7, bell('a'), bell('b')), events(9, bell('c'), bell('d')))!
    expect(joined[0]).toBe(MsgType.Events)
    expect(decodeJson<EventsMsg>(joined)).toEqual({ tick: 7, events: [bell('a'), bell('b'), bell('c'), bell('d')] })
  })

  it('is dated by the first tick inside, however many join, so no event looks newer than it is', () => {
    const joined = [7, 9, 10, 40].map((t) => events(t, bell(`tick ${t}`))).reduce((a, b) => joinEvents(a, b)!)
    const { tick, events: inside } = decodeJson<EventsMsg>(joined)
    expect(inside).toHaveLength(4)
    expect(tick).toBe(7)
  })

  it('carries every event as it would have gone alone', () => {
    const odd = [bell('"quoted" {brace} \u{1F344} naïve\n'), { type: 'hit', x: 1 / 3, y: -0.1, targetId: 5, sourceId: undefined, amount: 1e-9 } as unknown as SimEvent]
    const alone = odd.map((e) => decodeJson<EventsMsg>(events(1, e)).events[0])
    expect(decodeJson<EventsMsg>(joinEvents(events(1, odd[0]), events(2, odd[1]))!).events).toEqual(alone)
  })

  it('leaves both messages as they were', () => {
    const [a, b] = [events(1, bell('a')), events(2, bell('b'))]
    const before = [a.slice(), b.slice()]
    joinEvents(a, b)
    expect([a, b]).toEqual(before)
  })

  it('joins nothing but events', () => {
    for (const type of Object.values(MsgType)) {
      if (type === MsgType.Events) continue
      const other = encodeJson(type, { tick: 1, events: [bell('no')] })
      expect(joinEvents(other, events(2, bell('a')))).toBeNull()
      expect(joinEvents(events(1, bell('a')), other)).toBeNull()
    }
  })

  it('starts afresh on the tick that changes floor, and goes on from there', () => {
    const down = events(5, bell('last one up here'), { type: 'floorChange', floor: 2 })
    expect(joinEvents(events(4, bell('upstairs')), down)).toBeNull()
    expect(decodeJson<EventsMsg>(joinEvents(down, events(6, bell('downstairs')))!).events).toHaveLength(3)
  })
})

/** What a message says, one line per event, so a batch and its parts compare. */
const told = (m: Uint8Array): string[] =>
  m[0] === MsgType.Events ? decodeJson<EventsMsg>(m).events.map((e) => JSON.stringify(e)) : [new TextDecoder().decode(m)]

describe('a night of random traffic', () => {
  const CONTROL = [MsgType.State, MsgType.Inventory, MsgType.GameStart, MsgType.Go, MsgType.LobbyState]

  it.each([20, 23, 180, 244, 1100, 65536].flatMap((maxPacket) => [1, 2, 3].map((seed) => [maxPacket, seed])))(
    'at %i bytes a packet, seed %i: nothing lost, doubled or moved, and no batch over its size',
    async (maxPacket, seed) => {
      const dice = mulberry32(seed)
      const rng = (): number => dice.next()
      const pending: (() => void)[] = []
      const heard: Uint8Array[] = []
      const reader = new StreamReader()
      const transport: Transport = {
        role: 'host',
        medium: 'local',
        maxPacket,
        start: async () => {},
        stop: async () => {},
        sendPacket: (_p, bytes) => {
          expect(bytes.length).toBeLessThanOrEqual(maxPacket)
          reader.push(bytes, (m) => heard.push(m))
          return new Promise((r) => pending.push(r))
        },
        on: () => () => {},
        peers: () => ['p'],
      }
      const q = new SendQueue(transport, 'p', () => expect.unreachable('the link died'))
      const land = async (n: number): Promise<void> => {
        for (let i = 0; i < n && pending.length > 0; i++) {
          pending.shift()!()
          await new Promise((r) => setImmediate(r))
        }
      }
      const sent: string[] = []
      const alone = new Set<string>()
      for (let tick = 1; tick <= 400; tick++) {
        if (rng() < 0.15) {
          const m = encodeJson(CONTROL[Math.floor(rng() * CONTROL.length)], { tick })
          sent.push(...told(m))
          q.queueReliable(m)
        }
        if (rng() < 0.6) {
          const evs = Array.from({ length: 1 + Math.floor(rng() * 3) }, (_, i) => bell(`${tick}.${i} ${'x'.repeat(rng() < 0.05 ? 900 : rng() * 60)}`))
          if (rng() < 0.02) evs.push({ type: 'floorChange', floor: tick })
          const m = events(tick, ...evs)
          sent.push(...told(m))
          alone.add(m.join())
          q.queueReliable(m, joinEvents)
        }
        if (rng() < 0.3) await land(rng() * 8)
      }
      await land(Infinity)
      expect(heard.flatMap(told)).toEqual(sent)
      const batches = heard.filter((m) => m[0] === MsgType.Events && !alone.has(m.join()))
      for (const b of batches) expect(b.length).toBeLessThanOrEqual(Math.min(JOINED_MAX, 5 * maxPacket - 2))
      if (maxPacket >= 180) expect(batches.length).toBeGreaterThan(5)
    },
  )
})
