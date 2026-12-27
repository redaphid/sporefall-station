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

  it('a second fall in the same run is not the first one again', () => {
    const screens = createScreens(mount)
    screens.update(view(true, [hit(100, 'brute'), fell]))
    screens.update(view(false))
    screens.update(view(true, [hit(30, 'robot'), fell]))
    expect(panel().querySelectorAll('[data-culprit]')).toHaveLength(1)
    expect(panel().textContent).toContain('30')
    expect(panel().textContent).not.toContain('100')
  })
})
