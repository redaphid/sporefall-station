import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyInput } from '../game/types'
import { Hub } from '../net/transport/testRelay'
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
const evening = async (kbit: number, { ms = 30, paced = true, friends = 3 } = {}) => {
  const hub = new Hub()
  hub.up = { ...hub.up, ms, backMs: ms }
  const line = new WsTransport('host', 'BOAT', 'ws://relay/ws', hub.connect)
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
    const theirs = new WsTransport('client', 'BOAT', 'ws://relay/ws', hub.connect)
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
  hub.up = { ...hub.up, kbit }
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
  return { host, crew, run: (s: number) => run(s, alive), watch }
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
