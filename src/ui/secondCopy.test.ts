// Tove had one already, and said no thank you to twice the bounces. What a second copy is
// said to add is counted here on the range: walls hit, bodies gone through, pieces flown.

import { describe, expect, it } from 'vitest'
import { WEAPONS } from '../game/data/items'
import { MODS, modMaxStacks } from '../game/data/mods'
import { makeEntity, type Entity, type WeaponMod } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, SIM_RATE } from '../game/types'
import { addEntity, tickWorld, type World } from '../game/world'
import { cardDoes, cardSums, type CardSum } from './loadoutModel'

const RIVET = WEAPONS.rivetDriver
const said = (sums: readonly CardSum[]): string[] => sums.map((s) => `${s.from} → ${s.to}${s.unit} ${['▼', '=', '▲'][s.direction + 1]}`)
const on = (...mods: (string | [string, number])[]): WeaponMod[] => mods.map((m) => (typeof m === 'string' ? { id: m, stacks: 1 } : { id: m[0], stacks: m[1] }))
const card = (id: string, ...mods: (string | [string, number])[]): string[] => said(cardSums({ weapon: RIVET, mods: on(...mods) }, id))

interface Range {
  w: World
  me: Entity
}
const range = (mods: WeaponMod[], rows = walledRoom(24, 13), y = 6.5): Range => {
  const w = worldFromRows(rows)
  const me = spawnPlayer(w, 0, 4, y)
  arm(me, 'rivetDriver').mods = mods
  return { w, me }
}
const body = (w: World, x: number, y: number, hp = 100000): Entity => {
  const e = addEntity(w, makeEntity('npc', 'crew', x, y))
  e.health = { hp, max: hp, iframes: 0 }
  return e
}
const hurt = (e: Entity): number => e.health!.max - e.health!.hp
/** One pull of the trigger, and every round that flew, looked at on every tick. */
const pull = ({ w }: Range, look: (rounds: Entity[]) => void = () => {}, aim = { aimX: 1, aimY: 0 }): void => {
  for (let t = 0; t < 40; t++) {
    tickWorld(w, new Map([[0, { ...emptyInput(), attack: t === 0, ...aim }]]))
    look(w.entities.filter((e) => e.projectile))
  }
}

/** What a gun with so many copies does, counted by standing where it lands. */
const COUNT: Record<string, (mods: WeaponMod[]) => number> = {
  bounce: (mods) => {
    // A corridor one body wide, and a shot along it that is mostly across it.
    const r = range(mods, walledRoom(24, 3), 1.5)
    let [turns, was] = [0, 0]
    pull(r, ([round]) => {
      if (!round) return
      round.projectile!.ttl = 20 // it lives until it has spent them all
      if (was && Math.sign(round.vel.y) !== was) turns++
      was = Math.sign(round.vel.y)
    }, { aimX: 0.4, aimY: 1 })
    return turns
  },
  pierce: (mods) => {
    const r = range(mods)
    const file = Array.from({ length: 9 }, (_, i) => body(r.w, 5.5 + i * 0.9, 6.5))
    pull(r)
    // The last one it hits, it stays in.
    return file.filter((e) => hurt(e) > 0).length - 1
  },
  split: (mods) => {
    const r = range(mods)
    body(r.w, 7, 6.5)
    const flown = new Set<number>()
    pull(r, (rounds) => rounds.forEach((e) => flown.add(e.id)))
    return flown.size - 1
  },
  homing: (mods) => {
    const r = range(mods)
    // Fair game: it hates her. And far enough round the corner to want all the turn there is.
    const prey = body(r.w, 7.2, 8.6)
    prey.ai = { ...prey.ai, rel: { [r.me.id]: { hate: 100 } } } as Entity['ai']
    r.w.hostile = true
    let [most, was] = [0, NaN]
    pull(r, ([round]) => {
      if (!round) return
      const now = Math.atan2(round.vel.y, round.vel.x)
      if (!Number.isNaN(was)) most = Math.max(most, Math.abs(now - was))
      was = now
    })
    return Math.round((most * SIM_RATE * 180) / Math.PI)
  },
  explodeDamage: (mods) => {
    const r = range(mods)
    body(r.w, 7, 6.5)
    const beside = body(r.w, 7, 7.6)
    pull(r)
    return hurt(beside)
  },
  explodeRadius: (mods) => {
    const r = range(mods)
    body(r.w, 7, 6.5)
    let blast = 0
    for (let t = 0; t < 20; t++) {
      tickWorld(r.w, new Map([[0, { ...emptyInput(), attack: t === 0, aimX: 1 }]]))
      for (const e of r.w.events) if (e.type === 'explosion') blast = e.radius
    }
    return Math.round(blast * 10) / 10
  },
  lifesteal: (mods) => {
    const r = range(mods)
    const crowd = body(r.w, 7, 6.5)
    let healed = 0
    r.me.health = { ...r.me.health!, hp: 1, max: 100000 }
    for (let i = 0; i < 40; i++) pull(r, () => r.w.events.forEach((e) => e.type === 'lifesteal' && (healed += e.amount)))
    return Math.round((healed / hurt(crowd)) * 100)
  },
  killBlast: (mods) => {
    const r = range(mods)
    body(r.w, 7, 6.5, 1)
    const beside = body(r.w, 7, 7.6)
    pull(r)
    return hurt(beside)
  },
}
COUNT.splinter = COUNT.split

const MANY = Object.values(MODS).filter((d) => (d.behavior || d.trigger) && modMaxStacks(d.id) > 1)

describe('a second copy says what it adds, and the gun does it', () => {
  it.each(MANY.map((d) => d.id))('%s: every copy up to the last', (id) => {
    for (let have = 1; have < modMaxStacks(id); have++) {
      const sums = cardSums({ weapon: RIVET, mods: on([id, have]) }, id)
      expect(sums.length, `${id} on ${have}`).toBeGreaterThan(0)
      for (const { key, from, to, direction } of sums) {
        expect(Object.keys(COUNT), key).toContain(key)
        expect([COUNT[key](on([id, have])), COUNT[key](on([id, have + 1]))], `${id} on ${have}, ${key}`).toEqual([Number(from), Number(to)])
        expect(direction).toBe(1)
      }
    }
    // And one more than there can be adds nothing.
    expect(cardSums({ weapon: RIVET, mods: on([id, modMaxStacks(id)]) }, id)).toEqual([])
  })

  it('in words', () => {
    expect(card('bounce', 'bounce')).toEqual(['2 → 4 bounces ▲'])
    expect(card('pierce', 'pierce')).toEqual(['1 → 2 pierced ▲'])
    expect(card('split', 'split')).toEqual(['2 → 4 shards ▲'])
    expect(card('splinterShot', 'splinterShot')).toEqual(['4 → 8 shrapnel ▲'])
    expect(card('explosive', 'explosive')).toEqual(['14 → 28 blast dmg ▲', '1.6 → 3.2 tiles reach ▲'])
    expect(card('lifesteal', 'lifesteal')).toEqual(['13 → 23% healed ▲'])
    expect(card('homing', 'homing')).toEqual(['172 → 344°/s turn ▲'])
    expect(card('detonator', 'detonator')).toEqual(['24 → 48 blast dmg ▲'])
  })

  it('the first copy counts from nothing, so it says none of it, whatever else is on the gun', () => {
    for (const { id } of MANY)
      for (const other of ['frost', 'heavy', ...MANY.map((d) => d.id)].filter((x) => x !== id))
        expect(card(id, other).filter((s) => !/ dmg | spread|\/s /.test(s) || /blast/.test(s)), `${id} beside ${other}`).toEqual([])
  })

  it('another card taken beside it never claims to have moved it', () => {
    for (const { id } of MANY) for (const other of Object.keys(MODS).filter((x) => x !== id)) {
      const keys = cardSums({ weapon: RIVET, mods: on(id) }, other).map((s) => s.key)
      expect(keys.filter((k) => k in COUNT), `${other} beside ${id}`).toEqual([])
    }
  })

  it('on a full gun it still goes on, where the first copy lies; a stowed one says nothing', () => {
    expect(card('bounce', 'heavy', 'bounce', 'pierce', 'homing')).toEqual(['2 → 4 bounces ▲'])
    expect(card('bounce', 'heavy', 'pierce', 'homing', 'rapid', 'bounce')).toEqual([])
  })

  it('and the floor says it in one line: the sum instead of the words, and how often behind an element', () => {
    const line = (id: string, ...mods: (string | [string, number])[]): string | undefined =>
      cardDoes({ weapon: RIVET, mods: on(...mods) }, id)?.replaceAll(/[\u00a0\u2003]/g, ' ')
    expect(line('bounce')).toBe('bounces off walls')
    expect(line('bounce', 'bounce')).toBe('2 → 4 bounces ▲')
    expect(line('bounce', 'bounce', 'frost')).toBe('2 → 4 bounces ▲')
    expect(line('bounce', 'frost', 'bounce')).toBe('2 → 4 bounces ▲, every 2nd shot')
    expect(line('explosive', 'explosive')).toBe('14 → 28 blast dmg ▲ 1.6 → 3.2 tiles reach ▲')
    // Two sums and how often is more than anybody reads with something behind them.
    expect(line('explosive', 'frost', 'explosive')).toBe('14 → 28 blast dmg ▲, every 2nd shot')
    // One more taken behind an element also makes room for no shot that was not there.
    expect(line('homing', ['homing', 3])).toBe('chases what it can see')
  })

  it('no swing bounces, so a second copy is no more use to one than the first', () => {
    for (const { id } of MANY.filter((d) => d.behavior)) expect(cardSums({ weapon: WEAPONS.cageRam, mods: on(id) }, id), id).toEqual([])
  })
})
