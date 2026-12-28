// @vitest-environment happy-dom
// Odile (P1) is face down on the canteen floor. Bram (P2), on the same sofa, has his back
// to the fridge and two of them coming. This is the glass they share.

import { beforeEach, describe, expect, it } from 'vitest'
import { eyesOf, type RenderView } from '../app/session'
import { momentOf } from '../app/updatePolicy'
import { makeEntity, type Entity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { createWorld } from '../game/world'
import { createHud, type Hud } from './hud'
import { createMissionPanel } from './missionPanel'
import { createPauseOverlay } from './pauseOverlay'
import { createScreens, restartAffordance, type Screens } from './screens'

const { level } = createWorld(7, 1)
type State = { dead?: boolean; downed?: boolean }
const player = (slot: number, x: number, { dead, downed }: State = {}): Entity => {
  const e = makeEntity('player', 'player', x, 20)
  e.id = 100 + slot
  e.health = { hp: dead || downed ? 0 : 80, max: 100, iframes: 0 }
  if (dead) e.dead = true
  e.playerCtl = { playerId: slot, cash: 12, abilityCooldown: 0, ...(downed && { downed: { bleedTicks: 690, reviveProgress: 0 } }) } as unknown as Entity['playerCtl']
  return e
}

let tick = 0
/** Odile as she is, Bram as he is; and whether they sit side by side. */
const view = (odile: State, bram: State = {}, over: Partial<RenderView> = {}, sofa = true): RenderView => {
  const [self, friend] = [player(0, 20, odile), player(1, 40, bram)]
  const standIn = sofa && (odile.dead || odile.downed) && !bram.dead && !bram.downed && !over.gameOver ? friend : undefined
  return {
    entities: [self, friend].filter((e) => !e.dead),
    events: [],
    tick: ++tick,
    runEpoch: 1,
    level,
    floor: 2,
    missionText: 'Extract the canister',
    missionComplete: true,
    gameOver: false,
    alarm: 0,
    self,
    ...(standIn && { standIn }),
    ...over,
  } as RenderView
}

let mount: HTMLElement
let screens: Screens
let hud: Hud
const camera = { x: 40, y: 20, zoom: 1, screenW: 740, screenH: 360 }
const show = (v: RenderView): void => {
  hud.update(v)
  screens.update(v)
}
const get = (q: string): HTMLElement => mount.querySelector<HTMLElement>(q)!
const card = (): boolean => get('#headline').parentElement!.style.display === 'flex'
const corner = (): string | undefined => (get('[data-role="fall"]').style.display === 'none' ? undefined : [...get('[data-role="fall"]').children].map((e) => e.textContent).join('. '))
const kit = (): boolean => get('#kit').style.display !== 'none'
const arrows = (): string[] => [...mount.querySelectorAll('div')].filter((e) => !e.children.length && /^P\d.* · \d+m$/.test(e.textContent!)).map((e) => e.textContent!)

beforeEach(() => {
  document.body.innerHTML = ''
  mount = document.createElement('div')
  document.body.appendChild(mount)
  screens = createScreens(mount, () => {}, () => camera)
  hud = createHud(mount)
})

describe('she is down and he is not', () => {
  it('no card and no dark: her corner says what has become of her, and gives her things back when she is up', () => {
    show(view({}))
    expect([card(), corner(), kit()]).toEqual([false, undefined, true])
    show(view({ downed: true }))
    expect([card(), corner(), kit()]).toEqual([false, 'P1 is back up in 23s. Sooner, if P2 gets to them', false])
    show(view({}))
    expect([card(), corner(), kit()]).toEqual([false, undefined, true])
  })

  it('he falls as well: now the card, with her words on it, and nothing said twice', () => {
    show(view({ downed: true }))
    show(view({ downed: true }, { downed: true }))
    expect([card(), corner(), get('#headline').textContent]).toEqual([true, undefined, "YOU'RE DOWN"])
    show(view({ downed: true }))
    expect([card(), corner()]).toEqual([false, 'P1 is back up in 23s. Sooner, if P2 gets to them'])
  })

  it('out for good beside him is a line too, and the end of the run is a card', () => {
    show(view({ dead: true }))
    expect([card(), corner()]).toEqual([false, 'P1 is out for good. '])
    show(view({ dead: true }, { dead: true }, { gameOver: true }))
    expect([card(), corner(), get('#headline').textContent]).toEqual([true, undefined, 'YOU GOT ROLLED'])
  })

  it('a friend with a phone of their own changes nothing on hers', () => {
    show(view({ downed: true }, {}, {}, false))
    expect([card(), corner()]).toEqual([true, undefined])
  })

  it('what the screen says to the others is that it is not up: no toast makes way, no arrow, no lamp', () => {
    show(view({ downed: true }))
    expect(mount.hasAttribute('data-run-over')).toBe(false)
    expect(mount.style.getPropertyValue('--sf-run-over') || '0').toBe('0')
  })

  it('the menu shows itself when it is opened: a game that stands still for no reason is worse than a card', () => {
    const menu = createPauseOverlay(mount, { onResume: () => {}, onMainMenu: () => {} })
    const open = (v: RenderView): boolean => {
      menu.update(true, v)
      return get('[data-role="pause-menu"]').style.display !== 'none'
    }
    expect(open(view({ downed: true }))).toBe(true)
    expect(open(view({ dead: true }))).toBe(true)
    expect(open(view({ dead: true }, {}, {}, false))).toBe(false)
    expect(open(view({ dead: true }, { dead: true }, { gameOver: true }))).toBe(false)
  })

  it('and no new build is put in under his feet', () => {
    const at = (v: RenderView): string => momentOf({ leaving: false, floorChanging: false, kept: true, paused: false, runOver: restartAffordance(v).visible })
    expect(at(view({ downed: true }))).toBe('inRun')
    expect(at(view({ downed: true }, { downed: true }))).toBe('runOver')
  })
})

describe('what he needs in the fight is his now', () => {
  it('the boss comes in with a name and a bar, as if she had been there', () => {
    const boss = makeEntity('npc', 'boss', 44, 20)
    boss.id = 42
    boss.health = { hp: 200, max: 320, iframes: 0 }
    const v = view({ downed: true })
    v.entities = [...v.entities, boss]
    v.events = [{ type: 'bossReveal', entityId: 42, x: 44, y: 20, maxHp: 320 } as SimEvent]
    show(v)
    expect([get('[data-role="boss-card"]').style.opacity, get('[data-role="boss-bar"]').style.display]).toEqual(['1', 'flex'])
  })

  it('the arrow points at her, where she lies, and not at him', () => {
    const v = view({ downed: true })
    v.self!.pos.x = v.self!.prevPos.x = 5 // 35 tiles from him; the picture is 23 wide
    show(v)
    expect(arrows()).toEqual(['P1 DOWN · 35m'])
    show(view({}))
    expect(arrows().some((a) => a.startsWith('P1'))).toBe(false)
  })

  it('the way to the job is measured from him', () => {
    const panel = createMissionPanel(mount, { cameraSource: () => camera })
    const v = view({ downed: true }, {}, { level: { ...level, exit: { x: 100, y: 20 } } as RenderView['level'] })
    expect(eyesOf(v)).toBe(v.standIn)
    const watching = { slot: 3, pos: { x: 1, y: 1 } } as unknown as NonNullable<RenderView['watching']>
    expect(eyesOf({ ...v, watching })).toBe(watching) // they chose somebody else to look at
    panel.update(v)
    const edge = get('[data-mission-marker="edge"]')
    expect([edge.style.display, edge.textContent]).toEqual(['flex', '➤LAUNCH BAY · 61m'])
  })
})
