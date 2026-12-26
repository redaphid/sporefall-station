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
  const at = stepAside(own, angle, W, H, HALF, taken, [...HUD, ME], was)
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
    const at = stepAside(own, 0, W, H, HALF, [other], round)
    expect(at).not.toBe(own)
    for (const b of [other, ...round]) expect(meets(boxAround(at, HALF), b)).toBe(false)
  })

  it('nowhere to go: stays put, and stays finite whatever it is given', () => {
    const own = { x: 100, y: 100 }
    expect(stepAside(own, 0, 200, 200, HALF, [box(0, 0, 200, 200)], [])).toBe(own)
    expect(stepAside(own, 0, 200, 200, HALF, [box(80, 80, 120, 120)], [box(0, 0, 200, 200)])).toBe(own)
    for (const [w, h, half] of [[0, 0, HALF], [40, 30, { w: 200, h: 200 }], [W, H, { w: 0, h: 0 }]] as const) {
      const p = stepAside(own, 1, w, h, half, [box(90, 90, 110, 110)], HUD)
      expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true)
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
    s.frame(view(10, { events: [ev] }))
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
