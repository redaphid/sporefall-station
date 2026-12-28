// @vitest-environment happy-dom
// "LOCKDOWN", said the wall, and the phone rang. When Bram had promised his mother to eat
// something green the wall was blank, and the launch bay was shut.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { FIND_AGAIN_MS } from './hourglass'
import { ANNOUNCE_MS } from './modifierModel'
import { createScreens } from './screens'

const DOORS = { type: 'doorsReleased', count: 3, x: 1, y: 1 } as SimEvent
const LOCKDOWN = { type: 'lockdown' } as SimEvent
const BOSS = { type: 'bossReveal', entityId: 9, x: 1, y: 1, maxHp: 320 } as SimEvent
const FOUND: SimEvent = { type: 'modPickup', entityId: 5, byId: 1, modId: 'pierce', weapon: 'rivetDriver', maxed: false }
const stairs = (floor: number): SimEvent => ({ type: 'floorChange', floor }) as SimEvent
const LONG = 60_000

const stage = () => {
  const mount = document.createElement('div')
  document.body.replaceChildren(mount)
  const screens = createScreens(mount, () => {})
  const me = makeEntity('player', 'player', 10, 10)
  me.id = 1
  me.health = { hp: 100, max: 100, iframes: 0 }
  me.playerCtl = { playerId: 0, cash: 40 } as Entity['playerCtl']
  let tick = 0
  let now: Partial<RenderView> & { covered?: boolean } = {}
  /** One picture; what is given stays so until it is given anew. */
  const frame = (over: typeof now = {}, ...events: SimEvent[]): void => {
    now = { ...now, ...over }
    const { covered, ...view } = now
    const running = !covered || view.runEpoch === 7 ? 1 : 0
    tick += running
    screens.update({ entities: [me], events, tick, runEpoch: 1, level: { w: 40, h: 40, exit: { x: 5, y: 5 } }, floor: 3, missionText: '', gameOver: false, self: me, ...view } as unknown as RenderView, covered)
    vi.advanceTimersByTime(33)
  }
  const pass = (ms: number): void => {
    for (let t = 0; t < ms; t += 33) frame()
  }
  const role = (name: string) => mount.querySelector<HTMLElement>(`[data-role="${name}"]`)!
  const up = (name: string): string | undefined => {
    const { style, textContent } = role(name)
    return style.opacity === '1' && style.visibility !== 'hidden' ? textContent! : undefined
  }
  frame()
  return { frame, pass, role, up, said: () => ['banner', 'toast', 'boss-card'].map(up) }
}

describe('what was being said when the menu came', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    document.body.replaceChildren()
  })

  it.each([
    ['in the middle', 'banner', DOORS, /3 DOORS OPENED/],
    ['at the foot', 'toast', FOUND, /Got .*Piercing/],
    ['the name of the boss', 'boss-card', BOSS, /APEX PREDATOR/],
  ])('%s: it does not shine through, and is there to be read after it', (_, where, ev, words) => {
    const { frame, pass, up, said } = stage()
    frame({}, ev)
    pass(300)
    expect(up(where)).toMatch(words)
    frame({ covered: true })
    expect(said()).toEqual([undefined, undefined, undefined])
    pass(LONG)
    expect(said()).toEqual([undefined, undefined, undefined])
    frame({ covered: false })
    expect(up(where)).toMatch(words)
    pass(FIND_AGAIN_MS - 200)
    expect(up(where)).toMatch(words)
    pass(400)
    expect(said()).toEqual([undefined, undefined, undefined])
  })

  it.each([
    ['banner', DOORS, 2000],
    ['toast', FOUND, 1500],
    ['boss-card', BOSS, 1500],
  ])('said twice, it stands for its whole time from the second (%s)', (where, ev, ms) => {
    const { frame, pass, up } = stage()
    frame({}, ev)
    pass(ms - 200)
    frame({}, ev)
    pass(ms - 200)
    expect(up(where)).toBeDefined()
    pass(4000)
    expect(up(where)).toBeUndefined()
  })

  it('what had gone before the menu came stays gone', () => {
    const { frame, pass, said } = stage()
    frame({}, DOORS, FOUND)
    pass(4000)
    frame({ covered: true })
    pass(LONG)
    frame({ covered: false })
    expect(said()).toEqual([undefined, undefined, undefined])
  })

  it('what the floor does to you, in full, for as long as it takes to read', () => {
    const { frame, pass, role } = stage()
    const text = (): string => role('floor-modifier').textContent!
    frame({ modifier: { kind: 'brownout' } as unknown as RenderView['modifier'] })
    const full = text()
    pass(300)
    frame({ covered: true })
    pass(LONG)
    frame({ covered: false })
    expect(text()).toBe(full)
    pass(FIND_AGAIN_MS + 300)
    expect(text()).not.toBe(full)
    expect(text().length).toBeLessThan(full.length)
  })

  it('and on the next floor the same again, from the start', () => {
    const { frame, pass, role } = stage()
    const text = (): string => role('floor-modifier').textContent!
    const modifier = { kind: 'brownout' } as unknown as RenderView['modifier']
    frame({ modifier })
    const full = text()
    pass(ANNOUNCE_MS - 300)
    frame({ floor: 4 }, stairs(4))
    pass(ANNOUNCE_MS - 300)
    expect(text()).toBe(full)
    pass(600)
    expect(text()).not.toBe(full)
  })

  // A game among friends goes on behind the menu.
  it('news that comes while a friend has the menu open waits for them, the last of it', () => {
    const { frame, pass, up, said } = stage()
    frame({ covered: true, runEpoch: 7 })
    frame({}, DOORS)
    pass(5000)
    frame({}, LOCKDOWN)
    pass(LONG)
    expect(said()).toEqual([undefined, undefined, undefined])
    frame({ covered: false })
    expect(up('banner')).toBe('LOCKDOWN — THE LAUNCH BAY IS SEALED')
    pass(FIND_AGAIN_MS + 300)
    expect(up('banner')).toBeUndefined()
  })

  it('but not the news of a floor they have left behind the menu: the name of the new one', () => {
    const { frame, pass, said } = stage()
    frame({ covered: true, runEpoch: 7 })
    frame({}, LOCKDOWN, FOUND)
    frame({ floor: 4 }, stairs(4))
    pass(1000)
    frame({ covered: false })
    pass(100)
    expect(said()).toEqual(['FLOOR 4', undefined, undefined])
  })

  it('nor when the menu opens on the very stairs', () => {
    const { frame, pass, said } = stage()
    frame({ runEpoch: 7 })
    frame({}, FOUND)
    frame({ covered: true, floor: 4 }, stairs(4))
    pass(1000)
    frame({ covered: false })
    pass(100)
    expect(said()).toEqual(['FLOOR 4', undefined, undefined])
  })

  it('a new run from the pause card hears nothing of the old one', () => {
    const { frame, pass, said } = stage()
    frame({}, LOCKDOWN, FOUND)
    frame({}, BOSS)
    frame({ covered: true })
    pass(3000)
    frame({ covered: false, runEpoch: 2 })
    expect(said()).toEqual([undefined, undefined, undefined])
    pass(3000)
    expect(said()).toEqual([undefined, undefined, undefined])
  })

  it('the stairs, with no menu: what was being said at the foot of them is read to the end', () => {
    const { frame, up } = stage()
    frame({}, FOUND)
    frame({ floor: 4 }, stairs(4))
    expect(up('toast')).toMatch(/Got .*Piercing/)
    expect(up('banner')).toBe('FLOOR 4')
  })

  it('why the world stands still is said again when the menu has gone, for as long as it does', () => {
    const { frame, pass, up } = stage()
    frame({ waiting: 'THE HOST IS AWAY' })
    expect(up('banner')).toBe('THE HOST IS AWAY')
    frame({ covered: true })
    pass(5000)
    frame({ covered: false })
    pass(5000)
    expect(up('banner')).toBe('THE HOST IS AWAY')
    frame({ waiting: undefined })
    expect(up('banner')).toBeUndefined()
  })

  it('a friend`s phone fell silent behind the menu: that is still news', () => {
    const { frame, pass, up } = stage()
    frame({ covered: true, runEpoch: 7 })
    frame({ crewNews: { n: 1, text: 'INES FELL SILENT' } as RenderView['crewNews'] })
    pass(LONG)
    frame({ covered: false })
    pass(200)
    expect(up('banner')).toBe('INES FELL SILENT')
    pass(3000)
    expect(up('banner')).toBeUndefined()
  })

  it('two friends fall silent while the world waits: the second is news for its own five seconds', () => {
    const { frame, pass, up } = stage()
    frame({ waiting: 'THE HOST IS AWAY', crewNews: { n: 1, text: 'INES FELL SILENT' } as RenderView['crewNews'] })
    pass(4000)
    frame({ crewNews: { n: 2, text: 'BRAM FELL SILENT' } as RenderView['crewNews'] })
    pass(2000)
    frame({ waiting: undefined })
    pass(100)
    expect(up('banner')).toBe('BRAM FELL SILENT')
  })
})
