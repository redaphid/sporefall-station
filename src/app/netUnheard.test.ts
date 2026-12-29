// Tam is back at the airlock and knocks. The radio crackles just then, and inside
// nobody looks up.
//
// Over Bluetooth nothing says "I heard that". Joining has always asked again until
// somebody answered (netJoinRetry.test.ts). Coming back asked once, and whoever was
// not heard stood outside for ninety seconds with a perfectly good line; in the lobby,
// where no ticks count the time, for good.
//
// Real sessions, and a radio that swallows whole letters on request.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyInput } from '../game/types'
import { type LinkMedium, MsgType, type Transport, type TransportEvent } from '../net/types'
import { type ClientPhase, NetClientSession, PLACE_KEPT_MS, RECONNECT_GIVE_UP_MS } from './netClient'
import { NetHostSession } from './netHost'

const still = { sample: () => emptyInput() }
const PACKET = 180

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

type Heard = (e: TransportEvent) => void

/** `callTakes`: from the dial until the line is up. It is listed all that time. */
const airlock = async ({ medium = 'bluetooth' as LinkMedium, run = true, callTakes = 0, delay = 20 } = {}) => {
  let atHost: Heard = () => {}
  let atTam: Heard = () => {}
  let up = false
  let calling = false
  /** How many of each letter still go unheard, whoever says them. */
  const lost = new Map<number, number>()
  const said = { hello: 0, dials: 0 }
  /** The far end takes no more packets and no calls, and says so. The radio still has it
   * down as somebody it knows. */
  let jammed = false

  /** A letter starts with its length and its type, and every packet is told apart by it. */
  const air = () => {
    let swallow = 0
    return (bytes: Uint8Array, deliver: (b: Uint8Array) => void) => {
      if (swallow > 0) return void swallow--
      const [lo, hi, type] = bytes
      if (type === MsgType.Hello) said.hello++
      const left = lost.get(type) ?? 0
      if (left > 0) {
        lost.set(type, left - 1)
        swallow = Math.ceil((2 + lo + (hi << 8)) / PACKET) - 1
        return
      }
      const copy = new Uint8Array(bytes)
      setTimeout(() => up && deliver(copy), delay)
    }
  }
  const [out, back] = [air(), air()]
  const line = { medium, maxPacket: PACKET, start: async () => {}, stop: async () => {} }
  const hostLine: Transport = {
    ...line,
    role: 'host',
    sendPacket: async (_, bytes) => back(bytes, (b) => atTam({ type: 'data', peer: 'host', bytes: b })),
    on: (h) => ((atHost = h), () => {}),
    peers: () => (up ? ['tam'] : []),
  }
  const connect = () => {
    up = true
    atHost({ type: 'peerConnected', peer: 'tam' })
    atTam({ type: 'peerConnected', peer: 'host' })
  }
  const tamLine: Transport = {
    ...line,
    role: 'client',
    sendPacket: async (_, bytes) => {
      if (jammed) throw new Error('GATT write failed')
      out(bytes, (b) => atHost({ type: 'data', peer: 'tam', bytes: b }))
    },
    on: (h) => ((atTam = h), () => {}),
    peers: () => (up || calling ? ['host'] : []),
    reconnect: async () => {
      said.dials++
      if (jammed) throw new Error('no such device')
      if (up) atHost({ type: 'peerDisconnected', peer: 'tam', reason: 'remote' })
      if (callTakes === 0) return connect()
      calling = true
      setTimeout(() => {
        calling = false
        connect()
      }, callTakes)
    },
  }

  const host = new NetHostSession(7, 'Odile', still, hostLine, 'casual')
  await host.start()
  const tam = new NetClientSession('Tam', still, tamLine)
  const phases: ClientPhase[] = []
  tam.onPhaseChange = (p) => phases.push(p)
  await tam.start()
  /** The lobby page runs no ticks. The run does. */
  const wait = async (ms: number) => {
    for (let t = 0; t < ms; t += 100) {
      if (run) for (let i = 0; i < 3; i++) for (const s of [host, tam]) s.tick()
      await vi.advanceTimersByTimeAsync(100)
    }
  }
  connect()
  await vi.advanceTimersByTimeAsync(500 + 4 * delay)
  if (run) {
    host.beginGame()
    await wait(1000)
  }
  expect(tam.phase).toBe(run ? 'playing' : 'lobby')
  said.hello = 0
  phases.length = 0
  return {
    tam,
    host,
    said,
    phases,
    wait,
    lose: (...letters: number[]) => letters.forEach((l) => lost.set(l, (lost.get(l) ?? 0) + 1)),
    deafen: () => lost.set(MsgType.Hello, Number.POSITIVE_INFINITY),
    listen: () => lost.clear(),
    jam: (on: boolean) => void (jammed = on),
    breaks: () => {
      up = false
      atHost({ type: 'peerDisconnected', peer: 'tam', reason: 'remote' })
      atTam({ type: 'peerDisconnected', peer: 'host', reason: 'remote' })
    },
    bodies: () => host.world.entities.filter((e) => e.playerCtl && !e.dead).map((e) => e.id),
    seats: () => host.lobbyPlayers().map((p) => `${p.slot} ${p.name}`),
  }
}

describe.each([
  ['in the run', true],
  ['in the lobby', false],
])('%s, a knock nobody heard', (_, run) => {
  const patience = run ? PLACE_KEPT_MS : RECONNECT_GIVE_UP_MS

  it.each([
    ['Tam says who it is', [MsgType.Hello]],
    ['the host says welcome', [MsgType.Welcome, MsgType.GameStart, MsgType.Go]],
    ['four times over', [MsgType.Hello, MsgType.Hello, MsgType.Hello, MsgType.Hello]],
  ])('%s, and the radio crackles: said again, on the same line', async (_, letters) => {
    const a = await airlock({ run })
    const bodies = a.bodies()
    a.breaks()
    a.lose(...letters)
    await a.wait(3_500 + letters.length * 2_500)
    expect(a.tam.phase).toBe(run ? 'playing' : 'lobby')
    expect(a.said.dials).toBe(1)
    expect(a.seats()).toEqual(['0 Odile', '1 Tam'])
    expect(a.bodies()).toEqual(bodies)
    const { hello } = a.said
    await a.wait(20_000)
    expect(a.said.hello, 'and once inside, not another word about it').toBe(hello)
  })

  it('a host who never answers: nine times, then the rest of the time in silence, then it is over', async () => {
    const a = await airlock({ run })
    a.breaks()
    a.deafen()
    await a.wait(60_000)
    expect([a.tam.phase, a.said.hello, a.said.dials]).toEqual(['reconnecting', 9, 1])
    await a.wait(patience - 62_000)
    expect(a.tam.phase).toBe('reconnecting')
    await a.wait(6_000)
    expect(a.phases).toEqual(['reconnecting', 'ended'])
    expect([a.said.hello, a.said.dials]).toEqual([9, 1])
  })

  it('the knock itself breaks the line, and the radio does not notice: it is dialled again', async () => {
    const a = await airlock({ run })
    a.breaks()
    a.deafen()
    await a.wait(3_500)
    expect(a.said.dials).toBe(1)
    a.jam(true)
    await a.wait(7_000)
    expect(a.said.dials).toBeGreaterThan(2) // no answer to that either: once more, and again
    a.jam(false)
    a.listen()
    await a.wait(5_500)
    expect(a.tam.phase).toBe(run ? 'playing' : 'lobby')
    expect(a.seats()).toEqual(['0 Odile', '1 Tam'])
  })

  it('and over the radio nobody claims to know whose fault it is', async () => {
    const a = await airlock({ run })
    const board = new Set<string>()
    a.tam.onLooking = () => board.add(a.tam.lineWords())
    a.breaks()
    a.deafen()
    for (let i = 0; i < 80; i++) {
      board.add(a.tam.lineWords())
      await a.wait(1_000)
    }
    expect([...board]).toEqual(['Bluetooth dropped — reconnecting…'])
  })

  it('online every word arrives: a host who is asleep does not wake up to nine knocks', async () => {
    const a = await airlock({ run, medium: 'online' })
    a.breaks()
    a.deafen()
    await a.wait(patience - 2_000)
    expect([a.tam.phase, a.said.hello, a.said.dials]).toEqual(['reconnecting', 1, 1])
    await a.wait(6_000)
    expect(a.tam.phase).toBe('ended')
  })
})

it('a line that takes its time to come up is not a host who takes theirs', async () => {
  for (let callTakes = 0; callTakes <= 2_900; callTakes += 100) {
    const a = await airlock({ run: false, medium: 'online', callTakes, delay: 300 })
    const board: string[] = []
    a.tam.onLooking = () => board.push(a.tam.lineWords())
    a.breaks()
    await a.wait(12_000)
    expect(a.tam.phase, `${callTakes}`).toBe('lobby')
    expect([...new Set(board)], `${callTakes}`).toEqual(['Connection lost — reconnecting…'])
  }
})
