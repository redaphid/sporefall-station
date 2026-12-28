// @vitest-environment happy-dom
//
// The off-screen arrows against the real HUD elements. happy-dom lays nothing
// out, so the boxes here are hand-set rects; e2e/hud-room.mjs checks the same
// elements in a real browser.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { createHud } from './hud'
import { createTouch } from '../input/touch'
import { hudBoxes, looseBoxes, markHudBox, markVeiled, shortStage } from './hudRoom'
import { boxAround, meets, underHud, type Box } from './locatorModel'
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
    place(mount.querySelector<HTMLElement>('#kit')!.parentElement!, HUD)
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
    place(mount.querySelector<HTMLElement>('#kit')!.parentElement!, rect(12, 10, 270, 180))
    screens.update(both)
    const p = anchor(root)
    expect(p.x - 30 > 270 || p.y - 21 > 180).toBe(true)
  })
})

// 568x320 is the smallest phone we measure (e2e/hud-room.mjs). Knocked down there, the
// buttons, the loadout and the greyed-out HUD between them leave an arrow nowhere to be.
describe('knocked down, with a friend still walking the deck', () => {
  const PANE = { left: 0, top: 0, right: W, bottom: H }
  /** The words of the run-over screen, clean across the middle of the stage. */
  const WORDS = { left: 0, top: 260, right: W, bottom: 460 }
  const HALF = { w: 30, h: 21 }
  const add = (b: Box, veiled = false): HTMLElement => {
    const el = document.createElement('div')
    markHudBox(el)
    if (veiled) markVeiled(el)
    place(el, rect(b.left, b.top, b.right, b.bottom))
    mount.appendChild(el)
    return el
  }
  const down = (): Entity => {
    const self = player(1, 100, 100)
    self.playerCtl = { ...self.playerCtl!, downed: { bleedTicks: 900, reviveProgress: 0 } }
    return self
  }
  /** The arrow to a friend 60 tiles off at `angle`, as the box it covers. */
  const arrowAt = (screens: ReturnType<typeof createScreens>, angle: number, self = down()): Box => {
    const friend = player(2, 100 + Math.cos(angle) * 60, 100 + Math.sin(angle) * 60)
    // Twice: the arrows are set before the screen they make room for comes up.
    for (let frame = 0; frame < 2; frame++) screens.update(view({ self, entities: [self, friend] }))
    const root = [...mount.querySelectorAll<HTMLElement>('div')].find((e) => e.childElementCount === 2 && /^P2 · \d+m$/.test(e.lastElementChild!.textContent!))!
    return boxAround(anchor(root), HALF)
  }
  const ROUND = Array.from({ length: 32 }, (_, i) => (i * Math.PI) / 16)
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(HALF.w * 2)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(HALF.h * 2)
  })

  it('with every inch taken, the arrow lies on what is greyed out, never on a word that counts', () => {
    const screens = createScreens(mount, undefined, camera)
    add(PANE, true)
    add(WORDS)
    for (const angle of ROUND) expect(meets(arrowAt(screens, angle), WORDS), `${angle} rad`).toBe(false)
  })

  it('with room to spare, it keeps off the greyed-out things as well', () => {
    const screens = createScreens(mount, undefined, camera)
    const old = { left: 12, top: 10, right: 270, bottom: 200 }
    add(old, true)
    add(WORDS)
    for (const angle of ROUND) {
      const box = arrowAt(screens, angle)
      expect(meets(box, old) || meets(box, WORDS), `${angle} rad`).toBe(false)
    }
  })

  it('back on your feet, the HUD is in its way again', () => {
    const screens = createScreens(mount, undefined, camera)
    const left = { left: 0, top: 0, right: 300, bottom: H }
    add(left, true)
    const words = add(WORDS)
    arrowAt(screens, Math.PI)
    words.remove()
    expect(meets(arrowAt(screens, Math.PI, player(1, 100, 100)), left)).toBe(false)
  })

  it('on your feet nothing is greyed out: hemmed in, the arrow stays where it always did', () => {
    const screens = createScreens(mount, undefined, camera)
    const panes = [add(PANE), add({ left: 900, top: 0, right: W, bottom: H })]
    const plain = ROUND.map((angle) => arrowAt(screens, angle, player(1, 100, 100)))
    panes.forEach(markVeiled)
    expect(ROUND.map((angle) => arrowAt(screens, angle, player(1, 100, 100)))).toEqual(plain)
  })

  it('the stage says when that screen is up, and stops saying it', () => {
    const screens = createScreens(mount, undefined, camera)
    expect(mount.hasAttribute('data-run-over')).toBe(false)
    screens.update(view({ self: down() }))
    expect(mount.hasAttribute('data-run-over')).toBe(true)
    screens.update(view())
    expect(mount.hasAttribute('data-run-over')).toBe(false)
  })

  it('the vitals, the lamps and the thumb buttons are greyed out; the words and the menu buttons are not', () => {
    createHud(mount)
    createScreens(mount, undefined, camera)
    createTouch(mount)
    const veiled = (el: Element | null | undefined): boolean => !!el!.closest('[data-hud-veiled]')
    expect(veiled(mount.querySelector('#hp'))).toBe(true)
    expect(veiled(mount.querySelector('[data-role="alarm"]'))).toBe(true)
    const thumbs = mount.querySelectorAll('[data-hud-box="touch-actions"]')
    expect(thumbs.length).toBeGreaterThan(0)
    for (const el of thumbs) expect(veiled(el)).toBe(true)
    for (const id of ['#headline', '#stats', '#btnRow']) expect(veiled(mount.querySelector(id)), id).toBe(false)
    expect(veiled(mount.querySelector('[data-role="floor-modifier"]'))).toBe(false)
  })
})

describe('a short stage', () => {
  it.each([
    [568, 320, true],
    [320, 568, true], // held upright: the stage is turned, and as short
    [740, 359, true],
    [740, 360, false],
    [360, 740, false],
    [1280, 720, false],
  ])('%i x %i: %s', (w, h, short) => {
    vi.stubGlobal('innerWidth', w)
    vi.stubGlobal('innerHeight', h)
    try {
      expect(shortStage()).toBe(short)
    } finally {
      vi.unstubAllGlobals()
    }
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
    place(mount.querySelector<HTMLElement>('#kit')!.parentElement!, BLOCK)
    place(bar, BAR)
    const flag = (x: number): Box => ({ left: x - 11, top: 8, right: x + 11, bottom: 26 })
    expect(underHud(flag(182), hudBoxes(mount), false)).toBe(true)
    // One that clears both is left alone.
    expect(underHud(flag(186), hudBoxes(mount), false)).toBe(false)
  })

  it('goes away with the readouts', () => {
    createHud(mount)
    const bar = mount.querySelector<HTMLElement>('#hp')!.parentElement!
    place(mount.querySelector<HTMLElement>('#kit')!.parentElement!, rect(0, 0, 0, 0))
    place(bar, rect(0, 0, 0, 0))
    expect(hudBoxes(mount)).toEqual([])
  })
})
