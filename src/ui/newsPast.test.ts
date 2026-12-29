// @vitest-environment happy-dom
//
// "GET TO THE LAUNCH BAY", in letters as tall as Bram, and Bram behind them, asking the
// sofa where they had gone.
//
// happy-dom lays nothing out: here a page of paper does. e2e/news-past-the-sofa.mjs looks
// at the same thing in a real browser.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { pastThem } from './bigNews'
import { markHudBox, standsAt } from './hudRoom'
import { bossBody, meets, ownBody, type Box } from './locatorModel'
import { createScreens } from './screens'

const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom })
const down = (b: Box, by: number): Box => ({ ...b, top: b.top + by, bottom: b.bottom + by })
/** Somebody whose middle is here. */
const at = (x: number, y: number): Box => box(x - 20, y - 44, x + 20, y + 16)

describe('past them', () => {
  const words = box(170, 188, 790, 222)
  const H = 540

  it('nobody there: it stays, whatever else it lies on', () => {
    expect(pastThem(words, [], [box(0, 0, 960, 540)], H)).toBe(0)
    expect(pastThem(words, [at(100, 200), at(480, 300)], [], H)).toBe(0)
  })

  it('the shortest way, up before down', () => {
    expect(pastThem(words, [at(480, 230)], [], H)).toBe(186 - 6 - 222)
    expect(pastThem(words, [at(480, 190)], [], H)).toBe(206 + 6 - 188)
    // 60 high, the words 34, and both ways as far.
    expect(pastThem(words, [box(460, 175, 500, 235)], [], H)).toBe(175 - 6 - 222)
  })

  it('from one to the next: past both, and not onto the other', () => {
    const [a, b] = [at(400, 230), at(560, 175)]
    const by = pastThem(words, [a, b], [], H)
    expect([a, b].some((p) => meets(p, down(words, by)))).toBe(false)
    expect(by).toBe(246 + 6 - 188) // over both it is farther
  })

  it('not onto a readout, nor off the glass: then the other way', () => {
    const p = at(480, 230)
    expect(pastThem(words, [p], [box(0, 0, 230, 150)], H)).toBe(246 + 6 - 188)
    expect(pastThem(box(170, 10, 790, 44), [at(480, 40)], [], H)).toBe(56 + 6 - 10)
    expect(pastThem(box(170, 500, 790, 534), [at(480, 530)], [], H)).toBe(486 - 6 - 534)
  })

  it('no room anywhere: it is said all the same, where it always was', () => {
    expect(pastThem(words, [at(480, 210)], [box(0, 0, 960, 540)], H)).toBe(0)
    expect(pastThem(words, [at(480, 210)], [], 120)).toBe(0)
  })

  it('people wherever there is room: where the fewest of them are behind it', () => {
    const up = box(0, 0, 960, 130)
    const low = box(0, 400, 960, 540)
    // Two abreast where it always stands, and more of them above and below.
    const crew = [at(300, 215), at(600, 215), at(450, 165), at(450, 275), at(700, 340), at(300, 370)]
    const by = pastThem(words, crew, [up, low], H)
    const over = (d: number): number => crew.filter((p) => meets(p, down(words, d))).length
    const best = Math.min(...Array.from({ length: 540 }, (_, y) => y - 188).filter((d) => ![up, low].some((b) => meets(b, down(words, d)))).map(over))
    expect([over(0), over(by)]).toEqual([2, best])
    expect(best).toBe(1)
  })

  it('a second line comes where the first one was, if that is still a good place', () => {
    const crew = [at(480, 230)]
    expect(pastThem(words, crew, [], H, 64)).toBe(64)
    expect(pastThem(words, crew, [], H, -100)).toBe(-100)
    // Somebody walked in there, or a health bar came up: it looks again, from there.
    expect(pastThem(words, [...crew, at(480, 280)], [], H, 64)).toBe(296 + 6 - 188)
    expect(pastThem(words, crew, [box(0, 240, 960, 300)], H, 64)).toBe(186 - 6 - 222)
    expect(pastThem(words, crew, [], H, 400)).toBe(186 - 6 - 222)
  })

  it('wherever four of them stand, never on one of them, and never off the glass', () => {
    let seed = 7
    const roll = (n: number): number => ((seed = (seed * 48271) % 2147483647), seed % n)
    let moved = 0
    for (let i = 0; i < 2000; i++) {
      const crew = Array.from({ length: 1 + roll(4) }, () => at(roll(960), roll(540)))
      const hud = [box(16, 13, 230, 98), box(316, 34, 643, 57), box(780, 450, 950, 530)]
      const by = pastThem(words, crew, hud, H)
      const now = down(words, by)
      expect([...crew, ...(by ? hud : [])].filter((b) => meets(b, now)), JSON.stringify(crew)).toEqual([])
      expect(now.top >= 0 && now.bottom <= H).toBe(true)
      if (by) moved++
    }
    expect(moved).toBeGreaterThan(300)
  })
})

describe('on the screen', () => {
  const [W, H] = [960, 540]
  const [LETTER, LINE, TOAST_LOW] = [16, 34, 150]
  /** Where the style sheet puts the news on this glass: 65% up, less .6 of a letter. */
  const NEWS_AT = 206
  let mount: HTMLElement
  let screens: ReturnType<typeof createScreens>
  let tick: number
  let cam: { x: number; y: number }

  const el = (role: string): HTMLElement => mount.querySelector<HTMLElement>(`[data-role=${role}]`)!
  const lay = (role: string, bottom: () => number): void => {
    const wide = (): number => el(role).textContent!.length * LETTER
    Object.defineProperties(el(role), {
      offsetWidth: { get: wide },
      offsetHeight: { get: () => LINE },
      offsetLeft: { get: () => W / 2 },
      offsetTop: { get: () => bottom() - LINE },
    })
  }
  const num = (role: string, name: string): number => parseFloat(el(role).style.getPropertyValue(name) || '0')
  const player = (slot: number, x: number, y: number, over: Partial<Entity> = {}): Entity => {
    const e = makeEntity('player', 'player', x, y) as Entity
    Object.assign(e, { id: slot + 1, health: { hp: 100, max: 100, iframes: 0 }, playerCtl: { playerId: slot } })
    return Object.assign(e, over)
  }
  const show = (crew: Entity[], events: unknown[] = [], over: Partial<RenderView> = {}): void =>
    screens.update({
      entities: crew, events: events as SimEvent[], tick: ++tick, runEpoch: 1, level: { w: 200, h: 200, exit: { x: 100, y: 20 } },
      floor: 3, missionText: 'Hold on', missionComplete: false, gameOver: false, self: crew[0],
      ...(crew.length > 1 && { sofa: crew.slice(1).flatMap((e) => e.playerCtl?.playerId ?? []) }), ...over,
    } as unknown as RenderView)
  const ALERT = { type: 'stationAlert', doorsOpened: 9, hunters: 3 }
  const FOUND = { type: 'modPickup', byId: 1, modId: 'frost', stacks: 5, maxed: true }
  const bodies = (crew: Entity[]): Box[] => crew.map((e) => ownBody(e.pos, { ...cam, zoom: 1, screenW: W, screenH: H, levelW: 200, levelH: 200 }))
  const hides = (role: string, crew: Entity[]): boolean => bodies(crew).some((b) => meets(b, standsAt(mount, role)!))

  /** Health and a hand of cards, high on the left. */
  const plate = (): void => {
    const el = mount.appendChild(document.createElement('div'))
    markHudBox(el)
    el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 330, bottom: 165, width: 330, height: 165, x: 0, y: 0 }) as DOMRect
  }

  beforeEach(() => {
    vi.useFakeTimers()
    tick = 0
    cam = { x: 100, y: 100 }
    document.body.innerHTML = ''
    mount = document.body.appendChild(document.createElement('div'))
    Object.defineProperties(mount, { offsetWidth: { get: () => W }, offsetHeight: { get: () => H } })
    screens = createScreens(mount, undefined, () => ({ ...cam, zoom: 1, screenW: W, screenH: H }))
    lay('banner', () => NEWS_AT + num('banner', '--sf-news-down'))
    lay('toast', () => H - TOAST_LOW - num('toast', '--sf-toast-up'))
  })
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('player one a little above the middle: the news goes past them', () => {
    const crew = [player(0, 98, 97.5), player(1, 102, 102.5)]
    show(crew, [ALERT])
    expect(num('banner', '--sf-news-down')).not.toBe(0)
    expect(hides('banner', crew)).toBe(false)
  })

  it('player two counts as much as the one the screen belongs to', () => {
    const crew = [player(0, 102, 102.5), player(1, 98, 97.5)]
    show(crew, [ALERT])
    expect(hides('banner', crew)).toBe(false)
  })

  it('one alone in the middle: it stands where it always did', () => {
    show([player(0, 100, 100)], [ALERT])
    expect(num('banner', '--sf-news-down')).toBe(0)
  })

  it('one alone where the deck ends, and the camera has stopped', () => {
    cam = { x: 100, y: 3 }
    const me = [player(0, 100, 3)]
    show(me, [ALERT])
    expect(num('banner', '--sf-news-down')).not.toBe(0)
    expect(hides('banner', me)).toBe(false)
  })

  it('it stands still once it is up, and the next one looks again', () => {
    const crew = [player(0, 98, 97.5), player(1, 102, 102.5)]
    show(crew, [ALERT])
    const first = num('banner', '--sf-news-down')
    crew[0].pos.y = 99.9
    show(crew)
    expect(num('banner', '--sf-news-down')).toBe(first)
    vi.advanceTimersByTime(3000)
    show(crew, [ALERT])
    expect(num('banner', '--sf-news-down')).toBe(0)
  })

  it('somebody dead for good, or with a phone of their own, is in nobody’s way', () => {
    const there = (over: Partial<Entity>, view: Partial<RenderView> = {}): number => {
      vi.advanceTimersByTime(3000)
      show([player(0, 100, 100), player(1, 98, 97.5, over)], [ALERT], view)
      return num('banner', '--sf-news-down')
    }
    expect(there({})).not.toBe(0)
    expect(there({ dead: true })).toBe(0)
    expect(there({}, { sofa: undefined })).toBe(0)
  })

  it('two pieces of news in one second: the second takes the place of the first, and does not jump', () => {
    const crew = [player(0, 98, 97.5), player(1, 102, 102.5)]
    show(crew, [{ type: 'lockdown' }])
    const first = num('banner', '--sf-news-down')
    crew[0].pos.y = 96
    show(crew, [ALERT])
    expect(num('banner', '--sf-news-down')).not.toBe(0)
    expect(el('banner').textContent).toBe('STATION ALERT — GET TO THE LAUNCH BAY')
    expect(num('banner', '--sf-news-down')).toBe(first)
    // Unless they have gone there meanwhile.
    crew[0].pos.y = standsAt(mount, 'banner')!.top / 32 + 100 - H / 64
    show(crew, [ALERT])
    expect(hides('banner', crew)).toBe(false)
  })

  it('a message at the foot goes past them too, and neither lies on the other', () => {
    const crew = [player(0, 99, 95.5), player(1, 101, 103.6)]
    show(crew, [ALERT])
    show(crew, [FOUND])
    expect(el('toast').style.opacity).toBe('1')
    expect(hides('toast', crew)).toBe(false)
    expect(meets(standsAt(mount, 'toast')!, standsAt(mount, 'banner')!)).toBe(false)
  })

  it('a health bar in the way up sends it down', () => {
    const crew = [player(0, 98, 98.5), player(1, 102, 106)]
    show(crew, [ALERT])
    expect(num('banner', '--sf-news-down')).toBeLessThan(0)
    vi.advanceTimersByTime(3000)
    plate()
    show(crew, [ALERT])
    expect(num('banner', '--sf-news-down')).toBeGreaterThan(0)
    expect(hides('banner', crew)).toBe(false)
  })

  it.each([[ALERT, FOUND], [FOUND, ALERT]])('three of them in a column, and two things to say: whoever comes second goes round the first', (one, two) => {
    plate()
    // The last of them stands beside the message, but under the news.
    const crew = [player(0, 98, 98.5), player(1, 98, 100.44), player(2, 91.6, 102.38)]
    show(crew, [one])
    show(crew, [two])
    expect([el('banner'), el('toast')].map((e) => e.style.opacity)).toEqual(['1', '1'])
    expect([hides('banner', crew), hides('toast', crew)]).toEqual([false, false])
    expect(meets(standsAt(mount, 'toast')!, standsAt(mount, 'banner')!)).toBe(false)
  })

  // "P3 joined the run", it said, and lay on the ring that would have said which one is P3.
  describe('a line about a friend, who has a phone of their own', () => {
    const alone = { sofa: undefined }
    const tell = (text: string, crew: Entity[]): number => {
      show(crew, [], { ...alone, crewNews: { n: tick + 1, text } })
      expect(el('banner').textContent).toBe(text)
      return num('banner', '--sf-news-down')
    }
    const [me, high] = [player(0, 100, 100), { x: 98, y: 97.5 }]
    const friend = (slot: number, x = high.x, y = high.y, over: Partial<Entity> = {}): Entity => player(slot, x, y, over)

    it('goes past them', () => {
      const crew = [me, friend(2)]
      expect(tell('P3 joined the run', crew)).not.toBe(0)
      expect(hides('banner', crew)).toBe(false)
    })

    it('and past nobody it is not about', () => {
      expect(tell('P3 joined the run', [me, friend(1), friend(2, 90, 104)])).toBe(0)
    })

    it('past both, if it names two', () => {
      const crew = [me, friend(1, 97, 97.5), friend(2, 102, 96)]
      expect(tell('P2 and P3 joined the run', crew)).not.toBe(0)
      expect(hides('banner', crew)).toBe(false)
    })

    it('where the deck ends and the camera has stopped: past you and past them, who stand side by side', () => {
      cam = { x: 100, y: 3 }
      // The way over your head is the shorter one, and they stand in it.
      const crew = [player(0, 100, 3), friend(2, 97.5, 1.6)]
      expect(tell('P3 joined the run', crew)).toBeGreaterThan(0)
      expect(hides('banner', crew)).toBe(false)
    })

    it('who has the keycard is a line about somebody too', () => {
      const crew = [me, friend(1)]
      show(crew, [], alone)
      show(crew, [{ type: 'pickup', byId: 2, itemId: 'keycard.cryo', qty: 1 }], alone)
      expect(el('banner').textContent).toMatch(/^P2 has the/)
      expect(hides('banner', crew)).toBe(false)
    })

    it('nobody to be seen: it stands where it always did', () => {
      expect(tell('P3 left the run', [me])).toBe(0)
      vi.advanceTimersByTime(6000)
      expect(tell('P3 is back', [me, friend(2, high.x, high.y, { dead: true })])).toBe(0)
      vi.advanceTimersByTime(6000)
      expect(tell('3 friends are back', [me, friend(2)])).toBe(0)
    })

    it('P12 is not P1, nor P2', () => {
      expect(tell('P12 joined the run', [me, friend(1), friend(0)])).toBe(0)
    })
  })

  // Odile said it to Bram as well: "Who?" It was written across him.
  describe('the boss comes in, and his name over the picture', () => {
    const NAME_AT = 162 // 30% down, and that is its middle
    const TALL = 62
    const REVEAL = { type: 'bossReveal', entityId: 9 }
    const boss = (x: number, y: number): Entity => Object.assign(makeEntity('npc', 'boss', x, y) as Entity, { id: 9, health: { hp: 700, max: 700, iframes: 0 } })
    const glass = () => ({ ...cam, zoom: 1, screenW: W, screenH: H, levelW: 200, levelH: 200 })
    const name = (): Box => standsAt(mount, 'boss-card')!
    const went = (): number => num('boss-card', '--sf-news-down')
    const enter = (crew: Entity[], him: Entity, more: unknown[] = []): void => show([...crew, him], [REVEAL, ...more])
    const clear = (crew: Entity[], him: Entity): void => {
      expect(el('boss-card').style.opacity).toBe('1')
      expect(hides('boss-card', crew), 'across somebody').toBe(false)
      expect(meets(bossBody(him.pos, glass()), name()), 'across him').toBe(false)
      expect(name().top >= 0 && name().bottom <= H).toBe(true)
    }

    beforeEach(() => {
      Object.defineProperties(el('boss-card'), {
        offsetWidth: { get: () => 260 },
        offsetHeight: { get: () => TALL },
        offsetLeft: { get: () => W / 2 },
        offsetTop: { get: () => NAME_AT + went() },
      })
      // His bar hangs from the top of the glass with the mission under it, as soon as it is lit.
      const bar = el('boss-bar')
      bar.getBoundingClientRect = () => (bar.style.display === 'flex' ? { left: 310, top: 10, right: 650, bottom: 80, width: 340, height: 70, x: 310, y: 10 } : { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 }) as DOMRect
    })

    it('he is as big in the sum as in the picture', () => {
      expect(ownBody({ x: 100, y: 100 }, glass())).toEqual(box(460, 226, 500, 286))
      expect(bossBody({ x: 100, y: 100 }, glass())).toEqual(box(450, 196, 510, 286))
    })

    it('nobody under it: it stands where it always did', () => {
      const [crew, him] = [[player(0, 100, 101)], boss(108, 97)]
      enter(crew, him)
      clear(crew, him)
      expect(went()).toBe(0)
      expect([name().top, name().bottom]).toEqual([NAME_AT - TALL / 2, NAME_AT + TALL / 2])
    })

    it('a window pulled to another size while it is up: it looks again', () => {
      const [crew, him] = [[player(0, 100, 102)], boss(108, 97)]
      enter(crew, him)
      expect(went()).toBe(0)
      him.pos.x = 101
      vi.stubGlobal('innerWidth', window.innerWidth + 40)
      show([...crew, him])
      show([...crew, him])
      expect(went()).not.toBe(0)
      clear(crew, him)
      vi.unstubAllGlobals()
    })

    it('not across him', () => {
      const [crew, him] = [[player(0, 100, 102)], boss(101, 97)]
      enter(crew, him)
      expect(went()).not.toBe(0)
      clear(crew, him)
    })

    it('nor across one of two who stand higher', () => {
      const [crew, him] = [[player(0, 98, 103), player(1, 101, 97)], boss(110, 97)]
      enter(crew, him)
      expect(went()).not.toBe(0)
      clear(crew, him)
    })

    it('nor onto his bar, though that was not there a moment ago', () => {
      // The way up is the shorter one, and the bar is in it.
      const [crew, him] = [[player(0, 100, 104)], boss(101, 98)]
      enter(crew, him)
      expect(went()).toBeGreaterThan(0)
      clear(crew, him)
      expect(name().top).toBeGreaterThanOrEqual(80)
    })

    it('on the smallest phone there is room for one line, and that is his name; on any other he has his title', () => {
      const [crew, him] = [[player(0, 100, 101)], boss(108, 97)]
      for (const [w, h, title] of [[960, 540, true], [740, 360, true], [568, 320, false], [320, 568, false]] as const) {
        vi.stubGlobal('innerWidth', w)
        vi.stubGlobal('innerHeight', h)
        enter(crew, him)
        const { textContent, style } = el('boss-card')
        expect([textContent!.replace('APEX PREDATOR', '') !== '', textContent!.includes('APEX PREDATOR'), style.font.includes('22px')], `${w}x${h}`).toEqual([true, title, !title])
        vi.advanceTimersByTime(4000)
      }
      vi.unstubAllGlobals()
    })

    it('then it stands still, and with him gone it is back where it belongs', () => {
      const [crew, him] = [[player(0, 100, 102)], boss(101, 97)]
      enter(crew, him)
      const first = went()
      him.pos.y = 99
      show([...crew, him])
      expect(went()).toBe(first)
      vi.advanceTimersByTime(4000)
      him.pos.x = 112
      enter(crew, him)
      expect(went()).toBe(0)
    })

    it('what is said at the foot of the screen goes round it too', () => {
      // Two in the middle and he above them: his name has nowhere to go but down.
      const crew = [player(0, 100, 100), player(1, 101, 98.2)]
      const him = boss(100, 95.5)
      enter(crew, him, [{ type: 'doorsReleased', count: 11 }])
      expect(went()).toBeGreaterThan(0)
      clear(crew, him)
      expect(el('toast').style.opacity).toBe('1')
      expect(meets(standsAt(mount, 'toast')!, name())).toBe(false)
      expect(hides('toast', crew)).toBe(false)
    })
  })
})
