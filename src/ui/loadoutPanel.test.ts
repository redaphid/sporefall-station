// @vitest-environment happy-dom
//
// Bram reads the gun card out to the sofa and stops at "Pellets". The card went on;
// nobody on the sofa had a finger to pull it up with.

import { describe, expect, it, vi } from 'vitest'
import type { Entity } from '../game/entity'
import { buildLoadout } from './loadoutModel'
import { CARD_WIDTH, createLoadoutPanel, onWidePage, WIDE_CARD_PX } from './loadoutPanel'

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

  it('asks its own width, not the page, whether there is room for two columns: more than a phone gives it', () => {
    const css = vi.spyOn(CSSStyleDeclaration.prototype, 'cssText', 'set') // happy-dom throws a `min()` away
    const card = createLoadoutPanel().el
    expect(card.style.containerType).toBe('inline-size')
    expect(css.mock.calls.map(([text]) => text).filter((text) => text.includes(`;width:min(${CARD_WIDTH},`))).toHaveLength(1)
    css.mockRestore()
    const [, needs, inside] = /^@container \(min-width:(\d+)px\)\{(.*)\}$/.exec(document.getElementById('sf-gun-style')!.textContent!)!
    expect(inside).toMatch(/^\.sf-gun\{display:grid;grid-template-columns:repeat\(2,/)
    expect(+needs).toBeGreaterThan(340)
    expect(+needs).toBeLessThan(WIDE_CARD_PX - 30) // its padding is not room
  })

  it('the pause screen asks the same question of the page, and only where it lies flat', () => {
    expect(onWidePage('.x{}')).toBe('@container (max-height:560px) and (min-width:940px){.x{}}')
  })
})
