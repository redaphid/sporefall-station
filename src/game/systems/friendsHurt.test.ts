// House rule, in the owner's hand on the dispatch board, 26 December: "Friends'
// bullets should hurt you, including fire. Etc - this is cheap pvp."
//
// So nothing on this deck may learn to spare a friend. The bench below is run from
// the tables themselves: a gun, a mod or a barrel added next year takes its turn on
// Odile the day it lands, without anybody remembering to ask.

import { describe, expect, it } from 'vitest'
import { THROWABLES, WEAPONS } from '../data/items'
import { MODS } from '../data/mods'
import { OBJECTS } from '../data/objects'
import type { Entity } from '../entity'
import { spawnPlayer } from '../player'
import { spawnNpc } from '../populate'
import { deserializeWorld, serializeWorld } from '../serialize'
import { arm, runTicks, walledRoom, worldFromRows } from '../testkit'
import type { InputCmd, SimEvent } from '../types'
import type { World } from '../world'
import { igniteCell } from './fire'
import { nextFloor } from './missions'
import { spawnObject } from './objects'
import { addStatus, applyStatus, hasStatus } from './statusFx'

const BRAM = 0
const ODILE = 1

/** The practice bench: a bare room, two friends in one line, nobody else home.
 * `turn` swaps who holds the gun, so the host's slot gets no favours. */
const bench = (gap: number, turn: readonly [number, number] = [BRAM, ODILE]): { w: World; shooter: Entity; friend: Entity } => {
  const w = worldFromRows(walledRoom(26, 13), { seed: 1226, hostile: true })
  const shooter = spawnPlayer(w, turn[0], 8.5, 6.5)
  const friend = spawnPlayer(w, turn[1], 8.5 + gap, 6.5)
  for (const e of [shooter, friend]) e.health = { hp: 1000, max: 1000, iframes: 0 }
  return { w, shooter, friend }
}

interface Marks {
  /** hp the friend lost. */
  lost: number
  /** Every status that got onto them. */
  wore: Set<string>
  /** Whoever a blow on them was put down to, as `by/byPlayer`. */
  named: Set<string>
}

const hold = (w: World, shooter: Entity, friend: Entity, cmd: Partial<InputCmd>, ticks: number): Marks => {
  const wore = new Set<string>()
  const named = new Set<string>()
  const hp = friend.health!.hp
  for (let i = 0; i < ticks; i++) {
    runTicks(w, new Map([[shooter.playerCtl!.playerId, { aimX: 1, aimY: 0, ...cmd }]]), 1)
    for (const kind of Object.keys(friend.fx ?? {})) wore.add(kind)
    if (friend.status!.stun > 0) wore.add('stun')
    if (friend.status!.sleep > 0) wore.add('sleep')
    for (const e of w.events) {
      if ((e.type === 'hit' || e.type === 'shock') && e.targetId === friend.id && e.by !== undefined) named.add(`${e.by}/${e.byPlayer}`)
    }
  }
  return { lost: hp - friend.health!.hp, wore, named }
}

const mod = (shooter: Entity, ...ids: string[]): void => {
  arm(shooter, 'rivetDriver').mods = ids.map((id) => ({ id, stacks: 1 }))
}

const TURNS = [
  ['the host shoots the friend', [BRAM, ODILE]],
  ['the friend shoots the host', [ODILE, BRAM]],
] as const

describe.each(TURNS)('%s', (_, turn) => {
  it.each(Object.values(WEAPONS))('$name hurts, and says whose hand it was', (def) => {
    const { w, shooter, friend } = bench(def.kind === 'melee' ? 1 : 3, turn)
    arm(shooter, def.id)
    const { lost, wore, named } = hold(w, shooter, friend, { attack: true }, 60)
    expect(named).toContain(`player/${shooter.id}`)
    // A gun of no damage at all is there for what it leaves on you.
    if (def.damage > 0) expect(lost).toBeGreaterThan(0)
    else expect(wore).toContain(def.onHit!.status)
    if (def.onHit) expect(wore).toContain(def.onHit.status)
    expect(shooter.health!.hp).toBe(1000)
  })

  it.each(Object.values(MODS))('$name spares nobody', (def) => {
    const { w, shooter, friend } = bench(4, turn)
    mod(shooter, def.id)
    const { lost, wore } = hold(w, shooter, friend, { attack: true }, 90)
    expect(lost).toBeGreaterThan(0)
    // The round is spared nobody. The line is: nobody is tied to a friend.
    if (def.id === 'tether') expect([wore.size, shooter.playerCtl!.tether]).toEqual([0, undefined])
    else if (def.onHit) expect(wore).toContain(def.onHit.status)
  })

  it.each(Object.values(THROWABLES))('$name, thrown', (def) => {
    const { w, shooter, friend } = bench(4, turn)
    shooter.loadout = { inventory: [{ itemId: def.id, qty: 1 }], activeSlot: 0 }
    const { lost, named } = hold(w, shooter, friend, { throwItem: true }, 60)
    expect(lost).toBeGreaterThan(0)
    expect(named).toEqual(new Set([`player/${shooter.id}`]))
  })

  it('the grenade everybody has', () => {
    const { w, shooter, friend } = bench(4, turn)
    expect(hold(w, shooter, friend, { special: true }, 60).lost).toBeGreaterThan(0)
  })

  it.each(Object.values(OBJECTS).filter((o) => o.explode))('$name, shot next to them', (def) => {
    const { w, shooter, friend } = bench(4, turn)
    const it = spawnObject(w, def.id, shooter.pos.x + 2, shooter.pos.y - 0.5)
    it.health!.hp = 1
    const { lost, named } = hold(w, shooter, friend, { attack: true }, 14)
    expect(it.dead).toBe(true)
    expect(lost).toBe(def.explode!.damage)
    expect(named).toEqual(new Set([`player/${shooter.id}`]))
  })

  it('fire: it catches, it burns on after the trigger is let go, and it is theirs', () => {
    const { w, shooter, friend } = bench(4, turn)
    mod(shooter, 'incendiary')
    hold(w, shooter, friend, { attack: true }, 16)
    expect(hasStatus(friend, 'burning')).toBe(true)
    const after = hold(w, shooter, friend, {}, 60)
    expect(after.lost).toBeGreaterThan(0)
    expect(after.named).toEqual(new Set([`burning/${shooter.id}`]))
  })

  it('a spark into the puddle they are standing in', () => {
    const { w, shooter, friend } = bench(4, turn)
    applyStatus(w, friend, 'wet', 150)
    mod(shooter, 'shock')
    expect(hold(w, shooter, friend, { attack: true }, 16).named).toEqual(new Set([`player/${shooter.id}`, `electrified/${shooter.id}`]))
  })
})

describe('whose fire', () => {
  it('nobody`s, when it was the floor that was burning', () => {
    const { w, shooter, friend } = bench(4)
    addStatus(w, friend, 'burning', 300, shooter.id)
    // Out of Bram's fire and into the floor's: the last one to light you is it.
    igniteCell(w, Math.floor(friend.pos.x), Math.floor(friend.pos.y))
    expect(hold(w, shooter, friend, {}, 60).named).toEqual(new Set(['burning/undefined']))
  })

  it('your own is not told to you as somebody`s', () => {
    const { w, friend } = bench(4)
    addStatus(w, friend, 'burning', 60, friend.id)
    expect(hold(w, friend, friend, {}, 30).named).toEqual(new Set(['burning/undefined']))
  })

  it('a creature`s is fire, as it always was', () => {
    const { w, friend } = bench(4)
    const cinder = spawnNpc(w, 'cinder', 22, 10)
    addStatus(w, friend, 'burning', 60, cinder.id)
    const seen: SimEvent[] = []
    for (let i = 0; i < 12; i++) seen.push(...runTicks(w, new Map(), 1).events)
    const [hit] = seen.filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit')
    expect(Object.keys(hit).sort()).toEqual(['amount', 'by', 'targetId', 'type', 'x', 'y'])
  })

  it('the last of two friends to set you alight', () => {
    const { w, shooter, friend } = bench(4)
    const cleo = spawnPlayer(w, 2, 8.5, 9.5)
    addStatus(w, friend, 'burning', 60, shooter.id)
    addStatus(w, friend, 'burning', 60, cleo.id)
    expect(hold(w, shooter, friend, {}, 30).named).toEqual(new Set([`burning/${cleo.id}`]))
  })

  it('a friend who has since gone for good: fire, and no crash', () => {
    const { w, shooter, friend } = bench(4)
    addStatus(w, friend, 'burning', 60, shooter.id)
    w.entities = w.entities.filter((e) => e !== shooter)
    w.byId.delete(shooter.id)
    expect(hold(w, friend, friend, {}, 30).named).toEqual(new Set(['burning/undefined']))
  })

  it('goes down the stairs with you, still theirs', () => {
    const { w, shooter, friend } = bench(4)
    addStatus(w, friend, 'burning', 600, shooter.id)
    nextFloor(w)
    friend.health!.iframes = 0
    expect(hold(w, friend, friend, {}, 30).named).toContain(`burning/${shooter.id}`)
  })

  it('and is remembered by a saved world', () => {
    const { w, shooter, friend } = bench(4)
    addStatus(w, friend, 'burning', 60, shooter.id)
    const again = deserializeWorld(serializeWorld(w))
    runTicks(w, new Map(), 20)
    runTicks(again, new Map(), 20)
    expect(serializeWorld(again)).toEqual(serializeWorld(w))
  })
})

describe('what still saves you, whoever is shooting', () => {
  it('a roll goes through a friend`s round', () => {
    const { w, shooter, friend } = bench(4)
    arm(shooter, 'rivetDriver')
    friend.playerCtl!.roll = { untilTick: w.tick + 40, cooldownUntilTick: w.tick + 80, dirX: 0, dirY: 0 }
    expect(hold(w, shooter, friend, { attack: true }, 12).lost).toBe(0)
  })

  it('once down, you are out of it: no finishing friends off', () => {
    const { w, shooter, friend } = bench(4)
    mod(shooter, 'incendiary')
    friend.health!.hp = 1
    hold(w, shooter, friend, { attack: true }, 16)
    expect(friend.playerCtl!.downed).toBeDefined()
    const bled = friend.playerCtl!.downed!.bleedTicks
    expect(hold(w, shooter, friend, { attack: true }, 30).named).toEqual(new Set())
    expect(friend.dead).toBeFalsy()
    expect(friend.playerCtl!.downed!.bleedTicks).toBe(bled - 30)
  })

  it('water: the fire goes out in steam', () => {
    const { w, shooter, friend } = bench(4)
    applyStatus(w, friend, 'wet', 150)
    mod(shooter, 'incendiary')
    hold(w, shooter, friend, { attack: true }, 12)
    expect(hasStatus(friend, 'burning')).toBe(false)
  })
})
