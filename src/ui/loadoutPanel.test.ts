// @vitest-environment happy-dom
//
// Bram reads the gun card out to the sofa and stops at "Pellets". The card went on;
// nobody on the sofa had a finger to pull it up with.

import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { buildLoadout } from './loadoutModel'
import { CARD_WIDTH, createLoadoutPanel, onWidePage } from './loadoutPanel'

const holding = (weapon: string, ids: string[] = []): Entity =>
  ({
    combat: { weapon, cooldown: 0 },
    loadout: { inventory: [{ itemId: weapon, qty: 1, mods: ids.map((id) => ({ id, stacks: 1 })) }], activeSlot: 0 },
  }) as unknown as Entity
/** What stands in the left half and in the right half: the small headings. */
const halves = (e: Entity): string[][] => {
  const card = createLoadoutPanel()
  card.update(buildLoadout(e))
  const [grid, ...rest] = card.el.children
  expect([grid.className, rest]).toEqual(['sf-gun', []])
  return [...grid.children].map((half) => ['Mods', 'clean build', 'Stats', 'Effects'].filter((word) => half.textContent!.includes(word)))
}

describe('the gun card', () => {
  it('has the gun and its mods in one half, and what they come to in the other', () => {
    expect(halves(holding('coilRepeater', ['pierce', 'homing']))).toEqual([['Mods'], ['Stats', 'Effects']])
    expect(halves(holding('rivetDriver'))).toEqual([['clean build'], ['Stats']])
  })

  it('is as wide as it was on a phone, and stands in two columns on a big screen', () => {
    const at = (glass: number, scale = 1): number =>
      Function('clamp', `return ${CARD_WIDTH.replaceAll('100vw', `${glass}`).replaceAll('var(--sf-scale, 1)', `${scale}`).replaceAll('px', '').replaceAll('calc', '')}`)(
        (lo: number, x: number, hi: number) => Math.min(hi, Math.max(lo, x)),
      ) as number
    expect([320, 568, 852, 932].map((w) => at(w))).toEqual([340, 340, 340, 340])
    expect([at(960), at(1920, 2), at(3840, 4), at(1366, 1366 / 960.5)]).toEqual([540, 540, 540, 540])
  })

  it('the pause screen asks the same question of the page, and only where it lies flat', () => {
    expect(onWidePage('.x{}')).toBe('@container (max-height:560px) and (min-width:940px){.x{}}')
  })
})
