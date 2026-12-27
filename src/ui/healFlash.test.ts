// @vitest-environment happy-dom
//
// The page itself: the real HUD, driven by RenderViews, must light its bar for
// the hp the player stole and for nothing else (issue #11). healFlashModel.test.ts
// pins the timing; this pins what reaches the glass.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEventLog } from '../app/eventLog'
import type { RenderView } from '../app/session'
import { defaultSettings, saveSettings } from '../app/settings'
import { makeEntity, type Entity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { createHud } from './hud'

const ODILE = 7
const drank = (amount: number, entityId = ODILE): SimEvent => ({ type: 'lifesteal', entityId, amount })

const mountHud = () => {
  const mount = document.createElement('div')
  document.body.appendChild(mount)
  const hud = createHud(mount)
  const self = makeEntity('player', 'player', 1, 1)
  self.id = ODILE
  self.health = { hp: 60, max: 120, iframes: 0 }
  self.playerCtl = { playerId: 0, abilityCooldown: 0, cash: 0, misdeedUntilTick: 0 } as Entity['playerCtl']
  const log = createEventLog()
  let tick = 0
  const draw = (): void => {
    hud.update({ self, tick, runEpoch: 0, events: [], entities: [self], eventLog: log.entries } as unknown as RenderView)
  }
  const fill = mount.querySelector<HTMLElement>('#hp')!
  draw()
  return {
    self,
    draw,
    /** Run one frame that covers these sim ticks. */
    frame: (...ticks: SimEvent[][]): void => {
      for (const evs of ticks) log.afterTick(++tick, evs)
      draw()
    },
    /** The gold part, in percent of the green one. */
    sliver: (): number => Number.parseFloat((fill.firstElementChild as HTMLElement).style.width),
    light: (): string => fill.parentElement!.style.boxShadow,
    fill,
  }
}

const settle = (h: ReturnType<typeof mountHud>): void => {
  for (let i = 0; i < 60; i++) h.frame([])
}

beforeEach(() => {
  document.body.innerHTML = ''
  localStorage.clear()
})
afterEach(() => vi.unstubAllGlobals())

describe('the hp bar when lifesteal pays', () => {
  it('paints the stolen hp gold, lights the bar, then goes back to a plain bar', () => {
    const h = mountHud()
    h.self.health!.hp = 66
    h.frame([drank(6)])
    for (let i = 0; i < 6; i++) h.frame([])
    expect(h.sliver()).toBeCloseTo((6 / 66) * 100, 1)
    expect(h.light()).toContain('rgba')
    h.self.health!.hp = 60
    settle(h)
    expect(h.sliver()).toBe(0)
    expect(h.light()).toBe('')
    expect(h.fill.style.transform).toBe('scaleX(0.5000)')
  })

  it('a heal in an earlier tick of a slow frame still lights it', () => {
    const h = mountHud()
    h.frame([], [drank(16)], [], [])
    expect(h.light()).toContain('rgba')
    expect(h.sliver()).toBeGreaterThan(20)
  })

  it('keeps the gold when the bar crosses into red and back', () => {
    const h = mountHud()
    h.frame([drank(16)])
    h.self.health!.hp = 20 // under 35%: the fill turns red
    h.frame([])
    expect(h.sliver()).toBeGreaterThan(50)
    expect(h.sliver()).toBeLessThanOrEqual(100)
  })

  it('stays dark for a teammate`s heal, a medic, resting, and a hit', () => {
    const h = mountHud()
    h.self.health!.hp = 90
    h.frame([drank(16, 8), { type: 'heal', entityId: ODILE, byId: 3, amount: 9 }])
    h.self.health!.hp = 40
    h.frame([{ type: 'hit', targetId: ODILE, amount: 50, x: 0, y: 0 }])
    expect([h.sliver(), h.light()]).toEqual([0, ''])
  })

  it('goes dark the moment the player goes down mid-flash', () => {
    const h = mountHud()
    h.frame([drank(16)])
    h.self.health!.hp = 0
    h.self.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    h.frame([])
    expect([h.sliver(), h.light()]).toEqual([0, ''])
  })
})

describe('a player who asked for calm gets the gold and not the light', () => {
  const calmly = (): void => {
    const h = mountHud()
    h.frame([drank(16)], [], [])
    expect(h.sliver()).toBeGreaterThan(20)
    expect(h.light()).toBe('')
  }

  it('Effects: Off in the settings', () => {
    saveSettings({ ...defaultSettings(), effectsQuality: 'off' })
    calmly()
  })

  it('reduced motion in the OS', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('prefers-reduced-motion: reduce') }))
    calmly()
  })

  it('a steady picture, chosen by hand', () => {
    saveSettings({ ...defaultSettings(), steady: true })
    calmly()
  })

  it('and one who wants it to move, whatever their phone says, gets the light', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    saveSettings({ ...defaultSettings(), steady: false })
    const h = mountHud()
    h.frame([drank(16)], [], [])
    expect(h.light()).toContain('rgba')
  })

  it('changing the setting takes hold at the next flash', () => {
    const h = mountHud()
    h.frame([drank(16)])
    expect(h.light()).toContain('rgba')
    saveSettings({ ...defaultSettings(), effectsQuality: 'off' })
    settle(h)
    h.frame([drank(16)])
    expect(h.light()).toBe('')
  })
})
