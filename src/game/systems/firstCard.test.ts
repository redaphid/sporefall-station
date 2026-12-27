// Where the cursor lies when the cards come down. The hand takes the card under it
// after twenty seconds, or when a friend finds the stairs; so somebody who put the
// phone down to pour the tea should not come back to a gun with a dud in it.

import { describe, expect, it } from 'vitest'
import type { Entity, WeaponMod } from '../entity'
import { spawnPlayer } from '../player'
import { populateWorld } from '../populate'
import { deserializeWorld, serializeWorld } from '../serialize'
import { playerSpawnPoint } from '../spawnPlacement'
import { runTicks } from '../testkit'
import { emptyInput, type InputCmd } from '../types'
import { createWorld, tickWorld, type World } from '../world'
import { WEAPONS } from '../data/items'
import { dealFloorDraft, dealOpeningDraft, DRAFT_TICKS, draftCards, draftLoadout, floorDraftOffer, OPENING_DRAFT_STREAM } from './draft'
import { weaponStack } from './inventory'
import { nextFloor, setupFloor } from './missions'

const player = (w: World, id = 0): Entity => w.entities.find((e) => e.playerCtl?.playerId === id)!
const hand = (w: World, id = 0) => player(w, id).playerCtl!.draft!

const run = (seed: number, players = 1): World => {
  const w = createWorld(seed, 1)
  populateWorld(w)
  setupFloor(w)
  for (let i = 0; i < players; i++) {
    const at = playerSpawnPoint(w.level, i)
    spawnPlayer(w, i, at.x, at.y)
  }
  return deserializeWorld(serializeWorld(w))
}

/** Put a gun and its mods into a player's hands. */
const arm = (p: Entity, weapon: string, mods: WeaponMod[] = []): Entity => {
  p.loadout = { inventory: [{ itemId: weapon, qty: 1, mods }], activeSlot: 0 }
  p.combat!.weapon = weapon
  return p
}
const of = (...ids: string[]): WeaponMod[] => ids.map((id) => ({ id, stacks: 1 }))

/** What each card of the hand would do for them, in the words on the card. */
const says = (w: World, id = 0): string[] =>
  draftCards(hand(w, id).offer, draftLoadout(player(w, id))).map(({ verdict }) => (verdict!.kind === 'live' ? 'live' : verdict!.reason))

/** Deal to a gun until the cards say what the case needs. The seeds are walked in order. */
const dealUntil = (weapon: string, mods: WeaponMod[], want: (said: string[]) => boolean): { w: World; said: string[] } => {
  const w = run(1)
  const p = arm(player(w), weapon, mods)
  for (w.seed = 1; w.seed < 4000; w.seed++) {
    delete p.playerCtl!.draft
    dealFloorDraft(w, 1)
    const said = says(w)
    if (want(said)) return { w, said }
  }
  throw new Error('no such hand')
}
const NOTHING = 'no effect on this weapon'
const STOWED = 'stowed: swap it in'
const FULL = of('pierce', 'bounce', 'split', 'frost')

describe('the hand opens on the first card that does something', () => {
  it('a dud in front is passed over', () => {
    const { w, said } = dealUntil('rivetDriver', [], (s) => s[0] === NOTHING)
    expect(said.slice(0, 2)).toEqual([NOTHING, 'live'])
    expect(hand(w).cursor).toBe(1)
  })

  it('two duds in front are, too', () => {
    const { w } = dealUntil('cageRam', [], (s) => s[0] !== 'live' && s[1] !== 'live' && s[2] === 'live')
    expect(hand(w).cursor).toBe(2)
  })

  it('and a hand whose first card is good opens as it always has', () => {
    const { w, said } = dealUntil('rivetDriver', [], (s) => s[0] === 'live' && s[2] === NOTHING)
    expect(said[0]).toBe('live')
    expect(hand(w).cursor).toBe(0)
  })

  it('on a full gun: one that can be swapped in before one that does nothing at all', () => {
    const { w } = dealUntil('rivetDriver', FULL, (s) => s[0] === 'already maxed' || (s[0] !== 'live' && s[0] !== STOWED && s.includes(STOWED) && !s.includes('live')))
    expect(says(w)[hand(w).cursor]).toBe(STOWED)
    expect(hand(w).cursor).toBe(says(w).indexOf(STOWED))
  })

  it('but one that works right now before either', () => {
    const { w } = dealUntil('rivetDriver', FULL, (s) => s[0] === STOWED && s[2] === 'live' && s[1] !== 'live')
    expect(hand(w).cursor).toBe(2)
  })

  it('rather nothing than worse: a card that only spoils the gun is the last choice', () => {
    const { w, said } = dealUntil('cageRam', [], (s) => /only/.test(s[0]) && s.slice(1).some((r) => /no effect/.test(r)) && !s.includes('live'))
    expect(said[hand(w).cursor]).toBe('no effect on melee')
  })

  it('three of a kind: the first', () => {
    const { w, said } = dealUntil('rivetDriver', FULL, (s) => s.every((r) => r === STOWED))
    expect(said).toEqual([STOWED, STOWED, STOWED])
    expect(hand(w).cursor).toBe(0)
  })

  const builds: [string, WeaponMod[]][] = [
    ['rivetDriver', []],
    ['rivetDriver', FULL],
    ['rivetDriver', of('choke', 'choke2-is-not-a-mod', 'pierce')],
    ['cageRam', []],
    ['fists', []],
    ...Object.values(WEAPONS).filter((d) => d.kind === 'ranged').map((d): [string, WeaponMod[]] => [d.id, of('overload')]),
  ]
  it('for every gun and four hundred hands: never past a card that works, never on a worse one than need be', () => {
    const w = run(1)
    const p = player(w)
    for (const [weapon, mods] of builds) {
      arm(p, weapon, structuredClone(mods))
      for (w.seed = 1; w.seed <= 400; w.seed++) {
        delete p.playerCtl!.draft
        dealFloorDraft(w, 3)
        const said = says(w)
        const { cursor, offer } = hand(w)
        expect(offer, 'the cards themselves are everybody’s').toEqual(floorDraftOffer(w.seed, 3))
        const works = said.indexOf('live')
        if (works >= 0) expect(cursor, `${weapon} ${said}`).toBe(works)
        else if (said.includes(STOWED)) expect(cursor, `${weapon} ${said}`).toBe(said.indexOf(STOWED))
        else if (said.some((r) => !/^only/.test(r))) expect(said[cursor], `${weapon} ${said}`).not.toMatch(/^only/)
        else expect(cursor).toBe(0)
      }
    }
  }, 60_000)
})

describe('whose hand it is', () => {
  it('each has their own gun, and their own first card', () => {
    const w = run(1, 3)
    arm(player(w, 0), 'rivetDriver')
    arm(player(w, 1), 'cageRam')
    arm(player(w, 2), 'rivetDriver', structuredClone(FULL))
    let differ = 0
    for (w.seed = 1; w.seed <= 300; w.seed++) {
      for (const id of [0, 1, 2]) delete player(w, id).playerCtl!.draft
      dealFloorDraft(w, 1)
      expect(hand(w, 1).offer).toEqual(hand(w, 0).offer)
      for (const id of [0, 1, 2]) {
        const works = says(w, id).indexOf('live')
        if (works >= 0) expect(hand(w, id).cursor).toBe(works)
      }
      differ += Number(hand(w, 0).cursor !== hand(w, 1).cursor)
    }
    expect(differ).toBeGreaterThan(50)
  })

  it('the next hand is judged by the gun as the last card left it', () => {
    const w = run(1)
    let seen = 0
    for (w.seed = 1; w.seed < 3000 && seen < 5; w.seed++) {
      const p = arm(player(w), 'rivetDriver', of('pierce', 'bounce', 'split'))
      delete p.playerCtl!.draft
      dealFloorDraft(w, 1)
      const before = draftCards(floorDraftOffer(w.seed, 2), draftLoadout(p)).findIndex((c) => c.verdict!.kind === 'live')
      dealFloorDraft(w, 2) // a friend is down the stairs already: the open hand is taken for them
      expect(weaponStack(p)!.mods).toHaveLength(4)
      const works = says(w).indexOf('live')
      if (works === before) continue
      seen++
      expect(hand(w).cursor).toBe(works >= 0 ? works : says(w).indexOf(STOWED))
    }
    expect(seen).toBe(5)
  })

  it('no gun, no loadout, a gun nobody has heard of: the first card, and nothing falls over', () => {
    const w = run(1, 3)
    delete player(w, 0).combat
    delete player(w, 1).loadout
    player(w, 1).combat!.weapon = 'fists'
    player(w, 2).combat!.weapon = 'a-thing-from-an-old-save'
    for (w.seed = 1; w.seed <= 50; w.seed++) {
      for (const id of [0, 1, 2]) delete player(w, id).playerCtl!.draft
      expect(() => dealFloorDraft(w, 1)).not.toThrow()
      expect([hand(w, 0).cursor, hand(w, 2).cursor]).toEqual([0, 0])
    }
  })
})

describe('and what comes of it, through the real ticks', () => {
  /** The opening hands of this seed lead with a dud for the gun everybody lands with. */
  const dudFirst = (): World => {
    for (let seed = 1; seed < 200; seed++) {
      const w = createWorld(seed, 1)
      setupFloor(w)
      const at = playerSpawnPoint(w.level, 0)
      spawnPlayer(w, 0, at.x, at.y)
      dealOpeningDraft(w)
      if (says(w)[0] === NOTHING) return deserializeWorld(serializeWorld(w))
    }
    throw new Error('no such landing')
  }

  it('nobody touches anything for twenty seconds: a mod that works is on the gun', () => {
    const w = dudFirst()
    const good = hand(w).offer[1]
    expect(hand(w)).toMatchObject({ cursor: 1, opening: true })
    runTicks(w, new Map(), DRAFT_TICKS + 1)
    expect(player(w).playerCtl!.draft).toBeUndefined()
    expect(weaponStack(player(w))!.mods).toEqual([{ id: good, stacks: 1 }])
  })

  it('the dud can still be had: one step back and take it', () => {
    const w = dudFirst()
    const dud = hand(w).offer[0]
    const step = (c: Partial<InputCmd>): void => tickWorld(w, new Map([[0, { ...emptyInput(), ...c }]]))
    step({})
    step({ moveX: -1 })
    step({})
    step({ attack: true })
    expect(weaponStack(player(w))!.mods).toEqual([{ id: dud, stacks: 1 }])
  })

  it('a trigger held from the landing takes nothing, wherever the cursor lies', () => {
    const w = dudFirst()
    runTicks(w, new Map([[0, { ...emptyInput(), attack: true, moveX: 1 }]]), 30)
    expect(hand(w).cursor).toBe(1)
    expect(weaponStack(player(w))?.mods ?? []).toEqual([])
  })

  it('no dice are thrown for it: the world is the same but for the cursor', () => {
    const deal = (mods: WeaponMod[]): World => {
      const w = run(2)
      arm(player(w), 'rivetDriver', mods)
      nextFloor(w)
      dealFloorDraft(w, 1)
      return w
    }
    const strip = (w: World): unknown => {
      const j = JSON.parse(JSON.stringify(serializeWorld(w))) as { entities: Entity[] }
      for (const e of j.entities) if (e.playerCtl) { delete e.playerCtl.draft; delete e.loadout }
      return j
    }
    expect(strip(deal(structuredClone(FULL)))).toEqual(strip(deal([])))
    expect(OPENING_DRAFT_STREAM).toBe(0)
  })
})
