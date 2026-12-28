// @vitest-environment happy-dom
//
// Navy ink on a black tag. Cleo counted the hits to find out it said two.

import { describe, expect, it } from 'vitest'
import { MODS } from '../game/data/mods'
import type { Entity } from '../game/entity'
import { modPickupColor } from '../render/modColors'
import { buildLoadout, toCssHex } from './loadoutModel'
import { createLoadoutPanel } from './loadoutPanel'

const holding = (weapon: string, id: string, stacks: number): Entity =>
  ({
    combat: { weapon, cooldown: 0 },
    loadout: { inventory: [{ itemId: weapon, qty: 1, mods: [{ id, stacks }] }], activeSlot: 0 },
  }) as unknown as Entity
const tag = (weapon: string, id: string, stacks = 2): HTMLElement | undefined => {
  const card = createLoadoutPanel()
  card.update(buildLoadout(holding(weapon, id, stacks)))
  return [...card.el.querySelectorAll<HTMLElement>(`[data-mod-id="${id}"] span`)].find((s) => /^×\d+$/.test(s.textContent!))
}

type Rgb = readonly number[]
const rgb = (css: string): Rgb => {
  const hex = css.replace('#', '')
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16))
}
const over = (top: Rgb, alpha: number, under: Rgb): Rgb => top.map((v, i) => v * alpha + under[i] * (1 - alpha))
const light = (c: Rgb): number => {
  const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: Rgb, b: Rgb): number => {
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
/** What the tag lies on: the card, the chip in the mod's own colour, the tag's own dark. */
const ground = (id: string): Rgb => over([0, 0, 0], 0.4, over(rgb(toCssHex(modPickupColor(id))), 0.2, rgb('#141822')))

describe('how many of a mod are on the gun', () => {
  it.each(Object.keys(MODS))('%s: the number stands out from its tag, whatever the colour of the mod', (id) => {
    for (const weapon of ['coilRepeater', 'rivetDriver', 'pressureLance']) expect(contrast(rgb(tag(weapon, id)!.style.color), ground(id))).toBeGreaterThan(4.5)
  })

  it('one of a mod has no number', () => {
    for (const id of Object.keys(MODS)) expect(tag('coilRepeater', id, 1)).toBeUndefined()
  })

  it('a mod that does nothing on this gun has its number greyed with its name', () => {
    const el = tag('pressureLance', 'velocity')!
    expect(el.closest<HTMLElement>('[data-verdict]')!.dataset.verdict).toBe('inert')
    expect(el.style.color).toBe(el.closest<HTMLElement>('[data-verdict]')!.style.color)
  })
})
