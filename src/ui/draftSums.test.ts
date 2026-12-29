// @vitest-environment happy-dom
// Two at one television, two guns, one row of cards.

import { beforeEach, describe, expect, it } from 'vitest'
import { WEAPONS } from '../game/data/items'
import { MODS } from '../game/data/mods'
import type { WeaponMod } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { createWorld } from '../game/world'
import { playerColor } from '../render/playerIdentity'
import { createDraftScreen, localDraft, type DraftLayout, type DraftSeat } from './draftScreen'

const OFFER = ['heavy', 'homing', 'bulk']
const gun = (weapon: string, ...mods: string[]): NonNullable<DraftSeat['gun']> => ({ weapon: WEAPONS[weapon], mods: mods.map((id): WeaponMod => ({ id, stacks: 1 })) })
const RIVET = gun('rivetDriver')

let el: HTMLElement
let screen: ReturnType<typeof createDraftScreen>
beforeEach(() => {
  el = document.createElement('div')
  screen = createDraftScreen(el, () => {})
})
const deal = (seats: DraftSeat[], layout: DraftLayout = 'full', offer = OFFER): void => screen.update(offer, seats, 9, layout)
const all = (q: string): HTMLElement[] => [...el.querySelectorAll<HTMLElement>(q)]
const text = (e: Element | null | undefined): string => (e?.textContent ?? '').replace(/\s+/g, ' ').trim()
const onCards = (): string[] => all('.draft-card').map((c) => [...(c.querySelector('.draft-sums')?.children ?? [])].map(text).join(', '))
const theirs = (): string[] => all('.draft-theirs').map((l) => (l.style.visibility === 'hidden' ? '' : [...l.children].map(text).join(' ')))
const notes = (): string[] => all('.draft-card').map((c) => [...c.querySelectorAll('.draft-verdict')].map(text).join(', '))
const advice = (): string[] => all('.draft-card').map((c) => text(c.querySelector('.draft-advice')))

describe('the sums on the cards', () => {
  it('alone: each card says what it comes to, better green and up, worse red and down', () => {
    deal([{ playerId: 0, cursor: 0, gun: RIVET }])
    expect(onCards()).toEqual(['14 → 18 dmg ▲, 1.7/s → 1.5/s ▼', '', '14 → 3×11 dmg ▲'])
    const [up, down] = all('.draft-sums span span')
    expect([up, down].map((e) => e.style.color)).toEqual(['#7fd17f', '#e0704f'])
    expect(theirs()).toEqual([])
  })

  it('the cursor moves, the sums stay, and so do the cards', () => {
    deal([{ playerId: 0, cursor: 0, gun: RIVET }])
    const [first] = all('.draft-card')
    deal([{ playerId: 0, cursor: 2, gun: RIVET }])
    expect(all('.draft-card')[0]).toBe(first)
    expect(onCards()[0]).toContain('18 dmg')
  })

  it('another gun, another sum', () => {
    deal([{ playerId: 0, cursor: 0, gun: RIVET }])
    deal([{ playerId: 0, cursor: 0, gun: gun('rivetDriver', 'heavy') }])
    expect(onCards()).toEqual(['18 → 22 dmg ▲, 1.5/s → 1.4/s ▼', '', '18 → 3×14 dmg ▲'])
  })

  it('a dud on a full gun makes room: the card says which goes, is not grey, and has the sum it will have', () => {
    const full = ['pierce', 'choke', 'bounce', 'split']
    deal([{ playerId: 0, cursor: 0, gun: gun('rivetDriver', ...full) }], 'full', ['heavy', 'bounce', 'velocity'])
    expect(notes()).toEqual(['', '', ''])
    expect(advice()).toEqual([`${MODS.choke.icon} does nothing: to the bag`, '', `${MODS.choke.icon} does nothing: to the bag`])
    expect(onCards()[0]).toBe('14 → 18 dmg ▲, 1.7/s → 1.5/s ▼')
    // Two guns, and only on one of them does it have to go: then nobody is told it does.
    deal([{ playerId: 0, cursor: 0, gun: gun('rivetDriver', ...full) }, { playerId: 1, cursor: 0, gun: RIVET }], 'full', ['heavy', 'bounce', 'velocity'])
    expect(advice()).toEqual(['', '', ''])
    // Four that work: it lies in the bag, and says so.
    deal([{ playerId: 0, cursor: 0, gun: gun('rivetDriver', 'pierce', 'homing', 'bounce', 'split') }], 'full', ['heavy', 'bounce', 'velocity'])
    expect(notes()).toEqual(['STOWED: SWAP IT IN', '', 'STOWED: SWAP IT IN'])
    expect(advice()).toEqual(['', '', ''])
  })

  it('two with guns alike share them, and no name is needed', () => {
    deal([{ playerId: 0, cursor: 0, gun: RIVET }, { playerId: 1, cursor: 2, gun: gun('rivetDriver') }])
    expect(onCards()[0]).toBe('14 → 18 dmg ▲, 1.7/s → 1.5/s ▼')
    expect(theirs()).toEqual([])
  })

  it('in the strip there is a fight on: not a number, not a word of advice', () => {
    const seats = [{ playerId: 0, cursor: 0, gun: gun('rivetDriver', 'frost') }]
    const shown = (): string[] => all('.draft-sums, .draft-advice').map((e) => e.style.display)
    deal(seats)
    expect(shown().every((d) => d !== 'none')).toBe(true)
    expect(shown().length).toBeGreaterThan(2)
    deal(seats, 'strip')
    expect(new Set(shown())).toEqual(new Set(['none']))
    deal(seats)
    expect(shown().every((d) => d !== 'none')).toBe(true)
  })

  it('a gun nobody has seen yet, or none at all: not a word', () => {
    deal([{ playerId: 0, cursor: 0 }])
    expect(onCards()).toEqual(['', '', ''])
    deal([{ playerId: 0, cursor: 0, gun: gun('fists') }])
    expect(onCards()).toEqual(['', '', ''])
  })
})

describe('guns that are not alike', () => {
  const two = (a: number, b: number): DraftSeat[] => [{ playerId: 0, cursor: a, gun: RIVET }, { playerId: 2, cursor: b, gun: gun('scatterFunnel') }]

  it('each has a line under the cards, of the card they are on, and the cards are left alone', () => {
    deal(two(0, 2))
    expect(onCards()).toEqual(['', '', ''])
    expect(theirs()).toEqual(['P1 14 → 18 dmg ▲ 1.7/s → 1.5/s ▼', 'P3 5×7 → 7×6 dmg ▲ 29° → 36° spread ▼'])
    expect(all('.draft-theirs b').map((b) => b.style.color)).toEqual([playerColor(0), playerColor(2)])
  })

  it('it goes with the cursor, keeps its place where there is nothing to say, and comes back', () => {
    deal(two(0, 2))
    const lines = all('.draft-theirs')
    deal(two(1, 0))
    expect(theirs()).toEqual(['', 'P3 5×7 → 5×11 dmg ▲ 1.2/s → 1.1/s ▼'])
    expect(all('.draft-theirs')).toEqual(lines)
    deal(two(2, 0))
    expect(theirs()[0]).toBe('P1 14 → 3×11 dmg ▲')
  })

  it('both on one card: two lines, two sums', () => {
    deal(two(0, 0))
    expect(theirs()).toEqual(['P1 14 → 18 dmg ▲ 1.7/s → 1.5/s ▼', 'P3 5×7 → 5×11 dmg ▲ 1.2/s → 1.1/s ▼'])
  })

  it('one has chosen: the lines go with the big cards, and whoever is left has theirs on the next hand', () => {
    deal(two(0, 2))
    deal([two(0, 2)[1]], 'strip')
    expect(el.querySelector<HTMLElement>('.draft-sofa')?.style.display ?? 'none').toBe('none')
    deal([two(0, 2)[1]])
    expect(theirs()).toEqual([])
    expect(onCards()[2]).toBe('5×7 → 7×6 dmg ▲, 29° → 36° spread ▼')
  })

  it('a thumb on a card when the friend chooses: it is the same card a moment later', () => {
    deal(two(1, 0), 'full', ['bounce', 'homing', 'heavy'])
    const under = all('.draft-card')
    deal([two(1, 0)[0]], 'strip', ['bounce', 'homing', 'heavy'])
    expect(all('.draft-card')).toEqual(under)
    expect(all('.draft-card')[1]).toBe(under[1])
  })

  it('and in the strip nobody has a line', () => {
    deal(two(0, 2), 'strip')
    expect(el.querySelector<HTMLElement>('.draft-sofa')!.style.display).toBe('none')
    deal(two(0, 2))
    expect(el.querySelector<HTMLElement>('.draft-sofa')!.style.display).toBe('grid')
  })
})

describe('behind an element', () => {
  const ICE = gun('rivetDriver', 'frost')

  it('a card says that it rides every second shot, in red, and what to do', () => {
    deal([{ playerId: 0, cursor: 0, gun: ICE }], 'full', ['heavy', 'rapid', 'shock'])
    expect(notes()).toEqual(['EVERY 2ND SHOT', 'ONLY ADDS A BARE SHOT', 'EVERY 2ND SHOT'])
    const swap = `Pause, swap with ${MODS.frost.icon}`
    expect(advice()).toEqual([swap, swap, ''])
    const red = all('.draft-verdict').map((e) => e.style.color)
    expect(red[0]).toBe(red[1])
    // Two elements take turns. That is how it is meant.
    expect(red[2]).not.toBe(red[0])
  })

  it('behind three of them it is every fourth', () => {
    const three = [{ playerId: 0, cursor: 0, gun: gun('coilRepeater', 'frost', 'shock', 'incendiary') }]
    deal(three, 'full', ['heavy'])
    expect(notes()).toEqual(['EVERY 4TH SHOT'])
    deal([{ playerId: 0, cursor: 0, gun: gun('coilRepeater', 'frost', 'shock') }], 'full', ['heavy'])
    expect(notes()).toEqual(['EVERY 3RD SHOT'])
  })

  it('what is swung is not shot', () => {
    deal([{ playerId: 0, cursor: 0, gun: gun('cageRam', 'frost') }], 'full', ['heavy', 'shock', 'pierce'])
    expect(notes()).toEqual(['EVERY 2ND SWING', 'EVERY 2ND SWING', 'ONLY ADDS A BARE SWING'])
    deal([{ playerId: 0, cursor: 0, gun: gun('cageRam', 'frost') }, { playerId: 1, cursor: 0, gun: ICE }], 'full', ['heavy'])
    expect(notes()).toEqual(['EVERY 2ND SWING FOR P1, EVERY 2ND SHOT FOR P2'])
  })

  it('for one of two it says for whom, and gives no advice that is none for the other', () => {
    deal([{ playerId: 0, cursor: 0, gun: ICE }, { playerId: 1, cursor: 0, gun: RIVET }], 'full', ['heavy'])
    expect(notes()).toEqual(['EVERY 2ND SHOT FOR P1'])
    expect(advice()).toEqual([''])
    deal([{ playerId: 0, cursor: 0, gun: ICE }, { playerId: 1, cursor: 0, gun: ICE }], 'full', ['heavy'])
    expect(notes()).toEqual(['EVERY 2ND SHOT'])
    expect(advice()[0]).not.toBe('')
  })

  it('player two alone at the cards has the same advice: their gun is on the pause screen as well', () => {
    deal([{ playerId: 1, cursor: 0, gun: ICE }], 'full', ['heavy'])
    expect([notes(), advice()]).toEqual([['EVERY 2ND SHOT'], [`Pause, swap with ${MODS.frost.icon}`]])
  })

  it('and is no dud: a card for every second shot is not grey', () => {
    deal([{ playerId: 0, cursor: 0, gun: ICE }], 'full', ['heavy'])
    expect(all('.draft-card')[0].dataset.inert).toBeUndefined()
  })
})

describe('on a short stage', () => {
  const stage = (tall: (tight: boolean) => number, height = 320): void => {
    const root = el.querySelector<HTMLElement>('.draft-screen')!
    Object.defineProperty(root, 'clientHeight', { get: () => height, configurable: true })
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this === root.firstElementChild ? tall(rarity() === 'none') : 0
      },
    })
  }
  const rarity = (): string => el.querySelector<HTMLElement>('.draft-rarity')?.style.display ?? ''
  const seat = [{ playerId: 0, cursor: 0, gun: RIVET }]

  it('a hand with more to say than there is room for gives up what the frame says as well', () => {
    stage((tight) => (tight ? 300 : 350))
    deal(seat)
    expect(rarity()).toBe('none')
  })

  it('one that fits keeps it, to the last pixel', () => {
    stage(() => 320)
    deal(seat)
    expect(rarity()).toBe('')
  })

  it('judged with the clock on it, the first line to fall off the glass', () => {
    let said = ''
    stage(() => {
      said = text(el.querySelector('.draft-screen'))
      return 300
    })
    deal(seat)
    expect(said).toContain('auto-takes the highlighted card in 9s')
    expect(said).toContain('14 → 18 dmg')
  })

  it('judged anew for each hand, and never on a big stage', () => {
    let tall = 350
    stage(() => tall)
    deal(seat)
    expect(rarity()).toBe('none')
    tall = 300
    deal(seat, 'full', ['homing'])
    expect(rarity()).toBe('')
    el = document.createElement('div')
    screen = createDraftScreen(el, () => {})
    stage(() => 2000, 720)
    deal(seat)
    expect(rarity()).toBe('')
  })

  it('back from the strip it is fitted again', () => {
    stage(() => 350)
    deal(seat)
    deal(seat, 'strip')
    expect(rarity()).toBe('')
    deal(seat)
    expect(rarity()).toBe('none')
  })
})

describe('whose gun', () => {
  it('back in the game a friend’s phone knows its gun before it knows what is on it: nothing is said of it', () => {
    const w = createWorld(3, 1)
    const me = spawnPlayer(w, 0, 5, 5)
    me.playerCtl!.draft = { offer: OFFER, cursor: 0, until: 600, held: 0 }
    const seat = (): DraftSeat => localDraft(w.entities, new Set([0]), me, 0).seats[0]
    expect(seat().gun?.weapon.id).toBe('rivetDriver')
    const bag = me.loadout
    delete me.loadout
    expect(seat()).toMatchObject({ playerId: 0, cursor: 0 })
    expect(seat().gun).toBeUndefined()
    me.loadout = bag
    expect(seat().gun).toBeDefined()
    // Bare hands are known without a bag.
    me.combat!.weapon = 'fists'
    delete me.loadout
    expect(seat().gun?.weapon.id).toBe('fists')
  })
})
