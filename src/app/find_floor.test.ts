import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyInput } from '../game/types'
import { FakeRtcNet } from '../net/transport/fakeRtc'
import { RtcTransport } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { newCaller } from '../net/transport/wsWire'
import { keepLog, openLog, readLog, type LogDeps } from './captainsLog'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'
import type { RoomCode } from './roomCode'

const still = { sample: () => emptyInput() }
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it('the host\'s page dies in the second after the stairs, and comes back one floor up: a friend walks the floor the host is on', async () => {
  const hub = new Hub(20)
  const net = new FakeRtcNet()
  const caller = newCaller()
  const dial = (role: 'host' | 'client', name?: string) => new RtcTransport(new WsTransport(role, 'R', 'ws://relay/ws', hub.connect, name), { makePeerConnection: net.makePeerConnection })
  let line = dial('host', caller)
  let host = new NetHostSession(11, 'Odile', still, line, 'casual')
  let sailing = true
  const kept = new Map<string, string>()
  const deps = {
    store: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
    locks: { request: async (_: string, __: LockOptions, f: (l: Lock | null) => unknown) => f({ name: _, mode: 'exclusive' }) } as unknown as LogDeps['locks'],
  }
  const log = (await openLog(deps))!
  // As main.ts keeps it. The phone has just built a floor, so its idle moment comes with the 2 s limit.
  const page = keepLog(log, { room: 'DAKY' as RoomCode, caller }, () => host.onPaper(), {
    news: () => `${host.world.floor}:${[...host.peersBySlot.keys()].join()}`,
    whenIdle: (then) => void setTimeout(() => sailing && then(), 2_000),
  })
  await host.start()
  const bram = new NetClientSession('Bram', still, dial('client'))
  await bram.start()
  const sail = async (ms: number) => {
    for (let t = 0; t < ms; t += 1000 / 30) {
      if (sailing) {
        host.tick()
        page.maybeSave(host.world)
      }
      bram.tick()
      await vi.advanceTimersByTimeAsync(1000 / 30)
    }
  }
  await sail(1_000)
  host.beginGame()
  await sail(5_000)
  host.world.mission.complete = host.world.mission.exitUnlocked = true
  Object.assign(host.self.pos, { x: host.world.level.exit.x + 0.5, y: host.world.level.exit.y + 0.5 })
  await sail(1_000)
  expect([host.world.floor, bram.renderView().floor]).toEqual([2, 2])
  // The page dies: the browser hangs up for it (1001), the direct link just stops.
  hub.breakLines('host', { code: 1001 })
  net.silent = true
  line.stepOut()
  net.silent = false
  sailing = false
  await sail(5_000)
  const entry = (await readLog(deps))!
  line = dial('host', entry.caller)
  host = new NetHostSession(11, 'Odile', still, line, 'casual')
  host.takeUp(entry.run)
  await host.start()
  sailing = true
  await sail(20_000)
  const seen = bram.renderView()
  const same = seen.level.w === host.world.level.w && seen.level.tiles.every((t, i) => t === host.world.level.tiles[i])
  process.stderr.write(JSON.stringify({ host: host.world.floor, bram: seen.floor, phase: bram.phase, same }) + '\n')
  expect(bram.phase).toBe('playing')
  expect(seen.floor).toBe(host.world.floor)
  expect(same).toBe(true)
}, 60_000)
