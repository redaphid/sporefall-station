// @vitest-environment happy-dom
//
// How the inquest is written up. happy-dom lays nothing out, so where it sits is
// measured by e2e/hud-room.mjs; this is what it says.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { createScreens } from './screens'
import type { Culprit } from './whatGotYou'
import { createWhatGotYouPanel, MAX_ROWS, rowsFor, type Names } from './whatGotYouPanel'

const names: Names = { nameOf: (a) => a.toUpperCase(), selfId: 7, teammate: (id) => (id === 8 ? 'P2' : undefined) }
const by = (who: string | undefined, hp: number, more: Partial<Culprit> = {}): Culprit => ({ by: who, hp, last: false, ...more })

describe('the rows', () => {
  it('creatures by name and picture, statuses by what they come from', () => {
    expect(rowsFor([by('brute', 60), by('burning', 24), by('spore', 9)], names)).toMatchObject([
      { name: 'BRUTE', art: 'brute', hp: 60 },
      { name: 'FIRE', art: 'fire' },
      { name: 'SPORE', art: 'spore' },
    ])
  })

  it('poison and live water have no picture to show', () => {
    const [poison, water] = rowsFor([by('poisoned', 3), by('electrified', 2)], names)
    expect(poison).toMatchObject({ name: 'Poison', glyph: '☠️' })
    expect(water).toMatchObject({ name: 'Live water', glyph: '⚡' })
    expect([poison.art, water.art]).toEqual([undefined, undefined])
  })

  it('you, a friend, a friend who left, and nobody at all', () => {
    const said = (c: Culprit): string => rowsFor([c], names)[0].name
    expect(said(by('player', 9, { byPlayer: 7 }))).toBe('Your own blast')
    expect(said(by('player', 9, { byPlayer: 8 }))).toBe('P2')
    expect(said(by('player', 9, { byPlayer: 9 }))).toBe('A teammate')
    expect(said(by(undefined, 9))).toBe('Somebody long gone')
  })

  it('a friend`s fire is not just fire', () => {
    expect(
      rowsFor([by('player', 60, { byPlayer: 8 }), by('burning', 24, { byPlayer: 8, last: true }), by('electrified', 20, { byPlayer: 9 })], names),
    ).toEqual([
      { name: 'P2', art: 'player', glyph: '💥', hp: 60, last: false },
      { name: "P2's fire", art: 'fire', glyph: '🔥', hp: 24, last: true },
      { name: "A teammate's spark", glyph: '⚡', hp: 20, last: false },
    ])
  })

  it('a hazard this build has no word for, from a friend: the friend', () => {
    expect(rowsFor([by('glitter', 5, { byPlayer: 8 })], names)).toMatchObject([{ name: 'P2', art: 'glitter' }])
  })

  it('a crowd: the worst, and whoever landed the last blow', () => {
    const crowd = [by('brute', 60), by('warden', 50), by('robot', 40), by('mutant', 30), by('sporeling', 1, { last: true })]
    expect(rowsFor(crowd, names).map((r) => r.name)).toEqual(['BRUTE', 'WARDEN', 'SPORELING'])
    crowd[4].last = false
    crowd[1].last = true
    expect(rowsFor(crowd, names).map((r) => r.name)).toEqual(['BRUTE', 'WARDEN', 'ROBOT'])
    expect(rowsFor([], names)).toEqual([])
  })
})

describe('the panel', () => {
  it('bars to scale, the worst full, and one last blow', () => {
    const panel = createWhatGotYouPanel()
    panel.update([by('brute', 60), by('burning', 15, { last: true })], names)
    expect(panel.el.style.display).toBe('flex')
    const bars = [...panel.el.querySelectorAll<HTMLElement>('[data-bar]')].map((b) => b.style.width)
    expect(bars).toEqual(['100%', '25%'])
    expect(panel.el.textContent!.match(/last blow/g)).toHaveLength(1)
  })

  it('shows the picture it is given, and a glyph when there is none', () => {
    const panel = createWhatGotYouPanel((art) => (art === 'brute' ? 'data:brute' : undefined))
    panel.update([by('brute', 60), by('robot', 15)], names)
    expect(panel.el.querySelector('img')!.getAttribute('src')).toBe('data:brute')
    expect(panel.el.querySelectorAll('img')).toHaveLength(1)
    expect(panel.el.textContent).toContain('👾')
  })

  it('a name off the wire is text, never markup', () => {
    const panel = createWhatGotYouPanel()
    panel.update([by('<img src=x onerror=alert(1)>', 5)], { ...names, nameOf: (a) => a })
    expect(panel.el.querySelector('img')).toBeNull()
    expect(panel.el.textContent).toContain('<img src=x onerror=alert(1)>')
  })

  it('no names out of thin air: an archetype called like a method is only a name', () => {
    expect(rowsFor([by('constructor', 5), by('toString', 4)], names).map((r) => r.name)).toEqual(['CONSTRUCTOR', 'TOSTRING'])
  })

  it('hides with nothing to say, and draws a fall once', () => {
    const thumb = vi.fn()
    const panel = createWhatGotYouPanel(thumb)
    const fall = [by('brute', 60)]
    for (let i = 0; i < 50; i++) panel.update(fall, names)
    expect(thumb).toHaveBeenCalledTimes(1)
    panel.update([], names)
    expect(panel.el.style.display).toBe('none')
    panel.update(fall, names)
    panel.update(undefined, names)
    expect(panel.el.style.display).toBe('none')
  })
})

describe('where there is not room for all three', () => {
  /** Laid out by hand as a phone does it: the title is 13 high, a line 29, and 12 more
   * where "last blow" stands under it; 5 between them. */
  const measure = (el: HTMLElement): void => {
    for (const [i, c] of ([...el.children] as HTMLElement[]).entries())
      Object.defineProperty(c, 'offsetHeight', {
        get: () => (c.style.display === 'none' ? 0 : c.dataset.spare !== undefined ? 7 : i === 0 ? 13 : c.querySelector('[data-track]')!.parentElement!.nextElementSibling ? 41 : 29),
      })
  }
  const nameIn = (c: Element): string => c.textContent!.match(/[A-Z]{3,}/)![0]
  const laid = (culprits: Culprit[]) => {
    const panel = createWhatGotYouPanel()
    panel.update(culprits, names)
    measure(panel.el)
    const all = (): string[] => [...panel.el.querySelectorAll<HTMLElement>('[data-culprit]')].map(nameIn)
    /** What a phone shows: from the top as far as it goes. The rest wraps out of sight. */
    const seen = (room: number): string[] => {
      panel.fit(room)
      let y = 0
      const kept: string[] = []
      for (const c of [...panel.el.children] as HTMLElement[]) {
        if (c.style.display === 'none') continue
        y += c.offsetHeight + (y ? 5 : 0)
        if (y > room) break
        if (c.dataset.culprit !== undefined) kept.push(nameIn(c))
      }
      return kept
    }
    /** What it would like to have. */
    const asks = (): number => ([...panel.el.children] as HTMLElement[]).filter((c) => c.style.display !== 'none').reduce((y, c) => y + c.offsetHeight + (y ? 5 : 0), 0)
    const label = () => panel.el.querySelector<HTMLElement>('[data-last]')!
    const bar = () => label().closest('[data-culprit]')!.querySelector<HTMLElement>('[data-track]')!.style.display
    return { panel, all, seen, asks, label, bar }
  }
  const THREE = [by('brute', 60), by('robot', 40), by('mutant', 3, { last: true })]

  it('first "last blow" gives up its line: it stands where the bar was', () => {
    const { seen, label, bar } = laid(THREE)
    expect(seen(127)).toEqual(['BRUTE', 'ROBOT', 'MUTANT']) // 13 + 34 + 34 + 46
    expect(bar()).toBe('flex')
    for (const room of [126, 115]) {
      expect(seen(room)).toEqual(['BRUTE', 'ROBOT', 'MUTANT'])
      expect(bar()).toBe('none')
      expect(label().parentElement!.textContent!.replace(/\s+/g, ' ').trim()).toBe('last blow 3')
    }
  })

  it('then it is two: the worst, and the one that landed last', () => {
    const { seen, bar } = laid(THREE)
    expect(seen(114)).toEqual(['BRUTE', 'MUTANT'])
    expect(bar()).toBe('flex') // and there is room for its line again
    expect(seen(93)).toEqual(['BRUTE', 'MUTANT'])
    expect(bar()).toBe('flex')
    for (const room of [92, 81]) {
      expect(seen(room)).toEqual(['BRUTE', 'MUTANT'])
      expect(bar()).toBe('none')
    }
  })

  it('one: whoever did most of it, and none: nothing half', () => {
    const { seen } = laid(THREE)
    expect(seen(80)).toEqual(['BRUTE'])
    expect(seen(47)).toEqual(['BRUTE'])
    expect(seen(46)).toEqual([])
    expect(seen(1)).toEqual([])
  })

  it('and back again when the phone is turned: all three, the worst first', () => {
    const { seen, all, bar } = laid(THREE)
    seen(90)
    expect(all()).toEqual(['BRUTE', 'MUTANT', 'ROBOT']) // the one that is out of sight comes last
    expect(seen(200)).toEqual(['BRUTE', 'ROBOT', 'MUTANT'])
    expect(bar()).toBe('flex')
  })

  it('asks for the same room however little it got, or it would never get it back', () => {
    const { panel, asks } = laid(THREE)
    const whole = asks()
    for (const room of [120, 100, 85, 50, 300]) {
      panel.fit(room)
      expect(asks(), `${room}`).toBe(whole)
    }
  })

  it('the last blow was the worst one, or nobody knows whose it was: the worst two', () => {
    expect(laid([by('brute', 60, { last: true }), by('robot', 40), by('mutant', 3)]).seen(100)).toEqual(['BRUTE', 'ROBOT'])
    expect(laid([by('brute', 60), by('robot', 40), by('mutant', 3)]).seen(100)).toEqual(['BRUTE', 'ROBOT'])
  })

  it('a creature`s row moves whole: its bar, its number and its last blow go with it', () => {
    const { panel, seen } = laid(THREE)
    seen(100)
    const second = panel.el.querySelectorAll<HTMLElement>('[data-culprit]')[1]
    expect(second.textContent).toContain('last blow')
    expect(second.querySelector<HTMLElement>('[data-bar]')!.style.width).toBe('5%')
    expect(panel.el.querySelectorAll('[data-culprit]')).toHaveLength(3)
  })

  it('is asked every frame and moves nothing until something changed', () => {
    const { panel } = laid(THREE)
    panel.fit(90)
    const moved = vi.spyOn(panel.el, 'append')
    for (let i = 0; i < 100; i++) panel.fit(90)
    expect(moved).not.toHaveBeenCalled()
    panel.fit(200)
    expect(moved).toHaveBeenCalledTimes(1)
  })

  it('no height yet: nobody is lost, and it is right as soon as there is one', () => {
    const { panel, seen, all, bar } = laid(THREE)
    expect(seen(0)).toEqual([])
    expect(all().sort()).toEqual(['BRUTE', 'MUTANT', 'ROBOT'])
    expect(seen(200)).toEqual(['BRUTE', 'ROBOT', 'MUTANT'])
    expect(bar()).toBe('flex')
    panel.update(undefined, names)
    panel.fit(90)
    expect(panel.el.style.display).toBe('none')
    createWhatGotYouPanel().fit(90) // nobody has fallen yet
  })

  it('a second fall in the same room is fitted anew', () => {
    const { panel } = laid(THREE)
    panel.fit(90)
    panel.update([by('robot', 60), by('brute', 40), by('warden', 3, { last: true })], names)
    measure(panel.el)
    panel.fit(90)
    expect(panel.el.querySelectorAll('[data-culprit]')[1].textContent).toContain('WARDEN')
  })
})

describe('on the run-over screen', () => {
  let mount: HTMLElement
  let tick = 0
  const view = (down: boolean, events: SimEvent[] = []): RenderView => {
    const self: Entity = makeEntity('player', 'player', 100, 100)
    self.id = 7
    self.health = { hp: 50, max: 240, iframes: 0 }
    self.playerCtl = { playerId: 0, ...(down && { downed: { bleedTicks: 900, reviveProgress: 0 } }) } as Entity['playerCtl']
    return {
      entities: [self],
      events,
      tick: ++tick,
      runEpoch: 1,
      level: { w: 200, h: 200, exit: { x: 20, y: 55 } },
      floor: 1,
      missionText: '',
      gameOver: false,
      self,
    } as unknown as RenderView
  }
  const hit = (hp: number, who: string): SimEvent => ({ type: 'hit', x: 0, y: 0, targetId: 7, amount: hp, by: who })
  const fell: SimEvent = { type: 'death', x: 0, y: 0, entityId: 7 }
  const panel = (): HTMLElement => mount.querySelector<HTMLElement>('[data-role="what-got-you"]')!
  beforeEach(() => {
    mount = document.createElement('div')
    document.body.replaceChildren(mount)
  })

  it('counts the blows you took standing up, and shows them when you are not', () => {
    const screens = createScreens(mount)
    screens.update(view(false, [hit(100, 'brute')]))
    expect(panel().style.display).toBe('none')
    screens.update(view(true, [hit(20, 'robot'), fell]))
    expect(panel().style.display).toBe('flex')
    expect(panel().querySelectorAll('[data-culprit]')).toHaveLength(2)
    expect(panel().textContent).toContain('100')
    screens.update(view(false))
    expect(panel().style.display).toBe('none')
  })

  it('shares the row with the loadout, which keeps the middle', () => {
    const screens = createScreens(mount)
    const row = panel().parentElement!
    expect(row.id).toBe('loadoutHost')
    // The last of the row is for when there are more of you, and then these two are not up (crewLast.ts).
    const [dial, went, ...rest] = ([...row.children] as HTMLElement[]).filter((c) => c.dataset.role !== 'crew-last')
    expect(rest.map((c) => c.style.gridColumn)).toEqual(['2', '3'])
    // On the left the ring while there is hope, and after it those who went before: never both.
    expect([dial, went].map((c) => c.style.gridColumn)).toEqual(['1', '1'])
    for (const over of [false, true]) {
      screens.update({ ...view(true, [fell]), gameOver: over, went: { robot: 2 } } as RenderView)
      expect([dial, went].map((c) => c.style.display !== 'none')).toEqual([!over, over])
    }
    expect(MAX_ROWS).toBe(3)
  })

  it('fits it into the row it has, frame by frame', () => {
    const screens = createScreens(mount)
    const height = vi.spyOn(panel().parentElement!, 'clientHeight', 'get')
    const order = (): string => panel().textContent!.replace(/\s+/g, ' ')
    const tall = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(29)
    height.mockReturnValue(29 + 2 * 34)
    screens.update(view(true, [hit(100, 'brute'), hit(50, 'robot'), hit(3, 'mutant'), fell]))
    expect(order()).toMatch(/100.*last blow.*50/)
    height.mockReturnValue(29 + 3 * 34)
    screens.update(view(true))
    expect(order()).toMatch(/100.*50.*last blow/)
    tall.mockRestore()
  })

  it('a second fall in the same run is not the first one again', () => {
    const screens = createScreens(mount)
    screens.update(view(true, [hit(100, 'brute'), fell]))
    screens.update(view(false))
    screens.update(view(true, [hit(30, 'robot'), fell]))
    expect(panel().querySelectorAll('[data-culprit]')).toHaveLength(1)
    expect(panel().textContent).toContain('30')
    expect(panel().textContent).not.toContain('100')
  })

  describe('a friend whose bullet it was', () => {
    const odile = makeEntity('player', 'player', 101, 100)
    odile.id = 8
    odile.playerCtl = { playerId: 1 } as Entity['playerCtl']
    const shot: SimEvent = { type: 'hit', x: 0, y: 0, targetId: 7, amount: 30, by: 'player', byPlayer: 8 }
    const withHer = (v: RenderView, there = true): RenderView => ({ ...v, entities: there ? [...v.entities, odile] : v.entities })

    it('is P2, also when she is gone for good by the time you fall', () => {
      const screens = createScreens(mount)
      screens.update(withHer(view(false)))
      screens.update(withHer(view(false, [shot]), false))
      screens.update(withHer(view(true, [hit(20, 'robot'), fell]), false))
      expect(panel().textContent).toContain('P2')
      expect(panel().textContent).not.toContain('teammate')
    })

    it('and in the next run that number is nobody until somebody has it', () => {
      const screens = createScreens(mount)
      screens.update(withHer(view(false)))
      screens.update({ ...view(false, [shot]), runEpoch: 2 } as RenderView)
      screens.update({ ...view(true, [fell]), runEpoch: 2 } as RenderView)
      expect(panel().textContent).toContain('A teammate')
    })
  })
})
