// @vitest-environment happy-dom
// Odile presses pause because the kettle has gone. Bram, who has asked four times which
// of the guns has the magnet on it, finally gets to look, and it turns out to have been
// his. By the time the tea is there he has had it at the front, at the back, and at the
// front again. Then the station moves, and every one of those had better come out right.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HostSession } from '../app/hostSession'
import type { InputCmd } from '../game/types'
import { emptyInput } from '../game/types'
import { MODS } from '../game/data/mods'
import { spawnPlayer } from '../game/player'
import { mulberry32 } from '../game/rng'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { weaponStack } from '../game/systems/inventory'
import { arm, expectWorldEqual, walledRoom, worldFromRows } from '../game/testkit'
import { tickWorld } from '../game/world'
import { createGamepadCoop } from '../input/gamepadCoop'
import { BLINK } from '../input/lostSeats'
import { createSwapQueues, withCoopSwaps, withModSwaps } from '../input/modSwapQueue'
import { playerColor } from '../render/playerIdentity'
import { createPauseOverlay } from './pauseOverlay'

const [A, B, START, UP, DOWN, LEFT, RIGHT] = [0, 1, 9, 12, 13, 14, 15]
const TICK = 34

let ms = 0
let frames: Map<number, () => void>
let handles = 0

beforeEach(() => {
  ms = 5000
  frames = new Map()
  vi.spyOn(performance, 'now').mockImplementation(() => ms)
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => (frames.set(++handles, cb), handles))
  vi.stubGlobal('cancelAnimationFrame', (h: number) => void frames.delete(h))
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get(this: HTMLElement) {
      return this.closest('[style*="display: none"]') ? null : this.parentElement
    },
  })
})
afterEach(() => {
  document.body.replaceChildren()
  delete (HTMLElement.prototype as { offsetParent?: unknown }).offsetParent
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

interface Fake {
  id: string
  held: Set<number>
}
const shown = (f: Fake, index: number): Gamepad =>
  ({
    index,
    id: f.id,
    connected: true,
    mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: f.held.has(i), touched: f.held.has(i), value: f.held.has(i) ? 1 : 0 })),
  }) as unknown as Gamepad

/** What is on whose gun when the kettle goes. */
const GUNS: [weapon: string, mods: string[]][] = [
  ['coilRepeater', ['heavy', 'homing', 'lifesteal', 'pierce']],
  ['rivetDriver', ['split', 'rapid', 'shock']],
  ['cageRam', ['frost', 'heavy', 'overload', 'rapid', 'bulk']],
  ['scatterFunnel', ['velocity', 'incendiary']],
]

/** An empty room, a sofa, and the card, wired as main.ts wires them. */
const sofa = (names: string[], guns = GUNS) => {
  const list: (Fake | null)[] = []
  const all = names.map((id): Fake => ({ id, held: new Set() }))
  const look = (): (Gamepad | null)[] => list.map((f, i) => f && shown(f, i))
  vi.stubGlobal('navigator', { getGamepads: look })
  const queues = createSwapQueues()
  const live = (): boolean => !session.isPaused
  const coop = createGamepadCoop(look)
  const session: HostSession = new HostSession(1, withModSwaps({ sample: () => ({ ...emptyInput(), aimX: 0 }) }, queues.own, live), withCoopSwaps(coop, queues, live))
  const room = worldFromRows(walledRoom(24, 12))
  spawnPlayer(room, 0, 5.5, 5.5)
  session.resume(room)
  const tape: Map<number, InputCmd>[] = []
  session.onTickInputs = (inputs) => void tape.push(new Map([...inputs].map(([k, v]) => [k, { ...v }])))
  const overlay = createPauseOverlay(document.body, {
    onResume: () => void (session.isPaused = false),
    onMainMenu: () => {},
    modSwaps: queues.own,
    crew: {
      queues,
      beside: () => session.beside,
      openedBy: () => session.pausedBy,
      playerOf: (pad) => coop.debug().find((p) => p.padIndex === pad)?.slot,
    },
  })
  const draw = (tick: boolean): void => {
    ms += TICK / 2
    if (tick) session.tick()
    const view = session.renderView()
    overlay.update(session.isPaused, view)
    coop.update(view)
    const due = [...frames.values()]
    frames.clear()
    for (const f of due) f()
  }
  const wait = (total = TICK): void => {
    for (let t = 0; t < total; t += TICK) for (const tick of [false, true]) draw(tick)
  }
  const press = (f: Fake, ...buttons: number[]): void => {
    for (const button of buttons) {
      f.held.add(button)
      wait()
      f.held.delete(button)
      wait()
    }
  }
  const sit = (f: Fake, button = A): void => {
    list.push(f)
    press(f, button)
  }
  wait()
  for (const f of all) sit(f)
  const body = (slot: number) => session.world.entities.find((e) => e.playerCtl?.playerId === slot)!
  const equip = (slot: number, [weapon, mods] = guns[slot]): void => {
    arm(body(slot), weapon).mods = mods.map((id) => ({ id, stacks: 1 }))
  }
  for (let slot = 0; slot < Math.max(1, names.length); slot++) equip(slot)
  tape.length = 0
  const cards = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.sf-crew__gun')]
  const card = (slot: number): HTMLElement => cards().find((c) => c.dataset.seat === String(slot))!
  const chips = (slot: number): HTMLButtonElement[] => [...card(slot).querySelectorAll<HTMLButtonElement>('button[data-i]')]
  return {
    session, coop, queues, all, tape, wait, press, sit, body, equip, cards, card, chips,
    /** The order on the card. */
    seen: (slot: number) => chips(slot).map((c) => Object.values(MODS).find((m) => m.name === c.title.split(' (')[0])!.id),
    /** The order in the gun. */
    has: (slot: number) => weaponStack(body(slot))!.mods!.map((m) => m.id),
    /** Which chip that player's ring is on, by its place in the row. */
    at: (slot: number) => chips(slot).findIndex((c) => c.style.outline !== ''),
    words: (slot: number) => card(slot).querySelector('.sf-crew__head')!.textContent,
    focus: () => [...document.querySelectorAll<HTMLElement>('.sf-pause__btn')].find((b) => b.style.boxShadow !== '')?.textContent,
    now: () => JSON.stringify(serializeWorld(session.world)),
    out: (f: Fake): void => void (list[list.indexOf(f)] = null),
    stop: (): void => {
      session.isPaused = true
      wait()
    },
  }
}
const two = () => sofa(['odile', 'bram'])

describe('whose gun is on the card', () => {
  it.each([[[]], [['odile']]])('alone, with %j: the one long card, as ever, and its strip', (names) => {
    const r = sofa(names)
    r.stop()
    expect(r.cards()).toHaveLength(0)
    expect(document.querySelector<HTMLElement>('.sf-pause__card')!.style.display).toBe('')
    expect(document.querySelectorAll('.sf-pause__strip button[data-i]')).toHaveLength(4)
  })

  it.each([2, 3, 4])('%i on the sofa: a card each, by name and in the colour of their ring', (n) => {
    const r = sofa(['odile', 'bram', 'cass', 'dov'].slice(0, n))
    r.stop()
    expect(r.cards().map((c) => c.dataset.seat)).toEqual(['0', '1', '2', '3'].slice(0, n))
    for (let slot = 0; slot < n; slot++) {
      expect(r.card(slot).querySelector('.sf-crew__who')!.textContent).toBe(`P${slot + 1}`)
      expect(r.card(slot).style.getPropertyValue('--who')).toBe(playerColor(slot))
      expect(r.chips(slot)).toHaveLength(GUNS[slot][1].length)
    }
    expect(r.words(1)).toBe('P2Rivet Driver14 dmg2/s')
    expect(document.querySelectorAll('.sf-pause__strip button[data-i]')).toHaveLength(0)
    expect((document.querySelector('.sf-pause__card') as HTMLElement).style.display).toBe('none')
  })

  it('whoever pressed Start has theirs at the top, whoever it was the last time', () => {
    const r = sofa(['odile', 'bram', 'cass'])
    const top = (): string | undefined => r.cards().find((c) => c.style.order === '-1')?.dataset.seat
    for (const [f, seat] of [[1, '1'], [2, '2'], [0, '0'], [1, '1']] as const) {
      r.press(r.all[f], START)
      expect(r.session.isPaused).toBe(true)
      expect(top()).toBe(seat)
      r.press(r.all[f], START)
      expect(r.session.isPaused).toBe(false)
    }
    r.stop() // Escape, a call, a controller gone dark: nobody in particular
    expect(top()).toBeUndefined()
  })

  it('somebody who sits down while it is up gets a card, and one whose controller goes dark keeps theirs', () => {
    const r = two()
    r.stop()
    const cass: Fake = { id: 'cass', held: new Set() }
    r.sit(cass, 2) // not with A: that is Resume, for whoever presses it
    expect(r.cards().map((c) => c.dataset.seat)).toEqual(['0', '1', '2'])
    r.out(r.all[1])
    r.wait((BLINK + 5) * TICK)
    expect(r.cards().map((c) => c.dataset.seat)).toEqual(['0', '1', '2'])
  })

  it('alone, and then somebody sits down beside you: the long card and its strip make way for two', () => {
    const r = sofa(['odile'])
    r.stop()
    const long = (): number => document.querySelectorAll('.sf-pause__strip button[data-i]').length
    expect([r.cards().length, long()]).toEqual([0, 4])
    r.sit({ id: 'bram', held: new Set() }, 2)
    expect([r.cards().length, long()]).toEqual([2, 0])
  })

  it('a body from a saved run that nobody has sat down in is not a player', () => {
    const r = sofa(['odile'])
    spawnPlayer(r.session.world, 1, 7.5, 5.5)
    r.stop()
    expect(r.cards()).toHaveLength(0)
  })

  it('no mods, no gun, or on the floor: the card says so, and there is nothing to stand on', () => {
    const r = sofa(['odile', 'bram', 'cass', 'dov'])
    r.equip(1, ['rivetDriver', []])
    const cass = r.body(2)
    cass.combat!.weapon = 'fists'
    cass.loadout!.inventory = []
    const dov = r.body(3)
    dov.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    dov.health!.hp = 0
    r.stop()
    const none = (slot: number): boolean => r.card(slot).querySelector<HTMLElement>('.sf-crew__none')!.style.display !== 'none'
    expect([0, 1, 2].map(none)).toEqual([false, true, true])
    expect(r.words(1)).toContain('Rivet Driver')
    expect(r.words(3)).toMatch(/^P4P4 is back up in \d+s$/)
    expect(r.card(3).dataset.out).toBe('')
    for (const who of [1, 2, 3]) {
      r.press(r.all[who], UP, RIGHT, A)
      expect([0, 1, 2, 3].map(r.at)).toEqual([-1, -1, -1, -1])
      r.stop()
    }
  })

  it('on their feet again they can have it back in their hands', () => {
    const r = two()
    const bram = r.body(1)
    bram.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    r.stop()
    r.press(r.all[1], UP)
    expect(r.at(1)).toBe(-1)
    delete bram.playerCtl!.downed
    r.wait()
    r.press(r.all[1], UP)
    expect(r.at(1)).toBe(0)
    bram.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    r.wait()
    expect(r.at(1)).toBe(-1)
  })

  it('whoever falls with a mod in their hand has let go of it when they get up', () => {
    const r = two()
    const bram = r.body(1)
    r.stop()
    r.press(r.all[1], UP, A)
    bram.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    r.wait()
    delete bram.playerCtl!.downed
    r.wait()
    r.press(r.all[1], UP, RIGHT, A)
    expect(r.queues.of(1).pending()).toHaveLength(0)
  })

  it('one of two is gone for good: the other has the long card, and the buttons to themselves', () => {
    const r = two()
    const [odile] = r.all
    r.stop()
    r.press(odile, UP) // she stands on her own gun, and then there is no card to stand on
    r.session.world.entities.splice(r.session.world.entities.indexOf(r.body(1)), 1)
    r.wait()
    expect(document.querySelector<HTMLElement>('.sf-crew')!.dataset.n).toBe('1')
    r.press(odile, RIGHT)
    expect(r.focus()).toBe('Main menu')
  })
})

describe('a controller and its own chips', () => {
  it('up or down goes there and back; the buttons keep the ring they all share', () => {
    const r = two()
    const [odile, bram] = r.all
    r.stop()
    expect(r.focus()).toBe('Resume')
    r.press(bram, UP)
    expect(r.at(1)).toBe(0)
    expect(r.chips(1)[0].style.outline).toContain(playerColor(1))
    r.press(bram, LEFT)
    expect(r.at(1)).toBe(2)
    r.press(bram, RIGHT, RIGHT)
    expect(r.at(1)).toBe(1)
    expect(r.focus()).toBe('Resume')
    r.press(odile, RIGHT) // on the buttons, for everybody who is still there
    expect(r.focus()).toBe('Main menu')
    expect(r.at(1)).toBe(1)
    r.press(bram, DOWN)
    expect(r.at(1)).toBe(-1)
    r.press(bram, LEFT)
    expect(r.focus()).toBe('Resume')
    r.press(bram, DOWN)
    expect(r.at(1)).toBe(0)
  })

  it('says which mod that is, and gives the numbers with it', () => {
    const r = two()
    r.stop()
    r.press(r.all[1], UP, RIGHT)
    expect(r.words(1)).toMatch(/^P2⚡ Rapid Fire14 dmg2\/s$/)
    expect(r.words(0)).toContain('Coil Repeater')
  })

  it('says how many of it, that it is only in the bag, and what is wrong with it', () => {
    const r = sofa(['odile', 'bram', 'cass'])
    r.equip(1, ['rivetDriver', ['split', 'rapid', 'shock', 'pierce', 'frost']])
    weaponStack(r.body(1))!.mods![1].stacks = 3
    r.equip(2, ['cageRam', ['homing', 'frost']])
    r.stop()
    r.press(r.all[1], UP)
    expect(r.words(1)).toMatch(/^P2✳️ Splinter\d/)
    r.press(r.all[1], RIGHT)
    expect(r.words(1)).toMatch(/^P2⚡ Rapid Fire ×3\d/)
    r.press(r.all[1], LEFT, LEFT) // round the end: the fifth, and the gun has room for four
    expect(r.words(1)).toMatch(/^P2❄️ Cryo Roundsin the bag\d/)
    r.press(r.all[2], UP)
    expect(r.words(2)).toMatch(/^P3🧲 Homingno effect on melee\d/)
  })

  it('left and right at once is neither, and walking off puts back what was in the hand', () => {
    const r = two()
    const bram = r.all[1]
    r.stop()
    r.press(bram, UP, RIGHT)
    for (const b of [LEFT, RIGHT]) bram.held.add(b)
    r.wait()
    bram.held.clear()
    r.wait()
    expect(r.at(1)).toBe(1)
    r.press(bram, A, DOWN, UP, RIGHT, RIGHT, A)
    expect(r.queues.of(1).pending()).toHaveLength(0)
  })

  it('two at once, and neither loses their place', () => {
    const r = two()
    const [odile, bram] = r.all
    r.stop()
    r.press(odile, UP)
    r.press(bram, UP)
    // Both thumbs in the same breath.
    odile.held.add(RIGHT)
    bram.held.add(LEFT)
    r.wait()
    odile.held.clear()
    bram.held.clear()
    r.wait()
    expect([r.at(0), r.at(1)]).toEqual([1, 2])
    r.press(odile, A)
    r.press(bram, A)
    r.press(odile, RIGHT)
    r.press(bram, LEFT)
    r.press(odile, A)
    expect(r.seen(0)).toEqual(['heavy', 'lifesteal', 'homing', 'pierce'])
    expect(r.seen(1)).toEqual(['split', 'rapid', 'shock'])
    r.press(bram, A)
    r.press(odile, B)
    r.wait(TICK * 3)
    expect(r.has(0)).toEqual(['heavy', 'lifesteal', 'homing', 'pierce'])
    expect(r.has(1)).toEqual(['split', 'shock', 'rapid'])
  })

  it('B puts a chip back, and only the next one resumes', () => {
    const r = two()
    const bram = r.all[1]
    r.stop()
    r.press(bram, UP, A)
    r.press(bram, B)
    expect(r.session.isPaused).toBe(true)
    expect(r.at(1)).toBe(0)
    r.press(bram, RIGHT, A) // the first of two again, not the second
    expect(r.queues.of(1).pending()).toHaveLength(0)
    r.press(bram, B, B)
    expect(r.session.isPaused).toBe(false)
    expect(r.has(1)).toEqual(['split', 'rapid', 'shock'])
  })

  it('opened again, it stands on Resume with nothing in its hand', () => {
    const r = two()
    const bram = r.all[1]
    r.press(bram, START, UP, RIGHT, A, START)
    expect(r.session.isPaused).toBe(false)
    r.press(bram, START)
    expect(r.at(1)).toBe(-1)
    r.press(bram, UP, A)
    expect(r.queues.of(1).pending()).toHaveLength(0)
  })

  it('nothing it can press moves a chip of anybody else', () => {
    const r = sofa(['odile', 'bram', 'cass'])
    const rng = mulberry32(1227)
    const own = [r.has(0), r.has(2)]
    r.stop()
    let moved = 0
    for (let i = 0; i < 400; i++) {
      r.press(r.all[1], rng.pick([UP, DOWN, LEFT, RIGHT, A, A, B, 2, 3]))
      moved += r.queues.of(1).pending().length
      if (!r.session.isPaused) r.stop()
      expect([r.queues.own.pending(), r.queues.of(2).pending()].flat()).toEqual([])
      expect([r.at(0), r.at(2)]).toEqual([-1, -1])
    }
    expect(moved).toBeGreaterThan(10)
    expect([r.has(0), r.has(2)]).toEqual(own)
    expect([...r.has(1)].sort()).toEqual(['rapid', 'shock', 'split'])
  })

  it('a finger reaches them all, and one in the dark too, who stays as they stood', () => {
    const r = two()
    r.body(1).facing = 2
    r.out(r.all[1])
    r.wait((BLINK + 5) * TICK)
    r.body(1).facing = 2
    r.stop()
    r.chips(1)[0].click()
    r.wait()
    r.chips(1)[2].click()
    r.chips(0)[3].click()
    r.wait()
    r.chips(0)[0].click()
    r.wait()
    expect(r.seen(1)).toEqual(['shock', 'rapid', 'split'])
    r.session.isPaused = false
    r.wait(TICK * 3)
    expect(r.has(1)).toEqual(['shock', 'rapid', 'split'])
    expect(r.has(0)).toEqual(['pierce', 'homing', 'lifesteal', 'heavy'])
    expect(r.body(1).facing).toBe(2)
  })
  it('dark with a chip in its hand: nobody else’s A sets it down, and a finger can', () => {
    const r = sofa(['odile', 'bram', 'cass'])
    const [odile, bram, cass] = r.all
    r.press(odile, START)
    r.press(bram, UP, A, RIGHT)
    r.out(bram)
    r.wait((BLINK + 5) * TICK)
    for (const f of [odile, cass]) r.press(f, UP, A, RIGHT, A, A, DOWN)
    expect(r.queues.of(1).pending()).toEqual([])
    expect(r.at(1)).toBe(1)
    r.chips(1)[2].click()
    r.wait()
    expect(r.seen(1)).toEqual(['shock', 'rapid', 'split'])
    // And with the pause over it is in nobody's hand.
    r.chips(1)[0].click()
    r.press(odile, START)
    r.wait(TICK * 3)
    r.press(odile, START)
    r.chips(1)[1].click()
    r.wait()
    expect(r.queues.of(1).pending()).toEqual([])
    expect(r.has(1)).toEqual(['shock', 'rapid', 'split'])
  })

})

describe('what they saw is what they get', () => {
  /** Everybody at once and at random, once they have all found their own row. */
  const fiddle = (r: ReturnType<typeof sofa>, seed: number, presses: number): void => {
    const rng = mulberry32(seed)
    for (const f of r.all) r.press(f, UP)
    for (let i = 0; i < presses; i++) {
      for (const f of r.all) if (rng.chance(0.7)) f.held.add(rng.pick([LEFT, RIGHT, RIGHT, A, A]))
      r.wait()
      for (const f of r.all) f.held.clear()
      r.wait()
    }
  }

  it.each([1, 2, 3, 4, 5, 6])('all of them move theirs about in one pause: the guns end as the cards did (%i)', (seed) => {
    const r = sofa(['odile', 'bram', 'cass', 'dov'])
    r.stop()
    const still = r.now()
    fiddle(r, seed, 60)
    const shownIds = [0, 1, 2, 3].map(r.seen)
    const moves = [0, 1, 2, 3].map((slot) => r.queues.of(slot).pending().length)
    expect(Math.max(...moves)).toBeGreaterThan(2)
    expect(r.now()).toBe(still) // the station has not heard of any of it yet
    r.session.isPaused = false
    r.wait(TICK * 20)
    for (const slot of [0, 1, 2, 3]) expect(r.queues.of(slot).pending()).toHaveLength(0)
    r.stop()
    expect([0, 1, 2, 3].map(r.seen)).toEqual(shownIds)
    expect([0, 1, 2, 3].map((s) => [...r.has(s)].sort())).toEqual(GUNS.map(([, m]) => [...m].sort()))
  })

  it.each([0, 1])('both have moved theirs, and controller %i stops it again in that very breath: the rest of both waits', (whose) => {
    const r = two()
    const [odile, bram] = r.all
    r.press(odile, START)
    for (const f of [odile, bram]) r.press(f, UP, A, RIGHT, A, RIGHT, A, LEFT, LEFT, A)
    const end = [0, 1].map(r.seen)
    expect([r.queues.own, r.queues.of(1)].map((q) => q.pending().length)).toEqual([2, 2])
    for (let i = 0; i < 6; i++) {
      // On, and off again as fast as a thumb can.
      r.press(r.all[whose], START)
      if (!r.session.isPaused) r.press(r.all[whose], START)
      if (r.session.isPaused) expect([0, 1].map(r.seen), `go ${i}`).toEqual(end)
    }
    expect([r.queues.own, r.queues.of(1)].flatMap((q) => q.pending())).toEqual([])
    if (!r.session.isPaused) r.stop()
    expect([0, 1].map(r.seen)).toEqual(end)
    expect([0, 1].map(r.has)).toEqual(end)
  })

  it.each([0, 1])('one move each, and Start by controller %i on the very tick it would have gone', (whose) => {
    const r = two()
    r.stop()
    r.queues.own.push(0, 1)
    r.queues.of(1).push(0, 1)
    r.session.isPaused = false
    r.press(r.all[whose], START)
    expect(r.session.isPaused).toBe(true)
    expect([0, 1].map((slot) => r.queues.of(slot).pending().length)).toEqual([1, 1])
    r.press(r.all[whose], START)
    r.wait(TICK * 3)
    expect([0, 1].map(r.has)).toEqual([['homing', 'heavy', 'lifesteal', 'pierce'], ['rapid', 'split', 'shock']])
  })

  it('the numbers on the card go with the order on it', () => {
    const r = sofa(['odile', 'bram'], [GUNS[0], ['cageRam', ['frost', 'heavy', 'shock', 'bulk']]])
    const bram = r.all[1]
    r.stop()
    const before = r.words(1)
    r.press(bram, UP, A, RIGHT, A, UP)
    const after = r.words(1)
    expect(after).not.toBe(before)
    r.session.isPaused = false
    r.wait(TICK * 3)
    r.stop()
    expect(r.words(1)).toBe(after)
  })

  it('a recording of it plays back to the same station, byte for byte', () => {
    const r = sofa(['odile', 'bram', 'cass'])
    const start = JSON.parse(r.now()) as Parameters<typeof deserializeWorld>[0]
    r.stop()
    fiddle(r, 7, 40)
    r.session.isPaused = false
    r.wait(TICK * 20)
    const again = deserializeWorld(start)
    const swaps = r.tape.flatMap((inputs) => [...inputs].flatMap(([slot, c]) => (c.modSwap === undefined ? [] : [slot])))
    expect(new Set(swaps)).toEqual(new Set([0, 1, 2]))
    for (const inputs of r.tape) tickWorld(again, inputs)
    expectWorldEqual(again, r.session.world)
  })

  it('a new run does not get what was meant for the old gun', () => {
    const r = two()
    r.stop()
    r.press(r.all[1], UP, A, RIGHT, A)
    r.chips(0)[0].click()
    r.chips(0)[1].click()
    r.queues.clear()
    expect([r.queues.own.pending(), r.queues.of(1).pending()]).toEqual([[], []])
    r.wait()
    expect(r.seen(1)).toEqual(['split', 'rapid', 'shock'])
  })
})
