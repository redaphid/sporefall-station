import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyInput } from '../game/types'
import type { SendQueue } from '../net/channel/sendQueue'
import { encodeJson } from '../net/framing/codec'
import { FakeRtcNet } from '../net/transport/fakeRtc'
import { CTL_FULL, RtcTransport } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import { MsgType, type Transport } from '../net/types'
import { WsTransport } from '../net/transport/wsTransport'
import { bookless } from './keptTestkit'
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
const evening = async (kbit: number, { ms = 30, paced = true, friends = 3, direct = false, loss = 0, book = true } = {}) => {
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
  if (!book) bookless(host)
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
  const lines = [line]
  const start = host.start()
  await vi.advanceTimersByTimeAsync(1000)
  await start
  for (const name of ['Bram', 'Cleo', 'Tam'].slice(0, friends)) {
    const theirs = dial('client')
    lines.push(theirs)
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
  const watch = async (seconds: number, each?: () => void) => {
    const had = crew.map(() => new Set<number>())
    const old = crew.map(() => 0)
    await run(seconds, () => {
      alive()
      each?.()
      crew.forEach((f, i) => {
        had[i].add(newest(f))
        old[i] = Math.max(old[i], (host.world.tick - newest(f)) / 30)
      })
    })
    return crew.map((_, i) => ({ old: old[i], perSecond: had[i].size / seconds }))
  }
  const direct3 = (): boolean => crew.every((f) => f.linkStatus().path === 'p2p')
  return { host, crew, hub, lines, net, run: (s: number) => run(s, alive), watch, direct3 }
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
    const { run, watch } = await evening(100, { paced: false, book: false })
    await run(20)
    for (const seen of await watch(10)) expect(seen.old).toBeGreaterThan(10)
  })

  // Nobody is told of the same chair ten times a second any more.
  it.each([
    [50, 2, 1.5],
    [100, 1, 4],
    [180, 0.5, 8],
  ])('and with a book of the furniture %i kbit/s go a long way: %d s old, %d pictures a second', async (kbit, oldest, least) => {
    const { run, watch } = await evening(kbit)
    await run(20)
    const seen = await watch(10)
    for (const s of seen) {
      expect(s.old).toBeLessThan(oldest)
      expect(s.perSecond).toBeGreaterThan(least)
    }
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
    // Bookless, or an answer that comes a tick later makes other letters, and others are lost.
    const [paced, plain] = [await evening(5000, { direct: true, loss, book: false }), await evening(5000, { direct: true, loss, paced: false, book: false })]
    const [now, before] = [await paced.watch(20), await plain.watch(20)]
    now.forEach((s, i) => expect(s.perSecond).toBeGreaterThanOrEqual(before[i].perSecond - fewer))
  })

  it.each([1000, 1500])('and %i bytes of news a second for each: the pictures do not stand still behind it', async (bytes) => {
    const { host, watch, direct3, net } = await evening(100, { direct: true })
    net.up.flying = 2000 // of each: together up to one and a half seconds in the modem, as in Chrome
    // The marsh by itself is not that loud. These are letters of no kind, which nobody opens.
    let owed = 0
    const seen = await watch(45, () => {
      for (owed += bytes / 30; owed >= 250; owed -= 250) {
        for (const { queue } of host.peersBySlot.values()) queue.queueReliable(new Uint8Array(250))
      }
    })
    expect(direct3()).toBe(true)
    for (const s of seen) {
      expect(s.old).toBeLessThan(5)
      expect(s.perSecond).toBeGreaterThan(0.3)
    }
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

describe('Cleo is out for good, and watches over a friend\'s shoulder', () => {
  const out = async (over: { direct: boolean; book?: boolean }) => {
    const e = await evening(5000, over)
    e.host.world.byId.get(e.host.peersBySlot.get(2)!.entityId!)!.dead = true
    await e.run(1)
    expect(e.host.world.byId.has(e.host.peersBySlot.get(2)!.entityId!)).toBe(false)
    return { ...e, look: (seconds: number) => e.watch(seconds, () => e.crew[1].watch(0)) }
  }

  it.each([50, 80])("Bram's own line is down to %i kbit/s: she has a line of her own, and sees every picture", async (kbit) => {
    const { look, net, direct3 } = await out({ direct: true, book: false })
    net.down[0] = kbit
    await look(10)
    const [bram, cleo, tam] = await look(20)
    expect(direct3()).toBe(true)
    expect(bram.perSecond).toBeLessThan(9)
    for (const seen of [cleo, tam]) {
      expect(seen.perSecond).toBeGreaterThan(9.5)
      expect(seen.old).toBeLessThan(0.3)
    }
  })

  it.each([100, 180])("the host's own line is down to %i kbit/s, by the relay: the three take turns", async (kbit) => {
    const { look, hub } = await out({ direct: false })
    hub.up = { ...hub.up, kbit }
    await look(20)
    const [bram, cleo, tam] = await look(20)
    expect(cleo.perSecond).toBeCloseTo((bram.perSecond + tam.perSecond) / 2, 0)
    expect(bram.perSecond).toBeGreaterThan(kbit / 35)
  })

  it("the host's own line is down to 180 kbit/s, on direct links: the living do not go short for her", async () => {
    const { look, net } = await out({ direct: true })
    net.up.kbit = 180
    await look(20)
    const [bram, cleo, tam] = await look(20)
    expect((bram.perSecond + tam.perSecond) / 2).toBeGreaterThan(5)
    expect(cleo.perSecond).toBeGreaterThan(5)
  })
})

describe('leaving, with a great deal still to say', () => {
  /** What Odile's phone has for Bram stays on it so long, or what Bram's has for Odile. */
  const stuffed = async (whose: 'host' | 'friend', ms: number) => {
    const e = await evening(5000, { direct: true })
    const offers = e.net.pcs.filter((pc) => pc.localDescription?.type === 'offer')
    const [toBram] = whose === 'host' ? offers : [offers[0].remote!]
    const lane = toBram.channels.find((ch) => ch.reliable)!
    lane.clogMs = ms
    const { queue } = whose === 'host' ? e.host.peersBySlot.get(1)! : (e.crew[0] as unknown as { queue: SendQueue })
    for (let i = 0; i < 60; i++) queue.queueReliable(encodeJson(MsgType.Events, { tick: e.host.world.tick, events: [] }))
    for (let i = 0; i < 200 && lane.bufferedAmount <= CTL_FULL; i++) queue.queueReliable(encodeJson(MsgType.Events, { tick: i, events: [] }))
    await vi.advanceTimersByTimeAsync(0)
    expect(lane.bufferedAmount).toBeGreaterThan(CTL_FULL)
    let there = false
    void queue.flushed().then(() => (there = true))
    await vi.advanceTimersByTimeAsync(0)
    expect(there, 'some of it has not even been given to the line').toBe(false)
    return { ...e, there: () => there }
  }
  /** After how many ms each of these is so, or never within three seconds. */
  const after = async (...so: (() => boolean)[]): Promise<number[]> => {
    const at = so.map(() => Infinity)
    for (let ms = 0; ms < 3000; ms += 10) {
      so.forEach((is, i) => at[i] === Infinity && is() && (at[i] = ms))
      await vi.advanceTimersByTimeAsync(10)
    }
    return at
  }
  const told = (f: NetClientSession) => () => f.menuTitle() === 'HOST LEFT'
  /** What the crew hears of Bram: is it that Bram left, or only that Bram is quiet? */
  const left = (host: NetHostSession): boolean =>
    (host as unknown as { crewLines(): { slot: number; left?: boolean }[] }).crewLines().some((l) => l.slot === 1 && l.left)
  const DARK = 60_000

  it('"Main menu" takes a host half a second, however dark a friend\'s phone; the others hear it at once', async () => {
    const { host, crew } = await stuffed('host', DARK)
    let gone = false
    void host.close().then(() => (gone = true))
    const [home, bram, ...others] = await after(() => gone, ...crew.map(told))
    expect(home).toBeLessThanOrEqual(510)
    expect(bram, 'by the relay, once it hangs up').toBeLessThanOrEqual(home + 50)
    for (const ms of others) expect(ms).toBeLessThanOrEqual(50)
  })

  it('no longer than the line takes, where it only is slow', async () => {
    const { host, crew } = await stuffed('host', 100)
    let gone = false
    void host.close().then(() => (gone = true))
    for (const ms of await after(() => gone, ...crew.map(told))) expect(ms).toBeLessThanOrEqual(150)
  })

  it.each([DARK, 100])('the host\'s page goes: everybody hears it at once (%i ms in the lane)', async (ms) => {
    const { host, crew, lines } = await stuffed('host', ms)
    host.sayBye()
    void lines[0].stop(true)
    for (const ms of await after(...crew.map(told))) expect(ms).toBeLessThanOrEqual(50)
  })

  it('and when the relay is out of it, by the direct link', async () => {
    const { host, crew, lines, hub } = await stuffed('host', 100)
    hub.breakLines('client')
    host.sayBye()
    void lines[0].stop(true)
    for (const ms of await after(...crew.map(told))) expect(ms).toBeLessThanOrEqual(150)
  })

  it.each([
    [DARK, 510, 560],
    [100, 150, 450],
  ])('"Main menu" takes a friend as long as that (%i ms in the lane), and the host knows', async (ms, ours, theirs) => {
    const { host, crew } = await stuffed('friend', ms)
    let gone = false
    void crew[0].close().then(() => (gone = true))
    const [home, struck] = await after(() => gone, () => !host.peersBySlot.has(1))
    expect(home).toBeLessThanOrEqual(ours)
    expect(struck).toBeLessThanOrEqual(theirs)
    expect(left(host)).toBe(ms !== DARK)
  })

  it('a friend\'s page goes: they left, and did not just go quiet', async () => {
    const { host, crew, lines } = await stuffed('friend', 100)
    crew[0].sayBye()
    void lines[1].stop(true)
    const [struck] = await after(() => !host.peersBySlot.has(1))
    expect(struck).toBeLessThanOrEqual(300)
    expect(left(host)).toBe(true)
  })
})
