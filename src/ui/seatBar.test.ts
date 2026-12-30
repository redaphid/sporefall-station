// @vitest-environment happy-dom
// Bram has bled out on the canteen floor. Odile (P1) is still swinging and Cleo (P3)
// is somewhere with the keycard. What is left on Bram's own glass.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eyesOf, type RenderView, type Watched } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { createWorld } from '../game/world'
import { playerColor } from '../render/playerIdentity'
import { createHud } from './hud'
import { createMissionPanel } from './missionPanel'
import { createPauseOverlay } from './pauseOverlay'
import { REST_MS } from './restedHands'
import { createScreens, type Screens } from './screens'

const { level } = createWorld(7, 1)

const player = (slot: number, x: number, over: { dead?: boolean; downed?: boolean } = {}): Entity => {
  const e = makeEntity('player', 'player', x, 20)
  e.id = 100 + slot
  e.health = { hp: over.dead ? 0 : 80, max: 100, iframes: 0 }
  if (over.dead) e.dead = true
  e.playerCtl = { playerId: slot, cash: 0, abilityCooldown: 0, ...(over.downed ? { downed: { bleedTicks: 900, reviveProgress: 0 } } : {}) } as unknown as Entity['playerCtl']
  return e
}

const odile = player(0, 60)
const cleo = player(2, 75)
const bram = player(1, 10, { dead: true, downed: true })
const by = (e: Entity, over: Partial<Watched> = {}): Watched => ({ slot: e.playerCtl!.playerId, pos: e.pos, prevPos: e.pos, ...over })

const view = (over: Partial<RenderView> = {}): RenderView =>
  ({
    entities: [odile, cleo],
    events: [],
    tick: 1,
    runEpoch: 1,
    level,
    floor: 2,
    missionText: '',
    missionComplete: false,
    gameOver: false,
    alarm: 0,
    self: bram,
    ...over,
  }) as RenderView

let mount: HTMLElement
let pads: () => void
/** The hands come to rest: what is pressed now is meant for what is on the screen. */
const rest = (): void => {
  const t = performance.now()
  for (let ms = 0; ms <= REST_MS + 50; ms += 50) {
    vi.spyOn(performance, 'now').mockReturnValue(t + ms)
    pads()
  }
}
beforeEach(() => {
  mount = document.createElement('div')
  document.body.appendChild(mount)
  pads = () => {}
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => ((pads = cb), 1))
})
afterEach(() => {
  mount.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const q = <T extends HTMLElement = HTMLElement>(sel: string): T => mount.querySelector<T>(sel)!
const shown = (el: HTMLElement | null): boolean => {
  for (let at = el; at && at !== mount; at = at.parentElement) if (at.style.display === 'none') return false
  return !!el && mount.contains(el)
}
const button = (text: string): HTMLButtonElement | undefined => [...mount.querySelectorAll('button')].find((b) => b.textContent === text && shown(b) && !b.disabled)
const words = (): string => [...mount.querySelectorAll<HTMLElement>('[data-role=seat-who],[data-role=seat-next],[data-role=seat-line]')].filter(shown).map((el) => el.textContent).join(' | ')

/** `host`: they own the room, and with it "Run it back". */
const glass = (host: boolean) => {
  const did: string[] = []
  const say = (what: string) => () => void did.push(what)
  const screens = createScreens(
    mount,
    host ? say('restart') : undefined,
    () => ({ camX: 60, camY: 20, zoom: 1, screenW: 740, screenH: 360 }) as never,
    host ? say('new seed') : undefined,
    undefined,
    say('main menu'),
    undefined,
    say('next'),
  )
  return Object.assign(screens as Screens, { did })
}

describe('the glass of somebody who is dead for good', () => {
  it('first the card, as ever; then the friend, by number and in their colour, and the card is gone', () => {
    const s = glass(false)
    s.update(view())
    expect(shown(q('#headline'))).toBe(true)
    expect(words()).toBe('')
    s.update(view({ watching: by(odile, { other: 2 }) }))
    expect(shown(q('#headline'))).toBe(false)
    expect(words()).toBe('Watching P1 | P3 ›')
    expect(q('[data-role=seat-who] b').style.color).toBe(playerColor(0))
    expect(q('[data-role=seat-next]').style.color).toBe(playerColor(2))
    expect(mount.style.getPropertyValue('--sf-run-over')).toBe('0')
  })

  it('and for how long: until the next floor, unless they are asked something', () => {
    const s = glass(true)
    s.update(view({ out: [1], watching: by(odile, { other: 2 }) }))
    expect(words()).toBe('Back on the next floor | Watching P1 | P3 ›')
    button('Run it back')!.click()
    s.update(view({ out: [1], watching: by(odile, { other: 2 }) }))
    expect(words()).toMatch(/still up/)
    expect(words()).not.toContain('Back on')
    button('Keep playing')!.click()
    s.update(view({ out: [2], watching: by(odile) }))
    expect(words()).not.toContain('Back on')
  })

  it('how the friend is doing goes with their name, and is their own', () => {
    const s = glass(false)
    const hurt = (e: Entity, hp: number): Entity => ({ ...e, health: { ...e.health!, hp } })
    const bar = (): HTMLElement => q('[data-role=seat-life]>.sf-bar')
    const read = () => [bar().textContent, bar().querySelector<HTMLElement>('i')!.style.transform, bar().classList.contains('sf-better')]
    s.update(view({ watching: by(odile, { other: 2 }) }))
    expect(read()).toEqual(['80', 'scaleX(0.800)', true])
    s.update(view({ entities: [hurt(odile, 22), cleo], watching: by(odile, { other: 2 }) }))
    // A blow is seen to land: what was lost stays pale for a moment.
    expect(read()).toEqual(['22', 'scaleX(0.220)', false])
    // Next friend: not a blow, though the bar is shorter.
    s.update(view({ entities: [odile, hurt(cleo, 9)], watching: by(cleo, { other: 0 }) }))
    expect(read()).toEqual(['9', 'scaleX(0.090)', true])
    s.update(view({ entities: [hurt(odile, 0.2)], watching: by(odile) }))
    expect(bar().textContent).toBe('1')
    s.update(view({ entities: [player(0, 60, { dead: true, downed: true })], watching: by(odile) }))
    expect(read().slice(0, 2)).toEqual(['', 'scaleX(0.000)'])
  })

  it('between two floors, with nobody in the world, the bar stays as it was', () => {
    const s = glass(false)
    s.update(view({ watching: by(odile) }))
    s.update(view({ entities: [], watching: by(odile) }))
    expect(q('[data-role=seat-life]').textContent).toBe('Watching P180')
    // Nor does a question over the buttons leave a bar without a name.
    button('Main menu')!.click()
    s.update(view({ watching: by(odile) }))
    expect(shown(q('.sf-bar'))).toBe(shown(q('[data-role=seat-who]')))
  })

  it('the button asks for the next friend, and is not there when there is none', () => {
    const s = glass(false)
    s.update(view({ watching: by(odile, { other: 2 }) }))
    q('[data-role=seat-next]').click()
    expect(s.did).toEqual(['next'])
    s.update(view({ watching: by(cleo) }))
    expect(words()).toBe('Watching P3')
  })

  it('a guest has the way out and nothing that is not theirs to press', () => {
    const s = glass(false)
    s.update(view({ watching: by(odile) }))
    expect(button('Main menu')).toBeDefined()
    expect(button('Run it back')).toBeUndefined()
    expect(button('🎲 New map')).toBeUndefined()
    button('Main menu')!.click()
    expect(s.did).toEqual([])
    button('Quit to the menu? Press again')!.click()
    expect(s.did).toEqual(['main menu'])
  })

  it('a guest in the seat waits for nobody but the clock: next friend, and the way out', () => {
    const s = glass(false)
    s.update(view())
    const row = (): string[] => [...mount.querySelectorAll('[data-role=seat-row] button')].filter((b) => shown(b as HTMLElement)).map((b) => b.textContent!)
    s.update(view({ watching: by(odile, { other: 2 }) }))
    expect(row()).toEqual(['P3 ›', 'Main menu'])
    s.update(view({ gameOver: true, entities: [player(0, 60, { dead: true })] }))
    expect(row()).toEqual([])
    expect(shown(q('#restart'))).toBe(true)
    expect(q('#restart').textContent).toBe('Waiting for the host…')
  })

  it('the host is asked, from the seat as from the card, and the friends are named', () => {
    const s = glass(true)
    const v = view({ self: player(0, 10, { dead: true }), entities: [player(1, 30), cleo], watching: by(cleo, { other: 1 }) })
    s.update(v)
    for (const [press, end] of [
      ['Run it back', 'restart'],
      ['🎲 New map', 'new seed'],
      ['Main menu', 'main menu'],
    ]) {
      s.did.length = 0
      button(press)!.click()
      s.update(v)
      expect(s.did).toEqual([])
      expect(s.asking).toBe(true)
      expect(words()).toMatch(/^P2 and P3 are still up\. .* anyway\?$/)
      button('Keep playing')!.click()
      s.update(v)
      expect(s.did).toEqual([])
      expect(s.asking).toBe(false)
      expect(words()).toBe('Watching P3 | P2 ›')
      button(press)!.click()
      s.update(v)
      button('End it for all 3')!.click()
      expect(s.did).toEqual([end])
      s.update(v)
    }
  })

  it('a question that is open on the card is known to be, so that nobody pulls it away', () => {
    const s = glass(true)
    const v = view({ self: player(0, 10, { dead: true }), entities: [cleo] })
    s.update(v)
    expect(s.asking).toBe(false)
    button('Run it back')!.click()
    s.update(v)
    expect(s.asking).toBe(true)
    button('Keep playing')!.click()
    expect(s.asking).toBe(false)
    // A guest's two presses count as one question.
    mount.replaceChildren()
    const g = glass(false)
    g.update(view())
    button('Main menu')!.click()
    expect(g.asking).toBe(true)
  })

  it('the card gets its buttons back at the end of the run, in their order, and again for the next one', () => {
    const s = glass(true)
    const order = (): (string | null)[] => [...q('#btnRow').querySelectorAll('button')].map((b) => b.textContent)
    const me = player(0, 10, { dead: true })
    s.update(view({ self: me }))
    const before = order()
    for (let run = 1; run < 4; run++) {
      s.update(view({ self: me, runEpoch: run, watching: by(cleo) }))
      s.update(view({ self: me, runEpoch: run, watching: by(cleo), gameOver: true }))
      expect(words()).toBe('')
      expect(q('#headline').textContent).toBe('YOU GOT ROLLED')
      expect(shown(q('#headline'))).toBe(true)
      expect(q('#btnRow').previousElementSibling!.id).toBe('loadoutHost')
      expect(order()).toEqual(before)
      expect(button('Run it back')).toBeDefined()
      s.update(view({ self: player(0, 10), runEpoch: run + 1 }))
      expect(button('Run it back')).toBeUndefined()
    }
  })

  it('steps aside while the menu is open, and comes back', () => {
    const s = glass(false)
    const v = view({ watching: by(odile, { other: 2 }) })
    s.update(v)
    s.update(v, true)
    expect(words()).toBe('')
    expect(button('Main menu')).toBeUndefined()
    expect(shown(q('#headline'))).toBe(false)
    s.update(v)
    expect(words()).toBe('Watching P1 | P3 ›')
  })
})

describe('the news', () => {
  it('stands above the bar and its question, and where it always stood for everybody else', () => {
    const s = glass(false)
    const bottom = (): string => q('[data-role=toast]').style.getPropertyValue('--sf-toast-bottom')
    const alive = bottom()
    s.update(view())
    const card = bottom()
    s.update(view({ watching: by(odile) }))
    expect(bottom()).toContain(alive)
    expect(bottom()).toMatch(/^max\(.* \+ 84px\)\)$/)
    s.update(view({ watching: by(odile), gameOver: true }))
    expect(bottom()).toBe(card)
    s.update(view({ self: player(1, 10) }))
    expect(bottom()).toBe(alive)
  })
})

describe('a controller', () => {
  const RIGHT = 15
  const press = (button = 0): void => {
    const pad = (down: boolean) => ({ index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down && i === button, value: down && i === button ? 1 : 0 })) })
    for (const down of [false, true, false]) {
      vi.stubGlobal('navigator', { getGamepads: () => [pad(down)] })
      pads()
    }
  }
  /** happy-dom lays nothing out: say what is shown by hand. */
  const layOut = (): void => {
    for (const b of mount.querySelectorAll('button')) Object.defineProperty(b, 'offsetParent', { get: () => (shown(b) ? mount : null), configurable: true })
  }

  it('changes seats for the one who is dead', () => {
    const s = glass(false)
    s.update(view({ watching: by(odile, { other: 2 }) }))
    layOut()
    rest()
    press()
    expect(s.did).toEqual(['next'])
  })

  it('and still does after the stairs, when for a moment there was nobody else to watch', () => {
    const s = glass(false)
    s.update(view({ watching: by(odile, { other: 2 }) }))
    layOut()
    rest()
    press()
    s.update(view({ watching: by(odile) }))
    pads()
    ;(document.activeElement as HTMLElement).blur()
    pads()
    press()
    expect(s.asking, 'with only the way out on the bar there is no ring, and A is nobody\'s').toBe(false)
    s.update(view({ watching: by(odile, { other: 2 }) }))
    pads()
    expect(q('[data-role=seat-next]').style.boxShadow).not.toBe('')
    expect(q('[data-role=gameover-main-menu]').style.boxShadow).toBe('')
    press()
    expect(s.did, 'and not to the front door').toEqual(['next', 'next'])
    expect(button('Main menu')).toBeDefined()
  })

  it('and Start opens the menu there: it presses nothing on the bar as well', () => {
    const s = glass(false)
    s.update(view())
    layOut()
    rest()
    press(9)
    expect(s.asking).toBe(false) // the ring does not start on the way out
    press(RIGHT)
    press(9)
    expect(s.asking).toBe(true) // on the card there is no menu to open, and Start confirms, as ever
    mount.replaceChildren()
    const g = glass(false)
    g.update(view({ watching: by(odile) }))
    layOut()
    rest()
    press(RIGHT)
    for (let i = 0; i < 4; i++) press(9)
    expect(g.asking).toBe(false)
    expect(g.did).toEqual([])
    press(0)
    expect(g.asking).toBe(true)
  })

  it('but belongs to the friend on the same sofa while they are still in the fight', () => {
    const s = glass(true)
    const v = view({ self: player(0, 10, { dead: true }), entities: [player(1, 30)] })
    s.update({ ...v, watching: by(v.entities[0], { beside: true }) })
    layOut()
    rest()
    for (let i = 0; i < 5; i++) press()
    expect(s.did).toEqual([])
    expect(s.asking).toBe(false)
  })
})

describe('whose is what', () => {
  it('the eyes are the friend\'s, or your own', () => {
    expect(eyesOf(view())).toBe(bram)
    const w = by(odile)
    expect(eyesOf(view({ watching: w }))).toBe(w)
    expect(eyesOf(view({ self: undefined }))).toBeUndefined()
  })

  it('no bar of health, no gun and no scrip on the screen while watching: they would be taken for the friend\'s', () => {
    const hud = createHud(mount)
    const block = q('#kit').parentElement!
    hud.update(view())
    expect(shown(block)).toBe(true)
    hud.update(view({ watching: by(odile) }))
    expect(shown(block)).toBe(false)
    // Behind the end screen it is their own again, and in the next run in any case.
    hud.update(view({ watching: by(odile), gameOver: true }))
    expect(shown(block)).toBe(true)
    hud.update(view({ watching: by(odile) }))
    hud.update(view({ self: player(1, 10) }))
    expect(shown(block)).toBe(true)
  })

  it('arrows point from the friend, to the others, and never to the friend', () => {
    const s = glass(false)
    const far = player(2, 160)
    const tags = (): string[] => [...mount.querySelectorAll<HTMLElement>('div')].map((el) => el.childElementCount === 0 ? el.textContent : '').filter((t) => /^P\d.*m$/.test(t))
    s.update(view({ entities: [odile, far], watching: by(odile, { other: 2 }) }))
    expect(tags()).toEqual(['P3 · 100m'])
  })

  it('the goal is marked for the lookout, as it is for the friend', () => {
    const goal = makeEntity('pickup', 'pickup.keycard', 100, 20)
    goal.id = 900
    const panel = createMissionPanel(mount, { cameraSource: () => ({ camX: 60, camY: 20, zoom: 1, screenW: 740, screenH: 360 }) as never })
    const v = view({ entities: [odile, cleo, goal], missionText: 'Hack the terminal', missionTargetId: 900 })
    const marks = (): string[] => [...mount.querySelectorAll<HTMLElement>('div,span')].filter((el) => shown(el) && el.childElementCount === 0 && /\d+m$/.test(el.textContent)).map((el) => el.textContent)
    panel.update(v)
    expect(marks()).toEqual([])
    panel.update({ ...v, watching: by(odile) })
    expect(marks()).toEqual(['🎯 40m'])
    panel.update({ ...v, watching: by(cleo) })
    expect(marks()).toEqual(['🎯 25m'])
  })

  it('the menu opens from the seat, and not over the card', () => {
    const menu = createPauseOverlay(mount, { onResume: () => {}, onMainMenu: () => {} } as never)
    const open = (): boolean => !!button('Main menu')
    menu.update(true, view())
    expect(open()).toBe(false)
    menu.update(true, view({ watching: by(odile) }))
    expect(open()).toBe(true)
    menu.update(true, view({ watching: by(odile), gameOver: true }))
    expect(open()).toBe(false)
  })
})
