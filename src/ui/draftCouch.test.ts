// @vitest-environment happy-dom
// PR #98 review: at the couch, a player who has picked is back in a live fight,
// so the draft must stop covering the shared screen. These tests run the real
// sim (a populated floor, the real exit trigger and draftSystem), feed the
// result through the same `localDraft` main.ts uses, and check the overlay.

import { describe, expect, it } from 'vitest'
import { modMaxStacks } from '../game/data/mods'
import type { Entity, WeaponMod } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { populateWorld } from '../game/populate'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { playerSpawnPoint } from '../game/spawnPlacement'
import { runTicks } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import { createWorld, tickWorld, type World } from '../game/world'
import { setupFloor } from '../game/systems/missions'
import { cardsAtTheFoot } from './hudRoom'
import { createDraftScreen, localDraft, type DraftLayout } from './draftScreen'

const run = (players: number): World => {
  const w = createWorld(7, 1)
  populateWorld(w)
  setupFloor(w)
  for (let i = 0; i < players; i++) {
    const at = playerSpawnPoint(w.level, i)
    spawnPlayer(w, i, at.x, at.y)
  }
  return deserializeWorld(serializeWorld(w))
}

const player = (w: World, id: number): Entity => w.entities.find((e) => e.playerCtl?.playerId === id)!

const takeExit = (w: World): void => {
  w.mission.exitUnlocked = true
  const p = player(w, 0)
  p.pos.x = p.prevPos.x = w.level.exit.x + 0.5
  p.pos.y = p.prevPos.y = w.level.exit.y + 0.5
  tickWorld(w, new Map())
}

const step = (w: World, cmds: Record<number, Partial<InputCmd>>): void =>
  tickWorld(w, new Map(Object.entries(cmds).map(([k, c]) => [Number(k), { ...emptyInput(), ...c }])))

/** Draw one frame the way main.ts does and return the overlay root. */
const frame = (w: World, localIds: number[], self = player(w, 0), answeredUntil = -1) => {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const screen = createDraftScreen(el, () => {})
  const d = localDraft(w.entities, new Set(localIds), self, answeredUntil)
  const layout: DraftLayout = d.inPlay ? 'strip' : 'full'
  screen.update(d.offer, d.seats, 10, layout)
  const root = el.querySelector<HTMLDivElement>('.draft-screen')!
  const cards = [...el.querySelectorAll<HTMLButtonElement>('.draft-card')]
  return { d, screen, root, cards }
}

/** Does the overlay keep the world visible and clickable outside the cards? */
const leavesWorldVisible = (root: HTMLDivElement): boolean =>
  root.style.pointerEvents === 'none' &&
  !/rgba\(6, ?8, ?14/.test(root.style.background) &&
  !/blur/.test(root.style.backdropFilter) &&
  root.style.top !== '0px' &&
  !/inset/.test(root.style.cssText)

describe('floor draft at the couch', () => {
  it('while every local player is choosing, the hand takes the whole screen', () => {
    const w = run(2)
    takeExit(w)
    const { d, screen, root, cards } = frame(w, [0, 1])
    expect(d.seats.map((s) => s.playerId)).toEqual([0, 1])
    expect(d.inPlay).toBe(false)
    expect(screen.layout).toBe('full')
    expect(root.style.display).toBe('flex')
    expect(leavesWorldVisible(root)).toBe(false)
    expect(cards).toHaveLength(3)
  })

  it('once P1 picks, P1 sees the fight: the hand becomes an undimmed click-through strip for P2', () => {
    const w = run(2)
    takeExit(w)
    step(w, { 0: { draftPick: 0 } })
    expect(player(w, 0).playerCtl!.draft).toBeUndefined()
    expect(player(w, 1).playerCtl!.draft).toBeDefined()
    // The sim keeps running while P2 dithers; the strip stays for the whole wait.
    runTicks(w, new Map([[0, { ...emptyInput(), moveX: 1 }]]), 60)
    const { d, screen, root, cards } = frame(w, [0, 1])
    expect(d.seats).toMatchObject([{ playerId: 1, cursor: 0 }])
    expect(d.inPlay).toBe(true)
    expect(screen.visible).toBe(true)
    expect(screen.layout).toBe('strip')
    expect(leavesWorldVisible(root)).toBe(true)
    // P2 can still tap a card, and the cards shrink off the playfield.
    expect(cards).toHaveLength(3)
    for (const c of cards) {
      expect(c.style.pointerEvents).toBe('auto')
      expect(parseInt(c.style.width)).toBeLessThanOrEqual(120)
    }
  })

  it('switches back and forth on the same hand without rebuilding the cards', () => {
    const w = run(2)
    takeExit(w)
    const el = document.createElement('div')
    const screen = createDraftScreen(el, () => {})
    const offer = player(w, 0).playerCtl!.draft!.offer
    screen.update(offer, [{ playerId: 0, cursor: 0 }, { playerId: 1, cursor: 0 }], 10, 'full')
    const first = el.querySelector('.draft-card')
    screen.update(offer, [{ playerId: 1, cursor: 2 }], 9, 'strip')
    expect(el.querySelector('.draft-card')).toBe(first)
    expect(screen.layout).toBe('strip')
    expect(el.querySelectorAll('.draft-card')[2].textContent).toContain('P2')
    screen.update(offer, [{ playerId: 1, cursor: 2 }], 9, 'full')
    expect(screen.layout).toBe('full')
    expect((el.querySelector('.draft-screen') as HTMLElement).style.pointerEvents).toBe('auto')
  })

  it('as a strip it says that it is in the way, and no longer once it fills the screen or is gone', () => {
    const w = run(2)
    takeExit(w)
    const el = document.createElement('div')
    document.body.appendChild(el)
    const screen = createDraftScreen(el, () => {})
    const { offer } = player(w, 0).playerCtl!.draft!
    const inTheWay = () => {
      const all = [...el.querySelectorAll<HTMLElement>('[data-hud-box]')]
      expect(cardsAtTheFoot(el), 'and what it is').toBe(all.length > 0)
      return all
    }
    screen.update(offer, [{ playerId: 1, cursor: 0 }], 10, 'full')
    expect(inTheWay()).toEqual([])
    screen.update(offer, [{ playerId: 1, cursor: 0 }], 10, 'strip')
    expect(inTheWay()).toHaveLength(1)
    // All of it, and nothing but it: the cards and the seconds, not the whole width of the glass.
    const [hand] = inTheWay()
    expect(hand.querySelectorAll('.draft-card')).toHaveLength(3)
    expect(hand.textContent).toContain('auto-takes')
    expect(hand).not.toBe(el.querySelector('.draft-screen'))
    // The same cards over everything again: there is nothing to keep clear of now.
    screen.update(offer, [{ playerId: 1, cursor: 0 }], 10, 'full')
    expect(inTheWay()).toEqual([])
    screen.update(offer, [{ playerId: 1, cursor: 0 }], 10, 'strip')
    // Another hand while the strip is up: that one, not the one before.
    screen.update([...offer].reverse(), [{ playerId: 1, cursor: 0 }], 10, 'strip')
    expect(inTheWay()).toHaveLength(1)
    expect(inTheWay()[0]).not.toBe(hand)
    screen.update(offer, [{ playerId: 1, cursor: 0 }], 10, 'full')
    expect(inTheWay()).toEqual([])
    screen.update(offer, [{ playerId: 1, cursor: 0 }], 10, 'strip')
    screen.update(null, [], 0)
    expect(inTheWay()).toEqual([])
    el.remove()
  })

  it('on the smallest phone the strip is a picture and a name, and a warning; on the next one it says more again', () => {
    const w = run(2)
    takeExit(w)
    const el = document.createElement('div')
    const screen = createDraftScreen(el, () => {})
    const words = () => [...el.querySelectorAll<HTMLElement>('.draft-card')].map((c) => [...c.children].slice(1).filter((x) => (x as HTMLElement).style.display !== 'none').map((x) => x.className))
    const [was, wasHigh] = [window.innerWidth, window.innerHeight]
    const on = (width: number, height: number, layout: DraftLayout) => {
      Object.assign(window, { innerWidth: width, innerHeight: height })
      screen.update(['explosive', 'frost', 'rapid'], [{ playerId: 1, cursor: 0 }], 10, 'full')
      screen.update(['explosive', 'frost', 'rapid'], [{ playerId: 1, cursor: 0 }], 10, layout)
      return words()
    }
    const least = [['', 'draft-name', 'draft-warn'], ['', 'draft-name'], ['', 'draft-name']]
    expect(on(568, 320, 'strip')).toEqual(least)
    expect(on(320, 568, 'strip'), 'held upright').toEqual(least)
    expect(on(740, 360, 'strip')).toEqual([['', 'draft-name', 'draft-warn'], ['', 'draft-name', 'draft-rarity'], ['', 'draft-name', 'draft-rarity']])
    expect(on(568, 320, 'full')[1]).toEqual(['', 'draft-name', 'draft-blurb', 'draft-rarity'])
    // Whose card it is stays in sight on all of them.
    expect(el.querySelector('.draft-card')!.firstElementChild!.textContent).toBe('P2')
    Object.assign(window, { innerWidth: was, innerHeight: wasHigh })
  })

  it('a remote peer who picked does not shrink this screen: only local players count', () => {
    const w = run(2)
    takeExit(w)
    step(w, { 1: { draftPick: 0 } })
    const { d, screen } = frame(w, [0])
    expect(d.inPlay).toBe(false)
    expect(screen.layout).toBe('full')
  })

  it('a dead local teammate is not "in play", so it does not shrink the hand', () => {
    const w = run(2)
    takeExit(w)
    step(w, { 1: { draftPick: 0 } })
    player(w, 1).dead = true
    const { d, screen } = frame(w, [0, 1])
    expect(d.inPlay).toBe(false)
    expect(screen.layout).toBe('full')
  })

  it('a net client that tapped (seat hidden until the host answers) with a couch partner still choosing gets the strip', () => {
    const w = run(2)
    takeExit(w)
    const self = player(w, 0)
    const { d, screen } = frame(w, [0, 1], self, self.playerCtl!.draft!.until)
    expect(d.seats.map((s) => s.playerId)).toEqual([1])
    expect(d.inPlay).toBe(true)
    expect(screen.layout).toBe('strip')
  })

  it('hides entirely when nobody local holds a hand', () => {
    const w = run(2)
    takeExit(w)
    step(w, { 0: { draftPick: 0 }, 1: { draftPick: 1 } })
    const { d, screen, root } = frame(w, [0, 1])
    expect(d.offer).toBeNull()
    expect(screen.visible).toBe(false)
    expect(root.style.display).toBe('none')
  })
})

describe('one row of cards, two guns', () => {
  const arm = (p: Entity, weapon: string, mods: WeaponMod[] = []): void => {
    p.loadout = { inventory: [{ itemId: weapon, qty: 1, mods }], activeSlot: 0 }
    p.combat!.weapon = weapon
  }
  const notes = (card: HTMLElement): string[] => [...card.querySelectorAll('.draft-verdict')].map((n) => n.textContent!)
  const greyed = (card: HTMLElement): boolean => card.style.opacity === '0.6'
  /** Deal `offer` to a rivet driver and a ram, and draw it. */
  const table = (offer: string[], players = 2) => {
    const w = run(players)
    takeExit(w)
    arm(player(w, 0), 'rivetDriver')
    arm(player(w, 1), 'cageRam')
    for (let id = 0; id < players; id++) player(w, id).playerCtl!.draft!.offer = offer
    return w
  }

  it('what is a dud for one of them says for whom, and is not greyed for the other', () => {
    const { cards } = frame(table(['pierce', 'choke', 'overload']), [0, 1])
    expect(cards.map(notes)).toEqual([['NO EFFECT FOR P2'], ['NO EFFECT'], []])
    expect(cards.map(greyed)).toEqual([false, true, false])
  })

  it('what is the same for both is said once, as to one player', () => {
    const w = table(['choke', 'pierce', 'overload'])
    arm(player(w, 1), 'rivetDriver')
    const { cards } = frame(w, [0, 1])
    expect(cards.map(notes)).toEqual([['NO EFFECT ON THIS WEAPON'], [], []])
    expect(greyed(cards[0])).toBe(true)
  })

  it('the one who is still choosing reads about their own gun, not about the one who is not', () => {
    const w = table(['pierce', 'choke', 'overload'])
    step(w, {})
    step(w, { 0: { draftPick: 2 } })
    const { d, cards } = frame(w, [0, 1])
    expect(d.seats.map((s) => s.playerId)).toEqual([1])
    expect(notes(cards[0])).toEqual(['NO EFFECT ON MELEE'])
    expect(greyed(cards[0])).toBe(true)
  })

  it('a warning stands as long as it is true for anybody here', () => {
    const warned = (weapons: string[]): boolean => {
      const w = table(['explosive', 'pierce', 'overload'])
      weapons.forEach((g, id) => arm(player(w, id), g))
      return !!frame(w, [0, 1]).cards[0].querySelector('.draft-warn')
    }
    expect([warned(['rivetDriver', 'fists']), warned(['fists', 'rivetDriver']), warned(['fists', 'fists'])]).toEqual([true, true, false])
  })

  it('a card that spoils the ram is no dud: it is not grey, and it says so in red', () => {
    const note = (card: HTMLElement) => card.querySelector<HTMLElement>('.draft-verdict')!
    const w = table(['bulk', 'choke', 'overload'])
    const beside = note(frame(w, [0, 1]).cards[0])
    arm(player(w, 0), 'cageRam')
    const both = frame(w, [0, 1]).cards
    expect([beside.textContent, note(both[0]).textContent]).toEqual(['ONLY LOWERS DAMAGE FOR P2', 'ONLY LOWERS DAMAGE'])
    expect(both.map(greyed)).toEqual([false, true, false])
    expect([beside, note(both[0]), note(both[1])].map((n) => n.style.color)).toEqual(['#ffb39e', '#ffb39e', '#c8c8d2'])
  })

  it('three at one screen: the two who would get nothing are named together', () => {
    const w = table(['pierce', 'choke', 'overload'], 3)
    arm(player(w, 2), 'cageRam')
    expect(notes(frame(w, [0, 1, 2]).cards[0])).toEqual(['NO EFFECT FOR P2, P3'])
  })

  it('in the strip there is a fight behind them: no names, and no taller for it', () => {
    const w = table(['pierce', 'choke', 'overload'], 3)
    arm(player(w, 2), 'rivetDriver')
    step(w, {})
    step(w, { 0: { draftPick: 2 } })
    const { screen, cards } = frame(w, [0, 1, 2])
    expect(screen.layout).toBe('strip')
    const shown = (card: HTMLElement) => [...card.querySelectorAll<HTMLElement>('.draft-verdict')].filter((n) => n.style.display !== 'none').map((n) => n.textContent)
    // Pierce is a dud for the ram alone; a choke for both, and that is still said.
    expect(cards.map(shown)).toEqual([[], ['NO EFFECT'], []])
    expect(cards.map(greyed)).toEqual([false, true, false])
  })

  it('and the names are back when the one who was fighting has fallen, and all have the screen again', () => {
    const w = table(['pierce', 'choke', 'overload'], 3)
    arm(player(w, 2), 'rivetDriver')
    const el = document.createElement('div')
    const screen = createDraftScreen(el, () => {})
    const { offer, seats } = localDraft(w.entities, new Set([1, 2]), undefined, -1)
    const note = (): string => {
      const n = el.querySelector<HTMLElement>('.draft-verdict')!
      return n.style.display === 'none' ? 'hidden' : n.textContent!
    }
    const seen = (['full', 'strip', 'full'] as const).map((layout) => {
      screen.update(offer, seats, 9, layout)
      return note()
    })
    expect(seen).toEqual(['NO EFFECT FOR P2', 'hidden', 'NO EFFECT FOR P2'])
  })

  it('stowed for one and maxed for the other: two short lines, each with its name', () => {
    const w = table(['pierce', 'choke', 'overload'])
    const full = ['bounce', 'split', 'frost', 'homing'].map((id) => ({ id, stacks: 1 }))
    arm(player(w, 0), 'rivetDriver', full)
    arm(player(w, 1), 'rivetDriver', [{ id: 'pierce', stacks: modMaxStacks('pierce') }])
    const { cards } = frame(w, [0, 1])
    expect(notes(cards[0])).toEqual(['STOWED FOR P1', 'ALREADY MAXED FOR P2'])
    expect(greyed(cards[0])).toBe(true)
  })

  it('a guest’s phone, or a friend’s, never speaks of a gun that is not at this screen', () => {
    const { cards } = frame(table(['pierce', 'choke', 'overload']), [1], undefined)
    expect(notes(cards[0])).toEqual(['NO EFFECT ON MELEE'])
  })

  it('the cards are drawn anew only when what they say has changed', () => {
    const w = table(['pierce', 'choke', 'overload'])
    const el = document.createElement('div')
    const screen = createDraftScreen(el, () => {})
    const show = (): Element => {
      const d = localDraft(w.entities, new Set([0, 1]), player(w, 0), -1)
      screen.update(d.offer, d.seats, 10, 'full')
      return el.querySelector('.draft-card')!
    }
    const first = show()
    step(w, {})
    step(w, { 1: { moveX: 1 } })
    expect(show()).toBe(first)
    arm(player(w, 1), 'rivetDriver')
    expect(show()).not.toBe(first)
  })
})
