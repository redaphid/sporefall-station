// Two on a line. Nobody in here asked to be tied to anybody, and by the end most of them
// have views on it.

import { describe, expect, it } from 'vitest'
import { deserializeWorld, serializeWorld } from '../serialize'
import { MODS } from '../data/mods'
import type { Entity } from '../entity'
import { spawnPlayer } from '../player'
import { spawnNpc } from '../populate'
import { mulberry32 } from '../rng'
import { arm, runTicks, walledRoom, worldFromRows } from '../testkit'
import type { World } from '../world'
import { applyDamage, detonate } from './combat'
import { draftOffer, weightedModId } from './draft'
import { shock } from './interactions'
import { nextFloor } from './missions'
import { spawnObject } from './objects'
import { addStatus, applyStatus } from './statusFx'
import { passOn, tethersInForce, tie, tetherNow, TETHER_REACH, TETHER_SHARE, TETHER_TICKS } from './tether'

const HP = 1000

/** A bare hall, one player, and as many as you like who hold still. */
const hall = (...at: [string, number, number][]): { w: World; me: Entity; them: Entity[] } => {
  const w = worldFromRows(walledRoom(34, 15), { seed: 1229, hostile: true })
  const me = spawnPlayer(w, 0, 4.5, 7.5)
  me.health!.iframes = 0
  const them = at.map(([who, x, y]) => {
    const e = spawnNpc(w, who, x, y)
    delete e.ai // it stands where it is put
    e.health = { hp: HP, max: HP, iframes: 0 }
    return e
  })
  return { w, me, them }
}
const pair = (gap = 3) => {
  const { w, me, them } = hall(['mutant', 12.5, 7.5], ['mutant', 12.5 + gap, 7.5])
  return { w, me, a: them[0], b: them[1] }
}
const lost = (e: Entity): number => HP - e.health!.hp
const bound = (w: World, me: Entity, a: Entity, b: Entity): void => {
  tie(w, a, TETHER_TICKS, me.id)
  tie(w, b, TETHER_TICKS, me.id)
}
const tetherOf = (e: Entity) => e.playerCtl!.tether

describe('how two are tied', () => {
  it('the first is marked, the next is tied to it, and no third gets on', () => {
    const { w, me, them } = hall(['mutant', 12.5, 7.5], ['mutant', 14.5, 7.5], ['mutant', 13.5, 9.5])
    const [a, b, c] = them
    tie(w, a, 120, me.id)
    expect(tetherOf(me)).toEqual({ a: a.id, until: w.tick + 120 })
    tie(w, b, 120, me.id)
    const line = { a: a.id, b: b.id, until: w.tick + 120 }
    expect(tetherOf(me)).toEqual(line)
    runTicks(w, new Map(), 30)
    for (const e of [c, a, b]) tie(w, e, 120, me.id)
    expect(tetherOf(me), 'and nothing makes it longer').toEqual(line)
  })

  it('it holds four seconds, to the tick', () => {
    const { w, me, a, b } = pair()
    bound(w, me, a, b)
    runTicks(w, new Map(), TETHER_TICKS - 1)
    expect(tetherOf(me)).toBeDefined()
    applyDamage(w, a, 50, 0, 0, 0, me.id)
    expect(lost(b)).toBe(25)
    runTicks(w, new Map(), 1)
    a.health!.iframes = 0
    applyDamage(w, a, 50, 0, 0, 0, me.id)
    expect([lost(a), lost(b)], 'and not a tick more').toEqual([100, 25])
    runTicks(w, new Map(), 1)
    expect(tetherOf(me)).toBeUndefined()
  })

  it('with the gun: a round at each, then only one of them is shot at', () => {
    const { w, me, a, b } = pair()
    me.pos.x = me.prevPos.x = 9.5
    a.pos.y = a.prevPos.y = 5.5
    arm(me, 'rivetDriver').mods = [{ id: 'tether', stacks: 1 }]
    const at = (e: Entity) => new Map([[0, { attack: true, aimX: e.pos.x - me.pos.x, aimY: e.pos.y - me.pos.y }]])
    for (let i = 0; i < 60 && !tetherOf(me); i++) runTicks(w, at(b), 1)
    expect(tetherOf(me)!.a).toBe(b.id)
    for (let i = 0; i < 60 && tetherOf(me)?.b === undefined; i++) runTicks(w, at(a), 1)
    expect(tetherOf(me)!.b).toBe(a.id)
    const [was, other] = [lost(a), lost(b)]
    runTicks(w, at(a), 60)
    expect(lost(a)).toBeGreaterThan(was)
    expect(lost(b) - other).toBeGreaterThanOrEqual(Math.floor((lost(a) - was) * TETHER_SHARE))
  })

  it('one alone is marked and marked again, and it does him no more harm than a bare round', () => {
    const { w, me, a, b } = pair(18)
    b.dead = true
    const told: number[] = []
    for (let i = 0; i < 100; i++) {
      runTicks(w, new Map(), 1)
      tie(w, a, 120, me.id)
      told.push(w.events.filter((e) => e.type === 'tether').length)
    }
    expect(tetherOf(me)).toEqual({ a: a.id, until: expect.any(Number) as number })
    expect(lost(a)).toBe(0)
    expect(told.reduce((x, y) => x + y), 'and the wire is not told of every round').toBe(2)
    applyDamage(w, a, 40, 0, 0, 0, me.id)
    expect(lost(a)).toBe(40)
  })
})

describe('what goes over', () => {
  it('half of what was lost, and the armour of the other has no say', () => {
    const { w, me, them } = hall(['mutant', 12.5, 7.5], ['brute', 14.5, 7.5])
    const [soft, hard] = them
    bound(w, me, soft, hard)
    applyDamage(w, soft, 100, 0, 0, 0, me.id)
    expect([lost(soft), lost(hard)]).toEqual([100, 50])
    soft.health!.iframes = hard.health!.iframes = 0
    applyDamage(w, hard, 100, 0, 0, 0, me.id)
    expect([lost(soft), lost(hard)], 'the other way the plate eats most of it first').toEqual([100 + 18, 50 + 35])
  })

  const WAYS: [string, (w: World, me: Entity, a: Entity) => void][] = [
    ['a swing or a round', (w, me, a) => applyDamage(w, a, 40, 0, 0, 0, me.id)],
    ['fire', (w, me, a) => { addStatus(w, a, 'burning', 60, me.id); runTicks(w, new Map(), 45) }],
    ['a shock in the wet', (w, me, a) => { applyStatus(w, a, 'wet', 60); shock(w, a, 30, me.id) }],
    ['a blast that only reaches one', (w, me, a) => detonate(w, a.pos.x - 1, a.pos.y, 1.6, 40, me.id)],
    ['somebody else’s blow', (w, _, a) => applyDamage(w, a, 40, 0, 0, 0, 999)],
  ]
  it.each(WAYS)('%s', (_, hurtOne) => {
    const { w, me, a, b } = pair(4)
    bound(w, me, a, b)
    hurtOne(w, me, a)
    expect(lost(a)).toBeGreaterThan(0)
    // Fire goes over crumb by crumb, each rounded: half, give or take the crumbs.
    expect(Math.abs(lost(b) - lost(a) * TETHER_SHARE)).toBeLessThanOrEqual(4)
    expect(lost(b)).toBeGreaterThan(0)
    expect([b.vel, b.fx?.burning, b.health!.iframes]).toEqual([{ x: 0, y: 0 }, undefined, 0])
  })

  it('no more than the body had: what is over the top hurts nobody', () => {
    const { w, me, a, b } = pair()
    a.health!.hp = 10
    bound(w, me, a, b)
    applyDamage(w, a, 5000, 0, 0, 0, me.id)
    expect(a.dead).toBe(true)
    expect(lost(b)).toBe(5)
  })

  it('a blow that does nothing, does nothing twice', () => {
    const { w, me, a, b } = pair()
    bound(w, me, a, b)
    for (const n of [0, -5, NaN]) passOn(w, a, n, HP)
    expect(lost(b)).toBe(0)
  })

  it('a sleeper wakes from it, a flash shows it, and the news is a hit like any other', () => {
    const { w, me, a, b } = pair()
    b.status = { stun: 0, sleep: 500, hitFlashUntil: 0, cloakUntil: 0 }
    bound(w, me, a, b)
    w.events = []
    applyDamage(w, a, 40, 0, 0, 0, me.id)
    expect(b.status).toMatchObject({ sleep: 0, hitFlashUntil: w.tick + 3 })
    expect(w.events.filter((e) => e.type === 'hit' && e.targetId === b.id)).toEqual([{ type: 'hit', x: b.pos.x, y: b.pos.y, targetId: b.id, amount: 20 }])
  })
})

describe('no ring of them burns itself up', () => {
  it('three friends tie A to B, B to C and C to A: one blow is one blow and two halves', () => {
    const { w, me, them } = hall(['mutant', 12.5, 7.5], ['mutant', 14.5, 7.5], ['mutant', 13.5, 9.5])
    const [a, b, c] = them
    bound(w, me, a, b)
    bound(w, spawnPlayer(w, 1, 4.5, 9.5), b, c)
    bound(w, spawnPlayer(w, 2, 4.5, 5.5), c, a)
    applyDamage(w, a, 40, 0, 0, 0, me.id)
    expect([a, b, c].map(lost)).toEqual([40, 20, 20])
  })

  it('two friends tie the same two, either way round: still one half', () => {
    const { w, me, a, b } = pair()
    bound(w, me, a, b)
    bound(w, spawnPlayer(w, 1, 4.5, 9.5), b, a)
    applyDamage(w, a, 40, 0, 0, 0, me.id)
    expect([lost(a), lost(b)]).toEqual([40, 20])
  })
})

describe('how it ends', () => {
  it('one falls: the blow that felled him goes over, and the other is marked for the next', () => {
    const { w, me, them } = hall(['mutant', 12.5, 7.5], ['mutant', 14.5, 7.5], ['mutant', 13.5, 9.5])
    const [a, b, c] = them
    a.health!.hp = 20
    bound(w, me, a, b)
    applyDamage(w, a, 40, 0, 0, 0, me.id)
    expect([a.dead, lost(b)]).toEqual([true, 10])
    runTicks(w, new Map(), 1)
    expect(tetherOf(me)).toMatchObject({ a: b.id })
    expect(tetherOf(me)!.b).toBeUndefined()
    tie(w, c, 120, me.id)
    expect(tetherOf(me)).toMatchObject({ a: b.id, b: c.id })
  })

  it('both on their last leg: they go together, each once', () => {
    const { w, me, a, b } = pair()
    a.health!.hp = b.health!.hp = 5
    bound(w, me, a, b)
    w.events = []
    applyDamage(w, a, 40, 0, 0, 0, me.id)
    expect([a.dead, !!b.dead]).toEqual([true, false])
    expect(b.health!.hp).toBe(2)
    a.dead = false
    a.health = { hp: 6, max: HP, iframes: 0 }
    applyDamage(w, a, 40, 0, 0, 0, me.id)
    expect([a.dead, b.dead]).toEqual([true, true])
    expect(w.events.filter((e) => e.type === 'death' && e.entityId === b.id)).toHaveLength(1)
  })

  it('it snaps past six tiles, and a mark that far off is not reached', () => {
    const { w, me, a, b } = pair(TETHER_REACH)
    bound(w, me, a, b)
    runTicks(w, new Map(), 1)
    expect(tetherOf(me)!.b).toBe(b.id)
    b.pos.x += 0.01
    applyDamage(w, a, 40, 0, 0, 0, me.id)
    expect(lost(b), 'in the very tick').toBe(0)
    runTicks(w, new Map(), 1)
    expect(tetherOf(me)).toBeUndefined()
    bound(w, me, a, b)
    expect(tetherOf(me), 'so the far one is the new mark').toMatchObject({ a: b.id })
  })

  it('the one who tied them goes down, or for good: the line runs out its time', () => {
    const { w, me, a, b } = pair()
    bound(w, me, a, b)
    me.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    applyDamage(w, a, 40, 0, 0, 0, me.id)
    expect(lost(b)).toBe(20)
  })

  it('nobody takes a line along to the next floor', () => {
    const { w, me, a, b } = pair()
    bound(w, me, a, b)
    nextFloor(w)
    expect(tetherOf(w.entities.find((e) => e.playerCtl)!)).toBeUndefined()
  })
})

describe('who is never tied', () => {
  it('a friend, oneself, a crate, the dead, and whoever a beast has bitten', () => {
    const { w, me, a, b } = pair()
    const friend = spawnPlayer(w, 1, 10.5, 7.5)
    const crate = spawnObject(w, 'crate', 11, 7)
    for (const e of [friend, me, crate]) tie(w, e, 120, me.id)
    b.dead = true
    tie(w, b, 120, me.id)
    expect(tetherOf(me)).toBeUndefined()
    for (const who of [a.id, 4040, undefined]) tie(w, a, 120, who)
    expect(w.entities.filter((e) => e.playerCtl?.tether)).toEqual([])
    tie(w, a, 120, me.id)
    applyDamage(w, friend, 10, 0, 0, 0, me.id)
    expect([lost(a), tetherOf(me)!.b]).toEqual([0, undefined])
  })

  it('the Alpha is tied like anybody', () => {
    const { w, me, them } = hall(['boss', 12.5, 7.5], ['sporeling', 14.5, 7.5])
    bound(w, me, them[0], them[1])
    applyDamage(w, them[1], 40, 0, 0, 0, me.id)
    expect(lost(them[0])).toBe(Math.round(lost(them[1]) / 2))
  })
})

describe('saves, replays and the rest of the station', () => {
  it('a save in the middle of a line goes on as if nobody had saved', () => {
    const { w, me, a, b } = pair()
    bound(w, me, a, b)
    addStatus(w, a, 'burning', 90, me.id)
    runTicks(w, new Map(), 20)
    const again = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))) as ReturnType<typeof serializeWorld>)
    runTicks(w, new Map(), 150)
    runTicks(again, new Map(), 150)
    expect(serializeWorld(again)).toEqual(serializeWorld(w))
    expect(JSON.stringify(serializeWorld(w)), 'and leaves nothing behind').not.toContain('tether')
  })

  it('told again to whoever comes late, with what is left of the time, and never what is over', () => {
    const { w, me, a, b } = pair()
    expect(tethersInForce(w)).toEqual([])
    bound(w, me, a, b)
    runTicks(w, new Map(), 30)
    expect(tethersInForce(w)).toEqual([{ type: 'tether', by: me.id, a: a.id, b: b.id, ticks: tetherOf(me)!.until - w.tick }])
    a.dead = true // in this very tick: the line still names him
    expect(tethersInForce(w)).toEqual([{ type: 'tether', by: me.id, a: b.id, ticks: tetherOf(me)!.until - w.tick }])
    w.tick = tetherOf(me)!.until
    expect(tethersInForce(w)).toEqual([])
  })

  it('what is left of a line, by the sim’s rule and the screen’s: garbage is no line', () => {
    const { w, me, a, b } = pair()
    const find = (id: number) => w.byId.get(id)
    expect(tetherNow(undefined, 0, find)).toBeUndefined()
    expect(tetherNow({ a: 777, until: 99 }, 0, find)).toBeUndefined()
    expect(tetherNow({ a: 777, b: 778, until: 99 }, 0, find)).toBeUndefined()
    expect(tetherNow({ a: me.id, b: b.id, until: 99 }, 0, find)).toEqual({ a: b.id, until: 99 })
    expect(tetherNow({ a: a.id, b: b.id, until: 99 }, 99, find)).toBeUndefined()
  })
})

describe('where the card comes from', () => {
  const hands = Array.from({ length: 3000 }, (_, n) => draftOffer(mulberry32(n)))

  it('last in the hand or not at all, about as often as another rare', () => {
    const held = hands.filter((h) => h.includes('tether'))
    expect(held.every((h) => h.indexOf('tether') === 2 && new Set(h).size === 3)).toBe(true)
    const shocks = hands.filter((h) => h.includes('shock')).length
    expect(held.length).toBeGreaterThan(shocks * 0.6)
    expect(held.length).toBeLessThan(shocks * 1.4)
  })

  it('the other cards are the ones they always were', () => {
    const { tether, ...before } = MODS
    expect(tether.handsOnly).toBe(true)
    // With the card held back the hand is dealt as it was before there was one.
    hands.forEach((h, n) => {
      const old = draftOffer(mulberry32(n), 3, ['tether'])
      expect(h.slice(0, 2)).toEqual(old.slice(0, 2))
      if (h[2] !== 'tether') expect(h[2]).toBe(old[2])
      expect(old.every((id) => id in before)).toBe(true)
    })
  })

  it('and never off the floor: an old guest would take the gem for a second diver', () => {
    const rng = mulberry32(7)
    const found = new Set(Array.from({ length: 4000 }, () => weightedModId(rng)))
    expect(found.has('tether')).toBe(false)
    expect(found.size).toBe(Object.keys(MODS).length - 1)
  })

  it('a hand of more cards than there are holds it once', () => {
    const all = draftOffer(mulberry32(3), 99)
    expect(new Set(all)).toEqual(new Set(Object.keys(MODS)))
    expect(all).toHaveLength(Object.keys(MODS).length)
    expect(draftOffer(mulberry32(3), 0)).toEqual([])
  })
})
