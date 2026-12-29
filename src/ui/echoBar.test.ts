// The words over the Echo's bar: why your gun has gone dull, before you think it broken.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { makeEntity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { bossBar, bossRevealName, latchEcho } from './bossModel'

const boss = (hp = 200): Entity => ({ ...makeEntity('npc', 'boss', 5, 5), id: 7, health: { hp, max: 256, iframes: 0 } })
const enter: SimEvent = { type: 'bossReveal', entityId: 7, x: 5, y: 5, maxHp: 256, who: 'echo' }
const says = (dull: ('physical' | 'burning' | 'electrified')[], spent?: true): SimEvent => ({ type: 'echo', entityId: 7, dull, ...(spent && { spent }) })
const bar = (...events: SimEvent[]) => bossBar({ entities: [boss()], events: [] }, 7, 'Mireclaw Alpha', latchEcho(undefined, events))!

describe('the Echo’s bar', () => {
  it('its name on the card and the bar, and what it does before it has learned a thing', () => {
    expect(bossRevealName([enter], 'Mireclaw Alpha')).toBe('The Echo')
    expect(bar(enter)).toMatchObject({ name: 'The Echo', phaseLabel: 'IT LEARNS WHAT HITS IT' })
    expect(bar(enter).loud).toBeUndefined()
  })

  it('says loudly what has gone dull and what to do; and when to shoot', () => {
    expect(bar(enter, says(['physical']))).toMatchObject({ loud: true, phaseLabel: 'USED TO BULLETS: MAKE IT STRIKE' })
    expect(bar(enter, says(['physical', 'burning'])).phaseLabel).toContain('BULLETS, FIRE')
    expect(bar(enter, says(['physical']), says([], true))).toMatchObject({ loud: true, phaseLabel: 'SPENT. IT FORGETS: SHOOT NOW' })
    expect(bar(enter, says(['physical']), says([], true), says([])).phaseLabel).toBe('IT LEARNS WHAT HITS IT')
  })

  it('the Alpha’s bar is the Alpha’s, before and after an Echo', () => {
    const alpha: SimEvent = { type: 'bossReveal', entityId: 7, x: 5, y: 5, maxHp: 256 }
    for (const events of [[alpha], [enter, says(['physical']), alpha]] as SimEvent[][])
      expect(bar(...events)).toMatchObject({ name: 'Mireclaw Alpha', phaseLabel: 'SUMMONING BROOD' })
    expect(latchEcho({ dull: ['burning'] }, [{ type: 'floorChange', floor: 4 }])).toBeUndefined()
  })
})
