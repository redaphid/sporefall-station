import { describe, expect, it } from 'vitest'
import { MODS } from '../game/data/mods'
import { CARD_INK, contrast, MOD_PICKUP_COLORS, MOD_PICKUP_FALLBACK, modPickupColor, modRimColor } from './modColors'

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`

describe('mod-pickup diamond colours', () => {
  it('assigns an explicit colour to EVERY registered mod type', () => {
    const missing = Object.keys(MODS).filter((id) => !(id in MOD_PICKUP_COLORS))
    expect(missing, `mods without a colour: ${missing.join(', ')}`).toEqual([])
  })

  it('has no stray colours for ids that are not real mods', () => {
    const stray = Object.keys(MOD_PICKUP_COLORS).filter((id) => !(id in MODS))
    expect(stray, `colours for unknown mods: ${stray.join(', ')}`).toEqual([])
  })

  it('gives every mod a DISTINCT colour (no two read as the same)', () => {
    const values = Object.values(MOD_PICKUP_COLORS)
    const seen = new Map<number, string>()
    const dupes: string[] = []
    for (const [id, c] of Object.entries(MOD_PICKUP_COLORS)) {
      const prior = seen.get(c)
      if (prior) dupes.push(`${id} == ${prior} (${hex(c)})`)
      else seen.set(c, id)
    }
    expect(dupes, `duplicate colours: ${dupes.join('; ')}`).toEqual([])
    expect(new Set(values).size).toBe(values.length)
  })

  it('all colours are valid 24-bit RGB', () => {
    for (const [id, c] of Object.entries(MOD_PICKUP_COLORS)) {
      expect(Number.isInteger(c), id).toBe(true)
      expect(c, `${id} out of range`).toBeGreaterThanOrEqual(0)
      expect(c, `${id} out of range`).toBeLessThanOrEqual(0xffffff)
    }
  })

  it('the fallback is distinct from every assigned mod colour', () => {
    expect(Object.values(MOD_PICKUP_COLORS)).not.toContain(MOD_PICKUP_FALLBACK)
  })

  it('modPickupColor returns the exact table colour for a known mod', () => {
    for (const [id, c] of Object.entries(MOD_PICKUP_COLORS)) {
      expect(modPickupColor(id), id).toBe(c)
    }
  })

  it('modPickupColor returns the fallback for an unknown / new mod id', () => {
    expect(modPickupColor('not-a-real-mod')).toBe(MOD_PICKUP_FALLBACK)
    expect(modPickupColor('')).toBe(MOD_PICKUP_FALLBACK)
  })

  it('the elemental mods keep their intuitive semantic hues', () => {
    // Frost reads cool (blue-ish), incendiary warm (red-ish) — a kid-legibility
    // guard so a future palette shuffle can't swap fire and ice.
    const r = (c: number) => (c >> 16) & 0xff
    const b = (c: number) => c & 0xff
    expect(b(MOD_PICKUP_COLORS.frost)).toBeGreaterThan(r(MOD_PICKUP_COLORS.frost))
    expect(r(MOD_PICKUP_COLORS.incendiary)).toBeGreaterThan(b(MOD_PICKUP_COLORS.incendiary))
  })
})

describe('the rim of its chip on a dark card', () => {
  const ids = [...Object.keys(MODS), 'something nobody has made yet']
  /** How far apart two colours look (OKLab, times a hundred): 2 is a hair. */
  const apart = (a: number, b: number): number => {
    const lab = (c: number): number[] => {
      const [r, g, b] = [16, 8, 0].map((at) => {
        const v = ((c >> at) & 255) / 255
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
      })
      const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459861 * b)
      const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
      const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
      return [
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
      ]
    }
    const [p, q] = [lab(a), lab(b)]
    return 100 * Math.hypot(...p.map((v, i) => v - q[i]))
  }

  it('knows black from white', () => {
    expect(contrast(0, 0xffffff)).toBeCloseTo(21, 5)
    expect(contrast(0xffffff, 0)).toBeCloseTo(21, 5)
    expect(contrast(0x777777, 0x777777)).toBe(1)
    expect(contrast(0x000075, CARD_INK)).toBeLessThan(1.1)
  })

  it.each(ids)('%s can be seen on it', (id) => {
    expect(contrast(modRimColor(id), CARD_INK)).toBeGreaterThanOrEqual(2.5)
  })

  it('only the two that could not be seen are any different from their gem', () => {
    expect(ids.filter((id) => modRimColor(id) !== modPickupColor(id)).sort()).toEqual(['lifesteal', 'pierce'])
    // Lighter, and still the blue one and the red one.
    const [r, g, b] = [16, 8, 0].map((at) => (modRimColor('pierce') >> at) & 255)
    expect([r === g, b > r + 60]).toEqual([true, true])
    const [r2, g2, b2] = [16, 8, 0].map((at) => (modRimColor('lifesteal') >> at) & 255)
    expect([g2 === b2, r2 > g2 + 60]).toEqual([true, true])
  })

  it('no two of them look more alike than the two gems most alike did', () => {
    const pairs = ids.flatMap((a, i) => ids.slice(i + 1).map((b) => [a, b]))
    const closest = (of: (id: string) => number): number => Math.min(...pairs.map(([a, b]) => apart(of(a), of(b))))
    expect(closest(modRimColor)).toBeGreaterThanOrEqual(closest(modPickupColor))
  })
})
