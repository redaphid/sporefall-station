import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyInput } from '../game/types'
import { FakeRtcNet } from '../net/transport/fakeRtc'
import { RtcTransport } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

const still = { sample: () => emptyInput() }
let clock = 0
beforeEach(() => void (vi.useFakeTimers(), (clock = 0)))
afterEach(() => void vi.useRealTimers())

it('a dead friend on a good direct line sees 10 pictures a second, whatever another friend\'s own line is like', async () => {
  const hub = new Hub()
  const net = new FakeRtcNet()
  Object.assign(net.up, { ms: 30, roomMs: 2000 })
  const dial = (role: 'host' | 'client') => new RtcTransport(new WsTransport(role, 'R', 'ws://relay/ws', hub.connect), { makePeerConnection: net.makePeerConnection })
  const host = new NetHostSession(11, 'Odile', still, dial('host'), 'normal', () => clock)
  void host.start()
  const crew: NetClientSession[] = []
  const alive = () => {
    for (const e of host.world.entities) if (e.playerCtl && e.health) e.health.hp = e.health.max
  }
  const run = async (seconds: number, each?: () => void) => {
    for (let t = 0; t < seconds * 30; t++) {
      clock += 1000 / 30
      host.tick()
      alive()
      for (const f of crew) f.tick()
      crew[1]?.watch(host.world.byId.has(host.peersBySlot.get(2)?.entityId ?? -1) ? undefined : 0)
      each?.()
      await vi.advanceTimersByTimeAsync(t % 3 === 0 ? 34 : 33)
    }
  }
  for (const name of ['Bram', 'Cleo']) {
    const f = new NetClientSession(name, still, dial('client'), () => clock)
    void f.start()
    crew.push(f)
    await run(1)
  }
  host.beginGame()
  await run(2)
  const newest = (f: NetClientSession) => (f as unknown as { lastSnapTick: number }).lastSnapTick
  const rate = async (seconds: number) => {
    const had = crew.map(() => new Set<number>())
    await run(seconds, () => crew.forEach((f, i) => had[i].add(newest(f))))
    return had.map((s) => s.size / seconds)
  }
  for (let floor = 2; floor <= 4; floor++) {
    host.world.mission.complete = host.world.mission.exitUnlocked = true
    const me = host.world.entities.find((e) => e.playerCtl)!
    Object.assign(me.pos, { x: host.world.level.exit.x + 0.5, y: host.world.level.exit.y + 0.5 })
    await run(1)
  }
  // All three in the liveliest room of floor 4, as in netThinLine.test.ts.
  const folk = host.world.entities.filter((e) => e.kind === 'npc' && !e.dead)
  const lively = (a: (typeof folk)[number]) => folk.filter((e) => Math.hypot(e.pos.x - a.pos.x, e.pos.y - a.pos.y) < 8).length
  const best = folk.sort((a, b) => lively(b) - lively(a))[0]
  for (const e of host.world.entities) if (e.playerCtl) Object.assign(e.pos, best.pos)
  await run(3)
  // Cleo is dead for good, and watches Odile.
  host.world.byId.get(host.peersBySlot.get(2)!.entityId!)!.dead = true
  await run(1)
  expect(host.world.byId.has(host.peersBySlot.get(2)!.entityId!)).toBe(false)
  const before = await rate(10)
  net.down[0] = 50 // Bram's own line gets thin. Nobody else's does.
  await run(5)
  const after = await rate(20)
  process.stderr.write(JSON.stringify({ before, after, paths: crew.map((f) => f.linkStatus().path) }) + '\n')
  expect(crew.map((f) => f.linkStatus().path)).toEqual(['p2p', 'p2p'])
  expect(after[1]).toBeGreaterThan(9)
}, 30_000)
