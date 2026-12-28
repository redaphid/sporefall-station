// @vitest-environment happy-dom
//
// Four people and a door all want a word at once. Each gets a place of its own.
//
// happy-dom lays nothing out, so sizes are set by hand here; e2e/words-apart.mjs
// checks the same things in a real browser, with real letters.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { hudBoxes, stand, standsAt } from './hudRoom'
import { arrowAnchor, boxAround, meets, stepAside, type Box } from './locatorModel'
import { createMissionPanel } from './missionPanel'
import { createScreens } from './screens'

const HALF = { w: 30, h: 20 }
const [W, H] = [740, 360]
const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom })
/** What is up on a small phone, in a boss fight. */
const HUD = [box(12, 10, 172, 110), box(200, 10, 540, 104), box(640, 50, 730, 78), box(600, 150, 730, 270)]
const ME = box(W / 2 - 20, H / 2 - 44, W / 2 + 20, H / 2 + 16)
const EVERY_WAY = Array.from({ length: 360 }, (_, i) => ((i - 180) * Math.PI) / 180)
const place = (angle: number, taken: Box[], was?: { x: number; y: number }) => {
  const own = arrowAnchor(angle, W, H, HALF, HUD)
  const at = stepAside(own, angle, W, H, HALF, taken, [...HUD, ME], was)!
  return { own, at, box: boxAround(at, HALF) }
}

describe('stepAside', () => {
  it('leaves an arrow where it is when nobody is in its way', () => {
    for (const angle of EVERY_WAY) {
      const own = arrowAnchor(angle, W, H, HALF, HUD)
      expect(stepAside(own, angle, W, H, HALF, [], HUD)).toBe(own)
      expect(stepAside(own, angle, W, H, HALF, [box(W / 2 - 2, H / 2 - 2, W / 2 + 2, H / 2 + 2)], HUD)).toBe(own)
    }
  })

  it('whichever way they point, two arrows for one spot stand clear of each other, the HUD and the player', () => {
    for (const angle of EVERY_WAY)
      for (const apart of [-0.1, 0, 0.1]) {
        const first = place(angle, [])
        const second = place(angle + apart, [first.box])
        expect(meets(second.box, first.box), `${angle} ${apart}`).toBe(false)
        for (const b of [...HUD, ME]) if (!meets(boxAround(second.own, HALF), b)) expect(meets(second.box, b), `${angle} ${apart}`).toBe(false)
        expect(second.box.left >= 0 && second.box.top >= 0 && second.box.right <= W && second.box.bottom <= H).toBe(true)
      }
  })

  it('clear also once it is put down on a whole px, beside something that ends on a part of one', () => {
    // Left-handed on a small phone: the cards on the right, and little room between them
    // and the words up here. The arrow stood a hair on the "s" of HUNTED FLOORS.
    const up = [...HUD.slice(0, 1), box(200, 10, 540, 53), box(252.15, 86, 487.85, 105), box(603.4, 50, 730, 111), box(554.3, 112, 728, 178)]
    const half = { w: 26.5, h: 21 } // "🎯 128m"
    let stepped = 0
    for (const angle of EVERY_WAY) {
      const own = arrowAnchor(angle, W, H, half, up)
      const at = stepAside(own, angle, W, H, half, [ME, boxAround(own, half)], up)
      if (!at || at === own) continue
      stepped++
      const down = boxAround({ x: Math.round(at.x), y: Math.round(at.y) }, half)
      for (const b of up) expect(meets(down, b), String(angle)).toBe(false)
    }
    expect(stepped).toBeGreaterThan(300)
  })

  it('a whole squad in one far room, and the way out behind them: four arrows, four places', () => {
    for (const angle of EVERY_WAY) {
      // "LAUNCH BAY · 128m" is twice as wide as "P2 · 100m".
      const wide = { w: 61, h: 21 }
      const taken: Box[] = [boxAround(arrowAnchor(angle, W, H, wide, HUD), wide)]
      for (let i = 1; i < 4; i++) {
        const next = place(angle, taken).box
        for (const b of taken) expect(meets(next, b), `${angle}, arrow ${i}`).toBe(false)
        taken.push(next)
      }
    }
  })

  it('steps along the edge, not in toward the player', () => {
    const up = place(-Math.PI / 2, [place(-Math.PI / 2, []).box])
    expect(up.at.y).toBe(up.own.y)
    expect(Math.abs(up.at.x - up.own.x)).toBeGreaterThanOrEqual(2 * HALF.w)
    const left = place(Math.PI, [place(Math.PI, []).box])
    expect(left.at.x).toBeCloseTo(left.own.x)
    expect(Math.abs(left.at.y - left.own.y)).toBeGreaterThanOrEqual(2 * HALF.h)
  })

  it('friends abreast: a shaking bearing does not throw the arrow from side to side, and one crossing is one jump', () => {
    const goal = place(-Math.PI / 2, []).box
    const walk = (angles: number[]): number => {
      let was: { x: number; y: number } | undefined
      let jumps = 0
      let last: number | undefined
      for (const angle of angles) {
        const { own, at } = place(angle, [goal], was)
        was = at === own ? undefined : { x: at.x - own.x, y: at.y - own.y }
        if (last !== undefined && Math.abs(at.x - last) > 40) jumps++
        last = at.x
      }
      return jumps
    }
    const north = -Math.PI / 2
    expect(walk(Array.from({ length: 200 }, (_, i) => north + 0.03 * Math.sin(i * 2.1)))).toBe(0)
    expect(walk(Array.from({ length: 200 }, (_, i) => north - 0.8 + i * 0.008))).toBe(1)
  })

  it.each([
    ['beside it', [box(180, 0, 262, H), box(338, 0, 420, H), box(180, 0, 420, 170), box(180, 230, 420, H)]],
    ['above it', [box(0, 60, 262, 340), box(338, 60, W, 340), box(0, 60, W, 170), box(0, 230, W, 340)]],
  ])('every spot next to the other arrow is taken by the HUD: goes past it, %s', (_, round) => {
    const own = { x: 300, y: 200 }
    const other = boxAround(own, HALF)
    const at = stepAside(own, 0, W, H, HALF, [other], round)!
    expect(at).not.toBe(own)
    for (const b of [other, ...round]) expect(meets(boxAround(at, HALF), b)).toBe(false)
  })

  it('nowhere to go: no place at all rather than a taken one, and finite whatever it is given', () => {
    const own = { x: 100, y: 100 }
    expect(stepAside(own, 0, 200, 200, HALF, [box(0, 0, 200, 200)], [])).toBeUndefined()
    expect(stepAside(own, 0, 200, 200, HALF, [box(80, 80, 120, 120)], [box(0, 0, 200, 200)])).toBeUndefined()
    for (const [w, h, half] of [[0, 0, HALF], [40, 30, { w: 200, h: 200 }], [W, H, { w: 0, h: 0 }]] as const) {
      const p = stepAside(own, 1, w, h, half, [box(90, 90, 110, 110)], HUD)
      expect(!p || (Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true)
    }
  })
})

const player = (id: number, x: number, y: number): Entity => {
  const e = makeEntity('player', 'player', x, y)
  e.id = id
  e.health = { hp: 100, max: 100, iframes: 0 }
  e.playerCtl = { playerId: id - 1 } as Entity['playerCtl']
  return e
}
const BOSS_ID = 42
const boss = (): Entity => {
  const e = makeEntity('npc', 'boss', 102, 100)
  e.id = BOSS_ID
  e.health = { hp: 320, max: 320, iframes: 0 }
  return e
}
const reveal: SimEvent = { type: 'bossReveal', entityId: BOSS_ID, x: 102, y: 100, maxHp: 320 }
const doors: SimEvent = { type: 'doorsReleased', count: 4, x: 99, y: 100 }
const view = (tick: number, over: Partial<RenderView> = {}): RenderView => {
  const self = player(1, 100, 100)
  return {
    entities: [self, boss()],
    events: [],
    tick,
    runEpoch: 1,
    level: { w: 200, h: 200, exit: { x: 100, y: 20 } },
    floor: 1,
    missionText: 'Purge the Alpha',
    missionComplete: true,
    gameOver: false,
    self,
    ...over,
  } as unknown as RenderView
}

/** A stage with sizes: every arrow 60x40, the words as wide as they are long. */
const stage = (screenW = 1280, screenH = 720) => {
  const mount = document.createElement('div')
  document.body.appendChild(mount)
  const camera = () => ({ x: 100, y: 100, zoom: 1, screenW, screenH })
  const screens = createScreens(mount, undefined, camera)
  const panel = createMissionPanel(mount, { cameraSource: camera })
  const role = (name: string) => mount.querySelector<HTMLElement>(`[data-role="${name}"]`)!
  const lay = (el: HTMLElement, left: number, top: number, w: number, h: number): void => {
    for (const [k, value] of Object.entries({ offsetLeft: left, offsetTop: top, offsetWidth: w, offsetHeight: h })) Object.defineProperty(el, k, { value, configurable: true })
  }
  // Offsets are taken before the centring transform, so these are the centres.
  lay(role('banner'), 640, 252, 640, 70)
  lay(role('boss-card'), 640, 216, 300, 64)
  lay(role('toast'), 640, 560, 300, 24)
  const up = (name: string): string | undefined => (role(name).style.opacity === '1' ? role(name).textContent! : undefined)
  const mate = (n: number) => [...mount.querySelectorAll<HTMLElement>('div')].find((e) => e.childElementCount === 2 && e.lastElementChild!.textContent!.startsWith(`P${n} ·`))!
  return {
    mount,
    role,
    up,
    mate,
    goal: () => mount.querySelector<HTMLElement>('[data-mission-marker="edge"]')!,
    frame: (v: RenderView): void => {
      screens.update(v)
      panel.update(v)
    },
  }
}
const at = (el: HTMLElement): Box => {
  const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(el.style.transform)!
  return boxAround({ x: Number(m[1]), y: Number(m[2]) }, HALF)
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.useFakeTimers()
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(60)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the boss’s name and the news of the floor', () => {
  it('the doors open as the boss steps out: the name has the middle, the doors are told below', () => {
    const s = stage()
    s.frame(view(1, { events: [doors, reveal] }))
    expect(s.up('boss-card')).toContain('APEX PREDATOR')
    expect(s.up('banner')).toBeUndefined()
    expect(s.up('toast')).toContain('4 DOORS OPENED')
  })

  it('the boss steps out while the doors are still being told: the line moves down and is not lost', () => {
    const s = stage()
    s.frame(view(1, { events: [doors] }))
    expect(s.up('banner')).toContain('4 DOORS OPENED')
    expect(s.up('toast')).toBeUndefined()
    vi.advanceTimersByTime(900)
    s.frame(view(30, { events: [reveal] }))
    expect(s.up('boss-card')).toContain('APEX PREDATOR')
    expect(s.up('banner')).toBeUndefined()
    expect(s.up('toast')).toContain('4 DOORS OPENED')
    // The banner's own clock was stopped with it, and must not end anything later.
    vi.advanceTimersByTime(1500)
    expect(s.up('toast')).toContain('4 DOORS OPENED')
    vi.advanceTimersByTime(800)
    expect(s.up('toast')).toBeUndefined()
  })

  it('a line that has already faded is not told again', () => {
    const s = stage()
    s.frame(view(1, { events: [doors] }))
    vi.advanceTimersByTime(2300)
    s.frame(view(80, { events: [reveal] }))
    expect(s.up('toast')).toBeUndefined()
  })

  it('once the name has gone, news is told in the middle again', () => {
    const s = stage()
    s.frame(view(1, { events: [reveal] }))
    vi.advanceTimersByTime(2700)
    s.frame(view(90, { events: [{ type: 'lockdown' } as SimEvent] }))
    expect(s.up('banner')).toContain('LOCKDOWN')
    expect(s.up('toast')).toBeUndefined()
  })

  it('the floor strip waits out the introduction, and is back after it', () => {
    const s = stage()
    const modifier = { kind: 'brownout' } as unknown as RenderView['modifier']
    s.frame(view(1, { modifier }))
    expect(s.role('floor-modifier').style.display).toBe('block')
    s.frame(view(2, { modifier, events: [reveal] }))
    s.frame(view(3, { modifier }))
    expect(s.role('floor-modifier').style.display).toBe('none')
    vi.advanceTimersByTime(2700)
    s.frame(view(90, { modifier }))
    expect(s.role('floor-modifier').style.display).toBe('block')
  })

  it.each([
    ['killed at once', { type: 'stationAlert', doorsOpened: 0, hunters: 0 }, 'GET TO THE LAUNCH BAY'],
    ['job done at once', { type: 'missionComplete' }, 'MISSION COMPLETE'],
    ['left behind', { type: 'floorChange', floor: 2 }, 'FLOOR 2'],
  ] as [string, SimEvent, string][])('%s: his name makes way for what matters now', (_, ev, words) => {
    const s = stage()
    s.frame(view(1, { events: [reveal] }))
    s.frame(view(10, { events: [ev], floor: ev.type === 'floorChange' ? ev.floor : 1 }))
    expect(s.up('boss-card')).toBeUndefined()
    expect(s.up('banner')).toContain(words)
    expect(standsAt(s.mount, 'boss-card')).toBeUndefined()
  })
})

describe('the arrows', () => {
  const north = (x: number) => [player(1, 100, 100), player(2, x, 20)]

  it('a friend on the way to the exit: his arrow stands beside the exit’s, and both stay readable', () => {
    const s = stage()
    const [self, friend] = north(101)
    for (const tick of [1, 2]) s.frame(view(tick, { self, entities: [self, friend] }))
    expect(s.goal().textContent).toContain('LAUNCH BAY')
    expect(meets(at(s.mate(2)), at(s.goal()))).toBe(false)
    expect(s.mate(2).style.opacity).toBe('1')
    expect(s.goal().style.opacity).toBe('1')
  })

  it('a friend who sways across the way to the exit: their arrow crosses over once, and stays', () => {
    const s = stage()
    let tick = 0
    const side = (x: number): number => {
      const [self, friend] = north(x)
      for (let i = 0; i < 2; i++) s.frame(view(++tick, { self, entities: [self, friend] }))
      return Math.sign((at(s.mate(2)).left + at(s.mate(2)).right) / 2 - 640)
    }
    const from = side(97)
    let x = 97
    while (x < 120 && side(x) === from) x += 0.25
    expect(x, 'it does cross over').toBeLessThan(120)
    for (let i = 0; i < 60; i++) expect(side(x + 0.5 * Math.sin(i * 2.1))).toBe(-from)
  })

  it('the exit comes into view: the friend’s arrow goes back to its own place', () => {
    const s = stage()
    const [self, friend] = north(100)
    for (const tick of [1, 2]) s.frame(view(tick, { self, entities: [self, friend] }))
    expect(at(s.mate(2)).left).not.toBe(640 - HALF.w)
    const near = { w: 200, h: 200, exit: { x: 103, y: 100 } } as unknown as RenderView['level']
    for (const tick of [3, 4]) s.frame(view(tick, { self, entities: [self, friend], level: near }))
    expect(at(s.mate(2)).left).toBeCloseTo(640 - HALF.w)
  })

  it('a crowd on a very small screen: they fill up round the player, never over them', () => {
    const s = stage(260, 240)
    const self = player(1, 100, 100)
    const crowd = [2, 3, 4, 5, 6, 7].map((id) => player(id, 100, 20))
    for (const tick of [1, 2]) s.frame(view(tick, { self, entities: [self, ...crowd] }))
    // Tight, so the feet and head only: what must stay in sight.
    const me = box(130 - 18, 120 - 40, 130 + 18, 120 + 12)
    for (const { id } of crowd) expect(meets(at(s.mate(id)), me), `P${id}`).toBe(false)
  })

  it('a friend out of sight and still choosing: the arrow says so, unless they have worse to say', () => {
    const s = stage()
    const self = player(1, 100, 100)
    const friend = player(2, 20, 100)
    const says = (): string => {
      for (const tick of [1, 2]) s.frame(view(tick, { self, entities: [self, friend] }))
      return [...s.mount.querySelectorAll<HTMLElement>('div')].find((e) => e.childElementCount === 2 && e.lastElementChild!.textContent!.startsWith('P2'))!.lastElementChild!.textContent!
    }
    expect(says()).toBe('P2 · 80m')
    friend.playerCtl!.draft = { offer: ['frost'], cursor: 0, until: 600, held: 0 }
    expect(says()).toBe('P2 CHOOSING · 80m')
    friend.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    expect(says()).toBe('P2 DOWN · 80m')
    delete friend.playerCtl!.downed
    delete friend.playerCtl!.draft
    expect(says()).toBe('P2 · 80m')
  })

  it('an arrow steps out of the way of the words over somebody who is choosing, and back', () => {
    const s = stage()
    const [self, friend] = [player(1, 100, 100), player(2, 20, 100)]
    const frames = (): Box => {
      for (const tick of [1, 2]) s.frame(view(tick, { self, entities: [self, friend] }))
      return at(s.mate(2))
    }
    const own = frames()
    stand(s.mount, 'choosing', own)
    expect(meets(frames(), own)).toBe(false)
    expect(s.mate(2).style.opacity).toBe('1')
    stand(s.mount, 'choosing')
    expect(frames()).toEqual(own)
  })

  it('friends who are down keep the place that points straight at them', () => {
    const s = stage()
    const self = player(1, 100, 100)
    const [well, down] = [player(2, 20, 100), player(3, 20, 100)]
    down.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    for (const tick of [1, 2]) s.frame(view(tick, { self, entities: [self, well, down] }))
    const root = [...s.mount.querySelectorAll<HTMLElement>('div')].find((e) => e.childElementCount === 2 && e.lastElementChild!.textContent!.startsWith('P3 DOWN'))!
    expect((at(root).top + at(root).bottom) / 2).toBeCloseTo(360)
    expect(meets(at(root), at(s.mate(2)))).toBe(false)
  })

  it('under an announcement an arrow gives way, and is back when the words have gone', () => {
    const s = stage()
    // The exit and a friend are straight up, where the big words come.
    const [self, friend] = north(100)
    const all = { self, entities: [self, friend] }
    // The camera's edge is 28 px down, so the words have to be up there too.
    Object.defineProperty(s.role('banner'), 'offsetTop', { value: 40, configurable: true })
    for (const tick of [1, 2]) s.frame(view(tick, all))
    s.frame(view(3, { ...all, events: [{ type: 'lockdown' } as SimEvent] }))
    s.frame(view(4, all))
    expect([s.goal().style.opacity, s.mate(2).style.opacity]).toEqual(['0', '0'])
    vi.advanceTimersByTime(2300)
    s.frame(view(80, all))
    expect([s.goal().style.opacity, s.mate(2).style.opacity]).toEqual(['1', '1'])
  })

  describe('the goal in view, where a friend’s arrow would stand', () => {
    const TOP = 100 - 10.2
    /** The way out `x` tiles along the upper edge, and the friend straight up. */
    const under = (s: ReturnType<typeof stage>, x: number, tick: number, over: Partial<RenderView> = {}): Box => {
      const [self, friend] = north(100)
      const level = { w: 200, h: 200, exit: { x: 99.5 + x, y: TOP } } as unknown as RenderView['level']
      for (const n of [0, 1]) s.frame(view(tick + n, { self, entities: [self, friend], level, ...over }))
      return standsAt(s.mount, 'mark')!
    }
    const mark = (s: ReturnType<typeof stage>): HTMLElement => s.mount.querySelector<HTMLElement>('[data-mission-marker="target"]')!

    it('it has its mark, and the arrow stands beside that: both can be read', () => {
      const s = stage()
      const own = at((under(s, 15, 1), s.mate(2)))
      const told = under(s, 0, 3)
      expect(meets(own, told), 'it would have stood right there').toBe(true)
      expect([mark(s).style.display, mark(s).style.opacity, s.mate(2).style.opacity]).toEqual(['block', '1', '1'])
      expect(meets(at(s.mate(2)), told)).toBe(false)
      // The least it can: beside it, still at the edge.
      expect(at(s.mate(2)).top).toBe(own.top)
      expect(Math.abs(at(s.mate(2)).left - own.left)).toBeLessThan(80)
    })

    it('it wanders by: never on the arrow, one change of sides, and the arrow goes home', () => {
      const s = stage()
      const home = at((under(s, 15, 1), s.mate(2)))
      let [sides, was] = [0, 0]
      for (let n = 0; n <= 80; n++) {
        const told = under(s, -4 + n / 10, 10 + 2 * n)
        const arrow = at(s.mate(2))
        expect(meets(arrow, told), `${n}`).toBe(false)
        const side = Math.sign(Math.round(arrow.left - home.left))
        if (side && was && side !== was) sides++
        was = side || was
      }
      expect(sides).toBe(1)
      expect(at(s.mate(2))).toEqual(home)
    })

    it('its mark waits for the words over it: the place is kept, and the arrow does not hop', () => {
      const s = stage()
      const told = under(s, 0, 1)
      const beside = at(s.mate(2))
      stand(s.mount, 'banner', box(told.left, told.top, told.right, told.top + 4))
      expect(under(s, 0, 3)).toEqual(told)
      expect(mark(s).style.opacity).toBe('0')
      expect(at(s.mate(2))).toEqual(beside)
    })

    it('out of view, behind the readouts, or nobody to look: no mark, and nothing to go round', () => {
      const s = stage()
      under(s, 0, 1)
      expect(under(s, 40, 3)).toBeUndefined()
      expect(mark(s).style.display).toBe('none')
      expect(under(s, 0, 5)).toBeDefined()
      expect(under(s, 0, 7, { missionComplete: false })).toBeUndefined()
      const el = document.createElement('div')
      el.dataset.hudBox = ''
      s.mount.appendChild(el)
      vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ left: 400, top: 0, right: 900, bottom: 60, x: 400, y: 0, width: 500, height: 60 } as DOMRect)
      expect(under(s, 0, 9)).toBeUndefined()
      expect(standsAt(s.mount, 'goal'), 'its arrow does it').toBeDefined()
      expect(meets(at(s.mate(2)), standsAt(s.mount, 'goal')!)).toBe(false)
    })
  })

  it('announcements elsewhere do not touch them, and they never count as HUD', () => {
    const s = stage()
    const [self, friend] = north(100)
    const all = { self, entities: [self, friend] }
    s.frame(view(1, { ...all, events: [{ type: 'lockdown' } as SimEvent] }))
    s.frame(view(2, all))
    expect([s.goal().style.opacity, s.mate(2).style.opacity]).toEqual(['1', '1'])
    expect(hudBoxes(s.mount)).toEqual([])
  })

  it('two games on one page keep their own places', () => {
    const [a, b] = [stage(), stage()]
    a.frame(view(1, { events: [{ type: 'lockdown' } as SimEvent] }))
    expect(standsAt(a.mount, 'banner')).toBeDefined()
    expect(standsAt(b.mount, 'banner')).toBeUndefined()
  })
})

/** The smallest phone, WALK and SHOOT still up: what e2e/words-apart.mjs measures there. */
describe('four people, one way, and a very small phone', () => {
  const [SW, SH] = [568, 320]
  const THUMBS = [box(28, 196, 138, 306), box(312, 196, 422, 306)]
  const REST = [box(12, 10, 174, 95), box(174, 34, 394, 57), box(482, 10, 558, 44), box(430, 110, 548, 228)]
  // Tight: the head and feet of a figure in the middle.
  const FIGURE = box(SW / 2 - 18, SH / 2 - 40, SW / 2 + 18, SH / 2 + 12)
  const WIDE = { w: 62, h: 18 }

  const phone = (boxes: readonly Box[]) => {
    const s = stage(SW, SH)
    const hud = boxes.map((b) => {
      const el = document.createElement('div')
      el.dataset.hudBox = ''
      s.mount.appendChild(el)
      vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ ...b, x: b.left, y: b.top, width: b.right - b.left, height: b.bottom - b.top } as DOMRect)
      for (const [k, value] of Object.entries({ offsetLeft: b.left, offsetTop: b.top, offsetWidth: b.right - b.left, offsetHeight: b.bottom - b.top })) Object.defineProperty(el, k, { value, configurable: true })
      return el
    })
    Object.defineProperty(s.goal(), 'offsetWidth', { value: 2 * WIDE.w, configurable: true })
    Object.defineProperty(s.goal(), 'offsetHeight', { value: 2 * WIDE.h, configurable: true })
    let tick = 0
    /** Everybody `far` away at `deg`, the exit behind them. */
    const look = (deg: number, crew = 3): void => {
      const to = (off: number, far: number) => ({ x: 100 + Math.cos((deg * Math.PI) / 180 + off) * far, y: 100 + Math.sin((deg * Math.PI) / 180 + off) * far })
      const self = player(1, 100, 100)
      const mates = Array.from({ length: crew }, (_, i) => to([0, 0.04, -0.04][i % 3]!, 60)).map(({ x, y }, i) => player(i + 2, x, y))
      const level = { w: 200, h: 200, exit: to(0, 90) } as unknown as RenderView['level']
      for (let i = 0; i < 2; i++) s.frame(view(++tick, { self, entities: [self, ...mates], level }))
    }
    const goalBox = (): Box => {
      const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(s.goal().style.transform)!
      return boxAround({ x: Number(m[1]), y: Number(m[2]) }, WIDE)
    }
    /** Every arrow that can be seen, by whose it is. */
    const seen = (crew = 3): [string, Box][] => [
      ...(s.goal().style.display !== 'none' && s.goal().style.opacity === '1' ? [['goal', goalBox()] as [string, Box]] : []),
      ...Array.from({ length: crew }, (_, i) => i + 2)
        .filter((n) => s.mate(n).style.opacity === '1')
        .map((n) => [`P${n}`, at(s.mate(n))] as [string, Box]),
    ]
    return { ...s, hud, look, seen, goalBox }
  }
  const EVERY_TEN = Array.from({ length: 36 }, (_, i) => i * 10 - 180)

  it('whichever way they went, no arrow stands on you, and none on another', () => {
    const s = phone([...REST, ...THUMBS])
    for (const deg of EVERY_TEN) {
      s.look(deg)
      const arrows = s.seen()
      for (const [who, b] of arrows) expect(meets(b, FIGURE), `${who} on the player, ${deg}°`).toBe(false)
      arrows.forEach(([a, one], i) => arrows.slice(i + 1).forEach(([b, other]) => expect(meets(one, other), `${a} on ${b}, ${deg}°`).toBe(false)))
    }
  })

  it('the goal is never the one left out', () => {
    const s = phone([...REST, ...THUMBS])
    for (const deg of EVERY_TEN) {
      s.look(deg)
      expect(s.seen().map(([who]) => who), `${deg}°`).toContain('goal')
    }
  })

  it('the goal straight down, between the thumbs: beside your feet, still pointing down', () => {
    const s = phone([...REST, ...THUMBS])
    s.look(90, 0)
    expect(meets(s.goalBox(), FIGURE)).toBe(false)
    const turned = parseFloat((s.goal().firstElementChild as HTMLElement).style.transform.slice('rotate('.length))
    expect(turned).toBeCloseTo(Math.PI / 2, 1)
    // Beside you, not at the far end of the screen.
    expect(Math.abs((s.goalBox().left + s.goalBox().right) / 2 - SW / 2)).toBeLessThan(120)
  })

  it('walking past the point where the other foot is nearer: the goal crosses over once, and not back for a small step', () => {
    // As much room to the left of you as to the right.
    const s = phone([box(SW / 2 - 160, 196, SW / 2 - 50, 306), box(SW / 2 + 50, 196, SW / 2 + 160, 306)])
    const side = (deg: number): number => {
      s.look(deg, 0)
      expect(meets(s.goalBox(), FIGURE), `${deg}°`).toBe(false)
      return Math.sign((s.goalBox().left + s.goalBox().right) / 2 - SW / 2)
    }
    const from = side(130)
    let over = 130
    while (over > 50 && side(over) === from) over -= 0.25
    expect(over, 'it does cross over').toBeGreaterThan(50)
    for (let i = 0; i < 60; i++) expect(side(over + 1.5 * Math.sin(i * 2.1))).toBe(-from)
  })

  it('the hints have gone: the goal is back in its own place at the edge', () => {
    const s = phone([...REST, ...THUMBS])
    s.look(90, 0)
    for (const el of s.hud.slice(-2)) el.remove()
    s.look(90, 0)
    expect(Math.abs((s.goalBox().left + s.goalBox().right) / 2 - SW / 2)).toBeLessThan(5)
    expect(s.goalBox().bottom).toBeGreaterThan(SH - 30)
  })

  it('more friends than there is room for: the last of them wait, and are back when there is some', () => {
    const wall = [box(0, 0, SW, 100), box(0, 210, SW, SH), box(0, 100, 150, 210), box(420, 100, SW, 210)]
    const s = phone(wall)
    s.look(0, 6)
    const shown = s.seen(6)
    expect(shown.length).toBeLessThan(7)
    expect(shown.length).toBeGreaterThan(1)
    for (const [who, b] of shown) expect(meets(b, FIGURE), who).toBe(false)
    for (const el of s.hud) el.remove()
    s.look(0, 6)
    expect(s.seen(6)).toHaveLength(7)
    s.mount.append(...s.hud)
    s.look(0, 6)
    expect(s.seen(6)).toHaveLength(shown.length)
  })

  it('a friend with too much to say for the room there is does not cost the next friend their place', () => {
    const s = phone([box(0, 0, SW, 100), box(0, 210, SW, SH)])
    const [self, long, short] = [player(1, 100, 100), player(2, 160, 100), player(3, 160, 100)]
    const level = { w: 200, h: 200, exit: { x: 20, y: 100 } } as unknown as RenderView['level']
    s.frame(view(1, { self, entities: [self, short], level }))
    s.frame(view(2, { self, entities: [self, short], level }))
    const alone = at(s.mate(3))
    s.frame(view(3, { self, entities: [self, long, short], level }))
    Object.defineProperty(s.mate(2), 'offsetWidth', { value: 480, configurable: true })
    long.pos.x = long.prevPos.x = 161
    s.frame(view(4, { self, entities: [self, long, short], level }))
    expect(s.mate(2).style.opacity).toBe('0')
    expect(s.mate(3).style.opacity).toBe('1')
    expect(at(s.mate(3))).toEqual(alone)
  })

  it.each([
    ['their own', {}],
    ['the friend they watch, once they are dead for good', { watching: { slot: 2, pos: { x: 100, y: 100 }, prevPos: { x: 100, y: 100 } } }],
  ] as [string, Partial<RenderView>][])('a friend straight down, and no way past the buttons: their arrow keeps off the shoes too, %s', (_, seat) => {
    const s = phone([box(0, 190, SW, SH)])
    const self = seat.watching ? player(1, 40, 40) : player(1, 100, 100)
    self.dead = !!seat.watching
    const level = { w: 200, h: 200, exit: { x: 100, y: 20 } } as unknown as RenderView['level']
    for (const tick of [1, 2]) s.frame(view(tick, { self, entities: [self, player(2, 100, 160)], level, ...seat }))
    expect(s.mate(2).style.opacity).toBe('1')
    expect(meets(at(s.mate(2)), FIGURE)).toBe(false)
    expect((at(s.mate(2)).top + at(s.mate(2)).bottom) / 2, 'beside them, not somewhere else').toBeGreaterThan(SH / 2)
  })

  it('no room anywhere, not even for the goal: nothing is drawn on you, and nobody keeps clear of an arrow that is not there', () => {
    const s = phone([box(0, 0, SW, 120), box(0, 200, SW, SH), box(0, 0, 205, SH), box(363, 0, SW, SH)])
    s.look(90)
    expect(s.seen()).toEqual([])
    expect(standsAt(s.mount, 'goal')).toBeUndefined()
    for (const el of s.hud) el.remove()
    s.look(90)
    expect(s.seen()).toHaveLength(4)
  })
})
