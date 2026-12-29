// @vitest-environment happy-dom
//
// The lamps on the glass: the real HUD, fed by a real session running the real
// systems. alarmModel.test.ts pins the words; this pins what a player sees.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HostSession } from '../app/hostSession'
import { netGuest } from '../app/netGuestTestkit'
import type { RenderView } from '../app/session'
import { defaultSettings, saveSettings } from '../app/settings'
import { makeEntity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { HEAT_PER_ALARM, LOCKDOWN_TICKS } from '../game/systems/alarm'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd, type SimEvent } from '../game/types'
import type { World } from '../game/world'
import { COST_TICKS } from './alarmMark'
import { createHud, type Hud } from './hud'
import { missionChipText } from './missionModel'
import { createMissionPanel } from './missionPanel'

let mount: HTMLElement
let hud: Hud
beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  document.body.innerHTML = ''
  mount = document.createElement('div')
  document.body.appendChild(mount)
  hud = createHud(mount)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const box = (): HTMLElement => mount.querySelector<HTMLElement>('[data-role="alarm"]')!
const lamps = (): HTMLElement[] => [...box().querySelectorAll<HTMLElement>('[data-lamp]')]
/** The lamps as a player reads them, or '' while the mark is hidden. */
const lit = (): string =>
  box().style.display === 'none' ? '' : lamps().map((l) => (l.dataset.lit === undefined ? 'o' : '#')).join('')
const cost = (): string => {
  const el = box().querySelector<HTMLElement>('[data-alarm-cost]')!
  return el.style.display === 'none' ? '' : el.textContent!.replace('\n', ' ')
}
/** Which lamps are calling for attention, and how. */
const fresh = (): string[] => lamps().map((l) => l.dataset.new ?? '')
const show = (alarm?: number, tick = 1): void => hud.update({ alarm, tick, entities: [] } as unknown as RenderView)

/** The pump room: Bram with a loud gun, Auntie Brine with good ears. */
const pumpRoom = (over: { peaceful?: boolean } = {}) => {
  let cmd: Partial<InputCmd> = {}
  const host = new HostSession(1, { sample: () => ({ ...emptyInput(), ...cmd }) })
  const w: World = worldFromRows(walledRoom(34, 9), { hostile: over.peaceful === false })
  host.self = spawnPlayer(w, 0, 16.5, 3.5)
  spawnNpc(w, 'civilian', 10.5, 6.5).speed = 0
  w.mission = { template: 'steal', complete: false, exitUnlocked: false, description: 'Extract the canister' }
  host.world = w
  const heard: SimEvent[] = []
  return {
    host,
    heard,
    run: (n: number, c: Partial<InputCmd> = {}): void => {
      cmd = c
      for (let i = 0; i < n; i++) {
        host.tick()
        heard.push(...host.world.events)
        hud.update(host.renderView())
      }
    },
    grabCanister: () => host.self.loadout!.inventory.push({ itemId: 'canister', qty: 1 }),
    missionLine: () => missionChipText(host.renderView()),
  }
}
const FIRE = { attack: true, aimX: 1, aimY: 0 }

describe('a loud shift, level by level', () => {
  it('gunfire climbs calm, 1, 2, 3, and the lamps agree with the toast at every step', () => {
    const p = pumpRoom()
    p.run(5)
    expect([lit(), cost()]).toEqual(['', ''])
    const steps: string[] = []
    for (let t = 0; t < 30 * 60 && p.host.world.alarm < 3; t++) {
      p.run(1, FIRE)
      const now = `${lit()} ${cost()}`
      if (steps.at(-1) !== now) steps.push(now)
    }
    expect(steps).toEqual([
      ' ',
      '#oo 2 more alarms seal the Launch Bay',
      '#oo ',
      '##o 1 more alarm seals the Launch Bay',
      '##o ',
      '### ',
    ])
    expect(p.heard.flatMap((e) => (e.type === 'alarmRaised' ? [e.level] : []))).toEqual([1, 2, 3])
  })

  it('lockdown, before and after the prize: the mission line says why, the lamps only count', () => {
    const p = pumpRoom()
    p.host.world.alarm = 3
    p.run(2)
    expect(p.missionLine()).toContain('LOCKDOWN')
    expect([lit(), cost()]).toEqual(['###', ''])
    p.grabCanister()
    p.run(1)
    expect(p.missionLine()).toMatch(/LAUNCH BAY opens in \d+s/)
    expect([lit(), cost()]).toEqual(['###', ''])
    p.run(LOCKDOWN_TICKS + 1)
    expect(p.missionLine()).toContain('LAUNCH BAY is open')
    expect([lit(), cost()], 'the seal lifts, the station stays awake').toEqual(['###', ''])
  })

  it('the finale fills the lamps on a quiet run and claims no lockdown', () => {
    const p = pumpRoom()
    p.run(3)
    p.grabCanister()
    p.run(2)
    expect(p.host.world.mission.lockdownTick).toBeUndefined()
    expect([lit(), cost()]).toEqual(['###', ''])
    expect(box().textContent).not.toMatch(/lockdown|seal/i)
  })

  it('goes dark on the next floor', () => {
    const p = pumpRoom()
    p.host.world.alarm = 2
    p.run(1)
    expect(lit()).toBe('##o')
    p.host.world.mission.exitUnlocked = true
    const { exit } = p.host.world.level
    for (const at of [p.host.self.pos, p.host.self.prevPos]) Object.assign(at, { x: exit.x + 0.5, y: exit.y + 0.5 })
    p.run(1)
    expect(p.host.world.floor).toBe(2)
    expect([lit(), cost()]).toEqual(['', ''])
  })

  it('goes dark on a restart', () => {
    const p = pumpRoom()
    p.host.world.alarm = 3
    p.run(1)
    p.host.restart()
    hud.update(p.host.renderView())
    expect(lit()).toBe('')
  })
})

describe('odd callers', () => {
  it('stays dark until the host has said, and for a view from before this field', () => {
    show(undefined)
    expect(lit()).toBe('')
  })

  it.each([
    [NaN, ''],
    [-3, ''],
    [Infinity, ''],
    [1.7, '#oo'],
    [99, '###'],
  ])('a peer that sends %d lights "%s"', (alarm, lights) => {
    show(alarm)
    expect(lit()).toBe(lights)
    expect(lamps()).toHaveLength(3)
  })

  it('counts for a player with no body yet', () => {
    hud.update({ alarm: 2, tick: 1, entities: [], self: undefined } as unknown as RenderView)
    expect(lit()).toBe('##o')
  })

  it('is one box that never takes a touch', () => {
    show(2)
    expect(mount.querySelectorAll('[data-role="alarm"]')).toHaveLength(1)
    expect(box().parentElement).toBe(mount)
    expect(box().style.pointerEvents).toBe('none')
  })

  it('tells a screen reader the level and its price, for as long as the lamps are up', () => {
    show(2)
    expect(box().getAttribute('aria-label')).toBe('Alarm 2 of 3: 1 more alarm seals the Launch Bay')
    show(2, 100_000)
    expect(cost()).toBe('')
    expect(box().getAttribute('aria-label')).toBe('Alarm 2 of 3: 1 more alarm seals the Launch Bay')
    show(3)
    expect(box().getAttribute('aria-label')).toBe('Alarm 3 of 3')
  })
})

/** The mark's own writes to the page over `frames` more frames at one level. */
const writesOver = (frames: number, alarm: number): number => {
  const seen = new MutationObserver(() => {})
  seen.observe(box(), { subtree: true, attributes: true, childList: true, characterData: true })
  for (let i = 0; i < frames; i++) show(alarm)
  return seen.takeRecords().length
}

describe('a level going up is news once', () => {
  it('the new lamp calls out, then settles, and never calls again at that level', () => {
    show(0)
    show(1)
    expect(fresh()).toEqual(['pop', '', ''])
    vi.advanceTimersByTime(10_000)
    expect(fresh()).toEqual(['', '', ''])
    for (let i = 0; i < 300; i++) show(1)
    expect(fresh()).toEqual(['', '', ''])
    expect(lit()).toBe('#oo')
  })

  it('a jump of two lights two lamps together, in one call', () => {
    show(1)
    vi.advanceTimersByTime(10_000)
    show(3)
    expect(fresh()).toEqual(['', 'pop', 'pop'])
  })

  it('a second level inside the first call adds its own lamp and restarts nothing', () => {
    show(1)
    const first = lamps()[0]
    show(2)
    expect(fresh()).toEqual(['pop', 'pop', ''])
    expect(lamps()[0]).toBe(first)
    vi.advanceTimersByTime(10_000)
    expect(fresh()).toEqual(['', '', ''])
  })

  it('a level going down calls nobody', () => {
    show(3)
    vi.advanceTimersByTime(10_000)
    show(1)
    expect(fresh()).toEqual(['', '', ''])
  })

  it('a new floor takes the call down with the lamps', () => {
    show(1)
    show(0)
    show(0)
    expect(fresh()).toEqual(['', '', ''])
  })

  it('writes nothing to the page while the level holds', () => {
    show(2)
    vi.advanceTimersByTime(10_000)
    expect(writesOver(120, 2)).toBe(0)
  })
})

describe('the words leave after a while and the lamps stay', () => {
  const TWO = '1 more alarm seals the Launch Bay'

  it('six seconds, from each change', () => {
    show(2, 1000)
    show(2, 1000 + COST_TICKS - 1)
    expect([lit(), cost()]).toEqual(['##o', TWO])
    show(2, 1000 + COST_TICKS)
    expect([lit(), cost()]).toEqual(['##o', ''])
    expect(COST_TICKS / 30).toBe(6)
  })

  it('a second level starts the count again, with its own words', () => {
    show(1, 0)
    show(2, COST_TICKS - 1)
    show(2, COST_TICKS + 1)
    expect(cost()).toBe(TWO)
    show(2, 2 * COST_TICKS)
    expect(cost()).toBe('')
  })

  it('a paused game keeps them up: nobody reads by the wall clock', () => {
    show(2, 50)
    vi.advanceTimersByTime(600_000)
    for (let i = 0; i < 100; i++) show(2, 50)
    expect(cost()).toBe(TWO)
  })

  it('a clock that jumps back, as a loaded save does, cannot strand them', () => {
    show(2, 90_000)
    show(2, 5)
    expect(cost()).toBe('')
  })

  it('writes to the page once to take them down, and never after', () => {
    show(2, 0)
    vi.advanceTimersByTime(10_000)
    show(2, COST_TICKS)
    expect(writesOver(120, 2)).toBe(0)
  })
})

describe('a player who asked for calm gets the lamp and no movement', () => {
  const calmly = (): void => {
    show(1)
    expect(lit()).toBe('#oo')
    expect(fresh()).toEqual(['calm', '', ''])
    vi.advanceTimersByTime(10_000)
    expect(fresh()).toEqual(['', '', ''])
  }

  it('Effects: Off', () => {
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

  it('takes hold at the next level, with no reload', () => {
    show(1)
    vi.advanceTimersByTime(10_000)
    saveSettings({ ...defaultSettings(), effectsQuality: 'off' })
    show(2)
    expect(fresh()).toEqual(['', 'calm', ''])
  })
})

describe('on a co-op guest', () => {
  it('follows the host, whatever the host sends', async () => {
    vi.useRealTimers()
    const g = await netGuest()
    const read = (): string => {
      g.session.tick()
      hud.update(g.session.renderView())
      return lit()
    }
    g.snap()
    expect(read()).toBe('')
    for (const [alarm, lights] of [
      [1, '#oo'],
      [2, '##o'],
      [3, '###'],
      [200, '###'],
      [-1, ''],
      ['3' as unknown as number, ''],
      [null as unknown as number, ''],
    ] as const) {
      g.state({ alarm })
      expect(read(), JSON.stringify(alarm)).toBe(lights)
    }
  })
})

it('sanity: one level is still a long burst, so the lamps cannot flicker up in play', () => {
  expect(HEAT_PER_ALARM / 30).toBeGreaterThanOrEqual(10)
})

// happy-dom lays nothing out, so the boxes here are the sizes a 740x360 phone draws
// them at. e2e/hud-room.mjs sends the arrow round the same corner in a real browser.
describe('the objective arrow and the lamps', () => {
  const HALF = { w: 30, h: 21 }
  const LAMPS = { left: 636, top: 50, right: 730, bottom: 79 }
  const WITH_WORDS = { left: 603, top: 50, right: 730, bottom: 111 }
  const asDrawn = (): typeof LAMPS =>
    box().style.display === 'none' ? { left: 0, top: 0, right: 0, bottom: 0 } : cost() ? WITH_WORDS : LAMPS

  /** Where the arrow sits for an exit at each bearing round the upper right. */
  const sweep = (alarm: number, tick: number): { x: number; y: number }[] => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(2 * HALF.w)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(2 * HALF.h)
    box().getBoundingClientRect = () => {
      const r = asDrawn()
      return { ...r, width: r.right - r.left, height: r.bottom - r.top } as DOMRect
    }
    const camera = () => ({ x: 100, y: 100, zoom: 1, screenW: 740, screenH: 360, levelW: 200, levelH: 200 })
    const panel = createMissionPanel(mount, { cameraSource: camera })
    const self = { ...makeEntity('player', 'player', 100, 100), id: 1 }
    const edge = mount.querySelector<HTMLElement>('[data-mission-marker="edge"]')!
    return Array.from({ length: 91 }, (_, deg) => {
      const at = (-deg * Math.PI) / 180
      const exit = { x: 100 + Math.cos(at) * 80, y: 100 + Math.sin(at) * 80 }
      const view = { alarm, tick, entities: [self], events: [], self, floor: 1, missionText: 'Out', missionComplete: true, level: { w: 200, h: 200, exit } }
      hud.update(view as unknown as RenderView)
      panel.update(view as unknown as RenderView)
      const [, x, y] = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(edge.style.transform)!
      return { x: Number(x), y: Number(y) }
    })
  }
  const touching = (at: { x: number; y: number }[], b: typeof LAMPS): number =>
    at.filter((p) => p.x + HALF.w > b.left && p.x - HALF.w < b.right && p.y + HALF.h > b.top && p.y - HALF.h < b.bottom).length

  afterEach(() => vi.restoreAllMocks())

  it('never meet: not with the words up, not with the lamps alone', () => {
    expect(touching(sweep(2, 0), WITH_WORDS)).toBe(0)
    show(2, COST_TICKS)
    expect(cost()).toBe('')
    expect(touching(sweep(2, COST_TICKS), LAMPS)).toBe(0)
  })

  it('and a calm floor gives the corner back to the arrow', () => {
    expect(touching(sweep(0, 0), LAMPS)).toBeGreaterThan(5)
  })
})

describe('knocked down on the smallest phone', () => {
  const words = (): string => getComputedStyle(box().querySelector('[data-alarm-cost]')!).display
  const screen = (width: number, height: number): void => {
    ;(window as unknown as { happyDOM: { setViewport(v: { width: number; height: number }): void } }).happyDOM.setViewport({ width, height })
  }
  afterEach(() => screen(1024, 768))

  it.each([
    [568, 320, true, 'none'],
    [320, 568, true, 'none'],
    [568, 320, false, 'block'],
    [320, 568, false, 'block'],
    [740, 360, true, 'block'],
    [360, 740, true, 'block'],
    [1280, 720, true, 'block'],
  ])('%i x %i, down: %s: the words leave the corner to a friend’s arrow, the lamps stay', (w, h, down, shown) => {
    screen(w, h)
    mount.toggleAttribute('data-run-over', down)
    show(1)
    expect(words()).toBe(shown)
    expect(lit()).toBe('#oo')
  })
})
