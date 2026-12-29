// @vitest-environment happy-dom
//
// Odile had never seen the station before. In her first two minutes it told her
// sixty-eight things, and the beast that came through the wall was introduced to
// her four times. She remembered none of them; she remembered the legs.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import type { ModifierView } from '../game/floorModifiers'
import { spawnPlayer } from '../game/player'
import { dealOpeningHand } from '../game/systems/draft'
import type { SimEvent } from '../game/types'
import { createWorld } from '../game/world'
import { setActiveThemeChain } from '../render/themeState'
import { BOSS_CARD_MS } from './bossModel'
import { createDraftScreen, localDraft } from './draftScreen'
import { pickMode } from './menu'
import { createScreens } from './screens'

beforeEach(() => {
  vi.useFakeTimers()
  setActiveThemeChain([{ manifest: { names: { boss: 'Mireclaw Alpha' } } }] as unknown as Parameters<typeof setActiveThemeChain>[0])
})
afterEach(() => {
  setActiveThemeChain([])
  vi.useRealTimers()
  document.body.replaceChildren()
})

const stage = () => {
  const mount = document.createElement('div')
  document.body.replaceChildren(mount)
  const screens = createScreens(mount, () => {})
  const el = (name: string) => mount.querySelector<HTMLElement>(name.startsWith('#') ? name : `[data-role="${name}"]`)!
  const me = makeEntity('player', 'player', 10, 10)
  Object.assign(me, { id: 1, health: { hp: 100, max: 100, iframes: 0 }, playerCtl: { playerId: 0, cash: 0 } })
  const beast = makeEntity('npc', 'boss', 5, 5)
  Object.assign(beast, { id: 42, health: { hp: 320, max: 320, iframes: 0 } })
  let tick = 0
  const frame = (events: SimEvent[] = [], over: Partial<RenderView> = {}): void => {
    screens.update({ entities: [me, beast], events, tick: ++tick, runEpoch: 1, level: { w: 40, h: 40, exit: { x: 5, y: 5 } }, floor: 2, missionText: 'Purge the Mireclaw Alpha in the still house', gameOver: false, self: me, ...over } as unknown as RenderView)
    vi.advanceTimersByTime(33)
  }
  const wait = (ms: number, over: Partial<RenderView> = {}): void => {
    for (let t = 0; t < ms; t += 33) frame([], over)
  }
  const said = (name: string): string | undefined => (el(name).style.opacity === '1' ? el(name).textContent! : undefined)
  const reads = (name: string): string => (el(name).style.visibility === 'hidden' ? '' : el(name).textContent!)
  return { mount, me, frame, wait, said, reads, el }
}

describe('the beast says its name once', () => {
  const ENTERS = { type: 'bossReveal', entityId: 42, x: 5, y: 5, maxHp: 320 } as SimEvent
  const goalSteps = (mount: HTMLElement) => mount.hasAttribute('data-boss-enters')

  it('on the big card; its bar is up at once, and says who when the card has gone', () => {
    const { mount, frame, wait, said, reads, el } = stage()
    frame([ENTERS])
    expect(said('boss-card')).toMatch(/^Mireclaw Alpha/)
    expect([el('boss-bar').style.display, reads('#bossName'), reads('#bossPhase'), goalSteps(mount)]).toEqual(['flex', '', '', true])
    wait(BOSS_CARD_MS + 100)
    expect(said('boss-card')).toBeUndefined()
    expect([reads('#bossName'), reads('#bossPhase'), goalSteps(mount)]).toEqual(['MIRECLAW ALPHA', 'SUMMONING BROOD', false])
  })

  it('a goal that is not about him stays where it is', () => {
    const { mount, frame } = stage()
    frame([ENTERS], { missionText: 'Extract the specimen canister from the still house' })
    expect(goalSteps(mount)).toBe(false)
    const done = stage()
    done.frame([ENTERS], { missionComplete: true }) // by now it points the way out
    expect(goalSteps(done.mount)).toBe(false)
  })

  it('whoever goes down under the card finds the names back in their places', () => {
    const { mount, me, frame, wait, reads } = stage()
    frame([ENTERS])
    me.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 } as NonNullable<Entity['playerCtl']>['downed']
    frame()
    expect(goalSteps(mount)).toBe(false)
    delete me.playerCtl!.downed
    wait(100)
    expect(reads('#bossName')).toBe('MIRECLAW ALPHA')
  })
})

describe('the wolves say it once a floor', () => {
  const COME = { type: 'huntersArrive', groupId: 1, x: 1, y: 1, count: 3, targetId: 1 } as SimEvent
  const hunted = { modifier: { kind: 'hunted' } as ModifierView, missionText: '' }
  const TRAIL = '🐺 Hunters picked up your trail'
  const swells = (s: ReturnType<typeof stage>) => 'pack' in s.el('floor-modifier').dataset

  it('the first pack in words; the next ones make the strip big for a moment', () => {
    const s = stage()
    s.wait(7000, hunted)
    s.frame([COME], hunted)
    expect([s.said('toast'), swells(s)]).toEqual([TRAIL, true])
    s.wait(4000, hunted)
    for (let pack = 2; pack < 9; pack++) {
      expect([s.said('toast'), swells(s)], `before pack ${pack}`).toEqual([undefined, false])
      s.frame([COME], hunted)
      expect([s.said('toast'), swells(s)], `pack ${pack}`).toEqual([undefined, true])
      expect(s.el('floor-modifier').textContent).toContain('they have your scent')
      s.wait(4000, hunted)
    }
  })

  it('a new floor, and a new run, hear of theirs', () => {
    const s = stage()
    for (const where of [{ floor: 2 }, { floor: 3 }, { floor: 3, runEpoch: 2 }]) {
      s.frame([COME], { ...hunted, ...where })
      expect(s.said('toast'), JSON.stringify(where)).toBe(TRAIL)
      s.wait(4000, { ...hunted, ...where })
      s.frame([COME], { ...hunted, ...where })
      expect(s.said('toast'), JSON.stringify(where)).toBeUndefined()
      s.wait(4000, { ...hunted, ...where })
    }
  })

  it('a pack that comes while the strip is out of sight is told in words after all', () => {
    const s = stage()
    s.frame([COME], hunted)
    s.wait(4000, hunted)
    s.frame([{ type: 'bossReveal', entityId: 42, x: 5, y: 5, maxHp: 320 } as SimEvent], hunted)
    s.frame([COME], hunted)
    expect(s.el('floor-modifier').style.display).toBe('none')
    expect(s.said('toast')).toBe(TRAIL)
  })
})

describe('alone, you are not P1', () => {
  const chips = () => [...document.querySelectorAll('.draft-card')].map((c) => c.children[0].textContent)
  const table = (players: number) => {
    const w = createWorld(5, 1)
    for (let id = 0; id < players; id++) dealOpeningHand(w, spawnPlayer(w, id, 3 + id, 3))
    const screen = createDraftScreen(document.body, () => {})
    const show = (here: number[]) => {
      const me = w.entities.find((e) => e.playerCtl?.playerId === here[0])
      const { offer, seats } = localDraft(w.entities, new Set(here), me, -1)
      screen.update(offer, seats, 9, 'full', 'LANDFALL')
      return chips()
    }
    return { w, show }
  }

  it('no mark for one, and both at once when a second sits down', () => {
    const { w, show } = table(1)
    expect(show([0]).join('')).toBe('')
    dealOpeningHand(w, spawnPlayer(w, 1, 4, 3))
    expect(show([0, 1]).join('')).toBe('P1P2')
  })

  it('one at this screen, with a friend on another phone, still reads who they are', () => {
    const { show } = table(2)
    expect(show([1]).join('')).toBe('P2')
  })

  it('and the last of two to choose keeps their mark', () => {
    const { w, show } = table(2)
    delete w.entities.find((e) => e.playerCtl?.playerId === 0)!.playerCtl!.draft
    expect(show([0, 1]).join('')).toBe('P2')
  })
})

describe('news that sounds like news', () => {
  it('the top line says that it is new, and only that one', () => {
    void pickMode(document.body)
    const lines = [...document.querySelectorAll('.sf-start__notes > div')].map((d) => d.textContent!)
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.map((l) => l.startsWith('New: '))).toEqual(lines.map((_, i) => i === 0))
  })
})
