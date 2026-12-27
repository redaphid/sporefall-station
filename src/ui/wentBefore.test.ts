// @vitest-environment happy-dom
//
// Opposite what got you: who went first. happy-dom lays nothing out, so the room is
// given by hand here; e2e/went-before.mjs measures it on real phones.
import { beforeEach, describe, expect, it } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import type { Went } from '../game/went'
import { createScreens } from './screens'
import { createWentBeforePanel, fallenIn, MOST_ROWS, rowsFor, type Fallen } from './wentBefore'

const fallen = (went: Went): Fallen[] => fallenIn(went)!
const shown = (went: Went, room = MOST_ROWS): string => {
  const { rows, more } = rowsFor(fallen(went), room)
  return [...rows.map((r) => `${r.archetype} ${r.count}`), ...(more ? [`+${more}`] : [])].join(', ')
}

describe('who gets a row', () => {
  it('up to three kinds: all of them, the many first', () => {
    expect(shown({ shopkeeper: 1 })).toBe('shopkeeper 1')
    expect(shown({ shopkeeper: 1, sporeling: 14, gloamhound: 6 })).toBe('sporeling 14, gloamhound 6, shopkeeper 1')
  })

  it('more than that: two you met by the dozen, and the one there was fewest of', () => {
    expect(shown({ boss: 1, sporeling: 14, warden: 5, gloamhound: 6, robot: 4 })).toBe('sporeling 14, gloamhound 6, boss 1, +9')
  })

  it('of several there was one of, the one you met last', () => {
    expect(shown({ shopkeeper: 1, sporeling: 14, gloamhound: 6, civilian: 1, boss: 1 })).toBe('sporeling 14, gloamhound 6, boss 1, +2')
  })

  it('as many as each other: in the order they fell', () => {
    expect(shown({ warden: 2, robot: 2, mutant: 2 })).toBe('warden 2, robot 2, mutant 2')
    expect(shown({ warden: 2, robot: 2, mutant: 2, pod: 2 })).toBe('warden 2, robot 2, pod 2, +2')
  })

  it('whatever room there is, the sum is right', () => {
    const went = { a: 9, b: 4, c: 7, d: 1, e: 1, f: 30 }
    for (let room = 0; room <= 8; room++) {
      const { rows, more } = rowsFor(fallen(went), room)
      expect(rows.length).toBe(Math.min(room, 6))
      expect(new Set(rows).size).toBe(rows.length)
      expect(rows.reduce((n, r) => n + r.count, more)).toBe(52)
    }
  })

  it('room for one: the many', () => {
    expect(shown({ boss: 1, sporeling: 14 }, 1)).toBe('sporeling 14, +1')
  })
})

describe('what is not a whole count is none', () => {
  it.each<[string, unknown]>([
    ['nothing said', undefined],
    ['null', null],
    ['a number', 7],
    ['words', 'many'],
    ['a list', [3, 4]],
    ['half a body', { shopkeeper: 1, robot: 0.5 }],
    ['minus one', { robot: -1 }],
    ['none of a kind', { robot: 0 }],
    ['not a number', { robot: 'six' }],
    ['more than there are', { robot: Infinity }],
    ['a count that is a thing', { robot: { n: 1 } }],
  ])('%s', (_, went) => expect(fallenIn(went)).toBeUndefined())

  it('an empty list is a list', () => expect(fallenIn({})).toEqual([]))
})

const name = (a: string): string => a.toUpperCase()
const rows = (el: HTMLElement): string[] => [...el.querySelectorAll<HTMLElement>('[data-fallen]')].map((r) => r.innerText.replace(/\s+/g, ' ').trim())
const more = (el: HTMLElement): string | undefined => el.querySelector('[data-more]')?.textContent ?? undefined
/** A box `high` px high, in which a row takes 33 px, the heading 13 and the last line 19. */
const inBox = (el: HTMLElement, high: number): void => {
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => Math.min(high, el.scrollHeight) })
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => 13 + 33 * rows(el).length + (more(el) ? 19 : 0) })
}
const MANY = { sporeling: 14, gloamhound: 6, shopkeeper: 1, robot: 2 }

describe('the panel', () => {
  it('a face, a name and how many', () => {
    const panel = createWentBeforePanel((key) => (key === 'sporeling' ? 'data:face' : undefined))
    panel.update(MANY, name)
    expect(panel.el.style.display).toBe('flex')
    expect(rows(panel.el)).toEqual(['SPORELING ×14', 'GLOAMHOUND ×6', 'SHOPKEEPER ×1'].map((r, i) => (i ? `👾 ${r}` : r)))
    expect(more(panel.el)).toBe('and 2 more')
    expect(panel.el.querySelectorAll('img')).toHaveLength(1)
  })

  it('is not there when nobody fell, nor when nobody counted, and goes again after a run', () => {
    const panel = createWentBeforePanel()
    expect(panel.el.style.display).toBe('none')
    for (const went of [undefined, {}, { robot: 1.5 }] as (Went | undefined)[]) {
      panel.update(MANY, name)
      expect(panel.el.style.display).toBe('flex')
      panel.update(went, name)
      expect(panel.el.style.display, JSON.stringify(went)).toBe('none')
      panel.fit(400)
      expect(panel.el.style.display).toBe('none')
    }
  })

  it('a name from somewhere else is read, not run', () => {
    const panel = createWentBeforePanel(() => '"><script>')
    panel.update({ '<b>x</b>': 1 }, (a) => a)
    expect(panel.el.querySelector('b, script')).toBeNull()
    expect(panel.el.textContent).toContain('<b>x</b>')
  })

  it.each([
    [200, 3, 'and 2 more'],
    [131, 3, 'and 2 more'],
    [130, 2, 'and 8 more'],
    [98, 2, 'and 8 more'],
    [97, 1, 'and 9 more'],
    [65, 1, 'and 9 more'],
    [64, 0, undefined],
  ])('in %i px: %i rows, and the last line makes up the rest', (high, count, last) => {
    const panel = createWentBeforePanel()
    inBox(panel.el, high)
    panel.update(MANY, name)
    panel.fit(320)
    expect(rows(panel.el)).toHaveLength(count)
    expect(more(panel.el)).toBe(count ? last : 'and 23 more')
    expect(panel.el.style.display).toBe(count ? 'flex' : 'none')
  })

  it('a phone that is turned is measured again, and the rows come back', () => {
    const panel = createWentBeforePanel()
    inBox(panel.el, 97)
    panel.update(MANY, name)
    panel.fit(320)
    expect(rows(panel.el)).toHaveLength(1)
    inBox(panel.el, 300)
    panel.fit(320)
    expect(rows(panel.el)).toHaveLength(1)
    panel.fit(430)
    expect(rows(panel.el)).toHaveLength(3)
  })

  it('the next run on the same phone is measured for itself', () => {
    const panel = createWentBeforePanel()
    inBox(panel.el, 97)
    panel.update({ robot: 1 }, name)
    panel.fit(320)
    expect(rows(panel.el)).toHaveLength(1)
    panel.update(MANY, name)
    panel.fit(320)
    expect(rows(panel.el)).toEqual(['👾 SPORELING ×14'])
    expect(more(panel.el)).toBe('and 9 more')
  })

  it('the host says it again and again; the page is written once', () => {
    const panel = createWentBeforePanel()
    panel.update({ ...MANY }, name)
    const row = panel.el.querySelector('[data-fallen]')
    panel.update({ ...MANY }, name)
    expect(panel.el.querySelector('[data-fallen]')).toBe(row)
    panel.update({ ...MANY, robot: 3 }, name)
    expect(more(panel.el)).toBe('and 3 more')
  })
})

describe('on the last screen', () => {
  let mount: HTMLElement
  beforeEach(() => {
    document.body.innerHTML = ''
    mount = document.body.appendChild(document.createElement('div'))
  })
  let tick = 0
  const view = (how: 'up' | 'downed' | 'dead', over: Partial<RenderView>): RenderView => {
    const self = makeEntity('player', 'player', 10, 10)
    self.id = 1
    self.health = { hp: how === 'up' ? 50 : 0, max: 100, iframes: 0 }
    if (how === 'dead') self.dead = true
    self.playerCtl = { playerId: 0, ...(how === 'downed' ? { downed: { bleedTicks: 900, reviveProgress: 0 } } : {}) } as Entity['playerCtl']
    return { entities: [self], events: [], tick: tick++, runEpoch: 1, level: { w: 50, h: 50, exit: { x: 5, y: 5 } }, floor: 5, missionText: '', gameOver: false, self, ...over } as unknown as RenderView
  }
  const panel = (): HTMLElement => mount.querySelector<HTMLElement>('[data-role="went-before"]')!

  it('is there when the run is over, left of the gun, and not while there is hope', () => {
    const screens = createScreens(mount, () => {})
    screens.update(view('up', { went: MANY }))
    expect(panel().style.display).toBe('none')
    screens.update(view('downed', { went: MANY }))
    expect(panel().style.display).toBe('none')
    screens.update(view('dead', { gameOver: true, went: MANY }))
    expect(panel().style.display).toBe('flex')
    expect(panel().style.gridColumn).toBe('1')
    expect(rows(panel())).toHaveLength(3)
    screens.update(view('up', { runEpoch: 2 }))
    expect(panel().style.display).toBe('none')
  })

  it('has their faces, and only the rows this glass has room for', () => {
    const asked: string[] = []
    const face = (key: string): string => (asked.push(key), 'data:face')
    const screens = createScreens(mount, undefined, undefined, undefined, undefined, undefined, face)
    inBox(panel(), 97)
    screens.update(view('dead', { gameOver: true, went: MANY }))
    screens.update(view('dead', { gameOver: true, went: MANY }))
    expect(asked).toContain('sporeling')
    expect(panel().querySelectorAll('img')).toHaveLength(1)
    expect(more(panel())).toBe('and 9 more')
  })

  it('a run nobody counted has its last screen as it was', () => {
    const screens = createScreens(mount, () => {})
    screens.update(view('dead', { gameOver: true }))
    expect(panel().style.display).toBe('none')
    expect(mount.querySelector('#stats')!.textContent).toContain('Made it to floor 5')
  })
})
