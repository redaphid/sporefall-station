// @vitest-environment happy-dom
//
// The run-over screen (down, dead, game over) shares the glass with the mission
// chip, the floor-modifier strip, toasts and the arrows. happy-dom lays nothing
// out, so this pins the rules; e2e/hud-room.mjs measures them in a real browser.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { CARD_WIDTH } from './loadoutPanel'
import { createMissionPanel } from './missionPanel'
import { createScreens } from './screens'

type State = 'up' | 'downed' | 'revived' | 'dead' | 'gameOver'
const player = (state: State): Entity => {
  const e = makeEntity('player', 'player', 100, 100)
  e.id = 1
  e.health = { hp: 50, max: 100, iframes: 0 }
  if (state === 'dead') e.dead = true
  const downed = { bleedTicks: 900, reviveProgress: state === 'revived' ? 45 : 0 }
  e.loadout = { inventory: [{ itemId: 'rivetDriver', qty: 1, mods: [{ id: 'rapid', stacks: 1 }] }], activeSlot: 0 }
  e.playerCtl = { playerId: 0, cash: 40, ...(state === 'downed' || state === 'revived' ? { downed } : {}) } as Entity['playerCtl']
  return e
}
let tick = 0
const view = (state: State, over: Partial<RenderView> = {}): RenderView => {
  const self = player(state)
  tick++
  return {
    entities: [self],
    events: [] as SimEvent[],
    tick,
    runEpoch: 1,
    level: { w: 200, h: 200, exit: { x: 20, y: 55 } },
    floor: 1,
    missionText: 'Extract the canister',
    missionComplete: true,
    gameOver: state === 'gameOver',
    self,
    ...over,
  } as unknown as RenderView
}
const DOWN: State[] = ['downed', 'revived', 'dead', 'gameOver']
const camera = () => ({ x: 100, y: 100, zoom: 1, screenW: 740, screenH: 360 })

let mount: HTMLElement
const headline = (): HTMLElement => mount.querySelector<HTMLElement>('#headline')!
const overlay = (): HTMLElement => headline().parentElement!
const toast = (): HTMLElement => mount.querySelector<HTMLElement>('[data-role="toast"]')!
beforeEach(() => {
  document.body.innerHTML = ''
  mount = document.createElement('div')
  document.body.appendChild(mount)
})

describe('the line under the heading', () => {
  const line = (): string => mount.querySelector('#stats')!.textContent!
  const lying = (bleedTicks: number): RenderView => {
    const v = view('downed')
    v.self!.playerCtl!.downed!.bleedTicks = bleedTicks
    return v
  }

  it('counts down while you lie there, on the phone that knows the clock', () => {
    const screens = createScreens(mount, () => {})
    screens.update(lying(900))
    expect(line()).toBe("You'll get up on your own in 30s, minus mods and scrip")
    screens.update(lying(301))
    expect(line()).toContain('in 11s')
    screens.update(lying(300))
    expect(line()).toContain('in 10s')
  })

  it("a friend's phone gives the number it was told, not the one on its own copy of the body", () => {
    const screens = createScreens(mount)
    screens.update({ ...lying(900), fallLeft: 340 })
    expect(line()).toBe("You'll get up on your own in 12s, minus mods and scrip")
    screens.update({ ...lying(900), fallLeft: -4 })
    expect(line()).toBe("You'll get up on your own soon, minus mods and scrip")
    screens.update(lying(900))
    expect(line()).toBe("You'll get up on your own, minus mods and scrip")
  })

  it('turns to the bad news, and to the score when the run is over', () => {
    const screens = createScreens(mount, () => {})
    screens.update(lying(30))
    screens.update(view('dead'))
    expect(line()).toContain('Nobody can revive you now')
    const over = view('dead', { gameOver: true, floor: 4 })
    over.self!.playerCtl!.cash = 12
    screens.update(over)
    expect(line()).toBe('Made it to floor 4 · 12 scrip unspent')
    // Spent on a new deal, or gone with the fall: there is no sum to be proud of.
    over.self!.playerCtl!.cash = 0
    screens.update(over)
    expect(line()).toBe('Made it to floor 4')
  })
})

describe('the run-over screen keeps out of the HUD above and the toast below', () => {
  // e2e/coop-doors.mjs measures it on a real page.
  it('a toast too long for the phone folds in two instead of running off both sides', () => {
    createScreens(mount)
    expect(toast().style.whiteSpace).not.toBe('nowrap')
    expect(toast().style.maxWidth).toBe('calc(100% - 24px)')
  })

  it('leaves the gun card its two columns on a big screen, between the two sides', () => {
    createScreens(mount)
    const row = mount.querySelector('#loadoutHost')!.getAttribute('style')!
    expect(row).toContain(`minmax(130px,1fr) minmax(0,${CARD_WIDTH}) minmax(130px,1fr)`)
  })

  it('the gun card is fitted to the room it is given, for as long as the screen is up', () => {
    const screens = createScreens(mount)
    const card = mount.querySelector<HTMLElement>('.sf-gun-brief')!
    const tight = (): boolean => 'tight' in card.dataset
    let room = 100
    Object.defineProperty(card, 'clientHeight', { configurable: true, get: () => room })
    Object.defineProperty(card, 'scrollHeight', { configurable: true, get: () => (tight() ? 60 : 100) })
    screens.update(view('downed'))
    expect(tight()).toBe(false)
    room = 80
    screens.update(view('downed'))
    expect(tight()).toBe(true)
  })

  it.each(DOWN)('%s: a toast drops to the bottom edge, below the buttons, and goes back when play resumes', (state) => {
    const screens = createScreens(mount)
    screens.update(view('up'))
    const inPlay = toast().style.getPropertyValue('--sf-toast-bottom')
    expect(inPlay).toContain('150px')
    screens.update(view(state, { events: [{ type: 'huntersArrive' } as unknown as SimEvent] }))
    expect(toast().textContent).toContain('Hunters')
    expect(toast().style.getPropertyValue('--sf-toast-bottom')).toBe('calc(var(--sf-safe-bottom, 0px) + 8px)')
    screens.update(view('up'))
    expect(toast().style.getPropertyValue('--sf-toast-bottom')).toBe(inPlay)
  })

  it.each(DOWN)('%s: the screen says it is up, for what must step aside, and takes it back', (state) => {
    const screens = createScreens(mount)
    const up = (): string => mount.style.getPropertyValue('--sf-run-over') || '0'
    screens.update(view('up'))
    expect(up()).toBe('0')
    screens.update(view(state))
    expect(up()).toBe('1')
    screens.update(view('up'))
    expect(up()).toBe('0')
  })

  it.each(DOWN)('%s: the screen starts below the mission chip, and below the strip when there is one', (state) => {
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(62)
    try {
      const screens = createScreens(mount)
      const strip = mount.querySelector<HTMLElement>('[data-role="floor-modifier"]')!
      Object.defineProperty(strip, 'offsetHeight', { get: () => (strip.style.display === 'none' ? 0 : 35) })
      screens.update(view(state))
      expect(overlay().style.getPropertyValue('--sf-run-over-top')).toBe('calc(var(--sf-safe-top, 0px) + 62px)')
      screens.update(view(state, { modifier: { kind: 'brownout' } as RenderView['modifier'] }))
      // A trouble of the floor is somebody's as long as somebody is up. Then it is over too.
      expect(strip.style.display).toBe(state === 'gameOver' ? 'none' : 'block')
      expect(overlay().style.getPropertyValue('--sf-run-over-top')).toBe(state === 'gameOver' ? 'calc(var(--sf-safe-top, 0px) + 62px)' : '103px')
      screens.update(view(state))
      expect(overlay().style.getPropertyValue('--sf-run-over-top')).toBe('calc(var(--sf-safe-top, 0px) + 62px)')
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('the title, the line, the loadout and the buttons are each a box of their own for the arrows: one block of them leaves a phone no edge', () => {
    createScreens(mount)
    const pieces = [headline(), ...['#stats', '#btnRow'].map((id) => overlay().querySelector<HTMLElement>(id)!), overlay().querySelector<HTMLElement>('#loadoutHost')!.children[1] as HTMLElement]
    for (const el of pieces) expect(el.dataset.hudBox, el.id || 'loadout').toBe('')
  })

  it.each(['downed', 'revived', 'dead'] as const)('%s: no objective arrow or 🎯 over the screen, on or off screen; it returns after', (state) => {
    const panel = createMissionPanel(mount, { cameraSource: camera })
    const shown = (): string[] =>
      [...mount.querySelectorAll<HTMLElement>('[data-mission-marker]')].filter((e) => e.style.display !== 'none').map((e) => e.dataset.missionMarker!)
    panel.update(view('up'))
    expect(shown()).toEqual(['edge'])
    panel.update(view(state))
    expect(shown()).toEqual([])
    const near = { level: { w: 200, h: 200, exit: { x: 101, y: 100 } } as unknown as RenderView['level'] }
    panel.update(view('up', near))
    expect(shown()).toEqual(['target'])
    panel.update(view(state, near))
    expect(shown()).toEqual([])
    expect(mount.querySelector('[data-mission-chip]')!.textContent).not.toBe('')
  })
})
