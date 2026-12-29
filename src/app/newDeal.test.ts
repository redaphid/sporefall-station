// Gale lobs a grenade over her shoulder, backs through the exit and is still leaning on
// the button when the cards come up. It is the same button that calls the frog with the
// till. He looks at her thumb, looks at her purse, and waits until she means it.

import { describe, expect, it } from 'vitest'
import type { CoopSample } from '../input/gamepadCoop'
import { NEW_DEAL_READ_TICKS } from '../game/systems/draft'
import { weaponStack } from '../game/systems/inventory'
import { emptyInput, type InputCmd } from '../game/types'
import type { Transport, TransportEvent } from '../net/types'
import { REST_TICKS } from './handRest'
import { HostSession } from './hostSession'
import { NetClientSession } from './netClient'
import { netGuest } from './netGuestTestkit'
import { NetHostSession } from './netHost'

const SEED = 8401
type Hands = Partial<InputCmd>

/** A run that opens on three cards, two at one screen, and everybody rich. */
const landfall = (scrip = 1000) => {
  let mine: Hands = {}
  let theirs: Hands = {}
  let t = 0
  const coop = {
    sample: (): CoopSample => ({ inputs: new Map([[1, { ...emptyInput(), ...theirs }]]), joins: t++ === 0 ? [1] : [], leaves: [], pauses: [] }),
  }
  const s = new HostSession(SEED, { sample: () => ({ ...emptyInput(), ...mine }) }, coop, 'normal', true)
  const who = (slot: number) => s.world.entities.find((e) => e.playerCtl?.playerId === slot)!.playerCtl!
  const run = (n: number, a: Hands = {}, b: Hands = {}): void => {
    ;[mine, theirs] = [a, b]
    for (let i = 0; i < n; i++) s.tick()
  }
  run(1)
  who(0).cash = who(1).cash = scrip
  return { s, who, run }
}

describe('the button that buys another three', () => {
  it('after a moment of rest, one press, one deal', () => {
    const r = landfall()
    const old = r.who(0).draft!.offer
    r.run(REST_TICKS)
    r.run(1, { special: true })
    expect(r.who(0).cash).toBe(940)
    expect(r.who(0).draft!.offer).not.toEqual(old)
  })

  it('held since before the cards, it buys nothing, however long', () => {
    const r = landfall()
    r.run(300, { special: true })
    expect(r.who(0).cash).toBe(1000)
  })

  it.each(['special', 'attack', 'interact'] as const)('a thumb that hammers %s buys nothing', (button) => {
    const r = landfall()
    for (let i = 0; i < 60; i++) r.run(2, i % 2 ? {} : { [button]: true, special: true })
    expect(r.who(0).cash).toBe(1000)
  })

  it('kept down after the first deal, or pressed again at once, it buys no second', () => {
    const r = landfall()
    r.run(REST_TICKS)
    r.run(120, { special: true })
    expect(r.who(0).cash).toBe(940)
    r.run(3)
    r.run(1, { special: true })
    expect(r.who(0).cash).toBe(940)
    r.run(REST_TICKS)
    r.run(1, { special: true })
    expect(r.who(0).cash).toBe(940 - 120)
  })

  it('fire, still going from before, takes none of the new three', () => {
    const r = landfall()
    r.run(REST_TICKS)
    r.run(1, { special: true })
    for (let i = 0; i < 20; i++) r.run(2, i % 2 ? {} : { attack: true })
    expect(r.who(0).draft).toBeDefined()
    r.run(REST_TICKS)
    r.run(1, { attack: true })
    expect(r.who(0).draft).toBeUndefined()
  })

  it('two at one screen: each presses for themselves, and pays for themselves', () => {
    const r = landfall()
    const old = r.who(0).draft!.offer
    r.run(REST_TICKS)
    r.run(1, {}, { special: true })
    expect([r.who(0).cash, r.who(1).cash]).toEqual([1000, 940])
    expect(r.who(0).draft!.offer).toEqual(old)
    expect(r.who(1).draft!.offer).not.toEqual(old)
  })

  it('the press that closed the pause is not a deal', () => {
    const r = landfall()
    r.run(REST_TICKS)
    r.s.isPaused = true
    r.run(10, { special: true })
    r.s.isPaused = false
    r.run(30, { special: true })
    expect(r.who(0).cash).toBe(1000)
  })

  it('a tape hears a pick, and tells the same evening again', () => {
    const r = landfall()
    const heard: (number | undefined)[] = []
    r.s.onTickInputs = (inputs) => heard.push(inputs.get(0)?.draftPick)
    r.run(REST_TICKS)
    r.run(1, { special: true })
    r.run(1)
    expect(heard.filter((p) => p !== undefined)).toEqual([0xe0])
  })

  it('with nothing in the purse, one press asks once, and not thirty times a second', () => {
    const r = landfall(0)
    const heard: (number | undefined)[] = []
    r.s.onTickInputs = (inputs) => heard.push(inputs.get(0)?.draftPick)
    r.run(REST_TICKS)
    r.run(60, { special: true })
    expect(heard.filter((p) => p !== undefined)).toEqual([0xe0])
  })
})

/** Two phones and nothing lost between them. */
const twoPhones = async () => {
  let toHost: (e: TransportEvent) => void = () => {}
  let toFriend: (e: TransportEvent) => void = () => {}
  const post: (() => void)[] = []
  const wire = (role: 'host' | 'client'): Transport => ({
    role,
    medium: 'online',
    maxPacket: 1200,
    start: async () => {},
    stop: async () => {},
    sendPacket: async (_p, bytes) => {
      const e = { type: 'data' as const, peer: role === 'client' ? 'friend' : 'host', bytes: bytes.slice(), datagram: false }
      post.push(() => (role === 'client' ? toHost : toFriend)(e))
    },
    on: (h) => {
      if (role === 'host') toHost = h
      else toFriend = h
      return () => {}
    },
    peers: () => [role === 'host' ? 'friend' : 'host'],
  })
  const deliver = async (): Promise<void> => {
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setImmediate(r))
      for (const one of post.splice(0)) one()
    }
  }
  let thumbs: Hands = {}
  const host = new NetHostSession(SEED, 'Tam', { sample: emptyInput }, wire('host'), 'normal', undefined, undefined, true)
  const friend = new NetClientSession('Ines', { sample: () => ({ ...emptyInput(), ...thumbs }) }, wire('client'))
  await host.start()
  await friend.start()
  toHost({ type: 'peerConnected', peer: 'friend' })
  toFriend({ type: 'peerConnected', peer: 'host' })
  await deliver()
  host.beginGame()
  await deliver()
  const run = async (n: number, hands: Hands = {}): Promise<void> => {
    thumbs = hands
    for (let i = 0; i < n; i++) {
      friend.tick()
      await deliver()
      host.tick()
      await deliver()
    }
  }
  const body = host.world.entities.find((e) => e.playerCtl?.playerId === 1)!
  return { host, friend, run, body, ctl: body.playerCtl!, seen: () => friend.peekView() }
}

describe('a friend on a phone of their own', () => {
  it('presses, pays out of their own purse, and is shown the new three', async () => {
    const p = await twoPhones()
    p.ctl.cash = 200
    p.host.self.playerCtl!.cash = 200
    await p.run(40)
    expect(p.seen().noNewDeal).toBeUndefined()
    const old = p.seen().self!.playerCtl!.draft!.offer
    await p.run(1, { special: true })
    await p.run(4)
    expect([p.ctl.cash, p.host.self.playerCtl!.cash]).toEqual([140, 200])
    const now = p.seen().self!.playerCtl!.draft!
    expect(now.offer).toEqual(p.ctl.draft!.offer)
    expect(now.offer).not.toEqual(old)
    expect(now.deals).toBe(1)
    // Their fire button rests again, on both phones, before it takes one of these.
    expect(p.seen().restless).toEqual([1])
    await p.run(1, { attack: true })
    await p.run(3)
    expect(p.ctl.draft).toBeDefined()
  })

  it('a tap that is on its way twice pays once', async () => {
    const p = await twoPhones()
    p.ctl.cash = 2000
    await p.run(40)
    await p.run(3, { draftPick: 0xe0 })
    await p.run(5)
    expect(p.ctl.cash).toBe(1940)
  })

  it('at the last second: they have eight more to read, and lose no card', async () => {
    const p = await twoPhones()
    p.ctl.cash = 60
    await p.run(40)
    while (p.host.world.tick < p.ctl.draft!.until - 4) await p.run(1)
    await p.run(1, { special: true })
    await p.run(1)
    const { until, offer, cursor } = p.ctl.draft!
    expect(until).toBeGreaterThan(p.host.world.tick + NEW_DEAL_READ_TICKS - 5)
    await p.run(NEW_DEAL_READ_TICKS + 2)
    expect((weaponStack(p.body)?.mods ?? []).map((m) => m.id)).toEqual([offer[cursor]])
  })
})

describe('a host of yesterday, who has no till', () => {
  const hud = (draft: object) => ({ huds: { 1: { cash: 900, weapon: 'rivetDriver', abilityCd: 0, bandages: 0, canister: false, draft: draft as never } } })
  const hand = { offer: ['heavy', 'bulk', 'homing'], cursor: 0, until: 600, held: 0 }

  it('is told apart by what it leaves out of the hand', async () => {
    const g = await netGuest()
    g.state(hud(hand))
    g.snap()
    expect(g.session.peekView().noNewDeal).toBe(true)
    g.state(hud({ ...hand, deals: 0 }))
    expect(g.session.peekView().noNewDeal).toBeUndefined()
    g.state({ huds: {} })
    expect(g.session.peekView().noNewDeal).toBeUndefined()
  })
})
