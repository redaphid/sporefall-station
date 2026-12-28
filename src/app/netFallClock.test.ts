// "How long have I got?" It is the first thing anybody asks from the floor, and for
// a year of evenings only one phone on the sofa could answer.
//
// Cleo hosts. Bram falls, and Odile is the one who might come. Real sessions over
// the relay's own planner; what Bram reads is held against what Cleo's station knows.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Entity } from '../game/entity'
import { kill } from '../game/systems/combat'
import { nextFloor } from '../game/systems/missions'
import { REVIVE_TICKS } from '../game/systems/interaction'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, SIM_RATE } from '../game/types'
import type { RunMode } from '../game/world'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { downedText } from '../ui/downedModel'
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
    kill(world, body(1))
    await step(300, all)
    expect(truth(1)).toMatch(/^A teammate can get you up, or you'll get up in (19|20)s, minus guns and scrip$/)
    expect(card(bram.peekView())).toMatch(/^A teammate can get you up, or you'll get up in (19|20)s, minus guns and scrip$/)
    // And then Odile, and the same number is a different matter.
    kill(world, body(2))
    await step(30, all)
    expect(card(bram.peekView())).toMatch(/^A teammate must reach you in (18|19)s, or you die for good$/)
    expect(card(odile.peekView())).toMatch(/^A teammate must reach you in (28|29|30)s, or you die for good$/)
    await step(600, all)
    expect(body(1)).toBeUndefined()
    expect(card(bram.peekView())).toBe('Nobody can revive you now. Your team plays on')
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
    kill(world, body(1))
    await step(150, all)
    const post = { ...body(2).pos }
    body(2).pos = { x: body(1).pos.x + 1, y: body(1).pos.y }
    await step(REVIVE_TICKS - 20, all)
    expect(card(bram.peekView())).toBe('A teammate is getting you up, minus guns and scrip')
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

describe('the last revive goes to somebody else', () => {
  it('whoever is down already still gets up, and is told so to the end', async () => {
    const { crew: [bram], step, world, body, truth, all } = await station(['Bram', 'Odile'])
    world.revivesLeft = 1
    kill(world, body(1))
    await step(300, all)
    kill(world, body(2))
    body(0).pos = { x: body(2).pos.x + 1, y: body(2).pos.y }
    await step(REVIVE_TICKS + 15, all)
    expect(world.revivesLeft).toBe(0)
    expect(body(2).playerCtl!.downed).toBeUndefined()
    expect(card(bram.peekView())).toMatch(/^A teammate can get you up, or you'll get up in \d+s, minus guns and scrip$/)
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

