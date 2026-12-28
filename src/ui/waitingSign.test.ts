// @vitest-environment happy-dom
//
// The world has stopped and it is nobody's fault but the telephone's. What the
// friend's screen says about it, where, and for how long. When it comes up at all is
// app/netDarkPhone.test.ts; how it looks is e2e/dark-phone.mjs.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HOST_AWAY } from '../app/linkHealth'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { standsAt, underNews } from './hudRoom'
import { createScreens } from './screens'

const LONG = 10 * 60_000

const stage = () => {
  const mount = document.createElement('div')
  document.body.appendChild(mount)
  const screens = createScreens(mount)
  const role = (name: string) => mount.querySelector<HTMLElement>(`[data-role="${name}"]`)!
  for (const name of ['banner', 'toast', 'boss-card']) for (const side of ['offsetWidth', 'offsetHeight']) Object.defineProperty(role(name), side, { value: 40 })
  /** Lay `name` out `y` px down, on a screen this size. */
  const layOut = (name: string, y: number, width = 740): void => {
    Object.defineProperty(role(name), 'offsetTop', { value: y, configurable: true })
    vi.stubGlobal('innerWidth', width)
  }
  const me = makeEntity('player', 'player', 10, 10)
  me.id = 1
  me.health = { hp: 100, max: 100, iframes: 0 }
  me.playerCtl = { playerId: 1 } as Entity['playerCtl']
  let tick = 0
  let floor = 1
  const draw = (waiting?: string, ...events: SimEvent[]): void => {
    for (const ev of events) if (ev.type === 'floorChange') floor = ev.floor
    screens.update({
      entities: [me],
      events,
      tick: ++tick,
      runEpoch: 1,
      level: { w: 40, h: 40, exit: { x: 5, y: 5 } },
      floor,
      missionText: 'Purge the Alpha',
      gameOver: false,
      self: me,
      ...(waiting ? { waiting } : {}),
    } as unknown as RenderView)
  }
  /** What is up there now, if anything. */
  const up = (name: string): string | undefined => (role(name).style.opacity === '1' ? role(name).textContent! : undefined)
  const goDown = (down: boolean): void => {
    me.playerCtl!.downed = down ? ({ bleedTicks: 900, reviveProgress: 0 }) : undefined
  }
  return { mount, draw, up, goDown, layOut }
}
const FLOOR: SimEvent = { type: 'floorChange', floor: 3 } as SimEvent
const BOSS: SimEvent = { type: 'bossReveal', entityId: 9, x: 1, y: 1, maxHp: 320 } as SimEvent
const DOORS: SimEvent = { type: 'doorsReleased', count: 4, x: 1, y: 1 } as SimEvent

describe('waiting for the host', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })

  it('a world that moves says nothing of the kind', () => {
    const { draw, up } = stage()
    for (let i = 0; i < 100; i++) draw()
    expect([up('banner'), up('toast')]).toEqual([undefined, undefined])
  })

  it('stands in the middle of the screen for as long as the call lasts, and goes with it', () => {
    const { draw, up, mount } = stage()
    draw(HOST_AWAY)
    expect(up('banner')).toBe(HOST_AWAY)
    expect(standsAt(mount, 'banner')).toBeDefined()
    vi.advanceTimersByTime(LONG)
    expect(up('banner')).toBe(HOST_AWAY)
    draw(HOST_AWAY)
    draw()
    expect(up('banner')).toBeUndefined()
    expect(standsAt(mount, 'banner')).toBeUndefined()
    expect(up('toast')).toBeUndefined()
  })

  it('a second call, a second sign', () => {
    const { draw, up } = stage()
    for (let i = 0; i < 3; i++) {
      draw(HOST_AWAY)
      expect(up('banner')).toBe(HOST_AWAY)
      draw()
      expect(up('banner')).toBeUndefined()
    }
  })

  it('news already up is read to the end first', () => {
    const { draw, up } = stage()
    draw(undefined, FLOOR)
    draw(HOST_AWAY)
    expect(up('banner')).toBe('FLOOR 3')
    vi.advanceTimersByTime(2300)
    draw(HOST_AWAY)
    expect(up('banner')).toBe(HOST_AWAY)
    vi.advanceTimersByTime(LONG)
    expect(up('banner')).toBe(HOST_AWAY)
  })

  it('and so is the name of the boss', () => {
    const { draw, up } = stage()
    draw(undefined, BOSS)
    expect(up('boss-card')).toBeDefined()
    draw(HOST_AWAY)
    expect(up('banner')).toBeUndefined()
    vi.advanceTimersByTime(10_000)
    draw(HOST_AWAY)
    expect(up('banner')).toBe(HOST_AWAY)
  })

  it.each([
    ['the floor', FLOOR, 'FLOOR 3'],
    ['the doors', DOORS, '4 DOORS'],
  ])('news on the very frame the world wakes is not taken down with the sign: %s', (_, ev, words) => {
    const { draw, up } = stage()
    draw(HOST_AWAY)
    draw(undefined, ev)
    expect(up('banner')).toContain(words)
    vi.advanceTimersByTime(2000)
    draw()
    expect(up('banner')).toContain(words)
    vi.advanceTimersByTime(300)
    expect(up('banner')).toBeUndefined()
  })

  it('the boss walks in on the very frame the world wakes: the sign does not hang about below him', () => {
    const { draw, up } = stage()
    draw(HOST_AWAY)
    draw(undefined, BOSS)
    expect(up('boss-card')).toBeDefined()
    expect([up('banner'), up('toast')]).toEqual([undefined, undefined])
  })

  it('news that comes while the host is still away has its turn, and then the sign is back', () => {
    const { draw, up } = stage()
    draw(HOST_AWAY)
    draw(HOST_AWAY, FLOOR)
    expect(up('banner')).toBe('FLOOR 3')
    vi.advanceTimersByTime(2300)
    draw(HOST_AWAY)
    expect(up('banner')).toBe(HOST_AWAY)
    draw()
    expect(up('banner')).toBeUndefined()
  })

  it.each([
    ['the sign', 'banner', (s: ReturnType<typeof stage>) => s.draw(HOST_AWAY)],
    ['news in its place', 'toast', (s: ReturnType<typeof stage>) => s.draw(undefined, BOSS, DOORS)],
    ["the boss's name", 'boss-card', (s: ReturnType<typeof stage>) => s.draw(undefined, BOSS)],
  ])('the phone is turned with %s up: the arrows are told where the words are now', (_, name, say) => {
    const s = stage()
    s.layOut(name, 200)
    s.draw()
    say(s)
    const middle = (): number => (standsAt(s.mount, name)!.top + standsAt(s.mount, name)!.bottom) / 2
    const before = middle()
    s.layOut(name, 100)
    s.draw(name === 'banner' ? HOST_AWAY : undefined)
    expect(middle()).toBe(before) // nothing was turned: nothing is measured
    s.layOut(name, 100, 360)
    s.draw(name === 'banner' ? HOST_AWAY : undefined)
    expect(middle()).toBe(before - 100)
  })

  it('and a phone turned with nothing up hides no arrow', () => {
    const { mount, draw, layOut } = stage()
    for (const width of [740, 360, 740]) {
      layOut('banner', 100, width)
      draw()
      expect(underNews(mount, { left: 0, top: 0, right: 740, bottom: 360 })).toBe(false)
    }
  })

  it('the world wakes in the middle of that news: it is read to the end', () => {
    const { draw, up } = stage()
    draw(HOST_AWAY)
    draw(HOST_AWAY, FLOOR)
    draw()
    expect(up('banner')).toBe('FLOOR 3')
    vi.advanceTimersByTime(2300)
    expect(up('banner')).toBeUndefined()
  })

  it('on the floor, it is told under the buttons, not across the headline', () => {
    const { draw, up, goDown } = stage()
    goDown(true)
    draw()
    draw(HOST_AWAY)
    expect([up('banner'), up('toast')]).toEqual([undefined, HOST_AWAY])
    vi.advanceTimersByTime(LONG)
    expect(up('toast')).toBe(HOST_AWAY)
    draw()
    expect(up('toast')).toBeUndefined()
  })

  it('goes where they go: down with them, and up again', () => {
    const { draw, up, goDown } = stage()
    draw(HOST_AWAY)
    goDown(true)
    draw(HOST_AWAY)
    expect([up('banner'), up('toast')]).toEqual([undefined, HOST_AWAY])
    goDown(false)
    draw(HOST_AWAY)
    expect([up('banner'), up('toast')]).toEqual([HOST_AWAY, undefined])
  })
})
