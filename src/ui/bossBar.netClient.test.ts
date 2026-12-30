// @vitest-environment happy-dom
//
// #150: a co-op guest never saw the boss health bar. The snapshot carries the
// boss's hp as a fraction and the reveal event carries its max, but the client
// kept neither on the entity, and `bossBar` draws nothing without health.
//
// Real framed host messages go into a real NetClientSession, and its
// renderView() goes through createScreens, so what is asserted is the element
// on the guest's screen.

import { beforeEach, describe, expect, it } from 'vitest'
import { NPCS } from '../game/data/npcs'
import { netGuest, SELF, wire, type NetGuest } from '../app/netGuestTestkit'
import type { SimEvent } from '../game/types'
import { createScreens } from './screens'

const BOSS = 42
const MAX_HP = 320

const reveal = (maxHp = MAX_HP): SimEvent => ({ type: 'bossReveal', entityId: BOSS, x: 5, y: 5, maxHp })

describe('the boss health bar on a co-op guest', () => {
  let mount: HTMLElement
  let g: NetGuest
  let screens: ReturnType<typeof createScreens>

  beforeEach(async () => {
    document.body.innerHTML = ''
    mount = document.createElement('div')
    document.body.appendChild(mount)
    g = await netGuest()
    screens = createScreens(mount)
  })

  const bar = (): HTMLElement => mount.querySelector<HTMLElement>('[data-role="boss-bar"]')!
  const fill = (): number => parseFloat(bar().querySelector<HTMLElement>('#bossHp')!.style.width)
  /** One guest frame: tick, then draw. Returns whether the bar is on screen. */
  const frame = (): boolean => {
    g.session.tick()
    screens.update(g.session.renderView())
    return bar().style.display !== 'none'
  }

  it('draws once the boss is revealed and follows its hp down', () => {
    g.snap(wire(BOSS, 'boss'))
    expect(frame(), 'an unrevealed boss keeps its secret').toBe(false)

    g.events(reveal())
    g.snap(wire(BOSS, 'boss'))
    expect(frame()).toBe(true)
    expect(fill()).toBeCloseTo(100, 0)

    g.snap(wire(BOSS, 'boss', 0.5))
    expect(frame()).toBe(true)
    expect(fill()).toBeCloseTo(50, 0)
  })

  it('draws when the reveal lands before the first snapshot that has the boss', () => {
    g.events(reveal())
    expect(frame()).toBe(false)
    g.snap(wire(BOSS, 'boss', 0.75))
    expect(frame()).toBe(true)
    expect(fill()).toBeCloseTo(75, 0)
  })

  it('comes back after the boss leaves the interest radius and returns', () => {
    g.events(reveal())
    g.snap(wire(BOSS, 'boss', 0.8))
    expect(frame()).toBe(true)
    g.snap()
    expect(frame()).toBe(false)
    g.snap(wire(BOSS, 'boss', 0.4))
    expect(frame()).toBe(true)
    expect(fill()).toBeCloseTo(40, 0)
  })

  it('stays up on the last sliver of hp, which the wire rounds to zero', () => {
    g.events(reveal(1000))
    g.snap(wire(BOSS, 'boss', 1 / 1000))
    expect(frame()).toBe(true)
    expect(fill()).toBeGreaterThan(0)
  })

  it('says what to burn while there is a cloud under it, and not a moment longer', () => {
    const says = (): string => {
      expect(frame()).toBe(true)
      return bar().querySelector('#bossPhase')!.textContent!
    }
    // Not on top of the guest: two bodies on one spot push each other out of the cloud.
    const [hurt, cloud, flames] = [wire(BOSS, 'boss', 0.4), wire(50, 'spore'), wire(51, 'fire')].map((e) => ({ ...e, x: 9.5, y: 5.5 }))
    g.events(reveal())
    g.snap(hurt)
    expect(says()).toBe('BROOD SPENT')
    // Its health does not move: only the line has news.
    g.snap(hurt, cloud)
    expect(says()).toBe('REGENERATING — BURN THE SPORES')
    g.snap(hurt, cloud, flames)
    expect(says(), 'burning').toBe('BROOD SPENT')
    g.snap(hurt, cloud)
    expect(says(), 'the fire is out before the cloud is').toBe('REGENERATING — BURN THE SPORES')
    g.snap({ ...hurt, statuses: ['burning'] }, cloud)
    expect(says(), 'alight itself').toBe('BROOD SPENT')
    g.snap({ ...hurt, statuses: ['frozen'] }, cloud)
    expect(says(), 'in ice').toBe('BROOD SPENT')
    g.snap(hurt)
    expect(says(), 'the cloud has gone').toBe('BROOD SPENT')
  })

  it('and whoever walks in halfway reads the same at once', () => {
    g.events(reveal())
    g.snap({ ...wire(BOSS, 'boss', 0.4), x: 9.5, y: 5.5 }, { ...wire(50, 'spore'), x: 9.5, y: 5.5 })
    expect(frame()).toBe(true)
    expect(bar().querySelector('#bossPhase')!.textContent).toBe('REGENERATING — BURN THE SPORES')
  })

  it('goes down when the boss dies: the host stops sending it', () => {
    g.events(reveal())
    g.snap(wire(BOSS, 'boss'))
    expect(frame()).toBe(true)
    g.events({ type: 'death', x: 5, y: 5, entityId: BOSS })
    g.snap()
    expect(frame()).toBe(false)
  })

  it('needs a new reveal on the next floor and in the next run, though the id is recycled', () => {
    g.events(reveal())
    g.snap(wire(BOSS, 'boss'))
    expect(frame()).toBe(true)

    g.goDown()
    g.snap(wire(BOSS, 'boss'))
    expect(frame(), 'next floor').toBe(false)
    expect(g.session.renderView().entities.find((e) => e.id === BOSS)!.health).toBeUndefined()

    g.events(reveal())
    g.snap(wire(BOSS, 'boss'))
    expect(frame()).toBe(true)
    g.startRun(1)
    g.snap(wire(BOSS, 'boss'))
    expect(frame(), 'next run').toBe(false)
    expect(g.session.renderView().entities.find((e) => e.id === BOSS)!.health).toBeUndefined()
  })

  it('gives health to the revealed boss, and never to one still in hiding', () => {
    g.events(reveal())
    g.snap(wire(BOSS, 'boss'), wire(43, 'mutant', 0.5), wire(44, 'boss', 0.5), wire(45, 'door', 0.5))
    frame()
    const { entities } = g.session.renderView()
    expect(entities.filter((e) => e.health).map((e) => e.id)).toEqual([SELF, BOSS, 43])
    expect(entities.find((e) => e.id === 43)!.health, 'half of what a mutant has').toMatchObject({ hp: NPCS.mutant.hp / 2, max: NPCS.mutant.hp })
  })

  it('ignores a reveal that names something other than a boss', () => {
    g.events(reveal())
    g.snap(wire(BOSS, 'door', 0))
    expect(frame()).toBe(false)
    expect(g.session.renderView().entities.find((e) => e.id === BOSS)!.health).toBeUndefined()
  })

  it.each([0, -5, NaN])('draws nothing for a reveal with max hp %s', (maxHp) => {
    g.events(reveal(maxHp))
    g.snap(wire(BOSS, 'boss'))
    expect(frame()).toBe(false)
  })
})
