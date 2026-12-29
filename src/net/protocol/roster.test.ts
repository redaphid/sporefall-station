// The crew list, both ends of it, with nothing between them.

import { describe, expect, it } from 'vitest'
import { NPCS } from '../../game/data/npcs'
import { makeEntity, type Entity, type WeaponMod } from '../../game/entity'
import { weaponStack } from '../../game/systems/inventory'
import { decodeJson, encodeJson } from '../framing/codec'
import { MsgType } from '../types'
import { createRoster, createRosterDesk, type RosterMsg } from './roster'

const npc = (id: number, archetype: string, weapon = NPCS[archetype]?.weapon): Entity => {
  const e = makeEntity('npc', archetype, 0, 0, 0.35)
  e.id = id
  if (weapon) e.combat = { weapon, cooldown: 0 }
  return e
}
const player = (id: number, slot: number, weapon: string): Entity => {
  const e = makeEntity('player', 'player', 0, 0, 0.35)
  e.id = id
  e.combat = { weapon, cooldown: 0 }
  e.playerCtl = { playerId: slot, abilityCooldown: 0, cash: 0, misdeedUntilTick: 0 }
  return e
}
/** The same body as a guest first gets it: no weapon, no name. */
const mirror = (e: Entity): Entity => {
  const m = makeEntity(e.kind, e.archetype, 0, 0, 0.35)
  m.id = e.id
  if (e.playerCtl) m.playerCtl = { playerId: -1, abilityCooldown: 0, cash: 0, misdeedUntilTick: 0 }
  return m
}
/** The gunsmith was in: `mods` are fitted to the weapon in hand. */
const fit = (e: Entity, ...mods: WeaponMod[]): Entity => {
  e.loadout = { inventory: [{ itemId: 'lunch', qty: 1 }, { itemId: e.combat!.weapon, qty: 1, mods }], activeSlot: 1 }
  return e
}
const over = (msg: RosterMsg): RosterMsg => decodeJson<RosterMsg>(encodeJson(MsgType.Roster, msg))

describe('the desk', () => {
  it('signs each player in with a slot, and an NPC only when its weapon is not its own', () => {
    const desk = createRosterDesk()
    const crowd = [player(1, 0, 'rivetDriver'), player(2, 3, 'coilRepeater'), npc(9, 'brute'), npc(10, 'mutant', 'scatterFunnel'), npc(11, 'acolyte')]
    expect(desk.news(0, 1, crowd)).toEqual({ epoch: 0, floor: 1, bodies: [[1, 'rivetDriver', 0], [2, 'coilRepeater', 3], [10, 'scatterFunnel']] })
  })

  it('says a thing once, however often it is asked', () => {
    const desk = createRosterDesk()
    const crowd = [player(1, 0, 'rivetDriver'), npc(10, 'mutant', 'scatterFunnel')]
    desk.news(0, 1, crowd)
    for (let i = 0; i < 100; i++) expect(desk.news(0, 1, crowd)).toBeUndefined()
  })

  it('tells of a swap, and of the swap back to what the body was issued', () => {
    const desk = createRosterDesk()
    const m = npc(10, 'mutant', 'scatterFunnel')
    desk.news(0, 1, [m])
    m.combat!.weapon = NPCS.mutant.weapon
    expect(desk.news(0, 1, [m])?.bodies).toEqual([[10, NPCS.mutant.weapon]])
    m.combat!.weapon = 'scatterFunnel'
    expect(desk.news(0, 1, [m])?.bodies).toEqual([[10, 'scatterFunnel']])
  })

  it('somebody is given a dead one\'s badge, and not the gun that went with it', () => {
    const desk = createRosterDesk()
    const badge = (id: number): number => (id > 100 ? id - 100 : id)
    expect(desk.news(0, 1, [npc(10, 'mutant', 'scatterFunnel')], badge)?.bodies).toEqual([[10, 'scatterFunnel']])
    const heir = npc(110, 'mutant')
    expect(desk.news(0, 1, [heir], badge)?.bodies).toEqual([[10, NPCS.mutant.weapon]])
    expect(desk.news(0, 1, [heir], badge)).toBeUndefined()
  })

  it('starts a clean page for each floor and each run, and when the peer may have lost one', () => {
    const desk = createRosterDesk()
    const crowd = [player(1, 0, 'rivetDriver')]
    const line = [[1, 'rivetDriver', 0]]
    expect(desk.news(0, 1, crowd)?.bodies).toEqual(line)
    expect(desk.news(0, 2, crowd)?.bodies).toEqual(line)
    expect(desk.news(1, 2, crowd)?.bodies).toEqual(line)
    desk.forget()
    expect(desk.news(1, 2, crowd)?.bodies).toEqual(line)
    expect(desk.news(1, 2, crowd)).toBeUndefined()
  })

  it('numbers its pages as a snapshot does, past the 255th run too', () => {
    const desk = createRosterDesk()
    const roster = createRoster()
    const news = desk.news(258, 1, [npc(10, 'mutant', 'scatterFunnel')])!
    expect(news.epoch).toBe(2)
    roster.hear(over(news))
    const m = mirror(npc(10, 'mutant'))
    roster.dress(m, 2, 1, false)
    expect(m.combat?.weapon).toBe('scatterFunnel')
  })

  it('ADVERSARIAL: walks past furniture, the unarmed and the unheard-of', () => {
    const desk = createRosterDesk()
    const crate = makeEntity('interactable', 'crate', 0, 0, 0.4)
    const stranger = npc(77, 'not-on-any-manifest')
    expect(desk.news(0, 1, [crate, stranger])).toBeUndefined()
    stranger.combat = { weapon: 'borrowed', cooldown: 0 }
    expect(desk.news(0, 1, [stranger])?.bodies).toEqual([[77, 'borrowed']])
  })
})

describe('the guest', () => {
  it('dresses every body as the host has it', () => {
    const desk = createRosterDesk()
    const roster = createRoster()
    const crowd = [player(1, 0, 'rivetDriver'), player(2, 3, 'coilRepeater'), npc(9, 'brute'), npc(10, 'mutant', 'scatterFunnel')]
    roster.hear(over(desk.news(0, 1, crowd)!))
    for (const e of crowd) {
      const m = mirror(e)
      roster.dress(m, 0, 1, false)
      expect([m.combat?.weapon, m.playerCtl?.playerId]).toEqual([e.combat?.weapon, e.playerCtl?.playerId])
    }
  })

  it('leaves its own hands to its own inventory, but learns its slot', () => {
    const roster = createRoster()
    roster.hear({ epoch: 0, floor: 1, bodies: [[2, 'rivetDriver', 1]] })
    const me = mirror(player(2, 1, 'rivetDriver'))
    me.combat = { weapon: 'sparkCoil', cooldown: 0 }
    roster.dress(me, 0, 1, true)
    expect(me.combat.weapon).toBe('sparkCoil')
    expect(me.playerCtl?.playerId).toBe(1)
  })

  it('never reads last floor\'s page: id 10 is somebody else down here', () => {
    const roster = createRoster()
    roster.hear({ epoch: 0, floor: 1, bodies: [[10, 'scatterFunnel'], [11, 'coilRepeater', 2]] })
    const brute = mirror(npc(10, 'brute'))
    roster.dress(brute, 0, 2, false)
    expect(brute.combat?.weapon).toBe(NPCS.brute.weapon)
    const again = mirror(npc(10, 'brute'))
    roster.dress(again, 1, 1, false)
    expect(again.combat?.weapon).toBe(NPCS.brute.weapon)
    // The new page replaces the old one whole.
    roster.hear({ epoch: 0, floor: 2, bodies: [[12, 'cageRam']] })
    const stranger = mirror(player(11, 0, 'x'))
    roster.dress(stranger, 0, 2, false)
    expect(stranger.playerCtl?.playerId).toBe(-1)
    expect(stranger.combat).toBeUndefined()
  })

  it('keeps the cooldown and the body, and changes only the weapon, on a swap', () => {
    const roster = createRoster()
    const m = mirror(npc(10, 'mutant'))
    roster.dress(m, 0, 1, false)
    const { combat } = m
    roster.hear({ epoch: 0, floor: 1, bodies: [[10, 'sparkCoil']] })
    roster.dress(m, 0, 1, false)
    expect(m.combat).toBe(combat)
    expect(m.combat?.weapon).toBe('sparkCoil')
  })

  it('ADVERSARIAL: hands a crate nothing, listed or not', () => {
    const roster = createRoster()
    roster.hear({ epoch: 0, floor: 2, bodies: [] })
    const crate = makeEntity('interactable', 'crate', 0, 0, 0.4)
    roster.dress(crate, 0, 2, false)
    expect(crate.combat).toBeUndefined()
  })
})

describe('what is fitted to the gun', () => {
  const pierce = { id: 'pierce', stacks: 1 }
  const frost = { id: 'frost', stacks: 3 }
  /** A desk and a guest with a wire between them, on one page. */
  const line = () => {
    const desk = createRosterDesk()
    const roster = createRoster()
    return {
      /** Bytes sent, 0 for silence. */
      post: (...crowd: Entity[]): number => {
        const news = desk.news(0, 1, crowd)
        if (news) roster.hear(over(news))
        return news ? encodeJson(MsgType.Roster, news).length : 0
      },
      seen: (m: Entity, self = false) => {
        roster.dress(m, 0, 1, self)
        return weaponStack(m)?.mods
      },
    }
  }

  it('is told with the gun, in the order it was fitted, for a raider and a teammate alike', () => {
    const { post, seen } = line()
    const raider = fit(npc(10, 'mutant', 'scatterFunnel'), frost, pierce)
    const friend = fit(player(2, 3, 'coilRepeater'), pierce)
    post(raider, friend)
    expect(seen(mirror(raider))).toEqual([frost, pierce])
    const m = mirror(friend)
    expect(seen(m)).toEqual([pierce])
    expect(m.playerCtl?.playerId).toBe(3)
  })

  it('gets a line of its own when the gun is only the one it was issued', () => {
    const { post, seen } = line()
    const plain = npc(10, 'drowner')
    expect(post(plain)).toBe(0)
    fit(plain, pierce)
    expect(post(plain)).toBeGreaterThan(0)
    expect(seen(mirror(plain))).toEqual([pierce])
  })

  it('is told again when a mod is added, stacked, reordered or lost, and not otherwise', () => {
    const { post, seen } = line()
    const e = npc(10, 'drowner')
    const m = mirror(e)
    for (const mods of [[pierce], [pierce, frost], [pierce, { ...frost, stacks: 4 }], [{ ...frost, stacks: 4 }, pierce], [pierce], []]) {
      fit(e, ...mods)
      expect(post(e)).toBeGreaterThan(0)
      expect(post(e)).toBe(0)
      expect(seen(m) ?? []).toEqual(mods)
    }
  })

  it('stays with the gun: swap to a plain one and nothing is left on it', () => {
    const { post, seen } = line()
    const e = fit(player(2, 1, 'rivetDriver'), frost)
    const m = mirror(e)
    post(e)
    expect(seen(m)).toEqual([frost])
    e.combat!.weapon = 'sparkCoil'
    post(e)
    expect(seen(m)).toBeUndefined()
    expect(m.combat?.weapon).toBe('sparkCoil')
  })

  it('never touches the guest\'s own bag, which its own message fills', () => {
    const { post, seen } = line()
    const me = fit(player(2, 1, 'rivetDriver'), frost)
    post(me)
    const mine = fit({ ...mirror(me), combat: { weapon: 'rivetDriver', cooldown: 0 } }, pierce)
    const bag = mine.loadout
    expect(seen(mine, true)).toEqual([pierce])
    expect(mine.loadout).toBe(bag)
  })

  it('is thrown away with the page: whoever is number 10 downstairs has a plain gun', () => {
    const roster = createRoster()
    roster.hear({ epoch: 0, floor: 1, bodies: [[10, 'rivetDriver', null, [pierce]]] })
    const m = mirror(npc(10, 'drowner'))
    roster.dress(m, 0, 1, false)
    expect(weaponStack(m)?.mods).toEqual([pierce])
    roster.dress(m, 0, 2, false)
    expect(weaponStack(m)?.mods).toBeUndefined()
  })

  it('ADVERSARIAL: a host from before the gunsmith sends short lines, and they still read', () => {
    const roster = createRoster()
    roster.hear({ epoch: 0, floor: 1, bodies: [[2, 'coilRepeater', 3], [10, 'scatterFunnel']] })
    for (const [e, weapon] of [[player(2, 0, 'x'), 'coilRepeater'], [npc(10, 'mutant'), 'scatterFunnel']] as const) {
      const m = mirror(e)
      roster.dress(m, 0, 1, false)
      expect([m.combat?.weapon, weaponStack(m)]).toEqual([weapon, undefined])
    }
  })

  it('ADVERSARIAL: nobody without a slot gives one away, and a mod at zero is not a mod', () => {
    const { post, seen } = line()
    const e = fit(npc(10, 'drowner'), { id: 'pierce', stacks: 0 })
    expect(post(e)).toBe(0)
    fit(e, { id: 'pierce', stacks: 0 }, frost)
    post(e)
    const m = mirror(e)
    m.playerCtl = { playerId: 6, abilityCooldown: 0, cash: 0, misdeedUntilTick: 0 }
    expect(seen(m)).toEqual([frost])
    expect(m.playerCtl.playerId).toBe(6)
  })

  it('says nothing about the empty-handed, and costs a full crowd little', () => {
    const { post } = line()
    const fists = npc(9, 'mutant', 'fists')
    fists.loadout = { inventory: [], activeSlot: -1 }
    const crowd = Array.from({ length: 12 }, (_, i) => fit(npc(100 + i, 'drowner'), pierce))
    expect(post(fists)).toBeLessThan(60)
    expect(post(fists, ...crowd)).toBeLessThan(12 * 60 + 60)
  })
})
