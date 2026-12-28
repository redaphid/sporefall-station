// @vitest-environment happy-dom
// Odile, Bram, Cass and Dov, one sofa, and a run that has just ended on all of them.
// Dov has been out of it since the third floor and would like it known that it was not
// the hound. The last screen is where that sort of thing gets settled, so it had better
// have been paying attention the whole evening.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEventLog } from '../app/eventLog'
import type { RenderView } from '../app/session'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { applyDamage } from '../game/systems/combat'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { tickWorld } from '../game/world'
import { playerColor } from '../render/playerIdentity'
import { createCrewLast, createStands } from './crewLast'
import { createScreens } from './screens'

const GUNS: [weapon: string, name: string, mods: string[]][] = [
  ['coilRepeater', 'Coil Repeater', ['heavy', 'homing']],
  ['rivetDriver', 'Rivet Driver', ['split', 'rapid', 'shock']],
  ['cageRam', 'Cage Ram', ['frost', 'heavy', 'pierce']],
  ['scatterFunnel', 'Scatter Funnel', []],
]

beforeEach(() => document.body.replaceChildren())
afterEach(() => vi.restoreAllMocks())

/** A room with nobody else in it, and the real last screen, wired as main.ts wires it.
 * `here` is who holds a controller besides the first. */
const evening = (n: number, here = Array.from({ length: n - 1 }, (_, i) => i + 1)) => {
  const mount = document.createElement('div')
  document.body.replaceChildren(mount)
  const thumb = vi.fn((key: string) => `data:,${key}`)
  const screens = createScreens(mount, () => {}, undefined, () => {}, thumb, () => {}, thumb)
  let w = worldFromRows(walledRoom(40, 12))
  let log = createEventLog()
  let epoch = 1
  let first: Entity
  const seats = (): void => {
    for (let slot = 0; slot < n; slot++) {
      const e = spawnPlayer(w, slot, 4.5 + slot * 9, 5.5) // too far apart to help each other up
      arm(e, GUNS[slot][0]).mods = GUNS[slot][2].map((id) => ({ id, stacks: 1 }))
      if (slot === 0) first = e
    }
  }
  seats()
  let sofa = here
  const body = (slot: number): Entity => w.entities.find((e) => e.playerCtl?.playerId === slot)!
  const draw = (): void =>
    screens.update({
      entities: w.entities, events: w.events, eventLog: log.entries, tick: w.tick, runEpoch: epoch, level: w.level, floor: w.floor, missionText: '',
      gameOver: w.gameOver, self: first, mode: w.mode, ...(sofa.length && { sofa }), went: w.went,
    } as unknown as RenderView)
  /** One tick of the game with `blows` landing in it, and two frames of it. */
  const blind = (...blows: (() => void)[]): void => {
    tickWorld(w, new Map(Array.from({ length: n }, (_, slot) => [slot, { ...emptyInput(), aimX: 0 }])))
    for (const blow of blows) blow()
    log.afterTick(w.tick, w.events)
  }
  const tick = (...blows: (() => void)[]): void => {
    blind(...blows)
    draw()
    draw()
  }
  /** `who` (a creature, or a seat) takes this much off that seat. */
  const bite = (slot: number, who: string | number, hp: number) => (): void => {
    const by = typeof who === 'number' ? body(who) : spawnNpc(w, who, 1.5, 1.5)
    const e = body(slot)
    e.health!.iframes = 0
    applyDamage(w, e, hp, by.pos.x, by.pos.y, 0, by.id)
    if (typeof who !== 'number') w.entities.splice(w.entities.indexOf(by), 1)
  }
  const cards = (): HTMLElement[] => [...mount.querySelectorAll<HTMLElement>('.sf-last__one')]
  const card = (slot: number): HTMLElement | undefined => cards().find((c) => c.dataset.seat === String(slot))
  const up = (el: HTMLElement | null): boolean => !!el && !el.closest('[style*="display: none"], [style*="display:none"]')
  tick()
  return {
    get w() { return w },
    mount, body, tick, blind, bite, cards, card, draw, thumb,
    el: mount.querySelector<HTMLElement>('[data-role="crew-last"]')!,
    who: (slot: number) => [...card(slot)!.querySelectorAll('[data-culprit]')].map((r) => `${r.querySelector('.sf-last__name')!.textContent} ${r.querySelector('.sf-last__hp')!.textContent}`),
    gun: (slot: number) => card(slot)!.querySelector('.sf-last__gun')!.textContent,
    mods: (slot: number) => [...card(slot)!.querySelectorAll<HTMLElement>('[data-mod-id]')].map((m) => m.dataset.modId),
    lone: () => ({ gun: up(mount.querySelector('.sf-gun-brief')), got: up(mount.querySelector('[data-role="what-got-you"]')) }),
    line: () => mount.querySelector('#stats')!.textContent,
    up: (slot: number): void => {
      const e = body(slot)
      e.playerCtl!.downed = undefined
      e.health!.hp = e.health!.max
    },
    seat: (slots: number[]): void => void (sofa = slots),
    again: (): void => {
      w = worldFromRows(walledRoom(40, 12))
      log = createEventLog()
      epoch += 1
      seats()
      tick()
    },
  }
}

describe('the run is over for both of them', () => {
  it('each has their own gun, their own mods, and whoever it was', () => {
    const e = evening(2)
    e.tick(e.bite(0, 'brute', 30), e.bite(1, 'sporeling', 25))
    e.tick(e.bite(0, 'gloamhound', 999))
    expect(e.cards()).toHaveLength(0) // Bram is still on his feet
    e.tick(e.bite(1, 'robot', 40))
    e.tick(e.bite(1, 'sporeling', 999))
    e.tick()
    expect(e.w.gameOver).toBe(true)
    expect(e.cards().map((c) => c.dataset.seat)).toEqual(['0', '1'])
    expect([e.gun(0), e.gun(1)]).toEqual(['Coil Repeater', 'Rivet Driver'])
    expect([e.mods(0), e.mods(1)]).toEqual([GUNS[0][2], GUNS[1][2]])
    const max = e.w.entities.find((x) => x.playerCtl)!.health!.max
    expect(e.who(0)).toEqual([`Gloamhound ${max - 30}`, expect.stringMatching(/ 30$/)])
    expect(e.who(1)).toEqual([`Sporeling ${max - 40}`, expect.stringMatching(/ 40$/)])
    expect(e.lone()).toEqual({ gun: false, got: false })
    expect(e.cards().map((c) => c.style.getPropertyValue('--who'))).toEqual([playerColor(0), playerColor(1)])
    expect(e.cards().map((c) => c.querySelector('.sf-last__who')!.textContent)).toEqual(['P1', 'P2'])
  })

  it('four, in the order they sit, and what does nothing on a gun is only its picture', () => {
    const e = evening(4)
    for (const [slot, who] of [[2, 'brute'], [0, 'robot'], [3, 'boss'], [1, 'gloamhound']] as const) e.tick(e.bite(slot, who, 999))
    e.tick()
    expect(e.cards().map((c) => c.dataset.seat)).toEqual(['0', '1', '2', '3'])
    expect([0, 1, 2, 3].map((s) => e.gun(s))).toEqual(GUNS.map((g) => g[1]))
    expect([0, 1, 2, 3].map((s) => e.mods(s))).toEqual(GUNS.map((g) => g[2]))
    expect(e.card(2)!.querySelector('[data-mod-id="frost"]')!.textContent).toContain('Cryo Rounds')
    expect(e.card(2)!.querySelector('[data-mod-id="pierce"]')!.textContent).not.toContain('Piercing')
    expect(e.card(3)!.querySelector('.sf-last__mods')).toBeNull()
    expect(e.card(1)!.querySelector('.sf-last__key')!.textContent).toMatch(/^\d+ dmg[\d.]+\/s$/) // and no "next shot": there is none
  })

  it('what they carried is what all of them carried', () => {
    const e = evening(3, [1, 2])
    e.body(0).playerCtl!.cash = 40
    e.body(1).playerCtl!.cash = 7
    e.body(2).playerCtl!.cash = 300
    for (const s of [0, 1, 2]) e.tick(e.bite(s, 'brute', 999))
    e.tick()
    expect(e.line()).toContain('347 scrip')
  })

  it('it is drawn once, however long they look at it', () => {
    const e = evening(2)
    for (const s of [0, 1]) e.tick(e.bite(s, 'brute', 999))
    e.tick()
    const [was, asked] = [e.card(1), e.thumb.mock.calls.length]
    for (let i = 0; i < 60; i++) e.tick()
    expect(e.card(1)).toBe(was)
    expect(e.thumb.mock.calls.length).toBe(asked)
  })
})

describe('an evening is long', () => {
  it('one who got up again is only asked about the last time', () => {
    const e = evening(2)
    e.tick(e.bite(1, 'brute', 999))
    e.up(1)
    for (let i = 0; i < 40; i++) e.tick()
    e.w.floor = 5
    e.tick(e.bite(1, 'robot', 999))
    e.tick(e.bite(0, 'sporeling', 999))
    e.tick()
    expect(e.who(1)).toHaveLength(1)
    expect(e.who(1)[0]).not.toContain(e.who(0)[0].split(' ')[0])
    expect(e.who(0)[0]).toContain('Sporeling')
  })

  it('one who was out of it floors ago has the gun they fell with, and whoever it was then', () => {
    const e = evening(2)
    e.w.revivesLeft = 0
    e.tick(e.bite(1, 'gloamhound', 999))
    e.tick()
    e.tick()
    expect(e.body(1)).toBeUndefined() // the dead leave the world
    e.w.floor = 9
    for (let i = 0; i < 200; i++) e.tick()
    e.tick(e.bite(0, 'brute', 999))
    e.tick()
    expect(e.w.gameOver).toBe(true)
    expect([e.gun(1), e.mods(1)]).toEqual(['Rivet Driver', GUNS[1][2]])
    expect(e.who(1)).toEqual([expect.stringContaining('Gloamhound')])
  })

  it('gone between two pictures, on a slow evening: whoever it was is still read', () => {
    const e = evening(2)
    e.w.revivesLeft = 0
    e.blind(e.bite(1, 'gloamhound', 999))
    for (let i = 0; i < 3; i++) e.blind()
    expect(e.body(1)).toBeUndefined()
    e.tick()
    e.tick(e.bite(0, 'brute', 999))
    e.tick()
    expect(e.who(1)).toEqual([expect.stringContaining('Gloamhound')])
  })

  it('the next floor gives them a new body, and the card is about that one', () => {
    const e = evening(2)
    const old = e.body(1)
    e.w.entities.splice(e.w.entities.indexOf(old), 1)
    const anew = spawnPlayer(e.w, 1, 13.5, 5.5)
    arm(anew, 'cageRam').mods = [{ id: 'heavy', stacks: 3 }]
    e.tick()
    for (const s of [0, 1]) e.tick(e.bite(s, 'brute', 999))
    e.tick()
    expect([e.gun(1), e.card(1)!.querySelector('[data-mod-id="heavy"]')!.textContent]).toEqual(['Cage Ram', expect.stringMatching(/Heavy Rounds ×3$/)])
  })

  it('and so has the first of them, when it was they who went early', () => {
    const e = evening(2)
    e.w.revivesLeft = 0
    e.tick(e.bite(0, 'gloamhound', 999))
    for (let i = 0; i < 100; i++) e.tick()
    expect([e.body(0), e.cards().length]).toEqual([undefined, 0])
    e.tick(e.bite(1, 'brute', 999))
    e.tick()
    expect(e.cards().map((c) => c.dataset.seat)).toEqual(['0', '1'])
    expect([e.gun(0), e.who(0)]).toEqual(['Coil Repeater', [expect.stringContaining('Gloamhound')]])
  })

  it('a controller that went dark on the way does not take them off the sofa', () => {
    const e = evening(2)
    e.tick(e.bite(1, 'brute', 20))
    e.seat([])
    for (let i = 0; i < 5; i++) e.tick()
    e.tick(e.bite(1, 'robot', 999))
    e.tick(e.bite(0, 'robot', 999))
    e.tick()
    expect(e.cards()).toHaveLength(2)
    expect(e.who(1)).toHaveLength(2)
  })

  it('one who only sat down on floor four has theirs as well', () => {
    const e = evening(2, [])
    for (let i = 0; i < 40; i++) e.tick()
    e.seat([1])
    e.tick()
    e.tick(e.bite(1, 'robot', 999))
    e.tick(e.bite(0, 'robot', 999))
    e.tick()
    expect(e.who(1)).toHaveLength(1)
  })

  it('the next run has nobody of the last in it', () => {
    const e = evening(2)
    for (const s of [0, 1]) e.tick(e.bite(s, 'brute', 999))
    e.tick()
    expect(e.cards()).toHaveLength(2)
    e.seat([])
    expect(e.el.style.display).toBe('grid')
    e.again()
    expect([e.cards().length, e.el.style.display]).toEqual([0, 'none'])
    e.w.entities.splice(e.w.entities.indexOf(e.body(1)), 1)
    e.w.revivesLeft = 0
    e.tick(e.bite(0, 'robot', 999))
    e.tick()
    expect(e.w.gameOver).toBe(true)
    expect(e.cards()).toHaveLength(0)
    expect(e.lone()).toEqual({ gun: true, got: true })
  })
})

describe('whose blast that was', () => {
  it('is said by name, and to the one who did it as their own', () => {
    const e = evening(3)
    e.tick(e.bite(0, 1, 999))
    e.tick(e.bite(1, 1, 999))
    e.w.revivesLeft = 0
    e.tick(e.bite(2, 0, 999))
    e.tick()
    expect([0, 1, 2].map((s) => e.who(s)[0].replace(/ \d+$/, ''))).toEqual(['P2', 'Your own blast', 'P1'])
  })
})

describe('a page that was loaded again', () => {
  it('has their guns, and makes nobody up', () => {
    const e = evening(2)
    for (const s of [0, 1]) e.tick(e.bite(s, 'brute', 999))
    const stands = createStands()({ entities: e.w.entities, events: [], eventLog: [], tick: e.w.tick, runEpoch: 1, sofa: [1], self: e.body(0) } as unknown as RenderView, undefined)
    const last = createCrewLast()
    expect(last.update(stands, (a) => a, true)).toBe(true)
    expect(last.el.querySelectorAll('.sf-last__gun')).toHaveLength(2)
    expect(last.el.querySelectorAll('[data-culprit]')).toHaveLength(0)
  })

  it('a sofa that counts the first one in has them once', () => {
    const e = evening(2)
    const view = { entities: e.w.entities, events: [], eventLog: [], tick: 1, runEpoch: 1, sofa: [0, 1], self: e.body(0) } as unknown as RenderView
    expect(createStands()(view, undefined).map((s) => s.body)).toEqual([e.body(0), e.body(1)])
  })
})

describe('the card itself', () => {
  const two = (e: ReturnType<typeof evening>) => [0, 1].map((s) => ({ body: e.body(s), fall: [{ by: 'brute', hp: 9, last: true }] }))
  it('a name is a name, whatever is in it', () => {
    const last = createCrewLast()
    last.update(two(evening(2)), () => '<i>Old Tom</i>', false)
    expect(last.el.querySelector('i')).toBeNull()
    expect(last.el.querySelector('[data-culprit] .sf-last__name')!.textContent).toBe('<i>Old Tom</i>')
  })

  it('takes the whole width once nothing stands beside it, and only then', () => {
    const [last, stands] = [createCrewLast(), two(evening(2))]
    for (const alone of [false, true, false]) {
      last.update(stands, (a) => a, alone)
      expect(last.el.hasAttribute('data-wide')).toBe(alone)
    }
  })
})

describe('nobody beside them', () => {
  it('alone it is the screen it was', () => {
    const e = evening(1)
    e.w.revivesLeft = 0
    e.body(0).playerCtl!.cash = 12
    e.tick(e.bite(0, 'brute', 999))
    e.tick()
    expect(e.w.gameOver).toBe(true)
    expect(e.cards()).toHaveLength(0)
    expect(e.lone()).toEqual({ gun: true, got: true })
    expect(e.line()).toContain('12 scrip')
  })

  it('a body that nobody on this screen ever held has no card: a friend far away, or one left standing by a save', () => {
    const e = evening(2, [])
    for (const s of [0, 1]) e.tick(e.bite(s, 'brute', 999))
    e.tick()
    expect(e.w.gameOver).toBe(true)
    expect(e.cards()).toHaveLength(0)
    expect(e.lone()).toEqual({ gun: true, got: true })
  })

  it('a seat with no body has none either, and a screen that follows nobody does not fall over', () => {
    const stands = createStands()
    const view = { entities: [], events: [], eventLog: [], tick: 1, runEpoch: 1, sofa: [1, 2] } as unknown as RenderView
    expect(stands(view, undefined)).toEqual([])
    const e = evening(2, [1, 3])
    for (const s of [0, 1]) e.tick(e.bite(s, 'brute', 999))
    e.tick()
    expect(e.cards()).toHaveLength(2)
  })
})

describe('how much of it fits', () => {
  /** Rows of a card and what each takes, on a glass this high. */
  const glass = (e: ReturnType<typeof evening>, room: number, width = 800): void => {
    const el = e.mount.querySelector<HTMLElement>('[data-role="crew-last"]')!
    const need = (c: HTMLElement): number =>
      30 + 22 * c.querySelectorAll('[data-culprit]').length + (c.querySelector('.sf-last__mods') ? (c.querySelector('.sf-last__key') ? 44 : 22) : 0)
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => room })
    Object.defineProperty(el, 'scrollHeight', {
      configurable: true,
      get: () => {
        const all = e.cards().map(need)
        return Math.max(room, Math.max(...all.slice(0, 2)) + (all.length > 2 ? Math.max(...all.slice(2)) + 6 : 0))
      },
    })
    Object.defineProperty(e.mount.querySelector<HTMLElement>('#loadoutHost')!.parentElement!, 'clientWidth', { configurable: true, get: () => width })
  }
  const over = (n: number, room: number) => {
    const e = evening(n)
    glass(e, room)
    for (let s = 0; s < n; s++) e.tick(e.bite(s, 'brute', 50), () => {}, e.bite(s, 'robot', 40), e.bite(s, 'sporeling', 30), e.bite(s, 'gloamhound', 999))
    e.tick()
    return e
  }
  const seen = (e: ReturnType<typeof evening>, s: number) => ({ who: e.who(s).length, mods: e.mods(s).length, named: /Rapid|Heavy/.test(e.card(s)!.textContent), numbers: !!e.card(s)!.querySelector('.sf-last__key') })

  it('a television has all of it', () => {
    expect(seen(over(2, 400), 1)).toEqual({ who: 3, mods: 3, named: true, numbers: true })
    expect(seen(over(4, 400), 1)).toEqual({ who: 3, mods: 3, named: true, numbers: true })
  })
  it('a phone has less, and the least of them a gun and a name', () => {
    expect(seen(over(2, 120), 1)).toEqual({ who: 2, mods: 3, named: true, numbers: true })
    expect(seen(over(2, 100), 1)).toEqual({ who: 2, mods: 3, named: false, numbers: false })
    expect(seen(over(4, 160), 1)).toEqual({ who: 1, mods: 3, named: false, numbers: false })
    const least = over(4, 116)
    expect(seen(least, 1)).toEqual({ who: 1, mods: 0, named: false, numbers: false })
    expect([least.el.hasAttribute('data-least'), over(4, 160).el.hasAttribute('data-least')]).toEqual([true, false])
    expect([0, 1, 2, 3].map((s) => least.gun(s))).toEqual(GUNS.map((g) => g[1]))
  })
  it('the next run ends on the same glass, and is fitted to it again', () => {
    const e = over(4, 116)
    e.again()
    for (let s = 0; s < 4; s++) e.tick(e.bite(s, 'brute', 50), e.bite(s, 'gloamhound', 999))
    e.tick()
    expect(seen(e, 1)).toEqual({ who: 1, mods: 0, named: false, numbers: false })
  })
  it('with one line it is whoever did most of it, not whoever came last', () => {
    const e = evening(4)
    glass(e, 116)
    for (let s = 0; s < 4; s++) e.tick(e.bite(s, 'brute', e.body(s).health!.max - 5), e.bite(s, 'sporeling', 999))
    e.tick()
    expect(e.who(1)).toHaveLength(1)
    expect(e.who(1)[0]).not.toContain('Sporeling')
  })
  it('a window that is pulled wider while they read gets it anew, and one that is not is left alone', () => {
    const e = over(2, 100)
    const was = e.card(1)
    e.draw()
    expect(e.card(1)).toBe(was)
    glass(e, 400, 801)
    e.draw()
    expect(seen(e, 1)).toEqual({ who: 3, mods: 3, named: true, numbers: true })
  })
})
