// @vitest-environment happy-dom
// Alone, on the floor, and the phone rings. The station holds its breath; the call is
// Odile, about nothing. Bram comes back, sees PAUSED, sees Resume with a ring round it,
// and presses A. Floor one. Under the card he could see lay the card he could not, and
// it had a ring of its own.
//
// The real menus, controllers and session, in main.ts's order: the menus look at the
// controllers first, then the station does.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyDamage } from '../game/systems/combat'
import type { Entity } from '../game/entity'
import { emptyInput } from '../game/types'
import { createGamepadCoop } from '../input/gamepadCoop'
import { withSharedPads } from '../input/sharedPads'
import { withMenu } from '../input/spentPresses'
import { createPauseOverlay, menuMayOpen, menuShows } from '../ui/pauseOverlay'
import { createScreens } from '../ui/screens'
import { watchControllers } from './controllerOff'
import { HostSession } from './hostSession'
import { watchSight } from './outOfSight'
import type { RenderView } from './session'

const [A, B, START, RIGHT] = [0, 1, 9, 15]
type Pad = { index: number; id: string; mapping: string; connected: boolean; axes: number[]; buttons: { pressed: boolean; value: number }[] }
let pad: Pad
let list: (Pad | null)[]
let frames: FrameRequestCallback[]
let now: number

const set = (b: number, on: boolean): void => void (pad.buttons[b] = { pressed: on, value: +on })
const frame = (n: number): void => {
  while (n--) {
    now += 33
    const due = frames
    frames = []
    for (const f of due) f(now)
  }
}
const press = (b: number): void => {
  set(b, true)
  frame(3)
  set(b, false)
  frame(10)
}
const shown = (el: HTMLElement | null): boolean => !el || (el.style.display !== 'none' && shown(el.parentElement))
/** Longer than a menu nobody asked for wants to see still hands (gamepadMenu.ts). */
const rest = (): void => frame(40)

beforeEach(() => {
  now = 1000
  frames = []
  pad = { index: 0, id: 'pad', mapping: 'standard', connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) }
  list = [pad]
  document.body.innerHTML = ''
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f))
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => list })
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get(this: HTMLElement) {
      return shown(this) ? document.body : null
    },
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (HTMLElement.prototype as { offsetParent?: unknown }).offsetParent
})

/** Nobody else at the table. */
const alone = () => {
  const coop = createGamepadCoop(() => list as unknown as Gamepad[])
  const s = new HostSession(7, { sample: emptyInput }, coop)
  const did: string[] = []
  const mount = document.body.appendChild(document.createElement('div'))
  const again = (): void => {
    did.push('run it back')
    s.restart()
  }
  const fresh = (): void => {
    did.push('new seed')
    s.restart(8)
  }
  const screens = createScreens(mount, again, undefined, fresh)
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  const itself = (): void => {
    if (!s.world.gameOver && !s.self.dead) s.isPaused = true
  }
  const sight = watchSight(page as unknown as Document, itself)
  const batteries = watchControllers(() => list.map((p) => p?.id).join(), itself)
  const card = createPauseOverlay(mount, { onResume: () => (s.isPaused = false), onRestart: again, back: () => sight.back + batteries.visit() })
  const loop = (): void => {
    s.tick()
    const view = s.renderView()
    coop.update(view)
    screens.update(view, menuShows(!!s.isPaused, view, false))
    sight.frame(!!s.isPaused)
    batteries.frame(coop.dark(), new Set([0]), !!s.isPaused)
    card.update(!!s.isPaused, view)
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
  frame(3)
  press(A) // sits down
  frame(100)
  return {
    s, did, mount,
    fall: (): void => {
      s.self.health!.iframes = 0
      applyDamage(s.world, s.self, 9999, 0, 0, 0, s.world.entities.find((e) => e.ai)!.id)
      rest()
      expect(!!s.self.playerCtl!.downed || s.world.gameOver).toBe(true)
    },
    away: (): void => {
      for (const visibilityState of ['hidden', 'visible']) {
        Object.assign(page, { visibilityState })
        page.dispatchEvent(new Event('visibilitychange'))
      }
      rest()
      expect(s.isPaused).toBe(true)
    },
  }
}

describe('on the floor, alone, under the pause card', () => {
  it.each([['A', A], ['B', B]])('%s resumes, and that is all it does', (_, resume) => {
    const t = alone()
    t.fall()
    t.away()
    const { runEpoch } = t.s.renderView()
    press(resume)
    expect([t.did, t.s.isPaused, t.s.renderView().runEpoch]).toEqual([[], false, runEpoch])
    // The card he comes back to waits for still hands, as it does when it first comes up.
    set(A, true)
    frame(3)
    set(A, false)
    expect(t.did).toEqual([])
  })
  it('the button that wakes a dead controller does nothing else', () => {
    const t = alone()
    t.fall()
    list = [null]
    rest()
    expect(t.s.isPaused).toBe(true)
    list = [pad]
    press(A)
    press(A)
    expect(t.did).toEqual([])
  })
  it('Start stops the station, and starts it', () => {
    const t = alone()
    t.fall()
    press(START)
    expect([t.did, t.s.isPaused]).toEqual([[], true])
    rest()
    press(START)
    expect([t.did, t.s.isPaused]).toEqual([[], false])
  })
  it('to run it back from there takes the two presses it says', () => {
    const t = alone()
    t.fall()
    t.away()
    const words = (): string | null | undefined => document.activeElement?.textContent
    for (let i = 0; i < 4 && words() !== 'Run it back'; i++) press(RIGHT)
    expect(words()).toBe('Run it back')
    press(A)
    expect(t.did).toEqual([])
    press(A)
    expect(t.did).toEqual(['run it back'])
  })
  it('and without the menu the last screen hears A as it did', () => {
    const t = alone()
    t.fall()
    press(A)
    expect(t.did).toEqual(['run it back'])
  })
})

describe('Start on the last screen', () => {
  it.each([['A', A], ['Start', START]])('%s runs it back, and the new run runs', (_, go) => {
    const t = alone()
    t.s.world.revivesLeft = 0
    t.fall()
    expect(t.s.world.gameOver).toBe(true)
    press(go)
    expect([t.did, t.s.isPaused]).toEqual([['run it back'], false])
    // And from then on it is the menu's.
    press(START)
    expect([t.did, t.s.isPaused]).toEqual([['run it back'], true])
  })
  it('however long it is held, and whoever hears it first', () => {
    const t = alone()
    t.s.world.revivesLeft = 0
    t.fall()
    set(START, true)
    t.s.tick() // the station's turn came before the menu's
    expect(t.s.isPaused).toBeFalsy()
    frame(60)
    expect([t.did, t.s.isPaused]).toEqual([['run it back'], false])
  })
})

/** The host of a room, with a friend in it. The station cannot stop for one of them. */
const hosting = () => {
  const s = new HostSession(7, { sample: emptyInput })
  const did: string[] = []
  const menu = { open: false }
  const friend = { ...s.self, id: 9999, playerCtl: { playerId: 1 } } as unknown as Entity
  const mount = document.body.appendChild(document.createElement('div'))
  const again = (): void => {
    did.push('run it back')
    s.restart()
    s.world.gameOver = false
  }
  const screens = createScreens(mount, again, undefined, () => did.push('new seed'), undefined, () => did.push('main menu'))
  const card = createPauseOverlay(mount, { onResume: () => (menu.open = false), onMainMenu: () => did.push('main menu'), ownsRoom: true })
  const view = (): RenderView => ({ ...s.renderView(), entities: [s.self, friend] })
  const hands = withMenu(withSharedPads({ sample: emptyInput }, createGamepadCoop(() => list as unknown as Gamepad[], true), () => (menu.open = !menu.open), () => !menuMayOpen(view())), () => menu.open)
  const loop = (): void => {
    hands.sample()
    screens.update(view(), menuShows(menu.open, view(), false))
    card.update(menu.open, view())
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
  frame(3)
  press(A)
  return { s, did, menu, mount }
}

describe('the host of a room, on the floor, a friend still up', () => {
  it('Start, right, A is the way to the front menu, and it asks', () => {
    const t = hosting()
    t.s.self.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    rest()
    press(START)
    expect([t.menu.open, t.did]).toEqual([true, []])
    press(RIGHT)
    press(A)
    expect(t.did).toEqual([])
    expect(t.menu.open).toBe(true)
  })
  it('the run ended: Start runs it back, and no menu is in the way', () => {
    const t = hosting()
    t.s.world.gameOver = true
    rest()
    press(START)
    expect([t.menu.open, t.did]).toEqual([false, ['run it back']])
    press(START)
    expect(t.menu.open).toBe(true)
  })
})
