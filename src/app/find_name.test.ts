import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { FakeRtcNet } from '../net/transport/fakeRtc'
import { RtcTransport } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { openLog, readLog, type LogDeps } from './captainsLog'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'
import type { RoomCode } from './roomCode'

const still = { sample: () => emptyInput() }
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const room = async () => {
  const hub = new Hub(20)
  const net = new FakeRtcNet()
  const dial = (role: 'host' | 'client') => new RtcTransport(new WsTransport(role, 'R', 'ws://relay/ws', hub.connect), { makePeerConnection: net.makePeerConnection })
  const host = new NetHostSession(3, 'Odile', still, dial('host'), 'casual', undefined, (seed, mode) => worldFromRows(walledRoom(40, 12), { seed, mode, hostile: false }))
  await host.start()
  const crew: NetClientSession[] = []
  const join = async (name: string) => {
    const f = new NetClientSession(name, still, dial('client'))
    crew.push(f)
    await f.start()
    await sail(1_000)
    return f
  }
  const sail = async (ms: number) => {
    for (let t = 0; t < ms; t += 1000 / 30) {
      host.tick()
      for (const f of crew) f.tick()
      await vi.advanceTimersByTimeAsync(1000 / 30)
    }
  }
  return { host, join, sail }
}

describe('somebody with the code calls themselves something', () => {
  it('16,000 letters long (?name=...): the others still get into the run', async () => {
    const { host, join, sail } = await room()
    const bram = await join('Bram')
    await join('x'.repeat(16_300))
    host.beginGame()
    await sail(20_000)
    process.stderr.write(JSON.stringify({ phase: bram.phase, level: [bram.renderView().level.w, bram.renderView().level.h], tick: host.world.tick, seen: bram.renderView().snapshot!.tick, bodies: bram.renderView().entities.length }) + '\n')
    expect(bram.renderView().level.w).toBeGreaterThan(1)
    expect(bram.renderView().entities.length).toBeGreaterThan(0)
  })

  it('nothing at all: the host still has a way back', async () => {
    const { host, join, sail } = await room()
    await join('Bram')
    await join(undefined as unknown as string)
    host.beginGame()
    await sail(1_000)
    const kept = new Map<string, string>()
    const deps = {
      store: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
      locks: { request: async (_: string, __: LockOptions, f: (l: Lock | null) => unknown) => f({ name: _, mode: 'exclusive' }) } as unknown as LogDeps['locks'],
    }
    const log = (await openLog(deps))!
    expect(log.write({ room: 'DAKY' as RoomCode, caller: '0'.repeat(32), run: host.onPaper()! })).toBe(true)
    expect(await readLog(deps)).toBeDefined()
  })
})
