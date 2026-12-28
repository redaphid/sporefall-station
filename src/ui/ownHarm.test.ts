// @vitest-environment happy-dom
// Whoever wrote "Shots blow up on impact" was standing well back at the time.
//
// Nobody here reads a card to find out. Fit the mod, crowd something, hold the
// trigger, and see who gets hurt. Then hold the card to it.

import { describe, expect, it } from 'vitest'
import { WEAPONS } from '../game/data/items'
import { MODS } from '../game/data/mods'
import type { WeaponMod } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { draftCards } from '../game/systems/draft'
import { applyStatus } from '../game/systems/statusFx'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { tickWorld } from '../game/world'
import { createDraftScreen, type DraftLayout } from './draftScreen'
import { buildInfoCard, type InfoCard } from './inspectModel'
import { buildLoadout } from './loadoutModel'

const GUNS = ['rivetDriver', 'scatterFunnel', 'coilRepeater']
const HP = 1e6

/** The health it costs you to hold the trigger for `ticks` at something `apart`
 * tiles off that will not fight back. `frail`: it dies of every round, and
 * another steps up. `wet`: everybody is standing in a puddle. */
const cost = (id: string, gun: string, { apart = 1.1, frail = false, wet = false, ticks = 120 } = {}): number => {
  const w = worldFromRows(walledRoom(14, 14))
  w.hostile = false
  const p = spawnPlayer(w, 0, 6, 7)
  p.health!.max = p.health!.hp = HP
  p.loadout!.inventory = [{ itemId: gun, qty: 1, mods: [{ id, stacks: 1 }] }]
  p.loadout!.activeSlot = 0
  p.combat!.weapon = gun
  for (let t = 0; t < ticks; t++) {
    if (!w.entities.some((e) => e.ai && !e.dead)) spawnNpc(w, 'civilian', 6 + apart, 7)
    for (const e of w.entities) {
      if (e.dead || !e.health) continue
      e.pos = { x: e === p ? 6 : 6 + apart, y: 7 }
      if (e !== p) e.health.hp = e.health.max = frail ? 1 : HP
      if (wet) applyStatus(w, e, 'wet', 60)
    }
    p.health!.iframes = 0
    tickWorld(w, new Map([[0, { ...emptyInput(), aimX: 1, attack: true }]]))
  }
  return HP - p.health!.hp
}
const worst = (id: string, at: Parameters<typeof cost>[2]): number =>
  Math.max(...GUNS.flatMap((gun) => [cost(id, gun, at), cost(id, gun, { ...at, frail: true })]))

describe('a mod says so when it can hurt the one holding it', () => {
  for (const [id, mod] of Object.entries(MODS)) {
    it(`${id}: ${mod.warn ?? 'no warning'}`, () => {
      const near = worst(id, { apart: 1.1 })
      const wet = worst(id, { apart: 1.1, wet: true })
      expect(/up close/i.test(mod.warn ?? '')).toBe(near > 0)
      expect(/\bwet\b/i.test(mod.warn ?? '')).toBe(near === 0 && wet > 0)
      expect(mod.warn === undefined).toBe(near === 0 && wet === 0)
      // "Up close" has to be true as well: well back, it costs you nothing.
      if (near > 0) expect(worst(id, { apart: 4 })).toBe(0)
    })
  }

  it('the rig does see your own work, and only that', () => {
    expect(worst('explosive', {})).toBeGreaterThan(50)
    expect(worst('no-such-mod', {})).toBe(0)
  })
})

describe('and says it everywhere the mod is described', () => {
  const warned = Object.values(MODS).filter((m) => m.warn)
  const hand = (ids: string[], layout: DraftLayout, weapon = 'rivetDriver', mods: WeaponMod[] = []): HTMLElement[] => {
    const el = document.createElement('div')
    createDraftScreen(el, () => {}).update(ids, [{ playerId: 0, cursor: 0, gun: { weapon: WEAPONS[weapon], mods } }], 9, layout)
    return [...el.querySelectorAll<HTMLElement>('.draft-card')]
  }
  const shown = (card: HTMLElement): string | undefined => {
    const el = card.querySelector<HTMLElement>('.draft-warn')
    return el && el.style.display !== 'none' ? el.textContent! : undefined
  }

  it('there are some', () => expect(warned.map((m) => m.id).sort()).toEqual(['detonator', 'explosive', 'shock']))

  for (const layout of ['full', 'strip'] as const) {
    it(`on the reward cards, ${layout}: every mod, and no more than it should`, () => {
      const ids = Object.keys(MODS)
      expect(hand(ids, layout).map(shown)).toEqual(ids.map((id) => MODS[id].warn))
    })
  }

  it('with a fight going on behind the strip, a warning takes the place of the rarity and never adds to it', () => {
    const seen = (layout: DraftLayout): (string | undefined)[] =>
      hand(['explosive', 'frost', 'detonator'], layout).map((card) => {
        const rarity = card.querySelector<HTMLElement>('.draft-rarity')!
        return rarity.style.display === 'none' ? undefined : rarity.textContent!
      })
    expect(seen('strip')).toEqual([undefined, MODS.frost.rarity.toUpperCase(), undefined])
    expect(seen('full')).toEqual(['explosive', 'frost', 'detonator'].map((id) => MODS[id].rarity.toUpperCase()))
  })

  it('the strip opens out into a full hand again: the rarity is back, and the name its own size', () => {
    const el = document.createElement('div')
    const screen = createDraftScreen(el, () => {})
    const deal = (layout: DraftLayout): string[] => {
      screen.update(['explosive'], [{ playerId: 0, cursor: 0, gun: { weapon: WEAPONS.rivetDriver, mods: [] } }], 9, layout)
      return ['.draft-rarity', '.draft-name', '.draft-warn'].map((q) => el.querySelector<HTMLElement>(q)!.style).map((st, i) => (i === 1 ? st.fontSize : st.display))
    }
    expect([deal('full'), deal('strip'), deal('full')]).toEqual([['', '19px', ''], ['none', '14px', ''], ['', '19px', '']])
  })

  it('a card changes its mind when the weapon in your hands does', () => {
    const el = document.createElement('div')
    const screen = createDraftScreen(el, () => {})
    const deal = (weapon: string): string | undefined => {
      screen.update(['explosive'], [{ playerId: 0, cursor: 0, gun: { weapon: WEAPONS[weapon], mods: [] } }], 9, 'full')
      return shown(el.querySelector<HTMLElement>('.draft-card')!)
    }
    expect([deal('rivetDriver'), deal('fists'), deal('rivetDriver')]).toEqual([MODS.explosive.warn, undefined, MODS.explosive.warn])
  })

  it('not of one that would do nothing for you, but of one you could still swap in', () => {
    const maxed = [{ id: 'explosive', stacks: MODS.explosive.maxStacks! }]
    const full = ['pierce', 'bounce', 'split', 'frost', 'homing', 'heavy', 'rapid', 'velocity'].map((id) => ({ id, stacks: 1 }))
    const card = (mods: WeaponMod[]) => draftCards(['explosive'], { weapon: WEAPONS.rivetDriver, mods })[0]
    expect(card(maxed)).toMatchObject({ verdict: { reason: 'already maxed' } })
    expect(card(maxed).warn).toBeUndefined()
    expect(card(full).verdict).toMatchObject({ kind: 'inert', reason: expect.stringContaining('stowed') as string })
    expect(card(full).warn).toBe(MODS.explosive.warn)
  })

  it('nor of one that would only be a bare swing: there is no blast in it to stand too near', () => {
    const card = draftCards(['explosive'], { weapon: WEAPONS.cageRam, mods: [{ id: 'frost', stacks: 1 }] })[0]
    expect(card).toMatchObject({ verdict: { kind: 'penalty', reason: 'only adds a bare swing' } })
    expect(card.warn).toBeUndefined()
  })

  it('the same hand, a stowed card and then a spent one: the warning goes with it', () => {
    const el = document.createElement('div')
    const screen = createDraftScreen(el, () => {})
    const deal = (mods?: WeaponMod[]): string | undefined => {
      screen.update(['explosive'], [{ playerId: 0, cursor: 0, gun: mods && { weapon: WEAPONS.rivetDriver, mods } }], 9, 'full')
      return shown(el.querySelector<HTMLElement>('.draft-card')!)
    }
    const full = ['pierce', 'bounce', 'split', 'frost', 'homing', 'heavy', 'rapid', 'velocity'].map((id) => ({ id, stacks: 1 }))
    expect(deal(full)).toBe(MODS.explosive.warn)
    expect(deal([{ id: 'explosive', stacks: MODS.explosive.maxStacks! }])).toBeUndefined()
    // Nobody can say what is in your hands: better warned than not.
    expect(deal(undefined)).toBe(MODS.explosive.warn)
  })

  for (const mod of warned) {
    it(`${mod.id}: on the one lying on the floor, and in your own list`, () => {
      const w = worldFromRows(walledRoom(14, 14))
      const p = spawnPlayer(w, 0, 6, 7)
      const gem = { id: 99, kind: 'pickup', archetype: 'mod', pos: { x: 7, y: 7 }, pickup: { itemId: mod.id, qty: 1 } } as never
      const card: InfoCard = buildInfoCard(gem, { selfId: p.id, self: p, hostile: true, missionTargetId: undefined } as never)
      expect(card.tagline).toBe(`${mod.blurb} ${mod.warn}.`)
      p.loadout!.inventory = [{ itemId: 'rivetDriver', qty: 1, mods: [{ id: mod.id, stacks: 1 }] }]
      p.loadout!.activeSlot = 0
      p.combat!.weapon = 'rivetDriver'
      expect(buildLoadout(p)!.mods[0].desc).toContain(mod.warn)
    })
  }
})
