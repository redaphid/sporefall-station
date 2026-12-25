// The crew list, both ends of it, with nothing between them.

import { describe, expect, it } from 'vitest'
import { NPCS } from '../../game/data/npcs'
import { makeEntity, type Entity } from '../../game/entity'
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
