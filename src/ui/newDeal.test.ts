// @vitest-environment happy-dom
// "Sixty," says the frog. "And what have I got?" says Bram. A good till says both.

import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { spawnPlayer } from '../game/player'
import { dealOpeningHand } from '../game/systems/draft'
import { createWorld, type World } from '../game/world'
import { createDraftScreen, handsApart, localDraft, type DraftLayout, type DraftSeat } from './draftScreen'

const A = ['heavy', 'homing', 'bulk']
const B = ['frost', 'bounce', 'pierce']
const seat = (playerId: number, over: Partial<DraftSeat> = {}): DraftSeat => ({ playerId, cursor: 0, offer: A, deal: { price: 60, purse: 200 }, ...over })

let el: HTMLElement
let taken: Mock<(i: number) => void>
let bought: Mock<() => void>
let screen: ReturnType<typeof createDraftScreen>
beforeEach(() => {
  el = document.createElement('div')
  document.body.replaceChildren(el)
  taken = vi.fn()
  bought = vi.fn()
  screen = createDraftScreen(el, (i) => taken(i), undefined, () => bought())
})
const deal = (seats: DraftSeat[], layout: DraftLayout = 'full'): void => screen.update(seats[0]?.offer ?? null, seats, 9, layout, 'CARDS')
const shown = (e: HTMLElement): boolean => {
  for (let at: HTMLElement | null = e; at; at = at.parentElement) if (at.style.display === 'none') return false
  return true
}
const all = (q: string): HTMLElement[] => [...el.querySelectorAll<HTMLElement>(q)].filter(shown)
const buttons = () => all('.draft-deal') as HTMLButtonElement[]

describe('the button', () => {
  it('says the price and the purse, and a tap on it pays', () => {
    deal([seat(0, { mine: true })])
    expect(buttons().map((b) => b.textContent)).toEqual(['New deal for 60 scrip (you have 200)'])
    buttons()[0].click()
    expect(bought).toHaveBeenCalledTimes(1)
    expect(taken).not.toHaveBeenCalled()
  })

  it('names the key for whoever has keys', () => {
    deal([seat(0, { mine: true, dealKey: 'SHIFT' })])
    expect(buttons()[0].textContent).toMatch(/^\[SHIFT\] New deal/)
  })

  it('is grey and dead with one scrip too few, and wakes up with the last one', () => {
    deal([seat(0, { mine: true, deal: { price: 60, purse: 59 } })])
    const [button] = buttons()
    expect(button.disabled).toBe(true)
    const grey = button.style.background
    button.click()
    expect(bought).not.toHaveBeenCalled()
    deal([seat(0, { mine: true, deal: { price: 60, purse: 60 } })])
    expect(buttons()[0]).toBe(button)
    expect(button.disabled).toBe(false)
    expect(button.style.background).not.toBe(grey)
  })

  it('is dead for as long as their hand has not come to rest: a double tap is one deal', () => {
    deal([seat(0, { mine: true, restless: true })])
    buttons()[0].click()
    expect(bought).not.toHaveBeenCalled()
  })

  it('is not there where nobody sells', () => {
    deal([seat(0, { mine: true, deal: undefined })])
    expect(buttons()).toEqual([])
    expect(all('.draft-card')).toHaveLength(3)
  })

  it('goes away with the hand', () => {
    deal([seat(0, { mine: true })])
    screen.update(null, [], 0)
    expect(buttons()).toEqual([])
    expect(screen.visible).toBe(false)
  })
})

describe('two at one television', () => {
  it('each has a button of their own, and a tap on the friend\'s pays for nobody', () => {
    deal([seat(0, { mine: true }), seat(1, { deal: { price: 60, purse: 10 } })])
    expect(buttons().map((b) => b.textContent)).toEqual(['P1 New deal: 60 of 200', 'P2 New deal: 60 of 10'])
    expect(buttons().map((b) => b.disabled)).toEqual([false, true])
    buttons()[1].click()
    expect(bought).not.toHaveBeenCalled()
  })

  it('one has paid: two hands, each under its own name, one title and one clock', () => {
    deal([seat(0, { mine: true }), seat(1)])
    deal([seat(0, { mine: true }), seat(1, { offer: B, cursor: 2 })])
    expect(all('.draft-card').map((c) => c.dataset.modId)).toEqual([...A, ...B])
    expect(all('.draft-card').map((c) => c.children[0].textContent)).toEqual(['P1', '', '', '', '', 'P2'])
    expect(el.textContent!.match(/CARDS/g)).toHaveLength(1)
    expect(all('div').filter((d) => /^auto-takes/.test(d.textContent ?? '') && !d.children.length)).toHaveLength(1)
    expect(screen.visible).toBe(true)
  })

  it('a tap takes a card from one\'s own hand and never from the friend\'s', () => {
    deal([seat(0, { mine: true }), seat(1, { offer: B })])
    all('.draft-card')[4].click()
    expect(taken).not.toHaveBeenCalled()
    all('.draft-card')[2].click()
    expect(taken).toHaveBeenCalledExactlyOnceWith(2)
  })

  it('the first to choose is back in the fight, and one hand is left as a strip', () => {
    deal([seat(0, { mine: true }), seat(1, { offer: B })])
    deal([seat(1, { offer: B })], 'strip')
    expect(all('.draft-card').map((c) => c.dataset.modId)).toEqual(B)
    expect(screen.layout).toBe('strip')
  })

  it('three hands with a fight on: nothing dark lies over it', () => {
    const C = ['rapid', 'split', 'shock']
    deal([seat(1), seat(2, { offer: B }), seat(3, { offer: C })], 'strip')
    expect(all('.draft-card')).toHaveLength(9)
    const table = el.querySelector<HTMLElement>('.draft-table')!
    expect(table.style.background).toContain('none')
    expect(table.style.pointerEvents).toBe('none')
    deal([], 'strip')
    expect(all('.draft-card')).toEqual([])
    expect(screen.visible).toBe(false)
  })

  it('who has the same cards shares a row, in the order they sit', () => {
    expect(handsApart([seat(0), seat(1, { offer: B }), seat(2)]).map((r) => r.map((s) => s.playerId))).toEqual([[0, 2], [1]])
  })
})

describe('what the screen reads off the station', () => {
  const crew = (): World => {
    const w = createWorld(5, 1)
    for (const i of [0, 1]) {
      const p = spawnPlayer(w, i, 3 + i, 3)
      p.playerCtl!.cash = 100 * (i + 1)
      p.playerCtl!.draft = { offer: i ? B : A, cursor: 0, until: 600, held: 0, ...(i && { deals: 2 }) }
    }
    return w
  }
  it('each their own price, purse and cards, and whose tap it is', () => {
    const w = crew()
    const { seats } = localDraft(w.entities, new Set([0, 1]), w.entities[0], -1)
    expect(seats).toMatchObject([
      { offer: A, deal: { price: 60, purse: 100 }, mine: true },
      { offer: B, deal: { price: 240, purse: 200 } },
    ])
    expect(seats[1].mine).toBeUndefined()
  })
  it('and none on the hand they land with, which nobody has ever had the scrip for', () => {
    const w = createWorld(5, 1)
    dealOpeningHand(w, spawnPlayer(w, 0, 3, 3))
    const me = w.entities.find((e) => e.playerCtl)!
    const read = () => localDraft(w.entities, new Set([0]), me, -1)
    expect(me.playerCtl!.draft).toMatchObject({ opening: true })
    expect([read().opening, read().seats.length, read().seats[0].deal]).toEqual([true, 1, undefined])
    screen.update(read().offer, read().seats, 9, 'full', 'LANDFALL')
    expect(all('.draft-deal')).toEqual([])
    // Should somebody land with a purse one day, it is good there too.
    for (const [cash, deal] of [[59, undefined], [60, { price: 60, purse: 60 }], [Number.NaN, undefined]] as const) {
      me.playerCtl!.cash = cash
      expect(read().seats[0].deal, `${cash} scrip`).toEqual(deal)
    }
    // At the end of the floor the price is there to be read, too light a purse or not.
    me.playerCtl!.cash = 0
    delete me.playerCtl!.draft!.opening
    expect(read().seats[0].deal).toEqual({ price: 60, purse: 0 })
  })
  it('no price at all from a host who sells nothing', () => {
    const w = crew()
    expect(localDraft(w.entities, new Set([0]), w.entities[0], -1, [], false).seats[0].deal).toBeUndefined()
  })
})
