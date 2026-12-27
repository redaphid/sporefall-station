// @vitest-environment happy-dom
//
// The station has bad news, and one of the crew is standing where it would be read.
//
// happy-dom lays nothing out, so the sums the browser would do are done here on the
// very same style; e2e/words-apart.mjs checks them with real letters.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { NEWS_BOTTOM, NEWS_LINE, NEWS_SIZE, NEWS_WIDTH } from './bigNews'
import { hudBoxes, standsAt } from './hudRoom'
import { pickScale, stageSize } from './orientation'
import { createScreens } from './screens'

/** What a length in CSS comes to, on a glass of `w` by `h`. `whole` is what a percentage
 * is of, `scale` how much larger than it is laid out the page is drawn. */
const px = (css: string, on: { w: number; h: number; whole: number; em?: number; scale?: number }): number => {
  const sum = css
    .replace(/var\(--sf-scale, 1\)/g, String(on.scale ?? 1))
    .replace(/calc/g, '')
    .replace(/(-?[\d.]+)(px|vmin|em|%)/g, (_, n: string, unit: string) =>
      String(Number(n) * { px: 1, vmin: Math.min(on.w, on.h) / 100, em: on.em ?? NaN, '%': on.whole / 100 }[unit as 'px']),
    )
  if (!/^[\d\s.+\-*/(),maxinclp]*$/.test(sum)) throw new Error(`cannot work out ${css}`)
  return new Function('min', 'max', 'clamp', `return ${sum}`)(Math.min, Math.max, (lo: number, v: number, hi: number) => Math.min(hi, Math.max(lo, v))) as number
}
/** Widest news there is, in letter sizes: "STATION ALERT — GET TO THE LAUNCH BAY". */
const LONGEST = 22.3
/** From the middle of the screen to the top of a player's hair. */
const HAIR = 43
/** Lower edges at the top of the screen: the mission chip, and the floor strip under it. */
const [CHIP, STRIP] = [57, 82]
const BOSS_DROP = 24

/** Where the news stands on a `w`x`h` stage, `text` letter sizes long. */
const news = (w: number, h: number, text = LONGEST) => {
  const size = px(NEWS_SIZE, { w, h, whole: NaN })
  const room = px(NEWS_WIDTH, { w, h, whole: w })
  const lines = Math.ceil((text * size) / room)
  const bottom = h - px(NEWS_BOTTOM, { w, h, whole: h, em: size })
  return { size, room, lines, bottom, top: bottom - lines * size * NEWS_LINE, wide: Math.min(room, text * size) }
}
/** Every phone from the smallest to a big one, on its side, and some it will never meet. */
const PHONES = [320, 340, 360, 375, 384, 390, 393, 412, 430, 440].flatMap((h) => [1.6, 16 / 9, 2.05, 2.17, 2.4].map((r) => [Math.round(h * r), h] as const))

describe('where the big news stands', () => {
  it.each(PHONES)('%i x %i: over the head, never on it, and at most two lines', (w, h) => {
    const n = news(w, h)
    expect(n.bottom).toBeLessThanOrEqual(h / 2 - HAIR)
    expect(n.lines).toBeLessThanOrEqual(2)
    // Close over the head, not up among the readouts.
    expect(h / 2 - n.bottom).toBeLessThan(HAIR + 25)
  })

  it.each(PHONES)('%i x %i: clear of the mission chip, even with a boss’s bar above it', (w, h) => {
    expect(news(w, h).top).toBeGreaterThan(CHIP + (h > 340 ? BOSS_DROP : 0))
  })

  it.each([[568, 320], [667, 375], [740, 360], [844, 390], [852, 393], [915, 412]])('%i x %i: under the floor strip too, not through it', (w, h) => {
    expect(news(w, h).top).toBeGreaterThanOrEqual(STRIP)
  })

  it('the smallest phone gets the whole of it on one line, between the corner and the buttons', () => {
    const n = news(568, 320)
    expect(n.lines).toBe(1)
    expect((568 - n.wide) / 2).toBeGreaterThan(108) // the player's corner ends there
    expect(n.bottom).toBeLessThanOrEqual(112) // and the round buttons begin at 110
    expect(n.size).toBeGreaterThanOrEqual(15)
  })

  it('a turned phone reads the same: its stage is as wide as the window is high', () => {
    // vmin does not care which way up it is, and a percentage is of the stage.
    expect(px(NEWS_SIZE, { w: 360, h: 740, whole: NaN })).toBe(px(NEWS_SIZE, { w: 740, h: 360, whole: NaN }))
    expect(px(NEWS_WIDTH, { w: 360, h: 740, whole: 740 })).toBe(news(740, 360).room)
  })

  it('a desk and a television have the room: one line, full size, about a third of the way down', () => {
    // Laid out for the smallest big page, and drawn larger from there.
    for (const [w, h] of [[960, 540], [1280, 720], [1366, 768], [1920, 1080], [3840, 2160]] as const) {
      const scale = pickScale({ vw: w, vh: h, coarsePrimary: false })
      const stage = stageSize(w, h, 0, scale)
      const glass = { w, h, scale }
      const size = px(NEWS_SIZE, { ...glass, whole: NaN })
      const bottom = stage.h - px(NEWS_BOTTOM, { ...glass, whole: stage.h, em: size })
      const lines = Math.ceil((LONGEST * size) / px(NEWS_WIDTH, { ...glass, whole: stage.w }))
      expect([w, size, lines]).toEqual([w, 28, 1])
      expect((bottom - size) / stage.h).toBeGreaterThan(0.28)
      expect(bottom / stage.h).toBeLessThan(0.42)
    }
  })

  it('never wider than the screen it is on, however small', () => {
    for (const [w, h] of [[240, 160], [320, 200], [480, 270]] as const) expect(news(w, h).room).toBeLessThanOrEqual(w - 24)
  })
})

const view = (tick: number, over: Partial<RenderView> = {}): RenderView => {
  const self = makeEntity('player', 'player', 100, 100) as Entity
  self.id = 1
  self.health = { hp: 100, max: 100, iframes: 0 }
  self.playerCtl = { playerId: 0 } as Entity['playerCtl']
  return {
    entities: [self],
    events: [],
    tick,
    runEpoch: 1,
    level: { w: 200, h: 200, exit: { x: 100, y: 20 } },
    floor: 3,
    missionText: 'Hold on',
    missionComplete: false,
    gameOver: false,
    self,
    modifier: { kind: 'brownout' },
    ...over,
  } as unknown as RenderView
}
const lockdown = { type: 'lockdown' } as SimEvent

/** The smallest phone. `drop` is how far a boss's bar has pushed the strip down. */
const stage = () => {
  const mount = document.createElement('div')
  document.body.appendChild(mount)
  const screens = createScreens(mount, undefined, () => ({ x: 100, y: 100, zoom: 1, screenW: 568, screenH: 320 }))
  const role = (name: string) => mount.querySelector<HTMLElement>(`[data-role="${name}"]`)!
  const lay = (el: HTMLElement, box: { left: number; top: () => number; w: number; h: () => number }): { reads: number } => {
    const count = { reads: 0 }
    const put = (k: string, get: () => number): void => void Object.defineProperty(el, k, { get, configurable: true })
    put('offsetLeft', () => box.left)
    put('offsetTop', () => (count.reads++, box.top()))
    put('offsetWidth', () => box.w)
    put('offsetHeight', box.h)
    return count
  }
  let strip = 62
  let high = 20
  lay(role('banner'), { left: 284, top: () => 94, w: 340, h: () => 18 })
  const looked = lay(role('floor-modifier'), { left: 284, top: () => strip, w: 180, h: () => high })
  return {
    mount,
    looked,
    frame: (v: RenderView) => screens.update(v),
    push: (drop: number) => {
      strip = 62 + drop
      mount.style.setProperty('--sf-boss-drop', `${drop}px`)
    },
    taller: (h: number) => void (high = h),
    strip: () => role('floor-modifier').style.opacity,
    says: () => (role('banner').style.opacity === '1' ? role('banner').textContent : undefined),
  }
}

describe('the floor strip and the big news', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('it stands where it ends: arrows are told the box above its lower edge', () => {
    const s = stage()
    s.frame(view(1, { events: [lockdown] }))
    expect(standsAt(s.mount, 'banner')).toEqual({ left: 114, right: 454, top: 94, bottom: 112 })
  })

  it('room for both: the strip stays up', () => {
    const s = stage()
    s.frame(view(1))
    s.frame(view(2, { events: [lockdown] }))
    s.frame(view(3))
    expect([s.says(), s.strip()]).toEqual(['LOCKDOWN — THE LAUNCH BAY IS SEALED', '1'])
  })

  it('a boss’s bar has pushed the strip into its way: it steps aside, and is back once that is said', () => {
    const s = stage()
    s.push(BOSS_DROP)
    s.frame(view(1))
    expect(s.strip()).toBe('1')
    s.frame(view(2, { events: [lockdown] }))
    expect(s.strip()).toBe('0')
    // Out of sight only: whoever keeps clear of it still does, so no arrow hops into its place and out again.
    expect(s.mount.querySelector<HTMLElement>('[data-role="floor-modifier"]')!.style.display).toBe('block')
    vi.advanceTimersByTime(2300)
    s.frame(view(70))
    expect([s.says(), s.strip()]).toEqual([undefined, '1'])
  })

  it('the bar goes while the news is still up: the strip moves back up and shows', () => {
    const s = stage()
    s.push(BOSS_DROP)
    s.frame(view(1, { events: [lockdown] }))
    expect(s.strip()).toBe('0')
    s.push(0)
    s.frame(view(2))
    expect([s.says(), s.strip()]).toEqual(['LOCKDOWN — THE LAUNCH BAY IS SEALED', '1'])
  })

  it('the strip has more to say, on two lines, and now reaches the news: it steps aside', () => {
    const s = stage()
    s.frame(view(1, { events: [lockdown] }))
    expect(s.strip()).toBe('1')
    s.taller(34)
    s.frame(view(2, { modifier: { kind: 'hunted', nextPackTick: 300 } as unknown as RenderView['modifier'] }))
    expect(s.strip()).toBe('0')
  })

  it('looks once for each thing said, not on every frame', () => {
    const s = stage()
    s.frame(view(1, { events: [lockdown] }))
    const once = s.looked.reads
    for (let tick = 2; tick < 60; tick++) s.frame(view(tick))
    expect(s.looked.reads).toBe(once)
    s.frame(view(60, { events: [{ type: 'lockdownLifted' } as SimEvent] }))
    expect(s.looked.reads).toBeGreaterThan(once)
  })

  it('no strip on this floor: nothing to step aside, and nothing breaks', () => {
    const s = stage()
    s.push(BOSS_DROP)
    s.frame(view(1, { modifier: undefined, events: [lockdown] }))
    expect(s.says()).toBeDefined()
    expect(hudBoxes(s.mount)).toEqual([])
    expect(s.looked.reads).toBe(0)
  })
})
