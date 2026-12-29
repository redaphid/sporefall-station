// The frog with the till has stood behind his counter since the station fell, with three
// thousand scrip going past him every evening and nobody ever stopping. Tonight Bram gets
// three cards that do nothing on a ram, and puts sixty on the counter.

import { describe, expect, it } from 'vitest'
import { MODS } from '../data/mods'
import type { DraftHand, Entity } from '../entity'
import { spawnPlayer } from '../player'
import { populateWorld } from '../populate'
import { mulberry32 } from '../rng'
import { deserializeWorld, serializeWorld } from '../serialize'
import { playerSpawnPoint } from '../spawnPlacement'
import { expectWorldEqual } from '../testkit'
import { emptyInput, type InputCmd } from '../types'
import { createWorld, tickWorld, type World } from '../world'
import {
  dealFloorDraft,
  dealOpeningDraft,
  DRAFT_TICKS,
  draftOffer,
  NEW_DEAL,
  NEW_DEAL_READ_TICKS,
  NEW_DEAL_SCRIP,
  newDealPick,
  newDealPrice,
} from './draft'
import { weaponStack } from './inventory'
import { setupFloor } from './missions'

const player = (w: World, id = 0): Entity => w.entities.find((e) => e.playerCtl?.playerId === id)!
const hand = (w: World, id = 0): DraftHand => player(w, id).playerCtl!.draft!
const step = (w: World, cmds: Record<number, Partial<InputCmd>> = {}): void =>
  tickWorld(w, new Map(Object.entries(cmds).map(([k, c]) => [Number(k), { ...emptyInput(), ...c }])))

/** A real floor, everybody on it, and the hand of the floor before in front of them. */
const dealt = (purses: number[], { floor = 2, seed = 7 } = {}): World => {
  const w = createWorld(seed, floor)
  populateWorld(w)
  setupFloor(w)
  purses.forEach((cash, i) => {
    const at = playerSpawnPoint(w.level, i)
    spawnPlayer(w, i, at.x, at.y).playerCtl!.cash = cash
  })
  dealFloorDraft(w, floor - 1)
  return deserializeWorld(serializeWorld(w))
}

describe('another three, for sixty', () => {
  it('takes the price, and lays down three that are none of the three before', () => {
    const w = dealt([100])
    const old = [...hand(w).offer]
    step(w, { 0: { draftPick: newDealPick(hand(w)) } })
    expect(player(w).playerCtl!.cash).toBe(100 - NEW_DEAL_SCRIP)
    const { offer, deals, cursor } = hand(w)
    expect(offer).toHaveLength(3)
    expect(new Set([...old, ...offer]).size).toBe(6)
    expect(offer.every((id) => id in MODS)).toBe(true)
    expect(deals).toBe(1)
    expect(cursor).toBeGreaterThanOrEqual(0)
    expect(weaponStack(player(w))?.mods ?? []).toEqual([])
  })

  it('never one of those just given back, whatever the evening', () => {
    for (let seed = 0; seed < 40; seed++) {
      const w = dealt([10_000], { seed })
      for (let i = 0; i < 5; i++) {
        const old = hand(w).offer
        step(w, { 0: { draftPick: newDealPick(hand(w)) } })
        expect(hand(w).offer.filter((id) => old.includes(id)), `seed ${seed}`).toEqual([])
      }
    }
  })

  it.each([
    [59, 0],
    [60, 1],
    [179, 1],
    [180, 2],
    [419, 2],
    [420, 3],
    [2879, 5],
  ])('with %i scrip it is %i new deals: 60, 120, 240, and so on', (purse, deals) => {
    const w = dealt([purse])
    for (let i = 0; i < 12; i++) step(w, { 0: { draftPick: newDealPick(hand(w)) } })
    expect(hand(w).deals ?? 0).toBe(deals)
    expect(player(w).playerCtl!.cash).toBe(purse - 60 * (2 ** deals - 1))
  })

  it('costs sixty again with the next floor', () => {
    const w = dealt([1000])
    step(w, { 0: { draftPick: newDealPick(hand(w)) } })
    step(w, { 0: { draftPick: 0 } })
    dealFloorDraft(w, 2)
    expect(hand(w).deals).toBeUndefined()
    expect(newDealPrice(hand(w))).toBe(60)
  })

  it.each([NaN, -5, 0, 59.99])('a purse of %s buys nothing and the hand stays as it lies', (cash) => {
    const w = dealt([0])
    player(w).playerCtl!.cash = cash
    const before = structuredClone(hand(w))
    step(w, { 0: { draftPick: NEW_DEAL } })
    expect({ ...hand(w), held: before.held }).toEqual(before)
    expect(player(w).playerCtl!.cash).toBe(cash)
  })

  it('one tap that is heard twice pays once', () => {
    const w = dealt([2000])
    const tap = newDealPick(hand(w))
    step(w, { 0: { draftPick: tap } })
    const offer = hand(w).offer
    for (let i = 0; i < 5; i++) step(w, { 0: { draftPick: tap } })
    expect(player(w).playerCtl!.cash).toBe(2000 - 60)
    expect(hand(w).offer).toEqual(offer)
  })

  it.each([3, 100, NEW_DEAL - 1, NEW_DEAL + 1, 0xfe, 0xff, NEW_DEAL + 0.5, -1])('a pick of %s is neither a card nor a deal', (draftPick) => {
    const w = dealt([2000])
    const offer = hand(w).offer
    step(w, { 0: { draftPick } })
    expect(hand(w).offer).toEqual(offer)
    expect(player(w).playerCtl!.cash).toBe(2000)
  })

  it('whoever lies on the floor, or has no hand, pays for nothing', () => {
    const w = dealt([500, 500])
    player(w).playerCtl!.downed = { bleedTicks: 300, reviveProgress: 0 }
    delete player(w, 1).playerCtl!.draft
    step(w, { 0: { draftPick: NEW_DEAL }, 1: { draftPick: NEW_DEAL } })
    expect([player(w), player(w, 1)].map((p) => p.playerCtl!.cash)).toEqual([500, 500])
  })
})

describe('whose purse, whose cards', () => {
  it('one pays, and the friend beside them keeps both their scrip and their cards', () => {
    const w = dealt([300, 300])
    const theirs = structuredClone(hand(w, 1))
    step(w, { 0: { draftPick: newDealPick(hand(w)) } })
    expect(player(w, 1).playerCtl!.cash).toBe(300)
    expect(hand(w, 1).offer).toEqual(theirs.offer)
    expect(hand(w, 1).until).toBe(theirs.until)
    expect(hand(w).offer).not.toEqual(theirs.offer)
  })

  it('two who pay at the same point get the same three', () => {
    const w = dealt([300, 300])
    step(w, { 0: { draftPick: NEW_DEAL } })
    step(w)
    step(w, { 1: { draftPick: NEW_DEAL } })
    expect(hand(w, 1).offer).toEqual(hand(w).offer)
  })
})

describe('the pick is never lost', () => {
  it('leaves eight seconds to read, and never gives the whole clock back', () => {
    const early = dealt([100])
    const until = hand(early).until
    step(early, { 0: { draftPick: NEW_DEAL } })
    expect(hand(early).until).toBe(until)

    const late = dealt([100])
    while (late.tick < until - 1) step(late)
    const at = late.tick
    step(late, { 0: { draftPick: NEW_DEAL } })
    expect(hand(late).until).toBe(at + NEW_DEAL_READ_TICKS)
    expect(NEW_DEAL_READ_TICKS).toBeLessThan(DRAFT_TICKS)
  })

  it('on the very tick the clock runs out, the deal comes first and the card after it', () => {
    const w = dealt([100])
    while (w.tick < hand(w).until) step(w)
    step(w, { 0: { draftPick: NEW_DEAL } })
    const offer = hand(w).offer
    const cursor = hand(w).cursor
    while (hand(w)) step(w)
    expect(weaponStack(player(w))!.mods!.map((m) => m.id)).toEqual([offer[cursor]])
  })

  it('a friend takes the stairs: they get one of the new three, and then a new hand', () => {
    const w = dealt([100])
    step(w, { 0: { draftPick: NEW_DEAL } })
    const { offer, cursor } = hand(w)
    dealFloorDraft(w, 2)
    expect(weaponStack(player(w))!.mods!.map((m) => m.id)).toEqual([offer[cursor]])
    expect(hand(w).deals).toBeUndefined()
  })

  it('a trigger or a stick still held from before takes none of the new ones', () => {
    const w = dealt([100])
    step(w)
    step(w, { 0: { draftPick: NEW_DEAL, attack: true, moveX: 1 } })
    const { cursor } = hand(w)
    for (let i = 0; i < 10; i++) step(w, { 0: { attack: true, moveX: 1 } })
    expect(hand(w).cursor).toBe(cursor)
    step(w)
    step(w, { 0: { attack: true } })
    expect(hand(w)).toBeUndefined()
  })
})

describe('a press already on its way', () => {
  it('lands on the new cards in the very next tick, and takes none of them', () => {
    const w = dealt([100])
    step(w)
    step(w, { 0: { draftPick: NEW_DEAL } })
    step(w, { 0: { attack: true } })
    step(w, { 0: { attack: true } })
    expect(hand(w)?.deals).toBe(1)
  })
})

describe('no other dice hear of it', () => {
  it('the station rolls on as if nobody had paid', () => {
    const paid = dealt([100])
    const not = dealt([100])
    step(paid, { 0: { draftPick: NEW_DEAL } })
    step(not)
    for (let i = 0; i < 200; i++) {
      step(paid)
      step(not)
    }
    for (const w of [paid, not]) {
      delete player(w).playerCtl!.draft
      player(w).playerCtl!.cash = 0
    }
    expectWorldEqual(paid, not)
  })

  it('a hand nobody pays for is, letter for letter, the hand it always was', () => {
    const w = dealt([500])
    expect(Object.keys(hand(w)).sort()).toEqual(['cursor', 'held', 'offer', 'until'])
    // The box is full for them, as it was before there was a till.
    for (let s = 0; s < 50; s++) expect(draftOffer(mulberry32(s))).toEqual(draftOffer(mulberry32(s), 3, []))
  })

  it('survives a save in the middle of it, and the next deal is the same either way', () => {
    const w = dealt([1000])
    step(w, { 0: { draftPick: newDealPick(hand(w)) } })
    const saved = deserializeWorld(serializeWorld(w))
    for (const x of [w, saved]) step(x, { 0: { draftPick: newDealPick(hand(x)) } })
    expectWorldEqual(saved, w)
    expect(hand(w).deals).toBe(2)
  })

  it('the opening hand has deals of its own, and floors have theirs', () => {
    const w = dealt([0], { floor: 1 })
    delete player(w).playerCtl!.draft
    dealOpeningDraft(w)
    player(w).playerCtl!.cash = 60
    expect(hand(w).opening).toBe(true)
    step(w, { 0: { draftPick: NEW_DEAL } })
    expect(hand(w)).toMatchObject({ opening: true, deals: 1 })
    const seen = new Set<string>()
    for (let floor = 2; floor < 10; floor++) {
      const f = dealt([60], { floor })
      step(f, { 0: { draftPick: NEW_DEAL } })
      seen.add(hand(f).offer.join())
    }
    expect(seen.size).toBeGreaterThan(5)
  })
})
