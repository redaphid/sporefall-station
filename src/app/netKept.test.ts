// Deck six, where Odile's grandmother had kept the linen. Three hundred shelves, and Bram has
// every one of them on his wall at home, as they were when he last looked.
//
// The question is always the same one: what is on his wall, and what is in the hall?
//
// Real sessions, the relay's own planner, the direct link over it, and floors as they come.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeEntity, type Entity } from '../game/entity'
import { mulberry32 } from '../game/rng'
import { emptyInput, type InputCmd } from '../game/types'
import { addEntity } from '../game/world'
import { toWireEntity, wireLine } from '../net/protocol/messages'
import { FakeRtcNet } from '../net/transport/fakeRtc'
import { RtcTransport } from '../net/transport/rtcTransport'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { SNAPSHOT_INTERVAL_TICKS } from '../net/types'
import { bookless } from './keptTestkit'
import { isStill, ONLINE_WINDOW, within } from './lineUp'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

const still = { sample: (): InputCmd => emptyInput() }
const open: (() => void)[] = []

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  for (const end of open.splice(0)) end()
  vi.useRealTimers()
})

interface Party {
  seed?: number
  floor?: number
  direct?: boolean
  friends?: number
  /** Neither of them knows of a book, or only this one friend does not. */
  old?: 'all' | number
}

const crewOn = async ({ seed = 11, floor = 6, direct = true, friends = 1, old }: Party = {}) => {
  let clock = 0
  let asleep = false
  const hub = new Hub()
  hub.up = { ...hub.up, ms: 20, backMs: 20 }
  const net = new FakeRtcNet()
  Object.assign(net.up, { ms: 20, roomMs: 2000 })
  const dial = (role: 'host' | 'client') => {
    const relay = new WsTransport(role, 'LINE', 'ws://relay/ws', hub.connect)
    return direct ? new RtcTransport(relay, { makePeerConnection: net.makePeerConnection }) : relay
  }
  const line = dial('host')
  const host = new NetHostSession(seed, 'Odile', still, line, 'normal', () => clock)
  open.push(() => void line.stop())
  if (old === 'all') bookless(host)
  const crew: NetClientSession[] = []
  /** Where each thing stood in the last third of a second: somebody in the hall may be
   * leaning on a cabinet right now, and a phone sees that a moment late. */
  const lately: Map<number, { x: number; y: number }>[] = []
  const alive = (): void => {
    for (const e of host.world.entities) if (e.playerCtl && e.health) e.health.hp = e.health.max
  }
  const run = async (seconds: number, each?: () => void): Promise<void> => {
    for (let t = 0; t < seconds * 30; t++) {
      clock += 1000 / 30
      if (!asleep) host.tick()
      if (host.started) alive()
      each?.()
      lately.push(new Map(host.world.entities.filter(isStill).map((e) => [e.id, { ...e.pos }])))
      if (lately.length > 10) lately.shift()
      for (const f of crew) f.tick()
      await vi.advanceTimersByTimeAsync(t % 3 === 0 ? 34 : 33)
    }
  }
  const board = async (name: string): Promise<NetClientSession> => {
    const theirs = dial('client')
    open.push(() => void theirs.stop())
    const friend = new NetClientSession(name, still, theirs, () => clock)
    crew.push(friend)
    void friend.start()
    await run(1)
    return friend
  }
  const down = async (to: number): Promise<void> => {
    while (host.world.floor < to) {
      host.world.mission.complete = host.world.mission.exitUnlocked = true
      const { exit } = host.world.level
      for (const e of host.world.entities) if (e.playerCtl) Object.assign(e.pos, { x: exit.x + 0.5, y: exit.y + 0.5 })
      await run(0.5)
    }
  }
  const start = host.start()
  await vi.advanceTimersByTimeAsync(500)
  await start
  for (let i = 0; i < friends; i++) {
    const hear = host as unknown as { handleMessage: unknown }
    const { handleMessage } = hear
    if (old === i) bookless(host)
    await board(['Bram', 'Cleo', 'Tam', 'Wren'][i])
    if (old === i) hear.handleMessage = handleMessage
  }
  host.beginGame()
  await run(0.5)
  await down(floor)
  /** Also while their phone is away. */
  const bodyOf = (slot: number): Entity => host.world.entities.find((e) => e.playerCtl?.playerId === slot)!
  const put = (e: Entity, x: number, y: number): void => {
    e.pos = { x, y }
    e.prevPos = { x, y }
  }
  const furniture = (): Entity[] => host.world.entities.filter((e) => isStill(e) && !e.dead)
  return {
    host,
    crew,
    hub,
    net,
    run,
    board,
    down,
    bodyOf,
    put,
    furniture,
    lately,
    desk: (slot = 1) => host.peersBySlot.get(slot)!.kept,
    sleep: (now: boolean) => void (asleep = now),
    /** Everybody stands in the busiest spot there is, and the locals hold their breath: they
     * bump into crates, and then a phone is a letter behind the hall. */
    gather: (): void => {
      for (const e of host.world.entities) if (e.kind === 'npc') Object.assign(e, { ai: undefined, vel: { x: 0, y: 0 }, intent: { x: 0, y: 0 } })
      const all = furniture()
      const busy = (a: Entity) => all.filter((e) => Math.abs(e.pos.x - a.pos.x) < 12 && Math.abs(e.pos.y - a.pos.y) < 7).length
      const best = all.reduce((a, b) => (busy(b) > busy(a) ? b : a))
      for (const e of host.world.entities) if (e.playerCtl) put(e, best.pos.x, best.pos.y)
    },
    /** Doors slam, shelves are shoved, crates smashed, somebody drops something. All over. */
    upheaval: (round = 0): void => {
      furniture().forEach((e, i) => {
        const what = (i + round) % 7
        if (e.id === host.world.mission.targetEntityId) return
        if (e.door) {
          if (what < 3) e.door.open = !e.door.open
        } else if (what === 0) e.dead = true
        else if (what === 1) put(e, e.pos.x + 0.25, e.pos.y)
        else if (what === 2 && e.kind === 'interactable') e.used = !e.used
      })
      const at = bodyOf(1).pos
      addEntity(host.world, makeEntity('pickup', 'pickup.grenade', at.x + 2, at.y + 1, 0.3))
    },
  }
}
type Crew = Awaited<ReturnType<typeof crewOn>>

/** What this friend's phone has otherwise than the hall is, and what of the screen it lacks.
 * Everything in the window is on it, and nothing anywhere is out of date. */
const apart = (c: Crew, slot = 1): string[] => {
  const friend = c.crew.find((f) => f.slot === slot)!
  const eyes = c.bodyOf(slot).pos
  const theirs = new Map(friend.renderView().entities.filter(isStill).map((e) => [e.id, e]))
  const out: string[] = []
  const say = (e: Entity) => `${e.archetype} ${e.pos.x.toFixed(1)},${e.pos.y.toFixed(1)}${e.door ? (e.door.open ? ' open' : ' shut') : ''}${e.used ? ' used' : ''}`
  for (const e of c.furniture()) {
    const his = theirs.get(e.id)
    theirs.delete(e.id)
    const inWindow = Math.abs(e.pos.x - eyes.x) < 24 && Math.abs(e.pos.y - eyes.y) < 16
    if (!his) {
      if (inWindow) out.push(`lacks ${say(e)}`)
      continue
    }
    const moved = [e.pos, ...c.lately.map((then) => then.get(e.id) ?? e.pos)].every((at) => Math.hypot(his.pos.x - at.x, his.pos.y - at.y) > 0.05)
    if (moved || his.archetype !== e.archetype || his.door?.open !== e.door?.open || his.door?.locked !== e.door?.locked || !!his.used !== !!e.used) out.push(`has ${say(his)} for ${say(e)}`)
  }
  for (const e of theirs.values()) out.push(`has ${say(e)}, and there is none`)
  return out
}

describe('the wall and the hall', () => {
  it.each([true, false])('Bram has everything in the window and all of it is right (direct link: %s)', async (direct) => {
    const c = await crewOn({ direct })
    c.gather()
    await c.run(3)
    expect(apart(c)).toEqual([])
    const about = c.furniture().filter((e) => Math.abs(e.pos.x - c.bodyOf(1).pos.x) < 24 && Math.abs(e.pos.y - c.bodyOf(1).pos.y) < 16)
    expect(about.length).toBeGreaterThan(110) // more than any picture ever held
    c.upheaval()
    await c.run(3)
    expect(apart(c)).toEqual([])
    expect(c.desk()!.closed).toBe(false)
  })

  it('the far end of the floor stays in the book, and is there by the time he is', async () => {
    const c = await crewOn()
    const { host, crew: [bram] } = c
    const all = c.furniture()
    // He has been everywhere once.
    for (const e of all.filter((_, i) => i % 9 === 0)) {
      c.put(c.bodyOf(1), e.pos.x, e.pos.y)
      await c.run(0.2)
    }
    await c.run(1)
    const [west, east] = [(a: Entity, b: Entity) => a.pos.x - b.pos.x, (a: Entity, b: Entity) => b.pos.x - a.pos.x].map((by) => [...c.furniture()].sort(by)[0])
    c.put(c.bodyOf(1), west.pos.x, west.pos.y)
    await c.run(1)
    const up = () => bram.renderView().entities.filter((e) => isStill(e) && e.id !== host.world.mission.targetEntityId)
    // He is elbowed off the shelf he was put on: a tile either way.
    expect(up().filter((e) => !within(e.pos, west.pos, { x: ONLINE_WINDOW.x + 1, y: ONLINE_WINDOW.y + 1 })).map((e) => e.pos)).toEqual([])
    expect(up().length).toBeLessThan(c.furniture().length - 60)
    // On a slow line his phone is rooms ahead of the last picture.
    const self = (bram as unknown as { self: Entity }).self
    let ahead = 0
    await c.run(0.5, () => {
      Object.assign(self.pos, { x: west.pos.x + 20, y: west.pos.y })
      ahead = Math.max(ahead, up().filter((e) => e.pos.x > west.pos.x + 25).length)
    })
    expect(ahead).toBeGreaterThan(5)
    c.put(c.bodyOf(1), east.pos.x, east.pos.y)
    await c.run(0.3)
    expect(apart(c)).toEqual([])
  })

  it('it was not so before there was a book', async () => {
    const c = await crewOn({ old: 'all' })
    c.gather()
    await c.run(3)
    expect(c.desk()).toBeUndefined()
    expect(apart(c).length).toBeGreaterThan(20)
    expect(apart(c).filter((l) => !l.startsWith('lacks'))).toEqual([])
  })

  it('back in a room he has left, he finds it as it is now', async () => {
    const c = await crewOn()
    c.gather()
    await c.run(2)
    const home = { ...c.bodyOf(1).pos }
    const far = c.furniture().reduce((a, b) => (Math.hypot(b.pos.x - home.x, b.pos.y - home.y) > Math.hypot(a.pos.x - home.x, a.pos.y - home.y) ? b : a))
    c.put(c.bodyOf(1), far.pos.x, far.pos.y)
    await c.run(2)
    c.upheaval(3)
    await c.run(1)
    c.put(c.bodyOf(1), home.x, home.y)
    await c.run(2)
    expect(apart(c)).toEqual([])
  })
})

// The dispatcher's list. After each of them the hall has changed behind his back.
describe('it is right again after', () => {
  const things: [string, (c: Crew) => Promise<void>][] = [
    ['new stairs', async (c) => c.down(7)],
    [
      'a dropped line, and back',
      async (c) => {
        c.hub.down = 'client'
        c.net.kill()
        c.hub.breakLines('client')
        await c.run(4)
        c.upheaval(1)
        c.hub.down = false
        await c.run(6)
      },
    ],
    [
      'walking out of the wifi',
      async (c) => {
        c.net.kill()
        c.hub.breakLines('client', { unseen: true })
        c.upheaval(1)
        await c.run(12)
      },
    ],
    [
      'the direct link is gone, and the relay carries on',
      async (c) => {
        c.net.kill()
        c.net.blocked = true
        c.upheaval(1)
        await c.run(6)
      },
    ],
    [
      'a new relay',
      async (c) => {
        c.net.kill()
        c.hub.restart()
        c.upheaval(1)
        await c.run(12)
      },
    ],
    [
      'the host was asleep for twenty seconds',
      async (c) => {
        c.sleep(true)
        await c.run(20)
        c.upheaval(1)
        c.sleep(false)
        await c.run(6)
      },
    ],
    [
      '"Run it back"',
      async (c) => {
        c.host.restart()
        await c.run(1)
        c.gather()
        await c.run(2)
      },
    ],
    [
      'a run on another station',
      async (c) => {
        c.host.restart(77)
        await c.run(1)
        c.gather()
        await c.run(2)
      },
    ],
  ]
  it.each(things)('%s', { timeout: 30_000 }, async (_, happens) => {
    const c = await crewOn()
    c.gather()
    await c.run(3)
    c.upheaval()
    await happens(c)
    await c.run(3)
    expect(c.crew[0].phase).toBe('playing')
    expect(apart(c)).toEqual([])
    expect(c.desk()).toBeDefined()
    expect(c.desk()!.closed).toBe(false)
  })

  it('and somebody who comes late has it from the beginning', async () => {
    const c = await crewOn()
    c.gather()
    await c.run(3)
    c.upheaval()
    await c.board('Cleo')
    const { x, y } = c.bodyOf(1).pos
    c.put(c.bodyOf(2), x, y)
    await c.run(3)
    expect([apart(c, 1), apart(c, 2)]).toEqual([[], []])
  })
})

describe('an older game and a newer one', () => {
  it('one friend with a book and one without, at the same host: each has what is theirs', async () => {
    const c = await crewOn({ friends: 2, old: 0 })
    c.gather()
    await c.run(3)
    c.upheaval()
    await c.run(3)
    expect([c.desk(1), c.desk(2)]).toEqual([undefined, expect.anything()])
    expect(apart(c, 2)).toEqual([])
    const lacking = apart(c, 1)
    expect(lacking.length).toBeGreaterThan(10)
    expect(lacking.filter((l) => !l.startsWith('lacks'))).toEqual([])
  })

  it('a host without the word: he leaves nothing on his wall that he was not told of just now', async () => {
    const c = await crewOn({ old: 'all' })
    c.gather()
    await c.run(2)
    c.upheaval()
    await c.run(1)
    expect(apart(c).filter((l) => !l.startsWith('lacks'))).toEqual([])
    const { snapshot } = c.crew[0].renderView()
    expect(c.host.world.tick - snapshot!.tick).toBeLessThan(10)
  })
})

describe('a thing that is pushed', () => {
  // A crate skids across the hall, and everybody watches.
  it.each([0, 0.25])('is there once, all the way, and where it stops (letters lost: %d)', async (loss) => {
    const c = await crewOn()
    c.gather()
    await c.run(3)
    c.net.lossRate = loss
    const { x, y } = c.bodyOf(1).pos
    const crate = addEntity(c.host.world, makeEntity('interactable', 'crate', x - 5, y, 0.4))
    await c.run(1)
    const seen: number[] = []
    const roads: number[] = []
    for (const [from, to, seconds] of [[-5, 5, 2], [5, 5, 1], [5, -2, 1.5], [-2, -2, 1]]) {
      const ticks = seconds * 30
      let t = 0
      await c.run(seconds, () => {
        t++
        c.put(crate, x + from + ((to - from) * t) / ticks, y)
        const his = c.crew[0].renderView().entities.filter((e) => e.archetype === 'crate' && e.id === crate.id)
        seen.push(his.length)
        if (his[0]) roads.push(Math.abs(his[0].pos.x - crate.pos.x))
      })
    }
    expect(new Set(seen)).toEqual(new Set([1]))
    expect(Math.max(...roads)).toBeLessThan(loss > 0 ? 4 : 1.6)
    c.net.lossRate = 0
    await c.run(1)
    expect(apart(c)).toEqual([])
  })
})

// The same evening twice over. In one of them nobody has heard of a book.
describe('a thing that has long stood there', () => {
  // One crate has been smouldering since supper. One is kicked, forgotten, and kicked again.
  it('smoulders, flashes and sets off, tick for tick, as it would have without a book', async () => {
    const evening = async (old?: 'all') => {
      const c = await crewOn({ old })
      c.gather()
      const { x, y } = c.bodyOf(1).pos
      const [smoulders, kicked, struck] = [-3, 0, 3].map((dy) => addEntity(c.host.world, makeEntity('interactable', 'crate', x + 2, y + dy, 0.4)))
      for (const e of [smoulders, kicked, struck]) e.vel = { x: 0, y: 0 }
      await c.run(2)
      const { book } = c.desk() ?? { book: 0 }
      // He has heard of a blow by now, so his page flashes for those and not for the pictures.
      ;(c.crew[0] as unknown as { blowsTold: boolean }).blowsTold = true
      const seen: string[] = []
      let t = 0
      await c.run(8, () => {
        t++
        const now = c.host.world.tick
        smoulders.fx = { burning: { until: now + 30 } }
        struck.status = { stun: 0, sleep: 0, hitFlashUntil: Math.floor(t / 60) % 2 ? now + 5 : 0, cloakUntil: Math.floor(t / 45) % 2 ? now + 5 : 0 }
        for (const e of [smoulders, kicked, struck]) e.health = { hp: 30, max: 30, iframes: 0 }
        if (t % 120 > 100) c.put(kicked, kicked.pos.x + 0.12, kicked.pos.y)
        const view = c.crew[0].renderView()
        const his = (e: Entity) => view.entities.find((h) => h.id === e.id)
        const live = (until = 0) => (until >= view.tick ? 'yes' : 'no')
        seen.push(`${t}: burns ${live(his(smoulders)?.fx?.burning?.until)}, at ${his(kicked)?.pos.x.toFixed(3)}, cloak ${live(his(struck)?.status?.cloakUntil)}, flash ${live(his(struck)?.status?.hitFlashUntil)}`)
      })
      await c.run(1)
      return { seen, sameBook: (c.desk()?.book ?? 0) === book, burnt: seen.filter((s) => s.includes('burns yes')).length, crates: apart(c).filter((s) => s.includes('crate')) }
    }
    const [was, is] = [await evening('all'), await evening()]
    expect(is.seen).toEqual(was.seen)
    expect(is.burnt).toBeGreaterThan(200)
    expect(new Set(is.seen.map((s) => /cloak \w+/.exec(s)![0]))).toEqual(new Set(['cloak yes', 'cloak no']))
    // Nothing in it was ever changed behind his back, or the sum would have told.
    expect(is.sameBook).toBe(true)
    expect(is.crates).toEqual([])
  })
})

describe('a thin line', () => {
  const worst = [
    [20, 60, 0],
    [50, 150, 0.2],
    [5000, 30, 0.4],
  ] as const
  it.each(worst)('%i kbit/s, %i ms away, %d of it lost: he who walks through a door sees no less than he would have', { timeout: 60_000 }, async (kbit, ms, loss) => {
    const walk = async (evening: number, old?: 'all') => {
      const c = await crewOn({ old })
      c.gather()
      await c.run(2)
      // The same moments are lost in both, whatever was being said.
      const rng = mulberry32(4 + evening)
      const lost = Array.from({ length: 5000 }, () => rng.next() < loss)
      Object.assign(c.net, { lossRate: loss, up: { ...c.net.up, kbit, ms }, drop: () => lost[c.host.world.tick] })
      const doors = c.furniture().filter((e) => e.door).sort((a, b) => a.id - b.id)
      const looks: { wrong: number; age: number }[] = []
      for (const door of doors.filter((_, i) => i % 6 === evening).slice(0, 8)) {
        c.put(c.bodyOf(1), door.pos.x, door.pos.y)
        door.door!.open = !door.door!.open
        let t = 0
        await c.run(1.5, () => {
          if (++t % 5) return
          // His screen goes where his phone thinks he is, and on a slow line that is not here yet.
          const view = c.crew[0].renderView()
          const near = (l: Entity) => within(l.pos, view.self!.pos, { x: 11.6, y: 5.6 })
          const his = new Map(view.entities.map((e) => [e.id, e]))
          const wrong = c.furniture().filter(near).filter((e) => {
            const h = his.get(e.id)
            return !h || h.door?.open !== e.door?.open
          })
          looks.push({ wrong: wrong.length, age: c.host.world.tick - c.crew[0].renderView().snapshot!.tick })
        })
      }
      return looks
    }
    // One evening proves nothing either way: which doors he takes, and which letters are
    // lost, decides half of it. So four, each through other doors in another storm.
    const evenings = async (old?: 'all') => {
      const looks: { wrong: number; age: number }[] = []
      for (const evening of [0, 1, 2, 3]) looks.push(...(await walk(evening, old)))
      const mean = (k: 'wrong' | 'age') => looks.reduce((a, l) => a + l[k], 0) / looks.length
      return { wrong: mean('wrong'), age: mean('age'), looks: looks.length }
    }
    const [was, is] = [await evenings('all'), await evenings()]
    expect(is.looks).toBe(was.looks)
    // Wrong or wanting on his screen at any moment: about one every other look. Now one in seven to one in thirty.
    expect(is.wrong, `${JSON.stringify(was)} then, ${JSON.stringify(is)} now`).toBeLessThan(was.wrong / 2)
    // No older than it was, give or take the one picture in three ticks that a lost letter
    // costs: over 24 such evenings it is older in ten, and younger in the mean.
    expect(is.age).toBeLessThanOrEqual(was.age + (loss > 0 ? 3 : 0))
  })
})

describe('a friend who is mistaken', () => {
  /** What the host holds this friend to have. */
  const inBook = (c: Crew) => [...c.desk()!.ids()].length

  it.each(['another floor', 'another run'])('and says he holds a picture he has from %s: the sum gives it away', async (from) => {
    const c = await crewOn()
    c.gather()
    await c.run(3)
    const his = (c.crew[0] as unknown as { keeper: { heard: { book: number; tick: number; sum: number } } }).keeper
    const old = { ...his.heard }
    if (from === 'another floor') await c.down(7)
    else c.host.restart()
    await c.run(1)
    c.gather()
    await c.run(3)
    const { book } = c.desk()!
    // That word as it was: it is of another book, and nobody listens.
    expect(c.desk()!.heard(old)).toBe(true)
    expect(c.desk()!.book).toBe(book)
    // And with this book's number on it, and a picture's that is on its way right now.
    c.host.tick()
    while (c.host.world.tick % SNAPSHOT_INTERVAL_TICKS !== 0) c.host.tick()
    expect(c.desk()!.heard({ ...old, book, tick: c.host.world.tick })).toBe(false)
    expect(c.desk()!.book).not.toBe(book)
    expect(inBook(c)).toBe(0)
    await c.run(3)
    expect(apart(c)).toEqual([])
    expect(c.desk()!.closed).toBe(false)
  })
})

it('the wire says the same of a thing on both sides', () => {
  const e = makeEntity('interactable', 'crate', 3.14159, 2.71828, 0.4)
  expect(wireLine(toWireEntity(e, 5))).toBe(wireLine(toWireEntity({ ...e }, 900)))
})
