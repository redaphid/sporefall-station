// @vitest-environment happy-dom
//
// "Extract the specimen canister from the co…" The one word you need is the last
// one, and the small print used to eat it. e2e/goal-line.mjs has the real letters;
// here a letter is seven pixels wide and the chip holds 340 of them.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { createWorld } from '../game/world'
import { makeEntity } from '../game/entity'
import { setupFloor } from '../game/systems/missions'
import { createTouch } from '../input/touch'
import { createHud } from './hud'
import { missionChipLines, missionChipText } from './missionModel'
import { createMissionPanel } from './missionPanel'

/** Every goal the station hands out over a few dozen runs. */
const GOALS = (() => {
  const all = new Set<string>()
  for (let seed = 1; seed <= 40; seed++)
    for (const floor of [1, 3, 6]) {
      const w = createWorld(seed, floor)
      setupFloor(w)
      all.add(w.mission.description)
    }
  return [...all]
})()
const goal = (missionText: string, over = {}) => ({ floor: 12, missionText, missionComplete: false, ...over })

describe('missionChipLines', () => {
  it('starts with all of it, and every next line is shorter and still ends in the same words', () => {
    expect(GOALS.length).toBeGreaterThan(20)
    for (const text of GOALS)
      for (const lockdown of [undefined, {}]) {
        const v = goal(text, { lockdown })
        const lines = missionChipLines(v)
        expect(lines[0]).toBe(missionChipText(v))
        lines.forEach((line, i) => {
          if (i) expect(line.length).toBeLessThan(lines[i - 1].length)
          expect(line.endsWith(text.split(' ').at(-1)!), line).toBe(true)
        })
      }
  })

  it('gives up the floor first, then the lockdown, then every "the", then the goal from its front', () => {
    expect(missionChipLines({ floor: 3, missionText: 'Purge it in the net loft', missionComplete: false, lockdown: {} })).toEqual([
      'Floor 3 — LOCKDOWN · Purge it in the net loft',
      'LOCKDOWN · Purge it in the net loft',
      'Purge it in the net loft',
      'Purge it in net loft',
      '…it in net loft',
      '…in net loft',
      '…net loft',
      '…loft',
    ])
  })

  it('as a telegram it still says what to do, to what, and where, for every goal there is', () => {
    const said = new Set<string>()
    for (const text of GOALS) {
      const lines = missionChipLines(goal(text))
      const brief = lines[lines.indexOf(text) + 1]
      expect(brief.split(' ')).toEqual(text.split(' ').filter((word) => word !== 'the'))
      said.add(brief.replace(/(?<= (?:in|from) ).+?(?= before|$)/, '…'))
    }
    expect([...said].sort()).toEqual([
      'Breach biolock and purge Mireclaw Alpha in …',
      'Burn back Spore Node in … before it blooms',
      'Extract specimen canister from …',
      'Purge Mireclaw Alpha in …',
    ])
  })

  it('the clock gives up its words before the goal gives up its own', () => {
    const bloom = { secondsLeft: 38 }
    expect(missionChipLines(goal('Burn back the Spore Node in the essence lab before it blooms', { bloom })).slice(1, 5)).toEqual([
      'Burn back the Spore Node in the essence lab · blooms in 38s',
      'Burn back Spore Node in essence lab · blooms in 38s',
      'Burn back Spore Node in essence lab · 38s',
      '…back Spore Node in essence lab · 38s',
    ])
  })

  it('of two things to do, the last one is said whole before anything is said in half', () => {
    expect(missionChipLines(goal('Breach the biolock and purge the Mireclaw Alpha in the net loft')).slice(1, 5)).toEqual([
      'Breach the biolock and purge the Mireclaw Alpha in the net loft',
      'Breach biolock and purge Mireclaw Alpha in net loft',
      'Purge Mireclaw Alpha in net loft',
      '…Mireclaw Alpha in net loft',
    ])
    expect(missionChipLines(goal('Take sand and salt and run')).slice(1)).toEqual(['Take sand and salt and run', 'Run'])
  })

  it('takes "the" for a word, not for four letters, and says nothing twice', () => {
    expect(missionChipLines(goal('Bathe the lathe'))).toEqual(['Floor 12 — Bathe the lathe', 'Bathe the lathe', 'Bathe lathe', '…lathe'])
    expect(missionChipLines(goal('Get out'))).toEqual(['Floor 12 — Get out', 'Get out', '…out'])
  })

  it('has one way to say that the way out is open, or sealed', () => {
    expect(missionChipLines(goal('x', { missionComplete: true }))).toEqual(['Floor 12 — LAUNCH BAY is open!'])
    expect(missionChipLines(goal('x', { missionComplete: true, lockdown: { secondsLeft: 9 } }))).toEqual(['Floor 12 — LAUNCH BAY SEALED · 9s'])
  })

  it('takes a goal of one word, or none', () => {
    expect(missionChipLines(goal('Run'))).toEqual(['Floor 12 — Run', 'Run'])
    expect(missionChipLines(goal(''))).toEqual(['Floor 12 — ', ''])
  })
})

let mount: HTMLElement
let looked = 0
let room = 340
const chip = (): HTMLElement => mount.querySelector<HTMLElement>('[data-mission-chip]')!
const view = (missionText: string, over: Partial<RenderView> = {}): RenderView => {
  const self = makeEntity('player', 'player', 5, 5)
  self.playerCtl = { playerId: 0 } as typeof self.playerCtl
  return { entities: [self], events: [], tick: 1, runEpoch: 1, level: { w: 40, h: 40, exit: { x: 1, y: 1 } }, floor: 3, missionText, missionComplete: false, gameOver: false, self, ...over } as unknown as RenderView
}
beforeEach(() => {
  document.body.innerHTML = ''
  mount = document.createElement('div')
  document.body.appendChild(mount)
  looked = 0
  room = 340
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
    looked++
    return this.textContent!.length * 7
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return Math.min(room, this.textContent!.length * 7)
  })
})
afterEach(() => vi.restoreAllMocks())

describe('the goal line on the screen', () => {
  it('always fits, and always names the room', () => {
    const panel = createMissionPanel(mount, {})
    for (const text of GOALS)
      for (const lockdown of [undefined, {}]) {
        panel.update(view(text, { lockdown }))
        const said = chip().textContent!
        expect(said.length * 7, said).toBeLessThanOrEqual(room)
        const where = text.match(/(?:in|from) the (.+?)(?: before it blooms)?$/)?.[1]
        if (where) expect(said).toContain(where)
      }
  })

  it('a long room does not cost the goal its verb', () => {
    room = 7 * 'Extract specimen canister from company infirmary ▸'.length
    createMissionPanel(mount, {}).update(view('Extract the specimen canister from the company infirmary'))
    expect(chip().textContent).toBe('Extract specimen canister from company infirmary ▸')
  })

  // On every phone the longest line that fits is this one, in real letters, and the deep
  // floors have longer goals. They read "…back Spore Node" and "…biolock and purge".
  it('every goal there is begins with what to do, clock and all', () => {
    room = 7 * 'Burn back Spore Node in reactor hall · blooms in 39s ▸'.length
    const panel = createMissionPanel(mount, {})
    for (const text of GOALS)
      for (const secondsLeft of [40, 9]) {
        const bloom = / blooms$/.test(text) ? { secondsLeft } : undefined
        panel.update(view(text, { bloom }))
        const said = chip().textContent!
        expect(said).toMatch(/^(Floor 3 — )?(Burn back|Breach|Purge|Extract) /)
        if (bloom) expect(said).toContain(`${secondsLeft}s`)
      }
  })

  it('says all of it where there is room', () => {
    room = 9999
    createMissionPanel(mount, {}).update(view('Extract the specimen canister from the reactor hall', { lockdown: {} }))
    expect(chip().textContent).toBe('Floor 3 — LOCKDOWN · Extract the specimen canister from the reactor hall ▸')
  })

  it('is measured when it changes, not on every frame, and again when the window does', () => {
    const panel = createMissionPanel(mount, {})
    const v = view('Extract the specimen canister from the reactor hall')
    panel.update(v)
    const first = looked
    const short = chip().textContent
    for (let i = 0; i < 50; i++) panel.update(v)
    expect(looked).toBe(first)
    room = 9999
    vi.stubGlobal('innerWidth', window.innerWidth + 200)
    panel.update(v)
    expect(chip().textContent!.length).toBeGreaterThan(short!.length)
    vi.unstubAllGlobals()
  })

  it('no room at all: the shortest line, and no endless search', () => {
    room = 0
    createMissionPanel(mount, {}).update(view('Purge the Mireclaw Alpha in the infirmary'))
    expect(chip().textContent).toBe('…infirmary ▸')
  })

  it('goes when the run is over, and comes back with the next', () => {
    const panel = createMissionPanel(mount, {})
    const v = view('Purge the Mireclaw Alpha in the infirmary')
    panel.update(v)
    panel.update({ ...v, gameOver: true })
    expect([chip().textContent, chip().style.display]).toEqual(['', 'none'])
    panel.update(v)
    expect(chip().textContent).toContain('infirmary')
    expect(chip().style.display).toBe('')
  })

  it('the open panel still has every word of it', () => {
    const text = 'Breach the biolock and purge the Mireclaw Alpha in the security post'
    createMissionPanel(mount, {}).update(view(text, { lockdown: {} }))
    expect(chip().textContent).not.toContain(text)
    chip().click()
    expect(mount.querySelector('[data-mission-panel]')!.textContent).toContain(text)
  })
})

describe('what you carry is listed once', () => {
  const list = (): string => mount.style.getPropertyValue('--sf-hud-items')

  it('by the thumbs while there are thumbs, in the corner when a controller takes over', () => {
    createHud(mount)
    expect(mount.querySelector<HTMLElement>('#hotbar')!.getAttribute('style')).toContain('display:var(--sf-hud-items, flex)')
    expect(list(), 'a desk: no thumbs').toBe('')
    const touch = createTouch(mount)
    expect(list()).toBe('none')
    touch.setVisible(false)
    expect(list()).toBe('')
    touch.setVisible(true)
    expect(list()).toBe('none')
  })
})
