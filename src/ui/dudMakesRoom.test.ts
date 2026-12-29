// Seven floors a Choke sat on a gun with one barrel, in one of four places, tightening
// the spread of a single rivet. Everything found after it went into the bag. It was
// never asked to move. It would have.
import { describe, expect, it } from 'vitest'
import { WEAPONS, type WeaponDef } from '../game/data/items'
import { MODS, modMaxStacks, stackMod } from '../game/data/mods'
import { makeEntity, type Entity, type WeaponMod } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { mulberry32 } from '../game/rng'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { draftCards, draftLoadout, floorDraftOffer } from '../game/systems/draft'
import { weaponStack } from '../game/systems/inventory'
import { executedCycle, makesRoom, modVerdict, STOWED_VERDICT, withPick } from '../game/systems/modEffect'
import { liveEntries, sequenceShape } from '../game/systems/modSequence'
import { expectWorldEqual, runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { InputCmd } from '../game/types'
import { addEntity, type World } from '../game/world'
import { buildInfoCard } from './inspectModel'
import { buildLoadout, cardSums, foundWords } from './loadoutModel'

const of = (...ids: string[]): WeaponMod[] => ids.map((id) => ({ id, stacks: 1 }))
const player = (w: World, id = 0): Entity => w.entities.find((e) => e.playerCtl?.playerId === id)!
const mods = (w: World, id = 0): WeaponMod[] => weaponStack(player(w, id))!.mods!
const ids = (w: World, id = 0): string[] => mods(w, id).map((m) => m.id)

/** A room, and in it one gun after the other. */
const room = (...guns: [string, WeaponMod[]][]): World => {
  const w = worldFromRows(walledRoom(20, 9))
  guns.forEach(([itemId, list], id) => {
    const p = spawnPlayer(w, id, 3.5 + 5 * id, 4.5)
    p.loadout = { inventory: [{ itemId, qty: 1, mods: list }], activeSlot: 0 }
    p.combat!.weapon = itemId
  })
  return deserializeWorld(serializeWorld(w))
}
const step = (w: World, cmd: Partial<InputCmd> = {}): World => runTicks(w, new Map([[0, cmd]]), 1)
const gem = (w: World, modId: string, who = 0): Entity => {
  const { x, y } = player(w, who).pos
  const e = makeEntity('pickup', `mod.${modId}`, x, y, 0.3)
  e.pickup = { itemId: modId, qty: 1 }
  return addEntity(w, e)
}
/** A whole cycle as the player gets to feel it: a cast's own cooldown is only felt
 * through its pull's. */
const felt = (def: WeaponDef, list: WeaponMod[]): unknown =>
  executedCycle(def, list).map((p) => ({ ...p, casts: p.casts.map((c) => ({ ...c, cooldownTicks: 0 })) }))
/** Off the floor, and out of the hand: both the way the game does it. */
const WAYS: [string, (w: World, modId: string) => void][] = [
  ['walked over', (w, modId) => void (gem(w, modId), step(w))],
  ['taken from the hand', (w, modId) => {
    player(w).playerCtl!.draft = { offer: ['heavy', modId], cursor: 0, until: w.tick + 99, held: 0 }
    step(w, { draftPick: 1 })
  }],
  ['taken by the clock', (w, modId) => {
    player(w).playerCtl!.draft = { offer: [modId], cursor: 0, until: w.tick, held: 0 }
    step(w)
  }],
]
const FULL = of('pierce', 'choke', 'bounce', 'split')

describe.each(WAYS)('a card %s', (_, take) => {
  it('goes to the dud`s place on a full gun, and the dud to the bag', () => {
    const w = room(['rivetDriver', FULL])
    take(w, 'overload')
    expect(ids(w)).toEqual(['pierce', 'overload', 'bounce', 'split', 'choke'])
  })

  it('goes to the bag, as ever, where all four work', () => {
    const w = room(['rivetDriver', of('pierce', 'homing', 'bounce', 'split')])
    take(w, 'overload')
    expect(ids(w)).toEqual(['pierce', 'homing', 'bounce', 'split', 'overload'])
  })

  it('goes to the free place while there is one, dud or no dud', () => {
    const w = room(['rivetDriver', of('choke', 'pierce', 'bounce')])
    take(w, 'overload')
    expect(ids(w)).toEqual(['choke', 'pierce', 'bounce', 'overload'])
  })

  it('that is a dud itself moves nobody', () => {
    const w = room(['cageRam', of('pierce', 'overload', 'heavy', 'frost', 'rapid', 'shock', 'incendiary', 'detonator')])
    expect(modVerdict(WEAPONS.cageRam, mods(w), 'pierce').kind).toBe('inert')
    take(w, 'bounce')
    expect(ids(w)).toEqual(['pierce', 'overload', 'heavy', 'frost', 'rapid', 'shock', 'incendiary', 'detonator', 'bounce'])
  })

  it('a second copy of one in the bag comes out of it, both of them; one there is no more of stays', () => {
    const w = room(['rivetDriver', [...FULL, { id: 'overload', stacks: 1 }]])
    take(w, 'overload')
    expect(mods(w)).toEqual([...of('pierce'), { id: 'overload', stacks: 2 }, ...of('bounce', 'split', 'choke')])
    const all = { id: 'overload', stacks: modMaxStacks('overload') }
    const spent = room(['rivetDriver', [...FULL, all]])
    take(spent, 'overload')
    expect(mods(spent)).toEqual([...FULL, all])
  })

  it('a dud of three goes with all three, and of two duds the first', () => {
    const w = room(['rivetDriver', [{ id: 'choke', stacks: 3 }, ...of('pierce', 'bounce', 'split')]])
    take(w, 'overload')
    expect(mods(w)).toEqual([...of('overload', 'pierce', 'bounce', 'split'), { id: 'choke', stacks: 3 }])
    const ram = room(['cageRam', of('overload', 'pierce', 'bounce', 'heavy', 'frost', 'rapid', 'shock', 'incendiary')])
    take(ram, 'detonator')
    expect(ids(ram).slice(0, 3)).toEqual(['overload', 'detonator', 'bounce'])
    expect(ids(ram).at(-1)).toBe('pierce')
  })
})

describe('whatever is on whatever gun', () => {
  // Every weapon, a few hundred guns each, and every card there is.
  const cases = function* (): Generator<[string, WeaponMod[], string]> {
    const rng = mulberry32(1229)
    const all = Object.keys(MODS)
    for (const id of Object.keys(WEAPONS)) {
      if (id === 'fists') continue
      const { slots } = sequenceShape(WEAPONS[id])
      for (let n = 0; n < 40; n++) {
        const pool = [...all]
        const list = Array.from({ length: Math.min(pool.length - 1, slots + rng.int(0, 2)) }, () => {
          const [mod] = pool.splice(rng.int(0, pool.length - 1), 1)
          return { id: mod, stacks: rng.int(1, modMaxStacks(mod)) }
        })
        yield [id, list, all[rng.int(0, all.length - 1)]]
      }
    }
  }

  it('nothing is lost, nothing that works is moved, and the words said before are true after', () => {
    let moved = 0
    let stayed = 0
    for (const [id, before, card] of cases()) {
      const def = WEAPONS[id]
      const what = `${card} on ${id} with ${JSON.stringify(before)}`
      const said = draftCards([card], { weapon: def, mods: before })[0].verdict!
      const dud = makesRoom(def, before, card)
      const after = withPick(def, before, card)
      const plain = stackMod(before.map((m) => ({ ...m })), card, 1)
      const sorted = (list: WeaponMod[]) => [...list].sort((a, b) => (a.id < b.id ? -1 : 1))
      expect(sorted(after), what).toEqual(sorted(plain))
      const live = liveEntries(before, sequenceShape(def).slots)
      for (const i of live) {
        if (modVerdict(def, before, before[i].id).kind === 'inert') continue
        expect(after[i].id, `${what}: place ${i} works`).toBe(before[i].id)
      }
      if (dud) {
        moved++
        expect(said, what).toEqual({ kind: 'live' })
        expect(modVerdict(def, after, card), what).toEqual({ kind: 'live' })
        expect(modVerdict(def, after, dud), what).toEqual(STOWED_VERDICT)
        // It was truly idle: the gun without it was the same gun.
        const window = live.map((i) => before[i])
        expect(felt(def, window.filter((m) => m.id !== dud)), what).toEqual(felt(def, window))
      } else {
        stayed++
        expect(after, what).toEqual(plain)
        if (!before.some((m) => m.id === card)) expect(modVerdict(def, after, card), what).toEqual(said)
      }
    }
    expect(moved).toBeGreaterThan(50)
    expect(stayed).toBeGreaterThan(200)
  })
})

describe('what is said of it', () => {
  it('a dud is a dud with a full bag too, on the pause card as in the hand', () => {
    const w = room(['rivetDriver', [...FULL, ...of('heavy', 'rapid')]])
    const chip = buildLoadout(player(w))!.mods.find((m) => m.id === 'choke')!
    expect(chip.verdict).toEqual({ kind: 'inert', reason: 'no effect on this weapon' })
  })

  it('the card, the gem on the floor and the line at the pickup: what it does, and not "stowed"', () => {
    const w = room(['rivetDriver', FULL])
    const gun = draftLoadout(player(w))!
    const said = cardSums(gun, 'overload')
    expect(said.find((s) => s.key === 'damage')).toMatchObject({ from: '14', direction: 1 })
    const e = gem(w, 'overload')
    const row = buildInfoCard(e, { self: player(w) }).rows.find((r) => r.label === 'On your weapon')!
    const plain = (s: string): string => s.replace(/[\u00a0\u2003]/g, ' ')
    expect(plain(row.value)).toMatch(/^14 → \d+ dmg ▲/)
    const before = structuredClone(gun)
    step(w)
    const found = foundWords(player(w), 'overload', false, before)
    expect(found.but).toBeUndefined()
    expect(plain(found.does!)).toBe(plain(row.value))
    // And that is what the gun does now.
    expect(executedCycle(WEAPONS.rivetDriver, mods(w))[0].casts[0].damage).toBe(Number(said[0].to))
  })

  it('the cursor lies on the card that a dud makes room for', () => {
    let seen = 0
    for (let seed = 1; seed < 60 && seen < 3; seed++) {
      const offer = floorDraftOffer(seed, 1)
      const [one] = offer
      const def = WEAPONS.rivetDriver
      if (FULL.some((m) => offer.includes(m.id)) || !makesRoom(def, FULL, one)) continue
      seen++
      const w = room(['rivetDriver', FULL])
      w.seed = seed
      Object.assign(w.mission, { exitUnlocked: true })
      const p = player(w)
      p.pos = { x: w.level.exit.x + 0.5, y: w.level.exit.y + 0.5 }
      step(w)
      expect(player(w).playerCtl!.draft).toMatchObject({ offer, cursor: 0 })
    }
    expect(seen).toBe(3)
  })
})

describe('more than one, and later', () => {
  it('each on their own gun; the friend`s dud stays where it is', () => {
    const w = room(['rivetDriver', FULL], ['rivetDriver', FULL])
    gem(w, 'overload', 1)
    step(w)
    expect(ids(w, 0)).toEqual(FULL.map((m) => m.id))
    expect(ids(w, 1)).toEqual(['pierce', 'overload', 'bounce', 'split', 'choke'])
  })

  it('an older save with a dud on it is left as it is until something is taken; and a save is the same run', () => {
    const w = room(['rivetDriver', [...FULL, ...of('overload')]])
    for (let i = 0; i < 30; i++) step(w)
    expect(ids(w)).toEqual([...FULL.map((m) => m.id), 'overload'])
    const again = deserializeWorld(serializeWorld(w))
    for (const x of [w, again]) {
      gem(x, 'heavy')
      for (let i = 0; i < 40; i++) step(x, { attack: true })
    }
    expect(ids(w)).toEqual(['pierce', 'heavy', 'bounce', 'split', 'overload', 'choke'])
    expectWorldEqual(w, again)
  })
})
