// "How long have I got?" It is the first thing anybody asks from the floor, and for
// a year of evenings only one phone on the sofa could answer.
//
// Cleo hosts. Bram falls, and Odile is the one who might come. Real sessions over
// the relay's own planner; what Bram reads is held against what Cleo's station knows.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Entity } from '../game/entity'
import { TIDE_FLOOD, TIDE_PERIOD } from '../game/floorModifiers'
import { kill } from '../game/systems/combat'
import { nextFloor } from '../game/systems/missions'
import { REVIVE_TICKS } from '../game/systems/interaction'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, SIM_RATE } from '../game/types'
import type { RunMode } from '../game/world'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { downedText } from '../ui/downedModel'
import { handSecondsLeft } from '../ui/draftScreen'
import type { Ticket } from './keptPlace'
import { WAITING_AFTER_TICKS } from './linkHealth'
import { NetClientSession } from './netClient'
import { netGuest, SELF } from './netGuestTestkit'
import { NetHostSession } from './netHost'
import type { RenderView } from './session'

let clock = 0
const still = { sample: () => emptyInput() }
const open: (() => void)[] = []

beforeEach(() => {
  clock = 0
  vi.useFakeTimers()
})
afterEach(() => {
  for (const close of open.splice(0)) close()
  vi.useRealTimers()
})

/** The seconds in a line, if it names any. */
const said = (line: string | undefined): number | undefined => {
  const n = line?.match(/ in (-?\d+)s/)
  return n ? Number(n[1]) : undefined
}
const card = (v: RenderView): string | undefined => downedText(v, v.fallLeft)

const station = async (names: string[], { mode = 'normal', lagMs = 0 }: { mode?: RunMode; lagMs?: number } = {}) => {
  const hub = new Hub(lagMs)
  const line = new WsTransport('host', 'AF98', 'ws://relay/ws', hub.connect)
  const host = new NetHostSession(3, 'Cleo', still, line, mode, () => clock, (seed) => worldFromRows(walledRoom(60, 40), { seed, hostile: false }))
  await host.start()
  open.push(() => void line.stop())
  const join = async (name: string, ticket?: Ticket) => {
    const wire = new WsTransport('client', 'AF98', 'ws://relay/ws', hub.connect)
    const me = new NetClientSession(name, still, wire, () => clock, ticket && { ticket, keep: () => {}, forget: () => {} })
    await me.start()
    open.push(() => void wire.stop())
    await vi.advanceTimersByTimeAsync(50 + 4 * lagMs)
    return me
  }
  const crew: NetClientSession[] = []
  for (const name of names) crew.push(await join(name))
  /** The state letters written since the last look. */
  let letters = 0
  const desk = host as unknown as { stateMsg(): unknown }
  const write = desk.stateMsg.bind(host)
  desk.stateMsg = () => (letters++, write())
  host.beginGame()
  const { world } = host
  world.mode = mode
  const body = (slot: number): Entity => world.entities.find((e) => e.playerCtl?.playerId === slot)!
  ;[0, 1, 2, 3].forEach((slot) => body(slot) && Object.assign(body(slot), { pos: { x: 5 + slot * 12, y: 6 }, prevPos: { x: 5 + slot * 12, y: 6 } }))
  /** One tick on each phone that is awake, a thirtieth of a second. */
  const step = async (ticks: number, awake: (NetHostSession | NetClientSession)[], look: () => void = () => {}): Promise<void> => {
    for (let i = 0; i < ticks; i++) {
      clock += 1000 / SIM_RATE
      for (const s of awake) s.tick()
      await vi.advanceTimersByTimeAsync(1000 / SIM_RATE)
      look()
    }
  }
  /** What the host's phone would have shown this player, had it been theirs. */
  const truth = (slot: number): string | undefined => {
    const self = body(slot)
    return downedText({ ...host.peekView(), self }, self.playerCtl!.downed?.bleedTicks)
  }
  await step(20, [host, ...crew])
  return { hub, host, crew, join, step, world, body, truth, all: [host, ...crew], letters: () => letters }
}

/** Something to lose. A guest learns of it from the host, like everything else. */
const load = (e: Entity): void => {
  e.playerCtl!.cash = 40
  e.loadout!.inventory[0].mods = [{ id: 'rapid', stacks: 1 }]
}

describe('on the floor, with somebody else hosting', () => {
  it('counts the same seconds the host does, from the first moment to the last', async () => {
    const { crew: [bram], step, world, body, truth, all } = await station(['Bram', 'Odile'])
    kill(world, body(1))
    const seen: number[] = []
    let late = 0
    await step(1000, all, () => {
      const mine = card(bram.peekView())
      if (!bram.peekView().self?.playerCtl?.downed) return
      const n = said(mine)
      if (n === undefined) return void late++
      seen.push(n)
      const theirs = said(truth(1))
      if (theirs !== undefined) expect(Math.abs(n - theirs)).toBeLessThanOrEqual(1)
    })
    // One snapshot can be ahead of the letter with the number in it. No more.
    expect(late).toBeLessThanOrEqual(3)
    expect(seen[0]).toBe(30)
    expect(seen.at(-1)).toBeLessThanOrEqual(1)
    expect([...new Set(seen)]).toEqual([...new Set(seen)].sort((a, b) => b - a))
    expect(new Set(seen).size).toBeGreaterThanOrEqual(30)
    expect(card(bram.peekView())).toBeUndefined()
    expect(body(1).dead).toBeFalsy()
  })

  it('says it in the host\'s own words', async () => {
    const { crew: [bram, odile], step, world, body, truth, all } = await station(['Bram', 'Odile'])
    load(body(1))
    kill(world, body(1))
    await step(300, all)
    expect(truth(1)).toMatch(/^A teammate can get you up, or you'll get up in (19|20)s, minus mods and scrip$/)
    expect(card(bram.peekView())).toMatch(/^A teammate can get you up, or you'll get up in (19|20)s, minus mods and scrip$/)
    // And then Odile, and the same number is a different matter.
    kill(world, body(2))
    await step(30, all)
    expect(card(bram.peekView())).toMatch(/^A teammate must reach you in (18|19)s, or you're out for this floor$/)
    expect(card(odile.peekView())).toMatch(/^A teammate must reach you in (28|29|30)s, or you're out for this floor$/)
    await step(600, all)
    expect(body(1)).toBeUndefined()
    expect(card(bram.peekView())).toBe('You come back when your team takes the exit, minus guns and scrip')
    expect(said(card(odile.peekView()))).toBeGreaterThan(5)
  })

  it('costs one letter for the fall, and nothing for lying there', async () => {
    const quiet = await station(['Bram'])
    const before = quiet.letters()
    await quiet.step(600, quiet.all)
    const usual = quiet.letters() - before

    const { step, world, body, all, letters } = await station(['Bram'])
    const from = letters()
    kill(world, body(1))
    await step(600, all)
    expect(letters() - from).toBe(usual + 1)
  })
})

describe('somebody comes', () => {
  it('the clock stands while they are at it, and goes on from there, the moment they step away', async () => {
    const { crew: [bram], step, world, body, truth, all } = await station(['Bram', 'Odile'])
    load(body(1))
    kill(world, body(1))
    await step(150, all)
    const post = { ...body(2).pos }
    body(2).pos = { x: body(1).pos.x + 1, y: body(1).pos.y }
    await step(REVIVE_TICKS - 20, all)
    expect(card(bram.peekView())).toBe('A teammate is getting you up, minus mods and scrip')
    body(2).pos = post
    // Not half a second later, with the next round of the news.
    const wrong: unknown[] = []
    await step(12, all, () => {
      const mine = card(bram.peekView())
      if (mine?.startsWith('A teammate is getting')) return
      if (said(mine) === undefined || Math.abs(said(mine)! - said(truth(1))!) > 1) wrong.push([mine, truth(1)])
    })
    expect(wrong.length).toBeLessThanOrEqual(1)
    expect(said(card(bram.peekView()))).toBe(said(truth(1)))
    expect(said(truth(1))).toBeGreaterThanOrEqual(24)
  })

  it('a friend who cannot make up their mind does not flood a slow line', async () => {
    const { step, world, body, all, letters } = await station(['Bram', 'Odile'])
    kill(world, body(1))
    await step(30, all)
    const [away, here] = [{ ...body(2).pos }, { x: body(1).pos.x + 1, y: body(1).pos.y }]
    const from = letters()
    for (let i = 0; i < 10; i++) {
      body(2).pos = { ...here }
      await step(15, all)
      body(2).pos = { ...away }
      await step(15, all)
    }
    // Twenty rounds of the news in ten seconds, and one letter for each time they left.
    expect(letters() - from).toBeLessThanOrEqual(20 + 10)
  })
})

describe('somebody was not looking', () => {
  it('back from a closed page while the body lies there: the number is on the first card', async () => {
    const { host, crew: [bram, odile], join, step, world, body, truth } = await station(['Bram', 'Odile'])
    const token = host.peersBySlot.get(1)!.token
    kill(world, body(1))
    await step(60, [host, bram, odile])
    bram.sayBye = () => {}
    await bram.close()
    await step(200, [host, odile])
    const again = await join('Bram', { slot: 1, token })
    const cards: (string | undefined)[] = []
    await step(6, [host, odile, again], () => {
      if (again.peekView().self?.playerCtl?.downed) cards.push(card(again.peekView()))
    })
    expect(cards.length).toBeGreaterThan(0)
    expect(cards.filter((c) => said(c) === undefined)).toEqual([])
    expect(Math.abs(said(cards.at(-1))! - said(truth(1))!)).toBeLessThanOrEqual(1)
  })

  it('the host\'s phone goes dark: the number stands, and goes on from where it stood', async () => {
    const { host, crew: [bram, odile], step, world, body, truth, all } = await station(['Bram', 'Odile'])
    kill(world, body(1))
    await step(300, all)
    const then = said(truth(1))!
    await step(WAITING_AFTER_TICKS + 5, [bram, odile])
    const stands = said(card(bram.peekView()))!
    expect(bram.peekView().waiting).toBeDefined()
    expect(then - stands).toBeLessThanOrEqual(WAITING_AFTER_TICKS / SIM_RATE + 1)
    await step(3000, [bram, odile])
    expect(said(card(bram.peekView()))).toBe(stands)
    await step(6, [host, bram, odile])
    expect(Math.abs(said(card(bram.peekView()))! - said(truth(1))!)).toBeLessThanOrEqual(1)
  })
})

/** Every clock on a friend's phone reads the host's ticks. After a break it is let in
 * again before the first picture comes, and for that moment nobody has told it the time. */
describe('let in again, and no picture yet', () => {
  type Night = Awaited<ReturnType<typeof station>>
  /** Twenty-five minutes in: a clock that has forgotten the hour is far out by now. */
  const LATE = 25 * 60 * SIM_RATE
  const pack = (tick: number) => ({ kind: 'hunted' as const, since: tick, huntAt: tick + 40 * SIM_RATE })
  const breaks: [string, (n: Night) => Promise<void>][] = [
    ["Cleo's line blinks", async ({ hub }) => hub.breakLines('host')],
    ['his own line blinks', async ({ hub }) => hub.breakLines('client')],
    ["Cleo looks at another app, and the line goes while they're at it", async ({ hub, step, crew }) => {
      await step(150, crew)
      hub.breakLines('host')
      await step(90, crew)
    }],
  ]
  /** Break the line, and write down what the phone says until it is all over. */
  const watch = async (night: Night, happens: (n: Night) => Promise<void>, says: (v: RenderView) => number | undefined) => {
    const { crew: [bram], step, all } = night
    const seen: (number | undefined)[] = [says(bram.peekView())]
    let blind = 0
    const look = (): void => {
      const v = bram.peekView()
      if (bram.phase === 'playing' && v.snapshot!.tick < 0) blind++
      seen.push(says(v))
    }
    await happens({ ...night, step: (n, awake) => step(n, awake, look) })
    await step(240, all, look)
    // Or this has shown nothing.
    expect(blind).toBeGreaterThan(0)
    expect(bram.phase).toBe('playing')
    return seen
  }
  /** A countdown only ever goes down. It may take back the two seconds it went on for
   * before it was clear that Cleo's station had stopped. */
  const goesDown = (seen: (number | undefined)[], slack = WAITING_AFTER_TICKS / SIM_RATE): void => {
    expect(seen.filter((n) => n === undefined)).toEqual([])
    seen.forEach((n, i) => i && expect(n! - seen[i - 1]!).toBeLessThanOrEqual(slack))
    expect(Math.max(...(seen as number[]))).toBeLessThanOrEqual(seen[0]! + slack)
  }

  it.each(breaks)('on the floor: %s', async (_, happens) => {
    const night = await station(['Bram', 'Odile'])
    night.world.tick = LATE
    await night.step(30, night.all)
    kill(night.world, night.body(1))
    await night.step(120, night.all)
    goesDown(await watch(night, happens, (v) => said(card(v))))
    expect(Math.abs(said(card(night.crew[0].peekView()))! - said(night.truth(1))!)).toBeLessThanOrEqual(1)
  })

  it.each(breaks)('with a hand of cards open: %s', async (_, happens) => {
    const night = await station(['Bram', 'Odile'])
    night.world.tick = LATE
    const until = LATE + 40 * SIM_RATE
    night.body(1).playerCtl!.draft = { offer: ['frozen', 'explosive', 'ricochet'], until, cursor: 0, held: 0 }
    await night.step(60, night.all)
    expect(night.crew[0].peekView().self!.playerCtl!.draft?.until).toBe(until)
    goesDown(await watch(night, happens, (v) => handSecondsLeft(until, v)))
  })

  it.each(breaks)('with a pack on the way: %s', async (_, happens) => {
    const night = await station(['Bram', 'Odile'])
    night.world.tick = LATE
    night.world.modifier = pack(LATE)
    await night.step(60, night.all)
    goesDown(await watch(night, happens, (v) => (v.modifier as { huntIn?: number } | undefined)?.huntIn))
  })

  it.each(breaks)('the tide does not go out for a moment: %s', async (_, happens) => {
    const night = await station(['Bram', 'Odile'])
    night.world.modifier = { kind: 'bogTide', since: 0 }
    // The water has just come in, and stays longer than any of this takes.
    night.world.tick = LATE - (LATE % TIDE_PERIOD) + TIDE_PERIOD - TIDE_FLOOD
    const tide = night.world.tick
    await night.step(30, night.all)
    const seen = await watch(night, async (n) => {
      await happens(n)
      night.world.tick = tide + 30
    }, (v) => Number((v.modifier as { flooded?: boolean }).flooded))
    // It may have turned by the end. It does not turn twice.
    expect(seen.map(Number).join('')).toMatch(/^1+0*$/)
  })

  it('somebody new hears of the pack before they have seen the place: no number is made up', async () => {
    vi.useRealTimers()
    const g = await netGuest()
    g.state({ modifier: pack(LATE) })
    expect(g.session.peekView().modifier).toBeUndefined()
    g.snap()
    expect(g.session.peekView().modifier).toMatchObject({ kind: 'hunted' })
  })

  it("the last run's hour is not this one's", async () => {
    vi.useRealTimers()
    const g = await netGuest()
    g.state({ modifier: pack(900) })
    g.snap()
    expect(g.session.peekView().modifier).toMatchObject({ huntIn: 40 })
    g.startRun(1)
    g.state({ modifier: pack(0) })
    expect(g.session.peekView().modifier).toBeUndefined()
  })
})

describe('the last revive goes to somebody else', () => {
  it('whoever is down already still gets up, and is told so to the end', async () => {
    const { crew: [bram], step, world, body, truth, all } = await station(['Bram', 'Odile'])
    world.revivesLeft = 1
    load(body(1))
    kill(world, body(1))
    await step(300, all)
    kill(world, body(2))
    body(0).pos = { x: body(2).pos.x + 1, y: body(2).pos.y }
    await step(REVIVE_TICKS + 15, all)
    expect(world.revivesLeft).toBe(0)
    expect(body(2).playerCtl!.downed).toBeUndefined()
    expect(card(bram.peekView())).toMatch(/^A teammate can get you up, or you'll get up in \d+s, minus mods and scrip$/)
    expect(truth(1)).toMatch(/^A teammate can get you up/)
    await step(600, all)
    expect(body(1).dead).toBeFalsy()
    expect(body(1).playerCtl!.downed).toBeUndefined()
    expect(card(bram.peekView())).toBeUndefined()
  })
})

describe('the next floor', () => {
  it('has everybody on their feet, and nothing left over from the last one', async () => {
    const { crew: [bram], step, world, body, all } = await station(['Bram', 'Odile'])
    kill(world, body(1))
    await step(60, all)
    nextFloor(world)
    const over: unknown[] = []
    await step(40, all, () => bram.peekView().floor === 2 && bram.peekView().fallLeft !== undefined && over.push(bram.peekView().fallLeft))
    expect(over).toEqual([])
    expect(bram.peekView().floor).toBe(2)
    // They land side by side, which is already a rescue. A second fall, further on,
    // has its own thirty seconds.
    body(1).pos.x += 9
    kill(world, body(1))
    await step(12, all)
    expect(said(card(bram.peekView()))).toBeGreaterThanOrEqual(29)
  })
})

describe('what a host may send', () => {
  beforeEach(() => void vi.useRealTimers())
  const HUD = { cash: 0, weapon: 'fists', abilityCd: 0, bandages: 0, canister: false }
  const fallen = async (hud: object) => {
    const g = await netGuest()
    g.snap()
    // The body lies there: the flag, and no more than the flag.
    const down = (): void => void Object.assign(g.session.peekView().self!.playerCtl!, { downed: { bleedTicks: 900, reviveProgress: 0 } })
    g.state({ huds: { 1: { ...HUD, ...hud } } })
    down()
    return { ...g, now: () => (down(), g.session.peekView()) }
  }

  it('no number at all, from an older one: "on your own", and nothing made up', async () => {
    const { now } = await fallen({})
    expect(now().fallLeft).toBeUndefined()
    expect(card(now())).not.toMatch(/\d/)
  })

  it('a tick that is past: "soon", never minus three', async () => {
    const { now } = await fallen({ fallEnds: 1 })
    expect(now().self!.id).toBe(SELF)
    expect(now().fallLeft).toBeLessThan(0)
    expect(card(now())).toMatch(/get up on your own soon/)
  })

  it('nonsense: no number', async () => {
    for (const fallEnds of ['12', null, {}, []]) {
      const { now } = await fallen({ fallEnds })
      expect(card(now())).not.toMatch(/\d|NaN|soon/)
    }
  })

  it('a number for somebody on their feet is nobody\'s business', async () => {
    const g = await netGuest()
    g.snap()
    g.state({ huds: { 1: { ...HUD, fallEnds: 5000 } } })
    expect(g.session.peekView().fallLeft).toBeUndefined()
  })
})

