// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { ANSWER_HIDE_TICKS, createAnsweredHand, createDraftScreen, localDraft } from './draftScreen'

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
    screen.update(OFFER, [{ playerId: 0, cursor: 0 }], 12, 'full', undefined, true)
    expect(el.textContent).toContain('LANDFALL')
    screen.update(OFFER, [{ playerId: 0, cursor: 0 }], 11, 'full', undefined, false)
    expect(el.textContent).toContain('FLOOR CLEARED')
    expect(el.textContent).not.toContain('LANDFALL')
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
})
