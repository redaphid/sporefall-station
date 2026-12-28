// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import type { RenderView } from '../app/session'
import type { SimEvent } from '../game/types'
import { playerColor } from '../render/playerIdentity'
import { ANSWER_HIDE_TICKS, cardHands, cardHint, createAnsweredHand, createDraftScreen, createHandTitle, FLOOR_TITLE, handSecondsLeft, localDraft, OPENING_TITLE, STARTED_OVER_TITLE, type CardHands } from './draftScreen'

const OFFER = ['pierce', 'frost', 'overload']

const mount = () => {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const picked: number[] = []
  const screen = createDraftScreen(el, (i) => picked.push(i))
  const cards = () => [...el.querySelectorAll<HTMLButtonElement>('.draft-card')]
  return { el, screen, picked, cards }
}

describe('draft screen', () => {
  it('stays hidden with no hand or no local seat', () => {
    const { screen, cards } = mount()
    screen.update(null, [{ playerId: 0, cursor: 0 }], 20)
    screen.update(OFFER, [], 20)
    screen.update([], [{ playerId: 0, cursor: 0 }], 20)
    expect(screen.visible).toBe(false)
    expect(cards()).toHaveLength(0)
  })

  it('draws one card per offered mod and marks each seat on its cursor card', () => {
    const { screen, cards } = mount()
    screen.update(OFFER, [{ playerId: 0, cursor: 1 }, { playerId: 1, cursor: 1 }, { playerId: 2, cursor: 2 }], 12)
    expect(screen.visible).toBe(true)
    expect(cards().map((c) => c.dataset.modId)).toEqual(OFFER)
    expect(cards().map((c) => [...c.querySelectorAll('span')].map((s) => s.textContent))).toEqual([[], ['P1', 'P2'], ['P3']])
    expect(cards()[0].style.outline).toMatch(/^none/)
    expect(cards()[1].style.outline).toContain('solid')
  })

  it('moves the marks without rebuilding the cards, and hides on null', () => {
    const { screen, cards } = mount()
    screen.update(OFFER, [{ playerId: 0, cursor: 0 }], 12)
    const first = cards()[0]
    screen.update(OFFER, [{ playerId: 0, cursor: 2 }], 11)
    expect(cards()[0]).toBe(first)
    expect(cards()[2].textContent).toContain('P1')
    screen.update(null, [], 0)
    expect(screen.visible).toBe(false)
    expect(cards()).toHaveLength(0)
  })

  it('hears of a mouse that has come to a card: not of a finger, nor of an arrow that was lying there', () => {
    const el = document.createElement('div')
    const at: number[] = []
    const screen = createDraftScreen(el, () => at.push(-1), (i) => at.push(i))
    screen.update(OFFER, [{ playerId: 0, cursor: 0 }], 12)
    const cards = [...el.querySelectorAll<HTMLElement>('.draft-card')]
    const move = (i: number, over: PointerEventInit): void => void cards[i].firstElementChild!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', movementX: 3, ...over }))
    move(2, {})
    move(1, { movementX: 0, movementY: -1 })
    move(1, { movementX: 0 })
    move(0, { pointerType: 'touch' })
    move(0, { pointerType: 'pen' })
    expect(at).toEqual([2, 1])
    // And on a screen that has no use for it.
    const { screen: plain, cards: theirs } = mount()
    plain.update(OFFER, [{ playerId: 0, cursor: 0 }], 12)
    expect(() => theirs()[1].dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', movementX: 3 }))).not.toThrow()
  })

  /** How solid the ring round a card is, 0 to 1. */
  const ring = (card: HTMLElement): number => {
    if (/none/.test(card.style.outline)) return 0
    const [, , , alpha] = card.style.outline.match(/#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})?\b/)!.slice(1)
    return alpha ? parseInt(alpha, 16) / 255 : 1
  }

  it('the ring is faint until their button counts, and the card neither fades nor stops hearing a finger', () => {
    const { screen, cards, picked } = mount()
    screen.update(OFFER, [{ playerId: 0, cursor: 1, restless: true }], 19)
    const look = cards()[1].cloneNode(true) as HTMLElement
    expect(ring(cards()[1])).toBeGreaterThan(0.2)
    expect(ring(cards()[1])).toBeLessThan(0.4)
    cards()[1].click()
    expect(picked).toEqual([1])
    screen.update(OFFER, [{ playerId: 0, cursor: 1 }], 19)
    expect(ring(cards()[1])).toBe(1)
    expect(cards()[1].style.transform).not.toBe(look.style.transform)
    expect(cards()[1].style.opacity).toBe(look.style.opacity)
    expect(cards()[1].innerHTML).toBe(look.innerHTML)
    // And back, for whoever starts again: a new hand, over the old one.
    screen.update(OFFER, [{ playerId: 0, cursor: 1, restless: true }], 19)
    expect(ring(cards()[1])).toBeLessThan(0.4)
  })

  it('on one sofa each ring lights for its own player, and on a card for two the first who may take it wears it', () => {
    const { screen, cards } = mount()
    screen.update(OFFER, [{ playerId: 0, cursor: 0, restless: true }, { playerId: 1, cursor: 2 }], 19)
    expect(cards().map(ring).map((r) => (r === 1 ? 'lit' : r > 0 ? 'faint' : 'none'))).toEqual(['faint', 'none', 'lit'])
    screen.update(OFFER, [{ playerId: 0, cursor: 2, restless: true }, { playerId: 1, cursor: 2 }], 19)
    expect(cards()[2].style.outline).toContain(playerColor(1))
    expect(ring(cards()[2])).toBe(1)
    expect(cards()[2].textContent).toContain('P1')
    screen.update(OFFER, [{ playerId: 0, cursor: 2, restless: true }, { playerId: 1, cursor: 2, restless: true }], 19)
    expect(cards()[2].style.outline).toContain(playerColor(0))
    expect(ring(cards()[2])).toBeLessThan(0.4)
  })

  it('a tap reports the card index and leaves the loadout to the sim', () => {
    const { screen, cards, picked } = mount()
    screen.update(OFFER, [{ playerId: 0, cursor: 0 }], 12)
    cards()[2].click()
    expect(picked).toEqual([2])
    expect(screen.visible).toBe(true) // it closes when the sim closes the hand
  })

  it('drops unknown mod ids rather than drawing a blank card', () => {
    const { screen, cards } = mount()
    screen.update(['frost', 'no-such-mod'], [{ playerId: 0, cursor: 0 }], 12)
    expect(cards().map((c) => c.dataset.modId)).toEqual(['frost'])
  })

  it('titles an opening hand as a landfall pick and flips back on a floor hand', () => {
    const { screen, el } = mount()
    screen.update(OFFER, [{ playerId: 0, cursor: 0 }], 12, 'full', OPENING_TITLE)
    expect(el.textContent).toContain('LANDFALL')
    screen.update(OFFER, [{ playerId: 0, cursor: 0 }], 11)
    expect(el.textContent).toContain('FLOOR CLEARED')
    expect(el.textContent).not.toContain('LANDFALL')
  })

  it('tells the friends of a host who gave up on the run who that was', () => {
    const { screen, el } = mount()
    screen.update(OFFER, [{ playerId: 1, cursor: 0 }], 12, 'full', STARTED_OVER_TITLE)
    expect(el.textContent).toContain('P1 STARTED OVER — take one mod')
  })

  it('counts on the host\'s clock where there is one, up to the last second and never below it', () => {
    expect(handSecondsLeft(600, { tick: 45 })).toBe(19)
    expect(handSecondsLeft(600, { tick: 9000, simTick: 45 })).toBe(19)
    expect(handSecondsLeft(2400, { tick: 75, simTick: 1845 })).toBe(19)
    expect(handSecondsLeft(600, { tick: 0, simTick: 599 })).toBe(1)
    expect(handSecondsLeft(600, { tick: 0, simTick: 600 })).toBe(0)
    expect(handSecondsLeft(600, { tick: 0, simTick: 900 })).toBe(0)
  })

  it('shrinks the cards on a phone-height stage, and back when it grows', () => {
    const { screen, el, cards } = mount()
    let h = 390
    Object.defineProperty(el.querySelector('.draft-screen')!, 'clientHeight', { get: () => h })
    screen.update(OFFER, [{ playerId: 0, cursor: 0 }], 12)
    expect(cards()[0].style.minHeight).toMatch(/^0/)
    expect(el.querySelector<HTMLElement>('.draft-row')!.style.flexWrap).toBe('nowrap')
    h = 720
    screen.update(OFFER, [{ playerId: 0, cursor: 0 }], 11)
    expect(cards()[0].style.minHeight).toBe('240px')
  })

  it('says on the same line what to do and what happens if you do nothing, where there is no height for two', () => {
    const { screen, el } = mount()
    let h = 320
    Object.defineProperty(el.querySelector('.draft-screen')!, 'clientHeight', { get: () => h })
    const show = (left: number) => {
      screen.update(OFFER, [{ playerId: 0, cursor: 0 }], left)
      const timer = [...el.querySelectorAll<HTMLElement>('div')].find((d) => d.children.length === 0 && d.textContent!.startsWith('auto-takes'))!
      return { said: timer.textContent, beside: timer.previousElementSibling!.textContent, foot: timer.parentElement!.style }
    }
    const short = show(12)
    expect(short.said).toContain('12s')
    expect(short.beside).toContain('card')
    expect(short.foot.flexDirection).toBe('row')
    h = 720
    expect(show(11).foot.flexDirection).toBe('column')
  })

  it('lifts a card less where the title is close, so that no lit ring runs through its letters', () => {
    const { el, screen, cards } = mount()
    let h = 900
    Object.defineProperty(el.querySelector('.draft-screen')!, 'clientHeight', { get: () => h })
    const px = (s: string) => Number(/(-?\d+)px/.exec(s)![1])
    const roomAbove = () => {
      screen.update(OFFER, [{ playerId: 0, cursor: 2 }], 19)
      const card = cards()[2]
      const panel = card.parentElement!.parentElement!
      return px(panel.style.gap) + px(card.style.transform) - px(card.style.outlineOffset) - px(card.style.outline)
    }
    expect(roomAbove()).toBeGreaterThanOrEqual(1)
    h = 340
    expect(roomAbove(), 'on a phone').toBeGreaterThanOrEqual(1)
  })

  it('writes the title smaller on the narrowest phone, where the pause button sits in the corner', () => {
    const size = (w: number): number => {
      const { screen, el } = mount()
      const root = el.querySelector('.draft-screen')!
      Object.defineProperties(root, { clientHeight: { value: 340 }, clientWidth: { value: w } })
      screen.update(OFFER, [{ playerId: 0, cursor: 0 }], 12)
      const title = [...el.querySelectorAll<HTMLElement>('div')].find((d) => d.textContent === FLOOR_TITLE)!
      return parseFloat(title.style.fontSize)
    }
    expect(size(568)).toBeLessThan(size(740))
  })
})

describe('how to take a card, said to the hands that are asking', () => {
  const seats = (...ids: number[]) => ids.map((playerId) => ({ playerId, cursor: 0 }))
  const none = new Set<number>()

  it('a phone in two hands is told to tap, and of nothing it does not have', () => {
    const says = cardHint(cardHands(seats(0), 0, none, 'thumbs'), 'A')
    expect(says).toBe('Tap a card to take it')
    expect(says).not.toMatch(/◀|SPACE|\bA\b takes|\bE\b/)
  })
  it('a keyboard hears its keys, and no controller button', () => {
    const says = cardHint(cardHands(seats(0), 0, none, 'keys'), 'A')
    expect(says).toContain('SPACE takes it')
    expect(says).not.toMatch(/\bA\b|[Tt]ap/)
  })
  it('a controller hears the button it was given', () => {
    const says = cardHint(cardHands(seats(0), 0, new Set([0]), undefined), 'RB')
    expect(says).toContain('RB takes it')
    expect(says).not.toMatch(/SPACE|card/)
  })

  const who: [string, ReturnType<typeof seats>, number | undefined, Set<number>, 'thumbs' | 'keys' | undefined, CardHands][] = [
    ['two on a couch, one at the keyboard', seats(0, 1), 0, new Set([1]), 'keys', 'couch'],
    ['the friend with the controller moved last: the keyboard still wants its keys', seats(0, 1), 0, new Set([1]), undefined, 'couch'],
    ['the friend has picked and moved last, and the phone has not', seats(0), 0, new Set([1]), undefined, 'couch'],
    ['the phone has picked, the friend has not', seats(1), 0, new Set([1]), 'thumbs', 'pad'],
    ['two controllers', seats(0, 1), 0, new Set([0, 1]), undefined, 'pad'],
    ['nobody to follow', seats(1), undefined, new Set([1]), 'keys', 'pad'],
  ]
  it.each(who)('%s', (_what, at, self, pads, mine, want) => expect(cardHands(at, self, pads, mine)).toBe(want))

  it('everybody at the couch finds their own way in it', () => {
    const says = cardHint('couch', 'X')
    for (const way of ['X', 'SPACE', 'tap a card']) expect(says).toContain(way)
  })

  it('changes on the open hand when the phone is handed over, without dealing the cards again', () => {
    const { screen, el, cards } = mount()
    const show = (hint: string): void => screen.update(OFFER, seats(0), 12, 'full', OPENING_TITLE, hint)
    show(cardHint('thumbs', 'A'))
    const before = cards()
    expect(el.textContent).toContain('Tap a card to take it')
    show(cardHint('pad', 'A'))
    expect(el.textContent).toContain('A takes it')
    expect(el.textContent).not.toContain('Tap a card')
    expect(cards()).toEqual(before)
    // And on the next hand, dealt afresh.
    screen.update(['magnum'], seats(0), 12, 'full', FLOOR_TITLE, cardHint('keys', 'A'))
    expect(el.textContent).toContain('SPACE takes it')
  })
})

describe('createHandTitle: whose step it was', () => {
  const FOUND = 'P3 FOUND THE EXIT — take one mod'
  const ME = new Set([1])
  /** A phone's frames: each may bring the next batch of news, kept for a while. */
  const phone = (local: ReadonlySet<number> = ME) => {
    const title = createHandTitle()
    const eventLog: { tick: number; events: SimEvent[] }[] = []
    let tick = 0
    return (floor: number, news: SimEvent[] = [], opening = false, over: Partial<RenderView> = {}): string => {
      tick++
      if (news.length) eventLog.push({ tick, events: news })
      return title({ floor, tick, eventLog, events: [], ...over } as unknown as RenderView, local, opening)
    }
  }
  const down = (floor: number, bySlot?: number): SimEvent => ({ type: 'floorChange', floor, ...(bySlot !== undefined && { bySlot }) })

  it('is told to everyone else, for as long as the hand is up', () => {
    const frame = phone()
    expect(frame(2, [down(2, 2)])).toBe(FOUND)
    for (let i = 0; i < 900; i++) expect(frame(2)).toBe(FOUND)
  })

  it('and not to the one who took it, on their phone or their couch', () => {
    expect(phone(new Set([2]))(2, [down(2, 2)])).toBe(FLOOR_TITLE)
    expect(phone(new Set([0, 2]))(2, [down(2, 2)])).toBe(FLOOR_TITLE)
    expect(phone(new Set())(2, [down(2, 2)])).toBe(FOUND)
  })

  it('names P1 too: nobody is nobody', () => {
    expect(phone()(2, [down(2, 0)])).toBe('P1 FOUND THE EXIT — take one mod')
  })

  it('says no name where none was given: an older host, or a floor nobody walked to', () => {
    expect(phone()(2, [down(2)])).toBe(FLOOR_TITLE)
    expect(phone()(2)).toBe(FLOOR_TITLE)
  })

  it('reads the news whenever it comes, before the cards or after', () => {
    const early = phone()
    early(1, [down(2, 2)]) // the news is here, the floor is not yet
    expect(early(2)).toBe(FOUND)
    const late = phone()
    expect(late(2)).toBe(FLOOR_TITLE)
    expect(late(2, [down(2, 2)])).toBe(FOUND)
  })

  it('does not credit an old step with a new floor, nor carry it into the next run', () => {
    const frame = phone()
    frame(2, [down(2, 2)])
    expect(frame(3)).toBe(FLOOR_TITLE)
    expect(frame(3, [down(3, 0)])).toBe('P1 FOUND THE EXIT — take one mod')
    expect(frame(3, [down(4, 0), down(4, 2)])).toBe(FLOOR_TITLE)
    expect(frame(4)).toBe(FOUND)
    expect(frame(1, [], true)).toBe(OPENING_TITLE)
    expect(frame(1, [], true, { startedOver: true })).toBe(STARTED_OVER_TITLE)
  })
})

describe('createAnsweredHand: a tap hides its own hand, never an open one for good', () => {
  it('hides the answered hand until it closes', () => {
    const a = createAnsweredHand()
    expect(a.until(1, 0)).toBe(-1)
    a.mark(600, 1, 20)
    expect(a.until(1, 20)).toBe(600)
    expect(a.until(1, 19 + ANSWER_HIDE_TICKS)).toBe(600)
  })

  it('shows the next run its opening hand, though it carries the same deadline', () => {
    const a = createAnsweredHand()
    a.mark(600, 1, 20)
    expect(a.until(2, 0)).toBe(-1)
    expect(a.until(2, 21)).toBe(-1)
  })

  it('gives up on an answer that never landed, and on a clock that went back', () => {
    const a = createAnsweredHand()
    a.mark(600, 1, 20)
    expect(a.until(1, 20 + ANSWER_HIDE_TICKS)).toBe(-1)
    expect(a.until(1, 5)).toBe(-1)
    a.mark(600, 1, 200) // the player taps again
    expect(a.until(1, 201)).toBe(600)
  })
})

describe('localDraft', () => {
  const seat = (over: object): Entity =>
    ({ id: 1, playerCtl: { playerId: 0, draft: { offer: OFFER, cursor: 0, until: 600, held: 0 }, ...over } }) as unknown as Entity

  it('leaves a downed player looking at the down screen, not the cards', () => {
    const up = seat({})
    expect(localDraft([up], new Set([0]), up, -1).offer).toEqual(OFFER)
    const down = seat({ downed: { until: 900 } })
    expect(localDraft([down], new Set([0]), down, -1).offer).toBeNull()
  })

  it('hears whose button does not count yet, and nothing of the friends who sit elsewhere', () => {
    const [ada, ben] = [0, 1].map((playerId) => ({ ...seat({ playerId }), id: playerId + 1 }) as Entity)
    const at = (restless?: number[]) => localDraft([ada, ben], new Set([0, 1]), ada, -1, restless).seats.map((s) => !!s.restless)
    expect(at([1, 4])).toEqual([false, true])
    expect(at([])).toEqual([false, false])
    expect(at()).toEqual([false, false])
  })
})
