// Fire meets water, and says so (#147).
//
// From the shift log of the pump crew, Bog Causeway 3: "Lit the drowner. It
// hissed at us and kept walking. Lit it again and THEN it burned." The rule was
// always there (fire on a wet body only dries it); nothing on screen told
// anyone. These tests pin the tell: a `steam` event exactly when burning cancels
// wet, a `burnDoused` when water cancels burning, and never a machine-gun of
// either while a body stands where the two keep meeting.
//
// The rule itself is pinned in elementVerbs.test.ts. Everything here that can
// run through the real tick does.

import { describe, expect, it } from 'vitest'
import { ELEMENTS } from '../data/elements'
import type { Entity } from '../entity'
import { TIDE_FLOOD, TIDE_PERIOD, inFlood } from '../floorModifiers'
import { spawnPlayer } from '../player'
import { spawnNpc } from '../populate'
import { deserializeWorld, serializeWorld } from '../serialize'
import { arm, expectWorldEqual, runTicks, worldFromRows } from '../testkit'
import type { InputCmd, SimEvent } from '../types'
import type { World } from '../world'
import { kill } from './combat'
import { igniteCell } from './fire'
import { freeze, shock, wet } from './interactions'
import { addStatus, applyStatus, hasStatus, isWet, STEAM_GAP_TICKS } from './statusFx'

type Steam = Extract<SimEvent, { type: 'steam' }>
type Doused = Extract<SimEvent, { type: 'burnDoused' }>

const steams = (evs: readonly SimEvent[]): Steam[] => evs.filter((e): e is Steam => e.type === 'steam')
const douses = (evs: readonly SimEvent[]): Doused[] => evs.filter((e): e is Doused => e.type === 'burnDoused')

/** The pump crew's causeway: a dry walkway along the top, open bog below it. */
const CAUSEWAY = [
  '################',
  '#..............#',
  '#.@............#',
  '#~~~~~~~~~~~~~~#',
  '#~~~~~~~~~~~~~~#',
  '#~~~~~~~~~~~~~~#',
  '################',
]
const BOG_Y = 4.5
const DRY_Y = 1.5

const causeway = (): World => worldFromRows(CAUSEWAY, { seed: 147 })

/** The tide is in from this tick on, for TIDE_FLOOD ticks. */
const flood = (w: World): void => {
  w.modifier = { kind: 'bogTide', since: w.tick - (TIDE_PERIOD - TIDE_FLOOD) }
}

/** Okoro, the drowned diver: rooted, and tough enough to outlast any test. */
const okoro = (w: World, x: number, y: number, hp = 5000): Entity => {
  const e = spawnNpc(w, 'mutant', x, y)
  e.speed = 0
  e.ai!.guard = true
  e.health = { hp, max: hp, iframes: 0 }
  return e
}

const nobody = new Map<number, Partial<InputCmd>>()

/** Run `n` ticks, collecting every event with the tick it was pushed on. */
const watch = (
  w: World,
  n: number,
  inputs: Map<number, Partial<InputCmd>> = nobody,
  each?: () => void,
): { tick: number; ev: SimEvent }[] => {
  const seen: { tick: number; ev: SimEvent }[] = []
  for (let i = 0; i < n; i++) {
    const tick = w.tick
    runTicks(w, inputs, 1)
    for (const ev of w.events) seen.push({ tick, ev })
    each?.()
  }
  return seen
}

const ticksOf = (seen: { tick: number; ev: SimEvent }[], type: SimEvent['type'], id: number): number[] =>
  seen.filter(({ ev }) => ev.type === type && 'entityId' in ev && ev.entityId === id).map(({ tick }) => tick)

describe('burning cancels wet: one `steam`, at the body', () => {
  it('names the body and where it stood', () => {
    const w = causeway()
    const diver = okoro(w, 6.25, 1.75)
    wet(w, diver)
    w.events.length = 0
    applyStatus(w, diver, 'burning', 240, 999)
    expect(w.events).toEqual([{ type: 'steam', x: 6.25, y: 1.75, entityId: diver.id }])
    expect(isWet(diver)).toBe(false)
    expect(hasStatus(diver, 'burning')).toBe(false)
  })

  it('a real incendiary round fired by a player: the first steams, the second lights', () => {
    const w = causeway()
    const p = spawnPlayer(w, 0, 3.5, DRY_Y)
    p.facing = 0
    arm(p, 'rivetDriver').mods = [{ id: 'incendiary', stacks: 1 }]
    const diver = okoro(w, 8.5, DRY_Y)
    wet(w, diver)
    let litAt = -1
    const seen = watch(w, 60, new Map([[0, { aimX: 1, attack: true }]]), () => {
      if (litAt < 0 && hasStatus(diver, 'burning')) litAt = w.tick - 1
    })
    const hits = seen.filter(({ ev }) => ev.type === 'hit' && ev.targetId === diver.id).map(({ tick }) => tick)
    const puffs = ticksOf(seen, 'steam', diver.id)
    expect(puffs).toEqual([hits[0]]) // the round that dried him, on the tick it landed
    expect(litAt).toBe(hits[1])
  })

  it('floor fire: a soaked body steams once, then catches on the next tick', () => {
    const w = causeway()
    const diver = okoro(w, 6.5, DRY_Y)
    wet(w, diver)
    igniteCell(w, 6, 1)
    const t0 = w.tick
    const lit: boolean[] = []
    const seen = watch(w, 100, nobody, () => lit.push(hasStatus(diver, 'burning')))
    expect(ticksOf(seen, 'steam', diver.id)).toEqual([t0])
    expect(lit[0]).toBe(false)
    expect(lit.slice(1).every(Boolean)).toBe(true)
  })

  it('a soaked player gets the same tell as a monster', () => {
    const w = causeway()
    const p = spawnPlayer(w, 0, 6.5, DRY_Y)
    wet(w, p)
    igniteCell(w, 6, 1)
    expect(ticksOf(watch(w, 5), 'steam', p.id)).toEqual([0])
  })

  it('a fireproof body still dries, so it still steams', () => {
    const w = causeway()
    const diver = okoro(w, 6.5, DRY_Y)
    diver.resist = { burning: 0 }
    wet(w, diver)
    applyStatus(w, diver, 'burning', 240)
    expect(isWet(diver)).toBe(false)
    expect(steams(w.events)).toHaveLength(1)
  })
})

describe('and in no other case', () => {
  const cases: [string, (w: World, e: Entity) => void][] = [
    ['burning a dry body', (w, e) => applyStatus(w, e, 'burning', 240)],
    ['burning a body that already burns', (w, e) => {
      applyStatus(w, e, 'burning', 240)
      applyStatus(w, e, 'burning', 240)
    }],
    ['soaking a dry body', (w, e) => wet(w, e)],
    ['soaking a soaked body', (w, e) => {
      wet(w, e)
      wet(w, e)
    }],
    ['a zero-tick burn on a wet body', (w, e) => {
      wet(w, e)
      applyStatus(w, e, 'burning', 0)
    }],
    ['a negative burn on a wet body', (w, e) => {
      wet(w, e)
      applyStatus(w, e, 'burning', -30)
    }],
    ['a NaN burn on a wet body', (w, e) => {
      wet(w, e)
      applyStatus(w, e, 'burning', NaN)
    }],
    ['freezing a wet body', (w, e) => {
      wet(w, e)
      freeze(w, e)
    }],
    ['shocking a wet body', (w, e) => {
      wet(w, e)
      shock(w, e)
    }],
    ['spores on a wet body', (w, e) => {
      wet(w, e)
      addStatus(w, e, 'spore', 60)
    }],
  ]
  it.each(cases)('%s makes neither steam nor a douse', (_label, act) => {
    const w = causeway()
    const diver = okoro(w, 6.5, DRY_Y)
    act(w, diver)
    expect([...steams(w.events), ...douses(w.events)]).toEqual([])
    expect(diver.lockout?.steam).toBeUndefined()
  })

  it.each([0, -30, NaN])('a %s-tick burn leaves a wet body wet', (ticks) => {
    const w = causeway()
    const diver = okoro(w, 6.5, DRY_Y)
    wet(w, diver)
    applyStatus(w, diver, 'burning', ticks)
    expect(isWet(diver)).toBe(true)
  })

  it('a corpse does not hiss, however wet it died', () => {
    const w = causeway()
    const diver = okoro(w, 6.5, DRY_Y)
    wet(w, diver)
    kill(w, diver)
    expect(diver.fx?.wet).toBeDefined() // the case is real: the corpse keeps its water
    w.events.length = 0
    applyStatus(w, diver, 'burning', 240)
    expect(steams(w.events)).toEqual([])
  })

  it('the round that KILLS a wet body spends no steam on it', () => {
    const w = causeway()
    const p = spawnPlayer(w, 0, 3.5, DRY_Y)
    p.facing = 0
    arm(p, 'rivetDriver').mods = [{ id: 'incendiary', stacks: 1 }]
    const diver = okoro(w, 8.5, DRY_Y, 1)
    wet(w, diver)
    const seen = watch(w, 40, new Map([[0, { aimX: 1, attack: true }]]))
    expect(seen.some(({ ev }) => ev.type === 'death' && ev.entityId === diver.id)).toBe(true)
    expect(ticksOf(seen, 'steam', diver.id)).toEqual([])
  })

  it('water that dried off on its own is gone: the late fire lights him with no puff', () => {
    const w = causeway()
    const diver = okoro(w, 6.5, DRY_Y)
    wet(w, diver)
    runTicks(w, nobody, ELEMENTS.wet.durationTicks + 1)
    w.events.length = 0
    applyStatus(w, diver, 'burning', 240)
    expect(hasStatus(diver, 'burning')).toBe(true)
    expect(steams(w.events)).toEqual([])
  })
})

describe('the other way round: water on a burning body', () => {
  it('says `burnDoused` with nothing left to burn, never `steam`', () => {
    const w = causeway()
    const diver = okoro(w, 6.5, BOG_Y)
    applyStatus(w, diver, 'burning', 240)
    w.events.length = 0
    wet(w, diver)
    expect(w.events).toEqual([{ type: 'burnDoused', x: 6.5, y: BOG_Y, entityId: diver.id, remainingTicks: 0 }])
    expect(hasStatus(diver, 'burning')).toBe(false)
    expect(isWet(diver)).toBe(true)
  })

  it('the tide coming in over a burning crew douses each of them once', () => {
    const w = causeway()
    const crew = [4.5, 7.5, 10.5].map((x) => okoro(w, x, BOG_Y))
    const ashore = okoro(w, 12.5, DRY_Y)
    for (const e of [...crew, ashore]) applyStatus(w, e, 'burning', 600)
    runTicks(w, nobody, 5)
    flood(w)
    const t0 = w.tick
    const seen = watch(w, TIDE_FLOOD)
    for (const e of crew) expect(ticksOf(seen, 'burnDoused', e.id)).toEqual([t0])
    expect(ticksOf(seen, 'burnDoused', ashore.id)).toEqual([])
    expect(steams(seen.map((s) => s.ev))).toEqual([])
    expect(hasStatus(ashore, 'burning')).toBe(true)
  })
})

describe('no hiss-storm: a body where fire and water keep meeting', () => {
  // The case is real, not hypothetical. In a flooded low cell that is also on
  // fire, modifierSystem soaks the body and fireSystem dries it again, both on
  // EVERY tick, for the whole ten seconds of the flood.
  const boil = (): { w: World; diver: Entity } => {
    const w = causeway()
    const diver = okoro(w, 6.5, BOG_Y)
    igniteCell(w, 6, 4)
    flood(w)
    return { w, diver }
  }

  it('fire dries him every single tick of the flood, and he puffs only every STEAM_GAP_TICKS', () => {
    const { w, diver } = boil()
    let dried = 0
    const seen = watch(w, TIDE_FLOOD, nobody, () => {
      // Still in the flood, yet dry and unlit at the tick's end: the tide wet
      // him and the fire boiled it off, both inside this tick.
      if (!isWet(diver) && !hasStatus(diver, 'burning')) dried++
    })
    expect(dried).toBe(TIDE_FLOOD)
    const want: number[] = []
    for (let t = 0; t < TIDE_FLOOD; t += STEAM_GAP_TICKS) want.push(t)
    expect(ticksOf(seen, 'steam', diver.id)).toEqual(want)
    expect(douses(seen.map((s) => s.ev))).toEqual([])
  })

  it('when the tide goes out the puffing stops and the fire finally takes', () => {
    const { w, diver } = boil()
    runTicks(w, nobody, TIDE_FLOOD)
    expect(inFlood(w, diver)).toBe(false)
    const seen = watch(w, 40)
    expect(ticksOf(seen, 'steam', diver.id)).toEqual([])
    expect(hasStatus(diver, 'burning')).toBe(true)
  })

  it('a crowd boils body by body: one diver puffing never silences the next', () => {
    const w = causeway()
    const a = okoro(w, 6.5, BOG_Y)
    const b = okoro(w, 9.5, BOG_Y)
    igniteCell(w, 6, 4)
    igniteCell(w, 9, 4)
    flood(w)
    const seen = watch(w, 1)
    expect(ticksOf(seen, 'steam', a.id)).toEqual([0])
    expect(ticksOf(seen, 'steam', b.id)).toEqual([0])
  })

  it('a burst of fire rounds into a wading body: relit and re-doused each tick, still one puff per gap', () => {
    const w = causeway()
    const diver = okoro(w, 6.5, BOG_Y)
    flood(w)
    const seen: { tick: number; ev: SimEvent }[] = []
    for (let i = 0; i < STEAM_GAP_TICKS * 3; i++) {
      const tick = w.tick
      runTicks(w, nobody, 1) // the tide soaks him, and puts him out if he was lit
      applyStatus(w, diver, 'burning', 240, 999) // dries him
      applyStatus(w, diver, 'burning', 240, 999) // lights him
      expect(hasStatus(diver, 'burning')).toBe(true)
      for (const ev of w.events) seen.push({ tick, ev })
    }
    const both = [...ticksOf(seen, 'steam', diver.id), ...ticksOf(seen, 'burnDoused', diver.id)].sort((x, y) => x - y)
    expect(both).toHaveLength(3)
    for (let i = 1; i < both.length; i++) expect(both[i] - both[i - 1]).toBeGreaterThanOrEqual(STEAM_GAP_TICKS)
  })

  it('a second soaking after the gap earns a second puff, to the tick', () => {
    for (const [wait, puffs] of [[STEAM_GAP_TICKS - 1, 0], [STEAM_GAP_TICKS, 1]]) {
      const w = causeway()
      const diver = okoro(w, 6.5, DRY_Y)
      wet(w, diver)
      applyStatus(w, diver, 'burning', 240)
      runTicks(w, nobody, wait)
      w.events.length = 0
      wet(w, diver)
      applyStatus(w, diver, 'burning', 240)
      expect(steams(w.events), `after ${wait} ticks`).toHaveLength(puffs)
      expect(isWet(diver)).toBe(false) // the RULE never waits for the puff
    }
  })
})

describe('the tell is only a tell', () => {
  it('changes no other rule: a body that just steamed freezes, stuns and panics as ever', () => {
    const w = causeway()
    const [a, b, c] = [4.5, 7.5, 10.5].map((x) => okoro(w, x, DRY_Y))
    for (const e of [a, b, c]) {
      wet(w, e)
      applyStatus(w, e, 'burning', 240)
    }
    freeze(w, a)
    applyStatus(w, b, 'stun', 20)
    applyStatus(w, c, 'burning', 240)
    expect(hasStatus(a, 'frozen')).toBe(true)
    expect(b.status!.stun).toBe(20)
    expect(hasStatus(c, 'burning')).toBe(true)
    expect(c.lockout!.panic.tier).toBe(1)
  })

  it('draws nothing from the world rng', () => {
    const w = causeway()
    const diver = okoro(w, 6.5, DRY_Y)
    wet(w, diver)
    const before = serializeWorld(w).rng
    applyStatus(w, diver, 'burning', 240)
    expect(steams(w.events)).toHaveLength(1)
    expect(serializeWorld(w).rng).toEqual(before)
  })

  it('leaves no trace on the body once the gap has passed', () => {
    const w = causeway()
    const diver = okoro(w, 6.5, DRY_Y)
    wet(w, diver)
    applyStatus(w, diver, 'burning', 240)
    expect(diver.lockout?.steam).toBeDefined()
    runTicks(w, nobody, STEAM_GAP_TICKS + 1)
    expect(diver.lockout?.steam).toBeUndefined()
  })

  it('a save taken mid-boil resumes puffing on the same beat', () => {
    const w = causeway()
    const diver = okoro(w, 6.5, BOG_Y)
    igniteCell(w, 6, 4)
    flood(w)
    runTicks(w, nobody, 7) // between two puffs
    const copy = deserializeWorld(serializeWorld(w))
    const a = watch(w, 60)
    const b = watch(copy, 60)
    expect(ticksOf(b, 'steam', diver.id)).toEqual(ticksOf(a, 'steam', diver.id))
    expect(ticksOf(a, 'steam', diver.id).length).toBeGreaterThan(2)
    expectWorldEqual(w, copy)
  })
})
