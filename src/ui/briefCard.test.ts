// @vitest-environment happy-dom
//
// Thirty seconds on the deck, looking up. Is this gun worth lying here for? The card
// on the run-over screen has that long to say it, and on a phone a hand's breadth.
// happy-dom lays nothing out, so this pins the words and the numbers;
// e2e/down-on-a-phone.mjs measures the card in a real browser.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { WEAPONS } from '../game/data/items'
import { MODS } from '../game/data/mods'
import type { Entity, WeaponMod } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { emptyInput, SIM_RATE, type InputCmd } from '../game/types'
import { createWorld, tickWorld, type World } from '../game/world'
import { buildLoadout, pullWords } from './loadoutModel'
import { createLoadoutPanel, RUN_OVER_BOX, SHORT_ROOM_PX } from './loadoutPanel'
import { createPauseOverlay } from './pauseOverlay'
import { createScreens } from './screens'

const player = (w: World): Entity => w.entities.find((e) => e.playerCtl)!
const holding = (itemId: string, mods: WeaponMod[] = []): World => {
  const w = createWorld(1, 1)
  const p = spawnPlayer(w, 0, 20.5, 20.5)
  p.loadout = { inventory: [{ itemId, qty: 99, mods }], activeSlot: 0 }
  p.combat!.weapon = itemId
  p.facing = 0
  return deserializeWorld(serializeWorld(w))
}
const one = (...ids: string[]): WeaponMod[] => ids.map((id) => ({ id, stacks: 1 }))
const card = (w: World, brief = true): HTMLElement => {
  const c = createLoadoutPanel(undefined, brief)
  c.update(buildLoadout(player(w)))
  return c.el
}
const numbers = (el: HTMLElement): string[] => [...el.querySelectorAll('.sf-gun-key span')].map((s) => s.textContent!)
const chip = (el: HTMLElement, id: string): HTMLElement => el.querySelector<HTMLElement>(`[data-mod-id="${id}"]`)!
/** The colour is a detail; that there are three of them, and which is which, is not. */
const colours = (el: HTMLElement): string[] => [...el.querySelectorAll<HTMLElement>('.sf-gun-key span')].map((s) => s.style.color)

afterEach(() => {
  document.body.innerHTML = ''
  document.head.innerHTML = ''
})

describe('its two numbers are what the gun fires with', () => {
  /** The next pull of the trigger, and the one after it: what flew, and how long it took. */
  const fire = (w: World): { damage: number[]; rate: number } => {
    const at = (attack: boolean): Map<number, InputCmd> => new Map([[0, { ...emptyInput(), attack, aimX: 1, aimY: 0 }]])
    const pull = (): Entity[] => {
      const before = new Set(w.entities.map((e) => e.id))
      tickWorld(w, at(true))
      return w.entities.filter((e) => e.projectile?.ownerId === player(w).id && !before.has(e.id))
    }
    const flew = pull()
    let ticks = 1
    while (pull().length === 0 && ticks < 900) ticks++
    return { damage: flew.map((e) => e.projectile!.damage), rate: SIM_RATE / ticks }
  }

  const BUILDS: WeaponMod[][] = [
    [],
    one('heavy'),
    one('rapid', 'heavy'),
    [{ id: 'bulk', stacks: 2 }],
    one('glassCannon'),
    // Five on a gun with four places: the fifth lies in the bag and must not be counted.
    one('pierce', 'bounce', 'homing', 'velocity', 'heavy'),
    // Two casts to one pull of a Scatter Funnel, and only the first of them is heavy.
    one('heavy', 'frost', 'shock'),
    one('frost', 'heavy', 'shock'),
    one('frost', 'shock'),
  ]
  const GUNS = Object.values(WEAPONS).filter((d) => d.kind === 'ranged' && d.id !== 'fists')
  for (const gun of GUNS) {
    it(`${gun.name}, with ${BUILDS.length} builds`, () => {
      for (const mods of BUILDS) {
        const what = mods.map((m) => m.id).join('+')
        const el = card(holding(gun.id, mods))
        expect(el.querySelector('.sf-gun-name')!.textContent).toBe(gun.name)
        const said = numbers(el)
        const { damage, rate } = fire(holding(gun.id, mods))
        expect(damage.length, what).toBeGreaterThan(0)
        // Counted out of the air, one kind of pellet after the other.
        const flown = [...new Set(damage.map(Math.round))].map((d) => [damage.filter((x) => Math.round(x) === d).length, d])
        expect(said[0], what).toBe(`${flown.map(([n, d]) => (damage.length > flown.length ? `${n}×${d}` : `${d}`)).join(' + ')} dmg`)
        expect(said[1], what).toBe(`${Math.round(rate * 10) / 10}/s`)
      }
    })
  }

  // Odile read "11/7 ×5" as five of each, and so did two people who should know better.
  it('five pellets that do not hit alike are counted, not multiplied', () => {
    expect(numbers(card(holding('scatterFunnel')))[0]).toBe('5×7 dmg')
    expect(numbers(card(holding('scatterFunnel', one('frost', 'shock'))))[0]).toBe('5×7 dmg')
    expect(numbers(card(holding('scatterFunnel', one('heavy', 'frost', 'shock'))))[0]).toBe('3×11 + 2×7 dmg')
    expect(numbers(card(holding('scatterFunnel', one('frost', 'heavy', 'shock'))))[0]).toBe('3×7 + 2×11 dmg')
    expect(numbers(card(holding('rivetDriver')))[0]).toBe('14 dmg')
    expect(pullWords([{ pellets: 1, damage: 9 }, { pellets: 1, damage: 6 }])).toBe('9 + 6')
    expect(pullWords([{ pellets: 4, damage: 9 }, { pellets: 1, damage: 6 }])).toBe('4×9 + 1×6')
  })

  it('better is green, worse is red, and a plain gun is neither', () => {
    const [plain, plainRate] = colours(card(holding('rivetDriver')))
    const [good] = colours(card(holding('rivetDriver', one('heavy'))))
    const [bad] = colours(card(holding('rivetDriver', [{ id: 'bulk', stacks: 2 }])))
    expect(plain).toBe(plainRate)
    expect(new Set([plain, good, bad]).size).toBe(3)
  })

  it('a gun that fires its mods in turns says that these are the next shot', () => {
    expect(numbers(card(holding('rivetDriver', one('frost', 'shock'))))[2]).toBe('next shot')
    expect(numbers(card(holding('rivetDriver', one('frost'))))).toHaveLength(2)
    // A ram has never shot anybody.
    expect(numbers(card(holding('cageRam', one('frost', 'incendiary'))))[2]).toBe('next swing')
    expect(numbers(card(holding('cageRam', one('frost'))))).toHaveLength(2)
  })

  it('something to hit with has them too, and so have bare hands', () => {
    // An arm adds to the iron: the same number as in the long list, held to a real blow in loadoutTruth.test.ts.
    const listed = (w: World): string => `${buildLoadout(player(w))!.stats.find((s) => s.key === 'damage')!.resolvedText} dmg`
    const [ram, bare] = [holding('cageRam', one('heavy')), holding('rivetDriver')]
    player(bare).combat!.weapon = 'fists'
    player(bare).loadout!.inventory = []
    for (const w of [ram, bare]) expect(numbers(card(w))[0]).toBe(listed(w))
    expect(listed(ram)).not.toBe(listed(holding('cageRam')))
  })
})

describe('what fires has its name, what does not has its picture', () => {
  const build = (): World => holding('rivetDriver', [...one('heavy', 'pierce', 'explosive', 'rapid'), { id: 'frost', stacks: 3 }, ...one('choke')])

  it('the four in the gun are named', () => {
    const el = card(build())
    for (const id of ['heavy', 'pierce', 'explosive', 'rapid']) expect(chip(el, id).textContent).toContain(MODS[id].name)
  })

  it('the two in the bag are a picture each, with how many, and say the rest to whoever asks', () => {
    const el = card(build())
    const said = (id: string): string => chip(el, id).textContent!.replace(/\s+/g, '')
    expect(said('frost')).toBe(`${MODS.frost.icon}×3`)
    expect(said('choke')).toBe(MODS.choke.icon)
    expect(chip(el, 'frost').title).toBe('Cryo Rounds: stowed: swap it in')
    expect(chip(el, 'choke').title).toMatch(/^Choke: /)
  })

  it('one that only spoils the gun keeps its name and says so: it is in the gun', () => {
    const el = card(holding('cageRam', one('bulk')))
    expect(chip(el, 'bulk').textContent).toContain(MODS.bulk.name)
    expect(chip(el, 'bulk').querySelector('.mod-verdict')!.textContent).toBe('only lowers damage')
  })

  it('in the pause menu nothing has changed: every name, every reason, no line of numbers', () => {
    const el = card(build(), false)
    expect(chip(el, 'frost').textContent).toContain('Cryo Rounds')
    expect(chip(el, 'frost').querySelector('.mod-verdict')!.textContent).toBe('stowed: swap it in')
    expect(chip(el, 'frost').title).not.toContain('stowed')
    expect([el.className, el.querySelector('.sf-gun-key')]).toEqual(['', null])
  })
})

describe('more on it than the box holds', () => {
  const measured = (el: HTMLElement, box: { has: number; needs: number; bare: number }): void => {
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => Math.min(box.has, el.scrollHeight) })
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => ('tight' in el.dataset ? box.bare : box.needs) })
  }
  const panel = (brief = true) => {
    const c = createLoadoutPanel(undefined, brief)
    c.update(buildLoadout(player(holding('cageRam', one('heavy', 'rapid')))))
    return c
  }

  it('the names go, and only then', () => {
    const c = panel()
    const box = { has: 100, needs: 100, bare: 60 }
    measured(c.el, box)
    c.fit()
    expect(c.el.dataset.tight).toBeUndefined()
    box.needs = 130
    c.update(buildLoadout(player(holding('cageRam', one('heavy', 'rapid', 'bulk')))))
    c.fit()
    expect(c.el.dataset.tight).toBe('')
  })

  it('the line above it folds in two and takes its room: looked at again', () => {
    const c = panel()
    const box = { has: 100, needs: 90, bare: 60 }
    measured(c.el, box)
    c.fit()
    expect(c.el.dataset.tight).toBeUndefined()
    box.has = 80
    c.fit()
    expect(c.el.dataset.tight).toBe('')
  })

  it('the next gun is a small one: its names are back', () => {
    const c = panel()
    const box = { has: 80, needs: 130, bare: 60 }
    measured(c.el, box)
    c.fit()
    expect(c.el.dataset.tight).toBe('')
    Object.assign(box, { needs: 70, bare: 50 })
    c.update(buildLoadout(player(holding('rivetDriver', one('heavy')))))
    c.fit()
    expect(c.el.dataset.tight).toBeUndefined()
  })

  it('settles: a hundred frames of the same do not take it to pieces and put it together', () => {
    const c = panel()
    measured(c.el, { has: 80, needs: 130, bare: 60 })
    c.fit()
    const seen = vi.fn()
    const watch = new MutationObserver(seen)
    watch.observe(c.el, { attributes: true })
    for (let i = 0; i < 100; i++) c.fit()
    expect([watch.takeRecords(), seen.mock.calls]).toEqual([[], []])
    expect(c.el.dataset.tight).toBe('')
  })

  it('the pause menu scrolls, as it did', () => {
    const c = panel(false)
    measured(c.el, { has: 80, needs: 130, bare: 60 })
    c.fit()
    expect(c.el.dataset.tight).toBeUndefined()
  })
})

describe('who uses which', () => {
  const mount = (): HTMLElement => document.body.appendChild(document.createElement('div'))

  it('the run-over screen has the brief card in a box that can be asked how high it is', () => {
    const css = vi.spyOn(CSSStyleDeclaration.prototype, 'cssText', 'set')
    const el = mount()
    createScreens(el, () => {})
    expect(el.querySelector('#loadoutHost .sf-gun-brief')).not.toBeNull()
    expect(css.mock.calls.filter(([text]) => text.includes(`container:${RUN_OVER_BOX} / size;`))).toHaveLength(1)
    css.mockRestore()
    const rules = document.getElementById('sf-gun-brief-style')!.textContent!
    expect(rules).toContain(`@container ${RUN_OVER_BOX} (max-height:${SHORT_ROOM_PX}px){`)
    expect(rules.split('{').length).toBe(rules.split('}').length)
  })

  it('the pause menu does not', () => {
    const el = mount()
    createPauseOverlay(el, { title: () => 'PAUSED' } as never)
    expect(el.querySelector('.sf-gun-brief')).toBeNull()
  })
})
