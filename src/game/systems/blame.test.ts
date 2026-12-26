// Statements taken from the floor. Every blow a player takes should come with a
// name, whoever is holding the other end of it, and nobody else's blows should
// say a word more than they used to.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../entity'
import { spawnPlayer } from '../player'
import { spawnNpc } from '../populate'
import { serializeWorld, deserializeWorld } from '../serialize'
import { runTicks, walledRoom, worldFromRows } from '../testkit'
import type { SimEvent } from '../types'
import type { World } from '../world'
import { blame } from './blame'
import { applyDamage, detonate, spawnProjectile } from './combat'
import { shock, wet } from './interactions'
import { addStatus } from './statusFx'

type Hit = Extract<SimEvent, { type: 'hit' }>
type Shock = Extract<SimEvent, { type: 'shock' }>

const deck = (): World => worldFromRows(walledRoom(24, 14), { seed: 1226 })
const crew = (w: World, slot = 0, hp = 240): Entity => {
  const p = spawnPlayer(w, slot, 8 + slot * 4, 7)
  p.health = { hp, max: 240, iframes: 0 }
  return p
}
const hits = (w: World, on: Entity): Hit[] => w.events.filter((e): e is Hit => e.type === 'hit' && e.targetId === on.id)
/** Run until `on` is hit and give back that hit. */
const nextHit = (w: World, on: Entity, within = 90): Hit => {
  for (let i = 0; i < within; i++) {
    runTicks(w, new Map(), 1)
    const [hit] = hits(w, on)
    if (hit) return hit
  }
  throw new Error('nobody laid a finger on them')
}

describe('a blow on a player names its dealer', () => {
  it('a brute`s fist, thrown by the brute`s own mind', () => {
    const w = deck()
    const p = crew(w)
    const brute = spawnNpc(w, 'brute', 9.2, 7)
    brute.ai!.mode = 'aggro'
    brute.ai!.targetId = p.id
    expect(nextHit(w, p, 200)).toMatchObject({ by: 'brute' })
  })

  it('a round, by the one who fired it and not by the round', () => {
    const w = deck()
    const p = crew(w)
    const warden = spawnNpc(w, 'warden', 14, 7)
    warden.combat = undefined
    warden.facing = Math.PI
    spawnProjectile(w, warden, 7, 14, 12)
    const hit = nextHit(w, p)
    expect(hit.by).toBe('warden')
    expect(hit).not.toHaveProperty('byPlayer')
  })

  it('a round whose shooter is off the map: no name, and no crash', () => {
    const w = deck()
    const p = crew(w)
    const warden = spawnNpc(w, 'warden', 14, 7)
    warden.facing = Math.PI
    spawnProjectile(w, warden, 7, 14, 12)
    w.entities = w.entities.filter((e) => e !== warden)
    w.byId.delete(warden.id)
    expect(nextHit(w, p)).not.toHaveProperty('by')
  })

  it('a grenade of your own, and a friend`s', () => {
    for (const thrower of [0, 1]) {
      const w = deck()
      const party = [crew(w, 0), crew(w, 1)]
      detonate(w, 8, 7, 2.2, 30, party[thrower].id)
      expect(hits(w, party[0])).toEqual([expect.objectContaining({ by: 'player', byPlayer: party[thrower].id, amount: 30 })])
    }
  })

  it('fire and spores by themselves, whoever lit them', () => {
    for (const status of ['burning', 'spore', 'poisoned']) {
      const w = deck()
      const p = crew(w)
      const cinder = spawnNpc(w, 'cinder', 20, 12)
      addStatus(w, p, status, 60, cinder.id)
      expect(nextHit(w, p)).toMatchObject({ by: status })
    }
  })

  it('live water says what it took, which a shock never did', () => {
    const w = deck()
    const p = crew(w)
    wet(w, p)
    shock(w, p)
    const [ev] = w.events.filter((e): e is Shock => e.type === 'shock' && e.amount !== undefined)
    expect(ev).toMatchObject({ targetId: p.id, by: 'electrified' })
    expect(ev.amount).toBe(240 - p.health!.hp)
    expect(ev.amount).toBeGreaterThan(0)
  })
})

describe('what it took', () => {
  it('is only said when it is less than the blow, and is exactly what was left', () => {
    const w = deck()
    const p = crew(w, 0, 7)
    const brute = spawnNpc(w, 'brute', 9, 7)
    applyDamage(w, p, 30, 9, 7, 0, brute.id)
    expect(hits(w, p)).toEqual([expect.objectContaining({ amount: 30, took: 7, by: 'brute' })])
  })

  it('is not said of a blow that empties the bar to the last hp', () => {
    const w = deck()
    const p = crew(w, 0, 30)
    applyDamage(w, p, 30, 9, 7, 0, 0)
    expect(hits(w, p)[0]).not.toHaveProperty('took')
    expect(p.playerCtl!.downed).toBeDefined()
  })

  it('adds up to the whole bar, however the bar went', () => {
    const w = deck()
    const p = crew(w)
    const mutants = [1, -1].map((d) => spawnNpc(w, 'mutant', 8 + d, 7))
    for (const m of mutants) Object.assign(m.ai!, { mode: 'aggro', targetId: p.id })
    addStatus(w, p, 'burning', 300)
    let took = 0
    for (let i = 0; i < 1200 && !p.playerCtl!.downed; i++) {
      runTicks(w, new Map(), 1)
      for (const h of hits(w, p)) took += h.took ?? h.amount
    }
    expect(p.playerCtl!.downed).toBeDefined()
    expect(took).toBe(240)
  })

  it('a burn that finishes you off', () => {
    const w = deck()
    const p = crew(w, 0, 1)
    addStatus(w, p, 'burning', 60)
    expect(nextHit(w, p)).toMatchObject({ by: 'burning', amount: 2, took: 1 })
  })

  it('never goes below nothing', () => {
    const w = deck()
    const p = crew(w, 0, -5)
    expect(blame(w, p, 10, 0)).toEqual({ took: 0 })
  })
})

describe('everybody else`s blows', () => {
  it('say exactly what they always said', () => {
    const w = deck()
    const p = crew(w)
    const m = spawnNpc(w, 'mutant', 10, 7)
    applyDamage(w, m, 999, 8, 7, 0, p.id)
    expect(Object.keys(hits(w, m)[0]).sort()).toEqual(['amount', 'targetId', 'type', 'x', 'y'])
    const wetOne = spawnNpc(w, 'mutant', 15, 7)
    wet(w, wetOne)
    shock(w, wetOne)
    const shocks = w.events.filter((e) => e.type === 'shock')
    expect(shocks.length).toBeGreaterThan(0)
    for (const s of shocks) expect(Object.keys(s).sort()).toEqual(['targetId', 'type', 'x', 'y'])
  })
})

it('a saved fight resumed names the same names', () => {
  const start = (): World => {
    const w = deck()
    const p = crew(w)
    const m = spawnNpc(w, 'mutant', 9, 7)
    Object.assign(m.ai!, { mode: 'aggro', targetId: p.id })
    return w
  }
  const run = (w: World): SimEvent[] => Array.from({ length: 200 }, () => [...runTicks(w, new Map(), 1).events]).flat()
  const straight = start()
  const all = run(straight)
  const again = run(deserializeWorld(serializeWorld(start())))
  expect(again).toEqual(all)
  expect(all.some((e) => e.type === 'hit' && e.by === 'mutant')).toBe(true)
})
