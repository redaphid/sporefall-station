// @vitest-environment happy-dom
//
// The words were for player two, and so was the health under them.
//
// happy-dom lays nothing out: here a page of paper does, with letters all of one width.
// e2e/sofa-signs.mjs looks at the same thing in a real browser.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { CARDS, markHudBox, stand, standsAt } from './hudRoom'
import { meets, type Box } from './locatorModel'
import { createScreens } from './screens'

const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom })
const [LETTER, LINE] = [9, 22]
/** The smallest phone, and what the style sheet makes of a toast's place on it. */
let [W, H, LOW] = [568, 320, 44]

let mount: HTMLElement
let screens: ReturnType<typeof createScreens>
let tick: number

const toast = (): HTMLElement => mount.querySelector<HTMLElement>('[data-role=toast]')!
const px = (text: string, whole: number): number => (text.endsWith('%') ? (parseFloat(text) * whole) / 100 : text.startsWith('calc') ? whole - 24 : parseFloat(text))
/** As a browser would lay it out. */
const paper = () => {
  const { style, textContent } = toast()
  const long = textContent!.length * LETTER
  const w = Math.min(long, px(style.maxWidth, W))
  const h = Math.ceil(long / w) * LINE
  const bottom = H - LOW - parseFloat(style.getPropertyValue('--sf-toast-up') || '0')
  return { left: px(style.left, W), top: bottom - h, w, h }
}

const player = (over: Partial<Entity> = {}): Entity => {
  const e = makeEntity('player', 'player', 100, 100) as Entity
  e.id = 1
  e.health = { hp: 100, max: 100, iframes: 0 }
  e.playerCtl = { playerId: 0 } as Entity['playerCtl']
  return Object.assign(e, over)
}
const show = (events: SimEvent[] = [], over: Partial<RenderView> = {}, cards = false): void => {
  const self = player()
  screens.update({
    entities: [self],
    events,
    tick: ++tick,
    runEpoch: 1,
    level: { w: 200, h: 200, exit: { x: 100, y: 20 } },
    floor: 3,
    missionText: 'Hold on',
    missionComplete: false,
    gameOver: false,
    self,
    ...over,
  } as unknown as RenderView, false, cards)
}
/** A mod picked up: one of the things a toast is for. */
const found = (): void => show([{ type: 'modPickup', byId: 1, modId: 'frost', stacks: 5, maxed: true } as unknown as SimEvent])
const plate = (b: Box, group?: string): HTMLElement => {
  const el = document.createElement('div')
  el.dataset.role = 'plate'
  markHudBox(el, group)
  el.getBoundingClientRect = () => ({ ...b, width: b.right - b.left, height: b.bottom - b.top, x: b.left, y: b.top }) as DOMRect
  mount.appendChild(el)
  return el
}
/** The strip a friend still chooses from. */
const hand = (b: Box): HTMLElement => plate(b, CARDS)
const words = (): Box => {
  const { left, top, w, h } = paper()
  return box(left - w / 2, top, left + w / 2, top + h)
}

beforeEach(() => {
  ;[W, H, LOW] = [568, 320, 44]
  tick = 0
  document.body.innerHTML = ''
  mount = document.createElement('div')
  document.body.appendChild(mount)
  screens = createScreens(mount, undefined, () => ({ x: 100, y: 100, zoom: 1, screenW: W, screenH: H }))
  const put = (el: HTMLElement, k: string, get: () => number): void => void Object.defineProperty(el, k, { get, configurable: true })
  put(mount, 'offsetWidth', () => W)
  put(mount, 'offsetHeight', () => H)
  put(toast(), 'offsetLeft', () => paper().left)
  put(toast(), 'offsetTop', () => paper().top)
  put(toast(), 'offsetWidth', () => paper().w)
  put(toast(), 'offsetHeight', () => paper().h)
})
afterEach(() => void (document.body.innerHTML = ''))

describe('a message at the foot of the screen', () => {
  const NATURAL = { left: '50%', up: '0px', widest: 'calc(100% - 24px)' }
  const place = () => ({ left: toast().style.left, up: toast().style.getPropertyValue('--sf-toast-up'), widest: toast().style.maxWidth })

  it('one player: in the middle, where it always was', () => {
    found()
    expect(toast().textContent).toContain('MAXED')
    expect(place()).toEqual(NATURAL)
    expect(standsAt(mount, 'toast')).toEqual(words())
  })

  it('a plate beside it, not under it: it stays', () => {
    plate(box(556, 200, 568, 308))
    found()
    expect(place()).toEqual(NATURAL)
  })

  it('a plate under one end: over it, still in the middle, and the arrows are told where', () => {
    const p2 = box(300, 256, 556, 308)
    plate(p2)
    found()
    expect(place()).toEqual({ ...NATURAL, up: `${H - LOW - 250}px` })
    expect(meets(words(), p2)).toBe(false)
    expect(standsAt(mount, 'toast')).toEqual(words())
  })

  it('the edge of a hint: a step aside, as low and as wide as ever', () => {
    found()
    const [was, hint] = [words(), box(words().right - 30, 200, 556, 308)]
    plate(hint)
    found()
    expect(words().right).toBe(hint.left - 6)
    expect({ ...place(), left: '50%' }).toEqual(NATURAL)
    expect(words().right - words().left).toBe(was.right - was.left)
    expect(standsAt(mount, 'toast')).toEqual(words())
  })

  it('a high plate: beside it, whole, and off the feet of whoever plays', () => {
    const p2 = box(300, 190, 556, 308)
    plate(p2)
    found()
    const at = words()
    expect(meets(at, p2)).toBe(false)
    expect(at.left).toBeGreaterThanOrEqual(12)
    expect(at.right).toBeLessThanOrEqual(p2.left - 6)
    expect(at.top).toBeGreaterThanOrEqual(H / 2 + 28)
    expect(place().up).toBe('0px')
    expect(standsAt(mount, 'toast')).toEqual(at)
  })

  it('over it would be on their feet by a few px: beside it', () => {
    const over = (free: number): string => {
      const p2 = plate(box(300, H / 2 + free + LINE + 6, 556, 308))
      found()
      p2.remove()
      return place().up
    }
    expect(over(28)).not.toBe('0px')
    expect(over(27)).toBe('0px')
    expect(words().right).toBeLessThanOrEqual(300 - 6)
  })

  it('beside it a long line folds, and gives way as what it has become', () => {
    const p2 = box(300, 190, 556, 308)
    plate(p2)
    // 40 letters fit on the screen, not beside the plate.
    found()
    toast().textContent = 'x'.repeat(40)
    W = 567
    window.innerWidth = 567 // a turned phone: the words are laid out anew
    show()
    expect(paper().h).toBe(2 * LINE)
    expect(words().right).toBeLessThanOrEqual(p2.left - 6)
    expect(words().left).toBeGreaterThanOrEqual(12)
  })

  it('no room under their feet, none beside: in the middle, as ever, for over their head is where the news is said', () => {
    const both = [box(12, 190, 200, 308), box(370, 190, 556, 308)]
    both.forEach((b) => plate(b))
    found()
    expect(both.some((b) => meets(words(), b)), 'as before').toBe(true)
    expect(place()).toEqual(NATURAL)
  })

  it('the big news has come down there itself: over their head, for that place is free now', () => {
    for (const who of ['banner', 'boss-card'] as const) {
      // On its place, or over its place with a friend's health under that.
      for (const [news, p2] of [[box(192, 200, 376, 262)], [box(192, 170, 376, 222), box(300, 226, 556, 308)]]) {
        stand(mount, who, news)
        const health = p2 && plate(p2)
        found()
        expect(meets(words(), news) || (!!p2 && meets(words(), p2)), who).toBe(false)
        expect(words().bottom).toBeLessThan(H / 2 - 30)
        health?.remove()
      }
      // Up there, where it belongs, it keeps its place to itself.
      stand(mount, who, box(192, 90, 376, 116))
      const all = [box(12, 190, 200, 308), box(370, 190, 556, 308)].map((b) => plate(b))
      found()
      expect(place()).toEqual(NATURAL)
      all.forEach((p) => p.remove())
      stand(mount, who)
      found()
      expect(place()).toEqual(NATURAL)
    }
  })

  it('a friend walks where it would clear the other one\u2019s health: across the friend, who walks on', () => {
    // Player two is a step below the middle, and player three has the corner.
    const [me, two] = [player(), player({ id: 2, pos: { x: 100, y: 102 }, playerCtl: { playerId: 1 } as Entity['playerCtl'] })]
    const health = box(300, 256, 556, 308)
    plate(health)
    plate(box(12, 150, 150, 308))
    show([{ type: 'modPickup', byId: 1, modId: 'frost', stacks: 5, maxed: true } as unknown as SimEvent], { self: me, entities: [me, two], sofa: [1] })
    expect(meets(words(), health)).toBe(false)
    expect(words().top).toBeGreaterThanOrEqual(H / 2 + 12)
  })

  it('a hand of cards over the whole foot of the smallest phone: over their head, and clear of what is up there', () => {
    const cards = box(100, 150, 468, 320)
    hand(cards)
    found()
    const alone = words()
    expect(meets(alone, cards)).toBe(false)
    expect(alone.bottom).toBeLessThan(H / 2 - 30) // the hair of whoever plays, in the middle of the glass
    expect({ ...place(), up: '0px' }).toEqual(NATURAL)
    expect(standsAt(mount, 'toast')).toEqual(alone)
    const boss = box(114, alone.top - 4, 454, alone.top + 8)
    plate(boss)
    found()
    expect(meets(words(), boss)).toBe(false)
    expect(meets(words(), cards)).toBe(false)
    expect(words().bottom).toBeLessThan(alone.top)
  })

  it('the same hand on a longer phone: beside it', () => {
    ;[W, H] = [932, 430]
    const cards = box(282, 260, 650, 430)
    hand(cards)
    found()
    expect(words().right).toBeLessThanOrEqual(cards.left - 6)
    expect(words().top).toBeGreaterThanOrEqual(H / 2 + 28)
    expect(place().up).toBe('0px')
  })

  it('said while the cards were over everything: it looks again when they shrink, and stays put when they go', () => {
    show([{ type: 'modPickup', byId: 1, modId: 'frost', stacks: 5, maxed: true } as unknown as SimEvent], {}, true)
    expect(place()).toEqual(NATURAL)
    show([], {}, true)
    const strip = hand(box(100, 150, 468, 320))
    show()
    // On the next frame, for this is the one in which player two's plate steps aside.
    const p2 = plate(box(300, 60, 556, 144))
    show()
    const beside = words()
    expect(meets(beside, box(100, 150, 468, 320))).toBe(false)
    expect(meets(beside, box(300, 60, 556, 144))).toBe(false)
    p2.remove()
    expect(standsAt(mount, 'toast')).toEqual(beside)
    strip.remove()
    show()
    show()
    expect(words(), 'one move, no hop back').toEqual(beside)
  })

  it('player two sits down in the middle of it, and their first cards come up under it: it makes room, once', () => {
    const cards = box(100, 150, 468, 320)
    found()
    show()
    expect(place()).toEqual(NATURAL)
    const strip = hand(cards)
    show()
    show() // plates have moved by now
    const above = words()
    expect(meets(above, cards)).toBe(false)
    show()
    expect(words()).toEqual(above)
    strip.remove()
    show()
    show()
    expect(words(), 'and no hop back').toEqual(above)
    hand(cards)
    show()
    show()
    expect(meets(words(), cards), 'and so for the next one who sits down').toBe(false)
  })

  it('a message on its way out stays where it was said, whatever comes up there', () => {
    found()
    show()
    toast().style.opacity = '0' // its two seconds are over (hideToast), and it fades
    hand(box(100, 150, 468, 320))
    show()
    show()
    expect(place()).toEqual(NATURAL)
  })

  it('room for the words only where somebody stands: there, for they are gone in two seconds and the cards are not', () => {
    const [cards, top] = [box(100, 150, 468, 320), box(0, 0, 568, 110)]
    hand(cards)
    plate(top)
    found()
    expect(meets(words(), cards)).toBe(false)
    expect(meets(words(), top)).toBe(false)
    expect(words().bottom).toBe(cards.top - 6)
  })

  it('a hint has the only room there is: the hint can wait, and nobody\u2019s health is written over', () => {
    // "Back: throw what you carry", a step up because player two has the corner.
    const [health, hint, bag] = [box(388, 254, 556, 308), box(174, 214, 394, 254), box(12, 100, 104, 222)]
    plate(health)
    plate(bag)
    const says = plate(hint, 'trick')
    says.dataset.role = 'trick'
    found()
    toast().textContent = 'STATION UNSEALED \u2014 11 DOORS OPENED'
    W = 566
    window.innerWidth = 566 // laid out anew, as on a turned phone
    show()
    expect(paper().h).toBe(LINE)
    expect(words().right).toBeGreaterThan(health.left) // too long to stand beside it
    expect(meets(words(), health)).toBe(false)
    expect(words().bottom).toBe(health.top - 6)
    // Where the hint leaves room enough, both are read.
    says.getBoundingClientRect = () => ({ left: 174, right: 380, top: 260, bottom: 300, x: 174, y: 260, width: 206, height: 40 }) as DOMRect
    found()
    expect(meets(words(), box(174, 260, 380, 300))).toBe(false)
  })

  it('no room anywhere: where it always was', () => {
    hand(box(0, 0, 568, 320))
    found()
    expect(place()).toEqual(NATURAL)
  })

  it('the next message looks again: the plate has gone, and it is back in the middle', () => {
    const p2 = plate(box(300, 256, 556, 308))
    found()
    expect(place()).not.toEqual(NATURAL)
    p2.remove()
    found()
    expect(place()).toEqual(NATURAL)
    plate(box(300, 190, 556, 308))
    found()
    expect(place().left).not.toBe('50%')
    mount.querySelector('[data-role=plate]')!.remove()
    found()
    expect(place()).toEqual(NATURAL)
  })

  it('not looked for on every frame', () => {
    plate(box(300, 256, 556, 308))
    found()
    const was = place()
    plate(box(0, 0, 568, 320))
    show()
    show()
    expect(place()).toEqual(was)
  })

  it('on the run-over screen it has a place of its own, whatever stands there; back in play it looks again', () => {
    const over = { left: '50%', up: `${H - LOW - 250}px`, widest: NATURAL.widest }
    plate(box(300, 256, 556, 308))
    found()
    expect(place()).toEqual(over)
    show([], { gameOver: true })
    expect(place()).toEqual(NATURAL)
    show([{ type: 'huntersArrive' } as unknown as SimEvent], { gameOver: true })
    expect(toast().textContent).toContain('Hunters')
    expect(place()).toEqual(NATURAL)
    show()
    expect(place()).toEqual(over)
  })
})
