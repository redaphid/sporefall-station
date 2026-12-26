// @vitest-environment happy-dom
//
// The off-screen arrows against the real HUD elements. happy-dom lays nothing
// out, so the boxes here are hand-set rects; e2e/hud-room.mjs checks the same
// elements in a real browser.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { createHud } from './hud'
import { hudBoxes, looseBoxes, markHudBox } from './hudRoom'
import { underHud, type Box } from './locatorModel'
import { createMissionPanel } from './missionPanel'
import { installStage } from './orientation'
import { createScreens } from './screens'

const rect = (left: number, top: number, right: number, bottom: number): DOMRect =>
  ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top }) as DOMRect
const place = (el: HTMLElement, r: DOMRect): void => {
  el.getBoundingClientRect = () => r
}

const W = 1280
const H = 720
const player = (id: number, x: number, y: number): Entity => {
  const e = makeEntity('player', 'player', x, y)
  e.id = id
  e.health = { hp: 100, max: 100, iframes: 0 }
  e.playerCtl = { playerId: id - 1 } as Entity['playerCtl']
  return e
}
const view = (over: Partial<RenderView> = {}): RenderView => {
  const self = player(1, 100, 100)
  return {
    entities: [self],
    events: [],
    tick: 1,
    runEpoch: 1,
    level: { w: 200, h: 200, exit: { x: 20, y: 55 } },
    floor: 1,
    missionText: 'Extract the canister',
    missionComplete: true,
    gameOver: false,
    self,
    ...over,
  } as unknown as RenderView
}
const camera = () => ({ x: 100, y: 100, zoom: 1, screenW: W, screenH: H })
const anchor = (el: HTMLElement): { x: number; y: number } => {
  const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(el.style.transform)
  if (!m) throw new Error(`no anchor in "${el.style.transform}"`)
  return { x: Number(m[1]), y: Number(m[2]) }
}

let mount: HTMLElement
beforeEach(() => {
  document.body.innerHTML = ''
  mount = document.createElement('div')
  document.body.appendChild(mount)
})
afterEach(() => vi.restoreAllMocks())

describe('hudBoxes', () => {
  it('finds the player HUD, the mission chip, the modifier strip and the boss bar', () => {
    createHud(mount)
    createScreens(mount)
    createMissionPanel(mount)
    const marked = [...mount.querySelectorAll<HTMLElement>('[data-hud-box]')]
    expect(marked.some((e) => e.querySelector('#hp'))).toBe(true)
    expect(marked.some((e) => e.dataset.missionChip !== undefined)).toBe(true)
    expect(marked.some((e) => e.dataset.role === 'floor-modifier')).toBe(true)
    expect(marked.some((e) => e.dataset.role === 'boss-bar')).toBe(true)
  })

  it('leaves out hidden (zero-size) elements, and joins one named group into one box', () => {
    const add = (r: DOMRect, group?: string): void => {
      const el = document.createElement('div')
      markHudBox(el, group)
      place(el, r)
      mount.appendChild(el)
    }
    add(rect(0, 0, 0, 0))
    add(rect(10, 10, 60, 40))
    add(rect(600, 150, 650, 200), 'touch')
    add(rect(0, 0, 0, 0), 'touch')
    add(rect(670, 220, 720, 270), 'touch')
    expect(hudBoxes(mount)).toEqual([
      { left: 10, top: 10, right: 60, bottom: 40 },
      { left: 600, top: 150, right: 720, bottom: 270 },
    ])
  })

  it('answers in stage pixels when a portrait phone turns the stage', () => {
    const el = document.createElement('div')
    markHudBox(el)
    mount.appendChild(el)
    // 360x740 portrait: stage (12,10)-(212,80) is painted at client x = 360 - y, y = x.
    place(el, rect(280, 12, 350, 212))
    const win = Object.assign(new EventTarget(), { innerWidth: 360, innerHeight: 740 }) as unknown as Window
    const stage = installStage(document.createElement('div'), { coarsePrimary: true }, win)
    try {
      expect(hudBoxes(mount)).toEqual([{ left: 12, top: 10, right: 212, bottom: 80 }])
    } finally {
      stage.dispose()
      installStage(document.createElement('div'), { coarsePrimary: false }, win).dispose()
    }
  })
})

describe('the off-screen arrows and the player HUD', () => {
  const HUD = rect(12, 10, 270, 100)
  const withHud = (): void => {
    createHud(mount)
    place(mount.querySelector<HTMLElement>('#hp')!.parentElement!.parentElement!, HUD)
  }
  const expectClear = (p: { x: number; y: number }): void => {
    expect(p.x - 30 > HUD.right || p.y - 21 > HUD.bottom, `arrow at ${p.x},${p.y}`).toBe(true)
  }
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(60)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(42)
  })

  it('the objective arrow stops short of the HUD and still points at the objective', () => {
    withHud()
    const panel = createMissionPanel(mount, { cameraSource: camera })
    panel.update(view())
    const edge = mount.querySelector<HTMLElement>('[data-mission-marker="edge"]')!
    expect(edge.style.display).toBe('flex')
    expectClear(anchor(edge))
    const angle = Math.atan2(55.5 - 100, 20.5 - 100) // the exit tile's centre
    expect(edge.querySelector<HTMLElement>('[data-edge-arrow]')!.style.transform).toBe(`rotate(${angle}rad)`)
    expect(edge.textContent).toContain('91m')
  })

  it('a teammate arrow does the same', () => {
    withHud()
    const screens = createScreens(mount, undefined, camera)
    const v = view()
    screens.update({ ...v, entities: [...v.entities, player(2, 20, 55)] })
    const root = [...mount.querySelectorAll<HTMLElement>('div')].find(
      (e) => e.childElementCount === 2 && e.lastElementChild!.textContent === 'P2 · 92m',
    )!
    expectClear(anchor(root))
  })

  it('a teammate arrow moves when the HUD grows, though nobody moved', () => {
    withHud()
    const screens = createScreens(mount, undefined, camera)
    const v = view()
    const both = { ...v, entities: [...v.entities, player(2, 20, 55)] }
    screens.update(both)
    const root = [...mount.querySelectorAll<HTMLElement>('div')].find(
      (e) => e.childElementCount === 2 && e.lastElementChild!.textContent === 'P2 · 92m',
    )!
    place(mount.querySelector<HTMLElement>('#hp')!.parentElement!.parentElement!, rect(12, 10, 270, 180))
    screens.update(both)
    const p = anchor(root)
    expect(p.x - 30 > 270 || p.y - 21 > 180).toBe(true)
  })
})

describe('print that comes and goes', () => {
  it('is known while it shows, forgotten when it fades, and never in an arrow’s way', () => {
    const mount = document.createElement('div')
    document.body.appendChild(mount)
    const screens = createScreens(mount, undefined, undefined)
    createMissionPanel(mount, {})
    const loose = [...mount.querySelectorAll<HTMLElement>('[data-hud-loose]')]
    expect(loose.map((e) => e.dataset.missionMarker ?? 'toast')).toEqual(['toast', 'edge'])
    const [toast, edge] = loose
    place(toast, rect(500, 560, 780, 584))
    expect(looseBoxes(mount), 'nothing said yet').toEqual([])
    const say = view()
    screens.update({ ...say, tick: 5, events: [{ type: 'modPickup', entityId: 9, modId: 'cryo', byId: say.self!.id, weapon: 'fists', maxed: false }] })
    expect(looseBoxes(mount)).toEqual([{ left: 500, top: 560, right: 780, bottom: 584 }])
    expect(hudBoxes(mount)).toEqual([])
    toast.style.opacity = '0'
    place(edge, rect(20, 300, 110, 340))
    expect(looseBoxes(mount)).toEqual([{ left: 20, top: 300, right: 110, bottom: 340 }])
    mount.remove()
  })
})

describe('the health bar is part of the readouts, all of it', () => {
  // 667x375: the readouts wrap at 155 px so as not to run under the mission chip. The
  // bar they hang from does not, and the way out was flagged across the end of it.
  const BLOCK = rect(12, 10, 155.5, 64)
  const BAR = rect(12, 10, 174, 26)

  it('a mark that clears the words but not the bar gives way to it', () => {
    createHud(mount)
    const bar = mount.querySelector<HTMLElement>('#hp')!.parentElement!
    place(bar.parentElement!, BLOCK)
    place(bar, BAR)
    const flag = (x: number): Box => ({ left: x - 11, top: 8, right: x + 11, bottom: 26 })
    expect(underHud(flag(182), hudBoxes(mount), false)).toBe(true)
    // One that clears both is left alone.
    expect(underHud(flag(186), hudBoxes(mount), false)).toBe(false)
  })

  it('goes away with the readouts', () => {
    createHud(mount)
    const bar = mount.querySelector<HTMLElement>('#hp')!.parentElement!
    place(bar.parentElement!, rect(0, 0, 0, 0))
    place(bar, rect(0, 0, 0, 0))
    expect(hudBoxes(mount)).toEqual([])
  })
})
