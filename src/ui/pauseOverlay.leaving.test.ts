// @vitest-environment happy-dom
//
// Odile's phone is the room. Odile opens the menu to turn the music down, and Main
// menu is one thumb's width from Resume. happy-dom lays nothing out:
// e2e/ws-leaving.mjs taps the real thing twice.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { createPauseOverlay } from './pauseOverlay'

type State = 'up' | 'down' | 'dead'
const player = (slot: number, state: State): Entity => {
  const e = makeEntity('player', 'player', 50 + slot, 50)
  e.id = slot + 1
  e.dead = state === 'dead'
  e.playerCtl = { playerId: slot, ...(state === 'down' ? { downed: { bleedTicks: 900, reviveProgress: 0 } } : {}) } as Entity['playerCtl']
  return e
}
const crew = (states: State[], gone?: number[]): RenderView => {
  const entities = states.map((s, slot) => player(slot, s))
  return { entities, self: entities[0], events: [], tick: 1, gameOver: false, gone } as unknown as RenderView
}

let ran: string[] = []
let now = 0
const menu = (over: Partial<Parameters<typeof createPauseOverlay>[1]> = {}) => {
  const overlay = createPauseOverlay(document.body, {
    onResume: () => ran.push('resume'),
    onMainMenu: () => ran.push('menu'),
    title: () => 'MENU',
    room: 'SGBL',
    ownsRoom: true,
    ...over,
  })
  const el = document.querySelector<HTMLElement>('[data-role="pause-menu"]')!
  const buttons = (): HTMLButtonElement[] => [...el.querySelectorAll<HTMLButtonElement>('.sf-pause__row button')].filter((b) => b.style.display !== 'none')
  return {
    overlay,
    buttons,
    labels: (): string[] => buttons().map((b) => b.textContent!),
    press: (label: string): void => buttons().find((b) => b.textContent === label)!.click(),
    line: (): string | undefined => {
      const room = el.querySelector<HTMLElement>('[data-role="pause-room"]')!
      return room.style.display === 'none' ? undefined : room.textContent!
    },
  }
}
const USUAL = ['Resume', 'Main menu']

beforeEach(() => {
  ran = []
  now = 10_000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
})
afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('the host leaves with friends aboard', () => {
  it('is asked, in the place of the room code, and gets the code back', () => {
    const m = menu()
    m.overlay.update(true, crew(['up', 'up', 'up']))
    expect(m.labels()).toEqual(USUAL)
    m.press('Main menu')
    for (let i = 0; i < 3; i++) m.overlay.update(true, crew(['up', 'up', 'up']))
    expect(m.line()).toBe('P2 and P3 are still playing. Quit anyway?')
    expect(m.labels()).toEqual(['End it for all 3', 'Keep playing'])
    m.press('Keep playing')
    m.overlay.update(true, crew(['up', 'up', 'up']))
    expect(m.line()).toBe('RoomSGBL')
    expect(m.labels()).toEqual(USUAL)
    expect(ran).toEqual([])
  })

  it('goes, on the answer', () => {
    const m = menu()
    m.overlay.update(true, crew(['up', 'up']))
    m.press('Main menu')
    m.overlay.update(true, crew(['up', 'up']))
    m.press('End it for both')
    expect(ran).toEqual(['menu'])
  })

  it('a thumb that hammers Main menu never leaves', () => {
    const m = menu()
    for (let i = 0; i < 21; i++) {
      m.overlay.update(true, crew(['up', 'up']))
      m.buttons().at(-1)!.click()
    }
    expect(ran).toEqual([])
  })

  it('a friend who is down counts: Odile is up, and could still go and get them', () => {
    const m = menu()
    m.overlay.update(true, crew(['up', 'down']))
    m.press('Main menu')
    m.overlay.update(true, crew(['up', 'down']))
    expect(m.line()).toBe('P2 is still playing. Quit anyway?')
  })

  it('with Odile down as well, only who is up can be let down', () => {
    const m = menu()
    m.overlay.update(true, crew(['down', 'down', 'up']))
    m.press('Main menu')
    m.overlay.update(true, crew(['down', 'down', 'up']))
    expect(m.line()).toBe('P3 is still up. Quit anyway?')
  })

  it('closing the menu closes the question, and it is not there next time', () => {
    const m = menu()
    m.overlay.update(true, crew(['up', 'up']))
    m.press('Main menu')
    m.overlay.update(false, crew(['up', 'up']))
    m.overlay.update(true, crew(['up', 'up']))
    expect(m.labels()).toEqual(USUAL)
    expect(m.line()).toBe('RoomSGBL')
  })

  it('a code that lets nobody in says so, until it does, and gives way to the question', () => {
    let shut = false
    const m = menu({ roomShut: () => shut })
    const show = (): string | undefined => (m.overlay.update(true, crew(['up', 'up'])), m.line())
    expect(show()).toBe('RoomSGBL')
    shut = true
    expect([show(), show()]).toEqual(['RoomSGBLno connection', 'RoomSGBLno connection'])
    m.press('Main menu')
    expect(show()).not.toContain('no connection')
    m.press('Keep playing')
    expect(show()).toBe('RoomSGBLno connection')
    shut = false
    expect(show()).toBe('RoomSGBL')
  })

  it('a room without a code (Bluetooth) keeps the line free for the question', () => {
    const m = menu({ room: undefined })
    m.overlay.update(true, crew(['up', 'up']))
    expect(m.line()).toBe('')
    m.press('Main menu')
    m.overlay.update(true, crew(['up', 'up']))
    expect(m.line()).toBe('P2 is still playing. Quit anyway?')
    m.press('Keep playing')
    m.overlay.update(true, crew(['up', 'up']))
    expect(m.line()).toBe('')
  })
})

describe('two presses, as ever', () => {
  const twice = (m: ReturnType<typeof menu>, view: RenderView): void => {
    m.overlay.update(true, view)
    m.press('Main menu')
    m.overlay.update(true, view)
    expect(ran).toEqual([])
    m.press('Quit to the menu? Press again')
    expect(ran).toEqual(['menu'])
  }

  it.each<[string, RenderView]>([
    ['a host nobody has joined', crew(['up'])],
    ['a host whose friends are dead', crew(['up', 'dead'])],
    ['a host whose friends said goodbye', crew(['up', 'up', 'up'], [1, 2])],
  ])('%s', (_, view) => twice(menu(), view))

  it('a guest: the run goes on without them', () => {
    const m = menu({ ownsRoom: false })
    twice(m, crew(['up', 'up', 'up']))
    expect(m.line()).toBe('RoomSGBL')
  })

  it('a guest without a code has no empty line there', () => {
    const m = menu({ ownsRoom: undefined, room: undefined })
    m.overlay.update(true, crew(['up', 'up']))
    expect(m.line()).toBeUndefined()
  })
})
