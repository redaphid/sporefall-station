import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyInput } from '../game/types'
import { FakeRtcNet } from '../net/transport/fakeRtc'
import { RtcTransport } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import type { Transport } from '../net/types'
import { WsTransport } from '../net/transport/wsTransport'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

// Odile hosts from the boat. Bram, Cleo and Tam are ashore, and the marsh is loud.

let clock = 0
const still = { sample: () => emptyInput() }
const open: (() => void)[] = []

beforeEach(() => {
  vi.useFakeTimers()
  clock = 0
})
afterEach(() => {
  for (const end of open.splice(0)) end()
  vi.useRealTimers()
})

/** The newest picture of the host's world that has come in. */
const newest = (f: NetClientSession): number => (f as unknown as { lastSnapTick: number }).lastSnapTick

/** Four of them on floor 4, in its liveliest room. None of the four falls. */
const evening = async (kbit: number, { ms = 30, paced = true, friends = 3, direct = false, loss = 0 } = {}) => {
  const hub = new Hub()
  hub.up = { ...hub.up, ms, backMs: ms }
  const net = new FakeRtcNet()
  Object.assign(net.up, { ms, roomMs: 2000 })
  const { makePeerConnection } = net
  const dial = (role: 'host' | 'client'): Transport => {
    const relay = new WsTransport(role, 'BOAT', 'ws://relay/ws', hub.connect)
    return direct ? new RtcTransport(relay, { makePeerConnection }) : relay
  }
  const line = dial('host')
  if (!paced) Object.assign(line, { mayShow: undefined })
  open.push(() => void line.stop())
  const host = new NetHostSession(11, 'Odile', still, line, 'normal', () => clock)
  const run = async (seconds: number, each?: () => void): Promise<void> => {
    for (let t = 0; t < seconds * 30; t++) {
      clock += 1000 / 30
      host.tick()
      for (const f of crew) f.tick()
      each?.()
      await vi.advanceTimersByTimeAsync(t % 3 === 0 ? 34 : 33)
    }
  }
  const crew: NetClientSession[] = []
  const start = host.start()
  await vi.advanceTimersByTimeAsync(1000)
  await start
  for (const name of ['Bram', 'Cleo', 'Tam'].slice(0, friends)) {
    const theirs = dial('client')
    const friend = new NetClientSession(name, still, theirs, () => clock)
    open.push(() => void theirs.stop())
    void friend.start()
    crew.push(friend)
    await run(1)
  }
  host.beginGame()
  await run(1)
  for (let floor = 2; floor <= 4; floor++) {
    host.world.mission.complete = host.world.mission.exitUnlocked = true
    const me = host.world.entities.find((e) => e.playerCtl)!
    Object.assign(me.pos, { x: host.world.level.exit.x + 0.5, y: host.world.level.exit.y + 0.5 })
    await run(1)
    expect(host.world.floor).toBe(floor)
  }
  const folk = host.world.entities.filter((e) => e.kind === 'npc' && !e.dead)
  const lively = (a: (typeof folk)[number]) => folk.filter((e) => Math.hypot(e.pos.x - a.pos.x, e.pos.y - a.pos.y) < 8).length
  const best = folk.sort((a, b) => lively(b) - lively(a))[0]
  for (const e of host.world.entities) if (e.playerCtl) Object.assign(e.pos, best.pos)
  const alive = (): void => {
    for (const e of host.world.entities) if (e.playerCtl && e.health) e.health.hp = e.health.max
  }
  await run(3, alive)
  if (!direct) hub.up = { ...hub.up, kbit }
  else Object.assign(net, { lossRate: loss, up: { ...net.up, kbit } })
  /** Seconds between the host's world and each friend's, at the worst; and pictures a second. */
  const watch = async (seconds: number) => {
    const had = crew.map(() => new Set<number>())
    const old = crew.map(() => 0)
    await run(seconds, () => {
      alive()
      crew.forEach((f, i) => {
        had[i].add(newest(f))
        old[i] = Math.max(old[i], (host.world.tick - newest(f)) / 30)
      })
    })
    return crew.map((_, i) => ({ old: old[i], perSecond: had[i].size / seconds }))
  }
  const direct3 = (): boolean => crew.every((f) => f.linkStatus().path === 'p2p')
  return { host, crew, net, run: (s: number) => run(s, alive), watch, direct3 }
}

describe('three friends, and a host whose upload is thin', () => {
  it.each([
    [100, 30, 2, 0.8],
    [180, 30, 1, 3],
    [300, 30, 0.7, 7],
    [300, 150, 0.9, 7],
  ])('%i kbit/s, relay %i ms away: after half a minute what they see is at most %d s old', async (kbit, ms, oldest, least) => {
    const { run, watch } = await evening(kbit, { ms })
    await run(20)
    for (const seen of await watch(10)) {
      expect(seen.old).toBeLessThan(oldest)
      expect(seen.perSecond).toBeGreaterThan(least)
    }
  })

  it('it used to be ten seconds and more, and never less again', async () => {
    const { run, watch } = await evening(100, { paced: false })
    await run(20)
    for (const seen of await watch(10)) expect(seen.old).toBeGreaterThan(10)
  })

  it('one friend at ten times the room they need gets ten pictures a second, as ever', async () => {
    const [paced, plain] = [await evening(1000, { friends: 1 }), await evening(1000, { friends: 1, paced: false })]
    const [now, before] = [await paced.watch(20), await plain.watch(20)]
    expect(now[0].perSecond).toBe(before[0].perSecond)
    // A murmur behind each is four bytes on the line, and may tip one into the next tick.
    expect(now[0].old).toBeLessThan(before[0].old + 1.5 / 30)
  })
})

describe('the same three, each on a direct link, past the relay', () => {
  it.each([
    [100, 30, 2, 0.8],
    [180, 30, 1.5, 4],
    [300, 30, 0.9, 5],
    [400, 150, 0.7, 9],
  ])('%i kbit/s, %i ms away: after half a minute what they see is at most %d s old', async (kbit, ms, oldest, least) => {
    const { run, watch, direct3 } = await evening(kbit, { ms, direct: true })
    await run(20)
    const seen = await watch(10)
    expect(direct3()).toBe(true)
    for (const s of seen) {
      expect(s.old).toBeLessThan(oldest)
      expect(s.perSecond).toBeGreaterThan(least)
    }
  })

  it.each([
    [0.02, 0],
    [0.1, 0],
    [0.2, 0.3],
  ])('a line with room that loses %d of what it is given: at most %d pictures a second fewer than without a rule', async (loss, fewer) => {
    const [paced, plain] = [await evening(5000, { direct: true, loss }), await evening(5000, { direct: true, loss, paced: false })]
    const [now, before] = [await paced.watch(20), await plain.watch(20)]
    now.forEach((s, i) => expect(s.perSecond).toBeGreaterThanOrEqual(before[i].perSecond - fewer))
  })

  it('one of them has a thin line of their own: that is their affair, and the other two see everything', async () => {
    const { run, watch, direct3, net } = await evening(5000, { direct: true })
    const well = await watch(10)
    net.down[0] = 50
    await run(20)
    const [bram, ...others] = await watch(20)
    expect(direct3()).toBe(true)
    expect(bram.old).toBeLessThan(2.5)
    expect(bram.perSecond).toBeGreaterThan(0.5)
    expect(others.map((s) => s.perSecond)).toEqual([expect.closeTo(well[1].perSecond, 0), expect.closeTo(well[2].perSecond, 0)])
    for (const s of others) expect(s.old).toBeLessThan(0.3)
  })
})
