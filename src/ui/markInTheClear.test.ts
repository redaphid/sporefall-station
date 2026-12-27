// @vitest-environment happy-dom
//
// The canister was in plain sight the whole time, behind "2 revives left".
//
// A goal in view wears its mark, unless that would print it over the readouts: then
// the arrow points at it from beside them. happy-dom lays nothing out, so the boxes
// here are set by hand, as measured on a real 568x320 phone.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { hudBoxes, markHudBox, NEWS, stand, standsAt } from './hudRoom'
import { arrowAnchor, boxAround, meets, underHud, type Box } from './locatorModel'
import { createMissionPanel } from './missionPanel'

const [W, H] = [568, 320]
const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom })
const CORNER = box(12, 10, 108, 164)
const CHIP = box(118, 34, 450, 57)
const PAUSE = box(482, 10, 558, 44)
const BUTTONS = box(430, 110, 548, 228)
const HOTBAR = box(240, 283, 328, 308)
const HUD = [CORNER, CHIP, PAUSE, BUTTONS, HOTBAR]
const CARET = { w: 11, h: 9 }
const EDGE = { w: 28, h: 21 }
/** A mark's foot stands this far over what it marks. */
const LIFT = 18
/** And it bobs up and down by this much, so it takes that much more room. */
const BOB = 4
const caretAt = (x: number, y: number): Box => boxAround({ x, y: y - LIFT - CARET.h - BOB / 2 }, { w: CARET.w, h: CARET.h + BOB / 2 })

describe('underHud', () => {
  it('touching is not under, one pixel in is', () => {
    expect(underHud(box(109, 50, 117, 60), [CORNER], false)).toBe(false)
    expect(underHud(box(108, 50, 130, 68), [CORNER], false)).toBe(false)
    expect(underHud(box(107, 50, 129, 68), [CORNER], false)).toBe(true)
    expect(underHud(box(0, 0, 20, 20), [], false)).toBe(false)
  })

  it('once under it stays so until it is well out, so a mark on the brink does not blink', () => {
    const at = (left: number): Box => box(left, 50, left + 22, 68)
    let was = false
    let turns = 0
    for (let i = 0; i < 400; i++) {
      const now = underHud(at(108 + 4 * Math.sin(i * 1.7)), [CORNER], was)
      if (now !== was) turns++
      was = now
    }
    expect(turns).toBe(1)
    // The same on all four sides.
    const inner = box(200, 100, 300, 140)
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const out = (by: number): Box => {
        const [cx, cy] = [250 + dx * (50 + 11 + by), 120 + dy * (20 + 9 + by)]
        return box(cx - 11, cy - 9, cx + 11, cy + 9)
      }
      expect([1, 9, 11].map((by) => underHud(out(by), [inner], true)), `${dx},${dy}`).toEqual([true, true, false])
      expect(underHud(out(1), [inner], false)).toBe(false)
    }
  })
})

describe('an arrow that starts at something in view', () => {
  it('wherever that is under the HUD, stands clear of it, between it and the middle, on the line to it', () => {
    let tried = 0
    for (let x = 28; x <= W - 28; x += 7)
      for (let y = 28; y <= H - 28; y += 7) {
        if (!underHud(caretAt(x, y), HUD, false)) continue
        tried++
        const [dx, dy] = [x - W / 2, y - H / 2]
        const at = arrowAnchor(Math.atan2(dy, dx), W, H, EDGE, HUD, { x, y })
        const [ax, ay] = [at.x - W / 2, at.y - H / 2]
        const why = `goal at ${x},${y}, arrow at ${at.x},${at.y}`
        for (const b of HUD) expect(meets(boxAround(at, EDGE), b), why).toBe(false)
        expect(ax * dy - ay * dx, why).toBeCloseTo(0, 5)
        expect(ax * dx + ay * dy, why).toBeGreaterThan(0)
        // Never past what it points at: it would point away from it.
        expect(Math.hypot(ax, ay), why).toBeLessThanOrEqual(Math.hypot(dx, dy) + 1e-9)
      }
    expect(tried).toBeGreaterThan(300)
  })

  it('told no starting point it stands where it always did', () => {
    for (let deg = -180; deg < 180; deg += 5) {
      const rad = (deg * Math.PI) / 180
      expect(arrowAnchor(rad, W, H, EDGE, HUD, undefined)).toEqual(arrowAnchor(rad, W, H, EDGE, HUD))
    }
    expect(arrowAnchor(0, W, H, EDGE, []), 'eight px from the end of the glass').toEqual({ x: W - EDGE.w - 8, y: H / 2 })
  })
})

const GOAL = 7
const player = (): Entity => {
  const e = makeEntity('player', 'player', 100, 100)
  e.id = 1
  e.health = { hp: 100, max: 100, iframes: 0 }
  e.playerCtl = { playerId: 0 } as Entity['playerCtl']
  return e
}

describe('the goal on the screen', () => {
  let mount: HTMLElement
  let wide: number
  beforeEach(() => {
    document.body.innerHTML = ''
    mount = document.createElement('div')
    document.body.appendChild(mount)
    wide = CARET.w * 2
    const size = (edge: number, caret: () => number) =>
      function (this: HTMLElement): number {
        return this.dataset.missionMarker === 'edge' ? edge : this.dataset.missionMarker === 'target' ? caret() : 0
      }
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(size(EDGE.w * 2, () => wide))
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(size(EDGE.h * 2, () => CARET.h * 2))
  })
  afterEach(() => void vi.restoreAllMocks())

  const rig = (boxes = HUD) => {
    const panel = createMissionPanel(mount, { cameraSource: () => ({ x: 100, y: 100, zoom: 1, screenW: W, screenH: H }) })
    const huds = boxes.map((b) => {
      const el = document.createElement('div')
      markHudBox(el)
      el.getBoundingClientRect = () => ({ ...b, width: b.right - b.left, height: b.bottom - b.top, x: b.left, y: b.top }) as DOMRect
      mount.appendChild(el)
      return el
    })
    const mark = (name: 'target' | 'edge'): HTMLElement => mount.querySelector<HTMLElement>(`[data-mission-marker="${name}"]`)!
    let tick = 0
    /** The goal at `x`,`y` on the screen. */
    const show = (x: number, y: number, over: Partial<RenderView> = {}): void => {
      const self = player()
      const goal = makeEntity('pickup', 'canister', 100 + (x - W / 2) / 32, 100 + (y - H / 2) / 32)
      goal.id = GOAL
      panel.update({
        entities: [self, goal],
        events: [],
        tick: ++tick,
        runEpoch: 1,
        level: { w: 200, h: 200, exit: { x: 20, y: 20 } },
        floor: 1,
        missionText: 'Extract the canister',
        missionTargetId: GOAL,
        missionComplete: false,
        gameOver: false,
        self,
        ...over,
      } as unknown as RenderView)
    }
    const up = (): string[] => (['target', 'edge'] as const).filter((n) => mark(n).style.display !== 'none')
    const arrow = (): { x: number; y: number; turned: number } => {
      const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(mark('edge').style.transform)!
      const r = /rotate\((-?[\d.e-]+)rad\)/.exec(mark('edge').querySelector<HTMLElement>('[data-edge-arrow]')!.style.transform)!
      return { x: Number(m[1]), y: Number(m[2]), turned: Number(r[1]) }
    }
    return { huds, mark, show, up, arrow }
  }

  it('in the open it wears its mark, and no arrow', () => {
    const s = rig()
    s.show(300, 200)
    expect(s.up()).toEqual(['target'])
    expect([s.mark('target').style.left, s.mark('target').style.top]).toEqual(['300px', '182px'])
    expect(standsAt(mount, 'goal')).toBeUndefined()
  })

  it.each([
    ['the player’s corner', 90, 90],
    ['the mission chip', 300, 70],
    ['the buttons', 480, 200],
    ['the hotbar', 284, 310 - 28],
  ])('behind %s: one arrow beside it, turned to the goal, with how far it is', (_, x, y) => {
    const s = rig(y > 270 ? [box(240, 240, 328, 265)] : HUD)
    s.show(x, y)
    expect(s.up()).toEqual(['edge'])
    const { x: ax, y: ay, turned } = s.arrow()
    for (const b of hudBoxes(mount)) expect(meets(boxAround({ x: ax, y: ay }, EDGE), b)).toBe(false)
    // Whole pixels, so not to the last digit.
    expect(Math.atan2(y - ay, x - ax)).toBeCloseTo(turned, 0)
    expect(s.mark('edge').textContent).toContain(`${Math.round(Math.hypot(x - W / 2, y - H / 2) / 32)}m`)
    // The others' arrows are told, and keep off it.
    const told = standsAt(mount, 'goal')!
    expect([(told.left + told.right) / 2, (told.top + told.bottom) / 2].map(Math.round)).toEqual([ax, ay])
  })

  it('all over the screen: always one mark, never two, never over the HUD', () => {
    const s = rig()
    for (let x = 4; x < W; x += 20)
      for (let y = 4; y < H; y += 20) {
        s.show(x, y)
        const up = s.up()
        expect(up, `${x},${y}`).toHaveLength(1)
        const at = up[0] === 'edge' ? boxAround(s.arrow(), EDGE) : caretAt(x, y)
        // The arrow stands on whole pixels, and half a one is not print over print.
        const ink = { left: at.left + 0.5, top: at.top + 0.5, right: at.right - 0.5, bottom: at.bottom - 0.5 }
        for (const b of HUD) expect(meets(ink, b), `${up[0]} for ${x},${y}`).toBe(false)
      }
  })

  it('comes down from behind the chip pixel by pixel: never over it, and no arrow sooner than it must', () => {
    const lowest = (from: number, to: number, step: number, x = 300): number[] => {
      const s = rig([CHIP])
      const out: number[] = []
      for (let y = from; y !== to; y += step) {
        s.show(x, y)
        if (s.up()[0] === 'target') out.push(y)
        else expect(s.up()).toEqual(['edge'])
      }
      mount.replaceChildren()
      return out
    }
    // Going up it gives way as its top edge meets the chip's lower one.
    const first = CHIP.bottom + LIFT + 2 * CARET.h + BOB
    expect(Math.min(...lowest(160, 60, -1))).toBe(first)
    // Coming down it waits until it is ten clear.
    expect(Math.min(...lowest(70, 160, 1))).toBe(first + 10)
  })

  it('walks out from behind: the mark comes back once it is clear, and only then', () => {
    const s = rig()
    s.show(100, 110)
    expect(s.up()).toEqual(['edge'])
    s.show(124, 110) // out, but only just
    expect(s.up()).toEqual(['edge'])
    s.show(130, 110)
    expect(s.up()).toEqual(['target'])
    s.show(124, 110)
    expect(s.up()).toEqual(['target'])
  })

  it('off the screen and back into the open: what it was behind before is forgotten', () => {
    const s = rig()
    s.show(100, 110)
    s.show(-400, 110)
    s.show(124, 110)
    expect(s.up()).toEqual(['target'])
  })

  it('a clock makes the mark wider: that counts too', () => {
    const s = rig()
    s.show(130, 110)
    expect(s.up()).toEqual(['target'])
    wide = 60
    s.show(130, 110, { bloom: { secondsLeft: 9 } } as Partial<RenderView>)
    expect(s.up()).toEqual(['edge'])
    expect(s.mark('edge').textContent).toContain('9s')
  })

  it('an announcement over it: the mark gives way, and comes back when it has been read', () => {
    const s = rig([])
    const seen = (x: number, y: number, over?: Partial<RenderView>): boolean => {
      s.show(x, y, over)
      expect(s.up(), 'and no arrow takes its place').toEqual(['target'])
      return s.mark('target').style.opacity !== '0'
    }
    expect(seen(300, 150)).toBe(true)
    for (const who of NEWS) {
      stand(mount, who, box(100, 110, 460, 135))
      expect(seen(300, 150), who).toBe(false)
      expect(seen(500, 150), `${who}, beside it`).toBe(true)
      expect(seen(300, 220), `${who}, below it`).toBe(true)
      // Its foot stands over what it marks, so it is the mark that counts and not the goal.
      expect(seen(300, 125), `${who}, a goal behind the words with its mark above them`).toBe(true)
      expect(seen(300, 150)).toBe(false)
      stand(mount, who)
      expect(seen(300, 150), `${who} is gone`).toBe(true)
    }
  })

  it('the bob counts: at the top of it the mark touches the words from below', () => {
    const s = rig([])
    stand(mount, 'banner', box(100, 100, 460, 120))
    const first = 120 + LIFT + 2 * CARET.h + BOB
    s.show(300, first)
    expect(s.mark('target').style.opacity).toBe('1')
    s.show(300, first - 1)
    expect(s.mark('target').style.opacity).toBe('0')
  })

  it('a wide one, with the clock on it, gives way as a whole', () => {
    const s = rig([])
    stand(mount, 'toast', box(330, 100, 460, 160))
    s.show(300, 150)
    expect(s.mark('target').style.opacity).toBe('1')
    wide = 70
    s.show(300, 150, { bloom: { secondsLeft: 9 } } as Partial<RenderView>)
    expect(s.mark('target').style.opacity).toBe('0')
  })

  it('a readout comes up over it while nobody moves, and goes again', () => {
    const s = rig([])
    s.show(300, 80)
    expect(s.up()).toEqual(['target'])
    const el = document.createElement('div')
    markHudBox(el)
    el.getBoundingClientRect = () => ({ left: 200, top: 40, right: 400, bottom: 66, width: 200, height: 26, x: 200, y: 40 }) as DOMRect
    mount.appendChild(el)
    s.show(300, 80)
    expect(s.up()).toEqual(['edge'])
    el.remove()
    s.show(300, 80)
    expect(s.up()).toEqual(['target'])
  })

  it('you are down, or there is no goal: no mark of either kind', () => {
    const s = rig()
    s.show(100, 90)
    s.show(100, 90, { gameOver: true })
    expect(s.up()).toEqual([])
    s.show(100, 90, { missionTargetId: undefined })
    expect(s.up()).toEqual([])
  })

  it('the room it takes to bob is the room it bobs in', () => {
    rig()
    const css = [...document.head.querySelectorAll('style')].map((s) => s.textContent).join('')
    const bob = /@keyframes sporefall-target-bob\{(.*?\})\}/.exec(css)![1]
    const ups = [...bob.matchAll(/translateY\((-?\d+)(?:px)?\)/g)].map((m) => Number(m[1]))
    expect(ups).toHaveLength(3)
    expect([Math.min(...ups), Math.max(...ups)]).toEqual([-BOB, 0])
  })

  it('for a steady picture it stands, in the very place it bobs from, and so does the ring round it', () => {
    rig()
    const css = [...document.head.querySelectorAll('style')].map((s) => s.textContent).join('')
    const marks = [...mount.querySelectorAll<HTMLElement>('[data-mission-marker]')]
    const moving = marks.filter((m) => m.style.animation || m.style.cssText.includes('animation'))
    expect(moving.map((m) => m.dataset.missionMarker)).toEqual(['target', 'ring'])
    // A sheet loses to a style of the element's own unless it insists.
    expect(css).toContain('[data-steady] [data-mission-marker]{animation:none!important}')
    const rest = /@keyframes sporefall-target-bob\{0%\{(transform:translate\(-50%,-100%\)) translateY\(0\)/.exec(css)![1]
    expect(css).toContain(`[data-steady] [data-mission-marker=target]{${rest}}`)
  })

  it('measures its own size only when it says something new', () => {
    const s = rig()
    let looked = 0
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      if (this.dataset.missionMarker === 'target') looked++
      return CARET.h * 2
    })
    for (let i = 0; i < 50; i++) s.show(300 + (i % 5), 200)
    expect(looked).toBe(1)
  })
})
