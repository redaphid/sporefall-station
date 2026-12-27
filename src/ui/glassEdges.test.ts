// @vitest-environment happy-dom
//
// The glass has a hole in it for the camera and a strip along the bottom for the
// thumb that swipes home. Whoever hangs something on this wall finds out where the
// pipes run first. happy-dom lays nothing out, so the boxes here are hand-set;
// e2e/notch.mjs measures every page in a real browser.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkStatus } from '../app/linkHealth'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { hudBoxes, markGlassEdges } from './hudRoom'
import { installLinkChip } from './linkChip'
import { arrowAnchor, boxAround, meets, type Box } from './locatorModel'
import { createMissionPanel } from './missionPanel'
import { createScreens } from './screens'

const [W, H] = [844, 390]
/** A camera at the left, round corners at the right, the bar below. */
const GLASS: Record<string, Box> = {
  top: { left: 0, top: 0, right: W, bottom: 0 },
  right: { left: W - 47, top: 0, right: W, bottom: H },
  bottom: { left: 0, top: H - 21, right: W, bottom: H },
  left: { left: 0, top: 0, right: 47, bottom: H },
}
const strips = Object.values(GLASS).filter((b) => b.bottom > b.top)

const place = (el: HTMLElement, b: () => Box): void => {
  el.getBoundingClientRect = () => ({ ...b(), width: b().right - b().left, height: b().bottom - b().top, x: b().left, y: b().top }) as DOMRect
}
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
const at = (el: HTMLElement): { x: number; y: number } => {
  const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(el.style.transform)
  if (!m) throw new Error(`stands nowhere: "${el.style.transform}"`)
  return { x: Number(m[1]), y: Number(m[2]) }
}

let mount: HTMLElement
beforeEach(() => {
  vi.useFakeTimers()
  document.body.innerHTML = ''
  mount = document.createElement('div')
  document.body.appendChild(mount)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const glassOn = (m: HTMLElement): void => {
  const found = [...m.querySelectorAll<HTMLElement>('[data-glass-edge]')]
  expect(found).toHaveLength(4)
  for (const el of found) place(el, () => GLASS[el.dataset.glassEdge!])
}

describe('what the phone keeps for itself', () => {
  it('four strips, each along its own edge; none to be seen or pressed', () => {
    markGlassEdges(mount)
    const seen = [...mount.children].map((el) => (el as HTMLElement).style)
    expect(seen.map((s) => [s.top, s.right, s.bottom, s.left].map((v) => (v ? 'held' : 'free')).join(' '))).toEqual([
      'held held free held',
      'held held held free',
      'free held held held',
      'held free held held',
    ])
    for (const s of seen) expect([s.position, s.visibility, s.pointerEvents]).toEqual(['absolute', 'hidden', 'none'])
  })

  it('a phone without any has none in the way', () => {
    markGlassEdges(mount)
    expect(hudBoxes(mount)).toEqual([])
  })

  it("a friend's arrow goes all the way round and touches none of it", () => {
    const screens = createScreens(mount, undefined, camera)
    const looking = (deg: number): Box => {
      const a = (deg * Math.PI) / 180
      const self = player(1, 100, 100)
      screens.update(view({ self, entities: [self, player(2, 100 + 60 * Math.cos(a), 100 + 60 * Math.sin(a))] }))
      const arrow = [...mount.querySelectorAll<HTMLElement>('div')].find((d) => d.childElementCount === 2 && /^P2 ·/.test(d.lastElementChild!.textContent))!
      Object.defineProperty(arrow, 'offsetWidth', { value: 56, configurable: true })
      Object.defineProperty(arrow, 'offsetHeight', { value: 34, configurable: true })
      screens.update(view({ tick: 2, self, entities: [self, player(2, 100 + 60.5 * Math.cos(a), 100 + 60.5 * Math.sin(a))] }))
      return boxAround(at(arrow), { w: 28, h: 17 })
    }
    const under = (): number[] => Array.from({ length: 72 }, (_, i) => i * 5).filter((deg) => strips.some((s) => meets(s, looking(deg))))
    expect(under().length, 'with nothing said about the glass it would').toBeGreaterThan(20)
    glassOn(mount)
    expect(under()).toEqual([])
  })

  it('hemmed in, it finds the room there is beside the camera, and not over the words', () => {
    // "You're down" on a friend's 844x390 phone, as measured there.
    const [vitals, thumbs]: Box[] = [
      { left: 59, top: 10, right: 221, bottom: 98 },
      { left: 659, top: 159, right: 777, bottom: 277 },
    ]
    const said: Box[] = [
      { left: 600, top: 10, right: 787, bottom: 44 }, // ping, menu, gear
      { left: 255, top: 34, right: 589, bottom: 57 }, // the goal
      { left: 297, top: 62, right: 547, bottom: 103 }, // "you're down"
      { left: 144, top: 109, right: 700, bottom: 129 }, // who can help
      { left: 132, top: 158, right: 236, bottom: 262 }, // how long
      { left: 252, top: 135, right: 592, bottom: 285 }, // the gun
      { left: 238, top: 291, right: 606, bottom: 333 }, // the buttons
    ]
    const page = [vitals, thumbs, ...said, ...strips]
    const half = { w: 22, h: 17 }
    const over = Array.from({ length: 120 }, (_, i) => i * 3).filter((deg) => {
      const at = boxAround(arrowAnchor((deg * Math.PI) / 180, W, H, half, page), half)
      return page.some((b) => meets(b, at))
    })
    expect(over).toEqual([])
  })

  it('the goal under the camera is pointed at from beside it', () => {
    createScreens(mount)
    const panel = createMissionPanel(mount, { cameraSource: camera })
    const shown = (role: 'target' | 'edge'): boolean => mount.querySelector<HTMLElement>(`[data-mission-marker="${role}"]`)!.style.display !== 'none'
    // In view, at the very left of it.
    const exit = view({ level: { w: 200, h: 200, exit: { x: 100 - 12.4, y: 100 } } as RenderView['level'] })
    panel.update(exit)
    expect([shown('target'), shown('edge')]).toEqual([true, false])
    glassOn(mount)
    panel.update({ ...exit, tick: 2 })
    expect([shown('target'), shown('edge')]).toEqual([false, true])
    expect(at(mount.querySelector('[data-mission-marker="edge"]')!).x).toBeGreaterThan(GLASS.left.right)
  })
})

const GOOD: LinkStatus = { session: 'live', health: 'good', rttMs: 48 }

describe("the ping and the boss's bar", () => {
  /** The bar from 252 to 592; the pill grows to the left from `right` with its words. */
  const table = (right: number, link = { now: GOOD }) => {
    const bar = document.createElement('div')
    bar.dataset.role = 'boss-bar'
    let up = false
    place(bar, () => (up ? { left: 252, top: 10, right: 592, bottom: 50 } : { left: 0, top: 0, right: 0, bottom: 0 }))
    mount.appendChild(bar)
    const stop = installLinkChip(mount, () => link.now)
    const chip = mount.querySelector<HTMLElement>('[data-role="link-chip"]')!
    const words = chip.lastElementChild as HTMLElement
    place(chip, () => ({ left: right - (words.style.display === 'none' ? 20 : 20 + 7 * words.textContent.length), top: 12, right, bottom: 33 }))
    return {
      stop,
      chip,
      read: () => (words.style.display === 'none' ? '' : words.textContent),
      boss: (is: boolean) => {
        up = is
        vi.advanceTimersByTime(250)
      },
    }
  }

  it('on a small phone the number makes way for him, and is back when he falls', () => {
    const t = table(630)
    expect(t.read()).toBe('48 ms')
    t.boss(true)
    expect(t.read()).toBe('')
    expect(t.chip.style.display).not.toBe('none') // the dot stays
    t.boss(false)
    expect(t.read()).toBe('48 ms')
  })

  it('it does not come and go while he stands there: the pill is judged with its words', () => {
    const t = table(630)
    for (let i = 0; i < 12; i++) {
      t.boss(true)
      expect(t.read(), `look ${i}`).toBe('')
    }
  })

  it('with room for both, both stay', () => {
    const t = table(750)
    t.boss(true)
    expect(t.read()).toBe('48 ms')
  })

  it('a line in trouble says so, boss or no boss', () => {
    const link = { now: GOOD }
    const t = table(630, link)
    t.boss(true)
    link.now = { ...GOOD, health: 'degraded' }
    t.boss(true)
    expect(t.read()).toBe('Weak connection')
    link.now = GOOD
    t.boss(true)
    expect(t.read()).toBe('')
  })

  it('taken down, it looks no more', () => {
    const t = table(630)
    t.stop()
    expect(mount.querySelector('[data-role="link-chip"]')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })
})
