// @vitest-environment happy-dom
// It is in the corner, for whoever wants to know, and it is in nobody's way: not in that
// of the thumb which is after "Run it back", and that is most of them.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity } from '../game/entity'
import { createWorld } from '../game/world'
import { createReelScreen } from './reelScreen'
import { createScreens, type Screens } from './screens'

let ms = 0
let frames: (() => void)[]
let buttons: Set<number>
let mount: HTMLElement
let screens: Screens
const did: string[] = []

const wait = (total: number): void => {
  for (let t = 0; t < total; t += 20) {
    ms += 20
    for (const f of frames.splice(0)) f()
  }
}
const push = (button: number): void => {
  buttons.add(button)
  wait(80)
  buttons.delete(button)
  wait(80)
}
const [A, UP, DOWN, LEFT, RIGHT] = [0, 12, 13, 14, 15]

const over = (gameOver = true): void => {
  const world = createWorld(3, 1)
  const me = makeEntity('player', 'player', 9, 9)
  me.id = 1
  me.dead = true
  me.health = { hp: 0, max: 120, iframes: 0 }
  me.playerCtl = { playerId: 0 } as never
  screens.update({ entities: [me], events: [], tick: 9, runEpoch: 1, level: world.level, floor: 1, missionText: '', gameOver, self: me } as unknown as RenderView)
}
const again = (): HTMLElement => mount.querySelector<HTMLElement>('[data-role=see-again]')!
const shown = (el: HTMLElement): boolean => {
  if (mount.hasAttribute('data-reeling')) return false
  for (let p: HTMLElement | null = el; p && p !== document.body; p = p.parentElement) if (p.style.display === 'none') return false
  return true
}

beforeEach(() => {
  ms = 5000
  frames = []
  buttons = new Set()
  did.length = 0
  mount = document.body.appendChild(document.createElement('div'))
  vi.spyOn(performance, 'now').mockImplementation(() => ms)
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => frames.push(cb))
  vi.stubGlobal('navigator', {
    getGamepads: () => [{ index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: buttons.has(i), value: Number(buttons.has(i)) })) }],
  })
  screens = createScreens(mount, () => did.push('back'), undefined, () => did.push('seed'), undefined, () => did.push('menu'))
  for (const b of document.querySelectorAll('button')) Object.defineProperty(b, 'offsetParent', { get: () => (shown(b) ? mount : null), configurable: true })
})
afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the button', () => {
  it('is only there while there is a film, and a click plays it', () => {
    over()
    expect(shown(again())).toBe(false)
    screens.offerReel(() => did.push('film'))
    over()
    expect(shown(again())).toBe(true)
    expect(again().textContent).toBe('▶ See it again')
    again().click()
    expect(did).toEqual(['film'])
    screens.offerReel(undefined)
    over()
    expect(shown(again())).toBe(false)
    again().click()
    expect(did).toEqual(['film'])
  })

  it('plays the film of this run, not of the one before', () => {
    over()
    screens.offerReel(() => did.push('first'))
    screens.offerReel(undefined)
    screens.offerReel(() => did.push('second'))
    again().click()
    expect(did).toEqual(['second'])
  })

  it('goes with the card: it is not on a screen that somebody plays on', () => {
    screens.offerReel(() => did.push('film'))
    over(false)
    expect(again().closest<HTMLElement>('[style*="inset"]')).not.toBeNull()
    screens.update({ entities: [], events: [], tick: 9, runEpoch: 2, level: createWorld(3, 1).level, floor: 1, missionText: '', gameOver: false } as unknown as RenderView)
    expect(shown(again())).toBe(false)
  })
})

describe('with a controller', () => {
  it('A is still "Run it back", also when the film comes out while it is on its way', () => {
    over()
    wait(1000)
    screens.offerReel(() => did.push('film'))
    wait(1000)
    push(A)
    expect(did).toEqual(['back'])
  })

  it('offered before the card is up: the same', () => {
    screens.offerReel(() => did.push('film'))
    over()
    wait(1000)
    push(A)
    expect(did).toEqual(['back'])
  })

  it('up, then A: the film; down again, and everything is where it was', () => {
    over()
    screens.offerReel(() => did.push('film'))
    wait(1000)
    push(UP)
    push(A)
    expect(did).toEqual(['film'])
    push(DOWN)
    push(A)
    expect(did).toEqual(['film', 'back'])
  })

  it('left and right never come across it', () => {
    over()
    screens.offerReel(() => did.push('film'))
    wait(1000)
    for (const way of [RIGHT, RIGHT, RIGHT, RIGHT, LEFT, LEFT, LEFT, LEFT, LEFT]) {
      push(way)
      expect(again().style.boxShadow).toBe('')
    }
  })

  it('the press that ends the film does not press what comes up behind it', () => {
    over()
    const reel = createReelScreen(mount)
    screens.offerReel(() => reel.start('Lurker: 34', () => reel.end()))
    wait(1000)
    push(UP)
    push(A)
    expect(reel.running).toBe(true)
    for (let i = 0; i < 20; i++) {
      wait(20)
      reel.frame({ left: 1 })
    }
    expect(reel.running).toBe(true)
    // A thumb that hammers, and holds on.
    buttons.add(A)
    reel.frame({ left: 1 })
    expect(reel.running).toBe(false)
    wait(400)
    for (let i = 0; i < 4; i++) push(A)
    expect(did).toEqual([])
    // Rested, it is asked again.
    wait(1000)
    push(DOWN)
    push(A)
    expect(did).toEqual(['back'])
  })
})
